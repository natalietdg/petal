// Renderer entry: loads every module in page order, then wires main's events to the active tab.
import * as follow from './follow';
import * as followOffer from './follow-offer';
import './styles';
import './motion-clock';
import * as themeKit from './theme';
import * as reader from './reader';
import * as terminal from './terminal';
import * as tabs from './tabs';
import * as layout from './layout';
import * as sessionsPanel from './sessions-panel';
import * as scenes from './scenes';
import * as cat from './cat';
import * as diagrams from './diagrams';
import * as history from './history';
import * as composer from './composer';
import * as workflow from './workflow';
import * as customize from './customize';
import * as overlays from './overlays';
import * as promptDock from './prompt-dock';
import * as repos from './repos';
import * as sceneCards from './scene-card';
import './tarot-card';
import { COLOUR_LABELS_ID } from './formatting-guide';
import './planet-reading';
import * as getStarted from './get-started';
import * as consent from './consent';
import * as launchScreens from './launch-screens';
import { offerResumeNotes } from './reader-notice';
import './away-card'; // "While you were away" on refocus after a long break
import * as petGuide from './pet-guide';
import * as dockSessions from './dock-sessions';
import * as notesPanel from './notes-panel';
import * as updatePill from './update-pill';
import * as dockFit from './dock-fit';
import * as headFit from './head-fit';
import * as agentsMenu from './agents-menu';
import * as agentPanel from './agent-panel';
import * as favorites from './favorites';
import * as sessionsBoard from './sessions-board';
import './usage-line'; // the Board's token line
import * as waiting from './waiting';
import * as waitingStrip from './waiting-strip';
import * as coord from './coord';
import * as clashNotice from './clash-notice';
import * as focusMode from './focus-mode';
import * as readerBanners from './reader-banners';
import * as shortcuts from './shortcuts';
import * as readerFind from './reader-find';
import * as library from './library';
import * as libraryAdd from './library-add';
import * as research from './research';
import * as testing from './testing';
import * as stopClaude from './stop-claude';
import * as textSize from './text-size';
import * as advanced from './advanced';
import * as startScreen from './start-screen';
import * as autoCollapse from './auto-collapse';
import * as returnStrip from './return-strip';
import * as historyList from './history-list';
import themes from '../themes.json';
import { byId, isIpcError } from './dom';
import { quotePaths } from '../shared/quote-path';
import type { Tab } from './tabs';
import type { Guarded } from '../shared/ipc';
import type { ReaderUpdate, Theme } from '../shared/types';

// Debug and test handle: the snapshot run drives the page through window.PastelTerm via executeJavaScript.
const debugHandle = { theme: themeKit, reader, tabs, sessionsPanel, scenes, cat, diagrams, history, composer, workflow, customize, overlays, promptDock, repos, updatePill, dockFit, headFit, getStarted, consent, launchScreens, petGuide, notesPanel, agentsMenu, agentPanel, favorites, sessionsBoard, waiting, waitingStrip, focusMode, readerBanners, layout, shortcuts, readerFind, library, libraryAdd, research, testing, stopClaude, textSize, advanced, coord, clashNotice, offerResumeNotes, startScreen, autoCollapse, returnStrip };
export type DebugHandle = typeof debugHandle;
window.PastelTerm = debugHandle;

// Keep my place: the reader and the ReturnStrip read her move from the Waiting lane; the card's chips scroll the reader.
reader.setNeedOf(waiting.needOf);
returnStrip.setNeedOf(waiting.needOf);
historyList.setNeedOf(waiting.needOf);
returnStrip.init({ scroller: byId('reader'), jump: reader.jumpTo, openCalls: () => notesPanel.showCalls() });

const SCREEN_SETTLE_MS = 80;
const NO_UPDATE: ReaderUpdate = { state: 'none', replies: [], waiting: [], promptCount: 0, busy: false, sessionId: null, cwd: null, repo: null, conclusion: null };

// Startup reads that fail in main fall back to the defaults, and the reader says which ones.
const startupProblems: string[] = [];
function orDefault<T>(result: Guarded<T>, fallback: T, what: string): T {
  if (!isIpcError(result)) return result;
  startupProblems.push(`${what} (${result.error})`);
  return fallback;
}

async function start(): Promise<void> {
  // Glyph metrics are measured at open(); fonts must be ready first.
  const fonts = [
    `400 16px "${terminal.MONO_FONT}"`, `700 16px "${terminal.MONO_FONT}"`,
    '400 19px "Atkinson Hyperlegible Next"', '700 19px "Atkinson Hyperlegible Next"',
  ];
  await Promise.all(fonts.map((font) => document.fonts.load(font)));
  const fontsLoaded = fonts.every((font) => document.fonts.check(font));

  const fallbackTheme: Theme = themes.paleSky;
  const theme = orDefault(await window.pastel.getTheme(), fallbackTheme, 'the theme');
  themeKit.applyCssVars(theme);
  // A minimised terminal is out of layout; keys go to the reply box, which sends to the active tab.
  // Focus mode hides the terminal, so it never takes the keyboard back there.
  const focusTerminal = () => {
    if (focusMode.isOn()) return;
    if (layout.isTerminalMinimised()) composer.focus();
    else tabs.active()?.term.focus();
  };

  // The reader and the pet always follow the active tab, from its last update.
  promptDock.hooks.askingChanged = (asking) => { reader.setAsking(asking); cat.setAsking(asking !== null); stopClaude.paintComposer(); };
  const readScreen = (tab: Tab) => promptDock.readScreen(tab.id, tabs.screenLines(tab), tab.update?.cwd ?? null);
  const showTab = (tab: Tab) => {
    if (follow.isActive()) return; // the reader shows the followed session until she stops or picks a tab
    const update = tab.update ?? NO_UPDATE;
    reader.update({ ...update, tabId: tab.id, pending: tab.pending });
    favorites.followReader(tab.id, update.sessionId);
    libraryAdd.follow(tab.id, update.sessionId);
    cat.setBusy(update.busy, tab.id);
    readScreen(tab);
    stopClaude.paintComposer();
  };
  // Pickers come and go with pty output; read the active screen once a burst settles.
  let screenTimer: ReturnType<typeof setTimeout> | undefined;
  const onScreen = (tab: Tab) => {
    history.tabScreen(tab.id); // History's reply box may follow a tab in the background
    if (tab !== tabs.active()) return;
    clearTimeout(screenTimer);
    screenTimer = setTimeout(() => { if (tab === tabs.active()) readScreen(tab); }, SCREEN_SETTLE_MS);
  };

  // Esc closes the sessions panel, the open overlay or a scene card, or leaves focus, instead of reaching claude, only while one is open.
  const catchEscape = (tab: Tab) => tab.term.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown' || event.key !== 'Escape') return true;
    if (sessionsPanel.isOpen()) sessionsPanel.setOpen(false);
    else if (consent.isOpen()) void consent.defer(); // Esc closes it unanswered; it asks again next launch
    else if (overlays.isOpen('pet-guide')) void petGuide.skip(); // a setup card; the bubble leaves Esc to the shell and Claude
    else if (overlays.current()) overlays.hideCurrent();
    else if (sceneCards.anyOpen()) sceneCards.closeAll();
    else if (focusMode.isOn()) focusMode.setLevel('normal');
    else return true;
    return false;
  });

  // ⌘T and + ask where the new Claude should work, so her session limit applies and no session starts in home unasked.
  const newSessionTab = async () => { if (await sessionsPanel.roomForSession()) repos.openForNewSession(); };
  const onCreated = (tab: Tab) => { catchEscape(tab); getStarted.refresh(); petGuide.refresh(); dockSessions.sync(); };
  follow.setOnStop(() => { const active = tabs.active(); if (active) showTab(active); });
  reader.setEmptyExtra(() => [followOffer.element()]);
  tabs.init({ theme, onNewTab: newSessionTab, onActivate: (tab) => { follow.stop(); showTab(tab); }, onCreated, onScreen });

  window.pastel.onTheme((next) => {
    themeKit.applyCssVars(next);
    tabs.applyTheme(next);
    reader.rerender();
    history.rerender();
  });
  const setReading = (id: string) => { document.documentElement.dataset.reading = id; };
  setReading(orDefault(await window.pastel.getReading(), 'newspaper', 'the reading style'));
  const claudeFound = orDefault(await window.pastel.claudeInstalled(), true, 'whether Claude Code is installed');
  reader.setClaudeMissing(!claudeFound);
  if (claudeFound) void window.pastel.claudePathTip().then((tip) => reader.setPathTip(isIpcError(tip) ? null : tip));
  const startup = orDefault(await window.pastel.config.get(), null, 'your settings');
  const folderAllowed = startup?.config.claudeFolder.choice === 'allowed';
  textSize.restore(startup?.config.text);
  advanced.set(startup?.config.advanced.on ?? false);
  reader.setFolderAllowed(folderAllowed);
  history.setFolderAllowed(folderAllowed);
  sessionsBoard.setFolderAllowed(folderAllowed);
  library.setFolderAllowed(folderAllowed);
  libraryAdd.setFolderAllowed(folderAllowed);
  testing.setFolderAllowed(folderAllowed);
  window.pastel.onClaudeFolder((allowed) => { reader.setFolderAllowed(allowed); history.setFolderAllowed(allowed); sessionsBoard.setFolderAllowed(allowed); library.setFolderAllowed(allowed); libraryAdd.setFolderAllowed(allowed); testing.setFolderAllowed(allowed); history.rerender(); });
  window.addEventListener('petal:allow-folder', () => void consent.setChoice('allowed'));
  window.addEventListener(getStarted.OPEN_EVENT, () => void petGuide.openSteps()); // the checklist lives in the pet guide
  window.addEventListener('petal:show-terminal', () => { layout.setTerminalMinimised(false); tabs.active()?.term.focus(); });
  window.pastel.onReading(setReading);
  cat.setCat(orDefault(await window.pastel.getCat(), 'mika', 'the pet'));
  window.pastel.onCat((id) => cat.setCat(id));
  cat.setScene(orDefault(await window.pastel.getScene(), 'none', 'the scene'));
  if (startupProblems.length) reader.showNotice(`Couldn’t read ${startupProblems.join(', ')}; using the defaults.`);
  // Launch check: say plainly when Petal can't see replies, and why.
  if (folderAllowed) void window.pastel.replyVisibility().then((problem) => { if (!isIpcError(problem) && problem) reader.showNotice(problem); });
  window.pastel.onScene((id) => cat.setScene(id));
  window.pastel.onReplies((update) => {
    tabs.setUpdate(update.tabId, update);
    sessionsPanel.repaintPill(); // a tab's busy flips between sessions ticks
    const active = tabs.active();
    if (active && update.tabId === active.id) showTab(active);
    history.tabUpdated(update.tabId);
    getStarted.refresh();
    petGuide.refresh();
  });
  window.pastel.onTabLabel(({ tabId, label }) => {
    tabs.setLabel(tabId, label);
    const active = tabs.active();
    if (active && tabId === active.id) showTab(active); // the reader header names it too
  });
  window.pastel.onTabClosed(({ tabId }) => {
    tabs.remove(tabId);
    sessionsPanel.repaintPill(); // a closed tab leaves the count now, not on the next tick
    history.tabClosed(tabId);
    getStarted.refresh();
    petGuide.refresh();
    dockSessions.sync();
  });
  window.pastel.onTabCommand((command) => {
    if (command.kind === 'new' && command.agent) tabs.create({ agent: true, id: command.tabId }); // Testing mounts it; History never adopts it
    else if (command.kind === 'new' && command.background) history.adoptTab(tabs.create({ background: true, id: command.tabId }).id);
    else if (command.kind === 'new') tabs.create({ id: command.tabId });
    else if (command.kind === 'new-session') newSessionTab();
    else if (command.kind === 'close-active') tabs.requestClose(tabs.active()?.id);
    else if (command.kind === 'cycle') tabs.cycle(command.delta);
    else if (command.kind === 'go') tabs.goTo(command.index);
    else if (command.kind === 'activate') tabs.activate(command.tabId);
  });
  // Leaving focus: the terminal pane is back at its old size.
  focusMode.onChange((on) => {
    if (on) return;
    tabs.active()?.refit();
    focusTerminal();
  });
  layout.onTerminalMinimised(() => {
    tabs.active()?.refit();
    focusTerminal();
  });
  window.pastel.onToggleLayout(layout.toggleTerminalMinimised);
  // Clicking the reader must not steal keystrokes from the shell (unless selecting text).
  byId('reader').addEventListener('mouseup', () => {
    if (!window.getSelection()?.toString()) focusTerminal();
  });
  // A file dropped on the reader goes to this tab's Claude prompt, as a drop on its terminal does.
  terminal.acceptFileDrags(byId('reader'));
  byId('reader').addEventListener('drop', (event) => {
    const paths = terminal.droppedPaths(event.dataTransfer);
    const tab = tabs.active();
    if (!paths.length || !tab) return;
    event.preventDefault();
    tab.term.paste(`${quotePaths(paths)} `);
    focusTerminal();
  });

  window.addEventListener('petal:focus-terminal', focusTerminal);
  // A Stop click or its 3s limit: repaint the reader's and reply box's Stop.
  window.addEventListener(stopClaude.CHANGED_EVENT, () => { const active = tabs.active(); if (active) showTab(active); });
  window.pastel.onStopClaude(() => void stopClaude.stopActive());
  // The reply box added or took back a pending message.
  window.addEventListener('petal:reader-refresh', (event) => {
    const tabId = (event as CustomEvent<string>).detail;
    const active = tabs.active();
    if (active && tabId === active.id) showTab(active);
    history.tabUpdated(tabId);
  });
  window.pastel.onOpenRepoPalette(() => repos.toggle());
  // Help › Colour key: Customize › Formatting, scrolled to the colour labels.
  const openColourLabels = async () => {
    await customize.open('formatting');
    document.getElementById(COLOUR_LABELS_ID)?.scrollIntoView({ block: 'start' });
  };
  window.pastel.onOpenColourKey(() => void openColourLabels());
  dockFit.init();
  headFit.init();
  updatePill.init();

  // The first tab starts Claude too, once she has allowed the reader to follow it (a new install answers that first).
  const { term, renderer } = tabs.create({ startClaude: claudeFound && folderAllowed });
  await getStarted.load();
  const firstRun = await launchScreens.show(); // over the first tab: the pet guide on a new install; else the folder question, then Get started
  window.pastel.reportReady({ fontsLoaded, renderer, cols: term.cols, rows: term.rows, firstRun });
  void offerResumeNotes(); // the last quit's notes, once
  if (!firstRun && folderAllowed) void startScreen.show(); // her recent asks, else the Board at its top
}

start();

// Board, the hub (⌘⇧O, the dock's Board or the Sessions pill): Waiting on you, every open session as a card,
// Recently closed and Today. It rides the sessions 2s tick; the card model lives in shared/sessions-board.ts.
import * as followSession from './follow';
import {
  ENDED_TODAY, FOLLOW_LABEL, NO_SESSIONS, OPEN_IN_TAB_HINT, OPEN_IN_TAB_LABEL, OUTSIDE_CLOSE_CONFIRM, OUTSIDE_MARK, OUTSIDE_QUIT_INSTEAD, OUTSIDE_STOP_CONFIRM, STOP_FOLLOWING, hiddenNote,
} from '../shared/outside-sessions';
import type { EndedSession } from '../main/outside-sessions';
import { contextNoticeDue, contextPercentText, spendChip } from '../shared/session-spend';
import * as overlays from './overlays';
import * as tabs from './tabs';
import * as sessionsPanel from './sessions-panel';
import * as favorites from './favorites';
import * as stopClaude from './stop-claude';
import * as boardMessage from './board-message';
import * as coord from './coord';
import * as distillCard from './distill-card';
import * as codeReviewTask from './code-review-task';
import * as waiting from './waiting';
import * as workflow from './workflow';
import * as reviewLane from './board-review-lane'; // Ready to review: mounts itself under the grid
import { STAGE_WORDS, workText, type Stage } from '../shared/board-stages';
import * as stagesView from './board-stages-view';
import * as factoryJobs from './factory-jobs';
import { byId, el, isIpcError } from './dom';
import { sessionNameEl } from './session-name';
import { folderName } from '../shared/session-label';
import { STATUS_KEYS, STATUS_TITLES } from '../shared/status-lines';
import { type SessionsView } from '../shared/ipc';
import type { StartScreen } from '../shared/start-screen';
import { agentsBadge, stillRunning, type ChildRow } from '../shared/subsessions';
import { agentsRunningText } from '../shared/needs-you';
import { TASK_STATUS_WORDS } from '../shared/tasks';
import { sinceItems, sinceLine, type SinceItem } from '../shared/since-last-looked';
import { moveOfNeed } from '../shared/your-move';
import * as decisions from './decisions';
import * as notesPanel from './notes-panel';
import { OPEN_TEST_RUN_EVENT } from './conclusion-banner';
import * as reader from './reader';
import { boardClashes, clashNotice, type Clash } from '../shared/file-clash';
import {
  BOARD_FILTERS, EMPTY_DIGEST, FILTER_WORDS, STATUS_WORDS, boardSections, digestReplies, filterCards, isAcknowledgement, lastUpdate, matchesFilter, repoGroupOf, sortCards, toCard,
  foldIdle, type BoardCard, type BoardFilter, type BoardSource, type RepoGroup,
} from '../shared/sessions-board';

const view = byId('board');
const head = el('header', 'board-head');
const title = el('h2', 'board-title', 'Board'); // matches the header button
const summary = el('p', 'board-summary');
const filterRow = el('div', 'board-filters');
filterRow.setAttribute('role', 'group');
filterRow.setAttribute('aria-label', 'Show');
view.tabIndex = -1; // focusable, so Esc reaches the overlay with no card to focus
const grid = el('ul', 'board-grid');
grid.setAttribute('aria-label', 'Open Claude sessions');
// One line on what the activity feed recorded since the Board was last opened; worked out once per open.
const since = el('p', 'board-since-line');
since.hidden = true;
// Under the counts, the briefing: each new item named with its session, one click from where it happened.
const sinceList = el('ul', 'board-since-items');
sinceList.setAttribute('aria-label', 'Since you last looked');
sinceList.hidden = true;
const branchSelect = el('select', 'board-branch');
branchSelect.setAttribute('aria-label', 'Branch');
branchSelect.addEventListener('change', () => { branchFilter = branchSelect.value || null; render(true); });
head.append(title, summary, branchSelect, filterRow, stagesView.toggleElement(), since, sinceList); // since wraps to its own line under the title row
const today = el('section', 'board-today');
today.setAttribute('aria-label', 'Today');
const todayBody = el('div', 'board-today-body');
today.append(el('h3', 'board-lane-title', 'Today'), todayBody);
const closed = sessionsPanel.closedElement();
// Headless runs whose parent is unknown or gone: one group at the bottom, never cards of their own.
const orphansSection = el('section', 'board-headless');
orphansSection.setAttribute('aria-label', 'Headless runs');
const orphansList = el('div', 'board-headless-body');
orphansSection.append(el('h3', 'board-lane-title', 'Headless runs'), orphansList);
orphansSection.hidden = true;
// Ended today: sessions that stopped in the last 12 hours and no tab holds; each opens read-only.
const endedSection = el('section', 'board-ended');
endedSection.setAttribute('aria-label', ENDED_TODAY);
const endedList = el('ul', 'board-ended-list');
endedSection.append(el('h3', 'board-lane-title', ENDED_TODAY), endedList);
endedSection.hidden = true;
const rail = stagesView.railElement(); // By stage only: Research › Work › Test › Review › Ship, under Waiting on you
view.append(head, sessionsPanel.limitElement(), waiting.element(), rail, grid, closed, today, orphansSection, endedSection, codeReviewTask.element());

let filter: BoardFilter = 'all';
let startList = false; // opened by the start screen on her recent asks
function leaveStartList(): void {
  startList = false;
  waiting.setRecentOnly(false);
}
let branchFilter: string | null = null;
let lastView: SessionsView | null = null;
let folderAllowed = true;
let shownKey = '';
let following = false; // asking the sessions tick for digests
const notes = new Map<string, string>(); // per session: why it couldn't open
const confirms = new Map<string, string>(); // per session: "still running elsewhere, open here as well?"
let closeAsking: string | null = null; // the card showing "Close this Claude?"
let stopAsking: string | null = null; // the outside card showing "Stop following it in Petal?"
let pickAsking: string | null = null; // the clash chip showing its chooser, as session|file
let lastCards: BoardCard[] = []; // the cards drawn last, so a clash can open the other session's card
const closingIds = new Set<string>();
const collapsedRepos = new Set<string>(); // in memory only: the renderer has no persisted store
let showIdle = false; // she asked to see the folded idle sessions; until the Board closes
let foldOn = true; // snapshot steps that count every card turn folding off

export const isOpen = (): boolean => overlays.isOpen('board');

// Waiting on her, by the one shared needsYou(); covers sessions in every Petal window and their headless children.
const isWaiting = (sessionId: string): boolean => Boolean(waiting.attentionOf(sessionId));
const childrenOf = (sessionId: string): ChildRow[] => lastView?.rows?.find((r) => r.sessionId === sessionId)?.children ?? [];

// This window's tabs with a live Claude first, then every other live session the panel lists.
export function sources(rows: SessionsView['rows'] = []): BoardSource[] {
  const rowOf = new Map(rows.map((row) => [row.sessionId, row]));
  const seen = new Set<string>();
  const out: BoardSource[] = [];
  for (const tabId of tabs.ids()) {
    const tab = tabs.get(tabId);
    const update = tab?.update;
    if (!tab || !update?.sessionId || update.state !== 'live' || seen.has(update.sessionId)) continue;
    seen.add(update.sessionId);
    const row = rowOf.get(update.sessionId);
    const digest = digestReplies(update.replies, update.waiting);
    const place = update.repo ?? row?.board?.place ?? folderName(update.cwd);
    out.push({
      sessionId: update.sessionId,
      tabId,
      name: update.label,
      place,
      repo: repoGroupOf(place, row?.cwd),
      busy: update.busy,
      asking: isWaiting(update.sessionId),
      updatedAt: lastUpdate(row?.updatedAt, digest.at),
      digest,
      conclusion: update.conclusion,
      newTokens: update.spend?.newTokens ?? row?.board?.newTokens ?? null,
      context: update.spend ?? null,
      agents: (row?.subagents.length ?? 0) + (row?.children.length ?? 0),
      starred: favorites.isFavorite(update.sessionId),
    });
  }
  const hidden = sessionsPanel.hiddenIds();
  for (const row of rows) {
    if (seen.has(row.sessionId) || hidden.has(row.sessionId)) continue;
    seen.add(row.sessionId); // one card per session, even when two processes resumed it
    const digest = row.board?.digest ?? EMPTY_DIGEST;
    const place = row.board?.place ?? row.cwd;
    out.push({
      sessionId: row.sessionId,
      tabId: null,
      outside: row.outside === true,
      name: row.name,
      place,
      repo: repoGroupOf(place, row.cwd),
      busy: row.status === 'busy',
      asking: isWaiting(row.sessionId), // its own window reports its screen to main
      updatedAt: lastUpdate(row.updatedAt, digest.at),
      digest,
      conclusion: row.board?.conclusion ?? null,
      newTokens: row.board?.newTokens ?? null,
      agents: row.subagents.length + row.children.length,
      starred: favorites.isFavorite(row.sessionId),
    });
  }
  return out;
}

function statusLine(card: BoardCard): HTMLSpanElement {
  const top = el('span', 'board-card-top');
  const status = el('span', `board-status ${card.status}`);
  status.append(el('span', 'board-dot'), el('span', 'board-status-word', STATUS_WORDS[card.status]));
  top.append(status);
  if ((card.status === 'idle' || card.status === 'concluded') && card.updatedAt) top.append(el('span', 'board-since', `· ${sessionsPanel.sinceText(card.updatedAt)}`));
  const row = lastView?.rows?.find((r) => r.sessionId === card.sessionId);
  const badge = agentsBadge(row?.subagents.length ?? 0, row?.children ?? []);
  if (badge) top.append(el('span', 'board-agents', badge));
  // Idle or waiting is not finished while its agents still work.
  const running = card.status === 'working' ? '' : agentsRunningText(stillRunning(row?.subagents.length ?? 0, row?.children ?? []));
  if (running) top.append(el('span', 'board-agents board-agents-running', running));
  const jobs = factoryJobs.badgeFor(card.sessionId); // "2 jobs · 1 waiting": jobs roll up into the card that started them
  if (jobs) top.append(el('span', 'board-agents board-jobs', jobs));
  if (card.starred) {
    const star = el('span', 'board-star');
    star.innerHTML = favorites.STAR_SVG;
    star.title = 'In Favorites';
    star.setAttribute('role', 'img');
    star.setAttribute('aria-label', 'Favorite');
    top.append(star);
  }
  return top;
}

// "<repo> · <branch>" shortens with an ellipsis; "· this window" or "· outside Petal" always stays whole.
function placeLine(card: BoardCard): HTMLSpanElement {
  const line = el('span', 'board-place');
  const where = card.tabId ? 'this window' : card.outside ? OUTSIDE_MARK : '';
  const suffix = where && card.place ? `· ${where}` : where; // no leading middot when there is no place
  if (card.place) line.append(el('span', 'board-place-name', card.place));
  if (suffix) line.append(el('span', 'board-place-where', suffix));
  line.title = [card.place, suffix].filter(Boolean).join(' ');
  return line;
}

function labelled(className: string, label: string, text: string): HTMLSpanElement {
  const line = el('span', className);
  line.append(el('span', 'board-label', label), el('span', 'board-text', text));
  line.title = `${label}: ${text}`;
  return line;
}

function cardElement(card: BoardCard): HTMLLIElement {
  const row = lastView?.rows?.find((r) => r.sessionId === card.sessionId);
  const item = el('li', 'board-item');
  const button = el('button', `board-card ${card.status}`);
  button.type = 'button';
  button.dataset.sessionId = card.sessionId;
  if (card.tabId) button.dataset.tabId = card.tabId;
  const name = sessionNameEl('span', 'board-name', card.name);
  button.append(statusLine(card), name, placeLine(card));
  // Her ask and her move, from the same sources the tab, the reader and the Waiting lane read; never a bare "On it."
  const need = waiting.needOf(card.sessionId);
  const move = moveOfNeed(need, card.digest.next ?? null);
  if (card.digest.ask) button.append(labelled('board-ask', 'You asked', card.digest.ask));
  if (move) button.append(labelled(`board-move board-move-${move.kind}${card.status === 'waiting' && need ? ` board-reason waiting-${need.kind}` : ''}`, 'Your move', move.text));
  if (card.digest.headline && !isAcknowledgement(card.digest.headline)) button.append(el('span', 'board-headline', card.digest.headline));
  const lines = STATUS_KEYS.flatMap((key) => (key !== 'next' && card.digest.lines[key] ? [labelled(`board-line board-${key}`, STATUS_TITLES[key], card.digest.lines[key] ?? '')] : []));
  if (lines.length) {
    const block = el('span', 'board-lines');
    block.append(...lines);
    button.append(block);
  }
  if (card.conclusion) button.append(labelled('board-conclusion', 'Conclusion', card.conclusion));
  const info = coord.session(card.sessionId);
  if (info?.task) button.append(labelled(`board-task ${info.task.status}`, 'Task', `${info.task.title} · ${TASK_STATUS_WORDS[info.task.status]}`));
  const percent = contextPercentText(card.context);
  if (percent && card.context) {
    const chip = el('span', 'board-context', `Context ${percent}`);
    chip.classList.toggle('is-high', contextNoticeDue(card.context)); // past 60%: time to /compact at a clean point
    chip.title = `This session's context is ${percent} full, counted by Petal from the transcript.`;
    button.append(chip);
  }
  const spend = spendChip(card.newTokens);
  if (spend) {
    const chip = el('span', 'board-spend', spend);
    chip.title = 'Input, cache writes and output so far, counted by Petal from the transcript. Cache re-reads not included.';
    button.append(chip);
  }
  if (card.outside) button.title = `${FOLLOW_LABEL}, read-only`;
  button.addEventListener('click', () => void (card.outside ? followCard(card) : choose(card, false)));
  item.append(button);
  const needsYou = card.tabId && card.status !== 'working' ? distillCard.card(card.tabId, 'board') : null;
  if (needsYou) { button.classList.add('needs-you'); item.append(needsYou); }
  // A working session in this window: Stop sits on the card's corner, outside the card's own button.
  const stop = card.tabId ? stopClaude.control(card.tabId, 'board') : null;
  if (stop) { item.classList.add('has-stop'); item.append(stop); }
  const agents = row?.subagents ?? [];
  const children = childrenOf(card.sessionId);
  if (agents.length || children.length) item.append(sessionsPanel.agentList(card.sessionId, agents, children, (childId) => void openChild(card.sessionId, childId)));
  const clashes = boardClashes(card.sessionId, info?.clashes ?? []);
  if (clashes.length) item.append(clashRow(card, clashes));
  if (info?.task) item.append(reviewControl(card.sessionId, info.task.id, info.task.title));
  if (stopAsking === card.sessionId) item.append(stopConfirm(card.sessionId));
  if (closeAsking === card.sessionId) item.append(closeConfirm(card.sessionId, card.outside === true));

  item.append(...openNotes(card), cardFooter(card));
  return item;
}

// One chip per clashing file, on the card that edited it last, each with Pick one: open either session to settle it.
function clashRow(card: BoardCard, clashes: readonly Clash[]): HTMLDivElement {
  const box = el('div', 'board-clashes');
  for (const clash of clashes) {
    const key = `${card.sessionId}|${clash.file}`;
    const line = el('p', 'board-clash-line');
    const chip = el('span', 'board-clash', `Clash · ${clash.file}`);
    chip.title = clashNotice(clash);
    const pick = el('button', 'session-link board-clash-pick', 'Pick one');
    pick.type = 'button';
    pick.setAttribute('aria-expanded', String(pickAsking === key));
    pick.setAttribute('aria-label', `Pick which session keeps ${clash.file}`);
    pick.addEventListener('click', () => { pickAsking = pickAsking === key ? null : key; render(true); });
    line.append(chip, pick);
    box.append(line);
    if (pickAsking === key) box.append(pickChooser(card, clash));
  }
  return box;
}

// "Keep working in: <this> · <other> · Cancel": each name opens that session, where she tells the other to stop.
function pickChooser(card: BoardCard, clash: Clash): HTMLParagraphElement {
  const line = el('p', 'board-confirm board-clash-choose');
  line.setAttribute('role', 'group');
  const open = (target: BoardCard | undefined, label: string): HTMLButtonElement => {
    const button = el('button', 'session-link board-clash-open', label);
    button.type = 'button';
    button.disabled = !target;
    button.addEventListener('click', () => { pickAsking = null; if (target) void choose(target, false); });
    return button;
  };
  const other = lastCards.find((c) => c.sessionId === clash.otherSessionId);
  const cancel = el('button', 'session-link session-no', 'Cancel');
  cancel.type = 'button';
  cancel.addEventListener('click', () => { pickAsking = null; render(true); });
  line.append(el('span', '', 'Keep working in:'), open(card, card.name), el('span', 'session-sep', '·'), open(other, clash.otherName), el('span', 'session-sep', '·'), cancel);
  return line;
}

// "Still running elsewhere, open here as well?" and why it couldn't open, under any card that was clicked.
function openNotes(card: BoardCard): HTMLElement[] {
  const out: HTMLElement[] = [];
  const confirm = confirms.get(card.sessionId);
  if (confirm) {
    const line = el('p', 'board-confirm');
    const yes = el('button', 'session-link', 'Open here');
    yes.type = 'button';
    yes.addEventListener('click', () => void choose(card, true));
    const no = el('button', 'session-link', 'Cancel');
    no.type = 'button';
    no.addEventListener('click', () => { confirms.delete(card.sessionId); render(true); });
    line.append(el('span', '', confirm), yes, el('span', 'session-sep', '·'), no);
    out.push(line);
  }
  const note = notes.get(card.sessionId);
  if (note) out.push(el('p', 'board-note', note));
  return out;
}

// A card in the By stage view: name, repo · branch, its stage in After review, one stage line, and the stage's buttons
// (its own view, the next mark, Undo, Close session on Prod).
function stageCardElement(card: BoardCard, line: string, actions: readonly HTMLElement[], stage: Stage | null): HTMLLIElement {
  const item = el('li', 'board-item board-stage-item');
  if (stage) item.dataset.stage = stage;
  const button = el('button', `board-card ${card.status}`);
  button.type = 'button';
  button.dataset.sessionId = card.sessionId;
  if (card.tabId) button.dataset.tabId = card.tabId;
  const lineEl = el('span', 'board-stage-line', line);
  lineEl.title = stage === 'staging' && line.startsWith('Merged to') ? `${line}. Merged as of the last fetch; Petal never fetches.` : line;
  button.append(...(stage ? [el('span', `board-stage-chip board-stage-chip-${stage}`, STAGE_WORDS[stage])] : []), sessionNameEl('span', 'board-name', card.name), placeLine(card), lineEl);
  if (card.outside) button.title = `${FOLLOW_LABEL}, read-only`;
  button.addEventListener('click', () => void (card.outside ? followCard(card) : choose(card, false)));
  item.append(button, ...openNotes(card));
  // The stage's buttons, then the same way out every By repo card has: Close, or Stop following for an outside session.
  const buttons = actions.filter((a) => a instanceof HTMLButtonElement);
  const footer = el('div', 'board-actions board-stage-actions');
  footer.append(...buttons, card.outside ? stopFollowingControl(card) : closeControl(card));
  item.append(footer);
  item.append(...actions.filter((a) => !(a instanceof HTMLButtonElement)));
  return item;
}

// Work's line: "Waiting · see above" when the pinned strip holds the ask, else the newest Doing line, else how long since it moved.
const workLine = (card: BoardCard): string => workText({
  waiting: card.status === 'waiting',
  pinned: waiting.shownItems().some((n) => n.sessionId === card.sessionId),
  reason: waiting.needOf(card.sessionId)?.reason ?? null,
  doing: card.digest.lines.doing ?? null,
  ago: sessionsPanel.sinceText(card.updatedAt),
});

// The card's footer, inside its border: Message…, Follow and Open in a Petal tab on the left; Close alone on the right.
function cardFooter(card: BoardCard): HTMLDivElement {
  const actions = el('div', 'board-actions');
  const message = boardMessage.control(card);
  if (message) actions.append(message);
  const calls = callsControl(card);
  if (calls) actions.append(calls);
  if (card.outside) actions.append(followControl(card), openInTabControl(card), stopFollowingControl(card));
  else actions.append(closeControl(card));
  return actions;
}

// "Your calls · 3": her answers through Petal for this session, under its notes. Counted once per Board open or answer.
const callCounts = new Map<string, number>();
function callsControl(card: BoardCard): HTMLButtonElement | null {
  if (!callCounts.has(card.sessionId)) {
    callCounts.set(card.sessionId, 0);
    void decisions.list(card.sessionId).then((calls) => { callCounts.set(card.sessionId, calls.length); if (calls.length && isOpen()) render(true); });
  }
  const count = callCounts.get(card.sessionId) ?? 0;
  const tabId = card.tabId;
  if (!count || !tabId) return null;
  const button = el('button', 'session-link board-calls', `Your calls · ${count}`);
  button.type = 'button';
  button.title = 'Your answers to this session’s prompts, under its notes';
  button.addEventListener('click', () => { close(); tabs.activate(tabId); notesPanel.showCalls(); });
  return button;
}
window.addEventListener(decisions.CHANGED_EVENT, (event) => { callCounts.delete(String((event as CustomEvent<string>).detail)); if (isOpen()) render(true); });

// A tab here: switch to it. Elsewhere: History's resume, which focuses its Petal window or asks before forking it.
async function choose(card: BoardCard, confirmFork: boolean): Promise<void> {
  if (card.tabId && tabs.get(card.tabId)) {
    close();
    tabs.activate(card.tabId);
    return;
  }
  confirms.delete(card.sessionId);
  const limited = confirmFork ? await sessionsPanel.limitNote('open one here') : null;
  if (limited) {
    notes.set(card.sessionId, limited);
    render(true);
    return;
  }
  notes.set(card.sessionId, 'Opening…');
  render(true);
  const result = await window.pastel.history.resume(card.sessionId, confirmFork);
  notes.delete(card.sessionId);
  if (isIpcError(result)) notes.set(card.sessionId, `Couldn’t open it: ${result.error}`);
  else if ('confirm' in result) confirms.set(card.sessionId, result.confirm);
  else if ('note' in result) notes.set(card.sessionId, result.note);
  else return close();
  render(true);
}

// "Open as session": she asked for this child in a tab, so it resumes without the "running elsewhere" question.
// What came of it shows on the parent's card.
async function openChild(parentId: string, childId: string): Promise<void> {
  notes.set(parentId, 'Opening…');
  render(true);
  const result = await window.pastel.history.resume(childId, true);
  notes.delete(parentId);
  if (isIpcError(result)) notes.set(parentId, `Couldn’t open it: ${result.error}`);
  else if ('note' in result) notes.set(parentId, result.note);
  else if (!('confirm' in result)) return close();
  render(true);
}

// One repo's heading (name and count, click to collapse) over its cards.
function repoElement(group: RepoGroup): HTMLLIElement {
  const collapsed = collapsedRepos.has(group.repo);
  const item = el('li', 'board-repo');
  const listId = `board-repo-${group.repo.replace(/[^\w-]/g, '_')}`;
  const toggle = el('button', 'board-repo-head');
  toggle.type = 'button';
  toggle.dataset.repo = group.repo;
  toggle.setAttribute('aria-expanded', String(!collapsed));
  toggle.setAttribute('aria-controls', listId);
  toggle.append(el('span', 'board-repo-name', group.repo));
  if (group.cards.length > 1) toggle.append(el('span', 'board-repo-count', String(group.cards.length))); // a lone card needs no count
  toggle.addEventListener('click', () => {
    if (collapsed) collapsedRepos.delete(group.repo);
    else collapsedRepos.add(group.repo);
    render(true);
  });
  const list = el('ul', 'board-repo-cards');
  list.id = listId;
  list.setAttribute('aria-label', group.repo);
  list.hidden = collapsed;
  if (!collapsed) list.append(...group.cards.map(cardElement));
  const heading = el('h3', 'board-repo-title');
  heading.append(toggle);
  item.append(heading, list);
  return item;
}

// "12 idle · show": sessions idle for over 30 minutes with nothing next, one click from coming back.
function foldedRow(count: number): HTMLLIElement {
  const item = el('li', 'board-folded');
  const show = el('button', 'session-link board-folded-show', 'show');
  show.type = 'button';
  show.setAttribute('aria-label', `Show ${count} idle ${count === 1 ? 'session' : 'sessions'}`);
  show.addEventListener('click', () => { showIdle = true; render(true); });
  item.append(el('span', 'board-folded-count', `${count} idle`), el('span', 'session-sep', '·'), show);
  return item;
}

// An outside session: the reader follows it read-only; Board closes so she sees it.
async function followCard(card: { sessionId: string; name: string }): Promise<void> {
  const note = await followSession.start(card.sessionId, card.name);
  if (note) { notes.set(card.sessionId, note); render(true); return; }
  notes.delete(card.sessionId);
  close();
}

function followControl(card: BoardCard): HTMLButtonElement {
  const button = el('button', 'session-link board-follow', FOLLOW_LABEL);
  button.type = 'button';
  button.setAttribute('aria-label', `${FOLLOW_LABEL}, read-only: ${card.name}`);
  button.addEventListener('click', () => void followCard(card));
  return button;
}

// The second way in: a copy of it in a Petal tab (claude --resume). The label already says copy, so no second question (#797).
function openInTabControl(card: BoardCard): HTMLButtonElement {
  const button = el('button', 'session-link board-open-tab', OPEN_IN_TAB_LABEL);
  button.type = 'button';
  button.title = OPEN_IN_TAB_HINT;
  button.setAttribute('aria-label', `${OPEN_IN_TAB_LABEL}: ${card.name}. ${OPEN_IN_TAB_HINT}`);
  button.addEventListener('click', () => void choose(card, true));
  return button;
}

function renderEnded(ended: readonly EndedSession[], on: boolean): void {
  endedSection.hidden = !on || !ended.length;
  endedList.replaceChildren(...ended.map((session) => {
    const item = el('li', 'board-ended-item');
    const button = el('button', 'board-ended-card');
    button.type = 'button';
    button.append(el('span', 'board-name', session.title), el('span', 'board-place', `${session.place} · ended ${sessionsPanel.sinceText(session.endedAt)}`));
    button.addEventListener('click', () => void followCard({ sessionId: session.sessionId, name: session.title }));
    const note = notes.get(session.sessionId);
    item.append(button, ...(note ? [el('p', 'board-note', note)] : []));
    return item;
  }));
}

// Headless runs with no live parent, each opening its agent panel.
function renderOrphans(orphans: readonly ChildRow[], on: boolean): void {
  orphansSection.hidden = !on || !orphans.length;
  orphansList.replaceChildren(...orphans.map((o) => sessionsPanel.agentList(o.sessionId, [], [o], (childId) => void openChild(childId, childId))));
}

// Code review for the card's task: every function its sessions changed, in place of the cards until Back.
function reviewControl(sessionId: string, taskId: string, title: string): HTMLButtonElement {
  const button = el('button', 'session-link board-code-review-open', 'Code review');
  button.type = 'button';
  button.setAttribute('aria-label', `Code review for ${title}`);
  button.addEventListener('click', () => openCodeReview({ sessionId, taskId, title }));
  return button;
}

export function openCodeReview(target: codeReviewTask.TaskTarget): void {
  codeReviewTask.open(target, () => render(true));
  render(true);
}

// Close sits under the card, a sibling of its button, and asks inline first, like the Sessions panel's.
function closeControl(card: BoardCard): HTMLButtonElement {
  const closing = closingIds.has(card.sessionId);
  const button = el('button', 'session-link board-close', closing ? 'Closing…' : 'Close');
  button.type = 'button';
  button.disabled = closing;
  button.setAttribute('aria-label', `Close ${card.name}`);
  button.addEventListener('click', () => { closeAsking = card.sessionId; render(true); });
  return button;
}

// An outside card's right-hand action: Petal stops showing it. Quitting the process is offered only inside the confirm.
function stopFollowingControl(card: BoardCard): HTMLButtonElement {
  const button = el('button', 'session-link board-close board-stop-following', STOP_FOLLOWING);
  button.type = 'button';
  button.setAttribute('aria-label', `${STOP_FOLLOWING}: ${card.name}`);
  button.addEventListener('click', () => { stopAsking = card.sessionId; closeAsking = null; render(true); });
  return button;
}

// "Stop following it in Petal? Yes · No", then the second step, "Quit it instead…", which asks again before any signal.
function stopConfirm(sessionId: string): HTMLParagraphElement {
  const line = el('p', 'board-confirm board-stop-confirm');
  line.setAttribute('role', 'group');
  const yes = el('button', 'session-link session-yes', 'Yes');
  yes.type = 'button';
  yes.addEventListener('click', () => stopFollowingCard(sessionId));
  const no = el('button', 'session-link session-no', 'No');
  no.type = 'button';
  no.addEventListener('click', () => { stopAsking = null; render(true); });
  const quit = el('button', 'session-link board-quit-instead', OUTSIDE_QUIT_INSTEAD);
  quit.type = 'button';
  quit.addEventListener('click', () => { stopAsking = null; closeAsking = sessionId; render(true); });
  line.append(el('span', '', OUTSIDE_STOP_CONFIRM), yes, el('span', 'session-sep', '·'), no, el('span', 'session-sep', '·'), quit);
  return line;
}

// Petal-side only: the card and its count go, the reader stops following it, the process is untouched.
function stopFollowingCard(sessionId: string): void {
  stopAsking = null;
  if (followSession.followingId() === sessionId) followSession.stop();
  sessionsPanel.hideOutside(sessionId);
  render(true);
}

function closeConfirm(sessionId: string, outside: boolean): HTMLParagraphElement {
  const line = el('p', 'board-confirm board-close-confirm');
  line.setAttribute('role', 'group');
  const yes = el('button', 'session-link session-yes', 'Yes');
  yes.type = 'button';
  yes.addEventListener('click', () => void closeCard(sessionId));
  const no = el('button', 'session-link session-no', 'No');
  no.type = 'button';
  no.addEventListener('click', () => { closeAsking = null; render(true); });
  line.append(el('span', '', outside ? OUTSIDE_CLOSE_CONFIRM : 'Close this Claude?'), yes, el('span', 'session-sep', '·'), no);
  return line;
}

// The Sessions panel's own Close path; a refusal stays on the card as a note.
async function closeCard(sessionId: string): Promise<void> {
  closeAsking = null;
  closingIds.add(sessionId);
  notes.delete(sessionId);
  render(true);
  const note = await sessionsPanel.closeSession(sessionId);
  if (note) notes.set(sessionId, note);
  else await sessionsPanel.refresh(); // fresh rows drop the closed card
  closingIds.delete(sessionId);
  render(true);
}

// Where a briefing item happened: its test run, else its session's tab (at its reply), else that session's card.
function openSinceItem({ event }: SinceItem): void {
  const runId = event.target?.runId;
  if (runId) { close(); window.dispatchEvent(new CustomEvent(OPEN_TEST_RUN_EVENT, { detail: runId })); return; }
  const card = lastCards.find((c) => c.sessionId === event.sessionId);
  if (!card) { if (event.sessionId) { close(); void window.pastel.history.resume(event.sessionId, false); } return; } // closed since: History reopens it
  const replyId = event.target?.replyId;
  void choose(card, false).then(() => { if (replyId && card.tabId) setTimeout(() => reader.showReply([replyId]), 0); });
}

function sinceItem(item: SinceItem): HTMLLIElement {
  const li = el('li', 'board-since-item');
  const open = el('button', 'board-since-open');
  open.type = 'button';
  open.append(el('span', 'board-since-badge', item.badge), el('span', 'board-since-text', item.text), ...(item.session ? [el('span', 'board-since-session', item.session)] : []));
  open.disabled = !item.event.target?.runId && !item.event.sessionId;
  open.title = `Open: ${item.text}`;
  open.addEventListener('click', () => openSinceItem(item));
  li.append(open);
  return li;
}

// The line compares against the previous open, then this open becomes the one the next line compares against.
async function paintSince(): Promise<void> {
  const [state, events] = await Promise.all([window.pastel.config.get(), window.pastel.activity.list()]);
  if (isIpcError(state) || isIpcError(events)) { since.hidden = true; return; }
  const lastLooked = state.config.board.lastLooked;
  const line = sinceLine(events, lastLooked, sessionsPanel.sinceText(lastLooked));
  since.textContent = line ?? '';
  since.hidden = !line;
  const { items, more } = sinceItems(events, lastLooked);
  sinceList.replaceChildren(...items.map(sinceItem), ...(more ? [el('li', 'board-since-more', `+${more} more`)] : []));
  sinceList.hidden = !items.length;
  await window.pastel.config.save({ board: { lastLooked: Date.now() } });
}

function branchOptions(cards: readonly BoardCard[]): void {
  const branches = new Set<string>();
  for (const card of cards) { const b = coord.session(card.sessionId)?.branch; if (b) branches.add(b); }
  if (branchFilter) branches.add(branchFilter);
  const options = [['', 'All branches'], ...[...branches].sort().map((b) => [b, b])];
  const key = JSON.stringify(options);
  if (branchSelect.dataset.key !== key) {
    branchSelect.replaceChildren(...options.map(([value, label]) => Object.assign(el('option', null, label), { value })));
    branchSelect.dataset.key = key;
  }
  branchSelect.value = branchFilter ?? '';
  branchSelect.hidden = branches.size === 0;
}

const onBranch = (card: BoardCard): boolean => !branchFilter || coord.session(card.sessionId)?.branch === branchFilter;

function filterButtons(cards: readonly BoardCard[]): HTMLButtonElement[] {
  return BOARD_FILTERS.map((id) => {
    const count = cards.filter((c) => matchesFilter(c, id)).length;
    const button = el('button', 'board-filter', `${FILTER_WORDS[id]} ${count}`);
    button.type = 'button';
    button.dataset.filter = id;
    button.setAttribute('aria-pressed', String(id === filter));
    button.addEventListener('click', () => { filter = id; leaveStartList(); render(true); }); // a pick leaves the start list
    return button;
  });
}

function folderOffNote(): HTMLElement {
  const note = el('div', 'board-empty board-folder-off');
  const allow = el('button', 'flow-button board-allow', 'Allow');
  allow.type = 'button';
  allow.addEventListener('click', () => window.dispatchEvent(new Event('petal:allow-folder')));
  note.append(el('p', null, 'Petal isn’t reading your Claude folder, so the board can’t see your sessions.'), allow);
  return note;
}

const summaryText = (cards: readonly BoardCard[]): string => {
  const waiting = cards.filter((c) => c.status === 'waiting').length;
  const open = `${cards.length} open`;
  return waiting ? `${open} · ${waiting} waiting on you` : open;
};

// "· 1 not followed · Show": outside sessions she stopped following, still running, one click from coming back.
function hiddenLine(): HTMLElement[] {
  const live = new Set(lastView?.live?.map((s) => s.sessionId) ?? []);
  const count = [...sessionsPanel.hiddenIds()].filter((id) => live.has(id)).length;
  if (!count) return [];
  const show = el('button', 'session-link board-show-hidden', 'Show');
  show.type = 'button';
  show.addEventListener('click', () => { sessionsPanel.showHidden(); render(true); });
  return [el('span', 'board-hidden-note', ` · ${hiddenNote(count)} · `), show];
}

// Keeps the focused card focused across a re-render, so a 2s tick never drops her place.
function render(force = false): void {
  if (!isOpen()) return;
  if (!folderAllowed) {
    summary.textContent = '';
    filterRow.replaceChildren();
    grid.replaceChildren(folderOffNote());
    shownKey = 'folder-off';
    return;
  }
  const all = sortCards(sources(lastView?.rows).map(toCard));
  lastCards = all;
  branchOptions(all);
  const cards = all.filter(onBranch);
  const shown = filterCards(cards, filter);
  const stops = cards.map((c) => (c.tabId ? stopClaude.phaseOf(c.tabId) : 'hidden'));
  const sessionsView = !codeReviewTask.isOpen();
  filterRow.hidden = !sessionsView;
  stagesView.toggleElement().hidden = !sessionsView;
  grid.hidden = !sessionsView;
  closed.hidden = !sessionsView;
  today.hidden = !sessionsView;
  waiting.setShown(sessionsView);
  const agentRows = lastView?.rows?.map((r) => [r.subagents, r.children]);
  const orphans = lastView?.orphans ?? [];
  const ended = lastView?.endedToday ?? [];
  const byStage = stagesView.isOn();
  stagesView.paintToggle();
  rail.hidden = !byStage || !sessionsView;
  const key = JSON.stringify([stagesView.stateKey(), filter, [...collapsedRepos], showIdle, foldOn, branchFilter, cards, agentRows, ended, cards.map((c) => sessionsPanel.sinceText(c.updatedAt)), [...notes], [...confirms], closeAsking, stopAsking, pickAsking, [...sessionsPanel.hiddenIds()], [...closingIds], stops, orphans, waiting.shownItems(), factoryJobs.allJobs().map((j) => `${j.id}:${j.state}:${j.waitReason ?? ''}`), coord.current(), distillCard.stateKey(cards.map((c) => c.tabId))]);
  if (!force && key === shownKey) return;
  shownKey = key;
  const focusedId = (document.activeElement as HTMLElement | null)?.closest('.board-card')?.getAttribute('data-session-id');
  const focusedFilter = (document.activeElement as HTMLElement | null)?.closest('.board-filter')?.getAttribute('data-filter');
  summary.replaceChildren(summaryText(cards), ...hiddenLine());
  filterRow.replaceChildren(...filterButtons(cards));
  const empty = cards.length ? `Nothing ${FILTER_WORDS[filter].toLowerCase()} right now.` : lastView ? NO_SESSIONS : 'Looking for sessions…';
  // Waiting on you and Headless runs keep their fixed places above and below the grid; the grid holds the repo groups.
  const { shown: awake, folded } = !foldOn || byStage || showIdle || filter === 'idle' ? { shown, folded: [] } : foldIdle(shown, Date.now());
  const sections = boardSections({ cards: awake, waiting: waiting.shownItems().length > 0, headless: orphans.length > 0 });
  if (!byStage) reviewLane.fold(null); // By repo shows the whole lane
  const groups = byStage ? stagesView.columns(shown, stageCardElement, workLine) : [...sections.flatMap((section) => (section.kind === 'repo' ? [repoElement(section)] : [])), ...(folded.length ? [foldedRow(folded.length)] : [])];
  grid.classList.toggle('board-stages', byStage);
  grid.replaceChildren(...(groups.length ? groups : [el('li', 'board-empty', empty)]));
  renderOrphans(orphans, sessionsView);
  renderEnded(ended, sessionsView);
  const focusedRepo = (document.activeElement as HTMLElement | null)?.closest('.board-repo-head')?.getAttribute('data-repo');
  const focusedStage = (document.activeElement as HTMLElement | null)?.closest('.board-stage-head')?.getAttribute('data-stage');
  if (focusedId) grid.querySelector<HTMLElement>(`.board-card[data-session-id="${CSS.escape(focusedId)}"]`)?.focus();
  else if (focusedRepo) grid.querySelector<HTMLElement>(`.board-repo-head[data-repo="${CSS.escape(focusedRepo)}"]`)?.focus();
  else if (focusedStage) grid.querySelector<HTMLElement>(`.board-stage-head[data-stage="${CSS.escape(focusedStage)}"]`)?.focus();
  else if (focusedFilter) filterRow.querySelector<HTMLElement>(`[data-filter="${focusedFilter}"]`)?.focus();
}

// Arrow keys move between cards by the grid's own columns; Enter opens (it is a button).
grid.addEventListener('keydown', (event) => {
  const cards = [...grid.querySelectorAll<HTMLElement>('.board-card')];
  const at = cards.indexOf(event.target as HTMLElement);
  if (at === -1) return;
  const ownList = [...(cards[at]?.closest('.board-repo-cards, .board-stage-cards')?.querySelectorAll<HTMLElement>('.board-card') ?? [])];
  const top = ownList[0]?.offsetTop;
  const columns = Math.max(1, ownList.filter((c) => c.offsetTop === top).length);
  const moves: Record<string, number> = { ArrowRight: at + 1, ArrowLeft: at - 1, ArrowDown: at + columns, ArrowUp: at - columns, Home: 0, End: cards.length - 1 };
  const next = moves[event.key];
  if (next === undefined) return;
  event.preventDefault();
  cards[Math.min(Math.max(next, 0), cards.length - 1)]?.focus();
});

factoryJobs.onChange(() => render());
stagesView.init(() => render());

export function open(): void {
  if (!overlays.show('board')) return;
  shownKey = '';
  callCounts.clear();
  void paintSince();
  void stagesView.refresh();
  render(true);
  waiting.refresh();
  void workflow.showToday(todayBody); // once per open; Today changes slowly
  following = true;
  sessionsPanel.setBoardOpen(true); // fresh rows now, then every 2s while open
  // Focus without scrolling: the Board always opens at its top, the Waiting on you lane in view.
  (grid.querySelector<HTMLElement>('.board-card') ?? filterRow.querySelector<HTMLElement>('.board-filter') ?? view).focus({ preventScroll: true });
  view.scrollTop = 0;
}

// The start screen: 'waiting' opens on the last day's asks (Waiting filter, recent lane); 'board' opens it plainly.
export function openStart(kind: StartScreen): void {
  if (kind === 'waiting') { filter = 'waiting'; startList = true; waiting.setRecentOnly(true); }
  if (isOpen()) { render(true); view.scrollTop = 0; } else open();
}

export function close(): void {
  overlays.hide('board');
}

export const toggle = (): void => (isOpen() ? close() : open());

// Snapshot harness: what the Board shows, and back to its defaults between steps.
export const filters = () => ({ filter, branchFilter, since: since.hidden ? null : since.textContent });
// Snapshot harness: most steps count every card, so folding is off for them and on for its own check.
export function setFoldIdle(on: boolean): void { foldOn = on; render(true); }

export function resetFilters(): void {
  filter = 'all';
  leaveStartList();
  branchFilter = null;
  shownKey = '';
}

// Follows her folder choice; Allow fills an open board on the next tick.
export function setFolderAllowed(allowed: boolean): void {
  folderAllowed = allowed;
  render(true);
}

sessionsPanel.onView((next) => {
  lastView = next;
  render();
});
favorites.onChange(() => render());
coord.onChange(() => render());
// The overlay can close by Esc or by another view opening: stop asking for digests then.
new MutationObserver(() => {
  if (!view.hidden || !following) return;
  following = false;
  sessionsPanel.setBoardOpen(false);
  notes.clear();
  confirms.clear();
  closeAsking = null;
  stopAsking = null;
  pickAsking = null;
  showIdle = false;
  if (startList) filter = 'all'; // the next open is a plain Board
  leaveStartList();
  if (codeReviewTask.isOpen()) codeReviewTask.close();
})
  .observe(view, { attributes: true, attributeFilter: ['hidden'] });
window.addEventListener('petal:open-board', open);
window.addEventListener(stopClaude.CHANGED_EVENT, () => render(true));
window.addEventListener(distillCard.CHANGED_EVENT, () => render(true));
window.addEventListener(waiting.CHANGED_EVENT, () => { render(); sessionsPanel.repaintPill(); });
sessionsPanel.useWaiting(isWaiting); // the pill counts waiting the way the cards do
window.pastel.onToggleBoard(toggle);
byId('board-button').addEventListener('click', toggle);

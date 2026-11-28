// Board's "Waiting on you" lane, read through the one shared needsYou() (shared/needs-you.ts).
// This window reports its tabs (screen prompt, open Decide) to main; main merges every window and headless child
// into one ranked lane, sends it back, sets the dock badge and notifies. The lane and the dock Board count draw it.
import { OUTSIDE_MARK } from '../shared/outside-sessions';
import * as follow from './follow';
import * as overlays from './overlays';
import * as tabs from './tabs';
import * as reader from './reader';
import * as sessionsPanel from './sessions-panel';
import { byId, el, isIpcError } from './dom';
import { renderInline } from './markdown';
import { sinceText } from './sessions-panel';
import { sessionNameEl } from './session-name';
import { parsePermissionPrompt, screenAsk, type ScreenAsk } from '../shared/prompt-answer';
import { laneItems, waitingItems } from '../shared/waiting';
import { agentsRunningText, badgeCount, needsAttention, nextNeed, selectPaneCommand, withoutHidden, type Need, type OpenDecide, type SessionSignals, type TerminalWhere } from '../shared/needs-you';
import { trailingQuestion } from '../shared/reply-question';
import { childAgentId } from '../shared/subsessions';
import { recentAsks } from '../shared/start-screen';
import { moveOfNeed } from '../shared/your-move';
import * as decisions from './decisions';

const SCREEN_TICK_MS = 2000; // screens are only readable here, so this window watches its own
export const CHANGED_EVENT = 'petal:waiting-changed';

const badge = byId('board-button').querySelector<HTMLElement>('.dock-badge') ?? el('span', 'dock-badge');
const lane = el('section', 'waiting-lane');
lane.id = 'waiting';
lane.setAttribute('aria-label', 'Waiting on you');
const list = el('ul', 'waiting-list');
list.setAttribute('aria-label', 'Waiting on you');
lane.append(el('h3', 'waiting-title', 'Waiting on you'), list);
lane.hidden = true;

let fromMain: Need[] = []; // the merged lane as main sent it
let needs: Need[] = []; // less the outside sessions she stopped following
let shown = true; // the Board's cards; Code review hides the lane
let queued = false;
let reportedKey = '';
let arrived = false; // main has sent its first merged lane
let recentOnly = false; // the start screen's list: asks from the last day only
const askSeen = new Map<string, { ask: ScreenAsk; since: number }>(); // by tab: when its prompt first showed

// The lane element, placed by the Board above its cards.
export const element = (): HTMLElement => lane;
export const isOpen = (): boolean => overlays.isOpen('board');
export const shownItems = (): readonly Need[] => needs;
export const count = (): number => badgeCount(needs);
const LANE_WAIT_MS = 3000; // main's first lane follows this window's first report; never hold a launch longer

// Resolves once main's first lane is here, or after the wait: launch choices read the lane, never an empty guess.
export function laneReady(): Promise<void> {
  if (arrived) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => { clearTimeout(timer); window.removeEventListener(CHANGED_EVENT, done); resolve(); };
    const timer = setTimeout(done, LANE_WAIT_MS);
    window.addEventListener(CHANGED_EVENT, done);
  });
}
// The Board's card status reads this, so a card and the lane never disagree.
export const needOf = (sessionId: string): Need | undefined => needs.find((n) => n.sessionId === sessionId);
// Waiting on her in the sense that counts: a card's status, the pill's "N waiting". A trailing question in a reply does not.
export const attentionOf = (sessionId: string): Need | undefined => { const need = needOf(sessionId); return need && needsAttention(need) ? need : undefined; };

function openDecide(tabId: string, title: string, update: NonNullable<tabs.Tab['update']>): OpenDecide | null {
  const item = laneItems(waitingItems([{ tabId, title, replies: update.replies, waiting: update.waiting }]))[0];
  return item ? { text: item.text, replyId: item.replyId, at: item.at } : null;
}

// The newest reply's closing question to her, while Claude is idle and she has sent nothing since.
function askedInReply(tab: tabs.Tab, update: NonNullable<tabs.Tab['update']>): OpenDecide | null {
  const newest = update.replies[0];
  if (!newest || update.state !== 'live' || update.busy || update.waiting.length || tab.pending.length) return null;
  const text = trailingQuestion(newest.markdown);
  const at = Date.parse(newest.timestamp ?? '');
  return text ? { text, replyId: newest.id, at: Number.isFinite(at) ? at : null } : null;
}

// One signal per tab with a Claude session; children are added by main, which sees them.
function signals(now = Date.now()): SessionSignals[] {
  return tabs.ids().flatMap((tabId): SessionSignals[] => {
    const tab = tabs.get(tabId);
    const update = tab?.update;
    if (!tab || !update?.sessionId) { askSeen.delete(tabId); return []; }
    const ask = update.state === 'live' ? screenAsk(tabs.screenLines(tab)) : null;
    const seen = askSeen.get(tabId);
    if (!ask) askSeen.delete(tabId);
    else if (seen?.ask !== ask) askSeen.set(tabId, { ask, since: now });
    return [{
      sessionId: update.sessionId,
      tabId,
      windowId: null, // main stamps the window
      title: update.label,
      ask,
      askSince: ask ? askSeen.get(tabId)?.since ?? now : null,
      decide: openDecide(tabId, update.label, update),
      asked: askedInReply(tab, update),
      children: [],
    }];
  });
}

// Sends only when something changed; main answers with the merged lane.
export function refresh(): void {
  const next = signals();
  const key = JSON.stringify(next);
  if (key === reportedKey) return;
  reportedKey = key;
  window.pastel.waiting.report(next);
}

// A session in this window: its tab (and reply, or the child's agent panel). Elsewhere: History's resume, which focuses its window.
export async function openNeed(need: Need): Promise<void> {
  close();
  if (need.kind === 'job') { // a factory job: its row in Factory › Jobs
    const customize = await import('./customize');
    await customize.open('factory');
    const row = document.querySelector<HTMLElement>(`#customize .fj-job[data-job="${CSS.escape(need.jobId ?? '')}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus(); // the row, not its first button: Enter must never approve a merge by accident
    return;
  }
  if (need.here && need.tabId && tabs.get(need.tabId)) {
    tabs.activate(need.tabId);
    const { replyId, childSessionId } = need;
    if (childSessionId) sessionsPanel.openAgentFor(need.sessionId, childAgentId(childSessionId));
    else if (replyId) setTimeout(() => reader.showReply([replyId]), 0); // after the tab's replies are on screen
    return;
  }
  if (need.outside && !need.childSessionId) { // started in another app: watch it here, she answers where it runs
    const note = await follow.start(need.sessionId, need.title);
    if (note) console.error('[petal] could not follow the waiting session:', note);
    else if (need.replyId) setTimeout(() => reader.showReply([need.replyId as string]), 300);
    return;
  }
  if (need.childSessionId && !need.tabId) {
    sessionsPanel.openAgentFor(need.sessionId, childAgentId(need.childSessionId)); // a parent outside Petal: its child still opens
    return;
  }
  const result = await window.pastel.history.resume(need.sessionId, false);
  if (isIpcError(result)) console.error('[petal] could not open the waiting session:', result.error);
}

let lastJumped: string | null = null; // the session Go to Next Waiting opened last

// ⌘J: each press opens the next row of the lane, most urgent and oldest first. Nothing waiting: nothing happens.
export function openNext(): void {
  const need = nextNeed(needs, lastJumped, tabs.active()?.id ?? null);
  if (!need) return;
  lastJumped = need.sessionId;
  void openNeed(need);
}

function row(need: Need): HTMLLIElement {
  const li = el('li', `waiting-row waiting-row-waiting waiting-${need.kind}`);
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  if (need.tabId) li.dataset.tabId = need.tabId;
  li.dataset.sessionId = need.sessionId;
  li.addEventListener('click', (event) => { if (!(event.target as Element).closest('a[href]')) void openNeed(need); });
  li.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    void openNeed(need);
  });
  // Her move, from the one source the Board card and the reader read; a reply's ask keeps its links.
  const move = moveOfNeed(need);
  const text = el('div', 'waiting-text');
  if (move) li.dataset.move = move.kind;
  if (move?.kind === 'asked' && need.text) {
    text.innerHTML = renderInline(need.text);
    for (const img of text.querySelectorAll('img')) img.replaceWith(img.alt); // never loads a raw src
  } else text.textContent = move?.text ?? need.reason;
  const meta = el('p', 'waiting-meta');
  meta.append(sessionNameEl('span', 'waiting-session', need.title));
  if (!need.here && need.kind !== 'job') meta.append(el('span', 'waiting-where', need.outside ? OUTSIDE_MARK : 'other window')); // a job has no window
  const ago = sinceText(need.since);
  if (ago) meta.append(el('span', 'waiting-ago', ago));
  const running = agentsRunningText(need.agentsRunning);
  if (running) meta.append(el('span', 'waiting-running', running));
  if (need.where) meta.append(...whereParts(need.where));
  li.append(text, meta);
  const actions = needActions(need);
  if (actions) li.append(actions);
  return li;
}

const actionButton = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
  const b = el('button', 'waiting-action', label);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', (event) => { event.stopPropagation(); onClick(); }); // acting is not opening the row
  b.addEventListener('keydown', (event) => event.stopPropagation());
  return b;
};

// The ask answered right here: a permission prompt's own options (as the prompt dock offers them), else Answer, which
// opens the session's tab; a session outside this window gets Open session.
function needActions(need: Need): HTMLElement | null {
  if (need.kind === 'job' || need.kind === 'child') return null;
  const box = el('div', 'waiting-actions');
  const withClose = (): HTMLElement => { if (!need.outside) box.append(closeButton(need.sessionId)); return box; };
  const tab = need.here && need.tabId ? tabs.get(need.tabId) : undefined;
  if (!tab || need.outside) {
    box.append(actionButton('Open session', 'Open this session to answer it', () => void openNeed(need)));
    return withClose();
  }
  const permission = need.kind === 'permission' ? parsePermissionPrompt(tabs.screenLines(tab)) : null;
  if (permission) {
    for (const option of permission.options) {
      box.append(actionButton(option.label, `${permission.question}: ${option.label}`, () => {
        decisions.answerPermission(tab.id, permission, option);
        box.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      }));
    }
    return withClose();
  }
  box.append(actionButton('Answer', 'Open the session’s tab to answer', () => void openNeed(need)));
  return withClose();
}

// Close on a waiting item too: the first click asks, the second closes through the Board's one Close path.
function closeButton(sessionId: string): HTMLButtonElement {
  let asking = false;
  const b = actionButton('Close', 'Close this Claude session', async () => {
    if (!asking) { asking = true; b.textContent = 'Close it? Yes'; return; }
    b.disabled = true;
    b.textContent = 'Closing…';
    const note = await sessionsPanel.closeSession(sessionId);
    if (note) { b.disabled = false; asking = false; b.textContent = 'Close'; b.title = note; }
  });
  b.classList.add('waiting-close');
  return b;
}

// "ttys004 · tmux %3" and a Copy button for the pane's select command; Petal never types into her terminal.
function whereParts(where: TerminalWhere): HTMLElement[] {
  const label = el('span', 'waiting-tty', where.pane ? `${where.tty} · tmux ${where.pane}` : where.tty);
  label.title = 'The terminal this session runs in';
  if (!where.pane) return [label];
  const command = selectPaneCommand(where.pane);
  const copy = el('button', 'waiting-copy', 'Copy');
  copy.type = 'button';
  copy.title = command;
  copy.setAttribute('aria-label', `Copy ${command}`);
  copy.addEventListener('click', (event) => {
    event.stopPropagation(); // copying is not opening the row
    void navigator.clipboard.writeText(command).then(() => { copy.textContent = 'Copied'; }, () => { copy.textContent = 'Copy failed'; });
  });
  copy.addEventListener('keydown', (event) => event.stopPropagation()); // Enter on Copy must not open the row
  return [label, copy];
}

function renderLane(): void {
  const rows = recentOnly ? recentAsks(needs, Date.now()) : needs;
  lane.hidden = !shown || !rows.length;
  list.replaceChildren(...rows.map(row));
}

// The start screen narrows the lane to the last day's asks until she picks a filter or closes the Board.
export function setRecentOnly(on: boolean): void {
  if (on === recentOnly) return;
  recentOnly = on;
  renderLane();
}

function renderBadge(): void {
  const n = count();
  badge.textContent = n ? String(n) : '';
  badge.hidden = !n;
  badge.title = n ? `${n} waiting on you` : '';
}

// Board's Sessions view shows the lane; its other views hide it.
export function setShown(on: boolean): void {
  shown = on;
  renderLane();
}

// One report per burst of updates, after app.ts has stored them on their tabs.
function schedule(): void {
  if (queued) return;
  queued = true;
  setTimeout(() => {
    queued = false;
    refresh();
  }, 0);
}

// Waiting now lives on the Board: open and close are the Board's.
export const open = (): void => { window.dispatchEvent(new Event('petal:open-board')); };
export const close = (): void => overlays.hide('board');
export const toggle = (): void => (isOpen() ? close() : open());

function setNeeds(): void {
  needs = withoutHidden(fromMain, sessionsPanel.hiddenIds());
  renderBadge();
  if (isOpen()) renderLane();
  window.dispatchEvent(new Event(CHANGED_EVENT));
}

window.pastel.waiting.onLane((next) => { fromMain = next; arrived = true; setNeeds(); });
window.addEventListener(sessionsPanel.HIDDEN_EVENT, setNeeds);
window.pastel.waiting.hide([...sessionsPanel.hiddenIds()]); // a reloaded window follows everything again; main must not keep its old set
window.pastel.waiting.onOpen((need) => void openNeed({ ...need, here: true }));
window.pastel.waiting.onNext(openNext);
window.pastel.onReplies(schedule);
window.pastel.onTabLabel(schedule);
window.pastel.onTabClosed(schedule);
setInterval(refresh, SCREEN_TICK_MS); // a prompt appearing or leaving the screen
schedule();

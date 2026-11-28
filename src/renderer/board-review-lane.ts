// Board's Ready to review lane: finished sessions on a branch ahead of its base, their diff, a Reviewed tick, and
// Merge and remove worktree for worktrees Petal made. It mounts itself under the Board's grid and rides the sessions tick.
import * as markdown from './markdown';
import * as sessionsPanel from './sessions-panel';
import * as waiting from './waiting';
import * as coord from './coord';
import { byId, el, isIpcError } from './dom';
import { reviewSummary, type BranchReview, type WorktreeAction } from '../shared/branch-review';
import type { SessionsView } from '../shared/ipc';
import { moreToReview, type StageRun } from '../shared/board-stages';

const REFRESH_MS = 30_000; // git reads; the set of finished sessions changing refreshes sooner
const FILES_SHOWN = 6;

type Entry = { sessionId: string; name: string; review: BranchReview; run: StageRun | null };

const board = byId('board');
const section = el('section', 'board-review');
section.setAttribute('aria-label', 'Ready to review');
const list = el('ul', 'board-review-list');
const title = el('h3', 'board-lane-title', 'Ready to review');
section.append(title, list);
section.hidden = true;

let rows: NonNullable<SessionsView['rows']> = [];
let entries: Entry[] = [];
let askedKey = '';
let askedAt = 0;
let loading = false;
const diffs = new Map<string, HTMLElement>(); // open diffs by session, kept across redraws
const notes = new Map<string, string>();
let confirming: { sessionId: string; action: WorktreeAction } | null = null;
const busy = new Set<string>();
const merged = new Set<string>(); // sessions Petal merged, from its pipeline store (main records each merge), so a reload keeps them
async function loadMerged(): Promise<void> {
  const ids = await window.pastel.pipeline.merged();
  if (isIpcError(ids)) return;
  merged.clear();
  for (const id of ids) merged.add(id);
}
void loadMerged().then(() => changed());
const listeners = new Set<() => void>();
let folded: readonly string[] | null = null; // By stage: the Review column's sessions, which this lane doesn't repeat
const changed = (): void => listeners.forEach((listener) => listener());

const boardOpen = (): boolean => !board.hidden;
const grid = (): HTMLElement | null => board.querySelector<HTMLElement>(':scope > .board-grid');

// Finished: not working and not stopped on a question for her.
const finishedRows = () => rows.filter((r) => r.status !== 'busy' && !waiting.attentionOf(r.sessionId));

async function load(force = false): Promise<void> {
  const ids = finishedRows().map((r) => r.sessionId).sort();
  const key = ids.join(',');
  if (loading || (!force && key === askedKey && Date.now() - askedAt < REFRESH_MS)) return;
  loading = true;
  askedKey = key;
  askedAt = Date.now();
  const tasks = Object.fromEntries(ids.flatMap((id) => { const task = coord.session(id)?.task?.id; return task ? [[id, task]] : []; }));
  const result = ids.length ? await window.pastel.review.list(ids, tasks) : [];
  loading = false;
  if (isIpcError(result)) return;
  const names = new Map(rows.map((r) => [r.sessionId, r.name]));
  // Ahead of its base, or a Petal worktree that can still be removed.
  entries = result.filter(({ review }) => review.ahead > 0 || review.worktree).map(({ sessionId, review, run }) => ({ sessionId, name: names.get(sessionId) ?? sessionId, review, run }));
  render();
  changed();
}

function button(label: string, onClick: () => void, className = 'session-link'): HTMLButtonElement {
  const b = el('button', className, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

async function toggleDiff(entry: Entry): Promise<void> {
  if (diffs.has(entry.sessionId)) { diffs.delete(entry.sessionId); render(); return; }
  const result = await window.pastel.review.diff(entry.sessionId);
  if (isIpcError(result) || !result) { notes.set(entry.sessionId, isIpcError(result) ? result.error : 'Nothing to show.'); render(); return; }
  const column = el('div', 'reader-column board-review-diff');
  column.append(markdown.render(result.markdown)); // DOMPurify inside; the diff is untrusted text
  diffs.set(entry.sessionId, column);
  render();
}

async function mark(entry: Entry, reviewed: boolean): Promise<void> {
  const result = await window.pastel.review.mark(entry.sessionId, reviewed);
  if (isIpcError(result)) notes.set(entry.sessionId, result.error);
  else if (result) entry.review = result;
  render();
}

async function finish(entry: Entry, action: WorktreeAction): Promise<void> {
  confirming = null;
  busy.add(entry.sessionId);
  render();
  const result = await window.pastel.review.worktree(entry.sessionId, action);
  busy.delete(entry.sessionId);
  notes.set(entry.sessionId, isIpcError(result) ? result.error : result.note);
  if (!isIpcError(result) && result.ok) diffs.delete(entry.sessionId);
  if (!isIpcError(result) && result.ok && action === 'merge') { merged.add(entry.sessionId); await loadMerged(); }
  await load(true);
  render();
}

const CONFIRM_WORDS: Record<WorktreeAction, (r: BranchReview) => string> = {
  merge: (r) => `Merge ${r.branch} into ${r.base} and remove its worktree? The branch is kept. Close its session after.`,
  remove: (r) => `Remove this worktree? Its commits stay on ${r.branch}. Close its session after.`,
};

function confirmLine(entry: Entry, action: WorktreeAction): HTMLElement {
  const line = el('p', 'board-confirm board-review-confirm');
  line.setAttribute('role', 'group');
  line.append(el('span', '', CONFIRM_WORDS[action](entry.review)),
    button('Yes', () => void finish(entry, action), 'session-link session-yes'),
    el('span', 'session-sep', '·'),
    button('No', () => { confirming = null; render(); }, 'session-link session-no'));
  return line;
}

function filesList(review: BranchReview): HTMLElement {
  const files = el('ul', 'board-review-files');
  for (const f of review.files.slice(0, FILES_SHOWN)) {
    const item = el('li', 'board-review-file');
    item.append(el('span', 'board-review-path', f.file), el('span', 'board-review-count', f.added === null ? 'binary' : `+${f.added} −${f.removed ?? 0}`));
    item.title = f.file;
    files.append(item);
  }
  const more = review.files.length - FILES_SHOWN;
  if (more > 0) files.append(el('li', 'board-review-more', `+${more} more`));
  return files;
}

function entryElement(entry: Entry): HTMLLIElement {
  const { review, sessionId } = entry;
  const item = el('li', 'board-review-item');
  item.dataset.sessionId = sessionId;
  const head = el('p', 'board-review-head');
  head.append(el('span', 'board-review-name', entry.name), el('span', 'board-review-branch', review.branch));
  item.append(head, el('p', 'board-review-summary', review.ahead ? reviewSummary(review) : `Nothing committed on ${review.branch} yet`));
  if (review.files.length) item.append(filesList(review));

  const actions = el('div', 'board-actions board-review-actions');
  if (review.ahead) {
    const open = diffs.has(sessionId);
    const diffButton = button(open ? 'Hide diff' : 'Open diff', () => void toggleDiff(entry));
    diffButton.setAttribute('aria-expanded', String(open));
    const tick = el('label', 'board-review-tick');
    const box = el('input');
    box.type = 'checkbox';
    box.checked = review.reviewed;
    box.addEventListener('change', () => void mark(entry, box.checked));
    tick.append(box, ' Reviewed');
    tick.title = 'Holds until a new commit lands on this branch';
    actions.append(diffButton, tick);
  }
  if (review.worktree) {
    const working = busy.has(sessionId);
    if (!review.mergeBlocked) actions.append(button(working ? 'Working…' : 'Merge and remove worktree', () => { confirming = { sessionId, action: 'merge' }; render(); }));
    actions.append(button(working ? 'Working…' : 'Remove worktree', () => { confirming = { sessionId, action: 'remove' }; render(); }));
    actions.querySelectorAll('button').forEach((b) => { b.disabled ||= working; });
  }
  item.append(actions);
  if (review.worktree && review.mergeBlocked && review.ahead) item.append(el('p', 'board-review-why', `Merge needs the main checkout: ${review.mergeBlocked}.`));
  if (confirming?.sessionId === sessionId) item.append(confirmLine(entry, confirming.action));
  const note = notes.get(sessionId);
  if (note) item.append(el('p', 'board-note', note));
  const diff = diffs.get(sessionId);
  if (diff) item.append(diff);
  return item;
}

function render(): void {
  const under = grid();
  if (!under) return;
  if (!section.isConnected) under.after(section);
  const more = folded ? moreToReview(entries, folded) : entries;
  const shown = folded ? entries.filter((e) => more.includes(e) || diffs.has(e.sessionId)) : entries; // an opened diff still shows
  title.textContent = !folded ? 'Ready to review' : more.length ? 'More to review' : 'Review';
  section.hidden = !boardOpen() || under.hidden || !shown.length;
  if (section.hidden) return;
  const focused = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('.board-review-item')?.dataset.sessionId;
  list.replaceChildren(...shown.map(entryElement));
  if (focused) list.querySelector<HTMLElement>(`.board-review-item[data-session-id="${CSS.escape(focused)}"] button`)?.focus();
}

// What Board's By stage view reads: each finished branch's commits ahead and newest test run, and Petal's merges.
export const facts = (sessionId: string): { ahead: number; branch: string; run: StageRun | null } | null => {
  const entry = entries.find((e) => e.sessionId === sessionId);
  return entry ? { ahead: entry.review.ahead, branch: entry.review.branch, run: entry.run } : null;
};
export const wasMerged = (sessionId: string): boolean => merged.has(sessionId);
export const stateKey = (): string => JSON.stringify([entries.map((e) => [e.sessionId, e.review.ahead, e.run]), [...merged]]);
export function onChange(listener: () => void): void { listeners.add(listener); }

// By stage passes the Review column's sessions (folded under it); By repo passes null and the whole lane shows.
export function fold(reviewIds: readonly string[] | null): void {
  if (JSON.stringify(reviewIds) === JSON.stringify(folded)) return;
  folded = reviewIds;
  render();
}

// Review's card button: the branch's diff opened in this lane, scrolled to.
export async function openDiff(sessionId: string): Promise<void> {
  const entry = entries.find((e) => e.sessionId === sessionId);
  if (!entry) return;
  if (!diffs.has(sessionId)) await toggleDiff(entry);
  const item = list.querySelector<HTMLElement>(`.board-review-item[data-session-id="${CSS.escape(sessionId)}"]`);
  item?.scrollIntoView({ block: 'start' });
  item?.querySelector<HTMLElement>('button')?.focus();
}

sessionsPanel.onView((view) => {
  rows = view.rows ?? [];
  if (boardOpen()) void load();
  render(); // the grid may have hidden for Code review since the last tick
});
// Opening the Board asks git afresh; closing it drops what was open.
new MutationObserver(() => {
  if (boardOpen()) { void load(true); return; }
  diffs.clear();
  notes.clear();
  confirming = null;
  render();
}).observe(board, { attributes: true, attributeFilter: ['hidden'] });

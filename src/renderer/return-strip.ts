// "Back in <tab>": on returning to a tab she left 2+ minutes ago that changed meanwhile, one card in the status
// strip's slot (the strip hides while it shows): what she asked, a counted list of what changed, and her move with
// its buttons. Never modal, never takes focus; scrolling past it, sending a message or Esc dismisses it.
import * as tabs from './tabs';
import * as promptDock from './prompt-dock';
import * as overlays from './overlays';
import * as decisions from './decisions';
import { el, isIpcError } from './dom';
import { OPEN_TEST_RUN_EVENT } from './conclusion-banner';
import { agoText, changes, showsReturn, RETURN_MS, type Change, type TabLook } from '../shared/return-strip';
import { lastAskOf, MOVE_LABELS, moveOfNeed, newestNext, yourMove, type YourMove } from '../shared/your-move';
import { decisionText, optionWords, permissionTool } from '../shared/decisions';
import { screenAsk } from '../shared/prompt-answer';
import { oneLine } from '../shared/one-line';
import type { TabId } from '../shared/types';
import type { Need } from '../shared/needs-you';

export const SENT_EVENT = 'petal:message-sent'; // composer.ts sends it: a message answers the card
export const SHOWN_EVENT = 'petal:return-strip'; // detail: shown or not; the reader hides the strip and pink line
const SCROLL_DISMISS_PX = 160; // scrolled this far from where the card appeared: she has moved on
const OPTION_CHARS = 26;

// Where the card's chips take her; the reader does the scrolling.
export type JumpTarget = 'rule' | 'end' | 'files';
export interface Hooks { jump: (target: JumpTarget) => void; openCalls: (sessionId: string) => void }
let hooks: Hooks = { jump: () => {}, openCalls: () => {} };
let needOf: (sessionId: string) => Need | undefined = () => undefined; // app.ts: the Waiting lane's row, so the card and lane agree
export const setNeedOf = (read: typeof needOf): void => { needOf = read; };

interface Away { leftAt: number; before: TabLook; seenId: string | null; git: Promise<string | null> }
const away = new Map<TabId, Away>();

const card = el('section', 'return-strip');
card.id = 'return-strip';
card.setAttribute('role', 'status');
card.hidden = true;
const askLine = el('p', 'rs-line rs-ask');
const sinceLine = el('p', 'rs-line rs-since');
const moveLine = el('p', 'rs-line rs-move');
const close = el('button', 'rs-close', '×');
close.type = 'button';
close.title = 'Dismiss (Esc)';
close.setAttribute('aria-label', 'Dismiss');
close.addEventListener('click', () => dismiss());
card.append(askLine, sinceLine, moveLine, close);

let shownFor: TabId | null = null;
let carriesPermission = false; // the card shows the permission's Yes / No, so the dock's bar steps aside
let scrollBase: number | null = null;
let seq = 0;
let scroller: HTMLElement | null = null;

export const element = (): HTMLElement => card;
export const isShown = (): boolean => !card.hidden;
export const shownTab = (): TabId | null => shownFor;

export function init(options: { scroller: HTMLElement } & Hooks): void {
  scroller = options.scroller;
  hooks = { jump: options.jump, openCalls: options.openCalls };
  scroller.addEventListener('scroll', () => {
    if (!isShown() || scrollBase === null || !scroller) return;
    if (Math.abs(scroller.scrollTop - scrollBase) > SCROLL_DISMISS_PX) dismiss();
  }, { passive: true });
}

function setShown(tabId: TabId | null): void {
  const was = isShown();
  shownFor = tabId;
  card.hidden = tabId === null;
  const strip = document.getElementById('reader-status-strip');
  if (strip && tabId !== null) strip.hidden = true; // at once, so the header never shows both; the reader keeps it so
  promptDock.setCompact(tabId !== null && carriesPermission);
  if (was !== isShown()) window.dispatchEvent(new CustomEvent(SHOWN_EVENT, { detail: isShown() }));
}

export function dismiss(): void {
  seq++; // a read still on its way must not bring it back
  scrollBase = null;
  setShown(null);
}

// What a tab looks like now; git is filled in by the caller once read.
function lookOf(tabId: TabId, git: string | null): TabLook {
  const tab = tabs.get(tabId);
  const update = tab?.update;
  const sessionId = update?.sessionId ?? '';
  const need = needOf(sessionId);
  const asking = Boolean(tab && update?.state === 'live' && screenAsk(tabs.screenLines(tab))) || need?.kind === 'asked' || need?.kind === 'decide';
  return { replyIds: update?.replies.map((r) => r.id) ?? [], busy: Boolean(update?.busy), asking, git };
}

const gitNow = async (tabId: TabId): Promise<string | null> => {
  const result = await window.pastel.place.changes(tabId, 0);
  return isIpcError(result) ? null : result.git;
};

// She is leaving this tab: remember what it looked like and take a cheap git snapshot, without waiting on it.
export function left(tabId: TabId, seenId: string | null, now = Date.now()): void {
  if (shownFor === tabId) dismiss();
  if (!tabs.get(tabId)?.update?.sessionId) { away.delete(tabId); return; }
  const git = gitNow(tabId);
  const before = lookOf(tabId, null);
  away.set(tabId, { leftAt: now, before, seenId, git });
}

// Snapshot harness: pretend she left this tab `ms` ago.
export function setLeftAt(tabId: TabId, ms: number): boolean {
  const record = away.get(tabId);
  if (!record) return false;
  record.leftAt = Date.now() - ms;
  return true;
}

// She is back on this tab: show the card when she was gone 2+ minutes and something changed.
export async function arrived(tabId: TabId): Promise<boolean> {
  const record = away.get(tabId);
  away.delete(tabId);
  if (shownFor !== tabId) dismiss();
  if (!record || Date.now() - record.leftAt < RETURN_MS) return false;
  const token = ++seq;
  const [found, entry, gitBefore] = await Promise.all([window.pastel.place.changes(tabId, record.leftAt), window.pastel.resumeNotes.awayTab(tabId, record.leftAt), record.git]);
  if (token !== seq || tabs.active()?.id !== tabId) return false;
  const after = lookOf(tabId, isIpcError(found) ? null : found.git);
  const before = { ...record.before, git: gitBefore };
  const list = changes(before, after, record.seenId, isIpcError(found) ? null : found.tests);
  if (!showsReturn({ leftAt: record.leftAt, now: Date.now(), before, list })) return false;
  const ask = (!isIpcError(entry) && entry?.lastAsk !== 'No prompts yet.' ? entry?.lastAsk : null) || lastAskOf(tabs.get(tabId)?.update) || 'No prompts yet.';
  await paint(tabId, ask, Date.now() - record.leftAt, list, isIpcError(found) ? null : found.tests?.runId ?? null);
  if (token !== seq) return false;
  scrollBase = scroller?.scrollTop ?? null;
  setShown(tabId);
  return true;
}

const label = (text: string): HTMLElement => el('span', 'rs-label', text);
const sep = (): HTMLElement => { const dot = el('span', 'rs-sep', '·'); dot.setAttribute('aria-hidden', 'true'); return dot; };

function button(text: string, className: string, onClick: () => void, title = text): HTMLButtonElement {
  const b = el('button', className, text);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
}

function chip(change: Change, runId: string | null): HTMLButtonElement {
  const go: Record<Change['kind'], () => void> = {
    reply: () => hooks.jump('rule'),
    writing: () => hooks.jump('end'),
    question: () => hooks.jump('end'),
    files: () => hooks.jump('files'),
    tests: () => { if (runId) window.dispatchEvent(new CustomEvent(OPEN_TEST_RUN_EVENT, { detail: runId })); },
  };
  const b = button(change.label, `rs-chip rs-chip-${change.kind}`, go[change.kind]);
  b.dataset.kind = change.kind;
  return b;
}

// Her move for this tab, read the same way the Board and the lane read it.
function moveOf(tabId: TabId): YourMove | null {
  const tab = tabs.get(tabId);
  const update = tab?.update;
  const shown = promptDock.state();
  const permission = shown.tabId === tabId ? shown.permission : null;
  if (permission) return yourMove({ ask: 'permission', askText: [permission.title, permissionTool(permission.title, permission.details)].filter((t, i, all) => t && all.indexOf(t) === i).join(' · '), asked: null, next: null });
  const ask = tab && update?.state === 'live' ? screenAsk(tabs.screenLines(tab)) : null;
  if (ask === 'question') return yourMove({ ask: 'question', asked: null, next: null });
  return moveOfNeed(needOf(update?.sessionId ?? ''), newestNext(update?.replies ?? []));
}

// Yes / No straight from the card, through the prompt dock's one answer path (which logs the decision).
function permissionButtons(tabId: TabId): HTMLElement[] {
  const shown = promptDock.state();
  if (shown.tabId !== tabId || !shown.permission) return [];
  return shown.permission.options.map((option) => {
    const words = optionWords(option.label);
    const b = button(oneLine(words, OPTION_CHARS), 'rs-answer', () => {
      if (!promptDock.answerPermission(option.number)) return;
      moveLine.querySelectorAll<HTMLButtonElement>('.rs-answer').forEach((x) => { x.disabled = true; });
      carriesPermission = false;
      promptDock.setCompact(false); // a next prompt shows in the dock as usual
    }, `${option.number}. ${words}`);
    b.dataset.option = String(option.number);
    return b;
  });
}

async function paint(tabId: TabId, ask: string, awayMs: number, list: readonly Change[], runId: string | null): Promise<void> {
  const name = tabs.get(tabId)?.update?.label ?? '';
  card.setAttribute('aria-label', `Back in ${name}`.trim());
  card.dataset.tabId = tabId;
  askLine.replaceChildren(label('You asked'), sep(), el('span', 'rs-text', ask), sep(), el('span', 'rs-ago', agoText(awayMs)));
  askLine.title = ask;
  sinceLine.replaceChildren(label('Since you left'), sep(), ...list.map((c) => chip(c, runId)));
  const move = moveOf(tabId);
  const answers = move?.kind === 'permission' ? permissionButtons(tabId) : [];
  carriesPermission = answers.length > 0;
  // The accent is the card's only when it is where she answers: a question's own card in the dock keeps it otherwise.
  card.classList.toggle('rs-needs', carriesPermission || move?.kind === 'asked');
  const moveText = el('span', 'rs-text', move ? `${move.kind === 'next' ? '' : `${MOVE_LABELS[move.kind]}: `}${move.text}` : 'Nothing waits on you');
  moveText.title = moveText.textContent ?? '';
  moveLine.replaceChildren(label('Your move'), sep(), moveText, ...answers, button('Jump ↓', 'rs-jump', () => hooks.jump(list.some((c) => c.kind === 'reply') ? 'rule' : 'end')));
  const sessionId = tabs.get(tabId)?.update?.sessionId;
  const calls = sessionId ? await decisions.list(sessionId) : [];
  const newest = calls[0];
  if (sessionId && newest) {
    const said = decisionText(newest, agoText(Date.now() - newest.at));
    moveLine.append(button(`Your calls · ${calls.length}`, 'rs-calls', () => hooks.openCalls(sessionId), `${said.verb} ${said.tool} · ${said.ago}`));
  }
}

// Esc dismisses the card before it reaches the terminal or Claude, only while the card shows.
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !isShown() || event.defaultPrevented) return;
  if (document.querySelector('dialog[open]') || overlays.current()) return; // a dialog's or overlay's own Esc wins
  event.preventDefault();
  event.stopPropagation();
  dismiss();
}, true);
window.addEventListener(SENT_EVENT, () => { if (isShown()) dismiss(); });
tabs.onRemoved((tabId) => { away.delete(tabId); if (shownFor === tabId) dismiss(); });

// For snapshot checks: what the card says now.
export function state(): { shown: boolean; tabId: TabId | null; lines: string[]; chips: string[]; answers: string[] } {
  return {
    shown: isShown(),
    tabId: shownFor,
    lines: [askLine, sinceLine, moveLine].map((line) => [...line.children].filter((c) => !c.matches('button:not(.rs-chip)')).map((c) => c.textContent?.trim()).join(' ').replace(/\s+/g, ' ')),
    chips: [...sinceLine.querySelectorAll('.rs-chip')].map((c) => c.textContent ?? ''),
    answers: [...moveLine.querySelectorAll('.rs-answer')].map((c) => c.textContent ?? ''),
  };
}

// "While you were away": after a long unfocus, one card listing each open session's last ask, what finished and what needs her.
import * as overlays from './overlays';
import * as tabs from './tabs';
import { el, isIpcError } from './dom';
import type { AwaySession } from '../shared/ipc';

export const AWAY_MS = 20 * 60_000; // shorter breaks need no recap
const CARD_ID = 'away-card';

const PILLS: Record<AwaySession['state'], { label: string; className: string } | null> = {
  'needs-you': { label: 'Needs you', className: 'away-pill away-pill-decide' },
  finished: { label: 'Finished', className: 'away-pill away-pill-done' },
  working: { label: 'Working', className: 'away-pill away-pill-watch' },
  idle: null,
};

const minutesAway = (ms: number): string => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
};

function line(label: string, text: string, className = 'away-line'): HTMLParagraphElement {
  const row = el('p', className);
  row.append(el('span', 'away-label', label), ` ${text}`);
  return row;
}

function sessionRow(session: AwaySession, card: HTMLElement): HTMLLIElement {
  const item = el('li', 'away-row');
  const head = el('div', 'away-head');
  const open = el('button', 'away-open', session.title);
  open.type = 'button';
  open.title = 'Go to this tab';
  open.addEventListener('click', () => { tabs.activate(session.tabId); card.remove(); });
  head.append(open);
  const pill = PILLS[session.state];
  if (pill) head.append(el('span', pill.className, pill.label));
  item.append(head, line('You asked', session.lastAsk));
  if (session.needs) item.append(line('Needs you', session.needs, 'away-line away-needs'));
  if (session.finished) item.append(line('Finished', session.finished));
  if (session.doing && !session.finished) item.append(line('Doing', session.doing));
  if (session.next) item.append(line('Next', session.next));
  return item;
}

export function awayCard(sessions: readonly AwaySession[], awayMs: number): HTMLElement {
  const card = el('section', 'away-card');
  card.id = CARD_ID;
  card.setAttribute('role', 'status');
  card.setAttribute('aria-label', 'While you were away');
  const head = el('div', 'away-card-head');
  const dismiss = el('button', 'cz-quiet-button away-dismiss', 'Dismiss');
  dismiss.type = 'button';
  dismiss.addEventListener('click', () => card.remove());
  head.append(el('p', 'away-title', `While you were away · ${minutesAway(awayMs)}`), dismiss);
  const list = el('ul', 'away-list');
  list.append(...sessions.map((s) => sessionRow(s, card)));
  // The detail lives on each tab: opening one swaps this card for that tab's "Back in" card, never both.
  card.append(head, list, el('p', 'away-pointer', 'Open a session to see what changed there since you left, and your move.'));
  return card;
}

const HEAD_GAP_PX = 8;

// Below the dock and the reader's header, measured, so the card never hides Notes or Add to Library.
function cardTop(headerBottoms: readonly number[]): number {
  return Math.max(0, ...headerBottoms) + HEAD_GAP_PX;
}

function place(card: HTMLElement): void {
  const bottoms = ['sessions-dock', 'reader-head'].flatMap((id) => {
    const head = document.getElementById(id);
    return head && !head.hidden ? [head.getBoundingClientRect().bottom] : [];
  });
  const top = cardTop(bottoms);
  card.style.top = `${top}px`;
  card.style.maxHeight = `${Math.max(120, window.innerHeight - top - 16)}px`;
}

window.addEventListener('resize', () => {
  const card = document.getElementById(CARD_ID);
  if (card) place(card);
});

let awayAt: number | null = null;

async function cameBack(): Promise<void> {
  const since = awayAt;
  awayAt = null;
  if (since === null || Date.now() - since < AWAY_MS) return;
  const sessions = await window.pastel.resumeNotes.away(since);
  if (isIpcError(sessions) || !sessions.length || overlays.isOpen('board')) return; // the start screen's Board already says it
  document.getElementById(CARD_ID)?.remove(); // one card, the newest
  const card = awayCard(sessions, Date.now() - since);
  document.body.append(card);
  place(card);
}

window.addEventListener('blur', () => { awayAt ??= Date.now(); });
window.addEventListener('focus', () => void cameBack());

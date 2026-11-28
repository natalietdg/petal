// The empty reader's extra lines for an older Claude Code: the update hint, and "which log is this tab's".
// Also the launch card: the last quit's resume notes, else the last sessions to pick up.
import { el, isIpcError } from './dom';
import { timeOf } from './format';
import { whereLabel } from './history-where';
import { sessionTitle } from '../shared/session-label';
import { oldClaudeHint, SHARED_FOLDER_LINE, UPDATE_COMMAND } from '../shared/reader-notice';
import type { ReaderNotice, SessionChoice } from '../shared/types';
import type { PickUpSession, ResumeNotesSet } from '../shared/ipc';

const COPIED_MS = 1600;

function copyButton(text: string): HTMLButtonElement {
  const button = el('button', 'flow-button status-action notice-copy', 'Copy');
  button.type = 'button';
  button.addEventListener('click', async () => {
    const copied = await navigator.clipboard.writeText(text).then(() => true, () => false);
    button.textContent = copied ? 'Copied' : 'Copy failed';
    setTimeout(() => { button.textContent = 'Copy'; }, COPIED_MS);
  });
  return button;
}

// The hint as text, with the command set as code.
function hintLine(version: string): HTMLParagraphElement {
  const line = el('p', 'notice-update');
  const [before, after] = oldClaudeHint(version).split(`\`${UPDATE_COMMAND}\``);
  line.append(before, el('code', null, UPDATE_COMMAND), after ?? '', ' ', copyButton(UPDATE_COMMAND));
  return line;
}

const choiceLabel = ({ startedAt, prompt }: SessionChoice): string =>
  [startedAt ? `Started ${timeOf(startedAt)}` : 'Session', prompt ? `“${prompt.length > 60 ? `${prompt.slice(0, 60)}…` : prompt}”` : null].filter(Boolean).join(' · ');

function choiceButton(choice: SessionChoice, tabId: string): HTMLButtonElement {
  const button = el('button', 'flow-button status-action notice-choice', choiceLabel(choice));
  button.type = 'button';
  button.dataset.sessionId = choice.sessionId;
  button.addEventListener('click', () => window.pastel.pickSession(tabId, choice.sessionId));
  return button;
}

// The lines to show under (or instead of) "Claude is running", or null when there's nothing to say.
export function noticeLines(notice: ReaderNotice | null | undefined, tabId: string | null | undefined): HTMLElement[] | null {
  if (!notice) return null;
  const lines: HTMLElement[] = [];
  if (notice.choices.length && tabId) {
    const pick = el('div', 'notice-choices');
    pick.append(el('p', null, SHARED_FOLDER_LINE), ...notice.choices.map((c) => choiceButton(c, tabId)));
    lines.push(pick);
  }
  if (notice.oldVersion) lines.push(hintLine(notice.oldVersion));
  return lines.length ? lines : null;
}

// ── Pick up where you left off: the newest quit's resume notes once, else the last few sessions ──

const RESUME_ROWS = 5; // the rest appear on Show notes
const CONTINUE = 'Continue';
const PICK_UP_TITLE = 'Pick up where you left off';

// History's open path: its tab if open, else `claude --resume` in its own folder.
async function resumeFromNote(sessionId: string, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  let result = await window.pastel.history.resume(sessionId);
  if (!isIpcError(result) && 'confirm' in result) {
    result = window.confirm(result.confirm) ? await window.pastel.history.resume(sessionId, true) : { note: '' };
  }
  const note = isIpcError(result) ? `Couldn’t resume it: ${result.error}` : 'note' in result ? result.note : null;
  button.textContent = note === null ? 'Opened' : CONTINUE;
  button.disabled = note === null;
  if (note) button.title = note;
}

function continueButton(sessionId: string): HTMLButtonElement {
  const button = el('button', 'flow-button resume-notice-open', CONTINUE);
  button.type = 'button';
  button.addEventListener('click', () => void resumeFromNote(sessionId, button));
  return button;
}

function sessionRow({ title, sessionId, running, stopped }: ResumeNotesSet['sessions'][number], index: number): HTMLLIElement {
  const row = el('li', index < RESUME_ROWS ? 'resume-notice-row' : 'resume-notice-row resume-notice-extra');
  const head = el('div', 'resume-notice-head');
  head.append(el('span', 'resume-notice-title', running ? `${title} (Claude was mid-reply)` : title), continueButton(sessionId));
  row.append(head, el('p', 'resume-notice-stopped', stopped || 'No prompts yet.'));
  return row;
}

function dismissButton(card: HTMLElement): HTMLButtonElement {
  const dismiss = el('button', 'cz-quiet-button resume-notice-dismiss', 'Dismiss');
  dismiss.type = 'button';
  dismiss.addEventListener('click', () => card.remove());
  return dismiss;
}

export function resumeCard(set: ResumeNotesSet): HTMLElement {
  const card = el('div', 'resume-notice'); // not .status: the looks restyle that as a caps kicker pill
  card.setAttribute('role', 'status');
  const count = set.notes === 1 ? 'a note' : `${set.notes} notes`;
  card.append(el('p', 'resume-notice-heading', PICK_UP_TITLE), el('p', 'resume-notice-line', `When Petal last quit (${set.when}) it saved ${count} on where each session stopped.`));
  if (set.sessions.length) {
    const list = el('ul', 'resume-notice-list');
    list.append(...set.sessions.map(sessionRow));
    card.append(list);
  }
  const actions = el('div', 'resume-notice-actions');
  const reveal = el('button', 'cz-quiet-button resume-notice-reveal', 'Show notes');
  reveal.type = 'button';
  reveal.hidden = !set.sessions.length;
  reveal.addEventListener('click', () => {
    const open = card.classList.toggle('is-open'); // open: every session, each with where it stopped
    reveal.textContent = open ? 'Hide notes' : 'Show notes';
  });
  actions.append(reveal, dismissButton(card));
  card.append(actions);
  return card;
}

const DAY_MS = 86_400_000;
const dayOf = (ms: number): string => {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY_MS);
  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
};

function pickUpRow(session: PickUpSession): HTMLLIElement {
  const row = el('li', 'resume-notice-row');
  const head = el('div', 'resume-notice-head');
  const name = el('span', 'resume-notice-title', sessionTitle({ pinned: session.name, cwd: session.cwd }));
  head.append(name, continueButton(session.sessionId));
  const where = [whereLabel(session), `${dayOf(session.lastAt)} ${timeOf(session.lastAt)}`].filter(Boolean).join(' · ');
  row.append(head, el('p', 'resume-notice-where', where));
  return row;
}

export function pickUpCard(sessions: readonly PickUpSession[]): HTMLElement {
  const card = el('div', 'resume-notice resume-notice-pick-up');
  card.setAttribute('role', 'status');
  const list = el('ul', 'resume-notice-list');
  list.append(...sessions.map(pickUpRow));
  const actions = el('div', 'resume-notice-actions');
  actions.append(dismissButton(card));
  card.append(el('p', 'resume-notice-heading', PICK_UP_TITLE), list, actions);
  return card;
}

// The last quit's notes once (main marks the set shown as it hands it over); every other launch, the last sessions.
export async function offerResumeNotes(): Promise<void> {
  const set = await window.pastel.resumeNotes.latest();
  const card = !isIpcError(set) && set ? resumeCard(set) : await lastSessionsCard();
  if (card) document.querySelector('.reader-notice')?.after(card);
}

async function lastSessionsCard(): Promise<HTMLElement | null> {
  const sessions = await window.pastel.history.pickUp();
  return !isIpcError(sessions) && sessions.length ? pickUpCard(sessions) : null;
}

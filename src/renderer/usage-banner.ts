// The reader's usage-limit line: when Claude Code stopped on a limit, when it resets, what got done, and Remind me.
import { el, isIpcError } from './dom';
import { clockText, finishedText, limitHeadline, type UsageLimit } from '../shared/usage';
import type { Reply } from '../shared/types';

const LAST_LINE_CHARS = 90;

export const line = el('p', 'status reader-notice context-notice usage-limit-notice');
line.hidden = true;
line.setAttribute('role', 'status');
const headline = el('strong', 'usage-limit-headline');
const finished = el('span', 'usage-limit-finished');
const remind = el('button', 'context-notice-close usage-limit-remind', 'Remind me');
remind.type = 'button';
line.append(headline, finished, remind);

const reminded = new Set<number>(); // reset times already scheduled this run
let shownKey = '';
let resetsAt: number | null = null;

function paintRemind(): void {
  remind.hidden = resetsAt === null;
  const done = resetsAt !== null && reminded.has(resetsAt);
  remind.disabled = done;
  remind.textContent = done && resetsAt !== null ? `Reminder set for ${clockText(new Date(resetsAt))}` : 'Remind me';
  remind.title = done ? 'Petal will notify you then, while it is open' : 'Get one notification when the limit resets';
}

remind.addEventListener('click', async () => {
  if (resetsAt === null) return;
  const at = resetsAt;
  const result = await window.pastel.usage.remind(at);
  if (isIpcError(result) || !result.scheduled) { remind.textContent = 'Couldn’t set a reminder'; return; }
  reminded.add(at);
  paintRemind();
});

// First line of a reply, without Markdown marks; shown as text only.
function firstLine(markdown: string): string {
  const text = markdown.split('\n').map((l) => l.replace(/^[#>*\-\s`]+|[*_`]/g, '').trim()).find(Boolean) ?? '';
  return text.length > LAST_LINE_CHARS ? `${text.slice(0, LAST_LINE_CHARS)}…` : text;
}

// replies are newest first; the limit's own line shows as a reply and isn't counted as work.
export function paint(limit: UsageLimit | null | undefined, replies: readonly Reply[]): void {
  const done = limit ? replies.filter((r) => r.markdown.trim() !== limit.text) : [];
  const key = limit ? `${limit.at}|${limit.resetsAt}|${done.length}` : '';
  if (key === shownKey) return;
  shownKey = key;
  line.hidden = !limit;
  if (!limit) return;
  resetsAt = limit.resetsAt;
  headline.textContent = `${limitHeadline(limit)} `;
  const last = done[0] ? firstLine(done[0].markdown) : '';
  finished.textContent = `${finishedText(done.length, done[0]?.timestamp)}${last ? ` Last: “${last}”` : ''} `;
  paintRemind();
}

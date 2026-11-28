// "Your move": the one thing a session waits on her for, from one source, so the Board card, the reader and the lane agree.
// Priority: a permission or question on screen, then a reply's ask (Claude asked, an open Decide), then the newest reply's Next.
import { parseStatus } from './status-lines';
import { oneLine } from './one-line';
import { stripPasted } from './pasted-content';
import type { Need } from './needs-you';

export type MoveKind = 'permission' | 'question' | 'asked' | 'next';
export interface YourMove { kind: MoveKind; text: string }

export const MOVE_LABELS: Record<MoveKind, string> = { permission: 'Permission', question: 'Question', asked: 'Claude asked', next: 'Next' };
export const MOVE_CHARS = 160;
export const ASK_CHARS = 200; // the same cut the away card uses for "You asked"

export interface MoveSignals {
  ask: 'permission' | 'question' | null; // on her screen now
  askText?: string | null; // what the prompt asks, when known ("Bash command · npm test")
  asked: string | null; // the reply's trailing question or open Decide, plain text
  next: string | null; // the newest reply's Next line
}

const ASK_WORDS = { permission: 'Answer the permission prompt', question: 'Answer Claude’s question' } as const;

export function yourMove(s: MoveSignals): YourMove | null {
  if (s.ask) return { kind: s.ask, text: oneLine(s.askText?.trim() || ASK_WORDS[s.ask], MOVE_CHARS) };
  if (s.asked?.trim()) return { kind: 'asked', text: oneLine(s.asked, MOVE_CHARS) };
  if (s.next?.trim()) return { kind: 'next', text: oneLine(s.next, MOVE_CHARS) };
  return null;
}

// Only the newest reply's Next counts: an older reply's Next was overtaken (the stale strip the review caught).
export const newestNext = (newestFirst: readonly { markdown: string }[]): string | null => {
  const newest = newestFirst[0];
  return newest ? parseStatus(newest.markdown).next ?? null : null;
};

// Inline markdown as the plain words a one-line slot shows.
const plain = (text: string): string => text.replace(/\*\*|__|==|`/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');

// The lane's Need for a session, read as her move; a child agent's ask is a question she answers in its panel.
export function moveSignalsOfNeed(need: Need | undefined, next: string | null): MoveSignals {
  if (!need) return { ask: null, asked: null, next };
  if (need.kind === 'permission' || need.kind === 'question') return { ask: need.kind, askText: need.reason, asked: null, next };
  if (need.kind === 'child') return { ask: 'question', askText: need.reason, asked: null, next };
  if (need.kind === 'decide' || need.kind === 'asked') return { ask: null, asked: plain(need.text ?? need.reason), next };
  return { ask: null, asked: null, next };
}

export const moveOfNeed = (need: Need | undefined, next: string | null = null): YourMove | null => yourMove(moveSignalsOfNeed(need, next));

// Her newest prompt: one still waiting on Claude, else the one the newest reply answered.
export function lastAskOf(update: { waiting?: readonly { prompt: string }[]; replies: readonly { prompt: string }[] } | null | undefined): string {
  if (!update) return '';
  const prompt = stripPasted(update.waiting?.at(-1)?.prompt || update.replies.find((r) => r.prompt.trim())?.prompt || '');
  return prompt.trim() ? oneLine(prompt, ASK_CHARS) : '';
}

// "Your calls": the answers she gave through Petal, one JSON file per session in Petal's userData. Never ~/.claude.
import path from 'node:path';
import { app } from 'electron';
import { readJsonOrSetAside, writeJsonAtomic } from './atomic-file';
import { addDecision, toDecision, type Decision } from '../shared/decisions';

const SAFE_ID = /^[\w-]{1,128}$/; // a session id; never a path

export const decisionsDir = (): string => path.join(app.getPath('userData'), 'decisions');
const fileFor = (sessionId: unknown): string | null => (typeof sessionId === 'string' && SAFE_ID.test(sessionId) ? path.join(decisionsDir(), `${sessionId}.json`) : null);

export function list(sessionId: unknown): Decision[] {
  const file = fileFor(sessionId);
  const raw = file ? readJsonOrSetAside(file) : undefined;
  return Array.isArray(raw) ? raw.flatMap((row) => { const d = toDecision(row); return d ? [d] : []; }) : [];
}

// Adds one, keeping the newest DECISIONS_CAP; a malformed decision or session id changes nothing.
export function add(sessionId: unknown, decision: unknown): Decision[] {
  const file = fileFor(sessionId);
  const checked = toDecision(decision);
  if (!file || !checked) return list(sessionId);
  const next = addDecision(list(sessionId), checked);
  writeJsonAtomic(file, next);
  return next;
}

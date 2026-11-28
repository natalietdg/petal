// A session's usage-limit stop for the reader, from the newest 256 KB of its log, cached by size and mtime.
import fs from 'node:fs';
import { readTail } from './jsonl-window';
import { limitOf, limitStillOn, type UsageLimit } from '../shared/usage';

const LIMIT_TAIL_BYTES = 256 * 1024;

const limitCache = new Map<string, { size: number; mtimeMs: number; limit: UsageLimit | null }>();

// The limit message when it is the session's newest assistant line and its reset is still ahead; else null.
export function sessionLimit(transcript: string, now = Date.now()): UsageLimit | null {
  const stat = fs.statSync(transcript, { throwIfNoEntry: false });
  if (!stat) return null;
  let cached = limitCache.get(transcript);
  if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
    const { entries } = readTail(transcript, LIMIT_TAIL_BYTES);
    const newest = entries.findLast((e) => e.type === 'assistant' && !e.isSidechain);
    cached = { size: stat.size, mtimeMs: stat.mtimeMs, limit: newest ? limitOf(newest) : null };
    limitCache.set(transcript, cached);
  }
  return cached.limit && limitStillOn(cached.limit, now) ? cached.limit : null;
}

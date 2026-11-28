// Tokens across every Claude Code transcript in the last week, for the Board's usage line, and a session's limit stop for the reader.
// First sight of a log reads backwards from its end only until it passes a week ago; after that only appended bytes, cached by size and mtime.
import fs from 'node:fs';
import path from 'node:path';
import { allowedClaudeHome } from './claude-folder';
import { splitCompleteLines } from './transcript';
import { sessionTitleFor } from './session-title';
import { backgroundPoints } from './usage-background';
import { usageOf } from '../shared/token-usage';
import { FIVE_HOURS_MS, freshTokens, limitOf, limitStillOn, petalTodayByFeature, WEEK_MS, windowUsage, type UsageLimit, type UsageMeter, type UsagePoint, type UsageSpender } from '../shared/usage';

const BACK_CHUNK = 1024 * 1024;
const MAX_BACK_BYTES = 48 * 1024 * 1024; // a giant log is counted from its newest 48 MB, so one file can't stall the scan
const MEMO_MS = 20_000; // the Board ticks every 2 seconds; the meter needn't
const NEWLINE = 0x0a;

interface FileTally {
  size: number;
  mtimeMs: number;
  offset: number; // bytes read up to; appended bytes start here
  carry: Buffer;
  byId: Map<string, UsagePoint>; // Claude Code repeats a message's usage on each of its blocks
  loose: UsagePoint[];
  limit: UsageLimit | null; // cleared by any later real reply
  sessionId: string;
  cwd: string | null;
}

const tallies = new Map<string, FileTally>();

// One line: its tokens, a limit stop, or a reply that ends one. Only lines that can matter are parsed.
// Returns whether the line decides the file's limit state (a limit stop or a main-chain reply).
function addLine(tally: FileTally, line: string, keepLimit = false): boolean {
  if (!line.includes('"usage"') && !line.includes('"isApiErrorMessage"')) return false;
  let entry: { type?: unknown; timestamp?: unknown; cwd?: unknown; isSidechain?: unknown };
  try { entry = JSON.parse(line); } catch { return false; }
  const limit = limitOf(entry);
  if (limit) {
    if (!keepLimit) tally.limit = limit;
    return true;
  }
  if (typeof entry.cwd === 'string') tally.cwd = entry.cwd;
  const found = usageOf(entry);
  const at = typeof entry.timestamp === 'string' ? Date.parse(entry.timestamp) : NaN;
  if (!found || !Number.isFinite(at)) return false;
  const point = { at, usage: found.usage };
  if (found.id) tally.byId.set(found.id, point); else tally.loose.push(point);
  const reply = entry.type === 'assistant' && !entry.isSidechain;
  if (reply && !keepLimit) tally.limit = null;
  return reply;
}

// Reads from the end in chunks until a chunk's oldest line is over a week old. Chunks go newest first, so the
// first chunk with a limit stop or a reply settles the file's limit state and older chunks only add tokens.
async function readBack(file: string, tally: FileTally, weekStart: number): Promise<void> {
  const handle = await fs.promises.open(file, 'r');
  try {
    tally.offset = (await lastNewlineBefore(handle, tally.size)) + 1; // a line still being written is read later, whole
    let pos = tally.offset;
    let carry = Buffer.alloc(0);
    let settled = false;
    while (pos > 0 && tally.offset - pos < MAX_BACK_BYTES) {
      const start = Math.max(0, pos - BACK_CHUNK);
      const chunk = Buffer.alloc(pos - start);
      await handle.read(chunk, 0, chunk.length, start);
      const data = Buffer.concat([chunk, carry]);
      pos = start;
      const cut = start > 0 ? data.indexOf(NEWLINE) : -1; // the first piece may be the tail of an older line
      if (start > 0 && cut < 0) { carry = data; continue; } // one line longer than a chunk
      carry = cut >= 0 ? Buffer.from(data.subarray(0, cut)) : Buffer.alloc(0);
      let oldest = Infinity;
      let decidedHere = false;
      for (const line of data.subarray(cut + 1).toString('utf8').split('\n')) {
        if (!line) continue;
        decidedHere = addLine(tally, line, settled) || decidedHere;
        oldest = Math.min(oldest, timeOf(line));
      }
      settled ||= decidedHere;
      if (oldest < weekStart) break;
    }
  } finally {
    await handle.close();
  }
}

const timeOf = (line: string): number => {
  const ts = /"timestamp":"([^"]+)"/.exec(line)?.[1];
  const at = ts ? Date.parse(ts) : NaN;
  return Number.isFinite(at) ? at : Infinity;
};

async function lastNewlineBefore(handle: fs.promises.FileHandle, size: number): Promise<number> {
  for (let end = size; end > 0; end -= BACK_CHUNK) {
    const start = Math.max(0, end - BACK_CHUNK);
    const chunk = Buffer.alloc(end - start);
    await handle.read(chunk, 0, chunk.length, start);
    const at = chunk.lastIndexOf(NEWLINE);
    if (at >= 0) return start + at;
  }
  return -1;
}

async function readOn(file: string, tally: FileTally): Promise<void> {
  const handle = await fs.promises.open(file, 'r');
  try {
    const chunk = Buffer.alloc(tally.size - tally.offset);
    await handle.read(chunk, 0, chunk.length, tally.offset);
    const { lines, rest } = splitCompleteLines(tally.carry, chunk);
    tally.carry = rest;
    for (const line of lines) if (line) addLine(tally, line);
    tally.offset = tally.size;
  } finally {
    await handle.close();
  }
}

const freshTally = (sessionId: string, size: number, mtimeMs: number): FileTally =>
  ({ size, mtimeMs, offset: 0, carry: Buffer.alloc(0), byId: new Map(), loose: [], limit: null, sessionId, cwd: null });

// Unchanged: kept as is. Grown: only the new bytes. Shrunk or first seen: read back from the end.
async function refreshFile(file: string, sessionId: string, stat: fs.Stats, weekStart: number): Promise<FileTally> {
  const known = tallies.get(file);
  if (known && known.size === stat.size && known.mtimeMs === stat.mtimeMs) return known;
  if (known && stat.size > known.size) {
    known.size = stat.size;
    known.mtimeMs = stat.mtimeMs;
    await readOn(file, known);
    return known;
  }
  const tally = freshTally(sessionId, stat.size, stat.mtimeMs);
  await readBack(file, tally, weekStart);
  tallies.set(file, tally);
  return tally;
}

// Every main log and subagent log written to in the last week, with the session each belongs to.
async function recentLogs(projects: string, weekStart: number): Promise<{ file: string; sessionId: string; stat: fs.Stats }[]> {
  const found: { file: string; sessionId: string; stat: fs.Stats }[] = [];
  const statIfRecent = async (file: string) => {
    const stat = await fs.promises.stat(file).catch(() => null);
    return stat && stat.mtimeMs >= weekStart ? stat : null;
  };
  const folders = await fs.promises.readdir(projects, { withFileTypes: true }).catch(() => []);
  for (const folder of folders.filter((d) => d.isDirectory())) {
    const dir = path.join(projects, folder.name);
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    for (const name of names.filter((n) => n.endsWith('.jsonl'))) {
      const file = path.join(dir, name);
      const stat = await statIfRecent(file);
      if (!stat) continue;
      const sessionId = name.slice(0, -'.jsonl'.length);
      found.push({ file, sessionId, stat });
      const subDir = path.join(dir, sessionId, 'subagents');
      for (const sub of await fs.promises.readdir(subDir).catch(() => [] as string[])) {
        const subFile = path.join(subDir, sub);
        const subStat = sub.endsWith('.jsonl') ? await statIfRecent(subFile) : null;
        if (subStat) found.push({ file: subFile, sessionId, stat: subStat });
      }
    }
  }
  return found;
}

const pointsOf = (tally: FileTally): UsagePoint[] => [...tally.byId.values(), ...tally.loose];

function prune(tally: FileTally, weekStart: number): void {
  for (const [id, point] of tally.byId) if (point.at <= weekStart) tally.byId.delete(id);
  tally.loose = tally.loose.filter((p) => p.at > weekStart);
}

function labelFor(sessionId: string, cwd: string | null): string {
  try { return sessionTitleFor(sessionId, { cwd }); } catch { return 'A session'; }
}

// The session (or Petal's background calls) with the most new tokens in the window.
export function topSpender(groups: ReadonlyMap<string, { points: UsagePoint[]; cwd: string | null }>, background: readonly UsagePoint[], windowMs: number, now: number, label = labelFor): UsageSpender | null {
  let best: { key: string; tokens: number } | null = null;
  for (const [key, { points }] of groups) {
    const tokens = freshTokens(windowUsage(points, windowMs, now));
    if (tokens > (best?.tokens ?? 0)) best = { key, tokens };
  }
  const own = freshTokens(windowUsage(background, windowMs, now));
  if (own > (best?.tokens ?? 0)) return { label: 'Petal’s background work', tokens: own, background: true };
  return best ? { label: label(best.key, groups.get(best.key)?.cwd ?? null), tokens: best.tokens, background: false } : null;
}

async function scan(now: number): Promise<UsageMeter> {
  const home = allowedClaudeHome();
  const weekStart = now - WEEK_MS;
  const groups = new Map<string, { points: UsagePoint[]; cwd: string | null }>();
  let limit: UsageLimit | null = null;
  const seen = new Set<string>();
  for (const { file, sessionId, stat } of home ? await recentLogs(path.join(home, 'projects'), weekStart) : []) {
    seen.add(file);
    const tally = await refreshFile(file, sessionId, stat, weekStart).catch(() => null);
    if (!tally) continue;
    prune(tally, weekStart);
    const group = groups.get(sessionId) ?? { points: [], cwd: null };
    group.points.push(...pointsOf(tally));
    group.cwd ??= tally.cwd;
    groups.set(sessionId, group);
    if (tally.limit && limitStillOn(tally.limit, now) && (!limit || (tally.limit.at ?? '') > (limit.at ?? ''))) limit = tally.limit;
  }
  for (const file of tallies.keys()) if (!seen.has(file)) tallies.delete(file); // gone, or quiet for a week
  const background = backgroundPoints(undefined, now);
  const all = [...[...groups.values()].flatMap((g) => g.points), ...background];
  const fiveHour = windowUsage(all, FIVE_HOURS_MS, now);
  const window = freshTokens(fiveHour) > 0 ? FIVE_HOURS_MS : WEEK_MS;
  return { fiveHour, week: windowUsage(all, WEEK_MS, now), top: topSpender(groups, background, window, now), limit, petalToday: petalTodayByFeature(background, now) };
}

let memo: { at: number; meter: Promise<UsageMeter> } | null = null;

// One scan at a time, reused for MEMO_MS.
export function usageMeter(now = Date.now()): Promise<UsageMeter> {
  if (!memo || now - memo.at > MEMO_MS) {
    const meter = scan(now).catch((error: unknown) => {
      memo = null;
      throw error;
    });
    memo = { at: now, meter };
  }
  return memo.meter;
}

export const resetForTests = (): void => { tallies.clear(); memo = null; };

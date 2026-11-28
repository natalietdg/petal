// Put files back from inside Petal: finds, in Claude Code's own checkpoints, each file a reply changed as it was before that reply.
// Read-only on ~/.claude. Writes only to a path the reply changed, after copying the current file aside.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { diffText } from '../shared/line-diff';
import { copyCurrent, filesOf, matches } from './reply-files';
import { uniqueFiles, type PutBackDone, type PutBackFile, type ReplyFile, type ReplyMatch } from '../shared/reply-files';
import type { CodeTurn } from './code-changes';

// One file's checkpoint as Claude Code logs it (trackedFileBackups values, file-history-delta "backup").
export interface Backup {
  backupFileName: string | null; // `<sha256(absolute path) first 16 hex>@v<version>` in file-history/<session>; null: the file didn't exist
  version: number;
  realParentDir?: string; // realpath of the file's folder when the backup was taken
}

interface Snapshot { messageId: string; at: number; backups: Map<string, Backup> } // keyed by tracking path

// What a session log says about its checkpoints, plus where each entry sits so a reply can be placed among them.
export interface FileHistoryLog {
  cwd: string | null; // the session's first folder: Claude Code resolves relative tracking paths against it
  order: Map<string, number>; // entry uuid -> line
  snapshots: Snapshot[]; // log order
}

const BACKUP_NAME = /^[0-9a-f]{16}@v\d+$/; // Claude Code's own check before it reads a backup
const SESSION_ID = /^[\w-]+$/;
const MAX_RESTORE_BYTES = 20 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 256 * 1024;
const PREVIEW_LINES = 60;

const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null);

function asBackup(value: unknown): Backup | null {
  const b = record(value);
  if (!b || !Number.isSafeInteger(b.version) || (b.version as number) < 1) return null;
  if (b.backupFileName !== null && (typeof b.backupFileName !== 'string' || !BACKUP_NAME.test(b.backupFileName))) return null;
  return { backupFileName: b.backupFileName, version: b.version as number, ...(typeof b.realParentDir === 'string' && { realParentDir: b.realParentDir }) };
}

function asBackups(value: unknown): Map<string, Backup> {
  const backups = new Map<string, Backup>();
  for (const [key, raw] of Object.entries(record(value) ?? {})) {
    const backup = asBackup(raw);
    if (backup) backups.set(key, backup);
  }
  return backups;
}

// Replays snapshots the way Claude Code rebuilds them on resume: a full snapshot per message, an update replaces it,
// a delta (a file first edited mid-turn) merges into the snapshot it names.
function addEntry(log: FileHistoryLog, raw: unknown, line: number): void {
  const entry = record(raw);
  if (!entry) return;
  if (log.cwd === null && typeof entry.cwd === 'string' && path.isAbsolute(entry.cwd)) log.cwd = entry.cwd;
  if (typeof entry.uuid === 'string' && !log.order.has(entry.uuid)) log.order.set(entry.uuid, line);
  if (entry.type === 'file-history-snapshot') {
    const snap = record(entry.snapshot);
    const messageId = typeof entry.messageId === 'string' ? entry.messageId : snap?.messageId;
    if (!snap || typeof messageId !== 'string') return;
    const existing = entry.isSnapshotUpdate === true ? log.snapshots.findLast((s) => s.messageId === messageId) : undefined;
    if (existing) existing.backups = asBackups(snap.trackedFileBackups);
    else log.snapshots.push({ messageId, at: line, backups: asBackups(snap.trackedFileBackups) });
  } else if (entry.type === 'file-history-delta') {
    const backup = asBackup(entry.backup);
    if (!backup || typeof entry.snapshotMessageId !== 'string' || typeof entry.trackingPath !== 'string') return;
    const target = log.snapshots.findLast((s) => s.messageId === entry.snapshotMessageId);
    if (target) target.backups.set(entry.trackingPath, backup);
    else log.snapshots.push({ messageId: entry.snapshotMessageId, at: line, backups: new Map([...(log.snapshots.at(-1)?.backups ?? []), [entry.trackingPath, backup]]) });
  }
}

const emptyLog = (): FileHistoryLog => ({ cwd: null, order: new Map(), snapshots: [] });

export function collectFileHistory(entries: Iterable<unknown>): FileHistoryLog {
  const log = emptyLog();
  let line = 0;
  for (const entry of entries) addEntry(log, entry, (line += 1));
  return log;
}

// Streams the log; a malformed line is skipped.
export async function readFileHistory(transcript: string): Promise<FileHistoryLog> {
  const log = emptyLog();
  let line = 0;
  for await (const text of readline.createInterface({ input: fs.createReadStream(transcript, 'utf8'), crlfDelay: Infinity })) {
    line += 1;
    try { if (text) addEntry(log, JSON.parse(text), line); } catch { /* a malformed line */ }
  }
  return log;
}

export const backupHash = (file: string): string => crypto.createHash('sha256').update(file).digest('hex').slice(0, 16);

// The backup names its own path: its hash must be this file's, or it belongs to another file.
const ownBackup = (backup: Backup, file: string): boolean => backup.backupFileName === null || backup.backupFileName.startsWith(`${backupHash(file)}@`);

// A tracking path is relative to the session's first folder when inside it, else absolute.
// A relative path under another folder still matches when its backup's hash proves it is this file.
function keyFor(backups: Map<string, Backup>, file: string, cwd: string | null): string | null {
  for (const [key, backup] of backups) {
    if (path.isAbsolute(key) ? key === file : (cwd !== null && path.join(cwd, key) === file)) return key;
    if (!path.isAbsolute(key) && backup.backupFileName !== null && file.endsWith(`${path.sep}${key}`) && ownBackup(backup, file)) return key;
  }
  return null;
}

const placeOf = (log: FileHistoryLog, uuid: string | null): number | undefined => (uuid === null ? undefined : log.order.get(uuid));
const turnPlace = (log: FileHistoryLog, turn: CodeTurn): number | undefined => placeOf(log, turn.turnId) ?? placeOf(log, turn.replyId);

// The checkpoint before the reply starting at `start`: the newest snapshot taken at or before it.
function snapshotBefore(log: FileHistoryLog, start: number): { snapshot: Snapshot; place: number } | null {
  let best: { snapshot: Snapshot; place: number } | null = null;
  for (const snapshot of log.snapshots) {
    const place = log.order.get(snapshot.messageId) ?? snapshot.at;
    if (place <= start && (!best || place >= best.place)) best = { snapshot, place };
  }
  return best;
}

// Claude Code's own fallback for a file a snapshot lacks: the first backup ever taken, before its first edit.
function firstBackup(log: FileHistoryLog, file: string): Backup | null {
  for (const { backups } of log.snapshots) {
    const key = keyFor(backups, file, log.cwd);
    const backup = key === null ? undefined : backups.get(key);
    if (backup?.version === 1) return backup;
  }
  return null;
}

export interface PlannedFile extends ReplyFile {
  backup: Backup | null; // null: no checkpoint for it
  earlierToo: boolean;
  laterToo: boolean;
}

// For one reply: every file it changed, each with its backup from before the reply. Nothing else is ever in the plan.
export function planPutBack(log: FileHistoryLog, turns: readonly CodeTurn[], match: ReplyMatch): PlannedFile[] {
  const mine = turns.filter((t) => matches(t, match));
  const places = mine.map((t) => turnPlace(log, t)).filter((p): p is number => p !== undefined);
  const files = uniqueFiles(mine.flatMap(filesOf));
  if (!files.length) return [];
  const start = places.length ? Math.min(...places) : undefined;
  const end = places.length ? Math.max(...places) : undefined;
  const before = start === undefined ? null : snapshotBefore(log, start);
  const others = turns.filter((t) => !mine.includes(t)).map((t) => ({ place: turnPlace(log, t), files: new Set(t.cards.map((c) => c.file)) }));
  return files.map((file) => {
    const key = before ? keyFor(before.snapshot.backups, file.path, log.cwd) : null;
    const found = (key !== null ? before?.snapshot.backups.get(key) : undefined) ?? (start === undefined ? null : firstBackup(log, file.path));
    const touched = (inRange: (p: number) => boolean) => others.some((o) => o.place !== undefined && inRange(o.place) && o.files.has(file.path));
    return {
      ...file,
      backup: found && ownBackup(found, file.path) ? found : null,
      earlierToo: before !== null && start !== undefined && touched((p) => p > before.place && p < start),
      laterToo: end !== undefined && touched((p) => p > end),
    };
  });
}

export const historyFolder = (claudeFolder: string, sessionId: string): string | null =>
  SESSION_ID.test(sessionId) ? path.join(claudeFolder, 'file-history', sessionId) : null;

type Read = { ok: true; bytes: Buffer; mode: number } | { ok: false; reason: string };

// A backup: a plain file inside the session's file-history folder, never a link.
async function readBackup(folder: string, backup: Backup, cap: number): Promise<Read> {
  if (backup.backupFileName === null || !BACKUP_NAME.test(backup.backupFileName)) return { ok: false, reason: 'There’s no saved copy of this file.' };
  const file = path.join(folder, backup.backupFileName);
  try {
    const stat = await fs.promises.lstat(file);
    if (!stat.isFile()) return { ok: false, reason: 'Claude Code’s saved copy isn’t a plain file, so Petal won’t use it.' };
    if (stat.size > cap) return { ok: false, reason: 'This file is too big for Petal to put back.' };
    return { ok: true, bytes: await fs.promises.readFile(file), mode: stat.mode & 0o777 };
  } catch {
    return { ok: false, reason: 'Claude Code’s saved copy of this file is gone.' };
  }
}

type Current = { state: 'gone' } | { state: 'file'; size: number } | { state: 'other'; reason: string };

async function current(file: string): Promise<Current> {
  try {
    const stat = await fs.promises.lstat(file);
    if (stat.isSymbolicLink()) return { state: 'other', reason: 'That file is a link to somewhere else, so Petal won’t write through it.' };
    return stat.isFile() ? { state: 'file', size: stat.size } : { state: 'other', reason: 'That isn’t a file any more.' };
  } catch {
    return { state: 'gone' };
  }
}

const text = (bytes: Buffer): string | null => (bytes.length > MAX_PREVIEW_BYTES || bytes.includes(0) ? null : bytes.toString('utf8'));

// What the panel shows per file: before vs now, as a capped line diff.
export async function previewPutBack(planned: readonly PlannedFile[], folder: string): Promise<PutBackFile[]> {
  return Promise.all(planned.map(async (file): Promise<PutBackFile> => {
    const { backup, ...rest } = file;
    const now = await current(file.path);
    const nowBytes = now.state === 'file' && now.size <= MAX_RESTORE_BYTES ? await fs.promises.readFile(file.path).catch(() => null) : null;
    const shown = { ...rest, now: now.state === 'gone' ? 'gone' as const : 'present' as const };
    if (!backup) return { ...shown, before: 'missing', same: false, diff: null };
    if (backup.backupFileName === null) {
      const after = nowBytes && text(nowBytes);
      return { ...shown, before: 'absent', same: now.state === 'gone', diff: after ? diffText('', after, PREVIEW_LINES) : null };
    }
    const saved = await readBackup(folder, backup, MAX_RESTORE_BYTES);
    if (!saved.ok) return { ...shown, before: 'missing', same: false, diff: null };
    const was = text(saved.bytes);
    const is = nowBytes ? text(nowBytes) : now.state === 'gone' ? '' : null;
    return { ...shown, before: 'saved', same: nowBytes !== null && nowBytes.equals(saved.bytes), diff: was !== null && is !== null ? diffText(was, is, PREVIEW_LINES) : null };
  }));
}

// The folder must still be the one the backup was taken in, so a moved or relinked folder is never written into.
async function sameFolder(file: string, backup: Backup): Promise<boolean> {
  if (backup.realParentDir === undefined) return true; // older logs don't record it
  try {
    return (await fs.promises.realpath(path.dirname(file))) === backup.realParentDir;
  } catch {
    return false;
  }
}

// Write next to the file, then rename over it: never a half-written file, and a link at its name is replaced, not followed.
async function writeOver(file: string, bytes: Buffer, mode: number): Promise<void> {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.petal-${process.pid}-${Date.now()}`);
  try {
    await fs.promises.writeFile(temp, bytes, { flag: 'wx', mode });
    await fs.promises.rename(temp, file);
  } catch (error) {
    await fs.promises.rm(temp, { force: true });
    throw error;
  }
}

// Puts each asked-for file back. A path outside the plan, a link, a moved folder or a missing backup is refused;
// the file as it is now is copied into `copies` before anything is written or removed.
export async function putBack(planned: readonly PlannedFile[], asked: readonly unknown[], folder: string, copies: string): Promise<PutBackDone> {
  const done: PutBackDone = { folder: null, restored: [], removed: [], skipped: [] };
  const written = new Set(planned.map((f) => f.path));
  const skip = (file: string, reason: string) => { done.skipped.push({ path: file, reason }); };
  for (const want of new Set(asked)) {
    const file = planned.find((f) => f.path === want);
    if (!file) { skip(String(want), 'This reply didn’t change that file, so Petal won’t touch it.'); continue; }
    const { backup } = file;
    if (!backup) { skip(file.path, 'Claude Code kept no copy of this file from before the reply.'); continue; }
    const now = await current(file.path);
    if (now.state === 'other') { skip(file.path, now.reason); continue; }
    if (!(await sameFolder(file.path, backup))) { skip(file.path, 'The folder this file was in has moved, so Petal won’t write there.'); continue; }
    const saved = backup.backupFileName === null ? null : await readBackup(folder, backup, MAX_RESTORE_BYTES);
    if (saved && !saved.ok) { skip(file.path, saved.reason); continue; }
    if (now.state === 'file') {
      const kept = await copyCurrent([file.path], written, copies).catch(() => ({ saved: 0 }));
      if (!kept.saved) { skip(file.path, 'Petal couldn’t keep a copy of the file as it is now, so it left it alone.'); continue; }
      done.folder = copies;
    }
    try {
      if (saved) {
        await writeOver(file.path, saved.bytes, saved.mode);
        done.restored.push(file.path);
      } else if (now.state === 'file') {
        await fs.promises.unlink(file.path);
        done.removed.push(file.path);
      } else done.removed.push(file.path); // created by the reply and already gone
    } catch {
      skip(file.path, 'macOS wouldn’t let Petal write this file.');
    }
  }
  return done;
}

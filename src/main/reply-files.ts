// Files a reply wrote or edited, read from the session's transcript, and the checks before Petal opens, reads or copies one.
// Only a path the transcript says Claude wrote is ever touched, and never through a symlink.
import fs from 'node:fs';
import path from 'node:path';
import { isMarkdownFile, MAX_READ_BYTES, runsWhenOpened, uniqueFiles, type ReplyFile, type ReplyFileRead, type ReplyMatch } from '../shared/reply-files';
import type { CodeTurn } from './code-changes';

const MAX_COPY_BYTES = 20 * 1024 * 1024; // a copy before /rewind skips anything bigger
const MAX_COPIES = 500;

export const filesOf = (turn: CodeTurn): ReplyFile[] => uniqueFiles(turn.cards.map((c) => ({ path: c.file, display: c.display })));

export const writtenPaths = (turns: readonly CodeTurn[]): Set<string> => new Set(turns.flatMap((t) => t.cards.map((c) => c.file)));

export const matches = (turn: CodeTurn, match: ReplyMatch): boolean =>
  'replyId' in match ? turn.replyId === match.replyId : turn.historyIndex === match.historyIndex;

// Every file changed from this reply on: rewinding to before it can put back any of them.
export function filesSince(turns: readonly CodeTurn[], match: ReplyMatch): string[] {
  const first = turns.findIndex((t) => matches(t, match));
  return first < 0 ? [] : [...writtenPaths(turns.slice(first))];
}

export type Checked = { ok: true; file: string; size: number } | { ok: false; reason: string };

// A plain file Claude wrote, reached without a symlink at its own name.
export async function checkWritten(file: unknown, written: ReadonlySet<string>): Promise<Checked> {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !written.has(file)) return { ok: false, reason: 'Petal only opens files this session’s replies wrote.' };
  try {
    const stat = await fs.promises.lstat(file);
    if (stat.isSymbolicLink()) return { ok: false, reason: 'That file is a link to somewhere else, so Petal won’t follow it.' };
    if (!stat.isFile()) return { ok: false, reason: 'That isn’t a file any more.' };
    return { ok: true, file, size: stat.size };
  } catch {
    return { ok: false, reason: 'That file isn’t there any more. It may have been moved or deleted.' };
  }
}

// Opening runs some kinds of file (scripts, apps, installers); those only get Show in Finder.
export async function checkOpenable(file: unknown, written: ReadonlySet<string>): Promise<Checked> {
  const checked = await checkWritten(file, written);
  if (!checked.ok) return checked;
  const mode = (await fs.promises.stat(checked.file)).mode;
  if (runsWhenOpened(checked.file) || (mode & 0o111) !== 0) return { ok: false, reason: 'Opening this kind of file runs it, so Petal only shows it in Finder.' };
  return checked;
}

export async function readMarkdown(file: unknown, written: ReadonlySet<string>): Promise<ReplyFileRead> {
  const checked = await checkWritten(file, written);
  if (!checked.ok) return { refused: checked.reason };
  if (!isMarkdownFile(checked.file)) return { refused: 'Petal reads Markdown files only. Use Open instead.' };
  const handle = await fs.promises.open(checked.file, 'r');
  try {
    const buffer = Buffer.alloc(Math.min(checked.size, MAX_READ_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return { name: path.basename(checked.file), markdown: buffer.subarray(0, bytesRead).toString('utf8'), truncated: checked.size > MAX_READ_BYTES };
  } finally {
    await handle.close();
  }
}

// Copies each file as it is now into folder, under its full path, so nothing /rewind changes is lost. Never overwrites.
export async function copyCurrent(files: readonly string[], written: ReadonlySet<string>, folder: string): Promise<{ saved: number; missing: number }> {
  let saved = 0;
  let missing = 0;
  for (const file of files.slice(0, MAX_COPIES)) {
    const checked = await checkWritten(file, written);
    if (!checked.ok || checked.size > MAX_COPY_BYTES) { missing += 1; continue; }
    const target = path.join(folder, path.resolve(checked.file).replace(/^[/\\]+/, '')); // resolved first, so .. can't climb out of folder
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.copyFile(checked.file, target, fs.constants.COPYFILE_EXCL);
    saved += 1;
  }
  return { saved, missing: missing + Math.max(0, files.length - MAX_COPIES) };
}

// A saved-copies folder under root, or null: a file, a symlink, or anything reached through one is never opened.
export async function copiesFolder(root: string, folder: unknown): Promise<string | null> {
  if (typeof folder !== 'string') return null;
  const resolved = path.resolve(folder);
  if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) return null;
  try {
    const stat = await fs.promises.lstat(resolved);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
    const [real, realRoot] = await Promise.all([fs.promises.realpath(resolved), fs.promises.realpath(root)]);
    return real.startsWith(`${realRoot}${path.sep}`) ? real : null;
  } catch {
    return null; // gone
  }
}

// Claude Code keeps per-session checkpoints in <claude folder>/file-history/<session id>; /rewind restores from them.
export function hasCheckpoints(claudeFolder: string | null, sessionId: string): boolean {
  if (!claudeFolder || !/^[\w-]+$/.test(sessionId)) return false;
  try {
    return fs.statSync(path.join(claudeFolder, 'file-history', sessionId)).isDirectory();
  } catch {
    return false;
  }
}

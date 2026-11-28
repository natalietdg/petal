// Files a reply wrote or edited: the shapes that cross IPC, and which ones Petal will open or read.

export interface ReplyFile {
  path: string; // absolute, as Claude's tool wrote it
  display: string; // relative to the session's folder when inside it
}

// Which reply: the reader knows its reply id, History its turn index.
export type ReplyMatch = { replyId: string } | { historyIndex: number };

export type ReplyFileAction = { ok: true } | { ok: false; reason: string };

export type ReplyFileRead = { name: string; markdown: string; truncated: boolean } | { refused: string };

// Before /rewind: copies of the files as they are now, so the current version stays recoverable.
export type PutBackCopies = { folder: string; saved: number; missing: number } | { refused: string };

// One file in the "Put files back" panel: how it was before the reply, from Claude Code's own checkpoint.
export interface PutBackFile extends ReplyFile {
  before: 'saved' | 'absent' | 'missing'; // absent: the reply created it; missing: no checkpoint for it
  now: 'present' | 'gone';
  same: boolean; // already as it was before the reply
  diff: string | null; // before -> now, capped; null when binary, too big or unreadable
  earlierToo: boolean; // an earlier reply to the same message changed it too, so restoring undoes that as well
  laterToo: boolean; // a later reply changed it too, so restoring undoes that as well
}

// noCheckpoints: the session has no file-history folder, so only Claude Code's /rewind is left.
export type PutBackPlan = { files: PutBackFile[] } | { refused: string; noCheckpoints?: boolean };

export interface PutBackDone {
  folder: string | null; // copies of the files as they were just before Petal wrote; null when none were made
  restored: string[];
  removed: string[];
  skipped: { path: string; reason: string }[]; // left alone, and why
}

export const MAX_READ_BYTES = 1024 * 1024; // "Read in Petal" shows at most this much

export const isMarkdownFile = (file: string): boolean => /\.(md|markdown|mdown|mkd)$/i.test(file);

// Files macOS runs, installs or follows when opened: Open refuses them; Show in Finder still works.
const RUNS_WHEN_OPENED = /\.(app|command|tool|terminal|sh|bash|zsh|csh|ksh|fish|py|rb|pl|php|js|mjs|cjs|scpt|scptd|applescript|workflow|action|jar|pkg|mpkg|dmg|prefpane|kext|bundle|plugin|osax|webloc|inetloc|fileloc|url|exe|bat|cmd|msi)$/i;
export const runsWhenOpened = (file: string): boolean => RUNS_WHEN_OPENED.test(file);

// One entry per path, first seen first.
export function uniqueFiles(files: readonly ReplyFile[]): ReplyFile[] {
  const seen = new Set<string>();
  return files.filter((f) => !seen.has(f.path) && Boolean(seen.add(f.path)));
}

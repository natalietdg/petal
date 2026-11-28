// The ReturnStrip's rules: when "Back in <tab>" shows, and what changed while she was away, as a counted list.

export const RETURN_MS = 2 * 60_000; // a quick hop to another tab and back needs no recap

// What a tab looked like when she left it, and again when she came back.
export interface TabLook {
  replyIds: readonly (string | undefined)[]; // newest first
  busy: boolean;
  asking: boolean; // a permission, question or "Claude asked" waits on her
  git: string | null; // `git status --porcelain` of its folder; null when unknown
}

export interface TestTally { runs: number; passed: number; total: number; runId: string | null } // the newest run's counts

export type ChangeKind = 'reply' | 'writing' | 'question' | 'files' | 'tests';
export interface Change { kind: ChangeKind; label: string }

// Replies newer than the one she last saw; all of them when that one is gone from the list.
export function newReplies(newestFirst: readonly (string | undefined)[], seenId: string | null | undefined): number {
  if (!seenId) return 0;
  const at = newestFirst.indexOf(seenId);
  return at === -1 ? newestFirst.length : at;
}

// `git status --porcelain` lines by path.
function statusByPath(status: string): Map<string, string> {
  const byPath = new Map<string, string>();
  for (const line of status.split('\n')) if (line.trim()) byPath.set(line.slice(3).trim(), line.slice(0, 2));
  return byPath;
}

// Files whose git status changed between two reads: newly changed, cleaned up, or changed in kind. 0 when either read is missing.
export function filesChanged(before: string | null, after: string | null): number {
  if (before === null || after === null) return 0;
  const a = statusByPath(before);
  const b = statusByPath(after);
  let n = 0;
  for (const [file, code] of b) if (a.get(file) !== code) n++;
  for (const file of a.keys()) if (!b.has(file)) n++;
  return n;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// The counted list, in the order she acts on it: what waits on her, what landed, what is still going.
export function changes(before: TabLook, after: TabLook, seenId: string | null, tests: TestTally | null): Change[] {
  const list: Change[] = [];
  if (after.asking) list.push({ kind: 'question', label: 'question waiting' });
  const fresh = newReplies(after.replyIds, seenId);
  if (fresh) list.push({ kind: 'reply', label: fresh === 1 ? 'reply landed' : `${fresh} replies landed` });
  if (after.busy) list.push({ kind: 'writing', label: 'still writing' });
  const files = filesChanged(before.git, after.git);
  if (files) list.push({ kind: 'files', label: plural(files, 'file changed', 'files changed') });
  if (tests?.runs) list.push({ kind: 'tests', label: `tests ${tests.passed}/${tests.total}` });
  return list;
}

// Something happened that she didn't see: a reply, files, tests, or a new ask. Still writing on its own is not news.
export const changedWhileAway = (before: TabLook, list: readonly Change[]): boolean =>
  list.some((c) => c.kind === 'reply' || c.kind === 'files' || c.kind === 'tests' || (c.kind === 'question' && !before.asking));

// Shown on returning to a tab she left 2+ minutes ago, only when it changed.
export const showsReturn = ({ leftAt, now, before, list }: { leftAt: number | null; now: number; before: TabLook; list: readonly Change[] }): boolean =>
  leftAt !== null && now - leftAt >= RETURN_MS && changedWhileAway(before, list);

// "4m", "2h": how long since.
export function agoText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'just now';
  return minutes < 90 ? `${minutes}m ago` : `${Math.round(minutes / 60)}h ago`;
}

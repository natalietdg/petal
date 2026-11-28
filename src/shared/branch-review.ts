// Ready to review: a finished session's branch against the branch it came from. Pure parts, shared with the Board lane.

export interface ChangedFile {
  file: string;
  added: number | null; // null for a binary file
  removed: number | null;
}

export interface BranchReview {
  cwd: string; // the session's checkout (a worktree's own folder)
  repo: string; // the main checkout
  branch: string;
  base: string;
  ahead: number; // commits on branch not on base
  head: string; // HEAD sha, which the Reviewed tick is keyed by
  files: ChangedFile[];
  reviewed: boolean;
  worktree: boolean; // a worktree Petal made, so Remove worktree is offered
  mergeBlocked: string | null; // why Merge and remove isn't offered now (main checkout dirty or off base); null when it is
}

export type WorktreeAction = 'merge' | 'remove';
export type WorktreeResult = { ok: true; note: string } | { ok: false; note: string };

export const DIFF_MAX_CHARS = 400_000; // past this the reader shows the start and says so

// `git diff --numstat` lines: "12\t3\tsrc/a.ts"; binary files show "-\t-".
export function parseNumstat(text: string): ChangedFile[] {
  return text.split('\n').flatMap((line) => {
    const [added, removed, ...rest] = line.split('\t');
    const file = rest.join('\t');
    if (!file || added === undefined || removed === undefined) return [];
    const count = (n: string): number | null => (/^\d+$/.test(n) ? Number(n) : null);
    return [{ file, added: count(added), removed: count(removed) }];
  });
}

// The branch a reflog says this one was made from: its oldest line reads "branch: Created from main".
export function baseFromReflog(reflog: string): string | null {
  const oldest = reflog.trim().split('\n').pop() ?? '';
  const made = /^branch: Created from (?:refs\/heads\/)?(\S+)$/.exec(oldest.trim());
  return made?.[1] && made[1] !== 'HEAD' ? made[1] : null;
}

// A Reviewed tick holds for one branch at one commit; a new commit on the branch clears it.
export const reviewedKey = (branch: string, head: string): string => `${branch}@${head}`;

// "3 commits ahead of main · 4 files · +120 −8".
export function reviewSummary(review: Pick<BranchReview, 'ahead' | 'base' | 'files'>): string {
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
  const added = review.files.reduce((sum, f) => sum + (f.added ?? 0), 0);
  const removed = review.files.reduce((sum, f) => sum + (f.removed ?? 0), 0);
  const parts = [`${plural(review.ahead, 'commit')} ahead of ${review.base}`, plural(review.files.length, 'file')];
  if (added || removed) parts.push(`+${added} −${removed}`);
  return parts.join(' · ');
}

// The diff as a fenced block, so the reader's ```diff styling paints it. Fences inside the diff can't close it early.
export function diffMarkdown(review: Pick<BranchReview, 'branch' | 'base'>, diff: string, cut: boolean): string {
  const longest = Math.max(2, ...[...diff.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  const tail = cut ? '\n\nThe diff is long, so only its start is shown.' : '';
  return `## ${review.branch} against ${review.base}\n\n${fence}diff\n${diff.replace(/\n+$/, '') || '(no changes)'}\n${fence}${tail}`;
}

// Ready to review and Merge and remove worktree: a session's branch against its base, read from git; the Reviewed
// ticks live in ~/.petal/repos/<repoKey>/reviewed.json, never in the repo. Every git call is async (Board refreshes).
import fs from 'node:fs';
import path from 'node:path';
import { writeFileDurable } from './atomic-file';
import { prepareRepoDir, repoDir } from './petal-home';
import { worktreesRoot } from './factory-jobs-store';
import { gitAsync, mainBranchOfAsync, tryGitAsync } from './git-async';
import { mainRepoRoot } from './repo-label';
import { mergeCheck } from '../shared/factory-jobs';
import { worktreeBranch } from '../shared/session-worktree';
import {
  DIFF_MAX_CHARS, baseFromReflog, parseNumstat, reviewedKey, type BranchReview, type ChangedFile, type WorktreeAction, type WorktreeResult,
} from '../shared/branch-review';

const REVIEWED_KEEP = 500; // oldest ticks drop first
const MERGE_TIMEOUT_MS = 30_000;
const reviewedFile = (repo: string): string => path.join(repoDir(repo), 'reviewed.json');

function readReviewed(repo: string): string[] {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(reviewedFile(repo), 'utf8'));
    return Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : [];
  } catch { return []; }
}

// The branch it came from: the branch's own reflog when git kept it, else the repo's main branch.
async function baseOf(repo: string, branch: string): Promise<string> {
  const made = baseFromReflog(await tryGitAsync(repo, ['reflog', 'show', '--format=%gs', `refs/heads/${branch}`]) ?? '');
  if (made && made !== branch && await tryGitAsync(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${made}`])) return made;
  return mainBranchOfAsync(repo);
}

const realOr = (dir: string): string => { try { return fs.realpathSync(dir); } catch { return dir; } };

// A worktree Petal made for a session (folder <name> on petal/<name>); a Factory job's has its own Merge.
const isPetalWorktree = (at: Checkout): boolean =>
  at.top !== at.repo && path.dirname(at.top) === realOr(worktreesRoot(at.repo)) && at.branch === worktreeBranch(path.basename(at.top));

interface Checkout { top: string; repo: string; branch: string; base: string }

async function checkoutOf(cwd: string): Promise<Checkout | null> {
  const top = await tryGitAsync(cwd, ['rev-parse', '--show-toplevel']);
  const repo = mainRepoRoot(cwd);
  const branch = top ? await tryGitAsync(top, ['symbolic-ref', '--quiet', '--short', 'HEAD']) : null;
  if (!top || !repo || !branch) return null;
  return { top: realOr(top), repo, branch, base: await baseOf(repo, branch) };
}

const dirty = async (cwd: string): Promise<boolean> => (await tryGitAsync(cwd, ['status', '--porcelain']) ?? 'x') !== '';

// Why the main checkout can't take a merge now, in the words Factory's Merge uses; null when it can.
async function mergeBlockOf(at: Checkout, ahead: number): Promise<string | null> {
  if (ahead === 0) return 'Nothing to merge yet.';
  const [branch, isDirty, jobBranch] = await Promise.all([
    tryGitAsync(at.repo, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    dirty(at.repo),
    tryGitAsync(at.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${at.branch}`]),
  ]);
  const check = mergeCheck('local-merge', { branch, dirty: isDirty, mainBranch: at.base, jobBranchExists: jobBranch !== null }, path.basename(at.repo));
  return check.ok ? null : check.reason;
}

// ahead and files depend only on the two commits, so a refresh with nothing new costs two rev-parses, not a diff.
const COUNTS_KEEP = 200;
const counts = new Map<string, { ahead: number; files: ChangedFile[] }>();

async function countsOf(at: Checkout, head: string, baseSha: string): Promise<{ ahead: number; files: ChangedFile[] } | null> {
  const key = `${at.repo}\0${at.base}@${baseSha}\0${head}`;
  const hit = counts.get(key);
  if (hit) return hit;
  const ahead = Number(await tryGitAsync(at.top, ['rev-list', '--count', `${baseSha}..${head}`]) ?? NaN);
  if (!Number.isFinite(ahead)) return null;
  const files = ahead > 0 ? parseNumstat(await tryGitAsync(at.top, ['diff', '--numstat', `${baseSha}...${head}`]) ?? '') : [];
  counts.set(key, { ahead, files });
  if (counts.size > COUNTS_KEEP) counts.delete(counts.keys().next().value as string);
  return { ahead, files };
}

// The session's branch against its base; null outside git, detached, or on the base itself.
export async function branchReview(cwd: string): Promise<BranchReview | null> {
  const at = await checkoutOf(cwd);
  if (!at || at.branch === at.base) return null;
  const shas = (await tryGitAsync(at.top, ['rev-parse', 'HEAD', `${at.base}^{commit}`]))?.split('\n');
  const [head, baseSha] = shas ?? [];
  if (!head || !baseSha) return null;
  const found = await countsOf(at, head, baseSha);
  if (!found) return null;
  const { ahead, files } = found;
  const worktree = isPetalWorktree(at);
  return {
    cwd: at.top, repo: at.repo, branch: at.branch, base: at.base, ahead, head, files,
    reviewed: readReviewed(at.repo).includes(reviewedKey(at.branch, head)),
    worktree,
    mergeBlocked: worktree ? await mergeBlockOf(at, ahead) : 'Not a worktree Petal made.',
  };
}

// The whole diff for the reader, cut at DIFF_MAX_CHARS.
export async function branchDiff(cwd: string): Promise<{ review: BranchReview; diff: string; cut: boolean } | null> {
  const review = await branchReview(cwd);
  if (!review) return null;
  const diff = await tryGitAsync(review.cwd, ['diff', '--no-color', `${review.base}...${review.head}`]) ?? '';
  return { review, diff: diff.slice(0, DIFF_MAX_CHARS), cut: diff.length > DIFF_MAX_CHARS };
}

// Ticks the branch at its current HEAD, or clears that tick.
export async function setReviewed(cwd: string, reviewed: boolean): Promise<BranchReview | null> {
  const review = await branchReview(cwd);
  if (!review) return null;
  const key = reviewedKey(review.branch, review.head);
  const kept = readReviewed(review.repo).filter((k) => k !== key);
  const next = (reviewed ? [...kept, key] : kept).slice(-REVIEWED_KEEP);
  const within = prepareRepoDir(review.repo);
  writeFileDurable(reviewedFile(review.repo), `${JSON.stringify(next, null, 2)}\n`, undefined, { within });
  return { ...review, reviewed };
}

// The worktree goes, the branch stays (factory-jobs-store's removeWorktree with deleteBranch off).
async function removeWorktree(repo: string, worktree: string): Promise<void> {
  if (fs.existsSync(worktree)) await tryGitAsync(repo, ['worktree', 'remove', '--force', worktree]);
  await tryGitAsync(repo, ['worktree', 'prune']);
}

// One Merge or Remove per main checkout at a time: a second click can't interleave with the first.
const finishing = new Set<string>();

// Merge (into the base, in a clean main checkout sitting on it) then remove; or just remove. The branch always stays.
export async function finishWorktree(cwd: string, action: WorktreeAction): Promise<WorktreeResult> {
  const at = await checkoutOf(cwd);
  if (!at || !isPetalWorktree(at)) return { ok: false, note: 'Only a worktree Petal made can be removed here.' };
  if (finishing.has(at.repo)) return { ok: false, note: `Petal is already merging or removing a worktree of ${path.basename(at.repo)}. Try again in a moment.` };
  finishing.add(at.repo);
  try {
    return await finishChecked(at, action);
  } finally {
    finishing.delete(at.repo);
  }
}

async function finishChecked(at: Checkout, action: WorktreeAction): Promise<WorktreeResult> {
  if (await dirty(at.top)) return { ok: false, note: 'This worktree has uncommitted changes. Commit or discard them first.' };
  if (action === 'remove') {
    await removeWorktree(at.repo, at.top);
    return { ok: true, note: `Worktree removed. The branch ${at.branch} is kept.` };
  }
  const blocked = await mergeBlockOf(at, 1); // checked again now: the main checkout may have moved since the lane drew
  if (blocked) return { ok: false, note: `${blocked}, or use Remove worktree.` };
  try {
    await gitAsync(at.repo, ['merge', '--no-ff', '--no-edit', '-m', `Merge ${at.branch} into ${at.base}`, at.branch], MERGE_TIMEOUT_MS);
  } catch {
    await tryGitAsync(at.repo, ['merge', '--abort']);
    return { ok: false, note: `${at.branch} conflicts with ${at.base}. Nothing was merged. Merge it by hand, or use Remove worktree.` };
  }
  await removeWorktree(at.repo, at.top);
  return { ok: true, note: `Merged ${at.branch} into ${at.base} and removed the worktree. The branch is kept.` };
}

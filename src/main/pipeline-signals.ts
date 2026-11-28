// What git and the Testing store say about a session's branch after Review: merged into the default branch
// (origin/main or origin/master, local refs only, so "as of the last fetch"; Petal never fetches), a staging-level run
// after that merge, and a release tag containing the head. Every git call is async.
import fs from 'node:fs';
import { tryGitAsync } from './git-async';
import { mainRepoRoot } from './repo-label';
import { projectRootOf } from './testing-project';
import * as testingStore from './testing-store';
import { readCappedFile, suiteFile, suiteHome } from './repo-suite-store';
import * as store from './pipeline-store';
import { parseSuiteText } from '../shared/repo-suite';
import { releaseTag, stagingCheckOf, type PipelineMerge, type StagingCheck, type MarkStage } from '../shared/board-stages';

const FIRST_PARENT_DEPTH = 500; // how far down the default branch a fast-forward is looked for

export interface PipelineFacts {
  branch: string | null;
  merged: PipelineMerge | null;
  stagingCheck: StagingCheck | null;
  prodTag: string | null;
  mark: MarkStage | null;
}

interface Checkout { repo: string; branch: string; head: string }

// origin's default branch from local refs: origin/HEAD, else origin/main, else origin/master.
async function defaultBranch(repo: string): Promise<string | null> {
  const head = await tryGitAsync(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  if (head?.startsWith('origin/')) return head.slice('origin/'.length);
  for (const name of ['main', 'master']) if (await tryGitAsync(repo, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${name}`])) return name;
  return null;
}

async function checkoutOf(cwd: string): Promise<Checkout | null> {
  if (!fs.existsSync(cwd)) return null; // a worktree Petal merged and removed
  const repo = mainRepoRoot(cwd);
  const [branch, head] = await Promise.all([
    tryGitAsync(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    tryGitAsync(cwd, ['rev-parse', 'HEAD']),
  ]);
  return repo && branch && head ? { repo, branch, head } : null;
}

const commitTime = async (repo: string, sha: string): Promise<number | null> => {
  const seconds = Number(await tryGitAsync(repo, ['show', '-s', '--format=%ct', sha]));
  return seconds > 0 ? seconds * 1000 : null;
};

// Merged into origin/<base>: the head is an ancestor and the branch had commits of its own (a fresh branch is an ancestor too).
// The time is when the merge landed: the first commit on origin/<base>'s first-parent line after the head, else the head itself.
async function gitMerge(at: Checkout, base: string): Promise<PipelineMerge | null> {
  const target = `refs/remotes/origin/${base}`;
  const ahead = Number(await tryGitAsync(at.repo, ['rev-list', '--count', `${target}..${at.head}`]));
  if (ahead > 0) { store.noteAhead(at.repo, at.branch, at.head); return null; }
  if (await tryGitAsync(at.repo, ['merge-base', '--is-ancestor', at.head, target]) === null) return null;
  const line = (await tryGitAsync(at.repo, ['rev-list', '--first-parent', `--max-count=${FIRST_PARENT_DEPTH}`, target]))?.split('\n') ?? [];
  const fastForward = line.includes(at.head);
  if (fastForward && !store.wasSeenAhead(at.repo, at.branch)) return null; // never had commits of its own
  const landed = fastForward ? at.head : (await tryGitAsync(at.repo, ['rev-list', '--ancestry-path', '--first-parent', '--reverse', `${at.head}..${target}`]))?.split('\n')[0];
  return { at: landed ? await commitTime(at.repo, landed) : null, into: base, by: 'git' };
}

// Stage ids the repo's suite files under level "staging".
function stagingStageIds(repo: string): Set<string> {
  const text = readCappedFile(suiteFile(suiteHome(repo))).text;
  const parsed = text === null ? null : parseSuiteText(text);
  return new Set(parsed && 'suite' in parsed ? parsed.suite.stages.filter((s) => s.level === 'staging').map((s) => s.id) : []);
}

function stagingCheck(roots: readonly string[], repo: string, sessionId: string, taskId: string | null, mergedAt: number | null): StagingCheck | null {
  const ids = stagingStageIds(repo);
  if (!ids.size) return null;
  const runs = [...new Set(roots)].flatMap((root) => testingStore.load(root).runs).filter((r) => r.sessionId === sessionId || (taskId !== null && r.taskId === taskId));
  return stagingCheckOf(runs, ids, mergedAt);
}

async function prodTag(repo: string, head: string): Promise<string | null> {
  const tags = (await tryGitAsync(repo, ['tag', '--contains', head, '--sort=creatordate']))?.split('\n').filter(Boolean) ?? [];
  return releaseTag(tags, store.tagPatterns(repo));
}

// One live session's pipeline facts. A session whose worktree Petal merged and removed reads from that merge's record.
export async function pipelineFacts(sessionId: string, cwd: string, taskId: string | null): Promise<PipelineFacts> {
  const petal = store.mergeOf(sessionId);
  const live = await checkoutOf(cwd);
  const at: Checkout | null = live ?? (petal ? { repo: petal.repo, branch: petal.branch, head: petal.head } : null);
  if (!at) return { branch: null, merged: null, stagingCheck: null, prodTag: null, mark: store.markOf(sessionId, null)?.stage ?? null };
  const base = await defaultBranch(at.repo);
  const onBase = base !== null && at.branch === base;
  const fromGit = base && !onBase ? await gitMerge(at, base) : null;
  const fromPetal = petal && petal.branch === at.branch ? { at: petal.at, into: petal.into, by: 'petal' as const } : null;
  const merged = fromGit ?? fromPetal;
  const roots = [cwd, at.repo].map(projectRootOf).filter((r): r is string => r !== null);
  return {
    branch: at.branch,
    merged,
    stagingCheck: merged ? stagingCheck(roots, at.repo, sessionId, taskId, merged.at) : null,
    prodTag: merged ? await prodTag(at.repo, at.head) : null,
    mark: store.markOf(sessionId, at.branch)?.stage ?? null,
  };
}

// The repo a live session's folder belongs to, for its tag patterns.
export const repoOf = (cwd: string): string | null => mainRepoRoot(cwd);

// IPC for the Board's Ready to review lane and Merge and remove worktree. The renderer names sessions, never folders.
import { handle } from './ipc';
import { panelSessions } from './agents-ipc';
import { branchDiff, branchReview, finishWorktree, setReviewed } from './branch-review';
import { mapLimit, tryGitAsync } from './git-async';
import { projectRootOf } from './testing-project';
import * as testingStore from './testing-store';
import * as pipelineStore from './pipeline-store';
import { diffMarkdown, type BranchReview } from '../shared/branch-review';
import { newestRun, stageRun, type StageRun } from '../shared/board-stages';
import { isTaskId } from '../shared/repo-suite';

const VALID_ID = /^[\w-]{1,80}$/;
const MAX_LISTED = 40;
const LIST_CONCURRENCY = 4; // git processes at once for one Board refresh

// A live session's folder, looked up here so a window can only point git at a checkout a session runs in.
function cwdOf(sessionId: unknown): string {
  const cwd = typeof sessionId === 'string' && VALID_ID.test(sessionId) ? panelSessions().find((s) => s.sessionId === sessionId)?.cwd : null;
  if (!cwd) throw new Error('That session isn’t open any more.');
  return cwd;
}

// The newest finished test run for the session or its task, from the Testing store of each folder its runs may be filed under.
// The head's commit time is read only when there is a run to compare it with.
async function testedRun(cwd: string, review: BranchReview, sessionId: string, taskId: string | null): Promise<StageRun | null> {
  const roots = new Set([cwd, review.cwd, review.repo].map(projectRootOf).filter((r): r is string => r !== null));
  const run = newestRun([...roots].flatMap((root) => testingStore.load(root).runs), sessionId, taskId);
  if (!run) return null;
  const headAt = Number(await tryGitAsync(review.cwd, ['show', '-s', '--format=%ct', review.head]));
  return stageRun(run, headAt > 0 ? headAt * 1000 : null);
}

export function registerBranchReviewIpc(): void {
  handle('review:list', async (_event, { sessionIds, tasks }) => {
    const ids = Array.isArray(sessionIds) ? sessionIds.filter((id): id is string => typeof id === 'string' && VALID_ID.test(id)).slice(0, MAX_LISTED) : [];
    const taskOf = (sessionId: string): string | null => {
      const task: unknown = tasks && typeof tasks === 'object' ? (tasks as Record<string, unknown>)[sessionId] : null;
      return isTaskId(task) ? task : null;
    };
    const live = new Map(panelSessions().map((s) => [s.sessionId, s.cwd]));
    const reviews = await mapLimit(ids, LIST_CONCURRENCY, async (sessionId) => {
      const cwd = live.get(sessionId);
      const review: BranchReview | null = cwd ? await branchReview(cwd) : null;
      return cwd && review ? [{ sessionId, review, run: review.ahead > 0 ? await testedRun(cwd, review, sessionId, taskOf(sessionId)) : null }] : [];
    });
    return reviews.flat();
  });

  handle('review:diff', async (_event, { sessionId }) => {
    const found = await branchDiff(cwdOf(sessionId));
    return found ? { markdown: diffMarkdown(found.review, found.diff, found.cut) } : null;
  });

  handle('review:mark', (_event, { sessionId, reviewed }) => setReviewed(cwdOf(sessionId), reviewed === true));

  // A merge is remembered in Petal's pipeline store, so the Board's Staging column still holds it after a restart.
  handle('review:worktree', async (_event, { sessionId, action }) => {
    if (action !== 'merge' && action !== 'remove') throw new Error('Merge or remove only.');
    const cwd = cwdOf(sessionId);
    const before = action === 'merge' ? await branchReview(cwd) : null;
    const result = await finishWorktree(cwd, action);
    if (result.ok && before) pipelineStore.recordMerge(sessionId as string, { at: Date.now(), into: before.base, branch: before.branch, repo: before.repo, head: before.head });
    return result;
  });
}

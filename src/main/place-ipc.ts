// IPC for "keep my place": what changed in a tab since she left it (git, tests), her decisions log,
// and the Board's pipeline after Review (git signals, her marks, release-tag patterns). The renderer names tabs
// and sessions, never folders, so git only ever runs in a checkout a session or tab runs in.
import path from 'node:path';
import { handle } from './ipc';
import { panelSessions } from './agents-ipc';
import { mapLimit, tryGitAsync } from './git-async';
import { projectRootOf } from './testing-project';
import * as testingStore from './testing-store';
import * as decisionsStore from './decisions-store';
import * as pipelineStore from './pipeline-store';
import { pipelineFacts, repoOf, type PipelineFacts } from './pipeline-signals';
import { isMarkStage } from '../shared/board-stages';
import { isTaskId } from '../shared/repo-suite';
import type { TabSessions } from './tab-session';
import type { TestTally } from '../shared/return-strip';

const VALID_ID = /^[\w-]{1,80}$/;
const MAX_LISTED = 40;
const LIST_CONCURRENCY = 4;
const STATUS_TIMEOUT_MS = 4000; // a slow repo gives no file count rather than holding the strip

const liveCwd = (sessionId: unknown): string | null =>
  (typeof sessionId === 'string' && VALID_ID.test(sessionId) ? panelSessions().find((s) => s.sessionId === sessionId)?.cwd ?? null : null);

// Runs Claude or she made for this session since `since`, across the Testing stores its folder may be filed under.
function testsSince(cwd: string, sessionId: string, since: number): TestTally | null {
  const roots = new Set([cwd].map(projectRootOf).filter((r): r is string => r !== null));
  const runs = [...roots].flatMap((root) => testingStore.load(root).runs).filter((r) => r.sessionId === sessionId && r.startedAt >= since && r.state !== 'running');
  if (!runs.length) return null;
  const newest = runs.sort((a, b) => b.startedAt - a.startedAt)[0];
  const total = newest ? newest.totals.passed + newest.totals.failed : 0;
  return { runs: runs.length, passed: newest?.totals.passed ?? 0, total, runId: newest?.id ?? null };
}

export function registerPlaceIpc({ sessions }: { sessions: TabSessions }): void {
  const tabOf = (contentsId: number, tabId: unknown) => (typeof tabId === 'string' ? sessions.get(`${contentsId}:${tabId}`) : undefined);

  // A cheap read of a tab's folder when she leaves it and when she comes back; tests only on return (since > 0).
  handle('place:changes', async (event, { tabId, since }) => {
    const tab = tabOf(event.sender.id, tabId);
    const cwd = tab?.feed.session?.cwd ?? null;
    const sessionId = tab?.feed.session?.sessionId ?? null;
    if (!cwd) return { git: null, tests: null };
    const git = await tryGitAsync(cwd, ['status', '--porcelain'], STATUS_TIMEOUT_MS);
    const from = Number(since);
    return { git, tests: sessionId && Number.isFinite(from) && from > 0 ? testsSince(cwd, sessionId, from) : null };
  });

  handle('decisions:list', (_event, { sessionId }) => decisionsStore.list(sessionId));
  handle('decisions:add', (_event, { sessionId, decision }) => decisionsStore.add(sessionId, decision));

  handle('pipeline:list', async (_event, { sessionIds, tasks }) => {
    const ids = Array.isArray(sessionIds) ? sessionIds.filter((id): id is string => typeof id === 'string' && VALID_ID.test(id)).slice(0, MAX_LISTED) : [];
    const taskOf = (sessionId: string): string | null => {
      const task: unknown = tasks && typeof tasks === 'object' ? (tasks as Record<string, unknown>)[sessionId] : null;
      return isTaskId(task) ? task : null;
    };
    const found = await mapLimit(ids, LIST_CONCURRENCY, async (sessionId): Promise<[string, PipelineFacts][]> => {
      const cwd = liveCwd(sessionId);
      return cwd ? [[sessionId, await pipelineFacts(sessionId, cwd, taskOf(sessionId))]] : [];
    });
    return Object.fromEntries(found.flat());
  });

  handle('pipeline:mark', (_event, { sessionId, branch, stage }) => {
    if (!liveCwd(sessionId)) throw new Error('That session isn’t open any more.');
    if (stage !== null && !isMarkStage(stage)) throw new Error('Staging, staging checked or prod only.');
    return pipelineStore.setMark(sessionId, typeof branch === 'string' ? branch : null, stage);
  });

  handle('pipeline:merged', () => pipelineStore.mergedSessions());

  // The repos her open sessions run in, each with its release-tag patterns.
  const liveRepos = (): string[] => [...new Set(panelSessions().flatMap((s) => { const repo = s.cwd ? repoOf(s.cwd) : null; return repo ? [repo] : []; }))].sort();
  handle('pipeline:tag-repos', () => liveRepos().map((repo) => ({ repo, name: path.basename(repo), patterns: pipelineStore.tagPatterns(repo) })));
  handle('pipeline:set-tags', (_event, { repo, text }) => {
    if (typeof repo !== 'string' || !liveRepos().includes(repo)) throw new Error('That repo has no open session.');
    return pipelineStore.setTagPatterns(repo, typeof text === 'string' ? text : '');
  });
}

// Board's By stage view: which stage a session card sits in, worked out from signals only (never task.status).
import type { Counts, PipelineRun, RunState } from './testing';
import type { SessionPr } from './session-prs';

// After Review the work leaves her machine: merged (Staging), checked on staging (Staging check), tagged for release (Prod).
export type Stage = 'work' | 'test' | 'review' | 'staging' | 'staging-check' | 'prod';
export const STAGES: readonly Stage[] = ['work', 'test', 'review', 'staging', 'staging-check', 'prod'];
export const STAGE_WORDS: Record<Stage, string> = { work: 'Work', test: 'Test', review: 'Review', staging: 'Staging', 'staging-check': 'Staging check', prod: 'Prod' };

// The stages she can mark by hand when git can't tell (a squash merge, a deploy with no tag).
export type MarkStage = 'staging' | 'staging-check' | 'prod';
export const MARK_STAGES: readonly MarkStage[] = ['staging', 'staging-check', 'prod'];
export const MARK_WORDS: Record<MarkStage, string> = { staging: 'Mark in staging', 'staging-check': 'Mark staging checked', prod: 'Mark in prod' };
export const isMarkStage = (value: unknown): value is MarkStage => MARK_STAGES.includes(value as MarkStage);

// By stage's columns: Staging, Staging check and Prod share one "After review" column, each card wearing its stage.
export type Column = 'work' | 'test' | 'review' | 'after';
export const COLUMNS: readonly Column[] = ['work', 'test', 'review', 'after'];
export const COLUMN_WORDS: Record<Column, string> = { work: 'Work', test: 'Test', review: 'Review', after: 'After review' };
export const columnOf = (stage: Stage): Column => (stage === 'work' || stage === 'test' || stage === 'review' ? stage : 'after');

// The newest finished test run for a session or its task, as the Board needs it.
export interface StageRun {
  id: string;
  state: Exclude<RunState, 'running'>;
  totals: Counts;
  stale: boolean; // finished before the branch's newest commit
  why?: string; // an inconclusive run's reason; it never counts as passed
}

export interface StagePr { number: number; url: string }

export interface StageSignals {
  busy: boolean;
  waiting: boolean;
  ahead: number; // commits on the branch not on its base; 0 when unknown
  run: StageRun | null;
  pr: StagePr | null;
  merged: PipelineMerge | null; // the branch head is on the default branch (git, as of the last fetch) or Petal merged it
  stagingCheck: StagingCheck | null; // the newest staging-level run after the merge
  prodTag: string | null; // a release tag containing the head
  mark: MarkStage | null; // her one-click mark, for what git can't see
}

export interface PipelineMerge { at: number | null; into: string; by: 'git' | 'petal' }
export interface StagingCheck { runId: string; passed: boolean; at: number }

export const NO_PIPELINE: Pick<StageSignals, 'merged' | 'stagingCheck' | 'prodTag' | 'mark'> = { merged: null, stagingCheck: null, prodTag: null, mark: null };

// What git, tests and PRs say on their own. null: the card shows in no column (a finished session with nothing ahead).
export function signalStage(s: StageSignals): Stage | null {
  if (s.prodTag) return 'prod';
  if (s.merged) return s.stagingCheck?.passed ? 'staging-check' : 'staging';
  if (s.busy || s.waiting) return 'work';
  if (s.ahead > 0 && s.run?.state === 'passed' && !s.run.stale) return 'review';
  if (s.pr) return 'review'; // an open PR waits on review whatever the tests said
  if (s.ahead > 0) return 'test';
  return null;
}

const order = (stage: Stage | null): number => (stage ? STAGES.indexOf(stage) : -1);

// Her mark and the signals together, whichever is further along: git moves a card forward past a mark, never back.
export function stageOf(s: StageSignals): Stage | null {
  const fromSignals = signalStage(s);
  return order(s.mark) > order(fromSignals) ? s.mark : fromSignals;
}

// The card sits where it does because of her mark, so Undo is offered.
export const placedByMark = (s: StageSignals): boolean => order(s.mark) > order(signalStage(s));

// The mark a card offers: one step past where it is, from Review on. Prod offers Close instead.
export function nextMark(stage: Stage | null): MarkStage | null {
  if (stage === 'review') return 'staging';
  if (stage === 'staging') return 'staging-check';
  if (stage === 'staging-check') return 'prod';
  return null;
}

export function stageCounts(stages: readonly (Stage | null)[]): Record<Stage, number> {
  const counts: Record<Stage, number> = { work: 0, test: 0, review: 0, staging: 0, 'staging-check': 0, prod: 0 };
  for (const stage of stages) if (stage) counts[stage]++;
  return counts;
}

// ---- Release tags: a per-repo list of glob patterns ("v*", "release-candidate/*"); only * is special.
export const DEFAULT_TAG_PATTERNS: readonly string[] = ['v*', 'release-candidate/*'];
export const MAX_TAG_PATTERNS = 10;

const globRegex = (pattern: string): RegExp => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
export const tagMatches = (tag: string, patterns: readonly string[]): boolean => patterns.some((p) => p.trim() !== '' && globRegex(p.trim()).test(tag));

// "v*, release-candidate/*" as a clean list: trimmed, no empties or repeats, at most MAX_TAG_PATTERNS.
export function parseTagPatterns(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((p) => p.trim()).filter((p) => p && p.length <= 100))].slice(0, MAX_TAG_PATTERNS);
}

// The oldest matching tag: the first release that carried the commit.
export const releaseTag = (tagsOldestFirst: readonly string[], patterns: readonly string[]): string | null =>
  tagsOldestFirst.find((tag) => tagMatches(tag, patterns)) ?? null;

type RunLike = Pick<PipelineRun, 'id' | 'state' | 'startedAt' | 'finishedAt'> & { stages: readonly { stageId: string | null }[] };

// The newest finished run of a staging-level stage after the merge (any time, when the merge time is unknown).
export function stagingCheckOf(runs: readonly RunLike[], stagingStageIds: ReadonlySet<string>, mergedAt: number | null): StagingCheck | null {
  const after = runs.filter((r) => r.state !== 'running' && r.stages.some((s) => s.stageId !== null && stagingStageIds.has(s.stageId)) && (mergedAt === null || r.startedAt >= mergedAt));
  const newest = [...after].sort((a, b) => b.startedAt - a.startedAt)[0];
  return newest ? { runId: newest.id, passed: newest.state === 'passed', at: newest.finishedAt ?? newest.startedAt } : null;
}

// "12 passed, 1 failed"; skipped only when nothing else ran.
export function countsText({ passed, failed, skipped }: Counts): string {
  const parts = [passed ? `${passed} passed` : '', failed ? `${failed} failed` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : skipped ? `${skipped} skipped` : 'No tests counted';
}

const aheadText = (ahead: number): string => `${ahead} ${ahead === 1 ? 'commit' : 'commits'} ahead`;

const agoOf = (at: number | null, now: number): string => {
  if (at === null) return '';
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 90) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
};

// "Merged to main · 2h ago": git's word is as of the last fetch, so the card says so in its title.
function mergedLine(s: StageSignals, now: number): string {
  if (!s.merged) return 'Marked in staging';
  const ago = agoOf(s.merged.at, now);
  return [`Merged to ${s.merged.into}`, ago].filter(Boolean).join(' · ');
}

// The one line under a card for the stages that are read from git, tests and PRs. Work's line needs the clock and the wait reason, so the Board writes it.
export function stageLine(stage: Exclude<Stage, 'work'>, s: StageSignals, now = Date.now()): string {
  if (stage === 'prod') return s.prodTag ? `Tagged ${s.prodTag}` : 'Marked in prod';
  if (stage === 'staging-check') return s.stagingCheck?.passed ? 'Staging check passed' : 'Marked staging checked';
  if (stage === 'staging') return `${mergedLine(s, now)} · ${s.stagingCheck && !s.stagingCheck.passed ? 'Staging check failed' : 'Needs a staging check'}`;
  if (stage === 'review') return s.pr ? [`PR #${s.pr.number}`, s.ahead ? aheadText(s.ahead) : ''].filter(Boolean).join(' · ') : aheadText(s.ahead);
  if (!s.run) return `${aheadText(s.ahead)} · not tested`;
  const result = s.run.state === 'inconclusive' ? `Inconclusive · ${s.run.why ?? 'fewer tests than the last run'}` : countsText(s.run.totals);
  return s.run.stale ? `${result} · before the last commit` : result;
}

// The session's own PR: one it made, or one on its branch. Mentioned PRs from elsewhere don't count. Newest wins.
export function sessionPr(prs: readonly Pick<SessionPr, 'number' | 'url' | 'created' | 'branch'>[], branch: string | null): StagePr | null {
  const own = prs.filter((p) => p.created || (branch !== null && p.branch === branch));
  const pr = own.at(-1);
  return pr ? { number: pr.number, url: pr.url } : null;
}

// Newest finished run Claude or she made for this session, or for the task it holds.
export function newestRun(runs: readonly PipelineRun[], sessionId: string, taskId: string | null): PipelineRun | null {
  let best: PipelineRun | null = null;
  for (const run of runs) {
    if (run.state === 'running') continue;
    if (run.sessionId !== sessionId && !(taskId && run.taskId === taskId)) continue;
    if (!best || run.startedAt > best.startedAt) best = run;
  }
  return best;
}

// A run counts for the branch only when it finished after the branch's newest commit.
export function stageRun(run: PipelineRun | null, headAtMs: number | null): StageRun | null {
  if (!run || run.state === 'running') return null;
  const at = run.finishedAt ?? run.startedAt;
  return { id: run.id, state: run.state, totals: run.totals, stale: headAtMs !== null && at < headAtMs, ...(run.inconclusive ? { why: run.inconclusive } : {}) };
}

// ---- Work's line and the rail.
const DOING_MAX = 70;
const oneLine = (text: string): string => { const flat = text.replace(/\s+/g, ' ').trim(); return flat.length > DOING_MAX ? `${flat.slice(0, DOING_MAX - 1).trimEnd()}…` : flat; };

export interface WorkFacts {
  waiting: boolean;
  pinned: boolean; // the Waiting on you strip above shows this session's ask
  reason: string | null; // the ask, when the strip doesn't show it
  doing: string | null; // the newest reply's Doing line
  ago: string; // "5m ago", "just now", or '' when unknown
}

// "Waiting · see above" when the strip holds the ask; else "Doing: tracing the job's query · 5m"; else "Working · 5m ago".
export function workText(f: WorkFacts): string {
  if (f.waiting) return f.pinned ? 'Waiting · see above' : f.reason ?? 'Waiting on you';
  const doing = f.doing ? oneLine(f.doing) : '';
  if (doing) return f.ago ? `Doing: ${doing} · ${f.ago.replace(/ ago$/, '')}` : `Doing: ${doing}`;
  return `Working · ${f.ago || 'just now'}`;
}

export const RAIL_MIN_WIDTH = 1000; // at this width and up the columns show their own headers, so the rail adds nothing

export interface RailStep { stage: Stage | 'research'; count: number }

// The rail's steps: only where the columns stack, and only stages holding something; Research only with N > 0.
export function railSteps(counts: Readonly<Record<Stage, number>>, research: number | null, width: number): RailStep[] {
  if (width >= RAIL_MIN_WIDTH) return [];
  const steps: RailStep[] = research ? [{ stage: 'research', count: research }] : [];
  return [...steps, ...STAGES.filter((s) => counts[s] > 0).map((stage) => ({ stage, count: counts[stage] }))];
}

// By stage folds the Ready to review lane into the Review column; only items the column lacks stay, as "More to review".
export const moreToReview = <T extends { sessionId: string }>(lane: readonly T[], reviewColumn: readonly string[]): T[] =>
  lane.filter((item) => !reviewColumn.includes(item.sessionId));

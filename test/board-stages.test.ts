// Board's By stage view: stageOf's priority order, the stage line, and the signals it reads.
import { describe, expect, it } from 'vitest';
import {
  columnOf, countsText, moreToReview, newestRun, nextMark, NO_PIPELINE, parseTagPatterns, placedByMark, railSteps, releaseTag, sessionPr, stageCounts, stageLine, stageOf, stageRun,
  stagingCheckOf, tagMatches, workText, type PipelineMerge, type StageRun, type StageSignals, type WorkFacts,
} from '../src/shared/board-stages';
import type { PipelineRun } from '../src/shared/testing';

const signals = (over: Partial<StageSignals> = {}): StageSignals => ({ busy: false, waiting: false, ahead: 0, run: null, pr: null, ...NO_PIPELINE, ...over });
const passed: StageRun = { id: 'r1', state: 'passed', totals: { passed: 12, failed: 0, skipped: 0 }, stale: false };
const failed: StageRun = { id: 'r2', state: 'failed', totals: { passed: 12, failed: 1, skipped: 0 }, stale: false };
const pr = { number: 7, url: 'https://github.com/o/r/pull/7' };
const NOW = Date.parse('2026-11-19T12:00:00Z');
const merged: PipelineMerge = { at: NOW - 2 * 3_600_000, into: 'main', by: 'git' };

const run = (over: Partial<PipelineRun>): PipelineRun => ({ id: 'x', by: 'claude', trigger: 'transcript', startedAt: 0, finishedAt: 10, state: 'passed', stages: [], totals: { passed: 1, failed: 0, skipped: 0 }, ...over });

describe('stageOf: the pipeline after Review', () => {
  it('git signals: merged is Staging, a passed staging check is Staging check, a release tag is Prod', () => {
    expect(stageOf(signals({ merged }))).toBe('staging');
    expect(stageOf(signals({ merged, stagingCheck: { runId: 's', passed: false, at: NOW } }))).toBe('staging');
    expect(stageOf(signals({ merged, stagingCheck: { runId: 's', passed: true, at: NOW } }))).toBe('staging-check');
    expect(stageOf(signals({ merged, prodTag: 'v26.11.12.1' }))).toBe('prod');
  });

  it('a merge beats work and review signals; an open PR is Review, not shipped', () => {
    expect(stageOf(signals({ merged, busy: true }))).toBe('staging');
    expect(stageOf(signals({ pr }))).toBe('review');
    expect(stageOf(signals({ pr, ahead: 2, run: failed }))).toBe('review');
    expect(stageOf(signals({ pr, busy: true }))).toBe('work');
  });

  it('a mark moves a card forward; git moves it further, never back', () => {
    expect(stageOf(signals({ ahead: 3, run: passed, mark: 'staging' }))).toBe('staging');
    expect(placedByMark(signals({ ahead: 3, run: passed, mark: 'staging' }))).toBe(true);
    expect(stageOf(signals({ mark: 'prod' }))).toBe('prod'); // nothing git can see: the mark alone places it
    expect(stageOf(signals({ merged, prodTag: 'v1', mark: 'staging' }))).toBe('prod'); // git is further: forward
    expect(placedByMark(signals({ merged, prodTag: 'v1', mark: 'staging' }))).toBe(false);
    expect(stageOf(signals({ merged, mark: 'prod' }))).toBe('prod'); // git behind the mark: the mark holds
  });

  it('each stage offers the next mark; Prod offers none', () => {
    expect([nextMark('work'), nextMark('test'), nextMark('review'), nextMark('staging'), nextMark('staging-check'), nextMark('prod')])
      .toEqual([null, null, 'staging', 'staging-check', 'prod', null]);
  });

  it('Staging, Staging check and Prod share the After review column', () => {
    expect(['work', 'test', 'review', 'staging', 'staging-check', 'prod'].map((s) => columnOf(s as Parameters<typeof columnOf>[0]))).toEqual(['work', 'test', 'review', 'after', 'after', 'after']);
  });
});

describe('release tags and the staging check', () => {
  it('patterns are globs with * only', () => {
    expect(tagMatches('v26.11.12.1', ['v*'])).toBe(true);
    expect(tagMatches('release-candidate/v20261118.02', ['v*', 'release-candidate/*'])).toBe(true);
    expect(tagMatches('nightly-1', ['v*', 'release-candidate/*'])).toBe(false);
    expect(tagMatches('v1.2', ['v1.?'])).toBe(false); // ? is literal
    expect(tagMatches('anything', ['', ' '])).toBe(false);
  });

  it('the oldest matching tag names the release', () => {
    expect(releaseTag(['build-7', 'v26.11.12.1', 'v26.11.13.1'], ['v*'])).toBe('v26.11.12.1');
    expect(releaseTag(['build-7'], ['v*'])).toBeNull();
  });

  it('pattern text is trimmed, deduplicated and capped', () => {
    expect(parseTagPatterns(' v*, release-candidate/* ,,v*\n')).toEqual(['v*', 'release-candidate/*']);
    expect(parseTagPatterns(Array.from({ length: 20 }, (_, i) => `p${i}*`).join(','))).toHaveLength(10);
  });

  it('a staging check is a staging-level run after the merge', () => {
    const ids = new Set(['staging-smoke']);
    const at = (startedAt: number, state: PipelineRun['state'], stageId = 'staging-smoke') => ({ id: `r${startedAt}`, state, startedAt, finishedAt: startedAt + 5, stages: [{ stageId }] });
    expect(stagingCheckOf([at(50, 'passed')], ids, 100)).toBeNull(); // before the merge
    expect(stagingCheckOf([at(150, 'passed', 'unit')], ids, 100)).toBeNull(); // not a staging stage
    expect(stagingCheckOf([at(150, 'failed'), at(200, 'passed')], ids, 100)).toEqual({ runId: 'r200', passed: true, at: 205 });
    expect(stagingCheckOf([at(150, 'passed'), at(200, 'failed')], ids, 100)?.passed).toBe(false); // the newest wins
    expect(stagingCheckOf([at(150, 'running')], ids, 100)).toBeNull();
  });
});

describe('stageOf', () => {
  it('Review: finished, ahead and the newest run passed after the last commit', () => {
    expect(stageOf(signals({ ahead: 3, run: passed }))).toBe('review');
  });

  it('Test: finished and ahead, with no run, a failed run or a pass older than the head', () => {
    expect(stageOf(signals({ ahead: 3 }))).toBe('test');
    expect(stageOf(signals({ ahead: 3, run: failed }))).toBe('test');
    expect(stageOf(signals({ ahead: 3, run: { ...passed, stale: true } }))).toBe('test');
  });

  it('an inconclusive run never counts as passed: Test, saying why', () => {
    const shrank: StageRun = { ...passed, state: 'inconclusive', why: '16 fewer tests than the last run' };
    expect(stageOf(signals({ ahead: 3, run: shrank }))).toBe('test');
    expect(stageLine('test', signals({ ahead: 3, run: shrank }))).toBe('Inconclusive · 16 fewer tests than the last run');
    expect(stageRun(run({ state: 'inconclusive', inconclusive: 'No tests ran. The last run had 5.' }), null)).toMatchObject({ state: 'inconclusive', why: 'No tests ran. The last run had 5.' });
  });

  it('Work: busy or waiting, even with commits ahead and a pass', () => {
    expect(stageOf(signals({ busy: true }))).toBe('work');
    expect(stageOf(signals({ waiting: true, ahead: 3, run: passed }))).toBe('work');
  });

  it('a finished session with nothing ahead shows in no column', () => {
    expect(stageOf(signals())).toBeNull();
    expect(stageOf(signals({ run: passed }))).toBeNull();
  });
});

describe('stage lines', () => {
  it('counts, folding zeros', () => {
    expect(countsText({ passed: 12, failed: 1, skipped: 0 })).toBe('12 passed, 1 failed');
    expect(countsText({ passed: 0, failed: 0, skipped: 2 })).toBe('2 skipped');
    expect(countsText({ passed: 0, failed: 0, skipped: 0 })).toBe('No tests counted');
  });

  it('one line per stage', () => {
    expect(stageLine('staging', signals({ merged }), NOW)).toBe('Merged to main · 2h ago · Needs a staging check');
    expect(stageLine('staging', signals({ mark: 'staging' }), NOW)).toBe('Marked in staging · Needs a staging check');
    expect(stageLine('staging', signals({ merged, stagingCheck: { runId: 's', passed: false, at: NOW } }), NOW)).toBe('Merged to main · 2h ago · Staging check failed');
    expect(stageLine('staging-check', signals({ merged, stagingCheck: { runId: 's', passed: true, at: NOW } }))).toBe('Staging check passed');
    expect(stageLine('staging-check', signals({ mark: 'staging-check' }))).toBe('Marked staging checked');
    expect(stageLine('prod', signals({ prodTag: 'v26.11.12.1' }))).toBe('Tagged v26.11.12.1');
    expect(stageLine('prod', signals({ mark: 'prod' }))).toBe('Marked in prod');
    expect(stageLine('review', signals({ pr, ahead: 2 }))).toBe('PR #7 · 2 commits ahead');
    expect(stageLine('review', signals({ ahead: 1 }))).toBe('1 commit ahead');
    expect(stageLine('test', signals({ ahead: 3 }))).toBe('3 commits ahead · not tested');
    expect(stageLine('test', signals({ ahead: 3, run: failed }))).toBe('12 passed, 1 failed');
    expect(stageLine('test', signals({ ahead: 3, run: { ...passed, stale: true } }))).toBe('12 passed · before the last commit');
  });

  it('counts per stage, skipping cards in no column', () => {
    expect(stageCounts(['work', 'work', 'prod', 'staging', null])).toEqual({ work: 2, test: 0, review: 0, staging: 1, 'staging-check': 0, prod: 1 });
  });
});

describe('signals', () => {
  it('sessionPr takes a PR the session made or one on its branch, newest last', () => {
    const mentioned = { number: 1, url: 'u1', created: false, branch: 'other' };
    expect(sessionPr([mentioned], 'feat')).toBeNull();
    expect(sessionPr([mentioned, { number: 2, url: 'u2', created: false, branch: 'feat' }], 'feat')).toEqual({ number: 2, url: 'u2' });
    expect(sessionPr([{ number: 3, url: 'u3', created: true, branch: null }, { number: 4, url: 'u4', created: true, branch: null }], null)).toEqual({ number: 4, url: 'u4' });
  });

  it('newestRun: finished runs of the session or its task, newest start', () => {
    const runs = [
      run({ id: 'a', sessionId: 's1', startedAt: 1 }),
      run({ id: 'b', sessionId: 's1', startedAt: 5, state: 'running' }),
      run({ id: 'c', sessionId: 's2', taskId: 't1', startedAt: 3 }),
      run({ id: 'd', sessionId: 's9', startedAt: 9 }),
    ];
    expect(newestRun(runs, 's1', null)?.id).toBe('a');
    expect(newestRun(runs, 's1', 't1')?.id).toBe('c');
    expect(newestRun(runs, 's3', null)).toBeNull();
  });

  it('stageRun is stale when it finished before the head commit', () => {
    expect(stageRun(run({ finishedAt: 100 }), 200)?.stale).toBe(true);
    expect(stageRun(run({ finishedAt: 300 }), 200)?.stale).toBe(false);
    expect(stageRun(run({ finishedAt: 100 }), null)?.stale).toBe(false);
    expect(stageRun(run({ state: 'running' }), null)).toBeNull();
    expect(stageRun(null, null)).toBeNull();
  });
});

describe('By stage: Work line, rail and review lane', () => {
  const facts = (over: Partial<WorkFacts> = {}): WorkFacts => ({ waiting: false, pinned: false, reason: null, doing: null, ago: '5m ago', ...over });
  it('Work cards keep a Doing line, else how long since it moved', () => {
    expect(workText(facts({ doing: 'tracing the job’s query' }))).toBe('Doing: tracing the job’s query · 5m');
    expect(workText(facts({ doing: `${'x'.repeat(100)}\nmore` }))).toMatch(/^Doing: x{69}… · 5m$/);
    expect(workText(facts())).toBe('Working · 5m ago');
    expect(workText(facts({ ago: '' }))).toBe('Working · just now');
  });
  it('a waiting card points at the strip instead of repeating the ask', () => {
    expect(workText(facts({ waiting: true, pinned: true, reason: 'Asking permission' }))).toBe('Waiting · see above');
    expect(workText(facts({ waiting: true, reason: 'Asking permission' }))).toBe('Asking permission');
  });
  it('the rail shows only under 1000px, without empty stages or Research 0', () => {
    const counts = { work: 2, test: 0, review: 1, staging: 0, 'staging-check': 0, prod: 1 };
    expect(railSteps(counts, 3, 1280)).toEqual([]);
    expect(railSteps(counts, 0, 800)).toEqual([{ stage: 'work', count: 2 }, { stage: 'review', count: 1 }, { stage: 'prod', count: 1 }]);
    expect(railSteps(counts, 3, 800)[0]).toEqual({ stage: 'research', count: 3 });
    expect(railSteps(counts, null, 999).map((s) => s.stage)).toEqual(['work', 'review', 'prod']);
  });
  it('the review lane keeps only what the Review column lacks', () => {
    expect(moreToReview([{ sessionId: 'a' }, { sessionId: 'b' }], ['a'])).toEqual([{ sessionId: 'b' }]);
  });
});

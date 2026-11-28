// Trusting a green run: a shrinking suite is inconclusive, quarantine, a failure's first commit, rerunning one test, sign-off.
import { describe, expect, it } from 'vitest';
import { applyQuarantine, firstFailure, firstFailureText, judgeShrink, quarantineRun, latestStages, rerunCommand, shrinkWhy, signOffRefusal, summarizeTestChanges, testChangesText, testKey, updatesSnapshots } from '../src/shared/testing-trust';
import type { PipelineRun, StageResult, TestCase } from '../src/shared/testing';

const test = (name: string, status: TestCase['status'], file = 'src/a.test.ts'): TestCase => ({ name, file, status, durationMs: 1 });
const stage = (tests: TestCase[], over: Partial<StageResult> = {}): StageResult => {
  const counts = { passed: tests.filter((t) => t.status === 'passed').length, failed: tests.filter((t) => t.status === 'failed').length, skipped: 0 };
  return { stageId: 'unit', name: 'Unit', command: 'npm test', status: counts.failed ? 'failed' : 'passed', exitCode: counts.failed ? 1 : 0, durationMs: 1, counts, tests, output: '', runner: 'vitest', ...over };
};
const run = (id: string, at: number, stages: StageResult[], over: Partial<PipelineRun> = {}): PipelineRun => ({
  id, by: 'you', trigger: 'click', startedAt: at, finishedAt: at + 1, state: stages.some((s) => s.status === 'failed') ? 'failed' : 'passed', stages,
  totals: stages.reduce((c, s) => ({ passed: c.passed + s.counts.passed, failed: c.failed + s.counts.failed, skipped: 0 }), { passed: 0, failed: 0, skipped: 0 }), ...over,
});
const many = (n: number, status: TestCase['status'] = 'passed') => Array.from({ length: n }, (_, i) => test(`t${i}`, status));

describe('a shrinking suite is never green', () => {
  it('says how many fewer tests ran, or that none did', () => {
    expect(shrinkWhy({ passed: 2, failed: 0, skipped: 0 }, { passed: 18, failed: 0, skipped: 0 })).toBe('16 fewer tests than the last run');
    expect(shrinkWhy({ passed: 0, failed: 0, skipped: 0 }, { passed: 5, failed: 0, skipped: 0 })).toBe('No tests ran. The last run had 5.');
    expect(shrinkWhy({ passed: 5, failed: 0, skipped: 0 }, { passed: 5, failed: 0, skipped: 0 })).toBeNull();
    expect(shrinkWhy({ passed: 0, failed: 0, skipped: 0 }, { passed: 0, failed: 0, skipped: 0 })).toBeNull(); // a typecheck has no tests
  });
  it('turns a passing stage and its run inconclusive, never a failed one', () => {
    const before = [run('r1', 1, [stage(many(18))])];
    const judged = judgeShrink(run('r2', 2, [stage(many(2))]), before);
    expect(judged.state).toBe('inconclusive');
    expect(judged.stages[0]).toMatchObject({ status: 'inconclusive', inconclusive: '16 fewer tests than the last run' });
    expect(judged.inconclusive).toBe('16 fewer tests than the last run');
    const failed = judgeShrink(run('r3', 3, [stage([test('x', 'failed')])]), before);
    expect(failed.state).toBe('failed');
  });
  it('compares the same stage by id, even when its command changed', () => {
    const before = [run('r1', 1, [stage(many(18))])];
    const narrowed = judgeShrink(run('r2', 2, [stage(many(2), { command: 'npx vitest run src/auth' })]), before);
    expect(narrowed).toMatchObject({ state: 'inconclusive', inconclusive: '16 fewer tests than the last run' });
    const again = judgeShrink(run('r3', 3, [stage(many(2), { command: 'npx vitest run src/auth' })]), [narrowed, ...before]);
    expect(again.state).toBe('inconclusive'); // compared with the last conclusive run, not the narrowed one
    const other = judgeShrink(run('r4', 4, [stage(many(2), { stageId: 'smoke' })]), before);
    expect(other.state).toBe('passed'); // a different stage is never compared
  });
  it('a test that disappeared makes the run inconclusive, even with the count unchanged', () => {
    const before = [run('r1', 1, [stage([test('rounds', 'passed'), test('refunds', 'passed')])])];
    const swapped = judgeShrink(run('r2', 2, [stage([test('rounds', 'passed'), test('rounds again', 'passed')])]), before);
    expect(swapped).toMatchObject({ state: 'inconclusive', inconclusive: '1 test from the last run didn’t run: refunds' });
    const moved = judgeShrink(run('r3', 3, [stage([test('rounds', 'passed'), test('refunds', 'passed', 'src/b.test.ts')])]), before);
    expect(moved.state).toBe('inconclusive'); // identity is file + name
    const same = judgeShrink(run('r4', 4, [stage([test('refunds', 'passed'), test('rounds', 'passed')])]), before);
    expect(same.state).toBe('passed');
    const partial = stage([test('rounds', 'passed')], { counts: { passed: 2, failed: 0, skipped: 0 } }); // text output named only some
    expect(judgeShrink(run('r5', 5, [partial]), before).state).toBe('passed');
  });
  it('a suite with fewer stages than the last run is inconclusive', () => {
    const before = [run('r1', 1, [stage(many(3))], { suiteStages: 3 })];
    const judged = judgeShrink(run('r2', 2, [stage(many(3))], { suiteStages: 2 }), before);
    expect(judged).toMatchObject({ state: 'inconclusive', inconclusive: '1 fewer stage than the last run' });
  });
});

describe('quarantine', () => {
  const flaky = test('flaky', 'failed');
  it('a stage whose every failure is quarantined passes and counts them', () => {
    const s = applyQuarantine(stage([test('a', 'passed'), flaky]), new Set([testKey(flaky)]));
    expect(s).toMatchObject({ status: 'passed', quarantined: 1 });
    expect(s.tests.find((t) => t.name === 'flaky')?.status).toBe('failed'); // the failure still shows
  });
  it('another failure still fails the stage', () => {
    const s = applyQuarantine(stage([test('b', 'failed'), flaky]), new Set([testKey(flaky)]));
    expect(s).toMatchObject({ status: 'failed', quarantined: 1 });
  });
  it('failures the parser could not name keep the stage failed', () => {
    const s = applyQuarantine(stage([flaky], { counts: { passed: 0, failed: 3, skipped: 0 } }), new Set([testKey(flaky)]));
    expect(s.status).toBe('failed');
  });
  it('the run follows its stages', () => {
    expect(quarantineRun(run('r', 1, [stage([flaky])]), new Set([testKey(flaky)])).state).toBe('passed');
  });
});

describe('first failure', () => {
  it('finds where the current streak of failures began, with its commit and session', () => {
    const bad = test('t', 'failed');
    const runs = [
      run('r3', 3, [stage([bad])], { commit: { sha: 'ccccccc111', dirty: false } }),
      run('r2', 2, [stage([bad])], { by: 'claude', sessionName: 'Settings', commit: { sha: 'bbbbbbb222', dirty: false } }),
      run('r1', 1, [stage([test('t', 'passed')])], { commit: { sha: 'aaaaaaa333', dirty: false } }),
    ];
    const first = firstFailure(runs, bad);
    expect(first?.id).toBe('r2');
    expect(firstFailureText(first)).toBe('first failed at bbbbbbb · Settings');
    expect(firstFailureText(null)).toBe('');
  });
});

describe('rerun one test', () => {
  const t = { name: 'auth > tokens > rejects (expired)', file: 'src/auth.test.ts', line: 13 };
  it('vitest and jest narrow by title and file', () => {
    expect(rerunCommand('vitest', 'npx vitest run', t)).toBe("npx vitest run -t 'rejects \\(expired\\)' src/auth.test.ts");
    expect(rerunCommand('jest', 'npm test', t, true)).toBe("npm test -- -t 'rejects \\(expired\\)' src/auth.test.ts");
  });
  it('playwright by file:line, pytest by node id', () => {
    expect(rerunCommand('playwright', 'npx playwright test', { ...t, file: 'tests/auth.spec.ts' })).toBe('npx playwright test tests/auth.spec.ts:13');
    expect(rerunCommand('pytest', 'python -m pytest', { name: 'TestAuth > test_expired', file: 'tests/test_auth.py' })).toBe('python -m pytest tests/test_auth.py::TestAuth::test_expired');
  });
  it('no narrowing for other runners', () => {
    expect(rerunCommand('cargo', 'cargo test', t)).toBeNull();
  });
});

describe('sign-off', () => {
  const commit = { sha: 'abc1234def', dirty: false };
  it('is refused while a stage fails or is inconclusive', () => {
    expect(signOffRefusal([{ name: 'Unit', status: 'failed', runId: 'r', commit: null }], commit)).toMatch(/Unit is failing or inconclusive/);
    expect(signOffRefusal([{ name: 'Unit', status: 'inconclusive', runId: 'r', commit: null }, { name: 'E2E', status: 'failed', runId: 'r', commit: null }], commit)).toMatch(/Unit, E2E are/);
  });
  it('needs a commit and a run', () => {
    expect(signOffRefusal([{ name: 'Unit', status: 'passed', runId: 'r', commit: null }], null)).toMatch(/commit/);
    expect(signOffRefusal([{ name: 'Unit', status: 'waiting', runId: null, commit: null }], commit)).toMatch(/Run the suite first/);
  });
  it('refuses while any stage hasn’t run', () => {
    expect(signOffRefusal([{ name: 'Unit', status: 'passed', runId: 'r', commit: 'abc' }, { name: 'E2E', status: 'not run', runId: null, commit: null }], commit)).toBe('Can’t sign off: E2E hasn’t run. Run every stage first.');
    expect(signOffRefusal([{ name: 'Unit', status: 'passed', runId: 'r', commit: 'abc' }, { name: 'E2E', status: 'stopped', runId: 'r', commit: null }, { name: 'Lint', status: 'not run', runId: null, commit: null }], commit)).toMatch(/E2E, Lint haven’t run/);
  });
  it('asks her to tick each flaky and quarantined test, then passes', () => {
    const green = [{ name: 'Unit', status: 'passed', runId: 'r', commit: 'abc' }];
    expect(signOffRefusal(green, commit, ['a', 'b'], ['a'])).toBe('Tick each flaky and quarantined test to confirm you checked it. 1 test left.');
    expect(signOffRefusal(green, commit, ['a', 'b'], ['b', 'a'])).toBeNull();
    expect(signOffRefusal(green, commit)).toBeNull();
  });
});

describe('test files a run changed', () => {
  it('counts changed assertions and names what weakened', () => {
    const before = 'it("a", () => {\n  expect(a).toBe(1);\n  expect(b).toBe(2);\n});\n';
    const summary = summarizeTestChanges([
      { file: 'src/a.test.ts', before, after: before.replace('toBe(1)', 'toBe(3)') },
      { file: 'src/b.test.ts', before, after: before.replace('it(', 'it.only(') },
    ]);
    expect(summary).toEqual({ files: ['src/a.test.ts', 'src/b.test.ts'], assertions: 1, flags: ['focused'] });
    expect(testChangesText({ by: 'claude', testChanges: summary })).toBe('focused');
    expect(testChangesText({ by: 'claude', testChanges: { ...summary, flags: [] } })).toBe('Claude changed 1 assertion');
    expect(testChangesText({ by: 'you', testChanges: { files: ['x'], assertions: 0, flags: [] } })).toBe('1 test file changed');
    expect(testChangesText({ by: 'you' })).toBeNull();
    expect(summarizeTestChanges([{ file: 'a.test.ts', before, after: before.replace('.toBe(1)', '.toBeTruthy()') }]).flags).toEqual(['loosened']);
    expect(summarizeTestChanges([{ file: 'new.test.ts', before: null, after: before }])).toMatchObject({ assertions: 2, flags: [] });
  });
  it('a snapshot-updating command', () => {
    expect(updatesSnapshots('npx vitest run -u')).toBe(true);
    expect(updatesSnapshots('npx playwright test --update-snapshots')).toBe(true);
    expect(updatesSnapshots('npx vitest run')).toBe(false);
    expect(updatesSnapshots('git add -u')).toBe(false);
  });
});

describe('sign-off stages', () => {
  it('takes each stage’s newest finished result', () => {
    const runs = [
      run('r2', 2, [stage([test('a', 'passed')])], { commit: { sha: 'bbb', dirty: false } }),
      run('r1', 1, [stage([test('a', 'failed')]), stage([], { stageId: 'lint', name: 'Lint', command: 'npm run lint', status: 'inconclusive' })]),
    ];
    expect(latestStages([{ id: 'unit', name: 'Unit' }, { id: 'lint', name: 'Lint' }, { id: 'e2e', name: 'E2E' }], runs)).toEqual([
      { name: 'Unit', status: 'passed', runId: 'r2', commit: 'bbb' },
      { name: 'Lint', status: 'inconclusive', runId: 'r1', commit: null },
      { name: 'E2E', status: 'not run', runId: null, commit: null },
    ]);
  });
});

// Tests in the repo by default for new suites: older suites keep their setting, and the lock and Inconclusive work the same.
import { describe, expect, it } from 'vitest';
import { emptySuite, mergeSuites, parseSuiteText, suiteText, type RepoSuite } from '../src/shared/repo-suite';
import { integrityStep, lockedFiles, weakens } from '../src/shared/test-lock';
import { judgeShrink } from '../src/shared/testing-trust';
import type { StageResult, SuiteRun, TestCase } from '../src/shared/testing';

const STAGE = { id: 'unit', name: 'Unit', command: 'npx vitest run' };
const suiteOf = (text: string): RepoSuite => {
  const parsed = parseSuiteText(text);
  if (!('suite' in parsed)) throw new Error(parsed.problem);
  return parsed.suite;
};

describe('testsInRepo default', () => {
  it('is on for a new suite and written into its file', () => {
    expect(emptySuite([STAGE]).testsInRepo).toBe(true);
    expect(suiteOf(suiteText(emptySuite([STAGE]))).testsInRepo).toBe(true);
  });

  it('stays off for an older suite file without the key, and nothing rewrites it', () => {
    const older = '{ "stages": [{ "name": "Unit", "command": "npx vitest run" }] }';
    const suite = suiteOf(older);
    expect(suite.testsInRepo).toBeUndefined();
    expect(suiteText(suite)).not.toContain('testsInRepo');
    expect(mergeSuites(suite, emptySuite([{ ...STAGE, name: 'E2E', id: 'e2e' }])).testsInRepo).toBeUndefined(); // the existing suite's choice wins
  });

  it('keeps her opt-out', () => {
    const off = { ...emptySuite([STAGE]), testsInRepo: undefined };
    expect(suiteOf(suiteText(off)).testsInRepo).toBeUndefined();
  });
});

describe('the lock and Inconclusive with tests in the repo', () => {
  const root = '/work/shop';
  const touches = [{ target: `${root}/src/cart.test.ts`, at: 10, sessionId: 's1', kind: 'edit' as const, cwd: root }];
  const suite = { dir: '/home/me/.petal/repos/-work-shop', home: '/home/me' };

  it('locks a repo test a session edited, by its repo path, beside suite-folder tests', () => {
    const suiteTouch = { target: `${suite.dir}/tests/src/old.test.ts`, at: 11, sessionId: 's1', kind: 'edit' as const, cwd: root };
    expect(lockedFiles({ root, criteria: null, touches: [...touches, suiteTouch], suite })).toEqual(['src/cart.test.ts', '~suite/tests/src/old.test.ts']);
  });

  it('puts back a repo test a session skipped', () => {
    const before = "it('totals', () => { expect(total()).toBe(3); });\n";
    const why = weakens(before, before.replace("it('totals'", "it.skip('totals'"), 'src/cart.test.ts');
    expect(integrityStep('src/cart.test.ts', { hash: 'new', weakened: why }, 'old', 's1', {})).toEqual({ kind: 'restore', path: 'src/cart.test.ts', by: 'main', why: 'skipped' });
  });

  it('calls a run with fewer repo tests Inconclusive, never green', () => {
    const tc = (name: string): TestCase => ({ name, file: 'src/cart.test.ts', status: 'passed', durationMs: 1 });
    const stage = (tests: TestCase[]): StageResult => ({ stageId: 'unit', name: 'Unit', command: 'npx vitest run', status: 'passed', exitCode: 0, durationMs: 1, counts: { passed: tests.length, failed: 0, skipped: 0 }, tests, output: '', runner: 'vitest' });
    const run = (id: string, at: number, tests: TestCase[]): SuiteRun => ({ id, by: 'you', trigger: 'click', startedAt: at, finishedAt: at + 1, state: 'passed', totals: { passed: tests.length, failed: 0, skipped: 0 }, stages: [stage(tests)] });
    const last = run('a', 1, [tc('adds'), tc('removes')]);
    expect(judgeShrink(run('b', 2, [tc('adds')]), [last]).state).toBe('inconclusive');
  });
});

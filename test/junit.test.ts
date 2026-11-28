// The JUnit writer: escaping, a round trip through Petal's own JUnit reader, Petal JSON, and pruning. Well-formedness: test/renderer/junit-xml.test.ts.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempDirs, tempDir } from './helpers';
import { escapeAttr, escapeText, runToJUnit, runToJson, writeJUnit } from '../src/shared/junit';
import { parseJUnit } from '../src/main/testing-parse';
import { pruneResults } from '../src/main/testing-results';
import type { StageResult, SuiteRun, TestCase } from '../src/shared/testing';

afterEach(removeTempDirs);

const test = (name: string, status: TestCase['status'], extra: Partial<TestCase> = {}): TestCase => ({ name, file: 'src/cart.test.ts', status, durationMs: 12, ...extra });
const stage = (name: string, tests: TestCase[], extra: Partial<StageResult> = {}): StageResult => ({
  stageId: name.toLowerCase(), name, command: `npx vitest run --project ${name}`, status: 'failed', exitCode: 1, durationMs: 1500,
  counts: { passed: 0, failed: 0, skipped: 0 }, tests, output: '', runner: 'vitest', ...extra,
});
const RUN: SuiteRun = {
  id: 'run-abc', by: 'you', trigger: 'click', startedAt: 1_700_000_000_000, finishedAt: 1_700_000_005_000, state: 'failed', totals: { passed: 2, failed: 2, skipped: 1, flaky: 1 },
  commit: { sha: 'abc1234', dirty: false },
  stages: [
    stage('Unit', [
      test('cart > adds <items> & "totals"', 'passed', { line: 4 }),
      test('cart > rejects a negative qty', 'failed', { failure: 'Expected 0\nReceived -5 \u0007bell', expected: '- Expected 0\n+ Received -5', line: 9 }),
      test('cart > rounds', 'skipped'),
      test('cart > retries the API', 'flaky'),
      test('cart > old flake', 'failed', { failure: 'timeout' }),
    ], { quarantined: 1 }),
    stage('Typecheck', [], { status: 'passed', exitCode: 0 }),
    stage('Lint', [], { status: 'inconclusive', exitCode: 0, inconclusive: '3 fewer tests than the last run' }),
  ],
};

describe('junit writer', () => {
  it('escapes text and attributes, dropping characters XML cannot hold', () => {
    expect(escapeText('a < b && c > d')).toBe('a &lt; b &amp;&amp; c &gt; d');
    expect(escapeAttr(`say "hi" & 'bye'\nnext`)).toBe('say &quot;hi&quot; &amp; &apos;bye&apos;&#10;next');
    expect(escapeText('bell\u0007 nul\u0000 ok\uD800')).toBe('bell nul ok');
  });

  it('round-trips through Petal’s own JUnit reader', () => {
    const parsed = parseJUnit(runToJUnit(RUN), 'vitest');
    const unit = parsed.tests.filter((t) => t.file === 'src/cart.test.ts');
    expect(unit.map((t) => [t.name, t.status])).toEqual([
      ['cart > adds <items> & "totals"', 'passed'],
      ['cart > rejects a negative qty', 'failed'],
      ['cart > rounds', 'skipped'],
      ['cart > retries the API', 'passed'], // JUnit has no flaky; its property says so
      ['cart > old flake', 'failed'],
    ]);
    expect(unit[0].line).toBe(4);
    expect(unit[1].failure).toContain('Received -5');
    expect(unit[1].expected).toContain('- Expected 0');
    expect(parsed.tests.map((t) => t.name)).toContain('Typecheck');
    expect(parsed.counts).toEqual({ passed: 3, failed: 2, skipped: 2 });
    expect(parsed.durationMs).toBe(4500);
  });

  it('writes an empty report that still parses', () => {
    expect(parseJUnit(writeJUnit('nothing', []), null).tests).toEqual([]);
  });

  it('writes Petal JSON that reads back as the run', () => {
    expect(JSON.parse(runToJson(RUN))).toEqual({ format: 'petal-run', version: 1, run: RUN });
  });

  it('keeps the newest results files only', () => {
    const dir = tempDir();
    for (let i = 0; i < 55; i += 1) {
      const file = path.join(dir, `run-${String(i).padStart(2, '0')}.junit.xml`);
      fs.writeFileSync(file, '<testsuites/>');
      fs.utimesSync(file, 1_000 + i, 1_000 + i);
    }
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'kept');
    pruneResults(dir, 50);
    const left = fs.readdirSync(dir).sort();
    expect(left).toHaveLength(51);
    expect(left).toContain('notes.txt');
    expect(left).not.toContain('run-04.junit.xml');
    expect(left).toContain('run-05.junit.xml');
  });
});

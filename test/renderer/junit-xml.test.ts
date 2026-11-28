// @vitest-environment jsdom
// The JUnit writer's output read by a real XML parser: well-formed, escaped, with Petal's properties where tools find them.
import { describe, expect, it } from 'vitest';
import { runToJUnit, writeJUnit } from '../../src/shared/junit';
import type { StageResult, SuiteRun, TestCase } from '../../src/shared/testing';

const test = (name: string, status: TestCase['status'], extra: Partial<TestCase> = {}): TestCase => ({ name, file: 'src/cart.test.ts', status, durationMs: 12, ...extra });
const stage = (name: string, tests: TestCase[], extra: Partial<StageResult> = {}): StageResult => ({
  stageId: name.toLowerCase(), name, command: `npx vitest run --project ${name}`, status: 'failed', exitCode: 1, durationMs: 1500,
  counts: { passed: 0, failed: 0, skipped: 0 }, tests, output: '', runner: 'vitest', ...extra,
});
const RUN: SuiteRun = {
  id: 'run-abc', by: 'you', trigger: 'click', startedAt: 1, finishedAt: 2, state: 'failed', totals: { passed: 2, failed: 2, skipped: 1, flaky: 1 },
  commit: { sha: 'abc1234', dirty: false },
  stages: [
    stage('Unit', [
      test('cart > adds <items> & "totals"', 'passed', { line: 4 }),
      test('cart > rejects a negative qty', 'failed', { failure: 'Expected 0\nReceived -5 \u0007bell', line: 9 }),
      test('cart > rounds', 'skipped'),
      test('cart > retries the API', 'flaky'),
      test('cart > old flake', 'failed', { failure: 'timeout' }),
    ], { quarantined: 1 }),
    stage('Typecheck', [], { status: 'passed', exitCode: 0 }),
    stage('Lint', [], { status: 'inconclusive', exitCode: 0, inconclusive: '3 fewer tests than the last run' }),
  ],
};

const parse = (xml: string): Document => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  return doc;
};
const props = (el: Element) => Object.fromEntries(Array.from(el.querySelectorAll(':scope > properties > property')).map((p) => [p.getAttribute('name'), p.getAttribute('value')]));

describe('junit xml', () => {
  it('is well-formed with Petal properties for flaky, quarantined, inconclusive and commit', () => {
    const doc = parse(runToJUnit(RUN, (t) => t.name === 'cart > old flake'));
    const root = doc.documentElement;
    expect(root.tagName).toBe('testsuites');
    expect([root.getAttribute('tests'), root.getAttribute('failures'), root.getAttribute('skipped')]).toEqual(['7', '2', '2']);
    const suites = Array.from(doc.getElementsByTagName('testsuite'));
    expect(suites.map((s) => s.getAttribute('name'))).toEqual(['Unit', 'Typecheck', 'Lint']);
    expect(props(suites[0])).toMatchObject({ 'petal.run': 'run-abc', 'petal.commit': 'abc1234', 'petal.dirty': 'false', 'petal.stage.quarantined': '1' });
    expect(props(suites[2])).toMatchObject({ 'petal.stage.inconclusive': '3 fewer tests than the last run' });
    const cases = Array.from(suites[0].getElementsByTagName('testcase'));
    expect(cases[0].getAttribute('name')).toBe('cart > adds <items> & "totals"');
    expect(cases[1].getElementsByTagName('failure')[0].getAttribute('message')).toBe('Expected 0');
    expect(cases[1].getElementsByTagName('failure')[0].textContent).toContain('Received -5 bell');
    expect(cases[2].getElementsByTagName('skipped')).toHaveLength(1);
    expect(props(cases[3])).toEqual({ flaky: 'true' });
    expect(props(cases[4])).toEqual({ quarantined: 'true' });
    expect(suites[2].getElementsByTagName('skipped')[0].getAttribute('message')).toBe('Inconclusive: 3 fewer tests than the last run');
  });

  it('keeps line breaks and quotes in attributes, and an empty report is still a document', () => {
    const doc = parse(writeJUnit('x', [{ name: 's', cases: [{ name: 'a "b"\nc', classname: 'k', outcome: 'failed', message: "it's\nbroken", details: ']]> <x/>' }] }]));
    const failure = doc.getElementsByTagName('failure')[0];
    expect(doc.getElementsByTagName('testcase')[0].getAttribute('name')).toBe('a "b"\nc');
    expect(failure.getAttribute('message')).toBe("it's\nbroken");
    expect(failure.textContent).toBe(']]> <x/>');
    expect(parse(writeJUnit('nothing', [])).documentElement.getAttribute('tests')).toBe('0');
  });
});

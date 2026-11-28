// Reporters and retries: Petal's JSON reporter joins the team's configured ones, a pass on retry counts as flaky in
// Jest, Vitest and pytest (rerunfailures), and every spec of a Cypress or Mocha run counts.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempDirs, tempDir } from './helpers';
import { parseJUnit, parseJestJson, parseMochaJson, parseText } from '../src/main/testing-parse';
import { configReporters, reporterNames, withReporter } from '../src/main/testing-runner';

afterEach(removeTempDirs);

describe('the team’s reporters stay', () => {
  it('reads reporter names from a config, options dropped', () => {
    expect(reporterNames('export default defineConfig({ test: { reporters: ["default", "junit"] } })', 'reporters')).toEqual(['default', 'junit']);
    expect(reporterNames("export default { test: { reporters: 'dot' } }", 'reporters')).toEqual(['dot']);
    expect(reporterNames("export default defineConfig({ reporter: [['html', { outputFolder: 'out', open: 'never' }], ['junit', { outputFile: 'r.xml' }]] })", 'reporter')).toEqual(['html', 'junit']);
    expect(reporterNames('export default { test: {} }', 'reporters')).toEqual([]);
  });

  it('adds Petal’s JSON reporter beside them instead of replacing them', () => {
    const root = tempDir('petal-rep-');
    fs.writeFileSync(path.join(root, 'vitest.config.ts'), 'export default { test: { reporters: ["dot", "junit"] } };\n');
    fs.writeFileSync(path.join(root, 'playwright.config.ts'), "export default { reporter: [['html', { open: 'never' }]] };\n");
    const reportersOf = (runner: string | null) => configReporters(root, runner);
    expect(withReporter('npx vitest run', {}, '/r/s1', '/r/s1.log', reportersOf).exec).toBe("npx vitest run --reporter=dot --reporter=junit --reporter=json --outputFile.json='/r/s1.json'");
    expect(withReporter('npx playwright test', {}, '/r/s1', '/r/s1.log', reportersOf).exec).toBe("PLAYWRIGHT_JSON_OUTPUT_NAME='/r/s1.json' npx playwright test --reporter=html,json");
    expect(withReporter('npx jest', {}, '/r/s1', '/r/s1.log', reportersOf).exec).toBe("npx jest --json --outputFile='/r/s1.json'"); // jest keeps its reporters with --json
    expect(withReporter('npx vitest run', {}, '/r/s1', '/r/s1.log', () => []).exec).toBe("npx vitest run --reporter=default --reporter=json --outputFile.json='/r/s1.json'");
    expect(configReporters(tempDir('petal-none-'), 'vitest')).toEqual([]);
  });
});

describe('a pass on retry is flaky', () => {
  const jest = (assertion: object) => JSON.stringify({ testResults: [{ name: '/r/a.test.ts', assertionResults: [{ ancestorTitles: [], title: 't', status: 'passed', failureMessages: [], ...assertion }] }] });
  it('Jest: more than one invocation, or retry reasons', () => {
    expect(parseJestJson(jest({ invocations: 2 }), '/r').tests[0]?.status).toBe('flaky');
    expect(parseJestJson(jest({ retryReasons: ['boom'] }), '/r').tests[0]?.status).toBe('flaky');
    expect(parseJestJson(jest({ invocations: 1 }), '/r').tests[0]?.status).toBe('passed');
  });
  it('Vitest: a passed test that kept an earlier attempt’s error', () => {
    const parsed = parseJestJson(jest({ failureMessages: ['AssertionError: expected 1 to be 2'] }), '/r', 'vitest');
    expect(parsed.tests[0]?.status).toBe('flaky');
    expect(parsed.counts).toEqual({ passed: 0, failed: 0, skipped: 0, flaky: 1 });
  });
  it('pytest-rerunfailures: the same testcase written once per attempt (real output of pytest 9 + rerunfailures 16.7)', () => {
    const xml = '<?xml version="1.0" encoding="utf-8"?><testsuites name="pytest tests"><testsuite name="pytest" errors="0" failures="0" skipped="0" tests="2" time="0.029"><testcase classname="test_flaky" name="test_flaky" time="0.001" /><testcase classname="test_flaky" name="test_flaky" time="0.001" /><testcase classname="test_flaky" name="test_ok" time="0.001" /></testsuite></testsuites>';
    const parsed = parseJUnit(xml, 'pytest');
    expect(parsed.tests.map((t) => [t.name, t.status])).toEqual([['test_flaky', 'flaky'], ['test_ok', 'passed']]);
    expect(parsed.counts).toEqual({ passed: 1, failed: 0, skipped: 0, flaky: 1 });
    const failedAgain = '<testsuite name="pytest"><testcase classname="m" name="t" /><testcase classname="m" name="t"><failure message="no">x</failure></testcase></testsuite>';
    expect(parseJUnit(failedAgain, 'pytest').tests.map((t) => t.status)).toEqual(['failed']); // failed on its last attempt
    expect(parseJUnit('<testsuite name="s"><testcase classname="A" name="b"><flakyFailure message="x"/></testcase></testsuite>', 'gradle').tests[0]?.status).toBe('flaky');
  });
});

describe('every spec of a Cypress or Mocha run counts', () => {
  it('sums each spec’s passing, failing and pending blocks', () => {
    const out = [
      '  Running:  login.cy.js', '  login', '    ✓ signs in', '    ✓ signs out', '', '  2 passing (1s)', '',
      '  Running:  cart.cy.js', '  cart', '    ✓ adds', '    1) pays', '', '  1 passing (2s)', '  1 failing', '  1 pending', '',
      '  1) cart', '       pays:', '     AssertionError: expected 1 to equal 2', '',
    ].join('\n');
    const parsed = parseText(out, 'cypress');
    expect(parsed.counts).toEqual({ passed: 3, failed: 1, skipped: 1 });
    expect(parsed.tests.map((t) => t.name)).toEqual(['cart > pays']);
  });
  it('reads Mocha’s JSON reporter, one report per spec', () => {
    const report = (file: string, pass: string[], fail: string[], retried: string[] = []) => JSON.stringify({
      stats: { passes: pass.length },
      tests: [...pass, ...fail].map((t) => ({ title: t, fullTitle: t, file, duration: 3, ...(retried.includes(t) ? { currentRetry: 1 } : {}) })),
      failures: fail.map((t) => ({ title: t, fullTitle: t, file, err: { message: 'boom' } })), pending: [],
    }, null, 2);
    const out = `${report('a.cy.js', ['a1', 'a2'], [])}\n${report('b.cy.js', ['b1'], ['b2'], ['b1'])}\n`;
    const parsed = parseMochaJson(out);
    expect(parsed?.counts).toEqual({ passed: 2, failed: 1, skipped: 0, flaky: 1 });
    expect(parseText(out, 'cypress').counts.failed).toBe(1);
  });
});

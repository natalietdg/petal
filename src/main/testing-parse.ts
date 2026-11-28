// Turns test runner output into tests and counts: machine reports first (Jest-style JSON, Playwright JSON,
// JUnit XML, go test -json), then the summary lines each runner prints, for runs Petal didn't add a reporter to.
import path from 'node:path';
import { countTests, emptyCounts, EXPECTED_CAP, OUTPUT_KEEP, trimOutput, type Counts, type TestCase, type TestStatus } from '../shared/testing';

export interface Parsed {
  runner: string | null;
  tests: TestCase[]; // may hold only the failing ones when the output names no others
  counts: Counts;
  durationMs: number | null;
}

const FAILURE_CAP = 2000;
const NONE: Parsed = { runner: null, tests: [], counts: emptyCounts(), durationMs: null };

// ANSI colours, cursor moves, and the ^D and backspaces script(1) leaves in its log.
// eslint-disable-next-line no-control-regex -- stripping terminal control codes is the point
export const stripAnsi = (text: string): string => text.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\x1b\][^\x07]*(\x07|\x1b\\)/g, '').replace(/[\x04\x08]/g, '').replace(/\r\n?/g, '\n');

// Inside the project: relative to it; anywhere else the path stays as the runner wrote it.
const relativeTo = (root: string | null, file: string): string => {
  if (!root || !path.isAbsolute(file)) return file;
  const relative = path.relative(root, file);
  return relative && !relative.startsWith('..') ? relative : file;
};
const failure = (text: string): string | undefined => (text.trim() ? trimOutput(stripAnsi(text), FAILURE_CAP) : undefined);
const ms = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

// The expected/received block of a failure, whole up to a cap: from its "Expected" line to the stack.
export function expectedBlock(text: string): string | undefined {
  const lines = stripAnsi(text).split('\n');
  const start = lines.findIndex((l) => /^\s*(?:[-+]\s*)?Expected\b|^\s*- Expected\b/.test(l));
  if (start < 0) return undefined;
  const end = lines.findIndex((l, i) => i > start && /^\s+at\s|^\s*\d+\s*\|/.test(l));
  const block = lines.slice(start, end < 0 ? undefined : end).join('\n').trimEnd();
  return block ? block.slice(0, EXPECTED_CAP) : undefined;
}

// The line in this test file a stack points at ("at /x/src/a.test.ts:13:25", "src/a.test.ts:11:25)", "tests/test_a.py:14: ").
export function lineIn(text: string, file: string): number | undefined {
  const base = path.basename(file);
  for (const m of stripAnsi(text).matchAll(/([^\s()'"]+?):(\d+)(?::\d+|: )/g)) {
    const at = m[1].replace(/^file:\/\//, '');
    if (at === file || at.endsWith(`/${file}`) || file.endsWith(`/${at}`) || path.basename(at) === base) return Number(m[2]);
  }
  return undefined;
}

// "tests/test_auth.py:14: AssertionError" in pytest's failure text: the file a class-named test lives in.
const sourceIn = (text: string): { source: string; line: number } | null => {
  const m = /^([\w./-]+\.\w+):(\d+): \w*(?:Error|Exception|Failed)/m.exec(stripAnsi(text));
  return m ? { source: m[1], line: Number(m[2]) } : null;
};

// ---- Jest and Vitest share the Jest JSON shape: testResults[].assertionResults[].
// invocations and retryReasons: Jest's retries. Vitest keeps each retry's error in failureMessages, even when it passes.
interface JestAssertion { ancestorTitles?: string[]; title?: string; fullName?: string; status?: string; duration?: number | null; failureMessages?: string[]; location?: { line?: number } | null; invocations?: number; retryReasons?: string[] }
interface JestFile { name?: string; testFilePath?: string; assertionResults?: JestAssertion[]; message?: string; status?: string; startTime?: number; endTime?: number }
interface JestReport { testResults?: JestFile[]; startTime?: number }

// A pass after a retry is flaky, not passed.
const jestStatus = (a: JestAssertion): TestStatus => {
  if (a.status === 'passed') return (a.invocations ?? 1) > 1 || a.retryReasons?.length || a.failureMessages?.length ? 'flaky' : 'passed';
  return a.status === 'failed' ? 'failed' : 'skipped';
};

export function parseJestJson(text: string, root: string | null, runner = 'jest'): Parsed {
  const report = JSON.parse(text) as JestReport;
  const tests: TestCase[] = [];
  let end = 0;
  for (const file of report.testResults ?? []) {
    const name = relativeTo(root, file.name ?? file.testFilePath ?? 'tests');
    end = Math.max(end, file.endTime ?? 0);
    const assertions = file.assertionResults ?? [];
    // A file that failed to load has no assertions, only a message.
    if (!assertions.length && file.status === 'failed') tests.push({ name: 'file failed to run', file: name, status: 'failed', durationMs: null, failure: failure(file.message ?? '') });
    for (const a of assertions) {
      const title = [...(a.ancestorTitles ?? []), a.title ?? ''].filter(Boolean).join(' > ') || a.fullName || 'test';
      const status = jestStatus(a);
      const raw = (a.failureMessages ?? []).join('\n');
      const line = status === 'failed' ? lineIn(raw, file.name ?? name) ?? a.location?.line : a.location?.line;
      const expected = status === 'failed' ? expectedBlock(raw) : undefined;
      tests.push({
        name: title, file: name, status, durationMs: ms(a.duration), ...(line ? { line } : {}),
        ...(status === 'failed' ? { failure: failure(raw), ...(expected ? { expected } : {}) } : {}),
      });
    }
  }
  const durationMs = report.startTime && end > report.startTime ? Math.round(end - report.startTime) : null;
  return { runner, tests, counts: countTests(tests), durationMs };
}

// ---- Playwright JSON: suites nest, specs hold tests per project, each with results per retry.
interface PwLocation { file?: string; line?: number }
interface PwResult { status?: string; duration?: number; error?: { message?: string; stack?: string; location?: PwLocation }; errors?: { message?: string; location?: PwLocation }[]; attachments?: { name?: string; path?: string }[] }
interface PwTest { projectName?: string; status?: string; results?: PwResult[] }
interface PwSpec { title?: string; file?: string; line?: number; tests?: PwTest[] }
interface PwSuite { title?: string; file?: string; specs?: PwSpec[]; suites?: PwSuite[] }
interface PwReport { suites?: PwSuite[]; stats?: { duration?: number } }

export function parsePlaywrightJson(text: string, root: string | null = null): Parsed {
  const report = JSON.parse(text) as PwReport;
  const tests: TestCase[] = [];
  const walk = (suite: PwSuite, titles: string[], file: string) => {
    const here = suite.file ?? file;
    const own = suite.title && suite.title !== here && suite.title !== path.basename(here) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const last = test.results?.at(-1);
        const status: TestStatus = test.status === 'skipped' ? 'skipped' : test.status === 'unexpected' ? 'failed' : test.status === 'flaky' ? 'flaky' : 'passed';
        const project = test.projectName ? `[${test.projectName}] ` : '';
        const message = last?.error?.message ?? last?.errors?.map((e) => e.message ?? '').join('\n') ?? '';
        const where = last?.error?.location ?? last?.errors?.find((e) => e.location)?.location;
        const line = status === 'failed' ? where?.line ?? spec.line : spec.line;
        const attachments = (test.results ?? []).flatMap((r) => r.attachments ?? []).filter((a): a is { name: string; path: string } => typeof a.path === 'string' && typeof a.name === 'string').map((a) => ({ name: a.name, path: relativeTo(root, a.path) }));
        const expected = status === 'failed' ? expectedBlock(message) : undefined;
        tests.push({
          name: `${project}${[...own, spec.title ?? 'test'].join(' > ')}`, file: spec.file ?? here, status, durationMs: ms(last?.duration), ...(line ? { line } : {}),
          ...(status === 'failed' ? { failure: failure(message), ...(expected ? { expected } : {}) } : {}), ...(attachments.length ? { attachments } : {}),
        });
      }
    }
    for (const child of suite.suites ?? []) walk(child, own, here);
  };
  for (const suite of report.suites ?? []) walk(suite, [], suite.file ?? suite.title ?? 'tests');
  return { runner: 'playwright', tests, counts: countTests(tests), durationMs: ms(report.stats?.duration) };
}

// ---- JUnit XML (pytest --junitxml, maestro --format junit, and most CI tools). A small reader, no XML library.
const decode = (text: string): string => text
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

const attrs = (tag: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) out[m[1]] = decode(m[3] ?? m[4] ?? '');
  return out;
};

// A testcase listed twice in one suite is one test run again (pytest-rerunfailures writes each attempt); it is flaky
// when its last attempt passed. Surefire's <flakyFailure>/<flakyError> mark a pass on retry too.
export function parseJUnit(xml: string, runner: string | null): Parsed {
  const tests: TestCase[] = [];
  const seen = new Map<string, number>(); // group + name -> index in tests
  let durationMs = 0;
  for (const suite of xml.matchAll(/<testsuite\b([^>]*?)(\/>|>([\s\S]*?)<\/testsuite>)/g)) {
    const suiteAttrs = attrs(suite[1]);
    durationMs += Math.round(Number(suiteAttrs.time ?? 0) * 1000) || 0;
    for (const c of (suite[3] ?? '').matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      const a = attrs(c[1]);
      const body = c[3] ?? '';
      const bad = /<(failure|error)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/.exec(body);
      const skipped = /<skipped\b/.test(body);
      const retried = /<(?:flakyFailure|flakyError|rerunFailure|rerunError)\b/.test(body);
      const status: TestStatus = bad ? 'failed' : skipped ? 'skipped' : retried ? 'flaky' : 'passed';
      const message = bad ? [attrs(bad[2]).message ?? '', decode(bad[4] ?? '')].filter(Boolean).join('\n') : '';
      const group = a.file || a.classname || suiteAttrs.name || 'tests';
      const found = bad ? sourceIn(message) : null; // pytest names a class; its failure names the file
      const line = Number(a.line) || found?.line;
      const expected = bad ? expectedBlock(message) : undefined;
      const test: TestCase = {
        name: a.name || 'test', file: group, status, durationMs: a.time ? Math.round(Number(a.time) * 1000) : null, ...(line ? { line } : {}),
        ...(!a.file && found ? { source: found.source } : {}), ...(bad ? { failure: failure(message), ...(expected ? { expected } : {}) } : {}),
      };
      const key = `${suiteAttrs.name ?? ''}\u0000${group}\u0000${test.name}`;
      const earlier = seen.get(key);
      if (earlier === undefined) { seen.set(key, tests.length); tests.push(test); continue; }
      tests[earlier] = status === 'passed' || status === 'flaky' ? { ...test, status: 'flaky' } : test;
    }
  }
  return { runner, tests, counts: countTests(tests), durationMs: durationMs || null };
}

// ---- go test -json: one event per line; a test's output lines are its failure text.
interface GoEvent { Action?: string; Package?: string; Test?: string; Elapsed?: number; Output?: string }

export function parseGoJson(text: string): Parsed {
  const tests = new Map<string, TestCase & { out: string[] }>();
  let durationMs = 0;
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let event: GoEvent;
    try { event = JSON.parse(line) as GoEvent; } catch { continue; }
    if (!event.Test) {
      if ((event.Action === 'pass' || event.Action === 'fail') && typeof event.Elapsed === 'number') durationMs += event.Elapsed * 1000;
      continue;
    }
    const key = `${event.Package}\n${event.Test}`;
    const test = tests.get(key) ?? { name: event.Test, file: event.Package ?? 'go', status: 'passed' as TestStatus, durationMs: null, out: [] };
    tests.set(key, test);
    if (event.Action === 'output' && event.Output) test.out.push(event.Output);
    if (event.Action === 'pass' || event.Action === 'fail' || event.Action === 'skip') {
      test.status = event.Action === 'pass' ? 'passed' : event.Action === 'fail' ? 'failed' : 'skipped';
      test.durationMs = typeof event.Elapsed === 'number' ? Math.round(event.Elapsed * 1000) : null;
    }
  }
  const list = [...tests.values()].map(({ out, ...test }) => (test.status === 'failed' ? { ...test, failure: failure(out.filter((l) => !/^(=== RUN|--- FAIL)/.test(l.trim())).join('')) } : test));
  // A parent test fails with its failing subtest; only the subtest row carries the reason.
  const leaves = list.filter((t) => !(t.status === 'failed' && list.some((o) => o !== t && o.file === t.file && o.name.startsWith(`${t.name}/`))));
  return { runner: 'go', tests: leaves, counts: countTests(leaves), durationMs: Math.round(durationMs) || null };
}

// ---- Summary lines, for output with no machine report (Claude's runs, or a runner without one).
const num = (re: RegExp, text: string): number => Number(re.exec(text)?.[1] ?? 0);
const lastMatch = (re: RegExp, text: string): RegExpExecArray | null => {
  let found: RegExpExecArray | null = null;
  for (const m of text.matchAll(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`))) found = m as RegExpExecArray;
  return found;
};
const seconds = (text: string | undefined): number | null => {
  if (!text) return null;
  const m = /([\d.]+)\s*(ms|s|m)\b/.exec(text);
  if (!m) return null;
  const value = Number(m[1]);
  return Math.round(m[2] === 'ms' ? value : m[2] === 'm' ? value * 60000 : value * 1000);
};

const failingRows = (names: { name: string; file: string }[], output: string): TestCase[] =>
  names.map(({ name, file }) => ({ name, file, status: 'failed' as TestStatus, durationMs: null, failure: failureFor(name, output) }));

// The lines after a failing test's header, up to the next blank-line-separated header; good enough for a fix prompt.
function failureFor(name: string, output: string): string | undefined {
  const last = name.split(/ > | › |::/).at(-1) ?? name;
  const at = output.lastIndexOf(last);
  if (at < 0) return undefined;
  return failure(output.slice(at, at + FAILURE_CAP));
}

function vitestText(out: string): Parsed | null {
  const line = lastMatch(/^\s*Tests\s+(.+)$/m, out);
  if (!line || !/\b(passed|failed)\b/.test(line[1])) return null;
  const counts = { passed: num(/(\d+) passed/, line[1]), failed: num(/(\d+) failed/, line[1]), skipped: num(/(\d+) skipped/, line[1]) + num(/(\d+) todo/, line[1]) };
  const names: { name: string; file: string }[] = [];
  for (const m of out.matchAll(/^\s*FAIL\s+(\S+)\s+>\s+(.+?)\s*$/gm)) if (!names.some((n) => n.file === m[1] && n.name === m[2])) names.push({ file: m[1], name: m[2] });
  return { runner: 'vitest', tests: failingRows(names, out), counts, durationMs: seconds(/^\s*Duration\s+(\S+)/m.exec(out)?.[1]) };
}

function jestText(out: string): Parsed | null {
  const line = lastMatch(/^Tests:\s+(.+)$/m, out);
  if (!line) return null;
  const counts = { passed: num(/(\d+) passed/, line[1]), failed: num(/(\d+) failed/, line[1]), skipped: num(/(\d+) skipped/, line[1]) + num(/(\d+) todo/, line[1]) };
  const names: { name: string; file: string }[] = [];
  let file = 'tests';
  for (const l of out.split('\n')) {
    const fail = /^\s*FAIL\s+(\S+)/.exec(l);
    if (fail) file = fail[1];
    const bullet = /^\s*●\s+(.+?)\s*$/.exec(l);
    if (bullet && !/Console$|Test suite failed to run/.test(bullet[1])) names.push({ file, name: bullet[1].replace(/ › /g, ' > ') });
  }
  return { runner: 'jest', tests: failingRows(names, out), counts, durationMs: seconds(/^Time:\s+(.+)$/m.exec(out)?.[1]) };
}

function pytestText(out: string): Parsed | null {
  const line = lastMatch(/^=+ (.*\b(passed|failed|error|errors|skipped|no tests ran)\b.*?) =+$/m, out);
  if (!line) return null;
  const counts = { passed: num(/(\d+) passed/, line[1]), failed: num(/(\d+) failed/, line[1]) + num(/(\d+) errors?/, line[1]), skipped: num(/(\d+) skipped/, line[1]) + num(/(\d+) xfailed/, line[1]) };
  const names: { name: string; file: string }[] = [];
  for (const m of out.matchAll(/^(?:FAILED|ERROR) (\S+?)::(\S+?)(?: - .*)?$/gm)) names.push({ file: m[1], name: m[2].replace(/::/g, ' > ') });
  return { runner: 'pytest', tests: failingRows(names, out), counts, durationMs: seconds(/ in ([\d.]+s)/.exec(line[1])?.[1]) };
}

function goText(out: string): Parsed | null {
  if (!/^(--- (PASS|FAIL|SKIP)|ok\s+\S+|FAIL\s+\S+)/m.test(out)) return null;
  const tests: TestCase[] = [];
  let pending: TestCase[] = [];
  for (const l of out.split('\n')) {
    const t = /^\s*--- (PASS|FAIL|SKIP): (\S+) \(([\d.]+)s\)/.exec(l);
    if (t) pending.push({ name: t[2], file: 'go', status: t[1] === 'PASS' ? 'passed' : t[1] === 'FAIL' ? 'failed' : 'skipped', durationMs: Math.round(Number(t[3]) * 1000) });
    const pkg = /^(?:ok|FAIL)\s+(\S+)\s/.exec(l);
    if (pkg) { tests.push(...pending.map((p) => ({ ...p, file: pkg[1] }))); pending = []; }
  }
  tests.push(...pending);
  const leaves = tests.filter((t) => !(t.status === 'failed' && tests.some((o) => o !== t && o.name.startsWith(`${t.name}/`))));
  for (const t of leaves) if (t.status === 'failed') t.failure = failureFor(t.name, out);
  return { runner: 'go', tests: leaves, counts: countTests(leaves), durationMs: null };
}

function cargoText(out: string): Parsed | null {
  const results = [...out.matchAll(/^test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/gm)];
  if (!results.length) return null;
  const counts = results.reduce((c, m) => ({ passed: c.passed + Number(m[1]), failed: c.failed + Number(m[2]), skipped: c.skipped + Number(m[3]) }), emptyCounts());
  const names = [...out.matchAll(/^test (\S+) \.\.\. FAILED$/gm)].map((m) => ({ name: m[1], file: m[1].split('::').slice(0, -1).join('::') || 'crate' }));
  return { runner: 'cargo', tests: failingRows(names, out), counts, durationMs: null };
}

const sumAll = (re: RegExp, text: string): number => [...text.matchAll(re)].reduce((n, m) => n + Number(m[1]), 0);

// Mocha's "N passing / N failing / N pending" blocks. Cypress prints one block per spec, so every block is summed.
function mochaText(out: string): Parsed | null {
  if (!/^\s+\d+ (passing|failing)\b/m.test(out)) return null;
  const counts = { passed: sumAll(/^\s+(\d+) passing\b/gm, out), failed: sumAll(/^\s+(\d+) failing\b/gm, out), skipped: sumAll(/^\s+(\d+) pending\b/gm, out) };
  const names: { name: string; file: string }[] = [];
  // Each failure list after "N failing": "  1) Suite\n       test name:".
  for (const block of out.split(/^(?=\s+\d+ failing\b)/m).slice(1)) {
    for (const m of block.matchAll(/^\s+\d+\) (.+)\n((?:\s{5,}.+\n)*?)\s{5,}(.+):\s*$/gm)) {
      const titles = [m[1], ...m[2].split('\n').map((l) => l.trim()).filter(Boolean), m[3]];
      if (!names.some((n) => n.name === titles.join(' > '))) names.push({ file: titles[0], name: titles.join(' > ') });
    }
  }
  return { runner: 'mocha', tests: failingRows(names, out), counts, durationMs: seconds(/^\s+\d+ passing \((.+)\)/m.exec(out)?.[1]) };
}

// ---- Mocha's JSON reporter (mocha --reporter json, cypress run --reporter json): one report per spec, all counted.
interface MochaTest { title?: string; fullTitle?: string; file?: string; duration?: number; err?: { message?: string; stack?: string }; currentRetry?: number }
interface MochaReport { stats?: { passes?: number }; tests?: MochaTest[]; failures?: MochaTest[]; pending?: MochaTest[] }

// Each balanced {...} that starts at a line holding `{` followed by "stats": the reports in a log.
function mochaReports(out: string): MochaReport[] {
  const reports: MochaReport[] = [];
  for (const m of out.matchAll(/^\{\s*\n\s*"stats"\s*:/gm)) {
    let depth = 0;
    for (let i = m.index ?? 0; i < out.length; i += 1) {
      if (out[i] === '{') depth += 1;
      else if (out[i] === '}' && --depth === 0) {
        try { reports.push(JSON.parse(out.slice(m.index, i + 1)) as MochaReport); } catch { /* a cut-off report */ }
        break;
      }
    }
  }
  return reports;
}

export function parseMochaJson(out: string): Parsed | null {
  const reports = mochaReports(out);
  if (!reports.length) return null;
  const tests: TestCase[] = reports.flatMap((r) => {
    const failed = new Set((r.failures ?? []).map((t) => t.fullTitle));
    const pending = new Set((r.pending ?? []).map((t) => t.fullTitle));
    return (r.tests ?? []).map((t) => {
      const status: TestStatus = failed.has(t.fullTitle) ? 'failed' : pending.has(t.fullTitle) ? 'skipped' : (t.currentRetry ?? 0) > 0 ? 'flaky' : 'passed';
      return { name: t.fullTitle ?? t.title ?? 'test', file: t.file ?? 'specs', status, durationMs: ms(t.duration), ...(status === 'failed' ? { failure: failure(t.err?.stack ?? t.err?.message ?? '') } : {}) };
    });
  });
  return { runner: 'mocha', tests, counts: countTests(tests), durationMs: null };
}

function playwrightText(out: string): Parsed | null {
  if (!/^\s+\d+ (passed|failed|flaky)\b/m.test(out) || !/Running \d+ tests? using/.test(out)) return null;
  const flaky = num(/^\s+(\d+) flaky/m, out);
  const counts: Counts = { passed: num(/^\s+(\d+) passed/m, out), failed: num(/^\s+(\d+) failed/m, out), skipped: num(/^\s+(\d+) skipped/m, out), ...(flaky ? { flaky } : {}) };
  const names: { name: string; file: string }[] = [];
  for (const m of out.matchAll(/^\s+\d+\) (?:\[([^\]]+)\] › )?(\S+?):\d+:\d+ › (.+?)\s*─*\s*$/gm)) {
    const name = `${m[1] ? `[${m[1]}] ` : ''}${m[3].replace(/ › /g, ' > ')}`;
    if (!names.some((n) => n.name === name && n.file === m[2])) names.push({ file: m[2], name });
  }
  return { runner: 'playwright', tests: failingRows(names, out), counts, durationMs: seconds(/^\s+\d+ passed \((.+)\)/m.exec(out)?.[1]) };
}

// Maestro durations: "966ms", "19s", "1m 13s".
const MAESTRO_DURATION = String.raw`(?:\d+(?:\.\d+)?(?:ms|h|m|s)\s*)+`;
const UNIT_MS: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000 };
const maestroMs = (text: string): number =>
  [...text.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)].reduce((sum, [, n, unit]) => sum + Number(n) * UNIT_MS[unit], 0);

// A folder run: "[Passed] login (3s)" per flow, then "2/2 Flows Passed in 59s" or "1/3 Flow Failed".
function maestroFolder(out: string): Parsed | null {
  const flows = [...out.matchAll(new RegExp(String.raw`^\s*\[(Passed|Failed|Skipped)\]\s+(.+?)\s+\((${MAESTRO_DURATION})\)(?:\s+\((.+)\))?\s*$`, 'gm'))];
  const summary = new RegExp(String.raw`(\d+)\/(\d+) Flows? (Passed|Failed)(?: in (${MAESTRO_DURATION}))?`).exec(out);
  if (!flows.length && !summary) return null;
  const tests: TestCase[] = flows.map((m) => ({
    name: m[2], file: 'Maestro flows', status: m[1] === 'Passed' ? 'passed' : m[1] === 'Failed' ? 'failed' : 'skipped', durationMs: maestroMs(m[3]),
    ...(m[1] === 'Failed' ? { failure: failure(m[4] ?? '') } : {}),
  }));
  const [shown, total] = [Number(summary?.[1] ?? 0), Number(summary?.[2] ?? 0)];
  const failed = summary?.[3] === 'Failed' ? shown : total - shown;
  const counts = tests.length ? countTests(tests) : { passed: total - failed, failed, skipped: 0 };
  return { runner: 'maestro', tests, counts, durationMs: summary?.[4] ? maestroMs(summary[4]) : null };
}

// A single flow: " > Flow login" (" > Flow: login" on a terminal), its steps, then the error if one failed.
// Piped steps end "... COMPLETED" or "... FAILED"; a terminal redraws frames with ✅ ❌ ⏳ marks.
function maestroSingle(out: string): Parsed | null {
  const header = lastMatch(/^[\s║]*> Flow:? (.+?)\s*$/m, out);
  if (!header) return null;
  const rest = out.slice((header.index ?? 0) + header[0].length);
  const failed = /\.\.\. FAILED\s*$|❌/m.test(rest);
  const unfinished = /\.\.\.\s*$|⏳|🔲/m.test(rest);
  if (!failed && unfinished) return null;
  const lines = rest.split('\n');
  const lastStep = lines.findLastIndex((l) => /^\s*║|\.\.\. [A-Z]+\s*$/.test(l));
  const message = lines.slice(lastStep + 1).join('\n').split('==== Debug output')[0];
  const test: TestCase = { name: header[1], file: 'Maestro flows', status: failed ? 'failed' : 'passed', durationMs: null, ...(failed ? { failure: failure(message) } : {}) };
  return { runner: 'maestro', tests: [test], counts: countTests([test]), durationMs: null };
}

const maestroText = (out: string): Parsed | null => maestroFolder(out) ?? maestroSingle(out);

const TEXT_PARSERS: [string, (out: string) => Parsed | null][] = [
  ['vitest', vitestText], ['jest', jestText], ['playwright', playwrightText], ['pytest', pytestText],
  ['go', goText], ['cargo', cargoText], ['mocha', parseMochaJson], ['mocha', mochaText], ['maestro', maestroText],
];

// The runner's own parser first when the command names it, then whichever recognises the output.
export function parseText(raw: string, runner: string | null = null): Parsed {
  const out = stripAnsi(raw);
  if (runner === 'go' && /^\{"Time"/m.test(out)) return parseGoJson(out);
  const own = runner === 'cypress' ? 'mocha' : runner; // Cypress prints Mocha's output
  const ordered = [...TEXT_PARSERS.filter(([id]) => id === own), ...TEXT_PARSERS.filter(([id]) => id !== own)];
  for (const [, parse] of ordered) {
    const parsed = parse(out);
    if (parsed && (parsed.counts.passed || parsed.counts.failed || parsed.counts.skipped || parsed.counts.flaky || parsed.tests.length)) return parsed;
  }
  return { ...NONE, runner };
}

// A report file Petal asked the runner for, read by its kind.
export type ReportKind = 'jest-json' | 'vitest-json' | 'playwright-json' | 'junit' | 'go-json';

export function parseReport(kind: ReportKind, text: string, root: string | null, runner: string | null): Parsed {
  if (kind === 'jest-json' || kind === 'vitest-json') return parseJestJson(text, root, kind === 'vitest-json' ? 'vitest' : 'jest');
  if (kind === 'playwright-json') return parsePlaywrightJson(text, root);
  if (kind === 'go-json') return parseGoJson(text);
  return parseJUnit(text, runner);
}

export const keepOutput = (raw: string): string => trimOutput(stripAnsi(raw), OUTPUT_KEEP);

// Paths inside the project shown relative to it, in failure text too ("at /Users/x/acme/src/a.ts:3" -> "at src/a.ts:3").
export function shortenPaths(parsed: Parsed, root: string): Parsed {
  const short = (text: string) => text.split(`file://${root}/`).join('').split(`${root}/`).join('');
  return { ...parsed, tests: parsed.tests.map((t) => (t.failure ? { ...t, failure: short(t.failure) } : t)) };
}
export const shortenText = (text: string, root: string): string => text.split(`file://${root}/`).join('').split(`${root}/`).join('');

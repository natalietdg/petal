// JUnit XML for a Petal run and for the CI test guard: one writer, escaped and well-formed. Pure, type-only imports,
// so scripts/petal-test-guard.mjs loads it with Node's type stripping.
import type { StageResult, SuiteRun, TestCase } from './testing';

export interface JUnitCase {
  name: string;
  classname: string;
  file?: string;
  line?: number;
  seconds?: number | null;
  outcome: 'passed' | 'failed' | 'skipped';
  message?: string;
  details?: string;
  properties?: Record<string, string>;
}
export interface JUnitSuite { name: string; seconds?: number | null; properties?: Record<string, string>; cases: JUnitCase[] }

// XML 1.0 keeps tab, LF, CR and everything from U+0020 except lone surrogates, U+FFFE and U+FFFF.
const NOT_XML = /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu;

export const escapeText = (text: string): string =>
  text.replace(NOT_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Attribute values also escape quotes, and keep their line breaks as character references.
export const escapeAttr = (text: string): string =>
  escapeText(text).replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');

const attrs = (pairs: Record<string, string | number | null | undefined>): string =>
  Object.entries(pairs).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => ` ${k}="${escapeAttr(String(v))}"`).join('');

const secs = (s: number | null | undefined): string | undefined => (typeof s === 'number' && Number.isFinite(s) ? s.toFixed(3) : undefined);

function propertiesXml(props: Record<string, string> | undefined, indent: string): string[] {
  const entries = Object.entries(props ?? {});
  if (!entries.length) return [];
  return [`${indent}<properties>`, ...entries.map(([name, value]) => `${indent}  <property${attrs({ name, value })}/>`), `${indent}</properties>`];
}

function caseXml(c: JUnitCase): string[] {
  const open = `    <testcase${attrs({ name: c.name, classname: c.classname, file: c.file, line: c.line, time: secs(c.seconds) })}`;
  const inner = [...propertiesXml(c.properties, '      ')];
  if (c.outcome === 'skipped') inner.push(`      <skipped${attrs({ message: c.message })}/>`);
  if (c.outcome === 'failed') inner.push(`      <failure${attrs({ message: c.message ?? 'failed', type: 'failure' })}>${escapeText(c.details ?? '')}</failure>`);
  return inner.length ? [`${open}>`, ...inner, '    </testcase>'] : [`${open}/>`];
}

const tally = (cases: readonly JUnitCase[]) => ({
  tests: cases.length,
  failures: cases.filter((c) => c.outcome === 'failed').length,
  skipped: cases.filter((c) => c.outcome === 'skipped').length,
});

export function writeJUnit(name: string, suites: readonly JUnitSuite[]): string {
  const all = tally(suites.flatMap((s) => s.cases));
  const total = suites.reduce((sum, s) => sum + (s.seconds ?? 0), 0);
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuites${attrs({ name, ...all, errors: 0, time: secs(total) })}>`];
  for (const suite of suites) {
    lines.push(`  <testsuite${attrs({ name: suite.name, ...tally(suite.cases), errors: 0, time: secs(suite.seconds) })}>`);
    lines.push(...propertiesXml(suite.properties, '    '), ...suite.cases.flatMap(caseXml), '  </testsuite>');
  }
  lines.push('</testsuites>');
  return `${lines.join('\n')}\n`;
}

// ---- A Petal run: one testsuite per stage, its tests as testcases; flaky passes and quarantined failures are kept as
// they ran and say so in properties. A stage with no parsed tests is one testcase standing for the whole stage.
const seconds = (ms: number | null | undefined): number | null => (typeof ms === 'number' ? ms / 1000 : null);

function testCase(test: TestCase, stage: StageResult, quarantined: (t: TestCase) => boolean): JUnitCase {
  const properties: Record<string, string> = {};
  if (test.status === 'flaky') properties.flaky = 'true';
  if (test.status === 'failed' && quarantined(test)) properties.quarantined = 'true';
  if (test.source) properties.source = test.source;
  return {
    name: test.name, classname: test.file || stage.name, file: test.file, line: test.line, seconds: seconds(test.durationMs),
    outcome: test.status === 'failed' ? 'failed' : test.status === 'skipped' ? 'skipped' : 'passed',
    ...(test.status === 'failed' ? { message: test.failure?.split('\n')[0] ?? 'failed', details: test.expected ? `${test.failure ?? ''}\n\n${test.expected}` : test.failure ?? '' } : {}),
    ...(Object.keys(properties).length ? { properties } : {}),
  };
}

function wholeStage(stage: StageResult): JUnitCase {
  const base = { name: stage.name, classname: 'stage', seconds: seconds(stage.durationMs) };
  if (stage.status === 'failed') return { ...base, outcome: 'failed', message: `exit ${stage.exitCode ?? '?'}`, details: stage.output };
  if (stage.status === 'passed') return { ...base, outcome: 'passed' };
  return { ...base, outcome: 'skipped', message: stage.inconclusive ? `Inconclusive: ${stage.inconclusive}` : stage.status };
}

export function runSuites(run: SuiteRun, quarantined: (t: TestCase) => boolean = () => false): JUnitSuite[] {
  const runProps: Record<string, string> = { 'petal.run': run.id, 'petal.state': run.state, 'petal.by': run.by };
  if (run.commit) { runProps['petal.commit'] = run.commit.sha; if (run.commit.dirty !== null) runProps['petal.dirty'] = String(run.commit.dirty); }
  if (run.inconclusive) runProps['petal.inconclusive'] = run.inconclusive;
  return run.stages.map((stage) => {
    const properties: Record<string, string> = { ...runProps, 'petal.stage.status': stage.status, 'petal.command': stage.command };
    if (stage.inconclusive) properties['petal.stage.inconclusive'] = stage.inconclusive;
    if (stage.quarantined) properties['petal.stage.quarantined'] = String(stage.quarantined);
    if (stage.counts.flaky) properties['petal.stage.flaky'] = String(stage.counts.flaky);
    return { name: stage.name, seconds: seconds(stage.durationMs), properties, cases: stage.tests.length ? stage.tests.map((t) => testCase(t, stage, quarantined)) : [wholeStage(stage)] };
  });
}

export const runToJUnit = (run: SuiteRun, quarantined?: (t: TestCase) => boolean): string => writeJUnit(`Petal run ${run.id}`, runSuites(run, quarantined));

// Petal JSON: the run as Petal keeps it, tagged so a reader knows what it holds.
export const runToJson = (run: SuiteRun): string => `${JSON.stringify({ format: 'petal-run', version: 1, run }, null, 2)}\n`;

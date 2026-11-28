#!/usr/bin/env node
// Petal's test lock as a CI check: compares test files and runner config between two refs and exits 1 when any weaken.
// The rules are Petal's own (src/shared/test-lock.ts, test-config-guard.ts), loaded through Node's type stripping (22.18+).
// Usage: node --no-warnings scripts/petal-test-guard.mjs --base origin/main [--head HEAD] [--json | --junit] [--cwd <repo>]
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHANGED_EXPECTED, changesExpected, isLockable, isTestConfig, weakens } from '../src/shared/test-lock.ts';
import { isRunnerConfig, loosensConfig } from '../src/shared/test-config-guard.ts';
import { writeJUnit } from '../src/shared/junit.ts';

// The lock's reasons in a reviewer's words.
const SHOWN = {
  deleted: 'deleted a test file',
  skipped: 'added a skip',
  focused: 'added .only, so the other tests stop running',
  'removed a test': 'fewer tests',
  'removed an assertion': 'fewer assertions',
  'loosened an assertion': 'loosened a matcher',
  tautology: 'an assertion compares a value with itself',
  'updated snapshots': 'rewrote a snapshot',
  [CHANGED_EXPECTED]: 'changed an expected value',
};
export const shownReason = (why) => SHOWN[why] ?? why;

const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const textAt = (cwd, ref, rel) => { try { return git(cwd, ['show', `${ref}:${rel}`]); } catch { return null; } };

// Each changed path between the merge base and head: { status: A|M|D|R|C|T, before, after }. -z keeps odd names whole.
export function changedFiles(cwd, from, head) {
  const fields = git(cwd, ['diff', '--name-status', '-M', '-z', from, head]).split('\0');
  const files = [];
  for (let i = 0; i < fields.length && fields[i];) {
    const status = fields[i++][0];
    if (status === 'R' || status === 'C') files.push({ status, before: fields[i++], after: fields[i++] });
    else { const rel = fields[i++]; files.push({ status, before: status === 'A' ? null : rel, after: status === 'D' ? null : rel }); }
  }
  return files;
}

const isTest = (rel) => rel !== null && isLockable(rel);
const isConfig = (rel) => rel !== null && (isRunnerConfig(rel) || isTestConfig(rel));

// Why one change weakens the suite, or null. read(ref, rel) gives a file's text at a ref.
export function judge(change, read, from, head) {
  const { status, before, after } = change;
  if (isTest(before) && status !== 'C') {
    const was = read(from, before);
    const now = status === 'D' || !isTest(after) ? null : read(head, after); // moved out of the tests counts as deleted
    if (was === null) return null;
    const why = weakens(was, now, after ?? before) ?? (now !== null && changesExpected(was, now) ? CHANGED_EXPECTED : null);
    return why && { file: now === null ? before : after, kind: 'test', reason: why };
  }
  if (isConfig(before)) {
    if (status === 'D') return { file: before, kind: 'config', reason: 'deleted runner config' };
    const was = read(from, before);
    const now = read(head, after);
    const why = was !== null && now !== null ? loosensConfig(was, now, after) : null;
    return why && { file: after, kind: 'config', reason: why };
  }
  return null;
}

// The whole check: { base, head, mergeBase, checked, findings }. Throws when a ref or git is missing.
export function guard({ cwd, base, head = 'HEAD' }) {
  const from = git(cwd, ['merge-base', base, head]).trim();
  const changes = changedFiles(cwd, from, head).filter((c) => isTest(c.before) || isTest(c.after) || isConfig(c.before) || isConfig(c.after));
  const read = (ref, rel) => textAt(cwd, ref, rel);
  const findings = changes.map((c) => judge(c, read, from, head)).filter(Boolean);
  const shownPath = (c) => (c.after !== null && (isTest(c.after) || isConfig(c.after)) ? c.after : c.before ?? c.after); // a test moved out keeps its old path
  return { base, head, mergeBase: from, checked: changes.map(shownPath), findings };
}

export function toHuman(result, annotate = false) {
  const lines = [`Petal test guard · ${result.base}…${result.head} · ${result.checked.length} test or config file${result.checked.length === 1 ? '' : 's'} changed`];
  for (const f of result.findings) {
    lines.push(`✗ ${f.file}: ${shownReason(f.reason)}`);
    if (annotate) lines.push(`::error file=${f.file}::Petal test guard: ${shownReason(f.reason)}`);
  }
  lines.push(result.findings.length ? `${result.findings.length} weakened. Ask a reviewer before merging.` : 'No test or runner config was weakened.');
  return `${lines.join('\n')}\n`;
}

export const toJson = (result) => `${JSON.stringify({ ...result, ok: result.findings.length === 0, findings: result.findings.map((f) => ({ ...f, shown: shownReason(f.reason) })) }, null, 2)}\n`;

// One testcase per changed file: a finding fails it.
export function toJUnit(result) {
  const cases = result.checked.map((file) => {
    const hit = result.findings.find((f) => f.file === file);
    return { name: file, classname: 'petal-test-guard', file, outcome: hit ? 'failed' : 'passed', ...(hit ? { message: shownReason(hit.reason), details: `${file}: ${shownReason(hit.reason)}` } : {}) };
  });
  return writeJUnit('Petal test guard', [{ name: 'petal-test-guard', properties: { base: result.base, head: result.head, 'merge-base': result.mergeBase }, cases }]);
}

export function parseArgs(argv) {
  const opts = { base: null, head: 'HEAD', format: 'human', cwd: process.cwd() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') opts.base = argv[++i] ?? null;
    else if (arg === '--head') opts.head = argv[++i] ?? 'HEAD';
    else if (arg === '--cwd') opts.cwd = argv[++i] ?? opts.cwd;
    else if (arg === '--json') opts.format = 'json';
    else if (arg === '--junit') opts.format = 'junit';
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else return { ...opts, problem: `unknown option ${arg}` };
  }
  return opts.base || opts.help ? opts : { ...opts, problem: '--base <ref> is required' };
}

const USAGE = 'Usage: node --no-warnings petal-test-guard.mjs --base <ref> [--head <ref>] [--json | --junit] [--cwd <repo>]\nExit 0: nothing weakened. 1: a test or runner config was weakened. 2: bad arguments or git error.\n';

export function main(argv = process.argv.slice(2), env = process.env) {
  const opts = parseArgs(argv);
  if (opts.help) { process.stdout.write(USAGE); return 0; }
  if (opts.problem) { process.stderr.write(`${opts.problem}\n${USAGE}`); return 2; }
  let result;
  try {
    result = guard({ cwd: path.resolve(opts.cwd), base: opts.base, head: opts.head });
  } catch (error) {
    process.stderr.write(`petal-test-guard: ${String(error.stderr || error.message).trim()}\n`);
    return 2;
  }
  const out = opts.format === 'json' ? toJson(result) : opts.format === 'junit' ? toJUnit(result) : toHuman(result, env.GITHUB_ACTIONS === 'true');
  process.stdout.write(out);
  return result.findings.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();

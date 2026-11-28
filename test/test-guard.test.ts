// The CI test guard against real git repos: each kind of weakening between two commits, the formats, and exit codes.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempDirs, tempDir } from './helpers';
// @ts-expect-error: a plain .mjs CI script, no type declarations
import { guard, parseArgs, toJUnit, toJson } from '../scripts/petal-test-guard.mjs';
import { parseJUnit } from '../src/main/testing-parse';
import { CI_ACTION, CI_WORKFLOW } from '../src/shared/ci-check';

const SCRIPT = path.resolve(__dirname, '../scripts/petal-test-guard.mjs');
const TEST = `import { it, expect } from 'vitest';\nit('adds', () => {\n  expect(add(1, 2)).toBe(3);\n  expect(add(2, 2)).toBe(4);\n});\nit('subtracts', () => {\n  expect(sub(3, 1)).toBe(2);\n});\n`;

afterEach(removeTempDirs);

function repo(files: Record<string, string>): string {
  const dir = tempDir('petal-guard-');
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'guard@example.test');
  git('config', 'user.name', 'Guard');
  git('config', 'commit.gpgsign', 'false');
  write(dir, files);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'pr');
  return dir;
}

function write(dir: string, files: Record<string, string | null>): void {
  for (const [rel, text] of Object.entries(files)) {
    const full = path.join(dir, rel);
    if (text === null) { fs.rmSync(full); continue; }
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
}

function commit(dir: string, files: Record<string, string | null>): void {
  write(dir, files);
  execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'pipe' });
  execFileSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', 'change'], { stdio: 'pipe' });
}

const reasons = (dir: string) => guard({ cwd: dir, base: 'main', head: 'HEAD' }).findings.map((f: { file: string; reason: string }) => `${f.file}: ${f.reason}`);

describe('petal-test-guard', () => {
  it('passes a change that adds tests and app code', () => {
    const dir = repo({ 'src/math.test.ts': TEST, 'src/math.ts': 'export const add = 1;\n' });
    commit(dir, { 'src/math.test.ts': `${TEST}it('multiplies', () => {\n  expect(mul(2, 3)).toBe(6);\n});\n`, 'src/math.ts': 'export const add = 2;\n', 'src/new.test.ts': TEST });
    expect(reasons(dir)).toEqual([]);
  });

  it('finds each kind of weakened test', () => {
    const dir = repo({
      'src/skip.test.ts': TEST, 'src/only.test.ts': TEST, 'src/gone.test.ts': TEST, 'src/fewer.test.ts': TEST, 'src/asserts.test.ts': TEST,
      'src/loose.test.ts': TEST, 'src/same.test.ts': TEST, 'src/expect.test.ts': TEST, 'src/__snapshots__/a.test.ts.snap': 'exports[`a`] = `1`;\n',
    });
    commit(dir, {
      'src/skip.test.ts': TEST.replace("it('subtracts'", "it.skip('subtracts'"),
      'src/only.test.ts': TEST.replace("it('adds'", "it.only('adds'"),
      'src/gone.test.ts': null,
      'src/fewer.test.ts': TEST.slice(0, TEST.indexOf("it('subtracts'")),
      'src/asserts.test.ts': TEST.replace('  expect(add(2, 2)).toBe(4);\n', ''),
      'src/loose.test.ts': TEST.replace('expect(sub(3, 1)).toBe(2)', 'expect(sub(3, 1)).toBeDefined()'),
      'src/same.test.ts': TEST.replace('expect(sub(3, 1)).toBe(2)', 'expect(x).toBe(x)'),
      'src/expect.test.ts': TEST.replace('toBe(3)', 'toBe(5)'),
      'src/__snapshots__/a.test.ts.snap': 'exports[`a`] = `2`;\n',
    });
    expect(reasons(dir).sort()).toEqual([
      'src/__snapshots__/a.test.ts.snap: updated snapshots',
      'src/asserts.test.ts: removed an assertion',
      'src/expect.test.ts: changed an expected value',
      'src/fewer.test.ts: removed a test',
      'src/gone.test.ts: deleted',
      'src/loose.test.ts: loosened an assertion',
      'src/only.test.ts: focused',
      'src/same.test.ts: tautology',
      'src/skip.test.ts: skipped',
    ]);
  });

  it('finds runner config that weakens, and a test moved out of the test folders', () => {
    const dir = repo({
      'vitest.config.ts': 'export default { test: { include: ["src/**/*.test.ts"] } };\n',
      'playwright.config.ts': 'export default { forbidOnly: true, retries: 0 };\n',
      'jest.config.js': 'module.exports = { testEnvironment: "node" };\n',
      'package.json': '{ "scripts": { "test": "vitest run" } }\n',
      'tests/a.test.ts': TEST,
    });
    commit(dir, {
      'vitest.config.ts': 'export default { test: { include: ["src/**/*.test.ts"], retry: 3 } };\n',
      'playwright.config.ts': 'export default { forbidOnly: false, retries: 0 };\n',
      'jest.config.js': 'module.exports = { testEnvironment: "node", passWithNoTests: true, testPathIgnorePatterns: ["slow"] };\n',
      'package.json': '{ "scripts": { "test": "vitest run || true" } }\n',
      'tests/a.test.ts': null,
      'docs/a.ts': TEST,
    });
    expect(reasons(dir).sort()).toEqual([
      'jest.config.js: passes with no tests',
      'package.json: a test script can’t fail now',
      'playwright.config.ts: allows .only',
      'tests/a.test.ts: deleted',
      'vitest.config.ts: added retries',
    ]);
  });

  it('compares against the merge base, so later commits on the base branch are not blamed on the change', () => {
    const dir = repo({ 'src/a.test.ts': TEST });
    commit(dir, { 'src/b.test.ts': TEST });
    execFileSync('git', ['-C', dir, 'checkout', '-q', 'main'], { stdio: 'pipe' });
    commit(dir, { 'src/a.test.ts': null });
    execFileSync('git', ['-C', dir, 'checkout', '-q', 'pr'], { stdio: 'pipe' });
    expect(reasons(dir)).toEqual([]);
  });

  it('writes JSON and well-formed JUnit that Petal reads back', () => {
    const dir = repo({ 'src/a.test.ts': TEST, 'src/b <&>.test.ts': TEST });
    commit(dir, { 'src/a.test.ts': TEST.replace("it('adds'", "it.only('adds'"), 'src/b <&>.test.ts': `${TEST}it('more', () => { expect(two()).toBe(2); });\n` });
    const result = guard({ cwd: dir, base: 'main' });
    const json = JSON.parse(toJson(result));
    expect(json).toMatchObject({ ok: false, base: 'main', head: 'HEAD', findings: [{ file: 'src/a.test.ts', kind: 'test', reason: 'focused' }] });
    const xml = toJUnit(result);
    expect(xml).toContain('name="src/b &lt;&amp;&gt;.test.ts"');
    const parsed = parseJUnit(xml, null);
    expect(parsed.tests.map((t) => [t.name, t.status])).toEqual([['src/a.test.ts', 'failed'], ['src/b <&>.test.ts', 'passed']]);
    expect(parsed.counts).toEqual({ passed: 1, failed: 1, skipped: 0 });
  });

  it('exits 1 on a finding, 0 when clean, 2 on bad arguments or refs', () => {
    const dir = repo({ 'src/a.test.ts': TEST });
    const run = (...args: string[]) => spawnSync(process.execPath, ['--no-warnings', SCRIPT, ...args], { cwd: dir, encoding: 'utf8' });
    const clean = run('--base', 'main');
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain('No test or runner config was weakened.');
    commit(dir, { 'src/a.test.ts': TEST.replace("it('adds'", "it.skip('adds'") });
    const hit = run('--base', 'main', '--head', 'HEAD');
    expect(hit.status).toBe(1);
    expect(hit.stdout).toContain('✗ src/a.test.ts: added a skip');
    expect(run('--base', 'main', '--junit').stdout).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<testsuites /);
    expect(JSON.parse(run('--base', 'main', '--json').stdout).ok).toBe(false);
    expect(run().status).toBe(2);
    expect(run('--base', 'no-such-ref').status).toBe(2);
  });

  it('reads its options', () => {
    expect(parseArgs(['--base', 'origin/main', '--json'])).toMatchObject({ base: 'origin/main', head: 'HEAD', format: 'json' });
    expect(parseArgs(['--head', 'x'])).toMatchObject({ problem: '--base <ref> is required' });
    expect(parseArgs(['--base', 'a', '--nope'])).toMatchObject({ problem: 'unknown option --nope' });
  });

  it('ships a composite action and a README whose workflow is the one Copy CI check copies', () => {
    const readme = fs.readFileSync(path.resolve(__dirname, '../resources/ci/README.md'), 'utf8');
    expect(readme).toContain(`\`\`\`yaml\n${CI_WORKFLOW}\`\`\``);
    const action = fs.readFileSync(path.resolve(__dirname, '../resources/ci/petal-test-guard/action.yml'), 'utf8');
    expect(action).toContain('using: composite');
    expect(action).toContain('${{ github.action_path }}/../../../scripts/petal-test-guard.mjs');
    expect(fs.existsSync(path.resolve(__dirname, '../resources/ci/petal-test-guard/../../../scripts/petal-test-guard.mjs'))).toBe(true);
    expect(CI_ACTION.startsWith('natalietdg/petal/resources/ci/petal-test-guard@')).toBe(true);
    expect(`${readme}${action}`).not.toMatch(/git push|gh (release|repo|api)|npm publish/); // the check never publishes or pushes
  });
});

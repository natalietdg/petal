// The test lock's second root and guards: tests in the suite folder in Petal, lock.json, the hook and its settings entry,
// a changed expected value asking her, runner config and suite stage commands that let a red run pass, and quarantine.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { removeTempDirs, tempDir, useTempUserData } from './helpers';
// @ts-expect-error: a plain .mjs shipped as the hook, no type declarations
import { decide, guardLock, holdsLockEntry, lockKey as hookLockKey } from '../resources/hooks/petal-test-lock.mjs';
import { CHANGED_EXPECTED, changesExpected, integrityStep, lockKey, lockedFiles, restoredText } from '../src/shared/test-lock';
import { isRunnerConfig, loosensConfig, loosensStage } from '../src/shared/test-config-guard';
import { activeQuarantine, migrateQuarantine, newQuarantine } from '../src/shared/testing-trust';
import { lockCommand, mergeLockHook } from '../src/shared/lock-settings';
import { repoKey } from '../src/main/petal-repos';
import { repoDir } from '../src/main/petal-home';
import { droppedCopiesDir, loadManifest, refreshLock, resolveUnconfirmed, setLock } from '../src/main/test-lock';
import { resolveStageQuestion, suiteFile, syncSuite, writeSuite } from '../src/main/repo-suite-store';
import { suiteText } from '../src/shared/repo-suite';
import { parseCriteria } from '../src/shared/test-loop';

afterEach(removeTempDirs);

const BEFORE = 'it("rounds", () => {\n  expect(total(1.005)).toBe(1.01);\n});\n';
const SKIPPED = BEFORE.replace('it(', 'it.skip(');
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const edit = (file: string, input: object, cwd?: string) => ({ session_id: 'main', tool_name: 'Write', tool_input: { file_path: file, ...input }, ...(cwd ? { cwd } : {}) });
const bash = (command: string, cwd = '/') => ({ session_id: 'main', tool_name: 'Bash', tool_input: { command }, cwd });

describe('the suite folder is a second locked root', () => {
  it('keys a suite test "~suite/<path>", with ~ expanded, in Petal and the hook alike', () => {
    const suite = { dir: '/h/.petal/repos/-r-shop', home: '/h' };
    expect(lockKey('/h/.petal/repos/-r-shop/tests/cart.test.ts', '/r/shop', suite)).toBe('~suite/tests/cart.test.ts');
    expect(lockKey('~/.petal/repos/-r-shop/tests/cart.test.ts', '/r/shop', suite)).toBe('~suite/tests/cart.test.ts');
    expect(lockKey('src/a.test.ts', '/r/shop', suite)).toBe('src/a.test.ts');
    expect(lockKey('/elsewhere/a.test.ts', '/r/shop', suite)).toBeNull();
    const touches = [{ target: '~/.petal/repos/-r-shop/tests/cart.test.ts', at: 1, sessionId: 'tester', kind: 'edit' as const, cwd: '/r/shop' }, { target: '/h/.petal/repos/-r-shop/suite.json', at: 2, sessionId: 'tester', kind: 'edit' as const, cwd: '/r/shop' }];
    expect(lockedFiles({ root: '/r/shop', criteria: null, touches, suite })).toEqual(['~suite/tests/cart.test.ts']); // suite.json is never a locked test
    const home = tempDir('petal-h-');
    const store = path.join(home, '.petal', 'repos', 'k');
    put(path.join(store, 'tests', 'cart.test.ts'), BEFORE);
    expect(hookLockKey('~/.petal/repos/k/tests/cart.test.ts', '/r/shop', '/r/shop', store, home)).toBe('~suite/tests/cart.test.ts');
  });

  it('the hook refuses a skip or a shell delete of a suite test, by full path or with ~', () => {
    const home = fs.realpathSync(tempDir('petal-h-'));
    const repo = tempDir('petal-repo-');
    const store = path.join(home, '.petal', 'repos', repoKey(repo));
    const test = path.join(store, 'tests', 'cart.test.ts');
    put(test, BEFORE);
    const manifest = { version: 1, enabled: true, lockedPaths: ['~suite/tests/cart.test.ts'], suiteDir: store };
    const ctx = { suiteDir: store, home };
    expect(decide(edit(test, { content: SKIPPED }), manifest, repo, ctx)).toMatch(/^~suite\/tests\/cart\.test\.ts is a locked test: this change skips it/);
    expect(decide(edit(`~/.petal/repos/${repoKey(repo)}/tests/cart.test.ts`, { content: SKIPPED }), manifest, repo, ctx)).toMatch(/skips it/);
    expect(decide(edit(test, { content: `${BEFORE}// more\n` }), manifest, repo, ctx)).toBeNull();
    expect(decide(bash(`rm ~/.petal/repos/${repoKey(repo)}/tests/cart.test.ts`), manifest, repo, ctx)).toMatch(/locked test/);
    expect(decide(bash(`echo x > ${test}`), manifest, repo, ctx)).toMatch(/locked test/);
    expect(decide(bash(`cat ${test}`), manifest, repo, ctx)).toBeNull();
  });

  it('refreshLock locks a suite test a session wrote, restores its skip there, and keeps a whole change', () => {
    const home = useTempUserData();
    const repo = tempDir('petal-repo-');
    const suiteDir = path.join(home, '.petal', 'repos', repoKey(repo));
    const test = path.join(suiteDir, 'tests', 'cart.test.ts');
    put(test, BEFORE);
    setLock(repo, true, tempDir('petal-claude-'));
    const agents = [{ sessionId: 'tester', role: 'tester' as const, taskId: 't' }];
    const touched = () => ({ criteria: null, touches: [{ target: test, at: Date.now(), sessionId: 'tester', kind: 'edit' as const, cwd: repo }], suite: { dir: suiteDir, home } });
    const first = refreshLock(repo, touched(), agents, {});
    expect(first.lockedPaths).toEqual(['~suite/tests/cart.test.ts']);
    expect(first.suiteDir).toBe(suiteDir);
    fs.writeFileSync(test, SKIPPED);
    const after = refreshLock(repo, touched(), agents, {});
    expect(fs.readFileSync(test, 'utf8')).toBe(BEFORE);
    expect(after.restored).toMatchObject([{ path: '~suite/tests/cart.test.ts', by: 'tester', why: 'skipped' }]);
    expect(fs.existsSync(path.join(repo, '~suite'))).toBe(false); // restored into the suite folder, never the repo
  });
});

describe('a changed expected value asks her', () => {
  it('spots an edited assertion or matcher line, not an added one', () => {
    expect(changesExpected(BEFORE, BEFORE.replace('1.01', '1.02'))).toBe(true);
    expect(changesExpected('expect(a)\n  .toEqual({ id: 1 });\n', 'expect(a)\n  .toEqual({ id: 2 });\n')).toBe(true);
    expect(changesExpected(BEFORE, `${BEFORE}it("more", () => { expect(b).toBe(2); });\n`)).toBe(false);
    expect(changesExpected(BEFORE, BEFORE.replace('rounds', 'rounds up'))).toBe(false);
  });

  it('the integrity step asks instead of approving, whoever made it', () => {
    const now = { hash: 'h2', weakened: null, expectedChanged: true };
    for (const who of ['tester', 'main', null]) expect(integrityStep('a.test.ts', now, 'h1', who, {})).toEqual({ kind: 'unconfirmed', path: 'a.test.ts', why: CHANGED_EXPECTED });
    expect(restoredText({ path: '~suite/tests/a.test.ts', at: 1, taskId: null, by: 'unconfirmed', why: CHANGED_EXPECTED }, { tester: '', fixer: '' })).toBe('suite folder/tests/a.test.ts changed an expected value. Keep it or restore the locked copy?');
  });

  it('Keep takes the new value as the locked copy; Restore puts the old one back', () => {
    useTempUserData();
    const repo = tempDir('petal-repo-');
    const test = path.join(repo, 'src', 'cart.test.ts');
    put(test, BEFORE);
    setLock(repo, true, tempDir('petal-claude-'));
    const inputs = { criteria: parseCriteria('## Scenarios\n- [pass] rounds · test: src/cart.test.ts::rounds\n'), touches: [] };
    refreshLock(repo, inputs, [], {});
    fs.writeFileSync(test, BEFORE.replace('1.01', '1.02'));
    expect(refreshLock(repo, inputs, [], {}).restored).toMatchObject([{ path: 'src/cart.test.ts', by: 'unconfirmed', why: CHANGED_EXPECTED }]);
    expect(fs.readFileSync(test, 'utf8')).toBe(BEFORE.replace('1.01', '1.02')); // never reverted on its own
    expect(resolveUnconfirmed(repo, 'src/cart.test.ts', false)).toBeNull();
    expect(fs.readFileSync(test, 'utf8')).toBe(BEFORE);
    fs.writeFileSync(test, BEFORE.replace('1.01', '1.03'));
    refreshLock(repo, inputs, [], {});
    expect(resolveUnconfirmed(repo, 'src/cart.test.ts', true)).toBeNull();
    expect(refreshLock(repo, inputs, [], {}).restored).toEqual([]);
  });
});

describe('lock.json, the hook and its settings entry are Petal’s alone', () => {
  function ctxIn(): { ctx: { reposDir: string; hookFile: string; settingsFile: string; home: string }; lock: string } {
    const home = fs.realpathSync(tempDir('petal-h-'));
    const reposDir = path.join(home, '.petal', 'repos');
    const lock = path.join(reposDir, '-r-shop', 'lock.json');
    put(lock, '{"version":1,"enabled":true}');
    const hookFile = path.join(home, '.petal', 'test-lock.mjs');
    put(hookFile, '// hook');
    const settingsFile = path.join(home, '.claude', 'settings.json');
    put(settingsFile, `${JSON.stringify(mergeLockHook({ model: 'opus' }, hookFile), null, 2)}\n`);
    return { ctx: { reposDir, hookFile, settingsFile, home }, lock };
  }

  it('refuses an edit of lock.json or the hook script', () => {
    const { ctx, lock } = ctxIn();
    expect(guardLock(edit(lock, { content: '{"enabled":false}' }), ctx)).toMatch(/test lock’s manifest\. Only Petal changes the test lock/);
    expect(guardLock({ ...edit('~/.petal/repos/-r-shop/lock.json', { content: '' }) }, ctx)).toMatch(/manifest/);
    expect(guardLock(edit(ctx.hookFile, { content: '' }), ctx)).toMatch(/test lock’s hook/);
    expect(guardLock(edit(path.join(ctx.home, 'project', 'lock.json'), { content: '' }), ctx)).toBeNull(); // someone else's lock.json
  });

  it('refuses a settings edit that drops or disables the lock’s entry; any other settings edit goes through', () => {
    const { ctx } = ctxIn();
    const now = fs.readFileSync(ctx.settingsFile, 'utf8');
    expect(holdsLockEntry(now, ctx.hookFile)).toBe(true);
    expect(guardLock(edit(ctx.settingsFile, { content: '{"model":"opus"}' }), ctx)).toMatch(/removes or turns off the test lock’s hook/);
    expect(guardLock(edit(ctx.settingsFile, { content: JSON.stringify({ ...JSON.parse(now), disableAllHooks: true }) }), ctx)).toMatch(/removes or turns off/);
    expect(guardLock({ session_id: 'main', tool_name: 'Edit', tool_input: { file_path: ctx.settingsFile, old_string: '"opus"', new_string: '"sonnet"' } }, ctx)).toBeNull();
    expect(guardLock({ session_id: 'main', tool_name: 'Edit', tool_input: { file_path: ctx.settingsFile, old_string: lockCommand(ctx.hookFile).replace(/"/g, '\\"'), new_string: 'echo off' } }, ctx)).toMatch(/removes or turns off/);
  });

  it('refuses a shell write to any of them; reading is fine', () => {
    const { ctx, lock } = ctxIn();
    for (const command of ['echo {} > ~/.petal/repos/-r-shop/lock.json', `rm ${lock}`, `sed -i '' s/true/false/ ${lock}`, `python3 -c "open('${lock}','w')"`, 'rm ~/.petal/test-lock.mjs', `cp /tmp/x ${ctx.hookFile}`, `echo {} > ${ctx.settingsFile}`, 'jq . ~/.claude/settings.json > /tmp/s && mv /tmp/s ~/.claude/settings.json']) {
      expect(guardLock(bash(command), ctx), command).not.toBeNull();
    }
    expect(guardLock(bash('rm lock.json', path.dirname(lock)), ctx)).not.toBeNull(); // from inside the store
    for (const command of [`cat ${lock}`, 'cat ~/.claude/settings.json', 'jq .hooks ~/.claude/settings.json', 'rm package-lock.json', 'npm install']) {
      expect(guardLock(bash(command), ctx), command).toBeNull();
    }
    fs.writeFileSync(ctx.settingsFile, '{"model":"opus"}'); // no lock entry: settings are hers to change
    expect(guardLock(bash(`echo {} > ${ctx.settingsFile}`), ctx)).toBeNull();
  });

  it('the hook script refuses a lock.json edit before it reads any manifest, and still fails open on a broken one', () => {
    const home = fs.realpathSync(tempDir('petal-h-'));
    const hook = path.join(home, '.petal', 'test-lock.mjs');
    put(hook, fs.readFileSync(path.resolve(__dirname, '../resources/hooks/petal-test-lock.mjs'), 'utf8'));
    const repo = fs.realpathSync(tempDir('petal-repo-'));
    put(path.join(repo, 'src', 'cart.test.ts'), BEFORE);
    const store = path.join(home, '.petal', 'repos', repoKey(repo));
    put(path.join(store, 'lock.json'), '{ broken');
    const run = (input: object) => execFileSync(process.execPath, [hook], { input: JSON.stringify({ ...input, cwd: repo }), env: { ...process.env, HOME: home, CLAUDE_PROJECT_DIR: repo, CLAUDE_CONFIG_DIR: path.join(home, '.claude') }, encoding: 'utf8' });
    const denied = JSON.parse(run(edit(path.join(store, 'lock.json'), { content: '{"version":1,"enabled":false}' })));
    expect(denied.hookSpecificOutput).toMatchObject({ permissionDecision: 'deny' });
    expect(run(edit('src/cart.test.ts', { content: SKIPPED }))).toBe(''); // broken manifest: fail open
    expect(fs.readFileSync(path.join(store, 'lock.log'), 'utf8')).toMatch(/lock\.json unreadable/);
  });
});

describe('runner config and stage commands ask instead of blocking', () => {
  it('knows the config it watches', () => {
    expect(['vitest.config.ts', 'apps/web/jest.config.js', 'playwright.config.ts', 'cypress.config.mjs', 'src/setupTests.ts', 'package.json'].every(isRunnerConfig)).toBe(true);
    expect(['tsconfig.json', 'src/config.ts', 'pytest.ini'].some(isRunnerConfig)).toBe(false);
  });

  it('flags retries, ignores, passWithNoTests, forbidOnly: false and a reporter change; a harmless edit is not', () => {
    const base = 'export default defineConfig({\n  test: {\n    include: ["src/**/*.test.ts"],\n    exclude: ["node_modules"],\n  },\n});\n';
    const cases: [string, string, string, string | null][] = [
      [base, base.replace('include', 'retry: 2,\n    include'), 'vitest.config.ts', 'added retries'],
      [base, base.replace('"node_modules"]', '"node_modules", "src/auth/**"]'), 'vitest.config.ts', 'ignores more tests'],
      [base, base.replace('include', 'passWithNoTests: true,\n    include'), 'vitest.config.ts', 'passes with no tests'],
      [base, base.replace('include', 'reporters: ["dot"],\n    include'), 'vitest.config.ts', 'changed the reporter'],
      ['export default defineConfig({ forbidOnly: !!process.env.CI });\n', 'export default defineConfig({ forbidOnly: false });\n', 'playwright.config.ts', 'allows .only'],
      ['export default defineConfig({ retries: 0 });\n', 'export default defineConfig({ retries: 3 });\n', 'playwright.config.ts', 'added retries'],
      ['export default { e2e: { retries: { runMode: 0 } } };\n', 'export default { e2e: { retries: { runMode: 2 } } };\n', 'cypress.config.ts', 'added retries'],
      ['module.exports = { testPathIgnorePatterns: [] };\n', 'module.exports = { testPathIgnorePatterns: ["/e2e/"] };\n', 'jest.config.js', 'ignores more tests'],
      ['jest.retryTimes(0);\n', 'jest.retryTimes(3);\n', 'src/setupTests.ts', 'added retries'],
      [base, base.replace('test: {', 'test: {\n    coverage: { exclude: ["src/gen/**"] },'), 'vitest.config.ts', null], // coverage, not tests
      [base, base.replace('src/**', 'src/**/'), 'vitest.config.ts', null],
    ];
    for (const [before, after, rel, why] of cases) expect(loosensConfig(before, after, rel), `${rel}: ${after}`).toBe(why);
    const pkg = (test: string, extra = {}) => JSON.stringify({ scripts: { build: 'tsc', test, ...extra }, dependencies: {} }, null, 2);
    expect(loosensConfig(pkg('vitest run'), pkg('vitest run --passWithNoTests'), 'package.json')).toBe('passes with no tests');
    expect(loosensConfig(pkg('vitest run'), pkg('vitest run || true'), 'package.json')).toBe('a test script can’t fail now');
    expect(loosensConfig(pkg('vitest run'), pkg('vitest run', { build: 'tsc -b' }), 'package.json')).toBeNull(); // not a test script
  });

  it('flags a stage command that can’t fail or runs fewer tests', () => {
    expect(loosensStage('npm test', 'npm test || true')).toBe('can’t fail now');
    expect(loosensStage('npm test', 'npm test; exit 0')).toBe('can’t fail now');
    expect(loosensStage('npx vitest run', 'npx vitest run --passWithNoTests')).toBe('can’t fail now');
    expect(loosensStage('npx vitest run', 'npx vitest run src/auth')).toBe('runs fewer tests');
    expect(loosensStage('npx vitest run src/', 'npx vitest run src/auth/')).toBe('runs fewer tests');
    expect(loosensStage('npx playwright test', 'npx playwright test --grep @smoke')).toBe('runs fewer tests');
    expect(loosensStage('maestro test .maestro', 'maestro test .maestro/login.yaml')).toBe('runs fewer tests');
    expect(loosensStage('npx vitest run', 'npx vitest run --coverage')).toBeNull();
    expect(loosensStage('npx vitest run src/a', 'npx vitest run src/a src/b')).toBeNull();
  });

  it('a loosened config asks once and is never changed on its own; Restore puts it back and sets the edit aside', () => {
    useTempUserData();
    const repo = tempDir('petal-repo-');
    const config = path.join(repo, 'vitest.config.ts');
    const base = 'export default { test: { include: ["src/**"] } };\n';
    put(config, base);
    put(path.join(repo, 'package.json'), JSON.stringify({ name: 'shop', scripts: { test: 'vitest run', build: 'tsc' }, dependencies: { a: '1' } }, null, 2));
    setLock(repo, true, tempDir('petal-claude-'));
    const inputs = { criteria: null, touches: [] };
    expect(Object.keys(refreshLock(repo, inputs, [], {}).config ?? {}).sort()).toEqual(['package.json', 'vitest.config.ts']);
    fs.writeFileSync(config, base.replace('include', 'retry: 3, include'));
    const asked = refreshLock(repo, inputs, [], {}).restored;
    expect(asked).toMatchObject([{ path: 'vitest.config.ts', by: 'unconfirmed', why: 'added retries' }]);
    expect(refreshLock(repo, inputs, [], {}).restored).toEqual(asked); // same question, not a second one
    expect(restoredText(asked[0] as never, { tester: '', fixer: '' })).toBe('vitest.config.ts: added retries. Keep it or restore the previous copy?');
    expect(fs.readFileSync(config, 'utf8')).toContain('retry: 3');
    expect(resolveUnconfirmed(repo, 'vitest.config.ts', false)).toBeNull();
    expect(fs.readFileSync(config, 'utf8')).toBe(base);
    const aside = fs.readdirSync(droppedCopiesDir(repo)).filter((n) => n.startsWith('vitest.config.ts.'));
    expect(aside).toHaveLength(1); // her edit kept to recover
    // package.json: Restore puts back only the test scripts, every other change stays
    const pkgFile = path.join(repo, 'package.json');
    fs.writeFileSync(pkgFile, JSON.stringify({ name: 'shop', scripts: { test: 'vitest run --passWithNoTests', build: 'tsc -b' }, dependencies: { a: '2' } }, null, 2));
    expect(refreshLock(repo, inputs, [], {}).restored).toMatchObject([{ path: 'package.json', why: 'passes with no tests' }]);
    expect(resolveUnconfirmed(repo, 'package.json', false)).toBeNull();
    expect(JSON.parse(fs.readFileSync(pkgFile, 'utf8'))).toEqual({ name: 'shop', scripts: { test: 'vitest run', build: 'tsc -b' }, dependencies: { a: '2' } });
    expect(refreshLock(repo, inputs, [], {}).restored).toEqual([]);
  });

  it('a session’s stage command that can’t fail asks; Restore puts the old command back, Keep takes it', () => {
    const home = useTempUserData();
    const repo = fs.realpathSync(tempDir('petal-repo-'));
    const stage = { id: 'unit', name: 'Unit', command: 'npm test', level: 'regression' as const };
    writeSuite(repo, { stages: [stage], keepGoing: false, autoRun: false });
    setLock(repo, true, tempDir('petal-claude-'));
    syncSuite(repo);
    put(suiteFile(repo), suiteText({ stages: [{ ...stage, command: 'npm test || true' }], keepGoing: false, autoRun: false })); // a session writes it
    syncSuite(repo);
    const flag = loadManifest(repo).restored.find((f) => f.path === 'suite.json');
    expect(flag).toMatchObject({ by: 'unconfirmed', why: 'stage Unit can’t fail now', stages: [{ id: 'unit', command: 'npm test' }] });
    expect(restoredText(flag as never, { tester: '', fixer: '' })).toBe('suite.json: stage Unit can’t fail now. Keep it or restore the previous command?');
    refreshLock(repo, { criteria: null, touches: [], suite: { dir: repoDir(repo), home } }, [], {});
    expect(loadManifest(repo).restored.some((f) => f.path === 'suite.json')).toBe(true); // a refresh never drops it
    expect(resolveStageQuestion(repo, false)).toBeNull();
    expect(syncSuite(repo).suite?.stages[0]?.command).toBe('npm test');
    expect(loadManifest(repo).restored).toEqual([]);
    put(suiteFile(repo), suiteText({ stages: [{ ...stage, command: 'npx vitest run src/auth' }], keepGoing: false, autoRun: false }));
    syncSuite(repo);
    expect(resolveStageQuestion(repo, true)).toBeNull();
    expect(syncSuite(repo).suite?.stages[0]?.command).toBe('npx vitest run src/auth');
    expect(resolveStageQuestion(repo, true)).toBe('That change was already handled.');
  });
});

describe('quarantine has a reason and an end', () => {
  it('needs a reason, defaults to 14 days, and expires', () => {
    const now = 1_000_000;
    expect(newQuarantine('k', '  ', 'nat', 14, now)).toBeNull();
    const q = newQuarantine('k', 'flaky on CI, ticket AB#12', 'nat', undefined, now);
    expect(q).toEqual({ key: 'k', reason: 'flaky on CI, ticket AB#12', by: 'nat', at: now, until: now + 14 * 86_400_000 });
    expect(newQuarantine('k', 'x', 'nat', 500, now)?.until).toBe(now + 90 * 86_400_000);
    expect(activeQuarantine([q as never], now + 13 * 86_400_000)).toEqual(['k']);
    expect(activeQuarantine([q as never], now + 15 * 86_400_000)).toEqual([]); // expired: it fails again
  });

  it('older bare keys become quarantines from now, once', () => {
    const list = migrateQuarantine([], ['a', 'b'], 'nat', 5);
    expect(list.map((q) => [q.key, q.by, q.at])).toEqual([['a', 'nat', 5], ['b', 'nat', 5]]);
    expect(migrateQuarantine(list, ['a'], 'nat', 9)).toEqual(list);
  });
});

#!/usr/bin/env node
// Petal's test lock: a Claude Code PreToolUse hook, one for every repo. Petal copies it to ~/.petal/test-lock.mjs and
// registers it in ~/.claude/settings.json when she turns a lock on. A repo is locked when ~/.petal/repos/<repoKey>/lock.json
// exists (repoKey: its path with every non-alphanumeric as "-"); nothing is read or written in the repo itself.
// Any session may add to or fix a locked test; deleting, skipping or weakening one is refused. Tests in the repo's suite
// folder (~/.petal/repos/<repoKey>/) are a second locked root. lock.json, this script and its entry in
// ~/.claude/settings.json are Petal's alone: any Claude edit or shell write to them is refused.
// No network. A missing or broken manifest lets everything through (fail open) and notes why in that folder's lock.log.
// Each refusal is a line in its lock-refusals.jsonl (last 200 kept): agents' show in their lane, others in the lock bar.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit']);

// Test-looking paths: test folders, *.test.* / *.spec.* files, Go and Python test files, Maestro flows, Petal's own folder.
const TEST_PATH = /(^|\/)(tests?|__tests__|__snapshots__|e2e|spec|\.maestro)\/|\.(test|spec)\.[a-z0-9]+$|\.snap$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|^\.petal\//;
export const isTestPath = (rel) => TEST_PATH.test(rel);

// Runner setup the testing agent may add: conftest, runner configs and setup files, and the manifests holding test scripts.
// Shared app config, so other sessions may edit them too; their edits are noted in lock.log. package.json and
// pyproject.toml are whole files: JSON and TOML keys can't be locked one by one.
const TEST_CONFIG = /(^|\/)(conftest\.py|pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|package\.json|(jest|vitest|playwright|cypress|karma)\.(config|setup|workspace)\.[a-z0-9.]+|karma\.conf\.[a-z]+|setupTests\.[a-z]+|\.mocharc(\.[a-z]+)?)$/;
export const isTestConfig = (rel) => TEST_CONFIG.test(rel);

const REFUSALS_KEPT = 200;

// Repo-relative with forward slashes; null when outside the repo.
// Links resolved (macOS /var is /private/var), so the repo and a path into it compare alike; a missing tail is kept as written.
function real(p) {
  try { return fs.realpathSync(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(real(up), path.basename(p)); }
}

export function relPath(file, root, cwd = root) {
  if (typeof file !== 'string' || !file) return null;
  const rel = path.relative(real(root), real(path.resolve(cwd, file))).split(path.sep).join('/');
  return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
}

const isLocked = (manifest, rel) => (manifest.lockedPaths ?? []).includes(rel);

// Tests in the suite folder: keyed SUITE_ROOT plus their path in it, as src/shared/test-lock.ts keys them.
export const SUITE_ROOT = '~suite/';
const expandHome = (file, home) => (file === '~' || file.startsWith('~/') ? path.join(home, file.slice(1)) : file.replace(/^\$HOME(?=\/|$)/, home));

// The lock key for a tool's path: repo-relative, or SUITE_ROOT plus its path in the suite folder; null elsewhere.
export function lockKey(file, root, cwd = root, suiteDir = null, home = os.homedir()) {
  if (typeof file !== 'string' || !file) return null;
  const expanded = expandHome(file, home);
  const inSuite = suiteDir ? relPath(expanded, suiteDir, cwd) : null;
  return inSuite !== null ? `${SUITE_ROOT}${inSuite}` : relPath(expanded, root, cwd);
}

// Where a lock key lives on disk.
const fileOf = (key, root, suiteDir) => (key.startsWith(SUITE_ROOT) && suiteDir ? path.join(suiteDir, key.slice(SUITE_ROOT.length)) : path.join(root, key));

// Weakening, the same rules as src/shared/test-lock.ts: a skip or .only added, a snapshot rewritten, fewer tests or
// assertions, a strict matcher loosened, or an assertion that compares a value with itself.
// A skip also counts as skipIf/runIf, or an early return on process.env at the top of a test body.
const SKIP = /\b(?:it|test|describe|context)\.(?:skip|todo|skipIf|runIf)\b|\b(?:xit|xtest|xdescribe|xcontext)\s*\(|@pytest\.mark\.(?:skip|xfail)\b|\bpytest\.skip\s*\(|\bt\.Skip(?:Now|f)?\s*\(|@(?:Disabled|Ignore)\b|\bskip\s*:\s*true\b|(?:=>|\bfunction\b[^{]*)\s*\{\s*if\s*\([^)]*process\.env\b[^)]*\)\s*\{?\s*return\b/g;
const TESTS = /(?<![.\w$])(?:it|test|describe)(?:\.(?:only|each\([^)]*\)))?\s*\(|\bdef\s+test_\w*|\bfunc\s+Test\w*|@Test\b|-\s+(?:tapOn|assertVisible|launchApp)\b/g;
const ASSERTS = /\bexpect\s*\(|\bassert(?:\w*\s*\(|\.\w+\s*\(|\s)|\.should\b|\bt\.(?:Error|Fatal)f?\s*\(|\brequire\.\w+\s*\(|\bXCTAssert\w*|-\s+assert\w+\b/g;
const FOCUS = /\b(?:it|test|describe|context)\.only\b|\b(?:fit|fdescribe|fcontext)\s*\(/g;
// A strict matcher and the loose ones it is swapped for; a loosened test keeps its assertion count.
const STRICT = /\.(?:toBe|toEqual|toStrictEqual|toHaveLength|toMatchObject)\s*\(|\.toThrow\s*\(\s*[^)\s]|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(/g;
const WEAK = /\.(?:toBeDefined|toBeTruthy)\s*\(|\.not\.toBeNull\s*\(|\.toBeGreaterThan\s*\(\s*0\s*\)|\bexpect\.anything\s*\(|\.toThrow\s*\(\s*\)/g;
// expect(x).toBe(x), assert.equal(x, x), assert x == x: the same expression on both sides always passes.
const TAUTOLOGY = /\bexpect\(\s*([^()]+?|[\w$.]+\([^()]*\))\s*\)\s*\.(?:toBe|toEqual|toStrictEqual)\(\s*\1\s*\)|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\(\s*([^,()]+?)\s*,\s*\2\s*\)|\bassert\s+([\w.]+)\s*==\s*\3(?![\w.([])/g;
const SNAPSHOT = /(^|\/)__snapshots__\/|\.snap$/;
const count = (text, pattern) => text.match(pattern)?.length ?? 0;

export function weakens(before, after, rel = '') {
  if (after === null) return 'deleted';
  if (SNAPSHOT.test(rel) && after !== before) return 'updated snapshots';
  if (count(after, SKIP) > count(before, SKIP)) return 'skipped';
  if (count(after, FOCUS) > count(before, FOCUS)) return 'focused';
  if (count(after, TESTS) < count(before, TESTS)) return 'removed a test';
  if (count(after, TAUTOLOGY) > count(before, TAUTOLOGY)) return 'tautology';
  if (count(after, STRICT) < count(before, STRICT) && count(after, WEAK) > count(before, WEAK)) return 'loosened an assertion';
  if (count(after, ASSERTS) < count(before, ASSERTS)) return 'removed an assertion';
  return null;
}

// The file's text after this edit; null when it can't be worked out (the edit is then let through for the integrity check).
export function textAfter(tool, toolInput, before) {
  if (tool === 'Write') return typeof toolInput.content === 'string' ? toolInput.content : null;
  const edits = tool === 'MultiEdit' ? toolInput.edits : [toolInput];
  if (!Array.isArray(edits)) return null;
  let text = before;
  for (const e of edits) {
    if (typeof e?.old_string !== 'string' || typeof e?.new_string !== 'string' || !text.includes(e.old_string)) return null;
    text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => e.new_string);
  }
  return text;
}

// Shell steps, split on && || ; | and newlines.
const steps = (command) => command.split(/&&|\|\||;|\||\n/).map((s) => s.trim()).filter(Boolean);

// Does this shell line write to `target` (a lock key)? sed -i, a redirect onto it, tee, rm, mv, truncate, cp onto it, git checkout/restore.
export function bashWrites(command, target, root, suiteDir = null, home = os.homedir()) {
  const full = fileOf(target, root, suiteDir);
  const names = target.startsWith(SUITE_ROOT) ? [full, full.replace(home, '~'), full.replace(home, '$HOME')] : [target, full];
  return shellWrites(command, (text) => names.some((n) => text.includes(n)));
}

// Interpreters and tools that can write any file they name.
const WRITERS = new Set(['ln', 'chmod', 'dd', 'install', 'python', 'python3', 'node', 'perl', 'ruby', 'plutil']);

// Does a shell step that mentions the file write to it? strict adds interpreters and in-place tools, for Petal's own files.
export function shellWrites(command, mentions, strict = false) {
  for (const step of steps(command)) {
    if (!mentions(step)) continue;
    const words = step.split(/\s+/).filter((w) => !/^\w+=/.test(w));
    const program = words[0] === 'sudo' ? words[1] : words[0];
    if (program === 'sed' && words.some((w) => /^-[a-zA-Z]*i/.test(w) || w === '--in-place')) return true;
    if (/>>?\s*['"]?([^\s'"]+)/.test(step) && [...step.matchAll(/>>?\s*['"]?([^\s'"]+)/g)].some((m) => mentions(m[1]))) return true;
    if (program === 'tee' || ['rm', 'mv', 'truncate', 'unlink'].includes(program)) return true;
    if (program === 'cp' && mentions(words[words.length - 1] ?? '')) return true;
    if (program === 'git' && ['checkout', 'restore', 'rm', 'mv'].includes(words[1])) return true;
    if (strict && WRITERS.has(program)) return true;
  }
  return false;
}

// A test run that rewrites snapshots: vitest or jest with -u/--update/--updateSnapshot, playwright with --update-snapshots.
const SNAPSHOT_RUNNER = /\b(?:vitest|jest|playwright\s+test)\b|\b(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t)\b/;
const SNAPSHOT_FLAG = /(?:^|\s)(?:-u|--update|--updateSnapshot|--update-snapshots)(?=\s|=|$)/;
export const updatesSnapshots = (command) => steps(command).some((step) => SNAPSHOT_RUNNER.test(step) && SNAPSHOT_FLAG.test(step));

// The decision for one PreToolUse call: null lets it through, a string is the reason it is refused. The same rule for
// every session: a locked test may change, never be deleted, skipped or weakened.
// suiteDir: the repo's suite folder (the manifest names it; else the folder lock.json is in). home: what "~" means.
export function decide(input, manifest, root, { suiteDir = null, home = os.homedir() } = {}) {
  if (!manifest || typeof manifest !== 'object' || !input || typeof input !== 'object') return null;
  const tool = input.tool_name;
  const toolInput = input.tool_input ?? {};
  const refuse = (rel, why) => `${rel} is a locked test: this change ${why === 'deleted' ? 'deletes it' : why === 'skipped' ? 'skips it' : why === 'focused' ? 'focuses it with .only, so the rest stop running' : `weakens it (${why})`}. Ask the user before deleting, skipping or weakening a test.`;
  if (EDIT_TOOLS.has(tool)) {
    const rel = lockKey(toolInput.file_path, root, input.cwd ?? root, suiteDir, home);
    if (rel === null || !isLocked(manifest, rel)) return null;
    let before;
    try { before = fs.readFileSync(fileOf(rel, root, suiteDir), 'utf8'); } catch { return null; } // a new file weakens nothing
    const after = textAfter(tool, toolInput, before);
    const why = after === null ? null : weakens(before, after, rel);
    return why ? refuse(rel, why) : null;
  }
  if (tool === 'Bash' && typeof toolInput.command === 'string') {
    const hit = (manifest.lockedPaths ?? []).find((t) => bashWrites(toolInput.command, t, root, suiteDir, home));
    if (hit) return `${hit} is a locked test. Change it with the Edit tool so the lock can check it; deleting or overwriting it from the shell isn't allowed.`;
    if ((manifest.lockedPaths ?? []).length && updatesSnapshots(toolInput.command)) return 'This repo\'s tests are locked: updating snapshots rewrites what the tests expect. Ask the user before running with -u or --update-snapshots.';
  }
  return null;
}

// ---- Petal's own files: every repo's lock.json, this script, and its entry in her user settings.
const OURS = '.petal/test-lock.mjs';
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

// The settings hold the lock's entry, and don't turn every hook off.
export function holdsLockEntry(text, hookFile = '') {
  let settings;
  try { settings = JSON.parse(text); } catch { return false; }
  if (!isRecord(settings) || settings.disableAllHooks === true) return false;
  const groups = isRecord(settings.hooks) && Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [];
  return groups.some((g) => Array.isArray(g?.hooks) && g.hooks.some((h) => typeof h?.command === 'string' && (h.command.includes(OURS) || (hookFile && h.command.includes(hookFile)))));
}

const PETAL_ONLY = 'Only Petal changes the test lock: turn it off or on in Petal’s Testing tab. Ask the user instead.';

// The refusal for a change to lock.json, this script, or the lock's settings entry; null for anything else.
// ctx: { reposDir, hookFile, settingsFile, home }.
export function guardLock(input, ctx) {
  if (!input || typeof input !== 'object' || !ctx) return null;
  const tool = input.tool_name;
  const toolInput = input.tool_input ?? {};
  const home = ctx.home ?? os.homedir();
  const cwd = input.cwd ?? process.cwd();
  const repos = real(ctx.reposDir);
  const isManifest = (full) => path.basename(full) === 'lock.json' && path.dirname(path.dirname(full)) === repos;
  const settingsNow = () => { try { return fs.readFileSync(ctx.settingsFile, 'utf8'); } catch { return ''; } };
  if (EDIT_TOOLS.has(tool) && typeof toolInput.file_path === 'string') {
    const full = real(path.resolve(cwd, expandHome(toolInput.file_path, home)));
    if (isManifest(full)) return `${full} is the test lock’s manifest. ${PETAL_ONLY}`;
    if (full === real(ctx.hookFile)) return `${full} is the test lock’s hook. ${PETAL_ONLY}`;
    if (full === real(ctx.settingsFile)) {
      const before = settingsNow();
      if (!holdsLockEntry(before, ctx.hookFile)) return null;
      const after = textAfter(tool, toolInput, before);
      return after === null || holdsLockEntry(after, ctx.hookFile) ? null : `This change removes or turns off the test lock’s hook in ${full}. ${PETAL_ONLY}`;
    }
    return null;
  }
  if (tool !== 'Bash' || typeof toolInput.command !== 'string') return null;
  const inRepos = real(cwd).startsWith(`${repos}${path.sep}`);
  const short = (full) => [full, full.replace(home, '~'), full.replace(home, '$HOME')];
  const mentionsManifest = (text) => /(?<![\w.-])lock\.json\b/.test(text) && (text.includes('.petal/repos') || short(repos).some((n) => text.includes(n)) || inRepos);
  if (shellWrites(toolInput.command, mentionsManifest, true)) return `This shell line writes to a test lock manifest (lock.json). ${PETAL_ONLY}`;
  const hookNames = [OURS, ...short(ctx.hookFile)];
  if (shellWrites(toolInput.command, (text) => hookNames.some((n) => text.includes(n)), true)) return `This shell line writes to the test lock’s hook. ${PETAL_ONLY}`;
  const settingsNames = ['.claude/settings.json', ...short(ctx.settingsFile)];
  if (holdsLockEntry(settingsNow(), ctx.hookFile) && shellWrites(toolInput.command, (text) => settingsNames.some((n) => text.includes(n)), true)) {
    return `This shell line writes to ${ctx.settingsFile}, which holds the test lock’s hook. Change it with the Edit tool so the lock can check its entry stays.`;
  }
  return null;
}

// A test-config edit: let through, worth a line in the lock log.
export function configNote(input, manifest, root) {
  if (!manifest || typeof manifest !== 'object' || !input || !EDIT_TOOLS.has(input.tool_name)) return null;
  const rel = relPath(input.tool_input?.file_path, root, input.cwd ?? root);
  return rel !== null && isTestConfig(rel) ? `${input.session_id ?? 'a session'} edited test config ${rel}` : null;
}

// Appends one refusal and keeps the newest REFUSALS_KEPT lines.
export function logRefusal(file, entry) {
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
  if (lines.length > REFUSALS_KEPT) fs.writeFileSync(file, `${lines.slice(-REFUSALS_KEPT).join('\n')}\n`);
}

export const repoKey = (dir) => path.resolve(dir).replace(/[^A-Za-z0-9]/g, '-');

// The locked repo the call is in: Claude Code's project folder, else the call's folder, walked up until a folder has a
// lock.json in reposDir. { root, store }, or null when no repo up the tree is locked.
export function findLocked(input, reposDir) {
  const start = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  for (let dir = path.resolve(start); ; dir = path.dirname(dir)) {
    for (const candidate of new Set([dir, real(dir)])) {
      const store = path.join(reposDir, repoKey(candidate));
      if (fs.existsSync(path.join(store, 'lock.json'))) return { root: candidate, store };
    }
    if (path.dirname(dir) === dir) return null;
  }
}

function note(store, text) {
  try { fs.appendFileSync(path.join(store, 'lock.log'), `${new Date().toISOString()} ${text}\n`); } catch { /* nowhere to note it */ }
}

const deny = (reason) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => { raw += chunk; });
  process.stdin.on('end', () => {
    let input;
    try { input = JSON.parse(raw); } catch { process.exit(0); }
    const hookFile = fileURLToPath(import.meta.url);
    const reposDir = path.join(path.dirname(hookFile), 'repos');
    const settingsFile = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
    const guarded = guardLock(input, { reposDir, hookFile, settingsFile });
    if (guarded) { deny(guarded); process.exit(0); }
    const found = findLocked(input, reposDir);
    if (!found) process.exit(0);
    const { root, store } = found;
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(store, 'lock.json'), 'utf8'));
    } catch (error) {
      note(store, `lock.json unreadable, letting the call through: ${error.message}`);
      process.exit(0);
    }
    if (manifest?.enabled !== true) process.exit(0); // one hook serves every repo: only a lock she turned on counts
    const suiteDir = typeof manifest?.suiteDir === 'string' ? manifest.suiteDir : store;
    const reason = decide(input, manifest, root, { suiteDir });
    if (!reason) {
      const noted = configNote(input, manifest, root);
      if (noted) note(store, noted);
      process.exit(0);
    }
    const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? input.tool_input?.command ?? '';
    try { logRefusal(path.join(store, 'lock-refusals.jsonl'), { at: Date.now(), session: input.session_id, tool: input.tool_name, target: String(target).slice(0, 300), reason }); } catch { /* the refusal still stands */ }
    deny(reason);
    process.exit(0);
  });
}

if (process.argv[1] && real(path.resolve(process.argv[1])) === real(fileURLToPath(import.meta.url))) main(); // run as the hook, not imported

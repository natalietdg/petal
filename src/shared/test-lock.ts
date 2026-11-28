// The test lock, per repo: which test files it holds, the manifest the hook reads (.petal/lock.json), and the integrity
// check that puts back a locked test someone deleted, skipped or weakened. Any session may add to or fix a test.
// Pure; main/test-lock.ts does the files.
import type { AgentNames, AgentRole } from './agent-names';
import type { Criteria } from './test-loop';

export const LOCK_NAME = 'lock.json'; // in ~/.petal/repos/<repoKey>/
export const LEGACY_LOCKED_COPIES = '.petal/locked'; // older builds kept copies here, where test runners found them
export const REFUSALS_NAME = 'lock-refusals.jsonl'; // beside it; the hook keeps its newest 200 lines

export interface RestoredFlag {
  path: string;
  at: number;
  taskId: string | null; // older flags only; the lock no longer belongs to a task
  by: AgentRole | 'main' | 'unconfirmed'; // the Claude session that weakened it, or nobody seen (waits for her Keep or Restore)
  why?: string; // what the change weakened
  stages?: { id: string; command: string }[]; // suite.json questions: the commands Restore puts back
}

export interface LockManifest {
  version: 1;
  enabled: boolean;
  lockedPaths: string[]; // repo-relative
  sessions: Record<string, { role: AgentRole; taskId: string }>; // Petal's agents, so their refusals show in their lane
  names: AgentNames;
  approved: Record<string, string>; // path -> sha256 of the copy Petal keeps outside the repo
  config?: Record<string, string>; // runner config -> sha256 of its last kept copy; changes ask, never block
  suiteDir?: string; // the repo's suite folder in Petal, the lock's second root
  restored: RestoredFlag[];
  refusalsSeen: number; // refusals at or before this time were dismissed
  chosenAt?: number; // when she last turned the lock on or off herself
}

export const emptyManifest = (): LockManifest => ({ version: 1, enabled: false, lockedPaths: [], sessions: {}, names: {}, approved: {}, restored: [], refusalsSeen: 0 });

// She has a saved choice: she turned it on or off, or it was on once (it holds approved copies). Without one the lock
// starts on for a repo with a suite; an older manifest saved "off" only by a Dismiss counts as no choice.
export const lockChosen = (m: LockManifest): boolean => m.enabled || typeof m.chosenAt === 'number' || Object.keys(m.approved).length > 0;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function readManifest(raw: unknown): LockManifest {
  if (!isRecord(raw) || raw.version !== 1) return emptyManifest();
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
  const stringMap = (value: unknown) => (isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {});
  return {
    version: 1,
    enabled: raw.enabled === true,
    lockedPaths: strings(raw.lockedPaths),
    sessions: isRecord(raw.sessions) ? raw.sessions as LockManifest['sessions'] : {},
    names: isRecord(raw.names) ? raw.names as AgentNames : {},
    approved: stringMap(raw.approved),
    ...(isRecord(raw.config) ? { config: stringMap(raw.config) } : {}),
    ...(typeof raw.suiteDir === 'string' ? { suiteDir: raw.suiteDir } : {}),
    restored: Array.isArray(raw.restored) ? (raw.restored as RestoredFlag[]).filter((f) => isRecord(f) && typeof f.path === 'string') : [],
    refusalsSeen: typeof raw.refusalsSeen === 'number' ? raw.refusalsSeen : 0,
    ...(typeof raw.chosenAt === 'number' ? { chosenAt: raw.chosenAt } : {}),
  };
}

// A refusal of a session that isn't one of Petal's agents, for the lock bar.
export interface LockRefusal { at: number; text: string }

const REFUSALS_SHOWN = 5;

// The newest refusals of non-agent sessions since she last dismissed them. Agents' refusals already show in their lane.
export function mainRefusals(jsonl: string, manifest: LockManifest, root: string): LockRefusal[] {
  const out: LockRefusal[] = [];
  for (const line of jsonl.split('\n')) {
    let entry: unknown;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isRecord(entry) || typeof entry.at !== 'number' || entry.at <= manifest.refusalsSeen) continue;
    if (typeof entry.session === 'string' && manifest.sessions[entry.session]) continue;
    const target = typeof entry.target === 'string' ? entry.target : '';
    const shown = entry.tool === 'Bash' ? `run ${target.length > 80 ? `${target.slice(0, 79)}…` : target}` : `edit ${repoPath(target, root) ?? target}`;
    out.push({ at: entry.at, text: `A Claude session tried to ${shown}. Refused.` });
  }
  return out.slice(-REFUSALS_SHOWN);
}

// A repo-relative path from what a tool or a criteria line names; null when it points outside the repo.
export function repoPath(target: string, root: string, cwd: string | null = null): string | null {
  const joined = target.startsWith('/') ? target : `${(cwd ?? root).replace(/\/+$/, '')}/${target}`;
  const parts: string[] = [];
  for (const part of joined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop(); else parts.push(part);
  }
  const full = `/${parts.join('/')}`;
  const base = root.replace(/\/+$/, '');
  return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : null;
}

// Tests in the repo's suite folder in Petal (~/.petal/repos/<repoKey>/) are locked too, keyed "~suite/<path in it>".
export const SUITE_ROOT = '~suite/';
export interface SuiteRoot { dir: string; home: string } // home: what a leading "~" stands for

// The lock's key for a path: repo-relative, or SUITE_ROOT plus the path in the suite folder; null anywhere else.
export function lockKey(target: string, root: string, suite: SuiteRoot | null = null, cwd: string | null = null): string | null {
  const expanded = suite && (target === '~' || target.startsWith('~/')) ? `${suite.home.replace(/\/+$/, '')}${target.slice(1)}` : target;
  const inSuite = suite ? repoPath(expanded, suite.dir, cwd ?? root) : null;
  if (inSuite !== null) return `${SUITE_ROOT}${inSuite}`;
  return repoPath(expanded, root, cwd);
}

// "~suite/tests/a.test.ts" as she reads it.
export const shownKey = (key: string): string => (key.startsWith(SUITE_ROOT) ? `suite folder/${key.slice(SUITE_ROOT.length)}` : key);

export interface LockInputs {
  root: string;
  criteria: Criteria | null;
  touches: Touch[];
  suite?: SuiteRoot | null;
}

export interface Touch { target: string; at: number; sessionId: string; kind: 'edit' | 'bash'; cwd: string | null }

// Runner setup and shared manifests, the same list as the hook's TEST_CONFIG: never locked, since every session may edit them.
const TEST_CONFIG = /(^|\/)(conftest\.py|pytest\.ini|tox\.ini|setup\.cfg|pyproject\.toml|package\.json|(jest|vitest|playwright|cypress|karma)\.(config|setup|workspace)\.[a-z0-9.]+|karma\.conf\.[a-z]+|setupTests\.[a-z]+|\.mocharc(\.[a-z]+)?)$/;
export const isTestConfig = (rel: string): boolean => TEST_CONFIG.test(rel);

// Test-looking paths, the same list as the hook's TEST_PATH.
const TEST_PATH = /(^|\/)(tests?|__tests__|__snapshots__|e2e|spec|\.maestro)\/|\.(test|spec)\.[a-z0-9]+$|\.snap$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$|^\.petal\//;
export const isTestPath = (rel: string): boolean => TEST_PATH.test(rel);

// What the lock may hold: a test file. Never app code, runner config or .petal/.
export const isLockable = (rel: string): boolean => isTestPath(rel) && !isTestConfig(rel) && !rel.startsWith('.petal/');

// The tests the criteria name and every test file a Claude session edited, sorted.
export function lockedFiles({ root, criteria, touches, suite = null }: LockInputs): string[] {
  const found = new Set<string>();
  for (const item of [...(criteria?.scenarios ?? []), ...(criteria?.bugs ?? [])]) {
    for (const test of item.tests) {
      const rel = test.path.trim() ? lockKey(test.path.trim(), root, suite) : null;
      if (rel && isLockable(rel)) found.add(rel);
    }
  }
  for (const touch of touches) {
    const rel = touch.kind === 'edit' ? lockKey(touch.target, root, suite, touch.cwd) : null;
    if (rel && isLockable(rel)) found.add(rel);
  }
  return [...found].sort();
}

// ---- Weakening, the same rules as the hook's: a skip or .only added, a snapshot rewritten, fewer tests or assertions,
// a strict matcher loosened, or an assertion that compares a value with itself.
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
const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;
// A line that asserts something, for counting changed assertions in a diff.
export const hasAssertion = (line: string): boolean => new RegExp(ASSERTS.source).test(line);

// Why this change weakens the test, or null when it doesn't. after null: the file was deleted.
export function weakens(before: string, after: string | null, rel = ''): string | null {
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

// ---- A change that keeps every count but edits what a test expects: Petal's check asks her (the hook lets it through).
export const CHANGED_EXPECTED = 'changed an expected value';
const EXPECTED_LINE = /\bexpect\s*\(|\bassert\b|\.(?:not\.)?to[A-Z]\w*\s*\(|\.should\b/;
const expectedLines = (text: string): string[] => text.split('\n').map((l) => l.trim()).filter((l) => EXPECTED_LINE.test(l));

// True when an assertion line, or a matcher line holding its expected value, is gone or edited; new ones alone don't count.
export function changesExpected(before: string, after: string): boolean {
  const left = new Map<string, number>();
  for (const line of expectedLines(after)) left.set(line, (left.get(line) ?? 0) + 1);
  return expectedLines(before).some((line) => {
    const n = left.get(line) ?? 0;
    if (n) left.set(line, n - 1);
    return n === 0;
  });
}

// The session that last changed a locked file: its last edit of it, or a shell line naming it, whichever is later.
// A touch this much before the file's last change still counts as the one that made it.
export const TOUCH_SLACK_MS = 5000;

// Touches older than the file's last change (changedAt) didn't make that change, so they don't count.
export function lastToucher(touches: readonly Touch[], rel: string, root: string, changedAt = 0, suite: SuiteRoot | null = null): string | null {
  let best: { at: number; sessionId: string } | null = null;
  const named = rel.startsWith(SUITE_ROOT) ? rel.slice(SUITE_ROOT.length) : rel;
  for (const t of touches) {
    const hit = t.kind === 'edit' ? lockKey(t.target, root, suite, t.cwd) === rel : t.target.includes(named);
    if (hit && t.at >= changedAt - TOUCH_SLACK_MS && (!best || t.at >= best.at)) best = { at: t.at, sessionId: t.sessionId };
  }
  return best?.sessionId ?? null;
}

export type IntegrityStep =
  | { kind: 'approve'; path: string }
  | { kind: 'restore'; path: string; by: AgentRole | 'main'; why: string }
  | { kind: 'unconfirmed'; path: string; why: string }
  | { kind: 'keep'; path: string };

// weakened and expectedChanged: against the approved copy
export interface FileNow { hash: string | null; weakened: string | null; expectedChanged?: boolean }

// For one locked file: any session's change that keeps the test whole is approved, unless it edits an expected value,
// which asks her whoever made it. One that deletes, skips or weakens it is put back when a Claude session made it; with
// no session seen (her editor, say) it waits for her. No approved copy yet: approved as it is.
export function integrityStep(rel: string, now: FileNow, approvedHash: string | undefined, toucher: string | null, sessions: LockManifest['sessions']): IntegrityStep {
  if (approvedHash === undefined) return now.hash === null ? { kind: 'keep', path: rel } : { kind: 'approve', path: rel };
  if (now.hash === approvedHash) return { kind: 'keep', path: rel };
  if (!now.weakened) return now.expectedChanged ? { kind: 'unconfirmed', path: rel, why: CHANGED_EXPECTED } : { kind: 'approve', path: rel };
  if (toucher === null) return { kind: 'unconfirmed', path: rel, why: now.weakened };
  return { kind: 'restore', path: rel, by: sessions[toucher]?.role ?? 'main', why: now.weakened };
}

// "A Claude session deleted a test. Restored." or the agent's name in its place; an unconfirmed change asks instead.
// Test weakenings; any other question is about runner config or a suite stage.
const TEST_WHYS = new Set(['deleted', 'skipped', 'focused', 'updated snapshots', 'removed a test', 'tautology', 'loosened an assertion', 'removed an assertion']);

export const restoredText = (flag: RestoredFlag, names: { tester: string; fixer: string }): string => {
  const shown = shownKey(flag.path);
  if (flag.by === 'unconfirmed' && flag.why === CHANGED_EXPECTED) return `${shown} changed an expected value. Keep it or restore the locked copy?`;
  if (flag.by === 'unconfirmed' && flag.why && !TEST_WHYS.has(flag.why)) return `${shown}: ${flag.why}. Keep it or restore the previous ${flag.stages ? 'command' : 'copy'}?`;
  if (flag.by === 'unconfirmed') return `${shown} ${flag.why ?? 'changed'} outside Claude. Keep it or restore the locked copy?`;
  const who = flag.by === 'fixer' ? names.fixer : flag.by === 'tester' ? names.tester : 'A Claude session';
  const WHAT: Record<string, string> = { deleted: 'deleted a test', skipped: 'skipped a test', focused: 'focused a test with .only', 'updated snapshots': 'updated snapshots', 'loosened an assertion': 'loosened an assertion', tautology: 'made an assertion compare a value with itself', 'removed a stage': 'removed a suite stage' };
  const what = WHAT[flag.why ?? ''] ?? 'weakened a test';
  return `${who} ${what}. Restored.`;
};

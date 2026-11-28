// Whether a run can be trusted: a suite that shrank is inconclusive, quarantined failures don't fail a stage, a failure's
// first commit, the command that reruns one test, and the rules for signing off a commit. Pure, so vitest covers it.
import { runStateOf, totalCount, type Counts, type PipelineRun, type Quarantine, type RunCommit, type StageResult, type TestCase, type TestChanges } from './testing';
import { hasAssertion, weakens } from './test-lock';
import { diffLines } from './line-diff';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const finishedStage = (s: StageResult): boolean => s.status !== 'waiting' && s.status !== 'running' && s.status !== 'skipped' && s.status !== 'stopped';
// The same stage by id, even when its command changed, so a narrowed command can't dodge the comparison.
const sameStage = (a: StageResult, b: StageResult): boolean => a.stageId === b.stageId;

// The same stage in the newest earlier run that finished it and wasn't inconclusive, so running a narrowed command
// twice never turns the second run green; before: newest first.
export function previousStage(stage: StageResult, before: readonly PipelineRun[]): StageResult | null {
  for (const run of before) {
    if (run.state === 'running') continue;
    const found = run.stages.find((s) => finishedStage(s) && s.status !== 'inconclusive' && sameStage(s, stage));
    if (found) return found;
  }
  return null;
}

// Why a passing stage can't count as green: no tests after a run that had some, or fewer than last time.
export function shrinkWhy(now: Counts, was: Counts): string | null {
  const [n, w] = [totalCount(now), totalCount(was)];
  if (!w || n >= w) return null;
  return n === 0 ? `No tests ran. The last run had ${w}.` : `${plural(w - n, 'fewer test')} than the last run`;
}

// A stage's tests when the report named every one (text output may name only the failures).
const fullList = (s: StageResult): StageResult['tests'] | null => (s.tests.length && s.tests.length === totalCount(s.counts) ? s.tests : null);

// Tests (file + name) the last run had and this one didn't run, when both named every test.
export function missingTests(now: StageResult, was: StageResult): StageResult['tests'] {
  const [n, w] = [fullList(now), fullList(was)];
  if (!n || !w) return [];
  const seen = new Set(n.map(testKey));
  return w.filter((t) => !seen.has(testKey(t)));
}

const missingWhy = (gone: StageResult['tests']): string | null =>
  (gone.length ? `${plural(gone.length, 'test')} from the last run didn’t run: ${gone.slice(0, 2).map((t) => t.name).join(', ')}${gone.length > 2 ? ', …' : ''}` : null);

// The newest earlier run of the whole suite that recorded the suite's size.
const previousSuiteRun = (before: readonly PipelineRun[]): PipelineRun | null =>
  before.find((r) => r.state !== 'running' && typeof r.suiteStages === 'number') ?? null;

// A finished run judged against the runs before it (newest first): passing stages that shrank, and a suite with fewer
// stages than last time, become inconclusive. A failed or stopped result is never changed.
export function judgeShrink(run: PipelineRun, before: readonly PipelineRun[]): PipelineRun {
  const stages = run.stages.map((stage) => {
    if (stage.status !== 'passed') return stage;
    const prev = previousStage(stage, before);
    const why = prev ? shrinkWhy(stage.counts, prev.counts) ?? missingWhy(missingTests(stage, prev)) : null;
    return why ? { ...stage, status: 'inconclusive' as const, inconclusive: why } : stage;
  });
  const prevSuite = typeof run.suiteStages === 'number' ? previousSuiteRun(before) : null;
  const fewer = prevSuite && typeof prevSuite.suiteStages === 'number' && (run.suiteStages as number) < prevSuite.suiteStages ? prevSuite.suiteStages - (run.suiteStages as number) : 0;
  let state = runStateOf(stages);
  const stageWhy = stages.find((s) => s.inconclusive)?.inconclusive;
  const why = fewer ? `${plural(fewer, 'fewer stage')} than the last run` : stageWhy;
  if (fewer && state === 'passed') state = 'inconclusive';
  return { ...run, stages, state, ...(state === 'inconclusive' && why ? { inconclusive: why } : {}) };
}

// ---- Quarantine: a test she set aside still shows its failure, but doesn't fail its stage.
export const testKey = (t: Pick<TestCase, 'file' | 'name'>): string => `${t.file}\u0000${t.name}`;

// Every failure quarantined (and the count matches the parsed failures): the stage passes, saying how many it set aside.
export function applyQuarantine(stage: StageResult, quarantined: ReadonlySet<string>): StageResult {
  if (stage.status !== 'failed' || !quarantined.size) return stage;
  const failing = stage.tests.filter((t) => t.status === 'failed');
  const held = failing.filter((t) => quarantined.has(testKey(t))).length;
  if (!held) return stage;
  const allHeld = held === failing.length && failing.length === stage.counts.failed;
  return { ...stage, quarantined: held, ...(allHeld ? { status: 'passed' as const } : {}) };
}

export function quarantineRun(run: PipelineRun, quarantined: ReadonlySet<string>): PipelineRun {
  if (!quarantined.size || run.state === 'running') return run;
  const stages = run.stages.map((s) => applyQuarantine(s, quarantined));
  return { ...run, stages, state: runStateOf(stages) };
}

// Unexpired quarantines' keys; an expired one fails its stage again.
export const activeQuarantine = (list: readonly Quarantine[], now = Date.now()): string[] => list.filter((q) => q.until > now).map((q) => q.key);
export const QUARANTINE_DAYS = 14;
export const QUARANTINE_MAX_DAYS = 90;
const DAY_MS = 86_400_000;

// A new quarantine: a reason is required; days defaults to 14 and is kept within 1 to 90.
export function newQuarantine(key: string, reason: string, by: string, days: number = QUARANTINE_DAYS, now = Date.now()): Quarantine | null {
  const why = reason.trim().slice(0, 300);
  if (!why) return null;
  const span = Number.isFinite(days) ? Math.min(QUARANTINE_MAX_DAYS, Math.max(1, Math.round(days))) : QUARANTINE_DAYS;
  return { key, reason: why, by, at: now, until: now + span * DAY_MS };
}

// Older builds kept bare keys: each becomes a quarantine from now, so it still expires.
export function migrateQuarantine(list: readonly Quarantine[], legacy: readonly string[], by: string, now = Date.now()): Quarantine[] {
  const fresh = legacy.filter((key) => !list.some((q) => q.key === key)).map((key) => ({ key, reason: 'Set aside before reasons were asked for', by, at: now, until: now + QUARANTINE_DAYS * DAY_MS }));
  return [...list, ...fresh];
}

// ---- Commits.
export const shortSha = (sha: string): string => sha.slice(0, 7);
export const commitText = (c: RunCommit | undefined): string => (c ? `${shortSha(c.sha)}${c.dirty ? ' + edits' : ''}` : '');

// Where a failing test's current streak of failures began: the oldest failing run since it last passed. runs: newest first.
export function firstFailure(runs: readonly PipelineRun[], test: Pick<TestCase, 'file' | 'name'>): PipelineRun | null {
  const key = testKey(test);
  let first: PipelineRun | null = null;
  for (const run of runs) {
    if (run.state === 'running') continue;
    const seen = run.stages.flatMap((s) => s.tests).find((t) => testKey(t) === key);
    if (!seen) continue;
    if (seen.status !== 'failed') break;
    first = run;
  }
  return first;
}

// "first failed at abc1234 · Settings screen"; empty when the run kept no commit.
export function firstFailureText(run: PipelineRun | null): string {
  if (!run?.commit) return '';
  const who = run.by === 'claude' ? run.sessionName ?? 'a Claude session' : 'your run';
  return `first failed at ${shortSha(run.commit.sha)} · ${who}`;
}

// ---- Rerun one test with no agent: the stage's own command, narrowed to the test.
const quote = (arg: string): string => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`);
const regexEscape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const looksLikePath = (file: string): boolean => /\.[a-z0-9]+$/i.test(file);
const titleOf = (name: string): string => name.split(/\s+[>›]\s+/).pop()?.replace(/^\[[^\]]+\]\s*/, '').trim() ?? name;

// null when the runner can't be narrowed to one test. viaNpm: an npm script, so extra arguments go after "--".
export function rerunCommand(runner: string | null, stageCommand: string, test: Pick<TestCase, 'name' | 'file' | 'line' | 'source'>, viaNpm = false): string | null {
  const file = test.source ?? (looksLikePath(test.file) ? test.file : null);
  const title = titleOf(test.name);
  let args: string;
  switch (runner) {
    case 'vitest':
    case 'jest':
      args = `-t ${quote(regexEscape(title))}${file ? ` ${quote(file)}` : ''}`;
      break;
    case 'playwright':
      args = file && test.line ? quote(`${file}:${test.line}`) : `-g ${quote(regexEscape(title))}`;
      break;
    case 'pytest':
      args = file ? quote(`${file}::${test.name.split(/\s+[>›]\s+/).join('::')}`) : `-k ${quote(title)}`;
      break;
    default:
      return null;
  }
  const separator = viaNpm && !/\s--(\s|$)/.test(stageCommand) ? ' --' : '';
  return `${stageCommand.trimEnd()}${separator} ${args}`;
}

// ---- Sign-off: a record that this commit was tested, refused while any stage fails or is inconclusive.
export interface SignOffStage { name: string; status: string; runId: string | null; commit: string | null }
// A flaky or quarantined test she must tick before signing off.
export interface SignOffConfirm { key: string; label: string; kind: 'flaky' | 'quarantined' }
export interface SignOff {
  sha: string;
  dirty: boolean | null;
  at: number;
  by: string; // the OS user name
  stages: SignOffStage[];
  manual: { ticked: number; total: number };
  scenarios: string[]; // the scenario set accepted
  confirmed?: string[]; // flaky and quarantined tests she ticked, as testKey()s
}
export const SIGNOFFS_NAME = 'signoffs.json'; // in the suite's folder in Petal
export const SIGNOFFS_KEPT = 50;

const NOT_RUN = new Set(['not run', 'stopped']);

// Refused with no commit, while any stage fails, is inconclusive or never ran, or a flaky or quarantined test isn't ticked.
// mustConfirm: the flaky and quarantined testKey()s; confirmed: the ones she ticked.
export function signOffRefusal(stages: readonly SignOffStage[], commit: RunCommit | null, mustConfirm: readonly string[] = [], confirmed: readonly string[] = []): string | null {
  if (!commit) return 'Petal can’t read this checkout’s commit, so there is nothing to sign off.';
  if (!stages.some((s) => s.runId)) return 'Run the suite first. There is nothing to sign off yet.';
  const bad = stages.filter((s) => s.status === 'failed' || s.status === 'inconclusive');
  if (bad.length) return `Can’t sign off while ${bad.map((s) => s.name).join(', ')} ${bad.length === 1 ? 'is' : 'are'} failing or inconclusive.`;
  const unrun = stages.filter((s) => NOT_RUN.has(s.status));
  if (unrun.length) return `Can’t sign off: ${unrun.map((s) => s.name).join(', ')} ${unrun.length === 1 ? 'hasn’t' : 'haven’t'} run. Run every stage first.`;
  const ticked = new Set(confirmed);
  const left = mustConfirm.filter((k) => !ticked.has(k)).length;
  return left ? `Tick each flaky and quarantined test to confirm you checked it. ${plural(left, 'test')} left.` : null;
}

export const signOffText = (s: SignOff, when: string): string => `Signed off ${shortSha(s.sha)}${s.dirty ? ' + edits' : ''} by ${s.by} · ${when}`;

export function readSignOffs(raw: unknown): SignOff[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is SignOff => typeof s === 'object' && s !== null && typeof (s as SignOff).sha === 'string' && typeof (s as SignOff).at === 'number' && Array.isArray((s as SignOff).stages)).slice(0, SIGNOFFS_KEPT);
}

// ---- Test files a run changed since the run before: how many assertions moved and what weakened.
export interface TestFileChange { file: string; before: string | null; after: string | null }

export function summarizeTestChanges(changes: readonly TestFileChange[]): TestChanges {
  let assertions = 0;
  const flags = new Set<string>();
  for (const c of changes) {
    const lines = diffLines(c.before ?? '', c.after ?? '');
    const removed = lines.filter((l) => l.op === '-' && hasAssertion(l.text)).length;
    const added = lines.filter((l) => l.op === '+' && hasAssertion(l.text)).length;
    assertions += Math.max(removed, added);
    const why = c.before === null ? null : weakens(c.before, c.after, c.file);
    if (why && why !== 'deleted' && BADGE_FLAGS.has(why)) flags.add(BADGE_WORD[why] ?? why);
  }
  return { files: changes.map((c) => c.file), assertions, flags: [...flags] };
}

const BADGE_FLAGS = new Set(['focused', 'loosened an assertion', 'updated snapshots', 'skipped', 'removed a test', 'removed an assertion', 'tautology']);
const BADGE_WORD: Record<string, string> = { 'loosened an assertion': 'loosened' };

// The history badge: what weakened, else "Claude changed 3 assertions", else how many test files changed.
export function testChangesText(run: Pick<PipelineRun, 'by' | 'testChanges'>): string | null {
  const c = run.testChanges;
  if (!c || (!c.files.length && !c.flags.length)) return null;
  if (c.flags.length) return c.flags.join(' · ');
  if (c.assertions) return `${run.by === 'claude' ? 'Claude' : 'You'} changed ${plural(c.assertions, 'assertion')}`;
  return `${plural(c.files.length, 'test file')} changed`;
}

// A command that rewrites snapshots: the run is flagged even when no file shows it yet.
export const updatesSnapshots = (command: string): boolean =>
  /(?:^|\s)(?:-u|--update|--updateSnapshot|--update-snapshots)(?=\s|=|$)/.test(command) && /\b(?:vitest|jest|playwright|npm|pnpm|yarn|bun)\b/.test(command);

// What Rerun this test sends: enough to narrow the stage's command to it.
export type RerunTest = Pick<TestCase, 'name' | 'file' | 'line' | 'source'>;

// "Move tests into the repo": each test in the suite folder and where it would land; never written over.
export interface MovePlan { files: { from: string; to: string; exists: boolean }[] }

// Each suite stage's newest finished result in these runs (newest first), as a sign-off records it.
export function latestStages(stages: readonly { id: string; name: string }[], runs: readonly PipelineRun[]): SignOffStage[] {
  return stages.map((config) => {
    for (const run of runs) {
      if (run.state === 'running') continue;
      const stage = run.stages.find((s) => s.stageId === config.id && s.status !== 'waiting' && s.status !== 'skipped');
      if (stage) return { name: config.name, status: stage.status, runId: run.id, commit: run.commit?.sha ?? null };
    }
    return { name: config.name, status: 'not run', runId: null, commit: null };
  });
}

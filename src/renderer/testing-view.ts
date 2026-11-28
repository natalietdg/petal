// The Testing tab's pieces, built from data: a suite's stage strip, a stage's grouped results, history with its trend,
// and what the project tests with. testing.ts owns the state and wires the handlers passed in here.
import { el } from './dom';
import { groupByFile, lastPathPart, noPerTestResults, passRate, type SuiteRun, type StageConfig, type StackItem, type StageResult, type StageStatus, type TestCase } from '../shared/testing';
import { chartRuns, resultText, runDuration, runTitle, runWhy, shortCommand, type HistoryDay, type RunRow } from '../shared/testing-history';
import { commitText, testChangesText, testKey } from '../shared/testing-trust';

const TREND_RUNS = 20;
const STATUS_WORD: Record<StageStatus, string> = { waiting: 'Not run', running: 'Running', passed: 'Passed', failed: 'Failed', skipped: 'Skipped', stopped: 'Stopped', inconclusive: 'Inconclusive' };
const EXPECTED_LINES = 40; // a longer expected/received block opens with Show all

export function duration(ms: number | null): string {
  if (ms === null) return '';
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
  return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`;
}

export function when(at: number, now = Date.now()): string {
  const minutes = Math.round((now - at) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export const byLabel = (run: SuiteRun): string => (run.by === 'claude' ? 'by Claude' : run.trigger === 'auto' ? 'auto, after Claude’s turn' : 'by you');

// A status dot; with a label it is read out, else hidden from screen readers.
export function statusDot(status: string, label?: string): HTMLElement {
  const node = el('span', `tst-dot is-${status}`);
  if (label) {
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', label);
  } else node.setAttribute('aria-hidden', 'true');
  return node;
}

// ---- The suite: stage chips left to right, joined by a line.
export interface StripHandlers { select: (stageId: string) => void; runStage: (stageId: string) => void }

export function suiteStrip(suite: { stages: StageConfig[] }, resultOf: (stageId: string) => StageResult | null, selected: string | null, handlers: StripHandlers, busy: boolean): HTMLElement {
  const list = el('ol', 'tst-suite-strip');
  list.setAttribute('aria-label', 'Suite stages');
  suite.stages.forEach((stage, i) => {
    const result = resultOf(stage.id);
    const status: StageStatus = result?.status ?? 'waiting';
    const item = el('li', `tst-stage-item is-${status}`);
    const chip = el('button', 'tst-stage');
    chip.type = 'button';
    chip.dataset.stage = stage.id;
    chip.setAttribute('aria-pressed', String(stage.id === selected));
    chip.title = stage.command;
    const meta = [STATUS_WORD[status], duration(result?.durationMs ?? null), result?.inconclusive ?? (result && (result.counts.failed || result.counts.passed) ? `${result.counts.failed ? `${result.counts.failed} failed` : `${result.counts.passed} passed`}` : '')].filter(Boolean).join(' · ');
    chip.append(statusDot(status), el('span', 'tst-stage-text'));
    chip.lastElementChild?.append(el('span', 'tst-stage-name', stage.name), el('span', 'tst-stage-meta', meta));
    chip.setAttribute('aria-label', `Stage ${i + 1}, ${stage.name}: ${meta}`);
    chip.addEventListener('click', () => handlers.select(stage.id));
    const alone = el('button', 'tst-stage-run', 'Run');
    alone.type = 'button';
    alone.disabled = busy;
    alone.setAttribute('aria-label', `Run ${stage.name} alone`);
    alone.title = `Run only ${stage.name}: ${stage.command}`;
    alone.addEventListener('click', () => handlers.runStage(stage.id));
    item.append(chip, alone);
    list.append(item);
  });
  return list;
}

// ---- One stage's results: a summary bar, then groups by file with failures first and open.
// fixer: this task's bug fix agent; session: pasted into this tab's Claude, as before.
export type FixWhere = 'fixer' | 'session';
export interface ResultHandlers {
  fixTest: (stage: StageResult, test: TestCase, where: FixWhere) => void;
  fixStage: (stage: StageResult, where: FixWhere) => void;
  fixEstimate?: (stage: StageResult) => string | null;
  openFile?: (file: string, line: number | null) => void; // file:line and traces, through main's open-file
  rerun?: (stage: StageResult, test: TestCase) => void; // only for a suite stage's test
  firstFailed?: (test: TestCase) => string; // "first failed at abc1234 · session X"
  quarantined?: ReadonlySet<string>;
}

// The send to the bug fix agent, with the paste into this session as a small link beside it.
function fixActions(label: string, title: string, fix: (where: FixWhere) => void, stage: boolean, estimate: string | null = null): HTMLElement {
  const box = el('div', `tst-fix-actions${stage ? ' is-stage' : ''}`);
  const send = el('button', `tst-fix${stage ? ' tst-fix-stage' : ''}`, label);
  send.type = 'button';
  send.title = title;
  send.addEventListener('click', () => fix('fixer'));
  const here = el('button', 'tst-link tst-ask-here', 'Ask in this session instead');
  here.type = 'button';
  here.title = 'Paste the failure into the Claude in this tab';
  here.addEventListener('click', () => fix('session'));
  box.append(send, here);
  if (estimate) box.append(el('p', 'tst-estimate tst-fix-estimate', estimate));
  return box;
}

function summaryBar(stage: StageResult, run: SuiteRun, handlers: ResultHandlers): HTMLElement {
  const bar = el('div', `tst-sumbar is-${stage.status}`);
  const counts = el('div', 'tst-counts');
  const pill = (n: number, word: string, cls: string) => { const p = el('span', `tst-count ${cls}`); p.append(el('strong', null, String(n)), ` ${word}`); return p; };
  const bare = noPerTestResults(stage.counts);
  if (!bare) counts.append(pill(stage.counts.passed, 'passed', 'is-passed'), pill(stage.counts.failed, 'failed', 'is-failed'), pill(stage.counts.skipped, 'skipped', 'is-skipped'));
  if (stage.counts.flaky) counts.append(pill(stage.counts.flaky, 'flaky', 'is-flaky'));
  if (stage.quarantined) counts.append(pill(stage.quarantined, 'quarantined', 'is-quarantined'));
  const word = bare && stage.status === 'passed' ? 'Passed (no per-test results)' : STATUS_WORD[stage.status];
  const facts = el('p', 'tst-facts');
  facts.append(el('span', 'tst-status-word', word), ...[duration(stage.durationMs), when(run.startedAt), byLabel(run), commitText(run.commit) && `at ${commitText(run.commit)}`].filter(Boolean).map((t) => el('span', null, t)));
  const command = el('code', 'tst-command', stage.command);
  bar.append(...(bare ? [] : [counts]), facts, command);
  if (stage.inconclusive) bar.append(el('p', 'tst-inconclusive', `Not green: ${stage.inconclusive.replace(/\.$/, '')}.`));
  if (stage.status === 'failed') bar.append(fixActions('Send to bug fix agent', 'Send the failing tests and their output to this task’s bug fix agent', (where) => handlers.fixStage(stage, where), true, handlers.fixEstimate?.(stage) ?? null));
  return bar;
}

const smallButton = (label: string, cls: string, title: string, onClick: () => void): HTMLButtonElement => {
  const b = el('button', `tst-link ${cls}`, label);
  b.type = 'button';
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
};

// "src/auth.test.ts:13", which opens the file; the class-named group's real file when the reporter gave one.
function locationButton(test: TestCase, open: (file: string, line: number | null) => void): HTMLElement | null {
  const file = test.source ?? (/\.[a-z0-9]+$/i.test(test.file) ? test.file : null);
  if (!file) return null;
  const where = `${file}${test.line ? `:${test.line}` : ''}`;
  const b = smallButton(where, 'tst-where', `Open ${file} in your editor`, () => open(file, test.line ?? null));
  b.setAttribute('aria-label', `Open ${where}`);
  return b;
}

// The expected/received block, whole; a long one shows its first lines until Show all.
function expectedBlock(text: string, name: string): HTMLElement {
  const box = el('div', 'tst-expected');
  const lines = text.split('\n');
  const pre = el('pre', 'tst-failure tst-expected-text');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', `Expected and received for ${name}`);
  const code = el('code', null, lines.length > EXPECTED_LINES ? lines.slice(0, EXPECTED_LINES).join('\n') : text);
  pre.append(code);
  box.append(pre);
  if (lines.length > EXPECTED_LINES) {
    const all = smallButton(`Show all ${lines.length} lines`, 'tst-show-all', 'Show the whole expected and received block', () => { code.textContent = text; all.remove(); });
    box.append(all);
  }
  return box;
}

function testRow(stage: StageResult, test: TestCase, handlers: ResultHandlers): HTMLElement {
  const row = el('li', `tst-row is-${test.status}`);
  const line = el('div', 'tst-row-line');
  line.append(statusDot(test.status, test.status), el('span', 'tst-row-name', test.name), el('span', 'tst-row-time', duration(test.durationMs)));
  if (handlers.quarantined?.has(testKey(test))) line.append(el('span', 'tst-tag is-quarantined', 'Quarantined'));
  if (test.status === 'flaky') line.append(el('span', 'tst-tag is-flaky', 'Flaky'));
  row.append(line);
  if (test.status === 'failed') {
    const open = handlers.openFile;
    const where = open ? locationButton(test, open) : null;
    const first = handlers.firstFailed?.(test) ?? '';
    if (where || first) {
      const head = el('p', 'tst-row-where');
      if (where) head.append(where);
      if (first) head.append(el('span', 'tst-first-failed', first));
      row.append(head);
    }
    if (test.expected) row.append(expectedBlock(test.expected, test.name));
    if (test.failure && !test.expected) {
      const pre = el('pre', 'tst-failure');
      pre.append(el('code', null, test.failure));
      pre.tabIndex = 0;
      pre.setAttribute('aria-label', `Failure output for ${test.name}`);
      row.append(pre);
    }
    const tools = el('div', 'tst-row-tools');
    const rerun = handlers.rerun;
    if (rerun && stage.stageId) tools.append(smallButton('Rerun this test', 'tst-rerun', 'Run just this test in a new tab, with no agent', () => rerun(stage, test)));
    const trace = test.attachments?.find((a) => a.name === 'trace');
    if (trace && open) tools.append(smallButton('Open trace', 'tst-trace', trace.path, () => open(trace.path, null)));
    if (tools.childElementCount) row.append(tools);
    if (test.failure && test.expected) {
      const more = el('details', 'tst-full-failure');
      const pre = el('pre', 'tst-failure');
      pre.append(el('code', null, test.failure));
      more.append(el('summary', null, 'Full output'), pre);
      row.append(more);
    }
    row.append(fixActions('Send this test to bug fix agent', 'Send this test and its failure to this task’s bug fix agent', (where) => handlers.fixTest(stage, test, where), false));
  }
  return row;
}

export function stageResults(stage: StageResult | null, run: SuiteRun | null, handlers: ResultHandlers): HTMLElement {
  const box = el('div', 'tst-results-body');
  if (!stage || !run) {
    box.append(el('p', 'tst-empty', 'This stage hasn’t run yet. Run it alone or run the whole suite.'));
    return box;
  }
  box.append(summaryBar(stage, run, handlers));
  if (stage.status === 'running' || stage.status === 'waiting') box.append(el('p', 'tst-empty', stage.status === 'running' ? 'Running in its tab. Results show here when the stage ends.' : 'Waiting for the stages before it.'));
  const groups = groupByFile(stage.tests);
  for (const group of groups) {
    const details = el('details', `tst-group${group.failed ? ' is-failed' : ''}`);
    details.open = group.failed;
    const summary = el('summary', 'tst-group-head');
    const tally = [group.counts.failed && `${group.counts.failed} failed`, group.counts.passed && `${group.counts.passed} passed`, group.counts.skipped && `${group.counts.skipped} skipped`].filter(Boolean).join(' · ');
    const file = el('span', 'tst-group-file', lastPathPart(group.file));
    file.title = group.file;
    summary.append(statusDot(group.failed ? 'failed' : group.counts.passed ? 'passed' : 'skipped'), file, el('span', 'tst-group-tally', tally));
    const rows = el('ul', 'tst-rows');
    for (const test of group.tests) rows.append(testRow(stage, test, handlers));
    details.append(summary, rows);
    box.append(details);
  }
  // A typecheck or lint failure has no tests, only output.
  if (!groups.some((g) => g.failed) && stage.status === 'failed' && stage.output) {
    const pre = el('pre', 'tst-failure tst-stage-output');
    pre.tabIndex = 0;
    pre.setAttribute('aria-label', `${stage.name} output`);
    pre.append(el('code', null, stage.output));
    box.append(el('h4', 'tst-sub', 'Output'), pre);
  }
  return box;
}

// ---- History: pass rate and seconds per stage for the last runs with results, oldest left; then the run list.
const axisTime = (ms: number): string => (ms >= 60000 ? `${Math.round(ms / 60000)}m` : `${Math.round(ms / 1000)}s`); // whole minutes or seconds, for the chart's axis

export function trend(allRuns: SuiteRun[], stageIds: string[], stageNames: string[] = []): HTMLElement {
  const recent = chartRuns(allRuns, TREND_RUNS).reverse();
  const box = el('div', 'tst-trend');
  box.setAttribute('role', 'img');
  const passed = recent.filter((r) => r.state === 'passed').length;
  const timed = recent.filter((r) => runDuration(r) !== null).length;
  const inconclusive = recent.filter((r) => r.state === 'inconclusive').length;
  box.setAttribute('aria-label', `Last ${recent.length} runs: ${passed} passed, ${inconclusive ? `${inconclusive} inconclusive, ` : ''}${recent.length - passed - inconclusive} failed; ${timed} with a time`);
  const rate = el('div', 'tst-bars');
  const times = el('div', 'tst-bars tst-durations');
  const longest = Math.max(1, ...recent.map((r) => runDuration(r) ?? 0));
  let other = false;
  for (const run of recent) {
    const bar = el('span', `tst-bar is-${run.state}`);
    const pct = Math.round(passRate(run) * 100);
    bar.style.height = `${Math.max(10, pct)}%`;
    bar.title = `${pct}% passed · ${when(run.startedAt)} · ${runTitle(run)} · ${resultText(run)}`;
    rate.append(bar);
    const stack = el('span', 'tst-stack');
    for (const stage of run.stages) {
      const index = stageIds.indexOf(stage.stageId ?? '');
      if (index < 0) other = true;
      const part = el('span', `tst-part ${index < 0 ? 'tone-other' : `tone-${index % 5}`}`);
      part.style.height = `${((stage.durationMs ?? 0) / longest) * 100}%`;
      part.title = `${stage.stageId ? stage.name : shortCommand(stage.command)} ${duration(stage.durationMs) || 'no time'}`;
      stack.append(part);
    }
    times.append(stack);
  }
  const axis = (text: string) => el('span', 'tst-axis', text);
  const rateRow = el('div', 'tst-chart');
  const scale = el('span', 'tst-axis tst-axis-scale'); // the scale's ends, not a value: each bar's own rate is in its title
  scale.append(el('span', null, '100%'), el('span', null, '0%'));
  scale.setAttribute('aria-hidden', 'true');
  rateRow.append(rate, scale);
  const timeRow = el('div', 'tst-chart');
  timeRow.append(times, axis(timed ? axisTime(longest) : ''));
  box.append(
    el('span', 'tst-trend-label', `Pass rate per run, 0 to 100% · last ${recent.length} runs`), rateRow,
    el('span', 'tst-trend-label', `Stage time · seconds per stage, last ${recent.length} runs`), timeRow,
  );
  const legend = el('ul', 'tst-legend');
  legend.setAttribute('aria-hidden', 'true'); // the bars' titles and the run list carry the same facts
  const key = (tone: string, name: string) => { const item = el('li'); item.append(el('span', `tst-key ${tone}`), name); legend.append(item); };
  stageNames.forEach((name, i) => key(`tone-${i % 5}`, name));
  if (other) key('tone-other', 'Other commands');
  if (legend.childElementCount) box.append(legend);
  return box;
}

export interface HistoryHandlers {
  choose: (id: string) => void;
  toggle: (key: string) => void;
  extra?: (row: RunRow) => HTMLElement | null;
  showChanges?: (run: SuiteRun) => void; // the changed test files, in the diff viewer
  firstFailed?: (run: SuiteRun) => string;
}

// "Claude changed 3 assertions", or what weakened: opens the run's test diff.
function changesBadge(run: SuiteRun, show: (run: SuiteRun) => void): HTMLElement | null {
  const text = testChangesText(run);
  if (!text) return null;
  const weak = Boolean(run.testChanges?.flags.length);
  const b = el('button', `tst-changes${weak ? ' is-weak' : ''}`, text);
  b.type = 'button';
  b.dataset.changes = run.id;
  b.title = run.testChanges?.files.join('\n') ?? '';
  b.setAttribute('aria-label', `${text}: show the test changes`);
  b.addEventListener('click', () => show(run));
  return b;
}

function runButton(row: RunRow, selectedId: string | null, choose: (id: string) => void, handlers: HistoryHandlers): HTMLElement {
  const { run } = row;
  const button = el('button', `tst-run${run.state === 'failed' ? ' is-failed' : ''}${run.state === 'inconclusive' ? ' is-inconclusive' : ''}`);
  button.type = 'button';
  button.dataset.run = run.id;
  button.setAttribute('aria-pressed', String(row.repeats.some((r) => r.id === selectedId)));
  button.title = run.stages.map((s) => s.command).join('\n');
  const top = el('span', 'tst-run-top');
  top.append(statusDot(run.state), el('span', 'tst-run-name', row.title), el('span', `tst-by${run.by === 'claude' ? ' is-claude' : ''}`, row.by));
  button.append(top);
  if (row.why) button.append(el('span', 'tst-run-why', row.why));
  const result = el('span', 'tst-run-meta');
  const repeat = row.repeats.length > 1 ? `×${row.repeats.length} · last ` : '';
  result.append(el('span', 'tst-run-result', row.result), ...[duration(row.durationMs), `${repeat}${when(run.startedAt)}`, commitText(run.commit)].filter(Boolean).map((t) => el('span', null, ` · ${t}`)));
  button.append(result);
  if (row.change.length) button.append(el('span', 'tst-run-change', row.change.join(' · ')));
  if (row.failing && !row.change.some((c) => c.includes('newly failing'))) button.append(el('span', 'tst-run-failing', `Failing: ${row.failing}`));
  const first = run.state === 'failed' ? handlers.firstFailed?.(run) ?? '' : '';
  if (first) button.append(el('span', 'tst-run-first', first));
  button.addEventListener('click', () => choose(run.id));
  return button;
}

// Days newest first; a run repeated with the same result is one row that opens to its repeats.
export function historyList(days: HistoryDay[], selectedId: string | null, expanded: ReadonlySet<string>, handlers: HistoryHandlers): HTMLElement {
  const box = el('div', 'tst-runs-box');
  for (const day of days) {
    box.append(el('h4', 'tst-day', day.label));
    const list = el('ul', 'tst-runs');
    list.setAttribute('aria-label', `Runs ${day.label.toLowerCase()}, newest first`);
    for (const row of day.rows) {
      const item = el('li');
      if (row.kind === 'other') {
        const key = `other:${day.label}`;
        const open = expanded.has(key);
        const toggle = el('button', 'tst-other', `${row.runs.length} other command${row.runs.length === 1 ? '' : 's'}, no test results`);
        toggle.type = 'button';
        toggle.dataset.toggle = key;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.addEventListener('click', () => handlers.toggle(key));
        item.append(toggle);
        if (open) {
          const names = el('ul', 'tst-other-list');
          for (const command of row.commands) names.append(el('li', null, command));
          item.append(names);
        }
        list.append(item);
        continue;
      }
      item.append(runButton(row, selectedId, handlers.choose, handlers));
      const badge = handlers.showChanges ? changesBadge(row.run, handlers.showChanges) : null; // beside the row, not inside its button
      if (badge) item.append(badge);
      const extra = handlers.extra?.(row); // a Claude session's distillation, under its newest row
      if (extra) item.append(extra);
      if (row.repeats.length > 1) {
        const key = `repeat:${row.run.id}`;
        const open = expanded.has(key);
        const more = el('button', 'tst-link tst-repeats', open ? 'Hide repeats' : `Show all ${row.repeats.length}`);
        more.type = 'button';
        more.dataset.toggle = key;
        more.setAttribute('aria-expanded', String(open));
        more.addEventListener('click', () => handlers.toggle(key));
        item.append(more);
        if (open) {
          const repeats = el('ul', 'tst-repeat-list');
          for (const run of row.repeats.slice(1)) {
            const sub = el('li');
            const b = el('button', 'tst-run tst-run-sub');
            b.type = 'button';
            b.dataset.run = run.id;
            b.setAttribute('aria-pressed', String(run.id === selectedId));
            const why = runWhy(run);
            b.append(el('span', 'tst-run-meta', [when(run.startedAt), duration(runDuration(run)), why !== row.why ? why : ''].filter(Boolean).join(' · ')));
            b.addEventListener('click', () => handlers.choose(run.id));
            sub.append(b);
            repeats.append(sub);
          }
          item.append(repeats);
        }
      }
      list.append(item);
    }
    box.append(list);
  }
  return box;
}

// ---- What the project tests with, each with where it was found; skills and agents can go into the reply box.
const KIND_WORD: Record<StackItem['kind'], string> = { unit: 'Tests', e2e: 'End to end', mobile: 'Mobile', load: 'Load', lint: 'Checks', ci: 'CI', skill: 'Skill', agent: 'Agent', command: 'Command' };

export function stackList(stack: StackItem[], insert: (item: StackItem) => void): HTMLElement {
  const box = el('div', 'tst-stack-list');
  const tools = stack.filter((s) => !s.insert);
  const skills = stack.filter((s) => s.insert);
  const section = (title: string, items: StackItem[], empty: string) => {
    box.append(el('h4', 'tst-sub', title));
    if (!items.length) { box.append(el('p', 'tst-muted', empty)); return; }
    const list = el('ul', 'tst-tools');
    for (const item of items) {
      const row = el('li', 'tst-tool');
      const head = el('div', 'tst-tool-head');
      head.append(el('span', 'tst-tool-name', item.label), el('span', 'tst-kind', KIND_WORD[item.kind]));
      row.append(head);
      if (item.detail) row.append(el('p', 'tst-tool-detail', item.detail));
      row.append(el('p', 'tst-found', `found in ${item.foundIn}`));
      if (item.insert) {
        const add = el('button', 'tst-insert', 'Use in reply');
        add.type = 'button';
        add.dataset.insert = item.insert.trim();
        add.setAttribute('aria-label', `Put ${item.insert.trim()} in the reply box`);
        add.addEventListener('click', () => insert(item));
        row.append(add);
      }
      list.append(row);
    }
    box.append(list);
  };
  section('Tools', tools, 'No test tools found in this project’s files.');
  section('Skills and agents', skills, 'No testing skills or agents in your Claude folder or this project.');
  return box;
}

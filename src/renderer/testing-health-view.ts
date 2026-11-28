// Suite health in the Testing tab: flaky, never-failing, slowest and duplicate-looking tests from the run history,
// and a fast core stage to run first. Recommendations only; nothing here deletes or skips a test.
import { el } from './dom';
import { duration, when } from './testing-view';
import { testLabel } from '../shared/testing-history';
import { QUARANTINE_DAYS, QUARANTINE_MAX_DAYS, activeQuarantine, testKey } from '../shared/testing-trust';
import { CORE_STAGE_ID, STEADY_RUNS, type SuiteHealth } from '../shared/suite-health';
import type { Quarantine } from '../shared/testing';

export interface HealthHandlers { addCore: (command: string) => void; quarantine?: (key: string, on: boolean, reason?: string, days?: number) => void }

type HealthRow = { name: string; meta: string; tone?: string; key?: string; action?: { label: string; aria: string; run: (row: HTMLElement) => void } };

// The open Quarantine form, kept across the panel's redraws so a poll never wipes what she typed.
let draft: { key: string; reason: string; days: string; focused: boolean } | null = null;

function group(title: string, hint: string, rows: HealthRow[]): HTMLElement | null {
  if (!rows.length) return null;
  const box = el('section', 'tst-health-group');
  box.setAttribute('aria-label', title);
  const head = el('h4', 'tst-sub tst-health-head');
  head.append(el('span', null, title), el('span', 'tst-crit-count', String(rows.length)));
  const list = el('ul', 'tst-health-list');
  for (const row of rows) {
    const item = el('li', `tst-health-row${row.tone ? ` is-${row.tone}` : ''}`);
    item.append(el('span', 'tst-health-name', row.name), el('span', 'tst-health-meta', row.meta));
    if (row.action) {
      const { label, aria, run } = row.action;
      const b = el('button', 'tst-link tst-health-action', label);
      b.type = 'button';
      b.setAttribute('aria-label', aria);
      b.addEventListener('click', () => run(item));
      item.append(b);
      if (row.key && draft?.key === row.key) run(item); // a redraw keeps her open form
    }
    list.append(item);
  }
  box.append(head, el('p', 'tst-muted tst-health-hint', hint), list);
  return box;
}

// "src/a.test.ts\0auth > rejects" -> "a.test.ts › rejects", for a quarantined test that may no longer run.
const keyLabel = (key: string): string => { const [file = '', name = ''] = key.split('\u0000'); return testLabel({ file, name }); };
const day = (at: number): string => new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

// "flaky on CI · natalie · 2 days ago · until Dec 7", or "Expired Dec 7 · fails again".
export const quarantineMeta = (q: Quarantine, now = Date.now()): string =>
  [q.reason, q.by, when(q.at), q.until > now ? `until ${day(q.until)}` : `Expired ${day(q.until)} · fails again`].filter(Boolean).join(' · ');

// Quarantine asks why and for how long before it sets a test aside; the form replaces the row's button.
function quarantineForm(row: HTMLElement, key: string, label: string, done: (reason: string, days: number) => void): void {
  if (row.querySelector('.tst-quarantine-form')) return;
  if (draft?.key !== key) draft = { key, reason: '', days: String(QUARANTINE_DAYS), focused: true };
  const state = draft;
  const form = el('form', 'tst-quarantine-form');
  const reason = el('input', 'tst-quarantine-reason');
  reason.type = 'text';
  reason.required = true;
  reason.maxLength = 300;
  reason.placeholder = 'Why set it aside?';
  reason.setAttribute('aria-label', `Why quarantine ${label}`);
  const days = el('input', 'tst-quarantine-days');
  days.type = 'number';
  days.min = '1';
  days.max = String(QUARANTINE_MAX_DAYS);
  days.value = state.days;
  reason.value = state.reason;
  days.setAttribute('aria-label', 'Days until it fails again');
  const save = el('button', 'tst-button tst-quarantine-save', 'Quarantine');
  save.type = 'submit';
  save.disabled = !state.reason.trim();
  const cancel = el('button', 'tst-link tst-quarantine-cancel', 'Cancel');
  cancel.type = 'button';
  reason.addEventListener('input', () => { state.reason = reason.value; save.disabled = !reason.value.trim(); });
  days.addEventListener('input', () => { state.days = days.value; });
  reason.addEventListener('focus', () => { state.focused = true; });
  reason.addEventListener('blur', () => { state.focused = false; });
  cancel.addEventListener('click', () => { draft = null; form.remove(); row.querySelector<HTMLElement>('.tst-health-action')?.focus(); });
  form.addEventListener('submit', (event) => { event.preventDefault(); if (reason.value.trim()) { draft = null; done(reason.value.trim(), Number(days.value) || QUARANTINE_DAYS); } });
  form.append(reason, days, el('span', 'tst-muted', 'days'), save, cancel);
  row.append(form);
  if (state.focused) setTimeout(() => { if (reason.isConnected) { reason.focus(); reason.setSelectionRange(reason.value.length, reason.value.length); } });
}

export function healthPanel(health: SuiteHealth, stages: readonly { id: string; command: string }[], handlers: HealthHandlers, busy: boolean, quarantine: readonly Quarantine[] = []): HTMLElement {
  const box = el('div', 'tst-health');
  if (!health.runsRead) {
    box.append(el('p', 'tst-muted', 'No runs yet. Suite health reads your runs and Claude’s once there are some.'));
    return box;
  }
  box.append(el('p', 'tst-muted tst-health-about', `From ${health.runsRead} run${health.runsRead === 1 ? '' : 's'}. Suggestions only: nothing is deleted or skipped.`));

  // The core stage first: what to run before everything else.
  const core = el('section', 'tst-health-core');
  core.setAttribute('aria-label', 'Core stage');
  const head = el('h4', 'tst-sub tst-health-head');
  head.append(el('span', null, 'Core stage'), el('span', 'tst-crit-count', `${health.core.length} test${health.core.length === 1 ? '' : 's'}`));
  core.append(head);
  if (!health.core.length) {
    core.append(el('p', 'tst-muted', 'Nothing failed recently and no tested file changed this week, so there is no core to run first.'));
  } else {
    const failed = health.core.filter((t) => t.why !== 'changed').length;
    const changed = health.core.filter((t) => t.why !== 'failed').length;
    core.append(el('p', 'tst-muted tst-health-hint', [failed && `${failed} failed recently`, changed && `${changed} touch${changed === 1 ? 'es' : ''} files changed this week`].filter(Boolean).join(' · ')));
    if (health.command) {
      core.append(el('code', 'tst-command tst-health-command', health.command));
      const existing = stages.find((s) => s.id === CORE_STAGE_ID);
      const same = existing?.command === health.command;
      const add = el('button', 'tst-button tst-health-add', same ? 'Core stage is first' : existing ? 'Update core stage' : 'Add core stage');
      add.type = 'button';
      add.disabled = same || busy;
      add.title = 'Puts it first in the repo’s suite. A new command still asks before its first run.';
      add.addEventListener('click', () => handlers.addCore(health.command as string));
      core.append(add);
    }
    if (health.unfiltered.length) core.append(el('p', 'tst-muted tst-health-hint', `No filter Petal can build for ${health.unfiltered.join(', ')}; those tests stay in their own stage.`));
  }
  box.append(core);

  const held = new Set(activeQuarantine(quarantine));
  const toggle = handlers.quarantine;
  const groups = [
    group('Quarantined', 'Their failures still show but don’t fail a stage until the date set. Let one back in once it’s fixed.', quarantine.map((q) => ({
      name: keyLabel(q.key), meta: quarantineMeta(q), tone: held.has(q.key) ? 'quarantined' : 'expired',
      ...(toggle ? { action: { label: 'Let back in', aria: `Let ${keyLabel(q.key)} back in`, run: () => toggle(q.key, false) } } : {}),
    }))),
    group('Flaky', 'Passed and failed on the same commit, or passed only on a retry. Fix or quarantine before trusting a red run.', health.flaky.map((t) => ({
      name: testLabel(t), meta: `${t.passes} pass · ${t.fails} fail`, tone: 'flaky', key: testKey(t),
      ...(toggle && !held.has(testKey(t)) ? { action: { label: 'Quarantine', aria: `Quarantine ${testLabel(t)}`, run: (row: HTMLElement) => quarantineForm(row, testKey(t), testLabel(t), (reason, days) => toggle(testKey(t), true, reason, days)) } } : {}),
    }))),
    group('Slowest', 'Median time per run.', health.slowest.map((t) => ({ name: testLabel(t), meta: duration(t.medianMs) }))),
    group('Never failed', `Passed in every one of ${STEADY_RUNS}+ runs. Keep them, but they need not run first.`, health.steady.map((t) => ({ name: testLabel(t), meta: `${t.runs} runs` }))),
    group('Look duplicated', 'The same test name in more than one file.', health.duplicates.map((d) => ({ name: d.title, meta: d.files.map((f) => f.split('/').pop()).join(', ') }))),
  ].filter((g): g is HTMLElement => g !== null);
  if (groups.length) box.append(...groups);
  else box.append(el('p', 'tst-muted', 'No flaky, slow or duplicate-looking tests yet.'));
  return box;
}

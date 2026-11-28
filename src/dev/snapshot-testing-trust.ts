// Testing trust (step "testing trust"): the lock is on by default; a failure card leads with file:line, its expected
// block and Rerun; Playwright's flaky test counts as "1 flaky"; a changed-tests badge opens the diff; Health quarantines
// a flaky test with a reason and an end date, and lets it back in; a suite run that shrank is Inconclusive, never green;
// sign-off is refused while red or while a stage hasn't run, asks her to tick each flaky test, then is recorded.
// Light and dark. Seeded runs and fixture reports only; nothing is run.
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import type { Kit } from './snapshot';
import { resizeOffscreen } from '../main/snapshot-window';
import { testingFixture } from '../main/snapshot-mode';
import * as store from '../main/testing-store';
import { saveTestChanges } from '../main/testing-git';
import { closeExtraTabs, petalFileOf, seedTestingProject } from './snapshot-testing';
import type { PipelineRun, StageResult, TestCase } from '../shared/testing';

const SHA = 'abc1234def5678900000000000000000000000000';
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

const passing = (n: number): TestCase[] => Array.from({ length: n }, (_, i) => ({ name: `settings > case ${i + 1}`, file: 'src/settings.test.js', status: 'passed' as const, durationMs: 3 }));
const EXPIRED = 'auth > tokens > rejects an expired token';
const failing: TestCase = {
  name: EXPIRED, file: 'src/auth.test.js', status: 'failed', durationMs: 4, line: 13,
  failure: 'AssertionError: expected 1700000000 to be greater than 1800000000\n    at src/auth.test.js:13:25',
  expected: 'Expected: > 1800000000\nReceived:   1700000000',
};
const flaky: TestCase = { name: 'checkout > pays by card', file: 'src/checkout.test.js', status: 'flaky', durationMs: 900 };

function unit(tests: TestCase[], over: Partial<StageResult> = {}): StageResult {
  const counts = { passed: tests.filter((t) => t.status === 'passed').length, failed: tests.filter((t) => t.status === 'failed').length, skipped: 0, ...(tests.some((t) => t.status === 'flaky') ? { flaky: tests.filter((t) => t.status === 'flaky').length } : {}) };
  return { stageId: 'unit', name: 'Unit', command: 'npm test', status: counts.failed ? 'failed' : 'passed', exitCode: counts.failed ? 1 : 0, durationMs: 6000, counts, tests, output: '', runner: 'vitest', ...over };
}
const other = (stageId: string, name: string, command: string): StageResult => ({ stageId, name, command, status: 'passed', exitCode: 0, durationMs: 2000, counts: { passed: 0, failed: 0, skipped: 0 }, tests: [], output: '', runner: null });

function run(id: string, minutesAgo: number, stages: StageResult[], over: Partial<PipelineRun> = {}): PipelineRun {
  const at = Date.now() - minutesAgo * 60_000;
  const totals = stages.reduce((c, s) => ({ passed: c.passed + s.counts.passed, failed: c.failed + s.counts.failed, skipped: 0, ...((c.flaky ?? 0) + (s.counts.flaky ?? 0) ? { flaky: (c.flaky ?? 0) + (s.counts.flaky ?? 0) } : {}) }), { passed: 0, failed: 0, skipped: 0 } as PipelineRun['totals']);
  return { id, by: 'you', trigger: 'click', startedAt: at, finishedAt: at + 6000, state: stages.some((s) => s.status === 'failed') ? 'failed' : 'passed', stages, totals, commit: { sha: SHA, dirty: false }, ...over };
}

// A vitest JSON report with two passing tests: the suite shrank from eighteen.
const SHRUNK_REPORT = (project: string) => JSON.stringify({ startTime: Date.now() - 2000, testResults: [{ name: `${project}/src/settings.test.js`, status: 'passed', startTime: 0, endTime: 1, assertionResults: [1, 2].map((n) => ({ ancestorTitles: ['settings'], title: `case ${n}`, status: 'passed', duration: 2, failureMessages: [] })) }] });

const PROBE = `(() => {
  const v = document.getElementById('testing');
  const text = (s) => v.querySelector(s)?.textContent ?? '';
  return {
    lock: v.querySelector('.tst-lock-toggle input')?.checked ?? null,
    chips: [...v.querySelectorAll('.tst-stage-item')].map((li) => [li.querySelector('.tst-stage-name')?.textContent, [...li.classList].find((c) => c.startsWith('is-'))?.slice(3), li.querySelector('.tst-stage-meta')?.textContent]),
    sumbar: text('.tst-sumbar'),
    flakyPill: text('.tst-sumbar .tst-count.is-flaky'),
    firstInRow: (() => { const row = v.querySelector('.tst-row.is-failed'); const kids = row ? [...row.children] : []; return kids.map((k) => k.className); })(),
    where: text('.tst-row.is-failed .tst-where'),
    expected: text('.tst-row.is-failed .tst-expected-text'),
    rerun: Boolean(v.querySelector('.tst-row.is-failed .tst-rerun')),
    firstFailed: text('.tst-row.is-failed .tst-first-failed'),
    badges: [...v.querySelectorAll('.tst-changes')].map((b) => [b.dataset.changes, b.textContent]),
    diff: !v.querySelector('.tst-diffbox')?.hidden && Boolean(v.querySelector('.tst-diffbox .cr-diff')),
    flakyHealth: [...v.querySelectorAll('.tst-health-row.is-flaky .tst-health-name')].map((n) => n.textContent),
    quarantined: [...v.querySelectorAll('.tst-health-row.is-quarantined .tst-health-name')].map((n) => n.textContent),
    quarantineMeta: [...v.querySelectorAll('.tst-health-row.is-quarantined .tst-health-meta')].map((n) => n.textContent),
    quarantineForm: Boolean(v.querySelector('.tst-quarantine-form')),
    checklist: [...v.querySelectorAll('.tst-signoff-item')].map((n) => n.textContent),
    signed: v.querySelector('.tst-signed')?.hidden ? '' : text('.tst-signed'),
    note: v.querySelector('.tst-note')?.hidden ? '' : text('.tst-note'),
    confirm: v.querySelector('.tst-confirm')?.hidden ? null : [...v.querySelectorAll('.tst-confirm-list code')].map((c) => c.textContent),
    history: [...v.querySelectorAll('.tst-runs > li > .tst-run')].map((r) => r.textContent),
    overflowX: Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, v.scrollWidth - v.clientWidth),
  };
})()`;

type Probe = { lock: boolean | null; chips: string[][]; sumbar: string; flakyPill: string; firstInRow: string[]; where: string; expected: string; rerun: boolean; firstFailed: string; badges: string[][]; diff: boolean; flakyHealth: string[]; quarantined: string[]; quarantineMeta: string[]; quarantineForm: boolean; checklist: string[]; signed: string; note: string; confirm: string[] | null; history: string[]; overflowX: number };

export async function testingTrustCheck(kit: Kit, win: BrowserWindow): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme, outDir } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} testing trust: ${what}`);
  const probe = (): Promise<Probe | null> => js(`PastelTerm.testing.isOpen() ? ${PROBE} : null`);
  const settle = (want: (p: Probe) => boolean, ms = 8000) => waitFor(async () => { const p = await probe(); return p && want(p) ? p : null; }, ms);
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const both = async (name: string, scrollTo: string) => {
    for (const theme of ['paleSky', 'nightPastel']) {
      applyTheme(theme, { persist: false });
      await wait(250);
      await js(`document.querySelector(${JSON.stringify(scrollTo)})?.scrollIntoView({ block: 'center' })`);
      await wait(150);
      await capture(`${name}-${theme === 'paleSky' ? 'light' : 'dark'}`);
    }
    applyTheme('paleSky', { persist: false });
  };
  const saved = { project: testingFixture.project, claudeDir: testingFixture.claudeDir, commit: testingFixture.commit, advanced: await js('PastelTerm.advanced.isOn()') as boolean };
  const [startWidth, startHeight] = win.getContentSize();
  const startTabs = await js('PastelTerm.tabs.ids()') as string[];
  try {
    const { project, claudeDir } = seedTestingProject(outDir);
    testingFixture.project = project;
    testingFixture.claudeDir = claudeDir;
    testingFixture.commit = { sha: SHA, dirty: false };
    testingFixture.runs.length = 0;
    fs.rmSync(store.projectFile(project), { force: true });
    // Two runs on the same clean commit: the expired-token test passed, then failed (flaky by commit), with Playwright's
    // retry pass in the second; the second also loosened an assertion in auth.test.js.
    store.putRun(project, run('trust-a', 21, [other('typecheck', 'Typecheck', 'npm run typecheck'), unit([...passing(16), { ...failing, status: 'passed', line: undefined, failure: undefined, expected: undefined }, { ...flaky, status: 'passed' }])], { suiteStages: 3 }));
    store.putRun(project, run('trust-b', 20, [other('typecheck', 'Typecheck', 'npm run typecheck'), unit([...passing(16), failing, flaky])], { suiteStages: 3, testChanges: { files: ['src/auth.test.js'], assertions: 1, flags: ['loosened'] } }));
    const before = 'it("rejects an expired token", () => {\n  expect(expiresAt).toBeGreaterThan(1800000000);\n});\n';
    saveTestChanges(project, 'trust-b', [{ file: 'src/auth.test.js', before, after: before.replace('.toBeGreaterThan(1800000000)', '.toBeDefined()') }]);
    await js('PastelTerm.overlays.hideCurrent()');
    await js('PastelTerm.advanced.set(true)'); // the lock toggle is an Advanced tool
    resizeOffscreen(win, 1280, 900);
    await wait(300);
    await click('#testing-button');

    // 1 The test lock is on by default for a repo with a suite, its hook in the stand-in Claude settings.
    const opened = await settle((p) => p.lock === true && p.history.length >= 2, 10000);
    const settings = fs.existsSync(path.join(claudeDir, 'settings.json')) ? fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8') : '';
    check(opened?.lock === true && settings.includes('test-lock'), `the lock is on by default, its hook added: ${JSON.stringify({ lock: opened?.lock ?? (await probe())?.lock, hook: settings.includes('test-lock') })}`);
    await both('testing-trust-lock', '#testing .tst-lock');

    // 2 The failure card leads with file:line, then the expected block; Rerun and the commit it first failed at follow.
    await js("document.querySelector('#testing .tst-run[data-run=\"trust-b\"]')?.click()");
    const card = await settle((p) => p.where !== '', 6000);
    const order = card?.firstInRow ?? [];
    check(card?.where === 'src/auth.test.js:13' && order[1] === 'tst-row-where' && order[2] === 'tst-expected', `the card leads with file:line, then expected: ${JSON.stringify({ where: card?.where, order })}`);
    check(card?.expected === 'Expected: > 1800000000\nReceived:   1700000000' && card.rerun && /^first failed at abc1234 · \S/.test(card.firstFailed), `expected block untrimmed, Rerun, first failed at: ${JSON.stringify({ expected: card?.expected, rerun: card?.rerun, first: card?.firstFailed })}`);
    check(/1\s*flaky/.test(card?.flakyPill ?? ''), `Playwright's flaky test counts on its own: ${card?.flakyPill}`);
    await click('#testing .tst-row.is-failed .tst-where');
    check(await waitFor(() => testingFixture.opened.some((f) => f.endsWith(path.join('acme', 'src', 'auth.test.js'))) || null, 3000) || !fs.existsSync(path.join(project, 'src', 'auth.test.js')), 'file:line opens the file through main (or says it is gone)');
    await both('testing-trust-failure', '#testing .tst-row.is-failed');

    // 3 The changed-tests badge names what weakened and opens the diff in the diff viewer.
    check(JSON.stringify(card?.badges) === JSON.stringify([['trust-b', 'loosened']]), `a changed-tests badge on the run: ${JSON.stringify(card?.badges)}`);
    await click('#testing .tst-changes[data-changes="trust-b"]');
    check(await settle((p) => p.diff, 5000), 'the badge opens the diff');
    await both('testing-trust-changes', '#testing .tst-diffbox');
    await click('#testing .tst-diffbox .tst-link');

    // 4 Health: flaky by same commit; Quarantine sets it aside, Let back in is one click.
    const health = await settle((p) => p.flakyHealth.length > 0, 5000);
    check(health?.flakyHealth.some((n) => /rejects an expired token/.test(n)) && health.flakyHealth.some((n) => /pays by card/.test(n)), `Health lists the same-commit flaky test and the Playwright one: ${JSON.stringify(health?.flakyHealth)}`);
    await js("[...document.querySelectorAll('#testing .tst-health-row.is-flaky')].find((r) => /rejects an expired token/.test(r.textContent))?.querySelector('.tst-health-action')?.click()");
    const form = await settle((p) => p.quarantineForm, 4000);
    const saveDisabled = await js("document.querySelector('#testing .tst-quarantine-save')?.disabled") as boolean;
    const days = await js("document.querySelector('#testing .tst-quarantine-days')?.value") as string;
    check(form && saveDisabled && days === '14', `Quarantine asks why first, 14 days by default: ${JSON.stringify({ form: form?.quarantineForm, saveDisabled, days })}`);
    await js("(() => { const r = document.querySelector('#testing .tst-quarantine-reason'); r.value = 'Clock drift on CI, AB#88'; r.dispatchEvent(new Event('input')); })()");
    await both('testing-trust-quarantine-form', '#testing .tst-quarantine-form');
    await click('#testing .tst-quarantine-save');
    const held = await settle((p) => p.quarantined.length === 1, 6000);
    const kept = store.load(project).quarantine ?? [];
    const span = kept[0] ? Math.round((kept[0].until - kept[0].at) / 86_400_000) : 0;
    check(held && /rejects an expired token/.test(held.quarantined[0]) && kept.length === 1 && kept[0]?.reason === 'Clock drift on CI, AB#88' && span === 14, `quarantined with a reason and a 14-day end, kept in Petal's store: ${JSON.stringify({ shown: held?.quarantined, kept })}`);
    check(held && /^Clock drift on CI, AB#88 · \S+ · just now · until \w+ \d+$/.test(held.quarantineMeta[0] ?? ''), `the row shows why, who, when and until: ${held?.quarantineMeta[0]}`);
    await both('testing-trust-quarantine', '#testing .tst-healthbox');
    await js("document.querySelector('#testing .tst-health-row.is-quarantined .tst-health-action')?.click()");
    check(await settle((p) => p.quarantined.length === 0, 6000), 'Let back in is one click');

    // 5 A suite run with fewer tests than the last one is Inconclusive, never green, and says why.
    await js("document.querySelector('#testing .tst-results-top .tst-link')?.click()"); // Show latest
    await js("[...document.querySelectorAll('#testing .tst-stage-run')][1]?.click()"); // Unit alone
    const asked = await settle((p) => Array.isArray(p.confirm), 5000);
    if (asked) await click('#testing .tst-confirm-run');
    const recorded = await waitFor(() => testingFixture.runs[0] ?? null, 5000);
    if (recorded) {
      const [st] = recorded.stages;
      put(st.log, ' ✓ src/settings.test.js (2 tests)\n');
      if (st.report) put(st.report, SHRUNK_REPORT(project));
      put(st.exit, '0\n');
      put(path.join(recorded.dir, 'done'), '0\n');
    }
    const shrunk = await settle((p) => p.chips.some(([n, s]) => n === 'Unit' && s === 'inconclusive'), 10000);
    check(shrunk && /Inconclusive/.test(shrunk.sumbar) && /Not green: 16 fewer tests than the last run\./.test(shrunk.sumbar), `a shrinking run shows Inconclusive and why: ${JSON.stringify({ chips: shrunk?.chips ?? (await probe())?.chips, sumbar: shrunk?.sumbar })}`);
    check(shrunk && /^Unit.*Inconclusive · 16 fewer tests than the last run/.test(shrunk.history[0] ?? ''), `its history row says so too: ${shrunk?.history[0]}`);
    await both('testing-trust-inconclusive', '#testing .tst-sumbar');

    // 6 Sign-off: refused while Unit is inconclusive; recorded once every stage that ran is green.
    await click('#testing .tst-sign');
    const refused = await settle((p) => /Can’t sign off while Unit is failing or inconclusive/.test(p.note), 5000);
    check(refused && !refused.signed, `sign-off refused while a stage is inconclusive: ${(await probe())?.note}`);
    // 6a Every stage green that ran, but Mobile flows never did: refused.
    store.putRun(project, run('trust-green', 0, [other('typecheck', 'Typecheck', 'npm run typecheck'), unit([...passing(17), flaky])], { suiteStages: 3, startedAt: Date.now() + 1000 }));
    await click('#testing .tst-sign');
    const unrun = await settle((p) => /Can’t sign off: Mobile flows hasn’t run\. Run every stage first\./.test(p.note), 6000);
    check(unrun && !unrun.signed, `sign-off refused while a stage hasn't run: ${(await probe())?.note}`);
    await both('testing-trust-signoff-notrun', '#testing .tst-note');
    // 6b Every stage ran: the flaky tests must each be ticked before the sign-off is recorded.
    store.putRun(project, run('trust-all', 0, [other('typecheck', 'Typecheck', 'npm run typecheck'), unit([...passing(17), flaky]), other('mobile-flows', 'Mobile flows', 'maestro test .maestro')], { suiteStages: 3, startedAt: Date.now() + 2000 }));
    await click('#testing .tst-sign');
    const asks = await settle((p) => p.checklist.length > 0, 6000);
    const goDisabled = await js("document.querySelector('#testing .tst-signoff-go')?.disabled") as boolean;
    check(asks && asks.checklist.some((t) => /rejects an expired token/.test(t)) && asks.checklist.some((t) => /pays by card/.test(t)) && goDisabled && !asks.signed, `sign-off lists each flaky test to tick first: ${JSON.stringify({ list: asks?.checklist ?? (await probe())?.checklist, goDisabled, note: (await probe())?.note })}`);
    await both('testing-trust-signoff-confirm', '#testing .tst-signoff-confirm');
    await js("document.querySelectorAll('#testing .tst-signoff-tick').forEach((t) => { t.checked = true; t.dispatchEvent(new Event('change')); })");
    await click('#testing .tst-signoff-go');
    const signed = await settle((p) => /^Signed off abc1234 by \S+ · just now$/.test(p.signed), 8000);
    const file = petalFileOf(project, 'signoffs.json');
    const record = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8'))[0] as { sha: string; stages: { name: string; status: string }[]; confirmed?: string[] } : null;
    check(signed && record?.sha === SHA && record.stages.find((s) => s.name === 'Unit')?.status === 'passed' && (record.confirmed?.length ?? 0) >= 2 && !signed.checklist.length, `signed off with the ticked tests and stored with the suite: ${JSON.stringify({ line: signed?.signed ?? (await probe())?.signed, record })}`);
    await both('testing-trust-signoff', '#testing .tst-head');
    const p = await probe();
    check(p && p.overflowX <= 0, `nothing sideways: ${p?.overflowX}`);
  } finally {
    await js(`PastelTerm.advanced.set(${saved.advanced})`);
    await js('PastelTerm.overlays.hideCurrent()');
    check(await closeExtraTabs(kit, startTabs), 'the run’s tab closed again');
    applyTheme('paleSky', { persist: false });
    testingFixture.project = saved.project;
    testingFixture.claudeDir = saved.claudeDir;
    testingFixture.commit = saved.commit;
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
  }
}

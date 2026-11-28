// Testing bridge (step "testing bridge"): an older suite keeps tests in Petal while a new one starts with tests in the
// repo; Customize › Testing copies the CI check (clipboard stubbed in the page); Export run… saves JUnit and Petal JSON,
// and a finished run's JUnit lands in the suite folder's results. Light and dark. Seeded runs only; nothing is run.
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import type { Kit } from './snapshot';
import { resizeOffscreen } from '../main/snapshot-window';
import { snapshotOutDir, testingFixture } from '../main/snapshot-mode';
import * as store from '../main/testing-store';
import { writeRunResults } from '../main/testing-results';
import { parseJUnit } from '../main/testing-parse';
import { petalFileOf, seedTestingProject } from './snapshot-testing';
import { CI_WORKFLOW } from '../shared/ci-check';
import type { PipelineRun } from '../shared/testing';

const RUN_ID = 'bridge-a';
const seededRun = (): PipelineRun => {
  const at = Date.now() - 5 * 60_000;
  return {
    id: RUN_ID, by: 'you', trigger: 'click', startedAt: at, finishedAt: at + 4000, state: 'failed', commit: { sha: 'abc1234def', dirty: false },
    totals: { passed: 1, failed: 1, skipped: 1, flaky: 1 },
    stages: [{
      stageId: 'unit', name: 'Unit', command: 'npm test', status: 'failed', exitCode: 1, durationMs: 4000, runner: 'vitest', output: '',
      counts: { passed: 1, failed: 1, skipped: 1, flaky: 1 },
      tests: [
        { name: 'settings > saves <theme> & "font"', file: 'src/settings.test.js', status: 'passed', durationMs: 3 },
        { name: 'settings > rejects a blank name', file: 'src/settings.test.js', status: 'failed', durationMs: 4, failure: 'Expected "x"\nReceived ""', line: 9 },
        { name: 'settings > syncs later', file: 'src/settings.test.js', status: 'skipped', durationMs: null },
        { name: 'settings > loads remote', file: 'src/settings.test.js', status: 'flaky', durationMs: 90 },
      ],
    }],
  };
};

const TOGGLE = "[...document.querySelectorAll('#testing .tst-toggle')].find((l) => /Keep tests in the repo/.test(l.textContent))?.querySelector('input')?.checked ?? null";

export async function testingBridgeCheck(kit: Kit, win: BrowserWindow): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme, outDir } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} testing bridge: ${what}`);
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
  const reopen = async () => {
    await js('PastelTerm.testing.close()');
    await wait(200);
    await js('PastelTerm.testing.open()');
  };
  const saved = { project: testingFixture.project, claudeDir: testingFixture.claudeDir };
  const [startWidth, startHeight] = win.getContentSize();
  try {
    const { project, claudeDir } = seedTestingProject(outDir);
    testingFixture.project = project;
    testingFixture.claudeDir = claudeDir;
    testingFixture.runs.length = 0;
    fs.rmSync(store.projectFile(project), { force: true });
    const suiteFile = petalFileOf(project, 'suite.json');
    await js('PastelTerm.overlays.hideCurrent()');
    resizeOffscreen(win, 1280, 900);
    await wait(300);

    // 1 An older suite without the key keeps tests in Petal: the toggle is off and nothing rewrites the file.
    await js('PastelTerm.testing.open()');
    await waitFor(async () => ((await js('PastelTerm.testing.state().stages.length')) as number) > 0 || null, 10000);
    await js("[...document.querySelectorAll('#testing .tst-button')].find((b) => b.textContent === 'Edit suite')?.click()");
    const olderToggle = await waitFor(async () => { const v = await js(TOGGLE); return v === null ? null : { v }; }, 5000);
    check(olderToggle?.v === false && !fs.readFileSync(suiteFile, 'utf8').includes('testsInRepo'), `an older suite stays in the suite folder: ${JSON.stringify({ toggle: olderToggle?.v, file: fs.readFileSync(suiteFile, 'utf8').includes('testsInRepo') })}`);

    // 2 A new suite starts with tests in the repo, and says so in its file. Her Save with no stages removes the old one
    // (a file deleted behind Petal's back would be put back by the lock).
    await js(`(async () => {
      for (let i = 0; i < 25; i += 1) { const r = document.querySelector('#testing .tst-edit-row [aria-label^="Remove"]'); if (!r) break; r.click(); await new Promise((d) => setTimeout(d, 20)); }
      [...document.querySelectorAll('#testing .tst-button')].find((b) => b.textContent === 'Save suite')?.click();
      return true;
    })()`);
    await waitFor(() => !fs.existsSync(suiteFile) || null, 5000);
    await reopen();
    const offered = await waitFor(async () => (await js("Boolean(document.querySelector('#testing .tst-edit-suite'))")) || null, 10000);
    check(offered, `no suite now, so Add stages yourself shows: ${JSON.stringify(await js('(() => { const s = PastelTerm.testing.state(); return { stages: s.stages, change: s.suiteChange, task: s.task, target: s.target, project: s.project }; })()'))}`);
    await js("document.querySelector('#testing .tst-edit-suite')?.click()");
    await js("[...document.querySelectorAll('#testing .tst-editor .tst-button')].find((b) => b.textContent === 'Add stage')?.click()");
    const newToggle = await waitFor(async () => { const v = await js(TOGGLE); return v === null ? null : { v }; }, 5000);
    check(newToggle?.v === true, `a new suite's toggle starts on: ${newToggle?.v}`);
    await js(`(() => {
      const set = (s, v) => { const i = document.querySelector('#testing .tst-edit-row ' + s); i.value = v; i.dispatchEvent(new Event('input')); };
      set('.tst-edit-name', 'Unit'); set('.tst-edit-command', 'npm test'); return true;
    })()`);
    await both('testing-bridge-new-suite', '#testing .tst-toggle');
    await js("[...document.querySelectorAll('#testing .tst-button')].find((b) => b.textContent === 'Save suite')?.click()");
    const written = await waitFor(() => (fs.existsSync(suiteFile) ? fs.readFileSync(suiteFile, 'utf8') : null), 5000);
    check(written && JSON.parse(written).testsInRepo === true, `the new suite.json says testsInRepo: ${written}`);

    // 3 Export run… on a selected run: JUnit XML with Petal JSON beside it, no dialog in snapshot runs.
    store.putRun(project, seededRun());
    await reopen();
    await waitFor(async () => ((await js('PastelTerm.testing.state().runs')) as number) > 0 || null, 10000);
    await js(`PastelTerm.testing.openRun(${JSON.stringify(RUN_ID)})`);
    const button = await waitFor(async () => (await js("Boolean(document.querySelector('#testing .tst-export-run'))")) || null, 6000);
    check(button, 'Export run… shows for the selected run');
    await both('testing-bridge-export', '#testing .tst-results-top');
    const exports = path.join(snapshotOutDir(), 'exports');
    fs.rmSync(exports, { recursive: true, force: true });
    await js("document.querySelector('#testing .tst-export-run')?.click()");
    const xmlFile = path.join(exports, `petal-${RUN_ID}.junit.xml`);
    const jsonFile = path.join(exports, `petal-${RUN_ID}.json`);
    const done = await waitFor(() => (fs.existsSync(xmlFile) && fs.existsSync(jsonFile)) || null, 5000);
    const parsed = done ? parseJUnit(fs.readFileSync(xmlFile, 'utf8'), null) : null;
    check(parsed && parsed.counts.failed === 1 && parsed.counts.skipped === 1 && parsed.tests.some((t) => t.name === 'settings > saves <theme> & "font"'), `the export parses back: ${JSON.stringify(parsed?.counts)}`);
    check(done && JSON.parse(fs.readFileSync(jsonFile, 'utf8')).run?.id === RUN_ID, 'Petal JSON holds the run');
    const shown = await waitFor(async () => { const t = await js("document.querySelector('#testing .tst-note')?.textContent ?? ''") as string; return /Saved petal-bridge-a\.junit\.xml and petal-bridge-a\.json\./.test(t) ? t : null; }, 4000);
    check(shown, 'the note names both files');

    // 4 A finished run's JUnit goes in the suite folder's results.
    const auto = writeRunResults(project, seededRun());
    check(auto === petalFileOf(project, 'results', `${RUN_ID}.junit.xml`) && fs.existsSync(auto), `results/<runId>.junit.xml written: ${auto}`);
    await js('PastelTerm.testing.close()');

    // 5 Customize › Testing copies the CI check; the page's clipboard is stubbed so hers is never touched.
    await js('window.__ciCopied = null; navigator.clipboard.writeText = async (text) => { window.__ciCopied = text; }; true');
    await js("PastelTerm.customize.open('testing')");
    const copyButton = await waitFor(async () => (await js("Boolean(document.querySelector('.cz-copy-ci'))")) || null, 5000);
    check(copyButton, 'Customize › Testing shows Copy CI check');
    await js("document.querySelector('.cz-copy-ci')?.click()");
    const copied = await waitFor(async () => (await js('window.__ciCopied')) as string | null, 3000);
    check(copied === CI_WORKFLOW, 'Copy CI check copies the workflow');
    check(!fs.existsSync(path.join(project, '.github', 'workflows', 'petal-test-guard.yml')), 'nothing written into the repo’s .github');
    await both('testing-bridge-ci', '.cz-copy-ci');
    await js('PastelTerm.customize.close()');
  } finally {
    await js('PastelTerm.testing.close()');
    testingFixture.project = saved.project;
    testingFixture.claudeDir = saved.claudeDir;
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
  }
}

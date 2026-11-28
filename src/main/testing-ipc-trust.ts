// Testing IPC for trusting a run: a test file or trace opened in her editor, a run's changed test files, quarantine,
// signing off a commit, and moving tests from Petal's suite folder into the repo (copied, never over a file, originals kept).
import fs from 'node:fs';
import path from 'node:path';
import { shell } from 'electron';
import { handle } from './ipc';
import { isSnapshotRun, testingFixture } from './snapshot-mode';
import { suiteDir, suiteHome, syncSuite } from './repo-suite-store';
import { headOf, readTestChanges } from './testing-git';
import { readCriteria } from './criteria-store';
import { loopsOf } from './task-suites';
import * as store from './testing-store';
import { addSignOff, quarantineOf, setQuarantined, signer } from './testing-trust-store';
import { activeQuarantine, latestStages, signOffRefusal, testKey, type MovePlan, type SignOff, type SignOffConfirm } from '../shared/testing-trust';
import { suiteHealth } from '../shared/suite-health';
import { testLabel } from '../shared/testing-history';
import type { TestingIpcContext } from './testing-ipc-context';

const MOVE_CAP = 500;

// Inside the checkout, its main checkout or the suite's folder in Petal; anything else is refused.
function allowedFile(root: string, file: string): string | null {
  const full = path.resolve(root, file);
  const places = [root, suiteHome(root), suiteDir(suiteHome(root))].map((p) => path.resolve(p));
  return places.some((p) => full === p || full.startsWith(`${p}${path.sep}`)) ? full : null;
}

// The suite folder's tests and the repo paths they mirror: <suite folder>/tests/src/a.test.ts -> src/a.test.ts.
export function movePlan(root: string): MovePlan {
  const from = path.join(suiteDir(suiteHome(root)), 'tests');
  const files: MovePlan['files'] = [];
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (files.length >= MOVE_CAP || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const next = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), next);
      else if (e.isFile()) files.push({ from: path.join(dir, e.name), to: next, exists: fs.existsSync(path.join(root, next)) });
    }
  };
  walk(from, '');
  return { files: files.sort((a, b) => a.to.localeCompare(b.to)) };
}

// The flaky tests Suite health lists, then the unexpired quarantines: each needs her tick before a sign-off.
function toConfirm(root: string, runs: Parameters<typeof suiteHealth>[0]['runs']): SignOffConfirm[] {
  const label = (key: string) => { const [file = '', name = ''] = key.split('\u0000'); return testLabel({ file, name }); };
  const flaky = suiteHealth({ runs }).flaky.map((t) => ({ key: testKey(t), label: testLabel(t), kind: 'flaky' as const }));
  const held = activeQuarantine(quarantineOf(root)).filter((key) => !flaky.some((f) => f.key === key)).map((key) => ({ key, label: label(key), kind: 'quarantined' as const }));
  return [...flaky, ...held];
}

export function registerTrustIpc({ projectTarget }: TestingIpcContext): void {
  // file:line from a failure card, or a Playwright trace: opened with her default app (macOS can't be told the line).
  handle('testing:open-file', async (event, { tabId, root: picked, file }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    const full = typeof file === 'string' ? allowedFile(target.root, file) : null;
    if (!full) return { note: 'That file is outside this repo.' };
    if (!fs.existsSync(full)) return { note: `${file} isn’t there any more.` };
    if (isSnapshotRun()) { testingFixture.opened.push(full); return { ok: true as const }; }
    const failure = await shell.openPath(full); // '' means it opened
    return failure ? { note: `Couldn’t open ${file}: ${failure}` } : { ok: true as const };
  });

  handle('testing:run-diff', async (event, { tabId, root: picked, runId }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    if (typeof runId !== 'string' || !/^[\w-]{1,80}$/.test(runId)) return { note: 'That run is gone.' };
    const files = readTestChanges(target.root, runId);
    return files.length ? { files } : { note: 'Petal kept no changes for that run.' };
  });

  handle('testing:quarantine', async (event, { tabId, root: picked, key, on, reason, days }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    if (typeof key !== 'string' || !key.includes('\u0000') || key.length > 2000) return { note: 'That test can’t be quarantined.' };
    const problem = setQuarantined(target.root, key, on === true, typeof reason === 'string' ? reason : '', typeof days === 'number' ? days : undefined);
    return problem ? { note: problem } : { ok: true };
  });

  // The commit, each stage's newest result, the manual checks ticked and the scenarios accepted. Refused while red, while
  // a stage never ran, and until she ticks every flaky and quarantined test (the reply lists them).
  handle('testing:sign-off', async (event, { tabId, root: picked, taskId, confirmed }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    const suite = syncSuite(target.root).suite;
    if (!suite) return { note: 'This repo has no suite yet.' };
    const commit = await headOf(target.root);
    const runs = store.load(target.root).runs;
    const stages = latestStages(suite.stages, runs);
    const confirm = toConfirm(target.root, runs);
    const ticked = Array.isArray(confirmed) ? confirmed.filter((k): k is string => typeof k === 'string') : [];
    const refused = signOffRefusal(stages, commit, confirm.map((c) => c.key), ticked);
    if (refused || !commit) return { note: refused ?? 'No commit.', ...(confirm.length && refused?.startsWith('Tick') ? { confirm } : {}) };
    const manual = readCriteria(target.root, target.tasks)?.manual ?? [];
    const loop = typeof taskId === 'string' ? loopsOf(target.root)[taskId] : undefined;
    const signOff: SignOff = {
      sha: commit.sha, dirty: commit.dirty, at: Date.now(), by: signer(), stages,
      manual: { ticked: manual.filter((m) => m.status === 'pass').length, total: manual.length }, scenarios: loop?.approvedScenarios ?? [],
      ...(confirm.length ? { confirmed: confirm.map((c) => c.key) } : {}),
    };
    addSignOff(target.root, signOff);
    return { signOff };
  });

  // Unconfirmed: the plan to show. Confirmed: each file copied where nothing is yet; the suite folder keeps its copies.
  handle('testing:move-tests', async (event, { tabId, root: picked, confirmed }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    const plan = movePlan(target.root);
    if (!plan.files.length) return { note: 'There are no tests in Petal’s suite folder to move.' };
    if (confirmed !== true) return plan;
    const skipped: string[] = [];
    let moved = 0;
    for (const f of plan.files) {
      const to = path.join(target.root, f.to);
      if (fs.existsSync(to)) { skipped.push(f.to); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(f.from, to, fs.constants.COPYFILE_EXCL);
      moved += 1;
    }
    return { moved, skipped };
  });
}

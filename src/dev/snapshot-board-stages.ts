// Board By stage (step "board stages"): seeded sessions land in Work, Test, Review and After review (Staging, Staging check,
// Prod) from git, test runs, PRs, release tags and her marks; the rail counts match, Waiting on you stays on top, the toggle
// persists, Mark and Undo work and persist, Prod's Close session concludes and closes its tab, nothing sideways at 1280 and 760.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import type { Kit, TabsDeps } from './snapshot';
import { extraTabFixtures, folderFixture, panelFixture, pasteWrites } from '../main/snapshot-mode';
import { resizeOffscreen } from '../main/snapshot-window';
import { harnessLine } from '../main/snapshot-shell';
import { transcriptPath, type SessionFile } from '../main/claude-session';
import { projectRootOf } from '../main/testing-project';
import * as testingStore from '../main/testing-store';
import { assertFixtureOutsideClaude } from './snapshot-views';
import { PERMISSION_SCREEN } from './snapshot-prompts';
import * as pipelineStore from '../main/pipeline-store';
import { prepareSuiteDir, suiteFile, suiteHome } from '../main/repo-suite-store';
import { parseSuiteText } from '../shared/repo-suite';
import type { PipelineRun } from '../shared/testing';
import type { Stage } from '../shared/board-stages';

type Want = Stage | null;
// merged: the branch merged into main and origin/main (a local ref; nothing is fetched). tag: a release tag on that merge.
// stagingRun: a passed run of the repo's staging-level suite stage after the merge.
interface Fixture { id: string; folder: string; tab: boolean; status: 'busy' | 'idle'; ahead: number; run?: 'fresh' | 'stale'; pr?: boolean; merged?: boolean; tag?: string; stagingRun?: boolean; want: Want }

const id = (n: number) => `b0a4d000-0000-4000-8000-5${String(n).padStart(11, '0')}`;
const WAIT: Fixture = { id: id(1), folder: 'stage-wait', tab: true, status: 'idle', ahead: 0, want: 'work' };
const SHIP: Fixture = { id: id(2), folder: 'stage-ship', tab: true, status: 'idle', ahead: 0, pr: true, want: 'review' }; // an open PR waits on review
const BUSY: Fixture = { id: id(3), folder: 'stage-busy', tab: false, status: 'busy', ahead: 0, want: 'work' };
const TEST: Fixture = { id: id(4), folder: 'stage-test', tab: false, status: 'idle', ahead: 2, want: 'test' };
const STALE: Fixture = { id: id(5), folder: 'stage-stale', tab: false, status: 'idle', ahead: 1, run: 'stale', want: 'test' };
const REVIEW: Fixture = { id: id(6), folder: 'stage-review', tab: false, status: 'idle', ahead: 3, run: 'fresh', want: 'review' };
const NONE: Fixture = { id: id(7), folder: 'stage-none', tab: false, status: 'idle', ahead: 0, want: null };
const STAGING: Fixture = { id: id(8), folder: 'stage-staging', tab: false, status: 'idle', ahead: 2, merged: true, want: 'staging' };
const CHECKED: Fixture = { id: id(9), folder: 'stage-checked', tab: false, status: 'idle', ahead: 1, merged: true, stagingRun: true, want: 'staging-check' };
const PROD: Fixture = { id: id(10), folder: 'stage-prod', tab: true, status: 'idle', ahead: 1, merged: true, tag: 'v26.11.12.1', want: 'prod' };
const MARKED: Fixture = { id: id(11), folder: 'stage-marked', tab: false, status: 'idle', ahead: 2, run: 'fresh', want: 'review' }; // marked by hand below
const TABS = [WAIT, SHIP, PROD];
const ALL = [WAIT, SHIP, BUSY, TEST, STALE, REVIEW, NONE, STAGING, CHECKED, PROD, MARKED];
const STAGE_LABEL: Record<Stage, string> = { work: 'Work', test: 'Test', review: 'Review', staging: 'Staging', 'staging-check': 'Staging check', prod: 'Prod' };
const PR_URL = 'https://github.com/acme/stage-ship/pull/41';

const COLUMNS = `[...document.querySelectorAll('#board .board-stage:not(.board-stage-idle)')].map((c) => ({
  stage: c.dataset.stage, none: c.querySelector('.board-stage-none')?.textContent ?? null,
  cards: [...c.querySelectorAll('.board-card')].map((b) => ({ id: b.dataset.sessionId, stage: b.closest('.board-item').dataset.stage ?? c.dataset.stage, chip: b.querySelector('.board-stage-chip')?.textContent ?? null, line: b.querySelector('.board-stage-line')?.textContent ?? null, place: b.querySelector('.board-place')?.textContent ?? null, action: b.closest('.board-item').querySelector('.board-stage-action')?.textContent ?? null, actions: [...b.closest('.board-item').querySelectorAll('.board-stage-action')].map((a) => a.textContent) })),
}))`;
const RAIL = "[...document.querySelectorAll('#board .board-rail .board-rail-step')].map((b) => ({ stage: b.dataset.stage, text: b.textContent, h: Math.round(b.getBoundingClientRect().height) }))";
const OVERFLOW = `(() => {
  const over = [];
  if (document.documentElement.scrollWidth > window.innerWidth + 1) over.push('page');
  const board = document.getElementById('board');
  if (board.scrollWidth - board.clientWidth > 1) over.push('#board ' + (board.scrollWidth - board.clientWidth));
  for (const column of board.querySelectorAll('.board-stage:not(.board-stage-idle)')) {
    const box = column.getBoundingClientRect();
    if (box.right > board.getBoundingClientRect().right + 1) over.push(column.dataset.stage);
    for (const card of column.querySelectorAll('.board-item')) { const r = card.getBoundingClientRect(); if (r.right > box.right + 1 || r.left < box.left - 1) over.push(column.dataset.stage + ' card'); }
  }
  return over;
})()`;

const entry = (fields: Record<string, unknown>) => JSON.stringify({ isSidechain: false, ...fields });

function writeTranscript(file: string, f: Fixture, cwd: string): void {
  assertFixtureOutsideClaude(file);
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  const lines = [
    entry({ type: 'user', uuid: `${f.id}-u0`, timestamp: at, cwd, sessionId: f.id, message: { role: 'user', content: `work on ${f.folder}` } }),
    entry({ type: 'assistant', uuid: `${f.id}-a0`, timestamp: at, cwd, sessionId: f.id, message: { role: 'assistant', content: [{ type: 'text', text: `**${f.folder} is under way.**${f === BUSY ? '\n\n**Doing:** tracing the job’s query' : ''}` }] } }),
  ];
  if (f.pr) {
    lines.push(
      entry({ type: 'assistant', uuid: `${f.id}-pr-a`, timestamp: at, cwd, sessionId: f.id, message: { role: 'assistant', content: [{ type: 'tool_use', id: `${f.id}-pr`, name: 'Bash', input: { command: 'gh pr create --title "Stage ship" --head feat/ship' } }] } }),
      entry({ type: 'user', uuid: `${f.id}-pr-r`, timestamp: at, cwd, sessionId: f.id, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `${f.id}-pr`, content: `${PR_URL}\n` }] } }),
    );
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

// A real repo on main with `ahead` commits on feat/<folder>, so review:list reads it from git.
function makeRepo(cwd: string, f: Fixture): void {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Snapshot', '-c', 'user.email=snapshot@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(cwd, 'README.md'), `${f.folder}\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'start');
  git('branch', `feat/${f.folder}`, 'main');
  git('checkout', '-q', `feat/${f.folder}`);
  for (let n = 0; n < f.ahead; n++) {
    fs.writeFileSync(path.join(cwd, `change-${n}.txt`), `${n}\n`);
    git('add', '.');
    git('commit', '-q', '-m', `change ${n}`);
  }
  if (!f.merged) return;
  git('checkout', '-q', 'main');
  git('merge', '--no-ff', '-q', '-m', `Merge feat/${f.folder}`, `feat/${f.folder}`);
  git('update-ref', 'refs/remotes/origin/main', 'main'); // as if pushed and fetched; Petal reads local refs only
  if (f.tag) git('-c', 'tag.gpgsign=false', 'tag', f.tag, 'main');
  git('checkout', '-q', `feat/${f.folder}`);
}

const writtenSuites: string[] = [];

// The repo's suite in Petal's folder, with one staging-level stage, and a passed run of it after the merge.
function seedStagingRun(cwd: string, f: Fixture): void {
  const root = projectRootOf(cwd);
  if (!root || !f.stagingRun) return;
  const home = suiteHome(root);
  prepareSuiteDir(home);
  const text = JSON.stringify({ stages: [{ name: 'Staging smoke', command: 'npm run smoke:staging', level: 'staging' }] });
  fs.writeFileSync(suiteFile(home), text);
  writtenSuites.push(suiteFile(home)); // removed after the step: a saved suite puts Testing in the dock
  const parsed = parseSuiteText(text);
  const stageId = 'suite' in parsed ? parsed.suite.stages[0]?.id ?? 'staging-smoke' : 'staging-smoke';
  const at = Date.now() + 1000;
  const run: PipelineRun = {
    id: `stage-staging-${f.folder}`, by: 'claude', trigger: 'transcript', startedAt: at, finishedAt: at + 2000, state: 'passed', totals: { passed: 3, failed: 0, skipped: 0 }, sessionId: f.id,
    stages: [{ stageId, name: 'Staging smoke', command: 'npm run smoke:staging', status: 'passed', exitCode: 0, durationMs: 2000, counts: { passed: 3, failed: 0, skipped: 0 }, tests: [], output: '', runner: null }],
  };
  testingStore.putRun(root, run);
}

function seedRun(cwd: string, f: Fixture): void {
  const root = projectRootOf(cwd);
  if (!root || !f.run) return;
  const finishedAt = f.run === 'fresh' ? Date.now() + 2000 : Date.now() - 60 * 60_000; // stale: an hour before the head commit
  const run: PipelineRun = { id: `stage-run-${f.folder}`, by: 'claude', trigger: 'transcript', startedAt: finishedAt - 5000, finishedAt, state: 'passed', stages: [], totals: { passed: 12, failed: 0, skipped: 0 }, sessionId: f.id };
  testingStore.putRun(root, run);
}

export async function boardStagesCheck(kit: Kit, { win, openTab, sessions }: Pick<TabsDeps, 'openTab' | 'sessions'> & { win: BrowserWindow }): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} board stages: ${what}`);
  const [startWidth, startHeight] = win.getContentSize();
  const sizeTo = async (width: number) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      resizeOffscreen(win, width, 900);
      if (await waitFor(async () => { win.webContents.invalidate(); return (await js('window.innerWidth')) === width; }, 3000)) return true;
    }
    return false;
  };
  const dir = path.join(kit.outDir, 'board-stages');
  const saved = { panel: panelFixture.sessions, home: folderFixture.home };
  const startTabs: string[] = await js('PastelTerm.tabs.ids()');
  const startActive: string | null = await js('PastelTerm.tabs.active()?.id ?? null');
  const cwdOf = (f: Fixture) => path.join(dir, 'repos', f.folder);
  const tabTranscript = (f: Fixture) => path.join(dir, 'tabs', `${f.id}.jsonl`);
  const boardOpen = (): Promise<boolean> => js("PastelTerm.overlays.current() === 'board'");
  const openBoard = async () => { await js('PastelTerm.sessionsBoard.open()'); return waitFor(() => boardOpen().then((o) => o || null), 3000); };
  type Card = { id: string; stage: string; chip: string | null; line: string | null; place: string | null; action: string | null; actions: string[] };
  type Column = { stage: string; none: string | null; cards: Card[] };
  const columns = (): Promise<Column[]> => js(COLUMNS);
  const columnOf = (cols: Column[], f: Fixture): string | null => cols.flatMap((c) => c.cards).find((card) => card.id === f.id)?.stage ?? null; // the card's own stage
  const cardOf = (cols: Column[], f: Fixture) => cols.flatMap((c) => c.cards).find((c) => c.id === f.id);

  try {
    applyTheme('paleSky', { persist: false });
    await js('PastelTerm.overlays.hideCurrent()');
    await js("window.pastel.config.save({ board: { byStage: false } })");
    check(await sizeTo(1280), '1280px window sized');

    // Fixture: two tabs (one waiting on a permission prompt, one that made a PR) and five sessions elsewhere.
    fs.rmSync(dir, { recursive: true, force: true });
    folderFixture.home = path.join(dir, 'claude-home');
    for (const f of ALL) {
      fs.mkdirSync(cwdOf(f), { recursive: true });
      if (f.ahead) makeRepo(cwdOf(f), f);
      seedRun(cwdOf(f), f);
      seedStagingRun(cwdOf(f), f);
      writeTranscript(f.tab ? tabTranscript(f) : transcriptPath({ cwd: cwdOf(f), sessionId: f.id }), f, cwdOf(f));
    }
    panelFixture.sessions = ALL.map((f): SessionFile => ({ pid: 0, sessionId: f.id, cwd: cwdOf(f), kind: 'interactive', status: f.status, updatedAt: Date.now() - 5 * 60_000 }));
    extraTabFixtures.push(...TABS.map((f) => ({ sessionId: f.id, transcript: tabTranscript(f), status: f.status, cwd: cwdOf(f) })));
    for (let i = 0; i < TABS.length; i++) openTab(win.webContents);
    const tabsUp = await waitFor(async () => {
      const up: (string | null)[] = await js('PastelTerm.tabs.ids().map((t) => PastelTerm.tabs.get(t).update?.sessionId ?? null)');
      return TABS.every((f) => up.includes(f.id)) ? up : null;
    }, 15000);
    check(tabsUp, `a tab follows each tab fixture: ${JSON.stringify(tabsUp)}`);
    const waitTab: string | null = await js(`PastelTerm.tabs.ids().find((t) => PastelTerm.tabs.get(t).update?.sessionId === ${JSON.stringify(WAIT.id)}) ?? null`);
    const screen = path.join(dir, 'permission-screen.txt');
    fs.writeFileSync(screen, `${PERMISSION_SCREEN.join('\n')}\n`);
    sessions.get(`${win.webContents.id}:${waitTab ?? ''}`)?.pty?.write(harnessLine(`clear; cat '${screen}'; read -r _`));

    // 1 Off by default: By repo pressed, repo groups, no rail.
    check(await openBoard(), 'the Board opens');
    const defaults = await waitFor(async () => {
      const s = await js("({ pressed: [...document.querySelectorAll('#board .board-grouping-option')].map((b) => b.getAttribute('aria-pressed')), repos: document.querySelectorAll('#board .board-repo').length, stages: document.querySelectorAll('#board .board-stage:not(.board-stage-idle)').length, rail: document.querySelector('#board .board-rail').hidden })");
      return s.repos > 0 ? s : null;
    }, 8000);
    check(defaults && JSON.stringify(defaults.pressed) === '["true","false"]' && defaults.stages === 0 && defaults.rail, `By repo by default, no rail: ${JSON.stringify(defaults)}`);

    // 2 By stage: every fixture in its column once git, the test store and the PR scan have answered.
    await js("[...document.querySelectorAll('#board .board-grouping-option')].find((b) => b.textContent === 'By stage').click()");
    const placed = await waitFor(async () => {
      const cols = await columns();
      return ALL.every((f) => columnOf(cols, f) === f.want) ? cols : null;
    }, 20000);
    const cols = placed ?? await columns();
    check(placed, `each seeded session sits in its stage: ${JSON.stringify(ALL.map((f) => [f.folder, columnOf(cols, f), f.want]))}`);
    check(JSON.stringify(cols.map((c) => c.stage)) === '["work","test","review","after"]', `four columns in order: ${JSON.stringify(cols.map((c) => c.stage))}`);
    const closable = await js("[...document.querySelectorAll('#board .board-stage-item')].every((i) => i.querySelector('.board-close, .board-stop-following'))");
    check(closable === true, 'every By stage card has its own Close (or Stop following)');
    const idle = await js("({ row: Boolean(document.querySelector('#board .board-stage-idle .board-stage-head')), count: document.querySelector('#board .board-stage-idle .board-repo-count')?.textContent ?? null })");
    check(idle.row && Number(idle.count) >= 1, `a session in no stage is listed under Not in a stage: ${JSON.stringify(idle)}`);
    const idleOpen = await js("({ open: document.querySelector('#board .board-stage-idle .board-stage-head')?.getAttribute('aria-expanded'), closes: document.querySelectorAll('#board .board-stage-idle .board-close').length })");
    check(idleOpen.open === 'true' && idleOpen.closes >= 1, `Not in a stage opens by default, each card with Close: ${JSON.stringify(idleOpen)}`);
    const waitingClose = await js("[...document.querySelectorAll('#board .waiting-row-waiting')].filter((r) => !r.classList.contains('waiting-job')).every((r) => r.querySelector('.waiting-close'))");
    check(waitingClose === true, 'every Waiting on you item has Close');
    check(!cardOf(cols, NONE), 'a finished session with nothing ahead stays out of every column');
    const lines = Object.fromEntries(ALL.map((f) => [f.folder, cardOf(cols, f)]));
    check(lines['stage-test']?.line === '2 commits ahead · not tested' && lines['stage-test']?.action === 'Open Testing', `Test, untested: ${JSON.stringify(lines['stage-test'])}`);
    check(lines['stage-stale']?.line === '12 passed · before the last commit', `a pass older than the head counts as not tested: ${JSON.stringify(lines['stage-stale'])}`);
    check(lines['stage-review']?.line === '3 commits ahead' && lines['stage-review']?.action === 'Open diff', `Review: ${JSON.stringify(lines['stage-review'])}`);
    check(lines['stage-ship']?.line === 'PR #41' && lines['stage-ship']?.action === 'Open PR', `an open PR waits in Review: ${JSON.stringify(lines['stage-ship'])}`);
    // After review: one column, each card wearing its stage, its line from git or the Testing store.
    check(lines['stage-staging']?.chip === 'Staging' && /^Merged to main · (just now|\d+m ago) · Needs a staging check$/.test(lines['stage-staging']?.line ?? '') && lines['stage-staging']?.action === 'Open Testing'
      && lines['stage-staging']?.actions.includes('Mark staging checked'), `Staging: merged into origin/main, a staging check to run: ${JSON.stringify(lines['stage-staging'])}`);
    check(lines['stage-checked']?.chip === 'Staging check' && lines['stage-checked']?.line === 'Staging check passed' && lines['stage-checked']?.actions.includes('Mark in prod'), `Staging check passed from a staging-level run after the merge: ${JSON.stringify(lines['stage-checked'])}`);
    check(lines['stage-prod']?.chip === 'Prod' && lines['stage-prod']?.line === 'Tagged v26.11.12.1' && lines['stage-prod']?.action === 'In prod · Close session', `Prod from the release tag: ${JSON.stringify(lines['stage-prod'])}`);
    check(lines['stage-marked']?.actions.includes('Mark in staging') && !lines['stage-marked']?.actions.includes('Undo'), `Review offers Mark in staging, no Undo yet: ${JSON.stringify(lines['stage-marked'])}`);
    check(/^Doing: tracing the job’s query · \d+m$/.test(lines['stage-busy']?.line ?? '') && lines['stage-busy']?.action === null, `Work, busy, keeps its Doing line: ${JSON.stringify(lines['stage-busy'])}`);
    check(lines['stage-wait']?.line === 'Waiting · see above', `Work, waiting points at the strip instead of repeating the ask: ${JSON.stringify(lines['stage-wait'])}`);
    const answers: string[] = await js(`[...document.querySelectorAll('#waiting .waiting-row[data-session-id="${WAIT.id}"] .waiting-action')].map((b) => b.textContent)`);
    check(answers.length >= 2 && answers.every((a) => a.length > 0), `the waiting item offers the prompt's own options: ${JSON.stringify(answers)}`);
    check(lines['stage-review']?.place?.startsWith('stage-review'), `repo · branch on the card: ${JSON.stringify(lines['stage-review']?.place)}`);

    // 3 The rail adds nothing beside four headed columns: hidden at 1280. Stacked at 760 it shows, without empty stages.
    const wideRail = await js("(() => { const r = document.querySelector('#board .board-rail'); return r.hidden || getComputedStyle(r).display === 'none'; })()");
    check(wideRail, 'no rail at 1280, where the columns carry their own headers');
    const lane = await js("({ title: document.querySelector('#board .board-review .board-lane-title')?.textContent ?? null, ids: [...document.querySelectorAll('#board .board-review-item')].map((i) => i.dataset.sessionId), hidden: document.querySelector('#board .board-review')?.hidden ?? true })");
    check(!lane.ids.includes(REVIEW.id) && (lane.hidden || lane.title === 'More to review'), `By stage folds Ready to review into the Review column; only other items stay, as More to review: ${JSON.stringify(lane)}`);
    await capture('board-stages-paleSky-1280');
    check(await sizeTo(760), '760px window sized');
    await wait(300);
    const rail: { stage: string; text: string; h: number }[] = await js(RAIL);
    const perStage = new Map<string, number>();
    for (const card of cols.flatMap((c) => c.cards)) perStage.set(card.stage, (perStage.get(card.stage) ?? 0) + 1);
    const counted = [...perStage].every(([stage, n]) => rail.find((r) => r.stage === stage)?.text === `${STAGE_LABEL[stage as Stage]} ${n}`);
    const noZero = rail.every((r) => !/ 0$/.test(r.text)) && rail.filter((r) => r.stage !== 'research').length === perStage.size;
    check(counted && noZero && rail.every((r) => r.h >= 24), `at 760 the rail shows only stages with cards, counts matching: ${JSON.stringify({ rail, cards: cols.map((c) => [c.stage, c.cards.length]) })}`);
    const order = await js("(() => { const w = document.getElementById('waiting'), r = document.querySelector('#board .board-rail'), g = document.querySelector('#board .board-grid'); const after = (a, b) => Boolean(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)); return { waitingShown: Boolean(w && !w.hidden && w.getClientRects().length), hasWait: Boolean(w?.textContent?.length), aboveRail: after(w, r), railAboveGrid: after(r, g) }; })()");
    check(order.waitingShown && order.aboveRail && order.railAboveGrid, `Waiting on you stays above the rail and the stages: ${JSON.stringify(order)}`);
    const accent = await js(`(() => { const items = [...document.querySelectorAll('#board .board-stage .board-item')]; const bg = getComputedStyle(document.getElementById('board')).backgroundColor; return { waiting: items.filter((i) => i.querySelector(':scope > .board-card.waiting')).map((i) => getComputedStyle(i).backgroundColor !== bg), others: items.filter((i) => !i.querySelector(':scope > .board-card.waiting')).every((i) => getComputedStyle(i).backgroundColor === bg) }; })()`);
    check(accent.waiting.length && accent.waiting.every(Boolean) && accent.others, `one accent, only on the needs-you card: ${JSON.stringify(accent)}`);

    // 4 Keyboard: the toggle and the rail are buttons Tab walks through.
    await js("document.querySelector('#board .board-rail .board-rail-step').focus()");
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await wait(150);
    const tabbed = await js("document.activeElement?.dataset?.stage ?? document.activeElement?.className ?? null");
    const toggleTabbable = await js("[...document.querySelectorAll('#board .board-grouping-option')].every((b) => b.tagName === 'BUTTON' && b.tabIndex === 0 && b.getBoundingClientRect().height >= 24)");
    check(tabbed === rail[1]?.stage && toggleTabbable, `Tab moves along the rail, the toggle is tabbable at 24px: ${JSON.stringify({ tabbed, next: rail[1]?.stage, toggleTabbable })}`);

    // 5 Rail buttons: Work scrolls to its column; Research opens the Research view.
    await js("document.querySelector('#board .board-rail-step[data-stage=\"work\"]').click()");
    check(await waitFor(async () => (await js("document.activeElement?.closest('.board-stage')?.dataset.stage ?? null")) === 'work' || null, 2000), 'Work in the rail goes to the Work column');
    if (rail.some((r) => r.stage === 'research')) {
      await js("document.querySelector('#board .board-rail-step[data-stage=\"research\"]').click()");
      check(await waitFor(async () => (await js('PastelTerm.overlays.current()')) === 'research' || null, 3000), 'Research in the rail opens the Research view');
      await openBoard();
    }
    check(await sizeTo(1280), 'back to 1280px');

    // 6 Review's button opens the branch diff in the Ready to review lane.
    const reviewShown = await waitFor(() => js(`Boolean(document.querySelector('#board .board-card[data-session-id="${REVIEW.id}"]')) || null`), 8000);
    check(reviewShown, 'the Review card is back after reopening');
    await js(`document.querySelector('#board .board-card[data-session-id="${REVIEW.id}"]').closest('.board-item').querySelector('.board-stage-action').click()`);
    const diff = await waitFor(() => js(`document.querySelector('#board .board-review-item[data-session-id="${REVIEW.id}"] .board-review-diff')?.textContent?.includes('change-2.txt') || null`), 5000);
    check(diff, 'Open diff shows the branch diff in Ready to review');

    // 7 Empty stages fold to one line: the Waiting filter leaves only Work.
    await js("document.querySelector('#board .board-filter[data-filter=\"waiting\"]').click()");
    const folded = await waitFor(async () => { const c = await columns(); return c.filter((x) => x.none).length >= 3 ? c : null; }, 3000);
    check(folded && folded.filter((c) => c.none).map((c) => c.none).join('|') === 'Test · none|Review · none|After review · none', `empty stages fold: ${JSON.stringify(folded?.map((c) => c.none))}`);
    await js("document.querySelector('#board .board-filter[data-filter=\"all\"]').click()");
    // A stage heading folds its cards.
    await js("document.querySelector('#board .board-stage[data-stage=\"test\"] .board-stage-head').click()");
    const shut = await waitFor(() => js("(() => { const h = document.querySelector('#board .board-stage[data-stage=\"test\"] .board-stage-head'); return h?.getAttribute('aria-expanded') === 'false' && document.querySelectorAll('#board .board-stage[data-stage=\"test\"] .board-card').length === 0 || null; })()"), 3000);
    check(shut, 'a stage heading collapses its section');
    await js("document.querySelector('#board .board-stage[data-stage=\"test\"] .board-stage-head').click()");

    // 8 The choice persists through config-store and comes back on the next open.
    const stored = await js('window.pastel.config.get().then((s) => s.config.board.byStage)');
    await js('PastelTerm.sessionsBoard.close()');
    await openBoard();
    const back = await waitFor(async () => ((await js("document.querySelectorAll('#board .board-stage:not(.board-stage-idle)').length")) === 4 ? true : null), 5000);
    check(stored === true && back, `By stage is saved and back on reopen: ${JSON.stringify({ stored, back })}`);

    // 8b Her marks: Mark in staging moves a Review card to After review with Undo; it is kept in Petal's store (a fresh
    // read on disk, and a reopened Board), Undo puts it back. Git only moves a card forward past a mark.
    const cardNow = async (f: Fixture) => cardOf(await columns(), f);
    // Waits for the card's button (the Board redraws after each open), then clicks it.
    const clickAction = (f: Fixture, label: string) => waitFor(() => js(`(() => {
      const button = [...(document.querySelector('#board .board-card[data-session-id="${f.id}"]')?.closest('.board-item')?.querySelectorAll('.board-stage-action') ?? [])].find((b) => b.textContent === ${JSON.stringify(label)});
      button?.click();
      return Boolean(button) || null;
    })()`), 8000);
    await clickAction(MARKED, 'Mark in staging');
    const marked = await waitFor(async () => { const c = await cardNow(MARKED); return c?.stage === 'staging' && c.actions.includes('Undo') ? c : null; }, 8000);
    check(marked && marked.chip === 'Staging' && marked.line === 'Marked in staging · Needs a staging check', `Mark in staging moves it to After review, with Undo: ${JSON.stringify(marked ?? await cardNow(MARKED))}`);
    check(pipelineStore.markOf(MARKED.id, `feat/${MARKED.folder}`)?.stage === 'staging', `the mark is on disk in Petal's store: ${JSON.stringify(pipelineStore.markOf(MARKED.id, `feat/${MARKED.folder}`))}`);
    await js('PastelTerm.sessionsBoard.close()');
    await openBoard();
    const kept = await waitFor(async () => ((await cardNow(MARKED))?.stage === 'staging' ? true : null), 8000);
    check(kept, 'the mark is read back from the store when the Board opens again');
    await clickAction(MARKED, 'Undo');
    const undone = await waitFor(async () => { const c = await cardNow(MARKED); return c?.stage === 'review' ? c : null; }, 8000);
    check(undone && pipelineStore.markOf(MARKED.id, `feat/${MARKED.folder}`) === null, `Undo puts it back in Review and clears the mark: ${JSON.stringify(undone ?? await cardNow(MARKED))}`);
    await js(`window.pastel.pipeline.mark(${JSON.stringify(PROD.id)}, ${JSON.stringify(`feat/${PROD.folder}`)}, 'staging')`);
    await js('PastelTerm.sessionsBoard.close()');
    await openBoard();
    const forward = await waitFor(async () => { const c = await cardNow(PROD); return c?.stage === 'prod' ? c : null; }, 8000);
    check(forward && !forward.actions.includes('Undo'), `git is further than a staging mark: the card stays in Prod: ${JSON.stringify(forward ?? await cardNow(PROD))}`);
    await js(`window.pastel.pipeline.mark(${JSON.stringify(PROD.id)}, ${JSON.stringify(`feat/${PROD.folder}`)}, null)`);
    await clickAction(MARKED, 'Mark in staging'); // marked for the captures below
    await waitFor(async () => ((await cardNow(MARKED))?.stage === 'staging' ? true : null), 8000);

    // 9 Widths and themes: four columns at 1280, one stacked column at 760; nothing sideways. PNGs light and dark.
    for (const width of [1280, 760]) {
      check(await sizeTo(width), `${width}px window sized`);
      for (const themeId of ['paleSky', 'nightPastel']) {
        applyTheme(themeId, { persist: false });
        await wait(300);
        const shape = await js("({ columns: getComputedStyle(document.querySelector('#board .board-grid')).gridTemplateColumns.split(' ').length })");
        const over: string[] = await js(OVERFLOW);
        check(shape.columns === (width >= 1000 ? 4 : 1) && over.length === 0, `${width}px ${themeId}: ${shape.columns} columns, nothing sideways ${JSON.stringify(over)}`);
        win.webContents.invalidate();
        await wait(300);
        await capture(`board-stages-${themeId}-${width}`);
      }
    }
    applyTheme('paleSky', { persist: false });

    // 9b Prod's Close session: a confirm first, then her "conclude" goes to the tab, and the tab closes once the conclusion lands.
    check(await sizeTo(1280), 'back to 1280px for Close session');
    const prodTab: string | null = await js(`PastelTerm.tabs.ids().find((t) => PastelTerm.tabs.get(t).update?.sessionId === ${JSON.stringify(PROD.id)}) ?? null`);
    await clickAction(PROD, 'In prod · Close session');
    const confirm = await waitFor(() => js(`document.querySelector('#board .board-card[data-session-id="${PROD.id}"]')?.closest('.board-item')?.querySelector('.board-stage-confirm')?.textContent ?? null`), 3000);
    check(confirm?.startsWith('In prod. Conclude this session and close its tab?') && pasteWrites.every((w) => w.tabId !== prodTab), `Close session asks first and sends nothing yet: ${JSON.stringify(confirm)}`);
    await capture('board-stages-close-confirm');
    const pastesBefore = pasteWrites.length;
    await js(`document.querySelector('#board .board-card[data-session-id="${PROD.id}"]')?.closest('.board-item')?.querySelector('.board-stage-close-yes')?.click()`);
    const sent = await waitFor(() => pasteWrites.slice(pastesBefore).find((w) => w.tabId === prodTab && w.data.includes('conclude')) ?? null, 5000);
    check(sent && prodTab, `Conclude and close sends "conclude" to the session's tab: ${JSON.stringify(sent)}`);
    const at = new Date().toISOString();
    fs.appendFileSync(tabTranscript(PROD), `${[
      entry({ type: 'user', uuid: `${PROD.id}-c-u`, timestamp: at, cwd: cwdOf(PROD), sessionId: PROD.id, message: { role: 'user', content: 'conclude' } }),
      entry({ type: 'assistant', uuid: `${PROD.id}-c-a`, timestamp: at, cwd: cwdOf(PROD), sessionId: PROD.id, message: { role: 'assistant', content: [{ type: 'text', text: '**Conclusion:** Shipped to prod.\n\n**Result:** Tagged v26.11.12.1.\n\n**Impact:** Nothing left on this branch.' }] } }),
    ].join('\n')}\n`);
    const gone = await waitFor(async () => ((await js('PastelTerm.tabs.ids()') as string[]).includes(prodTab ?? '') ? null : true), 15000);
    check(gone, `the Prod session's tab closes once its conclusion is in: ${JSON.stringify(await js('PastelTerm.tabs.ids()'))}`);

    // 10 By repo again: the repo groups come back and the rail goes.
    await js("[...document.querySelectorAll('#board .board-grouping-option')].find((b) => b.textContent === 'By repo').click()");
    const repoAgain = await waitFor(async () => { const s = await js("({ repos: document.querySelectorAll('#board .board-repo').length, rail: document.querySelector('#board .board-rail').hidden })"); return s.repos > 0 && s.rail ? s : null; }, 3000);
    check(repoAgain && (await js('window.pastel.config.get().then((s) => s.config.board.byStage)')) === false, `By repo restores the groups and is saved: ${JSON.stringify(repoAgain)}`);
  } finally {
    await js("window.pastel.config.save({ board: { byStage: false } })");
    applyTheme('paleSky', { persist: false });
    await js('PastelTerm.sessionsBoard.close()');
    await js('PastelTerm.overlays.hideCurrent()');
    extraTabFixtures.length = 0;
    const opened: string[] = (await js('PastelTerm.tabs.ids()')).filter((t: string) => !startTabs.includes(t));
    for (const t of opened) { sessions.get(`${win.webContents.id}:${t}`)?.pty?.write('\x03'); await js(`PastelTerm.tabs.requestClose(${JSON.stringify(t)})`); }
    const closedAgain = await waitFor(async () => ((await js('PastelTerm.tabs.ids()')).length === startTabs.length ? true : null), 8000);
    check(closedAgain, `test tabs closed again: ${JSON.stringify(await js('PastelTerm.tabs.ids()'))}`);
    if (startActive) await js(`PastelTerm.tabs.activate(${JSON.stringify(startActive)})`);
    panelFixture.sessions = saved.panel;
    folderFixture.home = saved.home;
    for (const file of writtenSuites.splice(0)) fs.rmSync(file, { force: true });
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
  }
}

// Keep my place (step "keep place"): two fixture tabs. The reader's top line and the tabs carry her last ask; another tab
// that needs her wears a needs-you mark; scroll is restored per tab; back after 3 simulated minutes with changes, the
// ReturnStrip's three lines show in the strip's slot (no reflow, strip and pink line hidden, Esc dismisses) above a
// "you were here" rule; a 30-second hop shows nothing; Yes on the card logs a decision; the Board card and lane read one
// Your move; the Board's since-line names its items; History lists Running now; Copy for Slack sits in More.
// Captures light and dark at 800 and 1280.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';
import type { Kit, TabsDeps } from './snapshot';
import { assertFixtureOutsideClaude } from './snapshot-views';
import { PERMISSION_SCREEN } from './snapshot-prompts';
import { extraTabFixtures, promptWrites } from '../main/snapshot-mode';
import { resizeOffscreen } from '../main/snapshot-window';
import { harnessLine } from '../main/snapshot-shell';
import { projectRootOf } from '../main/testing-project';
import * as testingStore from '../main/testing-store';
import { recordActivity } from '../main/activity-feed';
import type { PipelineRun } from '../shared/testing';

const A_ID = 'f1ace000-0000-4000-8000-00000000a001';
const B_ID = 'f1ace000-0000-4000-8000-00000000b002';
const A_ASK = 'plan the migration for the billing schema';
const B_ASK = 'should Petal ship to /Applications or ~/Applications?';
const B_QUESTION = 'Should I also add a Dock icon?';
const WIDTHS = [800, 1280] as const;
const THEMES = ['paleSky', 'nightPastel'] as const;
const LONG = Array.from({ length: 14 }, (_, i) => `Paragraph ${i + 1}: the schema keeps invoices, credits and refunds apart, so each table can move on its own.`).join('\n\n');

const entry = (fields: Record<string, unknown>) => JSON.stringify({ isSidechain: false, ...fields });
const turn = (id: string, sessionId: string, cwd: string, prompt: string, text: string, minutesAgo: number) => {
  const at = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  return [
    entry({ type: 'user', uuid: `${id}-u`, timestamp: at, cwd, sessionId, message: { role: 'user', content: prompt } }),
    entry({ type: 'assistant', uuid: `${id}-a`, timestamp: at, cwd, sessionId, message: { role: 'assistant', content: [{ type: 'text', text }] } }),
  ];
};

function writeLog(file: string, lines: string[]): void {
  assertFixtureOutsideClaude(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

function gitRepo(cwd: string): void {
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Snapshot', '-c', 'user.email=snapshot@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'ignore' });
  fs.mkdirSync(cwd, { recursive: true });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(cwd, 'schema.sql'), 'create table invoices (id int);\n');
  git('add', '.');
  git('commit', '-q', '-m', 'start');
}

export async function placeCheck(kit: Kit, { win, openTab, sessions }: Pick<TabsDeps, 'openTab' | 'sessions'> & { win: BrowserWindow }): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme, outDir } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} keep place: ${what}`);
  const [startWidth, startHeight] = win.getContentSize();
  const sizeTo = async (width: number) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      resizeOffscreen(win, width, 900);
      if (await waitFor(async () => { win.webContents.invalidate(); return (await js('window.innerWidth')) === width; }, 3000)) return true;
    }
    return false;
  };
  const dir = path.join(outDir, 'keep-place');
  const repoA = path.join(dir, 'billing');
  const repoB = path.join(dir, 'petal-app');
  const logA = path.join(dir, 'tabs', `${A_ID}.jsonl`);
  const logB = path.join(dir, 'tabs', `${B_ID}.jsonl`);
  const startTabs: string[] = await js('PastelTerm.tabs.ids()');
  const startActive: string | null = await js('PastelTerm.tabs.active()?.id ?? null');
  const lastLooked: number = await js('window.pastel.config.get().then((s) => s.config.board.lastLooked)');
  const notesOpen: string = await js('window.pastel.config.get().then((s) => s.config.notesPanel.open)');
  const wasMinimised: boolean = await js('PastelTerm.layout.isTerminalMinimised()');
  const tabOf = (sessionId: string): Promise<string | null> => js(`PastelTerm.tabs.ids().find((t) => PastelTerm.tabs.get(t)?.update?.sessionId === ${JSON.stringify(sessionId)}) ?? null`);
  const activate = async (tabId: string) => { await js(`PastelTerm.tabs.activate(${JSON.stringify(tabId)})`); await waitFor(async () => ((await js('PastelTerm.tabs.active()?.id')) === tabId ? true : null), 3000); await wait(400); };
  const card = (): Promise<{ shown: boolean; tabId: string | null; lines: string[]; chips: string[]; answers: string[] }> => js('PastelTerm.returnStrip.state()');
  const append = (file: string, lines: string[]) => fs.appendFileSync(file, `${lines.join('\n')}\n`);

  try {
    await js('PastelTerm.getStarted.close(); PastelTerm.overlays.hideCurrent(); PastelTerm.reader.setView("replies")');
    await js('PastelTerm.layout.setTerminalMinimised(false)');
    check(await sizeTo(1280), '1280px window sized');

    // Fixture: A has a long conversation whose older reply carries status lines and whose newest is a bare "On it.";
    // B's newest reply ends asking her something ("Claude asked").
    fs.rmSync(dir, { recursive: true, force: true });
    gitRepo(repoA);
    fs.mkdirSync(repoB, { recursive: true });
    writeLog(logA, [
      ...turn('a1', A_ID, repoA, 'look at the billing schema', `**The schema has three tables.**\n\n${LONG}\n\n**Doing:** checking text sizes\n**Next:** try 160%`, 30),
      ...turn('a2', A_ID, repoA, 'and the refunds?', `**Refunds live in their own table.**\n\n${LONG}`, 25),
      ...turn('a3', A_ID, repoA, A_ASK, 'On it.', 20),
    ]);
    writeLog(logB, [...turn('b1', B_ID, repoB, B_ASK, `**/Applications is the right place.**\n\nIt is where Finder and Spotlight look first.\n\n${B_QUESTION}`, 10)]);
    extraTabFixtures.push(
      { sessionId: A_ID, transcript: logA, status: 'idle', cwd: repoA },
      { sessionId: B_ID, transcript: logB, status: 'idle', cwd: repoB },
    );
    openTab(win.webContents, { background: true });
    openTab(win.webContents, { background: true });
    const loaded = await waitFor(async () => {
      const ids = [await tabOf(A_ID), await tabOf(B_ID)];
      const counts: number[] = await js(`[${ids.map((t) => JSON.stringify(t)).join(',')}].map((t) => PastelTerm.tabs.get(t)?.update?.replies.length ?? 0)`);
      return ids.every(Boolean) && counts[0] === 3 && counts[1] === 1 ? ids as string[] : null;
    }, 15000);
    check(loaded, `both fixture tabs have their replies: ${JSON.stringify(loaded)}`);
    if (!loaded) return;
    const [tabA, tabB] = loaded as [string, string];

    // 1 Her last ask beside the session name; the strip never shows the older reply's Doing over "On it.".
    await activate(tabA);
    const top = await waitFor(async () => {
      const t: { ask: string; hidden: boolean; strip: string } = await js("({ ask: document.getElementById('reader-ask').textContent, hidden: document.getElementById('reader-ask').hidden, strip: document.getElementById('reader-status-strip').hidden ? '' : document.getElementById('reader-status-strip').textContent })");
      return !t.hidden && t.ask.startsWith('You asked · ') ? t : null;
    }, 5000);
    check(top?.ask === `You asked · ${A_ASK}`, `the reader's top line has her last ask: ${JSON.stringify(top)}`);
    check(top && !/checking text sizes|try 160%/.test(top.strip), `no older reply's Doing above the newest reply: ${JSON.stringify(top?.strip)}`);

    // 2 Needs-you mark on B's tab (Claude asked), terminal unfolded; never on the tab she is on; 24px, labelled.
    await js('PastelTerm.waiting.refresh()');
    const mark = await waitFor(async () => {
      const m = await js(`(() => {
        const of = (id) => document.querySelector('#tab-strip .tab[data-tab-id="' + id + '"] .tab-needs');
        const b = of(${JSON.stringify(tabB)});
        if (!b) return null;
        const r = b.getBoundingClientRect();
        return { label: b.getAttribute('aria-label'), w: Math.round(r.width), h: Math.round(r.height), own: Boolean(of(${JSON.stringify(tabA)})), busyDot: getComputedStyle(b.closest('.tab').querySelector('.tab-dot')).visibility, folded: PastelTerm.layout.isTerminalMinimised() };
      })()`);
      return m;
    }, 8000);
    check(mark && mark.label === 'needs you' && mark.w >= 24 && mark.h >= 24 && !mark.own && mark.busyDot === 'hidden' && !mark.folded,
      `B's tab wears the needs-you mark with the terminal open, distinct from busy; A's own tab none: ${JSON.stringify(mark)}`);

    // 3 Tab labels at 800: readable words of her ask, the title, repo and ask in the hover; the strip scrolls, labels aren't crushed.
    check(await sizeTo(800), '800px window sized');
    await wait(300);
    const labels = await js(`[${JSON.stringify(tabA)}, ${JSON.stringify(tabB)}].map((id) => {
      const tab = document.querySelector('#tab-strip .tab[data-tab-id="' + id + '"]');
      const shown = [...tab.querySelectorAll('.tab-label, .tab-label-short')].find((e) => getComputedStyle(e).display !== 'none');
      return { width: Math.round(tab.getBoundingClientRect().width), shown: shown?.textContent ?? '', room: Math.round(shown?.getBoundingClientRect().width ?? 0), title: tab.title };
    })`);
    check(labels.every((l: { width: number; room: number; title: string }) => l.width >= 150 && l.room >= 80 && /You asked: /.test(l.title)),
      `800px tabs keep readable labels and carry her ask in the hover: ${JSON.stringify(labels)}`);
    const shortB = await js(`document.querySelector('#tab-strip .tab[data-tab-id="${tabB}"] .tab-short-words').textContent`);
    check(shortB === 'Petal ship to /Applications', `a narrow tab's words are her ask's first meaningful words: ${JSON.stringify(shortB)}`);
    await capture('place-tabs-800');
    check(await sizeTo(1280), 'back to 1280px');

    // 4 The Board card and the lane read one Your move; a bare "On it." never stands in for the card's summary.
    await js("window.pastel.config.save({ board: { byStage: false, lastLooked: Date.now() - 3600000 } })");
    recordActivity({ kind: 'message', sessionId: A_ID, sessionName: 'Billing schema', branch: 'main', repo: 'billing', text: 'Asked Petal app for the release notes', toSessionId: B_ID, toSessionName: 'Petal app', target: {} });
    recordActivity({ kind: 'library', sessionId: B_ID, sessionName: 'Petal app', branch: null, repo: 'petal-app', text: 'Added "Where apps live" to the Library' });
    await wait(400);
    await js('PastelTerm.sessionsBoard.resetFilters(); PastelTerm.sessionsBoard.open()');
    const board = await waitFor(async () => {
      const b = await js(`(() => {
        const cardOf = (id) => document.querySelector('#board .board-card[data-session-id="' + id + '"]');
        const a = cardOf(${JSON.stringify(A_ID)}), b = cardOf(${JSON.stringify(B_ID)});
        if (!a || !b) return null;
        return {
          aAsk: a.querySelector('.board-ask .board-text')?.textContent ?? null, aHeadline: a.querySelector('.board-headline')?.textContent ?? null,
          bMove: b.querySelector('.board-move .board-text')?.textContent ?? null,
          lane: document.querySelector('#waiting .waiting-row[data-session-id="${B_ID}"] .waiting-text')?.textContent ?? null,
          since: [...document.querySelectorAll('#board .board-since-item')].map((i) => i.textContent),
        };
      })()`);
      return b && b.since.length >= 2 ? b : null;
    }, 8000);
    check(board && board.aAsk === A_ASK && board.aHeadline === null, `A's card shows her ask, not "On it.": ${JSON.stringify(board)}`);
    check(board && board.bMove === B_QUESTION && board.lane === B_QUESTION, `B's card and the Waiting lane read the same Your move: ${JSON.stringify({ card: board?.bMove, lane: board?.lane })}`);
    check(board && board.since.some((t: string) => t.includes('Asked Petal app for the release notes') && t.includes('Billing schema → Petal app')) && board.since.some((t: string) => t.includes('Where apps live')),
      `Since you last looked names each item and its session: ${JSON.stringify(board?.since)}`);
    for (const theme of THEMES) {
      applyTheme(theme, { persist: false });
      await wait(300);
      await capture(`place-board-${theme === 'paleSky' ? 'light' : 'dark'}-1280`);
    }
    applyTheme('paleSky', { persist: false });
    await js(`[...document.querySelectorAll('#board .board-since-open')].find((b) => b.textContent.includes('Asked Petal app'))?.click()`);
    const opened = await waitFor(async () => ((await js('PastelTerm.overlays.current()')) !== 'board' && (await js('PastelTerm.tabs.active()?.id')) === tabA ? true : null), 5000);
    check(opened, 'a since item clicks through to its session');

    // 5 History lists Running now at the top, each with her ask and Your move; picking one previews or opens it.
    await js('PastelTerm.history.open()');
    // Earlier steps can leave Favorites picked or a search typed; Running now shows on the full list.
    await js(`(() => { document.querySelector('#history-tabs [data-list="all"]')?.click(); const q = document.getElementById('history-search'); q.value = ''; q.dispatchEvent(new Event('input')); })()`);
    const running = await waitFor(async () => {
      const r = await js("({ title: document.querySelector('#history .history-running-title')?.textContent ?? null, rows: [...document.querySelectorAll('#history .history-running-row')].map((row) => ({ id: row.dataset.sessionId, text: row.textContent })) })");
      return r.rows.length >= 2 ? r : null;
    }, 8000);
    check(running && running.title === 'Running now' && running.rows.some((r: { id: string; text: string }) => r.id === A_ID && r.text.includes(`You asked ${A_ASK}`))
      && running.rows.some((r: { id: string; text: string }) => r.id === B_ID && r.text.includes(`Your move ${B_QUESTION}`)), `History's Running now: ${JSON.stringify(running)}`);
    for (const theme of THEMES) {
      applyTheme(theme, { persist: false });
      await wait(300);
      await capture(`place-history-${theme === 'paleSky' ? 'light' : 'dark'}-1280`);
    }
    applyTheme('paleSky', { persist: false });
    await js(`document.querySelector('#history .history-running-row[data-session-id="${B_ID}"]')?.click()`);
    const picked = await waitFor(async () => ((await js(`document.querySelector('#history-preview')?.dataset.sessionId === ${JSON.stringify(B_ID)} || PastelTerm.tabs.active()?.id === ${JSON.stringify(tabB)}`)) ? true : null), 5000);
    check(picked, 'picking a running session previews it, or opens its tab when History has no log for it yet');
    await js('PastelTerm.overlays.hideCurrent()');
    await activate(tabA);

    // 6 More (…) holds Copy for Slack; Copy stays in view.
    const more = await js(`(() => {
      const bar = document.querySelector('#latest .reply-copy-bar');
      const seen = (e) => Boolean(e) && e.getClientRects().length > 0;
      const before = { copy: seen([...bar.querySelectorAll('.reply-copy')].find((b) => b.textContent === 'Copy')), slack: seen(bar.querySelector('.reply-copy-slack')) };
      bar.querySelector('.reply-more-toggle').click();
      const after = { slack: seen(bar.querySelector('.reply-copy-slack')), expanded: bar.querySelector('.reply-more-toggle').getAttribute('aria-expanded'), role: bar.querySelector('.reply-copy-slack').getAttribute('role') };
      return { before, after };
    })()`);
    check(more.before.copy && !more.before.slack && more.after.slack && more.after.expanded === 'true' && more.after.role === 'menuitem', `Copy in view, Copy for Slack in More: ${JSON.stringify(more)}`);
    await js("document.querySelector('#latest .reply-copy-bar').scrollIntoView({ block: 'center' })");
    await capture('place-more-menu');
    await js("document.querySelector('#latest .reply-more-toggle').click()");

    // 7 Scroll restore: A scrolled mid-way, over to B and back with nothing new: the same place, no rule.
    await js("(() => { const r = document.getElementById('reader'); r.scrollTop = Math.min(400, r.scrollHeight - r.clientHeight - 50); })()");
    await wait(200);
    const was: number = await js("document.getElementById('reader').scrollTop");
    await activate(tabB);
    await activate(tabA);
    const back = await js("({ top: document.getElementById('reader').scrollTop, rule: document.querySelectorAll('.reader-you-were-here').length })");
    check(was > 100 && Math.abs(back.top - was) <= 4 && back.rule === 0, `scroll comes back per tab, no rule when nothing is new: ${JSON.stringify({ was, back })}`);

    // 8 ReturnStrip: leave A, three minutes pass (simulated), two replies land, a file changes, tests run, a permission waits.
    await activate(tabB);
    await wait(800); // the git snapshot taken on leaving
    append(logA, [
      ...turn('a4', A_ID, repoA, 'go ahead with the split', '**Split the invoices table.**\n\nInvoices and credits now live apart.', 0),
      ...turn('a5', A_ID, repoA, 'run the tests', '**Tests ran: 11 of 13 pass.**\n\nTwo refund tests still expect the old table.', 0),
    ]);
    fs.writeFileSync(path.join(repoA, 'migration.sql'), 'alter table invoices split;\n');
    const root = projectRootOf(repoA);
    if (root) {
      const run: PipelineRun = { id: 'place-run', by: 'claude', trigger: 'transcript', startedAt: Date.now(), finishedAt: Date.now() + 1000, state: 'failed', stages: [], totals: { passed: 11, failed: 2, skipped: 0 }, sessionId: A_ID };
      testingStore.putRun(root, run);
    }
    const screen = path.join(dir, 'permission-screen.txt');
    fs.writeFileSync(screen, `${PERMISSION_SCREEN.join('\n')}\n`);
    sessions.get(`${win.webContents.id}:${tabA}`)?.pty?.write(harnessLine(`clear; cat '${screen}'; read -r _`));
    const landed = await waitFor(async () => ((await js(`PastelTerm.tabs.get(${JSON.stringify(tabA)}).update.replies.length`)) === 5 ? true : null), 10000);
    check(landed, 'the two new replies reached A while she was on B');
    check(await js(`PastelTerm.returnStrip.setLeftAt(${JSON.stringify(tabA)}, 180000)`), 'she left A three minutes ago (simulated)');
    const readerTop = async (): Promise<number> => js("Math.round(document.getElementById('reader').getBoundingClientRect().top)");
    await js(`PastelTerm.tabs.activate(${JSON.stringify(tabA)})`);
    const shown = await waitFor(async () => { const c = await card(); return c.shown && c.tabId === tabA ? c : null; }, 10000);
    check(shown, `back on A after 3 minutes with changes: the card shows: ${JSON.stringify(shown ?? await card())}`);
    const topAtShow = await readerTop();
    await wait(1000);
    const c = await card();
    check(c.lines[0] === `You asked · run the tests · 3m ago`, `line 1, her ask: ${JSON.stringify(c.lines[0])}`);
    check(c.lines[1]?.startsWith('Since you left ·') && c.chips.includes('question waiting') && c.chips.includes('2 replies landed') && c.chips.includes('1 file changed') && c.chips.includes('tests 11/13'),
      `line 2, a counted list of what changed: ${JSON.stringify(c.chips)}`);
    check(c.lines[2]?.startsWith('Your move · Permission: Bash command · ls -la /private/tmp') && c.answers.length >= 2 && c.answers[0] === 'Yes' && c.answers.at(-1) === 'No', `line 3, her move with Yes / No: ${JSON.stringify({ line: c.lines[2], answers: c.answers })}`);
    const layout = await js(`(() => {
      const seen = (e) => Boolean(e) && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
      const rule = document.querySelectorAll('.reader-you-were-here');
      const next = rule[0]?.nextElementSibling;
      return {
        height: Math.round(document.getElementById('return-strip').getBoundingClientRect().height),
        strip: seen(document.getElementById('reader-status-strip')), pink: seen(document.querySelector('#latest .reader-asking')),
        bar: seen(document.querySelector('.permission-bar')), ownMark: seen(document.querySelector('#tab-strip .tab[aria-selected="true"] .tab-needs')),
        accents: [document.querySelector('.return-strip.rs-needs'), document.querySelector('.permission-bar'), document.querySelector('#latest .reader-asking')].filter(seen).length,
        rules: rule.length, ruleBefore: next?.dataset.replyId ?? next?.id ?? null, focus: document.activeElement?.closest('#return-strip') ? 'card' : 'elsewhere',
      };
    })()`);
    check(layout.height === 98 && (await readerTop()) === topAtShow, `fixed height, nothing reflowed as it filled: ${JSON.stringify({ height: layout.height, topAtShow, now: await readerTop() })}`);
    check(!layout.strip && !layout.pink && !layout.bar && !layout.ownMark && layout.accents === 1 && layout.focus === 'elsewhere', `the strip, the pink line and the dock's bar stand down; one accent; focus untouched: ${JSON.stringify(layout)}`);
    const firstNew: string = await js(`PastelTerm.tabs.get(${JSON.stringify(tabA)}).update.replies[1].id`);
    check(layout.rules === 1 && layout.ruleBefore === firstNew, `one "you were here" rule, above the first reply she hadn't seen: ${JSON.stringify({ rule: layout.ruleBefore, firstNew })}`);
    for (const width of WIDTHS) {
      check(await sizeTo(width), `${width}px window sized`);
      for (const theme of THEMES) {
        applyTheme(theme, { persist: false });
        await wait(300);
        const at = await js("({ shown: !document.getElementById('return-strip').hidden, height: Math.round(document.getElementById('return-strip').getBoundingClientRect().height), sideways: document.getElementById('return-strip').scrollWidth - document.getElementById('return-strip').clientWidth <= 1 || getComputedStyle(document.getElementById('return-strip')).overflow === 'hidden', page: document.documentElement.scrollWidth - window.innerWidth })");
        check(at.shown && at.height === 98 && at.page <= 1, `${width}px ${theme}: the card holds its height, nothing sideways: ${JSON.stringify(at)}`);
        await capture(`place-return-${theme === 'paleSky' ? 'light' : 'dark'}-${width}`);
      }
    }
    applyTheme('paleSky', { persist: false });
    check(await sizeTo(1280), 'back to 1280px');

    // 9 Yes on the card answers through the dock's one path and logs the decision; Your calls lists it under her notes.
    const promptsBefore = promptWrites.length;
    await js("document.querySelector('#return-strip .rs-answer').click()");
    const answered = await waitFor(() => (promptWrites.length > promptsBefore ? promptWrites.slice(promptsBefore) : null), 5000);
    check(answered, `the card's Yes reaches the prompt: ${JSON.stringify(answered)}`);
    const calls = await waitFor(async () => { const l = await js(`window.pastel.decisions.list(${JSON.stringify(A_ID)})`); return Array.isArray(l) && l.length ? l : null; }, 5000);
    check(calls?.[0]?.kind === 'permission' && calls[0].choice === 'Yes' && calls[0].tool === 'ls -la /private/tmp', `the decision is logged in Petal's store: ${JSON.stringify(calls)}`);
    await js('PastelTerm.notesPanel.showCalls()');
    const listed = await waitFor(() => js("document.querySelector('#notes-panel .your-calls li')?.textContent ?? null"), 5000);
    check(listed?.startsWith('You approved ls -la /private/tmp'), `Your calls under the notes: ${JSON.stringify(listed)}`);
    await capture('place-your-calls');
    await js('PastelTerm.notesPanel.setOpen(false)');

    // 10 Esc dismisses it, without reaching the terminal.
    const writesBefore = promptWrites.length;
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    const dismissed = await waitFor(async () => ((await card()).shown ? null : true), 3000);
    check(dismissed && promptWrites.length === writesBefore, 'Esc dismisses the card');

    // 11 A 30-second hop with a new reply shows nothing.
    await activate(tabB);
    append(logA, [...turn('a6', A_ID, repoA, 'one more', 'Done.', 0)]);
    await waitFor(async () => ((await js(`PastelTerm.tabs.get(${JSON.stringify(tabA)}).update.replies.length`)) === 6 ? true : null), 10000);
    await js(`PastelTerm.returnStrip.setLeftAt(${JSON.stringify(tabA)}, 30000)`);
    await activate(tabA);
    await wait(1500);
    check(!(await card()).shown, 'a 30-second hop shows no card');
  } finally {
    applyTheme('paleSky', { persist: false });
    await js(`PastelTerm.returnStrip.dismiss(); PastelTerm.overlays.hideCurrent(); PastelTerm.sessionsBoard.resetFilters(); PastelTerm.layout.setTerminalMinimised(${wasMinimised})`);
    await js(`window.pastel.config.save({ board: { lastLooked: ${Number(lastLooked) || 0} }, notesPanel: { open: ${JSON.stringify(notesOpen)} } }).then(() => PastelTerm.notesPanel.loadPrefs())`);
    extraTabFixtures.length = 0;
    const opened: string[] = (await js('PastelTerm.tabs.ids()')).filter((t: string) => !startTabs.includes(t));
    for (const t of opened) { sessions.get(`${win.webContents.id}:${t}`)?.pty?.write('\x03'); await js(`PastelTerm.tabs.requestClose(${JSON.stringify(t)})`); }
    const closed = await waitFor(async () => ((await js('PastelTerm.tabs.ids()')).length === startTabs.length ? true : null), 8000);
    check(closed, `test tabs closed again: ${JSON.stringify(await js('PastelTerm.tabs.ids()'))}`);
    if (startActive) await js(`PastelTerm.tabs.activate(${JSON.stringify(startActive)})`);
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
  }
}

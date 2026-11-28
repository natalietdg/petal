// Power-user features (PASTEL_SNAPSHOT_MODE=power-users): each new feature driven from fixtures, captured light and dark at 1280px,
// each capture logged with a DOM assertion that the feature is really on screen. Never a real claude; fixtures only.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { BrowserWindow } from 'electron';
import type { Kit, TabsDeps } from './snapshot';
import { assertFixtureOutsideClaude } from './snapshot-views';
import { resizeTo } from './snapshot-tables';
import { FINISHED_ID, writeAgentsFixture } from './snapshot-agents-fixture';
import { extraTabFixtures, fixtureFile, folderFixture, historyFixture, launchCardsFixture, panelFixture } from '../main/snapshot-mode';
import { harnessLine } from '../main/snapshot-shell';
import { transcriptPath, type SessionFile } from '../main/claude-session';
import { backupHash } from '../main/reply-files-checkpoints';
import { resizeOffscreen } from '../main/snapshot-window';
import type { SessionRecord } from '../main/history';

const THEMES = ['paleSky', 'nightPastel'] as const; // one light, one dark
const WIDTH = 1280;
const RISKY_COMMAND = 'rm -rf ./exports && mv a.txt /etc/b.txt';
const DASHED = '╌'.repeat(40);
const FIND_WORD = 'pu-find-target';

const id = (n: number) => `9e000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const REVIEW_ID = id(1); // idle, on a branch one commit ahead: Ready to review
const OUTSIDE_ID = id(2); // busy outside Petal: the Stop following confirm
const GARDEN_ID = id(3); // waiting tabs for the strip and ⌘J
const RECIPE_ID = id(4);

const entry = (fields: Record<string, unknown>) => JSON.stringify({ isSidechain: false, ...fields });
const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();

// One prompt and reply, with token usage so the Board's usage line has something to count.
function writeSession(file: string, sessionId: string, cwd: string, prompt: string, reply: string, ageMinutes: number): void {
  assertFixtureOutsideClaude(file);
  const lines = [
    entry({ type: 'user', uuid: `${sessionId}-u`, timestamp: minutesAgo(ageMinutes + 1), cwd, sessionId, message: { role: 'user', content: prompt } }),
    entry({ type: 'assistant', uuid: `${sessionId}-a`, timestamp: minutesAgo(ageMinutes), cwd, sessionId, message: {
      id: `msg-${sessionId}`, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: reply }],
      usage: { input_tokens: 1200, cache_creation_input_tokens: 4000, cache_read_input_tokens: 9000, output_tokens: 800 },
    } }),
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
}

// A real repo: main with one commit, then feature-cart one commit ahead (the branch's reflog names main as its base).
function gitRepoAhead(repo: string): void {
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Snapshot', '-c', 'user.email=snapshot@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'cart.ts'), 'export const total = 0;\n');
  git('add', '.');
  git('commit', '-q', '-m', 'Start the cart');
  git('checkout', '-q', '-b', 'feature-cart');
  fs.writeFileSync(path.join(repo, 'cart.ts'), 'export const total = 0;\nexport const qty = 1;\nexport const round = Math.round;\n');
  git('commit', '-q', '-am', 'Count quantities');
}

// Edit and Write in one turn, as Claude Code logs them: the reply's files row lists both.
function filesTurn(cwd: string): string {
  const at = new Date().toISOString();
  const base = { isSidechain: false, cwd, timestamp: at };
  const code = path.join(cwd, 'src', 'cart.ts');
  const notes = path.join(cwd, 'NOTES.md');
  const lines = [
    { ...base, type: 'user', uuid: 'pu-files-u', message: { role: 'user', content: 'fix the cart and write notes' } },
    // Claude Code's checkpoint before the reply: cart.ts saved as v1, NOTES.md not there yet (null).
    { type: 'file-history-snapshot', messageId: 'pu-files-u', isSnapshotUpdate: false, snapshot: { messageId: 'pu-files-u', timestamp: at, trackedFileBackups: {
      [code]: { backupFileName: `${backupHash(code)}@v1`, version: 1, backupTime: at },
      [notes]: { backupFileName: null, version: 1, backupTime: at },
    } } },
    { ...base, type: 'assistant', uuid: 'pu-files-e', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'pu-t1', name: 'Edit', input: { file_path: code, old_string: 'a', new_string: 'b' } }] } },
    { ...base, type: 'user', uuid: 'pu-files-r1', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'pu-t1', content: 'ok' }] }, toolUseResult: { filePath: code, originalFile: 'a\n' } },
    { ...base, type: 'assistant', uuid: 'pu-files-w', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'pu-t2', name: 'Write', input: { file_path: notes, content: '# Cart notes\n' } }] } },
    { ...base, type: 'user', uuid: 'pu-files-r2', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'pu-t2', content: 'ok' }] }, toolUseResult: { type: 'create', filePath: notes, originalFile: null } },
    { ...base, type: 'assistant', uuid: 'pu-files-d', message: { role: 'assistant', content: [{ type: 'text', text: '**Totals count quantity now.**\n\nNotes are in NOTES.md.' }] } },
  ];
  return lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
}

// Claude Code's own usage-limit line: an API error entry with the reset time in seconds.
const limitLine = (): string => entry({
  type: 'assistant', uuid: 'pu-limit', timestamp: new Date().toISOString(), isApiErrorMessage: true, apiError: 'usage_limit_reached',
  quotaLimits: { resetsAt: Math.floor(Date.now() / 1000) + 2 * 3600, rateLimitType: 'five_hour' },
  message: { role: 'assistant', content: [{ type: 'text', text: 'You’ve hit your 5-hour limit' }] },
}) + '\n';

const decideReply = (headline: string, decide: string) => `**${headline}**\n\n**Doing:** nothing, waiting for you\n\n**Decide:** ${decide}`;

const ANSWER_REPLY = [
  '**Sections now fold under the summary.**',
  '',
  '**Abstract.** The headline, abstract and status lines stay open; every section below folds under its heading.',
  '',
  '## 1. What changed',
  '',
  'Each heading is a row with a chevron.',
  '',
  '## 2. Why it matters',
  '',
  'The summary is what she reads first; the detail is one click away.',
  '',
  '**Doing:** folding sections under the summary.',
  '**Next:** open a long reply and try Expand all.',
].join('\n');

const SLACK_REPLY = '**Copying a reply keeps its look.**\n\nThe Slack copy turns headings bold and tables into lines.\n\n| Look | Copy |\n| --- | --- |\n| Bold | `*bold*` |';

export async function powerUsersCheck(kit: Kit, { win, openTab, activeSession }: Pick<TabsDeps, 'openTab' | 'activeSession'> & { win: BrowserWindow }): Promise<void> {
  const { wait, waitFor, log, capture, applyTheme, outDir } = kit;
  // A thrown page script names its own code, so a failure says which step broke.
  const js: Kit['js'] = (code) => kit.js(code).catch((error: Error) => { throw new Error(`${error.message} in: ${code.slice(0, 160)}`); });
  const dir = path.join(outDir, 'power-users');
  const saved = { panel: { ...panelFixture }, home: folderFixture.home, records: historyFixture.records };
  const fixture = fixtureFile() ?? '';
  const fixtureBefore = fixture ? fs.readFileSync(fixture, 'utf8') : null;
  const startTabs: string[] = await js('PastelTerm.tabs.ids()');
  const firstTab = startTabs[0];
  const [startWidth, startHeight] = win.getContentSize();

  // Both themes: the assertion is read in each (it must hold on screen), then the capture. Probes return page JSON.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const shoot = async (feature: string, what: string, probe: string, ok: (value: any) => boolean, prepare?: () => Promise<unknown>) => {
    for (const theme of THEMES) {
      applyTheme(theme, { persist: false });
      await wait(300);
      if (prepare) await prepare();
      const value = await waitFor(async () => { const v = await js(probe); return ok(v) ? v : null; }, 8000);
      log(`${value ? 'ok' : 'FAIL'} power users: ${feature} ${theme}: ${what}: ${JSON.stringify(value ?? await js(probe)).slice(0, 400)}`);
      win.webContents.invalidate();
      await capture(`pu-${feature}-${theme}`);
    }
    applyTheme('paleSky', { persist: false });
  };
  const note = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} power users: ${what}`);
  const showSample = async (replyId: string, markdown: string) => {
    if (await js(`document.getElementById('latest').dataset.replyId === ${JSON.stringify(replyId)}`)) return true;
    await js(`PastelTerm.reader.update(${JSON.stringify({ state: 'live', sessionId: 'snapshot-fixture', replies: [{ id: replyId, timestamp: new Date().toISOString(), prompt: 'show me', markdown }] })})`);
    return waitFor(async () => (await js(`document.getElementById('latest').dataset.replyId === ${JSON.stringify(replyId)}`)) || null, 5000);
  };
  const closeOverlays = () => js('(() => { PastelTerm.getStarted.close(); const open = PastelTerm.overlays.current(); if (open) PastelTerm.overlays.hide(open); })()');
  const toTop = () => js("document.getElementById('reader').scrollTop = 0");
  const extraTabsClosed = async () => {
    const opened: string[] = (await js('PastelTerm.tabs.ids()')).filter((t: string) => !startTabs.includes(t));
    for (const t of opened) await js(`PastelTerm.tabs.requestClose(${JSON.stringify(t)})`);
    return waitFor(async () => ((await js('PastelTerm.tabs.ids()')).length === startTabs.length ? true : null), 8000);
  };

  try {
    // Fixtures: a stand-in ~/.claude (session logs for the usage line, a file-history folder for Put files back),
    // a repo one commit ahead, and two live sessions outside Petal.
    fs.rmSync(dir, { recursive: true, force: true });
    const home = path.join(dir, 'claude-home');
    folderFixture.home = home;
    fs.mkdirSync(path.join(home, 'file-history', 'snapshot-fixture'), { recursive: true });
    const shop = path.join(dir, 'repos', 'shop');
    gitRepoAhead(shop);
    const garden = path.join(dir, 'repos', 'garden-planner');
    fs.mkdirSync(path.join(garden, '.git'), { recursive: true });
    fs.writeFileSync(path.join(garden, '.git', 'HEAD'), 'ref: refs/heads/raised-beds\n');
    writeSession(transcriptPath({ cwd: shop, sessionId: REVIEW_ID }), REVIEW_ID, shop, 'count quantities in the cart', '**Totals count quantity now.**', 6);
    writeSession(transcriptPath({ cwd: garden, sessionId: OUTSIDE_ID }), OUTSIDE_ID, garden, 'plan the raised beds', '**The beds fit along the south fence.**\n\n**Doing:** measuring the shade line', 2);
    panelFixture.sessions = [
      { pid: 0, sessionId: REVIEW_ID, cwd: shop, kind: 'interactive', entrypoint: 'cli', status: 'idle', updatedAt: Date.now() - 6 * 60_000 },
      { pid: 0, sessionId: OUTSIDE_ID, cwd: garden, kind: 'interactive', entrypoint: 'cli', status: 'busy', updatedAt: Date.now() - 2 * 60_000 },
    ] as SessionFile[];
    panelFixture.outside = true;

    await closeOverlays();
    note(await resizeTo(kit, win, WIDTH), `window at ${WIDTH}px`);
    resizeOffscreen(win, WIDTH, 900);
    await js(`PastelTerm.tabs.activate(${JSON.stringify(firstTab)})`);
    await js("PastelTerm.reader.setView('replies')");
    await win.webContents.capturePage(); // warm-up: the run's first offscreen frame can be stale

    // ── Reader: Terminal look, Just the answer, Copy for Slack ──
    await js("window.pastel.look.setReading('terminal')");
    await waitFor(async () => (await js('document.documentElement.dataset.reading')) === 'terminal' || null, 5000);
    await showSample('pu-answer', ANSWER_REPLY);
    await toTop();
    await shoot('terminal-look', 'Terminal reading look: mono headline and status', `(() => ({
      reading: document.documentElement.dataset.reading,
      headlineFont: getComputedStyle(document.querySelector('#latest .headline')).fontFamily,
      statusFont: getComputedStyle(document.querySelector('#reader .status') ?? document.body).fontFamily,
    }))()`, (v) => v.reading === 'terminal' && /Mono/.test(v.headlineFont) && /Mono/.test(v.statusFont), () => showSample('pu-answer', ANSWER_REPLY));
    await js("window.pastel.look.setReading('newspaper')");
    await waitFor(async () => (await js('document.documentElement.dataset.reading')) === 'newspaper' || null, 5000);

    const ANSWER_PROBE = `(() => {
      const b = document.getElementById('just-answer-toggle');
      const prose = document.querySelector('#latest .prose');
      const hidden = prose ? [...prose.children].filter((c) => getComputedStyle(c).display === 'none').length : -1;
      return { button: b?.textContent ?? null, pressed: b?.getAttribute('aria-pressed') ?? null, on: document.documentElement.hasAttribute('data-just-answer'), hidden, more: document.querySelector('#latest .answer-more')?.textContent ?? null };
    })()`;
    const startAnswer = await js(ANSWER_PROBE);
    if (startAnswer.on) await js("document.getElementById('just-answer-toggle').click()");
    await shoot('just-answer-off', 'Just the answer off: the full reply shows', ANSWER_PROBE,
      (v) => v.button === 'Just the answer' && v.pressed !== 'true' && !v.on && v.hidden === 0, async () => { await showSample('pu-answer', ANSWER_REPLY); await toTop(); });
    await js("document.getElementById('just-answer-toggle').click()");
    await shoot('just-answer-on', 'Just the answer on: pressed, sections folded away, Show the full reply', ANSWER_PROBE,
      (v) => v.pressed === 'true' && v.on && v.hidden > 0 && v.more === 'Show the full reply', async () => { await showSample('pu-answer', ANSWER_REPLY); await toTop(); });
    await js("document.getElementById('just-answer-toggle').click()"); // off again, as saved before
    note(!(await js(ANSWER_PROBE)).on, 'Just the answer turned back off');

    await js('navigator.clipboard.writeText = async (text) => { window.__slack = text; }; window.__slack = null; true');
    await shoot('copy-slack', 'Copy for Slack beside Copy; a click writes Slack text', `(() => ({
      slack: document.querySelector('#latest .reply-copy-slack')?.textContent ?? null,
      copy: document.querySelector('#latest .reply-copy:not(.reply-copy-slack)')?.textContent ?? null,
      wrote: window.__slack,
    }))()`, (v) => v.copy === 'Copy' && /^(Copy for Slack|Copied)$/.test(v.slack ?? '') && /^\*Copying a reply keeps its look\.\*/.test(v.wrote ?? ''), async () => {
      await showSample('pu-slack', SLACK_REPLY);
      await js("window.__slack = null; document.querySelector('#latest .reply-copy-slack')?.click()");
      await js("document.querySelector('#latest .reply-copy-bar')?.scrollIntoView({ block: 'center' })");
    });
    await js('delete navigator.clipboard.writeText; true');

    // ── Customize: Look's Calm reading and Terminal cards, Network ──
    const cardProbe = (title: string) => `(() => {
      const card = [...document.querySelectorAll('#customize-body .cz-card')].find((c) => c.querySelector('.cz-card-title')?.textContent === ${JSON.stringify(title)});
      if (!card) return null;
      card.scrollIntoView({ block: 'center' });
      return { title: ${JSON.stringify(title)}, toggles: [...card.querySelectorAll('input.cz-calm-toggle')].map((i) => i.dataset.calm), copyOnSelect: Boolean(card.querySelector('input.cz-terminal-copy')),
        font: Boolean(card.querySelector('input.cz-command')), text: card.innerText.replace(/\\s+/g, ' ').slice(0, 160) };
    })()`;
    await js("PastelTerm.customize.open('look')");
    await shoot('customize-calm', 'Customize › Look Calm reading card with its three switches', cardProbe('Calm reading'),
      (v) => v && ['stillMotion', 'easyReading', 'readerFirst'].every((k) => v.toggles.includes(k)));
    await shoot('customize-terminal', 'Customize › Look Terminal card: font, Copy on select', cardProbe('Terminal'), (v) => v && v.copyOnSelect && v.font);
    await js("PastelTerm.customize.show('network')");
    await shoot('customize-network', 'Customize › Network: Updates switch and What leaves this Mac table', `(() => ({
      tab: document.querySelector('#customize-tabs [aria-selected="true"]')?.textContent ?? null,
      updates: Boolean(document.querySelector('#customize-body input.cz-net-updates')),
      rows: [...document.querySelectorAll('#customize-body table.cz-net-table tbody tr th')].map((t) => t.textContent),
    }))()`, (v) => v.tab === 'Network' && v.updates && v.rows.some((r: string) => /Update check/.test(r)));
    await js('PastelTerm.customize.close()');

    // ── Add Session: Ask me before ──
    await js("PastelTerm.repos.open('', 'session')");
    await shoot('ask-before', 'Add Session’s Ask me before select with its three choices, usual by default', `(() => {
      const row = document.querySelector('#repos .repos-ask-before');
      const select = row?.querySelector('select');
      return row && !row.hidden ? { label: row.innerText.split('\\n')[0], value: select.value, options: [...select.options].map((o) => o.textContent) } : null;
    })()`, (v) => v && v.value === 'usual' && v.options.length === 3 && /Ask me before/.test(v.label));
    await js('PastelTerm.repos.close()');

    // ── History with repo and branch filters ──
    const historyDir = path.join(dir, 'history');
    const record = (n: number, title: string, repo: string, branch: string): SessionRecord => {
      const sessionId = id(20 + n);
      const file = path.join(historyDir, `${sessionId}.jsonl`);
      writeSession(file, sessionId, path.join(historyDir, repo), `work on ${title}`, `**${title} is done.**`, 30 + n);
      return { sessionId, file, cwd: path.join(historyDir, repo), title, firstPrompt: `work on ${title}`, lastAt: Date.now() - n * 60_000, messages: 2, messagesExact: true, repo, branch } as SessionRecord;
    };
    historyFixture.records = [record(1, 'Cart totals', 'shop', 'feature-cart'), record(2, 'Checkout copy', 'shop', 'main'), record(3, 'Rate limits', 'api', 'main')];
    await js('PastelTerm.history.open()');
    await waitFor(async () => ((await js("[...document.querySelectorAll('#history-repo option')].length")) >= 3 ? true : null), 8000);
    await js("(() => { const s = document.getElementById('history-repo'); s.value = 'shop'; s.dispatchEvent(new Event('change')); })()");
    await wait(300);
    await js("(() => { const s = document.getElementById('history-branch'); s.value = 'feature-cart'; s.dispatchEvent(new Event('change')); })()");
    await shoot('history-filters', 'History filtered to repo shop, branch feature-cart', `(() => ({
      repo: document.getElementById('history-repo')?.value, branch: document.getElementById('history-branch')?.value,
      repos: [...document.querySelectorAll('#history-repo option')].map((o) => o.textContent),
      rows: [...document.querySelectorAll('.history-row')].filter((r) => r.offsetParent).map((r) => r.querySelector('.history-meta')?.innerText.replace(/\\s+/g, ' ') ?? r.innerText.slice(0, 60)),
    }))()`, (v) => v.repo === 'shop' && v.branch === 'feature-cart' && v.rows.length >= 1 && v.rows.every((r: string) => /shop/.test(r) && /feature-cart/.test(r)));
    await js('PastelTerm.history.close()');
    historyFixture.records = saved.records;

    // ── Agents tree with Read report open ──
    const agentsDir = path.join(path.dirname(fixture), 'snapshot-fixture', 'subagents');
    writeAgentsFixture(agentsDir);
    // A child of the finished agent, so the dropdown shows the tree.
    const child = path.join(agentsDir, 'agent-fx4child.jsonl');
    fs.writeFileSync(child, entry({ isSidechain: true, type: 'user', timestamp: minutesAgo(3), message: { role: 'user', content: 'Measure the header gap' } }) + '\n'
      + entry({ isSidechain: true, type: 'assistant', timestamp: minutesAgo(2), message: { role: 'assistant', content: [{ type: 'text', text: 'Gap is 12px.' }], stop_reason: 'end_turn' } }) + '\n');
    fs.writeFileSync(path.join(agentsDir, 'agent-fx4child.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Measure the header gap', parentAgentId: FINISHED_ID }));
    await closeOverlays();
    await js(`PastelTerm.tabs.activate(${JSON.stringify(firstTab)})`);
    await js('PastelTerm.notesPanel.setOpen(false)');
    await js('PastelTerm.sessionsPanel.refresh()');
    await waitFor(() => js("(() => { const c = document.getElementById('agents-chip'); return c && !c.hidden ? true : null; })()"), 8000);
    await js("PastelTerm.agentsMenu.isOpen() || document.getElementById('agents-chip').click()");
    const tree = await waitFor(() => js(`(() => {
      const rows = [...document.querySelectorAll('#agents-menu .agents-menu-row')];
      const childRow = document.querySelector('#agents-menu .agents-menu-child');
      return rows.length >= 4 && childRow ? { rows: rows.length, child: childRow.getAttribute('aria-label') } : null;
    })()`), 8000);
    note(tree && /launched by the agent above/.test(tree.child ?? ''), `the agents dropdown nests the child under its parent: ${JSON.stringify(tree)}`);
    await js(`document.querySelector('#agents-menu .agents-menu-row[data-agent-id="${FINISHED_ID}"]')?.click()`);
    await waitFor(() => js("Boolean(document.querySelector('#agent-panel .agent-panel-report')) || null"), 6000);
    await js("document.querySelector('#agent-panel .agent-panel-report').click()");
    await shoot('agents-report', 'agent panel with Read report open on the finished agent', `(() => ({
      title: document.querySelector('#agent-panel .agent-panel-title')?.textContent ?? null,
      button: document.querySelector('#agent-panel .agent-panel-report')?.textContent ?? null,
      report: document.querySelector('#agent-panel article.agent-report-page')?.innerText.slice(0, 120) ?? null,
    }))()`, (v) => v.button === 'Back to steps' && /Header spacing checked\./.test(v.report ?? ''));
    await js('PastelTerm.agentPanel.hide()');

    // ── Permission card with risk tags, drawn into the fixture tab's shell ──
    const session = activeSession(win.webContents.id);
    if (!session) throw new Error('power users: no fixture tab');
    const screen = path.join(outDir, 'screen-pu-permission.txt');
    fs.writeFileSync(screen, [' Bash command', ' Delete exports and move a file', DASHED, ` ${RISKY_COMMAND}`, DASHED, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. Yes, and don’t ask again', '   3. No', '', ' Esc to cancel · Tab to amend'].join('\n') + '\n');
    session.pty.write('\x03');
    await wait(200);
    session.pty.write(harnessLine(`clear; cat '${screen}'; read -r _`));
    await shoot('permission-risks', `permission card for "${RISKY_COMMAND}" tags deletes, overwrites and outside`, `(() => {
      const bar = document.querySelector('.permission-bar');
      return bar && !bar.hidden ? { tags: [...bar.querySelectorAll('.pb-risk')].map((t) => t.textContent), classes: [...bar.querySelectorAll('.pb-risk')].map((t) => t.className),
        note: bar.querySelector('.pb-risk-note')?.textContent ?? null, details: bar.querySelector('.pb-details')?.textContent ?? null } : null;
    })()`, (v) => v && ['deletes', 'overwrites', 'outside'].every((k) => v.classes.some((c: string) => c.includes(`pb-risk-${k}`))));
    session.pty.write('\x03');
    await wait(300);
    session.pty.write(harnessLine('clear'));
    await waitFor(() => js("(() => { const b = document.querySelector('.permission-bar'); return !b || b.hidden ? true : null; })()"), 5000);

    // ── Terminal find bar with a query and its count ──
    session.pty.write(harnessLine(`for i in 1 2 3; do echo ${FIND_WORD} line $i; done`));
    await waitFor(async () => ((await js(`PastelTerm.tabs.active().term.buffer.active.length`)) > 0 && (await js(`(() => { const b = PastelTerm.tabs.active().term.buffer.active; return Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('\\n'); })()`)).includes(`${FIND_WORD} line 3`)) || null, 8000);
    await js('PastelTerm.tabs.active().term.focus()');
    win.webContents.send('reader:find');
    await waitFor(() => js("(() => { const b = document.querySelector('.term-find-bar'); return b && !b.hidden ? true : null; })()"), 4000);
    await js(`(() => { const i = document.querySelector('.term-find-input'); i.value = ${JSON.stringify(FIND_WORD)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await shoot('terminal-find', `terminal find bar open on "${FIND_WORD}" with a count`, `(() => {
      const bar = document.querySelector('.term-find-bar');
      return bar && !bar.hidden ? { query: bar.querySelector('.term-find-input')?.value, count: bar.querySelector('.term-find-count')?.textContent ?? '' } : null;
    })()`, (v) => v && v.query === FIND_WORD && /^\d+ of [3-9]\d*$/.test(v.count));
    await js("document.querySelector('.term-find-close')?.click()");

    // ── Files this reply made, Read in Petal, Put files back; then the usage-limit banner ──
    if (fixtureBefore !== null) {
      const work = path.join(dir, 'work');
      fs.mkdirSync(path.join(work, 'src'), { recursive: true });
      fs.writeFileSync(path.join(work, 'src', 'cart.ts'), 'b\n');
      fs.writeFileSync(path.join(work, 'NOTES.md'), '# Cart notes\n\nTotals now count **quantity**, rounded once at the end.\n');
      const cart = path.join(work, 'src', 'cart.ts');
      fs.writeFileSync(path.join(home, 'file-history', 'snapshot-fixture', `${backupHash(cart)}@v1`), 'a\n'); // cart.ts before the reply
      fs.appendFileSync(fixture, filesTurn(work));
      const FILES_PROBE = `(() => {
        const row = document.querySelector('#latest section.rf-row');
        return row ? { head: row.querySelector('.rf-head')?.textContent ?? null, files: [...row.querySelectorAll('.rf-name')].map((n) => n.textContent),
          buttons: [...row.querySelectorAll('.rf-actions button')].map((b) => b.textContent),
          putBack: (() => { const b = row.parentElement?.querySelector('.rf-put-back button') ?? document.querySelector('#latest .rf-put-back button'); return b ? { text: b.textContent, disabled: b.disabled } : null; })() } : null;
      })()`;
      const scrollToFiles = () => js("document.querySelector('#latest section.rf-row')?.scrollIntoView({ block: 'center' })");
      await shoot('reply-files', 'Files this reply made or changed, with Read in Petal on the .md', FILES_PROBE,
        (v) => v && /Files this reply made/.test(v.head ?? '') && v.files.length === 2 && v.buttons.includes('Read in Petal'), scrollToFiles);
      await shoot('put-back', 'Put files back… offered (a checkpoint folder exists for this session)', FILES_PROBE,
        (v) => v?.putBack && /^Put files back/.test(v.putBack.text) && !v.putBack.disabled, scrollToFiles);
      // The panel itself: each file before vs now from the checkpoint, Restore or Remove per file, Restore all. Closed unanswered.
      const openPutBack = async () => {
        if (await js("Boolean(document.querySelector('dialog.rf-put-back-view')?.open)")) return;
        await js("document.querySelector('#latest .rf-put-back button')?.click()");
      };
      await shoot('put-back-panel', 'Put files back panel: cart.ts to Restore with its diff, NOTES.md to Remove, Restore all', `(() => {
        const d = document.querySelector('dialog.rf-put-back-view');
        return d?.open ? { title: d.querySelector('.rf-title')?.textContent ?? '', all: [...d.querySelectorAll('.rf-reader-head .rf-actions button')].map((b) => b.textContent),
          files: [...d.querySelectorAll('li.rf-put-file')].map((li) => ({ name: li.querySelector('.rf-name')?.textContent ?? '', action: li.querySelector('.rf-actions button')?.textContent ?? null,
            status: li.querySelector(':scope > p.rf-note')?.textContent ?? '', diff: Boolean(li.querySelector('details.rf-diff pre, details.rf-diff code')) })) } : null;
      })()`, (v) => v && v.title === 'Put files back' && v.all.includes('Restore all') && v.files.length === 2
        && v.files.some((f: { name: string; action: string | null; diff: boolean }) => /cart\.ts$/.test(f.name) && f.action === 'Restore' && f.diff)
        && v.files.some((f: { name: string; action: string | null; status: string }) => /NOTES\.md$/.test(f.name) && f.action === 'Remove (keeps a copy)' && /created it/.test(f.status)), openPutBack);
      await js("(() => { const d = document.querySelector('dialog.rf-put-back-view'); d?.close(); d?.remove(); })()");
      note(fs.readFileSync(cart, 'utf8') === 'b\n', 'the panel wrote nothing: cart.ts is as the reply left it');
      await js("[...document.querySelectorAll('#latest .rf-actions button')].find((b) => b.textContent === 'Read in Petal')?.click()");
      await shoot('read-in-petal', 'Read in Petal dialog shows NOTES.md rendered', `(() => {
        const d = document.querySelector('dialog.rf-reader');
        return d?.open ? { name: d.getAttribute('aria-label'), body: d.querySelector('article.rf-reader-body')?.innerText.slice(0, 120) ?? '' } : null;
      })()`, (v) => v && /NOTES\.md/.test(v.name ?? '') && /Cart notes/.test(v.body));
      await js("(() => { const d = document.querySelector('dialog.rf-reader'); d?.close(); d?.remove(); })()");

      fs.appendFileSync(fixture, limitLine());
      await shoot('usage-limit', 'usage-limit banner with its reset time and Remind me', `(() => {
        const n = document.querySelector('p.usage-limit-notice');
        return n && !n.hidden ? { headline: n.querySelector('.usage-limit-headline')?.textContent ?? '', finished: n.querySelector('.usage-limit-finished')?.textContent ?? '', remind: n.querySelector('.usage-limit-remind')?.textContent ?? null } : null;
      })()`, (v) => v && /^Usage limit reached\. Resets (tomorrow )?at /.test(v.headline) && v.remind === 'Remind me', toTop);
      fs.writeFileSync(fixture, fixtureBefore);
      note(await waitFor(() => js("(() => { const n = document.querySelector('p.usage-limit-notice'); return !n || n.hidden ? true : null; })()"), 8000), 'usage-limit banner gone once the fixture is put back');
    } else {
      note(false, 'no fixture transcript: reply files, put back and usage limit need PASTEL_SNAPSHOT_FAKE_JSONL');
    }

    // ── Waiting strip with an item in another tab, then ⌘J lands on it ──
    const waitDir = path.join(dir, 'waiting');
    const gardenLog = path.join(waitDir, `${GARDEN_ID}.jsonl`);
    const recipeLog = path.join(waitDir, `${RECIPE_ID}.jsonl`);
    writeSession(gardenLog, GARDEN_ID, path.join(waitDir, 'garden'), 'add a watering schedule', decideReply('The watering schedule is half built.', 'morning or evening reminders?'), 5);
    writeSession(recipeLog, RECIPE_ID, path.join(waitDir, 'recipes'), 'scale recipes by servings', decideReply('Recipes now scale by serving size.', 'round amounts to the nearest quarter cup?'), 40);
    extraTabFixtures.push(
      { sessionId: GARDEN_ID, transcript: gardenLog, status: 'idle', cwd: path.join(waitDir, 'garden') },
      { sessionId: RECIPE_ID, transcript: recipeLog, status: 'idle', cwd: path.join(waitDir, 'recipes') },
    );
    openTab(win.webContents, { background: true });
    openTab(win.webContents, { background: true });
    const tabOf = `(id) => PastelTerm.tabs.ids().find((t) => PastelTerm.tabs.get(t)?.update?.sessionId === id && PastelTerm.tabs.get(t).update.replies.length) ?? null`;
    const loaded = await waitFor(async () => {
      const ids = await js(`[${JSON.stringify(GARDEN_ID)}, ${JSON.stringify(RECIPE_ID)}].map(${tabOf})`) as (string | null)[];
      return ids.every(Boolean) ? ids as string[] : null;
    }, 15000);
    note(loaded, `two waiting fixture tabs loaded: ${JSON.stringify(loaded)}`);
    await closeOverlays();
    await js(`PastelTerm.tabs.activate(${JSON.stringify(firstTab)})`);
    await js('PastelTerm.waiting.refresh()');
    await shoot('waiting-strip', 'strip names a Decide waiting in another tab', `(() => {
      const s = PastelTerm.waitingStrip.state();
      return { ...s, active: PastelTerm.tabs.active()?.id, label: document.querySelector('.waiting-strip-label')?.textContent ?? null };
    })()`, (v) => v.shown && v.active === firstTab && /quarter cup|Morning or evening/i.test(v.text ?? ''), () => js('PastelTerm.waiting.refresh()'));
    const recipeTab = loaded?.[1] ?? null;
    win.webContents.send('waiting:next');
    const landed = await waitFor(async () => {
      const s = await js(`({ active: PastelTerm.tabs.active()?.id ?? null, open: PastelTerm.waiting.isOpen() })`);
      return s.active && s.active !== firstTab && !s.open ? s : null;
    }, 5000);
    note(landed && landed.active === recipeTab, `⌘J (waiting:next) lands on the longest-waiting tab ${recipeTab}: ${JSON.stringify(landed)}`);
    await shoot('next-waiting', '⌘J landed: the waiting tab is active and its Decide is on screen', `(() => ({
      active: PastelTerm.tabs.active()?.id ?? null, sessionId: PastelTerm.tabs.active()?.update?.sessionId ?? null,
      decide: document.getElementById('latest')?.innerText.includes('quarter cup') ?? false,
    }))()`, (v) => v.active === recipeTab && v.sessionId === RECIPE_ID && v.decide, toTop);
    extraTabFixtures.length = 0;
    note(await extraTabsClosed(), 'waiting fixture tabs closed again');
    await js(`PastelTerm.tabs.activate(${JSON.stringify(firstTab)})`);

    // ── Board: Ready to review lane, usage line, Stop following confirm on an outside card ──
    const openBoard = async () => {
      if (!(await js("PastelTerm.overlays.current() === 'board'"))) await js("document.getElementById('board-button').click()");
      return waitFor(async () => ((await js("PastelTerm.overlays.current() === 'board'")) ? true : null), 4000);
    };
    note(await openBoard(), 'Board open');
    await shoot('board-review', 'Ready to review lane lists the branch one commit ahead of main, with the usage line', `(() => {
      const lane = document.querySelector('#board section.board-review');
      lane?.scrollIntoView({ block: 'center' });
      return { lane: lane?.querySelector('.board-lane-title')?.textContent ?? null,
        item: lane?.querySelector('.board-review-item .board-review-branch')?.textContent ?? null,
        summary: lane?.querySelector('.board-review-summary')?.textContent ?? null,
        usage: document.querySelector('#board .board-usage')?.textContent ?? null };
    })()`, (v) => v.lane === 'Ready to review' && /feature-cart/.test(v.item ?? '') && /1 commit ahead of main/.test(v.summary ?? '') && /^Last 5 hours:/.test(v.usage ?? ''), openBoard);
    await shoot('board-usage', 'Board usage line: last 5 hours and 7 days of new tokens', `(() => {
      const u = document.querySelector('#board .board-usage');
      document.getElementById('board').scrollTop = 0;
      return u ? { text: u.textContent, title: u.title } : null;
    })()`, (v) => v && /^Last 5 hours: .+ · last 7 days: /.test(v.text), openBoard);
    const stopProbe = `(() => {
      const item = document.querySelector('#board .board-card[data-session-id="${OUTSIDE_ID}"]')?.closest('.board-item');
      const confirm = item?.querySelector('.board-stop-confirm');
      item?.scrollIntoView({ block: 'center' });
      return confirm ? { text: confirm.innerText.replace(/\\s+/g, ' ').trim(), yes: Boolean(confirm.querySelector('.session-yes')), no: Boolean(confirm.querySelector('.session-no')) } : null;
    })()`;
    await shoot('stop-following', 'Stop following confirm on the outside card: it keeps running, Yes · No · Quit it instead…', stopProbe,
      (v) => v && /^Stop following it in Petal\? It keeps running where it is\./.test(v.text) && v.yes && v.no, async () => {
        await openBoard();
        await waitFor(() => js(`Boolean(document.querySelector('#board .board-card[data-session-id="${OUTSIDE_ID}"]')) || null`), 12000);
        if (!(await js(stopProbe))) await js(`document.querySelector('#board .board-card[data-session-id="${OUTSIDE_ID}"]')?.closest('.board-item')?.querySelector('.board-stop-following')?.click()`);
      });
    await js(`document.querySelector('#board .board-card[data-session-id="${OUTSIDE_ID}"]')?.closest('.board-item')?.querySelector('.board-stop-confirm .session-no')?.click()`);
    await js('PastelTerm.sessionsBoard.close()');

    // ── While you were away (blur, then focus 25 minutes later) and Pick up where you left off ──
    await closeOverlays();
    await js(`PastelTerm.tabs.activate(${JSON.stringify(firstTab)})`);
    launchCardsFixture.away = [
      { tabId: firstTab, title: 'Plan the raised beds', sessionId: 'snapshot-fixture', state: 'needs-you', lastAsk: 'and the paths?', finished: null, doing: 'drawing the path grid', next: 'check the gate width', needs: 'Gravel or bark for the paths?' },
      { tabId: firstTab, title: 'Scale recipes', sessionId: RECIPE_ID, state: 'finished', lastAsk: 'scale recipes by servings', finished: 'Recipes now scale by serving size.', doing: null, next: null, needs: null },
    ];
    launchCardsFixture.pickUp = [
      { sessionId: REVIEW_ID, name: 'Count quantities in the cart', cwd: shop, repo: 'shop', branch: 'feature-cart', lastAt: Date.now() - 50 * 60_000 },
      { sessionId: OUTSIDE_ID, name: 'Plan the raised beds', cwd: garden, repo: 'garden-planner', branch: 'raised-beds', lastAt: Date.now() - 26 * 3600_000 },
    ];
    await js(`(() => {
      const realNow = Date.now;
      window.dispatchEvent(new Event('blur'));
      Date.now = () => realNow() + 25 * 60_000;
      window.dispatchEvent(new Event('focus'));
      setTimeout(() => { Date.now = realNow; }, 1500);
    })()`);
    await shoot('away-card', 'While you were away card after a 25-minute blur, with Needs you and Finished', `(() => {
      const c = document.getElementById('away-card');
      return c ? { title: c.querySelector('.away-title')?.textContent ?? '', rows: c.querySelectorAll('.away-row').length, pills: [...c.querySelectorAll('.away-pill')].map((p) => p.textContent) } : null;
    })()`, (v) => v && /^While you were away · 25 min$/.test(v.title) && v.rows === 2 && v.pills.includes('Needs you') && v.pills.includes('Finished'));
    await js("document.querySelector('#away-card .away-dismiss')?.click()");
    await js('document.querySelectorAll(".resume-notice").forEach((n) => n.remove()); PastelTerm.offerResumeNotes()');
    await shoot('pick-up', 'Pick up where you left off launch card lists the last sessions with Continue', `(() => {
      const c = document.querySelector('.resume-notice-pick-up');
      c?.scrollIntoView({ block: 'center' });
      return c ? { heading: c.querySelector('.resume-notice-heading')?.textContent ?? '', rows: [...c.querySelectorAll('.resume-notice-title')].map((t) => t.textContent),
        continue: [...c.querySelectorAll('.resume-notice-open')].map((b) => b.textContent) } : null;
    })()`, (v) => v && v.heading === 'Pick up where you left off' && v.rows.length === 2 && v.continue.every((t: string) => t === 'Continue'));
    await js('document.querySelectorAll(".resume-notice").forEach((n) => n.remove())');
    launchCardsFixture.away = null;
    launchCardsFixture.pickUp = null;
    // Pick a folder (non-devs 01) is captured on a real fresh install in PASTEL_SNAPSHOT_MODE=pet-onboarding (onboard-06-pick-folder):
    // here the first tab follows a live fixture session, so the guide rightly skips to its Ask step.
  } finally {
    extraTabFixtures.length = 0;
    launchCardsFixture.away = null;
    launchCardsFixture.pickUp = null;
    if (fixtureBefore !== null) fs.writeFileSync(fixture, fixtureBefore);
    await js("window.pastel.look.setReading('newspaper')").catch(() => undefined);
    historyFixture.records = saved.records;
    panelFixture.sessions = saved.panel.sessions;
    panelFixture.outside = saved.panel.outside;
    folderFixture.home = saved.home;
    await closeOverlays().catch(() => undefined);
    note(await waitFor(() => js(`PastelTerm.tabs.get(${JSON.stringify(firstTab)})?.update?.sessionId === 'snapshot-fixture' || null`), 10000), 'the fixture tab follows its session again');
    note(await extraTabsClosed(), `tabs back to the start: ${JSON.stringify(await js('PastelTerm.tabs.ids()'))}`);
    resizeOffscreen(win, startWidth, startHeight);
    applyTheme('paleSky', { persist: false });
  }
}

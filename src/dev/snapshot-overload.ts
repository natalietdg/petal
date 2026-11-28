// Cognitive-overload fixes in the running page: the start screen (Waiting list vs Board), the header pill's words,
// the idle terminal folded with a "Claude asked" badge. Light and dark, 800 and 1280. Folding and Testing's bare stage live in their own steps.
import fs from 'node:fs';
import type { BrowserWindow } from 'electron';
import type { Kit } from './snapshot';
import { resizeOffscreen } from '../main/snapshot-window';

const WIDTHS = [800, 1280] as const;
const THEMES = ['paleSky', 'nightPastel'] as const; // light, dark
const AWAY = 21 * 60_000; // past the 20-minute break
const ASK_SCREEN = ['─'.repeat(40), ' Bash command', '', '   npm test', '', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel · Tab to amend'];

export async function overloadCheck(kit: Kit, win: BrowserWindow, file: string): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} overload: ${what}`);
  const [startWidth, startHeight] = win.getContentSize();
  const sizeTo = async (width: number) => {
    resizeOffscreen(win, width, 900);
    await waitFor(async () => { win.webContents.invalidate(); return (await js('window.innerWidth')) === width; }, 3000);
    await wait(300);
  };
  const shots = async (name: string, before?: () => Promise<unknown>) => {
    for (const width of WIDTHS) {
      await sizeTo(width);
      for (const theme of THEMES) {
        applyTheme(theme, { persist: false });
        await wait(250);
        if (before) await before();
        await capture(`overload-${name}-${theme === 'paleSky' ? 'light' : 'dark'}-${width}`);
      }
    }
    applyTheme('paleSky', { persist: false });
  };
  const line = (fields: Record<string, unknown>) => `${JSON.stringify({ isSidechain: false, timestamp: new Date().toISOString(), ...fields })}\n`;
  const append = (id: string, text: string) => fs.appendFileSync(file, line({ type: 'user', uuid: `ovl-u-${id}`, message: { role: 'user', content: `overload prompt ${id}` } })
    + line({ type: 'assistant', uuid: `ovl-a-${id}`, message: { role: 'assistant', content: [{ type: 'text', text }] } }));
  const board = () => js(`(() => {
    const b = document.getElementById('board');
    const lane = document.getElementById('waiting');
    const lr = lane.getBoundingClientRect();
    return { open: PastelTerm.overlays.current() === 'board', filter: PastelTerm.sessionsBoard.filters().filter, top: b.scrollTop,
      laneRows: lane.hidden ? 0 : lane.querySelectorAll('.waiting-row').length, laneInView: lane.hidden || (lr.top >= b.getBoundingClientRect().top - 1 && lr.top < window.innerHeight),
      folded: document.querySelector('#board .board-folded')?.textContent ?? null };
  })()`);

  await js("PastelTerm.overlays.hideCurrent(); PastelTerm.tabs.activate(PastelTerm.tabs.ids()[0]); PastelTerm.reader.setView('replies')");
  await sizeTo(1280);

  // 1 Header pill: only waiting and busy in its words; how many run, agents and the cap in its hover.
  const pill = await js("(() => { const p = document.getElementById('sessions-pill'); return { text: p.innerText.replace(/\\s+/g, ' ').trim(), title: p.title }; })()");
  check(pill && !/open|agent|cap/.test(pill.text) && /^(\d+ waiting( · \d+ busy)?|\d+ busy|Sessions)$/.test(pill.text) && /running on this Mac/.test(pill.title) && /cap \d+/.test(pill.title),
    `pill says only waiting and busy, the rest in its hover: ${JSON.stringify(pill)}`);
  await shots('pill');

  // 2 Start screen, nothing recent: the Board opens at its top, plain.
  await js("PastelTerm.sessionsBoard.open(); document.getElementById('board').scrollTop = 99999; PastelTerm.sessionsBoard.close()");
  await js('PastelTerm.startScreen.setEnabled(true)');
  await js(`PastelTerm.startScreen.returned(${AWAY})`);
  const plain = await waitFor(async () => { const b = await board(); return b.open ? b : null; }, 6000);
  check(plain && plain.filter === 'all' && plain.top === 0 && plain.laneInView && plain.laneRows === 0, `back after 21 min with nothing recent: the Board at its top: ${JSON.stringify(plain)}`);
  await shots('start-board', () => js("document.getElementById('board').scrollTop = 0"));
  await js('PastelTerm.sessionsBoard.close()');
  await js('PastelTerm.startScreen.returned(5 * 60_000)'); // a short break: nothing opens
  await wait(500);
  check(!(await board()).open, 'a 5 minute break opens nothing');

  // 3 Start screen with an ask from the last hour: the Waiting list (Waiting filter, recent lane).
  append('decide', '**The cache needs your call.**\n\n**Decide:** keep the old cache files as a backup?');
  const asked = await waitFor(async () => ((await js('PastelTerm.waiting.shownItems().length')) > 0 ? true : null), 8000);
  check(asked, 'a fresh Decide reaches the lane');
  await js(`PastelTerm.startScreen.returned(${AWAY})`);
  const list = await waitFor(async () => { const b = await board(); return b.open && b.filter === 'waiting' ? b : null; }, 6000);
  check(list && list.top === 0 && list.laneRows >= 1 && list.laneInView, `back after 21 min with a fresh ask: the Waiting list at the top: ${JSON.stringify(list)}`);
  await shots('start-waiting', () => js("document.getElementById('board').scrollTop = 0"));
  await js("document.querySelector('#board .board-filter[data-filter=\"all\"]').click()");
  check((await board()).filter === 'all', 'All skips the start list to the whole Board');
  await js('PastelTerm.sessionsBoard.close()');
  await js('PastelTerm.startScreen.setEnabled(false)');
  append('answered', 'Kept them as a backup.'); // answers the Decide, so later steps see no ask
  await waitFor(async () => ((await js('PastelTerm.waiting.shownItems().length')) === 0 ? true : null), 8000);

  // 4 Idle terminal folds to its tab row while a reply shows. A pending approval on the tab she is on is said once, by the
  // dock's card: no pink line in the reader and no mark on her own tab. At 800 nothing scrolls sideways, Just the answer
  // stays one line, and the reply's headline stays in view above the card.
  await js('PastelTerm.layout.forgetChoice(); PastelTerm.layout.setTerminalMinimised(false, false); PastelTerm.autoCollapse.setEnabled(true)');
  const folded = await waitFor(async () => ((await js('PastelTerm.layout.isTerminalMinimised()')) ? true : null), 6000);
  check(folded, 'an idle terminal folds to its tab row while a reply shows');
  const drawIn = (text: string) => js(`new Promise((done) => PastelTerm.tabs.active().term.write(${JSON.stringify(text)}, done))`);
  await drawIn(`\x1b[2J\x1b[H${ASK_SCREEN.join('\r\n')}`);
  const card = await waitFor(async () => ((await js("Boolean(PastelTerm.promptDock.state().permission) && !document.querySelector('.permission-bar').hidden")) ? true : null), 8000);
  check(card, 'the pending approval shows in the dock’s card');
  const voices = await js(`(() => {
    const seen = (e) => Boolean(e) && e.getClientRects().length > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
    return { card: seen(document.querySelector('.permission-bar')), pink: seen(document.querySelector('#latest .reader-asking')), ownMark: seen(document.querySelector('#tab-strip .tab[aria-selected="true"] .tab-needs')), returnStrip: seen(document.querySelector('.return-strip.rs-needs')) };
  })()`);
  check(voices.card && [voices.card, voices.pink, voices.ownMark, voices.returnStrip].filter(Boolean).length === 1, `one needs-you accent for this session: ${JSON.stringify(voices)}`);
  const NARROW = `(() => {
    const reader = document.getElementById('reader');
    const just = document.getElementById('just-answer-toggle');
    const lines = just ? Math.round(just.getBoundingClientRect().height / parseFloat(getComputedStyle(just).lineHeight || '20')) : 0;
    const view = reader.getBoundingClientRect();
    const head = (document.querySelector('#latest .prose') ?? document.getElementById('latest')).getBoundingClientRect();
    const wide = [...reader.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > view.right + 1 && e.getClientRects().length).slice(0, 6).map((e) => (e.id || e.className || e.tagName) + ':' + Math.round(e.getBoundingClientRect().right - view.right));
    return { wide, sideways: reader.scrollWidth - reader.clientWidth, page: document.documentElement.scrollWidth - window.innerWidth, justOneLine: !just || just.getClientRects().length === 0 || lines <= 1 || just.getBoundingClientRect().height <= 40, headlineInView: head.top >= view.top - 1 && head.top < view.bottom - 20 };
  })()`;
  await shots('collapsed-asked', async () => {
    const at = await js(NARROW);
    check(at.sideways <= 1 && at.page <= 1 && at.justOneLine && at.headlineInView, `${await js('window.innerWidth')}px: nothing sideways, Just the answer one line, the headline in view above the card: ${JSON.stringify(at)}`);
  });
  await drawIn('\x1b[2J\x1b[H');
  const gone = await waitFor(async () => ((await js("document.querySelector('.permission-bar').hidden")) ? true : null), 8000);
  check(gone, 'the card goes once the approval leaves the screen');
  await js("document.getElementById('term-min-toggle').click()"); // her own click: open
  await wait(4500); // two fold ticks
  check(!(await js('PastelTerm.layout.isTerminalMinimised()')), 'once she opens it herself, it stays open');
  await js('PastelTerm.autoCollapse.setEnabled(false); PastelTerm.layout.setTerminalMinimised(false); PastelTerm.layout.forgetChoice()');

  resizeOffscreen(win, startWidth, startHeight);
}

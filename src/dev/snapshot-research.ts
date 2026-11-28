// Research view (PASTEL_SNAPSHOT_MODE=research): seeded persona files in <userData>/research; opens from the dock,
// groups scenarios by persona with severity first, filters by persona chip and search, opens a scenario and a persona page,
// Esc goes back then closes.
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { Kit } from './snapshot';
import { resizeOffscreen } from '../main/snapshot-window';

const FIXTURE = [
  {
    persona: 'Heavy Claude Code devs', slug: 'heavy-devs', who: 'Engineers running many sessions at once.', summary: 'They want to see which session waits on them.',
    findings: { frictions: [{ text: 'Waiting sessions go unnoticed.', sources: [1] }] },
    sources: [{ id: 1, title: 'Fixture source', url: 'https://example.com/a', quote: 'six tabs and no idea which one is waiting' }],
    scenarios: [
      { id: 'heavy-devs-01', title: 'Which tab is waiting on me?', situation: 'Six sessions run.', job: 'When six run, I want to see who waits.', feature: 'Board', works: 'Lists sessions.', lacks: 'No next-waiting shortcut.', fix: 'Add one.', severity: 'high', sources: [1], test: { verdict: 'partly', notes: 'Badge shows, no jump.' } },
      { id: 'heavy-devs-02', title: 'Find yesterday’s session', situation: 'Morning.', feature: 'History', severity: 'low', sources: [], test: null },
    ],
  },
  {
    persona: 'Non-dev Claude users', slug: 'non-devs', who: 'PMs and writers using Claude Code.', summary: 'The terminal intimidates them.',
    findings: {}, sources: [],
    scenarios: [{ id: 'non-devs-01', title: 'First launch without a terminal habit', situation: 'A PM opens Petal.', feature: 'Get started', severity: 'medium', sources: [], test: null }],
  },
];

export async function researchCheck(kit: Kit, win: BrowserWindow): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} research: ${what}`);
  const dir = path.join(app.getPath('userData'), 'research');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const p of FIXTURE) fs.writeFileSync(path.join(dir, `${p.slug}.json`), JSON.stringify(p));

  type State = { persona: string | null; query: string; reading: string | null; rows: string[]; summary: string };
  const state = (): Promise<State> => js('PastelTerm.research.state()');
  const settle = (want: (s: State) => boolean) => waitFor(async () => { const s = await state(); return want(s) ? s : null; }, 5000);
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const esc = () => js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))");
  const overflowX = () => js("(() => { const v = document.getElementById('research'); return v.scrollWidth - v.clientWidth; })()");

  await js('PastelTerm.getStarted.close()');
  await js('PastelTerm.overlays.hideCurrent()');
  const [startWidth, startHeight] = win.getContentSize();
  try {
    resizeOffscreen(win, 1280, 900);
    await wait(300);

    await click('#research-button');
    const opened = await settle((s) => s.rows.length > 0);
    check(opened, `opens from the dock with rows: ${opened?.rows.length}`);
    check(await js("document.getElementById('research-button').getAttribute('aria-pressed')") === 'true', 'the Research button shows pressed');
    check(opened && opened.rows[0] === 'Which tab is waiting on me?', `high severity first in its group: ${JSON.stringify(opened?.rows)}`);
    check(opened && /3 scenarios · 2 personas · 1 high · 1 tested/.test(opened.summary), `summary line: ${opened?.summary}`);
    check(await overflowX() <= 0, 'no sideways overflow at 1280');
    await capture('research-list');

    // A persona chip narrows the list; All brings it back.
    await js("[...document.querySelectorAll('#research .res-chip')][2]?.click()");
    const narrowed = await settle((s) => s.persona !== null);
    check(narrowed && narrowed.rows.length < (opened?.rows.length ?? 0), `persona chip narrows: ${narrowed?.rows.length}`);
    await js("document.querySelector('#research .res-chip')?.click()");
    await settle((s) => s.persona === null);

    // A scenario opens as a page; Esc returns to the list.
    await click('#research .res-row');
    const reading = await settle((s) => s.reading !== null);
    const text = await js("document.querySelector('#research .res-reading')?.textContent ?? ''");
    check(reading && /Feature that resolves it/.test(text) && /Test rounds/.test(text), `a scenario opens with its sections: ${reading?.reading}`);
    await capture('research-scenario');
    await esc();
    check(await settle((s) => s.reading === null), 'Esc goes back to the list');

    // A persona heading opens its findings.
    await click('#research .res-group-head');
    const personaPage = await settle((s) => s.reading?.startsWith('persona:') ?? false);
    check(personaPage, `a persona heading opens its findings: ${personaPage?.reading}`);
    await capture('research-persona');
    await click('#research .res-back');
    await settle((s) => s.reading === null);

    // Dark theme and a narrow window.
    applyTheme('nightPastel', { persist: false });
    await wait(200);
    await capture('research-list-night');
    applyTheme('paleSky', { persist: false });
    resizeOffscreen(win, 760, 900);
    await wait(400);
    check(await overflowX() <= 0, 'no sideways overflow at 760');
    await capture('research-list-narrow');

    // Search with no hits shows the empty message.
    await js("(() => { const s = document.querySelector('#research .res-search'); s.value = 'zzzz-no-match'; s.dispatchEvent(new Event('input')); })()");
    check(await settle((s) => s.rows.length === 0), 'a search with no hits empties the list');
    check(/Nothing matches/.test(await js("document.querySelector('#research .res-empty')?.textContent ?? ''")), 'and says Nothing matches');
    await js("(() => { const s = document.querySelector('#research .res-search'); s.value = ''; s.dispatchEvent(new Event('input')); })()");

    await esc();
    check(await waitFor(async () => (await js('PastelTerm.research.isOpen()')) === false, 3000) !== null, 'Esc on the list closes the view');
  } finally {
    await js('PastelTerm.overlays.hideCurrent()');
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

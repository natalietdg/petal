// Research › Personas (PASTEL_SNAPSHOT_MODE=personas): the 7 persona files from test/fixtures/research, the switch, every card,
// the badges, a stubbed Re-check (estimate first, then a saved round with dropped claims), before and after, light and dark at 800 and 1280.
// The persona is the snapshot stub (personaFixture), never a real claude.
import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { Kit } from './snapshot';
import { resizeOffscreen } from '../main/snapshot-window';
import { personaFixture } from '../main/snapshot-mode';

const FIXTURES = 'test/fixtures/research';
const ROLE_PLAY = ['fullstack-10x', 'overloaded-multitasker', 'qa-engineer'];
const SHOTS = ['board.png', 'testing.png', 'reader.png'];

// The stub's answer: one claim per kind of evidence, one with none (dropped), as the CLI's JSON envelope.
const stubReply = (verdict: 'partly' | 'fixed') => JSON.stringify({
  result: JSON.stringify({
    verdicts: [{ ask: 'Lock on by default plus the extended checks.', verdict, evidence: 'testing.png shows the lock badge' }, { ask: 'Shrinking = Inconclusive.', verdict: 'open', evidence: 'no badge' }],
    claims: [{ text: 'The lock badge is on the run row.', capture: 'testing.png' }, { text: 'Guard lives here.', fileLine: 'src/main/test-lock.ts:12' }, { text: 'Feels faster overall.' }],
  }),
  usage: { input_tokens: 4200, output_tokens: 600 },
});

interface PcState {
  mode: string;
  reading: string | null;
  personas: { chosen: string | null; names: string[]; card: { persona: string; rolePlay: boolean; agreeing: boolean; rounds: number; usedToday: number } | null; panel: unknown; pending: boolean; result: string | null; estimate: string; captures: string[] };
}

export async function personasCheck(kit: Kit, win: BrowserWindow): Promise<void> {
  const { js, wait, waitFor, log, capture, applyTheme } = kit;
  const check = (ok: unknown, what: string) => log(`${ok ? 'ok' : 'FAIL'} personas: ${what}`);
  const userData = app.getPath('userData');
  const dir = path.join(userData, 'research');
  const usageFile = path.join(userData, 'background-usage.json');
  const usageBefore = fs.existsSync(usageFile) ? fs.readFileSync(usageFile) : null;
  const shotsRoot = path.join(kit.outDir, 'persona-captures');

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(FIXTURES).filter((f) => f.endsWith('.json'));
  for (const f of files) fs.copyFileSync(path.join(FIXTURES, f), path.join(dir, f));
  check(files.length === 7, `seeded 7 persona files: ${files.length}`);

  const state = (): Promise<PcState> => js('PastelTerm.research.state()');
  const settle = (want: (s: PcState) => boolean, ms = 5000) => waitFor(async () => { const s = await state(); return want(s) ? s : null; }, ms);
  const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)})?.click()`);
  const text = (selector: string): Promise<string> => js(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`);
  const overflowX = (): Promise<number> => js("(() => { const v = document.getElementById('research'); return v.scrollWidth - v.clientWidth; })()");
  const visible = (selector: string): Promise<boolean> => js(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); return Boolean(n && n.getClientRects().length); })()`);

  await js('PastelTerm.getStarted.close()');
  await js('PastelTerm.overlays.hideCurrent()');
  const [startWidth, startHeight] = win.getContentSize();
  try {
    resizeOffscreen(win, 1280, 900);
    await wait(300);
    // Captures to show the persona: this window as three PNGs in a gate-like folder.
    const gate = path.join(shotsRoot, 'gate-personas', 'snap');
    fs.mkdirSync(gate, { recursive: true });
    const png = (await win.webContents.capturePage()).toPNG();
    for (const name of SHOTS) fs.writeFileSync(path.join(gate, name), png);
    personaFixture.capturesRoot = shotsRoot;
    personaFixture.build = 'b1';
    const prompts: string[] = [];
    personaFixture.recheck = async (prompt) => { prompts.push(prompt); return stubReply('partly'); };

    await click('#research-button');
    await settle((s) => s.mode === 'scenarios');
    await click('#research .res-mode-button[data-mode="personas"]');
    const opened = await settle((s) => s.mode === 'personas' && s.personas.names.length === 7 && s.personas.card !== null);
    check(opened, `the Personas switch shows 7 personas and a card: ${JSON.stringify(opened?.personas.names)}`);
    check(await js("document.querySelector('#research .res-mode-button[data-mode=\"personas\"]').getAttribute('aria-pressed')") === 'true', 'the switch shows Personas pressed');
    check(await visible('#research .pc-list') && !(await visible('#research .pc-select')), 'list, not select, at 1280');
    check(await overflowX() <= 0, 'no sideways overflow at 1280');

    // Every card: the simulated badge always, role-play only on the personas without sources.
    const slugs: string[] = await js("[...document.querySelectorAll('#research .pc-list-item')].map((b) => b.dataset.slug)");
    for (const slug of slugs) {
      await click(`#research .pc-list-item[data-slug="${slug}"]`);
      const rolePlayWanted = ROLE_PLAY.includes(slug);
      // The card loads after the choice flips: wait for this persona's card, not the previous one still in state.
      const s = await settle((x) => x.personas.chosen === slug && x.personas.card?.rolePlay === rolePlayWanted);
      // The state flips before the card repaints: wait for this persona's badges, not the previous card's.
      const badges = (await waitFor(async () => { const t = await text('#research .pc-badges'); return rolePlayWanted === /Role-play · no sources/.test(t) ? t : null; }, 3000)) ?? await text('#research .pc-badges');
      const strip = await text('#research .pc-strip');
      const quote = await js("(() => { const a = document.querySelector('#research .pc-quote-link'); return a ? a.getAttribute('href') : null; })()") as string | null;
      const rolePlay = ROLE_PLAY.includes(slug);
      check(/Simulated persona · not user research/.test(badges), `${slug}: simulated badge`);
      check(rolePlay === /Role-play · no sources/.test(badges) && s?.personas.card?.rolePlay === rolePlay, `${slug}: role-play badge ${rolePlay ? 'shown' : 'absent'}`);
      check(rolePlay ? quote === null : /^https?:\/\//.test(quote ?? ''), `${slug}: quote ${rolePlay ? 'absent (no sources)' : `links to its source ${quote}`}`);
      check(strip.length > 0, `${slug}: verdict strip "${strip.replace(/\s+/g, ' ')}"`);
      await capture(`personas-card-${slug}`);
    }

    // The persona page stays reachable from the card.
    await click('#research .pc-findings');
    const page = await settle((x) => x.reading?.startsWith('persona:') ?? false);
    check(page, `Read findings opens the persona page: ${page?.reading}`);
    await click('#research .res-back');
    await settle((x) => x.reading === null && x.mode === 'personas');

    // Re-check on a scenario: estimate before Send, then a stubbed round with its dropped claim counted.
    await click('#research .pc-list-item[data-slug="qa-engineer"]');
    await settle((x) => x.personas.chosen === 'qa-engineer' && x.personas.card !== null);
    await click('#research .pc-scenario .pc-recheck');
    const panel = await settle((x) => x.personas.panel !== null && /About .+ tokens to read/.test(x.personas.estimate));
    check(panel, `Re-check shows the estimate before Send: ${panel?.personas.estimate}`);
    check(panel && SHOTS.every((n) => panel.personas.captures.includes(n)), `captures from the newest snapshot folder: ${JSON.stringify(panel?.personas.captures)}`);
    check(await js("document.querySelectorAll('#research .pc-capture img[src^=\"data:image\"]').length") >= 3, 'captures show as thumbnails');
    check(!(await js("Boolean(document.querySelector('#research .pc-panel textarea.pc-question, #research .pc-panel input[type=text]'))")), 'no free-form question box, only a note');
    check(prompts.length === 0, 'nothing ran before Send');
    await capture('personas-recheck-estimate');
    await click('#research .pc-send');
    const done = await settle((x) => !x.personas.pending && (x.personas.result ?? '').startsWith('Saved as a round'), 10_000);
    check(done && /1 claim dropped \(no evidence\)/.test(done.personas.result ?? ''), `stubbed answer saved with dropped claims counted: ${done?.personas.result}`);
    check(done?.personas.card?.rounds === 1, `the round is on the card: ${done?.personas.card?.rounds}`);
    check(/1 claim dropped \(no evidence\)/.test(await text('#research .pc-rounds')), 'the round line names the dropped claim');
    check(prompts.length === 1 && !prompts[0]?.includes('Shrinking = Inconclusive, plus a changed-tests diff badge'), 'the prompt is blind: no fix text');
    const asks = JSON.parse(fs.readFileSync(path.join(dir, 'qa-engineer.asks.json'), 'utf8'));
    check(asks.asks.length === 1 && asks.asks[0].build === 'b1' && asks.asks[0].model === 'sonnet' && /^[0-9a-f]{8}$/.test(asks.asks[0].personaVersion), 'qa-engineer.asks.json holds the round with build, model and version');
    check(fs.existsSync(path.join(dir, 'captures', 'b1', 'testing.png')), 'chosen captures kept under research/captures/b1');
    await capture('personas-recheck-saved');

    // A second build of the same scenario: before and after side by side.
    personaFixture.build = 'b2';
    personaFixture.recheck = async (prompt) => { prompts.push(prompt); return stubReply('fixed'); };
    await click('#research .pc-scenario .pc-recheck');
    await settle((x) => x.personas.panel !== null && /About/.test(x.personas.estimate));
    await click('#research .pc-send');
    await settle((x) => !x.personas.pending && (x.personas.card?.rounds ?? 0) === 2, 10_000);
    const compare = await text('#research .pc-compare');
    check(/Before · .+ · b1/.test(compare) && /After · .+ · b2/.test(compare), `before and after side by side: ${compare.replace(/\s+/g, ' ').slice(0, 160)}`);
    check(await waitFor(async () => ((await js("[...document.querySelectorAll('#research .pc-compare img')].filter((i) => i.src.startsWith('data:image')).length")) >= 6 ? true : null), 4000), 'same-named captures from each build');
    await js("document.querySelector('#research .pc-compare')?.closest('.pc-scenario')?.scrollIntoView({ block: 'start' })");
    await capture('personas-before-after');

    // Board usage hover: Petal's own calls today, by feature (the meter memoises for 20 seconds).
    const meter = await waitFor(async () => {
      const m = await js('window.pastel.usage.meter()') as { petalToday?: { feature: string; tokens: number }[] };
      return m.petalToday?.some((f) => f.feature === 'Persona re-check') ? m : null;
    }, 30_000);
    check(meter, `usage meter tags Persona re-check: ${JSON.stringify(meter?.petalToday)}`);

    // Light and dark at 1280 and 800; at 800 the list becomes a select.
    await js("document.querySelector('#research .pc-card')?.scrollTo(0, 0)");
    applyTheme('nightPastel', { persist: false });
    await wait(200);
    await capture('personas-1280-night');
    applyTheme('paleSky', { persist: false });
    await capture('personas-1280-light');
    resizeOffscreen(win, 800, 900);
    await wait(400);
    check(await visible('#research .pc-select') && !(await visible('#research .pc-list')), 'select, not list, at 800');
    check(await overflowX() <= 0, 'no sideways overflow at 800');
    await capture('personas-800-light');
    applyTheme('nightPastel', { persist: false });
    await wait(200);
    await capture('personas-800-night');
    applyTheme('paleSky', { persist: false });

    // Back to Scenarios: the list is still there.
    await click('#research .res-mode-button[data-mode="scenarios"]');
    const back = await settle((x) => x.mode === 'scenarios');
    check(back && await visible('#research .res-list-area'), 'Scenarios brings the scenario list back');
  } finally {
    personaFixture.recheck = null;
    personaFixture.capturesRoot = null;
    personaFixture.build = 'snapshot';
    await js("document.querySelector('#research .res-mode-button[data-mode=\"scenarios\"]')?.click()").catch(() => undefined);
    await js('PastelTerm.overlays.hideCurrent()');
    resizeOffscreen(win, startWidth ?? 1280, startHeight ?? 900);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(shotsRoot, { recursive: true, force: true });
    if (usageBefore) fs.writeFileSync(usageFile, usageBefore); else fs.rmSync(usageFile, { force: true });
  }
}

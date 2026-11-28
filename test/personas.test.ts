// Personas mode: the card's counts, the re-check guards (claim filter, cap, agreeing a lot, blind question) and the asks file.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeTempDirs, tempDir, useTempUserData } from './helpers';
import {
  agreeingALot, beforeAfter, capReached, countsAsResolved, filterClaims, hashText, parseAnswer, personaVersion,
  questionForScenario, questionForScreen, realQuote, roundVerdict, runsToday, verdictStrip, type PersonaAsk,
} from '../src/shared/personas';

afterEach(() => {
  removeTempDirs();
  vi.resetModules();
  delete process.env.PASTEL_SNAPSHOT;
});

const test = (verdict: 'resolved' | 'partly' | 'not-resolved', round = 1) => ({ round, verdict, notes: '', captures: [] });
const ask = (overrides: Partial<PersonaAsk> = {}): PersonaAsk => ({
  id: 'ask-1', at: '2026-11-20T10:00:00.000Z', build: 'abc123', model: 'sonnet', personaVersion: 'deadbeef', question: 'Q', note: '',
  scenarioId: 'qa-engineer-01', screen: null, captures: ['board.png'], verdicts: [{ ask: 'Lock on', verdict: 'partly', evidence: 'e' }],
  claims: [], dropped: 0, tokens: 100, synthetic: true, validatedByHuman: null, ...overrides,
});

describe('verdict strip', () => {
  it('counts each scenario once, by its latest round', () => {
    const strip = verdictStrip([
      { tests: [test('not-resolved', 1), test('resolved', 2)] },
      { tests: [test('partly')] },
      { tests: [test('resolved', 1), test('not-resolved', 2)] },
      { tests: [] },
    ]);
    expect(strip).toEqual({ resolved: 1, partly: 1, notResolved: 1, untested: 1 });
  });

  it('never counts a role-play persona’s resolved as resolved', () => {
    expect(countsAsResolved('resolved', false)).toBe(true);
    expect(countsAsResolved('resolved', true)).toBe(false);
    expect(countsAsResolved('partly', false)).toBe(false);
  });

  it('quotes only a real source with a link, never persona text', () => {
    expect(realQuote([{ id: 1, title: 'No link', url: '', quote: 'hi' }, { id: 2, title: 'HN', url: 'https://x.test/a', quote: 'six tabs' }])?.id).toBe(2);
    expect(realQuote([{ id: 1, title: 'No quote', url: 'https://x.test', quote: '' }])).toBeNull();
    expect(realQuote([])).toBeNull();
  });
});

describe('claim filter', () => {
  it('keeps claims citing a run capture or a path:line, and counts the rest', () => {
    const { claims, dropped } = filterClaims([
      { text: 'Lock badge shows', capture: 'testing.png' },
      { text: 'Guard at line', fileLine: 'src/main/test-lock.ts:42' },
      { text: 'Made-up capture', capture: 'elsewhere.png' },
      { text: 'No evidence at all' },
      { text: 'Bad file line', fileLine: 'somewhere' },
      'not an object',
    ], ['testing.png']);
    expect(claims).toEqual([{ text: 'Lock badge shows', capture: 'testing.png' }, { text: 'Guard at line', fileLine: 'src/main/test-lock.ts:42' }]);
    expect(dropped).toBe(4);
  });

  it('reads the JSON out of a fenced answer and refuses prose', () => {
    const answer = parseAnswer('Here:\n```json\n{"verdicts":[{"ask":"A","verdict":"fixed","evidence":"x"},{"ask":"B","verdict":"great"}],"claims":[{"text":"t","capture":"a.png"},{"text":"u"}]}\n```', ['a.png']);
    expect(answer.verdicts.map((v) => v.verdict)).toEqual(['fixed', 'open']);
    expect(answer.dropped).toBe(1);
    expect(() => parseAnswer('I think it is fine.', [])).toThrow(/expected format/);
  });

  it('rounds up a round’s verdict from its asks', () => {
    expect(roundVerdict({ verdicts: [{ ask: 'a', verdict: 'fixed', evidence: '' }] })).toBe('fixed');
    expect(roundVerdict({ verdicts: [{ ask: 'a', verdict: 'fixed', evidence: '' }, { ask: 'b', verdict: 'partly', evidence: '' }] })).toBe('partly');
    expect(roundVerdict({ verdicts: [{ ask: 'a', verdict: 'partly', evidence: '' }, { ask: 'b', verdict: 'open', evidence: '' }] })).toBe('open');
    expect(roundVerdict({ verdicts: [] })).toBe('open');
  });
});

describe('agreeing a lot', () => {
  const v = (verdict: 'fixed' | 'partly' | 'open') => ({ verdicts: [{ ask: 'x', verdict, evidence: '' }] });
  it('flags more than 80% fixed across the last 5 asks', () => {
    expect(agreeingALot([v('fixed'), v('fixed'), v('fixed'), v('fixed'), v('fixed')])).toBe(true);
    expect(agreeingALot([v('fixed'), v('fixed'), v('fixed'), v('fixed'), v('partly')])).toBe(false); // exactly 80%
    expect(agreeingALot([v('open'), v('open'), v('fixed'), v('fixed'), v('fixed'), v('fixed'), v('fixed')])).toBe(true); // only the last 5
  });
  it('needs at least 3 verdicts before it says anything', () => {
    expect(agreeingALot([v('fixed'), v('fixed')])).toBe(false);
  });
});

describe('question and version', () => {
  it('asks from the situation and what was lacking, never the fix', () => {
    const q = questionForScenario({ title: 'Lock missed .only', situation: 'An agent added .only.', lacks: 'Lock is off by default.' });
    expect(q).toContain('Lock missed .only');
    expect(q).toContain('An agent added .only.');
    expect(q).toContain('Lock is off by default.');
    expect(questionForScenario({ title: 'T', situation: 'S', lacks: '' })).not.toMatch(/could not do/);
    expect(questionForScenario({ title: 'Sign off?', situation: 'S', lacks: '' })).toMatch(/^Scenario: Sign off\? S/);
    expect(questionForScreen('board.png')).toMatch(/^Screen: board\.png\./);
  });

  it('hashes brief and prompt into a stable version that changes with either', () => {
    expect(hashText('')).toBe('811c9dc5');
    expect(personaVersion('brief', 'rules')).toBe(personaVersion('brief', 'rules'));
    expect(personaVersion('brief', 'rules')).toMatch(/^[0-9a-f]{8}$/);
    expect(personaVersion('brief!', 'rules')).not.toBe(personaVersion('brief', 'rules'));
    expect(personaVersion('brief', 'rules!')).not.toBe(personaVersion('brief', 'rules'));
  });
});

describe('daily cap', () => {
  const at = (h: number, day = 20) => new Date(2026, 10, day, h).toISOString();
  it('counts only today’s runs in her time zone and stops at the cap', () => {
    const now = new Date(2026, 10, 20, 18);
    const asks = [{ at: at(9, 19) }, { at: at(9) }, { at: at(12) }];
    expect(runsToday(asks, now)).toBe(2);
    expect(capReached(asks, now)).toBe(false);
    expect(capReached([...asks, { at: at(17) }], now)).toBe(true);
    expect(capReached([{ at: 'not a date' }], now, 1)).toBe(false);
  });
});

describe('before and after', () => {
  it('pairs the last two re-checks of a scenario and their same-named captures', () => {
    const asks = [
      ask({ id: 'a', build: 'b1', captures: ['board.png', 'tabs.png'] }),
      ask({ id: 'x', scenarioId: 'other-01' }),
      ask({ id: 'b', build: 'b2', captures: ['tabs.png', 'reader.png'] }),
    ];
    const pair = beforeAfter(asks, 'qa-engineer-01');
    expect(pair?.before.id).toBe('a');
    expect(pair?.after.id).toBe('b');
    expect(pair?.pairs).toEqual(['tabs.png']);
    expect(beforeAfter(asks, 'other-01')).toBeNull();
  });
});

describe('asks file', () => {
  const store = () => import('../src/main/persona-asks');

  it('normalises untrusted fields and keeps every round synthetic', async () => {
    const { normaliseAsks } = await store();
    const file = normaliseAsks({
      brief: 'B', prompt: 'P', personaVersion: 'v1',
      asks: [
        { id: 'a1', at: '2026-11-20T10:00:00Z', build: '../../etc', scenarioId: 'QA-Engineer-01', captures: ['ok.png', '../x.png', 'a.txt'],
          verdicts: [{ ask: 'A', verdict: 'nope' }], claims: [{ text: 'c', capture: 'ok.png' }, { text: 'no evidence' }], dropped: -2, synthetic: false, validatedByHuman: 'yes' },
        { id: 'bad', at: 'never' },
        'junk',
      ],
    });
    expect(file.asks).toHaveLength(1);
    const [a] = file.asks;
    expect(a?.build).toBe('unversioned');
    expect(a?.scenarioId).toBe('qa-engineer-01');
    expect(a?.captures).toEqual(['ok.png']);
    expect(a?.verdicts).toEqual([{ ask: 'A', verdict: 'open', evidence: '' }]);
    expect(a?.claims).toEqual([{ text: 'c', capture: 'ok.png' }]);
    expect(a?.dropped).toBe(0);
    expect(a?.synthetic).toBe(true);
    expect(a?.validatedByHuman).toBeNull();
    expect(normaliseAsks('nope').asks).toEqual([]);
  });

  it('reads nothing through a symlink, past the size cap, or for a bad slug', async () => {
    const { readAsks, asksPath } = await store();
    const dir = tempDir();
    const real = path.join(dir, 'elsewhere.json');
    fs.writeFileSync(real, JSON.stringify({ asks: [{ at: '2026-11-20T10:00:00Z' }] }));
    fs.symlinkSync(real, path.join(dir, 'linked.asks.json'));
    expect(readAsks(dir, 'linked').asks).toEqual([]);
    fs.writeFileSync(path.join(dir, 'big.asks.json'), `{"asks":[],"pad":"${'x'.repeat(1024 * 1024)}"}`);
    expect(readAsks(dir, 'big').asks).toEqual([]);
    expect(asksPath(dir, '../escape')).toBeNull();
    fs.writeFileSync(path.join(dir, 'ok.asks.json'), JSON.stringify({ asks: [{ at: '2026-11-20T10:00:00Z' }] }));
    expect(readAsks(dir, 'ok').asks).toHaveLength(1);
  });

  it('leaves the agent file alone and is not listed as a persona', async () => {
    useTempUserData();
    const research = await import('../src/main/research-store');
    const { appendAsk } = await store();
    const dir = tempDir();
    const agentFile = JSON.stringify({ persona: 'QA', slug: 'qa', sources: [], scenarios: [] });
    fs.writeFileSync(path.join(dir, 'qa.json'), agentFile);
    appendAsk(dir, 'qa', { brief: 'b', prompt: 'p', personaVersion: 'v' }, ask());
    expect(fs.readFileSync(path.join(dir, 'qa.json'), 'utf8')).toBe(agentFile);
    expect(research.readPersonas(dir).map((p) => p.slug)).toEqual(['qa']);
    expect(research.listResearch(dir).personas[0]?.rolePlay).toBe(true);
  });

  it('keeps only plain PNG captures and finds the newest snapshot folder', async () => {
    const { keepCaptures, newestCaptureDir } = await store();
    const research = tempDir();
    const snap = tempDir();
    const older = path.join(snap, 'gate-a', 'snap');
    const newer = path.join(snap, 'gate-b');
    fs.mkdirSync(older, { recursive: true });
    fs.mkdirSync(newer, { recursive: true });
    fs.writeFileSync(path.join(older, 'old.png'), 'png');
    fs.utimesSync(path.join(older, 'old.png'), new Date(2026, 0, 1), new Date(2026, 0, 1));
    fs.writeFileSync(path.join(newer, 'new.png'), 'png');
    fs.writeFileSync(path.join(newer, 'notes.txt'), 'x');
    fs.symlinkSync(path.join(older, 'old.png'), path.join(newer, 'link.png'));
    expect(newestCaptureDir(snap)).toBe(newer);
    const kept = keepCaptures(research, newer, ['new.png', 'link.png', 'notes.txt', '../new.png'], 'abc123');
    expect(kept.names).toEqual(['new.png']);
    expect(fs.existsSync(path.join(research, 'captures', 'abc123', 'new.png'))).toBe(true);
  });
});

describe('re-check run (snapshot stub, never a real claude)', () => {
  const persona = {
    persona: 'Senior QA engineer', slug: 'qa-engineer', who: 'Signs off releases.', summary: 'Wants a green she can defend.',
    findings: { improvements: [{ text: 'Lock on by default.', sources: [] }] }, sources: [],
    scenarios: [{ id: 'qa-engineer-01', title: 'Sign off?', situation: 'Release day.', lacks: 'Green is not trustworthy.', fix: 'SECRET-FIX-TEXT', works: 'SECRET-WORKS', severity: 'high', sources: [], test: null }],
  };
  const reply = JSON.stringify({ verdicts: [{ ask: 'Lock on by default.', verdict: 'partly', evidence: 'badge' }], claims: [{ text: 'Badge shows', capture: 'testing.png' }, { text: 'Trust me' }] });
  const stdout = JSON.stringify({ result: reply, usage: { input_tokens: 1200, output_tokens: 300 } });

  async function setup() {
    const userData = useTempUserData();
    process.env.PASTEL_SNAPSHOT = '1';
    const research = path.join(userData, 'research');
    fs.mkdirSync(research, { recursive: true });
    fs.writeFileSync(path.join(research, 'qa-engineer.json'), JSON.stringify(persona));
    const captures = tempDir();
    fs.writeFileSync(path.join(captures, 'testing.png'), 'png');
    const mode = await import('../src/main/snapshot-mode');
    const prompts: string[] = [];
    mode.personaFixture.recheck = async (prompt) => { prompts.push(prompt); return stdout; };
    mode.personaFixture.build = 'b1';
    const run = await import('../src/main/persona-recheck');
    const request = { slug: 'qa-engineer', scenarioId: 'qa-engineer-01', screen: null, note: '', capturesDir: captures, captures: ['testing.png'], repo: null };
    return { userData, research, prompts, run, request };
  }

  it('saves a blind round with dropped claims counted, its build, model, version and tokens', async () => {
    const { research, prompts, run, request } = await setup();
    const result = await run.runRecheck(request, () => new Date(2026, 10, 20, 12));
    expect(prompts[0]).not.toMatch(/SECRET-FIX-TEXT|SECRET-WORKS/);
    expect(result.ask).toMatchObject({ build: 'b1', model: 'sonnet', dropped: 1, tokens: 1500, scenarioId: 'qa-engineer-01', synthetic: true, validatedByHuman: null });
    expect(result.ask.personaVersion).toMatch(/^[0-9a-f]{8}$/);
    expect(result.card.rounds[0]).toMatchObject({ build: 'b1', verdict: 'partly', dropped: 1 });
    expect(fs.existsSync(path.join(research, 'captures', 'b1', 'testing.png'))).toBe(true);
    const saved = JSON.parse(fs.readFileSync(path.join(research, 'qa-engineer.asks.json'), 'utf8'));
    expect(saved.asks).toHaveLength(1);
    expect(saved.personaVersion).toBe(result.ask.personaVersion);
  });

  it('refuses a fourth run on the same day and tags its usage as Persona re-check', async () => {
    const { userData, run, request } = await setup();
    const day = () => new Date(2026, 10, 20, 12);
    for (let i = 0; i < 3; i += 1) await run.runRecheck(request, day);
    await expect(run.runRecheck(request, day)).rejects.toThrow(/3 re-checks today/);
    const usage = JSON.parse(fs.readFileSync(path.join(userData, 'background-usage.json'), 'utf8'));
    expect(usage.map((p: { feature: string }) => p.feature)).toEqual(['Persona re-check', 'Persona re-check', 'Persona re-check']);
  });

  it('estimates before Send without calling anything', async () => {
    const { prompts, run, request } = await setup();
    const estimate = run.estimateRecheck(request, new Date(2026, 10, 20, 12));
    expect(estimate.read).toBeGreaterThan(3000);
    expect(estimate.text).toMatch(/^About .+ tokens to read/);
    expect(estimate).toMatchObject({ usedToday: 0, cap: 3 });
    expect(prompts).toEqual([]);
  });
});

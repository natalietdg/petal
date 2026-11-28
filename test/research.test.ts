// Research view data: reading persona files safely, normalising agent-written fields, Markdown pages, sort and filter.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeTempDirs, tempDir } from './helpers';
import { filterScenarios, sortScenarios, type ScenarioEntry } from '../src/shared/research';

const store = () => import('../src/main/research-store');

afterEach(() => {
  removeTempDirs();
  vi.resetModules();
});

const persona = (overrides: Record<string, unknown> = {}) => ({
  persona: 'Heavy Claude Code devs',
  slug: 'heavy-devs',
  who: 'Engineers running many sessions.',
  summary: 'They want one place to see what waits on them.',
  findings: { frictions: [{ text: 'Lose track of which session asked a question.', sources: [1] }], smart: ['Plain string finding'] },
  sources: [{ id: 1, title: 'HN thread', url: 'https://news.ycombinator.com/item?id=1', quote: 'I have six tabs and no idea which one is waiting' }],
  scenarios: [
    { id: 'heavy-devs-01', title: 'Which tab is waiting?', situation: 'Six sessions run.', job: 'When six run, I want to see who waits, so I can unblock it.', feature: 'Board', works: 'Lists sessions.', lacks: 'No sound.', fix: 'Chime on question.', severity: 'high', sources: [1], test: null },
    { id: 'heavy-devs-02', title: 'Resume yesterday', situation: 'Morning.', feature: 'History', severity: 'low', sources: [], test: { verdict: 'resolved', notes: 'Works.', captures: ['history.png'] } },
  ],
  ...overrides,
});

const write = (dir: string, slug: string, value: unknown) => fs.writeFileSync(path.join(dir, `${slug}.json`), typeof value === 'string' ? value : JSON.stringify(value));

describe('reading research files', () => {
  it('lists personas and scenarios with the newest verdict', async () => {
    const dir = tempDir();
    write(dir, 'heavy-devs', persona());
    const { listResearch } = await store();
    const list = listResearch(dir);
    expect(list.personas).toEqual([{ slug: 'heavy-devs', persona: 'Heavy Claude Code devs', who: 'Engineers running many sessions.', scenarios: 2, rolePlay: false }]);
    expect(list.scenarios.map((s) => [s.id, s.severity, s.latest])).toEqual([['heavy-devs-01', 'high', null], ['heavy-devs-02', 'low', 'resolved']]);
  });

  it('skips files that are not JSON, symlinks, oversized files and bad scenario ids', async () => {
    const dir = tempDir();
    write(dir, 'broken', '{ not json');
    write(dir, 'odd', persona({ scenarios: [{ id: '../escape', title: 'x' }, { id: 'ok-1', title: 'Kept' }] }));
    const outside = path.join(tempDir(), 'target.json');
    fs.writeFileSync(outside, JSON.stringify(persona()));
    fs.symlinkSync(outside, path.join(dir, 'linked.json'));
    const { listResearch, MAX_FILE_BYTES } = await store();
    write(dir, 'huge', 'x'.repeat(MAX_FILE_BYTES + 1));
    const list = listResearch(dir);
    expect(list.personas.map((p) => p.slug)).toEqual(['odd']);
    expect(list.scenarios.map((s) => s.id)).toEqual(['ok-1']);
  });

  it('accepts one test round or several, sorted by round', async () => {
    const dir = tempDir();
    write(dir, 'p', persona({ scenarios: [{ id: 's-1', title: 'T', test: [{ round: 2, verdict: 'partly', notes: 'b' }, { round: 1, verdict: 'not-resolved', notes: 'a' }] }] }));
    const { readPersonas } = await store();
    expect(readPersonas(dir)[0].scenarios[0].tests.map((t) => [t.round, t.verdict])).toEqual([[1, 'not-resolved'], [2, 'partly']]);
  });

  it('drops non-http source links', async () => {
    const dir = tempDir();
    write(dir, 'p', persona({ sources: [{ id: 1, title: 'Bad', url: 'javascript:alert(1)', quote: 'q' }] }));
    const { readPersonas } = await store();
    expect(readPersonas(dir)[0].sources[0].url).toBe('');
  });
});

describe('research pages', () => {
  it('renders a scenario with feature, gap, fix, rounds and only its cited sources', async () => {
    const dir = tempDir();
    write(dir, 'heavy-devs', persona());
    const { readResearchDoc } = await store();
    const doc = readResearchDoc('heavy-devs-01', dir);
    if ('missing' in doc) throw new Error('missing');
    expect(doc.title).toBe('Which tab is waiting?');
    for (const part of ['## Feature that resolves it', '**Board**', '## What it lacks', 'No sound.', '## Smallest fix', 'Not tested yet.', '[HN thread](https://news.ycombinator.com/item?id=1)']) {
      expect(doc.markdown).toContain(part);
    }
  });

  it('renders a persona page with grouped findings and citations', async () => {
    const dir = tempDir();
    write(dir, 'heavy-devs', persona());
    const { readResearchDoc } = await store();
    const doc = readResearchDoc('persona:heavy-devs', dir);
    if ('missing' in doc) throw new Error('missing');
    expect(doc.markdown).toContain('## Frictions\n\n- Lose track of which session asked a question. [1]');
    expect(doc.markdown).toContain('## Smart\n\n- Plain string finding');
  });

  it('reports a missing id instead of throwing', async () => {
    const { readResearchDoc } = await store();
    expect(readResearchDoc('nope', tempDir())).toEqual({ missing: true });
    expect(readResearchDoc(42, tempDir())).toEqual({ missing: true });
  });
});

describe('sort and filter', () => {
  const entry = (id: string, severity: ScenarioEntry['severity'], latest: ScenarioEntry['latest'], personaSlug = 'a'): ScenarioEntry =>
    ({ id, personaSlug, persona: personaSlug, title: id, feature: '', severity, latest, text: id });

  it('puts high severity first, then unresolved before resolved', () => {
    const sorted = sortScenarios([entry('c', 'low', null), entry('b', 'high', 'resolved'), entry('a', 'high', null)]);
    expect(sorted.map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('filters by persona and search text', () => {
    const list = [entry('alpha', 'low', null, 'x'), entry('beta', 'low', null, 'y')];
    expect(filterScenarios(list, { persona: 'y', query: '' }).map((s) => s.id)).toEqual(['beta']);
    expect(filterScenarios(list, { persona: null, query: 'ALP' }).map((s) => s.id)).toEqual(['alpha']);
  });
});

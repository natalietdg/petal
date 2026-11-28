// Research files: <userData>/research/<persona-slug>.json, written by research agents, read here only.
// Reads never follow a symlink, never leave the folder and stop at MAX_FILE_BYTES; malformed fields fall back to empty.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import {
  FINDING_GROUPS, VERDICT_LABEL,
  type FindingItem, type FindingKey, type PersonaEntry, type ResearchDoc, type ResearchList, type ResearchPersona,
  type ResearchScenario, type ResearchSource, type ScenarioTest, type Severity, type Verdict,
} from '../shared/research';

export const MAX_FILE_BYTES = 1024 * 1024;
export const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const TEXT_CHARS = 2000;

export const researchDir = (): string => path.join(app.getPath('userData'), 'research');

const text = (value: unknown, max = TEXT_CHARS): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const severityOf = (value: unknown): Severity => (value === 'high' || value === 'low' ? value : 'medium');
const verdictOf = (value: unknown): Verdict => (value === 'resolved' || value === 'partly' ? value : 'not-resolved');
const safeUrl = (value: unknown): string => { const url = text(value, 500); return /^https?:\/\//i.test(url) ? url : ''; };

function sourcesOf(value: unknown): ResearchSource[] {
  return arrayOf(value).filter(isRecord).map((s, i) => ({
    id: Number.isInteger(s.id) ? (s.id as number) : i + 1,
    title: text(s.title, 200),
    url: safeUrl(s.url),
    quote: text(s.quote, 400),
  }));
}

// "test" is null before the first round, one object after it, or a list once there are several rounds.
function testsOf(value: unknown): ScenarioTest[] {
  const rounds = Array.isArray(value) ? value : isRecord(value) ? [value] : [];
  return rounds.filter(isRecord).map((t, i) => ({
    round: Number.isInteger(t.round) ? (t.round as number) : i + 1,
    verdict: verdictOf(t.verdict),
    notes: text(t.notes),
    captures: arrayOf(t.captures).map((c) => text(c, 200)).filter(Boolean),
  })).sort((a, b) => a.round - b.round);
}

function scenarioOf(raw: Record<string, unknown>, persona: { slug: string; name: string; sources: ResearchSource[] }): ResearchScenario | null {
  const id = text(raw.id, 80).toLowerCase();
  if (!SLUG.test(id)) return null;
  const cited = new Set(arrayOf(raw.sources).filter(Number.isInteger) as number[]);
  return {
    id,
    personaSlug: persona.slug,
    persona: persona.name,
    title: text(raw.title, 120) || id,
    situation: text(raw.situation),
    job: text(raw.job),
    feature: text(raw.feature, 200) || 'None yet',
    works: text(raw.works),
    lacks: text(raw.lacks),
    fix: text(raw.fix),
    severity: severityOf(raw.severity),
    sources: persona.sources.filter((s) => cited.has(s.id)),
    tests: testsOf(raw.test ?? raw.tests),
  };
}

function findingsOf(value: unknown): Record<FindingKey, FindingItem[]> {
  const raw = isRecord(value) ? value : {};
  const items = (list: unknown): FindingItem[] => arrayOf(list).map((f) => (isRecord(f)
    ? { text: text(f.text, 600), sources: arrayOf(f.sources).filter(Number.isInteger) as number[] }
    : { text: text(f, 600), sources: [] })).filter((f) => f.text);
  return Object.fromEntries(FINDING_GROUPS.map(([key]) => [key, items(raw[key])])) as Record<FindingKey, FindingItem[]>;
}

export function readPersona(dir: string, slug: string): ResearchPersona | null {
  if (!SLUG.test(slug)) return null;
  const file = path.join(dir, `${slug}.json`);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!isRecord(raw)) return null;
    const name = text(raw.persona, 80) || slug;
    const sources = sourcesOf(raw.sources);
    const scenarios = arrayOf(raw.scenarios).filter(isRecord)
      .flatMap((s) => scenarioOf(s, { slug, name, sources }) ?? []);
    return { slug, persona: name, who: text(raw.who, 300), summary: text(raw.summary, 800), findings: findingsOf(raw.findings), sources, scenarios };
  } catch {
    return null; // missing, unreadable or not JSON: the list just leaves it out
  }
}

export function readPersonas(dir: string = researchDir()): ResearchPersona[] {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.filter((n) => n.endsWith('.json') && !n.endsWith('.asks.json')).sort() // <slug>.asks.json: Petal's re-checks, read apart
    .flatMap((n) => readPersona(dir, n.slice(0, -5)) ?? []);
}

export function listResearch(dir: string = researchDir()): ResearchList {
  const personas = readPersonas(dir);
  return {
    personas: personas.map((p): PersonaEntry => ({ slug: p.slug, persona: p.persona, who: p.who, scenarios: p.scenarios.length, rolePlay: p.sources.length === 0 })),
    scenarios: personas.flatMap((p) => p.scenarios.map((s) => ({
      id: s.id,
      personaSlug: s.personaSlug,
      persona: s.persona,
      title: s.title,
      feature: s.feature,
      severity: s.severity,
      latest: s.tests.at(-1)?.verdict ?? null,
      rolePlay: p.sources.length === 0,
      text: [s.title, s.situation, s.job, s.feature, s.works, s.lacks, s.fix, s.persona].join('\n').toLowerCase(),
    }))),
  };
}

const sourceLine = (s: ResearchSource): string => {
  const title = s.url ? `[${s.title || s.url}](${s.url})` : s.title;
  return `${s.id}. ${title}${s.quote ? `: "${s.quote}"` : ''}`;
};
const cites = (ids: number[]): string => (ids.length ? ` [${ids.join(', ')}]` : '');

// One scenario as a page: the moment first, then the feature, its gap, the fix, test rounds and sources.
export function scenarioMarkdown(s: ResearchScenario): string {
  const latest = s.tests.at(-1);
  const parts = [
    `**${s.persona} · ${s.severity} severity${latest ? ` · ${VERDICT_LABEL[latest.verdict]}` : ''}**`,
    s.situation,
    s.job ? `> ${s.job}` : '',
    `## Feature that resolves it\n\n**${s.feature}**${s.works ? `\n\n${s.works}` : ''}`,
    s.lacks ? `## What it lacks\n\n${s.lacks}` : '',
    s.fix ? `## Smallest fix\n\n${s.fix}` : '',
    s.tests.length
      ? `## Test rounds\n\n${s.tests.map((t) => `- **Round ${t.round}: ${VERDICT_LABEL[t.verdict]}.** ${t.notes}${t.captures.length ? ` *(${t.captures.join(', ')})*` : ''}`).join('\n')}`
      : '## Test rounds\n\nNot tested yet.',
    s.sources.length ? `## Sources\n\n${s.sources.map(sourceLine).join('\n')}` : '',
  ];
  return parts.filter(Boolean).join('\n\n');
}

export function personaMarkdown(p: ResearchPersona): string {
  const groups = FINDING_GROUPS.flatMap(([key, label]) => (p.findings[key].length
    ? [`## ${label}\n\n${p.findings[key].map((f) => `- ${f.text}${cites(f.sources)}`).join('\n')}`]
    : []));
  return [
    p.who ? `**${p.who}**` : '',
    p.summary,
    ...groups,
    p.sources.length ? `## Sources\n\n${p.sources.map(sourceLine).join('\n')}` : '',
  ].filter(Boolean).join('\n\n');
}

// id is "persona:<slug>" for a persona's findings, otherwise a scenario id.
export function readResearchDoc(id: unknown, dir: string = researchDir()): ResearchDoc {
  if (typeof id !== 'string') return { missing: true };
  const personas = readPersonas(dir);
  if (id.startsWith('persona:')) {
    const p = personas.find((x) => x.slug === id.slice('persona:'.length));
    return p ? { kind: 'persona', id, title: p.persona, markdown: personaMarkdown(p) } : { missing: true };
  }
  const s = personas.flatMap((p) => p.scenarios).find((x) => x.id === id);
  return s ? { kind: 'scenario', id, title: s.title, markdown: scenarioMarkdown(s) } : { missing: true };
}

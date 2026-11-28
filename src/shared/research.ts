// Power-user research: personas, what they found, and scenarios (a moment, the feature that resolves it, what it lacks).
// Data lives in <userData>/research/<persona-slug>.json; Petal only reads it.

export type Severity = 'high' | 'medium' | 'low';
export type Verdict = 'resolved' | 'partly' | 'not-resolved';

export interface ResearchSource {
  id: number;
  title: string;
  url: string;
  quote: string;
}

export interface ScenarioTest {
  round: number;
  verdict: Verdict;
  notes: string;
  captures: string[]; // capture file names the tester looked at
}

export interface ResearchScenario {
  id: string;
  personaSlug: string;
  persona: string;
  title: string;
  situation: string;
  job: string;
  feature: string;
  works: string;
  lacks: string;
  fix: string;
  severity: Severity;
  sources: ResearchSource[];
  tests: ScenarioTest[];
}

export interface FindingItem {
  text: string;
  sources: number[];
}

export const FINDING_GROUPS = [
  ['lookingFor', 'What they look for'],
  ['frictions', 'Frictions'],
  ['expectations', 'UI and UX expectations'],
  ['intuitive', 'Feels intuitive'],
  ['notIntuitive', 'Does not feel intuitive'],
  ['smart', 'Smart'],
  ['notSmart', 'Not smart'],
  ['improvements', 'Improvements they want'],
] as const;
export type FindingKey = (typeof FINDING_GROUPS)[number][0];

export interface ResearchPersona {
  slug: string;
  persona: string;
  who: string;
  summary: string;
  findings: Record<FindingKey, FindingItem[]>;
  sources: ResearchSource[];
  scenarios: ResearchScenario[];
}

// What the list needs; the detail view asks for one scenario or persona by id.
export interface ScenarioEntry {
  id: string;
  personaSlug: string;
  persona: string;
  title: string;
  feature: string;
  severity: Severity;
  latest: Verdict | null; // the newest test round's verdict
  rolePlay?: boolean; // its persona cites no sources, so a resolved verdict never counts as resolved
  text: string; // for search
}

export interface PersonaEntry {
  slug: string;
  persona: string;
  who: string;
  scenarios: number;
  rolePlay?: boolean; // no sources: a simulated persona's guess
}

export interface ResearchList {
  personas: PersonaEntry[];
  scenarios: ScenarioEntry[];
}

export type ResearchDoc = { kind: 'scenario' | 'persona'; id: string; title: string; markdown: string } | { missing: true };

const SEVERITY_ORDER: Record<Severity, number> = { high: 0, medium: 1, low: 2 };

// Highest severity first, then unresolved before resolved, then by title.
export function sortScenarios(list: ScenarioEntry[]): ScenarioEntry[] {
  const verdictRank = (s: ScenarioEntry): number => (s.latest === 'resolved' ? (s.rolePlay ? 1 : 2) : s.latest === 'partly' ? 1 : 0);
  return [...list].sort((a, b) =>
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || verdictRank(a) - verdictRank(b)
    || a.title.localeCompare(b.title));
}

export function filterScenarios(list: ScenarioEntry[], { persona, query }: { persona: string | null; query: string }): ScenarioEntry[] {
  const q = query.trim().toLowerCase();
  return list.filter((s) => (!persona || s.personaSlug === persona) && (!q || s.text.includes(q)));
}

export const VERDICT_LABEL: Record<Verdict, string> = { resolved: 'Resolved', partly: 'Partly', 'not-resolved': 'Not resolved' };

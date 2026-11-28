// Personas mode: a persona's card and its scoped re-checks (simulated, never user research). Pure logic both sides share.
// Re-check rounds live in <userData>/research/<slug>.asks.json beside the agent-written <slug>.json, which Petal never edits.
import type { ResearchPersona, ResearchScenario, ResearchSource, Verdict } from './research';

export type AskVerdict = 'fixed' | 'partly' | 'open';

export interface AskVerdictItem { ask: string; verdict: AskVerdict; evidence: string }
export interface AskClaim { text: string; capture?: string; fileLine?: string } // one of capture or fileLine, or it is dropped

export interface PersonaAsk {
  id: string;
  at: string; // ISO time it was saved
  build: string; // short git SHA of the repo, or "unversioned"
  model: string;
  personaVersion: string;
  question: string;
  note: string; // her optional note; the run is still anchored to the scenario or screen
  scenarioId: string | null;
  screen: string | null; // a capture name when the run is about one screen
  captures: string[]; // file names under research/captures/<build>/
  verdicts: AskVerdictItem[];
  claims: AskClaim[];
  dropped: number; // claims dropped for having no capture or file:line
  tokens: number;
  synthetic: true;
  validatedByHuman: boolean | null;
}

export interface AsksFile {
  brief: string;
  prompt: string;
  personaVersion: string;
  asks: PersonaAsk[];
}

export const EMPTY_ASKS: AsksFile = { brief: '', prompt: '', personaVersion: '', asks: [] };
export const DAILY_RUN_CAP = 3; // re-checks per persona per local day
export const SIMULATED_BADGE = 'Simulated persona · not user research';
export const ROLE_PLAY_BADGE = 'Role-play · no sources';

// FNV-1a, 32 bit: the same text gives the same version on any machine, with no crypto import in the renderer.
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export const personaVersion = (brief: string, prompt: string): string => hashText(`${brief}\n---\n${prompt}`);

// ---- The card.
export interface VerdictStrip { resolved: number; partly: number; notResolved: number; untested: number }

// Each scenario counts once, by its latest test round's verdict.
export function verdictStrip(scenarios: readonly Pick<ResearchScenario, 'tests'>[]): VerdictStrip {
  const strip: VerdictStrip = { resolved: 0, partly: 0, notResolved: 0, untested: 0 };
  for (const s of scenarios) {
    const latest: Verdict | undefined = s.tests.at(-1)?.verdict;
    if (latest === 'resolved') strip.resolved += 1;
    else if (latest === 'partly') strip.partly += 1;
    else if (latest === 'not-resolved') strip.notResolved += 1;
    else strip.untested += 1;
  }
  return strip;
}

export const topAsks = (improvements: readonly { text: string }[], count = 3): string[] =>
  improvements.map((f) => f.text).filter(Boolean).slice(0, count);

// A real quote only: a source with both its verbatim quote and a link. Never persona-written text.
export const realQuote = (sources: readonly ResearchSource[]): ResearchSource | null =>
  sources.find((s) => s.quote && /^https?:\/\//i.test(s.url)) ?? null;

export const isRolePlay = (sources: readonly ResearchSource[]): boolean => sources.length === 0;

// A role-play persona's verdicts are shown, but never make a scenario count as resolved.
export const countsAsResolved = (verdict: Verdict | null, rolePlay: boolean): boolean => verdict === 'resolved' && !rolePlay;

// One round's verdict: open if any ask is open, partly if any is partly, fixed only when all are.
export function roundVerdict(ask: Pick<PersonaAsk, 'verdicts'>): AskVerdict {
  if (!ask.verdicts.length || ask.verdicts.some((v) => v.verdict === 'open')) return 'open';
  return ask.verdicts.some((v) => v.verdict === 'partly') ? 'partly' : 'fixed';
}

export const ASK_VERDICT_LABEL: Record<AskVerdict, string> = { fixed: 'Fixed', partly: 'Partly', open: 'Open' };

// More than 80% "fixed" across the last 5 asks (at least 3 verdicts): the persona may be telling her what she wants to hear.
export function agreeingALot(asks: readonly Pick<PersonaAsk, 'verdicts'>[]): boolean {
  const verdicts = asks.slice(-5).flatMap((a) => a.verdicts);
  if (verdicts.length < 3) return false;
  return verdicts.filter((v) => v.verdict === 'fixed').length / verdicts.length > 0.8;
}

// ---- Daily cap.
export const localDayOf = (time: Date): string =>
  `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, '0')}-${String(time.getDate()).padStart(2, '0')}`;

export function runsToday(asks: readonly Pick<PersonaAsk, 'at'>[], now = new Date()): number {
  const today = localDayOf(now);
  return asks.filter((a) => { const at = new Date(a.at); return !Number.isNaN(at.getTime()) && localDayOf(at) === today; }).length;
}

export const capReached = (asks: readonly Pick<PersonaAsk, 'at'>[], now = new Date(), cap = DAILY_RUN_CAP): boolean => runsToday(asks, now) >= cap;

// ---- The question. Blind: built from what she needed and lacked, never from the fix or what was built.
export function questionForScenario(s: Pick<ResearchScenario, 'title' | 'situation' | 'lacks'>): string {
  const title = /[.?!]$/.test(s.title) ? s.title : `${s.title}.`;
  const parts = [`Scenario: ${title}`, s.situation, s.lacks ? `What I needed and could not do: ${s.lacks}` : '',
    'Looking only at these captures, does Petal now let me do this? Judge each thing I needed.'];
  return parts.filter(Boolean).join(' ');
}

export const questionForScreen = (screen: string): string =>
  `Screen: ${screen}. Looking only at this capture, which of my asks does this screen meet, and what on it gets in my way?`;

// ---- The answer. Model output is untrusted: every field is clipped and typed here.
const FILE_LINE = /^[\w@./-]+:\d+(?:-\d+)?$/;
const clip = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const askVerdictOf = (value: unknown): AskVerdict => (value === 'fixed' || value === 'partly' ? value : 'open');

// Keeps a claim only when it cites one of the run's captures or a path:line; the rest are counted as dropped.
export function filterClaims(raw: unknown, captures: readonly string[]): { claims: AskClaim[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : [];
  const known = new Set(captures);
  const claims: AskClaim[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    const text = clip(item.text, 600);
    const capture = clip(item.capture, 200);
    const fileLine = clip(item.fileLine, 300);
    if (text && capture && known.has(capture)) claims.push({ text, capture });
    else if (text && FILE_LINE.test(fileLine)) claims.push({ text, fileLine });
  }
  return { claims, dropped: list.length - claims.length };
}

// The JSON object in the answer, even when it came wrapped in a fence or a sentence.
export function parseAnswer(text: string, captures: readonly string[]): { verdicts: AskVerdictItem[]; claims: AskClaim[]; dropped: number } {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let raw: unknown = null;
  if (start !== -1 && end > start) { try { raw = JSON.parse(text.slice(start, end + 1)); } catch { raw = null; } }
  if (!isRecord(raw)) throw new Error('The persona didn’t answer in the expected format, so nothing was saved.');
  const verdicts = (Array.isArray(raw.verdicts) ? raw.verdicts : []).filter(isRecord).slice(0, 12)
    .map((v) => ({ ask: clip(v.ask, 300), verdict: askVerdictOf(v.verdict), evidence: clip(v.evidence, 600) }))
    .filter((v) => v.ask);
  return { verdicts, ...filterClaims(raw.claims, captures) };
}

// ---- Before and after: the last two re-checks of one scenario, and captures with the same name in both builds.
export interface BeforeAfter { before: PersonaAsk; after: PersonaAsk; pairs: string[] }

export function beforeAfter(asks: readonly PersonaAsk[], scenarioId: string): BeforeAfter | null {
  const rounds = asks.filter((a) => a.scenarioId === scenarioId);
  if (rounds.length < 2) return null;
  const [before, after] = rounds.slice(-2) as [PersonaAsk, PersonaAsk];
  const later = new Set(after.captures);
  return { before, after, pairs: before.captures.filter((c) => later.has(c)) };
}

// ---- What the card shows; built in main from the persona file and its asks file.
export interface CardScenario {
  id: string;
  title: string;
  latest: Verdict | null;
  countsResolved: boolean;
  question: string;
  compare: BeforeAfter | null;
}

export interface CardRound { id: string; date: string; build: string; verdict: AskVerdict; scenarioId: string | null; screen: string | null; dropped: number; tokens: number }

export interface PersonaCard {
  slug: string;
  persona: string;
  who: string;
  brief: string;
  rolePlay: boolean;
  strip: VerdictStrip;
  asks: string[];
  quote: { text: string; url: string; title: string } | null;
  rounds: CardRound[]; // newest first
  researchRounds: { round: number; strip: VerdictStrip }[]; // the agents' own test rounds, which have no date or build
  scenarios: CardScenario[];
  agreeing: boolean;
  usedToday: number;
  cap: number;
  latest: PersonaAsk | null;
}

// Rounds the research agents wrote, per round number, counted the same way as the strip.
function researchRoundsOf(scenarios: readonly ResearchScenario[]): { round: number; strip: VerdictStrip }[] {
  const rounds = [...new Set(scenarios.flatMap((s) => s.tests.map((t) => t.round)))].sort((a, b) => a - b);
  return rounds.map((round) => ({ round, strip: verdictStrip(scenarios.map((s) => ({ tests: s.tests.filter((t) => t.round === round) }))) }));
}

export function personaCard(p: ResearchPersona, file: AsksFile, now = new Date()): PersonaCard {
  const rolePlay = isRolePlay(p.sources);
  const quote = realQuote(p.sources);
  return {
    slug: p.slug,
    persona: p.persona,
    who: p.who,
    brief: p.summary,
    rolePlay,
    strip: verdictStrip(p.scenarios),
    asks: topAsks(p.findings.improvements),
    quote: quote ? { text: quote.quote, url: quote.url, title: quote.title } : null,
    rounds: [...file.asks].reverse().map((a) => ({
      id: a.id, date: a.at.slice(0, 10), build: a.build, verdict: roundVerdict(a), scenarioId: a.scenarioId, screen: a.screen, dropped: a.dropped, tokens: a.tokens,
    })),
    researchRounds: researchRoundsOf(p.scenarios),
    scenarios: p.scenarios.map((s) => {
      const latest = s.tests.at(-1)?.verdict ?? null;
      return { id: s.id, title: s.title, latest, countsResolved: countsAsResolved(latest, rolePlay), question: questionForScenario(s), compare: beforeAfter(file.asks, s.id) };
    }),
    agreeing: agreeingALot(file.asks),
    usedToday: runsToday(file.asks, now),
    cap: DAILY_RUN_CAP,
    latest: file.asks.at(-1) ?? null,
  };
}

export interface CaptureFile { name: string; thumb: string } // thumb: a small data URL, made in main
export interface CaptureSet { dir: string; files: CaptureFile[] }

export interface RecheckRequest {
  slug: string;
  scenarioId: string | null;
  screen: string | null;
  note: string;
  capturesDir: string;
  captures: string[];
  repo: string | null;
}

export interface RecheckEstimate { read: number; write: number; text: string; usedToday: number; cap: number }
export interface RecheckResult { ask: PersonaAsk; card: PersonaCard }

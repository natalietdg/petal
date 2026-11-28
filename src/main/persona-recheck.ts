// Personas › Re-check: one scoped, blind, read-only run that asks a simulated persona about chosen captures, then saves it as a round.
// Runs in the background through runHeadless (plan mode, Read only), capped per persona per day. Snapshot runs use the harness's stub.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { runHeadlessStdout, resultText } from './headless-claude';
import { recordBackgroundUsage } from './usage-background';
import { appendAsk, captureNames, isCaptureName, keepCaptures, readAsks } from './persona-asks';
import { readPersona, researchDir } from './research-store';
import { isSnapshotRun, personaFixture } from './snapshot-mode';
import { CLAUDE_CODE_OVERHEAD_TOKENS, estimateText, tokensOf, totalTokens, usageOfReply } from '../shared/library-cost';
import {
  DAILY_RUN_CAP, parseAnswer, personaCard, personaVersion, questionForScenario, questionForScreen, runsToday,
  type PersonaAsk, type RecheckEstimate, type RecheckRequest, type RecheckResult,
} from '../shared/personas';
import type { ResearchPersona } from '../shared/research';

export const RECHECK_MODEL = 'sonnet';
export const FEATURE = 'Persona re-check';
const TIMEOUT_MS = 5 * 60_000; // reading several captures takes longer than claude-cli's 90 seconds
const TOKENS_PER_CAPTURE = 1600; // a ~1280px PNG as Claude reads it, approximate
const OUTPUT_TOKENS = 900;
const MAX_CAPTURES = 8;

// The pinned brief: who the persona is and what it asked for. Never the fix or what was built (the run is blind).
export function briefOf(p: ResearchPersona): string {
  const asks = p.findings.improvements.slice(0, 5).map((f) => `- ${f.text}`).join('\n');
  return [`You are "${p.persona}", a simulated persona, not a real user.`, p.who, p.summary, asks ? `What you have asked for:\n${asks}` : '']
    .filter(Boolean).join('\n\n');
}

// The rules every re-check runs under; part of the persona's version, so a changed rule is a new version.
export const RULES = [
  'Stay in the persona above. Judge only what the captures (and, if given, the source code) show. You are not told what was changed, on purpose.',
  'First list exactly 2 things that fail or get in your way, then anything that works.',
  'Every claim must cite either one capture file name from the list, as "capture", or a source location "path/to/file.ts:123", as "fileLine". A claim without one is thrown away.',
  'Verdict per ask: "fixed", "partly" or "open". Be strict: "fixed" only when the capture plainly shows it.',
  'Answer with JSON only, no prose around it: {"verdicts":[{"ask":"...","verdict":"fixed|partly|open","evidence":"..."}],"claims":[{"text":"...","capture":"file.png"},{"text":"...","fileLine":"src/a.ts:12"}]}',
].join('\n');

const systemOf = (p: ResearchPersona): string => `${briefOf(p)}\n\nRules:\n${RULES}`;

export function questionOf(p: ResearchPersona, request: Pick<RecheckRequest, 'scenarioId' | 'screen'>): string {
  if (request.scenarioId) {
    const s = p.scenarios.find((x) => x.id === request.scenarioId);
    if (!s) throw new Error('That scenario is no longer in the persona’s file.');
    return questionForScenario(s);
  }
  if (request.screen && isCaptureName(request.screen)) return questionForScreen(request.screen);
  throw new Error('Pick a scenario or a screen to re-check.');
}

export function promptOf(question: string, note: string, captures: readonly string[], repo: string | null): string {
  return [
    question,
    note ? `Her note (context only, not a new question): ${note}` : '',
    `Captures in the working folder (read each with Read): ${captures.join(', ')}`,
    repo ? `Source code, read-only, if you need it: ${repo}` : 'No source code was given.',
  ].filter(Boolean).join('\n\n');
}

function personaOrThrow(slug: string): ResearchPersona {
  const p = readPersona(researchDir(), slug);
  if (!p) throw new Error('That persona’s file couldn’t be read.');
  return p;
}

function checkedCaptures(request: RecheckRequest): string[] {
  const available = new Set(captureNames(request.capturesDir));
  const chosen = request.captures.filter((c) => isCaptureName(c) && available.has(c)).slice(0, MAX_CAPTURES);
  if (!chosen.length) throw new Error('Pick at least one capture for the persona to look at.');
  return chosen;
}

export function estimateRecheck(request: RecheckRequest, now = new Date()): RecheckEstimate {
  const p = personaOrThrow(request.slug);
  const captures = request.captures.filter(isCaptureName).slice(0, MAX_CAPTURES);
  const prompt = promptOf(questionOf(p, request), request.note, captures, request.repo);
  const read = tokensOf(prompt.length + systemOf(p).length) + CLAUDE_CODE_OVERHEAD_TOKENS + captures.length * TOKENS_PER_CAPTURE;
  const estimate = { read, write: OUTPUT_TOKENS, calls: 1 };
  return { read, write: OUTPUT_TOKENS, text: estimateText(estimate), usedToday: runsToday(readAsks(researchDir(), p.slug).asks, now), cap: DAILY_RUN_CAP };
}

// Short SHA of the repo's HEAD; "unversioned" when there is no repo or git can't say.
function buildOf(repo: string | null): Promise<string> {
  if (isSnapshotRun()) return Promise.resolve(personaFixture.build);
  if (!repo) return Promise.resolve('unversioned');
  return new Promise((resolve) => {
    execFile('git', ['-C', repo, 'rev-parse', '--short=12', 'HEAD'], { timeout: 5000 }, (error, out) => resolve(error ? 'unversioned' : out.trim() || 'unversioned'));
  });
}

async function ask(prompt: string, system: string, cwd: string, repo: string | null): Promise<string> {
  if (isSnapshotRun()) {
    const stub = personaFixture.recheck;
    if (!stub) throw new Error('Snapshot runs never start a real persona check.');
    const stdout = await stub(prompt);
    recordBackgroundUsage(stdout, FEATURE); // the stub's stated usage, so the Board's per-feature line can be checked
    return stdout;
  }
  return runHeadlessStdout({
    prompt, cwd, system, model: RECHECK_MODEL, tools: ['Read'], allowed: ['Read'], addDirs: repo ? [repo] : [],
    timeoutMs: TIMEOUT_MS, label: 'The persona re-check', feature: FEATURE,
  });
}

const running = new Set<string>(); // one re-check per persona at a time

export async function runRecheck(request: RecheckRequest, now = () => new Date()): Promise<RecheckResult> {
  const p = personaOrThrow(request.slug);
  if (running.has(p.slug)) throw new Error('A re-check for this persona is already running.');
  const dir = researchDir();
  if (runsToday(readAsks(dir, p.slug).asks, now()) >= DAILY_RUN_CAP) throw new Error(`${p.persona} has had ${DAILY_RUN_CAP} re-checks today. Try again tomorrow.`);
  running.add(p.slug);
  try {
    const question = questionOf(p, request);
    const note = String(request.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    const repo = request.repo ? path.resolve(request.repo) : null;
    const build = await buildOf(repo);
    const kept = keepCaptures(dir, request.capturesDir, checkedCaptures(request), build);
    const brief = briefOf(p);
    const prompt = promptOf(question, note, kept.names, repo);
    const version = personaVersion(brief, RULES);
    const stdout = await ask(prompt, systemOf(p), kept.dir, repo);
    const answer = parseAnswer(resultText(stdout), kept.names);
    const usage = usageOfReply(stdout);
    const round: PersonaAsk = {
      id: `ask-${now().getTime().toString(36)}`, at: now().toISOString(), build, model: RECHECK_MODEL, personaVersion: version, question, note,
      scenarioId: request.scenarioId, screen: request.scenarioId ? null : request.screen, captures: kept.names,
      ...answer, tokens: usage ? totalTokens(usage) : 0, synthetic: true, validatedByHuman: null,
    };
    const file = appendAsk(dir, p.slug, { brief, prompt: RULES, personaVersion: version }, round);
    return { ask: round, card: personaCard(p, file, now()) };
  } finally {
    running.delete(p.slug);
  }
}

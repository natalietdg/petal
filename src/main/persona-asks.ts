// Persona re-check rounds: <userData>/research/<slug>.asks.json (Petal's own file) and the captures each round looked at.
// Same guards as the agent files: no symlinks, never outside the folder, size-capped; malformed fields fall back to empty.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJsonAtomic } from './atomic-file';
import { MAX_FILE_BYTES, SLUG } from './research-store';
import { EMPTY_ASKS, type AskClaim, type AskVerdictItem, type AsksFile, type PersonaAsk } from '../shared/personas';

const MAX_ASKS = 200; // oldest rounds fall off past this, so the file stays under MAX_FILE_BYTES
const MAX_CAPTURE_BYTES = 15 * 1024 * 1024;
const MAX_CAPTURES = 60;
const BUILD = /^[A-Za-z0-9._-]{1,40}$/;
const CAPTURE = /^[\w .@()+-]{1,160}\.png$/i;

const text = (value: unknown, max: number): string => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export const asksPath = (dir: string, slug: string): string | null => (SLUG.test(slug) ? path.join(dir, `${slug}.asks.json`) : null);
export const capturesHome = (dir: string): string => path.join(dir, 'captures');
export const isCaptureName = (name: string): boolean => CAPTURE.test(name) && path.basename(name) === name;
export const safeBuild = (build: string): string => (BUILD.test(build) ? build : 'unversioned');

function verdictsOf(value: unknown): AskVerdictItem[] {
  return arrayOf(value).filter(isRecord).map((v): AskVerdictItem => ({
    ask: text(v.ask, 300),
    verdict: v.verdict === 'fixed' || v.verdict === 'partly' ? v.verdict : 'open',
    evidence: text(v.evidence, 600),
  })).filter((v) => v.ask);
}

// A saved claim still needs its evidence: one without a capture or file:line is not kept on read either.
function claimsOf(value: unknown): AskClaim[] {
  return arrayOf(value).filter(isRecord).flatMap((c): AskClaim[] => {
    const claim = text(c.text, 600);
    const capture = text(c.capture, 200);
    const fileLine = text(c.fileLine, 300);
    if (!claim) return [];
    if (capture) return [{ text: claim, capture }];
    return fileLine ? [{ text: claim, fileLine }] : [];
  });
}

const count = (value: unknown): number => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : 0);

function askOf(raw: Record<string, unknown>, i: number): PersonaAsk | null {
  const at = text(raw.at, 40);
  if (Number.isNaN(Date.parse(at))) return null;
  const scenarioId = text(raw.scenarioId, 80).toLowerCase();
  return {
    id: text(raw.id, 40) || `ask-${i + 1}`,
    at,
    build: safeBuild(text(raw.build, 40)),
    model: text(raw.model, 60),
    personaVersion: text(raw.personaVersion, 16),
    question: text(raw.question, 2000),
    note: text(raw.note, 500),
    scenarioId: SLUG.test(scenarioId) ? scenarioId : null,
    screen: text(raw.screen, 160) || null,
    captures: arrayOf(raw.captures).map((c) => text(c, 160)).filter(isCaptureName),
    verdicts: verdictsOf(raw.verdicts),
    claims: claimsOf(raw.claims),
    dropped: count(raw.dropped),
    tokens: count(raw.tokens),
    synthetic: true, // every round is a simulation, whatever the file says
    validatedByHuman: typeof raw.validatedByHuman === 'boolean' ? raw.validatedByHuman : null,
  };
}

export function normaliseAsks(raw: unknown): AsksFile {
  if (!isRecord(raw)) return { ...EMPTY_ASKS, asks: [] };
  return {
    brief: text(raw.brief, 4000),
    prompt: text(raw.prompt, 8000),
    personaVersion: text(raw.personaVersion, 16),
    asks: arrayOf(raw.asks).filter(isRecord).flatMap((a, i) => askOf(a, i) ?? []).slice(-MAX_ASKS),
  };
}

export function readAsks(dir: string, slug: string): AsksFile {
  const file = asksPath(dir, slug);
  if (!file) return { ...EMPTY_ASKS, asks: [] };
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return { ...EMPTY_ASKS, asks: [] };
    return normaliseAsks(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return { ...EMPTY_ASKS, asks: [] }; // none yet, unreadable or not JSON: no rounds
  }
}

// Appends one round and stamps the current brief, prompt and version on the file.
export function appendAsk(dir: string, slug: string, head: Omit<AsksFile, 'asks'>, ask: PersonaAsk): AsksFile {
  const file = asksPath(dir, slug);
  if (!file) throw new Error('That persona’s name isn’t one Petal can save under.');
  const next: AsksFile = { ...head, asks: [...readAsks(dir, slug).asks, ask].slice(-MAX_ASKS) };
  writeJsonAtomic(file, next, 2);
  return next;
}

// A plain PNG file inside `dir`, not a link and not too big.
function captureFile(dir: string, name: string): string | null {
  if (!isCaptureName(name)) return null;
  const file = path.join(dir, name);
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size <= MAX_CAPTURE_BYTES ? file : null;
  } catch {
    return null;
  }
}

// Copies the chosen captures into research/captures/<build>/ so they outlive the snapshot folder. Returns the names copied.
export function keepCaptures(researchFolder: string, fromDir: string, names: readonly string[], build: string): { dir: string; names: string[] } {
  const dir = path.join(capturesHome(researchFolder), safeBuild(build));
  fs.mkdirSync(dir, { recursive: true });
  const kept: string[] = [];
  for (const name of new Set(names)) {
    const from = captureFile(fromDir, name);
    if (!from) continue;
    if (path.resolve(from) !== path.resolve(dir, name)) fs.copyFileSync(from, path.join(dir, name));
    kept.push(name);
  }
  return { dir, names: kept };
}

export const keptCapturePath = (researchFolder: string, build: string, name: string): string | null =>
  captureFile(path.join(capturesHome(researchFolder), safeBuild(build)), name);

// PNG captures in a folder, newest first, capped.
export function captureNames(dir: string): string[] {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names.flatMap((name) => {
    const file = captureFile(dir, name);
    return file ? [{ name, at: fs.lstatSync(file).mtimeMs }] : [];
  }).sort((a, b) => b.at - a.at || a.name.localeCompare(b.name)).slice(0, MAX_CAPTURES).map((c) => c.name);
}

export const snapshotRoot = (): string => path.join(os.tmpdir(), 'pastel-snapshot');

// The newest snapshot run's captures: the root itself or a gate folder under it (one or two levels down, e.g. <gate>/snap).
export function newestCaptureDir(root: string = snapshotRoot()): string | null {
  const subdirs = (dir: string): string[] => {
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name)); } catch { return []; }
  };
  const candidates = [root, ...subdirs(root).flatMap((sub) => [sub, ...subdirs(sub)])];
  let best: { dir: string; at: number } | null = null;
  for (const dir of candidates) {
    const newest = captureNames(dir)[0];
    if (!newest) continue;
    const at = fs.lstatSync(path.join(dir, newest)).mtimeMs;
    if (!best || at > best.at) best = { dir, at };
  }
  return best?.dir ?? null;
}

// Her customisations in <userData>/config.json: organizer, flow titles, response hook, sessions, tarot birthday, first run, Library, lessons, background model, update versions seen, text sizes, testing notifications, Advanced, when the Board was last opened. Look stays in settings.json.
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { readJsonOrSetAside, writeJsonAtomic } from './atomic-file';
import { clampSplit } from '../shared/reader-split';
import { isPetSize, type PetSize } from '../shared/pet-size';
import { MAX_FAVORITES } from '../shared/favorites';
import { SESSION_ID } from './session-id';
import { cleanDone, type StepId } from '../shared/get-started';
import { isFolderChoice, type FolderChoice } from '../shared/claude-folder';
import { isGuideStage, type GuideStage } from '../shared/pet-guide';
import { READER_PERCENT, TERMINAL_FONT, clampSize, type SizeRange } from '../shared/text-size';
import { DEFAULT_TERMINAL_PREFS, LETTER_SPACING, LINE_HEIGHT, cleanFontFamily, cleanNumber, type TerminalPrefs } from '../shared/terminal-prefs';

// Organizer schedule bounds; Customize shows the same ranges.
const INTERVAL_MINUTES = { min: 1, max: 240 };
const PER_PASS = { min: 1, max: 50 };
export const MAX_OPEN = { min: 1, max: 50 };
const RENUDGE_MINUTES = { min: 0, max: 120 };

export const MODELS = ['haiku', 'sonnet', 'opus'];
// Model for background work (Library and lessons runs): a CLI alias, or 'organizer' for whatever the organizer uses.
export const BACKGROUND_MODELS = ['haiku', 'sonnet', 'organizer'] as const;
export type BackgroundModel = (typeof BACKGROUND_MODELS)[number];

// Notes side panel: 'auto' opens it for sessions that already have notes, until she toggles it herself.
export const NOTES_OPEN = ['auto', 'open', 'closed'] as const;
export const NOTES_WIDTH = { min: 260, max: 520 };

export interface Config {
  organizer: { enabled: boolean; intervalMinutes: number; perPass: number; model: string; prompt: string };
  flowTitles: { prompt: string };
  responseHook: { command: string; notify: boolean };
  sessions: { maxOpen: number };
  // YYYY-MM-DD or '' when unset; never leaves this file.
  tarot: { birthdate: string };
  // The first-run screen; true once it has been shown.
  welcome: { seen: boolean };
  notesPanel: { open: (typeof NOTES_OPEN)[number]; width: number };
  // Reader share of each window, keyed by window slot (main/layout-ipc.ts); the terminal folded to its tab strip, split kept.
  // autoCollapse: an idle terminal folds to its tabs while a reply shows (renderer/auto-collapse.ts); on by default.
  layout: { splits: Record<string, number>; terminalMinimised: boolean; autoCollapse: boolean };
  // History's session list folded to a slim rail; favorites are starred session ids, oldest star first.
  history: { listCollapsed: boolean; favorites: string[] };
  // The reader's Doing / Recommend / Next strip and pinned conclusion, folded to one bar; the dock and reader header folded to a thin strip.
  // justAnswer: each reply shows headline, dek and status lines, the rest folded (off until she turns it on).
  reader: { bannersCollapsed: boolean; headersMinimised: boolean; justAnswer: boolean };
  // The reader cat's size; the reader may shrink her below it to keep text clear.
  pet: { size: PetSize };
  // Get started steps done, by hand or seen by Petal.
  getStarted: { done: StepId[] };
  // The pet's setup guide: the step to resume at, or how it ended ('existing' for installs from before it).
  onboarding: { step: GuideStage };
  // Whether Petal may read ~/.claude; nothing there is read until 'allowed'.
  claudeFolder: { choice: FolderChoice };
  // Build my Library from sessions: a headless Claude run per finished session (library-extract.ts). Off until she opts in.
  library: { autoBuild: boolean };
  // Learn lessons from sessions: how-to-work rules, in the same headless run as the Library when both are on. Off until she opts in.
  lessons: { learn: boolean };
  // The CLI model for Library and lessons runs; the organizer keeps its own.
  background: { model: BackgroundModel };
  // Versions already announced: the update notification, and the "Updated to" note after a restart. '' before the first.
  // autoCheck: the launch and every-4-hours update check (Customize › Network); the menu check works either way.
  updates: { lastNotifiedVersion: string; lastSeenVersion: string; autoCheck: boolean };
  // Customize › Look calm switches: pet and scene held still, easy-reading paragraphs, reader-first dock and Focus at launch.
  calm: { stillMotion: boolean; easyReading: boolean; readerFirst: boolean };
  // View › Bigger / Smaller Text: the terminal font in px and the reader's text as a percent of today's size.
  text: { terminalFontSize: number; readerPercent: number };
  // OS notifications from the Testing loop (needs you, fix landed, loop finished); the dock badge and lanes show regardless.
  testing: { notify: boolean };
  // One more Waiting notification after this many minutes still waiting; 0 is off.
  attention: { renudgeMinutes: number };
  // Advanced: Factory, Tasks, the test lock and other power tools. UI only; hooks and skills in ~/.claude stay as they are.
  advanced: { on: boolean };
  // Conclude closes the tab after its summary; the first time, Petal asks first. True once she said Close.
  conclude: { warned: boolean };
  // When the Board was last opened (ms since epoch, 0 before the first), for its "Since you last looked" line.
  // byStage: the Board groups cards by Work › Test › Review › Ship instead of by repo; off by default.
  // startScreen: launch and a long break open the Board on her recent asks (renderer/start-screen.ts); on by default.
  board: { lastLooked: number; byStage: boolean; startScreen: boolean };
  // Terminal font family, line height, letter spacing and copy on select; defaults are today's look.
  terminal: TerminalPrefs;
}

type Section = keyof Config;

// Anything the renderer sends; validate() turns it into a Config.
export type ConfigPatch = { [S in Section]?: Partial<Record<keyof Config[S], unknown>> };

// The editable halves of the prompts; the JSON output contracts live in session-organizer.ts and flow-titles.ts.
const ORGANIZER_PROMPT = `You label a Claude Code work session so it can be found later.
Title: 3-7 words, outcome-focused, sentence case, no trailing period.
Project: a short project or area name. Reuse one of the existing names when it fits.
Status: done, in progress, or blocked.
Tags: 1-3 short topic tags, 1-2 words each. Reuse an existing tag whenever one fits; invent a new one only when none does.`;

const FLOW_TITLES_PROMPT = `You turn a work log into STATE CHANGES. For each step you get what the user asked and the reply.
List what is now different in the world: a setting, a file, an app, a design, a rule, a decision. Each change is
{"what": the thing that changed (2-4 words), "from": its old state or "" if new, "to": its new state (max 6 words)}.
A step that only answered a question, explained, or asked back changed nothing: give it "changes": [].
Also give a 3-6 word outcome title. Plain words, sentence case, no trailing periods. Never restate the request.`;

const DEFAULTS: Readonly<Config> = Object.freeze({
  organizer: { enabled: false, intervalMinutes: 10, perPass: 12, model: 'haiku', prompt: ORGANIZER_PROMPT },
  flowTitles: { prompt: FLOW_TITLES_PROMPT },
  responseHook: { command: '', notify: false },
  sessions: { maxOpen: 20 },
  tarot: { birthdate: '' },
  welcome: { seen: false },
  notesPanel: { open: 'auto' as const, width: 320 },
  layout: { splits: {}, terminalMinimised: false, autoCollapse: true },
  history: { listCollapsed: false, favorites: [] },
  reader: { bannersCollapsed: false, headersMinimised: false, justAnswer: false },
  pet: { size: 'normal' as const },
  getStarted: { done: [] as StepId[] },
  onboarding: { step: 'welcome' as GuideStage },
  claudeFolder: { choice: 'unasked' as FolderChoice },
  library: { autoBuild: false },
  lessons: { learn: false },
  background: { model: 'haiku' as BackgroundModel },
  updates: { lastNotifiedVersion: '', lastSeenVersion: '', autoCheck: true },
  calm: { stillMotion: false, easyReading: false, readerFirst: false },
  text: { terminalFontSize: TERMINAL_FONT.initial, readerPercent: READER_PERCENT.initial },
  testing: { notify: true },
  attention: { renudgeMinutes: 0 },
  advanced: { on: false },
  conclude: { warned: false },
  board: { lastLooked: 0, byStage: false, startScreen: true },
  terminal: { ...DEFAULT_TERMINAL_PREFS },
});

const configFile = () => path.join(app.getPath('userData'), 'config.json');
const userDataFile = (name: string) => path.join(app.getPath('userData'), name);
const listeners = new Set<(config: Config) => void>();

export const defaults = (): Config => structuredClone(DEFAULTS);

// Only a real number (or a numeric string from a form field) counts; blanks and booleans keep the saved value.
const intIn = (value: unknown, min: number, max: number, fallback: number): number => {
  const usable = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '');
  const n = usable ? Math.round(Number(value)) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
// A missing or non-text prompt keeps the saved one; an empty one goes back to the default.
const promptOr = (value: unknown, saved: string, fallback: string): string => {
  if (typeof value !== 'string') return saved;
  return value.trim() ? value.replace(/\s+$/, '') : fallback;
};
// Slot numbers to clamped fractions; anything else in the map is dropped, a non-map keeps the saved one.
const MAX_SLOTS = 32;
const splitsOr = (value: unknown, fallback: Record<string, number>): Record<string, number> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const usable = Object.entries(value).filter(([slot, f]) => /^\d+$/.test(slot) && Number(slot) < MAX_SLOTS && typeof f === 'number' && Number.isFinite(f));
  return Object.fromEntries(usable.map(([slot, f]) => [slot, clampSplit(f as number)]));
};
// Session ids only, each once, newest MAX_FAVORITES kept; a non-list keeps the saved one.
const favoritesOr = (value: unknown, fallback: string[]): string[] => {
  if (!Array.isArray(value)) return fallback;
  const ids = value.filter((id): id is string => typeof id === 'string' && SESSION_ID.test(id));
  return [...new Set(ids)].slice(-MAX_FAVORITES);
};
// A version like 1.0.7 (or a prerelease of one), or '' for none; anything else keeps the saved one.
const versionOr = (value: unknown, fallback: string): string => (typeof value === 'string' && /^(\d+\.\d+\.\d+[\w.+-]*)?$/.test(value) ? value : fallback);
// A number snapped onto the range's steps and clamped; anything else keeps the saved one.
const sizeOr = (value: unknown, range: SizeRange, fallback: number): number =>
  (typeof value === 'number' && Number.isFinite(value) ? clampSize(range, value) : fallback);
const boolOr = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);
// '' clears it; anything but a real calendar date keeps the saved one.
const birthdateOr = (value: unknown, fallback: string): string => {
  if (value === '') return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? value : fallback;
};

// Numbers are clamped; anything unusable falls back to base (the saved value), an empty prompt to the default.
function validate(raw: ConfigPatch = {}, base: Config = DEFAULTS): Config {
  const d = DEFAULTS;
  const b = base;
  const o = raw.organizer ?? {};
  const f = raw.flowTitles ?? {};
  const h = raw.responseHook ?? {};
  const s = raw.sessions ?? {};
  const t = raw.tarot ?? {};
  const w = raw.welcome ?? {};
  const n = raw.notesPanel ?? {};
  const l = raw.layout ?? {};
  const hi = raw.history ?? {};
  const rd = raw.reader ?? {};
  const pe = raw.pet ?? {};
  const gs = raw.getStarted ?? {};
  const ob = raw.onboarding ?? {};
  const cf = raw.claudeFolder ?? {};
  const lb = raw.library ?? {};
  const ls = raw.lessons ?? {};
  const bg = raw.background ?? {};
  const up = raw.updates ?? {};
  const cm = raw.calm ?? {};
  const tx = raw.text ?? {};
  const te = raw.testing ?? {};
  const at = raw.attention ?? {};
  const ad = raw.advanced ?? {};
  const cc = raw.conclude ?? {};
  const bd = raw.board ?? {};
  const tm = raw.terminal ?? {};
  return {
    organizer: {
      enabled: boolOr(o.enabled, b.organizer.enabled),
      intervalMinutes: intIn(o.intervalMinutes, INTERVAL_MINUTES.min, INTERVAL_MINUTES.max, b.organizer.intervalMinutes),
      perPass: intIn(o.perPass, PER_PASS.min, PER_PASS.max, b.organizer.perPass),
      model: typeof o.model === 'string' && MODELS.includes(o.model) ? o.model : b.organizer.model,
      prompt: promptOr(o.prompt, b.organizer.prompt, d.organizer.prompt),
    },
    flowTitles: { prompt: promptOr(f.prompt, b.flowTitles.prompt, d.flowTitles.prompt) },
    responseHook: {
      command: typeof h.command === 'string' ? h.command.trim() : b.responseHook.command,
      notify: boolOr(h.notify, b.responseHook.notify),
    },
    sessions: { maxOpen: intIn(s.maxOpen, MAX_OPEN.min, MAX_OPEN.max, b.sessions.maxOpen) },
    tarot: { birthdate: birthdateOr(t.birthdate, b.tarot.birthdate) },
    welcome: { seen: boolOr(w.seen, b.welcome.seen) },
    notesPanel: {
      open: NOTES_OPEN.find((v) => v === n.open) ?? b.notesPanel.open,
      width: intIn(n.width, NOTES_WIDTH.min, NOTES_WIDTH.max, b.notesPanel.width),
    },
    layout: { splits: splitsOr(l.splits, b.layout.splits), terminalMinimised: boolOr(l.terminalMinimised, b.layout.terminalMinimised), autoCollapse: boolOr(l.autoCollapse, b.layout.autoCollapse) },
    history: { listCollapsed: boolOr(hi.listCollapsed, b.history.listCollapsed), favorites: favoritesOr(hi.favorites, b.history.favorites) },
    reader: {
      bannersCollapsed: boolOr(rd.bannersCollapsed, b.reader.bannersCollapsed),
      headersMinimised: boolOr(rd.headersMinimised, b.reader.headersMinimised),
      justAnswer: boolOr(rd.justAnswer, b.reader.justAnswer),
    },
    pet: { size: isPetSize(pe.size) ? pe.size : b.pet.size },
    getStarted: { done: Array.isArray(gs.done) ? cleanDone(gs.done) : b.getStarted.done },
    onboarding: { step: isGuideStage(ob.step) ? ob.step : b.onboarding.step },
    claudeFolder: { choice: isFolderChoice(cf.choice) ? cf.choice : b.claudeFolder.choice },
    library: { autoBuild: boolOr(lb.autoBuild, b.library.autoBuild) },
    lessons: { learn: boolOr(ls.learn, b.lessons.learn) },
    background: { model: BACKGROUND_MODELS.find((m) => m === bg.model) ?? b.background.model },
    updates: {
      lastNotifiedVersion: versionOr(up.lastNotifiedVersion, b.updates.lastNotifiedVersion),
      lastSeenVersion: versionOr(up.lastSeenVersion, b.updates.lastSeenVersion),
      autoCheck: boolOr(up.autoCheck, b.updates.autoCheck),
    },
    calm: {
      stillMotion: boolOr(cm.stillMotion, b.calm.stillMotion),
      easyReading: boolOr(cm.easyReading, b.calm.easyReading),
      readerFirst: boolOr(cm.readerFirst, b.calm.readerFirst),
    },
    text: {
      terminalFontSize: sizeOr(tx.terminalFontSize, TERMINAL_FONT, b.text.terminalFontSize),
      readerPercent: sizeOr(tx.readerPercent, READER_PERCENT, b.text.readerPercent),
    },
    testing: { notify: boolOr(te.notify, b.testing.notify) },
    attention: { renudgeMinutes: intIn(at.renudgeMinutes, RENUDGE_MINUTES.min, RENUDGE_MINUTES.max, b.attention.renudgeMinutes) },
    advanced: { on: boolOr(ad.on, b.advanced.on) },
    conclude: { warned: boolOr(cc.warned, b.conclude.warned) },
    board: { lastLooked: intIn(bd.lastLooked, 0, Number.MAX_SAFE_INTEGER, b.board.lastLooked), byStage: boolOr(bd.byStage, b.board.byStage), startScreen: boolOr(bd.startScreen, b.board.startScreen) },
    terminal: {
      fontFamily: cleanFontFamily(tm.fontFamily, b.terminal.fontFamily),
      lineHeight: cleanNumber(tm.lineHeight, LINE_HEIGHT, b.terminal.lineHeight),
      letterSpacing: cleanNumber(tm.letterSpacing, LETTER_SPACING, b.terminal.letterSpacing),
      copyOnSelect: boolOr(tm.copyOnSelect, b.terminal.copyOnSelect),
    },
  };
}

// The CLI alias a background run passes to --model.
export const backgroundModel = (config: Config): string => (config.background.model === 'organizer' ? config.organizer.model : config.background.model);

// Values a saved file doesn't record yet: people who used Petal before keep the organizer on and skip the pet guide.
// The folder question and Get started are new to everyone, so they start unasked and open.
function migratedBase(): Config {
  const base = defaults();
  const organized = fs.existsSync(userDataFile('organizer.json'));
  base.organizer.enabled = organized;
  base.welcome.seen = organized || ['config.json', 'settings.json'].some((name) => fs.existsSync(userDataFile(name))) || hasSetAsideConfig();
  // Haiku is for new installs; someone who used Petal before keeps background runs on the organizer's model until she picks.
  if (base.welcome.seen) base.background.model = 'organizer';
  if (base.welcome.seen) base.onboarding.step = 'existing'; // the pet guide is for new installs only
  base.advanced.on = base.welcome.seen; // returning users keep every tool they had; new installs start simple
  return base;
}

// A config moved aside as unreadable still means a returning user.
function hasSetAsideConfig(): boolean {
  try {
    return fs.readdirSync(app.getPath('userData')).some((name) => name.startsWith('config.broken-'));
  } catch {
    return false;
  }
}

function readSaved(): ConfigPatch {
  const data = readJsonOrSetAside(configFile());
  return data && typeof data === 'object' && !Array.isArray(data) ? (data as ConfigPatch) : {};
}

// Timers read the config every second or so; re-parse only when the file (or the organizer's marker) changed.
let cached: { key: string; config: Config } | null = null;

function fileKey(): string | null {
  try {
    const stat = fs.statSync(configFile());
    return `${stat.mtimeMs}:${stat.size}:${fs.existsSync(userDataFile('organizer.json'))}`;
  } catch {
    return null; // no config yet: build it fresh each time, as before
  }
}

export function load(): Config {
  const key = fileKey();
  if (key && cached?.key === key) return structuredClone(cached.config);
  const config = validate(readSaved(), migratedBase());
  cached = key ? { key, config: structuredClone(config) } : null;
  return config;
}

function write(config: Config): Config {
  cached = null;
  writeJsonAtomic(configFile(), config, 2);
  for (const listener of listeners) listener(config);
  return config;
}

const SECTIONS = Object.keys(DEFAULTS) as Section[];

// patch: { organizer: { intervalMinutes: 5 } } merges into that section only.
export function save(patch: ConfigPatch = {}): Config {
  const current = load();
  const merged: ConfigPatch = {};
  for (const section of SECTIONS) merged[section] = { ...current[section], ...(patch[section] ?? {}) };
  return write(validate(merged, current));
}

const isSection = (name: string): name is Section => Object.hasOwn(DEFAULTS, name);

// keyPath: 'organizer.prompt' resets one value, 'organizer' a whole section.
export function reset(keyPath: string): Config {
  const [section = '', key] = String(keyPath).split('.');
  if (!isSection(section) || (key && !(key in DEFAULTS[section]))) throw new Error(`Unknown setting: ${keyPath}`);
  const fresh: Record<string, unknown> = { ...defaults()[section] };
  return save({ [section]: key ? { [key]: fresh[key] } : fresh });
}

// Called with the new config after every save.
export function onChange(listener: (config: Config) => void): () => boolean {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

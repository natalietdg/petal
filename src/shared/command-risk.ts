// Petal's own plain tags for a Bash command on the permission card: deletes, overwrites, reaches outside the folder.
// Pure and deliberately over-eager. A missing tag never means the command is safe, only that these checks didn't fire.

export type CommandRiskKind = 'deletes' | 'overwrites' | 'outside';

export interface CommandRisk {
  kind: CommandRiskKind;
  label: string;
  why: string; // one line for the tooltip: what in the command set it off
}

const DELETERS = new Set(['rm', 'rmdir', 'unlink', 'shred', 'srm', 'trash']);
const IN_PLACE_EDITORS = new Set(['sed', 'perl']); // only with -i
const ALWAYS_OVERWRITE = new Set(['truncate']);
const MOVERS = new Set(['mv', 'cp', 'ditto', 'install']);
const NO_CLOBBER = /^-(n|-no-clobber)$|^-[a-zA-Z]*n[a-zA-Z]*$/;
const WRAPPERS = new Set(['sudo', 'command', 'builtin', 'exec', 'nohup', 'time', 'env', 'xargs', 'nice', 'doas']);
const SAFE_TARGETS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty']);
const SEPARATORS = new Set([';', '&&', '||', '|', '&', '\n', '(', ')']);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;

// Words and operators, with quotes removed. Good enough to read a command, never to run one.
export function shellWords(command: string): string[] {
  const words: string[] = [];
  let word = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  const flush = () => { if (started) words.push(word); word = ''; started = false; };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i] ?? '';
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < command.length) word += command[(i += 1)];
      else word += c;
      continue;
    }
    if (c === '"' || c === "'") { quote = c; started = true; continue; }
    if (c === '\\' && i + 1 < command.length) { word += command[(i += 1)]; started = true; continue; }
    if (c === ' ' || c === '\t') { flush(); continue; }
    const two = command.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '&>') { flush(); words.push(two); i += 1; continue; }
    if (c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '<' || c === '`') { flush(); words.push(c === '`' ? ';' : c); continue; }
    if (c === '>') {
      if (/^\d$/.test(word) && started) { word = ''; started = false; } // 2> is still a write; the fd number is dropped
      flush();
      const next = command.slice(i, i + 2);
      if (next === '>>' || next === '>&' || next === '>|') { words.push(next); i += 1; } else words.push('>');
      continue;
    }
    word += c;
    started = true;
  }
  flush();
  return words;
}

// Folds "a/./b/../c" to "a/c"; leading ".." are kept, so an escape stays visible.
function normalize(path: string): string {
  const absolute = path.startsWith('/');
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else parts.push(part);
  }
  return (absolute ? '/' : '') + parts.join('/');
}

// True when this word names a place outside the session folder: an absolute path elsewhere, ~, $HOME, or ../ climbing out.
export function isOutside(word: string, cwd: string | null): boolean {
  const value = word.includes('=') && word.startsWith('-') ? word.slice(word.indexOf('=') + 1) : word;
  if (!value || SAFE_TARGETS.has(value)) return false;
  if (/^(~|\$HOME\b|\$\{HOME\})/.test(value)) return !cwd || !inside(expandHome(value, cwd), cwd);
  if (value.startsWith('/')) return !cwd || !inside(normalize(value), normalize(cwd));
  if (value === '..' || value.startsWith('../') || value.includes('/../')) return normalize(value).startsWith('..');
  return false;
}

// Only when the folder itself sits under the home folder can ~ be judged; otherwise it counts as outside.
function expandHome(value: string, cwd: string): string {
  const home = /^\/(Users|home)\/[^/]+/.exec(cwd)?.[0];
  return home ? normalize(value.replace(/^(~|\$HOME|\$\{HOME\})/, home)) : '/~outside';
}

const inside = (target: string, folder: string): boolean => {
  const base = normalize(folder);
  return target === base || target.startsWith(base === '/' ? '/' : `${base}/`);
};

const basename = (word: string): string => word.slice(word.lastIndexOf('/') + 1);

// One simple command's name and arguments, past VAR=1 prefixes and wrappers like sudo and xargs.
function commandOf(words: string[]): { name: string; args: string[] } | null {
  let at = 0;
  while (at < words.length) {
    const word = words[at] ?? '';
    const name = basename(word);
    if (ASSIGNMENT.test(word)) at += 1;
    else if (WRAPPERS.has(name)) {
      at += 1;
      while (at < words.length && (words[at] ?? '').startsWith('-')) at += 1; // the wrapper's own flags
    } else return { name, args: words.slice(at + 1) };
  }
  return null;
}

function segments(words: string[]): string[][] {
  const out: string[][] = [[]];
  for (const word of words) {
    if (SEPARATORS.has(word)) out.push([]);
    else out.at(-1)?.push(word);
  }
  return out.filter((s) => s.length);
}

const TAGS: Record<CommandRiskKind, string> = { deletes: 'Deletes files', overwrites: 'Overwrites files', outside: 'Outside this folder' };

// The tags for a permission card, or none when it isn't a shell command. Cut-off titles ("Permission") are read too.
export function permissionRisks(title: string, details: readonly string[], cwd: string | null): CommandRisk[] {
  if (!/bash|command|^permission$/i.test(title.trim())) return [];
  // A long command wraps across rows, and which row it starts on isn't marked: try each start.
  const readings = [details.join('\n'), ...details.map((_, i) => details.slice(i).join(''))];
  const byKind = new Map<CommandRiskKind, CommandRisk>();
  for (const reading of readings) {
    for (const risk of commandRisks(reading, cwd)) {
      const had = byKind.get(risk.kind);
      if (!had || (had.why.includes(MAYBE) && !risk.why.includes(MAYBE))) byKind.set(risk.kind, risk);
    }
  }
  return ORDER.flatMap((kind) => byKind.get(kind) ?? []);
}

const ORDER: readonly CommandRiskKind[] = ['deletes', 'overwrites', 'outside'];

// Each kind once, in a fixed order, with the first reason found.
export function commandRisks(command: string, cwd: string | null): CommandRisk[] {
  const found = new Map<CommandRiskKind, string>();
  const flag = (kind: CommandRiskKind, why: string) => {
    const had = found.get(kind);
    if (had === undefined || (had.includes(MAYBE) && !why.includes(MAYBE))) found.set(kind, why); // a sure reason beats a maybe
  };
  for (const words of segments(shellWords(command))) readSegment(words, cwd, flag);
  // Nested or quoted commands (bash -c "rm x", $(rm x)): any rm-like word at all counts.
  for (const word of shellWords(command.replace(/[$`()"']/g, ' '))) {
    if (DELETERS.has(basename(word))) flag('deletes', `The command runs ${basename(word)}.`);
  }
  return (['deletes', 'overwrites', 'outside'] as const).filter((k) => found.has(k)).map((kind) => ({ kind, label: labelFor(kind, found.get(kind) ?? ''), why: found.get(kind) ?? '' }));
}

const MAYBE = 'may replace';
const labelFor = (kind: CommandRiskKind, why: string): string => (kind === 'overwrites' && why.includes(MAYBE) ? 'May overwrite files' : TAGS[kind]);

function readSegment(words: string[], cwd: string | null, flag: (kind: CommandRiskKind, why: string) => void): void {
  const plain: string[] = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i] ?? '';
    if (word === '>&' && /^(\d+|-)$/.test(words[i + 1] ?? '')) {
      i += 1; // 2>&1: one stream into another, no file
    } else if (word === '>' || word === '&>' || word === '>|' || word === '>&') {
      const target = words[i + 1] ?? '';
      i += 1;
      if (target.startsWith('&') || SAFE_TARGETS.has(target)) continue; // 2>&1, > /dev/null
      flag('overwrites', `It writes over ${target || 'a file'} with >.`);
      if (isOutside(target, cwd)) flag('outside', `It writes to ${target}.`);
    } else if (word === '>>' || word === '<') {
      const target = words[i + 1] ?? '';
      i += 1;
      if (isOutside(target, cwd)) flag('outside', `It ${word === '<' ? 'reads' : 'writes to'} ${target}.`);
    } else plain.push(word);
  }
  const command = commandOf(plain);
  if (!command) return;
  const { name, args } = command;
  for (const arg of args) if (isOutside(arg, cwd)) { flag('outside', `It names ${arg}.`); break; }
  if (DELETERS.has(name)) flag('deletes', `The command runs ${name}.`);
  if (name === 'git' && ['clean', 'rm'].includes(args.find((a) => !a.startsWith('-')) ?? '')) flag('deletes', `git ${args.find((a) => !a.startsWith('-'))} removes files.`);
  if (name === 'git' && discardsChanges(args)) flag('overwrites', 'It throws away changes not yet committed.');
  if (name === 'find' && (args.includes('-delete') || args.some((a, i) => (a === '-exec' || a === '-execdir') && DELETERS.has(basename(args[i + 1] ?? ''))))) flag('deletes', 'find deletes what it matches.');
  if (name === 'rsync' && args.some((a) => a.startsWith('--delete'))) flag('deletes', 'rsync --delete removes files.');
  if (IN_PLACE_EDITORS.has(name) && args.some((a) => /^-[a-zA-Z]*i/.test(a) || a.startsWith('--in-place'))) flag('overwrites', `${name} -i rewrites files in place.`);
  if (ALWAYS_OVERWRITE.has(name)) flag('overwrites', `${name} rewrites files.`);
  if (name === 'tee' && !args.some((a) => a === '-a' || a === '--append')) flag('overwrites', 'tee writes over its files.');
  if (name === 'dd' && args.some((a) => a.startsWith('of='))) {
    flag('overwrites', 'dd writes over its output file.');
    const out = args.find((a) => a.startsWith('of='))?.slice(3) ?? '';
    if (isOutside(out, cwd)) flag('outside', `It writes to ${out}.`);
  }
  if (MOVERS.has(name) && !args.some((a) => NO_CLOBBER.test(a))) flag('overwrites', `${name} ${MAYBE} a file already at the destination.`);
}

function discardsChanges(args: string[]): boolean {
  const sub = args.find((a) => !a.startsWith('-')) ?? '';
  if (sub === 'reset') return args.includes('--hard');
  if (sub === 'checkout') return args.includes('--') || args.includes('.') || args.includes('-f') || args.includes('--force');
  return sub === 'restore' || (sub === 'stash' && args.includes('drop'));
}

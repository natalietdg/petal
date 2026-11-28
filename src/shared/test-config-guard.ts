// Runner config and suite stage commands that let a red run look green. Shared by every session, so a change here is
// surfaced as a Keep or Restore question and never blocked. Pure.

// Runner config the lock watches: vitest/jest/playwright/cypress config, setupTests, and package.json's test scripts.
const RUNNER_CONFIG = /(^|\/)((?:vitest|jest|playwright|cypress)\.(?:config|setup|workspace)\.[a-z0-9.]+|setupTests\.[a-z]+|package\.json)$/;
export const isRunnerConfig = (rel: string): boolean => RUNNER_CONFIG.test(rel);

const RETRIES = /\b(?:retries|retry|retryTimes)\b["']?\s*[:=(]\s*\{?\s*(?:runMode\s*:\s*)?(\d+)|--(?:retries|retry|reruns)[= ](\d+)/g;
const PASS_EMPTY = /passWithNoTests\b(?!["']?\s*[:=]\s*false)/g;
const FORBID_ONLY_OFF = /forbidOnly["']?\s*:\s*false\b/g;
const IGNORE_KEY = /\b(?:testIgnore|exclude|testPathIgnorePatterns|excludeSpecPattern|modulePathIgnorePatterns)\b/g;
const REPORTER_LINE = /\breporters?\b/;
const TEST_SCRIPT = /test|e2e|spec/;
const RUNNER_WORD = /\b(?:vitest|jest|playwright|cypress|mocha|pytest)\b/;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;
const maxRetries = (text: string): number => Math.max(0, ...[...text.matchAll(RETRIES)].map((m) => Number(m[1] ?? m[2] ?? 0)));

// Inside a `coverage: { ... }` block: its exclude lists coverage, not tests.
function inCoverage(text: string, at: number): boolean {
  let depth = 0;
  for (let i = at - 1; i >= 0; i -= 1) {
    if (text[i] === '}') depth += 1;
    else if (text[i] === '{' && depth-- === 0) return /coverage["']?\s*:\s*$/.test(text.slice(Math.max(0, i - 40), i));
  }
  return false;
}

// How many patterns the ignore/exclude keys hold: the strings in a [...] after the key, else one.
function ignoredCount(text: string): number {
  let total = 0;
  for (const m of text.matchAll(IGNORE_KEY)) {
    const at = m.index ?? 0;
    if (inCoverage(text, at)) continue;
    const rest = text.slice(at + m[0].length);
    const open = /^["']?\s*[:=]\s*\[/.exec(rest);
    if (!open) { total += 1; continue; }
    let depth = 0;
    let end = rest.length;
    for (let i = open[0].length - 1; i < rest.length; i += 1) {
      if (rest[i] === '[') depth += 1;
      else if (rest[i] === ']' && --depth === 0) { end = i; break; }
    }
    total += count(rest.slice(0, end), /(["'`])[^"'`]+\1/g) + count(rest.slice(0, end), /\.\.\./g);
  }
  return total;
}

const reporterLines = (text: string): string => text.split('\n').map((l) => l.trim()).filter((l) => REPORTER_LINE.test(l)).join('\n');

// package.json's test scripts as "name: command" lines; empty when it doesn't parse.
export function testScripts(text: string): string {
  try {
    const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
    return Object.entries(scripts).filter(([name, cmd]) => typeof cmd === 'string' && (TEST_SCRIPT.test(name) || RUNNER_WORD.test(cmd))).map(([name, cmd]) => `${name}: ${String(cmd)}`).join('\n');
  } catch {
    return '';
  }
}

// ---- Stage commands: one that can't fail, or runs fewer tests than before.
const CANT_FAIL = /\|\|\s*(?:true|:|exit\s+0)\b|;\s*(?:true|exit\s+0)\s*(?:;|$)|--passWithNoTests\b|\bset\s+\+e\b/g;
const FILTER_FLAG = /(?:^|\s)(?:-t|-g|-k|-m|--testNamePattern|--grep|--shard|--project|--spec|--testPathPattern|--selectProjects|--onlyChanged|--changed)(?=[\s=]|$)/g;
const pathArgs = (command: string): Set<string> => new Set(command.split(/\s+/).filter((w) => w && !w.startsWith('-') && !/=/.test(w) && (/[/*]/.test(w) || /^\.[\w-]/.test(w) || /\.(test|spec)\./.test(w))));

export function loosensStage(before: string, after: string): string | null {
  if (count(after, CANT_FAIL) > count(before, CANT_FAIL)) return 'can’t fail now';
  if (count(after, FILTER_FLAG) > count(before, FILTER_FLAG)) return 'runs fewer tests';
  const [was, now] = [pathArgs(before), pathArgs(after)];
  if (now.size && (!was.size || [...was].some((p) => !now.has(p)))) return 'runs fewer tests';
  return null;
}

// Why this config change could let a red run pass, or null. package.json: only its test scripts count.
export function loosensConfig(before: string, after: string, rel: string): string | null {
  const pkg = /(^|\/)package\.json$/.test(rel);
  const [b, a] = pkg ? [testScripts(before), testScripts(after)] : [before, after];
  if (maxRetries(a) > maxRetries(b)) return 'added retries';
  if (count(a, PASS_EMPTY) > count(b, PASS_EMPTY)) return 'passes with no tests';
  if (count(a, FORBID_ONLY_OFF) > count(b, FORBID_ONLY_OFF)) return 'allows .only';
  if (ignoredCount(a) > ignoredCount(b)) return 'ignores more tests';
  if (reporterLines(a) !== reporterLines(b)) return 'changed the reporter';
  if (pkg && count(a, CANT_FAIL) > count(b, CANT_FAIL)) return 'a test script can’t fail now';
  return null;
}

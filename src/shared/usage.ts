// Claude Code's usage-limit message and Petal's token meter: the shapes both sides share, and the words shown for them.
// Tokens only. Anthropic does not write plan caps to disk, so nothing here is a percentage of a plan.
import { addUsage, NO_TOKENS, tokenText, type TokenUsage } from './token-usage';

export type LimitKind = 'five_hour' | 'weekly' | 'session' | 'model' | 'other';

export interface UsageLimit {
  kind: LimitKind;
  resetsAt: number | null; // epoch ms; null when the message gave no time
  text: string; // Claude Code's own line, e.g. "You've hit your 5-hour limit · resets 3pm (Europe/London)"
  at: string | null; // when Claude Code wrote it
}

// One assistant message's tokens, kept only while it is inside the week.
export interface UsagePoint { at: number; usage: TokenUsage; feature?: string } // feature: Petal's own calls only

export interface UsageSpender { label: string; tokens: number; background: boolean }

export interface FeatureTokens { feature: string; tokens: number }

export interface UsageMeter {
  fiveHour: TokenUsage; // rolling: the last 5 hours
  week: TokenUsage; // rolling: the last 7 days
  top: UsageSpender | null; // most new tokens in the last 5 hours (the week when the 5 hours are empty)
  limit: UsageLimit | null; // the newest limit message whose reset is still ahead
  petalToday?: FeatureTokens[]; // Petal's own calls since her midnight, by feature, most first
}

export const OTHER_FEATURE = 'Other'; // background entries saved before calls were tagged

export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const KINDS: Record<string, LimitKind> = { five_hour: 'five_hour', seven_day: 'weekly', weekly: 'weekly', seven_day_opus: 'weekly', seven_day_sonnet: 'weekly' };

interface LimitEntry {
  type?: unknown;
  isApiErrorMessage?: unknown;
  error?: unknown;
  apiError?: unknown;
  timestamp?: unknown;
  quotaLimits?: { resetsAt?: unknown; rateLimitType?: unknown };
  apiErrorParams?: { rate_limit_info?: { resetsAt?: unknown; rateLimitType?: unknown } };
  message?: { content?: unknown };
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((item) => (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string' ? (item as { text: string }).text : '')).join('').trim();
}

const seconds = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value * 1000 : null);

// Older Claude Code wrote "Claude AI usage limit reached|<epoch seconds>".
const LEGACY = /usage limit reached\|(\d{9,})/i;

function kindOf(type: unknown, text: string): LimitKind {
  if (typeof type === 'string' && KINDS[type]) return KINDS[type];
  if (/weekly limit/i.test(text)) return 'weekly';
  if (/\d-hour limit/i.test(text)) return 'five_hour';
  if (/session limit/i.test(text)) return 'session';
  if (/\/model to switch/i.test(text)) return 'model';
  return 'other';
}

// A transcript line that is Claude Code's "You've hit your … limit" stop, or null for anything else.
export function limitOf(entry: unknown): UsageLimit | null {
  const e = entry as LimitEntry | null;
  if (!e || e.type !== 'assistant' || e.isApiErrorMessage !== true) return null;
  const text = textOf(e.message?.content);
  const legacy = LEGACY.exec(text);
  if (e.error !== 'rate_limit' && e.apiError !== 'usage_limit_reached' && !legacy) return null;
  const info = e.quotaLimits ?? e.apiErrorParams?.rate_limit_info;
  const resetsAt = seconds(info?.resetsAt) ?? (legacy ? seconds(Number(legacy[1])) : null);
  return { kind: kindOf(info?.rateLimitType, text), resetsAt, text: legacy ? 'Usage limit reached' : text, at: typeof e.timestamp === 'string' ? e.timestamp : null };
}

// "3pm", "3:30pm".
export function clockText(when: Date): string {
  const h = when.getHours();
  const m = when.getMinutes();
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString();

// "at 3pm", "tomorrow at 9am", "Oct 12 at 9pm", all in her local time.
export function resetText(resetsAt: number, now = new Date()): string {
  const when = new Date(resetsAt);
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const day = sameDay(when, now) ? '' : sameDay(when, tomorrow) ? 'tomorrow ' : `${MONTHS[when.getMonth()]} ${when.getDate()} `;
  return `${day}at ${clockText(when)}`;
}

// A limit with a reset time counts until then; one without stays shown for 5 hours after it was written.
export function limitStillOn(limit: UsageLimit, now = Date.now()): boolean {
  if (limit.resetsAt !== null) return limit.resetsAt > now;
  const at = limit.at ? Date.parse(limit.at) : NaN;
  return Number.isFinite(at) && now - at < FIVE_HOURS_MS;
}

// The banner's first line: "Usage limit reached. Resets at 3pm."
export function limitHeadline(limit: UsageLimit, now = new Date()): string {
  const what = limit.kind === 'weekly' ? 'Weekly usage limit reached.' : limit.kind === 'model' ? 'This model’s usage limit is reached.' : 'Usage limit reached.';
  if (limit.resetsAt !== null) return `${what} Resets ${resetText(limit.resetsAt, now)}.`;
  return limit.kind === 'model' ? `${what} Type /model in the terminal to switch models.` : `${what} Claude Code gave no reset time.`;
}

// "Finished 7 replies before it stopped, the last at 2:41pm."
export function finishedText(replies: number, lastAt: string | null | undefined): string {
  if (replies === 0) return 'Nothing was finished in this session before it stopped.';
  const at = lastAt ? Date.parse(lastAt) : NaN;
  const when = Number.isFinite(at) ? `, the last at ${clockText(new Date(at))}` : '';
  return `Finished ${replies} ${replies === 1 ? 'reply' : 'replies'} before it stopped${when}.`;
}

// Sums the points inside the window ending now.
export function windowUsage(points: readonly UsagePoint[], windowMs: number, now = Date.now()): TokenUsage {
  return points.filter((p) => p.at > now - windowMs && p.at <= now).reduce((sum, p) => addUsage(sum, p.usage), NO_TOKENS);
}

export const freshTokens = (u: TokenUsage): number => u.input + u.cacheWrite + u.output; // what was added, the part that costs
const freshText = (u: TokenUsage): string => `${tokenText(freshTokens(u))} new`;

// Nothing new in the week (so nothing in the 5 hours either): the Board leaves the line out.
export const meterIsEmpty = (meter: UsageMeter): boolean => freshTokens(meter.fiveHour) === 0 && freshTokens(meter.week) === 0;

// The Board's line: "Last 5 hours: 1.2M new tokens · last 7 days: 9.8M new · most: Fix board (petal), 640k".
export function meterLine(meter: UsageMeter): string {
  const parts = [`Last 5 hours: ${freshText(meter.fiveHour)} tokens`, `last 7 days: ${freshText(meter.week)}`];
  if (meter.top && meter.top.tokens > 0) parts.push(`most: ${meter.top.label}, ${tokenText(meter.top.tokens)}`);
  return parts.join(' · ');
}

// The hover detail: cache reads named apart, the reset when one is known, and why there is no percentage.
export function meterDetail(meter: UsageMeter, now = new Date()): string {
  const lines = [
    `Last 5 hours: ${tokenText(freshTokens(meter.fiveHour))} new tokens, ${tokenText(meter.fiveHour.cacheRead)} cached reads.`,
    `Last 7 days: ${tokenText(freshTokens(meter.week))} new tokens, ${tokenText(meter.week.cacheRead)} cached reads.`,
    'Counted from every Claude Code session on this Mac and Petal’s own background calls.',
    meter.limit ? limitHeadline(meter.limit, now) : 'Claude Code does not save your plan’s limits, so this is a count, not a share of your plan.',
  ];
  const today = petalTodayText(meter.petalToday ?? []);
  return [...lines, ...(today ? [today] : [])].join('\n');
}

const midnightOf = (now: number): number => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

// Petal's own calls since her midnight, new tokens per feature, most first; features at zero are left out.
export function petalTodayByFeature(points: readonly UsagePoint[], now = Date.now()): FeatureTokens[] {
  const since = midnightOf(now);
  const byFeature = new Map<string, number>();
  for (const p of points) {
    if (p.at < since || p.at > now) continue;
    const feature = p.feature || OTHER_FEATURE;
    byFeature.set(feature, (byFeature.get(feature) ?? 0) + freshTokens(p.usage));
  }
  return [...byFeature].map(([feature, tokens]) => ({ feature, tokens })).filter((f) => f.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens || a.feature.localeCompare(b.feature));
}

// "Petal today · Library 410k · Session names 12k"; empty when Petal used nothing today.
export const petalTodayText = (list: readonly FeatureTokens[]): string =>
  (list.length ? ['Petal today', ...list.map((f) => `${f.feature} ${tokenText(f.tokens)}`)].join(' · ') : '');


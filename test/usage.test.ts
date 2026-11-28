// Usage-limit detection, the banner's words, and the token meter, from invented transcript lines in Claude Code's shape.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allowClaudeFolder, removeTempDirs, tempDir, writeJsonl } from './helpers';
import { finishedText, limitHeadline, limitOf, limitStillOn, meterDetail, meterLine, petalTodayByFeature, petalTodayText, resetText, windowUsage, FIVE_HOURS_MS, type UsageLimit } from '../src/shared/usage';

const local = (y: number, mo: number, d: number, h: number, mi = 0) => new Date(y, mo - 1, d, h, mi);

// The shape Claude Code 2.1 writes when a plan limit stops a turn; text and ids invented.
function limitLine(resetsAt: Date, { type = 'five_hour', text = 'You’ve hit your 5-hour limit · resets 3pm (Test/Zone)', at = '2026-11-17T10:00:00.000Z' } = {}) {
  return {
    type: 'assistant', isSidechain: false, isApiErrorMessage: true, error: 'rate_limit', apiError: 'usage_limit_reached', timestamp: at,
    quotaLimits: { status: 'rejected', resetsAt: Math.floor(resetsAt.getTime() / 1000), rateLimitType: type },
    message: { id: 'msg_limit_1', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text }], usage: { input_tokens: 0, output_tokens: 0 } },
  };
}

const reply = (id: string, at: string, usage: Record<string, number>, extra: Record<string, unknown> = {}) =>
  ({ type: 'assistant', timestamp: at, cwd: '/tmp/demo-repo', ...extra, message: { id, model: 'claude-test', content: [{ type: 'text', text: 'Done.' }], usage } });

describe('limitOf', () => {
  it('reads the reset time and kind from the structured fields', () => {
    const reset = local(2026, 11, 17, 15);
    const limit = limitOf(limitLine(reset));
    expect(limit).toMatchObject({ kind: 'five_hour', resetsAt: reset.getTime() });
    expect(limit?.text).toContain('5-hour limit');
  });

  it('maps a weekly limit and falls back to the older "usage limit reached|epoch" text', () => {
    expect(limitOf(limitLine(local(2026, 11, 20, 21), { type: 'seven_day', text: 'You’ve hit your weekly limit · resets Nov 20 at 9pm' }))?.kind).toBe('weekly');
    const legacy = { type: 'assistant', isApiErrorMessage: true, message: { content: [{ type: 'text', text: 'Claude AI usage limit reached|1800000000' }] } };
    expect(limitOf(legacy)).toMatchObject({ resetsAt: 1_800_000_000_000, text: 'Usage limit reached' });
  });

  it('ignores other API errors and ordinary replies', () => {
    const sleep = { type: 'assistant', isApiErrorMessage: true, error: 'server_error', message: { content: [{ type: 'text', text: 'API Error: the response stopped arriving.' }] } };
    expect(limitOf(sleep)).toBeNull();
    expect(limitOf(reply('m1', '2026-11-17T09:00:00Z', { input_tokens: 5 }))).toBeNull();
    expect(limitOf({ type: 'user', isApiErrorMessage: true, error: 'rate_limit' })).toBeNull();
  });
});

describe('banner words', () => {
  const now = local(2026, 11, 17, 12);
  const limit = (resetsAt: Date | null, kind: UsageLimit['kind'] = 'five_hour'): UsageLimit => ({ kind, resetsAt: resetsAt?.getTime() ?? null, text: 'x', at: now.toISOString() });

  it('says when it resets, in local time', () => {
    expect(limitHeadline(limit(local(2026, 11, 17, 15)), now)).toBe('Usage limit reached. Resets at 3pm.');
    expect(resetText(local(2026, 11, 17, 15, 30).getTime(), now)).toBe('at 3:30pm');
    expect(resetText(local(2026, 11, 18, 9).getTime(), now)).toBe('tomorrow at 9am');
    expect(limitHeadline(limit(local(2026, 11, 20, 21), 'weekly'), now)).toBe('Weekly usage limit reached. Resets Nov 20 at 9pm.');
    expect(limitHeadline(limit(null), now)).toBe('Usage limit reached. Claude Code gave no reset time.');
  });

  it('counts what was finished', () => {
    expect(finishedText(0, null)).toBe('Nothing was finished in this session before it stopped.');
    expect(finishedText(7, local(2026, 11, 17, 14, 41).toISOString())).toBe('Finished 7 replies before it stopped, the last at 2:41pm.');
    expect(finishedText(1, undefined)).toBe('Finished 1 reply before it stopped.');
  });

  it('stays on until the reset, or 5 hours when there is none', () => {
    expect(limitStillOn(limit(local(2026, 11, 17, 15)), now.getTime())).toBe(true);
    expect(limitStillOn(limit(local(2026, 11, 17, 11)), now.getTime())).toBe(false);
    expect(limitStillOn(limit(null), now.getTime() + FIVE_HOURS_MS + 1)).toBe(false);
  });
});

describe('meter words', () => {
  it('sums inside the window and never claims a plan share', () => {
    const now = Date.UTC(2026, 10, 17, 12);
    const points = [{ at: now - 1000, usage: { input: 100, output: 50, cacheWrite: 0, cacheRead: 900 } }, { at: now - FIVE_HOURS_MS - 1, usage: { input: 999, output: 0, cacheWrite: 0, cacheRead: 0 } }];
    expect(windowUsage(points, FIVE_HOURS_MS, now)).toEqual({ input: 100, output: 50, cacheWrite: 0, cacheRead: 900 });
    const meter = { fiveHour: windowUsage(points, FIVE_HOURS_MS, now), week: { input: 1_099, output: 50, cacheWrite: 0, cacheRead: 900 }, top: { label: 'Fix board', tokens: 150, background: false }, limit: null };
    expect(meterLine(meter)).toBe('Last 5 hours: 150 new tokens · last 7 days: 1.1k new · most: Fix board, 150');
    expect(meterDetail(meter)).toContain('not a share of your plan');
    expect(meterDetail(meter)).not.toMatch(/%/);
  });
});

describe('usage-scan', () => {
  let home: string;
  beforeEach(() => {
    vi.resetModules();
    allowClaudeFolder();
    home = tempDir('petal-claude-home-');
    vi.stubEnv('CLAUDE_CONFIG_DIR', home);
    vi.stubEnv('PASTEL_SNAPSHOT', '');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    removeTempDirs();
  });

  it('counts each message once across main and subagent logs, inside the windows, and finds the open limit', async () => {
    const now = Date.UTC(2026, 10, 17, 12);
    const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
    const dir = path.join(home, 'projects', '-tmp-demo-repo');
    fs.mkdirSync(path.join(dir, 'sess-a', 'subagents'), { recursive: true });
    writeJsonl(path.join(dir, 'sess-a.jsonl'), [
      reply('m-old', iso(8 * 24 * 3600_000), { input_tokens: 1_000_000 }), // over a week: not counted
      reply('m-week', iso(2 * 24 * 3600_000), { input_tokens: 400 }),
      reply('m-now', iso(60_000), { input_tokens: 100, output_tokens: 20 }),
      reply('m-now', iso(60_000), { input_tokens: 100, output_tokens: 20 }), // same message, second block
      limitLine(new Date(now + 3 * 3600_000), { at: iso(30_000) }) as never,
    ]);
    writeJsonl(path.join(dir, 'sess-a', 'subagents', 'agent-1.jsonl'), [reply('s-1', iso(120_000), { input_tokens: 30, cache_read_input_tokens: 500 }, { isSidechain: true })]);
    writeJsonl(path.join(dir, 'sess-b.jsonl'), [reply('b-1', iso(90_000), { output_tokens: 10 })]);

    const scan = await import('../src/main/usage-scan');
    const meter = await scan.usageMeter(now);
    expect(meter.fiveHour).toEqual({ input: 130, output: 30, cacheWrite: 0, cacheRead: 500 });
    expect(meter.week.input).toBe(530);
    expect(meter.limit?.kind).toBe('five_hour');
    expect(meter.top?.tokens).toBe(150);
    expect((await import('../src/main/usage-limit-scan')).sessionLimit(path.join(dir, 'sess-a.jsonl'), now)?.resetsAt).toBe(now + 3 * 3600_000);
    expect((await import('../src/main/usage-limit-scan')).sessionLimit(path.join(dir, 'sess-b.jsonl'), now)).toBeNull();
  });

  it('clears the limit once a real reply follows it, and reads appended lines only', async () => {
    const now = Date.UTC(2026, 10, 17, 12);
    const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
    const dir = path.join(home, 'projects', '-tmp-demo-repo');
    fs.mkdirSync(dir, { recursive: true });
    const file = writeJsonl(path.join(dir, 'sess-c.jsonl'), [limitLine(new Date(now + 3600_000), { at: iso(120_000) }) as never]);
    const scan = await import('../src/main/usage-scan');
    expect((await scan.usageMeter(now)).limit).not.toBeNull();
    fs.appendFileSync(file, `${JSON.stringify(reply('c-2', iso(1000), { output_tokens: 7 }))}\n`);
    const later = await scan.usageMeter(now + 60_000); // past the memo
    expect(later.limit).toBeNull();
    expect(later.fiveHour.output).toBe(7);
    expect((await import('../src/main/usage-limit-scan')).sessionLimit(file, now)).toBeNull();
  });

  it('reads a log longer than one chunk backwards without losing or splitting lines', async () => {
    const now = Date.UTC(2026, 10, 17, 12);
    const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
    const dir = path.join(home, 'projects', '-tmp-big');
    fs.mkdirSync(dir, { recursive: true });
    const pad = 'é'.repeat(3000); // multibyte, so a chunk edge can land mid-character
    const lines = Array.from({ length: 900 }, (_, i) => reply(`m${i}`, iso((900 - i) * 1000), { input_tokens: 1 }, { note: pad }));
    const file = writeJsonl(path.join(dir, 'big.jsonl'), [limitLine(new Date(now + 3600_000), { at: iso(1_000_000) }) as never, ...lines]);
    expect(fs.statSync(file).size).toBeGreaterThan(3 * 1024 * 1024);
    const scan = await import('../src/main/usage-scan');
    const meter = await scan.usageMeter(now);
    expect(meter.fiveHour.input).toBe(900);
    expect(meter.limit).toBeNull(); // replies came after the old limit stop
  });

  it('ranks Petal’s background calls with the sessions', async () => {
    const { topSpender } = await import('../src/main/usage-scan');
    const now = 1_000_000_000;
    const groups = new Map([['s1', { points: [{ at: now - 10, usage: { input: 50, output: 0, cacheWrite: 0, cacheRead: 0 } }], cwd: null }]]);
    const background = [{ at: now - 5, usage: { input: 80, output: 0, cacheWrite: 0, cacheRead: 0 } }];
    expect(topSpender(groups, background, FIVE_HOURS_MS, now, () => 'S1')).toEqual({ label: 'Petal’s background work', tokens: 80, background: true });
    expect(topSpender(groups, [], FIVE_HOURS_MS, now, () => 'S1')).toEqual({ label: 'S1', tokens: 50, background: false });
  });
});

describe('usage-background', () => {
  afterEach(() => removeTempDirs());
  it('keeps a week of headless reply usage and ignores replies without it', async () => {
    const dir = tempDir();
    const { backgroundPoints, recordBackgroundUsage } = await import('../src/main/usage-background');
    const now = Date.UTC(2026, 10, 17, 12);
    recordBackgroundUsage(JSON.stringify({ result: 'ok', usage: { input_tokens: 12, output_tokens: 3 } }), 'Library', { dir, now: now - 8 * 24 * 3600_000 });
    recordBackgroundUsage(JSON.stringify({ result: 'ok', usage: { input_tokens: 40, output_tokens: 2 } }), 'Library', { dir, now });
    recordBackgroundUsage('not json', 'Library', { dir, now });
    expect(backgroundPoints(dir, now)).toEqual([{ at: now, usage: { input: 40, output: 2, cacheWrite: 0, cacheRead: 0 }, feature: 'Library' }]);
  });

  it('tags each call with its feature and reads untagged older entries as Other', async () => {
    const dir = tempDir();
    const now = Date.UTC(2026, 10, 17, 12);
    fs.writeFileSync(path.join(dir, 'background-usage.json'), JSON.stringify([{ at: now - 1000, usage: { input: 5, output: 1, cacheWrite: 0, cacheRead: 0 } }]));
    const { backgroundPoints, recordBackgroundUsage } = await import('../src/main/usage-background');
    recordBackgroundUsage(JSON.stringify({ result: 'ok', usage: { input_tokens: 7, output_tokens: 1 } }), 'Persona re-check', { dir, now });
    expect(backgroundPoints(dir, now).map((p) => p.feature)).toEqual(['Other', 'Persona re-check']);
  });
});

describe('Petal today by feature', () => {
  const u = (input: number, output = 0) => ({ input, output, cacheWrite: 0, cacheRead: 0 });
  it('sums today since her midnight per feature, most first, and leaves out zeros and yesterday', () => {
    const now = local(2026, 11, 17, 15).getTime();
    const points = [
      { at: local(2026, 11, 17, 9).getTime(), usage: u(400_000, 10_000), feature: 'Library' },
      { at: local(2026, 11, 17, 10).getTime(), usage: u(12_000), feature: 'Session names' },
      { at: local(2026, 11, 17, 11).getTime(), usage: { input: 0, output: 0, cacheWrite: 0, cacheRead: 900 }, feature: 'Code review' },
      { at: local(2026, 11, 16, 23, 59).getTime(), usage: u(99_000), feature: 'Flow titles' },
      { at: local(2026, 11, 17, 12).getTime(), usage: u(300) },
    ];
    const list = petalTodayByFeature(points, now);
    expect(list).toEqual([{ feature: 'Library', tokens: 410_000 }, { feature: 'Session names', tokens: 12_000 }, { feature: 'Other', tokens: 300 }]);
    expect(petalTodayText(list)).toBe('Petal today · Library 410k · Session names 12k · Other 300');
  });

  it('says nothing when Petal used nothing today, and the hover adds the line only when there is one', () => {
    expect(petalTodayText([])).toBe('');
    const meter = { fiveHour: u(10), week: u(10), top: null, limit: null };
    expect(meterDetail(meter)).not.toMatch(/Petal today/);
    expect(meterDetail({ ...meter, petalToday: [] })).not.toMatch(/Petal today/);
    expect(meterDetail({ ...meter, petalToday: [{ feature: 'Library', tokens: 2_000 }] })).toMatch(/\nPetal today · Library 2\.0k$/);
  });
});

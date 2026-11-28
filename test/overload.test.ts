// The cognitive-overload fixes' pure rules: start screen, folding, strip once, Testing's bare stages, clash chips and the rest.
import { describe, expect, it } from 'vitest';
import { START_RECENT_MS, isRecentAsk, recentAsks, startScreen } from '../src/shared/start-screen';
import { IDLE_FOLD_MS, foldIdle, foldsIdle } from '../src/shared/sessions-board';
import { parseStatus, stripRepeatsBody } from '../src/shared/status-lines';
import { lastPathPart, noPerTestResults } from '../src/shared/testing';
import { boardClashes, findClashes } from '../src/shared/file-clash';
import { inRail } from '../src/shared/contents-rail';
import { repeatsHandoff } from '../src/shared/distillation';
import { shortTabLabel } from '../src/shared/session-label';
import { foldsTerminal, terminalAskTabs } from '../src/shared/auto-collapse';
import { meterIsEmpty } from '../src/shared/usage';
import { WHATS_NEXT_LINE } from '../src/shared/pet-guide';
import type { Need, NeedKind } from '../src/shared/needs-you';
import type { UsageMeter } from '../src/shared/usage';

const NOW = Date.parse('2026-11-18T12:00:00Z');
const HOUR = 60 * 60_000;
const need = (kind: NeedKind, since: number | null, extra: Partial<Need> = {}): Need =>
  ({ sessionId: `s-${kind}-${since}`, tabId: null, windowId: null, title: 't', kind, rank: 1, reason: 'r', since, ...extra });

describe('start screen', () => {
  it('opens the Waiting list for an ask from the last 24 hours', () => {
    expect(startScreen([need('permission', NOW - 2 * HOUR)], NOW)).toBe('waiting');
    expect(startScreen([need('decide', NOW - START_RECENT_MS)], NOW)).toBe('waiting'); // exactly a day still counts
  });
  it('opens the Board when every ask is older than a day, has no start, or only trails a reply', () => {
    expect(startScreen([need('question', NOW - START_RECENT_MS - 1)], NOW)).toBe('board');
    expect(startScreen([need('permission', null)], NOW)).toBe('board');
    expect(startScreen([need('asked', NOW - HOUR)], NOW)).toBe('board'); // a closing question in a reply is not waiting on her
    expect(startScreen([], NOW)).toBe('board');
  });
  it('the start list keeps only the recent asks; older ones stay on the Board', () => {
    const fresh = need('permission', NOW - HOUR);
    const old = need('question', NOW - 30 * HOUR);
    expect(recentAsks([fresh, old], NOW)).toEqual([fresh]);
    expect(isRecentAsk(old, NOW)).toBe(false);
  });
});

describe('idle sessions fold', () => {
  const card = (status: 'idle' | 'concluded' | 'working' | 'waiting', idleMs: number, next?: string) =>
    ({ status, updatedAt: NOW - idleMs, digest: { headline: '', lines: next ? { next } : {}, at: null } });
  it('folds idle or concluded cards past 30 minutes with no pending Next', () => {
    expect(foldsIdle(card('idle', IDLE_FOLD_MS + 1), NOW)).toBe(true);
    expect(foldsIdle(card('concluded', 2 * HOUR, 'nothing pending'), NOW)).toBe(true);
    expect(foldsIdle(card('idle', 2 * HOUR, 'None.'), NOW)).toBe(true);
  });
  it('keeps recent, busy, waiting and still-pending cards out', () => {
    expect(foldsIdle(card('idle', IDLE_FOLD_MS), NOW)).toBe(false);
    expect(foldsIdle(card('idle', 2 * HOUR, 'tell the team'), NOW)).toBe(false);
    expect(foldsIdle(card('working', 2 * HOUR), NOW)).toBe(false);
    expect(foldsIdle(card('waiting', 2 * HOUR), NOW)).toBe(false);
    expect(foldsIdle({ status: 'idle', updatedAt: null, digest: { headline: '', lines: {}, at: null } }, NOW)).toBe(false);
  });
  it('splits a group into shown and folded', () => {
    const a = card('idle', 2 * HOUR);
    const b = card('working', 0);
    expect(foldIdle([a, b], NOW)).toEqual({ shown: [b], folded: [a] });
  });
});

describe('status strip once', () => {
  const withLines = '**Done.**\n\n**Doing:** x\n**Next:** y';
  it('the newest reply carrying the lines shows them itself, so the strip steps aside', () => {
    const found = [withLines, 'older'].findIndex((md) => Object.keys(parseStatus(md)).length > 0);
    expect(stripRepeatsBody(found)).toBe(true);
  });
  it('an older reply\'s lines still show in the strip under a newest reply without them', () => {
    const found = ['plain newest', withLines].findIndex((md) => Object.keys(parseStatus(md)).length > 0);
    expect(stripRepeatsBody(found)).toBe(false);
  });
});

describe('Testing with no per-test results', () => {
  it('reads 0 · 0 · 0 as no per-test results, any count as results', () => {
    expect(noPerTestResults({ passed: 0, failed: 0, skipped: 0 })).toBe(true);
    expect(noPerTestResults({ passed: 0, failed: 1, skipped: 0 })).toBe(false);
  });
  it('shows a long path by its last part', () => {
    expect(lastPathPart('tests/e2e/fixtures/very/long/cart.spec.ts')).toBe('cart.spec.ts');
    expect(lastPathPart('auth.test.js')).toBe('auth.test.js');
    expect(lastPathPart('suite/dir/')).toBe('dir');
  });
});

describe('clash chips', () => {
  const sessions = [
    { sessionId: 'a', name: 'A', root: '/r', edits: [{ file: '/r/src/cart.ts', at: NOW - 60_000 }] },
    { sessionId: 'b', name: 'B', root: '/r', edits: [{ file: '/r/src/cart.ts', at: NOW - 1000 }, { file: '/r/src/cart.ts', at: NOW - 5000 }] },
  ];
  it('puts one chip per file on the newer card only', () => {
    const clashes = findClashes(sessions, NOW);
    expect(boardClashes('a', clashes.get('a') ?? [])).toEqual([]);
    expect(boardClashes('b', clashes.get('b') ?? []).map((c) => c.file)).toEqual(['src/cart.ts']);
  });
  it('breaks a tie by session id, and one file clashing twice still gets one chip', () => {
    const tie = [{ file: 'f', otherSessionId: 'z', otherName: 'Z', at: 5, mineAt: 5, theirAt: 5 }, { file: 'f', otherSessionId: 'y', otherName: 'Y', at: 5, mineAt: 5, theirAt: 1 }];
    expect(boardClashes('a', tie)).toHaveLength(1);
    expect(boardClashes('zz', [tie[0]])).toEqual([]);
  });
});

describe('the smaller fixes', () => {
  it('the contents rail leaves out a headline-less reply nobody asked for', () => {
    expect(inRail(null, false)).toBe(false);
    expect(inRail('  ', false)).toBe(false);
    expect(inRail('Round 2', false)).toBe(true);
    expect(inRail(null, true)).toBe(true);
  });
  it('an open thread repeating the needs-you ask is recognised', () => {
    const handoff = { question: 'May a 100% coupon make an order free?', asks: ['Gravel or bark?'] };
    expect(repeatsHandoff('may a 100%  coupon make an order free', handoff)).toBe(true);
    expect(repeatsHandoff('Gravel or bark?', handoff)).toBe(true);
    expect(repeatsHandoff('Is tax rounded per line?', handoff)).toBe(false);
  });
  it('a narrow tab says the first words and the repo', () => {
    expect(shortTabLabel('petal', 'build the board for sessions')).toEqual({ words: 'build the board', repo: 'petal' });
    expect(shortTabLabel(null, '  draft   the notes ')).toEqual({ words: 'draft the notes', repo: '' });
  });
  it('the idle terminal folds only on the reply page with Claude waiting for nothing', () => {
    expect(foldsTerminal({ replyShown: true, idle: true, overlayOpen: false })).toBe(true);
    expect(foldsTerminal({ replyShown: true, idle: false, overlayOpen: false })).toBe(false);
    expect(foldsTerminal({ replyShown: false, idle: true, overlayOpen: false })).toBe(false);
    expect(foldsTerminal({ replyShown: true, idle: true, overlayOpen: true })).toBe(false);
  });
  it('a folded tab carries "Claude asked" for its own question or approval only', () => {
    const tabs = terminalAskTabs([need('permission', 1, { tabId: 't1', here: true }), need('question', 1, { tabId: 't2', here: false }), need('decide', 1, { tabId: 't3', here: true })]);
    expect([...tabs]).toEqual(['t1']);
  });
  it('the usage line hides when nothing new was counted', () => {
    const zero = { input: 0, output: 0, cacheWrite: 0, cacheRead: 9 };
    expect(meterIsEmpty({ fiveHour: zero, week: zero, top: null, limit: null } as unknown as UsageMeter)).toBe(true);
    expect(meterIsEmpty({ fiveHour: zero, week: { ...zero, output: 1 }, top: null, limit: null } as unknown as UsageMeter)).toBe(false);
  });
  it('the launch card names no step count the walk-through would contradict', () => {
    expect(WHATS_NEXT_LINE).not.toMatch(/\b(\d+|two|three|four|five|six) steps\b/i);
  });
});

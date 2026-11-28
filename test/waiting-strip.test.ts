// The reply box's waiting strip: which waiting item it names, and how many more it counts.
import { describe, expect, it } from 'vitest';
import { stripPick } from '../src/shared/waiting';
import { NEED_RANK, type Need, type NeedKind } from '../src/shared/needs-you';

const need = (sessionId: string, tabId: string | null, kind: NeedKind = 'decide', extra: Partial<Need> = {}): Need => ({
  sessionId, tabId, windowId: 1, title: `Session ${sessionId}`, kind, rank: NEED_RANK[kind], reason: 'Decide', since: 1_000, here: true, ...extra,
});

describe('stripPick', () => {
  it('shows nothing when nothing waits', () => {
    expect(stripPick([], 't1')).toBeNull();
  });

  it('skips the tab she is reading and counts the rest', () => {
    const lane = [need('a', 't1', 'permission'), need('b', 't2', 'question'), need('c', 't3')];
    expect(stripPick(lane, 't1')).toEqual({ need: lane[1], more: 1 });
  });

  it('shows nothing when the only wait is in the tab she is reading', () => {
    expect(stripPick([need('a', 't1')], 't1')).toBeNull();
  });

  it('keeps a wait from another window even when its tab id matches the active one', () => {
    const other = need('a', 't1', 'decide', { here: false });
    expect(stripPick([other], 't1')).toEqual({ need: other, more: 0 });
  });

  it('keeps waits with no tab (outside sessions, jobs) and keeps lane order', () => {
    const lane = [need('job:1', null, 'job'), need('b', 't2')];
    expect(stripPick(lane, null)).toEqual({ need: lane[0], more: 1 });
  });
});

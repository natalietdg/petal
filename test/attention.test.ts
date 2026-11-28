// Attention while away: the reply-question wait, re-nudge, running agents, the busy clock, the tmux pane and Ask me before.
import { describe, expect, it } from 'vitest';
import { agentsRunningText, badgeCount, needsAttention, needsYou, nextNeed, NotifyGate, onScreen, selectPaneCommand, waitingLane, withoutHidden, NEED_RANK, type Need, type SessionSignals } from '../src/shared/needs-you';
import { laneFrom, runningAgents } from '../src/main/needs-you-hub';
import { stripPick } from '../src/shared/waiting';
import { stillRunning, type ChildRow } from '../src/shared/subsessions';
import { busyLineText } from '../src/shared/busy-line';
import { parsePanes, parseTty } from '../src/main/session-where';
import { buildStartInCommand } from '../src/main/resume-command';
import { ASK_BEFORE, isAskBefore, permissionArgs } from '../src/shared/permission-mode';
import type { SessionRow } from '../src/main/sessions-monitor';

const signal = (sessionId: string, extra: Partial<SessionSignals> = {}): SessionSignals => ({
  sessionId, tabId: `tab-${sessionId}`, windowId: 1, title: `Session ${sessionId}`, ask: null, askSince: null, decide: null, children: [], ...extra,
});
const asked = (at: number) => ({ text: 'Do you want the old endpoint kept?', replyId: 'r9', at });
const child = (status: ChildRow['status']): ChildRow => ({ sessionId: `c-${status}`, name: 'Child', status, ask: null, askSince: null, updatedAt: 0, step: '' });
const MIN = 60_000;

describe('a question in a finished reply', () => {
  it('is its own lowest-rank kind, below Decide', () => {
    expect(needsYou(signal('a', { asked: asked(1) }))).toMatchObject({ kind: 'asked', rank: NEED_RANK.asked, reason: 'Claude asked', replyId: 'r9', since: 1 });
    expect(NEED_RANK.asked).toBeGreaterThan(NEED_RANK.decide);
    expect(needsYou(signal('a', { asked: asked(1), decide: { text: 'Decide', replyId: 'r1', at: 1 } }))?.kind).toBe('decide');
  });

  it('leads the strip in the tab she is reading, ahead of waits elsewhere', () => {
    const lane = waitingLane([signal('a', { ask: 'permission', askSince: 1 }), signal('b', { asked: asked(2) })]).map((n): Need => ({ ...n, here: true }));
    expect(stripPick(lane, 'tab-b')).toEqual({ need: lane[1], more: 1 });
    expect(stripPick(lane, 'tab-a')?.need.kind).toBe('asked'); // elsewhere, it waits in rank order
  });

  it('never badges, notifies or re-nudges: only the strip and the lane show it', () => {
    const lane = waitingLane([signal('a', { ask: 'permission', askSince: 1 }), signal('b', { asked: asked(2) })]);
    expect(lane.map((n) => n.kind)).toEqual(['permission', 'asked']); // still in the lane, last
    expect(lane.map(needsAttention)).toEqual([true, false]);
    expect(badgeCount(lane)).toBe(1);
    const gate = new NotifyGate();
    expect(gate.next(lane, false, 0).map((n) => n.sessionId)).toEqual(['a']);
    expect(gate.renudge(lane, false, 10 * MIN, 10 * MIN).map((n) => n.sessionId)).toEqual(['a']);
    const onlyAsked = waitingLane([signal('b', { asked: asked(2) })]);
    expect(badgeCount(onlyAsked)).toBe(0);
    expect(new NotifyGate().next(onlyAsked, false, 0)).toEqual([]);
  });

  it('⌘J reaches it after every other wait', () => {
    const lane = waitingLane([signal('b', { asked: asked(0) }), signal('a', { decide: { text: 'Decide', replyId: 'r1', at: 5 } })]);
    expect(nextNeed(lane, null, null)?.sessionId).toBe('a');
    expect(nextNeed(lane, 'a', null)?.sessionId).toBe('b');
  });
});

describe('outside sessions she stopped following', () => {
  it('leave the lane, the badge and notifications', () => {
    const lane = waitingLane([signal('a', { ask: 'permission', askSince: 1 }), signal('o', { outside: true, ask: 'question', askSince: 2 })]);
    const shown = withoutHidden(lane, new Set(['o']));
    expect(shown.map((n) => n.sessionId)).toEqual(['a']);
    expect(badgeCount(shown)).toBe(1);
    expect(new NotifyGate().next(shown, false, 0).map((n) => n.sessionId)).toEqual(['a']);
    expect(withoutHidden(lane, new Set())).toEqual(lane);
  });
});

describe('on screen', () => {
  const here = (extra: Partial<Need>): Need => ({ ...(needsYou(signal('a', { ask: 'permission', askSince: 1 })) as Need), here: true, ...extra });

  it('is the active tab in this window, unless the ask is a child agent', () => {
    expect(onScreen(here({}), 'tab-a')).toBe(true);
    expect(onScreen(here({}), 'tab-b')).toBe(false);
    expect(onScreen(here({ here: false }), 'tab-a')).toBe(false);
    expect(onScreen(here({ childSessionId: 'c1' }), 'tab-a')).toBe(false);
  });

  it('a child ask in the active tab still shows in the strip', () => {
    const lane = waitingLane([signal('a', { children: [{ sessionId: 'c1', name: 'Child', ask: 'permission', since: 1 }] })]).map((n): Need => ({ ...n, here: true }));
    expect(lane[0]?.kind).toBe('child');
    expect(stripPick(lane, 'tab-a')).toEqual({ need: lane[0], more: 0 });
    expect(nextNeed(lane, null, 'tab-a')).toBe(lane[0]);
  });
});

describe('remind me again', () => {
  const lane = waitingLane([signal('a', { ask: 'permission', askSince: 1 })]);

  it('is off at 0 and while Petal is focused', () => {
    const gate = new NotifyGate();
    gate.next(lane, false, 0);
    expect(gate.renudge(lane, false, 0, 60 * MIN)).toEqual([]);
    expect(gate.renudge(lane, true, 10 * MIN, 60 * MIN)).toEqual([]);
  });

  it('nudges once per wait after the set time, counting from when the wait was first seen', () => {
    const gate = new NotifyGate();
    gate.next(lane, true, 0); // started while she was looking
    expect(gate.renudge(lane, false, 10 * MIN, 9 * MIN)).toEqual([]);
    expect(gate.renudge(lane, false, 10 * MIN, 10 * MIN)).toHaveLength(1);
    expect(gate.renudge(lane, false, 10 * MIN, 30 * MIN)).toEqual([]);
  });

  it('a wait that ended and came back starts its clock again', () => {
    const gate = new NotifyGate();
    gate.next(lane, false, 0);
    gate.renudge(lane, false, 10 * MIN, 10 * MIN);
    gate.next([], false, 11 * MIN);
    gate.next(lane, false, 12 * MIN);
    expect(gate.renudge(lane, false, 10 * MIN, 21 * MIN)).toEqual([]);
    expect(gate.renudge(lane, false, 10 * MIN, 22 * MIN)).toHaveLength(1);
  });
});

describe('agents still running', () => {
  it('counts listed subagents and children whose run has not ended', () => {
    expect(stillRunning(2, [child('running'), child('stalled'), child('finished')])).toBe(3);
    expect(agentsRunningText(0)).toBe('');
    expect(agentsRunningText(1)).toBe('1 agent still running');
    expect(agentsRunningText(2)).toBe('2 agents still running');
  });

  it('labels the waiting row of a session whose agents still run', () => {
    const rows = [{ sessionId: 'a', subagents: [{}, {}], children: [] }, { sessionId: 'b', subagents: [], children: [child('finished')] }] as unknown as SessionRow[];
    const running = runningAgents(rows);
    expect([...running]).toEqual([['a', 2]]);
    const reports = new Map([[1, [signal('a', { asked: asked(1) }), signal('b', { asked: asked(2) })]]]);
    const lane = laneFrom({ reports, children: new Map(), orphans: [], running });
    expect(lane.map((n) => [n.sessionId, n.agentsRunning])).toEqual([['a', 2], ['b', undefined]]);
  });
});

describe('busy line clock', () => {
  it('shows whole minutes only, from one minute to a day', () => {
    expect(busyLineText(null)).toBe('Claude is writing…');
    expect(busyLineText(0, 59_000)).toBe('Claude is writing…');
    expect(busyLineText(0, 3 * MIN + 20_000)).toBe('Claude is writing… 3m');
    expect(busyLineText(0, 65 * MIN)).toBe('Claude is writing… 1h 5m');
    expect(busyLineText(0, 25 * 60 * MIN)).toBe('Claude is writing…'); // a stale start, not a running turn
  });
});

describe('where an outside session runs', () => {
  it('reads the tty and maps it to its tmux pane', () => {
    expect(parseTty('ttys004\n')).toBe('ttys004');
    expect(parseTty('??\n')).toBeNull();
    expect(parseTty('')).toBeNull();
    const panes = parsePanes('/dev/ttys004 %3\n/dev/ttys007 %12\ngarbage\n');
    expect(panes.get('ttys004')).toBe('%3');
    expect(panes.get('ttys007')).toBe('%12');
    expect(panes.size).toBe(2);
    expect(selectPaneCommand('%3')).toBe('tmux select-pane -t %3');
  });

  it('rides on the outside row of the lane', () => {
    const where = { tty: 'ttys004', pane: '%3' };
    expect(needsYou(signal('o', { outside: true, ask: 'question', askSince: 1, where }))?.where).toEqual(where);
    expect(needsYou(signal('o', { outside: true, ask: 'question', askSince: 1, where: null }))).not.toHaveProperty('where');
  });
});

describe('Ask me before', () => {
  it('offers only modes that map onto a real permission mode, usual first', () => {
    expect(ASK_BEFORE.map((c) => c.value)).toEqual(['usual', 'acceptEdits', 'plan']);
    expect(isAskBefore('bypassPermissions')).toBe(false);
    expect(isAskBefore('plan')).toBe(true);
  });

  it('adds no flag for the usual setting, so the typed line is unchanged', () => {
    expect(buildStartInCommand('/r', 'claude')).toBe("cd '/r' && claude\r");
    expect(buildStartInCommand('/r', 'claude', null, 'usual')).toBe("cd '/r' && claude\r");
    expect(buildStartInCommand('/r', 'claude', 'ux', 'acceptEdits')).toBe("cd '/r' && claude --agent 'ux' --permission-mode acceptEdits\r");
    expect(permissionArgs('plan')).toBe(' --permission-mode plan');
  });
});

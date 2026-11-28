// Keep my place: Your move's priority, the ReturnStrip's trigger and counts, the scroll/seen bookkeeping, tab labels and marks.
import { describe, expect, it } from 'vitest';
import { lastAskOf, moveOfNeed, newestNext, yourMove } from '../src/shared/your-move';
import { changes, changedWhileAway, filesChanged, newReplies, RETURN_MS, showsReturn, type TabLook } from '../src/shared/return-strip';
import { firstUnseen, Places } from '../src/shared/reader-place';
import { askTabLabel } from '../src/shared/session-label';
import { needsYouTabs } from '../src/shared/auto-collapse';
import { sinceItems } from '../src/shared/since-last-looked';
import { trimStart as resumeTrim } from '../src/main/resume-notes-text';
import { trimStart } from '../src/shared/one-line';
import type { Need } from '../src/shared/needs-you';
import type { ActivityEvent } from '../src/shared/activity';

const need = (over: Partial<Need>): Need => ({ sessionId: 's1', tabId: 't1', windowId: 1, title: 'Fix dates', kind: 'permission', rank: 1, reason: 'Asking permission', since: 0, here: true, ...over });

describe('yourMove: one priority order', () => {
  it('a permission or question on screen beats a reply ask, which beats Next', () => {
    expect(yourMove({ ask: 'permission', askText: 'Bash command · npm test', asked: 'Which branch?', next: 'tell the team' })).toEqual({ kind: 'permission', text: 'Bash command · npm test' });
    expect(yourMove({ ask: 'question', asked: 'Which branch?', next: 'tell the team' })).toEqual({ kind: 'question', text: 'Answer Claude’s question' });
    expect(yourMove({ ask: null, asked: 'Which branch?', next: 'tell the team' })).toEqual({ kind: 'asked', text: 'Which branch?' });
    expect(yourMove({ ask: null, asked: null, next: 'tell the team' })).toEqual({ kind: 'next', text: 'tell the team' });
    expect(yourMove({ ask: null, asked: '  ', next: null })).toBeNull();
  });

  it('reads the lane: Decide and Claude asked are the reply ask; a child is a question; a job is not hers here', () => {
    expect(moveOfNeed(need({ kind: 'permission' }), 'x')?.kind).toBe('permission');
    expect(moveOfNeed(need({ kind: 'decide', text: '**Pick** [one](http://x)' }), 'x')).toEqual({ kind: 'asked', text: 'Pick one' });
    expect(moveOfNeed(need({ kind: 'child', reason: 'Tracer needs you' }), null)).toEqual({ kind: 'question', text: 'Tracer needs you' });
    expect(moveOfNeed(need({ kind: 'job', reason: 'Approve merge' }), 'next one')).toEqual({ kind: 'next', text: 'next one' });
    expect(moveOfNeed(undefined, null)).toBeNull();
  });

  it('Next comes from the newest reply only, never an older one (the stale strip)', () => {
    expect(newestNext([{ markdown: 'Done.' }, { markdown: '**Next:** try 160%.' }])).toBeNull();
    expect(newestNext([{ markdown: '**Next:** open the PRs' }])).toBe('open the PRs');
    expect(newestNext([])).toBeNull();
  });

  it('her last ask: a waiting prompt first, else the newest reply’s, flattened to one line', () => {
    expect(lastAskOf({ waiting: [{ prompt: 'run it\nagain' }], replies: [{ prompt: 'older' }] })).toBe('run it again');
    expect(lastAskOf({ waiting: [], replies: [{ prompt: '' }, { prompt: 'plan the migration' }] })).toBe('plan the migration');
    expect(lastAskOf(null)).toBe('');
    expect(lastAskOf({ replies: [{ prompt: 'x'.repeat(300) }] })).toHaveLength(201);
  });

  it('one trim rule, shared with the away card', () => {
    expect(resumeTrim).toBe(trimStart);
  });
});

describe('ReturnStrip: when it shows and what it counts', () => {
  const look = (over: Partial<TabLook> = {}): TabLook => ({ replyIds: ['r1'], busy: false, asking: false, git: '', ...over });

  it('counts new replies after the one she saw; all of them when hers is gone', () => {
    expect(newReplies(['r3', 'r2', 'r1'], 'r1')).toBe(2);
    expect(newReplies(['r1'], 'r1')).toBe(0);
    expect(newReplies(['r9', 'r8'], 'r1')).toBe(2);
    expect(newReplies(['r1'], null)).toBe(0);
  });

  it('files changed: new, cleaned and changed in kind, by path', () => {
    expect(filesChanged(' M a.ts\n', ' M a.ts\n?? b.ts\n')).toBe(1);
    expect(filesChanged(' M a.ts\n?? b.ts\n', '')).toBe(2);
    expect(filesChanged('?? a.ts\n', 'A  a.ts\n')).toBe(1);
    expect(filesChanged(null, ' M a.ts')).toBe(0);
  });

  it('the counted list leads with what waits on her', () => {
    const list = changes(look({ git: '' }), look({ replyIds: ['r3', 'r2', 'r1'], busy: true, asking: true, git: ' M a.ts\n M b.ts\n' }), 'r1', { runs: 1, passed: 11, total: 13, runId: 'run-1' });
    expect(list.map((c) => c.label)).toEqual(['question waiting', '2 replies landed', 'still writing', '2 files changed', 'tests 11/13']);
    expect(changes(look(), look({ replyIds: ['r2', 'r1'] }), 'r1', null).map((c) => c.label)).toEqual(['reply landed']);
  });

  it('shows after 2 minutes away, only when something changed', () => {
    const now = 1_000_000;
    const landed = changes(look(), look({ replyIds: ['r2', 'r1'] }), 'r1', null);
    expect(showsReturn({ leftAt: now - RETURN_MS, now, before: look(), list: landed })).toBe(true);
    expect(showsReturn({ leftAt: now - 30_000, now, before: look(), list: landed })).toBe(false); // a 30-second hop
    expect(showsReturn({ leftAt: now - 10 * 60_000, now, before: look(), list: [] })).toBe(false); // nothing changed
    expect(showsReturn({ leftAt: null, now, before: look(), list: landed })).toBe(false);
  });

  it('still writing alone, or a question she already saw, is not news', () => {
    expect(changedWhileAway(look({ busy: true }), changes(look({ busy: true }), look({ busy: true }), 'r1', null))).toBe(false);
    expect(changedWhileAway(look({ asking: true }), changes(look({ asking: true }), look({ asking: true }), 'r1', null))).toBe(false);
    expect(changedWhileAway(look(), changes(look(), look({ asking: true }), 'r1', null))).toBe(true);
  });
});

describe('scroll and seen bookkeeping', () => {
  it('keeps one place per tab and forgets on request', () => {
    const places = new Places();
    places.leave('t1', { scrollTop: 420, seenReplyId: 'r1', leftAt: 5 });
    places.leave('t1', { scrollTop: 10, seenReplyId: 'r2', leftAt: 6 });
    expect(places.get('t1')).toEqual({ scrollTop: 10, seenReplyId: 'r2', leftAt: 6 });
    expect(places.get('t2')).toBeNull();
    places.forget('t1');
    expect(places.get('t1')).toBeNull();
  });

  it('the rule goes above the oldest reply she has not seen', () => {
    expect(firstUnseen(['r4', 'r3', 'r2', 'r1'], 'r2')).toBe('r3');
    expect(firstUnseen(['r1'], 'r1')).toBeNull(); // nothing new
    expect(firstUnseen(['r4', 'r3'], 'r1')).toBeNull(); // hers scrolled off the kept replies: no honest place
    expect(firstUnseen(['r1'], null)).toBeNull();
  });
});

describe('tab labels and marks', () => {
  it('a narrow tab shows the first meaningful words of her last ask', () => {
    expect(askTabLabel('should Petal ship to /Applications or ~/Applications?', 'title')).toBe('Petal ship to /Applications');
    expect(askTabLabel('Can you please plan the migration for the schema', 'title')).toBe('plan the migration for');
    expect(askTabLabel('', 'Traced stale prices spec')).toBe('Traced stale prices spec');
    expect(askTabLabel('ok', 'title')).toBe('ok');
  });

  it('needs-you marks: asks and Claude asked in this window, never on the tab she is on', () => {
    const lane = [need({ tabId: 't1' }), need({ tabId: 't2', kind: 'asked' }), need({ tabId: 't3', kind: 'decide' }), need({ tabId: 't4', here: false }), need({ tabId: 't5', kind: 'question' })];
    expect([...needsYouTabs(lane, 't5')].sort()).toEqual(['t1', 't2']);
  });
});

describe('Since you last looked: named items', () => {
  const event = (over: Partial<ActivityEvent>): ActivityEvent => ({ id: 'e', kind: 'message', at: 10, sessionId: 's', sessionName: 'Fix dates', branch: null, repo: 'acme', text: 'Ship it', ...over });
  it('names each item and its session, newest first, with the rest counted', () => {
    const events = [event({ id: 'a', at: 5 }), event({ id: 'b', at: 20, kind: 'library', text: 'Added Conclusion banner' }), event({ id: 'c', at: 30, toSessionName: 'Billing' })];
    const { items, more } = sinceItems(events, 10, 1);
    expect(items.map((i) => [i.badge, i.text, i.session])).toEqual([['Message', 'Ship it', 'Fix dates → Billing']]);
    expect(more).toBe(1);
    expect(sinceItems(events, 0).items).toEqual([]);
  });
});

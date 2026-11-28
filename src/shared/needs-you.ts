// The one definition of "waiting on you", shared by the Waiting lane, Board cards, the dock count, subsession roll-up and notifications.
// Ranked: 1 permission prompt, 2 question or menu on screen, 3 a child agent stuck on 1 or 2, 4 a Decide line nothing was sent after.
// Idle at the prompt never counts; a silent child is a stall on its card, never waiting.
import type { ScreenAsk } from './prompt-answer';

// 5 'asked': a finished reply that ends on a question to her (shared/reply-question.ts), until she sends anything.
export type NeedKind = 'permission' | 'question' | 'child' | 'job' | 'decide' | 'asked';
export const NEED_RANK: Record<NeedKind, number> = { permission: 1, question: 2, child: 3, job: 3, decide: 4, asked: 5 };

// Where an outside session runs: its tty from ps, and its tmux pane when a tmux server owns that tty.
export interface TerminalWhere {
  tty: string; // "ttys004"
  pane: string | null; // "%3"
}

// The command her Copy button puts on the clipboard.
export const selectPaneCommand = (pane: string): string => `tmux select-pane -t ${pane}`;

export interface OpenDecide {
  text: string; // markdown of the Decide line
  replyId: string | undefined;
  at: number | null; // the reply's time in ms
}

// A child (headless claude -p) session as its parent sees it.
export interface ChildSignal {
  sessionId: string;
  name: string;
  ask: ScreenAsk | null; // what it stopped on, read from its transcript
  since: number | null;
}

// A factory job waiting on her (escalated, approve, a spec to check, a merge blocked on her checkout).
export interface JobSignal {
  id: string;
  repo: string;
  reason: string; // "Approve merge · touches auth (src/auth.ts)"
  since: number | null;
}

// Everything needsYou() reads about one session, from whichever Petal window holds it.
export interface SessionSignals {
  sessionId: string;
  tabId: string | null; // a tab in the reporting window
  windowId: number | null; // the Petal window holding the tab; null when no window does
  title: string;
  ask: ScreenAsk | null; // on its screen now
  askSince: number | null; // first seen on screen
  decide: OpenDecide | null;
  children: readonly ChildSignal[];
  job?: JobSignal; // set on a job's own row, whose sessionId is jobSessionId(job)
  outside?: boolean; // a session Petal did not start: she answers where it runs
  reason?: string; // the row's words when the default ones would mislead (outside sessions)
  asked?: OpenDecide | null; // the newest reply's trailing question, while nothing was sent after it
  where?: TerminalWhere | null; // outside sessions only
}

export interface Need {
  sessionId: string;
  tabId: string | null;
  windowId: number | null;
  title: string;
  kind: NeedKind;
  rank: number;
  reason: string; // one line: "Permission to run a tool", "<child> needs you"
  since: number | null; // when the wait began
  text?: string; // the Decide line, markdown
  replyId?: string;
  childSessionId?: string;
  jobId?: string;
  jobRepo?: string;
  here?: boolean; // set per window by main: the tab is in this window
  outside?: boolean;
  agentsRunning?: number; // subagents and headless children still writing, set by main
  where?: TerminalWhere;
}

// "2 agents still running", or '' when none are.
export const agentsRunningText = (count: number | undefined): string => (count ? `${count} agent${count === 1 ? '' : 's'} still running` : '');

const REASONS: Record<Exclude<NeedKind, 'child' | 'job' | 'decide' | 'asked'>, string> = { permission: 'Asking permission', question: 'Asking a question' };

// The strongest reason this session waits on her, or null when nothing does.
export function needsYou(s: SessionSignals): Need | null {
  const base = {
    sessionId: s.sessionId, tabId: s.tabId, windowId: s.windowId, title: s.title,
    ...(s.outside ? { outside: true } : {}), ...(s.where ? { where: s.where } : {}),
  };
  if (s.job) return { ...base, kind: 'job', rank: NEED_RANK.job, reason: s.job.reason, since: s.job.since, jobId: s.job.id, jobRepo: s.job.repo };
  if (s.ask) return { ...base, kind: s.ask, rank: NEED_RANK[s.ask], reason: s.reason ?? REASONS[s.ask], since: s.askSince };
  const child = [...s.children].filter((c) => c.ask).sort((a, b) => NEED_RANK[a.ask ?? 'question'] - NEED_RANK[b.ask ?? 'question'] || (a.since ?? 0) - (b.since ?? 0))[0];
  if (child) return { ...base, kind: 'child', rank: NEED_RANK.child, reason: `${child.name} needs you`, since: child.since, childSessionId: child.sessionId };
  if (s.decide) return { ...base, kind: 'decide', rank: NEED_RANK.decide, reason: s.reason ?? 'Decide', since: s.decide.at, text: s.decide.text, replyId: s.decide.replyId };
  if (s.asked) return { ...base, kind: 'asked', rank: NEED_RANK.asked, reason: 'Claude asked', since: s.asked.at, text: s.asked.text, replyId: s.asked.replyId };
  return null;
}

// The lane: one row per waiting session, by rank, then longest wait first. Unknown start times go last in their rank.
export function waitingLane(signals: readonly SessionSignals[]): Need[] {
  const seen = new Set<string>();
  const needs: Need[] = [];
  for (const s of signals) {
    if (seen.has(s.sessionId)) continue;
    const need = needsYou(s);
    if (need) { seen.add(s.sessionId); needs.push(need); }
  }
  return needs.sort((a, b) => a.rank - b.rank || (a.since ?? Infinity) - (b.since ?? Infinity) || a.title.localeCompare(b.title));
}

// Everything but 'asked' calls her back: badges, notifications, the pill and card status. 'asked' only shows in the strip and the lane.
export const needsAttention = (need: Need): boolean => need.kind !== 'asked';

// The dock Board button and the app's dock badge show this.
export const badgeCount = (lane: readonly Need[]): number => lane.filter(needsAttention).length;

// The lane less the outside sessions she stopped following.
export const withoutHidden = (lane: readonly Need[], hidden: ReadonlySet<string>): Need[] => lane.filter((need) => !hidden.has(need.sessionId));

// The row is the tab she is looking at in this window; a child's ask still needs its agent panel opened, so it is never on screen.
export const onScreen = (need: Need, activeTabId: string | null): boolean =>
  Boolean(need.here) && need.tabId !== null && need.tabId === activeTabId && !need.childSessionId;

// A job's row in the lane: its own id, so it never folds into a session's row.
export const jobSessionId = (id: string): string => `job:${id}`;

// A wait is the same wait while its session, kind and start stay put; a new prompt is a new wait.
export const waitKey = (need: Need): string => `${need.sessionId}|${need.kind}|${need.childSessionId ?? ''}|${need.since ?? ''}`;

// Go to Next Waiting: the row after the last one it opened, wrapping; skips the tab she is already on when others wait.
export function nextNeed(lane: readonly Need[], lastSessionId: string | null, activeTabId: string | null): Need | null {
  if (!lane.length) return null;
  const after = lane.findIndex((need) => need.sessionId === lastSessionId) + 1; // 0 when it is no longer waiting
  const order = [...lane.slice(after), ...lane.slice(0, after)];
  return order.find((need) => !onScreen(need, activeTabId)) ?? order[0] ?? null;
}

// "<session> · <reason>", the notification's title line.
export const noticeTitle = (need: Need): string => `${need.title} · ${need.reason}`;

// Notifies once per wait, and only while Petal is not focused. A wait that starts while she is looking is never notified later.
// The optional re-nudge: one more notice per wait once it has lasted afterMs, while Petal is not focused.
export class NotifyGate {
  private known = new Set<string>();
  private firstSeen = new Map<string, number>();
  private nudged = new Set<string>();

  next(all: readonly Need[], focused: boolean, now = Date.now()): Need[] {
    const lane = all.filter(needsAttention);
    const keys = new Set(lane.map(waitKey));
    const fresh = lane.filter((need) => !this.known.has(waitKey(need)));
    this.known = keys; // a wait that ended and starts again is new
    for (const key of this.firstSeen.keys()) if (!keys.has(key)) { this.firstSeen.delete(key); this.nudged.delete(key); }
    for (const key of keys) if (!this.firstSeen.has(key)) this.firstSeen.set(key, now);
    return focused ? [] : fresh;
  }

  // afterMs 0 is off. Counts from when the gate first saw the wait, so a wait seen while she looked can still be nudged.
  renudge(lane: readonly Need[], focused: boolean, afterMs: number, now = Date.now()): Need[] {
    if (afterMs <= 0 || focused) return [];
    return lane.filter((need) => {
      if (!needsAttention(need)) return false;
      const key = waitKey(need);
      const seen = this.firstSeen.get(key);
      if (seen === undefined || this.nudged.has(key) || now - seen < afterMs) return false;
      this.nudged.add(key);
      return true;
    });
  }
}

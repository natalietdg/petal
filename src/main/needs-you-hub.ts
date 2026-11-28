// Merges every Petal window's waiting report with headless children into one ranked lane (shared/needs-you.ts),
// then sends it to every window, sets the app's dock badge, and notifies once per wait while Petal is not focused.
import { app, BrowserWindow, Notification, webContents } from 'electron';
import { on, send } from './ipc';
import { isSnapshotRun } from './snapshot-mode';
import * as configStore from './config-store';
import { NotifyGate, badgeCount, noticeTitle, waitingLane, withoutHidden, type Need, type SessionSignals } from '../shared/needs-you';
import { childSignals, stillRunning, type ChildRow } from '../shared/subsessions';
import type { SessionRow } from './sessions-monitor';

const NOTICE_MAX = 200;
const RENUDGE_TICK_MS = 30_000;

export interface HubState {
  reports: Map<number, SessionSignals[]>; // by webContents id
  children: Map<string, { name: string; rows: ChildRow[] }>; // parent session id -> its children
  orphans: ChildRow[];
  jobs?: SessionSignals[]; // factory jobs waiting on her, one row each
  outside?: SessionSignals[]; // sessions Petal did not start, from their session file and transcript
  running?: Map<string, number>; // session id -> subagents and children still writing
}

// Each reported session with its children; parents in no Petal window still count when a child asks; orphans stand alone.
export function laneFrom({ reports, children, orphans, jobs = [], outside = [], running = new Map() }: HubState): Need[] {
  const signals: SessionSignals[] = [];
  const reported = new Set<string>();
  for (const list of reports.values()) {
    for (const s of list) {
      if (reported.has(s.sessionId)) continue; // two windows showing one session: the first report wins
      reported.add(s.sessionId);
      signals.push({ ...s, children: childSignals(children.get(s.sessionId)?.rows ?? []) });
    }
  }
  for (const [sessionId, { name, rows }] of children) {
    if (reported.has(sessionId) || outside.some((o) => o.sessionId === sessionId) || !rows.some((c) => c.ask)) continue; // an outside parent gets its own row below
    signals.push({ sessionId, tabId: null, windowId: null, title: name, ask: null, askSince: null, decide: null, children: childSignals(rows) });
  }
  for (const o of orphans) {
    if (o.ask) signals.push({ sessionId: o.sessionId, tabId: null, windowId: null, title: o.name, ask: o.ask, askSince: o.askSince, decide: null, children: [] });
  }
  signals.push(...jobs);
  for (const s of outside) if (!reported.has(s.sessionId)) signals.push({ ...s, children: childSignals(children.get(s.sessionId)?.rows ?? []) });
  return waitingLane(signals).map((need) => (running.get(need.sessionId) ? { ...need, agentsRunning: running.get(need.sessionId) } : need));
}

// Per session, the agents still at work; sessions with none are left out.
export const runningAgents = (rows: readonly SessionRow[]): Map<string, number> =>
  new Map(rows.map((r): [string, number] => [r.sessionId, stillRunning(r.subagents.length, r.children)]).filter(([, n]) => n > 0));

const state: HubState = { reports: new Map(), children: new Map(), orphans: [], jobs: [], outside: [] };
const gate = new NotifyGate();
const notices = new Set<Notification>(); // held so a notice isn't collected before its click
let shownKey = '';
const hiddenBy = new Map<number, Set<string>>(); // by webContents id: outside sessions that window stopped following

// What may badge or notify: the lane less sessions any window stopped following.
const alertable = (needs: readonly Need[]): Need[] => withoutHidden(needs, new Set([...hiddenBy.values()].flatMap((ids) => [...ids])));

export const lane = (): Need[] => laneFrom(state);

// Each window learns which rows are its own tabs.
const laneFor = (needs: readonly Need[], contentsId: number): Need[] => needs.map((n) => ({ ...n, here: n.windowId === contentsId }));

function liveContents(): Electron.WebContents[] {
  return BrowserWindow.getAllWindows().flatMap((w) => (w.isDestroyed() || w.webContents.isDestroyed() ? [] : [w.webContents]));
}

// Shows the window holding the session and asks it to open the session (or the child's agent panel).
function openNeed(need: Need): void {
  const holder = need.windowId === null ? undefined : webContents.fromId(need.windowId);
  const target = holder && !holder.isDestroyed() ? holder : liveContents()[0];
  const win = target ? BrowserWindow.fromWebContents(target) : null;
  if (!target || !win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  send(target, 'waiting:open', need);
}

function notify(need: Need, again = false): void {
  if (!Notification.isSupported()) return;
  const title = `${again ? 'Still waiting · ' : ''}${noticeTitle(need)}`;
  const notice = new Notification({ title: title.slice(0, NOTICE_MAX), body: (need.text ?? '').replace(/\*\*|__|`/g, '').slice(0, NOTICE_MAX) });
  notices.add(notice);
  notice.on('close', () => notices.delete(notice));
  notice.on('click', () => { notices.delete(notice); openNeed(need); });
  notice.show();
}

function update(): void {
  const next = lane();
  const key = JSON.stringify(next);
  const changed = key !== shownKey;
  shownKey = key;
  if (changed) for (const contents of liveContents()) send(contents, 'waiting:lane', laneFor(next, contents.id));
  if (isSnapshotRun()) return; // never badges or notifies from a snapshot run
  const alerts = alertable(next);
  const count = badgeCount(alerts);
  app.dock?.setBadge(count ? String(count) : '');
  const focused = BrowserWindow.getFocusedWindow() !== null;
  for (const need of gate.next(alerts, focused)) notify(need);
}

// Customize › Sessions "Remind me again": one more notice per wait, checked each RENUDGE_TICK_MS.
function renudge(): void {
  if (isSnapshotRun()) return;
  const minutes = configStore.load().attention.renudgeMinutes;
  const focused = BrowserWindow.getFocusedWindow() !== null;
  for (const need of gate.renudge(alertable(lane()), focused, minutes * 60_000)) notify(need, true);
}

// The sessions tick hands over each live parent's children and the orphans.
export function setChildren(rows: readonly SessionRow[], orphans: readonly ChildRow[]): void {
  state.children = new Map(rows.filter((r) => r.children.length).map((r) => [r.sessionId, { name: r.name, rows: r.children }]));
  state.orphans = [...orphans];
  state.running = runningAgents(rows);
  update();
}

// Only the Board's detailed tick reads subagents; once it closes the counts would go stale, so they go.
export function clearRunning(): void {
  if (!state.running?.size) return;
  state.running = new Map();
  update();
}

// Sessions some Petal window holds in a tab; every other live session is outside Petal.
export const inPetal = (): Set<string> => new Set([...state.reports.values()].flat().map((s) => s.sessionId));

// The sessions tick hands over the sessions Petal did not start.
export function setOutside(signals: readonly SessionSignals[]): void {
  state.outside = [...signals];
  update();
}

// The factory watcher hands over the jobs waiting on her.
export function setJobs(jobs: readonly SessionSignals[]): void {
  state.jobs = [...jobs];
  update();
}

export function registerNeedsYou(): void {
  setInterval(renudge, RENUDGE_TICK_MS);
  on('waiting:report', (event, signals) => {
    const id = event.sender.id;
    const list = Array.isArray(signals) ? signals.map((s) => ({ ...s, windowId: id, children: [] })) : [];
    if (!state.reports.has(id)) event.sender.once('destroyed', () => { state.reports.delete(id); update(); });
    state.reports.set(id, list);
    update();
    send(event.sender, 'waiting:lane', laneFor(lane(), id)); // a new window gets the lane even when nothing changed
  });
  on('waiting:hidden', (event, sessionIds) => {
    const id = event.sender.id;
    if (!hiddenBy.has(id)) event.sender.once('destroyed', () => { hiddenBy.delete(id); update(); });
    hiddenBy.set(id, new Set(Array.isArray(sessionIds) ? sessionIds.filter((s) => typeof s === 'string') : []));
    update();
  });
}

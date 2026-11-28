// IPC for the Sessions panel: the live overview with her limit and recently closed list, and closing one session.
// Reopening goes through history:resume, so it opens or focuses a tab exactly like History does.
import * as sessionsMonitor from './sessions-monitor';
import * as closedStore from './closed-store';
import * as configStore from './config-store';
import { sessionTitleFor } from './session-title';
import { closeSession } from './session-close';
import { handle } from './ipc';
import { ownAgents, panelSessions, subagentsDirOf } from './agents-ipc';
import { agentCloses, concludeCloses, isSnapshotRun, panelFixture } from './snapshot-mode';
import { boardDetails } from './sessions-board';
import { resolveLinks } from './subsessions';
import { isHeadless } from './claude-session';
import * as needsYouHub from './needs-you-hub';
import { outsideSignals, endedToday } from './outside-sessions';
import type { ActiveSession } from './tab-session';
import type { ConcludedSession } from './reader-feed';
import type { AgentCloseResult } from '../shared/ipc';

// Every row, open or recently closed, is named by the shared rule at list time, so a later title shows at once.
const nameOf = (s: { sessionId: string; cwd: string }): string => sessionTitleFor(s.sessionId, { cwd: s.cwd });

// Snapshot runs never signal anything: the close path runs up to the signal, then stops.
const snapshotTerminate = (): never => { throw new Error('Snapshot run: no signal sent.'); };

// A plain tick from another window shouldn't wipe the Board's running counts while the Board still asks for them.
export const BOARD_FRESH_MS = 10_000;
let lastDetailedAt = Number.NEGATIVE_INFINITY;

// Remembers a detailed tick; says whether the running counts are stale enough to clear on a plain one.
export function noteSnapshotTick(detailed: boolean, now = Date.now()): { clearRunning: boolean } {
  if (detailed) lastDetailedAt = now;
  return { clearRunning: !detailed && now - lastDetailedAt >= BOARD_FRESH_MS };
}

export function registerSessionsIpc({ activeSession }: { activeSession: ActiveSession }): void {
  handle('sessions:snapshot', async (event, { detailed, expandedIds, board }) => {
    const tick = noteSnapshotTick(detailed === true);
    const live = panelSessions();
    const own = activeSession(event.sender.id)?.feed.session;
    const known = isSnapshotRun() ? [] : await resolveLinks(live);
    const base = sessionsMonitor.snapshot({ detailed, expandedIds, ownSessionId: own?.sessionId, nameOf }, live, subagentsDirOf, known);
    if (base.rows) needsYouHub.setChildren(base.rows, base.orphans ?? []);
    else if (tick.clearRunning) needsYouHub.clearRunning();
    const inPetal = needsYouHub.inPetal();
    const watchOutside = !isSnapshotRun() || panelFixture.outside === true;
    const outsideNow = watchOutside ? outsideSignals(live, inPetal, nameOf) : [];
    if (watchOutside) needsYouHub.setOutside(outsideNow);
    const outside = outsideNow.map(({ sessionId, title }) => ({ sessionId, title })); // the reader's "Follow a session you already have"

    const marked = base.rows?.map((row) => ({ ...row, outside: watchOutside && !inPetal.has(row.sessionId) }));
    const { maxOpen } = configStore.load().sessions;
    const { running, total } = await ownAgents(own);
    const here = { running, total };
    if (!detailed) return { ...base, rows: marked, maxOpen, here, outside };
    const details = board ? await boardDetails(live.filter((s) => !isHeadless(s))) : null;
    return {
      ...base,
      outside,
      rows: details ? marked?.map((row) => ({ ...row, board: details.get(row.sessionId) })) : marked,
      endedToday: board && watchOutside ? endedToday(live.map((s) => s.sessionId), inPetal) : undefined,
      maxOpen,
      here,
      closed: closedStore.reopenable(live.map((s) => s.sessionId)).map((c) => ({ ...c, title: nameOf(c), cwd: sessionsMonitor.shortCwd(c.cwd) })),
      oldestIdleId: sessionsMonitor.oldestIdle(live.filter((s) => !isHeadless(s)))?.sessionId ?? null,
    };
  });

  handle('sessions:close', (_event, sessionId) => closeAndRemember(String(sessionId)));
}

// The Sessions panel's Close: stop that claude, then list it under Recently closed.
async function closeAndRemember(sessionId: string, pid: number | null = null): Promise<{ closed: true } | { closed: false; note: string }> {
  const outcome = await closeSession(sessionId, isSnapshotRun() ? { terminate: snapshotTerminate } : {}, pid);
  if (!outcome.closed) return outcome;
  const { session } = outcome;
  try {
    closedStore.add({ sessionId: session.sessionId, title: nameOf(session), cwd: session.cwd, closedAt: Date.now() });
  } catch (error) {
    console.error('[petal] closed list not updated:', (error as Error).message); // it did close; say so
  }
  return { closed: true };
}

// Her answered "conclude" means she is done: the same Close, no confirm, for that tab's own claude only.
// Resolves true once that claude has exited; the caller then decides whether the tab goes too.
export async function closeConcluded({ sessionId, pid }: ConcludedSession): Promise<boolean> {
  if (pid === null && !isSnapshotRun()) return false; // no process of this tab's to close
  const record = isSnapshotRun() ? { sessionId, outcome: 'started' } : null;
  if (record) concludeCloses.push(record);
  try {
    const result = await closeAndRemember(sessionId, pid);
    if (record) record.outcome = result.closed ? 'closed' : result.note;
    return result.closed;
  } catch (error) {
    if (record) record.outcome = (error as Error).message;
    console.error('[petal] closing the concluded session failed:', (error as Error).message);
    return false;
  }
}

// Testing's Close agents: the same Close for one of Petal's agent sessions, answered per agent instead of thrown.
export async function closeAgentSession(sessionId: string): Promise<AgentCloseResult> {
  let result: AgentCloseResult;
  try {
    const outcome = await closeAndRemember(sessionId);
    result = outcome.closed ? { sessionId, outcome: 'closed', note: '' } : { sessionId, outcome: 'running', note: outcome.note };
  } catch (error) {
    const note = (error as Error).message;
    result = { sessionId, outcome: /not running/.test(note) ? 'gone' : 'refused', note };
  }
  if (isSnapshotRun()) agentCloses.push(result);
  return result;
}

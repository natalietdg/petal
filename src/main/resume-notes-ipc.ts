// On launch: the newest quit's resume notes, offered once in the reader with each session's "Where it stopped".
// Also every quit's note by session for History, and the "While you were away" read of open tabs.
import fs from 'node:fs/promises';
import path from 'node:path';
import { handle } from './ipc';
import { isSnapshotRun, launchCardsFixture } from './snapshot-mode';
import { captureTab, resumeRoot, SESSIONS_FILE } from './resume-notes';
import { awayEntry, awayOrder, newestUnseen, parseNotedSessions, readNote, STAMP_PATTERN, stampTime, stoppedText } from './resume-notes-text';
import type { AwaySession, ResumeNotesSet } from '../shared/ipc';
import type { TabSessions } from './tab-session';

const SHOWN_FILE = 'last-shown'; // the stamp last offered, so each quit's notes show once

const readText = (file: string): Promise<string | null> => fs.readFile(file, 'utf8').then((text) => text, () => null);

function parseListed(raw: string): ReturnType<typeof parseNotedSessions> {
  try {
    return parseNotedSessions(JSON.parse(raw));
  } catch {
    return []; // a half-written sessions.json lists nothing
  }
}

// The listed rows from sessions.json; older quits without it are read from the notes themselves.
async function readSessions(dir: string, notes: readonly string[]): Promise<ResumeNotesSet['sessions']> {
  const raw = await readText(path.join(dir, SESSIONS_FILE));
  if (raw !== null) {
    return Promise.all(parseListed(raw).map(async ({ title, sessionId, running, file }) =>
      ({ title, sessionId, running, stopped: stoppedText((await readText(path.join(dir, path.basename(file)))) ?? '') })));
  }
  const read = await Promise.all(notes.map(async (file) => {
    const text = (await readText(path.join(dir, file))) ?? '';
    const note = readNote(text);
    return note ? [{ ...note, stopped: stoppedText(text) }] : [];
  }));
  return read.flat();
}

// The newest quit folder not offered before, marked as offered now; null when there is none or it holds no notes.
export async function takeLatest(root = resumeRoot()): Promise<ResumeNotesSet | null> {
  const names = await fs.readdir(root).catch(() => [] as string[]);
  const lastShown = (await readText(path.join(root, SHOWN_FILE)))?.trim() || null;
  const stamp = newestUnseen(names, lastShown);
  if (!stamp) return null;
  await fs.writeFile(path.join(root, SHOWN_FILE), stamp);
  const dir = path.join(root, stamp);
  const notes = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.md') && name !== 'index.md');
  if (!notes.length) return null; // only shells were open: nothing to resume
  return { stamp, when: stampTime(stamp), notes: notes.length, sessions: await readSessions(dir, notes) };
}

// ── Every quit's notes by session, for History's preview ──

const INDEXED_QUITS = 40; // the newest quit folders read; older notes are long out of date
const quitCache = new Map<string, ResumeNotesSet['sessions']>(); // a quit folder never changes once written

export interface SessionNote { stamp: string; when: string; stopped: string }

// Each session's newest note across the recent quits.
export async function notesBySession(root = resumeRoot()): Promise<Map<string, SessionNote>> {
  const found = new Map<string, SessionNote>();
  if (isSnapshotRun()) return found;
  const stamps = (await fs.readdir(root).catch(() => [] as string[])).filter((name) => STAMP_PATTERN.test(name)).sort().reverse().slice(0, INDEXED_QUITS);
  for (const stamp of stamps) {
    const dir = path.join(root, stamp);
    let sessions = quitCache.get(stamp);
    if (!sessions) {
      const notes = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith('.md') && name !== 'index.md');
      sessions = await readSessions(dir, notes);
      quitCache.set(stamp, sessions);
    }
    for (const { sessionId, stopped } of sessions) {
      if (!found.has(sessionId) && stopped) found.set(sessionId, { stamp, when: stampTime(stamp), stopped });
    }
  }
  return found;
}

// ── While you were away: this window's open tabs, read now ──

function awayEntries(sessions: TabSessions, contentsId: number, since: number): AwaySession[] {
  if (isSnapshotRun()) return launchCardsFixture.away ?? [];
  if (!Number.isFinite(since)) return [];
  const entries = [...sessions.values()].filter((tab) => tab.contentsId === contentsId).flatMap((tab) => {
    const entry = awayEntry({ ...captureTab(tab), waitingOnYou: tab.feed.session?.status === 'waiting' }, since);
    return entry ? [{ ...entry, tabId: tab.tabId }] : [];
  });
  return awayOrder(entries);
}

export function registerResumeNotesIpc({ sessions }: { sessions: TabSessions }): void {
  handle('resume-notes:latest', () => (isSnapshotRun() ? null : takeLatest())); // keeps a fake home's quits out of every capture
  handle('resume-notes:away', (event, { since }) => awayEntries(sessions, event.sender.id, Number(since)));
  // The same entry for one tab, with that tab's own since: the ReturnStrip's "You asked" and what landed.
  handle('resume-notes:away-tab', (event, { tabId, since }) => {
    const tab = typeof tabId === 'string' ? sessions.get(`${event.sender.id}:${tabId}`) : undefined;
    const from = Number(since);
    if (!tab || !Number.isFinite(from)) return null;
    const entry = awayEntry({ ...captureTab(tab), waitingOnYou: tab.feed.session?.status === 'waiting' }, from);
    return entry ? { ...entry, tabId: tab.tabId } : null;
  });
}

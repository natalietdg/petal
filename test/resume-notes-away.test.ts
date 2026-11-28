// "While you were away" entries from open tabs, and quit notes read back by session for History.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { awayEntry, awayOrder, noteStillCurrent, stampMs, type ResumeSession } from '../src/main/resume-notes-text';
import { removeTempDirs, tempDir } from './helpers';

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() }, shell: {}, ipcMain: { handle: () => {}, on: () => {} } }));

afterEach(() => removeTempDirs());

const LEFT = Date.parse('2026-11-17T12:00:00Z');
const tab = (over: Partial<ResumeSession & { waitingOnYou: boolean }> = {}) => ({
  title: 'Raised beds', sessionId: 'abc', cwd: '/w', running: false, agent: false, lastActive: '2026-11-17T12:30:00Z',
  lastPrompt: 'plan the raised beds', lastReply: '**Beds planned**\n\n**Doing:** soil maths\n**Next:** order timber', waiting: [], waitingOnYou: false, ...over,
});

describe('awayEntry', () => {
  it('reports her last ask, the reply that landed while away, and the Board’s Doing and Next', () => {
    expect(awayEntry(tab(), LEFT)).toEqual({
      title: 'Raised beds', sessionId: 'abc', state: 'finished', lastAsk: 'plan the raised beds',
      finished: 'Beds planned', doing: 'soil maths', next: 'order timber', needs: null,
    });
  });

  it('says nothing finished when the reply came before she left', () => {
    expect(awayEntry(tab({ lastActive: '2026-11-17T11:00:00Z' }), LEFT)).toMatchObject({ state: 'idle', finished: null });
  });

  it('marks a question on screen as needing her, ahead of anything finished', () => {
    expect(awayEntry(tab({ waitingOnYou: true, running: true }), LEFT)).toMatchObject({ state: 'needs-you', needs: 'Claude is waiting on an answer in this tab.', finished: null });
  });

  it('marks a still-running turn as working', () => {
    expect(awayEntry(tab({ running: true, waiting: ['and the paths?'] }), LEFT)).toMatchObject({ state: 'working', finished: null });
  });

  it('skips shells, Testing agents and sessions with nothing said yet', () => {
    expect(awayEntry(tab({ sessionId: null }), LEFT)).toBeNull();
    expect(awayEntry(tab({ agent: true }), LEFT)).toBeNull();
    expect(awayEntry(tab({ lastPrompt: '', lastReply: '' }), LEFT)).toBeNull();
  });

  it('orders needs-you, finished, working, idle, keeping tab order within each', () => {
    const order = awayOrder([{ state: 'idle', n: 1 }, { state: 'working', n: 2 }, { state: 'needs-you', n: 3 }, { state: 'finished', n: 4 }, { state: 'idle', n: 5 }] as const);
    expect(order.map((e) => e.n)).toEqual([3, 4, 2, 1, 5]);
  });
});

describe('quit notes in History', () => {
  it('keeps a note only while the log has not grown since the quit', () => {
    const at = stampMs('2026-11-17_14-05');
    expect(new Date(at).getHours()).toBe(14);
    expect(noteStillCurrent(at + 60_000, '2026-11-17_14-05')).toBe(true);
    expect(noteStillCurrent(at + 10 * 60_000, '2026-11-17_14-05')).toBe(false);
    expect(Number.isNaN(stampMs('last-shown'))).toBe(true);
  });

  it('indexes each session’s newest note across quits', async () => {
    const root = tempDir('petal-resume-');
    const quit = (stamp: string, rows: { sessionId: string; stopped: string }[]) => {
      const dir = path.join(root, stamp);
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify(rows.map((r) => ({ title: 't', sessionId: r.sessionId, cwd: '/w', running: false, file: `${r.sessionId}.md` }))));
      for (const r of rows) fs.writeFileSync(path.join(dir, `${r.sessionId}.md`), `# t\n\n## Where it stopped\n\n${r.stopped}\n`);
    };
    quit('2026-11-16_09-00', [{ sessionId: 'a', stopped: 'old a' }, { sessionId: 'b', stopped: 'only b' }]);
    quit('2026-11-17_18-30', [{ sessionId: 'a', stopped: 'new a' }]);
    fs.writeFileSync(path.join(root, 'last-shown'), '2026-11-17_18-30');
    const { notesBySession } = await import('../src/main/resume-notes-ipc');
    const notes = await notesBySession(root);
    expect(notes.get('a')).toEqual({ stamp: '2026-11-17_18-30', when: '2026-11-17 18:30', stopped: 'new a' });
    expect(notes.get('b')?.stopped).toBe('only b');
    expect(notes.size).toBe(2);
  });
});

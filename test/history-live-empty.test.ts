// History reads transcripts; the Sessions pill reads live session files. A session with no transcript yet is in one, not the other.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowClaudeFolder, removeTempDirs, tempDir } from './helpers';
import { emptyListText } from '../src/renderer/history-where';

const SESSION = 'bbbbbbbb-0000-4000-8000-000000000001';
const savedEnv = process.env.CLAUDE_CONFIG_DIR;

afterEach(() => {
  if (savedEnv === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = savedEnv;
  removeTempDirs();
  vi.resetModules();
});

describe('History while a session is open but has not replied', () => {
  it('lists nothing, while the live sessions the pill counts include it', async () => {
    allowClaudeFolder();
    const home = tempDir('petal-live-');
    process.env.CLAUDE_CONFIG_DIR = home;
    fs.mkdirSync(path.join(home, 'sessions'), { recursive: true });
    // This test's own pid stands in for the running claude, so the liveness check passes.
    fs.writeFileSync(path.join(home, 'sessions', `${process.pid}.json`), JSON.stringify({ sessionId: SESSION, cwd: '/tmp/a', kind: 'interactive', status: 'idle' }));
    const { liveSessions } = await import('../src/main/sessions-monitor');
    const { listSessions } = await import('../src/main/history');
    expect(liveSessions().map((s) => s.sessionId)).toEqual([SESSION]);
    expect(listSessions(new Set(), home)).toEqual([]);
  });

  it('points at Running now then, and the old line only with nothing open', () => {
    const base = { searching: false, query: false, filtered: false, favorites: false };
    expect(emptyListText({ ...base, liveOpen: true })).toBe('Finished sessions show here. The ones running now are above.');
    expect(emptyListText({ ...base, liveOpen: false })).toBe('No sessions this past week.');
    expect(emptyListText({ ...base, query: true, liveOpen: true })).toBe('No sessions match.');
    expect(emptyListText({ ...base, favorites: true, liveOpen: true })).toBe('Star a session to keep it here.');
  });
});

// Which terminal an outside session runs in: its tty from ps (by the pid in its session file), and the tmux pane on that tty.
// Read-only lookups, cached and refreshed in the background, so the sessions tick never waits on a process.
import { execFile } from 'node:child_process';
import { shellEnv } from './shell-env';
import { isSnapshotRun } from './snapshot-mode';
import type { TerminalWhere } from '../shared/needs-you';

const REFRESH_MS = 30_000; // panes move rarely; a tty never changes for a pid
const TIMEOUT_MS = 2000;

// "ttys004" from `ps -o tty=`; "??" (no terminal) and blanks are null.
export function parseTty(stdout: string): string | null {
  const tty = stdout.trim();
  return tty && !tty.startsWith('?') ? tty : null;
}

// `tmux list-panes -a -F '#{pane_tty} #{pane_id}'` lines to a map of tty name ("ttys004") to pane id ("%3").
export function parsePanes(stdout: string): Map<string, string> {
  const panes = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const match = /^\/dev\/(\S+)\s+(%\d+)$/.exec(line.trim());
    if (match) panes.set(match[1] as string, match[2] as string);
  }
  return panes;
}

const run = (file: string, args: string[]): Promise<string | null> =>
  new Promise((resolve) => execFile(file, args, { env: shellEnv(), timeout: TIMEOUT_MS, encoding: 'utf8' }, (error, stdout) => resolve(error ? null : stdout)));

const ttys = new Map<number, string | null>(); // by pid
let panes = new Map<string, string>();
let panesAt = 0;
let refreshing = false;

async function refresh(pids: readonly number[]): Promise<void> {
  refreshing = true;
  try {
    for (const pid of pids) if (!ttys.has(pid)) ttys.set(pid, parseTty((await run('/bin/ps', ['-o', 'tty=', '-p', String(pid)])) ?? ''));
    for (const pid of ttys.keys()) if (!pids.includes(pid)) ttys.delete(pid);
    if (Date.now() - panesAt > REFRESH_MS) {
      panes = parsePanes((await run('tmux', ['list-panes', '-a', '-F', '#{pane_tty} #{pane_id}'])) ?? ''); // no tmux server: no panes
      panesAt = Date.now();
    }
  } finally {
    refreshing = false;
  }
}

// What is known now for each pid; the next lookup starts in the background. Snapshot runs never run ps or tmux.
export function whereOf(pids: readonly number[]): Map<number, TerminalWhere> {
  if (isSnapshotRun()) return new Map();
  if (!refreshing) void refresh(pids);
  const out = new Map<number, TerminalWhere>();
  for (const pid of pids) {
    const tty = ttys.get(pid);
    if (tty) out.set(pid, { tty, pane: panes.get(tty) ?? null });
  }
  return out;
}

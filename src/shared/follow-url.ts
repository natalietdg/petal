// petal://follow?cwd=<folder>: a terminal asks Petal to follow the live Claude session running in that folder.
export const FOLLOW_SCHEME = 'petal'; // shell: open "petal://follow?cwd=$PWD" (add &terminal=hide for follow-only)
const MAX_PATH = 4096;

export interface FollowRequest {
  cwd: string;
  hideTerminal: boolean; // &terminal=hide: the reader alone while following
}

export const FOLLOW_URL_NOTES = {
  bad: 'Petal didn’t understand that link. Try open "petal://follow?cwd=$PWD" from the folder Claude runs in.',
  noCwd: 'That link names no folder. Add ?cwd= and the folder Claude runs in.',
  notFolder: 'That folder doesn’t exist on this Mac.',
  noSession: 'No Claude session is running in that folder right now. Start claude there, then try again.',
} as const;

// The link's folder and options, or a note saying what is wrong with it. The folder is checked on disk by the caller.
export function parseFollowUrl(raw: string): FollowRequest | { note: string } {
  let url: URL;
  try { url = new URL(raw); } catch { return { note: FOLLOW_URL_NOTES.bad }; }
  if (url.protocol !== `${FOLLOW_SCHEME}:` || url.hostname !== 'follow') return { note: FOLLOW_URL_NOTES.bad };
  const cwd = url.searchParams.get('cwd') ?? '';
  if (!cwd) return { note: FOLLOW_URL_NOTES.noCwd };
  if (!cwd.startsWith('/') || cwd.length > MAX_PATH || cwd.includes('\0')) return { note: FOLLOW_URL_NOTES.notFolder };
  return { cwd: trimSlash(cwd), hideTerminal: url.searchParams.get('terminal') === 'hide' };
}

const trimSlash = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

interface LiveSession { sessionId: string; cwd: string; updatedAt?: number; entrypoint?: string }

// The newest live, non-headless session whose folder is one of the given spellings (as typed, and resolved).
export function sessionInFolder<T extends LiveSession>(live: readonly T[], folders: readonly string[]): T | null {
  const wanted = new Set(folders.map(trimSlash));
  const matches = live.filter((s) => s.entrypoint !== 'sdk-cli' && wanted.has(trimSlash(s.cwd)));
  return matches.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0] ?? null;
}

// The Sessions board's card model: one card per open Claude session, its status, digest, order and filter.
import { codeFenceTracker, newestStatus, type StatusLines } from './status-lines';
import { conclusionGist, type Conclusion } from './conclusion';
import { lastAskOf, newestNext } from './your-move';
import type { SessionSpend } from './session-spend';

export type BoardStatus = 'waiting' | 'working' | 'idle' | 'concluded';
export type BoardFilter = 'all' | 'waiting' | 'working' | 'idle';
export const BOARD_FILTERS: readonly BoardFilter[] = ['all', 'waiting', 'working', 'idle'];

export const STATUS_WORDS: Record<BoardStatus, string> = { waiting: 'Waiting on you', working: 'Working', idle: 'Idle', concluded: 'Concluded' };
export const FILTER_WORDS: Record<BoardFilter, string> = { all: 'All', waiting: 'Waiting', working: 'Working', idle: 'Idle' };

// What a card needs from the newest replies: the headline and the newest Doing / Recommend / Next lines.
export interface ReplyDigest {
  headline: string;
  lines: StatusLines;
  at: number | null; // when the newest reply was written
  ask?: string; // her newest prompt, one line (the same lastAsk the tab and the ReturnStrip show)
  next?: string; // the newest reply's own Next line; an older reply's Next is stale
}

// Main's extra read for a session in another window (the tabs here have it already).
export interface BoardDetail {
  digest: ReplyDigest;
  conclusion: Conclusion | null;
  place: string | null; // "<repo> · <branch>", or the folder outside git
  newTokens?: number | null; // input + cache write + output so far, counted by Petal from the log
}

// Everything one card is built from, wherever the session lives.
export interface BoardSource {
  sessionId: string;
  tabId: string | null; // a tab in this window, or null for a session elsewhere on the Mac
  name: string; // the full shared session title
  place: string;
  repo: string; // the Board heading it groups under (repoGroupOf)
  busy: boolean;
  asking: boolean; // a question or permission prompt on its screen
  updatedAt: number | null;
  digest: ReplyDigest;
  conclusion: Conclusion | null;
  agents: number;
  starred: boolean;
  newTokens?: number | null;
  context?: SessionSpend | null; // how full its context is, from Petal's count of the transcript
  outside?: boolean; // started in another app: clicking follows it read-only
}

export interface BoardCard extends Omit<BoardSource, 'busy' | 'asking' | 'conclusion'> {
  status: BoardStatus;
  conclusion: string | null; // the one line shown when concluded
}

export const EMPTY_DIGEST: ReplyDigest = { headline: '', lines: {}, at: null };

const WHOLE_BOLD = /^\s*(\*\*|__)(.+)\1\s*$/;
const LABELLED = /^\s*(?:[-*+]\s+)?(\*\*|__)[^*_]+?(?::\s*\1|\1\s*:)/; // "**Done:** x" or "**Done**: x": a label, never the headline
const plain = (text: string): string => text.replace(/\*\*|__|==|`/g, '').replace(/^#{1,6}\s+/, '').replace(/\s+/g, ' ').trim();

// The first line that is bold all the way through, outside code; else the first unlabelled line of text.
export function replyHeadline(markdown: string): string {
  const inCode = codeFenceTracker();
  let firstText = '';
  for (const line of markdown.split(/\r?\n/)) {
    if (inCode(line) || !line.trim()) continue;
    const bold = WHOLE_BOLD.exec(line);
    if (bold?.[2] && !bold[2].includes(bold[1] ?? '')) return plain(bold[2]);
    if (!LABELLED.test(line)) firstText ||= plain(line);
  }
  return firstText;
}

const timeOf = (iso: string | null | undefined): number | null => {
  const ms = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(ms) ? null : ms;
};

// Replies newest first: the newest one's headline, and status lines from the newest that has any.
// waiting: her prompts Claude hasn't answered yet, oldest first; the newest of them is her ask.
export function digestReplies(newestFirst: readonly { markdown: string; timestamp?: string | undefined; prompt?: string }[], waiting: readonly { prompt: string }[] = []): ReplyDigest {
  const newest = newestFirst[0];
  const ask = lastAskOf({ waiting, replies: newestFirst.map((r) => ({ prompt: r.prompt ?? '' })) });
  if (!newest) return ask ? { ...EMPTY_DIGEST, ask } : EMPTY_DIGEST;
  const next = newestNext(newestFirst);
  return {
    headline: replyHeadline(newest.markdown),
    lines: newestStatus(newestFirst.map((r) => r.markdown)) ?? {},
    at: timeOf(newest.timestamp),
    ...(ask ? { ask } : {}),
    ...(next ? { next } : {}),
  };
}

// "On it.", "Got it": a reply that only acknowledges, which says nothing on a card.
const ACKNOWLEDGEMENT = /^(on it|ok(ay)?|sure|got it|will do|done|looking( into it)?|working on it|on it now|right away)[.!]?$/i;
export const isAcknowledgement = (headline: string): boolean => ACKNOWLEDGEMENT.test(headline.trim());

// Waiting beats Working (a prompt on screen stops the turn); concluded only while nothing came after the conclude.
export function boardStatus({ busy, asking, conclusion, digest }: Pick<BoardSource, 'busy' | 'asking' | 'conclusion' | 'digest'>): BoardStatus {
  if (asking) return 'waiting';
  if (busy) return 'working';
  const concludedAt = timeOf(conclusion?.at);
  if (conclusion && (digest.at === null || concludedAt === null || digest.at <= concludedAt)) return 'concluded';
  return 'idle';
}

type LiveSession = { sessionId: string; busy: boolean };

// The one set the pill and the Board count: this window's live tabs first (their busy wins), then every other live session.
export function mergeLive(tabSessions: readonly LiveSession[], live: readonly LiveSession[], hidden: ReadonlySet<string> = new Set()): LiveSession[] {
  const seen = new Set<string>();
  return [...tabSessions, ...live].filter((s) => {
    if (seen.has(s.sessionId) || hidden.has(s.sessionId)) return false;
    seen.add(s.sessionId);
    return true;
  });
}

// Open, waiting on her and busy, counted the way Board cards are: waiting beats busy.
export function sessionTally(sessions: readonly LiveSession[], isWaiting: (sessionId: string) => boolean): { total: number; waiting: number; busy: number } {
  const waiting = sessions.filter((s) => isWaiting(s.sessionId)).length;
  const busy = sessions.filter((s) => s.busy && !isWaiting(s.sessionId)).length;
  return { total: sessions.length, waiting, busy };
}

export function toCard(source: BoardSource): BoardCard {
  const status = boardStatus(source);
  const { busy: _busy, asking: _asking, conclusion, ...rest } = source;
  return { ...rest, status, conclusion: status === 'concluded' && conclusion ? conclusionGist(conclusion) : null };
}

const RANK: Record<BoardStatus, number> = { waiting: 0, working: 1, idle: 2, concluded: 3 };

// Waiting first, then Working, then Idle and Concluded; most recent first inside each.
export const sortCards = (cards: readonly BoardCard[]): BoardCard[] =>
  [...cards].sort((a, b) => RANK[a.status] - RANK[b.status] || (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.name.localeCompare(b.name));

// Idle takes concluded sessions too: nothing is running in either.
export function matchesFilter(card: BoardCard, filter: BoardFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'idle') return card.status === 'idle' || card.status === 'concluded';
  return card.status === filter;
}

export const filterCards = (cards: readonly BoardCard[], filter: BoardFilter): BoardCard[] => cards.filter((c) => matchesFilter(c, filter));

export const HOME_GROUP = 'Home';
const HOME_CWD = '~'; // the Sessions rows' short cwd for her home folder
const NO_FOLDER_GROUP = 'Other';

// The repo a card groups under: home-folder sessions under Home, else the repo or folder name from "<repo> · <branch>".
export function repoGroupOf(place: string, cwd: string | null | undefined): string {
  if (cwd === HOME_CWD) return HOME_GROUP;
  return place.split(' · ')[0]?.trim() || NO_FOLDER_GROUP;
}

export interface RepoGroup {
  repo: string;
  cards: BoardCard[]; // in sortCards order: Waiting first inside the repo
  latest: number | null; // the group's most recent activity
}

// One group per repo, newest activity first; ties by name.
export function groupByRepo(cards: readonly BoardCard[]): RepoGroup[] {
  const byRepo = new Map<string, BoardCard[]>();
  for (const card of cards) byRepo.set(card.repo, [...(byRepo.get(card.repo) ?? []), card]);
  return [...byRepo]
    .map(([repo, members]) => ({ repo, cards: sortCards(members), latest: lastUpdate(...members.map((c) => c.updatedAt)) }))
    .sort((a, b) => (b.latest ?? 0) - (a.latest ?? 0) || a.repo.localeCompare(b.repo));
}

export type BoardSection = { kind: 'waiting' } | ({ kind: 'repo' } & RepoGroup) | { kind: 'headless' };

// The Board top to bottom: the Waiting on you lane, the repo groups, then Headless runs last.
export function boardSections({ cards, waiting, headless }: { cards: readonly BoardCard[]; waiting: boolean; headless: boolean }): BoardSection[] {
  const repos = groupByRepo(cards).map((group): BoardSection => ({ kind: 'repo', ...group }));
  return [...(waiting ? [{ kind: 'waiting' } as const] : []), ...repos, ...(headless ? [{ kind: 'headless' } as const] : [])];
}

// The newer of the session file's update and its newest reply.
export const lastUpdate = (...times: (number | null | undefined)[]): number | null =>
  times.reduce<number | null>((max, t) => (t && (!max || t > max) ? t : max), null);

export const IDLE_FOLD_MS = 30 * 60_000; // idle this long with nothing next: folded into "N idle · show"
const NOTHING_NEXT = /^(nothing( pending| next)?|none|n\/a|-+)\.?$/i;

// A card she can stop looking at: idle or concluded for over 30 minutes, with no Next line still pending.
export function foldsIdle(card: Pick<BoardCard, 'status' | 'updatedAt' | 'digest'>, now: number): boolean {
  if (card.status !== 'idle' && card.status !== 'concluded') return false;
  if (card.updatedAt === null || now - card.updatedAt <= IDLE_FOLD_MS) return false;
  const next = card.digest.lines.next?.trim() ?? '';
  return !next || NOTHING_NEXT.test(next);
}

// A repo group's cards, split into the ones shown and the ones folded away.
export function foldIdle<T extends Pick<BoardCard, 'status' | 'updatedAt' | 'digest'>>(cards: readonly T[], now: number): { shown: T[]; folded: T[] } {
  return { shown: cards.filter((c) => !foldsIdle(c, now)), folded: cards.filter((c) => foldsIdle(c, now)) };
}

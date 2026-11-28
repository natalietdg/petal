// What Petal opens on launch and after a long break: her waiting asks from the last day, else the Board at its top.
import { needsAttention, type Need } from './needs-you';

export const START_RECENT_MS = 24 * 60 * 60_000; // older asks stay on the Board but don't pull her to the list
export type StartScreen = 'waiting' | 'board';

// An ask that needs her and began within the day; one with no known start never counts.
export const isRecentAsk = (need: Need, now: number): boolean =>
  needsAttention(need) && need.since !== null && now - need.since <= START_RECENT_MS;

export const recentAsks = (needs: readonly Need[], now: number): Need[] => needs.filter((need) => isRecentAsk(need, now));

export const startScreen = (needs: readonly Need[], now: number): StartScreen => (recentAsks(needs, now).length ? 'waiting' : 'board');

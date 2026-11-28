// The reader's busy line with how long Claude has been at it: "Claude is writing… 3m", minutes only, no seconds ticking.

const MINUTE_MS = 60_000;
const MAX_MINUTES = 24 * 60; // a start over a day old is a stale prompt time, not a running turn

// Under a minute, over a day, or no known start: no clock. Past an hour: "1h 5m".
export function busyLineText(since: number | null, now = Date.now()): string {
  const base = 'Claude is writing…';
  if (since === null || !Number.isFinite(since)) return base;
  const minutes = Math.floor((now - since) / MINUTE_MS);
  if (minutes < 1 || minutes >= MAX_MINUTES) return base;
  const hours = Math.floor(minutes / 60);
  return `${base} ${hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`}`;
}

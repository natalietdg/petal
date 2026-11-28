// Tokens Petal's own `claude -p` calls used (Library, reviewer, checks), kept a week in <userData>/background-usage.json.
// Those calls run with --no-session-persistence, so no transcript holds them; the usage meter reads them from here.
import path from 'node:path';
import { app } from 'electron';
import { readJsonOrSetAside, writeJsonAtomic } from './atomic-file';
import { usageOfReply } from '../shared/library-cost';
import { OTHER_FEATURE, WEEK_MS, type UsagePoint } from '../shared/usage';

const fileOf = (dir: string) => path.join(dir, 'background-usage.json');
const defaultDir = () => app.getPath('userData');

const isPoint = (value: unknown): value is UsagePoint => {
  const p = value as UsagePoint | null;
  return Boolean(p && typeof p.at === 'number' && p.usage && typeof p.usage.input === 'number' && typeof p.usage.output === 'number'
    && typeof p.usage.cacheRead === 'number' && typeof p.usage.cacheWrite === 'number');
};

export function backgroundPoints(dir = defaultDir(), now = Date.now()): UsagePoint[] {
  const data = readJsonOrSetAside(fileOf(dir));
  return Array.isArray(data)
    ? data.filter(isPoint).filter((p) => p.at > now - WEEK_MS)
      .map((p) => ({ at: p.at, usage: p.usage, feature: typeof p.feature === 'string' && p.feature ? p.feature.slice(0, 40) : OTHER_FEATURE }))
    : [];
}

// Never throws: a count that can't be saved must not fail the call it counts. feature: the Petal feature that made the call.
export function recordBackgroundUsage(stdout: string, feature: string, { dir = defaultDir(), now = Date.now() } = {}): void {
  const usage = usageOfReply(stdout);
  if (!usage) return;
  try {
    writeJsonAtomic(fileOf(dir), [...backgroundPoints(dir, now), { at: now, usage, feature }]);
  } catch (error) {
    console.warn('[petal] could not save a background call’s tokens:', error);
  }
}

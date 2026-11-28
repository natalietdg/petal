// Board's pipeline after Review, kept across restarts in Petal's own userData (never ~/.claude, never the repo):
// her one-click marks per session and branch, Petal's own merges, and the branches git has seen ahead of the default.
// Release-tag patterns are per repo, in that repo's Petal folder (~/.petal/repos/<key>/release-tags.json).
import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { readJsonOrSetAside, writeFileDurable, writeJsonAtomic } from './atomic-file';
import { prepareRepoDir, repoDir } from './petal-home';
import { DEFAULT_TAG_PATTERNS, isMarkStage, parseTagPatterns, type MarkStage } from '../shared/board-stages';

export interface StoredMark { stage: MarkStage; at: number }
export interface StoredMerge { at: number; into: string; branch: string; repo: string; head: string }

interface PipelineFile {
  marks: Record<string, StoredMark>; // "<sessionId>|<branch>"
  merges: Record<string, StoredMerge>; // by session: Petal's Merge and remove worktree
  seenAhead: Record<string, string>; // "<repo>|<branch>" -> a head git saw ahead of the default branch
}

const SEEN_KEEP = 500;
const TAGS_FILE = 'release-tags.json';

export const pipelineFile = (): string => path.join(app.getPath('userData'), 'pipeline.json');
export const markKey = (sessionId: string, branch: string | null): string => `${sessionId}|${branch ?? ''}`;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function read(): PipelineFile {
  const raw = readJsonOrSetAside(pipelineFile());
  const data = isRecord(raw) ? raw : {};
  const marks = isRecord(data.marks) ? Object.fromEntries(Object.entries(data.marks).filter(([, m]) => isRecord(m) && isMarkStage(m.stage) && typeof m.at === 'number')) as Record<string, StoredMark> : {};
  const merges = isRecord(data.merges) ? Object.fromEntries(Object.entries(data.merges).filter(([, m]) => isRecord(m) && typeof m.at === 'number' && typeof m.into === 'string' && typeof m.branch === 'string' && typeof m.repo === 'string' && typeof m.head === 'string')) as Record<string, StoredMerge> : {};
  const seenAhead = isRecord(data.seenAhead) ? Object.fromEntries(Object.entries(data.seenAhead).filter(([, head]) => typeof head === 'string')) as Record<string, string> : {};
  return { marks, merges, seenAhead };
}

const write = (data: PipelineFile): void => writeJsonAtomic(pipelineFile(), data);

export const markOf = (sessionId: string, branch: string | null): StoredMark | null => read().marks[markKey(sessionId, branch)] ?? null;

// A mark, or null to undo it; git's own signals stay either way.
export function setMark(sessionId: string, branch: string | null, stage: MarkStage | null, now = Date.now()): StoredMark | null {
  const data = read();
  const key = markKey(sessionId, branch);
  if (stage) data.marks[key] = { stage, at: now };
  else delete data.marks[key];
  write(data);
  return data.marks[key] ?? null;
}

export const mergeOf = (sessionId: string): StoredMerge | null => read().merges[sessionId] ?? null;
export const mergedSessions = (): string[] => Object.keys(read().merges);

export function recordMerge(sessionId: string, merge: StoredMerge): void {
  const data = read();
  data.merges[sessionId] = merge;
  write(data);
}

const seenKey = (repo: string, branch: string): string => `${repo}|${branch}`;
export const wasSeenAhead = (repo: string, branch: string): boolean => Boolean(read().seenAhead[seenKey(repo, branch)]);

// Remembers a branch that had commits of its own, so a later fast-forward merge still reads as merged, not as a fresh branch.
export function noteAhead(repo: string, branch: string, head: string): void {
  const data = read();
  const key = seenKey(repo, branch);
  if (data.seenAhead[key] === head) return;
  delete data.seenAhead[key];
  data.seenAhead[key] = head;
  const keys = Object.keys(data.seenAhead);
  for (const old of keys.slice(0, Math.max(0, keys.length - SEEN_KEEP))) delete data.seenAhead[old];
  write(data);
}

// ---- Per repo: which tags are releases.
const tagsFile = (repo: string): string => path.join(repoDir(repo), TAGS_FILE);

export function tagPatterns(repo: string): string[] {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(tagsFile(repo), 'utf8'));
    if (Array.isArray(raw)) return parseTagPatterns(raw.filter((p): p is string => typeof p === 'string').join(','));
  } catch { /* none saved: the defaults */ }
  return [...DEFAULT_TAG_PATTERNS];
}

// Empty text puts the defaults back.
export function setTagPatterns(repo: string, text: string): string[] {
  const patterns = parseTagPatterns(text);
  const within = prepareRepoDir(repo);
  if (patterns.length) writeFileDurable(tagsFile(repo), `${JSON.stringify(patterns, null, 2)}\n`, undefined, { within });
  else fs.rmSync(tagsFile(repo), { force: true });
  return tagPatterns(repo);
}

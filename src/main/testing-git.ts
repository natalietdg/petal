// Git facts for test runs, read off the main thread: the commit a run ran on, and the test files it changed since the run
// before. Changed files keep their before and after text in Petal's runs folder, so the diff shown later is exact.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tryGitAsync } from './git-async';
import { readJsonOrSetAside, writeFileDurable, writeJsonAtomic } from './atomic-file';
import { isSnapshotRun, testingFixture } from './snapshot-mode';
import { runsDir } from './testing-store';
import { isTestConfig, isTestPath } from '../shared/test-lock';
import type { RunCommit } from '../shared/testing';
import type { TestFileChange } from '../shared/testing-trust';

const RECENT_MS = 2 * 60 * 1000; // a Claude call this fresh still finds the tree as it ran
const FILES_CAP = 40; // changed test files kept per run
const FILE_BYTES = 512 * 1024;
const WALK_CAP = 2000;

// HEAD and whether the tree has uncommitted changes; null outside git.
export async function headOf(root: string): Promise<RunCommit | null> {
  if (isSnapshotRun()) return testingFixture.commit;
  const sha = await tryGitAsync(root, ['rev-parse', 'HEAD']);
  if (!sha) return null;
  const status = await tryGitAsync(root, ['status', '--porcelain']);
  return { sha, dirty: status === null ? null : status.length > 0 };
}

// The commit a Claude call ran on: HEAD then, and the tree's state only when the call just ended.
export async function commitAt(root: string, at: number, now = Date.now()): Promise<RunCommit | null> {
  if (isSnapshotRun()) return testingFixture.commit;
  if (now - at < RECENT_MS) return headOf(root);
  const sha = await tryGitAsync(root, ['rev-list', '-1', `--before=@${Math.ceil(at / 1000)}`, 'HEAD']);
  return sha ? { sha, dirty: null } : null;
}

const isTest = (rel: string): boolean => isTestPath(rel) && !isTestConfig(rel) && !rel.startsWith('.petal/');
const lines = (text: string | null): string[] => (text ? text.split('\n').map((l) => l.trim()).filter(Boolean) : []);
const sha256 = (text: string): string => crypto.createHash('sha256').update(text).digest('hex');

const readText = (file: string): string | null => {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && stat.size <= FILE_BYTES ? fs.readFileSync(file, 'utf8') : null;
  } catch {
    return null;
  }
};

// Repo test files changed between two commits, plus the working tree when the newer run had edits.
async function repoChanges(root: string, from: RunCommit, to: RunCommit): Promise<TestFileChange[]> {
  const names = new Set<string>();
  if (from.sha !== to.sha) for (const f of lines(await tryGitAsync(root, ['diff', '--name-only', from.sha, to.sha]))) names.add(f);
  if (to.dirty !== false) {
    for (const f of lines(await tryGitAsync(root, ['diff', '--name-only', 'HEAD']))) names.add(f);
    for (const f of lines(await tryGitAsync(root, ['ls-files', '--others', '--exclude-standard']))) names.add(f);
  }
  const files = [...names].filter(isTest).sort().slice(0, FILES_CAP);
  const out: TestFileChange[] = [];
  for (const file of files) {
    const before = await tryGitAsync(root, ['show', `${from.sha}:${file}`]);
    const after = to.dirty !== false ? readText(path.join(root, file)) : await tryGitAsync(root, ['show', `${to.sha}:${file}`]);
    if (before !== after) out.push({ file, before, after });
  }
  return out;
}

// ---- Tests kept in Petal's suite folder are outside git: each run records their hashes, and changed ones their text.
const hashesFile = (root: string, runId: string): string => path.join(runsDir(root), 'test-hashes', `${runId}.json`);
const changesFile = (root: string, runId: string): string => path.join(runsDir(root), 'test-changes', `${runId}.json`);
const blobFile = (root: string, hash: string): string => path.join(runsDir(root), 'test-blobs', hash);

function suiteTestFiles(dir: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (!dir) return out;
  const walk = (folder: string, prefix: string): void => {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.size >= WALK_CAP || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const rel = `${prefix}${e.name}`;
      if (e.isDirectory()) walk(path.join(folder, e.name), `${rel}/`);
      else if (e.isFile()) { const text = readText(path.join(folder, e.name)); if (text !== null) out.set(rel, text); }
    }
  };
  walk(path.join(dir, 'tests'), 'tests/');
  return out;
}

const readHashes = (root: string, runId: string): Record<string, string> | null => {
  if (!fs.existsSync(hashesFile(root, runId))) return null;
  const raw = readJsonOrSetAside(hashesFile(root, runId));
  return raw && typeof raw === 'object' ? raw as Record<string, string> : null;
};

function keepBlob(root: string, text: string | null): string | null {
  if (text === null) return null;
  const hash = sha256(text);
  const file = blobFile(root, hash);
  if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); writeFileDurable(file, text); }
  return hash;
}
const blob = (root: string, hash: string | null): string | null => (hash ? readText(blobFile(root, hash)) : null);

function suiteChanges(root: string, runId: string, prevId: string | null, suiteDir: string | null): TestFileChange[] {
  const now = suiteTestFiles(suiteDir);
  const hashes = Object.fromEntries([...now].map(([rel, text]) => [rel, keepBlob(root, text) as string]));
  fs.mkdirSync(path.dirname(hashesFile(root, runId)), { recursive: true });
  writeJsonAtomic(hashesFile(root, runId), hashes);
  const before = prevId ? readHashes(root, prevId) : null;
  if (!before) return []; // the first run with hashes: nothing to compare yet
  const files = [...new Set([...Object.keys(before), ...Object.keys(hashes)])].filter((rel) => before[rel] !== hashes[rel]).sort().slice(0, FILES_CAP);
  return files.map((rel) => ({ file: `${path.basename(suiteDir ?? '')}/${rel}`, before: blob(root, before[rel] ?? null), after: now.get(rel) ?? null }));
}

// The test files changed since the run before, kept with their text for the diff. Empty when there is nothing to compare.
export async function recordTestChanges(root: string, runId: string, commit: RunCommit | undefined, prev: { id: string; commit?: RunCommit } | null, suiteDir: string | null): Promise<TestFileChange[]> {
  const repo = commit && prev?.commit ? await repoChanges(root, prev.commit, commit) : [];
  const suite = suiteChanges(root, runId, prev?.id ?? null, suiteDir);
  const changes = [...repo, ...suite];
  if (changes.length) saveTestChanges(root, runId, changes);
  return changes;
}

// The changed files' text, kept by hash so the diff shown later is exactly what the run saw.
export function saveTestChanges(root: string, runId: string, changes: readonly TestFileChange[]): void {
  fs.mkdirSync(path.dirname(changesFile(root, runId)), { recursive: true });
  writeJsonAtomic(changesFile(root, runId), changes.map((c) => ({ file: c.file, before: keepBlob(root, c.before), after: keepBlob(root, c.after) })));
}

// A run's changed test files with their text, for the diff viewer.
export function readTestChanges(root: string, runId: string): TestFileChange[] {
  const file = changesFile(root, runId);
  if (!fs.existsSync(file)) return [];
  const raw = readJsonOrSetAside(file);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((c: { file?: unknown; before?: unknown; after?: unknown }) => (typeof c.file === 'string'
    ? [{ file: c.file, before: blob(root, typeof c.before === 'string' ? c.before : null), after: blob(root, typeof c.after === 'string' ? c.after : null) }] : []));
}

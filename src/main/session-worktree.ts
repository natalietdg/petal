// A new worktree for an interactive session: ~/.petal/worktrees/<repoKey>/<name> on a new branch from main (#601, #838).
import fs from 'node:fs';
import path from 'node:path';
import { worktreesRoot } from './factory-jobs-store';
import { gitAsync, mainBranchOfAsync, tryGitAsync } from './git-async';
import { worktreeBranch } from '../shared/session-worktree';

const WORKTREE_ADD_TIMEOUT_MS = 120_000; // checking out a big repo takes a while

// ---- .worktreeinclude: gitignored files a fresh checkout needs (.env and the like), copied from the main checkout

export const INCLUDE_FILE = '.worktreeinclude';
const MAX_INCLUDED_FILES = 10_000; // a listed node_modules still finishes; the rest is left for an install
const GLOB_CHARS = /[*?]/;

const lstatOf = (file: string): fs.Stats | null => fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
const namesIn = (dir: string): string[] => { try { return fs.readdirSync(dir); } catch { return []; } };
const segmentPattern = (segment: string): RegExp =>
  new RegExp(`^${segment.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

// Repo-relative paths one line names. Plain paths and * ? globs per folder; `..`, `**`, `!` and symlinks name nothing.
export function includedPaths(repo: string, line: string): string[] {
  const pattern = line.trim().replace(/^\/+/, '').replace(/\/+$/, '');
  if (!pattern || pattern.startsWith('#') || pattern.startsWith('!')) return [];
  const segments = pattern.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('**'))) return [];
  let found = [''];
  for (const segment of segments) {
    const matches = GLOB_CHARS.test(segment) ? segmentPattern(segment) : null;
    found = found.flatMap((rel) => {
      const names = matches ? namesIn(path.join(repo, rel)).filter((n) => matches.test(n)) : [segment];
      return names
        .filter((name) => name !== '.git')
        .map((name) => (rel ? `${rel}/${name}` : name))
        .filter((child) => { const stat = lstatOf(path.join(repo, child)); return stat !== null && !stat.isSymbolicLink(); });
    });
  }
  return found;
}

const lstatAsync = async (file: string): Promise<fs.Stats | null> => { try { return await fs.promises.lstat(file); } catch { return null; } };
const namesInAsync = async (dir: string): Promise<string[]> => { try { return await fs.promises.readdir(dir); } catch { return []; } };

// Copies a file or folder that isn't there yet; symlinks are skipped, nothing already in the worktree is replaced.
async function copyMissing(from: string, to: string, budget: { left: number }): Promise<void> {
  const stat = await lstatAsync(from);
  if (!stat || stat.isSymbolicLink() || budget.left <= 0) return;
  const there = await lstatAsync(to);
  if (there?.isSymbolicLink()) return; // a tracked symlink in the worktree never leads a copy outside it
  if (stat.isDirectory()) {
    await fs.promises.mkdir(to, { recursive: true });
    for (const name of await namesInAsync(from)) await copyMissing(path.join(from, name), path.join(to, name), budget);
    return;
  }
  if (!stat.isFile() || there) return;
  await fs.promises.mkdir(path.dirname(to), { recursive: true });
  await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL); // EXCL: a file that appeared meanwhile still wins
  budget.left -= 1;
}

// True when a folder between the worktree and rel is a symlink, so writing there could land outside it.
async function symlinkAbove(root: string, rel: string): Promise<boolean> {
  const parents = rel.split('/').slice(0, -1);
  for (let i = 1; i <= parents.length; i += 1) {
    if ((await lstatAsync(path.join(root, ...parents.slice(0, i))))?.isSymbolicLink()) return true;
  }
  return false;
}

// What .worktreeinclude at the main checkout lists, copied into the new worktree. Returns the paths it named.
export async function copyWorktreeIncludes(repo: string, worktree: string, maxFiles = MAX_INCLUDED_FILES): Promise<string[]> {
  const list = path.join(repo, INCLUDE_FILE);
  const stat = await lstatAsync(list);
  if (!stat?.isFile()) return [];
  const named = [...new Set((await fs.promises.readFile(list, 'utf8')).split('\n').flatMap((line) => includedPaths(repo, line)))];
  const budget = { left: maxFiles };
  for (const rel of named) {
    if (await symlinkAbove(worktree, rel)) continue;
    try { await copyMissing(path.join(repo, rel), path.join(worktree, rel), budget); } catch { /* one unreadable file never stops the rest */ }
  }
  return named;
}

// The folder to start Claude in, or a note saying why there is none.
export async function createSessionWorktree(cwd: string, name: string): Promise<{ cwd: string } | { note: string }> {
  const top = await tryGitAsync(cwd, ['rev-parse', '--show-toplevel']);
  if (!top) return { note: 'A new worktree needs a git repo. Pick a repo, or untick New worktree.' };
  const common = await tryGitAsync(top, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  const repo = common ? path.dirname(common) : top; // from inside a worktree, branch off the main checkout
  const folder = path.join(worktreesRoot(repo), name);
  const branch = worktreeBranch(name);
  if (fs.existsSync(folder)) return { note: `A worktree named ${name} already exists. Pick another name.` };
  if (await tryGitAsync(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])) return { note: `The branch ${branch} already exists. Pick another name.` };
  await fs.promises.mkdir(path.dirname(folder), { recursive: true });
  try {
    await gitAsync(repo, ['worktree', 'add', '-b', branch, '--', folder, await mainBranchOfAsync(repo)], WORKTREE_ADD_TIMEOUT_MS);
  } catch (error) {
    return { note: `Couldn’t make the worktree: ${(error as Error).message.split('\n')[0]}` };
  }
  await copyWorktreeIncludes(repo, folder);
  return { cwd: folder };
}

// "<repo> · <branch>" for a Claude session's cwd, shown at the top of the reader. Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { branchFromHead, gitDirFromPointer } from './repo-scan';

// The git dir for a folder that has a .git folder or a .git pointer file, else null.
function gitDirAt(dir: string): string | null {
  const dotGit = path.join(dir, '.git');
  try {
    return fs.statSync(dotGit).isDirectory() ? dotGit : gitDirFromPointer(dir, fs.readFileSync(dotGit, 'utf8'));
  } catch {
    return null;
  }
}

const readHead = (gitDir: string): string => {
  try {
    return fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8');
  } catch {
    return '';
  }
};

// A linked worktree's git dir is <main>/.git/worktrees/<name>: it is named after <main>, so the Board groups it with its repo.
const LINKED_WORKTREE = /[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/;
const repoNameOf = (dir: string, gitDir: string): string =>
  LINKED_WORKTREE.test(gitDir) ? path.basename(path.dirname(path.dirname(path.dirname(path.resolve(gitDir))))) : path.basename(dir);

// Walks up from cwd to the git toplevel; outside git it is just the folder's name.
function repoAt(cwd: string): { name: string; gitDir: string | null } {
  const start = path.resolve(cwd);
  for (let dir = start; ; dir = path.dirname(dir)) {
    const gitDir = gitDirAt(dir);
    if (gitDir) return { name: repoNameOf(dir, gitDir), gitDir };
    if (path.dirname(dir) === dir) return { name: path.basename(start) || start, gitDir: null };
  }
}

export function repoLabel(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  const { name, gitDir } = repoAt(cwd);
  const branch = gitDir ? branchFromHead(readHead(gitDir)) : null;
  return branch ? `${name} · ${branch}` : name;
}

// The repo's name alone (a linked worktree counts as its main repo); the folder's name outside git.
export const repoName = (cwd: string | null | undefined): string | null => (cwd ? repoAt(cwd).name : null);

// The git toplevel at or above cwd (a worktree's own folder), or null outside git.
export function repoRoot(cwd: string | null | undefined): string | null {
  if (!cwd) return null;
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    if (gitDirAt(dir)) return dir;
    if (path.dirname(dir) === dir) return null;
  }
}

// The main checkout cwd belongs to: a linked worktree's git dir names it in `commondir`. Worktrees of one repo share it.
export function mainRepoRoot(cwd: string | null | undefined): string | null {
  const root = repoRoot(cwd);
  const gitDir = root ? gitDirAt(root) : null;
  if (!root || !gitDir) return null;
  let main = root;
  try {
    const common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    if (path.basename(common) === '.git') main = path.dirname(common); // a bare repo's worktrees keep their own folder
  } catch { /* no commondir: a plain checkout */ }
  try { return fs.realpathSync(main); } catch { return main; }
}

// The branch checked out at cwd's repo, or null outside git (or on an unreadable HEAD).
export function repoBranch(cwd: string | null | undefined): string | null {
  const root = repoRoot(cwd);
  const gitDir = root ? gitDirAt(root) : null;
  return gitDir ? branchFromHead(readHead(gitDir)) : null;
}

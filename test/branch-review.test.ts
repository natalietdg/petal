// Worktrees across sessions, against temp repos only: clash matching, .worktreeinclude, Ready to review, Merge and remove.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { copyWorktreeIncludes, createSessionWorktree, includedPaths } from '../src/main/session-worktree';
import { mainRepoRoot, repoRoot } from '../src/main/repo-label';
import { branchDiff, branchReview, finishWorktree, setReviewed } from '../src/main/branch-review';
import { findClashes } from '../src/shared/file-clash';
import { baseFromReflog, diffMarkdown, parseNumstat, reviewSummary } from '../src/shared/branch-review';
import { removeTempDirs, tempDir, useTempUserData } from './helpers';

const sh = (cwd: string, ...args: string[]): string => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
let repo: string;

const commit = (cwd: string, file: string, text: string, message = `edit ${file}`): void => {
  fs.mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(cwd, file), text);
  sh(cwd, 'add', file);
  sh(cwd, 'commit', '-q', '-m', message);
};
const worktree = async (name: string): Promise<string> => ((await createSessionWorktree(repo, name)) as { cwd: string }).cwd;

beforeEach(() => {
  useTempUserData();
  repo = fs.realpathSync(tempDir('petal-review-repo-'));
  sh(repo, 'init', '-q', '-b', 'main');
  sh(repo, 'config', 'user.email', 'test@example.invalid');
  sh(repo, 'config', 'user.name', 'Test');
  sh(repo, 'config', 'commit.gpgsign', 'false');
  commit(repo, 'a.txt', 'one\n', 'start');
});
afterEach(removeTempDirs);

describe('clashes across worktrees of one repo', () => {
  it('resolves each worktree to its main checkout and matches repo-relative paths', async () => {
    const one = await worktree('one');
    const two = await worktree('two');
    expect(repoRoot(one)).toBe(one); // the toplevel stays the worktree's own folder
    expect(mainRepoRoot(one)).toBe(repo);
    expect(mainRepoRoot(path.join(two, '.'))).toBe(repo);
    expect(mainRepoRoot(repo)).toBe(repo);
    expect(mainRepoRoot(tempDir())).toBeNull();
    const now = Date.now();
    const sessions = [
      { sessionId: 'A', name: 'Alpha', root: one, repo: mainRepoRoot(one), edits: [{ file: path.join(one, 'src/auth.ts'), at: now - 1000 }] },
      { sessionId: 'B', name: 'Beta', root: two, repo: mainRepoRoot(two), edits: [{ file: path.join(two, 'src/auth.ts'), at: now }] },
    ];
    expect(findClashes(sessions, now).get('A')).toMatchObject([{ file: 'src/auth.ts', otherSessionId: 'B', otherName: 'Beta', at: now }]);
    expect(findClashes(sessions, now).get('B')?.[0]?.otherName).toBe('Alpha');
    // Without the main checkout they stay apart, as before.
    expect(findClashes(sessions.map((s) => ({ ...s, repo: undefined })), now).size).toBe(0);
  });
});

describe('.worktreeinclude', () => {
  it('copies listed gitignored files and globs into a new worktree, never .. or symlinks, never over a file', async () => {
    fs.writeFileSync(path.join(repo, '.gitignore'), '.env*\nconfig/local.json\nsecrets/\n');
    fs.writeFileSync(path.join(repo, '.env'), 'A=1\n');
    fs.writeFileSync(path.join(repo, '.env.local'), 'B=2\n');
    fs.mkdirSync(path.join(repo, 'config'));
    fs.writeFileSync(path.join(repo, 'config/local.json'), '{}\n');
    const outside = tempDir('petal-review-outside-');
    fs.writeFileSync(path.join(outside, 'stolen'), 'x');
    fs.symlinkSync(outside, path.join(repo, 'secrets'));
    fs.writeFileSync(path.join(repo, '.worktreeinclude'), '# env\n.env*\n/config/local.json\n../outside\nsecrets\nsecrets/stolen\na.txt\n');
    commit(repo, '.gitignore', fs.readFileSync(path.join(repo, '.gitignore'), 'utf8'));
    const cwd = await worktree('with-env');
    expect(fs.readFileSync(path.join(cwd, '.env'), 'utf8')).toBe('A=1\n');
    expect(fs.readFileSync(path.join(cwd, '.env.local'), 'utf8')).toBe('B=2\n');
    expect(fs.readFileSync(path.join(cwd, 'config/local.json'), 'utf8')).toBe('{}\n');
    expect(fs.existsSync(path.join(cwd, 'secrets'))).toBe(false);
    expect(fs.readFileSync(path.join(cwd, 'a.txt'), 'utf8')).toBe('one\n'); // the tracked copy, untouched
    expect(includedPaths(repo, '../outside')).toEqual([]);
    expect(includedPaths(repo, 'secrets/stolen')).toEqual([]);
    expect(includedPaths(repo, '**/.env')).toEqual([]);
    expect(includedPaths(repo, '.env*').sort()).toEqual(['.env', '.env.local']);
    expect(await copyWorktreeIncludes(tempDir(), cwd)).toEqual([]); // no list, nothing copied
  });
});

describe('.worktreeinclude under async copy', () => {
  it('stops at the file cap, never overwrites, and never follows a symlink in the worktree', async () => {
    fs.mkdirSync(path.join(repo, 'cache'));
    for (const n of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(repo, 'cache', `f${n}.txt`), `main ${n}\n`);
    fs.mkdirSync(path.join(repo, 'conf'));
    fs.writeFileSync(path.join(repo, 'conf', 'x.json'), 'main\n');
    fs.writeFileSync(path.join(repo, '.worktreeinclude'), 'cache\nconf/x.json\n');
    const into = tempDir('petal-include-into-');
    fs.mkdirSync(path.join(into, 'cache'));
    fs.writeFileSync(path.join(into, 'cache', 'f1.txt'), 'mine\n');
    const outside = tempDir('petal-include-outside-');
    fs.symlinkSync(outside, path.join(into, 'conf'));
    expect(await copyWorktreeIncludes(repo, into, 2)).toEqual(['cache', 'conf/x.json']);
    expect(fs.readFileSync(path.join(into, 'cache', 'f1.txt'), 'utf8')).toBe('mine\n'); // her copy stays
    expect(fs.readdirSync(path.join(into, 'cache')).length).toBe(3); // f1 kept, then two copied, then the cap
    expect(fs.readdirSync(outside)).toEqual([]); // conf is a symlink: nothing written through it
  });
});

describe('Ready to review', () => {
  it('shows a finished branch against the branch it came from, with files and a Reviewed tick keyed by HEAD', async () => {
    const cwd = await worktree('feature');
    expect(await branchReview(cwd)).toMatchObject({ branch: 'petal/feature', base: 'main', ahead: 0, files: [], worktree: true });
    commit(cwd, 'src/b.ts', 'one\ntwo\n');
    commit(cwd, 'a.txt', 'changed\n');
    const review = await branchReview(cwd);
    expect(review).toMatchObject({ cwd: fs.realpathSync(cwd), repo, ahead: 2, reviewed: false, mergeBlocked: null });
    sh(repo, 'checkout', '-q', '-b', 'side');
    expect((await branchReview(cwd))?.mergeBlocked).toMatch(/^Switch .* to main to merge$/); // the lane offers Remove worktree only
    sh(repo, 'checkout', '-q', 'main');
    expect(review?.files).toEqual([{ file: 'a.txt', added: 1, removed: 1 }, { file: 'src/b.ts', added: 2, removed: 0 }]);
    expect((await branchDiff(cwd))?.diff).toMatch(/\+two/);
    expect((await setReviewed(cwd, true))?.reviewed).toBe(true);
    expect((await branchReview(cwd))?.reviewed).toBe(true);
    commit(cwd, 'src/c.ts', 'new\n');
    expect(await branchReview(cwd)).toMatchObject({ reviewed: false, ahead: 3 }); // a new commit needs a new look, and fresh counts
    expect(await branchReview(repo)).toBeNull(); // the main checkout on main has nothing to review
  });

  it('finds the base from the branch reflog, else the main branch', async () => {
    sh(repo, 'branch', 'develop');
    sh(repo, 'checkout', '-q', '-b', 'topic', 'develop');
    commit(repo, 'x.txt', 'x\n');
    expect(await branchReview(repo)).toMatchObject({ branch: 'topic', base: 'develop', ahead: 1, worktree: false });
    expect(baseFromReflog('commit: x\nbranch: Created from HEAD')).toBeNull();
    expect(baseFromReflog('commit: x\nbranch: Created from refs/heads/main')).toBe('main');
  });
});

describe('Merge and remove worktree', () => {
  it('refuses a dirty worktree, refuses a main checkout off its branch, then merges --no-ff and keeps the branch', async () => {
    const cwd = await worktree('ship');
    commit(cwd, 'src/ship.ts', 'ship\n');
    fs.writeFileSync(path.join(cwd, 'wip.txt'), 'wip');
    expect(await finishWorktree(cwd, 'merge')).toEqual({ ok: false, note: 'This worktree has uncommitted changes. Commit or discard them first.' });
    fs.rmSync(path.join(cwd, 'wip.txt'));
    sh(repo, 'checkout', '-q', '-b', 'elsewhere');
    expect(await finishWorktree(cwd, 'merge')).toMatchObject({ ok: false, note: expect.stringMatching(/^Switch .* to main to merge, or use Remove worktree\.$/) });
    sh(repo, 'checkout', '-q', 'main');
    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'x');
    expect(await finishWorktree(cwd, 'merge')).toMatchObject({ ok: false, note: expect.stringMatching(/^Commit or stash/) });
    fs.rmSync(path.join(repo, 'dirty.txt'));
    expect(await finishWorktree(cwd, 'merge')).toEqual({ ok: true, note: 'Merged petal/ship into main and removed the worktree. The branch is kept.' });
    expect(fs.existsSync(cwd)).toBe(false);
    expect(sh(repo, 'log', '-1', '--format=%P').split(' ')).toHaveLength(2); // a real merge commit
    expect(fs.readFileSync(path.join(repo, 'src/ship.ts'), 'utf8')).toBe('ship\n');
    expect(sh(repo, 'branch', '--list', 'petal/ship')).toContain('petal/ship');
  });

  it('removes a worktree and keeps its branch; never the main checkout', async () => {
    const cwd = await worktree('drop');
    commit(cwd, 'd.txt', 'd\n');
    expect(await finishWorktree(cwd, 'remove')).toEqual({ ok: true, note: 'Worktree removed. The branch petal/drop is kept.' });
    expect(fs.existsSync(cwd)).toBe(false);
    expect(sh(repo, 'rev-parse', '--verify', 'petal/drop')).toMatch(/^[0-9a-f]{40}$/);
    expect((await finishWorktree(repo, 'remove')).ok).toBe(false);
  });
});

describe('pure parts', () => {
  it('reads numstat, sums the summary and fences the diff safely', () => {
    expect(parseNumstat('3\t1\ta.ts\n-\t-\timg.png\n')).toEqual([{ file: 'a.ts', added: 3, removed: 1 }, { file: 'img.png', added: null, removed: null }]);
    expect(reviewSummary({ ahead: 1, base: 'main', files: parseNumstat('3\t1\ta.ts') })).toBe('1 commit ahead of main · 1 file · +3 −1');
    const md = diffMarkdown({ branch: 'b', base: 'main' }, '+```\n', false);
    expect(md).toContain('````diff\n+```\n````');
  });
});

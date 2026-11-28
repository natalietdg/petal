// History's repo and branch: read from the log and the folder, offered as filters, and leading each row.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowClaudeFolder, assistantEntry, removeTempDirs, tempDir, userEntry, writeJsonl } from './helpers';
import { branchChoices, keptFilter, keptSelection, matchesWhere, noteGist, repoChoices, whereLabel } from '../src/renderer/history-where';
import { repoName } from '../src/main/repo-label';
import { pickUpSessions } from '../src/main/history';

afterEach(() => {
  removeTempDirs();
  vi.resetModules();
});

const sessions = [
  { repo: 'petal', branch: 'main' },
  { repo: 'petal', branch: 'power-user-research' },
  { repo: 'admin-v3', branch: 'main' },
  { repo: 'admin-v3', branch: 'fix/otp' },
  { repo: 'scratch', branch: null },
];

describe('repo and branch filters', () => {
  it('lists each repo once, sorted, and only the chosen repo’s branches', () => {
    expect(repoChoices(sessions)).toEqual(['admin-v3', 'petal', 'scratch']);
    expect(branchChoices(sessions, 'petal')).toEqual(['main', 'power-user-research']);
    expect(branchChoices(sessions, '')).toEqual(['fix/otp', 'main', 'power-user-research']);
  });

  it('matches by repo, by branch, or both; empty means any', () => {
    expect(sessions.filter((s) => matchesWhere(s, { repo: 'petal', branch: '' }))).toHaveLength(2);
    expect(sessions.filter((s) => matchesWhere(s, { repo: '', branch: 'main' }))).toHaveLength(2);
    expect(sessions.filter((s) => matchesWhere(s, { repo: 'admin-v3', branch: 'main' }))).toEqual([{ repo: 'admin-v3', branch: 'main' }]);
    expect(sessions.filter((s) => matchesWhere(s, { repo: '', branch: '' }))).toHaveLength(5);
  });

  it('drops a branch the newly chosen repo lacks instead of hiding every row', () => {
    expect(keptFilter(sessions, { repo: 'petal', branch: 'fix/otp' })).toEqual({ repo: 'petal', branch: '' });
    expect(keptFilter(sessions, { repo: 'admin-v3', branch: 'fix/otp' })).toEqual({ repo: 'admin-v3', branch: 'fix/otp' });
  });

  it('labels a row repo first, then branch', () => {
    expect(whereLabel({ repo: 'petal', branch: 'main' })).toBe('petal · main');
    expect(whereLabel({ repo: 'scratch', branch: null })).toBe('scratch');
    expect(whereLabel({ repo: null, branch: null })).toBe('');
  });
});

describe('keptSelection', () => {
  it('keeps a listed selection, hands a filtered-out one to the first row, and clears on an empty list', () => {
    expect(keptSelection('b', ['a', 'b'])).toBe('b');
    expect(keptSelection('garden', ['cart'])).toBe('cart');
    expect(keptSelection(null, ['cart'])).toBe('cart');
    expect(keptSelection('garden', [])).toBeNull();
  });
});

describe('noteGist', () => {
  it('prefers the Next line, then the reply headline, then her prompt', () => {
    expect(noteGist('Last prompt:\n\nfix the build\n\nLast reply: Build fixed\n\n- Doing: tests\n- Next: ship it')).toBe('Next: ship it');
    expect(noteGist('Last prompt:\n\nfix the build\n\nLast reply: Build fixed\n\n- Doing: tests')).toBe('Build fixed');
    expect(noteGist('Last prompt:\n\nfix the build\n\nClaude had not answered it yet.')).toBe('fix the build');
    expect(noteGist('')).toBe('');
  });
  it('cuts a long line to one row', () => {
    expect(noteGist(`Last prompt:\n\n${'word '.repeat(60)}`).length).toBeLessThanOrEqual(140);
  });
});

describe('repoName', () => {
  it('names a linked worktree after its main repo and a plain folder after itself', () => {
    const root = tempDir();
    const main = path.join(root, 'petal');
    fs.mkdirSync(path.join(main, '.git', 'worktrees', 'feature'), { recursive: true });
    const worktree = path.join(root, 'petal-feature');
    fs.mkdirSync(worktree);
    fs.writeFileSync(path.join(worktree, '.git'), `gitdir: ${path.join(main, '.git', 'worktrees', 'feature')}\n`);
    expect(repoName(path.join(worktree))).toBe('petal');
    expect(repoName(main)).toBe('petal');
    expect(repoName(path.join(root, 'loose'))).toBe('loose');
    expect(repoName(null)).toBeNull();
  });
});

describe('History records', () => {
  it('reads the newest gitBranch from the log and the repo from its folder', async () => {
    allowClaudeFolder();
    const home = tempDir('petal-history-');
    const dir = path.join(home, 'projects', '-work-petal');
    fs.mkdirSync(dir, { recursive: true });
    const cwd = path.join(tempDir(), 'petal');
    fs.mkdirSync(path.join(cwd, '.git'), { recursive: true });
    writeJsonl(path.join(dir, 'aaaaaaaa-0000-4000-8000-000000000001.jsonl'), [
      userEntry('start', { cwd, gitBranch: 'main' }),
      assistantEntry('ok'),
      userEntry('switch', { cwd, gitBranch: 'feature/history' }),
      assistantEntry('done'),
    ]);
    const [session] = (await import('../src/main/history')).listSessions(new Set(), home);
    expect(session).toMatchObject({ repo: 'petal', branch: 'feature/history' });
  });
});

describe('pickUpSessions', () => {
  it('offers the newest three she can reopen: not running, not headless, with a folder', () => {
    const s = (id: string, extra: object = {}) => ({ sessionId: id, cwd: '/w', live: false, headless: false, ...extra });
    const picked = pickUpSessions([s('live', { live: true }), s('a'), s('headless', { headless: true }), s('nocwd', { cwd: null }), s('b'), s('c'), s('d')]);
    expect(picked.map((p) => p.sessionId)).toEqual(['a', 'b', 'c']);
  });
});

// The Board's pipeline after Review, read from real git in a temp repo: merged into origin/main (local refs only),
// a fresh branch never reads as merged, a release tag puts it in Prod, and her marks persist and undo in Petal's store.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { removeTempDirs, tempDir, useTempUserData } from './helpers';
import { pipelineFacts } from '../src/main/pipeline-signals';
import * as store from '../src/main/pipeline-store';
import { stageOf, type StageSignals } from '../src/shared/board-stages';

const SESSION = 'b0a4d000-0000-4000-8000-500000000009';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim();
}

// main with one commit, feat/x with `commits` of its own, origin/main as a local ref (no network, no fetch).
function repo(commits: number): string {
  const dir = fs.realpathSync(tempDir('petal-pipe-'));
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'start');
  git(dir, 'checkout', '-q', '-b', 'feat/x');
  for (let n = 0; n < commits; n++) {
    fs.writeFileSync(path.join(dir, `f${n}.txt`), `${n}\n`);
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', `change ${n}`);
  }
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  return dir;
}

function mergeIntoOrigin(dir: string): void {
  git(dir, 'checkout', '-q', 'main');
  git(dir, 'merge', '--no-ff', '-q', '-m', 'Merge feat/x', 'feat/x');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'main');
  git(dir, 'checkout', '-q', 'feat/x');
}

const signals = (over: Partial<StageSignals>): StageSignals => ({ busy: false, waiting: false, ahead: 0, run: null, pr: null, merged: null, stagingCheck: null, prodTag: null, mark: null, ...over });

describe('pipeline signals from git', () => {
  beforeEach(() => { removeTempDirs(); useTempUserData(); });

  it('a branch ahead of origin/main is not merged; once merged it is Staging, as of the local refs', async () => {
    const dir = repo(2);
    expect((await pipelineFacts(SESSION, dir, null)).merged).toBeNull();
    mergeIntoOrigin(dir);
    const facts = await pipelineFacts(SESSION, dir, null);
    expect(facts.merged).toMatchObject({ into: 'main', by: 'git' });
    expect(facts.merged?.at).toBeGreaterThan(0);
    expect(stageOf(signals({ merged: facts.merged }))).toBe('staging');
  });

  it('a fresh branch with nothing of its own is never merged, though git calls it an ancestor', async () => {
    const dir = repo(0);
    expect((await pipelineFacts(SESSION, dir, null)).merged).toBeNull();
  });

  it('a release tag containing the head is Prod; other tags are not', async () => {
    const dir = repo(1);
    mergeIntoOrigin(dir);
    git(dir, 'tag', 'nightly-7', 'main');
    expect((await pipelineFacts(SESSION, dir, null)).prodTag).toBeNull();
    git(dir, 'tag', 'v26.11.12.1', 'main');
    expect((await pipelineFacts(SESSION, dir, null)).prodTag).toBe('v26.11.12.1');
    store.setTagPatterns(dir, 'release-candidate/*');
    git(dir, 'tag', 'release-candidate/v20261118.02', 'main');
    expect((await pipelineFacts(SESSION, dir, null)).prodTag).toBe('release-candidate/v20261118.02');
  });
});

describe('pipeline store', () => {
  beforeEach(() => { removeTempDirs(); useTempUserData(); });

  it('marks persist per session and branch, and undo removes them', () => {
    store.setMark(SESSION, 'feat/x', 'staging', 5);
    expect(store.markOf(SESSION, 'feat/x')).toEqual({ stage: 'staging', at: 5 });
    expect(store.markOf(SESSION, 'feat/y')).toBeNull();
    store.setMark(SESSION, 'feat/x', null);
    expect(store.markOf(SESSION, 'feat/x')).toBeNull();
  });

  it('Petal merges outlive a restart; tag patterns fall back to the defaults', () => {
    store.recordMerge(SESSION, { at: 1, into: 'main', branch: 'feat/x', repo: '/r', head: 'abc' });
    expect(store.mergedSessions()).toEqual([SESSION]);
    expect(store.mergeOf(SESSION)?.head).toBe('abc');
    const dir = fs.realpathSync(tempDir('petal-tags-'));
    expect(store.tagPatterns(dir)).toEqual(['v*', 'release-candidate/*']);
    expect(store.setTagPatterns(dir, '')).toEqual(['v*', 'release-candidate/*']);
  });

  it('a hand-broken store reads as empty and is set aside, never thrown', () => {
    fs.writeFileSync(store.pipelineFile(), '{not json');
    expect(store.markOf(SESSION, 'feat/x')).toBeNull();
  });
});

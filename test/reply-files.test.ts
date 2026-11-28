// A reply's file row: which files a turn wrote, and the checks before Petal opens, reads or copies one.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeChangeCollector, type CodeTurn } from '../src/main/code-changes';
import { checkOpenable, checkWritten, copiesFolder, copyCurrent, filesOf, filesSince, hasCheckpoints, readMarkdown, writtenPaths } from '../src/main/reply-files';
import { isMarkdownFile, runsWhenOpened, uniqueFiles } from '../src/shared/reply-files';
import { removeTempDirs, tempDir } from './helpers';
import type { TranscriptEntry } from '../src/main/transcript-entry';

afterEach(removeTempDirs);

// Her prompt, Claude writing a file, the tool result, then the reply text.
function writeTurn(cwd: string, n: number, file: string, content: string): TranscriptEntry[] {
  const base = { isSidechain: false, cwd, sessionId: 's1' };
  const id = `toolu_${n}`;
  return [
    { ...base, type: 'user', uuid: `u${n}`, message: { role: 'user', content: `write ${n}` } },
    { ...base, type: 'assistant', uuid: `a${n}`, message: { role: 'assistant', content: [{ type: 'text', text: `Writing ${n}.` }, { type: 'tool_use', id, name: 'Write', input: { file_path: file, content } }] } },
    { ...base, type: 'user', uuid: `r${n}`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { type: 'create', filePath: file, content } },
  ] as TranscriptEntry[];
}

function session(): { cwd: string; turns: CodeTurn[]; brief: string; notes: string } {
  const cwd = tempDir('petal-reply-files-');
  const brief = path.join(cwd, 'research', 'brief.md');
  const notes = path.join(cwd, 'notes.csv');
  fs.mkdirSync(path.dirname(brief), { recursive: true });
  fs.writeFileSync(brief, '# Brief\n\nThe findings.');
  fs.writeFileSync(notes, 'a,b\n');
  const collector = new CodeChangeCollector();
  for (const entry of [...writeTurn(cwd, 1, brief, '# Brief\n\nThe findings.'), ...writeTurn(cwd, 2, notes, 'a,b\n')]) collector.add(entry);
  return { cwd, turns: collector.changed(), brief, notes };
}

describe('files a turn wrote', () => {
  it('each turn knows its own files, shown relative to the folder', () => {
    const { turns, brief } = session();
    expect(turns).toHaveLength(2);
    expect(filesOf(turns[0] as CodeTurn)).toEqual([{ path: brief, display: path.join('research', 'brief.md') }]);
  });

  it('filesSince takes this reply and every later one', () => {
    const { turns, brief, notes } = session();
    const first = turns[0] as CodeTurn;
    expect(filesSince(turns, { replyId: first.replyId ?? '' })).toEqual([brief, notes]);
    expect(filesSince(turns, { historyIndex: (turns[1] as CodeTurn).historyIndex })).toEqual([notes]);
    expect(filesSince(turns, { replyId: 'nope' })).toEqual([]);
  });

  it('uniqueFiles keeps the first of each path', () => {
    expect(uniqueFiles([{ path: '/a', display: 'a' }, { path: '/a', display: 'x' }, { path: '/b', display: 'b' }]).map((f) => f.display)).toEqual(['a', 'b']);
  });
});

describe('checks before touching a file', () => {
  it('refuses a path the transcript never wrote, a relative path, and a non-string', async () => {
    const { turns, cwd } = session();
    const written = writtenPaths(turns);
    const other = path.join(cwd, 'other.md');
    fs.writeFileSync(other, 'x');
    expect((await checkWritten(other, written)).ok).toBe(false);
    expect((await checkWritten('research/brief.md', written)).ok).toBe(false);
    expect((await checkWritten(42, written)).ok).toBe(false);
  });

  it('refuses a symlink, even one Claude wrote, and a file that is gone', async () => {
    const { turns, brief, cwd } = session();
    const outside = path.join(tempDir('petal-outside-'), 'secret.md');
    fs.writeFileSync(outside, 'secret');
    fs.rmSync(brief);
    fs.symlinkSync(outside, brief);
    const checked = await checkWritten(brief, writtenPaths(turns));
    expect(checked).toEqual({ ok: false, reason: expect.stringMatching(/link/) });
    expect((await readMarkdown(brief, writtenPaths(turns)))).toEqual({ refused: expect.stringMatching(/link/) });
    fs.rmSync(brief);
    expect((await checkWritten(brief, writtenPaths(turns))).ok).toBe(false);
    expect(cwd).toBeTruthy();
  });

  it('Open refuses files that run when opened: by extension or exec bit', async () => {
    const { turns, notes } = session();
    expect((await checkOpenable(notes, writtenPaths(turns))).ok).toBe(true);
    fs.chmodSync(notes, 0o755);
    expect((await checkOpenable(notes, writtenPaths(turns))).ok).toBe(false);
    expect(runsWhenOpened('/x/run.command')).toBe(true);
    expect(runsWhenOpened('/x/brief.md')).toBe(false);
  });

  it('reads Markdown only, capped', async () => {
    const { turns, brief, notes } = session();
    expect(await readMarkdown(brief, writtenPaths(turns))).toEqual({ name: 'brief.md', markdown: '# Brief\n\nThe findings.', truncated: false });
    expect(await readMarkdown(notes, writtenPaths(turns))).toEqual({ refused: expect.stringMatching(/Markdown/) });
    fs.writeFileSync(brief, 'x'.repeat(1024 * 1024 + 10));
    const big = await readMarkdown(brief, writtenPaths(turns));
    expect('markdown' in big && big.markdown.length).toBe(1024 * 1024);
    expect('truncated' in big && big.truncated).toBe(true);
    expect(isMarkdownFile('/a/B.MD')).toBe(true);
  });
});

describe('copies before /rewind', () => {
  it('copies each file under its full path and never overwrites an earlier copy', async () => {
    const { turns, brief, notes } = session();
    const folder = path.join(tempDir('petal-copies-'), 'one');
    expect(await copyCurrent([brief, notes, '/not/written'], writtenPaths(turns), folder)).toEqual({ saved: 2, missing: 1 });
    expect(fs.readFileSync(path.join(folder, brief.replace(/^\//, '')), 'utf8')).toBe('# Brief\n\nThe findings.');
    await expect(copyCurrent([brief], writtenPaths(turns), folder)).rejects.toThrow();
  });

  it('Show copies opens only a real folder under the copies root, never a file or a symlink', async () => {
    const root = tempDir('petal-put-back-');
    const folder = path.join(root, 's1', 'run');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'a.sh'), 'echo hi');
    const outside = tempDir('petal-outside-');
    fs.symlinkSync(outside, path.join(root, 'link'));
    expect(await copiesFolder(root, folder)).toBe(fs.realpathSync(folder));
    expect(await copiesFolder(root, path.join(folder, 'a.sh'))).toBeNull(); // a file would run when opened
    expect(await copiesFolder(root, path.join(root, 'link'))).toBeNull();
    expect(await copiesFolder(root, path.join(root, 'link', '.'))).toBeNull(); // resolves to the symlink itself
    fs.mkdirSync(path.join(outside, 'inner'));
    expect(await copiesFolder(root, path.join(root, 'link', 'inner'))).toBeNull(); // through a symlinked parent
    expect(await copiesFolder(root, path.join(root, '..'))).toBeNull();
    expect(await copiesFolder(root, path.join(root, 'gone'))).toBeNull();
    expect(await copiesFolder(root, 42)).toBeNull();
  });

  it('checkpoints: the session folder under file-history, ids only', () => {
    const home = tempDir('petal-claude-');
    fs.mkdirSync(path.join(home, 'file-history', 'abc-123'), { recursive: true });
    expect(hasCheckpoints(home, 'abc-123')).toBe(true);
    expect(hasCheckpoints(home, 'other')).toBe(false);
    expect(hasCheckpoints(home, '../abc-123')).toBe(false);
    expect(hasCheckpoints(null, 'abc-123')).toBe(false);
  });
});

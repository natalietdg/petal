// Put files back from Claude Code's checkpoints: the right backup per reply, and the refusals before Petal writes.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodeChangeCollector, type CodeTurn } from '../src/main/code-changes';
import { backupHash, collectFileHistory, historyFolder, planPutBack, previewPutBack, putBack, readFileHistory, type Backup } from '../src/main/reply-files-checkpoints';
import { removeTempDirs, tempDir, writeJsonl } from './helpers';
import type { TranscriptEntry } from '../src/main/transcript-entry';

afterEach(removeTempDirs);

const SESSION = 'sess-1';

// Her prompt n, then Claude writing each file. Invented content only.
function promptAndWrites(cwd: string, n: number, files: string[]): object[] {
  const base = { isSidechain: false, cwd, sessionId: SESSION };
  return [
    { ...base, type: 'user', uuid: `u${n}`, message: { role: 'user', content: `prompt ${n}` } },
    ...files.flatMap((file, i) => {
      const id = `toolu_${n}_${i}`;
      return [
        { ...base, type: 'assistant', uuid: `a${n}_${i}`, message: { role: 'assistant', content: [{ type: 'text', text: `Reply ${n}.` }, { type: 'tool_use', id, name: 'Write', input: { file_path: file, content: 'x' } }] } },
        { ...base, type: 'user', uuid: `r${n}_${i}`, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] }, toolUseResult: { type: 'create', filePath: file, content: 'x' } },
      ];
    }),
  ];
}

const snapshot = (messageId: string, backups: Record<string, Backup>, isSnapshotUpdate = false) =>
  ({ type: 'file-history-snapshot', messageId, snapshot: { messageId, trackedFileBackups: backups, timestamp: '2026-11-17T00:00:00.000Z' }, isSnapshotUpdate });
const delta = (snapshotMessageId: string, trackingPath: string, backup: Backup) =>
  ({ type: 'file-history-delta', messageId: 'a-tool', snapshotMessageId, trackingPath, backup, timestamp: '2026-11-17T00:00:00.000Z' });

// Three replies: 1 edits notes.md, 2 edits it again and creates new.txt, 3 edits notes.md once more.
function fixture() {
  const cwd = tempDir('petal-project-');
  const home = tempDir('petal-claude-');
  const folder = historyFolder(home, SESSION) as string;
  fs.mkdirSync(folder, { recursive: true });
  const notes = path.join(cwd, 'notes.md');
  const created = path.join(cwd, 'new.txt');
  const real = fs.realpathSync(cwd);
  const save = (file: string, version: number, content: string): Backup => {
    const name = `${backupHash(file)}@v${version}`;
    fs.writeFileSync(path.join(folder, name), content);
    return { backupFileName: name, version, realParentDir: real };
  };
  const v1 = save(notes, 1, 'original\n');
  const v2 = save(notes, 2, 'after reply one\n');
  const v3 = save(notes, 3, 'after reply two\n');
  const created2 = save(created, 2, 'made by reply two\n');
  const none: Backup = { backupFileName: null, version: 1, realParentDir: real };
  const entries = [
    ...promptAndWrites(cwd, 1, [notes]).slice(0, 1), snapshot('u1', {}), ...promptAndWrites(cwd, 1, [notes]).slice(1), delta('u1', 'notes.md', v1),
    ...promptAndWrites(cwd, 2, [notes, created]).slice(0, 1), snapshot('u2', { 'notes.md': v2 }), ...promptAndWrites(cwd, 2, [notes, created]).slice(1), delta('u2', 'new.txt', none),
    snapshot('u3', { 'notes.md': v3, 'new.txt': created2 }), ...promptAndWrites(cwd, 3, [notes]), // snapshot logged before its prompt
  ];
  fs.writeFileSync(notes, 'after reply three\n');
  fs.writeFileSync(created, 'made by reply two\n');
  const collector = new CodeChangeCollector();
  for (const e of entries) collector.add(e as TranscriptEntry);
  const turns = collector.changed();
  const replyOf = (n: number) => ({ replyId: (turns[n - 1] as CodeTurn).replyId ?? '' });
  return { cwd, home, folder, notes, created, entries, turns, replyOf, log: collectFileHistory(entries) };
}

describe('which checkpoint is "before this reply"', () => {
  it('picks the right version for each reply across several', () => {
    const { log, turns, replyOf, notes } = fixture();
    expect(turns).toHaveLength(3);
    const versionFor = (n: number) => planPutBack(log, turns, replyOf(n)).find((f) => f.path === notes)?.backup?.version;
    expect([versionFor(1), versionFor(2), versionFor(3)]).toEqual([1, 2, 3]); // reply 1's comes from a mid-turn delta
  });

  it('plans only the files the reply changed, and flags later replies that touched them', () => {
    const { log, turns, replyOf, notes, created } = fixture();
    const plan = planPutBack(log, turns, replyOf(2));
    expect(plan.map((f) => f.path)).toEqual([notes, created]);
    expect(plan.find((f) => f.path === created)?.backup?.backupFileName).toBeNull(); // didn't exist before reply 2
    expect(plan.find((f) => f.path === notes)?.laterToo).toBe(true);
    expect(planPutBack(log, turns, replyOf(3)).map((f) => f.laterToo)).toEqual([false]);
    expect(planPutBack(log, turns, { replyId: 'nope' })).toEqual([]);
  });

  it('an older-format snapshot update replaces the snapshot it names', () => {
    const backup: Backup = { backupFileName: `${backupHash('/p/a.md')}@v1`, version: 1 };
    const log = collectFileHistory([snapshot('u1', {}), snapshot('u1', { '/p/a.md': backup }, true), 'junk', null]);
    expect(log.snapshots).toHaveLength(1);
    expect(log.snapshots[0]?.backups.get('/p/a.md')).toEqual(backup);
  });

  it('a backup whose hash names another file is not used', () => {
    const { entries, turns, replyOf, notes } = fixture();
    const wrong = { backupFileName: `${backupHash('/somewhere/else.md')}@v2`, version: 2 };
    const log = collectFileHistory(entries.map((e) => ((e as { messageId?: string }).messageId === 'u2' ? snapshot('u2', { 'notes.md': wrong }) : e)));
    expect(planPutBack(log, turns, replyOf(2)).find((f) => f.path === notes)?.backup).toBeNull();
  });

  it('reads the same plan from the log on disk, skipping a malformed line', async () => {
    const { entries, cwd, turns, replyOf } = fixture();
    const file = writeJsonl(path.join(cwd, 'log.jsonl'), [...entries.slice(0, 3).map((e) => e as TranscriptEntry), '{not json', ...entries.slice(3).map((e) => e as TranscriptEntry)]);
    const log = await readFileHistory(file);
    expect(planPutBack(log, turns, replyOf(2)).map((f) => f.backup?.version)).toEqual([2, 1]);
  });
});

describe('preview and put back', () => {
  it('previews before vs now, and marks a file the reply created', async () => {
    const { log, turns, replyOf, folder, created } = fixture();
    const [notesView, createdView] = await previewPutBack(planPutBack(log, turns, replyOf(2)), folder);
    expect(notesView).toMatchObject({ before: 'saved', now: 'present', same: false, laterToo: true });
    expect(notesView?.diff).toBe('-after reply one\n+after reply three');
    expect(createdView).toMatchObject({ path: created, before: 'absent', now: 'present' });
  });

  it('keeps a copy of the current file, then writes the backup to the recorded path', async () => {
    const { log, turns, replyOf, folder, notes } = fixture();
    const copies = path.join(tempDir('petal-put-back-'), 'run');
    const done = await putBack(planPutBack(log, turns, replyOf(2)), [notes], folder, copies);
    expect(done).toMatchObject({ restored: [notes], removed: [], skipped: [], folder: copies });
    expect(fs.readFileSync(notes, 'utf8')).toBe('after reply one\n');
    expect(fs.readFileSync(path.join(copies, notes.replace(/^\//, '')), 'utf8')).toBe('after reply three\n');
    expect(fs.readdirSync(path.dirname(notes)).filter((f) => f.includes('.petal-'))).toEqual([]); // no temp file left
  });

  it('removes a file the reply created, keeping a copy', async () => {
    const { log, turns, replyOf, folder, created } = fixture();
    const copies = path.join(tempDir('petal-put-back-'), 'run');
    const done = await putBack(planPutBack(log, turns, replyOf(2)), [created], folder, copies);
    expect(done.removed).toEqual([created]);
    expect(fs.existsSync(created)).toBe(false);
    expect(fs.readFileSync(path.join(copies, created.replace(/^\//, '')), 'utf8')).toBe('made by reply two\n');
  });

  it('refuses a path not in the plan, a symlink, a missing backup and a moved folder, touching none of them', async () => {
    const { log, turns, replyOf, folder, notes, cwd, created } = fixture();
    const copies = path.join(tempDir('petal-put-back-'), 'run');
    const other = path.join(cwd, 'other.md');
    fs.writeFileSync(other, 'mine');
    const plan = planPutBack(log, turns, replyOf(2));
    let done = await putBack(plan, [other, 42], folder, copies);
    expect(done.skipped.map((r) => r.reason)).toEqual([expect.stringMatching(/didn’t change/), expect.stringMatching(/didn’t change/)]);
    expect(fs.readFileSync(other, 'utf8')).toBe('mine');

    const outside = path.join(tempDir('petal-outside-'), 'target.md');
    fs.writeFileSync(outside, 'outside');
    fs.rmSync(notes);
    fs.symlinkSync(outside, notes);
    done = await putBack(plan, [notes], folder, copies);
    expect(done.skipped[0]?.reason).toMatch(/link/);
    expect(fs.readFileSync(outside, 'utf8')).toBe('outside');
    fs.rmSync(notes);
    fs.writeFileSync(notes, 'now');

    fs.rmSync(path.join(folder, plan[0]?.backup?.backupFileName ?? ''));
    done = await putBack(plan, [notes], folder, copies);
    expect(done.skipped[0]?.reason).toMatch(/gone/);
    expect(fs.readFileSync(notes, 'utf8')).toBe('now');

    const moved = plan.map((f) => (f.path === created ? { ...f, backup: { ...f.backup, backupFileName: null, version: 1, realParentDir: '/elsewhere' } } : f));
    done = await putBack(moved, [created], folder, copies);
    expect(done.skipped[0]?.reason).toMatch(/moved/);
    expect(fs.existsSync(created)).toBe(true);
    expect(done.folder).toBeNull();
  });
});

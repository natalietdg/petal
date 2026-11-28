// IPC for a reply's file row: Open, Show in Finder, Read in Petal, Put files back, and the copies saved before /rewind.
// The renderer names a tab or session and a path; main checks the path against what that session's transcript wrote.
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';
import { handle } from './ipc';
import { allowedClaudeHome, claudeFolderAllowed } from './claude-folder';
import * as history from './history';
import { codeTurns } from './code-review-index';
import { checkOpenable, checkWritten, copiesFolder, copyCurrent, filesSince, hasCheckpoints, readMarkdown, writtenPaths } from './reply-files';
import { historyFolder, planPutBack, previewPutBack, putBack, readFileHistory } from './reply-files-checkpoints';
import { isAgentSource, type ReviewSource } from '../shared/code-review';
import type { ReplyMatch } from '../shared/reply-files';
import type { TabSessions } from './tab-session';

const copiesRoot = (): string => path.join(app.getPath('userData'), 'put-back');

interface Session { sessionId: string; transcript: string }

export function registerReplyFilesIpc({ sessions }: { sessions: TabSessions }): void {
  const sessionFor = (contentsId: number, source: ReviewSource): Session => {
    if (!claudeFolderAllowed()) throw new Error('Petal isn’t reading your Claude folder, so it can’t see which files Claude wrote.');
    if (!isAgentSource(source) && 'tabId' in source) {
      const s = sessions.get(`${contentsId}:${String(source.tabId)}`)?.feed.session;
      if (s) return { sessionId: s.sessionId, transcript: s.transcript };
    } else if (!isAgentSource(source) && typeof source.sessionId === 'string') {
      for (const { feed } of sessions.values()) if (feed.session?.sessionId === source.sessionId) return { sessionId: source.sessionId, transcript: feed.session.transcript };
      const record = history.findRecord(source.sessionId);
      if (record) return { sessionId: source.sessionId, transcript: record.file };
    }
    throw new Error('No Claude session log for that yet.');
  };
  const written = async (contentsId: number, source: ReviewSource) => writtenPaths(await codeTurns(sessionFor(contentsId, source).transcript));

  handle('reply-files:open', async (event, { source, file }) => {
    const checked = await checkOpenable(file, await written(event.sender.id, source));
    if (!checked.ok) return checked;
    const failed = await shell.openPath(checked.file); // '' means it opened
    return failed ? { ok: false as const, reason: 'macOS couldn’t open it. Try Show in Finder.' } : { ok: true as const };
  });
  handle('reply-files:reveal', async (event, { source, file }) => {
    const checked = await checkWritten(file, await written(event.sender.id, source));
    if (!checked.ok) return checked;
    shell.showItemInFolder(checked.file);
    return { ok: true as const };
  });
  handle('reply-files:read', async (event, { source, file }) => readMarkdown(file, await written(event.sender.id, source)));

  // Before /rewind: every file changed from this reply on, copied as it is now into a new folder.
  handle('reply-files:save-copies', async (event, { source, match }) => {
    const session = sessionFor(event.sender.id, source);
    const turns = await codeTurns(session.transcript);
    const files = filesSince(turns, match);
    if (!files.length) return { refused: 'Petal can’t find the files this reply changed.' };
    const folder = path.join(copiesRoot(), session.sessionId.replace(/[^\w-]/g, '_'), new Date().toISOString().replace(/[:.]/g, '-'));
    const { saved, missing } = await copyCurrent(files, writtenPaths(turns), folder);
    if (!saved) {
      await fs.promises.rm(folder, { recursive: true, force: true }); // only the empty folder Petal just made
      return { refused: 'Petal couldn’t copy the current files, so it didn’t start the rewind.' };
    }
    return { folder, saved, missing };
  });
  // Put files back inside Petal, from Claude Code's checkpoints. The plan is rebuilt from the log on every call.
  const plan = async (contentsId: number, source: ReviewSource, match: ReplyMatch) => {
    const session = sessionFor(contentsId, source);
    const home = allowedClaudeHome();
    const folder = home && historyFolder(home, session.sessionId);
    if (!folder || !hasCheckpoints(home, session.sessionId)) return { session, folder: null, planned: [] };
    const [log, turns] = await Promise.all([readFileHistory(session.transcript), codeTurns(session.transcript)]);
    return { session, folder, planned: planPutBack(log, turns, match) };
  };
  handle('reply-files:put-back-plan', async (event, { source, match }) => {
    const { folder, planned } = await plan(event.sender.id, source, match);
    if (!folder) return { refused: 'Claude Code kept no checkpoints for this session, so Petal can’t show the files as they were.', noCheckpoints: true };
    if (!planned.length) return { refused: 'Petal can’t find the files this reply changed.' };
    return { files: await previewPutBack(planned, folder) };
  });
  handle('reply-files:put-back', async (event, { source, match, files }) => {
    const { session, folder, planned } = await plan(event.sender.id, source, match);
    if (!folder) return { refused: 'Claude Code kept no checkpoints for this session.' };
    for (const { feed } of sessions.values()) {
      if (feed.session?.sessionId === session.sessionId && feed.session.status !== 'idle') return { refused: 'Claude is working in this session. Try again once it has finished.' };
    }
    const copies = path.join(copiesRoot(), session.sessionId.replace(/[^\w-]/g, '_'), new Date().toISOString().replace(/[:.]/g, '-'));
    return putBack(planned, Array.isArray(files) ? files : [], folder, copies);
  });

  handle('reply-files:show-copies', async (_event, { folder }) => {
    const checked = await copiesFolder(copiesRoot(), folder);
    if (!checked) return { ok: false as const, reason: 'Those copies aren’t there any more.' };
    await shell.openPath(checked);
    return { ok: true as const };
  });
}

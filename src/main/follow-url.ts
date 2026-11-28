// petal://follow?cwd=<folder> from a terminal: find the live Claude session in that folder and have a window follow it read-only.
import fs from 'node:fs';
import { app, BrowserWindow, dialog } from 'electron';
import { send } from './ipc';
import { liveNow } from './outside-sessions';
import { sessionTitleFor } from './session-title';
import { claudeFolderAllowed } from './claude-folder';
import { isSnapshotRun } from './snapshot-mode';
import { FOLLOW_SCHEME, FOLLOW_URL_NOTES, parseFollowUrl, sessionInFolder } from '../shared/follow-url';
import type { EventChannels } from '../shared/ipc';

const realOr = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };

// What the window should do with the link: follow a session, or say why it can't.
export function resolveFollowUrl(raw: string): EventChannels['follow:open'] {
  const asked = parseFollowUrl(raw);
  if ('note' in asked) return asked;
  const stat = fs.statSync(asked.cwd, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return { note: FOLLOW_URL_NOTES.notFolder };
  if (!claudeFolderAllowed()) return { note: 'Petal isn’t reading your Claude folder, so it can’t follow a session. Turn it on in Customize.' };
  const real = realOr(asked.cwd);
  const live = liveNow().map((s) => ({ ...s, cwd: realOr(s.cwd) }));
  const session = sessionInFolder(live, [asked.cwd, real]);
  if (!session) return { note: FOLLOW_URL_NOTES.noSession };
  return { sessionId: session.sessionId, title: sessionTitleFor(session.sessionId, { cwd: session.cwd }), hideTerminal: asked.hideTerminal };
}

async function deliver(raw: string): Promise<void> {
  await app.whenReady();
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  if (!win) return;
  if (win.webContents.isLoading()) await new Promise<void>((done) => { win.webContents.once('did-finish-load', () => done()); });
  if (win.isMinimized()) win.restore();
  win.show();
  const result = resolveFollowUrl(raw);
  if ('note' in result) void dialog.showMessageBox(win, { type: 'info', message: 'Petal can’t follow that folder', detail: result.note, buttons: ['OK'] });
  else send(win.webContents, 'follow:open', result);
}

// Call before app ready: macOS sends open-url as early as the launch the link caused.
export function registerFollowUrl(): void {
  if (isSnapshotRun()) return;
  if (app.isPackaged) app.setAsDefaultProtocolClient(FOLLOW_SCHEME); // a dev build would claim petal:// for the bare Electron binary
  app.on('open-url', (event, url) => {
    event.preventDefault();
    void deliver(url);
  });
}

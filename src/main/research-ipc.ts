// IPC for the Research view: list personas and scenarios, read one as Markdown, and Personas mode's card and re-checks.
// Never touches ~/.claude; the only writes are Petal's own <slug>.asks.json and the captures a re-check kept.
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, dialog, nativeImage } from 'electron';
import { handle, send } from './ipc';
import { listResearch, readPersona, readResearchDoc, researchDir } from './research-store';
import { captureNames, keptCapturePath, newestCaptureDir, readAsks, snapshotRoot } from './persona-asks';
import { estimateRecheck, runRecheck } from './persona-recheck';
import { isSnapshotRun, personaFixture } from './snapshot-mode';
import { personaCard, type CaptureSet } from '../shared/personas';

const THUMB_WIDTH = 240;

const thumbOf = (file: string): string => {
  const image = nativeImage.createFromPath(file);
  return image.isEmpty() ? '' : image.resize({ width: THUMB_WIDTH }).toDataURL();
};

function captureSet(dir: string | null): CaptureSet {
  if (!dir) return { dir: '', files: [] };
  return { dir, files: captureNames(dir).map((name) => ({ name, thumb: thumbOf(path.join(dir, name)) })) };
}

async function pickFolder(win: BrowserWindow | null, title: string, buttonLabel: string): Promise<string | null> {
  const options = { title, buttonLabel, properties: ['openDirectory' as const] };
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

export function registerResearchIpc(): void {
  handle('research:list', () => listResearch());
  handle('research:read', (_event, { id }) => readResearchDoc(id));

  handle('personas:card', (_event, { slug }) => {
    const p = readPersona(researchDir(), String(slug));
    return p ? personaCard(p, readAsks(researchDir(), p.slug)) : { missing: true as const };
  });
  // The newest snapshot run's captures, or the folder she picked.
  handle('personas:captures', (_event, { dir }) =>
    captureSet(dir ? path.resolve(dir) : newestCaptureDir(isSnapshotRun() && personaFixture.capturesRoot ? personaFixture.capturesRoot : snapshotRoot())));
  handle('personas:pick-captures', async (event) => {
    const dir = await pickFolder(BrowserWindow.fromWebContents(event.sender), 'Captures to show the persona', 'Use these captures');
    return dir ? captureSet(dir) : null;
  });
  handle('personas:pick-repo', (event) =>
    pickFolder(BrowserWindow.fromWebContents(event.sender), 'Source code the persona may read (read-only)', 'Use this repo'));
  // A capture an earlier round kept, for before and after.
  handle('personas:kept-thumb', (_event, { build, name }) => {
    const file = keptCapturePath(researchDir(), String(build), String(name));
    return file ? thumbOf(file) : '';
  });
  handle('personas:estimate', (_event, request) => estimateRecheck(request));
  handle('personas:recheck', (_event, request) => runRecheck(request));

  // Agents write the folder while Petal is open; a change redraws the view.
  let timer: NodeJS.Timeout | null = null;
  const notify = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { for (const win of BrowserWindow.getAllWindows()) send(win.webContents, 'research:changed'); }, 300);
  };
  try {
    fs.mkdirSync(researchDir(), { recursive: true });
    fs.watch(researchDir(), notify);
  } catch (error) {
    console.warn('[research] folder watch unavailable; the view refreshes when reopened', error);
  }
}

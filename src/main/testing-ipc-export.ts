// Export run…: the selected run saved where she picks, as JUnit XML and, beside it, as Petal JSON. Local files only.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow, dialog } from 'electron';
import { handle } from './ipc';
import { isSnapshotRun, snapshotOutDir } from './snapshot-mode';
import * as store from './testing-store';
import { quarantinedOf } from './testing-trust-store';
import { runToJUnit, runToJson } from '../shared/junit';
import { testKey } from '../shared/testing-trust';
import type { TestingIpcContext } from './testing-ipc-context';

// "x.junit.xml" -> "x.json"; any other name gets ".json" added.
export const jsonBeside = (file: string): string => file.replace(/(\.junit)?\.xml$/i, '') + '.json';

export function registerExportIpc({ projectTarget }: TestingIpcContext): void {
  handle('testing:export-run', async (event, { tabId, root: picked, runId }) => {
    const target = await projectTarget(event.sender.id, tabId, picked);
    if ('note' in target) return target;
    const run = typeof runId === 'string' ? store.load(target.root).runs.find((r) => r.id === runId) : undefined;
    if (!run) return { note: 'That run is gone.' };
    if (run.state === 'running') return { note: 'That run is still going. Export it when it finishes.' };
    const name = `petal-${run.id}.junit.xml`;
    let file: string;
    if (isSnapshotRun()) {
      file = path.join(snapshotOutDir(), 'exports', name); // no dialog in snapshot runs
      fs.mkdirSync(path.dirname(file), { recursive: true });
    } else {
      const win = BrowserWindow.fromWebContents(event.sender);
      const options = { defaultPath: path.join(os.homedir(), 'Downloads', name), filters: [{ name: 'JUnit XML', extensions: ['xml'] }] };
      const { canceled, filePath } = await (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));
      if (canceled || !filePath) return { canceled: true as const };
      file = filePath;
    }
    const held = new Set(quarantinedOf(target.root));
    const json = jsonBeside(file);
    fs.writeFileSync(file, runToJUnit(run, (t) => held.has(testKey(t))));
    fs.writeFileSync(json, runToJson(run));
    return { files: [file, json] };
  });
}

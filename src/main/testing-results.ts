// Each finished run as JUnit XML in the suite folder (<suite folder>/results/<runId>.junit.xml, newest 50 kept), so
// tools like Trunk or TestRail can import it. Local files only; nothing is uploaded.
import fs from 'node:fs';
import path from 'node:path';
import { writeFileDurable } from './atomic-file';
import { prepareSuiteDir, suiteDir, suiteHome } from './repo-suite-store';
import { runToJUnit } from '../shared/junit';
import { testKey } from '../shared/testing-trust';
import type { SuiteRun } from '../shared/testing';

export const RESULTS_DIR = 'results';
export const RESULTS_KEPT = 50;
const RESULT_FILE = /^[\w-]{1,80}\.junit\.xml$/;

export const resultsDir = (root: string): string => path.join(suiteDir(suiteHome(root)), RESULTS_DIR);

// Oldest first by change time, past the newest `kept`.
export function pruneResults(dir: string, kept = RESULTS_KEPT): void {
  let names: string[];
  try { names = fs.readdirSync(dir).filter((n) => RESULT_FILE.test(n)); } catch { return; }
  const aged = names.map((n) => ({ n, at: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.at - a.at || b.n.localeCompare(a.n));
  for (const { n } of aged.slice(kept)) fs.rmSync(path.join(dir, n), { force: true });
}

// Never fails a run: a write that can't happen is a warning.
export function writeRunResults(root: string, run: SuiteRun, quarantined: readonly string[] = []): string | null {
  if (run.state === 'running' || !/^[\w-]{1,80}$/.test(run.id)) return null;
  try {
    const within = prepareSuiteDir(suiteHome(root));
    const dir = path.join(within, RESULTS_DIR);
    fs.mkdirSync(dir, { recursive: true });
    const held = new Set(quarantined);
    const file = path.join(dir, `${run.id}.junit.xml`);
    writeFileDurable(file, runToJUnit(run, (t) => held.has(testKey(t))), undefined, { within });
    pruneResults(dir);
    return file;
  } catch (error) {
    console.warn('[petal] run results not written:', (error as Error).message);
    return null;
  }
}

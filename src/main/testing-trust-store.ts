// What makes a green run trustworthy, kept per repo: quarantined tests (in the main checkout's testing store, out of
// Claude's reach) and sign-offs (signoffs.json in the suite's folder in Petal, beside suite.json).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readJsonOrSetAside, writeJsonAtomic } from './atomic-file';
import { prepareSuiteDir, suiteDir, suiteHome } from './repo-suite-store';
import * as store from './testing-store';
import { SIGNOFFS_KEPT, SIGNOFFS_NAME, activeQuarantine, migrateQuarantine, newQuarantine, readSignOffs, type SignOff } from '../shared/testing-trust';
import type { Quarantine, TrustView } from '../shared/testing';

// Every quarantine, expired ones too; bare keys from an older build are moved in once.
export function quarantineOf(root: string): Quarantine[] {
  const data = store.load(suiteHome(root));
  const list = data.quarantine ?? [];
  if (!data.quarantined?.length) return list;
  const moved = migrateQuarantine(list, data.quarantined, signer());
  store.save({ ...data, quarantine: moved, quarantined: [] });
  return moved;
}

// The unexpired keys: only these keep a failure from failing its stage.
export const quarantinedOf = (root: string): string[] => activeQuarantine(quarantineOf(root));

// On needs a reason; null when done, else why not.
export function setQuarantined(root: string, key: string, on: boolean, reason = '', days?: number): string | null {
  const rest = quarantineOf(root).filter((q) => q.key !== key);
  const added = on ? newQuarantine(key, reason, signer(), days) : null;
  if (on && !added) return 'Say why it is quarantined first.';
  const data = store.load(suiteHome(root));
  store.save({ ...data, quarantine: added ? [...rest, added] : rest });
  return null;
}

const signOffsFile = (root: string): string => path.join(suiteDir(suiteHome(root)), SIGNOFFS_NAME);

export function signOffsOf(root: string): SignOff[] {
  const file = signOffsFile(root);
  return fs.existsSync(file) ? readSignOffs(readJsonOrSetAside(file)) : [];
}

export function addSignOff(root: string, signOff: SignOff): void {
  prepareSuiteDir(suiteHome(root));
  writeJsonAtomic(signOffsFile(root), [signOff, ...signOffsOf(root)].slice(0, SIGNOFFS_KEPT), 2);
}

// Who signs: the Mac's user name.
export const signer = (): string => { try { return os.userInfo().username; } catch { return 'unknown'; } };

export const trustView = (root: string): TrustView => {
  const quarantine = quarantineOf(root);
  return { quarantined: activeQuarantine(quarantine), quarantine, signOff: signOffsOf(root)[0] ?? null, user: signer() };
};

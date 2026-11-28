// Customize › Look calm switches: still pet and scene, easy reading, reader-first. Each window mirrors them on the root element.
import { isIpcError } from './dom';
import type { Config } from '../main/config-store';

export type Calm = Config['calm'];

const listeners = new Set<(calm: Calm) => void>();
let current: Calm = { stillMotion: false, easyReading: false, readerFirst: false };
let loaded = false;

export function apply(next: Calm): void {
  current = next;
  loaded = true;
  const root = document.documentElement;
  root.dataset.still = next.stillMotion ? 'on' : 'off';
  root.dataset.easyReading = next.easyReading ? 'on' : 'off';
  root.dataset.readerFirst = next.readerFirst ? 'on' : 'off';
  for (const listener of listeners) listener(next);
}

// Runs now when the saved switches are already known, and on every change.
export function onChange(listener: (calm: Calm) => void): void {
  listeners.add(listener);
  if (loaded) listener(current);
}

// The saved switches, read once per window at startup; a failed read leaves every switch off.
void window.pastel.config.get().then((result) => { if (!isIpcError(result)) apply(result.config.calm); }, () => undefined);

window.pastel.onCalm(apply);

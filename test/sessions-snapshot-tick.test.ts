// Two windows, one on the Board: a plain sessions tick from the other must not wipe the Board's running counts.
import { describe, expect, it } from 'vitest';
import { BOARD_FRESH_MS, noteSnapshotTick } from '../src/main/sessions-ipc';

describe('clearing running counts on a plain tick', () => {
  it('keeps them while a detailed tick came within BOARD_FRESH_MS, clears them once the Board has gone quiet', () => {
    const t0 = 1_000_000_000;
    expect(noteSnapshotTick(true, t0)).toEqual({ clearRunning: false });
    expect(noteSnapshotTick(false, t0 + 3_000)).toEqual({ clearRunning: false }); // the other window's tick
    expect(noteSnapshotTick(false, t0 + BOARD_FRESH_MS - 1)).toEqual({ clearRunning: false });
    expect(noteSnapshotTick(false, t0 + BOARD_FRESH_MS)).toEqual({ clearRunning: true }); // Board closed
    expect(noteSnapshotTick(true, t0 + 20_000)).toEqual({ clearRunning: false });
    expect(noteSnapshotTick(false, t0 + 21_000)).toEqual({ clearRunning: false });
  });
});

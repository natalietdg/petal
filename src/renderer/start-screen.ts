// On launch and after a long break: the Board opens on her asks from the last day, else at its top.
import * as overlays from './overlays';
import * as waiting from './waiting';
import * as sessionsBoard from './sessions-board';
import { AWAY_MS } from './away-card';
import { isIpcError } from './dom';
import { startScreen } from '../shared/start-screen';

let enabled = true;
// config board.startScreen; snapshot runs start with it off, and their own check turns it on.
const loaded = window.pastel.config.get().then((state) => { if (!isIpcError(state)) enabled = state.config.board.startScreen; });

// She is in another view (Customize, History, a setup card): leave her there.
export async function show(): Promise<void> {
  await loaded;
  if (!enabled) return;
  await waiting.laneReady();
  if (overlays.current() && !sessionsBoard.isOpen()) return;
  sessionsBoard.openStart(startScreen(waiting.shownItems(), Date.now()));
}

// Snapshot harness: on for the start-screen checks, off again after.
export function setEnabled(on: boolean): void { enabled = on; }

let blurredAt: number | null = null;
window.addEventListener('blur', () => { blurredAt ??= Date.now(); });
// Back after a break: shorter ones need no start screen.
export async function returned(awayMs: number): Promise<void> { if (awayMs >= AWAY_MS) await show(); }
window.addEventListener('focus', () => {
  const since = blurredAt;
  blurredAt = null;
  if (since !== null) void returned(Date.now() - since);
});

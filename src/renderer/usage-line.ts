// The Board's usage line: tokens across all sessions in the last 5 hours and 7 days, and the top spender. A count, never a plan share.
import './usage.css';
import * as sessionsPanel from './sessions-panel';
import { el, isIpcError } from './dom';
import { meterDetail, meterIsEmpty, meterLine } from '../shared/usage';

const REFRESH_MS = 30_000; // main memoises its scan; this just keeps the IPC quiet

const line = el('p', 'board-summary board-usage');
line.hidden = true;
line.tabIndex = 0; // the detail is in the tooltip, so keyboard users can reach it
let lastAsked = 0;

async function refresh(): Promise<void> {
  lastAsked = Date.now();
  const result = await window.pastel.usage.meter();
  if (isIpcError(result) || meterIsEmpty(result)) { line.hidden = true; return; }
  line.textContent = meterLine(result);
  line.title = meterDetail(result);
  line.setAttribute('aria-label', meterDetail(result).replace(/\n/g, ' '));
  line.hidden = false;
}

// Rides the Sessions tick: placed above the Board's limit banner once the Board is built, refreshed while it is open.
sessionsPanel.onView(() => {
  const anchor = sessionsPanel.limitElement();
  if (!line.isConnected && anchor.isConnected) anchor.before(line);
  if (sessionsPanel.isOpen() && Date.now() - lastAsked > REFRESH_MS) void refresh();
});

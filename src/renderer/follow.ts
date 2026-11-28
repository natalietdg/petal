// Following a session Petal did not start: the reader shows its replies read-only, a banner says where to answer,
// and the reply box steps aside, since nothing typed here could reach it. Any tab click, or Stop following, ends it.
import * as reader from './reader';
import * as layout from './layout';
import { byId, el, isIpcError } from './dom';
import { FOLLOW_BANNER, FOLLOW_ENDED_BANNER, STOP_FOLLOWING } from '../shared/outside-sessions';

const banner = el('div', 'follow-banner');
banner.setAttribute('role', 'status');
banner.hidden = true;
const text = el('span', 'follow-banner-text');
const stopButton = el('button', 'follow-stop', STOP_FOLLOWING);
stopButton.type = 'button';
const line = el('div', 'follow-banner-line'); // the reader column's measure, centred as #reader-head's
line.append(text, stopButton);
banner.append(line);
byId('reader-head').after(banner);

let following: { sessionId: string; title: string } | null = null;
let terminalBefore: boolean | null = null; // follow-only hid the terminal; Stop following puts back how it was
let onStop: (() => void) | null = null; // app.ts puts the active tab back in the reader

export const isActive = (): boolean => following !== null;
export const followingId = (): string | null => following?.sessionId ?? null;
export const setOnStop = (callback: () => void): void => { onStop = callback; };

export function stop(): void {
  if (!following) return;
  following = null;
  window.pastel.follow.stop();
  banner.hidden = true;
  document.body.classList.remove('following-outside');
  if (terminalBefore !== null) layout.setTerminalMinimised(terminalBefore, false);
  terminalBefore = null;
  onStop?.();
}

// A note when it can't be followed (folder off, log gone), else null once the first update is on its way.
// hideTerminal: follow-only, the reader alone; never saved as her layout.
export async function start(id: string, title: string, { hideTerminal = false }: { hideTerminal?: boolean } = {}): Promise<string | null> {
  const result = await window.pastel.follow.start(id);
  if (isIpcError(result)) return `Couldn’t follow it: ${result.error}`;
  if ('note' in result) return result.note;
  following = { sessionId: id, title };
  text.textContent = FOLLOW_BANNER;
  banner.hidden = false;
  document.body.classList.add('following-outside');
  if (hideTerminal) {
    terminalBefore ??= layout.isTerminalMinimised();
    layout.setTerminalMinimised(true, false);
  }
  return null;
}

stopButton.addEventListener('click', stop);

window.pastel.follow.onUpdate(({ sessionId: id, live, update }) => {
  if (following?.sessionId !== id) return;
  text.textContent = live ? FOLLOW_BANNER : FOLLOW_ENDED_BANNER;
  reader.update({ ...update, state: update.state === 'none' ? 'none' : live ? update.state : 'ended', tabId: `follow:${id}`, label: following.title, waiting: [], pending: [] });
});

// petal://follow?cwd=… from a terminal: main found the folder's live session (or says why not).
window.pastel.follow.onOpen((request) => {
  if ('note' in request) return; // main already told her in a dialog
  void start(request.sessionId, request.title, { hideTerminal: request.hideTerminal });
});

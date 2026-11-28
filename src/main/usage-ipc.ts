// IPC for usage: the Board's token meter, and "Remind me", one local notification when a usage limit resets.
// The reminder lives in this process: quitting Petal before the reset drops it.
import { BrowserWindow, Notification } from 'electron';
import { handle } from './ipc';
import { usageMeter } from './usage-scan';
import { clockText } from '../shared/usage';

const MAX_DELAY_MS = 2 ** 31 - 1; // setTimeout's ceiling, about 24 days
const reminders = new Map<number, NodeJS.Timeout>(); // by reset time, so a second click doesn't double it
const shown = new Set<Notification>(); // held until clicked or closed, so the click still lands

function remind(resetsAt: number): void {
  reminders.delete(resetsAt);
  if (!Notification.isSupported()) return;
  const notice = new Notification({ title: 'Claude is available again', body: `Your usage limit reset at ${clockText(new Date(resetsAt))}. You can pick up where you stopped.` });
  shown.add(notice);
  const drop = () => shown.delete(notice);
  notice.on('click', () => {
    drop();
    const win = BrowserWindow.getAllWindows()[0];
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  notice.on('close', drop);
  notice.show();
}

// false when the time has passed or is too far out to hold.
export function scheduleReminder(resetsAt: number, now = Date.now()): boolean {
  const delay = resetsAt - now;
  if (!Number.isFinite(delay) || delay <= 0 || delay > MAX_DELAY_MS) return false;
  if (!reminders.has(resetsAt)) reminders.set(resetsAt, setTimeout(() => remind(resetsAt), delay));
  return true;
}

export function registerUsageIpc(): void {
  handle('usage:meter', () => usageMeter());
  handle('usage:remind', (_event, { resetsAt }) => ({ scheduled: scheduleReminder(resetsAt) }));
}

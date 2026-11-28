// What a launch shows over the first tab: on a new install the pet's setup guide; on an older one the folder question (once),
// then Get started until done. Neither guide pops up while a session is waiting on her or busy; Help › Get started still opens it.
import * as consent from './consent';
import * as petGuide from './pet-guide';
import * as getStarted from './get-started';
import * as sessionsPanel from './sessions-panel';
import * as waiting from './waiting';

// Live sessions with something going on: the guide would cover the work she came back for.
async function sessionsActive(): Promise<boolean> {
  await Promise.all([sessionsPanel.refresh(), waiting.laneReady()]);
  const { waiting: asking, busy } = sessionsPanel.tally();
  return asking > 0 || busy > 0;
}

async function afterConsent(): Promise<boolean> {
  return !petGuide.endedHere() && !(await sessionsActive()) && getStarted.openIfIncomplete();
}

// True when a screen came up; the folder question doesn't wait for her answer to report it.
export async function show(): Promise<boolean> {
  if (!(await sessionsActive()) && await petGuide.resumeIfStarted()) return true;
  if ((await consent.choice()) === 'unasked') {
    consent.open(() => void afterConsent());
    return true;
  }
  return afterConsent();
}

// While a reply shows and Claude is idle, the terminal folds to its tab row; once she opens or folds it herself, that wins.
// Another tab with a question, an approval or a reply asking her wears a needs-you mark, so a blocked prompt is never hidden.
import * as layout from './layout';
import * as overlays from './overlays';
import * as tabs from './tabs';
import * as waiting from './waiting';
import { el, isIpcError } from './dom';
import { screenAsk } from '../shared/prompt-answer';
import { foldsTerminal, needsYouTabs } from '../shared/auto-collapse';

const TICK_MS = 2000;
const BADGE = 'tab-needs';

let enabled = true;
const loaded = window.pastel.config.get().then((state) => { if (!isIpcError(state)) enabled = state.config.layout.autoCollapse; });

function activeIdle(): { replyShown: boolean; idle: boolean } {
  const tab = tabs.active();
  const update = tab?.update;
  if (!tab || !update) return { replyShown: false, idle: false };
  const asking = update.state === 'live' && screenAsk(tabs.screenLines(tab)) !== null;
  return { replyShown: update.replies.length > 0, idle: !update.busy && !tab.pending.length && !asking };
}

// The needs-you mark: a waiting-accent dot (24px target) on every other tab with an ask, folded or not, distinct from busy.
function mark(reason: string): HTMLElement {
  const dot = el('span', BADGE);
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', 'needs you');
  dot.title = `Needs you · ${reason}`;
  return dot;
}

function paintBadges(): void {
  const lane = waiting.shownItems();
  const marked = needsYouTabs(lane, tabs.active()?.id ?? null);
  for (const id of tabs.ids()) {
    const tab = tabs.get(id);
    if (!tab) continue;
    const badge = tab.element.querySelector(`.${BADGE}`);
    const reason = lane.find((need) => need.tabId === id)?.reason ?? 'Claude asked';
    if (marked.has(id) && !badge) tab.element.querySelector('.tab-label-short')?.after(mark(reason));
    else if (marked.has(id) && badge instanceof HTMLElement) badge.title = `Needs you · ${reason}`;
    if (!marked.has(id)) badge?.remove();
  }
}

function check(): void {
  paintBadges();
  if (!enabled || layout.terminalChosen() || layout.isTerminalMinimised()) return;
  if (foldsTerminal({ ...activeIdle(), overlayOpen: overlays.current() !== null })) layout.setTerminalMinimised(true, false);
}

// Snapshot harness: on for the fold's own checks, off again after.
export function setEnabled(on: boolean): void { enabled = on; check(); }

void loaded.then(check);
window.pastel.onReplies(() => setTimeout(check, 0)); // after app.ts stores the update on its tab
window.addEventListener(waiting.CHANGED_EVENT, paintBadges);
layout.onTerminalMinimised(paintBadges);
new MutationObserver(paintBadges).observe(document.getElementById('tab-strip') ?? document.body, { subtree: true, attributeFilter: ['aria-selected'] }); // the tab she is on drops its mark
setInterval(check, TICK_MS); // a prompt appearing on screen, a tab switch

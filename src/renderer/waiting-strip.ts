// One quiet line above the reply box: what waits on her in another session, so a blocked tab is never missed while reading.
import * as tabs from './tabs';
import * as waiting from './waiting';
import * as returnStrip from './return-strip';
import { byId, el } from './dom';
import { renderInline } from './markdown';
import { sinceText } from './sessions-panel';
import { sessionLabelText } from '../shared/session-label';
import { stripPick } from '../shared/waiting';
import type { Need } from '../shared/needs-you';

const AGE_TICK_MS = 30_000; // "3m ago" stays true without a lane update

const composer = byId('composer');
const tabStrip = byId('tab-strip');
const strip = el('div', 'waiting-strip');
strip.setAttribute('role', 'region');
strip.setAttribute('aria-label', 'Waiting in other sessions');
const openButton = el('button', 'waiting-strip-open');
openButton.type = 'button';
const label = el('span', 'waiting-strip-label', 'Waiting');
const text = el('span', 'waiting-strip-text');
const session = el('span', 'waiting-strip-session');
const age = el('span', 'waiting-strip-age');
const more = el('span', 'waiting-strip-more');
openButton.append(label, text, session, age, more);
const allButton = el('button', 'waiting-strip-all', 'All');
allButton.type = 'button';
allButton.title = 'Everything waiting on you, on the Board';
strip.append(openButton, allButton);
strip.hidden = true;
composer.before(strip);

let current: { need: Need; more: number } | null = null;

// The Decide line as plain text (no links inside a button), or the lane's reason for prompts and jobs.
function shortText(need: Need): string {
  if (!need.text) return need.reason;
  const scratch = el('span');
  scratch.innerHTML = renderInline(need.text);
  for (const img of scratch.querySelectorAll('img')) img.replaceWith(img.alt); // never loads a raw src
  return scratch.textContent?.trim() || need.reason;
}

function render(): void {
  const active = tabs.active()?.id ?? null;
  // The ReturnStrip already says this tab's move: the strip then only speaks for other sessions (one accent per screen).
  const lane = returnStrip.isShown() ? waiting.shownItems().filter((need) => !(need.here && need.tabId === active)) : waiting.shownItems();
  current = stripPick(lane, active);
  strip.hidden = !current || composer.hidden; // an open overlay hides the reply box, and the strip with it
  if (!current) return;
  const { need } = current;
  const line = shortText(need);
  const name = sessionLabelText(need.title);
  const ago = sinceText(need.since);
  label.textContent = need.kind === 'asked' ? 'Claude asked' : 'Waiting';
  text.textContent = line;
  session.textContent = name;
  session.hidden = !name;
  age.textContent = ago;
  age.hidden = !ago;
  more.textContent = current.more ? `+${current.more} more` : '';
  more.hidden = !current.more;
  openButton.title = `Open ${need.title}`;
  openButton.setAttribute('aria-label', [`Open ${name || 'session'}: ${line}`, ago, current.more ? `${current.more} more waiting` : ''].filter(Boolean).join(', '));
}

openButton.addEventListener('click', () => { if (current) void waiting.openNeed(current.need); });
allButton.addEventListener('click', () => waiting.open());

window.addEventListener(waiting.CHANGED_EVENT, render);
window.addEventListener(returnStrip.SHOWN_EVENT, render);
new MutationObserver(render).observe(tabStrip, { subtree: true, attributeFilter: ['aria-selected'] }); // she switched tabs
new MutationObserver(render).observe(composer, { attributeFilter: ['hidden'] }); // an overlay opened or closed
setInterval(render, AGE_TICK_MS);
render();

// For snapshot tests: what the strip shows now.
export function state(): { shown: boolean; text: string; more: number } {
  return { shown: !strip.hidden, text: strip.hidden ? '' : text.textContent ?? '', more: strip.hidden ? 0 : current?.more ?? 0 };
}

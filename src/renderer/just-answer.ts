// Just the answer: a reader header toggle that shows each reply's headline, dek and status lines and folds the rest.
// Saved in Petal's config; fold.ts builds the fold, just-answer.css hides what it folds.
import { byId, el, isIpcError, query } from './dom';
import { isAnswerOnly, setAnswerOnly } from './fold';

const toggle = el('button', 'notes-toggle just-answer-toggle');
toggle.type = 'button';
toggle.id = 'just-answer-toggle';
toggle.title = 'Show each reply’s headline, summary and next step, with the rest folded';
toggle.innerHTML = '<svg class="dock-icon head-icon-only" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M5 7h14M5 12h9"/><path d="M5 17h4" stroke-dasharray="1 3"/></svg>';
toggle.append(el('span', 'head-label', 'Just the answer'));
query(byId('reader-head'), '.reader-head-end').prepend(toggle);

let redraw: () => void = () => {};
export const onChange = (listener: () => void): void => { redraw = listener; }; // reader.ts: render every reply again

export function setOn(on: boolean, persist = true): void {
  const changed = on !== isAnswerOnly();
  setAnswerOnly(on);
  document.documentElement.toggleAttribute('data-just-answer', on);
  toggle.setAttribute('aria-pressed', String(on));
  if (persist) void window.pastel.config.save({ reader: { justAnswer: on } });
  if (changed) redraw();
}

toggle.addEventListener('click', () => setOn(!isAnswerOnly()));
setOn(false, false);
void window.pastel.config.get().then((result) => { if (!isIpcError(result)) setOn(result.config.reader.justAnswer, false); });

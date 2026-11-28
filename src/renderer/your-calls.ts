// "Your calls" under a session's notes: each answer she gave Claude through Petal, newest first, the last 50.
import * as decisions from './decisions';
import { el } from './dom';
import { agoText } from '../shared/return-strip';
import { decisionText, type Decision } from '../shared/decisions';

const SHOWN = 50;

function row(d: Decision, now: number): HTMLLIElement {
  const said = decisionText(d, agoText(now - d.at));
  const item = el('li', `your-call your-call-${d.kind}`);
  item.append(el('span', 'your-call-verb', said.verb), ' ', el('code', 'your-call-tool', said.tool));
  if (d.kind === 'question' || !/^(yes|no)$/i.test(said.choice)) item.append(el('span', 'your-call-choice', ` · ${said.choice}`));
  item.append(el('span', 'your-call-ago', ` · ${said.ago}`));
  return item;
}

// A section that fills itself for the session and refills when she answers again; null session shows nothing.
export function section(sessionId: string | null): HTMLElement {
  const box = el('section', 'your-calls');
  box.setAttribute('aria-label', 'Your calls');
  box.hidden = true;
  const list = el('ol', 'your-calls-list');
  box.append(el('h3', 'your-calls-title', 'Your calls'), list);
  const fill = async (): Promise<void> => {
    if (!sessionId) return;
    const calls = await decisions.list(sessionId);
    const now = Date.now();
    list.replaceChildren(...calls.slice(0, SHOWN).map((d) => row(d, now)));
    box.hidden = !calls.length;
  };
  const onChange = (event: Event): void => {
    if (!box.isConnected) { window.removeEventListener(decisions.CHANGED_EVENT, onChange); return; }
    if ((event as CustomEvent<string>).detail === sessionId) void fill();
  };
  window.addEventListener(decisions.CHANGED_EVENT, onChange);
  void fill();
  return box;
}

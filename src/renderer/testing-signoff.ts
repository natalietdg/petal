// Sign-off's checklist: every flaky and quarantined test, each ticked by her before the sign-off is recorded.
import { el } from './dom';
import type { SignOffConfirm } from '../shared/testing-trust';

export function signOffChecklist(items: readonly SignOffConfirm[], sign: (confirmed: string[]) => void, cancel: () => void): HTMLElement {
  const box = el('section', 'tst-signoff-confirm');
  box.setAttribute('aria-label', 'Confirm before signing off');
  box.append(el('p', 'tst-signoff-lead', 'These tests are flaky or quarantined. Tick each one you checked before signing off.'));
  const list = el('ul', 'tst-signoff-list');
  const boxes: HTMLInputElement[] = [];
  const go = el('button', 'tst-button tst-primary tst-signoff-go', 'Sign off');
  go.type = 'button';
  go.disabled = true;
  for (const item of items) {
    const row = el('li', `tst-signoff-item is-${item.kind}`);
    const label = el('label', 'tst-signoff-label');
    const tick = el('input', 'tst-signoff-tick');
    tick.type = 'checkbox';
    tick.value = item.key;
    tick.addEventListener('change', () => { go.disabled = !boxes.every((b) => b.checked); });
    boxes.push(tick);
    label.append(tick, el('span', 'tst-signoff-name', item.label), el('span', `tst-tag is-${item.kind}`, item.kind === 'flaky' ? 'Flaky' : 'Quarantined'));
    row.append(label);
    list.append(row);
  }
  const back = el('button', 'tst-link tst-signoff-cancel', 'Cancel');
  back.type = 'button';
  back.addEventListener('click', cancel);
  go.addEventListener('click', () => sign(boxes.filter((b) => b.checked).map((b) => b.value)));
  const actions = el('div', 'tst-signoff-actions');
  actions.append(go, back);
  box.append(list, actions);
  return box;
}

// Customize › Network: every call Petal makes past this Mac, what starts it and how often, and the automatic update switch.
import { el } from './dom';
import { card, field, note, page, save } from './customize-kit';
import { NETWORK_CALLS, NOT_SENT, type NetworkCall } from '../shared/network-calls';

function row(call: NetworkCall): HTMLTableRowElement {
  const tr = el('tr');
  const name = el('th', null, call.name);
  name.scope = 'row';
  name.append(el('span', 'cz-net-to', call.goesTo));
  const start = el('td');
  start.append(el('span', `cz-net-start${call.start === 'on demand' ? '' : ' is-auto'}`, call.start));
  tr.append(name, start, el('td', null, `${call.trigger}. ${call.often}`), el('td', null, call.control));
  return tr;
}

function updateSwitch(): HTMLLabelElement {
  const box = el('input', 'cz-net-updates');
  Object.assign(box, { type: 'checkbox', checked: page.state.config.updates.autoCheck });
  box.addEventListener('change', async () => { box.checked = (await save({ updates: { autoCheck: box.checked } })).updates.autoCheck; });
  return field('Check for updates automatically', box, 'At launch and every 4 hours. Off means Petal checks only when you choose Petal › Check for Updates….');
}

export function renderNetwork(): HTMLElement[] {
  const table = el('table', 'cz-net-table');
  const head = el('tr');
  for (const title of ['Call and where it goes', 'Starts', 'When and how often', 'How to stop it']) {
    const th = el('th', null, title);
    th.scope = 'col';
    head.append(th);
  }
  const body = el('tbody');
  body.append(...NETWORK_CALLS.map(row));
  table.append(el('thead'), body);
  table.tHead?.append(head);
  return [
    card('Updates', updateSwitch()),
    card('What leaves this Mac', note(NOT_SENT), table),
  ];
}

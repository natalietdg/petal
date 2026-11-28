// Customize › Look › Calm reading: three switches that each trade a little of Petal's chrome or motion for an easier read.
import * as calm from './calm';
import { el } from './dom';
import { card, field, note, page, save } from './customize-kit';

type Switch = keyof calm.Calm;

const SWITCHES: readonly { key: Switch; label: string; hint: string }[] = [
  { key: 'stillMotion', label: 'Still pet and scene', hint: 'Your pet and scene stay on one frame, like macOS Reduce Motion but only in Petal.' },
  { key: 'easyReading', label: 'Easy reading', hint: 'Left-aligned text, no hyphenation, a gap between paragraphs. Applies to every reading style, Book included.' },
  { key: 'readerFirst', label: 'Reader-first', hint: 'Hides Testing, Library and Research in the dock, and opens each window on only the reply (Esc or ⌘⇧F for the full layout).' },
];

function toggle(key: Switch): HTMLInputElement {
  const box = el('input', 'cz-calm-toggle');
  Object.assign(box, { type: 'checkbox', checked: page.state.config.calm[key] });
  box.dataset.calm = key;
  box.addEventListener('change', async () => {
    const saved = await save({ calm: { [key]: box.checked } });
    box.checked = saved.calm[key];
    calm.apply(saved.calm);
  });
  return box;
}

export function calmCard(): HTMLDivElement {
  const rows = el('div', 'cz-fields');
  rows.append(...SWITCHES.map(({ key, label, hint }) => field(label, toggle(key), hint)));
  return card('Calm reading', rows, note('Each one is off until you switch it on, and every window follows.'));
}

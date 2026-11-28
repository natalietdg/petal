// Customize › Look › Terminal: font family, line height, letter spacing and copy on select, live on every open terminal.
import * as terminal from './terminal';
import { el } from './dom';
import { actionButton, card, field, keepConfig, note, numberInput, page, save } from './customize-kit';
import { DEFAULT_TERMINAL_PREFS, LETTER_SPACING, LINE_HEIGHT, type NumberRange } from '../shared/terminal-prefs';
import type { Config, ConfigPatch } from '../main/config-store';

// Main cleans the value; the terminals and the field both show what it kept.
async function saveTerminal(patch: ConfigPatch['terminal']): Promise<Config['terminal']> {
  const { terminal: saved } = await save({ terminal: patch });
  terminal.applyPrefs(saved);
  return saved;
}

const decimalInput = (value: number, range: NumberRange, key: 'lineHeight' | 'letterSpacing'): HTMLInputElement => {
  const input = numberInput(value, range.min, range.max, async (n) => (await saveTerminal({ [key]: n }))[key]);
  input.step = String(range.step);
  return input;
};

export function terminalCard(): HTMLDivElement {
  const prefs = page.state.config.terminal;
  const family = el('input', 'cz-input cz-command');
  Object.assign(family, { type: 'text', value: prefs.fontFamily, placeholder: DEFAULT_TERMINAL_PREFS.fontFamily, spellcheck: false });
  family.addEventListener('change', async () => { family.value = (await saveTerminal({ fontFamily: family.value })).fontFamily; });

  const copy = el('input', 'cz-terminal-copy');
  Object.assign(copy, { type: 'checkbox', checked: prefs.copyOnSelect });
  copy.addEventListener('change', async () => { copy.checked = (await saveTerminal({ copyOnSelect: copy.checked })).copyOnSelect; });

  const reset = actionButton('Reset terminal look', async () => {
    terminal.applyPrefs(keepConfig(await window.pastel.config.reset('terminal'), 'reset the terminal look').terminal);
    page.redraw();
  });

  const rows = el('div', 'cz-fields');
  rows.append(
    field('Font family', family, 'Comma separated, first font with the glyph wins. Add a Nerd Font for prompt symbols, like "Berkeley Mono", "Symbols Nerd Font Mono".'),
    field('Line height', decimalInput(prefs.lineHeight, LINE_HEIGHT, 'lineHeight'), `${LINE_HEIGHT.min} to ${LINE_HEIGHT.max}. ${DEFAULT_TERMINAL_PREFS.lineHeight} is Petal’s roomy default; 1.1 is close to most terminals.`),
    field('Letter spacing', decimalInput(prefs.letterSpacing, LETTER_SPACING, 'letterSpacing'), `${LETTER_SPACING.min} to ${LETTER_SPACING.max} px. ${DEFAULT_TERMINAL_PREFS.letterSpacing} is the default; 0 is tight.`),
    field('Copy on select', copy, 'Selected terminal text goes to the clipboard when you let go.'),
  );
  return card('Terminal', rows,
    note('Hold ⌥ while dragging to select text even when Claude Code is using the mouse.'),
    reset);
}

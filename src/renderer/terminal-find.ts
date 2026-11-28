// ⌘F with a terminal focused: a find bar over that terminal, searching its scrollback with xterm's search addon.
import type { Terminal } from '@xterm/xterm';
import { SearchAddon, type ISearchOptions } from '@xterm/addon-search';

export interface Results { index: number; count: number }
export interface FindState { open: boolean; query: string; results: Results }

interface Entry { term: Terminal; search: SearchAddon }

export const HIGHLIGHT_LIMIT = 1000; // the addon stops counting here, so the label says "1000+"
const NO_RESULTS: Results = { index: -1, count: 0 };

// "3 of 12", "3 of 1000+", or "No matches"; blank until she types.
export function resultLabel(query: string, { index, count }: Results, limit = HIGHLIGHT_LIMIT): string {
  if (!query) return '';
  if (!count) return 'No matches';
  const total = count >= limit ? `${limit}+` : String(count);
  return index >= 0 ? `${index + 1} of ${total}` : `${total} matches`;
}

// Keyed by the tab's host element, so a closed tab's entry goes with it.
const entries = new WeakMap<HTMLElement, Entry>();

// Called by terminal.create for every xterm.
export function attach(host: HTMLElement, term: Terminal): void {
  const search = new SearchAddon({ highlightLimit: HIGHLIGHT_LIMIT });
  term.loadAddon(search);
  entries.set(host, { term, search });
  search.onDidChangeResults(({ resultIndex, resultCount }) => {
    if (current?.host !== host) return;
    results = { index: resultIndex, count: resultCount };
    paint();
  });
}

// Decoration colours must be #RRGGBB; the theme's ANSI yellows are, in every theme.
function searchOptions(term: Terminal, incremental: boolean): ISearchOptions {
  const theme = term.options.theme ?? {};
  const match = theme.yellow ?? '#C4A000';
  const active = theme.brightYellow ?? '#FCE94F';
  return {
    incremental,
    decorations: {
      matchBackground: match,
      matchOverviewRuler: match,
      activeMatchBackground: active,
      activeMatchBorder: theme.foreground ?? '#FFFFFF',
      activeMatchColorOverviewRuler: active,
    },
  };
}

// ---- The bar, built on first use so this module loads without a DOM ----

interface Bar { root: HTMLElement; input: HTMLInputElement; count: HTMLElement }

let bar: Bar | null = null;
let current: { host: HTMLElement; entry: Entry } | null = null;
let results: Results = NO_RESULTS;

function button(className: string, label: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `term-find-button ${className}`;
  b.textContent = text;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', onClick);
  return b;
}

function buildBar(): Bar {
  const root = document.createElement('div');
  root.className = 'term-find-bar';
  root.setAttribute('role', 'search');
  root.hidden = true;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'term-find-input';
  input.placeholder = 'Find in terminal';
  input.setAttribute('aria-label', 'Find in terminal');
  input.spellcheck = false;
  const count = document.createElement('span');
  count.className = 'term-find-count';
  count.setAttribute('role', 'status');
  root.append(
    input,
    count,
    button('term-find-previous', 'Previous match', '↑', () => step(-1)),
    button('term-find-next', 'Next match', '↓', () => step(1)),
    button('term-find-close', 'Close find', '×', close),
  );
  input.addEventListener('input', () => runSearch(true));
  input.addEventListener('keydown', (event) => {
    const key = event.key;
    if (key !== 'Enter' && key !== 'Escape' && key !== 'ArrowUp' && key !== 'ArrowDown') return;
    event.preventDefault();
    event.stopPropagation(); // keeps Esc away from Focus mode and Stop Claude
    if (key === 'Escape') close();
    else step(key === 'ArrowUp' || (key === 'Enter' && event.shiftKey) ? -1 : 1);
  });
  return { root, input, count };
}

function paint(): void {
  if (bar) bar.count.textContent = resultLabel(bar.input.value, results);
}

function runSearch(incremental: boolean, direction: 1 | -1 = 1): void {
  if (!bar || !current) return;
  const { term, search } = current.entry;
  const query = bar.input.value;
  if (!query) {
    search.clearDecorations();
    term.clearSelection();
    results = NO_RESULTS;
    paint();
    return;
  }
  const options = searchOptions(term, incremental);
  if (direction === 1) search.findNext(query, options);
  else search.findPrevious(query, options);
}

export function step(direction: 1 | -1): void {
  runSearch(false, direction);
}

// The tab host holding focus, when focus is in a terminal or its find bar.
function focusedHost(): HTMLElement | null {
  const host = document.activeElement?.closest<HTMLElement>('.term-host');
  return host && entries.has(host) ? host : null;
}

// ⌘F routing: true when a terminal had focus and its find bar is now open.
export function openForFocusedTerminal(): boolean {
  const host = focusedHost();
  const entry = host && entries.get(host);
  if (!host || !entry) return false;
  if (current && current.host !== host) close();
  bar ??= buildBar();
  current = { host, entry };
  host.append(bar.root);
  bar.root.hidden = false;
  bar.input.focus();
  bar.input.select();
  if (bar.input.value) runSearch(true);
  return true;
}

export function close(): void {
  if (!bar || !current) return;
  const { term, search } = current.entry;
  bar.root.hidden = true;
  search.clearDecorations(); // also drops the cached term, so the addon's 200ms rehighlight after output finds nothing
  if (bar.input.value) term.clearSelection(); // findNext selected the last match; her own selection stays if nothing was searched
  results = NO_RESULTS;
  paint();
  current = null;
  term.focus();
}

export const isOpen = (): boolean => Boolean(bar && !bar.root.hidden);

// For snapshot tests.
export const state = (): FindState => ({ open: isOpen(), query: bar?.input.value ?? '', results: { ...results } });

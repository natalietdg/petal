// Research view: power-user scenarios grouped by persona; a row opens the scenario as a page, a persona heading opens its findings.
// The header's Scenarios | Personas switch swaps the list for the persona cards (personas.ts).
import * as overlays from './overlays';
import * as markdown from './markdown';
import * as personas from './personas';
import { byId, el, isIpcError } from './dom';
import { VERDICT_LABEL, filterScenarios, sortScenarios, type ResearchList, type ScenarioEntry } from '../shared/research';

const view = byId('research');
view.tabIndex = -1;

const head = el('header', 'res-head');
const title = el('h2', 'res-title', 'Scenarios');
const summary = el('p', 'res-summary');
const search = el('input', 'res-search');
search.type = 'search';
search.placeholder = 'Search scenarios';
search.setAttribute('aria-label', 'Search scenarios');
const tools = el('div', 'res-tools');
tools.append(search);
type Mode = 'scenarios' | 'personas';
let mode: Mode = 'scenarios';
const modeSwitch = el('div', 'res-mode');
modeSwitch.setAttribute('role', 'group');
modeSwitch.setAttribute('aria-label', 'Show');
const modeButtons = (['scenarios', 'personas'] as const).map((m) => {
  const b = el('button', 'res-mode-button', m === 'scenarios' ? 'Scenarios' : 'Personas');
  b.type = 'button';
  b.dataset.mode = m;
  b.addEventListener('click', () => { if (mode !== m) { mode = m; draw(); } });
  return b;
});
modeSwitch.append(...modeButtons);
head.append(title, modeSwitch, summary, tools);

const chips = el('div', 'res-chips');
chips.setAttribute('role', 'group');
chips.setAttribute('aria-label', 'Persona');
const listArea = el('div', 'res-list-area');
const empty = el('div', 'res-empty');
const reading = el('article', 'res-reading');
reading.hidden = true;
personas.root.hidden = true;
view.append(head, chips, listArea, empty, personas.root, reading);

let data: ResearchList = { personas: [], scenarios: [] };
let persona: string | null = null;
let query = '';

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function pill(className: string, text: string, value: string): HTMLSpanElement {
  const span = el('span', `res-pill ${className}`, text);
  span.dataset.value = value;
  return span;
}

function scenarioRow(s: ScenarioEntry): HTMLLIElement {
  const item = el('li', 'res-item');
  const button = el('button', 'res-row');
  button.type = 'button';
  button.dataset.id = s.id;
  const meta = el('span', 'res-row-meta');
  meta.append(pill('res-severity', s.severity, s.severity));
  if (s.latest) meta.append(pill('res-verdict', VERDICT_LABEL[s.latest], s.latest));
  button.append(el('span', 'res-row-title', s.title), el('span', 'res-row-feature', s.feature), meta);
  button.addEventListener('click', () => void openDoc(s.id));
  item.append(button);
  return item;
}

function drawChips(): void {
  const options: [string | null, string][] = [[null, 'All'], ...data.personas.map((p): [string, string] => [p.slug, p.persona])];
  chips.replaceChildren(...options.map(([slug, label]) => {
    const chip = el('button', 'res-chip', label);
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(slug === persona));
    chip.addEventListener('click', () => { persona = slug; draw(); });
    return chip;
  }));
  chips.hidden = data.personas.length < 2;
}

function draw(): void {
  for (const b of modeButtons) b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  title.textContent = mode === 'scenarios' ? 'Scenarios' : 'Personas';
  tools.hidden = mode !== 'scenarios';
  personas.root.hidden = mode !== 'personas';
  if (mode === 'personas') {
    for (const part of [chips, listArea, empty]) part.hidden = true;
    const rolePlay = data.personas.filter((p) => p.rolePlay).length;
    summary.textContent = data.personas.length ? [plural(data.personas.length, 'persona'), ...(rolePlay ? [`${rolePlay} role-play`] : [])].join(' · ') : '';
    void personas.show(data.personas);
    return;
  }
  const shown = sortScenarios(filterScenarios(data.scenarios, { persona, query }));
  const high = data.scenarios.filter((s) => s.severity === 'high').length;
  const tested = data.scenarios.filter((s) => s.latest).length;
  summary.textContent = data.scenarios.length
    ? [plural(data.scenarios.length, 'scenario'), `${plural(data.personas.length, 'persona')}`, `${high} high`, `${tested} tested`].join(' · ')
    : '';
  drawChips();
  const groups = data.personas.filter((p) => !persona || p.slug === persona).flatMap((p) => {
    const rows = shown.filter((s) => s.personaSlug === p.slug);
    if (!rows.length && query) return [];
    const section = el('section', 'res-group');
    const heading = el('button', 'res-group-head');
    heading.type = 'button';
    heading.title = 'Read what this persona found';
    heading.append(el('span', 'res-group-name', p.persona), el('span', 'res-group-who', p.who));
    heading.addEventListener('click', () => void openDoc(`persona:${p.slug}`));
    const list = el('ul', 'res-list');
    list.append(...rows.map(scenarioRow));
    section.append(heading, list);
    return [section];
  });
  listArea.replaceChildren(...groups);
  const nothing = groups.length === 0;
  empty.hidden = !nothing;
  listArea.hidden = nothing;
  empty.replaceChildren(
    el('p', 'res-empty-title', data.scenarios.length ? 'Nothing matches' : 'No research yet'),
    el('p', 'res-empty-text', data.scenarios.length
      ? 'Try another word or persona.'
      : 'Research agents write one file per persona to Petal’s research folder. Their scenarios show here as soon as a file lands.'),
  );
}

export async function openDoc(id: string): Promise<void> {
  const doc = await window.pastel.research.read(id);
  const back = el('button', 'res-back', `← Back to ${mode === 'personas' ? 'Personas' : 'Scenarios'}`);
  back.type = 'button';
  back.addEventListener('click', closeDoc);
  if (isIpcError(doc) || 'missing' in doc) {
    reading.replaceChildren(back, el('p', 'res-empty-text', 'That scenario couldn’t be opened. Its file may have changed.'));
  } else {
    const column = el('div', 'reader-column res-reading-column');
    column.append(el('h1', 'res-reading-title', doc.title), markdown.render(doc.markdown));
    reading.replaceChildren(back, column);
  }
  reading.dataset.id = id;
  for (const part of [head, chips, listArea, empty, personas.root]) part.hidden = true;
  reading.hidden = false;
  reading.scrollTop = 0;
  back.focus();
}

function closeDoc(): void {
  if (reading.hidden) return;
  const id = reading.dataset.id;
  reading.hidden = true;
  head.hidden = false;
  draw();
  if (mode === 'personas') { personas.focus(); return; }
  const row = id ? listArea.querySelector<HTMLButtonElement>(`.res-row[data-id="${CSS.escape(id)}"]`) : null;
  (row ?? search).focus();
}

// Esc while reading goes back to the list; Esc on the list closes the view (overlays.ts).
view.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || reading.hidden) return;
  event.stopImmediatePropagation();
  closeDoc();
}, true);

let searchTimer: ReturnType<typeof setTimeout> | undefined;
search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { query = search.value; draw(); }, 120);
});

export const isOpen = (): boolean => overlays.isOpen('research');

export async function load(): Promise<void> {
  const result = await window.pastel.research.list();
  data = isIpcError(result) ? { personas: [], scenarios: [] } : result;
  if (reading.hidden) draw();
}

export async function open(): Promise<void> {
  if (!overlays.show('research')) return;
  reading.hidden = true;
  head.hidden = false;
  await load();
  if (mode === 'personas') personas.focus(); else search.focus();
}

export const close = (): void => overlays.hide('research');
export const toggle = (): void => { if (isOpen()) close(); else void open(); };

export const state = () => ({
  mode,
  personas: personas.state(),
  persona,
  query,
  reading: reading.hidden ? null : reading.dataset.id ?? null,
  rows: [...listArea.querySelectorAll('.res-row-title')].map((n) => n.textContent ?? ''),
  summary: summary.textContent ?? '',
});

// The card's "Read findings" opens the same persona page as a group heading.
personas.root.addEventListener('pc-open-findings', (event) => void openDoc(`persona:${(event as CustomEvent<string>).detail}`));

window.pastel.research.onChanged(() => { if (isOpen()) void load(); });
byId('research-button').addEventListener('click', toggle);

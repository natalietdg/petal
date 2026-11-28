// Research › Personas: a persona list (a select when narrow) and one persona's card, with scoped background re-checks.
import { el, isIpcError } from './dom';
import { VERDICT_LABEL, type PersonaEntry, type Verdict } from '../shared/research';
import {
  ASK_VERDICT_LABEL, ROLE_PLAY_BADGE, SIMULATED_BADGE,
  type CaptureSet, type CardScenario, type PersonaAsk, type PersonaCard, type RecheckRequest,
} from '../shared/personas';

export const root = el('div', 'pc-wrap');
const list = el('nav', 'pc-list');
list.setAttribute('aria-label', 'Personas');
const select = el('select', 'pc-select');
select.setAttribute('aria-label', 'Persona');
const card = el('article', 'pc-card');
card.setAttribute('aria-live', 'polite');
root.append(list, select, card);

let personas: PersonaEntry[] = [];
let chosen: string | null = null;
let current: PersonaCard | null = null;
let panel: { scenarioId: string | null; screen: string | null } | null = null;
let captures: CaptureSet = { dir: '', files: [] };
let picked = new Set<string>();
let repo: string | null = null;
const pending = new Map<string, string>(); // slug -> status line while a re-check runs in the background
const results = new Map<string, string>(); // slug -> the last finished re-check's line

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;
const button = (className: string, text: string, onClick: () => void): HTMLButtonElement => {
  const b = el('button', className, text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
};

function drawList(): void {
  list.replaceChildren(...personas.map((p) => {
    const b = button('pc-list-item', '', () => void choose(p.slug));
    b.dataset.slug = p.slug;
    b.setAttribute('aria-current', String(p.slug === chosen));
    b.append(el('span', 'pc-list-name', p.persona), el('span', 'pc-list-who', p.who));
    if (p.rolePlay) b.append(el('span', 'pc-list-tag', 'Role-play'));
    return b;
  }));
  select.replaceChildren(...personas.map((p) => {
    const option = el('option', null, p.persona);
    option.value = p.slug;
    option.selected = p.slug === chosen;
    return option;
  }));
}

function badge(className: string, text: string): HTMLSpanElement {
  return el('span', `pc-badge ${className}`, text);
}

function stripOf(c: PersonaCard): HTMLElement {
  const strip = el('p', 'pc-strip');
  strip.setAttribute('aria-label', 'Verdicts from each scenario’s latest test');
  const parts: [string, number, string][] = [['resolved', c.strip.resolved, 'resolved'], ['partly', c.strip.partly, 'partly'], ['not-resolved', c.strip.notResolved, 'not resolved'], ['untested', c.strip.untested, 'untested']];
  strip.append(...parts.filter(([, n]) => n > 0).map(([value, n, word]) => {
    const pill = el('span', 'res-pill res-verdict pc-strip-pill', `${n} ${word}`);
    pill.dataset.value = value;
    if (c.rolePlay) pill.dataset.rolePlay = 'true'; // never shown as a win: role-play can't resolve
    return pill;
  }));
  if (c.rolePlay && c.strip.resolved) strip.append(el('span', 'pc-strip-note', 'Role-play verdicts don’t count as resolved.'));
  return strip;
}

function section(title: string, ...children: Node[]): HTMLElement {
  const s = el('section', 'pc-section');
  s.append(el('h4', 'pc-section-title', title), ...children);
  return s;
}

function verdictPill(verdict: Verdict | null, countsResolved: boolean): HTMLElement | null {
  if (!verdict) return el('span', 'res-pill pc-untested', 'Untested');
  const pill = el('span', 'res-pill res-verdict', VERDICT_LABEL[verdict]);
  pill.dataset.value = verdict;
  if (verdict === 'resolved' && !countsResolved) { pill.textContent = 'Resolved · role-play'; pill.title = 'A role-play persona’s verdict never counts as resolved.'; }
  return pill;
}

function compareOf(s: CardScenario): HTMLElement | null {
  if (!s.compare) return null;
  const box = el('div', 'pc-compare');
  const side = (label: string, ask: PersonaAsk): HTMLElement => {
    const col = el('div', 'pc-compare-side');
    col.append(el('p', 'pc-compare-head', `${label} · ${ask.at.slice(0, 10)} · ${ask.build}`));
    const verdicts = el('ul', 'pc-compare-verdicts');
    verdicts.append(...ask.verdicts.map((v) => el('li', null, `${ASK_VERDICT_LABEL[v.verdict]}: ${v.ask}`)));
    col.append(verdicts);
    const thumbs = el('div', 'pc-compare-thumbs');
    for (const name of s.compare?.pairs ?? []) {
      const img = el('img', 'pc-thumb');
      img.alt = `${name}, build ${ask.build}`;
      void window.pastel.personas.keptThumb(ask.build, name).then((src) => { if (!isIpcError(src) && src) img.src = src; });
      thumbs.append(img);
    }
    col.append(thumbs);
    return col;
  };
  box.append(side('Before', s.compare.before), side('After', s.compare.after));
  return box;
}

function scenarioRow(c: PersonaCard, s: CardScenario): HTMLLIElement {
  const li = el('li', 'pc-scenario');
  li.dataset.id = s.id;
  const head = el('div', 'pc-scenario-head');
  const pill = verdictPill(s.latest, s.countsResolved);
  head.append(el('span', 'pc-scenario-title', s.title), ...(pill ? [pill] : []));
  const recheck = button('pc-recheck', 'Re-check', () => void openPanel({ scenarioId: s.id, screen: null }));
  recheck.disabled = pending.has(c.slug);
  head.append(recheck);
  li.append(head);
  const compare = compareOf(s);
  if (compare) li.append(compare);
  return li;
}

function roundsOf(c: PersonaCard): HTMLElement {
  const ul = el('ul', 'pc-rounds');
  for (const r of c.rounds) {
    const what = r.scenarioId ? c.scenarios.find((s) => s.id === r.scenarioId)?.title ?? r.scenarioId : `Screen ${r.screen ?? ''}`;
    const li = el('li', 'pc-round', `${r.date} · ${r.build} · ${ASK_VERDICT_LABEL[r.verdict]} · ${what}`);
    if (r.dropped) li.append(el('span', 'pc-dropped', ` · ${plural(r.dropped, 'claim')} dropped (no evidence)`));
    ul.append(li);
  }
  for (const r of [...c.researchRounds].reverse()) {
    const counts = [[r.strip.resolved, 'resolved'], [r.strip.partly, 'partly'], [r.strip.notResolved, 'not resolved']].filter(([n]) => Number(n) > 0).map(([n, w]) => `${n} ${w}`).join(', ');
    ul.append(el('li', 'pc-round pc-round-research', `Research round ${r.round} · ${counts || 'no verdicts'}`));
  }
  if (!ul.childElementCount) ul.append(el('li', 'pc-round', 'No rounds yet.'));
  return ul;
}

function drawCard(): void {
  const c = current;
  if (!c) { card.replaceChildren(el('p', 'res-empty-text', personas.length ? 'Pick a persona.' : 'No personas yet.')); return; }
  const head = el('header', 'pc-card-head');
  const badges = el('p', 'pc-badges');
  badges.append(badge('pc-badge-sim', SIMULATED_BADGE));
  if (c.rolePlay) badges.append(badge('pc-badge-roleplay', ROLE_PLAY_BADGE));
  if (c.agreeing) badges.append(badge('pc-badge-agree', 'Agreeing a lot'));
  const name = el('h3', 'pc-name', c.persona);
  const findings = button('pc-link pc-findings', 'Read findings', () => root.dispatchEvent(new CustomEvent('pc-open-findings', { detail: c.slug })));
  head.append(name, el('p', 'pc-who', c.who), badges, findings);
  const parts: Node[] = [head, el('p', 'pc-brief', c.brief), stripOf(c)];
  if (c.asks.length) {
    const ol = el('ol', 'pc-asks');
    ol.append(...c.asks.map((a) => el('li', null, a)));
    parts.push(section('Top asks', ol));
  }
  if (c.quote) {
    const quote = el('blockquote', 'pc-quote');
    const link = el('a', 'pc-quote-link', c.quote.title || c.quote.url);
    link.href = c.quote.url;
    link.addEventListener('click', (event) => { event.preventDefault(); window.pastel.openLink(c.quote?.url ?? ''); });
    quote.append(el('p', null, `“${c.quote.text}”`), link);
    parts.push(section('In their words', quote));
  }
  const scenarios = el('ul', 'pc-scenarios');
  scenarios.append(...c.scenarios.map((s) => scenarioRow(c, s)));
  parts.push(section('Scenarios', scenarios));
  const screen = button('pc-recheck pc-recheck-screen', 'Re-check a screen', () => void openPanel({ scenarioId: null, screen: '' }));
  screen.disabled = pending.has(c.slug);
  parts.push(section('Rounds', roundsOf(c), screen));
  const status = pending.get(c.slug) ?? results.get(c.slug);
  if (status) parts.push(el('p', 'pc-status', status));
  if (panel) parts.push(panelOf(c));
  card.replaceChildren(...parts);
}

// ---- Re-check panel: question (generated, read-only), her note, captures, optional repo, estimate, Send.
const note = el('textarea', 'pc-note');
note.rows = 2;
note.maxLength = 500;
note.placeholder = 'Add a note (optional)';
note.setAttribute('aria-label', 'Note for this re-check');
const estimateLine = el('p', 'pc-estimate');
const screenPick = el('select', 'pc-screen-pick');
screenPick.setAttribute('aria-label', 'Screen to re-check');

function requestOf(c: PersonaCard): RecheckRequest | null {
  if (!panel) return null;
  const screen = panel.scenarioId ? null : screenPick.value || null;
  const chosenCaptures = [...picked];
  if (screen && !chosenCaptures.includes(screen)) chosenCaptures.unshift(screen);
  return { slug: c.slug, scenarioId: panel.scenarioId, screen, note: note.value, capturesDir: captures.dir, captures: chosenCaptures, repo };
}

async function refreshEstimate(): Promise<void> {
  const c = current;
  const request = c && requestOf(c);
  const send = card.querySelector<HTMLButtonElement>('.pc-send');
  if (!c || !request || !request.captures.length) {
    estimateLine.textContent = 'Pick at least one capture.';
    if (send) send.disabled = true;
    return;
  }
  const estimate = await window.pastel.personas.estimate(request);
  if (isIpcError(estimate)) { estimateLine.textContent = estimate.error; if (send) send.disabled = true; return; }
  const capped = estimate.usedToday >= estimate.cap;
  estimateLine.textContent = `${estimate.text} ${estimate.usedToday} of ${estimate.cap} re-checks used today.${capped ? ' That’s today’s limit.' : ''}`;
  if (send) send.disabled = capped || pending.has(c.slug);
}

function capturesGrid(): HTMLElement {
  const grid = el('div', 'pc-captures');
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', 'Captures to show the persona');
  if (!captures.files.length) grid.append(el('p', 'res-empty-text', 'No captures found. Pick a folder.'));
  for (const file of captures.files) {
    const label = el('label', 'pc-capture');
    const box = el('input', 'pc-capture-box');
    box.type = 'checkbox';
    box.value = file.name;
    box.checked = picked.has(file.name);
    box.addEventListener('change', () => { if (box.checked) picked.add(file.name); else picked.delete(file.name); void refreshEstimate(); });
    const img = el('img', 'pc-thumb');
    img.alt = '';
    if (file.thumb) img.src = file.thumb;
    label.append(box, img, el('span', 'pc-capture-name', file.name));
    grid.append(label);
  }
  return grid;
}

function panelOf(c: PersonaCard): HTMLElement {
  const box = el('section', 'pc-panel');
  box.setAttribute('aria-label', 'Re-check');
  const scenario = panel?.scenarioId ? c.scenarios.find((s) => s.id === panel?.scenarioId) : null;
  box.append(el('h4', 'pc-section-title', scenario ? `Re-check · ${scenario.title}` : 'Re-check a screen'));
  if (!scenario) {
    screenPick.replaceChildren(...captures.files.map((f) => { const o = el('option', null, f.name); o.value = f.name; return o; }));
    if (panel?.screen) screenPick.value = panel.screen;
    box.append(screenPick);
  }
  box.append(el('p', 'pc-question', scenario ? scenario.question : 'The persona says which of its asks this screen meets and what gets in its way.'));
  box.append(note);
  const folder = el('p', 'pc-folder', captures.dir ? `Captures from ${captures.dir}` : 'No capture folder yet.');
  folder.append(' ', button('pc-link', 'Other folder…', () => void pickCaptures()));
  box.append(folder, capturesGrid());
  const source = el('p', 'pc-folder', repo ? `Source code, read-only: ${repo}` : 'No source code. Captures only.');
  source.append(' ', button('pc-link', repo ? 'Remove' : 'Add a repo…', () => void toggleRepo()));
  box.append(source, estimateLine);
  const actions = el('div', 'pc-actions');
  const send = button('pc-send', 'Send', () => void sendRecheck());
  send.disabled = true;
  actions.append(send, button('pc-cancel', 'Cancel', () => { panel = null; drawCard(); }));
  box.append(actions);
  return box;
}

async function pickCaptures(): Promise<void> {
  const set = await window.pastel.personas.pickCaptures();
  if (isIpcError(set) || !set) return;
  captures = set;
  picked = new Set();
  drawCard();
  void refreshEstimate();
}

async function toggleRepo(): Promise<void> {
  if (repo) repo = null;
  else { const dir = await window.pastel.personas.pickRepo(); if (!isIpcError(dir) && dir) repo = dir; }
  drawCard();
  void refreshEstimate();
}

async function openPanel(target: { scenarioId: string | null; screen: string | null }): Promise<void> {
  panel = target;
  note.value = '';
  if (!captures.dir) {
    const set = await window.pastel.personas.captures(null);
    if (!isIpcError(set)) captures = set;
  }
  picked = new Set(target.scenarioId ? captures.files.slice(0, 3).map((f) => f.name) : []);
  drawCard();
  card.querySelector<HTMLElement>('.pc-panel .pc-section-title')?.scrollIntoView({ block: 'nearest' });
  card.querySelector<HTMLElement>(target.scenarioId ? '.pc-note' : '.pc-screen-pick')?.focus();
  void refreshEstimate();
}

screenPick.addEventListener('change', () => void refreshEstimate());

// Runs in the background: the card stays usable and the round lands when Claude answers.
async function sendRecheck(): Promise<void> {
  const c = current;
  const request = c && requestOf(c);
  if (!c || !request) return;
  pending.set(c.slug, 'Re-checking in the background. You can keep reading.');
  results.delete(c.slug);
  panel = null;
  drawCard();
  const result = await window.pastel.personas.recheck(request);
  pending.delete(c.slug);
  if (isIpcError(result)) {
    results.set(c.slug, `Re-check didn’t finish. ${result.error}`);
  } else {
    const a = result.ask;
    results.set(c.slug, [`Saved as a round · ${plural(a.verdicts.length, 'verdict')}`, `${plural(a.dropped, 'claim')} dropped (no evidence)`, `used ${a.tokens.toLocaleString('en-US')} tokens`].join(' · '));
    if (chosen === c.slug) current = result.card;
  }
  if (chosen === c.slug) drawCard();
}

async function choose(slug: string): Promise<void> {
  chosen = slug;
  panel = null;
  drawList();
  const result = await window.pastel.personas.card(slug);
  if (chosen !== slug) return;
  current = isIpcError(result) || 'missing' in result ? null : result;
  drawCard();
}

select.addEventListener('change', () => void choose(select.value));

// The view's persona list changed (a file landed or the view opened).
export async function show(next: PersonaEntry[]): Promise<void> {
  personas = next;
  if (!chosen || !personas.some((p) => p.slug === chosen)) chosen = personas[0]?.slug ?? null;
  drawList();
  if (chosen && !panel) await choose(chosen);
  else if (!chosen) { current = null; drawCard(); }
}

export const focus = (): void => {
  (window.matchMedia('(min-width: 1000px)').matches ? list.querySelector<HTMLElement>('[aria-current="true"]') : select)?.focus();
};

export const state = () => ({
  chosen,
  names: personas.map((p) => p.persona),
  card: current ? { persona: current.persona, rolePlay: current.rolePlay, agreeing: current.agreeing, rounds: current.rounds.length, usedToday: current.usedToday } : null,
  panel: panel ? { ...panel } : null,
  pending: chosen ? pending.has(chosen) : false,
  result: chosen ? results.get(chosen) ?? null : null,
  estimate: estimateLine.textContent ?? '',
  captures: captures.files.map((f) => f.name),
});

// Board's By stage view: the By repo | By stage toggle, the rail, and the columns Work › Test › Review › After review.
// After review holds Staging (merged, as of the last fetch), Staging check (a staging-level run passed) and Prod (a release
// tag), each card wearing its stage: one calm fourth column instead of three mostly empty ones, so nothing scrolls sideways.
// Where git can't tell, a card offers one click to mark the next stage, and Undo; Prod offers Close session.
import * as research from './research';
import * as testing from './testing';
import * as reviewLane from './board-review-lane';
import * as coord from './coord';
import * as tabs from './tabs';
import * as composer from './composer';
import { el, isIpcError } from './dom';
import {
  COLUMNS, COLUMN_WORDS, MARK_WORDS, NO_PIPELINE, RAIL_MIN_WIDTH, STAGES, STAGE_WORDS, columnOf, nextMark, placedByMark, railSteps, sessionPr, stageCounts, stageLine, stageOf,
  type Column, type MarkStage, type Stage, type StagePr, type StageSignals,
} from '../shared/board-stages';
import type { BoardCard } from '../shared/sessions-board';
import type { PipelineFacts } from '../main/pipeline-signals';

const PR_REFRESH_MS = 30_000; // log reads; a new set of cards refreshes sooner
const PIPELINE_REFRESH_MS = 30_000; // git reads; a mark or a merge refreshes at once
const CONCLUDE_WAIT_MS = 10 * 60_000; // how long Close session waits for the conclusion before leaving the tab be

export type CardBuilder = (card: BoardCard, line: string, actions: readonly HTMLElement[], stage: Stage | null) => HTMLLIElement;

let byStage = false;
let researchCount: number | null = null;
const prs = new Map<string, StagePr | null>();
let prsKey = '';
let prsAt = 0;
let prsLoading = false;
const pipeline = new Map<string, PipelineFacts>();
let pipelineKey = '';
let pipelineAt = 0;
let pipelineLoading = false;
let closeAsking: string | null = null; // the Prod card showing "Conclude and close?"
const notes = new Map<string, string>(); // per session: what Close session or a mark is doing
const collapsed = new Set<Column>(); // in memory only, like the repo groups
let lastShown: readonly BoardCard[] = [];
let rerender: () => void = () => undefined;

const toggle = el('div', 'board-grouping');
toggle.setAttribute('role', 'group');
toggle.setAttribute('aria-label', 'Group cards');
const byRepoButton = groupButton('By repo', false);
const byStageButton = groupButton('By stage', true);
toggle.append(byRepoButton, byStageButton);

const rail = el('nav', 'board-rail');
rail.setAttribute('aria-label', 'Stages');
rail.hidden = true;

function groupButton(label: string, stage: boolean): HTMLButtonElement {
  const button = el('button', 'board-grouping-option', label);
  button.type = 'button';
  button.addEventListener('click', () => setByStage(stage));
  return button;
}

export const isOn = (): boolean => byStage;
export function paintToggle(): void {
  byRepoButton.setAttribute('aria-pressed', String(!byStage));
  byStageButton.setAttribute('aria-pressed', String(byStage));
}
export const toggleElement = (): HTMLElement => toggle;
export const railElement = (): HTMLElement => rail;

function setByStage(on: boolean): void {
  if (on === byStage) return;
  byStage = on;
  void window.pastel.config.save({ board: { byStage: on } });
  rerender();
}

// The saved choice and Research's count, read when the Board opens; git is asked afresh too.
export async function refresh(): Promise<void> {
  pipelineAt = 0;
  const [state, list] = await Promise.all([window.pastel.config.get(), window.pastel.research.list()]);
  if (!isIpcError(state)) byStage = state.config.board.byStage === true;
  researchCount = isIpcError(list) ? null : list.scenarios.length;
  rerender();
}

export function init(onChange: () => void): void {
  rerender = onChange;
  reviewLane.onChange(() => { pipelineAt = 0; onChange(); }); // a merge moves a card to Staging
  let wide = window.innerWidth >= RAIL_MIN_WIDTH;
  window.addEventListener('resize', () => { const now = window.innerWidth >= RAIL_MIN_WIDTH; if (now !== wide) { wide = now; onChange(); } }); // the rail comes and goes at 1000px
}

export const stateKey = (): string => JSON.stringify([byStage, researchCount, [...prs], [...pipeline], [...collapsed], closeAsking, [...notes], reviewLane.stateKey(), window.innerWidth >= RAIL_MIN_WIDTH]);

function signalsOf(card: BoardCard): StageSignals {
  const facts = reviewLane.facts(card.sessionId);
  const after = pipeline.get(card.sessionId);
  const petalMerged = reviewLane.wasMerged(card.sessionId) ? { at: null, into: 'its base', by: 'petal' as const } : null; // before git is read again
  return {
    busy: card.status === 'working',
    waiting: card.status === 'waiting',
    ahead: facts?.ahead ?? 0,
    run: facts?.run ?? null,
    pr: prs.get(card.sessionId) ?? null,
    ...NO_PIPELINE,
    ...(after ? { stagingCheck: after.stagingCheck, prodTag: after.prodTag, mark: after.mark } : {}),
    merged: after?.merged ?? petalMerged,
  };
}

// Each card's own PR, from its session log (read incrementally in main).
async function loadPrs(cards: readonly BoardCard[]): Promise<void> {
  const ids = cards.map((c) => c.sessionId).sort();
  const branchOf = (id: string): string | null => reviewLane.facts(id)?.branch ?? coord.session(id)?.branch ?? null;
  const key = JSON.stringify(ids.map((id) => [id, branchOf(id)])); // a branch read later asks again
  if (prsLoading || (key === prsKey && Date.now() - prsAt < PR_REFRESH_MS)) return;
  prsLoading = true;
  prsKey = key;
  prsAt = Date.now();
  const found = await Promise.all(ids.map(async (id) => {
    const view = await window.pastel.prs.list(id);
    return [id, isIpcError(view) || !view ? null : sessionPr(view.prs, branchOf(id))] as const;
  }));
  prsLoading = false;
  prs.clear();
  for (const [id, pr] of found) prs.set(id, pr);
  rerender();
}

// Each card's pipeline after Review: merged, staging check, release tag and her mark, read from git and the Testing store.
async function loadPipeline(cards: readonly BoardCard[], force = false): Promise<void> {
  const ids = cards.filter((c) => !c.outside).map((c) => c.sessionId).sort();
  const key = ids.join(',');
  if (pipelineLoading || (!force && key === pipelineKey && Date.now() - pipelineAt < PIPELINE_REFRESH_MS)) return;
  pipelineLoading = true;
  pipelineKey = key;
  pipelineAt = Date.now();
  const tasks = Object.fromEntries(ids.flatMap((id) => { const task = coord.session(id)?.task?.id; return task ? [[id, task]] : []; }));
  const found = ids.length ? await window.pastel.pipeline.list(ids, tasks) : {};
  pipelineLoading = false;
  if (isIpcError(found)) return;
  pipeline.clear();
  for (const [id, facts] of Object.entries(found)) pipeline.set(id, facts);
  rerender();
}

async function setMark(card: BoardCard, stage: MarkStage | null): Promise<void> {
  const branch = pipeline.get(card.sessionId)?.branch ?? reviewLane.facts(card.sessionId)?.branch ?? null;
  const result = await window.pastel.pipeline.mark(card.sessionId, branch, stage);
  if (isIpcError(result)) notes.set(card.sessionId, result.error);
  else notes.delete(card.sessionId);
  await loadPipeline(lastShown, true);
  rerender();
}

// Close session: her "conclude" through the reply box (the existing conclude path writes the conclusion and Petal
// closes the session's claude), then the tab once the conclusion has landed. Never automatic; she confirmed first.
async function concludeAndClose(card: BoardCard): Promise<void> {
  closeAsking = null;
  const tab = card.tabId ? tabs.get(card.tabId) : null;
  if (!tab) { notes.set(card.sessionId, 'Open its tab to conclude and close it.'); rerender(); return; }
  if (tab.update?.state !== 'live') { tabs.requestClose(tab.id); return; } // Claude already ended: nothing to conclude
  const before = tab.update.conclusion?.at ?? null;
  if (!(await composer.pasteToClaude(tab, 'conclude'))) {
    notes.set(card.sessionId, 'Claude is asking something in this tab. Answer it first, then Close session.');
    rerender();
    return;
  }
  notes.set(card.sessionId, 'Concluding. The tab closes once the conclusion is in.');
  rerender();
  const started = Date.now();
  const watch = setInterval(() => {
    const now = tabs.get(tab.id);
    const landed = now?.update?.conclusion?.at ?? null;
    if (!now || (landed && landed !== before)) {
      clearInterval(watch);
      notes.delete(card.sessionId);
      if (now) tabs.requestClose(now.id);
      rerender();
    } else if (Date.now() - started > CONCLUDE_WAIT_MS) {
      clearInterval(watch);
      notes.set(card.sessionId, 'No conclusion yet. The tab stays open.');
      rerender();
    }
  }, 1000);
}

function actionButton(label: string, name: string, onClick: () => void, className = 'session-link board-stage-action'): HTMLButtonElement {
  const button = el('button', className, label);
  button.type = 'button';
  button.setAttribute('aria-label', `${label}: ${name}`);
  button.addEventListener('click', onClick);
  return button;
}

function closeConfirm(card: BoardCard): HTMLElement {
  const line = el('p', 'board-confirm board-stage-confirm');
  line.setAttribute('role', 'group');
  const yes = actionButton('Conclude and close', card.name, () => void concludeAndClose(card), 'session-link session-yes board-stage-close-yes');
  const no = actionButton('Cancel', card.name, () => { closeAsking = null; rerender(); }, 'session-link session-no');
  line.append(el('span', '', 'In prod. Conclude this session and close its tab?'), yes, el('span', 'session-sep', '·'), no);
  return line;
}

// The buttons a card offers for its stage; Work has none, the card itself opens the session.
function actionsOf(stage: Stage, card: BoardCard, s: StageSignals): HTMLElement[] {
  const out: HTMLElement[] = [];
  if (stage === 'test') out.push(actionButton('Open Testing', card.name, () => void (s.run ? testing.openRun(s.run.id) : testing.open())));
  if (stage === 'review' && s.ahead > 0) out.push(actionButton('Open diff', card.name, () => void reviewLane.openDiff(card.sessionId)));
  const pr = s.pr;
  if (stage === 'review' && pr) out.push(actionButton('Open PR', card.name, () => window.pastel.openLink(pr.url)));
  const check = s.stagingCheck;
  if (stage === 'staging') out.push(actionButton('Open Testing', card.name, () => void (check ? testing.openRun(check.runId) : testing.open())));
  if (stage === 'prod') out.push(actionButton('In prod · Close session', card.name, () => { closeAsking = card.sessionId; rerender(); }, 'session-link board-stage-action board-stage-close'));
  const mark = nextMark(stage);
  if (mark && !card.outside) out.push(actionButton(MARK_WORDS[mark], card.name, () => void setMark(card, mark), 'session-link board-stage-action board-stage-mark'));
  if (placedByMark(s) && !card.outside) out.push(actionButton('Undo', card.name, () => void setMark(card, null), 'session-link board-stage-action board-stage-undo'));
  if (closeAsking === card.sessionId) out.push(closeConfirm(card));
  const note = notes.get(card.sessionId);
  if (note) out.push(el('p', 'board-note', note));
  return out;
}

const columnId = (column: Column): string => `board-stage-${column}`;

function stageHead(column: Column, count: number): HTMLElement {
  const heading = el('h3', 'board-stage-title');
  const head = el('button', 'board-stage-head');
  head.type = 'button';
  head.dataset.stage = column;
  head.setAttribute('aria-expanded', String(!collapsed.has(column)));
  head.setAttribute('aria-controls', `${columnId(column)}-cards`);
  head.append(el('span', 'board-stage-name', COLUMN_WORDS[column]), el('span', 'board-repo-count', String(count)));
  head.addEventListener('click', () => {
    if (collapsed.has(column)) collapsed.delete(column);
    else collapsed.add(column);
    rerender();
  });
  heading.append(head);
  return heading;
}

function railStep(label: string, count: number | null, stage: string, onClick: () => void): HTMLButtonElement {
  const button = el('button', 'board-rail-step', count === null ? label : `${label} ${count}`);
  button.type = 'button';
  button.dataset.stage = stage;
  button.addEventListener('click', onClick);
  return button;
}

function scrollToColumn(column: Column): void {
  const head = document.querySelector<HTMLElement>(`#${columnId(column)} .board-stage-head`);
  head?.scrollIntoView({ block: 'nearest' });
  head?.focus();
}

// Only where the columns stack (their headers are off screen) and only stages holding something.
function paintRail(counts: Record<Stage, number>): void {
  const focused = (document.activeElement as HTMLElement | null)?.closest('.board-rail-step')?.getAttribute('data-stage');
  const steps = railSteps(counts, researchCount, window.innerWidth).map(({ stage, count }) => (stage === 'research'
    ? railStep('Research', count, 'research', () => void research.open())
    : railStep(STAGE_WORDS[stage], count, stage, () => (stage === 'test' ? void testing.open() : scrollToColumn(columnOf(stage))))));
  if (!steps.length) rail.hidden = true;
  rail.replaceChildren(...steps.flatMap((step, i) => (i ? [el('span', 'board-rail-sep', '›'), step] : [step])));
  rail.querySelectorAll('.board-rail-sep').forEach((sep) => sep.setAttribute('aria-hidden', 'true'));
  if (focused) rail.querySelector<HTMLElement>(`[data-stage="${focused}"]`)?.focus();
}

// The four columns for the grid, the rail repainted to match. Cards in no stage are left out.
export function columns(cards: readonly BoardCard[], build: CardBuilder, workLine: (card: BoardCard) => string): HTMLLIElement[] {
  lastShown = cards;
  void loadPrs(cards);
  void loadPipeline(cards);
  const placed = cards.map((card) => { const signals = signalsOf(card); return { card, signals, stage: stageOf(signals) }; });
  const counts = stageCounts(placed.map((p) => p.stage));
  paintRail(counts);
  reviewLane.fold(placed.filter((p) => p.stage === 'review').map((p) => p.card.sessionId)); // the lane doesn't repeat the column
  const unplaced = placed.filter((p) => p.stage === null).map((p) => p.card);
  return [...COLUMNS.map((column) => columnItem(column, placed, build, workLine)), ...(unplaced.length ? [idleItem(unplaced, build)] : [])];
}

// Sessions in no stage (idle, nothing ahead of its base): folded into one row so they can still be opened or closed.
let idleOpen = true; // open by default: every session, idle or not, has its card and Close in view
function idleItem(cards: readonly BoardCard[], build: CardBuilder): HTMLLIElement {
  const item = el('li', 'board-stage board-stage-idle');
  item.id = 'board-stage-idle';
  const head = el('button', 'board-stage-head');
  head.type = 'button';
  head.setAttribute('aria-expanded', String(idleOpen));
  head.setAttribute('aria-controls', 'board-stage-idle-cards');
  head.append(el('span', 'board-stage-name', 'Not in a stage'), el('span', 'board-repo-count', String(cards.length)));
  head.addEventListener('click', () => { idleOpen = !idleOpen; rerender(); });
  const heading = el('h3', 'board-stage-title');
  heading.append(head);
  const list = el('ul', 'board-stage-cards');
  list.id = 'board-stage-idle-cards';
  list.setAttribute('aria-label', 'Not in a stage');
  list.hidden = !idleOpen;
  if (idleOpen) list.append(...cards.map((card) => build(card, card.status === 'concluded' ? 'Concluded' : 'Idle · nothing ahead of its base', [], null)));
  item.append(heading, list);
  return item;
}

function columnItem(column: Column, placed: readonly { card: BoardCard; signals: StageSignals; stage: Stage | null }[], build: CardBuilder, workLine: (card: BoardCard) => string): HTMLLIElement {
  const item = el('li', 'board-stage');
  item.id = columnId(column);
  item.dataset.stage = column;
  // After review reads in pipeline order: Staging, then Staging check, then Prod.
  const inColumn = placed.filter((p) => p.stage !== null && columnOf(p.stage) === column)
    .sort((a, b) => STAGES.indexOf(a.stage as Stage) - STAGES.indexOf(b.stage as Stage));
  if (!inColumn.length) {
    item.classList.add('board-stage-empty');
    item.append(el('p', 'board-stage-none', `${COLUMN_WORDS[column]} · none`));
    return item;
  }
  const list = el('ul', 'board-stage-cards');
  list.id = `${columnId(column)}-cards`;
  list.setAttribute('aria-label', COLUMN_WORDS[column]);
  list.hidden = collapsed.has(column);
  if (!list.hidden) {
    list.append(...inColumn.map(({ card, signals, stage }) => {
      const at = stage ?? 'work';
      const line = at === 'work' ? workLine(card) : stageLine(at, signals);
      return build(card, line, actionsOf(at, card, signals), column === 'after' ? at : null);
    }));
  }
  item.append(stageHead(column, inColumn.length), list);
  return item;
}

// For snapshot checks: where each card sits and whether her mark put it there.
export const placedState = (): { sessionId: string; stage: Stage | null; marked: boolean }[] =>
  lastShown.map((card) => { const s = signalsOf(card); return { sessionId: card.sessionId, stage: stageOf(s), marked: placedByMark(s) }; });

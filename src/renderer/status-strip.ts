// The Doing / Recommend / Next strip, plus one progress bar (the test loop's, else the factory Station's),
// shown in the reader's header and atop History's preview.
import { el } from './dom';
import * as advanced from './advanced';
import { parseStation, stationBarHtml, type StationProgress } from '../shared/station-line';
import { loopBarHtml, parseLoop, type LoopProgress } from '../shared/loop-line';
import { parseTask, TASK_STATE_WORDS, type TaskLine } from '../shared/task-line';
import { hasStatus, parseStatus, stripRepeatsBody, STATUS_KEYS, STATUS_TITLES, type StatusLines } from '../shared/status-lines';
import type { YourMove } from '../shared/your-move';

export function createStrip(): HTMLDivElement {
  const strip = el('div', 'status-strip');
  strip.hidden = true;
  strip.setAttribute('aria-label', 'What Claude is doing');
  return strip;
}

function rows(lines: StatusLines): HTMLElement[] {
  return STATUS_KEYS.flatMap((key) => {
    const sentence = lines[key];
    if (!sentence) return [];
    const row = el('div', `status-row status-${key}`);
    const text = el('span', 'status-text', sentence);
    text.title = sentence; // the strip cuts long lines; hover shows them whole
    row.append(el('span', 'status-chip', STATUS_TITLES[key]), text);
    return [row];
  });
}

function stationRow(station: StationProgress): HTMLElement {
  const row = el('div', 'status-row status-station advanced-only');
  row.append(el('span', 'status-chip', 'Station'));
  row.insertAdjacentHTML('beforeend', stationBarHtml(station)); // built from escaped text only
  return row;
}

function loopRow(loop: LoopProgress): HTMLElement {
  const row = el('div', 'status-row status-station status-loop');
  row.append(el('span', 'status-chip', 'Loop'));
  row.insertAdjacentHTML('beforeend', loopBarHtml(loop)); // built from escaped text only
  return row;
}

function taskRow(task: TaskLine): HTMLElement {
  const row = el('div', 'status-row status-task advanced-only');
  const text = el('span', 'status-text', `${task.title} · ${TASK_STATE_WORDS[task.state]}`);
  text.title = text.textContent ?? '';
  row.append(el('span', 'status-chip', 'Task'), text);
  return row;
}

type Found = { lines: StatusLines; station: StationProgress | null; loop: LoopProgress | null; task: TaskLine | null; at: number };

// The newest reply only: an older reply's Doing, Station or Loop over a newer reply is stale, so the strip hides instead.
function newestLines(newestFirst: readonly string[]): Found | null {
  const markdown = newestFirst[0];
  if (markdown === undefined) return null;
  const lines = parseStatus(markdown);
  const power = advanced.isOn(); // Station and Task lines are Advanced tools; the test loop and Doing / Recommend / Next always show
  const station = power ? parseStation(markdown) : null;
  const loop = parseLoop(markdown);
  const task = power ? parseTask(markdown) : null;
  return hasStatus(lines) || station || loop || task ? { lines, station, loop, task, at: 0 } : null;
}

// One bar: a Loop line wins over a Station line in the same reply.
const barRow = (found: Found): HTMLElement[] => (found.loop ? [loopRow(found.loop)] : found.station ? [stationRow(found.station)] : []);

// The NEXT slot is her move (shared/your-move.ts), the line the Board and the lane show; a permission or question on
// screen is the prompt dock's to say, so the slot stays empty then.
const withMove = (lines: StatusLines, move: YourMove | null | undefined): StatusLines => {
  if (move === undefined) return lines;
  const { next: _next, ...rest } = lines;
  return move?.kind === 'next' ? { ...rest, next: move.text } : rest;
};

// Replies newest first; hidden when the newest carries no status line, or shows them itself. whenEmpty (why there are
// none) shows only while no reply in the session has any: an older reply's lines mean the style is on.
export function paintStrip(strip: HTMLElement, newestFirst: readonly string[], whenEmpty: HTMLElement | null = null, move?: YourMove | null): void {
  const found = newestLines(newestFirst);
  if (found && stripRepeatsBody(found.at)) { strip.hidden = true; strip.replaceChildren(); return; } // the reply shows its own block
  const offer = !found && whenEmpty && !newestFirst.some((markdown) => hasStatus(parseStatus(markdown))) ? whenEmpty : null;
  strip.hidden = !found && !offer;
  strip.replaceChildren(...(found ? [...rows(withMove(found.lines, move)), ...barRow(found), ...(found.task ? [taskRow(found.task)] : [])] : offer ? [offer] : []));
}

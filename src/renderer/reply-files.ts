// "Files this reply made or changed" under a reply: Open, Show in Finder, Read in Petal for Markdown, and Put files back.
// Painted by code-review-tab.ts from the session summary it already fetches, so no reply is read twice.
import { el, isIpcError } from './dom';
import * as markdown from './markdown';
import * as tabs from './tabs';
import * as composer from './composer';
import * as layout from './layout';
import { matches, type TurnMatch } from './code-review-groups';
import { isAgentSource, type ReviewSource, type SessionSummary } from '../shared/code-review';
import { isMarkdownFile, runsWhenOpened, uniqueFiles, type PutBackFile, type ReplyFile, type ReplyFileAction, type ReplyMatch } from '../shared/reply-files';

interface Row { key: string; element: HTMLElement }
const rows = new WeakMap<HTMLElement, Row>(); // one row per reply host, kept across redraws

const label = (file: ReplyFile): string => file.display || file.path;

function button(text: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'rf-button', text);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}

const say = (note: HTMLElement, text: string): void => { note.textContent = text; };
const result = (note: HTMLElement, done: ReplyFileAction | { error: string }): void => {
  if (isIpcError(done)) say(note, done.error);
  else say(note, done.ok ? '' : done.reason);
};

function fileItem(source: ReviewSource, file: ReplyFile, note: HTMLElement): HTMLLIElement {
  const item = el('li', 'rf-file');
  const name = el('span', 'rf-name', label(file));
  name.title = file.path;
  const actions = el('span', 'rf-actions');
  if (isMarkdownFile(file.path)) actions.append(button('Read in Petal', () => void readInPetal(source, file, note)));
  if (!runsWhenOpened(file.path)) actions.append(button('Open', () => void window.pastel.replyFiles.open(source, file.path).then((r) => result(note, r))));
  actions.append(button('Show in Finder', () => void window.pastel.replyFiles.reveal(source, file.path).then((r) => result(note, r))));
  item.append(name, actions);
  return item;
}

// The document in a reading view over the reply: read-only, rendered and sanitised like a reply.
async function readInPetal(source: ReviewSource, file: ReplyFile, note: HTMLElement): Promise<void> {
  const read = await window.pastel.replyFiles.read(source, file.path);
  if (isIpcError(read)) { say(note, read.error); return; }
  if ('refused' in read) { say(note, read.refused); return; }
  const dialog = el('dialog', 'rf-reader');
  dialog.setAttribute('aria-label', read.name);
  const head = el('div', 'rf-reader-head');
  const close = button('Close', () => dialog.close());
  head.append(el('span', 'rf-reader-name', label(file)), button('Open', () => void window.pastel.replyFiles.open(source, file.path).then((r) => result(note, r))), close);
  const body = el('article', 'rf-reader-body');
  body.append(markdown.render(read.markdown));
  if (read.truncated) body.append(el('p', 'rf-note', 'Showing the first 1 MB. Open the file to read the rest.'));
  dialog.append(head, body);
  dialog.addEventListener('close', () => dialog.remove());
  (document.querySelector('#reader .reader-column') ?? document.body).append(dialog); // inside the reader, so its reading style applies
  dialog.showModal();
  close.focus();
}

const REWIND_CONFIRM = [
  'Use Claude Code’s rewind?',
  '',
  'Petal first saves a copy of the files as they are now, so nothing is lost.',
  'Then it types /rewind into this session. Claude Code lists earlier messages: pick the one before this reply, then choose to restore the code.',
  'Nothing changes until you pick there.',
].join('\n');

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// Why Claude can't be touched right now in this tab, or null when it is idle.
function notNow(tabId: string): string | null {
  const tab = tabs.get(tabId);
  if (tab?.update?.busy) return 'Claude is still working. Try again once it has finished.';
  if (tab && composer.claudeIsAsking(tab)) return 'Claude is asking something. Answer it first, then try again.';
  return null;
}

function showCopiesButton(folder: string, note: HTMLElement): HTMLButtonElement {
  const show = button('Show saved copies', () => void window.pastel.replyFiles.showCopies(folder).then((r) => result(note, r)));
  show.classList.add('rf-copies');
  return show;
}

// Claude Code's own /rewind does the restore; Petal only keeps a copy first and types the command.
async function rewind(tabId: string, source: ReviewSource, match: ReplyMatch, note: HTMLElement, row: HTMLElement): Promise<void> {
  const tab = tabs.get(tabId);
  if (!tab || tab.update?.state !== 'live') { say(note, 'Claude isn’t running in this tab, so it can’t rewind.'); return; }
  const blocked = notNow(tabId);
  if (blocked) { say(note, blocked); return; }
  if (!window.confirm(REWIND_CONFIRM)) return;
  const copies = await window.pastel.replyFiles.saveCopies(source, match);
  if (isIpcError(copies)) { say(note, copies.error); return; }
  if ('refused' in copies) { say(note, copies.refused); return; }
  if (!(await composer.pasteToClaude(tab, '/rewind'))) { say(note, 'Couldn’t reach Claude in this tab. Your copies are saved.'); }
  else {
    layout.setTerminalMinimised(false); // the list to pick from is in the terminal
    say(note, `Saved ${copies.saved} file${copies.saved === 1 ? '' : 's'} as they were.${copies.missing ? ` ${copies.missing} couldn’t be copied.` : ''} Pick the point to go back to in the terminal.`);
  }
  row.querySelector('.rf-copies')?.remove();
  note.after(showCopiesButton(copies.folder, note));
}

// A file's before-vs-now diff as a fenced block, so the reader's ```diff styling paints it and sanitises it.
function diffBlock(diff: string): Node {
  const longest = Math.max(2, ...[...diff.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return markdown.render(`${fence}diff\n${diff || '(no line changes)'}\n${fence}`);
}

const fixable = (file: PutBackFile): 'restore' | 'remove' | null => {
  if (file.before === 'saved' && !file.same) return 'restore';
  if (file.before === 'absent' && file.now === 'present') return 'remove';
  return null;
};

function status(file: PutBackFile): string {
  const also = [
    file.earlierToo ? 'An earlier reply to the same message changed it too, so this undoes that as well.' : '',
    file.laterToo ? 'A later reply changed it too, so this undoes that as well.' : '',
  ].filter(Boolean).join(' ');
  if (file.before === 'missing') return 'Claude Code kept no copy of this file from before the reply.';
  if (file.before === 'absent') return file.now === 'gone' ? 'This reply created it, and it’s already gone.' : `This reply created it. ${also}`.trim();
  if (file.same) return 'Already as it was before this reply.';
  return `${file.now === 'gone' ? 'Deleted since this reply.' : 'Changed since this reply.'} ${also}`.trim();
}

function confirmText(files: PutBackFile[]): string {
  const restore = files.filter((f) => fixable(f) === 'restore').length;
  const remove = files.length - restore;
  const what = [restore ? `put ${plural(restore, 'file')} back as they were before this reply` : '', remove ? `remove ${plural(remove, 'file')} this reply created` : ''].filter(Boolean).join(' and ');
  return [`Petal will ${what}.`, '', 'It first copies each file as it is now into a saved-copies folder, so nothing is lost.'].join('\n');
}

// The "Put files back" view over the reply: each file the reply changed, before vs now, with Restore per file and Restore all.
async function openPutBack(tabId: string, source: ReviewSource, match: ReplyMatch, rowNote: HTMLElement, row: HTMLElement): Promise<void> {
  const dialog = el('dialog', 'rf-reader rf-put-back-view');
  dialog.setAttribute('aria-label', 'Put files back');
  const head = el('div', 'rf-reader-head');
  const all = el('span', 'rf-actions');
  const close = button('Close', () => dialog.close());
  head.append(el('span', 'rf-reader-name rf-title', 'Put files back'), all, close);
  const body = el('div', 'rf-reader-body');
  const list = el('ul', 'rf-list');
  const note = el('p', 'rf-note');
  note.setAttribute('role', 'status');
  const foot = el('div', 'rf-foot');
  const useRewind = button('Use Claude Code’s rewind instead', () => { dialog.close(); void rewind(tabId, source, match, rowNote, row); });
  useRewind.classList.add('rf-link');
  foot.append(useRewind);
  body.append(el('p', 'rf-note', 'Each file as it was before this reply, from Claude Code’s checkpoints. Petal keeps a copy of the file as it is now before it writes.'), list, note, foot);
  dialog.append(head, body);
  dialog.addEventListener('close', () => dialog.remove());
  (document.querySelector('#reader .reader-column') ?? document.body).append(dialog);
  dialog.showModal();
  close.focus();

  const restore = async (files: PutBackFile[]): Promise<void> => {
    const blocked = notNow(tabId);
    if (blocked) { say(note, blocked); return; }
    if (!files.length || !window.confirm(confirmText(files))) return;
    const done = await window.pastel.replyFiles.putBack(source, match, files.map((f) => f.path));
    if (isIpcError(done)) { say(note, done.error); return; }
    if ('refused' in done) { say(note, done.refused); return; }
    const told = [
      done.restored.length ? `Put back ${plural(done.restored.length, 'file')}.` : '',
      done.removed.length ? `Removed ${plural(done.removed.length, 'file')}.` : '',
      done.folder ? 'Copies of how they were just now are saved.' : '',
      ...done.skipped.map((r) => `${r.path.split('/').at(-1) ?? r.path}: ${r.reason}`),
    ].filter(Boolean).join(' ');
    await paint();
    for (const at of [note, rowNote]) { // in the panel, and under the reply once the panel is closed
      say(at, told);
      at.parentElement?.querySelector(':scope > .rf-copies')?.remove();
      if (done.folder) at.after(showCopiesButton(done.folder, at));
    }
  };

  const paint = async (): Promise<void> => {
    const plan = await window.pastel.replyFiles.putBackPlan(source, match);
    if (isIpcError(plan)) { say(note, plan.error); return; }
    if ('refused' in plan) {
      list.replaceChildren();
      all.replaceChildren();
      say(note, plan.noCheckpoints ? `${plan.refused} Claude Code’s rewind can still go back to before this reply.` : plan.refused);
      return;
    }
    const open = plan.files.filter((f) => fixable(f) !== null);
    all.replaceChildren(...(open.length > 1 ? [button('Restore all', () => void restore(open))] : []));
    list.replaceChildren(...plan.files.map((file) => {
      const item = el('li', 'rf-put-file');
      const top = el('div', 'rf-file');
      const name = el('span', 'rf-name', label(file));
      name.title = file.path;
      const actions = el('span', 'rf-actions');
      const fix = fixable(file);
      if (fix) actions.append(button(fix === 'restore' ? 'Restore' : 'Remove (keeps a copy)', () => void restore([file])));
      top.append(name, actions);
      item.append(top, el('p', 'rf-note', status(file)));
      if (file.diff !== null && !file.same) {
        const details = el('details', 'rf-diff');
        details.open = plan.files.length === 1;
        details.append(el('summary', '', 'Before this reply (-) and now (+)'), diffBlock(file.diff));
        item.append(details);
      } else if (file.before === 'saved' && !file.same) item.append(el('p', 'rf-note', 'No preview for this kind of file.'));
      return item;
    }));
  };
  await paint();
}

function build(source: ReviewSource, files: ReplyFile[], match: TurnMatch): HTMLElement {
  const row = el('section', 'rf-row');
  row.setAttribute('aria-label', 'Files this reply made or changed');
  const note = el('p', 'rf-note');
  note.setAttribute('role', 'status');
  const list = el('ul', 'rf-list');
  list.append(...files.map((f) => fileItem(source, f, note)));
  row.append(el('p', 'rf-head', 'Files this reply made or changed'), list);
  const replyMatch: ReplyMatch | null = 'replyId' in match ? (match.replyId ? { replyId: match.replyId } : null) : match;
  if (!isAgentSource(source) && 'tabId' in source && replyMatch) {
    const tabId = source.tabId;
    const slot = el('div', 'rf-put-back');
    slot.append(button('Put files back…', () => void openPutBack(tabId, source, replyMatch, note, row)));
    row.append(slot);
  }
  row.append(note);
  return row;
}

// Adds, keeps or removes the row under one reply, after its last block.
export function paint(host: HTMLElement, parts: HTMLElement[], source: ReviewSource, summary: SessionSummary | undefined, match: TurnMatch): void {
  const files = uniqueFiles((summary?.turns ?? []).filter((t) => matches(t, match)).flatMap((t) => t.files ?? []));
  const had = rows.get(host);
  if (!files.length) {
    had?.element.remove();
    rows.delete(host);
    return;
  }
  const key = JSON.stringify([source, files]);
  const row = had?.key === key ? had : { key, element: build(source, files, match) };
  if (had && had !== row) had.element.remove();
  rows.set(host, row);
  const last = parts.at(-1);
  if (last?.parentElement === host) { if (last.nextSibling !== row.element) last.after(row.element); }
  else if (row.element.parentElement !== host) host.append(row.element);
}

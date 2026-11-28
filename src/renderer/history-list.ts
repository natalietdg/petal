// History's session list: all sessions or only starred ones, newest first or A–Z by title, filtered by the search box
// and by repo and branch. The box matches titles, notes and conclusions here, and her prompts and Claude's replies
// through main (history-search.ts).
import { el, isIpcError } from './dom';
import { sessionNameEl } from './session-name';
import { timeOf } from './format';
import { branchFilter, dayLabel, list, openNote, repoFilter, search, state, titleOf, type Session } from './history-state';
import { branchChoices, emptyListText, keptFilter, keptSelection, matchesWhere, noteGist, repoChoices } from './history-where';
import { tally } from './sessions-panel';
import { doResume, hoverPreview, renderPreview } from './history-preview';
import * as favorites from './favorites';
import { listedFor } from '../shared/favorites';
import { historyRows } from '../shared/subsessions';
import { conclusionGist } from '../shared/conclusion';
import * as tabs from './tabs';
import { lastAskOf, moveOfNeed, newestNext } from '../shared/your-move';
import type { Need } from '../shared/needs-you';

const STATUSES = new Set(['done', 'in progress', 'blocked']);
const SEARCH_DELAY_MS = 200; // ask main once she pauses typing

// The words around a conversation match, the query marked.
function matchSnippet(snippet: string, query: string): HTMLElement {
  const line = el('span', 'history-snippet history-match');
  const lower = snippet.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(query); at >= 0 && query; at = lower.indexOf(query, from)) {
    line.append(snippet.slice(from, at), el('mark', null, snippet.slice(at, at + query.length)));
    from = at + query.length;
  }
  line.append(snippet.slice(from));
  return line;
}

// Its conclusion, else where it stopped when Petal closed it.
function gistOf(session: Session): HTMLElement[] {
  if (session.conclusion) return [el('span', 'history-snippet', conclusionGist(session.conclusion))];
  const stopped = session.resumeNote ? noteGist(session.resumeNote.stopped) : '';
  if (!stopped) return [];
  const line = el('span', 'history-snippet history-stopped-gist');
  line.append(el('span', 'history-stopped-label', 'Where it stopped'), ` ${stopped}`);
  return [line];
}

// Each select lists what the sessions hold; a choice no longer listed stays shown so she can clear it.
function fillSelect(select: HTMLSelectElement, anyLabel: string, values: string[], chosen: string): void {
  const shown = chosen && !values.includes(chosen) ? [chosen, ...values] : values;
  const key = JSON.stringify(shown);
  if (select.dataset.options !== key) { // an open dropdown keeps its options while she types in search
    const any = el('option', null, anyLabel);
    any.value = '';
    select.replaceChildren(any, ...shown.map((value) => el('option', null, value)));
    select.dataset.options = key;
  }
  select.value = chosen;
}

function paintFilters(): void {
  state.where = keptFilter(state.sessions, state.where);
  fillSelect(repoFilter, 'All repos', repoChoices(state.sessions), state.where.repo);
  const branches = branchChoices(state.sessions, state.where.repo);
  fillSelect(branchFilter, 'All branches', branches, state.where.branch);
  branchFilter.disabled = !branches.length;
}

repoFilter.addEventListener('change', () => { state.where = { repo: repoFilter.value, branch: state.where.branch }; renderList(); });
branchFilter.addEventListener('change', () => { state.where = { ...state.where, branch: branchFilter.value }; renderList(); });

function row(session: Session, match: { snippet: string; query: string } | null = null): HTMLElement {
  const item = el('button', `history-row${session.sessionId === state.selectedId ? ' selected' : ''}`);
  item.type = 'button';
  item.dataset.sessionId = session.sessionId;
  const title = el('span', 'history-title');
  title.append(sessionNameEl('span', 'history-title-text', titleOf(session)));
  const status = session.organizer?.status;
  if (status && STATUSES.has(status)) title.append(el('span', `history-status history-status-${status.replace(/\s+/g, '-')}`, status));
  if (session.live) title.append(el('span', 'history-live', 'live'));
  if (session.hasFlow) title.append(el('span', 'history-flow', 'flow'));
  if (session.notes) title.append(el('span', 'history-flow history-has-notes', 'notes'));
  if (session.conclusion) title.append(el('span', 'history-concluded', 'Concluded'));
  const count = `${session.messages}${session.messagesExact ? '' : '+'} messages`;
  const meta = el('span', 'history-meta');
  if (session.organizer?.project) meta.append(el('span', 'history-project', session.organizer.project));
  if (session.repo) meta.append(el('span', 'history-repo', session.repo));
  if (session.branch) meta.append(el('span', 'history-branch', session.branch));
  meta.append(document.createTextNode([`${dayLabel(session.lastAt)} ${timeOf(session.lastAt)}`, count].join(' · ')));
  const where = el('span', 'history-path', session.shortCwd); // secondary: one line, cut with an ellipsis
  where.title = session.cwd ?? '';
  item.append(title, ...gistOf(session), ...(match ? [matchSnippet(match.snippet, match.query)] : []), meta, ...(session.shortCwd ? [where] : []));
  // Click opens the session; hovering or focusing shows its preview.
  item.addEventListener('click', () => doResume(session.sessionId, openNote, false));
  item.addEventListener('mouseenter', () => hoverPreview(session.sessionId));
  item.addEventListener('focus', () => hoverPreview(session.sessionId));
  // The star sits beside the row button, never inside it, so a click on it only stars.
  const wrap = el('div', 'history-item');
  wrap.append(item, favorites.star(session.sessionId, 'history-row-star'));
  return wrap;
}

const byTitle = (a: Session, b: Session): number => titleOf(a).localeCompare(titleOf(b), undefined, { sensitivity: 'base' });

function folderOffNote(): HTMLElement {
  const note = el('div', 'history-empty history-folder-off');
  const allow = el('button', 'flow-button history-allow', 'Allow');
  allow.type = 'button';
  allow.addEventListener('click', () => window.dispatchEvent(new Event('petal:allow-folder')));
  note.append(el('p', null, 'Petal isn’t reading your Claude folder, so History is empty.'), allow);
  return note;
}

// Offered here, not on first run, since it spends her Claude plan; hidden until the config says it's off.
function organizerOffer(): HTMLElement {
  const offer = el('div', 'history-empty history-organizer-offer');
  offer.hidden = true;
  const turnOn = el('button', 'flow-button history-organizer-on', 'Turn it on');
  turnOn.type = 'button';
  turnOn.addEventListener('click', async () => {
    turnOn.disabled = true;
    const saved = await window.pastel.config.save({ organizer: { enabled: true } });
    offer.replaceChildren(el('p', null, isIpcError(saved) ? `Couldn’t turn it on: ${saved.error}` : 'On. Change it in Customize › Organizer.'));
  });
  offer.append(el('p', null, 'Want Claude to name and tidy your sessions as they come in? It uses your Claude plan.'), turnOn);
  void window.pastel.config.get().then((state) => { offer.hidden = isIpcError(state) || state.config.organizer.enabled; });
  return offer;
}

// Conversation matches for one query and session list; a new query or a reloaded list asks main again.
let found = { query: '', snippets: new Map<string, string>() };
let asked = { query: '', sessions: state.sessions };
let searchTimer: ReturnType<typeof setTimeout> | undefined;

function searchConversations(query: string): void {
  if (query === asked.query && state.sessions === asked.sessions) return;
  asked = { query, sessions: state.sessions };
  clearTimeout(searchTimer);
  if (!query) return;
  searchTimer = setTimeout(async () => {
    const result = await window.pastel.history.search(query);
    if (query !== asked.query) return; // she typed on
    found = { query, snippets: new Map(isIpcError(result) ? [] : result.matches.map((m) => [m.sessionId, m.snippet])) };
    renderList();
  }, SEARCH_DELAY_MS);
}

// The preview speaks for a listed row: once the repo or branch filter changes, a session it hides hands over to the first one shown.
// Only then, so picking a session that another list leaves out (a Library link, the Favorites tab) keeps its preview.
let followedWhere = JSON.stringify(state.where); // the filter the selection last followed
function followSelection(shown: readonly Session[]): void {
  const where = JSON.stringify(state.where);
  if (where === followedWhere) return;
  followedWhere = where;
  const kept = keptSelection(state.selectedId, shown.map((s) => s.sessionId));
  if (kept === state.selectedId) return;
  state.selectedId = kept;
  state.previewMode = 'replies';
  void renderPreview();
}

// ---- Running now: this window's live sessions at the top, each with her ask and her move, so History never reads
// "nothing finished" while work is under way. Picking one previews it when History lists it, else opens its tab.
let needOf: (sessionId: string) => Need | undefined = () => undefined; // app.ts: the Waiting lane's row
export const setNeedOf = (read: typeof needOf): void => { needOf = read; };

function runningRow(tab: tabs.Tab, listed: boolean): HTMLElement {
  const update = tab.update;
  const sessionId = update?.sessionId ?? '';
  const item = el('button', `history-row history-running-row${sessionId === state.selectedId ? ' selected' : ''}`);
  item.type = 'button';
  item.dataset.sessionId = sessionId;
  item.dataset.tabId = tab.id;
  const title = el('span', 'history-title');
  title.append(sessionNameEl('span', 'history-title-text', update?.label ?? ''), el('span', 'history-live', update?.busy ? 'working' : 'live'));
  const ask = lastAskOf(update);
  const move = moveOfNeed(needOf(sessionId), newestNext(update?.replies ?? []));
  const line = (label: string, text: string): HTMLElement => {
    const span = el('span', 'history-snippet history-running-line');
    span.append(el('span', 'history-stopped-label', label), ` ${text}`);
    span.title = text;
    return span;
  };
  item.append(title, ...(ask ? [line('You asked', ask)] : []), ...(move ? [line('Your move', move.text)] : []));
  item.addEventListener('click', () => (listed ? hoverPreview(sessionId) : tabs.activate(tab.id)));
  if (listed) item.addEventListener('focus', () => hoverPreview(sessionId));
  const wrap = el('div', 'history-item');
  wrap.append(item);
  return wrap;
}

function runningSection(): HTMLElement[] {
  const live = tabs.ids().map((id) => tabs.get(id)).filter((tab): tab is tabs.Tab => Boolean(tab?.update?.sessionId && tab.update.state === 'live'));
  if (!live.length) return [];
  const listedIds = new Set(state.sessions.map((s) => s.sessionId));
  const head = el('h3', 'history-running-title', 'Running now');
  return [head, ...live.map((tab) => runningRow(tab, listedIds.has(tab.update?.sessionId ?? ''))), el('h3', 'history-running-title history-past-title', 'This week')];
}

export function renderList(): void {
  const query = search.value.trim().toLowerCase();
  searchConversations(query);
  const haystack = (s: Session) => `${titleOf(s)} ${s.title} ${s.firstPrompt} ${s.organizer?.project ?? ''} ${s.repo ?? ''} ${s.branch ?? ''} ${s.notes ?? ''} ${s.conclusion ? conclusionGist(s.conclusion) : ''}`.toLowerCase();
  const snippets = found.query === query ? found.snippets : new Map<string, string>();
  paintFilters();
  const listed = listedFor(state.sessions, favorites.ids(), state.listKind).filter((s) => matchesWhere(s, state.where));
  const nodes = historyRows(listed, state.showHeadless);
  const nested = new Set(nodes.filter((n) => n.nested).map((n) => n.session.sessionId));
  const order = nodes.map((n) => n.session);
  const byWords = new Set(order.filter((s) => !query || haystack(s).includes(query)));
  const shown = order.filter((s) => byWords.has(s) || snippets.has(s.sessionId));
  // Sessions arrive newest first.
  if (state.sort === 'title') shown.sort(byTitle);
  const matchFor = (s: Session) => (byWords.has(s) ? null : { snippet: snippets.get(s.sessionId) ?? '', query });
  followSelection(shown);
  const running = !query && state.listKind !== 'favorites' && state.folderAllowed ? runningSection() : [];
  list.replaceChildren(...running, ...shown.map((s) => {
    const item = row(s, matchFor(s));
    if (nested.has(s.sessionId) && state.sort === 'recent') item.classList.add('history-row-nested');
    if (s.headless) item.append(el('span', 'agent-headless', 'headless'));
    return item;
  }));
  if (!state.folderAllowed) {
    list.append(folderOffNote());
    return;
  }
  if (shown.length) return;
  const favs = state.listKind === 'favorites';
  const searching = query && found.query !== query;
  const filtered = Boolean(state.where.repo || state.where.branch);
  const empty = emptyListText({ searching: Boolean(searching), query: Boolean(query), filtered, favorites: favs, liveOpen: tally().total > 0 });
  list.append(el('p', 'history-empty', empty));
  if (!query && !favs && !filtered) list.append(organizerOffer());
}

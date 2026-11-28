// History's repo and branch filters and the row's "where" words. Pure, so tests run without a DOM.

export interface Where { repo: string | null; branch: string | null }
export interface WhereFilter { repo: string; branch: string } // '' means any

const sortedUnique = (values: (string | null)[]): string[] =>
  [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

export const repoChoices = (sessions: readonly Where[]): string[] => sortedUnique(sessions.map((s) => s.repo));

// Branches among the sessions of the chosen repo, or of every repo.
export const branchChoices = (sessions: readonly Where[], repo: string): string[] =>
  sortedUnique(sessions.filter((s) => !repo || s.repo === repo).map((s) => s.branch));

export const matchesWhere = (session: Where, { repo, branch }: WhereFilter): boolean =>
  (!repo || session.repo === repo) && (!branch || session.branch === branch);

// A branch picked for one repo that the next repo lacks would hide every row: it falls back to any.
export function keptFilter(sessions: readonly Where[], filter: WhereFilter): WhereFilter {
  const branch = filter.branch && branchChoices(sessions, filter.repo).includes(filter.branch) ? filter.branch : '';
  return { repo: filter.repo, branch };
}

// The selection while it is still listed, else the first listed row, else none.
export const keptSelection = (selectedId: string | null, shownIds: readonly string[]): string | null =>
  selectedId && shownIds.includes(selectedId) ? selectedId : shownIds[0] ?? null;

// "petal · main"; the branch alone when the folder has no name, '' when neither is known.
export const whereLabel = ({ repo, branch }: Where): string => [repo, branch].filter(Boolean).join(' · ');

const GIST_CHARS = 140;
const trim = (text: string): string => (text.length > GIST_CHARS ? `${text.slice(0, GIST_CHARS - 1).trimEnd()}…` : text);

// One line from a resume note's "Where it stopped": its Next, else the reply's headline, else her last prompt.
export function noteGist(stopped: string): string {
  const lines = stopped.split('\n').map((line) => line.replace(/^-\s*/, '').trim()).filter(Boolean);
  const next = lines.find((line) => /^next:/i.test(line));
  if (next) return trim(next);
  const headline = lines.find((line) => /^last reply:\s*\S/i.test(line));
  if (headline) return trim(headline.replace(/^last reply:\s*/i, ''));
  const prompt = lines.findIndex((line) => /^last prompt:$/i.test(line));
  const body = prompt >= 0 ? lines[prompt + 1] : lines.find((line) => !line.endsWith(':'));
  return body ? trim(body) : '';
}

// History's empty line. A live session with no transcript yet is not in History, so with one open it says "finished".
export function emptyListText({ searching, query, filtered, favorites, liveOpen }: { searching: boolean; query: boolean; filtered: boolean; favorites: boolean; liveOpen: boolean }): string {
  if (searching) return 'Searching conversations…';
  if (query || filtered) return 'No sessions match.';
  if (favorites) return 'Star a session to keep it here.';
  return liveOpen ? 'Finished sessions show here. The ones running now are above.' : 'No sessions this past week.';
}

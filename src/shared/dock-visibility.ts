// Which optional dock buttons show. A button whose view is open always stays, so she is never stranded in it.
export const MIN_SESSIONS = 2; // @mentions need a second session to be useful

export interface DockFacts {
  sessions: number; // tabs open in this window
  libraryOn: boolean;
  hasSuite: boolean | null; // null: not known yet
  hasResearch: boolean; // the research folder holds at least one persona
  readerFirst: boolean; // Customize › Look › Reader-first
}

export type OptionalButton = 'board-button' | 'testing-button' | 'library-button' | 'research-button';
export const OPTIONAL_BUTTONS: readonly OptionalButton[] = ['board-button', 'testing-button', 'library-button', 'research-button'];
// Reader-first hides these until switched back; Factory has no dock button (it lives in Customize, behind Advanced).
export const READER_FIRST_HIDES: readonly OptionalButton[] = ['testing-button', 'library-button', 'research-button'];

// Library once it is turned on or has notes; Testing only once a repo has a suite, never while unknown; Research once a persona exists; Board always.
export function buttonShown(id: OptionalButton, facts: DockFacts, pressed: boolean): boolean {
  if (pressed) return true;
  if (facts.readerFirst && READER_FIRST_HIDES.includes(id)) return false;
  if (id === 'library-button') return facts.libraryOn;
  if (id === 'testing-button') return facts.hasSuite === true;
  if (id === 'research-button') return facts.hasResearch;
  return true;
}

// Library counts as on when it builds itself, or already holds notes.
export const libraryOn = (data: { autoBuild: boolean; entries: readonly unknown[] }): boolean => data.autoBuild || data.entries.length > 0;

// Mentions need someone to mention: at least two sessions in this window.
export const mentionsOn = (sessions: number): boolean => sessions >= MIN_SESSIONS;

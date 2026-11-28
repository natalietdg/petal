// The one naming rule for a Claude session, used by every place that shows one (panel, tabs, History, reader, agents).
import { stripPasted } from './pasted-content';

// Where a name can come from, in History's priority order.
export interface SessionNameSources {
  pinned?: string | null; // the name pinned once from context (main/session-names.ts); nothing replaces it
  organizerTitle?: string | null; // Petal's organizer, once it has labelled the session
  title?: string | null; // Claude Code's own ai-title, else its first prompt (as history.ts reads it)
  firstPrompt?: string | null; // her first prompt, while Claude Code has no title yet
  cwd?: string | null; // the session's folder, for the last fallback
}

export const SESSION_LABEL_MAX = 60; // every surface cuts here; the tooltip carries the full title
export const NEW_SESSION = 'new session';
export const NO_SESSION_LABEL = 'Shell'; // a tab with no Claude in it is not a session

const flat = (text: string | null | undefined): string => stripPasted(text ?? '').replace(/\s+/g, ' ').trim();

// "~/widget-service" or "/home/x/widget-service" -> "widget-service".
export const folderName = (cwd: string | null | undefined): string => (cwd ?? '').replace(/\/+$/, '').split('/').pop() ?? '';

// Full title: pinned name, organizer, Claude Code's title, first prompt, then "<folder> · new session".
export function sessionTitle({ pinned, organizerTitle, title, firstPrompt, cwd }: SessionNameSources): string {
  const named = flat(pinned) || flat(organizerTitle) || flat(title) || flat(firstPrompt);
  if (named) return named;
  const folder = folderName(cwd);
  return folder ? `${folder} · ${NEW_SESSION}` : 'New session';
}

// The title a session earns from its own content; her first prompt is only a placeholder until one lands.
export const contextTitle = (...candidates: (string | null | undefined)[]): string => candidates.map(flat).find(Boolean) ?? '';

// What a surface shows: cut at one length everywhere, so a name reads the same in the panel, a tab and History.
export function sessionLabelText(fullTitle: string): string {
  const title = fullTitle.trim();
  return title.length > SESSION_LABEL_MAX ? `${title.slice(0, SESSION_LABEL_MAX - 1).trimEnd()}…` : title;
}

// A narrow tab: the title's first words, then the repo ("plan the migration · schema-work"); the full title stays in the hover.
export function shortTabLabel(repo: string | null | undefined, fullTitle: string, words = 3): { words: string; repo: string } {
  return { words: fullTitle.trim().split(/\s+/).filter(Boolean).slice(0, words).join(' '), repo: repo?.trim() ?? '' };
}

// Openers that say nothing about the work: "can you", "please", "should we", "ok so".
const FILLER = /^(?:(?:ok(?:ay)?|so|hey|hi|now|then|also|and|pls|please|can|could|would|will|should|shall|you|we|i|let'?s|lets|want|need|to|just|quickly|maybe)\b[\s,]*)+/i;
export const ASK_LABEL_WORDS = 4;

// A narrow tab's words: the first meaningful words of her last ask ("should Petal ship to /Applications" → "Petal ship to /Applications"),
// else the title's. The repo and the full title go in the hover.
export function askTabLabel(lastAsk: string, fullTitle: string, words = ASK_LABEL_WORDS): string {
  const flat = flatWords(lastAsk);
  const meaningful = flat.replace(FILLER, '').trim() || flat;
  const source = meaningful || flatWords(fullTitle);
  return source.split(' ').filter(Boolean).slice(0, words).join(' ');
}

function flatWords(text: string): string {
  return stripPasted(text).replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim();
}

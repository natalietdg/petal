// Answering Claude's prompts from anywhere in Petal (the dock, the Waiting lane, History, the ReturnStrip) also logs
// the answer as one of "Your calls" for that tab's session.
import * as tabs from './tabs';
import { isIpcError } from './dom';
import { optionWords, permissionTool, type Decision } from '../shared/decisions';
import type { PermissionPrompt } from '../shared/prompt-answer';
import type { TabId } from '../shared/types';

export const CHANGED_EVENT = 'petal:decisions-changed'; // detail: the session id

function record(tabId: TabId, decision: Omit<Decision, 'at'>): void {
  const sessionId = tabs.get(tabId)?.update?.sessionId;
  if (!sessionId) return;
  void window.pastel.decisions.add(sessionId, { ...decision, at: Date.now() }).then((result) => {
    if (!isIpcError(result)) window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: sessionId }));
  });
}

// One click on a permission prompt's option: the keys go to the tab, the choice to her log.
export function answerPermission(tabId: TabId, prompt: Pick<PermissionPrompt, 'title' | 'details'>, option: { number: number; label: string }): void {
  window.pastel.answerPrompt(tabId, { kind: 'permission', option: option.number });
  record(tabId, { kind: 'permission', tool: permissionTool(prompt.title, prompt.details), choice: optionWords(option.label) });
}

// A question she answered through Petal's card; the keys were already sent by the card.
export function recordAnswer(tabId: TabId, question: string, answer: string): void {
  if (answer.trim()) record(tabId, { kind: 'question', tool: question, choice: answer });
}

export async function list(sessionId: string): Promise<Decision[]> {
  const result = await window.pastel.decisions.list(sessionId);
  return isIpcError(result) ? [] : result;
}

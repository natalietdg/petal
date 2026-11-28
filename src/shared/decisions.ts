// "Your calls": each answer she gave Claude through Petal (permissions, questions), per session, newest first.

export const DECISIONS_CAP = 50;
export const DECISION_TOOL_CHARS = 60;
export const DECISION_CHOICE_CHARS = 80;

export type DecisionKind = 'permission' | 'question';
export interface Decision {
  at: number; // ms
  kind: DecisionKind;
  tool: string; // short: "npm test", "Bash command"
  choice: string; // the option's words: "Yes", "No, and tell Claude what to do differently"
}

const cut = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

// A stored decision, checked field by field; anything malformed is dropped.
export function toDecision(raw: unknown): Decision | null {
  if (!raw || typeof raw !== 'object') return null;
  const { at, kind, tool, choice } = raw as Record<string, unknown>;
  if (typeof at !== 'number' || !Number.isFinite(at) || (kind !== 'permission' && kind !== 'question')) return null;
  if (typeof tool !== 'string' || typeof choice !== 'string' || !choice.trim()) return null;
  return { at, kind, tool: cut(tool, DECISION_TOOL_CHARS), choice: cut(choice, DECISION_CHOICE_CHARS) };
}

// Newest first, the last `cap` kept.
export const addDecision = (list: readonly Decision[], decision: Decision, cap = DECISIONS_CAP): Decision[] =>
  [decision, ...list].sort((a, b) => b.at - a.at).slice(0, cap);

// "No" in any of Claude Code's wordings ("No", "No, and tell Claude…") is a decline; anything else approves.
const declines = (choice: string): boolean => /^no\b/i.test(choice.trim());

// "You approved `npm test` · 4m ago"; a question's answer reads as what she picked.
export function decisionText(d: Decision, ago: string): { verb: string; tool: string; choice: string; ago: string } {
  if (d.kind === 'question') return { verb: 'You answered', tool: d.tool, choice: d.choice, ago };
  return { verb: declines(d.choice) ? 'You declined' : 'You approved', tool: d.tool, choice: d.choice, ago };
}

// A detail line that reads as a command or a path ("ls -la /tmp", "src/a.ts"), not a sentence ("List files in /tmp").
const COMMANDISH = /^(?:[a-z0-9_][\w.-]*|[/~.][^\s]*)(?:\s|$)/;

// The short "tool" for a permission prompt: its command or path when it shows one, else its first detail, else its title.
export function permissionTool(title: string, details: readonly string[]): string {
  const lines = details.map((line) => line.trim()).filter(Boolean);
  return cut(lines.find((line) => COMMANDISH.test(line)) ?? lines[0] ?? title, DECISION_TOOL_CHARS);
}

// "1. Yes" as "Yes".
export const optionWords = (label: string): string => label.replace(/^\s*\d+\.\s*/, '').trim();

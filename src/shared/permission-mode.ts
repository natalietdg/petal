// Add Session's "Ask me before" choice, mapped onto Claude Code's real --permission-mode values (code.claude.com/docs/en/permission-modes).
// Only modes whose behaviour the words describe honestly; no mode asks before deleting only, so that choice is not offered.

export type AskBefore = 'usual' | 'acceptEdits' | 'plan';

export const ASK_BEFORE: readonly { value: AskBefore; label: string; hint: string }[] = [
  { value: 'usual', label: 'your usual setting', hint: 'As Claude Code is set up. Out of the box it asks before every edit and command.' },
  { value: 'acceptEdits', label: 'commands, not file edits', hint: 'Edits, moves and deletes inside this folder go ahead without asking. Other commands still ask.' },
  { value: 'plan', label: 'any change, plan first', hint: 'Claude reads and writes a plan, and changes nothing until you approve it.' },
];

export const isAskBefore = (value: unknown): value is AskBefore => ASK_BEFORE.some((choice) => choice.value === value);

// The flag typed after `claude`; the usual setting adds none, so her own defaultMode still applies.
export const permissionArgs = (choice: AskBefore): string => (choice === 'usual' ? '' : ` --permission-mode ${choice}`);

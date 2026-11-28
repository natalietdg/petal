// Her place in each tab's reader: where she was scrolled and the newest reply she saw, kept when she leaves the tab.

export interface Place {
  scrollTop: number;
  seenReplyId: string | null; // the newest reply on screen when she left
  leftAt: number; // ms
}

export class Places {
  private readonly byTab = new Map<string, Place>();

  leave(tabId: string, place: Place): void { this.byTab.set(tabId, place); }
  get(tabId: string): Place | null { return this.byTab.get(tabId) ?? null; }
  forget(tabId: string): void { this.byTab.delete(tabId); }
}

// Replies newest first: the oldest one she hasn't seen, where the "you were here" rule goes above. null when nothing is new
// or her reply is no longer on screen (then there is no honest place for the rule).
export function firstUnseen(newestFirst: readonly (string | undefined)[], seenId: string | null): string | null {
  if (!seenId) return null;
  const at = newestFirst.indexOf(seenId);
  return at > 0 ? newestFirst[at - 1] ?? null : null;
}

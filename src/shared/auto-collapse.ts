// When the idle terminal folds to its tab row, and which folded tabs carry a "Claude asked" badge.
import type { Need } from './needs-you';

// Only on the reply page (no overlay over it), only once there is a reply to read, only while Claude waits for nothing.
export const foldsTerminal = ({ replyShown, idle, overlayOpen }: { replyShown: boolean; idle: boolean; overlayOpen: boolean }): boolean =>
  replyShown && idle && !overlayOpen;

// Tabs whose terminal holds a question or an approval: the asks a folded terminal would otherwise hide.
export const terminalAskTabs = (needs: readonly Need[]): Set<string> =>
  new Set(needs.flatMap((need) => ((need.kind === 'permission' || need.kind === 'question') && need.here && need.tabId ? [need.tabId] : [])));

// Tabs that need her, folded or not: an ask on screen, or a reply that ends asking her ("Claude asked").
// The tab she is on is left out: its own dock card or ReturnStrip already says so, and one accent per screen is enough.
export function needsYouTabs(needs: readonly Need[], activeTabId: string | null): Set<string> {
  const kinds = new Set(['permission', 'question', 'asked']);
  return new Set(needs.flatMap((need) => (kinds.has(need.kind) && need.here && need.tabId && need.tabId !== activeTabId ? [need.tabId] : [])));
}

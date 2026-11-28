// Whether a reply opens by recapping the work instead of giving the answer. Conservative: a miss stays quiet.

// "I looked at…", "I've updated…"; not "I recommend…" or "I found the cause…", which are answers.
const I_DID = /^I(?:'ve|’ve| have)? (?!recommend|suggest|think|believe|would|found|can't|can’t|cannot|don't|don’t|do not)[a-z]/;
const OPENERS = [
  /^Let(?:'s|’s| me)\b/i,
  /^First(?:,| of all)/i,
  /^Here(?:'s|’s| is) what I (?:did|changed|tried|looked at|checked)\b/i,
  /^To recap\b/i,
  /^(?:Okay|OK|Alright|All right|Sure)[,.!] /,
];

export function opensWithRecap(opening: string): boolean {
  const text = opening.trim();
  return I_DID.test(text) || OPENERS.some((pattern) => pattern.test(text));
}

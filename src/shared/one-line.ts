// Cutting text to one short line: the same rule for resume notes, the away card, tabs and the ReturnStrip.

// The first `max` characters, cut at a space when one is near, with an ellipsis.
export function trimStart(text: string, max: number): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.8 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// Whitespace and line breaks folded to single spaces, then cut like trimStart.
export const oneLine = (text: string, max: number): string => trimStart(text.replace(/\s+/g, ' '), max);

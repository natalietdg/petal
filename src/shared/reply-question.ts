// A finished reply's closing question to her, so prose like "Do you want the old endpoint kept?" is never missed.
// Conservative on purpose: only the last paragraph's last sentence, plain prose, addressed to her, not rhetorical.

const MAX_QUESTION_CHARS = 300;
// Lists, tables, headings, quotes and code are structure, not a question put to her.
const NOT_PROSE = /^(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|\s{4})/;
// Spoken to her: "you", or Claude offering to act ("Should I…", "Want me to…", "Shall we…").
const ADDRESSED = /\byou(?:r|rs|'d|'re|'ll)?\b|^(?:(?:should|shall|may|can|could)\s+(?:i|we)|want\s+me|(?:ok|okay)\s+(?:if|to)\s+i)\b/i;
// Asked for effect, not for an answer.
const RHETORICAL = /\b(?:ever\s+wondered|what\s+if|guess\s+what|you\s+know\s+what|isn't\s+it|right\s*\?$)/i;
const TRAILING_MARKS = /[\s*_`"')\]]+$/;

// The last paragraph outside code fences.
function lastParagraph(markdown: string): string {
  const withoutFences = markdown.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '\u0000');
  const blocks = withoutFences.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  return blocks.at(-1) ?? '';
}

// The trailing question as markdown, or null when the reply does not end on one put to her.
export function trailingQuestion(markdown: string): string | null {
  const paragraph = lastParagraph(markdown);
  if (!paragraph || paragraph.includes('\u0000') || NOT_PROSE.test(paragraph)) return null;
  const flat = paragraph.replace(/\s+/g, ' ');
  if (!flat.replace(TRAILING_MARKS, '').endsWith('?')) return null;
  const sentence = (flat.split(/(?<=[.!?])\s+(?=[A-Z*_"'`])/).at(-1) ?? '').trim();
  const plain = sentence.replace(/\*\*|__|`/g, '').trim();
  const clause = plain.split(/:\s+/).at(-1) ?? plain; // "One thing to check: do you want…?" asks the part after the colon
  if (plain.length > MAX_QUESTION_CHARS || RHETORICAL.test(plain)) return null;
  return ADDRESSED.test(plain) || ADDRESSED.test(clause) ? sentence : null;
}

// A reply's markdown as Slack mrkdwn, pasted as plain text: headings and **bold** to *bold*, tables to lines, links to <url|text>.
import { Lexer, type Token, type Tokens } from 'marked';

const unmark = (text: string): string => text.replace(/==(?=\S)(.*?\S)==/g, '$1'); // Slack has no ==highlight==

// Inline markdown to mrkdwn; nested bold inside a heading or label is flattened by the caller.
function inline(tokens: readonly Token[] = []): string {
  return tokens.map((token) => {
    switch (token.type) {
      case 'strong': return `*${inline((token as Tokens.Strong).tokens)}*`;
      case 'em': return `_${inline((token as Tokens.Em).tokens)}_`;
      case 'del': return `~${inline((token as Tokens.Del).tokens)}~`;
      case 'codespan': return `\`${(token as Tokens.Codespan).text}\``;
      case 'br': return '\n';
      case 'link': {
        const { href, tokens: label } = token as Tokens.Link;
        const text = inline(label);
        return text && text !== href ? `<${href}|${text}>` : `<${href}>`;
      }
      case 'image': {
        const { href, text } = token as Tokens.Image;
        return text ? `<${href}|${text}>` : `<${href}>`;
      }
      case 'text': {
        const nested = (token as Tokens.Text).tokens;
        return nested?.length ? inline(nested) : unmark((token as Tokens.Text).text);
      }
      case 'escape': return (token as Tokens.Escape).text;
      default: return token.raw;
    }
  }).join('');
}

const bold = (text: string): string => {
  const plain = text.replace(/\*/g, '').trim();
  return plain ? `*${plain}*` : '';
};

const cellText = (cell: Tokens.TableCell): string => inline(cell.tokens).replace(/\s*\n\s*/g, ' ').trim();

// Two columns read as "Label: value"; wider rows become one bullet each, every cell named by its header.
function table(token: Tokens.Table): string {
  const headers = token.header.map(cellText);
  const lines = token.rows.map((row) => {
    const [first = '', ...rest] = row.map(cellText);
    if (headers.length === 2) return `${bold(first) || first}: ${rest[0] ?? ''}`;
    const named = rest.map((value, i) => `${headers[i + 1] ?? ''}: ${value}`).filter((pair) => !pair.endsWith(': '));
    return `• ${[bold(first) || first, ...named].join(' · ')}`;
  });
  return lines.join('\n');
}

function list(token: Tokens.List, depth: number): string {
  const indent = '    '.repeat(depth);
  const start = typeof token.start === 'number' ? token.start : 1;
  return token.items.map((item, i) => {
    const marker = token.ordered ? `${start + i}.` : '•';
    const box = item.task ? (item.checked ? '☑ ' : '☐ ') : '';
    const [first, ...more] = blocks(item.tokens, depth + 1);
    return [`${indent}${marker} ${box}${first ?? ''}`, ...more].join('\n');
  }).join('\n');
}

// Each block as one chunk of lines; a nested list keeps its own indent.
function blocks(tokens: readonly Token[], depth = 0): string[] {
  return tokens.flatMap((token): string[] => {
    switch (token.type) {
      case 'space': case 'hr': case 'def': case 'checkbox': return []; // a task's box is drawn by list()
      case 'heading': return [bold(inline((token as Tokens.Heading).tokens))];
      case 'paragraph': return [inline((token as Tokens.Paragraph).tokens)];
      case 'text': {
        const text = token as Tokens.Text;
        return [text.tokens?.length ? inline(text.tokens) : text.text];
      }
      case 'code': return [`\`\`\`\n${(token as Tokens.Code).text}\n\`\`\``];
      case 'blockquote': return [blocks((token as Tokens.Blockquote).tokens, depth).join('\n').split('\n').map((line) => `> ${line}`).join('\n')];
      case 'list': return [list(token as Tokens.List, depth)];
      case 'table': return [table(token as Tokens.Table)];
      default: return [token.raw.trim()];
    }
  });
}

export function toSlack(markdown: string): string {
  // A fresh lexer without the reader's own extensions, so status lines read as plain paragraphs.
  const tokens = Lexer.lex(markdown, { gfm: true });
  return blocks(tokens).filter((chunk) => chunk.trim()).join('\n\n');
}

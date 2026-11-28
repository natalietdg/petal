// Copy for Slack: a reply's markdown as Slack mrkdwn plain text.
import { describe, expect, it } from 'vitest';
import { toSlack } from '../src/shared/slack-mrkdwn';

describe('toSlack', () => {
  it('turns headings and bold into *bold*, italics into _italic_', () => {
    expect(toSlack('# Big **news**\n\nSome **bold** and *soft* and ~~gone~~ text.')).toBe('*Big news*\n\nSome *bold* and _soft_ and ~gone~ text.');
  });

  it('writes links as <url|text>, a bare URL as <url>', () => {
    expect(toSlack('See [the docs](https://example.com/docs) or https://example.com.')).toBe('See <https://example.com/docs|the docs> or <https://example.com>.');
  });

  it('keeps code blocks and inline code', () => {
    expect(toSlack('Run `npm test`:\n\n```ts\nconst a = 1;\n```')).toBe('Run `npm test`:\n\n```\nconst a = 1;\n```');
  });

  it('reads a two-column table as Label: value lines', () => {
    expect(toSlack('| Plan | Price |\n| --- | --- |\n| Free | $0 |\n| **Pro** | $12 |')).toBe('*Free*: $0\n*Pro*: $12');
  });

  it('reads a wider table as one bullet per row, each cell named', () => {
    const table = '| Tool | Speed | Cost |\n| --- | --- | --- |\n| Acme | fast | $5 |\n| Beta | slow |  |';
    expect(toSlack(table)).toBe('• *Acme* · Speed: fast · Cost: $5\n• *Beta* · Speed: slow');
  });

  it('bullets lists, numbers ordered ones, indents nesting and ticks tasks', () => {
    expect(toSlack('- one\n- two\n  - inner\n\n3. three\n4. four\n\n- [x] done\n- [ ] todo')).toBe('• one\n• two\n    • inner\n\n3. three\n4. four\n\n• ☑ done\n• ☐ todo');
  });

  it('quotes blockquotes, drops rules and ==highlight== marks, keeps status lines as bold labels', () => {
    expect(toSlack('> **Sources**\n> one\n\n---\n\nThe ==key== part.\n\n**Next:** paste it.')).toBe('> *Sources*\n> one\n\nThe key part.\n\n*Next:* paste it.');
  });
});

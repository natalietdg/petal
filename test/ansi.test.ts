// Terminal escape codes never reach a prompt bubble or a tool output preview.
import { describe, expect, it } from 'vitest';
import { stripAnsi } from '../src/shared/ansi';

describe('stripAnsi', () => {
  it('drops colour and cursor sequences', () => {
    expect(stripAnsi('echo strip-\x1b[31mok\x1b[0m')).toBe('echo strip-ok');
    expect(stripAnsi('\x1b[1;32mPASS\x1b[39;22m 12 tests\x1b[2K\x1b[1G')).toBe('PASS 12 tests');
  });
  it('drops OSC titles and links, two-byte escapes and stray controls', () => {
    expect(stripAnsi('\x1b]0;title\x07done')).toBe('done');
    expect(stripAnsi('\x1b]8;;https://x.dev\x1b\\link\x1b]8;;\x1b\\')).toBe('link');
    expect(stripAnsi('a\x1bMb\x07c\x08')).toBe('abc');
  });
  it('keeps newlines, tabs and literal brackets', () => {
    expect(stripAnsi('line one\n\tline two\r\n')).toBe('line one\n\tline two\r\n');
    expect(stripAnsi('echo strip-[31mok')).toBe('echo strip-[31mok'); // ESC already gone: the text she sent, kept as sent
  });
});

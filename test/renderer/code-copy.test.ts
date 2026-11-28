// @vitest-environment jsdom
// Copy on fenced code blocks: copies the exact source, skips mermaid, stays out of the block's text, and is added once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCodeCopyButtons } from '../../src/renderer/code-copy';
import { render } from '../../src/renderer/markdown';

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => vi.useRealTimers());

const buttons = (root: ParentNode) => [...root.querySelectorAll<HTMLButtonElement>('pre > button.code-copy')];
const click = async (button: HTMLButtonElement) => {
  button.click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
};

describe('code block copy', () => {
  it('adds one keyboard-reachable button per fenced block, labelled for screen readers', () => {
    const root = render('```sh\nnpm run typecheck\n```\n\n```\nplain block\n```');
    const found = buttons(root);
    expect(found).toHaveLength(2);
    for (const button of found) {
      expect(button.type).toBe('button');
      expect(button.tabIndex).toBe(0);
      expect(button.getAttribute('aria-label')).toBe('Copy code');
      expect(button.dataset.label).toBe('Copy');
    }
  });

  it('copies the code exactly, with no trailing newline added', async () => {
    const source = 'export PATH=~/bin:$PATH\n  echo "a <b> & c"';
    const [button] = buttons(render(`\`\`\`bash\n${source}\n\`\`\``));
    await click(button as HTMLButtonElement);
    expect(writeText).toHaveBeenCalledWith(source);
  });

  it('copies a diff block as written, signs and blank context lines included', async () => {
    const source = '@@ -1,3 +1,3 @@\n-const a = 1;\n+const a = 2;\n \n unchanged();';
    const root = render(`\`\`\`diff\n${source}\n\`\`\``);
    expect(root.querySelector('code.code-diff')).not.toBeNull(); // highlighting still ran
    await click(buttons(root)[0] as HTMLButtonElement);
    expect(writeText).toHaveBeenCalledWith(source);
  });

  it('leaves mermaid blocks alone for diagrams.ts', () => {
    const root = render('```mermaid\nmindmap\n  root\n```');
    expect(buttons(root)).toHaveLength(0);
    expect(root.querySelector('pre > code.language-mermaid')).not.toBeNull();
  });

  it('keeps the block text and code DOM unchanged', () => {
    const root = render('```ts\nconst x = 1;\n```');
    const pre = root.querySelector('pre') as HTMLPreElement;
    expect(pre.textContent).toBe('const x = 1;\n');
    expect(pre.firstElementChild?.matches('code.language-ts.code-syntax')).toBe(true);
    expect(root.querySelector('pre code.language-ts')).not.toBeNull();
  });

  it('is idempotent when run twice', () => {
    const root = render('```\none\n```');
    addCodeCopyButtons(root);
    addCodeCopyButtons(root);
    expect(buttons(root)).toHaveLength(1);
  });

  it('shows Copied for about 1.5s, then reverts', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const [button] = buttons(render('```\nls\n```')) as [HTMLButtonElement];
    button.click();
    await vi.advanceTimersByTimeAsync(0); // settles the clipboard promise without moving the clock
    expect(button.dataset.label).toBe('Copied');
    expect(button.getAttribute('aria-label')).toBe('Copied');
    vi.advanceTimersByTime(1499);
    expect(button.dataset.label).toBe('Copied');
    vi.advanceTimersByTime(1);
    expect(button.dataset.label).toBe('Copy');
    expect(button.getAttribute('aria-label')).toBe('Copy code');
  });

  it('says so when the clipboard refuses', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const [button] = buttons(render('```\nls\n```')) as [HTMLButtonElement];
    await click(button);
    await vi.waitFor(() => expect(button.dataset.label).toBe('Copy failed'));
  });
});

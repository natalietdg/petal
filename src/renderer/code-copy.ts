// A Copy button on each fenced code block in rendered markdown, so one command or snippet copies on its own.
const COPIED_MS = 1500;
const BUTTON = 'code-copy';

// The label is CSS-drawn from data-label, so ⌘F and whole-reply Copy never see a stray "Copy" in the block.
function setLabel(button: HTMLButtonElement, label: string, ariaLabel: string): void {
  button.dataset.label = label;
  button.setAttribute('aria-label', ariaLabel);
}

function copyButton(source: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = BUTTON;
  setLabel(button, 'Copy', 'Copy code');
  let revert: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const copied = await navigator.clipboard.writeText(source).then(() => true, () => false);
    setLabel(button, copied ? 'Copied' : 'Copy failed', copied ? 'Copied' : 'Copy failed');
    clearTimeout(revert);
    revert = setTimeout(() => setLabel(button, 'Copy', 'Copy code'), COPIED_MS);
  });
  return button;
}

// Run on sanitised output and before syntax colouring, which rewrites a diff's text; mermaid blocks become diagrams instead.
export function addCodeCopyButtons(root: ParentNode): void {
  for (const code of root.querySelectorAll<HTMLElement>('pre > code')) {
    const pre = code.parentElement;
    if (!pre || code.classList.contains('language-mermaid') || pre.querySelector(`:scope > .${BUTTON}`)) continue;
    const source = (code.textContent ?? '').replace(/\n$/, ''); // marked ends every block with one newline
    pre.append(copyButton(source));
  }
}

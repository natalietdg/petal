// @vitest-environment jsdom
// The reply page: labelled lines split into their own callouts, the recap marker, and Just the answer's fold.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { render } from '../../src/renderer/markdown';
import { setAnswerOnly } from '../../src/renderer/fold';

const LABELLED = [
  '**The Petal build is ready in dist.**',
  '',
  '**Done:** renamed the app to Petal',
  '**Watch out:** the old window keeps running',
  '**Decide:** swap it in now, or after your session ends?',
  '',
  '```',
  'log line',
  '```',
].join('\n');

const topLevel = (root: HTMLElement) => [...root.children].map((node) => node.className || node.nodeName.toLowerCase());

describe('labelled lines', () => {
  it('each **Label:** line written without a blank line becomes its own callout', () => {
    const root = render(LABELLED, { fold: 'r1' });
    const callouts = [...root.querySelectorAll('p.callout')];
    expect(callouts.map((p) => [...p.classList].find((c) => c.startsWith('callout-')))).toEqual(['callout-done', 'callout-watch', 'callout-decide']);
    expect(callouts.map((p) => p.querySelector('.pill')?.textContent)).toEqual(['Done', 'Watch out', 'Decide']);
    expect(callouts.map((p) => p.textContent)).toEqual(['Done renamed the app to Petal', 'Watch out the old window keeps running', 'Decide swap it in now, or after your session ends?']);
  });

  it('a bold phrase mid-line, or a label not at a line start, stays in its paragraph', () => {
    const root = render('This has **Decide:** inline and\na **bold** word on line two.');
    expect(root.querySelectorAll('p')).toHaveLength(1);
    expect(root.querySelector('.callout')).toBeNull();
  });
});

describe('Just the answer', () => {
  beforeAll(() => setAnswerOnly(true));
  afterAll(() => setAnswerOnly(false));

  it('keeps the story head and status lines as the answer and adds one fold button at the end', () => {
    const root = render(`${LABELLED}\n\nMore detail here.\n\n**Next:** ship it.`, { fold: 'r2' });
    expect(root.classList.contains('answer-fold')).toBe(true);
    const parts = [...root.querySelectorAll(':scope > .answer-part')].map((n) => n.className);
    expect(parts).toEqual(['story-head answer-part', 'status-block answer-part', 'answer-more-bar answer-part']);
    expect(root.lastElementChild?.querySelector('button')?.textContent).toBe('Show the full reply');
    expect(root.querySelector(':scope > pre')?.classList.contains('answer-part')).toBe(false);
  });

  it('opens in full on click and remembers it for the same reply', () => {
    const first = render(`${LABELLED}\n\nMore.`, { fold: 'r3' });
    const button = first.querySelector<HTMLButtonElement>('.answer-more');
    button?.click();
    expect(first.classList.contains('answer-open')).toBe(true);
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    const again = render(`${LABELLED}\n\nMore.`, { fold: 'r3' });
    expect(again.classList.contains('answer-open')).toBe(true);
  });

  it('off by default: a reply renders as it always has', () => {
    setAnswerOnly(false);
    const root = render('I looked at it.\n\nMore.', { fold: 'r7' });
    setAnswerOnly(true);
    expect(root.querySelector('.answer-more, .answer-missing')).toBeNull();
    expect(root.classList.contains('answer-fold')).toBe(false);
  });

  it('a short reply with nothing to fold gets no button; prose outside replies never folds', () => {
    expect(render('**Just a headline.**', { fold: 'r4' }).querySelector('.answer-more')).toBeNull();
    expect(topLevel(render(LABELLED))).not.toContain('answer-more-bar answer-part');
  });

  it('marks a reply that opens with a recap, and leaves a lead alone', () => {
    const recap = render('I looked at the diff and ran the tests.\n\nThe answer is yes.', { fold: 'r5' });
    expect(recap.firstElementChild?.className).toBe('answer-missing answer-part');
    expect(recap.firstElementChild?.textContent).toBe('No clear answer up top');
    expect(render(LABELLED, { fold: 'r6' }).querySelector('.answer-missing')).toBeNull();
  });
});

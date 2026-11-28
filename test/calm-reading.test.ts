// Easy reading's overrides beat Book's paragraph rules, and the Network list answers every automatic call.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NETWORK_CALLS } from '../src/shared/network-calls';

const renderer = path.join(__dirname, '..', 'src', 'renderer');
const read = (name: string): string => fs.readFileSync(path.join(renderer, name), 'utf8');

describe('easy reading', () => {
  const easy = read('easy-reading.css');
  const book = read('book.css');

  it('loads after Book, so equal-weight rules would still land', () => {
    const styles = read('styles.ts');
    expect(styles.indexOf("'./easy-reading.css'")).toBeGreaterThan(styles.indexOf("'./book.css'"));
  });

  it('undoes exactly what Book sets: justify, auto hyphens, first-line indent, no gap', () => {
    expect(book).toMatch(/\[data-reading="book"\] \.prose p \{[^}]*text-align: justify; hyphens: auto;/);
    expect(book).toMatch(/\[data-reading="book"\] \.prose p \+ p \{ text-indent: 3em; \}/);
    expect(easy).toMatch(/:root\[data-easy-reading="on"\] \.prose p \{ text-align: left; hyphens: manual; text-indent: 0; \}/);
    expect(easy).toMatch(/:root\[data-easy-reading="on"\] \.prose p \+ p \{ margin-top: [\d.]+em; text-indent: 0; \}/);
  });
});

describe('network calls', () => {
  it('lists the update check as automatic, with its switch', () => {
    const update = NETWORK_CALLS.find((call) => call.name === 'Update check');
    expect(update?.start).toBe('automatic');
    expect(update?.control).toMatch(/switch below/);
  });

  it('says for every automatic call where to stop it', () => {
    for (const call of NETWORK_CALLS.filter((c) => c.start !== 'on demand')) expect(call.control, call.name).toMatch(/Customize|switch|jobs you queue/);
  });
});

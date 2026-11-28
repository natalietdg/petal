// The terminal find bar's count label and its snapshot state.
import { describe, expect, it } from 'vitest';
import { HIGHLIGHT_LIMIT, resultLabel, state } from '../src/renderer/terminal-find';

describe('terminal find label', () => {
  it('stays blank until there is a query', () => {
    expect(resultLabel('', { index: 2, count: 5 })).toBe('');
  });

  it('says no matches when nothing is found', () => {
    expect(resultLabel('zebra', { index: -1, count: 0 })).toBe('No matches');
  });

  it('counts from one', () => {
    expect(resultLabel('error', { index: 0, count: 12 })).toBe('1 of 12');
    expect(resultLabel('error', { index: 11, count: 12 })).toBe('12 of 12');
  });

  it('shows the total alone when no match is selected', () => {
    expect(resultLabel('error', { index: -1, count: 4 })).toBe('4 matches');
  });

  it('marks a count at the highlight limit as a floor', () => {
    expect(resultLabel('a', { index: 4, count: HIGHLIGHT_LIMIT })).toBe(`5 of ${HIGHLIGHT_LIMIT}+`);
    expect(resultLabel('a', { index: -1, count: 3 }, 3)).toBe('3+ matches');
  });
});

describe('terminal find state', () => {
  it('starts closed and empty, without a DOM', () => {
    expect(state()).toEqual({ open: false, query: '', results: { index: -1, count: 0 } });
  });
});

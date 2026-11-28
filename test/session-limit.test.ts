import { describe, expect, it } from 'vitest';
import { LIMIT_SETTING_HINT, limitReached, limitText, overLimit, pillLimitText } from '../src/shared/session-limit';

const view = (total: number, maxOpen: number) => ({ counts: { total }, maxOpen });

describe('limitReached', () => {
  it('lets a session start below the limit', () => {
    expect(limitReached(view(0, 2))).toBeNull();
    expect(limitReached(view(1, 2))).toBeNull();
  });

  it('blocks at the limit with the panel note', () => {
    expect(limitReached(view(2, 2))).toBe('2 open, Petal’s cap is 2 at once');
  });

  it('blocks over the limit too', () => {
    expect(limitReached(view(5, 2))).toBe('5 open, Petal’s cap is 2 at once');
  });

  it('never blocks when the count could not be read', () => {
    expect(limitReached({ error: 'sessions:snapshot failed' })).toBeNull();
  });
});

describe('overLimit', () => {
  it('is only past the limit, not at it', () => {
    expect(overLimit(view(2, 2))).toBe(false);
    expect(overLimit(view(3, 2))).toBe(true);
  });
});

describe('limit wording', () => {
  it('names Petal’s own cap and where to change it, never a plan limit', () => {
    expect(limitText(3, 2)).not.toMatch(/your limit/);
    expect(pillLimitText(2)).toBe('cap 2');
    expect(LIMIT_SETTING_HINT).toContain('Customize › Organizer');
  });
});

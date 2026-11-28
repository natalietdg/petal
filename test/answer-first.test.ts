// The "No clear answer up top" heuristic: recap openers flag, answers and outcomes stay quiet.
import { describe, expect, it } from 'vitest';
import { opensWithRecap } from '../src/shared/answer-first';

describe('opensWithRecap', () => {
  it.each([
    'I looked at the diff and ran the tests.',
    "I've updated three files.",
    'I have gone through the logs.',
    'Let me walk through what changed.',
    "Let's start with the config.",
    'First, I read the reader code.',
    "Here's what I did: renamed the app.",
    'Here is what I changed in the menu.',
    'To recap the session so far.',
    'Okay, so the build passed.',
  ])('flags a recap: %s', (text) => expect(opensWithRecap(text)).toBe(true));

  it.each([
    'Ship it now: the build is ready in dist.',
    'I recommend shipping after your session ends.',
    'I found the cause: the token expired.',
    "I don't think this needs a migration.",
    'Inside the reader, labels now split.',
    'Yes. The fix is live.',
    'Firstly the answer is no.',
    'Letters in the headline stay serif.',
    '',
  ])('leaves an answer alone: %s', (text) => expect(opensWithRecap(text)).toBe(false));
});

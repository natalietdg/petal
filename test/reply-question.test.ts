// A finished reply's trailing question to her: asked ones are caught, rhetorical and structural ones are not.
import { describe, expect, it } from 'vitest';
import { trailingQuestion } from '../src/shared/reply-question';

const SUMMARY = 'Moved the handler into `routes/v2.ts` and kept the tests green.\n\n- 4 files changed\n- no new env vars';

describe('trailingQuestion catches a question put to her', () => {
  it.each([
    [`${SUMMARY}\n\nOne thing to check before I continue: do you want the old endpoint kept for a release?`, 'One thing to check before I continue: do you want the old endpoint kept for a release?'],
    [`${SUMMARY}\n\nWant me to open the PR now?`, 'Want me to open the PR now?'],
    [`${SUMMARY}\n\nThe rest can wait. Should I also update the README?`, 'Should I also update the README?'],
    ['Both work.\n\nWhich do you prefer, the flag or the env var?', 'Which do you prefer, the flag or the env var?'],
    ['Done.\n\n**Your call:** keep the flag on in staging, or remove it?', '**Your call:** keep the flag on in staging, or remove it?'],
    ['Ready.\n\nShall we ship it\nafter lunch?', 'Shall we ship it after lunch?'],
  ])('%#', (reply, question) => {
    expect(trailingQuestion(reply)).toBe(question);
  });
});

describe('trailingQuestion ignores what is not a question to her', () => {
  it.each([
    ['ends on a statement', `${SUMMARY}\n\nNext I will run the backfill dry run.`],
    ['a question answered in the same paragraph', 'So what is the root cause? A stale token in the cache.'],
    ['a rhetorical question with no "you"', `${SUMMARY}\n\nWhat does this mean for the rollout?`],
    ['"ever wondered"', 'Have you ever wondered why the build is slow?'],
    ['"what if"', 'What if you never had to restart the server?'],
    ['a heading', `${SUMMARY}\n\n## Do you need this?`],
    ['a list item', `${SUMMARY}\n\n- Do you want the old endpoint?`],
    ['a blockquote', `${SUMMARY}\n\n> Did you mean the staging one?`],
    ['code ending in "?"', `${SUMMARY}\n\n\`\`\`ts\nconst x = ok ? you : me;\n\`\`\``],
    ['a table', '| Do you | want? |\n|---|---|'],
    ['an empty reply', ''],
    ['an overlong paragraph', `Do you ${'really '.repeat(80)}want this?`],
  ])('%s', (_name, reply) => {
    expect(trailingQuestion(reply)).toBeNull();
  });
});

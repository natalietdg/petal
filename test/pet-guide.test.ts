import { describe, expect, it } from 'vitest';
import {
  BUBBLE_STEPS, CALM_CHOICE, CARD_STEPS, GUIDE_PETS, calmFromChoice, isCalm, INSTALL_COMMAND, blindToClaude, bubbleCopy, bubbleStep, cardCopy, cardCounter, importSaid, isGuideStage,
  HELLO_EXAMPLE, TYPE_CLAUDE_LABELS, libraryConfirm, nextCard, personality, previousCard, resumeAt, showsImport, showsStyle, stageToSave, styleCost, typeClaudeHelp, type GuideFacts, type PetWords,
} from '../src/shared/pet-guide';
import { CATS } from '../src/renderer/cat-art';

const FRESH: GuideFacts = { folderChoice: 'unasked', addedSession: false, claudeRunning: false, sessionStarted: false, replied: false, pastSessions: 0 };
const ALLOWED: GuideFacts = { ...FRESH, folderChoice: 'allowed' };
const MIKI: PetWords = { name: 'Miki', they: 'he', their: 'his' };
const MIKA: PetWords = { name: 'Mika', they: 'she', their: 'her' };

describe('the cards', () => {
  it('lead with the reader: welcome, the folder question while unanswered, the reply style, then pet and scene', () => {
    expect(nextCard('welcome', 'unasked')).toBe('consent');
    expect(nextCard('consent', 'allowed')).toBe('style');
    expect(nextCard('style', 'allowed')).toBe('pet');
    expect(nextCard('pet', 'allowed')).toBe('scene');
    expect(nextCard('scene', 'allowed')).toBe('bubbles');
    expect(nextCard('consent', 'allowed', 0, true)).toBe('pet');
    expect(nextCard('consent', 'declined')).toBe('pet');
  });

  it('skip the folder question when it was answered before', () => {
    expect(nextCard('welcome', 'allowed')).toBe('style');
    expect(nextCard('welcome', 'allowed', 0, true)).toBe('pet');
    expect(nextCard('welcome', 'declined')).toBe('pet');
  });

  it('go back only to a card that asks nothing already answered', () => {
    expect(previousCard('scene')).toBe('pet');
    expect(previousCard('pet', 'allowed')).toBe('style');
    expect(previousCard('pet', 'allowed', true)).toBeNull(); // a Petal style is on: the style card no longer shows
    expect(previousCard('pet', 'declined')).toBeNull(); // never back to the folder question
    expect(previousCard('welcome')).toBeNull();
  });
});

describe('the import card', () => {
  it('follows the scene card only when the folder was allowed and past sessions were found', () => {
    expect(nextCard('scene', 'allowed', 5, true)).toBe('import');
    expect(nextCard('scene', 'allowed', 0, true)).toBe('bubbles');
    expect(nextCard('scene', 'declined', 5)).toBe('bubbles');
    expect(nextCard('import', 'allowed', 5)).toBe('bubbles');
    expect(showsImport('unasked', 5)).toBe(false);
  });

  it('has no Back: the folder question is answered', () => {
    expect(previousCard('import')).toBeNull();
    expect(previousCard('consent')).toBeNull();
  });

  it('keeps Step N of M steady: the style card counts from the start, the import card once it will show', () => {
    expect(cardCounter('welcome', 'unasked', 0)).toEqual({ number: 1, total: 5 });
    expect(cardCounter('consent', 'unasked', 0)).toEqual({ number: 2, total: 5 });
    expect(cardCounter('style', 'allowed', 0)).toEqual({ number: 3, total: 5 }); // no jump from 4 to 5 after Allow
    expect(cardCounter('import', 'allowed', 5, true)).toEqual({ number: 5, total: 5 });
    expect(cardCounter('pet', 'allowed', 5, true)).toEqual({ number: 3, total: 5 }); // a restart that knows it will show
    expect(cardCounter('scene', 'declined', 5)).toEqual({ number: 4, total: 4 });
  });

  it('resumes there only while it still applies', () => {
    expect(resumeAt('import', { ...ALLOWED, pastSessions: 4 })).toBe('import');
    expect(resumeAt('import', ALLOWED)).toBe('add-session');
    expect(resumeAt('consent', { ...ALLOWED, pastSessions: 4, petalStyleOn: true })).toBe('pet');
  });

  it('says what it found, in the pet’s words, with the Library cost before anything starts', () => {
    expect(importSaid({ sessions: 5, projects: 2 })).toBe('You’ve used Claude Code before! I found 5 past sessions in 2 projects.');
    expect(importSaid({ sessions: 1, projects: 1 })).toBe('You’ve used Claude Code before! I found 1 past session in 1 project.');
    expect(cardCopy('import', MIKI).title).toBe('Import your past sessions');
    expect(libraryConfirm({ days: 30, sessions: 5, calls: 7, estimate: { read: 31_234, write: 4200, calls: 7 } }))
      .toBe('Reads 5 sessions from the last 30 days: about 7 Claude calls, on your plan. About 31,000 tokens to read, 4,200 to write.');
    expect(libraryConfirm({ days: 30, sessions: 0, calls: 0, estimate: { read: 0, write: 0, calls: 0 } })).toBe('Nothing new to read from the last 30 days.');
  });
});

describe('the reply-style card', () => {
  it('follows the folder card only with the folder allowed and no Petal style on yet, before pet and scene', () => {
    expect(showsStyle('allowed')).toBe(true);
    expect(showsStyle('allowed', true)).toBe(false);
    expect(showsStyle('declined')).toBe(false);
    expect(nextCard('consent', 'allowed', 5)).toBe('style');
    expect(nextCard('style', 'allowed', 5)).toBe('pet');
    expect(previousCard('style')).toBeNull();
  });

  it('counts itself in Step N of M once it will show', () => {
    expect(cardCounter('style', 'allowed', 0)).toEqual({ number: 3, total: 5 });
    expect(cardCounter('import', 'allowed', 5)).toEqual({ number: 6, total: 6 });
    expect(cardCounter('scene', 'declined', 5)).toEqual({ number: 4, total: 4 });
  });

  it('resumes past itself once a Petal style is on', () => {
    expect(resumeAt('style', ALLOWED)).toBe('style');
    expect(resumeAt('style', { ...ALLOWED, petalStyleOn: true })).toBe('pet');
    expect(resumeAt('consent', { ...ALLOWED, pastSessions: 4 })).toBe('style');
  });

  it('says the cost per turn plainly, with no em dash', () => {
    expect(cardCopy('style', MIKI).title).toBe('How should Claude write?');
    expect(styleCost(1900)).toBe('This style adds about 1,900 tokens of instructions to every turn, and replies run a little longer. Change or turn it off in Customize › Claude setup.');
    expect(styleCost(1900)).not.toContain('—');
  });
});

describe('which bubble shows on which app state', () => {
  it('Add Session first, on a fresh window with one plain tab', () => {
    expect(bubbleStep(ALLOWED)).toBe('add-session');
  });

  it('type claude once a new tab is open and nothing runs in it', () => {
    expect(bubbleStep({ ...ALLOWED, addedSession: true })).toBe('type-claude');
  });

  it('waits through Claude Code’s first-run screens: claude running with no session yet', () => {
    expect(bubbleStep({ ...ALLOWED, addedSession: true, claudeRunning: true })).toBe('claude-setup');
    expect(bubbleStep({ ...ALLOWED, claudeRunning: true })).toBe('claude-setup'); // claude started some other way
  });

  it('asks for a first message once a session is live, and celebrates the first reply', () => {
    expect(bubbleStep({ ...ALLOWED, claudeRunning: true, sessionStarted: true })).toBe('ask');
    expect(bubbleStep({ ...ALLOWED, claudeRunning: true, sessionStarted: true, replied: true })).toBe('celebrate');
  });
});

describe('resume and skip', () => {
  it('a new install starts at the welcome card', () => {
    expect(resumeAt('welcome', FRESH)).toBe('welcome');
  });

  it('a relaunch mid-cards comes back to the same card', () => {
    expect(resumeAt('pet', FRESH)).toBe('pet');
    expect(resumeAt('scene', FRESH)).toBe('scene');
    expect(resumeAt('consent', FRESH)).toBe('consent');
  });

  it('a folder question answered elsewhere moves on to the next card', () => {
    expect(resumeAt('consent', { ...ALLOWED, petalStyleOn: true })).toBe('pet');
    expect(resumeAt('consent', ALLOWED)).toBe('style'); // the reply-style card first, when no Petal style is on
  });

  it('a relaunch mid-bubbles follows what Petal sees now, not what was saved', () => {
    expect(resumeAt('claude-setup', ALLOWED)).toBe('add-session'); // a fresh window: no tab added, nothing running
    expect(resumeAt('add-session', { ...ALLOWED, claudeRunning: true, sessionStarted: true })).toBe('ask');
  });

  it('skipped, finished and older installs never show it on launch', () => {
    for (const stage of ['skipped', 'done', 'existing'] as const) expect(resumeAt(stage, FRESH)).toBeNull();
  });

  it('the celebration saves as done; every other step saves as itself', () => {
    expect(stageToSave('celebrate')).toBe('done');
    for (const step of [...CARD_STEPS, ...BUBBLE_STEPS.filter((s) => s !== 'celebrate')]) expect(stageToSave(step)).toBe(step);
  });

  it('only known stages load from config', () => {
    expect(isGuideStage('scene')).toBe(true);
    expect(isGuideStage('existing')).toBe(true);
    expect(isGuideStage('get-started')).toBe(false);
    expect(isGuideStage(3)).toBe(false);
  });
});

describe('claude missing from the tab’s PATH', () => {
  it('swaps the claude chip for the install line', () => {
    expect(typeClaudeHelp(true)).toBe('type');
    expect(typeClaudeHelp(false)).toBe('install');
    expect(bubbleCopy('type-claude', MIKI, { claudeFound: true, folder: 'allowed' }).say).toBe('Pick a folder to work in');
    const missing = bubbleCopy('type-claude', MIKI, { claudeFound: false, folder: 'allowed' });
    expect(missing.say).toBe('Claude Code isn’t installed yet');
    expect(missing.note).toMatch(/Check again/);
    expect(INSTALL_COMMAND).toBe('curl -fsSL https://claude.ai/install.sh | bash');
  });

  it('says claude is starting when Add Session typed it, with a fallback to type it', () => {
    const started = bubbleCopy('type-claude', MIKI, { claudeFound: true, folder: 'allowed', startedItself: true });
    expect(started.say).toBe('Claude is starting in the new tab');
    expect(started.note).toBe('Give it a second. If nothing starts, type claude and press Enter.');
    expect(bubbleCopy('type-claude', MIKI, { claudeFound: false, folder: 'allowed', startedItself: true }).say).toBe('Claude Code isn’t installed yet');
  });
});

describe('the folder button before the command (non-devs-01)', () => {
  it('asks for a folder first, and gives the command only when she chooses to type it', () => {
    const pick = bubbleCopy('type-claude', MIKA, { claudeFound: true, folder: 'allowed' });
    expect(pick.say).toBe('Pick a folder to work in');
    expect(`${pick.say} ${pick.note}`).not.toMatch(/terminal|type claude/i);
    const typing = bubbleCopy('type-claude', MIKA, { claudeFound: true, folder: 'allowed', typingSelf: true });
    expect(typing.say).toBe('Now type claude and press Enter');
    expect(typing.note).toMatch(/terminal below/);
    expect(TYPE_CLAUDE_LABELS).toEqual({ pick: 'Pick a folder…', typeSelf: 'or type claude yourself' });
  });

  it('keeps the install line ahead of either, since neither works without Claude Code', () => {
    expect(bubbleCopy('type-claude', MIKA, { claudeFound: false, folder: 'allowed', typingSelf: true }).say).toBe('Claude Code isn’t installed yet');
  });
});

describe('the welcome example', () => {
  it('reads as a research answer anyone could ask for, not a developer bug', () => {
    const all = [...HELLO_EXAMPLE.raw, HELLO_EXAMPLE.head, HELLO_EXAMPLE.dek, HELLO_EXAMPLE.next].join(' ');
    expect(all).not.toMatch(/redis|pool|connection|login|bug|deploy|api/i);
    expect(HELLO_EXAMPLE.raw[0]).toBe(`**${HELLO_EXAMPLE.head}.**`); // the same reply, raw then as a page
  });
});

describe('copy', () => {
  it('says the brief’s lines', () => {
    const ctx = { claudeFound: true, folder: 'allowed' as const };
    expect(cardCopy('welcome', MIKI).title).toBe('The terminal stays. The reply becomes a page.');
    expect(cardCopy('welcome', MIKI).line).not.toMatch(/terminal|\bpet\b/i); // the reader leads; the pet comes after
    expect(cardCopy('consent', MIKI).line).toBe('I read Claude’s replies from your Claude folder on this Mac. Nothing leaves it.');
    expect(bubbleCopy('add-session', MIKI, ctx).say).toBe('Click Add Session');
    expect(bubbleCopy('claude-setup', MIKI, ctx).say).toBe('Pick a style and sign in, I’ll wait');
    expect(bubbleCopy('ask', MIKI, ctx).say).toBe('Ask Claude anything, like ‘what’s in this folder?’');
    expect(bubbleCopy('celebrate', MIKI, ctx).say).toBe('That’s it! Replies show up here.');
  });

  it('uses each pet’s pronoun when it talks about the pet', () => {
    expect(personality('miki', MIKI)).toBe('Miki brings his red ball.');
    expect(personality('mika', MIKA)).toBe('Mika keeps her fish close and naps between replies.');
    expect(cardCopy('pet', MIKI).line).toBe('Miki will show you around. He sits in the corner while you work.');
    expect(cardCopy('scene', MIKA).line).toMatch(/^Where should Mika hang out\? She tries/);
    expect(bubbleCopy('claude-setup', MIKI, { claudeFound: true, folder: 'allowed' }).note).toBe('Miki is waiting for you.');
  });

  it('every built-in pet has a line, and the pronoun in it matches the pet', () => {
    for (const id of GUIDE_PETS) {
      const pet = CATS[id];
      const words: PetWords = pet.pronoun === 'he' ? { name: pet.name, they: 'he', their: 'his' } : { name: pet.name, they: 'she', their: 'her' };
      const line = personality(id, words);
      expect(line.startsWith(pet.name), id).toBe(true);
      expect(line, id).toMatch(pet.pronoun === 'he' ? /\bhis\b/ : /\bher\b/);
    }
    expect(personality('someone-local', MIKA)).toBe('Mika keeps you company.');
  });

  it('over the session palette, the pet talks about the folder, not the button', () => {
    const picking = bubbleCopy('add-session', MIKI, { claudeFound: true, folder: 'allowed', pickingFolder: true });
    expect(picking.say).toBe('Pick where Claude works. Home is fine.');
    expect(picking.note).not.toContain('—');
    expect(bubbleCopy('add-session', MIKI, { claudeFound: true, folder: 'allowed' }).note).toContain('pick a folder');
  });

  it('with the Claude folder off, the pet says it can’t see Claude instead of pretending to wait', () => {
    expect(blindToClaude('ask', 'declined')).toBe(true);
    expect(blindToClaude('add-session', 'declined')).toBe(false);
    expect(bubbleCopy('claude-setup', MIKI, { claudeFound: true, folder: 'declined' }).note).toBe('Miki can’t see Claude’s replies while your Claude folder is off.');
  });

  it('no em dashes anywhere in it', () => {
    const all = [
      ...CARD_STEPS.flatMap((s) => Object.values(cardCopy(s, MIKI))),
      ...BUBBLE_STEPS.flatMap((s) => [true, false].flatMap((found) => Object.values(bubbleCopy(s, MIKI, { claudeFound: found, folder: 'declined' })))),
      ...GUIDE_PETS.map((id) => personality(id, MIKI)),
    ];
    for (const line of all) expect(line ?? '').not.toContain('—');
  });
});

describe('Help menu', () => {
  it('has one Get started item, wired to the pet guide', async () => {
    const { menuTemplate } = await import('../src/main/menu');
    const calls: string[] = [];
    const options = new Proxy({ currentTheme: '', currentCat: '', currentScene: '', currentReading: '' } as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : () => calls.push(String(key))),
    });
    const help = menuTemplate(options as never).find((item) => item.role === 'help');
    const items = (help?.submenu ?? []) as { label?: string; click?: () => void }[];
    expect(items.map((item) => item.label).filter(Boolean)).toEqual(['Get started', 'Colour key', 'Keyboard Shortcuts']);
    items.find((item) => item.label === 'Get started')?.click?.();
    expect(calls).toEqual(['onOpenPetGuide']);
  });
});

describe('calm reading choice', () => {
  const OFF = { stillMotion: false, easyReading: false, readerFirst: false };
  const ON = { stillMotion: true, easyReading: true, readerFirst: true };
  const SOME = { stillMotion: true, easyReading: false, readerFirst: false };

  it('ticked turns on all three calm switches', () => {
    expect(calmFromChoice(true, OFF)).toEqual(ON);
    expect(calmFromChoice(true, SOME)).toEqual(ON);
  });

  it('unticked puts back what setup found, so an existing pick is never lost', () => {
    expect(calmFromChoice(false, OFF)).toEqual(OFF);
    expect(calmFromChoice(false, SOME)).toEqual(SOME);
  });

  it('unticked from all three on turns them all off', () => {
    expect(calmFromChoice(false, ON)).toEqual(OFF);
  });

  it('shows ticked only when all three are on', () => {
    expect(isCalm(ON)).toBe(true);
    expect(isCalm(SOME)).toBe(false);
    expect(isCalm(OFF)).toBe(false);
  });

  it('copy is sentence case with no em dashes, and says where to change it', () => {
    expect(CALM_CHOICE.label).toBe('Calm reading');
    expect(`${CALM_CHOICE.label} ${CALM_CHOICE.hint}`).not.toMatch(/—/);
    expect(CALM_CHOICE.hint).toMatch(/Customize › Look/);
  });
});

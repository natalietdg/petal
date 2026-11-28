// The setup guide for a new install: the reader first (welcome, folder, reply style), then pet and scene, then past sessions to import
// when they apply; then speech-bubble steps that follow what Petal sees until the first reply.
import type { FolderChoice } from './claude-folder';
import { rangeText, type BackfillPlan } from './library';
import { estimateText } from './library-cost';
export { INSTALL_COMMAND } from './get-started';

export const CARD_STEPS = ['welcome', 'consent', 'style', 'pet', 'scene', 'import'] as const;
export const BUBBLE_STEPS = ['add-session', 'type-claude', 'claude-setup', 'ask', 'celebrate'] as const;
export type CardStep = (typeof CARD_STEPS)[number];
export type BubbleStep = (typeof BUBBLE_STEPS)[number];
export type GuideStep = CardStep | BubbleStep;

// Saved in config onboarding.step: a step to resume at, or how it ended. 'existing' is an install from before the guide.
export const ENDED_STAGES = ['done', 'skipped', 'existing'] as const;
export type GuideStage = GuideStep | (typeof ENDED_STAGES)[number];
const STAGES: readonly string[] = [...CARD_STEPS, ...BUBBLE_STEPS, ...ENDED_STAGES];
export const isGuideStage = (value: unknown): value is GuideStage => typeof value === 'string' && STAGES.includes(value);
export const isCardStep = (step: GuideStage): step is CardStep => (CARD_STEPS as readonly string[]).includes(step);
export const isEnded = (stage: GuideStage): boolean => (ENDED_STAGES as readonly string[]).includes(stage);

// What Petal sees right now, from the tabs (get-started's facts) and the folder answer.
export interface GuideFacts {
  folderChoice: FolderChoice;
  addedSession: boolean; // a tab opened since the bubble said Add Session, or more than the first tab
  claudeRunning: boolean;
  sessionStarted: boolean; // past Claude Code's first-run screens
  replied: boolean;
  pastSessions: number; // History's count of her earlier Claude Code sessions; 0 until the folder is allowed and read
  petalStyleOn?: boolean; // a Petal reply style is already the active output style
}

// Which bubble shows: the furthest thing Petal has seen happen.
export function bubbleStep(facts: GuideFacts): BubbleStep {
  if (facts.replied) return 'celebrate';
  if (facts.sessionStarted) return 'ask';
  if (facts.claudeRunning) return 'claude-setup';
  if (facts.addedSession) return 'type-claude';
  return 'add-session';
}

// The import card shows only when the folder was allowed and History found sessions from before Petal.
export const showsImport = (folder: FolderChoice, pastSessions: number): boolean => folder === 'allowed' && pastSessions > 0;

// The reply-style card writes ~/.claude, so it needs the folder allowed; it stays away once a Petal style is on.
export const showsStyle = (folder: FolderChoice, petalStyleOn = false): boolean => folder === 'allowed' && !petalStyleOn;

function cardApplies(card: CardStep, folder: FolderChoice, pastSessions: number, petalStyleOn: boolean): boolean {
  if (card === 'consent') return folder === 'unasked';
  if (card === 'style') return showsStyle(folder, petalStyleOn);
  if (card === 'import') return showsImport(folder, pastSessions);
  return true;
}

// The card after this one; the folder card only while the question is unanswered, then the bubbles take over.
export function nextCard(step: CardStep, folder: FolderChoice, pastSessions = 0, petalStyleOn = false): CardStep | 'bubbles' {
  const after = CARD_STEPS.slice(CARD_STEPS.indexOf(step) + 1);
  return after.find((card) => cardApplies(card, folder, pastSessions, petalStyleOn)) ?? 'bubbles';
}

// Back never reopens an answered question: not the folder card, and not the style card once a Petal style is on.
export function previousCard(step: CardStep, folder: FolderChoice = 'unasked', petalStyleOn = false): CardStep | null {
  if (step === 'scene') return 'pet';
  if (step === 'pet') return showsStyle(folder, petalStyleOn) ? 'style' : null;
  return null;
}

// "Step N of M": the style card counts from the start unless it can't show (folder declined, a Petal style already on),
// so the total never grows mid-setup; the import card counts once it is known to show.
export function cardCounter(step: CardStep, folder: FolderChoice, pastSessions: number, petalStyleOn = false): { number: number; total: number } {
  const counts = (card: CardStep): boolean => {
    if (card === step) return true;
    if (card === 'style') return folder !== 'declined' && !petalStyleOn;
    if (card === 'import') return cardApplies(card, folder, pastSessions, petalStyleOn);
    return true;
  };
  const counted = CARD_STEPS.filter(counts);
  return { number: counted.indexOf(step) + 1, total: counted.length };
}

// A launch with this saved stage: the step to show, or null when the guide is over or predates this install.
export function resumeAt(stage: GuideStage, facts: GuideFacts): GuideStep | null {
  if (isEnded(stage)) return null;
  const after = (card: CardStep): GuideStep => {
    const next = nextCard(card, facts.folderChoice, facts.pastSessions, facts.petalStyleOn);
    return next === 'bubbles' ? bubbleStep(facts) : next;
  };
  if (stage === 'consent' && facts.folderChoice !== 'unasked') return after('consent');
  if (stage === 'style' && !showsStyle(facts.folderChoice, facts.petalStyleOn)) return after('style');
  if (stage === 'import' && !showsImport(facts.folderChoice, facts.pastSessions)) return bubbleStep(facts);
  return isCardStep(stage) ? stage : bubbleStep(facts);
}

// The celebration is the end: once it shows, the guide never comes back on its own.
export const stageToSave = (step: GuideStep): GuideStage => (step === 'celebrate' ? 'done' : step);

// type-claude: the chip to copy, or the install line when the tab's shell can't find claude.
export const typeClaudeHelp = (claudeFound: boolean): 'type' | 'install' => (claudeFound ? 'type' : 'install');

// Claude's own first-run screens and replies come through the Claude folder; with it off the pet can't see them.
export const blindToClaude = (step: GuideStep, folder: FolderChoice): boolean => folder !== 'allowed' && (step === 'claude-setup' || step === 'ask');

// Words for copy about a pet, as cat.ts petWords gives them.
export interface PetWords {
  name: string;
  they: string; // she / he
  their: string; // her / his
}

const capital = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1);

// One line each in the pet picker; built-in pets only, private ones get a plain line.
const PERSONALITIES: Readonly<Record<string, (p: PetWords) => string>> = {
  mika: (p) => `${p.name} keeps ${p.their} fish close and naps between replies.`,
  miki: (p) => `${p.name} brings ${p.their} red ball.`,
  kira: (p) => `${p.name} sips ${p.their} tea and reads along.`,
  hoshi: (p) => `${p.name} waves ${p.their} star wand for luck.`,
  corgi: (p) => `${p.name} guards ${p.their} bone and cheers you on.`,
};
export const GUIDE_PETS = ['mika', 'miki', 'kira', 'hoshi', 'corgi'] as const;

export const personality = (id: string, pet: PetWords): string => PERSONALITIES[id]?.(pet) ?? `${pet.name} keeps you company.`;

export const EXAMPLE_ASK = 'what’s in this folder?';

// The welcome card's picture: one reply as the terminal prints it, then as a page.
export const HELLO_EXAMPLE = {
  label: 'A Claude reply as the terminal prints it, and the same reply as a page in Petal',
  raw: ['**Three themes in the interview notes.**', '## 1. Setup takes too long', '- 7 of 12 people stalled at sign-in'],
  head: 'Three themes in the interview notes',
  dek: 'Setup is the big one: 7 of 12 people stalled at sign-in before their first task.',
  next: 'Next: draft the fix list',
} as const;

// The What's next card: the Get started checklist, said by the pet.
// No count here: the checklist and the walk-through count different steps, so a number would disagree with one of them.
export const WHATS_NEXT_LINE = 'From installing Claude Code to your first reply, one step at a time. I tick each one off when I see it happen.';

export interface CardCopy {
  title: string;
  line: string;
}

export function cardCopy(step: CardStep, pet: PetWords): CardCopy {
  switch (step) {
    case 'welcome': return { title: 'The terminal stays. The reply becomes a page.', line: 'Claude Code runs right here, as it always does. Petal turns each reply into a page that’s easy to read.' };
    case 'pet': return { title: 'Pick your pet', line: `${pet.name} will show you around. ${capital(pet.they)} sits in the corner while you work.` };
    case 'scene': return { title: 'Pick a scene', line: `Where should ${pet.name} hang out? ${capital(pet.they)} tries each one on in the corner.` };
    case 'consent': return { title: 'One quick question', line: 'I read Claude’s replies from your Claude folder on this Mac. Nothing leaves it.' };
    case 'style': return { title: 'How should Claude write?', line: `A Petal reply style puts the answer first, then the detail. ${STYLE_SCOPE}` };
    case 'import': return { title: 'Import your past sessions', line: 'They’re in History, up top. Press ⌘Y any time to open it.' };
  }
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

// What the pet says on the import card.
export const importSaid = ({ sessions, projects }: { sessions: number; projects: number }): string =>
  `You’ve used Claude Code before! I found ${count(sessions, 'past session', 'past sessions')} in ${count(projects, 'project', 'projects')}.`;

export const IMPORT_LIBRARY_DAYS = 30;
// Read past sessions' own numbers, shown before it starts: what it reads and what it costs, in calls and tokens.
export const libraryConfirm = (plan: BackfillPlan): string => plan.sessions
  ? `Reads ${count(plan.sessions, 'session', 'sessions')} ${rangeText(plan.days)}: about ${count(plan.calls, 'Claude call', 'Claude calls')}, on your plan. ${estimateText(plan.estimate)}`
  : `Nothing new to read ${rangeText(plan.days)}.`;

// Under the style picks: what a style costs, in plain words. tokens is the picked style's size.
export const styleCost = (tokens: number): string =>
  `This style adds about ${tokens.toLocaleString('en-US')} tokens of instructions to every turn, and replies run a little longer. Change or turn it off in Customize › Claude setup.`;

export const STYLE_LABELS = { use: 'Use this style', later: 'Not now', undo: 'Undo', next: 'Next' } as const;

// The style is Claude Code's own setting, so it changes Claude's writing beyond Petal too (ux review #3).
export const STYLE_SCOPE = 'The style changes how Claude writes everywhere Claude Code runs on this Mac: in Petal, VS Code, the desktop app and your terminals.';
export const styleUsedLine = (name: string): string => `Claude now writes in ${name.replace(/^Petal · /, '')} everywhere Claude Code runs. Undo puts back the style you had before.`;
export const STYLE_UNDONE = 'Put back the style you had before.';

// type-claude: the folder button, and the link that shows the command instead (for terminal users).
export const TYPE_CLAUDE_LABELS = { pick: 'Pick a folder…', typeSelf: 'or type claude yourself' } as const;

export const IMPORT_LABELS = { show: 'Show them in History', later: 'Not now', library: 'Also build my Library from them' } as const;

// The scene card's Calm reading choice: Customize › Look's three calm switches, all at once.
export interface CalmSwitches { stillMotion: boolean; easyReading: boolean; readerFirst: boolean }
export const CALM_CHOICE = {
  label: 'Calm reading',
  hint: 'Easy reading, a still pet and scene, and a quieter dock that opens on just the reply. Change each one in Customize › Look.',
} as const;
const allCalm = (on: boolean): CalmSwitches => ({ stillMotion: on, easyReading: on, readerFirst: on });
export const isCalm = (calm: CalmSwitches): boolean => calm.stillMotion && calm.easyReading && calm.readerFirst;
// Ticked: all three on. Unticked: the switches as setup found them, or all off when they were already all on.
export const calmFromChoice = (on: boolean, before: CalmSwitches): CalmSwitches => (on ? allCalm(true) : isCalm(before) ? allCalm(false) : { ...before });

export interface BubbleCopy {
  say: string; // what the pet says, first person
  note: string | null; // a small line under it, about the pet in the third person
}

// startedItself: Add Session typed `claude` for her (it was installed when the tab opened).
// pickingFolder: the "Start a session in…" palette is open, so the pet talks about the folder.
// typingSelf: she chose "or type claude yourself" over the folder button.
export function bubbleCopy(step: BubbleStep, pet: PetWords, { claudeFound, folder, startedItself = false, pickingFolder = false, typingSelf = false }: { claudeFound: boolean; folder: FolderChoice; startedItself?: boolean; pickingFolder?: boolean; typingSelf?: boolean }): BubbleCopy {
  const blind = blindToClaude(step, folder) ? `${pet.name} can’t see Claude’s replies while your Claude folder is off.` : null;
  switch (step) {
    case 'add-session': return pickingFolder
      ? { say: 'Pick where Claude works. Home is fine.', note: 'Press Enter on a folder. Claude starts there in a new tab.' }
      : { say: 'Click Add Session', note: `It’s up top, in the ring. Then pick a folder, and ${pet.name} opens a new tab for Claude there.` };
    case 'type-claude':
      if (typeClaudeHelp(claudeFound) === 'install') return { say: 'Claude Code isn’t installed yet', note: 'Paste this in the terminal below and press Enter, then click Check again.' };
      return startedItself
        ? { say: 'Claude is starting in the new tab', note: 'Give it a second. If nothing starts, type claude and press Enter.' }
        : typingSelf
          ? { say: 'Now type claude and press Enter', note: 'In the terminal below. Claude works in the folder the terminal is in.' }
          : { say: 'Pick a folder to work in', note: 'Claude reads and works on the files there, in a new tab. Not sure? Your home folder is fine.' };
    case 'claude-setup': return { say: 'Pick a style and sign in, I’ll wait', note: blind ?? `${pet.name} is waiting for you.` };
    case 'ask': return { say: `Ask Claude anything, like ‘${EXAMPLE_ASK}’`, note: blind ?? 'It’s in the reply box, ready to send.' };
    case 'celebrate': return { say: 'That’s it! Replies show up here.', note: `${pet.name} is so proud of you.` };
  }
}

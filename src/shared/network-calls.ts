// Every way Petal reaches past this Mac, for Customize › Network. Checked against src/main; keep it in step when a call is added.

export type CallStart = 'automatic' | 'automatic when on' | 'on demand';

export interface NetworkCall {
  name: string;
  goesTo: string;
  trigger: string;
  often: string;
  start: CallStart;
  control: string; // where it is switched off, or why it needs no switch
}

const CLAUDE = 'Anthropic, through your claude CLI and your Claude plan';

export const NETWORK_CALLS: readonly NetworkCall[] = [
  {
    name: 'Update check',
    goesTo: 'Petal’s download server (petal-downloads.natalieleong19.workers.dev)',
    trigger: 'Petal opens, then a timer',
    often: 'At launch, then every 4 hours. A new version downloads in the background.',
    start: 'automatic',
    control: 'The switch below. Petal › Check for Updates… still works when it is off.',
  },
  {
    name: 'Session organizer',
    goesTo: CLAUDE,
    trigger: 'A timer, or Tidy now',
    often: '20 seconds after launch, then on your schedule, a few sessions per pass',
    start: 'automatic when on',
    control: 'Customize › Organizer. Off for new installs.',
  },
  {
    name: 'Build my Library',
    goesTo: CLAUDE,
    trigger: 'A session ends (tab closed, Claude exits or Conclude)',
    often: 'Once per finished session, at most 3 calls each',
    start: 'automatic when on',
    control: 'Customize › Organizer. Off until you turn it on.',
  },
  {
    name: 'Learn lessons',
    goesTo: CLAUDE,
    trigger: 'A session ends, in the same run as the Library',
    often: 'Once per finished session',
    start: 'automatic when on',
    control: 'Customize › Claude setup. Off until you turn it on.',
  },
  {
    name: 'Factory jobs',
    goesTo: CLAUDE,
    trigger: 'A job you queued reaches a step that needs Claude',
    often: 'Once per step, for jobs you created',
    start: 'automatic',
    control: 'Only runs jobs you queue under Customize › Factory (Advanced).',
  },
  {
    name: 'Testing loop agents',
    goesTo: CLAUDE,
    trigger: 'You start a test loop; Petal resumes it after a restart',
    often: 'One Claude per agent in the loop',
    start: 'on demand',
    control: 'Nothing runs until you start a loop. Needs your Claude folder allowed.',
  },
  {
    name: 'Add to Library and Read past sessions',
    goesTo: CLAUDE,
    trigger: 'You click it, after a token estimate',
    often: 'Once per session you pick',
    start: 'on demand',
    control: 'Runs only when you click.',
  },
  {
    name: 'Flow titles',
    goesTo: CLAUDE,
    trigger: 'You create a flow in History',
    often: 'Once per flow',
    start: 'on demand',
    control: 'Runs only when you click.',
  },
  {
    name: 'Code review explanations',
    goesTo: CLAUDE,
    trigger: 'You click Explain in Code review',
    often: 'Once per click. Listing changed code reads your transcript only and sends nothing.',
    start: 'on demand',
    control: 'Runs only when you click.',
  },
  {
    name: 'Deploy order and Is main safe for prod?',
    goesTo: `${CLAUDE}; it may run gh and git, which reach GitHub`,
    trigger: 'You click it in PRs (Advanced)',
    often: 'Once per click',
    start: 'on demand',
    control: 'Runs only when you click.',
  },
  {
    name: 'Response hook',
    goesTo: 'Wherever your own command sends it',
    trigger: 'Claude finishes a reply',
    often: 'Every reply',
    start: 'automatic when on',
    control: 'Customize › Response hook (Advanced). Off while the command is empty.',
  },
  {
    name: 'Links you open',
    goesTo: 'Your default browser',
    trigger: 'You click a link',
    often: 'Once per click',
    start: 'on demand',
    control: 'Runs only when you click.',
  },
];

// Not on the list because they do not exist; stated so the page answers the question outright.
export const NOT_SENT = 'No analytics, telemetry or crash reports. Petal has no account or login. The Claude sessions you run in tabs are Claude Code itself.';

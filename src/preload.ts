import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { EventChannel, EventChannels, InvokeArgs, InvokeChannel, InvokeResult, SendChannel, SendChannels, RepoStartTarget } from './shared/ipc';
import type { FlowTarget, TabId, TermSize } from './shared/types';
import type { PromptAnswer } from './shared/prompt-answer';
import type { BackfillDays, BackfillState } from './shared/library';
import type { LessonTarget } from './shared/lessons';
import type { ExplainTarget, ReviewSource } from './shared/code-review';

// Typed against the contract in shared/ipc.ts; ipcRenderer itself is untyped.
const invoke = <C extends InvokeChannel>(channel: C, ...args: InvokeArgs<C>): Promise<InvokeResult<C>> => ipcRenderer.invoke(channel, ...args);
const send = <C extends SendChannel>(channel: C, ...args: SendChannels[C]): void => ipcRenderer.send(channel, ...args);

const subscribe = <C extends EventChannel>(channel: C, callback: (payload: EventChannels[C]) => void): (() => void) => {
  const listener = (_event: Electron.IpcRendererEvent, payload: EventChannels[C]) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

export type TabCommand =
  | { kind: 'new'; background: boolean; tabId: TabId; agent: boolean } // agent: a Testing agent's terminal, no tab-bar entry
  | { kind: 'new-session' }
  | { kind: 'close-active' }
  | { kind: 'cycle'; delta: number }
  | { kind: 'go'; index: number }
  | { kind: 'activate'; tabId: TabId };

const api = {
  getTheme: () => invoke('theme:get'),
  getSessions: (options: InvokeArgs<'sessions:snapshot'>[0]) => invoke('sessions:snapshot', options),
  closeSession: (sessionId: string) => invoke('sessions:close', sessionId),
  review: {
    list: (sessionIds: string[], tasks: Record<string, string> = {}) => invoke('review:list', { sessionIds, tasks }),
    diff: (sessionId: string) => invoke('review:diff', { sessionId }),
    mark: (sessionId: string, reviewed: boolean) => invoke('review:mark', { sessionId, reviewed }),
    worktree: (sessionId: string, action: InvokeArgs<'review:worktree'>[0]['action']) => invoke('review:worktree', { sessionId, action }),
  },
  agents: {
    list: (sessionId: string | null) => invoke('agents:list', { sessionId }),
    open: (sessionId: string, agentId: string) => invoke('agents:open', { sessionId, agentId }),
    poll: () => invoke('agents:poll'),
    close: () => invoke('agents:close'),
    report: (sessionId: string, agentId: string) => invoke('agents:report', { sessionId, agentId }),
    onTimeline: (callback: (update: EventChannels['agents:timeline']) => void) => subscribe('agents:timeline', callback),
  },
  waiting: {
    report: (signals: SendChannels['waiting:report'][0]) => send('waiting:report', signals),
    hide: (sessionIds: string[]) => send('waiting:hidden', sessionIds),
    onLane: (callback: (lane: EventChannels['waiting:lane']) => void) => subscribe('waiting:lane', callback),
    onOpen: (callback: (need: EventChannels['waiting:open']) => void) => subscribe('waiting:open', callback),
    onNext: (callback: () => void) => subscribe('waiting:next', callback),
  },
  onTheme: (callback: (theme: EventChannels['theme:changed']) => void) => subscribe('theme:changed', callback),
  getCat: () => invoke('cat:get'),
  onCat: (callback: (catId: string) => void) => subscribe('cat:changed', callback),
  getScene: () => invoke('scene:get'),
  onScene: (callback: (sceneId: string) => void) => subscribe('scene:changed', callback),
  getReading: () => invoke('reading:get'),
  claudeInstalled: (recheck = false) => invoke('claude:installed', { recheck }),
  claudePathTip: () => invoke('claude:path-tip'),
  replyVisibility: () => invoke('claude:reply-visibility'),
  resumeNotes: {
    latest: () => invoke('resume-notes:latest'),
    away: (since: number) => invoke('resume-notes:away', { since }),
    awayTab: (tabId: TabId, since: number) => invoke('resume-notes:away-tab', { tabId, since }),
  },
  place: { changes: (tabId: TabId, since: number) => invoke('place:changes', { tabId, since }) },
  decisions: {
    list: (sessionId: string) => invoke('decisions:list', { sessionId }),
    add: (sessionId: string, decision: InvokeArgs<'decisions:add'>[0]['decision']) => invoke('decisions:add', { sessionId, decision }),
  },
  pipeline: {
    list: (sessionIds: string[], tasks: Record<string, string> = {}) => invoke('pipeline:list', { sessionIds, tasks }),
    mark: (sessionId: string, branch: string | null, stage: InvokeArgs<'pipeline:mark'>[0]['stage']) => invoke('pipeline:mark', { sessionId, branch, stage }),
    merged: () => invoke('pipeline:merged'),
    tagRepos: () => invoke('pipeline:tag-repos'),
    setTags: (repo: string, text: string) => invoke('pipeline:set-tags', { repo, text }),
  },
  onReading: (callback: (readingId: string) => void) => subscribe('reading:changed', callback),
  startShell: (tabId: TabId, { cols, rows }: TermSize, startClaude = false) => send('pty:start', { tabId, cols, rows, startClaude }),
  write: (tabId: TabId, data: string) => send('pty:write', { tabId, data }),
  paste: (tabId: TabId, data: string) => invoke('pty:paste', { tabId, data }),
  startClaude: (tabId: TabId, prompt: string) => send('tab:start-claude', { tabId, prompt }),
  pickSession: (tabId: TabId, sessionId: string) => send('reader:pick-session', { tabId, sessionId }),
  savePastedImage: (bytes: Uint8Array) => invoke('paste:save-image', { bytes }),
  sendMention: (from: TabId | null, to: TabId[], text: string, asking: TabId[] = []) => invoke('mentions:send', { from, to, text, asking }),
  promptImage: (file: string, prompt: string) => invoke('paste:image', { file, prompt }),
  replyImage: {
    status: (path: string, cwd: string | null) => invoke('reply-image:status', { path, cwd }),
    reveal: (path: string, cwd: string | null) => invoke('reply-image:reveal', { path, cwd }),
    open: (path: string, cwd: string | null) => invoke('reply-image:open', { path, cwd }),
  },
  replyFiles: {
    open: (source: ReviewSource, file: string) => invoke('reply-files:open', { source, file }),
    reveal: (source: ReviewSource, file: string) => invoke('reply-files:reveal', { source, file }),
    read: (source: ReviewSource, file: string) => invoke('reply-files:read', { source, file }),
    saveCopies: (source: ReviewSource, match: InvokeArgs<'reply-files:save-copies'>[0]['match']) => invoke('reply-files:save-copies', { source, match }),
    showCopies: (folder: string) => invoke('reply-files:show-copies', { folder }),
    putBackPlan: (source: ReviewSource, match: InvokeArgs<'reply-files:put-back-plan'>[0]['match']) => invoke('reply-files:put-back-plan', { source, match }),
    putBack: (source: ReviewSource, match: InvokeArgs<'reply-files:put-back'>[0]['match'], files: string[]) => invoke('reply-files:put-back', { source, match, files }),
  },
  // A dropped file's absolute path; '' for a file made in the page.
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  answerPrompt: (tabId: TabId, answer: PromptAnswer) => send('prompt:answer', { tabId, answer }),
  resize: (tabId: TabId, { cols, rows }: TermSize) => send('pty:resize', { tabId, cols, rows }),
  closeShell: (tabId: TabId) => send('pty:close', { tabId }),
  activateTab: (tabId: TabId) => send('tab:activate', { tabId }),
  onData: (callback: (payload: EventChannels['pty:data']) => void) => subscribe('pty:data', callback),
  onReplies: (callback: (update: EventChannels['reader:replies']) => void) => subscribe('reader:replies', callback),
  follow: {
    start: (sessionId: string) => invoke('follow:start', { sessionId }),
    stop: () => send('follow:stop'),
    onOpen: (callback: (request: EventChannels['follow:open']) => void) => subscribe('follow:open', callback),
    onUpdate: (callback: (update: EventChannels['follow:update']) => void) => subscribe('follow:update', callback),
  },
  onTabClosed: (callback: (payload: EventChannels['tab:closed']) => void) => subscribe('tab:closed', callback),
  onTabLabel: (callback: (payload: EventChannels['tab:label']) => void) => subscribe('tab:label', callback),
  onSessionTitles: (callback: () => void) => subscribe('session:titles', callback),
  onTabCommand: (callback: (command: TabCommand) => void) => {
    const offs = [
      subscribe('tabs:new', ({ background, tabId, agent = false }) => callback({ kind: 'new', background, tabId, agent })),
      subscribe('tabs:new-session', () => callback({ kind: 'new-session' })),
      subscribe('tabs:close-active', () => callback({ kind: 'close-active' })),
      subscribe('tabs:cycle', (delta) => callback({ kind: 'cycle', delta })),
      subscribe('tabs:go', (index) => callback({ kind: 'go', index })),
      subscribe('tabs:activate', ({ tabId }) => callback({ kind: 'activate', tabId })),
    ];
    return () => offs.forEach((off) => off());
  },
  onToggleLayout: (callback: () => void) => subscribe('layout:toggle', callback),
  openLink: (url: string) => send('link:open', url),
  reportReady: (info: SendChannels['renderer:ready'][0]) => send('renderer:ready', info),
  onToggleHistory: (callback: () => void) => subscribe('history:toggle', callback),
  onFindInReader: (callback: () => void) => subscribe('reader:find', callback),
  onToggleBoard: (callback: () => void) => subscribe('board:toggle', callback),
  onToggleFocus: (callback: () => void) => subscribe('focus:toggle', callback),
  onToggleHeaders: (callback: () => void) => subscribe('headers:toggle', callback),
  onTextSizeStep: (callback: (step: EventChannels['text-size:step']) => void) => subscribe('text-size:step', callback),
  onTextSizeChanged: (callback: (sizes: EventChannels['text-size:changed']) => void) => subscribe('text-size:changed', callback),
  onCalm: (callback: (calm: EventChannels['calm:changed']) => void) => subscribe('calm:changed', callback),
  onAdvanced: (callback: (on: EventChannels['advanced:changed']) => void) => subscribe('advanced:changed', callback),
  onStopClaude: (callback: () => void) => subscribe('claude:stop', callback),
  onConclusionsChanged: (callback: () => void) => subscribe('history:conclusions', callback),
  onOpenCustomize: (callback: () => void) => subscribe('customize:open', callback),
  onOpenGetStarted: (callback: () => void) => subscribe('get-started:open', callback),
  onOpenPetGuide: (callback: () => void) => subscribe('pet-guide:open', callback),
  onClaudeFolder: (callback: (allowed: boolean) => void) => subscribe('claude-folder:changed', callback),
  onOpenColourKey: (callback: () => void) => subscribe('colour-key:open', callback),
  onToggleShortcuts: (callback: () => void) => subscribe('shortcuts:toggle', callback),
  onOpenRepoPalette: (callback: () => void) => subscribe('repos:palette', callback),
  update: {
    status: () => invoke('update:status'),
    restart: () => invoke('update:restart'),
    showWhatsNew: () => invoke('update:whats-new'),
    onReady: (callback: (payload: EventChannels['update:ready']) => void) => subscribe('update:ready', callback),
    onNote: (callback: (note: EventChannels['update:note']) => void) => subscribe('update:note', callback),
  },
  look: {
    setTheme: (id: string) => send('look:theme', id),
    setReading: (id: string) => send('look:reading', id),
    setCat: (id: string) => send('look:cat', id),
    setScene: (id: string) => send('look:scene', id),
  },
  layout: {
    getSplit: () => invoke('layout:get-split'),
    saveSplit: (fraction: number) => invoke('layout:save-split', fraction),
  },
  config: {
    get: () => invoke('config:get'),
    save: (patch: InvokeArgs<'config:save'>[0]) => invoke('config:save', patch),
    reset: (keyPath: string) => invoke('config:reset', keyPath),
    testHook: () => invoke('config:test-hook'),
    hookRuns: () => invoke('config:hook-runs'),
    organizer: () => invoke('config:organizer'),
    openStyle: (file: string) => invoke('config:open-style', file),
    useStyle: (name: string) => invoke('config:use-style', name),
    undoStyle: () => invoke('config:undo-style'),
    addPetalStyles: () => invoke('config:add-petal-styles'),
    addPetalSkills: () => invoke('config:add-petal-skills'),
  },
  workflow: {
    today: (openTabs?: NonNullable<InvokeArgs<'workflow:today'>[0]>['openTabs']) => invoke('workflow:today', { openTabs }),
    setup: () => invoke('workflow:setup'),
    time: () => invoke('workflow:time'),
    handoffs: () => invoke('workflow:handoffs'),
  },
  slash: {
    list: (cwd: string | null) => invoke('slash:list', { cwd }),
  },
  library: {
    list: () => invoke('library:list'),
    read: (slug: string) => invoke('library:read', { slug }),
    addSession: (tabId: TabId) => invoke('library:add-session', { tabId }),
    addEstimate: (tabId: TabId) => invoke('library:add-estimate', { tabId }),
    onChanged: (callback: () => void) => subscribe('library:changed', callback),
    backfillPlan: (days: BackfillDays) => invoke('library:backfill-plan', { days }),
    backfillStart: (days: BackfillDays) => invoke('library:backfill-start', { days }),
    backfillStop: () => invoke('library:backfill-stop'),
    backfillState: () => invoke('library:backfill-state'),
    onBackfill: (callback: (state: BackfillState) => void) => subscribe('library:backfill', callback),
    rename: (slug: string, title: string) => invoke('library:rename', { slug, title }),
    recategorize: (slug: string, category: string) => invoke('library:recategorize', { slug, category }),
    remove: (slug: string) => invoke('library:delete', { slug }),
    restore: (trashId: string) => invoke('library:restore', { trashId }),
    merge: (from: string, into: string) => invoke('library:merge', { from, into }),
    duplicates: () => invoke('library:duplicates'),
    keepBoth: (a: string, b: string) => invoke('library:keep-both', { a, b }),
    lessons: () => invoke('lessons:list'),
    dismissLesson: (id: string) => invoke('lessons:dismiss', { id }),
    mergeLessons: (keep: string, fold: string) => invoke('lessons:merge', { keep, fold }),
    previewLesson: (id: string, target: LessonTarget) => invoke('lessons:preview', { id, target }),
    addLesson: (token: string) => invoke('lessons:add', { token }),
    onLessonsChanged: (callback: () => void) => subscribe('lessons:changed', callback),
  },
  research: {
    list: () => invoke('research:list'),
    read: (id: string) => invoke('research:read', { id }),
    onChanged: (callback: () => void) => subscribe('research:changed', callback),
  },
  personas: {
    card: (slug: string) => invoke('personas:card', { slug }),
    captures: (dir: string | null) => invoke('personas:captures', { dir }),
    pickCaptures: () => invoke('personas:pick-captures'),
    pickRepo: () => invoke('personas:pick-repo'),
    keptThumb: (build: string, name: string) => invoke('personas:kept-thumb', { build, name }),
    estimate: (request: InvokeArgs<'personas:estimate'>[0]) => invoke('personas:estimate', request),
    recheck: (request: InvokeArgs<'personas:recheck'>[0]) => invoke('personas:recheck', request),
  },
  usage: {
    meter: () => invoke('usage:meter'),
    remind: (resetsAt: number) => invoke('usage:remind', { resetsAt }),
  },
  conclusion: {
    info: (sessionId: string) => invoke('conclusion:info', { sessionId }),
    onInfoChanged: (callback: (change: EventChannels['conclusion:info-changed']) => void) => subscribe('conclusion:info-changed', callback),
  },
  testing: {
    detect: (tabId: TabId, root: string | null = null, session: string | null = null, picker = false) => invoke('testing:detect', { tabId, root, session, picker }),
    history: (tabId: TabId, root: string | null = null) => invoke('testing:history', { tabId, root }),
    hasSuite: () => invoke('testing:has-suite'),
    saveSuite: (request: InvokeArgs<'testing:save-suite'>[0]) => invoke('testing:save-suite', request),
    seedSuite: (request: InvokeArgs<'testing:seed-suite'>[0]) => invoke('testing:seed-suite', request),
    undoSuite: (request: InvokeArgs<'testing:undo-suite'>[0]) => invoke('testing:undo-suite', request),
    manualResult: (request: InvokeArgs<'testing:manual-result'>[0]) => invoke('testing:manual-result', request),
    setLock: (request: InvokeArgs<'testing:lock'>[0]) => invoke('testing:lock', request),
    dismissRestored: (request: InvokeArgs<'testing:lock-dismiss'>[0]) => invoke('testing:lock-dismiss', request),
    resolveLock: (request: InvokeArgs<'testing:lock-resolve'>[0]) => invoke('testing:lock-resolve', request),
    setAgentName: (request: InvokeArgs<'testing:agent-name'>[0]) => invoke('testing:agent-name', request),
    run: (request: InvokeArgs<'testing:run'>[0]) => invoke('testing:run', request),
    runScenarios: (request: InvokeArgs<'testing:run-scenarios'>[0]) => invoke('testing:run-scenarios', request),
    stop: (runId: string) => invoke('testing:stop', { runId }),
    rerunTest: (request: InvokeArgs<'testing:rerun-test'>[0]) => invoke('testing:rerun-test', request),
    openFile: (request: InvokeArgs<'testing:open-file'>[0]) => invoke('testing:open-file', request),
    runDiff: (request: InvokeArgs<'testing:run-diff'>[0]) => invoke('testing:run-diff', request),
    exportRun: (request: InvokeArgs<'testing:export-run'>[0]) => invoke('testing:export-run', request),
    quarantine: (request: InvokeArgs<'testing:quarantine'>[0]) => invoke('testing:quarantine', request),
    signOff: (request: InvokeArgs<'testing:sign-off'>[0]) => invoke('testing:sign-off', request),
    moveTests: (request: InvokeArgs<'testing:move-tests'>[0]) => invoke('testing:move-tests', request),
    loopStart: (request: InvokeArgs<'testing:loop-start'>[0]) => invoke('testing:loop-start', request),
    agentStart: (request: InvokeArgs<'testing:agent-start'>[0]) => invoke('testing:agent-start', request),
    openCriteria: (request: InvokeArgs<'testing:open-criteria'>[0]) => invoke('testing:open-criteria', request),
    agentLog: (request: InvokeArgs<'testing:agent-log'>[0]) => invoke('testing:agent-log', request),
    closeAgents: (request: InvokeArgs<'testing:close-agents'>[0]) => invoke('testing:close-agents', request),
    loops: (request: InvokeArgs<'testing:loops'>[0]) => invoke('testing:loops', request),
    agentSend: (request: InvokeArgs<'testing:agent-send'>[0]) => invoke('testing:agent-send', request),
    agentOpen: (request: InvokeArgs<'testing:agent-open'>[0]) => invoke('testing:agent-open', request),
    approveScenarios: (request: InvokeArgs<'testing:scenarios-approve'>[0]) => invoke('testing:scenarios-approve', request),
    sendBug: (request: InvokeArgs<'testing:send-bug'>[0]) => invoke('testing:send-bug', request),
    loopStop: (request: InvokeArgs<'testing:loop-stop'>[0]) => invoke('testing:loop-stop', request),
    onAgentPaste: (callback: (request: EventChannels['testing:agent-paste']) => void) => subscribe('testing:agent-paste', callback),
    agentPasted: (reply: SendChannels['testing:agent-pasted'][0]) => send('testing:agent-pasted', reply),
    reportAsking: (tabIds: TabId[]) => send('testing:agent-asking', { tabIds }),
    notify: (request: InvokeArgs<'testing:notify'>[0]) => invoke('testing:notify', request),
    onShowTab: (callback: (event: EventChannels['testing:show-tab']) => void) => subscribe('testing:show-tab', callback),
    onRunUpdate: (callback: (update: EventChannels['testing:run-update']) => void) => subscribe('testing:run-update', callback),
  },
  tasks: {
    get: (tabId: TabId) => invoke('tasks:get', { tabId }),
    change: (tabId: TabId, op: InvokeArgs<'tasks:change'>[0]['op']) => invoke('tasks:change', { tabId, op }),
  },
  coord: {
    get: () => invoke('coord:get'),
    onUpdate: (callback: (view: EventChannels['coord:update']) => void) => subscribe('coord:update', callback),
  },
  activity: {
    list: () => invoke('activity:list'),
    onChanged: (callback: () => void) => subscribe('activity:changed', callback),
  },
  factory: {
    get: () => invoke('factory:get'),
    save: (request: InvokeArgs<'factory:save'>[0]) => invoke('factory:save', request),
    useGlobal: (repo: string) => invoke('factory:use-global', { repo }),
    jobs: () => invoke('factory:jobs'),
    jobAction: (request: InvokeArgs<'factory:job-action'>[0]) => invoke('factory:job-action', request),
    setShipMode: (repo: string, mode: InvokeArgs<'factory:ship-mode'>[0]['mode']) => invoke('factory:ship-mode', { repo, mode }),
    seen: (repo: string) => invoke('factory:seen', { repo }),
    onJobsChanged: (callback: () => void) => subscribe('factory:jobs-changed', callback),
  },
  codeReview: {
    summary: (source: ReviewSource) => invoke('code-review:summary', { source }),
    turn: (source: ReviewSource, turnId: string) => invoke('code-review:turn', { source, turnId }),
    task: (sessionId: string, taskId: string) => invoke('code-review:task', { sessionId, taskId }),
    explain: (targets: ExplainTarget[]) => invoke('code-review:explain', { targets }),
    cancel: () => invoke('code-review:cancel'),
    onChanged: (callback: (change: EventChannels['code-review:changed']) => void) => subscribe('code-review:changed', callback),
  },
  history: {
    list: () => invoke('history:list'),
    pastSummary: () => invoke('history:past-summary'),
    pickUp: () => invoke('history:pick-up'),
    search: (query: string) => invoke('history:search', { query }),
    conversation: (sessionId: string, before?: number) => invoke('history:conversation', { sessionId, before }),
    resume: (sessionId: string, confirmFork = false, background = false) => invoke('history:resume', { sessionId, confirmFork, background }),
    send: (sessionId: string) => invoke('history:send', { sessionId }),
    tidy: () => invoke('history:tidy'),
    tagAdd: (sessionId: string, name: string) => invoke('history:tag-add', { sessionId, name }),
    tagRemove: (sessionId: string, name: string) => invoke('history:tag-remove', { sessionId, name }),
    tagDelete: (name: string) => invoke('history:tag-delete', { name }),
    tagRename: (from: string, to: string) => invoke('history:tag-rename', { from, to }),
  },
  notes: {
    get: (sessionId: string) => invoke('notes:get', { sessionId }),
    save: (sessionId: string, text: string) => invoke('notes:save', { sessionId, text }),
  },
  prs: {
    list: (sessionId: string) => invoke('prs:list', { sessionId }),
    checkMain: (sessionId: string, service: string) => invoke('prs:main-safe', { sessionId, service }),
    deployOrder: (sessionId: string) => invoke('prs:deploy-order', { sessionId }),
    saveNotes: (request: InvokeArgs<'prs:notes-save'>[0]) => invoke('prs:notes-save', request),
  },
  repos: {
    list: (tabId: TabId) => invoke('repos:list', { tabId }),
    open: (tabId: TabId, where: string | RepoStartTarget) => invoke('repos:open', typeof where === 'string' ? { tabId, path: where } : { tabId, target: where }),
    start: (tabId: TabId, target: RepoStartTarget, agent: string | null = null, worktree: string | null = null, askBefore = 'usual') => invoke('repos:start', { tabId, target, agent, worktree, askBefore }),
    agents: () => invoke('repos:agents'),
  },
  flow: {
    get: (target: FlowTarget) => invoke('flow:get', { target }),
    create: (target: FlowTarget) => invoke('flow:create', { target }),
    mermaid: (target: FlowTarget, all = false) => invoke('flow:mermaid', { target, all }),
    copyMermaid: (target: FlowTarget, all = false) => invoke('flow:copy-mermaid', { target, all }),
    saveMermaid: (target: FlowTarget, all = false) => invoke('flow:save-mermaid', { target, all }),
  },
};

// The renderer's view of window.pastel; Phase 2 types the renderer against this.
export type PastelApi = typeof api;

contextBridge.exposeInMainWorld('pastel', api);

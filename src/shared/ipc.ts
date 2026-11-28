// The IPC contract: every channel between main and the renderer, with its payload and reply types.
// main/ipc.ts and preload.ts only accept channels listed here, so a renamed channel fails typecheck.
import type { Choice, FlowTarget, IpcError, ReaderUpdate, Reply, TabId, TabReaderUpdate, Theme, TermSize } from './types';
import type { EndedSession } from '../main/outside-sessions';
import type { Config, ConfigPatch } from '../main/config-store';
import type { SessionCounts, SessionsSnapshot, SnapshotOptions } from '../main/sessions-monitor';
import type { ListedSession, PastSessionsSummary } from '../main/history';
import type { AwayEntry } from '../main/resume-notes-text';
import type { StoredFlow } from '../main/flow-store';
import type { MermaidExport } from '../main/flow-mermaid';
import type { HookRun, HookTestResult } from '../main/response-hook';
import type { OutputStyles, StyleSwitch } from '../main/output-styles';
import type { PetalStyles } from '../main/petal-styles';
import type { PetalSkills } from '../main/petal-skills';
import type { PathTip } from './claude-setup-hints';
import type { OrganizerLabel, OrganizerStatus, PassResult } from '../main/session-organizer';
import type { HandoffData, OpenTab, SetupData, TimeData, TodayData } from '../main/workflow';
import type { FactoryScope, FactoryState } from '../main/factory-store';
import type { Factory } from './factory';
import type { JobAction, JobsView, ShipMode } from './factory-jobs';
import type { TagsData } from '../main/tags-store';
import type { ClosedSession } from '../main/closed-store';
import type { PromptAnswerRequest } from './prompt-answer';
import type { Need, SessionSignals } from './needs-you';
import type { RepoEntry } from '../main/repo-scan';
import type { SaveResult } from '../main/notes-store';
import type { AgentsList, TimelineStart, TimelineUpdate } from '../main/agents';
import type { Conclusion } from './conclusion';
import type { PromptImage } from '../main/paste-image';
import type { ReplyImageStatus } from './reply-image-url';
import type { PutBackCopies, PutBackDone, PutBackPlan, ReplyFileAction, ReplyFileRead, ReplyMatch } from './reply-files';
import type { SlashList } from './slash';
import type { Delivery } from './mentions';
import type { BackfillDays, BackfillPlan, BackfillState, LibraryDoc, LibraryEditResult, LibraryList, LibraryRunResult } from './library';
import type { TokenEstimate } from './library-cost';
import type { ResearchDoc, ResearchList } from './research';
import type { CaptureSet, PersonaCard, RecheckEstimate, RecheckRequest, RecheckResult } from './personas';
import type { UsageMeter } from './usage';
import type { DuplicatePair } from './library-titles';
import type { LessonEditResult, LessonPreviewResult, LessonsList, LessonTarget } from './lessons';
import type { DistillRecord } from './distillation';
import type { AgentView, LockView, LoopFacts, LoopView, PipelineRun, RunReply, RunRequest, ScenarioRunRequest, SuiteSeed, TestingState, TrustView } from './testing';
import type { MovePlan, RerunTest, SignOff, SignOffConfirm, TestFileChange } from './testing-trust';
import type { AgentNames, AgentRole } from './agent-names';
import type { AgentAction } from './agent-actions';
import type { TokenUsage } from './token-usage';
import type { SentBug } from './bug-queue';
import type { PrNotes, SessionPrsView } from './session-prs';
import type { MainSafe } from './main-safe';
import type { DeployOrder } from './deploy-order';
import type { SaveResult as PrNotesSaveResult } from '../main/pr-notes-store';
import type { Decision } from './decisions';
import type { TestTally } from './return-strip';
import type { MarkStage } from './board-stages';
import type { PipelineFacts } from '../main/pipeline-signals';
import type { StoredMark } from '../main/pipeline-store';

// One agent's Close: closed, already not running, refused (not its claude), or still running after the wait.
export interface AgentCloseResult { sessionId: string; outcome: 'closed' | 'gone' | 'refused' | 'running'; note: string }

export interface AgentLog { actions: AgentAction[]; tokens: TokenUsage; replies: Reply[] } // replies: newest first, from its transcript or live terminal
// How main took a message for an agent: pasted now, waiting for its claude to be ready, or resuming it first.
export type AgentSendOutcome = 'sent' | 'queued' | 'resuming';
// A host window's answer to main's paste: pasted, refused because a prompt waits on her, or its terminal is gone.
export type AgentPasteOutcome = 'sent' | 'asking' | 'gone';
// What became of a bug she sent: joined the queue, already there, or a bug fix agent was started on it.
export type SendBugOutcome = 'queued' | 'already' | 'started';
import type { RepoSuite, RepoSuiteView } from './repo-suite';
import type { Criteria, ManualStatus } from './test-loop';
import type { TextStep } from './text-size';
import type { SessionInfo } from './session-info';
import type { ActivityEvent } from './activity';
import type { CoordView, TaskChangeResult, TaskOp, TasksView } from './coord';
import type { Prd, Task } from './tasks';
import type { BranchReview, WorktreeAction, WorktreeResult } from './branch-review';
import type { StageRun } from './board-stages';
import type { ExplainResult, ExplainTarget, ReviewSource, SessionSummary, TaskReview, TurnReview } from './code-review';

// A guarded handler never rejects: a failure comes back as { error }.
export type Guarded<T> = T | IpcError;

export interface HistoryList {
  sessions: (ListedSession & { name: string; hasFlow: boolean; organizer: OrganizerLabel | null; tags: string[]; notes: string; conclusion: Conclusion | null; parentId: string | null; resumeNote: { when: string; stopped: string } | null })[]; // parentId: a headless run's parent session; resumeNote: Petal's quit note while still current
  tags: TagsData['tags'];
  organizing: boolean;
}

// Sessions whose conversation mentions the query, each with the words around the first mention.
export interface HistorySearchResult {
  matches: { sessionId: string; snippet: string }[];
}

export interface ConversationPage {
  turns: { index: number; prompt: string; reply: string }[];
  start: number;
  total: number;
  missing?: true;
}

// The Sessions panel: live counts and rows, her limit, and (when open) what can be reopened.
export interface SessionsView extends SessionsSnapshot {
  maxOpen: number;
  endedToday?: EndedSession[]; // Board only: stopped in the last 12 hours, no Petal tab holds them
  closed?: ClosedSession[];
  oldestIdleId?: string | null;
  here: { running: number; total: number }; // the reader's session agents, any day, for its header chip
  outside?: { sessionId: string; title: string }[]; // live sessions started outside Petal, every tick
}

// The Agents dropdown: a session's subagents, and the one opened in the right panel.
export type AgentsView = AgentsList & { sessionId: string | null; sessionLabel: string | null }; // the shared session name
export type AgentOpenResult = (TimelineStart & { agentId: string }) | { missing: true };

// "Agents · 3 running"; with none running, how many the session has run in all.
export const agentsChipText = ({ running, total }: { running: number; total: number }): string =>
  running ? `Agents · ${running} running` : `Agents · ${total}`;

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

// "1 waiting · 2 busy", zero parts left out; "Sessions" when nothing waits or works.
export function sessionsPillText({ busy, total, waiting = 0 }: Pick<SessionCounts, 'busy' | 'total'> & { waiting?: number }): string {
  if (total === 0) return 'No sessions yet';
  const parts = [...(waiting > 0 ? [`${waiting} waiting`] : []), ...(busy > 0 ? [`${busy} busy`] : [])];
  return parts.length ? parts.join(' · ') : 'Sessions';
}

// The pill's hover: "5 running on this Mac · 3 agents · cap 8".
export function sessionsPillTitle({ total, agents }: Pick<SessionCounts, 'total' | 'agents'>, maxOpen: number): string {
  if (total === 0) return '';
  return [`${total} running on this Mac`, ...(agents > 0 ? [plural(agents, 'agent')] : []), `cap ${maxOpen}`].join(' · ');
}

export const agentsBadgeText = (count: number): string => plural(count, 'agent');

export type CloseResult = { closed: true } | { closed: false; note: string };

// What a Close shows when it didn't close (main's refusal, or "Still running"); null once it closed.
export const closeNote = (result: Guarded<CloseResult>): string | null =>
  'error' in result ? `Couldn’t close it: ${result.error}` : result.closed ? null : result.note;

export type SendResult = { note: string } | { ok: true; file: string };

export type ResumeResult =
  | { note: string }
  | { confirm: string }
  | { ok: true; focused: boolean }
  | { ok: true; newTab: true; command: string }
  | { ok: true; command: string }
  | { ok: true; tabId: TabId }; // a background reply: this window's tab already showing the session

// The newest quit's resume notes (~/.petal/resume/<stamp>/), offered once on launch.
export interface ResumeNotesSet {
  stamp: string; // the folder name, e.g. 2026-10-29_14-05
  when: string; // 2026-10-29 14:05
  notes: number; // note files in it
  sessions: { title: string; sessionId: string; running: boolean; stopped: string }[]; // stopped: the note's "Where it stopped" text
}

// One open tab for the "While you were away" card, most urgent first.
export type AwaySession = AwayEntry & { tabId: TabId };

// A session the launch card offers to continue.
export type PickUpSession = Pick<ListedSession, 'sessionId' | 'cwd' | 'repo' | 'branch' | 'lastAt'> & { name: string };

export type FlowView = (StoredFlow & { stale: boolean }) | { empty: true; creating: boolean };

export interface FlowExportRequest {
  target: FlowTarget;
  all: boolean;
}

export type MermaidResult = MermaidExport & { title: string };

export interface CustomizeState {
  config: Config;
  defaults: Config;
  models: string[];
  look: { theme: string; reading: string; cat: string; scene: string };
  choices: { themes: Choice[]; reading: readonly Choice[]; cats: readonly Choice[]; scenes: readonly Choice[] };
  outputStyle: string | null;
  outputStyles: OutputStyles;
  styleUndo: { previous: string | null } | null; // Petal's last style switch, while still active: what Undo puts back
  petalStyles: PetalStyles;
  petalSkills: PetalSkills;
  magazinePath: string | null;
  organizer: OrganizerStatus;
  backgroundCalls: number; // Petal's headless Claude calls today, all kinds
  libraryRange: { low: number; high: number }; // Build my Library's tokens per session, estimated locally
  backgroundModels: readonly string[];
  hookRuns: HookRun[];
  hookDir: string;
  configFile: string;
  handoffSample: string;
}

type Ok = { ok: true };

// Open Repo: the indexed repos, and whether a pick here would go to a new tab (Claude is live in this one).
export interface ReposList {
  repos: RepoEntry[];
  scannedAt: number | null;
  scanning: boolean;
  claudeLive: boolean;
}

// The update pill's Restart: either it is restarting, or a note says why not.
export type RestartResult = { restarting: true } | { note: string };
// What a manual Check for Updates reports in the pill; a downloaded update shows as the Restart pill instead.
export type UpdateNote =
  | { kind: 'checking' }
  | { kind: 'up-to-date'; version: string }
  | { kind: 'downloading'; version: string }
  | { kind: 'off' }
  | { kind: 'failed' };
// After a restart into a new version; hasNotes when the bundled CHANGELOG.md has its section.
export type WhatsNew = { version: string; hasNotes: boolean };
export interface UpdateStatus { readyVersion: string | null; whatsNew: WhatsNew | null }

export const updatePillText = (version: string): string => `Petal ${version} ready · Restart`;
export const whatsNewText = ({ version, hasNotes }: WhatsNew): string => (hasNotes ? `Updated to ${version} · What's new` : `Updated to ${version}`);
// Longest first: a narrow dock takes the first form that keeps it one row; the first is always the full text.
export const updatePillForms = (version: string): string[] => [updatePillText(version), `${version} · Restart`, 'Restart'];
export const whatsNewForms = (whatsNew: WhatsNew): string[] => [whatsNewText(whatsNew), ...(whatsNew.hasNotes ? [`${whatsNew.version} · What's new`, "What's new"] : [whatsNew.version])];
export function updateNoteText(note: UpdateNote): string {
  switch (note.kind) {
    case 'checking': return 'Checking…';
    case 'up-to-date': return `Petal is up to date (${note.version})`;
    case 'downloading': return `Downloading Petal ${note.version}…`;
    case 'off': return 'Updates are off in this build';
    case 'failed': return 'Couldn’t check for updates. Try again later.';
  }
}

export type RepoOpenResult = { note: string } | { ok: true; newTab: boolean; command: string };

// Add Session's choice: an indexed repo, her home folder, or a folder she picks in a dialog.
export type RepoStartTarget = { kind: 'repo'; path: string } | { kind: 'home' } | { kind: 'pick' };
export type RepoStartResult = { note: string } | { ok: true };

// renderer -> main, answered: ipcRenderer.invoke / ipcMain.handle. Every reply can be { error } (main/ipc-guard.ts).
export interface InvokeChannels {
  'theme:get': { args: []; result: Guarded<Theme> };
  'cat:get': { args: []; result: Guarded<string> };
  'scene:get': { args: []; result: Guarded<string> };
  'reading:get': { args: []; result: Guarded<string> };
  'claude:installed': { args: [request?: { recheck?: boolean }]; result: Guarded<boolean> };
  'claude:path-tip': { args: []; result: Guarded<PathTip | null> }; // her shell's PATH lacks claude's folder
  'claude:reply-visibility': { args: []; result: Guarded<string | null> }; // why Petal can't see replies, or null
  'resume-notes:latest': { args: []; result: Guarded<ResumeNotesSet | null> }; // marks it shown
  'resume-notes:away': { args: [request: { since: number }]; result: Guarded<AwaySession[]> }; // this window's tabs
  'update:status': { args: []; result: Guarded<UpdateStatus> };
  'update:restart': { args: []; result: Guarded<RestartResult> };
  'update:whats-new': { args: []; result: Guarded<Ok> };
  'sessions:snapshot': { args: [options: SnapshotOptions]; result: Guarded<SessionsView> };
  'sessions:close': { args: [sessionId: string]; result: Guarded<CloseResult> };
  // sessionId null: the reader's own session.
  'agents:list': { args: [request: { sessionId: string | null }]; result: Guarded<AgentsView> };
  'agents:open': { args: [request: { sessionId: string; agentId: string }]; result: Guarded<AgentOpenResult> };
  'agents:poll': { args: []; result: Guarded<Ok> };
  'agents:close': { args: []; result: Guarded<Ok> };
  'agents:report': { args: [request: { sessionId: string; agentId: string }]; result: Guarded<{ markdown: string } | { missing: true }> };
  // Board's Ready to review lane: live sessions by id, never folders.
  'review:list': { args: [request: { sessionIds: string[]; tasks?: Record<string, string> }]; result: Guarded<{ sessionId: string; review: BranchReview; run: StageRun | null }[]> };
  'review:diff': { args: [request: { sessionId: string }]; result: Guarded<{ markdown: string } | null> };
  'review:mark': { args: [request: { sessionId: string; reviewed: boolean }]; result: Guarded<BranchReview | null> };
  'review:worktree': { args: [request: { sessionId: string; action: WorktreeAction }]; result: Guarded<WorktreeResult> };
  // Keep my place: one tab's away entry with its own since, and its folder's git status and test runs since then.
  'resume-notes:away-tab': { args: [request: { tabId: string; since: number }]; result: Guarded<AwaySession | null> };
  'place:changes': { args: [request: { tabId: string; since: number }]; result: Guarded<{ git: string | null; tests: TestTally | null }> };
  // Her decisions log, per session, in Petal's own store.
  'decisions:list': { args: [request: { sessionId: string }]; result: Guarded<Decision[]> };
  'decisions:add': { args: [request: { sessionId: string; decision: Decision }]; result: Guarded<Decision[]> };
  // Board's pipeline after Review: live sessions by id; repos only from open sessions.
  'pipeline:list': { args: [request: { sessionIds: string[]; tasks?: Record<string, string> }]; result: Guarded<Record<string, PipelineFacts>> };
  'pipeline:mark': { args: [request: { sessionId: string; branch: string | null; stage: MarkStage | null }]; result: Guarded<StoredMark | null> };
  'pipeline:merged': { args: []; result: Guarded<string[]> };
  'pipeline:tag-repos': { args: []; result: Guarded<{ repo: string; name: string; patterns: string[] }[]> };
  'pipeline:set-tags': { args: [request: { repo: string; text: string }]; result: Guarded<string[]> };

  'config:get': { args: []; result: Guarded<CustomizeState> };
  'config:save': { args: [patch: ConfigPatch]; result: Guarded<Config> };
  'config:reset': { args: [keyPath: string]; result: Guarded<Config> };
  'config:test-hook': { args: []; result: Guarded<HookTestResult> };
  'config:hook-runs': { args: []; result: Guarded<HookRun[]> };
  'config:organizer': { args: []; result: Guarded<OrganizerStatus> };
  'config:open-style': { args: [file: string]; result: Guarded<Ok> };
  'config:use-style': { args: [name: string]; result: Guarded<StyleSwitch> };
  'config:undo-style': { args: []; result: Guarded<{ previous: string | null }> };
  'config:add-petal-styles': { args: []; result: Guarded<PetalStyles> };
  'config:add-petal-skills': { args: []; result: Guarded<PetalSkills> };
  // This window's saved reader share, or null for the default.
  'layout:get-split': { args: []; result: Guarded<number | null> };
  'layout:save-split': { args: [fraction: number]; result: Guarded<Ok> };

  'workflow:today': { args: [request?: { openTabs?: OpenTab[] }]; result: Guarded<TodayData> };
  'workflow:setup': { args: []; result: Guarded<SetupData> };
  'workflow:time': { args: []; result: Guarded<TimeData> };
  'workflow:handoffs': { args: []; result: Guarded<HandoffData> };
  // The reply box's "/" menu; cwd is the session's folder, for its project skills, commands and agents.
  'slash:list': { args: [request: { cwd: string | null }]; result: Guarded<SlashList> };
  // The Library: its notes, one note's Markdown, and gathering from a tab's session now (read-only but for Petal's own notes).
  'library:list': { args: []; result: Guarded<LibraryList> };
  'library:read': { args: [request: { slug: string }]; result: Guarded<LibraryDoc> };
  'library:add-session': { args: [request: { tabId: TabId }]; result: Guarded<LibraryRunResult> };
  'library:add-estimate': { args: [request: { tabId: TabId }]; result: Guarded<TokenEstimate | { skipped: string }> };
  // Reading past sessions: count first, then run in the background until done or stopped.
  'library:backfill-plan': { args: [request: { days: BackfillDays }]; result: Guarded<BackfillPlan | { skipped: string }> };
  'library:backfill-start': { args: [request: { days: BackfillDays }]; result: Guarded<BackfillState | { skipped: string }> };
  'library:backfill-stop': { args: []; result: Guarded<BackfillState> };
  'library:backfill-state': { args: []; result: Guarded<BackfillState> };
  // Her edits to notes; the folded or deleted note goes to the Library's .trash.
  'library:rename': { args: [request: { slug: string; title: string }]; result: Guarded<LibraryEditResult> };
  'library:recategorize': { args: [request: { slug: string; category: string }]; result: Guarded<LibraryEditResult> };
  'library:delete': { args: [request: { slug: string }]; result: Guarded<LibraryEditResult> };
  'library:restore': { args: [request: { trashId: string }]; result: Guarded<LibraryEditResult> };
  'library:merge': { args: [request: { from: string; into: string }]; result: Guarded<LibraryEditResult> };
  'library:duplicates': { args: []; result: Guarded<DuplicatePair[]> };
  'library:keep-both': { args: [request: { a: string; b: string }]; result: Guarded<{ ok: true } | { error: string }> };
  // Lessons: how-to-work rules from sessions. A CLAUDE.md is written only by add, with a token from preview.
  'lessons:list': { args: []; result: Guarded<LessonsList> };
  // Research: power-user personas and their scenarios, read from Petal's own folder.
  'research:list': { args: []; result: Guarded<ResearchList> };
  'research:read': { args: [request: { id: string }]; result: Guarded<ResearchDoc> };
  // Personas mode: a persona's card, captures to show it, and scoped re-checks (Read only, capped per day).
  'personas:card': { args: [request: { slug: string }]; result: Guarded<PersonaCard | { missing: true }> };
  'personas:captures': { args: [request: { dir: string | null }]; result: Guarded<CaptureSet> };
  'personas:pick-captures': { args: []; result: Guarded<CaptureSet | null> };
  'personas:pick-repo': { args: []; result: Guarded<string | null> };
  'personas:kept-thumb': { args: [request: { build: string; name: string }]; result: Guarded<string> };
  'personas:estimate': { args: [request: RecheckRequest]; result: Guarded<RecheckEstimate> };
  'personas:recheck': { args: [request: RecheckRequest]; result: Guarded<RecheckResult> };
  'usage:meter': { args: []; result: Guarded<UsageMeter> }; // tokens in the last 5 hours and 7 days, all sessions
  'usage:remind': { args: [request: { resetsAt: number }]; result: Guarded<{ scheduled: boolean }> }; // one notification at the reset
  'lessons:dismiss': { args: [request: { id: string }]; result: Guarded<LessonEditResult> };
  'lessons:merge': { args: [request: { keep: string; fold: string }]; result: Guarded<LessonEditResult> };
  'lessons:preview': { args: [request: { id: string; target: LessonTarget }]; result: Guarded<LessonPreviewResult> };
  'lessons:add': { args: [request: { token: string }]; result: Guarded<LessonEditResult> };
  // A concluded session's This session line: its Library notes, test runs and test loop; null when its log can't be read.
  'conclusion:info': { args: [request: { sessionId: string }]; result: Guarded<SessionInfo | null> };
  // The reader's PRs tab: a session's PRs and repos; main-safe runs ismainsafe in one repo's folder, deploy-order asks a reviewer.
  'prs:list': { args: [request: { sessionId: string }]; result: Guarded<SessionPrsView | null> };
  'prs:main-safe': { args: [request: { sessionId: string; service: string }]; result: Guarded<MainSafe> };
  'prs:deploy-order': { args: [request: { sessionId: string }]; result: Guarded<DeployOrder> };
  'prs:notes-save': { args: [request: { sessionId: string; url: string; notes: PrNotes }]; result: Guarded<PrNotesSaveResult> };
  // The Testing tab, for a tab's project: detect reads its files and skills; run opens a new tab after her click.
  'testing:detect': { args: [request: { tabId: TabId; root?: string | null; session?: string | null; picker?: boolean }]; result: Guarded<TestingState> };
  'testing:has-suite': { args: []; result: Guarded<boolean> };
  'testing:history': { args: [request: { tabId: TabId; root?: string | null }]; result: Guarded<{ runs: PipelineRun[]; running: string[]; sessionTab: string | null; criteria: Criteria | null; seed: SuiteSeed | null; suite: RepoSuiteView; lock: LockView; agentNames: AgentNames; distillation: DistillRecord[]; loops: Record<string, LoopView>; tasks: Task[]; prds: Prd[]; sessionTaskId: string | null; trust: TrustView }> };
  // A task's loop: its testing agent and bug fix agent. Each role's open agent is reused (its brief is sent to it),
  // else started under a session id Petal picks. One brief starts or briefs that agent alone.
  'testing:loop-start': { args: [request: { tabId: TabId; root?: string | null; taskId: string; testerBrief?: string | null; fixerBrief?: string | null }]; result: Guarded<{ tester: AgentView | null; fixer: AgentView | null } | { note: string }> };
  // The testing agent alone, to draw up a task's suite; only its writes change the suite. reused: the task's open testing
  // agent got the request instead of a new one starting.
  'testing:agent-start': { args: [request: { tabId: TabId; root?: string | null; taskId: string; prompt: string }]; result: Guarded<{ agent: AgentView; reused: boolean; updatedSkill: boolean } | { note: string }> };
  // Edit scenarios: the task's own criteria file opened in her default editor; main works out the path from the task.
  'testing:open-criteria': { args: [request: { tabId: TabId; root?: string | null }]; result: Guarded<{ ok: true } | { note: string }> };
  // The lanes' read model: every loop or draft main knows with an open agent or a running queue, plus the ones this
  // window shows. Main steps every queue itself; this never writes.
  'testing:loops': { args: [request: { known?: { root: string; taskId: string }[] }]; result: Guarded<{ loops: LoopFacts[] }> };
  // Her message (or Petal's follow-up, with its lane event) to one agent: pasted when its claude is ready, resumed first
  // when none runs it. Refused while a prompt on its screen waits on her.
  'testing:agent-send': { args: [request: { root: string; sessionId: string; text: string; event?: string }]; result: Guarded<{ outcome: AgentSendOutcome } | { note: string }> };
  // Open terminal: resumes an ended agent into the asking window with no message; hostTabId once its terminal is open here.
  'testing:agent-open': { args: [request: { root: string; sessionId: string }]; result: Guarded<{ agent: AgentView } | { note: string }> };
  // Looks right: the go-ahead goes to the task's testing agent and the names she approved are saved with its loop.
  'testing:scenarios-approve': { args: [request: { root: string; taskId: string; names: string[] }]; result: Guarded<{ outcome: AgentSendOutcome } | { note: string }> };
  // Send to bug fix agent: the failure joins the task's bug queue, else the task's bug fix agent starts on it.
  'testing:send-bug': { args: [request: { tabId: TabId; root?: string | null; taskId: string; bug: SentBug }]; result: Guarded<{ outcome: SendBugOutcome; fixer: AgentView } | { note: string }> };
  // Stop: the loop stops stepping now; each running agent gets Esc, then the stop message once idle.
  'testing:loop-stop': { args: [request: { root: string; taskId: string }]; result: Guarded<{ ok: true } | { note: string }> };
  // An OS notification for the loop, shown only while no Petal window is focused; a click shows that tab.
  'testing:notify': { args: [request: { title: string; body: string; tabId?: string | null }]; result: Guarded<{ shown: boolean }> };
  'testing:agent-log': { args: [request: { tabId: TabId; root?: string | null; sessionId: string }]; result: Guarded<AgentLog | { note: string }> };
  // Close agents: each of the task's open agents closed through the Sessions panel's Close, its terminal closed, its
  // record marked closed, and the loop marked stopped.
  'testing:close-agents': { args: [request: { tabId: TabId; root?: string | null; taskId: string }]; result: Guarded<{ closed: AgentCloseResult[] } | { note: string }> };
  // A task's suite: saved from the editor, seeded from the project's commands, or a change Claude made undone.
  'testing:save-suite': { args: [request: { tabId: TabId; root?: string | null; suite: RepoSuite | { stages: [] } }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:seed-suite': { args: [request: { tabId: TabId; root?: string | null }]; result: Guarded<{ ok: true } | { note: string }> };
  // The test lock: on or off for the project, and a restored-file flag dismissed for a task. Agent names per project.
  'testing:lock': { args: [request: { tabId: TabId; root?: string | null; on: boolean }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:lock-dismiss': { args: [request: { tabId: TabId; root?: string | null }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:lock-resolve': { args: [request: { tabId: TabId; root?: string | null; path: string; keep: boolean }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:agent-name': { args: [request: { tabId: TabId; root?: string | null; role: AgentRole; name: string }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:manual-result': { args: [request: { tabId: TabId; root?: string | null; name: string; status: ManualStatus; result: string }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:undo-suite': { args: [request: { tabId: TabId; root?: string | null }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:run': { args: [request: RunRequest]; result: Guarded<RunReply> };
  'testing:run-scenarios': { args: [request: ScenarioRunRequest]; result: Guarded<RunReply> };
  'testing:stop': { args: [request: { runId: string }]; result: Guarded<{ ok: true }> };
  // Trust: one failing test rerun with no agent (same confirm as a run), a test file or trace opened in her editor, a
  // run's changed test files, a test quarantined or let back in, this commit signed off, and tests moved into the repo.
  'testing:rerun-test': { args: [request: { tabId: TabId; root?: string | null; taskId?: string | null; stageId: string; test: RerunTest; confirmed?: boolean }]; result: Guarded<RunReply> };
  'testing:open-file': { args: [request: { tabId: TabId; root?: string | null; file: string; line?: number | null }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:run-diff': { args: [request: { tabId: TabId; root?: string | null; runId: string }]; result: Guarded<{ files: TestFileChange[] } | { note: string }> };
  'testing:export-run': { args: [request: { tabId: TabId; root?: string | null; runId: string }]; result: Guarded<{ files: string[] } | { canceled: true } | { note: string }> }; // JUnit XML and Petal JSON
  'testing:quarantine': { args: [request: { tabId: TabId; root?: string | null; key: string; on: boolean; reason?: string; days?: number }]; result: Guarded<{ ok: true } | { note: string }> };
  'testing:sign-off': { args: [request: { tabId: TabId; root?: string | null; taskId?: string | null; confirmed?: string[] }]; result: Guarded<{ signOff: SignOff } | { note: string; confirm?: SignOffConfirm[] }> };
  'testing:move-tests': { args: [request: { tabId: TabId; root?: string | null; confirmed: boolean }]; result: Guarded<MovePlan | { moved: number; skipped: string[] } | { note: string }> };
  // The factory: global (Claude folder) and the active tab's project; repo is the one the view showed.
  'factory:get': { args: []; result: Guarded<FactoryState> };
  'factory:save': { args: [request: { scope: FactoryScope; repo: string | null; factory: Factory }]; result: Guarded<FactoryState> };
  'factory:use-global': { args: [request: { repo: string }]; result: Guarded<FactoryState> };
  'factory:jobs': { args: []; result: Guarded<JobsView> };
  'factory:job-action': { args: [request: { repo: string; id: string; action: JobAction; note?: string }]; result: Guarded<{ takeOver: string | null }> };
  'factory:ship-mode': { args: [request: { repo: string; mode: ShipMode }]; result: Guarded<JobsView> };
  'factory:seen': { args: [request: { repo: string }]; result: Guarded<JobsView> };

  'history:list': { args: []; result: Guarded<HistoryList> };
  'history:search': { args: [request: { query: string }]; result: Guarded<HistorySearchResult> }; // her prompts and Claude's replies, not just titles
  'history:past-summary': { args: []; result: Guarded<PastSessionsSummary> }; // the setup guide's import card
  'history:pick-up': { args: []; result: Guarded<PickUpSession[]> }; // the launch card's last sessions, none in snapshot runs
  'history:conversation': { args: [request: { sessionId: string; before?: number }]; result: Guarded<ConversationPage> };
  // background: open it in a tab that isn't shown (a reply from History's preview).
  'history:resume': { args: [request: { sessionId: string; confirmFork: boolean; background?: boolean }]; result: Guarded<ResumeResult> };
  'history:send': { args: [request: { sessionId: string }]; result: Guarded<SendResult> };
  'history:tidy': { args: []; result: Guarded<PassResult> };
  'history:tag-add': { args: [request: { sessionId: string; name: string }]; result: Guarded<Ok> };
  'history:tag-remove': { args: [request: { sessionId: string; name: string }]; result: Guarded<Ok> };
  'history:tag-delete': { args: [request: { name: string }]; result: Guarded<Ok> };
  'history:tag-rename': { args: [request: { from: string; to: string }]; result: Guarded<Ok> };
  // Her private notes for one Claude session; read and written only by Petal.
  'notes:get': { args: [request: { sessionId: string }]; result: Guarded<{ text: string; prs: Record<string, PrNotes> }> }; // prs: its PR notes, by url
  'notes:save': { args: [request: { sessionId: string; text: string }]; result: Guarded<SaveResult> };

  'flow:get': { args: [request: { target: FlowTarget }]; result: Guarded<FlowView | null> };
  'flow:create': { args: [request: { target: FlowTarget }]; result: Guarded<(StoredFlow & { stale: false }) | null> };
  'flow:mermaid': { args: [request: FlowExportRequest]; result: Guarded<MermaidResult | null> };
  'flow:copy-mermaid': { args: [request: FlowExportRequest]; result: Guarded<{ ok: boolean }> };
  'flow:save-mermaid': { args: [request: FlowExportRequest]; result: Guarded<{ ok: boolean; canceled?: true; filePath?: string }> };

  'repos:list': { args: [request: { tabId: TabId }]; result: Guarded<ReposList> };
  'repos:open': { args: [request: { tabId: TabId; path?: string; target?: RepoStartTarget }]; result: Guarded<RepoOpenResult> }; // path: an indexed repo; target: any palette row
  'repos:start': { args: [request: { tabId: TabId; target: RepoStartTarget; agent?: string | null; worktree?: string | null; askBefore?: string }]; result: Guarded<RepoStartResult> }; // worktree: a name ('' picks one), null for the folder itself; askBefore: shared/permission-mode.ts
  'repos:agents': { args: []; result: Guarded<{ name: string; description: string }[]> }; // ~/.claude/agents, for Start as
  // Follow a session Petal did not start, read-only, in this window's reader; updates arrive on follow:update.
  'follow:start': { args: [request: { sessionId: string }]; result: Guarded<{ ok: true } | { note: string }> };

  // The reply box's send: answered, so a send that never reached the pty can be taken back.
  'pty:paste': { args: [request: { tabId: TabId; data: string }]; result: Guarded<{ sent: boolean }> };
  // A message to other sessions in this window (mentions, Board's Message…, a reply's To line); main wraps and pastes it.
  'mentions:send': { args: [request: { from: TabId | null; to: TabId[]; text: string; asking: TabId[] }]; result: Guarded<{ deliveries: Delivery[] }> };
  // An image pasted into the reply box, saved as a PNG; Claude reads it by the returned path.
  'paste:save-image': { args: [request: { bytes: Uint8Array }]; result: Guarded<{ file: string }> };
  // An image path in one of her messages, as a data URL; prompt is the text that names it.
  'paste:image': { args: [request: { file: string; prompt: string }]; result: Guarded<PromptImage> };
  // Every recorded event, newest first; the Board's "Since you last looked" line reads it.
  'activity:list': { args: []; result: Guarded<ActivityEvent[]> };
  // The Board's Tasks: the tab's project list, and one change to it (giving a task returns the brief to send).
  'tasks:get': { args: [request: { tabId: TabId }]; result: Guarded<TasksView> };
  'tasks:change': { args: [request: { tabId: TabId; op: TaskOp }]; result: Guarded<TaskChangeResult> };
  // Every live session's repo, branch, task and file clashes.
  'coord:get': { args: []; result: Guarded<CoordView> };
  // A picture a reply names (main/reply-image.ts checks each): why it isn't shown, Show in Finder, Open in its default app.
  'reply-image:status': { args: [request: { path: string; cwd: string | null }]; result: Guarded<ReplyImageStatus> };
  'reply-image:reveal': { args: [request: { path: string; cwd: string | null }]; result: Guarded<{ ok: boolean }> };
  'reply-image:open': { args: [request: { path: string; cwd: string | null }]; result: Guarded<{ ok: boolean }> };
  // A reply's file row (main/reply-files.ts checks each path against what the session's transcript wrote).
  'reply-files:open': { args: [request: { source: ReviewSource; file: string }]; result: Guarded<ReplyFileAction> };
  'reply-files:reveal': { args: [request: { source: ReviewSource; file: string }]; result: Guarded<ReplyFileAction> };
  'reply-files:read': { args: [request: { source: ReviewSource; file: string }]; result: Guarded<ReplyFileRead> };
  'reply-files:save-copies': { args: [request: { source: ReviewSource; match: ReplyMatch }]; result: Guarded<PutBackCopies> };
  'reply-files:show-copies': { args: [request: { folder: string }]; result: Guarded<ReplyFileAction> };
  'reply-files:put-back-plan': { args: [request: { source: ReviewSource; match: ReplyMatch }]; result: Guarded<PutBackPlan> };
  'reply-files:put-back': { args: [request: { source: ReviewSource; match: ReplyMatch; files: string[] }]; result: Guarded<PutBackDone | { refused: string }> };
  // Code review. summary: which turns changed code, so the reader and History know where a Code review tab goes.
  'code-review:summary': { args: [request: { source: ReviewSource }]; result: Guarded<SessionSummary> };
  // One turn's function cards, cached answers and token estimate, loaded only when she opens its Code review tab.
  'code-review:turn': { args: [request: { source: ReviewSource; turnId: string }]; result: Guarded<TurnReview> };
  // The Board's roll-up: main maps the task to its sessions, since the renderer never names folders or logs.
  'code-review:task': { args: [request: { sessionId: string; taskId: string }]; result: Guarded<TaskReview> };
  // Runs the headless reviewer on her click; main owns the claude process and resolves when the run ends.
  'code-review:explain': { args: [request: { targets: ExplainTarget[] }]; result: Guarded<ExplainResult> };
  // Cancel: stops the running reviewer and anything queued behind it.
  'code-review:cancel': { args: []; result: Guarded<Ok> };
}

// What the renderer reports once its terminal is up; logged by snapshot runs only.
export type RendererInfo = Record<string, unknown>;

// renderer -> main, fire and forget: ipcRenderer.send / ipcMain.on.
export interface SendChannels {
  // startClaude: type `claude` once the shell is ready, if Claude Code is installed (Add Session, ⌘T, +).
  'pty:start': [request: { tabId: TabId; startClaude?: boolean } & TermSize];
  'pty:write': [request: { tabId: TabId; data: string }];
  'pty:resize': [request: { tabId: TabId } & TermSize];
  'pty:close': [request: { tabId: TabId }];
  'tab:activate': [request: { tabId: TabId }];
  'tab:start-claude': [request: { tabId: TabId; prompt: string }];
  'reader:pick-session': [request: { tabId: TabId; sessionId: string }]; // her answer to "which log is this tab's"
  // A structured choice; main turns it into keystrokes, so the renderer never sends raw keys here.
  'prompt:answer': [request: PromptAnswerRequest];
  'link:open': [url: string];
  'renderer:ready': [info: RendererInfo];
  // This window's tabs as needsYou() reads them; main merges every window's report into one lane.
  'waiting:report': [signals: SessionSignals[]];
  'waiting:hidden': [sessionIds: string[]]; // outside sessions this window stopped following: never badged or notified
  'look:theme': [id: string];
  'look:reading': [id: string];
  'look:cat': [id: string];
  'look:scene': [id: string];
  'testing:agent-pasted': [reply: { requestId: number; outcome: AgentPasteOutcome }]; // the answer to testing:agent-paste
  'testing:agent-asking': [report: { tabIds: TabId[] }]; // this window's agent terminals with a prompt on screen now
  'follow:stop': [];
}

// main -> renderer: webContents.send / ipcRenderer.on. void = no payload.
export interface EventChannels {
  'theme:changed': Theme;
  'cat:changed': string;
  'scene:changed': string;
  'reading:changed': string;
  'pty:data': { tabId: TabId; data: string };
  'reader:replies': TabReaderUpdate;
  'follow:update': { sessionId: string; live: boolean; update: ReaderUpdate }; // the session this window follows read-only
  'follow:open': { sessionId: string; title: string; hideTerminal: boolean } | { note: string }; // a petal://follow link from a terminal
  'tab:closed': { tabId: TabId };
  'tab:label': { tabId: TabId; label: string }; // its session got a (new) title after the last reader update
  'session:titles': void; // some open session's title changed; History re-lists
  // main picks the id, so its pending command reaches this tab. agent: a Testing agent's terminal, kept out of the tab bar.
  'tabs:new': { background: boolean; tabId: TabId; agent?: boolean };
  'tabs:new-session': void; // ⌘T: a tab meant for Claude, so her limit applies
  'tabs:close-active': void;
  'tabs:cycle': number;
  'tabs:go': number; // ⌘1–8 by index; -1 is ⌘9, the last tab
  'tabs:activate': { tabId: TabId };
  'layout:toggle': void;
  'history:toggle': void;
  'reader:find': void; // ⌘F: the find bar over the reader
  'board:toggle': void; // ⌘⇧O: the Sessions board
  'focus:toggle': void; // ⌘⇧F: only the reply, full window
  'headers:toggle': void; // ⌘⇧H: the dock and reader header folded to a thin strip
  'text-size:step': TextStep; // ⌘= bigger, ⌘- smaller, ⌘0 actual size
  'text-size:changed': Config['text']; // saved in any window; every window follows
  'advanced:changed': boolean; // Customize › Advanced switched in any window; every window follows
  'calm:changed': Config['calm']; // Customize › Look calm switches saved in any window; every window follows
  'claude:stop': void; // ⌘.: Esc to the active tab's working Claude
  'history:conclusions': void; // a session's conclusion changed since History last listed it
  'customize:open': void;
  'get-started:open': void; // snapshot runs only
  'pet-guide:open': void; // Help › Get started
  'claude-folder:changed': boolean; // reading ~/.claude allowed or not
  'colour-key:open': void;
  'shortcuts:toggle': void; // ⌘/ and Help › Keyboard Shortcuts
  'repos:palette': void;
  'library:changed': void; // a run added or updated notes
  'research:changed': void; // a research file was written
  'lessons:changed': void; // a run kept new lessons
  'conclusion:info-changed': { sessionId: string }; // the Library started or finished reading that session
  'library:backfill': BackfillState; // reading past sessions moved on
  'testing:run-update': { root: string; run: PipelineRun }; // a stage started or finished
  'testing:show-tab': { tabId: string }; // a loop notification was clicked
  // Main asks the window holding an agent's terminal to paste through the reply box's path, which refuses while a prompt
  // waits on her; the window answers with testing:agent-pasted.
  'testing:agent-paste': { requestId: number; tabId: TabId; text: string };
  'update:ready': { version: string };
  'update:note': UpdateNote;
  'agents:timeline': TimelineUpdate & { agentId: string };
  'waiting:lane': Need[]; // every window's waiting sessions, ranked; the lane, card status and dock count read it
  'waiting:open': Need; // a waiting notification was clicked: show that session (and child)
  'waiting:next': void; // Shell › Go to Next Waiting
  'activity:changed': void; // the activity feed gained or changed an event
  'factory:jobs-changed': void; // a factory job moved; Factory › Jobs, the Board and the Waiting lane re-read
  'coord:update': CoordView; // a session's task, branch or file clashes changed
  'code-review:changed': { sessionId: string }; // answers landed or a run started or ended, so open views repaint
}

export type InvokeChannel = keyof InvokeChannels;
export type SendChannel = keyof SendChannels;
export type EventChannel = keyof EventChannels;
export type InvokeArgs<C extends InvokeChannel> = InvokeChannels[C]['args'];
export type InvokeResult<C extends InvokeChannel> = InvokeChannels[C]['result'];
// Payload as a rest tuple, so events with no payload take no argument.
export type EventArgs<C extends EventChannel> = EventChannels[C] extends void ? [] : [payload: EventChannels[C]];

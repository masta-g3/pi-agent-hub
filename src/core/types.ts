export type SessionStatus = "starting" | "running" | "waiting" | "idle" | "error" | "stopped";
export type SessionBucket = "backlog" | "archived";
export type SessionClosure = "done" | "abandoned";

export type ActiveThemeToken = "accent" | "success" | "warning" | "error" | "muted" | "dim" | "text" | "border" | "statusLineBg" | "selectedBg";

export interface ActiveThemeSnapshot {
  name?: string;
  sourcePath?: string;
  tokens?: Partial<Record<ActiveThemeToken, string | number>>;
}

export interface WorkflowStep {
  id: string;
  short: string;
  label?: string;
}

export interface WorkflowModeDisplay {
  id: string;
  short: string;
  label?: string;
  detail?: string;
}

export interface WorkflowSnapshot {
  steps: WorkflowStep[];
  activeIndex: number;
  currentStepComplete?: boolean;
  ticketId?: string;
  /** Producer-owned card lens; retained with the base workflow so stopped sessions keep their card. */
  lens?: WorkflowLens;
  updatedAt: number;
}

export type WorkflowLensState = "done" | "active" | "pending" | "attention" | "skipped";

export interface WorkflowLensCount { completed: number; total: number }

/** A node of the active step: `progress` is its own count, and a gate is a check that ends the step. */
export interface WorkflowLensStage { label: string; state: "done" | "active" | "pending"; progress?: WorkflowLensCount; gate?: true }

/** One ticket of an orchestrator's run: its producer state, step short, and when it entered them. */
export interface WorkflowLensRunTicket {
  id: string;
  title?: string;
  state: "queued" | "running" | "gated" | "parked" | "committed";
  step?: string;
  since: number;
  blocker?: string;
  commit?: string;
}

/** An orchestrator's run: one node per ticket in call order, and the pull request as a last gate node. */
export interface WorkflowLensRun {
  label: string;
  nodes: { label: string; state: "done" | "active" | "pending" | "attention"; gate?: true }[];
  /** The tickets in call order, when the producer sends them. */
  tickets?: WorkflowLensRunTicket[];
  pr?: { label: string; state?: "open" | "checks-failed" | "merged" };
  /** The producer's step shorts in workflow order, from its entry's `steps`; Hub keeps no list of its own. */
  stepOrder?: string[];
}

/** What the active step is doing, its nodes, and one list; every field is optional and step-agnostic. */
export interface WorkflowLens {
  doing?: string;
  stages?: WorkflowLensStage[];
  progress?: { completed: number; total: number; unit?: string };
  pass?: number;
  /** Extra counts shown after the progress count on WHERE, such as `2 running · 1 parked`. */
  summary?: string;
  /** `progress` counts the whole list, hidden items included, for its head meter. */
  list?: { label: string; head?: string; items: { state: WorkflowLensState; text: string }[]; before: number; after: number; progress?: WorkflowLensCount };
  /** Drawn as a stepper under its own label; WHERE then keeps only the count. */
  run?: WorkflowLensRun;
}

/** The run's scope, independent of the parent's current workflow position or linked ticket. */
export interface SessionOrchestration {
  ticketIds: string[];
  goal?: string;
}

export interface WorkflowActivityDisplay {
  id: string;
  label: string;
  pass?: number;
}

export interface WorkflowRuntimeSnapshot extends WorkflowSnapshot {
  activeMode?: WorkflowModeDisplay;
  activity?: WorkflowActivityDisplay;
}

/** One tool call an agent made: the tool's name and a short argument, never its output. */
export interface SessionAction {
  tool: string;
  detail?: string;
  /** A shell command whose whole text does not read at a glance, so `detail` says little about it. */
  script?: true;
  at: number;
}

/** What a session is doing right now and did last; transient heartbeat data, never persisted. */
export interface SessionActivity {
  current?: SessionAction;
  recent?: SessionAction[];
  /** Tool calls started in the current or last agent run. */
  calls?: number;
  /** When something last happened: a call started or ended, a message was recorded or its text was written. Never a heartbeat's own time. */
  eventAt?: number;
  /** The running compaction, else how the last one in this Pi process ended. */
  compaction?: SessionCompaction;
}

/** A context compaction; `at` is when this phase began. Sizes are tokens: `after` is Pi's estimate, known only for Hub's own Compact. */
export interface SessionCompaction {
  phase: "running" | "done" | "cancelled" | "failed";
  at: number;
  before?: number;
  after?: number;
  error?: string;
}

/** The producer's goal for the session. */
export interface SessionProgress {
  goal: string;
  updatedAt: number;
}

export type SessionAttentionKind = "ready" | "question" | "blocked";

export interface SessionAttention {
  requestId?: string;
  kind: SessionAttentionKind;
  text: string;
  /** The producer's one-line name for the request, for list rows; `text` stays the whole request. */
  title?: string;
  recommendation?: string;
  /** A handoff's suggested answer in the user's own words; Reply can start with it. */
  reply?: string;
  artifact?: string;
}

/**
 * The user's deferral of one exact producer request in one Pi conversation, until a finite time. `revision` is new for
 * every snooze, so a stale wake or re-snooze cannot act on a later one with the same deadline.
 */
export interface SessionSnooze {
  piSessionId: string;
  requestId: string;
  revision: string;
  until: number;
}

export type WorktreeLifecycleState = "active" | "awaiting-merge" | "cleanup-pending" | "check-needed" | "cleaned";
export type WorktreeLifecycleOutcome = "merged" | "discarded";

export interface WorktreeLifecycleRepository {
  sourcePath: string;
  worktreePath: string;
  branch: string;
  role: "primary" | "additional";
  state: WorktreeLifecycleState;
  outcome?: WorktreeLifecycleOutcome;
  verifiedAt?: number;
  issue?: string;
  branchDeleted?: boolean;
}

export interface WorktreeLifecycleSnapshot {
  version: 1;
  recordId: string;
  producer: string;
  revision: number;
  updatedAt: number;
  cleared?: true;
  repositories?: WorktreeLifecycleRepository[];
}

export interface PiAgentHubContextV1 {
  version: 1;
  updatedAt: number;
  ticket?: {
    id: string;
    subtitle?: string;
    description?: string;
  };
  attention?: SessionAttention;
  progress?: SessionProgress;
  worktree?: WorktreeLifecycleSnapshot;
  /** What the producer says is left to do after its work, such as a merge; Hub gives the labels no meaning. */
  remaining?: RemainingItem[];
}

export interface RemainingItem { label: string; detail?: string }

export interface ManagedWorktree {
  path: string;
  repoRoot: string;
  branch: string;
  baseBranch: string;
  role: "primary" | "additional";
}

export interface ManagedSession {
  id: string;
  title: string;
  cwd: string;
  additionalCwds?: string[];
  workspaceInstructions?: string;
  workspaceCwd?: string;
  group: string;
  tmuxSession: string;
  status: SessionStatus;
  sessionFile?: string;
  /** Independent parent; the link is valid only while both Pi identities still match. */
  forkOrigin?: { sourceId: string; sourcePiSessionId: string; entryId: string; piSessionId: string; submissionId: string };
  /** The published file must still be the one Pi will resume, not a replacement at the same path. */
  forkFile?: { device: string; inode: string };
  /** Not resumable until the published file has been verified under the registry lock. */
  pendingFork?: { file: string; piSessionId: string; device: string; inode: string; ownerPid?: number; published?: true };
  piSessionId?: string;
  acknowledgedAt?: number;
  /** Producer request the user explicitly marked read; open questions and blockers stay visible until then. */
  dismissedRequestId?: string;
  /** Deferral of the current request; kept past its deadline until that request is replaced, read or closed. */
  snooze?: SessionSnooze;
  lastActivityAt?: number;
  /** Set on create/fork; removed by the user's first open, pin focus, answer, or send, never by agent activity. */
  unopened?: true;
  order?: number;
  bucket?: SessionBucket;
  bucketChangedAt?: number;
  /** Explicit user decision that this parent is finished; independent of runtime and workflow. */
  closure?: SessionClosure;
  createdAt: number;
  updatedAt: number;
  error?: string;
  enabledMcpServers?: string[];
  kind?: "main" | "subagent";
  parentId?: string;
  agentName?: string;
  /** The agent definition a helper runs, such as `code-critic`; its name can be another. */
  agentType?: string;
  taskPreview?: string;
  resultPath?: string;
  resultSummary?: string;
  activeTheme?: ActiveThemeSnapshot;
  workflow?: WorkflowSnapshot;
  /** A producer lens published without a workflow position, such as an orchestrator's run; retained like the workflow. */
  lens?: WorkflowLens;
  /** Tickets of the orchestration run this session publishes; retained like the lens. */
  orchestration?: SessionOrchestration;
  worktreePath?: string;
  worktreeRepoRoot?: string;
  worktreeBranch?: string;
  worktreeBaseBranch?: string;
  worktreeOwnedByHub?: boolean;
  worktrees?: ManagedWorktree[];
  /** Last producer snapshot, or Hub-owned partial/terminal operation evidence. */
  worktreeLifecycle?: WorktreeLifecycleSnapshot;
  /** Outgoing Pi identity rejected while restart-new establishes its replacement. */
  rejectedWorktreePiSessionId?: string;
}

export type RuntimeStatusReason =
  | "tmux-missing"
  | "tmux-unknown"
  | "pi-exited"
  | "heartbeat-error"
  | "heartbeat-shutdown"
  | "heartbeat-active"
  | "heartbeat-missing"
  | "heartbeat-stale"
  | "heartbeat-unread"
  | "heartbeat-read";

export interface RuntimeStatusEvidence {
  observedAt: number;
  reason: RuntimeStatusReason;
  tmux: { state: TmuxPresence; error?: string; exitStatus?: number };
  heartbeat: {
    freshness: "fresh" | "stale" | "missing";
    state?: Heartbeat["state"];
    updatedAt?: number;
    stateSince?: number;
    message?: string;
    /** A live parent whose Pi still runs an older Hub extension. */
    olderHub?: true;
  };
  acknowledgement: { state: "unread" | "read" | "not-applicable"; acknowledgedAt?: number };
  workflow: {
    source: "fresh" | "retained" | "absent";
    activeIndex?: number;
    stepCount?: number;
    stepLabel?: string;
  };
}

export interface RuntimeSession extends ManagedSession {
  interaction?: { version: 1; instanceId: string };
  context?: PiAgentHubContextV1;
  /** From a running subagent's heartbeat; read it through `runningQuestion()`. Never persisted. */
  question?: SessionAttention;
  workflow?: WorkflowRuntimeSnapshot;
  activity?: SessionActivity;
  model?: HeartbeatModel;
  contextUsage?: ContextUsage;
  spend?: SessionSpend;
  /** From a fresh heartbeat; read it through `turnEndOf()`. Never persisted. */
  turnEnd?: TurnEnd;
  /** Helpers only: their current or last run, as Hub saw it. Never persisted. */
  lastRun?: { since: number; until?: number };
  /** Helpers only: the whole task, once their live bridge told it. Never persisted. */
  task?: string;
  /** The first line of an unread reply (`unreadReply()`), read once over the live bridge. Memory only, never persisted. */
  reply?: string;
  /**
   * A helper whose producer removed it: the controller keeps its last known row in memory, `stopped`, so its answer
   * stays readable. It is not in the registry, so nothing can act on it.
   */
  ended?: { how: HelperEnd; at: number };
  /** The nearest listed session above it, when the user removed its own parent, an ended helper, from the list. Never persisted. */
  listedUnder?: string;
  statusEvidence?: RuntimeStatusEvidence;
  /** The outstanding request is snoozed at the last refresh's clock; see `effectiveSnooze()`. Never persisted. */
  deferred?: true;
}

/** One exact ending of a helper: one that runs again has another. */
export interface HelperEnding { id: string; at: number }

export interface SessionsRegistry {
  version: 1;
  sessions: ManagedSession[];
}

export interface HeartbeatOperation {
  kind: "fork-compact";
  phase: "running" | "complete" | "error";
  id: string;
}

/** How a main session's last turn ended when it did not finish: it died on an error, or its Pi went away. Never persisted. */
export type TurnEnd =
  /** `entryId`: the failed message in Pi's branch. */
  | { kind: "failed"; reason?: string; entryId?: string }
  /** `toolCallId` names the question that was open. */
  | { kind: "interrupted"; what: "question" | "turn"; toolCallId?: string };
/** `open`: a run is not settled yet, with the question it has open. The next Pi reads it to tell that the run was cut off. */
export type SessionTurn = TurnEnd | { kind: "open"; toolCallId?: string };

export interface Heartbeat {
  /** `EXTENSION_PROTOCOL` of the Hub extension that wrote it; an extension from before it sends none. */
  extension?: number;
  /** When its Pi process started: a Pi that is still ending must not write over the one that replaced it. */
  piStartedAt?: number;
  interaction?: { version: 1; instanceId: string };
  managedSessionId: string;
  piSessionFile?: string;
  piSessionId?: string;
  cwd: string;
  state: "starting" | "running" | "waiting" | "error" | "shutdown";
  stateSince: number;
  message?: string;
  updatedAt: number;
  operation?: HeartbeatOperation;
  /** Main sessions only; absent once a turn finished. `state` never says it: an `error` there means Pi itself is gone. */
  turn?: SessionTurn;
  /** The request of a question that died with its Pi: nothing can answer it, so `context` leaves it out from then on. */
  cutOffRequest?: string;
  kind?: "main" | "subagent";
  parentId?: string;
  agentName?: string;
  agentType?: string;
  taskPreview?: string;
  resultPath?: string;
  activeTheme?: ActiveThemeSnapshot;
  piSessionName?: string;
  context?: PiAgentHubContextV1;
  /** The question a subagent waits on while it runs; `context` never holds it, so it cannot pass for a request. */
  question?: SessionAttention;
  workflow?: WorkflowRuntimeSnapshot;
  /** Lens-only producer snapshot; present only without a workflow. */
  lens?: WorkflowLens;
  orchestration?: SessionOrchestration;
  activity?: SessionActivity;
  model?: HeartbeatModel;
  contextUsage?: ContextUsage;
  spend?: SessionSpend;
}

export type HelperEnd = "finished" | "failed" | "stopped";

/** What a helper's producer says it used in all, in US dollars and tokens; Hub counts nothing itself and never persists it. */
export interface SessionSpend { cost?: number; tokens?: number }

/** The session's live model selection, as Pi reports it; never persisted. */
export interface HeartbeatModel {
  provider: string;
  id: string;
  thinking?: string;
}

/** How full the model's context window is, as Pi estimates it; never persisted. */
export interface ContextUsage {
  /** Absent right after a compaction Pi cannot size yet. */
  tokens?: number;
  window: number;
  /** No response since the last compaction: `tokens`, when present, is an estimate. */
  afterCompaction?: true;
}

export type TmuxPresence = "present" | "missing" | "unknown";

/** One tick's tmux observation of a session; `exitStatus` is set while the launch wrapper keeps a failed Pi's pane. */
export interface TmuxPresenceResult {
  presence: TmuxPresence;
  error?: string;
  exitStatus?: number;
  /** The session's raw `@pi_hub_needs` value; absent when unset. Not status evidence. */
  attentionOption?: string;
}

export interface StatusInput {
  session: ManagedSession;
  tmux: TmuxPresenceResult;
  heartbeat?: Heartbeat;
  now: number;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
}

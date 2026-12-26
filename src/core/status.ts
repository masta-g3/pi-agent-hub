import { nextUpdatedAt } from "./session-version.js";
import { EXTENSION_PROTOCOL } from "./heartbeat.js";
export { readHeartbeat } from "./heartbeat.js";
import type { ManagedSession, SessionStatus, Heartbeat, RuntimeStatusEvidence, RuntimeStatusReason, StatusInput, WorkflowSnapshot } from "./types.js";

export const HEARTBEAT_INTERVAL_MS = 15_000;
export const HEARTBEAT_STALE_MS = 60_000;

export interface ComputedStatus {
  status: SessionStatus;
  error?: string;
}

export interface StatusDecision extends ComputedStatus {
  evidence: RuntimeStatusEvidence;
}

export function computeStatus(input: StatusInput): StatusDecision {
  const { session, tmux, heartbeat, now } = input;
  const decision = (status: SessionStatus, reason: RuntimeStatusReason, error?: string): StatusDecision => ({
    status,
    ...(error ? { error } : {}),
    evidence: statusEvidence(input, reason),
  });

  // A failed query says nothing about the session: the last applied state stands.
  if (tmux.presence === "unknown") return decision(session.status, "tmux-unknown", session.error);
  // Quit, reboot or kill: nothing failed that Restart cannot continue.
  if (tmux.presence === "missing") return decision("stopped", "tmux-missing");
  // The launch wrapper keeps the pane of a Pi that exited non-zero and records its status.
  if (tmux.exitStatus !== undefined) return decision("error", "pi-exited", `Pi exited with status ${tmux.exitStatus}`);

  // With the pane alive and no fresh word from Pi, its last state stands; a row last stopped is starting again.
  const lastKnown = (reason: RuntimeStatusReason): StatusDecision => session.status === "stopped"
    ? decision("starting", reason)
    : decision(session.status, reason, session.status === "error" ? session.error : undefined);

  if (!heartbeat) return lastKnown("heartbeat-missing");
  if (heartbeat.state === "shutdown") return decision("stopped", "heartbeat-shutdown");
  // An old error heartbeat must not fail a restarted Pi that has not reported yet.
  if (now - heartbeat.updatedAt > HEARTBEAT_STALE_MS) return lastKnown("heartbeat-stale");
  if (heartbeat.state === "error") return decision("error", "heartbeat-error", heartbeat.message ?? "Pi session reported an error");
  if (heartbeat.state === "running" || heartbeat.state === "starting") return decision("running", "heartbeat-active");

  const lastAgentEnd = heartbeat.stateSince;
  if (!session.acknowledgedAt || session.acknowledgedAt < lastAgentEnd) return decision("waiting", "heartbeat-unread");
  return decision("idle", "heartbeat-read");
}

function statusEvidence(input: StatusInput, reason: RuntimeStatusReason): RuntimeStatusEvidence {
  const { session, tmux, heartbeat, now } = input;
  const stale = heartbeat ? now - heartbeat.updatedAt > HEARTBEAT_STALE_MS : false;
  const heartbeatEvidence: RuntimeStatusEvidence["heartbeat"] = heartbeat ? {
    freshness: stale ? "stale" : "fresh",
    state: heartbeat.state,
    updatedAt: heartbeat.updatedAt,
    stateSince: heartbeat.stateSince,
    ...(heartbeat.message ? { message: heartbeat.message } : {}),
    // A helper's heartbeat is its producer's, so it says nothing about Hub's extension.
    ...(!stale && heartbeat.state !== "shutdown" && session.kind !== "subagent" && heartbeat.kind !== "subagent" && (heartbeat.extension ?? 0) < EXTENSION_PROTOCOL ? { olderHub: true as const } : {}),
  } : { freshness: "missing" };
  const kept = reason === "heartbeat-missing" || reason === "heartbeat-stale";
  const readState = reason === "heartbeat-unread" || (kept && session.status === "waiting")
    ? "unread"
    : reason === "heartbeat-read" || (kept && session.status === "idle")
      ? "read"
      : "not-applicable";
  return {
    observedAt: now,
    reason,
    tmux: {
      state: tmux.presence,
      ...(tmux.error ? { error: tmux.error } : {}),
      ...(tmux.exitStatus !== undefined ? { exitStatus: tmux.exitStatus } : {}),
    },
    heartbeat: heartbeatEvidence,
    acknowledgement: {
      state: readState,
      ...(session.acknowledgedAt !== undefined ? { acknowledgedAt: session.acknowledgedAt } : {}),
    },
    workflow: workflowEvidence(session.workflow, heartbeat, now),
  };
}

function workflowEvidence(sessionWorkflow: WorkflowSnapshot | undefined, heartbeat: Heartbeat | undefined, now: number): RuntimeStatusEvidence["workflow"] {
  const heartbeatFresh = Boolean(heartbeat && heartbeat.state !== "shutdown" && now - heartbeat.updatedAt <= HEARTBEAT_STALE_MS);
  const workflow = heartbeatFresh ? heartbeat?.workflow : sessionWorkflow;
  const source = heartbeatFresh && heartbeat?.workflow ? "fresh" : !heartbeatFresh && sessionWorkflow ? "retained" : "absent";
  if (!workflow || source === "absent") return { source: "absent" };
  const active = workflow.steps[workflow.activeIndex];
  return {
    source,
    activeIndex: workflow.activeIndex,
    stepCount: workflow.steps.length,
    ...(active ? { stepLabel: active.label ?? active.id } : {}),
  };
}

export function applyComputedStatus(session: ManagedSession, computed: ComputedStatus, now = Date.now(), heartbeat?: Heartbeat): ManagedSession {
  return updateSession(session, {
    status: computed.status,
    error: computed.error,
    sessionFile: heartbeat?.piSessionFile ?? session.sessionFile,
    piSessionId: heartbeat?.piSessionId ?? session.piSessionId,
    // Shutdown is not activity: a restart must not outdate the resumed conversation's own time.
    lastActivityAt: latestActivityAt(session.lastActivityAt, heartbeat?.state === "shutdown" ? undefined : heartbeat?.stateSince),
    kind: heartbeat?.kind ?? session.kind,
    parentId: heartbeat?.parentId ?? session.parentId,
    agentName: heartbeat?.agentName ?? session.agentName,
    ...(heartbeat?.agentType ?? session.agentType ? { agentType: heartbeat?.agentType ?? session.agentType } : {}),
    taskPreview: heartbeat?.taskPreview ?? session.taskPreview,
    resultPath: heartbeat?.resultPath ?? session.resultPath,
    activeTheme: isFreshHeartbeat(heartbeat, now) ? heartbeat.activeTheme : undefined,
    workflow: isFreshHeartbeat(heartbeat, now) ? retainedWorkflow(heartbeat.workflow) : session.workflow,
    lens: isFreshHeartbeat(heartbeat, now) ? heartbeat.lens : session.lens,
    orchestration: isFreshHeartbeat(heartbeat, now) ? heartbeat.orchestration : session.orchestration,
  }, now);
}

// Attach, pin focus, and sends count as activity so recency ordering reflects the user's own interaction.
export function markInteracted(session: ManagedSession, now = Date.now()): ManagedSession {
  return updateSession(session, { unopened: undefined, lastActivityAt: latestActivityAt(session.lastActivityAt, now) }, now);
}

export function markAcknowledged(session: ManagedSession, now = Date.now(), allowIdleRequest = false, dismissedRequestId?: string): ManagedSession {
  if (session.status !== "waiting" && !(allowIdleRequest && session.status === "idle")) return session;
  return updateSession(session, {
    acknowledgedAt: now,
    status: session.status === "waiting" ? "idle" : session.status,
    ...(dismissedRequestId ? { dismissedRequestId } : {}),
    // Reading a snoozed request ends its snooze.
    ...(dismissedRequestId && session.snooze?.requestId === dismissedRequestId ? { snooze: undefined } : {}),
  }, now);
}

function updateSession(session: ManagedSession, changes: Partial<ManagedSession>, now: number): ManagedSession {
  const next = { ...session, ...changes };
  if (sessionStateKey(session) === sessionStateKey(next)) return session;
  return { ...next, updatedAt: nextUpdatedAt(session.updatedAt, now) };
}

function sessionStateKey(session: ManagedSession): string {
  const { updatedAt: _updatedAt, ...state } = session;
  return JSON.stringify(state);
}

function latestActivityAt(current: number | undefined, heartbeatStateSince: number | undefined): number | undefined {
  if (heartbeatStateSince === undefined) return current;
  return Math.max(current ?? heartbeatStateSince, heartbeatStateSince);
}

export function isFreshHeartbeat(heartbeat: Heartbeat | undefined, now: number): heartbeat is Heartbeat {
  return Boolean(heartbeat && heartbeat.state !== "shutdown" && now - heartbeat.updatedAt <= HEARTBEAT_STALE_MS);
}

function retainedWorkflow(workflow: Heartbeat["workflow"]): ManagedSession["workflow"] {
  if (!workflow) return undefined;
  const { activeMode: _activeMode, ...snapshot } = workflow;
  return snapshot;
}

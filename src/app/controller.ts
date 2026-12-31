import { unfinishedTurn } from "../core/turn.js";
import { randomUUID } from "node:crypto";
import { isErrno } from "../core/atomic-json.js";
import { removeMultiRepoWorkspace } from "../core/multi-repo.js";
import { usageDir } from "../core/paths.js";
import { readUsageDir, type UsageData, type UsageCache } from "../core/usage.js";
import { usageProjectNames } from "../core/usage-projects.js";
import { loadRegistry, normalizeGroup, readRegistry, renameGroup as renameRegistryGroup, updateRegistry, withRegistryLock } from "../core/registry.js";
import { nextUpdatedAt } from "../core/session-version.js";
import { applySessionUndo, type RegistryChange, type SessionUndo } from "../core/session-undo.js";
import { ARCHIVE_PRUNE_AFTER_MS, closeBucket, moveToBucket, restoreBucket, sessionClosure, sessionSection, type SessionSection } from "../core/session-bucket.js";
import { nextOrderInGroup } from "../core/session-order.js";
import { createSessionTreeIndex, orderedSessionRows, isSubagentSession, sessionCascadeIds } from "../core/session-tree.js";
import { readPiSessionName } from "../core/pi-session-name.js";
import { effectiveSnooze, outstandingAttention, readRequestId, unreadReply, validSnooze } from "../core/unread.js";
import { applyComputedStatus, computeStatus, isFreshHeartbeat, markAcknowledged, markInteracted, readHeartbeat } from "../core/status.js";
import { KILL_BATCH, killSessionBatch, realTmuxExec, sessionPresence, sessionPresenceSnapshot, type TmuxExec, type TmuxPresence, type TmuxPresenceResult } from "../core/tmux.js";
import type { SessionsRegistry, ManagedSession, RuntimeSession, HelperEnding, PiAgentHubContextV1, SessionAttention, SessionSnooze, RuntimeStatusEvidence, SessionBucket, SessionClosure, WorkflowModeDisplay, WorktreeLifecycleSnapshot } from "../core/types.js";
import { observeSessions, type HeartbeatCache, type SessionObservation } from "./session-observation.js";
import { identifySession } from "./session-interaction.js";
import { removeSessionFiles } from "./session-lifecycle.js";
import { helperResultTime } from "./helper-result.js";

export interface SessionsSnapshot {
  registry: SessionsRegistry;
  sessions: RuntimeSession[];
  selectedId?: string;
  filter?: string;
  usage?: UsageData;
}

/** Ended helpers kept under one parent. */
const ENDED_HELPERS_MAX = 20;

/** `removed`: the user took this ending off the list. The row stays, so a refresh does not bring it back and Undo can. */
type EndedHelper = RuntimeSession & { removed?: true };

export type SyncPiNameResult =
  | { status: "synced"; name: string }
  | { status: "unavailable" }
  | { status: "unnamed" };

export class SessionsController {
  private registry: SessionsRegistry;
  private usageCache: UsageCache = new Map();
  /** Repository names already looked up for usage folders. */
  private usageProjects = new Map<string, string>();
  private usage?: UsageData;
  private heartbeatCache: HeartbeatCache = new Map();
  private sessionContexts = new Map<string, PiAgentHubContextV1>();
  /** Each running subagent's open question, from its heartbeat; kept apart from its context. */
  private questions = new Map<string, SessionAttention>();
  private interactions = new Map<string, RuntimeSession["interaction"]>();
  private workflowModes = new Map<string, WorkflowModeDisplay>();
  /** Live-only detail from fresh heartbeats: how the last turn ended, recent tool calls, the model and its context use. */
  private liveDetails = new Map<string, Pick<RuntimeSession, "turnEnd" | "activity" | "model" | "contextUsage" | "spend">>();
  /** Each helper's current or last run, from its heartbeats. */
  private helperRuns = new Map<string, NonNullable<RuntimeSession["lastRun"]>>();
  /** Each helper's whole task, once a reader's screen learned it from the live bridge. */
  private helperTasks = new Map<string, string>();
  /** The start of each unread reply, with the turn it ended (`replyTurn()`); see `keepReply()`. */
  private replies = new Map<string, { turn: string; text: string }>();
  /** Every helper as the last refresh left it: its producer removes the row and heartbeat the moment it ends. */
  private helpers = new Map<string, RuntimeSession>();
  /** Helpers that are gone, newest first, at most `ENDED_HELPERS_MAX` for a parent, those the user removed among them. Memory only. */
  private ended: EndedHelper[] = [];
  private statusEvidence = new Map<string, { fingerprint: string; evidence: RuntimeStatusEvidence }>();
  /** Why the last tick's tmux query failed; rows keep their state meanwhile, so the refresh loop reports it. */
  private tmuxFailure: string | undefined;
  /** Each present session's `@pi_hub_needs` from the last tick; `undefined` when that tick's tmux query failed. */
  private attentionOptions: ReadonlyMap<string, string> | undefined;
  /** The tmux target and Pi conversation each session's cached live metadata came from. */
  private metadataSources = new Map<string, { tmuxSession: string; piSessionId?: string }>();
  /** Rows with live metadata and their ordered visible rows, rebuilt only after the registry, metadata or filter changes. */
  private rowsCache?: { source: readonly ManagedSession[]; revision: number; sessions: RuntimeSession[]; filter?: string; visible?: RuntimeSession[] };
  private metadataRevision = 0;
  /** The last refresh's clock: every row's snooze is due or deferred against this one time. */
  private clock = Date.now();
  /** Refreshes that threw since this controller started; delivery observers compare it between observations. */
  private failedRefreshes = 0;
  private selectedId: string | undefined;
  private explicitSelection = false;
  private filter: string | undefined;

  constructor(
    registry: SessionsRegistry = { version: 1, sessions: [] },
    private presence: typeof sessionPresence = sessionPresence,
    private presenceSnapshot: (names: readonly string[]) => Promise<Map<string, TmuxPresenceResult>> = (names) => sessionPresenceSnapshot(names),
    /** Ends the tmux sessions of an archived parent's failed and stopped subagents. */
    private tmux: TmuxExec = realTmuxExec,
  ) {
    this.registry = registry;
    this.selectedId = visibleSessions(registry.sessions, undefined)[0]?.id;
  }

  async refresh(now = Date.now()): Promise<void> {
    try {
      await this.refreshOnce(now);
    } catch (error) {
      this.failedRefreshes += 1;
      throw error;
    }
  }

  private async refreshOnce(now: number): Promise<void> {
    const usage = await readUsageDir(usageDir(), this.usageCache, now);
    const observed = await readRegistry();
    this.registry = observed.value;
    this.usage = { ...usage, projectNames: await usageProjectNames(usage.histories, this.registry.sessions, this.usageProjects) };
    this.repairSelection();
    const observations = await observeSessions(this.registry.sessions, this.presence === sessionPresence
      ? { presenceSnapshot: this.presenceSnapshot, heartbeatCache: this.heartbeatCache }
      : { presence: this.presence, heartbeatCache: this.heartbeatCache });
    this.tmuxFailure = [...observations.values()].find((observation) => observation.presence === "unknown")?.error;
    this.attentionOptions = ![...observations.values()].some((observation) => observation.presence === "unknown")
      ? new Map([...observations.values()].flatMap((observation) => observation.attentionOption !== undefined ? [[observation.tmuxSession, observation.attentionOption] as const] : []))
      : undefined;

    // Pi can switch conversations inside the same tmux session. Confirm the new
    // conversation and bridge before taking the registry lock, never from a heartbeat alone.
    const switches = new Map<string, string>();
    await Promise.all(this.registry.sessions.map(async (session) => {
      const observation = matchingObservation(session, observations);
      const beat = observation?.heartbeat;
      if (observation?.presence !== "present" || isSubagentSession(session) || !isFreshHeartbeat(beat, now)
        || !beat.interaction || !beat.piSessionId || !session.piSessionId || beat.piSessionId === session.piSessionId
        || beat.piSessionId === session.rejectedWorktreePiSessionId) return;
      const live = await identifySession(session.id, 250).catch(() => undefined);
      if (live?.piSessionId === beat.piSessionId && live.instanceId === beat.interaction.instanceId) {
        switches.set(session.id, session.piSessionId);
      }
    }));

    let prunedSessions: ManagedSession[] = [];
    const appliedObservationIds = new Set<string>();
    const observedEvidence = new Map<string, { fingerprint: string; evidence: RuntimeStatusEvidence }>();
    this.registry = await updateRegistry((latest) => {
      const presenceById = new Map<string, TmuxPresence>();
      const prunedIds = new Set<string>();
      for (const session of latest.sessions) {
        const observation = matchingObservation(session, observations);
        if (!observation) continue;
        presenceById.set(session.id, observation.presence);
        if (isSubagentSession(session) && observation.presence === "missing") prunedIds.add(session.id);
      }
      for (const id of expiredArchivedCascadeIds(latest.sessions, now, presenceById)) prunedIds.add(id);
      prunedSessions = latest.sessions.filter((session) => prunedIds.has(session.id));
      return {
        ...latest,
        sessions: latest.sessions.flatMap((session) => {
          if (prunedIds.has(session.id)) return [];
          const observation = matchingObservation(session, observations);
          // A failed tmux query changes nothing: the row, its evidence and its live metadata stay as last applied.
          if (!observation || observation.presence === "unknown") return [session];
          appliedObservationIds.add(session.id);
          const heartbeatPiId = observation.heartbeat?.piSessionId;
          if (session.piSessionId && switches.get(session.id) === session.piSessionId && heartbeatPiId !== session.rejectedWorktreePiSessionId) {
            session = {
              ...session, piSessionId: heartbeatPiId, sessionFile: observation.heartbeat?.piSessionFile,
              worktreeLifecycle: session.worktreeOwnedByHub ? session.worktreeLifecycle : undefined,
              updatedAt: nextUpdatedAt(session.updatedAt, now),
            };
          }
          const computed = computeStatus({ session, tmux: observation, heartbeat: observation.heartbeat, now });
          const rejectedHeartbeat = Boolean(heartbeatPiId && heartbeatPiId === session.rejectedWorktreePiSessionId);
          const mismatchedHeartbeat = Boolean(heartbeatPiId && session.piSessionId && heartbeatPiId !== session.piSessionId);
          // Another conversation's identity (id, file, name, worktree) never lands, so a settled row compares equal and is not rewritten.
          const foreign = rejectedHeartbeat || mismatchedHeartbeat;
          const heartbeat = foreign && observation.heartbeat ? { ...observation.heartbeat, piSessionId: undefined, piSessionFile: undefined } : observation.heartbeat;
          let updated = applyComputedStatus(session, computed, now, heartbeat);
          if (!foreign) updated = applyObservedWorktreeLifecycle(updated, session, observation.heartbeat?.context?.worktree, observation.heartbeat, now);
          updated = pruneSnooze(updated, foreign || !isFreshHeartbeat(observation.heartbeat, now) ? undefined : { requestId: observation.heartbeat.context?.attention?.requestId }, now);
          observedEvidence.set(session.id, { fingerprint: statusEvidenceFingerprint(updated), evidence: computed.evidence });
          const piName = !foreign && typeof observation.heartbeat?.piSessionName === "string" ? observation.heartbeat.piSessionName.trim() : "";
          const title = piName && isFreshHeartbeat(observation.heartbeat, now) && piName !== updated.title
            ? piName
            : undefined;
          return [{ ...updated, ...(title ? { title, updatedAt: nextUpdatedAt(updated.updatedAt, now) } : {}) }];
        }),
      };
    }, undefined, observed);

    const latestById = new Map(this.registry.sessions.map((session) => [session.id, session]));
    const nextStatusEvidence = new Map<string, { fingerprint: string; evidence: RuntimeStatusEvidence }>();
    for (const session of this.registry.sessions) {
      const candidate = observedEvidence.get(session.id) ?? this.statusEvidence.get(session.id);
      if (candidate?.fingerprint === statusEvidenceFingerprint(session)) nextStatusEvidence.set(session.id, candidate);
    }
    this.statusEvidence = nextStatusEvidence;
    for (const [id, observation] of observations) {
      const latest = latestById.get(id);
      if (appliedObservationIds.has(id)) {
        // Labelled with the conversation the heartbeat came from, so a rejected or mismatched Pi's metadata never outlives a tick.
        if (latest) this.metadataSources.set(id, { tmuxSession: latest.tmuxSession, piSessionId: observation.heartbeat?.piSessionId ?? latest.piSessionId });
        const context = observation.heartbeat?.context;
        if (context) this.sessionContexts.set(id, context);
        else this.sessionContexts.delete(id);
        const question = observation.heartbeat?.question;
        if (question) this.questions.set(id, question);
        else this.questions.delete(id);
        const interaction = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now) ? observation.heartbeat.interaction : undefined;
        if (interaction) this.interactions.set(id, interaction);
        else this.interactions.delete(id);
        const activeMode = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now)
          ? observation.heartbeat.workflow?.activeMode
          : undefined;
        if (activeMode) this.workflowModes.set(id, activeMode);
        else this.workflowModes.delete(id);
        const fresh = observation.presence === "present" && isFreshHeartbeat(observation.heartbeat, now) ? observation.heartbeat : undefined;
        const turnEnd = unfinishedTurn(fresh?.turn);
        if (fresh && (turnEnd || fresh.activity || fresh.model || fresh.contextUsage || fresh.spend)) this.liveDetails.set(id, { ...(turnEnd ? { turnEnd } : {}), ...(fresh.activity ? { activity: fresh.activity } : {}), ...(fresh.model ? { model: fresh.model } : {}), ...(fresh.contextUsage ? { contextUsage: fresh.contextUsage } : {}), ...(fresh.spend ? { spend: fresh.spend } : {}) });
        else this.liveDetails.delete(id);
        if (fresh && latest && isSubagentSession(latest)) {
          const run = this.helperRuns.get(id);
          if (fresh.state === "running") this.helperRuns.set(id, { since: fresh.stateSince });
          else if (run && run.until === undefined && fresh.state !== "starting") this.helperRuns.set(id, { ...run, until: fresh.stateSince });
        }
      } else {
        // A row another process retargeted or gave a new conversation must not keep the old Pi's bridge or request.
        const source = this.metadataSources.get(id);
        if (!latest || !source || latest.tmuxSession !== source.tmuxSession || latest.piSessionId !== source.piSessionId) this.clearLiveMetadata(id);
      }
    }
    for (const id of this.metadataSources.keys()) if (!latestById.has(id)) this.clearLiveMetadata(id);
    this.clock = now;
    this.metadataRevision += 1;
    await this.keepEndedHelpers(observed.value.sessions, now);
    for (const session of prunedSessions) await removeDashboardState(session);
    this.repairSelection();
  }

  /** Moves the helpers this refresh no longer found into `ended`, and forgets those whose parent is gone. */
  private async keepEndedHelpers(observed: readonly ManagedSession[], now: number): Promise<void> {
    const live = new Set(this.registry.sessions.map((session) => session.id));
    // Its registry row is written anew when it runs again, so an older one is an ending already kept, read late.
    const known = (session: ManagedSession) => this.ended.some((row) => row.id === session.id && session.updatedAt <= row.updatedAt);
    for (const session of observed) if (isSubagentSession(session) && !this.helpers.has(session.id) && !known(session)) this.helpers.set(session.id, session);
    const gone = [...this.helpers.values()].filter((session) => !live.has(session.id));
    const fresh = await Promise.all(gone.map((session) => endedHelper({ ...session, task: this.helperTasks.get(session.id) ?? session.task ?? this.ended.find((row) => row.id === session.id)?.task }, now)));
    // By id: one that came back and ended again within a tick, or that two refreshes both found gone, is one helper.
    const rows = [...new Map([...this.ended, ...fresh.filter((row) => !known(row))].map((row) => [row.id, row])).values()].sort((a, b) => b.ended!.at - a.ended!.at);
    const counts = new Map<string, number>();
    const attached = this.attachedHelpers(rows);
    // Removed ones make room first. Those above a helper that still exists link it to the owner and stay, whatever the limit.
    const tree = createSessionTreeIndex<RuntimeSession>([...this.registry.sessions, ...attached]);
    const links = new Set(this.registry.sessions.flatMap((row) => tree.trace(row).linkedParentIds));
    const kept = new Set([...attached.filter((row) => !row.removed), ...attached.filter((row) => row.removed)].filter(({ id, parentId }) => {
      const count = (counts.get(parentId!) ?? 0) + 1;
      counts.set(parentId!, count);
      return count <= ENDED_HELPERS_MAX || links.has(id);
    }));
    this.ended = attached.filter((row) => kept.has(row));
    this.helpers = new Map();
    this.metadataRevision += 1;
    this.helpers = new Map(this.sessionsWithMetadata().filter((row) => isSubagentSession(row) && live.has(row.id)).map(({ listedUnder: _, ...row }) => [row.id, row]));
    for (const kept of [this.helperRuns, this.helperTasks]) for (const id of kept.keys()) if (!live.has(id)) kept.delete(id);
  }

  /** Ended helpers still under a listed parent, without one that runs again. */
  private attachedHelpers(rows: readonly EndedHelper[]): EndedHelper[] {
    const live = new Set(this.registry.sessions.map((session) => session.id));
    const ended = rows.filter((row) => !live.has(row.id));
    if (!ended.length) return ended;
    const tree = createSessionTreeIndex<RuntimeSession>([...this.registry.sessions, ...ended]);
    return ended.flatMap((row) => {
      const owner = tree.trace(row).owner;
      // A moved or renamed group is the parent's: the registry no longer updates this row.
      return !owner ? [] : [owner.group === row.group ? row : { ...row, group: owner.group }];
    });
  }

  /** Takes these exact endings off the list, in memory only, and returns those it took. */
  removeEnded(endings: readonly HelperEnding[]): HelperEnding[] {
    return this.markEnded(this.ended.filter((row) => !row.removed), endings, true);
  }

  /** Puts removed endings back and returns them: not one whose parent is gone, that ran again, or that made room for newer ones. */
  restoreEnded(endings: readonly HelperEnding[]): HelperEnding[] {
    return this.markEnded(this.attachedHelpers(this.ended).filter((row) => row.removed), endings, undefined);
  }

  private markEnded(rows: readonly EndedHelper[], endings: readonly HelperEnding[], removed: true | undefined): HelperEnding[] {
    const taken = endings.filter(({ id, at }) => rows.some((row) => row.id === id && row.ended!.at === at));
    const ids = new Set(taken.map(({ id }) => id));
    this.ended = this.ended.map((row) => ids.has(row.id) ? { ...row, removed } : row);
    this.metadataRevision += 1;
    return taken;
  }

  /** The whole task a helper's live bridge told a reader's screen; kept with the helper, also after it ends. */
  keepHelperTask(id: string, task: string): void {
    if (this.helperTasks.get(id) === task) return;
    if (this.registry.sessions.some((session) => session.id === id && isSubagentSession(session))) this.helperTasks.set(id, task);
    // It can end while the answer is on its way.
    this.ended = this.ended.map((row) => row.id === id ? { ...row, task } : row);
    this.metadataRevision += 1;
  }

  /** What a live bridge said the reply of that exact turn starts with; empty when it holds no text. False when it changes nothing. */
  keepReply(id: string, turn: string, text: string): boolean {
    const row = this.sessionsWithMetadata().find((session) => session.id === id);
    if (!row || replyTurn(row) !== turn) return false;
    this.replies.set(id, { turn, text });
    this.metadataRevision += 1;
    return text !== "";
  }

  /** The unread replies in Active whose text is not read yet, each with its turn. */
  unreadReplies(): { session: RuntimeSession; turn: string }[] {
    return this.sessionsWithMetadata().flatMap((session) => {
      const turn = session.bucket ? undefined : replyTurn(session);
      return turn && this.replies.get(session.id)?.turn !== turn ? [{ session, turn }] : [];
    });
  }

  private clearLiveMetadata(id: string): void {
    this.metadataRevision += 1;
    this.metadataSources.delete(id);
    this.sessionContexts.delete(id);
    this.questions.delete(id);
    this.workflowModes.delete(id);
    this.liveDetails.delete(id);
    this.interactions.delete(id);
    this.replies.delete(id);
  }

  /**
   * The clock of the last completed refresh (rows it observed carry `statusEvidence.observedAt` equal to it) and how many
   * refreshes have thrown so far, so an observer can tell that one failed since it last looked.
   */
  get lastRefresh(): { at: number; failures: number } {
    return { at: this.clock, failures: this.failedRefreshes };
  }

  /** The last tick's tmux query error, if it failed; `undefined` after a tick that reached tmux. */
  get observationFailure(): string | undefined {
    return this.tmuxFailure;
  }

  /** The last tick's observed attention count options by tmux session; `undefined` when presence was unknown. */
  get observedAttentionOptions(): ReadonlyMap<string, string> | undefined {
    return this.attentionOptions;
  }

  snapshot(): SessionsSnapshot {
    return { registry: this.registry, sessions: this.sessionsWithMetadata(), selectedId: this.selectedId, filter: this.filter, usage: this.usage };
  }

  get hasExplicitSelection(): boolean {
    return this.explicitSelection;
  }

  move(delta: number): void {
    this.explicitSelection = true;
    const sessions = this.visibleSessions();
    if (!sessions.length) {
      this.selectedId = undefined;
      return;
    }
    const index = Math.max(0, sessions.findIndex((session) => session.id === this.selectedId));
    const next = (index + delta + sessions.length) % sessions.length;
    const nextId = sessions[next]?.id;
    if (nextId !== this.selectedId) this.selectedId = nextId;
  }

  setFilter(filter: string | undefined): void {
    this.filter = filter?.trim() || undefined;
    this.selectedId = keepSelection(this.visibleSessions(), this.selectedId);
  }

  async acknowledgeSelected(now = Date.now()): Promise<void> {
    const selected = this.selected();
    if (!selected) return;
    await this.acknowledgeSession(selected.id, now);
  }

  /**
   * `expected.piSessionId` rejects a replaced conversation inside the mutation, and a request that is no longer current,
   * for callers that acted on an older view; without it both are a silent no-op.
   */
  async acknowledgeSession(id: string, now = Date.now(), requestId?: string, dismiss = false, expected?: { piSessionId?: string }): Promise<RegistryChange | undefined> {
    const read = this.readPlan(id, requestId, dismiss, expected !== undefined);
    if (!read) {
      if (expected) throw new Error("Request changed; reload the page");
      return undefined;
    }
    const { allowIdle, readId, seen } = read;
    let failure: string | undefined;
    const change = await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      // A read made from an older view must not replace a read recorded since.
      if (current && readId && current.dismissedRequestId !== seen && current.dismissedRequestId !== readId) {
        if (expected) failure = "Request changed; reload the page";
        return latest;
      }
      if (expected && current?.piSessionId !== expected.piSessionId) {
        failure = "Request changed; reload the page";
        return latest;
      }
      return {
        ...latest,
        sessions: latest.sessions.map((session) => session.id === id ? markAcknowledged(session, now, allowIdle, readId) : session),
      };
    });
    if (failure) throw new Error(failure);
    return change;
  }

  /**
   * Records the user's own interaction. With `read`, the same registry write also marks the session read, as
   * `acknowledgeSession` would; a request that is no longer current is not read, and the touch still lands.
   * `expected` (the web open) refuses a missing, replaced or subagent latest row inside the mutation.
   */
  async touchSession(id: string, now = Date.now(), read?: { requestId?: string }, expected?: ParentTarget): Promise<void> {
    const plan = read ? this.readPlan(id, read.requestId, false, false) : undefined;
    let failure: string | undefined;
    await this.mutateRegistry((latest) => {
      failure = expected ? parentTargetFailure(latest.sessions.find((session) => session.id === id), expected, "open") : undefined;
      if (failure) return latest;
      return {
        ...latest,
        sessions: latest.sessions.map((session) => {
          if (session.id !== id) return session;
          const touched = markInteracted(session, now);
          // As in `acknowledgeSession`: a read from an older view never replaces a read recorded since.
          return plan && !(plan.readId && session.dismissedRequestId !== plan.seen && session.dismissedRequestId !== plan.readId) ? markAcknowledged(touched, now, plan.allowIdle, plan.readId) : touched;
        }),
      };
    });
    if (failure) throw new Error(failure);
  }

  /** How a read of `id` applies, or `undefined` when the request it names is no longer current. */
  private readPlan(id: string, requestId: string | undefined, dismiss: boolean, guarded: boolean): { allowIdle: boolean; readId?: string; seen?: string } | undefined {
    const runtime = this.sessionsWithMetadata().find((session) => session.id === id);
    const stale = requestId !== undefined
      ? (runtime?.status !== "waiting" && runtime?.status !== "idle") || runtime.context?.attention?.requestId !== requestId
      // A caller that showed no request must not read one that arrived since.
      : guarded && runtime !== undefined && outstandingAttention(runtime)?.requestId !== undefined;
    if (stale) return undefined;
    // An idle row is read only for a request it has, snoozed or not; a handoff opened by any path records its ID.
    const allowIdle = requestId !== undefined || (runtime !== undefined && outstandingAttention(runtime) !== undefined);
    const readId = runtime ? readRequestId(runtime, requestId, dismiss) : undefined;
    return { allowIdle, ...(readId ? { readId } : {}), ...(runtime?.dismissedRequestId ? { seen: runtime.dismissedRequestId } : {}) };
  }

  /**
   * Defers the exact request the caller saw until `until`. `expected.revision` is the snooze the caller saw on that
   * request, or none; a different one since rejects, so two surfaces cannot overwrite each other's snooze unseen.
   * Changes only the snooze, never read state, recency or lifecycle. Returns the new snooze.
   */
  async snoozeRequest(id: string, until: number, expected: SnoozeTarget & { revision?: string }, now = Date.now()): Promise<SessionSnooze> {
    if (!Number.isFinite(until) || until <= now) throw new Error("Snooze must end in the future");
    const runtime = this.sessionsWithMetadata().find((session) => session.id === id);
    // The last observation must still show this request in this conversation; the lock rechecks the registry side.
    if (!runtime || runtime.kind === "subagent" || runtime.piSessionId !== expected.piSessionId
      || outstandingAttention(runtime)?.requestId !== expected.requestId || effectiveSnooze(runtime)?.revision !== expected.revision) {
      throw new Error("Request changed; reload the page");
    }
    // The producer may have cleared or replaced the request since this controller's last refresh: only a fresh
    // heartbeat that still names it may be snoozed. A change after this read is pruned by the next refresh.
    const beat = await readHeartbeat(id);
    if (!isFreshHeartbeat(beat, now) || beat.piSessionId !== expected.piSessionId || beat.context?.attention?.requestId !== expected.requestId) {
      throw new Error("Request changed; reload the page");
    }
    const snooze: SessionSnooze = { piSessionId: expected.piSessionId, requestId: expected.requestId, revision: randomUUID(), until };
    // Exact stored revision: a snooze on any other request, or one set since, is not "none".
    await this.snoozeMutation(id, expected, (current) => validSnooze(current.snooze)?.revision === expected.revision, snooze, now);
    return snooze;
  }

  /** Ends the exact snooze `expected.revision` names now; an older or replaced snooze rejects. Read state is unchanged. */
  async wakeRequest(id: string, expected: SnoozeTarget & { revision: string }, now = Date.now()): Promise<void> {
    await this.snoozeMutation(id, expected, (current) => sameSnoozeTarget(current, expected)?.revision === expected.revision, undefined, now);
  }

  private async snoozeMutation(id: string, expected: SnoozeTarget, matches: (current: ManagedSession) => boolean, snooze: SessionSnooze | undefined, now: number): Promise<void> {
    let failure: string | undefined;
    await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      failure = !current || isSubagentSession(current) || sessionClosure(current) || current.piSessionId !== expected.piSessionId
        || (current.status !== "waiting" && current.status !== "idle") || current.dismissedRequestId === expected.requestId || !matches(current)
        ? "Request changed; reload the page" : undefined;
      if (failure) return latest;
      return {
        ...latest,
        sessions: latest.sessions.map((session) => session.id === id ? withSnooze(session, snooze, now) : session),
      };
    });
    if (failure) throw new Error(failure);
  }

  /** `expected` rejects a missing, replaced or subagent latest row inside the mutation, as `moveSessionToBucket` does. */
  async moveSessionToGroup(id: string, group: string, now = Date.now(), expected?: ParentTarget): Promise<RegistryChange> {
    const normalized = normalizeGroup(group);
    let failure: string | undefined;
    const change = await this.mutateRegistry((latest) => {
      const selected = latest.sessions.find((session) => session.id === id);
      failure = expected ? parentTargetFailure(selected, expected, "move") : undefined;
      if (failure || !selected || selected.group === normalized) return latest;
      const section = sessionSection(selected);
      const order = nextOrderInGroup(latest.sessions, normalized, section);
      return {
        ...latest,
        sessions: latest.sessions.map((session) => {
          if (session.id === id) return { ...session, group: normalized, order, updatedAt: nextUpdatedAt(session.updatedAt, now) };
          if (!isSubagentSession(selected) && session.parentId === id) return { ...session, group: normalized, updatedAt: nextUpdatedAt(session.updatedAt, now) };
          return session;
        }),
      };
    });
    if (failure) throw new Error(failure);
    return change;
  }

  /** `expected` opts into the Archive chooser guard: a missing, replaced or closed latest parent rejects instead of no-op. */
  async moveSessionToBucket(id: string, bucket: SessionBucket, now = Date.now(), expected?: ParentTarget): Promise<RegistryChange | undefined> {
    const selected = this.registry.sessions.find((session) => session.id === id);
    if (!expected && (!selected || isSubagentSession(selected))) return undefined;
    const wasSelected = this.selectedId === id;
    const oldIndex = this.visibleSessions().findIndex((session) => session.id === id);
    let failure: string | undefined;
    let dead: ManagedSession[] = [];
    const change = await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      failure = expected ? parentTargetFailure(current, expected, "archive") ?? (sessionClosure(current!) ? "session is closed; Reopen it first" : undefined) : undefined;
      if (failure || !current || isSubagentSession(current) || sessionClosure(current)) return latest;
      if (bucket === "archived" && sessionSection(current) !== "archived") dead = deadSubagents(latest.sessions, id);
      const ids = sessionCascadeIds(latest.sessions, id);
      return { ...latest, sessions: latest.sessions.map((session) => ids.has(session.id) ? moveToBucket(session, bucket, now) : session) };
    });
    if (failure) throw new Error(failure);
    if (wasSelected && bucket === "archived") this.selectedId = selectionAboveArchivedRow(this.visibleSessions(), oldIndex) ?? this.selectedId;
    return this.closeDeadSubagents(change, dead);
  }

  /** Closes the exact parent conversation; `expected.piSessionId` guards against restart-new replacement. */
  async closeSession(id: string, closure: SessionClosure, expected: ParentTarget = {}, now = Date.now()): Promise<RegistryChange> {
    const wasSelected = this.selectedId === id;
    const oldIndex = this.visibleSessions().findIndex((session) => session.id === id);
    let failure: string | undefined;
    let dead: ManagedSession[] = [];
    const change = await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      failure = parentTargetFailure(current, expected, "close")
        ?? (current!.closure !== undefined && current!.closure !== closure ? "session is already closed; reopen it before changing the outcome" : undefined);
      if (failure || current!.closure !== undefined) return latest;
      dead = deadSubagents(latest.sessions, id);
      const ids = sessionCascadeIds(latest.sessions, id);
      return {
        ...latest,
        sessions: latest.sessions.map((session) => session.id === id ? withSnooze(closeBucket(session, closure, now), undefined, now) : ids.has(session.id) ? moveToBucket(session, "archived", now) : session),
      };
    });
    if (failure) throw new Error(failure);
    if (wasSelected) this.selectedId = selectionAboveArchivedRow(this.visibleSessions(), oldIndex) ?? this.selectedId;
    return this.closeDeadSubagents(change, dead);
  }

  /**
   * Runs after the archive is saved. Each batch rechecks its exact children under the registry lock, where
   * pi-tmux-subagents also marks a resumed child `starting`, and kills them before releasing it, so a child that
   * started again is left alone. A child whose fresh heartbeat says it is working again is left alone too. A failed
   * batch retries each child alone, with its own recheck. The archive is already saved, so a failed kill never fails
   * it: a child gone anyway counts as closed, one still there keeps its row and stays in the undo.
   * Closed children leave the change, so its undo never refuses because their rows were pruned.
   */
  private async closeDeadSubagents(change: RegistryChange, dead: readonly ManagedSession[]): Promise<RegistryChange> {
    if (!dead.length) return change;
    const closed = new Set<string>();
    const close = async (batch: readonly ManagedSession[]): Promise<void> => {
      try {
        const retry = await withRegistryLock(async () => {
          const ready = await stillDeadSubagents(batch);
          try {
            await killSessionBatch(ready.map((child) => child.tmuxSession), this.tmux);
          } catch {
            const left = await this.childPresence(ready);
            for (const child of ready) if (left.get(child.tmuxSession) === "missing") closed.add(child.id);
            return ready.length > 1 ? ready.filter((child) => left.get(child.tmuxSession) === "present") : [];
          }
          for (const child of ready) closed.add(child.id);
          return [];
        });
        for (const child of retry) await close([child]);
      } catch {
        // Cleanup after a saved archive: the children stay as they were, their rows keep their tmux sessions and the undo names them.
      }
    };
    const found = await this.childPresence(dead);
    // Gone on its own: the next refresh prunes its row, so the undo must not name it.
    for (const child of dead) if (found.get(child.tmuxSession) === "missing") closed.add(child.id);
    const present = dead.filter((child) => found.get(child.tmuxSession) === "present");
    for (let at = 0; at < present.length; at += KILL_BATCH) await close(present.slice(at, at + KILL_BATCH));
    if (!closed.size) return change;
    return { before: change.before.filter((session) => !closed.has(session.id)), after: change.after.filter((session) => !closed.has(session.id)) };
  }

  /** One tmux list for all of them, or one injected answer each. */
  private async childPresence(children: readonly ManagedSession[]): Promise<Map<string, TmuxPresence>> {
    if (this.presence !== sessionPresence) return new Map(await Promise.all(children.map(async (child) => [child.tmuxSession, await this.presence(`=${child.tmuxSession}`, this.tmux)] as const)));
    const found = await this.presenceSnapshot(children.map((child) => child.tmuxSession));
    return new Map([...found].map(([name, { presence }]) => [name, presence]));
  }

  /**
   * `expected` (the phone) also names the bucket and outcome it displayed, so a Restore cannot erase
   * a newer Done/Abandoned decision or act on a replaced conversation.
   */
  async restoreSessionBucket(id: string, now = Date.now(), expected?: ParentTarget & { bucket: SessionBucket | undefined; closure?: SessionClosure }): Promise<RegistryChange | undefined> {
    const selected = this.registry.sessions.find((session) => session.id === id);
    if (!expected && (!selected || isSubagentSession(selected))) return undefined;
    let failure: string | undefined;
    const change = await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      failure = expected ? parentTargetFailure(current, expected, "restore")
        ?? (current!.bucket !== expected.bucket || sessionClosure(current!) !== expected.closure ? "session lifecycle changed; reload the page" : undefined) : undefined;
      if (failure || !current || isSubagentSession(current)) return latest;
      const ids = sessionCascadeIds(latest.sessions, id);
      return { ...latest, sessions: latest.sessions.map((session) => ids.has(session.id) ? restoreBucket(session, now) : session) };
    });
    if (failure) throw new Error(failure);
    return change;
  }

  async syncPiName(id: string, now = Date.now()): Promise<SyncPiNameResult> {
    const selected = this.registry.sessions.find((session) => session.id === id);
    if (!selected?.sessionFile) return { status: "unavailable" };
    let name: string | undefined;
    try {
      name = await readPiSessionName(selected.sessionFile);
    } catch (error) {
      if (isErrno(error, "ENOENT")) return { status: "unavailable" };
      throw error;
    }
    if (!name) return { status: "unnamed" };
    await this.mutateRegistry((latest) => {
      const current = latest.sessions.find((session) => session.id === id);
      if (!current || current.title === name) return latest;
      return {
        ...latest,
        sessions: latest.sessions.map((session) => session.id === id ? { ...session, title: name, updatedAt: nextUpdatedAt(session.updatedAt, now) } : session),
      };
    });
    return { status: "synced", name };
  }

  /** Throws without writing when any recorded row changed since; see `applySessionUndo`. */
  async undoChange(undo: SessionUndo, now = Date.now()): Promise<void> {
    await this.mutateRegistry((latest) => ({ ...latest, sessions: applySessionUndo(latest.sessions, undo, now) }));
  }

  async renameGroup(from: string, to: string): Promise<void> {
    await this.mutateRegistry((latest) => renameRegistryGroup(latest, from, to));
  }

  removeSession(id: string): void {
    const before = this.visibleSessions();
    const oldIndex = before.findIndex((session) => session.id === id);
    const wasSelected = this.selectedId === id;
    const ids = sessionCascadeIds(this.registry.sessions, id);
    for (const removedId of ids) {
      this.clearLiveMetadata(removedId);
      this.statusEvidence.delete(removedId);
      this.helpers.delete(removedId);
    }
    this.ended = this.ended.filter((row) => !ids.has(row.id) && !ids.has(row.parentId!));
    this.registry = { ...this.registry, sessions: this.registry.sessions.filter((session) => !ids.has(session.id)) };
    const after = this.visibleSessions();
    this.selectedId = wasSelected ? after[Math.min(oldIndex, after.length - 1)]?.id : keepSelection(after, this.selectedId);
  }

  selectSession(id: string): boolean {
    if (!this.visibleSessions().some((session) => session.id === id)) return false;
    this.explicitSelection = true;
    if (id !== this.selectedId) this.selectedId = id;
    return true;
  }

  selected(): RuntimeSession | undefined {
    if (!this.selectedId) return undefined;
    return this.visibleSessions().find((session) => session.id === this.selectedId);
  }

  private async mutateRegistry(mutate: (latest: SessionsRegistry) => SessionsRegistry): Promise<RegistryChange> {
    let before: readonly ManagedSession[] = this.registry.sessions;
    this.registry = await updateRegistry((latest) => {
      before = latest.sessions;
      return mutate(latest);
    });
    this.repairSelection();
    return { before, after: this.registry.sessions };
  }

  private repairSelection(): void {
    const selectedId = keepSelection(this.visibleSessions(), this.selectedId);
    if (selectedId === this.selectedId) return;
    this.selectedId = selectedId;
  }

  private visibleSessions(): RuntimeSession[] {
    const sessions = this.sessionsWithMetadata();
    const cache = this.rowsCache!;
    if (!cache.visible || cache.filter !== this.filter) Object.assign(cache, { filter: this.filter, visible: visibleSessions(sessions, this.filter) });
    return cache.visible!;
  }

  private sessionsWithMetadata(): RuntimeSession[] {
    const rows = this.registry.sessions;
    const cache = this.rowsCache;
    // Row identity, not the array, decides: a row edit replaces its object, and any array edit changes some slot.
    if (cache && cache.revision === this.metadataRevision && cache.source.length === rows.length && rows.every((row, index) => row === cache.source[index])) return cache.sessions;
    const sessions = this.buildSessionsWithMetadata();
    this.rowsCache = { source: [...rows], revision: this.metadataRevision, sessions };
    return sessions;
  }

  private buildSessionsWithMetadata(): RuntimeSession[] {
    const rows = this.registry.sessions.map((session): RuntimeSession => {
      // Live metadata shows only under the tmux target and conversation it came from.
      const source = this.metadataSources.get(session.id);
      const current = source?.tmuxSession === session.tmuxSession && source.piSessionId === session.piSessionId;
      const context = current ? this.sessionContexts.get(session.id) : undefined;
      const question = current ? this.questions.get(session.id) : undefined;
      const activeMode = current ? this.workflowModes.get(session.id) : undefined;
      const interaction = current ? this.interactions.get(session.id) : undefined;
      const live = current ? this.liveDetails.get(session.id) : undefined;
      const workflow = session.workflow && activeMode ? { ...session.workflow, activeMode } : session.workflow;
      const evidence = this.statusEvidence.get(session.id);
      const statusEvidence = evidence?.fingerprint === statusEvidenceFingerprint(session) ? evidence.evidence : undefined;
      const lastRun = this.helperRuns.get(session.id);
      const task = this.helperTasks.get(session.id);
      const row: RuntimeSession = interaction || context || question || workflow !== session.workflow || statusEvidence || live || lastRun || task
        ? { ...session, ...(interaction ? { interaction } : {}), ...(context ? { context } : {}), ...(question ? { question } : {}), workflow, ...live, ...(statusEvidence ? { statusEvidence } : {}), ...(lastRun ? { lastRun } : {}), ...(task ? { task } : {}) }
        : session;
      const kept = this.replies.get(session.id);
      const shown: RuntimeSession = kept?.text && replyTurn(row) === kept.turn ? { ...row, reply: kept.text } : row;
      const snooze = session.snooze && effectiveSnooze(shown);
      return snooze && snooze.until > this.clock ? { ...shown, deferred: true } : shown;
    });
    // One that just went keeps its last row until `keepEndedHelpers()` says how it ended, so a selection stays on it.
    const all: EndedHelper[] = [...rows, ...this.attachedHelpers([...this.helpers.values(), ...this.ended])];
    const removed = new Map(all.flatMap((row) => row.removed ? [[row.id, row.parentId!] as const] : []));
    if (!removed.size) return all;
    // Its own helpers stay in the list, under the nearest session that does.
    const above = (id: string | undefined, seen = new Set<string>()): string | undefined => {
      if (!id || !removed.has(id) || seen.has(id)) return id;
      return above(removed.get(id), seen.add(id));
    };
    return all.flatMap((row) => row.removed ? [] : [row.parentId && removed.has(row.parentId) ? { ...row, listedUnder: above(row.parentId) } : row]);
  }
}

/** The ended turn an unread reply belongs to: its conversation, bridge and end; undefined for any other row or without a bridge. */
function replyTurn(row: RuntimeSession): string | undefined {
  const since = row.statusEvidence?.heartbeat.stateSince;
  return unreadReply(row) && row.interaction && since !== undefined ? JSON.stringify([row.piSessionId, row.interaction.instanceId, since]) : undefined;
}

/**
 * How a helper that is gone ended. Its producer closes it within milliseconds of its answer, so the last status seen is
 * often still `running`: an answer saved in that run says it finished.
 */
async function endedHelper(session: RuntimeSession, now: number): Promise<RuntimeSession> {
  const saved = await helperResultTime(session);
  // One that ended between two refreshes was never seen to run: an answer newer than its row is from that run.
  const run = session.lastRun ?? (saved !== undefined && saved >= session.updatedAt ? { since: session.updatedAt } : undefined);
  const rested = session.status === "waiting" || session.status === "idle";
  const answered = saved !== undefined && (run ? saved >= run.since : rested);
  const how = session.status === "error" ? "failed" as const : answered || (!run && rested) ? "finished" as const : "stopped" as const;
  const at = run?.until ?? (answered ? saved : run ? now : session.lastActivityAt ?? now);
  const { interaction: _, statusEvidence: __, question: ___, error, task, activity, ...row } = session;
  // The call it was in when Hub last looked is over too.
  const recent = [...(activity?.current ? [activity.current] : []), ...(activity?.recent ?? [])];
  return { ...row, ...(task ? { task } : {}), ...(recent.length ? { activity: { recent } } : {}), status: "stopped", ...(how === "failed" && error ? { error } : {}), ...(run ? { lastRun: { ...run, until: at } } : {}), ended: { how, at } };
}

function applyObservedWorktreeLifecycle(
  updated: ManagedSession,
  before: ManagedSession,
  snapshot: WorktreeLifecycleSnapshot | undefined,
  heartbeat: import("../core/types.js").Heartbeat | undefined,
  now: number,
): ManagedSession {
  if (before.worktreeOwnedByHub === true || before.worktreeLifecycle?.producer === "pi-agent-hub" || !snapshot || !isFreshHeartbeat(heartbeat, now)) return updated;
  const piSessionId = heartbeat?.piSessionId;
  if (!piSessionId || (before.piSessionId && before.piSessionId !== piSessionId)) return updated;
  const retained = before.worktreeLifecycle;
  if (retained && retained.producer === snapshot.producer && retained.recordId === snapshot.recordId && snapshot.revision <= retained.revision) return updated;
  const clearsRetained = snapshot.cleared && retained?.producer === snapshot.producer && retained.recordId === snapshot.recordId;
  if (snapshot.cleared && !clearsRetained) return updated;
  return {
    ...updated,
    worktreeLifecycle: snapshot,
    ...(before.rejectedWorktreePiSessionId && before.rejectedWorktreePiSessionId !== piSessionId ? { rejectedWorktreePiSessionId: undefined } : {}),
    updatedAt: nextUpdatedAt(updated.updatedAt, now),
  };
}

function matchingObservation(
  session: ManagedSession,
  observations: ReadonlyMap<string, SessionObservation>,
): SessionObservation | undefined {
  const observation = observations.get(session.id);
  return observation?.tmuxSession === session.tmuxSession && observation.observedUpdatedAt === session.updatedAt ? observation : undefined;
}

function statusEvidenceFingerprint(session: ManagedSession): string {
  return JSON.stringify([session.tmuxSession, session.status, session.error, session.acknowledgedAt, session.workflow]);
}

function keepSelection(sessions: RuntimeSession[], selectedId: string | undefined): string | undefined {
  if (!sessions.length) return undefined;
  if (selectedId && sessions.some((session) => session.id === selectedId)) return selectedId;
  return sessions[0]?.id;
}

function selectionAboveArchivedRow(sessions: RuntimeSession[], oldIndex: number): string | undefined {
  const nonArchived = sessions.filter((session) => sessionSection(session) !== "archived");
  if (!nonArchived.length) return undefined;
  const targetIndex = Math.min(Math.max(oldIndex - 1, 0), nonArchived.length - 1);
  return nonArchived[targetIndex]?.id;
}

function visibleSessions(sessions: RuntimeSession[], filter: string | undefined): RuntimeSession[] {
  return orderedSessionRows(sessions, filter);
}

const isDeadSubagent = (session: ManagedSession) => isSubagentSession(session) && (session.status === "error" || session.status === "stopped");

function deadSubagents(sessions: ManagedSession[], parentId: string): ManagedSession[] {
  return createSessionTreeIndex(sessions).descendants(parentId).filter(isDeadSubagent);
}

/** The children whose latest row and heartbeat still say failed or stopped; call it under the registry lock. */
async function stillDeadSubagents(children: readonly ManagedSession[]): Promise<ManagedSession[]> {
  const rows = new Map((await loadRegistry()).sessions.map((session) => [session.id, session]));
  const dead = await Promise.all(children.map(async (child) => {
    const latest = rows.get(child.id);
    if (!latest || latest.tmuxSession !== child.tmuxSession || latest.parentId !== child.parentId || !isDeadSubagent(latest)) return false;
    try {
      const heartbeat = await readHeartbeat(child.id);
      return !isFreshHeartbeat(heartbeat, Date.now()) || heartbeat.state === "error";
    } catch {
      // Its state is unknown: this child stays, the others still close.
      return false;
    }
  }));
  return children.filter((_, index) => dead[index]);
}

function expiredArchivedCascadeIds(
  sessions: ManagedSession[],
  now: number,
  presenceById: ReadonlyMap<string, TmuxPresence>,
): Set<string> {
  const pruneIds = new Set<string>();
  const tree = createSessionTreeIndex(sessions);
  for (const session of sessions) {
    if (isSubagentSession(session) || session.bucket !== "archived" || typeof session.bucketChangedAt !== "number") continue;
    if (now - session.bucketChangedAt < ARCHIVE_PRUNE_AFTER_MS) continue;
    const descendants = tree.descendants(session.id);
    const ids = new Set([session.id, ...descendants.map((item) => item.id)]);
    const cascade = [session, ...descendants];
    if (cascade.every((item) => presenceById.get(item.id) === "missing")) for (const id of ids) pruneIds.add(id);
  }
  return pruneIds;
}

async function removeDashboardState(session: ManagedSession): Promise<void> {
  await removeMultiRepoWorkspace(session);
  await removeSessionFiles(session.id);
}

/**
 * `strict` (the phone) compares the Pi id exactly, so an absent displayed id matches only an absent latest id.
 * `section` is the lifecycle the phone displayed; a change made elsewhere since then rejects.
 */
export interface ParentTarget { piSessionId?: string; strict?: boolean; section?: SessionSection }

function parentTargetFailure(current: ManagedSession | undefined, expected: ParentTarget, action: string): string | undefined {
  return !current ? "session is no longer available"
    : isSubagentSession(current) ? "subagent rows follow their parent"
    : (expected.strict || expected.piSessionId !== undefined) && current.piSessionId !== expected.piSessionId ? `session conversation changed; ${action} cancelled`
    : expected.section !== undefined && sessionSection(current) !== expected.section ? "session lifecycle changed; reload the page"
    : undefined;
}

/** The exact conversation and producer request a snooze or wake acts on. */
export interface SnoozeTarget { piSessionId: string; requestId: string }

function sameSnoozeTarget(session: ManagedSession, target: SnoozeTarget): SessionSnooze | undefined {
  const snooze = validSnooze(session.snooze);
  return snooze?.piSessionId === target.piSessionId && snooze.requestId === target.requestId ? snooze : undefined;
}

function withSnooze(session: ManagedSession, snooze: SessionSnooze | undefined, now: number): ManagedSession {
  if (!snooze && session.snooze === undefined) return session;
  const { snooze: _snooze, ...rest } = session;
  return { ...rest, ...(snooze ? { snooze } : {}), updatedAt: nextUpdatedAt(session.updatedAt, now) };
}

/**
 * Drops a snooze that can never apply again: malformed, on a subagent or closed parent, for another conversation, for
 * a request read since, or a fresh heartbeat whose request is another one or none. A missing, stale or foreign heartbeat
 * and a passed deadline keep it, so the original stays identifiable after expiry and across restarts.
 */
function pruneSnooze(session: ManagedSession, fresh: { requestId?: string } | undefined, now: number): ManagedSession {
  if (session.snooze === undefined) return session;
  const snooze = validSnooze(session.snooze);
  const obsolete = !snooze || isSubagentSession(session) || sessionClosure(session) !== undefined || session.piSessionId !== snooze.piSessionId
    || session.dismissedRequestId === snooze.requestId || (fresh !== undefined && fresh.requestId !== snooze.requestId);
  return obsolete ? withSnooze(session, undefined, now) : session;
}

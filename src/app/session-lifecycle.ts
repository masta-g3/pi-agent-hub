import { randomUUID } from "node:crypto";
import { constants, lstatSync, statSync } from "node:fs";
import { access, rm, unlink } from "node:fs/promises";
import { FORK_COMPACT_ENV, FORK_DELIVERY_ENV, PRIMARY_CWD_ENV, SESSION_ID_ENV, STATE_ENV, SUBAGENT_PROMPT_APPEND_ENV, WORKTREE_GUIDANCE_ENV } from "../core/names.js";
import { dirname, resolve } from "node:path";
import { effectiveSessionPrelude } from "../core/config.js";
import { buildPiArgs } from "../core/pi-process.js";
import { extensionPath } from "../core/extension-path.js";
import { errorMessage, isErrno, processIsAlive, syncDirSync } from "../core/atomic-json.js";
import { effectiveSessionCwd, ensureMultiRepoWorkspace, removeMultiRepoWorkspace } from "../core/multi-repo.js";
import { heartbeatPath, helperCompactionPath, registryPath, sessionsStateDir } from "../core/paths.js";
import { readHeartbeat } from "../core/heartbeat.js";
import { assertWorktreesClean, assertWorktreesReady, createOwnedWorktrees, finishOwnedWorktrees, isWorktreeSession, PartialWorktreeFailure, remainingWorktreeSession, removeOwnedWorktrees, sessionWorktrees, type WorktreeOperationEvidence } from "../core/worktree.js";
import { renderWorktreeGuidance } from "../core/worktree-context.js";
import { recordRepoUsage } from "../core/repo-history.js";
import { availableSessionTitle, createSessionRecord, loadRegistry, provisionalSessionTitle, updateRegistry, upsertSession } from "../core/registry.js";
import { nextUpdatedAt } from "../core/session-version.js";
import { nameCommandPath } from "../core/name-command.js";
import { nextOrderInGroup } from "../core/session-order.js";
import { isSubagentSession, sessionCascadeIds } from "../core/session-tree.js";
import { configureManagedSessionStatusBar, EXIT_STATUS_OPTION, killSession, killSessions, newSession, sessionExists, shellQuote, type TmuxExec } from "../core/tmux.js";
import { loadManagedSessionTheme } from "../tui/theme.js";
import type { ManagedSession, ManagedWorktree, SessionsRegistry, WorktreeLifecycleOutcome, WorktreeLifecycleRepository, WorktreeLifecycleSnapshot } from "../core/types.js";
import { validForkText } from "../core/conversation.js";
import { FORK_PREPARATION_MS, FORK_VERSION_ERROR, INTERACTION_TIMEOUT_MS, isForkUuid, validForkSelection, type ForkSelection, type InteractionTarget } from "../core/session-interaction.js";
import { checkForkSelection, deliverHistoricalFork, prepareHistoricalFork, publishHistoricalFork } from "./session-interaction.js";

export interface SessionInput {
  cwd: string;
  group?: string;
  additionalCwds?: string[];
  workspaceInstructions?: string;
  worktree?: { branch: string };
}

export interface ForkInput {
  group?: string;
  /** The conversation the caller displayed; the fork refuses without effect when the source row no longer carries it. */
  expected?: ExpectedSession;
  /** Called once, right after the fork's tmux session exists and before its status bar and any compaction wait. */
  started?: (record: ManagedSession) => void;
  /** Makes it a compact fork: called once it is launched with the wait for its compaction, whose failure the caller must handle. */
  compact?: (finished: Promise<void>) => void;
}

/** The parent a caller acted on: checked against the latest row as the last step before any tmux or filesystem effect. */
export interface ExpectedSession {
  piSessionId?: string;
}

export const SESSION_CHANGED = "Session changed; reload the page";
export const SESSION_STARTING = "Session is starting; try again in a minute";

/** A refusal of an `expected` check: it reaches the caller as is, without the operation prefix. */
export class SessionTargetChanged extends Error {}

/** A guarded call names its tmux session exactly (`=name`), so tmux never resolves a prefix to another session. */
const tmuxTarget = (name: string, expected: ExpectedSession | undefined) => expected ? `=${name}` : name;

/** The row a call acts on: with `expected` only the exact id, so a guarded call never resolves an id prefix. */
function targetSession(registry: SessionsRegistry, id: string, expected: ExpectedSession | undefined) {
  if (!expected) return findSession(registry, id);
  const session = registry.sessions.find((item) => item.id === id);
  if (!session) throw new SessionTargetChanged(SESSION_CHANGED);
  return session as ReturnType<typeof findSession>;
}

/** The exact row (never an id prefix), a parent, with the expected conversation; `idle` refuses a row another process is starting. */
function assertExpectedSession(registry: SessionsRegistry, id: string, expected: ExpectedSession | undefined, idle: boolean): void {
  if (!expected) return;
  const current = registry.sessions.find((item) => item.id === id);
  if (!current || isSubagentSession(current) || current.piSessionId !== expected.piSessionId) throw new SessionTargetChanged(SESSION_CHANGED);
  if (idle && current.status === "starting") throw new SessionTargetChanged(SESSION_STARTING);
}

/** The repositories a new session came from, for the history: never the worktrees Hub made for it. */
export function sourceCwds(input: SessionInput, created: ManagedSession): string[] {
  return input.worktree ? [resolve(input.cwd), ...(input.additionalCwds ?? [])] : [created.cwd, ...(created.additionalCwds ?? [])];
}

const FORK_COMPACT_TIMEOUT_MS = 15_000;
const FORK_COMPACT_POLL_MS = 50;

/** Runs a create's registration and launch; a caller with an action queue enters it only here, after any Git checkout. */
type RunStart = (start: () => Promise<void>) => Promise<void>;

async function addManagedSessionImpl(input: SessionInput, runStart: RunStart = (start) => start()): Promise<ManagedSession> {
  const originalCwd = resolve(input.cwd);
  const originalAdditionalCwds = input.additionalCwds ?? [];
  for (const cwd of [originalCwd, ...originalAdditionalCwds]) {
    if (!statSync(resolve(cwd), { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Not an existing directory: ${cwd}`);
  }
  let record = createSessionRecord({ ...input, cwd: originalCwd });
  const orRollBack = async (step: () => Promise<void>) => {
    try {
      await step();
    } catch (error) {
      const rollbackError = await rollbackStartedRecord(record).catch((cleanupError: unknown) => cleanupError);
      if (rollbackError) throw new Error(`${errorMessage(error)}; rollback failed: ${errorMessage(rollbackError)}`);
      throw error;
    }
  };
  await orRollBack(async () => {
    if (input.worktree) {
      const created = await createOwnedWorktrees({ cwds: [record.cwd, ...(record.additionalCwds ?? [])], sessionId: record.id, branch: input.worktree.branch });
      const primary = created.primary;
      record = {
        ...record,
        cwd: created.cwd,
        additionalCwds: created.additionalCwds,
        worktreePath: primary.worktreePath,
        worktreeRepoRoot: primary.worktreeRepoRoot,
        worktreeBranch: primary.worktreeBranch,
        worktreeBaseBranch: primary.worktreeBaseBranch,
        worktreeOwnedByHub: true,
        worktrees: created.worktrees,
      };
      record = await ensureMultiRepoWorkspace(record);
    } else {
      record = await ensureMultiRepoWorkspace(record);
    }
  });
  // Rolled back inside the same step, so no queued action ever reaches the row of a failed launch.
  await runStart(() => orRollBack(async () => {
    await updateRegistry((registry) => {
      record.title = availableSessionTitle(record.title, registry.sessions);
      record.order = nextOrderInGroup(registry.sessions, record.group);
      return { ...registry, sessions: [...registry.sessions, record] };
    });
    await startManagedSessionImpl(record.id);
  }));
  try {
    await recordRepoUsage(sourceCwds(input, record));
  } catch {
    // Repo history is a convenience cache; session creation already succeeded.
  }
  return record;
}

async function startManagedSessionImpl(
  id: string,
  materializeWorkspace: (session: ManagedSession) => Promise<ManagedSession> = ensureMultiRepoWorkspace,
  expected?: ExpectedSession,
  fresh = false,
): Promise<void> {
  const registry = await loadRegistry();
  assertExpectedSession(registry, id, expected, false);
  let session = targetSession(registry, id, expected);
  if (session.pendingFork) {
    const saved = await reconcileFork(session);
    if (!saved) throw new Error("Fork was not published");
    if (expected) throw new SessionTargetChanged(SESSION_CHANGED);
    session = saved;
  }
  if (isSubagentSession(session)) throw new Error(`Cannot start subagent row: ${session.title}`);
  if (await sessionExists(tmuxTarget(session.tmuxSession, expected))) {
    await configureSessionChrome(session);
    return;
  }
  assertSavedFork(session);
  // Only a dashboard's refresh records the conversation: without one, Pi's last heartbeat is the only place that names it.
  // Pi names the file before it saves one, and opens a missing file as another conversation.
  const heartbeat = fresh || session.sessionFile ? undefined : await readHeartbeat(session.id);
  const unrecorded = heartbeat?.piSessionFile && heartbeat.piSessionId && heartbeat.piSessionId !== session.rejectedWorktreePiSessionId
    && (session.piSessionId ?? heartbeat.piSessionId) === heartbeat.piSessionId
    && await access(heartbeat.piSessionFile, constants.R_OK).then(() => true, () => false)
    ? { sessionFile: heartbeat.piSessionFile, piSessionId: heartbeat.piSessionId } : undefined;
  const prepared = await materializeWorkspace(session);
  const committed = await updateRegistry((latest) => {
    assertExpectedSession(latest, session.id, expected, false);
    const current = latest.sessions.find((item) => item.id === session.id);
    if (!current || current.pendingFork || isSubagentSession(current) || !sameWorkspaceIdentity(current, session)
      || (session.forkOrigin && (session.piSessionId !== current.piSessionId || session.sessionFile !== current.sessionFile))) {
      throw new Error("Session changed while starting; retry");
    }
    const conversation = !current.sessionFile && current.piSessionId === session.piSessionId ? unrecorded : undefined;
    if (!conversation && sameWorkspaceIdentity(current, prepared) && current.workspaceCwd === prepared.workspaceCwd) return latest;
    return upsertSession(latest, {
      ...current,
      ...conversation,
      cwd: prepared.cwd,
      additionalCwds: prepared.additionalCwds,
      workspaceCwd: prepared.workspaceCwd,
      updatedAt: nextUpdatedAt(current.updatedAt),
    });
  });
  session = targetSession(committed, session.id, expected);
  // New conversations start unnamed in Pi so producers can name them; the Hub title stays a local fallback.
  // A fresh start never resumes: a late heartbeat may have written the old conversation file back to the row.
  const piArgs = buildPiArgs({ extensionPath: extensionPath(), sessionFile: fresh ? undefined : session.sessionFile });
  const worktreeGuidance = renderWorktreeGuidance(session);
  const prelude = await effectiveSessionPrelude();
  // Last check before the launch: a row deleted or replaced since the stop gets no Pi.
  if (expected || session.forkOrigin) {
    const latest = await loadRegistry();
    // `session` passed the `expected` check in the write above, which may also have recorded its conversation.
    assertExpectedSession(latest, session.id, session, false);
    if (session.forkOrigin) {
      const current = targetSession(latest, session.id, session);
      if (current.pendingFork || current.sessionFile !== session.sessionFile || !sameWorkspaceIdentity(current, session)) throw new SessionTargetChanged(SESSION_CHANGED);
      assertSavedFork(session);
    }
  }
  await newSession({
    name: session.tmuxSession,
    cwd: effectiveSessionCwd(session),
    command: managedPiCommand({ piArgs, prelude }),
    env: {
      [SESSION_ID_ENV]: session.id,
      [STATE_ENV]: sessionsStateDir(),
      [PRIMARY_CWD_ENV]: session.cwd,
      ...(worktreeGuidance ? {
        [WORKTREE_GUIDANCE_ENV]: worktreeGuidance,
        [SUBAGENT_PROMPT_APPEND_ENV]: worktreeGuidance,
      } : {}),
    },
  });
  await configureSessionChrome(session);
}

async function stopManagedSessionImpl(id: string, expected?: ExpectedSession): Promise<void> {
  const registry = await loadRegistry();
  assertExpectedSession(registry, id, expected, true);
  const session = targetSession(registry, id, expected);
  assertNotPending(session);
  if (isSubagentSession(session)) throw new Error(`Cannot stop subagent row: ${session.title}`);
  const tmux = tmuxTarget(session.tmuxSession, expected);
  if (await sessionExists(tmux)) await killSession(tmux);
  await updateRegistry((latest) => {
    assertExpectedSession(latest, id, expected, true);
    const latestSession = targetSession(latest, id, expected);
    if (isSubagentSession(latestSession)) throw new Error(`Cannot stop subagent row: ${latestSession.title}`);
    if (latestSession.status === "stopped") return latest;
    return { ...latest, sessions: latest.sessions.map((item) => item.id === latestSession.id ? { ...item, status: "stopped", updatedAt: nextUpdatedAt(item.updatedAt) } : item) };
  });
}

async function restartManagedSessionImpl(id: string, expected?: ExpectedSession): Promise<void> {
  const latest = await loadRegistry();
  assertExpectedSession(latest, id, expected, false);
  const row = targetSession(latest, id, expected);
  if (row.pendingFork) return startManagedSessionImpl(id, ensureMultiRepoWorkspace, expected);
  assertSavedFork(row);
  await stopManagedSessionImpl(id, expected);
  await updateRegistry((registry) => {
    assertExpectedSession(registry, id, expected, true);
    const session = targetSession(registry, id, expected);
    if (session.status === "starting") return registry;
    return { ...registry, sessions: registry.sessions.map((item) => item.id === session.id ? { ...item, status: "starting", updatedAt: nextUpdatedAt(item.updatedAt) } : item) };
  });
  await startManagedSessionImpl(id, ensureMultiRepoWorkspace, expected);
}

async function restartManagedSessionFreshImpl(id: string, expected?: ExpectedSession): Promise<void> {
  await stopManagedSessionImpl(id, expected);
  if (expected) assertExpectedSession(await loadRegistry(), id, expected, true);
  await rm(heartbeatPath(id), { force: true });
  await updateRegistry((registry) => {
    assertExpectedSession(registry, id, expected, true);
    const session = targetSession(registry, id, expected);
    return {
      ...registry,
      sessions: registry.sessions.map((item) => item.id === session.id ? {
        ...item,
        title: availableSessionTitle(
          provisionalSessionTitle(session.worktrees?.find((worktree) => worktree.role === "primary")?.repoRoot ?? session.worktreeRepoRoot ?? session.cwd),
          registry.sessions.filter((other) => other.id !== session.id),
        ),
        status: "starting",
        sessionFile: undefined,
        forkFile: undefined,
        piSessionId: undefined,
        ...(session.piSessionId ? { rejectedWorktreePiSessionId: session.piSessionId } : {}),
        worktreeLifecycle: session.worktreeOwnedByHub === true ? session.worktreeLifecycle : undefined,
        acknowledgedAt: undefined,
        dismissedRequestId: undefined,
        snooze: undefined,
        error: undefined,
        activeTheme: undefined,
        closure: undefined,
        updatedAt: nextUpdatedAt(item.updatedAt),
      } : item),
    };
  });
  // The conversation is cleared on purpose: the start checks for that cleared row, not the old Pi id.
  await startManagedSessionImpl(id, ensureMultiRepoWorkspace, expected && { piSessionId: undefined }, true);
}

function assertNotPending(session: ManagedSession): void {
  if (session.pendingFork) throw new Error("Fork publication pending");
}

function assertSavedFork(session: ManagedSession): void {
  if (!session.forkOrigin || session.forkOrigin.piSessionId !== session.piSessionId) return;
  if (!session.sessionFile || !session.forkFile || !matchesPublication({ ...session.forkFile, file: session.sessionFile })) {
    throw new Error("Saved fork file is missing or changed");
  }
}

function assertForkSource(source: ManagedSession): void {
  assertNotPending(source);
  if (isSubagentSession(source)) throw new Error(`Cannot fork subagent row: ${source.title}`);
  if (isWorktreeSession(source)) throw new Error("Cannot fork worktree sessions in v1");
}

function forkRecord(source: ManagedSession, group = source.group): ManagedSession {
  return createSessionRecord({ cwd: source.cwd, group, additionalCwds: source.additionalCwds, workspaceInstructions: source.workspaceInstructions });
}

function registerFork(registry: SessionsRegistry, source: ManagedSession, record: ManagedSession): SessionsRegistry {
  assertForkSource(source);
  record.title = availableSessionTitle(`Fork · ${source.title}`, registry.sessions);
  record.order = nextOrderInGroup(registry.sessions, record.group);
  return { ...registry, sessions: [...registry.sessions, record] };
}

function launchFork(record: ManagedSession, history: { sessionFile: string } | { forkFrom: string }, prelude: string | undefined, env: Record<string, string>): Promise<void> {
  const piArgs = buildPiArgs({ extensionPath: extensionPath(), ...history, name: record.title });
  return newSession({
    name: record.tmuxSession,
    cwd: effectiveSessionCwd(record),
    command: managedPiCommand({ piArgs, prelude }),
    env: { [SESSION_ID_ENV]: record.id, [STATE_ENV]: sessionsStateDir(), [PRIMARY_CWD_ENV]: record.cwd, ...env },
  });
}

export type HistoricalForkInput = { source: InteractionTarget; selection: ForkSelection; submissionId: string; text: string };
export type HistoricalForkResult = { status: "refused"; reason: string }
  | { status: "accepted" | "saved-not-sent" | "unconfirmed"; forkId: string; reason?: string };

function historicalSource(registry: SessionsRegistry, target: InteractionTarget, original?: ManagedSession): ManagedSession {
  assertExpectedSession(registry, target.managedId, target, false);
  const source = targetSession(registry, target.managedId, target);
  assertForkSource(source);
  if (!source.piSessionId || !source.sessionFile || source.status === "stopped" || source.status === "error"
    || (original && (!sameWorkspaceIdentity(original, source) || original.workspaceCwd !== source.workspaceCwd || original.sessionFile !== source.sessionFile))) {
    throw new SessionTargetChanged(SESSION_CHANGED);
  }
  return source;
}

function sameForkOrigin(a: ManagedSession, b: ManagedSession): boolean {
  const origin = a.forkOrigin, other = b.forkOrigin;
  return Boolean(origin && other && origin.sourceId === other.sourceId && origin.sourcePiSessionId === other.sourcePiSessionId
    && origin.entryId === other.entryId && origin.piSessionId === other.piSessionId && origin.submissionId === other.submissionId);
}

function matchesPublication(pending: { file: string; device: string; inode: string }): boolean {
  const file = lstatSync(pending.file, { bigint: true, throwIfNoEntry: false });
  if (!file?.isFile() || String(file.dev) !== pending.device || String(file.ino) !== pending.inode) return false;
  // Pi initializes an empty --session path with a fresh conversation.
  if (!file.size) throw new Error("Published fork file is empty");
  return true;
}

// The publisher checks the same reservation under this lock. Removing it here also fences a late link.
async function reconcileFork(record: ManagedSession, publication?: "acknowledged" | "failed"): Promise<ManagedSession | undefined> {
  const expected = record.pendingFork!;
  let storageError: unknown;
  const registry = await updateRegistry(latest => {
    const current = latest.sessions.find(row => row.id === record.id);
    const pending = current?.pendingFork;
    if (!current || !pending || !current.forkOrigin || isSubagentSession(current) || !sameForkOrigin(current, record)
      || current.forkOrigin.piSessionId !== pending.piSessionId || pending.piSessionId !== expected.piSessionId
      || pending.file !== expected.file || pending.device !== expected.device || pending.inode !== expected.inode
      || !sameWorkspaceIdentity(current, record) || current.workspaceCwd !== record.workspaceCwd || current.piSessionId || current.sessionFile) {
      throw new SessionTargetChanged(SESSION_CHANGED);
    }
    // A failed registry write may outlive the preparation, even in a long-running dashboard.
    // Once its handle has expired, this lock fences any late publisher.
    const expires = record.createdAt + INTERACTION_TIMEOUT_MS + FORK_PREPARATION_MS;
    if (!publication && pending.ownerPid && Date.now() < expires && processIsAlive(pending.ownerPid)) throw new Error("Fork publication in progress");
    let published = pending.published || publication === "acknowledged";
    try {
      if (!matchesPublication(pending)) {
        if (published) throw new Error("Published fork file is missing or changed");
        return { ...latest, sessions: latest.sessions.filter(row => row.id !== record.id) };
      }
      published = true;
      syncDirSync(dirname(pending.file));
    } catch (error) {
      // This attempt has ended. A later Resume must be able to retry the directory sync.
      storageError = error;
      return upsertSession(latest, { ...current, pendingFork: { ...pending, ownerPid: undefined, published: published || undefined } });
    }
    return upsertSession(latest, {
      ...current, sessionFile: pending.file, piSessionId: pending.piSessionId, pendingFork: undefined,
      forkFile: { device: pending.device, inode: pending.inode },
      status: "stopped", updatedAt: nextUpdatedAt(current.updatedAt),
    });
  });
  if (storageError) throw storageError;
  const saved = registry.sessions.find(row => row.id === record.id);
  if (!saved) await removeMultiRepoWorkspace(record);
  return saved;
}

async function duplicateFork(record: ManagedSession, input: HistoricalForkInput): Promise<HistoricalForkResult> {
  const origin = record.forkOrigin!;
  if (origin.sourceId !== input.source.managedId || origin.sourcePiSessionId !== input.source.piSessionId || origin.entryId !== input.selection.entryId) {
    return { status: "refused", reason: "Conflicting fork submission" };
  }
  if (record.pendingFork) {
    if (!await reconcileFork(record)) return { status: "refused", reason: "Fork was not published" };
    return { status: "saved-not-sent", forkId: record.id };
  }
  if (record.piSessionId !== origin.piSessionId) return { status: "refused", reason: SESSION_CHANGED };
  return { status: "unconfirmed", forkId: record.id, reason: "Already submitted. Check this fork before resending." };
}

export async function createHistoricalFork(input: HistoricalForkInput): Promise<HistoricalForkResult> {
  const { source, selection, submissionId, text } = input;
  if (!selection || !validForkSelection(selection) || !isForkUuid(submissionId) || !validForkText(text)) {
    return { status: "refused", reason: "Invalid fork submission" };
  }
  const duplicate = (row: ManagedSession) => row.forkOrigin?.submissionId === submissionId;
  let reserved: ManagedSession | undefined;
  try {
    const registry = await loadRegistry();
    const existing = registry.sessions.find(duplicate);
    if (existing) return await duplicateFork(existing, input);
    const original = historicalSource(registry, source);
    await savedSessionFile(original);
    const child = forkRecord(original);
    const prepared = await prepareHistoricalFork(source, selection, submissionId, child.id);
    const { file, device, inode, piSessionId } = prepared;
    historicalSource(await loadRegistry(), source, original);
    try {
      const record = await ensureMultiRepoWorkspace(child);
      record.forkOrigin = { sourceId: original.id, sourcePiSessionId: source.piSessionId, entryId: selection.entryId, piSessionId, submissionId };
      record.pendingFork = { file, device, inode, piSessionId, ownerPid: process.pid };
      await updateRegistry(latest => {
        const current = historicalSource(latest, source, original);
        if (latest.sessions.some(duplicate)) throw new Error("Fork submission already in progress");
        record.group = current.group;
        return registerFork(latest, current, record);
      });
      reserved = record;
    } catch (error) {
      await rollbackStartedRecord(child, false);
      throw error;
    }
    let failure: string | undefined;
    try { await publishHistoricalFork(source, prepared.handle); }
    catch (error) { failure = errorMessage(error); }
    const saved = await reconcileFork(reserved, failure === undefined ? "acknowledged" : "failed");
    if (!saved) return { status: "refused", reason: failure ?? "Fork was not published" };
    if (failure !== undefined) return { status: "saved-not-sent", forkId: saved.id, reason: failure };

    const token = randomUUID();
    const prelude = await effectiveSessionPrelude();
    const recheck = async () => {
      await checkForkSelection(source, selection);
      const latest = await loadRegistry();
      historicalSource(latest, source, original);
      assertExpectedSession(latest, saved.id, saved, false);
      const current = targetSession(latest, saved.id, saved);
      if (current.pendingFork || current.sessionFile !== file || !sameForkOrigin(current, saved)
        || !sameWorkspaceIdentity(current, saved) || current.workspaceCwd !== saved.workspaceCwd || !matchesPublication(prepared)) {
        throw new SessionTargetChanged(SESSION_CHANGED);
      }
    };
    await recheck();
    await launchFork(saved, { sessionFile: file }, prelude, { [FORK_DELIVERY_ENV]: `${token}:${prepared.boundary}` });
    await configureSessionChrome(saved);
    try {
      const status = await deliverHistoricalFork(saved, token, text, recheck);
      if (status === "unsupported") return { status: "saved-not-sent", forkId: saved.id, reason: FORK_VERSION_ERROR };
      return { status, forkId: saved.id };
    } catch {
      return { status: "unconfirmed", forkId: saved.id, reason: "Check this fork before resending." };
    }
  } catch (error) {
    const reason = errorMessage(error);
    return reserved ? { status: "saved-not-sent", forkId: reserved.id, reason } : { status: "refused", reason };
  }
}

async function forkManagedSessionImpl(sourceId: string, input: ForkInput = {}): Promise<ManagedSession> {
  const registry = await loadRegistry();
  assertExpectedSession(registry, sourceId, input.expected, false);
  const source = targetSession(registry, sourceId, input.expected);
  assertForkSource(source);
  const sourceFile = await savedSessionFile(source);
  let record = forkRecord(source, input.group);
  // Checked again after the read-only preparation, right before the workspace is written.
  if (input.expected) assertExpectedSession(await loadRegistry(), sourceId, input.expected, false);
  const compactAttemptId = input.compact ? randomUUID() : undefined;
  // Until the launch succeeds a failure leaves nothing, as create does: no row, no workspace, no tmux session.
  try {
    record = await ensureMultiRepoWorkspace(record);
    // Read before the last check, so nothing but the launch follows it.
    const prelude = await effectiveSessionPrelude();
    await updateRegistry((latest) => {
      // Checked again with the record's registration: nothing is launched for a source another process replaced.
      assertExpectedSession(latest, sourceId, input.expected, false);
      const latestSource = targetSession(latest, sourceId, input.expected);
      return registerFork(latest, latestSource, record);
    });
    await launchFork(record, { forkFrom: sourceFile }, prelude, compactAttemptId ? { [FORK_COMPACT_ENV]: compactAttemptId } : {});
  } catch (error) {
    // The launch is the last step here: a failed new-session owns no tmux session, and one by that name is someone else's.
    const rollbackError = await rollbackStartedRecord(record, false).catch((cleanupError: unknown) => cleanupError);
    if (rollbackError) throw new Error(`${errorMessage(error)}; rollback failed: ${errorMessage(rollbackError)}`);
    throw error;
  }
  // The fork exists from here: a later failure (status bar, compaction) keeps it.
  input.started?.(record);
  await configureSessionChrome(record);
  if (compactAttemptId) input.compact?.(waitForForkCompaction(record.id, compactAttemptId));
  return record;
}

export interface StartedFork {
  id: string;
  title: string;
  /** Never rejects. `note`: the fork stands, but a later step did not finish. `error`: it was deleted meanwhile. */
  finished: Promise<{ note?: string; error?: string }>;
}

/**
 * Forks for a dashboard: only the launch holds its action `queue`, because a model writes a compact fork's summary.
 * Rejects only when no fork exists; once its tmux session does, `finished` says how the rest went.
 */
export async function startFork(queue: <T>(action: () => Promise<T>) => Promise<T>, compact: boolean | undefined, fork: (hooks: Pick<ForkInput, "started" | "compact">) => Promise<ManagedSession>): Promise<StartedFork> {
  const unfinished = (step: string, error: unknown) => ({ note: `Forked; ${step} did not finish: ${errorMessage(error).replace(/^fork managed session \S+: /u, "")}` });
  return queue(async () => {
    let created: ManagedSession | undefined;
    let finished: StartedFork["finished"] = Promise.resolve({});
    try {
      created = await fork({
        started: (record) => { created = record; },
        ...(compact ? { compact: (compaction) => {
          finished = compaction.then(() => ({}), async (error: unknown) => {
            // Only a registry that was read can say the fork is gone; otherwise it is reported as made.
            const registry = await loadRegistry().catch(() => undefined);
            return registry && !registry.sessions.some((session) => session.id === created?.id)
              ? { error: "The fork was deleted before its compaction finished" } : unfinished("compaction", error);
          });
        } } : {}),
      });
    } catch (error) {
      if (!created) throw error;
      finished = Promise.resolve(unfinished("status bar setup", error));
    }
    return { id: created.id, title: created.title, finished };
  });
}

/** Never holds up the exit of a process that has nothing else to do. */
async function waitForForkCompaction(sessionId: string, attemptId: string): Promise<void> {
  const deadline = Date.now() + FORK_COMPACT_TIMEOUT_MS;
  let phase: string | undefined;
  while (Date.now() < deadline) {
    const heartbeat = await readHeartbeat(sessionId);
    const operation = heartbeat?.operation;
    if (operation?.kind === "fork-compact" && operation.id === attemptId) {
      phase = operation.phase;
      if (operation.phase === "error") throw new Error(heartbeat?.message ?? `fork compaction failed for ${sessionId}`);
      if (operation.phase === "complete") return;
    }
    await new Promise((resolve) => { setTimeout(resolve, FORK_COMPACT_POLL_MS).unref(); });
  }
  throw new Error(`fork compaction timed out for ${sessionId} (last phase: ${phase ?? "none"})`);
}

/** `launched: false` skips tmux entirely, for a fork whose launch never succeeded. */
async function rollbackStartedRecord(record: ManagedSession, launched = true): Promise<void> {
  const errors: unknown[] = [];
  try {
    // Exact name: a prefix match must never kill another session.
    if (launched && await sessionExists(`=${record.tmuxSession}`)) await killSession(`=${record.tmuxSession}`);
  } catch (error) {
    errors.push(error);
  }
  try {
    await updateRegistry((registry) => ({ ...registry, sessions: registry.sessions.filter((session) => session.id !== record.id) }));
  } catch (error) {
    errors.push(error);
  }
  try {
    await removeMultiRepoWorkspace(record);
  } catch (error) {
    errors.push(error);
  }
  if (isWorktreeSession(record) && record.worktreeOwnedByHub) {
    try {
      await removeOwnedWorktrees(record);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new Error(errors.map(errorMessage).join("; "));
}

async function savedSessionFile(source: ManagedSession): Promise<string> {
  if (!source.sessionFile) throw new Error(`Cannot fork ${source.title}: Pi session history is not saved yet`);
  try {
    await access(source.sessionFile, constants.R_OK);
    return source.sessionFile;
  } catch {
    throw new Error(`Cannot fork ${source.title}: Pi session history is not saved yet`);
  }
}

function findSession(registry: Parameters<typeof resolveSession>[0], id: string | undefined) {
  return resolveSession(registry, id) as ReturnType<typeof resolveSession> & { sessionFile?: string; status: string; updatedAt: number };
}

function sameWorkspaceIdentity(a: ManagedSession, b: ManagedSession): boolean {
  return a.tmuxSession === b.tmuxSession
    && a.cwd === b.cwd
    && equalStrings(a.additionalCwds, b.additionalCwds)
    && a.worktreeOwnedByHub === b.worktreeOwnedByHub
    && a.worktreePath === b.worktreePath
    && a.worktreeRepoRoot === b.worktreeRepoRoot
    && a.worktreeBranch === b.worktreeBranch
    && a.worktreeBaseBranch === b.worktreeBaseBranch
    && equalWorktrees(a.worktrees, b.worktrees);
}

function equalStrings(a: string[] | undefined, b: string[] | undefined): boolean {
  return (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((value, index) => value === b?.[index]);
}

function equalWorktrees(a: ManagedWorktree[] | undefined, b: ManagedWorktree[] | undefined): boolean {
  return (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((worktree, index) => {
    const other = b?.[index];
    return other !== undefined
      && worktree.path === other.path
      && worktree.repoRoot === other.repoRoot
      && worktree.branch === other.branch
      && worktree.baseBranch === other.baseBranch
      && worktree.role === other.role;
  });
}


export interface DeleteManagedSessionOptions {
  env?: NodeJS.ProcessEnv;
  /** With it, `id` must be the exact id of a parent that still carries this conversation and is not starting. */
  expected?: ExpectedSession;
}

export interface DeletedSession {
  id: string;
  title: string;
}

export interface DeletedSubagentSessions extends DeletedSession {
  count: number;
}

export interface FinishWorktreeSessionOptions {
  env?: NodeJS.ProcessEnv;
}

export interface FinishedWorktreeSession {
  id: string;
  title: string;
  branch: string;
  baseBranch: string;
  worktreePath: string;
  branchDeleted: boolean;
  count?: number;
}

export interface DiscardedWorktreeSession {
  id: string;
  title: string;
  branch: string;
  worktreePath: string;
  count?: number;
}

async function deleteManagedSessionImpl(id: string, options: DeleteManagedSessionOptions = {}): Promise<DeletedSession> {
  const env = options.env ?? process.env;
  const path = registryPath(env);
  const registry = await loadRegistry(path);
  assertExpectedSession(registry, id, options.expected, true);
  const session = targetSession(registry, id, options.expected);
  const ids = sessionCascadeIds(registry.sessions, session.id);
  const sessions = registry.sessions.filter((item) => ids.has(item.id));
  await removeSessions(sessions, path, env, options.expected && { ...options.expected, id: session.id });
  return { id: session.id, title: session.title };
}

async function deleteManagedSubagentSessionsImpl(id: string, options: DeleteManagedSessionOptions = {}): Promise<DeletedSubagentSessions> {
  const env = options.env ?? process.env;
  const path = registryPath(env);
  const registry = await loadRegistry(path);
  const session = resolveSession(registry, id);
  const ids = sessionCascadeIds(registry.sessions, session.id);
  ids.delete(session.id);
  const sessions = registry.sessions.filter((item) => ids.has(item.id));
  await removeSessions(sessions, path, env);
  return { id: session.id, title: session.title, count: sessions.length };
}

// The dashboard picks idle children from live status; only subagent rows still present are closed.
async function closeSubagentRowsImpl(ids: readonly string[], options: DeleteManagedSessionOptions = {}): Promise<number> {
  const env = options.env ?? process.env;
  const path = registryPath(env);
  const wanted = new Set(ids);
  const sessions = (await loadRegistry(path)).sessions.filter((item) => wanted.has(item.id) && isSubagentSession(item));
  await removeSessions(sessions, path, env);
  return sessions.length;
}

export function resolveSession(registry: import("../core/types.js").SessionsRegistry, id: string | undefined): ManagedSession {
  if (!id) throw new Error("Missing session id");
  const session = registry.sessions.find((item) => item.id === id || item.id.startsWith(id));
  if (!session) throw new Error(`Unknown session: ${id}`);
  return session;
}

/** With `expected`, the parent `expected.id` is checked again right before each kill command and inside the final registry update, so a replaced or starting row keeps its row, workspace and files. */
export async function removeSessions(sessions: ManagedSession[], path: string, env: NodeJS.ProcessEnv, expected?: ExpectedSession & { id: string }): Promise<void> {
  const ids = new Set(sessions.map((session) => session.id));
  await killSessions(sessions.map((item) => item.tmuxSession), expected && (async () => assertExpectedSession(await loadRegistry(path), expected.id, expected, true)));
  if (!expected) for (const item of sessions) await removeMultiRepoWorkspace(item, env);
  await updateRegistry((latest) => {
    if (expected) assertExpectedSession(latest, expected.id, expected, true);
    return { ...latest, sessions: latest.sessions.filter((item) => !ids.has(item.id)) };
  }, path);
  for (const item of sessions) await removeSessionFiles(item.id, env);
  if (expected) for (const item of sessions) await removeMultiRepoWorkspace(item, env);
}

/** A session's heartbeat and pending name command; an absent file is fine. */
export async function removeSessionFiles(id: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  for (const file of [heartbeatPath(id, env), helperCompactionPath(id, env), nameCommandPath(id, env)]) {
    await unlink(file).catch((error: unknown) => {
      if (!isErrno(error, "ENOENT")) throw error;
    });
  }
}

async function finishWorktreeSessionImpl(id: string, options: FinishWorktreeSessionOptions = {}): Promise<FinishedWorktreeSession> {
  const env = options.env ?? process.env;
  const path = registryPath(env);
  const registry = await loadRegistry(path);
  const session = resolveSession(registry, id);
  if (isSubagentSession(session)) throw new Error("Cannot finish subagent row");
  if (!isWorktreeSession(session) || session.worktreeOwnedByHub !== true) throw new Error("Selected session is not a hub-owned worktree");

  await assertWorktreesReady(session, env);
  const ids = sessionCascadeIds(registry.sessions, session.id);
  const sessions = registry.sessions.filter((item) => ids.has(item.id));
  for (const item of sessions) if (await sessionExists(item.tmuxSession)) await killSession(item.tmuxSession);
  let completedEvidence: WorktreeOperationEvidence[] | undefined;
  try {
    const finished = await finishOwnedWorktrees({ session, env });
    completedEvidence = finished.evidence;
    await archiveClosedWorktreeSession(session, path, env, "merged", finished.evidence);
    const primary = sessionWorktrees(session)[0]!;
    return { id: session.id, title: session.title, branch: primary.branch, baseBranch: primary.baseBranch, worktreePath: primary.path, branchDeleted: finished.evidence.every((item) => item.branchDeleted), count: finished.finished.length };
  } catch (error) {
    if (error instanceof PartialWorktreeFailure) await retainPartialWorktreeEvidence(session, path, "merged", error);
    else if (completedEvidence) await retainCompletedWorktreeEvidence(session, path, "merged", completedEvidence);
    throw error;
  }
}

async function discardWorktreeSessionImpl(id: string, options: FinishWorktreeSessionOptions = {}): Promise<DiscardedWorktreeSession> {
  const env = options.env ?? process.env;
  const path = registryPath(env);
  const registry = await loadRegistry(path);
  const session = resolveSession(registry, id);
  if (isSubagentSession(session)) throw new Error("Cannot discard subagent row");
  if (!isWorktreeSession(session) || session.worktreeOwnedByHub !== true) throw new Error("Selected session is not a hub-owned worktree");

  await assertWorktreesClean(session, env, "Worktree has uncommitted changes; commit or stash before discarding");
  const ids = sessionCascadeIds(registry.sessions, session.id);
  const sessions = registry.sessions.filter((item) => ids.has(item.id));
  for (const item of sessions) if (await sessionExists(item.tmuxSession)) await killSession(item.tmuxSession);
  const worktrees = sessionWorktrees(session);
  let completedEvidence: WorktreeOperationEvidence[] | undefined;
  try {
    const removed = await removeOwnedWorktrees(session, env);
    completedEvidence = removed.evidence;
    await archiveClosedWorktreeSession(session, path, env, "discarded", removed.evidence);
    const primary = worktrees[0]!;
    return { id: session.id, title: session.title, branch: primary.branch, worktreePath: primary.path, count: removed.finished.length };
  } catch (error) {
    if (error instanceof PartialWorktreeFailure) await retainPartialWorktreeEvidence(session, path, "discarded", error);
    else if (completedEvidence) await retainCompletedWorktreeEvidence(session, path, "discarded", completedEvidence);
    throw error;
  }
}

async function retainCompletedWorktreeEvidence(session: ManagedSession, path: string, outcome: WorktreeLifecycleOutcome, evidence: WorktreeOperationEvidence[]): Promise<void> {
  await updateRegistry((latest) => {
    const current = latest.sessions.find((item) => item.id === session.id);
    if (!current || !sameWorkspaceIdentity(current, session)) return latest;
    const updatedAt = Date.now();
    return upsertSession(latest, { ...current, worktreeLifecycle: lifecycleSnapshot(session, lifecycleRepositories(session, outcome, evidence, updatedAt), updatedAt), updatedAt: nextUpdatedAt(current.updatedAt) });
  }, path);
}

async function retainPartialWorktreeEvidence(session: ManagedSession, path: string, outcome: WorktreeLifecycleOutcome, error: PartialWorktreeFailure): Promise<void> {
  await updateRegistry((latest) => {
    const current = latest.sessions.find((item) => item.id === session.id);
    if (!current || !sameWorkspaceIdentity(current, session)) return latest;
    const remaining = remainingWorktreeSession(current, error.finished);
    const updatedAt = Date.now();
    return upsertSession(latest, { ...remaining, worktreeLifecycle: lifecycleSnapshot(session, lifecycleRepositories(session, outcome, error.evidence, updatedAt), updatedAt) });
  }, path);
}

async function archiveClosedWorktreeSession(
  original: ManagedSession,
  path: string,
  env: NodeJS.ProcessEnv,
  outcome: WorktreeLifecycleOutcome,
  evidence: WorktreeOperationEvidence[],
): Promise<void> {
  const latest = await loadRegistry(path);
  const parent = latest.sessions.find((item) => item.id === original.id);
  if (!parent || !sameWorkspaceIdentity(parent, original)) throw new Error("Session worktree identity changed during closeout; cleanup evidence was retained for recovery");
  const ids = sessionCascadeIds(latest.sessions, parent.id);
  const prepared = latest.sessions.filter((item) => ids.has(item.id));
  for (const item of prepared) if (await sessionExists(item.tmuxSession)) await killSession(item.tmuxSession);
  for (const item of prepared) if (await sessionExists(item.tmuxSession)) throw new Error(`Session restarted during closeout: ${item.title}`);

  const preparedIdentity = cascadeIdentity(prepared);
  const preparedStatus = new Map(prepared.map((item) => [item.id, item.status]));
  await updateRegistry((registry) => {
    const current = registry.sessions.find((item) => item.id === original.id);
    if (!current || !sameWorkspaceIdentity(current, original)) throw new Error("Session worktree identity changed during closeout");
    const currentIds = sessionCascadeIds(registry.sessions, current.id);
    const cascade = registry.sessions.filter((item) => currentIds.has(item.id));
    if (cascadeIdentity(cascade) !== preparedIdentity) throw new Error("Session cascade changed during closeout");
    if (cascade.some((item) => item.status === "starting" && preparedStatus.get(item.id) !== "starting")) throw new Error("Session restarted during closeout");
    return {
      ...registry,
      sessions: registry.sessions.map((item) => currentIds.has(item.id) ? { ...item, status: "stopped" as const, updatedAt: nextUpdatedAt(item.updatedAt) } : item),
    };
  }, path);

  for (const item of prepared) if (await sessionExists(item.tmuxSession)) throw new Error(`Session restarted before archival: ${item.title}`);

  const closedAt = Date.now();
  await updateRegistry((registry) => {
    const current = registry.sessions.find((item) => item.id === original.id);
    if (!current || !sameWorkspaceIdentity(current, original)) throw new Error("Session worktree identity changed before archival");
    const currentIds = sessionCascadeIds(registry.sessions, current.id);
    const cascade = registry.sessions.filter((item) => currentIds.has(item.id));
    if (cascade.some((item) => item.status !== "stopped") || cascadeIdentity(cascade) !== preparedIdentity) {
      throw new Error("Session restarted or cascade changed before archival");
    }
    const roots = lifecycleRepositories(original, outcome, evidence, closedAt);
    const primary = roots.find((item) => item.role === "primary") ?? roots[0]!;
    const retained: ManagedSession = {
      ...current,
      cwd: primary.sourcePath,
      additionalCwds: roots.filter((item) => item !== primary).map((item) => item.sourcePath),
      workspaceCwd: undefined,
      status: "stopped",
      bucket: "archived",
      bucketChangedAt: closedAt,
      worktreePath: undefined,
      worktreeRepoRoot: undefined,
      worktreeBranch: undefined,
      worktreeBaseBranch: undefined,
      worktreeOwnedByHub: undefined,
      worktrees: undefined,
      worktreeLifecycle: lifecycleSnapshot(original, roots, closedAt),
      updatedAt: nextUpdatedAt(current.updatedAt, closedAt),
    };
    return { ...registry, sessions: registry.sessions.filter((item) => !currentIds.has(item.id) || item.id === current.id).map((item) => item.id === current.id ? retained : item) };
  }, path);

  for (const item of prepared) {
    await removeMultiRepoWorkspace(item, env);
    await removeSessionFiles(item.id, env);
  }
}

function cascadeIdentity(sessions: ManagedSession[]): string {
  return sessions.map((item) => `${item.id}\0${item.tmuxSession}`).sort().join("\n");
}

function lifecycleRepositories(session: ManagedSession, outcome: WorktreeLifecycleOutcome, evidence: WorktreeOperationEvidence[], updatedAt: number): WorktreeLifecycleRepository[] {
  const byPath = new Map(evidence.map((item) => [item.worktree.path, item]));
  const current = sessionWorktrees(session).map((worktree): WorktreeLifecycleRepository => {
    const item = byPath.get(worktree.path);
    return {
      sourcePath: worktree.repoRoot,
      worktreePath: worktree.path,
      branch: worktree.branch,
      role: worktree.role,
      state: item?.removed ? "cleaned" : item?.failedOperation === "merge" ? "check-needed" : item ? "cleanup-pending" : "active",
      ...(item?.merged || (item && outcome === "discarded") ? { outcome } : {}),
      ...(item?.removed ? { verifiedAt: updatedAt } : {}),
      ...(item ? { branchDeleted: item.branchDeleted } : {}),
      ...(item?.issue ? { issue: item.issue } : {}),
    };
  });
  const paths = new Set(current.map((item) => item.worktreePath));
  return [...(session.worktreeLifecycle?.repositories ?? []).filter((item) => !paths.has(item.worktreePath)), ...current];
}

function lifecycleSnapshot(session: ManagedSession, repositories: WorktreeLifecycleRepository[], updatedAt: number): WorktreeLifecycleSnapshot {
  return {
    version: 1,
    recordId: `hub:${session.id}`,
    producer: "pi-agent-hub",
    revision: (session.worktreeLifecycle?.revision ?? 0) + 1,
    updatedAt,
    repositories,
  };
}

/** The session's tmux status bar in its own Pi theme; `visible: false` hides it while a pin shows the session. */
/** `name` overrides the tmux target, such as an exact `=name:` one. */
export async function configureSessionChrome(session: ManagedSession, visible?: boolean, exec?: TmuxExec, name = session.tmuxSession): Promise<void> {
  await configureManagedSessionStatusBar({ name, title: session.title, cwd: session.cwd, theme: await loadManagedSessionTheme(session), visible }, exec);
}

/**
 * The managed launch: Pi, after the optional prelude in the user's login shell. A clean exit closes the tmux
 * session; a non-zero one (Pi's or the prelude's) records its status on the session's `@pi_hub_exit` option and
 * keeps the pane, with its output, until a key is pressed. The wrapper is POSIX `sh` run by `/bin/sh`, so the
 * user's login shell only ever runs the prelude script, and Pi stays in the pane's foreground process group.
 */
export function managedPiCommand(input: { piArgs: string[]; prelude?: string; shell?: string }): string {
  const piCommand = `pi ${input.piArgs.map(shellQuote).join(" ")}`;
  const prelude = input.prelude?.trim();
  const shell = input.shell || process.env.SHELL || "/bin/sh";
  const run = prelude
    ? `${shellQuote(shell)} -lc ${shellQuote([
      prelude,
      "__pi_agent_hub_prelude_status=$?",
      "if [ $__pi_agent_hub_prelude_status -ne 0 ]; then exit $__pi_agent_hub_prelude_status; fi",
      `exec ${piCommand}`,
    ].join("\n"))}`
    : piCommand;
  // The command to run arrives as the wrapper's arguments, so it keeps its own quoting.
  const wrapper = [
    "\"$@\"",
    "status=$?",
    // A crashed Pi can leave the tty raw, where Enter sends CR and `read` would never return.
    `if [ $status -ne 0 ]; then tmux set-option -t "$TMUX_PANE" ${EXIT_STATUS_OPTION} $status; stty sane 2>/dev/null; echo; echo "Pi exited with status $status. Press Enter to close."; read -r key; fi`,
    "exit $status",
  ].join("; ");
  return `/bin/sh -c ${shellQuote(wrapper)} pi-agent-hub ${run}`;
}

export async function addManagedSession(input: SessionInput, runStart?: RunStart): Promise<ManagedSession> {
  return withLifecycleContext("add managed session", input.cwd, () => addManagedSessionImpl(input, runStart));
}

export async function startManagedSession(
  id: string,
  materializeWorkspace: (session: ManagedSession) => Promise<ManagedSession> = ensureMultiRepoWorkspace,
): Promise<void> {
  return withLifecycleContext("start managed session", id, () => startManagedSessionImpl(id, materializeWorkspace));
}

export async function stopManagedSession(id: string): Promise<void> {
  return withLifecycleContext("stop managed session", id, () => stopManagedSessionImpl(id));
}

export async function restartManagedSession(id: string, expected?: ExpectedSession): Promise<void> {
  return withLifecycleContext("restart managed session", id, () => restartManagedSessionImpl(id, expected));
}

export async function restartManagedSessionFresh(id: string, expected?: ExpectedSession): Promise<void> {
  return withLifecycleContext("restart managed session fresh", id, () => restartManagedSessionFreshImpl(id, expected));
}

export async function forkManagedSession(sourceId: string, input: ForkInput = {}): Promise<ManagedSession> {
  return withLifecycleContext("fork managed session", sourceId, () => forkManagedSessionImpl(sourceId, input));
}

export async function deleteManagedSession(id: string, options: DeleteManagedSessionOptions = {}): Promise<DeletedSession> {
  return withLifecycleContext("delete managed session", id, () => deleteManagedSessionImpl(id, options));
}

export async function deleteManagedSubagentSessions(id: string, options: DeleteManagedSessionOptions = {}): Promise<DeletedSubagentSessions> {
  return withLifecycleContext("delete managed subagents", id, () => deleteManagedSubagentSessionsImpl(id, options));
}

export async function closeSubagentRows(ids: readonly string[], options: DeleteManagedSessionOptions = {}): Promise<number> {
  return withLifecycleContext("close idle subagents", ids.join(","), () => closeSubagentRowsImpl(ids, options));
}

export async function finishWorktreeSession(id: string, options: FinishWorktreeSessionOptions = {}): Promise<FinishedWorktreeSession> {
  return withLifecycleContext("finish worktree session", id, () => finishWorktreeSessionImpl(id, options));
}

export async function discardWorktreeSession(id: string, options: FinishWorktreeSessionOptions = {}): Promise<DiscardedWorktreeSession> {
  return withLifecycleContext("discard worktree session", id, () => discardWorktreeSessionImpl(id, options));
}

async function withLifecycleContext<T>(operation: string, target: string, action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    throw contextualizeLifecycleError(operation, target, error);
  }
}

function contextualizeLifecycleError(operation: string, target: string, error: unknown): Error {
  if (error instanceof SessionTargetChanged) return error;
  const message = `${operation} ${target}: ${errorMessage(error)}`;
  if (error instanceof PartialWorktreeFailure) return new PartialWorktreeFailure(message, error.finished, error.remaining, error.evidence);
  return new Error(message, { cause: error });
}

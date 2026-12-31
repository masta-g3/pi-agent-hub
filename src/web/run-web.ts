import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { SessionsController } from "../app/controller.js";
import { createRegistryMutator, lifecycleWrite, startRefreshLoop, type RefreshLoopHandle } from "../app/refresh-loop.js";
import { buildNewFormContext } from "../app/run-tui.js";
import { changeQueuedMessage, checkForkSelection, editPromptHere, identifySession, interactionTarget, loadSessionConversation, loadSessionDrawing, loadSessionInteractionState, loadSessionModels, loadSessionPicture, loadSessionTool, readQueuedMessage, runSessionShortcut, sendSessionMessage, setSessionModel, showPromptVersion, stopSessionRun, submitSessionAnswer, takeBackMessages } from "../app/session-interaction.js";
import { unreadReplyReader } from "../app/unread-replies.js";
import { deleteManagedSession } from "../app/delete-session.js";
import { renameManagedSession } from "../app/session-commands.js";
import { checkedOutBranch } from "../app/git-reader.js";
import { addManagedSession, createHistoricalFork, forkManagedSession, restartManagedSession, restartManagedSessionFresh, SESSION_CHANGED, SESSION_STARTING, SessionTargetChanged, sourceCwds, startFork, type ExpectedSession } from "../app/session-lifecycle.js";
import { errorMessage, isErrno } from "../core/atomic-json.js";
import { effectiveDashboardShortcuts, effectiveStallMinutes, effectiveWorktreeDefault } from "../core/config.js";
import { listFolder } from "../core/folders.js";
import { CLI_COMMAND } from "../core/names.js";
import { historicalForkSource, loadRegistry } from "../core/registry.js";
import { missedRestore } from "../core/session-undo.js";
import { sameInteractionTarget } from "../core/session-interaction.js";
import { projectName } from "./inbox.js";
import { startProjectColors } from "./project-colors.js";
import { loadRepoHistory, mergeRepoCwds, rankedRepoCwds } from "../core/repo-history.js";
import { loadSessionFavorites, saveSessionFavorite } from "../core/session-favorites.js";
import { isWorktreeSession, sessionWorktrees } from "../core/worktree.js";
import type { SessionClosure } from "../core/types.js";
import { clearWebStatus, writeWebStatus } from "../core/web-status.js";
import { createPushSender, createRequestNotifier } from "./push.js";
import { displayTitle } from "./inbox.js";
import { createWebServer, webAssetsDir, type LifecycleTarget, type WebServerDeps } from "./server.js";
import { stateSweeper } from "../app/state-sweep.js";
import { DEFAULT_WEB_PORT } from "./port.js";
import { startWebTheme } from "./theme.js";
import { cleanupRetiredSessionMetadata } from "../app/state-migration.js";

/** As many as the repository history keeps; the form has a filter. */
const NEW_SESSION_REPOS = 50;
const RESUME_SETTLE_MS = 60_000;

/** A headless dashboard: the same refresh and registry bookkeeping as the TUI, serving the web app on loopback. */
export async function runWeb(options: { port?: number } = {}): Promise<void> {
  const port = options.port ?? DEFAULT_WEB_PORT;
  // Installed first: a signal during startup still runs the one cleanup in serveUntilShutdown().
  const shutdown = new AbortController();
  process.once("SIGINT", () => shutdown.abort());
  process.once("SIGTERM", () => shutdown.abort());
  const instanceId = randomUUID();
  await cleanupRetiredSessionMetadata();
  const controller = new SessionsController();
  await controller.refresh();

  const shortcuts = await effectiveDashboardShortcuts();
  const stallMinutes = await effectiveStallMinutes();
  const historyCwds = rankedRepoCwds((await loadRepoHistory()).repos);

  const push = createPushSender();
  const notifier = createRequestNotifier(controller.snapshot().sessions, (message, kind) => {
    // Push is best effort; a failed delivery must not stop the refresh loop.
    push.notify(message, kind).then(
      (failures) => { for (const failure of failures) console.error(`${CLI_COMMAND} web: push failed: ${failure}`); },
      (error: unknown) => { console.error(`${CLI_COMMAND} web: push failed: ${error instanceof Error ? error.message : String(error)}`); },
    );
  }, Date.now(), controller.lastRefresh.failures);

  // Resolved once before the server listens, so the first page already has the theme; a failed read never blocks startup.
  const theme = await startWebTheme({ report: (message) => console.error(`${CLI_COMMAND} web: theme not loaded: ${message}`) });
  const colors = await startProjectColors({ report: (message) => console.error(`${CLI_COMMAND} web: project colors: ${message}`) });
  /** Every project shown has a color while the switch is on; the write is rare and never fails. */
  const colorProjects = async (): Promise<boolean> => {
    if (!theme.marks().projectColors) return false;
    const rows = controller.snapshot().sessions.filter((session) => session.kind !== "subagent");
    const names = (of: typeof rows) => [...new Set(of.map(projectName))].filter(Boolean);
    return colors.observe({ names: names(rows), current: names(rows.filter((session) => session.bucket !== "archived")) });
  };
  await colorProjects();
  let stopped = false;
  let stopLoop: RefreshLoopHandle | undefined;
  const writes = webWrites({ controller, mutate: (action) => mutate(action) });
  const web = createWebServer({
    staticDir: webAssetsDir(),
    sessions: () => controller.snapshot().sessions,
    loadState: loadSessionInteractionState,
    checkedOutBranch,
    loadConversation: (target, options) => loadSessionConversation(target, { ...options, limit: 20, tools: true, live: true }),
    loadPicture: loadSessionPicture,
    loadTool: loadSessionTool,
    loadDrawing: loadSessionDrawing,
    submitAnswer: submitSessionAnswer,
    sendMessage: sendSessionMessage,
    readQueued: readQueuedMessage,
    changeQueued: changeQueuedMessage,
    messageEdit: { send: editPromptHere, show: showPromptVersion },
    stop: stopSessionRun,
    takeBack: takeBackMessages,
    loadModels: loadSessionModels,
    identify: identifySession,
    keepHelperTask: (id, task) => controller.keepHelperTask(id, task),
    setModel: setSessionModel,
    touch: (id) => mutate(() => controller.touchSession(id)),
    shortcuts,
    stallMinutes,
    runShortcut: runSessionShortcut,
    ...writes,
    newSession: webNewSession({ controller, mutate: (action) => mutate(action), historyCwds }),
    usage: () => controller.snapshot().usage,
    theme: theme.current,
    marks: theme.marks,
    projectSlot: colors.slot,
    themes: {
      choices: theme.choices,
      preview: theme.preview,
      async save(change) {
        const note = await theme.save(change, controller.snapshot().registry.sessions);
        await colorProjects();
        // Every open page changes now, not at the next refresh.
        web.publish();
        return note;
      },
    },
    instanceId,
    push,
  });
  const sweepState = stateSweeper();
  const readReplies = unreadReplyReader(controller, loadSessionInteractionState, () => { if (!stopped) web.publish(); });
  const afterRefresh = () => {
    // Beside archive pruning: at most hourly, off the refresh path, so a slow probe never delays a tick.
    void sweepState().catch((error: unknown) => console.error(`${CLI_COMMAND} web: state cleanup failed: ${error instanceof Error ? error.message : String(error)}`));
    web.publish();
    void readReplies();
    void colorProjects().then((given) => { if (given && !stopped) web.publish(); });
    const refreshed = controller.lastRefresh;
    notifier.observe(controller.snapshot().sessions, refreshed.at, refreshed.failures);
  };
  const render = { requestRender() {} };
  let lastRefreshFailure: string | undefined;
  const reportRefreshFailure = (message: string | undefined) => {
    if (message !== undefined && message !== lastRefreshFailure) console.error(`${CLI_COMMAND} web: refresh failed: ${message}`);
    lastRefreshFailure = message;
  };
  const mutate = createRegistryMutator({
    async pause() {
      const loop = stopLoop;
      stopLoop = undefined;
      await loop?.stop();
    },
    resume(refreshed) { if (!stopped) stopLoop = startRefreshLoop(controller, render, afterRefresh, reportRefreshFailure, !refreshed); },
    async refresh() { await controller.refresh(); afterRefresh(); reportRefreshFailure(controller.observationFailure); },
    render() {},
  });

  await serveUntilShutdown({
    signal: shutdown.signal,
    listen: () => new Promise<void>((resolve, reject) => {
      web.server.once("error", reject);
      web.server.listen(port, "127.0.0.1", () => {
        // Started before any request can reach the mutator, whose resume would otherwise start a second loop.
        stopLoop = startRefreshLoop(controller, render, afterRefresh, reportRefreshFailure);
        resolve();
      });
    }),
    publish: () => writeWebStatus({ pid: process.pid, port, instanceId, startedAt: Date.now() }),
    started() {
      console.log(`${CLI_COMMAND} web: http://127.0.0.1:${port}
Share with your own devices:  tailscale serve --bg ${port}
Stop sharing:                 tailscale serve reset`);
    },
    async cleanup() {
      stopped = true;
      theme.stop();
      await stopLoop?.stop();
      await web.close();
      await clearWebStatus(process.pid);
    },
  });
}

/** The New session form: what it offers, a start through the terminal's own create, and saving a favorite. */
export function webNewSession(deps: {
  controller: SessionsController;
  mutate: ReturnType<typeof createRegistryMutator>;
  historyCwds: string[];
}): NonNullable<WebServerDeps["newSession"]> {
  const { controller, mutate } = deps;
  let historyCwds = deps.historyCwds;
  /** Worktree creates run one after another: two at once on one branch could each fail on the other's. */
  let worktrees: Promise<unknown> = Promise.resolve();
  return {
    /**
     * The dashboard's known repositories, without worktrees or workspaces made for one session or ticket, so the phone starts sessions only in source repos.
     * No launch directory: where the headless server was started says nothing about the user's projects.
     */
    async options() {
      const sessions = controller.snapshot().registry.sessions;
      const worktrees = new Set(sessions.flatMap((session) => sessionWorktrees(session).map((worktree) => worktree.path)));
      const known = distinctDirectories(buildNewFormContext({ cwd: "", sessions, historyCwds }).knownCwds?.filter((cwd) => !worktrees.has(cwd)) ?? []).slice(0, NEW_SESSION_REPOS);
      // A favorites file that cannot be read must not stop a start in a known repository.
      const { favorites, favoritesError } = await loadSessionFavorites().then(
        (store) => ({ favorites: [...store.favorites].sort((a, b) => a.name.localeCompare(b.name)), favoritesError: undefined }),
        (error: unknown) => ({ favorites: [], favoritesError: errorMessage(error) }));
      const missing = [...new Set([...known, ...favorites.flatMap((favorite) => favorite.cwds)])].filter((cwd) => !isDirectory(cwd));
      const gone = new Set(missing);
      return {
        repos: [...known.filter((cwd) => !gone.has(cwd)), ...known.filter((cwd) => gone.has(cwd))],
        favorites, missing, worktree: await effectiveWorktreeDefault(),
        ...(favoritesError ? { favoritesError } : {}),
        groups: [...new Set(sessions.filter((session) => session.kind !== "subagent").map((session) => session.group))],
      };
    },
    folders: (path = "~") => listFolder(path),
    async create(input) {
      const add = async () => {
        assertDirectories([input.cwd, ...(input.additionalCwds ?? [])]);
        // Only the registration and launch hold the action queue: a large checkout must not hold up other actions.
        return addManagedSession(input, (start) => lifecycleWrite(mutate, start));
      };
      const adding = input.worktree ? worktrees.then(add) : add();
      if (input.worktree) worktrees = adding.catch(() => {});
      const created = await adding.catch((error: unknown) => {
        // The reason alone: the form already shows what was being started, and a launch command would hide its own error.
        throw new Error(errorMessage(error).replace(`add managed session ${input.cwd}: `, "").replace(/^fatal: /u, "").replace(/^tmux [\s\S]*? failed: /u, "Pi did not start: "));
      });
      historyCwds = mergeRepoCwds(sourceCwds(input, created), historyCwds);
      return created.id;
    },
    async saveFavorite(name, cwds, instructions) {
      assertDirectories(cwds);
      // Saving appends, so the new favorite is the last one.
      return (await saveSessionFavorite(name, cwds, undefined, instructions)).favorites.at(-1)!;
    },
  };
}

/** The app functions the web's writes call; a test replaces one to act as a second Hub process would. */
export interface WebApps {
  restart(id: string, expected: ExpectedSession): Promise<void>;
  restartFresh(id: string, expected: ExpectedSession): Promise<void>;
  fork: typeof forkManagedSession;
  forkFromMessage: typeof createHistoricalFork;
  delete(id: string, expected: ExpectedSession): Promise<{ id: string }>;
  rename(id: string, title: string, expected: ExpectedSession): Promise<void>;
}

const APPS: WebApps = {
  restart: restartManagedSession,
  restartFresh: restartManagedSessionFresh,
  fork: forkManagedSession,
  forkFromMessage: createHistoricalFork,
  delete: (id, expected) => deleteManagedSession(id, { expected }),
  rename: renameManagedSession,
};

type WebWrites = Pick<WebServerDeps, "acknowledge" | "snooze" | "open" | "resume" | "restart" | "fork" | "messageFork" | "rename" | "moveGroup" | "deleteSession" | "removeHelpers" | "undo" | "lifecycle">;

/**
 * The web's registry and lifecycle writes. `mutate` is the web's serialized registry mutator; `lifecycle` the same,
 * keeping a result whose follow-up refresh failed. Each lifecycle write re-reads the row inside the mutator for a fast,
 * precise refusal; restart, fork and delete then pass `expected` so the app function checks again as its last step
 * before any effect, which also covers a change another Hub process makes after this check.
 */
export function webWrites(deps: {
  controller: SessionsController;
  mutate: ReturnType<typeof createRegistryMutator>;
  apps?: WebApps;
  now?: () => number;
}): WebWrites {
  const { controller, mutate } = deps;
  const lifecycle = <T>(action: () => Promise<T>) => lifecycleWrite(mutate, action);
  const apps = deps.apps ?? APPS;
  const now = deps.now ?? Date.now;
  /** When each session was last restarted from the web. */
  const restarted = new Map<string, number>();

  /** The latest row, refreshed inside the queue: the exact parent the page displayed, or a refusal. */
  const latest = async (id: string, expected: ExpectedSession, idle = false) => {
    // Read before the refresh, which can rewrite another process's `starting` row as stopped or failed.
    if (idle && (await loadRegistry()).sessions.find((session) => session.id === id)?.status === "starting") throw new Error(SESSION_STARTING);
    await controller.refresh();
    const row = controller.snapshot().sessions.find((session) => session.id === id);
    if (!row || row.kind === "subagent" || row.piSessionId !== expected.piSessionId) throw new Error(SESSION_CHANGED);
    return row;
  };

  /** One dispatcher for every web restart, so the settle guard covers Resume and both Restart modes. */
  const restart = (id: string, mode: "resume" | "new", expected: ExpectedSession, stoppedOnly: boolean) => lifecycle(async () => {
    // Checked again inside the queue: a second tap must not stop a session the first tap restarted.
    const row = await latest(id, expected, true);
    if (stoppedOnly && row.status !== "stopped" && row.status !== "error") throw new Error(SESSION_CHANGED);
    if (row.status === "starting") throw new Error(SESSION_STARTING);
    // The old Pi's heartbeat can read as stopped until the new Pi reports, so a repeat tap could kill the new Pi.
    if (now() - (restarted.get(id) ?? Number.NEGATIVE_INFINITY) < RESUME_SETTLE_MS) throw new Error(SESSION_STARTING);
    try {
      await (mode === "new" ? apps.restartFresh(id, expected) : apps.restart(id, expected));
    } catch (error) {
      // Only a refusal of the target is known to have done nothing; any later failure may follow a launch.
      if (!(error instanceof SessionTargetChanged)) restarted.set(id, now());
      throw error;
    }
    restarted.set(id, now());
  });

  const target = (expected: LifecycleTarget) => ({ piSessionId: expected.piSessionId, strict: true, ...(expected.section ? { section: expected.section } : {}) });

  return {
    // Kept when the refresh after it fails, like the lifecycle writes, so its undo receipt is not lost.
    acknowledge: (id, requestId, dismiss, expected) => lifecycle(() => controller.acknowledgeSession(id, Date.now(), requestId, dismiss, expected)),
    snooze: {
      // Kept when the refresh after it fails, as Mark read is: the registry write already landed.
      later: (id, until, expected) => lifecycle(() => controller.snoozeRequest(id, until, expected, now())),
      wake: (id, expected) => lifecycle(() => controller.wakeRequest(id, expected, now())),
    },
    open: (id, expected) => mutate(() => controller.touchSession(id, now(), undefined, { piSessionId: expected.piSessionId, strict: true })),
    resume: (id, expected) => restart(id, "resume", expected, true),
    restart: (id, mode, expected) => restart(id, mode, expected, false),
    async fork(id, input, expected) {
      const fork = await startFork(lifecycle, input.compact, async (hooks) => {
        await latest(id, expected);
        return apps.fork(id, { group: input.group, expected, ...hooks });
      });
      const { note, error } = await fork.finished;
      if (error) throw new Error(error);
      return { id: fork.id, ...(note ? { note } : {}) };
    },
    messageFork: {
      check: checkForkSelection,
      create: (input) => lifecycle(async () => {
        // A replaced conversation or bridge is refused before the engine; it checks both again with the branch.
        const { source } = input;
        let row: Awaited<ReturnType<typeof latest>>;
        try { row = await latest(source.managedId, source); }
        catch (error) { return { status: "refused" as const, reason: error instanceof Error ? error.message : String(error) }; }
        const current = interactionTarget(row);
        if (!current || !sameInteractionTarget(current, source)) return { status: "refused" as const, reason: SESSION_CHANGED };
        return apps.forkFromMessage(input);
      }),
      find: async (id, attempt) => {
        const registry = await loadRegistry();
        if (!registry.sessions.some((row) => row.id === id && row.kind !== "subagent" && row.piSessionId === attempt.piSessionId)) return { status: "not-confirmed" };
        const forks = registry.sessions.filter((row) => row.kind !== "subagent" && row.forkOrigin?.submissionId === attempt.submissionId);
        const origin = forks[0]?.forkOrigin;
        if (forks.length !== 1 || !origin || origin.sourceId !== id || origin.sourcePiSessionId !== attempt.piSessionId || origin.entryId !== attempt.entryId) return { status: "not-confirmed" };
        // A reservation is not proof that the fork was saved.
        if (forks[0]!.pendingFork) return { status: "pending" };
        return historicalForkSource(registry, forks[0]!.id) ? { status: "found", forkId: forks[0]!.id, forkPiSessionId: origin.piSessionId } : { status: "not-confirmed" };
      },
    },
    // Not queued: it writes no registry row and waits up to 5 s for Pi; the heartbeat it acts on carries the check.
    rename: (id, title, expected) => apps.rename(id, title, expected),
    moveGroup: (id, group, expected) => lifecycle(() => controller.moveSessionToGroup(id, group, undefined, { piSessionId: expected.piSessionId, strict: true })),
    deleteSession: (id, title, expected) => lifecycle(async () => {
      // The refresh loop is paused for the whole queued step, so nothing restarts the row between check and delete.
      const row = await latest(id, expected, true);
      if (isWorktreeSession(row)) throw new Error("Finish or discard its worktree in the dashboard first");
      if (displayTitle(row) !== title) throw new Error(SESSION_CHANGED);
      const deleted = await apps.delete(id, expected);
      controller.removeSession(deleted.id);
    }),
    // The entry is taken out first, inside the queue: two requests with one token apply it once, and a refused undo stays spent.
    undo: (take) => lifecycle(async () => {
      const undo = take();
      if (!("removed" in undo)) return controller.undoChange(undo);
      const restored = controller.restoreEnded(undo.removed).length;
      const missed = missedRestore(undo.removed.length, restored, controller.snapshot().sessions.some((session) => session.id === undo.sessionId));
      if (!restored) throw new Error(missed);
      return missed;
    }),
    removeHelpers: (endings) => lifecycle(async () => {
      const removed = controller.removeEnded(endings);
      if (!removed.length) throw new Error("No longer in the list");
      return removed;
    }),
    // Labels only, except that Archive ends failed and stopped subagents. The terminal dashboard closes a pin when it sees the archive.
    lifecycle: {
      archive: (id, closure: SessionClosure | undefined, expected) => lifecycle(() =>
        closure ? controller.closeSession(id, closure, target(expected)) : controller.moveSessionToBucket(id, "archived", undefined, target(expected))),
      backlog: (id, expected) => lifecycle(() => controller.moveSessionToBucket(id, "backlog", undefined, target(expected))),
      restore: (id, expected) => lifecycle(async () => {
        if (!expected.bucket) throw new Error(SESSION_CHANGED);
        return controller.restoreSessionBucket(id, undefined, { piSessionId: expected.piSessionId, strict: true, bucket: expected.bucket, ...(expected.closure ? { closure: expected.closure } : {}) });
      }),
    },
  };
}

/** A path that cannot be resolved stands for itself; the form lists it as not available. */
const UNRESOLVED = ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP"];

function isDirectory(path: string): boolean {
  try { return statSync(path).isDirectory(); }
  catch (error) { if (UNRESOLVED.some((code) => isErrno(error, code))) return false; throw error; }
}

function assertDirectories(cwds: readonly string[]): void {
  const missing = cwds.find((cwd) => !isDirectory(cwd));
  if (missing) throw new Error(`Folder not available: ${missing}`);
}

/** Each real directory once, in its first spelling: `/tmp/x` and `/private/tmp/x` are one. */
export function distinctDirectories(cwds: readonly string[]): string[] {
  const seen = new Set<string>();
  return cwds.filter((cwd) => {
    let real = cwd;
    try { real = realpathSync.native(cwd); } catch (error) { if (!UNRESOLVED.some((code) => isErrno(error, code))) throw error; }
    if (seen.has(real)) return false;
    seen.add(real);
    return true;
  });
}

/**
 * Listen, publish this process's record, then serve until the signal aborts. One cleanup runs however startup ends,
 * so a failed publication or an early signal never leaves a listener without a record or a record without a listener.
 */
export async function serveUntilShutdown(steps: {
  signal: AbortSignal;
  listen(): Promise<void>;
  publish(): Promise<void>;
  started(): void;
  cleanup(): Promise<void>;
}): Promise<void> {
  try {
    await steps.listen();
    await steps.publish();
    if (steps.signal.aborted) return;
    steps.started();
    await new Promise<void>((resolve) => {
      if (steps.signal.aborted) resolve();
      else steps.signal.addEventListener("abort", () => resolve(), { once: true });
    });
  } finally {
    await steps.cleanup();
  }
}

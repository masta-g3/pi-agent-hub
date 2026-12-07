import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import { startSessionInteraction } from "./session-interaction.js";
import type { PiModelInfo, ThinkingLevelName } from "../core/session-interaction.js";
import { forkResetReady } from "./fork-compact.js";
import { join } from "node:path";
import { FORK_COMPACT_ENV, KIND_ENV, PARENT_ID_ENV, SESSION_ID_ENV, STATE_ENV, WORKTREE_GUIDANCE_ENV } from "../core/names.js";
import { WORKTREE_GUIDANCE_MAX_LENGTH } from "../core/worktree-context.js";
import { sessionsStateDir } from "../core/paths.js";
import { plainTerminalText } from "../core/terminal-text.js";
import { loadThemeCommand } from "../core/theme-command.js";
import { loadNameCommand, NAME_COMMAND_TIMEOUT_MS } from "../core/name-command.js";
import { colorFromAnsi } from "../core/theme-color.js";
import { HEARTBEAT_INTERVAL_MS, HEARTBEAT_STALE_MS } from "../core/status.js";
import { ACTION_DETAIL_MAX, ACTIVITY_RECENT_MAX, parseEntryOrchestration, parseWorkflowEntry } from "../core/heartbeat.js";
import { registerMcpTools } from "../mcp/register-tools.js";
import { parseSessionContext } from "../core/session-context.js";
import { writeJsonAtomic } from "../core/atomic-json.js";
import type { ActiveThemeSnapshot, ActiveThemeToken, Heartbeat, HeartbeatOperation, SessionAction, SessionOrchestration, WorkflowLens, WorkflowRuntimeSnapshot } from "../core/types.js";

type PiTheme = {
  name?: string;
  sourcePath?: string;
  getFgAnsi?: (token: string) => string;
};

type PiContext = {
  cwd: string;
  hasUI?: boolean;
  isIdle?: () => boolean;
  hasPendingMessages?: () => boolean;
  abort?: () => void;
  compact: (options?: { customInstructions?: string; onComplete?: () => void; onError?: (error: Error) => void }) => void;
  ui?: {
    theme?: PiTheme;
    getEditorText?: () => string;
    getTheme?: (name: string) => Theme | undefined;
    notify?: (message: string, type?: "info" | "warning" | "error") => void;
    setTheme?: (theme: string | Theme) => unknown;
  };
  model?: PiModelInfo;
  modelRegistry?: { getAvailable?: () => PiModelInfo[] };
  scopedModels?: readonly { model: PiModelInfo }[];
  getContextUsage?: () => { tokens: number | null; contextWindow: number } | undefined;
  thinkingLevel?: string;
  sessionManager?: {
    getSessionFile?: () => string | undefined;
    getSessionId?: () => string | undefined;
    getBranch?: () => unknown[] | undefined;
    getHeader?: () => { timestamp?: unknown } | null | undefined;
  };
};

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");

/** Timer work: a failed heartbeat write is retried on the next tick and must never reach Pi as an unhandled rejection, which ends the process. `heartbeat()` reports the failure. */
function background(work: Promise<unknown>): void { void work.catch(() => undefined); }
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
type PiAgentHubGlobal = typeof globalThis & { [EXTENSION_KEY]?: true };

// statusLineBg and selectedBg are background tokens Pi's getFgAnsi cannot
// capture; disk theme resolution supplies them instead.
const THEME_TOKENS: Exclude<ActiveThemeToken, "statusLineBg" | "selectedBg">[] = ["accent", "success", "warning", "error", "muted", "dim", "text", "border"];

// Soft contract with rules/extensions/workflow-runtime. Invalid or absent
// base workflow metadata hides the rail; invalid mode decoration is omitted.
const WORKFLOW_RUNTIME_ENTRY = "workflow-runtime";
const SESSION_CONTEXT_ENTRY = "pi-agent-hub-context";
const STARTUP_HEARTBEAT_DELAYS_MS = [250, 1_000, 3_000];
const SETTLED_HEARTBEAT_DELAYS_MS = [1_000, 3_000, 6_000];
const COMMAND_INTERVAL_MS = 1_000;
const FORK_COMPACT_INSTRUCTIONS = "This session branches from the prior conversation. Another agent will continue that prior work. Preserve product decisions and unresolved context from the discussion that code and docs cannot show. Stop pursuing the prior task and wait for a new task from the user, which may be related or unrelated.";
/** Runs Pi's reload for a `/reload` sent from the dashboard or the phone inbox. */
const RELOAD_COMMAND = "hub-reload";
const FORK_RESET_TIMEOUT_MS = 5_000;
const FORK_RESET_POLL_MS = 50;
const FORK_ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{16,80}$/;

export const DASHBOARD_NOTE = `## Hub dashboard
The user supervises this session from the pi-hub dashboard and usually does not read this transcript. They see the session title, ticket subtitle, workflow position, and your explicit requests.

- Need a decision: use ask_user_question if available. Make it self-contained: the decision, the context needed to choose, 2-4 concrete options with trade-offs, and your recommended option first. Do not assume the user read earlier chat.
- Lead with the question in one sentence; put the context needed to choose in option descriptions or previews.
- Work ready or blocked: use hand_off if available, with the outcome or blocker, the recommended next action, and an evidence path.
- Do not ask only in plain chat text; it is easy to miss. Do not use these tools for routine progress.
- A dashboard reply approves only what it says. Follow existing tool and workflow rules.`;

export default function piAgentHubExtension(pi: ExtensionAPI, dependencies: {
  startInteraction?: typeof startSessionInteraction;
  registerMcp?: typeof registerMcpTools;
} = {}) {
  const globalState = globalThis as PiAgentHubGlobal;
  if (globalState[EXTENSION_KEY]) return;
  globalState[EXTENSION_KEY] = true;

  const extensionStartedAt = Date.now();
  let currentState: Heartbeat["state"] = "starting";
  let stateSince = extensionStartedAt;
  const rawForkAttempt = process.env[FORK_COMPACT_ENV];
  const forkAttempt = rawForkAttempt && FORK_ATTEMPT_PATTERN.test(rawForkAttempt) ? rawForkAttempt : undefined;
  let forkCompactPending = rawForkAttempt !== undefined;
  let forkCompactOperation: HeartbeatOperation | undefined;
  let startupGeneration = 0;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let commandTimer: ReturnType<typeof setInterval> | undefined;
  let startupHeartbeatTimers: ReturnType<typeof setTimeout>[] = [];
  let startupCompactionTimer: ReturnType<typeof setTimeout> | undefined;
  let settledHeartbeatTimers: ReturnType<typeof setTimeout>[] = [];
  let compactionSnapshot: { state: Heartbeat["state"]; stateSince: number } | undefined;
  let compactionWatchdog: ReturnType<typeof setTimeout> | undefined;
  let lifecycleRevision = 0;
  let promptSnapshot: { state: Heartbeat["state"]; stateSince: number; ownedRevision: number } | undefined;
  let heartbeatWrite: Promise<void> = Promise.resolve();
  let heartbeatFailing = false;
  // Tool names and one short argument only; the dashboard shows what the agent is doing, never tool output.
  const running = new Map<string, SessionAction>();
  let recentActions: SessionAction[] = [];
  let runCalls = 0;
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  let activityCtx: PiContext | undefined;
  const publishActivity = (ctx: PiContext) => {
    activityCtx = ctx;
    activityTimer ??= setTimeout(() => {
      activityTimer = undefined;
      if (activityCtx) background(heartbeat(currentState, activityCtx));
    }, ACTIVITY_HEARTBEAT_DELAY_MS);
  };
  let lastThemeRevision: string | undefined;
  let lastNameRevision: string | undefined;
  let acceptingNameCommands = false;
  let mcpCleanup: (() => Promise<void>) | undefined;
  let mcpAbort: AbortController | undefined;
  let interaction: Awaited<ReturnType<typeof startSessionInteraction>> | undefined;

  async function applyThemeCommand(ctx: PiContext): Promise<boolean> {
    if (!process.env[SESSION_ID_ENV] || ctx.hasUI === false || !ctx.ui?.getTheme || !ctx.ui.setTheme) return false;
    try {
      const command = await loadThemeCommand();
      if (!command || command.revision === lastThemeRevision) return false;
      lastThemeRevision = command.revision;
      if (command.updatedAt <= extensionStartedAt) return false;
      const theme = ctx.ui.getTheme(command.resolvedTheme);
      if (!theme) return false;
      ctx.ui.setTheme(theme);
      return true;
    } catch {
      return false;
    }
  }

  async function applyNameCommand(ctx: PiContext): Promise<void> {
    const id = process.env[SESSION_ID_ENV];
    if (!id || process.env.PI_TMUX_SUBAGENTS_JOB_ID || !acceptingNameCommands) return;
    try {
      const command = await loadNameCommand(id);
      if (!acceptingNameCommands || !command || command.revision === lastNameRevision
        || command.piSessionId !== ctx.sessionManager?.getSessionId?.()
        || command.updatedAt <= extensionStartedAt || command.updatedAt > Date.now()
        || Date.now() - command.updatedAt >= NAME_COMMAND_TIMEOUT_MS) return;
      lastNameRevision = command.revision;
      if (sessionContextSnapshot(ctx)?.ticket) return;
      pi.setSessionName(command.name);
      await heartbeat(currentState, ctx);
    } catch {
      // The caller requires heartbeat confirmation and reports a timeout on failure.
    }
  }

  /** Republishes the current state; reads it after the theme await so a newer transition is not overwritten. */
  async function refreshHeartbeat(ctx: PiContext) {
    await applyThemeCommand(ctx);
    await heartbeat(currentState, ctx);
  }

  async function publishLifecycle(state: Heartbeat["state"], ctx: PiContext, message?: string, stateSinceOverride?: number) {
    const revision = ++lifecycleRevision;
    interaction?.lifecycleChanged();
    // The state is current from now: a prompt opening during the theme step saves it to restore.
    if (state !== currentState || stateSinceOverride !== undefined) {
      currentState = state;
      stateSince = stateSinceOverride ?? Date.now();
    }
    await applyThemeCommand(ctx);
    // A prompt, compaction or later transition during the theme step owns the state now.
    if (revision !== lifecycleRevision) return;
    await heartbeat(state, ctx, message, stateSinceOverride);
  }

  async function heartbeat(state: Heartbeat["state"], ctx: PiContext, message?: string, stateSinceOverride?: number) {
    // pi-tmux-subagents child bootstrap owns its richer Agent Hub heartbeat.
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID) return;
    const id = process.env[SESSION_ID_ENV];
    if (!id) return;
    if (state !== currentState || stateSinceOverride !== undefined) {
      currentState = state;
      stateSince = stateSinceOverride ?? Date.now();
    }
    const file = join(process.env[STATE_ENV] ?? sessionsStateDir(), "heartbeats", `${id}.json`);
    // Unknown right after a compaction, until the next model response.
    const usage = state === "shutdown" ? undefined : ctx.getContextUsage?.();
    const write = heartbeatWrite.then(async () => {
      await writeJsonAtomic(file, {
        managedSessionId: id,
        ...(state !== "shutdown" && interaction ? { interaction: { version: 1 as const, instanceId: interaction.target.instanceId } } : {}),
        cwd: ctx.cwd,
        piSessionFile: ctx.sessionManager?.getSessionFile?.(),
        piSessionId: ctx.sessionManager?.getSessionId?.(),
        state,
        stateSince,
        message,
        updatedAt: Date.now(),
        kind: process.env[KIND_ENV] as "subagent" | undefined,
        parentId: process.env[PARENT_ID_ENV],
        agentName: process.env.PI_SUBAGENT_AGENT,
        taskPreview: process.env.PI_SUBAGENT_TASK_PREVIEW,
        resultPath: process.env.PI_SUBAGENT_RESULT_PATH,
        activeTheme: activeTheme(ctx),
        piSessionName: normalizedName(pi.getSessionName?.()),
        context: sessionContextSnapshot(ctx),
        ...workflowFields(ctx),
        ...(state !== "shutdown" && (running.size || recentActions.length || runCalls) ? { activity: {
          ...(running.size ? { current: [...running.values()].at(-1)! } : {}),
          ...(recentActions.length ? { recent: recentActions } : {}),
          ...(runCalls ? { calls: runCalls } : {}),
        } } : {}),
        ...(forkCompactOperation ? { operation: forkCompactOperation } : {}),
        ...(state !== "shutdown" && ctx.model?.provider && ctx.model.id
          ? { model: { provider: ctx.model.provider, id: ctx.model.id, ...(ctx.thinkingLevel ? { thinking: ctx.thinkingLevel } : {}) } } : {}),
        ...(usage && typeof usage.tokens === "number" && usage.contextWindow > 0 ? { contextUsage: { tokens: usage.tokens, window: usage.contextWindow } } : {}),
      } satisfies Heartbeat);
    });
    // One notice per outage: callers that Pi does not await drop the error, and every tick would repeat it.
    heartbeatWrite = write.then(() => { heartbeatFailing = false; }, (error: unknown) => {
      if (!heartbeatFailing) ctx.ui?.notify?.(`Hub heartbeat writes are failing, so Hub shows this session as not reporting: ${errorText(error)}`, "warning");
      heartbeatFailing = true;
    });
    await write;
  }

  pi.on("before_agent_start", async (event) => {
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID || process.env[KIND_ENV] === "subagent") return;
    const additions: string[] = [];
    if (process.env[SESSION_ID_ENV]) additions.push(DASHBOARD_NOTE);
    const guidance = process.env[WORKTREE_GUIDANCE_ENV]?.trim();
    if (guidance && guidance.length <= WORKTREE_GUIDANCE_MAX_LENGTH) additions.push(guidance);
    if (!additions.length) return;
    return { systemPrompt: [event.systemPrompt, ...additions].join("\n\n") };
  });

  pi.registerCommand?.(RELOAD_COMMAND, {
    description: "Reload Pi (sent by Hub for /reload)",
    handler: async (_args, ctx) => { await ctx.reload(); },
  });

  pi.on("session_start", async (_event, ctx) => {
    const piCtx = ctx as PiContext;
    const generation = ++startupGeneration;
    const managedId = process.env[SESSION_ID_ENV];
    const piSessionId = piCtx.sessionManager?.getSessionId?.();
    const active = () => startupGeneration === generation && process.env[SESSION_ID_ENV] === managedId
      && piCtx.sessionManager?.getSessionId?.() === piSessionId;
    promptSnapshot = undefined;

    const startInteraction = async () => {
      await interaction?.close();
      if (!active()) return;
      interaction = undefined;
      // A subagent the producer mirrors into Hub gets the same bridge, read only: the page can read it, never change it.
      const child = Boolean(process.env.PI_TMUX_SUBAGENTS_JOB_ID) || process.env[KIND_ENV] === "subagent";
      if (child && !(process.env[KIND_ENV] === "subagent" && process.env[STATE_ENV])) return;
      if (managedId && piSessionId
        && piCtx.sessionManager?.getBranch && piCtx.isIdle && piCtx.hasPendingMessages && piCtx.ui?.getEditorText && pi.events) {
        const start = (dependencies.startInteraction ?? startSessionInteraction)({
          managedId, piSessionId, events: pi.events, readOnly: child,
          getPiSessionId: () => piCtx.sessionManager?.getSessionId?.(),
          getBranch: () => piCtx.sessionManager!.getBranch!() ?? [],
          isIdle: () => piCtx.isIdle!(), hasPendingMessages: () => piCtx.hasPendingMessages!(),
          getEditorText: () => piCtx.ui!.getEditorText!(),
          uiPromptOpen: () => Boolean(promptSnapshot) || Boolean(forkCompactOperation),
          sendUserMessage: (text, options) => pi.sendUserMessage(text, options),
          getCommands: () => pi.getCommands(),
          abort: () => piCtx.abort?.(),
          compact: (customInstructions, done) => piCtx.compact({ ...(customInstructions ? { customInstructions } : {}), ...done }),
          // Pi reloads only from a command handler.
          reload: () => pi.sendUserMessage(`/${RELOAD_COMMAND}`, { expandPromptTemplates: true }),
          listModels: () => {
            const scoped = piCtx.scopedModels?.map((entry) => entry.model) ?? [];
            return { current: piCtx.model, thinking: pi.getThinkingLevel?.(), models: scoped.length ? scoped : piCtx.modelRegistry?.getAvailable?.() ?? [] };
          },
          setModel: (model) => pi.setModel(model as Parameters<typeof pi.setModel>[0]),
          setThinkingLevel: (level: ThinkingLevelName) => pi.setThinkingLevel(level),
        });
        // A child's bridge is a convenience: a failed socket never holds up the producer's own startup.
        const started = child ? await start.catch(() => undefined) : await start;
        if (!started) return;
        if (!active()) await started.close();
        else interaction = started;
      }
    };
    const notify = (message: string) => { if (active()) piCtx.ui?.notify?.(message, "warning"); };
    const abort = new AbortController();
    mcpAbort = abort;
    const startMcp = async () => {
      // Shutdown aborts the servers still connecting; the generation check closes the ones that finished late.
      const cleanup = await (dependencies.registerMcp ?? registerMcpTools)(pi, piCtx.cwd, { signal: abort.signal, notify });
      if (!active()) await cleanup();
      else mcpCleanup = cleanup;
    };
    const startHeartbeat = async () => {
      // Armed before the first write, so a failed first write is retried by the next tick.
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (commandTimer) clearInterval(commandTimer);
      for (const timer of startupHeartbeatTimers) clearTimeout(timer);
      heartbeatTimer = setInterval(() => background(heartbeat(currentState, piCtx)), HEARTBEAT_INTERVAL_MS);
      acceptingNameCommands = true;
      commandTimer = setInterval(() => {
        void applyNameCommand(piCtx);
        background(applyThemeCommand(piCtx).then((applied) => applied ? heartbeat(currentState, piCtx) : undefined));
      }, COMMAND_INTERVAL_MS);
      startupHeartbeatTimers = STARTUP_HEARTBEAT_DELAYS_MS.map((delay) => setTimeout(() => background(refreshHeartbeat(piCtx)), delay));
      // A resumed conversation has waited since its last message, a fork since its creation; a restart is not activity.
      await publishLifecycle("waiting", piCtx, undefined, resumedAt(piCtx));
    };

    if (!forkCompactPending) {
      // The bridge only adds card answers and replies: without it the session still reports to Hub.
      await startInteraction().catch((error: unknown) => notify(`Hub card answers and replies are unavailable: ${errorText(error)}`));
      if (!active()) return;
      // MCP servers can take long or hang; they never hold up the session.
      void startMcp().catch((error: unknown) => notify(`MCP tools are unavailable: ${errorText(error)}`));
      await startHeartbeat();
      return;
    }
    delete process.env[FORK_COMPACT_ENV];
    forkCompactPending = false;
    if (forkAttempt) forkCompactOperation = { kind: "fork-compact", phase: "running", id: forkAttempt };
    // Also the target of Pi's compaction callbacks, which Pi does not await.
    const fail = async (error: Error) => {
      if (active()) await failForkCompaction(piCtx, error).catch(() => undefined);
    };
    const pending = () => active() && forkCompactOperation?.phase === "running";
    // Pi awaits startup handlers in order. Neither the reset gate nor service
    // initialization may hold up the producer's later session_start handler.
    startupCompactionTimer = setTimeout(() => {
      startupCompactionTimer = undefined;
      if (!active()) return;
      void startHeartbeat().catch(fail);
      void startInteraction().catch(fail);
      void startMcp().catch(fail);
      if (!forkAttempt) {
        void fail(new Error("Invalid fork reset token. Update Hub and retry from the original session."));
        return;
      }
      const deadline = Date.now() + FORK_RESET_TIMEOUT_MS;
      const check = () => {
        startupCompactionTimer = undefined;
        if (!pending()) return;
        try {
          if (forkResetReady(piCtx.sessionManager?.getBranch?.() ?? [], forkAttempt)) {
            piCtx.compact({
              customInstructions: FORK_COMPACT_INSTRUCTIONS,
              onComplete: () => completeForkCompaction(piCtx, pending).catch(() => undefined),
              onError: fail,
            });
          } else if (Date.now() >= deadline) {
            void fail(new Error("Ticket reset was not confirmed. Enable or update Rules, then retry from the original session."));
          } else startupCompactionTimer = setTimeout(check, FORK_RESET_POLL_MS);
        } catch (error) {
          void fail(error instanceof Error ? error : new Error(String(error)));
        }
      };
      check();
    }, 0);
  });

  pi.on("session_tree", () => { interaction?.branchChanged(); });

  pi.on("model_select", async (_event, ctx) => heartbeat(currentState, ctx as PiContext));
  pi.on("thinking_level_select", async (_event, ctx) => heartbeat(currentState, ctx as PiContext));

  pi.on("session_info_changed", async (_event, ctx) => refreshHeartbeat(ctx as PiContext));
  const clearCompaction = () => {
    if (compactionWatchdog) clearTimeout(compactionWatchdog);
    compactionWatchdog = undefined;
    compactionSnapshot = undefined;
  };

  const restoreCompaction = async (ctx: PiContext) => {
    const snapshot = compactionSnapshot;
    clearCompaction();
    if (snapshot) {
      lifecycleRevision += 1;
      await heartbeat(snapshot.state, ctx, undefined, snapshot.stateSince);
    }
  };

  const completeForkCompaction = async (ctx: PiContext, pending: () => boolean) => {
    if (!pending()) return;
    await restoreCompaction(ctx);
    if (!pending() || !forkCompactOperation) return;
    if (!forkResetReady(ctx.sessionManager?.getBranch?.() ?? [], forkCompactOperation.id)) {
      await failForkCompaction(ctx, new Error("Ticket or workflow changed during compaction. Clear it and retry from the original session."));
      return;
    }
    forkCompactOperation = { ...forkCompactOperation, phase: "complete" };
    await heartbeat(currentState, ctx);
    forkCompactOperation = undefined;
  };

  const failForkCompaction = async (ctx: PiContext, error: Error) => {
    clearCompaction();
    if (forkCompactOperation) forkCompactOperation = { ...forkCompactOperation, phase: "error" };
    await publishLifecycle("error", ctx, `Fork compaction failed: ${error.message}`);
  };

  pi.on("agent_start", async (_event, ctx) => {
    clearCompaction();
    for (const timer of settledHeartbeatTimers) clearTimeout(timer);
    settledHeartbeatTimers = [];
    runCalls = 0;
    await publishLifecycle("running", ctx as PiContext);
  });
  pi.on("tool_execution_start", (event, ctx) => {
    // Requests and handoffs already show as the session's request; they are not work to log.
    if (event.parentToolCallId || CONVERSATION_TOOLS.has(event.toolName)) return;
    const detail = actionDetail(event.toolName, event.args, (ctx as PiContext).cwd);
    runCalls += 1;
    running.set(event.toolCallId, { tool: (TOOL_LABELS[event.toolName] ?? event.toolName.replace(/^mcp__.*__/u, "")).slice(0, 40), ...(detail ? { detail } : {}), at: Date.now() });
    publishActivity(ctx as PiContext);
  });
  pi.on("tool_execution_end", (event, ctx) => {
    const action = running.get(event.toolCallId);
    if (!action) return;
    running.delete(event.toolCallId);
    recentActions = [action, ...recentActions].slice(0, ACTIVITY_RECENT_MAX);
    publishActivity(ctx as PiContext);
  });
  pi.on("agent_end", async (_event, ctx) => {
    running.clear();
    clearCompaction();
    await publishLifecycle("waiting", ctx as PiContext);
  });
  pi.on("agent_settled", async (_event, ctx) => {
    clearCompaction();
    await publishLifecycle("waiting", ctx as PiContext);
    for (const timer of settledHeartbeatTimers) clearTimeout(timer);
    settledHeartbeatTimers = SETTLED_HEARTBEAT_DELAYS_MS.map((delay) => setTimeout(() => background(heartbeat(currentState, ctx as PiContext)), delay));
  });
  pi.on("session_before_compact", async (_event, ctx) => {
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID) return;
    clearCompaction();
    const snapshot = { state: currentState, stateSince };
    compactionSnapshot = snapshot;
    lifecycleRevision += 1;
    compactionWatchdog = setTimeout(() => {
      if (compactionSnapshot !== snapshot) return;
      background(restoreCompaction(ctx as PiContext));
    }, HEARTBEAT_STALE_MS);
    await heartbeat("running", ctx as PiContext, undefined, snapshot.stateSince);
  });
  pi.on("session_compact", async (event, ctx) => {
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID) return;
    if (event.willRetry) {
      clearCompaction();
      lifecycleRevision += 1;
      return;
    }
    await restoreCompaction(ctx as PiContext);
  });
  (pi.on as any)("ui_prompt_start", async (_event: unknown, ctx: PiContext) => {
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID || promptSnapshot) return;
    lifecycleRevision += 1;
    promptSnapshot = { state: currentState, stateSince, ownedRevision: lifecycleRevision };
    await heartbeat("waiting", ctx as PiContext);
  });
  (pi.on as any)("ui_prompt_end", async (_event: unknown, ctx: PiContext) => {
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID) return;
    const snapshot = promptSnapshot;
    promptSnapshot = undefined;
    if (!snapshot || lifecycleRevision !== snapshot.ownedRevision) return;
    lifecycleRevision += 1;
    await heartbeat(snapshot.state, ctx as PiContext, undefined, snapshot.stateSince);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    startupGeneration += 1;
    acceptingNameCommands = false;
    mcpAbort?.abort();
    mcpAbort = undefined;
    try {
      await interaction?.close();
      interaction = undefined;
      clearCompaction();
      promptSnapshot = undefined;
      lifecycleRevision += 1;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (activityTimer) clearTimeout(activityTimer);
      activityTimer = undefined;
      if (commandTimer) clearInterval(commandTimer);
      for (const timer of startupHeartbeatTimers) clearTimeout(timer);
      startupHeartbeatTimers = [];
      if (startupCompactionTimer) clearTimeout(startupCompactionTimer);
      startupCompactionTimer = undefined;
      for (const timer of settledHeartbeatTimers) clearTimeout(timer);
      settledHeartbeatTimers = [];
      await mcpCleanup?.();
      await heartbeat("shutdown", ctx as PiContext);
    } finally {
      delete globalState[EXTENSION_KEY];
    }
  });
}

const ACTIVITY_HEARTBEAT_DELAY_MS = 750;
const PATH_TOOLS = new Set(["read", "edit", "write"]);
/** Short names for common tools, so they fit the dashboard's tool column. */
const TOOL_LABELS: Record<string, string> = { tmux_subagent: "agent", web_search: "search", fetch_content: "fetch" };
const CONVERSATION_TOOLS = new Set(["ask_user_question", "hand_off"]);

/** One short argument that says what a tool call is for: a path, a command's first line, or its first text field. */
export function actionDetail(toolName: string, args: unknown, cwd: string): string | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return undefined;
  const input = args as Record<string, unknown>;
  const text = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;
  let detail: string | undefined;
  if (PATH_TOOLS.has(toolName)) {
    const path = text(input.path) ?? text(input.file_path);
    detail = path?.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
  } else if (toolName === "bash") {
    // The first line, without a leading `cd <dir> &&` that only says where the command runs.
    detail = text(input.command)?.split(/\r?\n/u).find((line) => line.trim())?.replace(/^\s*cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/u, "");
  } else {
    detail = ["action", "agent", "label", "query", "url", "name", "task", "message", "prompt"].map((key) => text(input[key])).filter(Boolean).slice(0, 2).join(" ")
      || text(Object.values(input).find((value) => typeof value === "string" && value.trim()));
  }
  const clean = detail && plainTerminalText(detail);
  if (!clean) return undefined;
  const chars = [...clean];
  return chars.length <= ACTION_DETAIL_MAX ? clean : `${chars.slice(0, ACTION_DETAIL_MAX - 1).join("")}…`;
}

/** The positioned workflow, or a lens the producer published without a step, and any orchestration run beside either. */
function workflowFields(ctx: PiContext): { workflow?: WorkflowRuntimeSnapshot; lens?: WorkflowLens; orchestration?: SessionOrchestration } {
  const data = workflowEntryData(ctx);
  const entry = parseWorkflowEntry(data);
  const orchestration = parseEntryOrchestration(data);
  return {
    ...(!entry ? {} : "steps" in entry ? { workflow: entry } : { lens: entry.lens }),
    ...(orchestration ? { orchestration } : {}),
  };
}

function resumedAt(ctx: PiContext): number | undefined {
  try {
    const entries = ctx.sessionManager?.getBranch?.() ?? [];
    // Without a message the session is new and starts now.
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i] as { type?: string; timestamp?: unknown } | undefined;
      if (entry?.type !== "message") continue;
      const times = [entry.timestamp, ctx.sessionManager?.getHeader?.()?.timestamp]
        .map((value) => typeof value === "string" ? Date.parse(value) : NaN).filter(Number.isFinite);
      const at = Math.max(...times);
      return times.length && at <= Date.now() ? at : undefined;
    }
  } catch {}
  return undefined;
}

function workflowEntryData(ctx: PiContext): unknown {
  try {
    const entries = ctx.sessionManager?.getBranch?.();
    if (!entries) return undefined;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i] as { type?: string; customType?: string; data?: unknown } | undefined;
      if (entry?.type !== "custom" || entry.customType !== WORKFLOW_RUNTIME_ENTRY) continue;
      return entry.data;
    }
  } catch {}
  return undefined;
}

function sessionContextSnapshot(ctx: PiContext) {
  try {
    const entries = ctx.sessionManager?.getBranch?.();
    if (!entries) return undefined;
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i] as { type?: string; customType?: string; data?: unknown } | undefined;
      if (entry?.type !== "custom" || entry.customType !== SESSION_CONTEXT_ENTRY) continue;
      return parseSessionContext(entry.data);
    }
  } catch {}
  return undefined;
}

function normalizedName(value: string | undefined): string | undefined { return value?.trim() || undefined; }

function activeTheme(ctx: PiContext): ActiveThemeSnapshot | undefined {
  if (ctx.hasUI === false) return undefined;
  let theme: PiTheme | undefined;
  try {
    theme = ctx.ui?.theme;
  } catch {
    return undefined;
  }
  if (!theme) return undefined;
  const tokens = activeThemeTokens(theme);
  const snapshot: ActiveThemeSnapshot = {
    name: theme.name,
    sourcePath: theme.sourcePath,
    tokens: Object.keys(tokens).length ? tokens : undefined,
  };
  return snapshot.name || snapshot.sourcePath || snapshot.tokens ? snapshot : undefined;
}

function activeThemeTokens(theme: PiTheme): NonNullable<ActiveThemeSnapshot["tokens"]> {
  const tokens: NonNullable<ActiveThemeSnapshot["tokens"]> = {};
  for (const token of THEME_TOKENS) {
    const value = themeToken(theme, token);
    if (value !== undefined) tokens[token] = value;
  }
  return tokens;
}

function themeToken(theme: PiTheme, token: Exclude<ActiveThemeToken, "statusLineBg">): string | number | undefined {
  try {
    const ansi = theme.getFgAnsi?.(token);
    return ansi ? colorFromAnsi(ansi) : undefined;
  } catch {
    return undefined;
  }
}

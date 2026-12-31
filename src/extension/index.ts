import type { ExtensionAPI, Theme, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { ENDPOINT_OCCUPIED, queuedSkill, startSessionInteraction } from "./session-interaction.js";
import { heldMessages } from "./held-messages.js";
import { messageQueue } from "./message-queue.js";
import { textOf } from "../core/conversation.js";
import type { PiModelInfo, ThinkingLevelName } from "../core/session-interaction.js";
import { BRANCH_MARK, type PiTree } from "./branch-move.js";
import { initialForkDelivery, runningForkSdk } from "./historical-fork.js";
import { forkCompactReady, forkRunStarted, type ForkCompactEvidence } from "./fork-compact.js";
import { join } from "node:path";
import { FORK_COMPACT_ENV, FORK_DELIVERY_ENV, KIND_ENV, PARENT_ID_ENV, SESSION_ID_ENV, STATE_ENV, WORKTREE_GUIDANCE_ENV } from "../core/names.js";
import { WORKTREE_GUIDANCE_MAX_LENGTH } from "../core/worktree-context.js";
import { helperCompactionPath, sessionsStateDir } from "../core/paths.js";
import { rm } from "node:fs/promises";
import { actionDetail, actionTool, callText, CONVERSATION_TOOLS, readableCommand } from "../core/tool-action.js";
import { SESSION_MOVES, type SessionMove } from "../core/session-bucket.js";
import { showWidgetTool } from "./show-widget.js";
import { loadThemeCommand } from "../core/theme-command.js";
import { loadNameCommand, NAME_COMMAND_TIMEOUT_MS } from "../core/name-command.js";
import { colorFromAnsi } from "../core/theme-color.js";
import { HEARTBEAT_INTERVAL_MS, isFreshHeartbeat } from "../core/status.js";
import { ACTIVITY_RECENT_MAX, EXTENSION_PROTOCOL, parseEntryOrchestration, parseWorkflowEntry, readHeartbeat } from "../core/heartbeat.js";
import { registerMcpTools } from "../mcp/register-tools.js";
import { parseSessionContext } from "../core/session-context.js";
import { failureReason, resumedTurn, unfinishedTurn } from "../core/turn.js";
import { errorMessage, isObject, writeJsonAtomic } from "../core/atomic-json.js";
import { closesLiveTmux, TMUX_GUARD_REASON } from "./tmux-guard.js";
import type { ActiveThemeSnapshot, ActiveThemeToken, ContextUsage, Heartbeat, HeartbeatOperation, SessionAction, SessionCompaction, SessionOrchestration, SessionTurn, WorkflowLens, WorkflowRuntimeSnapshot } from "../core/types.js";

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
  compact: (options?: { customInstructions?: string; onComplete?: (result?: { estimatedTokensAfter?: number }) => void; onError?: (error: Error) => void }) => void;
  ui?: {
    theme?: PiTheme;
    getEditorText?: () => string;
    setEditorText?: (text: string) => void;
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
    getEntries?: () => unknown[];
    getHeader?: () => { timestamp?: unknown } | null | undefined;
  };
};

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");

/** Timer work: a failed heartbeat write is retried on the next tick and must never reach Pi as an unhandled rejection, which ends the process. `heartbeat()` reports the failure. */
function background(work: Promise<unknown>): void { void work.catch(() => undefined); }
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
/** Runs Pi's reload for a `/reload` sent from the dashboard or the web app. */
const RELOAD_COMMAND = "hub-reload";
/** Runs a move between branches for the bridge (`src/extension/branch-move.ts`). */
const MOVE_COMMAND = "hub-move";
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

/**
 * Follows the first message of a session made by editing one, whose name is still a copy. A message, not system prompt
 * text: after a long history an agent passes over the latter. It stays in the history, so it speaks of that message only.
 */
export const FORK_NAME_NOTE = `Note from Hub, not from the user. The message above started this separate session, made by editing an earlier message. It still has the original session's name. Before you answer that message, call set_session_name once with a name for it, even if it is a short question. Do not mention the renaming. For any later message, ignore this note.`;

export default function piAgentHubExtension(pi: ExtensionAPI, dependencies: {
  startInteraction?: typeof startSessionInteraction;
  registerMcp?: typeof registerMcpTools;
} = {}) {
  const globalState = globalThis as PiAgentHubGlobal;
  if (globalState[EXTENSION_KEY]) return;
  globalState[EXTENSION_KEY] = true;

  const delivery = initialForkDelivery(pi, process.env[FORK_DELIVERY_ENV]);
  delete process.env[FORK_DELIVERY_ENV];
  const extensionStartedAt = Date.now();
  let currentState: Heartbeat["state"] = "starting";
  let stateSince = extensionStartedAt;
  const rawForkAttempt = process.env[FORK_COMPACT_ENV];
  const forkAttempt = rawForkAttempt && FORK_ATTEMPT_PATTERN.test(rawForkAttempt) ? rawForkAttempt : undefined;
  let forkCompactPending = rawForkAttempt !== undefined;
  let forkCompactOperation: HeartbeatOperation | undefined;
  /** Why the fork failed: the only `error` state this extension publishes, so every heartbeat in it says so. */
  let forkFailure: string | undefined;
  let startupGeneration = 0;
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let commandTimer: ReturnType<typeof setInterval> | undefined;
  let startupHeartbeatTimers: ReturnType<typeof setTimeout>[] = [];
  let startupCompactionTimer: ReturnType<typeof setTimeout> | undefined;
  let settledHeartbeatTimers: ReturnType<typeof setTimeout>[] = [];
  let compactionSnapshot: { state: Heartbeat["state"]; stateSince: number } | undefined;
  let compaction: SessionCompaction | undefined;
  /** A compaction the user asked for runs, until Pi reports its end. Another extension can start a run meanwhile; that ends nothing. */
  let manualCompaction = false;
  /** Hub asked for the running compaction: its callback, right after `session_compact`, brings the size after. */
  let hubCompaction = false;
  /** The last tick found Pi idle under a compaction it never reported as ended. */
  let compactionMissed = false;
  let lifecycleRevision = 0;
  let promptSnapshot: { state: Heartbeat["state"]; stateSince: number; ownedRevision: number } | undefined;
  let heartbeatWrite: Promise<void> = Promise.resolve();
  let heartbeatFailing = false;
  // Tool names and one short argument only; the dashboard shows what the agent is doing, never tool output.
  const running = new Map<string, SessionAction>();
  let recentActions: SessionAction[] = [];
  /** The whole text of each running call, for a reader who opens it on the page. Never in the heartbeat or on disk. */
  const callTexts = new Map<string, string>();
  /** When something last happened in this conversation; see `SessionActivity.eventAt`. */
  let eventAt: number | undefined;
  /** How long each recent call ran, by Pi's call id, for the conversation's tool lines. */
  const toolMs = new Map<string, number>();
  /** The same for the step's own calls, until its end: Pi records the results of calls that ran together when the last one ends, and an id can repeat later. */
  const ended = new Map<string, number>();
  /** The assistant message Pi writes, or wrote last: a reference only, for the bridge's live text. Never in the heartbeat or on disk. */
  let writing: unknown;
  /** A thinking block of that message is open. Only this fact is kept, never the thought. */
  let thinking = false;
  /** Messages waiting in Pi's queue, for the bridge. Never in the heartbeat or on disk. */
  let queueCtx: PiContext | undefined;
  const queue = messageQueue(() => Boolean(queueCtx?.hasPendingMessages?.()));
  /** Messages Hub sent to the working agent, until Pi would take them; until then each can be changed. */
  const held = heldMessages({
    hasPending: () => Boolean(queueCtx?.hasPendingMessages?.()),
    takesAll: (kind) => pi.getSettings()[kind === "steer" ? "steeringMode" : "followUpMode"] === "all",
    send: ({ text, delivery: deliverAs, images }) => images.length
      ? pi.sendUserMessage([{ type: "text", text }, ...images.map(({ mimeType, data }) => ({ type: "image" as const, data, mimeType }))], { deliverAs, expandPromptTemplates: false })
      : pi.sendUserMessage(text, { deliverAs, expandPromptTemplates: queuedSkill(text, pi.getCommands()) }),
    toEditor: (texts) => queueCtx?.ui?.setEditorText?.([...texts, queueCtx.ui.getEditorText?.() ?? ""].filter((text) => text.trim()).join("\n\n")),
  });
  /** The unsettled run, else how the last one ended when it did not finish. */
  let turn: SessionTurn | undefined;
  /** The last turn's error. Pi may still retry or recover: only `agent_settled` makes it the turn's end. */
  let failure: { entryId?: string; reason?: string; overflow?: true } | undefined;
  let cutOffRequest: string | undefined;
  /** Pi ends, with the run as it stood then. Other extensions end their prompts meanwhile; the next Pi must not read that. */
  let closing: { turn: SessionTurn | undefined } | undefined;
  let runCalls = 0;
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  let activityCtx: PiContext | undefined;
  const publishActivity = (ctx: PiContext) => {
    eventAt = Date.now();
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
      if (sessionContextSnapshot(activeBranch(ctx))?.ticket) return;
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

  async function publishLifecycle(state: Heartbeat["state"], ctx: PiContext, stateSinceOverride?: number) {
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
    await heartbeat(state, ctx, stateSinceOverride);
  }

  /** A helper's running compaction in Hub's own file beside its heartbeat, written again each tick and gone when it ends. */
  let helperCompacting = false;
  async function helperCompaction(): Promise<void> {
    const id = process.env[SESSION_ID_ENV];
    if (!id || process.env[KIND_ENV] !== "subagent" || !process.env[STATE_ENV]) return;
    const write = heartbeatWrite.then(async () => {
      const at = compaction?.phase === "running" ? compaction.at : undefined;
      if (at === undefined && !helperCompacting) return;
      helperCompacting = at !== undefined;
      if (at === undefined) await rm(helperCompactionPath(id), { force: true });
      else await writeJsonAtomic(helperCompactionPath(id), { managedSessionId: id, at, updatedAt: Date.now() });
    });
    // Only a display: a failed write never reaches the helper's Pi.
    heartbeatWrite = write.catch(() => undefined);
    await heartbeatWrite;
  }

  async function heartbeat(state: Heartbeat["state"], ctx: PiContext, stateSinceOverride?: number) {
    // pi-tmux-subagents' child bootstrap owns a helper's heartbeat and state, and writes the whole file each time.
    if (process.env.PI_TMUX_SUBAGENTS_JOB_ID) return helperCompaction();
    const id = process.env[SESSION_ID_ENV];
    if (!id || closing && state !== "shutdown") return;
    if (state !== currentState || stateSinceOverride !== undefined) {
      currentState = state;
      stateSince = stateSinceOverride ?? Date.now();
    }
    const file = join(process.env[STATE_ENV] ?? sessionsStateDir(), "heartbeats", `${id}.json`);
    const usage = state === "shutdown" ? undefined : ctx.getContextUsage?.();
    const write = heartbeatWrite.then(async () => {
      // Read when the write runs, as a queued heartbeat must not publish an older branch than its other fields.
      const branch = activeBranch(ctx);
      const shown = closing ? closing.turn : turn;
      if (await replaced(id, closing ? undefined : ctx.sessionManager?.getSessionId?.())) return;
      await writeJsonAtomic(file, {
        managedSessionId: id,
        extension: EXTENSION_PROTOCOL,
        piStartedAt: performance.timeOrigin,
        ...(state !== "shutdown" && interaction ? { interaction: { version: 1 as const, instanceId: interaction.target.instanceId } } : {}),
        cwd: ctx.cwd,
        piSessionFile: ctx.sessionManager?.getSessionFile?.(),
        piSessionId: ctx.sessionManager?.getSessionId?.(),
        state,
        stateSince,
        message: state === "error" ? forkFailure : undefined,
        updatedAt: Date.now(),
        kind: process.env[KIND_ENV] as "subagent" | undefined,
        parentId: process.env[PARENT_ID_ENV],
        agentName: process.env.PI_SUBAGENT_AGENT,
        taskPreview: process.env.PI_SUBAGENT_TASK_PREVIEW,
        resultPath: process.env.PI_SUBAGENT_RESULT_PATH,
        activeTheme: activeTheme(ctx),
        piSessionName: normalizedName(pi.getSessionName?.()),
        context: sessionContextSnapshot(branch, cutOffRequest),
        ...(cutOffRequest ? { cutOffRequest } : {}),
        ...workflowFields(branch),
        ...(state !== "shutdown" && (running.size || recentActions.length || runCalls || eventAt !== undefined || compaction) ? { activity: {
          ...(running.size ? { current: [...running.values()].at(-1)! } : {}),
          ...(recentActions.length ? { recent: recentActions } : {}),
          ...(runCalls ? { calls: runCalls } : {}),
          ...(eventAt === undefined ? {} : { eventAt }),
          ...(compaction ? { compaction } : {}),
        } } : {}),
        ...(forkCompactOperation ? { operation: forkCompactOperation } : {}),
        ...(shown && process.env[KIND_ENV] !== "subagent" ? { turn: shown } : {}),
        ...(state !== "shutdown" && ctx.model?.provider && ctx.model.id
          ? { model: { provider: ctx.model.provider, id: ctx.model.id, ...(ctx.thinkingLevel ? { thinking: ctx.thinkingLevel } : {}) } } : {}),
        ...(usage && usage.contextWindow > 0 ? { contextUsage: contextUsage(usage, compaction) } : {}),
      } satisfies Heartbeat);
    });
    // One notice per outage: callers that Pi does not await drop the error, and every tick would repeat it.
    heartbeatWrite = write.then(() => { heartbeatFailing = false; }, (error: unknown) => {
      if (!heartbeatFailing) ctx.ui?.notify?.(`Hub heartbeat writes are failing, so Hub shows this session as not reporting: ${errorMessage(error)}`, "warning");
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
    const naming = delivery?.claimFirstTurn() && pi.getActiveTools().includes("set_session_name");
    if (!additions.length && !naming) return;
    return {
      ...(additions.length ? { systemPrompt: [event.systemPrompt, ...additions].join("\n\n") } : {}),
      ...(naming ? { message: { customType: "pi-agent-hub-fork-name", content: FORK_NAME_NOTE, display: true } } : {}),
    };
  });

  // Main agents and helpers alike: one cleanup command must not end every session.
  pi.on("tool_call", (event) => {
    const command = event.toolName === "bash" ? (event.input as { command?: unknown }).command : undefined;
    if (typeof command === "string" && closesLiveTmux(command, process.env.TMUX)) return { block: true, reason: TMUX_GUARD_REASON };
  });

  // Only a parent files itself and draws: a subagent follows its parent, and an unmanaged Pi has no row.
  const ownId = process.env[KIND_ENV] !== "subagent" && !process.env.PI_TMUX_SUBAGENTS_JOB_ID ? process.env[SESSION_ID_ENV] : undefined;
  if (ownId) pi.registerTool({
    name: "move_session",
    label: "Move Session",
    description: "File this session in the user's pi-hub dashboard: archive it as done or abandoned, move it to the backlog, or restore it to active. It changes only this session's row; Pi keeps running and the conversation is kept. Only when the user asks, never because the work looks finished; when other work was asked for first and fails, leave the session active and say what failed.",
    promptSnippet: "Archive, backlog or restore this session in pi-hub when the user asks",
    promptGuidelines: [
      "When the user asks for work before the move, such as a merge or cleanup, call move_session only after that work is verified.",
    ],
    // A plain schema: Hub does not depend on Pi's schema builder. Pi checks a call against it.
    parameters: {
      type: "object", required: ["to"], additionalProperties: false,
      properties: { to: { type: "string", enum: SESSION_MOVES, description: "done or abandoned archives with that outcome; backlog parks it; active restores it" } },
    } as unknown as ToolDefinition["parameters"],
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const { to } = params as { to: SessionMove };
      const { moveOwnSession } = await import("../app/move-own-session.js");
      await moveOwnSession(ownId, ctx.sessionManager.getSessionId(), to);
      const text = to === "active" ? "This session is active again." : to === "backlog" ? "This session is in the backlog." : `This session is archived as ${to}. The user can restore it with U.`;
      return { content: [{ type: "text", text }], details: { to } };
    },
  });
  if (ownId) pi.registerTool(showWidgetTool(ownId));

  pi.registerCommand?.(RELOAD_COMMAND, {
    description: "Reload Pi (sent by Hub for /reload)",
    handler: async (_args, ctx) => { await ctx.reload(); },
  });

  let pendingMove: ((tree: PiTree) => Promise<void>) | undefined;
  pi.registerCommand?.(MOVE_COMMAND, {
    description: "Show another version of the conversation (sent by Hub)",
    handler: async (_args, ctx) => {
      const move = pendingMove;
      pendingMove = undefined;
      if (!move) return;
      await move(ctx);
      // Every extension has put the branch's own state in place by now.
      background(heartbeat(currentState, ctx as PiContext));
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    const piCtx = ctx as PiContext;
    const generation = ++startupGeneration;
    const managedId = process.env[SESSION_ID_ENV];
    const piSessionId = piCtx.sessionManager?.getSessionId?.();
    const active = () => startupGeneration === generation && process.env[SESSION_ID_ENV] === managedId
      && piCtx.sessionManager?.getSessionId?.() === piSessionId;
    promptSnapshot = undefined;
    eventAt = undefined;
    // One a killed helper left behind.
    helperCompacting = Boolean(process.env.PI_TMUX_SUBAGENTS_JOB_ID);
    queue.clear();
    queueCtx = piCtx;
    held.clear();
    closing = undefined;
    failure = turn = cutOffRequest = undefined;
    // Before the first write replaces it: the last heartbeat of this managed session is the only evidence of a cut-off run.
    if (managedId && !forkCompactPending && !process.env.PI_TMUX_SUBAGENTS_JOB_ID && process.env[KIND_ENV] !== "subagent") {
      const previous = await readHeartbeat(managedId).catch(() => undefined);
      if (!active()) return;
      turn = resumedTurn(previous, piSessionId, activeBranch(piCtx) ?? []);
      const attention = previous?.context?.attention;
      if (previous?.piSessionId === piSessionId) cutOffRequest = previous?.turn?.kind === "open" && turn?.kind === "interrupted" && turn.what === "question" && attention?.kind === "question"
        ? attention.requestId : previous?.cutOffRequest;
    }

    const startInteraction = async () => {
      await interaction?.close();
      if (!active()) return;
      interaction = undefined;
      // A subagent the producer mirrors into Hub gets the same bridge, which knows it is one and takes fewer requests.
      const child = Boolean(process.env.PI_TMUX_SUBAGENTS_JOB_ID) || process.env[KIND_ENV] === "subagent";
      if (child && !(process.env[KIND_ENV] === "subagent" && process.env[STATE_ENV])) return;
      if (managedId && piSessionId
        && piCtx.sessionManager?.getBranch && piCtx.isIdle && piCtx.hasPendingMessages && piCtx.ui?.getEditorText && pi.events) {
        const forkSdk = !child && piCtx.sessionManager.getSessionFile?.()
          ? await runningForkSdk(ctx.sessionManager).catch(() => undefined) : undefined;
        if (!active()) return;
        const start = (dependencies.startInteraction ?? startSessionInteraction)({
          managedId, piSessionId, events: pi.events, subagent: child, cwd: piCtx.cwd, toolMs: (id) => toolMs.get(id), toolSoFar: (id) => { const at = running.get(id)?.at, ms = ended.get(id); return at !== undefined ? { at } : ms !== undefined ? { ms } : undefined; }, writing: () => writing, thinking: () => thinking, held,
          queued: () => {
            const all = [...queue.list(), ...held.list().map(({ id, text, delivery, images }) => ({ id, text, delivery, images: images.length }))];
            return [...all.filter((entry) => entry.delivery === "steer"), ...all.filter((entry) => entry.delivery === "followUp")];
          },
          eventAt: () => eventAt,
          turnEnd: () => unfinishedTurn(turn),
          runningCall: () => { const [id, action] = [...running].at(-1) ?? []; const text = id && callTexts.get(id); return text ? { at: action!.at, text } : undefined; },
          forkVersion: forkSdk?.VERSION, forkManager: ctx.sessionManager, forkSdk,
          deliverFork: delivery?.bind(_event.reason, () => ctx.sessionManager.getBranch()),
          getPiSessionId: () => piCtx.sessionManager?.getSessionId?.(),
          getBranch: () => piCtx.sessionManager!.getBranch!() ?? [],
          ...(piCtx.sessionManager.getEntries ? { getEntries: () => piCtx.sessionManager!.getEntries!() } : {}),
          inTree: (run) => { pendingMove = run; pi.sendUserMessage(`/${MOVE_COMMAND}`, { expandPromptTemplates: true }); },
          markBranch: () => { pi.appendEntry(BRANCH_MARK, {}); },
          isIdle: () => piCtx.isIdle!(), hasPendingMessages: () => piCtx.hasPendingMessages!(),
          getEditorText: () => piCtx.ui!.getEditorText!(),
          setEditorText: (text) => piCtx.ui!.setEditorText!(text),
          // A compact fork's own compaction would abort a turn started before it.
          compacting: () => forkCompactOperation?.phase === "running" || (manualCompaction || hubCompaction) && !piCtx.isIdle!(),
          uiPromptOpen: () => Boolean(promptSnapshot) || Boolean(forkCompactOperation),
          sendUserMessage: (text, options) => pi.sendUserMessage(text, options),
          getCommands: () => pi.getCommands(),
          abort: () => { failure = undefined; piCtx.abort?.(); },
          compact: (customInstructions, done) => {
            hubCompaction = true;
            try { piCtx.compact({
              ...(customInstructions ? { customInstructions } : {}),
              onComplete: (result) => {
                manualCompaction = hubCompaction = false;
                const after = result?.estimatedTokensAfter;
                background(endCompaction(piCtx, { phase: "done", ...(typeof after === "number" ? { after } : {}) }));
                done.onComplete();
              },
              onError: (error) => { manualCompaction = hubCompaction = false; done.onError(error); },
            }); } catch (error) { hubCompaction = false; throw error; }
          },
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
    const bridgeFailed = (error: unknown) => notify(`Hub card answers and replies are unavailable: ${errorMessage(error)}`);
    /** A Pi that ends with a question open keeps the bridge for some seconds more: this one takes over once it is gone. */
    const takeOverInteraction = async () => {
      const deadline = Date.now() + BRIDGE_TAKEOVER_MS;
      for (;;) {
        await new Promise((resolve) => setTimeout(resolve, BRIDGE_RETRY_MS));
        if (!active()) return;
        try { await startInteraction(); break; }
        catch (error) { if (errorMessage(error) !== ENDPOINT_OCCUPIED || Date.now() >= deadline) return bridgeFailed(error); }
      }
      if (active()) await heartbeat(currentState, piCtx);
    };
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
      heartbeatTimer = setInterval(() => {
        // Pi is never idle while it compacts. Two ticks, so an end still on its way keeps its own words.
        const missed = compaction?.phase === "running" && Boolean(piCtx.isIdle?.());
        if (missed && compactionMissed) { manualCompaction = hubCompaction = false; dropCompaction(); }
        compactionMissed = missed;
        background(heartbeat(currentState, piCtx));
      }, HEARTBEAT_INTERVAL_MS);
      acceptingNameCommands = true;
      commandTimer = setInterval(() => {
        void applyNameCommand(piCtx);
        background(applyThemeCommand(piCtx).then((applied) => applied ? heartbeat(currentState, piCtx) : undefined));
      }, COMMAND_INTERVAL_MS);
      startupHeartbeatTimers = STARTUP_HEARTBEAT_DELAYS_MS.map((delay) => setTimeout(() => background(refreshHeartbeat(piCtx)), delay));
      // A resumed conversation has waited since its last message, a fork since its creation; a restart is not activity.
      await publishLifecycle("waiting", piCtx, resumedAt(piCtx));
    };

    if (!forkCompactPending) {
      // The bridge only adds card answers and replies: without it the session still reports to Hub.
      await startInteraction().catch((error: unknown) => {
        if (errorMessage(error) === ENDPOINT_OCCUPIED) background(takeOverInteraction());
        else bridgeFailed(error);
      });
      if (!active()) return;
      // MCP servers can take long or hang; they never hold up the session.
      void startMcp().catch((error: unknown) => notify(`MCP tools are unavailable: ${errorMessage(error)}`));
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
          if (forkCompactReady(forkEvidence(piCtx), forkAttempt)) {
            piCtx.compact({
              customInstructions: FORK_COMPACT_INSTRUCTIONS,
              onComplete: () => completeForkCompaction(piCtx, pending).catch(() => undefined),
              onError: fail,
            });
          } else if (Date.now() >= deadline) {
            void fail(new Error("Ticket reset was not confirmed. Enable or update your workflow package, then retry from the original session."));
          } else startupCompactionTimer = setTimeout(check, FORK_RESET_POLL_MS);
        } catch (error) {
          void fail(error instanceof Error ? error : new Error(String(error)));
        }
      };
      check();
    }, 0);
  });

  // Runs for every piece of a message, so it only keeps the reference. After `message_end` it stays until Pi's branch holds
  // the message, so no read finds neither.
  const write = (event: { message: { role: string }; assistantMessageEvent?: { type: string } }) => {
    if (event.message.role !== "assistant") return;
    writing = event.message;
    // Any other piece, and the message's own start and end, which also ends an abort or an error, closes the block.
    const piece = event.assistantMessageEvent?.type;
    thinking = piece === "thinking_start" || piece === "thinking_delta";
  };
  // Returning nothing leaves the input to Pi and the other extensions as it is; older held messages go in before it.
  pi.on("input", async (event) => {
    if (await held.input(event)) return { action: "handled" as const };
    queue.input(event);
  });
  pi.on("context", (_event, ctx) => { held.requested(ctx.signal); });
  pi.on("turn_end", async (event, ctx) => {
    ended.clear();
    failure = event.outcome === "error" && !ctx.signal?.aborted
      ? { entryId: event.messageEntryId, reason: failureReason((event.message as { errorMessage?: unknown }).errorMessage) } : undefined;
    queue.turnEnded(); await held.turnEnded(event.outcome, event.toolResults.map((result) => result.toolCallId));
  });
  pi.on("message_start", (event) => {
    if (event.message.role === "user") held.delivered();
    if (event.message.role === "user") queue.delivered(typeof event.message.content === "string" ? event.message.content : textOf(event.message.content));
    else if (event.message.role === "custom") queue.otherDelivered();
    else if (event.message.role === "assistant") queue.agentSpeaks();
    write(event);
  });
  // Only written text counts: a model that thinks has said nothing yet.
  pi.on("message_update", (event) => { if (event.assistantMessageEvent?.type === "text_delta") eventAt = Date.now(); write(event); });
  // Pi records the message now.
  pi.on("message_end", (event, ctx) => { write(event); publishActivity(ctx as PiContext); });

  pi.on("session_tree", (_event, ctx) => {
    writing = undefined;
    thinking = false;
    eventAt = undefined;
    queue.clear();
    // Another branch has its own compactions.
    if (compaction?.phase !== "running") compaction = undefined;
    interaction?.branchChanged();
    // The mark belongs to the branch left behind.
    if (turn && turn.kind !== "open") { turn = undefined; background(heartbeat(currentState, ctx as PiContext)); }
  });

  pi.on("model_select", async (_event, ctx) => heartbeat(currentState, ctx as PiContext));
  pi.on("thinking_level_select", async (_event, ctx) => heartbeat(currentState, ctx as PiContext));

  pi.on("session_info_changed", async (_event, ctx) => refreshHeartbeat(ctx as PiContext));
  /** Pi went on without saying how the compaction ended: nothing claims a result, and the interrupted state is back. */
  const dropCompaction = () => {
    if (compaction?.phase !== "running" || manualCompaction || hubCompaction) return;
    compaction = undefined;
    if (compactionSnapshot) ({ state: currentState, stateSince } = compactionSnapshot);
    compactionSnapshot = undefined;
  };
  /** Publishes how the running compaction ended, back in the state it interrupted. Sizes gathered on the way stay. */
  const endCompaction = async (ctx: PiContext, end: Omit<SessionCompaction, "at">) => {
    if (compaction?.phase !== "running") return;
    const { before } = compaction;
    compaction = { ...(before === undefined ? {} : { before }), ...end, at: Date.now() };
    const snapshot = compactionSnapshot;
    compactionSnapshot = undefined;
    lifecycleRevision += 1;
    await heartbeat(snapshot?.state ?? currentState, ctx, snapshot?.stateSince);
  };

  const forkEvidence = (ctx: PiContext): ForkCompactEvidence => ({
    branch: ctx.sessionManager?.getBranch?.() ?? [],
    entries: ctx.sessionManager?.getEntries?.(),
    getCommands: () => pi.getCommands(),
  });

  const completeForkCompaction = async (ctx: PiContext, pending: () => boolean) => {
    if (!pending()) return;
    await endCompaction(ctx, { phase: "done" });
    if (!pending() || !forkCompactOperation) return;
    const evidence = forkEvidence(ctx);
    if (!forkCompactReady(evidence, forkCompactOperation.id) || forkRunStarted(evidence.branch)) {
      await failForkCompaction(ctx, new Error("Ticket or workflow changed during compaction. Clear it and retry from the original session."));
      return;
    }
    forkCompactOperation = { ...forkCompactOperation, phase: "complete" };
    await heartbeat(currentState, ctx);
    forkCompactOperation = undefined;
  };

  const failForkCompaction = async (ctx: PiContext, error: Error) => {
    compactionSnapshot = undefined;
    if (forkCompactOperation) forkCompactOperation = { ...forkCompactOperation, phase: "error" };
    forkFailure = `Fork compaction failed: ${error.message}`;
    await publishLifecycle("error", ctx);
  };

  pi.on("agent_start", async (_event, ctx) => {
    dropCompaction();
    compactionSnapshot = undefined;
    for (const timer of settledHeartbeatTimers) clearTimeout(timer);
    settledHeartbeatTimers = [];
    runCalls = 0;
    failure = undefined;
    turn = { kind: "open" };
    await publishLifecycle("running", ctx as PiContext);
  });
  pi.on("tool_execution_start", (event, ctx) => {
    if (event.toolName === "ask_user_question" && !event.parentToolCallId && turn?.kind === "open") turn = { kind: "open", toolCallId: event.toolCallId };
    // Requests and handoffs already show as the session's request, and a script's own calls under it: neither is work to
    // log, but both are signs of life.
    if (event.parentToolCallId || CONVERSATION_TOOLS.has(event.toolName)) { publishActivity(ctx as PiContext); return; }
    const { cwd } = ctx as PiContext;
    const detail = actionDetail(event.toolName, event.args, cwd);
    const text = callText(event.toolName, event.args, cwd);
    const script = event.toolName === "bash" && !readableCommand(text ?? "");
    if (text) callTexts.set(event.toolCallId, text);
    runCalls += 1;
    running.set(event.toolCallId, { tool: actionTool(event.toolName, event.args), ...(detail ? { detail } : {}), ...(script ? { script: true as const } : {}), at: Date.now() });
    publishActivity(ctx as PiContext);
  });
  pi.on("tool_execution_end", (event, ctx) => {
    held.toolEnded(event.toolCallId, event.result?.terminate === true);
    if (turn?.kind === "open" && turn.toolCallId === event.toolCallId) turn = { kind: "open" };
    const action = running.get(event.toolCallId);
    if (!action) { publishActivity(ctx as PiContext); return; }
    running.delete(event.toolCallId);
    callTexts.delete(event.toolCallId);
    const ms = Date.now() - action.at;
    toolMs.set(event.toolCallId, ms);
    ended.set(event.toolCallId, ms);
    if (toolMs.size > TOOL_TIMES_MAX) toolMs.delete(toolMs.keys().next().value!);
    recentActions = [action, ...recentActions].slice(0, ACTIVITY_RECENT_MAX);
    publishActivity(ctx as PiContext);
  });
  // Pi may retry, compact or take queued messages now: the session stays running until `agent_settled`.
  pi.on("agent_end", async () => {
    await held.runEnded();
    running.clear();
    callTexts.clear();
    queue.runEnded();
    writing = undefined;
    thinking = false;
    compactionSnapshot = undefined;
  });
  pi.on("agent_settled", async (event, ctx) => {
    held.settled();
    // Pi 1.12 says when the user stopped the run; before that it shows only in the branch.
    const stopped = isObject(event) && event.aborted === true;
    turn = failure && !stopped && !retryCancelled(activeBranch(ctx as PiContext), failure) ? { kind: "failed", ...(failure.reason ? { reason: failure.reason } : {}), ...(failure.entryId ? { entryId: failure.entryId } : {}) } : undefined;
    failure = undefined;
    dropCompaction();
    compactionSnapshot = undefined;
    await publishLifecycle("waiting", ctx as PiContext);
    for (const timer of settledHeartbeatTimers) clearTimeout(timer);
    settledHeartbeatTimers = SETTLED_HEARTBEAT_DELAYS_MS.map((delay) => setTimeout(() => background(heartbeat(currentState, ctx as PiContext)), delay));
  });
  pi.on("session_before_compact", async (event, ctx) => {
    if (delivery?.cancelCompaction(event.reason)) return { cancel: true };
    const snapshot = { state: currentState, stateSince };
    compactionSnapshot = snapshot;
    compaction = { phase: "running", at: Date.now() };
    manualCompaction = event.reason === "manual";
    lifecycleRevision += 1;
    await heartbeat("running", ctx as PiContext, snapshot.stateSince);
  });
  pi.on("session_compact", async (event, ctx) => {
    if (compaction?.phase !== "running") return;
    const before = event.compactionEntry?.tokensBefore;
    if (typeof before === "number") compaction = { ...compaction, before };
    // The retried turn goes on: it stays running.
    if (event.willRetry) compactionSnapshot = undefined;
    if (hubCompaction) return;
    // Pi awaits this handler, then lets go of the compaction: messages stay refused until after both.
    try { await endCompaction(ctx as PiContext, { phase: "done" }); }
    // Not for one that started meanwhile.
    finally { setTimeout(() => { if (compaction?.phase !== "running") manualCompaction = false; }, 0); }
  });
  pi.on("session_compact_failed", async (event, ctx) => {
    manualCompaction = false;
    // The compaction would have recovered the turn: stopping it stops the turn.
    if (event.reason === "overflow" && failure) { if (event.aborted) failure = undefined; else failure.overflow = true; }
    const error = event.errorMessage?.replace(/^(?:Auto-c|C)ompaction failed: /u, "");
    await endCompaction(ctx as PiContext, event.aborted ? { phase: "cancelled" } : { phase: "failed", ...(error ? { error } : {}) });
  });
  // In a subagent this only tells its bridge that a prompt is open: `heartbeat()` leaves the state to its producer.
  (pi.on as any)("ui_prompt_start", async (_event: unknown, ctx: PiContext) => {
    if (promptSnapshot) return;
    lifecycleRevision += 1;
    promptSnapshot = { state: currentState, stateSince, ownedRevision: lifecycleRevision };
    await heartbeat("waiting", ctx as PiContext);
  });
  (pi.on as any)("ui_prompt_end", async (_event: unknown, ctx: PiContext) => {
    const snapshot = promptSnapshot;
    promptSnapshot = undefined;
    if (!snapshot || lifecycleRevision !== snapshot.ownedRevision) return;
    lifecycleRevision += 1;
    await heartbeat(snapshot.state, ctx as PiContext, snapshot.stateSince);
  });
  pi.on("session_shutdown", async (_event, ctx) => {
    startupGeneration += 1;
    closing = { turn };
    acceptingNameCommands = false;
    writing = undefined;
    thinking = false;
    queue.clear();
    held.clear();
    mcpAbort?.abort();
    mcpAbort = undefined;
    try {
      await interaction?.close();
      interaction = undefined;
      compactionSnapshot = undefined;
      compaction = undefined;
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

/** Calls whose run time is kept: far more than a page of the conversation holds. */
const TOOL_TIMES_MAX = 2_000;
const ACTIVITY_HEARTBEAT_DELAY_MS = 750;
/** Pi gives itself 5 seconds to end once its terminal is gone. */
const BRIDGE_TAKEOVER_MS = 15_000;
const BRIDGE_RETRY_MS = 500;
/**
 * A Pi that started later already reports: this one is only still ending, which takes seconds with a question open. Until
 * it closes, only one on the same conversation counts: a Pi started inside this one reports under the same id for a while.
 */
async function replaced(id: string, piSessionId: string | undefined): Promise<boolean> {
  const last = await readHeartbeat(id).catch(() => undefined);
  return last !== undefined && (piSessionId === undefined || last.piSessionId === piSessionId) && (last.piStartedAt ?? 0) > performance.timeOrigin
    && last.state !== "shutdown" && isFreshHeartbeat(last, Date.now());
}
/** Pi knows no size (`tokens: null`) from a compaction to the next response: say so, with the estimate Hub's own Compact got. */
function contextUsage(usage: { tokens: number | null; contextWindow: number }, compaction: SessionCompaction | undefined): ContextUsage {
  if (usage.tokens !== null) return { tokens: usage.tokens, window: usage.contextWindow };
  const after = compaction?.phase === "done" ? compaction.after : undefined;
  return { ...(after === undefined ? {} : { tokens: after }), window: usage.contextWindow, afterCompaction: true };
}
/** An overflow Pi finds nothing to compact for settles at once; stopping a retry takes a person at least this long. */
const RETRY_STOP_MS = 250;
/**
 * Pi takes a failed message out of the model's context when it plans to try again, and never for its last attempt. So one
 * that is out when the run settles was a retry the user stopped, whatever Pi waited for. Before 1.12 Pi reported that to no extension.
 */
function retryCancelled(branch: readonly unknown[] | undefined, failure: { entryId?: string; overflow?: true }): boolean {
  if (failure.overflow || !failure.entryId) return false;
  const edit = branch?.filter((entry) => isObject(entry) && entry.type === "context_edit" && entry.targetId === failure.entryId && entry.replacement === null).at(-1) as { timestamp?: unknown } | undefined;
  return edit !== undefined && Date.now() - Date.parse(String(edit.timestamp)) >= RETRY_STOP_MS;
}
/** Pi's active branch, read once per use: Pi rebuilds the array on every call. */
function activeBranch(ctx: PiContext): readonly unknown[] | undefined {
  try { return ctx.sessionManager?.getBranch?.(); } catch { return undefined; }
}

/** The positioned workflow, or a lens the producer published without a step, and any orchestration run beside either. */
function workflowFields(branch: readonly unknown[] | undefined): { workflow?: WorkflowRuntimeSnapshot; lens?: WorkflowLens; orchestration?: SessionOrchestration } {
  const data = latestCustomData(branch, WORKFLOW_RUNTIME_ENTRY);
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

/** The data of the branch's newest custom entry of this type. */
function latestCustomData(entries: readonly unknown[] | undefined, customType: string): unknown {
  if (!entries) return undefined;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i] as { type?: string; customType?: string; data?: unknown } | undefined;
    if (entry?.type === "custom" && entry.customType === customType) return entry.data;
  }
  return undefined;
}

function sessionContextSnapshot(entries: readonly unknown[] | undefined, cutOffRequest?: string) {
  // Malformed producer data omits the context; it never stops the heartbeat. In-memory entry data need not be
  // plain JSON; e.g. String() throws on a prototype-less object.
  try {
    const context = parseSessionContext(latestCustomData(entries, SESSION_CONTEXT_ENTRY));
    if (cutOffRequest && context?.attention?.requestId === cutOffRequest) delete context.attention;
    return context;
  } catch { return undefined; }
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

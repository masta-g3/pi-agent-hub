import { visibleWidth } from "@earendil-works/pi-tui";
import { finiteNumber, isObject, nonnegativeFinite, readJsonOr } from "./atomic-json.js";
import { plainTerminalText } from "./terminal-text.js";
import { ACTION_DETAIL_MAX, ACTION_TOOL_MAX } from "./tool-action.js";
import { heartbeatPath, helperCompactionPath } from "./paths.js";
import { parseSessionContext } from "./session-context.js";
import { parseTurn } from "./turn.js";
import type {
  ActiveThemeSnapshot,
  ActiveThemeToken,
  Heartbeat,
  ContextUsage,
  HeartbeatModel,
  SessionAction,
  SessionActivity,
  SessionCompaction,
  SessionOrchestration,
  SessionSpend,
  WorkflowActivityDisplay,
  WorkflowLens,
  WorkflowLensState,
  WorkflowModeDisplay,
  WorkflowRuntimeSnapshot,
  WorkflowStep,
  HeartbeatOperation,
} from "./types.js";

const HEARTBEAT_STATES: Heartbeat["state"][] = ["starting", "running", "waiting", "error", "shutdown"];
const THEME_TOKENS: ActiveThemeToken[] = ["accent", "success", "warning", "error", "muted", "dim", "text", "border", "statusLineBg", "selectedBg"];
const PLAN_TASK_MAX = 10_000;

export async function readHeartbeat(sessionId: string, env: NodeJS.ProcessEnv = process.env, signal?: AbortSignal): Promise<Heartbeat | undefined> {
  try {
    const value = await readJsonOr<unknown>(heartbeatPath(sessionId, env), undefined, signal);
    return parseHeartbeat(value, sessionId);
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
}

/**
 * What this Hub's extension reports, as a number: raise it when a session must reload Pi to show something new. A
 * heartbeat without it, or with a lower one, comes from an older extension.
 */
export const EXTENSION_PROTOCOL = 4;

/** A helper's compaction is one this fresh: its extension writes the file again on every tick while it runs. */
const HELPER_COMPACTION_FRESH_MS = 60_000;

/**
 * When a helper's running compaction began, from the file Hub's extension keeps beside the helper's heartbeat. The
 * heartbeat itself is its producer's: this adds the phase and never a state.
 */
export async function readHelperCompaction(sessionId: string, now: number, env: NodeJS.ProcessEnv = process.env): Promise<SessionCompaction | undefined> {
  const value = await readJsonOr<unknown>(helperCompactionPath(sessionId, env), undefined).catch(() => undefined);
  if (!isObject(value) || value.managedSessionId !== sessionId || !nonnegativeFinite(value.at) || !nonnegativeFinite(value.updatedAt)) return undefined;
  return now - value.updatedAt <= HELPER_COMPACTION_FRESH_MS ? { phase: "running", at: value.at } : undefined;
}

export function parseHeartbeat(value: unknown, expectedSessionId: string): Heartbeat | undefined {
  if (!isObject(value)) return undefined;
  const managedSessionId = requiredString(value.managedSessionId);
  const cwd = requiredString(value.cwd);
  if (!managedSessionId || managedSessionId !== expectedSessionId || !cwd) return undefined;
  if (typeof value.state !== "string" || !HEARTBEAT_STATES.includes(value.state as Heartbeat["state"])) return undefined;
  if (!nonnegativeFinite(value.stateSince) || !nonnegativeFinite(value.updatedAt)) return undefined;

  const workflow = parseWorkflowSnapshot(value.workflow);
  const lens = workflow ? undefined : parseWorkflowLens(value.lens);
  const activeTheme = parseActiveTheme(value.activeTheme);
  const operation = parseHeartbeatOperation(value.operation);
  const context = parseSessionContext(value.context);
  let activity = parseSessionActivity(value.activity);
  let state = value.state as Heartbeat["state"];
  // From its launch to its end a compact fork is compacting, also while Pi waits idle for the reset before it.
  if (operation?.phase === "running" && state !== "error" && state !== "shutdown") {
    state = "running";
    activity = { ...activity, compaction: activity?.compaction ?? { phase: "running", at: value.stateSince } };
    // Its request is the one copied from its source, which still shows it.
    delete context?.attention;
  }
  // The producer also writes the row, at other moments than the heartbeat: a question left in the context would become a
  // request of the user's as soon as the row stops running.
  const question = value.kind === "subagent" && state === "running" && context?.attention?.kind === "question" ? context.attention : undefined;
  if (question) delete context!.attention;
  const model = parseHeartbeatModel(value.model);
  const contextUsage = parseContextUsage(value.contextUsage);
  const spend = parseSpend(value.lifetimeUsage) ?? parseSpend(value.usage);
  const turn = value.kind === "subagent" ? undefined : parseTurn(value.turn);
  const orchestration = isObject(value.orchestration) ? orchestrationOf(value.orchestration.ticketIds, value.orchestration.goal) : undefined;
  return {
    managedSessionId,
    ...(isObject(value.interaction) && value.interaction.version === 1 && typeof value.interaction.instanceId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.interaction.instanceId)
      ? { interaction: { version: 1 as const, instanceId: value.interaction.instanceId } } : {}),
    ...optionalStringField("piSessionFile", value.piSessionFile),
    ...optionalStringField("piSessionId", value.piSessionId),
    cwd,
    state,
    stateSince: value.stateSince,
    ...optionalStringField("message", value.message),
    updatedAt: value.updatedAt,
    ...(operation ? { operation } : {}),
    ...(turn ? { turn } : {}),
    ...(value.kind === "subagent" ? {} : optionalStringField("cutOffRequest", value.cutOffRequest)),
    ...(nonnegativeFinite(value.piStartedAt) ? { piStartedAt: value.piStartedAt } : {}),
    ...(Number.isInteger(value.extension) && (value.extension as number) > 0 ? { extension: value.extension as number } : {}),
    ...(value.kind === "main" || value.kind === "subagent" ? { kind: value.kind } : {}),
    ...optionalStringField("parentId", value.parentId),
    ...optionalStringField("agentName", value.agentName),
    ...optionalStringField("agentType", value.agentType),
    ...optionalStringField("taskPreview", value.taskPreview),
    ...optionalStringField("resultPath", value.resultPath),
    ...(activeTheme ? { activeTheme } : {}),
    ...optionalStringField("piSessionName", value.piSessionName),
    ...(context ? { context } : {}),
    ...(question ? { question } : {}),
    ...(workflow ? { workflow } : {}),
    ...(lens ? { lens } : {}),
    ...(orchestration ? { orchestration } : {}),
    ...(activity ? { activity } : {}),
    ...(model ? { model } : {}),
    ...(contextUsage ? { contextUsage } : {}),
    ...(spend ? { spend } : {}),
  };
}

/** The totals pi-tmux-subagents publishes for a helper; a zero says nothing yet. */
function parseSpend(value: unknown): SessionSpend | undefined {
  if (!isObject(value)) return undefined;
  const cost = isObject(value.cost) && nonnegativeFinite(value.cost.total) && value.cost.total ? { cost: value.cost.total } : {};
  const tokens = nonnegativeFinite(value.totalTokens) && value.totalTokens ? { tokens: value.totalTokens } : {};
  return Object.keys({ ...cost, ...tokens }).length ? { ...cost, ...tokens } : undefined;
}

const CONTEXT_TOKENS_MAX = 1_000_000_000;

export function parseContextUsage(value: unknown): ContextUsage | undefined {
  if (!isObject(value)) return undefined;
  const { tokens, window } = value;
  const after = value.afterCompaction === true ? { afterCompaction: true as const } : {};
  if (!nonnegativeFinite(window) || window < 1 || window > CONTEXT_TOKENS_MAX) return undefined;
  if (tokens === undefined && value.afterCompaction === true) return { window: Math.round(window), ...after };
  if (!nonnegativeFinite(tokens) || tokens > CONTEXT_TOKENS_MAX) return undefined;
  return { tokens: Math.round(tokens), window: Math.round(window), ...after };
}

/** Percent of the context window used, capped at 100, or undefined while its size is unknown; the dashboard card and the web app share it. */
export function contextPercent(usage: ContextUsage): number | undefined {
  return usage.tokens === undefined ? undefined : Math.min(100, Math.round(usage.tokens / usage.window * 100));
}

const COMPACTION_PHASES = ["running", "done", "cancelled", "failed"] as const;
const COMPACTION_ERROR_MAX = 240;

function parseCompaction(value: unknown): SessionCompaction | undefined {
  if (!isObject(value) || !nonnegativeFinite(value.at)) return undefined;
  const phase = COMPACTION_PHASES.find((item) => item === value.phase);
  if (!phase) return undefined;
  const size = (tokens: unknown) => nonnegativeFinite(tokens) && tokens <= CONTEXT_TOKENS_MAX ? Math.round(tokens) : undefined;
  const before = size(value.before);
  const after = size(value.after);
  const error = typeof value.error === "string" ? actionText([...value.error].slice(0, COMPACTION_ERROR_MAX).join(""), COMPACTION_ERROR_MAX) : undefined;
  return { phase, at: value.at, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }), ...(error ? { error } : {}) };
}

/** What a receipt says about a compaction, on the dashboard and the web. */
export function compactionText({ phase, before, after, error }: SessionCompaction): string {
  const size = (tokens: number) => tokens >= 1000 ? `${Math.round(tokens / 1000)}k` : String(tokens);
  if (phase === "running") return "Compacting…";
  if (phase === "cancelled") return "Compaction cancelled";
  if (phase === "failed") return error ? `Compaction failed: ${error}` : "Compaction failed";
  if (before === undefined) return after === undefined ? "Compacted" : `Compacted to about ${size(after)} tokens`;
  return after === undefined ? `Compacted from ${size(before)} tokens` : `Compacted from ${size(before)} to about ${size(after)} tokens`;
}

const MODEL_TEXT_MAX = 80;

export function parseHeartbeatModel(value: unknown): HeartbeatModel | undefined {
  if (!isObject(value)) return undefined;
  const provider = actionText(value.provider, MODEL_TEXT_MAX);
  const id = actionText(value.id, MODEL_TEXT_MAX);
  if (!provider || !id) return undefined;
  const thinking = actionText(value.thinking, MODEL_TEXT_MAX);
  return { provider, id, ...(thinking ? { thinking } : {}) };
}

export const ACTIVITY_RECENT_MAX = 6;
const ACTIVITY_CALLS_MAX = 1_000_000;

function parseAction(value: unknown): SessionAction | undefined {
  if (!isObject(value) || !nonnegativeFinite(value.at)) return undefined;
  const tool = actionText(value.tool, ACTION_TOOL_MAX);
  if (!tool) return undefined;
  const detail = actionText(value.detail, ACTION_DETAIL_MAX);
  return { tool, ...(detail ? { detail } : {}), ...(value.script === true ? { script: true as const } : {}), at: value.at };
}

function actionText(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = plainTerminalText(value);
  return text && [...text].length <= max ? text : undefined;
}

export function parseSessionActivity(value: unknown): SessionActivity | undefined {
  if (!isObject(value)) return undefined;
  const current = parseAction(value.current);
  const recent = Array.isArray(value.recent) ? value.recent.slice(0, ACTIVITY_RECENT_MAX).flatMap((item) => parseAction(item) ?? []) : [];
  const calls = Number.isInteger(value.calls) && (value.calls as number) > 0 && (value.calls as number) <= ACTIVITY_CALLS_MAX ? value.calls as number : undefined;
  const compaction = parseCompaction(value.compaction);
  const eventAt = nonnegativeFinite(value.eventAt) ? value.eventAt : undefined;
  return current || recent.length || calls || compaction || eventAt !== undefined
    ? { ...(current ? { current } : {}), ...(recent.length ? { recent } : {}), ...(calls ? { calls } : {}), ...(eventAt === undefined ? {} : { eventAt }), ...(compaction ? { compaction } : {}) }
    : undefined;
}

const ORCHESTRATION_TICKETS_MAX = 24;
const ORCHESTRATION_ID_MAX = 80;
const ORCHESTRATION_ID = /^[a-z][a-z0-9-]*-\d{3}$/;

/** A Rules entry's published orchestration run, whether or not the parent's own step is underway. */
export function parseEntryOrchestration(value: unknown): SessionOrchestration | undefined {
  if (!isObject(value) || !isObject(value.orchestration) || !Array.isArray(value.orchestration.tickets)) return undefined;
  return orchestrationOf(value.orchestration.tickets.map((ticket) => isObject(ticket) ? ticket.id : undefined), value.orchestration.goal);
}

/** Any malformed or repeated id drops the whole list, so a marker never names a partial run. */
function orchestrationOf(ids: unknown, outcome: unknown): SessionOrchestration | undefined {
  if (!Array.isArray(ids) || !ids.length || ids.length > ORCHESTRATION_TICKETS_MAX) return undefined;
  const ticketIds = ids.map((id) => typeof id === "string" ? id.trim().toLowerCase() : "");
  const valid = ticketIds.every((id) => id.length <= ORCHESTRATION_ID_MAX && ORCHESTRATION_ID.test(id));
  const goal = actionText(outcome, 120);
  return valid && new Set(ticketIds).size === ticketIds.length ? { ticketIds, ...(goal ? { goal } : {}) } : undefined;
}

/** A Rules entry with a step gives a positioned workflow; one without a step but with a lens gives that lens alone. */
export function parseWorkflowEntry(value: unknown): WorkflowRuntimeSnapshot | { lens: WorkflowLens } | undefined {
  if (!isObject(value) || "activeIndex" in value) return undefined;
  if (value.activeStep === undefined) {
    const lens = parseWorkflowLens(value.lens);
    // The run keeps the producer's step order, so Hub never needs its own list of step names.
    const shorts = lens?.run ? parseWorkflowSteps(value.steps)?.map((step) => step.short) : undefined;
    const stepOrder = shorts?.every((short) => [...short].length <= RUN_STEP_MAX) ? shorts : undefined;
    return lens ? { lens: stepOrder ? { ...lens, run: { ...lens.run!, stepOrder } } : lens } : undefined;
  }
  if (typeof value.activeStep !== "string" || !value.activeStep.trim()) return undefined;
  const steps = parseWorkflowSteps(value.steps);
  if (!steps) return undefined;
  const activeIndex = steps.findIndex((step) => step.id === value.activeStep);
  return activeIndex < 0 ? undefined : workflowSnapshot(value, steps, activeIndex);
}

export function parseWorkflowSnapshot(value: unknown): WorkflowRuntimeSnapshot | undefined {
  if (!isObject(value) || "activeStep" in value) return undefined;
  const steps = parseWorkflowSteps(value.steps);
  if (!steps || !Number.isInteger(value.activeIndex) || (value.activeIndex as number) < 0 || (value.activeIndex as number) >= steps.length) return undefined;
  return workflowSnapshot(value, steps, value.activeIndex as number);
}

function workflowSnapshot(data: Record<string, unknown>, steps: WorkflowStep[], activeIndex: number): WorkflowRuntimeSnapshot | undefined {
  if (!finiteNumber(data.updatedAt)) return undefined;
  const ticketId = typeof data.ticketId === "string" ? data.ticketId.trim() : "";
  const currentStepComplete = typeof data.currentStepComplete === "boolean" ? data.currentStepComplete : undefined;
  const activeMode = parseWorkflowMode(data.activeMode);
  const activity = parseWorkflowActivity(data.activity);
  const lens = parseWorkflowLens(data.lens);
  return {
    steps,
    activeIndex,
    ...(currentStepComplete !== undefined ? { currentStepComplete } : {}),
    ...(activeMode ? { activeMode } : {}),
    ...(activity ? { activity } : {}),
    ...(lens ? { lens } : {}),
    ...(ticketId ? { ticketId } : {}),
    updatedAt: data.updatedAt,
  };
}

export function parseWorkflowSteps(value: unknown): WorkflowStep[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const steps: WorkflowStep[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    const step = parseWorkflowStep(item);
    if (!step || ids.has(step.id)) return undefined;
    ids.add(step.id);
    steps.push(step);
  }
  return steps;
}

/** A step and a mode share this shape: a trimmed id and short, and a label that is either absent or not blank. */
function parseWorkflowStep(value: unknown): WorkflowStep | undefined {
  if (!isObject(value) || typeof value.id !== "string" || typeof value.short !== "string") return undefined;
  const id = value.id.trim();
  const short = value.short.trim();
  if (!id || !short) return undefined;
  if (value.label !== undefined && (typeof value.label !== "string" || !value.label.trim())) return undefined;
  return { id, short, ...(typeof value.label === "string" ? { label: value.label.trim() } : {}) };
}

function parseWorkflowMode(value: unknown): WorkflowModeDisplay | undefined {
  const mode = parseWorkflowStep(value);
  if (!mode || !isObject(value)) return undefined;
  if (value.detail !== undefined && (typeof value.detail !== "string" || !value.detail.trim())) return undefined;
  return { ...mode, ...(typeof value.detail === "string" ? { detail: value.detail.trim() } : {}) };
}

function parseWorkflowActivity(value: unknown): WorkflowActivityDisplay | undefined {
  if (!isObject(value)) return undefined;
  const id = typeof value.id === "string" ? value.id.trim() : "";
  const label = typeof value.label === "string" ? value.label.trim() : "";
  if (!id || !label || [...id].length > 80 || [...label].length > 120) return undefined;
  const pass = value.pass;
  if (pass !== undefined && (!Number.isInteger(pass) || (pass as number) < 1 || (pass as number) > 999)) return undefined;
  return { id, label, ...(typeof pass === "number" ? { pass } : {}) };
}

const LENS_STATES: WorkflowLensState[] = ["done", "active", "pending", "attention", "skipped"];
const LENS_STAGE_STATES = ["done", "active", "pending"] as const;
const LENS_ITEMS_MAX = 12;
const LENS_STAGES_MAX = 32;
const LENS_LABEL_CELLS = 6;

/** Each lens field validates on its own, so one malformed field never hides the rest. */
function parseWorkflowLens(value: unknown): WorkflowLens | undefined {
  if (!isObject(value)) return undefined;
  const doing = actionText(value.doing, 160);
  const stages = Array.isArray(value.stages) && value.stages.length && value.stages.length <= LENS_STAGES_MAX ? value.stages.map(parseLensStage) : undefined;
  const progress = parseCount(value.progress);
  const unit = isObject(value.progress) && value.progress.unit !== undefined ? actionText(value.progress.unit, 16) : undefined;
  const validProgress = progress && (!isObject(value.progress) || value.progress.unit === undefined || unit) ? progress : undefined;
  const pass = Number.isInteger(value.pass) && (value.pass as number) >= 2 && (value.pass as number) <= 999 ? value.pass as number : undefined;
  const summary = actionText(value.summary, 80);
  const list = parseLensList(value.list);
  const run = parseLensRun(value.run);
  const lens: WorkflowLens = {
    ...(doing ? { doing } : {}),
    ...(stages?.every(Boolean) ? { stages: stages as NonNullable<WorkflowLens["stages"]> } : {}),
    ...(validProgress ? { progress: { ...validProgress, ...(unit ? { unit } : {}) } } : {}),
    ...(pass ? { pass } : {}),
    ...(summary ? { summary } : {}),
    ...(list ? { list } : {}),
    ...(run ? { run } : {}),
  };
  return Object.keys(lens).length ? lens : undefined;
}

const RUN_STATES = ["done", "active", "pending", "attention"] as const;

/** Any malformed node, or a gate that is not the one last node, drops the whole run, so a stepper never shows part of the tickets. */
function parseLensRun(value: unknown): WorkflowLens["run"] {
  if (!isObject(value) || !Array.isArray(value.nodes) || !value.nodes.length || value.nodes.length > LENS_STAGES_MAX) return undefined;
  const label = actionText(value.label, 16);
  if (!label) return undefined;
  const nodes = value.nodes.map((node) => {
    if (!isObject(node)) return undefined;
    const text = actionText(node.label, 24);
    const state = RUN_STATES.find((item) => item === node.state);
    return text && state ? { label: text, state, ...(node.gate === true ? { gate: true as const } : {}) } : undefined;
  });
  // The pull request is the one gate, and it ends the run.
  const gates = nodes.flatMap((node, index) => node?.gate ? [index] : []);
  if (!nodes.every(Boolean) || gates.length > 1 || (gates.length && gates[0] !== nodes.length - 1)) return undefined;
  const tickets = parseRunTickets(value.tickets);
  const pr = parseRunPr(value.pr);
  const order = Array.isArray(value.stepOrder) && value.stepOrder.length <= LENS_STAGES_MAX ? value.stepOrder.map((step) => actionText(step, RUN_STEP_MAX)) : undefined;
  const stepOrder = order?.length && order.every(Boolean) ? order as string[] : undefined;
  return { label, nodes: nodes as NonNullable<WorkflowLens["run"]>["nodes"], ...(tickets ? { tickets } : {}), ...(pr ? { pr } : {}), ...(stepOrder ? { stepOrder } : {}) };
}

const RUN_TICKET_STATES = ["queued", "running", "gated", "parked", "committed"] as const;
/** A step short as a run ticket, the run's step order and a stall limit name it. */
export const RUN_STEP_MAX = 16;
const RUN_PR_STATES = ["open", "checks-failed", "merged"] as const;

/** Any malformed ticket drops the list, so a table never shows part of the run; the nodes stay. */
function parseRunTickets(value: unknown): NonNullable<WorkflowLens["run"]>["tickets"] {
  if (!Array.isArray(value) || !value.length || value.length > LENS_STAGES_MAX) return undefined;
  const tickets = value.map((ticket) => {
    if (!isObject(ticket)) return undefined;
    const id = actionText(ticket.id, ORCHESTRATION_ID_MAX);
    const state = RUN_TICKET_STATES.find((item) => item === ticket.state);
    if (!id || !state || !nonnegativeFinite(ticket.since)) return undefined;
    const title = actionText(ticket.title, 80);
    const step = actionText(ticket.step, RUN_STEP_MAX);
    const blocker = actionText(ticket.blocker, 60);
    const commit = actionText(ticket.commit, 16);
    return { id, state, since: ticket.since, ...(title ? { title } : {}), ...(step ? { step } : {}), ...(blocker ? { blocker } : {}), ...(commit ? { commit } : {}) };
  });
  return tickets.every(Boolean) ? tickets as NonNullable<NonNullable<WorkflowLens["run"]>["tickets"]> : undefined;
}

function parseRunPr(value: unknown): NonNullable<WorkflowLens["run"]>["pr"] {
  if (!isObject(value)) return undefined;
  const label = actionText(value.label, 24);
  const state = RUN_PR_STATES.find((item) => item === value.state);
  return label ? { label, ...(state ? { state } : {}) } : undefined;
}

function parseLensStage(value: unknown): NonNullable<WorkflowLens["stages"]>[number] | undefined {
  if (!isObject(value)) return undefined;
  const label = actionText(value.label, 24);
  const state = LENS_STAGE_STATES.find((item) => item === value.state);
  if (!label || !state) return undefined;
  // A node's optional fields validate on their own: a malformed count never hides the node.
  const progress = parseCount(value.progress);
  return { label, state, ...(progress ? { progress } : {}), ...(value.gate === true ? { gate: true as const } : {}) };
}

function parseLensList(value: unknown): WorkflowLens["list"] {
  if (!isObject(value) || !Array.isArray(value.items) || !value.items.length || value.items.length > LENS_ITEMS_MAX) return undefined;
  const label = actionText(value.label, LENS_LABEL_CELLS);
  if (!label || visibleWidth(label) > LENS_LABEL_CELLS) return undefined;
  const head = value.head === undefined ? undefined : actionText(value.head, 120);
  if (value.head !== undefined && !head) return undefined;
  if (!nonnegativeInt(value.before) || !nonnegativeInt(value.after)) return undefined;
  const items = value.items.map((item) => {
    if (!isObject(item)) return undefined;
    const text = actionText(item.text, 120);
    const state = LENS_STATES.find((candidate) => candidate === item.state);
    return text && state ? { state, text } : undefined;
  });
  if (!items.every(Boolean)) return undefined;
  const progress = parseCount(value.progress);
  return { label, ...(head ? { head } : {}), items: items as { state: WorkflowLensState; text: string }[], before: value.before, after: value.after, ...(progress ? { progress } : {}) };
}

function parseCount(value: unknown): { completed: number; total: number } | undefined {
  if (!isObject(value)) return undefined;
  return nonnegativeInt(value.completed) && nonnegativeInt(value.total) && value.completed <= value.total
    ? { completed: value.completed, total: value.total }
    : undefined;
}

function parseHeartbeatOperation(value: unknown): HeartbeatOperation | undefined {
  if (!isObject(value) || value.kind !== "fork-compact" || (value.phase !== "running" && value.phase !== "complete" && value.phase !== "error")) return undefined;
  const id = requiredString(value.id);
  return id && [...id].length <= 80 ? { kind: "fork-compact", phase: value.phase, id } : undefined;
}

function parseActiveTheme(value: unknown): ActiveThemeSnapshot | undefined {
  if (!isObject(value)) return undefined;
  const name = nonemptyString(value.name);
  const sourcePath = nonemptyString(value.sourcePath);
  const tokens: NonNullable<ActiveThemeSnapshot["tokens"]> = {};
  if (isObject(value.tokens)) {
    for (const token of THEME_TOKENS) {
      const tokenValue = value.tokens[token];
      if (typeof tokenValue === "string" || finiteNumber(tokenValue)) tokens[token] = tokenValue;
    }
  }
  return name || sourcePath || Object.keys(tokens).length
    ? { ...(name ? { name } : {}), ...(sourcePath ? { sourcePath } : {}), ...(Object.keys(tokens).length ? { tokens } : {}) }
    : undefined;
}

function optionalStringField<K extends keyof Heartbeat>(key: K, value: unknown): Partial<Pick<Heartbeat, K>> {
  return typeof value === "string" ? { [key]: value } as Partial<Pick<Heartbeat, K>> : {};
}

function requiredString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function nonemptyString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function nonnegativeInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= PLAN_TASK_MAX;
}

import { visibleWidth } from "@earendil-works/pi-tui";
import { readJsonOr } from "./atomic-json.js";
import { plainTerminalText } from "./terminal-text.js";
import { heartbeatPath } from "./paths.js";
import { parseSessionContext } from "./session-context.js";
import type {
  ActiveThemeSnapshot,
  ActiveThemeToken,
  Heartbeat,
  ContextUsage,
  HeartbeatModel,
  SessionAction,
  SessionActivity,
  SessionOrchestration,
  SessionPlanSummary,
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

export function parseHeartbeat(value: unknown, expectedSessionId: string): Heartbeat | undefined {
  if (!isObject(value)) return undefined;
  const managedSessionId = requiredString(value.managedSessionId);
  const cwd = requiredString(value.cwd);
  if (!managedSessionId || managedSessionId !== expectedSessionId || !cwd) return undefined;
  if (typeof value.state !== "string" || !HEARTBEAT_STATES.includes(value.state as Heartbeat["state"])) return undefined;
  if (!nonnegativeFinite(value.stateSince) || !nonnegativeFinite(value.updatedAt)) return undefined;

  const context = parseSessionContext(value.context);
  const workflow = parseWorkflowSnapshot(value.workflow);
  const lens = workflow ? undefined : parseWorkflowLens(value.lens);
  const activeTheme = parseActiveTheme(value.activeTheme);
  const operation = parseHeartbeatOperation(value.operation);
  const activity = parseSessionActivity(value.activity);
  const model = parseHeartbeatModel(value.model);
  const contextUsage = parseContextUsage(value.contextUsage);
  const orchestration = isObject(value.orchestration) ? orchestrationOf(value.orchestration.ticketIds) : undefined;
  return {
    managedSessionId,
    ...(isObject(value.interaction) && value.interaction.version === 1 && typeof value.interaction.instanceId === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value.interaction.instanceId)
      ? { interaction: { version: 1 as const, instanceId: value.interaction.instanceId } } : {}),
    ...optionalStringField("piSessionFile", value.piSessionFile),
    ...optionalStringField("piSessionId", value.piSessionId),
    cwd,
    state: value.state as Heartbeat["state"],
    stateSince: value.stateSince,
    ...optionalStringField("message", value.message),
    updatedAt: value.updatedAt,
    ...(operation ? { operation } : {}),
    ...(value.kind === "main" || value.kind === "subagent" ? { kind: value.kind } : {}),
    ...optionalStringField("parentId", value.parentId),
    ...optionalStringField("agentName", value.agentName),
    ...optionalStringField("taskPreview", value.taskPreview),
    ...optionalStringField("resultPath", value.resultPath),
    ...(activeTheme ? { activeTheme } : {}),
    ...optionalStringField("piSessionName", value.piSessionName),
    ...(context ? { context } : {}),
    ...(workflow ? { workflow } : {}),
    ...(lens ? { lens } : {}),
    ...(orchestration ? { orchestration } : {}),
    ...(activity ? { activity } : {}),
    ...(model ? { model } : {}),
    ...(contextUsage ? { contextUsage } : {}),
  };
}

const CONTEXT_TOKENS_MAX = 1_000_000_000;

export function parseContextUsage(value: unknown): ContextUsage | undefined {
  if (!isObject(value)) return undefined;
  const { tokens, window } = value;
  if (!nonnegativeFinite(tokens) || !nonnegativeFinite(window) || window < 1 || tokens > CONTEXT_TOKENS_MAX || window > CONTEXT_TOKENS_MAX) return undefined;
  return { tokens: Math.round(tokens), window: Math.round(window) };
}

/** Percent of the context window used, capped at 100; the dashboard card and the web app share it. */
export function contextPercent(usage: ContextUsage): number {
  return Math.min(100, Math.round(usage.tokens / usage.window * 100));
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
const ACTION_TOOL_MAX = 40;
export const ACTION_DETAIL_MAX = 100;

function parseAction(value: unknown): SessionAction | undefined {
  if (!isObject(value) || !nonnegativeFinite(value.at)) return undefined;
  const tool = actionText(value.tool, ACTION_TOOL_MAX);
  if (!tool) return undefined;
  const detail = actionText(value.detail, ACTION_DETAIL_MAX);
  return { tool, ...(detail ? { detail } : {}), at: value.at };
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
  return current || recent.length || calls
    ? { ...(current ? { current } : {}), ...(recent.length ? { recent } : {}), ...(calls ? { calls } : {}) }
    : undefined;
}

const ORCHESTRATION_TICKETS_MAX = 24;
const ORCHESTRATION_ID_MAX = 80;
const ORCHESTRATION_ID = /^[a-z][a-z0-9-]*-\d{3}$/;

/** A Rules entry's published orchestration run, whether or not the parent's own step is underway. */
export function parseEntryOrchestration(value: unknown): SessionOrchestration | undefined {
  if (!isObject(value) || !isObject(value.orchestration) || !Array.isArray(value.orchestration.tickets)) return undefined;
  return orchestrationOf(value.orchestration.tickets.map((ticket) => isObject(ticket) ? ticket.id : undefined));
}

/** Any malformed or repeated id drops the whole list, so a marker never names a partial run. */
function orchestrationOf(ids: unknown): SessionOrchestration | undefined {
  if (!Array.isArray(ids) || !ids.length || ids.length > ORCHESTRATION_TICKETS_MAX) return undefined;
  const ticketIds = ids.map((id) => typeof id === "string" ? id.trim().toLowerCase() : "");
  const valid = ticketIds.every((id) => id.length <= ORCHESTRATION_ID_MAX && ORCHESTRATION_ID.test(id));
  return valid && new Set(ticketIds).size === ticketIds.length ? { ticketIds } : undefined;
}

/** A Rules entry with a step gives a positioned workflow; one without a step but with a lens gives that lens alone. */
export function parseWorkflowEntry(value: unknown): WorkflowRuntimeSnapshot | { lens: WorkflowLens } | undefined {
  if (!isObject(value) || "activeIndex" in value) return undefined;
  if (value.activeStep === undefined) {
    const lens = parseWorkflowLens(value.lens);
    return lens ? { lens } : undefined;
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
  if (typeof data.updatedAt !== "number" || !Number.isFinite(data.updatedAt)) return undefined;
  const ticketId = typeof data.ticketId === "string" ? data.ticketId.trim() : "";
  const currentStepComplete = typeof data.currentStepComplete === "boolean" ? data.currentStepComplete : undefined;
  const activeMode = parseWorkflowMode(data.activeMode);
  const activity = parseWorkflowActivity(data.activity);
  const plan = parseWorkflowPlan(data.plan);
  const lens = parseWorkflowLens(data.lens);
  return {
    steps,
    activeIndex,
    ...(currentStepComplete !== undefined ? { currentStepComplete } : {}),
    ...(activeMode ? { activeMode } : {}),
    ...(activity ? { activity } : {}),
    ...(plan ? { plan } : {}),
    ...(lens ? { lens } : {}),
    ...(ticketId ? { ticketId } : {}),
    updatedAt: data.updatedAt,
  };
}

function parseWorkflowSteps(value: unknown): WorkflowStep[] | undefined {
  if (!Array.isArray(value) || !value.length) return undefined;
  const steps: WorkflowStep[] = [];
  const ids = new Set<string>();
  for (const item of value) {
    if (!isObject(item) || typeof item.id !== "string" || typeof item.short !== "string") return undefined;
    const id = item.id.trim();
    const short = item.short.trim();
    if (!id || !short || ids.has(id)) return undefined;
    if (item.label !== undefined && (typeof item.label !== "string" || !item.label.trim())) return undefined;
    ids.add(id);
    steps.push({ id, short, ...(typeof item.label === "string" ? { label: item.label.trim() } : {}) });
  }
  return steps;
}

function parseWorkflowMode(value: unknown): WorkflowModeDisplay | undefined {
  if (!isObject(value) || typeof value.id !== "string" || typeof value.short !== "string") return undefined;
  const id = value.id.trim();
  const short = value.short.trim();
  if (!id || !short) return undefined;
  if (value.label !== undefined && (typeof value.label !== "string" || !value.label.trim())) return undefined;
  if (value.detail !== undefined && (typeof value.detail !== "string" || !value.detail.trim())) return undefined;
  return {
    id,
    short,
    ...(typeof value.label === "string" ? { label: value.label.trim() } : {}),
    ...(typeof value.detail === "string" ? { detail: value.detail.trim() } : {}),
  };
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

function parseWorkflowPlan(value: unknown): SessionPlanSummary | undefined {
  if (!isObject(value)) return undefined;
  const tasks = parseCount(value.tasks);
  const phase = isObject(value.phase) ? value.phase : undefined;
  const title = phase && typeof phase.title === "string" ? phase.title.trim() : "";
  const index = phase?.index;
  const count = phase?.count;
  const parsedPhase = title && positiveInt(index) && positiveInt(count) && index <= count && [...title].length <= 160 ? { title, index, count } : undefined;
  const phases = Array.isArray(value.phases) && value.phases.length <= 100 ? value.phases.map(parsePhase) : undefined;
  const parsedPhases = phases?.every(Boolean) ? phases as { completed: number; total: number; title?: string }[] : undefined;
  const validPhases = parsedPhases && parsedPhases.reduce((sum, item) => sum + item.total, 0) <= PLAN_TASK_MAX ? parsedPhases : undefined;
  const nextStep = typeof value.nextStep === "string" && value.nextStep.trim() && [...value.nextStep.trim()].length <= 240 ? value.nextStep.trim() : undefined;
  const plan = {
    ...(parsedPhase ? { phase: parsedPhase } : {}),
    ...(tasks ? { tasks } : {}),
    ...(validPhases?.length ? { phases: validPhases } : {}),
    ...(nextStep ? { nextStep } : {}),
  };
  return Object.keys(plan).length ? plan : undefined;
}

function parsePhase(value: unknown): { completed: number; total: number; title?: string } | undefined {
  const count = parseCount(value);
  if (!count) return undefined;
  const title = isObject(value) ? actionText(value.title, 160) : undefined;
  return { ...count, ...(title ? { title } : {}) };
}

const LENS_STATES: WorkflowLensState[] = ["done", "active", "pending", "attention", "skipped"];
const LENS_STAGE_STATES = ["done", "active", "pending"] as const;
const LENS_ITEMS_MAX = 12;
const LENS_LABEL_CELLS = 6;

/** Each lens field validates on its own, so one malformed field never hides the rest. */
function parseWorkflowLens(value: unknown): WorkflowLens | undefined {
  if (!isObject(value)) return undefined;
  const doing = actionText(value.doing, 160);
  const stages = Array.isArray(value.stages) && value.stages.length && value.stages.length <= LENS_ITEMS_MAX ? value.stages.map(parseLensStage) : undefined;
  const progress = parseCount(value.progress);
  const unit = isObject(value.progress) && value.progress.unit !== undefined ? actionText(value.progress.unit, 16) : undefined;
  const validProgress = progress && (!isObject(value.progress) || value.progress.unit === undefined || unit) ? progress : undefined;
  const pass = Number.isInteger(value.pass) && (value.pass as number) >= 2 && (value.pass as number) <= 999 ? value.pass as number : undefined;
  const summary = actionText(value.summary, 80);
  const list = parseLensList(value.list);
  const lens: WorkflowLens = {
    ...(doing ? { doing } : {}),
    ...(stages?.every(Boolean) ? { stages: stages as NonNullable<WorkflowLens["stages"]> } : {}),
    ...(validProgress ? { progress: { ...validProgress, ...(unit ? { unit } : {}) } } : {}),
    ...(pass ? { pass } : {}),
    ...(summary ? { summary } : {}),
    ...(list ? { list } : {}),
  };
  return Object.keys(lens).length ? lens : undefined;
}

function parseLensStage(value: unknown): NonNullable<WorkflowLens["stages"]>[number] | undefined {
  if (!isObject(value)) return undefined;
  const label = actionText(value.label, 24);
  const state = LENS_STAGE_STATES.find((item) => item === value.state);
  return label && state ? { label, state } : undefined;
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
  return { label, ...(head ? { head } : {}), items: items as { state: WorkflowLensState; text: string }[], before: value.before, after: value.after };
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
      if (typeof tokenValue === "string" || (typeof tokenValue === "number" && Number.isFinite(tokenValue))) tokens[token] = tokenValue;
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

function nonnegativeFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function positiveInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) > 0 && (value as number) <= 100;
}

function nonnegativeInt(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= PLAN_TASK_MAX;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

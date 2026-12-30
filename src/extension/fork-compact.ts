import { isDeepStrictEqual } from "node:util";
import { finiteNumber, isObject } from "../core/atomic-json.js";

import { parseWorkflowSteps } from "../core/heartbeat.js";
import { parseWorktreeLifecycle } from "../core/session-context.js";
import type { InteractionAdapter } from "./session-interaction.js";
import type { DetachedEntry } from "./historical-fork.js";

const CONTEXT_ENTRY = "pi-agent-hub-context";
const WORKFLOW_ENTRY = "workflow-runtime";
const RESET_ENTRY = "workflow-runtime-reset";
/** Everything a workflow package writes, or older versions of it wrote, into a session. */
const TRACKING_ENTRIES: ReadonlySet<unknown> = new Set([CONTEXT_ENTRY, WORKFLOW_ENTRY, RESET_ENTRY, "workflow-runtime-metadata-failure", "workflow-indicator", "long-execute"]);
const WORKFLOW_MESSAGE = "workflow-runtime-event";
/** Set while a workflow package registers. Versions older than this marker show only by their commands. */
const WORKFLOW_PACKAGE = Symbol.for("pi-agent-hub.workflow-reset.v1");
const WORKFLOW_COMMAND = /^wf-(?:clear|ticket)(?::\d+)?$/u;

type Entry = { type?: unknown; customType?: unknown; data?: unknown };

function clearedContext(value: unknown): boolean {
  return isObject(value) && value.version === 1 && finiteNumber(value.updatedAt)
    && value.ticket === undefined && value.attention === undefined;
}

function clearedWorkflow(value: unknown): boolean {
  return isObject(value) && finiteNumber(value.updatedAt)
    && ["ticketId", "activeStep", "plan", "execution", "activity", "activityPasses", "currentStepComplete", "activeMode", "lens"]
      .every((field) => value[field] === undefined);
}

export function forkResetReady(entries: readonly unknown[], attempt: string): boolean {
  let context: unknown;
  let workflow: unknown;
  let confirmed = false;
  for (const value of entries) {
    if (!isObject(value)) continue;
    const entry: Entry = value;
    if (entry.type !== "custom") continue;
    if (entry.customType === CONTEXT_ENTRY) context = entry.data;
    else if (entry.customType === WORKFLOW_ENTRY) workflow = entry.data;
    else if (entry.customType === RESET_ENTRY && isObject(entry.data)
      && entry.data.version === 1 && entry.data.id === attempt && entry.data.status === "ready") {
      confirmed = clearedContext(context) && clearedWorkflow(workflow);
    }
  }
  return confirmed && clearedContext(context) && clearedWorkflow(workflow);
}

/** What a compact fork is checked against. `entries` is the whole session file, other branches included. */
export interface ForkCompactEvidence {
  branch: readonly unknown[];
  entries: readonly unknown[] | undefined;
  getCommands: () => readonly { name: string; source: string }[];
}

function workflowPackagePresent(getCommands: ForkCompactEvidence["getCommands"]): boolean {
  if (WORKFLOW_PACKAGE in globalThis) return true;
  // Pi throws until its commands can be read: an unknown answer keeps the strict check.
  try { return getCommands().some(({ name, source }) => source === "extension" && WORKFLOW_COMMAND.test(name)); }
  catch { return true; }
}

function hasTracking(entries: readonly unknown[]): boolean {
  return entries.some((entry) => isObject(entry) && (entry.type === "custom" && TRACKING_ENTRIES.has(entry.customType)
    || entry.type === "custom_message" && entry.customType === WORKFLOW_MESSAGE));
}

/** The workflow package confirmed its reset, or there is neither such a package nor anything for it to clear. */
export function forkCompactReady({ branch, entries, getCommands }: ForkCompactEvidence, attempt: string): boolean {
  return forkResetReady(branch, attempt)
    || entries !== undefined && !hasTracking(entries) && !workflowPackagePresent(getCommands);
}

/** A run names its tickets without linking one, so the cleared state alone does not show it. */
export function forkRunStarted(branch: readonly unknown[]): boolean {
  const workflow = [...branch].reverse().find((entry) => isObject(entry) && entry.type === "custom" && entry.customType === WORKFLOW_ENTRY);
  return isObject(workflow) && isObject(workflow.data) && workflow.data.orchestration !== undefined;
}

const RESET_ERROR = "Cannot confirm an unlinked copy. Enable or update your workflow package and reload Pi.";
function tracking(prefix: readonly unknown[]) {
  let required = false;
  let worktree: { recordId: string; revision: number } | undefined;
  let producer: string | undefined;
  for (const entry of prefix) {
    if (!isObject(entry) || entry.type !== "custom") continue;
    if (entry.customType === WORKFLOW_ENTRY) required = true;
    if (entry.customType !== CONTEXT_ENTRY) continue;
    required = true;
    const data = entry.data;
    if (!isObject(data) || data.version !== 1) throw new Error(RESET_ERROR);
    if (data.worktree === undefined) { worktree = undefined; continue; }
    const previous = parseWorktreeLifecycle(data.worktree);
    if (!previous) throw new Error(RESET_ERROR);
    worktree = { recordId: previous.recordId, revision: previous.revision };
    producer = previous.producer;
  }
  return { required, worktree, producer };
}

/** Unlike F, this copy must be safe to open even if the producer never starts in the new process. */
export function verifyDetachedReset(prefix: readonly unknown[], suffix: unknown, id: string): asserts suffix is DetachedEntry[] {
  const { required, worktree, producer } = tracking(prefix);
  if (!Array.isArray(suffix) || suffix.length !== (required ? 3 : 0)) throw new Error(RESET_ERROR);
  if (!required) return;
  const [ctx, wf, receipt] = suffix;
  const only = (value: unknown, ...keys: string[]): value is Record<string, unknown> => isObject(value) && Object.keys(value).every(key => keys.includes(key));
  if (ctx?.customType !== CONTEXT_ENTRY || !only(ctx.data, "version", "updatedAt", "worktree") || !clearedContext(ctx.data)
    || wf?.customType !== WORKFLOW_ENTRY || !only(wf.data, "updatedAt", "steps") || !finiteNumber(wf.data.updatedAt)
    || !Array.isArray(wf.data.steps) || !isDeepStrictEqual(wf.data.steps, parseWorkflowSteps(wf.data.steps))
    || receipt?.customType !== RESET_ENTRY || !only(receipt.data, "version", "id", "status")
    || receipt.data.version !== 1 || receipt.data.id !== id || receipt.data.status !== "ready") throw new Error(RESET_ERROR);
  const marker = ctx.data.worktree;
  if (worktree ? !only(marker, "version", "recordId", "producer", "revision", "updatedAt", "cleared")
    || !parseWorktreeLifecycle(marker)?.cleared || marker.recordId !== worktree.recordId || marker.producer !== producer
    || marker.revision !== worktree.revision + 1 : marker !== undefined) throw new Error(RESET_ERROR);
}

export function detachedReset(events: InteractionAdapter["events"], prefix: readonly unknown[], id: string, digest: string): DetachedEntry[] {
  const { required, worktree } = tracking(prefix);
  if (!required) return [];
  // Pi's bus delivers synchronously. Late or multiple replies cannot authorize a save.
  const replies: unknown[] = [];
  const off = events.on("pi-agent-hub:fork-reset-ready", data => { replies.push(data); });
  try { events.emit("pi-agent-hub:fork-reset", { version: 1, id, digest, ...(worktree && { worktree }) }); }
  finally { off(); }
  const reply = replies[0];
  if (replies.length !== 1 || !isObject(reply) || reply.version !== 1 || reply.id !== id || reply.digest !== digest) throw new Error(RESET_ERROR);
  const entries = structuredClone(reply.entries);
  verifyDetachedReset(prefix, entries, id);
  return entries;
}

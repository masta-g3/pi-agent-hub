import { isDeepStrictEqual } from "node:util";
import { finiteNumber, isObject } from "../core/atomic-json.js";

import { parseWorkflowSteps } from "../core/heartbeat.js";
import { parseWorktreeLifecycle } from "../core/session-context.js";
import type { InteractionAdapter } from "./session-interaction.js";
import type { DetachedEntry } from "./historical-fork.js";

const CONTEXT_ENTRY = "pi-agent-hub-context";
const WORKFLOW_ENTRY = "workflow-runtime";
const RESET_ENTRY = "workflow-runtime-reset";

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

const RESET_ERROR = "Cannot confirm an unlinked copy. Enable or update Rules and reload Pi.";
function tracking(prefix: readonly unknown[]) {
  let required = false;
  let worktree: { recordId: string; revision: number } | undefined;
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
  }
  return { required, worktree };
}

/** Unlike F, this copy must be safe to open even if the producer never starts in the new process. */
export function verifyDetachedReset(prefix: readonly unknown[], suffix: unknown, id: string): asserts suffix is DetachedEntry[] {
  const { required, worktree } = tracking(prefix);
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
    || !parseWorktreeLifecycle(marker)?.cleared || marker.recordId !== worktree.recordId || marker.producer !== "rules"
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

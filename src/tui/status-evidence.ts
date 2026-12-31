import { glyphs } from "./glyphs.js";
import type { RuntimeStatusEvidence } from "../core/types.js";
import { ageLabel } from "./age.js";
import type { CockpitPlacementReason, CockpitTier, RenderSession } from "./render-model.js";

export type StatusEvidenceField =
  | { kind: "fact"; label: "tmux" | "heartbeat" | "read" | "workflow" | "hub"; marker: string; tone: "success" | "error" | "dim"; value: string }
  | { kind: "result"; label: "result"; marker: string; status: RenderSession["displayStatus"]; tier: CockpitTier; reason: string };

export function hasUsefulStatusResult(session: RenderSession): boolean {
  if (["archived", "owner-error", "owner-turn-failed", "descendant-active"].includes(session.cockpitPlacement.kind)) return true;
  const reason = session.statusEvidence?.reason;
  return reason === "tmux-missing"
    || reason === "tmux-unknown"
    || reason === "pi-exited"
    || reason === "heartbeat-error"
    || reason === "heartbeat-shutdown"
    || reason === "heartbeat-missing"
    || reason === "heartbeat-stale";
}

export function statusEvidenceFields(session: RenderSession, now: number): StatusEvidenceField[] {
  const evidence = session.statusEvidence;
  const fields = statusEvidenceFacts(evidence, now);
  const placement = placementReason(session.cockpitPlacement, session.id);
  const runtime = evidence ? runtimeReason(evidence) : undefined;
  fields.push({
    kind: "result",
    label: "result",
    marker: glyphs.right,
    status: session.displayStatus,
    tier: session.cockpitTier,
    reason: [runtime, placement].filter(Boolean).join("; ") || "runtime evidence unavailable",
  });
  fields.push(workflowField(evidence?.workflow));
  return fields;
}

/** The tmux, heartbeat and read facts from the runtime evidence alone. */
export function statusEvidenceFacts(evidence: RuntimeStatusEvidence | undefined, now: number): StatusEvidenceField[] {
  if (!evidence) return [{ kind: "fact", label: "tmux", marker: glyphs.pendingStep, tone: "dim", value: "live evidence unavailable" }];
  return [tmuxField(evidence.tmux), heartbeatField(evidence.heartbeat, now), readField(evidence.acknowledgement.state),
    ...(evidence.heartbeat.olderHub ? [{ kind: "fact" as const, label: "hub" as const, marker: glyphs.pendingStep, tone: "dim" as const, value: `${OLDER_HUB}; reply /reload to update it` }] : [])];
}

/** What a session whose Pi has not reloaded since Hub was updated says; each surface then names its own way to reload. */
export const OLDER_HUB = "This session runs an older Hub";

function tmuxField(tmux: NonNullable<RenderSession["statusEvidence"]>["tmux"]): StatusEvidenceField {
  if (tmux.state === "present" && tmux.exitStatus !== undefined) {
    return { kind: "fact", label: "tmux", marker: glyphs.error, tone: "error", value: `pane kept after Pi exited with status ${tmux.exitStatus}` };
  }
  if (tmux.state === "present") return { kind: "fact", label: "tmux", marker: glyphs.ready, tone: "success", value: "tmux session present" };
  if (tmux.state === "unknown") {
    return { kind: "fact", label: "tmux", marker: glyphs.error, tone: "error", value: `tmux did not answer${tmux.error ? ` ${glyphs.pendingStep} ${tmux.error}` : ""}` };
  }
  return { kind: "fact", label: "tmux", marker: glyphs.pendingStep, tone: "dim", value: "tmux session missing" };
}

function heartbeatField(heartbeat: NonNullable<RenderSession["statusEvidence"]>["heartbeat"], now: number): StatusEvidenceField {
  if (heartbeat.freshness === "missing") {
    return { kind: "fact", label: "heartbeat", marker: glyphs.error, tone: "error", value: "no heartbeat" };
  }
  const age = heartbeat.updatedAt === undefined ? "unknown age" : `${ageLabel(Math.max(0, now - heartbeat.updatedAt))} old`;
  const state = heartbeat.state ? ` ${glyphs.pendingStep} Pi state ${heartbeat.state}` : "";
  const message = heartbeat.message ? ` ${glyphs.pendingStep} ${heartbeat.message}` : "";
  if (heartbeat.freshness === "stale") {
    return { kind: "fact", label: "heartbeat", marker: glyphs.error, tone: "error", value: `heartbeat stale ${glyphs.pendingStep} ${age}${state}${message}` };
  }
  return { kind: "fact", label: "heartbeat", marker: glyphs.ready, tone: "success", value: `heartbeat fresh ${glyphs.pendingStep} ${age}${state}${message}` };
}

function readField(state: NonNullable<RenderSession["statusEvidence"]>["acknowledgement"]["state"]): StatusEvidenceField {
  if (state === "unread") return { kind: "fact", label: "read", marker: glyphs.ready, tone: "success", value: "agent result is newer than your last read" };
  if (state === "read") return { kind: "fact", label: "read", marker: glyphs.ready, tone: "success", value: "latest agent result was read" };
  return { kind: "fact", label: "read", marker: glyphs.pendingStep, tone: "dim", value: "read state does not affect this result" };
}

function workflowField(workflow: RuntimeStatusEvidence["workflow"] | undefined): StatusEvidenceField {
  if (!workflow || workflow.source === "absent") {
    return { kind: "fact", label: "workflow", marker: glyphs.pendingStep, tone: "dim", value: "no workflow reported" };
  }
  const position = workflow.activeIndex !== undefined && workflow.stepCount !== undefined
    ? `producer step ${workflow.activeIndex + 1}/${workflow.stepCount}`
    : "producer workflow";
  const label = workflow.stepLabel ? ` ${glyphs.pendingStep} ${workflow.stepLabel}` : "";
  const source = workflow.source === "fresh" ? ` ${glyphs.pendingStep} fresh` : ` ${glyphs.pendingStep} retained from last fresh heartbeat`;
  return { kind: "fact", label: "workflow", marker: glyphs.pendingStep, tone: "dim", value: `${position}${label}${source}` };
}

function runtimeReason(evidence: RuntimeStatusEvidence): string {
  switch (evidence.reason) {
    case "tmux-missing": return "tmux session is gone; restart to continue";
    case "tmux-unknown": return "tmux observation failed; previous state kept";
    case "pi-exited": return `Pi exited with status ${evidence.tmux.exitStatus}; the pane is kept`;
    case "heartbeat-error": return "Pi heartbeat reported an error";
    case "heartbeat-shutdown": return "Pi heartbeat reported shutdown";
    case "heartbeat-active": return `fresh heartbeat reports ${evidence.heartbeat.state === "starting" ? "starting" : "running"}`;
    case "heartbeat-missing": return "no heartbeat yet; previous state kept";
    case "heartbeat-stale": return "Pi is not reporting; last known state kept";
    case "heartbeat-unread": return "fresh heartbeat reports an unread result";
    case "heartbeat-read": return "fresh heartbeat result was already read";
  }
}

export function placementReason(placement: CockpitPlacementReason, selectedId: string): string {
  const owner = placement.ownerId === selectedId ? "" : ` with owner ${JSON.stringify(placement.ownerTitle)}`;
  switch (placement.kind) {
    case "archived": return `lifecycle archived${owner}`;
    case "explicit-attention": return `${attentionReason(placement.attentionKind)}${owner}`;
    case "owner-error": return `owner reported an error${owner}`;
    case "owner-turn-failed": return `last turn failed${owner}`;
    case "unopened": return `not opened yet${owner}`;
    case "owner-active": return placement.ownerId === selectedId ? "" : `owner is ${placement.status}${owner}`;
    case "descendant-active": return `${placement.driverTitle} is ${placement.status}${owner}`;
    case "unread-reply": return `unread reply${owner}`;
    case "quiet": return placement.ownerId === selectedId ? "" : `owner tree is quiet${owner}`;
  }
}

function attentionReason(kind: "ready" | "question" | "blocked"): string {
  if (kind === "ready") return "producer marked work ready";
  if (kind === "question") return "producer asked a question";
  return "producer reported a blocker";
}

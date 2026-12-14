import { createHash } from "node:crypto";
import type { RuntimeSession, SessionAction, SessionActivity, SessionAttention } from "./types.js";
import { visibleAttention } from "./unread.js";

export interface HandoffEvidence {
  kind: "file" | "site";
  token: string;
  label: string;
}

/** The producer's short outcome when present, else the complete request text. */
export function outcomeHeadline(attention: SessionAttention): string {
  return attention.title?.trim() || attention.text;
}

/**
 * Classify explicit evidence on the current visible ready handoff. This does no I/O. The opaque token binds the
 * complete request and session target so later action code can reject a changed handoff before opening evidence.
 */
export function handoffEvidence(session: RuntimeSession): HandoffEvidence | undefined {
  if (session.kind === "subagent" || !session.piSessionId) return undefined;
  const attention = visibleAttention(session);
  const artifact = attention?.artifact?.trim();
  if (!attention || attention.kind !== "ready" || !attention.requestId || !artifact || artifact !== attention.artifact) return undefined;

  if (/[\p{Cc}\p{Bidi_Control}\\]/u.test(artifact) || artifact.startsWith("//")) return undefined;
  const site = /^[a-z][a-z0-9+.-]*:/iu.test(artifact);
  const label = site ? siteHost(artifact) : fileTail(artifact);
  if (!label) return undefined;

  const token = createHash("sha256").update(JSON.stringify([
    session.id,
    session.piSessionId,
    session.interaction?.instanceId ?? null,
    session.cwd,
    attention.requestId,
    attention.kind,
    attention.title ?? null,
    attention.text,
    attention.recommendation ?? null,
    attention.artifact,
  ])).digest("hex").slice(0, 24);
  return { kind: site ? "site" : "file", token, label };
}

function siteHost(artifact: string): string | undefined {
  const authority = /^https?:\/\/([^/?#]+)/iu.exec(artifact)?.[1];
  if (!authority || authority.includes("@") || /\s/u.test(artifact)) return undefined;
  let url: URL;
  try { url = new URL(artifact); } catch { return undefined; }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname || url.username || url.password) return undefined;
  return url.host;
}

function fileTail(artifact: string): string | undefined {
  const tail = artifact.split("/").pop();
  if (!tail || tail === "." || tail === "..") return undefined;
  const pathLike = artifact.includes("/") || /^\.?[^.\s]+\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(tail);
  return pathLike ? artifact.split("/").slice(-2).join("/") : undefined;
}

/** The facts a list row may lead with, as each front end reads them from its own session shape. */
export interface RowLeadFacts {
  /** The visible request, if any. */
  attention?: SessionAttention;
  /** The session reports an error: its fault text, already plain; empty means none. */
  error?: string;
  /** Pi stopped reporting while its pane lives: how long ago it last reported, as the front end words an age. */
  stale?: string;
  /** The agent works now (starting or running). */
  live: boolean;
  activity?: SessionActivity;
  /** The row can draw a stepper: the nodes of the session's current workflow step. */
  stepper?: boolean;
  /** The producer lens's DOING. */
  doing?: string;
  /** The progress note's NEXT. */
  next?: string;
  /** The first running subagent, when the row should name it. */
  child?: { agentName: string; taskPreview?: string };
  /** The progress note's DONE. */
  done?: string;
  /** The context's handoff, also once read. */
  said?: SessionAttention;
  /** The ticket copy, else the goal. */
  task?: string;
}

/** Which fact a row leads with, with its raw value; each front end labels and formats it its own way. */
export type RowLead =
  | { kind: "request"; attention: SessionAttention }
  | { kind: "error"; text: string }
  | { kind: "stale"; age: string }
  | { kind: "stepper" }
  | { kind: "doing"; text: string }
  | { kind: "next"; text: string }
  | { kind: "done"; text: string }
  | { kind: "now"; action: SessionAction }
  | { kind: "sub"; child: { agentName: string; taskPreview?: string } }
  | { kind: "said"; attention: SessionAttention }
  | { kind: "task"; text: string };

/**
 * The one precedence for a list row's status: the request, the fault, a Pi that stopped reporting, the stepper, the lens DOING, the progress
 * note (what comes next while the agent rests, else what was done), the live (or last) tool call, the running
 * subagent, a handoff already read, then the task. The agent's own note outranks its tool call.
 */
export function rowLead(facts: RowLeadFacts): RowLead | undefined {
  const action = facts.live ? facts.activity?.current ?? facts.activity?.recent?.[0] : undefined;
  if (facts.attention) return { kind: "request", attention: facts.attention };
  if (facts.error) return { kind: "error", text: facts.error };
  if (facts.stale) return { kind: "stale", age: facts.stale };
  if (facts.stepper) return { kind: "stepper" };
  if (facts.doing) return { kind: "doing", text: facts.doing };
  // NEXT predicts the turn after the note; once the agent works again it is stale.
  if (facts.next && !facts.live) return { kind: "next", text: facts.next };
  if (facts.done) return { kind: "done", text: facts.done };
  if (action) return { kind: "now", action };
  if (facts.child) return { kind: "sub", child: facts.child };
  if (facts.said) return { kind: "said", attention: facts.said };
  if (facts.task) return { kind: "task", text: facts.task };
  return undefined;
}

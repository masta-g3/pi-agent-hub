import type { SessionAction, SessionActivity, SessionAttention } from "./types.js";

/** The facts a list row may lead with, as each front end reads them from its own session shape. */
export interface RowLeadFacts {
  /** The visible request, if any. */
  attention?: SessionAttention;
  /** The session reports an error: its fault text, already plain; empty means none. */
  error?: string;
  /** The agent works now (starting or running). */
  live: boolean;
  activity?: SessionActivity;
  /** The producer lens's DOING. */
  doing?: string;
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
  | { kind: "doing"; text: string }
  | { kind: "now"; action: SessionAction }
  | { kind: "sub"; child: { agentName: string; taskPreview?: string } }
  | { kind: "done"; text: string }
  | { kind: "said"; attention: SessionAttention }
  | { kind: "task"; text: string };

/**
 * The one precedence for a list row's status: the request, the fault, the lens DOING, the live (or last) tool call,
 * the running subagent, the last progress note, a handoff already read, then the task.
 */
export function rowLead(facts: RowLeadFacts): RowLead | undefined {
  const action = facts.live ? facts.activity?.current ?? facts.activity?.recent?.[0] : undefined;
  if (facts.attention) return { kind: "request", attention: facts.attention };
  if (facts.error) return { kind: "error", text: facts.error };
  if (facts.doing) return { kind: "doing", text: facts.doing };
  if (action) return { kind: "now", action };
  if (facts.child) return { kind: "sub", child: facts.child };
  if (facts.done) return { kind: "done", text: facts.done };
  if (facts.said) return { kind: "said", attention: facts.said };
  if (facts.task) return { kind: "task", text: facts.task };
  return undefined;
}

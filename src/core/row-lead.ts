import { createHash } from "node:crypto";
import { callWords, readsAtAGlance } from "./tool-action.js";
import type { RemainingItem, RuntimeSession, SessionAction, SessionActivity, SessionAttention, TurnEnd, WorkflowLens, WorkflowLensCount, WorkflowRuntimeSnapshot } from "./types.js";
import { turnEndOf } from "./turn.js";
import { runningQuestion, visibleAttention } from "./unread.js";

export interface HandoffEvidence {
  kind: "file" | "site";
  token: string;
  label: string;
}

/** A subagent that ended without failing: lists fold these under one line, and keep a failed one in view. */
export const foldsAway = (session: Pick<RuntimeSession, "ended">): boolean => session.ended !== undefined && session.ended.how !== "failed";

/** The line they fold under, such as `18 finished`; `ended` once one of them was stopped. */
export const foldedWord = (rows: readonly Pick<RuntimeSession, "ended">[]): string =>
  `${rows.length} ${rows.every((row) => row.ended?.how === "finished") ? "finished" : "ended"}`;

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
    attention.reply ?? null,
    attention.artifact,
  ])).digest("hex").slice(0, 24);
  return { kind: site ? "site" : "file", token, label };
}

/** A file that is written to be read. */
export const isDocument = (path: string): boolean => /\.(?:md|markdown)$/iu.test(path);

/** Evidence by what it opens: a GitHub pull request by its number, another site by its host, a file by its diff, a document by its name's kind alone: a new one has no diff. */
export function evidenceAction(evidence: HandoffEvidence, artifact: string): string {
  if (evidence.kind === "file") return isDocument(artifact) ? "Open file" : "Review diff";
  const pull = /^https?:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)(?:[/?#]|$)/iu.exec(artifact)?.[1];
  return pull ? `View PR #${pull}` : `Open ${evidence.label}`;
}

/** Whether two names say the same apart from letter case, spaces and signs: a repository then adds nothing to its project. */
export function sameName(left: string, right: string): boolean {
  const key = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return key(left) === key(right);
}

/**
 * When a session last did something, or undefined when Pi did not say: the newer of the heartbeat's time and the live
 * bridge's, which also moves while text is written.
 */
export function lastEventAt(activity: SessionActivity | undefined, live: number | undefined): number | undefined {
  const times = [activity?.eventAt, live].filter((at) => at !== undefined);
  return times.length ? Math.max(...times) : undefined;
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

/**
 * What is left to do, as a list row says it: `Merge`, or with counts once a label repeats, `Merge 1 · Clean up 2`.
 * `short` keeps the first label and how many more. Never attention: it changes no tier, order or notification.
 */
export function remainingWords(items: readonly RemainingItem[] | undefined, short = false): string {
  if (!items?.length) return "";
  if (short) return items.length > 1 ? `${items[0]!.label} +${items.length - 1}` : items[0]!.label;
  const labels = [...new Set(items.map((item) => item.label))];
  const counted = labels.length < items.length;
  return labels.map((label) => counted ? `${label} ${items.filter((item) => item.label === label).length}` : label).join(" · ");
}

export const isCompacting = (activity: SessionActivity | undefined): boolean => activity?.compaction?.phase === "running";

/** The helpers a session waits for, oldest first, each with what it does when known. */
export interface HelperWait { helpers: { name: string; doing?: string }[] }

/**
 * Whether a session waits for its helpers: its own turn ended while a direct one works. While its turn runs, its call
 * in flight (such as `subagent wait`) says so itself. Its own request, a fault, a compaction, silence or an archived row
 * say something else. A state only: it never moves a row or asks for anything.
 */
export function waitingForHelpers(session: RuntimeSession, family: readonly RuntimeSession[]): HelperWait | undefined {
  if (session.status !== "waiting" && session.status !== "idle") return undefined;
  if (session.ended || session.bucket === "archived" || isCompacting(session.activity) || session.statusEvidence?.reason === "heartbeat-stale" || turnEndOf(session) || visibleAttention(session)) return undefined;
  const helpers = family.filter((child) => child.kind === "subagent" && child.parentId === session.id && !child.ended && (child.status === "running" || child.status === "starting"))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
    .map((child) => { const doing = helperDoing(child); return { name: child.agentName ?? child.title, ...(doing ? { doing } : {}) }; });
  return helpers.length ? { helpers } : undefined;
}
/** What a wait says of its helper: a command that does not read at a glance, or only a path, adds nothing to the name. */
function helperDoing(child: RuntimeSession): string | undefined {
  if (isCompacting(child.activity)) return "Compacting\u2026";
  const lead = helperLead(child);
  if (lead?.kind === "doing") return lead.text;
  const call = child.activity?.current;
  if (!call) return lead?.kind === "task" ? lead.text : undefined;
  if (!readsAtAGlance(call)) return undefined;
  const { tool, text } = callWords(call);
  return [tool !== "bash" && tool, text].filter(Boolean).join(" ");
}

/** What a subagent's own row says after its name. */
export type HelperLead = { kind: "doing"; text: string } | { kind: "now"; action: SessionAction } | { kind: "task"; text: string };
/** Its DOING, else its live call when that reads at a glance, else its task, else that call anyway. One that ended is known by its task. */
export function helperLead(child: Pick<RuntimeSession, "ended" | "status" | "activity" | "workflow" | "lens" | "taskPreview">): HelperLead | undefined {
  const doing = child.ended ? undefined : (child.workflow?.lens ?? child.lens)?.doing;
  if (doing) return { kind: "doing", text: doing };
  const call = !child.ended && works(child) && !isCompacting(child.activity) ? child.activity?.current : undefined;
  if (call && readsAtAGlance(call)) return { kind: "now", action: call };
  const task = child.taskPreview?.trim();
  return task ? { kind: "task", text: task } : call && { kind: "now", action: call };
}

const works = (session: Pick<RuntimeSession, "status">) => session.status === "running" || session.status === "starting";

/** From here a running call's age shows on its row: a fact, never a warning. */
const LONG_CALL_MS = 10 * 60_000;
/** How long the call in flight has run, once that is long. A row that asks, failed, went silent or compacts says something else. */
export function longCall(session: RuntimeSession, now: number): number | undefined {
  if (session.ended || !works(session) || isCompacting(session.activity) || session.statusEvidence?.reason === "heartbeat-stale" || turnEndOf(session) || visibleAttention(session) || runningQuestion(session)) return undefined;
  const age = session.activity?.current ? now - session.activity.current.at : 0;
  return age >= LONG_CALL_MS ? age : undefined;
}
/** Whom it waits for: the one helper by name, or how many. */
export const waitedFor = ({ helpers }: HelperWait): string => helpers.length === 1 ? helpers[0]!.name : `${helpers.length} subagents`;
/** The state as a word, where a surface else says Working, Waiting or Idle. */
export const waitingWord = ({ helpers }: HelperWait): string => `Waiting for ${helpers.length === 1 ? "subagent" : "subagents"}`;
/** What a list row or board card says after `Waiting`: `for 3 subagents`, or the one by name and what it does. */
export const waitWords = (wait: HelperWait): { whom: string; doing?: string } => {
  const doing = wait.helpers.length === 1 ? wait.helpers[0]!.doing : undefined;
  return { whom: `for ${waitedFor(wait)}`, ...(doing ? { doing } : {}) };
};
/** Running direct and nested subagents apart, such as `2 direct, 1 nested running`; only when both exist. */
export function helperSplit(id: string, descendants: readonly Pick<RuntimeSession, "kind" | "parentId" | "status">[]): string | undefined {
  const running = descendants.filter((child) => child.kind === "subagent" && (child.status === "running" || child.status === "starting"));
  const direct = running.filter((child) => child.parentId === id).length;
  return direct && direct < running.length ? `${direct} direct, ${running.length - direct} nested running` : undefined;
}
/** A session that declared a ticket run. */
export const orchestrates = (session: Pick<RuntimeSession, "orchestration">): boolean => Boolean(session.orchestration?.ticketIds.length);
/** The lens DOING for a list row. */
export const rowDoing = ({ workflow, lens }: { workflow?: WorkflowRuntimeSnapshot; lens?: WorkflowLens }): string | undefined => (workflow?.lens ?? lens)?.doing;
/** An orchestrator's committed tickets, also from Rules that sent only the tally; one ticket has no count. */
export function runTally(session: RuntimeSession): WorkflowLensCount | undefined {
  const lens = orchestrates(session) ? session.workflow?.lens ?? session.lens : undefined;
  const run = lens?.run;
  const states = run?.tickets?.length ? run.tickets.map((ticket) => ticket.state === "committed") : run?.nodes.filter((node) => !node.gate).map((node) => node.state === "done");
  const tally = states ? { completed: states.filter(Boolean).length, total: states.length } : lens?.progress?.unit === "committed" ? lens.progress : undefined;
  return tally && tally.total > 1 ? { completed: tally.completed, total: tally.total } : undefined;
}
/** That tally in a list row's words, such as `2 of 7 done`. */
export function runCount(session: RuntimeSession): string | undefined {
  const tally = runTally(session);
  return tally && `${tally.completed} of ${tally.total} done`;
}
/**
 * Whether an orchestrator's status line with this lead reads ORCH and ends with the run's count. A request, a fault,
 * silence, a cut-off turn and an unread reply stand alone; there, and on a row without a status line, the `⊛` by the title marks the run.
 */
export const leadNamesRun = (lead: RowLead | undefined): boolean => !lead || !["request", "error", "turn-end", "stale", "reply"].includes(lead.kind);
/** A declared orchestration's run without a workflow position, as the card, the board recap and the ticket table read it. */
export const declaredRun = (session: RuntimeSession) => !session.workflow && session.orchestration?.ticketIds.length ? session.lens?.run : undefined;

/** The facts a list row may lead with, as each front end reads them from its own session shape. */
export interface RowLeadFacts {
  /** The visible request, if any. */
  attention?: SessionAttention;
  /** The session reports an error: its fault text, already plain; empty means none. */
  error?: string;
  /** How the last turn ended when it did not finish (`turnEndOf()`). */
  turnEnd?: TurnEnd;
  /** Pi stopped reporting while its pane lives: how long ago it last reported, as the front end words an age. */
  stale?: string;
  /** The agent works now (starting or running). */
  live: boolean;
  /** `activity.compaction` running takes the line of a live row: no tool runs meanwhile. */
  activity?: SessionActivity;
  /** The helpers it waits for (`waitingForHelpers()`); a wait outranks the step's name and a declared run. */
  waiting?: HelperWait;
  /** The start of an unread reply; only for a list row. */
  reply?: string;
  /** The row can draw a stepper: the nodes of the session's current workflow step. An orchestrator's list row never does. */
  stepper?: boolean;
  /** The producer lens's DOING; a list row takes `rowDoing()`. */
  doing?: string;
  /** The first running subagent, when the row should name it. */
  child?: { agentName: string; taskPreview?: string };
  /** The context's handoff, also once read. */
  said?: SessionAttention;
  /** An orchestrator's published goal: while it works, this leads between its calls. */
  runGoal?: string;
  /** The ticket copy, else the goal. */
  task?: string;
}

/** Which fact a row leads with, with its raw value; each front end labels and formats it its own way. */
export type RowLead =
  | { kind: "request"; attention: SessionAttention }
  | { kind: "error"; text: string }
  | { kind: "turn-end"; end: TurnEnd }
  | { kind: "stale"; age: string }
  | { kind: "compacting" }
  | { kind: "waiting"; wait: HelperWait }
  | { kind: "reply"; text: string }
  | { kind: "stepper" }
  | { kind: "doing"; text: string }
  /** `live`: the call runs now; else it is the last finished one, shown between two calls. */
  | { kind: "now"; action: SessionAction; live: boolean }
  | { kind: "sub"; child: { agentName: string; taskPreview?: string } }
  | { kind: "said"; attention: SessionAttention }
  | { kind: "task"; text: string };

/**
 * The one precedence for a list row's status: a failed turn, the request, the fault, a Pi that stopped reporting, an interrupted turn, a running compaction, a wait for helpers, an unread reply, the stepper, the lens DOING,
 * the live tool call, a working orchestrator's goal, the last call, the running subagent, a handoff already read, then the task.
 * A call that does not read at a glance gives its place to the goal or task, when there is one.
 */
export function rowLead(facts: RowLeadFacts): RowLead | undefined {
  const current = facts.live ? facts.activity?.current : undefined;
  const last = facts.live ? facts.activity?.recent?.[0] : undefined;
  const goal = facts.runGoal ?? facts.task;
  const call = (action: SessionAction, live: boolean): RowLead => goal && !readsAtAGlance(action) ? { kind: "task", text: goal } : { kind: "now", action, live };
  // The failure put the row in HEALTH; an older request stays on the card.
  if (facts.turnEnd?.kind === "failed") return { kind: "turn-end", end: facts.turnEnd };
  if (facts.attention) return { kind: "request", attention: facts.attention };
  if (facts.error) return { kind: "error", text: facts.error };
  if (facts.stale) return { kind: "stale", age: facts.stale };
  if (facts.turnEnd) return { kind: "turn-end", end: facts.turnEnd };
  if (facts.live && isCompacting(facts.activity)) return { kind: "compacting" };
  if (facts.waiting) return { kind: "waiting", wait: facts.waiting };
  if (facts.reply) return { kind: "reply", text: facts.reply };
  if (facts.stepper) return { kind: "stepper" };
  if (facts.doing) return { kind: "doing", text: facts.doing };
  if (current) return call(current, true);
  if (facts.live && facts.runGoal) return { kind: "task", text: facts.runGoal };
  if (last) return call(last, false);
  if (facts.child) return { kind: "sub", child: facts.child };
  if (facts.said) return { kind: "said", attention: facts.said };
  if (facts.task) return { kind: "task", text: facts.task };
  return undefined;
}

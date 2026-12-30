import type { WorkflowLensRun, WorkflowLensRunTicket } from "./types.js";

/** Minutes a ticket may stay in one step before it reads as stalled, by step short. */
export type StallMinutes = Readonly<Record<string, number>>;
export const DEFAULT_STALL_MINUTES: StallMinutes = { PL: 30, EX: 45, RV: 45, RF: 30, CM: 15 };

/** What a runner child reports for its ticket, read from its own heartbeat. */
export interface RunnerFacts {
  /** Exact direct child behind these facts, for read-only inspection. */
  sessionId?: string;
  step?: string;
  /** When the runner's workflow last changed. */
  since?: number;
  status: "running" | "waiting" | "idle" | "error" | "stopped";
  doing?: string;
}

/** One ticket as the dashboard shows it: the producer's facts, overlaid with its runner's fresher ones. */
export interface RunTicketView {
  id: string;
  /** The id's distinctive tail, such as `003` for `audit-003` when every ticket shares the prefix. */
  short: string;
  title?: string;
  kind: "done" | "active" | "parked" | "failed" | "queued";
  step?: string;
  /** Milliseconds in the current state and step; absent when the producer sends no time. */
  inStepMs?: number;
  /** Over its step's stall limit. */
  stalled: boolean;
  blocker?: string;
  commit?: string;
  runner?: RunnerFacts;
}

/** The single ticket a row names: the most urgent problem, else the slowest active ticket, else every ticket committed. */
export type RunException =
  | { kind: "parked" | "failed" | "stalled" | "slowest"; ticket: RunTicketView }
  | { kind: "committed" };

export interface RunView {
  done: number;
  total: number;
  tickets: RunTicketView[];
  summary: {
    active: number;
    queued: number;
    parked: number;
    failed: number;
    slow: number;
    /** Only active tickets; the summary counts failed runners separately. */
    steps: { step: string; count: number }[];
    /** Disjoint lists of full ids in producer order; a blocker takes precedence over elapsed time. */
    issues: string[];
    slowIds: string[];
  };
  exception?: RunException;
  /** Board positions retain failed runners at their step. */
  steps: { step: string; count: number }[];
  pr?: { label: string; state?: "open" | "checks-failed" | "merged" };
  /** Newest ticket move, from the producer or a runner. */
  lastMoveAt?: number;
  /** The producer's step order, for the gauge. */
  stepOrder: readonly string[];
}

/** A step's place in the producer's order; steps outside it, or without an order, come last. */
function stepRank(order: readonly string[], step: string | undefined): number {
  const index = step ? order.indexOf(step) : -1;
  return index < 0 ? order.length : index;
}

function stepCounts(tickets: RunTicketView[], order: readonly string[]): RunView["steps"] {
  const counts = new Map<string, number>();
  for (const { step = "?" } of tickets) counts.set(step, (counts.get(step) ?? 0) + 1);
  return [...counts].sort(([a], [b]) => stepRank(order, a) - stepRank(order, b)).map(([step, count]) => ({ step, count }));
}

/** The id's tail after the prefix every ticket shares, else the whole id. */
function shortIds(ids: readonly string[]): string[] {
  const prefix = (id: string) => id.slice(0, id.lastIndexOf("-") + 1);
  const shared = ids.length > 1 && ids.every((id) => prefix(id) && prefix(id) !== id && prefix(id) === prefix(ids[0]!));
  return ids.map((id) => shared ? id.slice(prefix(id).length) : id);
}

/** Older producers send nodes only (`003 EX` and a state, without times); the run's ids come in the same order. */
function ticketsFromNodes(run: WorkflowLensRun, ids: readonly string[]): WorkflowLensRunTicket[] {
  const nodes = run.nodes.filter((node) => !node.gate);
  return nodes.map((node, index) => {
    const [label, step] = node.label.split(" ");
    const state = node.state === "done" ? "committed" : node.state === "active" ? "running" : node.state === "attention" ? "parked" : "queued";
    return { id: nodes.length === ids.length ? ids[index]! : label!, state, ...(step ? { step } : {}), since: Number.NaN };
  });
}

/**
 * The run as the dashboard shows it. Producer tickets are authoritative for state; a runner that reports a
 * later step overrides the step, and a failed runner marks its ticket failed, because the producer publishes
 * only at its gates.
 */
export function runView(run: WorkflowLensRun, now: number, runners: ReadonlyMap<string, RunnerFacts>, limits: StallMinutes = DEFAULT_STALL_MINUTES, ids: readonly string[] = []): RunView {
  const order = run.stepOrder ?? [];
  const source = run.tickets?.length ? run.tickets : ticketsFromNodes(run, ids);
  const shorts = shortIds(source.map((ticket) => ticket.id));
  let lastMoveAt: number | undefined;
  const moved = (at: number | undefined) => { if (at !== undefined && Number.isFinite(at)) lastMoveAt = Math.max(lastMoveAt ?? 0, at); };
  const tickets = source.map((ticket, index): RunTicketView => {
    const open = ticket.state === "running" || ticket.state === "gated";
    const runner = open ? runners.get(ticket.id.toLowerCase()) : undefined;
    // A live runner that has moved past the producer's step names the step; its time in that step stays unknown
    // until the producer publishes the move, so it cannot read as stalled. A stopped runner's snapshot is history.
    const live = runner && runner.status !== "stopped" && (runner.since ?? 0) > (Number.isFinite(ticket.since) ? ticket.since : 0);
    // Only a known producer order can say a step comes later.
    const runnerAhead = Boolean(live && runner!.step && order.includes(runner!.step) && order.includes(ticket.step ?? "")
      && stepRank(order, runner!.step) > stepRank(order, ticket.step));
    const step = runnerAhead ? runner!.step : ticket.step;
    const since = runnerAhead ? Number.NaN : ticket.since;
    moved(ticket.since);
    const kind = ticket.state === "committed" ? "done" : ticket.state === "parked" ? "parked" : ticket.state === "queued" ? "queued" : runner?.status === "error" ? "failed" : "active";
    const inStepMs = since !== undefined && Number.isFinite(since) && kind !== "done" && kind !== "queued" ? Math.max(0, now - since) : undefined;
    const limit = step ? limits[step] : undefined;
    return {
      id: ticket.id,
      short: shorts[index]!,
      ...(ticket.title ? { title: ticket.title } : {}),
      kind,
      ...(step ? { step } : {}),
      ...(inStepMs !== undefined ? { inStepMs } : {}),
      stalled: kind === "active" && inStepMs !== undefined && limit !== undefined && inStepMs > limit * 60_000,
      ...(ticket.blocker ? { blocker: ticket.blocker } : {}),
      ...(ticket.commit ? { commit: ticket.commit } : {}),
      ...(runner ? { runner } : {}),
    };
  });
  const done = tickets.filter((ticket) => ticket.kind === "done").length;
  const active = tickets.filter((ticket) => ticket.kind === "active");
  const issues: string[] = [];
  const slowIds: string[] = [];
  for (const ticket of tickets) {
    if (ticket.kind === "parked" || ticket.kind === "failed" || (ticket.kind === "active" && ticket.blocker)) issues.push(ticket.id);
    else if (ticket.stalled) slowIds.push(ticket.id);
  }
  const summary = {
    active: active.length,
    queued: tickets.filter((ticket) => ticket.kind === "queued").length,
    parked: tickets.filter((ticket) => ticket.kind === "parked").length,
    failed: tickets.filter((ticket) => ticket.kind === "failed").length,
    steps: stepCounts(active, order),
    slow: slowIds.length, issues, slowIds,
  };
  // Longest past its own limit among stalled tickets, so a long execute does not hide a stuck review; else the longest open.
  const pressure = (ticket: RunTicketView) => (ticket.inStepMs ?? 0) - limits[ticket.step!]! * 60_000;
  const stalled = active.filter((ticket) => ticket.stalled).sort((a, b) => pressure(b) - pressure(a))[0];
  const slowest = [...active].sort((a, b) => (b.inStepMs ?? -1) - (a.inStepMs ?? -1))[0];
  const parked = tickets.find((ticket) => ticket.kind === "parked");
  const failed = tickets.find((ticket) => ticket.kind === "failed");
  const exception: RunException | undefined = parked ? { kind: "parked", ticket: parked }
    : failed ? { kind: "failed", ticket: failed }
    : stalled ? { kind: "stalled", ticket: stalled }
    : slowest ? { kind: "slowest", ticket: slowest }
    : done === tickets.length && tickets.length ? { kind: "committed" }
    : undefined;
  const steps = failed ? stepCounts(tickets.filter(ticket => ticket.kind === "active" || ticket.kind === "failed"), order) : summary.steps;
  const gate = run.nodes.find((node) => node.gate);
  const pr = run.pr ?? (gate ? { label: gate.label.replace(/^PR\s*/u, "") || "PR", ...(gate.state === "done" ? { state: "merged" as const } : {}) } : undefined);
  return { done, total: tickets.length, tickets, summary, ...(exception ? { exception } : {}), steps, ...(pr ? { pr } : {}), ...(lastMoveAt !== undefined ? { lastMoveAt } : {}), stepOrder: order };
}

/** Gauge order: committed, active by the producer's step order (failed and stalled in place), parked, then queued. */
export function gaugeOrder(tickets: readonly RunTicketView[], order: readonly string[] = []): RunTicketView[] {
  const rank = (ticket: RunTicketView) => ticket.kind === "done" ? 0 : ticket.kind === "queued" ? 3 : ticket.kind === "parked" ? 2 : 1;
  return [...tickets].sort((a, b) => rank(a) - rank(b) || (rank(a) === 1 ? stepRank(order, a.step) - stepRank(order, b.step) : 0));
}

/** Minutes as a short age: `36m`, `2h`, `3d`. */
export function inStepLabel(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

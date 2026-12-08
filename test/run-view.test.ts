import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession, WorkflowLensRun, WorkflowRuntimeSnapshot } from "../src/core/types.js";
import { gaugeOrder, runView } from "../src/core/run-view.js";
import { parseHeartbeat, parseWorkflowEntry } from "../src/core/heartbeat.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const STEPS = [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }, { id: "reflect", short: "RF" }, { id: "commit", short: "CM" }];

const RUN: WorkflowLensRun = {
  label: "RUN",
  stepOrder: ["PL", "EX", "RV", "RF", "CM"],
  nodes: [
    { label: "001", state: "done" }, { label: "002", state: "done" }, { label: "003 RV", state: "active" },
    { label: "004 EX", state: "active" }, { label: "005", state: "pending" }, { label: "PR #37", state: "pending", gate: true },
  ],
  tickets: [
    { id: "audit-001", state: "committed", since: NOW - 90 * MIN, commit: "6f6ad1d" },
    { id: "audit-002", state: "committed", since: NOW - 80 * MIN },
    { id: "audit-003", state: "running", step: "RV", since: NOW - 50 * MIN, title: "Truthful row states" },
    { id: "audit-004", state: "running", step: "EX", since: NOW - 9 * MIN, title: "Extension faults", blocker: "Waits on a flaky test" },
    { id: "audit-005", state: "queued", since: NOW - 90 * MIN },
  ],
  pr: { label: "#37", state: "open" },
};
const IDS = RUN.tickets!.map((ticket) => ticket.id);

test("the run names its most urgent ticket: parked, then a failed runner, then over its step limit, then the slowest", () => {
  const stalled = runView(RUN, NOW, new Map());
  assert.equal(stalled.done, 2);
  assert.equal(stalled.total, 5);
  assert.deepEqual(stalled.steps, [{ step: "EX", count: 1 }, { step: "RV", count: 1 }]);
  assert.equal(stalled.exception?.kind, "stalled");
  assert.equal(stalled.exception && "ticket" in stalled.exception ? stalled.exception.ticket.short : "", "003");
  // The newest ticket move is the run's age, not the agent's own state.
  assert.equal(stalled.lastMoveAt, NOW - 9 * MIN);

  const failed = runView(RUN, NOW, new Map([["audit-004", { status: "error" as const, step: "EX" }]]));
  assert.equal(failed.exception?.kind, "failed");
  assert.equal(failed.tickets.find((ticket) => ticket.short === "004")?.kind, "failed");

  const parked = runView({ ...RUN, tickets: RUN.tickets!.map((ticket) => ticket.id === "audit-005" ? { ...ticket, state: "parked" as const } : ticket) }, NOW, new Map());
  assert.equal(parked.exception?.kind, "parked");

  // Under its limit the slowest ticket still shows, muted, relative to its own step's limit.
  const calm = runView(RUN, NOW - 30 * MIN, new Map());
  assert.equal(calm.exception?.kind, "slowest");

  // Every ticket committed is not a merge: only the producer's PR state says merged.
  const committed = runView({ ...RUN, tickets: RUN.tickets!.map((ticket) => ({ ...ticket, state: "committed" as const })) }, NOW, new Map());
  assert.equal(committed.exception?.kind, "committed");

  // A stalled ticket outranks a running ticket whose step is unknown, however long that one has run.
  const unknown = runView({ ...RUN, tickets: [...RUN.tickets!, { id: "audit-006", state: "running" as const, since: NOW - 300 * MIN }] }, NOW, new Map());
  assert.equal(unknown.exception && "ticket" in unknown.exception ? unknown.exception.ticket.short : "", "003");
});

test("a runner past the producer's step names the step; an older producer's nodes still give a run", () => {
  // A stopped runner's older snapshot is history and never overrides the producer.
  const stopped = runView(RUN, NOW, new Map([["audit-004", { status: "stopped" as const, step: "RV", since: NOW - MIN }]]));
  assert.equal(stopped.tickets.find((each) => each.short === "004")?.step, "EX");
  const ahead = runView(RUN, NOW, new Map([["audit-004", { status: "running" as const, step: "RV", since: NOW - MIN }]]));
  const ticket = ahead.tickets.find((each) => each.short === "004")!;
  assert.equal(ticket.step, "RV");
  // Its time in the new step is unknown until the producer publishes the move, so it cannot read as stalled.
  assert.equal(ticket.inStepMs, undefined);
  assert.equal(ticket.stalled, false);

  const { tickets: _tickets, pr: _pr, stepOrder: _order, ...older } = RUN;
  const view = runView(older, NOW, new Map([["audit-003", { status: "error" as const }]]), undefined, IDS);
  assert.deepEqual(view.tickets.map((each) => [each.id, each.kind, each.step]), [
    ["audit-001", "done", undefined], ["audit-002", "done", undefined], ["audit-003", "failed", "RV"], ["audit-004", "active", "EX"], ["audit-005", "queued", undefined],
  ]);
  assert.deepEqual(view.pr, { label: "#37" });
});

test("step order comes from the producer; without it no runner counts as ahead", () => {
  const ticket = (id: string, step: string) => ({ id, state: "running" as const, step, since: NOW - MIN });
  const custom: WorkflowLensRun = { label: "RUN", nodes: [{ label: "x", state: "active" }], stepOrder: ["A", "B", "C"],
    tickets: [ticket("w-001", "C"), ticket("w-002", "A"), ticket("w-003", "Z")] };
  const view = runView(custom, NOW, new Map([["w-002", { status: "running" as const, step: "B", since: NOW }]]));
  // Producer order, unknown steps last; the gauge's active cells follow the same order.
  assert.deepEqual(view.steps.map((each) => each.step), ["B", "C", "Z"]);
  assert.deepEqual(gaugeOrder(view.tickets, custom.stepOrder).map((each) => each.short), ["002", "001", "003"]);
  assert.equal(view.tickets.find((each) => each.short === "002")?.step, "B");
  const { stepOrder: _order, ...unordered } = custom;
  const plain = runView(unordered, NOW, new Map([["w-002", { status: "running" as const, step: "B", since: NOW }]]));
  assert.equal(plain.tickets.find((each) => each.short === "002")?.step, "A");
});

test("a custom step's limit stalls a matching ticket", () => {
  const run: WorkflowLensRun = { label: "RUN", nodes: [{ label: "1", state: "active" }], tickets: [{ id: "w-001", state: "running", step: "XX", since: NOW - 6 * MIN }] };
  assert.equal(runView(run, NOW, new Map(), { XX: 5 }).exception?.kind, "stalled");
  assert.equal(runView(run, NOW, new Map(), { XX: 10 }).exception?.kind, "slowest");
});

test("a lens-only entry keeps the producer's ordered steps on its run", () => {
  const steps = [{ id: "a", short: "A" }, { id: "b", short: "B" }];
  const entry = (extra: Record<string, unknown>) => parseWorkflowEntry({ lens: { run: { label: "RUN", nodes: [{ label: "1", state: "active" }] } }, ...extra });
  assert.deepEqual((entry({ steps }) as { lens: { run: WorkflowLensRun } }).lens.run.stepOrder, ["A", "B"]);
  assert.equal((entry({}) as { lens: { run: WorkflowLensRun } }).lens.run.stepOrder, undefined);
  // Longer shorts survive the heartbeat round trip, and a ticket in such a step can stall.
  const long = [{ id: "init", short: "INIT" }, { id: "build", short: "BUILD" }, { id: "ship", short: "SHIP" }];
  const run = (entry({ steps: long }) as { lens: { run: WorkflowLensRun } }).lens.run;
  const beat = parseHeartbeat({ managedSessionId: "o", cwd: "/tmp", state: "running", stateSince: 1, updatedAt: 1, lens: { run: { ...run, tickets: [{ id: "w-001", state: "running", step: "BUILD", since: NOW - 6 * MIN }] } } }, "o");
  assert.deepEqual(beat?.lens?.run?.stepOrder, ["INIT", "BUILD", "SHIP"]);
  assert.equal(runView(beat!.lens!.run!, NOW, new Map(), { BUILD: 5 }).exception?.kind, "stalled");
});

test("heartbeats carry run tickets and the pull request; one malformed ticket drops only the table", () => {
  const beat = (run: unknown) => parseHeartbeat({ managedSessionId: "o", cwd: "/tmp", state: "running", stateSince: 1, updatedAt: 1, lens: { run } }, "o");
  assert.deepEqual(beat(RUN)?.lens?.run, RUN);
  const broken = beat({ ...RUN, tickets: [...RUN.tickets!, { id: "audit-006", state: "lost", since: 1 }] })?.lens?.run;
  assert.equal(broken?.tickets, undefined);
  assert.equal(broken?.nodes.length, RUN.nodes.length);
});

function session(id: string, values: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: `Title-${id}`, cwd: "/tmp/repo", group: "team", tmuxSession: id, status: "running", createdAt: NOW - 120 * MIN, updatedAt: NOW, lastActivityAt: NOW - 120 * MIN, ...values };
}
const orchestrator = (values: Partial<RuntimeSession> = {}) => session("orch", { title: "Hub Quality Audit", lens: { doing: "003 at review", progress: { completed: 2, total: 5, unit: "committed" }, run: RUN }, orchestration: { ticketIds: IDS }, ...values });
const runnerWorkflow = (ticketId: string, short: string): WorkflowRuntimeSnapshot => ({ steps: STEPS, activeIndex: STEPS.findIndex((step) => step.short === short), ticketId, updatedAt: NOW - MIN, lens: { doing: "Reviewing changes" } });
function render(sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) {
  return renderSessions(buildRenderModel({ sessions, selectedId: "orch", width: 140, height: 60, now: NOW, guidanceHidden: true, ...input }), darkTheme);
}
const text = (layout: ReturnType<typeof render>) => layout.lines.map(stripAnsi);

test("an orchestrator row carries its count badge, failed children, a gauge and the stalled ticket; its age is the last move", () => {
  const rows = [
    session("other"),
    orchestrator(),
    session("r3", { kind: "subagent", parentId: "orch", agentName: "ticket-runner", workflow: runnerWorkflow("audit-003", "RV") }),
    session("crit", { kind: "subagent", parentId: "orch", agentName: "plan-critic", status: "error" }),
  ];
  const lines = text(render(rows, { selectedId: "other" })).map((line) => line.slice(0, 50).trimEnd());
  const title = lines.find((line) => line.includes("Hub Quality Audit"))!;
  assert.match(title, /Hub Quality Audit ⊛2\/5 ×1/);
  assert.doesNotMatch(title, /↳/);
  assert.match(title, /9m$/);
  const run = lines[lines.indexOf(title) + 1]!;
  assert.match(run, /RUN\s+■■■▲□\s+▲ 003 RV 50m/);
  // The run line names the ticket, so the title does not repeat it.
  assert.doesNotMatch(title, /▲/);
  // Short windows keep the badge and name the ticket where another row names its step.
  const short = text(render(rows, { selectedId: "other", width: 80, height: 14 })).find((line) => line.includes("Hub Quality Audit"))!;
  assert.match(short, /⊛2\/5.*▲ 003 RV 50m/);
});

test("the selected orchestrator's card is a ticket table instead of repeated lists", () => {
  const rows = [orchestrator(), session("r3", { kind: "subagent", parentId: "orch", agentName: "ticket-runner", workflow: runnerWorkflow("audit-003", "RV") })];
  const card = text(render(rows)).map((line) => line.slice(50)).join("\n");
  assert.match(card, /RUN\s+■■■▲□\s+2\/5 committed\s+◇ #37 open/);
  assert.match(card, /STEPS\s+EX 1\s+RV 1\s+✓2\s+·1/);
  assert.match(card, /BLOCKED\s+004 Waits on a flaky test/);
  assert.match(card, /TICKETS\s+▲ 003\s+Truthful row states\s+RV\s+50m\s+Reviewing changes/);
  assert.match(card, /■ 001 002\s+2 committed/);
  assert.match(card, /□ 005\s+1 queued/);
  for (const gone of [/TIX/, /\bNOW\b/, /\bSUB\b/, /WHERE/]) assert.doesNotMatch(card, gone);
});

test("orchestrator rows and cards stay inside the pane at every width", () => {
  const rows = [session("other"), orchestrator({ title: "A long orchestrator title that has to be cut somewhere" }),
    session("r3", { kind: "subagent", parentId: "orch", agentName: "ticket-runner", workflow: runnerWorkflow("audit-003", "RV") })];
  for (let width = 30; width <= 200; width += 7) for (const height of [14, 40]) for (const grouping of ["project", "stage"] as const) {
    for (const selectedId of ["orch", "other"]) {
      const layout = render(rows, { width, height, grouping, selectedId, expandedProjectParentIds: new Set(["orch"]) });
      for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${grouping} ${width}x${height}: ${stripAnsi(line)}`);
      assert.ok(layout.lines.length <= height, `${grouping} ${width}x${height}`);
    }
  }
});

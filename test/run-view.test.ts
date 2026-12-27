import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession, WorkflowLensRun, WorkflowRuntimeSnapshot } from "../src/core/types.js";
import { gaugeOrder, runView } from "../src/core/run-view.js";
import { parseHeartbeat, parseWorkflowEntry } from "../src/core/heartbeat.js";
import { buildDashboardProjection, orchestratorRun, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { stripAnsi } from "../src/tui/theme.js";
import { managedSession } from "./helpers.js";
import { SessionsController } from "../src/app/controller.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { renderFleet } from "./tui-helpers.js";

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
    { id: "audit-001", state: "committed", since: NOW - 90 * MIN, commit: "6f6ad1d", title: "Check session ownership before launch" },
    { id: "audit-002", state: "committed", since: NOW - 80 * MIN },
    { id: "audit-003", state: "running", step: "RV", since: NOW - 50 * MIN, title: "Truthful row states" },
    { id: "audit-004", state: "running", step: "EX", since: NOW - 9 * MIN, title: "Extension faults", blocker: "Waits on a flaky test" },
    { id: "audit-005", state: "queued", since: NOW - 90 * MIN, title: "Update docs" },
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

test("run totals count each ticket once and blockers take precedence over slow work", () => {
  const view = runView({ ...RUN, tickets: [...RUN.tickets!,
    { id: "audit-006", state: "parked", since: NOW - MIN, blocker: "Pick a target" },
    { id: "audit-007", state: "running", step: "RV", since: NOW - MIN },
    { id: "audit-008", state: "gated", step: "EX", since: NOW - MIN },
  ] }, NOW, new Map([["audit-007", { status: "error" }]]), { RV: 45, EX: 5 });
  assert.deepEqual(view.summary, {
    active: 3, queued: 1, parked: 1, failed: 1, slow: 1,
    steps: [{ step: "EX", count: 2 }, { step: "RV", count: 1 }],
    issues: ["audit-004", "audit-006", "audit-007"], slowIds: ["audit-003"],
  });
  assert.equal(view.tickets[3]?.stalled, true);
});

test("the stalled ticket named is the one longest past its own limit", () => {
  const run: WorkflowLensRun = { label: "RUN", nodes: [{ label: "1", state: "active" }], tickets: [
    { id: "w-001", state: "running", step: "CM", since: NOW - 25 * MIN },
    { id: "w-002", state: "running", step: "RV", since: NOW - 64 * MIN },
  ] };
  // Commit is 10m past its 15m limit; Review is 19m past its 45m limit.
  const view = runView(run, NOW, new Map());
  assert.equal(view.exception && "ticket" in view.exception ? view.exception.ticket.short : "", "002");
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

const session = (id: string, values: Partial<RuntimeSession> = {}) => managedSession(id, { title: `Title-${id}`, cwd: "/tmp/repo", group: "team", tmuxSession: id,
  status: "running", createdAt: NOW - 120 * MIN, updatedAt: NOW, lastActivityAt: NOW - 120 * MIN, ...values });
const orchestrator = (values: Partial<RuntimeSession> = {}) => session("orch", { title: "Hub Quality Audit", lens: { doing: "003 at review", progress: { completed: 2, total: 5, unit: "committed" }, run: RUN }, orchestration: { ticketIds: IDS }, ...values });
const runnerWorkflow = (ticketId: string, short: string): WorkflowRuntimeSnapshot => ({ steps: STEPS, activeIndex: STEPS.findIndex((step) => step.short === short), ticketId, updatedAt: NOW - MIN, lens: { doing: "Reviewing changes" } });
test("the inspector follows the current direct runner, not a previous attempt or nested helper", () => {
  const parent = orchestrator();
  const workflow = runnerWorkflow("audit-003", "RV");
  const { allTree } = buildDashboardProjection({ sessions: [parent,
    session("current", { kind: "subagent", parentId: parent.id, workflow }),
    session("old", { kind: "subagent", parentId: parent.id, status: "error", workflow: { ...workflow, updatedAt: NOW - 2 * MIN } }),
    session("nested", { kind: "subagent", parentId: "current", workflow: { ...workflow, updatedAt: NOW } }),
  ] });
  const view = orchestratorRun(parent, allTree, NOW)!;
  assert.equal(view.tickets[2]?.runner?.sessionId, "current");
  assert.equal(view.summary.failed, 0);
});

const render = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => renderFleet(sessions, { selectedId: "orch", width: 140, height: 60, now: NOW, ...input });
const text = (layout: ReturnType<typeof render>) => layout.lines.map(stripAnsi);

test("an orchestrator row carries its count badge, failed children, what it does and its count; its age is the last move", () => {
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
  assert.equal(run.trim(), "ORCH     003 at review · 2 of 5 done");
  // The card and the board name the stalled ticket; the title does only where the row has no second line.
  assert.doesNotMatch(title, /▲/);
  // A compressed title keeps the problem ticket and time without moving its step to the right.
  const short = text(render(rows, { selectedId: "other", width: 80, height: 14 })).find((line) => line.includes("Hub Quality Audit"))!;
  assert.match(short, /⊛2\/5.*▲ 003 50m/);
});

test("the selected orchestrator's card is a ticket table instead of repeated lists", () => {
  const rows = [orchestrator(), session("r3", { kind: "subagent", parentId: "orch", agentName: "ticket-runner", workflow: runnerWorkflow("audit-003", "RV") })];
  const card = text(render(rows, { width: 148 })).map((line) => line.slice(50)).join("\n");
  assert.match(card, /RUN\s+2\/5 committed\s+◇ #37 open/);
  assert.doesNotMatch(card, /STEPS/);
  assert.match(card, /BLOCKED\s+004 Waits on a flaky test/);
  assert.match(card, /TICKETS\s+✓ 001\s+Check session ownership before launch\s+Done/);
  assert.match(card, /✓ 002\s+Done/);
  assert.match(card, /▲ 003\s+Truthful row states\s+RV\s+50m\s+Reviewing changes/);
  assert.match(card, /! 004\s+Extension faults\s+EX\s+9m/);
  assert.match(card, /□ 005\s+Update docs\s+Queued/);
  assert.deepEqual([...card.matchAll(/[✓▲!□] (00\d)/g)].map((match) => match[1]), ["001", "002", "003", "004", "005"]);
  for (const gone of [/TIX/, /\bNOW\b/, /\bSUB\b/, /WHERE/]) assert.doesNotMatch(card, gone);
});

test("a list row counts its run in words, the board gauges it, and long ids leave step and time readable", () => {
  const tickets = (count: number, id = (index: number) => `w-${String(index + 1).padStart(3, "0")}`) => Array.from({ length: count }, (_, index) =>
    ({ id: id(index), state: index ? "queued" as const : "running" as const, ...(index ? {} : { step: "EX" }), since: NOW - MIN }));
  type Ticket = NonNullable<WorkflowLensRun["tickets"]>[number];
  const run = (list: Ticket[]): WorkflowLensRun => ({ label: "RUN", nodes: list.map(() => ({ label: "x", state: "pending" as const })), tickets: list });
  const rowOf = (list: Ticket[], values: Partial<BuildRenderModelInput> = {}) => {
    const lines = text(render([session("other"), orchestrator({ lens: { run: run(list) }, orchestration: { ticketIds: list.map((each) => each.id) } })], { selectedId: "other", ...values }));
    return lines[lines.findIndex((line) => line.includes("Hub Quality Audit")) + 1]!;
  };
  assert.match(rowOf(tickets(2)), /ORCH\s+0 of 2 done/);
  // A share gauge never exceeds its room: 24 tickets of five kinds in a narrow row.
  const mixedKinds = Array.from({ length: 24 }, (_, index) => ({ id: `m-${String(index + 1).padStart(3, "0")}`,
    state: index < 20 ? "committed" as const : index === 20 ? "running" as const : index === 21 ? "parked" as const : index === 22 ? "running" as const : "queued" as const,
    ...(index === 20 ? { step: "EX" } : index === 22 ? { step: "RV" } : {}), since: index === 22 ? NOW - 90 * MIN : NOW - MIN }));
  const mixedRun = orchestrator({ lens: { run: { ...run(mixedKinds), pr: { label: "#9", state: "open" } } }, orchestration: { ticketIds: mixedKinds.map((each) => each.id) } });
  const page = (cardScrollOffset: number) => text(render([mixedRun], { width: 120, height: 16, cardScrollOffset })).map((line) => line.slice(50)).join("\n");
  assert.match(page(0), /✓ 001\s+Done/);
  assert.doesNotMatch(page(0), /024/);
  assert.match(page(20), /● 021\s+EX/);
  assert.match(page(20), /! 022\s+Parked/);
  assert.match(page(20), /□ 024\s+Queued/);
  for (let width = 30; width <= 70; width += 1) {
    const runLine = text(render([mixedRun], { width, height: 40 })).find((line) => /RUN\s/.test(line) && line.includes("committed"));
    // The pull request drops whole before the count would be cut.
    if (runLine) assert.match(runLine, /20\/24 committed(\s+◇ #9 open)?\s*$/, `${width}: ${runLine}`);
  }
  assert.match(rowOf(tickets(20), { grouping: "stage" }), new RegExp(`■${"□".repeat(19)}`));
  // A long mixed-prefix id gives way from its start; the short id beside it keeps its step and time.
  const mixed = [
    { id: `api-${"x".repeat(40)}-001`, state: "running" as const, step: "EX", since: NOW - 3 * MIN },
    { id: "web-002", state: "running" as const, step: "RV", since: NOW - 4 * MIN },
  ];
  const card = text(render([orchestrator({ lens: { run: run(mixed) }, orchestration: { ticketIds: mixed.map((each) => each.id) } })], { width: 100 })).join("\n");
  assert.match(card, /web-002\s+RV\s+4m/);
  assert.match(card, /…x+-001\s+EX\s+3m/);
  // Long step labels keep apart, and a blocker keeps its text beside a long id.
  const labelled = [
    { id: "w-001", state: "running" as const, step: "RVCHECKS", since: NOW - 3 * MIN },
    { id: "w-002", state: "running" as const, step: "RVFIXES", since: NOW - 4 * MIN, blocker: "Waits on a flaky test" },
    { id: `api-${"y".repeat(40)}-003`, state: "running" as const, step: "EX", since: NOW - MIN, blocker: "Needs the staging key" },
  ];
  const wide = text(render([orchestrator({ lens: { run: run(labelled) }, orchestration: { ticketIds: labelled.map((each) => each.id) } })], { width: 100 })).join("\n");
  assert.match(wide, /RVCHECKS/);
  assert.match(wide, /RVFIXES/);
  assert.match(wide, /…y+-003 Needs the staging key/);
});

test("the board card shows the run recap, not a ticket stepper", () => {
  const rows = [orchestrator()];
  const commands = buildDashboardCommands({ sessions: rows, selectedId: "orch", capabilities: { openSession: true } });
  const lines = text(render(rows, { grouping: "stage", width: 140, workspaceCommands: selectWorkspaceCommands(rows[0]!, commands, 3) }));
  assert.match(lines.join("\n"), /RUN\s+■■■▲□\s+2\/5/);
  assert.doesNotMatch(lines.join("\n"), /◉ 003 RV/);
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

test("the ticket map stays on a busy card with configured shortcuts", () => {
  const parent = orchestrator({ piSessionId: "pi", interaction: { version: 1, instanceId: "bridge" } });
  const commands = buildDashboardCommands({ sessions: [parent], selectedId: parent.id,
    configuredShortcuts: [{ key: "K", send: "/summary" }, { key: "J", send: "/review" }],
    capabilities: { runConfiguredShortcut: true, openSession: true }, interactionState: { questionProtocol: false, pending: [] } });
  assert.deepEqual(selectWorkspaceCommands(parent, commands, 3).actions.map(command => command.action), ["open", "ticket-map", "shortcut"]);
});

test("View ticket map is bound to the run and returns from a read-only runner to the same ticket", async () => {
  const parent = orchestrator({ piSessionId: "source" });
  const runner = session("child", { kind: "subagent", parentId: "orch", workflow: runnerWorkflow("audit-003", "RV") });
  const sessions = [parent, runner];
  const commands = buildDashboardCommands({ sessions, selectedId: parent.id });
  assert.ok(selectWorkspaceCommands(parent, commands, 3).actions.some(command => command.label === "View ticket map"));
  assert.ok(!buildDashboardCommands({ sessions, selectedId: runner.id }).some(command => command.enabled && command.action === "ticket-map"));
  const controller = new SessionsController({ version: 1, sessions });
  controller.selectSession(parent.id);
  const reads: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    now: () => NOW, terminalRows: () => 24,
    helper: { identify: async id => { reads.push(id); return { piSessionId: "pi-child", instanceId: "bridge" }; }, answer: async () => undefined, keepTask: () => {} },
    loadConversation: async target => {
      reads.push(target.managedId);
      return { branchId: "b", revision: "1", items: [{ id: "m", role: "assistant", text: "Runner notes" }] };
    },
  });
  const show = (width = 96) => view.render(width).map(stripAnsi).join("\n");
  const type = (...keys: string[]) => keys.forEach(key => view.handleInput(key));
  const card = show(130).split("\n").map(line => line.replaceAll("\u00a0", " "));
  const y = card.findIndex(line => line.includes("View ticket map"));
  assert.ok(y >= 0);
  type(`\x1b[<0;${card[y]!.indexOf("View ticket map") + 1};${y + 1}M`);
  assert.match(show(), /Ticket map.*Hub Quality Audit/);
  type("\x1b");
  type(":", ..."view ticket map", "\r");
  assert.match(show(), /PL +EX +RV +RF +CM/);
  assert.equal(show().split("◉").length - 1, 2);
  assert.match(show(), /audit-004.*\n.*Waits on a flaky test/);
  assert.doesNotMatch(show(), /Check session ownership|Update docs/);
  type("k");
  assert.match(show(30), /003 +RV/);
  assert.match(show(), /Reviewing changes/);
  type("c");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(reads, ["child", "child"]);
  assert.match(show(), /Runner notes/);
  type("p", "\x1b");
  assert.match(show(), /audit-003/);
  type("n", "j", "\r", "j");
  assert.match(show(), /audit-005/);
  type("j", "\r", "j");
  assert.match(show(), /6f6ad1d/);
  const reorder = (source: RuntimeSession) => Object.assign(controller, { registry: { version: 1, sessions: [source, runner] }, rowsCache: undefined });
  reorder({ ...parent, lens: { run: { ...RUN, tickets: [...RUN.tickets!].reverse() } } });
  assert.match(show(), /audit-001/);
  for (const width of [30, 44, 60, 100]) assert.ok(show(width).split("\n").every(line => visibleWidth(line) <= width));
  reorder({ ...parent, lens: { run: { ...RUN, tickets: RUN.tickets!.map(ticket => ticket.id === "audit-003" ? { ...ticket, step: "OTHER" } : ticket) } } });
  assert.match(show(), /003 +OTHER/);
  assert.match(show(), /ID +Step/);
  assert.doesNotMatch(show(), /◉/);
  reorder({ ...parent, lens: { run: { ...RUN, stepOrder: ["EX", "RV", "EX"] } } });
  assert.match(show(), /ID +Step/);
  assert.doesNotMatch(show(), /◉/);
  reorder({ ...parent, piSessionId: "replacement" });
  assert.doesNotMatch(show(), /audit-001/);
  type("\x1b");
  assert.equal(controller.selected()?.id, parent.id);
});

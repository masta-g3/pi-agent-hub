import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { parseEntryOrchestration, parseWorkflowEntry } from "../src/core/heartbeat.js";
import { helperSplit, runCount } from "../src/core/row-lead.js";
import type { RuntimeSession } from "../src/core/types.js";
import { runnerTicket, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { stripAnsi } from "../src/tui/theme.js";
import { buildInboxSnapshot, inboxDetail } from "../src/web/inbox.js";
import { ORCHESTRATION_PLANNING_ENTRY, ORCHESTRATION_PLANNING_RUN_ENTRY, ORCHESTRATION_PLANNING_TICKET_ENTRY } from "./fixtures/orchestration.js";
import { managedSession } from "./helpers.js";
import { renderFleet } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
/** A session as Hub reads one Rules entry: a positioned workflow, or a lens alone. */
const fromEntry = (entry: unknown, over: Partial<RuntimeSession> = {}): RuntimeSession => {
  const parsed = parseWorkflowEntry(entry)!;
  return managedSession("o", { title: "Shop", group: "web", status: "running", lastActivityAt: NOW, ...("steps" in parsed ? { workflow: parsed } : { lens: parsed.lens }), orchestration: parseEntryOrchestration(entry), ...over });
};
const run = (over: Partial<RuntimeSession> = {}) => fromEntry(ORCHESTRATION_PLANNING_RUN_ENTRY, over);
const kid = (id: string, over: Partial<RuntimeSession> = {}) => managedSession(id, { kind: "subagent", parentId: "o", status: "running", agentName: id, ...over });
const three = [kid("a"), kid("b"), kid("c")];
const other = managedSession("z", { title: "Other", status: "running", lastActivityAt: NOW - 1 });
const render = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => renderFleet([...sessions, other], { selectedId: "z", now: NOW, height: 40, width: 160, ...input });
const status = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => {
  const layout = render(sessions, input);
  const at = layout.rowTargets.findIndex((target) => target?.kind === "session-continuation" && target.id === "o");
  const line = stripAnsi(layout.lines[at] ?? "");
  return (layout.listWidth && layout.listWidth < visibleWidth(line) ? [...line].slice(0, layout.listWidth).join("") : line).trim();
};
const web = (sessions: RuntimeSession[]) => buildInboxSnapshot([...sessions, other], NOW).tiers.flatMap((tier) => tier.sessions).find((row) => row.id === "o")!;
const call = { current: { tool: "read", detail: "src/a-rather-long-directory/and-a-long-file-name.ts", at: NOW } };

test("an orchestrator's row says what it does and its count, on both lists", () => {
  const lens = run().lens!;
  const silent = { ...lens, doing: undefined };
  for (const [over, kids, text, kind] of [
    [{}, [], "ORCH     Planning · 2 of 7 done", "doing"],
    [{ lens: { ...lens, doing: "Checking shop-003" } }, three, "ORCH     Checking shop-003 · 2 of 7 done", "doing"],
    // Between calls both name the run's goal, whatever ran last and whoever works.
    [{ lens: silent }, [], "ORCH     Ship the shop · 2 of 7 done", "task"],
    [{ lens: silent, activity: { recent: [{ tool: "read", detail: "a.ts", at: NOW }] } }, [three[0]!], "ORCH     Ship the shop · 2 of 7 done", "task"],
    [{ status: "idle" }, three, "ORCH     Waiting for 3 subagents · 2 of 7 done", "waiting"],
    [{ status: "waiting" }, [three[0]!], "ORCH     Waiting for a · 2 of 7 done", "waiting"],
  ] as const) {
    assert.equal(status([run(over as Partial<RuntimeSession>), ...kids]), text);
    const row = web([run(over as Partial<RuntimeSession>), ...kids]);
    assert.deepEqual([row.line?.kind, row.stepper, row.runCount], [kind, undefined, "2 of 7 done"], text);
  }
  assert.match(status([run({ lens: silent, activity: call })]), /^ORCH +read +src\/a-ra.*… · 2 of 7 done$/u);
  assert.equal(web([run({ status: "idle" }), ...three]).line!.text, "for 3 subagents");
});

test("the count keeps its cells while the text before it is cut, at every width and without color", () => {
  const long = { ...run().lens!, doing: "Checking the shop-003 review against every acceptance criterion of the plan" };
  const before = process.env.NO_COLOR;
  try {
    for (const plain of [false, true]) {
      if (plain) process.env.NO_COLOR = "1"; else delete process.env.NO_COLOR;
      for (const sessions of [[run({ lens: long })], [run({ status: "idle" }), ...three]]) for (let width = 30; width <= 200; width += 1) {
        const layout = render(sessions, { width });
        for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${stripAnsi(line)}`);
        const line = status(sessions, { width });
        assert.match(line, /^ORCH .*2 of 7 done$/u, `${width}: ${line}`);
        assert.doesNotMatch(line, /[✓◉■□▰▱]/u);
      }
    }
  } finally { if (before === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = before; }
});

test("a request, a fault and silence stand alone on an orchestrator's row", () => {
  const stale = { observedAt: NOW, reason: "heartbeat-stale" as const, tmux: { state: "present" as const }, heartbeat: { freshness: "stale" as const, state: "running" as const, stateSince: 1, updatedAt: NOW - 300_000 }, acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const } };
  for (const [over, words] of [
    [{ status: "error", error: "pi exited 1" }, /^ERROR +pi exited 1$/u],
    [{ statusEvidence: stale }, /^STALE +not reporting 5m$/u],
    [{ status: "waiting", context: { version: 1, updatedAt: 1, attention: { kind: "question", text: "Which one?", requestId: "r" } } }, /^web · Shop$/u],
  ] as [Partial<RuntimeSession>, RegExp][]) {
    assert.match(status([run(over), ...three]), words);
    assert.equal(web([run(over), ...three]).runCount, undefined, String(words));
  }
});

test("a run with any ticket ids names its runners in the run's own spelling", () => {
  const ids = ["#42", "ENG-1234"];
  const lens = { run: { label: "RUN", nodes: ids.map((label) => ({ label, state: "active" as const })), tickets: ids.map((id) => ({ id, state: "running" as const, step: "A", since: 1 })), stepOrder: ["A", "B"] } };
  const runner = kid("a", { workflow: { steps: [{ id: "build", short: "B" }], activeIndex: 0, updatedAt: 2, ticketId: "eng-1234" } });
  const sessions = [run({ lens, orchestration: { ticketIds: ids } }), runner];
  assert.equal(runnerTicket(runner, sessions[0]), "ENG-1234");
  const tickets = inboxDetail(sessions, "o", NOW)!.card.run!.tickets;
  assert.deepEqual(tickets.map((ticket) => [ticket.id, ticket.short, ticket.step]), [["#42", "#42", "A"], ["ENG-1234", "ENG-1234", "B"]]);
});

test("a planning orchestrator shows its tickets, sits under Other active and has no step of its own", () => {
  const layout = render([run()], { selectedId: "o" }).lines.map(stripAnsi).join("\n");
  assert.match(layout, /RUN +2\/7 committed/u);
  assert.match(layout, /DOING +Planning/u);
  const detail = inboxDetail([run()], "o", NOW)!;
  assert.equal(detail.card.run!.tickets.length, 7);
  // The page offers a step's reply chips only from these.
  assert.deepEqual([detail.session.steps, detail.session.step, detail.session.stepAt], [undefined, undefined, undefined]);
  const planner = managedSession("p", { status: "running", lastActivityAt: NOW, workflow: { ...parseWorkflowEntry(ORCHESTRATION_PLANNING_ENTRY) as NonNullable<RuntimeSession["workflow"]> } });
  const lanes = buildInboxSnapshot([run(), planner], NOW).board!.lanes;
  assert.deepEqual([lanes.find((lane) => lane.other)!.sessions, lanes.find((lane) => lane.key === "plan-md")!.sessions], [["o"], ["p"]]);
});

test("one ticket has a list and no count", () => {
  const single = fromEntry(ORCHESTRATION_PLANNING_TICKET_ENTRY);
  assert.equal(status([single]), "ORCH     Planning");
  assert.equal(runCount(single), undefined);
  assert.match(render([single], { selectedId: "o" }).lines.map(stripAnsi).join("\n"), /TIX +· shop-001 queued/u);
  assert.deepEqual(inboxDetail([single], "o", NOW)!.card.list!.items, [{ state: "pending", text: "shop-001 queued" }]);
});

test("the board keeps a run's recap on both surfaces while the run plans, works or waits", () => {
  for (const sessions of [[run()], [run({ status: "idle" }), ...three]]) {
    assert.match(render(sessions, { grouping: "stage" }).lines.map(stripAnsi).join("\n"), /RUN {2}■■■□□□□ {2}2\/7/u);
    assert.equal(web(sessions).boardStepper!.kind, "run");
  }
  assert.equal(web([run({ activity: { compaction: { phase: "running", at: NOW } } })]).boardStepper, undefined);
  // Without a run, a waiting card says the list's words.
  const flow = managedSession("o", { status: "idle", lastActivityAt: NOW, workflow: parseWorkflowEntry(ORCHESTRATION_PLANNING_ENTRY) as NonNullable<RuntimeSession["workflow"]> });
  assert.match(render([flow, ...three], { grouping: "stage" }).lines.map(stripAnsi).join("\n"), /Waiting for 3 subagents/u);
  assert.deepEqual([web([flow, ...three]).line!.text, web([flow, ...three]).boardStepper], ["for 3 subagents", undefined]);
});

test("the card, the pin strip and the web card tell direct from nested subagents, over the whole tree", () => {
  const many = Array.from({ length: 30 }, (_, index) => kid(`d${index}`));
  const nested = [kid("n1", { parentId: "d29" }), kid("n2", { parentId: "n1" }), kid("idle", { parentId: "d1", status: "idle" })];
  const words = "30 direct, 2 nested running";
  for (const parent of [run(), run({ lens: undefined, orchestration: undefined })]) {
    const sessions = [parent, ...many, ...nested];
    for (const expandedProjectParentIds of [new Set<string>(), new Set(["o"])]) {
      const card = render(sessions, { selectedId: "o", height: 60, expandedProjectParentIds }).lines.map(stripAnsi).join("\n");
      assert.match(card, new RegExp(words, "u"));
    }
    const detail = inboxDetail(sessions, "o", NOW)!;
    assert.deepEqual([detail.card.helperSplit, detail.session.runningSubagents], [words, 32]);
  }
  const pinned = render([run(), ...many, ...nested], { selectedId: "o", width: 50, height: 70, pinSlots: ["z"], workspaceCommands: selectWorkspaceCommands(run(), buildDashboardCommands({ sessions: [run()], selectedId: "o", capabilities: { openSession: true } }), 3) }).lines.map(stripAnsi).join("\n");
  assert.match(pinned, new RegExp(`Subagents: ${words}`, "u"));
  assert.equal(helperSplit("o", three), undefined, "only direct");
  assert.equal(helperSplit("o", [kid("n", { parentId: "a" })]), undefined, "only nested");
});

test("a run without a goal borrows no ticket copy, and an unusual lens never breaks the row", () => {
  const lens = { ...run().lens!, doing: undefined };
  const ids = run().orchestration!.ticketIds;
  const borrowed = { version: 1 as const, updatedAt: 1, ticket: { id: "old-001", subtitle: "Another ticket" } };
  assert.equal(status([run({ lens, orchestration: { ticketIds: ids }, context: borrowed })]), "ORCH     2 of 7 done");
  // No lens at all, and one from before Rules sent the run: that one says its tally, and keeps the board's meter.
  const bare = run({ lens: undefined });
  assert.equal(status([bare]), "ORCH     Ship the shop");
  assert.deepEqual([web([bare]).line, web([bare]).runCount, web([bare]).boardStepper], [{ kind: "task", text: "Ship the shop" }, undefined, undefined]);
  assert.equal(status([{ ...bare, status: "idle" }, ...three]), "ORCH     Waiting for 3 subagents");
  const counted = run({ lens: { progress: lens.progress!, summary: lens.summary! } });
  assert.equal(status([counted]), "ORCH     Ship the shop · 2 of 7 done");
  assert.equal(web([counted]).runCount, "2 of 7 done");
  assert.match(render([counted], { grouping: "stage" }).lines.map(stripAnsi).join("\n"), /▰▰▱▱▱▱▱▱ 2\/7/u);
});

test("failed and cut-off turns, archived, Backlog and stopped orchestrators keep their own words", () => {
  const ended = (kind: "failed" | "interrupted") => run({ status: "waiting", turnEnd: kind === "failed" ? { kind, reason: "Out of credit" } : { kind } } as Partial<RuntimeSession>);
  for (const kind of ["failed", "interrupted"] as const) {
    const row = web([ended(kind), ...three]);
    assert.deepEqual([row.line?.kind, row.runCount], [kind, undefined]);
    assert.match(status([ended(kind), ...three]), kind === "failed" ? /^Turn failed/u : /^Interrupted/u);
  }
  for (const bucket of ["archived", "backlog"] as const) for (const state of ["idle", "stopped", "running"] as const) {
    const parked = run({ bucket, bucketChangedAt: NOW, status: state });
    const layout = render([parked], { archiveExpanded: true, selectedId: "o" });
    assert.equal(layout.rowTargets.filter((target) => target?.kind === "session-continuation" && target.id === "o").length, 0, `${bucket} ${state}: one line`);
  }
});

test("one ticket stays on the card once committed, and its board card keeps the last call", () => {
  const single = fromEntry(ORCHESTRATION_PLANNING_TICKET_ENTRY);
  const list = { ...single.lens!.list!, items: [{ state: "done" as const, text: "shop-001 committed" }] };
  const done = { ...single, lens: { ...single.lens!, list } };
  for (const width of [80, 160]) assert.match(render([done], { selectedId: "o", width }).lines.map(stripAnsi).join("\n"), /TIX +✓ shop-001 committed/u, String(width));
  const between = web([{ ...single, lens: { ...single.lens!, doing: undefined }, activity: { recent: [{ tool: "read", detail: "plan.md", at: NOW }] } }]);
  assert.deepEqual([between.line, between.boardLine], [{ kind: "task", text: "Ship the shop" }, { kind: "last", text: "read plan.md" }]);
  assert.equal(web([single]).boardLine, undefined);
});

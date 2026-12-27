import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionsController } from "../src/app/controller.js";
import type { RuntimeSession } from "../src/core/types.js";
import { buildDashboardCommands, dashboardHelpSections, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import type { SessionListTarget } from "../src/tui/layout.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";
import { buildRenderModel } from "../src/tui/render-model.js";
import { updateRegistry } from "../src/core/registry.js";
import { buildInboxSnapshot } from "../src/web/inbox.js";
import { managedSession, withEnv } from "./helpers.js";
import { renderFleet } from "./tui-helpers.js";

const NOW = 1_000_000;
const steps = [{ id: "plan", short: "PLAN" }, { id: "exec", short: "EXEC" }];
const parent = managedSession("p", { title: "Checkout flow", status: "running", lastActivityAt: NOW, workflow: { steps, activeIndex: 1, updatedAt: NOW } as RuntimeSession["workflow"] });
const next = managedSession("q", { title: "Other work", status: "running", lastActivityAt: NOW - 10, workflow: { steps, activeIndex: 1, updatedAt: NOW } as RuntimeSession["workflow"] });
const live = managedSession("live", { kind: "subagent", parentId: "p", status: "running", agentName: "critic-1" });
const end = (id: string, at: number, how: "finished" | "failed" | "stopped" = "finished", parentId = "p"): RuntimeSession =>
  managedSession(id, { kind: "subagent", parentId, status: "stopped", agentName: id, updatedAt: at, ended: { how, at } });
const [DOWN, UP, RIGHT, LEFT] = ["\x1b[B", "\x1b[A", "\x1b[C", "\x1b[D"];

/** A view over a real controller that already holds ended subagents. */
function dashboard(ended: RuntimeSession[], actions = {}, width = 120, height = 40) {
  const controller = new SessionsController({ version: 1, sessions: [parent, next, live] });
  (controller as unknown as { ended: RuntimeSession[] }).ended = ended;
  let now = NOW;
  const view = new SessionsView(controller, () => {}, { terminalRows: () => height, now: () => now, ...actions });
  const lines = () => view.render(width).map(stripAnsi);
  lines();
  return {
    controller, view, lines, screen: () => lines().join("\n"),
    list: () => lines().map((line) => line.slice(0, 50)).join("\n"),
    keys: (...keys: string[]) => { for (const key of keys) { view.handleInput(key); lines(); } },
    pass: (ms: number) => { now += ms; },
    ids: () => controller.snapshot().sessions.map((row) => row.id),
    foldRow: () => lines().findIndex((line) => /[▸▾] \d+ (?:finished|ended)/u.test(line)),
    marked: () => lines().find((line) => /^▌.*(?:finished|ended)/u.test(line) || / ▌.*(?:finished|ended)/u.test(line)),
  };
}
async function withTempSessionsDir(run: () => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-remove-"));
  try { await withEnv({ PI_AGENT_HUB_DIR: root }, run); } finally { await rm(root, { recursive: true, force: true }); }
}
const click = (x: number, row: number) => `\x1b[<0;${x};${row + 1}M`;

test("d takes one ended subagent off the list at once, and z brings back exactly that one", () => {
  const h = dashboard([end("scout", NOW - 1), end("mapper", NOW - 2), end("planner", NOW - 3, "failed")]);
  h.controller.selectSession("p");
  h.keys(RIGHT, RIGHT);
  h.controller.selectSession("scout");
  assert.match(h.screen(), /d Remove/);
  assert.doesNotMatch(h.screen(), /d Delete/);
  h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live", "mapper", "planner"], "no question");
  assert.match(h.screen(), /z Undo · Removed scout/);
  assert.equal(h.controller.snapshot().selectedId, "mapper", "the next one");
  h.keys("d");
  assert.equal(h.controller.snapshot().selectedId, "planner");
  h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live"], "a failed one goes the same way");
  assert.equal(h.view.selectedSessionTarget, "live", "then the one before, in the same tree");
  h.keys("z");
  assert.deepEqual(h.ids(), ["p", "q", "live", "planner"], "only what the last d took");
  assert.equal(h.view.selectedSessionTarget, "planner");
  h.keys("z");
  assert.match(h.screen(), /nothing to undo/);
  h.view.disposeInteraction();
});

for (const grouping of ["status", "repo", "board"] as const) test(`the line of finished subagents is selected with keys and mouse, and d removes all it stands for: ${grouping}`, () => {
  const h = dashboard([end("scout", NOW - 1), end("mapper", NOW - 2), end("planner", NOW - 3, "failed")]);
  if (grouping === "board") h.keys("S");
  if (grouping === "repo") h.keys("v");
  h.controller.selectSession("p"); h.lines();
  h.keys(RIGHT);
  // p, live, planner, then the line, then the next parent.
  h.keys(DOWN, DOWN);
  assert.equal(h.view.selectedSessionTarget, "planner");
  h.keys(DOWN);
  assert.equal(h.view.selectedSessionTarget, undefined);
  assert.match(h.marked() ?? "", /▌.*▸ 2 finished +d Remove/);
  assert.doesNotMatch(h.screen(), /Open in Pi/, "no card");
  h.keys("\r");
  assert.match(h.marked() ?? "", /▾ 2 finished/);
  h.keys("\r");
  assert.match(h.marked() ?? "", /▸ 2 finished/);
  for (const key of ["A", "p", "c", "c", "r", "a", "x", "V", "C", "\t"]) { h.keys(key); assert.equal(h.view.selectedSessionTarget, undefined, key); assert.match(h.marked() ?? "", /2 finished/, key); }
  h.keys("\x1b", "\x1b");
  if (grouping === "status") { h.keys(DOWN); assert.equal(h.view.selectedSessionTarget, "q"); h.keys(UP); assert.equal(h.view.selectedSessionTarget, undefined); }
  h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live", "planner"], "the failed one stays");
  assert.equal(h.view.selectedSessionTarget, "planner");
  h.keys("z");
  assert.equal(h.ids().length, 6);
  assert.match(h.marked() ?? "", /2 finished/, "the line is back, selected");
  const [row, x] = (() => { const lines = h.lines(); const at = h.foldRow(); return [at, lines[at]!.search(/[▸▾]/u) + 3]; })();
  h.keys(UP, click(x, row));
  assert.match(h.marked() ?? "", /▾ 2 finished/, "a click selects and opens it");
  assert.equal(h.view.selectedSessionTarget, undefined);
  h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live", "planner"]);
  h.view.disposeInteraction();
});

test("the arrows fold the tree from the line too, and its parent is selected when it goes", () => {
  const h = dashboard([end("scout", NOW - 1)]);
  h.controller.selectSession("p"); h.keys(RIGHT, DOWN, DOWN, RIGHT);
  assert.match(h.marked() ?? "", /▾ 1 finished/);
  h.keys(LEFT, LEFT);
  assert.doesNotMatch(h.list(), /finished/);
  assert.equal(h.view.selectedSessionTarget, "p");
  h.view.disposeInteraction();
});

test("undo says what it could not bring back, and only an undoable action takes its place", async () => {
  const h = dashboard([end("scout", NOW - 1), end("mapper", NOW - 2)]);
  h.controller.selectSession("p"); h.keys(RIGHT, DOWN, DOWN, "d");
  assert.deepEqual(h.ids(), ["p", "q", "live"]);
  // One was resumed meanwhile.
  const registry = (h.controller as unknown as { registry: { version: 1; sessions: RuntimeSession[] } });
  registry.registry = { version: 1, sessions: [...registry.registry.sessions, { ...end("scout", NOW), status: "running", ended: undefined }] };
  h.keys("i", "z");
  assert.ok(h.ids().includes("mapper"));
  assert.match(h.screen(), /Restored 1 of 2/);
  h.view.disposeInteraction();

  const gone = dashboard([end("scout", NOW - 1)]);
  gone.controller.selectSession("p"); gone.keys(RIGHT, RIGHT);
  gone.controller.selectSession("scout"); gone.keys("d");
  gone.controller.removeSession("p"); gone.lines();
  gone.keys("z");
  assert.match(gone.screen(), /Not restored · its parent is gone/);
  assert.deepEqual(gone.ids(), ["q"]);
  gone.view.disposeInteraction();
});

test("a removal is bound to the exact endings shown", () => {
  const command = (sessions: RuntimeSession[]) => buildDashboardCommands({ sessions, selectedId: "scout", capabilities: { deleteSession: true } }).find((item) => item.action === "delete")!;
  const first = command([parent, end("scout", NOW - 1)]);
  assert.deepEqual([first.label, first.enabled], ["Remove", true]);
  assert.notEqual(first.id, command([parent, end("scout", NOW)]).id);
  const running = command([parent, { ...end("scout", NOW), ended: undefined, status: "running" }]);
  assert.match(running.label, /^Delete/);
  assert.equal(command([parent, { ...end("scout", NOW), ended: undefined, status: "running" }]).id, "action:scout:delete");
  const failed = end("scout", NOW, "failed");
  assert.deepEqual(selectWorkspaceCommands(failed, buildDashboardCommands({ sessions: [parent, failed], selectedId: "scout" }), 3).actions.map((item) => item.label), ["Read answer", "Remove", "Details"]);
  assert.ok(dashboardHelpSections()[0]!.commands.some((item) => item.displayKey === "d" && /finished/.test(item.label)));
});

test("a short window keeps the selected line in view on the fleet and the board", () => {
  const kids = Array.from({ length: 14 }, (_, index) => managedSession(`k${index}`, { kind: "subagent", parentId: "p", status: "running", agentName: `k${index}` }));
  const all = new Set(["p"]);
  const others = Array.from({ length: 6 }, (_, index) => managedSession(`o${index}`, { title: `o${index}`, status: "running", workflow: parent.workflow }));
  for (const grouping of ["project", "stage"] as const) for (const width of [60, 90, 120, 200]) for (const height of [10, 14, 20, 30]) {
    const layout = renderFleet([parent, ...kids, end("scout", NOW - 1), ...others], { selectedId: "p", selectedEndedFold: "p", now: NOW, width, height, grouping, expandedProjectParentIds: all, expandedBoardParentIds: all });
    const own = (target: SessionListTarget | undefined) => target?.kind === "ended-fold";
    const rows = [...layout.rowTargets.flatMap((target, row) => own(target) ? [row] : []), ...layout.cells.flatMap((cell) => own(cell.target) ? [cell.row] : [])];
    assert.equal(rows.length, 1, `${grouping} ${width}x${height}`);
    assert.match(stripAnsi(layout.lines[rows[0]!]!), /▌.*1 finished/, `${grouping} ${width}x${height}`);
  }
});

test("z after a removal belongs to the last undoable action, works under an archived parent, and once", async () => {
  await withTempSessionsDir(async () => {
    const h = dashboard([end("scout", NOW - 1), end("mapper", NOW - 2)]);
    await updateRegistry(() => ({ version: 1, sessions: [parent, next, live] }));
    const settle = async () => { for (let turn = 0; turn < 20 && !/Undo ·|Undone ·/u.test(h.screen()); turn += 1) await new Promise((done) => setTimeout(done, 10)); };
    h.controller.selectSession("p"); h.keys(RIGHT, DOWN, DOWN, "d");
    assert.ok(!h.ids().includes("scout"));
    h.pass(5_000);
    h.controller.selectSession("q"); h.keys("B"); await settle();
    assert.match(h.screen(), /z Undo · Backlog/);
    h.pass(5_000);
    h.keys("z"); await settle();
    assert.match(h.screen(), /Undone · Backlog/);
    assert.ok(!h.ids().includes("scout"), "the Backlog took the removal's place");
    h.keys("z");
    assert.match(h.screen(), /nothing to undo/, "and the removal does not come back behind it");
    h.controller.restoreEnded([{ id: "scout", at: NOW - 1 }, { id: "mapper", at: NOW - 2 }]);

    // Archived elsewhere meanwhile: they come back under the archived parent.
    h.pass(5_000);
    h.controller.selectSession("p"); h.lines(); h.keys(DOWN, DOWN, "d");
    assert.ok(!h.ids().includes("scout"));
    await h.controller.moveSessionToBucket("p", "archived");
    h.keys("z");
    assert.ok(h.ids().includes("scout") && h.ids().includes("mapper"));
    assert.match(h.screen(), /Undone · Removed 2 subagents/);
    h.keys("z");
    assert.match(h.screen(), /nothing to undo/);
    h.view.disposeInteraction();
  });
});

test("the line's d also takes a nested subagent whose own parent was removed", () => {
  const h = dashboard([end("scout", NOW - 1), end("deep", NOW - 2, "finished", "scout")]);
  h.controller.selectSession("p"); h.keys(RIGHT, RIGHT);
  h.controller.selectSession("scout"); h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live", "deep"]);
  assert.match(h.list(), /▾ 1 finished/);
  assert.match(h.list(), /└─ ✓ deep/, "one level under the session that lists it");
  h.keys(DOWN);
  while (h.view.selectedSessionTarget) h.keys(DOWN);
  h.keys("d");
  assert.deepEqual(h.ids(), ["p", "q", "live"]);
  h.view.disposeInteraction();
});

test("taking a parent subagent off the list changes no tier, count or request of the tree", () => {
  const asking = { ...live, id: "deep", parentId: "scout", status: "waiting" as const, context: { version: 1 as const, updatedAt: 1, attention: { requestId: "r", kind: "question" as const, text: "Which?" } } };
  const busy = { ...live, id: "busy", parentId: "scout" };
  const facts = (rows: RuntimeSession[]) => {
    const model = buildRenderModel({ sessions: rows, width: 120, now: NOW });
    const row = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions)).find((session) => session.id === "p")!;
    const web = buildInboxSnapshot(rows, NOW).tiers.flatMap(({ tier, sessions }) => sessions.map((session) => ({ tier, session }))).find(({ session }) => session.id === "p")!;
    return [row.cockpitTier, row.cockpitPlacement, row.runningSubagentCount, row.hiddenChildRequestCount, row.waiting, row.helperSplit, row.run,
      web.tier, web.session.runningSubagents, web.session.hiddenChildRequests, web.session.line, web.session.wait, (web.session.children ?? []).filter((child) => !child.ended).map((child) => child.id)];
  };
  for (const status of ["running", "idle"] as const) {
    const owner = { ...parent, status };
    assert.deepEqual(facts([owner, { ...asking, listedUnder: "p" }, { ...busy, listedUnder: "p" }]), facts([owner, end("scout", NOW - 1), asking, busy]), status);
  }
});

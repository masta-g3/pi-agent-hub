import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { SessionsController } from "../src/app/controller.js";
import type { HelperResult } from "../src/app/helper-result.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import { buildDashboardCommands, idleSubagentIds, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";
import { managedSession, tick } from "./helpers.js";
import { renderFleet, rowLine } from "./tui-helpers.js";

const NOW = 1_000_000;
const parent = managedSession("p", { title: "Checkout flow", status: "running", lastActivityAt: NOW });
const live = managedSession("live", { kind: "subagent", parentId: "p", status: "running", agentName: "critic-1", agentType: "code-critic", taskPreview: "Review the address val...", cwd: "/src/shop",
  task: "Review the address validation diff.\n\nReport only high-impact problems.", lastRun: { since: NOW - 240_000 }, spend: { cost: 0.42, tokens: 61_000 },
  model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" }, activity: { current: { tool: "read", detail: "src/address.ts", at: NOW - 3_000 }, recent: [{ tool: "bash", detail: "npm test", at: NOW - 9_000 }] } });
const ended = managedSession("ended", { title: "scout", kind: "subagent", parentId: "p", status: "stopped", agentName: "scout", taskPreview: "Map the web files", lastRun: { since: NOW - 600_000, until: NOW - 480_000 }, ended: { how: "finished", at: NOW - 480_000 } });
const failed = { ...ended, id: "failed", agentName: "planner", ended: { how: "failed" as const, at: NOW - 60_000 }, error: "The usage limit has been reached" };
const fleet = [parent, live, ended, failed];
const text = (selectedId: string, input = {}) => renderFleet(fleet, { selectedId, now: NOW, height: 40, expandedProjectParentIds: new Set(["p"]), ...input }).lines.map(stripAnsi).join("\n");

test("a subagent's card says what it was asked, by whom, with which model, for how long and at what cost", () => {
  const card = text("live");
  for (const row of [/TASK +Review the address validation diff\. +Report only|TASK +Review the address validation diff\. Report only/, /FOR +Checkout flow/, /RUN +Working 4m/, /WHO +code-critic · .*opus4\.5 high/, /NOW +3s +read +src\/address\.ts/, /RECENT +9s +bash +npm test/, /USED +\$0\.42 · 61\.0k tokens/, /IN +shop/]) assert.match(card, row);
  assert.match(text("ended"), /RUN +Finished 8m ago · ran 2m/);
  const broken = text("failed");
  assert.match(broken, /ERROR +The usage limit has been reached/);
  assert.match(broken, /RUN +Failed 1m ago/);
  // The helper page's order.
  const order = (card: string, labels: string[]) => { const at = labels.map((label) => card.search(new RegExp(`${label} `, "u"))); assert.deepEqual(at, [...at].sort((a, b) => a - b), labels.join()); assert.ok(at.every((place) => place >= 0), labels.join()); };
  order(text("live", { width: 120, selectedMessage: "Still looking." }), ["TASK", "AGENT", "NOW", "RUN", "WHO"]);
  order(text("ended", { width: 120, selectedMessage: "Mapped." }), ["AGENT", "TASK", "RUN"]);
  order(text("failed", { width: 120, selectedMessage: "Half." }), ["ERROR", "RUN", "AGENT", "TASK"]);
  // Its answer comes with the key that reads all of it.
  const said = text("ended", { selectedMessage: Array.from({ length: 80 }, (_, index) => `Line ${index}`).join("\n\n") });
  assert.match(said, /AGENT/);
  assert.match(said, /c Read all/);
  for (const width of [60, 80, 100, 160]) for (const id of ["live", "ended", "failed"]) for (const line of renderFleet(fleet, { selectedId: id, now: NOW, height: 24, width, expandedProjectParentIds: new Set(["p"]) }).lines) assert.ok(visibleWidth(line) <= width);
});

test("subagent rows say how one ended, how long it ran and its live call, and an ended one changes nothing of its parent", () => {
  const layout = renderFleet(fleet, { selectedId: "p", now: NOW, height: 40, openEndedParentIds: new Set(["p"]), expandedProjectParentIds: new Set(["p"]) });
  assert.match(rowLine(layout, "live"), /● critic-1.*read src\/address.* 4m/);
  assert.match(rowLine(layout, "ended"), /✓ scout Map the web files +2m/);
  assert.match(rowLine(layout, "failed"), /× planner/);
  const head = (sessions: RuntimeSession[]) => rowLine(renderFleet(sessions, { selectedId: "p", now: NOW }), "p");
  assert.equal(head([parent, ended, failed]).replace("▸", " "), head([parent]).replace("▸", " "), "no count, no failure badge, the same tier");
});

test("finished subagents fold under one line on the fleet and the board; failed, live and selected ones stay", () => {
  const other = { ...ended, id: "other", agentName: "mapper" };
  const all = new Set(["p"]);
  const ids = (input = {}, rows = [...fleet, other]) => {
    const layout = renderFleet(rows, { selectedId: "p", now: NOW, height: 40, expandedProjectParentIds: all, expandedBoardParentIds: all, ...input });
    return { ids: new Set([...layout.rowTargets, ...layout.cells.map((cell) => cell.target)].flatMap((target) => target?.kind === "session" ? [target.id] : [])), text: layout.lines.map(stripAnsi).join("\n") };
  };
  for (const grouping of ["project", "stage"] as const) for (const width of [60, 120, 200]) {
    const nested = ids({ grouping, width }, [parent, ended, { ...live, parentId: ended.id }]);
    assert.deepEqual([...nested.ids].sort(), ["live", "p"], `live descendant of folded helper: ${grouping} ${width}`);
    const folded = ids({ grouping, width });
    assert.deepEqual([...folded.ids].sort(), ["failed", "live", "p"], `${grouping} ${width}`);
    assert.match(folded.text, /▸ 2 finished/);
    const open = ids({ grouping, width, openEndedParentIds: all });
    assert.equal(open.ids.size, 5);
    assert.match(open.text, /▾ 2 finished/);
    assert.deepEqual([...ids({ grouping, width, selectedId: "other" }).ids].sort(), ["failed", "live", "other", "p"], "the selected one stays");
  }
  assert.doesNotMatch(ids({ expandedProjectParentIds: new Set() }).text, /finished/, "a folded tree says nothing");
  assert.match(ids({}, [parent, ended, { ...other, ended: { how: "stopped", at: NOW } }]).text, /▸ 2 ended/);
  assert.ok(ids({ filter: "Map the web" }).ids.has("ended"), "a filter shows its matches");
});

test("→ opens the tree, then its finished subagents; ← folds them in turn, and a click on the line toggles them", () => {
  let selectedId = "p";
  const sessions = [parent, live, ended];
  const controller = {
    snapshot: () => ({ registry: { version: 1, sessions: [parent, live] }, sessions, selectedId }), selected: () => sessions.find((row) => row.id === selectedId),
    selectSession: (id: string) => { selectedId = id; return true; }, move() {}, setFilter() {}, hasExplicitSelection: true,
  } as unknown as SessionsController;
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 40, now: () => NOW });
  const list = () => view.render(120).map((line) => stripAnsi(line).slice(0, 50)).join("\n");
  const [right, left] = ["\x1b[C", "\x1b[D"];
  list();
  view.handleInput(right);
  assert.match(list(), /critic-1/); assert.match(list(), /▸ 1 finished/); assert.doesNotMatch(list(), /✓ scout/);
  view.handleInput(right);
  assert.match(list(), /✓ scout/);
  selectedId = "ended"; list();
  view.handleInput(left);
  assert.equal(selectedId, "p", "folding the selected one selects its parent");
  assert.match(list(), /critic-1/); assert.match(list(), /▸ 1 finished/);
  const row = list().split("\n").findIndex((line) => /1 finished/.test(line)) + 1;
  view.handleInput(`\x1b[<0;8;${row}M`);
  assert.match(list(), /✓ scout/);
  view.handleInput(left); list(); view.handleInput(left);
  assert.doesNotMatch(list(), /[├└]|finished/);
  view.disposeInteraction();
});

test("an ended subagent can only be read or removed; Open reads its answer", () => {
  const commands = buildDashboardCommands({ sessions: fleet, selectedId: "ended", capabilities: { openSession: true, deleteSession: true, closeIdleSubagents: true, sendMessage: true } });
  const own = commands.filter((command) => command.targetSessionId === "ended" && command.enabled && command.group === "actions").map((command) => command.action);
  assert.deepEqual(own, ["open", "delete", "info"]);
  assert.equal(selectWorkspaceCommands(ended, commands, 3).actions[0]?.label, "Read answer");
  assert.deepEqual(idleSubagentIds(fleet), []);
});

function viewOver(sessions: RuntimeSession[], actions: SessionsViewActions) {
  let selectedId = sessions[0]!.id;
  const controller = {
    snapshot: () => ({ registry: { version: 1, sessions: sessions.filter((row) => !row.ended) }, sessions, selectedId }),
    selected: () => sessions.find((row) => row.id === selectedId), selectSession: (id: string) => { selectedId = id; return true; },
    move() {}, setFilter() {}, hasExplicitSelection: true,
  } as unknown as SessionsController;
  let now = NOW;
  const view = new SessionsView(controller, () => {}, { interactionTarget, terminalRows: () => 40, now: () => now, ...actions });
  view.render(120);
  view.handleInput("\x1b[C");
  selectedId = sessions.at(-1)!.id;
  view.render(120);
  return { view, screen: () => stripAnsi(view.render(120).join("\n")), later: async () => { now += 1_000; await view.refreshInteraction(); } };
}

test("c reads an ended subagent's saved answer, and Enter opens it", async () => {
  const answer: HelperResult = { text: "**Two** findings:\n\n1. The cache is never cleared.", at: NOW - 480_000 };
  for (const key of ["c", "\r"]) {
    const held: unknown[] = [];
    const { view, screen, later } = viewOver([parent, ended], { attachOutsideTmux() { throw new Error("nothing to attach to"); }, helper: { identify: async () => { throw new Error("gone"); }, answer: async (_row, was) => { held.push(was); return answer; }, keepTask() {} } });
    view.handleInput(key); await tick(); await tick();
    const shown = screen();
    assert.match(shown, /FINAL ANSWER · saved .*scout/);
    assert.match(shown, /Two findings:/);
    assert.match(shown, /The cache is never cleared/);
    await later();
    assert.equal(held.at(-1), answer, "an unchanged file is not read again");
    assert.match(screen(), /c Hide/);
    view.disposeInteraction();
  }
  const { view, screen } = viewOver([parent, ended], { helper: { identify: async () => { throw new Error("gone"); }, answer: async () => undefined, keepTask() {} } });
  view.handleInput("c"); await tick(); await tick();
  assert.match(screen(), /No answer was saved/);
  view.disposeInteraction();
});

test("an answer a subagent saves again replaces the one on screen", async () => {
  let answer: HelperResult = { text: "First answer", at: NOW - 480_000 };
  const { view, screen, later } = viewOver([parent, ended], { helper: { identify: async () => { throw new Error("gone"); }, answer: async () => answer, keepTask() {} } });
  view.handleInput("c"); await tick(); await tick();
  assert.match(screen(), /First answer/);
  answer = { text: "Second answer", at: NOW - 60_000 };
  await later();
  assert.match(screen(), /Second answer/);
  assert.doesNotMatch(screen(), /First answer/);
  view.disposeInteraction();
});

test("c reads a live subagent's conversation through its own bridge, which no write can use", async () => {
  const tasks: string[] = [];
  const reads: string[] = [];
  const { task: _, ...young } = live;
  const { view, screen, later } = viewOver([parent, young], {
    helper: { identify: async (id) => ({ piSessionId: `pi-${id}`, instanceId: "i" }), answer: async () => { throw new Error("not while it is live"); }, keepTask: (id, task) => { tasks.push(`${id}:${task}`); } },
    loadInteractionState: async (target) => { reads.push(target.instanceId); return { questionProtocol: true, pending: [], messageDelivery: "busy", task: "The whole task", lastMessage: "Reading the diff" }; },
    loadConversation: async () => ({ branchId: "b", revision: "1", items: [{ id: "1", role: "assistant", text: "Two files left." }] }),
    sendMessage: async () => { throw new Error("must not send"); },
  });
  await later();
  assert.deepEqual(tasks, ["live:The whole task"]);
  assert.match(screen(), /Reading the diff/, "its card shows what it said");
  view.handleInput("p");
  assert.match(screen(), /unavailable for subagents/);
  view.handleInput("c"); await tick(); await tick(); await later();
  assert.match(screen(), /CONVERSATION · live/);
  assert.match(screen(), /Two files left\./);
  assert.ok(reads.every((instance) => instance === "i"));
  view.disposeInteraction();
});

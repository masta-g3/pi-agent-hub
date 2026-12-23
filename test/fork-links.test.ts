import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import { parseWorkflowEntry } from "../src/core/heartbeat.js";
import { ORCHESTRATION_RUN_ENTRY } from "./fixtures/orchestration.js";
import { dashboardHelpSections } from "../src/tui/dashboard-commands.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { managedSession } from "./helpers.js";

const ENTER = "\r", ESC = "\u001b", UP = "\u001b[A", DOWN = "\u001b[B";
const NOW = new Date(2026, 5, 2, 16, 0).getTime();
const at = (hour: number, day = 2) => new Date(2026, 5, day, hour, 5).getTime();
const CHANGED = /Fork changed or is no longer available/;

const source = (values: Partial<RuntimeSession> = {}) => managedSession("src", { title: "Storage", group: "work", piSessionId: "pi-src", createdAt: at(9, 1), ...values });
const fork = (id: string, values: Partial<RuntimeSession> = {}) => managedSession(id, { title: `Fork ${id}`, group: "work", piSessionId: `pi-${id}`, createdAt: at(10),
  forkOrigin: { sourceId: "src", sourcePiSessionId: "pi-src", entryId: "e1", piSessionId: `pi-${id}`, submissionId: `s-${id}` }, ...values });
const replaced = (row: RuntimeSession) => ({ ...row, piSessionId: "pi-new" });

function dashboard(sessions: RuntimeSession[], size: { width?: number; rows?: number } = {}) {
  const controller = new SessionsController({ version: 1, sessions });
  controller.selectSession(sessions[0]!.id);
  const effects: string[] = [];
  const effect = (name: string) => (id: unknown) => { effects.push(`${name}:${String(id)}`); };
  let clock = NOW;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, now: () => clock, terminalRows: () => size.rows ?? 30, forkFromMessage: async () => ({ status: "refused", reason: "" }),
    switchInsideTmux: effect("attach"), attachOutsideTmux: effect("attach"), acknowledgeSession: effect("read"), restart: effect("restart"),
  }, darkTheme);
  const text = () => view.render(size.width ?? 120).map(stripAnsi).join("\n");
  const type = (...keys: string[]) => { for (const key of keys) { clock += 1_000; view.handleInput(key); } };
  return {
    controller, effects, text, type,
    setRows: (rows: RuntimeSession[]) => Object.assign(controller, { registry: { version: 1, sessions: rows }, rowsCache: undefined }),
    selected: () => controller.selected()?.id,
    run(action: string) { type(":", ...action); const palette = text(); type(ENTER); return palette; },
    click(row: string) {
      const lines = text().split("\n");
      const y = lines.findIndex((line) => line.includes(row));
      assert.ok(y >= 0, `no row has ${row}`);
      type(`\u001b[<0;${lines[y]!.indexOf(row) + 1};${y + 1}M`);
    },
  };
}

const card = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) =>
  renderSessions(buildRenderModel({ sessions, selectedId: "a", width: 120, height: 40, now: NOW, guidanceHidden: true, ...input }), darkTheme).lines;

test("a fork's card names its original after WHERE, and only while the edge is exact", () => {
  const work = { workflow: { version: 1 as const, source: "t", activeIndex: 0, updatedAt: 1, steps: [{ id: "x", short: "EX", label: "Execute" }] } };
  for (const width of [30, 40, 60, 80, 100, 120, 160]) {
    const lines = card([fork("a", work), source({ title: "Storage\u001b[31m plan" })], { width, height: 60 });
    const plain = lines.map(stripAnsi);
    const where = plain.findIndex((line) => /WHERE/.test(line));
    const from = plain.findIndex((line) => /FROM +Storage plan/.test(line));
    assert.ok(where >= 0 && from === where + 1, `${width}\n${plain.join("\n")}`);
    assert.ok(lines.every((line) => visibleWidth(line) <= width), String(width));
  }
  for (const [name, rows] of Object.entries({
    "whole fork": [fork("a", { forkOrigin: undefined }), source()], "deleted original": [fork("a")],
    "replaced original": [fork("a"), replaced(source())], "replaced fork": [replaced(fork("a")), source()],
    subagent: [fork("a", { kind: "subagent", parentId: "p" }), source(), managedSession("p")],
  })) assert.doesNotMatch(card(rows).map(stripAnsi).join("\n"), /FROM/, name);
  // The list rows are the same with and without the edge.
  const list = (rows: RuntimeSession[]) => card(rows).map((line) => stripAnsi(line).slice(0, 50));
  assert.deepEqual(list([fork("a"), source()]), list([fork("a", { forkOrigin: undefined }), source()]));
});

test("FROM is not a report, stays on run, Backlog and Archived cards, and leaves the card while replying", () => {
  const idle = card([fork("a"), source()]).map(stripAnsi).join("\n");
  assert.match(idle, /nothing reported yet[\s\S]*FROM +Storage/);
  for (const bucket of ["backlog", "archived"] as const) assert.match(card([fork("a", { bucket }), source()], { filter: `lifecycle:${bucket}`, archiveExpanded: true }).map(stripAnsi).join("\n"), /FROM +Storage/, bucket);
  const run = { lens: parseWorkflowEntry(ORCHESTRATION_RUN_ENTRY)?.lens };
  assert.ok(run.lens?.run);
  for (const width of [80, 120]) assert.match(card([fork("a", run), source()], { width, height: 60 }).map(stripAnsi).join("\n"), /FROM +Storage/, String(width));
  const details = dashboard([fork("a"), source()]);
  details.type("i");
  assert.match(details.text(), /LIVE DETAILS|Details/);
  assert.doesNotMatch(details.text(), /fork of/, "Details does not name it twice");
  const panel = { kind: "reply" as const, body: ["Message"], keyLine: "Enter Send", offset: 0 };
  const d = dashboard([fork("a"), source()]);
  assert.match(d.text(), /FROM +Storage/);
  const replying = buildRenderModel({ sessions: [fork("a"), source()], selectedId: "a", width: 120, height: 40, now: NOW, guidanceHidden: true, cardPanel: panel,
    workspaceCommands: { actions: [], evidenceCommand: { id: "e", label: "Details" }, moreCommand: { id: "m", label: "Actions" } } as never });
  assert.doesNotMatch(renderSessions(replying, darkTheme).lines.map(stripAnsi).join("\n"), /FROM/);
});

test("board and pinned workspaces name the original on their identity line without another row", () => {
  const step = { workflow: { version: 1 as const, source: "t", activeIndex: 0, updatedAt: 1, steps: [{ id: "x", short: "EX", label: "Execute" }] } };
  const commands = { actions: [], evidenceCommand: { id: "action:a:info", label: "Details", displayKey: "i" }, moreCommand: { id: "view:palette", label: "Actions", displayKey: ":" } } as never;
  for (const [input, line] of [
    [{ grouping: "stage", width: 160 }, /a · fork of Storage/],
    [{ grouping: "stage", width: 90, workspaceFullScreen: true }, /a · fork of Storage/],
    [{ pinSlots: ["a"], pinCapacity: 2, width: 40 }, /Repo: a · fork of Storage/],
  ] as [Partial<BuildRenderModelInput>, RegExp][]) {
    const draw = (rows: RuntimeSession[]) => card(rows, { ...input, workspaceCommands: commands }).map(stripAnsi);
    const lines = draw([fork("a", step), source(step)]);
    assert.match(lines.join("\n"), line);
    const plain = draw([fork("a", { ...step, forkOrigin: undefined }), source(step)]);
    assert.equal(lines.filter((row) => row.trim()).length, plain.filter((row) => row.trim()).length);
  }
});

test("each link is offered only at its own end, without a key, and Help lists both", () => {
  const d = dashboard([fork("a"), source()]);
  d.type(":", ..."go to");
  assert.match(d.text(), /Go to original/);
  assert.doesNotMatch(d.text(), /Go to fork/);
  d.type(ESC);
  d.controller.selectSession("src");
  d.type(":", ..."go to");
  assert.match(d.text(), /Go to fork(?!…)/);
  assert.doesNotMatch(d.text(), /Go to original/);
  const help = dashboardHelpSections().flatMap((section) => section.commands);
  for (const label of ["Go to original", "Go to fork…"]) assert.equal(help.find((item) => item.label === label)?.displayKey, undefined, label);
  assert.equal(help.filter((item) => /^Go to (?:original|fork…)$/.test(item.label)).length, 2);
});

test("a single link selects the row and does nothing else, through a filter, Archived and the board", () => {
  for (const values of [{}, { status: "stopped" }, { bucket: "archived", bucketChangedAt: at(9) }, { bucket: "backlog" }] as Partial<RuntimeSession>[]) {
    for (const setup of [[], ["S"], ["/", ..."Storage", ENTER]]) {
      const d = dashboard([source({ workflow: { activeIndex: 0, updatedAt: 1, steps: [{ id: "x", short: "EX" }] } }), fork("a", values)]);
      d.type(...setup);
      const before = JSON.stringify(d.controller.snapshot().registry);
      d.run("go to fork");
      assert.equal(d.selected(), "a", JSON.stringify([values, setup]));
      assert.match(d.text(), /FROM +Storage|fork of Storage/);
      d.run("go to original");
      assert.equal(d.selected(), "src");
      assert.deepEqual(d.effects, []);
      assert.equal(JSON.stringify(d.controller.snapshot().registry), before);
    }
  }
});

test("several forks are chosen by title, status and time, oldest first, by keys or mouse", () => {
  const rows = [source(), fork("late", { createdAt: at(15), status: "running" }), fork("early", { createdAt: at(8, 1), bucket: "archived" }), fork("mid", { status: "stopped" })];
  for (const width of [30, 40, 80, 160]) {
    const d = dashboard(rows, { width });
    d.run("go to fork");
    const text = d.text();
    assert.ok(text.indexOf("Fork early") < text.indexOf("Fork mid") && text.indexOf("Fork mid") < text.indexOf("Fork late"), text);
    assert.match(text, /Jun 1 08:05[\s\S]*10:05[\s\S]*15:05/);
    if (width >= 80) assert.match(text, /▎ . Fork early +idle +Jun 1 08:05[\s\S]*stopped +10:05[\s\S]*running +15:05/);
    assert.ok(text.split("\n").every((line) => visibleWidth(line) <= width), String(width));
    d.type(DOWN, DOWN, DOWN, UP, ENTER);
    assert.equal(d.selected(), "mid");
    assert.deepEqual(d.effects, []);
  }
  const d = dashboard(rows);
  d.run("go to fork");
  d.type(ESC);
  assert.equal(d.selected(), "src");
  d.run("go to fork");
  d.click("Fork late");
  d.click("Enter Go");
  assert.equal(d.selected(), "late");
});

test("a long list scrolls inside a short window and keeps its keys", () => {
  const d = dashboard([source(), ...Array.from({ length: 30 }, (_, index) => fork(`n${String(index).padStart(2, "0")}`, { createdAt: at(1) + index }))], { rows: 12, width: 60 });
  d.run("go to fork");
  for (let index = 0; index < 29; index += 1) d.type(DOWN);
  assert.match(d.text(), /▎ . Fork n29/);
  assert.match(d.text(), /Enter Go · Esc Cancel/);
  assert.ok(d.text().split("\n").length <= 12);
});

test("a changed edge is refused by name and never opens the replacement", () => {
  for (const [name, change] of Object.entries<(rows: RuntimeSession[]) => RuntimeSession[]>({
    replaced: (rows) => rows.map((row) => row.id === "a" ? replaced(row) : row),
    deleted: (rows) => rows.filter((row) => row.id !== "a"),
    "source replaced": (rows) => rows.map((row) => row.id === "src" ? replaced(row) : row),
  })) {
    const one = [source(), fork("a")];
    const d = dashboard(one);
    d.type(":", ..."go to fork");
    d.text();
    d.setRows(change(one));
    d.type(ENTER);
    assert.equal(d.selected(), "src", name);
    assert.match(d.text(), CHANGED, name);
    const several = [source(), fork("a"), fork("b", { createdAt: at(11) })];
    const list = dashboard(several);
    list.run("go to fork");
    list.setRows(change(several));
    assert.match(list.text(), CHANGED, `${name}: the open list says so`);
    list.type(ENTER);
    assert.equal(list.selected(), "src", `${name}: the next fork is not taken in its place`);
    assert.match(list.text(), CHANGED);
  }
});

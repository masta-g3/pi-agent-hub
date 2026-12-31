import test from "node:test";
import assert from "node:assert/strict";
import { glyphs } from "../src/tui/glyphs.js";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { mergeUsageSnapshots, parseUsageSnapshot } from "../src/core/usage.js";
import { darkTheme, stripAnsi, styleToken, type SessionsTheme } from "../src/tui/theme.js";
import type { RuntimeSession } from "../src/core/types.js";
import { usageFixture, USAGE_NOW } from "./usage-fixture.js";
import { parseWorkflowEntry } from "../src/core/heartbeat.js";
import { ORCHESTRATION_EPIC_ENTRY, ORCHESTRATION_RUN_ENTRY, ORCHESTRATION_TICKET_ENTRY } from "./fixtures/orchestration.js";
import { managedSession } from "./helpers.js";
import { dockStart } from "./tui-helpers.js";

const NOW = USAGE_NOW;
const mocha: SessionsTheme = {
  ...darkTheme, text: "#cdd6f4", muted: "#a6adc8", dim: "#7f849c", border: "#7f849c",
  accent: "#89b4fa", success: "#a6e3a1", warning: "#f9e2af", error: "#f38ba8", selectedBg: "#313244", statusLineBg: "",
};
const tone = (token: "accent" | "success" | "warning" | "error") => styleToken(mocha, token, "x").split("x")[0]!;

const workflow = {
  version: 1 as const, source: "test", activeIndex: 1, updatedAt: NOW,
  steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV", label: "Review" }],
};

const session = (id: string, overrides: Partial<RuntimeSession> = {}) => managedSession(id, { title: `Session ${id}`, cwd: "/tmp/hub-repo", group: "panel",
  status: "running", createdAt: NOW, updatedAt: NOW, lastActivityAt: NOW, ...overrides });

function request(kind: "question" | "ready" | "blocked", text: string): Partial<RuntimeSession> {
  return { status: "waiting", context: { version: 1, updatedAt: NOW, attention: { kind, requestId: `r-${kind}`, text } } };
}

const fleet = [
  session("busy", { title: "Busy agent", workflow: { ...workflow, activity: { id: "tests", label: "implementing tests" } } }),
  session("ready", { title: "Ready agent", ...request("ready", "Work is ready for review") }),
  session("blocked", { title: "Blocked agent", ...request("blocked", "Needs a token") }),
  session("done", { title: "Done agent", status: "idle", bucket: "archived", bucketChangedAt: NOW - 1_000, closure: "done" }),
];

function render(sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}, theme: SessionsTheme = mocha) {
  const selectedId = input.selectedId ?? sessions[0]!.id;
  const selected = sessions.find((candidate) => candidate.id === selectedId)!;
  const commands = buildDashboardCommands({ sessions, selectedId, capabilities: { openSession: true, sendMessage: true } });
  return renderSessions(buildRenderModel({
    sessions, selectedId, width: 120, height: 60, now: NOW, guidanceHidden: true,
    workspaceCommands: selectWorkspaceCommands(selected, commands, 3), ...input,
  }), theme);
}

/** Below 100 columns no side pane shares the rows, so the roster is the whole line. */
function sidePane(layout: ReturnType<typeof render>): boolean {
  return layout.lines.some((line, index) => index > 0 && stripAnsi(sliceByColumn(line, layout.listWidth, 1)) === "│")
    && !layout.lines.some((line, index) => index > 0 && /^─{20,}$/u.test(stripAnsi(line).trim()));
}

/** The roster's own part of every line, with its styling; at 100+ the selected card's pane sits right of `│`. */
function rosterRaw(layout: ReturnType<typeof render>): string[] {
  return sidePane(layout) ? layout.lines.map((line) => sliceByColumn(line, 0, layout.listWidth)) : layout.lines;
}

function rosterPlain(layout: ReturnType<typeof render>): string[] {
  return rosterRaw(layout).map((line) => stripAnsi(line).trimEnd());
}

/** The side pane's text per body row (blank rows kept), or undefined when the card docks below the roster. */
function paneLines(layout: ReturnType<typeof render>): string[] | undefined {
  if (!sidePane(layout)) return undefined;
  return layout.lines.map((line) => stripAnsi(sliceByColumn(line, layout.listWidth, visibleWidth(line))))
    .flatMap((line) => line.startsWith("│") ? [line.slice(1).trimEnd()] : []);
}

/** The selected session's card: the side pane at 100+, else the docked rows below the rule. */
function cardText(layout: ReturnType<typeof render>): string[] {
  return paneLines(layout)?.filter((line) => line.trim()) ?? dockLines(layout);
}

/** The roster row of one session, with styling. */
function rosterRow(layout: ReturnType<typeof render>, id: string): string {
  return rosterRaw(layout)[layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id)]!;
}

test("the fleet panel keeps success for live work only", () => {
  const sessions = [
    ...fleet,
    session("child", { kind: "subagent", parentId: "done", agentName: "worker" }),
    session("checked", { title: "Checked agent", status: "idle", acknowledgedAt: NOW, workflow: { ...workflow, activeIndex: 2 } }),
  ];
  const lines = render(sessions).lines;
  const row = (title: string) => lines.find((line) => stripAnsi(line).includes(title))!;
  // Running work stays success: the spinner or dot and running-subagent counts.
  assert.ok(row("Busy agent").includes(tone("success")), "running glyph lost success");
  // Finished marks read as plain text: workflow checks and closed archive rows.
  assert.ok(!lines.filter((line) => stripAnsi(line).includes("✓")).some((line) => line.includes(`${tone("success")}✓`)), "a check mark uses success");
  const board = render(fleet, { grouping: "stage" }).lines.join("\n");
  assert.ok(board.includes(tone("success")), "board lost success");
});

test("every request kind reads as the one signal color in the fleet", () => {
  const layout = render(fleet);
  for (const id of ["ready", "blocked"]) {
    const title = `${id[0]!.toUpperCase()}${id.slice(1)} agent`;
    const line = rosterRow(layout, id);
    assert.ok(line.includes(tone("warning")), `${title} is not warning: ${JSON.stringify(line)}`);
    assert.ok(!line.includes(tone("error")), `${title} reads as a fault`);
  }
  const selected = rosterRow(render(fleet, { selectedId: "blocked" }), "blocked");
  assert.ok(selected.startsWith(tone("warning")) || selected.includes(`${tone("warning")}▌`), JSON.stringify(selected));
});

test("accent marks controls: the mode label, selection stripe and keycaps", () => {
  const lines = render(fleet).lines;
  assert.ok(lines[0]!.includes(styleToken(mocha, "accent", "FLEET")), "mode label");
  assert.ok(lines.some((line) => line.includes(`${tone("accent")}▌`)), "selection stripe");
  const footer = lines.at(-1)!;
  assert.ok(footer.includes(tone("accent")), "footer keycaps");
});

test("quota bars in the fleet header keep the unmodified theme's success color", () => {
  const usage = mergeUsageSnapshots([parseUsageSnapshot(usageFixture(), USAGE_NOW)!]);
  const header = render(fleet, { usage, width: 200 }).lines[0]!;
  assert.match(stripAnsi(header), /Codex/);
  // The panel palette maps success to text for the fleet; account quotas read in the theme's own tones.
  assert.ok(header.includes(tone("success")), JSON.stringify(header));
});

const faults = ["Catalog Sync", "Map Tiles Export"].map((title, index) =>
  session(`fault${index}`, { title, status: "error", error: index ? "tmux pane dead" : "pi exited 1: ENOSPC" }));

test("tier headings are ruled, with the count in the tier's signal tone", () => {
  for (const width of [120, 46]) {
    const layout = render([...faults, ...fleet], { width });
    const plain = rosterPlain(layout);
    const raw = rosterRaw(layout);
    for (const [label, count] of [["FOR YOU", 2], ["HEALTH", 2], ["WORKING", 1]] as const) {
      const index = plain.findIndex((line, row) => row > 0 && line.includes(` ${label} ${count} `));
      assert.ok(index >= 0, `${width}: ${label}\n${plain.join("\n")}`);
      assert.match(plain[index]!, new RegExp(`^.── ${label} ${count} ─+$`));
      assert.ok(raw[index]!.length > 0);
    }
    const heading = (label: string) => raw[plain.findIndex((line, row) => row > 0 && line.includes(` ${label} `))]!;
    assert.ok(heading("FOR YOU").includes(styleToken(mocha, "warning", "2")));
    assert.ok(heading("HEALTH").includes(styleToken(mocha, "error", "2")));
  }
});

test("a collapsed HEALTH tier folds to its heading like every other tier", () => {
  const layout = render([...faults, ...fleet], { collapsedSections: new Set(["health"]) });
  const plain = rosterPlain(layout);
  assert.match(plain.find((line, row) => row > 0 && line.includes(" HEALTH 2 "))!, /^ ▸─ HEALTH 2 ─+$/);
  assert.ok(!plain.some((line) => /Catalog Sync|Map Tiles Export|ERR/.test(line)), plain.join("\n"));
});

const steps = [["plan", "PL"], ["execute", "EX"], ["review", "RV"], ["reflect", "RF"], ["commit", "CM"]].map(([id, short]) => ({ id: id!, short: short!, label: id! }));
const panelWorkflow = (activeIndex: number, extra: Record<string, unknown> = {}) => ({ version: 1 as const, source: "test", activeIndex, updatedAt: NOW, steps, ...extra });
type Stage = { label: string; state: "done" | "active" | "pending" };
const stagesAt = (labels: string[], active: number): Stage[] => labels.map((label, index) => ({ label, state: index < active ? "done" : index === active ? "active" : "pending" }));
const phases = (count: number, active: number) => stagesAt(Array.from({ length: count }, (_, index) => String(index + 1)), active);
const asking = session("asking", {
  title: "Tile Review", status: "waiting", lastActivityAt: NOW - 600_000,
  context: { version: 1, updatedAt: NOW, attention: { kind: "question", requestId: "q1", text: "Which neighborhood tiles should come first? There are several candidate areas with different data quality and coverage.", recommendation: "North Beach, then Chinatown" } },
  workflow: panelWorkflow(1, {
    lens: { doing: "Write the tile tests", stages: phases(5, 1), progress: { completed: 3, total: 8, unit: "tasks" } } }),
});
const working = session("working", { title: "Tile export", lastActivityAt: NOW - 600_000,
  workflow: panelWorkflow(2, { activity: { id: "r", label: "rendering tiles" }, lens: { doing: "rendering tiles", stages: stagesAt(["review", "fix", "done"], 0) } }) });
const failing = session("failing", { title: "Catalog Sync", status: "error", error: "pi exited 1: ENOSPC", workflow: panelWorkflow(1, { activity: { id: "x", label: "stale activity" } }) });
const resting = session("resting", { title: "Job Status", status: "idle", acknowledgedAt: NOW, workflow: panelWorkflow(4) });
const picked = session("picked", { title: "Picked agent", workflow: panelWorkflow(1, {
  lens: { stages: phases(5, 5), progress: { completed: 19, total: 19, unit: "tasks" } } }) });
const panelFleet = [picked, asking, working, failing, resting];

/** The docked card's rows below the dock rule. */
function dockLines(layout: ReturnType<typeof render>): string[] {
  const plain = layout.lines.map((line) => stripAnsi(line).trimEnd());
  const rule = plain.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(line));
  return rule < 0 ? [] : plain.slice(rule + 1).filter((line, index) => layout.rowTargets[rule + 1 + index]?.kind === "session-continuation");
}

function moduleLines(layout: ReturnType<typeof render>, id: string): string[] {
  const plain = rosterPlain(layout);
  const title = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
  const lines = [plain[title]!];
  for (let index = title + 1; layout.rowTargets[index]?.kind === "session-continuation"; index += 1) lines.push(plain[index]!);
  return lines;
}

test("modules align their field labels and show a field only with a value", () => {
  for (const width of [120, 80, 46]) {
    const layout = render(panelFleet, { width });
    const fields = ["asking", "working", "failing"].flatMap((id) => moduleLines(layout, id).slice(1));
    const labelColumns = new Set(fields.flatMap((line) => {
      const match = /^( *)(ASKS|READY|BLOCKED|ERROR|DOING|EXECUTE|SUB)\b/.exec(line);
      return match ? [match[1]!.length] : [];
    }));
    assert.equal(labelColumns.size, 1, `${width}:\n${fields.join("\n")}`);
    for (const line of fields) assert.doesNotMatch(line, /^ *(ASKS|READY|BLOCKED|ERROR|DOING|EXECUTE|TASK|SUB) *$/);
  }
});

test("a question shows its headline, session and one recommendation in both list layouts", () => {
  for (const width of [80, 130]) {
    const lines = moduleLines(render(panelFleet, { width }), "asking");
    assert.equal(lines.length, 3);
    assert.match(lines[0]!, /\? Which neighborhood.*…/);
    assert.match(lines[1]!, /panel · Tile Review/);
    assert.match(lines[2]!, /→ North Beach, then Chinatown/);
  }
  const card = cardText(render(panelFleet, { width: 80, selectedId: "asking" }));
  assert.ok(card.some((line) => /→ North Beach, then Chinatown/.test(line)), card.join("\n"));
});

const WHERE_LADDER = [
  "WHERE    PL✓ EX✓ RV◉ RF· CM·  ▰▰▰▱▱▱▱▱ 3/8  FOC",
  "WHERE    PL✓ EX✓ RV◉ RF· CM·  ▰▰▰▱▱▱▱▱ 3/8  FOC",
  "WHERE    PL✓ EX✓ RV◉ RF· CM·  ▰▰▰▱▱▱▱▱ 3/8",
  "WHERE    FOC  ▰▰▰▱▱▱▱▱ 3/8",
  "WHERE    FOC  ▰▰▰▱▱▱▱▱ 3/8",
  "WHERE    FOC  ▰▰▰▱▱▱▱▱ 3/8",
];

test("ERROR replaces activity, and WHERE drops the mode, the meter, then the count as width shrinks", () => {
  const failed = moduleLines(render(panelFleet), "failing");
  assert.ok(failed.some((line) => /ERROR {4}pi exited 1: ENOSPC/.test(line)));
  assert.ok(!failed.some((line) => /DOING|stale activity/.test(line)), failed.join("\n"));
  const failedCard = cardText(render(panelFleet, { selectedId: "failing" }));
  assert.ok(failedCard.some((line) => /ERROR {4}pi exited 1: ENOSPC/.test(line)), failedCard.join("\n"));
  assert.ok(!failedCard.some((line) => /stale activity/.test(line)), failedCard.join("\n"));
  const where = (width: number, extra: Record<string, unknown> = {}) => {
    const subject = session("where", { title: "Where agent", workflow: panelWorkflow(2, {
      activeMode: { id: "focus", short: "FOC" },
      lens: { doing: "Fixing findings", stages: stagesAt(["review", "fix", "done"], 1), progress: { completed: 3, total: 8 }, pass: 2 }, ...extra }) });
    return cardText(render([subject], { width, selectedId: "where", workspaceEvidenceVisible: true })).find((line) => /^\W*WHERE /.test(line))?.replace(/^▌/u, " ").trim() ?? "";
  };
  // The side pane narrows with the window, so each width shows one more piece dropped. The step's nodes
  // and the pass sit on the stepper line, never on WHERE.
  assert.deepEqual([130, 120, 100, 60, 46, 30].map((width) => where(width)), WHERE_LADDER);
  // Without a lens WHERE shows the rail only.
  const bare = session("bare", { title: "Bare", context: { version: 1, updatedAt: NOW, progress }, workflow: panelWorkflow(1, { activity: { id: "a", label: "Reviewing" } }) });
  const card = cardText(render([bare], { width: 130, selectedId: "bare" }));
  assert.ok(card.some((line) => /^ *WHERE {4}PL✓ EX◉ RV· RF· CM·$/.test(line)), card.join("\n"));
  assert.match(card.join("\n"), /GOAL +Build the detail pane/);
  assert.ok(!card.some((line) => /DOING|PLAN|Reviewing|3\/8/.test(line)), card.join("\n"));
  // The roster never carries WHERE.
  for (const width of [120, 80, 46]) {
    const layout = render(panelFleet, { width });
    const dock = dockStart(layout);
    const roster = rosterPlain(layout).slice(0, dock < 0 ? layout.footerRow : dock - 1);
    assert.ok(!roster.some((line) => /WHERE|STEP/.test(line)), `${width}\n${roster.join("\n")}`);
  }
});

test("module title rows end with the age, and only the selection is plated", () => {
  const layout = render(panelFleet);
  assert.match(moduleLines(layout, "working")[0]!, /Tile export .* {2,}10m$/);
  const plate = `\u001b[48;2;49;50;68m`;
  const raw = rosterRaw(layout);
  for (const id of ["asking", "working", "failing"]) {
    const rows = layout.rowTargets.flatMap((target, index) => target && "id" in target && target.id === id ? [raw[index]!] : []);
    assert.ok(rows.length > 1 && rows.every((row) => !row.includes("\u001b[48;")), id);
  }
  const selectedRows = layout.rowTargets.flatMap((target, index) => target && "id" in target && target.id === "picked" ? [raw[index]!] : []);
  assert.ok(selectedRows.length > 1 && selectedRows.every((row) => row.includes(plate)));
  // The side pane is not plated.
  const pane = layout.lines.slice(1, layout.footerRow).map((line) => line.slice(line.lastIndexOf("│")));
  assert.ok(!pane.some((line) => line.includes(plate)), "the side pane sits on the base background");
});

test("quiet agents are modules, archived rows stay one line, a waiting parent says so, and SUB names running subagents only while collapsed", () => {
  const parent = session("parent", { status: "idle", title: "Tile review", acknowledgedAt: NOW });
  const child = (id: string, agentName: string, taskPreview: string) => session(id, { kind: "subagent", parentId: "parent", agentName, taskPreview });
  const sessions = [picked, parent, child("c1", "code-critic", "Review the pixel map diff"), child("c2", "scout", "Find tile loaders"), resting];
  const lines = moduleLines(render(sessions), "parent");
  assert.ok(lines.some((line) => /WAITING {2}for 2 subagents/.test(line)), lines.join("\n"));
  const parentCard = cardText(render(sessions, { selectedId: "parent" }));
  assert.ok(parentCard.some((line) => /SUB {6}code-critic · Review the pixel map diff · \+1 more/.test(line)), parentCard.join("\n"));
  const expanded = moduleLines(render(sessions, { expandedProjectParentIds: new Set(["parent"]) }), "parent");
  assert.ok(!expanded.some((line) => /SUB/.test(line)), expanded.join("\n"));
  const restingRows = moduleLines(render(sessions), "resting");
  assert.doesNotMatch(restingRows[0]!, / CM /);
  assert.equal(restingRows.length, 1);
  assert.ok(cardText(render(sessions, { selectedId: "resting" })).some((line) => /WHERE {4}PL✓ EX✓ RV✓ RF✓ CM◉/.test(line)));
  const archived = session("old", { title: "Old work", status: "stopped", bucket: "archived", bucketChangedAt: NOW - 1_000, workflow: panelWorkflow(1) });
  assert.equal(moduleLines(render([picked, archived]), "old").length, 1);
});

test("the selected card shows WHERE with the count, the step's nodes under its name, then DOING", () => {
  const layout = render(panelFleet, { width: 120, selectedId: "asking" });
  const lines = cardText(layout);
  const ask = lines.findIndex((line) => /^ *ASKS /.test(line));
  const where = lines.findIndex((line) => /^ *WHERE {4}PL✓ EX◉ RV· RF· CM· {2}▰{3}▱{5} 3\/8$/.test(line));
  const stepper = lines.findIndex((line) => /^ *EXECUTE {2}✓ 1 {2}◉ 2 {2}· 3 {2}· 4 {2}· 5$/.test(line));
  const doing = lines.findIndex((line) => /^ *DOING {4}Write the tile tests$/.test(line));
  assert.ok(ask >= 0 && where > ask && stepper === where + 1 && doing === stepper + 1, lines.join("\n"));
  assert.ok(!lines.some((line) => /STEP|TASK|PHASE/.test(line)), lines.join("\n"));
  const raw = layout.lines.find((line) => stripAnsi(line).includes("DOING    Write the tile tests"))!;
  assert.ok(raw.includes("\u001b[1m"), "DOING is bold");
  const narrow = dockLines(render(panelFleet, { width: 80, selectedId: "picked" }));
  assert.ok(narrow.some((line) => /WHERE {4}PL✓ EX◉ RV· RF· CM· {2}▰{8} 19\/19/.test(line)), narrow.join("\n"));
  assert.ok(narrow.some((line) => /EXECUTE {2}✓ 1 {2}✓ 2 {2}✓ 3 {2}✓ 4 {2}✓ 5$/.test(line)), narrow.join("\n"));
});

test("a stopped session with a stale heartbeat keeps its DOING, WHERE and list", () => {
  const stopped = { ...mission, status: "stopped" as const, activity: undefined };
  const card = cardText(render([stopped, ...panelFleet], { width: 130, height: 60, selectedId: "mission" }));
  assert.ok(card.some((line) => /^ *DOING {4}Render the detail pane beside the roster$/.test(line)), card.join("\n"));
  assert.ok(card.some((line) => /^ *WHERE {4}PL✓ EX◉ .* 8\/17$/.test(line)), card.join("\n"));
  assert.ok(card.some((line) => /^ *PLAN {5}Roster and detail pane$/.test(line)), card.join("\n"));
  assert.doesNotMatch(moduleLines(render([picked, stopped], { width: 80 }), "mission")[0]!, /Mission control.*EX/);
});

test("a lens under any step id renders fully: the card checks no step name", () => {
  const custom = session("custom", { title: "Custom pipeline", workflow: { activeIndex: 0, updatedAt: NOW,
    steps: [{ id: "build", short: "BLD" }, { id: "ship", short: "SHP" }],
    lens: { doing: "Compiling assets", stages: stagesAt(["fetch", "compile"], 1), progress: { completed: 2, total: 4 },
      list: { label: "TARGET", head: "Web bundle", items: [{ state: "done", text: "css" }, { state: "active", text: "js" }, { state: "attention", text: "wasm" }, { state: "skipped", text: "legacy" }], before: 0, after: 0 } } } });
  const card = cardText(render([custom], { width: 130, selectedId: "custom" }));
  assert.ok(card.some((line) => /^ *DOING {4}Compiling assets$/.test(line)), card.join("\n"));
  assert.ok(card.some((line) => /^ *WHERE {4}BLD◉ SHP· {2}▰{4}▱{4} 2\/4$/.test(line)), card.join("\n"));
  // A step without a label names its stepper by its short.
  assert.ok(card.some((line) => /^ *BLD {6}✓ fetch {2}◉ compile$/.test(line)), card.join("\n"));
  assert.deepEqual(field(card, "TARGET").map((line) => line.trim()), ["TARGET   Web bundle", "✓ css", "◉ js", "! wasm", "– legacy"]);
  assert.match(moduleLines(render([picked, custom], { width: 80 }), "custom")[1]!, /^ +BLD {6}✓ ◉ compile$/);
});

// Lenses as Rules publishes them for Plan during critic review and for a completed two-repo Commit.
const planLens = { doing: "Reviewing plan", stages: [...stagesAt(["inspect", "scope", "write", "critic"], 3), { label: "confirm", state: "pending" as const, gate: true as const }],
  list: { label: "DRAFT", head: "3 phases · 10 tasks · 5 criteria", items: [{ state: "done" as const, text: "4 answered" },
    { state: "attention" as const, text: "1 waiting: Keep the \"Use as reply\" button?" }, { state: "active" as const, text: "critic pass 1" }], before: 0, after: 0 } };
const commitLens = { doing: "Commit complete", stages: stagesAt(["archive", "commit"], 2),
  list: { label: "CLOSE", head: "2 commits", items: [{ state: "done" as const, text: "Plan archived" }, { state: "done" as const, text: "Ticket card-lens-002 done" },
    { state: "done" as const, text: "pi-agent-hub 3f9c2e1 Add step lens contract" }, { state: "done" as const, text: "rules a1b2c3d Publish the workflow lens" }], before: 0, after: 0 } };

test("Plan and completed Commit lenses render their lists at 120 and 160 columns", () => {
  const planning = session("planning", { title: "Plan lenses", status: "waiting", workflow: panelWorkflow(0, { activity: { id: "reviewing-plan", label: "Reviewing plan" }, lens: planLens }) });
  const closed = session("closed", { title: "Commit lenses", status: "idle", workflow: panelWorkflow(4, { currentStepComplete: true, activity: { id: "commit-complete", label: "Commit complete" }, lens: commitLens }) });
  for (const width of [120, 160]) {
    const plan = cardText(render([planning, closed], { width, selectedId: "planning" }));
    assert.ok(plan.some((line) => /^ *DOING {4}Reviewing plan$/.test(line)), plan.join("\n"));
    assert.ok(plan.some((line) => /^ *WHERE {4}PL◉ EX· RV· RF· CM·$/.test(line)), plan.join("\n"));
    // Planning ends in the user's confirmation: a gate without a count.
    assert.ok(plan.some((line) => /^ *PLAN {5}✓ inspect {2}✓ scope {2}✓ write {2}◉ critic {2}◇ confirm$/.test(line)), plan.join("\n"));
    // The draft's facts are not a countable set, so its head carries no meter.
    assert.deepEqual(field(plan, "DRAFT").map((line) => line.trim()), ["DRAFT    3 phases · 10 tasks · 5 criteria", "✓ 4 answered", "! 1 waiting: Keep the \"Use as reply\" button?", "◉ critic pass 1"]);

    const commit = cardText(render([planning, closed], { width, selectedId: "closed" }));
    assert.ok(commit.some((line) => /^ *DOING {4}Commit complete$/.test(line)), commit.join("\n"));
    assert.ok(commit.some((line) => /^ *WHERE {4}PL✓ EX✓ RV✓ RF✓ CM✓$/.test(line)), commit.join("\n"));
    assert.ok(commit.some((line) => /^ *COMMIT {3}✓ archive {2}✓ commit$/.test(line)), commit.join("\n"));
    assert.deepEqual(field(commit, "CLOSE").map((line) => line.trim()), ["CLOSE    2 commits", "✓ Plan archived", "✓ Ticket card-lens-002 done",
      "✓ pi-agent-hub 3f9c2e1 Add step lens contract", "✓ rules a1b2c3d Publish the workflow lens"]);
  }
});

// Lenses as Rules publishes them from set_workflow_activity items while fixing findings and while applying candidates.
const reviewLens = { doing: "Parser stall on long backtick runs", pass: 2,
  stages: [{ label: "review", state: "done" as const }, { label: "fix", state: "active" as const, progress: { completed: 3, total: 5 } }, { label: "accept", state: "pending" as const, progress: { completed: 4, total: 4 }, gate: true as const }],
  list: { label: "FOUND", head: "1 deferred", progress: { completed: 3, total: 5 }, items: [{ state: "done" as const, text: "Retry after unknown delivery showed twice" },
    { state: "done" as const, text: "Lost history cursor on empty session" }, { state: "active" as const, text: "Parser stall on long backtick runs" },
    { state: "pending" as const, text: "Failed read dropped loaded history" }, { state: "skipped" as const, text: "Login in a link: deferred" }], before: 0, after: 0 } };
const reflectLens = { doing: "STRUCTURE.md: Markdown safety rule",
  stages: [{ label: "review", state: "done" as const }, { label: "update", state: "active" as const, progress: { completed: 2, total: 4 } }],
  list: { label: "CANDS", head: "1 needs you · 1 no action", progress: { completed: 2, total: 4 }, items: [{ state: "done" as const, text: "STRUCTURE.md: transcript source" },
    { state: "active" as const, text: "STRUCTURE.md: Markdown safety rule" }, { state: "attention" as const, text: "New ticket: keyboard dock check" },
    { state: "skipped" as const, text: "Retry wording: no change" }], before: 0, after: 0 } };

test("Review and Reflect lenses render their item lists at 120 and 160 columns", () => {
  const reviewing = session("reviewing", { title: "Review lenses", workflow: panelWorkflow(2, { activity: { id: "fixing-review-findings", label: "Fixing findings", pass: 2 }, lens: reviewLens }) });
  const reflecting = session("reflecting", { title: "Reflect lenses", workflow: panelWorkflow(3, { activity: { id: "updating-guidance", label: "Updating guidance" }, lens: reflectLens }) });
  for (const width of [120, 160]) {
    const review = cardText(render([reviewing, reflecting], { width, selectedId: "reviewing" }));
    assert.ok(review.some((line) => /^ *DOING {4}Parser stall on long backtick runs$/.test(line)), review.join("\n"));
    assert.ok(review.some((line) => /^ *WHERE {4}PL✓ EX✓ RV◉ RF· CM·$/.test(line)), review.join("\n"));
    // The settled count sits on the fix node, the pass after it, and the criteria on the gate.
    assert.ok(review.some((line) => /^ *REVIEW {3}✓ review {2}◉ fix 3\/5 pass 2 {2}◇ accept 4\/4$/.test(line)), review.join("\n"));
    // One meter cell per finding, in the order of the rows under it.
    assert.deepEqual(field(review, "FOUND").map((line) => line.trim()), ["FOUND    ▰▰▰▱▰ 3/5  1 deferred", "✓ Retry after unknown delivery showed twice",
      "✓ Lost history cursor on empty session", "◉ Parser stall on long backtick runs", "· Failed read dropped loaded history", "– Login in a link: deferred"]);

    const reflect = cardText(render([reviewing, reflecting], { width, selectedId: "reflecting" }));
    assert.ok(reflect.some((line) => /^ *DOING {4}STRUCTURE\.md: Markdown safety rule$/.test(line)), reflect.join("\n"));
    assert.ok(reflect.some((line) => /^ *WHERE {4}PL✓ EX✓ RV✓ RF◉ CM·$/.test(line)), reflect.join("\n"));
    assert.ok(reflect.some((line) => /^ *REFLECT {2}✓ review {2}◉ update 2\/4$/.test(line)), reflect.join("\n"));
    assert.deepEqual(field(reflect, "CANDS").map((line) => line.trim()), ["CANDS    ▰▰▰▰ 2/4  1 needs you · 1 no action", "✓ STRUCTURE.md: transcript source",
      "◉ STRUCTURE.md: Markdown safety rule", "! New ticket: keyboard dock check", "– Retry wording: no change"]);
  }
});

test("without color the LCD keeps labels above values and selection keeps its stripe and keys", () => {
  process.env.NO_COLOR = "1";
  try {
    const layout = render(panelFleet, { width: 120 });
    const card = cardText(layout);
    assert.ok(card.some((line) => /WHERE {4}PL✓ EX◉ RV· RF· CM· {2}▰{8} 19\/19/.test(line)), card.join("\n"));
    assert.ok(card.some((line) => /EXECUTE {2}✓ 1 {2}✓ 2 {2}✓ 3 {2}✓ 4 {2}✓ 5$/.test(line)), card.join("\n"));
    assert.ok(card.some((line) => line.includes("Open in Pi")));
    // The roster row carries the stripe; the side pane has none.
    assert.ok(moduleLines(layout, "picked").every((line) => line.startsWith("▌")), moduleLines(layout, "picked").join("\n"));
    assert.ok(!card.some((line) => line.includes("▌")));
    const docked = dockLines(render(panelFleet, { width: 80 }));
    assert.ok(docked.length && docked.every((line) => line.startsWith("▌")), docked.join("\n"));
    assert.ok(docked.some((line) => line.includes("Open in Pi")));
  } finally {
    delete process.env.NO_COLOR;
  }
});

test("the header fleet meter draws one cell per agent by tier, and each group is its tier chip", () => {
  const layout = render(panelFleet, { width: 120 });
  const header = stripAnsi(layout.lines[0]!);
  assert.match(header, /FLEET .* ● × ◐◐ · {2}5 sessions$/);
  for (const chip of layout.tierChips) {
    const text = header.slice(chip.x - 1, chip.x - 1 + chip.width);
    assert.equal(text, { "needs-you": "●", health: "×", active: "◐◐", quiet: "·" }[chip.tier as string], chip.tier);
  }
  assert.deepEqual(layout.tierChips.map((chip) => chip.tier), ["needs-you", "health", "active", "quiet"]);
  assert.ok(layout.lines[0]!.includes(styleToken(mocha, "warning", "●")));
  assert.ok(layout.lines[0]!.includes(styleToken(mocha, "error", "×")));
});

test("the fleet meter shortens large groups, then everything, before dropping tiers", () => {
  const many = Array.from({ length: 14 }, (_, index) => session(`q${index}`, { status: "idle", acknowledgedAt: NOW, title: `Quiet ${index}` }));
  const sessions = [...panelFleet, ...many];
  assert.match(stripAnsi(render(sessions, { width: 120 }).lines[0]!), /● × ◐◐ ·15 {2}19 sessions$/);
  assert.match(stripAnsi(render(sessions, { width: 30 }).lines[0]!), /FLEET +1 1 2 15 {2}19 sessions$|FLEET +.*19 sessions$/);
  for (const width of [230, 120, 80, 46, 30]) {
    const layout = render(sessions, { width });
    const header = stripAnsi(layout.lines[0]!);
    for (const chip of layout.tierChips) assert.ok(header.slice(chip.x - 1, chip.x - 1 + chip.width).trim().length === chip.width, `${width} ${chip.tier}`);
  }
});

test("crowded modules allocate list details independently of selection", () => {
  const sessions = Array.from({ length: 8 }, (_, index) => session(`s${index}`, {
    workflow: { ...workflow, activity: { id: "work", label: "Working on tests" } },
  }));
  const positions = (selectedId: string) => {
    const layout = render(sessions, { selectedId, width: 120, height: 28 });
    return sessions.map(({ id }) => layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id));
  };
  const first = positions("s0");
  assert.ok(first.every((row) => row >= 0), "every title fits");
  for (const { id } of sessions) assert.deepEqual(positions(id), first, id);
});

test("over-wide workflow readouts retain the current step in the list and dock", () => {
  const steps = Array.from({ length: 10 }, (_, index) => ({ id: `step${index}`, short: `STEP00${index}`, label: `Step ${index}` }));
  const selected = session("long", { workflow: { ...workflow, steps, activeIndex: 9 } });
  for (const width of [80, 100, 120]) {
    const layout = render([selected], { width });
    assert.match(moduleLines(layout, "long")[1]!, /STEP 9 +◉/);
    const card = width < 100 ? dockLines(layout) : paneLines(layout)!;
    assert.match(card.join("\n"), /STEP009/, `${width}: ${card.join("\n")}`);
  }
});

const act = (tool: string, detail: string, ago: number) => ({ tool, detail, at: NOW - ago * 1_000 });
const checklist = ["Sketch roster rows", "Pick status precedence", "Add the heartbeat activity", "Roster rows show one status line",
  "Publish live tool calls in the heartbeat", "Render the detail pane beside the roster", "Show the plan checklist",
  "Keep Answer and Reply inside the pane", "Cap the agent message", "Check every width"].map((text, index) => ({ done: index < 5, text }));
const missionLens = {
  doing: "Render the detail pane beside the roster", stages: phases(4, 1), progress: { completed: 8, total: 17, unit: "tasks" },
  list: { label: "PLAN", head: "Roster and detail pane", before: 3, after: 4,
    items: checklist.map((task, index) => ({ state: task.done ? "done" as const : index === 5 ? "active" as const : "pending" as const, text: task.text })) },
};
const progress = { goal: "Build the detail pane", updatedAt: NOW };
/** A running agent executing its plan: workflow activity, a live tool call, four finished calls and a goal. */
const mission = session("mission", {
  title: "Mission control",
  workflow: panelWorkflow(1, { lens: missionLens }),
  context: { version: 1, updatedAt: NOW, ticket: { id: "fleet-design-004", subtitle: "Two-pane mission control" }, progress },
  activity: {
    current: act("bash", "npm run typecheck", 3),
    recent: [act("edit", "src/tui/layout.ts", 21), act("read", "src/tui/render-model.ts", 48), act("bash", "node --test dist/test/x.test.js", 95), act("edit", "src/core/heartbeat.ts", 160)],
  },
});
const critic = session("critic", { kind: "subagent", parentId: "mission", agentName: "code-critic", taskPreview: "Review layout changes" });
const missionFleet = [mission, critic, ...panelFleet];
const said = "Roster rows are in. Each agent shows **one status line**.";
const longSaid = Array.from({ length: 30 }, (_, index) => `Line ${index + 1} of the agent message.`).join("\n");
const replyPanel = { kind: "reply" as const, body: ["Reply to Mission control", { value: "Keep the checklist short", cursor: 24 }], keyLine: "Enter Send · Tab Steer · Esc Close", offset: 0 };

/** Card lines from a label to the next label (or the end), with the label's own row first. */
function field(card: string[], label: string): string[] {
  const start = card.findIndex((line) => new RegExp(`^ *${label}\\b`).test(line));
  if (start < 0) return [];
  const end = card.findIndex((line, index) => index > start && (/^ *[A-Z]{3,7}\b/.test(line) || !line.trim() || /^ *Enter /.test(line)));
  return card.slice(start, end < 0 ? undefined : end);
}

test("moving the selection never moves list rows or the footer: the card sits beside the roster at 100+, below it otherwise", () => {
  // Windows tall enough for the whole list; a longer list still scrolls to keep the selection visible.
  for (const [width, height] of [[130, 40], [120, 40], [80, 40], [46, 46]] as const) {
    const positions = (input: Partial<BuildRenderModelInput>) => {
      const layout = render(missionFleet, { width, height, selectedMessage: said, ...input });
      const roster = rosterPlain(layout);
      // The roster ends at the footer beside a side pane, or at the dock rule below 100 columns.
      const end = sidePane(layout) ? layout.footerRow! : dockStart(layout) - 1;
      return {
        // Every roster row keeps its target and its text; selection adds only the stripe and the live spinner.
        rows: Array.from({ length: end }, (_, index) => {
          const target = layout.rowTargets[index];
          return `${target?.kind ?? ""}:${target && "id" in target ? target.id : ""}:${roster[index]!.replace(/^▌/u, " ").replace(/[\u2800-\u28ff]/gu, "●")}`;
        }),
        footer: layout.footerRow,
        layout,
      };
    };
    const first = positions({ selectedId: "mission" });
    assert.ok(first.footer !== undefined && first.rows.length > 10, `${width}x${height}`);
    for (const selectedId of ["asking", "working", "failing", "resting", "picked"]) {
      const next = positions({ selectedId });
      assert.equal(next.footer, first.footer, `${width}x${height} ${selectedId}`);
      assert.deepEqual(next.rows, first.rows, `${width}x${height} ${selectedId}`);
    }
    assert.deepEqual(positions({ selectedSection: "quiet" }).footer, first.footer, "a header selection keeps the card's rows");
    if (width >= 100) {
      assert.ok(sidePane(first.layout), `${width}: side pane`);
      assert.equal(dockStart(first.layout), -1, `${width}: no dock rule`);
      assert.match(paneLines(first.layout)![0]!, /Mission control/);
    } else {
      assert.ok(!sidePane(first.layout));
      assert.match(stripAnsi(first.layout.lines[dockStart(first.layout)]!), /Mission control/);
    }
  }
});

test("requests and faults override workflow labels; notes and tool calls share DOING outside a workflow", () => {
  const lens = { doing: "Render the detail pane", progress: { completed: 8, total: 17 } };
  const busy = { workflow: panelWorkflow(1, { activity: { id: "build", label: "building the pane" } }), activity: { current: act("bash", "npm run typecheck", 3) } };
  const lensed = { ...busy, workflow: panelWorkflow(1, { lens }) };
  const stepped = { ...busy, workflow: panelWorkflow(1, { lens: { ...lens, stages: phases(4, 1) } }) };
  const withProgress = { context: { version: 1 as const, updatedAt: NOW, progress } };
  const child = (parentId: string) => session(`${parentId}-child`, { kind: "subagent", parentId, agentName: "scout", taskPreview: "Find tile loaders" });
  const cases: { row: RuntimeSession; children?: RuntimeSession[]; label: string; text: RegExp; tone: string; value?: "text" | "muted" }[] = [
    { row: session("ask", { ...lensed, status: "waiting", context: { version: 1, updatedAt: NOW, progress, attention: { kind: "question", requestId: "q", text: "Ship it today?" } } }), children: [child("ask")], label: "ASK", text: /Ship it today\?/, tone: "warning" },
    { row: session("rdy", { ...lensed, status: "idle", context: { version: 1, updatedAt: NOW, progress, attention: { kind: "ready", requestId: "r", text: "Ready for review" } } }), label: "READY", text: /Ready for review/, tone: "warning" },
    { row: session("blk", { ...lensed, status: "waiting", context: { version: 1, updatedAt: NOW, progress, attention: { kind: "blocked", requestId: "b", text: "Needs a token" } } }), label: "BLOCKED", text: /Needs a token/, tone: "warning" },
    { row: session("err", { ...lensed, ...withProgress, status: "error", error: "pi exited 1" }), children: [child("err")], label: "ERROR", text: /pi exited 1/, tone: "error" },
    // The step's nodes outrank the DOING sentence and carry their own counts, so no meter joins them.
    { row: session("step", { ...stepped, ...withProgress }), children: [child("step")], label: "EXECUTE", text: /EXECUTE {2}✓ ◉ 2 ··$/, tone: "accent" },
    { row: session("doing", { ...lensed, ...withProgress }), children: [child("doing")], label: "EXECUTE", text: /Render the detail pane .* ▰{4}▱{4} 8\/17$/, tone: "accent" },
    { row: session("paused", { ...lensed, ...withProgress, status: "idle" }), children: [child("paused")], label: "WAITING", text: /for scout · Find tile/, tone: "muted" },
    { row: session("executing", { ...busy, ...withProgress }), label: "EXECUTE", text: /bash {5}npm run typecheck/, tone: "accent" },
    { row: session("tool", { activity: busy.activity }), children: [child("tool")], label: "DOING", text: /bash {5}npm run typecheck/, tone: "success", value: "text" },
    // Between two calls the last one is named so, and nothing about it looks live; a step keeps its name.
    { row: session("last", { activity: { recent: [act("bash", "npm run typecheck", 3)] } }), label: "LAST", text: /bash {5}npm run typecheck/, tone: "muted", value: "muted" },
    { row: session("steplast", { ...busy, activity: { recent: [act("bash", "npm run typecheck", 3)] } }), label: "EXECUTE", text: /bash {5}npm run typecheck/, tone: "accent", value: "muted" },
    { row: session("note", { lens }), label: "DOING", text: /Render the detail pane/, tone: "success" },
    { row: session("sub", { status: "idle" }), children: [child("sub")], label: "WAITING", text: /for scout · Find tile loaders/, tone: "muted" },
  ];
  for (const item of cases) {
    const layout = render([session("selected", { status: "idle" }), item.row, ...(item.children ?? [])], { width: 80 });
    const lines = moduleLines(layout, item.row.id);
    if (item.row.context?.attention) {
      assert.equal(lines.length, 2);
      assert.match(lines[0]!, item.text);
      assert.equal(lines[1]!.trim(), "panel · " + item.row.title);
      continue;
    }
    assert.equal(lines.length, 2, `${item.row.id}:\n${lines.join("\n")}`);
    assert.match(lines[1]!, new RegExp(`^ +${item.label} +`), item.row.id);
    assert.match(lines[1]!, item.text, item.row.id);
    const raw = rosterRaw(layout)[layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === item.row.id) + 1]!;
    const label = styleToken(mocha, item.tone as "success" | "accent" | "warning" | "error" | "muted", item.label);
    if (item.value) assert.ok(raw.includes(styleToken(mocha, item.value, "bash    ")), `${item.row.id}: the call is not ${item.value}: ${JSON.stringify(raw)}`);
    assert.ok(raw.includes(label), `${item.row.id}: ${item.label} is not ${item.tone}: ${JSON.stringify(raw)}`);
  }
  // A workflow activity can supply the value when there is no other lead.
  const quiet = moduleLines(render([session("selected"), session("plain", { status: "idle", workflow: panelWorkflow(1, { activity: { id: "a", label: "building the pane" } }) })], { width: 80 }), "plain");
  assert.equal(quiet.length, 1);
  assert.doesNotMatch(quiet[0]!, / EX\b/);
});

test("workflow steps stay off titles even when a request, fault or short window hides the status", () => {
  const nodes = [{ label: "Types", state: "done" as const, progress: { completed: 4, total: 4 } }, { label: "Render", state: "active" as const, progress: { completed: 3, total: 7 } },
    { label: "Docs", state: "pending" as const }, { label: "accept", state: "pending" as const, progress: { completed: 0, total: 5 }, gate: true as const }];
  const stepped = (id: string, extra: Partial<RuntimeSession> = {}, workflowExtra: Record<string, unknown> = {}) =>
    session(id, { title: `Agent ${id}`, lastActivityAt: NOW - 600_000, workflow: panelWorkflow(1, { lens: { doing: "Fit the row", stages: nodes, progress: { completed: 13, total: 21 } }, ...workflowExtra }), ...extra });
  const title = (layout: ReturnType<typeof render>, id: string) => moduleLines(layout, id)[0]!;
  for (const width of [130, 80]) {
    const layout = render([session("selected", { status: "idle" }), stepped("a")], { width });
    const [head, status] = moduleLines(layout, "a");
    // Beside the card the list is 50 cells: the compact stepper fits it, with no meter at the right edge.
    assert.match(status!, /^ +EXECUTE {2}✓ ◉ Render 3\/7 · ◇ 0\/5$/, `${width}: ${status}`);
    assert.match(head!, /panel · Agent a +10m$/, `${width}: ${head}`);
    assert.doesNotMatch(head!, /EX/, `${width}: ${head}`);
  }
  // A request or a fault takes the status line, so the title names the step again.
  const asking = stepped("ask", { status: "waiting", context: { version: 1, updatedAt: NOW, attention: { kind: "question", requestId: "q", text: "Ship it?" } } });
  const failing = stepped("err", { status: "error", error: "pi exited 1" });
  const interrupted = render([session("selected", { status: "idle" }), asking, failing], { width: 130 });
  assert.match(title(interrupted, "ask"), /Ship it\?$/);
  assert.match(moduleLines(interrupted, "ask")[1]!, /^ +panel · Agent ask/);
  assert.doesNotMatch(title(interrupted, "err"), / EX +10m$/);
  // An active mode is not the step: it stays beside a stepper line.
  const focused = render([session("selected", { status: "idle" }), stepped("foc", {}, { activeMode: { id: "focus", short: "FOC" } })], { width: 130 });
  assert.match(title(focused, "foc"), / FOC +10m$/);
  assert.match(moduleLines(focused, "foc")[1]!, /^ +EXECUTE {2}/);
  // A window too short for every status line drops some of them; each title that lost its stepper names its step.
  const fleet = [session("selected", { status: "idle" }), ...["a", "b", "c", "d", "e", "f"].map((id) => stepped(id))];
  const seen = { with: 0, without: 0 };
  for (let height = 9; height <= 24; height += 1) {
    const layout = render(fleet, { width: 130, height });
    for (const id of ["a", "b", "c", "d", "e", "f"]) {
      const at = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
      if (at < 0) continue;
      const lines = moduleLines(layout, id);
      const hasStepper = lines.slice(1).some((line) => /^ +EXECUTE {2}/.test(line));
      assert.doesNotMatch(lines[0]!, / EX +10m$/, `height ${height}, ${id}:\n${rosterPlain(layout).join("\n")}`);
      seen[hasStepper ? "with" : "without"] += 1;
    }
  }
  assert.ok(seen.with > 0 && seen.without > 0, JSON.stringify(seen));
  // One-line rows (the short docked list) never had a stepper line.
  const short = render(fleet, { width: 80, height: 14, selectedId: "selected" });
  assert.doesNotMatch(title(short, "f"), / EX +10m$/, rosterPlain(short).join("\n"));
  assert.equal(moduleLines(short, "f").length, 1);
});

test("legacy progress cannot displace the live tool or add fields beside the goal", () => {
  const progress = { goal: "Assess card summaries", done: "Read the lens producer", next: "Compare the card fields", updatedAt: NOW };
  const row = session("tool", { activity: { current: act("read", "src/tui/layout.ts", 3) }, context: { version: 1, updatedAt: NOW, progress } });
  const layout = render([row], { width: 130, selectedId: row.id });
  assert.match(moduleLines(layout, row.id)[1]!, /DOING {4}read +src\/tui\/layout\.ts$/);
  const card = cardText(layout).join("\n");
  assert.match(card, /GOAL +Assess card summaries/);
  assert.match(card, /NOW +3s +read +src\/tui\/layout\.ts/);
  assert.doesNotMatch(card, /DONE|NEXT|Read the lens|Compare the card|WHERE|explore|change|verify/);
});

test("a long step name is cut to the label column, and a stepper replaces a lens summary", () => {
  const long = session("long", { title: "Long step", workflow: { activeIndex: 0, updatedAt: NOW, steps: [{ id: "x", short: "QA", label: "Quality assurance" }],
    lens: { stages: [{ label: "smoke", state: "active", progress: { completed: 1, total: 3 } }, { label: "accept", state: "pending", progress: { completed: 0, total: 2 }, gate: true }], summary: "phase 2/3 · Smoke", progress: { completed: 4, total: 9 } } } });
  for (const width of [130, 80]) {
    const row = moduleLines(render([session("selected", { status: "idle" }), long], { width }), "long")[1]!;
    assert.match(row, /^ +QUALIT… {2}◉ smoke 1\/3 ◇ 0\/2$/, `${width}: ${row}`);
    const card = cardText(render([long], { width, selectedId: "long" }));
    assert.ok(card.some((line) => /^\W*QUALIT… {2}◉ smoke 1\/3 {2}◇ accept 0\/2$/.test(line)), card.join("\n"));
    // The nodes say what the old phase summary said; a lens without a stepper keeps its summary.
    assert.ok(card.some((line) => /WHERE {4}QA◉ {2}▰{4}▱{4} 4\/9$/.test(line)), card.join("\n"));
    assert.ok(!card.some((line) => line.includes("phase 2/3")), card.join("\n"));
  }
});

test("a stepper takes the whole status line; a lens without nodes carries its progress at the right edge", () => {
  for (const width of [130, 80]) {
    const line = moduleLines(render(missionFleet, { width, selectedId: "picked" }), "mission")[1]!;
    assert.match(line, /^ +EXECUTE {2}✓ ◉ 2 ··$/, `${width}: ${line}`);
  }
  const flat = { ...mission, workflow: panelWorkflow(1, { lens: { ...missionLens, stages: undefined } }) };
  const flatFleet = [flat, critic, ...panelFleet];
  for (const width of [130, 80]) {
    const line = moduleLines(render(flatFleet, { width, selectedId: "picked" }), "mission")[1]!;
    assert.match(line, /^ +EXECUTE {2}Render the detail pa.* {2}▰{4}▱{4} 8\/17$/, `${width}: ${line}`);
  }
  const narrow = moduleLines(render(flatFleet, { width: 40, selectedId: "picked" }), "mission")[1]!;
  assert.match(narrow, /EXECUTE .* 8\/17$/);
  assert.doesNotMatch(narrow, /▰/);
  // A fault takes the line and its meter; a finished step publishes no lens.
  const failed = moduleLines(render([picked, { ...flat, status: "error", error: "boom" }], { width: 80 }), "mission");
  assert.ok(!failed.some((line) => /8\/17|EXECUTE/.test(line)), failed.join("\n"));
  const complete = { ...mission, workflow: { ...mission.workflow!, currentStepComplete: true, lens: undefined } };
  const finished = moduleLines(render([picked, complete], { width: 80 }), "mission");
  assert.doesNotMatch(finished.join("\n"), /8\/17/);
  assert.match(finished[1]!, /EXECUTE +✓/);
});

test("the side pane orders the card's fields and windows the PLAN checklist around the current task", () => {
  const layout = render(missionFleet, { width: 130, height: 60, selectedId: "mission", selectedMessage: said });
  const pane = paneLines(layout)!;
  const card = pane.filter((line) => line.trim());
  assert.match(card[0]!, /▸ .* panel · Mission control ↳1/);
  assert.match(card[1]!, /^ +hub-repo$/);
  assert.match(card[2]!, /^ +Two-pane mission control$/);
  // The message leads, then position: the rail, the step's nodes, the producer's DOING.
  const order = ["AGENT", "WHERE", "EXECUTE", "DOING", "PLAN", "NOW", "SUB", "Enter Open in Pi"]
    .map((label) => card.findIndex((line) => new RegExp(`^ *${label}`).test(line)));
  assert.ok(order.every((index) => index > 2), `${order.join(",")}\n${card.join("\n")}`);
  assert.deepEqual([...order].sort((left, right) => left - right), order, card.join("\n"));
  assert.ok(!card.some((line) => /^ *(DONE|NEXT)\b/.test(line)), card.join("\n"));
  assert.match(card[order[1]!]!, /WHERE {4}PL✓ EX◉ RV· RF· CM· {2}▰{4}▱{4} 8\/17$/);
  assert.match(card[order[2]!]!, /EXECUTE {2}✓ 1 {2}◉ 2 {2}· 3 {2}· 4$/);
  assert.ok(!card.some((line) => /^ *LOG\b/.test(line)), card.join("\n"));
  // Blank rows separate message, position, the list and activity.
  for (const label of ["AGENT", "WHERE", "PLAN", "NOW"]) {
    const index = pane.findIndex((line) => new RegExp(`^ *${label}\\b`).test(line));
    assert.equal(pane[index - 1]!.trim(), "", `${label} follows a blank row`);
  }
  // Two tasks before the current one, then pending tasks up to seven; the producer's and the window's skips are counted.
  assert.deepEqual(field(card, "PLAN").map((line) => line.trim()), [
    "PLAN     Roster and detail pane",
    "✓ 6 earlier",
    "✓ Roster rows show one status line",
    "✓ Publish live tool calls in the heartbeat",
    "◉ Render the detail pane beside the roster",
    "· Show the plan checklist",
    "· Keep Answer and Reply inside the pane",
    "· Cap the agent message",
    "· Check every width",
    "· 4 more",
  ]);
  const raw = layout.lines.map((line) => line.slice(line.lastIndexOf("│")));
  const current = raw.find((line) => stripAnsi(line).includes("◉ Render the detail pane"))!;
  assert.ok(current.includes(styleToken(mocha, "accent", "◉")), JSON.stringify(current));
  assert.ok(current.includes("\u001b[1m"), "the current task is bold");
  assert.ok(raw.find((line) => stripAnsi(line).includes("✓ Roster rows show"))!.includes(styleToken(mocha, "muted", "✓")));
  // The docked card keeps the phase and the current task only.
  const docked = dockLines(render(missionFleet, { width: 80, height: 40, selectedId: "mission" }));
  const plan = field(docked.map((line) => line.replace(/^▌/u, " ")), "PLAN").map((line) => line.trim());
  assert.deepEqual(plan, ["PLAN     Roster and detail pane", "◉ Render the detail pane beside the roster"]);
  assert.ok(!docked.some((line) => /earlier|more$/.test(line.trim())), docked.join("\n"));
});

test("the card's NOW shows the live call and RECENT the three newest finished ones; Details lists only the rest", () => {
  const activityMission = { ...mission, workflow: { ...mission.workflow!, activity: { id: "build", label: "building the pane" } } };
  const fleetWith = [activityMission, critic, ...panelFleet];
  const card = cardText(render(fleetWith, { width: 130, height: 60, selectedId: "mission" }));
  assert.deepEqual(field(card, "NOW").map((line) => line.trim().replace(/ {2,}/gu, "  ")), [
    "NOW  3s  bash  npm run typecheck",
  ]);
  assert.ok(!card.some((line) => line.includes("building the pane")), card.join("\n"));
  // RECENT follows NOW, muted, with each call's age in the same column as NOW's.
  const recent = field(card, "RECENT");
  assert.equal(card.findIndex((line) => /^ *RECENT\b/.test(line)), card.findIndex((line) => /^ *NOW\b/.test(line)) + 1, card.join("\n"));
  assert.deepEqual(recent.map((line) => line.trim().replace(/ {2,}/gu, "  ")), [
    "RECENT  21s edit  src/tui/layout.ts",
    "48s read  src/tui/render-model.ts",
    "1m  bash  node --test dist/test/x.test.js",
  ]);
  assert.equal(new Set([...field(card, "NOW"), ...recent].map((line) => line.search(/bash|edit|read/))).size, 1, card.join("\n"));
  const raw = render(fleetWith, { width: 130, height: 60, selectedId: "mission" }).lines.find((line) => stripAnsi(line).includes("src/tui/layout.ts"))!;
  assert.ok(!raw.includes(tone("success")), "a finished call is never drawn in the live tone");
  assert.ok(!card.some((line) => /heartbeat\.ts|^ *LOG\b/.test(line)), card.join("\n"));
  // `i` Details lists only the finished calls the card leaves out, so each call is in one place.
  const details = cardText(render(fleetWith, { width: 130, height: 60, selectedId: "mission", workspaceEvidenceVisible: true }));
  // Details adds to the card: it does not repeat the stepper, the count or DOING the card already shows.
  for (const once of [/✓ 1 {2}◉ 2/, /8\/17/]) assert.equal(details.filter((line) => once.test(line)).length, 1, `${once}\n${details.join("\n")}`);
  // DOING and its own row in the list: the task text shows twice, not a third time.
  assert.equal(details.filter((line) => /Render the detail pane beside the roster$/.test(line)).length, 2, details.join("\n"));
  assert.ok(details.findIndex((line) => /^ *LOG\b/.test(line)) > details.findIndex((line) => line.includes("LIVE DETAILS")), details.join("\n"));
  assert.deepEqual(field(details, "LOG").map((line) => line.trim().replace(/ {2,}/gu, "  ")), ["LOG  2m  edit  src/core/heartbeat.ts"]);
  for (const call of ["layout.ts", "render-model.ts", "x.test.js", "heartbeat.ts"]) assert.equal(details.filter((line) => line.includes(call)).length, 1, `${call}\n${details.join("\n")}`);
  assert.ok(!cardText(render([{ ...mission, activity: undefined }, ...panelFleet], { width: 130, height: 60, selectedId: "mission", workspaceEvidenceVisible: true })).some((line) => /^ *(LOG|RECENT)\b/.test(line)));
  // Below 100 columns the docked strip is already full: RECENT takes no row from it, and closed Details shows no call.
  const docked = dockLines(render(fleetWith, { width: 80, height: 60, selectedId: "mission" }));
  assert.ok(!docked.some((line) => /RECENT|layout\.ts/.test(line)), docked.join("\n"));
  // Open Details grows the dock: RECENT shows when it fits, and each call is in one place.
  const dockDetails = dockLines(render(fleetWith, { width: 80, height: 60, selectedId: "mission", workspaceEvidenceVisible: true })).map((line) => line.replace(/^▌/u, " "));
  assert.equal(field(dockDetails, "RECENT").length, 3, dockDetails.join("\n"));
  for (const call of ["layout.ts", "render-model.ts", "x.test.js", "heartbeat.ts"]) assert.equal(dockDetails.filter((line) => line.includes(call)).length, 1, `${call}\n${dockDetails.join("\n")}`);
  for (const height of [24, 30, 36, 44]) {
    const pane = cardText(render(fleetWith, { width: 130, height, selectedId: "mission" }));
    const without = cardText(render([{ ...activityMission, activity: { current: activityMission.activity!.current } }, critic, ...panelFleet], { width: 130, height, selectedId: "mission" }));
    // Every row the card shows without finished calls is still there with them.
    for (const line of without.filter((line) => !/Enter Open in Pi/.test(line))) assert.ok(pane.includes(line), `${height}: ${line}\n${pane.join("\n")}`);
  }
  // A question leads: RECENT waits in Details, as on the web.
  const asking = { ...mission, status: "waiting" as const, context: { ...mission.context!, attention: { kind: "question" as const, requestId: "q", text: "Seven rows?" } } };
  const asked = cardText(render([asking, critic, ...panelFleet], { width: 130, height: 60, selectedId: "mission" }));
  assert.ok(!asked.some((line) => /^ *RECENT\b/.test(line)), asked.join("\n"));
  // After the turn the finished calls stay, with their ages; a session that is not running shows no live call.
  const idle = cardText(render([{ ...mission, status: "idle" }, ...panelFleet], { width: 130, height: 60 }));
  assert.ok(!idle.some((line) => line.includes("npm run typecheck")), idle.join("\n"));
  assert.equal(field(idle, "RECENT").length, 3, idle.join("\n"));
});

test("the card shows your last prompt as YOU between GOAL and the work, only in spare rows, and never as a repeat", () => {
  const goalMission = { ...mission, context: { version: 1 as const, updatedAt: NOW, progress: { goal: "Ship the pane", updatedAt: NOW } } };
  const long = "Move the detail pane beside the roster and keep the list as it is. ".repeat(4).trim();
  const card = (input: Partial<BuildRenderModelInput> = {}, row: RuntimeSession = goalMission) => cardText(render([row, critic, ...panelFleet], { width: 130, height: 60, selectedId: "mission", selectedPrompt: long, ...input }));
  const at = (lines: string[], label: string) => lines.findIndex((line) => new RegExp(`^ *${label}\\b`).test(line));
  const full = card();
  assert.ok(at(full, "GOAL") >= 0 && at(full, "YOU") > at(full, "GOAL") && at(full, "NOW") > at(full, "YOU"), full.join("\n"));
  assert.equal(field(full, "YOU").length, 2, full.join("\n"));
  assert.match(field(full, "YOU")[1]!, /…$/);
  for (const width of [130, 200, 260]) assert.ok(at(card({ width }), "YOU") >= 0, `${width}`);
  // A repeat of the goal, the title or a request, apart from case, spacing and closing marks, is left out.
  for (const selectedPrompt of ["ship  the pane.", `${mission.title.toUpperCase()}!`]) assert.equal(at(card({ selectedPrompt }), "YOU"), -1, selectedPrompt);
  const asking = { ...goalMission, status: "waiting" as const, context: { ...goalMission.context, attention: { kind: "question" as const, requestId: "q", text: "Seven rows?" } } };
  assert.equal(at(card({ selectedPrompt: "Seven rows?" }, asking), "YOU"), -1);
  const asked = card({}, asking);
  assert.ok(at(asked, "YOU") > asked.findIndex((line) => line.includes("Seven rows?")), asked.join("\n"));
  // Only a long message gives rows for it, down to four: any other row a window shows without it stays.
  const message = (line: string) => /Each agent|reports here|more lines? · C/.test(line);
  const said = "Each agent reports here. ".repeat(30);
  for (const width of [80, 130]) for (let height = 12; height <= 60; height += 3) for (const row of [goalMission, asking]) {
    const input = { width, height, selectedMessage: said };
    const without = card({ ...input, selectedPrompt: undefined }, row).filter((line) => line.trim() && !/^ *(?:\d|RECENT)/.test(line));
    const shown = card(input, row);
    for (const line of without) assert.ok(shown.includes(line) || message(line) || /edit|read|bash/.test(line), `${width}x${height}: ${line}\n${shown.join("\n")}`);
  }
  assert.equal(at(card({ cardPanel: replyPanel }), "YOU"), -1, "a reply is open");
  const unheard = { ...mission, id: "unheard", status: "idle" as const, workflow: undefined, lens: undefined, activity: undefined, context: undefined };
  assert.match(card({ selectedId: "unheard" }, unheard).join("\n"), /nothing reported yet[\s\S]*YOU/, "the prompt never replaces the quiet line");
  // Beside the list with few rows: without finished calls, the card with the prompt is the card without it plus the prompt.
  // The card beside the list at its narrowest and at its step to two columns, from too short to roomy.
  for (const width of [100, 149, 150]) for (const height of [8, 12, 16, 20, 30]) for (const row of [goalMission, asking]) {
    const quiet = { ...row, activity: { current: row.activity!.current } };
    for (const selectedMessage of [said, "Short.", undefined]) {
      const input = { width, height, selectedMessage };
      const without = card({ ...input, selectedPrompt: undefined }, quiet);
      const shown = card(input, quiet);
      const start = at(shown, "YOU");
      const others = (lines: string[]) => lines.filter((line) => !message(line));
      assert.deepEqual(others(start < 0 ? shown : [...shown.slice(0, start), ...shown.slice(start + 2)]), others(without), `${width}x${height}`);
      if (start >= 0 && without.filter(message).length > 4) assert.ok(shown.filter(message).length >= 4, `${width}x${height}\n${shown.join("\n")}`);
    }
    assert.equal(at(card({ width, height, cardPanel: replyPanel }, quiet), "YOU"), -1);
  }
});

test("a running compaction takes the row and NOW, and nothing says it once it ends", () => {
  const compacting = (phase: "running" | "done") => ({ ...mission, workflow: undefined, lens: undefined, activity: { compaction: { phase, at: NOW } } });
  const live = render([compacting("running"), ...panelFleet], { width: 130, height: 60, selectedId: "mission" });
  assert.match(cardText(live).join("\n"), /NOW +Compacting…/);
  assert.match(rosterPlain(live).join("\n"), /DOING +Compacting…/);
  assert.doesNotMatch(render([compacting("done"), ...panelFleet], { width: 130, height: 60, selectedId: "mission" }).lines.join("\n"), /Compact/);
});

test("RECENT follows the message and never takes a row from it, with Details open or closed", () => {
  const resting = { ...mission, status: "idle" as const, activity: { recent: mission.activity!.recent } };
  for (const details of [false, true]) {
    const card = cardText(render([resting, ...panelFleet], { width: 130, height: 60, selectedId: "mission", selectedMessage: said, workspaceEvidenceVisible: details }));
    const saidAt = card.findIndex((line) => /^ *AGENT /.test(line));
    const recentAt = card.findIndex((line) => /^ *RECENT\b/.test(line));
    assert.ok(saidAt > 0 && recentAt > saidAt, card.join("\n"));
  }
  for (const [width, height] of [[100, 16], [130, 16], [150, 16], [210, 16]]) for (const details of [false, true]) {
    const sessions = [{ ...resting, status: "running" as const, activity: mission.activity }, critic, ...panelFleet];
    const withCalls = cardText(render(sessions, { width, height, selectedId: "mission", selectedMessage: longSaid, workspaceEvidenceVisible: details }));
    const withoutCalls = cardText(render([{ ...sessions[0]!, activity: { current: mission.activity!.current } }, ...sessions.slice(1)], { width, height, selectedId: "mission", selectedMessage: longSaid, workspaceEvidenceVisible: details }));
    const saidLines = (card: string[]) => card.filter((line) => /Line \d+ of the agent message/.test(line)).length;
    assert.equal(saidLines(withCalls), saidLines(withoutCalls), `${width}x${height} details=${details}\n${withCalls.join("\n")}`);
  }
  // A blank row sets RECENT apart from a short message: the card counts it, so RECENT never makes the card scroll,
  // and with Details open every call is in RECENT or LOG.
  const lean = session("lean", { status: "idle", activity: resting.activity });
  const calls = ["layout.ts", "render-model.ts", "x.test.js", "heartbeat.ts"];
  for (const height of [8, 9, 10, 11, 12]) {
    const at = (offset: number, details = false) => cardText(render([lean, ...panelFleet], { width: 130, height, selectedId: "lean", selectedMessage: said, workspaceEvidenceVisible: details, cardScrollOffset: offset }));
    assert.deepEqual(at(99), at(0), `${height}\n${at(0).join("\n")}`);
    const seen = Array.from({ length: 20 }, (_, offset) => at(offset, true)).flat();
    for (const call of calls) assert.ok(seen.some((line) => line.includes(call)), `${height}: ${call}\n${seen.join("\n")}`);
  }
});

test("YOU and AGENT lead with their ages, and a message from before yours stands above YOU", () => {
  const card = (width: number, input: Partial<BuildRenderModelInput> = {}, row: RuntimeSession = mission) => {
    const lines = render([row, ...panelFleet], { width, height: 60, selectedId: "mission", selectedPrompt: "Add the pane", ...input });
    return width < 100 ? dockLines(lines).map((line) => line.replace(/^▌/u, " ")) : cardText(lines);
  };
  const ages = { lastPromptAt: NOW - 5 * 60_000, lastMessageAt: NOW - 60_000 };
  const row = (lines: string[], label: string) => lines.findIndex((line) => new RegExp(`^ *${label} `, "u").test(line));
  const plain = card(130, { selectedMessage: said });
  const dated = card(130, { selectedMessage: said, selectedWords: ages });
  assert.ok(dated.some((line) => /^ *YOU +5m ago · Add the pane$/.test(line)), dated.join("\n"));
  assert.ok(dated.some((line) => /^ *AGENT +1m ago · Roster rows are in\./.test(line)), dated.join("\n"));
  assert.deepEqual(dated.map((line) => line.replace(/[15]m ago · /u, "")), plain, "nothing else moves");
  const older = (lines: string[]) => { assert.ok(row(lines, "AGENT") >= 0 && row(lines, "AGENT") < row(lines, "YOU"), lines.join("\n")); };
  const newer = (lines: string[]) => { assert.ok(row(lines, "YOU") >= 0 && row(lines, "YOU") < row(lines, "AGENT"), lines.join("\n")); };
  newer(dated);
  // You wrote last: the message from before is not what it says now, whoever knows it.
  const previousMessage = { text: said, at: NOW - 9 * 60_000 };
  const waiting = card(130, { selectedWords: { lastPromptAt: ages.lastPromptAt, previousMessage } });
  older(waiting);
  assert.match(waiting[row(waiting, "AGENT")]!, /9m ago · Roster/);
  const read = { ...mission, status: "idle" as const, acknowledgedAt: NOW, context: { version: 1 as const, updatedAt: 1, attention: { kind: "ready" as const, text: "Shipped it." } } };
  older(card(130, { selectedWords: { lastPromptAt: ages.lastPromptAt } }, read));
  // A turn that ends with a handoff and no words: that is what it says now, not the message from before yours.
  const answered = card(130, { selectedWords: { lastPromptAt: ages.lastPromptAt, previousMessage } }, { ...read, context: { ...read.context, updatedAt: NOW - 60_000 } });
  newer(answered);
  assert.match(answered.join("\n"), /AGENT +Shipped it\./);
  assert.match(card(130, { selectedPrompt: undefined }, read).join("\n"), /AGENT +Shipped it\./);
});

test("AGENT renders the selected session's latest message as markdown and caps it", () => {
  const card = cardText(render(missionFleet, { width: 130, height: 60, selectedId: "mission", selectedMessage: said }));
  assert.ok(card.some((line) => /^ *AGENT {4}Roster rows are in\. Each agent shows one status line\.$/.test(line)), card.join("\n"));
  const rawSaid = render(missionFleet, { width: 130, height: 60, selectedId: "mission", selectedMessage: said }).lines.find((line) => stripAnsi(line).includes("Each agent shows"))!;
  assert.match(rawSaid, /\u001b\[1m(?:\u001b\[[0-9;]*m)*one status line/u);
  // Only the selected session's message: another selection shows none.
  assert.ok(!cardText(render(missionFleet, { width: 130, height: 60, selectedId: "picked" })).some((line) => /AGENT/.test(line)));
  const resting = [{ ...mission, status: "idle" as const, activity: undefined }, ...panelFleet];
  const long = cardText(render(resting, { width: 130, height: 80, selectedId: "mission", selectedMessage: longSaid }));
  const start = long.findIndex((line) => /^ *AGENT /.test(line));
  assert.match(long[start]!, /Line 1 of the agent message\./);
  assert.match(long[start + 13]!, /Line 14 of the agent message\./);
  assert.match(long[start + 14]!, /… \d+ more lines · C Full message/);
  assert.ok(!long.some((line) => line.includes("Line 15")));
});

test("with a reply panel open the pane keeps request, message and DOING, drops position, the list and activity, and keeps the panel whole", () => {
  const asking = { ...mission, status: "waiting" as const, context: { ...mission.context!, attention: { kind: "question" as const, requestId: "q", text: "Should the checklist window be seven rows?", recommendation: "Keep seven" } } };
  const running = { ...mission, workflow: panelWorkflow(1), context: { ...mission.context! } };
  for (const subject of [asking, running]) {
    const sessions = [subject, critic, ...panelFleet];
    const tall = cardText(render(sessions, { width: 130, height: 60, selectedId: "mission", selectedMessage: said, cardPanel: replyPanel }));
    for (const label of ["WHERE", "PLAN", "NOW", "LOG", "SUB"]) assert.ok(!tall.some((line) => new RegExp(`^ *${label}\\b`).test(line)), `${label}\n${tall.join("\n")}`);
    if (subject === asking) assert.ok(tall.some((line) => /^ *DOING {4}Render the detail pane/.test(line)), tall.join("\n"));
    else assert.ok(!tall.some((line) => /^ *DOING\b/.test(line)), tall.join("\n"));
    assert.ok(tall.some((line) => /^ *AGENT {4}Roster rows are in/.test(line)), tall.join("\n"));
    if (subject === asking) assert.ok(tall.some((line) => /^ *ASKS {5}Should the checklist/.test(line)), tall.join("\n"));
    // At 24 rows context is cut from its end; the panel's input and keys stay.
    const short = render(sessions, { width: 130, height: 24, selectedId: "mission", selectedMessage: longSaid, cardPanel: replyPanel });
    assert.equal(short.lines.length, 24);
    const pane = paneLines(short)!;
    const input = pane.findIndex((line) => line.includes("Keep the checklist short"));
    const keys = pane.findIndex((line) => /Enter Send +Tab Steer +Esc Close/.test(line));
    assert.ok(input > 0 && keys > input, pane.join("\n"));
    assert.match(pane[0]!, /Mission control/);
    if (subject === asking) assert.ok(pane.some((line) => /ASKS {5}Should the checklist/.test(line)), pane.join("\n"));
  }
});

test("every line fits the terminal width with and without a theme", () => {
  const sessions = [...missionFleet, session("long", { title: "x".repeat(200), group: "g".repeat(80), worktreeBranch: "b".repeat(300), status: "waiting",
    context: { version: 1, updatedAt: NOW, attention: { kind: "blocked", requestId: "b", text: "word ".repeat(80), recommendation: "r".repeat(300), artifact: "/".repeat(200) }, progress: { goal: "g".repeat(80), updatedAt: NOW } } })];
  for (const width of [30, 46, 80, 100, 130, 200]) {
    for (const selectedId of ["mission", "long", "asking", "failing"]) {
      for (const input of [{}, { cardPanel: replyPanel }] as Partial<BuildRenderModelInput>[]) {
        const model = { sessions, selectedId, width, height: 40, now: NOW, guidanceHidden: true, selectedMessage: longSaid, ...input };
        const commands = buildDashboardCommands({ sessions, selectedId, capabilities: { openSession: true, sendMessage: true } });
        const built = buildRenderModel({ ...model, workspaceCommands: selectWorkspaceCommands(sessions.find((item) => item.id === selectedId)!, commands, 3) });
        for (const layout of [renderSessions(built, mocha), renderSessions(built)]) {
          const wide = layout.lines.filter((line) => visibleWidth(line) > width);
          assert.deepEqual(wide, [], `${width} ${selectedId} ${JSON.stringify(Object.keys(input))}`);
          assert.ok(layout.lines.length <= 40);
        }
      }
    }
  }
});

test("the side pane maps its card rows to the selected session and leaves its blank rows untargeted", () => {
  const layout = render(panelFleet, { width: 130, height: 40, selectedId: "picked" });
  assert.ok(layout.pane);
  assert.equal(layout.pane.x, layout.listStartX + layout.listWidth + 1);
  const rows = layout.pane.targets.flatMap((target, row) => target ? [row] : []);
  assert.ok(rows.length >= 3);
  for (const row of rows) assert.deepEqual(layout.pane.targets[row], { kind: "session-continuation", id: "picked" });
  const paneText = (row: number) => stripAnsi(layout.lines[row]!).slice(layout.listWidth + 1).trim();
  assert.match(paneText(rows[0]!), /Picked agent/);
  assert.match(paneText(rows.at(-1)!), /All actions/);
  // The empty rows between the card's content and its keys target nothing, and a docked layout has no pane.
  assert.ok(layout.pane.targets.some((target, row) => !target && row > rows[0]! && row < rows.at(-1)!));
  assert.equal(render(panelFleet, { width: 80, height: 40, selectedId: "picked" }).pane, undefined);
  assert.equal(render(panelFleet, { width: 130, height: 40, selectedSection: "quiet" }).pane, undefined);
});

test("C shows the whole message in the card and folds it back; paragraph breaks do not shorten the fold", () => {
  const paragraphs = Array.from({ length: 20 }, (_, index) => `Paragraph ${index + 1}.`).join("\n\n");
  const resting = [{ ...mission, status: "idle" as const }, ...panelFleet];
  const folded = cardText(render(resting, { width: 130, height: 80, selectedId: "mission", selectedMessage: paragraphs }));
  // Fourteen text lines show, whatever blank lines separate them.
  assert.ok(folded.some((line) => line.includes("Paragraph 14.")));
  assert.ok(!folded.some((line) => line.includes("Paragraph 15.")));
  assert.ok(folded.some((line) => /… \d+ more lines · C Full message/.test(line)), folded.join("\n"));
  const expanded = cardText(render(missionFleet, { width: 130, height: 80, selectedId: "mission", selectedMessage: paragraphs, selectedMessageExpanded: true }));
  assert.ok(expanded.some((line) => line.includes("Paragraph 20.")), expanded.join("\n"));
  assert.ok(expanded.some((line) => /C Fold · c Conversation/.test(line)));
  // Expanded below 100, the docked card grows like Details, keeping one roster row.
  const docked = render(missionFleet, { width: 80, height: 40, selectedId: "mission", selectedMessage: paragraphs, selectedMessageExpanded: true });
  assert.ok(docked.rowTargets.some((target) => target?.kind === "session"));
  assert.ok(docked.lines.every((line) => visibleWidth(line) <= 80));
});

test("resting rows reserve last reports, tasks and progress for their cards", () => {
  const quiet = (id: string, values: Partial<RuntimeSession>) => session(id, { status: "idle", acknowledgedAt: 2, ...values });
  const handoff = quiet("handoff", { title: "Read handoff", context: { version: 1, updatedAt: 1, attention: { kind: "ready", text: "Shipped the export job; homepage feeds again." } } });
  const ticketed = quiet("ticketed", { title: "Ticketed", context: { version: 1, updatedAt: 1, ticket: { id: "t-1", subtitle: "Tidy the export queue" } } });
  const progress = quiet("progress", { title: "Progressed", context: { version: 1, updatedAt: 3, progress: { goal: "Merge the queue cleanup", updatedAt: 3 } } });
  const bare = quiet("bare", { title: "Bare" });
  const layout = render([picked, handoff, ticketed, progress, bare], { width: 130, height: 40 });
  for (const row of [handoff, ticketed, progress, bare]) {
    const list = moduleLines(layout, row.id);
    assert.equal(list.length, 1);
    assert.ok(list[0]!.includes(row.title));
  }
  for (const [row, expected] of [[handoff, /AGENT +Shipped the export job/], [ticketed, /Tidy the export queue/], [progress, /GOAL +Merge the queue cleanup/]] as const) {
    assert.match(cardText(render([row], { width: 130, selectedId: row.id })).join("\n"), expected);
  }
});

test("short windows keep requests and faults before quiet notes", () => {
  const quiet = Array.from({ length: 10 }, (_, index) => session(`q${index}`, { status: "idle", acknowledgedAt: 2, title: `Quiet ${index}`, context: { version: 1, updatedAt: 1, attention: { kind: "ready", text: `Old note ${index}` } } }));
  const failing = session("failing", { status: "error", error: "provider returned 529", title: "Failing" });
  const layout = render([picked, ...quiet, failing], { width: 130, height: 24 });
  assert.match(moduleLines(layout, "failing")[1] ?? "", /ERROR {4}provider returned 529/);
});

test("a Pi that stopped reporting keeps its state and reads \"not reporting\" after a request or fault, before its work", () => {
  const silent = (id: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession => session(id, {
    title: `Silent ${id}`, status: "running", workflow: panelWorkflow(1),
    activity: { current: { tool: "bash", detail: "npm test", at: NOW - 200_000 }, calls: 3 },
    statusEvidence: {
      observedAt: NOW, reason: "heartbeat-stale", tmux: { state: "present" },
      heartbeat: { freshness: "stale", state: "running", updatedAt: NOW - 180_000 },
      acknowledgement: { state: "not-applicable" }, workflow: { source: "retained" },
    },
    ...overrides,
  });
  const layout = render([picked, silent("hung"), silent("asking", request("question", "Ship it?")), silent("failing", { status: "error", error: "provider down" })], { width: 130, height: 40 });
  assert.match(moduleLines(layout, "hung")[1] ?? "", /STALE {4}not reporting 3m/);
  assert.match(moduleLines(layout, "asking").join("\n"), /\? Ship it\?/);
  assert.doesNotMatch(moduleLines(layout, "asking").join("\n"), /not reporting/);
  assert.match(moduleLines(layout, "failing")[1] ?? "", /ERROR {4}provider down/);
  const fresh = session("fresh", { title: "Fresh", status: "running", statusEvidence: { ...silent("x").statusEvidence!, reason: "heartbeat-active", heartbeat: { freshness: "fresh", state: "running", updatedAt: NOW } } });
  assert.doesNotMatch(moduleLines(render([picked, fresh], { width: 130, height: 40 }), "fresh").join("\n"), /not reporting/);
});

test("a running agent between tool calls waits for the model and does not repeat a handoff it has moved past", () => {
  const thinking = session("thinking", { title: "Thinker", status: "running", acknowledgedAt: 2, context: { version: 1, updatedAt: 1, attention: { kind: "ready", text: "Old handoff text." } } });
  const card = cardText(render([thinking, ...panelFleet], { width: 130, height: 40, selectedId: "thinking" }));
  assert.ok(card.some((line) => /^ *NOW {6}waiting for the model$/.test(line.trimEnd())), card.join("\n"));
  assert.ok(!card.some((line) => /AGENT|Old handoff/.test(line)), card.join("\n"));
  // A thinking model is not waited for; a call and writing go first.
  const now = (row: typeof thinking, more = {}) => cardText(render([row, ...panelFleet], { width: 130, height: 40, selectedId: "thinking", selectedThinking: true, ...more })).filter((line) => /^ *NOW /.test(line)).map((line) => line.trim());
  assert.deepEqual(now(thinking), ["NOW      Thinking…"]);
  assert.deepEqual(now(thinking, { selectedMessage: "Checking.", selectedWriting: true }), ["NOW      Writing…"]);
  assert.match(now({ ...thinking, activity: { current: { tool: "bash", detail: "npm test", at: NOW } } })[0]!, /npm test/);
  assert.deepEqual(now({ ...thinking, activity: { compaction: { phase: "running", at: NOW } } }), ["NOW      Compacting…"]);
  assert.deepEqual(now({ ...thinking, status: "waiting" }), []);
  // Its text since your message shows as soon as there is some.
  const speaking = cardText(render([thinking, ...panelFleet], { width: 130, height: 40, selectedId: "thinking", selectedMessage: "Checking the parser first." }));
  assert.ok(speaking.some((line) => line.includes("Checking the parser first.")));
  // While that text is still being written the card says so, with a cursor after the last word and in the same rows.
  for (const [width, height] of [[130, 40], [90, 30], [60, 24]] as const) {
    const lines = (selectedWriting: boolean) => cardText(render([thinking, ...panelFleet], { width, height, selectedId: "thinking", selectedMessage: "Checking the parser first.", selectedWriting }));
    const writing = lines(true);
    assert.ok(writing.some((line) => /NOW {6}Writing…/.test(line)), writing.join("\n"));
    assert.ok(writing.some((line) => line.includes(`Checking the parser first.${glyphs.cursor}`)), writing.join("\n"));
    assert.equal(writing.length, lines(false).length);
    assert.ok(!lines(false).join("").includes(glyphs.cursor));
  }
});

test("orchestrator lenses render DOING, a rail-free WHERE with summary, and the ticket list", () => {
  const lensOf = (entry: unknown) => (parseWorkflowEntry(entry) as { lens: NonNullable<RuntimeSession["lens"]> }).lens;
  const epic = session("epic", { title: "Pixel Map Review", lens: lensOf(ORCHESTRATION_EPIC_ENTRY), ...request("blocked", "sfcity-014 parked · Which tile CDN?") });
  const single = session("single", { title: "Run web-002", lens: lensOf(ORCHESTRATION_TICKET_ENTRY) });
  const where = (subject: RuntimeSession, width: number) =>
    cardText(render([subject], { width, selectedId: subject.id })).find((line) => /^\W*WHERE /.test(line))?.replace(/^▌/u, " ").trim() ?? "";
  for (const width of [120, 160]) {
    const card = cardText(render([epic], { width, selectedId: "epic" }));
    assert.ok(card.some((line) => /BLOCKED +sfcity-014 parked · Which tile CDN\?/.test(line)), card.join("\n"));
    assert.ok(card.some((line) => /DOING +Running 2 tickets; next gate sfcity-013 review/.test(line)), card.join("\n"));
    // No rail and no fabricated step position.
    assert.ok(!card.some((line) => /PL[✓◉·]|step \d of/.test(line)), card.join("\n"));
    const list = field(card, "TIX").map((line) => line.trim());
    assert.equal(list[0], "TIX      ✓ 2 earlier");
    assert.ok(list.includes("◉ sfcity-012 EX") && list.includes("! sfcity-014 parked"), list.join("\n"));
  }
  // The run's nodes replace the summary; the meter drops before the count.
  assert.equal(where(epic, 130), "WHERE    ▰▱▱▱▱▱▱▱ 2/24 committed");
  assert.equal(where(epic, 100), "WHERE    ▰▱▱▱▱▱▱▱ 2/24 committed");
  assert.equal(where(epic, 30), "WHERE    2/24 committed");
  assert.equal(where(single, 120), "WHERE    PL✓ EX✓ RV◉ RF· CM· │ 2 gates ✓");
  const card = cardText(render([single], { width: 120, selectedId: "single" }));
  assert.ok(card.some((line) => /DOING +Waiting for the runner to finish review/.test(line)), card.join("\n"));
  // Even without a multi-ticket gauge, the orchestrator owns the label.
  const runner = { ...single, orchestration: { ticketIds: ["web-002"] } };
  assert.match(moduleLines(render([epic, runner], { width: 160, selectedId: "epic" }), "single")[1]!, /ORCH +Waiting for the runner/);
});

test("a lens run leads its row with the note, never with ticket nodes, and shows every id on its card", () => {
  const lensOf = (entry: unknown) => (parseWorkflowEntry(entry) as { lens: NonNullable<RuntimeSession["lens"]> }).lens;
  const run = session("run", { title: "Web parity epic", lens: lensOf(ORCHESTRATION_RUN_ENTRY) });
  const other = session("other", { title: "Other", status: "idle", acknowledgedAt: NOW });
  for (const width of [80, 130]) {
    const layout = render([run, other], { width, height: 40, selectedId: "run" });
    const rows = moduleLines(layout, "run").map((line) => line.replace(/^▌/u, " "));
    assert.match(rows[1]!.trim(), /^DOING +Waiting on the web-par.* ▰▰▰▱▱▱▱▱ 2\/6$/, rows.join("\n"));
    // A run names no step, so the title row is the one the session shows without it.
    const { run: _run, ...plain } = run.lens!;
    assert.equal(rows[0], moduleLines(render([{ ...run, lens: plain }, other], { width, height: 40, selectedId: "run" }), "run")[0]!.replace(/^▌/u, " "));
    const card = cardText(layout).map((line) => line.replace(/^▌/u, " ").trim());
    const where = card.findIndex((line) => line.startsWith("WHERE"));
    const nodes = card.findIndex((line) => line.startsWith("RUN"));
    const doing = card.findIndex((line) => line.startsWith("DOING"));
    assert.equal(card[where], "WHERE    ▰▰▰▱▱▱▱▱ 2/6 committed", card.join("\n"));
    // WHERE stays first, docked or beside the list, and the run sits above DOING with every id.
    assert.ok(where < nodes && nodes < doing, card.join("\n"));
    assert.equal(card.slice(nodes, doing).join(" "), "RUN      ✓ 001  ✓ 002  ◉ 003 EX  ◉ 004 RV  ! 005  · 006  ◇ PR #41");
  }
  // Details adds nothing of the run: the card above already shows it.
  const details = cardText(render([run, other], { width: 80, height: 60, selectedId: "run", workspaceEvidenceVisible: true }));
  assert.equal(details.filter((line) => /RUN|✓✓|◉ 003/.test(line)).length, 1, details.join("\n"));
  // A narrower card wraps between nodes, with the rest hanging at the value column.
  const narrow = cardText(render([run, other], { width: 100, height: 40, selectedId: "run" }));
  const at = narrow.findIndex((line) => /^ *RUN /.test(line));
  assert.deepEqual(narrow.slice(at, at + 2).map((line) => line.trimEnd()), ["    RUN      ✓ 001  ✓ 002  ◉ 003 EX  ◉ 004 RV", "             ! 005  · 006  ◇ PR #41"]);
  // The parked mark reads in bold text, not the request color, on the board, which still draws the nodes.
  const unselected = render([run, other], { width: 130, height: 40, selectedId: "other", grouping: "stage" });
  const status = unselected.lines.find((line) => /ORCH ✓✓ ◉ 003/.test(stripAnsi(line)))!;
  assert.ok(status.includes(`\u001b[1m${styleToken(mocha, "text", " !")}`), JSON.stringify(status));
  assert.ok(!status.includes(`${tone("warning")}!`), JSON.stringify(status));
});

test("twenty-four tickets fit the 50-cell row, and the card wraps every id", () => {
  const lens = (parseWorkflowEntry(ORCHESTRATION_EPIC_ENTRY) as { lens: NonNullable<RuntimeSession["lens"]> }).lens;
  const requestId = ORCHESTRATION_EPIC_ENTRY.orchestration.tickets[4]!.requestId!;
  const blocked = { ...request("blocked", "sfcity-014 parked · Which tile CDN?"), context: { version: 1 as const, updatedAt: NOW, attention: { kind: "blocked" as const, requestId, text: "sfcity-014 parked · Which tile CDN?" } } };
  const epic = session("epic", { title: "Pixel Map Review", lens, ...blocked });
  const other = session("other", { title: "Other", status: "idle", acknowledgedAt: NOW });
  const ids = (card: string[]) => card.join(" ").match(/[✓◉!·] \d{3}\b/g) ?? [];
  for (const width of [80, 130]) {
    const layout = render([epic, other], { width, height: 50, selectedId: "epic" });
    // The request still leads the row.
    assert.match(moduleLines(layout, "epic")[0]!, /^▌? *! +sfcity-014 parked/);
    assert.equal(ids(cardText(layout)).length, 24, cardText(layout).join("\n"));
  }
  const read = session("epic", { title: "Pixel Map Review", lens, ...blocked, status: "idle", dismissedRequestId: requestId });
  for (const width of [80, 130, 160]) {
    const layout = render([read, other], { width, height: 50, selectedId: "epic" });
    assert.equal(moduleLines(layout, "epic").length, 1);
    assert.equal(ids(cardText(layout)).length, 24);
    assert.ok(!cardText(layout).some((card) => /2 running/.test(card)));
  }
  // An older producer's lens without a run keeps the summary on WHERE and the DOING row.
  const { run: _run, ...older } = lens;
  const plain = session("epic", { title: "Pixel Map Review", lens: older, ...blocked, dismissedRequestId: requestId });
  const layout = render([plain, other], { width: 130, height: 50, selectedId: "epic" });
  assert.ok(cardText(layout).some(line => /DOING +Running 2 tickets/.test(line)));
  assert.ok(cardText(layout).some((line) => line.includes("WHERE    ▰▱▱▱▱▱▱▱ 2/24 committed · 2 running · 1 parked · 19 queued")), cardText(layout).join("\n"));
  assert.ok(!cardText(layout).some((line) => /^ *RUN /.test(line)));
});

test("the card shows waiting messages after NOW in spare rows, two at most, plain words without color, and gives them up first", () => {
  const goalMission = { ...mission, context: { version: 1 as const, updatedAt: NOW, progress: { goal: "Ship the pane", updatedAt: NOW } } };
  const selectedQueued = { messages: [{ text: "Use the new token", delivery: "steer" as const }, { text: "Then update the docs", delivery: "followUp" as const }, { text: "Third", delivery: "followUp" as const }], more: 1 };
  const card = (input: Partial<BuildRenderModelInput> = {}, row: RuntimeSession = goalMission) => cardText(render([row, critic, ...panelFleet], { width: 130, height: 60, selectedId: "mission", selectedPrompt: "Move the pane", selectedQueued, ...input }));
  const at = (lines: string[], label: string) => lines.findIndex((line) => new RegExp(`^ *${label}\\b`).test(line));
  const full = card();
  const text = full.join("\n");
  assert.ok(at(full, "YOU") >= 0 && at(full, "NOW") > at(full, "YOU") && at(full, "QUEUED") > at(full, "NOW"), text);
  assert.match(text, /QUEUED +Use the new token {2}after this step\n +Then update the docs {2}when the agent finishes\n +2 more/);
  assert.ok(!text.includes("Third"));
  assert.match(card({ selectedPrompt: undefined, selectedQueued: { messages: [{ text: "Ship the pane.", delivery: "steer" }] } }).join("\n"), /QUEUED +1 waiting/, "never the same words twice");
  assert.equal(at(card({ selectedQueued: { messages: [] } }), "QUEUED"), -1);
  assert.equal(at(card({ cardPanel: replyPanel }), "QUEUED"), -1, "a reply is open");
  // They never cost another row, and go before YOU does.
  const quiet = { ...goalMission, activity: { current: goalMission.activity!.current } };
  let alone = 0;
  // Widths with one column of fields, where rows compare one to one.
  for (const width of [80, 100, 130, 149]) for (let height = 8; height <= 40; height += 1) for (const selectedMessage of ["Each agent reports here. ".repeat(30), "Short."]) {
    const input = { width, height, selectedMessage };
    const without = card({ ...input, selectedQueued: undefined }, quiet);
    const shown = card(input, quiet);
    if (at(shown, "QUEUED") < 0) { assert.deepEqual(shown, without, `${width}x${height}`); if (at(shown, "YOU") >= 0) alone += 1; }
    else { assert.ok(at(shown, "YOU") >= 0, `${width}x${height}`); const start = at(shown, "QUEUED"); assert.deepEqual([...shown.slice(0, start), ...shown.slice(start + 3)].map((line) => line.trimEnd()), without.map((line) => line.trimEnd()), `${width}x${height}`); }
  }
  assert.ok(alone > 0, "a window with room for YOU only");
});

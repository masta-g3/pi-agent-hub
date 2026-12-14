import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import type { RuntimeSession } from "../src/core/types.js";

const steps = [
  { id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" },
  { id: "review", short: "RV", label: "Review" }, { id: "reflect", short: "RF", label: "Reflect" },
  { id: "commit", short: "CM", label: "Commit" },
];
const sessions: RuntimeSession[] = ["Product redesign direction", "Hub maintenance", "Topic editor", "Homepage refinement"].map((title, index) => ({
  id: `s${index}`, title, cwd: "/tmp/repo", group: "agent-atlas", tmuxSession: `pi-agent-hub-s${index}`,
  status: "idle", createdAt: 1, updatedAt: 1,
  context: { version: 1, updatedAt: 1, ticket: { id: `t-${index}`, subtitle: "Task explanation text" } },
  workflow: { version: 1, source: "test", activeIndex: index % 5, updatedAt: 1, steps },
}));

function render(input: Partial<BuildRenderModelInput> & { width: number; height: number }) {
  const layout = renderSessions(buildRenderModel({ sessions, selectedId: "s0", now: 1, ...input }), darkTheme);
  return { layout, lines: layout.lines.map(stripAnsi) };
}

function titleIndex(layout: ReturnType<typeof renderSessions>, id: string): number {
  return layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
}

test("every width is frameless and starts content at the first column", () => {
  for (const width of [30, 36, 44, 60, 61, 120]) {
    const { layout, lines } = render({ width, height: 22 });
    assert.equal(lines.length, 22);
    assert.match(lines[0]!, /^(?:pi hub {2})?FLEET/);
    assert.equal(layout.listStartX, 1);
    assert.ok(layout.lines.every((line) => visibleWidth(line) <= width));
    assert.ok(lines.every((line) => !/[╭╮╰╯]/.test(line)), lines.join("\n"));
    const index = titleIndex(layout, "s0");
    assert.ok(lines[index]!.includes("Product"), `${width}: ${lines[index]}`);
  }
});

test("phone metadata shows the plain step instead of a grid", () => {
  for (const width of [30, 36, 44, 60]) {
    const { layout, lines } = render({ width, height: 30 });
    assert.ok(!lines.some(line => /PL\s+EX/.test(line)));
    for (const session of sessions) {
      const index = titleIndex(layout, session.id);
      const step = steps[session.workflow!.activeIndex]!;
      assert.ok(!lines[index]!.trimEnd().endsWith(` ${step.short}`), `${width}:\n${lines[index]}`);
      assert.notDeepEqual(layout.rowTargets[index + 1], { kind: "session-continuation", id: session.id });
    }
    // The docked card names the selected session's step in words.
    const rule = lines.findIndex((line, row) => row > 0 && /^─{20,}$/u.test(line.trim()));
    assert.ok(rule > titleIndex(layout, "s0"));
    assert.ok(lines.slice(rule + 1).some(line => /^▌ +WHERE {4}Plan *$/.test(line)), `${width}:\n${lines.slice(rule).join("\n")}`);
  }
});

test("short phone windows use one-line rows and dock the selected card's details", () => {
  const { layout, lines } = render({ width: 44, height: 14, selectedId: "s1" });
  // Every list row, the selected one included, is a single line; its group and task move to the dock.
  for (const session of sessions) {
    const index = titleIndex(layout, session.id);
    if (index < 0) continue;
    assert.notDeepEqual(layout.rowTargets[index + 1], { kind: "session-continuation", id: session.id });
  }
  assert.ok(lines.some((line) => /agent-atlas/.test(line)), lines.join("\n"));
  assert.ok(lines.some((line) => line.includes("Task explanation")), lines.join("\n"));
});

test("phone footer drops whole items and exposes tap targets for each key", () => {
  const { layout, lines } = render({ width: 44, height: 22 });
  const footer = lines.at(-1)!;
  assert.equal(footer.trimEnd(), "  ] Next request    p Reply    : All actions");
  assert.equal(layout.footerRow, lines.length - 1);
  const keys = layout.footerItems.map((item) => item.key);
  assert.deepEqual(keys, ["]", "p", ":"]);
  for (const item of layout.footerItems) assert.ok(footer.slice(item.x - 1, item.x - 1 + item.width).trimStart().startsWith(item.key));

  const tiny = render({ width: 30, height: 22 });
  assert.ok(!tiny.lines.at(-1)!.includes("…"), tiny.lines.at(-1));
});

test("hidden pins keep slot markers but leave pin mode", () => {
  const model = buildRenderModel({ sessions, selectedId: "s0", now: 1, width: 44, height: 22, pinSlots: ["s0", "s2"], pinsHidden: true, pinConstrained: true });
  assert.equal(model.pinMode, false);
  const layout = renderSessions(model);
  const lines = layout.lines.map(stripAnsi);
  assert.match(lines[0]!, /^FLEET .*2 pins hidden/);
  assert.equal(lines.some((line) => line.includes("constrained")), false);
  assert.ok(lines[titleIndex(layout, "s2")]!.includes("▢2"));
});

test("full-screen workspace on a phone is frameless with a tappable Back control", () => {
  const selected = sessions[0]!;
  const commands = buildDashboardCommands({ sessions, selectedId: selected.id, capabilities: { openSession: true } });
  const model = buildRenderModel({ sessions, selectedId: "s0", now: 1, width: 44, height: 20, grouping: "stage", workspaceFullScreen: true,
    workspaceCommands: selectWorkspaceCommands(selected, commands, 3) });
  const layout = renderSessions(model);
  const lines = layout.lines.map(stripAnsi);
  assert.equal(lines.length, 20);
  assert.ok(lines.every((line) => !/[╭╰│]/.test(line[0] ?? "")));
  assert.equal(layout.footerItems[0]?.key, "Esc");
  assert.equal(layout.footerRow, 19);
  const target = layout.workspaceRowTargets.findIndex(Boolean);
  assert.ok(target >= 0 && layout.workspaceStartX === 1);
});

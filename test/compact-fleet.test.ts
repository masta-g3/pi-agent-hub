import test from "node:test";
import assert from "node:assert/strict";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { buildRenderModel } from "../src/tui/render-model.js";
import { renderSessions, type SessionsLayout } from "../src/tui/layout.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import type { RuntimeSession } from "../src/core/types.js";

const workflow = {
  version: 1 as const, source: "test", activeIndex: 1, updatedAt: 1,
  steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV", label: "Review" }],
};
const sessions: RuntimeSession[] = [0, 1].map((index) => ({
  id: `s${index}`, title: index ? "Sidebar readability" : "Subagent efficiency",
  cwd: "/tmp/repo", group: "pi-tmux-subagents", tmuxSession: `pi-agent-hub-s${index}`,
  status: "running", createdAt: 1, updatedAt: 1,
  workflow: { ...workflow, activeIndex: index + 1 },
}));

/** The list's and the card's text on one screen row (100+ columns); the card is empty below that. */
function columns(layout: SessionsLayout, row: number): { roster: string; pane: string } {
  const line = stripAnsi(layout.lines[row] ?? "");
  return { roster: sliceByColumn(line, 0, layout.listWidth), pane: sliceByColumn(line, layout.listWidth + 1, visibleWidth(line)) };
}
/** The selected card's rows: beside the list at 100+ columns, below the dock rule otherwise. */
function paneText(layout: SessionsLayout): string {
  const lines = layout.lines.map(stripAnsi);
  const rule = lines.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(line.trim()));
  return rule < 0 ? layout.lines.map((_line, row) => columns(layout, row).pane).join("\n") : lines.slice(rule + 1).join("\n");
}
function titleRow(layout: SessionsLayout, id: string): number {
  return layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
}

for (const width of [40, 50, 60, 120, 160]) {
  test(`compact fleet titles and workflow columns at ${width} columns`, () => {
    const pinSlots = width <= 60 ? ["s0"] : undefined;
    const rendered = renderSessions(buildRenderModel({ sessions, selectedId: "s0", width, height: 35, pinSlots, ...(!pinSlots ? { selectedSection: "active" as const } : {}) }), darkTheme);
    const lines = rendered.lines.map(stripAnsi);
    // Fleet and pin modules name the current step below the title, even without a lens.
    assert.ok(!lines.some((line) => /PL\s+EX\s+RV/.test(line)), lines.join("\n"));
    assert.ok(!lines.some((line) => line.includes("STEP")));
    for (const session of sessions) {
      const roster = columns(rendered, titleRow(rendered, session.id)).roster;
      assert.ok(roster.includes(`${session.group} · ${session.title.slice(0, 9)}`), roster);
      const step = workflow.steps[session.workflow!.activeIndex]!;
      assert.ok(!roster.trimEnd().endsWith(step.short), roster);
      assert.match(columns(rendered, titleRow(rendered, session.id) + 1).roster, new RegExp(`${step.label.toUpperCase()} +◉`));
      assert.ok(!roster.includes("[pi-"));
    }
    assert.ok(rendered.lines.every((line) => visibleWidth(line) <= width));
    assert.equal(rendered.lines.length, 35);
  });
}

test("five-step pinned rows leave titles readable and name only the current step", () => {
  const steps = [...workflow.steps, { id: "reflect", short: "RF", label: "Reflect" }, { id: "commit", short: "CM", label: "Commit" }];
  for (const width of [40, 50, 60]) {
    const rendered = renderSessions(buildRenderModel({ sessions: sessions.map((session) => ({ ...session, workflow: { ...workflow, steps } })), width, height: 30, pinSlots: ["s0"], selectedId: "s0" }));
    const lines = rendered.lines.map(stripAnsi);
    assert.ok(!lines.some((line) => /PL\s+EX\s+RV\s+RF\s+CM/.test(line)), lines.join("\n"));
    assert.match(lines[titleRow(rendered, "s0")]!, /pi-tmux-subagents · Subagent e/);
    assert.match(lines[titleRow(rendered, "s0") + 1]!, /EXECUTE +◉/);
    assert.ok(rendered.lines.every((line) => visibleWidth(line) <= width));
  }
});

test("resting steps stay off the title and checked in the card's WHERE field", () => {
  for (const activeIndex of [0, 1, 2]) {
    const complete = { ...sessions[0], status: "stopped" as const, workflow: { ...workflow, activeIndex, currentStepComplete: true } };
    const unselected = renderSessions(buildRenderModel({ sessions: [complete], selectedSection: "quiet", width: 100 }));
    const roster = columns(unselected, titleRow(unselected, "s0")).roster.trimEnd();
    assert.doesNotMatch(roster, /(?:PL|EX|RV)✓$/);
    assert.notEqual(unselected.rowTargets[titleRow(unselected, "s0") + 1]?.kind, "session-continuation");
    const selected = renderSessions(buildRenderModel({ sessions: [complete], selectedId: "s0", width: 100 }));
    const markers = workflow.steps.map((item, index) => `${item.short}${index <= activeIndex ? "✓" : "·"}`).join(" ");
    assert.ok(paneText(selected).includes(markers), paneText(selected));
  }
});

test("different pipelines show explicit step labels rather than misleading grid positions", () => {
  const other = { ...sessions[1], workflow: { ...workflow, steps: [{ id: "ship", short: "SHIP", label: "Ship" }], activeIndex: 0 } };
  const rendered = renderSessions(buildRenderModel({ sessions: [sessions[0], other], selectedSection: "active", width: 100 }));
  const lines = rendered.lines.map(stripAnsi);
  assert.ok(!lines.some((line) => /PL\s+EX\s+RV/.test(line)), lines.join("\n"));
  assert.match(columns(rendered, titleRow(rendered, "s1") + 1).roster, /SHIP +◉/);
  const selected = renderSessions(buildRenderModel({ sessions: [sessions[0], other], selectedId: "s1", width: 100 }));
  assert.match(paneText(selected), /SHIP◉/);
});

test("focus decoration does not move the producer grid columns", () => {
  const focused = { ...sessions[0], workflow: { ...workflow, activeMode: { id: "focus", short: "FOC", label: "Focus" } } };
  const unselected = renderSessions(buildRenderModel({ sessions: [focused, sessions[1]], width: 100, selectedSection: "active" }));
  // The title keeps a mode, never a step.
  const focusedRow = columns(unselected, titleRow(unselected, "s0")).roster.trimEnd();
  const plainRow = columns(unselected, titleRow(unselected, "s1")).roster.trimEnd();
  assert.match(focusedRow, /FOC$/);
  assert.doesNotMatch(plainRow, /RV$/);
  assert.match(columns(unselected, titleRow(unselected, "s0") + 1).roster, /EXECUTE +◉/);
  // In the card the mode follows the markers, so the step columns stay put.
  const first = renderSessions(buildRenderModel({ sessions: [focused, sessions[1]], width: 100, selectedId: "s0" }));
  assert.match(paneText(first), /WHERE    PL✓ EX◉ RV·  FOC/);
  const second = renderSessions(buildRenderModel({ sessions: [focused, sessions[1]], width: 100, selectedId: "s1" }));
  assert.match(paneText(second), /PL✓ EX✓ RV◉ *$/m);
});

test("dense pinned rows keep hidden requests and the mode before the whole project", () => {
  const children: RuntimeSession[] = Array.from({ length: 12 }, (_, index) => ({
    ...sessions[1], id: `child-${index}`, kind: "subagent", parentId: "s0", agentName: "worker",
    status: index === 0 ? "waiting" : "running",
    context: index === 0 ? { version: 1, updatedAt: 1, attention: { kind: "question", text: "Choose", requestId: "request-1" } } : undefined,
  }));
  const owner = { ...sessions[0], additionalCwds: ["/tmp/other"], workflow: { ...workflow, activeMode: { id: "focus", short: "FOC", label: "Focus" }, steps: [...workflow.steps, { id: "reflect", short: "RF" }, { id: "commit", short: "CM" }] } };
  for (const fleetGrouping of ["status", "repo"] as const) for (const width of [40, 50, 60]) {
    const rendered = renderSessions(buildRenderModel({ sessions: [owner, ...children], selectedId: "s0", width, height: 24, pinSlots: ["s0"], fleetGrouping }));
    const lines = rendered.lines.map(stripAnsi);
    if (fleetGrouping === "status") assert.ok(lines.some((line) => line.includes("WORKING") && line.includes("?1 child")));
    const title = lines[titleRow(rendered, "s0")]!.trimEnd();
    // The hidden request and the mode outlive the whole project and title.
    assert.match(title, /pi-tmux.* · Suba.*\?1 +FOC$/, title);
    assert.doesNotMatch(lines.join("\n"), /PL\s+EX\s+RV|\[pi-/);
    assert.ok(rendered.lines.every((line) => visibleWidth(line) <= width));
  }
});

test("crowded fleet panels never put step abbreviations back on titles", () => {
  const crowded = Array.from({ length: 12 }, (_, index) => ({ ...sessions[0], id: `s${index}`, title: `Task ${index}` }));
  for (const width of [40, 60, 100, 160]) {
    for (const selectedId of [undefined, "s0", "s5", "s11"]) {
      const rendered = renderSessions(buildRenderModel({ sessions: crowded, selectedId, width, height: 18, pinSlots: width <= 60 ? ["s0"] : undefined }));
      for (const [index, target] of rendered.rowTargets.entries()) {
        if (target?.kind !== "session") continue;
        const roster = columns(rendered, index).roster.trimEnd();
        assert.doesNotMatch(roster, /EX$/, `${width}: ${target.id}`);
        if (rendered.rowTargets[index + 1]?.kind === "session-continuation") {
          assert.match(columns(rendered, index + 1).roster, /EXECUTE +◉/);
        }
      }
      // The fleet's selected card names every step in the dock below the list.
      if (width > 60) assert.match(paneText(rendered), /PL✓ EX◉ RV·/);
      assert.equal(rendered.lines.length, 18);
    }
  }
});

test("selected task survives at minimum card height beside plain step metadata", () => {
  const withTask = { ...sessions[0], context: { version: 1 as const, updatedAt: 1, ticket: { id: "task-001", subtitle: "Task explanation" } } };
  const rendered = renderSessions(buildRenderModel({ sessions: [withTask], selectedId: "s0", width: 60, height: 7 }));
  const index = rendered.rowTargets.findIndex((target) => target?.kind === "session");
  assert.ok(index >= 0);
  // The list keeps the selected row; the dock below it keeps identity, task and keys.
  assert.ok(rendered.lines.map(stripAnsi).some((line) => /pi-tmux-subagents · Subagent efficiency/.test(line)), rendered.lines.map(stripAnsi).join("\n"));
  assert.ok(rendered.lines.map(stripAnsi).some((line) => /Open in Pi/.test(line)));
  assert.ok(rendered.lines.map(stripAnsi).some((line) => line.includes("Task explanation")));
});

test("short pinned panels retain exact selected title and bounded hit targets", () => {
  for (const height of [8, 12, 20]) {
    const rendered = renderSessions(buildRenderModel({ sessions, selectedId: "s1", width: 40, height, pinSlots: ["s0"] }));
    assert.equal(rendered.lines.length, height);
    const index = rendered.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "s1");
    assert.ok(index >= 0);
    assert.ok(stripAnsi(rendered.lines[index]).includes(`${sessions[1]!.group} · Sidebar`));
    assert.ok(rendered.lines.every((line) => visibleWidth(line) <= 40));
  }
});

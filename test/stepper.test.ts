import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { fitStepper } from "../src/core/stepper.js";
import { unicode } from "../src/tui/glyphs.js";
import type { WorkflowLensStage } from "../src/core/types.js";

type State = WorkflowLensStage["state"];
const node = (label: string, state: State, completed?: number, total?: number): WorkflowLensStage =>
  ({ label, state, ...(total === undefined ? {} : { progress: { completed: completed!, total } }) });
const gate = (state: State, completed: number, total: number): WorkflowLensStage => ({ label: "accept", state, progress: { completed, total }, gate: true });
const text = (stages: WorkflowLensStage[], room: number, form: "full" | "compact" = "full", pass?: number) =>
  fitStepper(stages, pass, room, form, unicode).map((part) => part.text).join("");

const four = [node("Types", "done", 4, 4), node("Producer", "done", 6, 6), node("Render", "active", 3, 7), node("Docs", "pending", 0, 4), gate("pending", 0, 5)];

test("the stepper gives up pending labels, done labels, the gate count, then the active label", () => {
  const seen = new Set<string>();
  for (let room = 60; room > 0; room -= 1) {
    const line = text(four, room);
    // Below seven cells nothing shorter exists: the active node's count and the gate stay.
    assert.ok(visibleWidth(line) <= room || room < 7, `${room}: ${line}`);
    seen.add(line);
  }
  assert.deepEqual([...seen], [
    "✓ Types  ✓ Producer  ◉ Render 3/7  · Docs  ◇ accept 0/5",
    "✓ Types  ✓ Producer  ◉ Render 3/7 · ◇ 0/5",
    "✓✓ ◉ Render 3/7 · ◇ 0/5",
    "✓✓ ◉ Rend… 3/7 · ◇ 0/5",
    "✓✓ ◉ Ren… 3/7 · ◇ 0/5",
    "✓✓ ◉ Ren… 3/7 · ◇",
    "✓✓ ◉ 3/7 · ◇",
    "◉ 3/7 ◇",
  ]);
});

test("a list row starts from the compact form, with labels on the active node only", () => {
  assert.equal(text(four, 37, "compact"), "✓✓ ◉ Render 3/7 · ◇ 0/5");
  assert.equal(text(four, 120, "compact"), "✓✓ ◉ Render 3/7 · ◇ 0/5");
  // The pass follows the active node and goes before any label is cut.
  const review = [node("review", "done"), node("fix", "active", 2, 4), gate("pending", 5, 5)];
  assert.equal(text(review, 60, "full", 2), "✓ review  ◉ fix 2/4 pass 2  ◇ accept 5/5");
  assert.equal(text(review, 37, "compact", 2), "✓ ◉ fix 2/4 pass 2 ◇ 5/5");
  assert.equal(text(review, 20, "compact", 2), "✓ ◉ fix 2/4 ◇ 5/5");
});

test("an active gate is the active node: it keeps its label and its count to the end", () => {
  const atGate = [node("Types", "done", 4, 4), node("Producer", "done", 6, 6), node("Render", "done", 7, 7), node("Docs", "done", 4, 4), gate("active", 3, 5)];
  assert.equal(text(atGate, 60), "✓ Types  ✓ Producer  ✓ Render  ✓ Docs  ◈ accept 3/5");
  assert.equal(text(atGate, 37, "compact"), "✓✓✓✓ ◈ accept 3/5");
  for (let room = 30; room >= 5; room -= 1) assert.match(text(atGate, room, "compact"), /◈.* 3\/5$/, String(room));
  assert.equal(text([...atGate.slice(0, 4), gate("done", 5, 5)], 37, "compact"), "✓✓✓✓ ◆ 5/5");
  // A gate without a count, such as Plan's confirmation.
  const plan = [node("inspect", "done"), node("scope", "active"), node("write", "pending"), node("critic", "pending"), { label: "confirm", state: "pending" as const, gate: true as const }];
  assert.equal(text(plan, 60), "✓ inspect  ◉ scope  · write  · critic  ◇ confirm");
  assert.equal(text(plan, 37, "compact"), "✓ ◉ scope ·· ◇");
});

test("thirty-one phases fit the list row and the board workspace with the active count kept", () => {
  // Phases can finish out of order, so done and pending nodes mix on both sides of the active one.
  const phases = (active: number) => Array.from({ length: 31 }, (_, index) =>
    node(`Phase number ${index + 1}`, index === active ? "active" : index % 4 === 1 || index > active + 6 ? "pending" : "done", index === active ? 3 : 0, 7));
  for (const active of [0, 12, 30]) {
    const stages = [...phases(active), gate("pending", 0, 5)];
    // 37 value cells in the 50-cell list, 35 with Nerd Font field icons, 25 in the 34-cell board workspace.
    for (const room of [120, 60, 37, 35, 25]) {
      const line = text(stages, room, "compact");
      assert.ok(visibleWidth(line) <= room, `${active} at ${room}: ${line} (${visibleWidth(line)})`);
      assert.match(line, /◉.* 3\/7/, `${active} at ${room}: ${line}`);
      assert.match(line, /◇/, `${active} at ${room}: ${line}`);
    }
  }
  const stages = [...phases(12), gate("pending", 0, 5)];
  // Long runs of one state become a glyph and a number before the label is cut.
  assert.equal(text(stages, 60, "compact"), "✓ · ✓✓✓ · ✓✓✓ · ✓✓ ◉ Phase number 13 3/7 · ✓✓✓ · ✓ ·12 ◇ 0/5");
  // The last rungs trade node order for a count per state, then drop the sides.
  assert.equal(text(stages, 25, "compact"), "✓9 ·3 ◉ 3/7 ✓4 ·14 ◇");
  assert.equal(text(stages, 12, "compact"), "◉ 3/7 ◇");
  const atGate = [...Array.from({ length: 31 }, (_, index) => node(`P${index}`, "done", 5, 5)), gate("active", 2, 5)];
  assert.equal(text(atGate, 25, "compact"), "✓31 ◈ accept 2/5");
});

test("an active label is cut by display cells, with the mark set's own ellipsis", () => {
  const wide = [node("done", "done"), node("画面の描画を直す", "active", 3, 7), gate("pending", 0, 5)];
  // Each character is two cells: the cut keeps whole characters within the cells the rung allows.
  for (let room = 30; room >= 9; room -= 1) {
    const line = text(wide, room, "compact");
    assert.ok(visibleWidth(line) <= room, `${room}: ${line} (${visibleWidth(line)})`);
    assert.match(line, / 3\/7/, `${room}: ${line}`);
  }
  assert.equal(text(wide, 21, "compact"), "✓ ◉ 画面の… 3/7 ◇ 0/5");
  const plain = fitStepper([node("Rendering", "active", 3, 7)], undefined, 14, "compact", { ...unicode, ellipsis: "..." }).map((part) => part.text).join("");
  assert.equal(plain, "◉ Rende... 3/7");
  // A wide character with a three-cell ellipsis needs five cells: the label stays until not even that fits.
  const ascii = (room: number) => fitStepper(wide, undefined, room, "compact", { ...unicode, ellipsis: "..." }).map((part) => part.text).join("");
  assert.deepEqual([ascii(19), ascii(15), ascii(14)], ["✓ ◉ 画... 3/7 ◇ 0/5", "✓ ◉ 画... 3/7 ◇", "✓ ◉ 3/7 ◇"]);
});

test("a stepper without an active node shows every node in its state", () => {
  assert.equal(text([node("archive", "done"), node("commit", "done")], 40), "✓ archive  ✓ commit");
  assert.equal(text([node("a", "pending"), node("b", "pending")], 40, "compact"), "··");
  assert.equal(text([node("tasks", "active", 3, 9), gate("pending", 0, 2)], 40, "compact"), "◉ tasks 3/9 ◇ 0/2");
});

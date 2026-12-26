import test from "node:test";
import assert from "node:assert/strict";
import { BOARD_COLUMN_MIN, boardDockRows, boardShape, columnWidth, pairedCards, splitBoardRows, windowCards } from "../src/tui/board-geometry.js";

test("a wider window never loses its columns, and each column keeps its minimum", () => {
  for (const steps of [1, 2, 3, 5, 7, 9]) {
    let columns = false;
    for (let width = 30; width <= 320; width += 1) {
      const shape = boardShape(width, steps);
      assert.ok(!columns || shape.columns === steps, `${steps} steps stack again at ${width}`);
      columns = shape.columns > 0;
      if (columns) assert.ok(columnWidth(shape.listWidth, steps) >= BOARD_COLUMN_MIN && columnWidth(shape.listWidth, steps) * steps + 2 * (steps - 1) <= shape.listWidth, `${steps} steps at ${width}`);
      else if (shape.preview === "side") assert.ok(shape.listWidth >= 80);
      assert.equal(shape.listWidth + (shape.preview === "side" ? shape.previewWidth + 1 : 0), width);
    }
    assert.ok(columns || steps > 11);
  }
});

test("five steps get columns from 118 and the preview beside them from 163", () => {
  assert.equal(boardShape(117, 5).columns, 0);
  assert.deepEqual([boardShape(118, 5).columns, boardShape(118, 5).preview], [5, "dock"]);
  assert.equal(boardShape(162, 5).preview, "dock");
  assert.deepEqual([boardShape(163, 5).preview, boardShape(163, 5).previewWidth, columnWidth(boardShape(163, 5).listWidth, 5)], ["side", 44, 22]);
  assert.equal(boardShape(200, 5).previewWidth, 60);
  // Seven steps still take the narrower preview where the wide one would stack them.
  assert.deepEqual([boardShape(211, 7).preview, boardShape(211, 7).previewWidth], ["side", 44]);
  // Stacked lanes take it beside them once they keep 80 cells.
  assert.deepEqual([boardShape(124, 7).preview, boardShape(125, 7).preview, boardShape(125, 7).columns], ["dock", "side", 0]);
  assert.deepEqual([boardShape(124, 0).preview, boardShape(125, 0).preview], ["dock", "side"]);
});

test("OTHER ACTIVE pairs its cards once each keeps 60 cells", () => {
  assert.deepEqual(pairedCards(121), { perRow: 1, cardWidth: 121 });
  assert.deepEqual(pairedCards(122), { perRow: 2, cardWidth: 60 });
});

test("the docked preview takes a quarter of the body, ten rows at most", () => {
  assert.deepEqual([11, 12, 14, 22, 37, 48].map(boardDockRows), [0, 4, 4, 5, 9, 10]);
});

test("rows go to both sections, unused column rows to OTHER ACTIVE, and short windows to the selection", () => {
  assert.deepEqual(splitBoardRows(40, { packed: 20, full: 24 }, 9, false), { columns: 24, gap: 1, other: 9 });
  assert.deepEqual(splitBoardRows(32, { packed: 20, full: 24 }, 9, false), { columns: 22, gap: 1, other: 9 });
  assert.deepEqual(splitBoardRows(30, { packed: 40, full: 50 }, 30, false), { columns: 17, gap: 1, other: 12 });
  assert.deepEqual(splitBoardRows(30, { packed: 8, full: 8 }, 30, false), { columns: 8, gap: 1, other: 21 });
  assert.deepEqual(splitBoardRows(30, { packed: 40, full: 50 }, 5, true), { columns: 24, gap: 1, other: 5 });
  assert.deepEqual(splitBoardRows(10, { packed: 40, full: 50 }, 9, false), { columns: 9, gap: 0, other: 1 });
  assert.deepEqual(splitBoardRows(10, { packed: 40, full: 50 }, 9, true), { columns: 1, gap: 0, other: 9 });
  assert.deepEqual(splitBoardRows(20, { packed: 40, full: 50 }, 0, false), { columns: 20, gap: 0, other: 0 });
});

test("a split never takes more rows than there are", () => {
  for (let rows = 1; rows <= 60; rows += 1) for (const packed of [2, 6, 14, 40]) for (const other of [0, 3, 9, 30]) for (const inOther of [false, true]) {
    const split = splitBoardRows(rows, { packed, full: packed + 4 }, other, inOther);
    assert.ok(split.columns >= 0 && split.other >= 0 && split.columns + split.gap + split.other <= rows, JSON.stringify({ rows, packed, other, split }));
  }
});

test("a window shows the selection whole, moves one card at a time, and reserves its indicators", () => {
  const heights = [4, 3, 5, 3, 4, 3, 3, 5, 4, 3, 3, 4];
  const rowsOf = (from: number, to: number) => heights.slice(from, to).reduce((sum, rows) => sum + rows, 0);
  for (let capacity = 7; capacity <= 50; capacity += 1) {
    let last = 0;
    for (let selected = 0; selected < heights.length; selected += 1) {
      const window = windowCards(heights.length, capacity, selected, rowsOf);
      assert.ok(window.from <= selected && selected < window.to, `selection ${selected} at ${capacity}`);
      assert.ok(rowsOf(window.from, window.to) + Number(window.above) + Number(window.below) <= capacity);
      assert.deepEqual([window.above, window.below], [window.from > 0, window.to < heights.length]);
      assert.ok(window.from >= last && window.from - last <= 2, `jump from ${last} to ${window.from}`);
      last = window.from;
    }
  }
  // Without the selection a lane starts at its top.
  assert.deepEqual(windowCards(12, 9, -1, rowsOf), { from: 0, to: 2, above: false, below: true });
  // A selected card that fills the lane keeps its rows; one spare row names the cards above.
  assert.deepEqual(windowCards(12, 5, 2, rowsOf), { from: 2, to: 3, above: false, below: false });
  assert.deepEqual(windowCards(12, 6, 2, rowsOf), { from: 2, to: 3, above: true, below: false });
  assert.deepEqual(windowCards(12, 3, -1, rowsOf), { from: 0, to: 1, above: false, below: true });
  assert.deepEqual(windowCards(0, 6, -1, rowsOf), { from: 0, to: 0, above: false, below: false });
});

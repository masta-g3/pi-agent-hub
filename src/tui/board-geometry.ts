/** Pure sizes and windows of the workflow board; `layout.ts` draws into them. */

/** The narrowest column a step may get, and the cells between two columns or cards. */
export const BOARD_COLUMN_MIN = 22;
export const BOARD_GAP = 2;
/** The preview beside the board, wider once the window has the cells to spare. */
const PREVIEW_WIDTH = 44;
const PREVIEW_WIDE = 60;
const PREVIEW_WIDE_MIN_WIDTH = 200;
/** Stacked lanes keep this width before the preview may stand beside them. */
const STACKED_MIN = 80;
/** Two OTHER ACTIVE cards share a row once each gets this width. */
const PAIR_MIN = 60;

export interface BoardShape {
  /** Steps drawn as columns; 0 stacks the lanes. */
  columns: number;
  listWidth: number;
  preview: "side" | "dock";
  previewWidth: number;
}

/**
 * Columns depend on the window alone, never on where the preview goes, so widening a window can only turn
 * stacked lanes into columns. The preview stands beside them once they still fit there, else it docks.
 */
export function boardShape(width: number, steps: number): BoardShape {
  const need = steps * BOARD_COLUMN_MIN + (steps - 1) * BOARD_GAP;
  const columns = steps > 0 && width >= need ? steps : 0;
  const keep = columns ? need : STACKED_MIN;
  const previewWidth = (width >= PREVIEW_WIDE_MIN_WIDTH ? [PREVIEW_WIDE, PREVIEW_WIDTH] : [PREVIEW_WIDTH]).find((cells) => width - cells - 1 >= keep) ?? 0;
  const listWidth = previewWidth ? width - previewWidth - 1 : width;
  return { columns, listWidth, preview: previewWidth ? "side" : "dock", previewWidth };
}

/** One width for every column; the cells left over stay blank at the right. */
export function columnWidth(width: number, columns: number): number {
  return Math.floor((width - (columns - 1) * BOARD_GAP) / columns);
}

/** The cards per row of OTHER ACTIVE, and the width of each. */
export function pairedCards(width: number): { perRow: number; cardWidth: number } {
  const half = columnWidth(width, 2);
  return half >= PAIR_MIN ? { perRow: 2, cardWidth: half } : { perRow: 1, cardWidth: width };
}

/** Rows of the docked preview: a quarter of the body, 10 at most and 4 at least (identity, one fact, keys), and none in a very short window. */
export function boardDockRows(body: number): number {
  return body < 12 ? 0 : Math.max(4, Math.min(10, Math.floor(body * 0.25)));
}

/** The rows a column needs for its heading, its rule and one whole request card with its indicators. */
const COLUMN_SECTION_MIN = 8;

/**
 * Shares the body between the columns and OTHER ACTIVE below them. OTHER ACTIVE takes the rows it needs up to
 * 40%, and then what the columns leave unused, before either clips. A window too short for both gives its rows
 * to the section of the selected card; the other keeps its heading. `full` counts the blank rows between cards.
 */
export function splitBoardRows(rows: number, columns: { packed: number; full: number }, other: number, selectedInOther: boolean): { columns: number; gap: number; other: number } {
  if (!other) return { columns: Math.min(rows, columns.full), gap: 0, other: 0 };
  if (columns.packed + 1 + other > rows) {
    if (columns.packed + other <= rows) return { columns: rows - other, gap: 0, other };
    const share = Math.floor(rows * 0.4);
    if (rows - 1 - share < COLUMN_SECTION_MIN) return selectedInOther ? { columns: Math.min(1, rows - 1), gap: 0, other: Math.max(1, rows - 1) } : { columns: Math.max(0, rows - 1), gap: 0, other: Math.min(1, rows) };
    const otherRows = Math.min(other, Math.max(share, rows - 1 - columns.packed));
    return { columns: rows - 1 - otherRows, gap: 1, other: otherRows };
  }
  return { columns: Math.min(columns.full, rows - 1 - other), gap: 1, other };
}

export interface BoardWindow {
  from: number;
  to: number;
  /** Whether a row says how many cards are hidden before `from` and after `to`. */
  above: boolean;
  below: boolean;
}

/**
 * The first window over `count` cards that shows the selected one whole, with its next neighbor when both fit.
 * It depends only on the selection, so a column scrolls one card at a time in both directions. `rowsOf` gives
 * the rows of a range, with its headings and gaps. Indicator rows are reserved before the cards are fitted;
 * a card too tall for that keeps its rows and the indicators take what is left. `selected` is -1 in a lane
 * without the selection, which then starts at its top.
 */
export function windowCards(count: number, capacity: number, selected: number, rowsOf: (from: number, to: number) => number): BoardWindow {
  if (!count || capacity <= 0) return { from: 0, to: 0, above: false, below: count > 0 && capacity > 0 };
  if (rowsOf(0, count) <= capacity) return { from: 0, to: count, above: false, below: false };
  const at = Math.max(0, selected);
  const endFrom = (from: number) => {
    let to = from;
    while (to < count && rowsOf(from, to + 1) + (from > 0 ? 1 : 0) + (to + 1 < count ? 1 : 0) <= capacity) to += 1;
    return to;
  };
  for (const until of selected < 0 ? [1] : [Math.min(count, at + 2), at + 1]) {
    for (let from = 0; from <= at; from += 1) {
      const to = endFrom(from);
      if (to >= until) return { from, to, above: from > 0, below: to < count };
    }
  }
  const spare = capacity - rowsOf(at, at + 1);
  // Nothing selected here: a card cut to the lane still says how many follow it.
  if (selected < 0) return { from: 0, to: 1, above: false, below: count > 1 && capacity >= 3 };
  const above = at > 0 && spare > 0;
  return { from: at, to: at + 1, above, below: at + 1 < count && spare > (above ? 1 : 0) };
}

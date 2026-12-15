import test from "node:test";
import assert from "node:assert/strict";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { pad, truncate } from "../src/tui/layout.js";
import { glyphs } from "../src/tui/glyphs.js";

// The formulas before the fast path: always run the truncation scan.
const scanTruncate = (value: string, width: number) => width <= 1 ? "" : truncateToWidth(value, width, glyphs.ellipsis);
const scanPad = (value: string, width: number) => {
  const text = scanTruncate(value, width);
  return `${text}${" ".repeat(Math.max(0, width - visibleWidth(text)))}`;
};

test("pad and truncate keep their output for styled, wide, exact and over-wide values", () => {
  const values = [
    "", "plain", "exactly10!", "\u001b[1mbold\u001b[22m", "\u001b[38;2;1;2;3mcolored text that runs long\u001b[39m",
    "テスト雪", "emoji 🚀 row", "\u001b[7m雪国\u001b[27m tail", "tab\there", "\u001b]8;;https://x\u0007link\u001b]8;;\u0007",
    "mixed \u001b[2mdim 雪\u001b[22m and more text", "a\u0000b",
    // Escape codes or tabs inside a grapheme cluster: pi-tui measures the runs apart when truncating.
    "👩‍\u001b[31m💻\u001b[39m", "e\u001b[1m\u0301\u001b[22m x", "🇺\u001b[2m🇸\u001b[22m", "👍\u001b[2m🏽\u001b[22m", "\u1100\u001b[1m\u1161\u001b[22m", "ｶ\u001b[1m\uff9e\u001b[22m", "\r\u001b[1m\n\u001b[22m", "lone \u001b x", "\u0915\u0937\t\ud83c\udffd", "xxa\u{16D63}\u001b[31m\u{16D67}", "xxa\u{113D1}\u001b[31m\u{11392}", "\u001b[2m│ ● … 雪 \ue0b6\u001b[22m",
  ];
  for (const value of values) {
    for (let width = -1; width <= visibleWidth(value) + 2; width++) {
      assert.equal(pad(value, width), scanPad(value, width), `pad ${JSON.stringify(value)} @${width}`);
      assert.equal(truncate(value, width), scanTruncate(value, width), `truncate ${JSON.stringify(value)} @${width}`);
    }
  }
});

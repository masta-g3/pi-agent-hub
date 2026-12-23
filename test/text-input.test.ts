import test from "node:test";
import assert from "node:assert/strict";
import { StdinBuffer } from "@earendil-works/pi-tui";
import { backspaceText, backspaceWord, createTextInput, deleteText, deleteWord, editKey, editMultilineInput, editTextInput, insertText, isEnterKey, moveCursor, moveCursorEnd, moveCursorHome, moveCursorWordLeft, moveCursorWordRight, renderTextInput, textRows, type TextInputState } from "../src/tui/text-input.js";
import { renderCursorRows } from "../src/tui/layout.js";

const LEFT = "\u001b[D";
const RIGHT = "\u001b[C";
const HOME = "\u001b[H";
const END = "\u001b[F";
const CTRL_A = "\u0001";
const CTRL_E = "\u0005";
const CTRL_LEFT = "\u001b[1;5D";
const ALT_LEFT = "\u001b[1;3D";
const CTRL_RIGHT = "\u001b[1;5C";
const ALT_RIGHT = "\u001b[1;3C";
const BACKSPACE = "\u007f";
const DELETE = "\u001b[3~";
const CTRL_BACKSPACE = "\u001b[127;5u";
const ALT_BACKSPACE = "\u001b[127;3u";
const CTRL_W = "\u0017";
const CTRL_DELETE = "\u001b[3;5~";
const ALT_DELETE = "\u001b[3;3~";
const ALT_D = "\u001bd";
const PASTE_START = "\u001b[200~";
const PASTE_END = "\u001b[201~";

test("text input renders a clamped cursor with a configurable marker", () => {
  assert.equal(renderTextInput(createTextInput("a🙂c", 2)), "a🙂█c");
  assert.equal(renderTextInput(createTextInput("api", 1), "▌"), "a▌pi");
  assert.equal(renderTextInput({ value: "api", cursor: -1 }), "█api");
  assert.equal(renderTextInput({ value: "api", cursor: 99 }), "api█");
});

test("text input recognizes every compatible Enter sequence", () => {
  assert.equal(isEnterKey("\n"), true);
  assert.equal(isEnterKey("\r"), true);
  assert.equal(isEnterKey("x"), false);
});

test("text input inserts and deletes at cursor", () => {
  const start = createTextInput("api", 1);
  const inserted = insertText(start, "-x");
  assert.deepEqual(inserted, { value: "a-xpi", cursor: 3 });
  assert.deepEqual(backspaceText(inserted), { value: "a-pi", cursor: 2 });
  assert.deepEqual(deleteText(moveCursor(inserted, -1)), { value: "a-pi", cursor: 2 });
});

test("text input moves by character home and end", () => {
  const input = createTextInput("api", 1);
  assert.equal(moveCursor(input, -10).cursor, 0);
  assert.equal(moveCursor(input, 10).cursor, 3);
  assert.equal(moveCursorHome(input).cursor, 0);
  assert.equal(moveCursorEnd(input).cursor, 3);
});

test("text input moves and deletes by word", () => {
  const input = createTextInput("alpha beta gamma", 16);
  assert.deepEqual(moveCursorWordLeft(input), { value: "alpha beta gamma", cursor: 11 });
  assert.deepEqual(moveCursorWordRight(createTextInput("alpha beta gamma", 6)), { value: "alpha beta gamma", cursor: 11 });
  assert.deepEqual(backspaceWord(createTextInput("alpha beta gamma", 11)), { value: "alpha gamma", cursor: 6 });
  assert.deepEqual(deleteWord(createTextInput("alpha beta gamma", 6)), { value: "alpha gamma", cursor: 6 });
});

test("editKey classifies navigation separately from edits", () => {
  assert.equal(editKey(LEFT)?.kind, "move");
  assert.equal(editKey(RIGHT)?.kind, "move");
  assert.equal(editKey(HOME)?.kind, "move");
  assert.equal(editKey(CTRL_A)?.kind, "move");
  assert.equal(editKey(END)?.kind, "move");
  assert.equal(editKey(CTRL_E)?.kind, "move");
  assert.equal(editKey(CTRL_LEFT)?.kind, "move");
  assert.equal(editKey(ALT_LEFT)?.kind, "move");
  assert.equal(editKey(CTRL_RIGHT)?.kind, "move");
  assert.equal(editKey(ALT_RIGHT)?.kind, "move");

  assert.equal(editKey(BACKSPACE)?.kind, "edit");
  assert.equal(editKey(DELETE)?.kind, "edit");
  assert.equal(editKey(CTRL_BACKSPACE)?.kind, "edit");
  assert.equal(editKey(ALT_BACKSPACE)?.kind, "edit");
  assert.equal(editKey(CTRL_W)?.kind, "edit");
  assert.equal(editKey(CTRL_DELETE)?.kind, "edit");
  assert.equal(editKey(ALT_DELETE)?.kind, "edit");
  assert.equal(editKey(ALT_D)?.kind, "edit");
  assert.equal(editKey("x")?.kind, "edit");

  assert.equal(editKey("\t"), undefined);
  assert.equal(editKey("\u0002"), undefined);
});

test("editTextInput applies classified editing keys", () => {
  let input = createTextInput("alpha beta", 5);
  input = editTextInput("-", input)!;
  assert.deepEqual(input, { value: "alpha- beta", cursor: 6 });
  assert.deepEqual(editTextInput(CTRL_LEFT, input), { value: "alpha- beta", cursor: 0 });
  assert.deepEqual(editTextInput(ALT_RIGHT, createTextInput("alpha beta", 0)), { value: "alpha beta", cursor: 6 });
  assert.deepEqual(editTextInput(CTRL_W, createTextInput("alpha beta", 10)), { value: "alpha ", cursor: 6 });
  assert.deepEqual(editTextInput(ALT_D, createTextInput("alpha beta", 0)), { value: "beta", cursor: 0 });
});

test("editTextInput inserts a bracketed paste at the cursor as single-line text", () => {
  const paste = `${PASTE_START}one\r\ntwo\nthree\rfour🙂${PASTE_END}`;
  assert.equal(editKey(paste)?.kind, "edit");
  assert.deepEqual(editTextInput(paste, createTextInput("ac", 1)), {
    value: "aone two three four🙂c",
    cursor: 20,
  });
});

test("bracketed paste treats embedded controls as text instead of editing commands", () => {
  const paste = `${PASTE_START}x${LEFT}y${BACKSPACE}z\tend${PASTE_END}`;
  assert.deepEqual(editTextInput(paste, createTextInput("tail", 0)), {
    value: "x[Dyz endtail",
    cursor: 9,
  });
});

const drawn = (value: string, width: number) => textRows(value, width).map((row) => row.text);

test("multiline rows wrap by display width and keep indentation, blank lines and repeated spaces", () => {
  assert.deepEqual(drawn("keep the schema", 9), ["keep the ", "schema"]);
  assert.deepEqual(drawn("  indented\n\nlast  words", 20), ["  indented", "", "last  words"]);
  assert.deepEqual(drawn("abcdefghij", 4), ["abcd", "efgh", "ij"]);
  assert.deepEqual(drawn("界界界", 5), ["界界", "界"]);
  assert.deepEqual(drawn("👨‍👩‍👧👨‍👩‍👧", 2), ["👨‍👩‍👧", "👨‍👩‍👧"]);
  assert.deepEqual(drawn("a\tb", 20), ["a   b"]);
  assert.deepEqual(drawn("", 20), [""]);
  assert.deepEqual(textRows("ab\ncd", 9).map(({ start, end }) => [start, end]), [[0, 2], [3, 5]]);
  const value = "one  two\tthree\n\n  four 界 five";
  for (let width = 3; width < 30; width += 1) {
    const chars = [...value];
    const rows = textRows(value, width);
    assert.equal(rows.map((row, index) => `${index && chars[row.start - 1] === "\n" && rows[index - 1]!.end < row.start ? "\n" : ""}${chars.slice(row.start, row.end).join("")}`).join(""), value, `width ${width}`);
  }
});

test("multiline editing keeps text literal and moves by drawn rows", () => {
  const edit = (state: TextInputState, ...keys: string[]) => keys.reduce((current, key) => editMultilineInput(key, current, 10)!, state);
  let state = edit(createTextInput(), "\t", "a", "\n", `${PASTE_START}\tx  y\r\n\r\nz\u001b[31m${PASTE_END}`);
  assert.equal(state.value, "\ta\n\tx  y\n\nz");
  state = createTextInput("abcdef\nx\nabcdef", 5);
  const down = "\u001b[B", up = "\u001b[A";
  assert.equal(edit(state, down).cursor, 8);
  assert.equal(edit(state, HOME).cursor, 0);
  assert.equal(edit(createTextInput(state.value, 12), HOME).cursor, 9);
  assert.equal(edit(createTextInput(state.value, 0), END).cursor, 6);
  assert.equal(edit(state, up).cursor, 0);
  assert.equal(edit(createTextInput(state.value, 10), down).cursor, 15);
  // Soft-wrapped rows are rows too.
  assert.equal(edit(createTextInput("one two three four", 2), down).cursor, 10);
  assert.equal(edit(createTextInput("one two three four", 10), up).cursor, 2);
  assert.equal(edit(state, "\u0015").value, "");
});

test("the multiline viewport keeps the cursor row visible and its rows inside the width", () => {
  const value = Array.from({ length: 30 }, (_, index) => `line ${index}`).join("\n");
  assert.deepEqual(renderCursorRows(createTextInput(value), 12, 3), ["line 27", "line 28", "line 29█"]);
  assert.deepEqual(renderCursorRows(createTextInput(value, 0), 12, 3), ["█line 0", "line 1", "line 2"]);
  assert.deepEqual(renderCursorRows(createTextInput("\tab", 1), 12, 3), ["    █ab"]);
  assert.deepEqual(renderCursorRows(createTextInput("abcdefghi", 9), 10, 2), ["abcdefghi█"]);
});

test("a very large paste is inserted whole", () => {
  const text = "x".repeat(400_000);
  assert.equal(insertText(createTextInput("ab", 1), text).value, `a${text}b`);
});

test("multiline editing never stops inside or splits a joined character", () => {
  const family = "👨‍👩‍👧";
  const size = [...family].length;
  const value = `ab\n${family}x`;
  const edit = (cursor: number, key: string) => editMultilineInput(key, createTextInput(value, cursor), 20)!;
  assert.equal(edit(1, "\u001b[B").cursor, 3, "column one is inside the character, so the cursor stays before it");
  assert.equal(edit(2, "\u001b[B").cursor, 3 + size);
  assert.equal(edit(3, RIGHT).cursor, 3 + size);
  assert.equal(edit(3 + size, LEFT).cursor, 3);
  assert.equal(edit(3, LEFT).cursor, 2);
  assert.deepEqual(edit(3 + size, BACKSPACE), { value: "ab\nx", cursor: 3 });
  assert.deepEqual(edit(3, DELETE), { value: "ab\nx", cursor: 3 });
  assert.deepEqual(edit(3, BACKSPACE), { value: `ab${family}x`, cursor: 2 });
  assert.equal(edit(0, BACKSPACE).value, value);
});

test("an emoji delivered as two input units moves the cursor once", () => {
  const units: string[] = [];
  const buffer = new StdinBuffer();
  buffer.on("data", (data) => { units.push(data); });
  buffer.process("🙂!");
  buffer.destroy();
  assert.deepEqual(units.reduce((state, unit) => editTextInput(unit, state)!, createTextInput("ab", 1)), { value: "a🙂!b", cursor: 3 });
});

import { glyphs } from "./glyphs.js";
import { Key, matchesKey, visibleWidth } from "@earendil-works/pi-tui";
import { conversationText } from "../core/conversation.js";

export interface TextInputState {
  value: string;
  cursor: number;
}

export function createTextInput(value = "", cursor = charLength(value)): TextInputState {
  return normalizeTextInput({ value, cursor });
}

export function normalizeTextInput(state: TextInputState): TextInputState {
  return { ...state, cursor: Math.max(0, Math.min(state.cursor, charLength(state.value))) };
}

export function isEnterKey(data: string): boolean {
  return matchesKey(data, Key.enter) || matchesKey(data, Key.return) || data === "\r";
}

export function renderTextInput(input: TextInputState, marker = glyphs.cursor): string {
  const chars = [...input.value];
  const cursor = Math.max(0, Math.min(input.cursor, chars.length));
  return `${chars.slice(0, cursor).join("")}${marker}${chars.slice(cursor).join("")}`;
}

export function insertText(state: TextInputState, text: string): TextInputState {
  const input = normalizeTextInput(state);
  const chars = charsOf(input.value);
  // Pi delivers a typed emoji as two units, which join into one character here.
  const before = chars.slice(0, input.cursor).join("") + text;
  return { value: before + chars.slice(input.cursor).join(""), cursor: charLength(before) };
}

export function backspaceText(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  if (input.cursor === 0) return input;
  const chars = charsOf(input.value);
  chars.splice(input.cursor - 1, 1);
  return { value: chars.join(""), cursor: input.cursor - 1 };
}

export function deleteText(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  const chars = charsOf(input.value);
  if (input.cursor >= chars.length) return input;
  chars.splice(input.cursor, 1);
  return { value: chars.join(""), cursor: input.cursor };
}

export function moveCursor(state: TextInputState, delta: number): TextInputState {
  const input = normalizeTextInput(state);
  return normalizeTextInput({ ...input, cursor: input.cursor + delta });
}

export function moveCursorHome(state: TextInputState): TextInputState {
  return { ...state, cursor: 0 };
}

export function moveCursorEnd(state: TextInputState): TextInputState {
  return { ...state, cursor: charLength(state.value) };
}

export function moveCursorWordLeft(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  const chars = charsOf(input.value);
  let cursor = input.cursor;
  while (cursor > 0 && isWordSpace(chars[cursor - 1]!)) cursor -= 1;
  while (cursor > 0 && !isWordSpace(chars[cursor - 1]!)) cursor -= 1;
  return { ...input, cursor };
}

export function moveCursorWordRight(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  const chars = charsOf(input.value);
  let cursor = input.cursor;
  while (cursor < chars.length && !isWordSpace(chars[cursor]!)) cursor += 1;
  while (cursor < chars.length && isWordSpace(chars[cursor]!)) cursor += 1;
  return { ...input, cursor };
}

export function backspaceWord(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  const start = moveCursorWordLeft(input).cursor;
  if (start === input.cursor) return input;
  const chars = charsOf(input.value);
  chars.splice(start, input.cursor - start);
  if (start > 0 && chars[start - 1] === " " && chars[start] === " ") chars.splice(start, 1);
  return { value: chars.join(""), cursor: start };
}

export function deleteWord(state: TextInputState): TextInputState {
  const input = normalizeTextInput(state);
  const end = moveCursorWordRight(input).cursor;
  if (end === input.cursor) return input;
  const chars = charsOf(input.value);
  chars.splice(input.cursor, end - input.cursor);
  if (input.cursor > 0 && chars[input.cursor - 1] === " " && chars[input.cursor] === " ") chars.splice(input.cursor, 1);
  return { value: chars.join(""), cursor: input.cursor };
}

export interface EditKey {
  kind: "move" | "edit";
  apply(state: TextInputState): TextInputState;
}

export function editKey(data: string): EditKey | undefined {
  const paste = bracketedPaste(data);
  if (paste !== undefined) return { kind: "edit", apply: (state) => insertText(state, paste) };
  if (matchesKey(data, Key.left)) return { kind: "move", apply: (state) => moveCursor(state, -1) };
  if (matchesKey(data, Key.right)) return { kind: "move", apply: (state) => moveCursor(state, 1) };
  if (matchesKey(data, Key.home) || matchesKey(data, Key.ctrl("a"))) return { kind: "move", apply: moveCursorHome };
  if (matchesKey(data, Key.end) || matchesKey(data, Key.ctrl("e"))) return { kind: "move", apply: moveCursorEnd };
  if (wordLeft(data)) return { kind: "move", apply: moveCursorWordLeft };
  if (wordRight(data)) return { kind: "move", apply: moveCursorWordRight };
  if (matchesKey(data, Key.backspace)) return { kind: "edit", apply: backspaceText };
  if (matchesKey(data, Key.delete)) return { kind: "edit", apply: deleteText };
  if (wordBackspace(data)) return { kind: "edit", apply: backspaceWord };
  if (wordDelete(data)) return { kind: "edit", apply: deleteWord };
  if (isPrintable(data)) return { kind: "edit", apply: (state) => insertText(state, data) };
  return undefined;
}

export function editTextInput(data: string, state: TextInputState): TextInputState | undefined {
  return editKey(data)?.apply(state);
}

/** One drawn row of a multiline value: `start` and `end` are code point offsets, without the line break. */
export interface TextRow {
  start: number;
  end: number;
  text: string;
}

const TAB_CELLS = 4;
const graphemes = new Intl.Segmenter();

/** The characters a reader sees: joined emoji and combining marks stay one. */
function characters(text: string): string[] {
  return /^[\t\n -~]*$/.test(text) ? charsOf(text) : [...graphemes.segment(text)].map(({ segment }) => segment);
}

/** A character at display column `column`; tabs become spaces only here, never in the value. */
function drawn(char: string, column: number): { text: string; width: number } {
  if (char === "\t") {
    const width = TAB_CELLS - column % TAB_CELLS;
    return { text: " ".repeat(width), width };
  }
  return { text: char, width: char >= " " && char <= "~" ? 1 : visibleWidth(char) };
}

/** Wraps by display width after a space where one fits; indentation, repeated spaces and blank lines stay. */
export function textRows(value: string, width: number): TextRow[] {
  const rows: TextRow[] = [];
  let offset = 0;
  for (const line of value.split("\n")) {
    const chars = characters(line);
    let first = 0;
    do {
      let text = "";
      let column = 0;
      let next = first;
      let word: { next: number; text: string } | undefined;
      let indent = true;
      while (next < chars.length) {
        const char = drawn(chars[next]!, column);
        if (column + char.width > width && next > first) break;
        const space = isWordSpace(chars[next]!);
        text += char.text;
        column += char.width;
        next += 1;
        if (!space) indent = false;
        else if (!indent) word = { next, text };
      }
      if (next < chars.length && word) ({ next, text } = word);
      const length = charLength(chars.slice(first, next).join(""));
      rows.push({ start: offset, end: offset + length, text });
      offset += length;
      first = next;
    } while (first < chars.length);
    offset += 1;
  }
  return rows;
}

/** The row that shows the cursor; at a soft wrap that is the later row. */
export function cursorRow(rows: readonly TextRow[], cursor: number): number {
  const next = rows.findIndex((row) => row.start > cursor);
  return (next < 0 ? rows.length : next) - 1;
}

/** The text a row draws before the cursor, with tabs expanded. */
export function rowTextBefore(row: TextRow, value: string, cursor: number): string {
  let text = "";
  for (const char of charsOf(value).slice(row.start, cursor)) text += drawn(char, visibleWidth(text)).text;
  return text;
}

/** Moves by drawn rows and keeps the display column; past the first or last row it goes to that end. */
export function moveCursorRows(state: TextInputState, delta: number, width: number): TextInputState {
  const input = normalizeTextInput(state);
  const rows = textRows(input.value, width);
  const from = cursorRow(rows, input.cursor);
  if (delta < 0 && from === 0) return moveCursorHome(input);
  if (delta > 0 && from === rows.length - 1) return moveCursorEnd(input);
  const index = Math.max(0, Math.min(rows.length - 1, from + delta));
  const goal = visibleWidth(rowTextBefore(rows[from]!, input.value, input.cursor));
  const row = rows[index]!;
  const chars = characters(charsOf(input.value).slice(row.start, row.end).join(""));
  // A soft-wrapped row's end is the next row's start, so its last position is one character before it.
  if (rows[index + 1]?.start === row.end) chars.pop();
  let cursor = row.start;
  let column = 0;
  for (const char of chars) {
    column += drawn(char, column).width;
    if (column > goal) break;
    cursor += charLength(char);
  }
  return { ...input, cursor };
}

/** The cursor one visible character away. */
function characterStep(input: TextInputState, delta: -1 | 1): number {
  let start = 0;
  for (const char of characters(input.value)) {
    const end = start + charLength(char);
    if (delta < 0 ? end >= input.cursor : end > input.cursor) return delta < 0 ? start : end;
    start = end;
  }
  return start;
}

function deleteTo(input: TextInputState, to: number): TextInputState {
  const chars = charsOf(input.value);
  const cursor = Math.min(input.cursor, to);
  chars.splice(cursor, Math.abs(to - input.cursor));
  return { value: chars.join(""), cursor };
}

function moveCursorLineEdge(state: TextInputState, edge: "start" | "end"): TextInputState {
  const input = normalizeTextInput(state);
  const chars = charsOf(input.value);
  let cursor = input.cursor;
  if (edge === "start") while (cursor > 0 && chars[cursor - 1] !== "\n") cursor -= 1;
  else while (cursor < chars.length && chars[cursor] !== "\n") cursor += 1;
  return { ...input, cursor };
}

/** Literal multiline editing: tabs and line breaks stay as typed or pasted. Enter is the caller's. */
export function editMultilineInput(data: string, state: TextInputState, width: number): TextInputState | undefined {
  if (matchesKey(data, Key.ctrl("j"))) return insertText(state, "\n");
  if (matchesKey(data, Key.tab)) return insertText(state, "\t");
  if (matchesKey(data, Key.ctrl("u"))) return createTextInput();
  if (matchesKey(data, Key.up)) return moveCursorRows(state, -1, width);
  if (matchesKey(data, Key.down)) return moveCursorRows(state, 1, width);
  if (matchesKey(data, Key.home) || matchesKey(data, Key.ctrl("a"))) return moveCursorLineEdge(state, "start");
  if (matchesKey(data, Key.end) || matchesKey(data, Key.ctrl("e"))) return moveCursorLineEdge(state, "end");
  const input = normalizeTextInput(state);
  if (matchesKey(data, Key.left)) return { ...input, cursor: characterStep(input, -1) };
  if (matchesKey(data, Key.right)) return { ...input, cursor: characterStep(input, 1) };
  if (matchesKey(data, Key.backspace)) return deleteTo(input, characterStep(input, -1));
  if (matchesKey(data, Key.delete)) return deleteTo(input, characterStep(input, 1));
  const paste = pastedText(data);
  if (paste !== undefined) return insertText(state, conversationText(paste));
  return editTextInput(data, state);
}

export function charLength(value: string): number {
  return charsOf(value).length;
}

function charsOf(value: string): string[] {
  return [...value];
}

function isWordSpace(char: string): boolean {
  return /\s/.test(char);
}

function wordLeft(data: string): boolean {
  return matchesKey(data, Key.ctrl("left")) || matchesKey(data, Key.alt("left"));
}

function wordRight(data: string): boolean {
  return matchesKey(data, Key.ctrl("right")) || matchesKey(data, Key.alt("right"));
}

function wordBackspace(data: string): boolean {
  return matchesKey(data, Key.ctrl("backspace")) || matchesKey(data, Key.alt("backspace")) || matchesKey(data, Key.ctrl("w"));
}

function wordDelete(data: string): boolean {
  return matchesKey(data, Key.ctrl("delete")) || matchesKey(data, Key.alt("delete")) || matchesKey(data, Key.alt("d"));
}

function isPrintable(data: string): boolean {
  return [...data].length === 1 && data >= " " && data !== "\u007f";
}

function pastedText(data: string): string | undefined {
  const start = "\u001b[200~";
  const end = "\u001b[201~";
  return data.startsWith(start) && data.endsWith(end) ? data.slice(start.length, -end.length) : undefined;
}

export function bracketedPaste(data: string, multiline = false): string | undefined {
  return pastedText(data)
    ?.replace(/\r\n?|[\n\u0085\u2028\u2029]/g, multiline ? "\n" : " ")
    .replace(/[\t\v\f]/g, " ")
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g, "");
}

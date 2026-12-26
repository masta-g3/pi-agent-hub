import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as sets from "../src/core/glyph-sets.js";
import * as tui from "../src/tui/glyphs.js";

const repoFile = (path: string) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
const privateUse = (code: number) => (code >= 0xE000 && code <= 0xF8FF) || code >= 0xF0000;
/** Every string in a table, however nested. */
const strings = (value: unknown): string[] => typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];

/** The `[icons]` and `[marks]` code points of the web font's character list. */
async function listed(): Promise<{ icons: Set<number>; marks: Set<number> }> {
  const out = { icons: new Set<number>(), marks: new Set<number>() };
  let section: "icons" | "marks" | undefined;
  for (const raw of (await repoFile("scripts/web-font-chars.txt")).split("\n")) {
    const line = raw.split("#")[0]!.trim();
    if (!line) continue;
    if (line.startsWith("[")) { section = line.slice(1, -1) as "icons" | "marks"; continue; }
    for (const token of line.split(/\s+/u)) out[section!].add(Number.parseInt(token, 16));
  }
  return out;
}

test("the compiled glyph sets import nothing, so the phone can load them as they are", async () => {
  const compiled = await readFile(new URL("../src/core/glyph-sets.js", import.meta.url), "utf8");
  assert.doesNotMatch(compiled, /^\s*import\s|\bimport\(|\brequire\(|\bBuffer\b|\bprocess\./mu);
  assert.match(compiled, /export const nerd\b/u);
});

test("the dashboard's glyph module exports the shared tables and stable code points", () => {
  assert.deepEqual(Object.keys(tui).sort(), ["ascii", "glyphs", "icons", "meterCell", "modelIcons", "nerd", "nerdIcons", "nerdModelIcons", "plainMarks", "qrBlocks", "unicode", "worktreeGlyph"]);
  // The sidebar's full request and error labels reserve the same blank icon slot as the card.
  assert.deepEqual(
    { unicode: digest(tui.unicode), ascii: digest(tui.ascii), nerd: digest(tui.nerd), nerdModelIcons: digest(tui.nerdModelIcons), nerdIcons: digest(tui.nerdIcons) },
    { unicode: "97d248bcc48c8d31", ascii: "523a5423dcbec52d", nerd: "172f3c1267384aeb", nerdModelIcons: "f0abe69e1eebfe4e", nerdIcons: "2480300aa5dc9a58" },
  );
  for (const name of ["unicode", "ascii", "nerd", "nerdModelIcons", "nerdIcons"] as const) assert.equal(tui[name], sets[name], `${name} is the one table`);
});

test("every private-use icon in the tables is in the web font's character list, and the list holds no other", async () => {
  const { icons } = await listed();
  const used = new Set(strings([sets.nerd, sets.nerdModelIcons, sets.nerdIcons, sets.webIcons]).flatMap((text) => [...text].map((char) => char.codePointAt(0)!)).filter(privateUse));
  const hex = (codes: Iterable<number>) => [...codes].sort((a, b) => a - b).map((code) => code.toString(16).toUpperCase());
  assert.deepEqual(hex(used), hex(icons));
});

test("every glyph the web page draws from the tables is a listed icon or a listed stock mark", async () => {
  const { icons, marks } = await listed();
  const page = await repoFile("web/app.js");
  const tables: Record<string, unknown> = { nerd: sets.nerd, nerdIcons: sets.nerdIcons, nerdModelIcons: sets.nerdModelIcons, webIcons: sets.webIcons };
  const references = [...page.matchAll(/\b(nerd|nerdIcons|nerdModelIcons|webIcons)((?:\.[A-Za-z]\w*)+)/gu)];
  assert.ok(references.length >= 20, `the page reads its marks from the tables: ${references.length} references`);
  for (const [whole, table, path] of references) {
    let value: unknown = tables[table!];
    for (const key of path!.slice(1).split(".")) value = (value as Record<string, unknown> | undefined)?.[key];
    assert.ok(value !== undefined, `${whole} exists`);
    for (const char of strings(value).join("")) {
      const code = char.codePointAt(0)!;
      assert.ok(code <= 0x7E || icons.has(code) || marks.has(code), `${whole} draws U+${code.toString(16).toUpperCase()}, which the bundled font does not hold`);
    }
  }
  // A mark the font lacks would fall to a system face: none may be typed into the page.
  for (const char of ["⚑", "◐", "↳", "⧉", "⎇", "⇡", "✎", "★", "↵", "▰", "▱"]) {
    const code = page.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/u.test(line)).map((line) => line.replace(/\/\/.*$/u, "")).join("\n");
    assert.equal(code.includes(char), false, `${char} is not typed into web/app.js`);
  }
});

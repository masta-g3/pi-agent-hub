import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { projectColorsPath } from "../src/core/paths.js";
import { assignProjectSlots, PROJECT_SLOTS, startProjectColors } from "../src/web/project-colors.js";

const names = (count: number, prefix = "p") => Array.from({ length: count }, (_, index) => `${prefix}${index}`);
const all = (list: string[]) => ({ names: list, current: list });
const temp = async () => ({ PI_AGENT_HUB_DIR: await mkdtemp(join(tmpdir(), "pi-agent-hub-colors-")) });

test("ten projects get ten colors, and a saved one keeps its color as others come and go", () => {
  const first = assignProjectSlots([], all(names(PROJECT_SLOTS)));
  assert.equal(new Set(first.map(([, slot]) => slot)).size, PROJECT_SLOTS);
  const later = assignProjectSlots(first, all(["p7", "new", "p2"]));
  assert.deepEqual(later.filter(([name]) => name !== "new"), first);
});

test("a new project takes the color the current projects use least, then the one saved least", () => {
  const saved = assignProjectSlots([], all(names(PROJECT_SLOTS)));
  // Only p0 is still current: the eleventh project takes the first other color, the twelfth the next.
  const slots = new Map(assignProjectSlots(saved, all(["p0", "x", "y"])));
  assert.deepEqual([slots.get("x"), slots.get("y")], [1, 2]);
  // An archived project does not take a color from the current ones.
  const mixed = new Map(assignProjectSlots([["old", 0]], { names: ["now", "old"], current: ["now"] }));
  assert.deepEqual([...mixed], [["old", 0], ["now", 1]]);
});

test("at most 200 names are kept; the oldest ones not shown go first", () => {
  const saved = assignProjectSlots([], all(names(200)));
  const next = new Map(assignProjectSlots(saved, all(["p0", "new"])));
  assert.equal(next.size, 200);
  assert.deepEqual([next.has("p0"), next.has("p1"), next.has("new")], [true, false, true]);
});

test("colors survive a restart, two servers agree, and nothing is written without a new project", async () => {
  const env = await temp();
  const one = await startProjectColors({ env }), two = await startProjectColors({ env });
  assert.equal(await one.observe(all(["a", "b"])), true);
  assert.equal(await two.observe(all(["c", "a"])), true);
  assert.equal(two.slot("a"), one.slot("a"), "the other server's color is kept");
  assert.notEqual(two.slot("c"), two.slot("a"));
  const text = await readFile(projectColorsPath(env), "utf8");
  assert.deepEqual(JSON.parse(text).projects.map(([name]: [string]) => name).sort(), ["a", "b", "c"]);
  assert.equal(await one.observe(all(["b"])), false);
  const again = await startProjectColors({ env });
  assert.deepEqual(["a", "b", "c"].map(again.slot), [one.slot("a"), one.slot("b"), two.slot("c")]);
});

test("a broken file is reported once, left as it is, and colors still work in memory", async () => {
  const env = await temp();
  for (const text of ["{", JSON.stringify({ version: 1, projects: [["a", PROJECT_SLOTS]] })]) {
    await writeFile(projectColorsPath(env), text, "utf8");
    const reports: string[] = [];
    const colors = await startProjectColors({ env, report: (message) => reports.push(message) });
    await colors.observe(all(["a", "b"]));
    await colors.observe(all(["a", "b", "c"]));
    assert.equal(reports.length, 1);
    assert.equal(new Set(["a", "b", "c"].map(colors.slot)).size, 3);
    assert.equal(await readFile(projectColorsPath(env), "utf8"), text);
  }
});

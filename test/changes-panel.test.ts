import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ChangedFileDiff, ChangedRepo } from "../src/app/changed-files.js";
import { SessionsController } from "../src/app/controller.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";
import { managedSession } from "./helpers.js";

const REPOS: ChangedRepo[] = [
  { name: "hub", since: "main", more: 0, files: [
    { token: "t1", status: "M", path: "web/app.js", added: 120, removed: 34 },
    { token: "t2", status: "R", from: "docs/A.md", path: "docs/B.md", added: 2, removed: 2 },
    { token: "t3", status: "A", path: ".env", note: "Hidden: may hold secrets" },
  ] },
  { name: "other", files: [], more: 0 },
];
const PATCH: ChangedFileDiff = { patch: "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n", added: 1, removed: 1 };

function open(list: () => Promise<ChangedRepo[]>, read: (token: string) => Promise<ChangedFileDiff> = async () => PATCH, rows = 30) {
  // Stopped, with no conversation: only the folder is needed.
  const sessions = [managedSession("one", { title: "One", status: "stopped" }), managedSession("two", { title: "Two" })];
  const controller = new SessionsController({ version: 1, sessions });
  controller.selectSession("one");
  const view = new SessionsView(controller, () => {}, { terminalRows: () => rows, changedFiles: { list, read: (_session, token) => read(token) } }, darkTheme);
  const raw = (width = 126) => { const lines = view.render(width); assert.ok(lines.every((line) => visibleWidth(line) <= width)); return lines; };
  const render = (width?: number) => raw(width).map(stripAnsi).join("\n");
  render();
  for (const key of ":changed files\r") view.handleInput(key);
  return { view, controller, render, raw };
}

test("the palette opens the list with status, counts, the base branch and the total, in the diff colours", async () => {
  const { render, raw } = open(async () => REPOS);
  assert.match(render(), /Reading changes/);
  await setImmediate();
  const list = render();
  assert.match(list, /hub · since main/);
  assert.match(list, /M {2}web\/app\.js +\+120 -34/);
  assert.match(list, /R {2}docs\/A\.md → docs\/B\.md +\+2 -2/);
  assert.match(list, /A {2}\.env +Hidden/);
  assert.match(list, /other · not committed\s*\n.*No changes/);
  assert.match(list, /3 files · \+122 -36/);
  assert.match(list, /whoever made it/);
  assert.match(list, /Enter Open +r Refresh +Esc Back/);
  // The chosen row ends its colours with another code, so its plate continues.
  assert.ok(raw().join("\n").includes(styleToken(darkTheme, "toolDiffAdded", "+2")));
  // A long path gives way from its start at every width.
  for (const width of [100, 60, 40, 30]) assert.match(render(width), /app\.js +\+120 -34/);
});

test("a file opens in place of the list, and Esc returns to the same file", async () => {
  const asked: string[] = [];
  const { view, render } = open(async () => REPOS, async (token) => { asked.push(token); return PATCH; });
  await setImmediate();
  render();
  view.handleInput("\x1b[B");
  view.handleInput("\r");
  await setImmediate();
  assert.deepEqual(asked, ["t2"]);
  assert.match(render(), /-old[\s\S]*\+new[\s\S]*Esc Files/);
  view.handleInput("\x1b");
  assert.match(render(), /▶ R/);
  // A file with only a name says why and reads nothing.
  view.handleInput("j");
  view.handleInput("\r");
  assert.match(render(), /Hidden: may hold secrets/);
  assert.deepEqual(asked, ["t2"]);
  view.handleInput("\x1b");
  view.handleInput("\x1b");
  assert.doesNotMatch(render(), /Refresh/);
});

test("the chosen file stays in view in a short window, and the ends show the heading and the total", async () => {
  const files = Array.from({ length: 60 }, (_, index) => ({ token: `f${index}`, status: "M" as const, path: `file-${index}.ts`, added: 1, removed: 0 }));
  const { view, render } = open(async () => [{ name: "hub", files, more: 5 }], undefined, 16);
  await setImmediate();
  render();
  for (let index = 1; index < 60; index += 1) { view.handleInput("j"); assert.match(render(), new RegExp(`▶ M {2}file-${index}\\.ts`)); }
  assert.match(render(), /65 files/);
  for (let index = 58; index >= 0; index -= 1) { view.handleInput("k"); assert.match(render(), new RegExp(`▶ M {2}file-${index}\\.ts`)); }
  assert.match(render(), /hub · not committed/);
  view.handleInput("\x1b[6~");
  assert.doesNotMatch(render(), /▶ M {2}file-0\.ts/);
});

test("Refresh reads again and keeps the choice; a failure says so; another session closes the list", async () => {
  let reads = 0;
  const { view, controller, render } = open(async () => { reads += 1; if (reads === 3) throw new Error("Reading the changes took too long"); return REPOS; });
  await setImmediate();
  render();
  view.handleInput("j");
  view.handleInput("r");
  await setImmediate();
  assert.equal(reads, 2);
  assert.match(render(), /▶ R/);
  view.handleInput("r");
  await setImmediate();
  assert.match(render(), /took too long/);
  controller.selectSession("two");
  assert.doesNotMatch(render(), /took too long/);
});

test("a late list or patch never lands in a panel that was closed", async () => {
  let finish!: (repos: ChangedRepo[]) => void;
  const { view, render } = open(() => new Promise((resolve) => { finish = resolve; }));
  render();
  view.handleInput("\x1b");
  finish(REPOS);
  await setImmediate();
  assert.doesNotMatch(render(), /web\/app\.js/);
});

test("older files fold under one line that opens and closes, and a refresh keeps it as it is", async () => {
  const repos: ChangedRepo[] = [{ name: "hub", more: 0, files: [
    { token: "t1", status: "M", path: "web/app.js", added: 3, removed: 1 },
    { token: "t2", status: "A", path: "old/one.md", added: 50, removed: 0, older: true },
    { token: "t3", status: "A", path: "old/two.md", added: 50, removed: 0, older: true },
  ] }, { name: "notes", more: 0, files: [{ token: "t4", status: "A", path: "old/three.md", added: 1, removed: 0, older: true }] }];
  const asked: string[] = [];
  const { view, render } = open(async () => repos, async (token) => { asked.push(token); return PATCH; });
  await setImmediate();
  assert.match(render(), /2 older, from before this session/);
  assert.match(render(), /1 older, from before this session/);
  assert.doesNotMatch(render(), /old\/|No changes/);
  assert.match(render(), /1 file · \+3 -1/, "the total is of what shows");
  view.handleInput("j");
  assert.match(render(), /Enter Show/);
  view.handleInput("\r");
  assert.match(render(), /old\/one\.md +\+50[\s\S]*old\/two\.md/);
  assert.match(render(), /Enter Fold/);
  assert.doesNotMatch(render(), /three\.md/);
  view.handleInput("r");
  await setImmediate();
  assert.match(render(), /old\/one\.md/);
  view.handleInput("j");
  view.handleInput("\r");
  await setImmediate();
  assert.deepEqual(asked, ["t2"]);
  view.handleInput("\x1b");
  view.handleInput("k");
  view.handleInput("\r");
  assert.doesNotMatch(render(), /old\//);
  for (const width of [100, 60, 40, 30]) assert.match(render(width), /2 older/);
});

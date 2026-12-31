import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SessionsController } from "../src/app/controller.js";
import { readHandoffDiff } from "../src/app/handoff-diff.js";
import type { RuntimeSession } from "../src/core/types.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";

function handoff(artifact: string, actions: SessionsViewActions, cwd = tmpdir()) {
  const attention = { kind: "ready" as const, requestId: "request", text: "Inspect result", recommendation: "Check the outcome", artifact };
  const session: RuntimeSession = {
    id: "review", title: "Models", group: "default", cwd, status: "waiting", createdAt: 1, updatedAt: 1,
    tmuxSession: "pi-review", piSessionId: "conversation", unopened: true, context: { version: 1, updatedAt: 2, attention },
  };
  const controller = new SessionsController({ version: 1, sessions: [session, { ...session, id: "other", title: "Other", status: "idle", context: undefined, unopened: undefined }] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 18, ...actions }, darkTheme);
  const render = (width = 126) => {
    const rows = view.render(width);
    assert.ok(rows.every(row => visibleWidth(row) <= width));
    return rows.map(stripAnsi).join("\n");
  };
  return { view, session, attention, controller, render };
}

test("Review diff reads only the named staged + unstaged working file, without a bridge or acknowledgement", async t => {
  const cwd = mkdtempSync(join(tmpdir(), "hub-panel-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync("git", args, {
    cwd, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
  });
  git("init", "-q");
  const file = join(cwd, "models.py");
  writeFileSync(file, "old\n");
  writeFileSync(join(cwd, "other"), "old\n");
  git("add", ".");
  git("-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  writeFileSync(file, "staged\n");
  git("add", "models.py");
  writeFileSync(file, `staged\nunstaged\n${"more\n".repeat(40)}end-of-file\n`);
  writeFileSync(join(cwd, "other"), "private change\n");
  const before = git("status", "--porcelain");
  let reads = 0;
  let done!: () => void;
  const response = new Promise<void>(resolve => { done = resolve; });
  const { view, session, render } = handoff("models.py", { readHandoffDiff: (row, token) => {
    reads++;
    return readHandoffDiff(row, token).finally(done);
  } }, cwd);
  const overview = render();
  assert.match(overview, /V +Review diff/);
  assert.equal(reads, 0);
  view.handleInput("V");
  await response;
  await setImmediate();
  assert.equal(reads, 1);
  const patch = render();
  assert.match(patch, /Current working tree vs HEAD/);
  assert.match(patch, /Lines 1–43/);
  assert.match(patch, /-old/);
  assert.match(patch, /\+staged/);
  assert.match(patch, /\+unstaged/);
  assert.doesNotMatch(patch, /private change|end-of-file/);
  for (const width of [100, 99, 48, 30]) assert.match(render(width), /-old/);
  render();
  for (let i = 0; i < 5; i++) view.handleInput("\x1b[6~");
  assert.match(render(), /\+end-of-file/);
  view.handleInput("\x1b");
  assert.match(render(), /V +Review diff/);
  assert.equal(git("status", "--porcelain"), before);
  assert.equal(session.unopened, true);
  assert.equal(session.dismissedRequestId, undefined);
  assert.equal(session.acknowledgedAt, undefined);
});

test("late reads cannot replace the same panel after Back, a changed request, dismissal or navigation", async () => {
  for (const change of ["back", "artifact", "dismiss", "conversation", "bridge", "navigate"]) {
    let finish!: (value: string) => void;
    const { view, session, render, attention, controller } = handoff("models.py", { readHandoffDiff: () => new Promise(resolve => { finish = resolve; }) });
    render();
    view.handleInput("V");
    await setImmediate();
    if (change === "back") view.handleInput("\x1b");
    if (change === "artifact") attention.artifact = "changed.py";
    if (change === "dismiss") session.dismissedRequestId = attention.requestId;
    if (change === "bridge") session.interaction = { version: 1, instanceId: "replacement" };
    if (change === "conversation") session.piSessionId = "replacement";
    if (change === "navigate") controller.selectSession("other");
    finish("+stale");
    await setImmediate();
    assert.doesNotMatch(render(), /stale|Current working tree/);
  }
});

test("a patch colours added and removed lines, and leaves the file names plain", async () => {
  const { view, render } = handoff("models.py", { readHandoffDiff: async () => "diff --git a/m b/m\n--- a/m\n+++ b/m\n@@ -1 +1 @@\n-old\n+new\n same\n" });
  render();
  view.handleInput("V");
  await setImmediate();
  const row = (text: string) => view.render(126).find((line) => stripAnsi(line).includes(text))!;
  assert.ok(row("+new").includes(styleToken(darkTheme, "toolDiffAdded", "+new")));
  assert.ok(row("-old").includes(styleToken(darkTheme, "toolDiffRemoved", "-old")));
  for (const name of ["--- a/m", "+++ b/m"]) assert.ok(!row(name).includes(styleToken(darkTheme, "toolDiffAdded", name)) && !row(name).includes(styleToken(darkTheme, "toolDiffRemoved", name)));
});

test("a read that finishes after reopening the same handoff cannot overwrite the newer patch", async () => {
  const reads: ((value: string) => void)[] = [];
  const { view, render } = handoff("models.py", { readHandoffDiff: () => new Promise(resolve => reads.push(resolve)) });
  render();
  view.handleInput("V");
  await setImmediate();
  view.handleInput("\x1b");
  render();
  view.handleInput("V");
  await setImmediate();
  reads[1]!("+latest");
  reads[0]!("+stale");
  await setImmediate();
  assert.match(render(), /\+latest/);
  assert.doesNotMatch(render(), /\+stale/);
});

test("the palette opens a clean review; refresh revokes an already displayed result", async () => {
  const { view, render, attention } = handoff("models.py", { readHandoffDiff: async () => "" });
  render();
  for (const key of ":review diff\r") view.handleInput(key);
  await setImmediate();
  assert.match(render(), /No changes/);
  attention.artifact = "other.py";
  assert.doesNotMatch(render(), /No changes/);
});

test("Open site displays the destination, only launches explicitly and leaves a copyable URL on failure", async () => {
  const url = "https://www.mg3.dev/records?a=1&b=2";
  const opened: string[] = [], copied: string[] = [];
  const { view, session, render } = handoff(url, { openHandoffSite: async address => {
    opened.push(address);
    throw new Error("private opener output");
  }, copy: text => copied.push(text) });
  const card = render();
  assert.match(card, /V +Open www\.mg3\.dev/);
  assert.ok(card.includes(url));
  assert.deepEqual(opened, []);
  view.handleInput("V");
  await setImmediate();
  assert.deepEqual(opened, [url]);
  assert.match(render(), /Could not open/);
  assert.doesNotMatch(render(), /private opener output/);
  assert.ok(render().includes(url));
  view.handleInput("y");
  assert.deepEqual(copied, [url]);
  view.handleInput("\x1b");
  assert.match(render(), /Check the outcome/);
  assert.equal(session.unopened, true);
  assert.equal(session.dismissedRequestId, undefined);
});

test("link mode binds every wrapped URL segment to the verified handoff and closes on Esc or replacement", async () => {
  const url = `https://example.org/${"folder/".repeat(9)}?q=a&b=2#last`;
  for (const width of [48, 126]) {
    const { view, render, attention, session } = handoff(url, { openHandoffSite: "link" });
    const start = `\x1b]8;;${url}\x1b\\`;
    const end = "\x1b]8;;\x1b\\";
    assert.ok(!render(width).includes(start));
    view.handleInput("V");
    await setImmediate();
    const panel = render(width);
    assert.match(panel, /Cmd-click/);
    const rows = panel.split("\n").filter(row => row.includes(start));
    assert.ok(rows.length > 1);
    assert.equal(rows.map(row => row.split(start)[1]!.split(end)[0]).join(""), url);
    assert.ok(rows.every(row => row.includes(end)));
    view.handleInput("\x1b");
    assert.ok(!render(width).includes(start));
    assert.equal(session.unopened, true);
    assert.equal(session.dismissedRequestId, undefined);
    view.handleInput("V");
    await setImmediate();
    attention.artifact = "https://example.org/replacement";
    assert.doesNotMatch(render(width), /\x1b\]8;;https:/);
  }
});

test("link mode waits for a fresh request and never links a stale or unverified site", async () => {
  for (const failed of [true, false]) {
    let resume!: () => void;
    const pending = new Promise<void>(resolve => { resume = resolve; });
    const { view, render, attention } = handoff("http://127.0.0.1:4747/", { openHandoffSite: "link", refreshStatusEvidence: async () => {
      await pending;
      if (failed) throw new Error("offline");
      attention.artifact = "https://example.org/changed";
    } });
    render();
    view.handleInput("V");
    assert.doesNotMatch(render(), /\x1b\]8;;http/);
    resume();
    await setImmediate();
    assert.doesNotMatch(render(), /\x1b\]8;;http/);
    if (failed) assert.match(render(), /Could not refresh/);
  }
});

test("when the dock cannot show a whole URL the focused card shows it before V can launch", async () => {
  const url = `https://www.mg3.dev/${"folder/".repeat(7)}last`;
  const opened: string[] = [];
  const { view, render } = handoff(url, { openHandoffSite: async address => { opened.push(address); } });
  render(48);
  view.handleInput("V");
  await setImmediate();
  assert.deepEqual(opened, []);
  const preview = render(48);
  assert.match(preview, /https:\/\/www.mg3.dev/);
  assert.match(preview, /last/);
  view.handleInput("V");
  await setImmediate();
  assert.deepEqual(opened, [url]);
});

test("stale site clicks, keys and changes during refresh cannot open a replacement artifact", async () => {
  for (const path of ["key", "click", "palette", "refresh"]) {
    const opened: string[] = [];
    const { view, render, attention } = handoff("https://example.org/one", {
      openHandoffSite: async address => { opened.push(address); },
      refreshStatusEvidence: () => { if (path === "refresh") attention.artifact = "https://example.org/two"; },
    });
    const lines = render().split("\n");
    if (path === "palette") for (const key of ":open site") view.handleInput(key);
    if (path !== "refresh") attention.artifact = "https://example.org/two";
    const row = lines.findIndex(line => line.includes("V Open example.org"));
    assert.ok(row >= 0);
    view.handleInput(path === "palette" ? "\r" : path === "click" ? `\x1b[<0;${lines[row]!.indexOf("Open example.org") + 1};${row + 1}M` : "V");
    await setImmediate();
    assert.deepEqual(opened, []);
  }
});

test("the selected card and patch keep the exact path, and the action keycap invokes its bound review", async () => {
  const path = "src/my  file.md";
  const { view, render } = handoff(path, { readHandoffDiff: async () => { throw new Error("Diff unavailable for this file."); } });
  const lines = render().split("\n");
  assert.ok(lines.some(line => line.includes(path)));
  const row = lines.findIndex(line => line.includes("V Open file"));
  assert.ok(row >= 0);
  view.handleInput(`\x1b[<0;${lines[row]!.indexOf("Open file") + 1};${row + 1}M`);
  await setImmediate();
  assert.match(render(), /Diff unavailable/);
  assert.ok(render().includes(path));
});

test("synthetic targets, children, dismissed requests and invalid destinations have no evidence action", async () => {
  for (const kind of ["header", "child", "dismissed", "invalid", "no conversation", "no request"]) {
    const calls: string[] = [];
    const { view, render, session, attention } = handoff("https://example.org", {
      openHandoffSite: async () => { calls.push("site"); },
      readHandoffDiff: async () => { calls.push("diff"); return ""; },
      refreshStatusEvidence: () => { calls.push("refresh"); },
    });
    if (kind === "child") { session.kind = "subagent"; session.parentId = "other"; }
    if (kind === "dismissed") session.dismissedRequestId = attention.requestId;
    if (kind === "invalid") attention.artifact = "file:///etc/hosts";
    if (kind === "no conversation") session.piSessionId = undefined;
    if (kind === "no request") attention.requestId = "";
    render();
    if (kind === "header") { view.handleInput("j"); assert.equal(view.selectedSessionTarget, undefined); }
    if (kind === "child") {
      view.handleInput("\x1b[C");
      view.handleInput("j");
      assert.equal(view.selectedSessionTarget, session.id);
    }
    assert.doesNotMatch(render(), /V +(Review diff|Open )/);
    view.handleInput("V");
    await setImmediate();
    assert.deepEqual(calls, []);
  }
});

test("a review names its hunks in words and says how many other files changed, without waiting for them", async () => {
  let list!: (repos: Awaited<ReturnType<NonNullable<SessionsViewActions["changedFiles"]>["list"]>>) => void;
  const { view, render } = handoff("models.py", { readHandoffDiff: async () => "diff --git a/models.py b/models.py\n--- a/models.py\n+++ b/models.py\n@@ -1,2 +1,2 @@ def run():\n-old\n+new\n same\n",
    changedFiles: { list: () => new Promise(resolve => { list = resolve; }), read: async () => { throw new Error("not read"); } } });
  render();
  view.handleInput("V");
  await setImmediate();
  assert.match(render(), /Lines 1–2 · def run\(\):/);
  assert.doesNotMatch(render(), /@@|other file/);
  const file = (path: string) => ({ token: path, status: "M" as const, path });
  list([{ name: "models", files: [file("models.py"), file("n"), file("o")], more: 0 }]);
  await setImmediate();
  assert.match(render(), /2 other files changed: Changed files in All actions/);
});

test("a new document reads as Markdown and other new files as they are, never coloured as a diff", async () => {
  for (const [artifact, shown] of [["plan.md", /• one|- one/], ["notes.txt", /- one/]] as const) {
    const { view, render } = handoff(artifact, { readHandoffDiff: async () => ({ text: "# The plan\n\n- one\n- **two**\n", path: artifact, added: true }) });
    render();
    view.handleInput("V");
    await setImmediate();
    const text = render();
    assert.match(text, /New file, not committed yet/);
    assert.match(text, /The plan/);
    assert.match(text, shown);
    assert.equal(text.includes("**two**"), artifact === "notes.txt");
    assert.doesNotMatch(text, /vs HEAD/);
    const row = view.render(126).find((line) => stripAnsi(line).includes("one"))!;
    assert.ok(!row.includes(styleToken(darkTheme, "toolDiffRemoved", "- one")));
  }
});

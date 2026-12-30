import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runningForkSdk, stageHistoricalFork, supportsHistoricalFork } from "../src/extension/historical-fork.js";

const sdk: typeof import("@earendil-works/pi-coding-agent") = await import(process.env.PI_HUB_TEST_SDK ?? "@earendil-works/pi-coding-agent");
const root = join(dirname(fileURLToPath(process.env.PI_HUB_TEST_SDK ? pathToFileURL(process.env.PI_HUB_TEST_SDK).href : import.meta.resolve("@earendil-works/pi-coding-agent"))), "..");
const { bin } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

test("the runtime check uses the SDK owning the live manager, not Hub's local peer", async () => {
  const manager = sdk.SessionManager.inMemory();
  const runtime = await runningForkSdk(manager, process.env.PI_HUB_TEST_SDK);
  assert.equal(runtime?.SessionManager, sdk.SessionManager);
  assert.equal(runtime?.VERSION, sdk.VERSION);
  assert.equal(await runningForkSdk({}, process.argv[1]), undefined);
});

test("the runtime check finds the build behind the installed pi command and Pi's modular CLI", async () => {
  // Each build has its own SessionManager class, so finding the other one is not enough.
  for (const cli of [bin.pi, "dist/cli.js"]) {
    const entry = join(root, cli);
    const build: typeof sdk = await import(pathToFileURL(join(dirname(entry), "index.js")).href);
    assert.equal((await runningForkSdk(build.SessionManager.inMemory(), entry))?.SessionManager, build.SessionManager, cli);
  }
});

test("the runtime check loads nothing when the running Pi owns the conversation", () => {
  // Hub's peer is a second full copy of Pi. A fresh process, because this one has already loaded it.
  const probe = `
    import { registerHooks } from "node:module";
    const [entry, index, fork] = process.argv.slice(1);
    const { SessionManager } = await import(index);
    const { runningForkSdk } = await import(fork);
    let loaded = 0;
    registerHooks({ load(url, context, next) { loaded++; return next(url, context); } });
    const owned = (await runningForkSdk(SessionManager.inMemory(), entry))?.SessionManager === SessionManager;
    console.log(JSON.stringify({ owned, loaded }));`;
  for (const cli of [bin.pi, "dist/cli.js"]) {
    const entry = join(root, cli);
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", probe, entry,
      pathToFileURL(join(dirname(entry), "index.js")).href, new URL("../src/extension/historical-fork.js", import.meta.url).href], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(output), { owned: true, loaded: 0 }, cli);
  }
});

test("a failed look at the running Pi still finds the peer that owns the conversation, else reports the failure", async () => {
  const peer = await import("@earendil-works/pi-coding-agent");
  const missing = join(tmpdir(), "no-such-pi", "cli.js");
  assert.equal((await runningForkSdk(peer.SessionManager.inMemory(), missing))?.SessionManager, peer.SessionManager);
  await assert.rejects(runningForkSdk({}, missing), { code: "ENOENT" });
});

test("historical editing needs Pi's preflight navigation protection", () => {
  for (const version of ["", "0.99.2", "1.10.99", "1.11.0-rc.1", "unknown"]) assert.equal(supportsHistoricalFork(version), false);
  for (const version of ["1.11.0", "1.12.3", "2.0.0"]) assert.equal(supportsHistoricalFork(version), true);
});

test(`Pi ${sdk.VERSION}: detached file preserves exactly the native prefix or refuses unsupported Pi`, async t => {
  const dir = mkdtempSync(join(tmpdir(), "prefix-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = sdk.SessionManager.create(dir, dir);
  const user = (content: string) => source.appendMessage({ role: "user", content, timestamp: Date.now() });
  const first = user("Choose storage");
  user("Abandoned sibling");
  source.branch(first);
  const image = source.appendMessage({ role: "user", timestamp: Date.now(), content: [{ type: "image", mimeType: "image/png", data: "eA==" }] });
  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
  source.appendMessage({ role: "assistant", api: "openai-completions", model: "fixture", provider: "test", timestamp: Date.now(), stopReason: "toolUse",
    usage: { ...cost, totalTokens: 0, cost }, content: [{ type: "toolCall", id: "one", name: "read", arguments: { path: "README.md" } }] });
  source.appendMessage({ role: "toolResult", toolCallId: "one", toolName: "read", isError: false, timestamp: Date.now(), content: [{ type: "text", text: "response" }] });
  source.appendCompaction("Earlier discussion", image, 12000);
  source.appendLabelChange(image, "prior label");
  source.appendContextEdit(image, { content: "description" });
  source.appendCustomEntry("example", { id: "unchanged" });
  const middle = user("Use SQLite");
  const last = user("Use SQLite");
  source.appendLabelChange(image, "later label");
  source.appendCompaction("Later discussion", last, 13000);
  const before = () => ({ id: source.getSessionId(), leaf: source.getLeafId(), projection: structuredClone(source.buildSessionProjection()), bytes: readFileSync(source.getSessionFile()!) });
  const initial = before();
  const branch = source.getBranch();
  for (const [index, id] of [first, middle, last].entries()) {
    const prefix = branch.slice(0, branch.findIndex(entry => entry.id === id));
    if (!supportsHistoricalFork(sdk.VERSION)) {
      await assert.rejects(stageHistoricalFork(sdk, source, dir, prefix, []), /Pi 1\.11/);
      assert.equal(readdirSync(dir).length, 1);
      continue;
    }
    const candidate = await stageHistoricalFork(sdk, source, dir, prefix, []);
    assert.equal(readdirSync(dir).filter(name => name.endsWith(".jsonl")).length, 1 + index);
    candidate.publish();
    candidate.discard();
    const copy = sdk.SessionManager.open(candidate.file);
    assert.notEqual(copy.getSessionId(), source.getSessionId());
    assert.equal(copy.getSessionId(), candidate.piSessionId);
    assert.equal(copy.getHeader()?.parentSession, source.getSessionFile());
    assert.equal(copy.getCwd(), dir);
    assert.deepEqual(copy.getEntries(), JSON.parse(JSON.stringify(prefix)));
    assert.deepEqual(copy.buildSessionContext(), sdk.SessionManager.inMemory(dir, undefined, JSON.parse(JSON.stringify(prefix))).buildSessionContext());
    assert.deepEqual(before(), initial);
  }
  if (!supportsHistoricalFork(sdk.VERSION)) return;
  await assert.rejects(stageHistoricalFork(sdk, source, dir, [{ type: "branch_summary", id: "summary", parentId: null,
    timestamp: new Date().toISOString(), fromId: "missing", summary: "Not on this branch" }], []), /Incomplete/);
  source.appendCustomEntry("workflow-runtime", { ticketId: "ticket-042", orchestration: {} });
  const tracked = source.getBranch();
  await assert.rejects(stageHistoricalFork(sdk, source, dir, tracked, []), /workflow package/);
  const clean = await stageHistoricalFork(sdk, source, dir, tracked, [
    { customType: "pi-agent-hub-context", data: { version: 1, updatedAt: 1 } },
    { customType: "workflow-runtime", data: { updatedAt: 1, steps: [{ id: "build", short: "B" }] } },
    { customType: "workflow-runtime-reset", data: { version: 1, id: "attempt", status: "ready" } },
  ], "attempt");
  clean.publish();
  clean.discard();
  assert.equal(sdk.SessionManager.open(clean.file).getBranch().length, tracked.length + 3);
  const collision = await stageHistoricalFork(sdk, source, dir, [], []);
  writeFileSync(collision.file, "occupied");
  assert.throws(() => collision.publish(), /EEXIST/);
  collision.discard();
  assert.equal(readFileSync(collision.file, "utf8"), "occupied");
  assert.equal(readdirSync(dir).length, 6);
  const changed = await stageHistoricalFork(sdk, source, dir, [], []);
  const stage = join(dir, readdirSync(dir).find(name => name.endsWith(".tmp"))!);
  writeFileSync(stage, "no longer the verified copy");
  assert.throws(() => changed.publish(), /changed/);
  changed.discard();
  assert.ok(!readdirSync(dir).some(name => name.endsWith(".tmp")));
  const replaced = await stageHistoricalFork(sdk, source, dir, [], []);
  const temporary = join(dir, readdirSync(dir).find(name => name.endsWith(".tmp"))!);
  renameSync(temporary, join(dir, "moved"));
  writeFileSync(temporary, "unrelated");
  assert.throws(() => replaced.publish(), /changed/);
  replaced.discard();
  assert.equal(readFileSync(temporary, "utf8"), "unrelated");
  assert.deepEqual(source.getBranch(), tracked);
});

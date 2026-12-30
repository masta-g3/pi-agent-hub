import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import piAgentHubExtension from "../src/extension/index.js";
import { FORK_COMPACT_ENV, KIND_ENV, SESSION_ID_ENV, STATE_ENV } from "../src/core/names.js";
import { isErrno } from "../src/core/atomic-json.js";
import type { Heartbeat } from "../src/core/types.js";
import { deferred } from "./helpers.js";

type Dependencies = NonNullable<Parameters<typeof piAgentHubExtension>[1]>;
type Interaction = Awaited<ReturnType<NonNullable<Dependencies["startInteraction"]>>>;
const attempt = "571b5a3d-55fa-4c90-b5cc-fc2f907785d1";
const loaded = Symbol.for("pi-agent-hub.extension.loaded");
const entry = (customType: string, data: unknown) => ({ type: "custom", customType, data });
const resetEntries = (id = attempt) => [
  entry("pi-agent-hub-context", { version: 1, updatedAt: Date.now() }),
  entry("workflow-runtime", { updatedAt: Date.now(), steps: [{ id: "work", short: "W", label: "Work" }] }),
  entry("workflow-runtime-reset", { version: 1, id, status: "ready" }),
];
const sleep = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean | Promise<boolean>) {
  // The extension writes its first heartbeat asynchronously; a missing file is not yet observable.
  const observe = async () => { try { return await check(); } catch (error) { if (isErrno(error, "ENOENT")) return false; throw error; } };
  for (let i = 0; i < 100; i++) { if (await observe()) return; await sleep(); }
  assert.fail("Timed out waiting for test observation");
}

const RESET_CAPABILITY = Symbol.for("pi-agent-hub.workflow-reset.v1");
type Command = { name: string; source: string };
/** `history` is the copied session, `otherBranch` what it holds off the active branch, `getCommands` what Pi lists. */
type Setup = { history?: unknown[]; otherBranch?: unknown[]; getCommands?: () => Command[] };

async function harness(dependencies: Dependencies = {}, marker = attempt, setup: Setup = {}) {
  const root = await mkdtemp(join(tmpdir(), "hub-reset-startup-"));
  const prior = [FORK_COMPACT_ENV, KIND_ENV, SESSION_ID_ENV, STATE_ENV, "PI_TMUX_SUBAGENTS_JOB_ID"].map((key) => [key, process.env[key]] as const);
  delete process.env[KIND_ENV];
  delete process.env.PI_TMUX_SUBAGENTS_JOB_ID;
  process.env[FORK_COMPACT_ENV] = marker;
  process.env[SESSION_ID_ENV] = "child";
  process.env[STATE_ENV] = root;
  delete (globalThis as Record<symbol, unknown>)[loaded];
  const branch: unknown[] = setup.history ?? [
    entry("pi-agent-hub-context", { version: 1, updatedAt: 1, ticket: { id: "old-001" } }),
    entry("workflow-runtime", { updatedAt: 1, ticketId: "old-001", activeStep: "work", steps: [{ id: "work", short: "W", label: "Work" }] }),
  ];
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  type Compaction = { onComplete: () => Promise<void>; onError: (error: Error) => Promise<void> };
  const compactions: Compaction[] = [];
  let sessionId = "conversation";
  let throwCompact = false;
  const ctx = {
    cwd: root, hasUI: false,
    sessionManager: { getBranch: () => branch, getEntries: () => [...setup.otherBranch ?? [], ...branch], getSessionId: () => sessionId },
    compact(options: Compaction) { if (throwCompact) throw new Error("compact request failed"); compactions.push(options); },
    isIdle: () => true, hasPendingMessages: () => false, ui: { getEditorText: () => "" },
  };
  const pi = {
    on(event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(event, handler); },
    getSessionName: () => "Fork name", registerTool() {},
    getCommands: setup.getCommands ?? (() => [{ name: "wf-ticket", source: "extension" }]),
    events: { on: () => () => {}, emit() {} },
  };
  piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], {
    startInteraction: async () => ({ target: { managedId: "child", piSessionId: "conversation", instanceId: "test" }, lifecycleChanged() {}, branchChanged() {}, close: async () => {} }),
    registerMcp: async () => async () => {},
    ...dependencies,
  });
  const emit = (event: string) => handlers.get(event)?.({}, ctx);
  const file = join(root, "heartbeats/child.json");
  const read = async () => JSON.parse(await readFile(file, "utf8")) as Heartbeat;
  return {
    branch, compactions, emit, read, file,
    changeSession: () => { sessionId = "replacement"; },
    failCompactionRequest: () => { throwCompact = true; },
    async close() {
      await emit("session_shutdown");
      for (const [key, value] of prior) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
      await rm(root, { recursive: true, force: true });
    },
  };
}

for (const mode of ["missing", "wrong-token", "receipt-only", "malformed", "relinked"] as const) {
  test(`compact fork refuses ${mode} reset evidence and keeps actual ticket context`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
    const h = await harness();
    try {
      if (mode === "wrong-token") h.branch.push(...resetEntries("other-attempt-123456"));
      if (mode === "receipt-only") h.branch.push(resetEntries()[2]);
      if (mode === "malformed") h.branch.push(...resetEntries().slice(0, 2), entry("workflow-runtime-reset", { version: 2, id: attempt, status: "ready" }));
      if (mode === "relinked") h.branch.push(...resetEntries(), entry("pi-agent-hub-context", { version: 1, updatedAt: 2, ticket: { id: "other-001" } }));
      await h.emit("session_start");
      await sleep(30);
      t.mock.timers.tick(5_001);
      await until(async () => (await h.read()).operation?.phase === "error");
      const heartbeat = await h.read();
      assert.equal(h.compactions.length, 0);
      assert.equal(heartbeat.operation?.id, attempt);
      assert.match(heartbeat.message ?? "", /Enable or update your workflow package/);
      if (mode === "missing" || mode === "receipt-only") assert.equal(heartbeat.context?.ticket?.id, "old-001");
      if (mode === "relinked") assert.equal(heartbeat.context?.ticket?.id, "other-001");
    } finally { await h.close(); t.mock.timers.reset(); }
  });
}

for (const producerFirst of [true, false]) {
  test(`startup releases the event handler with blocked services, producer first=${producerFirst}`, async () => {
    const interaction = deferred<Interaction>();
    const mcp = deferred<() => Promise<void>>();
    let interactionClosed = 0;
    let mcpClosed = 0;
    const h = await harness({ startInteraction: () => interaction.promise, registerMcp: () => mcp.promise });
    try {
      if (producerFirst) h.branch.push(...resetEntries());
      await h.emit("session_start");
      if (!producerFirst) h.branch.push(...resetEntries());
      await until(() => h.compactions.length === 1);
      await h.compactions[0].onComplete();
      assert.equal((await h.read()).operation?.phase, "complete");
      await h.emit("session_shutdown");
      const stopped = await h.read();
      interaction.resolve({ target: { managedId: "child", piSessionId: "conversation", instanceId: "late" }, lifecycleChanged() {}, branchChanged() {}, close: async () => { interactionClosed++; } });
      mcp.resolve(async () => { mcpClosed++; });
      await until(() => interactionClosed === 1 && mcpClosed === 1);
      await h.compactions[0].onComplete();
      await h.compactions[0].onError(new Error("late failure"));
      assert.deepEqual(await h.read(), stopped);
    } finally { await h.close(); }
  });
}

for (const service of ["interaction", "mcp"] as const) {
  test(`failed ${service} startup does not block Rules or leave unhandled work`, async () => {
    const fail = async (): Promise<never> => { throw new Error(`${service} initialization failed`); };
    const h = await harness(service === "interaction" ? { startInteraction: fail } : { registerMcp: fail });
    try {
      await h.emit("session_start");
      await until(async () => { try { return (await h.read()).operation?.phase === "error"; } catch { return false; } });
      h.branch.push(...resetEntries());
      await sleep(80);
      assert.equal(h.compactions.length, 0);
      assert.match((await h.read()).message ?? "", /initialization failed/);
    } finally { await h.close(); }
  });
}

test("the bridge refuses messages from the start of a compact fork until its compaction ends", async () => {
  let adapter: Parameters<NonNullable<Dependencies["startInteraction"]>>[0] | undefined;
  const h = await harness({ startInteraction: async (value) => { adapter = value; return { target: { managedId: "child", piSessionId: "conversation", instanceId: "test" }, lifecycleChanged() {}, branchChanged() {}, close: async () => {} }; } });
  try {
    await h.emit("session_start");
    await until(() => adapter !== undefined);
    assert.equal(adapter!.compacting(), true, "also while Pi waits idle for the reset");
    h.branch.push(...resetEntries());
    await until(() => h.compactions.length === 1);
    await h.compactions[0].onComplete();
    assert.equal(adapter!.compacting(), false);
  } finally { await h.close(); }
});

test("shutdown or session replacement invalidates pending reset and late callbacks", async () => {
  for (const replace of [false, true]) {
    const h = await harness();
    try {
      await h.emit("session_start");
      await sleep(20);
      if (replace) h.changeSession(); else await h.emit("session_shutdown");
      h.branch.push(...resetEntries());
      await sleep(80);
      assert.equal(h.compactions.length, 0);
    } finally { await h.close(); }
  }
});

test("compaction failure and relinking during compaction cannot publish success", async () => {
  for (const mode of ["throw", "error", "relink"] as const) {
    const h = await harness();
    try {
      h.branch.push(...resetEntries());
      if (mode === "throw") h.failCompactionRequest();
      await h.emit("session_start");
      if (mode !== "throw") {
        await until(() => h.compactions.length === 1);
        if (mode === "error") await h.compactions[0].onError(new Error("model compaction failed"));
        else {
          h.branch.push(entry("pi-agent-hub-context", { version: 1, updatedAt: 2, ticket: { id: "new-001" } }));
          await h.compactions[0].onComplete();
        }
      }
      await until(async () => { try { return (await h.read()).operation?.phase === "error"; } catch { return false; } });
      assert.equal((await h.read()).operation?.id, attempt);
    } finally { await h.close(); }
  }
});

test("completion rechecks ticket reset after awaiting compaction-state restoration", async () => {
  const h = await harness();
  try {
    h.branch.push(...resetEntries());
    await h.emit("session_start");
    await until(() => h.compactions.length === 1);
    await h.emit("session_before_compact");
    const completing = h.compactions[0].onComplete();
    h.branch.push(entry("pi-agent-hub-context", { version: 1, updatedAt: 2, ticket: { id: "new-001" } }));
    await completing;
    const result = await h.read();
    assert.equal(result.operation?.phase, "error");
    assert.equal(result.context?.ticket?.id, "new-001");
  } finally { await h.close(); }
});

test("invalid launch marker fails rather than falling back to unverified compaction", async () => {
  const h = await harness({}, "1");
  try {
    await h.emit("session_start");
    await until(async () => { try { return (await h.read()).state === "error"; } catch { return false; } });
    assert.equal(h.compactions.length, 0);
    assert.match((await h.read()).message ?? "", /Invalid fork reset token/);
  } finally { await h.close(); }
});

test("deferred compaction callbacks swallow a failed heartbeat write, since Pi does not await them", async () => {
  for (const callback of ["onComplete", "onError"] as const) {
    const h = await harness();
    const dir = dirname(h.file);
    try {
      h.branch.push(...resetEntries());
      await h.emit("session_start");
      await until(() => h.compactions.length === 1);
      // The first heartbeat makes the directory, and may still be on its way.
      await until(async () => Boolean(await h.read()));
      await chmod(dir, 0o500);
      await assert.doesNotReject(callback === "onComplete" ? h.compactions[0].onComplete() : h.compactions[0].onError(new Error("model compaction failed")));
    } finally { await chmod(dir, 0o700); await h.close(); }
  }
});

const plain = () => [{ type: "message", message: { role: "user", content: "Compare options" } }, entry("another-package", { ticketId: "not-ours" })];
const message = (customType: string) => ({ type: "custom_message", customType, content: "Continue", display: false });
const noRules: Command[] = [{ name: "skill:execute", source: "skill" }, { name: "wf-ticket", source: "prompt" }, { name: "wf-tickets", source: "extension" }];
async function strict(t: { mock: { timers: { enable(options: { apis: ["Date"]; now: number }): void; tick(ms: number): void; reset(): void } } }, setup: Setup, prepare?: () => void) {
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const h = await harness({}, attempt, setup);
  try {
    prepare?.();
    await h.emit("session_start");
    await sleep(30);
    assert.equal(h.compactions.length, 0);
    t.mock.timers.tick(5_001);
    await until(async () => (await h.read()).operation?.phase === "error");
    assert.equal(h.compactions.length, 0);
    assert.equal((await h.read()).message, "Fork compaction failed: Ticket reset was not confirmed. Enable or update your workflow package, then retry from the original session.");
  } finally { await h.close(); t.mock.timers.reset(); }
}

test("without a workflow package, an untracked copy compacts at once and completes", async () => {
  const h = await harness({}, attempt, { history: plain(), getCommands: () => noRules });
  try {
    await h.emit("session_start");
    // One poll is 50 ms: the first check already starts it.
    await sleep(20);
    assert.equal(h.compactions.length, 1);
    h.branch.push({ type: "compaction", summary: "Compared options" });
    await h.compactions[0].onComplete();
    assert.deepEqual((await h.read()).operation, { kind: "fork-compact", phase: "complete", id: attempt });
  } finally { await h.close(); }
});

for (const [name, tracked] of [
  ["linked context", entry("pi-agent-hub-context", { version: 1, updatedAt: 1, ticket: { id: "old-001" } })],
  ["cleared context", resetEntries()[0]],
  ["cleared workflow", resetEntries()[1]],
  ["malformed workflow", entry("workflow-runtime", null)],
  ["earlier reset receipt", resetEntries("other-attempt-123456")[2]],
  ["metadata failure", entry("workflow-runtime-metadata-failure", { operation: "title" })],
  ["legacy indicator", entry("workflow-indicator", { ticketId: "old-001" })],
  ["legacy execution", entry("long-execute", {})],
  ["continuation message", message("workflow-runtime-event")],
] as const) {
  for (const where of ["history", "otherBranch"] as const) {
    test(`without a workflow package, a copy with a ${name} in its ${where} keeps the strict check`, async (t) => {
      await strict(t, { getCommands: () => noRules, history: where === "history" ? [...plain(), tracked] : plain(), ...(where === "otherBranch" ? { otherBranch: [tracked] } : {}) });
    });
  }
}

for (const order of ["before", "after"] as const) {
  test(`a workflow package that registers ${order} Hub keeps the strict check for an empty history`, async (t) => {
    const globals = globalThis as Record<symbol, unknown>;
    const register = () => { globals[RESET_CAPABILITY] = { version: 1 }; };
    try {
      if (order === "before") register();
      await strict(t, { history: [], getCommands: () => [] }, order === "after" ? register : undefined);
    } finally { delete globals[RESET_CAPABILITY]; }
  });
}

for (const [name, getCommands] of [
  ["its command", () => [{ name: "wf-ticket", source: "extension" }]],
  ["the only command of its first versions", () => [{ name: "wf-clear", source: "extension" }]],
  ["its command renamed after a clash", () => [{ name: "wf-ticket:2", source: "extension" }]],
  ["unreadable commands", () => { throw new Error("not initialized"); }],
] as const) {
  test(`${name} without the marker keeps the strict check for an empty history`, async (t) => {
    await strict(t, { history: [], getCommands: getCommands as () => Command[] });
  });
}

test("tracking data that appears during compaction fails a fork without a workflow package", async () => {
  for (const where of ["branch", "otherBranch"] as const) {
    const otherBranch: unknown[] = [];
    const h = await harness({}, attempt, { history: plain(), otherBranch, getCommands: () => [] });
    try {
      await h.emit("session_start");
      await until(() => h.compactions.length === 1);
      (where === "branch" ? h.branch : otherBranch).push(entry("workflow-runtime", { updatedAt: 2, orchestration: { tickets: [{ id: "new-001" }] } }));
      await h.compactions[0].onComplete();
      const result = await h.read();
      assert.equal(result.operation?.phase, "error");
      assert.match(result.message ?? "", /Ticket or workflow changed during compaction/);
    } finally { await h.close(); }
  }
});

for (const when of ["before", "during"] as const) test(`a run published after the receipt, ${when} compaction, fails the fork only at completion`, async () => {
  const h = await harness();
  const run = entry("workflow-runtime", { updatedAt: 2, orchestration: { tickets: [{ id: "new-001" }] } });
  try {
    h.branch.push(...resetEntries());
    if (when === "before") h.branch.push(run);
    await h.emit("session_start");
    await until(() => h.compactions.length === 1);
    if (when === "during") h.branch.push(run);
    await h.compactions[0].onComplete();
    const result = await h.read();
    assert.equal(result.operation?.phase, "error");
    assert.match(result.message ?? "", /Ticket or workflow changed during compaction/);
  } finally { await h.close(); }
});

test("a failed fork keeps its reason while it stays failed, and no other state shows it", async () => {
  const h = await harness();
  const shown = async () => { const { state, message } = await h.read(); return [state, message]; };
  try {
    h.branch.push(...resetEntries());
    await h.emit("session_start");
    await until(() => h.compactions.length === 1);
    await h.compactions[0].onError(new Error("model compaction failed"));
    const failed = ["error", "Fork compaction failed: model compaction failed"];
    assert.deepEqual(await shown(), failed);
    await h.emit("model_select");
    assert.deepEqual(await shown(), failed, "a refresh");
    await h.emit("ui_prompt_start");
    assert.deepEqual(await shown(), ["waiting", undefined]);
    await h.emit("ui_prompt_end");
    assert.deepEqual(await shown(), failed, "back in the failure the prompt interrupted");
    await h.emit("agent_start");
    assert.deepEqual(await shown(), ["running", undefined]);
    await h.emit("agent_settled");
    assert.deepEqual(await shown(), ["waiting", undefined]);
    await h.emit("model_select");
    assert.deepEqual(await shown(), ["waiting", undefined]);
    await h.emit("session_shutdown");
    assert.deepEqual(await shown(), ["shutdown", undefined]);
  } finally { await h.close(); }
});

import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import piAgentHubExtension, { DASHBOARD_NOTE, FORK_NAME_NOTE } from "../src/extension/index.js";
import { forkBoundary } from "../src/extension/historical-fork.js";
import { FORK_COMPACT_ENV, FORK_DELIVERY_ENV, KIND_ENV, PRIMARY_CWD_ENV, SESSION_ID_ENV, STATE_ENV, WORKTREE_GUIDANCE_ENV } from "../src/core/names.js";
import { WORKTREE_GUIDANCE_MAX_LENGTH } from "../src/core/worktree-context.js";
import { heartbeatPath, helperCompactionPath } from "../src/core/paths.js";
import { HEARTBEAT_INTERVAL_MS, HEARTBEAT_STALE_MS } from "../src/core/status.js";
import { publishThemeCommand } from "../src/core/theme-command.js";
import { nameCommandPath, publishNameCommand } from "../src/core/name-command.js";
import { writeJsonAtomic } from "../src/core/atomic-json.js";
import type { Heartbeat } from "../src/core/types.js";
import type { InteractionAdapter } from "../src/extension/session-interaction.js";
import { ORCHESTRATION_EPIC_ENTRY, ORCHESTRATION_PLANNING_ENTRY, ORCHESTRATION_RUN_ENTRY, ORCHESTRATION_TICKET_ENTRY } from "./fixtures/orchestration.js";
import { overrideEnv } from "./helpers.js";

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");
const FORK_ATTEMPT = "571b5a3d-55fa-4c90-b5cc-fc2f907785d1";
const resetEntries = () => [
  { type: "custom", customType: "pi-agent-hub-context", data: { version: 1, updatedAt: Date.now() } },
  { type: "custom", customType: "workflow-runtime", data: { updatedAt: Date.now(), steps: [{ id: "execute", short: "EX", label: "Execute" }] } },
  { type: "custom", customType: "workflow-runtime-reset", data: { version: 1, id: FORK_ATTEMPT, status: "ready" } },
];

/**
 * Prepares one managed extension process with its own state dir. Each test loads it, shuts it down
 * and closes it in its own order; `close` restores the env and forgets the loaded extension.
 */
async function extensionHarness(id: string, prefix: string, options: { env?: Record<string, string | undefined>; pi?: Record<string, unknown> } = {}) {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const root = await mkdtemp(join(tmpdir(), prefix));
  const restore = overrideEnv({ [SESSION_ID_ENV]: id, [STATE_ENV]: root, ...options.env });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = {
    on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); },
    registerTool() {},
    ...options.pi,
  };
  return {
    root,
    handlers,
    load: () => piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]),
    readHeartbeat: async () => JSON.parse(await readFile(heartbeatPath(id, { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat,
    shutdown: (ctx: unknown) => handlers.get("session_shutdown")?.({}, ctx),
    close() {
      restore();
      delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    },
  };
}

test("piAgentHubExtension registers handlers once per active process", async () => {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const events: string[] = [];
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = {
    on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) {
      events.push(name);
      handlers.set(name, handler);
    },
  };

  piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);
  piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);

  assert.deepEqual(events, ["before_agent_start", "tool_call", "session_start", "input", "context", "turn_end", "message_start", "message_update", "message_end", "session_tree", "model_select", "thinking_level_select", "session_info_changed", "agent_start", "tool_execution_start", "tool_execution_end", "agent_end", "agent_settled", "session_before_compact", "session_compact", "session_compact_failed", "ui_prompt_start", "ui_prompt_end", "session_shutdown"]);

  await handlers.get("session_shutdown")?.({}, { cwd: "/repo" });
  piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);

  assert.deepEqual(events, [
    "before_agent_start", "tool_call", "session_start", "input", "context", "turn_end", "message_start", "message_update", "message_end", "session_tree", "model_select", "thinking_level_select", "session_info_changed", "agent_start", "tool_execution_start", "tool_execution_end", "agent_end", "agent_settled", "session_before_compact", "session_compact", "session_compact_failed", "ui_prompt_start", "ui_prompt_end", "session_shutdown",
    "before_agent_start", "tool_call", "session_start", "input", "context", "turn_end", "message_start", "message_update", "message_end", "session_tree", "model_select", "thinking_level_select", "session_info_changed", "agent_start", "tool_execution_start", "tool_execution_end", "agent_end", "agent_settled", "session_before_compact", "session_compact", "session_compact_failed", "ui_prompt_start", "ui_prompt_end", "session_shutdown",
  ]);
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
});

for (const kind of [undefined, "subagent"]) test(`a command that would close every session is blocked in a ${kind ?? "main"} session`, async () => {
  const { handlers, load, close } = await extensionHarness("guarded", "guard-", { env: { [KIND_ENV]: kind, TMUX: "/tmp/tmux-501/default,1,0" } });
  try {
    load();
    const call = (toolName: string, command: string) => handlers.get("tool_call")!({ toolName, input: { command } }, {}) as unknown as { block?: boolean; reason?: string } | undefined;
    const blocked = call("bash", "TMUX_TMPDIR=/tmp/x tmux kill-server");
    assert.equal(blocked?.block, true);
    assert.match(blocked?.reason ?? "", /-S <socket>/u);
    assert.equal(call("bash", "tmux -S /tmp/x/sock kill-server"), undefined);
    assert.equal(call("write", "tmux kill-server"), undefined);
  } finally { close(); }
});

test("name commands apply once to the exact conversation and ignore stale, expired, or malformed requests", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-name-command-"));
  const restore = overrideEnv({ [STATE_ENV]: root, [SESSION_ID_ENV]: "rename-test" });
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 100_000 });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const names: string[] = [];
  let nativeName = "original";
  let branch: unknown[] = [];
  const ctx = { cwd: root, hasUI: false, sessionManager: { getSessionId: () => "conversation", getBranch: () => branch } };
  const poll = async () => {
    t.mock.timers.tick(1_000);
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  try {
    piAgentHubExtension({
      on: (event: string, handler: (event: unknown, ctx: unknown) => Promise<void>) => { handlers.set(event, handler); },
      registerTool() {},
      getSessionName: () => nativeName,
      setSessionName: (name: string) => { names.push(name); nativeName = name; },
    } as unknown as Parameters<typeof piAgentHubExtension>[0]);
    await handlers.get("session_start")?.({}, ctx);
    // A command already present when this extension started must not replay.
    await publishNameCommand("rename-test", "conversation", "old");
    await poll();
    assert.deepEqual(names, []);
    await publishNameCommand("rename-test", "different-conversation", "wrong target");
    await poll();
    assert.deepEqual(names, []);
    await publishNameCommand("rename-test", "conversation", "expired");
    t.mock.timers.tick(6_000);
    await poll();
    assert.deepEqual(names, []);
    const malformed = await publishNameCommand("rename-test", "conversation", "valid");
    await writeJsonAtomic(nameCommandPath("rename-test"), { ...malformed, name: "bad\nname" });
    await poll();
    assert.deepEqual(names, []);
    await writeJsonAtomic(nameCommandPath("rename-test"), { ...malformed, updatedAt: Date.now() + 60_000 });
    await poll();
    assert.deepEqual(names, []);
    branch = [{ type: "custom", customType: "pi-agent-hub-context", data: {
      version: 1, updatedAt: Date.now(), ticket: { id: "naming-001", subtitle: "Stable ticket names" },
    } }];
    await publishNameCommand("rename-test", "conversation", "Blocked Manual Name");
    await poll();
    assert.deepEqual(names, [], "a linked ticket must block a pending manual name command");
    branch = [];
    await poll();
    assert.deepEqual(names, [], "unlinking must not replay the blocked request");
    await publishNameCommand("rename-test", "conversation", "Canonical Name");
    await poll();
    assert.deepEqual(names, ["Canonical Name"]);
    const heartbeat = JSON.parse(await readFile(heartbeatPath("rename-test"), "utf8")) as Heartbeat;
    assert.equal(heartbeat.piSessionName, "Canonical Name");
    nativeName = "Changed in Pi";
    await poll();
    assert.deepEqual(names, ["Canonical Name"]);
    assert.equal(nativeName, "Changed in Pi");
  } finally {
    await handlers.get("session_shutdown")?.({}, ctx);
    t.mock.timers.reset();
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

test("compact fork waits for the producer reset, preserves the CLI name, and requests a bounded handoff", async () => {
  const names: string[] = [];
  const compactions: unknown[] = [];
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("fork-compact", "pi-agent-hub-extension-fork-compact-", {
    env: { [PRIMARY_CWD_ENV]: "/repos/example-api", [FORK_COMPACT_ENV]: FORK_ATTEMPT },
    pi: {
      setSessionName(name: string) { names.push(name); },
      getSessionName() { return names.at(-1) ?? "Fork · previous task"; },
    },
  });
  const branch: unknown[] = [
    { type: "custom", customType: "pi-agent-hub-context", data: { version: 1, updatedAt: 1, ticket: { id: "old-001" } } },
    { type: "custom", customType: "workflow-runtime", data: { steps: [{ id: "execute", short: "EX", label: "Execute" }], activeStep: "execute", ticketId: "old-001", updatedAt: 1 } },
  ];
  const ctx = {
    cwd: root,
    hasUI: false,
    compact(options: unknown) { compactions.push(options); },
    sessionManager: { getBranch: () => branch, getSessionId: () => "fork-conversation" },
  };

  try {
    load();
    assert.equal(process.env[FORK_COMPACT_ENV], FORK_ATTEMPT, "other extension factories must be able to capture the fork marker");
    await handlers.get("session_start")?.({ reason: "startup" }, ctx);
    assert.equal(process.env[FORK_COMPACT_ENV], undefined);
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    assert.equal(compactions.length, 0, "Hub must not compact before Rules resets the child");
    const pending = await readHeartbeat();
    assert.equal(pending.context?.ticket?.id, "old-001", "do not hide the inherited ticket to simulate reset");
    branch.push(...resetEntries());
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    assert.deepEqual(names, [], "startup must not overwrite the name set by --name");
    assert.equal(compactions.length, 1);
    const compactOptions = compactions[0] as { customInstructions?: string; onComplete?: () => void | Promise<void>; onError?: (error: Error) => void | Promise<void> };
    assert.equal(typeof compactOptions.customInstructions, "string");
    assert.ok((compactOptions.customInstructions?.length ?? 0) <= 500);
    assert.match(compactOptions.customInstructions ?? "", /branches from the prior conversation/i);
    assert.match(compactOptions.customInstructions ?? "", /another agent will continue/i);
    assert.match(compactOptions.customInstructions ?? "", /product decisions/i);
    assert.match(compactOptions.customInstructions ?? "", /new task/i);
    await handlers.get("session_before_compact")?.({ reason: "startup", willRetry: false }, ctx);
    const running = await readHeartbeat();
    assert.equal(running.state, "running");
    assert.equal(running.piSessionName, "Fork · previous task");
    assert.deepEqual(running.operation, { kind: "fork-compact", phase: "running", id: FORK_ATTEMPT });
    assert.equal(running.context?.ticket, undefined);
    assert.equal(running.workflow, undefined);
    await compactOptions.onComplete?.();
    const complete = await readHeartbeat();
    assert.equal(complete.operation?.kind, "fork-compact");
    assert.equal(complete.operation?.phase, "complete");
    assert.equal(complete.context?.ticket, undefined);
    assert.equal(complete.operation?.id, FORK_ATTEMPT);
    assert.equal(complete.workflow, undefined);
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("compaction publishes transient running and restores or preserves continuation state", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("compaction", "pi-agent-hub-extension-compaction-", {
    pi: { getSessionName() { return "Compaction"; } },
  });
  const ctx = { cwd: root, hasUI: false };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    const started = await readHeartbeat();

    await handlers.get("session_before_compact")?.({ reason: "manual", willRetry: false }, ctx);
    const compacting = await readHeartbeat();
    assert.equal(compacting.state, "running");
    assert.equal(compacting.stateSince, started.stateSince);

    await handlers.get("session_compact")?.({ reason: "manual", willRetry: false }, ctx);
    const restored = await readHeartbeat();
    assert.equal(restored.state, "waiting");
    assert.equal(restored.stateSince, started.stateSince);

    await handlers.get("session_before_compact")?.({ reason: "overflow", willRetry: true }, ctx);
    const retrying = await readHeartbeat();
    assert.equal(retrying.state, "running");
    await handlers.get("session_compact")?.({ reason: "overflow", willRetry: true }, ctx);
    const continuing = await readHeartbeat();
    assert.equal(continuing.state, "running");
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("a helper's extension reports only that a compaction runs, in its own file, and never touches its producer's heartbeat", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("kid", "kid-compaction-", { env: { PI_TMUX_SUBAGENTS_JOB_ID: "job", PI_AGENT_HUB_KIND: "subagent" } });
  const ctx = { cwd: root, hasUI: false };
  const file = helperCompactionPath("kid", { [STATE_ENV]: root });
  const phase = async () => { await new Promise((resolve) => setTimeout(resolve, 30)); return JSON.parse(await readFile(file, "utf8").catch(() => "null")) as { managedSessionId: string; at: number; updatedAt: number } | null; };
  try {
    const theirs = heartbeatPath("kid", { [STATE_ENV]: root });
    await writeJsonAtomic(theirs, { owner: "producer" });
    load();
    await handlers.get("session_start")?.({}, ctx);
    assert.equal(await phase(), null);
    for (const end of ["session_compact", "session_compact_failed", "session_shutdown"]) {
      await handlers.get("session_before_compact")!({ reason: "threshold", willRetry: false }, ctx);
      const running = await phase();
      assert.ok(running?.managedSessionId === "kid" && running.at > 0 && running.updatedAt >= running.at, end);
      if (end !== "session_shutdown") { await handlers.get(end)!({ reason: "threshold", willRetry: false }, ctx); assert.equal(await phase(), null, end); }
    }
    await shutdown(ctx);
    assert.equal(await phase(), null, "gone with the helper");
    assert.equal(await readFile(theirs, "utf8").then((text) => JSON.parse(text).owner), "producer");
  } finally { close(); }
});

test("a resumed conversation reports waiting since its last message, and a fork since its creation", async () => {
  const resumed = (created: string) => heartbeatWithSessionManager({
    getHeader: () => ({ type: "session", timestamp: created }),
    // Custom entries written on load are not conversation activity.
    getBranch: () => [
      { type: "message", timestamp: "2026-10-28T00:39:05.421Z", message: { role: "assistant" } },
      { type: "custom", customType: "workflow-runtime", timestamp: "2026-11-25T23:34:40.619Z", data: {} },
    ],
  }, async () => {});
  assert.equal((await resumed("2026-10-06T19:15:12.094Z")).stateSince, Date.parse("2026-10-28T00:39:05.421Z"));
  assert.equal((await resumed("2026-11-25T23:30:00.000Z")).stateSince, Date.parse("2026-11-25T23:30:00.000Z"));
});

test("blocking Pi prompts publish waiting and restore the prior lifecycle state and activity time", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("prompt-lifecycle", "pi-agent-hub-extension-prompt-", {
    env: { PI_TMUX_SUBAGENTS_JOB_ID: undefined },
  });
  const ctx = { cwd: root, hasUI: false };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    const idleOrigin = await readHeartbeat();
    await handlers.get("ui_prompt_start")?.({ method: "confirm" }, ctx);
    let heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "waiting");
    await handlers.get("ui_prompt_end")?.({ method: "confirm" }, ctx);
    heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "waiting");
    assert.equal(heartbeat.stateSince, idleOrigin.stateSince);

    await handlers.get("agent_start")?.({}, ctx);
    const runningOrigin = await readHeartbeat();
    await handlers.get("ui_prompt_start")?.({ method: "select" }, ctx);
    heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "waiting");
    await handlers.get("ui_prompt_start")?.({ method: "input" }, ctx);
    await handlers.get("ui_prompt_end")?.({ method: "select" }, ctx);
    heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "running");
    assert.equal(heartbeat.stateSince, runningOrigin.stateSince);

    const restored = heartbeat;
    await handlers.get("ui_prompt_end")?.({ method: "input" }, ctx);
    assert.deepEqual(await readHeartbeat(), restored);
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("a name change or a lifecycle transition in flight does not overwrite a question that opens before its heartbeat", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("info-prompt", "pi-agent-hub-extension-info-prompt-", {
    env: { PI_TMUX_SUBAGENTS_JOB_ID: undefined },
  });
  const ctx = { cwd: root, hasUI: false };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("agent_start")?.({}, ctx);
    // set_session_name emits session_info_changed without waiting; ask_user_question then opens its prompt.
    const infoChanged = handlers.get("session_info_changed")?.({}, ctx);
    await handlers.get("ui_prompt_start")?.({ method: "custom" }, ctx);
    await infoChanged;
    assert.equal((await readHeartbeat()).state, "waiting");
    await handlers.get("ui_prompt_end")?.({ method: "custom" }, ctx);
    await handlers.get("agent_end")?.({}, ctx);
    // A lifecycle transition still in its theme step does not overwrite a newer one either.
    const started = handlers.get("agent_start")?.({}, ctx);
    await handlers.get("ui_prompt_start")?.({ method: "custom" }, ctx);
    await started;
    assert.equal((await readHeartbeat()).state, "waiting");
    // The prompt closes during the run it interrupted: the run's state returns.
    await handlers.get("ui_prompt_end")?.({ method: "custom" }, ctx);
    assert.equal((await readHeartbeat()).state, "running");
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("newer lifecycle transitions and shutdown reject stale prompt restoration", async () => {
  const { root, handlers, load, readHeartbeat, close } = await extensionHarness("prompt-stale", "pi-agent-hub-extension-prompt-stale-", {
    env: { PI_TMUX_SUBAGENTS_JOB_ID: undefined },
  });
  const ctx = { cwd: root, hasUI: false };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("agent_start")?.({}, ctx);
    await handlers.get("ui_prompt_start")?.({ method: "editor" }, ctx);
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
    await handlers.get("agent_start")?.({}, ctx);
    const sameStateOwner = await readHeartbeat();
    assert.equal(sameStateOwner.state, "running");
    await handlers.get("ui_prompt_end")?.({ method: "editor" }, ctx);
    assert.deepEqual(await readHeartbeat(), sameStateOwner);

    await handlers.get("ui_prompt_start")?.({ method: "custom" }, ctx);
    await handlers.get("agent_end")?.({}, ctx);
    await handlers.get("agent_settled")?.({}, ctx);
    const differentStateOwner = await readHeartbeat();
    assert.equal(differentStateOwner.state, "waiting");
    await handlers.get("ui_prompt_end")?.({ method: "custom" }, ctx);
    assert.deepEqual(await readHeartbeat(), differentStateOwner);

    await handlers.get("ui_prompt_start")?.({ method: "confirm" }, ctx);
    await handlers.get("session_shutdown")?.({}, ctx);
    const shutdown = await readHeartbeat();
    assert.equal(shutdown.state, "shutdown");
    await handlers.get("ui_prompt_end")?.({ method: "confirm" }, ctx);
    assert.deepEqual(await readHeartbeat(), shutdown);
  } finally {
    close();
  }
});

test("an extension error owns lifecycle state over a stale prompt end", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("prompt-error", "pi-agent-hub-extension-prompt-error-", {
    env: { [FORK_COMPACT_ENV]: FORK_ATTEMPT, PI_TMUX_SUBAGENTS_JOB_ID: undefined },
    pi: { setSessionName() {} },
  });
  let compactOptions: { onError?: (error: Error) => void } | undefined;
  const ctx = { cwd: root, hasUI: false, sessionManager: { getBranch: resetEntries }, compact(options: { onError?: (error: Error) => void }) { compactOptions = options; } };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await handlers.get("ui_prompt_start")?.({ method: "confirm" }, ctx);
    await compactOptions?.onError?.(new Error("compact failed"));
    let error = await readHeartbeat();
    for (let attempt = 0; error.state !== "error" && attempt < 20; attempt += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      error = await readHeartbeat();
    }
    assert.equal(error.state, "error");
    assert.equal(error.operation?.phase, "error");
    await handlers.get("ui_prompt_end")?.({ method: "confirm" }, ctx);
    assert.deepEqual(await readHeartbeat(), error);
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("a failed or cancelled compaction ends with its reason, and a long one stays live without a watchdog", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("compaction-failed", "pi-agent-hub-extension-compact-failed-");
  const ctx = { cwd: root, hasUI: false };
  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    const started = await readHeartbeat();
    await handlers.get("session_before_compact")?.({ reason: "manual", willRetry: false }, ctx);
    t.mock.timers.tick(HEARTBEAT_STALE_MS * 2);
    for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    let heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "running");
    assert.equal(heartbeat.activity?.compaction?.phase, "running");
    await handlers.get("session_compact_failed")?.({ reason: "manual", aborted: false, errorMessage: "Compaction failed: no credit" }, ctx);
    heartbeat = await readHeartbeat();
    assert.equal(heartbeat.state, "waiting");
    assert.equal(heartbeat.stateSince, started.stateSince);
    assert.deepEqual({ ...heartbeat.activity?.compaction, at: 0 }, { phase: "failed", at: 0, error: "no credit" });
    await handlers.get("session_before_compact")?.({ reason: "threshold", willRetry: false }, ctx);
    await handlers.get("session_compact_failed")?.({ reason: "threshold", aborted: true }, ctx);
    assert.equal((await readHeartbeat()).activity?.compaction?.phase, "cancelled");
    // A failure Pi reports without having started one changes nothing.
    await handlers.get("session_compact_failed")?.({ reason: "overflow", aborted: false, errorMessage: "late" }, ctx);
    assert.equal((await readHeartbeat()).activity?.compaction?.phase, "cancelled");
    await shutdown(ctx);
    assert.equal((await readHeartbeat()).activity, undefined);
  } finally {
    t.mock.timers.reset();
    close();
  }
});

test("a compaction whose end Pi never reports does not stay: two idle ticks or a settled run drop it, a busy Pi keeps it", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("compaction-missed", "pi-agent-hub-extension-compact-missed-");
  let idle = false;
  const ctx = { cwd: root, hasUI: false, isIdle: () => idle };
  const until = async (predicate: (heartbeat: Heartbeat) => boolean) => {
    for (const end = Date.now() + 2_000; Date.now() < end; await new Promise<void>((resolve) => setImmediate(resolve))) {
      const heartbeat = await readHeartbeat().catch(() => undefined);
      if (heartbeat && predicate(heartbeat)) return heartbeat;
    }
    assert.fail("heartbeat never matched");
  };
  const settle = async () => { for (let i = 0; i < 50; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("session_before_compact")?.({ reason: "manual", willRetry: false }, ctx);
    for (let i = 0; i < 8; i += 1) { t.mock.timers.tick(HEARTBEAT_INTERVAL_MS); await settle(); }
    assert.equal((await readHeartbeat()).activity?.compaction?.phase, "running", "slow is not missed");
    idle = true;
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS); await settle();
    assert.equal((await readHeartbeat()).activity?.compaction?.phase, "running");
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS);
    const dropped = await until((heartbeat) => heartbeat.state === "waiting");
    assert.equal(dropped.activity, undefined, "no claimed result");
    idle = false;
    await handlers.get("agent_start")?.({}, ctx);
    await handlers.get("session_before_compact")?.({ reason: "threshold", willRetry: false }, ctx);
    await handlers.get("agent_settled")?.({}, ctx);
    const settled = await readHeartbeat();
    assert.deepEqual([settled.state, settled.activity], ["waiting", undefined]);
  } finally {
    await shutdown(ctx);
    t.mock.timers.reset();
    close();
  }
});

test("Hub's own Compact reports the size before and after; an automatic one the size before; sends wait only for a manual one", async () => {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-compact-size-"));
  const restore = overrideEnv({ [SESSION_ID_ENV]: "compact-size", [STATE_ENV]: root, [KIND_ENV]: undefined, PI_TMUX_SUBAGENTS_JOB_ID: undefined });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [] };
  let adapter!: Parameters<typeof import("../src/extension/session-interaction.js").startSessionInteraction>[0];
  let idle = true;
  let tokens: number | null = 152_000;
  let options!: { onComplete(result: unknown): void; onError(error: Error): void };
  const ctx = { cwd: root, hasUI: false, isIdle: () => idle, hasPendingMessages: () => false, ui: { getEditorText: () => "", setEditorText() {} },
    getContextUsage: () => ({ tokens, contextWindow: 200_000 }), compact(value: typeof options) { options = value; idle = false; },
    sessionManager: { getSessionId: () => "conversation", getBranch: () => [] } };
  const emit = (name: string, event: unknown = {}) => handlers.get(name)!(event, ctx);
  const read = async () => JSON.parse(await readFile(heartbeatPath("compact-size", { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat;
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (value) => { adapter = value; return { target: { managedId: "compact-size", piSessionId: "conversation", instanceId: "i" }, lifecycleChanged() {}, branchChanged() {}, close: async () => {} }; } });
    await emit("session_start");
    assert.deepEqual((await read()).contextUsage, { tokens: 152_000, window: 200_000 });
    let done = 0;
    adapter.compact(undefined, { onComplete: () => { done += 1; }, onError() {} });
    assert.equal(adapter.compacting(), true, "from the call, before Pi's first event");
    await emit("session_before_compact", { reason: "manual", willRetry: false });
    tokens = null;
    await emit("session_compact", { reason: "manual", willRetry: false, compactionEntry: { tokensBefore: 152_000 } });
    assert.equal((await read()).activity?.compaction?.phase, "running", "the size after comes with Pi's callback");
    assert.equal(adapter.compacting(), true);
    idle = true;
    options.onComplete({ estimatedTokensAfter: 18_000 });
    assert.equal(done, 1);
    assert.equal(adapter.compacting(), false);
    await emit("model_select");
    let heartbeat = await read();
    assert.deepEqual({ ...heartbeat.activity?.compaction, at: 0 }, { phase: "done", at: 0, before: 152_000, after: 18_000 });
    assert.equal(heartbeat.state, "waiting");
    assert.deepEqual(heartbeat.contextUsage, { tokens: 18_000, window: 200_000, afterCompaction: true });
    // Pi's own compaction during a run: messages queue as usual, and nobody knows the size after.
    idle = false;
    await emit("before_agent_start", { systemPrompt: "" });
    await emit("agent_start");
    await emit("session_before_compact", { reason: "threshold", willRetry: false });
    assert.equal(adapter.compacting(), false);
    await emit("session_compact", { reason: "threshold", willRetry: false, compactionEntry: { tokensBefore: 170_000 } });
    heartbeat = await read();
    assert.deepEqual({ ...heartbeat.activity?.compaction, at: 0 }, { phase: "done", at: 0, before: 170_000 });
    assert.equal(heartbeat.state, "running");
    assert.deepEqual(heartbeat.contextUsage, { window: 200_000, afterCompaction: true });
    tokens = 21_000;
    await emit("model_select");
    assert.deepEqual((await read()).contextUsage, { tokens: 21_000, window: 200_000 });
    // A manual one right after Pi's own: the end of the first does not let go of the second.
    await emit("session_before_compact", { reason: "threshold", willRetry: false });
    await emit("session_compact", { reason: "threshold", willRetry: false, compactionEntry: { tokensBefore: 60_000 } });
    await emit("session_before_compact", { reason: "manual", willRetry: false });
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(adapter.compacting(), true, "still held once the first one's timer has run");
    // Another extension starts a run while a manual one goes on: Pi still refuses messages, and the end still counts.
    await emit("before_agent_start", { systemPrompt: "" });
    await emit("agent_start");
    assert.equal(adapter.compacting(), true);
    assert.equal((await read()).activity?.compaction?.phase, "running");
    const ending = emit("session_compact", { reason: "manual", willRetry: false, compactionEntry: { tokensBefore: 50_000 } });
    await ending.then(() => assert.equal(adapter.compacting(), true, "until Pi itself lets go"));
    assert.equal((await read()).activity?.compaction?.phase, "done");
    assert.equal((await read()).state, "running");
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(adapter.compacting(), false);
    // One the user typed in the terminal holds sends too.
    await emit("session_before_compact", { reason: "manual", willRetry: false });
    assert.equal(adapter.compacting(), true);
  } finally {
    // Also after a failure: its timers would keep the test process alive.
    await emit("session_shutdown");
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

test("tool calls publish a debounced live activity heartbeat that agent_end clears", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 200_000 });
  const { root, handlers, load, readHeartbeat: readLatest, shutdown, close } = await extensionHarness("tool-activity", "pi-agent-hub-extension-activity-");
  const ctx = { cwd: root, hasUI: false };
  const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
  // Heartbeat writes are real file I/O while timers are mocked; poll by wall-clock turns, not a fixed count.
  const readHeartbeat = async (predicate: (heartbeat: Heartbeat) => boolean): Promise<Heartbeat> => {
    let last: Heartbeat | undefined;
    for (let i = 0; i < 2_000; i += 1) {
      try {
        last = await readLatest();
        if (predicate(last)) return last;
      } catch {}
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
    assert.fail(`timed out waiting for activity heartbeat: ${JSON.stringify(last?.activity)}`);
  };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    // Drain the startup heartbeats so only the activity debounce can write during the window below.
    t.mock.timers.tick(3_000);
    await flush();
    await handlers.get("agent_start")?.({}, ctx);
    let heartbeat = await readHeartbeat((item) => item.state === "running");
    assert.equal(heartbeat.activity, undefined);

    await handlers.get("tool_execution_start")?.({ toolCallId: "read-1", toolName: "read", args: { path: `${root}/src/a.ts` } }, ctx);
    t.mock.timers.tick(749);
    await flush();
    heartbeat = await readHeartbeat(() => true);
    assert.equal(heartbeat.activity, undefined, "activity publishes only after the 750 ms debounce");
    t.mock.timers.tick(1);
    heartbeat = await readHeartbeat((item) => item.activity !== undefined);
    assert.deepEqual(heartbeat.activity, { current: { tool: "read", detail: "src/a.ts", at: 203_000 }, calls: 1, eventAt: 203_000 });

    t.mock.timers.tick(250);
    await handlers.get("tool_execution_start")?.({ toolCallId: "bash-1", toolName: "bash", args: { command: "npm test\nrm -rf dist" } }, ctx);
    await handlers.get("tool_execution_end")?.({ toolCallId: "read-1", toolName: "read", isError: false }, ctx);
    t.mock.timers.tick(750);
    heartbeat = await readHeartbeat((item) => item.activity?.current?.tool === "bash");
    assert.deepEqual(heartbeat.activity, {
      current: { tool: "bash", detail: "npm test", script: true, at: 204_000 },
      recent: [{ tool: "read", detail: "src/a.ts", at: 203_000 }],
      calls: 2, eventAt: 204_000,
    });

    await handlers.get("agent_end")?.({}, ctx);
    await handlers.get("agent_settled")?.({}, ctx);
    heartbeat = await readHeartbeat((item) => item.state === "waiting");
    assert.deepEqual(heartbeat.activity, { recent: [{ tool: "read", detail: "src/a.ts", at: 203_000 }], calls: 2, eventAt: 204_000 });
    // A new run counts from zero.
    await handlers.get("agent_start")?.({}, ctx);
    heartbeat = await readHeartbeat((item) => item.state === "running");
    assert.deepEqual(heartbeat.activity, { recent: [{ tool: "read", detail: "src/a.ts", at: 203_000 }], eventAt: 204_000 });
  } finally {
    await shutdown(ctx);
    t.mock.timers.reset();
    close();
  }
});

test("heartbeats carry the live model and republish on model and thinking changes", async () => {
  const { root, handlers, load, readHeartbeat: read, close } = await extensionHarness("model-session", "pi-agent-hub-extension-model-");
  const ctx: Record<string, unknown> = { cwd: root, hasUI: false, model: { provider: "anthropic", id: "claude-opus-4-5" }, thinkingLevel: "medium" };
  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("agent_start")?.({}, ctx);
    assert.deepEqual((await read()).model, { provider: "anthropic", id: "claude-opus-4-5", thinking: "medium" });
    // Context use rides the same heartbeat; unknown right after a compaction, it says so without the old number.
    assert.equal((await read()).contextUsage, undefined);
    ctx.getContextUsage = () => ({ tokens: 84_000, contextWindow: 200_000, percent: 42 });
    await handlers.get("model_select")?.({}, ctx);
    assert.deepEqual((await read()).contextUsage, { tokens: 84_000, window: 200_000 });
    ctx.getContextUsage = () => ({ tokens: null, contextWindow: 200_000, percent: null });
    await handlers.get("model_select")?.({}, ctx);
    assert.deepEqual((await read()).contextUsage, { window: 200_000, afterCompaction: true });
    ctx.model = { provider: "openai", id: "gpt-5" };
    await handlers.get("model_select")?.({}, ctx);
    assert.deepEqual((await read()).model, { provider: "openai", id: "gpt-5", thinking: "medium" });
    ctx.thinkingLevel = "high";
    await handlers.get("thinking_level_select")?.({}, ctx);
    assert.deepEqual((await read()).model, { provider: "openai", id: "gpt-5", thinking: "high" });
    await handlers.get("session_shutdown")?.({}, ctx);
    assert.equal((await read()).model, undefined);
  } finally {
    close();
  }
});

test("piAgentHubExtension appends the dashboard note only to managed parent turns before bounded worktree guidance", async () => {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const keys = [SESSION_ID_ENV, KIND_ENV, "PI_TMUX_SUBAGENTS_JOB_ID", WORKTREE_GUIDANCE_ENV];
  const previous = keys.map((key) => [key, process.env[key]] as const);
  const note = `## Hub dashboard
The user supervises this session from the pi-hub dashboard and usually does not read this transcript. They see the session title, ticket subtitle, workflow position, and your explicit requests.

- Need a decision: use ask_user_question if available. Make it self-contained: the decision, the context needed to choose, 2-4 concrete options with trade-offs, and your recommended option first. Do not assume the user read earlier chat.
- Lead with the question in one sentence; put the context needed to choose in option descriptions or previews.
- Work ready or blocked: use hand_off if available, with the outcome or blocker, the recommended next action, and an evidence path.
- Do not ask only in plain chat text; it is easy to miss. Do not use these tools for routine progress.
- A dashboard reply approves only what it says. Follow existing tool and workflow rules.`;
  const guidance = "## worktree context\nUse /hub/worktree, not /repo/source.";
  const maximumGuidance = "x".repeat(WORKTREE_GUIDANCE_MAX_LENGTH);
  const handlers = new Map<string, (event: { systemPrompt?: string }, ctx: unknown) => unknown>();
  const pi = {
    on(name: string, handler: (event: { systemPrompt?: string }, ctx: unknown) => unknown) { handlers.set(name, handler); },
    registerTool() {},
  };

  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);
    const cases = [
      { name: "unmanaged without guidance", env: {}, additions: [] },
      { name: "unmanaged guidance only", env: { [WORKTREE_GUIDANCE_ENV]: `  ${guidance}\n ` }, additions: [guidance] },
      { name: "unmanaged blank guidance", env: { [WORKTREE_GUIDANCE_ENV]: "   " }, additions: [] },
      { name: "unmanaged oversized guidance", env: { [WORKTREE_GUIDANCE_ENV]: `${maximumGuidance}x` }, additions: [] },
      { name: "managed without guidance", env: { [SESSION_ID_ENV]: "parent" }, additions: [note] },
      { name: "managed note then trimmed guidance", env: { [SESSION_ID_ENV]: "parent", [WORKTREE_GUIDANCE_ENV]: `  ${guidance}\n ` }, additions: [note, guidance] },
      { name: "managed maximum guidance", env: { [SESSION_ID_ENV]: "parent", [WORKTREE_GUIDANCE_ENV]: maximumGuidance }, additions: [note, maximumGuidance] },
      { name: "managed blank guidance", env: { [SESSION_ID_ENV]: "parent", [WORKTREE_GUIDANCE_ENV]: "   " }, additions: [note] },
      { name: "managed oversized guidance", env: { [SESSION_ID_ENV]: "parent", [WORKTREE_GUIDANCE_ENV]: `${maximumGuidance}x` }, additions: [note] },
      { name: "tmux subagent", env: { [SESSION_ID_ENV]: "parent", PI_TMUX_SUBAGENTS_JOB_ID: "child", [WORKTREE_GUIDANCE_ENV]: guidance }, additions: [] },
      { name: "kind subagent", env: { [SESSION_ID_ENV]: "child", [KIND_ENV]: "subagent", [WORKTREE_GUIDANCE_ENV]: guidance }, additions: [] },
    ];
    for (const scenario of cases) {
      for (const key of keys) delete process.env[key];
      Object.assign(process.env, scenario.env);
      const expected = scenario.additions.length ? { systemPrompt: ["base prompt", ...scenario.additions].join("\n\n") } : undefined;
      // Pi supplies the base prompt again each turn; additions must not accumulate.
      for (let turn = 0; turn < 2; turn += 1) {
        assert.deepEqual(await handlers.get("before_agent_start")?.({ systemPrompt: "base prompt" }, {}), expected, scenario.name);
      }
    }
  } finally {
    delete process.env[SESSION_ID_ENV];
    await handlers.get("session_shutdown")?.({}, { cwd: "/repo", hasUI: false });
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  }
});

for (const tools of [["read", "set_session_name"], ["read"]]) test(`an edited fork is asked to name itself on its first turn ${tools.length > 1 ? "only" : "only with a naming tool"}`, async () => {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-fork-name-"));
  const token = "7d6f2f0e-6a51-4c4b-9d1f-0a7a3f5b9c21";
  const branch: unknown[] = [];
  const restore = overrideEnv({ [SESSION_ID_ENV]: "fork-name", [STATE_ENV]: root, [KIND_ENV]: undefined, PI_TMUX_SUBAGENTS_JOB_ID: undefined, [FORK_DELIVERY_ENV]: `${token}:${forkBoundary([])}` });
  const handlers = new Map<string, ((event: unknown, ctx: unknown) => unknown)[]>();
  const sent: unknown[] = [];
  let adapter!: InteractionAdapter;
  const ctx = { cwd: root, hasUI: false, isIdle: () => true, hasPendingMessages: () => false, ui: { getEditorText: () => "", setEditorText() {} },
    sessionManager: { getSessionId: () => "fork", getBranch: () => branch } };
  // As Pi does: every handler in order, each prompt built on the one before.
  const emit = async (name: string, event: Record<string, unknown> = {}) => {
    for (const handler of handlers.get(name) ?? []) event = { ...event, ...(await handler(event, ctx) as object | undefined) };
    return event;
  };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers.set(name, [...handlers.get(name) ?? [], handler]); }, registerTool() {}, events: { on: () => () => {}, emit() {} },
    getCommands: () => [], getActiveTools: () => tools, sendUserMessage(text: string) { sent.push(text); void emit("input", { source: "extension", text }); } };
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (value) => { adapter = value; return { target: { managedId: "fork-name", piSessionId: "fork", instanceId: "i" }, lifecycleChanged() {}, branchChanged() {}, close: async () => {} }; } });
    await emit("session_start", { reason: "startup" });
    const result = adapter.deliverFork!(token, "Use DuckDB");
    const turn = { messageType: "user", prompt: "Use DuckDB", systemPrompt: "base" };
    const first = await emit("before_agent_start", turn);
    assert.equal(first.systemPrompt, ["base", DASHBOARD_NOTE].join("\n\n"));
    // Right after the edit: in the system prompt of a long conversation it goes unread.
    assert.deepEqual(first.message, tools.length > 1 ? { customType: "pi-agent-hub-fork-name", content: FORK_NAME_NOTE, display: true } : undefined);
    branch.push({ type: "message", id: "edit", message: { role: "user", content: [{ type: "text", text: "Use DuckDB" }] } });
    assert.equal(await result, "accepted");
    assert.deepEqual(sent, ["Use DuckDB"]);
    assert.equal((await emit("before_agent_start", turn)).message, undefined, "a later turn");
  } finally {
    await emit("session_shutdown");
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  }
});

test("piAgentHubExtension applies themes in tmux subagents but leaves prompt and heartbeat ownership to child bootstrap", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("subagent-1", "pi-agent-hub-extension-", {
    env: { PI_TMUX_SUBAGENTS_JOB_ID: "subagent-1", [WORKTREE_GUIDANCE_ENV]: "worktree guidance already present in the child prompt" },
  });
  const file = heartbeatPath("subagent-1", { PI_AGENT_HUB_DIR: root });
  const childHeartbeat = `${JSON.stringify({ owner: "child-bootstrap" })}\n`;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, childHeartbeat, "utf8");
  await publishThemeCommand("light", "light", { PI_AGENT_HUB_DIR: root }, { now: Date.now() + 1_000, revision: "subagent-command" });

  try {
    load();
    assert.equal(await handlers.get("before_agent_start")?.({ systemPrompt: "child prompt" }, {}), undefined);
    const applied: unknown[] = [];
    const childCtx = {
      cwd: root,
      hasUI: true,
      ui: {
        getTheme(name: string) { return { name }; },
        setTheme(theme: unknown) { applied.push(theme); },
      },
    };
    await handlers.get("session_start")?.({}, childCtx);
    await handlers.get("ui_prompt_start")?.({ method: "custom" }, childCtx);
    await handlers.get("ui_prompt_end")?.({ method: "custom" }, childCtx);

    assert.deepEqual(applied, [{ name: "light" }], "subagents apply a confirmed theme once");
    assert.equal(await readFile(file, "utf8"), childHeartbeat);
  } finally {
    await shutdown({ cwd: root, hasUI: false });
    close();
  }
});

test("piAgentHubExtension refreshes active theme shortly after session start", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("session-startup-theme", "pi-agent-hub-extension-");
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: {
        name: "startup-theme",
        getFgAnsi() { return "\u001b[38;2;1;1;1m"; },
      },
    },
  };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    ctx.ui.theme.name = "solarized-dark";
    ctx.ui.theme.getFgAnsi = () => "\u001b[38;2;2;3;4m";

    const heartbeat = await waitForHeartbeat(root, "session-startup-theme", (item) => item.activeTheme?.name === "solarized-dark");

    assert.equal(heartbeat.activeTheme?.tokens?.accent, "#020304");
  } finally {
    await shutdown({ cwd: root });
    close();
  }
});

test("piAgentHubExtension does not apply theme commands in unmanaged Pi processes", async () => {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-theme-command-"));
  const restore = overrideEnv({ [SESSION_ID_ENV]: undefined, [STATE_ENV]: root });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = {
    on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); },
    registerTool() {},
  };
  const applied: string[] = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: { name: "dark" },
      getTheme: () => ({ name: "light" }),
      setTheme: (theme: { name: string }) => { applied.push(theme.name); },
    },
  };

  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);
    await publishThemeCommand("light", "light", { PI_AGENT_HUB_DIR: root }, { now: Date.now() + 10, revision: "unmanaged-command" });
    await handlers.get("session_start")?.({}, ctx);
    assert.deepEqual(applied, []);
  } finally {
    await handlers.get("session_shutdown")?.({}, ctx);
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  }
});

test("piAgentHubExtension applies one theme command created before session_start and refreshes heartbeat", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("session-theme-command", "pi-agent-hub-extension-theme-command-");
  const dark = { name: "dark", getFgAnsi: () => "\u001b[38;2;1;1;1m" };
  const light = { name: "light", getFgAnsi: () => "\u001b[38;2;2;2;2m" };
  const applied: string[] = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: dark,
      getTheme(name: string) { return name === "light" ? light : undefined; },
      setTheme(theme: typeof light) { this.theme = theme; applied.push(theme.name); },
    },
  };

  try {
    load();
    await publishThemeCommand("light/dark", "light", { PI_AGENT_HUB_DIR: root }, { now: Date.now() + 10, revision: "new-command" });
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("agent_start")?.({}, ctx);
    await publishThemeCommand("missing", "missing", { PI_AGENT_HUB_DIR: root }, { now: Date.now() + 20, revision: "missing-command" });
    await handlers.get("agent_end")?.({}, ctx);

    assert.deepEqual(applied, ["light"]);
    const heartbeat = await readHeartbeat();
    assert.equal(heartbeat.activeTheme?.name, "light");
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("piAgentHubExtension polls a new theme command while the session is idle", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("session-idle-theme-command", "pi-agent-hub-extension-theme-command-");
  const applied: string[] = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: { name: "dark" },
      getTheme: (name: string) => ({ name }),
      setTheme(theme: { name: string }) { this.theme = theme; applied.push(theme.name); },
    },
  };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    await publishThemeCommand("light", "light", { PI_AGENT_HUB_DIR: root }, { now: Date.now() + 10, revision: "idle-command" });
    const heartbeat = await waitForHeartbeat(root, "session-idle-theme-command", (item) => item.activeTheme?.name === "light");
    assert.deepEqual(applied, ["light"]);
    assert.equal(heartbeat.activeTheme?.name, "light");
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("piAgentHubExtension ignores a theme command created exactly at process start", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("session-equal-theme-command", "pi-agent-hub-extension-theme-command-");
  const applied: string[] = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: { name: "dark" },
      getTheme: () => ({ name: "light" }),
      setTheme: (theme: { name: string }) => { applied.push(theme.name); },
    },
  };

  try {
    const originalNow = Date.now;
    Date.now = () => 1_000;
    try {
      load();
    } finally {
      Date.now = originalNow;
    }
    await publishThemeCommand("light", "light", { PI_AGENT_HUB_DIR: root }, { now: 1_000, revision: "equal-command" });
    await handlers.get("session_start")?.({}, ctx);
    assert.deepEqual(applied, []);
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("piAgentHubExtension ignores theme commands older than the extension process", async () => {
  const { root, handlers, load, shutdown, close } = await extensionHarness("session-old-theme-command", "pi-agent-hub-extension-theme-command-");
  await publishThemeCommand("light", "light", { PI_AGENT_HUB_DIR: root }, { now: 1, revision: "old-command" });
  const applied: string[] = [];
  const ctx = {
    cwd: root,
    hasUI: true,
    ui: {
      theme: { name: "dark" },
      getTheme: () => ({ name: "light" }),
      setTheme: (theme: { name: string }) => { applied.push(theme.name); },
    },
  };

  try {
    load();
    await handlers.get("session_start")?.({}, ctx);
    assert.deepEqual(applied, []);
  } finally {
    await shutdown(ctx);
    close();
  }
});

test("piAgentHubExtension records the active Pi theme in heartbeat", async () => {
  const { root, handlers, load, readHeartbeat, shutdown, close } = await extensionHarness("session-1", "pi-agent-hub-extension-");

  try {
    load();
    await handlers.get("session_start")?.({}, {
      cwd: root,
      hasUI: true,
      ui: {
        theme: {
          name: "active-theme",
          sourcePath: "/themes/active-theme.json",
          getFgAnsi(token: string) {
            if (token === "accent") return "\u001b[38;2;1;2;3m";
            if (token === "muted") return "\u001b[38;5;244m";
            if (token === "text") return "\u001b[39m";
            return "\u001b[38;2;4;5;6m";
          },
        },
      },
    });

    const heartbeat = await readHeartbeat();

    assert.deepEqual(heartbeat.activeTheme, {
      name: "active-theme",
      sourcePath: "/themes/active-theme.json",
      tokens: {
        accent: "#010203",
        border: "#040506",
        dim: "#040506",
        error: "#040506",
        muted: 244,
        success: "#040506",
        text: "",
        warning: "#040506",
      },
    });
    await shutdown({ cwd: root });
  } finally {
    close();
  }
});

const WORKFLOW_STEPS = [
  { id: "plan-md", short: "PL", label: "Plan" },
  { id: "execute", short: "EX", label: "Execute" },
  { id: "review", short: "RV", label: "Review" },
  { id: "reflect", short: "RF", label: "Reflect" },
  { id: "commit", short: "CM", label: "Commit" },
];

const FOCUS_MODE = {
  id: "focus",
  short: "FOC",
  label: "Focus",
  detail: "turn 4",
};

const WORKFLOW_ENTRY = {
  type: "custom",
  customType: "workflow-runtime",
  data: {
    activeStep: "execute",
    ticketId: "workflow-board-001",
    updatedAt: 1_784_772_000_000,
    steps: WORKFLOW_STEPS,
  },
};

test("piAgentHubExtension bridges the producer-owned workflow definition into heartbeat", async () => {
  const heartbeat = await heartbeatWithSessionManager({
    getBranch: () => [
      { ...WORKFLOW_ENTRY, data: { ...WORKFLOW_ENTRY.data, activeStep: "review", updatedAt: 1_784_771_000_000 } },
      { type: "message" },
      WORKFLOW_ENTRY,
    ],
  });

  assert.deepEqual(heartbeat.workflow, {
    steps: WORKFLOW_STEPS,
    activeIndex: 1,
    ticketId: "workflow-board-001",
    updatedAt: 1_784_772_000_000,
  });
});

test("piAgentHubExtension transports optional current-position completion without interpreting the producer", async () => {
  for (const [currentStepComplete, expected] of [[undefined, undefined], [false, false], [true, true], ["true", undefined], [1, undefined]] as const) {
    const heartbeat = await heartbeatWithSessionManager({
      getBranch: () => [{ ...WORKFLOW_ENTRY, data: { ...WORKFLOW_ENTRY.data, currentStepComplete } }],
    });
    assert.equal(heartbeat.workflow?.currentStepComplete, expected);
    assert.equal(heartbeat.workflow?.steps[heartbeat.workflow.activeIndex]?.id, "execute");
  }
});

test("piAgentHubExtension bridges native name, generic context, activity, and plan", async () => {
  const heartbeat = await heartbeatWithSessionManager({
    getBranch: () => [
      { type: "custom", customType: "pi-agent-hub-context", data: { version: 1, updatedAt: 4, ticket: { id: "metadata-redesign-001", subtitle: "Simplify session context", description: "Use one generic contract." }, attention: { requestId: "review-4", kind: "ready", text: "Review the result" } } },
      { ...WORKFLOW_ENTRY, data: { ...WORKFLOW_ENTRY.data, activity: { id: "critic", label: "Reviewing implementation", pass: 2 }, plan: { phase: { title: "Hub bridge", index: 2, count: 4 }, tasks: { completed: 8, total: 11 }, phases: [{ completed: 3, total: 3 }, { completed: 5, total: 8 }], nextStep: "Wire settled heartbeat" }, lens: { doing: "Fixing findings", stages: [{ label: "review", state: "done" }, { label: "fix", state: "active", progress: { completed: 1, total: 3 } }, { label: "accept", state: "pending", progress: { completed: 5, total: 5 }, gate: true }], pass: 2 } } },
    ],
  });
  assert.equal(heartbeat.piSessionName, "Canonical Name");
  assert.deepEqual(heartbeat.context?.ticket, { id: "metadata-redesign-001", subtitle: "Simplify session context", description: "Use one generic contract." });
  assert.deepEqual(heartbeat.context?.attention, { requestId: "review-4", kind: "ready", text: "Review the result" });
  assert.deepEqual(heartbeat.workflow?.activity, { id: "critic", label: "Reviewing implementation", pass: 2 });
  assert.equal("plan" in (heartbeat.workflow ?? {}), false);
  assert.deepEqual(heartbeat.workflow?.lens, { doing: "Fixing findings", stages: [{ label: "review", state: "done" }, { label: "fix", state: "active", progress: { completed: 1, total: 3 } }, { label: "accept", state: "pending", progress: { completed: 5, total: 5 }, gate: true }], pass: 2 });
});

test("piAgentHubExtension bridges optional producer mode display into heartbeat", async () => {
  const heartbeat = await heartbeatWithSessionManager({
    getBranch: () => [{
      ...WORKFLOW_ENTRY,
      data: { ...WORKFLOW_ENTRY.data, activeMode: { ...FOCUS_MODE, ignored: "producer-private" } },
    }],
  });

  assert.deepEqual(heartbeat.workflow, {
    steps: WORKFLOW_STEPS,
    activeIndex: 1,
    activeMode: FOCUS_MODE,
    ticketId: "workflow-board-001",
    updatedAt: 1_784_772_000_000,
  });
});

test("piAgentHubExtension drops malformed optional mode without dropping workflow", async () => {
  const invalidModes = [
    {},
    { id: "", short: "FOC" },
    { id: "focus", short: "" },
    { id: "focus", short: "FOC", label: "" },
    { id: "focus", short: "FOC", detail: "" },
  ];

  for (const [index, activeMode] of invalidModes.entries()) {
    const heartbeat = await heartbeatWithSessionManager({
      getBranch: () => [{ ...WORKFLOW_ENTRY, data: { ...WORKFLOW_ENTRY.data, activeMode } }],
    });
    assert.deepEqual(heartbeat.workflow, {
      steps: WORKFLOW_STEPS,
      activeIndex: 1,
      ticketId: "workflow-board-001",
      updatedAt: 1_784_772_000_000,
    }, `invalid mode ${index}`);
  }
});

test("piAgentHubExtension omits malformed optional activity and plan for alternate producer steps", async () => {
  const base = {
    activeStep: "ship",
    ticketId: "alternate-001",
    updatedAt: 1_784_772_000_000,
    steps: [{ id: "discover", short: "DS", label: "Discover" }, { id: "ship", short: "SH", label: "Ship" }],
  };
  const invalidActivities = [
    {}, { id: "", label: "Working" }, { id: "work", label: "" },
    { id: "work", label: "Working", pass: 0 }, { id: "work", label: "Working", pass: 1.5 },
  ];
  for (const activity of invalidActivities) {
    const heartbeat = await heartbeatWithSessionManager({ getBranch: () => [{ type: "custom", customType: "workflow-runtime", data: { ...base, activity } }] });
    assert.equal(heartbeat.workflow?.steps[heartbeat.workflow.activeIndex]?.id, "ship");
    assert.equal(heartbeat.workflow?.activity, undefined);
  }

  // The producer's own `plan` is not part of the contract: Hub reads position from the lens.
  const partial = await heartbeatWithSessionManager({ getBranch: () => [{
    type: "custom", customType: "workflow-runtime",
    data: { ...base, activity: { id: "", label: "bad" }, plan: { tasks: { completed: 2, total: 5 }, nextStep: "Publish result" } },
  }] });
  assert.equal("plan" in (partial.workflow ?? {}), false);
  assert.equal(partial.workflow?.activity, undefined);
});

test("piAgentHubExtension rejects invalid producer workflow definitions", async () => {
  const invalidData: Record<string, unknown>[] = [
    {},
    { activeStep: "execute", updatedAt: WORKFLOW_ENTRY.data.updatedAt },
    { activeStep: "execute", updatedAt: Number.NaN, steps: WORKFLOW_STEPS },
    { activeStep: "unknown", updatedAt: WORKFLOW_ENTRY.data.updatedAt, steps: WORKFLOW_STEPS },
    { activeStep: "execute", updatedAt: WORKFLOW_ENTRY.data.updatedAt, steps: [] },
    { activeStep: "execute", updatedAt: WORKFLOW_ENTRY.data.updatedAt, steps: [{ id: "execute", short: "" }] },
    { activeStep: "execute", updatedAt: WORKFLOW_ENTRY.data.updatedAt, steps: [{ id: "execute", short: "EX" }, { id: "execute", short: "E2" }] },
    { activeStep: "execute", updatedAt: WORKFLOW_ENTRY.data.updatedAt, steps: [{ id: "execute", short: "EX", label: "" }] },
  ];

  for (const [index, data] of invalidData.entries()) {
    const heartbeat = await heartbeatWithSessionManager({
      getBranch: () => [{ type: "custom", customType: "workflow-runtime", data }],
    });
    assert.equal(heartbeat.workflow, undefined, `invalid definition ${index}`);
  }

  const cleared = await heartbeatWithSessionManager({ getBranch: () => [WORKFLOW_ENTRY, { type: "custom", customType: "workflow-runtime", data: {} }] });
  assert.equal(cleared.workflow, undefined);
});

test("piAgentHubExtension agent_settled projects request-backed question context appended after agent_end", async () => {
  const branch: unknown[] = [];
  const requestId = "a".repeat(64);
  const heartbeat = await heartbeatWithSessionManager({ getBranch: () => branch }, async (handlers, ctx) => {
    await handlers.get("agent_end")?.({}, ctx);
    branch.push({ type: "custom", customType: "pi-agent-hub-context", data: {
      version: 1, updatedAt: 9, attention: { requestId, kind: "question", text: "Choose the release target" },
    } });
    await handlers.get("agent_settled")?.({}, ctx);
  });
  assert.equal(heartbeat.state, "waiting");
  assert.deepEqual(heartbeat.context?.attention, { requestId, kind: "question", text: "Choose the release target" });
});

test("piAgentHubExtension follows agent_settled for detached context publication", async () => {
  const branch: unknown[] = [];
  const heartbeat = await heartbeatWithSessionManager({ getBranch: () => branch }, async (handlers, ctx) => {
    await handlers.get("agent_settled")?.({}, ctx);
    await new Promise((resolve) => setTimeout(resolve, 300));
    branch.push({ type: "custom", customType: "pi-agent-hub-context", data: {
      version: 1, updatedAt: 10, attention: { kind: "ready", text: "Review the completed change" },
    } });
    await new Promise((resolve) => setTimeout(resolve, 850));
  });
  assert.equal(heartbeat.state, "waiting");
  assert.deepEqual(heartbeat.context?.attention, { kind: "ready", text: "Review the completed change" });
});

test("piAgentHubExtension omits workflow when getBranch is unavailable or throws", async () => {
  assert.equal((await heartbeatWithSessionManager({})).workflow, undefined);
  assert.equal((await heartbeatWithSessionManager({ getBranch: () => { throw new Error("boom"); } })).workflow, undefined);
});

async function heartbeatWithSessionManager(
  sessionManager: Record<string, unknown>,
  afterStart?: (handlers: Map<string, (event: unknown, ctx: unknown) => Promise<void>>, ctx: Record<string, unknown>) => Promise<void>,
): Promise<Heartbeat> {
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-"));
  const restore = overrideEnv({ [SESSION_ID_ENV]: "session-wf", [STATE_ENV]: root });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = {
    on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) {
      handlers.set(name, handler);
    },
    registerTool() {},
    getSessionName() { return "Canonical Name"; },
  };

  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0]);
    const ctx = { cwd: root, hasUI: false, sessionManager };
    await handlers.get("session_start")?.({}, ctx);
    if (afterStart) await afterStart(handlers, ctx);
    else await handlers.get("session_info_changed")?.({}, ctx);
    return JSON.parse(await readFile(heartbeatPath("session-wf", { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat;
  } finally {
    await handlers.get("session_shutdown")?.({}, { cwd: root, sessionManager });
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  }
}

async function waitForHeartbeat(root: string, sessionId: string, predicate: (heartbeat: Heartbeat) => boolean): Promise<Heartbeat> {
  const started = Date.now();
  let last: Heartbeat | undefined;
  while (Date.now() - started < 1_500) {
    try {
      last = JSON.parse(await readFile(heartbeatPath(sessionId, { PI_AGENT_HUB_DIR: root }), "utf8")) as Heartbeat;
      if (predicate(last)) return last;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.fail(`Timed out waiting for heartbeat; last=${JSON.stringify(last)}`);
}

test("tool details drop a leading cd and stay one bounded line; conversation tools are not work", async () => {
  const { actionDetail } = await import("../src/core/tool-action.js");
  assert.equal(actionDetail("bash", { command: "cd /repo/x && npm test -- --watch\necho done" }, "/repo"), "npm test -- --watch");
  assert.equal(actionDetail("bash", { command: "cd \"/a b\"; git status" }, "/repo"), "git status");
  assert.equal(actionDetail("bash", { command: "ls -la" }, "/repo"), "ls -la");
  assert.equal(actionDetail("read", { path: "/repo/src/a.ts" }, "/repo"), "src/a.ts");
  const { actionTool } = await import("../src/core/tool-action.js");
  const named = (tool: string, args: unknown) => [actionTool(tool, args), actionDetail(tool, args, "/repo")];
  assert.deepEqual(named("read", { path: "/home/me/.agents/skills/commit/SKILL.md", offset: 5 }), ["skill", "commit"]);
  assert.deepEqual(named("read", { file_path: "/repo/.pi/skills/plan-md/SKILL.md" }), ["skill", "plan-md"]);
  assert.deepEqual(named("read", { path: "/repo/skills/MY-SKILL.md" }), ["read", "skills/MY-SKILL.md"]);
  assert.deepEqual(named("edit", { path: "/repo/skills/commit/SKILL.md" }), ["edit", "skills/commit/SKILL.md"]);
  assert.equal([...actionDetail("bash", { command: "x".repeat(300) }, "/repo")!].length, 100);
});

test("piAgentHubExtension bridges a lens-only orchestration entry without a workflow position", async () => {
  for (const data of [ORCHESTRATION_EPIC_ENTRY, ORCHESTRATION_TICKET_ENTRY, ORCHESTRATION_RUN_ENTRY]) {
    const heartbeat = await heartbeatWithSessionManager({ getBranch: () => [WORKFLOW_ENTRY, { type: "custom", customType: "workflow-runtime", data }] });
    assert.equal(heartbeat.workflow, undefined);
    assert.equal(heartbeat.lens?.doing, data.lens.doing);
    assert.equal(heartbeat.lens?.summary, data.lens.summary);
    // The run keeps the producer's step order from the entry's steps.
    assert.deepEqual(heartbeat.lens?.run, "run" in data.lens ? { ...data.lens.run, stepOrder: data.steps.map((step) => step.short) } : undefined);
    assert.deepEqual(heartbeat.orchestration?.ticketIds, data.orchestration.tickets.map(ticket => ticket.id));
  }
  // The parent's own step can run while the run stays published.
  const planning = await heartbeatWithSessionManager({ getBranch: () => [{ type: "custom", customType: "workflow-runtime", data: ORCHESTRATION_PLANNING_ENTRY }] });
  assert.equal(planning.workflow?.steps[planning.workflow.activeIndex]?.id, "plan-md");
  assert.deepEqual(planning.orchestration, { ticketIds: ["web-002"] });
  const plain = await heartbeatWithSessionManager({ getBranch: () => [WORKFLOW_ENTRY] });
  assert.equal(plain.orchestration, undefined);
});

test("a mirrored subagent starts a bridge that knows it is one, survives a failing socket, and writes no heartbeat; a parent is unchanged", async () => {
  const keys = [SESSION_ID_ENV, STATE_ENV, KIND_ENV, "PI_TMUX_SUBAGENTS_JOB_ID"] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-child-"));
  const run = async (env: Record<string, string | undefined>, startInteraction: (adapter: { subagent?: boolean }) => Promise<unknown>) => {
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    for (const key of keys) { if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; }
    const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
    const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [] };
    const ctx = { cwd: root, hasUI: false, isIdle: () => true, hasPendingMessages: () => false, ui: { getEditorText: () => "" }, sessionManager: { getSessionId: () => "pi-child", getBranch: () => [] } };
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { startInteraction: startInteraction as never, registerMcp: async () => async () => {} });
    await handlers.get("session_start")?.({}, ctx);
    await handlers.get("session_shutdown")?.({}, ctx);
  };
  const started: (boolean | undefined)[] = [];
  const record = async (adapter: { subagent?: boolean }) => { started.push(adapter.subagent); return { target: { managedId: "x", piSessionId: "pi-child", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, close: async () => {} }; };
  try {
    const mirrored = { [SESSION_ID_ENV]: "child-1", [STATE_ENV]: root, [KIND_ENV]: "subagent", PI_TMUX_SUBAGENTS_JOB_ID: "child-1" };
    await run(mirrored, record);
    assert.deepEqual(started, [true], "a mirrored child gets a bridge that knows it");
    await assert.rejects(readFile(heartbeatPath("child-1", { PI_AGENT_HUB_DIR: root }), "utf8"), /ENOENT/, "the producer owns the child's heartbeat");
    // A failing socket start never blocks the producer's startup.
    await run(mirrored, async () => { throw new Error("Interaction endpoint occupied"); });
    // A child the producer does not mirror into Hub gets no bridge.
    await run({ [SESSION_ID_ENV]: "child-2", PI_TMUX_SUBAGENTS_JOB_ID: "child-2" }, record);
    assert.deepEqual(started, [true]);
    // A parent is unchanged.
    await run({ [SESSION_ID_ENV]: "parent-1", [STATE_ENV]: root }, record);
    assert.deepEqual(started, [true, false]);
  } finally {
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

test("the bridge gets how long each tool call ran, also for calls that ran together", async () => {
  const keys = [SESSION_ID_ENV, STATE_ENV, KIND_ENV, "PI_TMUX_SUBAGENTS_JOB_ID"] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-times-"));
  const now = Date.now;
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, { [SESSION_ID_ENV]: "timed", [STATE_ENV]: root });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [] };
  const ctx = { cwd: root, hasUI: false, isIdle: () => true, hasPendingMessages: () => false, ui: { getEditorText: () => "" }, sessionManager: { getSessionId: () => "pi-timed", getBranch: () => [] } };
  let toolMs: ((id: string) => number | undefined) | undefined;
  let toolSoFar: InteractionAdapter["toolSoFar"];
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: (async (adapter: { toolMs?: typeof toolMs; toolSoFar?: typeof toolSoFar }) => { ({ toolMs, toolSoFar } = adapter); return { target: {}, branchChanged() {}, lifecycleChanged() {}, close: async () => {} }; }) as never });
    await handlers.get("session_start")!({}, ctx);
    let clock = now();
    Date.now = () => clock;
    const tool = (state: "start" | "end", toolCallId: string) => handlers.get(`tool_execution_${state}`)!({ toolCallId, toolName: "bash", args: { command: "x" } }, ctx);
    const began = clock;
    await tool("start", "quick"); clock += 5; await tool("start", "slow"); clock -= 5;
    const starts = () => ["quick", "slow", "other"].map((id) => toolSoFar!(id));
    assert.deepEqual(starts(), [{ at: began }, { at: began + 5 }, undefined]);
    clock += 40; await tool("end", "quick");
    assert.deepEqual(starts(), [{ ms: 40 }, { at: began + 5 }, undefined], "its result waits for the slow one: it keeps its time");
    clock += 9_000; await tool("end", "slow");
    assert.deepEqual(["quick", "slow", "other"].map((id) => toolMs!(id)), [40, 9_035, undefined]);
    await handlers.get("turn_end")!({ outcome: "ok", toolResults: [] }, ctx);
    assert.deepEqual(starts(), [undefined, undefined, undefined], "a later step can use an id again");
  } finally {
    Date.now = now;
    await handlers.get("session_shutdown")?.({}, ctx);
    for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

async function faultHarness(t: { mock: { timers: { enable(options: { apis: ("setInterval" | "setTimeout")[] }): void } } }, root: string, id: string, dependencies: Parameters<typeof piAgentHubExtension>[1] = {}) {
  const keys = [SESSION_ID_ENV, STATE_ENV, KIND_ENV, FORK_COMPACT_ENV, "PI_TMUX_SUBAGENTS_JOB_ID"] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  for (const key of keys) delete process.env[key];
  process.env[SESSION_ID_ENV] = id;
  process.env[STATE_ENV] = root;
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const rejections: unknown[] = [];
  const probe = (reason: unknown) => { rejections.push(reason); };
  process.on("unhandledRejection", probe);
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  const notices: string[] = [];
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [] };
  const ctx = {
    cwd: root, hasUI: false, isIdle: () => true, hasPendingMessages: () => false,
    ui: { getEditorText: () => "", notify: (message: string) => { notices.push(message); } },
    sessionManager: { getSessionId: () => "conversation", getBranch: () => [] },
  };
  piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {}, ...dependencies });
  const file = heartbeatPath(id, { PI_AGENT_HUB_DIR: root });
  const settle = async () => { for (let i = 0; i < 50; i += 1) await new Promise<void>((resolve) => setImmediate(resolve)); };
  return {
    handlers, ctx, notices, rejections, file, settle,
    emit: (event: string) => handlers.get(event)!({}, ctx),
    async exists() { try { await readFile(file, "utf8"); return true; } catch { return false; } },
    async close() {
      await handlers.get("session_shutdown")?.({}, ctx).catch(() => undefined);
      await settle();
      process.off("unhandledRejection", probe);
      for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; }
      delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    },
  };
}

test("a failing heartbeat write never becomes an unhandled rejection, and writes resume once the directory is writable", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-fault-"));
  const h = await faultHarness(t, root, "fault-tick");
  const dir = dirname(h.file);
  try {
    await h.emit("session_start");
    assert.equal(await h.exists(), true);
    await rm(h.file);
    await chmod(dir, 0o500);
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS);
    await h.emit("agent_settled").catch(() => undefined);
    t.mock.timers.tick(6_000);
    await h.settle();
    assert.equal(await h.exists(), false);
    assert.deepEqual(h.rejections, []);
    assert.equal(h.notices.filter((notice) => /heartbeat writes are failing/.test(notice)).length, 1, "one notice per outage, not per tick");
    await chmod(dir, 0o700);
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS);
    // The write is real file I/O; under a loaded suite it can outlast a fixed number of event-loop turns.
    for (let i = 0; i < 100 && !(await h.exists()); i += 1) await h.settle();
    assert.equal(await h.exists(), true);
    // A new outage after a recovery is reported again.
    await rm(h.file);
    await chmod(dir, 0o500);
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS);
    const failing = () => h.notices.filter((notice) => /heartbeat writes are failing/.test(notice)).length;
    for (let i = 0; i < 100 && failing() < 2; i += 1) await h.settle();
    assert.equal(failing(), 2);
  } finally {
    await chmod(dir, 0o700);
    await h.close();
    t.mock.timers.reset();
    await rm(root, { recursive: true, force: true });
  }
});

test("a failed first heartbeat write still arms the heartbeat interval", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-fault-"));
  const h = await faultHarness(t, root, "fault-first");
  const dir = dirname(h.file);
  try {
    await mkdir(dir, { recursive: true });
    await chmod(dir, 0o500);
    await assert.rejects(h.emit("session_start"));
    await chmod(dir, 0o700);
    t.mock.timers.tick(HEARTBEAT_INTERVAL_MS);
    // The write is real file I/O; under a loaded suite it can outlast a fixed number of event-loop turns.
    for (let i = 0; i < 100 && !(await h.exists()); i += 1) await h.settle();
    assert.equal(await h.exists(), true);
    assert.deepEqual(h.rejections, []);
  } finally {
    await chmod(dir, 0o700);
    await h.close();
    t.mock.timers.reset();
    await rm(root, { recursive: true, force: true });
  }
});

test("a parent whose interaction bridge cannot start still heartbeats and shows one notice", async (t) => {
  // Over the 103-byte Unix socket limit, so the real bridge refuses to start.
  const root = join(await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-fault-")), "x".repeat(100));
  await mkdir(root, { recursive: true });
  const h = await faultHarness(t, root, "fault-bridge");
  try {
    await h.emit("session_start");
    const heartbeat = JSON.parse(await readFile(h.file, "utf8")) as Heartbeat;
    assert.equal(heartbeat.state, "waiting");
    assert.equal(heartbeat.interaction, undefined);
    assert.equal(h.notices.length, 1);
    assert.match(h.notices[0]!, /card answers and replies are unavailable: .*too long/);
  } finally {
    await h.close();
    t.mock.timers.reset();
    await rm(dirname(root), { recursive: true, force: true });
  }
});

test("MCP startup never holds up session_start, and shutdown stops servers still connecting", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-extension-mcp-"));
  let signal: AbortSignal | undefined;
  const h = await faultHarness(t, root, "mcp-hang", { registerMcp: (_pi, _cwd, options) => { signal = options?.signal; return new Promise(() => {}); } });
  try {
    await h.emit("session_start");
    assert.equal((JSON.parse(await readFile(h.file, "utf8")) as Heartbeat).state, "waiting");
    assert.equal(signal?.aborted, false);
    await h.emit("session_shutdown");
    assert.equal(signal?.aborted, true);
  } finally {
    await h.close();
    t.mock.timers.reset();
    await rm(root, { recursive: true, force: true });
  }
});

test("a heartbeat build reads the branch once", async () => {
  let reads = 0;
  let counting = false;
  const heartbeat = await heartbeatWithSessionManager({ getBranch: () => { if (counting) reads++; return [WORKFLOW_ENTRY]; } }, async (handlers, ctx) => {
    counting = true;
    await handlers.get("session_info_changed")?.({}, ctx);
    counting = false;
  });
  assert.equal(heartbeat.workflow?.ticketId, "workflow-board-001");
  assert.equal(reads, 1);
});

test("malformed context data is omitted and the heartbeat still publishes", async () => {
  const heartbeat = await heartbeatWithSessionManager({ getBranch: () => [WORKFLOW_ENTRY, {
    type: "custom", customType: "pi-agent-hub-context", data: { version: 1, updatedAt: 1, attention: { kind: { toString: null }, text: "x" } },
  }] });
  assert.equal(heartbeat.context, undefined);
  assert.equal(heartbeat.workflow?.ticketId, "workflow-board-001");
});

test("the message being written is kept only in memory, from its first piece to the end of the run", async () => {
  let adapter: InteractionAdapter | undefined;
  const { root, handlers, close } = await extensionHarness("live-text", "live-text-");
  const ctx = { cwd: root, hasUI: false, isIdle: () => false, hasPendingMessages: () => false, ui: { getEditorText: () => "" }, sessionManager: { getBranch: () => [], getSessionId: () => "pi" } };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} } };
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "live-text", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() {} }; } });
    await handlers.get("session_start")!({}, ctx);
    const send = (name: string, message: unknown = undefined) => handlers.get(name)!({ message }, ctx);
    assert.equal(adapter!.writing!(), undefined);
    const partial = { role: "assistant", content: [{ type: "text", text: "UNSAVED words" }] };
    await send("message_start", { role: "user", content: "hi" });
    assert.equal(adapter!.writing!(), undefined);
    await send("message_update", partial);
    assert.equal(adapter!.writing!(), partial, "a reference, never a copy");
    const final = { ...partial };
    await send("message_end", final);
    assert.equal(adapter!.writing!(), final, "it stays until the branch holds it");
    await send("message_start", { role: "toolResult", content: [] });
    assert.equal(adapter!.writing!(), final);
    await handlers.get("session_info_changed")!({}, ctx);
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) if (file.isFile()) assert.equal((await readFile(join(file.parentPath, file.name), "utf8")).includes("UNSAVED"), false, file.name);
    for (const end of ["agent_end", "session_tree", "session_shutdown"]) {
      await send("message_update", partial);
      await send(end);
      assert.equal(adapter!.writing!(), undefined, end);
    }
  } finally { await handlers.get("session_shutdown")?.({}, ctx); close(); }
});

test("the bridge knows that the model is thinking only while a thinking block is open, and never the thought", async () => {
  let adapter: InteractionAdapter | undefined;
  const { root, handlers, close } = await extensionHarness("thinking", "thinking-");
  const ctx = { cwd: root, hasUI: false, isIdle: () => false, hasPendingMessages: () => false, ui: { getEditorText: () => "" }, sessionManager: { getBranch: () => [], getSessionId: () => "pi" } };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} } };
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "thinking", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() {} }; } });
    await handlers.get("session_start")!({}, ctx);
    const message = { role: "assistant", content: [{ type: "thinking", thinking: "SECRET thought" }] };
    const update = (type: string) => handlers.get("message_update")!({ message, assistantMessageEvent: { type } }, ctx);
    const thinks = () => adapter!.thinking!();
    await handlers.get("message_start")!({ message }, ctx);
    assert.equal(thinks(), false, "a message that only began has no thinking yet");
    for (const end of ["thinking_end", "text_start", "text_delta", "toolcall_start"]) {
      await update("thinking_start");
      assert.equal(thinks(), true);
      await update("thinking_delta");
      assert.equal(thinks(), true);
      await update(end);
      assert.equal(thinks(), false, end);
    }
    await update("thinking_start");
    await handlers.get("message_start")!({ message: { role: "custom", content: "" } }, ctx);
    assert.equal(thinks(), true, "another message does not end it");
    // An abort and an error end the message as `message_end`.
    for (const [name, event] of [["message_end", { message: { ...message, stopReason: "aborted" } }], ["message_start", { message }], ["agent_end", {}], ["session_tree", {}], ["session_shutdown", {}]] as const) {
      await update("thinking_delta");
      assert.equal(thinks(), true);
      await handlers.get(name)!(event, ctx);
      assert.equal(thinks(), false, name);
    }
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) if (file.isFile()) assert.doesNotMatch(await readFile(join(file.parentPath, file.name), "utf8"), /SECRET/u, file.name);
  } finally { await handlers.get("session_shutdown")?.({}, ctx); close(); }
});

test("last activity moves with calls, recorded messages and written text, never with thinking or a heartbeat; a call's whole text stays in memory", async (t) => {
  let adapter: InteractionAdapter | undefined;
  const { root, handlers, readHeartbeat, close } = await extensionHarness("events", "events-");
  const ctx = { cwd: root, hasUI: false, isIdle: () => false, hasPendingMessages: () => false, ui: { getEditorText: () => "" }, sessionManager: { getBranch: () => [], getSessionId: () => "pi" } };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} } };
  let now = 1_000;
  t.mock.method(Date, "now", () => now);
  const at = async (time: number, name: string, event: unknown = {}) => { now = time; await handlers.get(name)!(event, ctx); return adapter!.eventAt!(); };
  const update = (type: string) => ({ message: { role: "assistant", content: [] }, assistantMessageEvent: { type } });
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "events", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() {} }; } });
    await handlers.get("session_start")!({}, ctx);
    assert.equal(await at(2_000, "agent_start"), undefined, "a run that only began has no event yet");
    assert.equal(await at(3_000, "message_end", { message: { role: "user", content: "go" } }), 3_000);
    assert.equal(await at(4_000, "message_update", update("thinking_delta")), 3_000);
    assert.equal(await at(5_000, "message_update", update("text_delta")), 5_000);
    assert.equal(await at(6_000, "session_info_changed"), 5_000, "a heartbeat is no event");
    assert.equal(await at(7_000, "tool_execution_start", { toolCallId: "b", toolName: "bash", args: { command: "for f in a; do\n  SECRET $f\ndone" } }), 7_000);
    assert.deepEqual(adapter!.runningCall!(), { at: 7_000, text: "for f in a; do\n  SECRET $f\ndone" });
    await handlers.get("session_info_changed")!({}, ctx);
    const heartbeat = await readHeartbeat();
    assert.deepEqual(heartbeat.activity, { current: { tool: "bash", detail: "for f in a; do", script: true, at: 7_000 }, calls: 1, eventAt: 7_000 });
    assert.equal(JSON.stringify(heartbeat).includes("SECRET"), false, "only its first line leaves memory by itself");
    assert.equal(await at(8_000, "tool_execution_start", { toolCallId: "n", toolName: "read", parentToolCallId: "b", args: {} }), 8_000, "a script's own call is a sign of life");
    assert.equal(await at(9_000, "tool_execution_end", { toolCallId: "b", toolName: "bash" }), 9_000);
    assert.equal(adapter!.runningCall!(), undefined);
    assert.equal(await at(10_000, "session_tree"), undefined, "another branch has its own");
  } finally { await handlers.get("session_shutdown")?.({}, ctx); t.mock.restoreAll(); close(); }
});

test("messages waiting in Pi's queue are observed, kept only in memory, and gone with the queue, a tree change and a shutdown", async () => {
  let adapter: InteractionAdapter | undefined;
  let pending = 0;
  const { root, handlers, close } = await extensionHarness("queue", "queue-");
  const ctx = { cwd: root, hasUI: false, isIdle: () => false, hasPendingMessages: () => pending > 0, ui: { getEditorText: () => "" }, sessionManager: { getBranch: () => [], getSessionId: () => "pi" } };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} } };
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "queue", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() {} }; } });
    await handlers.get("session_start")!({}, ctx);
    const texts = () => adapter!.queued!().map((entry) => entry.text);
    const input = async (text: string, streamingBehavior?: string) => {
      const event = Object.freeze({ type: "input", text, streamingBehavior });
      assert.equal(await handlers.get("input")!(event, ctx), undefined, "never handled or changed");
      if (streamingBehavior) pending += 1;
    };
    const started = (role: string, content: unknown) => handlers.get("message_start")!({ message: { role, content } }, ctx);
    await input("start");
    await started("user", [{ type: "text", text: "start" }]);
    assert.deepEqual(texts(), []);
    await input("SECRET later", "followUp"); await input("now", "steer");
    assert.deepEqual(texts(), ["now", "SECRET later"]);
    await handlers.get("session_info_changed")!({}, ctx);
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) if (file.isFile()) assert.equal((await readFile(join(file.parentPath, file.name), "utf8")).includes("SECRET"), false, file.name);
    await handlers.get("turn_end")!({ outcome: "completed", toolResults: [] }, ctx);
    pending -= 1;
    await started("user", [{ type: "text", text: "now" }]);
    await started("assistant", []);
    assert.deepEqual(texts(), ["SECRET later"]);
    // A handled one, dropped when the agent speaks again.
    await input("handled", "steer"); pending -= 1;
    await handlers.get("turn_end")!({ outcome: "completed", toolResults: [] }, ctx);
    await started("assistant", []);
    assert.deepEqual(texts(), ["SECRET later"]);
    pending = 0;
    assert.deepEqual(texts(), [], "Stop, or Alt+Up in the terminal");
    await handlers.get("agent_end")!({}, ctx);
    pending = 1;
    assert.deepEqual(texts(), [], "never back");
    for (const end of ["session_tree", "session_start", "session_shutdown"]) {
      await input("again", "followUp");
      assert.deepEqual(texts(), ["again"]);
      const { queued } = adapter!;
      await handlers.get(end)!({}, ctx);
      assert.deepEqual(queued!(), [], end);
    }
  } finally { await handlers.get("session_shutdown")?.({}, ctx); close(); }
});

test("messages from Hub wait in the extension until Pi would take them, and are never on disk", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-held-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root, PI_AGENT_HUB_SESSION_ID: "held", PI_TMUX_SUBAGENTS_JOB_ID: undefined, PI_AGENT_HUB_KIND: undefined });
  const handlers = new Map<string, (event: unknown, ctx: unknown) => Promise<void>>();
  let adapter: InteractionAdapter | undefined;
  let editor = "draft";
  const sent: unknown[] = [];
  const run = new AbortController();
  let pending = 0;
  const ctx = { cwd: root, hasUI: true, signal: run.signal, isIdle: () => false, hasPendingMessages: () => pending > 0, sessionManager: { getBranch: () => [], getSessionId: () => "pi" },
    ui: { getEditorText: () => editor, setEditorText: (text: string) => { editor = text; } } };
  const pi = { on(name: string, handler: (event: unknown, ctx: unknown) => Promise<void>) { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} },
    getSettings: () => ({ steeringMode: "one-at-a-time", followUpMode: "one-at-a-time" }), getCommands: () => [{ name: "skill:review", source: "skill" }],
    sendUserMessage: (text: string, options: unknown) => { sent.push([text, options]); pending += 1; } };
  try {
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "held", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() {} }; } });
    await handlers.get("session_start")!({}, ctx);
    const { held } = adapter!;
    assert.equal(held!.add({ text: "early", delivery: "steer", images: [] }), undefined, "not between two polls");
    await handlers.get("context")!({}, ctx);
    held!.add({ text: "SECRET later", delivery: "followUp", images: [] });
    held!.add({ text: "/skill:review now", delivery: "steer", images: [] });
    assert.deepEqual(adapter!.queued!().map(({ text, id }) => [text, Boolean(id)]), [["/skill:review now", true], ["SECRET later", true]]);
    await handlers.get("session_info_changed")!({}, ctx);
    for (const file of await readdir(root, { recursive: true, withFileTypes: true })) if (file.isFile()) assert.equal((await readFile(join(file.parentPath, file.name), "utf8")).includes("SECRET"), false, file.name);
    await handlers.get("turn_end")!({ outcome: "completed", toolResults: [{ toolCallId: "c" }] }, ctx);
    assert.deepEqual(sent, [["/skill:review now", { deliverAs: "steer", expandPromptTemplates: true }]]);
    pending = 0;
    await handlers.get("context")!({}, ctx);
    // Stop: before the draft in Pi's editor, at once.
    run.abort();
    assert.deepEqual([editor, adapter!.queued!().length, sent.length], ["SECRET later\n\ndraft", 0, 1]);
  } finally {
    await handlers.get("session_shutdown")?.({}, ctx);
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

test("in a subagent beside its producer: a queued message goes to Pi before a one-shot closes, an open prompt is known, and no heartbeat is written", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-one-shot-"));
  const restore = overrideEnv({ [SESSION_ID_ENV]: "kid", [STATE_ENV]: root, [KIND_ENV]: "subagent", PI_TMUX_SUBAGENTS_JOB_ID: "kid" });
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  type Handler = (event: unknown, ctx: unknown) => Promise<void> | void;
  const handlers = new Map<string, Handler[]>();
  const pi = { on(name: string, handler: Handler) { handlers.set(name, [...handlers.get(name) ?? [], handler]); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [],
    getSettings: () => ({ steeringMode: "one-at-a-time", followUpMode: "one-at-a-time" }), sendUserMessage: (text: string) => { log.push(`pi:${text}`); pending += 1; } };
  const log: string[] = [];
  let adapter: InteractionAdapter | undefined;
  let pending = 0, idle = false, editor = "";
  const run = new AbortController();
  const ctx = { cwd: root, hasUI: true, signal: run.signal, isIdle: () => idle, hasPendingMessages: () => pending > 0, sessionManager: { getBranch: () => [], getSessionId: () => "pi" },
    ui: { getEditorText: () => editor, setEditorText: (text: string) => { editor = text; } } };
  const emit = async (name: string, event: unknown = {}) => { for (const handler of handlers.get(name) ?? []) await handler(event, ctx); };
  try {
    // The producer's extension loads first, as its launcher passes it, and closes a one-shot when its run settles.
    pi.on("agent_settled", () => { if (idle && !pending) log.push("closed"); });
    piAgentHubExtension(pi as unknown as Parameters<typeof piAgentHubExtension>[0], { registerMcp: async () => async () => {},
      startInteraction: async (given) => { adapter = given; return { target: { managedId: "kid", piSessionId: "pi", instanceId: "i" }, branchChanged() {}, lifecycleChanged() {}, async close() { log.push("bridge closed"); } }; } });
    await emit("session_start");
    assert.equal(adapter!.subagent, true);
    await emit("agent_start");
    await emit("context");
    assert.ok(adapter!.held!.add({ text: "also the phone", delivery: "followUp", images: [] }));
    assert.deepEqual(adapter!.queued!().map(({ text }) => text), ["also the phone"]);
    await emit("ui_prompt_start");
    assert.equal(adapter!.uiPromptOpen(), true);
    await emit("ui_prompt_end");
    assert.equal(adapter!.uiPromptOpen(), false);

    await emit("turn_end", { outcome: "completed", toolResults: [] });
    assert.deepEqual(log, ["pi:also the phone"], "before the run can settle");
    pending = 0;
    await emit("context");
    adapter!.held!.add({ text: "never sent", delivery: "followUp", images: [] });
    run.abort();
    assert.deepEqual([editor, adapter!.queued!().length], ["never sent", 0], "a stop puts it back, as in a main session");
    idle = true;
    await emit("agent_end");
    await emit("agent_settled");
    assert.deepEqual(log, ["pi:also the phone", "closed"]);
    await emit("session_shutdown");
    assert.equal(log.at(-1), "bridge closed");
    await assert.rejects(readFile(heartbeatPath("kid", { PI_AGENT_HUB_DIR: root }), "utf8"), /ENOENT/, "its producer owns the heartbeat");
  } finally {
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
});

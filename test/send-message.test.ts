import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { sendMessage, type SendMessageDeps } from "../src/app/send-message.js";
import { heartbeatPath } from "../src/core/paths.js";
import { startSessionInteraction, type InteractionAdapter } from "../src/extension/session-interaction.js";
import type { ManagedSession } from "../src/core/types.js";
import { managedSession, overrideEnv } from "./helpers.js";

const present: SendMessageDeps = { presence: async () => ({ presence: "present" }), createdAt: async () => 1_000 };

async function hub(sessions: ManagedSession[], overrides: Partial<InteractionAdapter> = {}) {
  const dir = await mkdtemp("/tmp/hsend.");
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: dir, PI_AGENT_HUB_SESSION_ID: undefined });
  await writeFile(`${dir}/registry.json`, JSON.stringify({ version: 1, sessions }));
  await mkdir(`${dir}/heartbeats`, { recursive: true });
  const sent: { text: string; deliverAs?: string }[] = [];
  const bus = new EventEmitter();
  let bridge: Awaited<ReturnType<typeof startSessionInteraction>> | undefined;
  return { sent,
    async startPi(id: string) {
      bridge = await startSessionInteraction({
        managedId: id, piSessionId: "pi", env: process.env,
        events: { on(name, fn) { bus.on(name, fn); return () => { bus.off(name, fn); }; }, emit(name, data) { bus.emit(name, data); } },
        getPiSessionId: () => "pi", getBranch: () => [], isIdle: () => true, hasPendingMessages: () => false,
        getEditorText: () => "my draft", setEditorText() { throw new Error("the draft was touched"); }, compacting: () => false, uiPromptOpen: () => false,
        getCommands: () => [], abort() {}, compact() {}, reload() {}, listModels: () => ({ models: [] }), async setModel() { return true; }, setThinkingLevel() {},
        sendUserMessage: (text, options) => { sent.push({ text: String(text), deliverAs: options.deliverAs }); }, ...overrides,
      });
    },
    async beat(id: string, piStartedAt = 2_000) {
      const now = Date.now();
      await writeFile(heartbeatPath(id), JSON.stringify({ managedSessionId: id, piSessionId: "pi", cwd: "/tmp", state: "waiting", stateSince: now, updatedAt: now, piStartedAt,
        interaction: { version: 1, instanceId: bridge!.target.instanceId } }));
    },
    async close() { await bridge?.close(); restore(); await rm(dir, { recursive: true, force: true }); },
  };
}

test("send waits for a new session's Pi to finish starting, then delivers the message once", async () => {
  const h = await hub([managedSession("abc-1")]);
  try {
    let done = false;
    const sending = sendMessage("abc", "line one\nline two", "send", present).then(() => { done = true; });
    await h.startPi("abc-1");
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(done, false, "the bridge alone is not a finished startup");
    await h.beat("abc-1");
    await sending;
    assert.deepEqual(h.sent.map(({ text }) => text), ["line one\nline two"]);
  } finally { await h.close(); }
});

test("a message to a working agent needs --steer or --queue", async () => {
  const h = await hub([managedSession("abc")], { isIdle: () => false });
  try {
    await h.startPi("abc"); await h.beat("abc");
    await assert.rejects(sendMessage("abc", "hello", "send", present), /use --steer to send now or --queue/);
    assert.equal(h.sent.length, 0);
    await sendMessage("abc", "now", "steer", present);
    await sendMessage("abc", "later", "followUp", present);
    assert.deepEqual(h.sent, [{ text: "now", deliverAs: "steer" }, { text: "later", deliverAs: "followUp" }]);
  } finally { await h.close(); }
});

test("a message from a Hub session names its sender and cannot be a Pi command", async () => {
  const h = await hub([managedSession("abc"), managedSession("01a2b9fc-45ed", { title: "10x Win\nHunt" })]);
  try {
    await h.startPi("abc"); await h.beat("abc");
    process.env.PI_AGENT_HUB_SESSION_ID = "01a2b9fc-45ed";
    await sendMessage("abc", "/tmp/notes.md has the task", "send", present);
    assert.equal(h.sent[0]!.text, "[Sent by 10x Win Hunt (01a2b9fc) with pi-hub]\n/tmp/notes.md has the task");
    await assert.rejects(sendMessage("abc", "/reload", "send", present), /only from your own terminal/);
    await assert.rejects(sendMessage("abc", "/skill:commit now", "send", present), /only from your own terminal/);
    assert.equal(h.sent.length, 1);
  } finally { await h.close(); }
});

test("after a restart, the old Pi that is still closing never gets the message", async () => {
  const h = await hub([managedSession("abc")]);
  try {
    await h.startPi("abc"); await h.beat("abc", 500);
    await assert.rejects(sendMessage("abc", "hi", "followUp", { ...present, readyTimeoutMs: 300 }), /did not become ready; nothing was sent/);
    assert.equal(h.sent.length, 0);
  } finally { await h.close(); }
});

test("send refuses subagents, stopped sessions and a Pi that never gets ready", async () => {
  const h = await hub([managedSession("abc"), managedSession("child", { kind: "subagent", parentId: "abc" })]);
  try {
    await assert.rejects(sendMessage("child", "hi", "send", present), /subagent; send the message to its parent/);
    await assert.rejects(sendMessage("abc", "hi", "send", { presence: async () => ({ presence: "missing" }) }), /not running; use `pi-hub restart abc`/);
    await assert.rejects(sendMessage("abc", "hi", "send", { presence: async () => ({ presence: "present", exitStatus: 1 }) }), /not running/);
    await assert.rejects(sendMessage("abc", "hi", "send", { ...present, readyTimeoutMs: 1 }), /did not become ready; nothing was sent/);
  } finally { await h.close(); }
});

test("the command refuses unclear arguments before it looks for a session", async () => {
  const cli = fileURLToPath(new URL("../src/cli.js", import.meta.url));
  const run = (args: string[], input = "") => new Promise<{ code: number | null; err: string }>((resolve) => {
    const child = spawn(process.execPath, [cli, "send", ...args], { env: { ...process.env, PI_AGENT_HUB_DIR: "/tmp/hsend-none" }, stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (chunk) => { err += chunk; });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    child.on("close", (code) => resolve({ code, err }));
  });
  for (const args of [[], ["abc"], ["abc", "two", "words"], ["abc", "--steer", "--queue", "x"], ["abc", "--quue"]]) {
    const { code, err } = await run(args);
    assert.equal(code, 1); assert.match(err, /^Usage: pi-hub send/, args.join(" "));
  }
  assert.match((await run(["abc"], "from stdin\n")).err, /Session not found: abc/);
  assert.match((await run(["abc", "--queue", "--- a diff"])).err, /Session not found: abc/);
});

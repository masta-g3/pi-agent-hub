import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import piAgentHubExtension from "../src/extension/index.js";
import { ENDPOINT_OCCUPIED } from "../src/extension/session-interaction.js";
import { KIND_ENV, SESSION_ID_ENV, STATE_ENV } from "../src/core/names.js";
import { heartbeatPath } from "../src/core/paths.js";
import { parseHeartbeat } from "../src/core/heartbeat.js";
import { failureReason, parseTurn } from "../src/core/turn.js";
import type { Heartbeat } from "../src/core/types.js";
import { overrideEnv } from "./helpers.js";

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");
const CREDIT = '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low"},"request_id":"req_1"}';

/** Without the entry it names, which only a restart reads. */
const plain = (turn: Heartbeat["turn"]) => { const { entryId: _, ...rest } = { entryId: undefined, ...turn }; return rest; };

type Handler = (event: unknown, ctx: unknown) => Promise<void> | void;

/** A managed Pi on one state directory; `kill()` leaves its last heartbeat behind, as a crash does. */
async function managedPi(options: { root?: string; branch?: unknown[]; piSessionId?: string; id?: string; env?: Record<string, string | undefined> } = {}) {
  const forget = () => { delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY]; };
  forget();
  const root = options.root ?? await mkdtemp(join(tmpdir(), "turn-end-"));
  const id = options.id ?? "managed";
  const branch = options.branch ?? [];
  const restore = overrideEnv({ [SESSION_ID_ENV]: id, [STATE_ENV]: root, ...options.env });
  const handlers = new Map<string, Handler>();
  piAgentHubExtension({ on: (name: string, handler: Handler) => { handlers.set(name, handler); }, registerTool() {} } as unknown as Parameters<typeof piAgentHubExtension>[0]);
  const ctx: Record<string, unknown> = { cwd: root, hasUI: false, isIdle: () => true, sessionManager: { getSessionId: () => options.piSessionId ?? "pi-1", getBranch: () => branch } };
  const send = async (name: string, event: Record<string, unknown> = {}) => { await handlers.get(name)!(event, ctx); };
  let entry = branch.length;
  const say = (message: Record<string, unknown>) => { const id = `e${++entry}`; branch.push({ type: "message", id, timestamp: new Date().toISOString(), message }); return id; };
  /** One assistant turn as Pi reports it: the message is recorded before `turn_end`. */
  const turn = async (stopReason: string, errorMessage?: string) => {
    const message = { role: "assistant", content: [], stopReason, ...(errorMessage ? { errorMessage } : {}) };
    const messageEntryId = say(message);
    await send("turn_end", { outcome: stopReason === "error" ? "error" : stopReason === "aborted" ? "aborted" : "completed", message, messageEntryId, toolResults: [] });
    return messageEntryId;
  };
  const omit = (targetId: string, ago: number) => { branch.push({ type: "context_edit", id: `o${targetId}`, targetId, replacement: null, timestamp: new Date(Date.now() - ago).toISOString() }); };
  const ask = async (toolCallId: string) => {
    say({ role: "assistant", content: [{ type: "toolCall", id: toolCallId, name: "ask_user_question", arguments: {} }], stopReason: "toolUse" });
    await send("tool_execution_start", { toolName: "ask_user_question", toolCallId, args: {} });
    await send("ui_prompt_start");
  };
  return {
    root, branch, ctx, send, say, turn, omit, ask,
    start: (reason = "startup") => send("session_start", { reason }),
    run: async () => { say({ role: "user", content: "go" }); await send("agent_start"); },
    settle: async () => { await send("agent_end"); await send("agent_settled"); },
    beat: async () => JSON.parse(await readFile(heartbeatPath(id, { [STATE_ENV]: root }), "utf8")) as Heartbeat,
    /** `keep`: the heartbeat a killed Pi leaves, without a shutdown one. */
    end: async (keep = false) => {
      const file = heartbeatPath(id, { [STATE_ENV]: root });
      const last = await readFile(file, "utf8");
      await send("session_shutdown", { reason: "quit" });
      if (keep) await (await import("node:fs/promises")).writeFile(file, last);
      restore();
      forget();
    },
  };
}
type Pi = Awaited<ReturnType<typeof managedPi>>;
const withPi = async (body: (pi: Pi) => Promise<void>) => {
  const pi = await managedPi();
  try { await pi.start(); await body(pi); } finally { await pi.end(); await rm(pi.root, { recursive: true, force: true }); }
};

test("a final provider error is the turn's end, with its reason, and the session still waits", () => withPi(async (pi) => {
  await pi.run();
  assert.deepEqual((await pi.beat()).turn, { kind: "open" });
  await pi.turn("error", CREDIT);
  await pi.send("agent_end");
  assert.equal((await pi.beat()).state, "running", "Pi may still retry");
  await pi.send("agent_settled");
  const beat = await pi.beat();
  assert.equal(beat.state, "waiting");
  assert.deepEqual(plain(beat.turn), { kind: "failed", reason: "Your credit balance is too low" });
  await pi.run();
  assert.deepEqual((await pi.beat()).turn, { kind: "open" }, "the next turn clears it");
  await pi.turn("stop");
  await pi.settle();
  assert.equal((await pi.beat()).turn, undefined);
}));

test("a retry, a recovery and a queued message that succeed leave no failure, and the session runs throughout", () => withPi(async (pi) => {
  await pi.run();
  const failed = await pi.turn("error", "529 overloaded");
  await pi.send("agent_end");
  pi.omit(failed, 2_000);
  assert.equal((await pi.beat()).state, "running");
  await pi.send("agent_start");
  await pi.turn("stop");
  await pi.settle();
  assert.equal((await pi.beat()).turn, undefined, "retry");

  await pi.run();
  const long = await pi.turn("error", "prompt is too long");
  await pi.send("agent_end");
  pi.omit(long, 0);
  await pi.send("session_before_compact", { reason: "overflow", willRetry: true });
  await pi.send("session_compact", { reason: "overflow", willRetry: true });
  assert.equal((await pi.beat()).state, "running");
  await pi.send("agent_start");
  await pi.turn("stop");
  await pi.settle();
  assert.equal((await pi.beat()).turn, undefined, "recovery");

  await pi.run();
  await pi.turn("error", CREDIT);
  await pi.send("agent_end");
  await pi.run();
  await pi.turn("stop");
  await pi.settle();
  assert.equal((await pi.beat()).turn, undefined, "queued message");
}));

test("a turn the user stopped is not a failure, in the turn, in a retry's wait or in the recovery", () => withPi(async (pi) => {
  await pi.run();
  await pi.turn("aborted", "Request was aborted.");
  await pi.settle();
  assert.equal((await pi.beat()).turn, undefined);

  await pi.run();
  const failed = await pi.turn("error", "529 overloaded");
  await pi.send("agent_end");
  pi.omit(failed, 1_000);
  await pi.send("agent_settled");
  assert.equal((await pi.beat()).turn, undefined, "Esc while Pi waits to retry");

  await pi.run();
  pi.omit(await pi.turn("error", "prompt is too long"), 1_000);
  await pi.send("agent_end");
  await pi.send("session_before_compact", { reason: "overflow", willRetry: true });
  await pi.send("session_compact_failed", { reason: "overflow", aborted: true });
  await pi.send("agent_settled");
  assert.equal((await pi.beat()).turn, undefined, "cancelled recovery");

  await pi.run();
  await pi.turn("error", "529 overloaded");
  await pi.send("agent_end");
  await pi.send("agent_settled", { aborted: true });
  assert.equal((await pi.beat()).turn, undefined, "Pi says the run was stopped");
  await pi.run();
  await pi.turn("error", CREDIT);
  await pi.send("agent_end");
  await pi.send("agent_settled", { aborted: false });
  assert.deepEqual(plain((await pi.beat()).turn), { kind: "failed", reason: "Your credit balance is too low" }, "Pi says it was not");
}));

test("exhausted retries and a recovery that fails or has nothing to compact are failures", () => withPi(async (pi) => {
  await pi.run();
  pi.omit(await pi.turn("error", "529 overloaded"), 3_000);
  await pi.send("agent_end");
  await pi.send("agent_start");
  await pi.turn("error", "529 still overloaded");
  await pi.settle();
  assert.deepEqual(plain((await pi.beat()).turn), { kind: "failed", reason: "529 still overloaded" });

  await pi.run();
  pi.omit(await pi.turn("error", "prompt is too long"), 9_000);
  await pi.send("agent_end");
  await pi.send("session_before_compact", { reason: "overflow", willRetry: true });
  await pi.send("session_compact_failed", { reason: "overflow", aborted: false, errorMessage: "no summary" });
  await pi.send("agent_settled");
  assert.deepEqual(plain((await pi.beat()).turn), { kind: "failed", reason: "prompt is too long" });

  await pi.run();
  pi.omit(await pi.turn("error", "prompt is too long"), 0);
  await pi.settle();
  assert.deepEqual(plain((await pi.beat()).turn), { kind: "failed", reason: "prompt is too long" }, "nothing to compact");
}));

/** Ends one Pi as `end` does and starts the next on the same conversation; returns its heartbeat. */
async function restarted(setup: (pi: Pi) => Promise<void>, next: { keep?: boolean; piSessionId?: string; id?: string; reason?: string; between?: (branch: unknown[]) => void } = {}) {
  const first = await managedPi();
  await first.start();
  await setup(first);
  await first.end(next.keep);
  next.between?.(first.branch);
  const second = await managedPi({ root: first.root, branch: first.branch, piSessionId: next.piSessionId, id: next.id });
  try {
    await second.start(next.reason);
    return { beat: await second.beat(), second };
  } finally { await second.end(); await rm(first.root, { recursive: true, force: true }); }
}
const REQUEST = { type: "custom", customType: "pi-agent-hub-context", data: { version: 1, updatedAt: 1, attention: { requestId: "r1", kind: "question", text: "Which?" } } };

test("an open question and a running turn read as interrupted after a kill and after an orderly end", async () => {
  for (const keep of [true, false]) {
    const question = await restarted(async (pi) => { await pi.run(); pi.branch.push(REQUEST); await pi.ask("q1"); }, { keep });
    assert.deepEqual(question.beat.turn, { kind: "interrupted", what: "question", toolCallId: "q1" }, `question, killed: ${keep}`);
    assert.equal(question.beat.context?.attention, undefined, "nothing can answer it any more");
    assert.equal(question.beat.state, "waiting");
    const running = await restarted(async (pi) => { await pi.run(); pi.say({ role: "assistant", content: [], stopReason: "toolUse" }); }, { keep });
    assert.deepEqual(running.beat.turn, { kind: "interrupted", what: "turn" }, `turn, killed: ${keep}`);
  }
});

test("prompts that other extensions close during shutdown do not hide the open question", async () => {
  const first = await managedPi();
  await first.start();
  await first.run();
  await first.ask("q1");
  const closing = first.send("session_shutdown", { reason: "quit" });
  await first.send("tool_execution_end", { toolName: "ask_user_question", toolCallId: "q1" });
  await first.settle();
  await closing;
  const beat = await first.beat();
  assert.equal(beat.state, "shutdown");
  assert.deepEqual(beat.turn, { kind: "open", toolCallId: "q1" });
  await first.end();
  await rm(first.root, { recursive: true, force: true });
});

test("marks survive another restart, and the next turn or another branch clears them", async () => {
  const failed = await restarted(async (pi) => { await pi.run(); await pi.turn("error", CREDIT); await pi.settle(); });
  assert.deepEqual(plain(failed.beat.turn), { kind: "failed", reason: "Your credit balance is too low" });
  const root = await mkdtemp(join(tmpdir(), "turn-end-"));
  let pi = await managedPi({ root });
  await pi.start(); await pi.run(); await pi.ask("q1"); await pi.end(true);
  for (let again = 0; again < 2; again += 1) {
    pi = await managedPi({ root, branch: pi.branch });
    await pi.start();
    const { turn } = await pi.beat();
    assert.equal(turn?.kind === "interrupted" && turn.what, "question");
    if (!again) await pi.end();
  }
  await pi.send("session_tree");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal((await pi.beat()).turn, undefined, "/tree");
  await pi.end();
  await rm(root, { recursive: true, force: true });
});

test("a question that died with its Pi stays no request through the next turns and restarts; a new one shows", async () => {
  const root = await mkdtemp(join(tmpdir(), "turn-end-"));
  let pi = await managedPi({ root });
  await pi.start(); await pi.run(); pi.branch.push(REQUEST); await pi.ask("q1");
  await pi.send("model_select");
  assert.equal((await pi.beat()).context?.attention?.requestId, "r1");
  await pi.end(true);
  pi = await managedPi({ root, branch: pi.branch });
  await pi.start();
  // The provider refuses the unanswered call.
  await pi.run(); await pi.turn("error", CREDIT); await pi.settle();
  assert.equal((await pi.beat()).turn?.kind, "failed");
  assert.equal((await pi.beat()).context?.attention, undefined, "failed");
  await pi.end();
  pi = await managedPi({ root, branch: pi.branch });
  await pi.start();
  assert.equal((await pi.beat()).context?.attention, undefined, "restarted");
  await pi.run(); await pi.turn("stop"); await pi.settle();
  assert.equal((await pi.beat()).context?.attention, undefined, "finished");
  pi.branch.push({ ...REQUEST, data: { ...REQUEST.data, attention: { ...REQUEST.data.attention, requestId: "r2" } } });
  await pi.send("model_select");
  assert.equal((await pi.beat()).context?.attention?.requestId, "r2");
  await pi.end();
  await rm(root, { recursive: true, force: true });
});

test("nothing is marked without this session's own evidence for this conversation", async () => {
  const finished = async (pi: Pi) => { await pi.run(); await pi.turn("stop"); await pi.settle(); };
  const asking = async (pi: Pi) => { await pi.run(); await pi.ask("q1"); };
  const none = async (label: string, ...args: Parameters<typeof restarted>) => assert.equal((await restarted(...args)).beat.turn, undefined, label);
  await none("new session", async () => {});
  await none("finished turn", finished);
  await none("idle reload", finished, { reason: "reload" });
  await none("stopped with Esc", async (pi) => { await pi.run(); await pi.turn("aborted"); await pi.settle(); });
  await none("Hub fork: another managed session with the same history", asking, { id: "fork" });
  await none("another conversation", asking, { keep: true, piSessionId: "pi-2" });
  await none("a reply recorded just before the kill", async (pi) => { await pi.run(); await pi.turn("stop"); }, { keep: true });
  await none("continued outside Hub", async (pi) => { await pi.run(); await pi.turn("error", CREDIT); await pi.settle(); },
    { between: (branch) => { branch.push({ type: "message", id: "x", message: { role: "user", content: "again" } }, { type: "message", id: "y", message: { role: "assistant", content: [], stopReason: "stop" } }); } });
  await none("another try outside Hub that failed too", async (pi) => { await pi.run(); await pi.turn("error", CREDIT); await pi.settle(); },
    { between: (branch) => { branch.push({ type: "message", id: "x", message: { role: "user", content: "again" } }, { type: "message", id: "y", message: { role: "assistant", content: [], stopReason: "error" } }); } });
  // An answer recorded just before the kill leaves a run that did not finish.
  const answered = await restarted(asking, { keep: true, between: (branch) => { branch.push({ type: "message", id: "a", message: { role: "toolResult", toolCallId: "q1", content: [] } }); } });
  assert.deepEqual(answered.beat.turn, { kind: "interrupted", what: "turn" });
});

test("a subagent's heartbeat never carries a turn", async () => {
  const pi = await managedPi({ env: { [KIND_ENV]: "subagent" } });
  await pi.start(); await pi.run(); await pi.turn("error", CREDIT); await pi.settle();
  assert.equal((await pi.beat()).turn, undefined);
  assert.equal(parseHeartbeat({ ...await pi.beat(), turn: { kind: "failed" } }, "managed")?.turn, undefined);
  await pi.end();
  await rm(pi.root, { recursive: true, force: true });
});

test("the reason is one bounded plain line, taken out of a JSON error", () => {
  assert.equal(failureReason(CREDIT), "Your credit balance is too low");
  assert.equal(failureReason('{"error":{"message":"{\\"error\\":{\\"message\\":\\"Quota\\\\nexceeded\\"}}"}}'), "Quota exceeded");
  assert.equal(failureReason("429 {not json}"), "429 {not json}");
  assert.equal(failureReason('Cut {"error":{"code":3}}'), 'Cut {"error":{"code":3}}');
  assert.equal(failureReason("\u001b[31mred\u001b[0m\nline"), "red line");
  assert.equal([...failureReason("x".repeat(900))!].length, 240);
  assert.equal(failureReason(undefined), undefined);
  assert.deepEqual(parseTurn({ kind: "failed", reason: "a\u001b[2Jb\n", extra: 1 }), { kind: "failed", reason: "ab" });
  assert.deepEqual(parseTurn({ kind: "interrupted", what: "turn", toolCallId: "no" }), { kind: "interrupted", what: "turn" });
  for (const bad of [null, "failed", { kind: "other" }, { kind: "interrupted" }]) assert.equal(parseTurn(bad), undefined);
});

/** A Pi whose first bridge starts are refused, as while the Pi before it still answers. */
async function takeover(start: (attempt: number) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "turn-end-bridge-"));
  const restore = overrideEnv({ [SESSION_ID_ENV]: "managed", [STATE_ENV]: root, [KIND_ENV]: undefined, PI_TMUX_SUBAGENTS_JOB_ID: undefined });
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  const handlers = new Map<string, Handler>();
  const seen = { notices: [] as string[], tries: 0, closed: 0 };
  const ctx = { cwd: root, hasUI: true, isIdle: () => true, hasPendingMessages: () => false, ui: { getEditorText: () => "", notify: (text: string) => { seen.notices.push(text); } }, sessionManager: { getSessionId: () => "pi-1", getBranch: () => [] } };
  piAgentHubExtension({ on: (name: string, handler: Handler) => { handlers.set(name, handler); }, registerTool() {}, events: { on: () => () => {}, emit() {} }, getCommands: () => [] } as unknown as Parameters<typeof piAgentHubExtension>[0], {
    registerMcp: async () => async () => {},
    startInteraction: (async () => {
      await start(++seen.tries);
      return { target: { managedId: "managed", piSessionId: "pi-1", instanceId: "taken-over" }, branchChanged() {}, lifecycleChanged() {}, close: async () => { seen.closed += 1; } };
    }) as never,
  });
  return {
    seen, send: async (name: string) => { await handlers.get(name)!({}, ctx); },
    beat: async () => JSON.parse(await readFile(heartbeatPath("managed", { [STATE_ENV]: root }), "utf8")) as Heartbeat,
    end: async () => { restore(); delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY]; await rm(root, { recursive: true, force: true }); },
  };
}
const occupied = () => { throw new Error(ENDPOINT_OCCUPIED); };
const until = async (done: () => boolean | Promise<boolean>) => { for (let i = 0; i < 100 && !await done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50)); };

test("a restarted Pi takes the bridge over once the Pi before it is gone, without holding up its start", async () => {
  const pi = await takeover(async (attempt) => { if (attempt < 3) occupied(); });
  try {
    await pi.send("session_start");
    assert.equal(pi.seen.tries, 1);
    assert.equal((await pi.beat()).interaction, undefined);
    await until(async () => Boolean((await pi.beat()).interaction));
    assert.equal((await pi.beat()).interaction?.instanceId, "taken-over");
    assert.equal(pi.seen.tries, 3);
    assert.deepEqual(pi.seen.notices, []);
  } finally { await pi.send("session_shutdown"); await pi.end(); }
});

test("a takeover ends with its Pi: no try after shutdown, and a bridge that opens during it is closed again", async () => {
  let opened!: () => void;
  const pi = await takeover(async (attempt) => { if (attempt === 1) occupied(); await new Promise<void>((resolve) => { opened = resolve; }); });
  try {
    await pi.send("session_start");
    await until(() => pi.seen.tries === 2);
    await pi.send("session_shutdown");
    opened();
    await until(() => pi.seen.closed === 1);
    assert.equal(pi.seen.closed, 1);
    assert.equal((await pi.beat()).state, "shutdown");
    assert.equal((await pi.beat()).interaction, undefined);
  } finally { await pi.end(); }
  const waiting = await takeover(async () => { occupied(); });
  try {
    await waiting.send("session_start");
    await waiting.send("session_shutdown");
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(waiting.seen.tries, 1);
  } finally { await waiting.end(); }
});

test("a Pi that is still ending never writes over the one that replaced it; any other heartbeat gives way", () => withPi(async (pi) => {
  await pi.run();
  const mine = await pi.beat();
  assert.equal(mine.turn?.kind, "open");
  const file = heartbeatPath("managed", { [STATE_ENV]: pi.root });
  const later = { ...mine, piStartedAt: performance.timeOrigin + 1_000, updatedAt: Date.now(), turn: { kind: "interrupted", what: "turn" } };
  const survives = async (other: object) => {
    await writeFile(file, JSON.stringify(other));
    await pi.send("model_select");
    return (await pi.beat()).turn?.kind === "interrupted";
  };
  assert.equal(await survives(later), true, "the restarted Pi's");
  assert.equal(await survives({ ...later, piSessionId: "pi-2" }), false, "another conversation, such as a Pi started inside this one");
  assert.equal(await survives({ ...later, updatedAt: Date.now() - 120_000 }), false, "one that stopped reporting");
  assert.equal(await survives({ ...later, state: "shutdown" }), false, "one that ended");
  assert.equal(await survives({ ...later, piStartedAt: performance.timeOrigin - 1_000 }), false, "an earlier Pi's");
  // Its last heartbeat gives way to a restart with a new conversation too.
  await writeFile(file, JSON.stringify({ ...later, piSessionId: "pi-2" }));
  await pi.send("session_shutdown");
  assert.equal((await pi.beat()).piSessionId, "pi-2");
}));

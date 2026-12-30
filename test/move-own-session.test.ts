import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import piAgentHubExtension from "../src/extension/index.js";
import { KIND_ENV, SESSION_ID_ENV, STATE_ENV } from "../src/core/names.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";
import { managedSession, overrideEnv } from "./helpers.js";

const EXTENSION_KEY = Symbol.for("pi-agent-hub.extension.loaded");
type Tool = { name: string; parameters: unknown; execute: (id: string, params: { to: string }, signal: undefined, update: undefined, ctx: unknown) => Promise<{ content: { text: string }[] }> };

/** Loads the extension as one managed launch does, and gives its tool, if any, over a registry of its own. */
async function world(env: Record<string, string | undefined>, run: (tool: Tool | undefined, move: (to: string, conversation?: string) => Promise<unknown>, row: (id: string) => Promise<ManagedSession>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "hub-move-own-"));
  const restore = overrideEnv({ [STATE_ENV]: root, [SESSION_ID_ENV]: "own", [KIND_ENV]: undefined, PI_TMUX_SUBAGENTS_JOB_ID: undefined, ...env });
  delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
  try {
    await updateRegistry(() => ({ version: 1, sessions: [
      managedSession("own", { piSessionId: "pi-own" }), managedSession("kid", { kind: "subagent", parentId: "own", status: "running" }), managedSession("other", { piSessionId: "pi-other" })] }));
    const tools: Tool[] = [];
    piAgentHubExtension({ on() {}, registerTool: (tool: Tool) => { tools.push(tool); } } as unknown as Parameters<typeof piAgentHubExtension>[0]);
    const tool = tools.find((item) => item.name === "move_session");
    await run(tool, (to, conversation = "pi-own") => tool!.execute("call", { to }, undefined, undefined, { sessionManager: { getSessionId: () => conversation } }),
      async (id) => (await loadRegistry()).sessions.find((session) => session.id === id)!);
  } finally {
    restore();
    delete (globalThis as Record<symbol, unknown>)[EXTENSION_KEY];
    await rm(root, { recursive: true, force: true });
  }
}

test("an agent files its own session as the user's keys do, with its subagents, and touches no other", async () => {
  await world({}, async (_tool, move, row) => {
    const other = await row("other");
    await move("done");
    assert.deepEqual([(await row("own")).bucket, (await row("own")).closure, (await row("kid")).bucket], ["archived", "done", "archived"]);
    assert.equal((await row("own")).status, "idle", "nothing is stopped");
    await assert.rejects(move("abandoned"), /already closed/);
    await assert.rejects(move("backlog"), /closed; Reopen/);
    await move("active");
    assert.deepEqual([(await row("own")).bucket, (await row("own")).closure, (await row("kid")).bucket], [undefined, undefined, undefined]);
    await move("active");
    await move("backlog");
    assert.equal((await row("own")).bucket, "backlog");
    await move("abandoned");
    assert.deepEqual([(await row("own")).bucket, (await row("own")).closure], ["archived", "abandoned"]);
    assert.deepEqual(await row("other"), other);
  });
});

test("a session another conversation took is left alone, and the tool names no session", async () => {
  await world({}, async (tool, move, row) => {
    for (const to of ["done", "backlog", "active"]) await assert.rejects(move(to, "pi-older"), /conversation changed/);
    assert.equal((await row("own")).bucket, undefined);
    assert.deepEqual(Object.keys((tool!.parameters as { properties: object }).properties), ["to"]);
  });
});

test("a subagent and a Pi without a Hub row do not get the tool", async () => {
  for (const env of [{ [KIND_ENV]: "subagent" }, { PI_TMUX_SUBAGENTS_JOB_ID: "job" }, { [SESSION_ID_ENV]: undefined }]) {
    await world(env, async (tool) => assert.equal(tool, undefined));
  }
});

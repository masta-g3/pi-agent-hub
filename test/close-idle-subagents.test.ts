import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeSession } from "../src/core/types.js";
import { closeSubagentRows } from "../src/app/delete-session.js";
import { createSessionRecord, loadRegistry, updateRegistry } from "../src/core/registry.js";
import { registryPath } from "../src/core/paths.js";
import { buildDashboardCommands, commandForKey, idleSubagentIds } from "../src/tui/dashboard-commands.js";

function session(id: string, values: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: `Session ${id}`, cwd: `/repo/${id}`, group: "default", tmuxSession: `tmux-${id}`, status: "running", createdAt: 1, updatedAt: 1, ...values };
}

const parent = session("parent");
const other = session("other");
const fleet = [
  parent,
  session("done", { kind: "subagent", parentId: "parent", status: "waiting" }),
  session("failed", { kind: "subagent", parentId: "parent", status: "error" }),
  session("busy", { kind: "subagent", parentId: "parent", status: "running" }),
  session("grandchild", { kind: "subagent", parentId: "busy", status: "idle" }),
  other,
  session("elsewhere", { kind: "subagent", parentId: "other", status: "stopped" }),
];

test("idleSubagentIds keeps starting and running children", () => {
  assert.deepEqual(idleSubagentIds(fleet, "parent"), ["done", "failed", "grandchild"]);
  assert.deepEqual(idleSubagentIds(fleet), ["done", "failed", "grandchild", "elsewhere"]);
  assert.deepEqual(idleSubagentIds(fleet, "done"), []);
});

test("X closes the selected tree's idle subagents; the palette offers every session", () => {
  const commands = buildDashboardCommands({ sessions: fleet, selectedId: parent.id, capabilities: { closeIdleSubagents: true } });
  const selected = commandForKey(commands, "X");
  assert.equal(selected?.id, "action:parent:close-idle-subagents");
  assert.equal(selected?.enabled, true);
  const all = commands.find(command => command.id === "action:close-idle-subagents-all");
  assert.equal(all?.enabled, true);
  assert.equal(all?.bindings.length, 0);

  const quiet = [session("solo"), session("live", { kind: "subagent", parentId: "solo", status: "running" })];
  const none = buildDashboardCommands({ sessions: quiet, selectedId: "solo", capabilities: { closeIdleSubagents: true } });
  assert.equal(commandForKey(none, "X")?.enabled, false);
  assert.equal(none.find(command => command.id === "action:close-idle-subagents-all")?.enabled, false);
});

test("closeSubagentRows removes only the listed subagent rows", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-close-idle-"));
  const env = { PI_CODING_AGENT_DIR: join(root, "agent"), PI_AGENT_HUB_DIR: join(root, "hub") };
  const owner = createSessionRecord({ cwd: "/tmp/api", now: 1 });
  const child = (id: string) => ({ ...createSessionRecord({ cwd: "/tmp/api", now: 2 }), id, tmuxSession: `pi-agent-hub-test-${id}`, kind: "subagent" as const, parentId: owner.id });
  await updateRegistry(() => ({ version: 1, sessions: [owner, child("idle"), child("live")] }), registryPath(env));

  const closed = await closeSubagentRows(["idle", owner.id, "missing"], { env });

  assert.equal(closed, 1);
  assert.deepEqual((await loadRegistry(registryPath(env))).sessions.map(item => item.id), [owner.id, "live"]);
});

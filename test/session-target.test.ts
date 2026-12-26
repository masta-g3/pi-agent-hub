import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionsController } from "../src/app/controller.js";
import { deleteManagedSession } from "../src/app/delete-session.js";
import { renameManagedSession } from "../src/app/session-commands.js";
import { forkManagedSession, restartManagedSession, restartManagedSessionFresh } from "../src/app/session-lifecycle.js";
import { nameCommandPath } from "../src/core/name-command.js";
import { heartbeatPath, registryPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession } from "../src/core/types.js";
import { managedSession, overrideEnv, fakeBin, loggingTmux, pathWith } from "./helpers.js";

const row = (overrides: Partial<ManagedSession> = {}) =>
  managedSession("source-session", { title: "source", cwd: "/tmp/project", tmuxSession: "pi-agent-hub-source", status: "waiting", piSessionId: "pi-1", ...overrides });

/** A temp Hub dir and a stub tmux that logs every call; the live Hub and the default tmux server are never reached. */
async function isolated(fn: (env: { root: string; log: string; commands(): Promise<string> }) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-target-"));
  const log = join(root, "tmux.log");
  const bin = await fakeBin(root, { tmux: loggingTmux(log, LISTED) });
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: join(root, "hub"), PATH: pathWith(bin) });
  try {
    await fn({ root, log, commands: () => readFile(log, "utf8").catch(() => "") });
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
}

/** The stub server's sessions, as Hub's `list-sessions` format prints them. */
const LISTED = `[ "$1" = "list-sessions" ] && printf '%s\\t\\t\\n' pi-agent-hub-source pi-agent-hub-child pi-agent-hub-longer\n`;

const seed = (sessions: ManagedSession[]) => updateRegistry(() => ({ version: 1, sessions }));

test("restart and fresh restart with a mismatched expected Pi id or a starting row stop and launch nothing", async () => {
  await isolated(async ({ commands }) => {
    await seed([row()]);
    for (const restart of [restartManagedSession, restartManagedSessionFresh]) {
      await assert.rejects(restart("source-session", { piSessionId: "pi-old" }), /Session changed; reload the page/);
      // An id prefix is never the exact row.
      await assert.rejects(restart("source", { piSessionId: "pi-1" }), /Session changed; reload the page/);
    }
    await seed([row({ status: "starting" })]);
    for (const restart of [restartManagedSession, restartManagedSessionFresh]) {
      await assert.rejects(restart("source-session", { piSessionId: "pi-1" }), /Session is starting; try again in a minute/);
    }
    assert.equal(await commands(), "");
    assert.deepEqual((await loadRegistry()).sessions.map((item) => [item.status, item.piSessionId]), [["starting", "pi-1"]]);
  });
});

test("restart with the expected Pi id stops and launches as before", async () => {
  await isolated(async ({ commands }) => {
    await seed([row()]);
    await restartManagedSession("source-session", { piSessionId: "pi-1" });
    assert.match(await commands(), /kill-session -t =pi-agent-hub-source/);
  });
});

test("restart refuses a subagent row under the expected guard", async () => {
  await isolated(async ({ commands }) => {
    await seed([row({ kind: "subagent", parentId: "parent" })]);
    await assert.rejects(restartManagedSession("source-session", { piSessionId: "pi-1" }), /Session changed; reload the page/);
    assert.equal(await commands(), "");
  });
});

test("fork with a mismatched expected Pi id launches nothing and registers no fork", async () => {
  await isolated(async ({ root, commands }) => {
    const history = join(root, "saved.jsonl");
    await writeFile(history, "{}\n", "utf8");
    await seed([row({ sessionFile: history })]);
    await assert.rejects(forkManagedSession("source-session", { expected: { piSessionId: "pi-old" } }), /Session changed; reload the page/);
    await assert.rejects(forkManagedSession("source", { expected: { piSessionId: "pi-1" } }), /Session changed; reload the page/);
    assert.equal(await commands(), "");
    assert.equal((await loadRegistry()).sessions.length, 1);
  });
});

test("fork calls started once, after the tmux session exists and before the status bar and the compaction wait", async () => {
  await isolated(async ({ root, log, commands }) => {
    const history = join(root, "saved.jsonl");
    await writeFile(history, "{}\n", "utf8");
    await seed([row({ sessionFile: history })]);
    const seen: { id: string; log: string }[] = [];
    const fork = forkManagedSession("source-session", {
      compact: true, expected: { piSessionId: "pi-1" },
      // Read synchronously: the log as it stands at the call, before the fork goes on.
      started: (record) => { seen.push({ id: record.id, log: readFileSync(log, "utf8") }); },
    });
    // The compaction never reports here, so the fork waits; `started` has already been called.
    // Registry writes fsync, so under a loaded suite the launch can take well over a fixed window: wait for `started`.
    const outcome = fork.then(() => "done", () => "failed");
    for (let i = 0; i < 200 && seen.length === 0; i += 1) await new Promise((resolve) => setTimeout(resolve, 25));
    const settled = await Promise.race([outcome, new Promise((resolve) => setTimeout(() => resolve("waiting"), 300))]);
    assert.equal(settled, "waiting");
    assert.equal(seen.length, 1);
    assert.match(seen[0]!.log, /new-session/);
    assert.doesNotMatch(seen[0]!.log, /^set-option/m);
    assert.equal((await loadRegistry()).sessions.some((item) => item.id === seen[0]!.id), true);
    const attemptId = (await commands()).match(/PI_AGENT_HUB_FORK_COMPACT='([^']+)'/)?.[1];
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath(seen[0]!.id), JSON.stringify({
      managedSessionId: seen[0]!.id, cwd: "/tmp/project", state: "error", stateSince: 1, updatedAt: Date.now(), message: "compaction failed", operation: { kind: "fork-compact", phase: "error", id: attemptId },
    }), "utf8");
    await assert.rejects(fork, /compaction failed/);
    assert.equal(seen.length, 1);
  });
});

test("delete with a mismatched expected Pi id, an id prefix or a starting row kills and removes nothing", async () => {
  await isolated(async ({ root, commands }) => {
    const env = { PI_AGENT_HUB_DIR: join(root, "hub") };
    const child = row({ id: "child", kind: "subagent", parentId: "source-session", tmuxSession: "pi-agent-hub-child", piSessionId: "pi-child" });
    await seed([row(), child]);
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("source-session", env), "{}", "utf8");
    await assert.rejects(deleteManagedSession("source-session", { expected: { piSessionId: "pi-old" } }), /Session changed; reload the page/);
    await assert.rejects(deleteManagedSession("source", { expected: { piSessionId: "pi-1" } }), /Session changed; reload the page/);
    await assert.rejects(deleteManagedSession("child", { expected: { piSessionId: "pi-child" } }), /Session changed; reload the page/);
    await seed([row({ status: "starting" }), child]);
    await assert.rejects(deleteManagedSession("source-session", { expected: { piSessionId: "pi-1" } }), /Session is starting/);
    assert.equal(await commands(), "");
    assert.equal((await loadRegistry(registryPath(env))).sessions.length, 2);
    assert.equal(await readFile(heartbeatPath("source-session", env), "utf8"), "{}");
  });
});

test("delete with the expected Pi id removes the session and its subagents as before", async () => {
  await isolated(async ({ commands }) => {
    await seed([row(), row({ id: "child", kind: "subagent", parentId: "source-session", tmuxSession: "pi-agent-hub-child" })]);
    assert.deepEqual(await deleteManagedSession("source-session", { expected: { piSessionId: "pi-1" } }), { id: "source-session", title: "source" });
    assert.deepEqual((await loadRegistry()).sessions, []);
    const log = await commands();
    assert.match(log, /kill-session -t =pi-agent-hub-source/);
    assert.match(log, /kill-session -t =pi-agent-hub-child/);
  });
});

test("a guarded delete removes no row or file when the row is replaced or starting while it stops the session", async () => {
  for (const change of ["replace", "starting"] as const) await isolated(async ({ root }) => {
    const env = { PI_AGENT_HUB_DIR: join(root, "hub") };
    await seed([row(), row({ id: "child", kind: "subagent", parentId: "source-session", tmuxSession: "pi-agent-hub-child" })]);
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("source-session", env), "{}", "utf8");
    // The stub's kill takes a moment; another Hub starts a new conversation on the row meanwhile, after delete's first check.
    const marker = join(root, "killed");
    await writeFile(join(root, "bin", "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(root, "tmux.log"))}\nif [ "$1" = "kill-session" ]; then touch ${JSON.stringify(marker)}; sleep 0.3; fi\n${LISTED}exit 0\n`, "utf8");
    const watcher = (async () => {
      for (let poll = 0; poll < 400; poll += 1) {
        if (await readFile(marker).then(() => true, () => false)) {
          await updateRegistry((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === "source-session" ? { ...item, ...(change === "replace" ? { piSessionId: "pi-2" } : { status: "starting" as const }) } : item) }), registryPath(env));
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })();
    await assert.rejects(deleteManagedSession("source-session", { expected: { piSessionId: "pi-1" } }), change === "replace" ? /Session changed; reload the page/ : /Session is starting/);
    await watcher;
    assert.deepEqual((await loadRegistry(registryPath(env))).sessions.map((item) => item.id), ["source-session", "child"], change);
    assert.equal(await readFile(heartbeatPath("source-session", env), "utf8"), "{}");
  });
});

test("a guarded delete kills nothing when the row is replaced while it lists the tmux sessions", async () => {
  await isolated(async ({ root, commands }) => {
    await seed([row(), row({ id: "child", kind: "subagent", parentId: "source-session", tmuxSession: "pi-agent-hub-child" })]);
    const listing = join(root, "listing");
    const go = join(root, "go");
    // The stub's list waits until another Hub has replaced the conversation.
    await writeFile(join(root, "bin", "tmux"), `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(root, "tmux.log"))}\nif [ "$1" = "list-sessions" ]; then touch ${JSON.stringify(listing)}; while [ ! -f ${JSON.stringify(go)} ]; do sleep 0.02; done; fi\n${LISTED}exit 0\n`, "utf8");
    const deleting = assert.rejects(deleteManagedSession("source-session", { expected: { piSessionId: "pi-1" } }), /Session changed; reload the page/);
    while (!await readFile(listing).then(() => true, () => false)) await new Promise((resolve) => setTimeout(resolve, 5));
    await updateRegistry((current) => ({ ...current, sessions: current.sessions.map((item) => item.id === "source-session" ? { ...item, piSessionId: "pi-2" } : item) }));
    await writeFile(go, "", "utf8");
    await deleting;
    assert.doesNotMatch(await commands(), /kill-session/);
    assert.equal((await loadRegistry()).sessions.length, 2);
  });
});

test("rename with a mismatched expected Pi id refuses and publishes no name command", async () => {
  await isolated(async ({ root }) => {
    await seed([row()]);
    await mkdir(join(root, "hub", "heartbeats"), { recursive: true });
    await writeFile(heartbeatPath("source-session"), JSON.stringify({
      managedSessionId: "source-session", piSessionId: "pi-2", piSessionName: "source", cwd: "/tmp/project", state: "waiting", stateSince: 1, updatedAt: Date.now(),
    }), "utf8");
    await assert.rejects(renameManagedSession("source-session", "Better", { piSessionId: "pi-1" }), /Session changed; reload the page/);
    await assert.rejects(readFile(nameCommandPath("source-session"), "utf8"), /ENOENT/);
  });
});

test("moveSessionToGroup with a stale expected target changes nothing; without it, as before", async () => {
  await isolated(async () => {
    await seed([row(), row({ id: "child", kind: "subagent", parentId: "source-session", tmuxSession: "pi-agent-hub-child" })]);
    const controller = new SessionsController(undefined, async () => "present");
    await controller.refresh();
    await assert.rejects(controller.moveSessionToGroup("source-session", "ui", Date.now(), { piSessionId: "pi-old", strict: true }), /session conversation changed; move cancelled/);
    await assert.rejects(controller.moveSessionToGroup("child", "ui", Date.now(), { piSessionId: "pi-1", strict: true }), /subagent rows follow their parent/);
    await assert.rejects(controller.moveSessionToGroup("gone", "ui", Date.now(), { piSessionId: "pi-1", strict: true }), /no longer available/);
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.group), ["default", "default"]);
    const change = await controller.moveSessionToGroup("source-session", "ui", Date.now(), { piSessionId: "pi-1", strict: true });
    assert.deepEqual(change.after.map((item) => item.group), ["ui", "ui"]);
    await controller.moveSessionToGroup("source-session", "beta");
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.group), ["beta", "beta"]);
  });
});

test("a guarded call acts on the exact row, never an earlier row whose id merely starts with it", async () => {
  await isolated(async ({ commands }) => {
    // The longer id comes first, where a prefix lookup would find it.
    const longer = row({ id: "source-session-2", tmuxSession: "pi-agent-hub-longer", piSessionId: "pi-other" });
    await seed([longer, row()]);
    await restartManagedSession("source-session", { piSessionId: "pi-1" });
    await seed([longer, row()]);
    await restartManagedSessionFresh("source-session", { piSessionId: "pi-1" });
    assert.equal((await loadRegistry()).sessions[0]!.piSessionId, "pi-other", "the longer row is untouched");
    assert.doesNotMatch(await commands(), /pi-agent-hub-longer/);
    await seed([longer, row()]);
    assert.deepEqual(await deleteManagedSession("source-session", { expected: { piSessionId: "pi-1" } }), { id: "source-session", title: "source" });
    assert.deepEqual((await loadRegistry()).sessions.map((item) => item.id), ["source-session-2"]);
    assert.doesNotMatch(await commands(), /kill-session -t =pi-agent-hub-longer/);
  });
});

test("a guarded restart launches no Pi for a row replaced or deleted between its stop and its start", async () => {
  for (const change of ["replace", "delete"] as const) {
    await isolated(async ({ root, commands }) => {
      await seed([row()]);
      // The stub's kill takes a moment; another process changes the row meanwhile, after the restart's first check.
      const bin = join(root, "bin", "tmux");
      const marker = join(root, "killed");
      await writeFile(bin, `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(root, "tmux.log"))}\nif [ "$1" = "kill-session" ]; then touch ${JSON.stringify(marker)}; sleep 0.3; fi\n[ "$1" = "has-session" ] && [ ! -f ${JSON.stringify(marker)} ] && exit 0\n[ "$1" = "has-session" ] && exit 1\nexit 0\n`, "utf8");
      const registry = join(root, "hub", "registry.json");
      const watcher = (async () => {
        for (let poll = 0; poll < 400; poll += 1) {
          if (await readFile(marker).then(() => true, () => false)) {
            await updateRegistry((current) => ({ ...current, sessions: change === "delete" ? [] : current.sessions.map((item) => ({ ...item, piSessionId: "pi-2" })) }), registry);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
      })();
      await assert.rejects(restartManagedSession("source-session", { piSessionId: "pi-1" }), /Session changed; reload the page/);
      await watcher;
      assert.doesNotMatch(await commands(), /new-session/, change);
    });
  }
});

test("a guarded fresh restart starts a new conversation even when a late heartbeat restored the old file", async () => {
  await isolated(async ({ root, commands }) => {
    const old = join(root, "old.jsonl");
    await seed([row({ sessionFile: old })]);
    const bin = join(root, "bin", "tmux");
    const marker = join(root, "killed");
    // After the kill, the old Pi's shutdown heartbeat puts its file back on the row (as a refresh would), keeping no Pi id.
    await writeFile(bin, `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(root, "tmux.log"))}\nif [ "$1" = "kill-session" ]; then touch ${JSON.stringify(marker)}; fi\n[ "$1" = "has-session" ] && [ ! -f ${JSON.stringify(marker)} ] && exit 0\n[ "$1" = "has-session" ] && exit 1\nexit 0\n`, "utf8");
    const registry = join(root, "hub", "registry.json");
    const restart = restartManagedSessionFresh("source-session", { piSessionId: "pi-1" });
    for (let poll = 0; poll < 400; poll += 1) {
      const current = (await loadRegistry(registry)).sessions[0];
      if (current?.status === "starting" && current.piSessionId === undefined) {
        await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((item) => ({ ...item, sessionFile: old })) }), registry);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    await restart;
    assert.match(await commands(), /new-session/);
    assert.doesNotMatch(await commands(), /--session/);
  });
});

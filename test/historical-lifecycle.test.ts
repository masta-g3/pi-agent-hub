import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { link, mkdir, readFile, readdir, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import test from "node:test";
import { createHistoricalFork, forkManagedSession, restartManagedSession, restartManagedSessionFresh, startManagedSession, type HistoricalForkInput } from "../src/app/session-lifecycle.js";
import { FORK_DELIVERY_ENV, PRIMARY_CWD_ENV } from "../src/core/names.js";
import { historicalForks, historicalForkSource, loadRegistry, updateRegistry } from "../src/core/registry.js";
import { interactionSocketPath } from "../src/core/session-interaction.js";
import { fakeBin, loggingTmux, managedSession, pathWith, withEnv, withTempHubDir } from "./helpers.js";

async function fixture(run: (context: { input: HistoricalForkInput; root: string; file: string; stage: string; log: string; requests: string[] }) => Promise<void>,
  publish: (file: string, stage: string) => Promise<"lost" | "ok" | "rejected">) {
  await withTempHubDir("hist-", async root => {
    const log = join(root, "tmux.log");
    const bin = await fakeBin(root, { tmux: loggingTmux(log, `case "$1" in has-session) exit 1;; new-session) [ "$FAIL_LAUNCH" = yes ] && exit 1;; set-option) [ "$FAIL_LAUNCH" = chrome ] && exit 1;; esac\n`) });
    const source = managedSession("source", { cwd: root, title: "Project", status: "running", piSessionId: randomUUID(), sessionFile: join(root, "original.jsonl"), additionalCwds: [bin] });
    const input = { source: { managedId: source.id, piSessionId: source.piSessionId!, instanceId: randomUUID() },
      selection: { branchId: randomUUID(), entryId: "abc12345", forkToken: "a".repeat(64) }, submissionId: randomUUID(), text: "sensitive replacement" };
    await writeFile(source.sessionFile!, "source");
    await updateRegistry(() => ({ version: 1, sessions: [source, managedSession("other", { title: "Fork · Project" })] }));
    const stage = join(root, "private");
    await writeFile(stage, "verified candidate");
    const identity = await stat(stage, { bigint: true });
    const piSessionId = randomUUID();
    const file = join(root, `date_${piSessionId}.jsonl`);
    const preparation = { piSessionId, file, handle: randomUUID(), device: String(identity.dev), inode: String(identity.ino), boundary: "1:" + "b".repeat(64) };
    const requests: string[] = [];
    await mkdir(join(root, "interactions"));
    const server = createServer(socket => socket.once("data", async frame => {
      const { id, kind } = JSON.parse(frame.toString());
      requests.push(kind);
      const outcome = kind === "publish-fork" ? await publish(file, stage) : "ok";
      if (outcome === "lost") return socket.destroy();
      const result = kind === "prepare-fork" ? preparation : { accepted: true };
      socket.end(JSON.stringify({ version: 1, id, ...input.source, ok: outcome === "ok", error: "publication refused", result }) + "\n");
    }));
    server.listen(interactionSocketPath(source.id));
    await once(server, "listening");
    try {
      await withEnv({ PATH: pathWith(bin), FAIL_LAUNCH: "yes" }, () => run({ input, root, file, stage, log, requests }));
    } finally { server.close(); }
  });
}

test("a failed launch retains the exact saved fork, not the draft; duplicate submissions never launch again", async () => {
  await fixture(async ({ input, file, root, log, requests }) => {
    const before = (await loadRegistry()).sessions[0];
    const result = await createHistoricalFork(input);
    assert.equal(result.status, "saved-not-sent", JSON.stringify(result));
    const registry = await loadRegistry();
    const child = registry.sessions[2]!;
    assert.deepEqual(registry.sessions[0], before);
    assert.equal(child.id, result.forkId);
    assert.equal(child.sessionFile, file);
    assert.equal(child.status, "stopped");
    assert.equal(child.pendingFork, undefined);
    assert.equal(child.title, "Fork · Project · 2");
    assert.deepEqual(child.forkOrigin, { sourceId: "source", sourcePiSessionId: input.source.piSessionId, entryId: input.selection.entryId, piSessionId: child.piSessionId, submissionId: input.submissionId });
    assert.equal(child.group, before!.group);
    assert.deepEqual(historicalForkSource(registry, child.id), before);
    for (const index of [0, 2]) {
      const replaced = structuredClone(registry);
      replaced.sessions[index]!.piSessionId = randomUUID();
      assert.equal(historicalForkSource(replaced, child.id), undefined);
      replaced.sessions.splice(index, 1);
      assert.equal(historicalForkSource(replaced, child.id), undefined);
    }
    assert.equal(await readlink(join(child.workspaceCwd!, ".pi")), join(root, ".pi"));
    const calls = await readFile(log, "utf8");
    for (const value of ["--session", file, "--name", child.title, child.workspaceCwd!, `${PRIMARY_CWD_ENV}='${root}'`, `${FORK_DELIVERY_ENV}=`]) assert.ok(calls.includes(value), value);
    assert.doesNotMatch(calls, /--fork|FORK_COMPACT|kill-session/);
    assert.ok(!(calls + JSON.stringify(registry)).includes(input.text));
    const previous = requests.slice();
    for (const text of [input.text, "different"]) assert.notEqual((await createHistoricalFork({ ...input, text })).status, "accepted");
    assert.deepEqual(requests, previous);
    assert.equal(await readFile(log, "utf8"), calls);
    await withEnv({ FAIL_LAUNCH: undefined }, () => restartManagedSession(child.id));
    assert.equal((await readFile(log, "utf8")).split(FORK_DELIVERY_ENV).length, 2);
    await rm(file);
    await writeFile(file, "unrelated conversation");
    await assert.rejects(restartManagedSession(child.id), /missing|saved|changed|invalid/i);
    await writeFile(file, "");
    await assert.rejects(startManagedSession(child.id), /missing|saved|invalid/i);
    await rm(file);
    await assert.rejects(startManagedSession(child.id), /missing|saved|ENOENT/i);
    assert.equal((await readFile(log, "utf8")).match(/new-session/g)?.length, 2);
  }, async (file, stage) => { await link(stage, file); return "ok"; });
});

test("an active reservation blocks Resume, fresh start, forks and duplicates despite stopped status; a lost publish reply keeps the linked file", async () => {
  let input: HistoricalForkInput;
  await fixture(async context => {
    input = context.input;
    const result = await createHistoricalFork(input);
    assert.equal(result.status, "saved-not-sent", JSON.stringify(result));
    const rows = (await loadRegistry()).sessions;
    assert.equal(rows.length, 3);
    assert.equal(rows[2]?.sessionFile, context.file);
    assert.equal(rows[2]?.pendingFork, undefined);
    assert.equal(context.requests.filter(kind => kind === "publish-fork").length, 1);
  }, async (file, stage) => {
    const registry = await updateRegistry(latest => { latest.sessions[2]!.status = "stopped"; });
    const child = registry.sessions[2]!;
    assert.equal(child.sessionFile, undefined);
    assert.equal(child.pendingFork?.file, file);
    for (const action of [startManagedSession, restartManagedSession, restartManagedSessionFresh, forkManagedSession]) await assert.rejects(action(child.id), /pending|progress|publishing/i);
    assert.equal((await createHistoricalFork(input)).status, "refused");
    await link(stage, file);
    return "lost";
  });
});

test("a symlink to the candidate is not publication; cancel only the reservation and its workspace", async () => {
  await fixture(async ({ input, root, file, stage, log }) => {
    assert.equal((await createHistoricalFork(input)).status, "refused");
    assert.equal((await loadRegistry()).sessions.length, 2);
    assert.equal(await readlink(file), stage);
    assert.deepEqual(await readdir(join(root, "workspaces")), []);
    await assert.rejects(readFile(log), /ENOENT/);
  }, async (file, stage) => { await symlink(stage, file); return "rejected"; });
});

test("a changed source after publication prevents launch, not recovery", async () => {
  await fixture(async ({ input, log, file }) => {
    assert.equal((await createHistoricalFork(input)).status, "saved-not-sent");
    assert.equal((await loadRegistry()).sessions[2]?.sessionFile, file);
    await assert.rejects(readFile(log), /ENOENT/);
  }, async (file, stage) => {
    await link(stage, file);
    await updateRegistry(latest => { latest.sessions[0]!.piSessionId = randomUUID(); });
    return "ok";
  });
});

test("invalid drafts, stale sources, worktrees, stopped rows and subagents never prepare a candidate", async () => {
  await fixture(async ({ input, requests }) => {
    for (const patch of [{ text: "  " }, { submissionId: "bad" }, { selection: { ...input.selection, forkToken: "bad" } }, { source: { ...input.source, managedId: "sour" } }]) {
      assert.equal((await createHistoricalFork({ ...input, ...patch })).status, "refused");
    }
    const original = (await loadRegistry()).sessions[0]!;
    for (const patch of [{ piSessionId: randomUUID() }, { status: "stopped" as const }, { kind: "subagent" as const },
      { worktreeOwnedByHub: true, worktreePath: original.cwd, worktreeRepoRoot: original.cwd, worktreeBranch: "work", worktreeBaseBranch: "main" }]) {
      await updateRegistry(latest => { latest.sessions[0] = { ...original, ...patch }; });
      assert.equal((await createHistoricalFork(input)).status, "refused");
    }
    assert.deepEqual(requests, []);
    assert.equal((await loadRegistry()).sessions.length, 2);
  }, async () => { throw new Error("unexpected publish"); });
});

test("Resume reconciles an abandoned linked fork without reissuing the initial delivery token", async () => {
  await fixture(async ({ input, file, stage, log }) => {
    const info = await stat(stage, { bigint: true });
    const piSessionId = randomUUID();
    const row = managedSession("abandoned", {
      status: "stopped", cwd: process.env.PI_AGENT_HUB_DIR!,
      pendingFork: { file, piSessionId, device: String(info.dev), inode: String(info.ino), ownerPid: 2147483647 },
      forkOrigin: { sourceId: input.source.managedId, sourcePiSessionId: input.source.piSessionId, entryId: input.selection.entryId, piSessionId, submissionId: input.submissionId },
    });
    await updateRegistry(latest => { latest.sessions.push(row); });
    await link(stage, file);
    await withEnv({ FAIL_LAUNCH: undefined }, () => restartManagedSession(row.id));
    const child = (await loadRegistry()).sessions[2]!;
    assert.equal(child.pendingFork, undefined);
    assert.equal(child.sessionFile, file);
    assert.equal(child.piSessionId, piSessionId);
    const calls = await readFile(log, "utf8");
    assert.ok(calls.includes(file));
    assert.ok(!calls.includes(FORK_DELIVERY_ENV));
  }, async () => { throw new Error("unexpected publish"); });
});

test("a failed registry finalization cannot strand a linked fork behind a long-lived owner", async () => {
  await fixture(async ({ file, stage, input }) => {
    const info = await stat(stage, { bigint: true });
    const piSessionId = randomUUID();
    const row = managedSession("expired", {
      status: "stopped", cwd: process.env.PI_AGENT_HUB_DIR!, createdAt: Date.now() - 60_000,
      pendingFork: { file, piSessionId, device: String(info.dev), inode: String(info.ino), ownerPid: process.pid },
      forkOrigin: { sourceId: input.source.managedId, sourcePiSessionId: input.source.piSessionId, entryId: input.selection.entryId, piSessionId, submissionId: input.submissionId },
    });
    await updateRegistry(latest => { latest.sessions.push(row); });
    await link(stage, file);
    assert.deepEqual(await createHistoricalFork(input), { status: "saved-not-sent", forkId: row.id });
    assert.equal((await loadRegistry()).sessions[2]?.sessionFile, file);
  }, async () => { throw new Error("unexpected publish"); });
});

test("chrome failure keeps the launched fork and reports its ID without killing tmux", async () => {
  await fixture(async ({ input, file, log }) => {
    await withEnv({ FAIL_LAUNCH: "chrome" }, async () => {
      const result = await createHistoricalFork(input);
      assert.equal(result.status, "saved-not-sent");
      const child = (await loadRegistry()).sessions[2]!;
      assert.equal(child.id, result.forkId);
      assert.equal(child.sessionFile, file);
      const calls = await readFile(log, "utf8");
      assert.match(calls, /set-option/);
      assert.doesNotMatch(calls, /kill-session/);
    });
  }, async (file, stage) => { await link(stage, file); return "ok"; });
});

test("simultaneous submissions reserve only one row and workspace, even with different edits", async () => {
  await fixture(async ({ input, root, requests, log }) => {
    const results = await Promise.all([input, { ...input, text: "different edit" }].map(createHistoricalFork));
    assert.equal(results.filter(result => result.status === "saved-not-sent").length, 1);
    assert.equal(requests.filter(kind => kind === "publish-fork").length, 1);
    const registry = await loadRegistry();
    assert.equal(registry.sessions.length, 3);
    assert.deepEqual(await readdir(join(root, "workspaces")), [registry.sessions[2]!.id]);
    assert.equal((await readFile(log, "utf8")).match(/new-session/g)?.length, 1);
  }, async (file, stage) => { await link(stage, file); return "ok"; });
});

test("an empty published file cannot turn into a fresh session on recovery", async () => {
  await fixture(async ({ input, log }) => {
    const result = await createHistoricalFork(input);
    assert.equal(result.status, "saved-not-sent");
    await assert.rejects(startManagedSession(result.forkId), /missing|changed|empty/i);
    assert.ok((await loadRegistry()).sessions[2]?.pendingFork);
    await assert.rejects(readFile(log), /ENOENT/);
  }, async (file, stage) => { await link(stage, file); await writeFile(file, ""); return "lost"; });
});

test("a confirmed publication with a missing destination stays unresolved on Resume", async () => {
  await fixture(async ({ input, log }) => {
    const result = await createHistoricalFork(input);
    assert.equal(result.status, "saved-not-sent");
    await assert.rejects(startManagedSession(result.forkId), /missing|changed/i);
    assert.ok((await loadRegistry()).sessions[2]?.pendingFork);
    await assert.rejects(readFile(log), /ENOENT/);
  }, async () => "ok");
});

test("an original lists only the exact sessions made from its messages, oldest first", () => {
  const origin = (id: string, sourceId = "src") => ({ sourceId, sourcePiSessionId: `pi-${sourceId}`, entryId: "e", piSessionId: `pi-${id}`, submissionId: `s-${id}` });
  const fork = (id: string, createdAt: number, values: Parameters<typeof managedSession>[1] = {}) => managedSession(id, { piSessionId: `pi-${id}`, createdAt, forkOrigin: origin(id), ...values });
  const source = managedSession("src", { piSessionId: "pi-src" });
  const rows = [
    fork("late", 9, { status: "stopped" }), fork("b", 5), fork("a", 5, { bucket: "archived" }), source,
    fork("reserved", 1, { piSessionId: undefined, pendingFork: { file: "/f", piSessionId: "pi-reserved", device: "1", inode: "1" } }),
    fork("replaced", 2, { piSessionId: "pi-other" }),
    fork("child", 3, { kind: "subagent" }),
    fork("grandchild", 4, { forkOrigin: origin("grandchild", "b") }),
    managedSession("whole", { piSessionId: "pi-whole", createdAt: 1 }),
  ];
  const ids = (sessions: typeof rows, id: string) => historicalForks({ sessions }, id).map((row) => row.id);
  assert.deepEqual(ids(rows, "src"), ["a", "b", "late"]);
  assert.deepEqual(ids(rows, "b"), ["grandchild"]);
  for (const id of ["late", "whole", "gone"]) assert.deepEqual(ids(rows, id), []);
  assert.deepEqual(ids(rows.map((row) => row.id === "src" ? { ...row, piSessionId: "pi-new" } : row), "src"), []);
  assert.deepEqual(ids(rows.filter((row) => row.id !== "src"), "src"), []);
  assert.deepEqual(ids(rows.filter((row) => row.id !== "a"), "src"), ["b", "late"]);
});

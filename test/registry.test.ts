import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { loadStore, writeJsonAtomic } from "../src/core/atomic-json.js";
import { createSessionRecord, loadRegistry, normalizeGroup, removeSession, renameGroup, updateRegistry } from "../src/core/registry.js";
import { nextUpdatedAt } from "../src/core/session-version.js";

async function tempPath(name: string) {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-"));
  return join(dir, name);
}

test("load missing registry returns empty v1 registry", async () => {
  const path = await tempPath("registry.json");
  assert.deepEqual(await loadRegistry(path), { version: 1, sessions: [] });
});

test("atomic JSON write/read round trip", async () => {
  const path = await tempPath("state.json");
  await writeJsonAtomic(path, { ok: true });
  assert.equal(await readFile(path, "utf8"), "{\n  \"ok\": true\n}\n");
});

test("concurrent atomic writes keep valid JSON", async () => {
  const path = await tempPath("state.json");
  const originalNow = Date.now;
  Date.now = () => 1;
  try {
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeJsonAtomic(path, { value: i })));
  } finally {
    Date.now = originalNow;
  }
  const state = JSON.parse(await readFile(path, "utf8"));
  assert.equal(typeof state.value, "number");
});

test("registry update/load round trip", async () => {
  const path = await tempPath("registry.json");
  const session = createSessionRecord({ cwd: "/tmp/project", group: "work", now: 10 });
  assert.equal(session.title, "New · project");
  await updateRegistry(() => ({ version: 1, sessions: [session] }), path);
  assert.deepEqual(await loadRegistry(path), { version: 1, sessions: [session] });
});

test("unchanged registry updates do not rewrite the file", async () => {
  const path = await tempPath("registry.json");
  const original = '{"version":1,"sessions":[]}\n';
  await writeFile(path, original, "utf8");

  await updateRegistry((latest) => latest, path);

  assert.equal(await readFile(path, "utf8"), original);
});

test("changed registry updates still rewrite the file", async () => {
  const path = await tempPath("registry.json");
  const original = '{"version":1,"sessions":[]}\n';
  await writeFile(path, original, "utf8");
  const session = createSessionRecord({ cwd: "/tmp/project", now: 10 });

  await updateRegistry((latest) => ({ ...latest, sessions: [session] }), path);

  assert.notEqual(await readFile(path, "utf8"), original);
});

test("concurrent registry updates preserve both transformations", async () => {
  const path = await tempPath("registry.json");
  const a = createSessionRecord({ cwd: "/tmp/a", now: 1 });
  const b = createSessionRecord({ cwd: "/tmp/b", now: 1 });

  const [first, second] = await Promise.all([
    updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, a] }), path),
    updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, b] }), path),
  ]);

  assert.deepEqual(new Set((await loadRegistry(path)).sessions.map((item) => item.id)), new Set([a.id, b.id]));
  assert.deepEqual(new Set([first.sessions.length, second.sessions.length]), new Set([1, 2]));
});

test("a no-op registry update does not erase a concurrent change", async () => {
  const path = await tempPath("registry.json");
  const session = createSessionRecord({ cwd: "/tmp/project", now: 1 });
  await updateRegistry(() => ({ version: 1, sessions: [] }), path);

  await Promise.all([
    updateRegistry((latest) => latest, path),
    updateRegistry((latest) => ({ ...latest, sessions: [session] }), path),
  ]);

  assert.deepEqual((await loadRegistry(path)).sessions, [session]);
});

test("group rename only affects matching sessions", () => {
  const a = createSessionRecord({ cwd: "/tmp/a", group: "old", now: 1 });
  const b = createSessionRecord({ cwd: "/tmp/b", group: "other", now: 1 });
  const renamed = renameGroup({ version: 1, sessions: [a, b] }, "old", "new");
  assert.equal(renamed.sessions[0]?.group, "new");
  assert.equal(renamed.sessions[1]?.group, "other");
  assert.equal(renameGroup({ version: 1, sessions: [a, b] }, "old", "old").sessions[0], a);
});

test("removeSession removes only the matching session", () => {
  const a = createSessionRecord({ cwd: "/tmp/a", group: "work", now: 1 });
  const b = createSessionRecord({ cwd: "/tmp/b", group: "work", now: 1 });
  const result = removeSession({ version: 1, sessions: [a, b] }, a.id);
  assert.equal(result.removed.id, a.id);
  assert.deepEqual(result.registry.sessions, [b]);
});

test("removeSession rejects unknown ids", () => {
  const a = createSessionRecord({ cwd: "/tmp/a", group: "work", now: 1 });
  assert.throws(() => removeSession({ version: 1, sessions: [a] }, "missing"), /Unknown session: missing/);
});

test("updatedAt advances when requested times are equal", () => {
  assert.equal(nextUpdatedAt(10, 10), 11);
  assert.equal(nextUpdatedAt(10, 12), 12);
});

test("group names are flat labels", () => {
  assert.throws(() => normalizeGroup("work/api"), /flat labels/);
});

/** The pi-tmux-subagents registry writer: a bare mkdir lock, read-modify-write, rm -r. */
async function siblingMirror(path: string, id: string): Promise<void> {
  const lockDir = join(dirname(path), "registry.lock");
  const started = Date.now();
  while (true) {
    try {
      await mkdir(lockDir);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (Date.now() - started > 20_000) throw new Error(`sibling timed out: ${lockDir}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    let registry = { version: 1, sessions: [] as unknown[] };
    try { registry = JSON.parse(await readFile(path, "utf8")); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    registry.sessions.push({ ...createSessionRecord({ cwd: "/tmp/child", now: 1 }), id, kind: "subagent" });
    const tmp = `${path}.${process.pid}.${id}.tmp`;
    await writeFile(tmp, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
    await rename(tmp, path);
  } finally {
    await rm(lockDir, { recursive: true, force: true });
  }
}

test("Hub and a pi-tmux-subagents writer lose no registry rows under concurrent writes", async () => {
  const path = await tempPath("registry.json");
  const hubIds = Array.from({ length: 40 }, (_, i) => `hub-${i}`);
  const childIds = Array.from({ length: 40 }, (_, i) => `child-${i}`);
  // Four workers per side keep both protocols contending. The whole run must stay well under the 5 s lock
  // timeout even in a loaded suite, where a synced registry write takes about 20 ms.
  const workers = (ids: string[], write: (id: string) => Promise<unknown>) => Array.from({ length: 4 }, async (_, worker) => {
    for (let i = worker; i < ids.length; i += 4) await write(ids[i]!);
  });
  await Promise.all([
    ...workers(hubIds, (id) => updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, { ...createSessionRecord({ cwd: "/tmp/a", now: 1 }), id }] }), path)),
    ...workers(childIds, (id) => siblingMirror(path, id)),
  ]);
  const ids = new Set((await loadRegistry(path)).sessions.map((session) => session.id));
  for (const id of [...hubIds, ...childIds]) assert.ok(ids.has(id), id);
  assert.equal(ids.size, 80);
});

test("a registry write keeps the replaced registry as registry.json.prev", async () => {
  const path = await tempPath("registry.json");
  const a = createSessionRecord({ cwd: "/tmp/a", now: 1 });
  const b = createSessionRecord({ cwd: "/tmp/b", now: 1 });
  await updateRegistry(() => ({ version: 1, sessions: [a] }), path);
  await assert.rejects(() => readFile(`${path}.prev`, "utf8"), { code: "ENOENT" });
  const first = await readFile(path, "utf8");

  await updateRegistry((latest) => ({ ...latest, sessions: [...latest.sessions, b] }), path);

  assert.equal(await readFile(`${path}.prev`, "utf8"), first);
  assert.deepEqual((await loadRegistry(path)).sessions.map((session) => session.id), [a.id, b.id]);
});

for (const [name, content] of [["empty", ""], ["truncated", '{"version":1,"sessions":[{"id"'], ["null", "null\n"]] as const) {
  test(`a ${name} registry names the file and its previous copy without restoring it`, async () => {
    const path = await tempPath("registry.json");
    await writeFile(path, content, "utf8");
    await writeFile(`${path}.prev`, '{"version":1,"sessions":[]}\n', "utf8");

    const expected = (error: Error) => error.message.includes(path) && error.message.includes(`${path}.prev`);
    await assert.rejects(() => loadRegistry(path), expected);
    await assert.rejects(() => updateRegistry((latest) => latest, path), expected);
    assert.equal(await readFile(path, "utf8"), content);

    const cli = spawnSync(process.execPath, ["dist/cli.js", "list"], { env: { ...process.env, PI_AGENT_HUB_DIR: dirname(path) }, encoding: "utf8" });
    assert.equal(cli.status, 1);
    assert.ok(cli.stderr.includes(path) && cli.stderr.includes(`${path}.prev`), cli.stderr);
  });
}

test("a non-registry store names its file when it cannot be parsed", async () => {
  const path = await tempPath("state.json");
  await writeFile(path, "{", "utf8");
  await assert.rejects(() => loadStore({ path, empty: () => ({}) }), (error: Error) => error.message.includes(path) && !error.message.includes(".prev"));
});

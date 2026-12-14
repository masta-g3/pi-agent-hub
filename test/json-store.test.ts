import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { isErrno, loadStore, readStore, updateStore, withFileLock, withLockDir, writeJsonAtomic, type JsonStore } from "../src/core/atomic-json.js";

interface ListStore {
  version: 1;
  items: string[];
}

async function tempPath(name: string) {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-json-store-"));
  return join(dir, name);
}

function listStore(path: string, parse?: (value: ListStore) => ListStore): JsonStore<ListStore> {
  return { path, empty: () => ({ version: 1, items: [] }), parse };
}

test("loadStore returns empty state when missing and parses existing state", async () => {
  const path = await tempPath("state.json");
  assert.deepEqual(await loadStore(listStore(path)), { version: 1, items: [] });

  await writeJsonAtomic(path, { version: 1, items: ["a"] });
  const loaded = await loadStore(listStore(path, (value) => ({ ...value, items: value.items.map((item) => item.toUpperCase()) })));
  assert.deepEqual(loaded, { version: 1, items: ["A"] });
});

test("loadStore propagates parse errors", async () => {
  const path = await tempPath("state.json");
  await writeJsonAtomic(path, { version: 1, items: [] });

  await assert.rejects(() => loadStore(listStore(path, () => {
    throw new Error("bad store");
  })), /bad store/);
});

test("updateStore persists and returns returned, in-place, and async mutations", async () => {
  const path = await tempPath("state.json");
  const store = listStore(path);

  const replaced = await updateStore(store, (value) => ({ ...value, items: [...value.items, "a"] }));
  assert.deepEqual(replaced.items, ["a"]);

  const inPlace = await updateStore(store, (value) => {
    value.items.push("b");
  });
  assert.deepEqual(inPlace.items, ["a", "b"]);

  const asyncNext = await updateStore(store, async (value) => {
    value.items.push("c");
  });
  assert.deepEqual(asyncNext.items, ["a", "b", "c"]);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { version: 1, items: ["a", "b", "c"] });
});

test("updateStore reuses a basis only when the locked bytes are identical", async () => {
  const path = await tempPath("state.json");
  const store = listStore(path);
  await writeJsonAtomic(path, { version: 1, items: ["a"] });
  const basis = await readStore(store);
  let seen: ListStore | undefined;
  await updateStore(store, (value) => { seen = value; }, basis);
  assert.equal(seen, basis.value);

  // Another process replaces the file between the caller's read and the lock.
  await writeJsonAtomic(path, { version: 1, items: ["a", "external"] });
  const next = await updateStore(store, (value) => { seen = value; return { ...value, items: [...value.items, "mine"] }; }, basis);
  assert.notEqual(seen, basis.value);
  assert.deepEqual(next.items, ["a", "external", "mine"]);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")).items, ["a", "external", "mine"]);

  // A removed file reads as empty under the lock, whatever the basis held.
  await rm(path);
  assert.deepEqual((await updateStore(store, () => {}, basis)).items, []);
});

test("updateStore serializes concurrent writers", async () => {
  const path = await tempPath("state.json");
  const store = listStore(path);

  await Promise.all(Array.from({ length: 10 }, (_, i) => updateStore(store, (value) => {
    value.items.push(String(i));
  })));

  const loaded = await loadStore(store);
  assert.deepEqual(loaded.items.sort(), Array.from({ length: 10 }, (_, i) => String(i)).sort());
});

test("withFileLock waits for an existing lock and times out on a stuck lock", async () => {
  const path = await tempPath("state.json");
  const lockDir = `${path}.lock`;
  await mkdir(lockDir);

  const release = setTimeout(() => {
    void rm(lockDir, { recursive: true, force: true });
  }, 100);
  try {
    assert.equal(await withFileLock(path, async () => "ok", 1000), "ok");
  } finally {
    clearTimeout(release);
  }

  await mkdir(lockDir);
  try {
    await assert.rejects(() => withFileLock(path, async () => "late", 200), /Timed out waiting for file lock/);
  } finally {
    await rm(lockDir, { recursive: true, force: true });
  }
});

test("isErrno detects errno codes safely", () => {
  assert.equal(isErrno(Object.assign(new Error("missing"), { code: "ENOENT" }), "ENOENT"), true);
  assert.equal(isErrno(Object.assign(new Error("exists"), { code: "EEXIST" }), "ENOENT"), false);
  assert.equal(isErrno("ENOENT", "ENOENT"), false);
  assert.equal(isErrno(null, "ENOENT"), false);
});

async function deadPid(): Promise<number> {
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  await new Promise((resolve) => child.on("exit", resolve));
  return child.pid!;
}

test("withLockDir takes over a lock whose owner process is dead", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "state.lock");
  await mkdir(lockDir);
  await writeFile(join(lockDir, `${await deadPid()}.${randomUUID()}.owner`), "");

  assert.equal(await withLockDir(lockDir, async () => "ok", 200), "ok");
  await assert.rejects(() => stat(lockDir), { code: "ENOENT" });
});

test("withLockDir never takes over an ownerless lock, however old, and names it on timeout", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "registry.lock");
  await mkdir(lockDir);
  const old = new Date(Date.now() - 24 * 60 * 60 * 1000);
  await utimes(lockDir, old, old);

  await assert.rejects(() => withLockDir(lockDir, async () => "late", 150), (error: Error) => error.message.includes(lockDir) && /no owner recorded/.test(error.message));
  assert.equal((await stat(lockDir)).isDirectory(), true);
});

test("withLockDir respects a lock held by a live process", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "state.lock");
  await mkdir(lockDir);
  const owner = join(lockDir, `${process.pid}.${randomUUID()}.owner`);
  await writeFile(owner, "");

  await assert.rejects(() => withLockDir(lockDir, async () => "late", 150), new RegExp(`${lockDir}.*held by process ${process.pid}`));
  assert.equal((await stat(owner)).isFile(), true);
});

test("contenders recovering one dead lock never share the critical section", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "state.lock");
  await mkdir(lockDir);
  await writeFile(join(lockDir, `${await deadPid()}.${randomUUID()}.owner`), "");

  let inside = 0;
  let most = 0;
  await Promise.all(Array.from({ length: 20 }, () => withLockDir(lockDir, async () => {
    inside += 1;
    most = Math.max(most, inside);
    await new Promise((resolve) => setTimeout(resolve, 2));
    inside -= 1;
  }, 5000)));
  assert.equal(most, 1);
});

test("contending processes recovering one dead lock never share the critical section", async () => {
  const { spawn } = await import("node:child_process");
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "state.lock");
  const log = join(dir, "log");
  await mkdir(lockDir);
  await writeFile(join(lockDir, `${await deadPid()}.${randomUUID()}.owner`), "");
  const moduleUrl = new URL("../src/core/atomic-json.js", import.meta.url).href;
  const script = `
    const { withLockDir } = await import(${JSON.stringify(moduleUrl)});
    const { appendFile } = await import("node:fs/promises");
    for (let i = 0; i < 10; i += 1) await withLockDir(${JSON.stringify(lockDir)}, async () => {
      await appendFile(${JSON.stringify(log)}, "+");
      await new Promise((resolve) => setTimeout(resolve, 1));
      await appendFile(${JSON.stringify(log)}, "-");
    }, 10000);
  `;
  const codes = await Promise.all(Array.from({ length: 4 }, () => new Promise<number | null>((resolve) => {
    spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: "inherit" }).on("exit", resolve);
  })));
  assert.deepEqual(codes, [0, 0, 0, 0]);
  assert.equal(await readFile(log, "utf8"), "+-".repeat(40));
});

test("release leaves a successor's lock alone when its own owner file was removed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-lock-"));
  const lockDir = join(dir, "registry.lock");
  await withLockDir(lockDir, async () => {
    // Another writer removed this lock recursively and a sibling then took it with a bare mkdir.
    await rm(lockDir, { recursive: true, force: true });
    await mkdir(lockDir);
  });
  assert.equal((await stat(lockDir)).isDirectory(), true);
});

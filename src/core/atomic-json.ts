import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

export interface JsonStore<T> {
  path: string;
  /** Lock directory for `updateStore`; defaults to `${path}.lock`. */
  lockPath?: string;
  /** Fsync each write and keep the replaced valid file as `${path}.prev`. */
  durable?: boolean;
  empty: () => T;
  parse?: (value: T) => T;
  snapshot?: (value: T) => string;
}

export function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function nonnegativeFinite(value: unknown): value is number {
  return finiteNumber(value) && value >= 0;
}

export async function readJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const text = await readFile(path, { encoding: "utf8", signal });
  return JSON.parse(text) as T;
}

export async function readJsonOr<T>(path: string, fallback: T, signal?: AbortSignal): Promise<T> {
  try {
    return await readJson<T>(path, signal);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return fallback;
    throw error;
  }
}

/** Registry mutations cannot yield between verifying a hard link and committing its identity. */
export function syncDirSync(directory: string): void {
  const fd = openSync(directory, "r");
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

export async function writeJsonAtomic(path: string, value: unknown, options: { durable?: boolean } = {}): Promise<void> {
  await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`, options.durable ?? false);
}

async function writeTextAtomic(path: string, text: string, durable: boolean): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  if (!durable) {
    await writeFile(tmp, text, "utf8");
    await rename(tmp, path);
    return;
  }
  // Without both syncs a power loss can persist the rename before the data and leave an empty file.
  const file = await open(tmp, "w");
  try {
    await file.writeFile(text, "utf8");
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(tmp, path);
  const directory = await open(dir, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

const prevPath = (path: string) => `${path}.prev`;

/** One read of a store: its parsed value and, when the file existed, the exact text it came from. */
export interface StoreRead<T> {
  value: T;
  text?: string;
}

async function readStoreText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
    return undefined;
  }
}

function parseStoreText<T>(store: JsonStore<T>, text: string | undefined): StoreRead<T> {
  if (text === undefined) {
    const value = store.empty();
    return { value: store.parse ? store.parse(value) : value };
  }
  try {
    if (!text.trim()) throw new Error("the file is empty");
    const value = JSON.parse(text) as T;
    return { value: store.parse ? store.parse(value) : value, text };
  } catch (error) {
    const reason = errorMessage(error);
    const previous = store.durable ? ` The previous copy is ${prevPath(store.path)}; nothing was restored automatically.` : "";
    throw new Error(`Cannot read ${store.path}: ${reason}.${previous}`);
  }
}

export async function readStore<T>(store: JsonStore<T>): Promise<StoreRead<T>> {
  return parseStoreText(store, await readStoreText(store.path));
}

export async function loadStore<T>(store: JsonStore<T>): Promise<T> {
  return (await readStore(store)).value;
}

export const OWNER = /^(\d+)\.[\da-f-]{36}\.owner$/;

export function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !isErrno(error, "ESRCH");
  }
}

/**
 * One attempt at the lock. The symlink appears together with its owner and, like an older build's `mkdir`, only where
 * nothing exists. A dead owner's lock is taken over by renaming its entry: APFS can report success to several
 * concurrent `unlink` or `rmdir` calls on one path, but only one `rename` of it succeeds.
 */
async function tryLock(lockDir: string, candidate: string, owner: string): Promise<{ held: boolean; owners: string[] }> {
  try {
    await symlink(basename(candidate), lockDir);
    return { held: true, owners: [] };
  } catch (error) {
    if (!isErrno(error, "EEXIST")) throw error;
  }
  let owners: string[] = [];
  try {
    // Sorted, so that everyone who saw the same dead owners competes for the same entry.
    owners = (await readdir(lockDir)).sort();
    const pids = owners.map((name) => Number(OWNER.exec(name)?.[1]));
    if (!owners.length || pids.some((pid) => !Number.isSafeInteger(pid) || pid <= 0 || processIsAlive(pid))) return { held: false, owners };
    await rename(join(lockDir, owners[0]!), join(lockDir, owner));
    return { held: true, owners };
  } catch (error) {
    // Released, or another process took it over first (APFS may answer EINVAL when the directory goes too).
    if (isErrno(error, "ENOENT") || isErrno(error, "EINVAL")) return { held: false, owners };
    throw error;
  }
}

function lockTimeout(lockDir: string, owners: string[]): Error {
  const pid = owners.map((owner) => OWNER.exec(owner)?.[1]).find(Boolean);
  const holder = pid
    ? `held by process ${pid}`
    : "no owner recorded, so an older pi-hub or pi-tmux-subagents left it; if none is writing, remove it";
  return new Error(`Timed out waiting for file lock: ${lockDir} (${holder})`);
}

export function withFileLock<T>(path: string, fn: () => Promise<T>, timeoutMs = 5000): Promise<T> {
  return withLockDir(`${path}.lock`, fn, timeoutMs);
}

/**
 * Holds `lockDir`, a symlink to a private directory whose one entry, `<pid>.<uuid>.owner`, names the holder. Only a
 * dead process's lock is taken over. A plain directory without an owner is an older build's and may be live.
 */
export async function withLockDir<T>(lockDir: string, fn: () => Promise<T>, timeoutMs = 5000): Promise<T> {
  const owner = `${process.pid}.${randomUUID()}.owner`;
  const candidate = `${lockDir}.${owner}`;
  // The owner is a directory so that an older build's recovery cannot unlink it.
  await mkdir(join(candidate, owner), { recursive: true });
  try {
    const started = Date.now();
    while (true) {
      const { held, owners } = await tryLock(lockDir, candidate, owner);
      if (held) break;
      if (Date.now() - started > timeoutMs) throw lockTimeout(lockDir, owners);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } catch (error) {
    await rm(candidate, { recursive: true, force: true });
    throw error;
  }
  try {
    return await fn();
  } finally {
    await releaseLock(lockDir, candidate, owner);
  }
}

/** Frees the lock in one rename, then deletes it. Without our entry, someone removed it and it may be another holder's. */
async function releaseLock(lockDir: string, candidate: string, owner: string): Promise<void> {
  const released = `${candidate}.released`;
  try {
    await lstat(join(lockDir, owner));
    await rename(lockDir, released);
    // After a takeover this is the dead holder's directory, not our candidate.
    await rm(await realpath(released), { recursive: true, force: true });
    await rm(released, { force: true });
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  await rm(candidate, { recursive: true, force: true });
}

/**
 * Re-reads the file under the lock. `basis`, an earlier `readStore()` result the caller has not mutated, only saves
 * the parse when the locked bytes are exactly the bytes it was parsed from; any other change is parsed afresh.
 * With a basis, `mutate` must return a new value rather than edit its argument, which may be the basis itself.
 */
export async function updateStore<T>(
  store: JsonStore<T>,
  mutate: (value: T) => T | void | Promise<T | void>,
  basis?: StoreRead<T>,
): Promise<T> {
  return withLockDir(store.lockPath ?? `${store.path}.lock`, async () => {
    const current = await readStoreText(store.path);
    const { value, text } = basis?.text !== undefined && current === basis.text ? basis : parseStoreText(store, current);
    const before = store.snapshot?.(value);
    const next = (await mutate(value)) ?? value;
    if (before !== undefined && before === store.snapshot?.(next)) return next;
    // The copy is the exact text just parsed, written durably like the registry itself.
    if (store.durable && text !== undefined) await writeTextAtomic(prevPath(store.path), text, true);
    await writeJsonAtomic(store.path, next, { durable: store.durable });
    return next;
  });
}

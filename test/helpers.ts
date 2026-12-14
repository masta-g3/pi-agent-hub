import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { RuntimeSession } from "../src/core/types.js";

/** A registry row with the common test defaults; a file with other defaults wraps it in one line. */
export function managedSession(id: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: id, cwd: `/tmp/${id}`, group: "default", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: 1, updatedAt: 1, ...overrides };
}

function setEnv(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

/** Sets the variables (`undefined` deletes one) and returns a function that restores each to its prior value or deletes it. */
export function overrideEnv(vars: Record<string, string | undefined>): () => void {
  const saved = Object.keys(vars).map((key) => [key, process.env[key]] as const);
  for (const [key, value] of Object.entries(vars)) setEnv(key, value);
  return () => { for (const [key, value] of saved) setEnv(key, value); };
}

/** Runs `fn` with the variables set, then restores them. */
export async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
  const restore = overrideEnv(vars);
  try {
    return await fn();
  } finally {
    restore();
  }
}

/** Runs `fn` with `PI_AGENT_HUB_DIR` set to a new temp directory, then restores the variable and removes the directory. */
export async function withTempHubDir<T>(prefix: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  try {
    return await withEnv({ PI_AGENT_HUB_DIR: dir }, () => fn(dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A file path inside a new temp directory. */
export async function tempFile(prefix: string, name: string): Promise<string> {
  return join(await mkdtemp(join(tmpdir(), prefix)), name);
}

/** Writes executable scripts into `<root>/bin` and returns that directory, for prepending to `PATH`. */
export async function fakeBin(root: string, scripts: Record<string, string>): Promise<string> {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  for (const [name, body] of Object.entries(scripts)) {
    await writeFile(join(bin, name), body, "utf8");
    await chmod(join(bin, name), 0o755);
  }
  return bin;
}

/** A stub `tmux` that appends each call's arguments to `log`, runs `cases`, then exits 0. */
export function loggingTmux(log: string, cases = ""): string {
  return `#!/bin/sh\necho "$@" >> ${JSON.stringify(log)}\n${cases}exit 0\n`;
}

/** `PATH` with `bin` first. */
export function pathWith(bin: string): string {
  return `${bin}:${process.env.PATH ?? ""}`;
}

const execFileAsync = promisify(execFile);

export async function git(cwd: string, args: string[]): Promise<string> {
  const result = await execFileAsync("git", args, { cwd, encoding: "utf8" });
  return result.stdout;
}

/** A Git repo at `<root>/<name>` on `main` with one commit. */
export async function createRepo(root: string, name: string, readme = `${name}\n`): Promise<string> {
  const repo = join(root, name);
  await git(root, ["init", repo]);
  await git(repo, ["config", "user.email", "test@example.com"]);
  await git(repo, ["config", "user.name", "Test User"]);
  await writeFile(join(repo, "README.md"), readme, "utf8");
  await git(repo, ["add", "README.md"]);
  await git(repo, ["commit", "-m", "initial"]);
  await git(repo, ["branch", "-M", "main"]);
  return repo;
}

export function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** Lets pending promise callbacks and I/O run. */
export const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

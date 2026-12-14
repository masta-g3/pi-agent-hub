import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { SessionsController } from "../src/app/controller.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import { renderSessions, type SessionsLayout } from "../src/tui/layout.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import type { SessionsViewActions } from "../src/tui/dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";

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

/** Renders the dashboard in the dark theme, selecting the first session, 120 columns wide. */
export function renderFleet(sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}): SessionsLayout {
  return renderSessions(buildRenderModel({ sessions, selectedId: sessions[0]!.id, width: 120, guidanceHidden: true, ...input }), darkTheme);
}

/** The plain text of a session's title row. */
export function rowLine(layout: SessionsLayout, id: string): string {
  const index = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === id);
  assert.notEqual(index, -1, `missing row for ${id}`);
  return stripAnsi(layout.lines[index]!);
}

/** The first row below the dock rule, or -1 when the card does not dock. */
export function dockStart(layout: { lines: string[] }): number {
  const rule = layout.lines.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(stripAnsi(line).trim()));
  return rule < 0 ? -1 : rule + 1;
}

/** A view over a fresh in-memory controller. */
export function viewOf(sessions: ManagedSession[], actions?: SessionsViewActions) {
  const controller = new SessionsController({ version: 1, sessions });
  return { controller, view: new SessionsView(controller, () => {}, actions) };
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

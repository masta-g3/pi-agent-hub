import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isErrno } from "../core/atomic-json.js";
import { handoffEvidence } from "../core/row-lead.js";
import type { RuntimeSession } from "../core/types.js";

export const INPUT_LIMIT = 1024 * 1024;
const PATCH_LIMIT = 256 * 1024;
const TIME_LIMIT = 5000;

export class ReviewError extends Error {}

const UNAVAILABLE = "Diff unavailable for this file.";
function unavailable(): never { throw new ReviewError(UNAVAILABLE); }
export function oversized(): never { throw new ReviewError("File or diff too large to review."); }

// Start with an allowlist: no inherited repository, config, helper or tracing overrides.
// `env` adds to it; `none`: exit code 1 is Git's "nothing found", not a failure.
export function git(cwd: string, args: string[], signal: AbortSignal, maxBuffer = 8192, { env = {}, none = false }: { env?: Record<string, string>; none?: boolean } = {}): Promise<Buffer> {
  const diff = args[0] === "diff";
  return new Promise((accept, reject) => {
    execFile("git", ["--no-pager", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", ...args], {
      cwd, signal, killSignal: "SIGKILL", encoding: "buffer", maxBuffer,
      env: {
        PATH: process.env.PATH, LC_ALL: "C", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_ATTR_NOSYSTEM: "1", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "",
        GIT_NO_REPLACE_OBJECTS: "1", GIT_TERMINAL_PROMPT: "0",
        ...(diff ? { GIT_CEILING_DIRECTORIES: dirname(cwd) } : {}), ...env,
      },
    }, (error, stdout) => {
      if (!error || ((diff || none) && error.code === 1)) accept(stdout);
      else reject(error);
    });
  });
}

async function rejectRepository(directory: string): Promise<void> {
  try {
    await lstat(join(directory, ".git"));
  } catch (error) {
    if (isErrno(error, "ENOENT")) return;
    throw error;
  }
  unavailable();
}

function contained(base: string, path: string): boolean {
  const name = relative(base, path);
  return !!name && !isAbsolute(name) && name !== ".." && !name.startsWith(`..${sep}`);
}

export async function checkedPath(cwd: string, artifact: string) {
  if (!isAbsolute(cwd) || artifact.split(sep).some(part => part === ".." || part.toLowerCase() === ".git")) unavailable();
  // Accept either spelling of the session root (e.g. /var and /private/var on macOS), never an artifact symlink.
  if (!(await lstat(resolve(cwd))).isDirectory()) unavailable();
  const base = await realpath(cwd);
  const path = resolve(cwd, artifact);
  const file = contained(cwd, path) ? resolve(base, relative(cwd, path)) : path;
  if (!contained(base, file) || file.split(sep).some(part => part.toLowerCase() === ".git")) unavailable();
  let directory = base;
  for (const part of relative(base, dirname(file)).split(sep).filter(Boolean)) {
    directory = join(directory, part);
    if (!(await lstat(directory)).isDirectory()) unavailable();
    await rejectRepository(directory);
  }
  const stat = await lstat(file);
  if (!stat.isFile() || await realpath(file) !== file) unavailable();
  return { base, file, stat };
}

export async function workingBytes({ file, stat }: Awaited<ReturnType<typeof checkedPath>>): Promise<Buffer> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const actual = await handle.stat();
    if (!actual.isFile() || actual.dev !== stat.dev || actual.ino !== stat.ino || await realpath(file) !== file) unavailable();
    if (actual.size > INPUT_LIMIT) oversized();
    // A concurrent append must not turn a size check into an unbounded read.
    const data = Buffer.alloc(actual.size + 1);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== actual.size) unavailable();
    return data.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

function entry(output: Buffer, path: string, source: "index" | "tree"): string {
  const record = output.toString("utf8");
  const format = source === "index"
    ? /^100(?:644|755) ([a-f0-9]{40}|[a-f0-9]{64}) 0\t/
    : /^100(?:644|755) blob ([a-f0-9]{40}|[a-f0-9]{64})\t/;
  const match = format.exec(record);
  // Require exactly one raw path, not a prefix, unmerged stages, or a directory expansion.
  if (!match || !isUtf8(output) || record.slice(match[0].length) !== `${path}\0`) unavailable();
  return match[1];
}

export async function patch(before: Buffer, after: Buffer, path: string, signal: AbortSignal): Promise<string> {
  for (const bytes of [before, after]) {
    if (bytes.includes(0) || !isUtf8(bytes)) unavailable();
  }
  if (before.equals(after)) return "";
  const parent = await realpath(tmpdir());
  for (let dir = parent; ; dir = dirname(dir)) {
    await rejectRepository(dir);
    if (dir === dirname(dir)) break;
  }
  signal.throwIfAborted();
  const temp = await mkdtemp(join(parent, "hub-diff-"));
  try {
    await writeFile(join(temp, "before"), before, { flag: "wx", signal });
    await writeFile(join(temp, "after"), after, { flag: "wx", signal });
    const output = await git(temp, ["diff", "--no-index", "--no-ext-diff", "--no-textconv", "--no-color", "--", "before", "after"], signal, PATCH_LIMIT);
    const text = output.toString("utf8");
    const hunk = text.indexOf("\n@@ ");
    if (hunk < 0) unavailable();
    const result = `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}${text.slice(hunk)}`;
    if (Buffer.byteLength(result) > PATCH_LIMIT) oversized();
    // Keep Git's line boundaries: a lone carriage return must not create another patch line.
    return stripVTControlCharacters(result).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Bidi_Control}]/gu, "");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function compare(cwd: string, artifact: string, signal: AbortSignal): Promise<string> {
  const checked = await checkedPath(cwd, artifact);
  const root = (await git(checked.base, ["rev-parse", "--show-toplevel"], signal)).toString().replace(/\n$/, "");
  if (!isAbsolute(root) || !contained(root, checked.file)) unavailable();
  const path = relative(root, checked.file);
  const head = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], signal)).toString().trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) unavailable();
  entry(await git(root, ["ls-files", "--stage", "-z", "--", path], signal), path, "index");
  const tree = await git(root, ["ls-tree", "-z", head, "--", path], signal);
  const before = tree.length ? await git(root, ["cat-file", "blob", entry(tree, path, "tree")], signal, INPUT_LIMIT) : Buffer.alloc(0);
  return patch(before, await workingBytes(checked), path, signal);
}

/** Run one read under a time limit; a failure is a `ReviewError` in fixed words, since Git's own can name files. */
export async function bounded<T>(work: (signal: AbortSignal) => Promise<T>, { limit = TIME_LIMIT, failure = UNAVAILABLE } = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), limit);
  try {
    const result = await Promise.race([
      work(controller.signal),
      new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true })),
    ]);
    controller.signal.throwIfAborted();
    return result;
  } catch (error) {
    if (error instanceof ReviewError) throw error;
    if (isErrno(error, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER")) oversized();
    throw new ReviewError(failure);
  } finally {
    clearTimeout(timeout);
  }
}

/** Read-only, explicit review of the current working file against HEAD, never the index's contents. */
export async function readHandoffDiff(session: RuntimeSession, token: string): Promise<string> {
  const evidence = handoffEvidence(session);
  const artifact = session.context?.attention?.artifact;
  if (evidence?.kind !== "file" || evidence.token !== token || !artifact) throw new ReviewError("Handoff changed. Select it again.");
  return bounded(async (signal) => {
    const result = await compare(session.cwd, artifact, signal);
    if (handoffEvidence(session)?.token !== token) throw new ReviewError("Handoff changed. Select it again.");
    return result;
  });
}

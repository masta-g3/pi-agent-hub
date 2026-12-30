import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isErrno } from "../core/atomic-json.js";

export const INPUT_LIMIT = 1024 * 1024;
const PATCH_LIMIT = 256 * 1024;
const TIME_LIMIT = 5000;

export class ReviewError extends Error {}

const UNAVAILABLE = "Diff unavailable for this file.";
export function unavailable(): never { throw new ReviewError(UNAVAILABLE); }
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

/** The branch checked out in `cwd`; none for a folder outside a repository or a detached head. */
export async function checkedOutBranch(cwd: string): Promise<string | undefined> {
  try { return (await git(cwd, ["symbolic-ref", "--short", "--quiet", "HEAD"], AbortSignal.timeout(TIME_LIMIT))).toString().trim() || undefined; }
  catch { return undefined; }
}

/** Names that hold secrets by convention: listed, but their content never leaves the reader. */
export function secret(path: string): boolean {
  const parts = path.toLowerCase().split("/");
  const name = parts.pop()!;
  if (parts.some((part) => part === ".ssh" || part === ".aws" || part === ".gnupg")) return true;
  if (/^\.env\.(?:example|sample|template|dist)$/u.test(name)) return false;
  return /^\.env(?:\..+|rc)?$|\.env$|\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|^\.(?:netrc|npmrc|pypirc|pgpass|git-credentials|htpasswd)$|^(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt))?$|^service[-_]account.*\.json$/u.test(name);
}

export const HIDDEN = "Hidden: may hold secrets";

async function rejectRepository(directory: string): Promise<void> {
  try {
    await lstat(join(directory, ".git"));
  } catch (error) {
    if (isErrno(error, "ENOENT")) return;
    throw error;
  }
  unavailable();
}

export function contained(base: string, path: string): boolean {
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

function textOnly(bytes: Buffer): void {
  if (bytes.includes(0) || !isUtf8(bytes)) throw new ReviewError("This is not a text file.");
}
/** Keeps Git's line boundaries: a lone carriage return must not create another patch line. */
const plain = (text: string) => stripVTControlCharacters(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\p{Bidi_Control}]/gu, "");

/** A whole file to read, within a patch's limits. */
export function readable(bytes: Buffer): string {
  textOnly(bytes);
  if (bytes.length > PATCH_LIMIT) oversized();
  return plain(bytes.toString("utf8"));
}

export async function patch(before: Buffer, after: Buffer, path: string, signal: AbortSignal): Promise<string> {
  for (const bytes of [before, after]) textOnly(bytes);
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
    return plain(result);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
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

import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { isErrno } from "../core/atomic-json.js";
import type { ManagedSession } from "../core/types.js";
import { sessionWorktrees } from "../core/worktree.js";
import { bounded, checkedPath, git, INPUT_LIMIT, patch, ReviewError, workingBytes } from "./handoff-diff.js";

/** Files listed per repository; the rest are only counted. */
const FILE_LIMIT = 200;
const LIST_BYTES = 8 * 1024 * 1024;
const LIST_TIME = 10_000;

/** Modified, added, deleted, renamed, another type of file, or in conflict. */
export type ChangeStatus = "M" | "A" | "D" | "R" | "T" | "U";
export interface ChangedFile {
  /** Names this exact change to the reader; a caller never sends a path. */
  token: string;
  status: ChangeStatus;
  path: string;
  from?: string;
  added?: number;
  removed?: number;
  /** Why its content cannot be shown. */
  note?: string;
}
export interface ChangedRepo {
  name: string;
  /** The base branch of a Hub worktree, whose whole branch is listed; otherwise only what is not committed. */
  since?: string;
  files: ChangedFile[];
  /** Changed files past the limit. */
  more: number;
  error?: string;
}
export interface ChangedFileDiff { patch: string; added: number; removed: number; note?: string }

interface Change { status: ChangeStatus; path: string; from?: string; oldMode: string; newMode: string; oldId: string; added?: number; removed?: number; binary?: boolean; untracked?: boolean; hidden?: boolean }
interface Repo { root: string; name: string; base: string; since?: string; env: Record<string, string>; changes: Change[]; secrets: Set<string> }

const lines = (output: Buffer) => output.toString("utf8").trimEnd();
/** One line of plain text for a terminal and a page. */
const shown = (path: string) => stripVTControlCharacters(path).replace(/[\p{Cc}\p{Bidi_Control}]/gu, "");

/** Names that hold secrets by convention: listed, but their content never leaves the reader. */
function secret(path: string): boolean {
  const parts = path.toLowerCase().split("/");
  const name = parts.pop()!;
  if (parts.some((part) => part === ".ssh" || part === ".aws" || part === ".gnupg")) return true;
  if (/^\.env\.(?:example|sample|template|dist)$/u.test(name)) return false;
  return /^\.env(?:\..+|rc)?$|\.env$|\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$|^\.(?:netrc|npmrc|pypirc|pgpass|git-credentials|htpasswd)$|^(?:credentials|secrets?)(?:\.(?:json|ya?ml|toml|ini|txt))?$|^service[-_]account.*\.json$/u.test(name);
}

const HIDDEN = "Hidden: may hold secrets";
/** The earlier blobs of every changed secret file: Git calls an unstaged move an unrelated new file, and the old name can be in use again. */
const secretBlobs = (changes: Change[]) => new Set(changes.filter((change) => secret(change.from ?? change.path) && /[1-9a-f]/u.test(change.oldId)).map((change) => change.oldId));

/** Whether the bytes are one of these blobs, as they are or as Git stores a file with carriage returns. */
function isBlob(bytes: Buffer, ids: Set<string>): boolean {
  const id = (data: Buffer, algorithm: string) => createHash(algorithm).update(`blob ${data.length}\0`).update(data).digest("hex");
  return [bytes, Buffer.from(bytes.toString("latin1").replaceAll("\r\n", "\n"), "latin1")].some((data) => ids.has(id(data, "sha1")) || ids.has(id(data, "sha256")));
}

/** The reader's home, for `~` in the repository's configuration. Every call gets it, so all of them read the same settings. */
const homeEnv = () => Object.fromEntries(["HOME", "XDG_CONFIG_HOME"].flatMap((name) => process.env[name] ? [[name, process.env[name]!]] : []));

const there = (path: string) => lstat(path).catch((error: unknown) => { if (isErrno(error, "ENOENT")) return undefined; throw error; });

/** One of Git's own one-line files, or nothing. A named pipe in its place must not hold a thread, so the open never waits. */
async function gitLine(path: string): Promise<string | undefined> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK).catch((error: unknown) => { if (isErrno(error, "ENOENT")) return undefined; throw error; });
  if (!handle) return undefined;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 8192) throw new ReviewError("Its Git folder cannot be read");
    return (await handle.readFile("utf8")).trimEnd();
  } finally { await handle.close(); }
}

/**
 * The Git folder must be this working folder's own. A `.git` file, link, `commondir`, linked object store or alternate
 * can name another repository, whose committed files would then be served as this session's.
 */
async function ownGitFolder(root: string, signal: AbortSignal): Promise<void> {
  const elsewhere = (): never => { throw new ReviewError("Its Git folder points elsewhere"); };
  const dot = join(root, ".git");
  let folder = dot;
  let store = dot;
  if ((await lstat(dot)).isFile()) {
    const named = /^gitdir: (.+)$/su.exec(await gitLine(dot) ?? "")?.[1] ?? elsewhere();
    folder = store = await realpath(resolve(root, named));
    const back = await gitLine(join(folder, "gitdir"));
    if (back) {
      // A linked worktree: registered in the repository it shares, and that entry names this folder.
      store = dirname(dirname(folder));
      const common = await gitLine(join(folder, "commondir")) ?? elsewhere();
      if (basename(dirname(folder)) !== "worktrees" || await realpath(resolve(folder, common)) !== store || await realpath(resolve(folder, back)) !== dot) elsewhere();
    } else {
      // A submodule: its own configuration names this folder.
      const tree = lines(await git(root, ["config", "--file", join(folder, "config"), "--get", "core.worktree"], signal, 8192, { none: true }));
      if (!tree || await realpath(resolve(folder, tree)) !== root) elsewhere();
    }
  } else if (!(await lstat(dot)).isDirectory()) elsewhere();
  if (await there(join(store, "commondir")) || await there(join(store, "objects/info/alternates"))) elsewhere();
  const objects = join(store, "objects");
  const inside = await Promise.all([objects, join(objects, "pack")].map((path) => readdir(path, { withFileTypes: true })));
  const linked = await Promise.all([join(folder, "index"), join(store, "refs"), objects].map(there));
  // Git reads those files by its own rules (a trailing space or carriage return counts differently): it must have opened what was checked.
  const opened = (await git(root, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], signal, 8192, { env: homeEnv() })).toString("utf8").replace(/\n$/u, "").split("\n");
  if (opened.length !== 2 || await realpath(opened[0]!) !== folder || await realpath(opened[1]!) !== store) elsewhere();
  if (linked.some((stat) => stat?.isSymbolicLink()) || inside.flat().some((item) => item.isSymbolicLink())) elsewhere();
}

/** The folder holding the nearest `.git`, which must be Git's own top level: `core.worktree` can point anywhere. */
async function repositoryRoot(cwd: string, signal: AbortSignal): Promise<string> {
  let real: string;
  try { real = await realpath(cwd); }
  catch (error) { if (isErrno(error, "ENOENT")) throw new ReviewError("Folder no longer exists"); throw error; }
  let root = real;
  while (!await there(join(root, ".git"))) {
    if (root === dirname(root)) throw new ReviewError("Not a Git repository");
    root = dirname(root);
  }
  await ownGitFolder(root, signal);
  if ((await git(root, ["rev-parse", "--show-toplevel"], signal, 8192, { env: homeEnv() })).toString("utf8").replace(/\n$/u, "") !== root) throw new ReviewError("Its Git folder points elsewhere");
  return root;
}

/**
 * Settings on top of the safe runner. Every filter the repository defines is blanked: `diff` would run it. They go
 * through the environment, since `-c` cannot carry a filter name with `=`. The reader's own ignore file is named
 * again, because the runner hides their global configuration and `git status` honours it.
 */
async function readerEnv(root: string, signal: AbortSignal): Promise<Record<string, string>> {
  const home = homeEnv();
  const found = await git(root, ["config", "-z", "--name-only", "--get-regexp", "^(filter\\..*|core\\.excludesfile)$"], signal, LIST_BYTES, { none: true, env: home });
  // The environment carries text only: a name with other bytes could not be blanked, and its filter would run.
  if (!isUtf8(found)) throw new ReviewError("Its Git configuration cannot be read safely");
  const names = found.toString("utf8").split("\0").filter(Boolean);
  const filters = new Set(names.filter((name) => name.startsWith("filter.")).map((name) => name.slice(0, name.lastIndexOf("."))));
  const settings: [string, string][] = [...filters].flatMap((name): [string, string][] => [[`${name}.clean`, ""], [`${name}.smudge`, ""], [`${name}.process`, ""], [`${name}.required`, "false"]]);
  if (home.HOME && !names.includes("core.excludesfile")) {
    // The one read of the user's own configuration.
    const { GIT_CONFIG_GLOBAL } = process.env;
    const file = lines(await git(root, ["config", "--global", "--includes", "--type=path", "--get", "core.excludesFile"], signal, 8192,
      { none: true, env: { ...home, GIT_CONFIG_GLOBAL: GIT_CONFIG_GLOBAL ?? join(home.HOME, ".gitconfig") } }));
    if (file) settings.push(["core.excludesFile", file]);
  }
  return {
    ...home, GIT_CONFIG_COUNT: String(settings.length),
    ...Object.fromEntries(settings.flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])),
  };
}

/** `git diff --raw --numstat -z`: every raw record first, then the counts in the same order. */
function parseDiff(output: Buffer): Change[] {
  const fields = output.toString("utf8").split("\0");
  const changes: Change[] = [];
  let at = 0;
  for (; fields[at]?.startsWith(":"); at += 1) {
    const [oldMode, newMode, oldId, , letter] = fields[at]!.slice(1).split(" ");
    const renamed = letter!.startsWith("R");
    changes.push({ status: letter![0] as ChangeStatus, oldMode: oldMode!, newMode: newMode!, oldId: oldId!, ...(renamed ? { from: fields[at += 1]! } : {}), path: fields[at += 1]! });
  }
  const counts = new Map<string, [string, string]>();
  for (; fields[at]; at += 1) {
    const [, added, removed, path] = /^(\d+|-)\t(\d+|-)\t(.*)$/su.exec(fields[at]!)!;
    // A rename leaves the path empty and gives both names after it.
    if (path) counts.set(path, [added!, removed!]);
    else counts.set(fields[at += 2]!, [added!, removed!]);
  }
  for (const change of changes) {
    const [added, removed] = counts.get(change.path) ?? [];
    if (added === "-") change.binary = true;
    else if (added !== undefined) Object.assign(change, { added: Number(added), removed: Number(removed) });
  }
  return changes;
}

async function readRepo(session: ManagedSession, root: string, signal: AbortSignal): Promise<Repo> {
  let since: string | undefined;
  let name = basename(root);
  for (const worktree of sessionWorktrees(session)) {
    if (await realpath(worktree.path).catch(() => undefined) === root) { since = worktree.baseBranch; name = basename(worktree.repoRoot); }
  }
  const env = await readerEnv(root, signal);
  const head = lines(await git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], signal, 8192, { none: true, env }));
  let base = head;
  if (since) {
    if (!lines(await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${since}^{commit}`], signal, 8192, { none: true, env }))) throw new ReviewError(`Base branch ${since} no longer exists`);
    base = lines(await git(root, ["merge-base", `refs/heads/${since}`, "HEAD"], signal, 8192, { none: true, env }));
    if (!base) throw new ReviewError(`No common commit with ${since}`);
  }
  // Before the first commit everything is new.
  base ||= lines(await git(root, ["hash-object", "-t", "tree", "/dev/null"], signal, 8192, { env }));
  const list = (args: string[]) => git(root, args, signal, LIST_BYTES, { env });
  const against = (args: string[]) => list(["diff", "--raw", "-z", "--no-abbrev", "-M", "--no-relative", "--ignore-submodules=dirty", "--no-ext-diff", "--no-textconv", ...args, "--"]);
  const [diff, unmerged, others, ...moves] = await Promise.all([
    // The algorithm is `patch()`'s, whatever the repository sets, so counts and patches agree.
    list(["diff", "--raw", "--numstat", "-z", "--no-abbrev", "-M", "--no-relative", "--diff-algorithm=myers", "--ignore-submodules=dirty", "--no-ext-diff", "--no-textconv", base, "--"]),
    list(["ls-files", "--unmerged", "-z"]),
    list(["ls-files", "--others", "--exclude-standard", "-z"]),
    // A secret added or committed since the base and then moved is in neither side of the diff above.
    // The staged side alone also gives the renames `git status` shows, which a later edit can hide from the others.
    against([]), against(["--cached"]), ...(since ? [against([head])] : []),
  ]);
  const changes = parseDiff(diff);
  const earlier = moves.flatMap(parseDiff);
  const secrets = secretBlobs([...changes, ...earlier]);
  const renamed = new Set(earlier.filter((change) => change.from !== undefined && secret(change.from)).map((change) => change.path));
  for (const change of changes) if (renamed.has(change.path)) change.hidden = true;
  for (const path of new Set(unmerged.toString("utf8").split("\0").filter(Boolean).map((record) => record.slice(record.indexOf("\t") + 1)))) {
    const change = changes.find((item) => item.path === path);
    if (change) change.status = "U";
    // A conflict whose file still reads as HEAD's is in no diff.
    else changes.push({ status: "U", path, oldMode: "", newMode: "", oldId: "", added: 0, removed: 0 });
  }
  const order = (a: Change, b: Change) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
  const untracked = others.toString("utf8").split("\0").filter(Boolean).map((path): Change => ({ status: "A", path, oldMode: "000000", newMode: "", oldId: "", untracked: true }));
  // As Git lists them: a folder full of new files never pushes a tracked change past the limit.
  return { root, name, base, ...(since ? { since } : {}), env, secrets, changes: [...changes.sort(order), ...untracked.sort(order)] };
}

const tokenOf = (session: ManagedSession, repo: Repo, change: Change) => createHash("sha256")
  .update(JSON.stringify([session.id, repo.root, repo.base, change.status, Boolean(change.untracked), change.path, change.from, change.oldId])).digest("base64url").slice(0, 22);

/** Why a change has only a name, from Git's record alone. */
function nameOnly(change: Change): string | undefined {
  const modes = [change.oldMode, change.newMode];
  if (modes.includes("160000")) return "Submodule";
  if (modes.includes("120000")) return "Symbolic link";
  if (change.path.endsWith("/")) return "Folder with its own repository";
  if (change.hidden || secret(change.path) || (change.from !== undefined && secret(change.from))) return HIDDEN;
  return change.binary ? "Cannot show: binary file" : undefined;
}

const LARGE = "Cannot show: larger than 1 MiB";

/** The facts only the working file has: a new file's lines, or why it cannot be shown. */
async function workingFacts({ root, secrets }: Repo, change: Change): Promise<Pick<ChangedFile, "added" | "removed" | "note">> {
  if (change.status === "D") return {};
  try {
    const stat = await lstat(join(root, change.path));
    if (stat.isSymbolicLink()) return { note: "Symbolic link" };
    if (stat.size > INPUT_LIMIT) return { note: LARGE };
    if (!change.untracked && !secrets.size) return {};
    const bytes = await workingBytes(await checkedPath(root, change.path));
    if (bytes.includes(0)) return { note: "Cannot show: binary file" };
    if (secrets.size && bytes.length && isBlob(bytes, secrets)) return { note: HIDDEN };
    if (!change.untracked) return {};
    let added = bytes.length && bytes.at(-1) !== 10 ? 1 : 0;
    for (const byte of bytes) if (byte === 10) added += 1;
    return { added, removed: 0 };
  } catch (error) {
    // A conflict's file can be gone; a new one can go while it is listed.
    if (isErrno(error, "ENOENT")) return {};
    if (error instanceof ReviewError || isErrno(error, "EACCES")) return { note: "Cannot show: could not be read" };
    throw error;
  }
}

async function listed(session: ManagedSession, repo: Repo, signal: AbortSignal): Promise<ChangedFile[]> {
  const files: ChangedFile[] = [];
  for (const change of repo.changes.slice(0, FILE_LIMIT)) {
    signal.throwIfAborted();
    const note = nameOnly(change);
    const { added = change.added, removed = change.removed, ...facts } = note ? { note } : await workingFacts(repo, change);
    files.push({
      token: tokenOf(session, repo, change), status: change.status, path: shown(change.path), ...(change.from === undefined ? {} : { from: shown(change.from) }),
      ...(added === undefined ? {} : { added, removed }), ...facts,
    });
  }
  return files;
}

/** The session's own repositories, each once: its folder's and its additional folders'. */
async function repositories<T>(session: ManagedSession, signal: AbortSignal, read: (root: string) => Promise<T>, failed: (cwd: string, error: unknown) => T): Promise<T[]> {
  const seen = new Set<string>();
  const results = await Promise.all([session.cwd, ...session.additionalCwds ?? []].map(async (cwd): Promise<T | undefined> => {
    try {
      const root = await repositoryRoot(cwd, signal);
      if (seen.has(root)) return undefined;
      seen.add(root);
      return await read(root);
    } catch (error) { return failed(cwd, error); }
  }));
  return results.filter((result) => result !== undefined);
}

/**
 * What changed in a session's repositories, read from Git on request. Read only: it runs no program of the repository,
 * takes no lock and writes nothing. Changes made by anyone in the folder are in it.
 */
export function listChangedFiles(session: ManagedSession): Promise<ChangedRepo[]> {
  return bounded((signal) => repositories<ChangedRepo>(session, signal, async (root) => {
    const repo = await readRepo(session, root, signal);
    return { name: shown(repo.name), ...(repo.since ? { since: shown(repo.since) } : {}), files: await listed(session, repo, signal), more: Math.max(0, repo.changes.length - FILE_LIMIT) };
  }, (cwd, error) => ({
    name: shown(basename(cwd)), files: [], more: 0,
    error: error instanceof ReviewError ? error.message : isErrno(error, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") ? "Too many changed files to list" : "Changes could not be read",
  })), { limit: LIST_TIME, failure: "Reading the changes took too long" });
}

function emptyPatch(change: Change): string {
  if (change.status === "R") return "Renamed; the content is the same";
  if (change.status === "A") return "Empty file";
  if (change.status === "D") return "The deleted file was empty";
  if (change.newMode && change.oldMode !== change.newMode) return "Only the file mode changed";
  return "No changes in its content";
}

/** One listed file's patch as it is now. The repositories are read again, so a token only ever names a current change. */
export function readChangedFile(session: ManagedSession, token: string): Promise<ChangedFileDiff> {
  return bounded(async (signal) => {
    const repos = await repositories<Repo | undefined>(session, signal, (root) => readRepo(session, root, signal), () => undefined);
    for (const repo of repos) {
      const change = repo?.changes.find((item) => tokenOf(session, repo, item) === token);
      if (!repo || !change) continue;
      const note = nameOnly(change) ?? (await workingFacts(repo, change)).note;
      if (note) throw new ReviewError(note);
      const before = /[1-9a-f]/u.test(change.oldId)
        ? await git(repo.root, ["cat-file", "blob", change.oldId], signal, INPUT_LIMIT, { env: repo.env }) : Buffer.alloc(0);
      let after = Buffer.alloc(0) as Buffer;
      try { if (change.status !== "D") after = await workingBytes(await checkedPath(repo.root, change.path)); }
      catch (error) { if (change.status !== "U" || !isErrno(error, "ENOENT")) throw error; }
      const compare = async (bytes: Buffer) => {
        const text = change.oldId || change.untracked ? await patch(before, bytes, shown(change.path), signal) : "";
        const body = text.slice(text.indexOf("\n@@ ") + 1).split("\n");
        return { patch: text, added: body.filter((line) => line.startsWith("+")).length, removed: body.filter((line) => line.startsWith("-")).length };
      };
      // Git may store a file without the carriage returns its working copy has. Its own counts say whether it did here.
      const plain = !change.untracked && after.includes("\r\n") && isUtf8(after) ? await compare(Buffer.from(after.toString("utf8").replaceAll("\r\n", "\n"))) : undefined;
      const result = plain && plain.added === change.added && plain.removed === change.removed ? plain : await compare(after);
      return { ...result, ...(result.patch ? {} : { note: emptyPatch(change) }) };
    }
    throw new ReviewError("Changed since this list was read. Refresh the list.");
  }, { limit: LIST_TIME });
}

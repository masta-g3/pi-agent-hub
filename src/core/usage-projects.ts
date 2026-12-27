import { readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isErrno, isObject } from "./atomic-json.js";
import { multiRepoWorkspacesDir, worktreesDir } from "./paths.js";
import type { ManagedSession } from "./types.js";
import type { UsageHistory } from "./usage.js";

const TEMP_DIRS = ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"];

/** The folders below `root` on the way to `path`, or undefined when `path` is outside it. */
function below(root: string, path: string): string[] | undefined {
  if (path === root) return [];
  return path.startsWith(root + sep) ? relative(root, path).split(sep) : undefined;
}

/** A ticket's worktree record; undefined when it is missing or unreadable as one. */
async function ticketRecord(folder: string): Promise<Record<string, unknown> | undefined> {
  try {
    const value: unknown = JSON.parse(await readFile(join(folder, "worktree.json"), "utf8"));
    return isObject(value) ? value : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) return undefined;
    throw error;
  }
}

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; }
  catch (error) { if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) return false; throw error; }
}

/** The repository a folder belongs to, also when the folder itself is gone. */
async function repoName(path: string): Promise<string> {
  const hubWorktree = below(worktreesDir(), path);
  if (hubWorktree && hubWorktree.length >= 2) return hubWorktree[0]!;
  const tickets = resolve(process.env.AGENT_WORKTREES_DIR ?? join(homedir(), ".local", "share", "agent-worktrees"));
  const ticket = below(tickets, path);
  if (ticket) {
    const record = ticket[0] ? await ticketRecord(join(tickets, ticket[0])) : undefined;
    // A session started above the repositories counts for the ticket's main one.
    const label = ticket[1] && ticket[1] !== ".memory" ? ticket[1] : record?.primaryRepository;
    if (typeof label !== "string") return "multi-repo";
    const source = (Array.isArray(record?.repositories) ? record.repositories : []).find((item) => isObject(item) && item.label === label)?.source;
    return typeof source === "string" && !below(tickets, source) ? repoName(source) : label;
  }
  // The outermost repository wins, so a worktree nested in one counts for it.
  let repo: string | undefined;
  for (let dir = path; dir !== dirname(dir) && dir !== homedir(); dir = dirname(dir)) if (await exists(join(dir, ".git"))) repo = dir;
  if (repo) return basename(repo);
  if (TEMP_DIRS.some((dir) => below(dir, path))) return "scratch";
  const folder = basename(dirname(path)) === ".memory" ? dirname(dirname(path)) : path;
  return folder === homedir() ? "~" : basename(folder) || folder;
}

/** Names each usage folder by its repository. `cache` keeps the disk lookups between refreshes. */
export async function usageProjectNames(histories: readonly UsageHistory[], sessions: readonly ManagedSession[], cache: Map<string, string>): Promise<ReadonlyMap<string, string>> {
  const named = async (path: string): Promise<string> => {
    let name = cache.get(path);
    if (name === undefined) { name = await repoName(path); cache.set(path, name); }
    return name;
  };
  const names = new Map<string, string>();
  for (const { projects } of histories) for (const { project } of projects) {
    if (names.has(project)) continue;
    const id = below(multiRepoWorkspacesDir(), project)?.[0];
    const owner = id ? sessions.find((session) => session.id === id) : undefined;
    names.set(project, id === undefined ? await named(project) : owner ? await named(owner.cwd) : "Hub workspaces");
  }
  return names;
}

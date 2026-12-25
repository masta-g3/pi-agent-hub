import type { Dirent } from "node:fs";
import { access, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { isErrno } from "./atomic-json.js";

/** What both folder browsers list: folders only, without hidden ones, by name. */
export function folderNames(entries: readonly Dirent[]): string[] {
  return entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name).sort((a, b) => a.localeCompare(b));
}

export function expandHome(path: string): string {
  return path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
}

export function compactPath(path: string): string {
  const home = homedir();
  return path === home ? "~" : path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

/** A folder the reader asked for that cannot be listed; the message is for the reader. */
export class FolderError extends Error {}

export interface FolderListing {
  path: string;
  /** The path with `~`, for display; `listFolder()` reads it back. */
  shown: string;
  name: string;
  /** Absent at the root. */
  parent?: string;
  repo: boolean;
  folders: Array<{ name: string; repo: boolean }>;
  /** Folders left out by the limit. */
  more: number;
}

const FOLDERS_LISTED = 500;

/** The sub-folders of one absolute or `~` path, never a file name. Only the listed folders are probed for a Git repository. */
export async function listFolder(path: string, limit = FOLDERS_LISTED): Promise<FolderListing> {
  const expanded = expandHome(path.trim());
  if (!isAbsolute(expanded) || expanded.includes("\0")) throw new FolderError("Type a full path, starting with / or ~");
  const dir = resolve(expanded);
  let entries: Dirent[];
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch (error) {
    const reason = isErrno(error, "ENOENT") ? "Folder not found" : isErrno(error, "ENOTDIR") ? "Not a folder"
      : isErrno(error, "EACCES") || isErrno(error, "EPERM") ? "No permission to read" : ["ELOOP", "ENAMETOOLONG"].some((code) => isErrno(error, code)) ? "Cannot read" : undefined;
    if (!reason) throw error;
    throw new FolderError(`${reason}: ${compactPath(dir)}`);
  }
  const names = folderNames(entries);
  const listed = names.slice(0, limit);
  const repos = await Promise.all(listed.map((name) => isRepository(join(dir, name))));
  return {
    path: dir, shown: compactPath(dir), name: basename(dir) || dir, ...(dirname(dir) === dir ? {} : { parent: dirname(dir) }),
    // Its own entries say it; a linked worktree has a `.git` file.
    repo: entries.some((entry) => entry.name === ".git"),
    folders: listed.map((name, index) => ({ name, repo: repos[index]! })), more: names.length - listed.length,
  };
}

/** macOS can ask for permission before anything looks inside these; listing the home folder must not wait for that. */
const PROTECTED = new Set(["Desktop", "Documents", "Downloads", "Movies", "Music", "Pictures"]);

async function isRepository(dir: string): Promise<boolean> {
  if (dirname(dir) === homedir() && PROTECTED.has(basename(dir))) return false;
  return access(join(dir, ".git")).then(() => true, () => false);
}

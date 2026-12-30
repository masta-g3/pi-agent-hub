import { isUtf8 } from "node:buffer";
import { lstat, realpath } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { isErrno } from "../core/atomic-json.js";
import { handoffEvidence, isDocument } from "../core/row-lead.js";
import type { RuntimeSession } from "../core/types.js";
import { LIST_TIME, readRepo, repositoryRoot, withheld, worktreeFolder } from "./changed-files.js";
import { bounded, checkedPath, contained, git, HIDDEN, INPUT_LIMIT, patch, readable, ReviewError, unavailable, workingBytes } from "./git-reader.js";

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

/** A patch against the last commit, or the whole text of a file it cannot compare: a new one (`added`), or an unchanged document. */
export type HandoffFile = string | { text: string; path: string; added?: true };

/** The file inside the session's own folders, or in the same folder of a linked worktree of their repositories. */
async function located(session: RuntimeSession, artifact: string, signal: AbortSignal): Promise<Awaited<ReturnType<typeof checkedPath>>> {
  if (artifact.split(sep).includes("..")) unavailable();
  const path = resolve(session.cwd, artifact);
  const folders = [session.cwd, ...session.additionalCwds ?? []];
  try {
    for (const folder of folders) {
      if (contained(folder, path) || contained(await realpath(folder).catch(() => folder), path)) return await checkedPath(folder, path);
    }
    let tree = dirname(path);
    while (!await lstat(join(tree, ".git")).catch(() => undefined)) {
      if (tree === dirname(tree)) throw new ReviewError(OUTSIDE);
      tree = dirname(tree);
    }
    const base = await worktreeFolder(tree, folders, signal);
    const file = base && join(await realpath(tree), relative(tree, path));
    if (!base || !contained(base, file!)) throw new ReviewError(OUTSIDE);
    return await checkedPath(base, file!);
  } catch (error) {
    if (isErrno(error, "ENOENT")) throw new ReviewError("This file no longer exists.");
    throw error;
  }
}
const OUTSIDE = "This file is outside the session's folders.";

async function compare(session: RuntimeSession, artifact: string, signal: AbortSignal): Promise<HandoffFile> {
  const checked = await located(session, artifact, signal);
  const root = await repositoryRoot(checked.base, signal);
  if (!contained(root, checked.file)) unavailable();
  const path = relative(root, checked.file);
  const after = await workingBytes(checked);
  // The question Changed files asks, so a moved secret stays hidden here too.
  const repo = await readRepo(session, root, signal, { baseOptional: true });
  if (withheld(repo, path, after)) throw new ReviewError(`${HIDDEN}.`);
  const { env } = repo;
  const head = (await git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], signal, 8192, { env, none: true })).toString().trim();
  if (head && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) unavailable();
  if (!repo.changes.some((change) => change.untracked && change.path === path)) {
    const index = await git(root, ["ls-files", "--stage", "-z", "--", path], signal, 8192, { env });
    // Neither tracked nor listed as new.
    if (!index.length) throw new ReviewError("Git ignores this file, so Hub does not show it.");
    entry(index, path, "index");
  }
  const tree = head ? await git(root, ["ls-tree", "-z", head, "--", path], signal, 8192, { env }) : Buffer.alloc(0);
  if (!tree.length) return { text: readable(after), path, added: true };
  const before = await git(root, ["cat-file", "blob", entry(tree, path, "tree")], signal, INPUT_LIMIT, { env });
  if (withheld(repo, path, before)) throw new ReviewError(`${HIDDEN}.`);
  // A document is for reading, also once it is committed.
  if (isDocument(path) && before.equals(after)) return { text: readable(after), path };
  return patch(before, after, path, signal);
}

/** Read-only, explicit review of the current working file, against HEAD when it has the file; never the index's contents. */
export async function readHandoffDiff(session: RuntimeSession, token: string): Promise<HandoffFile> {
  const evidence = handoffEvidence(session);
  const artifact = session.context?.attention?.artifact;
  if (evidence?.kind !== "file" || evidence.token !== token || !artifact) throw new ReviewError("Handoff changed. Select it again.");
  return bounded(async (signal) => {
    const result = await compare(session, artifact, signal);
    if (handoffEvidence(session)?.token !== token) throw new ReviewError("Handoff changed. Select it again.");
    return result;
  }, { limit: LIST_TIME });
}

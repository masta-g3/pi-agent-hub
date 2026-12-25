import { isUtf8 } from "node:buffer";
import { relative } from "node:path";
import { handoffEvidence } from "../core/row-lead.js";
import type { RuntimeSession } from "../core/types.js";
import { LIST_TIME, readRepo, repositoryRoot, withheld } from "./changed-files.js";
import { bounded, checkedPath, contained, git, HIDDEN, INPUT_LIMIT, patch, ReviewError, unavailable, workingBytes } from "./git-reader.js";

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

async function compare(session: RuntimeSession, artifact: string, signal: AbortSignal): Promise<string> {
  const checked = await checkedPath(session.cwd, artifact);
  const root = await repositoryRoot(checked.base, signal);
  if (!contained(root, checked.file)) unavailable();
  const path = relative(root, checked.file);
  const after = await workingBytes(checked);
  // The question Changed files asks, so a moved secret stays hidden here too.
  const repo = await readRepo(session, root, signal, { baseOptional: true });
  if (withheld(repo, path, after)) throw new ReviewError(`${HIDDEN}.`);
  const { env } = repo;
  const head = (await git(root, ["rev-parse", "--verify", "HEAD^{commit}"], signal, 8192, { env })).toString().trim();
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) unavailable();
  entry(await git(root, ["ls-files", "--stage", "-z", "--", path], signal, 8192, { env }), path, "index");
  const tree = await git(root, ["ls-tree", "-z", head, "--", path], signal, 8192, { env });
  const before = tree.length ? await git(root, ["cat-file", "blob", entry(tree, path, "tree")], signal, INPUT_LIMIT, { env }) : Buffer.alloc(0);
  if (withheld(repo, path, before)) throw new ReviewError(`${HIDDEN}.`);
  return patch(before, after, path, signal);
}

/** Read-only, explicit review of the current working file against HEAD, never the index's contents. */
export async function readHandoffDiff(session: RuntimeSession, token: string): Promise<string> {
  const evidence = handoffEvidence(session);
  const artifact = session.context?.attention?.artifact;
  if (evidence?.kind !== "file" || evidence.token !== token || !artifact) throw new ReviewError("Handoff changed. Select it again.");
  return bounded(async (signal) => {
    const result = await compare(session, artifact, signal);
    if (handoffEvidence(session)?.token !== token) throw new ReviewError("Handoff changed. Select it again.");
    return result;
  }, { limit: LIST_TIME });
}

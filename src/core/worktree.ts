import { execFile } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { errorMessage, isErrno } from "./atomic-json.js";
import { worktreePath, worktreesDir } from "./paths.js";
import { nextUpdatedAt } from "./session-version.js";
import type { ManagedSession, ManagedWorktree } from "./types.js";

const execFileAsync = promisify(execFile);

export interface CreateWorktreesInput {
  cwds: string[];
  sessionId: string;
  branch: string;
  env?: NodeJS.ProcessEnv;
}

export interface CreatedWorktree {
  cwd: string;
  worktreePath: string;
  worktreeRepoRoot: string;
  worktreeBranch: string;
  worktreeBaseBranch: string;
  worktreeOwnedByHub: true;
  role?: "primary" | "additional";
}

export interface CreatedWorktrees {
  cwd: string;
  additionalCwds?: string[];
  worktrees: ManagedWorktree[];
  primary: CreatedWorktree;
}

export interface FinishWorktreeInput {
  session: ManagedSession;
  env?: NodeJS.ProcessEnv;
}

export interface WorktreeOperationEvidence {
  worktree: ManagedWorktree;
  merged: boolean;
  removed: boolean;
  branchDeleted: boolean;
  failedOperation?: "merge" | "remove" | "branch-delete";
  issue?: string;
}

export interface FinishedWorktrees {
  finished: ManagedWorktree[];
  evidence: WorktreeOperationEvidence[];
}

export class PartialWorktreeFailure extends Error {
  constructor(message: string, readonly finished: ManagedWorktree[], readonly remaining: ManagedWorktree[], readonly evidence: WorktreeOperationEvidence[] = []) {
    super(message);
  }
}

class WorktreeOperationError extends Error {
  constructor(message: string, readonly evidence: WorktreeOperationEvidence) { super(message); }
}

export async function createOwnedWorktrees(input: CreateWorktreesInput): Promise<CreatedWorktrees> {
  const branch = input.branch.trim();
  if (!branch) throw new Error("Worktree branch is required");
  if (!input.cwds.length) throw new Error("Project path is required");

  const repos: Array<{ root: string; baseBranch: string; target: string; role: "primary" | "additional" }> = [];
  const seenRoots = new Set<string>();
  const seenTargets = new Set<string>();
  for (const cwd of input.cwds) {
    const root = await repoRoot(resolve(cwd));
    if (seenRoots.has(root)) continue;
    seenRoots.add(root);
    await validateBranchName(root, branch);
    if (await branchExists(root, branch)) throw new Error(`Branch already exists in ${root}: ${branch}`);
    const baseBranch = await currentBranch(root);
    if (!baseBranch) throw new Error(`Cannot create worktree from detached HEAD in ${root}`);
    const target = worktreePath(basename(root), input.sessionId, branchSlug(branch), input.env);
    if (seenTargets.has(resolve(target))) throw new Error(`Duplicate worktree target: ${target}`);
    seenTargets.add(resolve(target));
    if (await pathExists(target)) throw new Error(`Worktree path already exists: ${target}`);
    repos.push({ root, baseBranch, target, role: repos.length === 0 ? "primary" : "additional" });
  }
  if (!repos.length) throw new Error("Project path is required");

  const created: CreatedWorktree[] = [];
  try {
    for (const repo of repos) {
      await mkdir(dirname(repo.target), { recursive: true });
      await addWorktree(repo.root, branch, repo.target);
      created.push({
        cwd: repo.target,
        worktreePath: repo.target,
        worktreeRepoRoot: repo.root,
        worktreeBranch: branch,
        worktreeBaseBranch: repo.baseBranch,
        worktreeOwnedByHub: true,
        role: repo.role,
      });
    }
  } catch (error) {
    const rollbackErrors = await rollbackCreatedWorktrees(created, input.env);
    if (rollbackErrors.length) throw new Error(`${errorMessage(error)}; rollback failed: ${rollbackErrors.map(errorMessage).join("; ")}`);
    throw error;
  }

  const [primary, ...additional] = created;
  if (!primary) throw new Error("Project path is required");
  return {
    cwd: primary.worktreePath,
    ...(additional.length ? { additionalCwds: additional.map((item) => item.worktreePath) } : {}),
    worktrees: created.map(toManagedWorktree),
    primary,
  };
}

/** Git keeps the new branch, and after a failed hook the worktree too, when the checkout fails: both go, or the error names what stays. */
async function addWorktree(root: string, branch: string, target: string): Promise<void> {
  try {
    await git(root, ["worktree", "add", "-b", branch, target]);
  } catch (error) {
    await gitOk(root, ["worktree", "remove", "--force", target]);
    // `-d` refuses a branch that holds commits of its own or is checked out elsewhere.
    await gitOk(root, ["branch", "-d", branch]);
    const kept = await branchExists(root, branch) ? `; branch ${branch} remains there` : "";
    throw new Error(`Cannot create worktree in ${root}: ${errorMessage(error)}${kept}`);
  }
}

export async function finishOwnedWorktrees(input: FinishWorktreeInput): Promise<FinishedWorktrees> {
  await assertWorktreesReady(input.session, input.env);
  return runInFinishOrder(input.session, (worktree) => finishOne(worktree, input.env), (repo) => `Finish failed for ${repo}: `);
}

export async function removeOwnedWorktrees(session: ManagedSession, env: NodeJS.ProcessEnv = process.env): Promise<FinishedWorktrees> {
  await assertWorktreesClean(session, env, "Worktree has uncommitted changes; commit or stash before removing");
  return runInFinishOrder(session, (worktree) => removeOne(worktree, env), (repo) => `Remove failed for ${repo}; worktree was kept: `);
}

/** Runs `operation` on each worktree, additional repos first; the first failure stops the run with what finished so far. */
async function runInFinishOrder(session: ManagedSession, operation: (worktree: ManagedWorktree) => Promise<WorktreeOperationEvidence>, failurePrefix: (repo: string) => string): Promise<FinishedWorktrees> {
  const ordered = finishOrder(sessionWorktrees(session));
  const finished: ManagedWorktree[] = [];
  const evidence: WorktreeOperationEvidence[] = [];
  for (const worktree of ordered) {
    try {
      evidence.push(await operation(worktree));
      finished.push(worktree);
    } catch (error) {
      if (error instanceof WorktreeOperationError) evidence.push(error.evidence);
      const remaining = ordered.filter((item) => !finished.includes(item));
      throw new PartialWorktreeFailure(`${failurePrefix(basename(worktree.repoRoot))}${errorMessage(error)}`, finished, remaining, evidence);
    }
  }
  return { finished, evidence };
}

export async function assertWorktreesReady(session: ManagedSession, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  await assertWorktreesClean(session, env, "Worktree has uncommitted changes; commit or stash before finishing");
  for (const worktree of sessionWorktrees(session)) {
    if (await hasUncommittedChanges(worktree.repoRoot, { ignorePiState: true })) throw new Error("Base repo has uncommitted changes; clean it before finishing");
  }
}

export async function assertWorktreesClean(session: ManagedSession, env: NodeJS.ProcessEnv = process.env, message = "Worktree has uncommitted changes; commit or stash before finishing"): Promise<void> {
  const worktrees = sessionWorktrees(session);
  if (!worktrees.length || session.worktreeOwnedByHub !== true) throw new Error("Selected session is not a hub-owned worktree");
  for (const worktree of worktrees) {
    assertOwnedWorktreePath(worktree.path, env);
    if (await hasUncommittedChanges(worktree.path)) throw new Error(message);
  }
}

export async function hasUncommittedChanges(cwd: string, options: { ignorePiState?: boolean } = {}): Promise<boolean> {
  const lines = (await git(cwd, ["status", "--porcelain"])).split(/\r?\n/).filter(Boolean);
  if (!options.ignorePiState) return lines.length > 0;
  return lines.some((line) => !isRootPiStatusLine(line));
}

export async function validateBranchName(cwd: string, branch: string): Promise<void> {
  if (!branch.trim()) throw new Error("Worktree branch is required");
  // It also expands shorthands such as `@{-1}` to another branch, which a failed start would then clean up.
  const name = (await git(cwd, ["check-ref-format", "--branch", branch.trim()])).replace(/\r?\n$/u, "");
  if (name !== branch.trim()) throw new Error(`Not a new branch name: ${branch.trim()}`);
}

export function branchSlug(branch: string): string {
  const slug = branch.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "worktree";
}

export function isWorktreeSession(session: ManagedSession): boolean {
  return sessionWorktrees(session).length > 0;
}

export function sessionWorktrees(session: ManagedSession): ManagedWorktree[] {
  if (session.worktrees?.length) return session.worktrees;
  if (!session.worktreePath || !session.worktreeRepoRoot || !session.worktreeBranch || !session.worktreeBaseBranch || session.worktreeOwnedByHub !== true) return [];
  return [{ path: session.worktreePath, repoRoot: session.worktreeRepoRoot, branch: session.worktreeBranch, baseBranch: session.worktreeBaseBranch, role: "primary" }];
}

export function primaryWorktree(session: ManagedSession): ManagedWorktree | undefined {
  return sessionWorktrees(session).find((item) => item.role === "primary") ?? sessionWorktrees(session)[0];
}

export function remainingWorktreeSession(session: ManagedSession, removed: ManagedWorktree[]): ManagedSession {
  const removedPaths = new Set(removed.map((item) => item.path));
  const worktrees = sessionWorktrees(session).filter((item) => !removedPaths.has(item.path));
  const primary = primaryWorktree({ ...session, worktrees });
  return {
    ...session,
    cwd: primary?.path ?? session.cwd,
    additionalCwds: worktrees.filter((item) => item.path !== primary?.path).map((item) => item.path),
    worktrees: worktrees.length ? worktrees : undefined,
    worktreePath: primary?.path,
    worktreeRepoRoot: primary?.repoRoot,
    worktreeBranch: primary?.branch,
    worktreeBaseBranch: primary?.baseBranch,
    updatedAt: nextUpdatedAt(session.updatedAt),
  };
}

async function finishOne(worktree: ManagedWorktree, env: NodeJS.ProcessEnv = process.env): Promise<WorktreeOperationEvidence> {
  const evidence: WorktreeOperationEvidence = { worktree, merged: false, removed: false, branchDeleted: false };
  assertOwnedWorktreePath(worktree.path, env);
  await assertClean(worktree.path, "Worktree has uncommitted changes; commit or stash before finishing");
  await assertClean(worktree.repoRoot, "Base repo has uncommitted changes; clean it before finishing", { ignorePiState: true });
  const originalBranch = await currentBranch(worktree.repoRoot);
  await git(worktree.repoRoot, ["checkout", worktree.baseBranch]);
  try {
    await git(worktree.repoRoot, ["merge", "--no-ff", "--no-edit", worktree.branch]);
    evidence.merged = true;
  } catch (error) {
    await gitOk(worktree.repoRoot, ["merge", "--abort"]);
    if (originalBranch) await gitOk(worktree.repoRoot, ["checkout", originalBranch]);
    throw new WorktreeOperationError(`Merge failed; worktree was kept: ${errorMessage(error)}`, { ...evidence, failedOperation: "merge", issue: errorMessage(error) });
  }
  try {
    await removeWorktreeAndBranch(worktree, evidence, "-d");
  } catch (error) {
    if (originalBranch) await gitOk(worktree.repoRoot, ["checkout", originalBranch]);
    throw error;
  }
  if (originalBranch && originalBranch !== worktree.branch) await gitOk(worktree.repoRoot, ["checkout", originalBranch]);
  return evidence;
}

async function removeOne(worktree: ManagedWorktree, env: NodeJS.ProcessEnv): Promise<WorktreeOperationEvidence> {
  const evidence: WorktreeOperationEvidence = { worktree, merged: false, removed: false, branchDeleted: false };
  assertOwnedWorktreePath(worktree.path, env);
  await assertClean(worktree.path, "Worktree has uncommitted changes; commit or stash before removing");
  await removeWorktreeAndBranch(worktree, evidence, "-D");
  return evidence;
}

/** Throws only when the worktree stays; a kept branch is recorded in `evidence`. Finish deletes merged branches (`-d`), discard forces (`-D`). */
async function removeWorktreeAndBranch(worktree: ManagedWorktree, evidence: WorktreeOperationEvidence, branchDelete: "-d" | "-D"): Promise<void> {
  try {
    await git(worktree.repoRoot, ["worktree", "remove", worktree.path]);
    await git(worktree.repoRoot, ["worktree", "prune"]);
    await assertWorktreeRemoved(worktree);
    evidence.removed = true;
  } catch (error) {
    throw new WorktreeOperationError(errorMessage(error), { ...evidence, failedOperation: "remove", issue: errorMessage(error) });
  }
  evidence.branchDeleted = await gitOk(worktree.repoRoot, ["branch", branchDelete, worktree.branch]);
  if (!evidence.branchDeleted) {
    evidence.failedOperation = "branch-delete";
    evidence.issue = "Branch was retained after worktree cleanup";
  }
}

async function assertWorktreeRemoved(worktree: ManagedWorktree): Promise<void> {
  if (await pathExists(worktree.path)) throw new Error(`Worktree path still exists after removal: ${worktree.path}`);
  const listed = await git(worktree.repoRoot, ["worktree", "list", "--porcelain"]);
  const paths = listed.split(/\r?\n/).filter((line) => line.startsWith("worktree ")).map((line) => resolve(line.slice("worktree ".length)));
  if (paths.includes(resolve(worktree.path))) throw new Error(`Worktree is still registered after removal: ${worktree.path}`);
}

async function assertClean(cwd: string, message: string, options: { ignorePiState?: boolean } = {}): Promise<void> {
  if (await hasUncommittedChanges(cwd, options)) throw new Error(message);
}

async function repoRoot(cwd: string): Promise<string> {
  try {
    return resolve((await git(cwd, ["rev-parse", "--show-toplevel"])).trim());
  } catch {
    throw new Error(`Project path is not a Git repository: ${cwd}`);
  }
}

async function currentBranch(cwd: string): Promise<string> {
  return (await git(cwd, ["branch", "--show-current"])).trim();
}

function finishOrder(worktrees: ManagedWorktree[]): ManagedWorktree[] {
  return [...worktrees.filter((item) => item.role !== "primary"), ...worktrees.filter((item) => item.role === "primary")];
}

function toManagedWorktree(created: CreatedWorktree): ManagedWorktree {
  return {
    path: created.worktreePath,
    repoRoot: created.worktreeRepoRoot,
    branch: created.worktreeBranch,
    baseBranch: created.worktreeBaseBranch,
    role: created.role ?? "primary",
  };
}

async function rollbackCreatedWorktrees(created: CreatedWorktree[], env: NodeJS.ProcessEnv = process.env): Promise<unknown[]> {
  const errors: unknown[] = [];
  for (const worktree of [...created].reverse()) {
    try {
      await removeOne(toManagedWorktree(worktree), env);
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

function assertOwnedWorktreePath(path: string, env: NodeJS.ProcessEnv = process.env): void {
  const root = resolve(worktreesDir(env));
  const target = resolve(path);
  const diff = relative(root, target);
  if (!diff || diff.startsWith("..") || isAbsolute(diff)) throw new Error("Selected session is not a hub-owned worktree");
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
}

async function branchExists(cwd: string, branch: string): Promise<boolean> {
  return gitOk(cwd, ["show-ref", "--verify", `refs/heads/${branch}`]);
}

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const result = await execFileAsync("git", args, { cwd, encoding: "utf8" });
    return result.stdout;
  } catch (error) {
    throw new Error(gitError(args, error));
  }
}

async function gitOk(cwd: string, args: string[]): Promise<boolean> {
  try {
    await git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

function gitError(args: string[], error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const failed = error as { stderr?: string; stdout?: string; message?: string };
    return failed.stderr?.trim() || failed.stdout?.trim() || failed.message || `git ${args.join(" ")} failed`;
  }
  return String(error);
}

function isRootPiStatusLine(line: string): boolean {
  const path = line.slice(3);
  return path === ".pi" || path.startsWith(".pi/");
}

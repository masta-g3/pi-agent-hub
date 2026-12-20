import { mkdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { isErrno } from "./atomic-json.js";
import { multiRepoWorkspacePath } from "./paths.js";
import { primaryWorktree } from "./worktree.js";
import { renderWorktreeGuidance } from "./worktree-context.js";
import type { ManagedSession } from "./types.js";

const CONTEXT_FILE_CANDIDATES = ["AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

export function isMultiRepo(session: Pick<ManagedSession, "additionalCwds" | "workspaceCwd">): boolean {
  return Boolean(session.additionalCwds?.length || session.workspaceCwd);
}

export function allProjectCwds(session: Pick<ManagedSession, "cwd" | "additionalCwds">): string[] {
  return [session.cwd, ...(session.additionalCwds ?? [])];
}

export function effectiveSessionCwd(session: ManagedSession): string {
  if (!session.additionalCwds?.length) return session.cwd;
  return session.workspaceCwd ?? multiRepoWorkspaceDir(session.id);
}

export function projectStateCwd(session: Pick<ManagedSession, "cwd">): string {
  return session.cwd;
}

export function normalizeAdditionalCwds(primary: string, additional: string[] | undefined): string[] {
  const primaryPath = resolve(primary);
  const seen = new Set([primaryPath]);
  const out: string[] = [];
  for (const input of additional ?? []) {
    const cleaned = stripQuotes(input.trim());
    if (!cleaned) continue;
    const value = resolve(cleaned);
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function dedupeBasenames(paths: string[]): string[] {
  const counts = new Map<string, number>();
  return paths.map((path) => {
    const base = basename(path) || "repo";
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  });
}

export function multiRepoWorkspaceDir(sessionId: string, env: NodeJS.ProcessEnv = process.env): string {
  return multiRepoWorkspacePath(sessionId, env);
}

export async function ensureMultiRepoWorkspace(session: ManagedSession, env: NodeJS.ProcessEnv = process.env): Promise<ManagedSession> {
  const inputPaths = allProjectCwds(session);
  if (!session.additionalCwds?.length) return { ...session, additionalCwds: undefined, workspaceCwd: undefined };

  const paths = await canonicalProjectPaths(inputPaths);
  const primary = paths[0];
  if (!primary) throw new Error("Primary project path is required");
  const additional = dedupeCanonicalProjects(primary, paths.slice(1));
  if (!additional.length) return { ...session, cwd: primary.path, additionalCwds: undefined, workspaceCwd: undefined };

  const workspaceCwd = multiRepoWorkspaceDir(session.id, env);
  assertOwnedWorkspace(session.id, workspaceCwd, env);
  await rm(workspaceCwd, { recursive: true, force: true });
  await mkdir(workspaceCwd, { recursive: true });
  const primaryPiPath = session.worktreeOwnedByHub === true ? join(primaryWorktree(session)?.repoRoot ?? primary.path, ".pi") : join(primary.path, ".pi");
  await mkdir(primaryPiPath, { recursive: true });

  const projectPaths = [primary.path, ...additional.map((item) => item.path)];
  const linkNames = dedupeBasenames(projectPaths);
  for (let i = 0; i < projectPaths.length; i += 1) {
    await symlink(projectPaths[i]!, join(workspaceCwd, linkNames[i]!), "dir");
  }
  await symlink(primaryPiPath, join(workspaceCwd, ".pi"), "dir");
  await writeWorkspaceContextFile(workspaceCwd, projectPaths, linkNames, session);

  return {
    ...session,
    cwd: primary.path,
    additionalCwds: additional.map((item) => item.path),
    workspaceCwd,
  };
}

export async function removeMultiRepoWorkspace(session: ManagedSession, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const workspaceCwd = session.workspaceCwd ?? (session.additionalCwds?.length ? multiRepoWorkspaceDir(session.id, env) : undefined);
  if (!workspaceCwd) return;
  assertOwnedWorkspace(session.id, workspaceCwd, env);
  await rm(workspaceCwd, { recursive: true, force: true });
}

async function canonicalProjectPaths(paths: string[]): Promise<Array<{ path: string; real: string }>> {
  const out: Array<{ path: string; real: string }> = [];
  for (const path of paths) {
    const resolved = resolve(path);
    const info = await stat(resolved).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) throw new Error(`Project path does not exist: ${resolved}`);
      throw error;
    });
    if (!info.isDirectory()) throw new Error(`Project path is not a directory: ${resolved}`);
    out.push({ path: resolved, real: await realpath(resolved) });
  }
  return out;
}

function dedupeCanonicalProjects(primary: { path: string; real: string }, additional: Array<{ path: string; real: string }>): Array<{ path: string; real: string }> {
  const seen = new Set([primary.real]);
  const out: Array<{ path: string; real: string }> = [];
  for (const item of additional) {
    if (seen.has(item.real)) continue;
    seen.add(item.real);
    out.push(item);
  }
  return out;
}

async function writeWorkspaceContextFile(workspaceCwd: string, projectPaths: string[], linkNames: string[], session: ManagedSession): Promise<void> {
  const entries: Array<{ repoPath: string; linkName: string; contextPath: string; content: string }> = [];
  for (let i = 0; i < projectPaths.length; i += 1) {
    const context = await readProjectContextFile(projectPaths[i]!);
    if (!context) continue;
    entries.push({ repoPath: projectPaths[i]!, linkName: linkNames[i]!, contextPath: context.path, content: context.content });
  }
  if (!entries.length && !session.workspaceInstructions) return;
  await writeFile(join(workspaceCwd, "AGENTS.md"), renderWorkspaceContextFile(entries, session), "utf8");
}

async function readProjectContextFile(projectPath: string): Promise<{ path: string; content: string } | undefined> {
  for (const filename of CONTEXT_FILE_CANDIDATES) {
    const path = join(projectPath, filename);
    try {
      return { path, content: await readFile(path, "utf8") };
    } catch (error) {
      if (isErrno(error, "ENOENT")) continue;
      throw error;
    }
  }
  return undefined;
}

function renderWorkspaceContextFile(entries: Array<{ repoPath: string; linkName: string; contextPath: string; content: string }>, session: ManagedSession): string {
  const worktreeGuidance = renderWorktreeGuidance(session);
  return [
    "# Multi-repo workspace instructions",
    "",
    "Generated by pi-agent-hub for this multi-repo workspace. Source repositories are not modified.",
    "Treat each linked repository as an independent project. Store repository-specific state, including `agent-work/`, inside that repository's workspace link—not at this workspace root.",
    ...(worktreeGuidance ? ["", worktreeGuidance] : []),
    ...(session.workspaceInstructions ? ["", "## Workspace instructions", "", session.workspaceInstructions] : []),
    "",
    ...entries.flatMap((entry) => [
      `## Repository: ${entry.linkName}`,
      "",
      `Path: ${entry.repoPath}`,
      `Workspace link: ${entry.linkName}`,
      `Source context: ${entry.contextPath}`,
      "",
      entry.content.trimEnd(),
      "",
    ]),
  ].join("\n");
}

function assertOwnedWorkspace(sessionId: string, workspaceCwd: string, env: NodeJS.ProcessEnv): void {
  const expected = multiRepoWorkspaceDir(sessionId, env);
  if (resolve(workspaceCwd) !== resolve(expected)) throw new Error(`Refusing to remove non-owned workspace: ${workspaceCwd}`);
}

function stripQuotes(value: string): string {
  if ((value.startsWith("'") && value.endsWith("'")) || (value.startsWith('"') && value.endsWith('"'))) return value.slice(1, -1);
  return value;
}

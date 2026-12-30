import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { STATE_DIR_BASENAME, STATE_ENV } from "./names.js";

export function agentDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"));
}

export function sessionsStateDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env[STATE_ENV] ?? join(agentDir(env), STATE_DIR_BASENAME));
}

export function usageDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "usage");
}

export function registryPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "registry.json");
}

export function uiStatePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "ui-state.json");
}

export function heartbeatDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "heartbeats");
}

export function heartbeatPath(sessionId: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(heartbeatDir(env), `${sessionId}.json`);
}

/** A helper's running compaction, beside its heartbeat, which its producer owns; the orphan sweep covers both. */
export function helperCompactionPath(sessionId: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(heartbeatDir(env), `${sessionId}.compaction.json`);
}

export function sessionMetadataDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "session-metadata");
}

export function webPushPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "web-push.json");
}

export function projectColorsPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "project-colors.json");
}

export function repoHistoryPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "repo-history.json");
}

export function sessionFavoritesPath(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "session-favorites.json");
}

export function multiRepoWorkspacesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "workspaces");
}

export function multiRepoWorkspacePath(sessionId: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(multiRepoWorkspacesDir(env), sessionId);
}

export function worktreesDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(sessionsStateDir(env), "worktrees");
}

/** Where the shared ticket workflow keeps its worktrees; Hub does not own them. */
export function ticketWorktreesDir(env: NodeJS.ProcessEnv = process.env): string {
  return resolve(env.AGENT_WORKTREES_DIR ?? join(homedir(), ".local", "share", "agent-worktrees"));
}

/** A folder made for one session or ticket (a worktree or a multi-repo workspace), so never one to offer for a new session. */
export function isTemporaryCheckout(path: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return [worktreesDir(env), multiRepoWorkspacesDir(env), ticketWorktreesDir(env)].some((root) => path === root || path.startsWith(root + sep));
}

export function worktreePath(repoName: string, sessionId: string, branchSlug: string, env: NodeJS.ProcessEnv = process.env): string {
  return join(worktreesDir(env), repoName, `${sessionId.slice(0, 12)}-${branchSlug}`);
}

export function projectSessionsDir(cwd: string): string {
  return join(resolve(cwd), ".pi", "sessions");
}

export function projectSkillsStatePath(cwd: string): string {
  return join(projectSessionsDir(cwd), "skills.json");
}

export function projectMcpStatePath(cwd: string): string {
  return join(projectSessionsDir(cwd), "mcp.json");
}

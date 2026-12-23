import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { loadStore, readStore, updateStore, withLockDir, type JsonStore, type StoreRead } from "./atomic-json.js";
import { multiRepoWorkspaceDir, normalizeAdditionalCwds } from "./multi-repo.js";
import { MANAGED_SESSION_PREFIX } from "./names.js";
import { registryPath } from "./paths.js";
import { nextUpdatedAt } from "./session-version.js";
import type { SessionsRegistry, ManagedSession } from "./types.js";

export const emptyRegistry = (): SessionsRegistry => ({ version: 1, sessions: [] });

function registryStore(path: string): JsonStore<SessionsRegistry> {
  return {
    path,
    // Shared with pi-tmux-subagents, which locks the same directory with a bare mkdir.
    lockPath: registryLockPath(path),
    durable: true,
    empty: emptyRegistry,
    parse: (registry) => {
      if (registry.version !== 1 || !Array.isArray(registry.sessions)) {
        throw new Error(`Unsupported registry format: ${path}`);
      }
      return registry;
    },
    snapshot: (registry) => JSON.stringify(registry),
  };
}

export function registryLockPath(path = registryPath()): string {
  return join(dirname(path), "registry.lock");
}

/** Holds the registry lock without writing: for a check that must not race a registry change. */
export function withRegistryLock<T>(fn: () => Promise<T>, path = registryPath()): Promise<T> {
  return withLockDir(registryLockPath(path), fn);
}

export async function loadRegistry(path = registryPath()): Promise<SessionsRegistry> {
  return loadStore(registryStore(path));
}

/** The registry with the exact text it was parsed from, for a later `updateRegistry()` basis. */
export async function readRegistry(path = registryPath()): Promise<StoreRead<SessionsRegistry>> {
  return readStore(registryStore(path));
}

export async function updateRegistry(
  mutate: (registry: SessionsRegistry) => SessionsRegistry | void,
  path = registryPath(),
  /** An unmutated `readRegistry()` result: skips the locked parse only when the file is byte-identical. */
  basis?: StoreRead<SessionsRegistry>,
): Promise<SessionsRegistry> {
  return updateStore(registryStore(path), mutate, basis);
}

export interface NewSessionInput {
  cwd: string;
  group?: string;
  additionalCwds?: string[];
  workspaceInstructions?: string;
  now?: number;
}

export function createSessionRecord(input: NewSessionInput): ManagedSession {
  const now = input.now ?? Date.now();
  const cwd = resolve(input.cwd);
  const id = randomUUID();
  const title = provisionalSessionTitle(cwd);
  const additionalCwds = normalizeAdditionalCwds(cwd, input.additionalCwds);
  return {
    id,
    title,
    cwd,
    ...(additionalCwds.length ? { additionalCwds, workspaceCwd: multiRepoWorkspaceDir(id) } : {}),
    ...(additionalCwds.length && input.workspaceInstructions ? { workspaceInstructions: input.workspaceInstructions } : {}),
    group: normalizeGroup(input.group),
    tmuxSession: tmuxSessionName(id),
    status: "starting",
    unopened: true,
    createdAt: now,
    updatedAt: now,
  };
}

export function provisionalSessionTitle(cwd: string): string {
  return `New · ${basename(resolve(cwd)) || "pi-session"}`;
}

export function availableSessionTitle(base: string, sessions: readonly Pick<ManagedSession, "title">[]): string {
  const titles = new Set(sessions.map((session) => session.title));
  let title = base;
  for (let suffix = 2; titles.has(title); suffix += 1) title = `${base} · ${suffix}`;
  return title;
}

export function normalizeGroup(group: string | undefined): string {
  const value = group?.trim() || "default";
  if (value.includes("/")) throw new Error("Group names are flat labels; '/' is not supported");
  return value;
}

export function tmuxSessionName(id: string): string {
  return `${MANAGED_SESSION_PREFIX}${id.slice(0, 12)}`;
}

export function renameGroup(registry: SessionsRegistry, from: string, to: string, now = Date.now()): SessionsRegistry {
  const group = normalizeGroup(to);
  if (group === from) return registry;
  return {
    ...registry,
    sessions: registry.sessions.map((session) =>
      session.group === from ? { ...session, group, updatedAt: nextUpdatedAt(session.updatedAt, now) } : session,
    ),
  };
}

/** Resolve the edge only while both managed rows still name their original Pi conversations. */
export function historicalForkSource<T extends ManagedSession>(registry: { sessions: readonly T[] }, id: string): T | undefined {
  const child = registry.sessions.find(row => row.id === id);
  const origin = child?.forkOrigin;
  if (!origin || child?.pendingFork || child?.piSessionId !== origin.piSessionId) return;
  return registry.sessions.find(row => row.id === origin.sourceId && row.piSessionId === origin.sourcePiSessionId);
}

/** The sessions made by editing a message of this exact original, oldest first; the same edge read from its other end. */
export function historicalForks<T extends ManagedSession>(registry: { sessions: readonly T[] }, sourceId: string): T[] {
  return registry.sessions
    .filter(row => row.kind !== "subagent" && row.forkOrigin?.sourceId === sourceId && historicalForkSource(registry, row.id))
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

export function upsertSession(registry: SessionsRegistry, session: ManagedSession): SessionsRegistry {
  const index = registry.sessions.findIndex((item) => item.id === session.id);
  if (index === -1) return { ...registry, sessions: [...registry.sessions, session] };
  const sessions = registry.sessions.slice();
  sessions[index] = session;
  return { ...registry, sessions };
}

export function removeSession(registry: SessionsRegistry, id: string): { registry: SessionsRegistry; removed: ManagedSession } {
  const index = registry.sessions.findIndex((session) => session.id === id);
  if (index === -1) throw new Error(`Unknown session: ${id}`);
  const sessions = registry.sessions.slice();
  const [removed] = sessions.splice(index, 1);
  if (!removed) throw new Error(`Unknown session: ${id}`);
  return { registry: { ...registry, sessions }, removed };
}

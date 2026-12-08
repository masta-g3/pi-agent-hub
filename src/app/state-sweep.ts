import { lstat, readdir, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isErrno, processIsAlive } from "../core/atomic-json.js";
import { tmuxSessionName, loadRegistry, withRegistryLock } from "../core/registry.js";
import { heartbeatDir, sessionsStateDir } from "../core/paths.js";
import { probeSocket } from "../core/session-interaction.js";
import { listSessions, type TmuxPresenceResult } from "../core/tmux.js";

/** A state file this old with no registry row is an orphan. */
export const ORPHAN_AGE_MS = 24 * 60 * 60 * 1000;
export const SWEEP_INTERVAL_MS = 60 * 60 * 1000;

export interface OrphanCounts { heartbeats: number; sockets: number; tmp: number }

export interface SweepDeps {
  env?: NodeJS.ProcessEnv;
  presence?: (names: readonly string[]) => Promise<Map<string, TmuxPresenceResult>>;
  probe?: (path: string) => Promise<"refused" | "answered" | "timeout">;
  /** False counts what a sweep would remove and changes nothing (doctor). */
  remove?: boolean;
}

/** `<base>.<pid>.<ms>[.<uuid>].tmp` (Hub, the registry mirror) or `<base>.<pid>.<uuid>.tmp` (the subagent bootstrap). */
const TMP_WRITER = /\.(\d+)\.(?:\d+(?:\.[\da-f-]{36})?|[\da-f-]{36})\.tmp$/;

/** A child resumed by pi-tmux-subagents keeps the name it was first launched with, which may be its own prefix. */
const childTmuxNames = (id: string) => [tmuxSessionName(id), `pi-tmux-subagents-${id.slice(0, 12)}`];

interface Candidate { path: string; dev: number; ino: number; id?: string }

/**
 * Removes heartbeats and interaction sockets whose id has no registry row, and interrupted `.tmp` writes, all older
 * than a day. Only `heartbeats/*.json`, `interactions/*.sock` and `*.tmp` directly in the state dir or `heartbeats/`
 * are ever looked at. Each unlink rechecks the file's identity and age, and, for a heartbeat or socket, registry
 * membership under the registry lock, so a row registered or a socket replaced since the listing keeps its file.
 */
export async function sweepOrphanState(now: number, deps: SweepDeps = {}): Promise<OrphanCounts> {
  const env = deps.env ?? process.env;
  const remove = deps.remove ?? true;
  const probe = deps.probe ?? probeSocket;
  const rowIds = new Set((await loadRegistry()).sessions.map((session) => session.id));
  const state = sessionsStateDir(env);
  const old = (mtimeMs: number) => now - mtimeMs > ORPHAN_AGE_MS;

  const heartbeats = (await oldEntries(heartbeatDir(env), ".json", old, "file")).filter((item) => !rowIds.has(item.id!));
  // A heartbeat whose tmux session is present, or cannot be confirmed missing, may belong to a child not yet registered.
  const presence = heartbeats.length ? await (deps.presence ?? listedPresence)(heartbeats.flatMap((item) => childTmuxNames(item.id!))) : new Map();
  const deadHeartbeats = heartbeats.filter((item) => childTmuxNames(item.id!).every((name) => presence.get(name)?.presence === "missing"));

  const sockets: Candidate[] = [];
  for (const item of await oldEntries(join(state, "interactions"), ".sock", old, "socket")) {
    if (!rowIds.has(item.id!) && await probe(item.path) === "refused") sockets.push(item);
  }

  const tmp: Candidate[] = [];
  for (const dir of [state, heartbeatDir(env)]) {
    for (const item of await oldEntries(dir, ".tmp", old, "file")) {
      const pid = Number(TMP_WRITER.exec(item.path)?.[1]);
      if (!(pid > 0 && processIsAlive(pid))) tmp.push(item);
    }
  }

  if (!remove) return { heartbeats: deadHeartbeats.length, sockets: sockets.length, tmp: tmp.length };
  const removeIfOrphan = async (item: Candidate) => {
    if (item.id !== undefined && (await loadRegistry()).sessions.some((session) => session.id === item.id)) return false;
    // Last before the unlink: the scanned directory is still a real directory and the file the one listed.
    if (!(await realDirectory(dirname(item.path)))) return false;
    const current = await lstat(item.path).catch((error: unknown) => { if (isErrno(error, "ENOENT")) return undefined; throw error; });
    if (!current || current.dev !== item.dev || current.ino !== item.ino || !old(current.mtimeMs)) return false;
    await unlink(item.path).catch((error: unknown) => { if (!isErrno(error, "ENOENT")) throw error; });
    return true;
  };
  const counts: OrphanCounts = { heartbeats: 0, sockets: 0, tmp: 0 };
  for (const item of deadHeartbeats) if (await withRegistryLock(() => removeIfOrphan(item))) counts.heartbeats += 1;
  for (const item of sockets) if (await withRegistryLock(() => removeIfOrphan(item))) counts.sockets += 1;
  for (const item of tmp) if (await removeIfOrphan(item)) counts.tmp += 1;
  return counts;
}

/**
 * Presence from one answered `list-sessions`. Unlike the refresh, "no server" is not proof here: a dashboard on
 * another tmux socket would read every child missing, so any failed query reads unknown and keeps the heartbeat.
 */
export async function listedPresence(names: readonly string[]): Promise<Map<string, TmuxPresenceResult>> {
  const listed = await listSessions().catch(() => undefined);
  return new Map(names.map((name) => [name, { presence: !listed ? "unknown" : listed.has(name) ? "present" : "missing" }]));
}

/** A symlinked `heartbeats/` or `interactions/` would point the sweep outside the state directory. */
async function realDirectory(dir: string): Promise<boolean> {
  const stats = await lstat(dir).catch((error: unknown) => { if (isErrno(error, "ENOENT")) return undefined; throw error; });
  return Boolean(stats?.isDirectory());
}

async function oldEntries(dir: string, suffix: string, old: (mtimeMs: number) => boolean, kind: "file" | "socket"): Promise<Candidate[]> {
  if (!(await realDirectory(dir))) return [];
  const names = await readdir(dir);
  const found: Candidate[] = [];
  for (const name of names) {
    if (!name.endsWith(suffix) || name.length === suffix.length) continue;
    const path = join(dir, name);
    const stats = await lstat(path).catch((error: unknown) => { if (isErrno(error, "ENOENT")) return undefined; throw error; });
    if (!stats || !(kind === "socket" ? stats.isSocket() : stats.isFile()) || !old(stats.mtimeMs)) continue;
    found.push({ path, dev: stats.dev, ino: stats.ino, ...(suffix === ".tmp" ? {} : { id: name.slice(0, -suffix.length) }) });
  }
  return found;
}

/** Sweeps at the first call, then at most once per interval; a dashboard process calls it after each refresh. */
export function stateSweeper(sweep: (now: number) => Promise<unknown> = sweepOrphanState): (now?: number) => Promise<void> {
  let last: number | undefined;
  return async (now = Date.now()) => {
    if (last !== undefined && now - last < SWEEP_INTERVAL_MS) return;
    // Set first: a failing sweep reports once and waits for the next interval instead of retrying every tick.
    last = now;
    await sweep(now);
  };
}

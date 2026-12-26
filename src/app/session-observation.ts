import { stat } from "node:fs/promises";
import { isErrno } from "../core/atomic-json.js";
import { heartbeatPath } from "../core/paths.js";
import { isSubagentSession } from "../core/session-tree.js";
import { readHelperCompaction } from "../core/heartbeat.js";
import { readHeartbeat } from "../core/status.js";
import { sessionPresence, sessionPresenceSnapshot, type TmuxPresence, type TmuxPresenceResult } from "../core/tmux.js";
import type { Heartbeat, ManagedSession, SessionCompaction } from "../core/types.js";

/** One session's tmux result for this tick, passed to `computeStatus()` as is, plus its heartbeat. */
export interface SessionObservation extends TmuxPresenceResult {
  tmuxSession: string;
  observedUpdatedAt: number;
  heartbeat?: Heartbeat;
}

/** A long-lived observer's parsed heartbeats, keyed by session id and reused while the file is unchanged. */
export type HeartbeatCache = Map<string, { mtimeMs: number; ctimeMs: number; size: number; ino: number; heartbeat: Heartbeat | undefined }>;

// Keep a stalled read in flight instead of opening the same heartbeat again on each refresh.
const pendingHeartbeatReads = new Map<string, { read: Promise<Heartbeat | undefined>; expired: boolean }>();

function readManagedHeartbeat(id: string, signal?: AbortSignal, cache?: HeartbeatCache): Promise<Heartbeat | undefined> {
  const pending = pendingHeartbeatReads.get(id);
  if (pending) return pending.expired ? Promise.resolve(undefined) : pending.read;
  const entry = { read: Promise.resolve(undefined) as Promise<Heartbeat | undefined>, expired: false };
  signal?.addEventListener("abort", () => { entry.expired = true; }, { once: true });
  entry.read = (cache ? readCachedHeartbeat(id, cache, signal) : readHeartbeat(id, process.env, signal)).finally(() => {
    pendingHeartbeatReads.delete(id);
  });
  pendingHeartbeatReads.set(id, entry);
  return entry.read;
}

/** Atomic heartbeat writes replace the file, so an unchanged stat identity means unchanged bytes. */
async function readCachedHeartbeat(id: string, cache: HeartbeatCache, signal?: AbortSignal): Promise<Heartbeat | undefined> {
  let info;
  try {
    info = await stat(heartbeatPath(id));
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
    cache.delete(id);
    return undefined;
  }
  const cached = cache.get(id);
  if (cached && cached.mtimeMs === info.mtimeMs && cached.ctimeMs === info.ctimeMs && cached.size === info.size && cached.ino === info.ino) return cached.heartbeat;
  const heartbeat = await readHeartbeat(id, process.env, signal);
  // Only a completed read is kept: an expired one may be cut short and is retried next tick.
  if (!signal?.aborted) cache.set(id, { mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, ino: info.ino, heartbeat });
  return heartbeat;
}

export interface SessionObservationDeps {
  presence?: (name: string) => Promise<TmuxPresence>;
  presenceSnapshot?: (names: readonly string[]) => Promise<Map<string, TmuxPresenceResult>>;
  heartbeat?: (id: string, signal?: AbortSignal) => Promise<Heartbeat | undefined>;
  /** Reuses parsed heartbeats across ticks for the default reader; entries for ids not read this tick are dropped. */
  heartbeatCache?: HeartbeatCache;
  heartbeatTimeoutMs?: number;
  /** A helper's running compaction, which its producer's heartbeat does not carry. */
  helperCompaction?: (id: string, now: number) => Promise<SessionCompaction | undefined>;
}

export async function observeSessions(
  sessions: readonly ManagedSession[],
  deps: SessionObservationDeps = {},
): Promise<Map<string, SessionObservation>> {
  const presence = deps.presence ?? sessionPresence;
  const presenceByTmux = deps.presenceSnapshot
    ? await deps.presenceSnapshot(sessions.map((session) => session.tmuxSession))
    : deps.presence
      ? new Map<string, TmuxPresenceResult>(await Promise.all(sessions.map(async (session) => [session.tmuxSession, { presence: await presence(session.tmuxSession) }] as const)))
      : await sessionPresenceSnapshot(sessions.map((session) => session.tmuxSession));
  const cache = deps.heartbeatCache;
  const helperCompaction = deps.helperCompaction ?? readHelperCompaction;
  const heartbeat = deps.heartbeat ?? ((id: string, signal?: AbortSignal) => readManagedHeartbeat(id, signal, cache));
  const readIds = new Set<string>();
  const observations = await Promise.all(sessions.map(async (session) => {
    const result = presenceByTmux.get(session.tmuxSession) ?? { presence: "unknown" as const, error: "tmux session presence was not observed" };
    if (isSubagentSession(session) && result.presence === "missing") {
      return [session.id, observation(session, result)] as const;
    }
    readIds.add(session.id);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), deps.heartbeatTimeoutMs ?? 2_000);
    try {
      const value = await Promise.race([
        heartbeat(session.id, controller.signal).then(async (value) => {
          const compaction = value && isSubagentSession(session) ? await helperCompaction(session.id, Date.now()) : undefined;
          // A copy: the cached heartbeat must not keep the phase.
          return compaction ? { ...value!, activity: { ...value!.activity, compaction } } : value;
        }),
        new Promise<undefined>((resolve) => controller.signal.addEventListener("abort", () => resolve(undefined), { once: true })),
      ]);
      return [session.id, observation(session, result, value)] as const;
    } finally {
      clearTimeout(timeout);
    }
  }));
  if (cache) for (const id of cache.keys()) if (!readIds.has(id)) cache.delete(id);
  return new Map(observations);
}

function observation(session: ManagedSession, result: TmuxPresenceResult, heartbeat?: Heartbeat): SessionObservation {
  return {
    tmuxSession: session.tmuxSession,
    observedUpdatedAt: session.updatedAt,
    presence: result.presence,
    ...(result.error ? { error: result.error } : {}),
    ...(result.exitStatus !== undefined ? { exitStatus: result.exitStatus } : {}),
    ...(result.attentionOption !== undefined ? { attentionOption: result.attentionOption } : {}),
    ...(heartbeat ? { heartbeat } : {}),
  };
}

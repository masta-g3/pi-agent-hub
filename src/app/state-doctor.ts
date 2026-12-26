import { readdir, stat } from "node:fs/promises";
import { errorMessage, isErrno, OWNER, processIsAlive } from "../core/atomic-json.js";
import { loadRegistry, registryLockPath } from "../core/registry.js";
import { sessionPresenceSnapshot, type TmuxPresenceResult } from "../core/tmux.js";
import { ageLabel } from "../tui/age.js";
import { sweepOrphanState } from "./state-sweep.js";

export interface StateDoctorDeps {
  /** Row presence, as the refresh reads it: a tmux server that is not running means every row is missing. */
  presence?: (names: readonly string[]) => Promise<Map<string, TmuxPresenceResult>>;
  now?: number;
}

/**
 * Read-only state lines for `pi-hub doctor`, and whether the registry is readable. Nothing is repaired, unlocked or
 * removed; orphans are counted with the sweep's own rules.
 */
export async function inspectState(deps: StateDoctorDeps = {}): Promise<{ lines: string[]; ok: boolean }> {
  const now = deps.now ?? Date.now();
  const presence = deps.presence ?? sessionPresenceSnapshot;
  const lines: string[] = [];
  let sessions;
  try {
    sessions = (await loadRegistry()).sessions;
    lines.push(`registry:   ok (${sessions.length} rows)`);
  } catch (error) {
    lines.push(`registry:   unreadable: ${errorMessage(error)}`);
  }
  lines.push(`lock:       ${await lockLine(now)}`);
  if (!sessions) return { lines, ok: false };

  const observed = await presence(sessions.map((session) => session.tmuxSession));
  const states = sessions.map((session) => observed.get(session.tmuxSession)?.presence ?? "unknown");
  const unknown = states.filter((state) => state === "unknown").length;
  lines.push(`tmux missing: ${states.filter((state) => state === "missing").length} rows${unknown ? `; presence unknown: ${unknown} rows` : ""}`);
  // The sweep's own stricter presence, so the counts match what it would remove.
  const orphans = await sweepOrphanState(now, { remove: false });
  lines.push(`orphans:    ${orphans.heartbeats} heartbeats, ${orphans.sockets} sockets, ${orphans.tmp} tmp`);
  return { lines, ok: true };
}

async function lockLine(now: number): Promise<string> {
  const lockDir = registryLockPath();
  let owners: string[];
  let mtimeMs: number;
  try {
    mtimeMs = (await stat(lockDir)).mtimeMs;
    owners = await readdir(lockDir);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return "none";
    throw error;
  }
  const age = ageLabel(Math.max(0, now - mtimeMs));
  const pids = owners.map((owner) => Number(OWNER.exec(owner)?.[1])).filter((pid) => pid > 0);
  if (!pids.length) return `present, ${age}, no owner recorded, left or held by an older build (${lockDir})`;
  return `present, ${age}, ${pids.map((pid) => `owner ${pid} ${processIsAlive(pid) ? "alive" : "dead"}`).join(", ")} (${lockDir})`;
}

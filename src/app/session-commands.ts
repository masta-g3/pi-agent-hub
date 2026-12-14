import { loadRegistry } from "../core/registry.js";
import { isSubagentSession } from "../core/session-tree.js";
import { configureManagedSessionStatusBar, listSessions, realTmuxExec, type TmuxExec } from "../core/tmux.js";
import { readHeartbeat } from "../core/heartbeat.js";
import { isFreshHeartbeat } from "../core/status.js";
import { NAME_COMMAND_TIMEOUT_MS, publishNameCommand } from "../core/name-command.js";
import { loadManagedSessionTheme } from "../tui/theme.js";
import { resolveSession } from "./delete-session.js";
import { SESSION_CHANGED, SessionTargetChanged, type ExpectedSession } from "./session-lifecycle.js";

export {
  managedPiCommand,
} from "./session-lifecycle.js";
export type { ForkInput, SessionInput } from "./session-lifecycle.js";

/** `expected.piSessionId`: refuse unless the heartbeat the rename acts on carries the conversation the caller displayed. */
export async function renameManagedSession(id: string, title: string, expected?: ExpectedSession): Promise<void> {
  const registry = await loadRegistry();
  const session = resolveSession(registry, id);
  const name = title.trim();
  if (isSubagentSession(session)) throw new Error("subagent rows cannot be renamed");
  if (session.status === "stopped" || session.status === "error") throw new Error("restart the Pi session before renaming");
  if (!name || /[\r\n]/.test(name)) throw new Error("name must be one nonblank line");
  const heartbeat = await readHeartbeat(session.id);
  if (!isFreshHeartbeat(heartbeat, Date.now()) || !heartbeat?.piSessionId) {
    throw new Error("Pi is not responding; open the session and retry renaming");
  }
  if (expected && heartbeat.piSessionId !== expected.piSessionId) throw new SessionTargetChanged(SESSION_CHANGED);
  if (heartbeat.piSessionName === name) return;
  if (heartbeat.context?.ticket) throw new Error("linked ticket owns the session name");
  const command = await publishNameCommand(session.id, heartbeat.piSessionId, name);
  while (Date.now() - command.updatedAt < NAME_COMMAND_TIMEOUT_MS) {
    const latest = await readHeartbeat(session.id);
    if (latest?.context?.ticket) throw new Error("linked ticket owns the session name");
    if (latest?.piSessionId !== command.piSessionId || latest.state === "shutdown") {
      throw new Error("Pi session changed while renaming; retry");
    }
    if (latest.updatedAt >= command.updatedAt && latest.piSessionName === name) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Rename was not confirmed; reload the Hub extension in Pi and retry");
}

// Each configure is one tmux process; a few at a time keep the burst small.
const STATUS_BAR_SYNC_CONCURRENCY = 8;

export async function syncManagedSessionStatusBars(hiddenSessions: ReadonlySet<string> = new Set(), exec: TmuxExec = realTmuxExec): Promise<void> {
  const registry = await loadRegistry();
  const listed = await listSessions(exec);
  const present = registry.sessions.filter((session) => listed.has(session.tmuxSession));
  const failures: unknown[] = [];
  let next = 0;
  // Every worker finishes before this returns or throws, so the side-pane queue never runs beside a write.
  const worker = async () => {
    while (next < present.length) {
      const session = present[next++]!;
      try {
        await configureManagedSessionStatusBar({
          // Exact target: a session that vanished since the list must not match another by prefix.
          name: `=${session.tmuxSession}:`,
          title: session.title,
          cwd: session.cwd,
          theme: await loadManagedSessionTheme(session),
          visible: !hiddenSessions.has(session.tmuxSession),
        }, exec);
      } catch (error) {
        failures.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(STATUS_BAR_SYNC_CONCURRENCY, present.length) }, worker));
  if (failures.length) throw failures[0];
}

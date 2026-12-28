import { CLI_COMMAND, SESSION_ID_ENV } from "../core/names.js";
import { loadRegistry } from "../core/registry.js";
import type { InteractionTarget, MessageDelivery } from "../core/session-interaction.js";
import { readHeartbeat } from "../core/status.js";
import { sessionCreatedAt, sessionPresenceSnapshot } from "../core/tmux.js";
import type { ManagedSession, TmuxPresenceResult } from "../core/types.js";
import { resolveSessionId } from "./explain-session.js";
import { identifySession, sendSessionMessage } from "./session-interaction.js";

const READY_TIMEOUT_MS = 30_000;
const POLL_MS = 200;

export interface SendMessageDeps {
  presence?: (tmuxSession: string) => Promise<TmuxPresenceResult | undefined>;
  createdAt?: (tmuxSession: string) => Promise<number>;
  readyTimeoutMs?: number;
}

/** `pi-hub send`: waits until Pi has started, then hands the message to its bridge once, as Reply does. */
export async function sendMessage(query: string, text: string, delivery: MessageDelivery, deps: SendMessageDeps = {}): Promise<void> {
  const { sessions } = await loadRegistry();
  const session = resolveSessionId(sessions, query);
  if (session.kind === "subagent") throw new Error(`${session.title} is a subagent; send the message to its parent session`);
  const message = labelled(sessions, text);
  const target = await readyTarget(session, deps);
  try {
    await sendSessionMessage(target, message, delivery);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Pi started working")) throw new Error("Pi is working; use --steer to send now or --queue to send when it finishes");
    throw error;
  }
}

/** A message sent from inside a Hub session names that session, so nobody takes it for the user's own words. */
function labelled(sessions: readonly ManagedSession[], text: string): string {
  const senderId = process.env[SESSION_ID_ENV];
  if (!senderId) return text;
  // Behind the label Pi would read a command as plain words.
  if (/^\/[\w:-]+(\s|$)/u.test(text.trim())) throw new Error("Pi commands can be sent only from your own terminal, not from a Hub session");
  const title = sessions.find((session) => session.id === senderId)?.title.replace(/\s+/gu, " ").trim();
  const id = senderId.slice(0, 8);
  return `[Sent by ${title ? `${title} (${id})` : id} with ${CLI_COMMAND}]\n${text}`;
}

/** Retries only this discovery, never the send. The heartbeat names the bridge once Hub's own startup in Pi is complete. */
async function readyTarget(session: ManagedSession, deps: SendMessageDeps): Promise<InteractionTarget> {
  const presence = deps.presence ?? (async (name: string) => (await sessionPresenceSnapshot([name])).get(name));
  const deadline = Date.now() + (deps.readyTimeoutMs ?? READY_TIMEOUT_MS);
  do {
    const tmux = await presence(session.tmuxSession);
    if (tmux?.presence === "missing" || tmux?.exitStatus !== undefined) throw new Error(`${session.title} is not running; use \`${CLI_COMMAND} restart ${session.id}\` first`);
    const bridge = await identifySession(session.id, 500).catch(() => undefined);
    const heartbeat = bridge && await readHeartbeat(session.id);
    // After a restart the old Pi can still answer while it closes, and would lose the message.
    if (bridge && heartbeat?.interaction?.instanceId === bridge.instanceId
      && (heartbeat.piStartedAt ?? 0) >= await (deps.createdAt ?? sessionCreatedAt)(session.tmuxSession)) {
      return { managedId: session.id, piSessionId: bridge.piSessionId, instanceId: bridge.instanceId };
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  } while (Date.now() < deadline);
  throw new Error(`${session.title} did not become ready; nothing was sent. Open it in Pi to check, or run /reload there if it uses an older Hub`);
}

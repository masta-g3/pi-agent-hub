import type { SessionInteractionState } from "../core/session-interaction.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import type { RuntimeSession } from "../core/types.js";
import { buildDashboardCommands, type DashboardCommand } from "../tui/dashboard-commands.js";
import { glyphs } from "../tui/glyphs.js";
import { isWorktreeSession } from "../core/worktree.js";
import { boundedText } from "./inbox.js";

const LABEL_CHARS = 80;
const HINT_CHARS = 160;
const REASON_CHARS = 160;

/** One entry of the page's action list for the open session. */
export interface WebAction {
  name: string;
  label: string;
  hint: string;
  key?: string;
  enabled: boolean;
  reason?: string;
  skill?: string;
  index?: number;
  send?: string;
  /** Opaque exact-target evidence binding echoed by evidence routes. */
  token?: string;
}

/**
 * The web's allowlist over the dashboard's command catalog, in palette order, keyed by the catalog action name each
 * command carries (`DashboardCommand.action`; configured shortcuts carry `shortcut`). A catalog action that is not
 * here is never sent, whatever its capability says, so a new catalog action is not a web action until it is added here.
 * `bridge`: the action goes through the session's interaction socket. `web:` names are the web's own entries.
 */
export const WEB_ACTIONS: readonly { name: string; bridge: boolean }[] = [
  { name: "answer", bridge: true },
  { name: "send", bridge: true },
  { name: "next-skill", bridge: true },
  { name: "evidence", bridge: false },
  { name: "changes", bridge: false },
  { name: "shortcut", bridge: true },
  { name: "rename", bridge: false },
  { name: "move-group", bridge: false },
  { name: "restart", bridge: false },
  { name: "fork", bridge: false },
  { name: "fork-compact", bridge: false },
  { name: "mark-read", bridge: false },
  { name: "later", bridge: false },
  { name: "wake", bridge: false },
  { name: "archive", bridge: false },
  { name: "backlog", bridge: false },
  { name: "restore", bridge: false },
  { name: "web:compact", bridge: true },
  { name: "web:reload", bridge: true },
  { name: "delete", bridge: false },
];

/** The web's labels where the dashboard's would promise more than the page does: its Restart has no "restart all". */
const WEB_LABELS: Record<string, { label: string; hint: string }> = {
  restart: { label: "Restart…", hint: "resume the conversation or start a new one" },
};

/** Pi's own commands the web sends as a reply; the bridge runs them only while Pi is idle. */
const PI_COMMANDS: Record<string, { label: string; hint: string }> = {
  "web:compact": { label: "Compact", hint: "summarize the conversation to free context" },
  "web:reload": { label: "Reload Pi", hint: "reload extensions, skills, prompts and themes" },
};

/** The web's own limit on Next skill beyond the catalog; the `next` route refuses with the same reason. */
export function nextSkillRefusal(state: SessionInteractionState): string | undefined {
  return state.pending.length ? "Answer the pending question first" : undefined;
}

/** The web's own limit on Archive beyond the catalog; the `archive` route refuses with the same reason. */
export function archiveRefusal(session: RuntimeSession): string | undefined {
  return session.bucket === "archived" ? "Session is already archived" : undefined;
}

/** The web's own limit on Delete beyond the catalog; the `delete` route refuses with the same reason. */
function deleteRefusal(session: RuntimeSession): string | undefined {
  return isWorktreeSession(session) ? "Finish or discard its worktree in the dashboard first" : undefined;
}

/**
 * Why a registry action (one that needs no bridge) cannot run for this parent, from the same list the palette shows,
 * so a route and its palette entry always give the same reason.
 */
export function registryActionRefusal(sessions: readonly RuntimeSession[], session: RuntimeSession, name: string): string | undefined {
  const action = webActions({ sessions, session, shortcuts: [] }).find((item) => item.name === name);
  if (!action) return "Action unavailable";
  return action.enabled ? undefined : action.reason;
}

/** Why an earlier message cannot be edited in a new session: Fork's own limits, and the engine copies only a saved, live conversation. */
export function messageForkRefusal(sessions: readonly RuntimeSession[], session: RuntimeSession): string | undefined {
  const refusal = registryActionRefusal(sessions, session, "fork");
  if (refusal) return refusal;
  if (session.status === "stopped" || session.status === "error") return "Session is not running";
  return session.sessionFile ? undefined : "Pi has not saved this conversation yet";
}

const plain = (value: string, limit: number) => boundedText(value.replaceAll(glyphs.ellipsis, "…"), limit) ?? "";

/**
 * The open parent's actions: the catalog's availability with web capabilities, filtered by `WEB_ACTIONS`, plus the
 * web's own limits. `state` is the interaction state, or undefined with `unavailable` saying why the bridge cannot be
 * reached; then every bridge action is unavailable for that reason and the registry-only ones stay as the row allows.
 */
export function webActions(input: {
  sessions: readonly RuntimeSession[];
  session: RuntimeSession;
  state?: SessionInteractionState;
  unavailable?: string;
  shortcuts: readonly DashboardShortcut[];
}): WebAction[] {
  const { session, state, unavailable } = input;
  const commands = buildDashboardCommands({
    sessions: input.sessions,
    selectedId: session.id,
    interactionState: state,
    configuredShortcuts: input.shortcuts,
    capabilities: { sendMessage: true, runConfiguredShortcut: true, acknowledge: true, snooze: true, answerQuestion: true, evidence: true, changedFiles: true, renameSession: true, forkSession: true, restart: true, deleteSession: true },
  });
  const byName = new Map<string, DashboardCommand[]>();
  for (const command of commands) {
    const name = command.targetSessionId === session.id ? command.action : undefined;
    if (name) byName.set(name, [...byName.get(name) ?? [], command]);
  }
  const send = byName.get("send")?.[0];
  const actions: WebAction[] = [];
  for (const { name, bridge } of WEB_ACTIONS) {
    const entries: { command: Pick<DashboardCommand, "label" | "hint" | "displayKey" | "enabled" | "disabledReason">; extra?: Partial<WebAction> }[] = [];
    if (PI_COMMANDS[name]) {
      if (!send) continue;
      const busy = send.enabled && state?.messageDelivery !== "idle";
      entries.push({ command: { ...PI_COMMANDS[name]!, enabled: send.enabled && !busy, disabledReason: busy ? "Pi is busy; wait until the agent is idle" : send.disabledReason } });
    } else if (name === "shortcut") {
      for (const command of byName.get(name) ?? []) {
        const index = Number(command.id.split(":")[2]);
        entries.push({ command, extra: { index, send: input.shortcuts[index]!.send } });
      }
    } else if (name === "evidence") {
      const command = byName.get(name)?.[0];
      const token = command?.id.slice(`action:${session.id}:evidence:`.length);
      // Without actionable evidence the command carries no token, and the page lists no Evidence action.
      if (!command || !token) continue;
      entries.push({ command, extra: { token } });
    } else {
      const command = byName.get(name)?.[0];
      if (!command) continue;
      const refusal = name === "next-skill" && state ? nextSkillRefusal(state) : name === "archive" ? archiveRefusal(session) : name === "delete" ? deleteRefusal(session) : undefined;
      const skill = name === "next-skill" && command.enabled && !refusal ? command.label.replace(/^Next: \//u, "") : undefined;
      const shown = { ...command, ...WEB_LABELS[name] };
      entries.push({ command: refusal ? { ...shown, enabled: false, disabledReason: refusal } : shown, extra: skill ? { skill } : undefined });
    }
    for (const { command, extra } of entries) {
      const reason = bridge && unavailable ? unavailable : command.enabled ? undefined : command.disabledReason;
      actions.push({
        name,
        label: plain(command.label, LABEL_CHARS),
        hint: plain(command.hint, HINT_CHARS),
        // A configured shortcut's key is a terminal binding (often Ctrl+…, which a browser keeps); the page has no such key.
        ...(command.displayKey && name !== "shortcut" ? { key: command.displayKey } : {}),
        enabled: !reason,
        ...(reason ? { reason: plain(reason, REASON_CHARS) } : {}),
        ...extra,
      });
    }
  }
  return actions;
}

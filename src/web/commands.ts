import type { SessionInteractionState } from "../core/session-interaction.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import type { RuntimeSession } from "../core/types.js";
import { buildDashboardCommands, type DashboardCommand } from "../tui/dashboard-commands.js";
import { glyphs } from "../tui/glyphs.js";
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
}

/**
 * The web's allowlist over the dashboard's command catalog, in palette order, keyed by the catalog action name (the
 * part after `action:<sessionId>:`; configured shortcuts by `shortcut`). A catalog action that is not here is never
 * sent, whatever its capability says, so a new catalog action is not a web action until it is added here.
 * `bridge`: the action goes through the session's interaction socket. `web:` names are the web's own entries.
 */
export const WEB_ACTIONS: readonly { name: string; bridge: boolean }[] = [
  { name: "answer", bridge: true },
  { name: "send", bridge: true },
  { name: "next-skill", bridge: true },
  { name: "shortcut", bridge: true },
  { name: "mark-read", bridge: false },
  { name: "archive", bridge: false },
  { name: "backlog", bridge: false },
  { name: "restore", bridge: false },
  { name: "web:compact", bridge: true },
  { name: "web:reload", bridge: true },
];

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

/** The catalog action name of a command for this session, or undefined for views, filters and sessions. */
export function actionName(command: Pick<DashboardCommand, "id">, sessionId: string): string | undefined {
  if (command.id.startsWith(`shortcut:${sessionId}:`)) return "shortcut";
  const prefix = `action:${sessionId}:`;
  if (!command.id.startsWith(prefix)) return undefined;
  const rest = command.id.slice(prefix.length);
  // Exact names only; Answer is the one listed action whose id carries a suffix (its bound target).
  if (!rest.includes(":")) return rest;
  return rest.startsWith("answer:") ? "answer" : undefined;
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
    capabilities: { sendMessage: true, runConfiguredShortcut: true, acknowledge: true, answerQuestion: true },
  });
  const byName = new Map<string, DashboardCommand[]>();
  for (const command of commands) {
    const name = actionName(command, session.id);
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
    } else {
      const command = byName.get(name)?.[0];
      if (!command) continue;
      const refusal = name === "next-skill" && state ? nextSkillRefusal(state) : name === "archive" ? archiveRefusal(session) : undefined;
      const skill = name === "next-skill" && command.enabled && !refusal ? command.label.replace(/^Next: \//u, "") : undefined;
      entries.push({ command: refusal ? { ...command, enabled: false, disabledReason: refusal } : command, extra: skill ? { skill } : undefined });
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

import { glyphs } from "./glyphs.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { answerUnavailableReason, type SessionInteractionState } from "../core/session-interaction.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import { createSessionTreeIndex, matchesFilter } from "../core/session-tree.js";
import { sessionClosure } from "../core/session-bucket.js";
import { effectiveSnooze, isUnread, outstandingAttention, visibleAttention } from "../core/unread.js";
import { declaredRun, evidenceAction, handoffEvidence } from "../core/row-lead.js";
import { parseDashboardFilter } from "../core/dashboard-filter.js";
import { nextSkill } from "../core/skill-reply.js";
import { historicalForks, historicalForkSource } from "../core/registry.js";
import type { HelperEnding, RuntimeSession, SessionStatus } from "../core/types.js";
import { isWorktreeSession } from "../core/worktree.js";
import { formatKey, matchesDashboardShortcut } from "./dashboard-shortcuts.js";
import { NARROW_LAYOUT_MAX_WIDTH } from "./layout.js";

export type DashboardCommandGroup = "actions" | "sessions" | "filters" | "views";

export interface DashboardKeyBinding {
  key: string;
}

export interface DashboardCommand {
  id: string;
  group: DashboardCommandGroup;
  label: string;
  hint: string;
  helpLabel?: string;
  helpHint?: string;
  displayKey?: string;
  bindings: DashboardKeyBinding[];
  targetSessionId?: string;
  /** The catalog action name for session actions (`answer`, `dismiss-result` and `shortcut` included); the ID adds its target bindings. */
  action?: string;
  attentionRequestId?: string;
  enabled: boolean;
  disabledReason?: string;
  searchText: string;
}

export interface WorkspaceCommandSelection {
  guidance?: string;
  actions: DashboardCommand[];
  evidenceCommand: DashboardCommand;
  moreCommand: DashboardCommand;
}

export interface DashboardCommandCapabilities {
  openSession?: boolean;
  restart?: boolean;
  deleteSession?: boolean;
  closeIdleSubagents?: boolean;
  finishWorktree?: boolean;
  forkSession?: boolean;
  forkFromMessage?: boolean;
  renameSession?: boolean;
  syncPiName?: boolean;
  sendMessage?: boolean;
  stopTurn?: boolean;
  changeQueued?: boolean;
  runConfiguredShortcut?: boolean;
  skills?: boolean;
  mcp?: boolean;
  theme?: boolean;
  pinSidePane?: boolean;
  assignSidePaneSlot?: boolean;
  focusSidePaneSlot?: boolean;
  closeSidePane?: boolean;
  resizeSidePane?: boolean;
  followSidePane?: boolean;
  focusFollow?: boolean;
  acknowledge?: boolean;
  /** Later and Wake: defer or resurface the exact request. */
  snooze?: boolean;
  attentionBell?: boolean;
  followDefault?: boolean;
  webInbox?: boolean;
  answerQuestion?: boolean;
  evidence?: boolean;
  changedFiles?: boolean;
  /** The selected agent's conversation can be read from here. */
  earlierMessages?: boolean;
  copyPath?: boolean;
}

export interface DashboardPinState {
  slots: readonly (string | undefined)[];
  activeSessionId?: string;
  count: number;
  capacity: number;
  constrained: boolean;
  /** The single pane follows the selection; pin commands stay unavailable until it closes. */
  following?: boolean;
}

export interface DashboardCommandInput {
  sessions: readonly RuntimeSession[];
  selectedId?: string;
  interactionState?: SessionInteractionState;
  conversation?: boolean;
  /** Conversation has the keyboard, so its own keys act. */
  conversationFocused?: boolean;
  /** The selected session has an unsent message edit, which stays reachable whatever its state. */
  heldForkEdit?: boolean;
  /** Set while the selected session keeps typed text; names exactly that text, so a stale command never acts on another. */
  keptText?: string;
  /** The selected agent's turn: what names it, or why no earlier message can be read. */
  earlier?: { turn?: string; reason?: string };
  filter?: string;
  grouping?: "project" | "stage";
  fleetGrouping?: "status" | "repo";
  configuredShortcuts?: readonly DashboardShortcut[];
  capabilities?: DashboardCommandCapabilities;
  pinState?: DashboardPinState;
  attentionRequests?: readonly { sessionId: string; requestId: string }[];
  attentionBellEnabled?: boolean;
  followDefaultEnabled?: boolean;
  /** A verified `pi-hub web` runs; picks the start or the stop command, so a submit acts on what the user saw. */
  webInboxOn?: boolean;
  webAutostartEnabled?: boolean;
  visibleRequestCount?: number;
  /** The selected line of a parent's ended subagents: its text and the exact endings it stands for. */
  endedFold?: { parentId: string; text: string; endings: readonly HelperEnding[] };
  /** Label of the in-memory undo entry; undo targets that entry, so selection never disables it. */
  undoLabel?: string;
  deliveryResult?: "submitting" | "accepted" | "rejected" | "unknown";
  /** Set while another modal, pending choice, or busy operation owns input. */
  interactionBlockedReason?: string;
}

interface Availability {
  enabled: boolean;
  reason?: string;
}

interface ActionSpec {
  name: string;
  label: string;
  footerLabel?: string;
  hint: string;
  keys: string[];
  /** The command ID carries the Pi conversation and bridge instance, so a stale submission never reaches a restarted Pi. */
  bridgeBound?: boolean;
  /** Its key is not reserved: a configured shortcut on it keeps it, and the action stays in the palette. */
  yields?: true;
  available(session: RuntimeSession, input: DashboardCommandInput): Availability;
}

const sessionSearchTargets = new WeakMap<DashboardCommand, RuntimeSession>();
const statuses: SessionStatus[] = ["starting", "running", "waiting", "idle", "error", "stopped"];

/** One availability condition: its refusal reason, or undefined when it passes. */
type Check = (session: RuntimeSession, input: DashboardCommandInput) => string | undefined;

/** The first failing check disables the action, so argument order is the precedence of refusal reasons. */
function guards(...checks: Check[]): ActionSpec["available"] {
  return (session, input) => {
    for (const check of checks) {
      const reason = check(session, input);
      if (reason !== undefined) return disabled(reason);
    }
    return enabled();
  };
}

const capable = (name: keyof DashboardCommandCapabilities, reason: string): Check => (_session, input) => input.capabilities?.[name] === true ? undefined : reason;
const live = (reason: string): Check => (session) => isLive(session) ? undefined : reason;
const delivery = (state: "idle" | "busy", reason: string): Check => (_session, input) => input.interactionState?.messageDelivery === state ? undefined : reason;
const notSubagent: Check = (session) => session.kind === "subagent" ? "unavailable for subagents" : undefined;
const notClosed: Check = (session) => sessionClosure(session) ? "session is closed; Reopen it first" : undefined;
const FOLLOWING_REASON = "leave follow view first (o)";
const notFollowing: Check = (_session, input) => input.pinState?.following ? FOLLOWING_REASON : undefined;

/** A live parent whose bound bridge reports message delivery; Reply, Stop turn, Compact and Next skill all need it. */
const bridge = (name: keyof DashboardCommandCapabilities, reason: string): Check[] => [notSubagent, live("session is not live"), capable(name, reason),
  (session, input) => !session.piSessionId || !session.interaction ? "Reload Pi in this session to enable message delivery"
    : !input.interactionState ? "Checking Pi message delivery; try again shortly"
    : input.interactionState.messageDelivery ? undefined : "Reload Pi in this session to enable message delivery"];
const sendChecks = bridge("sendMessage", "send transport unavailable");

// The catalog below reads these when the module loads, so they stay above it.
const mainAvailability = guards(notSubagent);
const sendAvailability = guards(...sendChecks);
const stopTurnAvailability = guards(...bridge("stopTurn", "stop transport unavailable"), delivery("busy", "Pi is not working"));
const changeQueuedAvailability = guards(...bridge("changeQueued", "message transport unavailable"),
  (_session, input) => input.interactionState?.queued?.messages.some((message) => message.id) ? undefined : "no message sent from Hub waits");
/** Compact goes through Reply's send path; Pi runs `/compact` only while idle. */
const compactAvailability = guards(...sendChecks, delivery("idle", "Pi is busy"));
const nextSkillAvailability = guards(...sendChecks,
  (session) => session.workflow ? undefined : "no workflow step to continue",
  (session) => session.workflow?.currentStepComplete ? undefined : "current workflow step is not complete",
  (session, input) => nextSkill(session.workflow, input.interactionState?.skills ?? []) ? undefined : "next workflow step is not a skill loaded in this session",
  delivery("idle", "Pi is busy; reply with Steer or Queue instead"));
const renameAvailability = guards(notSubagent, live("restart the Pi session before renaming"),
  (session) => session.context?.ticket ? "linked ticket owns the session name" : undefined,
  capable("renameSession", "rename transport unavailable"));
const forkAvailability = guards(notSubagent,
  (session) => session.worktreeOwnedByHub === true || session.worktreePath ? "Hub-owned worktree sessions cannot be forked" : undefined,
  capable("forkSession", "fork unavailable"));
/** The engine copies only a live, saved conversation. A held edit resumes even when its original cannot be forked again. */
const messageForkChecks = guards(notSubagent,
  (session) => isWorktreeSession(session) ? "Hub-owned worktree sessions cannot be forked" : undefined,
  live("session is not live"), capable("forkFromMessage", "fork from message unavailable"),
  (session) => session.piSessionId && session.interaction ? undefined : "Reload Pi in this session to edit earlier messages",
  (session) => session.sessionFile ? undefined : "Pi has not saved this conversation yet");
const messageForkAvailability: ActionSpec["available"] = (session, input) => input.heldForkEdit ? enabled() : messageForkChecks(session, input);
/** Open archived parents stay eligible so the chooser can still record Done or Abandoned. */
const archiveAvailability = guards(notSubagent, notClosed);
const backlogAvailability = guards(notSubagent, (session) => session.bucket === "backlog" ? "session is already in Backlog" : undefined, notClosed);
const restoreAvailability = guards(notSubagent, (session) => session.bucket || sessionClosure(session) ? undefined : "session already active");
/** A parent's request with an ID can be deferred, also again while deferred; no-ID requests and subagents cannot. */
const laterAvailability = guards(notSubagent, notClosed,
  (session) => outstandingAttention(session)?.requestId && session.piSessionId ? undefined : "no request to defer",
  capable("snooze", "snooze unavailable"));
const wakeAvailability = guards(notSubagent, (session) => session.deferred && effectiveSnooze(session) ? undefined : "no deferred request", capable("snooze", "snooze unavailable"));
const markReadAvailability = guards((session) => isUnread(session) ? undefined : "session has no unread attention", capable("acknowledge", "acknowledge unavailable"));
const evidenceAvailability = guards((session) => handoffEvidence(session) ? undefined : "no actionable handoff evidence", capable("evidence", "evidence unavailable"));
const changesAvailability = guards(notSubagent, capable("changedFiles", "changed files unavailable"));
const earlierAvailability = guards(capable("earlierMessages", "conversation unavailable"), (_session, input) => input.earlier?.turn ? undefined : input.earlier?.reason ?? "no earlier messages in this turn");
const copyPathAvailability = guards((session) => visibleAttention(session)?.artifact ? undefined : "no handoff evidence path", capable("copyPath", "clipboard unavailable"));
const focusFollowAvailability = guards((session, input) => input.pinState?.following && isLive(session) ? undefined : "follow view is off",
  capable("focusFollow", "follow focus transport unavailable"));
const closePinAvailability = guards(notFollowing, (session, input) => input.pinState?.slots.includes(session.id) ? undefined : "session is not pinned",
  capable("closeSidePane", "close pin transport unavailable"));
const resizeAvailability = guards(notFollowing,
  (_session, input) => (input.pinState?.count ?? 0) < 2 ? "pin at least two sessions to resize" : undefined,
  (_session, input) => input.pinState?.constrained ? "pin layout is constrained; widen the dashboard before resizing" : undefined,
  capable("resizeSidePane", "resize transport unavailable"));
const worktreeAvailability = guards(notSubagent,
  (session) => session.worktreeOwnedByHub === true || session.worktreePath || session.worktrees?.length ? undefined : "no Hub-owned worktree",
  capable("finishWorktree", "worktree finish unavailable"));
const closeIdleSubagentsAvailability = guards((session) => session.kind === "subagent" ? "select the parent session" : undefined,
  capable("closeIdleSubagents", "close subagents unavailable"),
  (session, input) => idleSubagentIds(input.sessions, session.id).length ? undefined : "no idle subagents");

const slotActionSpecs: ActionSpec[] = [1, 2, 3, 4].map((slot) => ({
  name: `slot-${slot}`,
  label: `Assign slot ${slot}`,
  footerLabel: "Assign",
  hint: `pin the selected live session in exact slot ${slot}`,
  keys: [String(slot)],
  available: slotAvailability(slot),
}));

const actionSpecs: ActionSpec[] = [
  // Listed only while following a live row, so Enter types into the follow pane before `open` claims it.
  { name: "focus-follow", label: "Type in follow pane", hint: "move the keyboard into the follow pane; Ctrl+Q returns", keys: ["Enter", "C-m", "C-j"], available: focusFollowAvailability },
  { name: "open", label: "Open in Pi", footerLabel: "Open in Pi", hint: "attach to the session; stopped sessions restart; a failed launch opens its kept pane", keys: ["Enter", "C-m", "C-j"], available: openAvailability },
  { name: "restart", label: `Restart choices${glyphs.ellipsis}`, hint: "resume, start a new conversation, or restart Active sessions", keys: ["r"], available: guards(notSubagent, capable("restart", "restart unavailable")) },
  { name: "send", label: "Reply", hint: "send, steer now, or queue for later from this card", keys: ["p"], available: sendAvailability },
  // Keyless, and listed only while the card shows KEPT.
  { name: "put-kept", label: "Put kept text in reply", hint: "move the text you typed for a closed question to the reply box; Enter sends it", keys: [], available: sendAvailability },
  { name: "clear-kept", label: "Clear kept text", hint: "drop the text this card keeps", keys: [], available: () => enabled() },
  { name: "next-skill", label: "Next skill", hint: "send the next workflow step's skill once the current step is complete", keys: [">"], available: nextSkillAvailability },
  { name: "rename", label: `Rename${glyphs.ellipsis}`, hint: "change the Pi session name", keys: ["R", "e"], available: renameAvailability },
  { name: "sync-name", label: "Sync Pi name", hint: "read the latest native Pi name", keys: ["N", "M-n"], available: guards(notSubagent, capable("syncPiName", "Pi name sync unavailable")) },
  { name: "fork", label: `Fork${glyphs.ellipsis}`, hint: "fork the saved conversation", keys: ["f"], available: forkAvailability },
  { name: "fork-compact", label: `Fork and compact${glyphs.ellipsis}`, hint: "fork, reset the name and inherited ticket/workflow metadata, then compact", keys: ["F"], available: forkAvailability },
  // Keyless: it is a deliberate palette choice, and a new letter would break configured shortcuts.
  { name: "fork-message", label: `Fork from message${glyphs.ellipsis}`, hint: "edit an earlier message and send it in a new session", keys: [], bridgeBound: true, available: messageForkAvailability },
  // Listed only while the exact other end of the edge exists; both only select.
  { name: "go-original", label: "Go to original", hint: "select the session this one was forked from", keys: [], available: () => enabled() },
  { name: "go-fork", label: `Go to fork${glyphs.ellipsis}`, hint: "select a session forked from one of this session's messages", keys: [], available: () => enabled() },
  { name: "move-group", label: `Move group${glyphs.ellipsis}`, hint: "change this session's group", keys: ["g"], available: mainAvailability },
  { name: "rename-group", label: `Rename group${glyphs.ellipsis}`, hint: "rename this group for every session", keys: ["G"], available: mainAvailability },
  { name: "archive", label: `Archive${glyphs.ellipsis}`, hint: "record done or abandoned, or archive only, without stopping Pi", keys: ["A"], available: archiveAvailability },
  { name: "backlog", label: "Backlog", hint: "move to Backlog without stopping Pi", keys: ["B"], available: backlogAvailability },
  { name: "restore", label: "Restore active", hint: "return this session to Active", keys: ["U"], available: restoreAvailability },
  { name: "delete", label: `Delete${glyphs.ellipsis}`, hint: "remove the Hub session record", keys: ["d"], available: (session, input) => session.ended ? enabled() : guards(capable("deleteSession", "delete unavailable"))(session, input) },
  { name: "close-idle-subagents", label: "Close idle subagents", hint: "stop finished, waiting and failed subagents under this session; running ones stay", keys: ["X"], available: closeIdleSubagentsAvailability },
  { name: "finish-worktree", label: `Finish worktree${glyphs.ellipsis}`, hint: "finish or discard the Hub-owned worktree", keys: ["w"], available: worktreeAvailability },
  { name: "skills", label: `Skills${glyphs.ellipsis}`, hint: "edit project skills", keys: ["s"], available: guards(notSubagent, capable("skills", "Skills catalog unavailable")) },
  { name: "mcp", label: `MCP${glyphs.ellipsis}`, hint: "edit project MCP servers", keys: ["m"], available: guards(notSubagent, capable("mcp", "MCP catalog unavailable")) },
  { name: "pin", label: "Pin next free slot", footerLabel: "Next", hint: "show this live session in the lowest free slot", keys: ["P"], available: pinAvailability },
  ...slotActionSpecs,
  { name: "close-pin", label: "Close pin", footerLabel: "Close", hint: "close this session's pinned pane without stopping Pi", keys: ["x"], available: closePinAvailability },
  { name: "size-increase", label: "Size +", footerLabel: "Size", hint: "increase the main pinned-pane split", keys: ["+"], available: resizeAvailability },
  { name: "size-decrease", label: "Size -", footerLabel: "Size", hint: "decrease the main pinned-pane split", keys: ["-"], available: resizeAvailability },
  { name: "info", label: "Details", hint: "show runtime and placement evidence", keys: ["i"], available: () => enabled() },
  { name: "message", label: "Full message", hint: "show or fold the agent's whole latest message in its card", keys: ["C"], available: mainAvailability },
  { name: "earlier", label: "Earlier messages", hint: "list what the agent wrote before its latest message since yours, and read one in place", keys: ["E"], yields: true, available: earlierAvailability },
  { name: "evidence", label: "Evidence", hint: "inspect the exact evidence from this handoff", keys: ["V"], available: evidenceAvailability },
  // Keyless for the same reason as Later below.
  { name: "ticket-map", label: "View ticket map", hint: "inspect run tickets, problems and runners", keys: [], available: guards(notSubagent, session => declaredRun(session) ? undefined : "no ticket run") },
  { name: "changes", label: "Changed files", hint: "list what changed in this session's repositories and read each diff", keys: [], available: changesAvailability },
  { name: "copy-path", label: "Copy path", hint: "copy the handoff evidence path", keys: ["y"], available: copyPathAvailability },
  { name: "mark-read", label: "Mark read", hint: "acknowledge the selected waiting session", keys: ["a"], available: markReadAvailability },
  // Keyless like Stop turn: a new letter would break configured shortcuts that use it.
  { name: "later", label: `Later${glyphs.ellipsis}`, hint: "defer this request for 30 minutes, 2 hours or until tomorrow at 9 AM; it stays unread", keys: [], available: laterAvailability },
  { name: "wake", label: "Wake", hint: "show the deferred request again now", keys: [], available: wakeAvailability },
  // No direct keys, since reserving one would break existing configured shortcuts that use it.
  { name: "stop-turn", label: "Stop turn", hint: "interrupt the agent's turn; Pi stays open, queued messages go to its editor", keys: [], bridgeBound: true, available: stopTurnAvailability },
  { name: "queued-edit", label: `Edit waiting message${glyphs.ellipsis}`, hint: "change the words of a queued or steered message Pi has not taken yet", keys: [], bridgeBound: true, available: changeQueuedAvailability },
  { name: "queued-move", label: `Change when a message is sent${glyphs.ellipsis}`, hint: "send a waiting message after this step, or when the agent finishes", keys: [], bridgeBound: true, available: changeQueuedAvailability },
  { name: "queued-delete", label: `Delete waiting message${glyphs.ellipsis}`, hint: "remove a queued or steered message Pi has not taken yet", keys: [], bridgeBound: true, available: changeQueuedAvailability },
  { name: "compact", label: "Compact", hint: "summarize the conversation to free context", keys: [], bridgeBound: true, available: compactAvailability },
];

/** Where each fork link leads: the original, or the forks oldest first. */
const FORK_LINKS: Record<string, (session: RuntimeSession, sessions: readonly RuntimeSession[]) => RuntimeSession[]> = {
  "go-original": (session, sessions) => {
    const original = session.kind === "subagent" ? undefined : historicalForkSource({ sessions }, session.id);
    return original ? [original] : [];
  },
  "go-fork": (session, sessions) => historicalForks({ sessions }, session.id),
};

/** The command found a fork link's other end replaced, deleted or no longer the only one. */
export const FORK_CHANGED = "Fork changed or is no longer available";
export const isForkLink = (commandId: string) => /^action:[^:]+:go-(?:original|fork):/u.test(commandId);

export interface DashboardHelpSection {
  label: string;
  commands: readonly Pick<DashboardCommand, "label" | "hint" | "displayKey">[];
  paletteNote?: boolean;
}

/** Static reference uses catalog base labels, never selected-target availability. */
export function dashboardHelpSections(shortcuts: readonly DashboardShortcut[] = []): DashboardHelpSection[] {
  const isFollowFocus = (spec: ActionSpec) => spec.name === "focus-follow";
  const isPin = (spec: ActionSpec) => spec.name === "pin" || spec.name === "close-pin" || spec.name.startsWith("slot-") || spec.name.startsWith("size-");
  const reference = (spec: ActionSpec) => { const [key] = keysOf(spec, shortcuts); return { label: spec.label, hint: spec.hint, displayKey: key === undefined ? undefined : formatKey(key) }; };
  const views = viewCommands({ sessions: [], configuredShortcuts: shortcuts }).map(command => ({
    ...command, label: command.helpLabel ?? command.label, hint: command.helpHint ?? command.hint,
  }));
  return [
    { label: "Session actions", commands: [
      { label: "Answer pending question", hint: "answer on the selected card; Esc leaves without declining", displayKey: "Tab" },
      { label: "Question note / Context / Original", hint: "inside answer focus; text editors keep literal input", displayKey: "n / C / O" },
      { label: "Earlier messages in Reply", hint: "Up at the start of the reply; Down goes back to your draft", displayKey: `${glyphs.up} / ${glyphs.down}` },
      { label: "Remove finished subagents", hint: "on a subagent that ended, or on the line that counts them; z brings them back, and no file is deleted", displayKey: "d" },
      ...actionSpecs.filter(spec => !isPin(spec) && !isFollowFocus(spec)).map(reference),
      ...shortcuts.map(shortcut => ({ label: shortcut.label ?? shortcut.send, hint: `send ${shortcut.send}`, displayKey: formatKey(shortcut.key) })),
    ] },
    { label: "Pins", commands: [...actionSpecs.filter(isPin).map(reference), ...views.filter(command => command.id.startsWith("view:focus-slot-"))] },
    { label: "Views", commands: views.filter(command => !command.id.startsWith("view:focus-slot-")) },
    { label: "Filters", commands: filterCommands({ sessions: [] }), paletteNote: true },
  ];
}

export function buildDashboardCommands(input: DashboardCommandInput): DashboardCommand[] {
  const commands: DashboardCommand[] = [];
  const selected = input.selectedId ? input.sessions.find((session) => session.id === input.selectedId) : undefined;
  if (selected) {
    if (input.capabilities?.answerQuestion && input.interactionState?.questionProtocol && selected.interaction && isLive(selected) && selected.kind !== "subagent" && input.interactionState.pending.length) commands.push(makeCommand({
      id: `action:${selected.id}:answer:${encodeURIComponent(selected.piSessionId ?? "")}:${encodeURIComponent(selected.interaction.instanceId)}:${encodeURIComponent(input.interactionState.pending[0]!.toolCallId)}`, group: "actions", label: "Answer", hint: "answer the pending questionnaire on its card", displayKey: "Tab", bindings: [{ key: "Tab" }], targetSessionId: selected.id, action: "answer",
      enabled: !input.interactionBlockedReason && !answerUnavailableReason(input.interactionState), disabledReason: input.interactionBlockedReason ?? answerUnavailableReason(input.interactionState), searchText: "answer question questionnaire",
    }));
    if (input.deliveryResult && input.deliveryResult !== "submitting") commands.push(makeCommand({
      id: `action:${selected.id}:dismiss-result:${encodeURIComponent(selected.piSessionId ?? "")}:${encodeURIComponent(selected.interaction?.instanceId ?? "")}`,
      group: "actions", label: "Dismiss result", hint: "hide this session's delivery result", targetSessionId: selected.id, action: "dismiss-result",
      enabled: !input.interactionBlockedReason, disabledReason: input.interactionBlockedReason, searchText: "dismiss result receipt delivery",
    }));
    for (const spec of actionSpecs) {
      if (spec.name === "focus-follow" && !(input.pinState?.following && isLive(selected))) continue;
      if (spec.name === "ticket-map" && !declaredRun(selected)) continue;
      if ((spec.name === "put-kept" || spec.name === "clear-kept") && !input.keptText) continue;
      const links = FORK_LINKS[spec.name]?.(selected, input.sessions);
      if (links && !links.length) continue;
      commands.push(actionCommand(spec, selected, input, links));
    }
    for (const [index, shortcut] of (input.configuredShortcuts ?? []).entries()) commands.push(configuredCommand(shortcut, index, selected, input));
  } else {
    commands.push(projectCommand("skills", `Skills${glyphs.ellipsis}`, "edit dashboard-project skills", "s", input.capabilities?.skills === true, "Skills catalog unavailable", input.interactionBlockedReason));
    commands.push(projectCommand("mcp", `MCP${glyphs.ellipsis}`, "edit dashboard-project MCP servers", "m", input.capabilities?.mcp === true, "MCP catalog unavailable", input.interactionBlockedReason));
  }
  const fold = input.endedFold;
  // The command ID names every ending, so one that ended since the list was drawn is not taken.
  if (fold) commands.push(makeCommand({
    id: `fold:${fold.parentId}:remove:${fold.endings.map(({ id, at }) => `${id}@${at}`).join()}`, group: "actions", label: `Remove ${fold.text}`, hint: "take these subagents off the list; their answers stay on disk",
    displayKey: "d", bindings: [{ key: "d" }], targetSessionId: fold.parentId, action: "remove-ended", enabled: true, searchText: "d remove finished ended subagents clear",
  }));
  for (const session of input.sessions) {
    const command = makeCommand({
      id: `session:${session.id}`,
      group: "sessions",
      label: session.title,
      hint: sessionHint(session),
      targetSessionId: session.id,
      enabled: true,
      searchText: [session.title, session.group, session.status].join(" "),
    });
    sessionSearchTargets.set(command, session);
    commands.push(command);
  }
  commands.push(...filterCommands(input));
  commands.push(...viewCommands(input));
  return commands;
}

export function selectWorkspaceCommands(
  session: RuntimeSession,
  commands: readonly DashboardCommand[],
  maxCount: number,
): WorkspaceCommandSelection {
  const attention = visibleAttention(session);
  const closed = sessionClosure(session) !== undefined;
  let guidance: string | undefined;
  let guidanceAction: string | undefined;
  let actionNames: string[];

  if (attention) {
    // The request line already says what is needed; guidance only names a concrete obstacle.
    if (attention.kind === "ready") {
      actionNames = ["evidence", "next-skill", "open", "send", "copy-path", "mark-read", "later"];
    } else if (attention.kind === "question") {
      const answer = commands.find((command) => command.targetSessionId === session.id && command.action === "answer");
      // Why Hub cannot answer stands on its own; it does not depend on which action leads.
      guidance = answer && !answer.enabled ? answer.disabledReason : undefined;
      actionNames = ["answer", "open", "mark-read", "later"];
    } else {
      actionNames = ["send", "open", "copy-path", "mark-read", "later"];
    }
  } else if (session.kind === "subagent") {
    actionNames = session.ended ? ["open", "delete", "info"] : ["open", "info"];
  } else if (hasKeptPane(session)) {
    guidance = "Open to read Pi's output; r restarts.";
    guidanceAction = "open";
    actionNames = ["open", "info", "archive"];
  } else if (session.status === "error") {
    guidance = "Check Details before restarting.";
    guidanceAction = "info";
    actionNames = ["info", "open", "archive"];
  } else if (closed) {
    actionNames = ["restore", "open", "delete"];
  } else if (session.status === "stopped") {
    guidance = "Restart to continue.";
    guidanceAction = "open";
    actionNames = ["open", "restore", "archive"];
  } else if (session.bucket === "archived") {
    actionNames = ["open", "archive", "restore", "delete"];
  } else if (session.bucket === "backlog") {
    actionNames = ["open", "restore", "archive"];
  } else if (session.deferred) {
    // The deferred request is not shown as due; Wake brings it back at once.
    actionNames = ["open", "wake", "send", "mark-read", "archive"];
  } else if (session.status === "idle" || session.status === "waiting") {
    // Hub status can read waiting while the bound bridge still works; Stop turn shows only when enabled.
    actionNames = ["next-skill", "open", "send", "stop-turn", "archive"];
  } else {
    // A working agent can be steered from its card; Reply leads the secondary actions.
    actionNames = ["open", "send", "stop-turn", "pin", "archive"];
  }

  const actionsByName = new Map(
    commands
      .filter((command) => command.group === "actions" && command.targetSessionId === session.id && command.enabled)
      .map((command) => [command.action, command]),
  );
  if (actionsByName.has("answer") && !actionNames.includes("answer")) actionNames = ["answer", "open", ...actionNames.filter(name => name !== "open" && name !== "send")];
  if (attention?.kind === "question" && actionsByName.has("answer")) {
    actionNames = ["answer", "open", "mark-read", "later"];
    guidance = undefined;
    guidanceAction = undefined;
  }
  const selectedActions = actionNames.map((name) => actionsByName.get(name)).filter((command): command is DashboardCommand => command !== undefined);
  const reopen = closed ? actionsByName.get("restore") : undefined;
  // Live requests and errors keep their primary action; Reopen stays reachable just behind it.
  if (reopen && !selectedActions.includes(reopen)) selectedActions.splice(1, 0, reopen);
  const configured = commands.filter(command => command.enabled && command.targetSessionId === session.id && command.action === "shortcut");
  const ticketMap = actionsByName.get("ticket-map");
  const actions = [...selectedActions.slice(0, 1), ...(ticketMap ? [ticketMap] : []), ...configured, ...selectedActions.slice(1)].slice(0, Math.max(0, maxCount));
  const evidenceCommand = commands.find((command) => command.id === `action:${session.id}:info`);
  const moreCommand = commands.find((command) => command.id === "view:palette");
  if (!evidenceCommand || !moreCommand) throw new Error("workspace commands require evidence and palette descriptors");
  const guidanceIsActionable = guidanceAction === undefined || actions[0]?.id === `action:${session.id}:${guidanceAction}`;
  return { ...(guidance && guidanceIsActionable ? { guidance } : {}), actions, evidenceCommand, moreCommand };
}

/**
 * Matches rank by where the query hits: a label prefix, then the start of a label word, then anything else
 * (hint, key, session fields). The sort is stable, so catalog order holds inside each rank.
 */
export function searchDashboardCommands(commands: readonly DashboardCommand[], query: string): DashboardCommand[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...commands];
  return commands
    .filter((command) => {
      const session = sessionSearchTargets.get(command);
      return command.searchText.includes(normalized) || Boolean(session && matchesFilter(session, normalized));
    })
    .map((command) => ({ command, rank: labelMatchRank(command.label.toLowerCase(), normalized) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ command }) => command);
}

function labelMatchRank(label: string, query: string): number {
  if (label.startsWith(query)) return 0;
  for (let index = label.indexOf(query, 1); index > 0; index = label.indexOf(query, index + 1)) {
    if (!/[\p{L}\p{N}]/u.test(label[index - 1]!)) return 1;
  }
  return 2;
}

export function commandForKey(commands: readonly DashboardCommand[], data: string): DashboardCommand | undefined {
  return commands.find((command) => command.bindings.some((binding) => matchesDashboardShortcut(data, binding.key)));
}

export function pinnedDashboardFooter(width: number): string {
  const action = (name: string) => {
    const spec = actionSpecs.find((candidate) => candidate.name === name);
    if (!spec) throw new Error(`missing pinned footer action: ${name}`);
    return spec;
  };
  const pin = action("pin");
  const close = action("close-pin");
  const view = viewCommands({ sessions: [] });
  const palette = view.find((command) => command.id === "view:palette")!;
  const help = view.find((command) => command.id === "view:help")!;
  const item = (key: string, label: string) => `${key} ${label}`;
  if (width <= NARROW_LAYOUT_MAX_WIDTH) return [
    ...(width >= 50 ? [item(`1${glyphs.range}4`, "Slot")] : []),
    item(close.keys[0]!, close.footerLabel!), item(palette.displayKey!, palette.label), item(help.displayKey!, help.label),
  ].join(` ${glyphs.pendingStep} `);
  if (width < 80) return [item(`1${glyphs.range}4`, "Slot"), item(close.keys[0]!, close.footerLabel!), "Ctrl+Q", palette.displayKey, help.displayKey].join(` ${glyphs.pendingStep} `);
  const controls = [item(`1${glyphs.range}4`, "Assign"), item(`Alt+1${glyphs.range}4`, "Focus"), item(close.keys[0]!, close.footerLabel!), item("Ctrl+Q", "Return")];
  if (width < 100) return [...controls, palette.displayKey, help.displayKey].join(` ${glyphs.pendingStep} `);
  return [...controls.slice(0, 2), item(pin.keys[0]!, pin.footerLabel!), ...controls.slice(2), item(palette.displayKey!, palette.label), item(help.displayKey!, help.label)].join(` ${glyphs.pendingStep} `);
}

export function followDashboardFooter(width: number): string {
  const view = viewCommands({ sessions: [], pinState: { slots: [], count: 1, capacity: 2, constrained: false, following: true }, capabilities: { followSidePane: true } });
  const command = (id: string) => view.find((candidate) => candidate.id === id)!;
  const item = (key: string, label: string) => `${key} ${label}`;
  const follow = command("view:follow");
  const palette = command("view:palette");
  const help = command("view:help");
  const items = [item("Enter", "Type"), item(follow.displayKey!, "Leave"), item("Ctrl+Q", "Return"), item(palette.displayKey!, palette.label), item(help.displayKey!, help.label)];
  // Trailing items drop whole so phone and sidebar footers never cut a label.
  while (items.length > 2 && visibleWidth(items.join(` ${glyphs.pendingStep} `)) > width - 2) items.splice(items.length - 2, 1);
  return items.join(` ${glyphs.pendingStep} `);
}

export function conversationDashboardFooter(): string {
  const commands = viewCommands({ sessions: [], conversation: true });
  return [["view:conversation", "Overview"], ["view:palette", "Actions"], ["view:help", "Help"]]
    .map(([id, label]) => `${commands.find(command => command.id === id)!.displayKey} ${label}`).join(` ${glyphs.pendingStep} `);
}

/** `cardKeys` are keys the visible selected card already shows; the footer omits them so no key appears twice. */
export function dashboardFooter(width: number, options: { coaching?: boolean; requestCount?: number; filter?: string; cardKeys?: readonly string[]; board?: { laneKeys: boolean } } = {}): string {
  const global = viewCommands({ sessions: [], filter: options.filter, capabilities: { theme: true } });
  const item = (key: string, label: string) => `${key} ${label}`;
  const fromView = (id: string, label: string) => {
    const command = global.find((candidate) => candidate.id === id)!;
    return item(command.displayKey ?? "", label);
  };
  const reply = actionSpecs.find(spec => spec.name === "send")!;
  const replyItem = item(reply.keys[0]!, reply.label);
  const shown = new Set(options.cardKeys ?? []);
  // On a phone Help drops before the tap that leaves the board.
  const fleet = options.board ? [fromView("view:grouping", "Fleet")] : [];
  const items = (width < 40
    ? [fromView("view:next-request", "Next"), replyItem, fromView("view:palette", "Actions"), ...fleet]
    : [fromView("view:next-request", "Next request"), replyItem, fromView("view:palette", "All actions"), ...(width < 60 ? [...fleet, fromView("view:help", "Help")] : [fromView("view:help", "Help"), ...fleet])])
    .filter((footerItem) => !shown.has(footerItem.split(" ")[0]!));
  if (options.board?.laneKeys && width >= 40) items.push(item(`${LANE_KEYS.previous}/${LANE_KEYS.next}`, "Lane"));
  // Half-screen windows keep the short footer; the global extras need a wide window to read as one band.
  if (width >= 140) items.push(fromView("action:new", "New"), item("/", "Filter"), ...(options.board ? [] : [fromView("view:backlog", "Backlog"), fromView("view:fleet-grouping", "Group"), fromView("view:grouping", "Board")]));
  while (items.length > 1 && visibleWidth(items.join(` ${glyphs.pendingStep} `)) > width - (width > 60 ? 2 : 0)) items.pop();
  return items.join(` ${glyphs.pendingStep} `);
}

const keysOf = (spec: ActionSpec, shortcuts: readonly DashboardShortcut[] = []) => spec.yields ? spec.keys.filter((key) => !shortcuts.some((shortcut) => shortcut.key === key)) : spec.keys;

/** Card writes that share one exact-target receipt; a second one waits for the first to settle. */
const BRIDGE_WRITES = new Set(["send", "put-kept", "stop-turn", "compact"]);

function actionCommand(spec: ActionSpec, session: RuntimeSession, input: DashboardCommandInput, links?: readonly RuntimeSession[]): DashboardCommand {
  const availability = input.interactionBlockedReason ? disabled(input.interactionBlockedReason)
    : BRIDGE_WRITES.has(spec.name) && input.deliveryResult === "submitting" ? disabled("write is submitting") : spec.available(session, input);
  const closed = sessionClosure(session) !== undefined;
  const evidence = spec.name === "evidence" ? handoffEvidence(session) : undefined;
  const isPinned = input.pinState?.slots.includes(session.id) === true;
  const currentSlot = input.pinState?.slots?.findIndex((id) => id === session.id);
  // One destination is named and bound; several open a list bound to this session.
  const link = links?.length === 1 ? links[0] : undefined;
  const isQuestion = visibleAttention(session)?.kind === "question" || Boolean(input.interactionState?.pending.length || input.interactionState?.questionUnavailableReason);
  const label = spec.name === "open" && session.ended ? "Read answer"
    : spec.name === "delete" && session.ended ? "Remove"
    : spec.name === "open" && restartsOnOpen(session)
    ? "Restart"
    : spec.name === "open" && hasKeptPane(session)
      ? "Open"
    : spec.name === "open" && (isQuestion || input.conversation)
      ? "Open in Pi"
    : spec.name === "restore" && closed
      ? "Reopen"
    : evidence
      ? evidenceAction(evidence, visibleAttention(session)?.artifact ?? "")
    : spec.name === "next-skill" && availability.enabled
      ? `Next: /${nextSkill(session.workflow, input.interactionState?.skills ?? [])}`
    : spec.name === "pin" && isPinned
      ? `Focus slot ${(currentSlot ?? 0) + 1}`
      : spec.name === "pin" ? spec.label
      : spec.name === "go-fork" && link ? "Go to fork"
      : spec.name.startsWith("slot-") && currentSlot === Number(spec.name.slice(5)) - 1 ? `Focus slot ${currentSlot + 1}`
      : spec.label;
  const hint = spec.name === "open" && isQuestion
    ? "focus the real Pi questionnaire"
    : spec.name === "pin" && isPinned ? "focus this session's live pinned pane"
    : spec.name === "restore" && closed ? "clear the closure and return to Active without restarting Pi"
    : spec.name === "delete" && session.ended ? "take this subagent off the list; its answer stays on disk"
    : link ? `select ${link.title}`
    : links ? `choose from ${links.length} forks`
    : spec.hint;
  // Request-bound IDs keep a stale click from copying a newer handoff's evidence.
  const requestSuffix = spec.name === "delete" && session.ended ? `:${session.ended.at}`
    : spec.name === "evidence" ? `:${evidence?.token ?? ""}`
    : spec.name === "put-kept" || spec.name === "clear-kept" ? `:${input.keptText}`
    : spec.name === "earlier" ? `:${encodeURIComponent(input.earlier?.turn ?? "")}`
    : spec.name === "ticket-map" ? `:${encodeURIComponent(session.piSessionId ?? "")}`
    : spec.name === "copy-path" ? `:${encodeURIComponent(visibleAttention(session)?.requestId ?? "")}`
    // The exact conversation, request and snooze revision listed: a stale entry never defers or wakes a later one.
    : spec.name === "later" || spec.name === "wake" ? `:${encodeURIComponent(session.piSessionId ?? "")}:${encodeURIComponent(outstandingAttention(session)?.requestId ?? "")}:${encodeURIComponent(effectiveSnooze(session)?.revision ?? "")}`
    : links ? [session, ...(link ? [link] : [])].map((row) => `:${encodeURIComponent(row.id)}:${encodeURIComponent(row.piSessionId ?? "")}`).join("")
    // Bridge-bound IDs keep a stale palette or card submission from reaching a restarted Pi under the same row.
    : spec.bridgeBound ? `:${encodeURIComponent(session.piSessionId ?? "")}:${encodeURIComponent(session.interaction?.instanceId ?? "")}` : "";
  const keys = keysOf(spec, input.configuredShortcuts);
  return makeCommand({
    id: `action:${session.id}:${spec.name}${requestSuffix}`,
    group: "actions",
    label,
    hint,
    // While following a live row, Enter belongs to focus-follow; Open stays a palette/workspace action.
    ...(spec.name === "open" && input.pinState?.following && isLive(session) ? { bindings: [] } : { displayKey: keys[0], bindings: keys.map((key) => ({ key })) }),
    targetSessionId: session.id,
    action: spec.name,
    enabled: availability.enabled,
    disabledReason: availability.reason,
    searchText: `${keys.join(" ")} ${label} ${hint}${evidence?.kind === "site" ? " open site" : ""}`,
  });
}

function configuredCommand(shortcut: DashboardShortcut, index: number, session: RuntimeSession, input: DashboardCommandInput): DashboardCommand {
  const availability = input.interactionBlockedReason
    ? disabled(input.interactionBlockedReason)
    : input.deliveryResult === "submitting" ? disabled("write is submitting")
    : session.kind === "subagent"
    ? disabled("unavailable for subagents")
    : !isLive(session)
      ? disabled("session is not live")
      : input.capabilities?.runConfiguredShortcut !== true
        ? disabled("shortcut transport unavailable")
        : !session.interaction
          ? disabled("Restart this session to enable guarded commands")
          : !input.interactionState
            ? disabled("Checking Pi command readiness")
            : input.interactionState.pending.length
              ? disabled("Answer the pending question first")
            : input.interactionState.shortcutDisabledReason
              ? disabled(input.interactionState.shortcutDisabledReason)
              : enabled();
  return makeCommand({
    id: `shortcut:${session.id}:${index}:${shortcut.key}${session.interaction ? `:${encodeURIComponent(session.piSessionId ?? "")}:${encodeURIComponent(session.interaction.instanceId)}` : ""}`,
    group: "actions",
    label: shortcut.label ?? shortcut.send,
    hint: `send ${shortcut.send}`,
    displayKey: shortcut.key,
    bindings: [{ key: shortcut.key }],
    targetSessionId: session.id,
    action: "shortcut",
    enabled: availability.enabled,
    disabledReason: availability.reason,
    searchText: `${shortcut.key} ${shortcut.label ?? ""} ${shortcut.send} configured shortcut`,
  });
}

function projectCommand(name: string, label: string, hint: string, key: string, isEnabled: boolean, reason: string, blockedReason?: string): DashboardCommand {
  return makeCommand({
    id: `project:${name}`,
    group: "actions",
    label,
    hint,
    displayKey: key,
    bindings: [{ key }],
    enabled: isEnabled && !blockedReason,
    disabledReason: blockedReason ?? (isEnabled ? undefined : reason),
    searchText: `${key} ${label} ${hint}`,
  });
}

function filterCommands(input: DashboardCommandInput): DashboardCommand[] {
  const filters = [
    filterCommand("filter:open", `Filter${glyphs.ellipsis}`, "edit the free-text fleet filter", "/", true),
    filterCommand("filter:clear", "Clear filter", "show the complete fleet", undefined, input.filter !== undefined, input.filter === undefined ? "no filter is active" : undefined),
    filterCommand("filter:lifecycle:active", "Lifecycle: Active", "show Active sessions"),
    filterCommand("filter:lifecycle:backlog", "Lifecycle: Backlog", "show Backlog sessions"),
    filterCommand("filter:lifecycle:archived", "Lifecycle: Archived", "show Archived sessions"),
    ...statuses.map((status) => filterCommand(`filter:status:${status}`, `Status: ${titleCase(status)}`, `show ${status} sessions`)),
  ];
  // Only while something is deferred: the filter has nothing to find otherwise.
  const later = input.sessions.filter((session) => session.deferred).length;
  if (later) filters.push(filterCommand("filter:later", `Later ${glyphs.pendingStep} ${later}`, "show sessions with a deferred request"));
  const groups = [...new Set(input.sessions.map((session) => session.group))].sort((a, b) => compareCaseInsensitive(a, b));
  for (const group of groups) filters.push(filterCommand(`filter:group:${encodeURIComponent(group)}`, `Group: ${group}`, `show sessions in ${group}`));
  return filters;
}

function viewCommands(input: DashboardCommandInput): DashboardCommand[] {
  const newestAttention = input.attentionRequests?.[0];
  const attentionCommands = newestAttention ? [makeCommand({
    id: `view:locate-attention:${encodeURIComponent(newestAttention.sessionId)}:${encodeURIComponent(newestAttention.requestId)}`,
    group: "views",
    label: "Locate newest request",
    hint: "select and reveal the exact requesting session",
    targetSessionId: newestAttention.sessionId,
    attentionRequestId: newestAttention.requestId,
    enabled: true,
    searchText: "locate newest attention request needs you",
  })] : [];
  const bellEnabled = input.capabilities?.attentionBell === true;
  const bellOn = input.attentionBellEnabled === true;
  const followDefaultOn = input.followDefaultEnabled === true;
  const webOn = input.webInboxOn === true;
  const webAutostartOn = input.webAutostartEnabled === true;
  // Global toggles: not gated by interactionBlockedReason, which reports a missing session selection.
  const webAvailable = input.capabilities?.webInbox === true;
  const webReason = webAvailable ? undefined : "web app unavailable";
  return [
    makeCommand({ id: "action:new", group: "views", label: "New session", hint: "create a managed Pi session", displayKey: "n", bindings: [{ key: "n" }], enabled: true, searchText: "n new session create" }),
    makeCommand({ id: "view:conversation", group: "views", label: input.conversation ? "Return to overview" : "Conversation", helpLabel: "Show/hide conversation", hint: "read the selected conversation, also a subagent's, or its last answer once it ended; left/right and Enter open its work", displayKey: "c", bindings: [{ key: "c" }], enabled: !input.pinState?.count, disabledReason: input.pinState?.following ? FOLLOWING_REASON : input.pinState?.count ? "Close pinned panes to use Conversation" : undefined, searchText: "c conversation read overview" }),
    followCommand(input),
    makeCommand({ id: "view:palette", group: "views", label: "Actions", hint: "search actions, sessions, bounded context, and filters", displayKey: ":", bindings: [{ key: ":" }], enabled: true, searchText: ": actions commands palette sessions bounded context filters search" }),
    makeCommand({ id: "view:theme", group: "views", label: `Theme${glyphs.ellipsis}`, hint: "preview and select the dashboard theme", displayKey: "t", bindings: [{ key: "t" }], enabled: input.capabilities?.theme === true && !input.interactionBlockedReason, disabledReason: input.interactionBlockedReason ?? (input.capabilities?.theme === true ? undefined : "theme settings unavailable"), searchText: "t theme colors appearance" }),
    makeCommand({ id: "view:grouping", group: "views", label: "Workflow board", helpLabel: "Show/hide workflow board", hint: "toggle fleet and workflow grouping", displayKey: "S", bindings: [{ key: "S" }], enabled: true, searchText: "S workflow board fleet project stage grouping view" }),
    makeCommand({
      id: "view:fleet-grouping",
      group: "views",
      label: input.fleetGrouping === "repo" ? "Group fleet by status" : "Group fleet by repo",
      helpLabel: "Group fleet by status/repo",
      hint: "toggle status-first and repo-first fleet grouping",
      displayKey: "v",
      bindings: [{ key: "v" }],
      enabled: input.grouping !== "stage",
      disabledReason: input.grouping === "stage" ? "return to the fleet first" : undefined,
      searchText: "v fleet group grouping status repo repository view",
    }),
    ...laneCommands(input),
    ...promptCommands(input),
    makeCommand({
      id: "view:backlog",
      group: "views",
      label: parseDashboardFilter(input.filter).lifecycle.has("backlog") ? "Hide backlog" : "Show backlog",
      helpLabel: "Show/hide backlog",
      hint: "toggle Backlog in the lifecycle filter without moving sessions",
      displayKey: "b",
      bindings: [{ key: "b" }],
      enabled: true,
      searchText: "b backlog lifecycle filter visibility show hide",
    }),
    makeCommand({
      id: "view:next-request",
      group: "views",
      label: "Next request",
      hint: "select the next visible session that needs you",
      displayKey: "]",
      bindings: [{ key: "]" }],
      enabled: (input.visibleRequestCount ?? 0) > 0,
      disabledReason: (input.visibleRequestCount ?? 0) > 0 ? undefined : "no visible requests",
      searchText: "] next request needs you attention waiting jump",
    }),
    makeCommand({
      id: "view:undo",
      group: "views",
      label: input.undoLabel ? `Undo: ${input.undoLabel}` : "Undo",
      helpLabel: "Undo last change",
      hint: "reverse the last Backlog, Archive, Restore, Mark read, Move group, or removed subagents",
      displayKey: "z",
      bindings: [{ key: "z" }],
      enabled: Boolean(input.undoLabel),
      disabledReason: "nothing to undo",
      searchText: "z undo revert last change backlog archive restore reopen read group removed subagents",
    }),
    makeCommand({
      id: "action:close-idle-subagents-all",
      group: "views",
      label: "Close idle subagents (all sessions)",
      hint: "stop finished, waiting and failed subagents in every session; running ones stay",
      enabled: input.capabilities?.closeIdleSubagents === true && idleSubagentIds(input.sessions).length > 0,
      disabledReason: input.capabilities?.closeIdleSubagents === true ? "no idle subagents" : "close subagents unavailable",
      searchText: "close idle subagents all sessions stop clean up children",
    }),
    makeCommand({ id: "view:usage", group: "views", label: "Usage", hint: "account limits, token history and API-equivalent cost estimates", displayKey: "u", bindings: [{ key: "u" }], enabled: true, searchText: "u usage quota limits tokens costs analytics" }),
    makeCommand({ id: "view:help", group: "views", label: "Help", hint: "show all dashboard shortcuts", displayKey: "?", bindings: [{ key: "?" }], enabled: true, searchText: "? help shortcuts" }),
    makeCommand({ id: "view:quit", group: "views", label: "Quit", hint: "close the dashboard", displayKey: "q", bindings: [{ key: "q" }], enabled: true, searchText: "q quit close dashboard" }),
    ...attentionCommands,
    makeCommand({
      id: "view:attention-bell",
      group: "views",
      label: `Attention bell: ${bellOn ? "On" : "Off"}`,
      helpLabel: "Attention bell",
      helpHint: "toggle the optional attention sound",
      hint: `turn ${bellOn ? "off" : "on"} the optional attention sound`,
      enabled: bellEnabled,
      disabledReason: input.capabilities?.attentionBell === true ? undefined : "attention bell setting unavailable",
      searchText: `attention bell sound ${bellOn ? "on disable off" : "off enable on"}`,
    }),
    makeCommand({
      id: "view:follow-default",
      group: "views",
      label: `Follow view by default: ${followDefaultOn ? "On" : "Off"}`,
      helpLabel: "Follow view by default",
      helpHint: "open follow view on start and keep it after archive or stop",
      hint: `turn ${followDefaultOn ? "off" : "on"} automatic follow view`,
      enabled: input.capabilities?.followDefault === true,
      disabledReason: input.capabilities?.followDefault === true ? undefined : "follow default setting unavailable",
      searchText: `follow view by default automatic o ${followDefaultOn ? "on disable off" : "off enable on"}`,
    }),
    makeCommand({
      id: webOn ? "view:web-stop" : "view:web-start",
      group: "views",
      label: `Web app: ${webOn ? "On" : "Off"}`,
      helpLabel: "Web app",
      helpHint: "start or stop pi-hub web for your phone or browser",
      hint: webOn ? "stop pi-hub web" : "start pi-hub web in tmux session pi-hub-web",
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: `web app pi-hub web server tailscale phone ${webOn ? "on stop disable off" : "off start enable on"}`,
    }),
    ...(webOn ? [makeCommand({
      id: "view:web-address",
      group: "views",
      label: "Web app address",
      hint: "copy, scan or open the web app address",
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: "web app address url qr code copy scan open tailscale phone",
    })] : []),
    makeCommand({
      id: "view:web-autostart",
      group: "views",
      label: `Start web app with dashboard: ${webAutostartOn ? "On" : "Off"}`,
      helpLabel: "Start web app with dashboard",
      helpHint: "start pi-hub web when the dashboard opens",
      hint: `turn ${webAutostartOn ? "off" : "on"} starting pi-hub web when the dashboard opens`,
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: `start web app with dashboard autostart automatic pi-hub web phone ${webAutostartOn ? "on disable off" : "off enable on"}`,
    }),
    ...[1, 2, 3, 4].map((slot) => {
      const sessionId = input.pinState?.slots?.[slot - 1];
      const enabled = Boolean(sessionId && input.capabilities?.focusSidePaneSlot === true && !input.interactionBlockedReason);
      return makeCommand({
        id: `view:focus-slot-${slot}`,
        group: "views",
        label: `Focus slot ${slot}`,
        hint: `focus the live session in slot ${slot}`,
        displayKey: `Alt+${slot}`,
        bindings: [{ key: `M-${slot}` }],
        enabled,
        disabledReason: input.interactionBlockedReason ?? (sessionId ? "slot focus transport unavailable" : `slot ${slot} is empty`),
        searchText: `M-${slot} Alt+${slot} focus slot ${slot}`,
      });
    }),
  ];
}

/** Board-only keys. They are not reserved: a configured shortcut on `h` or `l` keeps its key, and these stay in the palette. */
export const LANE_KEYS = { previous: "h", next: "l" } as const;

export function laneKeysTaken(shortcuts: readonly DashboardShortcut[] = []): boolean {
  return shortcuts.some((shortcut) => shortcut.key === LANE_KEYS.previous || shortcut.key === LANE_KEYS.next);
}

function laneCommands(input: DashboardCommandInput): DashboardCommand[] {
  return (["previous", "next"] as const).map((side) => {
    const key = LANE_KEYS[side];
    const free = !input.configuredShortcuts?.some((shortcut) => shortcut.key === key);
    return makeCommand({
      id: `view:${side}-lane`,
      group: "views",
      label: `${titleCase(side)} lane`,
      hint: `on the workflow board, select the first card of the ${side} lane with cards`,
      // Off the board the keys do nothing, so a stray letter shows no refusal.
      ...(free ? { displayKey: key, bindings: input.grouping === "stage" ? [{ key }] : [] } : {}),
      enabled: input.grouping === "stage",
      disabledReason: "open the workflow board first",
      searchText: `${free ? key : ""} ${side} lane column step workflow board`,
    });
  });
}

/** Conversation-only keys, free for a configured shortcut as the lane keys are. */
const PROMPT_KEYS = { previous: "K", next: "J" } as const;

function promptCommands(input: DashboardCommandInput): DashboardCommand[] {
  return (["previous", "next"] as const).map((side) => {
    const key = PROMPT_KEYS[side];
    const free = !input.configuredShortcuts?.some((shortcut) => shortcut.key === key);
    return makeCommand({
      id: `view:${side}-prompt`,
      group: "views",
      label: `${titleCase(side)} prompt`,
      hint: side === "previous" ? "in Conversation, go to the message you wrote before" : "in Conversation, go to the message you wrote next, or to the end",
      ...(free ? { displayKey: key, bindings: input.conversationFocused ? [{ key }] : [] } : {}),
      enabled: input.conversation === true,
      disabledReason: "open Conversation first (c)",
      searchText: `${free ? key : ""} ${side} prompt message turn jump conversation`,
    });
  });
}

function filterCommand(id: string, label: string, hint: string, key?: string, isEnabled = true, reason?: string): DashboardCommand {
  return makeCommand({ id, group: "filters", label, hint, displayKey: key, bindings: key ? [{ key }] : [], enabled: isEnabled, disabledReason: reason, searchText: `${key ?? ""} ${label} ${hint}` });
}

function makeCommand(command: Omit<DashboardCommand, "bindings" | "searchText"> & Partial<Pick<DashboardCommand, "bindings" | "searchText">>): DashboardCommand {
  const disabledReason = command.enabled ? undefined : command.disabledReason ?? "command unavailable";
  return { ...command, displayKey: command.displayKey === undefined ? undefined : formatKey(command.displayKey), bindings: command.bindings ?? [], disabledReason, searchText: (command.searchText ?? `${command.label} ${command.hint}`).toLowerCase() };
}

function sessionHint(session: RuntimeSession): string {
  const ticket = session.context?.ticket?.id ?? session.workflow?.ticketId;
  return [ticket ? `#${ticket}` : undefined, session.group, session.status].filter(Boolean).join(` ${glyphs.pendingStep} `);
}

function openAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  // Nothing is left to attach to: Open reads its saved answer in Conversation.
  if (session.ended) return input.conversation ? disabled("subagent session ended") : input.pinState?.count ? disabled("Close pinned panes to use Conversation") : enabled();
  if (isLive(session) || subagentAttachable(session) || hasKeptPane(session)) return input.capabilities?.openSession === true ? enabled() : disabled("session transport unavailable");
  if (session.kind === "subagent") return disabled("subagent session ended");
  return input.capabilities?.restart === true ? enabled() : disabled("restart transport unavailable");
}

function slotAvailability(slot: number): ActionSpec["available"] {
  return (session, input) => {
    if (input.pinState?.following) return disabled(FOLLOWING_REASON);
    if (!isLive(session)) return disabled("session is not live");
    if (input.capabilities?.assignSidePaneSlot !== true) return disabled("slot assignment transport unavailable");
    const state = input.pinState;
    if (!state) return disabled("pin state unavailable");
    const existingSlot = state.slots?.findIndex((id) => id === session.id) ?? -1;
    if (existingSlot === slot - 1) return enabled();
    const occupantId = state.slots?.[slot - 1];
    if (occupantId) {
      const title = input.sessions.find((candidate) => candidate.id === occupantId)?.title ?? occupantId;
      return disabled(`Slot ${slot} contains ${title}; close it first`);
    }
    if (state.constrained) return disabled("pin layout is constrained; widen the dashboard or close a pin");
    if (existingSlot >= 0) return enabled();
    return pinCountAvailability(state);
  };
}

function followCommand(input: DashboardCommandInput): DashboardCommand {
  const following = input.pinState?.following === true;
  const selected = input.selectedId ? input.sessions.find((session) => session.id === input.selectedId) : undefined;
  const availability = input.interactionBlockedReason ? disabled(input.interactionBlockedReason)
    : input.capabilities?.followSidePane !== true ? disabled("follow view unavailable")
    : following ? enabled()
    : !selected || !isLive(selected) ? disabled("select a live session to follow")
    : (input.pinState?.count ?? 0) > 0 ? disabled("close pins first")
    : (input.pinState?.capacity ?? 0) < 1 ? disabled("follow view needs 100 columns")
    : enabled();
  return makeCommand({
    id: "view:follow",
    group: "views",
    label: following ? "Leave follow view" : "Follow view",
    helpLabel: "Follow view on/off",
    hint: following ? "close the follow pane without stopping Pi" : "show the selected session beside the list; Enter types into it",
    displayKey: "o",
    bindings: [{ key: "o" }],
    ...(!following && selected ? { targetSessionId: selected.id } : {}),
    enabled: availability.enabled,
    disabledReason: availability.reason,
    searchText: "o follow view live pane selected sidebar codex",
  });
}

function pinAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (input.pinState?.following) return disabled(FOLLOWING_REASON);
  if (!isLive(session)) return disabled("session is not live");
  if (input.capabilities?.pinSidePane !== true) return disabled("pin transport unavailable");
  const state = input.pinState;
  if (!state) return disabled("pin state unavailable");
  if (state.slots.includes(session.id)) return enabled();
  if (state.constrained) return disabled("pin layout is constrained; widen the dashboard or close a pin");
  return pinCountAvailability(state);
}

function pinCountAvailability(state: DashboardPinState): Availability {
  if (state.capacity < 1) return disabled("pinning needs 100 columns; use Enter instead");
  if (state.count >= state.capacity) {
    return state.capacity === 2
      ? disabled("a third pin needs 160 columns; close a pin or use Enter instead")
      : disabled(`${state.capacity} sessions are already pinned; close a pin or use Enter instead`);
  }
  return enabled();
}

/** Subagents under `ownerId`, or in the whole fleet, that are not starting or running. */
export function idleSubagentIds(sessions: readonly RuntimeSession[], ownerId?: string): string[] {
  const rows = ownerId === undefined ? sessions : createSessionTreeIndex(sessions).descendants(ownerId);
  return rows.filter((session) => session.kind === "subagent" && !session.ended && session.status !== "starting" && session.status !== "running").map((session) => session.id);
}

function isLive(session: RuntimeSession): boolean {
  return session.status !== "stopped" && session.status !== "error";
}

/** A failed launch whose pane the wrapper kept: Open attaches to read it, and only Restart replaces it. */
function hasKeptPane(session: RuntimeSession): boolean {
  return session.status === "error" && session.statusEvidence?.tmux.exitStatus !== undefined;
}

/** A parent that is not running and has no pane to show: Open (Enter) restarts it. */
export function restartsOnOpen(session: RuntimeSession): boolean {
  return session.kind !== "subagent" && !isLive(session) && !hasKeptPane(session);
}

// Hub never restarts subagents; a red subagent whose tmux session still exists stays attachable.
function subagentAttachable(session: RuntimeSession): boolean {
  return session.kind === "subagent" && session.status === "error" && session.statusEvidence?.tmux.state === "present";
}

function enabled(): Availability {
  return { enabled: true };
}

function disabled(reason: string): Availability {
  return { enabled: false, reason };
}

function titleCase(value: string): string {
  return `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

function compareCaseInsensitive(left: string, right: string): number {
  const lowerLeft = left.toLowerCase();
  const lowerRight = right.toLowerCase();
  return lowerLeft < lowerRight ? -1 : lowerLeft > lowerRight ? 1 : left < right ? -1 : left > right ? 1 : 0;
}

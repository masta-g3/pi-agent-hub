import { glyphs } from "./glyphs.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { answerUnavailableReason, type SessionInteractionState } from "../core/session-interaction.js";
import type { DashboardShortcut } from "../core/dashboard-shortcuts.js";
import { createSessionTreeIndex, matchesFilter } from "../core/session-tree.js";
import { sessionClosure } from "../core/session-bucket.js";
import { isUnread, visibleAttention } from "../core/unread.js";
import { handoffEvidence } from "../core/row-lead.js";
import { parseDashboardFilter } from "../core/dashboard-filter.js";
import { nextSkill } from "../core/skill-reply.js";
import type { RuntimeSession, SessionStatus } from "../core/types.js";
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
  renameSession?: boolean;
  syncPiName?: boolean;
  sendMessage?: boolean;
  stopTurn?: boolean;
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
  attentionBell?: boolean;
  followDefault?: boolean;
  webInbox?: boolean;
  answerQuestion?: boolean;
  evidence?: boolean;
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
  available(session: RuntimeSession, input: DashboardCommandInput): Availability;
}

const sessionSearchTargets = new WeakMap<DashboardCommand, RuntimeSession>();
const statuses: SessionStatus[] = ["starting", "running", "waiting", "idle", "error", "stopped"];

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
  { name: "restart", label: `Restart choices${glyphs.ellipsis}`, hint: "resume, start a new conversation, or restart Active sessions", keys: ["r"], available: mainCapability("restart", "restart unavailable") },
  { name: "send", label: "Reply", hint: "send, steer now, or queue for later from this card", keys: ["p"], available: sendAvailability },
  { name: "next-skill", label: "Next skill", hint: "send the next workflow step's skill once the current step is complete", keys: [">"], available: nextSkillAvailability },
  { name: "rename", label: `Rename${glyphs.ellipsis}`, hint: "change the Pi session name", keys: ["R", "e"], available: renameAvailability },
  { name: "sync-name", label: "Sync Pi name", hint: "read the latest native Pi name", keys: ["N", "M-n"], available: mainCapability("syncPiName", "Pi name sync unavailable") },
  { name: "fork", label: `Fork${glyphs.ellipsis}`, hint: "fork the saved conversation", keys: ["f"], available: forkAvailability },
  { name: "fork-compact", label: `Fork and compact${glyphs.ellipsis}`, hint: "fork, reset the name and inherited ticket/workflow metadata, then compact", keys: ["F"], available: forkAvailability },
  { name: "move-group", label: `Move group${glyphs.ellipsis}`, hint: "change this session's group", keys: ["g"], available: mainAvailability },
  { name: "rename-group", label: `Rename group${glyphs.ellipsis}`, hint: "rename this group for every session", keys: ["G"], available: mainAvailability },
  { name: "archive", label: `Archive${glyphs.ellipsis}`, hint: "record done or abandoned, or archive only, without stopping Pi", keys: ["A"], available: archiveAvailability },
  { name: "backlog", label: "Backlog", hint: "move to Backlog without stopping Pi", keys: ["B"], available: backlogAvailability },
  { name: "restore", label: "Restore active", hint: "return this session to Active", keys: ["U"], available: restoreAvailability },
  { name: "delete", label: `Delete${glyphs.ellipsis}`, hint: "remove the Hub session record", keys: ["d"], available: capability("deleteSession", "delete unavailable") },
  { name: "close-idle-subagents", label: "Close idle subagents", hint: "stop finished, waiting and failed subagents under this session; running ones stay", keys: ["X"], available: closeIdleSubagentsAvailability },
  { name: "finish-worktree", label: `Finish worktree${glyphs.ellipsis}`, hint: "finish or discard the Hub-owned worktree", keys: ["w"], available: worktreeAvailability },
  { name: "skills", label: `Skills${glyphs.ellipsis}`, hint: "edit project skills", keys: ["s"], available: mainCapability("skills", "Skills catalog unavailable") },
  { name: "mcp", label: `MCP${glyphs.ellipsis}`, hint: "edit project MCP servers", keys: ["m"], available: mainCapability("mcp", "MCP catalog unavailable") },
  { name: "pin", label: "Pin next free slot", footerLabel: "Next", hint: "show this live session in the lowest free slot", keys: ["P"], available: pinAvailability },
  ...slotActionSpecs,
  { name: "close-pin", label: "Close pin", footerLabel: "Close", hint: "close this session's pinned pane without stopping Pi", keys: ["x"], available: closePinAvailability },
  { name: "size-increase", label: "Size +", footerLabel: "Size", hint: "increase the main pinned-pane split", keys: ["+"], available: resizeAvailability },
  { name: "size-decrease", label: "Size -", footerLabel: "Size", hint: "decrease the main pinned-pane split", keys: ["-"], available: resizeAvailability },
  { name: "info", label: "Details", hint: "show runtime and placement evidence", keys: ["i"], available: () => enabled() },
  { name: "message", label: "Full message", hint: "show or fold the agent's whole latest message in its card", keys: ["C"], available: mainAvailability },
  { name: "evidence", label: "Evidence", hint: "inspect the exact evidence from this handoff", keys: ["V"], available: evidenceAvailability },
  { name: "copy-path", label: "Copy path", hint: "copy the handoff evidence path", keys: ["y"], available: copyPathAvailability },
  { name: "mark-read", label: "Mark read", hint: "acknowledge the selected waiting session", keys: ["a"], available: markReadAvailability },
  // No direct keys, since reserving one would break existing configured shortcuts that use it.
  { name: "stop-turn", label: "Stop turn", hint: "interrupt the agent's turn; Pi stays open", keys: [], bridgeBound: true, available: stopTurnAvailability },
  { name: "compact", label: "Compact", hint: "summarize the conversation to free context", keys: [], bridgeBound: true, available: compactAvailability },
];

export interface DashboardHelpSection {
  label: string;
  commands: readonly Pick<DashboardCommand, "label" | "hint" | "displayKey">[];
  paletteNote?: boolean;
}

/** Static reference uses catalog base labels, never selected-target availability. */
export function dashboardHelpSections(shortcuts: readonly DashboardShortcut[] = []): DashboardHelpSection[] {
  const isFollowFocus = (spec: ActionSpec) => spec.name === "focus-follow";
  const isPin = (spec: ActionSpec) => spec.name === "pin" || spec.name === "close-pin" || spec.name.startsWith("slot-") || spec.name.startsWith("size-");
  const reference = (spec: ActionSpec) => ({ label: spec.label, hint: spec.hint, displayKey: spec.keys[0] === undefined ? undefined : formatKey(spec.keys[0]) });
  const views = viewCommands({ sessions: [] }).map(command => ({
    ...command, label: command.helpLabel ?? command.label, hint: command.helpHint ?? command.hint,
  }));
  return [
    { label: "Session actions", commands: [
      { label: "Answer pending question", hint: "answer on the selected card; Esc leaves without declining", displayKey: "Tab" },
      { label: "Question note / Context / Original", hint: "inside answer focus; text editors keep literal input", displayKey: "n / C / O" },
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
      id: `action:${selected.id}:answer:${encodeURIComponent(selected.piSessionId ?? "")}:${encodeURIComponent(selected.interaction.instanceId)}:${encodeURIComponent(input.interactionState.pending[0]!.toolCallId)}`, group: "actions", label: "Answer", hint: "answer the pending questionnaire on its card", displayKey: "Tab", bindings: [{ key: "Tab" }], targetSessionId: selected.id,
      enabled: !input.interactionBlockedReason && !answerUnavailableReason(input.interactionState), disabledReason: input.interactionBlockedReason ?? answerUnavailableReason(input.interactionState), searchText: "answer question questionnaire",
    }));
    if (input.deliveryResult && input.deliveryResult !== "submitting") commands.push(makeCommand({
      id: `action:${selected.id}:dismiss-result:${encodeURIComponent(selected.piSessionId ?? "")}:${encodeURIComponent(selected.interaction?.instanceId ?? "")}`,
      group: "actions", label: "Dismiss result", hint: "hide this session's delivery result", targetSessionId: selected.id,
      enabled: !input.interactionBlockedReason, disabledReason: input.interactionBlockedReason, searchText: "dismiss result receipt delivery",
    }));
    for (const spec of actionSpecs) {
      if (spec.name === "focus-follow" && !(input.pinState?.following && isLive(selected))) continue;
      commands.push(actionCommand(spec, selected, input));
    }
    for (const [index, shortcut] of (input.configuredShortcuts ?? []).entries()) commands.push(configuredCommand(shortcut, index, selected, input));
  } else {
    commands.push(projectCommand("skills", `Skills${glyphs.ellipsis}`, "edit dashboard-project skills", "s", input.capabilities?.skills === true, "Skills catalog unavailable", input.interactionBlockedReason));
    commands.push(projectCommand("mcp", `MCP${glyphs.ellipsis}`, "edit dashboard-project MCP servers", "m", input.capabilities?.mcp === true, "MCP catalog unavailable", input.interactionBlockedReason));
  }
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
      actionNames = ["evidence", "next-skill", "open", "send", "copy-path", "mark-read"];
    } else if (attention.kind === "question") {
      const answer = commands.find((command) => command.targetSessionId === session.id && command.id.startsWith(`action:${session.id}:answer`));
      // Why Hub cannot answer stands on its own; it does not depend on which action leads.
      guidance = answer && !answer.enabled ? answer.disabledReason : undefined;
      actionNames = ["answer", "open", "mark-read"];
    } else {
      actionNames = ["send", "open", "copy-path", "mark-read"];
    }
  } else if (session.kind === "subagent") {
    actionNames = ["open", "info"];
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
      .map((command) => [command.id.slice(`action:${session.id}:`.length).split(":")[0]!, command]),
  );
  if (actionsByName.has("answer") && !actionNames.includes("answer")) actionNames = ["answer", "open", ...actionNames.filter(name => name !== "open")];
  if (attention?.kind === "question" && actionsByName.has("answer")) {
    actionNames = ["answer", "send", "open", "mark-read"];
    guidance = undefined;
    guidanceAction = undefined;
  }
  const selectedActions = actionNames.map((name) => actionsByName.get(name)).filter((command): command is DashboardCommand => command !== undefined);
  const reopen = closed ? actionsByName.get("restore") : undefined;
  // Live requests and errors keep their primary action; Reopen stays reachable just behind it.
  if (reopen && !selectedActions.includes(reopen)) selectedActions.splice(1, 0, reopen);
  const configured = commands.filter(command => command.enabled && command.targetSessionId === session.id && command.id.startsWith("shortcut:"));
  const actions = [...selectedActions.slice(0, 1), ...configured, ...selectedActions.slice(1)].slice(0, Math.max(0, maxCount));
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
export function dashboardFooter(width: number, options: { coaching?: boolean; requestCount?: number; filter?: string; cardKeys?: readonly string[] } = {}): string {
  const global = viewCommands({ sessions: [], filter: options.filter, capabilities: { theme: true } });
  const item = (key: string, label: string) => `${key} ${label}`;
  const fromView = (id: string, label: string) => {
    const command = global.find((candidate) => candidate.id === id)!;
    return item(command.displayKey ?? "", label);
  };
  const reply = actionSpecs.find(spec => spec.name === "send")!;
  const replyItem = item(reply.keys[0]!, reply.label);
  const shown = new Set(options.cardKeys ?? []);
  const items = (width < 40
    ? [fromView("view:next-request", "Next"), replyItem, fromView("view:palette", "Actions")]
    : [fromView("view:next-request", "Next request"), replyItem, fromView("view:palette", "All actions"), fromView("view:help", "Help")])
    .filter((footerItem) => !shown.has(footerItem.split(" ")[0]!));
  // Half-screen windows keep the short footer; the global extras need a wide window to read as one band.
  if (width >= 140) items.push(fromView("action:new", "New"), item("/", "Filter"), fromView("view:backlog", "Backlog"), fromView("view:fleet-grouping", "Group"), fromView("view:grouping", "Board"));
  while (items.length > 1 && visibleWidth(items.join(` ${glyphs.pendingStep} `)) > width - (width > 60 ? 2 : 0)) items.pop();
  return items.join(` ${glyphs.pendingStep} `);
}

/** Card writes that share one exact-target receipt; a second one waits for the first to settle. */
const BRIDGE_WRITES = new Set(["send", "stop-turn", "compact"]);

function actionCommand(spec: ActionSpec, session: RuntimeSession, input: DashboardCommandInput): DashboardCommand {
  const availability = input.interactionBlockedReason ? disabled(input.interactionBlockedReason)
    : BRIDGE_WRITES.has(spec.name) && input.deliveryResult === "submitting" ? disabled("write is submitting") : spec.available(session, input);
  const closed = sessionClosure(session) !== undefined;
  const evidence = spec.name === "evidence" ? handoffEvidence(session) : undefined;
  const isPinned = input.pinState?.slots.includes(session.id) === true;
  const currentSlot = input.pinState?.slots?.findIndex((id) => id === session.id);
  const isQuestion = visibleAttention(session)?.kind === "question" || Boolean(input.interactionState?.pending.length || input.interactionState?.questionUnavailableReason);
  const label = spec.name === "open" && restartsOnOpen(session)
    ? "Restart"
    : spec.name === "open" && hasKeptPane(session)
      ? "Open"
    : spec.name === "open" && (isQuestion || input.conversation)
      ? "Open in Pi"
    : spec.name === "restore" && closed
      ? "Reopen"
    : spec.name === "evidence" && evidence?.kind === "file"
      ? "Review diff"
    : spec.name === "evidence" && evidence?.kind === "site"
      ? "Open site"
    : spec.name === "next-skill" && availability.enabled
      ? `Next: /${nextSkill(session.workflow, input.interactionState?.skills ?? [])}`
    : spec.name === "pin" && isPinned
      ? `Focus slot ${(currentSlot ?? 0) + 1}`
      : spec.name === "pin" ? spec.label
      : spec.name.startsWith("slot-") && currentSlot === Number(spec.name.slice(5)) - 1 ? `Focus slot ${currentSlot + 1}`
      : spec.label;
  const hint = spec.name === "open" && isQuestion
    ? "focus the real Pi questionnaire"
    : spec.name === "pin" && isPinned ? "focus this session's live pinned pane"
    : spec.name === "restore" && closed ? "clear the closure and return to Active without restarting Pi"
    : spec.hint;
  // Request-bound IDs keep a stale click from copying a newer handoff's evidence.
  const requestSuffix = spec.name === "evidence" ? `:${evidence?.token ?? ""}`
    : spec.name === "copy-path" ? `:${encodeURIComponent(visibleAttention(session)?.requestId ?? "")}`
    // Bridge-bound IDs keep a stale palette or card submission from reaching a restarted Pi under the same row.
    : spec.bridgeBound ? `:${encodeURIComponent(session.piSessionId ?? "")}:${encodeURIComponent(session.interaction?.instanceId ?? "")}` : "";
  return makeCommand({
    id: `action:${session.id}:${spec.name}${requestSuffix}`,
    group: "actions",
    label,
    hint,
    // While following a live row, Enter belongs to focus-follow; Open stays a palette/workspace action.
    ...(spec.name === "open" && input.pinState?.following && isLive(session) ? { bindings: [] } : { displayKey: spec.keys[0], bindings: spec.keys.map((key) => ({ key })) }),
    targetSessionId: session.id,
    enabled: availability.enabled,
    disabledReason: availability.reason,
    searchText: `${spec.keys.join(" ")} ${label} ${hint}`,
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
  const webReason = webAvailable ? undefined : "phone inbox unavailable";
  return [
    makeCommand({ id: "action:new", group: "views", label: "New session", hint: "create a managed Pi session", displayKey: "n", bindings: [{ key: "n" }], enabled: true, searchText: "n new session create" }),
    makeCommand({ id: "view:conversation", group: "views", label: input.conversation ? "Return to overview" : "Conversation", helpLabel: "Show/hide conversation", hint: "read the selected live conversation", displayKey: "c", bindings: [{ key: "c" }], enabled: !input.pinState?.count, disabledReason: input.pinState?.following ? FOLLOWING_REASON : input.pinState?.count ? "Close pinned panes to use Conversation" : undefined, searchText: "c conversation read overview" }),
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
      hint: "reverse the last Backlog, Archive, Restore, Mark read, or Move group",
      displayKey: "z",
      bindings: [{ key: "z" }],
      enabled: Boolean(input.undoLabel),
      disabledReason: "nothing to undo",
      searchText: "z undo revert last change backlog archive restore reopen read group",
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
      label: `Phone inbox: ${webOn ? "On" : "Off"}`,
      helpLabel: "Phone inbox",
      helpHint: "start or stop pi-hub web for the phone page",
      hint: webOn ? "stop pi-hub web" : "start pi-hub web in tmux session pi-hub-web",
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: `phone inbox pi-hub web server tailscale ${webOn ? "on stop disable off" : "off start enable on"}`,
    }),
    ...(webOn ? [makeCommand({
      id: "view:web-address",
      group: "views",
      label: "Phone inbox address",
      hint: "copy, scan or open the phone inbox address",
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: "phone inbox address url qr code copy scan open tailscale",
    })] : []),
    makeCommand({
      id: "view:web-autostart",
      group: "views",
      label: `Start phone inbox with dashboard: ${webAutostartOn ? "On" : "Off"}`,
      helpLabel: "Start phone inbox with dashboard",
      helpHint: "start pi-hub web when the dashboard opens",
      hint: `turn ${webAutostartOn ? "off" : "on"} starting pi-hub web when the dashboard opens`,
      enabled: webAvailable,
      disabledReason: webReason,
      searchText: `start phone inbox with dashboard autostart automatic pi-hub web ${webAutostartOn ? "on disable off" : "off enable on"}`,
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
  if (isLive(session) || subagentAttachable(session) || hasKeptPane(session)) return input.capabilities?.openSession === true ? enabled() : disabled("session transport unavailable");
  if (session.kind === "subagent") return disabled("subagent session ended");
  return input.capabilities?.restart === true ? enabled() : disabled("restart transport unavailable");
}

/** A live parent whose bound bridge reports message delivery; Reply, Stop turn and Compact all need it. */
function bridgeAvailability(name: keyof DashboardCommandCapabilities, reason: string): ActionSpec["available"] {
  return (session, input) => {
    const live = liveMainCapability(name, reason)(session, input);
    if (!live.enabled) return live;
    if (!session.piSessionId || !session.interaction) return disabled("Reload Pi in this session to enable message delivery");
    if (!input.interactionState) return disabled("Checking Pi message delivery; try again shortly");
    if (!input.interactionState.messageDelivery) return disabled("Reload Pi in this session to enable message delivery");
    return enabled();
  };
}

function sendAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  return bridgeAvailability("sendMessage", "send transport unavailable")(session, input);
}

function stopTurnAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  const bridge = bridgeAvailability("stopTurn", "stop transport unavailable")(session, input);
  if (!bridge.enabled) return bridge;
  return input.interactionState?.messageDelivery === "busy" ? enabled() : disabled("Pi is not working");
}

/** Compact goes through Reply's send path; Pi runs `/compact` only while idle. */
function compactAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  const send = sendAvailability(session, input);
  if (!send.enabled) return send;
  return input.interactionState?.messageDelivery === "idle" ? enabled() : disabled("Pi is busy");
}

function nextSkillAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  const send = sendAvailability(session, input);
  if (!send.enabled) return send;
  if (!session.workflow) return disabled("no workflow step to continue");
  if (!session.workflow.currentStepComplete) return disabled("current workflow step is not complete");
  if (!nextSkill(session.workflow, input.interactionState?.skills ?? [])) return disabled("next workflow step is not a skill loaded in this session");
  if (input.interactionState?.messageDelivery !== "idle") return disabled("Pi is busy; reply with Steer or Queue instead");
  return enabled();
}

function renameAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  const main = mainAvailability(session);
  if (!main.enabled) return main;
  if (!isLive(session)) return disabled("restart the Pi session before renaming");
  if (session.context?.ticket) return disabled("linked ticket owns the session name");
  return input.capabilities?.renameSession === true ? enabled() : disabled("rename transport unavailable");
}

function forkAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  const main = mainAvailability(session);
  if (!main.enabled) return main;
  if (session.worktreeOwnedByHub === true || session.worktreePath) return disabled("Hub-owned worktree sessions cannot be forked");
  return input.capabilities?.forkSession === true ? enabled() : disabled("fork unavailable");
}

function backlogAvailability(session: RuntimeSession): Availability {
  const main = mainAvailability(session);
  if (!main.enabled) return main;
  return session.bucket === "backlog" ? disabled("session is already in Backlog") : archiveAvailability(session);
}

/** Open archived parents stay eligible so the chooser can still record Done or Abandoned. */
function archiveAvailability(session: RuntimeSession): Availability {
  const main = mainAvailability(session);
  if (!main.enabled) return main;
  return sessionClosure(session) ? disabled("session is closed; Reopen it first") : enabled();
}

function restoreAvailability(session: RuntimeSession): Availability {
  const main = mainAvailability(session);
  if (!main.enabled) return main;
  return session.bucket || sessionClosure(session) ? enabled() : disabled("session already active");
}

function markReadAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (!isUnread(session)) return disabled("session has no unread attention");
  return input.capabilities?.acknowledge === true ? enabled() : disabled("acknowledge unavailable");
}

function evidenceAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (!handoffEvidence(session)) return disabled("no actionable handoff evidence");
  return input.capabilities?.evidence === true ? enabled() : disabled("evidence unavailable");
}

function copyPathAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (!visibleAttention(session)?.artifact) return disabled("no handoff evidence path");
  return input.capabilities?.copyPath === true ? enabled() : disabled("clipboard unavailable");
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

const FOLLOWING_REASON = "leave follow view first (o)";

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

function focusFollowAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (!input.pinState?.following || !isLive(session)) return disabled("follow view is off");
  return input.capabilities?.focusFollow === true ? enabled() : disabled("follow focus transport unavailable");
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

function closePinAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (input.pinState?.following) return disabled(FOLLOWING_REASON);
  if (!input.pinState?.slots.includes(session.id)) return disabled("session is not pinned");
  return input.capabilities?.closeSidePane === true ? enabled() : disabled("close pin transport unavailable");
}

function resizeAvailability(_session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (input.pinState?.following) return disabled(FOLLOWING_REASON);
  if ((input.pinState?.count ?? 0) < 2) return disabled("pin at least two sessions to resize");
  if (input.pinState?.constrained) return disabled("pin layout is constrained; widen the dashboard before resizing");
  return input.capabilities?.resizeSidePane === true ? enabled() : disabled("resize transport unavailable");
}

function worktreeAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (session.kind === "subagent") return disabled("unavailable for subagents");
  if (!(session.worktreeOwnedByHub === true || session.worktreePath || session.worktrees?.length)) return disabled("no Hub-owned worktree");
  return input.capabilities?.finishWorktree === true ? enabled() : disabled("worktree finish unavailable");
}

/** Subagents under `ownerId`, or in the whole fleet, that are not starting or running. */
export function idleSubagentIds(sessions: readonly RuntimeSession[], ownerId?: string): string[] {
  const rows = ownerId === undefined ? sessions : createSessionTreeIndex(sessions).descendants(ownerId);
  return rows.filter((session) => session.kind === "subagent" && session.status !== "starting" && session.status !== "running").map((session) => session.id);
}

function closeIdleSubagentsAvailability(session: RuntimeSession, input: DashboardCommandInput): Availability {
  if (session.kind === "subagent") return disabled("select the parent session");
  if (input.capabilities?.closeIdleSubagents !== true) return disabled("close subagents unavailable");
  return idleSubagentIds(input.sessions, session.id).length ? enabled() : disabled("no idle subagents");
}

function mainAvailability(session: RuntimeSession): Availability {
  return session.kind === "subagent" ? disabled("unavailable for subagents") : enabled();
}

function capability(name: keyof DashboardCommandCapabilities, reason: string): ActionSpec["available"] {
  return (_session, input) => input.capabilities?.[name] === true ? enabled() : disabled(reason);
}

function mainCapability(name: keyof DashboardCommandCapabilities, reason: string): ActionSpec["available"] {
  return (session, input) => {
    const main = mainAvailability(session);
    return main.enabled ? (input.capabilities?.[name] === true ? enabled() : disabled(reason)) : main;
  };
}

function liveCapability(name: keyof DashboardCommandCapabilities, reason: string): ActionSpec["available"] {
  return (session, input) => !isLive(session) ? disabled("session is not live") : input.capabilities?.[name] === true ? enabled() : disabled(reason);
}

function liveMainCapability(name: keyof DashboardCommandCapabilities, reason: string): ActionSpec["available"] {
  return (session, input) => {
    const main = mainAvailability(session);
    return !main.enabled ? main : !isLive(session) ? disabled("session is not live") : input.capabilities?.[name] === true ? enabled() : disabled(reason);
  };
}

function isLive(session: RuntimeSession): boolean {
  return session.status !== "stopped" && session.status !== "error";
}

/** A failed launch whose pane the wrapper kept: Open attaches to read it, and only Restart replaces it. */
export function hasKeptPane(session: RuntimeSession): boolean {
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

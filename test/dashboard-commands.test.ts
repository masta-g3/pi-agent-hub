import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession } from "../src/core/types.js";
import { validateDashboardShortcuts } from "../src/core/dashboard-shortcuts.js";
import { handoffEvidence } from "../src/core/row-lead.js";
import { webActions } from "../src/web/commands.js";
import {
  buildDashboardCommands,
  commandForKey,
  searchDashboardCommands,
  selectWorkspaceCommands,
  dashboardFooter,
  dashboardHelpSections,
  pinnedDashboardFooter,
  type DashboardCommand,
  type DashboardCommandCapabilities,
} from "../src/tui/dashboard-commands.js";
import { managedSession } from "./helpers.js";

const session = (id: string, values: Partial<RuntimeSession> = {}) =>
  managedSession(id, { title: `Session ${id}`, cwd: `/repo/${id}`, tmuxSession: `tmux-${id}`, status: "running", ...values });

const allCapabilities: DashboardCommandCapabilities = {
  openSession: true, restart: true, deleteSession: true, finishWorktree: true,
  forkSession: true, renameSession: true, syncPiName: true, sendMessage: true, runConfiguredShortcut: true,
  skills: true, mcp: true, theme: true,
  pinSidePane: true, assignSidePaneSlot: true, focusSidePaneSlot: true, closeSidePane: true, resizeSidePane: true,
  acknowledge: true, attentionBell: true, evidence: true,
};

const emptyPinState = {
  slots: [undefined, undefined, undefined, undefined] as (string | undefined)[],
  activeSessionId: undefined, count: 0, capacity: 2, constrained: false,
};

test("catalog has deterministic group order, target-bound IDs, and all direct aliases", () => {
  const selected = session("alpha");
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities, pinState: emptyPinState });
  assert.deepEqual([...new Set(commands.map((command) => command.group))], ["actions", "sessions", "filters", "views"]);
  assert.equal(new Set(commands.map((command) => command.id)).size, commands.length);
  assert.equal(commands.find((command) => command.label === "Rename…")?.id, "action:alpha:rename");
  assert.equal(commands.find((command) => command.label === "Rename…")?.targetSessionId, "alpha");
  assert.deepEqual(commands.find((command) => command.label === "Rename…")?.bindings.map((binding) => binding.key), ["R", "e"]);
  assert.deepEqual(commands.find((command) => command.label === "Sync Pi name")?.bindings.map((binding) => binding.key), ["N", "M-n"]);
  assert.deepEqual(commands.find((command) => command.label === "Open in Pi")?.bindings.map((binding) => binding.key), ["Enter", "C-m", "C-j"]);
  assert.equal(commandForKey(commands, "e")?.id, "action:alpha:rename");
  assert.equal(commandForKey(commands, "F")?.id, "action:alpha:fork-compact");
  assert.equal(commandForKey(commands, "\r")?.id, "action:alpha:open");
  const catalogBindings = new Set(commands.flatMap((command) => command.bindings.map((binding) => binding.key)));
  for (const binding of [
    "Enter", "C-m", "C-j", "r", "p", "R", "e", "N", "M-n", "f", "F", "g", "G", "A", "B", "b", "U",
    "d", "w", "s", "m", "P", "1", "2", "3", "4", "x", "+", "-", "i", "V", "a",
    "/", "n", "t", "v", "S", ":", "?", "q", "M-1", "M-2", "M-3", "M-4",
  ]) assert.ok(catalogBindings.has(binding), `missing binding ${binding}`);
  for (const removed of ["K", "J", "Shift+Up", "Shift+Down"]) assert.equal(catalogBindings.has(removed), false, `reorder binding ${removed}`);
  assert.equal(commands.some((command) => /reorder|Move (up|down)/u.test(`${command.id} ${command.label}`)), false);
  const help = dashboardHelpSections().flatMap((section) => section.commands);
  assert.equal(help.some((command) => /reorder|Move (up|down)/u.test(`${command.label} ${command.hint}`)), false);
  assert.equal(commands.some((command) => command.id === "view:density"), false);
});

test("Backlog visibility is a catalog-owned toggle distinct from moving a session", () => {
  const selected = session("alpha");
  const hidden = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, filter: "release", capabilities: allCapabilities });
  const shown = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, filter: "lifecycle:active,archived release", capabilities: allCapabilities });
  assert.equal(hidden.find((command) => command.id === "view:backlog")?.label, "Hide backlog");
  assert.equal(shown.find((command) => command.id === "view:backlog")?.label, "Show backlog");
  assert.equal(buildDashboardCommands({ sessions: [selected], selectedId: selected.id, filter: "lifecycle:active,backlog release", capabilities: allCapabilities }).find((command) => command.id === "view:backlog")?.label, "Hide backlog");
  assert.equal(buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities }).find((command) => command.id === "action:alpha:backlog")?.displayKey, "B");
});

test("footer keeps request navigation and palette first at every width", () => {
  for (const width of [61, 80, 99, 100, 119, 120, 160]) {
    for (const requestCount of [0, 1]) {
      const footer = dashboardFooter(width, { requestCount });
      assert.match(footer, /^\] Next request · p Reply · : All actions · \? Help/);
      assert.doesNotMatch(footer, /Enter|Workspace/);
      assert.ok(visibleWidth(footer) <= width - 2, `${width}: ${footer}`);
    }
  }
});

test("footer uses stable Backlog text while catalog labels stay contextual", () => {
  assert.match(dashboardFooter(160), /b Backlog/);
  assert.match(dashboardFooter(160, { filter: "lifecycle:active,archived" }), /b Backlog/);
});

test("phone request hint keeps the existing tap-target order and only uses spare space", () => {
  assert.equal(dashboardFooter(44, { requestCount: 1 }), dashboardFooter(44));
  assert.equal(dashboardFooter(60, { requestCount: 1 }), "] Next request · p Reply · : All actions · ? Help");
});

test("configured shortcuts cannot shadow lowercase Backlog visibility", () => {
  assert.throws(() => validateDashboardShortcuts([{ key: "b", send: "status" }]), /conflicts with a built-in/);
});

test("coaching does not replace the stable inbox footer", () => {
  for (const width of [30, 40, 60, 80, 120, 160]) assert.equal(dashboardFooter(width, { coaching: true }), dashboardFooter(width));
  assert.equal(dashboardFooter(30), "] Next · p Reply · : Actions");
});

test("pinned footer is derived from catalog-owned action metadata", () => {
  assert.equal(pinnedDashboardFooter(42), "x Close · : Actions · ? Help");
  assert.equal(pinnedDashboardFooter(80), "1–4 Assign · Alt+1–4 Focus · x Close · Ctrl+Q Return · : · ?");
  assert.equal(pinnedDashboardFooter(120), "1–4 Assign · Alt+1–4 Focus · P Next · x Close · Ctrl+Q Return · : Actions · ? Help");
});

test("pin commands use target-bound identity, dynamic labels, and exact availability reasons", () => {
  const selected = session("alpha");
  const command = (values: Parameters<typeof buildDashboardCommands>[0], name: string) =>
    buildDashboardCommands(values).find((item) => item.id === `action:alpha:${name}`)!;
  const input = { sessions: [selected], selectedId: selected.id, capabilities: allCapabilities };

  assert.deepEqual([command({ ...input, pinState: emptyPinState }, "pin").label, command({ ...input, pinState: emptyPinState }, "pin").enabled], ["Pin next free slot", true]);
  const pinned = { slots: [selected.id, undefined, undefined, undefined], activeSessionId: selected.id, count: 1, capacity: 2, constrained: false };
  assert.deepEqual([command({ ...input, pinState: pinned }, "pin").label, command({ ...input, pinState: pinned }, "pin").enabled], ["Focus slot 1", true]);
  assert.equal(command({ ...input, pinState: pinned }, "close-pin").enabled, true);
  assert.equal(command({ ...input, pinState: emptyPinState }, "close-pin").disabledReason, "session is not pinned");
  assert.equal(command({ ...input, pinState: { ...emptyPinState, capacity: 0 } }, "pin").disabledReason, "pinning needs 100 columns; use Enter instead");
  assert.equal(command({ ...input, pinState: { ...emptyPinState, slots: ["one", "two", undefined, undefined], count: 2 } }, "pin").disabledReason, "a third pin needs 160 columns; close a pin or use Enter instead");
  assert.equal(command({ ...input, pinState: { ...emptyPinState, capacity: 4, slots: ["1", "2", "3", "4"], count: 4 } }, "pin").disabledReason, "4 sessions are already pinned; close a pin or use Enter instead");
  assert.equal(command({ ...input, pinState: { ...emptyPinState, constrained: true } }, "pin").disabledReason, "pin layout is constrained; widen the dashboard or close a pin");
  assert.equal(command({ ...input, pinState: emptyPinState }, "size-increase").disabledReason, "pin at least two sessions to resize");
  const pair = { slots: [selected.id, "two", undefined, undefined], activeSessionId: selected.id, count: 2, capacity: 2, constrained: false };
  assert.equal(command({ ...input, pinState: pair }, "size-increase").enabled, true);
  assert.equal(command({ ...input, pinState: { ...pair, constrained: true } }, "size-increase").disabledReason, "pin layout is constrained; widen the dashboard before resizing");
  assert.equal(command({ ...input, pinState: pair, capabilities: { ...allCapabilities, resizeSidePane: false } }, "size-decrease").disabledReason, "resize transport unavailable");
  assert.equal(command({ ...input, pinState: emptyPinState, capabilities: { ...allCapabilities, pinSidePane: false } }, "pin").disabledReason, "pin transport unavailable");
  assert.equal(command({ ...input, sessions: [session("alpha", { status: "stopped" })], pinState: emptyPinState }, "pin").disabledReason, "session is not live");
  assert.equal(command({ ...input, pinState: pinned, capabilities: { ...allCapabilities, closeSidePane: false } }, "close-pin").disabledReason, "close pin transport unavailable");
});

test("slot commands assign exact free destinations and name occupied conflicts", () => {
  const alpha = session("alpha");
  const beta = session("beta", { title: "API" });
  const commands = (pinState: typeof emptyPinState) => buildDashboardCommands({ sessions: [alpha, beta], selectedId: alpha.id, capabilities: allCapabilities, pinState });
  assert.equal(commands(emptyPinState).find((item) => item.id === "action:alpha:slot-1")?.enabled, true);
  assert.equal(commandForKey(commands(emptyPinState), "1")?.id, "action:alpha:slot-1");
  const occupied = { ...emptyPinState, slots: ["beta", undefined, undefined, undefined], count: 1 };
  const slot1 = commands(occupied).find((item) => item.id === "action:alpha:slot-1")!;
  assert.equal(slot1.enabled, false);
  assert.equal(slot1.disabledReason, "Slot 1 contains API; close it first");
  assert.equal(commandForKey(commands(occupied), "\u001b1")?.id, "view:focus-slot-1");
  assert.equal(commands(occupied).find((item) => item.id === "view:focus-slot-2")?.disabledReason, "slot 2 is empty");
  assert.equal(commands(occupied).find((item) => item.id === "action:alpha:slot-3")?.enabled, true);
  const full = { ...emptyPinState, slots: ["beta", undefined, "gamma", undefined], count: 2 };
  assert.equal(commands(full).find((item) => item.id === "action:alpha:slot-4")?.disabledReason, "a third pin needs 160 columns; close a pin or use Enter instead");
});

test("linked ticket context disables manual rename with the naming owner reason", () => {
  const linked = session("linked", {
    context: { version: 1, updatedAt: 2, ticket: { id: "naming-001", subtitle: "Stable ticket names" } },
  });
  const rename = buildDashboardCommands({ sessions: [linked], selectedId: linked.id, capabilities: allCapabilities })
    .find((command) => command.id === "action:linked:rename");

  assert.equal(rename?.enabled, false);
  assert.equal(rename?.disabledReason, "linked ticket owns the session name");
});

test("selected action availability mirrors row and capability guards with reasons", () => {
  const stopped = session("stopped", { status: "stopped" });
  const commands = buildDashboardCommands({ sessions: [stopped], selectedId: stopped.id, capabilities: {} });
  const byLabel = (label: string) => commands.find((command) => command.label === label)!;
  assert.deepEqual([byLabel("Restart").enabled, byLabel("Restart").disabledReason], [false, "restart transport unavailable"]);
  assert.deepEqual([byLabel("Rename…").enabled, byLabel("Rename…").disabledReason], [false, "restart the Pi session before renaming"]);
  assert.deepEqual([byLabel("Reply").enabled, byLabel("Reply").disabledReason], [false, "session is not live"]);
  assert.deepEqual([byLabel("Finish worktree…").enabled, byLabel("Finish worktree…").disabledReason], [false, "no Hub-owned worktree"]);

  const child = session("child", { kind: "subagent", parentId: "owner" });
  const childCommands = buildDashboardCommands({ sessions: [child], selectedId: child.id, capabilities: allCapabilities });
  assert.equal(childCommands.find((command) => command.label === "Fork…")?.disabledReason, "unavailable for subagents");
  assert.equal(childCommands.find((command) => command.label === "Restart choices…")?.disabledReason, "unavailable for subagents");
});

function subagentEvidence(tmux: "present" | "missing"): RuntimeSession["statusEvidence"] {
  return {
    observedAt: 1, reason: tmux === "present" ? "heartbeat-error" : "tmux-missing", tmux: { state: tmux },
    heartbeat: { freshness: "missing" }, acknowledgement: { state: "not-applicable" }, workflow: { source: "absent" },
  };
}

test("subagent Open attaches to live tmux and never offers Restart", () => {
  const open = (values: Partial<RuntimeSession>) => {
    const selected = session("child", { kind: "subagent", parentId: "owner", ...values });
    return buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities })
      .find((command) => command.id === "action:child:open")!;
  };
  const attachable = open({ status: "error", statusEvidence: subagentEvidence("present") });
  assert.deepEqual([attachable.label, attachable.enabled], ["Open in Pi", true]);
  for (const values of [{ status: "error" as const, statusEvidence: subagentEvidence("missing") }, { status: "error" as const }, { status: "stopped" as const }]) {
    const ended = open(values);
    assert.deepEqual([ended.label, ended.enabled, ended.disabledReason], ["Open in Pi", false, "subagent session ended"]);
  }
  const parent = session("parent", { status: "error", statusEvidence: subagentEvidence("present") });
  const parentOpen = buildDashboardCommands({ sessions: [parent], selectedId: parent.id, capabilities: allCapabilities })
    .find((command) => command.id === "action:parent:open")!;
  assert.deepEqual([parentOpen.label, parentOpen.enabled], ["Restart", true]);
  const exited = session("exited", { status: "error", error: "Pi exited with status 3", statusEvidence: { ...subagentEvidence("present")!, reason: "pi-exited", tmux: { state: "present", exitStatus: 3 } } });
  const exitedOpen = buildDashboardCommands({ sessions: [exited], selectedId: exited.id, capabilities: allCapabilities })
    .find((command) => command.id === "action:exited:open")!;
  assert.deepEqual([exitedOpen.label, exitedOpen.enabled, exitedOpen.bindings.map((binding) => binding.key)[0]], ["Open", true, "Enter"]);
  const noTransport = buildDashboardCommands({ sessions: [exited], selectedId: exited.id, capabilities: { ...allCapabilities, openSession: false } })
    .find((command) => command.id === "action:exited:open")!;
  assert.equal(noTransport.disabledReason, "session transport unavailable");
});

test("attention view commands are exact, unbound, and stateful", () => {
  const selected = session("alpha", { status: "idle", acknowledgedAt: 10, context: { version: 1, updatedAt: 20, attention: { requestId: "req/1", kind: "question", text: "Choose" } } });
  const commands = buildDashboardCommands({
    sessions: [selected], selectedId: selected.id, capabilities: allCapabilities,
    attentionRequests: [{ sessionId: "alpha", requestId: "req/1" }], attentionBellEnabled: false,
  });
  const locate = commands.find((command) => command.id.startsWith("view:locate-attention:"))!;
  assert.equal(locate.id, "view:locate-attention:alpha:req%2F1");
  assert.equal(locate.targetSessionId, "alpha");
  assert.equal(locate.attentionRequestId, "req/1");
  assert.deepEqual(locate.bindings, []);
  assert.equal(locate.enabled, true);
  assert.equal(commands.find((command) => command.id === "action:alpha:mark-read")?.enabled, true);

  const bell = commands.find((command) => command.id === "view:attention-bell")!;
  assert.equal(bell.label, "Attention bell: Off");
  assert.match(bell.hint, /turn on/);
  assert.deepEqual(bell.bindings, []);
  assert.equal(commandForKey(commands, "a")?.id, "action:alpha:mark-read");
  assert.equal(commandForKey(commands, "\r")?.id, "action:alpha:open");

  const selectionBlocked = buildDashboardCommands({
    sessions: [selected],
    capabilities: allCapabilities,
    attentionRequests: [{ sessionId: "alpha", requestId: "req/1" }],
    interactionBlockedReason: "select a visible session first",
  });
  assert.equal(selectionBlocked.find((command) => command.id.startsWith("view:locate-attention:"))?.enabled, true);
  assert.equal(selectionBlocked.find((command) => command.id === "view:attention-bell")?.enabled, true);
  assert.equal(selectionBlocked.some((command) => command.id === "action:alpha:mark-read"), false);

  const on = buildDashboardCommands({ sessions: [selected], capabilities: allCapabilities, attentionBellEnabled: true });
  assert.equal(on.find((command) => command.id === "view:attention-bell")?.label, "Attention bell: On");
  assert.match(on.find((command) => command.id === "view:attention-bell")?.hint ?? "", /turn off/);
  assert.equal(on.some((command) => command.id.startsWith("view:locate-attention:")), false);
});

test("unread idle attention remains acknowledgeable without a live announcement", () => {
  const selected = session("idle-request", {
    status: "idle",
    context: { version: 1, updatedAt: 2, attention: { requestId: "req-idle", kind: "ready", text: "Review result" } },
  });
  const command = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities })
    .find((item) => item.id === "action:idle-request:mark-read");
  assert.equal(command?.enabled, true);
});

test("a session read before can mark a new question, blocker or handoff read, and not one already read", () => {
  for (const kind of ["question", "blocked", "ready"] as const) {
    const selected = session("seen", { status: "idle", acknowledgedAt: 50, context: { version: 1, updatedAt: 20, attention: { requestId: "req-new", kind, text: "New" } } });
    const enabledFor = (row: typeof selected) => buildDashboardCommands({ sessions: [row], selectedId: row.id, capabilities: allCapabilities })
      .find((item) => item.id === "action:seen:mark-read")?.enabled;
    assert.equal(enabledFor(selected), true, kind);
    assert.equal(enabledFor({ ...selected, dismissedRequestId: "req-new" }), false, kind);
  }
});

test("ordinary idle rows remain non-acknowledgeable without an active request", () => {
  const selected = session("idle", { status: "idle" });
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities });
  assert.equal(commands.find((command) => command.id === "action:idle:mark-read")?.enabled, false);
});

test("no selection keeps global, filter, and view commands without target actions", () => {
  const commands = buildDashboardCommands({ sessions: [], capabilities: allCapabilities });
  assert.equal(commands.some((command) => command.targetSessionId), false);
  assert.ok(commands.some((command) => command.id === "action:new"));
  assert.ok(commands.some((command) => command.id === "filter:open"));
  assert.ok(commands.some((command) => command.id === "view:help"));
});

test("configured shortcuts bind the exact session and preserve validated order", () => {
  const selected = session("alpha");
  const commands = buildDashboardCommands({
    sessions: [selected], selectedId: selected.id, capabilities: allCapabilities,
    configuredShortcuts: [{ key: "C-x", label: "Summarize", send: "/summary" }, { key: "!", send: "/urgent" }, { key: "L", send: "/verify" }],
  });
  const configured = commands.filter((command) => command.id.startsWith("shortcut:"));
  assert.deepEqual(configured.map((command) => command.id), ["shortcut:alpha:0:C-x", "shortcut:alpha:1:!", "shortcut:alpha:2:L"]);
  assert.deepEqual(configured.map((command) => command.label), ["Summarize", "/urgent", "/verify"]);
  assert.equal(commandForKey(commands, "\u0018")?.id, "shortcut:alpha:0:C-x");
  assert.equal(commandForKey(commands, "L")?.id, "shortcut:alpha:2:L");

  const stopped = buildDashboardCommands({ sessions: [{ ...selected, status: "error" }], selectedId: selected.id, capabilities: allCapabilities, configuredShortcuts: [{ key: "!", send: "/urgent" }] });
  assert.equal(stopped.find((command) => command.id.startsWith("shortcut:"))?.disabledReason, "session is not live");
});

test("fleet grouping command uses v and is disabled on the workflow board", () => {
  const fleet = buildDashboardCommands({ sessions: [], grouping: "project", fleetGrouping: "status" });
  const toggle = fleet.find((command) => command.id === "view:fleet-grouping");
  assert.equal(toggle?.displayKey, "v");
  assert.equal(toggle?.label, "Group fleet by repo");
  assert.equal(toggle?.enabled, true);
  assert.equal(commandForKey(fleet, "v")?.id, "view:fleet-grouping");

  const repo = buildDashboardCommands({ sessions: [], grouping: "project", fleetGrouping: "repo" });
  assert.equal(repo.find((command) => command.id === "view:fleet-grouping")?.label, "Group fleet by status");

  const board = buildDashboardCommands({ sessions: [], grouping: "stage", fleetGrouping: "repo" });
  const disabled = board.find((command) => command.id === "view:fleet-grouping");
  assert.equal(disabled?.enabled, false);
  assert.equal(disabled?.disabledReason, "return to the fleet first");
});

test("session search composes bounded matchesFilter context and preserves fleet order", () => {
  const previewOnly = session("preview", { title: "Plain", resultSummary: "secret pane output" });
  const rich = session("rich", {
    title: "Builder", cwd: "/code/widget-api", additionalCwds: ["/code/docs-site"], group: "Release",
    status: "waiting", bucket: "backlog", taskPreview: "audit tokenizer",
    context: { version: 1, updatedAt: 2, ticket: { id: "cockpit-42", subtitle: "Intent search", description: "Find bounded metadata" }, attention: { kind: "question", text: "Which release?" } },
    workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 2, activity: { id: "compile", label: "Compiling catalog" }, lens: { doing: "Run focused tests", stages: [{ label: "Tokenizer", state: "active" }] } },
  });
  const commands = buildDashboardCommands({ sessions: [previewOnly, rich], selectedId: rich.id, capabilities: allCapabilities });
  for (const query of ["builder", "release", "widget-api", "docs-site", "audit tokenizer", "cockpit-42", "intent search", "bounded metadata", "which release", "compiling catalog", "backlog", "waiting", "focused tests", "tokenizer"]) {
    assert.deepEqual(searchDashboardCommands(commands, query).filter((command) => command.group === "sessions").map((command) => command.id), ["session:rich"], query);
  }
  assert.deepEqual(searchDashboardCommands(commands, "secret pane").filter((command) => command.group === "sessions"), []);
  assert.deepEqual(searchDashboardCommands(commands, "plain").filter((command) => command.group === "sessions").map((command) => command.id), ["session:preview"]);
});

test("workspace selection keeps guidance exceptional and aligns the primary action", () => {
  const cases: Array<{
    name: string;
    values: Partial<RuntimeSession>;
    guidance?: string;
    actions: string[];
    primaryLabel: string;
  }> = [
    { name: "question", values: { status: "waiting", context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "Which release?" } } }, actions: ["open", "mark-read"], primaryLabel: "Open in Pi" },
    { name: "ready", values: { status: "waiting", context: { version: 1, updatedAt: 2, attention: { kind: "ready", text: "Review the result" } } }, actions: ["open", "send", "mark-read"], primaryLabel: "Open in Pi" },
    { name: "blocked", values: { status: "waiting", context: { version: 1, updatedAt: 2, attention: { kind: "blocked", text: "Need access" } } }, actions: ["send", "open", "mark-read"], primaryLabel: "Reply" },
    { name: "error", values: { status: "error" }, guidance: "Check Details before restarting.", actions: ["info", "open", "archive"], primaryLabel: "Details" },
    { name: "exited", values: { status: "error", error: "Pi exited with status 3", statusEvidence: { ...subagentEvidence("present")!, reason: "pi-exited", tmux: { state: "present", exitStatus: 3 } } }, guidance: "Open to read Pi's output; r restarts.", actions: ["open", "info", "archive"], primaryLabel: "Open" },
    { name: "stopped", values: { status: "stopped", bucket: "backlog" }, guidance: "Restart to continue.", actions: ["open", "restore", "archive"], primaryLabel: "Restart" },
    { name: "subagent", values: { kind: "subagent", parentId: "owner", status: "idle" }, actions: ["open", "info"], primaryLabel: "Open in Pi" },
    { name: "subagent-error", values: { kind: "subagent", parentId: "owner", status: "error", statusEvidence: subagentEvidence("present") }, actions: ["open", "info"], primaryLabel: "Open in Pi" },
    { name: "subagent-stopped", values: { kind: "subagent", parentId: "owner", status: "stopped" }, actions: ["info"], primaryLabel: "Details" },
    { name: "archived", values: { bucket: "archived", status: "idle" }, actions: ["open", "archive", "restore"], primaryLabel: "Open in Pi" },
    { name: "backlog", values: { bucket: "backlog", status: "idle" }, actions: ["open", "restore", "archive"], primaryLabel: "Open in Pi" },
    { name: "idle", values: { status: "idle" }, actions: ["open", "send", "archive"], primaryLabel: "Open in Pi" },
    { name: "active", values: { status: "running" }, actions: ["open", "send", "pin"], primaryLabel: "Open in Pi" },
    { name: "closed-stopped", values: { status: "stopped", closure: "done", bucket: "archived" }, actions: ["restore", "open", "delete"], primaryLabel: "Reopen" },
    { name: "closed-running", values: { status: "running", closure: "abandoned", bucket: "archived" }, actions: ["restore", "open", "delete"], primaryLabel: "Reopen" },
    { name: "closed-question", values: { status: "waiting", closure: "done", bucket: "archived", context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "Which release?" } } }, actions: ["open", "restore", "mark-read"], primaryLabel: "Open in Pi" },
    { name: "closed-error", values: { status: "error", closure: "done", bucket: "archived" }, guidance: "Check Details before restarting.", actions: ["info", "restore", "open"], primaryLabel: "Details" },
  ];

  for (const item of cases) {
    const selected = session(item.name, { piSessionId: "pi", interaction: { version: 1, instanceId: "instance" }, ...item.values });
    const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities, pinState: emptyPinState,
      interactionState: { questionProtocol: false, pending: [], messageDelivery: "idle" },
    });
    const workspace = selectWorkspaceCommands(selected, commands, 3);
    assert.equal(workspace.guidance, item.guidance, item.name);
    assert.deepEqual(workspace.actions.map((command) => command.id), item.actions.map((name) => `action:${selected.id}:${name}`), item.name);
    assert.equal(workspace.actions[0]?.label, item.primaryLabel, item.name);
    assert.equal(workspace.moreCommand.id, "view:palette", item.name);
    assert.equal(workspace.moreCommand.displayKey, ":", item.name);
  }
});

test("configured shortcuts cannot claim a built-in catalog key, except E, which yields", () => {
  const selected = session("keys", { status: "idle" });
  const keys = new Set(buildDashboardCommands({ sessions: [selected], selectedId: selected.id }).flatMap((command) => command.bindings.map((binding) => binding.key)));
  assert.ok(keys.delete("E"));
  const [shortcut] = validateDashboardShortcuts([{ key: "E", send: "x" }]);
  const taken = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, configuredShortcuts: [shortcut!] }).filter((command) => command.bindings.some((binding) => binding.key === "E"));
  assert.deepEqual(taken.map((command) => command.action), ["shortcut"]);
  for (const key of keys) assert.throws(() => validateDashboardShortcuts([{ key, send: "x" }]), /conflicts/, key);
});

test("evidence is one exact-token catalog action with a kind-specific label", () => {
  const build = (artifact: string, capabilities: DashboardCommandCapabilities = allCapabilities) => {
    const selected = session("handoff", {
      status: "idle", piSessionId: "pi", interaction: { version: 1, instanceId: "instance" },
      context: { version: 1, updatedAt: 2, attention: { requestId: "req-1", kind: "ready", text: "Review", artifact } },
    });
    const evidence = handoffEvidence(selected);
    assert.ok(evidence);
    const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities, pinState: emptyPinState,
      interactionState: { questionProtocol: false, pending: [], messageDelivery: "idle" } });
    return { selected, evidence, commands, command: commands.find((item) => item.id.startsWith("action:handoff:evidence:")) };
  };

  for (const [artifact, kind, label] of [
    ["config/models.py", "file", "Review diff"],
    ["plans/plan.md", "file", "Open file"],
    ["https://www.mg3.dev/records", "site", "Open www.mg3.dev"],
    ["https://github.com/masta-g3/pi-agent-hub/pull/42", "site", "View PR #42"],
  ] as const) {
    const ready = build(artifact);
    assert.equal(ready.evidence.kind, kind);
    assert.equal(ready.command?.id, `action:handoff:evidence:${ready.evidence.token}`);
    assert.equal(ready.command?.label, label);
    if (kind === "site") assert.match(ready.command!.searchText, /open site/i, "the action is still found by its old name");
    assert.equal(ready.command?.displayKey, "V");
    assert.equal(ready.command?.enabled, true);
    assert.equal(commandForKey(ready.commands, "V")?.id, ready.command?.id);
    assert.equal(selectWorkspaceCommands(ready.selected, ready.commands, 3).actions[0]?.id, ready.command?.id);
  }

  const disabled = build("config/models.py", { ...allCapabilities, evidence: false });
  assert.equal(disabled.command?.enabled, false);
  assert.equal(disabled.command?.disabledReason, "evidence unavailable");
  assert.equal(selectWorkspaceCommands(disabled.selected, disabled.commands, 3).actions.some((item) => item.id.includes(":evidence:")), false);
});

test("evidence follows visible attention and web exposes the same opaque token", () => {
  const selected = session("handoff", {
    status: "idle", piSessionId: "pi", interaction: { version: 1, instanceId: "instance" },
    context: { version: 1, updatedAt: 2, attention: { requestId: "req-1", kind: "ready", text: "Review", artifact: "config/models.py" } },
  });
  const expected = handoffEvidence(selected);
  assert.ok(expected);
  const actions = webActions({ sessions: [selected], session: selected, shortcuts: [] });
  const evidence = actions.find((action) => action.name === "evidence");
  assert.deepEqual(evidence && { label: evidence.label, key: evidence.key, enabled: evidence.enabled, token: evidence.token },
    { label: "Review diff", key: "V", enabled: true, token: expected.token });

  const dismissed = { ...selected, dismissedRequestId: "req-1" };
  const commands = buildDashboardCommands({ sessions: [dismissed], selectedId: dismissed.id, capabilities: allCapabilities, pinState: emptyPinState });
  assert.equal(selectWorkspaceCommands(dismissed, commands, 3).actions.some((command) => command.id.includes(":evidence:")), false);
  // The catalog still lists Evidence without a token; the page lists no Evidence action at all.
  assert.equal(webActions({ sessions: [dismissed], session: dismissed, shortcuts: [] }).some((action) => action.name === "evidence"), false);
});

test("copy path binds the exact handoff evidence and replaces mark read in the workspace", () => {
  const attention = { requestId: "req-1", kind: "ready" as const, text: "Review", artifact: "/tmp/agent work/v.md" };
  const build = (values: Partial<RuntimeSession>, capabilities: DashboardCommandCapabilities = { ...allCapabilities, copyPath: true }) => {
    const selected = session("handoff", { status: "idle", piSessionId: "pi", interaction: { version: 1, instanceId: "instance" }, context: { version: 1, updatedAt: 2, attention }, ...values });
    const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities, pinState: emptyPinState,
      interactionState: { questionProtocol: false, pending: [], messageDelivery: "idle" } });
    return { selected, commands, copy: commands.find((command) => command.id.startsWith("action:handoff:copy-path")) };
  };
  const ready = build({});
  assert.equal(ready.copy?.id, "action:handoff:copy-path:req-1");
  assert.equal(ready.copy?.enabled, true);
  assert.equal(ready.copy?.displayKey, "y");
  assert.equal(commandForKey(ready.commands, "y")?.id, ready.copy?.id);
  const evidenceId = `action:handoff:evidence:${handoffEvidence(ready.selected)?.token}`;
  assert.deepEqual(selectWorkspaceCommands(ready.selected, ready.commands, 4).actions.map((command) => command.id),
    [evidenceId, "action:handoff:open", "action:handoff:send", "action:handoff:copy-path:req-1"]);
  const blocked = build({ context: { version: 1, updatedAt: 2, attention: { ...attention, kind: "blocked" } } });
  assert.deepEqual(selectWorkspaceCommands(blocked.selected, blocked.commands, 3).actions.map((command) => command.id),
    ["action:handoff:send", "action:handoff:open", "action:handoff:copy-path:req-1"]);

  for (const values of [
    { status: "running" as const },
    { dismissedRequestId: attention.requestId },
    { context: { version: 1 as const, updatedAt: 2, attention: { ...attention, artifact: undefined } } },
  ]) assert.equal(build(values).copy?.enabled, false);
  const answered = build({ dismissedRequestId: attention.requestId, context: { version: 1, updatedAt: 2, attention: { ...attention, kind: "question" } } });
  assert.doesNotMatch(answered.commands.find((command) => command.id === "action:handoff:open")!.hint, /questionnaire/);
  assert.equal(build({}, allCapabilities).copy?.enabled, false);
  assert.throws(() => validateDashboardShortcuts([{ key: "y", send: "hello" }]), /conflicts/);
});

test("workspace selection reuses exact enabled descriptors and respects the action cap", () => {
  const selected = session("exact", { status: "waiting", context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "Choose" } } });
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: { ...allCapabilities, sendMessage: false } });
  const workspace = selectWorkspaceCommands(selected, commands, 2);
  const open = commands.find((command) => command.id === "action:exact:open")!;
  const markRead = commands.find((command) => command.id === "action:exact:mark-read")!;
  const palette = commands.find((command) => command.id === "view:palette")!;

  assert.deepEqual(workspace.actions, [open, markRead]);
  assert.strictEqual(workspace.actions[0], open);
  assert.strictEqual(workspace.moreCommand, palette);
  assert.ok(workspace.actions.every((command) => command.enabled && command.targetSessionId === selected.id));
  assert.equal(workspace.actions.some((command) => command.id === "action:exact:send"), false);
  assert.equal(workspace.guidance, undefined);
  assert.equal(open.label, "Open in Pi");
  assert.equal(open.hint, "focus the real Pi questionnaire");
  assert.deepEqual(
    workspace.actions.map(({ label, displayKey, hint, enabled }) => ({ label, displayKey, hint, enabled })),
    [open, markRead].map(({ label, displayKey, hint, enabled }) => ({ label, displayKey, hint, enabled })),
  );
  assert.deepEqual(selectWorkspaceCommands(selected, commands, 0).actions, []);

  const blocked = session("blocked-no-send", { status: "waiting", context: { version: 1, updatedAt: 2, attention: { kind: "blocked", text: "Need access" } } });
  const blockedCommands = buildDashboardCommands({ sessions: [blocked], selectedId: blocked.id, capabilities: { ...allCapabilities, sendMessage: false } });
  const blockedWorkspace = selectWorkspaceCommands(blocked, blockedCommands, 3);
  assert.equal(blockedWorkspace.guidance, undefined);
  assert.equal(blockedWorkspace.actions[0]?.id, "action:blocked-no-send:open");

  const stopped = session("stopped-no-restart", { status: "stopped", bucket: "backlog" });
  const stoppedCommands = buildDashboardCommands({ sessions: [stopped], selectedId: stopped.id, capabilities: {} });
  const stoppedWorkspace = selectWorkspaceCommands(stopped, stoppedCommands, 3);
  assert.equal(stoppedWorkspace.guidance, undefined);
  assert.equal(stoppedWorkspace.actions[0]?.id, "action:stopped-no-restart:restore");
});

test("workspace selection ignores attention outside waiting and idle states", () => {
  const selected = session("running-attention", { status: "running", context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "Old question" } } });
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: allCapabilities, pinState: emptyPinState });
  assert.deepEqual(selectWorkspaceCommands(selected, commands, 3).actions.map((command) => command.id), [
    "action:running-attention:open", "action:running-attention:pin", "action:running-attention:archive",
  ]);
});

test("named filters include lifecycle, status, and sorted current groups", () => {
  const commands = buildDashboardCommands({ sessions: [session("b", { group: "Zulu" }), session("a", { group: "alpha" })] });
  assert.deepEqual(commands.filter((command) => command.group === "filters").map((command) => command.id), [
    "filter:open", "filter:clear", "filter:lifecycle:active", "filter:lifecycle:backlog", "filter:lifecycle:archived",
    "filter:status:starting", "filter:status:running", "filter:status:waiting", "filter:status:idle", "filter:status:error", "filter:status:stopped",
    "filter:group:alpha", "filter:group:Zulu",
  ]);
});

test("A opens Archive for open parents, U is the only Reopen, and C is Full message", () => {
  const open = session("open", { status: "running" });
  const archived = session("archived", { status: "idle", bucket: "archived" });
  const closed = session("closed", { status: "stopped", closure: "done", bucket: "archived" });
  const child = session("child", { kind: "subagent", parentId: "open" });
  const build = (selected: RuntimeSession) => buildDashboardCommands({ sessions: [open, archived, closed, child], selectedId: selected.id, capabilities: allCapabilities, pinState: emptyPinState });
  const reopenOrClose = (commands: DashboardCommand[]) => commands.filter((command) => /:(close|reopen)$/.test(command.id));

  const openCommands = build(open);
  assert.deepEqual(reopenOrClose(openCommands), []);
  assert.equal(commandForKey(openCommands, "C")?.id, "action:open:message");
  assert.equal(commandForKey(openCommands, "c")?.id, "view:conversation");
  assert.equal(commandForKey(openCommands, "A")?.id, "action:open:archive");
  assert.equal(commandForKey(openCommands, "A")?.label, "Archive…");
  assert.equal(commandForKey(openCommands, "A")?.enabled, true);
  assert.equal(commandForKey(openCommands, "U")?.label, "Restore active");
  assert.equal(commandForKey(openCommands, "U")?.enabled, false);
  assert.ok(searchDashboardCommands(openCommands, "archive").some((command) => command.id === "action:open:archive"));
  assert.ok(searchDashboardCommands(openCommands, "abandoned").some((command) => command.id === "action:open:archive"));

  assert.equal(commandForKey(build(archived), "A")?.enabled, true);

  const closedCommands = build(closed);
  assert.deepEqual(reopenOrClose(closedCommands), []);
  assert.equal(commandForKey(closedCommands, "A")?.enabled, false);
  assert.match(commandForKey(closedCommands, "A")?.disabledReason ?? "", /Reopen/);
  assert.equal(commandForKey(closedCommands, "U")?.id, "action:closed:restore");
  assert.equal(commandForKey(closedCommands, "U")?.label, "Reopen");
  assert.equal(commandForKey(closedCommands, "U")?.enabled, true);
  assert.equal(commandForKey(closedCommands, "B")?.enabled, false);
  assert.match(commandForKey(closedCommands, "B")?.disabledReason ?? "", /Reopen/);
  assert.equal(commandForKey(closedCommands, "d")?.id, "action:closed:delete");
  assert.equal(commandForKey(closedCommands, "a")?.id, "action:closed:mark-read");
  const workspace = selectWorkspaceCommands(closed, closedCommands, 3);
  assert.deepEqual(workspace.actions.filter((command) => command.label === "Reopen").map((command) => command.id), ["action:closed:restore"]);

  const childCommands = build(child);
  assert.equal(commandForKey(childCommands, "A")?.enabled, false);
  assert.match(commandForKey(childCommands, "A")?.disabledReason ?? "", /subagent/);
});

test("undo command follows the stored entry, not the selection", () => {
  const undo = (input: Parameters<typeof buildDashboardCommands>[0]) => buildDashboardCommands(input).find((command) => command.id === "view:undo")!;
  const empty = undo({ sessions: [session("a")], selectedId: "a" });
  assert.equal(empty.enabled, false);
  assert.equal(empty.disabledReason, "nothing to undo");
  assert.equal(empty.label, "Undo");

  const ready = undo({ sessions: [session("a")], undoLabel: "Backlog → Session a", interactionBlockedReason: "select a visible session first" });
  assert.equal(ready.enabled, true);
  assert.equal(ready.label, "Undo: Backlog → Session a");
  assert.equal(commandForKey(buildDashboardCommands({ sessions: [], undoLabel: "x" }), "z")?.id, "view:undo");

  const views = dashboardHelpSections().find((section) => section.label === "Views")!;
  assert.ok(views.commands.some((command) => command.label === "Undo last change" && command.displayKey === "z"));
});

test("web app commands bind to the shown state, stay palette-only, and ignore session selection", () => {
  const web = (input: Partial<Parameters<typeof buildDashboardCommands>[0]>) => buildDashboardCommands({ sessions: [], capabilities: { webInbox: true }, ...input })
    .filter((command) => command.id.startsWith("view:web-"));
  const off = web({ webInboxOn: false });
  assert.deepEqual(off.map((command) => [command.id, command.label, command.enabled]), [
    ["view:web-start", "Web app: Off", true],
    ["view:web-autostart", "Start web app with dashboard: Off", true],
  ]);
  const on = web({ webInboxOn: true, webAutostartEnabled: true });
  assert.deepEqual(on.map((command) => [command.id, command.label]), [
    ["view:web-stop", "Web app: On"],
    ["view:web-address", "Web app address"],
    ["view:web-autostart", "Start web app with dashboard: On"],
  ]);
  for (const command of [...off, ...on]) assert.deepEqual(command.bindings, []);
  assert.ok(searchDashboardCommands(off, "phone").some((command) => command.id === "view:web-start"));
  // A tier header or an empty board blocks session actions, not these global toggles.
  assert.ok(web({ interactionBlockedReason: "select a visible session first" }).every((command) => command.enabled));
  const missing = buildDashboardCommands({ sessions: [] }).filter((command) => command.id.startsWith("view:web-"));
  assert.ok(missing.every((command) => !command.enabled && command.disabledReason === "web app unavailable"));
  const views = dashboardHelpSections().find((section) => section.label === "Views")!.commands.map((command) => command.label);
  assert.equal(views.filter((label) => label === "Web app").length, 1);
  assert.ok(views.includes("Start web app with dashboard"));
});

test("Stop turn and Compact are keyless catalog actions guarded by the bound bridge state", () => {
  const live = (values: Partial<RuntimeSession> = {}) => session("turn", { piSessionId: "pi", interaction: { version: 1, instanceId: "instance" }, ...values });
  const build = (selected: RuntimeSession, messageDelivery?: "idle" | "busy", capabilities: DashboardCommandCapabilities = { ...allCapabilities, stopTurn: true }) => buildDashboardCommands({
    sessions: [selected], selectedId: selected.id, capabilities, pinState: emptyPinState,
    ...(messageDelivery ? { interactionState: { questionProtocol: false, pending: [], messageDelivery } } : {}),
  });
  const pick = (commands: DashboardCommand[], name: string) => commands.find((command) => command.id.startsWith(`action:turn:${name}:`))!;
  const state = (command: DashboardCommand) => [command.enabled, command.disabledReason];

  const busy = build(live(), "busy");
  assert.deepEqual([pick(busy, "stop-turn").label, pick(busy, "stop-turn").hint], ["Stop turn", "interrupt the agent's turn; Pi stays open, queued messages go to its editor"]);
  assert.deepEqual([pick(busy, "compact").label, pick(busy, "compact").hint], ["Compact", "summarize the conversation to free context"]);
  assert.deepEqual(state(pick(busy, "stop-turn")), [true, undefined]);
  assert.deepEqual(state(pick(busy, "compact")), [false, "Pi is busy"]);
  const idle = build(live({ status: "idle" }), "idle");
  assert.deepEqual(state(pick(idle, "stop-turn")), [false, "Pi is not working"]);
  assert.deepEqual(state(pick(idle, "compact")), [true, undefined]);
  // No key of their own: nothing resolves to them, and no binding or display key exists.
  for (const name of ["stop-turn", "compact"]) {
    assert.deepEqual(pick(busy, name).bindings, []);
    assert.equal(pick(busy, name).displayKey, undefined);
  }
  for (const commands of [busy, idle]) for (const command of commands) {
    for (const binding of command.bindings) assert.doesNotMatch(commandForKey(commands, binding.key)?.id ?? "", /:(stop-turn|compact):/, binding.key);
  }
  assert.doesNotThrow(() => validateDashboardShortcuts([{ key: "!", send: "/stop" }]));
  // Never for subagents, stopped rows, or without the transport.
  const child = build(live({ kind: "subagent", parentId: "owner" }), "busy");
  assert.deepEqual(state(pick(child, "stop-turn")), [false, "unavailable for subagents"]);
  assert.deepEqual(state(pick(child, "compact")), [false, "unavailable for subagents"]);
  assert.deepEqual(state(pick(build(live({ status: "stopped" }), "busy"), "stop-turn")), [false, "session is not live"]);
  assert.equal(pick(build(live(), "busy", allCapabilities), "stop-turn").enabled, false);
  // A write already submitting blocks both, like Reply.
  const submitting = buildDashboardCommands({ sessions: [live()], selectedId: "turn", capabilities: { ...allCapabilities, stopTurn: true }, deliveryResult: "submitting",
    interactionState: { questionProtocol: false, pending: [], messageDelivery: "busy" } });
  assert.deepEqual(state(pick(submitting, "stop-turn")), [false, "write is submitting"]);

  // The working card lists Stop turn after Reply; Compact stays palette-only.
  const working = selectWorkspaceCommands(live(), busy, 3).actions.map((command) => command.id);
  assert.deepEqual(working, ["action:turn:open", "action:turn:send", "action:turn:stop-turn:pi:instance"]);
  // Bound to the conversation and bridge: a restarted Pi gets a new id, so a stale submission finds nothing.
  assert.notEqual(pick(build(live({ interaction: { version: 1, instanceId: "next" } }), "busy"), "stop-turn").id, pick(busy, "stop-turn").id);
  assert.equal(selectWorkspaceCommands(live({ status: "idle" }), idle, 5).actions.some((command) => command.id.startsWith("action:turn:compact")), false);
  // Hub can read waiting while the bridge still works; the card follows the enabled command.
  const waitingBusy = build(live({ status: "waiting" }), "busy");
  assert.ok(selectWorkspaceCommands(live({ status: "waiting" }), waitingBusy, 5).actions.some((command) => command.id.startsWith("action:turn:stop-turn:")));
  assert.equal(selectWorkspaceCommands(live({ status: "idle" }), idle, 5).actions.some((command) => command.id.startsWith("action:turn:stop-turn:")), false);

  // Help lists both with an empty key column.
  const help = dashboardHelpSections().find((section) => section.label === "Session actions")!.commands;
  for (const label of ["Stop turn", "Compact"]) {
    const row = help.find((command) => command.label === label);
    assert.ok(row, label);
    assert.equal(row.displayKey, undefined, label);
  }
});

test("every established key still resolves to its old command", () => {
  const selected = session("keys", { piSessionId: "pi", interaction: { version: 1, instanceId: "instance" } });
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: { ...allCapabilities, stopTurn: true }, pinState: emptyPinState,
    interactionState: { questionProtocol: false, pending: [], messageDelivery: "busy" } });
  const expected: Record<string, string> = {
    "\r": "action:keys:open", r: "action:keys:restart", p: "action:keys:send", ">": "action:keys:next-skill", R: "action:keys:rename", e: "action:keys:rename",
    N: "action:keys:sync-name", f: "action:keys:fork", F: "action:keys:fork-compact", g: "action:keys:move-group", G: "action:keys:rename-group",
    A: "action:keys:archive", B: "action:keys:backlog", U: "action:keys:restore", d: "action:keys:delete", w: "action:keys:finish-worktree",
    s: "action:keys:skills", m: "action:keys:mcp", P: "action:keys:pin", "1": "action:keys:slot-1", x: "action:keys:close-pin", "+": "action:keys:size-increase",
    "-": "action:keys:size-decrease", i: "action:keys:info", C: "action:keys:message", V: "action:keys:evidence:", y: "action:keys:copy-path:", a: "action:keys:mark-read",
    c: "view:conversation", o: "view:follow", ":": "view:palette", "?": "view:help",
    n: "action:new", t: "view:theme", S: "view:grouping", v: "view:fleet-grouping", b: "view:backlog", "]": "view:next-request", z: "view:undo",
    u: "view:usage", q: "view:quit", "/": "filter:open",
  };
  for (const [key, id] of Object.entries(expected)) assert.equal(commandForKey(commands, key)?.id, id, key);
  assert.equal(commandForKey(commands, "!"), undefined);
  for (const key of ["K", "J", "\u001b[1;2A", "\u001b[1;2B"]) assert.equal(commandForKey(commands, key), undefined, key);
});

test("palette search ranks label prefix, then label word, then hint or key, in catalog order inside a rank", () => {
  const selected = session("order", { piSessionId: "pi", interaction: { version: 1, instanceId: "instance" } });
  const shortcuts = [{ key: "C-o", label: "Summarize", send: "/summary" }, { key: "C-s", label: "Stop build", send: "/stop" }, { key: "C-t", label: "Stop turn", send: "/halt" }];
  for (const messageDelivery of ["busy", "idle"] as const) {
    const all = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: { ...allCapabilities, stopTurn: true, webInbox: true },
      configuredShortcuts: shortcuts, pinState: emptyPinState, interactionState: { questionProtocol: false, pending: [], messageDelivery } });
    const ids = (query: string) => searchDashboardCommands(all, query).map((command) => command.id);
    assert.equal(ids("stop")[0], "action:order:stop-turn:pi:instance", messageDelivery);
    assert.equal(ids("comp")[0], "action:order:compact:pi:instance", messageDelivery);
    assert.equal(ids("compact")[0], "action:order:compact:pi:instance", messageDelivery);
    // A label word outranks a hint: "Fork and compact…" before entries that mention compact only in a hint.
    assert.equal(ids("compact")[1], "action:order:fork-compact");
    // A hint-only word still finds its action.
    assert.ok(ids("interrupt").includes("action:order:stop-turn:pi:instance"));
    assert.equal(ids("summarize")[0], "shortcut:order:0:C-o:pi:instance");
    // A configured shortcut with a built-in's label stays reachable beside it.
    assert.deepEqual(ids("stop turn").slice(0, 2), ["action:order:stop-turn:pi:instance", "shortcut:order:2:C-t:pi:instance"]);
    assert.ok(ids("stop").includes("shortcut:order:1:C-s:pi:instance"));
  }
  // Stop turn and Compact IDs stay bound to the exact conversation and bridge instance.
  const bound = buildDashboardCommands({ sessions: [selected], selectedId: selected.id, capabilities: { ...allCapabilities, stopTurn: true }, pinState: emptyPinState });
  assert.ok(bound.some((command) => command.id === "action:order:stop-turn:pi:instance"));
  assert.ok(bound.some((command) => command.id === "action:order:compact:pi:instance"));
});

test("Fork from message is a keyless action on a live saved parent, or wherever an edit is held", () => {
  const live = session("src", { piSessionId: "pi-src", sessionFile: "/tmp/src.jsonl", interaction: { version: 1, instanceId: "bridge" } });
  const command = (target: RuntimeSession, heldForkEdit = false) =>
    buildDashboardCommands({ sessions: [target], selectedId: target.id, heldForkEdit, capabilities: { ...allCapabilities, forkFromMessage: true }, pinState: emptyPinState })
      .find((item) => item.action === "fork-message")!;
  for (const status of ["running", "waiting", "idle"] as const) assert.equal(command({ ...live, status }).enabled, true, status);
  assert.equal(command({ ...live, closure: "done", bucket: "archived" }).enabled, true);
  assert.deepEqual([command(live).id, command(live).displayKey, command(live).bindings], ["action:src:fork-message:pi-src:bridge", undefined, []]);
  for (const [values, reason] of [
    [{ kind: "subagent" }, /subagents/], [{ status: "stopped" }, /not live/], [{ status: "error" }, /not live/],
    [{ interaction: undefined }, /Reload Pi/], [{ sessionFile: undefined }, /not saved/],
    [{ worktreeOwnedByHub: true, worktreePath: "/w", worktreeRepoRoot: "/r", worktreeBranch: "b", worktreeBaseBranch: "main" }, /worktree/],
  ] as [Partial<RuntimeSession>, RegExp][]) {
    const refused = command({ ...live, ...values });
    assert.equal(refused.enabled, false);
    assert.match(refused.disabledReason!, reason);
    assert.equal(command({ ...live, ...values }, true).enabled, true, `held: ${reason}`);
  }
  const commands = buildDashboardCommands({ sessions: [live], selectedId: "src", capabilities: { ...allCapabilities, forkFromMessage: true } });
  assert.equal(searchDashboardCommands(commands, "fork from")[0]?.action, "fork-message");
  assert.equal(commandForKey(commands, "f")?.action, "fork");
  assert.equal(commandForKey(commands, "F")?.action, "fork-compact");
  const help = dashboardHelpSections().flatMap((section) => section.commands).find((item) => item.label === "Fork from message…");
  assert.ok(help && help.displayKey === undefined);
  assert.equal(webActions({ sessions: [live], session: live, shortcuts: [] }).some((item) => item.name === "fork-message"), false);
});

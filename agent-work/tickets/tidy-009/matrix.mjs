// Usage: node matrix.mjs <distDir> -> prints every renderSessions layout and every command's enabled/reason
// over a matrix of sessions, widths, heights, modes and inputs. Compare two builds with `cmp`.
const dist = process.argv[2];
const { renderSessions } = await import(`${dist}/src/tui/layout.js`);
const { buildRenderModel } = await import(`${dist}/src/tui/render-model.js`);
const { buildDashboardCommands, selectWorkspaceCommands } = await import(`${dist}/src/tui/dashboard-commands.js`);
const { darkTheme } = await import(`${dist}/src/tui/theme.js`);
const { webActions } = await import(`${dist}/src/web/commands.js`);
const NOW = 1_800_000_000_000;
const MIN = 60_000;
import { writeSync } from "node:fs";
let buffer = [];
const flush = () => { writeSync(1, buffer.join("\n") + "\n"); buffer = []; };
const log = (s) => { buffer.push(s); if (buffer.length > 2000) flush(); };
const wf = { version: 1, source: "t", activeIndex: 1, updatedAt: NOW, steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV" }] };
const RUN = {
  label: "RUN", stepOrder: ["PL", "EX", "RV"],
  nodes: [{ label: "001", state: "done" }, { label: "002 RV", state: "active" }, { label: "003", state: "pending" }, { label: "PR", state: "pending", gate: true }],
  tickets: [
    { id: "t-001", state: "committed", since: NOW - 90 * MIN },
    { id: "t-002", state: "running", step: "RV", since: NOW - 50 * MIN, title: "Rows", blocker: "Flaky" },
    { id: "t-003", state: "queued", since: NOW - 90 * MIN },
  ],
};
const ctx = (attention, extra = {}) => ({ version: 1, updatedAt: NOW, ...(attention ? { attention } : {}), ...extra });
function base(id, extra = {}) {
  return { id, title: `Session ${id} with a longer title`, cwd: `/repos/${id.length % 2 ? "api" : "docs"}`, group: id.startsWith("a") ? "alpha" : "beta", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: NOW - 1e5, updatedAt: NOW, lastActivityAt: NOW - 6e4, ...extra };
}
const ev = (reason, tmux) => ({ observedAt: NOW - 10, reason, tmux, heartbeat: { freshness: "missing" }, acknowledgement: { state: "not-applicable" }, workflow: { source: "absent" } });
const live = { piSessionId: "pi-1", interaction: { version: 1, instanceId: "inst-1" } };
const fleet = () => [
  base("a1", { status: "running", workflow: { ...wf, lens: { doing: "Fixing things", stages: [{ label: "x", state: "active" }] } }, activity: { current: { tool: "bash", detail: "npm test", at: NOW }, recent: [{ tool: "edit", detail: "a.ts", at: NOW - 5 }], calls: 3 }, ...live }),
  base("a2", { status: "waiting", context: ctx({ kind: "question", text: "Pick one of the many options?", requestId: "r1", recommendation: "Pick A" }), ...live }),
  base("a3", { status: "waiting", context: ctx({ kind: "ready", text: "Done with the work and the handoff", requestId: "r2", artifact: "/tmp/x/plan.md" }, { ticket: { id: "t-9", subtitle: "Ticket subtitle" } }), workflow: { ...wf, currentStepComplete: true }, ...live }),
  base("a5", { status: "idle", workflow: { ...wf, activeIndex: 0, currentStepComplete: true }, ...live, bucket: "backlog" }),
  base("a6", { status: "running", workflow: { ...wf, activeIndex: 0, currentStepComplete: true }, ...live, piSessionId: undefined }),
  base("c4", { kind: "subagent", parentId: "a2", agentName: "w4", status: "stopped" }),
  base("a4", { status: "running", workflow: { ...wf, lens: { run: RUN, progress: { completed: 1, total: 3, unit: "tickets" } } } }),
  base("b1", { status: "error", error: "Pi exited", statusEvidence: ev("pi-exited", { state: "present", exitStatus: 3 }) }),
  base("b2", { status: "stopped", bucket: "backlog", bucketChangedAt: NOW - 5 }),
  base("b3", { status: "idle", worktreeOwnedByHub: true, worktreePath: "/wt/b3", worktreeBranch: "feat-b3", additionalCwds: ["/repos/other"] }),
  base("b4", { status: "waiting", context: ctx({ kind: "blocked", text: "Need credentials", requestId: "r3" }), closure: "done", bucket: "archived", bucketChangedAt: NOW - 3, ...live }),
  base("c1", { kind: "subagent", parentId: "a1", agentName: "worker", status: "running", taskPreview: "Inspect the tests" }),
  base("c2", { kind: "subagent", parentId: "a1", agentName: "w2", status: "idle" }),
  base("c3", { kind: "subagent", parentId: "a4", agentName: "w3", status: "error", statusEvidence: ev("heartbeat-error", { state: "present" }) }),
  ...Array.from({ length: 6 }, (_, i) => base(`z${i}`, { status: "stopped", bucket: "archived", bucketChangedAt: NOW - i, ...(i === 0 ? { closure: "abandoned" } : {}) })),
  base("n1", { unopened: true }),
];
const capsAll = { openSession: true, restart: true, deleteSession: true, closeIdleSubagents: true, finishWorktree: true, forkSession: true, renameSession: true, syncPiName: true, sendMessage: true, stopTurn: true, runConfiguredShortcut: true, skills: true, mcp: true, theme: true, pinSidePane: true, assignSidePaneSlot: true, focusSidePaneSlot: true, closeSidePane: true, resizeSidePane: true, followSidePane: true, focusFollow: true, acknowledge: true, attentionBell: true, followDefault: true, webInbox: true, answerQuestion: true, evidence: true, copyPath: true };
const states = [
  undefined,
  { questionProtocol: true, pending: [], messageDelivery: "idle", skills: [{ name: "review" }, { name: "execute" }] },
  { questionProtocol: true, pending: [], messageDelivery: "busy" },
  { questionProtocol: true, pending: [] },
  { questionProtocol: true, pending: [], messageDelivery: "busy", skills: [{ name: "review" }, { name: "plan" }] },
  { questionProtocol: true, pending: [{ toolCallId: "call-1", questions: [] }], messageDelivery: "idle", shortcutDisabledReason: "nope" },
  { questionProtocol: false, pending: [], questionUnavailableReason: "old", messageDelivery: "idle" },
];
const pinStates = [
  undefined,
  { slots: [undefined, undefined], count: 0, capacity: 2, constrained: false },
  { slots: ["a1", "a2"], count: 2, capacity: 2, constrained: false },
  { slots: ["a1", undefined, undefined, undefined], count: 1, capacity: 4, constrained: true },
  { slots: ["a1"], count: 1, capacity: 1, constrained: false, following: true },
  { slots: [], count: 0, capacity: 0, constrained: false },
  { slots: ["a1", "a2", "a3"], count: 3, capacity: 4, constrained: true },
  { slots: ["a1", "a2", "a3"], count: 3, capacity: 3, constrained: false },
];
const capsets = [capsAll, {}, Object.fromEntries(Object.keys(capsAll).map((k, i) => [k, i % 2 === 0]))];

// Command enabled/reason matrix.
const sessions = fleet();
for (const selected of sessions) {
  for (const [si, interactionState] of states.entries()) {
    for (const [pi, pinState] of pinStates.entries()) {
      for (const [ci, capabilities] of capsets.entries()) {
        for (const extra of [{}, { interactionBlockedReason: "busy dialog" }, { deliveryResult: "submitting" }, { deliveryResult: "accepted", conversation: true }]) {
          const commands = buildDashboardCommands({ sessions, selectedId: selected.id, interactionState, pinState, capabilities, configuredShortcuts: [{ key: "Y", send: "/status" }], ...extra });
          log(`# ${selected.id} s${si} p${pi} c${ci} ${JSON.stringify(extra)}`);
          for (const c of commands) if (c.group === "actions" || c.id.startsWith("view:follow")) log(`${c.id}|${c.enabled}|${c.disabledReason ?? ""}|${c.label}|${c.displayKey ?? ""}|${c.hint}|${c.searchText}|${JSON.stringify(c.bindings)}|${c.targetSessionId ?? ""}`);
          const ws = selectWorkspaceCommands(selected, commands, 4);
          log(`ws ${ws.guidance ?? ""} ${ws.actions.map((c) => c.id).join(",")}`);
        }
      }
    }
    log(`web ${JSON.stringify(webActions({ sessions, session: selected, state: interactionState, shortcuts: [{ key: "Y", send: "/status" }] }))}`);
    log(`webu ${JSON.stringify(webActions({ sessions, session: selected, state: interactionState, unavailable: "down", shortcuts: [] }))}`);
  }
}
// Generated cross-product of the attributes guards read, each alone with one child, so every check pair meets.
let generated = 0;
for (const kind of ["main", "subagent"]) for (const status of ["idle", "waiting", "running", "stopped", "error"]) for (const bucket of [undefined, "backlog", "archived"])
for (const closure of [undefined, "done"]) for (const ticket of [false, true]) for (const worktree of [false, true]) for (const bound of [false, true]) for (const att of [undefined, "ready", "question"]) for (const wfc of [0, 1, 2]) {
  const s = base("g", { kind, ...(kind === "subagent" ? { parentId: "p" } : {}), status, bucket, closure, ...(ticket ? { context: ctx(undefined, { ticket: { id: "t" } }) } : {}),
    ...(att ? { context: ctx({ kind: att, text: "x", requestId: "rq", artifact: "/a/b.md" }, ticket ? { ticket: { id: "t" } } : {}) } : {}),
    ...(worktree ? { worktreePath: "/wt" } : {}), ...(bound ? live : {}), ...(wfc ? { workflow: { ...wf, activeIndex: 0, currentStepComplete: wfc === 2 } } : {}),
    ...(status === "error" ? { statusEvidence: ev("x", { state: "present", ...(worktree ? { exitStatus: 1 } : {}) }) } : {}) });
  const child = base("gc", { kind: "subagent", parentId: "g", status: bound ? "idle" : "running" });
  for (const [si, interactionState] of states.entries()) for (const [pi, pinState] of [pinStates[0], pinStates[2], pinStates[4], { slots: ["g", "x"], count: 2, capacity: 2, constrained: true }].entries()) for (const [ci, capabilities] of capsets.entries()) {
    const commands = buildDashboardCommands({ sessions: [s, child], selectedId: "g", interactionState, pinState, capabilities });
    log(`g ${kind} ${status} ${bucket} ${closure} ${ticket} ${worktree} ${bound} ${att} ${wfc} s${si} p${pi} c${ci} ` + commands.filter((c) => c.group === "actions").map((c) => `${c.id}|${c.enabled}|${c.disabledReason ?? ""}|${c.label}`).join(" ; "));
    generated++;
  }
}
log(`generated ${generated}`);
log(`no-selection ${JSON.stringify(buildDashboardCommands({ sessions, capabilities: capsAll }).map((c) => [c.id, c.enabled, c.disabledReason]))}`);

// Layout matrix.
const layouts = [
  { name: "fleet" },
  { name: "repo", fleetGrouping: "repo" },
  { name: "board", grouping: "stage" },
  { name: "board-ws", grouping: "stage", workspaceFullScreen: true },
  { name: "pins", pinSlots: ["a1", "a2"] },
  { name: "follow", pinSlots: ["a1"], following: true },
  { name: "compact", compactRows: true },
  { name: "filter", filter: "alpha" },
  { name: "nomatch", filter: "zzzz" },
  { name: "expanded", expandedProjectParentIds: new Set(["a1", "a4"]), expandedBoardParentIds: new Set(["a1", "a4"]), archiveExpanded: true },
  { name: "evidence", workspaceEvidenceVisible: true, selectedMessage: "A message\nwith lines", selectedMessageExpanded: true },
  { name: "panel", cardPanel: { kind: "reply", body: Array.from({ length: 12 }, (_, i) => `panel body ${i}`), keyLine: "Enter Send   Esc Close", offset: 2, statusLine: "sending" } },
  { name: "board-panel", grouping: "stage", cardPanel: { kind: "answer", body: ["Q?", "a", "b"], keyLine: "Enter Send", offset: 0 } },
  { name: "pin-panel", pinSlots: ["a1"], cardPanel: { body: ["x", "y"], keyLine: "Enter Send", offset: 0 } },
  { name: "section", selectedSection: "quiet" },
  { name: "disclosure", archiveDisclosureSelected: true },
  { name: "scroll", listScrollTop: 12, cardScrollOffset: 3 },
  { name: "guidance", guidanceHidden: false, releaseCueEnabled: true, releaseCueSelected: true },
  { name: "receipts", deliveryResults: new Map(sessions.map((s) => [s.id, `Sent to ${s.id}`])) },
  { name: "board-receipts", grouping: "stage", deliveryResults: new Map(sessions.map((s) => [s.id, `Sent to ${s.id}`])), expandedBoardParentIds: new Set(["a1", "a4"]) },
  { name: "board-scroll", grouping: "stage", listScrollTop: 9, deliveryResults: new Map([["a4", "Sent"], ["a1", "Queued"]]) },
  { name: "pins-receipts", pinSlots: ["a1", "a4"], deliveryResults: new Map(sessions.map((s) => [s.id, `Sent to ${s.id}`])) },
];
let count = 0;
const selections = ["a1", "a2", "a3", "a4", "b1", "b2", "b3", "b4", "c1", "z0", "n1"];
for (const layout of layouts) {
  for (const selectedId of selections) {
    for (const width of [30, 45, 60, 80, 100, 120, 140, 160]) {
      for (const height of [undefined, 3, 6, 8, 9, 10, 16, 24, 40]) {
        for (const theme of [undefined, darkTheme]) {
          const selected = sessions.find((s) => s.id === selectedId);
          const commands = buildDashboardCommands({ sessions, selectedId, capabilities: capsAll, interactionState: states[1], pinState: pinStates[1] });
          const { name, ...input } = layout;
          const model = buildRenderModel({ sessions, selectedId, width, height, now: NOW, guidanceHidden: true, workspaceCommands: selectWorkspaceCommands(selected, commands, 3), ...input });
          const result = renderSessions(model, theme);
          log(`## ${name} ${selectedId} ${width}x${height} ${theme ? "dark" : "plain"}`);
          log(JSON.stringify(result));
          count++;
        }
      }
    }
  }
}
log(`layouts ${count}`);
flush();

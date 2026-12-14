import { interactionTarget } from "../src/app/session-interaction.js";
import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { SessionsController } from "../src/app/controller.js";
import { computeStatus } from "../src/core/status.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { CONFIRM_ARM_MS } from "../src/tui/confirm-dialogs.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import type { ManagedSession, RuntimeSession } from "../src/core/types.js";
import type { SessionsViewActions, SessionsViewState } from "../src/tui/dialog.js";

function fleetText(lines: string[]): string {
  const start = 0;
  const width = lines.some(line => /^(?:pi hub {2})?WORKFLOW/.test(stripAnsi(line))) ? 85 : visibleWidth(lines[0] ?? "");
  return lines.filter((line) => !/▍ FILTER(?:ING|ED)/.test(stripAnsi(line)))
    .map((line) => visibleSlice(stripAnsi(line), start, width)).join("\n");
}

function visibleSlice(value: string, start: number, width: number): string {
  let column = 0;
  let result = "";
  for (const char of value) {
    const charWidth = visibleWidth(char);
    if (column + charWidth <= start) {
      column += charWidth;
      continue;
    }
    if (column >= start + width || column + charWidth > start + width) break;
    result += char;
    column += charWidth;
  }
  return result;
}

function readySession(id: string, title: string): RuntimeSession {
  return { ...session(id, title), piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: "instance" } };
}

function session(id: string, title: string): ManagedSession {
  return {
    id,
    title,
    cwd: `/tmp/${title}`,
    group: "default",
    tmuxSession: `pi-agent-hub-${id}`,
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
  };
}

test("first render selects the first cockpit session without overriding later cursor moves", () => {
  const request = { ...session("request", "Request"), status: "waiting" as const,
    context: { version: 1 as const, updatedAt: 2, attention: { requestId: "req-1", kind: "question" as const, text: "Choose" } } };
  const error = { ...session("error", "Error"), status: "error" as const };
  const controller = new SessionsController({ version: 1, sessions: [error, request] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });
  assert.equal(controller.selected()?.id, "error");
  view.render(160);
  assert.equal(controller.selected()?.id, "request");
  view.handleInput("j"); // HEALTH header
  view.handleInput("j"); // Error session
  assert.equal(controller.selected()?.id, "error");
  view.render(160);
  assert.equal(controller.selected()?.id, "error");
});

test("first render preserves explicit controller selection and pre-render navigation", () => {
  const request = { ...session("request", "Request"), status: "waiting" as const,
    context: { version: 1 as const, updatedAt: 2, attention: { requestId: "req-1", kind: "question" as const, text: "Choose" } } };
  const error = { ...session("error", "Error"), status: "error" as const };
  for (const afterConstruction of [false, true]) {
    const controller = new SessionsController({ version: 1, sessions: [error, request] });
    if (!afterConstruction) controller.selectSession("error");
    const view = new SessionsView(controller, () => {});
    if (afterConstruction) controller.selectSession("error");
    view.render(160);
    assert.equal(controller.selected()?.id, "error");
  }
  const controller = new SessionsController({ version: 1, sessions: [error, request] });
  const view = new SessionsView(controller, () => {});
  view.handleInput("k");
  const selected = controller.selected()?.id;
  view.render(160);
  assert.equal(controller.selected()?.id, selected);
});

test("footer request navigation reflects visible requests and backlog state", () => {
  const request = { ...session("request", "Request"), status: "waiting" as const,
    context: { version: 1 as const, updatedAt: 2, attention: { requestId: "req-1", kind: "question" as const, text: "Choose" } } };
  const controller = new SessionsController({ version: 1, sessions: [request, session("quiet", "Quiet")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });
  for (const width of [80, 160]) assert.match(stripAnsi(view.render(width).at(-1)!), /\] Next request/);
  assert.match(stripAnsi(view.render(160).at(-1)!), /b Backlog/);
  view.handleInput("b");
  assert.match(stripAnsi(view.render(160).at(-1)!), /b Backlog/);
  controller.setFilter("Quiet");
  for (const width of [80, 160]) assert.match(stripAnsi(view.render(width).at(-1)!), /\] Next request/);
});

test("persisted new-user state reaches the live empty SessionsView", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [] }), () => {}, {
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
    terminalRows: () => 28,
  });
  assert.deepEqual((view as unknown as { cockpitOnboarding?: unknown }).cockpitOnboarding, { cohort: "new", phase: "learning" });
  assert.equal((view as unknown as { dialog?: unknown }).dialog, undefined);
  assert.equal((view as unknown as { grouping?: unknown }).grouping, "project");
  const text = stripAnsi(view.render(100).join("\n"));
  assert.match(text, /an agent's explicit request lands here/);
  assert.match(text, /Ctrl\+Q Return/);
  assert.doesNotMatch(text, /No managed Pi sessions yet/);
});

test("narrow workspace keeps evidence behind i and Enter opens directly", async () => {
  const base = session("api", "Project API");
  const now = 100_000;
  const explained = {
    ...base,
    status: "waiting" as const,
    statusEvidence: computeStatus({
      session: { ...base, status: "waiting" },
      tmux: { presence: "present" },
      heartbeat: { managedSessionId: base.id, cwd: base.cwd, state: "waiting", stateSince: now - 3_000, updatedAt: now - 7_000 },
      now,
    }).evidence,
    context: { version: 1 as const, updatedAt: now, attention: { kind: "question" as const, text: "Choose rollout order" } },
  };
  const opened: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [explained] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    attachOutsideTmux: (tmuxSession) => { opened.push(tmuxSession); },
    switchInsideTmux: (tmuxSession) => { opened.push(tmuxSession); },
    acknowledgeSession: async () => {},
    sendMessage: () => {},
  });

  view.render(60);
  view.handleInput("i");
  let workspace = stripAnsi(view.render(60).join("\n"));
  assert.match(workspace, /\? Project API/);
  assert.match(workspace, /LIVE DETAILS/);
  assert.match(workspace, /▌ +ASK +Choose rollout order/);
  view.handleInput("i");
  workspace = stripAnsi(view.render(60).join("\n"));
  assert.match(workspace, /\? Project API/);
  assert.doesNotMatch(workspace, /LIVE DETAILS/);
  view.handleInput("\u001b");
  assert.match(stripAnsi(view.render(60).join("\n")), /^ ── FOR YOU/m);

  view.handleInput("\r");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(opened, ["pi-agent-hub-api"]);
});

test("info waits for matching evidence from a refresh", async () => {
  const base = session("api", "api");
  const now = 100_000;
  let current = base as typeof base & { statusEvidence?: ReturnType<typeof computeStatus>["evidence"] };
  let registry = { version: 1 as const, sessions: [current] };
  let resolve!: () => void;
  const refresh = new Promise<void>((done) => { resolve = done; });
  const controller = {
    snapshot: () => ({ registry, sessions: [current], selectedId: current.id, filter: undefined }),
    selected: () => current,
  } as unknown as SessionsController;
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    refreshStatusEvidence: async () => {
      await refresh;
      current = {
        ...base,
        statusEvidence: computeStatus({ session: base, tmux: { presence: "present" }, now }).evidence,
      };
      registry = { version: 1, sessions: [current] };
    },
  });

  view.render(60);
  view.handleInput("i");
  assert.match(stripAnsi(view.render(60).join("\n")), /refreshing status evidence/);
  assert.doesNotMatch(stripAnsi(view.render(60).join("\n")), /LIVE DETAILS/);
  resolve();
  await refresh;
  await new Promise((done) => setImmediate(done));
  assert.match(stripAnsi(view.render(60).join("\n")), /LIVE DETAILS/);
});

test("info stays closed when refresh produces no matching evidence", async () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { refreshStatusEvidence: async () => {} });

  view.render(60);
  view.handleInput("i");
  await new Promise((done) => setImmediate(done));

  const rendered = stripAnsi(view.render(60).join("\n"));
  assert.doesNotMatch(rendered, /LIVE DETAILS/);
  assert.match(rendered, /status evidence unavailable/);
});

test("narrow workspace closes when selection changes outside the gated screen", () => {
  const now = 100_000;
  const sessions = ["api", "docs"].map((id) => {
    const base = session(id, id);
    return { ...base, statusEvidence: computeStatus({ session: base, tmux: { presence: "present" }, now }).evidence };
  });
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {}, { now: () => now });

  view.render(60);
  view.handleInput("i");
  assert.match(stripAnsi(view.render(60).join("\n")), /LIVE DETAILS/);
  controller.selectSession("docs");
  assert.doesNotMatch(stripAnsi(view.render(60).join("\n")), /LIVE DETAILS/);
});

test("workspace evidence follows width changes and wide Escape still clears filtering", () => {
  const now = 100_000;
  const base = session("api", "api");
  const explained = { ...base, statusEvidence: computeStatus({ session: base, tmux: { presence: "present" }, now }).evidence };
  const controller = new SessionsController({ version: 1, sessions: [explained] });
  const view = new SessionsView(controller, () => {}, { now: () => now });

  view.render(100);
  view.handleInput("i");
  assert.match(stripAnsi(view.render(100).join("\n")), /LIVE DETAILS/);
  view.render(120);
  assert.match(stripAnsi(view.render(120).join("\n")), /LIVE DETAILS/);
  view.handleInput("i");
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /LIVE DETAILS/);

  controller.setFilter("api");
  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
});

test("lowercase b toggles Backlog in the lifecycle filter and persists it", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("active", "active"), { ...session("backlog", "backlog"), bucket: "backlog" }] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, { saveViewState: (state) => saved.push(state) });
  controller.setFilter("release");
  view.handleInput("b");
  assert.equal(controller.snapshot().filter, "lifecycle:active,archived release");
  assert.deepEqual(saved.at(-1)?.filter, { text: "release", lifecycle: ["active", "archived"] });
  view.handleInput("b");
  assert.equal(controller.snapshot().filter, "release");
  assert.deepEqual(saved.at(-1)?.filter, { text: "release", lifecycle: ["active", "backlog", "archived"] });

  controller.setFilter('status:idle group:"my api" release');
  view.handleInput("b");
  assert.equal(controller.snapshot().filter, 'lifecycle:active,archived status:idle group:"my api" release');
  assert.deepEqual(saved.at(-1)?.filter, { text: "release", status: "idle", group: "my api", lifecycle: ["active", "archived"] });
});

test("palette Status and Group filters apply exact tokens shown in the filter bar", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("toast", "Fix error toast"), group: "rapid" },
    { ...session("broken", "deploy"), status: "error" as const, group: "my api" },
  ] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });
  view.render(120);
  view.handleInput(":");
  for (const char of "status: error") view.handleInput(char);
  view.handleInput("\r");
  assert.equal(controller.snapshot().filter, "status:error");
  const rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /FILTERED status:error/);
  assert.doesNotMatch(rendered, /Fix error toast/);

  view.handleInput(":");
  for (const char of "group: my api") view.handleInput(char);
  view.handleInput("\r");
  assert.equal(controller.snapshot().filter, 'group:"my api"');
  assert.match(stripAnsi(view.render(120).join("\n")), /FILTERED group:"my api"/);
});

test("picking a hidden session from the palette clears and saves the filter with a notice", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs work")] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30, now: () => 0, saveViewState: (state) => saved.push(state) });
  view.render(120);
  view.handleInput("/");
  for (const char of "api") view.handleInput(char);
  view.handleInput("\r");
  assert.equal(saved.at(-1)?.filter?.text, "api");

  view.handleInput(":");
  for (const char of "docs work") view.handleInput(char);
  view.handleInput("\r");
  assert.equal(controller.snapshot().selectedId, "docs");
  assert.equal(controller.snapshot().filter, undefined);
  assert.equal(saved.at(-1)?.filter, undefined);
  assert.match(stripAnsi(view.render(120).join("\n")), /Filter cleared to show docs work/);
});

test("an active filter keeps both projections cached across keys while commands see the whole fleet", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("api2", "api two"), session("docs", "docs work")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30, now: () => 0 });
  controller.setFilter("api");
  view.render(120);
  const cached = () => {
    const state = view as unknown as { projection?: object; unfilteredCache?: { projection: object } };
    return [state.projection, state.unfilteredCache?.projection];
  };
  const [filtered, unfiltered] = cached();
  assert.ok(filtered && unfiltered && filtered !== unfiltered);
  for (const key of ["j", "k", "j"]) {
    view.handleInput(key);
    view.render(120);
  }
  assert.deepEqual(cached(), [filtered, unfiltered], "no projection rebuild per keypress");
  view.handleInput(":");
  for (const char of "docs work") view.handleInput(char);
  assert.match(stripAnsi(view.render(120).join("\n")), /docs work/, "palette lists a session the filter hides");
});

test("rename from a hidden session clears and saves the filter with a notice", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, { now: () => 0, saveViewState: (state) => saved.push(state) });
  controller.setFilter("api");
  assert.equal(view.openRenameForTmuxSession("pi-agent-hub-docs"), true);
  assert.equal(controller.snapshot().filter, undefined);
  assert.equal(saved.at(-1)?.filter, undefined);
  assert.match(stripAnsi(view.render(100).join("\n")), /Rename session[\s\S]*Filter cleared to show docs/);
});

test("mark read uses current idle attention even after announcement expiry", () => {
  const requests: (string | undefined)[] = [];
  const selected = { ...session("idle-request", "idle-request"), status: "idle" as const, context: { version: 1 as const, updatedAt: 2, attention: { requestId: "req-current", kind: "ready" as const, text: "Review result" } } };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [selected] }), () => {}, {
    acknowledgeSession: (_id, requestId) => { requests.push(requestId); },
    now: () => 10_000,
  });
  view.handleInput("a");
  assert.deepEqual(requests, ["req-current"]);
});

test("copy path copies the exact current handoff evidence", () => {
  const copied: string[] = [];
  const selected = { ...session("handoff", "handoff"), status: "idle" as const, context: { version: 1 as const, updatedAt: 2, attention: { requestId: "req-1", kind: "ready" as const, text: "Review result", artifact: "/tmp/agent work/v.md" } } };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [selected] }), () => {}, {
    copy: (text) => { copied.push(text); },
    now: () => 10_000,
  });
  view.handleInput("y");
  assert.deepEqual(copied, ["/tmp/agent work/v.md"]);
  assert.match(stripAnsi(view.render(160).join("\n")), /Copied path/);

  const rendered = view.render(160);
  const row = rendered.findIndex((line) => /Copy path/.test(stripAnsi(line)));
  assert.ok(row >= 0);
  const column = stripAnsi(rendered[row]!).indexOf("Copy path") + 2;
  selected.context = { ...selected.context, attention: { ...selected.context.attention, requestId: "req-2", artifact: "/tmp/newer.md" } };
  view.handleInput(mousePressAtLine(row, column));
  view.handleInput(mouseReleaseAtLine(row, column));
  assert.deepEqual(copied, ["/tmp/agent work/v.md"]);
  assert.match(stripAnsi(view.render(160).join("\n")), /command target changed and is no longer available/);
});

test("restored lifecycle filter reaches the controller before rendering", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("active", "active")] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", filter: { text: "active", lifecycle: ["active"] } },
  });
  assert.equal(controller.snapshot().filter, "lifecycle:active active");
  assert.match(stripAnsi(view.render(80).join("\n")), /FILTERED\s+lifecycle:active active/);
});

test("filter mode filters live and escape clears", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("/");
  view.handleInput("d");
  view.handleInput("o");
  assert.equal(controller.snapshot().filter, "do");
  assert.match(view.render(100).join("\n"), /docs/);
  assert.doesNotMatch(view.render(100).join("\n"), /api/);

  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
});

test("filter cancellation restores the pre-edit filter without persisting previews", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", filter: { text: "api", lifecycle: ["active", "backlog", "archived"] } },
    saveViewState: state => saved.push(state),
  });
  view.handleInput("/");
  view.handleInput("X");
  assert.equal(controller.snapshot().filter, "apiX");
  assert.equal(saved.length, 0);
  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, "api");
  assert.equal(saved.at(-1)?.filter?.text, "api");
  view.handleInput("/");
  for (let i = 0; i < 3; i++) view.handleInput("\u007f");
  view.handleInput("\r");
  assert.equal(controller.snapshot().filter, undefined);
  assert.equal(saved.at(-1)?.filter, undefined);
});

test("filter input supports cursor movement", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  let now = 100;
  const view = new SessionsView(controller, () => {}, { now: () => now });

  view.handleInput("/");
  for (const char of "api") view.handleInput(char);
  view.handleInput("\u001b[D");
  view.handleInput("X");

  const rendered = view.render(100).join("\n");
  assert.match(rendered, /\u001b\[5m█\u001b\[25m/);
  assert.match(stripAnsi(rendered), /FILTERING\s+apX█i/);
  now = 1_100;
  assert.match(view.render(100).join("\n"), /\u001b\[5m▌\u001b\[25m/);
  assert.equal(controller.snapshot().filter, "apXi");
});

test("committed filter stays above results and escape clears", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {});
  view.handleInput("/");
  view.handleInput("d");
  view.handleInput("o");
  view.handleInput("\r");
  const rendered = view.render(100).join("\n");
  assert.match(stripAnsi(rendered), /FLEET.*1\/2 sessions/);
  assert.match(stripAnsi(rendered), /FILTERED\s+do.*1 hidden.*\/ Edit.*Esc Clear/);
  assert.doesNotMatch(stripAnsi(rendered), /filter:/);
  assert.match(stripAnsi(rendered), /\? Help/);
  assert.doesNotMatch(rendered, /enter done/);
  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
});

test("filter editor is visible with an empty draft and slash leaves narrow workspace", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: () => 0 });
  view.render(60);
  view.handleInput("i");
  assert.match(stripAnsi(view.render(60).join("\n")), /FLEET/);
  view.handleInput("/");
  const lines = view.render(60).map(stripAnsi);
  assert.match(lines[1]!, /FILTERING.*█.*Enter Apply.*Esc Cancel/);
  assert.match(lines.join("\n"), /FLEET/);
  view.handleInput("\r");
  assert.doesNotMatch(stripAnsi(view.render(60).join("\n")), /FILTERING|FILTERED/);
});

test("slash closes narrow evidence state without clearing wide evidence", () => {
  const base = session("api", "api");
  const current = { ...base, statusEvidence: computeStatus({ session: base, tmux: { presence: "present" }, now: 100_000 }).evidence };
  for (const width of [60, 120]) {
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [current] }), () => {});
    view.render(width);
    view.handleInput("i");
    assert.match(stripAnsi(view.render(width).join("\n")), /LIVE DETAILS/);
    view.handleInput("/");
    view.handleInput("\r");
    const text = stripAnsi(view.render(120).join("\n"));
    assert.match(text, /LIVE DETAILS/);
  }
});

test("restored filter on an empty dashboard shows only valid clear recovery", () => {
  const controller = new SessionsController();
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", filter: { text: "api", lifecycle: ["active", "backlog", "archived"] } },
  });
  const text = stripAnsi(view.render(80).join("\n"));
  assert.match(text, /FILTERED\s+api.*0 hidden.*Esc Clear/);
  assert.doesNotMatch(text, /\/ edit/);
  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
  assert.doesNotMatch(stripAnsi(view.render(80).join("\n")), /FILTERED/);
});

test("q stops the TUI", () => {
  let stopped = false;
  const view = new SessionsView(new SessionsController(), () => { stopped = true; });
  view.handleInput("q");
  assert.equal(stopped, true);
});

test("slash on empty state does not trap q in filter mode", () => {
  let stopped = false;
  const view = new SessionsView(new SessionsController(), () => { stopped = true; });
  view.handleInput("/");
  view.handleInput("q");
  assert.equal(stopped, true);
});

test("help overlay opens and closes", () => {
  const view = new SessionsView(new SessionsController(), () => {});
  view.handleInput("?");
  const help = view.render(120).join("\n");
  assert.match(help, /pi agent hub help/);
  assert.match(help, /Status view/);
  assert.match(help, /Row status/);
  assert.match(help, /● running \(selected row animates\)/);
  assert.doesNotMatch(help, /Alt\+Q/);
  assert.match(help, /Ctrl\+Q/);
  assert.match(help, /Alt\+R/);
  assert.match(help, /Alt\+W Open next request/);
  assert.match(help, /Next request · select the next visible session that needs you\s+\]/);
  assert.doesNotMatch(help, /unavailable:/);
  assert.match(help, /Details · show runtime and placement evidence\s+i/);
  assert.match(help, /Actions · search actions, sessions, bounded context, and filters/);
  assert.match(help, /Pin next free slot · [^\n]*\s+P/);
  assert.match(help, /Close pin · [^\n]*\s+x/);
  assert.match(help, /Alt\+←\/→ Move between pins/);
  assert.doesNotMatch(help, /1-4 assign|Focus panel/);
  assert.doesNotMatch(help, /Density|compact and all-card/);
  assert.match(help, /Theme… · preview and select the dashboard theme/);
  assert.match(help, /◉ NEW {2}a new or forked parent you have not opened, focused, answered, or sent to/);
  assert.match(help, /Esc Dismiss a command message, then clear filter/);
  assert.match(help, /S Workflow board \(read-only, by workflow step\)/);
  assert.match(help, /subagent trees: ←\/→ Collapse\/expand selected · Shift\+←\/→ All · board: Space Toggle/);
  view.handleInput("\u001b");
  assert.doesNotMatch(view.render(80).join("\n"), /pi agent hub help/);
});

test("Help derives configured shortcuts from the command catalog", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    dashboardShortcuts: [{ key: "C-x", label: "Summarize", send: "/summary" }],
    runDashboardShortcut: () => {},
  });

  view.handleInput("?");

  const help = stripAnsi(view.render(120).join("\n"));
  assert.match(help, /Summarize · send \/summary\s+Ctrl\+X/);
});

test("t opens theme settings from an empty dashboard and Escape restores preview", () => {
  const previews: string[] = [];
  const cancelled: string[] = [];
  const view = new SessionsView(new SessionsController(), () => {}, {
    themeSettings: () => ({ names: ["dark", "light"], setting: "dark", syncPi: true }),
    previewDashboardTheme: (setting) => { previews.push(setting); },
    cancelDashboardTheme: (setting) => { cancelled.push(setting); },
  });

  view.handleInput("t");
  assert.match(view.render(80).join("\n"), /Theme/);
  view.handleInput("\u001b[B");
  assert.deepEqual(previews, ["light"]);
  view.handleInput("\u001b");
  assert.deepEqual(cancelled, ["dark"]);
  assert.doesNotMatch(view.render(80).join("\n"), /Sync to Pi/);
});

test("Escape cancels a pending theme load without quitting or opening a late dialog", async () => {
  let resolve!: (value: { names: string[]; setting: string; syncPi: boolean }) => void;
  let stopped = false;
  const view = new SessionsView(new SessionsController(), () => { stopped = true; }, {
    themeSettings: () => new Promise((complete) => { resolve = complete; }),
  });

  view.handleInput("t");
  assert.match(stripAnsi(view.render(80).join("\n")), /loading themes/);
  view.handleInput("\u001b");
  assert.equal(stopped, false);
  assert.doesNotMatch(stripAnsi(view.render(80).join("\n")), /loading themes/);
  resolve({ names: ["dark", "light"], setting: "dark", syncPi: true });
  await new Promise((complete) => setImmediate(complete));
  assert.doesNotMatch(stripAnsi(view.render(80).join("\n")), /Sync to Pi/);
});

test("theme settings stay bounded by short terminal height", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    terminalRows: () => 5,
    themeSettings: () => ({ names: ["dark", "light", "one", "two", "three"], setting: "dark", syncPi: true }),
  });
  view.handleInput("t");
  assert.ok(view.render(80).length <= 5);
});

test("t opens theme settings with a selected session and suppresses session shortcuts", () => {
  let sent = false;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    themeSettings: () => ({ names: ["dark", "light"], setting: "dark", syncPi: true }),
    sendMessage: () => { sent = true; },
  });

  view.handleInput("t");
  view.handleInput("p");
  assert.equal(sent, false);
  assert.match(view.render(80).join("\n"), /Sync to Pi/);
});

test("q quits from help overlay", () => {
  let stopped = false;
  const view = new SessionsView(new SessionsController(), () => { stopped = true; });
  view.handleInput("?");
  view.handleInput("q");
  assert.equal(stopped, true);
});


test("help overlay stays within terminal width", () => {
  const view = new SessionsView(new SessionsController(), () => {});
  view.handleInput("?");
  for (const width of [40, 80]) {
    for (const line of view.render(width)) assert.ok(stripAnsi(line).length <= width, stripAnsi(line));
  }
});

test("narrow dashboard renders width-safe notice", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {});

  for (const width of [10, 25, 29]) {
    const rendered = view.render(width);
    const text = stripAnsi(rendered.join("\n"));
    assert.match(text, /pane too/);
    if (width === 29) assert.match(text, /pane too narrow/);
    for (const line of rendered) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
});

test("narrow dashboard guards dialogs", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("?");
  for (const line of view.render(25)) assert.ok(visibleWidth(line) <= 25, line);
  assert.match(stripAnsi(view.render(25).join("\n")), /pane too/);

  view.handleInput("?");
  view.handleInput("n");
  for (const line of view.render(29)) assert.ok(visibleWidth(line) <= 29, line);
  assert.match(stripAnsi(view.render(29).join("\n")), /pane too narrow/);
  for (const width of [30, 34, 39]) for (const line of view.render(width)) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
});

test("narrow mouse press is ignored", () => {
  const opened: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (sessionId) => { opened.push(sessionId); },
  });

  view.render(29);
  view.handleInput(mousePressAtLine(3));

  assert.equal(controller.snapshot().selectedId, "api");
  assert.deepEqual(opened, []);
});

test("width 40 keeps normal dashboard layout", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {});
  const rendered = stripAnsi(view.render(40).join("\n"));

  assert.match(rendered, /api/);
  assert.doesNotMatch(rendered, /pane too narrow/);
});

test("K, J and Shift+arrows no longer reorder or show a message, and rows keep their order", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("api", "api"), order: 1 }, { ...session("docs", "docs"), order: 0 },
  ] });
  const view = new SessionsView(controller, () => {}, { now: () => 0 });
  const before = stripAnsi(view.render(100).join("\n"));
  for (const key of ["K", "J", "\u001b[a", "\u001b[b"]) view.handleInput(key);
  const after = stripAnsi(view.render(100).join("\n"));
  assert.doesNotMatch(after, /reorder/i);
  assert.equal(after, before);
  assert.deepEqual(controller.snapshot().registry.sessions.map((item) => [item.id, item.order]), [["api", 1], ["docs", 0]]);
});

test("archive backlog and restore shortcuts call lifecycle actions", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    archiveSession: (id) => { events.push(`archive:${id}`); },
    backlogSession: (id) => { events.push(`backlog:${id}`); },
    restoreSession: (id) => { events.push(`restore:${id}`); },
  });

  view.handleInput("A");
  view.handleInput("a");
  view.handleInput("B");
  assert.deepEqual(events, ["archive:api", "backlog:api"]);

  controller.snapshot().registry.sessions[0]!.bucket = "backlog";
  view.handleInput("U");
  assert.deepEqual(events, ["archive:api", "backlog:api", "restore:api"]);
});

test("section shortcuts block subagent rows", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    session("parent", "parent"),
    { ...session("child", "child"), kind: "subagent" as const, parentId: "parent", agentName: "scout" },
  ] });
  const view = new SessionsView(controller, () => {}, { archiveSession: () => { throw new Error("should not archive subagent directly"); } });

  controller.move(1);
  view.handleInput("A");

  assert.match(stripAnsi(view.render(100).join("\n")), /unavailable for subagents/);
});

test("direct mark-read obeys the shared command availability", () => {
  let acknowledged: string | undefined;
  const running = { ...session("api", "api"), status: "running" as const };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [running] }), () => {}, {
    acknowledgeSession: (id) => { acknowledged = id; },
  });

  view.handleInput("a");

  assert.equal(acknowledged, undefined);
  assert.match(stripAnsi(view.render(100).join("\n")), /session has no unread attention/);
});

test("N syncs selected session title from Pi name", async () => {
  const synced: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    syncPiName: (sessionId) => {
      synced.push(sessionId);
      return Promise.resolve({ status: "synced", name: "Pi Name" });
    },
  });

  view.handleInput("N");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(synced, ["api"]);
  assert.match(stripAnsi(view.render(100).join("\n")), /renamed from Pi name: Pi Name/);
});

test("Alt+N remains a sync compatibility alias", async () => {
  const synced: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    syncPiName: (sessionId) => {
      synced.push(sessionId);
      return Promise.resolve({ status: "synced", name: "Pi Name" });
    },
  });

  view.handleInput("\u001bn");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(synced, ["api"]);
});

test("N reports when the selected session has no Pi name", async () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    syncPiName: () => Promise.resolve({ status: "unnamed" }),
  });

  view.handleInput("N");
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(stripAnsi(view.render(100).join("\n")), /no Pi name set/);
});

const VIEW_WORKFLOW = {
  steps: [
    { id: "plan-md", short: "PL", label: "Plan" },
    { id: "execute", short: "EX", label: "Execute" },
    { id: "review", short: "RV", label: "Review" },
    { id: "reflect", short: "RF", label: "Reflect" },
    { id: "commit", short: "CM", label: "Commit" },
  ],
  updatedAt: 1,
};

test("S toggles stage grouping and navigation follows producer lane order", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("a", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } },
    { ...session("b", "docs"), workflow: { ...VIEW_WORKFLOW, activeIndex: 0 } },
  ] });
  const view = new SessionsView(controller, () => {});

  view.render(120);
  view.handleInput("S");
  assert.match(stripAnsi(view.render(120).join("\n")), /^(?:pi hub {2})?WORKFLOW\s+2 active sessions/m);
  assert.equal(controller.snapshot().selectedId, "a");

  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "b", "j wraps to plan lane row");
  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "a", "lane order is plan then execute");
  view.handleInput("k");
  assert.equal(controller.snapshot().selectedId, "b");

  view.handleInput("S");
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /^(?:pi hub {2})?WORKFLOW\s/m);
});

test("v toggles repo fleet grouping and S retains it across the workflow board", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("a", "api"), cwd: "/repos/api", workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } },
  ] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, { saveViewState: (state) => saved.push(state) });

  view.handleInput("v");
  assert.equal((view as unknown as { fleetGrouping: string }).fleetGrouping, "repo");
  assert.deepEqual(saved.at(-1), { grouping: "project", fleetGrouping: "repo" });

  view.handleInput("S");
  view.handleInput("v");
  assert.equal((view as unknown as { fleetGrouping: string }).fleetGrouping, "repo", "v is inert on the board");
  assert.match(view.render(120).join("\n"), /return to the fleet first/);
  view.handleInput("S");
  assert.equal((view as unknown as { fleetGrouping: string }).fleetGrouping, "repo");
});

test("view switches retain the exact selected descendant and folded repo reveals", () => {
  const parent = { ...session("parent", "Parent"), cwd: "/repos/api", status: "running" as const };
  const child = { ...session("child", "Child"), kind: "subagent" as const, parentId: "parent", agentName: "worker", status: "running" as const };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });
  view.render(100);
  view.handleInput("v");
  view.handleInput("\u001b[C");
  controller.selectSession("child");
  view.render(100);
  view.handleInput("S");
  view.render(100);
  assert.equal(controller.snapshot().selectedId, "child");
  const state = view as unknown as { collapsedRepos: Set<string>; rowTargets: ({ kind: string; id?: string } | undefined)[] };
  assert.ok(state.rowTargets.some((target) => target?.kind === "session" && target.id === "child"));
  state.collapsedRepos.add("/repos/api");
  view.handleInput("S");
  view.render(100);
  assert.equal(controller.snapshot().selectedId, "child");
  assert.ok(state.rowTargets.some((target) => target?.kind === "session" && target.id === "child"));
  assert.ok(state.collapsedRepos.has("/repos/api"));
});

test("repo filters preserve other folds and removed selections repair to remaining headers", () => {
  const alpha = { ...session("alpha", "Alpha"), cwd: "/repos/alpha" };
  const beta = { ...session("beta", "Beta"), cwd: "/repos/beta" };
  const controller = new SessionsController({ version: 1, sessions: [alpha, beta] });
  const view = new SessionsView(controller, () => {}, { initialViewState: { grouping: "project", fleetGrouping: "repo" } });
  const state = view as unknown as { collapsedRepos: Set<string>; selectedRepo?: string };
  state.collapsedRepos.add("/repos/alpha");
  state.collapsedRepos.add("/repos/beta");
  state.selectedRepo = "/repos/alpha";
  controller.setFilter("Alpha");
  view.render(100);
  assert.ok(state.collapsedRepos.has("/repos/beta"));
  controller.setFilter(undefined);
  (controller as unknown as { registry: { version: 1; sessions: ManagedSession[] } }).registry = { version: 1, sessions: [beta] };
  view.render(100);
  assert.equal(state.selectedRepo, "/repos/beta");
  assert.ok(!state.collapsedRepos.has("/repos/alpha"));
});

test("repo headers cannot open a stale session workspace or refresh its evidence", () => {
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "API"), cwd: "/repos/api" }] });
  let refreshes = 0;
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", fleetGrouping: "repo" },
    refreshStatusEvidence: async () => { refreshes += 1; },
  });
  const state = view as unknown as { selectedRepo?: string; workspaceSessionId?: string; workspaceEvidenceSessionId?: string };
  state.selectedRepo = "/repos/api";
  view.render(60);
  view.handleInput("i");
  view.render(60);
  assert.equal(refreshes, 0);
  assert.equal(state.workspaceSessionId, undefined);
  assert.equal(state.workspaceEvidenceSessionId, undefined);
  view.handleInput("j");
  assert.equal(state.selectedRepo, undefined);
});

test("mouse selection of archive disclosure clears the previous repo target", () => {
  const active = { ...session("api", "API"), cwd: "/repos/api" };
  const rows = Array.from({ length: 7 }, (_, index) => ({ ...session(`old-${index}`, `Old ${index}`),
    cwd: "/repos/api", bucket: "archived" as const, bucketChangedAt: index + 1 }));
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [active, ...rows] }), () => {}, {
    initialViewState: { grouping: "project", fleetGrouping: "repo" }, terminalRows: () => 50,
  });
  const state = view as unknown as { selectedRepo?: string; archiveExpanded: boolean; listStartX: number; rowTargets: ({ kind: string } | undefined)[] };
  state.selectedRepo = "/repos/api";
  view.render(100);
  const row = state.rowTargets.findIndex((target) => target?.kind === "archive-disclosure");
  assert.ok(row >= 0);
  view.handleInput(`\u001b[<0;${state.listStartX + 1};${row + 1}M`);
  assert.equal(state.selectedRepo, undefined);
  view.handleInput("\r");
  assert.equal(state.archiveExpanded, true);
});

test("repo archive reveal does not create invisible disclosure keyboard targets", () => {
  const rows = Array.from({ length: 7 }, (_, index) => ({ ...session(`old-${index}`, `Old ${index}`),
    cwd: "/repos/api", bucket: "archived" as const, bucketChangedAt: index + 1 }));
  const controller = new SessionsController({ version: 1, sessions: rows });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", fleetGrouping: "repo", collapsedSections: ["archived"] },
    terminalRows: () => 40,
  });
  view.revealSession("old-0");
  view.render(100);
  const state = view as unknown as { rowTargets: ({ kind: string; id?: string } | undefined)[]; visibleListTargets(): { kind: string; id?: string }[] };
  assert.ok(state.rowTargets.some((target) => target?.kind === "session" && target.id === "old-0"));
  assert.equal(state.visibleListTargets().some((target) => target.kind === "archive-disclosure"),
    state.rowTargets.some((target) => target?.kind === "archive-disclosure"));
});

test("repo headers select without folding and Enter toggles the exact repo", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("api", "API session"), cwd: "/repos/api" },
    { ...session("docs", "Docs session"), cwd: "/repos/docs" },
  ] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });
  view.handleInput("v");
  const rendered = view.render(100);
  const header = rendered.findIndex((line) => /^[ ▌]── api\s/.test(stripAnsi(line)));
  assert.ok(header >= 0);

  view.handleInput(mousePressAtLine(header, 4));
  assert.equal((view as unknown as { selectedRepo?: string }).selectedRepo, "/repos/api");
  assert.match(stripAnsi(view.render(100).join("\n")), /API session/);

  view.handleInput("\r");
  const collapsed = view.render(100);
  assert.doesNotMatch(stripAnsi(collapsed.join("\n")), /API session/);
  assert.equal(controller.snapshot().selectedId, "api", "folding a repo does not retarget the stale session identity");

  const collapsedHeader = collapsed.findIndex((line) => stripAnsi(line).includes("▸─ api"));
  view.handleInput(mousePressAtLine(collapsedHeader, 4));
  view.handleInput(mousePressAtLine(collapsedHeader, 4));
  assert.match(stripAnsi(view.render(100).join("\n")), /API session/, "double-click expands the exact repo");
});

test("Space expands and collapses the selected board parent tree", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("S");
  assert.doesNotMatch(fleetText(view.render(120)), /worker/);
  assert.match(fleetText(view.render(120)), /api/);

  view.handleInput(" ");
  assert.match(fleetText(view.render(120)), /▾\s+○ api/);
  assert.match(fleetText(view.render(120)), /worker/);
  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "child");

  view.handleInput(" ");
  assert.equal(controller.snapshot().selectedId, "parent");
  assert.doesNotMatch(fleetText(view.render(120)), /worker/);
});

test("revealing a parent keeps its subagent tree collapsed while revealing a child expands it", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };

  for (const grouping of ["project", "stage"] as const) {
    const controller = new SessionsController({ version: 1, sessions: [parent, child] });
    const view = new SessionsView(controller, () => {});
    if (grouping === "stage") view.handleInput("S");

    view.revealSession("parent");
    assert.doesNotMatch(fleetText(view.render(120)), /worker/, `${grouping} parent reveal expanded descendants`);

    view.revealSession("child");
    assert.match(fleetText(view.render(120)), /worker/, `${grouping} child reveal stayed hidden`);
  }
});

test("hidden child request badges clear when the tree becomes visible", () => {
  const parent = session("parent", "api");
  const child = {
    ...session("child", "worker"),
    kind: "subagent" as const,
    parentId: "parent",
    agentName: "worker",
    context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } },
  };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [parent, child] }), () => {});

  assert.match(fleetText(view.render(120)), /\?1 child[\s\S]*api {2}default[\s\S]*\bapi \?1/);
  view.handleInput("\u001b[C");
  assert.doesNotMatch(fleetText(view.render(120)), /\?1 child|\bapi \?1/);
  assert.match(fleetText(view.render(120)), /worker/);

  view.handleInput("\u001b[D");
  view.revealSession("child");
  assert.doesNotMatch(fleetText(view.render(120)), /\?1 child|\bapi \?1/);
  assert.match(fleetText(view.render(120)), /worker/);
});

test("left and right arrows target the selected parent tree itself", () => {
  const parent = session("parent", "parent");
  const child = { ...session("child", "child"), kind: "subagent" as const, parentId: parent.id };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});
  view.render(100);
  view.handleInput("\u001b[C");
  assert.match(fleetText(view.render(100)), /subagent/);
  view.handleInput("\u001b[D");
  assert.doesNotMatch(fleetText(view.render(100)), /subagent/);
});

test("left and right arrows expand and collapse the selected project tree", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});

  assert.doesNotMatch(fleetText(view.render(120)), /worker/);
  view.handleInput("\u001b[C");
  assert.match(fleetText(view.render(120)), /api[\s\S]*worker/);

  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "child");
  view.handleInput("\u001b[D");
  assert.equal(controller.snapshot().selectedId, "parent");
  assert.doesNotMatch(fleetText(view.render(120)), /worker/);
});

test("left and right arrows collapse and expand the selected board tree", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("S");
  view.handleInput("\u001b[C");
  assert.match(fleetText(view.render(120)), /▾\s+○ api[\s\S]*worker/);

  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "child");
  view.handleInput("\u001b[D");
  assert.equal(controller.snapshot().selectedId, "parent");
  assert.doesNotMatch(fleetText(view.render(120)), /worker/);
});

test("shift arrows expand and collapse all project trees", () => {
  const sessions = [
    session("a", "api"),
    { ...session("a-child", "api"), kind: "subagent" as const, parentId: "a", agentName: "api-worker" },
    session("b", "docs"),
    { ...session("b-child", "docs"), kind: "subagent" as const, parentId: "b", agentName: "docs-worker" },
  ];
  const view = new SessionsView(new SessionsController({ version: 1, sessions }), () => {});

  assert.doesNotMatch(fleetText(view.render(120)), /api-worker|docs-worker/);
  view.handleInput("\u001b[1;2C");
  assert.match(fleetText(view.render(120)), /api-worker/);
  assert.match(fleetText(view.render(120)), /docs-worker/);

  view.handleInput("\u001b[1;2D");
  assert.doesNotMatch(fleetText(view.render(120)), /api-worker|docs-worker/);
});

test("shift arrows expand and collapse all board trees", () => {
  const sessions = [
    { ...session("a", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } },
    { ...session("a-child", "api"), kind: "subagent" as const, parentId: "a", agentName: "api-worker" },
    { ...session("b", "docs"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } },
    { ...session("b-child", "docs"), kind: "subagent" as const, parentId: "b", agentName: "docs-worker" },
  ];
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {});

  view.handleInput("S");
  view.handleInput("\u001b[1;2C");
  assert.match(fleetText(view.render(120)), /api-worker/);
  assert.match(fleetText(view.render(120)), /docs-worker/);

  controller.selectSession("b-child");
  view.render(120);
  view.handleInput("\u001b[1;2D");
  assert.equal(controller.snapshot().selectedId, "b");
  assert.doesNotMatch(fleetText(view.render(120)), /api-worker|docs-worker/);
});

test("Space remains configurable outside board mode but is reserved for board disclosure", async () => {
  let calls = 0;
  const parent = { ...{ ...session("parent", "api"), piSessionId: "pi-parent", interaction: { version: 1 as const, instanceId: "instance" } }, workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [parent, child] }), () => {}, {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    dashboardShortcuts: [{ key: " ", send: "ping" }],
    runDashboardShortcut: () => { calls += 1; },
  });
  await view.refreshInteraction();

  view.handleInput(" ");
  assert.equal(calls, 1);
  await new Promise(done => setImmediate(done));
  view.handleInput("S");
  view.handleInput(" ");
  assert.equal(calls, 1);
  assert.match(fleetText(view.render(120)), /api[\s\S]*worker/);
});

test("board filters reveal collapsed child matches without persisting expansion", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker-special" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("S");
  view.handleInput("/");
  for (const char of "worker-special") view.handleInput(char);
  view.handleInput("\r");
  assert.match(fleetText(view.render(120)), /api[\s\S]*worker-special/);
  view.handleInput(" ");
  assert.doesNotMatch(fleetText(view.render(120)), /worker-special/);
  view.handleInput("\u001b[C");
  assert.match(fleetText(view.render(120)), /worker-special/);
  view.handleInput("\u001b[1;2D");
  assert.doesNotMatch(fleetText(view.render(120)), /worker-special/);

  view.handleInput("\u001b");
  assert.match(fleetText(view.render(120)), /api/);
  assert.doesNotMatch(fleetText(view.render(120)), /worker-special/);
});

test("an empty board filter draft keeps collapsed navigation and rendering aligned", () => {
  const parent = { ...session("parent", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } };
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [parent, child] }), () => {});

  view.handleInput("S");
  view.handleInput("/");

  const text = fleetText(view.render(120));
  assert.match(text, /api/);
  assert.doesNotMatch(text, /worker/);
});

test("view state saves preserve onboarding and release cue fields", () => {
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: {
      grouping: "project",
      collapsedSections: ["archived"],
      cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "api" },
      dismissedReleaseCueId: "older-cue",
    },
    saveViewState: (state) => { saved.push(state); },
  });

  view.handleInput("S");

  assert.deepEqual(saved.at(-1), {
    grouping: "stage",
    collapsedSections: ["archived"],
    cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "api" },
    dismissedReleaseCueId: "older-cue",
  });
});

test("existing-user release cue is target-safe and dismisses without changing session selection", () => {
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), { ...session("work", "work"), status: "running", lastActivityAt: 1 }] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project" },
    saveViewState: (state) => { saved.push(state); },
  });

  assert.match(stripAnsi(view.render(100).join("\n")), /NEW DAILY LOOP/);
  const selectedId = controller.snapshot().selectedId;
  view.handleInput("k"); // WORKING header
  view.handleInput("k"); // release cue
  assert.equal(controller.snapshot().selectedId, selectedId);
  assert.match(stripAnsi(view.render(100).join("\n")), /▌ NEW DAILY LOOP/);
  view.handleInput("\r");

  assert.equal(controller.snapshot().selectedId, selectedId);
  assert.equal(saved.at(-1)?.dismissedReleaseCueId, "cockpit-inbox-loop-v1");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /NEW DAILY LOOP/);
});

test("release cue double-click dismisses the exact synthetic row", () => {
  let now = 100;
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    initialViewState: { grouping: "project" },
    saveViewState: (state) => { saved.push(state); },
    now: () => now,
  });
  let rendered = view.render(100);
  const cueRow = rendered.findIndex((line) => stripAnsi(line).includes("NEW DAILY LOOP"));
  assert.notEqual(cueRow, -1);
  view.handleInput(mousePressAtLine(cueRow));
  now += 50;
  rendered = view.render(100);
  view.handleInput(mousePressAtLine(rendered.findIndex((line) => stripAnsi(line).includes("NEW DAILY LOOP"))));
  assert.equal(saved.at(-1)?.dismissedReleaseCueId, "cockpit-inbox-loop-v1");
});

test("v inside filter mode edits the filter instead of toggling views", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("/");
  view.handleInput("v");

  assert.equal(controller.snapshot().filter, "v");
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /^(?:pi hub {2})?WORKFLOW\s/m);
});

test("stage grouping snaps selection to the first eligible Active row", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("bk", "backlogged"), bucket: "backlog", bucketChangedAt: 1 },
    { ...session("a", "api"), workflow: { ...VIEW_WORKFLOW, activeIndex: 1 } },
  ] });
  const view = new SessionsView(controller, () => {});
  controller.selectSession("bk");

  view.handleInput("S");
  assert.equal(controller.snapshot().selectedId, "a");
});

test("board empty state blocks pin actions on hidden non-Active selections", () => {
  const pinned: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("plain", "plain"), bucket: "backlog", bucketChangedAt: 1 }] });
  const view = new SessionsView(controller, () => {}, {
    pinSidePane: (sessionId) => { pinned.push(sessionId); return { kind: "pinned", session: `pi-agent-hub-${sessionId}`, slot: 1 }; },
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("S");
  view.handleInput("P");
  assert.deepEqual(pinned, []);
  assert.match(stripAnsi(view.render(80).join("\n")), /No Active sessions/);
  view.handleInput("S");
  view.handleInput("P");
  assert.deepEqual(pinned, ["plain"]);
});

test("the empty board keeps footer keys tappable beside a message", () => {
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("plain", "plain"), bucket: "backlog", bucketChangedAt: 1 }] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 20, now: () => 0 });
  view.handleInput("S");
  view.handleInput("]");
  const lines = view.render(80).map(stripAnsi);
  const row = lines.findIndex((line) => /no visible requests/.test(line));
  assert.match(lines[row] ?? "", /^ no visible requests\s+\] Next request/);
  assert.equal(lines.filter((line) => /no visible requests/.test(line)).length, 1);
  view.handleInput(mousePressAtLine(row, lines[row]!.indexOf("? ") + 1));
  assert.match(stripAnsi(view.render(80).join("\n")), /Session actions/);
});

test("a long message beside the 50-column pin sidebar keeps a tappable key", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    terminalRows: () => 20, now: () => 0,
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.setRefreshFailure("tmux list-sessions failed: server not responding because of a long reason");
  const lines = view.render(50);
  const footer = stripAnsi(lines.at(-1) ?? "");
  assert.match(footer, /^ Refresh failed/);
  assert.doesNotMatch(footer, /Slot/);
  assert.match(footer, /x/);
});

test("named pin presence updates rendering without registry mutation", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  let state = { slots: [undefined, undefined, undefined, undefined] as (string | undefined)[], capacity: 2, constrained: false, splitPercent: 50, activeSessionId: undefined as string | undefined };
  const view = new SessionsView(controller, () => {}, { sidePaneState: () => state });
  const before = controller.snapshot().registry;
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /[▢▣]/);
  state = { ...state, slots: ["docs", "api", undefined, undefined], activeSessionId: "api" };
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.match(rendered, /2 pinned/);
  // Pin rows name the group beside the title.
  assert.match(rendered, /○ ▣2 api +default/);
  assert.match(rendered, /○ ▢1 docs +default/);
  assert.strictEqual(controller.snapshot().registry, before);
});

test("number keys assign exact slots and Alt+number focuses occupied slots", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  controller.selectSession("docs");
  const view = new SessionsView(controller, () => {}, {
    assignSidePaneSlot: (id, slot) => { events.push(`assign:${id}:${slot}`); return { kind: "pinned", session: `pi-agent-hub-${id}`, slot }; },
    focusSidePaneSlot: (slot) => { events.push(`focus:${slot}`); return { kind: "focused" }; },
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], capacity: 4, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("4");
  view.handleInput("\u001b1");
  assert.deepEqual(events, ["assign:docs:4", "focus:1"]);
});

test("occupied slot refusal names its occupant and does not retarget", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "API"), session("docs", "Docs")] });
  controller.selectSession("docs");
  const view = new SessionsView(controller, () => {}, {
    assignSidePaneSlot: () => ({ kind: "occupied", slot: 1, session: "pi-agent-hub-api" }),
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], capacity: 4, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("1");
  assert.match(stripAnsi(view.render(100).join("\n")), /Slot 1 contains API; close it first/);
});

test("P pins or focuses exact selected identity and x closes only that selected pin", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  let pinned = ["api"];
  const view = new SessionsView(controller, () => {}, {
    pinSidePane: (id) => { events.push(`pin:${id}`); return { kind: pinned.includes(id) ? "focused" : "pinned", session: `pi-agent-hub-${id}`, slot: 1 }; },
    closeSidePane: (id) => { events.push(`close:${id}`); return { kind: "closed" }; },
    sidePaneState: () => ({ slots: [...pinned, undefined, undefined], activeSessionId: "api", capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("P");
  view.handleInput("x");
  controller.move(1);
  view.handleInput("x");
  pinned = ["api", "docs"];
  view.handleInput("x");
  assert.deepEqual(events, ["pin:api", "close:api", "close:docs"]);
});

test("slot badges preserve holes and focused identity", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "API"), session("docs", "Docs")] });
  const view = new SessionsView(controller, () => {}, {
    sidePaneState: () => ({ slots: ["api", undefined, "docs", undefined], activeSessionId: "docs", capacity: 4, constrained: false, splitPercent: 50 }),
  });
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.match(rendered, /▢1 API/);
  assert.match(rendered, /▣3 Docs/);
});

test("canonical Alt+Arrow intents move spatially and Ctrl+Q returns", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    focusSidePaneDirection: (direction) => { events.push(direction); return { kind: "focused" }; },
    returnToCockpit: () => { events.push("return"); return { kind: "focused" }; },
  });
  for (const sequence of ["\u001b[1;3D", "\u001b[1;3C", "\u001b[1;3A", "\u001b[1;3B", "\u001bq", "\u0011"]) view.handleInput(sequence);
  assert.deepEqual(events, ["left", "right", "return"]);
});

test("pin mode Enter opens directly below 120 instead of opening the full workspace", () => {
  const opened: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { opened.push(tmuxSession); },
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], activeSessionId: "api", capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.render(60);
  view.handleInput("\r");
  assert.deepEqual(opened, ["pi-agent-hub-api"]);
  assert.doesNotMatch(stripAnsi(view.render(60).join("\n")), /SELECTED SESSION/);
});

test("pinning from the narrow workspace returns input to fleet navigation", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  let pinned: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    pinSidePane: (id) => { pinned = [id]; return { kind: "pinned", session: `pi-agent-hub-${id}`, slot: 1 }; },
    sidePaneState: () => ({ slots: [...pinned, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.render(60);
  view.handleInput("\r");
  view.handleInput("P");
  view.handleInput("j");
  assert.equal(controller.snapshot().selectedId, "docs");
});

test("plus and minus resize through the catalog only when two pins are available", () => {
  const deltas: number[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    resizeSidePane: (delta) => { deltas.push(delta); return { kind: "resized", splitPercent: delta > 0 ? 60 : 50 }; },
    sidePaneState: () => ({ slots: ["api", "docs", undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("+");
  view.handleInput("-");
  assert.deepEqual(deltas, [1, -1]);
});

test("F and 1 are reserved while o remains available for configured sends", async () => {
  const sent: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [readySession("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    dashboardShortcuts: ["1", "F", "o"].map((key) => ({ key, send: `send-${key}` })),
    runDashboardShortcut: (_id, shortcut) => { sent.push(shortcut.send); },
  });
  await view.refreshInteraction();
  for (const key of ["1", "F", "o"]) view.handleInput(key);
  assert.deepEqual(sent, ["send-o"]);
});

test("pin commands block stopped and error sessions but allow live subagents", () => {
  const pinned: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("stopped", "stopped"), status: "stopped" },
    { ...session("error", "error"), status: "error" },
    session("parent", "parent"),
    { ...session("child", "child"), kind: "subagent" as const, parentId: "parent", agentName: "scout" },
  ] });
  const view = new SessionsView(controller, () => {}, {
    pinSidePane: (id) => { pinned.push(id); return { kind: "pinned", session: `pi-agent-hub-${id}`, slot: 1 }; },
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.revealSession("stopped");
  view.handleInput("P");
  view.revealSession("error");
  view.handleInput("P");
  view.revealSession("child");
  view.handleInput("P");
  assert.deepEqual(pinned, ["child"]);
});

test("pin commands surface capacity and tmux transport failures", async () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  let fail = false;
  const view = new SessionsView(controller, () => {}, {
    pinSidePane: async () => {
      if (fail) throw new Error("side pane needs tmux — run pi-hub");
      return { kind: "capacity", capacity: 0, pins: 0 };
    },
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
  });
  view.handleInput("P");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(stripAnsi(view.render(100).join("\n")), /pinning needs 100 columns/);
  fail = true;
  view.handleInput("P");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(stripAnsi(view.render(100).join("\n")), /side pane needs tmux/);
});

function mousePressAtLine(lineIndex: number, x = 22): string {
  return `\u001b[<0;${x};${lineIndex + 1}M`;
}

function mouseReleaseAtLine(lineIndex: number, x = 22): string {
  return `\u001b[<0;${x};${lineIndex + 1}m`;
}

function rowIndexFor(rendered: string[], title: string): number {
  const escapedTitle = title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titleRow = new RegExp(`(?:[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏?!✓]|◐|○|×|-) (?:[▢▣]\\d+ )?(?:\\[[^\\]]+\\] )?${escapedTitle}(?:\\s|$)`);
  // At 100+ the selected card's pane repeats the title to the right of a `│`; prefer the roster's own row.
  const rosterMatch = (line: string) => {
    const match = titleRow.exec(stripAnsi(line));
    return match !== null && !stripAnsi(line).slice(0, match.index).includes("│");
  };
  const roster = rendered.findIndex(rosterMatch);
  const index = roster >= 0 ? roster : rendered.findIndex((line) => titleRow.test(stripAnsi(line)));
  assert.notEqual(index, -1, `missing rendered row for ${title}`);
  return index;
}

const METER_GLYPHS: Record<string, string> = { "FOR YOU": "●", HEALTH: "×", NEW: "◉", WORKING: "◐", RESTING: "·", ARCHIVED: "·" };

/** The fleet meter group for a tier label such as "WORKING 1"; RESTING and ARCHIVED share a glyph, in that order. */
function tierChipPosition(rendered: string[], label: string): { row: number; x: number } {
  const row = rendered.findIndex(line => /^(?:pi hub {2})?FLEET/.test(stripAnsi(line)));
  const header = stripAnsi(rendered[row] ?? "");
  const name = label.replace(/ \d+$/u, "");
  const glyph = METER_GLYPHS[name]!;
  const meter = /FLEET +(.*?) {2}[\d/]+ sessions?/u.exec(header);
  assert.ok(meter, `missing fleet meter in ${header}`);
  const start = header.indexOf(meter[1]!, meter.index);
  const groups = [...meter[1]!.matchAll(/\S+/gu)].filter(group => group[0].startsWith(glyph));
  const group = name === "ARCHIVED" ? groups.at(-1) : groups[0];
  assert.ok(group, `missing header chip ${label}`);
  return { row, x: start + group.index! + 1 };
}

test("tier chip mouse click selects each exact first owner and reveals collapsed tiers", () => {
  const needs = { ...session("needs", "needs"), status: "waiting" as const, context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } } };
  const active = { ...session("active", "active"), status: "running" as const };
  const archived = { ...session("archived", "archived"), status: "stopped" as const, bucket: "archived" as const, bucketChangedAt: 1 };
  const health = { ...session("health", "health"), status: "error" as const };
  const quiet = session("quiet", "quiet");
  const fresh = { ...session("fresh", "fresh"), unopened: true as const };
  const controller = new SessionsController({ version: 1, sessions: [needs, health, fresh, active, quiet, archived] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", collapsedSections: ["archived"] },
    saveViewState: (state) => { saved.push(state); },
  });

  for (const [label, id] of [["WORKING 1", "active"], ["HEALTH 1", "health"], ["NEW 1", "fresh"], ["RESTING 1", "quiet"], ["FOR YOU 1", "needs"], ["ARCHIVED 1", "archived"]]) {
    const { row, x } = tierChipPosition(view.render(160), label!);
    view.handleInput(mousePressAtLine(row, x));
    assert.equal(controller.selected()?.id, id);
  }
  assert.equal(controller.snapshot().sessions.find((row) => row.id === "fresh")?.unopened, true);
  assert.deepEqual(saved.at(-1), { grouping: "project" });
});

test("header chip, separator and fleet hit maps do not overlap", () => {
  const needs = { ...session("needs", "needs"), status: "waiting" as const, context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } } };
  const active = { ...session("active", "active"), status: "running" as const };
  const controller = new SessionsController({ version: 1, sessions: [needs, active] });
  const view = new SessionsView(controller, () => {});
  const rendered = view.render(100);
  const activeRow = rowIndexFor(rendered, "active");

  const { row, x } = tierChipPosition(rendered, "WORKING 1");
  // The gap before a meter group belongs to no chip.
  view.handleInput(mousePressAtLine(row, x - 1));
  assert.equal(controller.selected()?.id, "needs");
  view.handleInput(mouseReleaseAtLine(row, x));
  assert.equal(controller.selected()?.id, "needs");
  view.handleInput(mousePressAtLine(row, x));
  assert.equal(controller.selected()?.id, "active");
  view.handleInput(mousePressAtLine(activeRow, 1));
  assert.equal(controller.selected()?.id, "active");
});

test("workspace actions ignore the terminal outer border", () => {
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(120);
  const openRow = rendered.findIndex((line) => stripAnsi(line).includes("Enter Open"));
  assert.notEqual(openRow, -1);

  view.handleInput(mousePressAtLine(openRow, 120));

  assert.deepEqual(switched, []);
});

test("tier chips reach an orphan subagent presentation owner", () => {
  const quiet = session("quiet", "quiet");
  const orphan = { ...session("orphan", "orphan"), status: "running" as const, kind: "subagent" as const, parentId: "missing", agentName: "scout", taskPreview: "Inspect orphan" };
  const controller = new SessionsController({ version: 1, sessions: [quiet, orphan] });
  const view = new SessionsView(controller, () => {});
  const rendered = view.render(100);
  const { row, x } = tierChipPosition(rendered, "WORKING 1");

  view.handleInput(mousePressAtLine(row, x));

  assert.equal(controller.selected()?.id, "orphan");
});

test("tier chip clicks reveal filtered folds without changing saved disclosure", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("active", "match active"), status: "running" as const }, session("quiet", "match quiet"),
  ] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", collapsedSections: ["active"] },
    saveViewState: state => { saved.push(state); },
  });
  controller.setFilter("match");
  view.render(120);
  view.handleInput("k"); // WORKING header
  view.handleInput("\r"); // Collapse filtered WORKING only.
  assert.doesNotMatch(fleetText(view.render(120)), /match active/);
  const { row, x } = tierChipPosition(view.render(120), "WORKING 1");
  view.handleInput(mousePressAtLine(row, x));
  assert.equal(controller.selected()?.id, "active");
  assert.match(fleetText(view.render(120)), /match active/);
  assert.ok(saved.every(state => JSON.stringify(state.collapsedSections) === JSON.stringify(["active"])));
  controller.setFilter("");
  assert.doesNotMatch(fleetText(view.render(120)), /match active/);
});

test("summary text outside Status and hidden chip coordinates never select or open", () => {
  for (const mode of ["board", "repo", "pin"] as const) {
    const controller = new SessionsController({ version: 1, sessions: [session("quiet", "quiet"), { ...session("active", "active"), status: "running" as const }] });
    const opened: string[] = [];
    const view = new SessionsView(controller, () => {}, {
      initialViewState: { grouping: mode === "board" ? "stage" : "project", fleetGrouping: mode === "repo" ? "repo" : "status" },
      switchInsideTmux: target => { opened.push(target); },
      ...(mode === "pin" ? { sidePaneState: () => ({ slots: ["active"], capacity: 2, constrained: false, splitPercent: 50 }) } : {}),
    });
    const rendered = view.render(160);
    const selected = controller.selected()?.id;
    // The summary row is the header band: no column of it is a chip, a row, or the side pane's card.
    for (let x = 2; x < 160; x += 1) view.handleInput(mousePressAtLine(0, x));
    assert.equal(controller.selected()?.id, selected, mode);
    assert.deepEqual(opened, [], mode);
    assert.match(stripAnsi(rendered[0]!), /sessions/);
  }
});

test("phone chip targets use the frameless summary row and disappear after resizing", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("quiet", "quiet"), { ...session("active", "active"), status: "running" as const }] });
  const view = new SessionsView(controller, () => {});
  const rendered = view.render(60);
  const { row, x } = tierChipPosition(rendered, "RESTING 1");
  assert.equal(row, 0);
  view.handleInput(mousePressAtLine(row, x));
  assert.equal(controller.selected()?.id, "quiet");
  view.render(30);
  view.handleInput(mousePressAtLine(row, x));
  assert.equal(controller.selected()?.id, "quiet");
});

test("filter bar is inert and filtered mouse rows still select exact sessions", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "auth api"), session("docs", "auth docs")] });
  const opened: string[] = [];
  const view = new SessionsView(controller, () => {}, { attachOutsideTmux: target => { opened.push(target); } });
  view.handleInput("/");
  for (const char of "auth") view.handleInput(char);
  view.handleInput("\r");
  const lines = view.render(120);
  const selected = controller.snapshot().selectedId;
  view.handleInput(mousePressAtLine(lines.findIndex(line => stripAnsi(line).includes("FILTERED"))));
  assert.equal(controller.snapshot().selectedId, selected);
  assert.deepEqual(opened, []);
  view.handleInput(mousePressAtLine(rowIndexFor(lines, "auth docs")));
  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(opened, []);
  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
  assert.equal(controller.snapshot().selectedId, "docs");
});

test("Enter on a red subagent with live tmux attaches instead of restarting", () => {
  const now = 100_000;
  const parent = session("parent", "parent");
  const base = { ...session("child", "child"), kind: "subagent" as const, parentId: "parent", status: "error" as const };
  const child = {
    ...base,
    statusEvidence: computeStatus({
      session: base,
      tmux: { presence: "present" },
      heartbeat: { managedSessionId: base.id, cwd: base.cwd, state: "error", stateSince: now - 3_000, updatedAt: now - 1_000, message: "model failed" },
      now,
    }).evidence,
  };
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    switchInsideTmux: (tmuxSession) => { events.push(`open:${tmuxSession}`); },
    restart: (id) => { events.push(`restart:${id}`); },
  });

  view.revealSession("child");
  view.handleInput("\r");

  assert.deepEqual(events, [`open:${child.tmuxSession}`]);
});

test("single mouse click selects without opening", () => {
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(100);

  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "docs")));

  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(switched, []);
});

test("card continuation rows select and double-click open the live session", () => {
  const switched: string[] = [];
  let now = 100;
  const rich = (id: string, title: string) => ({
    ...session(id, title),
    status: "running" as const,
    workflow: { ...VIEW_WORKFLOW, activeIndex: 1, ticketId: `${id}-001`, lens: { doing: "Working" } },
    context: { version: 1 as const, updatedAt: 1, ticket: { id: `${id}-001`, subtitle: `${title} subtitle` } },
  });
  const controller = new SessionsController({ version: 1, sessions: [rich("api", "api"), rich("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    attachOutsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  view.handleInput("v");
  const rendered = view.render(100);
  const continuationIndex = rowIndexFor(rendered, "docs") + 1;
  assert.match(stripAnsi(rendered[continuationIndex] ?? ""), /Working/);

  view.handleInput(mousePressAtLine(continuationIndex));
  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(switched, []);

  now = 300;
  view.handleInput(mousePressAtLine(continuationIndex));
  assert.deepEqual(switched, ["pi-agent-hub-docs"]);
});

test("double-click opens the live session at narrow widths", () => {
  const switched: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    attachOutsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(100);
  const docsClick = mousePressAtLine(rowIndexFor(rendered, "docs"));

  view.handleInput(docsClick);
  view.handleInput(mouseReleaseAtLine(rowIndexFor(rendered, "docs")));
  now = 300;
  view.handleInput(docsClick);

  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(switched, ["pi-agent-hub-docs"]);
});

test("double-click opens the live session directly when the workspace is persistent", () => {
  const switched: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    attachOutsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(120);
  const docsClick = mousePressAtLine(rowIndexFor(rendered, "docs"));

  view.handleInput(docsClick);
  now = 300;
  view.handleInput(docsClick);

  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(switched, ["pi-agent-hub-docs"]);
});

test("persistent workspace double-click obeys the catalog availability guard", () => {
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: () => now });
  const rendered = view.render(120);
  const apiClick = mousePressAtLine(rowIndexFor(rendered, "api"));

  view.handleInput(apiClick);
  now = 300;
  view.handleInput(apiClick);

  const workspace = stripAnsi(view.render(120).join("\n"));
  assert.match(workspace, /A Archive…/);
  assert.doesNotMatch(workspace, /Enter Open in Pi/);
});

test("navigation follows the shared projection across lifecycle sections and subagents", () => {
  const parent = session("active", "active");
  const child = { ...session("child", "child"), kind: "subagent" as const, parentId: "active", agentName: "child" };
  const backlog = { ...session("backlog", "backlog"), bucket: "backlog" as const };
  const archived = { ...session("archived", "archived"), bucket: "archived" as const };
  const controller = new SessionsController({ version: 1, sessions: [parent, child, backlog, archived] });
  const view = new SessionsView(controller, () => {});

  // The default project tree is collapsed, so navigation starts on the parent.
  view.render(100);
  assert.equal(controller.snapshot().selectedId, "active");
  view.handleInput("j"); // Backlog is a normal Quiet row.
  assert.equal(controller.snapshot().selectedId, "backlog");
  view.handleInput("j"); // Archived header is the only lifecycle target.
  assert.equal(controller.snapshot().selectedId, "backlog");
  view.handleInput("j"); // archived row
  assert.equal(controller.snapshot().selectedId, "archived");
  view.handleInput("k");
  assert.equal(controller.snapshot().selectedId, "archived");

  view.handleInput("S");
  view.render(100);
  assert.equal(controller.snapshot().selectedId, "active");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\\n")), /child/);
  view.handleInput(" ");
  assert.match(stripAnsi(view.render(100).join("\\n")), /child/);
});

test("Archived collapse persists its state", () => {
  const sessions = [
    session("active", "active"),
    { ...session("backlog", "backlog"), bucket: "backlog" as const },
    { ...session("archived", "archived"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {}, { saveViewState: (state) => saved.push(state) });

  view.handleInput("j"); // backlog row
  assert.equal(controller.snapshot().selectedId, "backlog");
  view.handleInput("j"); // Archived header
  assert.match(stripAnsi(view.render(80).join("\n")), /▌── ARCHIVED/);
  view.handleInput("\r");
  const collapsed = stripAnsi(view.render(80).join("\n"));
  assert.match(collapsed, /▸─ ARCHIVED/);
  assert.doesNotMatch(collapsed, /\n.*○ \[default\] archived/);
  assert.match(collapsed, /backlog/);
  assert.deepEqual(saved.at(-1), { grouping: "project", collapsedSections: ["archived"] });
});

test("all non-attention tiers can collapse and retain counts", () => {
  const running = { ...session("running", "running"), status: "running" as const };
  const quiet = session("quiet", "quiet");
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions: [running, quiet] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", collapsedSections: ["active", "quiet"] },
    saveViewState: (state) => saved.push(state),
  });
  const collapsed = stripAnsi(view.render(80).join("\n"));
  assert.match(collapsed, /▸─ WORKING 1 /);
  assert.match(collapsed, /▸─ RESTING 1 /);
  assert.doesNotMatch(collapsed, /[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] running|○ quiet/);
  view.handleInput("\r");
  const expanded = stripAnsi(view.render(80).join("\n"));
  assert.match(expanded, /^[ ▌]── WORKING/m);
  assert.match(expanded, /[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] running/);
  assert.deepEqual(saved.at(-1), { grouping: "project", collapsedSections: ["quiet"] });
});

test("filtered tier folds are interactive and do not persist", () => {
  for (const tier of ["health", "active", "quiet", "archived"] as const) {
    const row = { ...session("match", "unique-match"),
      status: tier === "health" ? "error" as const : tier === "active" ? "running" as const : "idle" as const,
      ...(tier === "archived" ? { bucket: "archived" as const } : {}),
    };
    const saved: SessionsViewState[] = [];
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [row] }), () => {}, {
      initialViewState: { grouping: "project", collapsedSections: [tier] },
      saveViewState: (state) => saved.push(state),
    });
    view.handleInput("/");
    for (const char of "unique-match") view.handleInput(char);
    view.handleInput("\r");
    assert.match(fleetText(view.render(120)), /unique-match/);
    const tierLabel = tier === "active" ? "WORKING" : tier === "quiet" ? "RESTING" : tier.toUpperCase();
    const header = view.render(120).findIndex((line) => new RegExp(`^[ ▌][─▸]─ ${tierLabel} 1 `).test(stripAnsi(line)));
    view.handleInput(mousePressAtLine(header));
    view.handleInput("\r");
    assert.doesNotMatch(fleetText(view.render(120)), /[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏×○] (?:\[default\] )?unique-match/);
    assert.match(fleetText(view.render(120)), new RegExp(`▸─ ${tierLabel}`));
    view.handleInput("\r");
    assert.match(fleetText(view.render(120)), /[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏×○] (?:\[default\] )?unique-match/);
    assert.deepEqual(saved.at(-1)?.collapsedSections, [tier]);
    view.handleInput("\u001b");
    assert.doesNotMatch(fleetText(view.render(120)), /[●⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏×○] (?:\[default\] )?unique-match/);
  }
});

test("filtered fleet trees collapse and restore their unfiltered expansion", () => {
  const parent = session("parent", "api");
  const child = { ...session("child", "other"), kind: "subagent" as const, parentId: "parent", agentName: "worker-special" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {});
  view.handleInput("\u001b[C");
  view.handleInput("/");
  for (const char of "worker-special") view.handleInput(char);
  view.handleInput("\r");
  controller.selectSession("child");
  view.render(120);
  view.handleInput("\u001b[D");
  assert.equal(controller.snapshot().selectedId, "parent");
  assert.doesNotMatch(fleetText(view.render(120)), /worker-special/);
  view.handleInput("\u001b[1;2C");
  assert.match(fleetText(view.render(120)), /worker-special/);
  view.handleInput("\u001b[1;2D");
  assert.doesNotMatch(fleetText(view.render(120)), /worker-special/);
  view.handleInput("\u001b");
  assert.match(fleetText(view.render(120)), /worker-special/);
});

test("Archived header selection blocks session actions and Enter collapses it", () => {
  const events: string[] = [];
  const sessions = [
    session("active", "active"),
    { ...session("archived", "archived"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {}, {
    attachOutsideTmux: () => { events.push("attach"); },
    archiveSession: () => { events.push("archive"); },
  });
  view.render(60);
  view.handleInput("j"); // Archived header
  view.handleInput("i");
  assert.doesNotMatch(stripAnsi(view.render(60).join("\n")), /why this status/);
  assert.match(stripAnsi(view.render(60).join("\n")), /select a session to show status evidence/);
  for (const key of ["A", "J", "\r"]) view.handleInput(key);
  assert.deepEqual(events, []);
  assert.match(stripAnsi(view.render(80).join("\n")), /▸─ ARCHIVED/);
});

test("archive disclosure toggles with keyboard and blocks stale session actions", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: archived });
  const view = new SessionsView(controller, () => {}, {
    archiveSession: (id) => { events.push(`archive:${id}`); },
    pinSidePane: (id) => { events.push(`pin:${id}`); return { kind: "pinned", session: `pi-agent-hub-${id}`, slot: 1 }; },
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
    restart: (id) => { events.push(`restart:${id}`); },
  });

  for (let index = 0; index < 5; index += 1) view.handleInput("j");
  assert.match(stripAnsi(view.render(80).join("\n")), /… 2 older archived/);

  for (const key of ["A", "J", "P", "r"]) view.handleInput(key);
  assert.deepEqual(events, []);

  view.handleInput("\r");
  assert.match(stripAnsi(view.render(80).join("\n")), /⌃ show fewer/);
  assert.match(stripAnsi(view.render(80).join("\n")), /archive-6/);

  view.handleInput("\r");
  assert.match(stripAnsi(view.render(80).join("\n")), /… 2 older archived/);
  assert.doesNotMatch(stripAnsi(view.render(80).join("\n")), /archive-6/);
});

test("every session-dependent route is inert while archive disclosure is selected", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const keys = ["x", "+", "-", "P", "N", "f", "g", "G", "s", "m", "w", "a", "A", "B", "U", "C", "d", "r", "R", "p", "J"];

  for (const key of keys) {
    const events: string[] = [];
    const view = new SessionsView(new SessionsController({ version: 1, sessions: archived }), () => {}, {
      dashboardShortcuts: [{ key: "x", send: "status" }],
      runDashboardShortcut: () => { events.push("shortcut"); },
      syncPiName: () => { events.push("sync"); return { status: "unavailable" }; },
      skills: () => { events.push("skills"); return []; },
      mcpServers: () => { events.push("mcp"); return []; },
      acknowledge: () => { events.push("acknowledge"); },
      archiveSession: () => { events.push("archive"); },
      backlogSession: () => { events.push("backlog"); },
      restoreSession: () => { events.push("restore"); },
      pinSidePane: () => { events.push("pin"); return { kind: "pinned", session: "pi-agent-hub-archive", slot: 1 }; },
      closeSidePane: () => { events.push("close-pin"); return { kind: "closed" }; },
      resizeSidePane: () => { events.push("resize"); return { kind: "resized", splitPercent: 50 }; },
      sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50 }),
    });
    for (let index = 0; index < 5; index += 1) view.handleInput("j");

    view.handleInput(key);

    assert.deepEqual(events, [], `key ${key} reached a stale session action`);
    assert.match(stripAnsi(view.render(80).join("\n")), /older archived|show fewer/, `key ${key} left disclosure mode`);
  }
});

test("global new-session action remains available on archive disclosure", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const view = new SessionsView(new SessionsController({ version: 1, sessions: archived }), () => {});
  for (let index = 0; index < 5; index += 1) view.handleInput("j");

  view.handleInput("n");

  assert.match(stripAnsi(view.render(80).join("\n")), /New session/);
});

test("archive disclosure toggles on double-click without opening a session", () => {
  let now = 100;
  const switched: string[] = [];
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const view = new SessionsView(new SessionsController({ version: 1, sessions: archived }), () => {}, {
    now: () => now,
    switchInsideTmux: (id) => { switched.push(id); },
  });
  const rendered = view.render(80);
  const disclosureLine = rendered.findIndex((line) => stripAnsi(line).includes("older archived"));
  assert.notEqual(disclosureLine, -1);
  const click = mousePressAtLine(disclosureLine);

  view.handleInput(click);
  now = 200;
  view.handleInput(click);

  assert.match(stripAnsi(view.render(80).join("\n")), /⌃ show fewer/);
  assert.deepEqual(switched, []);
});

test("archive filter reveals hidden matches and clearing restores collapse", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const controller = new SessionsController({ version: 1, sessions: archived });
  const view = new SessionsView(controller, () => {});

  view.handleInput("/");
  for (const character of "archive-6") view.handleInput(character);
  view.handleInput("\r");
  assert.match(stripAnsi(view.render(80).join("\n")), /archive-6/);

  view.handleInput("\u001b");
  const restored = stripAnsi(view.render(80).join("\n"));
  assert.match(restored, /… 2 older archived/);
  assert.doesNotMatch(restored, /archive-6/);
  assert.notEqual(controller.snapshot().selectedId, "archive-6");
});

test("archive disclosure selection repairs when pruning removes the toggle", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const controller = new SessionsController({ version: 1, sessions: archived });
  const view = new SessionsView(controller, () => {});
  for (let index = 0; index < 5; index += 1) view.handleInput("j");

  controller.snapshot().registry.sessions.splice(5, 2);
  const rendered = stripAnsi(view.render(80).join("\n"));

  assert.doesNotMatch(rendered, /older archived|show fewer/);
  assert.ok(controller.snapshot().selectedId);
});

test("double-click restarts a stopped session at narrow widths", () => {
  const restarted: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), status: "stopped" }] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    restart: (sessionId) => { restarted.push(sessionId); },
  });
  const rendered = view.render(100);
  const click = mousePressAtLine(rowIndexFor(rendered, "api"));

  view.handleInput(click);
  assert.deepEqual(restarted, []);
  now = 300;
  view.handleInput(click);

  assert.deepEqual(restarted, ["api"]);
});

test("double-click expires and is cancelled by keyboard input", () => {
  const switched: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(100);
  const docsClick = mousePressAtLine(rowIndexFor(rendered, "docs"));

  view.handleInput(docsClick);
  now = 600;
  view.handleInput(docsClick);
  now = 700;
  view.handleInput("j");
  view.handleInput(docsClick);

  assert.deepEqual(switched, []);
});

test("clicking a different row starts a new double-click sequence", () => {
  const switched: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(100);

  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "api")));
  now = 200;
  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "docs")));

  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(switched, []);
});

test("non-row mouse input cancels a pending double-click", () => {
  const switched: string[] = [];
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    now: () => now,
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(100);
  const docsLine = rowIndexFor(rendered, "docs");
  const headerLine = rendered.findIndex((line) => stripAnsi(line).includes("RESTING"));
  assert.notEqual(headerLine, -1, "missing cockpit tier heading");

  view.handleInput(mousePressAtLine(docsLine));
  now += 50;
  view.handleInput(mousePressAtLine(headerLine));
  now += 50;
  view.handleInput(mousePressAtLine(docsLine));
  now += 50;
  view.handleInput("\u001b[<65;5;5M");
  now += 50;
  view.handleInput(mousePressAtLine(docsLine));
  now += 50;
  view.handleInput(mousePressAtLine(docsLine, 150));
  now += 50;
  view.handleInput(mousePressAtLine(docsLine));

  assert.deepEqual(switched, []);
});

test("mouse section headers block stale actions and session rows restore exact workspace targets", () => {
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(120);
  const before = controller.snapshot().selectedId;

  const headerIndex = rendered.findIndex((line) => /^ ── RESTING 2 /.test(stripAnsi(line)));
  const openIndex = rendered.findIndex((line) => /Enter Open in Pi/.test(stripAnsi(line)));
  const openColumn = stripAnsi(rendered[openIndex]!).indexOf("Enter Open in Pi") + 1;
  assert.notEqual(headerIndex, -1, "missing cockpit tier heading");
  assert.notEqual(openIndex, -1, "missing card Open action");
  view.handleInput(mousePressAtLine(headerIndex));
  assert.equal(controller.snapshot().selectedId, before);
  assert.deepEqual(switched, []);
  view.handleInput(mousePressAtLine(openIndex, openColumn));
  assert.deepEqual(switched, []);

  const sectionSelected = view.render(120);
  view.handleInput(mousePressAtLine(rowIndexFor(sectionSelected, "api")));
  const sessionSelected = view.render(120);
  const currentOpenIndex = sessionSelected.findIndex((line) => /Enter Open in Pi/.test(stripAnsi(line)));
  view.handleInput(mousePressAtLine(currentOpenIndex, stripAnsi(sessionSelected[currentOpenIndex]!).indexOf("Enter Open in Pi") + 1));
  assert.deepEqual(switched, ["pi-agent-hub-api"]);
});

test("workspace More commands click opens the palette and stale action IDs stay inert", () => {
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const rendered = view.render(120);
  const openIndex = rendered.findIndex((line) => /Enter Open in Pi/.test(stripAnsi(line)));
  const openColumn = stripAnsi(rendered[openIndex]!).indexOf("Enter Open in Pi") + 1;
  const actionsIndex = rendered.findIndex((line) => /: All actions/.test(stripAnsi(line)));
  assert.notEqual(openIndex, -1);
  assert.notEqual(actionsIndex, -1);

  controller.selectSession("docs");
  view.handleInput(mousePressAtLine(openIndex, openColumn));
  assert.deepEqual(switched, []);
  assert.match(stripAnsi(view.render(120).join("\n")), /command target changed and is no longer available/);

  const current = view.render(120);
  const currentActions = current.findIndex((line) => /: All actions/.test(stripAnsi(line)));
  view.handleInput(mousePressAtLine(currentActions, stripAnsi(current[currentActions]!).indexOf(": All actions") + 1));
  assert.match(stripAnsi(view.render(120).join("\n")), /ACTIONS/);
});

test("mouse sequences are consumed while rename form is open", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { renameSession: () => {} });
  view.render(100);
  view.handleInput("R");
  view.handleInput("\u001b[<0;3;4M");
  view.handleInput("\u001b[<0;3;4m");

  assert.equal(controller.snapshot().selectedId, "api");
  assert.match(stripAnsi(view.render(100).join("\n")), /Rename session/);
});

test("mouse press only dismisses restart choices and wheel is ignored", () => {
  const opened: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (sessionId) => { opened.push(sessionId); },
    restart: () => {},
  });
  const rendered = view.render(100);

  view.handleInput("r");
  view.handleInput("\u001b[<65;5;5M");
  assert.equal(controller.snapshot().selectedId, "api");
  assert.match(stripAnsi(view.render(100).join("\n")), /target\s+api/);

  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "docs")));
  assert.equal(controller.snapshot().selectedId, "api");
  assert.deepEqual(opened, []);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Restart api/);
});

function manyViewSessions(count: number): ManagedSession[] {
  return Array.from({ length: count }, (_, index) => session(`s${index}`, `session-${index}`));
}

test("short dashboard renders to terminal rows and clicks visible rows", () => {
  const controller = new SessionsController({ version: 1, sessions: manyViewSessions(20) });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 15 });
  const rendered = view.render(100);

  assert.equal(rendered.length, 15);
  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "session-3")));

  assert.equal(controller.snapshot().selectedId, "s3");
});

test("sidebar dashboard renders readable primary controls", () => {
  const controller = new SessionsController({ version: 1, sessions: manyViewSessions(3) });
  const view = new SessionsView(controller, () => {}, {
    terminalRows: () => 15,
    sidePaneState: () => ({ slots: ["s0", undefined, undefined, undefined], activeSessionId: "s0", capacity: 2, constrained: false, splitPercent: 50 }),
  });
  const rendered = view.render(42).map(stripAnsi);

  assert.match(rendered.at(-1) ?? "", /x Close {4}: Actions {4}\? Help/);
  assert.doesNotMatch(rendered.at(-1) ?? "", /…/);
});

test("mouse hit map follows scrolled list window", () => {
  const controller = new SessionsController({ version: 1, sessions: manyViewSessions(25) });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 15 });
  for (let i = 0; i < 15; i += 1) view.handleInput("j");
  const rendered = view.render(100);
  const visibleTarget = stripAnsi(rendered.find((line) => line.includes("session-15")) ?? "");
  assert.match(visibleTarget, /session-15/);

  view.handleInput(mousePressAtLine(rowIndexFor(rendered, "session-15")));

  assert.equal(controller.snapshot().selectedId, "s15");
});

test("mouse clicks outside the selected card remain inert in short windows", () => {
  const opened: string[] = [];
  const sessions: RuntimeSession[] = manyViewSessions(20);
  sessions[0]!.context = { version: 1, updatedAt: 1, ticket: { id: "dense-001", subtitle: "Selected card context" } };
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {}, {
    terminalRows: () => 9,
    switchInsideTmux: (sessionId) => { opened.push(sessionId); },
  });
  const rendered = view.render(100);
  // The header band's brand and mode label carry no target.
  const header = rendered.findIndex((line) => /^pi hub {2}FLEET/.test(stripAnsi(line)));
  assert.notEqual(header, -1, "missing header band");

  view.handleInput(mousePressAtLine(header));

  assert.equal(controller.snapshot().selectedId, "s0");
  assert.deepEqual(opened, []);
});

test("mouse wheel keeps selected row inside the bounded render", () => {
  const controller = new SessionsController({ version: 1, sessions: manyViewSessions(20) });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 15 });

  for (let i = 0; i < 12; i += 1) view.handleInput("\u001b[<65;5;5M");
  const rendered = view.render(100).map(stripAnsi);

  assert.equal(controller.snapshot().selectedId, "s12");
  assert.ok(rendered.some((line) => /^▌\s+○ session-12/.test(line)), rendered.join("\n"));
});

test("short help dialog scrolls with visible controls", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 12 });

  view.handleInput("?");
  const rendered = view.render(100).map(stripAnsi);

  assert.equal(rendered.length, 12);
  assert.match(rendered.at(-2) ?? "", /PgUp\/PgDn Scroll · Esc Back/);
});

test("enter triggers attach action outside tmux", () => {
  const oldTmux = process.env.TMUX;
  delete process.env.TMUX;
  try {
    let attached: string | undefined;
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, { attachOutsideTmux: (tmuxSession) => { attached = tmuxSession; } });
    view.handleInput("\r");
    assert.equal(attached, "pi-agent-hub-api");
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter inside tmux flashes switch command then restores footer without touching clipboard", () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    let now = 100;
    let switched: string | undefined;
    let copied: string | undefined;
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, {
      attachOutsideTmux: () => { throw new Error("outside attach should not run inside tmux"); },
      switchInsideTmux: (tmuxSession) => { switched = tmuxSession; },
      copy: (text) => { copied = text; },
      now: () => now,
    });

    view.render(100);
    view.handleInput("\r");

    assert.equal(switched, "pi-agent-hub-api");
    assert.equal(copied, undefined);
    assert.match(view.render(100).join("\n"), /tmux switch-client -t pi-agent-hub-api/);
    now = 1_700;
    const rendered = view.render(100).join("\n");
    assert.doesNotMatch(rendered, /tmux switch-client -t pi-agent-hub-api/);
    // The card shows `: Actions`, so the footer leaves it out.
    assert.match(stripAnsi(rendered), /\] Next request {4}p Reply {4}\? Help/);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter on waiting session marks read before switching inside tmux", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    let resolveAcknowledge: (() => void) | undefined;
    const events: string[] = [];
    const waiting = { ...session("api", "api"), status: "waiting" as const };
    const controller = new SessionsController({ version: 1, sessions: [waiting] });
    const view = new SessionsView(controller, () => {}, {
      acknowledge: () => new Promise<void>((resolve) => {
        events.push("acknowledge");
        resolveAcknowledge = resolve;
      }),
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    });

    view.handleInput("\r");

    assert.deepEqual(events, ["acknowledge"]);
    resolveAcknowledge?.();
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(events, ["acknowledge", "switch:pi-agent-hub-api"]);
    const rendered = stripAnsi(view.render(100).join("\n"));
    assert.doesNotMatch(rendered, /marking read/);
    assert.match(rendered, /tmux switch-client -t pi-agent-hub-api/);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("question Answer focuses the exact pinned session without opening another target", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const events: string[] = [];
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const controller = new SessionsController({ version: 1, sessions: [waiting, session("docs", "docs")] });
    const view = new SessionsView(controller, () => {}, {
      focusPinnedSession: async (id) => { events.push(`focus:${id}`); return { kind: "focused" }; },
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
      acknowledgeSession: (id, requestId) => { events.push(`ack:${id}:${requestId}`); },
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(events, ["focus:api"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("new-user question coaching retires only after successful focus and Ctrl+Q return", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const saved: SessionsViewState[] = [];
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [waiting] }), () => {}, {
      initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
      saveViewState: (state) => { saved.push(state); },
      focusPinnedSession: async () => ({ kind: "focused" }),
      switchInsideTmux: async () => {},
      returnToCockpit: async () => ({ kind: "focused" }),
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "awaiting-return", sessionId: "api" });

    view.handleInput("\u001bq");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.at(-1)?.cockpitOnboarding?.phase, "awaiting-return");

    view.handleInput("\u0011");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("failed question focus or handoff never starts the coaching trip", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    for (const actions of [
      { focusPinnedSession: async () => { throw new Error("focus failed"); }, switchInsideTmux: async () => {} },
      { focusPinnedSession: async () => ({ kind: "unavailable" as const }), switchInsideTmux: async () => { throw new Error("switch failed"); } },
    ]) {
      const saved: SessionsViewState[] = [];
      const view = new SessionsView(new SessionsController({ version: 1, sessions: [waiting] }), () => {}, {
        initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
        saveViewState: (state) => { saved.push(state); },
        acknowledgeSession: () => {},
        ...actions,
      });
      view.handleInput("\r");
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(saved.some((state) => state.cockpitOnboarding?.phase === "awaiting-return"), false);
    }
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("a fulfilled but unavailable handoff does not start the coaching trip", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const saved: SessionsViewState[] = [];
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [waiting] }), () => {}, {
      initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
      saveViewState: (state) => { saved.push(state); },
      focusPinnedSession: async () => ({ kind: "unavailable" }),
      acknowledgeSession: () => {},
      switchInsideTmux: async () => false,
    });
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(saved.some((state) => state.cockpitOnboarding?.phase === "awaiting-return"), false);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("coaching completes after opening any session full screen and returning, then shows the daily loop", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const saved: SessionsViewState[] = [];
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
      initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
      saveViewState: (state) => { saved.push(state); },
      switchInsideTmux: async () => {},
    });
    assert.match(stripAnsi(view.render(100).join("\n")), /GETTING STARTED/);
    assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /NEW DAILY LOOP/);

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "awaiting-return", sessionId: "api" });

    view.completeFullScreenReturn("ctrl-q");
    assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
    const after = stripAnsi(view.render(100).join("\n"));
    assert.doesNotMatch(after, /GETTING STARTED/);
    assert.match(after, /NEW DAILY LOOP/);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("coaching completes after focusing a pinned session and returning with Ctrl+Q", async () => {
  const saved: SessionsViewState[] = [];
  const waiting = { ...session("api", "api"), status: "waiting" as const,
    context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [waiting] }), () => {}, {
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
    saveViewState: (state) => { saved.push(state); },
    focusPinnedSession: async () => ({ kind: "focused" }),
    switchInsideTmux: async () => { throw new Error("full screen must not open"); },
    returnToCockpit: async () => ({ kind: "focused" }),
  });
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "awaiting-return", sessionId: "api" });
  view.handleInput("\u0011");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
});

test("a failed open leaves coaching learning", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    for (const switchInsideTmux of [async () => { throw new Error("switch failed"); }, async () => false as const]) {
      const saved: SessionsViewState[] = [];
      const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
        initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
        saveViewState: (state) => { saved.push(state); },
        switchInsideTmux,
      });
      view.handleInput("\r");
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(saved.some((state) => state.cockpitOnboarding?.phase !== "learning"), false);
      view.completeFullScreenReturn("ctrl-q");
      assert.equal(saved.some((state) => state.cockpitOnboarding?.phase === "complete"), false);
    }
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("the coaching cue's dismiss key completes coaching and the daily loop cue appears", () => {
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
    saveViewState: (state) => { saved.push(state); },
  });
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.match(rendered, /GETTING STARTED · Enter Dismiss/);
  view.handleInput("k"); // RESTING header
  view.handleInput("k"); // coaching cue
  assert.match(stripAnsi(view.render(100).join("\n")), /▌ GETTING STARTED/);
  view.handleInput("\r");
  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
  assert.equal(saved.at(-1)?.dismissedReleaseCueId, undefined);
  const after = stripAnsi(view.render(100).join("\n"));
  assert.doesNotMatch(after, /GETTING STARTED/);
  assert.match(after, /NEW DAILY LOOP/);
});

test("coaching completes after typing into the follow pane and returning", async () => {
  const saved: SessionsViewState[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
    saveViewState: (state) => { saved.push(state); },
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50, following: true }),
    focusFollow: async () => ({ kind: "focused" }),
    switchInsideTmux: async () => {},
    returnToCockpit: async () => ({ kind: "focused" }),
  });
  view.render(100);
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "awaiting-return", sessionId: "api" });
  view.handleInput("\u0011");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
});

test("full-screen Ctrl+Q receipt completes a persisted pending trip", () => {
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "api" } },
    saveViewState: (state) => { saved.push(state); },
  });

  view.completeFullScreenReturn("ctrl-q");

  assert.deepEqual(saved.at(-1)?.cockpitOnboarding, { cohort: "new", phase: "complete" });
});

test("question Answer falls back to acknowledge then open when the exact session is not pinned", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const events: string[] = [];
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const controller = new SessionsController({ version: 1, sessions: [waiting] });
    const view = new SessionsView(controller, () => {}, {
      focusPinnedSession: async (id) => { events.push(`focus:${id}`); return { kind: "unavailable" }; },
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
      acknowledgeSession: (id, requestId) => { events.push(`ack:${id}:${requestId}`); },
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(events, ["focus:api", "ack:api:question-1", "switch:pi-agent-hub-api"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("Answer revalidates question context before choosing the pin route", () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const events: string[] = [];
    const selected = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as "question" | "ready", text: "Choose release" } } };
    const controller = new SessionsController({ version: 1, sessions: [selected] });
    const view = new SessionsView(controller, () => {}, {
      focusPinnedSession: (id) => { events.push(`focus:${id}`); return { kind: "focused" }; },
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
      acknowledgeSession: (id) => { events.push(`ack:${id}`); },
    });

    selected.context.attention = { requestId: "ready-2", kind: "ready", text: "Review result" };
    view.handleInput("\r");

    assert.deepEqual(events, ["ack:api", "switch:pi-agent-hub-api"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("narrow question flow routes Answer directly to Pi", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const events: string[] = [];
    const waiting = { ...session("api", "api"), status: "idle" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const controller = new SessionsController({ version: 1, sessions: [waiting] });
    const view = new SessionsView(controller, () => {}, {
      focusPinnedSession: (id) => { events.push(`focus:${id}`); return { kind: "focused" }; },
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    });

    view.render(80);
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["focus:api"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("external rename action selects the target session and opens rename dialog", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {});

  controller.move(1);

  assert.equal(view.openRenameForTmuxSession("pi-agent-hub-api"), true);
  const rendered = stripAnsi(view.render(100).join("\n"));

  assert.equal(controller.selected()?.id, "api");
  assert.match(rendered, /Rename session/);
  assert.match(rendered, /api/);
  assert.doesNotMatch(rendered, /rename api:/);
});

test("external rename action switches back to the session after rename", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    let resolveRename: (() => void) | undefined;
    const events: string[] = [];
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, {
      renameSession: (id, title) => new Promise<void>((resolve) => {
        events.push(`rename:${id}:${title}`);
        resolveRename = resolve;
      }),
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    });

    assert.equal(view.openRenameForTmuxSession("pi-agent-hub-api"), true);
    view.handleInput(" ");
    view.handleInput("v");
    view.handleInput("2");
    view.handleInput("\r");

    assert.deepEqual(events, ["rename:api:api v2"]);
    resolveRename?.();
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(events, ["rename:api:api v2", "switch:pi-agent-hub-api"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("inside tmux switch action errors show in footer", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    let now = 100;
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, {
      switchInsideTmux: async () => { throw new Error("switch failed"); },
      now: () => now,
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    now = 2_000;

    assert.match(view.render(100).join("\n"), /switch failed: switch failed/);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter on stopped session restarts instead of switching to missing tmux session", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const stopped = { ...session("api", "api"), status: "stopped" as const };
    const restarted: string[] = [];
    const switched: string[] = [];
    const controller = new SessionsController({ version: 1, sessions: [stopped] });
    const view = new SessionsView(controller, () => {}, {
      restart: async (id) => { restarted.push(id); },
      switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(restarted, ["api"]);
    assert.deepEqual(switched, []);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter on a failed launch opens its kept pane instead of restarting", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const now = 10_000;
    const base = { ...session("api", "api"), status: "running" as const };
    const decision = computeStatus({ session: base, tmux: { presence: "present", exitStatus: 3 }, now });
    const exited = { ...base, status: decision.status, error: decision.error, statusEvidence: decision.evidence };
    const restarted: string[] = [];
    const switched: string[] = [];
    const controller = new SessionsController({ version: 1, sessions: [exited] });
    const view = new SessionsView(controller, () => {}, {
      now: () => now,
      restart: async (id) => { restarted.push(id); },
      switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(restarted, []);
    assert.deepEqual(switched, [exited.tmuxSession]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter on error session restarts instead of switching to missing tmux session", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const dead = { ...session("api", "api"), status: "error" as const };
    const restarted: string[] = [];
    const switched: string[] = [];
    const controller = new SessionsController({ version: 1, sessions: [dead] });
    const view = new SessionsView(controller, () => {}, {
      restart: async (id) => { restarted.push(id); },
      switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    });

    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));

    assert.deepEqual(restarted, ["api"]);
    assert.deepEqual(switched, []);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("enter on stopped session without restart action reports unavailable transport", () => {
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), status: "stopped" }] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("\r");

  assert.match(view.render(100).join("\n"), /restart transport unavailable/);
});

test("new form worktree row toggles with space", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0007");
  view.handleInput("\u001b[Z");

  assert.match(view.render(120).join("\n"), /▎ worktree\s+\[ \] off/);

  view.handleInput(" ");

  assert.match(view.render(120).join("\n"), /▎ worktree\s+\[x\] on/);
  assert.match(view.render(120).join("\n"), /Space Toggle/);
});

test("new form worktree toggle submits a branch without a title input", () => {
  let created: { cwd: string; group: string; worktree?: { branch: string } } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0014");
  const rendered = view.render(120).join("\n");
  assert.match(rendered, /worktree\s+\[x\] on/);
  assert.match(rendered, /branch/);
  assert.doesNotMatch(rendered, /\n│▎?\s+title\s/);
  for (let i = 0; i < "api".length; i += 1) view.handleInput("\u007f");
  for (const char of "feature/api") view.handleInput(char);
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", worktree: { branch: "feature/api" } });
});

test("new form worktree toggle can turn off without title state", () => {
  let created: { cwd: string; group: string; worktree?: { branch: string } } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0014");
  view.handleInput("\u0014");
  const rendered = view.render(120).join("\n");
  assert.match(rendered, /worktree\s+\[ \] off/);
  assert.doesNotMatch(rendered, /\n│▎?\s+title\s/);
  view.handleInput("\u0019");
  assert.deepEqual(created, { cwd: "/tmp/api", group: "api" });
});

test("new form printable a and x edit the focused field instead of activating shortcuts", () => {
  let created: { cwd: string; group: string } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0007");
  view.handleInput("x");
  view.handleInput("a");
  view.handleInput("\u0019");
  assert.deepEqual(created, { cwd: "/tmp/api", group: "apixa" });
});

test("new form preserves a user-edited group across primary cwd changes", () => {
  let created: { cwd: string; group: string } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\u0007");
  for (let i = 0; i < "api".length; i += 1) view.handleInput("\u007f");
  for (const char of "backend") view.handleInput(char);
  for (let i = 0; i < 4; i += 1) view.handleInput("\u001b[Z");
  view.handleInput("\u000e");
  view.handleInput("\u0019");
  assert.deepEqual(created, { cwd: "/tmp/web", group: "backend" });
});

test("new form worktree mode supports additional repos", () => {
  let created: unknown;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0012");
  for (const char of "/tmp/web") view.handleInput(char);
  view.handleInput("\u0014");
  for (let i = 0; i < "api".length; i += 1) view.handleInput("\u007f");
  for (const char of "feature/api") view.handleInput(char);
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web"], worktree: { branch: "feature/api" } });
});

test("new form add repo shortcut submits one additional cwd", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0012");
  assert.match(view.render(120).join("\n"), /Additional/);
  for (const char of "/tmp/web") view.handleInput(char);
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web"] });
});

test("new form add repo shortcut supports more than two additional cwds", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  for (const repo of ["/tmp/web", "/tmp/shared", "/tmp/docs"]) {
    view.handleInput("\u0012");
    for (const char of repo) view.handleInput(char);
  }
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web", "/tmp/shared", "/tmp/docs"] });
});

test("new form remove shortcut removes focused extra repo and omits blank rows", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0012");
  for (const char of "/tmp/web") view.handleInput(char);
  view.handleInput("\u0012");
  view.handleInput("\u0018");
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web"] });
});

test("new form remove shortcut is a no-op on primary repo", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  view.handleInput("\u0018");
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api" });
});

test("new form can default to selected session cwd, group, and all additional repos", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const controller = new SessionsController({
    version: 1,
    sessions: [{ ...session("api", "api"), cwd: "/repo/api", group: "backend", additionalCwds: ["/repo/web", "/repo/shared", "/repo/docs"] }],
  });
  const view = new SessionsView(controller, () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => {
      const selected = controller.selected();
      return {
        cwd: selected?.cwd ?? "/dashboard",
        group: selected?.group,
        knownCwds: ["/dashboard", "/repo/api", "/repo/web", "/repo/shared", "/repo/docs"],
        additionalCwds: selected?.additionalCwds,
      };
    },
  });
  view.handleInput("n");
  const rendered = view.render(120).join("\n");
  assert.match(rendered, /\/repo\/api/);
  assert.match(rendered, /\/repo\/web/);
  assert.match(rendered, /\/repo\/shared/);
  assert.match(rendered, /\/repo\/docs/);
  assert.match(rendered, /backend/);
  view.handleInput("\u0019");
  assert.deepEqual(created, { cwd: "/repo/api", group: "backend", additionalCwds: ["/repo/web", "/repo/shared", "/repo/docs"] });
});

test("new form per-field validation focuses first invalid field on create", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    newFormContext: () => ({ cwd: "/tmp/api" }),
  });
  view.handleInput("n");
  for (let i = 0; i < "/tmp/api".length; i += 1) view.handleInput("\u007f");
  view.handleInput("\u0019");
  const invalid = view.render(120).join("\n");
  assert.match(invalid, /New session/);
  assert.match(invalid, /Primary is required/);
  view.handleInput("\u001b");
  assert.doesNotMatch(view.render(120).join("\n"), /Primary is required/);
});

test("new form ctrl-n cycles primary cwd suggestions and updates group only", () => {
  let created: { cwd: string; group: string } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/web", "/tmp/api"] }),
  });
  view.handleInput("n");
  view.handleInput("\u000e");
  const rendered = view.render(120).join("\n");
  assert.match(rendered, /\/tmp\/web/);
  assert.match(rendered, /web/);
  view.handleInput("\u0019");
  assert.deepEqual(created, { cwd: "/tmp/web", group: "web" });
});

test("new form ctrl-n cycles cwd suggestions on extra repo fields", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\u0012");
  view.handleInput("\u000e");
  view.handleInput("\u000e");
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web"] });
});

test("new form repo picker selects primary cwd and updates group", () => {
  let created: { cwd: string; group: string } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web-client"] }),
  });
  view.handleInput("n");
  view.handleInput("\u000f");
  assert.match(view.render(120).join("\n"), /Recent repos/);
  for (const char of "client") view.handleInput(char);
  view.handleInput("\r");
  assert.match(view.render(120).join("\n"), /\/tmp\/web-client/);
  assert.match(view.render(120).join("\n"), /web-client/);
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/web-client", group: "web-client" });
});

test("new form repo picker selects extra repo without changing group", () => {
  let created: { cwd: string; group: string; additionalCwds?: string[] } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\u0012");
  view.handleInput("\u000f");
  for (const char of "web") view.handleInput(char);
  view.handleInput("\r");
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api", additionalCwds: ["/tmp/web"] });
});

test("new form repo picker escape preserves form state", () => {
  let created: { cwd: string; group: string } | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    createSession: (input) => { created = input; },
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\u000f");
  for (const char of "web") view.handleInput(char);
  view.handleInput("\u001b");
  assert.match(view.render(120).join("\n"), /New session/);
  view.handleInput("\u0019");

  assert.deepEqual(created, { cwd: "/tmp/api", group: "api" });
});

test("new form repo picker enter with no match stays open", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\u000f");
  for (const char of "zzz") view.handleInput(char);
  view.handleInput("\r");

  const rendered = view.render(120).join("\n");
  assert.match(rendered, /Recent repos/);
  assert.match(rendered, /No repos match/);
});

test("new form ctrl-o outside repo fields is a no-op", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    newFormContext: () => ({ cwd: "/tmp/api", knownCwds: ["/tmp/api", "/tmp/web"] }),
  });
  view.handleInput("n");
  view.handleInput("\t");
  view.handleInput("\u000f");

  assert.match(view.render(120).join("\n"), /New session/);
  assert.doesNotMatch(view.render(120).join("\n"), /Recent repos/);
});

/** Each read moves past the confirm arm window, as a deliberate second press would. */
function steppingClock(): () => number {
  let time = 0;
  return () => (time += CONFIRM_ARM_MS);
}

test("delete dialog cancels a confirm typed too soon after opening", () => {
  let deleted: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: () => 1_000, deleteSession: (id) => { deleted = id; } });

  view.handleInput("d");
  view.render(100);
  view.handleInput("d");

  assert.equal(deleted, undefined);
  const rendered = view.render(100).join("\n");
  assert.doesNotMatch(rendered, /Delete session/);
  assert.match(rendered, /delete cancelled/);
});

test("delete dialog cancels on any key that is not an offered choice", () => {
  for (const key of ["x", "w", "s", "D", "\r"]) {
    let deleted: string | undefined;
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, { now: steppingClock(), deleteSession: (id) => { deleted = id; } });

    view.handleInput("d");
    view.render(100);
    view.handleInput(key);
    assert.doesNotMatch(view.render(100).join("\n"), /Delete session/, JSON.stringify(key));
    // A later d only reopens the dialog; it never confirms the cancelled one.
    view.handleInput("d");
    assert.equal(deleted, undefined, JSON.stringify(key));
  }
});

test("delete dialog requires confirmation and escape cancels", () => {
  let deleted: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { deleteSession: (id) => { deleted = id; } });

  view.handleInput("d");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Delete session/);
  assert.match(rendered, /api/);
  assert.match(rendered, /▶ d Delete session/);
  view.handleInput("\u001b");
  assert.equal(deleted, undefined);
  assert.doesNotMatch(view.render(100).join("\n"), /Delete session/);
});

test("delete dialog offers subagent-only cleanup for parent sessions", () => {
  let closed: string | undefined;
  let deleted: string | undefined;
  const parent = session("api", "api");
  const child = { ...session("child", "smoke"), kind: "subagent" as const, parentId: parent.id, agentName: "smoke" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(),
    closeSubagents: (id) => { closed = id; },
    deleteSession: (id) => { deleted = id; },
  });

  view.handleInput("d");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /1 subagent/);
  assert.match(rendered, /s\s+Close subagents only/);
  assert.match(rendered, /d\s+Delete session \+ subagents/);
  view.handleInput("s");

  assert.equal(closed, "api");
  assert.equal(deleted, undefined);
  assert.doesNotMatch(view.render(100).join("\n"), /Delete session/);
});

test("delete dialog keeps full delete on d confirmation", () => {
  let closed: string | undefined;
  let deleted: string | undefined;
  const parent = session("api", "api");
  const child = { ...session("child", "smoke"), kind: "subagent" as const, parentId: parent.id, agentName: "smoke" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(),
    closeSubagents: (id) => { closed = id; },
    deleteSession: (id) => { deleted = id; },
  });

  view.handleInput("d");
  view.render(100);
  view.handleInput("d");

  assert.equal(deleted, "api");
  assert.equal(closed, undefined);
});

test("delete dialog does not offer subagent-only cleanup for selected subagent", () => {
  const parent = session("api", "api");
  const child = { ...session("child", "smoke"), kind: "subagent" as const, parentId: parent.id, agentName: "smoke" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child] });
  const view = new SessionsView(controller, () => {}, { closeSubagents: () => {}, deleteSession: () => {} });

  controller.move(1);
  view.handleInput("d");
  const rendered = view.render(100).join("\n");

  assert.match(rendered, /target\s+smoke/);
  assert.doesNotMatch(rendered, /Close subagents only/);
});

test("delete dialog distinguishes forgetting and discarding worktree sessions", () => {
  let deleted: string | undefined;
  let discarded: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{
    ...session("api", "api"),
    worktreePath: "/hub/worktrees/api/api-feature",
    worktreeRepoRoot: "/repo/api",
    worktreeBranch: "feature/api",
    worktreeBaseBranch: "main",
    worktreeOwnedByHub: true,
  }] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(),
    deleteSession: (id) => { deleted = id; },
    discardWorktree: (id) => { discarded = id; },
    finishWorktree: () => {},
  });

  view.handleInput("d");
  const rendered = view.render(100).join("\n");

  assert.match(rendered, /d\s+Forget dashboard row only/);
  assert.match(rendered, /keeps worktree and branch/);
  assert.match(rendered, /D\s+Discard worktree and branch/);
  assert.match(rendered, /w\s+Finish instead/);

  view.handleInput("d");
  assert.equal(deleted, "api");
  assert.equal(discarded, undefined);
});

test("delete dialog shift D discards worktree session", () => {
  let deleted: string | undefined;
  let discarded: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{
    ...session("api", "api"),
    worktreePath: "/hub/worktrees/api/api-feature",
    worktreeRepoRoot: "/repo/api",
    worktreeBranch: "feature/api",
    worktreeBaseBranch: "main",
    worktreeOwnedByHub: true,
  }] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(),
    deleteSession: (id) => { deleted = id; },
    discardWorktree: (id) => { discarded = id; },
  });

  view.handleInput("d");
  view.render(100);
  view.handleInput("D");

  assert.equal(deleted, undefined);
  assert.equal(discarded, "api");
  assert.doesNotMatch(view.render(100).join("\n"), /Delete session/);
});

test("delete dialog w finishes worktree session", () => {
  let deleted: string | undefined;
  let discarded: string | undefined;
  let finished: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{
    ...session("api", "api"),
    worktreePath: "/hub/worktrees/api/api-feature",
    worktreeRepoRoot: "/repo/api",
    worktreeBranch: "feature/api",
    worktreeBaseBranch: "main",
    worktreeOwnedByHub: true,
  }] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(),
    deleteSession: (id) => { deleted = id; },
    discardWorktree: (id) => { discarded = id; },
    finishWorktree: (id) => { finished = id; },
  });

  view.handleInput("d");
  view.render(100);
  view.handleInput("w");

  assert.equal(deleted, undefined);
  assert.equal(discarded, undefined);
  assert.equal(finished, "api");
  assert.doesNotMatch(view.render(100).join("\n"), /Delete session/);
});

test("finish worktree dialog confirms with second w", () => {
  let finished: string | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{
    ...session("api", "api"),
    worktreePath: "/hub/worktrees/api/api-feature",
    worktreeRepoRoot: "/repo/api",
    worktreeBranch: "feature/api",
    worktreeBaseBranch: "main",
    worktreeOwnedByHub: true,
  }] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(), finishWorktree: (id) => { finished = id; } });

  view.handleInput("w");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Finish worktree/);
  assert.match(rendered, /feature\/api → main/);
  assert.match(rendered, /w Finish and merge/);
  view.handleInput("w");

  assert.equal(finished, "api");
  assert.doesNotMatch(view.render(100).join("\n"), /Finish worktree/);
});

test("finish worktree key explains non-worktree sessions", () => {
  let finished: string | undefined;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    finishWorktree: (id) => { finished = id; },
  });

  view.handleInput("w");

  assert.equal(finished, undefined);
  assert.match(view.render(100).join("\n"), /no Hub-owned worktree/);
});

test("a refused key shows briefly, clears when the selection moves, and keeps footer keycaps tappable", () => {
  let now = 0;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 24, now: () => now });
  view.render(100);

  view.handleInput("w");
  const lines = view.render(100);
  assert.match(stripAnsi(lines.at(-1) ?? ""), /no Hub-owned worktree/);
  tapFooterKey(view, lines, "?");
  assert.match(stripAnsi(view.render(100).join("\n")), /Session actions/);
  view.handleInput("?");

  view.handleInput("w");
  assert.match(stripAnsi(view.render(100).join("\n")), /no Hub-owned worktree/);
  view.handleInput("j");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /no Hub-owned worktree/);

  view.handleInput("w");
  now += 3_000;
  assert.match(stripAnsi(view.render(100).join("\n")), /no Hub-owned worktree/);
  now += 1_500;
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /no Hub-owned worktree/);
});

test("Escape dismisses a showing message before it clears the filter", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { now: () => 0 });
  controller.setFilter("api");
  view.render(100);
  view.handleInput("P");
  assert.match(stripAnsi(view.render(100).join("\n")), /pin transport unavailable/);

  view.handleInput("\u001b");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /pin transport unavailable/);
  assert.equal(controller.snapshot().filter, "api");

  view.handleInput("\u001b");
  assert.equal(controller.snapshot().filter, undefined);
});

test("delete dialog ignores repeated confirm while async delete is pending", async () => {
  let calls = 0;
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(), deleteSession: () => { calls += 1; return pending; } });

  view.handleInput("d");
  view.render(100);
  view.handleInput("d");
  view.handleInput("d");
  assert.equal(calls, 1);
  assert.match(view.render(100).join("\n"), /deleting/);
  finish();
  await new Promise((resolve) => setImmediate(resolve));
  assert.doesNotMatch(view.render(100).join("\n"), /Delete session/);
});

test("delete dialog keeps async errors visible", async () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: steppingClock(), deleteSession: async () => { throw new Error("delete failed"); } });

  view.handleInput("d");
  view.render(100);
  view.handleInput("d");
  await new Promise((resolve) => setImmediate(resolve));
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Delete session/);
  assert.match(rendered, /delete failed/);
});

test("controller removeSession keeps neighboring selection", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs"), session("web", "web")] });
  controller.move(1);
  controller.removeSession("docs");
  assert.equal(controller.snapshot().selectedId, "web");
  assert.deepEqual(controller.snapshot().registry.sessions.map((item) => item.id), ["api", "web"]);
});

test("group dialog moves selected session to typed group", () => {
  let moved: { id: string; group: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { changeGroup: (id, group) => { moved = { id, group }; } });

  view.handleInput("g");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Move to group/);
  assert.match(rendered, /▎ group\s+█/);
  assert.match(rendered, /existing or new group label/);
  for (const char of "backend") view.handleInput(char);
  view.handleInput("\r");

  assert.deepEqual(moved, { id: "api", group: "backend" });
  assert.doesNotMatch(view.render(100).join("\n"), /Move to group/);
});

test("group dialog validates blank group and escape cancels", () => {
  let moved: { id: string; group: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { changeGroup: (id, group) => { moved = { id, group }; } });

  view.handleInput("g");
  view.handleInput("\r");
  assert.equal(moved, undefined);
  assert.match(view.render(100).join("\n"), /group is required/);

  view.handleInput("\u001b");
  assert.doesNotMatch(view.render(100).join("\n"), /Move to group/);
});

test("group dialog prepopulates and cycles visible existing groups", () => {
  let moved: { id: string; group: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [
    session("api", "api"),
    { ...session("docs", "docs"), group: "docs" },
    { ...session("web", "web"), group: "web" },
  ] });
  const view = new SessionsView(controller, () => {}, { changeGroup: (id, group) => { moved = { id, group }; } });

  view.handleInput("g");
  let rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /Move to group/);
  assert.match(rendered, /group\s+docs█/);
  assert.match(rendered, /Ctrl\+N\/Ctrl\+P Cycle 2 existing groups/);

  view.handleInput("\u000e");
  rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /group\s+web█/);

  view.handleInput("\u0010");
  rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /group\s+docs█/);

  view.handleInput("\r");
  assert.deepEqual(moved, { id: "api", group: "docs" });
});

test("group dialog cycles groups from the filtered dashboard", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    session("api", "api"),
    { ...session("docs", "docs"), group: "docs" },
    { ...session("web", "web"), group: "web" },
  ] });
  const view = new SessionsView(controller, () => {});

  view.handleInput("/");
  for (const char of "web") view.handleInput(char);
  view.handleInput("\r");
  controller.selectSession("web");
  view.handleInput("g");

  const rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /Move to group/);
  assert.match(rendered, /group\s+█/);
  assert.match(rendered, /existing or new group label/);
});

test("R opens rename form for selected session title", () => {
  let renamed: { id: string; title: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    renameSession: (id, title) => { renamed = { id, title }; },
  });

  view.handleInput("R");
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.match(rendered, /Rename session/);
  assert.match(rendered, /title\s+api█/);
  for (let i = 0; i < "api".length; i += 1) view.handleInput("\u007f");
  for (const char of "backend") view.handleInput(char);
  view.handleInput("\r");

  assert.deepEqual(renamed, { id: "api", title: "backend" });
  assert.doesNotMatch(view.render(100).join("\n"), /Rename session/);
});

test("R requires stopped and error sessions to restart before rename", () => {
  for (const status of ["stopped", "error"] as const) {
    const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), status }] });
    const view = new SessionsView(controller, () => {});
    view.handleInput("R");
    const rendered = stripAnsi(view.render(100).join("\n"));
    assert.match(rendered, /restart the Pi session before renaming/);
    assert.doesNotMatch(rendered, /Rename session/);
  }
});

test("narrow rename form keeps a long title and cursor visible", () => {
  const title = "Market Snapshot Workflow Review and Export";
  const controller = new SessionsController({ version: 1, sessions: [session("market", title)] });
  const view = new SessionsView(controller, () => {}, { renameSession: () => {} });

  view.handleInput("R");
  const rendered = view.render(42);
  const plain = rendered.map(stripAnsi);
  const titleLine = plain[plain.findIndex((line) => line.includes("title")) + 1] ?? "";

  assert.match(plain.join("\n"), /Rename session/);
  assert.match(titleLine, /….*█/);
  assert.ok(rendered.every((line) => visibleWidth(line) <= 42));
});

test("rename form supports cursor movement and mid-line editing", () => {
  let renamed: { id: string; title: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { renameSession: (id, title) => { renamed = { id, title }; } });

  view.handleInput("R");
  view.handleInput("\u001b[D");
  view.handleInput("X");
  assert.match(stripAnsi(view.render(100).join("\n")), /apX[█▌]i/);
  view.handleInput("\r");

  assert.deepEqual(renamed, { id: "api", title: "apXi" });
});

test("rename form supports word movement and word backspace", () => {
  let renamed: { id: string; title: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "alpha beta gamma")] });
  const view = new SessionsView(controller, () => {}, { renameSession: (id, title) => { renamed = { id, title }; } });

  view.handleInput("R");
  view.handleInput("\u001b[1;5D");
  view.handleInput("\u0017");
  view.handleInput("\r");

  assert.deepEqual(renamed, { id: "api", title: "alpha gamma" });
});

test("rename form validates blank title", () => {
  let renamed: { id: string; title: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { renameSession: (id, title) => { renamed = { id, title }; } });

  view.handleInput("R");
  for (let i = 0; i < "api".length; i += 1) view.handleInput("\u007f");
  view.handleInput("\r");

  assert.equal(renamed, undefined);
  assert.match(view.render(100).join("\n"), /title is required/);
});

test("custom Ctrl+N dashboard shortcut sends session-name-refresh to selected live session", async () => {
  const runs: Array<{ sessionId: string; send: string }> = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), async () => {}, {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    dashboardShortcuts: [{ key: "C-n", label: "refresh name", send: "/session-name-refresh" }],
    runDashboardShortcut: async (sessionId, shortcut) => { runs.push({ sessionId, send: shortcut.send }); },
  });
  await view.refreshInteraction();

  view.handleInput("\x0e");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(runs, [{ sessionId: "api", send: "/session-name-refresh" }]);
  assert.match(stripAnsi(view.render(100).join("\n")), /refresh name → api/);
});

test("custom dashboard shortcut blocks subagent stopped and error rows", () => {
  const blockedSessions: ManagedSession[] = [
    { ...session("child", "child"), kind: "subagent", parentId: "missing", agentName: "scout" },
    { ...session("stopped", "stopped"), status: "stopped" },
    { ...session("error", "error"), status: "error" },
  ];
  const messages: RegExp[] = [/unavailable for subagents/, /session is not live/, /session is not live/];

  for (let i = 0; i < blockedSessions.length; i += 1) {
    let called = false;
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [blockedSessions[i]!] }), () => {}, {
      dashboardShortcuts: [{ key: "C-n", send: "/session-name-refresh" }],
      runDashboardShortcut: () => { called = true; },
    });
    view.handleInput("\x0e");
    assert.equal(called, false);
    assert.match(stripAnsi(view.render(100).join("\n")), messages[i]!);
  }
});

test("custom dashboard shortcuts only run in normal mode", () => {
  let called = false;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    dashboardShortcuts: [{ key: "C-n", send: "/session-name-refresh" }],
    runDashboardShortcut: () => { called = true; },
  });

  view.handleInput("/");
  view.handleInput("\x0e");

  assert.equal(called, false);
});

test("custom dashboard shortcut reports unavailable without a transport action", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    dashboardShortcuts: [{ key: "C-n", send: "/session-name-refresh" }],
  });

  view.handleInput("\x0e");

  assert.match(stripAnsi(view.render(100).join("\n")), /shortcut transport unavailable/);
});

const messageActions = {
  interactionTarget,
  loadInteractionState: async () => ({ questionProtocol: false, pending: [], messageDelivery: "idle" as const }),
};

test("p opens a reply editor and submits message to selected live session", async () => {
  const sent: unknown[] = [];
  let now = 100;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), () => {}, {
    ...messageActions,
    sendMessage: async (target, message, delivery) => { sent.push({ target, message, delivery }); },
    now: () => now,
  });

  await view.refreshInteraction();
  view.handleInput("p");
  const rawPrompt = view.render(100).join("\n");
  const prompt = stripAnsi(rawPrompt);
  assert.match(prompt, /REPLY · api · Send/);
  assert.match(prompt, /█/);
  assert.match(prompt, /Enter Send {4}Esc Keep draft/);
  assert.doesNotMatch(prompt, /Send to api/);
  for (const char of "fix it") view.handleInput(char);
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(sent, [{ target: interactionTarget(readySession("api", "api")), message: "fix it", delivery: "send" }]);
  assert.match(stripAnsi(view.render(100).join("\n")), /Accepted · Sent/);
  now = 3_000;
  assert.match(stripAnsi(view.render(100).join("\n")), /Accepted · Sent/);
});

test("reply editor keeps input, recipient and controls visible in narrow themed layouts", async () => {
  const theme = { ...darkTheme, muted: "#010203", border: "#040506" };
  for (const width of [40, 50, 80, 120]) {
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), () => {}, {
      ...messageActions,
      sendMessage: () => {}, terminalRows: () => 12,
    }, theme);
    await view.refreshInteraction();
    view.handleInput("p");
    for (const char of "界".repeat(100)) view.handleInput(char);
    const rows = view.render(width);
    const rendered = stripAnsi(rows.join("\n"));
    assert.match(rendered, width < 60 ? /REPLY · Send/ : /REPLY · api · Send/);
    assert.match(rendered, /….*█/);
    assert.match(rendered, /enter send|Enter Send/);
    assert.match(rendered, /Esc Keep draft/);
    assert.match(rows.join("\n"), /\u001b\[38;2;1;2;3m/);
    assert.ok(rows.length <= 12);
    for (const row of rows) assert.ok(visibleWidth(row) <= width, row);
  }
});

test("reply editor validates blank message and escape leaves focus", async () => {
  const sent: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), () => {}, {
    ...messageActions,
    sendMessage: (_target, message) => { sent.push(message); },
  });

  await view.refreshInteraction();
  view.handleInput("p");
  view.handleInput("\r");
  assert.match(stripAnsi(view.render(100).join("\n")), /message is required/);
  view.handleInput("\u001b");

  assert.deepEqual(sent, []);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /REPLY · api · Send/);
});

test("send shortcut blocks subagent stopped and error rows", () => {
  const blockedSessions: ManagedSession[] = [
    { ...session("child", "child"), kind: "subagent", parentId: "missing", agentName: "scout" },
    { ...session("stopped", "stopped"), status: "stopped" },
    { ...session("error", "error"), status: "error" },
  ];
  const messages: RegExp[] = [/unavailable for subagents/, /session is not live/, /session is not live/];

  for (let i = 0; i < blockedSessions.length; i += 1) {
    let called = false;
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [blockedSessions[i]!] }), () => {}, {
      sendMessage: () => { called = true; },
    });
    view.handleInput("p");
    assert.equal(called, false);
    assert.match(stripAnsi(view.render(100).join("\n")), messages[i]!);
  }
});

test("send shortcut allows all live statuses with a ready bridge", async () => {
  for (const status of ["starting", "running", "waiting", "idle"] as const) {
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [{ ...readySession(status, status), status }] }), () => {}, {
      ...messageActions,
      sendMessage: () => {},
    });
    await view.refreshInteraction();
    view.handleInput("p");
    assert.match(stripAnsi(view.render(100).join("\n")), new RegExp(`REPLY · ${status} · Send`));
  }
});

test("send shortcut reports unavailable without a transport action", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {});

  view.handleInput("p");

  assert.match(stripAnsi(view.render(100).join("\n")), /send transport unavailable/);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Send to api/);
});

test("reply edits and pastes text while preserving its exact-target draft", async () => {
  const controller = new SessionsController({ version: 1, sessions: [readySession("api", "api"), readySession("web", "web")] });
  controller.selectSession("api");
  const sent: unknown[] = [];
  const view = new SessionsView(controller, () => {}, {
    ...messageActions,
    sendMessage: (target, message) => { sent.push({ target, message }); },
  });
  await view.refreshInteraction();
  view.handleInput("p");
  for (const char of "ac") view.handleInput(char);
  view.handleInput("\u001b[D");
  view.handleInput("\u001b[200~b\nline\u001b[201~");
  controller.selectSession("web");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /REPLY · api/);
  controller.selectSession("api");
  view.handleInput("p");
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, [{ target: interactionTarget(readySession("api", "api")), message: "ab linec" }]);
});

test("reply does not send after its recipient disappears", async () => {
  const controller = new SessionsController({ version: 1, sessions: [readySession("api", "api"), readySession("web", "web")] });
  controller.selectSession("api");
  const sent: unknown[] = [];
  const view = new SessionsView(controller, () => {}, { ...messageActions, sendMessage: (target) => { sent.push(target); } });
  await view.refreshInteraction();
  view.handleInput("p");
  for (const char of "hello") view.handleInput(char);
  controller.removeSession("api");
  view.handleInput("\r");
  assert.deepEqual(sent, []);
});

test("busy reply exposes steer and queue while preserving text and bounded layout", async () => {
  for (const queue of [false, true]) {
    const sent: unknown[] = [];
    // Pi's busy state, not the dashboard's waiting label, controls delivery choices.
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [{ ...readySession("api", "api"), status: "waiting" }] }), () => {}, {
      interactionTarget,
      loadInteractionState: async () => ({ questionProtocol: false, pending: [], messageDelivery: "busy" }),
      sendMessage: (target, message, delivery) => { sent.push({ target, message, delivery }); },
      terminalRows: () => 12,
    });
    await view.refreshInteraction();
    view.handleInput("p");
    for (const char of "continue here") view.handleInput(char);
    assert.match(stripAnsi(view.render(40).join("\n")), /Steer now/);
    if (queue) {
      view.handleInput("\t");
      view.handleInput("\u001b[C");
      view.handleInput("x"); // Printable keys cannot overwrite a delivery choice.
      assert.match(stripAnsi(view.render(40).join("\n")), /Queue for later/);
      view.handleInput("\t");
    }
    const rows = view.render(40);
    assert.ok(rows.length <= 12);
    for (const row of rows) assert.ok(visibleWidth(row) <= 40);
    assert.match(stripAnsi(rows.join("\n")), queue ? /Enter Queue/ : /Enter Steer/);
    assert.match(stripAnsi(rows.join("\n")), /Esc Keep draft/);
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(sent, [{ target: interactionTarget(readySession("api", "api")), message: "continue here", delivery: queue ? "followUp" : "steer" }]);
    assert.match(stripAnsi(view.render(100).join("\n")), queue ? /Accepted · Queued/ : /Accepted · Steer requested/);
  }
});

test("send requires a message-capable bridge and rejects a replaced Pi instance", async () => {
  const selected = readySession("api", "api");
  let capable = false;
  let now = 0;
  let sends = 0;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [selected] }), () => {}, {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [], ...(capable ? { messageDelivery: "idle" as const } : {}) }),
    sendMessage: () => { sends++; }, now: () => now,
  });
  await view.refreshInteraction();
  view.handleInput("p");
  assert.match(stripAnsi(view.render(100).join("\n")), /Reload Pi/);
  capable = true; now = 10_000;
  await view.refreshInteraction();
  view.handleInput("p");
  for (const char of "hello") view.handleInput(char);
  selected.interaction = { version: 1, instanceId: "replacement" };
  view.handleInput("\r");
  assert.equal(sends, 0);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /REPLY/);
});

test("reply action errors show on the card", async () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), () => {}, {
    ...messageActions,
    sendMessage: async () => { throw new Error("send failed"); },
  });

  await view.refreshInteraction();
  view.handleInput("p");
  view.handleInput("h");
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(stripAnsi(view.render(100).join("\n")), /send failed/);
});

test("e remains a rename alias", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { renameSession: () => {} });

  view.handleInput("e");

  assert.match(stripAnsi(view.render(100).join("\n")), /Rename session/);
});

test("group rename dialog renames selected session current group", () => {
  let renamed: { from: string; to: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), group: "backend" }, { ...session("docs", "docs"), group: "backend" }] });
  const view = new SessionsView(controller, () => {}, { renameGroup: (from, to) => { renamed = { from, to }; } });

  view.handleInput("G");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Rename group/);
  assert.match(rendered, /▎ to\s+backend█/);
  assert.match(rendered, /renames all sessions currently in backend/);
  for (let i = 0; i < "backend".length; i += 1) view.handleInput("\u007f");
  for (const char of "api") view.handleInput(char);
  view.handleInput("\r");

  assert.deepEqual(renamed, { from: "backend", to: "api" });
  assert.doesNotMatch(view.render(100).join("\n"), /Rename group/);
});

test("group rename dialog validates blank group", () => {
  let renamed: { from: string; to: string } | undefined;
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), group: "backend" }] });
  const view = new SessionsView(controller, () => {}, { renameGroup: (from, to) => { renamed = { from, to }; } });

  view.handleInput("G");
  for (let i = 0; i < "backend".length; i += 1) view.handleInput("\u007f");
  view.handleInput("\r");

  assert.equal(renamed, undefined);
  assert.match(view.render(100).join("\n"), /group is required/);
});

test("Shift+F opens the fork form and submits compact mode", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  let compact: boolean | undefined;
  const view = new SessionsView(controller, () => {}, { forkSession: (_id, input) => { compact = input.compact; } });
  view.handleInput("F");
  assert.match(view.render(120).join("\n"), /Fork and compact/);
  view.handleInput("\r");
  assert.equal(compact, true);
});

test("fork dialog reports async action errors", async () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { forkSession: async () => { throw new Error("history is not saved yet"); } });
  view.handleInput("f");
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(view.render(120).join("\n"), /history is not saved yet/);
});

test("fork dialog blocks other registry writes while async action is pending", () => {
  let resolveFork: (() => void) | undefined;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { forkSession: () => new Promise<void>((resolve) => { resolveFork = resolve; }) });
  view.handleInput("f");
  view.handleInput("\r");
  view.handleInput("a");
  assert.equal(controller.snapshot().registry.sessions[0]?.acknowledgedAt, undefined);
  resolveFork?.();
});

test("async skills picker loads before rendering", async () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: async () => [{ name: "repo-rules", enabled: false }],
  });
  view.handleInput("s");
  assert.match(view.render(100).join("\n"), /loading skills/);

  await new Promise((resolve) => setImmediate(resolve));

  assert.match(view.render(100).join("\n"), /Skills/);
  assert.match(view.render(100).join("\n"), /repo-rules/);
});

test("async picker loading keeps the project target from open through apply", async () => {
  const first = session("first", "first");
  const second = session("second", "second");
  const controller = new SessionsController({ version: 1, sessions: [first, second] });
  let release!: () => void;
  const loading = new Promise<void>((resolve) => { release = resolve; });
  let loadedFor: unknown;
  let appliedTo: unknown;
  const view = new SessionsView(controller, () => {}, {
    skills: async (target) => { loadedFor = target; await loading; return [{ name: "repo-rules", enabled: false }]; },
    applySkills: (_items, target) => { appliedTo = target; },
  });

  view.handleInput("s");
  controller.selectSession(second.id);
  release();
  await loading;
  await new Promise((resolve) => setImmediate(resolve));
  view.handleInput("\r");

  assert.deepEqual(loadedFor, { sessionId: first.id, projectCwd: first.cwd });
  assert.deepEqual(appliedTo, { sessionId: first.id, projectCwd: first.cwd });
});

test("skills picker toggles and applies with restart prompt", () => {
  let applied: Array<{ name: string; enabled: boolean }> | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "repo-rules", enabled: false }],
    applySkills: (items) => { applied = items; },
  });
  view.handleInput("s");
  assert.match(view.render(100).join("\n"), /Skills/);
  view.handleInput(" ");
  view.handleInput("\r");
  assert.equal(applied?.[0]?.enabled, true);
  assert.match(view.render(100).join("\n"), /restart session to reload skills/);
});

test("picker apply reports async errors instead of success", async () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "repo-rules", enabled: false }],
    applySkills: async () => { throw new Error("write failed"); },
  });
  view.handleInput("s");
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(view.render(100).join("\n"), /write failed/);
  assert.doesNotMatch(view.render(100).join("\n"), /restart session to reload skills/);
});

test("picker left and right arrows switch columns", () => {
  let applied: Array<{ name: string; enabled: boolean }> | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "api-tools", enabled: false }, { name: "repo-rules", enabled: true }],
    applySkills: (items) => { applied = items; },
  });

  view.handleInput("s");
  view.handleInput("\u001b[C");
  view.handleInput(" ");
  view.handleInput("\r");

  assert.equal(applied?.find((item) => item.name === "repo-rules")?.enabled, false);
});

test("picker search filters visible items before toggling", () => {
  let applied: Array<{ name: string; enabled: boolean }> | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "api-tools", enabled: false }, { name: "docs-tools", enabled: false }],
    applySkills: (items) => { applied = items; },
  });
  view.handleInput("s");
  for (const char of "docs") view.handleInput(char);
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /search: docs/);
  assert.match(rendered, /docs-tools/);
  assert.doesNotMatch(rendered, /api-tools/);
  view.handleInput(" ");
  view.handleInput("\r");
  assert.equal(applied?.find((item) => item.name === "docs-tools")?.enabled, true);
  assert.equal(applied?.find((item) => item.name === "api-tools")?.enabled, false);
});

test("picker search accepts j k and e as text", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "jekyll", enabled: false }, { name: "docs", enabled: false }],
  });
  view.handleInput("s");
  for (const char of "jek") view.handleInput(char);
  const rendered = view.render(80).join("\n");
  assert.match(rendered, /search: jek/);
  assert.match(rendered, /jekyll/);
  assert.doesNotMatch(rendered, /docs/);
});

test("skills picker displays pool dir and saves edited pool", async () => {
  let saved: string | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "old-skill", enabled: false }],
    skillPoolDir: () => "",
    saveSkillPoolDir: async (dir) => {
      saved = dir;
      return [{ name: "new-skill", enabled: false }];
    },
  });

  view.handleInput("s");
  view.handleInput("\x1be");
  for (const char of "/tmp/new-skills") view.handleInput(char);
  view.handleInput("\r");
  await new Promise((resolve) => setImmediate(resolve));

  const rendered = view.render(100).join("\n");
  assert.equal(saved, "/tmp/new-skills");
  assert.match(rendered, /pool: \/tmp\/new-skills/);
  assert.match(rendered, /new-skill/);
  assert.match(rendered, /skill pool saved/);
  assert.doesNotMatch(rendered, /old-skill/);
});

test("skills picker rejects blank pool dir without saving", () => {
  let called = false;
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "repo-rules", enabled: false }],
    skillPoolDir: () => "   ",
    saveSkillPoolDir: () => { called = true; return []; },
  });

  view.handleInput("s");
  view.handleInput("\x1be");
  view.handleInput("\r");

  assert.equal(called, false);
  assert.match(view.render(100).join("\n"), /skill pool dir cannot be blank/);
});

test("escape during skill pool edit keeps picker open", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [{ name: "repo-rules", enabled: false }],
    skillPoolDir: () => "/tmp/skills",
  });

  view.handleInput("s");
  view.handleInput("\x1be");
  view.handleInput("\u001b");

  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Skills/);
  assert.match(rendered, /pool: \/tmp\/skills/);
});

test("empty skills picker still opens when pool dir can be edited", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    skills: () => [],
    skillPoolDir: () => "/tmp/skills",
  });

  view.handleInput("s");

  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Skills/);
  assert.match(rendered, /pool: \/tmp\/skills/);
  assert.match(rendered, /No items match/);
});

test("mcp picker does not edit skill pool", () => {
  const view = new SessionsView(new SessionsController(), () => {}, {
    mcpServers: () => [{ name: "filesystem", enabled: false }],
    skillPoolDir: () => "/tmp/skills",
  });

  view.handleInput("m");
  view.handleInput("\x1be");

  const rendered = view.render(100).join("\n");
  assert.match(rendered, /MCP/);
  assert.doesNotMatch(rendered, /pool:/);
  assert.doesNotMatch(rendered, /Alt\+E Edit pool/);
});

test("mcp picker toggles and applies with restart prompt", () => {
  let applied: Array<{ name: string; enabled: boolean }> | undefined;
  const view = new SessionsView(new SessionsController(), () => {}, {
    mcpServers: () => [{ name: "filesystem", enabled: false }],
    applyMcpServers: (items) => { applied = items; },
  });
  view.handleInput("m");
  assert.match(view.render(100).join("\n"), /MCP/);
  view.handleInput(" ");
  view.handleInput("\r");
  assert.equal(applied?.[0]?.enabled, true);
  assert.match(view.render(100).join("\n"), /restart session to reload MCP tools/);
});

test("empty picker shows nothing available and escape clears it", () => {
  const view = new SessionsView(new SessionsController(), () => {}, { skills: () => [] });
  view.handleInput("s");
  assert.match(view.render(100).join("\n"), /skills: nothing available/);
  view.handleInput("\u001b");
  assert.doesNotMatch(view.render(100).join("\n"), /skills: nothing available/);
});

test("themed footer messages keep terminal width", () => {
  const view = new SessionsView(new SessionsController(), () => {}, { skills: () => [] }, darkTheme);
  view.handleInput("s");
  for (const line of view.render(80)) assert.ok(stripAnsi(line).length <= 80, stripAnsi(line));
});

test("setTheme updates rendered ANSI without changing visible width", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {}, { ...darkTheme, accent: "#010203" });
  const before = view.render(80);

  view.setTheme({ ...darkTheme, accent: "#040506" });
  const after = view.render(80);

  assert.notEqual(after.join("\n"), before.join("\n"));
  assert.deepEqual(after.map(stripAnsi), before.map(stripAnsi));
  for (const line of after) assert.ok(stripAnsi(line).length <= 80, stripAnsi(line));
});

test("restart requires confirmation and supports new conversation", () => {
  const restarted: string[] = [];
  const fresh: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { restart: (id) => restarted.push(id), restartNew: (id) => fresh.push(id) });
  view.handleInput("r");
  const rendered = view.render(100).join("\n");
  assert.match(rendered, /Restart session/);
  assert.match(rendered, /▶ r Restart selected/);
  assert.match(rendered, /▶ n New conversation/);
  assert.match(rendered, /▶ a Restart active/);
  assert.deepEqual(restarted, []);
  view.handleInput("n");
  assert.deepEqual(fresh, ["api"]);
  assert.deepEqual(restarted, []);

  view.handleInput("r");
  view.render(100);
  view.handleInput("r");
  assert.deepEqual(restarted, ["api"]);
});

test("restart dialog stays open until answered", () => {
  let now = 100;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { now: () => now, restart: () => {} });
  view.handleInput("r");
  now = 2_200;
  assert.match(view.render(100).join("\n"), /Restart session/);
});

test("restart dialog supports restart all", () => {
  let restartedAll = false;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { restart: () => {}, restartAll: () => { restartedAll = true; } });

  view.handleInput("r");
  view.render(100);
  view.handleInput("a");

  assert.equal(restartedAll, true);
  assert.doesNotMatch(view.render(100).join("\n"), /Restart session/);
});

test("escape cancels pending restart", () => {
  const restarted: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { restart: (id) => restarted.push(id), now: () => 100 });
  view.handleInput("r");
  view.handleInput("\u001b");
  view.handleInput("r");
  assert.deepEqual(restarted, []);
});

test("escape clearing filter also cancels hidden pending restart", () => {
  const restarted: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { restart: (id) => restarted.push(id), now: () => 100 });
  view.handleInput("/");
  view.handleInput("a");
  view.handleInput("\r");
  view.handleInput("r");
  view.handleInput("\u001b");
  view.handleInput("r");
  assert.deepEqual(restarted, []);
});

test("restart confirmation ignores non-confirmation keys", () => {
  const restarted: string[] = [];
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    restart: (id) => restarted.push(id),
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
    now: () => 100,
    skills: () => [],
  });

  view.handleInput("r");
  view.handleInput("\r");
  assert.deepEqual(switched, []);
  assert.match(view.render(100).join("\n"), /Restart session/);

  view.handleInput("?");
  assert.match(view.render(100).join("\n"), /Restart session/);

  view.handleInput("s");
  assert.match(view.render(100).join("\n"), /Restart session/);

  view.handleInput("r");
  assert.deepEqual(restarted, ["api"]);
});

test("zero-match filter blocks selected actions", () => {
  const restarted: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { restart: (id) => restarted.push(id) });
  view.handleInput("/");
  for (const char of "zzz") view.handleInput(char);
  assert.match(view.render(100).join("\n"), /No sessions match/);
  view.handleInput("\r");
  view.handleInput("r");
  view.handleInput("r");
  assert.deepEqual(restarted, []);
});

test("filter matching ignores parent cwd directories for action selection", () => {
  const restarted: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), cwd: "/tmp/hidden-parent/api" }] });
  const view = new SessionsView(controller, () => {}, { restart: (id) => restarted.push(id) });
  view.handleInput("/");
  for (const char of "hidden") view.handleInput(char);
  assert.match(view.render(100).join("\n"), /No sessions match/);
  view.handleInput("\r");
  view.handleInput("r");
  view.handleInput("r");
  assert.deepEqual(restarted, []);
});

test("starting no-match filter clears stale attach flash", () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
    const view = new SessionsView(controller, () => {}, { switchInsideTmux: () => {} });
    view.handleInput("\r");
    assert.match(view.render(100).join("\n"), /switch-client/);
    view.handleInput("/");
    for (const char of "zzz") view.handleInput(char);
    assert.doesNotMatch(view.render(100).join("\n"), /switch-client/);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("attention band locates the exact request without hijacking Enter or selected-row acknowledgement", async () => {
  const now = 100_000;
  const api = { ...session("api", "API"), status: "waiting" as const };
  const docs = {
    ...session("docs", "Docs"), status: "idle" as const, acknowledgedAt: 1,
    context: { version: 1 as const, updatedAt: now, attention: { requestId: "req/1", kind: "question" as const, text: "Choose release" } },
  };
  const controller = new SessionsController({ version: 1, sessions: [api, docs] });
  controller.selectSession("api");
  const acknowledgements: Array<[string, string | undefined]> = [];
  const opened: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    now: () => now, terminalRows: () => 24,
    acknowledgeSession: (id, requestId) => { acknowledgements.push([id, requestId]); },
    attachOutsideTmux: (tmuxSession) => { opened.push(tmuxSession); },
  });
  view.setAttentionAnnouncements([{ sessionId: "docs", requestId: "req/1", kind: "question", text: "Choose release", title: "Docs", announcedAt: now, expiresAt: now + 6_000 }]);

  let rendered = view.render(100);
  let announcementLine = rendered.findIndex((line) => stripAnsi(line).includes(": locate"));
  assert.notEqual(announcementLine, -1);
  view.handleInput(":");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /: locate/);
  view.handleInput("\u001b");
  rendered = view.render(100);
  announcementLine = rendered.findIndex((line) => stripAnsi(line).includes(": locate"));
  view.handleInput("a");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(acknowledgements, [["api", undefined]]);
  assert.equal(controller.snapshot().selectedId, "api");

  view.handleInput(mousePressAtLine(announcementLine, 40));
  assert.equal(controller.snapshot().selectedId, "docs");
  assert.equal(opened.length, 0);
  view.handleInput("a");
  assert.deepEqual(acknowledgements, [["api", undefined], ["docs", "req/1"]]);

  const runningController = new SessionsController({ version: 1, sessions: [{ ...api, status: "running" }, docs] });
  runningController.selectSession("api");
  const recordOpen = (tmuxSession: string) => { opened.push(tmuxSession); };
  const runningView = new SessionsView(runningController, () => {}, { attachOutsideTmux: recordOpen, switchInsideTmux: recordOpen });
  runningView.setAttentionAnnouncements([{ sessionId: "docs", requestId: "req/1", kind: "question", text: "Choose release", title: "Docs", announcedAt: now, expiresAt: now + 6_000 }]);
  runningView.render(120);
  runningView.handleInput("\r");
  assert.deepEqual(opened, ["pi-agent-hub-api"]);
});

test("command palette toggles the persisted attention bell without adding a binding", async () => {
  let enabled = false;
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    terminalRows: () => 30,
    attentionDelivery: {
      attentionBellEnabled: () => enabled,
      setAttentionBell: async (next) => { enabled = next; },
    },
  });

  view.render(100);
  view.handleInput(":");
  for (const char of "attention bell") view.handleInput(char);
  assert.match(stripAnsi(view.render(100).join("\n")), /Attention bell: Off/);
  view.handleInput("\r");
  await new Promise((done) => setImmediate(done));
  assert.equal(enabled, true);
  assert.match(stripAnsi(view.render(100).join("\n")), /attention bell · On/);
});

test("attention bell write failure keeps the effective value unchanged", async () => {
  let enabled = false;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
    terminalRows: () => 30,
    attentionDelivery: {
      attentionBellEnabled: () => enabled,
      setAttentionBell: async () => { throw new Error("config locked"); },
    },
  });
  view.render(100);
  view.handleInput(":");
  for (const char of "attention bell") view.handleInput(char);
  view.handleInput("\r");
  await new Promise((done) => setImmediate(done));
  assert.equal(enabled, false);
  assert.match(stripAnsi(view.render(100).join("\n")), /config locked/);
});

test("colon opens the bottom command ledger and Escape returns to the cockpit", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  const palette = stripAnsi(view.render(100).join("\n"));
  assert.match(palette, /Search actions, sessions, filters/);
  assert.match(palette, /ACTIONS/);
  assert.match(palette, /Enter\s+Open in Pi/);

  view.handleInput("\u001b");
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Search actions, sessions, filters/);
});

test("command palette stays bounded and never executes hidden rows at short heights", () => {
  for (const height of [3, 4, 5]) {
    let opened = 0;
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
      attachOutsideTmux: () => { opened += 1; },
      terminalRows: () => height,
    });
    view.render(60);
    view.handleInput(":");
    const rendered = view.render(60);
    assert.equal(rendered.length, height);
    assert.match(stripAnsi(rendered.join("\n")), /resize to use command palette/);
    view.handleInput("\r");
    assert.equal(opened, 0);
    view.handleInput("\u001b");
  }

  for (const height of [6, 7, 8, 9]) {
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("api", "api")] }), () => {}, {
      attachOutsideTmux: () => {},
      terminalRows: () => height,
    });
    view.render(60);
    view.handleInput(":");
    const rendered = view.render(60);
    assert.equal(rendered.length, height);
    assert.match(stripAnsi(rendered.join("\n")), /ACTIONS/);
    assert.match(stripAnsi(rendered.join("\n")), /Open/);
  }
});

test("palette session results select and reveal without opening", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const opened: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    attachOutsideTmux: (tmuxSession) => { opened.push(tmuxSession); },
    terminalRows: () => 30,
  });

  view.render(100);
  view.handleInput(":");
  for (const char of "docs") view.handleInput(char);
  assert.match(stripAnsi(view.render(100).join("\n")), /docs/);
  view.handleInput("\r");

  assert.equal(controller.snapshot().selectedId, "docs");
  assert.deepEqual(opened, []);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Search actions, sessions, filters/);
});

test("palette session results follow cockpit order before hidden rows", () => {
  const quiet = session("quiet", "Task quiet");
  const error = { ...session("error", "Task error"), status: "error" as const };
  const controller = new SessionsController({ version: 1, sessions: [quiet, error] });
  controller.setFilter("quiet");
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  for (const char of "task") view.handleInput(char);
  const rendered = view.render(100).map(stripAnsi);
  const errorIndex = rendered.findIndex((line) => line.includes("Task error"));
  const quietIndex = rendered.findIndex((line) => line.includes("Task quiet"));

  assert.ok(errorIndex >= 0 && quietIndex >= 0);
  assert.ok(errorIndex < quietIndex);
});

test("palette mouse clicks execute items and outside clicks close without leaking", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  for (const char of "docs") view.handleInput(char);
  const palette = view.render(100);
  const docsLine = palette.findIndex((line) => stripAnsi(line).includes("docs") && !stripAnsi(line).includes(": docs"));
  assert.notEqual(docsLine, -1);
  view.handleInput(mousePressAtLine(docsLine));
  assert.equal(controller.snapshot().selectedId, "docs");

  view.handleInput(":");
  const reopened = view.render(100);
  const searchLine = reopened.findIndex((line) => stripAnsi(line).includes("Search actions, sessions, filters"));
  view.handleInput(mousePressAtLine(searchLine));
  assert.match(stripAnsi(view.render(100).join("\n")), /Search actions, sessions, filters/);
  view.handleInput(mousePressAtLine(0));
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Search actions, sessions, filters/);
  assert.equal(controller.snapshot().selectedId, "docs");
});

test("palette session activation clears only an excluding fleet filter", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  controller.setFilter("api");
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  for (const char of "docs") view.handleInput(char);
  view.handleInput("\r");

  assert.equal(controller.snapshot().filter, undefined);
  assert.equal(controller.snapshot().selectedId, "docs");
});

test("palette reveals an older collapsed Archived result from the workflow board", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    status: "stopped" as const,
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const controller = new SessionsController({ version: 1, sessions: [session("active", "active"), ...archived] });
  const saved: SessionsViewState[] = [];
  const view = new SessionsView(controller, () => {}, {
    initialViewState: { grouping: "stage", collapsedSections: ["archived"] },
    saveViewState: (state) => { saved.push(state); },
    terminalRows: () => 30,
  });

  view.render(100);
  view.handleInput(":");
  for (const char of "archive-6") view.handleInput(char);
  view.handleInput("\r");
  const rendered = stripAnsi(view.render(100).join("\n"));

  assert.equal(controller.snapshot().selectedId, "archive-6");
  assert.match(rendered, /ARCHIVED/);
  assert.match(rendered, /archive-6/);
  assert.doesNotMatch(rendered, /OTHER ACTIVE/);
  assert.deepEqual(saved, []);
});

test("palette action target cannot drift when selection changes", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api"), session("docs", "docs")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  for (const char of "rename") view.handleInput(char);
  assert.match(stripAnsi(view.render(100).join("\n")), /Rename…/);
  controller.selectSession("docs");
  view.handleInput("\r");

  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.doesNotMatch(rendered, /title .*docs/);
  assert.match(rendered, /target changed|no longer available/);
});

test("palette shows blocked actions with reasons and does not execute them", () => {
  const child = { ...session("child", "child"), kind: "subagent" as const, parentId: "owner", agentName: "worker" };
  let archived = false;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [child] }), () => {}, {
    archiveSession: () => { archived = true; },
    terminalRows: () => 30,
  });

  view.render(100);
  view.handleInput(":");
  for (const char of "archive") view.handleInput(char);
  assert.match(stripAnsi(view.render(100).join("\n")), /unavailable for subagents/);
  view.handleInput("\r");

  assert.equal(archived, false);
  assert.match(stripAnsi(view.render(100).join("\n")), /unavailable for subagents/);
});

test("palette and direct configured keys execute dashboard shortcuts", async () => {
  const sent: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [readySession("api", "api")] }), () => {}, {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    dashboardShortcuts: [{ key: "C-x", label: "Summarize", send: "/summary" }, { key: "z", label: "Verify", send: "/verify" }],
    runDashboardShortcut: (id, shortcut) => { sent.push(`${id}:${shortcut.send}`); },
    terminalRows: () => 30,
  });
  await view.refreshInteraction();

  view.render(100);
  view.handleInput("z");
  await new Promise(done => setImmediate(done));
  view.handleInput(":");
  for (const char of "summarize") view.handleInput(char);
  view.handleInput("\r");

  await new Promise(done => setImmediate(done));
  assert.deepEqual(sent, ["api:/verify", "api:/summary"]);
});

test("palette exposes named status filters and direct Help", () => {
  const controller = new SessionsController({ version: 1, sessions: [
    { ...session("api", "api"), status: "running" },
    session("docs", "docs"),
  ] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30 });

  view.render(100);
  view.handleInput(":");
  for (const char of "status: running") view.handleInput(char);
  view.handleInput("\r");
  assert.equal(controller.snapshot().filter, "status:running");
  assert.match(stripAnsi(view.render(100).join("\n")), /api/);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /docs/);

  view.handleInput("\u001b");
  view.handleInput("?");
  assert.match(stripAnsi(view.render(100).join("\n")), /pi agent hub help/);
});

test("resize below the minimum width clears stale workspace hit targets", () => {
  const switched: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { switched.push(tmuxSession); },
  });
  const wide = view.render(120);
  const openRow = wide.findIndex((line) => stripAnsi(line).includes("Enter Open"));
  assert.notEqual(openRow, -1);

  view.render(39);
  view.handleInput(mousePressAtLine(openRow, 110));

  assert.deepEqual(switched, []);
});

test("colon is inert below the minimum dashboard width", () => {
  const view = new SessionsView(new SessionsController(), () => {});
  view.render(29);
  view.handleInput(":");
  assert.doesNotMatch(stripAnsi(view.render(29).join("\n")), /Search actions, sessions, filters/);
});

test("A opens a target-bound Archive chooser where d, x and a archive without falling through and Esc changes nothing", () => {
  const events: string[] = [];
  const api = { ...session("api", "Project API"), status: "waiting" as const, piSessionId: "pi-api" };
  const controller = new SessionsController({ version: 1, sessions: [api] });
  const view = new SessionsView(controller, () => {}, {
    archiveSession: (id, closure, expected) => { events.push(`archive:${id}:${closure ?? "only"}:${expected.piSessionId}`); },
    deleteSession: (id) => { events.push(`delete:${id}`); },
    acknowledgeSession: (id) => { events.push(`ack:${id}`); },
    closeSidePane: (id) => { events.push(`close-pin:${id}`); return { kind: "closed" }; },
    restoreSession: (id) => { events.push(`restore:${id}`); },
  });

  view.handleInput("A");
  const chooser = stripAnsi(view.render(100).join("\n"));
  assert.match(chooser, /Archive session/);
  assert.match(chooser, /Project API/);
  assert.match(chooser, /d\s+Done/);
  assert.match(chooser, /x\s+Abandoned/);
  assert.match(chooser, /a\s+Archive only/);
  assert.match(chooser, /Ends failed and stopped subagents; Pi and running ones keep going/);
  view.handleInput("z");
  view.handleInput("\x1b");
  assert.deepEqual(events, []);
  assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Archive only/);

  for (const key of ["d", "x", "a"]) {
    view.handleInput("A");
    view.handleInput(key);
    assert.doesNotMatch(stripAnsi(view.render(100).join("\n")), /Archive only/, key);
  }
  assert.deepEqual(events, ["archive:api:done:pi-api", "archive:api:abandoned:pi-api", "archive:api:only:pi-api"]);
});

test("C is not a session command while c still toggles Conversation", () => {
  const events: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [{ ...session("api", "api"), status: "running" as const }] }), () => {}, {
    archiveSession: () => { events.push("archive"); },
    restoreSession: () => { events.push("restore"); },
  });

  view.handleInput("C");
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.deepEqual(events, []);
  assert.doesNotMatch(rendered, /Archive session|Close session/);
});

test("palette and workspace Archive rows open the same target-bound chooser", () => {
  const events: string[] = [];
  const api = { ...session("api", "api"), status: "idle" as const, piSessionId: "pi-api" };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [api] }), () => {}, {
    archiveSession: (id, closure, expected) => { events.push(`archive:${id}:${closure ?? "only"}:${expected.piSessionId}`); },
    terminalRows: () => 30,
  });

  view.render(100);
  view.handleInput(":");
  for (const char of "archive") view.handleInput(char);
  view.handleInput("\r");
  assert.match(stripAnsi(view.render(100).join("\n")), /Archive only/);
  view.handleInput("x");

  const wide = view.render(120);
  const archiveRow = wide.findIndex((line) => /A Archive…/.test(stripAnsi(line)));
  assert.notEqual(archiveRow, -1);
  assert.doesNotMatch(stripAnsi(wide.join("\n")), /Close session/);
  view.handleInput(mousePressAtLine(archiveRow, stripAnsi(wide[archiveRow]!).indexOf("A Archive…") + 1));
  assert.match(stripAnsi(view.render(120).join("\n")), /Archive only/);
  view.handleInput("d");

  assert.deepEqual(events, ["archive:api:abandoned:pi-api", "archive:api:done:pi-api"]);
});

test("a stale Archive chooser refuses replaced or vanished targets for every choice", () => {
  for (const key of ["d", "x", "a"]) {
    const events: string[] = [];
    const api = { ...session("api", "api"), status: "waiting" as const, piSessionId: "pi-old" };
    const web = { ...session("web", "web"), status: "waiting" as const, piSessionId: "pi-web" };
    const controller = new SessionsController({ version: 1, sessions: [api, web] });
    const view = new SessionsView(controller, () => {}, {
      archiveSession: (id, closure) => { events.push(`archive:${id}:${closure ?? "only"}`); },
      deleteSession: (id) => { events.push(`delete:${id}`); },
      acknowledgeSession: (id) => { events.push(`ack:${id}`); },
    });
    const registry = controller.snapshot().registry;

    view.handleInput("A");
    registry.sessions[0]!.piSessionId = "pi-new";
    view.handleInput(key);
    assert.deepEqual(events, [], key);
    assert.match(stripAnsi(view.render(100).join("\n")), /target changed/, key);

    view.handleInput("A");
    registry.sessions.splice(0, 1);
    view.handleInput(key);
    assert.deepEqual(events, [], key);
    assert.match(stripAnsi(view.render(100).join("\n")), /target changed/, key);
  }
});

test("archived open parents record an outcome through A while Archive only stays a no-op", () => {
  const events: string[] = [];
  const archived = { ...session("old", "old"), bucket: "archived" as const, bucketChangedAt: 10, piSessionId: "pi-old" };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [archived] }), () => {}, {
    archiveSession: (id, closure, expected) => { events.push(`archive:${id}:${closure ?? "only"}:${expected.piSessionId}`); },
  });

  view.handleInput("A");
  view.handleInput("a");
  assert.deepEqual(events, []);
  assert.match(stripAnsi(view.render(100).join("\n")), /already Archived/);
  view.handleInput("A");
  view.handleInput("d");
  assert.deepEqual(events, ["archive:old:done:pi-old"]);
});

test("closed parents reopen only through U, block A and B, and children cannot archive", () => {
  const events: string[] = [];
  const closed = { ...session("done", "done"), status: "stopped" as const, closure: "done" as const, bucket: "archived" as const, bucketChangedAt: 10 };
  const parent = { ...session("parent", "parent"), status: "running" as const };
  const child = { ...session("child", "child"), status: "running" as const, kind: "subagent" as const, parentId: "parent", agentName: "scout" };
  const controller = new SessionsController({ version: 1, sessions: [parent, child, closed] });
  const view = new SessionsView(controller, () => {}, {
    archiveSession: (id) => { events.push(`archive:${id}`); },
    restoreSession: (id) => { events.push(`restore:${id}`); },
    backlogSession: (id) => { events.push(`backlog:${id}`); },
  });

  view.handleInput("\x1b[C");
  assert.equal(controller.selectSession("child"), true);
  view.handleInput("A");
  assert.deepEqual(events, []);
  assert.match(stripAnsi(view.render(100).join("\n")), /unavailable for subagents/);

  assert.equal(controller.selectSession("done"), true);
  for (const key of ["A", "B"]) {
    view.handleInput(key);
    const rendered = stripAnsi(view.render(100).join("\n"));
    assert.match(rendered, /Reopen it first/, key);
    assert.doesNotMatch(rendered, /Archive only/, key);
  }
  view.handleInput("C");
  assert.deepEqual(events, []);
  view.handleInput("U");
  assert.deepEqual(events, ["restore:done"]);
});

function requestSession(id: string, lastActivityAt: number): ManagedSession {
  return { ...session(id, id), status: "waiting", lastActivityAt,
    context: { version: 1, updatedAt: 2, attention: { requestId: `req-${id}`, kind: "blocked", text: "Need input" } } } as ManagedSession;
}

test("openNextRequest opens the top request other than the origin through the Enter path", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const events: string[] = [];
    const controller = new SessionsController({ version: 1, sessions: [session("plain", "plain"), requestSession("a", 30), requestSession("b", 20), requestSession("c", 10)] });
    const view = new SessionsView(controller, () => {}, {
      switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
      acknowledgeSession: (id, requestId) => { events.push(`ack:${id}:${requestId}`); },
    });

    assert.equal(view.openNextRequest("pi-agent-hub-a"), true);
    await new Promise((resolve) => setImmediate(resolve));

    assert.equal(controller.selected()?.id, "b");
    assert.deepEqual(events, ["ack:b:req-b", "switch:pi-agent-hub-b"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("openNextRequest stays on the dashboard when nothing else needs you", () => {
  const events: string[] = [];
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session("plain", "plain"), requestSession("a", 30)] }), () => {}, {
    switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    acknowledgeSession: (id) => { events.push(`ack:${id}`); },
  });

  assert.equal(view.openNextRequest("pi-agent-hub-a"), false);
  assert.deepEqual(events, []);
  assert.match(stripAnsi(view.render(100).join("\n")), /nothing else needs you/);
});

test("] cycles visible request rows without opening or acknowledging", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [session("plain", "plain"), requestSession("a", 30), requestSession("b", 20)] });
  const view = new SessionsView(controller, () => {}, {
    switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    acknowledgeSession: (id) => { events.push(`ack:${id}`); },
  });
  view.render(120);
  controller.selectSession("plain");

  view.handleInput("]");
  assert.equal(controller.selected()?.id, "a");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "b");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "a");
  assert.deepEqual(events, []);
});

test("] visits blockers before a newer ready handoff", () => {
  const ready = { ...requestSession("ready", 40), context: { version: 1, updatedAt: 2, attention: { requestId: "req-ready", kind: "ready", text: "Done" } } } as ManagedSession;
  const controller = new SessionsController({ version: 1, sessions: [session("plain", "plain"), ready, requestSession("a", 30)] });
  const view = new SessionsView(controller, () => {}, {});
  view.render(120);
  controller.selectSession("plain");

  view.handleInput("]");
  assert.equal(controller.selected()?.id, "a");
  view.handleInput("]");
  assert.equal(controller.selected()?.id, "ready");
});

test("] keeps the filter and reports when no request row is visible", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("plain", "plain"), requestSession("a", 30)] });
  const view = new SessionsView(controller, () => {}, {});
  controller.setFilter("plain");
  view.render(120);

  view.handleInput("]");

  assert.equal(controller.selected()?.id, "plain");
  assert.equal(controller.snapshot().filter, "plain");
  assert.match(stripAnsi(view.render(120).join("\n")), /no visible requests/);
});

test("hasAnimatingSelectedRow tracks the on-screen selected running row only", () => {
  const failing = Array.from({ length: 30 }, (_, index) => ({ ...session(`err-${index}`, `err ${index}`), status: "error" as const }));
  const running = { ...session("busy", "busy"), status: "running" as const };
  const controller = new SessionsController({ version: 1, sessions: [...failing, running] });
  controller.selectSession("err-0");
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 12 });

  view.render(120);
  assert.equal(view.hasAnimatingSelectedRow, false, "running row is off-screen");

  controller.selectSession("busy");
  view.render(120);
  assert.equal(view.hasAnimatingSelectedRow, true);

  view.handleInput("?");
  view.render(120);
  assert.equal(view.hasAnimatingSelectedRow, false, "help covers the fleet");
  view.handleInput("\x1b");

  view.handleInput(":");
  const uncovered = view.render(120).map(stripAnsi);
  assert.match(uncovered.at(-2) ?? "", /^▌\s+[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] busy/, "the windowed selected row sits below the palette");
  assert.equal(view.hasAnimatingSelectedRow, true, "a selected row below the palette stays visible");

  const topController = new SessionsController({ version: 1, sessions: [running, ...failing.slice(0, 2)] });
  topController.selectSession("busy");
  const topView = new SessionsView(topController, () => {}, { terminalRows: () => 12 });
  topView.render(120);
  assert.equal(topView.hasAnimatingSelectedRow, true);
  topView.handleInput(":");
  topView.render(120);
  assert.equal(topView.hasAnimatingSelectedRow, false, "the palette covers the selected row");
});

test("visible unselected runners and synthetic selections do not request animation frames", () => {
  const idle = session("idle", "idle");
  const running = { ...session("busy", "busy"), status: "running" as const };
  const starting = { ...session("starting", "starting"), status: "starting" as const };
  const controller = new SessionsController({ version: 1, sessions: [idle, running, starting] });
  const view = new SessionsView(controller, () => {});
  controller.selectSession("idle");
  const rendered = view.render(120);
  assert.ok(rendered.some(line => stripAnsi(line).includes("busy")));
  assert.equal(view.hasAnimatingSelectedRow, false);
  for (const id of ["busy", "starting"]) {
    controller.selectSession(id);
    view.render(120);
    assert.equal(view.hasAnimatingSelectedRow, true, id);
  }
  const activeHeader = view.render(120).findIndex(line => /^[ ▌][─▸]─ WORKING/.test(stripAnsi(line)));
  view.handleInput(mousePressAtLine(activeHeader, 23));
  view.render(120);
  assert.equal(view.hasAnimatingSelectedRow, false, "synthetic tier header cannot animate a stale session");
});

function tapFooterKey(view: SessionsView, lines: string[], key: string): void {
  const row = lines.length - 1;
  const footer = stripAnsi(lines[row] ?? "");
  const column = footer.indexOf(key === "Esc" || key === "Enter" ? key : `${key} `);
  assert.ok(column >= 0, `footer has ${key}: ${footer}`);
  view.handleInput(mousePressAtLine(row, column + 1));
}

test("phone footer taps follow the same dashboard key paths", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: manyViewSessions(3) }), () => {}, { terminalRows: () => 22, now: () => 0 });
  tapFooterKey(view, view.render(60), "?");
  assert.match(stripAnsi(view.render(60).join("\n")), /Session actions/);
});

test("phone coaching Next footer tap selects the next request without opening or acknowledging", () => {
  const events: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [requestSession("a", 30), requestSession("b", 20)] });
  const view = new SessionsView(controller, () => {}, {
    terminalRows: () => 22,
    initialViewState: { grouping: "project", cockpitOnboarding: { cohort: "new", phase: "learning" } },
    switchInsideTmux: (id) => { events.push(`switch:${id}`); },
    acknowledgeSession: (id) => { events.push(`ack:${id}`); },
  });
  const rendered = view.render(60);
  assert.equal(controller.selected()?.id, "a");
  tapFooterKey(view, rendered, "]");
  assert.equal(controller.selected()?.id, "b");
  assert.deepEqual(events, []);
});

test("phone dashboards render down to 30 columns", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: manyViewSessions(3) }), () => {}, { terminalRows: () => 20 });
  assert.match(stripAnsi(view.render(30).join("\n")), /session-0/);
  assert.match(stripAnsi(view.render(29).join("\n")), /pane too narrow/);
});

test("messages lead a frameless phone footer and its keycaps stay tappable", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: manyViewSessions(2) }), () => {}, { terminalRows: () => 20 });
  view.handleInput("P");
  const lines = view.render(44);
  assert.equal(lines.length, 20);
  assert.match(stripAnsi(lines.at(-1) ?? ""), /^ pin transport unavailable {2,}\] Next request\s*$/);
  view.handleInput(mousePressAtLine(lines.length - 1, 2));
  assert.equal(view.render(44).some((line) => /FILTERING/.test(stripAnsi(line))), false);
  tapFooterKey(view, view.render(44), "]");
  assert.match(stripAnsi(view.render(44).at(-1) ?? ""), /no visible requests/);
});

test("hidden pins leave pin mode so phones can open the workspace", () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: manyViewSessions(2) }), () => {}, {
    terminalRows: () => 20,
    sidePaneState: () => ({ slots: ["s0", undefined, undefined, undefined], capacity: 0, constrained: true, hidden: true, splitPercent: 50 }),
  });
  const fleet = view.render(44).map(stripAnsi);
  assert.match(fleet[0] ?? "", /^FLEET .*1 pin hidden/);
  view.handleInput("i");
  assert.match(stripAnsi(view.render(44).join("\n")), /^FLEET/m);
  assert.match(stripAnsi(view.render(44).join("\n")), /LIVE DETAILS/);
});

function followView(options: { sessions?: ManagedSession[]; following?: boolean; capacity?: number; slots?: (string | undefined)[]; events?: string[]; followDefault?: boolean } = {}) {
  const events = options.events ?? [];
  const controller = new SessionsController({ version: 1, sessions: options.sessions ?? [session("api", "api"), session("docs", "docs"), session("more", "more")] });
  let following = options.following ?? true;
  let followDefault = options.followDefault ?? false;
  const state = () => ({ slots: options.slots ?? (following ? ["api", undefined, undefined, undefined] : [undefined, undefined, undefined, undefined]),
    capacity: options.capacity ?? 2, constrained: false, splitPercent: 50, following });
  const view = new SessionsView(controller, () => {}, {
    ...(options.followDefault === undefined ? {} : { followPreference: {
      followDefault: () => followDefault,
      setFollowDefault: async (next: boolean) => { events.push(`follow-default:${next}`); followDefault = next; },
    } }),
    sidePaneState: state,
    followSidePane: (id) => { events.push(`follow:${id}`); following = true; return { kind: "following" }; },
    unfollowSidePane: () => { events.push("unfollow"); following = false; return { kind: "closed" }; },
    retargetFollow: (id) => { events.push(`retarget:${id}`); },
    focusFollow: (id) => { events.push(`focus-follow:${id}`); return { kind: "focused" }; },
    focusPinnedSession: (id) => { events.push(`focus-pin:${id}`); return { kind: "focused" }; },
    switchInsideTmux: (tmuxSession) => { events.push(`switch:${tmuxSession}`); },
    restart: (id) => { events.push(`restart:${id}`); },
    acknowledgeSession: (id) => { events.push(`ack:${id}`); },
    pinSidePane: (id) => { events.push(`pin:${id}`); return { kind: "pinned", session: `pi-agent-hub-${id}`, slot: 1 }; },
    assignSidePaneSlot: (id, slot) => { events.push(`assign:${id}:${slot}`); return { kind: "pinned", session: `pi-agent-hub-${id}`, slot }; },
    closeSidePane: (id) => { events.push(`close:${id}`); return { kind: "closed" }; },
    resizeSidePane: () => { events.push("resize"); return { kind: "resized", splitPercent: 60 }; },
  });
  return { controller, view, events, setFollowing: (value: boolean) => { following = value; } };
}

test("follow view opens by default and reopens on the live selection after its pane goes away", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const off = { ...session("off", "off"), status: "stopped" as const };
  const { controller, view, events, setFollowing } = followView({ following: false, followDefault: true,
    sessions: [session("api", "api"), session("docs", "docs"), off] });
  controller.selectSession("api");
  view.render(100);
  t.mock.timers.tick(200);
  assert.deepEqual(events, ["follow:api"]);

  // Archive, stop, or delete closes the follow pane; the next live selection gets it back.
  events.length = 0;
  setFollowing(false);
  controller.selectSession("off");
  view.render(100);
  t.mock.timers.tick(500);
  assert.deepEqual(events, [], "a non-live selection waits");
  controller.selectSession("docs");
  view.render(100);
  t.mock.timers.tick(200);
  assert.deepEqual(events, ["follow:docs"]);

  // Leaving with o is sticky until o is pressed again.
  events.length = 0;
  view.handleInput("o");
  view.render(100);
  t.mock.timers.tick(500);
  assert.deepEqual(events, ["unfollow"]);
});

test("follow default stays off when disabled and never auto-opens beside pins or below 100 columns", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const options of [
    { followDefault: false },
    { followDefault: true, slots: ["api", undefined, undefined, undefined] },
    { followDefault: true, capacity: 0 },
  ]) {
    const { view, events } = followView({ following: false, ...options });
    view.render(100);
    t.mock.timers.tick(500);
    assert.deepEqual(events, [], JSON.stringify(options));
  }
});

test("command palette toggles the persisted follow default", async () => {
  const { view, events } = followView({ following: false, followDefault: true, capacity: 0 });
  view.render(100);
  view.handleInput(":");
  for (const char of "follow view by default") view.handleInput(char);
  assert.match(stripAnsi(view.render(100).join("\n")), /Follow view by default: On/);
  view.handleInput("\r");
  await new Promise((done) => setImmediate(done));
  assert.deepEqual(events, ["follow-default:false"]);
  assert.match(stripAnsi(view.render(100).join("\n")), /follow view by default · Off/);
});

test("follow view retargets once after the selection settles and skips non-live rows", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const off = { ...session("off", "off"), status: "stopped" as const };
  const { controller, view, events } = followView({ sessions: [session("api", "api"), session("docs", "docs"), session("more", "more"), off] });
  controller.selectSession("api");
  view.render(100);
  t.mock.timers.tick(200);
  for (const id of ["docs", "more"]) { controller.selectSession(id); view.render(100); t.mock.timers.tick(50); }
  t.mock.timers.tick(200);
  assert.deepEqual(events.filter((event) => event.startsWith("retarget:")), ["retarget:api", "retarget:more"]);

  events.length = 0;
  controller.selectSession("docs");
  view.render(100);
  controller.selectSession("off");
  view.render(100);
  t.mock.timers.tick(500);
  assert.deepEqual(events, [], "a non-live selection cancels the pending retarget");
});

test("o toggles follow view and explains each refusal", () => {
  const started = followView({ following: false });
  started.controller.selectSession("docs");
  started.view.handleInput("o");
  started.view.handleInput("o");
  assert.deepEqual(started.events, ["follow:docs", "unfollow"]);

  const pinned = followView({ following: false, slots: ["api", undefined, undefined, undefined] });
  pinned.view.handleInput("o");
  assert.match(stripAnsi(pinned.view.render(100).join("\n")), /close pins first/);

  const narrow = followView({ following: false, capacity: 0 });
  narrow.view.handleInput("o");
  assert.match(stripAnsi(narrow.view.render(100).join("\n")), /follow view needs 100 columns/);

  const stopped = followView({ following: false, sessions: [{ ...session("off", "off"), status: "stopped" as const }] });
  stopped.view.handleInput("o");
  assert.match(stripAnsi(stopped.view.render(100).join("\n")), /select a live session to follow/);
  assert.deepEqual([...pinned.events, ...narrow.events, ...stopped.events], []);
});

test("Enter types into the follow pane on live rows, restarts stopped rows, and Open stays full screen", async () => {
  const oldTmux = process.env.TMUX;
  process.env.TMUX = "/tmp/tmux";
  try {
    const waiting = { ...session("api", "api"), status: "waiting" as const,
      context: { version: 1 as const, updatedAt: 2, attention: { requestId: "question-1", kind: "question" as const, text: "Choose release" } } };
    const off = { ...session("off", "off"), status: "stopped" as const };
    const { controller, view, events } = followView({ sessions: [waiting, off] });
    controller.selectSession("api");
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["focus-follow:api"]);
    assert.doesNotMatch(stripAnsi(view.render(130).join("\n")), /Open in Pi\s+Enter/, "Enter belongs to the follow pane while following");

    events.length = 0;
    view.handleInput(":");
    for (const char of "open in pi") view.handleInput(char);
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["ack:api", "switch:pi-agent-hub-api"], "palette Open goes full screen, never into the follow pane");

    events.length = 0;
    controller.selectSession("off");
    view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(events, ["restart:off"]);

    const plain = followView({ following: false });
    plain.controller.selectSession("docs");
    plain.view.handleInput("\r");
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(plain.events, ["switch:pi-agent-hub-docs"]);
  } finally {
    if (oldTmux === undefined) delete process.env.TMUX;
    else process.env.TMUX = oldTmux;
  }
});

test("pin commands and Conversation are refused while following", () => {
  const { controller, view, events } = followView();
  controller.selectSession("docs");
  for (const key of ["P", "2", "x", "+", "c"]) {
    view.handleInput(key);
    assert.match(stripAnsi(view.render(100).join("\n")), /leave follow view first \(o\)/, key);
  }
  assert.deepEqual(events.filter((event) => !event.startsWith("retarget:")), []);
});

test("follow view header, footer, and Help name the mode", () => {
  const { view } = followView();
  const rendered = stripAnsi(view.render(100).join("\n"));
  assert.match(rendered, /FOLLOWING/);
  assert.doesNotMatch(rendered, /PINNED FLEET|1 pinned/);
  assert.match(rendered, /Enter Type {4}o Leave/);
  view.handleInput("?");
  assert.match(stripAnsi(view.render(120).join("\n")), /Follow view on\/off · [^\n]*o│/);

  const controller = new SessionsController({ version: 1, sessions: [session("api", "api")] });
  const hidden = new SessionsView(controller, () => {}, {
    sidePaneState: () => ({ slots: ["api", undefined, undefined, undefined], capacity: 0, constrained: false, hidden: true, following: true, splitPercent: 50 }),
  });
  const narrow = stripAnsi(hidden.render(80).join("\n"));
  assert.match(narrow, /follow view hidden/);
  assert.doesNotMatch(narrow, /pin hidden/);
});

const ACCENT = "\u001b[38;2;122;162;247m";
const SELECTED_BG = "\u001b[48;2;51;64;94m";
const WARNING = "\u001b[38;2;224;175;104m";
const ERROR = "\u001b[38;2;247;118;142m";

function focusView(focus: "focused" | "unfocused" | undefined, clock: { now: number }) {
  const running = { ...session("api", "api"), status: "running" as const };
  const waiting = { ...session("docs", "docs"), status: "waiting" as const };
  const failed = { ...session("web", "web"), status: "error" as const };
  const controller = new SessionsController({ version: 1, sessions: [running, waiting, failed] });
  controller.selectSession("api");
  return new SessionsView(controller, () => {}, {
    now: () => clock.now,
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50, ...(focus ? { dashboardFocus: focus } : {}) }),
  }, darkTheme);
}

test("unfocused shared dashboard renders muted, keeping alert colors", () => {
  const clock = { now: 10_000 };
  const focused = focusView("focused", clock).render(120).join("\n");
  const quiet = focusView("unfocused", clock).render(120).join("\n");

  assert.ok(focused.includes(ACCENT) && focused.includes("\u001b[1m") && focused.includes(SELECTED_BG));
  assert.ok(!quiet.includes(ACCENT), "accent removed");
  assert.ok(!quiet.includes("\u001b[1m"), "bold removed");
  assert.ok(!quiet.includes(SELECTED_BG), "row tint removed");
  for (const alert of [WARNING, ERROR]) assert.equal(quiet.includes(alert), focused.includes(alert));
  assert.ok(quiet.includes(ERROR));
  assert.equal(stripAnsi(quiet), stripAnsi(focused).replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/g, "●"));
});

test("dashboard alone in its window renders as before", () => {
  const clock = { now: 10_000 };
  assert.equal(focusView(undefined, clock).render(120).join("\n"), focusView("focused", clock).render(120).join("\n"));
});

test("input restores full color at once and the fade returns after the grace period", () => {
  const clock = { now: 10_000 };
  const focused = focusView("focused", clock);
  focused.render(120);
  assert.equal(focused.hasAnimatingSelectedRow, true);
  const view = focusView("unfocused", clock);
  assert.ok(!view.render(120).join("\n").includes(ACCENT));
  assert.equal(view.hasAnimatingSelectedRow, false, "no spinner repaints while unfocused");
  view.handleInput("\u001b[<64;5;5M");
  assert.ok(view.render(120).join("\n").includes(ACCENT), "mouse input means focus");
  clock.now += 1_000;
  assert.ok(!view.render(120).join("\n").includes(ACCENT));
  view.handleInput("j");
  assert.ok(view.render(120).join("\n").includes(ACCENT), "key input means focus");
});

const SHARED_WINDOW = { slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50, dashboardFocus: "focused" as const };

function typingView(actions: SessionsViewActions, sessions = [session("api", "api")], shared = true) {
  const clock = { now: 10_000 };
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {}, {
    now: () => clock.now,
    sidePaneState: () => shared ? SHARED_WINDOW : { ...SHARED_WINDOW, dashboardFocus: undefined },
    ...actions,
  });
  const type = (keys: string, gap = 30) => { for (const key of keys) { clock.now += gap; view.handleInput(key); } };
  return { view, clock, controller, type, screen: () => stripAnsi(view.render(120).join("\n")) };
}

test("typing burst drops keys, dismisses what the first key opened, and ends after a pause", () => {
  let deleted: string | undefined;
  const { view, clock, type, screen } = typingView({ deleteSession: (id) => { deleted = id; } });

  type("d");
  assert.match(screen(), /Delete session/);
  type("d");
  assert.equal(deleted, undefined);
  assert.doesNotMatch(screen(), /Delete session/);
  assert.match(screen(), /Typing in the dashboard/);
  type("d\r", 200);
  assert.doesNotMatch(screen(), /Delete session/, "keys inside the quiet window stay dropped");
  clock.now += 600;
  view.handleInput("d");
  assert.match(screen(), /Delete session/, "a pause restores shortcuts");
});

test("typing burst closes a prompt the first key opened without keeping text", () => {
  const { type, screen } = typingView({ changeGroup: () => {} });

  type("g");
  assert.match(screen(), /Move to group/);
  type("xyz");
  assert.doesNotMatch(screen(), /Move to group/);
  assert.doesNotMatch(screen(), /xyz/);
});

test("typing burst cancels a theme preview through its own Escape path", () => {
  const cancelled: string[] = [];
  const { type, screen } = typingView({
    themeSettings: () => ({ names: ["dark", "light"], setting: "dark", syncPi: true }),
    cancelDashboardTheme: (setting) => { cancelled.push(setting); },
  });

  type("th");
  assert.deepEqual(cancelled, ["dark"]);
  assert.doesNotMatch(screen(), /Sync to Pi/);
});

test("typing burst stops pending picker and theme loads from opening late", async () => {
  let resolveSkills!: (items: { name: string; enabled: boolean }[]) => void;
  let resolveTheme!: (value: { names: string[]; setting: string; syncPi: boolean }) => void;
  const { clock, type, screen } = typingView({
    skills: () => new Promise((complete) => { resolveSkills = complete; }),
    themeSettings: () => new Promise((complete) => { resolveTheme = complete; }),
  });

  type("sx");
  resolveSkills([{ name: "alpha", enabled: false }]);
  await new Promise((complete) => setImmediate(complete));
  assert.doesNotMatch(screen(), /alpha/);
  clock.now += 1_000;
  type("tx");
  resolveTheme({ names: ["dark", "light"], setting: "dark", syncPi: true });
  await new Promise((complete) => setImmediate(complete));
  assert.doesNotMatch(screen(), /Sync to Pi/);
});

test("held navigation keys repeat without tripping the typing guard", () => {
  const sessions = Array.from({ length: 12 }, (_, index) => session(`s${index}`, `row${index}`));
  const { controller, type, screen } = typingView({}, sessions);
  const start = controller.snapshot().sessions.findIndex((row) => row.id === controller.selected()?.id);

  type("jjjjjjjjjj");
  const end = controller.snapshot().sessions.findIndex((row) => row.id === controller.selected()?.id);
  assert.equal(end - start, 10);
  assert.doesNotMatch(screen(), /Typing in the dashboard/);
});

test("typing into an already open prompt keeps every character", () => {
  const { clock, view, type, screen } = typingView({ changeGroup: () => {} });

  type("g");
  clock.now += 500;
  view.handleInput("\u0015");
  type("abcdef");
  assert.match(screen(), /abcdef/);
  assert.doesNotMatch(screen(), /Typing in the dashboard/);
});

test("dashboard alone in its window has no typing guard", () => {
  const { view, type, screen } = typingView({ changeGroup: () => {} }, [session("api", "api")], false);

  type("g");
  view.handleInput("\u0015");
  type("xyz");
  assert.match(screen(), /xyz/);
  assert.doesNotMatch(screen(), /Typing in the dashboard/);
});

test("observed focus loss fades at once, and the input grace ends with a redraw", async () => {
  const clock = { now: 10_000 };
  let focus: "focused" | "unfocused" = "focused";
  let renders = 0;
  const running = { ...session("api", "api"), status: "running" as const };
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [running] }), () => {}, {
    now: () => clock.now,
    requestRender: () => { renders += 1; },
    sidePaneState: () => ({ ...SHARED_WINDOW, dashboardFocus: focus }),
  }, darkTheme);

  view.render(120);
  view.handleInput("\u001b1");
  clock.now += 100;
  focus = "unfocused";
  assert.ok(!view.render(120).join("\n").includes(ACCENT), "input before the observed focus loss does not keep it bright");

  view.handleInput("\u001b2");
  assert.ok(view.render(120).join("\n").includes(ACCENT));
  clock.now += 999;
  renders = 0;
  view.render(120);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(renders > 0, "grace expiry requests a redraw");
  view.disposeInteraction();
});

test("double-clicking the side pane's card opens the selected session; one click there changes nothing", () => {
  const controller = new SessionsController({ version: 1, sessions: [session("quiet", "quiet"), { ...session("active", "active"), status: "running" as const }] });
  const opened: string[] = [];
  const view = new SessionsView(controller, () => {}, { switchInsideTmux: target => { opened.push(target); } });
  controller.selectSession("active");
  const rendered = view.render(160).map(stripAnsi);
  const separator = rendered[1]!.indexOf("│");
  assert.ok(separator > 0, rendered[1]);
  // The card's title row sits beside the roster's first row.
  assert.match(rendered[1]!.slice(separator), /active/);
  view.handleInput(mousePressAtLine(1, separator + 12));
  assert.deepEqual(opened, []);
  assert.equal(controller.selected()?.id, "active");
  view.handleInput(mousePressAtLine(1, separator + 12));
  assert.deepEqual(opened, ["pi-agent-hub-active"]);
});

test("C toggles the selected card's full message and resets when the selection moves", () => {
  // A handoff already read: the card shows its text under SAID.
  const sessions = [{ ...session("one", "one"), status: "idle" as const, acknowledgedAt: 2, context: { version: 1 as const, updatedAt: 1, attention: { kind: "ready" as const, text: "Shipped it." } } }, session("two", "two")];
  const controller = new SessionsController({ version: 1, sessions });
  const view = new SessionsView(controller, () => {});
  controller.selectSession("one");
  view.render(130);
  view.handleInput("C");
  assert.match(view.render(130).map(stripAnsi).join("\n"), /C Fold/);
  view.handleInput("C");
  assert.doesNotMatch(view.render(130).map(stripAnsi).join("\n"), /C Fold/);
  view.handleInput("C");
  controller.selectSession("two");
  view.render(130);
  controller.selectSession("one");
  assert.doesNotMatch(view.render(130).map(stripAnsi).join("\n"), /C Fold/);
});

test("moving the selection reads the new card's live state at once, not on the next refresh tick", async () => {
  const reads: string[] = [];
  const controller = new SessionsController({ version: 1, sessions: [readySession("api", "api"), readySession("docs", "docs")] });
  controller.selectSession("api");
  const view = new SessionsView(controller, async () => {}, {
    interactionTarget,
    loadInteractionState: async (target) => { reads.push(target.managedId); return { questionProtocol: false, pending: [], lastMessage: `said by ${target.managedId}` }; },
  });
  view.render(130);
  await view.refreshInteraction();
  view.handleInput("j");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.selected()?.id, "docs");
  assert.deepEqual(reads, ["api", "docs"]);
  assert.match(stripAnsi(view.render(130).join("\n")), /said by docs/);
  // A key that keeps the selection reads nothing new.
  view.handleInput("?");
  view.handleInput("\u001b");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reads, ["api", "docs"]);
});

test("overflowing fleet shows a selected tier heading once and keeps the archive disclosure", () => {
  const sessions = [
    ...Array.from({ length: 20 }, (_, index) => ({ ...session(`quiet-${index}`, `quiet-${index}`), lastActivityAt: 1000 - index })),
    ...Array.from({ length: 12 }, (_, index) => ({ ...session(`arch-${index}`, `arch-${index}`), bucket: "archived" as const, bucketChangedAt: 700 - index })),
  ];
  const view = new SessionsView(new SessionsController({ version: 1, sessions }), () => {}, { terminalRows: () => 30 });
  let sawArchivedHeading = false;
  for (let step = 0; step < 40; step += 1) {
    const rendered = view.render(140).map(stripAnsi);
    for (const tier of ["RESTING", "ARCHIVED"]) {
      assert.ok(rendered.filter((line) => line.includes(`── ${tier} `)).length <= 1, `step ${step} repeats ${tier}`);
    }
    if (rendered.some((line) => line.startsWith("▌── ARCHIVED"))) {
      sawArchivedHeading = true;
      assert.match(rendered.join("\n"), /… 7 older archived/);
    }
    view.handleInput("j");
  }
  assert.ok(sawArchivedHeading);
});

test("a lifecycle-only filter keeps the archive preview; a text filter shows every match", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, `archive-${index}`),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const controller = new SessionsController({ version: 1, sessions: archived });
  const view = new SessionsView(controller, () => {});

  controller.setFilter("lifecycle:active,archived");
  const lifecycleOnly = stripAnsi(view.render(80).join("\n"));
  assert.match(lifecycleOnly, /… 2 older archived/);
  assert.doesNotMatch(lifecycleOnly, /archive-6/);

  controller.setFilter("lifecycle:active,archived archive");
  const searched = stripAnsi(view.render(80).join("\n"));
  assert.doesNotMatch(searched, /older archived/);
  assert.match(searched, /archive-6/);
});

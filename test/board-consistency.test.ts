import { interactionTarget } from "../src/app/session-interaction.js";
import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { DashboardShortcut } from "../src/core/dashboard-shortcuts.js";
import type { RuntimeSession, SessionAttention } from "../src/core/types.js";
import { renderSessions, type SessionsLayout } from "../src/tui/layout.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";
import { cardRows, dockStart, titleRow, viewOf } from "./tui-helpers.js";

const steps = [
  { id: "plan", short: "PL", label: "Plan" },
  { id: "execute", short: "EX", label: "Execute" },
  { id: "review", short: "RV", label: "Review" },
  { id: "reflect", short: "RF", label: "Reflect" },
  { id: "commit", short: "CM", label: "Commit" },
];
const at = (activeIndex: number, currentStepComplete = false) => ({ steps, activeIndex, updatedAt: 1, ...(currentStepComplete ? { currentStepComplete } : {}) });
function session(id: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: `Card ${id}`, group: "data", cwd: "/tmp/data", tmuxSession: id, status: "idle",
    createdAt: 1, updatedAt: 1, lastActivityAt: 1, workflow: at(1), ...overrides };
}
const asks = (kind: SessionAttention["kind"], text: string) => ({ status: "waiting" as const, context: { version: 1 as const, updatedAt: 1, attention: { kind, text, requestId: `r-${text}` } } });
const child = (id: string, parentId: string, overrides: Partial<RuntimeSession> = {}) => session(id, { kind: "subagent", parentId, agentName: `helper-${id}`, workflow: undefined, ...overrides });
function render(sessions: RuntimeSession[], width: number, input: Partial<BuildRenderModelInput> = {}) {
  const selectedId = input.selectedId ?? sessions[0]!.id;
  const commands = buildDashboardCommands({ sessions, selectedId, capabilities: { openSession: true } });
  return renderSessions(buildRenderModel({ sessions, selectedId, width, height: 50, now: 100_000, grouping: "stage", guidanceHidden: true,
    workspaceCommands: selectWorkspaceCommands(sessions.find((row) => row.id === selectedId)!, commands, 3), ...input }), darkTheme);
}
const plain = (layout: SessionsLayout) => layout.lines.map(stripAnsi);
const headings = (layout: SessionsLayout) => plain(layout).find((line) => /PLAN \d/.test(line))!;
const STEP_TITLES = ["PLAN", "EXECUTE", "REVIEW", "REFLECT", "COMMIT"];

test("every step keeps one column at one place, whatever fills or empties it", () => {
  for (const width of [118, 163, 200, 250]) {
    const places = [[session("a")], [session("a", { workflow: at(4) })], steps.map((_, index) => session(`s${index}`, { workflow: at(index) }))].map((sessions) => {
      const heading = headings(render(sessions, width));
      const columns = STEP_TITLES.map((title) => heading.indexOf(title));
      assert.equal(new Set(columns.slice(1).map((column, index) => column - columns[index]!)).size, 1, heading);
      return columns.join();
    });
    assert.equal(new Set(places).size, 1, `${width}: ${places}`);
  }
  // An occupied step is bold text, an empty one muted with its 0; neither is green.
  const heading = render([session("a")], 120).lines.find((line) => stripAnsi(line).includes("EXECUTE 1"))!;
  assert.ok(heading.includes("\u001b[1mEXECUTE\u001b[22m"), heading);
  assert.ok(heading.includes(styleToken(darkTheme, "muted", "REFLECT 0")), heading);
});

test("lanes stack below the columns' width, with the empty steps on one line", () => {
  const layout = render([session("a"), session("b", { workflow: at(4) }), session("plain", { workflow: undefined })], 117);
  const text = plain(layout).join("\n");
  assert.match(text, /── EXECUTE 1 ─+[\s\S]*── COMMIT 1 ─+[\s\S]*Empty: Plan, Review, Reflect\s*\n[\s\S]*── OTHER ACTIVE 1 ─+/);
  assert.match(cardRows(layout, "a")[0]!, /data · Card a/);
  assert.equal(layout.cells.length, 0);
});

test("a request or fault leads its card and wraps; other cards lead with the project", () => {
  const long = "Which changelog section wins when two releases touch the same feature in one week?";
  const layout = render([
    session("ask", asks("question", long)), session("rdy", asks("ready", "Done")), session("blk", asks("blocked", "No account")),
    session("err", { status: "error", error: "provider returned 529" }), session("run", { status: "running", activity: { current: { tool: "read", detail: "docs/a.md", at: 1 } } }),
  ], 120);
  const ask = cardRows(layout, "ask");
  assert.match(ask[0]!, /^▌\? ASKS Which/);
  assert.equal(ask.length, 5);
  assert.deepEqual(ask.map((row) => row.includes("…")), [false, false, true, false, false]);
  assert.match(ask[3]!, /^▌data\s+1m$/);
  assert.match(ask[4]!, /^▌Card ask$/);
  assert.match(cardRows(layout, "rdy")[0]!, /⚑ READY Done/);
  assert.match(cardRows(layout, "blk")[0]!, /! BLOCKED No/);
  assert.match(cardRows(layout, "err")[0]!, /× ERROR provider/);
  assert.deepEqual(cardRows(layout, "run").map((row) => row.trim().replace(/\s+/g, " ")), ["● data 1m", "Card run", "read docs/a.md"]);
  // Under pressure the third row goes and two stay.
  const tight = render(["1", "2", "3", "4", "5", "6"].map((id) => session(id, asks("question", `${id} ${long}`))), 120, { height: 30 });
  assert.equal(cardRows(tight, "1").length, 4);
  // Stacked, the evidence sits under the title row on one line.
  const stacked = cardRows(render([session("ask", asks("question", long))], 100), "ask");
  assert.match(stacked[0]!, /\? data · Card ask/);
  assert.match(stacked[1]!, /ASKS Which changelog section wins when two releases/);
});

test("a finished step shows beside the title in every state, and only a resting card says what follows", () => {
  for (const width of [120, 90]) {
    const layout = render([
      session("rest", { workflow: at(1, true) }), session("last", { workflow: at(4, true) }),
      session("busy", { workflow: at(1, true), status: "running", activity: { current: { tool: "bash", detail: "npm test", at: 1 } } }),
      session("ask", { workflow: at(1, true), ...asks("question", "Merge?") }),
    ], width);
    for (const id of ["rest", "last", "busy", "ask"]) assert.match(cardRows(layout, id).join("\n"), new RegExp(`Card ${id} ✓`), `${width} ${id}`);
    assert.match(cardRows(layout, "rest").join("\n"), /Done · next Review/);
    assert.match(cardRows(layout, "last").join("\n"), /Done · last step/);
    assert.match(cardRows(layout, "busy").join("\n"), /npm test/);
    assert.doesNotMatch(cardRows(layout, "busy").join("\n") + cardRows(layout, "ask").join("\n"), /Done/);
    assert.match(plain(layout).find((line) => /EXECUTE 3/.test(line))!, /EXECUTE 3.*\?1 ✓3 ●1/);
  }
});

test("a lane's signals drop live work first, then finished steps, when its column is narrow", () => {
  const many = (kind: string, count: number, overrides: Partial<RuntimeSession>) => Array.from({ length: count }, (_, index) => session(`${kind}${index}`, overrides));
  const sessions = [...many("q", 10, asks("question", "x")), ...many("e", 10, { status: "error" }), ...many("d", 10, { workflow: at(1, true) }), ...many("r", 10, { status: "running" })];
  assert.match(headings(render(sessions, 118)), /EXECUTE 40\s+\?10 ×10\s+REVIEW/);
  assert.match(headings(render(sessions, 160)), /EXECUTE 40\s+\?10 ×10 ✓10 ●10\s+REVIEW/);
});

test("hidden child requests are the child's, ahead of the tree and the age, and leave once shown", () => {
  const sessions = [session("p", { status: "running" }), child("k", "p", asks("question", "child?")), child("w", "p", { status: "running" })];
  const hidden = render(sessions, 160);
  assert.match(cardRows(hidden, "p")[0]!, /data\s+\?1 child ▸ ↳1 1m$/);
  assert.match(headings(hidden), /EXECUTE 1\s+●1\s+REVIEW/);
  assert.match(cardRows(render(sessions, 90), "p")[0]!, /\?1 child\s+1m$/);
  const shown = render(sessions, 160, { expandedBoardParentIds: new Set(["p"]) });
  assert.doesNotMatch(cardRows(shown, "p")[0]!, /\?1/);
  // Subagents sit under their card, in its column.
  assert.equal(titleRow(shown, "k"), titleRow(shown, "p") + cardRows(shown, "p").length);
});

test("OTHER ACTIVE spans the board, pairs wide cards, and a card on another workflow names its own step", () => {
  const other = { steps: [{ id: "discover", short: "DS", label: "Discover" }], activeIndex: 0, updatedAt: 3 };
  const sessions = [session("a"), session("b"), session("alt", { workflow: other }), session("none", { workflow: undefined })];
  const paired = render(sessions, 140);
  assert.equal(titleRow(paired, "alt"), titleRow(paired, "none"));
  const row = plain(paired)[titleRow(paired, "alt")]!;
  assert.match(row, /data · Card alt\s+Discover\s+1m\s+○ data · Card none\s+1m/);
  const single = render(sessions, 120);
  assert.notEqual(titleRow(single, "alt"), titleRow(single, "none"));
  // Without a canonical workflow it is the whole board.
  const alone = render([session("none", { workflow: undefined })], 160);
  assert.match(plain(alone).join("\n"), /── OTHER ACTIVE 1/);
  assert.doesNotMatch(plain(alone).join("\n"), /Empty:|PLAN/);
});

test("the preview is the fleet's card: docked, then beside the board once every column fits there", () => {
  const sessions = [session("a", { ticketSubtitle: "x" } as Partial<RuntimeSession>)];
  for (const width of [60, 90, 120, 162]) {
    const layout = render(sessions, width);
    assert.equal(layout.pane, undefined, `${width}`);
    assert.ok(dockStart(layout) > 0, `${width}`);
    assert.equal(layout.listWidth, width);
  }
  for (const [width, cells] of [[163, 44], [199, 44], [200, 60]] as const) {
    const layout = render(sessions, width);
    assert.equal(layout.pane?.x, width - cells + 1, `${width}`);
    assert.equal(dockStart(layout), -1);
  }
  const card = render(sessions, 163);
  assert.ok(card.cardCommandHits.some((hit) => hit.commandId === "action:a:open" && hit.x >= card.pane!.x));
});

test("selection plates and stripes one card in one column and never changes the board's shape", () => {
  const sessions = steps.flatMap((_, index) => ["x", "y", "z"].map((id) => session(`${id}${index}`, { workflow: at(index), ...(id === "y" ? asks("question", `Choose ${index} of the two layouts for the index?`) : {}) })));
  const shapes = sessions.map(({ id }) => {
    const layout = render(sessions, 170, { selectedId: id });
    assert.ok(cardRows(layout, id).every((row) => row.startsWith("▌")), id);
    for (const other of sessions) if (other.id !== id) assert.ok(cardRows(layout, other.id).every((row) => !row.includes("▌")), `${id} ${other.id}`);
    return JSON.stringify(sessions.map((row) => [titleRow(layout, row.id), cardRows(layout, row.id).length]));
  });
  assert.equal(new Set(shapes).size, 1);
});

test("each column windows itself around the selection and counts what it hides", () => {
  const deep = Array.from({ length: 12 }, (_, index) => session(`d${index}`, { lastActivityAt: 100 - index }));
  const sessions = [...deep, session("lone", { workflow: at(3) })];
  for (const { id } of deep) {
    const layout = render(sessions, 120, { selectedId: id, height: 30 });
    const shown = deep.filter((row) => titleRow(layout, row.id) >= 0).length;
    const text = plain(layout).join("\n");
    const [above, below] = [/↑ (\d+) above/, /↓ (\d+) below/].map((pattern) => Number(pattern.exec(text)?.[1] ?? 0));
    assert.equal(above! + shown + below!, 12, `${id}\n${text}`);
    assert.ok(titleRow(layout, id) >= 0, id);
    assert.ok(titleRow(layout, "lone") >= 0, id);
  }
});

test("pins and an open conversation keep a board: stacked beside pins, columns above the conversation", () => {
  const sessions = [session("a"), session("b", { workflow: at(2) })];
  const pinned = render(sessions, 160, { pinSlots: ["a"], pinCapacity: 2 });
  assert.match(plain(pinned).join("\n"), /── EXECUTE 1 ─/);
  assert.equal(pinned.pane, undefined);
  assert.match(cardRows(pinned, "a")[0]!, /▢1 data · Card a/);
  const talking = render(sessions, 200, { compactRows: true, height: 16 });
  assert.match(headings(talking), /PLAN 0.*EXECUTE 1.*REVIEW 1/);
  assert.equal(talking.pane, undefined);
  assert.equal(talking.listWidth, 200);
});

test("the board fits every width and height, also with an orchestrator and wide characters", () => {
  const sessions = [
    session("orch", { workflow: undefined, title: "日本語のタイトル ".repeat(4), worktreePath: "/tmp/wt", worktreeBranch: "feature", unopened: true, orchestration: { ticketIds: ["t-1", "t-2"] },
      lens: { run: { label: "Epic", nodes: [{ label: "t-1 RV", state: "active" }, { label: "t-2", state: "pending" }] } } } as Partial<RuntimeSession>),
    session("ask", { ...asks("question", "どちらのレイアウトを先に出しますか？ ".repeat(4)), group: "a-very-long-project-name-that-cannot-fit" }),
    session("done", { workflow: at(4, true) }), child("k", "ask", { status: "running" }),
  ];
  for (let width = 30; width <= 260; width += 7) for (const height of [4, 9, 16, 24, 40]) {
    const layout = render(sessions, width, { height, selectedId: "ask", expandedBoardParentIds: new Set(["ask"]) });
    assert.equal(layout.lines.length, height);
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}x${height}: ${stripAnsi(line)}`);
    if (height > 4) assert.ok(titleRow(layout, "ask") >= 0, `${width}x${height}`);
  }
});

const press = (x: number, y: number) => `\u001b[<0;${x};${y}M`;
const wheel = (delta: 1 | -1, x: number, y: number) => `\u001b[<${delta > 0 ? 65 : 64};${x};${y}M`;
function boardView(sessions: RuntimeSession[], width: number, options: { dashboardShortcuts?: DashboardShortcut[]; sidePaneState?: () => unknown } = {}) {
  let now = 1_000;
  const opened: string[] = [];
  const { controller, view } = viewOf(sessions, { now: () => now, terminalRows: () => 50, initialViewState: { grouping: "stage" }, switchInsideTmux: (name: string) => { opened.push(name); return true; }, ...options } as never);
  const text = () => view.render(width).map(stripAnsi);
  text();
  /** The screen position of a card's title text. */
  const find = (title: string) => {
    const lines = text();
    const y = lines.findIndex((line) => line.includes(title));
    return { x: lines[y]!.indexOf(title) + 1, y: y + 1 };
  };
  return { view, controller, text, find, opened, selected: () => controller.snapshot().selectedId, wait: (ms: number) => { now += ms; } };
}

test("a click selects the card under the pointer in any column or pair, and a second one opens it", () => {
  const previous = process.env.TMUX;
  process.env.TMUX = "test";
  try {
    const sessions = [session("a"), session("b", { workflow: at(2) }), session("c", { workflow: at(4) }), session("o", { workflow: undefined }), session("p", { workflow: undefined })];
    for (const width of [120, 170, 250]) {
      const board = boardView(sessions, width);
      for (const id of ["b", "c", "a", "p", "o"]) {
        const { x, y } = board.find(`Card ${id}`);
        board.view.handleInput(press(x, y));
        assert.equal(board.selected(), id, `${width} ${id}`);
        board.wait(1_000);
      }
      // The cells beside a card belong to no card.
      const { x, y } = board.find("Card b");
      board.view.handleInput(press(x - 3, y));
      assert.equal(board.selected(), "o");
      board.view.handleInput(press(x, y));
      board.text();
      board.view.handleInput(press(x, y));
      assert.deepEqual(board.opened, ["b"], `${width}`);
    }
  } finally { if (previous === undefined) delete process.env.TMUX; else process.env.TMUX = previous; }
});

test("the wheel stays in the lane under the pointer; j and k go through every card in board order", () => {
  const sessions = [session("a1", { lastActivityAt: 3 }), session("a2", { lastActivityAt: 2 }), session("b1", { workflow: at(2), lastActivityAt: 3 }), session("b2", { workflow: at(2), lastActivityAt: 2 })];
  const board = boardView(sessions, 120);
  const { x, y } = board.find("Card b1");
  const turns = [1, 1, 1, -1, -1].map((delta) => { board.view.handleInput(wheel(delta as 1 | -1, x, y)); board.text(); return board.selected(); });
  assert.deepEqual(turns, ["b1", "b2", "b2", "b1", "b1"]);
  board.controller.selectSession("a1");
  assert.deepEqual(["j", "j", "j", "j", "k"].map((key) => { board.view.handleInput(key); return board.selected(); }), ["a2", "b1", "b2", "a1", "b2"]);
});

test("h and l go to the first card of the next lane with cards, unless a configured shortcut owns the key", () => {
  const sessions = [session("a1", { lastActivityAt: 3 }), session("a2", { lastActivityAt: 2 }), session("c", { workflow: at(4) }), session("o", { workflow: undefined })];
  const walk = (board: ReturnType<typeof boardView>, keys: string[]) => keys.map((key) => { board.view.handleInput(key); board.text(); return board.selected(); });
  const board = boardView(sessions, 120);
  board.controller.selectSession("a2");
  assert.deepEqual(walk(board, ["l", "l", "l", "h", "h", "h"]), ["c", "o", "o", "c", "a1", "a1"]);
  assert.match(board.text().join("\n"), /h\/l Lane/);
  const configured = boardView(sessions, 120, { dashboardShortcuts: [{ key: "l", send: "/log" }] });
  configured.controller.selectSession("a1");
  assert.deepEqual(walk(configured, ["l"]), ["a1"]);
  assert.doesNotMatch(configured.text().join("\n"), /h\/l Lane/);
  // In the fleet the keys do nothing and refuse nothing.
  board.view.handleInput("S");
  const before = board.text();
  board.view.handleInput("l");
  assert.deepEqual(board.text(), before);
});

test("a held lane key repeats on the board only, and never sends a configured shortcut twice", async () => {
  const live = (id: string, step: number) => session(id, { workflow: at(step), piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: id } });
  const sessions = [live("a", 1), live("b", 2), live("c", 4)];
  for (const grouping of ["stage", "project"] as const) for (const key of ["h", "l"]) for (const configured of [true, false]) {
    let now = 10_000;
    const sent: string[] = [];
    const { controller, view } = viewOf(sessions, {
      now: () => now, terminalRows: () => 40, initialViewState: { grouping },
      sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50, dashboardFocus: "focused" }),
      ...(configured ? { dashboardShortcuts: [{ key, send: "/log" }], interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }), runDashboardShortcut: (_id: string, shortcut: DashboardShortcut) => { sent.push(shortcut.send); } } : {}),
    } as never);
    controller.selectSession(key === "l" ? "a" : "c");
    await view.refreshInteraction();
    view.render(120);
    for (let press = 0; press < 2; press += 1) { now += 30; view.handleInput(key); await new Promise((done) => setImmediate(done)); }
    const name = `${grouping} ${key} ${configured ? "configured" : "free"}`;
    const guarded = /Typing in the dashboard/.test(view.render(120).map(stripAnsi).join("\n"));
    assert.deepEqual(sent, configured ? ["/log"] : [], name);
    assert.equal(guarded, configured || grouping === "project", name);
    if (!configured && grouping === "stage") assert.equal(controller.snapshot().selectedId, key === "l" ? "c" : "a", name);
  }
});

test("a producer step called other-active keeps its own lane beside the synthetic one", () => {
  const odd = { steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "other-active", short: "OA", label: "Tidy" }], updatedAt: 1 };
  for (const width of [40, 140]) for (const activeIndex of [0, 1]) {
    const layout = render([session("step", { workflow: { ...odd, activeIndex } }), session("free", { workflow: undefined })], width);
    const text = plain(layout).join("\n");
    assert.match(text, /OTHER ACTIVE 1/, text);
    assert.match(text, activeIndex ? /TIDY 1/ : width > 100 ? /TIDY 0/ : /Empty: Tidy/, text);
    for (const id of ["step", "free"]) assert.ok(titleRow(layout, id) >= 0, `${id}: ${text}`);
    assert.equal(text.match(/Card free/g)!.length, 1, text);
  }
});

test("a delivery receipt leaves live work and its count on the card and shows in the preview", () => {
  const workflow = { ...at(1), lens: { progress: { completed: 2, total: 5 } } };
  const busy = (id: string, overrides: Partial<RuntimeSession> = {}) => session(id, { status: "running", workflow, activity: { current: { tool: "read", detail: "docs/a.md", at: 1 } }, ...overrides });
  for (const width of [90, 120, 170]) for (const overrides of [{}, { workflow: undefined }]) {
    const sessions = [busy("a", overrides), busy("b", overrides)];
    const input = { selectedId: "b" };
    const layout = render(sessions, width, { ...input, deliveryResults: new Map([["a", "Accepted"], ["b", "Accepted"]]) });
    const without = render(sessions, width, input);
    for (const id of ["a", "b"]) assert.deepEqual(cardRows(layout, id), cardRows(without, id), `${width} ${id}`);
    assert.match(cardRows(layout, "a").join("\n"), /read docs\/a\.md/);
    assert.equal(plain(layout).join("\n").match(/Accepted/g)?.length, 1, plain(layout).join("\n"));
  }
});

/** Presses that land inside a tmux session, where a double-click opens the session. */
function insideTmux(run: () => void) {
  const previous = process.env.TMUX;
  process.env.TMUX = "test";
  try { run(); } finally { if (previous === undefined) delete process.env.TMUX; else process.env.TMUX = previous; }
}

test("the empty half beside an unpaired card belongs to no card", () => insideTmux(() => {
  const sessions = [session("a"), ...["o1", "o2", "o3"].map((id, index) => session(id, { workflow: undefined, lastActivityAt: 9 - index }))];
  const board = boardView(sessions, 140);
  board.controller.selectSession("a");
  const { x, y } = board.find("Card o3");
  for (let clicks = 0; clicks < 2; clicks += 1) { board.view.handleInput(press(130, y)); board.text(); }
  assert.deepEqual([board.selected(), board.opened], ["a", []]);
  board.view.handleInput(press(x, y));
  assert.equal(board.selected(), "o3");
}));

test("on a stacked board, also beside pins or a followed session, the wheel stays in the lane under the pointer", () => {
  const sessions = [session("a1", { lastActivityAt: 3 }), session("a2", { lastActivityAt: 2 }), session("b1", { workflow: at(2), lastActivityAt: 3 }), session("b2", { workflow: at(2), lastActivityAt: 2 }), session("o", { workflow: undefined })];
  const pane = { capacity: 2, constrained: false, splitPercent: 50 };
  for (const sidePaneState of [undefined, () => ({ ...pane, slots: ["a1", undefined, undefined, undefined] }), () => ({ ...pane, slots: ["a1", undefined, undefined, undefined], following: true })]) {
    const board = boardView(sessions, 80, sidePaneState ? { sidePaneState } : {});
    board.controller.selectSession("a1");
    const { x, y } = board.find("Card b1");
    const turns = [1, 1, 1, -1, -1].map((delta) => { board.view.handleInput(wheel(delta as 1 | -1, x, y)); board.text(); return board.selected(); });
    assert.deepEqual(turns, ["b1", "b2", "b2", "b1", "b1"]);
  }
  // Areas follow a scrolled window: each covers only rows of its own lane.
  const many = steps.flatMap((_, index) => [0, 1, 2].map((n) => session(`s${index}${n}`, { workflow: at(index) })));
  for (const selectedId of ["s00", "s21", "s42"]) {
    const layout = render(many, 90, { selectedId, height: 24 });
    assert.ok(layout.lanes.length > 0);
    for (const lane of layout.lanes) for (let row = lane.top; row < lane.bottom; row += 1) {
      const target = layout.rowTargets[row];
      if (target && "id" in target) assert.ok(lane.ids.includes(target.id), `${selectedId} row ${row}`);
    }
  }
});

test("a notice over the last row of a short window takes that row from the card under it", () => insideTmux(() => {
  const sessions = Array.from({ length: 4 }, (_, index) => session(`s${index}`, { lastActivityAt: 9 - index }));
  const covered = new Set<string>();
  for (const grouping of ["stage", "project"] as const) for (const width of [40, 80, 120, 170]) for (const filter of [undefined, "Card"]) for (const height of [2, 4, 5, 6]) {
    const opened: string[] = [];
    const { controller, view } = viewOf(sessions, { now: () => 1_000, terminalRows: () => height, initialViewState: { grouping }, switchInsideTmux: (name: string) => { opened.push(name); return true; } } as never);
    if (filter) controller.setFilter(filter);
    view.render(width);
    view.setMessage("Something to read");
    const lines = view.render(width).map(stripAnsi);
    if (lines.at(-1)!.trim() !== "Something to read") continue;
    covered.add(grouping);
    const before = controller.snapshot().selectedId;
    for (const x of [6, 30, width - 5]) for (let clicks = 0; clicks < 2; clicks += 1) view.handleInput(press(x, lines.length));
    assert.deepEqual([controller.snapshot().selectedId, opened], [before, []], `${grouping} ${width}x${height}: ${lines.join("\n")}`);
  }
  assert.equal(covered.size, 2);
}));

test("a lane's running count includes sessions that are starting", () => {
  for (const width of [90, 120]) assert.match(plain(render([session("a", { status: "running" }), session("b", { status: "starting" })], width)).join("\n"), /EXECUTE 2[ ─]+●2/);
});

test("Repo Backlog rows keep their workflow rail", () => {
  const row = (width: number) => {
    const layout = renderSessions(buildRenderModel({ sessions: [session("backlog", { bucket: "backlog" })],
      width, fleetGrouping: "repo", selectedRepo: "/tmp/data", now: 100_000 }));
    const index = layout.rowTargets.findIndex(target => target?.kind === "session" && target.id === "backlog");
    return stripAnsi(layout.lines[index]!).slice(0, layout.listWidth);
  };
  // The full rail needs 120 columns, where the list beside the card is 50 cells, so rows keep the compact step.
  assert.match(row(99), /Card backlog\s+backlog · RESTING · ◉EX · 1m$/);
  // The 50-cell list keeps the compact step before the lifecycle words.
  assert.match(row(160), /Card backlog\s+◉EX$/);
});

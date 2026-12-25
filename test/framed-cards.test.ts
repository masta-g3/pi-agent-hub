import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildRenderModel } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { darkTheme, stripAnsi, styleToken } from "../src/tui/theme.js";
import type { RuntimeSession } from "../src/core/types.js";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import { SessionsView } from "../src/tui/sessions-view.js";
const session: RuntimeSession = { id: "s", title: "Selected request", cwd: "/tmp/repo", group: "cards", tmuxSession: "s", status: "waiting", piSessionId: "pi", interaction: { version: 1, instanceId: "instance" }, createdAt: 1, updatedAt: 1,
  context: { version: 1, updatedAt: 1, ticket: { id: "t", subtitle: "Keep the task" }, attention: { kind: "ready", text: "Review these results", requestId: "ready" } },
  workflow: { updatedAt: 1, activeIndex: 1, steps: [{ id: "p", short: "PL", label: "Plan" }, { id: "e", short: "EX", label: "Execute" }] } };
function render(width: number, extra: Partial<Parameters<typeof buildRenderModel>[0]> = {}) {
  const commands = buildDashboardCommands({ sessions: [session], selectedId: "s", capabilities: { openSession: true, sendMessage: true } });
  return renderSessions(buildRenderModel({ sessions: [session], selectedId: "s", width, height: 30, guidanceHidden: true, workspaceCommands: selectWorkspaceCommands(session, commands, 3), ...extra }), darkTheme);
}
const STRIPE = "▌";
/** The first row below the dock rule, or the line count when nothing is docked. */
function dockStart(layout: ReturnType<typeof render>): number {
  const rule = layout.lines.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(stripAnsi(line).trim()));
  return rule < 0 ? layout.lines.length : rule + 1;
}
/** Docked card rows: rows below the dock rule whose target is the session and that start with the stripe. */
function cardRows(layout: ReturnType<typeof render>, id = "s"): number[] {
  const start = dockStart(layout);
  return layout.lines.flatMap((line, index) => {
    const target = layout.rowTargets[index];
    return index >= start && target && "id" in target && target.id === id && stripAnsi(line).startsWith(STRIPE) ? [index] : [];
  });
}

/** At 100+ the selected card is a pane right of the roster's `│`: its text per body row, blank rows kept. */
function paneRows(layout: ReturnType<typeof render>): string[] | undefined {
  const plain = layout.lines.map(stripAnsi);
  // The pane starts on the list's first row, below the header band and any blank row under it.
  const start = plain.findIndex((line, index) => index > 0 && Array.from(line)[layout.listWidth] === "│");
  if (start < 0) return undefined;
  return plain.slice(start, layout.footerRow ?? plain.length).map((line) => Array.from(line).slice(layout.listWidth + 1).join("").trimEnd());
}
/** One session's roster rows (title and status lines), above any dock. */
function moduleRows(layout: ReturnType<typeof render>, id = "s"): string[] {
  const end = Math.min(dockStart(layout), layout.footerRow ?? layout.lines.length);
  return layout.lines.slice(0, end).flatMap((line, index) => {
    const target = layout.rowTargets[index];
    return target && "id" in target && target.id === id ? [Array.from(stripAnsi(line)).slice(0, layout.listWidth).join("")] : [];
  });
}

test("every selected parent is a striped roster module with its card beside or below it, in Status and Repo", () => {
  for (const fleetGrouping of ["status", "repo"] as const) for (const width of [160, 120, 80, 60]) {
    const layout = render(width, { fleetGrouping });
    const rows = layout.lines.map(stripAnsi);
    assert.doesNotMatch(rows.join("\n"), /[╭╮╰╯]/);
    // The roster module keeps the selection: its title row and status line carry the stripe and the session target.
    const module = moduleRows(layout);
    assert.ok(module.length >= 2 && module.every((row) => row.startsWith(STRIPE)), `${width}:\n${module.join("\n")}`);
    assert.match(module[0]!, /⚑ Review these results/);
    assert.match(module[1]!, /Selected request · cards/);
    const pane = paneRows(layout);
    assert.equal(Boolean(pane), width >= 100, `${width}: side pane`);
    if (pane) {
      // The pane reads off the base background: no stripe, identity on its first row, keys on its last.
      assert.match(pane[0]!, /^ +⚑ Selected request {2}cards$/, `${width}:\n${pane.join("\n")}`);
      assert.ok(!pane.some((row) => row.includes(STRIPE)), pane.join("\n"));
      assert.match(pane.at(-1)!, /Open in Pi/, `${width}:\n${pane.join("\n")}`);
      assert.ok(layout.cardCommandHits.length > 0 && layout.cardCommandHits.every((hit) => hit.x > layout.listWidth + 1));
      assert.equal(pane.filter((row) => row.includes("cards")).length, 1);
      // Workflow position lives in the card's WHERE line, never on its title row.
      assert.doesNotMatch(pane[0]!, /PL|EX|◉/);
      assert.ok(pane.some((row) => /WHERE {4}PL✓ EX◉/.test(row)), pane.join("\n"));
    } else {
      const top = rows.findIndex(row => row.startsWith(`${STRIPE} ⚑ Selected request`));
      assert.ok(top >= dockStart(layout), rows.join("\n"));
      const card = cardRows(layout);
      assert.ok(card.includes(top));
      // Every docked row from the title through the keys carries the stripe and the exact session target.
      const keys = rows.findIndex((row, index) => index > top && row.includes("Open in Pi"));
      for (let index = top; index <= keys; index++) assert.ok(card.includes(index), `${width}: ${rows[index]}`);
      // The docked card names the group once.
      assert.equal(rows.slice(dockStart(layout)).filter(row => row.includes("cards")).length, 1);
      assert.doesNotMatch(rows[top]!, /PL|EX|◉/);
      const step = rows.find((row, index) => index > top && /WHERE/.test(row))!;
      assert.match(step, width >= 80 ? /WHERE {4}PL✓ EX◉/ : /WHERE {4}Execute/);
    }
    assert.doesNotMatch(rows.join("\n"), /\[cards\]|◈/);
    assert.ok(layout.lines.every(row => visibleWidth(row) <= width));
  }
  const plain = { ...session, title: "Plain working card", status: "running" as const, context: undefined };
  const plainLayout = render(120, { sessions: [plain] });
  assert.match(moduleRows(plainLayout)[0]!, /^▌ +[●\u2800-\u28ff] Plain working card/u);
  for (const extra of [{ grouping: "stage" as const }, { pinSlots: ["s"] }]) assert.equal(cardRows(render(120, extra)).length <= 1, true);
  const moved = render(120, { selectedId: "other", sessions: [session, { ...session, id: "other", title: "Other", context: undefined }] });
  assert.match(paneRows(moved)![0]!, /Other/);
  assert.ok(!paneRows(moved)!.some((row) => row.includes("Selected request")));
  assert.ok(moduleRows(moved, "other").every((row) => row.startsWith(STRIPE)));
  assert.ok(moduleRows(moved, "s").every((row) => !row.startsWith(STRIPE)));
  const movedDock = render(80, { selectedId: "other", sessions: [session, { ...session, id: "other", title: "Other", context: undefined }] });
  assert.ok(cardRows(movedDock, "other").length > 1);
  assert.equal(cardRows(movedDock, "s").length, 0);
});

test("the card stripe carries the request signal, error, and neutral tones", () => {
  const stripe = (layout: ReturnType<typeof render>, tone: "warning" | "success" | "error" | "accent") =>
    assert.ok(layout.lines.some(row => stripAnsi(row).startsWith(STRIPE) && row.includes(styleToken(darkTheme, tone, STRIPE))), tone);
  stripe(render(120, { selectedQuestion: { header: "Scope", question: "Choose one" } }), "warning");
  // Every request kind is the user's move, so ready and blocked share the one signal tone.
  stripe(render(120), "warning");
  stripe(render(120, { sessions: [{ ...session, context: { ...session.context!, attention: { kind: "blocked", text: "Cannot continue", requestId: "blocked" } } }] }), "warning");
  stripe(render(120, { sessions: [{ ...session, status: "error", error: "Pi stopped", context: undefined }] }), "error");
  stripe(render(120, { sessions: [{ ...session, status: "running", context: undefined }] }), "accent");
});

test("selected requests show their kind label beside the text in the signal tone", () => {
  for (const width of [120, 80]) {
    const card = (extra: Partial<Parameters<typeof buildRenderModel>[0]> = {}) => {
      const layout = render(width, extra);
      return paneRows(layout) ?? layout.lines.slice(dockStart(layout)).map(stripAnsi);
    };
    const ready = card();
    assert.ok(ready.some(row => /^[▌ ] {3}RDY {6}Review these results/.test(row)), ready.join("\n"));
    const question = card({ selectedQuestion: { header: "Scope", question: "Choose one" } });
    assert.ok(question.some(row => /^[▌ ] {3}ASK {6}Scope · Choose one/.test(row)), question.join("\n"));
  }
  assert.ok(render(120).lines.some(row => row.includes(styleToken(darkTheme, "warning", "RDY"))));
});

test("the selected task line is muted and never dim, beside the roster and on the docked surface", () => {
  for (const width of [120, 80]) {
    const layout = render(width);
    const task = layout.lines.slice(1).find(row => stripAnsi(row).includes("Keep the task"))!;
    assert.ok(task.includes(styleToken(darkTheme, "muted", "Keep the task")), `${width}: ${JSON.stringify(task)}`);
    assert.ok(!task.includes(styleToken(darkTheme, "dim", "Keep the task")));
  }
});

test("the card starts at its identity row and ends with its keys at every height", () => {
  for (const [width, height] of [[120, 30], [60, 30], [120, 12]] as const) {
    const layout = render(width, { height });
    const rows = layout.lines.map(stripAnsi);
    const pane = paneRows(layout);
    if (pane) {
      // Beside the roster the card takes the body's rows: identity first, keys last.
      assert.equal(pane.length, layout.footerRow! - 1 - (height >= 30 ? 1 : 0));
      assert.match(pane[0]!, /Selected request/, `${width}x${height}:\n${rows.join("\n")}`);
      assert.match(pane.at(-1)!, /Open in Pi/, `${width}x${height}:\n${rows.join("\n")}`);
      continue;
    }
    const card = cardRows(layout);
    assert.equal(card[0], dockStart(layout), `${width}x${height}:\n${rows.join("\n")}`);
    assert.match(rows[card[0]!]!, /Selected request/);
    assert.match(rows[card.at(-1)!]!, /Open in Pi/, `${width}x${height}:\n${rows.join("\n")}`);
  }
});
test("card key hits land on each rendered key", () => {
  for (const width of [160, 120, 60]) {
    const layout = render(width);
    assert.ok(layout.cardCommandHits.length > 0);
    for (const hit of layout.cardCommandHits) {
      const text = stripAnsi(layout.lines[hit.row]!).slice(hit.x - 1, hit.x - 1 + hit.width);
      // A hit covers the whole keycap, including its padding, then the label.
      assert.match(text, /^ ?\S/, `${width}: ${hit.commandId} → "${text}"`);
      assert.equal(text, text.trimEnd(), `${width}: ${hit.commandId} → "${text}"`);
    }
  }
});

test("plain and request selections share one card content width", () => {
  const plain = { ...session, id: "plain", title: "Plain", status: "running" as const, context: undefined };
  const request = { ...session, id: "request", title: "Request" };
  const sessions = [plain, request];
  // The workflow markers end at the same column whatever the card holds, beside the roster and docked below it.
  for (const width of [120, 80]) {
    const markerEnd = (selectedId: string) => {
      const layout = render(width, { sessions, selectedId });
      const card = paneRows(layout) ?? layout.lines.slice(dockStart(layout)).map(stripAnsi);
      return card.find((row) => /◉/.test(row))!.trimEnd().length;
    };
    assert.equal(markerEnd(plain.id), markerEnd(request.id), `${width}`);
  }
});

test("selected subagent micro rows and synthetic headers stay unstriped cards", () => {
  // A child without workflow data of its own.
  const child: RuntimeSession = { ...session, id: "child", title: "Child", kind: "subagent", parentId: session.id, agentName: "worker", taskPreview: "Inspect tests", workflow: undefined };
  for (const width of [120, 80]) {
    const childLayout = render(width, { sessions: [session, child], selectedId: child.id, expandedProjectParentIds: new Set([session.id]) });
    // A selected child shows its micro row, its own fields and its actions, not a parent card; FOR names the parent once.
    const card = paneRows(childLayout) ?? childLayout.lines.slice(dockStart(childLayout)).map(stripAnsi);
    assert.match(card[0]!, /worker/, `${width}`);
    assert.deepEqual(card.filter((row) => /Selected request|WHERE/.test(row)).map((row) => row.trim()), ["FOR      Selected request"], card.join("\n"));
    assert.equal(cardRows(childLayout, "s").length, 0);
    assert.ok(moduleRows(childLayout, "s").every((row) => !row.startsWith(STRIPE)));
    const synthetic = render(width, { selectedSection: "active" });
    assert.equal(cardRows(synthetic).length, 0);
    assert.ok(moduleRows(synthetic).every((row) => !row.startsWith(STRIPE)));
    assert.ok((paneRows(synthetic) ?? []).every((row) => !row.trim()), "a header selection shows no card");
  }
});

test("a workflow subagent names its step and DOING on its micro row and shows its own unplated card when selected", () => {
  const steps = [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }, { id: "review", short: "RV", label: "Review" }];
  const lens = { doing: "Checking npm test", stages: [{ label: "implement", state: "done" as const }, { label: "verify", state: "active" as const }, { label: "done", state: "pending" as const }], summary: "phase 2/3 · Conversation transport",
    progress: { completed: 5, total: 12, unit: "tasks" }, list: { label: "PLAN", head: "5 done · 7 open", items: [{ state: "active" as const, text: "Add at in conversation.ts" }, { state: "pending" as const, text: "Detail returns page" }], before: 0, after: 0 } };
  const parent: RuntimeSession = { ...session, context: { ...session.context!, attention: undefined }, status: "running" };
  const runner: RuntimeSession = { ...session, id: "runner", title: "Runner", kind: "subagent", parentId: parent.id, agentName: "runner-001", taskPreview: "Ticket card-lens-001", status: "running", context: undefined,
    workflow: { updatedAt: 2, activeIndex: 1, steps, lens }, activity: { current: { tool: "edit", detail: "src/core/conversation.ts", at: 1 } } };
  const plain: RuntimeSession = { ...runner, id: "plain", agentName: "scout", taskPreview: "Inspect tests", workflow: undefined, activity: undefined };
  for (const width of [160, 100, 80]) {
    const layout = render(width, { sessions: [parent, runner, plain], selectedId: runner.id, expandedProjectParentIds: new Set([parent.id]), now: 4_000 });
    const rows = layout.lines.map(stripAnsi);
    const micro = moduleRows(layout, runner.id)[0]!;
    assert.match(micro, /runner-001 +EX +Checking npm/,  `${width}: ${micro}`);
    assert.doesNotMatch(micro, /Ticket card-lens-001/);
    // A child without workflow data keeps today's micro row.
    assert.match(moduleRows(layout, plain.id)[0]!, /scout Inspect tests/);
    const card = paneRows(layout) ?? rows.slice(dockStart(layout));
    const text = card.join("\n");
    assert.equal(card.filter((row) => /DOING {4}Checking npm test/.test(row)).length, 1, `${width}:\n${text}`);
    // Beside the list the card shows the rail and overall count; the short dock below 100 columns leads
    // with the stepper and may not reach WHERE.
    if (width >= 100) assert.match(card.find(row => row.includes("WHERE"))!, /5\/12/, `${width}:\n${text}`);
    assert.ok(card.some((row) => /EXECUTE {2}✓ implement {2}◉ verify {2}· done/.test(row)), `${width}:\n${text}`);
    assert.ok(card.some((row) => /PLAN {5}5 done · 7 open/.test(row)), text);
    assert.ok(card.some((row) => /◉ Add at in conversation\.ts/.test(row)), text);
    assert.ok(card.some((row) => /NOW +\d+s +edit +src\/core\/conversation\.ts/.test(row)), text);
    // No plate or stripe on the child's card lines; only its micro row keeps the selection marker.
    const fields = card.filter((row) => /^\s*(DOING|WHERE|EXECUTE|PLAN|NOW)\s/.test(row) || /^\s+[◉·✓] /.test(row));
    assert.ok(fields.length >= 5 && fields.every((row) => !row.startsWith(STRIPE)), `${width}:\n${text}`);
    if (!paneRows(layout)) {
      const docked = layout.lines.slice(dockStart(layout)).filter((line) => /DOING|WHERE|PLAN|NOW/.test(stripAnsi(line)));
      // The dark theme's selection plate is a 24-bit background; a plated dock row opens with it.
      assert.ok(docked.length && docked.every((line) => !line.startsWith("\u001b[48;2;")), `${width}: plated dock`);
    }
  }
});

test("a workflow subagent's request shows once on its card, above its keys, and the parent's rows are unchanged", () => {
  const steps = [{ id: "plan-md", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }];
  const parent: RuntimeSession = { ...session, context: { ...session.context!, attention: undefined }, status: "running" };
  const runner: RuntimeSession = { ...session, id: "runner", title: "Runner", kind: "subagent", parentId: parent.id, agentName: "runner-001", taskPreview: "Launch task", status: "waiting",
    context: { version: 1, updatedAt: 2, attention: { kind: "question", text: "Which tile CDN?", requestId: "q" } }, workflow: { updatedAt: 2, activeIndex: 1, steps, lens: { doing: "Add at" } } };
  const sessions = [parent, runner];
  const commands = buildDashboardCommands({ sessions, selectedId: runner.id, capabilities: { openSession: true, sendMessage: true } });
  const before = render(160, { sessions: [parent, { ...runner, workflow: undefined, context: undefined }], selectedId: parent.id, expandedProjectParentIds: new Set([parent.id]) });
  for (const width of [160, 80]) {
    const layout = render(width, { sessions, selectedId: runner.id, expandedProjectParentIds: new Set([parent.id]), workspaceCommands: selectWorkspaceCommands(runner, commands, 3) });
    const card = paneRows(layout) ?? layout.lines.slice(dockStart(layout)).map(stripAnsi);
    const text = card.join("\n");
    assert.equal(card.filter((row) => row.includes("Which tile CDN?")).length, 1, `${width}:\n${text}`);
    assert.equal(card.filter((row) => row.includes("Launch task")).length, 1, `its task shows once, below the request at ${width}:\n${text}`);
    const ask = card.findIndex((row) => /ASK {6}Which tile CDN\?/.test(row));
    const keys = card.findIndex((row) => /Open in Pi/.test(row));
    assert.ok(ask >= 0 && keys > ask, `${width}:\n${text}`);
  }
  // The parent's title row reads the same whether or not its child carries workflow data.
  const parentTitle = (layout: ReturnType<typeof render>) => moduleRows(layout, parent.id)[0];
  assert.equal(parentTitle(render(160, { sessions, selectedId: parent.id, expandedProjectParentIds: new Set([parent.id]) })), parentTitle(before));
});

test("a crowded title moves the group once and its module still names its steps", () => {
  const selected = { ...session, title: "A complete readable title before its long group", group: "A complete long group", worktreePath: "/tmp/tree", worktreeBranch: "feature" };
  // A card below another one in its section names its own steps.
  const above = { ...session, id: "above", title: "Above", context: { ...session.context!, updatedAt: 5, attention: { kind: "ready" as const, text: "Newer", requestId: "newer" } }, lastActivityAt: 5 };
  const crowded = render(70, { sessions: [above, selected] });
  const rows = crowded.lines.map(stripAnsi);
  const top = rows.findIndex((row, index) => index >= dockStart(crowded) && row.includes("A complete readable title"));
  assert.doesNotMatch(rows[top]!, /A complete long group/);
  assert.match(rows[top]!, /A complete readable title before its long group ⎇/);
  assert.match(rows[top + 1]!, /A complete long group/);
  assert.ok(rows.some((row, index) => index > top && /WHERE {4}Execute/.test(row)), rows.join("\n"));
  assert.equal(rows.slice(top).filter(row => row.includes("A complete long group")).length, 1);
});

test("card keys stay complete and fixed as the body scrolls at every width", () => {
  for (const width of [120, 80, 60, 30]) {
    const cardPanel = { body: Array.from({ length: 80 }, (_, i) => `Paragraph ${i}`), keyLine: "Enter Send · Esc Fleet · 1–4 Choose · t Type · n Note · C Context · O Original · PgUp/PgDn Read", offset: 0 };
    const first = render(width, { height: 24, cardPanel });
    const last = render(width, { height: 24, cardPanel: { ...cardPanel, offset: 100 } });
    const rows = first.lines.map(stripAnsi);
    for (const key of cardPanel.keyLine.split(" · ")) {
      const index = rows.findIndex(row => row.includes(key)); assert.ok(index >= 0, `${width}: ${key}\n${rows.join("\n")}`);
      assert.ok(stripAnsi(last.lines[index]!).includes(key));
    }
    assert.ok(last.lines.map(stripAnsi).some(row => row.includes("Paragraph 79")));
    assert.ok(first.lines.every(row => visibleWidth(row) <= width));
    assert.doesNotMatch(rows.join("\n"), /[╭╮╰╯]/);
    const pane = paneRows(first);
    assert.ok(pane ? pane.filter((row) => row.trim()).length > 3 : cardRows(first).length > 3, `${width}`);
  }
});
test("Accepted softens once after 600ms without moving or dismissing the receipt", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let renders = 0;
  const quiet = { ...session, context: undefined };
  const controller = new SessionsController({ version: 1, sessions: [quiet] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 30, interactionTarget, requestRender: () => { renders++; } }, darkTheme);
  await view.writeInteraction(interactionTarget(session)!, "Answer sent", () => {});
  const before = view.render(120);
  assert.match(stripAnsi(before.join("\n")), /✓ Sent · Accepted/);
  assert.ok(before.some(row => row.includes("\x1b[1m") && row.includes("✓ Sent")));
  const count = renders;
  t.mock.timers.tick(599); assert.equal(renders, count);
  t.mock.timers.tick(1); assert.equal(renders, count + 1);
  const after = view.render(120);
  assert.deepEqual(before.map(stripAnsi), after.map(stripAnsi));
  assert.ok(after.every(row => !row.includes("✓ Sent") || !row.includes("\x1b[1m")));
  t.mock.timers.tick(10000); assert.equal(renders, count + 1);
  assert.match(stripAnsi(view.render(120).join("\n")), /▌ .*Selected request[\s\S]*✓ Sent · Accepted/);
  controller.snapshot().sessions[0]!.status = "running";
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /✓ Sent · Accepted/);
});

for (const variable of ["NO_COLOR", "PI_AGENT_HUB_REDUCED_MOTION"]) test(`${variable} uses the static final receipt`, async t => {
  const previous = process.env[variable]; process.env[variable] = "1";
  t.after(() => { if (previous === undefined) delete process.env[variable]; else process.env[variable] = previous; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let renders = 0;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [session] }), () => {}, { terminalRows: () => 30, interactionTarget, requestRender: () => { renders++; } }, darkTheme);
  await view.writeInteraction(interactionTarget(session)!, "Answer sent", () => {});
  const before = view.render(120); const count = renders;
  t.mock.timers.tick(1000);
  assert.equal(renders, count); assert.deepEqual(view.render(120), before);
  assert.match(stripAnsi(before.join("\n")), /✓ Sent · Accepted/);
  // The receipt itself is not bold; the request text sharing its screen row is.
  assert.ok(before.every(row => !/\x1b\[1m(?:\x1b\[[0-9;]*m)*✓ Sent/u.test(row)));
});

test("Tab explains older and unsupported sessions without hiding Open in Pi", async () => {
  for (const [state, reason] of [
    [{ questionProtocol: true, pending: [{ toolCallId: "call", params: { questions: [{ header: "Scope", question: "Which?", options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] } }] }, "Reload Pi in this session to answer from Hub"],
    [{ answerChannel: "rpiv-events" as const, questionProtocol: true, pending: [], questionUnavailableReason: "This prompt can only be answered in Pi" }, "This prompt can only be answered in Pi"],
  ] as const) {
    const view = new SessionsView(new SessionsController({ version: 1, sessions: [session] }), () => {}, { terminalRows: () => 30, interactionTarget, loadInteractionState: async () => structuredClone(state) as unknown as import("../src/core/session-interaction.js").SessionInteractionState, submitAnswer: async () => assert.fail("unanswerable"), attachOutsideTmux: () => {} });
    view.render(120); await view.refreshInteraction(); view.handleInput("\t");
    const rendered = stripAnsi(view.render(120).join("\n")); assert.match(rendered, new RegExp(reason)); assert.match(rendered, /Enter Open in Pi/);
  }
});

test("tall windows keep one blank row under the header band; short ones give it to the list", () => {
  for (const width of [160, 60]) {
    const tall = render(width, { height: 30 });
    assert.equal(stripAnsi(tall.lines[1]!).trim(), "", `${width}`);
    assert.match(stripAnsi(tall.lines[2]!), /FOR YOU/, `${width}`);
    // Row targets follow the shifted list.
    assert.equal(tall.rowTargets.findIndex((target) => target && "id" in target && target.id === "s"), 3, `${width}`);
    assert.match(stripAnsi(render(width, { height: 29 }).lines[1]!), /FOR YOU/, `${width}`);
  }
});

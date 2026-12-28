import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { helperLead, leadNamesRun, longCall, rowLead, waitingForHelpers } from "../src/core/row-lead.js";
import { readsAtAGlance } from "../src/core/tool-action.js";
import { parseEntryOrchestration, parseWorkflowEntry } from "../src/core/heartbeat.js";
import type { RuntimeSession, SessionAction } from "../src/core/types.js";
import type { BuildRenderModelInput } from "../src/tui/render-model.js";
import { stripAnsi } from "../src/tui/theme.js";
import { buildInboxSnapshot, type InboxSession } from "../src/web/inbox.js";
import { ORCHESTRATION_PLANNING_RUN_ENTRY } from "./fixtures/orchestration.js";
import { managedSession } from "./helpers.js";
import { cardRows, renderFleet } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const SCRIPT = "export SKILLS_ROOT=~/.agents/skills";
const bash = (detail: string, minutes = 0): SessionAction => ({ tool: "bash", detail, at: NOW - minutes * MIN });
const other = managedSession("z", { title: "Other", status: "running", lastActivityAt: NOW - 1 });
const goal = { context: { version: 1 as const, updatedAt: 1, ticket: { id: "shop-1", subtitle: "Ship the checkout" } } };
const main = (over: Partial<RuntimeSession> = {}) => managedSession("m", { title: "Shop", group: "web", status: "running", lastActivityAt: NOW, ...over });
const kid = (id: string, over: Partial<RuntimeSession> = {}) => managedSession(id, { kind: "subagent", parentId: "m", status: "running", agentName: id, createdAt: NOW - 90 * MIN, ...over });
const render = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => renderFleet([...sessions, other], { selectedId: "z", now: NOW, height: 40, width: 160, ...input });
const rows = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}, id = "m") => cardRows(render(sessions, input), id);
const status = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => rows(sessions, input)[1]?.trim() ?? "";
const web = (sessions: RuntimeSession[]): InboxSession => {
  const inbox = buildInboxSnapshot([...sessions, other], NOW);
  return [...inbox.tiers.flatMap((tier) => tier.sessions), ...inbox.backlog, ...inbox.archived].find((row) => row.id === "m")!;
};
const stale = { observedAt: NOW, reason: "heartbeat-stale" as const, tmux: { state: "present" as const }, heartbeat: { freshness: "stale" as const, state: "running" as const, stateSince: 1, updatedAt: NOW - 5 * MIN }, acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const } };
const asks = { context: { version: 1 as const, updatedAt: 1, attention: { kind: "question" as const, text: "Which one?", requestId: "r" } } };

test("a call reads at a glance unless its command needs study or only names a path", () => {
  for (const detail of ["npm test", "scripts/check.sh --only rows", "git status --short", "ls /tmp", "/usr/bin/git --version", "scripts/check.sh --help", "open '/a/My Tool'"]) assert.equal(readsAtAGlance(bash(detail)), true, detail);
  for (const detail of [SCRIPT, "/Users/me/x/check.sh 5400", "~/bin/run", "./go.sh -v 30", "\"/Users/me/Build Tool\"", "'/Users/me/Build Tool' 30", ""]) assert.equal(readsAtAGlance(bash(detail)), false, detail);
  assert.equal(readsAtAGlance({ ...bash("for f in a"), script: true }), false);
  assert.equal(readsAtAGlance({ tool: "read", detail: "/a/b.ts", at: 1 }), true);
});

test("a command without readable words gives way to the goal or task on both surfaces, else keeps today's words", () => {
  for (const activity of [{ current: bash(SCRIPT) }, { recent: [bash(SCRIPT)] }]) {
    assert.equal(status([main({ ...goal, activity })]), "TASK     Ship the checkout");
    assert.deepEqual(web([main({ ...goal, activity })]).line, { kind: "task", text: "Ship the checkout" });
  }
  assert.match(status([main({ activity: { current: bash(SCRIPT) } })]), /^DOING +bash +export SKILLS_ROOT/u);
  assert.deepEqual(web([main({ activity: { current: bash(SCRIPT) } })]).line, { kind: "now", text: "Shell command", tone: "live" });
  assert.equal(web([main({ activity: { recent: [bash(SCRIPT)] } })]).line!.text, "Shell command");
  // A readable call and the producer's own words keep their place.
  assert.match(status([main({ ...goal, activity: { current: bash("npm test") } })]), /^DOING +bash +npm test$/u);
  assert.equal(rowLead({ live: true, doing: "Fixing rows", activity: { current: bash(SCRIPT) }, task: "x" })!.kind, "doing");
  assert.deepEqual(rowLead({ live: true, activity: { current: bash(SCRIPT) }, runGoal: "Run", task: "x" }), { kind: "task", text: "Run" });
});

test("a wait for one subagent leaves out a command that says nothing and keeps readable words", () => {
  const wait = (over: Partial<RuntimeSession>) => waitingForHelpers(main({ status: "idle" }), [kid("checkin", over)])!.helpers[0]!.doing;
  assert.equal(wait({ activity: { current: bash("/Users/me/x/check.sh 5400") }, taskPreview: "Read /tmp/BRIEF.md" }), undefined);
  assert.equal(wait({ activity: { current: bash(SCRIPT) } }), undefined);
  assert.equal(wait({ activity: { current: bash("npm test") } }), "npm test");
  assert.equal(wait({ activity: { current: bash(SCRIPT) }, lens: { doing: "Reading the diff" } }), "Reading the diff");
  assert.equal(wait({ taskPreview: "Review it" }), "Review it");
  const silent = [main({ status: "idle" }), kid("checkin", { activity: { current: bash(SCRIPT) } })];
  assert.equal(status(silent), "WAITING  for checkin");
  assert.equal(web(silent).line!.text, "for checkin");
});

test("a call shows its age from ten minutes, on every line that says what the row does", () => {
  const workflow = { version: 1 as const, updatedAt: 1, activeIndex: 0, steps: [{ id: "execute", short: "EX", label: "Execute" }], lens: { stages: [{ label: "Types", state: "done" as const }, { label: "Docs", state: "active" as const }] } };
  for (const over of [{}, goal, { lens: { doing: "Fixing rows" } }, { workflow }] as Partial<RuntimeSession>[]) {
    for (const [minutes, age] of [[9, undefined], [11, "11m"], [38, "38m"], [125, "2h"]] as const) {
      const session = main({ ...over, activity: { current: bash(SCRIPT, minutes) } });
      assert.equal(web([session]).callAge, age);
      const line = status([session]);
      if (age) assert.ok(line.endsWith(` · ${age}`), line); else assert.doesNotMatch(line, /9m/u);
      assert.equal(rows([session]).length, 2, "no new line");
    }
  }
  const at = { activity: { current: bash("npm test", 38) } };
  for (const over of [{ status: "waiting" }, { status: "error", error: "x" }, { statusEvidence: stale }, { activity: { ...at.activity, compaction: { phase: "running", at: NOW } } }] as Partial<RuntimeSession>[]) assert.equal(longCall(main({ ...at, ...over }), NOW), undefined);
});

test("the age keeps its cells while the text is cut, and never repeats the row's own age", () => {
  const long = "npm test -- --only a-long-name-of-a-check another-long-name-of-a-check and-one-more";
  const before = process.env.NO_COLOR;
  try {
    for (const plain of [false, true]) {
      if (plain) process.env.NO_COLOR = "1"; else delete process.env.NO_COLOR;
      for (const width of [30, 50, 100, 160]) for (const grouping of ["project", "stage"] as const) for (const pins of [[], ["z"]]) {
        const sessions = [main({ activity: { current: bash(long, 38) } }), kid("scout", { activity: { current: bash(long, 47) } })];
        const layout = render(sessions, { width, grouping, pinSlots: pins, expandedProjectParentIds: new Set(["m"]), expandedBoardParentIds: new Set(["m"]) });
        for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${stripAnsi(line)}`);
        assert.match(cardRows(layout, "m").join("\n"), /· 38m/u, `${grouping} ${width}`);
        assert.match(cardRows(layout, "scout")[0]!, /· 47m/u, `${grouping} ${width}`);
      }
    }
  } finally { if (before === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = before; }
  // The row's age column says it already; where that is dropped, the line does.
  const same = main({ lastActivityAt: NOW - 38 * MIN, activity: { current: bash("npm test", 38) } });
  const [title, line] = rows([same]);
  assert.match(title!, /38m$/u);
  assert.doesNotMatch(line!, /38m/u);
  const crowded = rows([{ ...same, title: "A title that fills the row", group: "a-long-project-name" }], { width: 30 });
  assert.doesNotMatch(crowded[0]!, /38m/u);
  assert.match(crowded[1]!, /· 38m$/u);
  const run = { lastRun: { since: NOW - 38 * MIN }, activity: { current: bash("npm test", 38) } };
  const scout = rows([main(), kid("scout", run)], { expandedProjectParentIds: new Set(["m"]) }, "scout")[0]!;
  assert.equal(scout.split("38m").length, 2, scout);
});

test("the page gets a subagent's launch task for its filter only where the row shows other words", () => {
  const children = web([main(), kid("live", { taskPreview: "Audit the checkout", activity: { current: { tool: "read", detail: "src/cart.ts", at: NOW } } }), kid("quiet", { taskPreview: "Audit the basket" })]).children!;
  assert.deepEqual(children.map(({ text, task }) => [text, task]), [["read src/cart.ts", "Audit the checkout"], ["Audit the basket", undefined]]);
});

test("narrow rows drop other extras before a long call's age", () => {
  const counted = main({ lens: { doing: "Fixing every row", progress: { completed: 10, total: 100 } }, activity: { current: bash("npm test", 38) } });
  assert.match(status([counted], { width: 30 }), /^DOING .* · 38m +10\/100$/u);
  const ticket = "orchestration-ticket-003";
  const parent = main({ orchestration: { ticketIds: [ticket] } });
  const runner = kid("r", { lastRun: { since: NOW - 180 * MIN }, activity: { current: bash("npm test", 38) }, workflow: { version: 1, updatedAt: 1, activeIndex: 0, ticketId: ticket, steps: [{ id: "execute", short: "EX" }] } as unknown as NonNullable<RuntimeSession["workflow"]> });
  for (let width = 44; width <= 60; width += 1) {
    const line = rows([parent, runner], { width, expandedProjectParentIds: new Set(["m"]) }, "r")[0]!;
    assert.match(line, /⊛ orchestration-ticket-003.* · 38m/u, `${width}: ${line}`);
    assert.ok(visibleWidth(line) <= width);
  }
});

test("a board card of an orchestrator with a workflow and a run carries the badge alone", () => {
  const { lens } = orch();
  const both = orch({ lens: undefined, workflow: { version: 1, updatedAt: 1, activeIndex: 0, steps: [{ id: "execute", short: "EX", label: "Execute" }], lens } as unknown as NonNullable<RuntimeSession["workflow"]> });
  const card = rows([both], { grouping: "stage" }).join("\n");
  assert.equal([...card.matchAll(/ORCH|⊛/gu)].length, 1, card);
});

test("a subagent row says what it does when that reads, else its task, also when nested", () => {
  const task = "Read /tmp/10wh/BRIEF.md and follow it";
  const read = { current: { tool: "read", detail: "src/cart.ts", at: NOW } };
  const sessions = [main(), kid("live", { taskPreview: task, activity: read }), kid("script", { taskPreview: task, activity: { current: bash(SCRIPT) } }),
    kid("nested", { parentId: "live", taskPreview: task, activity: { current: bash("npm test") } }),
    kid("done", { status: "stopped", taskPreview: task, activity: read, ended: { how: "failed", at: NOW } }), kid("doing", { lens: { doing: "Checking rows" }, taskPreview: task, activity: read })];
  const layout = render(sessions, { expandedProjectParentIds: new Set(["m", "live"]) });
  const children = new Map(web(sessions).children!.map((child) => [child.id, child.text]));
  for (const [id, words, text] of [["live", /read src\/cart\.ts/u, "read src/cart.ts"], ["script", /Read \/tmp/u, task], ["nested", /npm test/u, "bash npm test"], ["done", /Read \/tmp/u, task], ["doing", /Checking rows/u, "Checking rows"]] as const) {
    assert.match(cardRows(layout, id)[0]!, words, id);
    assert.equal(children.get(id), text, id);
  }
  assert.deepEqual(helperLead(kid("x", { activity: { current: bash(SCRIPT) } })), { kind: "now", action: bash(SCRIPT) }, "nothing better to say");
  assert.equal(helperLead(kid("x")), undefined);
});

test("the Working heading sums its rows' running subagents and drops them before its count", () => {
  const nested = [kid("a"), kid("b", { parentId: "a" }), kid("idle", { status: "idle" })];
  const more = [managedSession("n", { title: "Next", status: "idle", lastActivityAt: NOW }), kid("c", { parentId: "n" })];
  const resting = managedSession("r", { title: "Resting", status: "idle", lastActivityAt: NOW });
  const heading = (input: Partial<BuildRenderModelInput> = {}, sessions = [main(), ...nested, ...more, resting]) => {
    const layout = render(sessions, input);
    return [...stripAnsi(layout.lines.find((line) => /WORKING/u.test(stripAnsi(line)))!)].slice(0, layout.listWidth).join("");
  };
  const before = process.env.NO_COLOR;
  try {
    for (const plain of [false, true]) {
      if (plain) process.env.NO_COLOR = "1"; else delete process.env.NO_COLOR;
      for (const width of [30, 50, 100]) for (const pinSlots of [[], ["z"]]) {
        const line = heading({ width, pinSlots });
        assert.match(line, /WORKING 3 ↳3 ─/u, `${width} ${pinSlots.length}: ${line}`);
        assert.ok(visibleWidth(line) <= width);
      }
    }
  } finally { if (before === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = before; }
  // Folded it keeps the sum, and the signals at the right keep their cells.
  const collapsedSections = new Set(["active" as const]);
  assert.match(heading({ collapsedSections, selectedId: "r" }), /WORKING 3 ↳3 ─/u);
  const asking = kid("a", { status: "waiting", ...asks });
  const crowd = [main(), asking, ...Array.from({ length: 12 }, (_, index) => kid(`k${index}`))];
  assert.match(heading({ width: 50 }, crowd), /WORKING 2 ↳12 ─+ \?1 child\s*$/u);
  crowd[0] = main({ status: "waiting" });
  assert.match(heading({ width: 30, collapsedSections, selectedId: "z" }, crowd), /WORKING 2 ─+ \?1 child · ◐1\s*$/u, "the signals stay whole");
  assert.doesNotMatch(heading({}, [main()]), /↳/u, "none at zero");
  // Only this heading: no other tier, repository or lane.
  const elsewhere = [render([resting, main({ status: "error", error: "x" }), kid("a")]), render([main(), ...nested], { fleetGrouping: "repo" }), render([main(), ...nested], { grouping: "stage" })];
  for (const layout of elsewhere) for (const line of layout.lines.map(stripAnsi)) if (/─{3}/u.test(line) && !/WORKING/u.test(line)) assert.doesNotMatch(line.split("│")[0]!, /↳/u, line);
});

const orch = (over: Partial<RuntimeSession> = {}) => main({ lens: (parseWorkflowEntry(ORCHESTRATION_PLANNING_RUN_ENTRY) as { lens: NonNullable<RuntimeSession["lens"]> }).lens, orchestration: parseEntryOrchestration(ORCHESTRATION_PLANNING_RUN_ENTRY)!, ...over });
const two = [kid("a"), kid("b")];

test("every orchestrator row carries one sign and its count once, in every state and width", () => {
  const compaction = { activity: { compaction: { phase: "running" as const, at: NOW } } };
  const states: [string, RuntimeSession[], boolean][] = [
    ["planning", [orch()], true], ["running", [orch(), ...two], true], ["waiting", [orch({ status: "waiting" }), ...two], true], ["compacting", [orch(compaction)], true],
    ["asking", [orch({ status: "waiting", ...asks }), ...two], false], ["failed", [orch({ status: "error", error: "pi exited 1" })], false], ["stale", [orch({ statusEvidence: stale })], false],
    ["cut off", [orch({ status: "waiting", turnEnd: { kind: "interrupted" } } as Partial<RuntimeSession>)], false],
    ["resting", [orch({ status: "idle" })], false], ["archived", [orch({ status: "stopped", bucket: "archived", bucketChangedAt: NOW })], false],
  ];
  for (const [name, sessions, named] of states) {
    for (const width of [30, 50, 100, 160]) for (const height of [40, 8]) for (const pinSlots of [[], ["z"]]) {
      if (pinSlots.length && name === "archived") continue;
      const shown = rows(sessions, { width, height, pinSlots, archiveExpanded: true }).join("\n");
      if (!shown && height === 8) continue;
      const signs = [...shown.matchAll(/ORCH|⊛/gu)].map(([sign]) => sign);
      const label = `${name} ${width}x${height} ${pinSlots.length}: ${shown}`;
      assert.equal(signs.length, 1, label);
      if (height === 40) assert.equal(signs[0], named ? "ORCH" : "⊛", label);
      assert.equal([...shown.matchAll(/2 of 7 done|⊛2\/7/gu)].length, 1, label);
    }
    // The page draws ORCH exactly where the server says the line may read it; other rows get the mark.
    const row = web(sessions);
    assert.equal(row.orchestrator, true);
    if (name !== "resting" && name !== "archived") assert.deepEqual([row.runLine, row.runCount], named ? [true, "2 of 7 done"] : [undefined, undefined], name);
  }
  assert.equal(status([orch({ status: "waiting" }), ...two]), "ORCH     Waiting for 2 subagents · 2 of 7 done");
  assert.equal(leadNamesRun(undefined), true);
});

test("a long call follows the run's count, which comes first where both do not fit", () => {
  const busy = orch({ activity: { current: bash("npm test", 38) } });
  assert.equal(status([busy]), "ORCH     Planning · 2 of 7 done · 38m");
  for (const width of [30, 50, 100]) assert.match(status([busy], { width }), /^ORCH .*2 of 7 done( · 38m)?$/u);
});

test("a narrow orchestrator row shortens its count before it loses a long call's age", () => {
  const long = orch({ activity: { current: bash("npm test", 38) } });
  const many = orch({ lens: { progress: { completed: 12, total: 24, unit: "committed" } }, activity: { current: bash("npm test", 38) } });
  for (const pinSlots of [[], ["z"]]) for (let width = 30; width <= 50; width += 1) {
    assert.match(status([long], { width, pinSlots }), /^ORCH .*(2 of 7 done|2\/7) · 38m$/u, String(width));
    assert.match(status([many], { width, pinSlots }), /^ORCH .*(12 of 24 done|12\/24) · 38m$/u, String(width));
  }
});

test("the count stands once on an orchestrator's row or board card, also from Rules that send only the tally", () => {
  const { lens } = orch();
  const tally = { progress: { completed: 2, total: 7, unit: "committed" } };
  const stopped = { status: "error", error: "pi exited 1" } as const;
  for (const [form, own] of [["run", lens], ["tally", tally]] as const) for (const [name, over] of Object.entries({ running: {}, waiting: { status: "waiting" }, resting: { status: "idle" }, failed: stopped, asking: { status: "waiting", ...asks } } as Record<string, Partial<RuntimeSession>>)) {
    const sessions = [orch({ lens: own, ...over }), ...(name === "waiting" ? two : [])];
    for (const width of [30, 50, 100, 160]) for (const grouping of ["project", "stage"] as const) {
      const shown = rows(sessions, { width, grouping }).join("\n");
      const label = `${form} ${name} ${grouping} ${width}: ${shown}`;
      assert.equal([...shown.matchAll(/2 of 7 done|2\/7/gu)].length, 1, label);
      assert.equal([...shown.matchAll(/ORCH|⊛/gu)].length, 1, label);
    }
  }
});

test("an orchestrator's row numbers its running subagents, so the rows add up to the heading", () => {
  const sessions = [orch({ status: "waiting" }), ...two, kid("n", { parentId: "a" }), managedSession("s", { title: "Plain", status: "running" }), kid("c", { parentId: "s" })];
  for (const width of [30, 50, 100]) {
    const layout = render(sessions, { width });
    const lines = layout.lines.map((line) => layout.listWidth < visibleWidth(line) ? [...stripAnsi(line)].slice(0, layout.listWidth).join("") : stripAnsi(line));
    const heading = Number(/WORKING \d+ ↳(\d+)/u.exec(lines.join("\n"))![1]);
    const sum = lines.filter((line) => !/WORKING/u.test(line)).slice(0, lines.findIndex((line) => /^─{10}/u.test(line)) >>> 0).reduce((total, line) => total + Number(/↳(\d+)/u.exec(line)?.[1] ?? 0), 0);
    assert.deepEqual([heading, sum], [4, 4], `${width}\n${lines.join("\n")}`);
    assert.match(rows(sessions, { width })[0]!, /↳3/u);
  }
  const parked = rows([orch({ bucket: "backlog", bucketChangedAt: NOW }), ...two, kid("bad", { status: "error" })], { width: 160, fleetGrouping: "repo" })[0]!;
  assert.match(parked, /↳2 ×1/u);
});

test("a dropped status line gives the title its run badge back, also when selected", () => {
  const many = Array.from({ length: 12 }, (_, index) => managedSession(`x${index}`, { title: `Row ${index}`, status: "running", lastActivityAt: NOW - index }));
  for (const selectedId of ["m", "x0"]) for (let height = 8; height <= 40; height += 1) {
    const layout = renderFleet([orch(), ...many], { selectedId, now: NOW, width: 110, height });
    if (!layout.rowTargets.some((target) => target?.kind === "session" && target.id === "m")) continue;
    const shown = cardRows(layout, "m");
    assert.equal([...shown.join("\n").matchAll(/ORCH|⊛2\/7/gu)].length, 1, `${selectedId} ${height}: ${shown.join("|")}`);
    if (selectedId === "m") assert.match(shown[0]!, /^▌/u);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession } from "../src/core/types.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { darkTheme, stripAnsi } from "../src/tui/theme.js";
import { managedSession } from "./helpers.js";

const NOW = 10_000_000;
const MIN = 60_000;
const LONG = "The cookie was set twice. I removed the second one and added a test. The redirect now reads the session once, before the guard runs, so a stale cookie cannot start the loop again. ".repeat(6).trim();
const SHORT = "The cookie was set twice. I removed the second one and added a test.";
const steps = [["plan", "PL", "Plan"], ["execute", "EX", "Execute"], ["review", "RV", "Review"]].map(([id, short, label]) => ({ id: id!, short: short!, label: label! }));
const working = managedSession("s", { title: "Login loop", group: "api", status: "running", cwd: "/src/api", updatedAt: NOW, lastActivityAt: NOW,
  workflow: { activeIndex: 1, updatedAt: NOW, steps, lens: { stages: [{ label: "code", state: "done" }, { label: "tests", state: "active" }, { label: "docs", state: "pending" }], progress: { completed: 3, total: 8 } } },
  activity: { current: { tool: "bash", detail: "npm test", at: NOW - 12_000 }, recent: [{ tool: "edit", detail: "src/login.ts", at: NOW - 40_000 }] } });
const resting: RuntimeSession = { ...working, status: "waiting", activity: { recent: working.activity!.recent },
  context: { version: 1, updatedAt: NOW, attention: { kind: "ready", requestId: "r", text: "Login loop fixed", recommendation: "Try it on staging" } } };
const words = { selectedPrompt: "fix the login loop", selectedMessage: SHORT, selectedWords: { lastPromptAt: NOW - 4 * MIN, lastMessageAt: NOW - MIN } };
const older = { selectedPrompt: "fix the login loop", selectedWords: { lastPromptAt: NOW - 1_000, previousMessage: { text: "The login page is ready for review.", at: NOW - 9 * MIN } } };

/** The card's own rows: right of the list, or under it. */
function card(row: RuntimeSession, width: number, height: number, input: Partial<BuildRenderModelInput> = {}): string[] {
  const commands = buildDashboardCommands({ sessions: [row], selectedId: row.id, capabilities: { openSession: true, sendMessage: true } });
  const layout = renderSessions(buildRenderModel({ sessions: [row], selectedId: row.id, width, height, now: NOW, guidanceHidden: true, workspaceCommands: selectWorkspaceCommands(row, commands, 3), ...input }), darkTheme);
  for (const line of layout.lines) assert.ok(visibleWidth(line) <= width);
  assert.equal(layout.lines.length, height);
  const plain = layout.lines.map(stripAnsi);
  if (width >= 100) return plain.map((_, index) => stripAnsi(sliceByColumn(layout.lines[index]!, layout.listWidth + 1, width)).trimEnd()).slice(1);
  return plain.slice(plain.findIndex((line) => /^─{20,}/u.test(line)) + 1);
}
const at = (rows: string[], label: string) => rows.findIndex((row) => new RegExp(`(^|[▌│ ]) *${label} `, "u").test(row));
const ordered = (rows: string[], labels: string[]) => {
  const found = labels.map((label) => at(rows, label));
  assert.ok(found.every((row) => row >= 0), `${labels}: ${found}\n${rows.join("\n")}`);
  assert.deepEqual(found, [...found].sort((a, b) => a - b), `${labels}\n${rows.join("\n")}`);
};

test("the card reads request, YOU, AGENT, then the work", () => {
  ordered(card(working, 120, 40, words), ["YOU", "AGENT", "WHERE", "EXECUTE", "NOW", "RECENT"]);
  ordered(card(resting, 120, 40, words), ["READY", "YOU", "AGENT", "WHERE", "RECENT"]);
  ordered(card({ ...working, workflow: undefined }, 90, 40, words), ["AGENT", "NOW"]);
  // The strip keeps its rail after the live call.
  ordered(card(working, 90, 40, words), ["AGENT", "EXECUTE", "NOW", "WHERE"]);
  ordered(card(resting, 90, 40, words), ["READY", "AGENT", "WHERE"]);
  const rows = card(working, 120, 40, words);
  assert.equal(at(rows, "AGENT"), at(rows, "YOU") + 1);
  assert.match(rows[at(rows, "YOU")]!, /YOU {6}4m ago · fix the login loop$/);
  assert.match(rows[at(rows, "AGENT")]!, /AGENT {4}1m ago · The cookie was set twice\./);
  assert.match(rows[at(rows, "AGENT") + 1]!, /^ {12,}\S/);
});

test("in columns the conversation is left and the work right; a request leads a third", () => {
  const two = card(working, 160, 40, words);
  assert.match(two[at(two, "YOU")]!, /YOU {6}4m ago · fix the login loop.* │ .*WHERE/);
  assert.match(two[at(two, "AGENT")]!, /AGENT .* │ .*EXECUTE/);
  const rest = card(resting, 160, 40, words);
  assert.match(rest[at(rest, "READY")]!, /READY .* │ .*WHERE/);
  ordered(rest, ["READY", "YOU", "AGENT"]);
  const three = card(resting, 210, 40, words);
  assert.match(three[at(three, "READY")]!, /READY .* │ .*YOU .* │ .*WHERE/);
  // Long text keeps the live call in view beside it.
  const long = card(working, 160, 24, { ...words, selectedMessage: LONG });
  assert.ok(at(long, "NOW") >= 0, long.join("\n"));
});

test("an older message stands above YOU, also when YOU repeats the title", () => {
  for (const [width, height] of [[90, 40], [120, 40], [160, 40], [210, 40]] as const) for (const selectedPrompt of [older.selectedPrompt, "Login loop"]) {
    const rows = card({ ...working, activity: undefined }, width, height, { ...older, selectedPrompt });
    ordered(rows, ["AGENT", "YOU"]);
    assert.match(rows[at(rows, "AGENT")]!, /9m ago · The login page is ready/);
    assert.match(rows[at(rows, "YOU")]!, new RegExp(`just now · ${selectedPrompt}`));
  }
});

test("while the agent works a long message folds so NOW stays in view, and C opens it", () => {
  for (const height of [14, 18, 24, 30, 40, 60]) for (const width of [60, 90, 120]) {
    const rows = card(working, width, height, { ...words, selectedMessage: LONG });
    assert.ok(at(rows, "NOW") >= 0, `${width}x${height}\n${rows.join("\n")}`);
  }
  const tall = card(working, 120, 60, { ...words, selectedMessage: LONG });
  const start = at(tall, "AGENT");
  assert.match(tall[start + 4]!, /… \d+ more lines · C Full message$/);
  assert.match(tall[start + 5]!, /^\s*$/);
  // The strip gives it one line, cut.
  const strip = card(working, 90, 40, { ...words, selectedMessage: LONG });
  assert.match(strip[at(strip, "AGENT")]!, /…\s*$/);
  assert.match(strip[at(strip, "AGENT") + 1]!, /EXECUTE/);
  const open = card(working, 120, 60, { ...words, selectedMessage: LONG, selectedMessageExpanded: true });
  assert.ok(open.some((row) => /C Fold/.test(row)) && !open.some((row) => /more lines/.test(row)));
  // At rest it takes what the work leaves, up to fourteen lines.
  const rest = card(resting, 120, 60, { ...words, selectedMessage: LONG });
  assert.match(rest[at(rest, "AGENT") + 14]!, /more lines/);
  ordered(rest, ["AGENT", "WHERE", "RECENT"]);
  // One line more than the fold is shown, not counted.
  const five = card(working, 120, 60, { ...words, selectedMessage: ["One", "Two", "Three", "Four", "Five"].join("  \n") });
  assert.ok(five.some((row) => /Five/.test(row)) && !five.some((row) => /more line/.test(row)));
});

test("three body rows keep the request and the fault first, then NOW, then your words", () => {
  const body = (row: RuntimeSession, input: Partial<BuildRenderModelInput>) => card(row, 90, 12, input).filter((line) => /\b(READY|ERROR|AGENT|YOU|EXECUTE|NOW|WHERE)\b/.test(line));
  ordered(body(working, { ...words, selectedMessage: LONG }), ["AGENT", "EXECUTE", "NOW"]);
  const waiting = body(working, older);
  ordered(waiting, ["YOU", "EXECUTE", "NOW"]);
  assert.equal(at(waiting, "AGENT"), -1, "the older message gives way first");
  const kept = card(working, 90, 12, { ...words, selectedKept: [{ label: "Answer", text: LONG }] });
  ordered(kept, ["KEPT", "EXECUTE", "NOW"]);
  assert.match(body(resting, words)[0]!, /READY/);
  assert.match(body({ ...working, status: "error", error: "provider down" }, words)[0]!, /ERROR/);
});

test("a message without a visible row yet leaves the card standing", () => {
  for (const text of [">", "> ", "-", "1.", "#", "# ", "```", "```ts\n", "|", "---", "**", "\u200b", ">\n>"]) for (const width of [30, 90, 120, 160]) for (const open of [false, true]) for (const words of [{ lastMessageAt: NOW - MIN }, {}]) {
    const rows = card(working, width, 40, { selectedPrompt: "go", selectedMessage: text, selectedWriting: true, selectedWords: words, selectedMessageExpanded: open });
    assert.ok(at(rows, "NOW") >= 0, `${JSON.stringify(text)} ${width}\n${rows.join("\n")}`);
  }
});

test("the age takes a line of its own over a heading, list, quote, table or code", () => {
  for (const [text, first] of [["# Done\n\nAll of it.", /Done/], ["- one\n- two", /- one/], ["> quoted", /quoted/], ["| a | b |\n|---|---|\n| 1 | 2 |", /[┌a]/], ["```\ncode\n```", /```/]] as const) {
    const rows = card(resting, 120, 40, { ...words, selectedMessage: text });
    assert.match(rows[at(rows, "AGENT")]!, /AGENT {4}1m ago$/, text);
    assert.match(rows[at(rows, "AGENT") + 1]!, first);
  }
});

test("over an open Reply the conversation stands before DOING, and YOU only with an older message", () => {
  const cardPanel = { body: ["Reply body"], keyLine: "Enter Send", offset: 0, kind: "reply" as const };
  const lens = { ...working, workflow: { ...working.workflow!, lens: { ...working.workflow!.lens!, doing: "Fix the guard" } } };
  const rows = card(lens, 120, 40, { ...words, selectedMessage: LONG, cardPanel });
  ordered(rows, ["AGENT", "DOING"]);
  assert.equal(at(rows, "YOU"), -1);
  assert.match(rows[at(rows, "AGENT") + 4]!, /… \d+ more lines$/);
  assert.deepEqual(card(lens, 120, 40, { ...words, selectedMessage: LONG, selectedMessageExpanded: true, cardPanel }), rows, "an opened message folds under a panel");
  ordered(card(lens, 120, 40, { ...older, cardPanel }), ["AGENT", "YOU", "DOING"]);
});

test("a running orchestrator's message leaves its tickets in view", () => {
  const run: RuntimeSession = { ...working, activity: undefined, orchestration: { ticketIds: ["w-1", "w-2"] }, workflow: undefined,
    lens: { run: { label: "RUN", nodes: [], tickets: [{ id: "w-1", state: "committed", since: NOW }, { id: "w-2", state: "running", since: NOW }] } } };
  const rows = card(run, 120, 30, { ...words, selectedMessage: LONG });
  ordered(rows, ["AGENT", "RUN", "TICKETS"]);
});

test("one column with Details open keeps the order and NOW in view, with Details under it", () => {
  for (const width of [90, 100, 120, 160, 210]) for (const height of [18, 24, 30, 40, 60]) for (const selectedMessage of [SHORT, LONG]) {
    const open = { ...words, selectedMessage, workspaceEvidenceVisible: true };
    const rows = card(working, width, height, open);
    assert.ok(at(rows, "NOW") >= 0, `${width}x${height}\n${rows.join("\n")}`);
    if (height < 40) continue;
    ordered(rows, width < 100 ? ["AGENT", "EXECUTE", "NOW", "WHERE", "tmux"] : ["YOU", "AGENT", "WHERE", "EXECUTE", "NOW", "RECENT", "tmux"]);
    ordered(card(resting, width, height, open), width < 100 ? ["READY", "AGENT", "WHERE"] : ["READY", "YOU", "AGENT", "WHERE", "RECENT"]);
  }
});

test("the card fits every width, and what it shows never resizes the list beside or above it", () => {
  const kept = [{ label: "Answer" as const, text: LONG }, { label: "Note" as const, text: "ask Ana" }];
  const inputs: Partial<BuildRenderModelInput>[] = [{}, words, { ...words, selectedMessage: LONG }, older, { ...words, selectedKept: kept }, { ...words, selectedMessage: LONG, selectedKept: kept, selectedMessageExpanded: true }, { ...words, workspaceEvidenceVisible: true }];
  for (let width = 30; width <= 230; width += 5) for (const height of [12, 24, 45]) for (const row of [working, resting]) for (const input of inputs) card(row, width, height, input);
  const other = managedSession("other", { title: "Other", group: "api", updatedAt: NOW });
  const list = (selectedId: string, input: Partial<BuildRenderModelInput>, width: number) => {
    const layout = renderSessions(buildRenderModel({ sessions: [working, other], selectedId, width, height: 30, now: NOW, guidanceHidden: true, ...input }), darkTheme);
    return [layout.listWidth, layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "other"), layout.footerRow];
  };
  for (const width of [60, 90, 120, 160]) for (const input of inputs.filter((each) => !each.selectedMessageExpanded && !each.workspaceEvidenceVisible)) assert.deepEqual(list("s", input, width), list("other", {}, width), `${width}`);
});

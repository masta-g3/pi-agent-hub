import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { remainingWords } from "../src/core/row-lead.js";
import { parseSessionContext } from "../src/core/session-context.js";
import type { RemainingItem, RuntimeSession } from "../src/core/types.js";
import { stripAnsi } from "../src/tui/theme.js";
import { buildInboxSnapshot, inboxDetail } from "../src/web/inbox.js";
import { managedSession } from "./helpers.js";
import { renderFleet, rowLine } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
const merge: RemainingItem[] = [{ label: "Merge", detail: "PR #42" }];
const several: RemainingItem[] = [{ label: "Merge" }, { label: "Clean up" }, { label: "Clean up" }];
const workflow = { updatedAt: NOW, activeIndex: 1, currentStepComplete: true, steps: [{ id: "plan", short: "Plan" }, { id: "commit", short: "Commit" }] };
const row = (id: string, remaining?: RemainingItem[], values: Partial<RuntimeSession> = {}) => managedSession(id, {
  title: `Title-${id}`, group: "plaza", status: "idle", createdAt: NOW, updatedAt: NOW, lastActivityAt: NOW - 7_200_000,
  context: { version: 1, updatedAt: NOW, ...(remaining ? { remaining } : {}) }, ...values });

test("what is left to do is a bounded list, and a malformed one hides only itself", () => {
  const parse = (remaining: unknown) => parseSessionContext({ version: 1, updatedAt: 1, ticket: { id: "a-1" }, remaining });
  assert.deepEqual(parse([{ label: " Merge ", detail: "PR  #42", future: 1 }, { label: "Check" }])?.remaining, [{ label: "Merge", detail: "PR #42" }, { label: "Check" }]);
  for (const bad of [[], "Merge", [{ label: "" }], [{ label: "x".repeat(17) }], [{ label: "Merge", detail: "x".repeat(81) }], [{ label: "Merge" }, null], Array(17).fill({ label: "Merge" })]) {
    assert.deepEqual(parse(bad), { version: 1, updatedAt: 1, ticket: { id: "a-1" } });
  }
});

test("a row names what is left, with counts once one repeats", () => {
  assert.equal(remainingWords(undefined), "");
  assert.equal(remainingWords(merge), "Merge");
  assert.equal(remainingWords([{ label: "Merge" }, { label: "Check" }]), "Merge · Check");
  assert.equal(remainingWords(several), "Merge 1 · Clean up 2");
  assert.equal(remainingWords(several, true), "Merge +2");
});

test("terminal rows and board cards show it at the right of the title, and none without it", () => {
  for (const width of [60, 80, 120, 200]) for (const grouping of ["project", "stage"] as const) {
    const layout = renderFleet([row("a", merge, { workflow }), row("b", undefined, { workflow }), row("other", [{ label: "Clean up" }])], { width, height: 60, now: NOW, grouping, selectedId: "b" });
    const text = layout.lines.map(stripAnsi).join("\n");
    assert.match(text, /plaza.*Merge +2h/, `${width} ${grouping}\n${text}`);
    assert.match(text, /plaza.*Clean up +2h/, `${width} ${grouping}\n${text}`);
    assert.equal(text.match(/Merge/g)?.length, 1, `${width} ${grouping}\n${text}`);
    assert.ok(layout.lines.every((line) => visibleWidth(line) <= width));
  }
});

test("a narrow terminal row shortens it, and drops it before the title is unreadable", () => {
  const at = (width: number) => stripAnsi(rowLine(renderFleet([row("a", several)], { width, height: 40, now: NOW }), "a"));
  assert.match(at(80), /Merge 1 · Clean up 2 +2h/);
  assert.match(stripAnsi(rowLine(renderFleet([row("a", several, { title: "A title that needs its room" })], { width: 60, height: 40, now: NOW }), "a")), /needs its room +Merge \+2/);
  assert.match(at(34), /plaza · Title.*Merge \+2/);
  assert.match(at(30), /plaza/);
});

test("a narrow row keeps an orchestrator's failed ticket before what is left", () => {
  const run = { unit: "tickets", nodes: [{ label: "a-1", state: "active" as const }], tickets: [{ id: "a-1", state: "parked" as const, note: "Which one?" }] };
  const values = { title: "A run with a long title", orchestration: { ticketIds: ["a-1"] }, lens: { run }, status: "running" } as unknown as Partial<RuntimeSession>;
  const at = (width: number, remaining?: RemainingItem[]) => stripAnsi(rowLine(renderFleet([row("a", remaining, values)], { width, height: 40, now: NOW, fleetGrouping: "repo" }), "a"));
  const signalled = Array.from({ length: 70 }, (_, index) => index + 30).filter((width) => at(width).includes("parked"));
  assert.ok(signalled.length > 10);
  for (const width of signalled) assert.match(at(width, merge), /parked/, `${width}: ${at(width, merge)}`);
});

test("a request keeps its headline and says what is left beside it; an archived row does not", () => {
  const ready = row("a", merge, { status: "waiting", context: { version: 1, updatedAt: NOW, remaining: merge, attention: { kind: "ready", text: "PR opened", requestId: "r" } } });
  assert.match(stripAnsi(rowLine(renderFleet([ready], { width: 90, height: 40, now: NOW }), "a")), /PR opened.*Merge/);
  const archived = row("z", merge, { bucket: "archived", bucketChangedAt: NOW });
  assert.doesNotMatch(renderFleet([archived, row("b")], { width: 90, height: 40, now: NOW, selectedId: "b" }).lines.map(stripAnsi).join("\n"), /Merge/);
});

test("the selected card lists each item with its detail", () => {
  const card = renderFleet([row("a", [...merge, { label: "Clean up" }])], { width: 160, height: 40, now: NOW }).lines.map(stripAnsi).join("\n");
  assert.match(card, /LEFT +Merge · PR #42 *\n.*│ +Clean up/);
});

test("the web list, board and session page carry it; an archived row does not", () => {
  const rows = [row("a", merge, { workflow }), row("b"), row("z", merge, { bucket: "archived", bucketChangedAt: NOW })];
  const list = JSON.parse(JSON.stringify(buildInboxSnapshot(rows, NOW)));
  const found: Record<string, unknown> = {};
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") {
      const item = value as { id?: string; remaining?: unknown };
      if (item.id && item.remaining) found[item.id] = item.remaining;
      Object.values(value).forEach(walk);
    }
  };
  walk(list);
  assert.deepEqual(found, { a: { text: "Merge", short: "Merge" } });
  assert.deepEqual(inboxDetail(rows, "a", NOW)?.card.remaining, merge);
  assert.equal(inboxDetail(rows, "b", NOW)?.card.remaining, undefined);
});

test("it never moves a row, changes its order or asks for anything", () => {
  const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (key, item) => key === "remaining" ? undefined : item));
  const rows = (remaining?: RemainingItem[]) => [row("a", remaining), row("b", undefined, { lastActivityAt: NOW - 1000 }), row("c", remaining, { status: "running" })];
  assert.deepEqual(strip(buildInboxSnapshot(rows(merge), NOW)), strip(buildInboxSnapshot(rows(), NOW)));
});

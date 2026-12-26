import test from "node:test";
import assert from "node:assert/strict";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import type { RuntimeSession } from "../src/core/types.js";
import type { BuildRenderModelInput } from "../src/tui/render-model.js";
import { stripAnsi } from "../src/tui/theme.js";
import { managedSession, withEnv } from "./helpers.js";
import { dockStart, renderFleet, rowLine } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
const session = (id: string, values: Partial<RuntimeSession> = {}) =>
  managedSession(id, { title: `Title of ${id}`, cwd: "/src/other", group: "storefront", createdAt: 1, updatedAt: 1, lastActivityAt: NOW - 180_000, status: "running", ...values });
const render = (rows: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => renderFleet(rows, { now: NOW, width: 160, height: 40, ...input });
/** The selected session's card: right of the list, or docked under it. */
const cardRowsOf = (layout: ReturnType<typeof render>) => {
  const plain = layout.lines.map(stripAnsi);
  return dockStart(layout) >= 0 ? plain.slice(dockStart(layout)) : plain.filter((line) => line.includes("│")).map((line) => sliceByColumn(line, layout.listWidth + 1, 400));
};
const card = (rows: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => cardRowsOf(render(rows, input));

test("a title row keeps the project whole while about ten cells of the title fit, at every width and without color", async () => {
  const rows = [session("a", { group: "llmpedia_workflows", title: "Editorial Model Routing" }), session("b", { group: "map", title: "Trail Improvements", unopened: true }),
    session("c", { group: "a-project-name-that-is-far-too-long-for-any-row-in-a-narrow-window", title: "Short" })];
  for (const color of [undefined, "1"]) await withEnv({ NO_COLOR: color }, () => {
    for (let width = 30; width <= 200; width += 1) for (const height of [12, 40]) {
      const layout = render(rows, { width, height, selectedId: "b" });
      assert.ok(layout.lines.every((line) => visibleWidth(line) <= width), `${width}x${height}`);
      const at = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "a");
      if (at < 0) continue;
      const row = stripAnsi(layout.lines[at]!).split("│")[0]!;
      const title = /llmpedia_workflows · (\S.*?)(?: {2,}|\s*$)/u.exec(row)?.[1];
      if (title) assert.ok(visibleWidth(title) >= 9, `${width}: ${row}`);
      else assert.ok(width < 40, `the whole project from 40: ${row}`);
      assert.match(row, /\S+ · \S/u, `${width}: ${row}`);
    }
  });
});

test("a repo heading that repeats the project replaces it; another project still shows", () => {
  const rows = [session("a", { cwd: "/src/map", group: "Map" }), session("b", { cwd: "/src/map", group: "atlas" })];
  const layout = render(rows, { fleetGrouping: "repo" });
  assert.match(rowLine(layout, "a"), /● Title of a|[\u2800-\u28ff] Title of a/u);
  assert.match(rowLine(layout, "b"), /atlas · Title of b/);
  assert.doesNotMatch(cardRowsOf(layout)[0]!, /Map ·/);
});

test("archived rows keep their bracket badge", () => {
  assert.match(rowLine(render([session("a"), session("old", { bucket: "archived", bucketChangedAt: NOW - 60_000, status: "stopped" })], { archiveExpanded: true }), "old"), /\[storefront\] Title of old/);
});

test("the card says how long ago a working session last did something, muted, and nothing when Pi did not say", () => {
  const activity = { current: { tool: "bash", detail: "npm test", at: NOW - 7_200_000 }, eventAt: NOW - 3_600_000 };
  const text = (rows: RuntimeSession[], input = {}) => card(rows, input).join("\n");
  assert.match(text([session("a", { activity })]), /last activity 1h ago/);
  assert.match(text([session("a", { activity })], { width: 80 }), /last activity 1h ago/);
  assert.match(text([session("a", { activity })], { selectedMessage: "Half a sen", selectedWriting: true, selectedEventAt: NOW - 2_000 }), /last activity just now/);
  for (const row of [session("a", { activity: { current: activity.current } }), session("a", { activity, status: "waiting" })]) assert.doesNotMatch(text([row]), /last activity/);
  // A narrow metadata line drops it whole, never a part of it.
  for (let width = 30; width <= 160; width += 1) for (const line of card([session("a", { activity, model: { provider: "anthropic", id: "claude-opus-4-5" } })], { width })) {
    if (/last act/u.test(line)) assert.match(line, /last activity 1h ago/, `${width}`);
  }
});

test("a waiting message keeps its words before its timing on a narrow card", () => {
  const selectedQueued = { messages: [{ text: "Use the sandbox key, not the live one", delivery: "steer" as const }] };
  assert.match(card([session("a")], { selectedQueued }).join("\n"), /QUEUED +Use the sandbox key, not the live one {2}after this step/);
  const narrow = card([session("a")], { selectedQueued, width: 34, height: 60 }).join("\n");
  assert.match(narrow, /QUEUED +Use the /);
  assert.doesNotMatch(narrow, /after this/);
});

test("a hidden child request stays on its row down to 30 columns", () => {
  const ask = { context: { version: 1 as const, updatedAt: NOW, attention: { requestId: "r", kind: "question" as const, text: "Which?" } } };
  const kid = (id: string, extra: Partial<RuntimeSession>) => session(id, { kind: "subagent", parentId: "a", agentName: id, ...extra });
  const rows = [session("a", { title: "Checkout flow", additionalCwds: ["/src/b", "/src/c"] }), kid("k1", {}), kid("k2", { status: "waiting", ...ask })];
  for (let width = 30; width <= 160; width += 1) assert.match(rowLine(render(rows, { width }), "a"), /\?1/, `${width}`);
});

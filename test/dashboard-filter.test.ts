import test from "node:test";
import assert from "node:assert/strict";
import { dashboardFilterFromState, dashboardFilterState, parseDashboardFilter, serializeDashboardFilter, matchesDashboardFilter, type DashboardFilter } from "../src/core/dashboard-filter.js";
import { createSessionTreeIndex, orderedSessionRows } from "../src/core/session-tree.js";
import type { RuntimeSession } from "../src/core/types.js";

function session(id: string, bucket?: "backlog" | "archived", parentId?: string): RuntimeSession {
  return {
    id,
    title: id,
    cwd: `/tmp/${id}`,
    group: "default",
    tmuxSession: `pi-agent-hub-${id}`,
    status: "idle",
    createdAt: 1,
    updatedAt: 1,
    ...(bucket ? { bucket } : {}),
    ...(parentId ? { parentId, kind: "subagent" as const } : {}),
  };
}

const all = new Set(["active", "backlog", "archived"] as const);

test("dashboard filter defaults to all lifecycle values and preserves ordinary text", () => {
  assert.deepEqual(parseDashboardFilter(undefined), { lifecycle: all });
  assert.deepEqual(parseDashboardFilter("release"), { lifecycle: all, text: "release" });
  assert.equal(serializeDashboardFilter(parseDashboardFilter("release")), "release");
});

test("dashboard filter parses lifecycle OR sets canonically", () => {
  const filter = parseDashboardFilter("lifecycle:archived,backlog release");
  assert.deepEqual(filter, { lifecycle: new Set(["backlog", "archived"]), text: "release" });
  assert.equal(serializeDashboardFilter(filter), "lifecycle:backlog,archived release");
});

test("unknown lifecycle values do not hide valid text and an empty clause is explicit", () => {
  assert.deepEqual(parseDashboardFilter("lifecycle:future release"), { lifecycle: all, text: "release" });
  assert.deepEqual(parseDashboardFilter("lifecycle:"), { lifecycle: new Set() });
  assert.equal(serializeDashboardFilter({ lifecycle: new Set() }), "lifecycle:");
});

test("ordered session rows apply lifecycle OR matching before tree context", () => {
  const active = session("active");
  const backlog = session("backlog", "backlog");
  const archived = session("archived", "archived");
  assert.deepEqual(orderedSessionRows([active, backlog, archived], "lifecycle:archived,backlog").map((row) => row.id), ["backlog", "archived"]);
});

test("lifecycle matching uses the owner lifecycle for descendants", () => {
  const owner = session("owner", "backlog");
  const child = session("child", undefined, owner.id);
  const tree = createSessionTreeIndex([owner, child]);
  const backlog: DashboardFilter = { lifecycle: new Set(["backlog"]) };
  const archived: DashboardFilter = { lifecycle: new Set(["archived"]) };
  assert.equal(matchesDashboardFilter(owner, backlog, tree), true);
  assert.equal(matchesDashboardFilter(child, backlog, tree), true);
  assert.equal(matchesDashboardFilter(child, archived, tree), false);
});

test("status: and group: tokens match those fields exactly and combine with text and lifecycle", () => {
  const failing = { ...session("Fix error toast"), status: "error" as const, group: "rapid" };
  const titled = { ...session("error"), group: "api" };
  const apiError = { ...session("deploy"), status: "error" as const, group: "api" };
  const archivedApiError = { ...session("old", "archived"), status: "error" as const, group: "api" };
  const rows = [failing, titled, apiError, archivedApiError];
  const ids = (value: string) => rows.filter((row) => matchesDashboardFilter(row, parseDashboardFilter(value))).map((row) => row.id);
  assert.deepEqual(ids("status:error"), ["Fix error toast", "deploy", "old"]);
  assert.deepEqual(ids("group:api"), ["error", "deploy", "old"]);
  assert.deepEqual(ids("status:error group:api"), ["deploy", "old"]);
  assert.deepEqual(ids("lifecycle:active status:error group:api"), ["deploy"]);
  assert.deepEqual(ids("status:error toast"), ["Fix error toast"]);
  assert.deepEqual(parseDashboardFilter("Status:ERROR group:api release"), { lifecycle: all, status: "error", group: "api", text: "release" });
  assert.equal(serializeDashboardFilter(parseDashboardFilter("release group:api status:error lifecycle:archived")), "lifecycle:archived status:error group:api release");
  assert.deepEqual(parseDashboardFilter("status:future release"), { lifecycle: all, text: "status:future release" });
});

test("a producer outcome headline is searchable without replacing the session title", () => {
  const row = { ...session("Original identity"), context: { version: 1 as const, updatedAt: 2, attention: { requestId: "r1", kind: "ready" as const, title: "Owned chart now matches wanted chart", text: "Full handoff" } } };
  assert.equal(matchesDashboardFilter(row, parseDashboardFilter("owned chart")), true);
  assert.equal(row.title, "Original identity");
});

test("a quoted group name with spaces round-trips through parse, serialize and saved state", () => {
  const filter = parseDashboardFilter('group:"my api" release');
  assert.deepEqual(filter, { lifecycle: all, group: "my api", text: "release" });
  assert.equal(serializeDashboardFilter(filter), 'group:"my api" release');
  assert.deepEqual(parseDashboardFilter(serializeDashboardFilter(filter)), filter);
  const state = dashboardFilterState(filter);
  assert.deepEqual(state, { lifecycle: ["active", "backlog", "archived"], group: "my api", text: "release" });
  assert.deepEqual(dashboardFilterFromState(JSON.parse(JSON.stringify(state))), filter);
  const quoted = parseDashboardFilter(serializeDashboardFilter({ lifecycle: new Set(all), group: 'say "hi"' }));
  assert.equal(quoted.group, 'say "hi"');
});

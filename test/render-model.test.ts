import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { boardLaneRows, buildDashboardProjection, buildRenderModel, needsYouOwners, otherRequestCounts, retainSelectionAfterRefresh, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { renderSessions, workflowStepMarker } from "../src/tui/layout.js";
import { darkTheme, lightTheme, stripAnsi, styleToken } from "../src/tui/theme.js";
import type { ManagedSession, RuntimeSession, SessionStatus } from "../src/core/types.js";

function session(id: string, group: string, status: SessionStatus, title = id): ManagedSession {
  return {
    id,
    title,
    cwd: `/tmp/${title}`,
    group,
    tmuxSession: `pi-agent-hub-${id}`,
    status,
    createdAt: 1,
    updatedAt: 1,
  };
}

function modelRows(model: ReturnType<typeof buildRenderModel>) {
  return model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));
}

const workspaceCapabilities = {
  openSession: true, restart: true, sendMessage: true, deleteSession: true,
  pinSidePane: true, assignSidePaneSlot: true, focusSidePaneSlot: true, closeSidePane: true, resizeSidePane: true, acknowledge: true,
};

function workspaceModel(input: BuildRenderModelInput) {
  const selected = input.sessions.find((item) => item.id === input.selectedId) as RuntimeSession | undefined;
  if (!selected) return buildRenderModel(input);
  const pinSlots = input.pinSlots ?? [];
  const commands = buildDashboardCommands({
    sessions: input.sessions,
    selectedId: selected.id,
    capabilities: workspaceCapabilities,
    pinState: {
      slots: pinSlots,
      activeSessionId: input.activePinnedSessionId,
      count: pinSlots.filter(Boolean).length,
      capacity: input.pinCapacity ?? 2,
      constrained: input.pinConstrained ?? false,
    },
  });
  return buildRenderModel({
    ...input,
    workspaceCommands: selectWorkspaceCommands(selected, commands, 3),
    workspaceEvidenceVisible: input.workspaceEvidenceVisible ?? true,
    workspaceFullScreen: input.grouping === "stage" && input.width < 120,
  });
}

test("new-user coaching teaches the real empty tiers and daily-loop footer", () => {
  for (const width of [40, 60, 100, 119, 120, 159, 160]) {
    const model = buildRenderModel({
      sessions: [], width,
      cockpitOnboarding: { cohort: "new", phase: "learning" },
    });
    assert.deepEqual(model.sections.map((section) => section.title), ["NEEDS YOU", "HEALTH", "NEW", "ACTIVE", "QUIET"]);
    assert.equal(model.guidance.coach, true);
    assert.match(model.footer, /\] Next request · p Reply · : All actions/);
    const rendered = renderSessions(model, darkTheme);
    assert.equal(rendered.lines.every((line) => visibleWidth(line) <= width), true);
    const text = stripAnsi(rendered.lines.join("\n"));
    assert.match(text, /an agent's explicit request/);
    assert.match(text, /create the first managed Pi/);
  }
});

test("empty coaching keeps its create and return actions at short heights", () => {
  const model = buildRenderModel({
    sessions: [], width: 60, height: 8,
    cockpitOnboarding: { cohort: "new", phase: "learning" },
  });
  const rendered = renderSessions(model, darkTheme);
  const text = stripAnsi(rendered.lines.join("\n"));
  assert.match(text, /FOR YOU/);
  assert.match(text, /create the first managed Pi session/);
  assert.match(text, /Ctrl\+Q Return/);
  assert.equal(rendered.lines.length, 8);

  const roomier = stripAnsi(renderSessions(buildRenderModel({
    sessions: [], width: 60, height: 10,
    cockpitOnboarding: { cohort: "new", phase: "learning" },
  }), darkTheme).lines.join("\n"));
  assert.match(roomier, /HEALTH/);
  assert.match(roomier, /WORKING/);
  assert.match(roomier, /create the first managed Pi session/);
});

test("coaching stays width-safe at short heights and yields to real selected rows", () => {
  const active = session("api", "app", "running");
  const model = buildRenderModel({
    sessions: [active], selectedId: "api", width: 60, height: 8,
    cockpitOnboarding: { cohort: "new", phase: "learning" },
  });
  const rendered = renderSessions(model, lightTheme);
  assert.equal(rendered.lines.length, 8);
  assert.equal(rendered.lines.every((line) => visibleWidth(line) <= 60), true);
  const text = stripAnsi(rendered.lines.join("\n"));
  assert.match(text, /api/);
  assert.match(text, /\] Next request/);
});

test("coaching stays out of board pin filter and full-screen workspace modes", () => {
  const active = session("api", "app", "running");
  const coaching = { cohort: "new" as const, phase: "learning" as const };
  for (const model of [
    buildRenderModel({ sessions: [active], width: 120, grouping: "stage", cockpitOnboarding: coaching }),
    buildRenderModel({ sessions: [active], width: 120, pinSlots: ["api"], cockpitOnboarding: coaching }),
    buildRenderModel({ sessions: [active], width: 120, filter: "api", cockpitOnboarding: coaching }),
    buildRenderModel({ sessions: [active], width: 80, grouping: "stage", workspaceFullScreen: true, cockpitOnboarding: coaching }),
  ]) assert.equal(model.guidance.coach, false);
});

test("existing-user release cue stays below real attention and survives an empty fleet", () => {
  const needs = { ...session("needs", "app", "waiting", "Needs"), context: {
    version: 1 as const, updatedAt: 2, attention: { requestId: "req/1", kind: "question" as const, text: "Choose" },
  } };
  const active = session("active", "app", "running", "Active");
  for (const sessions of [[needs, active], []]) {
    const model = buildRenderModel({ sessions, width: 100, releaseCueEnabled: true });
    assert.equal(model.guidance.releaseCue?.id, "cockpit-inbox-loop-v1");
    const text = stripAnsi(renderSessions(model, darkTheme).lines.join("\n"));
    assert.match(text, /NEW DAILY LOOP/);
    if (sessions.length) {
      const lines = text.split("\n");
      assert.ok(lines.findIndex((line) => line.includes("Needs")) < lines.findIndex((line) => line.includes("NEW DAILY LOOP")));
      assert.ok(lines.findIndex((line) => line.includes("NEW DAILY LOOP")) < lines.findIndex((line) => /^ [─▸]─ WORKING/.test(line)));
    }
  }
});

test("release cue follows project-mode suppression rules", () => {
  const active = session("api", "app", "running");
  for (const model of [
    buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, grouping: "stage" }),
    buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, pinSlots: ["api"] }),
    buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, filter: "api" }),
    buildRenderModel({ sessions: [active], width: 80, releaseCueEnabled: true, grouping: "stage", workspaceFullScreen: true }),
    buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, guidanceHidden: true }),
  ]) assert.equal(model.guidance.releaseCue, undefined);
});

test("release cue is version-scoped and coaching takes its place while it runs", () => {
  const active = session("api", "app", "running");
  assert.equal(buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, dismissedReleaseCueId: "cockpit-inbox-loop-v1" }).guidance.releaseCue, undefined);
  assert.equal(buildRenderModel({ sessions: [active], width: 120, releaseCueEnabled: true, dismissedReleaseCueId: "cockpit-daily-loop-v1" }).guidance.releaseCue?.id, "cockpit-inbox-loop-v1");
  const coached = buildRenderModel({ sessions: [active], width: 120, cockpitOnboarding: { cohort: "new", phase: "learning" } });
  assert.equal(coached.guidance.coach, true);
  assert.equal(coached.guidance.releaseCue?.id, "cockpit-coaching-v1");
});

test("repo identity uses primary source paths and disambiguates duplicate basenames across the full fleet", () => {
  const sessions = [
    { ...session("plain", "default", "idle", "Plain"), cwd: "/work/alpha/api", additionalCwds: ["/work/extra"] },
    { ...session("duplicate", "default", "running", "Duplicate"), cwd: "/other/beta/api" },
    { ...session("worktree", "default", "idle", "Worktree"), cwd: "/state/worktrees/api", worktrees: [{ path: "/state/worktrees/api", repoRoot: "/source/product", branch: "feature/x", baseBranch: "main", role: "primary" as const }] },
    { ...session("legacy", "default", "idle", "Legacy"), cwd: "/state/legacy", worktreePath: "/state/legacy", worktreeRepoRoot: "/source/legacy-product", worktreeBranch: "legacy", worktreeBaseBranch: "main", worktreeOwnedByHub: true },
    { ...session("root", "default", "idle", "Root"), cwd: "/" },
  ];
  const model = buildRenderModel({ sessions, width: 120 });
  const rows = new Map(modelRows(model).map((row) => [row.id, row]));

  assert.equal(rows.get("plain")?.repoKey, "/work/alpha/api");
  assert.equal(rows.get("worktree")?.repoKey, "/source/product");
  assert.equal(rows.get("legacy")?.repoKey, "/source/legacy-product");
  assert.equal(rows.get("root")?.repoLabel, "/");
  assert.notEqual(rows.get("plain")?.repoLabel, rows.get("duplicate")?.repoLabel);
  assert.match(rows.get("plain")?.repoLabel ?? "", /api/);
  assert.match(rows.get("duplicate")?.repoLabel ?? "", /api/);
});

test("repo fleet sections are alphabetical, flat, collapsible, and retain a separate archive", () => {
  const attention = { version: 1 as const, updatedAt: 2, attention: { requestId: "r1", kind: "question" as const, text: "Choose" } };
  const sessions = [
    { ...session("z-quiet", "one", "idle", "Z quiet"), cwd: "/repos/zeta" },
    { ...session("a-active", "two", "running", "A active"), cwd: "/repos/alpha" },
    { ...session("a-needs", "three", "waiting", "A needs"), cwd: "/repos/alpha", context: attention },
    { ...session("a-child", "different", "idle", "child"), cwd: "/elsewhere", kind: "subagent" as const, parentId: "a-active", context: { ...attention, attention: { ...attention.attention, requestId: "child" } } },
    { ...session("archived", "four", "stopped", "Old"), cwd: "/repos/alpha", bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const model = buildRenderModel({ sessions, width: 100, fleetGrouping: "repo", expandedProjectParentIds: new Set(["a-active"]) });

  assert.deepEqual(model.sections.map((section) => section.title), ["alpha", "zeta", "ARCHIVED"]);
  assert.deepEqual(model.sections[0]?.groups.map((group) => group.name), [""]);
  assert.deepEqual(model.sections[0]?.groups[0]?.sessions.map((row) => row.id), ["a-needs", "a-active", "a-child"]);
  assert.equal(model.sections[0]?.sessionsTotal, 2);
  assert.equal(model.sections[0]?.ownerAttentionCount, 1);
  assert.equal(model.sections[0]?.hiddenChildRequestCount, 0);
  assert.equal(model.cockpitNavigation.length, 6);

  const key = model.sections[0]?.repoKey;
  assert.ok(key);
  const collapsed = buildRenderModel({ sessions, width: 100, fleetGrouping: "repo", collapsedRepos: new Set([key!]), selectedRepo: key });
  assert.equal(collapsed.sections[0]?.collapsed, true);
  assert.equal(collapsed.sections[0]?.groups.length, 0);
  assert.equal(collapsed.sections[0]?.hiddenChildRequestCount, 1);
  const layout = renderSessions(collapsed);
  assert.ok(layout.rowTargets.some((target) => target?.kind === "repo-header" && target.repoKey === key));
  assert.deepEqual(layout.tierChips, []);
  const expandedText = renderSessions(model).lines.map(stripAnsi);
  assert.doesNotMatch(expandedText.find((line) => line.includes("child")) ?? "", /\[[^\]]+\]/);
});

test("repo projection preserves health order, Backlog, and unresolved ancestry without duplicates", () => {
  const rows = [
    { ...session("quiet", "z", "idle"), cwd: "/repo/app" },
    { ...session("active", "a", "running"), cwd: "/repo/app" },
    { ...session("error", "z", "error"), cwd: "/repo/app" },
    { ...session("backlog", "a", "idle"), cwd: "/repo/app", bucket: "backlog" as const },
    { ...session("orphan", "a", "idle"), cwd: "/repo/orphan", kind: "subagent" as const, parentId: "missing" },
    { ...session("cycle-a", "a", "idle"), cwd: "/repo/cycle", kind: "subagent" as const, parentId: "cycle-b" },
    { ...session("cycle-b", "a", "idle"), cwd: "/repo/cycle", kind: "subagent" as const, parentId: "cycle-a" },
  ];
  const model = buildRenderModel({ sessions: rows, width: 100, fleetGrouping: "repo" });
  const app = model.sections.find((section) => section.repoKey === "/repo/app")!;
  assert.deepEqual(app.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["error", "active", "quiet", "backlog"]);
  assert.equal(modelRows(model).find((row) => row.id === "backlog")?.section, "backlog");
  assert.deepEqual(new Set(modelRows(model).map((row) => row.id)), new Set(rows.map((row) => row.id)));
  assert.equal(modelRows(model).length, rows.length);
});

test("filtered repo headers retain full-fleet request scope without child promotion", () => {
  const request = { version: 1 as const, updatedAt: 2, attention: { requestId: "r", kind: "question" as const, text: "Choose" } };
  const parent = { ...session("parent", "default", "idle", "Find me"), cwd: "/repo/app" };
  const child = { ...session("child", "default", "waiting"), kind: "subagent" as const, parentId: "parent", context: request };
  const other = { ...session("other", "default", "waiting"), cwd: "/repo/app", context: request };
  const hiddenChild = { ...child, id: "hidden-child", parentId: "other" };
  const model = buildRenderModel({ sessions: [parent, child, other, hiddenChild], width: 100, fleetGrouping: "repo", filter: "Find me" });
  const section = model.sections[0]!;
  assert.equal(section.sessionsVisible, 1);
  assert.equal(section.sessionsTotal, 2);
  assert.equal(section.ownerAttentionCount, 1);
  assert.equal(section.hiddenChildRequestCount, 1);
  assert.equal(modelRows(model)[0]?.cockpitTier, "quiet");
});

test("card group labels keep complete Unicode beside the title without brackets", () => {
  const parent = { ...session("one", "😀 Project with a long label", "running", "Task"), cwd: "/repos/actual" };
  for (const width of [40, 44, 52]) {
    const layout = renderSessions(buildRenderModel({ sessions: [parent], width, fleetGrouping: "repo", selectedRepo: "/repos/actual" }));
    const titleIndex = layout.rowTargets.findIndex((target) => target?.kind === "session");
    const title = stripAnsi(layout.lines[titleIndex]!);
    assert.match(title, /● Task {3}😀 /);
    assert.doesNotMatch(title, /[[\]]/);
    assert.ok(layout.lines.every((line) => visibleWidth(line) <= width));
  }
});

test("parent cards show the chosen group once and keep actual repo identity separate", () => {
  const parent = { ...session("parent", "My project", "running", "Task"), cwd: "/repos/actual-repo",
    workflow: WORKFLOW, context: { version: 1 as const, updatedAt: 2, ticket: { id: "task-001", subtitle: "Do the useful work" } } };
  for (const width of [40, 60, 100, 160]) {
    for (const grouping of ["project", "stage"] as const) {
      for (const pinned of [false, true]) {
        const model = buildRenderModel({ sessions: [parent], selectedId: parent.id, width, grouping,
          ...(pinned ? { pinSlots: [parent.id] } : {}) });
        const layout = renderSessions(model);
        const card = layout.lines.filter((_, index) => {
          const target = layout.rowTargets[index];
          return (target?.kind === "session" || target?.kind === "session-continuation") && target.id === parent.id;
        }).map(stripAnsi).join("\n");
        if (grouping === "stage" && width >= 100) {
          assert.doesNotMatch(card, /\[My project\]/);
          assert.match(layout.lines.map(stripAnsi).join("\n"), /My project/);
        } else if (grouping === "stage") {
          assert.match(card, /\[My pr…\] Task/, `${width} ${grouping}: ${card}`);
        } else if (!pinned) {
          // The docked fleet card names its group without brackets on the title row, once.
          const dock = cardRowsOf(layout).join("\n");
          assert.match(dock.split("\n").find((line) => line.includes("Task")) ?? "", /● Task {2}My project/, `${width} ${grouping}: ${dock}`);
          assert.equal(dock.match(/My project/g)?.length ?? 0, 1, dock);
          continue;
        } else {
          // Pin rows name the group beside the title, without brackets.
          assert.match(card, /● ▢1 Task {3}My project/, `${width} ${grouping}: ${card}`);
          assert.doesNotMatch(card, /\[My project\]/);
        }
        assert.equal(card.match(grouping === "stage" && width <= 60 ? /My pr…/g : /My project/g)?.length ?? 0,
          grouping === "stage" && width >= 100 ? 0 : 1, card);
      }
    }
  }
  const workspace = stripAnsi(renderSessions(workspaceModel({ sessions: [parent], selectedId: parent.id, width: 160 })).lines.join("\n"));
  assert.match(workspace, /actual-repo/);
  const repoView = buildRenderModel({ sessions: [parent], width: 100, fleetGrouping: "repo" });
  assert.equal(repoView.sections[0]?.repoKey, "/repos/actual-repo");
  assert.equal(repoView.sections[0]?.title, "actual-repo");
});

test("repo reveal and filtering share header visibility and effective folds", () => {
  const parent = { ...session("parent", "default", "idle"), cwd: "/repos/alpha" };
  const child = { ...session("child", "default", "idle"), kind: "subagent" as const, parentId: "parent", taskPreview: "needle" };
  const other = { ...session("other", "default", "idle"), cwd: "/repos/beta" };
  const collapsedRepos = new Set(["/repos/alpha"]);
  const input = { sessions: [parent, child, other], fleetGrouping: "repo" as const, collapsedRepos, width: 60,
    expandedProjectParentIds: new Set(["parent"]) };
  const revealed = buildRenderModel({ ...input, selectedId: "child", revealedSessionId: "child" });
  const repo = revealed.sections.find((section) => section.repoKey === "/repos/alpha")!;
  assert.equal(repo.collapsed, false);
  assert.deepEqual(repo.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["parent", "child"]);
  assert.ok(renderSessions(revealed).rowTargets.some((target) => target?.kind === "session" && target.id === "child"));
  const filtered = buildDashboardProjection({ ...input, filter: "needle" });
  assert.deepEqual(filtered.repoSections.map((section) => section.key), ["/repos/alpha"]);
  assert.deepEqual([...collapsedRepos], ["/repos/alpha"]);
});

test("a reveal inside a collapsed Status tier shows only the revealed tree under the folded header", () => {
  const parent = session("parent", "default", "idle");
  const child = { ...session("child", "default", "idle"), kind: "subagent" as const, parentId: "parent" };
  const other = session("other", "default", "idle");
  const model = buildRenderModel({ sessions: [parent, child, other], width: 100, collapsedSections: new Set(["quiet"]),
    expandedProjectParentIds: new Set(["parent"]), selectedId: "child", revealedSessionId: "child" });
  const quiet = model.sections.find((section) => section.cockpitTier === "quiet")!;
  assert.equal(quiet.collapsed, true);
  assert.deepEqual(quiet.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["parent", "child"]);
  const targets = renderSessions(model).rowTargets;
  assert.ok(targets.some((target) => target?.kind === "session" && target.id === "child"));
  assert.ok(!targets.some((target) => target?.kind === "session" && target.id === "other"));
});

test("group badges stay bounded and width-safe in status repo board archive and pin rows", () => {
  const first = { ...session("one", "default", "running", "Important title"), cwd: "/very/long/alpha-parent/shared-repository-name" };
  const second = { ...session("two", "default", "idle", "Second title"), cwd: "/very/long/beta-parent/shared-repository-name" };
  const archived = { ...session("old", "default", "stopped", "Old title"), cwd: "/archive/archive-repo", bucket: "archived" as const, bucketChangedAt: 1 };
  for (const input of [
    { sessions: [first, second, archived], selectedId: "one", width: 44 },
    { sessions: [first, second], selectedId: "one", width: 52, fleetGrouping: "repo" as const },
    { sessions: [{ ...first, workflow: WORKFLOW }, second], selectedId: "one", width: 60, grouping: "stage" as const },
    { sessions: [first, second], selectedId: "one", width: 80, pinSlots: ["one"] },
  ]) {
    const layout = renderSessions(buildRenderModel(input));
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= input.width, line);
    const cards = ["one", "two"].map((id) => layout.lines.filter((_, index) => {
      const target = layout.rowTargets[index];
      return (target?.kind === "session" || target?.kind === "session-continuation") && target.id === id;
    }).map(stripAnsi).join("\n"));
    // Board rows keep bracket badges; fleet and pin rows name the group as plain muted text.
    const badge = input.grouping === "stage" ? /\[[^\]]+\]/ : /^(?![\s\S]*\[)[\s\S]*default/;
    assert.ok(cards.every((card) => badge.test(card)), cards.join("\n"));
  }
  const archivedRow = dockRowsOf(renderSessions(buildRenderModel({ sessions: [archived], width: 60 }))).find((line) => line.includes("Old title")) ?? "";
  assert.match(archivedRow, /Old title {2}default/);
  const narrow = listRowsOf(renderSessions(buildRenderModel({ sessions: [first, second], width: 60 })));
  assert.ok(narrow.every((line) => !line.includes("[")), narrow.join("\n"));
  assert.equal(narrow.filter((line) => /title {2,3}default/.test(line)).length, 2, narrow.join("\n"));
});

test("dashboard projection supplies the same visible rows as rendering", () => {
  const sessions = [session("parent", "app", "running"), { ...session("child", "app", "running"), kind: "subagent" as const, parentId: "parent" }];
  const projection = buildDashboardProjection({ sessions, expandedProjectParentIds: new Set(["parent"]) });
  const model = buildRenderModel({ sessions, selectedId: "parent", width: 120, structuralProjection: projection, expandedProjectParentIds: new Set(["parent"]) });
  assert.deepEqual(modelRows(model).map((row) => row.id), projection.visible.map((row) => row.id));
});

test("collapsed owner trees report only hidden explicit child requests", () => {
  const attention = (kind: "ready" | "question" | "blocked", text: string) => ({ version: 1 as const, updatedAt: 2, attention: { kind, text } });
  const parent = session("parent", "app", "idle", "Parent");
  const question = { ...session("question", "app", "idle", "Question child"), kind: "subagent" as const, parentId: "parent", context: attention("question", "Choose") };
  const blocked = { ...session("blocked", "app", "waiting", "Blocked child"), kind: "subagent" as const, parentId: "parent", context: attention("blocked", "Unblock") };
  const ready = { ...session("ready", "app", "idle", "Ready child"), kind: "subagent" as const, parentId: "question", context: attention("ready", "Review") };
  const errorChild = { ...session("error", "app", "error", "Error child"), kind: "subagent" as const, parentId: "parent", context: attention("question", "Not visible while errored") };
  const sessions = [parent, question, blocked, ready, errorChild];

  const collapsed = buildRenderModel({ sessions, selectedId: "parent", width: 120 });
  const owner = modelRows(collapsed).find((row) => row.id === "parent");
  assert.equal(owner?.hiddenChildRequestCount, 3);
  assert.equal(owner?.cockpitTier, "quiet");
  assert.equal(owner?.attention, undefined);
  assert.equal(collapsed.sections.find((section) => section.key === "quiet")?.hiddenChildRequestCount, 3);

  const expanded = buildRenderModel({ sessions, selectedId: "parent", width: 120, expandedProjectParentIds: new Set(["parent"]) });
  assert.equal(modelRows(expanded).find((row) => row.id === "parent")?.hiddenChildRequestCount, undefined);
  assert.equal(expanded.sections.find((section) => section.key === "quiet")?.hiddenChildRequestCount, 0);

  const filtered = buildRenderModel({ sessions, selectedId: "question", width: 120, filter: "Question child" });
  assert.equal(modelRows(filtered).find((row) => row.id === "parent")?.hiddenChildRequestCount, 2);
  assert.equal(filtered.sections.find((section) => section.key === "quiet")?.hiddenChildRequestCount, 2);
});

test("hidden child requests attach only to the cockpit presentation owner", () => {
  const attention = { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } };
  const ancestor = session("ancestor", "app", "idle", "Ancestor");
  const linkedMain = { ...session("linked", "app", "idle", "Linked main"), parentId: "ancestor" };
  const child = { ...session("child", "app", "idle", "Child"), kind: "subagent" as const, parentId: "linked", context: attention };
  const model = buildRenderModel({ sessions: [ancestor, linkedMain, child], selectedId: "ancestor", width: 120 });
  const rows = modelRows(model);

  assert.equal(rows.find((row) => row.id === "ancestor")?.hiddenChildRequestCount, undefined);
  assert.equal(rows.find((row) => row.id === "linked")?.hiddenChildRequestCount, 1);
  assert.equal(model.sections.find((section) => section.key === "quiet")?.hiddenChildRequestCount, 1);
});

test("steady-state chrome names every mode and right-aligns primary owner signals", () => {
  const needs = { ...session("needs", "app", "waiting", "Needs"), context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } } };
  const health = session("health", "app", "error", "Health");
  const child = { ...session("child", "app", "idle", "Child"), kind: "subagent" as const, parentId: "needs" };
  const sessions = [needs, health, child];

  const project = renderSessions(buildRenderModel({ sessions, selectedId: "needs", width: 100 })).lines.map(stripAnsi);
  assert.match(project[0] ?? "", /^pi hub {2}FLEET\s+● × {2}2 sessions\s*$/);

  const board = renderSessions(buildRenderModel({ sessions, selectedId: "needs", grouping: "stage", width: 100 })).lines.map(stripAnsi);
  assert.match(board[0] ?? "", /^pi hub {2}WORKFLOW\s+2 active sessions · 1 needs you · 1 health\s*$/);

  const filteredBoard = renderSessions(buildRenderModel({ sessions, selectedId: "needs", grouping: "stage", width: 100, filter: "Needs" })).lines.map(stripAnsi);
  assert.match(filteredBoard[0] ?? "", /^pi hub {2}WORKFLOW\s+1\/2 active sessions · 1 needs you\s*$/);

  const allMatchedProject = renderSessions(buildRenderModel({ sessions: [needs, child], selectedId: "needs", width: 100, filter: "Needs" })).lines.map(stripAnsi);
  assert.match(allMatchedProject[0] ?? "", /^pi hub {2}FLEET\s+● {2}1\/1 sessions\s*$/);
  assert.match(allMatchedProject.join("\n"), /FILTERED\s+Needs\s+0 hidden/);
  const allMatchedBoard = renderSessions(buildRenderModel({ sessions: [needs, child], selectedId: "needs", grouping: "stage", width: 100, filter: "Needs" })).lines.map(stripAnsi);
  assert.match(allMatchedBoard[0] ?? "", /^pi hub {2}WORKFLOW\s+1\/1 active sessions · 1 needs you\s*$/);
  assert.match(allMatchedBoard.join("\n"), /FILTERED\s+Needs\s+0 hidden/);

  const pinned = renderSessions(buildRenderModel({ sessions, selectedId: "needs", width: 100, pinSlots: ["needs"], pinCapacity: 2 })).lines.map(stripAnsi);
  assert.match(pinned[0] ?? "", /^pi hub {2}PINNED FLEET\s+2 sessions · 1 pinned · 1 needs you · 1 health\s*$/);

  const workspace = renderSessions(workspaceModel({ sessions, selectedId: "needs", width: 100 })).lines.map(stripAnsi);
  assert.match(workspace.join("\n"), /Needs[\s\S]*LIVE DETAILS/);
});

test("selecting a parent or child paints the whole visible owner tree", () => {
  const parent = { ...session("parent", "app", "running", "Parent"), context: { version: 1 as const, updatedAt: 2, ticket: { id: "tree-001", subtitle: "Tree context" } } };
  const child = { ...session("child", "app", "running", "Child"), kind: "subagent" as const, parentId: "parent", agentName: "worker", taskPreview: "Inspect" };
  const sibling = session("sibling", "app", "running", "Sibling");
  const theme = { ...darkTheme, selectedBg: "#010203" };
  const selectedBg = "\u001b[48;2;1;2;3m";
  for (const selectedId of ["parent", "child"]) {
    const layout = renderSessions(buildRenderModel({
      sessions: [parent, child, sibling], selectedId, width: 100, expandedProjectParentIds: new Set(["parent"]),
    }), theme);
    const lines = layout.lines;
    // The roster carries the plate; the side pane beside it reads off the base background.
    const rosterLine = (title: string) => lines.find((line) => stripAnsi(line).slice(0, layout.listWidth).includes(title)) ?? "";
    for (const title of ["Parent", "worker"]) {
      assert.ok(rosterLine(title).includes(selectedBg), `${title} uses selected background`);
    }
    if (selectedId === "parent") assert.match(cardRowsOf(layout).join("\n"), /Tree context/);
    assert.ok(!rosterLine("Sibling").includes(selectedBg));
    // A selected parent is a striped card; a selected child marks only its own micro row.
    // In the list, a selected parent stripes its module rows; a selected child marks only its own micro row.
    const listRule = lines.map(stripAnsi).findIndex((line, index) => index > 0 && /^─{20,}$/u.test(line.trim()));
    const striped = lines.slice(0, listRule < 0 ? lines.length : listRule).map(stripAnsi).filter((line) => line.startsWith("▌"));
    if (selectedId === "parent") {
      assert.ok(striped.length >= 1, striped.join("\n"));
      assert.ok(striped.some((line) => /^▌ +(?:▾ )?● Parent/.test(line)), striped.join("\n"));
    } else {
      assert.equal(striped.length, 1);
      assert.match(striped[0] ?? "", /worker/);
    }
  }
});

test("fleet owner trees use card surfaces instead of tree gutters", () => {
  const parent = { ...session("parent", "app", "running", "Parent"), context: { version: 1 as const, updatedAt: 2, ticket: { id: "tree-001", subtitle: "Tree context" } } };
  const child = { ...session("child", "app", "idle", "Child"), kind: "subagent" as const, parentId: "parent", agentName: "worker", taskPreview: "Inspect" };
  const backlog = { ...session("backlog", "app", "idle", "Backlog"), bucket: "backlog" as const };
  for (const width of [60, 120]) {
    const project = rosterRowsOf(renderSessions(buildRenderModel({
      sessions: [parent, child, backlog], selectedId: "child", width, expandedProjectParentIds: new Set(["parent"]),
    })));
    assert.match(project.find((line) => line.includes("Parent")) ?? "", /^ +▾ ● Parent {3}app/);
    assert.ok(project.every((line) => !/^[▌ ][│└] /.test(line)), project.join("\n"));
    assert.match(project.find((line) => line.includes("worker")) ?? "", /^▌ +└─ ○ worker/);
    assert.match(project.find((line) => line.includes("Backlog")) ?? "", / ○ \[[^\]]+\] Backlog/);
  }
  const pinned = renderSessions(buildRenderModel({ sessions: [parent, child], selectedId: "parent", width: 120, pinSlots: ["parent"], pinCapacity: 2 })).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(pinned, /[▌ ](?:│|└) [▾▸·├└]/);
});

test("tree gutters remain truthful on the workflow board", () => {
  const parent = {
    ...session("parent", "app", "running", "Parent"),
    workflow: { ...WORKFLOW, activity: { id: "working", label: "Working" } },
    context: { version: 1 as const, updatedAt: 2, ticket: { id: "tree-001", subtitle: "Tree context" } },
  };
  const child = { ...session("child", "app", "idle", "Child"), kind: "subagent" as const, parentId: "parent", agentName: "worker", taskPreview: "Inspect" };
  const board = renderSessions(buildRenderModel({
    sessions: [parent, child], selectedId: "child", grouping: "stage", width: 120, expandedBoardParentIds: new Set(["parent"]),
  })).lines.map(stripAnsi);
  assert.match(board.find((line) => line.includes("Parent")) ?? "", /│ ▾\s+● Parent/);
  assert.match(board.find((line) => line.includes("worker")) ?? "", /▌└ └─\s+○ worker/);
});

test("fleet headings and rows carry no gutter tones", () => {
  const attention = { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" }, ticket: { id: "tree-001", subtitle: "Tree context" } };
  const needs = { ...session("needs", "app", "waiting", "Needs"), context: attention };
  const quiet = { ...session("quiet", "app", "idle", "Quiet"), context: { version: 1 as const, updatedAt: 2, ticket: { id: "tree-002", subtitle: "Quiet context" } } };
  const theme = { ...darkTheme, warning: "#010203", border: "#040506" };
  const lines = renderSessions(buildRenderModel({ sessions: [needs, quiet], selectedId: "quiet", width: 120 }), theme).lines;
  // The attention cap and tree gutters belong to the board; fleet rows carry neither.
  assert.ok(!lines.some((line) => line.includes(styleToken(theme, "warning", "│")) || line.includes(styleToken(theme, "border", "│"))));
  assert.match(lines.map(stripAnsi).find((line) => line.includes(" FOR YOU 1 ")) ?? "", /^ ── FOR YOU 1 /);

  const active = { ...session("active", "app", "running", "Active"), context: { version: 1 as const, updatedAt: 2, ticket: { id: "active-001", subtitle: "Active context" } } };
  const clipped = renderSessions(buildRenderModel({ sessions: [needs, active, quiet], selectedId: "active", width: 100, height: 8 })).lines.map(stripAnsi);
  assert.match(clipped.find((line) => line.includes(" FOR YOU 1 ")) ?? "", /^ ── FOR YOU 1 /);
  const denseNeeds = clipped.find((line) => line.includes("Needs")) ?? "";
  assert.match(denseNeeds, /\? Needs/);
  assert.doesNotMatch(denseNeeds, /[│└]   \? Needs/, "a one-line tree has no rich gutter");
});

test("mode labels survive every 40-column signal combination", () => {
  const needs = { ...session("needs", "app", "waiting", "Needs"), context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } } };
  const health = session("health", "app", "error", "Health");
  const modes = [
    ["FLEET", buildRenderModel({ sessions: [needs, health], selectedId: "needs", width: 40, filter: "Needs" })],
    ["WORKFLOW", buildRenderModel({ sessions: [needs, health], selectedId: "needs", width: 40, grouping: "stage" })],
    ["PINNED FLEET", buildRenderModel({ sessions: [needs, health], selectedId: "needs", width: 40, pinSlots: ["needs"], pinCapacity: 0 })],
    ["FLEET", workspaceModel({ sessions: [needs, health], selectedId: "needs", width: 40 })],
  ] as const;
  for (const [mode, model] of modes) {
    const header = stripAnsi(renderSessions(model).lines[0] ?? "");
    assert.match(header, new RegExp(`^(?:pi hub {2})?${mode}`));
    assert.equal(visibleWidth(header), 40);
  }
});

test("hidden child requests lead right-aligned parent signals and tier totals", () => {
  const attention = { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } };
  const parent = { ...session("parent", "app", "idle", "Parent"), lastActivityAt: 1, workflow: WORKFLOW };
  const request = { ...session("request", "app", "idle", "Request"), kind: "subagent" as const, parentId: "parent", context: attention };
  const worker = { ...session("worker", "app", "running", "Worker"), kind: "subagent" as const, parentId: "parent" };
  const collapsedLayout = renderSessions(buildRenderModel({ sessions: [parent, request, worker], selectedId: "parent", width: 160, now: 8 * 60_000 + 1 }));
  const collapsed = collapsedLayout.lines.map(stripAnsi);
  assert.match(collapsed.find((line) => line.includes(" WORKING 1 ")) ?? "", /WORKING 1 ─+ \?1 child/);
  const roster = rosterRowsOf(collapsedLayout);
  const collapsedModule = roster.filter((_, index) => {
    const target = collapsedLayout.rowTargets[index];
    return (target?.kind === "session" || target?.kind === "session-continuation") && target.id === "parent";
  });
  // The module's title row ends with the hidden request, then the step short, then the age.
  assert.match(collapsedModule[0] ?? "", /Parent ↳1\s+app\s+\?1  EX\s+8m$/, collapsedModule.join("\n"));
  assert.match(collapsedModule[1] ?? "", /SUB\s+subagent/);
  // The card pane repeats the hidden request on its metadata line and carries the WHERE rail.
  assert.match(cardRowsOf(collapsedLayout).join("\n"), /Parent ↳1  app\s+8m\n[^\n]*\?1\s*\n[\s\S]*WHERE {4}PL✓ EX◉ RV· RF· CM·/);

  const expanded = renderSessions(buildRenderModel({
    sessions: [parent, request, worker], selectedId: "parent", width: 160, now: 8 * 60_000 + 1, expandedProjectParentIds: new Set(["parent"]),
  })).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(expanded, /\?1 child/);
  assert.doesNotMatch(expanded.split("\n").find((line) => line.includes("Parent")) ?? "", /\?1/);
});

const WORKFLOW = {
  steps: [
    { id: "plan-md", short: "PL", label: "Plan" },
    { id: "execute", short: "EX", label: "Execute" },
    { id: "review", short: "RV", label: "Review" },
    { id: "reflect", short: "RF", label: "Reflect" },
    { id: "commit", short: "CM", label: "Commit" },
  ],
  activeIndex: 1,
  ticketId: "auth-003",
  updatedAt: 1,
};

const FOCUSED_WORKFLOW = {
  ...WORKFLOW,
  activeMode: { id: "focus", short: "FOC", label: "Focus", detail: "turn 4" },
};

test("active workflow mode replaces the Execute short in rows and workspace workflow", () => {
  const focused = { ...session("focus", "agents", "waiting"), workflow: FOCUSED_WORKFLOW };
  const model = buildRenderModel({ sessions: [focused], selectedId: "focus", width: 110, now: 1_000 });
  assert.equal(model.selected?.workflow?.activeMode?.short, "FOC");
  const rendered = renderSessions(model);
  const roster = rosterRowsOf(rendered);
  const parentRow = roster.filter((_, index) => {
    const target = rendered.rowTargets[index];
    return (target?.kind === "session" || target?.kind === "session-continuation") && target.id === "focus";
  }).join("\n");
  // The roster's title row carries the mode short in place of the step short.
  assert.match(parentRow, /focus\s+agents\s+FOC$/);
  // The card names its steps, then the mode, on its WHERE line.
  assert.match(cardRowsOf(rendered).join("\n"), /WHERE {4}PL✓ EX◉ RV· RF· CM· {2}FOC/);

  const workspace = renderSessions(workspaceModel({ sessions: [focused], selectedId: "focus", width: 160, now: 1_000 })).lines.map(stripAnsi).join("\n");
  assert.match(workspace, /Focus · step 2 of 5/);
  assert.doesNotMatch(workspace, /mode\s+Focus/);
});

test("focused cards stay in Execute and preserve FOC without row group adornments", () => {
  const focused = { ...session("focus", "agents", "running", "focused-work"), workflow: FOCUSED_WORKFLOW };
  const wide = buildRenderModel({ sessions: [focused], selectedId: "focus", grouping: "stage", width: 120 });
  assert.deepEqual(wide.sections.map((section) => section.key), ["execute"]);
  assert.equal(wide.sections[0]?.title, "EXECUTE");
  const wideText = renderSessions(wide).lines.map(stripAnsi).join("\n");
  assert.match(wideText, /   agents\s*$/m);
  assert.match(wideText, /focused-work.*FOC/);
  assert.doesNotMatch(wideText, /FOC · agents/);
  assert.doesNotMatch(wideText, /── FOCUS/);

  const narrow = renderSessions(buildRenderModel({
    sessions: [{ ...focused, group: "group-name-that-cannot-fit", title: "focused-title-that-needs-space" }],
    selectedId: "focus",
    grouping: "stage",
    width: 40,
  }));
  const narrowText = narrow.lines.map(stripAnsi).join("\n");
  assert.match(narrowText, /FOC/);
  const narrowCard = narrowText.split("\n").find((line) => /[┣┗].*focused-title/.test(line)) ?? "";
  assert.doesNotMatch(narrowCard, /group-name-that-cannot-fit/);
  for (const line of narrow.lines) assert.ok(visibleWidth(line) <= 40, line);

  const titleFirst = renderSessions(buildRenderModel({
    sessions: [{ ...focused, group: "agents", title: "focus-title-12345678" }],
    selectedId: "focus",
    grouping: "stage",
    width: 40,
  })).lines.map(stripAnsi).join("\n");
  assert.match(titleFirst, /focus-ti/);
  assert.match(titleFirst, /\[[^\]]+\]/);
  assert.match(titleFirst, /FOC/);
  const titleCard = titleFirst.split("\n").find((line) => /[┣┗].*focus-ti/.test(line)) ?? "";
  assert.doesNotMatch(titleCard, /agents/);
});

test("stopped focus snapshots render as ordinary Execute sessions", () => {
  const stopped = { ...session("focus", "agents", "stopped"), workflow: FOCUSED_WORKFLOW };
  const groupsText = renderSessions(workspaceModel({
    sessions: [stopped],
    selectedId: "focus",
    width: 160,
  })).lines.map(stripAnsi).join("\n");
  assert.match(groupsText, /Execute · step 2 of 5/);
  assert.doesNotMatch(groupsText, /FOC|mode\s+Focus/);

  const board = buildRenderModel({ sessions: [stopped], selectedId: "focus", grouping: "stage", width: 120 });
  assert.equal(board.sections[0]?.key, "execute");
  const boardText = renderSessions(board).lines.map(stripAnsi).join("\n");
  const boardCard = boardText.split("\n").find((line) => line.includes("focus")) ?? "";
  assert.match(boardText, /EXECUTE/);
  assert.match(boardText, /   agents\s*$/m);
  assert.match(boardCard, /- focus/);
  assert.doesNotMatch(boardCard, /\[agents\]/);
  assert.doesNotMatch(boardCard, /FOC/);
  assert.match(boardCard, /✓\s+◉\s+·\s+·\s+·/);
  assert.doesNotMatch(boardText, /mode\s+Focus/);
});

test("focused workflow markers use accent on the board and roster, text in the card readout, and stay width-safe", () => {
  const theme = { ...darkTheme, accent: "#010203", muted: "#040506", border: "#070809" };
  const focused = { ...session("focus", "agents", "waiting", "focused-".repeat(8)), workflow: FOCUSED_WORKFLOW, lastActivityAt: 0 };
  for (const width of [40, 60, 110]) {
    const layout = renderSessions(buildRenderModel({ sessions: [focused], selectedId: "focus", width, now: 14 * 60_000 }), theme);
    // The roster's title row shows the mode short as a control, in accent.
    const rowIndex = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "focus");
    const row = layout.lines[rowIndex] ?? "";
    assert.match(row, /\u001b\[38;2;1;2;3mFOC/, `${width}: ${row}`);
    // The card's WHERE line names the mode last, after the steps when they fit, in plain text.
    const readout = layout.lines.find((line, index) => index !== rowIndex && stripAnsi(line).includes("FOC")) ?? "";
    assert.match(stripAnsi(readout), width >= 100 ? /WHERE {4}PL✓ EX◉ RV· RF· CM· {2}FOC/ : /WHERE {4}FOC/, `${width}`);
    assert.doesNotMatch(readout, /\u001b\[38;2;(1;2;3|4;5;6)mFOC/);
    const board = renderSessions(buildRenderModel({ sessions: [focused], selectedId: "focus", width, now: 14 * 60_000, grouping: "stage" }), theme).lines.join("\n");
    assert.match(board, /\u001b\[38;2;1;2;3m[^\u001b]*FOC/);
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
});

test("workflow markers are a pure positional cue", () => {
  const active = { ...WORKFLOW, activeIndex: 2 };
  assert.deepEqual(active.steps.map((_step, index) => workflowStepMarker(active, index)), ["✓", "✓", "◉", "·", "·"]);
  const complete = { ...active, currentStepComplete: true };
  assert.deepEqual(complete.steps.map((_step, index) => workflowStepMarker(complete, index)), ["✓", "✓", "✓", "·", "·"]);
});

test("workflow rail renders positional markers in parent rows and workspace", () => {
  const active = workspaceModel({ sessions: [{ ...session("a", "default", "running"), workflow: WORKFLOW }], selectedId: "a", width: 160 });
  const completeWorkflow = { ...WORKFLOW, currentStepComplete: true, activity: { id: "done", label: "Execute complete" } };
  const complete = workspaceModel({ sessions: [{ ...session("a", "default", "stopped"), workflow: completeWorkflow }], selectedId: "a", width: 160 });

  const activeLines = renderSessions(active).lines.map(stripAnsi);
  assert.match(activeLines.join("\n"), /● a {2}default[\s\S]*◉/);
  assert.match(activeLines.join("\n"), /Execute · step 2 of 5/);

  const completeLines = renderSessions(complete).lines.map(stripAnsi);
  assert.match(completeLines.join("\n"), /- a {2}default[\s\S]*✓/);
  assert.match(completeLines.join("\n"), /Execute · step 2 of 5/);
  for (const line of [...renderSessions(active).lines, ...renderSessions(complete).lines]) assert.ok(visibleWidth(line) <= 160, line);
});

test("board card markers are positional for direct, complete, terminal, and replacement snapshots", () => {
  const cases = [
    { activeIndex: 0, currentStepComplete: false, expected: "◉····", activity: "Planning" },
    { activeIndex: 2, currentStepComplete: false, expected: "✓✓◉··", activity: "Reviewing changes" },
    { activeIndex: 2, currentStepComplete: true, expected: "✓✓✓··", activity: "Review complete" },
    { activeIndex: 4, currentStepComplete: false, expected: "✓✓✓✓◉", activity: "Committing changes" },
    { activeIndex: 4, currentStepComplete: true, expected: "✓✓✓✓✓", activity: "Commit complete" },
  ];
  for (const item of cases) {
    const workflow = { ...WORKFLOW, activeIndex: item.activeIndex, currentStepComplete: item.currentStepComplete, activity: { id: "producer-state", label: item.activity } };
    const model = buildRenderModel({ sessions: [{ ...session("a", "default", "waiting"), workflow }], selectedId: "a", width: 110, grouping: "stage" });
    assert.equal(model.sections[0]?.key, workflow.steps[item.activeIndex]?.id);
    const text = renderSessions(model).lines.map(stripAnsi).join("\n");
    const layout = renderSessions(model);
    const rowIndex = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "a");
    const row = stripAnsi(layout.lines[rowIndex]!);
    assert.equal(row.match(/[✓◉·]/g)?.join(""), item.expected, row);
    assert.match(text, new RegExp(item.activity));
  }

  const replaced = { ...WORKFLOW, activeIndex: 0, currentStepComplete: false, activity: { id: "start", label: "Inspecting" }, updatedAt: 2 };
  const text = renderSessions(buildRenderModel({ sessions: [{ ...session("a", "default", "waiting"), workflow: replaced }], selectedId: "a", width: 40, grouping: "stage" })).lines.map(stripAnsi).join("\n");
  assert.match(text, /◉\s+·\s+·\s+·\s+·/);
  assert.doesNotMatch(text, /✓CM|✓✓✓✓✓/);
});

test("sidebar workflow stages read as text, not accent or muted", () => {
  const theme = { ...darkTheme, accent: "#010203", muted: "#040506" };
  const model = buildRenderModel({ sessions: [{ ...session("a", "default", "running"), workflow: WORKFLOW }], selectedId: "a", width: 70 });
  const rows = renderSessions(model, theme).lines;
  const stepRow = rows.find((line) => /WHERE {4}Execute/.test(stripAnsi(line))) ?? "";

  assert.match(stripAnsi(stepRow), /WHERE {4}Execute/);
  assert.doesNotMatch(stepRow, /\u001b\[38;2;(1;2;3|4;5;6)mExecute/);
});

test("project rows show group lifecycle workflow and age metadata by priority", () => {
  const now = 1_000_000;
  const sessions = [
    { ...session("running", "default", "running"), workflow: WORKFLOW, lastActivityAt: now - 14 * 60_000 },
    { ...session("waiting", "default", "waiting"), workflow: WORKFLOW, lastActivityAt: now - 14 * 60_000 },
    { ...session("focused", "default", "waiting"), workflow: FOCUSED_WORKFLOW, lastActivityAt: now - 14 * 60_000 },
    { ...session("idle", "default", "idle"), lastActivityAt: now - 14 * 60_000 },
    { ...session("backlog", "default", "waiting"), bucket: "backlog" as const, workflow: WORKFLOW, lastActivityAt: now - 14 * 60_000 },
  ];
  const layout = renderSessions(buildRenderModel({ sessions, selectedId: "running", width: 110, now }));
  const roster = rosterRowsOf(layout);
  const row = (title: string) => roster.find((line) => new RegExp(`\\b${title}\\b`).test(line)) ?? "";
  const rendered = layout.lines.map(stripAnsi).join("\n");

  // Module title rows end with the step short (or the mode short), then their age.
  for (const title of ["running", "waiting"]) assert.match(row(title), /\bEX  14m$/, title);
  assert.match(row("focused"), /\bFOC  14m$/);
  assert.match(row("idle"), /14m$/);
  assert.doesNotMatch(row("idle"), /\bEX\b|FOC/);
  // Only the selected session's card names its steps on its WHERE line.
  assert.match(cardRowsOf(layout).join("\n"), /WHERE {4}PL✓ EX◉ RV· RF· CM·/);
  assert.doesNotMatch(roster.join("\n"), /WHERE|◉/);
  assert.match(row("backlog"), /backlog$/);
  assert.match(rendered, /default/);
});

test("workspace states workflow position in plain language", () => {
  const model = workspaceModel({ sessions: [{ ...session("a", "default", "running"), workflow: { ...WORKFLOW, ticketId: undefined } }], selectedId: "a", width: 110 });
  const text = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(text, /Execute · step 2 of 5/);
  assert.doesNotMatch(text, /PL─|auth-003/);
});

test("sessions without workflow render no rail", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "running")], selectedId: "a", width: 110 });
  const text = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(text, /4\/7/);
  assert.doesNotMatch(text, /PL─EX/);
});

test("archived open rows pair the base step with its positional marker instead of the workflow rail", () => {
  const day = 24 * 60 * 60 * 1000;
  const archived = { ...session("a", "default", "stopped"), bucket: "archived" as const, bucketChangedAt: 100, lastActivityAt: 100 + day, workflow: { ...WORKFLOW, activeMode: { id: "fix", short: "FX" } } };
  const model = buildRenderModel({ sessions: [archived, session("b", "default", "running")], selectedId: "a", width: 110, now: 100 + 2 * day });
  const row = renderSessions(buildRenderModel({ sessions: [archived, session("b", "default", "running")], selectedSection: "archived", width: 110, now: 100 + 2 * day })).lines.map(stripAnsi).find((line) => line.includes("[default] a"));
  assert.match(row ?? "", /\[default\] a\s+EX ◉ · 2d/);
  assert.doesNotMatch(row ?? "", /\[exp|PL|FX|─/);
  assert.equal(model.selected?.archiveRetentionIn, "5d");
});

const ARCHIVE_DAY = 24 * 60 * 60 * 1000;
const ARCHIVE_NOW = 10 * ARCHIVE_DAY;

function archivedRow(id: string, title: string, values: Partial<RuntimeSession>, age = ARCHIVE_DAY): RuntimeSession {
  return { ...session(id, "default", "stopped", title), bucket: "archived", bucketChangedAt: ARCHIVE_NOW - age, ...values };
}

/** A roster row by title; at 100+ the side pane right of the first `│` is cut off, keeping the separator. */
function rowText(lines: string[], title: string): string {
  return lines.map((line) => stripAnsi(line).replace(/│.*$/u, "│")).find((line) => line.includes(title)) ?? "";
}

test("archived tails show one meaning: closure outcome, else compact producer step position", () => {
  const sessions: RuntimeSession[] = [
    archivedRow("plan", "Improve planning", { status: "idle", workflow: { ...WORKFLOW, activeIndex: 1 } }, 2 * 60 * 60 * 1000),
    archivedRow("paths", "Date-based paths", { workflow: { ...WORKFLOW, activeIndex: 4, currentStepComplete: true } }, 60 * 60 * 1000),
    archivedRow("publish", "Investigate publishing", {}, 3 * 60 * 60 * 1000),
    archivedRow("templates", "Note templates", { status: "running", closure: "done", workflow: { ...WORKFLOW, activeIndex: 4, currentStepComplete: true } }, 0),
    archivedRow("alt", "Alternative planning approach", { status: "error", closure: "abandoned", workflow: WORKFLOW }, 3 * ARCHIVE_DAY),
    archivedRow("custom", "Custom producer", { workflow: { steps: [{ id: "draft", short: "DRAFT" }, { id: "ship", short: "SHIP" }], activeIndex: 0, updatedAt: 1 } }),
  ];
  const lines = renderSessions(buildRenderModel({ sessions, selectedSection: "archived", width: 120, now: ARCHIVE_NOW, archiveExpanded: true }), darkTheme).lines;
  assert.match(rowText(lines, "Improve planning"), /○ .*Improve planning\s+EX ◉ · 2h/);
  assert.match(rowText(lines, "Date-based paths"), /- .*Date-based paths\s+CM ✓ · 1h/);
  assert.match(rowText(lines, "Investigate publishing"), /Investigate publishing\s+3h/);
  assert.doesNotMatch(rowText(lines, "Investigate publishing"), /[✓◉⊘]/);
  assert.match(rowText(lines, "Note templates"), /● .*Note templates\s+✓ · now/);
  assert.doesNotMatch(rowText(lines, "Note templates"), /CM/);
  // Beside the side pane the roster truncates the long title before the tail.
  assert.match(rowText(lines, "Alternative planning"), /× .*Alternative planning (?:approach|ap…|app…|appr…|appro…)\s*⊘ · 3d│$/);
  assert.doesNotMatch(rowText(lines, "Alternative planning"), /EX/);
  assert.match(rowText(lines, "Custom producer"), /Custom producer\s+DRAFT ◉ · 1d/);
  const repoLines = renderSessions(buildRenderModel({ sessions, selectedSection: "archived", width: 120, now: ARCHIVE_NOW, archiveExpanded: true, fleetGrouping: "repo" })).lines;
  assert.match(rowText(repoLines, "Improve planning"), /Improve planning\s+EX ◉ · 2h/);
  assert.match(rowText(repoLines, "Note templates"), /Note templates\s+✓ · now/);
  const styled = lines.find((line) => line.includes("Note templates")) ?? "";
  // The fleet panel retires success: a closed row's check is plain text.
  assert.ok(styled.includes("✓") && !styled.includes(styleToken(darkTheme, "success", "✓")));
  assert.ok((lines.find((line) => line.includes("Alternative planning")) ?? "").includes(styleToken(darkTheme, "muted", "⊘")));
});

test("archived meaning is identified by lifecycle even without an archive timestamp", () => {
  const closed = { ...session("closed", "default", "stopped", "Closed without age"), bucket: "archived" as const, closure: "done" as const };
  const open = { ...session("open", "default", "stopped", "Open without age"), bucket: "archived" as const, workflow: WORKFLOW };
  const lines = renderSessions(buildRenderModel({ sessions: [closed, open], selectedSection: "archived", width: 100, now: ARCHIVE_NOW })).lines;
  assert.match(rowText(lines, "Closed without age"), /Closed without age\s+✓\s*│?$/);
  assert.match(rowText(lines, "Open without age"), /Open without age\s+EX ◉\s*│?$/);
});

test("archived meaning fits atomically, drops age first, and keeps hidden child requests", () => {
  const long = "title with wide 漢字 and enough words to need truncation";
  const complete = archivedRow("complete", `Alpha ${long}`, { workflow: { steps: [{ id: "build", short: "BUILD" }, { id: "commit", short: "COMMITTING" }], activeIndex: 1, currentStepComplete: true, updatedAt: 1 } });
  const closed = archivedRow("closed", `Omega ${long}`, { closure: "abandoned" }, 2 * ARCHIVE_DAY);
  const child: RuntimeSession = { ...session("child", "default", "waiting", "child"), kind: "subagent", parentId: "closed", bucket: "archived", context: { version: 1, updatedAt: 2, attention: { kind: "question", requestId: "r1", text: "Need input" } } };
  let sawMeaningWithoutAge = false;
  for (let width = 40; width <= 160; width += 1) {
    const lines = renderSessions(buildRenderModel({ sessions: [complete, closed, child], selectedSection: "archived", width, now: ARCHIVE_NOW })).lines;
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    const completeRow = rowText(lines, "Alpha").replace(/│$/, "");
    assert.ok(completeRow, `${width}: missing row`);
    if (completeRow.includes("✓")) assert.match(completeRow, /COMMITTING ✓/, `${width}: lone workflow tick`);
    if (/ 1d\s*$/.test(completeRow)) assert.match(completeRow, /COMMITTING ✓ · 1d/, `${width}: age kept over meaning`);
    if (completeRow.includes("COMMITTING ✓") && !completeRow.includes("1d")) sawMeaningWithoutAge = true;
    const closedRow = rowText(lines, "Omega").replace(/│$/, "");
    assert.ok(closedRow, `${width}: missing closed row`);
    assert.match(closedRow, /\?1/, `${width}: hidden request dropped`);
    if (/ 2d\s*$/.test(closedRow)) assert.match(closedRow, /⊘ · 2d/, `${width}: age kept over closure`);
  }
  assert.ok(sawMeaningWithoutAge);
});

test("spinner frames repaint only the selected row, not the action workspace", () => {
  const parent: RuntimeSession = { ...session("parent", "default", "running", "Parent work") };
  const fillers = Array.from({ length: 4 }, (_, index) => session(`child${index}`, "default", "idle", `filler-${index}`));
  const child: RuntimeSession = { ...session("child", "default", "running", "runner-child"), kind: "subagent", parentId: "parent" };
  const sessions = [parent, ...fillers.map((row) => ({ ...row, kind: "subagent" as const, parentId: "parent" })), child];
  for (const width of [120, 160]) {
    const frame = (now: number) => renderSessions(workspaceModel({ sessions, selectedId: "child", width, height: 30, now, expandedProjectParentIds: new Set(["parent"]) }));
    const layout = frame(ARCHIVE_NOW);
    const before = layout.lines.map(stripAnsi);
    const after = frame(ARCHIVE_NOW + 250).lines.map(stripAnsi);
    const changed = before.flatMap((_line, index) => before[index] === after[index] ? [] : [index]);
    // Only the selected child's row repaints: its roster row and the side pane card's identity row.
    const part = (line: string, side: "roster" | "pane") => side === "roster" ? line.slice(0, layout.listWidth) : line.slice(layout.listWidth + 1);
    const repainted = (side: "roster" | "pane") => changed.filter((index) => part(before[index]!, side) !== part(after[index]!, side)).map((index) => part(before[index]!, side));
    assert.ok(changed.length >= 1 && changed.length <= 2, `${width}: ${changed.map((index) => before[index]).join("\n")}`);
    assert.equal(repainted("roster").length, 1, `${width}`);
    assert.match(repainted("roster")[0] ?? "", /^▌ +└─ ⠋ /, `${width}`);
    assert.equal(repainted("pane").length, 1, `${width}`);
    assert.match(repainted("pane")[0] ?? "", /^ +└─ ⠋ /, `${width}`);
  }
});

test("closed workspace explains closure, last workflow, runtime and live children with one primary Reopen", () => {
  const closed = archivedRow("closed", "Closed work", { status: "running", closure: "done", workflow: { ...WORKFLOW, activeIndex: 4, currentStepComplete: true } });
  const child: RuntimeSession = { ...session("child", "default", "running", "child"), kind: "subagent", parentId: "closed", bucket: "archived" };
  for (const width of [100, 120, 160]) {
    const text = renderSessions(workspaceModel({ sessions: [closed, child], selectedId: "closed", width, height: 30, now: ARCHIVE_NOW })).lines.map(stripAnsi).join("\n");
    assert.match(text, /✓ Closed · Done · ↳1 running/, `${width}`);
    assert.match(text, /result → running/, `${width}`);
    assert.match(text, /Commit · step 5 of 5/, `${width}`);
    assert.match(text, /U Reopen/, `${width}`);
    assert.equal(text.match(/Reopen/g)?.length, 1, `${width}`);
  }
  const abandoned = archivedRow("gone", "Gone work", { closure: "abandoned" });
  const abandonedText = renderSessions(workspaceModel({ sessions: [abandoned], selectedId: "gone", width: 120, height: 30, now: ARCHIVE_NOW })).lines.map(stripAnsi).join("\n");
  assert.match(abandonedText, /⊘ Closed · Abandoned/);
  assert.match(abandonedText, /result → stopped/);
  assert.doesNotMatch(abandonedText, /Restart to continue/);
  for (const height of [10, 12, 14]) {
    const short = renderSessions(workspaceModel({ sessions: [closed, child], selectedId: "closed", width: 100, height, now: ARCHIVE_NOW })).lines.map(stripAnsi).join("\n");
    assert.match(short, /✓ Closed · Done/, `height ${height}`);
    assert.match(short, /U Reopen/, `height ${height}`);
  }
});

test("closed parents stay archived and out of workflow lanes while open grids are unchanged", () => {
  const active = { ...session("active", "default", "running", "Active work"), workflow: WORKFLOW };
  const closed = archivedRow("closed", "Closed work", { status: "running", closure: "done", workflow: WORKFLOW });
  const model = buildRenderModel({ sessions: [active, closed], selectedId: "active", width: 120, now: ARCHIVE_NOW });
  assert.equal(modelRows(model).find((row) => row.id === "closed")?.cockpitTier, "archived");
  assert.equal(modelRows(model).find((row) => row.id === "closed")?.closure, "done");
  const board = buildRenderModel({ sessions: [active, closed], selectedId: "active", width: 120, now: ARCHIVE_NOW, grouping: "stage" });
  assert.deepEqual(modelRows(board).map((row) => row.id), ["active"]);
  const text = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(text, /PL✓ EX◉ RV· RF· CM·/);
});

test("archive labels remain width-safe at sidebar widths and show retention eligibility", () => {
  const day = 24 * 60 * 60 * 1000;
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, "default", "stopped", `archive-${index}-${"long".repeat(8)}`),
    bucket: "archived" as const,
    bucketChangedAt: index === 0 ? 0 : day * (8 - index),
  }));
  for (const width of [40, 42]) {
    const lines = renderSessions(buildRenderModel({ sessions: archived, selectedId: "archive-0", width, now: 8 * day })).lines;
    assert.match(lines.map(stripAnsi).join("\n"), /… 2 older archived/);
    assert.doesNotMatch(lines.map(stripAnsi).join("\n"), /\[exp/);
    for (const line of lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
  const expired = { ...session("expired", "default", "stopped"), bucket: "archived" as const, bucketChangedAt: 0 };
  const almostEligible = buildRenderModel({ sessions: [expired], selectedId: "expired", width: 100, now: 7 * day - 30_000 });
  assert.equal(almostEligible.selected?.archiveRetentionIn, "<1m");
});

test("workflow rail stays width-safe at narrow and wide sizes", () => {
  const sessions = [{ ...session("a", "default", "running", "long-title-".repeat(6)), workflow: WORKFLOW }];
  for (const width of [70, 100, 160]) {
    for (const line of renderSessions(buildRenderModel({ sessions, selectedId: "a", width })).lines) {
      assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    }
  }
});

test("stage grouping keeps canonical workflow trees in producer lanes and every other Active tree in OTHER ACTIVE", () => {
  const parent = { ...session("p", "agents", "running"), workflow: WORKFLOW };
  const sub = { ...session("sub", "agents", "running"), kind: "subagent" as const, parentId: "p" };
  const planning = { ...session("x", "experiments", "running"), workflow: { ...WORKFLOW, activeIndex: 0, ticketId: undefined } };
  const none = session("z", "experiments", "idle");
  const backlog = { ...session("bk", "experiments", "idle"), bucket: "backlog" as const, bucketChangedAt: 1 };
  const model = buildRenderModel({ sessions: [parent, sub, planning, none, backlog], grouping: "stage", width: 120 });

  assert.deepEqual(model.sections.map((item) => item.key), ["plan-md", "execute", "other-active"]);
  assert.deepEqual(model.sections[1]?.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["p"]);
  assert.deepEqual(model.sections[2]?.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["z"]);
  assert.deepEqual(model.boardHidden, { nonActive: 1 });
  assert.equal(model.selected?.id, "x");

  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(rendered, /PLAN 1/);
  assert.match(rendered, /EXECUTE 1/);
  assert.match(rendered, /OTHER ACTIVE 1/);
  assert.match(rendered, /   experiments\s*$/m);
  assert.doesNotMatch(rendered, /NO WORKFLOW|without workflow/);
  assert.match(rendered, /1 backlog\/archived/);
  assert.match(rendered, /WORKFLOW\s+3 active sessions/);
});

test("board projection omits orphan and cyclic subagent rows from every lane", () => {
  const parent = { ...session("parent", "api", "running"), workflow: WORKFLOW };
  const orphan = { ...session("orphan", "orphans", "idle"), kind: "subagent" as const, parentId: "missing" };
  const cycleA = { ...session("cycle-a", "cycles", "idle"), kind: "subagent" as const, parentId: "cycle-b" };
  const cycleB = { ...session("cycle-b", "cycles", "idle"), kind: "subagent" as const, parentId: "cycle-a" };
  const rows = [parent, orphan, cycleA, cycleB];

  const lanes = boardLaneRows(rows, rows, { revealAll: true });
  assert.deepEqual(lanes.map((lane) => [lane.key, lane.rows.map((row) => row.id)]), [["execute", ["parent"]]]);

  const model = buildRenderModel({ sessions: rows, grouping: "stage", width: 80, expandedBoardParentIds: new Set(["parent"]) });
  assert.deepEqual(model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions.map((row) => row.id))), ["parent"]);
});

test("board rows omit the group badge under the group heading", () => {
  const model = buildRenderModel({ sessions: [{ ...session("p", "agents", "running"), workflow: WORKFLOW }], grouping: "stage", width: 120 });
  const row = renderSessions(model).lines.map(stripAnsi).find((line) => line.includes("● p"));
  const listCell = row ?? "";
  assert.match(renderSessions(model).lines.map(stripAnsi).join("\n"), /   agents\s*$/m);
  assert.match(listCell, /● p/);
  assert.doesNotMatch(listCell, /4\/7|\[agents\]/);
  assert.match(listCell, /✓\s+◉\s+·\s+·\s+·/);
});

test("board collapses descendant rows by default and reveals them through ephemeral expansion or filtering", () => {
  const parent = { ...session("parent", "api", "waiting", "Parent task"), workflow: WORKFLOW };
  const child = { ...session("child", "api", "idle"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const nested = { ...session("nested", "api", "running"), kind: "subagent" as const, parentId: "child", agentName: "nested-worker" };
  const sessions = [parent, child, nested];

  const collapsed = buildRenderModel({ sessions, selectedId: "parent", grouping: "stage", width: 60 });
  assert.deepEqual(collapsed.sections[0]?.groups[0]?.sessions.map((row) => row.id), ["parent"]);
  assert.equal(collapsed.selected?.boardDescendantCount, 2);
  assert.equal(collapsed.selected?.boardExpanded, false);
  const collapsedLayout = renderSessions(collapsed);
  assert.match(collapsedLayout.lines.map(stripAnsi).join("\n"), /▸\s+◐ \[api\] Parent task.*↳1/);
  assert.deepEqual(collapsedLayout.rowTargets.flatMap((target) => target?.kind === "session" ? [target.id] : []), ["parent"]);

  const expanded = buildRenderModel({ sessions, selectedId: "parent", grouping: "stage", width: 60, expandedBoardParentIds: new Set(["parent"]) });
  assert.deepEqual(expanded.sections[0]?.groups[0]?.sessions.map((row) => row.id), ["parent", "child", "nested"]);
  assert.equal(expanded.selected?.boardExpanded, true);
  assert.match(renderSessions(expanded).lines.map(stripAnsi).join("\n"), /▾\s+◐ \[api\] Parent task.*↳1/);

  const filtered = buildRenderModel({ sessions, selectedId: "parent", grouping: "stage", width: 60, filter: "nested-worker" });
  assert.deepEqual(filtered.sections[0]?.groups[0]?.sessions.map((row) => row.id), ["parent", "child", "nested"]);
  assert.equal(filtered.selected?.boardExpanded, true);

  const projectCollapsed = buildRenderModel({ sessions, selectedId: "parent", grouping: "project", width: 60 });
  assert.deepEqual(modelRows(projectCollapsed).map((row) => row.id), ["parent"]);
  assert.match(renderSessions(projectCollapsed).lines.map(stripAnsi).join("\n"), /▸\s+◐ Parent task ↳1 {3}api/);

  const projectExpanded = buildRenderModel({ sessions, selectedId: "parent", grouping: "project", width: 60, expandedProjectParentIds: new Set(["parent"]) });
  assert.deepEqual(modelRows(projectExpanded).map((row) => row.id), ["parent", "child", "nested"]);
  assert.match(renderSessions(projectExpanded).lines.map(stripAnsi).join("\n"), /▾\s+◐ Parent task ↳1 {3}api/);

  const projectFiltered = buildRenderModel({ sessions, selectedId: "parent", grouping: "project", width: 60, filter: "nested-worker" });
  assert.deepEqual(modelRows(projectFiltered).map((row) => row.id), ["parent", "child", "nested"]);
});

test("board groups child rows by their top-level parent and counts parent cards only", () => {
  const parent = { ...session("parent", "api", "waiting", "Parent task"), workflow: WORKFLOW };
  const child = { ...session("child", "different", "idle"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const model = buildRenderModel({ sessions: [parent, child], grouping: "stage", width: 60, expandedBoardParentIds: new Set(["parent"]) });
  const lane = model.sections[0];
  assert.deepEqual(lane?.groups.map((group) => [group.name, group.sessions.map((row) => row.id)]), [["api", ["parent", "child"]]]);
  assert.equal(lane?.sessionsTotal, 1);
  const layout = renderSessions(model);
  assert.match(layout.lines.map(stripAnsi).join("\n"), /── EXECUTE 1/);
  assert.equal(layout.rowTargets.filter((target) => target?.kind === "session").length, 2);
});

test("board group order follows the already ordered lane rows used by navigation", () => {
  const sessions = [
    { ...session("a-execute", "alpha", "idle"), workflow: WORKFLOW },
    { ...session("a-review", "alpha", "error"), workflow: { ...WORKFLOW, activeIndex: 2 } },
    { ...session("b-execute", "beta", "running"), workflow: WORKFLOW },
  ];
  const model = buildRenderModel({ sessions, grouping: "stage", width: 60 });
  assert.deepEqual(model.sections.find((section) => section.key === "execute")?.groups.map((group) => group.name), ["alpha", "beta"]);
});

test("parent board rows show the count of starting and running descendants only", () => {
  const parent = { ...session("parent", "api", "waiting", "Parent task"), workflow: FOCUSED_WORKFLOW };
  const descendants = [
    { ...session("starting", "api", "starting"), kind: "subagent" as const, parentId: "parent" },
    { ...session("running", "api", "running"), kind: "subagent" as const, parentId: "starting" },
    { ...session("waiting", "api", "waiting"), kind: "subagent" as const, parentId: "parent" },
    { ...session("error", "api", "error"), kind: "subagent" as const, parentId: "parent" },
  ];
  const model = buildRenderModel({ sessions: [parent, ...descendants], selectedId: "parent", grouping: "stage", width: 60 });
  assert.equal(model.selected?.runningSubagentCount, 2);
  assert.equal(model.selected?.displayStatus, "waiting");
  const text = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(text, /▸\s+◐ \[api\] Parent task.*↳2.*FOC/);
  assert.doesNotMatch(text, /starting ↳|running ↳|waiting ↳|error ↳/);
  assert.equal(visibleWidth("↳2"), 2);

  const zero = renderSessions(buildRenderModel({ sessions: [parent, descendants[2]!], selectedId: "parent", grouping: "stage", width: 40 })).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(zero, /↳0|↳1/);
});

test("descendant counts preserve parent links that continue through a main row", () => {
  const ancestor = { ...session("ancestor", "api", "waiting"), workflow: WORKFLOW };
  const parent = { ...session("parent", "api", "waiting"), parentId: "ancestor", workflow: WORKFLOW };
  const child = { ...session("child", "api", "running"), kind: "subagent" as const, parentId: "parent" };
  const model = buildRenderModel({ sessions: [ancestor, parent, child], grouping: "stage", width: 80 });
  const rows = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));

  assert.equal(rows.find((row) => row.id === "parent")?.boardDescendantCount, 1);
  assert.equal(rows.find((row) => row.id === "ancestor")?.boardDescendantCount, 1);
  assert.equal(rows.find((row) => row.id === "ancestor")?.runningSubagentCount, 1);
});

test("board chooses the prevalent pipeline deterministically and uses its newest vocabulary", () => {
  const steps = [
    { id: "plan-md", short: "PL", label: "Old plan" },
    { id: "execute", short: "EX", label: "Execute" },
    { id: "review", short: "RV", label: "Review" },
  ];
  const currentSteps = steps.map((step) => step.id === "plan-md" ? { ...step, short: "PN", label: "Plan" } : step);
  const alternateSteps = [{ id: "discover", short: "DS", label: "Discover" }, ...steps];
  const sessions = [
    { ...session("alt-2", "alt", "waiting"), workflow: { steps: alternateSteps, activeIndex: 0, updatedAt: 50 } },
    { ...session("main-old", "main", "running"), workflow: { steps, activeIndex: 0, updatedAt: 10 } },
    { ...session("alt-1", "alt", "running"), workflow: { steps: alternateSteps, activeIndex: 1, updatedAt: 40 } },
    { ...session("main-new", "main", "idle"), workflow: { steps: currentSteps, activeIndex: 1, updatedAt: 20 } },
    { ...session("main-third", "main", "waiting"), workflow: { steps, activeIndex: 2, updatedAt: 15 } },
  ];
  const model = buildRenderModel({ sessions, grouping: "stage", width: 120 });

  assert.deepEqual(model.sections.map((section) => [section.key, section.title, section.sessionsTotal]), [
    ["plan-md", "PLAN", 1],
    ["execute", "EXECUTE", 1],
    ["review", "REVIEW", 1],
    ["other-active", "OTHER ACTIVE", 2],
  ]);
  assert.deepEqual(model.boardHidden, { nonActive: 0 });
  assert.deepEqual(model.sections.filter((section) => section.key !== "other-active").flatMap((section) => section.groups.flatMap((group) => group.sessions.filter((row) => row.kind !== "subagent").map((row) => row.id))), ["main-old", "main-new", "main-third"]);
  assert.deepEqual(model.sections.find((section) => section.key === "other-active")?.groups.flatMap((group) => group.sessions.map((row) => row.id)), ["alt-2", "alt-1"]);

  const tied = buildRenderModel({ sessions: sessions.slice(0, 4), grouping: "stage", width: 120 });
  assert.equal(tied.sections[0]?.key, "discover");
});

test("adaptive window does not orphan continuation lines around a micro selection", () => {
  const parent = session("parent", "agents", "idle", "Parent title");
  const child = { ...session("child", "agents", "idle", "Child title"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const siblings = Array.from({ length: 6 }, (_, index) => session(`other-${index}`, "agents", "idle", `Other ${index}`));
  const layout = renderSessions(buildRenderModel({ sessions: [parent, child, ...siblings], selectedId: "child", width: 60, height: 10, expandedProjectParentIds: new Set(["parent"]) }));
  const text = layout.lines.map(stripAnsi).join("\n");

  assert.match(text, /worker/);
  assert.equal(layout.rowTargets.filter((target) => target?.kind === "session" && target.id === "child").length, 1);

  const twoRowLayout = renderSessions(buildRenderModel({ sessions: [parent, child, ...siblings], selectedId: "child", width: 60, height: 7, expandedProjectParentIds: new Set(["parent"]) }));
  const twoRowText = twoRowLayout.lines.map(stripAnsi).join("\n");
  // The list keeps the child's one row; the dock repeats it as the card's identity.
  assert.ok((twoRowText.match(/worker/g)?.length ?? 0) <= 2);
  assert.equal(twoRowLayout.rowTargets.filter((target) => target?.kind === "session" && target.id === "child").length, 1);
});

test("render model records named pin and focused identity", () => {
  const model = buildRenderModel({
    sessions: [session("api", "default", "running"), session("docs", "default", "idle")],
    width: 100,
    pinSlots: ["docs", "api", undefined, undefined],
    activePinnedSessionId: "api",
    pinCapacity: 2,
  });
  const api = modelRows(model).find((item) => item.id === "api");
  const docs = modelRows(model).find((item) => item.id === "docs");
  assert.deepEqual([api?.pinSlot, api?.pinned, api?.pinFocused, docs?.pinSlot, docs?.pinned], [2, true, true, 1, true]);
  assert.deepEqual(model.pinSummary, { count: 2, constrained: false, hidden: false });
  const text = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(text, /PINNED FLEET\s+2 sessions · 2 pinned/);
  assert.doesNotMatch(text, /PINNED ·/);
  assert.match(text, /● ▣2 api +default/);
  assert.match(text, /○ ▢1 docs +default/);
});

test("named pin summary reports constraint and unpinned rows gain title width", () => {
  const sessions = [session("api", "default", "running", "long-api-title"), session("docs", "default", "idle", "long-docs-title")];
  const pinned = renderSessions(buildRenderModel({ sessions, selectedId: "api", width: 60, pinSlots: ["api"], pinCapacity: 0, pinConstrained: true })).lines.map(stripAnsi).join("\n");
  const unpinned = renderSessions(buildRenderModel({ sessions, selectedId: "docs", width: 40 })).lines.map(stripAnsi).join("\n");
  assert.match(pinned, /PINNED FLEET\s+2 sessions · 1 pinned · constrained/);
  assert.match(pinned, /▢1 long-api/);
  assert.match(unpinned, /long-docs/);
  assert.doesNotMatch(unpinned, /[▢▣]/);
});

test("named pin rendering remains ANSI width safe with workflow rails", () => {
  const sessions = [
    { ...session("api", "default", "running", "long-title-".repeat(6)), workflow: WORKFLOW },
    session("docs", "default", "idle", "docs-title-".repeat(6)),
  ];
  for (const width of [40, 60, 100, 120, 160]) {
    for (const line of renderSessions(buildRenderModel({ sessions, selectedId: "api", width, pinSlots: ["api", "docs"], activePinnedSessionId: "docs", pinCapacity: width >= 160 ? 4 : 2 })).lines) {
      assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
    }
  }
});

test("pinned cockpit uses deterministic decision strip pruning and visible exact targets", () => {
  const selected = {
    ...session("api", "default", "running", "api"),
    context: { version: 1 as const, updatedAt: 2, ticket: { id: "cockpit-008", subtitle: "Adaptive cockpit" } },
  };
  const renderAt = (height: number, evidence = false) => renderSessions(workspaceModel({
    sessions: [selected], selectedId: "api", width: 100, height,
    pinSlots: ["api"], activePinnedSessionId: "api", pinCapacity: 2,
    workspaceEvidenceVisible: evidence,
  }));

  const three = renderAt(11);
  const threeText = three.lines.map(stripAnsi).join("\n");
  assert.match(threeText, /api\s+● running/);
  assert.match(threeText, /Adaptive cockpit/);
  assert.doesNotMatch(threeText, /no explicit request|running · ACTIVE/);
  assert.match(threeText, /▌ Open in Pi\s+Enter/);
  assert.doesNotMatch(threeText, /Open · : Actions/);
  assert.deepEqual(three.workspaceRowTargets.filter(Boolean), ["action:api:open"]);
  assert.equal(three.rowTargets.filter((target) => target?.kind === "session-continuation" && target.id === "api").length, 1);
  const evidenceText = renderAt(11, true).lines.map(stripAnsi).join("\n");
  assert.match(evidenceText, /tmux\s+· live evidence unavailable/i);
  assert.doesNotMatch(evidenceText, /no explicit request|running · ACTIVE/);
  assert.deepEqual(renderAt(11, true).workspaceRowTargets.filter(Boolean), ["action:api:open"]);

  const twoText = renderAt(9).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(twoText, /no explicit request|running · ACTIVE/);
  assert.match(twoText, /api\s+● running[\s\S]*▌ Open in Pi\s+Enter/);
  const one = renderAt(8);
  assert.doesNotMatch(one.lines.map(stripAnsi).join("\n"), /no explicit request|running · ACTIVE/);
  assert.deepEqual(one.workspaceRowTargets.filter(Boolean), ["action:api:open"]);
  const none = renderAt(7);
  assert.deepEqual(none.workspaceRowTargets.filter(Boolean), []);
  assert.equal(none.lines.length, 7);
  assert.match(stripAnsi(none.lines.at(-1) ?? ""), /1–4 Assign/);
});

test("layout hit map marks only rendered session rows", () => {
  const sessions = [
    { ...session("active", "default", "idle", "active-api"), cwd: "/tmp/shared" },
    { ...session("backlog", "default", "running", "backlog-docs"), cwd: "/tmp/shared", bucket: "backlog" as const, bucketChangedAt: 1 },
    { ...session("archived", "work", "stopped", "archived-worker"), cwd: "/tmp/shared", bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const layout = renderSessions(buildRenderModel({ sessions, selectedId: "backlog", width: 70, now: 100 }));

  assert.equal(layout.lines.length, layout.rowTargets.length);
  for (const [index, target] of layout.rowTargets.entries()) {
    const text = stripAnsi(layout.lines[index] ?? "");
    // Docked card rows are mouse-only continuations of the selected session and may repeat its title.
    if (target?.kind === "session-continuation") continue;
    if (target?.kind !== "session") {
      assert.doesNotMatch(text, /active-api|backlog-docs|archived-worker/);
      continue;
    }
    const title = sessions.find((item) => item.id === target.id)?.title;
    assert.ok(title, `unknown session id ${target.id}`);
    assert.match(text, new RegExp(title));
  }
  assert.equal(layout.rowTargets[0], undefined);
  assert.equal(layout.rowTargets.at(-1), undefined);
});

test("workspace uses frozen responsive geometry", () => {
  const planned = { ...session("planned", "default", "idle"), workflow: WORKFLOW };
  // Below 100 the roster spans the screen and the card docks below it.
  assert.equal(renderSessions(buildRenderModel({ sessions: [planned], selectedId: "planned", width: 99 })).listWidth, 99);
  // At 100+ the list keeps 50 cells, like the pinned sidebar; the card takes the rest after a one-cell `│`.
  for (const [width, listWidth] of [[100, 50], [120, 50], [160, 50], [200, 50]] as const) {
    const layout = renderSessions(workspaceModel({ sessions: [planned], selectedId: "planned", width }));
    assert.equal(layout.listWidth, listWidth, `${width}`);
    const pane = layout.lines.map(stripAnsi).filter((line) => line[listWidth] === "│");
    assert.ok(pane.length > 1, `${width}`);
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
  assert.equal(renderSessions(workspaceModel({ sessions: [planned], selectedId: "planned", width: 120, grouping: "stage" })).listWidth, 85);
});

test("layout hit maps handle empty and persistent workspace layouts", () => {
  const empty = renderSessions(buildRenderModel({ sessions: [], width: 80 }));
  assert.ok(empty.rowTargets.every((target) => target === undefined));
  assert.equal(empty.listWidth, 0);

  const wide = renderSessions(workspaceModel({ sessions: [session("a", "default", "idle")], selectedId: "a", width: 120 }));
  assert.equal(wide.lines.length, wide.rowTargets.length);
  assert.equal(wide.lines.length, wide.workspaceRowTargets.length);
  assert.equal(wide.listWidth, 50);
  // The pane's key hits carry absolute x right of the roster.
  const open = wide.cardCommandHits.find(hit => hit.commandId === "action:a:open");
  assert.ok(open);
  assert.ok(open.x > wide.listWidth, JSON.stringify(open));
  assert.match(stripAnsi(wide.lines[open.row] ?? "").slice(open.x - 1), /^ ?Enter/);
});

function manySessions(count: number): ManagedSession[] {
  return Array.from({ length: count }, (_, index) => session(`s${index}`, "default", "idle", `session-${index}`));
}

/** Stripped rows of the docked card, below the dock rule. */
function dockRowsOf(layout: ReturnType<typeof renderSessions>): string[] {
  const rows = layout.lines.map(stripAnsi);
  const rule = rows.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(line.trim()));
  return rule < 0 ? [] : rows.slice(rule + 1);
}

/** Stripped rows of the side pane, right of its `│` at `listWidth`; empty when the card docks below. */
function paneRowsOf(layout: ReturnType<typeof renderSessions>): string[] {
  const rows = layout.lines.map(stripAnsi).filter((line) => line[layout.listWidth] === "│");
  return rows.map((line) => line.slice(layout.listWidth + 1));
}

/** The selected session's card: the side pane at 100+ columns, else the dock below the rule. */
function cardRowsOf(layout: ReturnType<typeof renderSessions>): string[] {
  const pane = paneRowsOf(layout);
  return pane.length ? pane : dockRowsOf(layout);
}

/** Stripped roster rows: left of the side pane, or above the dock rule. */
function rosterRowsOf(layout: ReturnType<typeof renderSessions>): string[] {
  if (paneRowsOf(layout).length) return layout.lines.map(stripAnsi).map((line) => line[layout.listWidth] === "│" ? line.slice(0, layout.listWidth) : line);
  return listRowsOf(layout);
}

/** Stripped rows of the list, above the dock rule. */
function listRowsOf(layout: ReturnType<typeof renderSessions>): string[] {
  const rows = layout.lines.map(stripAnsi);
  const rule = rows.findIndex((line, index) => index > 0 && /^─{20,}$/u.test(line.trim()));
  return rule < 0 ? rows : rows.slice(0, rule);
}

function renderedSessionIds(layout: ReturnType<typeof renderSessions>): string[] {
  return layout.rowTargets.flatMap((target) => target?.kind === "session" ? [target.id] : []);
}

test("height-bounded layout clips long lists to terminal rows", () => {
  const layout = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s10", width: 80, height: 15 }));

  assert.equal(layout.lines.length, 15);
  assert.equal(layout.rowTargets.length, 15);
  assert.ok(layout.rowTargets.some((target) => target?.kind === "session" && target.id === "s10"));
  for (const line of layout.lines) assert.ok(visibleWidth(line) <= 80, line);
});

test("height-bounded empty and no-match states fit terminal rows", () => {
  const empty = renderSessions(buildRenderModel({ sessions: [], width: 80, height: 15 }));
  const noMatches = renderSessions(buildRenderModel({ sessions: manySessions(3), filter: "zzz", width: 80, height: 15 }));

  assert.equal(empty.lines.length, 15);
  assert.equal(noMatches.lines.length, 15);
  assert.equal(empty.rowTargets.length, 15);
  assert.equal(noMatches.rowTargets.length, 15);
  const shortNoMatch = renderSessions(buildRenderModel({ sessions: manySessions(3), filter: "zzz", width: 80, height: 6 }));
  assert.match(shortNoMatch.lines.map(stripAnsi).join("\n"), /No sessions match\./);
});

// The frameless shell gives the list the three rows the outer frame and footer rule used to take.
// Below 100 the docked card takes the lower rows; at 100+ the side pane leaves every body row to the roster.
test("height-bounded list keeps a top selection and nearby titles", () => {
  const docked = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s0", width: 99, height: 16 }));
  assert.deepEqual(renderedSessionIds(docked), manySessions(6).map((item) => item.id));
  const side = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s0", width: 100, height: 16 }));
  assert.deepEqual(renderedSessionIds(side), manySessions(13).map((item) => item.id));
});

test("height-bounded list keeps a bottom selection and nearby titles", () => {
  const docked = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s19", width: 99, height: 16 }));
  assert.deepEqual(renderedSessionIds(docked), manySessions(20).slice(14).map((item) => item.id));
  const side = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s19", width: 100, height: 16 }));
  assert.deepEqual(renderedSessionIds(side), manySessions(20).slice(7).map((item) => item.id));
});

test("height-bounded list centers a middle selection among nearby titles", () => {
  const docked = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s10", width: 99, height: 16 }));
  assert.deepEqual(renderedSessionIds(docked), manySessions(20).slice(7, 13).map((item) => item.id));
  const side = renderSessions(buildRenderModel({ sessions: manySessions(20), selectedId: "s10", width: 100, height: 16 }));
  assert.deepEqual(renderedSessionIds(side), manySessions(20).slice(4, 17).map((item) => item.id));
});

test("height-bounded list handles exact and one-over capacity", () => {
  const exact = renderSessions(buildRenderModel({ sessions: manySessions(4), selectedId: "s0", width: 100, height: 15 }));
  assert.equal(exact.listScrollTop, 0);
  assert.doesNotMatch(exact.lines.map(stripAnsi).join("\n"), /[↑↓] \d+ more/);
  assert.deepEqual(renderedSessionIds(exact), manySessions(4).map((item) => item.id));

  const oneOver = renderSessions(buildRenderModel({ sessions: manySessions(5), selectedId: "s0", width: 100, height: 15 }));
  assert.deepEqual(renderedSessionIds(oneOver), manySessions(5).map((item) => item.id));
  assert.equal(oneOver.rowTargets.filter((target) => target?.kind === "session-continuation" && target.id !== "s0").length, 0);
});

test("height-bounded list derives its adaptive window from selection", () => {
  const sessions = manySessions(30);
  const first = renderSessions(buildRenderModel({ sessions, selectedId: "s10", width: 99, height: 16 }));
  const next = renderSessions(buildRenderModel({ sessions, selectedId: "s11", width: 99, height: 16, listScrollTop: 99 }));

  assert.deepEqual(renderedSessionIds(first), manySessions(30).slice(7, 13).map((item) => item.id));
  assert.deepEqual(renderedSessionIds(next), manySessions(30).slice(9, 15).map((item) => item.id));

  const sideFirst = renderSessions(buildRenderModel({ sessions, selectedId: "s10", width: 100, height: 16 }));
  const sideNext = renderSessions(buildRenderModel({ sessions, selectedId: "s11", width: 100, height: 16, listScrollTop: 99 }));
  assert.deepEqual(renderedSessionIds(sideFirst), manySessions(30).slice(4, 17).map((item) => item.id));
  assert.deepEqual(renderedSessionIds(sideNext), manySessions(30).slice(5, 18).map((item) => item.id));
});

test("project view defaults to cockpit tiers with Backlog as row metadata", () => {
  const backlog = { ...session("bk", "experiments", "idle"), bucket: "backlog" as const, bucketChangedAt: 1 };
  const model = buildRenderModel({ sessions: [session("a", "default", "idle"), backlog], width: 120 });
  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.deepEqual(model.sections.map((section) => section.key), ["quiet"]);
  assert.match(rendered, /RESTING/);
  assert.match(rendered, /\[experiments\] bk.*backlog/);
  assert.doesNotMatch(rendered, /view lanes|── BACKLOG/);
});

test("empty state rendering includes first-run prompts", () => {
  const lines = renderSessions(buildRenderModel({ sessions: [], width: 64 })).lines;
  assert.match(lines.join("\n"), /No managed Pi sessions yet/);
  assert.match(lines.join("\n"), /▶ n  create a session/);
  assert.match(lines.join("\n"), /  q  quit/);
});

test("grouping order and status counts", () => {
  const model = buildRenderModel({
    sessions: [session("b", "work", "idle"), session("a", "default", "waiting"), session("e", "default", "error")],
    width: 120,
  });
  assert.deepEqual(model.sections.map((section) => [section.key, section.statusCounts]), [
    ["health", { running: 0, waiting: 0, idle: 0, error: 1, stopped: 0 }],
    ["quiet", { running: 0, waiting: 1, idle: 1, error: 0, stopped: 0 }],
  ]);
  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(rendered, /HEALTH[\s\S]*× e {3}default[\s\S]*RESTING[\s\S]*◐ a {3}default[\s\S]*○ b {3}work/);
  assert.doesNotMatch(rendered, /1 waiting · 1 error/);
});

test("rows sort across groups without inferring attention from waiting", () => {
  const sessions = [
    { ...session("default-waiting", "default", "waiting"), lastActivityAt: 100 },
    { ...session("default-idle", "default", "idle"), lastActivityAt: 300 },
    { ...session("work-waiting", "work", "waiting"), acknowledgedAt: 50, lastActivityAt: 400 },
    { ...session("z-waiting", "z", "waiting"), lastActivityAt: 200 },
  ];
  const model = buildRenderModel({ sessions, width: 120 });

  const rows = modelRows(model);
  // A turn that ended after an earlier read is unread again: it sorts with the other waiting rows.
  assert.deepEqual(rows.map((row) => row.id), ["work-waiting", "z-waiting", "default-waiting", "default-idle"]);
  assert.equal(rows.find((row) => row.id === "default-waiting")?.needsAttention, false);
  assert.equal(rows.find((row) => row.id === "work-waiting")?.needsAttention, false);

  const rendered = renderSessions(buildRenderModel({ sessions, width: 40 })).lines.map(stripAnsi).join("\\n");
  assert.match(rendered, /RESTING/);
  assert.match(rendered, /default-waiting {3}default/);
  assert.doesNotMatch(rendered, /default.*◐1/);
});

test("cockpit flattens groups into row tags and keeps Archived chronological", () => {
  const day = 24 * 60 * 60 * 1000;
  const backlog = { ...session("backlog", "default", "idle"), bucket: "backlog" as const, bucketChangedAt: 100 };
  const archiveOld = { ...session("archive-old", "default", "stopped"), bucket: "archived" as const, bucketChangedAt: 100 };
  const archiveNew = { ...session("archive-new", "work", "stopped"), bucket: "archived" as const, bucketChangedAt: 100 + day };
  const model = buildRenderModel({ sessions: [archiveOld, session("active", "default", "idle"), backlog, archiveNew], selectedId: "archive-new", width: 120, now: 100 + 2 * day });

  assert.deepEqual(model.sections.map((section) => [section.key, section.groups.map((group) => group.name)]), [["quiet", [""]], ["archived", [""]]]);
  assert.deepEqual(model.sections[1]?.groups[0]?.sessions.map((row) => row.id), ["archive-new", "archive-old"]);
  assert.equal(model.selected?.archivedAge, "1d");
  assert.equal(model.selected?.archiveRetentionIn, "6d");
  assert.match(model.footer, /: All actions/);

  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(rendered, /RESTING/);
  assert.match(rendered, /backlog[\s\S]*default/);
  assert.match(rendered, /ARCHIVED/);
  assert.doesNotMatch(rendered, /── BACKLOG|\[exp/);
});

test("Archived collapses after five parent cascades and filtering reveals matches", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, index % 2 ? "work" : "default", "stopped"),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const child = { ...session("child", "default", "stopped"), kind: "subagent" as const, parentId: "archive-0", agentName: "scout" };

  const collapsed = buildRenderModel({ sessions: [...archived, child], width: 80, now: 800 });
  const archiveSection = collapsed.sections.find((section) => section.key === "archived");
  assert.equal(archiveSection?.sessionsTotal, 7);
  assert.equal(archiveSection?.archiveDisclosure?.hiddenParents, 2);
  assert.deepEqual(archiveSection?.groups[0]?.sessions.map((row) => row.id), ["archive-0", "archive-1", "archive-2", "archive-3", "archive-4"]);
  assert.match(renderSessions(collapsed).lines.map(stripAnsi).join("\n"), /… 2 older archived/);

  const treeExpanded = buildRenderModel({ sessions: [...archived, child], width: 80, now: 800, expandedProjectParentIds: new Set(["archive-0"]) });
  assert.deepEqual(treeExpanded.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.map((row) => row.id), ["archive-0", "child", "archive-1", "archive-2", "archive-3", "archive-4"]);

  const expanded = buildRenderModel({ sessions: [...archived, child], width: 80, now: 800, archiveExpanded: true, archiveDisclosureSelected: true });
  assert.equal(expanded.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.length, 7);
  assert.match(renderSessions(expanded).lines.map(stripAnsi).join("\n"), /▌ ⌃ show fewer/);

  const filtered = buildRenderModel({ sessions: [...archived, child], width: 80, filter: "archive-6", now: 800 });
  assert.deepEqual(filtered.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.map((row) => row.id), ["archive-6"]);
  assert.equal(filtered.sections.find((section) => section.key === "archived")?.archiveDisclosure, undefined);
});

test("an ephemeral reveal exposes only its collapsed older Archived cascade", () => {
  const archived = Array.from({ length: 7 }, (_, index) => ({
    ...session(`archive-${index}`, "default", "stopped"),
    bucket: "archived" as const,
    bucketChangedAt: 700 - index,
  }));
  const child = { ...session("old-child", "default", "stopped"), kind: "subagent" as const, parentId: "archive-6", agentName: "worker" };
  const model = buildRenderModel({
    sessions: [...archived, child],
    selectedId: "old-child",
    width: 80,
    collapsedSections: new Set(["archived"] as const),
    expandedProjectParentIds: new Set(["archive-6"]),
    revealedSessionId: "old-child",
  });

  const rows = model.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.map((row) => row.id);
  assert.deepEqual(rows, ["archive-6", "old-child"]);
  assert.doesNotMatch(renderSessions(model).lines.map(stripAnsi).join("\n"), /archive-5/);
});

test("late-created descendants inherit Archived presentation and stay out of the board", () => {
  const parent = { ...session("parent", "default", "stopped"), bucket: "archived" as const, bucketChangedAt: 100 };
  const child = { ...session("child", "default", "running"), kind: "subagent" as const, parentId: "parent", agentName: "worker", workflow: WORKFLOW };

  const groups = buildRenderModel({ sessions: [parent, child], width: 100, now: 200 });
  assert.deepEqual(groups.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.map((row) => [row.id, row.section]), [["parent", "archived"]]);
  const groupsExpanded = buildRenderModel({ sessions: [parent, child], width: 100, now: 200, expandedProjectParentIds: new Set(["parent"]) });
  assert.deepEqual(groupsExpanded.sections.find((section) => section.key === "archived")?.groups[0]?.sessions.map((row) => [row.id, row.section]), [["parent", "archived"], ["child", "archived"]]);

  const board = buildRenderModel({ sessions: [parent, child], width: 100, grouping: "stage", now: 200 });
  assert.equal(board.sections.length, 0);
  assert.deepEqual(board.boardHidden, { nonActive: 1 });
});

test("single-tier dashboards keep the cockpit tier visible", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle")], width: 120 });
  assert.match(renderSessions(model).lines.join("\n"), /RESTING/);
});

test("session order puts unread waiting before running and idle rows", () => {
  const model = buildRenderModel({
    sessions: [
      { ...session("worker", "default", "idle", "zzz"), lastActivityAt: 200 },
      session("api", "default", "error", "aaa"),
      { ...session("docs", "default", "waiting", "mmm"), lastActivityAt: 100 },
    ],
    width: 120,
  });
  assert.deepEqual(modelRows(model).map((item) => item.id), ["api", "docs", "worker"]);
});

test("narrow layout hides preview and uses readable compact footer", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle")], width: 42 });
  assert.equal(model.showWorkspace, false);
  assert.equal(model.footer, "] Next request · p Reply · : All actions");
});


test("wide footer groups keys by intent", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle")], width: 160 });
  assert.equal(model.footer, "] Next request · p Reply · : All actions · ? Help · n New · / Filter · b Backlog · v Group · S Board");
});

test("half-screen footer stays short and omits keys the selected card already shows", () => {
  const sessions = [session("a", "default", "idle")];
  assert.equal(buildRenderModel({ sessions, width: 120 }).footer, "] Next request · p Reply · : All actions · ? Help");
  const fleet = workspaceModel({ sessions, selectedId: "a", width: 120 });
  const cardKeys = [...fleet.workspace!.actions, fleet.workspace!.moreCommand].map((command) => command.displayKey);
  assert.ok(cardKeys.includes(":"));
  for (const item of fleet.footer.split(" · ")) assert.ok(!cardKeys.includes(item.split(" ")[0]), fleet.footer);
  assert.match(fleet.footer, /^\] Next request · .*\? Help$/);
  // The board's workspace is not the fleet card, so the footer keeps every key.
  assert.equal(workspaceModel({ sessions, selectedId: "a", width: 120, grouping: "stage" }).footer, "] Next request · p Reply · : All actions · ? Help");
});

test("footer request count follows the visible projection at medium and wide widths", () => {
  const request = { ...session("request", "default", "waiting"), context: { version: 1 as const, updatedAt: 2,
    attention: { requestId: "req-1", kind: "question" as const, text: "Choose" } } };
  for (const width of [80, 160]) {
    const sessions = [request, session("quiet", "default", "idle")];
    assert.match(buildRenderModel({ sessions, width }).footer, /\] Next request/);
    assert.match(buildRenderModel({ sessions, width, filter: "quiet" }).footer, /\] Next request/);
  }
});

test("fleet card keys stay on one line, keeping the primary key and Actions at every width", () => {
  const sessions = [session("a", "default", "running")];
  for (let width = 30; width <= 200; width += 1) {
    const layout = renderSessions(workspaceModel({ sessions, selectedId: "a", width, height: 30, workspaceEvidenceVisible: false }));
    const keyRows = cardRowsOf(layout).filter((line) => /: (All )?[Aa]ctions/.test(line) || /Enter Open/.test(line));
    assert.equal(keyRows.length, 1, `${width}:\n${keyRows.join("\n")}`);
    assert.match(keyRows[0]!, /Enter Open.*: (All )?[Aa]ctions/, `${width}`);
  }
});

test("footer controls survive layout fitting at each responsive boundary", () => {
  for (const width of [61, 80, 99, 100, 119, 120, 160]) {
    for (const requested of [false, true]) {
      const context = requested ? { version: 1 as const, updatedAt: 2,
        attention: { requestId: "req", kind: "question" as const, text: "Choose" } } : undefined;
      const layout = renderSessions(buildRenderModel({ sessions: [{ ...session("a", "default", "idle"), context }], width, height: 24 }));
      assert.ok(layout.lines.every((line) => visibleWidth(line) === width), `${width}`);
      const footer = stripAnsi(layout.lines[layout.footerRow!]!);
      assert.match(footer, /\] Next request {4}p Reply {4}: All actions {4}\? Help/);
      assert.ok(layout.footerItems.some((item) => item.key === "]"));
    }
  }
});

test("long titles/cwd truncate without exceeding width", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle", "a".repeat(100))], width: 60 });
  for (const line of renderSessions(model).lines) assert.ok(visibleWidth(line) <= 60, line);
});


test("top summary shows visible totals while the filter bar owns filter text", () => {
  const model = buildRenderModel({
    sessions: [session("api", "default", "running"), session("docs", "default", "waiting"), session("web", "default", "error")],
    width: 120,
    filter: "doc",
  });

  assert.equal(model.summary.total, 3);
  assert.equal(model.summary.visibleTotal, 1);
  assert.deepEqual(model.summary.statusCounts, { running: 0, waiting: 1, idle: 0, error: 0, stopped: 0 });
  const rendered = renderSessions(model).lines.map(stripAnsi);
  assert.match(rendered[0] ?? "", /FLEET.*1\/3 sessions/);
  assert.doesNotMatch(rendered[0] ?? "", /filter:|doc/);
  assert.match(rendered.join("\n"), /FILTERED\s+doc\s+2 hidden/);
  assert.ok(rendered.findIndex((line) => line.includes("FILTERED")) < rendered.findIndex((line) => line.includes("docs")));
  assert.doesNotMatch(rendered.join("\n"), /◐1/);
});

test("filter bar renders cursor-aware editing including an empty draft", () => {
  const sessions = [session("api", "default", "running", "auth service"), session("docs", "default", "idle")];
  const editing = renderSessions(buildRenderModel({
    sessions,
    width: 100,
    filter: "auth",
    now: 0,
    filterEditing: { value: "auth", cursor: 2 },
  })).lines.map(stripAnsi).join("\n");
  assert.match(editing, /FILTERING\s+au█th/);
  assert.match(editing, /Enter Apply/);
  assert.match(editing, /Esc Cancel/);
  assert.doesNotMatch(editing, /FILTERED/);

  const emptyDraft = renderSessions(buildRenderModel({
    sessions,
    width: 60,
    now: 0,
    filterEditing: { value: "", cursor: 0 },
  })).lines.map(stripAnsi).join("\n");
  assert.match(emptyDraft, /FILTERING\s+█/);
  assert.match(emptyDraft, /Esc Cancel/);
});

test("filter hidden counts use full owner totals and board Active scope", () => {
  const keepOne = session("keep-one", "default", "running", "keep one");
  const child = { ...session("child", "default", "idle", "keep child"), kind: "subagent" as const, parentId: keepOne.id };
  const fleet = renderSessions(buildRenderModel({
    sessions: [
      keepOne,
      child,
      session("keep-two", "default", "idle", "keep two"),
      session("drop-one", "default", "idle", "drop one"),
      session("drop-two", "default", "idle", "drop two"),
    ],
    selectedId: keepOne.id,
    width: 100,
    height: 8,
    filter: "keep",
    collapsedSections: new Set(["active", "quiet"]),
  })).lines.map(stripAnsi).join("\n");
  assert.match(fleet, /FILTERED\s+keep\s+2 hidden/);

  const board = renderSessions(buildRenderModel({
    sessions: [
      { ...session("active-keep", "default", "running", "keep active"), workflow: WORKFLOW },
      { ...session("active-drop", "default", "running", "drop active"), workflow: WORKFLOW },
      { ...session("backlog-keep", "default", "idle", "keep backlog"), bucket: "backlog" as const },
    ],
    grouping: "stage",
    width: 100,
    filter: "keep",
  })).lines.map(stripAnsi).join("\n");
  assert.match(board, /FILTERED\s+keep\s+1 hidden/);
  assert.doesNotMatch(board, /2 hidden/);
});

test("restored filter over an empty registry advertises only its valid clear action", () => {
  const text = renderSessions(buildRenderModel({ sessions: [], width: 80, filter: "saved" })).lines.map(stripAnsi).join("\n");
  assert.match(text, /FILTERED\s+saved/);
  assert.match(text, /Esc Clear/);
  assert.doesNotMatch(text, /\/ edit/);
});

test("filter bar remains width and height bounded across supported geometry", () => {
  for (const width of [40, 60, 80, 100, 120, 160]) {
    for (const height of [3, 4, 8, 10, 24]) {
      const layout = renderSessions(buildRenderModel({
        sessions: manySessions(12),
        selectedId: "s6",
        width,
        height,
        filter: "session-漢字-with-a-query-long-enough-to-truncate",
      }));
      const text = layout.lines.map(stripAnsi).join("\n");
      assert.ok(layout.lines.length <= height, `${width}x${height} rendered ${layout.lines.length} rows`);
      assert.equal(layout.lines.length, layout.rowTargets.length);
      assert.ok(layout.lines.every((line) => visibleWidth(line) <= width), `${width}x${height}`);
      assert.match(text, /FILTERED/, `${width}x${height}`);
      assert.match(text, /Esc Clear/, `${width}x${height}`);
    }
  }
});

test("editing filter stays visible and selected titles survive compact fleet modes", () => {
  const parent = { ...session("api", "default", "running", "auth api"), workflow: WORKFLOW };
  const other = { ...session("other", "default", "running", "auth docs"), workflow: WORKFLOW };
  for (const width of [40, 60, 100, 120, 160]) {
    for (const height of [3, 4, 5, 6, 8, 10, 24]) {
      for (const mode of ["status", "repo", "board", "pin"] as const) {
        const input: BuildRenderModelInput = {
          sessions: [parent, other], selectedId: parent.id, width, height, now: 0,
          filter: "auth", filterEditing: { value: "auth", cursor: 2 },
          fleetGrouping: mode === "repo" ? "repo" : "status",
          grouping: mode === "board" ? "stage" : "project",
          ...(mode === "pin" ? { pinSlots: [parent.id] } : {}),
        };
        const model = mode === "pin" ? workspaceModel(input) : buildRenderModel(input);
        const layout = renderSessions(model, darkTheme);
        const text = layout.lines.map(stripAnsi).join("\n");
        const geometry = `${mode} ${width}x${height}`;
        assert.equal(layout.lines.length, height, geometry);
        assert.ok(layout.lines.every(line => visibleWidth(line) <= width), geometry);
        assert.match(text, /FILTERING.*au█th.*Esc Cancel/, geometry);
        for (const targets of [layout.rowTargets, layout.workspaceRowTargets, layout.announcementRowTargets]) {
          assert.equal(targets.length, layout.lines.length, geometry);
        }
        if (height >= 5) assert.ok(layout.rowTargets.some(target => target?.kind === "session" && target.id === parent.id), geometry);
      }
    }
  }
});

test("filter bar shifts exact mouse targets without owning a target", () => {
  const sessions = [session("api", "default", "running"), session("docs", "default", "idle")];
  const baseline = renderSessions(buildRenderModel({ sessions, selectedId: "api", width: 100 }));
  const filtered = renderSessions(buildRenderModel({ sessions, selectedId: "api", width: 100, filter: "default" }));
  const barIndex = filtered.lines.findIndex((line) => stripAnsi(line).includes("FILTERED"));
  const firstSession = (layout: ReturnType<typeof renderSessions>) => layout.rowTargets.findIndex((target) => target?.kind === "session");


  assert.equal(firstSession(filtered), firstSession(baseline) + 1);
  assert.equal(filtered.tierChipRow, baseline.tierChipRow);
  assert.ok(barIndex >= 0);
  assert.equal(filtered.rowTargets[barIndex], undefined);
  assert.notEqual(filtered.tierChipRow, barIndex);
  assert.equal(filtered.workspaceRowTargets[barIndex], undefined);
  assert.equal(filtered.announcementRowTargets[barIndex], undefined);

  const workspace = renderSessions(workspaceModel({ sessions: [sessions[0]!], selectedId: "api", width: 120 }));
  const filteredWorkspace = renderSessions(workspaceModel({ sessions: [sessions[0]!], selectedId: "api", width: 120, filter: "default" }));
  const openTarget = "action:api:open";
  assert.equal(filteredWorkspace.cardCommandHits.find(hit => hit.commandId === openTarget)!.row, workspace.cardCommandHits.find(hit => hit.commandId === openTarget)!.row + 1);
});


test("error reason appears in selected metadata", () => {
  const broken = { ...session("a", "default", "error", "api"), error: "MCP failed" };
  const card = cardRowsOf(renderSessions(workspaceModel({ sessions: [broken], selectedId: "a", width: 120 })));
  // The card states the error once, in its ERR field, then what to do about it.
  assert.equal(card.filter((line) => /MCP failed/.test(line)).length, 1, card.join("\n"));
  assert.ok(card.findIndex((line) => /ERR {6}MCP failed/.test(line)) < card.findIndex((line) => /Check Details before restarting\./.test(line)), card.join("\n"));
});

test("selected and stopped rows have distinct treatments with inactive stopped rows last", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "stopped", "api"), { ...session("b", "default", "idle", "docs"), lastActivityAt: 1 }], selectedId: "b", width: 100 });
  const layout = renderSessions(model);
  const lines = layout.lines.map(stripAnsi).join("\n");
  const selectedRow = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "b");
  assert.match(stripAnsi(layout.lines[selectedRow] ?? ""), /^▌ +○ docs/);
  assert.ok(lines.indexOf("○ docs") < lines.indexOf("- api"));
  assert.doesNotMatch(lines, /Stopped/);
});

test("lifecycle muting stays independent from cockpit tier color", () => {
  const theme = { ...darkTheme, error: "#010203", muted: "#040506" };
  const sessions = [
    session("active", "default", "error", "active-error"),
    { ...session("backlog", "default", "error", "backlog-error"), bucket: "backlog" as const },
    { ...session("archived", "default", "error", "archived-error"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const lines = renderSessions(buildRenderModel({ sessions, width: 120 }), theme).lines;
  const row = (title: string) => lines.find((line) => stripAnsi(line).includes(title)) ?? "";

  assert.match(row("active-error"), /\u001b\[38;2;1;2;3m×/);
  for (const title of ["backlog-error", "archived-error"]) {
    assert.match(row(title), /\u001b\[38;2;4;5;6m×/);
    assert.doesNotMatch(row(title), /\u001b\[38;2;1;2;3m×/);
  }
  // Ruled headings keep their labels in text; only the count carries the tier's signal tone.
  const health = lines.find((line) => /^ [─▸]─ HEALTH/.test(stripAnsi(line))) ?? "";
  assert.match(health, /\u001b\[38;2;1;2;3m\d/, JSON.stringify(health));
  const archived = lines.find((line) => /^ [─▸]─ ARCHIVED/.test(stripAnsi(line))) ?? "";
  assert.match(archived, /\u001b\[38;2;4;5;6m\d/, JSON.stringify(archived));
});

test("Archived remains an independently collapsible cockpit section", () => {
  const sessions = [
    session("active", "default", "running", "active"),
    { ...session("backlog", "default", "idle", "backlog"), bucket: "backlog" as const },
    { ...session("archived", "default", "stopped", "archived"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const archivedState = buildRenderModel({ sessions, selectedId: "active", collapsedSections: new Set(["archived"]), width: 100 });
  assert.equal(archivedState.sections.find((section) => section.key === "archived")?.collapsed, true);
  assert.equal(archivedState.sections.find((section) => section.key === "archived")?.sessionsTotal, 1);
  assert.equal(archivedState.sections.find((section) => section.key === "archived")?.groups.length, 0);
  assert.match(renderSessions(archivedState).lines.map(stripAnsi).join("\n"), /▸─ ARCHIVED/);
});

test("cockpit tier headers keep a shared title column", () => {
  const sessions = [
    session("active", "default", "running", "active"),
    session("quiet", "default", "idle", "quiet"),
    { ...session("archived", "default", "stopped", "archived"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const lines = renderSessions(buildRenderModel({ sessions, width: 100 })).lines.map(stripAnsi);
  const active = lines.find((line) => /^ [─▸]─ WORKING/.test(line)) ?? "";
  const quiet = lines.find((line) => /^ [─▸]─ RESTING/.test(line)) ?? "";
  const archived = lines.find((line) => /^ [─▸]─ ARCHIVED/.test(line)) ?? "";
  assert.equal(active.indexOf("WORKING"), quiet.indexOf("RESTING"));
  assert.equal(active.indexOf("WORKING"), archived.indexOf("ARCHIVED"));
  assert.match(active, /^ ── WORKING/);
  assert.match(quiet, /^ ── RESTING/);
  assert.match(archived, /^ ── ARCHIVED/);
});

test("synthetic section selection keeps sidebar geometry stable", () => {
  const sessions = [
    session("active", "default", "running", "active"),
    { ...session("archived", "default", "stopped", "archived"), bucket: "archived" as const, bucketChangedAt: 1 },
  ];
  const selected = workspaceModel({ sessions, selectedId: "archived", width: 120, height: 20 });
  const header = buildRenderModel({ sessions, selectedId: "archived", selectedSection: "archived", width: 120, height: 20 });
  const selectedLayout = renderSessions(selected);
  const headerLayout = renderSessions(header);

  assert.equal(headerLayout.listWidth, selectedLayout.listWidth);
  assert.equal(headerLayout.listStartX, selectedLayout.listStartX);

  const pinned = workspaceModel({ sessions, selectedId: "archived", width: 100, height: 20, pinSlots: ["archived"], activePinnedSessionId: "archived" });
  const pinnedHeader = buildRenderModel({ sessions, selectedId: "archived", selectedSection: "archived", width: 100, height: 20, pinSlots: ["archived"], activePinnedSessionId: "archived" });
  const pinnedLayout = renderSessions(pinned);
  const pinnedHeaderLayout = renderSessions(pinnedHeader);
  const lineIndex = (layout: ReturnType<typeof renderSessions>, text: string) => layout.lines.findIndex((line) => stripAnsi(line).includes(text));

  assert.equal(lineIndex(pinnedHeaderLayout, "RESTING"), lineIndex(pinnedLayout, "RESTING"));
  assert.equal(pinnedHeaderLayout.lines.length, pinnedLayout.lines.length);
});

test("filter reveals rows in collapsed lifecycle sections without changing state", () => {
  const archived = { ...session("archived", "default", "stopped", "needle"), bucket: "archived" as const, bucketChangedAt: 1 };
  const model = buildRenderModel({ sessions: [archived], selectedId: "archived", collapsedSections: new Set(["archived"]), filter: "needle", width: 100 });
  assert.equal(model.sections[0]?.collapsed, true);
  assert.equal(model.sections[0]?.groups[0]?.sessions[0]?.title, "needle");
  assert.match(renderSessions(model).lines.map(stripAnsi).join("\n"), /needle/);
});

test("filter matches across title group cwd basename and status", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle", "api"), session("b", "work", "waiting", "docs")], width: 100, filter: "wait" });
  assert.deepEqual(modelRows(model).map((row) => row.id), ["b"]);
});

test("board filter matches workflow ticket ids after compact titles replace ticket-prefixed names", () => {
  const model = buildRenderModel({
    sessions: [{ ...session("a", "default", "idle", "Rich workflow board"), workflow: WORKFLOW }],
    selectedId: "a",
    grouping: "stage",
    width: 60,
    filter: "auth-003",
  });
  assert.equal(model.noMatches, false);
  assert.equal(model.selected?.id, "a");
});

test("repo and session titles keep primary text styling with and without workflow tickets", () => {
  const theme = { ...darkTheme, text: "#010203", muted: "#040506" };
  const ticket = { ...session("ticket", "default", "running", "ticket-repo"), workflow: WORKFLOW };
  const plain = session("plain", "default", "idle", "plain-repo");
  const ticketLines = renderSessions(buildRenderModel({ sessions: [ticket], grouping: "stage", width: 120 }), theme).lines;
  const plainLines = renderSessions(buildRenderModel({ sessions: [plain], width: 120 }), theme).lines;
  const ticketTitle = ticketLines.find((line) => stripAnsi(line).includes("ticket-repo")) ?? "";
  const ticketMeta = ticketLines.find((line) => stripAnsi(line).includes("#auth-003")) ?? "";
  const plainTitle = plainLines.find((line) => stripAnsi(line).includes("plain-repo")) ?? "";

  assert.ok(ticketTitle.includes(styleToken(theme, "text", "ticket-repo")));
  assert.ok(ticketMeta.includes(styleToken(theme, "muted", "#auth-003")));
  assert.ok(plainTitle.includes(styleToken(theme, "text", "plain-repo")));
});

test("worktree lifecycle markers keep one fixed-width title token and show producer once", () => {
  const states = [
    ["active", "⎇"], ["awaiting-merge", "⇡"], ["cleanup-pending", "⚠"], ["check-needed", "⚠"], ["cleaned", ""],
  ] as const;
  const titleColumns: number[] = [];
  for (const [state, marker] of states) {
    const item = {
      ...session(`s-${state}`, "default", "idle", state),
      worktreeLifecycle: { version: 1 as const, recordId: "r", producer: "other", revision: 1, updatedAt: 1, repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "b", role: "primary" as const, state, ...(state === "cleaned" ? { verifiedAt: 1 } : {}) }] },
    };
    const rendered = stripAnsi(renderSessions(workspaceModel({ sessions: [item], selectedId: item.id, width: 120 })).lines.join("\n"));
    const titleLine = rendered.split("\n").find((line) => line.includes(state));
    assert.ok(titleLine);
    if (marker) assert.ok(titleLine.includes(`${state} ${marker}`), `${state} should render ${marker}`);
    else assert.ok(!/[⎇⇡⚠]/u.test(titleLine), `${state} should render no marker`);
    titleColumns.push(titleLine.indexOf(state));
    assert.equal(rendered.split("Worktree owner: other").length - 1, 1);
  }
  assert.equal(new Set(titleColumns).size, 1);
});

test("only the cleanup-check marker takes the warning tone", () => {
  const theme = { ...darkTheme, muted: "#010203", warning: "#040506" };
  const lifecycle = (state: "awaiting-merge" | "check-needed") => ({ version: 1 as const, recordId: "r", producer: "rules", revision: 1, updatedAt: 1, repositories: [{ sourcePath: "/src", worktreePath: "/work", branch: "b", role: "primary" as const, state }] });
  const merge = renderSessions(buildRenderModel({ sessions: [{ ...session("m", "default", "idle", "merge"), worktreeLifecycle: lifecycle("awaiting-merge") }], selectedSection: "quiet", width: 120 }), theme).lines.join("\n");
  const check = renderSessions(buildRenderModel({ sessions: [{ ...session("c", "default", "idle", "check"), worktreeLifecycle: lifecycle("check-needed") }], selectedSection: "quiet", width: 120 }), theme).lines.join("\n");
  assert.ok(merge.includes(styleToken(theme, "muted", "⇡")));
  assert.ok(!merge.includes(styleToken(theme, "warning", "⇡")));
  assert.ok(check.includes(styleToken(theme, "warning", "⚠")));
});

test("multi-repo pinned sessions keep repo and worktree row identity", () => {
  const multi = {
    ...session("a", "default", "idle", "api"),
    cwd: "/repo/api",
    additionalCwds: ["/repo/web", "/repo/shared"],
    workspaceCwd: "/state/workspaces/a",
    worktreeBranch: "feature/api",
  };
  const model = workspaceModel({ sessions: [multi], selectedId: "a", width: 120, filter: "shared", pinSlots: ["a"] });

  assert.equal(model.selected?.repoCount, 3);
  const theme = { ...darkTheme, accent: "#010203" };
  const rendered = renderSessions(model, theme).lines.join("\n");
  const plain = stripAnsi(rendered);
  assert.match(plain, /○ ▢1 api ⎇ ⧉3 {3}default/);
  assert.doesNotMatch(plain, /\[3 repos\]/);
  assert.ok(rendered.includes(styleToken(theme, "muted", "⎇")));
  assert.doesNotMatch(rendered, /extra\s+\/repo\/web/);
  assert.doesNotMatch(rendered, /runtime\s+\/state\/workspaces\/a/);
});


test("selected title and status render inline on the same line", () => {
  const model = workspaceModel({ sessions: [session("a", "default", "running", "c-bridge")], selectedId: "a", width: 200, grouping: "stage" });
  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  const titleLine = rendered.split("\n").find((line) => /│c-bridge\s+● running/.test(line));
  assert.ok(titleLine, "expected an inline title row in the right pane");
  assert.match(titleLine!, /c-bridge\s{1,}● running/);
});


test("long selected title preserves inline status", () => {
  const model = workspaceModel({ sessions: [session("a", "default", "waiting", "selected-title-".repeat(10))], selectedId: "a", width: 80, grouping: "stage" });
  const lines = renderSessions(model).lines;
  const titleLine = lines.find((line) => line.includes("◐ waiting") && !line.includes("▌"));
  assert.ok(titleLine, "expected selected details to keep the status badge");
  assert.match(stripAnsi(titleLine!), /…\s+◐ waiting/);
  for (const line of lines) assert.ok(visibleWidth(line) <= 80, line);
});


test("model.height pads body rows so the box fills the terminal", () => {
  const lines = renderSessions(buildRenderModel({
    sessions: [session("a", "default", "idle", "api")],
    selectedId: "a",
    width: 120,
    height: 30,
  })).lines;
  assert.equal(lines.length, 30);
});


test("narrow rows retain session titles when oversized group metadata is shortened", () => {
  const group = "long-group-name-that-overflows-".repeat(4);
  const sessions = [
    { ...session("a", group, "running", "running-title"), cwd: "/r/a" },
    { ...session("b", group, "waiting", "waiting-title"), cwd: "/r/b" },
    { ...session("c", group, "error", "error-title"), cwd: "/r/c" },
  ];
  const lines = renderSessions(buildRenderModel({ sessions, width: 50 })).lines.map(stripAnsi);
  assert.ok(lines.some((line) => line.includes("running-title")));
  assert.ok(lines.some((line) => line.includes("waiting-title")));
  assert.ok(lines.some((line) => line.includes("error-title")));
  assert.equal(lines.some((line) => line.includes(group)), false);
  for (const line of lines) assert.ok(visibleWidth(line) <= 50, line);
});


test("narrow group badges prioritize a readable title", () => {
  const parent = {
    ...session("parent", "engineering-x", "waiting", "Authoritative title"),
    additionalCwds: ["/repo/two", "/repo/three"],
    worktreeBranch: "feature/cockpit",
    context: { version: 1 as const, updatedAt: 1, attention: { kind: "question" as const, text: "Review this" } },
  };
  const child = { ...session("child", "engineering-x", "idle", "worker"), kind: "subagent" as const, parentId: "parent" };
  const layout = renderSessions(buildRenderModel({
    sessions: [parent, child], selectedId: "parent", width: 40,
    pinSlots: ["parent"],
  }));
  const index = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "parent");
  const row = stripAnsi(layout.lines[index] ?? "");

  assert.match(row, /\? .*Review this .*⧉3/);
  // The request leads; its identity line gives space to the full session title before the group.
  assert.doesNotMatch(row, /engineering-x/);
  const status = layout.lines.filter((_, lineIndex) => layout.rowTargets[lineIndex]?.kind === "session-continuation").map(stripAnsi).join("\n");
  assert.match(status, /Authoritative title/);
  assert.equal(visibleWidth(row), 40);
});


test("group row tags remain visible when space permits", () => {
  const group = "release-group";
  const layout = renderSessions(buildRenderModel({ sessions: [session("a", group, "idle", "release")], selectedSection: "quiet", width: 100 }));
  const titleIndex = layout.rowTargets.findIndex((target) => target?.kind === "session" && target.id === "a");
  assert.notEqual(titleIndex, -1);
  // Unselected cards carry the group beside the title, without brackets.
  assert.match(stripAnsi(layout.lines[titleIndex] ?? ""), /○ release {3}release-group/);
  for (const line of layout.lines) assert.ok(visibleWidth(line) <= 100, line);
});


test("filter with zero matches renders no-match state beside recovery controls", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "idle", "api")], width: 100, filter: "zzz" });
  assert.equal(model.noMatches, true);
  const rendered = renderSessions(model).lines.map(stripAnsi).join("\n");
  assert.match(rendered, /FLEET\s+0\/1 sessions/);
  assert.doesNotMatch(rendered.split("\n")[1] ?? "", /filter:/);
  assert.match(rendered, /FILTERED\s+zzz\s+1 hidden/);
  assert.match(rendered, /No sessions match/);
  assert.match(rendered, /\/ Edit · Esc Clear/);
});

test("starting displays and counts as running", () => {
  const model = buildRenderModel({ sessions: [session("a", "default", "starting")], width: 100 });
  assert.equal(model.selected?.displayStatus, "running");
  assert.deepEqual(model.summary.statusCounts, { running: 1, waiting: 0, idle: 0, error: 0, stopped: 0 });
});

test("selection retention chooses next sibling without jumping groups", () => {
  const previous = [session("a", "default", "idle"), session("b", "default", "idle"), session("c", "work", "idle")];
  const next = [session("a", "default", "idle"), session("c", "work", "idle")];
  assert.equal(retainSelectionAfterRefresh(previous, next, "b"), "a");
});

test("subagent rows render directly under their parent", () => {
  const parent = session("parent", "default", "idle", "api");
  const child = {
    ...session("child", "default", "running", "scout child"),
    kind: "subagent" as const,
    parentId: "parent",
    agentName: "scout",
    taskPreview: "read auth.ts",
  };
  const sibling = session("sibling", "default", "idle", "web");
  const model = buildRenderModel({ sessions: [parent, sibling, child], width: 120, expandedProjectParentIds: new Set(["parent"]) });

  assert.deepEqual(modelRows(model).map((item) => item.id), ["parent", "child", "sibling"]);
  assert.equal(modelRows(model)[1]?.depth, 1);
  const lines = renderSessions(model).lines.join("\n");
  assert.match(lines, /└─\s+● scout/);
  assert.match(lines, /scout read auth\.ts/);
});

test("nested subagent rows render under their subagent parent", () => {
  const parent = session("parent", "default", "idle", "api");
  const child = {
    ...session("child", "default", "running", "worker"),
    kind: "subagent" as const,
    parentId: "parent",
    agentName: "worker",
  };
  const grandchild = {
    ...session("grandchild", "default", "waiting", "critic"),
    kind: "subagent" as const,
    parentId: "child",
    agentName: "code-critic",
  };
  const model = buildRenderModel({ sessions: [parent, grandchild, child], width: 120, expandedProjectParentIds: new Set(["parent"]) });

  assert.deepEqual(modelRows(model).map((item) => item.id), ["parent", "child", "grandchild"]);
  assert.equal(modelRows(model)[1]?.depth, 1);
  assert.equal(modelRows(model)[2]?.depth, 2);
  assert.match(renderSessions(model).lines.join("\n"), /└─\s+● worker[\s\S]*│└\s+◐ code-critic/);
});

test("filtering by nested child includes ancestor context", () => {
  const parent = session("parent", "default", "idle", "api");
  const child = {
    ...session("child", "default", "running", "scout child"),
    kind: "subagent" as const,
    parentId: "parent",
    agentName: "scout",
  };
  const grandchild = {
    ...session("grandchild", "default", "waiting", "critic child"),
    kind: "subagent" as const,
    parentId: "child",
    agentName: "code-critic",
    taskPreview: "unique nested task",
  };
  const model = buildRenderModel({ sessions: [parent, child, grandchild, session("other", "default", "idle", "web")], width: 120, filter: "unique" });

  assert.deepEqual(modelRows(model).map((item) => item.id), ["parent", "child", "grandchild"]);
});

test("adaptive richness stays Active-main-only and ANSI width safe", () => {
  const rich = (row: ReturnType<typeof session>, label: string) => ({
    ...row,
    workflow: { ...WORKFLOW, ticketId: `${row.id}-001`, activity: { id: `activity-${row.id}`, label } },
    context: { version: 1 as const, updatedAt: 2, ticket: { id: `${row.id}-001`, subtitle: `${label} subtitle` } },
  });
  const parent = rich(session("parent", "agents", "waiting", "Parent title"), "Parent activity");
  const child = { ...rich(session("child", "agents", "idle", "Child title"), "Child activity"), kind: "subagent" as const, parentId: "parent", agentName: "worker" };
  const backlog = { ...rich(session("backlog", "agents", "idle", "Backlog title"), "Backlog activity"), bucket: "backlog" as const };
  const archived = { ...rich(session("archived", "agents", "stopped", "Archived title"), "Archived activity"), bucket: "archived" as const, bucketChangedAt: 1 };

  for (const width of [40, 60, 80, 120]) {
    const layout = renderSessions(buildRenderModel({ sessions: [parent, child, backlog, archived], selectedId: "parent", width, expandedProjectParentIds: new Set(["parent"]) }), darkTheme);
    const text = layout.lines.map(stripAnsi).join("\n");
    assert.match(text, /Parent activity/);
    assert.doesNotMatch(text, /Child activity|Backlog activity|Archived activity|#child-001|#backlog-001|#archived-001/);
    assert.match(text, /▌ +▾ ◐ Parent/);
    assert.match(text, /agents[\s\S]*[✓◉·]/);
    assert.match(text, /└─\s+○ worker/);
    assert.match(text, /   ○ \[agents\] Backlog/);
    assert.match(text, /- \[agents\] Archived/);
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }
});

test("adaptive list preserves selected height-neighbor windowing", () => {
  const sessions = Array.from({ length: 6 }, (_, index) => ({
    ...session(`s${index}`, "agents", "running", `Stored session ${index}`),
    workflow: { ...WORKFLOW, ticketId: `scan-${index}`, lens: { doing: `Activity ${index}` } },
  }));
  const layout = renderSessions(buildRenderModel({ sessions, selectedId: "s3", width: 120, height: 11 }));
  const text = layout.lines.map(stripAnsi).join("\n");
  assert.equal(layout.listWidth, 50);
  assert.match(text, /Stored session 3/);
  const roster = rosterRowsOf(layout).join("\n");
  assert.match(roster, /Stored session 2[\s\S]*Stored session 3[\s\S]*Stored session 4/);
  assert.equal(layout.rowTargets.filter((target) => target?.kind === "session" && target.id === "s3").length, 1);
  // Selection does not reserve a status line in the crowded roster; its card carries the activity.
  assert.equal(layout.rowTargets.filter((target) => target?.kind === "session-continuation" && target.id === "s3").length, 0);
  assert.match(cardRowsOf(layout).join("\n"), /Stored session 3[\s\S]*WHERE[\s\S]*DOING {4}Activity 3/);
  assert.equal(layout.lines.length, 11);

  const clipped = renderSessions(buildRenderModel({ sessions: [sessions[0]!], selectedId: "s0", width: 60, height: 8 }));
  assert.match(clipped.lines.map(stripAnsi).join("\n"), /Stored session 0/);
  assert.ok(clipped.rowTargets.filter((target) => target?.kind === "session-continuation" && target.id === "s0").length >= 2);

  const spare = renderSessions(buildRenderModel({ sessions: sessions.slice(0, 2), selectedId: "s0", width: 60, height: 12 }));
  const spareText = spare.lines.map(stripAnsi).join("\n");
  assert.match(spareText, /Stored session 1/);
  assert.doesNotMatch(spareText, /Activity 1/);
  const crossGroup = sessions.slice(0, 2).map((row, index) => ({ ...row, group: index ? "beta-project" : "alpha-project" }));
  const grouped = renderSessions(buildRenderModel({ sessions: crossGroup, selectedId: "s1", width: 60, height: 10 }));
  const groupedText = grouped.lines.map(stripAnsi).join("\n");
  assert.match(groupedText, /Stored session 1 {2}beta-project/);
});

test("attention newer than acknowledgement remains visible until read", () => {
  for (const status of ["waiting", "idle"] as const) {
    for (const acknowledgedAt of [undefined, 99, 100, 101]) {
      const row: RuntimeSession = {
        ...session("question", "default", status),
        acknowledgedAt,
        context: { version: 1, updatedAt: 100, attention: { kind: "question", text: "Choose the rollout" } },
      };
      const rendered = modelRows(buildRenderModel({ sessions: [row], width: 120 }))[0]!;
      const unread = acknowledgedAt === undefined || acknowledgedAt < 100;
      assert.equal(rendered.cockpitTier, unread ? "needs-you" : "quiet");
      assert.equal(rendered.needsAttention, unread);
      assert.equal(rendered.attention?.kind, unread ? "question" : undefined);
    }
  }
});

test("generic attention is gated to waiting/idle and stays searchable on its own subagent", () => {
  const attention = (kind: "ready" | "question" | "blocked", text: string) => ({ version: 1 as const, updatedAt: 2, attention: { kind, text } });
  const sessions = [
    { ...session("ready", "agents", "waiting"), workflow: WORKFLOW, context: attention("ready", "Ready for review") },
    { ...session("question", "agents", "idle"), workflow: WORKFLOW, context: attention("question", "Choose rollout order") },
    { ...session("running", "agents", "running"), workflow: WORKFLOW, context: attention("ready", "Must stay hidden") },
    { ...session("stopped", "agents", "stopped"), workflow: WORKFLOW, context: attention("blocked", "Must stay hidden") },
  ];
  const model = buildRenderModel({ sessions, grouping: "stage", width: 80 });
  const rows = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));
  assert.equal(rows.find((row) => row.id === "ready")?.attention?.kind, "ready");
  assert.equal(rows.find((row) => row.id === "question")?.attention?.kind, "question");
  assert.equal(rows.find((row) => row.id === "running")?.attention, undefined);
  assert.equal(rows.find((row) => row.id === "stopped")?.attention, undefined);
  const output = renderSessions(model, darkTheme).lines.map(stripAnsi).join("\n");
  assert.match(output, /⚑ \[agents\] ready/);
  assert.match(output, /\? \[agents\] question/);
  assert.doesNotMatch(output, /⚑ (?:● )?\[agents\] running|! (?:- )?\[agents\] stopped/);

  const projectCompact = renderSessions(buildRenderModel({ sessions, grouping: "project", width: 80 }), darkTheme).lines.map(stripAnsi).join("\n");
  assert.match(projectCompact, /⚑ Ready for review +EX\s+ready · agents/);
  assert.match(projectCompact, /\? Choose rollout order +EX\s+▌ +question · agents/);
  assert.doesNotMatch(projectCompact, /Must stay hidden/);

  const parent = { ...session("parent", "agents", "waiting"), workflow: WORKFLOW };
  const child = { ...session("child", "agents", "waiting"), kind: "subagent" as const, parentId: "parent", agentName: "worker", context: attention("blocked", "Needs sandbox access") };
  const filtered = buildRenderModel({ sessions: [parent, child], filter: "sandbox", grouping: "stage", width: 80 });
  const filteredRows = filtered.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));
  assert.equal(filteredRows.find((row) => row.id === "parent")?.attention, undefined);
  assert.equal(filteredRows.find((row) => row.id === "child")?.attention?.text, "Needs sandbox access");
});

test("workflowless Active board keeps generic attention and distinct empty states", () => {
  const workflowless = { ...session("plain", "default", "idle"), context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose API version" } } };
  const plain = buildRenderModel({ sessions: [workflowless], grouping: "stage", width: 60 });
  assert.equal(plain.noBoardSessions, false);
  assert.deepEqual(plain.sections.map((section) => section.key), ["other-active"]);
  assert.match(renderSessions(plain).lines.map(stripAnsi).join("\n"), /WORKFLOW\s+1 active session · 1 needs you[\s\S]*OTHER ACTIVE[\s\S]*\? \[defau…\] plain/);

  const sessions = [{ ...session("backlog", "default", "idle"), bucket: "backlog" as const, workflow: WORKFLOW }];
  const empty = buildRenderModel({ sessions, grouping: "stage", width: 60 });
  assert.equal(empty.noBoardSessions, true);
  assert.match(renderSessions(empty).lines.map(stripAnsi).join("\n"), /No Active sessions[\s\S]*S  return to project view/);
  const filtered = buildRenderModel({ sessions, grouping: "stage", width: 60, filter: "backlog" });
  assert.equal(filtered.noMatches, true);
  assert.match(renderSessions(filtered).lines.map(stripAnsi).join("\n"), /No sessions match\./);
});

test("filter matches generic context and deterministic producer plan", () => {
  const context = buildRenderModel({
    sessions: [{ ...session("a", "default", "idle", "api"), context: { version: 1 as const, updatedAt: 2, ticket: { id: "context-001", description: "Implement generic context filtering" } } }, session("b", "default", "idle", "docs")],
    width: 100, filter: "generic context",
  });
  assert.equal(modelRows(context)[0]?.id, "a");
  const plan = buildRenderModel({
    sessions: [{ ...session("a", "default", "idle", "api"), workflow: { ...WORKFLOW, lens: { doing: "Check narrow widths", stages: [{ label: "Render cards", state: "active" as const }] } } }, session("b", "default", "idle", "docs")],
    width: 100, filter: "narrow",
  });
  assert.equal(modelRows(plan)[0]?.id, "a");
  // A lens published without a workflow position is searched the same way.
  const lensOnly = buildRenderModel({
    sessions: [{ ...session("a", "default", "idle", "api"), lens: { stages: [{ label: "Render cards", state: "active" as const }] } }, session("b", "default", "idle", "docs")],
    width: 100, filter: "render cards",
  });
  assert.deepEqual(modelRows(lensOnly).map((row) => row.id), ["a"]);
});

test("action workspace keeps only positive decision content across responsive widths", () => {
  const now = 120_000;
  const parent = {
    ...session("parent", "Release", "waiting", "Release decision"),
    context: {
      version: 1 as const,
      updatedAt: now - 12_000,
      ticket: { id: "release-019", subtitle: "Package the macOS release", description: "Ship once notarization and installer smoke checks pass." },
      attention: { kind: "question" as const, text: "Approve the package rollout?" },
    },
    workflow: { ...WORKFLOW, ticketId: "release-019" },
  };
  const child = { ...session("child", "Release", "running", "designer"), kind: "subagent" as const, parentId: "parent", agentName: "frontend-designer", taskPreview: "Review cockpit geometry" };

  for (const width of [40, 60, 100, 120, 160]) {
    const model = workspaceModel({ sessions: [parent, child], selectedId: "parent", width, now, workspaceEvidenceVisible: true });
    const layout = renderSessions(model, darkTheme);
    const text = cardRowsOf(layout).join("\n");
    // At 40 columns the request wraps after its first words, so the check names only those.
    const positions = ["Approve the package", "Package the macOS release", "Execute · step 2 of 5", "LIVE DETAILS", "Enter Open"].map((label) => text.indexOf(label));
    assert.match(text.replace(/\s+▌?\s*/gu, " "), /Approve the package rollout\?/, `${width}: the whole request`);
    assert.ok(positions.every((position) => position >= 0), `${width}: ${positions.join(",")}`);
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, `${width}: content order`);
    assert.doesNotMatch(text, /SELECTED SESSION|RECOMMENDED NEXT|bounded producer|producer context|\bSTATE\b|running · ACTIVE|no explicit request|no subagents/i);
    assert.doesNotMatch(text, /Ship once notarization/, `${width}: description must not trail a complete subtitle`);
    // A card under 60 cells, below 100 columns or beside the 50-cell list at 100, shortens its keys.
    if (width >= 60 && width !== 100) assert.match(text, /i Details/);
    assert.match(text, /: (All )?[Aa]ctions/);
    assert.ok(layout.cardCommandHits.length >= (width >= 60 ? 3 : 1));
    for (const line of layout.lines) assert.ok(visibleWidth(line) <= width, `${width}: ${line}`);
  }

  const descriptionOnly = {
    ...parent,
    context: { ...parent.context, ticket: { id: "release-019", description: "Ship after installer smoke checks pass." } },
  };
  const fallbackText = renderSessions(workspaceModel({ sessions: [descriptionOnly], selectedId: "parent", width: 160, now })).lines.map(stripAnsi).join("\n");
  assert.match(fallbackText, /Ship after installer smoke checks pass\./);
});

test("workspace evidence preserves workflow provenance without duplicating Explain status", () => {
  const selected = {
    ...session("api", "default", "error", "api"),
    error: "build failed",
    workflow: WORKFLOW,
    statusEvidence: {
      observedAt: 20_000,
      reason: "heartbeat-error" as const,
      tmux: { state: "present" as const },
      heartbeat: { freshness: "fresh" as const, state: "error" as const, updatedAt: 19_000 },
      acknowledgement: { state: "not-applicable" as const },
      workflow: { source: "retained" as const, activeIndex: 1, stepCount: 5, stepLabel: "Execute" },
    },
  };
  const text = renderSessions(workspaceModel({ sessions: [selected], selectedId: "api", width: 160, now: 20_000, workspaceEvidenceVisible: true })).lines.map(stripAnsi).join("\n");
  assert.equal(text.match(/i Details/g)?.length, 1);
  assert.match(text, /flow\s+· step 2\/5 · Execute ·[\s\S]*retained from[\s\S]*last fresh heartbeat/);
  assert.doesNotMatch(text, /running; owner is running/);
});

test("render projection carries outcome and evidence without replacing identity", () => {
  const row: RuntimeSession = {
    ...session("api", "default", "waiting", "Workflow Models"), piSessionId: "models-pi",
    context: { version: 1, updatedAt: 20_000, attention: { requestId: "r1", kind: "ready", title: "Post writers updated to GPT-6.3 Astra", text: "Full handoff", artifact: "config/models.py" } },
  };
  const rendered = modelRows(buildRenderModel({ sessions: [row], width: 120, now: 30_000 }))[0]!;
  assert.equal(rendered.title, "Workflow Models");
  assert.equal(rendered.attention?.title, "Post writers updated to GPT-6.3 Astra");
  assert.deepEqual(rendered.evidence && { kind: rendered.evidence.kind, label: rendered.evidence.label }, { kind: "file", label: "config/models.py" });
});

test("attention-only context shows the request without provenance narration", () => {
  const now = 30_000;
  const selected = {
    ...session("api", "default", "waiting", "api"),
    context: { version: 1 as const, updatedAt: 20_000, attention: { kind: "question" as const, text: "Choose the rollout" } },
  };
  const text = renderSessions(workspaceModel({ sessions: [selected], selectedId: "api", width: 160, now })).lines.map(stripAnsi).join("\n");
  assert.match(text, /▌ +\? Choose the rollout/);
  assert.match(text, /ASK {6}Choose the rollout/);
  assert.doesNotMatch(text, /producer|CONTEXT|no explicit request|RECOMMENDED/);
});

test("handoff workspace shows recommendation and evidence rows only when present", () => {
  const now = 30_000;
  const artifact = "/Users/someone/Code/agents/pi-agent-hub/agent-work/tickets/cockpit-014/validation.md";
  const selected = {
    ...session("api", "default", "idle", "api"),
    context: { version: 1 as const, updatedAt: 20_000, attention: { requestId: "r1", kind: "ready" as const, text: "Send form supports Steer", recommendation: "Commit, then reload idle sessions", artifact } },
  };
  const lines = cardRowsOf(renderSessions(workspaceModel({ sessions: [selected], selectedId: "api", width: 160, now })));
  const request = lines.findIndex((line) => /^ +RDY {6}Send form supports Steer/.test(line));
  assert.ok(request >= 0, lines.join("\n"));
  assert.match(lines[request + 1] ?? "", /→ Commit, then reload idle sessions/);
  assert.match(lines[request + 2] ?? "", /▤ \/Users\/someone\/Code\/agents\/pi-agent-hub\/agent-work\/tickets\/cockpit-014\/validation\.md/);

  const plain = { ...selected, context: { ...selected.context, attention: { kind: "ready" as const, text: "Send form supports Steer" } } };
  const plainText = renderSessions(workspaceModel({ sessions: [plain], selectedId: "api", width: 160, now })).lines.map(stripAnsi).join("\n");
  assert.doesNotMatch(plainText, /→ |▤ /);
});

test("subagent workspace folds task and owner into the shared hierarchy", () => {
  const owner = { ...session("owner", "agents", "idle", "Owner session"), workflow: WORKFLOW };
  const child = { ...session("child", "agents", "idle", "worker"), kind: "subagent" as const, parentId: "owner", agentName: "worker", taskPreview: "Inspect the API boundary" };
  const layout = renderSessions(workspaceModel({ sessions: [owner, child], selectedId: "child", width: 160, expandedProjectParentIds: new Set(["owner"]) }));
  const text = layout.lines.map(stripAnsi).join("\n");
  assert.match(text, /Inspect the API boundary/);
  assert.match(text, /subagent of Owner session/);
  assert.match(text, /Execute · step 2 of 5/);
  assert.doesNotMatch(text, /CONTEXT|TREE|Let the owner coordinate|idle · NEEDS YOU/);
  // A child running its own workflow names its own step, not its owner's.
  const runner = { ...child, workflow: { ...WORKFLOW, activeIndex: 2 } };
  const own = renderSessions(workspaceModel({ sessions: [owner, runner], selectedId: "child", width: 160, expandedProjectParentIds: new Set(["owner"]) })).lines.map(stripAnsi).join("\n");
  assert.match(own, /step 3 of 5/);
  assert.doesNotMatch(own, /step 2 of 5/);
});

test("workspace height pruning preserves primary action and requested evidence targets", () => {
  const selected = session("api", "default", "idle", "api");
  for (const height of [8, 12, 18]) {
    const layout = renderSessions(workspaceModel({ sessions: [selected], selectedId: "api", width: 60, height, workspaceEvidenceVisible: true, grouping: "stage" }));
    assert.equal(layout.lines.length, height);
    const text = layout.lines.map(stripAnsi).join("\n");
    assert.match(text, /▌ Open in Pi\s+Enter/);
    assert.match(text, /live evidence unavailable/);
    assert.doesNotMatch(text, /no explicit request|next[: ·]|running · ACTIVE/);
    assert.equal(layout.lines.length, layout.workspaceRowTargets.length);
    for (const [index, target] of layout.workspaceRowTargets.entries()) {
      if (target) assert.match(stripAnsi(layout.lines[index] ?? ""), /Open|Reply|Archive|[Dd]etails|All actions/);
    }
  }
});

test("workspace compaction fills spare rows with requested evidence", () => {
  const selected = {
    ...session("api", "default", "idle", "api"),
    statusEvidence: {
      observedAt: 20_000,
      reason: "heartbeat-read" as const,
      tmux: { state: "present" as const },
      heartbeat: { freshness: "fresh" as const, state: "waiting" as const, updatedAt: 19_000 },
      acknowledgement: { state: "read" as const },
      workflow: { source: "absent" as const },
    },
  };
  const text = renderSessions(workspaceModel({ sessions: [selected], selectedId: "api", width: 60, height: 14, now: 20_000, workspaceEvidenceVisible: true })).lines.map(stripAnsi).join("\n");
  assert.match(text, /tmux\s+✓ session present/);
  assert.match(text, /beat\s+✓ fresh/);
});

test("generic context and producer attention define canonical parent hierarchy", () => {
  const named = {
    ...session("named", "agents", "waiting", "Canonical Name"),
    workflow: {
      ...WORKFLOW,
      ticketId: "metadata-redesign-001",
      activity: { id: "critic-review", label: "Reviewing implementation", pass: 2 },
    },
    context: {
      version: 1 as const,
      updatedAt: 2,
      ticket: { id: "metadata-redesign-001", subtitle: "Simplify session context", description: "Use one generic contract across the dashboard." },
      attention: { kind: "question" as const, text: "Choose the rollout order" },
    },
  };
  const model = workspaceModel({ sessions: [named], selectedId: "named", width: 160, grouping: "project", now: 2 });
  const output = stripAnsi(renderSessions(model, darkTheme).lines.join("\n"));
  assert.match(output, /Canonical Name/);
  assert.match(output, /#metadata-redesign-001 · Canonical Name/);
  assert.match(output, /Simplify session context/);
  // While the agent waits on the question, its activity label would only restate the wait.
  assert.doesNotMatch(output, /Reviewing implementation/);
  assert.doesNotMatch(output, /ticket:/);
  assert.doesNotMatch(output, /Use one generic[\s\S]*contract/);
  assert.match(output, /▌ +\? Choose the rollout order/);
  assert.match(output, /ASK {6}Choose the rollout order/);
  assert.doesNotMatch(output, /CONTEXT|bounded producer|producer context/);
});

test("activity-free alternate producer workflows show the lens count as the board bar", () => {
  const neutral = {
    ...session("neutral", "agents", "idle", "Neutral workflow"),
    workflow: {
      steps: [{ id: "draft", short: "DR", label: "Draft" }, { id: "ship", short: "SH", label: "Ship" }],
      activeIndex: 1,
      lens: { progress: { completed: 3, total: 4 } },
      updatedAt: 2,
    },
  };
  const output = stripAnsi(renderSessions(buildRenderModel({ sessions: [neutral], selectedId: "neutral", grouping: "stage", width: 100 }), darkTheme).lines.join("\n"));
  assert.match(output, /■■■■■■□□ 3\/4/);
  const fallback = stripAnsi(renderSessions(buildRenderModel({ sessions: [neutral], selectedId: "neutral", grouping: "stage", width: 60 }), darkTheme).lines.join("\n"));
  assert.doesNotMatch(fallback, /■|□|3\/4/);
});

test("ticket mismatch suppresses generic subtitle and activity-free workflow shows lens progress", () => {
  const named = {
    ...session("named", "agents", "idle", "Canonical Name"),
    workflow: { ...WORKFLOW, ticketId: "runtime-001", lens: { progress: { completed: 5, total: 8 } } },
    context: { version: 1 as const, updatedAt: 2, ticket: { id: "other-001", subtitle: "Must not combine" } },
  };
  const model = buildRenderModel({ sessions: [named], selectedId: "named", grouping: "stage", width: 100 });
  const output = stripAnsi(renderSessions(model, darkTheme).lines.join("\n"));
  assert.match(output, /#runtime-001/);
  assert.doesNotMatch(output, /Must not combine/);
  assert.match(output, /■■■■■□□□ 5\/8/);
});
test("adaptive cockpit uses full parents, micro children, and single lifecycle rows", () => {
  const parent = {
    ...session("parent", "agents", "waiting", "Release decision"),
    workflow: { ...WORKFLOW, ticketId: "cockpit-008" },
    context: { version: 1 as const, updatedAt: 2, ticket: { id: "cockpit-008", subtitle: "Unify the adaptive cockpit" }, attention: { kind: "question" as const, text: "Use the approved card hierarchy?" } },
  };
  const child = { ...session("child", "agents", "running", "worker"), kind: "subagent" as const, parentId: "parent", agentName: "frontend-designer", taskPreview: "Review cockpit hierarchy geometry", workflow: WORKFLOW };
  const backlog = { ...session("backlog", "experiments", "idle", "Theme spike"), bucket: "backlog" as const, workflow: WORKFLOW };
  const archived = { ...session("archived", "docs", "stopped", "Old notes"), bucket: "archived" as const, bucketChangedAt: 1, workflow: WORKFLOW };
  const model = buildRenderModel({ sessions: [parent, child, backlog, archived], selectedId: "parent", width: 100, expandedProjectParentIds: new Set(["parent"]) });
  const layout = renderSessions(model, darkTheme);
  const text = stripAnsi(layout.lines.join("\n"));
  const roster = rosterRowsOf(layout).join("\n");
  const card = cardRowsOf(layout).join("\n");

  assert.match(roster, /▌ +▾ \? Use the approved card hierarchy\? ↳1/);
  assert.match(roster, /▌ +Release decision · agents/);
  assert.match(card, /ASK {6}Use the approved card hierarchy\?/);
  assert.doesNotMatch(text, /#cockpit-008/);
  // The roster module and the side pane card each name the group once.
  assert.equal(roster.match(/agents/g)?.length, 1);
  assert.equal(card.match(/agents/g)?.length, 1);
  // A micro row names its own workflow step, but never the group.
  assert.match(roster, /└─ ● frontend-designer {2}EX Review/);
  assert.doesNotMatch(roster, /frontend-designer.*agents/);
  // Lifecycle rows stay single-line; beside the pane the Backlog title truncates before its tail.
  assert.equal(text.split("\n").filter((line) => /Theme sp(?:ike|…)/.test(line)).length, 1);
  assert.equal(text.split("\n").filter((line) => line.includes("Old notes")).length, 1);
});

test("tier navigation projection retains zero tiers independently of header fitting", () => {
  const needs = { ...session("needs", "docs", "waiting", "Needs answer"), context: { version: 1 as const, updatedAt: 2, attention: { kind: "question" as const, text: "Choose" } } };
  const active = session("active", "default", "running", "Active work");
  const model = buildRenderModel({ sessions: [needs, active], selectedId: "active", width: 100 });
  assert.deepEqual(model.cockpitNavigation.map((entry) => [entry.tier, entry.ownerCount, entry.selected]), [
    ["needs-you", 1, false], ["health", 0, false], ["new", 0, false], ["active", 1, true], ["quiet", 0, false], ["archived", 0, false],
  ]);
  for (const width of [40, 59, 60, 99, 100, 119, 120, 159, 160]) {
    const responsive = renderSessions(buildRenderModel({ sessions: [needs, active], selectedId: "active", width }), darkTheme);
    assert.equal(responsive.listStartX, 1);
    for (const line of responsive.lines) assert.equal(visibleWidth(line), width, `width ${width}: ${line}`);
    assert.deepEqual(responsive.tierChips.map(chip => chip.tier).filter(tier => tier === "health" || tier === "quiet" || tier === "archived"), []);
  }
});

test("tier navigation stays composed for filtered no-match and standalone subagent owners", () => {
  const parent = session("parent", "default", "idle", "Parent");
  const orphan = { ...session("orphan", "default", "running", "Orphan"), kind: "subagent" as const, parentId: "missing", agentName: "scout", taskPreview: "Inspect orphan handling" };
  const orphanModel = buildRenderModel({ sessions: [parent, orphan], selectedId: "parent", width: 100 });
  const active = orphanModel.cockpitNavigation.find((entry) => entry.tier === "active");
  assert.equal(active?.ownerCount, 1);
  assert.equal(active?.firstOwnerId, "orphan");

  const filtered = buildRenderModel({ sessions: [parent, orphan], selectedId: "parent", width: 100, filter: "no-such-session" });
  assert.equal(filtered.noMatches, true);
  assert.deepEqual(filtered.cockpitNavigation.map((entry) => entry.ownerCount), [0, 0, 0, 0, 0, 0]);
  const layout = renderSessions(filtered, darkTheme);
  const text = stripAnsi(layout.lines.join("\n"));
  assert.deepEqual(layout.tierChips, []);
  assert.match(text, /FLEET/);
  assert.match(text, /No sessions match\./);
});

test("lens progress rides the WHERE line and adds no row", () => {
  const lensed = { ...session("plan", "hub", "running", "Plan progress"), workflow: { ...WORKFLOW, lens: { progress: { completed: 7, total: 12 } } } };
  for (const width of [60, 100, 120, 160]) {
    const layout = renderSessions(buildRenderModel({ sessions: [lensed], selectedId: lensed.id, width }));
    const baseline = renderSessions(buildRenderModel({ sessions: [{ ...lensed, workflow: WORKFLOW }], selectedId: lensed.id, width }));
    const text = stripAnsi(layout.lines.join("\n"));
    assert.match(text, /WHERE {4}.*▰{5}▱{3} 7\/12/, `${width}`);
    // The meter shares the WHERE line, so the module keeps its height.
    assert.equal(layout.lines.length, baseline.lines.length);
    assert.doesNotMatch(text, /■|□/);
    assert.doesNotMatch(stripAnsi(baseline.lines.join("\n")), /7\/12/);
  }
});

const PHASE_NODES = [
  { label: "Types", state: "done" as const, progress: { completed: 4, total: 4 } },
  { label: "Search results", state: "active" as const, progress: { completed: 3, total: 5 } },
  { label: "Docs", state: "pending" as const, progress: { completed: 0, total: 3 } },
  { label: "accept", state: "pending" as const, progress: { completed: 0, total: 2 }, gate: true as const },
];
const PHASE_LENS = { doing: "Validate keyboard selection and confirm that the selected session keeps its identity", stages: PHASE_NODES, progress: { completed: 7, total: 12, unit: "tasks" } };

test("the board workspace shows the step's nodes, the task count and what the agent is doing", () => {
  const row = { ...session("plan", "hub", "running", "Plan progress"), workflow: { ...FOCUSED_WORKFLOW, lens: PHASE_LENS } };
  for (const width of [40, 60, 100, 120, 160]) {
    const layout = renderSessions(workspaceModel({ sessions: [row], selectedId: row.id, width, height: 45, grouping: "stage" }));
    const text = stripAnsi(layout.lines.join("\n"));
    // The workspace's own workflow line names the step, so the nodes carry no label.
    assert.match(text, width >= 60 ? /✓ Types {2}◉ Search results 3\/5 {2}· Docs {2}◇ accept 0\/2/ : /✓ Types {2}◉ Search results 3\/5 · ◇ 0\/2/);
    assert.doesNotMatch(text, /EXECUTE {2}✓/);
    assert.match(text, /■■■■■□□□ 7\/12 tasks/);
    assert.match(text, /Validate keyboard/);
    assert.doesNotMatch(text, /Phase 2\/4|Next unchecked|Currently working/);
    for (const line of layout.lines) assert.equal(visibleWidth(line), width);
    for (const [index, target] of layout.workspaceRowTargets.entries()) {
      if (target) assert.doesNotMatch(stripAnsi(layout.lines[index]), /Search results|7\/12 tasks|Validate keyboard/);
    }
  }
  for (const workflow of [WORKFLOW, { ...WORKFLOW, lens: { progress: { completed: 0, total: 0 } } }]) {
    const text = stripAnsi(renderSessions(workspaceModel({ sessions: [{ ...row, workflow }], selectedId: row.id, width: 60, grouping: "stage" })).lines.join("\n"));
    assert.doesNotMatch(text, /Search results|■|□|0\/0/);
  }
  const compact = renderSessions(workspaceModel({ sessions: [row], selectedId: row.id, width: 60, height: 10 }));
  assert.match(stripAnsi(compact.lines.join("\n")), /Plan progress/);
  assert.ok(compact.cardCommandHits.some(hit => hit.commandId.includes("open")));
});

test("board cards show the step's nodes beside the task bar and hide both below 100 columns", () => {
  const row = { ...session("plan", "hub", "running", "Plan progress"), workflow: { ...WORKFLOW, lens: PHASE_LENS } };
  const layout = renderSessions(buildRenderModel({ sessions: [row], selectedId: row.id, grouping: "stage", width: 100 }));
  const text = layout.lines.map(stripAnsi).join("\n");
  // The lane already names the step, so the card draws the nodes without a label.
  assert.match(text, /✓ Types {2}◉ Search results 3\/5 {2}· Docs {2}◇ accept 0\/2 · ■■■■■□□□ 7\/12 tasks/);
  assert.doesNotMatch(text, /EXECUTE {2}✓|Phase 2/);
  const narrow = renderSessions(buildRenderModel({ sessions: [row], grouping: "stage", width: 60 }));
  assert.doesNotMatch(stripAnsi(narrow.lines.join("\n")), /Search results|■|□/);
});

test("a board card without nodes shows the activity plus an eight-cell square progress bar", () => {
  const row = {
    ...session("release", "release", "running", "Release checks"),
    workflow: {
      ...WORKFLOW,
      ticketId: "release-008",
      activity: { id: "verify", label: "Verify package" },
      lens: { progress: { completed: 3, total: 4 } },
    },
  };
  const wide = stripAnsi(renderSessions(buildRenderModel({ sessions: [row], grouping: "stage", width: 100 }), darkTheme).lines.join("\n"));
  assert.match(wide, /Verify package.*■■■■■■□□ 3\/4/);
  const longActivity = { ...row, workflow: { ...row.workflow, activity: { id: "long", label: "Verify a very long package compatibility matrix before release" } } };
  const longText = stripAnsi(renderSessions(buildRenderModel({ sessions: [longActivity], grouping: "stage", width: 100 }), darkTheme).lines.join("\n"));
  assert.match(longText, /Verify a very long.*■■■■■■□□ 3\/4/);
  const narrow = stripAnsi(renderSessions(buildRenderModel({ sessions: [row], grouping: "stage", width: 60 }), darkTheme).lines.join("\n"));
  assert.doesNotMatch(narrow, /Verify package|■|□|release-008/);

  const progressOnly = { ...row, workflow: { ...row.workflow, activity: undefined, lens: { progress: { completed: 1, total: 3 } } } };
  const progressText = stripAnsi(renderSessions(buildRenderModel({ sessions: [progressOnly], grouping: "stage", width: 100 }), darkTheme).lines.join("\n"));
  assert.match(progressText, /■■■□□□□□ 1\/3/);

  const noTotal = { ...row, workflow: { ...row.workflow, activity: undefined, lens: { progress: { completed: 0, total: 0 } } } };
  const noTotalText = stripAnsi(renderSessions(buildRenderModel({ sessions: [noTotal], grouping: "stage", width: 100 }), darkTheme).lines.join("\n"));
  assert.doesNotMatch(noTotalText, /■|□|0\/0/);
});

test("Execute board cards keep the nodes and task count width-safe", () => {
  for (const width of [160, 100, 80]) {
    const row = { ...session("parity", "hub", "running", "Execute parity"), workflow: { ...WORKFLOW, lens: PHASE_LENS } };
    const model = buildRenderModel({ sessions: [row], grouping: "stage", width, height: 40, now: 10 });
    assert.equal(model.sections[0]?.key, "execute");
    const layout = renderSessions(model);
    const text = layout.lines.map(stripAnsi).join("\n");
    assert.ok(layout.lines.every(line => visibleWidth(line) <= width), text);
    assert.match(text, /Execute parity/);
    if (width >= 100) {
      assert.match(text, /◉ Search results 3\/5/);
      assert.match(text, /■■■■■□□□ 7\/12/);
    } else assert.doesNotMatch(text, /Search results|■|□/);
  }
});

test("needsYouOwners lists explicit owner requests in dashboard order and otherRequestCounts excludes self", () => {
  const request = (requestId: string) => ({ version: 1 as const, updatedAt: 2, attention: { requestId, kind: "question" as const, text: "Choose" } });
  const tmux = (state: "present" | "missing") => ({ statusEvidence: {
    observedAt: 1, reason: "heartbeat-missing" as const, tmux: { state }, heartbeat: { freshness: "missing" as const },
    acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const },
  } });
  const sessions: RuntimeSession[] = [
    { ...session("older", "g", "waiting"), lastActivityAt: 10, context: request("older"), ...tmux("present") },
    { ...session("newer", "g", "waiting"), lastActivityAt: 20, context: request("newer"), ...tmux("present") },
    { ...session("running", "g", "running"), context: request("running"), ...tmux("present") },
    { ...session("plain", "g", "idle"), ...tmux("present") },
    { ...session("child", "g", "waiting"), kind: "subagent", parentId: "plain", context: request("child"), ...tmux("present") },
    { ...session("crashed", "g", "error"), ...tmux("missing") },
    { ...session("unobserved", "g", "idle") },
    { ...session("archived", "g", "waiting"), bucket: "archived", bucketChangedAt: 1, context: request("archived"), ...tmux("present") },
  ];

  assert.deepEqual(needsYouOwners(sessions).map((row) => row.id), ["newer", "older"]);
  assert.deepEqual(otherRequestCounts(sessions), new Map([
    ["pi-agent-hub-older", 1],
    ["pi-agent-hub-newer", 1],
    ["pi-agent-hub-running", 2],
    ["pi-agent-hub-plain", 2],
    ["pi-agent-hub-archived", 2],
  ]));
});

test("NEEDS YOU puts questions and blockers before ready handoffs and keeps each owner tree together", () => {
  const ask = (kind: "ready" | "question" | "blocked", requestId: string) => ({ version: 1 as const, updatedAt: 2, attention: { requestId, kind, text: requestId } });
  const sessions: RuntimeSession[] = [
    { ...session("ready-new", "g", "waiting"), lastActivityAt: 40, context: ask("ready", "ready-new") },
    { ...session("ready-child", "g", "waiting"), kind: "subagent", parentId: "ready-new", lastActivityAt: 50, context: ask("question", "ready-child") },
    { ...session("question", "g", "waiting"), lastActivityAt: 30, context: ask("question", "question") },
    { ...session("ready-old", "g", "waiting"), lastActivityAt: 20, context: ask("ready", "ready-old") },
    { ...session("blocked", "g", "waiting"), lastActivityAt: 10, context: ask("blocked", "blocked") },
    { ...session("run-b", "g", "running"), lastActivityAt: 5 },
    { ...session("run-a", "g", "running"), lastActivityAt: 6 },
  ];
  const projection = buildDashboardProjection({ sessions, expandedProjectParentIds: new Set(["ready-new"]) });
  assert.deepEqual(projection.visible.map((row) => row.id), ["question", "blocked", "ready-new", "ready-child", "ready-old", "run-a", "run-b"]);
  assert.deepEqual(needsYouOwners(sessions).map((row) => row.id), ["question", "blocked", "ready-new", "ready-old"]);
  const repo = buildDashboardProjection({ sessions: sessions.map((row) => ({ ...row, cwd: "/tmp/app" })), fleetGrouping: "repo" });
  assert.deepEqual(repo.visible.map((row) => row.id).slice(0, 4), ["question", "blocked", "ready-new", "ready-old"]);
});

test("only the selected running row animates with the render clock; rows retain running time", () => {
  const now = 10 * 60_000;
  const sessions: RuntimeSession[] = [
    { ...session("long", "default", "running", "Long task"), lastActivityAt: now - 3 * 60_000 },
    { ...session("fresh", "default", "starting", "Fresh task"), lastActivityAt: now - 20_000 },
    { ...session("wait", "default", "waiting", "Waiting task"), lastActivityAt: now - 5 * 60_000 },
  ];
  const symbols = (at?: number) => Object.fromEntries(buildRenderModel({ sessions, selectedId: "long", width: 120, now: at }).sections
    .flatMap((section) => section.groups.flatMap((group) => group.sessions)).map((row) => [row.id, row.symbol]));
  assert.deepEqual(symbols(now), { long: "⠋", fresh: "●", wait: "◐" });
  assert.deepEqual(symbols(now + 250), { long: "⠙", fresh: "●", wait: "◐" });
  assert.deepEqual(symbols(), { long: "●", fresh: "●", wait: "◐" });

  for (const grouping of ["project", "stage"] as const) {
    const lines = renderSessions(buildRenderModel({ sessions, width: 160, now, grouping }), darkTheme).lines.map(stripAnsi);
    const owner = (title: string) => lines.slice(lines.findIndex((line) => line.includes(title)), lines.findIndex((line) => line.includes(title)) + 2).join("\n");
    assert.match(owner("Long task"), /3m/, grouping);
    // A running row's spinner already says "now".
    assert.doesNotMatch(owner("Fresh task"), /\bnow\b/);
    assert.match(owner("Waiting task"), /5m/, grouping);
    assert.equal(new Set(lines.map((line) => visibleWidth(line))).size, 1, grouping);
  }
});

test("unopened Active parents show a new badge after the title outside the NEW heading", () => {
  const now = 1_000_000;
  const fresh = { ...session("fresh", "default", "running", "fresh-title"), createdAt: now - 3_600_000, unopened: true as const };
  const opened = { ...session("old", "default", "running", "old-title"), createdAt: now - 1_000 };
  const child = { ...session("child", "default", "running"), unopened: true as const, kind: "subagent" as const, parentId: "fresh", agentName: "child-agent" };
  const backlog = { ...session("later", "default", "idle", "later-title"), unopened: true as const, bucket: "backlog" as const };
  const sessions = [fresh, opened, child, backlog];

  const rows = modelRows(buildRenderModel({ sessions, width: 120, now, fleetGrouping: "repo" }));
  assert.deepEqual(rows.filter((row) => row.unopened).map((row) => row.id), ["fresh"]);

  for (const options of [{ fleetGrouping: "repo" as const }, { grouping: "stage" as const }]) {
    const text = stripAnsi(renderSessions(buildRenderModel({ sessions, width: 120, now, ...options }), darkTheme).lines.join("\n"));
    // Running-descendant counts ride the title before the badge, as on the card's title row.
    assert.match(text, /fresh-title (?:↳1 )?new/);
    assert.doesNotMatch(text, /old-title (?:↳\d+ )?new/);
    assert.doesNotMatch(text, /later-title (?:↳\d+ )?new/);
  }
  assert.equal(modelRows(buildRenderModel({ sessions, width: 120 })).some((row) => row.unopened), false);
});

test("the new badge yields to the title on narrow rows", () => {
  const now = 1_000_000;
  const fresh = { ...session("fresh", "default", "running", "a-rather-long-session-title"), unopened: true as const };
  for (const width of [40, 60]) {
    const lines = renderSessions(buildRenderModel({ sessions: [fresh], width, now, fleetGrouping: "repo" }), darkTheme).lines;
    assert.equal(lines.every((line) => visibleWidth(line) <= width), true);
    const titleLine = stripAnsi(lines.join("\n")).split("\n").find((line) => line.includes("a-rather") && /[●⠋]/.test(line))!;
    assert.ok(titleLine, `title visible at ${width}`);
    assert.match(titleLine, /a-rather-long-ses\S{0,10} new/);
  }
});

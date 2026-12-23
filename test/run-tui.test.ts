import test from "node:test";
import assert from "node:assert/strict";
import { DASHBOARD_TUI_COMMAND, forkFromMessage, applyDashboardAction, attentionExternalMessage, buildNewFormContext, archiveDashboardSession, archivedSessionIds, newlyArchivedPins, createViewStateWriter, dashboardOwnsTmuxSession, deliverAttentionBatch, normalizeSessionsViewState, persistDashboardThemeSelection, processDashboardAction, liveChromeTargets, restartAllTargets, startDashboardActionLoop, syncAttentionCounts, clearAttentionCounts, terminalNotification } from "../src/app/run-tui.js";
import { completeReturnTrip, COCKPIT_RELEASE_CUE, dismissCoaching, normalizeCockpitOnboarding, releaseCueVisible, startReturnTrip } from "../src/tui/cockpit-onboarding.js";
import { createRegistryMutator } from "../src/app/refresh-loop.js";
import type { AttentionDeliveryEntry } from "../src/app/attention-delivery.js";
import type { TmuxClient } from "../src/core/tmux.js";
import type { ManagedSession } from "../src/core/types.js";
import { SessionsController } from "../src/app/controller.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { managedSession, overrideEnv, deferred } from "./helpers.js";

function session(id: string, cwd: string, group: string, additionalCwds?: string[]): ManagedSession {
  return managedSession(id, { cwd, group, ...(additionalCwds?.length ? { additionalCwds } : {}) });
}

function attention(sessionId: string, kind: AttentionDeliveryEntry["kind"] = "question"): AttentionDeliveryEntry {
  return {
    key: `${sessionId}\0req-${sessionId}`, sessionId, tmuxSession: `pi-agent-hub-${sessionId}`,
    requestId: `req-${sessionId}`, kind, text: `Choose ${sessionId} release`, title: sessionId.toUpperCase(),
    announcedAt: 100, expiresAt: 6_100,
  };
}

function client(name: string, sessionName: string, paneId: string): TmuxClient {
  return { name, tty: `/dev/${name}`, session: sessionName, paneId, flags: ["attached"] };
}

test("external attention delivery is owned only by the managed dashboard tmux session", async () => {
  let inspected = 0;
  assert.equal(await dashboardOwnsTmuxSession(undefined, async () => { inspected += 1; return "pi-agent-hub"; }), false);
  assert.equal(inspected, 0);
  assert.equal(await dashboardOwnsTmuxSession("set", async () => "shell"), false);
  assert.equal(await dashboardOwnsTmuxSession("set", async () => "pi-agent-hub"), true);
  assert.equal(await dashboardOwnsTmuxSession("set", async () => { throw new Error("tmux failed"); }), false);
});

test("attention external message is bounded to newest identity plus aggregate count", () => {
  assert.equal(attentionExternalMessage([attention("api")]), "? QUESTION · API · Choose api release");
  assert.equal(attentionExternalMessage([attention("api", "blocked"), attention("web")]), "! 2 NEW · API · Choose api release · +1 more");
  assert.equal(attentionExternalMessage([attention("api", "ready")]), "⚑ READY · API · Choose api release");
});

test("attention delivery sends per eligible client and conservatively gates BEL", async () => {
  const sent: string[] = [];
  let bells = 0;
  await deliverAttentionBatch([attention("api"), attention("web")], {
    dashboardSession: "pi-agent-hub-dashboard", dashboardPaneId: "%1", pins: [], bellEnabled: true,
    listClients: async () => [
      client("api", "pi-agent-hub-api", "%7"),
      client("hub", "pi-agent-hub-dashboard", "%1"),
      client("other", "shell", "%9"),
    ],
    display: async (target, message) => { sent.push(`${target}:${message}`); },
    ring: () => { bells += 1; },
  });
  assert.deepEqual(sent, [
    "api:? QUESTION · WEB · Choose web release",
    "other:? 2 NEW · API · Choose api release · +1 more",
  ]);
  assert.equal(bells, 0);
});

test("attention delivery isolates client failures and rings once when all locations are eligible", async () => {
  const sent: string[] = [];
  let bells = 0;
  await deliverAttentionBatch([attention("api")], {
    dashboardSession: "hub", pins: [], bellEnabled: true,
    listClients: async () => [client("broken", "shell", "%8"), client("good", "other", "%9")],
    display: async (target) => { if (target === "broken") throw new Error("gone"); sent.push(target); },
    ring: () => { bells += 1; },
  });
  assert.deepEqual(sent, ["good"]);
  assert.equal(bells, 1);

  await assert.doesNotReject(() => deliverAttentionBatch([attention("api")], {
    dashboardSession: "hub", pins: [], bellEnabled: true,
    listClients: async () => [client("good", "shell", "%9")],
    display: async () => {},
    ring: () => { throw new Error("terminal closed"); },
  }));

  await assert.doesNotReject(() => deliverAttentionBatch([attention("api")], {
    dashboardSession: "hub", pins: [], bellEnabled: true,
    listClients: async () => { throw new Error("no server"); },
    display: async () => { throw new Error("must not run"); },
    ring: () => { throw new Error("must not ring"); },
  }));
});

test("attention delivery raises one desktop notification per successful client delivery when enabled", async () => {
  const notified: string[] = [];
  let bells = 0;
  await deliverAttentionBatch([attention("api")], {
    dashboardSession: "hub", dashboardPaneId: "%1", pins: [], bellEnabled: true,
    listClients: async () => [client("watching", "pi-agent-hub-api", "%7"), client("broken", "shell", "%8"), client("good", "other", "%9")],
    display: async (target) => { if (target === "broken") throw new Error("gone"); },
    ring: () => { bells += 1; },
    notify: async (tty, message) => { notified.push(`${tty}:${message}`); if (tty === "/dev/good") throw new Error("tty closed"); },
  });
  assert.deepEqual(notified, ["/dev/good:? QUESTION · API · Choose api release"]);
  assert.equal(bells, 0);

  notified.length = 0;
  await deliverAttentionBatch([attention("api")], {
    dashboardSession: "hub", pins: [], bellEnabled: false,
    listClients: async () => [client("good", "other", "%9")],
    display: async () => {},
    ring: () => { bells += 1; },
  });
  assert.deepEqual(notified, []);
});

test("terminalNotification writes one sanitized OSC 9 sequence", () => {
  assert.equal(terminalNotification("? QUESTION · API\x1b]0;evil\x07 · ok\nnext"), "\x1b]9;? QUESTION · API · ok next\x07");
});

test("view state normalizes the JSON-safe lifecycle filter and cockpit collapse tiers", () => {
  assert.deepEqual(normalizeSessionsViewState({
    grouping: "stage",
    fleetGrouping: "repo",
    filter: { text: "release", lifecycle: ["archived", "backlog", "backlog", "future"] },
    density: "all-cards",
    collapsedSections: ["backlog", "health", "archived", "health"],
  }), {
    grouping: "stage",
    fleetGrouping: "repo",
    filter: { text: "release", lifecycle: ["backlog", "archived"] },
    collapsedSections: ["health", "archived"],
  });
  assert.deepEqual(normalizeSessionsViewState({ filter: "lifecycle:archived,backlog release" }), {
    grouping: "project",
    filter: { text: "release", lifecycle: ["backlog", "archived"] },
  });
  assert.deepEqual(normalizeSessionsViewState({ filter: { lifecycle: ["active"], status: "error", group: "my api" } }), {
    grouping: "project",
    filter: { lifecycle: ["active"], status: "error", group: "my api" },
  });
  assert.deepEqual(normalizeSessionsViewState({ filter: { lifecycle: ["active"], status: "future", group: 3 } }), {
    grouping: "project",
    filter: { lifecycle: ["active"] },
  });
  assert.deepEqual(normalizeSessionsViewState({ grouping: "unknown", fleetGrouping: "unknown", density: "compact" }), { grouping: "project" });
  assert.deepEqual(normalizeSessionsViewState({ fleetGrouping: "status" }), { grouping: "project" });
});

test("view state classifies only a missing empty dashboard as a new cohort", () => {
  assert.deepEqual(normalizeSessionsViewState(undefined, { emptyFleet: true }), {
    grouping: "project",
    cockpitOnboarding: { cohort: "new", phase: "learning" },
  });
  assert.deepEqual(normalizeSessionsViewState(undefined, { emptyFleet: false }), { grouping: "project" });
  assert.deepEqual(normalizeSessionsViewState({}, { emptyFleet: true }), { grouping: "project" });
});

test("view state normalizes bounded onboarding and release cue fields", () => {
  assert.deepEqual(normalizeSessionsViewState({
    grouping: "stage",
    cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "api", requestId: "req/1", ignored: true },
    dismissedReleaseCueId: COCKPIT_RELEASE_CUE.id,
  }), {
    grouping: "stage",
    cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "api" },
    dismissedReleaseCueId: COCKPIT_RELEASE_CUE.id,
  });
  assert.deepEqual(normalizeSessionsViewState({
    grouping: "project",
    cockpitOnboarding: { cohort: "new", phase: "awaiting-return", sessionId: "x".repeat(65) },
    dismissedReleaseCueId: 42,
  }), { grouping: "project" });
});

test("cockpit onboarding transitions retain one opened session and one cue id", () => {
  const learning = normalizeCockpitOnboarding({ cohort: "new", phase: "learning" });
  const waiting = startReturnTrip(learning, "api");
  assert.deepEqual(waiting, { cohort: "new", phase: "awaiting-return", sessionId: "api" });
  assert.equal(startReturnTrip(waiting, "web"), waiting);
  assert.deepEqual(completeReturnTrip(waiting), { cohort: "new", phase: "complete" });
  assert.equal(completeReturnTrip(learning), learning);
  assert.deepEqual(dismissCoaching(learning), { cohort: "new", phase: "complete" });
  assert.deepEqual(dismissCoaching(waiting), { cohort: "new", phase: "complete" });
  assert.equal(releaseCueVisible(undefined, undefined), true);
  assert.equal(releaseCueVisible(undefined, COCKPIT_RELEASE_CUE.id), false);
  assert.equal(releaseCueVisible(learning, undefined), false);
});

test("view state writer preserves invocation order and drains the newest snapshot", async () => {
  const first = deferred();
  const writes: string[] = [];
  const writer = createViewStateWriter(async (state) => {
    writes.push(`start:${state.grouping}`);
    if (state.grouping === "stage") await first.promise;
    writes.push(`end:${state.grouping}`);
  });
  writer.save({ grouping: "stage" });
  writer.save({ grouping: "project", cockpitOnboarding: { cohort: "new", phase: "complete" } });
  await Promise.resolve();
  assert.deepEqual(writes, ["start:stage"]);
  first.resolve();
  await writer.drain();
  assert.deepEqual(writes, ["start:stage", "end:stage", "start:project", "end:project"]);
});

test("view state writer continues after a failed write and reports the failure on drain", async () => {
  const writes: string[] = [];
  const writer = createViewStateWriter(async (state) => {
    writes.push(state.grouping);
    if (state.grouping === "stage") throw new Error("disk failed");
  });
  writer.save({ grouping: "stage" });
  writer.save({ grouping: "project", cockpitOnboarding: { cohort: "new", phase: "complete" } });
  await assert.rejects(() => writer.drain(), /disk failed/);
  assert.deepEqual(writes, ["stage", "project"]);
});

test("dashboard action loop stop drains the active producer", async () => {
  const active = deferred();
  let started = false;
  const stop = startDashboardActionLoop(async () => {
    started = true;
    await active.promise;
  }, 60_000);
  await Promise.resolve();
  assert.equal(started, true);
  let stopped = false;
  const draining = stop().then(() => { stopped = true; });
  await Promise.resolve();
  assert.equal(stopped, false);
  active.resolve();
  await draining;
  assert.equal(stopped, true);
});

test("dashboard Ctrl+Q return completion survives refresh failure while rename still refreshes first", async () => {
  const events: string[] = [];
  const view = {
    openRenameForTmuxSession: (tmuxSession: string) => { events.push(`rename:${tmuxSession}`); return true; },
    completeFullScreenReturn: (key: "ctrl-q") => { events.push(`return:${key}`); },
    openNextRequest: (tmuxSession: string) => { events.push(`next:${tmuxSession}`); return true; },
  };
  await assert.rejects(() => processDashboardAction(view, { action: "return", key: "ctrl-q" }, async () => {
    events.push("refresh");
    throw new Error("refresh failed");
  }), /refresh failed/);
  assert.deepEqual(events, ["return:ctrl-q", "refresh"]);

  events.length = 0;
  await processDashboardAction(view, { action: "rename", tmuxSession: "pi-agent-hub-api" }, async () => { events.push("refresh"); });
  assert.deepEqual(events, ["refresh", "rename:pi-agent-hub-api"]);

  events.length = 0;
  await processDashboardAction(view, { action: "next-request", tmuxSession: "pi-agent-hub-api" }, async () => { events.push("refresh"); });
  assert.deepEqual(events, ["refresh", "next:pi-agent-hub-api"]);
});

test("dashboard actions route Ctrl+Q completion separately from rename", () => {
  const events: string[] = [];
  const view = {
    openRenameForTmuxSession: (tmuxSession: string) => { events.push(`rename:${tmuxSession}`); return true; },
    completeFullScreenReturn: (key: "ctrl-q") => { events.push(`return:${key}`); },
    openNextRequest: (tmuxSession: string) => { events.push(`next:${tmuxSession}`); return true; },
  };
  applyDashboardAction(view, { action: "rename", tmuxSession: "pi-agent-hub-api" });
  applyDashboardAction(view, { action: "return", key: "ctrl-q" });
  assert.deepEqual(events, ["rename:pi-agent-hub-api", "return:ctrl-q"]);
});

test("restartAllTargets includes only active parent sessions", () => {
  const active = session("active", "/repo/active", "one");
  const backlog = { ...session("backlog", "/repo/backlog", "one"), bucket: "backlog" as const };
  const archived = { ...session("archived", "/repo/archived", "one"), bucket: "archived" as const };
  const subagent = { ...session("subagent", "/repo/active", "one"), kind: "subagent" as const, parentId: active.id };

  assert.deepEqual(restartAllTargets([active, backlog, archived, subagent]), [active]);
  // A Pi the user quit, or every row after a reboot, reads stopped: Restart all still covers it.
  const stopped = { ...session("stopped", "/repo/stopped", "one"), status: "stopped" as const };
  assert.deepEqual(restartAllTargets([stopped]), [stopped]);
});

test("liveChromeTargets restyles live parents and subagents only", () => {
  const parent = { ...session("parent", "/repo/active", "one"), status: "waiting" as const };
  const child = { ...session("child", "/repo/active", "one"), status: "running" as const, kind: "subagent" as const, parentId: parent.id };
  const stopped = { ...session("stopped", "/repo/active", "one"), status: "stopped" as const };
  const failed = { ...session("failed", "/repo/active", "one"), status: "error" as const, kind: "subagent" as const, parentId: parent.id };

  assert.deepEqual(liveChromeTargets([parent, child, stopped, failed]), [parent, child]);
});

test("persistDashboardThemeSelection saves Pi before Hub and publishes only while synced", async () => {
  const events: string[] = [];
  await persistDashboardThemeSelection("light/dark", true, {
    savePi: async () => { events.push("pi"); },
    savePreference: async (preference) => { events.push(`hub:${preference.syncPi}`); },
    publish: async () => { events.push("publish"); },
  });
  assert.deepEqual(events, ["pi", "hub:true", "publish"]);

  events.length = 0;
  await persistDashboardThemeSelection("dark", false, {
    savePi: async () => { events.push("pi"); },
    savePreference: async (preference) => { events.push(`hub:${preference.syncPi}:${preference.theme}`); },
    publish: async () => { events.push("publish"); },
  });
  assert.deepEqual(events, ["hub:false:dark"]);
});

test("persistDashboardThemeSelection does not publish after Pi or Hub write failures", async () => {
  let published = false;
  await assert.rejects(() => persistDashboardThemeSelection("light", true, {
    savePi: async () => { throw new Error("pi failed"); },
    savePreference: async () => {},
    publish: async () => { published = true; },
  }), /pi failed/);
  assert.equal(published, false);

  await assert.rejects(() => persistDashboardThemeSelection("light", true, {
    savePi: async () => {},
    savePreference: async () => { throw new Error("hub failed"); },
    publish: async () => { published = true; },
  }), /Pi default changed; Hub preference not saved: hub failed/);
  assert.equal(published, false);
});

test("registry mutator pauses runs refreshes renders and resumes in order", async () => {
  const events: string[] = [];
  const mutate = createRegistryMutator({
    pause: async () => { events.push("pause"); },
    resume: (refreshed) => { events.push(`resume:${refreshed}`); },
    refresh: async () => { events.push("refresh"); },
    render: () => { events.push("render"); },
  });

  await mutate(async () => { events.push("action"); });

  assert.deepEqual(events, ["pause", "action", "refresh", "render", "resume:true"]);
});

test("registry mutator serializes overlapping mutations", async () => {
  const firstAction = deferred();
  const events: string[] = [];
  const mutate = createRegistryMutator({
    pause: async () => { events.push("pause"); },
    resume: (refreshed) => { events.push(`resume:${refreshed}`); },
    refresh: async () => { events.push("refresh"); },
    render: () => { events.push("render"); },
  });

  const first = mutate(async () => {
    events.push("first-action");
    await firstAction.promise;
  });
  const second = mutate(async () => { events.push("second-action"); });
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(events, ["pause", "first-action"]);
  firstAction.resolve();
  await Promise.all([first, second]);

  assert.deepEqual(events, [
    "pause", "first-action", "refresh", "render", "resume:true",
    "pause", "second-action", "refresh", "render", "resume:true",
  ]);
});

test("registry mutator resumes and propagates action failures", async () => {
  const events: string[] = [];
  const mutate = createRegistryMutator({
    pause: async () => { events.push("pause"); },
    resume: (refreshed) => { events.push(`resume:${refreshed}`); },
    refresh: async () => { events.push("refresh"); },
    render: () => { events.push("render"); },
  });

  await assert.rejects(() => mutate(async () => {
    events.push("action");
    throw new Error("boom");
  }), /boom/);

  assert.deepEqual(events, ["pause", "action", "resume:false"]);
});

test("registry mutator queue survives rejections", async () => {
  const events: string[] = [];
  const mutate = createRegistryMutator({
    pause: async () => { events.push("pause"); },
    resume: (refreshed) => { events.push(`resume:${refreshed}`); },
    refresh: async () => { events.push("refresh"); },
    render: () => { events.push("render"); },
  });

  await assert.rejects(() => mutate(async () => { throw new Error("boom"); }), /boom/);
  await mutate(async () => { events.push("action"); });

  assert.deepEqual(events, ["pause", "resume:false", "pause", "action", "refresh", "render", "resume:true"]);
});

test("registry mutator resumes without a completed refresh when the post-action refresh fails", async () => {
  const events: string[] = [];
  const mutate = createRegistryMutator({
    pause: async () => { events.push("pause"); },
    resume: (refreshed) => { events.push(`resume:${refreshed}`); },
    refresh: async () => { events.push("refresh"); throw new Error("registry busy"); },
    render: () => { events.push("render"); },
  });

  await assert.rejects(() => mutate(async () => { events.push("action"); }), /registry busy/);

  assert.deepEqual(events, ["pause", "action", "refresh", "resume:false"]);
});

test("buildNewFormContext defaults to selected session cwd, group, and additional repos", () => {
  const selected = session("api", "/repo/api", "backend", ["/repo/web", "/repo/shared", "/repo/docs"]);
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [session("docs", "/repo/docs", "docs"), selected],
    selected,
    worktreeDefault: true,
  });

  assert.deepEqual(context, {
    cwd: "/repo/api",
    group: "backend",
    worktreeDefault: true,
    knownCwds: ["/repo/api", "/dashboard", "/repo/web", "/repo/shared", "/repo/docs"],
    additionalCwds: ["/repo/web", "/repo/shared", "/repo/docs"],
  });
});

test("buildNewFormContext falls back to dashboard cwd without selection", () => {
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [session("api", "/repo/api", "backend")],
  });

  assert.deepEqual(context, {
    cwd: "/dashboard",
    group: undefined,
    knownCwds: ["/dashboard", "/repo/api"],
  });
});

test("buildNewFormContext excludes hub-owned worktree paths from cwd suggestions", () => {
  const worktree = {
    ...session("feature", "/hub/worktrees/api/feature-api", "backend"),
    worktreePath: "/hub/worktrees/api/feature-api",
    worktreeRepoRoot: "/repo/api",
    worktreeBranch: "feature/api",
    worktreeBaseBranch: "main",
    worktreeOwnedByHub: true,
  };
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [worktree, session("docs", "/repo/docs", "docs")],
    selected: worktree,
    historyCwds: ["/hub/worktrees/api/feature-api", "/repo/web"],
  });

  assert.deepEqual(context, {
    cwd: "/repo/api",
    group: "backend",
    knownCwds: ["/repo/api", "/dashboard", "/repo/docs", "/repo/web"],
  });
});

test("buildNewFormContext uses source roots for multi-repo worktree sessions", () => {
  const worktree = {
    ...session("feature", "/hub/worktrees/api/feature-api", "backend", ["/hub/worktrees/web/feature-api"]),
    worktreeOwnedByHub: true,
    worktrees: [
      { path: "/hub/worktrees/api/feature-api", repoRoot: "/repo/api", branch: "feature/api", baseBranch: "main", role: "primary" as const },
      { path: "/hub/worktrees/web/feature-api", repoRoot: "/repo/web", branch: "feature/api", baseBranch: "main", role: "additional" as const },
    ],
  };
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [worktree, session("docs", "/repo/docs", "docs")],
    selected: worktree,
    historyCwds: ["/hub/worktrees/web/feature-api", "/repo/cli"],
  });

  assert.deepEqual(context, {
    cwd: "/repo/api",
    group: "backend",
    knownCwds: ["/repo/api", "/dashboard", "/repo/web", "/repo/docs", "/repo/cli"],
    additionalCwds: ["/repo/web"],
  });
});

test("buildNewFormContext includes history paths without sessions", () => {
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [],
    historyCwds: ["/repo/api", "/repo/web"],
  });

  assert.deepEqual(context.knownCwds, ["/dashboard", "/repo/api", "/repo/web"]);
});

test("buildNewFormContext dedupes selected registry and history paths by rank", () => {
  const selected = session("api", "/repo/api", "backend", ["/repo/web"]);
  const context = buildNewFormContext({
    cwd: "/dashboard",
    sessions: [selected, session("docs", "/repo/docs", "docs")],
    selected,
    historyCwds: ["/repo/docs", "/repo/api", "/repo/cli"],
  });

  assert.deepEqual(context.knownCwds, ["/repo/api", "/dashboard", "/repo/web", "/repo/docs", "/repo/cli"]);
});

test("dashboard archive detaches only the exact pin for every choice and preserves parent and child status", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-archive-"));
  const restore = overrideEnv({ PI_AGENT_HUB_DIR: root });
  try {
    const base = { cwd: "/tmp/p", group: "default", createdAt: 1, updatedAt: 1 };
    const parent: ManagedSession = { ...base, id: "parent", title: "parent", tmuxSession: "pi-agent-hub-parent", status: "running", piSessionId: "pi-1" };
    const child: ManagedSession = { ...base, id: "child", title: "child", tmuxSession: "pi-agent-hub-child", status: "running", kind: "subagent", parentId: "parent" };
    const plain: ManagedSession = { ...base, id: "plain", title: "plain", tmuxSession: "pi-agent-hub-plain", status: "idle", piSessionId: "pi-2" };
    await updateRegistry(() => ({ version: 1, sessions: [parent, child, plain] }));
    const controller = new SessionsController({ version: 1, sessions: [parent, child, plain] });
    const detached: string[] = [];
    const detach = async (tmuxSession: string) => { detached.push(tmuxSession); return true; };

    for (const closure of ["done", undefined] as const) {
      await assert.rejects(() => archiveDashboardSession(controller, detach, "parent", closure, { piSessionId: "pi-old" }), /target changed/);
      await assert.rejects(() => archiveDashboardSession(controller, detach, "child", closure, {}), /target changed/);
      await assert.rejects(() => archiveDashboardSession(controller, detach, "missing", closure, {}), /target changed/);
    }
    assert.deepEqual(detached, []);

    await updateRegistry((latest) => ({
      ...latest,
      sessions: latest.sessions.map((item) => item.id === "parent" ? { ...item, piSessionId: "pi-replaced" } : item),
    }));
    assert.equal(controller.snapshot().registry.sessions[0]!.piSessionId, "pi-1");
    for (const closure of ["done", "abandoned", undefined] as const) {
      await assert.rejects(() => archiveDashboardSession(controller, detach, "parent", closure, { piSessionId: "pi-1" }), /target changed/);
    }
    assert.deepEqual(detached, [], "a replacement hidden from the dashboard must keep its pin");
    await updateRegistry(() => ({ version: 1, sessions: [parent, child, plain] }));

    await archiveDashboardSession(controller, detach, "parent", "abandoned", { piSessionId: "pi-1" });
    await archiveDashboardSession(controller, detach, "plain", undefined, { piSessionId: "pi-2" });

    assert.deepEqual(detached, ["pi-agent-hub-parent", "pi-agent-hub-plain"]);
    const sessions = (await loadRegistry()).sessions;
    assert.deepEqual(sessions.map((item) => [item.id, item.status, item.bucket, item.closure]), [
      ["parent", "running", "archived", "abandoned"],
      ["child", "running", "archived", undefined],
      ["plain", "idle", "archived", undefined],
    ]);
  } finally {
    restore();
    await rm(root, { recursive: true, force: true });
  }
});

test("syncAttentionCounts writes only counts that differ from the observed tmux option, in one batch", async () => {
  const request = { version: 1 as const, updatedAt: 2, attention: { requestId: "r", kind: "question" as const, text: "Choose" } };
  const base = (id: string) => ({ ...session(id, "/repo", "g"), tmuxSession: `t-${id}`, statusEvidence: {
    observedAt: 1, reason: "heartbeat-missing" as const, tmux: { state: "present" as const }, heartbeat: { freshness: "missing" as const },
    acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const },
  } });
  // a waits on the user, so b and c each show one other request.
  const rows = [{ ...base("a"), status: "waiting" as const, context: request }, { ...base("b"), status: "idle" as const }, { ...base("c"), status: "idle" as const }];
  const batches: [string, number][][] = [];
  let fail = new Set<string>();
  const set = async (counts: [string, number][]) => {
    batches.push(counts);
    return counts.map(([name]) => !fail.has(name));
  };
  const state = { confirmed: new Map<string, string | undefined>() };
  const shown = () => [...state.confirmed].filter(([, value]) => value !== undefined).map(([name]) => name).sort();

  // An earlier dashboard left b's badge in place; c lost its option (a restarted session).
  await syncAttentionCounts(state, rows, new Map([["t-b", "1"]]), set);
  assert.deepEqual(batches, [[["t-c", 1]]]);
  assert.deepEqual(shown(), ["t-b", "t-c"], "a badge that already matched is still cleared on shutdown");

  // Unchanged counts over many ticks write nothing.
  batches.length = 0;
  for (let tick = 0; tick < 60; tick += 1) await syncAttentionCounts(state, rows, new Map([["t-b", "1"], ["t-c", "1"]]), set);
  assert.deepEqual(batches, []);

  // An unknown presence tick compares against nothing and writes nothing.
  await syncAttentionCounts(state, rows, undefined, set);
  assert.deepEqual(batches, []);

  // The request is answered: every badge clears in one batch; a failed write keeps the badge tracked.
  fail = new Set(["t-c"]);
  const cleared = [{ ...rows[0]!, status: "running" as const }, rows[1]!, rows[2]!];
  await syncAttentionCounts(state, cleared, new Map([["t-b", "1"], ["t-c", "1"]]), set);
  assert.deepEqual(batches, [[["t-b", 0], ["t-c", 0]]]);
  assert.deepEqual(shown(), ["t-c"]);

  // A retry next tick; a missing option with a zero count is unchanged.
  batches.length = 0;
  fail = new Set();
  await syncAttentionCounts(state, cleared, new Map([["t-c", "1"]]), set);
  assert.deepEqual(batches, [[["t-c", 0]]]);
  assert.deepEqual(shown(), []);
});

test("syncAttentionCounts does not trust an observation taken before its own earlier write landed", async () => {
  const request = { version: 1 as const, updatedAt: 2, attention: { requestId: "r", kind: "question" as const, text: "Choose" } };
  const base = (id: string) => ({ ...session(id, "/repo", "g"), tmuxSession: `t-${id}`, statusEvidence: {
    observedAt: 1, reason: "heartbeat-missing" as const, tmux: { state: "present" as const }, heartbeat: { freshness: "missing" as const },
    acknowledgement: { state: "not-applicable" as const }, workflow: { source: "absent" as const },
  } });
  const waiting = [{ ...base("a"), status: "waiting" as const, context: request }, { ...base("b"), status: "idle" as const }];
  const answered = [{ ...waiting[0]!, status: "running" as const }, waiting[1]!];
  const batches: [string, number][][] = [];
  const set = async (counts: [string, number][]) => { batches.push(counts); return counts.map(() => true); };
  const state = { confirmed: new Map<string, string | undefined>() };

  // Two refreshes observed b without a badge; the first queued sync writes it.
  await syncAttentionCounts(state, waiting, new Map(), set);
  // The second runs on its stale observation after the request was answered: b must still be cleared.
  await syncAttentionCounts(state, answered, new Map(), set);
  assert.deepEqual(batches, [[["t-b", 1]], [["t-b", 0]]]);
  assert.equal([...state.confirmed.values()].some((value) => value !== undefined), false);

  // A stale observation without the badge and a failed clear: shutdown must still clear it.
  batches.length = 0;
  await syncAttentionCounts(state, waiting, new Map(), set);
  await syncAttentionCounts(state, answered, new Map(), async (counts) => { batches.push(counts); return counts.map(() => false); });
  await clearAttentionCounts(state, set);
  assert.deepEqual(batches, [[["t-b", 1]], [["t-b", 0]], [["t-b", 0]]]);
});

test("clearAttentionCounts hides every shown count in one batch and empties the state", async () => {
  const batches: [string, number][][] = [];
  const state = { confirmed: new Map<string, string | undefined>([["t-a", "2"], ["t-b", undefined]]) };

  await clearAttentionCounts(state, async (counts) => { batches.push(counts); return counts.map(() => true); });

  assert.deepEqual(batches, [[["t-a", 0]]]);
  assert.equal(state.confirmed.size, 0);
});

test("registry mutator resolves with the action result", async () => {
  const mutate = createRegistryMutator({ pause: async () => {}, resume: () => {}, refresh: async () => {}, render: () => {} });

  assert.equal(await mutate(async () => "created-id"), "created-id");
});

test("only pins of sessions archived since the last refresh close, each by the pane seen then", () => {
  const row = (id: string, bucket?: "archived" | "backlog") => ({ id, title: id, cwd: "/tmp", group: "g", tmuxSession: `pi-agent-hub-${id}`, status: "idle" as const, createdAt: 1, updatedAt: 1, ...(bucket ? { bucket } : {}) });
  // Archived before the dashboard started: a pin the user opened on it stays.
  const previous = archivedSessionIds([row("old", "archived"), row("api"), row("docs")]);
  const current = archivedSessionIds([row("old", "archived"), row("api", "archived"), row("docs", "backlog")]);
  const pins = [
    { sessionId: "old", tmuxSession: "pi-agent-hub-old", paneId: "%2" },
    { sessionId: "api", tmuxSession: "pi-agent-hub-api", paneId: "%3" },
    { sessionId: "docs", tmuxSession: "pi-agent-hub-docs", paneId: "%4" },
  ];
  const paneIds = new Set(["%2", "%3", "%4"]);
  assert.deepEqual(newlyArchivedPins({ archived: previous, paneIds }, current, pins), [{ tmuxSession: "pi-agent-hub-api", paneId: "%3" }]);
  assert.deepEqual(newlyArchivedPins({ archived: current, paneIds }, current, pins), []);
  // A pin opened since the last refresh, after or alongside the archive, stays.
  assert.deepEqual(newlyArchivedPins({ archived: previous, paneIds: new Set(["%2", "%4"]) }, current, pins), []);
});

test("the return keys recreate the dashboard with this CLI file, not a bare pi-agent-hub tui", async () => {
  const cli = join(process.cwd(), "dist", "src", "cli.js");
  assert.equal(DASHBOARD_TUI_COMMAND, `'${process.execPath}' '${cli}' tui`);
  await access(cli);
});

test("a message fork calls the engine once outside the registry queue and keeps its result", async () => {
  const input = { source: { managedId: "src", piSessionId: "pi", instanceId: "bridge" }, selection: { branchId: "b", entryId: "e", forkToken: "t" }, submissionId: "s", text: "Edit" };
  const events: string[] = [];
  let failRefresh = false;
  const mutate = createRegistryMutator({
    pause: async () => {}, resume: () => {}, render: () => {},
    refresh: async () => { if (failRefresh) throw new Error("registry busy"); events.push("refresh"); },
  });
  const engine = deferred<{ status: "accepted"; forkId: string }>();
  const sent = forkFromMessage(input, () => mutate(async () => {}), (value) => { assert.equal(value, input); events.push("send"); return engine.promise; });
  await mutate(async () => { events.push("other action"); });
  assert.deepEqual(events, ["send", "other action", "refresh"]);
  failRefresh = true;
  engine.resolve({ status: "accepted", forkId: "fork" });
  assert.deepEqual(await sent, { status: "accepted", forkId: "fork" });
  assert.equal(events.filter((event) => event === "send").length, 1);
  failRefresh = false;
  assert.deepEqual(await forkFromMessage(input, () => mutate(async () => {}), async () => { throw new Error("socket closed"); }), { status: "unconfirmed", reason: "socket closed" });
  assert.equal(events.at(-1), "refresh");
});

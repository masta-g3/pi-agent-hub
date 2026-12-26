import test from "node:test";
import assert from "node:assert/strict";
import { observeSessions, type HeartbeatCache } from "../src/app/session-observation.js";
import { writeJsonAtomic } from "../src/core/atomic-json.js";
import { EXTENSION_PROTOCOL, parseHeartbeat } from "../src/core/heartbeat.js";
import { heartbeatPath, helperCompactionPath } from "../src/core/paths.js";
import { computeStatus } from "../src/core/status.js";
import type { Heartbeat, RuntimeSession } from "../src/core/types.js";
import { stripAnsi } from "../src/tui/theme.js";
import { inboxChild, inboxDetail } from "../src/web/inbox.js";
import { managedSession, withTempHubDir } from "./helpers.js";
import { renderFleet, rowLine } from "./tui-helpers.js";

const NOW = 1_800_000_000_000;
const compaction = { phase: "running" as const, at: NOW - 5_000 };
const session = (id: string, values: Partial<RuntimeSession> = {}): RuntimeSession => managedSession(id, { title: `Title ${id}`, cwd: "/src/x", group: "x", status: "running", createdAt: 1, updatedAt: 1, lastActivityAt: NOW, ...values });

test("while a session compacts, the terminal row, card and conversation and the web row say so, and never that it waits for the model", () => {
  const rows = [session("a", { activity: { compaction, current: { tool: "bash", detail: "npm test", at: NOW }, recent: [{ tool: "read", detail: "a.ts", at: NOW }] } }), session("b")];
  for (const [selectedId, width] of [["a", 160], ["a", 60], ["b", 160]] as const) {
    const lines = renderFleet(rows, { selectedId, width, now: NOW, height: 40 }).lines.map(stripAnsi);
    assert.ok(lines.some((line) => /DOING +Compacting…/.test(line)), `row at ${width}`);
    if (selectedId === "a") {
      assert.ok(lines.some((line) => /NOW +Compacting…/.test(line)), lines.join("\n"));
      assert.ok(!lines.some((line) => /NOW.*(?:waiting for the model|npm test)/.test(line)));
    }
  }
  const { session: row, card } = inboxDetail(rows, "a", NOW)!;
  assert.deepEqual([row.line?.kind, row.work, card.running, card.now], ["compacting", { compacting: true }, undefined, undefined]);
});

test("a helper that compacts says so beside its unchanged state, on both surfaces", () => {
  for (const status of ["running", "idle"] as const) {
    const rows = [session("p"), session("kid", { kind: "subagent", parentId: "p", agentName: "critic", taskPreview: "Check it", status, activity: { compaction, current: { tool: "bash", detail: "npm test", at: NOW } } })];
    const layout = renderFleet(rows, { selectedId: "kid", now: NOW, height: 40, expandedProjectParentIds: new Set(["p"]) });
    assert.match(rowLine(layout, "kid"), /critic Compacting…/);
    assert.ok(layout.lines.map(stripAnsi).some((line) => /NOW +Compacting…/.test(line)));
    const child = inboxChild(rows, "p", "kid", NOW)!;
    assert.deepEqual([child.session.status, child.session.compacting], [status, true]);
    const parent = inboxDetail(rows, "p", NOW)!;
    assert.deepEqual([parent.session.children?.[0]?.compacting, parent.card.subagents[0]?.compacting, parent.session.runningSubagents], [true, true, status === "running" ? 1 : 0]);
  }
});

test("a helper's compaction joins its producer's heartbeat while its file is fresh, and changes neither the state nor the cached heartbeat", async () => {
  await withTempHubDir("helper-compaction-", async () => {
    const kid = session("kid", { kind: "subagent", parentId: "p" });
    const heartbeat = { managedSessionId: "kid", cwd: "/x", kind: "subagent", state: "running", stateSince: 5, updatedAt: Date.now(), activity: { recent: [{ tool: "read", at: 4 }] } };
    await writeJsonAtomic(heartbeatPath("kid"), heartbeat);
    const cache: HeartbeatCache = new Map();
    const observe = async (row = kid) => (await observeSessions([row], { presenceSnapshot: async () => new Map([[row.tmuxSession, { presence: "present" }]]), heartbeatCache: cache })).get("kid")!.heartbeat!;
    assert.equal((await observe()).activity?.compaction, undefined);
    const at = Date.now() - 1_000;
    await writeJsonAtomic(helperCompactionPath("kid"), { managedSessionId: "kid", at, updatedAt: Date.now() });
    const seen = await observe();
    assert.deepEqual([seen.activity?.compaction, seen.activity?.recent?.length, seen.state, seen.stateSince], [{ phase: "running", at }, 1, "running", 5]);
    assert.equal(cache.get("kid")?.heartbeat?.activity?.compaction, undefined);
    // Only a helper's: a parent reports its own.
    assert.equal((await observe(session("kid"))).activity?.compaction, undefined);
    for (const stale of [{ managedSessionId: "kid", at, updatedAt: Date.now() - 61_000 }, { managedSessionId: "other", at, updatedAt: Date.now() }, { managedSessionId: "kid", at: "x", updatedAt: Date.now() }, "nonsense"]) {
      await writeJsonAtomic(helperCompactionPath("kid"), stale);
      assert.equal((await observe()).activity?.compaction, undefined, JSON.stringify(stale));
    }
  });
});

test("a live parent on an older extension says so only in Details, with the reload that updates it", () => {
  const heartbeat = (extra: Partial<Heartbeat>): Heartbeat => ({ managedSessionId: "a", cwd: "/x", state: "running", stateSince: 1, updatedAt: NOW, ...extra });
  const evidence = (extra: Partial<Heartbeat>, row = session("a")) => computeStatus({ session: row, tmux: { presence: "present" }, heartbeat: heartbeat(extra), now: NOW }).evidence;
  assert.equal(evidence({}).heartbeat.olderHub, true);
  assert.equal(evidence({ extension: EXTENSION_PROTOCOL }).heartbeat.olderHub, undefined);
  assert.equal(evidence({ extension: EXTENSION_PROTOCOL + 1 }).heartbeat.olderHub, undefined, "a newer one has nothing to update");
  for (const [extra, row] of [[{ updatedAt: NOW - 120_000 }, undefined], [{ state: "shutdown" as const }, undefined], [{ kind: "subagent" as const }, undefined], [{}, session("a", { kind: "subagent", parentId: "p" })]] as const) assert.equal(evidence(extra, row).heartbeat.olderHub, undefined);
  assert.equal(parseHeartbeat({ ...heartbeat({}), extension: 3 }, "a")?.extension, 3);
  assert.equal(parseHeartbeat({ ...heartbeat({}), extension: "3" }, "a")?.extension, undefined);

  const old = session("a", { statusEvidence: evidence({}) });
  const now_ = session("a", { statusEvidence: evidence({ extension: EXTENSION_PROTOCOL }) });
  assert.equal(inboxDetail([old], "a", NOW)!.details?.hub, "This session runs an older Hub. Reload Pi in All actions updates it.");
  assert.equal(inboxDetail([now_], "a", NOW)!.details?.hub, undefined);
  // The row, its place and its attention are the same either way.
  assert.deepEqual({ ...inboxDetail([old], "a", NOW)!.session }, { ...inboxDetail([now_], "a", NOW)!.session });
  const text = (row: RuntimeSession, workspaceEvidenceVisible: boolean) => renderFleet([row], { selectedId: "a", now: NOW, height: 50, workspaceEvidenceVisible,
    workspaceCommands: { session: row, actions: [], evidenceCommand: { id: "e", label: "Details" }, moreCommand: { id: "m", label: "All actions" } } as never }).lines.map(stripAnsi).join("\n");
  assert.match(text(old, true).replace(/[\s│]+/gu, " "), /This session runs an older Hub; reply \/reload to update it/);
  assert.doesNotMatch(text(old, false), /older Hub/);
  assert.doesNotMatch(text(now_, true), /older Hub/);
});

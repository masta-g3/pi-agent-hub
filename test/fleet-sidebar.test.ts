import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { buildRenderModel, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { renderSessions } from "../src/tui/layout.js";
import { stripAnsi } from "../src/tui/theme.js";
import { SIDEBAR_WIDTH } from "../src/app/side-pane.js";
import type { RuntimeSession } from "../src/core/types.js";

const NOW = 1_800_000_000_000;
function session(id: string, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return { id, title: `Session ${id}`, cwd: "/tmp/repo", group: "plaza", tmuxSession: `pi-agent-hub-${id}`, status: "idle", acknowledgedAt: NOW,
    createdAt: NOW, updatedAt: NOW, lastActivityAt: NOW - 3 * 3_600_000, ...overrides };
}
const request = "PR #6 conflicts are resolved: master is merged in, all checks pass, GitHub shows it mergeable.";
const ready = session("ready", { title: "Business history", status: "waiting", acknowledgedAt: undefined,
  context: { version: 1, updatedAt: NOW, attention: { kind: "ready", requestId: "r", text: request, recommendation: "Stop the 3 jobs, then merge PR #6.", title: "PR #6 mergeable" } } });
const done = session("done", { title: "Long Way Page", group: "homepage",
  context: { version: 1, updatedAt: NOW, progress: { done: "Built a shared bare-instrument machine at /long-way with working wear, snapping, dead parts, and auto-growth.", updatedAt: NOW } } });
const pinned = session("pinned", { title: "Pinned elsewhere", group: "oro" });
const fleet = [ready, done];

const capturedFileHandoff = session("models", {
  title: "Workflow Models", group: "llmpedia_social", status: "waiting", acknowledgedAt: undefined, piSessionId: "pi-models",
  context: { version: 1, updatedAt: NOW, attention: {
    kind: "ready", requestId: "models-r1", title: "Post writers updated to GPT-6.3 Astra",
    text: "Updated Social Agent, Paper Post and shared post-writing defaults.",
    recommendation: "Review changes before committing.", artifact: "config/models.py",
  } },
});

const capturedSiteHandoff = session("records", {
  title: "Price Engine Workflow", group: "records", status: "waiting", acknowledgedAt: undefined, piSessionId: "pi-records",
  context: { version: 1, updatedAt: NOW, attention: {
    kind: "ready", requestId: "records-r1", title: "Owned chart now matches wanted chart",
    text: "Owned charts show current asks and a show-all toggle.",
    recommendation: "Open Tainy – Data and try show all pressings.", artifact: "https://www.mg3.dev/records",
  } },
});

/** One session's list rows, as plain text cut to the list width. */
function rows(input: Partial<BuildRenderModelInput>, id: string): string[] {
  const layout = renderSessions(buildRenderModel({ sessions: [...fleet, pinned], selectedId: "done", height: 50, now: NOW, guidanceHidden: true, width: 120, ...input }));
  return layout.lines.flatMap((line, index) => (layout.rowTargets[index] as { id?: string } | undefined)?.id === id
    ? [[...stripAnsi(line)].slice(0, layout.listWidth).join("").replace(/^▌/u, " ").trimEnd()] : []);
}

test("the control-room roster leads with outcomes, keeps identity, and uses one evidence cue", () => {
  const layout = renderSessions(buildRenderModel({
    sessions: [capturedFileHandoff, capturedSiteHandoff], selectedId: capturedFileHandoff.id,
    width: 126, height: 60, now: NOW, guidanceHidden: true,
  }));
  const plain = layout.lines.map(stripAnsi);
  assert.ok(plain.some((line) => /FOR YOU 2/.test(line)), plain.join("\n"));
  const rowsFor = (id: string) => plain.filter((_line, index) => (layout.rowTargets[index] as { id?: string } | undefined)?.id === id)
    .map((line) => Array.from(line).slice(0, layout.listWidth).join("").trimEnd());
  assert.deepEqual(rowsFor("models").map((line) => line.replace(/^▌/u, " ").trim()), [
    "⚑ Post writers updated to GPT-6.3 Astra",
    "Workflow Models · llmpedia_social",
    "Review diff · config/models.py",
  ]);
  assert.deepEqual(rowsFor("records").map((line) => line.replace(/^▌/u, " ").trim()), [
    "⚑ Owned chart now matches wanted chart",
    "Price Engine Workflow · records",
    "Open site · www.mg3.dev",
  ]);
  assert.doesNotMatch(rowsFor("models").join("\n"), /Updated Social Agent|Review changes before committing/);
});

test("the observed 2/2/4/35 fleet keeps compact working, resting and archived geometry", () => {
  const working = [session("work-a", { title: "Pi Hub UI", status: "running", lens: { doing: "Proposed a request queue counter" } }),
    session("work-b", { title: "New · map", status: "running" })];
  const resting = Array.from({ length: 4 }, (_, index) => session(`rest-${index}`, { title: ["Post Engagement Review", "Data Quality Review", "Logistics Prospect Search", "Monterrey Collection Expansion"][index]!, status: "idle" }));
  const archived = Array.from({ length: 35 }, (_, index) => session(`archive-${index}`, { title: `Archived ${index}`, status: "stopped", bucket: "archived", bucketChangedAt: NOW - index }));
  const layout = renderSessions(buildRenderModel({ sessions: [capturedFileHandoff, capturedSiteHandoff, ...working, ...resting, ...archived],
    selectedId: capturedFileHandoff.id, width: 126, height: 60, now: NOW, guidanceHidden: true }));
  const text = layout.lines.map(stripAnsi).join("\n");
  assert.match(text, /FOR YOU 2/);
  assert.match(text, /WORKING 2/);
  assert.match(text, /RESTING 4/);
  assert.match(text, /ARCHIVED 35/);
  for (const row of [...working, ...resting]) {
    const targets = layout.rowTargets.filter((target) => target && "id" in target && target.id === row.id);
    assert.equal(targets.length, row.id === "work-a" ? 2 : 1, row.id);
  }
});

test("the 48-column Follow and pin roster stays compact while the live host remains separate", () => {
  for (const following of [false, true]) {
    const input = { sessions: [capturedFileHandoff], selectedId: capturedFileHandoff.id, pinSlots: [capturedFileHandoff.id], width: 48, following };
    const list = rows(input, capturedFileHandoff.id);
    assert.equal(list.length, 3);
    assert.match(list[0]!, /▢1 Post writers updated to GPT-6\.3 Astra/);
    assert.match(list[1]!, /Workflow Models · llmpedia_social/);
    assert.match(list[2]!, /Review diff · config\/models\.py/);
    assert.ok(list.every(line => visibleWidth(line) <= 48));
  }
});

test("the list beside the card keeps the pinned sidebar's width at every window width", () => {
  for (const width of [100, 160, 290]) {
    const layout = renderSessions(buildRenderModel({ sessions: fleet, selectedId: "done", width, height: 30, now: NOW, guidanceHidden: true }));
    assert.equal(layout.listWidth, SIDEBAR_WIDTH, `${width}`);
    assert.ok(layout.pane && layout.pane.x === SIDEBAR_WIDTH + 2, `${width}`);
    assert.ok(layout.lines.every((line) => visibleWidth(line) <= width));
  }
  // Below 100 columns the list takes the full width and the card docks below it.
  assert.equal(renderSessions(buildRenderModel({ sessions: fleet, selectedId: "done", width: 90, height: 30, now: NOW })).listWidth, 90);
});

test("pinning keeps the compact roster text and ordinary row shape", () => {
  // A third session holds the pin, so the compared rows carry no slot marker.
  for (const id of ["ready", "done"]) assert.deepEqual(rows({ pinSlots: ["pinned"], width: SIDEBAR_WIDTH }, id), rows({}, id), id);
  const controlRoom = rows({}, "ready");
  assert.match(controlRoom[0]!, /PR #6 mergeable/);
  assert.match(controlRoom[1]!, /Business history · plaza/);
  assert.match(controlRoom[2]!, /→ Stop the 3 jobs/);
  assert.ok(!controlRoom.join(" ").includes(request));
});

test("short lists step every row down together, and on one line a request shows by its name", () => {
  const heights = (height: number, selectedId: string) => fleet.map((item) => rows({ height, selectedId }, item.id).length);
  const seen = new Map<string, number>();
  for (let height = 30; height >= 7; height -= 1) {
    const counts = heights(height, "done");
    assert.deepEqual(heights(height, "ready"), counts, `selection changes heights at ${height}`);
    seen.set(counts.join(","), height);
  }
  assert.ok(seen.has("3,1") && seen.has("2,1"), [...seen.keys()].join(" | "));
  const compact = rows({ height: seen.get("2,1")! }, "ready");
  assert.equal(compact.length, 2);
  assert.match(compact[0]!, /PR #6 mergeable/);
  assert.match(compact[1]!, /Business history · plaza/);
});

test("a frame that walks the whole status ladder fits each row's title once per shape, not once per rung", () => {
  const text = "Please decide which of the three approaches we should take for the migration, and say why it matters now.";
  const sessions = Array.from({ length: 50 }, (_, index) => session(`s${index}`, {
    title: `Session ${index}`, lastActivityAt: NOW - index * 60_000,
    ...(index % 5 === 0 ? { status: "waiting" as const, acknowledgedAt: undefined,
      context: { version: 1 as const, updatedAt: NOW, attention: { kind: "question" as const, requestId: `r${index}`, text, recommendation: "Take two." } } } : {}),
  }));
  const model = buildRenderModel({ sessions, selectedId: "s1", width: 160, height: 50, now: NOW, guidanceHidden: true });
  const rows = model.sections.flatMap((section) => section.groups.flatMap((group) => group.sessions));
  let titleReads = 0;
  for (const row of rows) {
    const title = row.title;
    Object.defineProperty(row, "title", { get: () => { titleReads += 1; return title; }, enumerable: true });
  }
  const layout = renderSessions(model);
  // 50 modules cannot keep status lines in 50 rows, so every rung (full, compact, dense) was tried.
  const continuations = layout.rowTargets.filter((target) => target?.kind === "session-continuation").length;
  assert.ok(continuations < rows.length, `${continuations} status lines`);
  assert.equal(rows.length, 50);
  assert.ok(titleReads < rows.length * 4, `${titleReads} title reads for ${rows.length} rows`);
});

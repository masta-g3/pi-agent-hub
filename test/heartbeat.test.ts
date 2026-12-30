import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseSessionContext } from "../src/core/session-context.js";
import { compactionText, contextPercent, parseContextUsage, parseEntryOrchestration, parseHeartbeat, parseHeartbeatModel, parseSessionActivity, parseWorkflowEntry, parseWorkflowSnapshot, readHeartbeat } from "../src/core/heartbeat.js";
import { heartbeatPath } from "../src/core/paths.js";
import { applyComputedStatus } from "../src/core/status.js";
import type { ManagedSession } from "../src/core/types.js";
import { ORCHESTRATION_EPIC_ENTRY, ORCHESTRATION_PLANNING_ENTRY, ORCHESTRATION_TICKET_ENTRY } from "./fixtures/orchestration.js";
import { managedSession } from "./helpers.js";

const core = {
  managedSessionId: "api",
  cwd: "/tmp/api",
  state: "waiting",
  stateSince: 900,
  updatedAt: 1_000,
} as const;

test("parses bounded fork compaction operation phases independently from liveness", () => {
  const forkCore = { ...core, managedSessionId: "fork", state: "running" as const };
  assert.deepEqual(parseHeartbeat({ ...forkCore, operation: { kind: "fork-compact", phase: "running", id: "op-1" } }, "fork")?.operation, {
    kind: "fork-compact",
    phase: "running",
    id: "op-1",
  });
  assert.deepEqual(parseHeartbeat({ ...forkCore, operation: { kind: "fork-compact", phase: "complete", id: "op-1", extra: true } }, "fork")?.operation, {
    kind: "fork-compact",
    phase: "complete",
    id: "op-1",
  });
  assert.equal(parseHeartbeat({ ...forkCore, operation: { kind: "other", phase: "running" } }, "fork")?.operation, undefined);
  assert.equal(parseHeartbeat({ ...forkCore, operation: { kind: "fork-compact", phase: "running", id: "x".repeat(81) } }, "fork")?.operation, undefined);
  assert.equal(parseHeartbeat({ ...forkCore, operation: { kind: "fork-compact", phase: "broken" } }, "fork")?.operation, undefined);
});

test("heartbeat intake normalizes main and child envelopes", () => {
  assert.deepEqual(parseHeartbeat({
    ...core,
    piSessionFile: "/tmp/session.jsonl",
    piSessionId: "pi-1",
    piSessionName: "API session",
    message: "ready",
    unknown: true,
  }, "api"), {
    ...core,
    piSessionFile: "/tmp/session.jsonl",
    piSessionId: "pi-1",
    piSessionName: "API session",
    message: "ready",
  });

  assert.deepEqual(parseHeartbeat({
    ...core,
    managedSessionId: "child",
    kind: "subagent",
    parentId: "api",
    agentName: "scout",
    taskPreview: "Inspect status",
    resultPath: "/tmp/result.md",
    producerField: "ignored",
  }, "child"), {
    ...core,
    managedSessionId: "child",
    kind: "subagent",
    parentId: "api",
    agentName: "scout",
    taskPreview: "Inspect status",
    resultPath: "/tmp/result.md",
  });
});

test("heartbeat intake rejects invalid required envelope data", () => {
  const invalid: unknown[] = [
    undefined,
    null,
    [],
    "heartbeat",
    {},
    { ...core, managedSessionId: undefined },
    { ...core, managedSessionId: "" },
    { ...core, cwd: undefined },
    { ...core, cwd: "" },
    { ...core, state: undefined },
    { ...core, state: "idle" },
    { ...core, stateSince: undefined },
    { ...core, stateSince: -1 },
    { ...core, stateSince: Number.NaN },
    { ...core, updatedAt: undefined },
    { ...core, updatedAt: -1 },
    { ...core, updatedAt: Number.POSITIVE_INFINITY },
  ];
  for (const value of invalid) assert.equal(parseHeartbeat(value, "api"), undefined);
  assert.equal(parseHeartbeat(core, "different"), undefined);
});

test("heartbeat intake omits malformed optional scalars", () => {
  assert.deepEqual(parseHeartbeat({
    ...core,
    piSessionFile: 1,
    piSessionId: false,
    piSessionName: null,
    message: {},
    kind: "worker",
    parentId: 2,
    agentName: [],
    taskPreview: true,
    resultPath: 3,
  }, "api"), core);
});

test("workflow adapters preserve their distinct position contracts", () => {
  const steps = [
    { id: "plan-md", short: "PL", label: "Plan" },
    { id: "execute", short: "EX", label: "Execute" },
  ];
  const decorations = {
    currentStepComplete: true,
    ticketId: "architecture-005",
    activeMode: { id: "focus", short: "FOC", label: "Focus", detail: "turn 2" },
    activity: { id: "review", label: "Reviewing implementation", pass: 2 },
    lens: { doing: "Route dashboard intake", stages: [{ label: "Heartbeat parser", state: "active" as const, progress: { completed: 2, total: 3 } }] },
  };
  const expected = { steps, activeIndex: 1, ...decorations, updatedAt: 1_000 };

  assert.deepEqual(parseWorkflowEntry({ steps, activeStep: "execute", ...decorations, updatedAt: 1_000 }), expected);
  assert.deepEqual(parseWorkflowSnapshot({ steps, activeIndex: 1, ...decorations, updatedAt: 1_000 }), expected);
  assert.equal(parseWorkflowEntry({ steps, activeIndex: 1, updatedAt: 1_000 }), undefined);
  assert.equal(parseWorkflowSnapshot({ steps, activeStep: "execute", updatedAt: 1_000 }), undefined);
  assert.equal(parseWorkflowEntry({ steps, activeStep: "execute", activeIndex: 1, updatedAt: 1_000 }), undefined);
  assert.equal(parseWorkflowSnapshot({ steps, activeIndex: 1, activeStep: "execute", updatedAt: 1_000 }), undefined);
});

test("a handoff's suggested reply survives the entry and heartbeat round trip", () => {
  const attention = { requestId: "r1", kind: "ready", text: "Review it", recommendation: "Approve the commit", reply: "Yes, commit it." };
  const context = parseSessionContext({ version: 1, updatedAt: 1_000, attention });
  assert.deepEqual(parseHeartbeat(JSON.parse(JSON.stringify({ ...core, context })), "api")?.context?.attention, attention);
});

test("heartbeat intake isolates malformed optional metadata", () => {
  const validContext = { version: 1, updatedAt: 1_000, ticket: { id: "architecture-005" }, attention: { requestId: "req-7", kind: "question", text: "Choose rollout" } };
  const validWorkflow = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  const validTheme = { name: "midnight", sourcePath: "/tmp/theme.json", tokens: { accent: "#abcdef", border: 12 } };
  assert.deepEqual(parseHeartbeat({ ...core, context: validContext, workflow: validWorkflow, activeTheme: validTheme }, "api"), {
    ...core,
    context: validContext,
    workflow: validWorkflow,
    activeTheme: validTheme,
  });

  const badContext = parseHeartbeat({ ...core, context: { version: 2, updatedAt: 1_000 }, workflow: validWorkflow, activeTheme: validTheme }, "api");
  assert.deepEqual(badContext, { ...core, workflow: validWorkflow, activeTheme: validTheme });

  const badWorkflow = parseHeartbeat({ ...core, context: validContext, workflow: { steps: [], activeIndex: 0, updatedAt: 1_000 }, activeTheme: validTheme }, "api");
  assert.deepEqual(badWorkflow, { ...core, context: validContext, activeTheme: validTheme });

  const badTheme = parseHeartbeat({
    ...core,
    context: validContext,
    workflow: validWorkflow,
    activeTheme: { name: 1, sourcePath: false, tokens: { accent: "#abcdef", warning: Number.NaN, unknown: "ignored" } },
  }, "api");
  assert.deepEqual(badTheme, { ...core, context: validContext, workflow: validWorkflow, activeTheme: { tokens: { accent: "#abcdef" } } });
});

test("invalid workflow decorations do not hide a valid base snapshot", () => {
  const workflow = parseWorkflowSnapshot({
    steps: [{ id: "execute", short: "EX" }],
    activeIndex: 0,
    updatedAt: 1_000,
    activeMode: { id: "focus", short: 2 },
    activity: { id: "review", label: "" },
  });
  assert.deepEqual(workflow, {
    steps: [{ id: "execute", short: "EX" }],
    activeIndex: 0,
    updatedAt: 1_000,
  });
});

test("readHeartbeat treats missing, malformed, invalid, and mismatched files as absent", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-heartbeat-intake-"));
  const env = { PI_AGENT_HUB_DIR: root };
  try {
    await mkdir(join(root, "heartbeats"));
    assert.equal(await readHeartbeat("missing", env), undefined);

    await writeFile(heartbeatPath("api", env), "not json", "utf8");
    assert.equal(await readHeartbeat("api", env), undefined);

    await writeFile(heartbeatPath("api", env), JSON.stringify({ ...core, state: "idle" }), "utf8");
    assert.equal(await readHeartbeat("api", env), undefined);

    await writeFile(heartbeatPath("api", env), JSON.stringify({ ...core, managedSessionId: "other" }), "utf8");
    assert.equal(await readHeartbeat("api", env), undefined);

    await writeFile(heartbeatPath("api", env), JSON.stringify(core), "utf8");
    assert.deepEqual(await readHeartbeat("api", env), core);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("readHeartbeat surfaces unexpected filesystem errors", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-heartbeat-error-"));
  const stateFile = join(root, "state-file");
  try {
    await writeFile(stateFile, "not a directory", "utf8");
    await assert.rejects(readHeartbeat("api", { PI_AGENT_HUB_DIR: stateFile }), (error: NodeJS.ErrnoException) => error.code === "ENOTDIR");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("interaction capability is small and independently validated", () => {
  const value = { version: 1, instanceId: "instance-1", pending: ["never heartbeat this"] };
  assert.deepEqual(parseHeartbeat({ ...core, interaction: value }, "api")?.interaction, { version: 1, instanceId: "instance-1" });
  for (const interaction of [null, {}, { version: 2, instanceId: "x" }, { version: 1, instanceId: "../bad" }, { version: 1, instanceId: "x".repeat(129) }]) {
    const parsed = parseHeartbeat({ ...core, interaction }, "api");
    assert.equal(parsed?.state, "waiting");
    assert.equal(parsed?.interaction, undefined);
  }
});

test("live tool activity is bounded, sanitized, and drops malformed entries", () => {
  const recent = Array.from({ length: 8 }, (_, index) => ({ tool: `tool-${index}`, at: 900 - index }));
  const activity = parseSessionActivity({
    current: { tool: " bash\u001b[31m ", detail: "npm\n test\u0007 --watch", at: 950, extra: true },
    recent: [{ tool: "read", detail: "x".repeat(101), at: 940 }, { tool: "edit", at: -1 }, { detail: "no tool", at: 930 }, "noise", ...recent],
  });
  // Control characters become spaces and collapse; a detail over 100 characters is dropped, not the action.
  assert.deepEqual(activity?.current, { tool: "bash", detail: "npm test --watch", at: 950 });
  // Only the first six entries are read; malformed ones among them are dropped, never replaced by later ones.
  assert.deepEqual(activity?.recent, [{ tool: "read", at: 940 }, { tool: "tool-0", at: 900 }, { tool: "tool-1", at: 899 }]);
  assert.deepEqual(parseSessionActivity({ recent: recent.slice(0, 6) })?.recent?.length, 6);
  assert.deepEqual(parseSessionActivity({ recent })?.recent?.map((action) => action.tool), recent.slice(0, 6).map((action) => action.tool));
  assert.equal(parseSessionActivity({ current: { tool: "t".repeat(41), at: 1 } }), undefined, "a tool name over 40 characters drops the action");
  assert.deepEqual(parseSessionActivity({ current: { tool: "t".repeat(40), detail: "d".repeat(100), at: 1 } })?.current, { tool: "t".repeat(40), detail: "d".repeat(100), at: 1 });
  assert.equal(parseSessionActivity({ current: { tool: "\u0000\u001f", at: 1 } }), undefined);
  assert.equal(parseSessionActivity({ current: { tool: "bash" } }), undefined, "an action needs its time");
  assert.equal(parseSessionActivity({ recent: "bash" }), undefined);
  assert.equal(parseSessionActivity(undefined), undefined);
});

test("the run's tool-call count is a bounded whole number and can stand alone", () => {
  assert.deepEqual(parseSessionActivity({ calls: 14 }), { calls: 14 });
  assert.deepEqual(parseSessionActivity({ current: { tool: "bash", at: 1 }, calls: 3 }), { current: { tool: "bash", at: 1 }, calls: 3 });
  for (const calls of [0, -1, 1.5, "4", 1e7]) assert.equal(parseSessionActivity({ calls }), undefined, String(calls));
});

test("context usage is two bounded counts, and a malformed one never hides liveness", () => {
  assert.deepEqual(parseHeartbeat({ ...core, contextUsage: { tokens: 84_000.4, window: 200_000, extra: 1 } }, "api")?.contextUsage, { tokens: 84_000, window: 200_000 });
  for (const bad of [{ tokens: null, window: 200_000 }, { tokens: 5, window: 0 }, { tokens: -1, window: 10 }, { tokens: 5 }, { tokens: 2e9, window: 10 }, "84k"]) assert.equal(parseContextUsage(bad), undefined);
  const parsed = parseHeartbeat({ ...core, contextUsage: { tokens: "many" } }, "api");
  assert.equal(parsed?.state, "waiting");
  assert.equal(parsed?.contextUsage, undefined);
});

test("a compaction is bounded, reads as one sentence, and a context after it may have no size", () => {
  const parse = (compaction: unknown) => parseSessionActivity({ compaction })?.compaction;
  assert.deepEqual(parse({ phase: "done", at: 5, before: 152_000, after: 18_000, extra: 1 }), { phase: "done", at: 5, before: 152_000, after: 18_000 });
  assert.equal(parse({ phase: "paused", at: 5 }), undefined);
  assert.equal(parse({ phase: "running" }), undefined);
  assert.deepEqual(parse({ phase: "done", at: 5, before: -1, after: "x" }), { phase: "done", at: 5 });
  assert.equal(parse({ phase: "failed", at: 5, error: `\u001b[31m${"no ".repeat(200)}` })!.error!.length <= 240, true);
  const text = (value: object) => compactionText({ phase: "done", at: 1, ...value });
  assert.equal(text({ before: 152_000, after: 18_000 }), "Compacted from 152k to about 18k tokens");
  assert.equal(text({ before: 152_000 }), "Compacted from 152k tokens");
  assert.equal(text({}), "Compacted");
  assert.equal(text({ phase: "failed", error: "no credit" }), "Compaction failed: no credit");
  assert.deepEqual(parseContextUsage({ window: 200_000, afterCompaction: true }), { window: 200_000, afterCompaction: true });
  assert.equal(parseContextUsage({ window: 200_000 }), undefined, "no size without the reason");
  assert.equal(contextPercent({ window: 200_000, afterCompaction: true }), undefined);
});

test("heartbeat model is bounded and a malformed one never hides liveness", () => {
  assert.deepEqual(parseHeartbeat({ ...core, model: { provider: "anthropic", id: "claude-opus-4-5", thinking: "high", extra: 1 } }, "api")?.model,
    { provider: "anthropic", id: "claude-opus-4-5", thinking: "high" });
  assert.deepEqual(parseHeartbeatModel({ provider: "openai", id: " gpt-5\u001b[31m " }), { provider: "openai", id: "gpt-5" });
  assert.deepEqual(parseHeartbeatModel({ provider: "openai", id: "gpt-5", thinking: "x".repeat(81) }), { provider: "openai", id: "gpt-5" });
  assert.equal(parseHeartbeatModel({ provider: "openai", id: "m".repeat(81) }), undefined);
  assert.equal(parseHeartbeatModel({ provider: "openai" }), undefined);
  assert.equal(parseHeartbeatModel("claude"), undefined);
  const parsed = parseHeartbeat({ ...core, model: { id: 5 } }, "api");
  assert.equal(parsed?.state, "waiting");
  assert.equal(parsed?.model, undefined);
});

test("heartbeat activity round-trips and a malformed one is isolated", () => {
  const activity = { current: { tool: "bash", detail: "npm test", at: 950 }, recent: [{ tool: "read", detail: "src/a.ts", at: 940 }] };
  assert.deepEqual(parseHeartbeat(JSON.parse(JSON.stringify({ ...core, activity })), "api")?.activity, activity);
  const malformed = parseHeartbeat({ ...core, activity: { current: { tool: 3, at: 1 }, recent: [{}] } }, "api");
  assert.equal(malformed?.activity, undefined);
  assert.equal(malformed?.state, "waiting");
});

test("a producer plan is ignored: position comes from the lens", () => {
  const base = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  const parsed = parseWorkflowSnapshot({ ...base, plan: { tasks: { completed: 1, total: 3 }, phases: [{ completed: 1, total: 2, title: "Parsers" }], nextStep: "Ship" } });
  assert.deepEqual(parsed, base);
});

const LENS = {
  doing: " Add at in\u001b[31m src/core/conversation.ts ",
  stages: [{ label: "1", state: "done" }, { label: "2", state: "active" }, { label: "3", state: "pending" }],
  progress: { completed: 11, total: 19, unit: "tasks" },
  pass: 2,
  list: {
    label: "PLAN", head: "Conversation transport",
    items: [{ state: "done", text: "conversation test" }, { state: "active", text: "Add at" }, { state: "pending", text: "web-server test" }, { state: "attention", text: "Fix" }, { state: "skipped", text: "Drop" }],
    before: 1, after: 2,
  },
};

test("workflow lens parses every bounded field from any step", () => {
  const base = { steps: [{ id: "build", short: "BLD" }], activeIndex: 0, updatedAt: 1_000 };
  assert.deepEqual(parseWorkflowSnapshot({ ...base, lens: LENS })?.lens, {
    ...LENS,
    doing: "Add at in src/core/conversation.ts",
  });
  assert.deepEqual(parseWorkflowEntry({ steps: [{ id: "build", short: "BLD" }], activeStep: "build", updatedAt: 1_000, lens: { doing: "Build" } })?.lens, { doing: "Build" });
  assert.equal(parseWorkflowSnapshot({ ...base, lens: {} })?.lens, undefined);
  assert.equal(parseWorkflowSnapshot({ ...base, lens: "doing" })?.lens, undefined);
});

test("one malformed lens field is dropped without hiding the rest or the rail", () => {
  const base = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  const lens = (field: string, value: unknown) => parseWorkflowSnapshot({ ...base, lens: { ...LENS, [field]: value } });
  const item = (text: string, state = "active") => ({ ...LENS.list, items: [{ state, text }] });
  const malformed: Array<[string, unknown]> = [
    ["doing", "d".repeat(161)], ["doing", " "], ["doing", 3],
    ["stages", [{ label: "x".repeat(25), state: "done" }]], ["stages", [{ label: "1", state: "attention" }]],
    ["stages", Array.from({ length: 33 }, () => ({ label: "1", state: "done" }))], ["stages", []],
    ["progress", { completed: 3, total: 2 }], ["progress", { completed: 1, total: 2, unit: "u".repeat(17) }],
    ["pass", 1], ["pass", 2.5], ["pass", "2"],
    ["list", { ...LENS.list, label: "PLANNED" }], ["list", { ...LENS.list, label: "計画計画" }],
    ["list", { ...LENS.list, head: "h".repeat(121) }], ["list", { ...LENS.list, items: [] }],
    ["list", { ...LENS.list, items: Array.from({ length: 13 }, () => ({ state: "done", text: "x" })) }],
    ["list", item("t".repeat(121))], ["list", item("ok", "open")], ["list", { ...LENS.list, before: -1 }],
  ];
  for (const [field, value] of malformed) {
    const parsed = lens(field, value);
    assert.equal(parsed?.activeIndex, 0, field);
    assert.equal(field in (parsed?.lens ?? {}), false, `${field}: ${JSON.stringify(value).slice(0, 40)}`);
    assert.ok(Object.keys(parsed?.lens ?? {}).length >= 4, field);
  }
  assert.equal(lens("list", { ...LENS.list, label: "計画" })?.lens?.list?.label, "計画");
  assert.deepEqual(lens("progress", { completed: 1, total: 2 })?.lens?.progress, { completed: 1, total: 2 });
});

test("lens nodes carry an optional count and gate, and the list a count for its head", () => {
  const base = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  const stages = (value: unknown[]) => parseWorkflowSnapshot({ ...base, lens: { stages: value } })?.lens?.stages;
  assert.deepEqual(stages([
    { label: "Types", state: "done", progress: { completed: 4, total: 4 } },
    { label: "Render", state: "active", progress: { completed: 3, total: 7, unit: "tasks" }, extra: true },
    { label: "accept", state: "pending", progress: { completed: 0, total: 5 }, gate: true },
  ]), [
    { label: "Types", state: "done", progress: { completed: 4, total: 4 } },
    { label: "Render", state: "active", progress: { completed: 3, total: 7 } },
    { label: "accept", state: "pending", progress: { completed: 0, total: 5 }, gate: true },
  ]);
  // A malformed optional field drops only itself.
  assert.deepEqual(stages([{ label: "Render", state: "active", progress: { completed: 8, total: 7 }, gate: "yes" }]), [{ label: "Render", state: "active" }]);
  assert.deepEqual(stages([{ label: "confirm", state: "pending", gate: true }]), [{ label: "confirm", state: "pending", gate: true }]);
  assert.equal(stages(Array.from({ length: 32 }, (_, index) => ({ label: `P${index}`, state: "pending" })))?.length, 32);

  const list = (progress: unknown) => parseWorkflowSnapshot({ ...base, lens: { list: { ...LENS.list, progress } } })?.lens?.list;
  assert.deepEqual(list({ completed: 3, total: 8 })?.progress, { completed: 3, total: 8 });
  assert.deepEqual(list({ completed: 9, total: 8 }), LENS.list);
});

test("computed status retains the lens and keeps tool activity out of the registry", () => {
  const now = 10_000;
  const session = managedSession("api", { status: "running" });
  const heartbeat = parseHeartbeat({
    ...core, state: "running", stateSince: now - 100, updatedAt: now,
    activity: { current: { tool: "bash", at: now } },
    model: { provider: "anthropic", id: "claude-opus-4-5" },
    contextUsage: { tokens: 10, window: 100 },
    workflow: { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: now,
      lens: { doing: "Two", progress: { completed: 1, total: 2 } } },
  }, "api")!;
  const updated = applyComputedStatus(session, { status: "running" }, now, heartbeat);
  assert.deepEqual(updated.workflow?.lens, { doing: "Two", progress: { completed: 1, total: 2 } });
  assert.equal("activity" in updated, false);
  assert.equal("model" in updated, false);
  assert.equal("contextUsage" in updated, false);
  const stale = applyComputedStatus({ ...updated, status: "stopped" }, { status: "stopped" }, now + 60_000, { ...heartbeat, updatedAt: 0, workflow: undefined });
  assert.deepEqual(stale.workflow?.lens, { doing: "Two", progress: { completed: 1, total: 2 } });
});

test("lens summary is a bounded optional field", () => {
  const base = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  assert.equal(parseWorkflowSnapshot({ ...base, lens: { ...LENS, summary: " 2 running · 1 parked " } })?.lens?.summary, "2 running · 1 parked");
  for (const summary of ["s".repeat(81), " ", 3]) {
    const parsed = parseWorkflowSnapshot({ ...base, lens: { ...LENS, summary } });
    assert.equal(parsed?.lens?.summary, undefined);
    assert.equal(parsed?.lens?.pass, 2);
  }
});

test("a lens run parses its nodes and gate, and any malformed part drops only the run", () => {
  const base = { steps: [{ id: "execute", short: "EX" }], activeIndex: 0, updatedAt: 1_000 };
  const RUN = { label: "RUN", nodes: [
    { label: "001", state: "done" }, { label: "003 EX", state: "active" }, { label: "005", state: "attention" },
    { label: "006", state: "pending" }, { label: "PR #41", state: "pending", gate: true },
  ] };
  const parse = (run: unknown) => parseWorkflowSnapshot({ ...base, lens: { ...LENS, run } })?.lens;
  assert.deepEqual(parse(RUN)?.run, RUN);
  assert.deepEqual(parse({ label: "RUN", nodes: [{ label: "001", state: "done", gate: "yes", extra: 1 }] })?.run, { label: "RUN", nodes: [{ label: "001", state: "done" }] });
  assert.equal(parse({ label: "RUN", nodes: Array.from({ length: 32 }, () => ({ label: "1", state: "done" })) })?.run?.nodes.length, 32);
  assert.deepEqual(parse({ label: "RUN", nodes: [{ label: "PR", state: "active", gate: true }] })?.run?.nodes, [{ label: "PR", state: "active", gate: true }]);
  const node = (label: string, state = "done") => ({ label: "RUN", nodes: [{ label, state }] });
  for (const run of [
    { ...RUN, label: "R".repeat(17) }, { ...RUN, label: " " }, { label: "RUN", nodes: [] }, { label: "RUN" },
    { label: "RUN", nodes: Array.from({ length: 33 }, () => ({ label: "1", state: "done" })) },
    node("001", "skipped"), node("x".repeat(25)), node(""), "RUN",
    // One gate only, and last.
    { label: "RUN", nodes: [{ label: "PR", state: "pending", gate: true }, { label: "001", state: "done" }] },
    { label: "RUN", nodes: Array.from({ length: 32 }, () => ({ label: "PR", state: "pending", gate: true })) },
  ]) {
    const lens = parse(run);
    assert.equal(lens?.run, undefined, JSON.stringify(run).slice(0, 60));
    assert.equal(lens?.pass, 2);
    assert.equal(lens?.list?.label, "PLAN");
  }
});

test("a lens-only run survives computed status and retention", () => {
  const now = 10_000;
  const lens = { progress: { completed: 2, total: 6, unit: "committed" }, run: { label: "RUN", nodes: [{ label: "001", state: "done" as const }, { label: "PR", state: "pending" as const, gate: true as const }] } };
  const session = managedSession("api", { status: "running" });
  const heartbeat = parseHeartbeat({ ...core, state: "running", stateSince: now - 100, updatedAt: now, lens }, "api")!;
  assert.deepEqual(heartbeat.lens, lens);
  const updated = applyComputedStatus(session, { status: "running" }, now, heartbeat);
  const stale = applyComputedStatus({ ...updated, status: "stopped" }, { status: "stopped" }, now + 60_000, { ...heartbeat, updatedAt: 0 });
  assert.deepEqual(stale.lens, lens);
});

test("a Rules entry without a step parses as a lens alone, with no position", () => {
  const epic = parseWorkflowEntry(ORCHESTRATION_EPIC_ENTRY);
  assert.deepEqual(Object.keys(epic ?? {}), ["lens"]);
  assert.equal(epic?.lens?.list?.items.length, 12);
  assert.deepEqual(epic?.lens?.progress, { completed: 2, total: 24, unit: "committed" });
  assert.equal(epic?.lens?.summary, "2 running · 1 parked · 19 queued");
  const ticket = parseWorkflowEntry(ORCHESTRATION_TICKET_ENTRY);
  assert.deepEqual(Object.keys(ticket ?? {}), ["lens"]);
  assert.equal(ticket?.lens?.stages?.length, 5);
  assert.equal(ticket?.lens?.summary, "2 gates ✓");
  assert.equal(parseWorkflowEntry({ ...ORCHESTRATION_EPIC_ENTRY, lens: undefined }), undefined);
  assert.equal(parseWorkflowEntry({ ...ORCHESTRATION_EPIC_ENTRY, activeStep: " " }), undefined);
});

test("a lens-only heartbeat round-trips through computed status and retention", () => {
  const now = 10_000;
  const lens = parseWorkflowEntry(ORCHESTRATION_EPIC_ENTRY)!.lens;
  const session: ManagedSession = { id: "api", title: "api", cwd: "/tmp/api", group: "default", tmuxSession: "pi-agent-hub-api", status: "running", createdAt: 1, updatedAt: 1,
    workflow: { steps: [{ id: "plan-md", short: "PL" }], activeIndex: 0, updatedAt: 1 } };
  const heartbeat = parseHeartbeat({ ...core, state: "running", stateSince: now - 100, updatedAt: now, lens }, "api")!;
  assert.deepEqual(heartbeat.lens, lens);
  const updated = applyComputedStatus(session, { status: "running" }, now, heartbeat);
  assert.equal(updated.workflow, undefined);
  assert.deepEqual(updated.lens, lens);
  const stale = applyComputedStatus({ ...updated, status: "stopped" }, { status: "stopped" }, now + 60_000, { ...heartbeat, updatedAt: 0 });
  assert.deepEqual(stale.lens, lens);
  // A positioned workflow wins over a stray lens.
  const both = parseHeartbeat({ ...core, state: "running", stateSince: now, updatedAt: now, lens, workflow: { steps: [{ id: "x", short: "X" }], activeIndex: 0, updatedAt: now } }, "api")!;
  assert.equal(both.lens, undefined);
});

test("a Rules orchestration run yields its ticket ids, positioned or not", () => {
  assert.equal(parseEntryOrchestration(ORCHESTRATION_EPIC_ENTRY)?.ticketIds.length, 24);
  assert.equal(parseEntryOrchestration(ORCHESTRATION_EPIC_ENTRY)?.ticketIds[0], "sfcity-010");
  assert.deepEqual(parseEntryOrchestration(ORCHESTRATION_TICKET_ENTRY), { ticketIds: ["web-002"] });
  assert.deepEqual(parseEntryOrchestration(ORCHESTRATION_PLANNING_ENTRY), { ticketIds: ["web-002"] });
  assert.deepEqual(parseEntryOrchestration({ orchestration: { tickets: [{ id: " Web-002 ", state: "queued", extra: 1 }] } }), { ticketIds: ["Web-002"] });
  assert.deepEqual(parseEntryOrchestration({ orchestration: { tickets: [{ id: "#42" }, { id: "ENG-1234" }, { id: "Fix login" }] } }), { ticketIds: ["#42", "ENG-1234", "Fix login"] });
  const id = (index: number) => `x-${String(index).padStart(3, "0")}`;
  for (const orchestration of [undefined, {}, { tickets: [] }, { tickets: "x-001" }, { tickets: [{ id: "x-001" }, { id: "x-001" }] },
    { tickets: [{ id: "x-001" }, { id: "X-001" }] }, { tickets: [{ id: "x-001" }, { id: " " }] }, { tickets: [{ id: 7 }] }, { tickets: [{ id: `${"a".repeat(77)}-001` }] },
    { tickets: Array.from({ length: 25 }, (_, index) => ({ id: id(index) })) }]) {
    assert.equal(parseEntryOrchestration({ orchestration }), undefined, JSON.stringify(orchestration)?.slice(0, 60));
  }
  assert.equal(parseEntryOrchestration({ orchestration: { tickets: Array.from({ length: 24 }, (_, index) => ({ id: id(index) })) } })?.ticketIds.length, 24);
});

test("heartbeat orchestration is validated apart from the workflow and lens", () => {
  const now = 10_000;
  const lens = parseWorkflowEntry(ORCHESTRATION_TICKET_ENTRY)!.lens;
  const beat = (orchestration: unknown) => parseHeartbeat({ ...core, state: "running", stateSince: now, updatedAt: now, lens, orchestration }, "api")!;
  const run = parseEntryOrchestration({ orchestration: { tickets: [{ id: "web-002" }], goal: "Choose a direction" } });
  assert.deepEqual(beat(run).orchestration, { ticketIds: ["web-002"], goal: "Choose a direction" });
  for (const goal of [undefined, 7, " ", "x".repeat(121)]) {
    assert.deepEqual(beat({ ticketIds: ["web-002"], goal }).orchestration, { ticketIds: ["web-002"] });
  }
  for (const bad of [{ ticketIds: [] }, { ticketIds: ["web-002", "web-002"] }, { ticketIds: ["web-002", ""] }, { tickets: [{ id: "web-002" }] }, "web-002"]) {
    const parsed = beat(bad);
    assert.equal(parsed.orchestration, undefined, JSON.stringify(bad));
    assert.deepEqual(parsed.lens, lens);
  }
});

test("computed status keeps the orchestration for a stopped session until a fresh heartbeat drops it", () => {
  const now = 10_000;
  const session = managedSession("api", { status: "running" });
  const heartbeat = parseHeartbeat({ ...core, state: "running", stateSince: now - 100, updatedAt: now, orchestration: { ticketIds: ["web-002"] } }, "api")!;
  const updated = applyComputedStatus(session, { status: "running" }, now, heartbeat);
  assert.deepEqual(updated.orchestration, { ticketIds: ["web-002"] });
  const stale = applyComputedStatus({ ...updated, status: "stopped" }, { status: "stopped" }, now + 60_000, { ...heartbeat, updatedAt: 0 });
  assert.deepEqual(stale.orchestration, { ticketIds: ["web-002"] });
  const { orchestration: _orchestration, ...without } = heartbeat;
  assert.equal(applyComputedStatus(updated, { status: "running" }, now, without).orchestration, undefined);
});

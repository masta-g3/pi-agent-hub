import test from "node:test";
import assert from "node:assert/strict";
import { parseSessionContext } from "../src/core/session-context.js";

test("generic context accepts bounded optional fields and ignores unknown fields", () => {
  assert.deepEqual(parseSessionContext({
    version: 1,
    updatedAt: 12,
    ticket: { id: "metadata-redesign-001", subtitle: " Simplify   session context ", description: "One outcome.", future: true },
    attention: { requestId: " request-42 ", kind: "question", text: " Choose rollout order ", confidence: 0.9 },
    future: {},
  }), {
    version: 1,
    updatedAt: 12,
    ticket: { id: "metadata-redesign-001", subtitle: "Simplify session context", description: "One outcome." },
    attention: { requestId: "request-42", kind: "question", text: "Choose rollout order" },
  });
  assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1 }), { version: 1, updatedAt: 1 });
});

test("a handoff keeps its bounded suggested reply; a malformed one is dropped and a question has none", () => {
  const base = { requestId: "r1", kind: "ready", text: "Review it" };
  const parse = (attention: object) => parseSessionContext({ version: 1, updatedAt: 1, attention })?.attention;
  for (const kind of ["ready", "blocked"]) assert.deepEqual(parse({ ...base, kind, reply: " Yes,\n commit   it. " }), { ...base, kind, reply: "Yes, commit it." });
  assert.equal(parse({ ...base, reply: "x".repeat(150) })?.reply?.length, 150);
  for (const reply of ["x".repeat(151), " \n ", 5]) assert.deepEqual(parse({ ...base, reply }), base);
  assert.deepEqual(parse({ ...base, kind: "question", reply: "Yes" }), { ...base, kind: "question" });
});

test("handoff attention accepts bounded recommendation and raw artifact fields", () => {
  const base = { requestId: "r1", kind: "ready", text: "Review it" };
  assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, recommendation: " Commit   it ", artifact: " /tmp/agent  work/v.md " } })?.attention, {
    ...base, recommendation: "Commit it", artifact: "/tmp/agent  work/v.md",
  });
  for (const artifact of ["/tmp/\u001b[31mx", "/tmp/\u0007bell", "/tmp/a\tb", "x".repeat(1_025), " "]) {
    assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, artifact } })?.attention, base);
  }
  assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, recommendation: "x".repeat(151) } })?.attention, base);
  assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: base })?.attention, base);
});

test("attention accepts a bounded one-line title and drops a malformed one without hiding the request", () => {
  const base = { requestId: "r1", kind: "ready", text: "Review it" };
  assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, title: " PR #6   ready " } })?.attention, { ...base, title: "PR #6 ready" });
  assert.equal(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, title: "x".repeat(80) } })?.attention?.title?.length, 80);
  for (const title of ["x".repeat(81), " ", 7]) {
    assert.deepEqual(parseSessionContext({ version: 1, updatedAt: 1, attention: { ...base, title } })?.attention, base);
  }
});

test("generic context accepts producer-neutral worktree-only snapshots", () => {
  const parsed = parseSessionContext({
    version: 1,
    updatedAt: 4,
    worktree: {
      version: 1,
      recordId: "task-1",
      producer: "alternative-producer",
      revision: 2,
      updatedAt: 3,
      repositories: [{ sourcePath: "/src/repo", worktreePath: "/work/repo", branch: "feature/x", role: "primary", state: "awaiting-merge" }],
    },
  });
  assert.equal(parsed?.worktree?.producer, "alternative-producer");
  assert.equal(parsed?.worktree?.repositories?.[0]?.state, "awaiting-merge");
});

test("generic context requires absolute source and worktree paths", () => {
  const lifecycle = {
    version: 1,
    recordId: "task-1",
    producer: "rules",
    revision: 1,
    updatedAt: 4,
    repositories: [{ sourcePath: "/src/repo", worktreePath: "/work/repo", branch: "feature/x", role: "primary", state: "active" }],
  };
  assert.equal(parseSessionContext({ version: 1, updatedAt: 4, worktree: { ...lifecycle, repositories: [{ ...lifecycle.repositories[0], sourcePath: "src/repo" }] } })?.worktree, undefined);
  assert.equal(parseSessionContext({ version: 1, updatedAt: 4, worktree: { ...lifecycle, repositories: [{ ...lifecycle.repositories[0], worktreePath: "work/repo" }] } })?.worktree, undefined);
  assert.equal(parseSessionContext({ version: 1, updatedAt: 4, worktree: lifecycle })?.worktree?.repositories?.[0]?.worktreePath, "/work/repo");
});

test("generic context isolates malformed worktree decoration and accepts reset tombstones", () => {
  const isolated = parseSessionContext({ version: 1, updatedAt: 4, ticket: { id: "T-1" }, worktree: { version: 1, recordId: "bad" } });
  assert.equal(isolated?.ticket?.id, "T-1");
  assert.equal(isolated?.worktree, undefined);
  const reset = parseSessionContext({ version: 1, updatedAt: 5, worktree: { version: 1, recordId: "task-1", producer: "rules", revision: 3, updatedAt: 5, cleared: true } });
  assert.equal(reset?.worktree?.cleared, true);
});

test("generic context rejects malformed versions, fields, and text bounds", () => {
  for (const value of [
    undefined,
    { version: 2, updatedAt: 1 },
    { version: 1, updatedAt: Number.NaN },
    { version: 1, updatedAt: 1, ticket: {} },
    { version: 1, updatedAt: 1, ticket: { id: "x".repeat(81) } },
    { version: 1, updatedAt: 1, ticket: { id: "x", subtitle: "x".repeat(65) } },
    { version: 1, updatedAt: 1, attention: { kind: "waiting", text: "Choose" } },
    { version: 1, updatedAt: 1, attention: { requestId: " ", kind: "ready", text: "Choose" } },
    { version: 1, updatedAt: 1, attention: { requestId: "x".repeat(65), kind: "ready", text: "Choose" } },
    { version: 1, updatedAt: 1, attention: { kind: "ready", text: "x".repeat(151) } },
  ]) assert.equal(parseSessionContext(value), undefined);
});

test("progress goal accepts 80 Unicode characters and rejects invalid values", () => {
  const parse = (progress: unknown) => parseSessionContext({ version: 1, updatedAt: 1, progress })?.progress;
  assert.deepEqual(parse({ goal: " Debug   limits ", updatedAt: 2 }), { goal: "Debug limits", updatedAt: 2 });
  assert.equal(parse({ goal: "😀".repeat(80), updatedAt: 2 })?.goal, "😀".repeat(80));
  for (const goal of ["x".repeat(81), 42, " "]) assert.equal(parse({ goal, done: "Read source", updatedAt: 2 }), undefined);
});

test("progress ignores legacy done and next without affecting ticket or attention", () => {
  const ticket = { id: "ticket-1" };
  const attention = { kind: "question", text: "Choose", requestId: "r-1" };
  const parse = (progress: unknown) => parseSessionContext({ version: 1, updatedAt: 1, ticket, attention, progress });
  const legacy = { done: "Wrote the parser", next: "Run tests", updatedAt: 5 };
  assert.deepEqual(parse({ ...legacy, goal: "Ship parser" })?.progress, { goal: "Ship parser", updatedAt: 5 });
  for (const progress of [legacy, { updatedAt: 5 }, { goal: "Ship parser", updatedAt: Number.NaN }, { goal: "Ship parser" }, "Wrote", 3]) {
    const context = parse(progress);
    assert.equal(context?.progress, undefined, JSON.stringify(progress));
    // Invalid progress never hides the ticket or the request.
    assert.deepEqual(context?.ticket, ticket);
    assert.deepEqual(context?.attention, attention);
  }
});

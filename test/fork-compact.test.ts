import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { detachedReset, forkResetReady, verifyDetachedReset } from "../src/extension/fork-compact.js";

const attempt = "571b5a3d-55fa-4c90-b5cc-fc2f907785d1";
const entry = (customType: string, data: unknown) => ({ type: "custom", customType, data });
const context = () => entry("pi-agent-hub-context", { version: 1, updatedAt: 1 });
const workflow = () => entry("workflow-runtime", { updatedAt: 1, steps: [{ id: "build", short: "B", label: "Build" }] });
const receipt = (data = {}) => entry("workflow-runtime-reset", { version: 1, id: attempt, status: "ready", ...data });

test("detached reset is synchronous, attempt-bound and never mutates the prefix", () => {
  const bus = new EventEmitter();
  const events = { emit: bus.emit.bind(bus), on(name: string, cb: (data: unknown) => void) { bus.on(name, cb); return () => bus.off(name, cb); } };
  const digest = "a".repeat(64);
  const prefix = [entry("workflow-runtime", { ticketId: "ticket-042", orchestration: {} }), receipt()];
  const original = structuredClone(prefix);
  const request = () => detachedReset(events, prefix, attempt, digest);
  assert.deepEqual(detachedReset(events, [entry("other", {})], attempt, digest), []);
  assert.throws(request, /workflow package/);
  const reply = (patch = {}) => bus.emit("pi-agent-hub:fork-reset-ready", { version: 1, id: attempt, digest, entries: [context(), workflow(), receipt()], ...patch });
  for (const patch of [{ digest: "old" }, { id: "wrong" }, { entries: [workflow(), context(), receipt()] }]) {
    bus.once("pi-agent-hub:fork-reset", () => reply(patch));
    assert.throws(request, /workflow package/);
  }
  bus.once("pi-agent-hub:fork-reset", () => { reply(); reply(); });
  assert.throws(request, /workflow package/);
  bus.once("pi-agent-hub:fork-reset", data => { assert.deepEqual(data, { version: 1, id: attempt, digest }); reply(); });
  assert.equal(request().length, 3);
  assert.deepEqual(prefix, original);
  assert.equal(bus.listenerCount("pi-agent-hub:fork-reset-ready"), 0);
  for (const field of ["orchestration", "heldStep", "stepFacts", "worktreeRecord", "execution", "ticketId", "lens"]) {
    const dirty = workflow();
    Object.assign(dirty.data as object, { [field]: {} });
    assert.throws(() => verifyDetachedReset(prefix, [context(), dirty, receipt()], attempt), /workflow package/);
  }
  const hidden = entry("workflow-runtime", { updatedAt: 1, steps: [{ id: "build", short: "B", ticketId: "old" }] });
  assert.throws(() => verifyDetachedReset(prefix, [context(), hidden, receipt()], attempt), /workflow package/);
  const marker = { version: 1, recordId: "known", producer: "rules", revision: 3, updatedAt: 2, cleared: true };
  const tracked = [entry("pi-agent-hub-context", { version: 1, updatedAt: 2, worktree: marker })];
  const clear = (worktree: unknown) => verifyDetachedReset(tracked, [entry("pi-agent-hub-context", { version: 1, updatedAt: 3, worktree }), workflow(), receipt()], attempt);
  assert.throws(() => clear(marker), /workflow package/);
  assert.throws(() => clear({ ...marker, revision: 4, recordId: "wrong" }), /workflow package/);
  clear({ ...marker, revision: 4 });
  // Only the package that wrote the worktree note may clear it.
  assert.throws(() => clear({ ...marker, revision: 4, producer: "other" }), /workflow package/);
  const others = [entry("pi-agent-hub-context", { version: 1, updatedAt: 2, worktree: { ...marker, producer: "other" } })];
  const reset = (producer: string) => verifyDetachedReset(others, [entry("pi-agent-hub-context", { version: 1, updatedAt: 3, worktree: { ...marker, revision: 4, producer } }), workflow(), receipt()], attempt);
  reset("other");
  assert.throws(() => reset("rules"), /workflow package/);
});

test("reset readiness requires a matching receipt after both cleared producer snapshots", () => {
  assert.equal(forkResetReady([], attempt), false);
  assert.equal(forkResetReady([context(), workflow()], attempt), false);
  assert.equal(forkResetReady([receipt()], attempt), false);
  assert.equal(forkResetReady([receipt(), context(), workflow()], attempt), false);
  assert.equal(forkResetReady([context(), workflow(), receipt()], attempt), true);
  for (const data of [{ id: "another-attempt" }, { version: 2 }, { status: "pending" }]) {
    assert.equal(forkResetReady([context(), workflow(), receipt(data)], attempt), false);
  }
});

test("reset readiness rejects contradictory or malformed snapshots, including relinking after receipt", () => {
  for (const data of [null, [], {}, { version: 2, updatedAt: 1 }, { version: 1, updatedAt: 1, ticket: { id: "old-001" } }, { version: 1, updatedAt: 1, attention: { kind: "ready" } }]) {
    assert.equal(forkResetReady([entry("pi-agent-hub-context", data), workflow(), receipt()], attempt), false);
    assert.equal(forkResetReady([context(), workflow(), receipt(), entry("pi-agent-hub-context", data)], attempt), false);
  }
  for (const field of ["ticketId", "activeStep", "plan", "execution", "activity", "currentStepComplete", "activeMode"]) {
    const linked = entry("workflow-runtime", { updatedAt: 1, [field]: "old-task" });
    assert.equal(forkResetReady([context(), linked, receipt()], attempt), false);
    assert.equal(forkResetReady([context(), workflow(), receipt(), linked], attempt), false);
  }
  assert.equal(forkResetReady([context(), workflow(), receipt(), context(), workflow()], attempt), true);
});

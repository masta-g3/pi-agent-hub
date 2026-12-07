import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import { heartbeatDir, heartbeatPath } from "../src/core/paths.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { ManagedSession, SessionsRegistry } from "../src/core/types.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";

function session(id: string, overrides: Partial<ManagedSession> = {}): ManagedSession {
  return { id, title: id, cwd: `/tmp/${id}`, group: "default", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: 1, updatedAt: 1, ...overrides };
}

const text = (view: SessionsView, width = 120) => stripAnsi(view.render(width).join("\n"));
const saved = async (id: string) => (await loadRegistry()).sessions.find((row) => row.id === id);

async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail("condition not reached");
}

async function setup(sessions: ManagedSession[], actions: ConstructorParameters<typeof SessionsView>[2] = {}) {
  const registry: SessionsRegistry = { version: 1, sessions };
  await updateRegistry(() => registry);
  const controller = new SessionsController(registry, async () => "present");
  const calls: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    attachOutsideTmux: async (tmux) => { calls.push(`attach:${tmux}`); },
    switchInsideTmux: async (tmux) => { calls.push(`switch:${tmux}`); return { kind: "switched" } as never; },
    acknowledgeSession: (id, requestId, dismiss) => { calls.push(`ack:${id}`); return controller.acknowledgeSession(id, Date.now(), requestId, dismiss); },
    ...actions,
  });
  view.render(120);
  return { controller, view, calls };
}

test("B shows a receipt; z restores, reveals, and empties the single entry", async () => {
  const { controller, view, calls } = await setup([session("api", { title: "Checkout flow" }), session("other")]);
  assert.equal(controller.selectSession("api"), true);

  view.handleInput("B");
  await until(() => /z Undo · Backlog → Checkout flow/.test(text(view)));
  assert.equal((await saved("api"))?.bucket, "backlog");

  view.handleInput("?");
  view.handleInput("\x1b");
  view.handleInput("z");
  await until(() => /Undone · Backlog → Checkout flow/.test(text(view)));
  assert.equal((await saved("api"))?.bucket, undefined);
  assert.equal(controller.selected()?.id, "api");
  assert.deepEqual(calls.filter((call) => !call.startsWith("ack:")), []);

  view.handleInput("z");
  assert.match(text(view), /nothing to undo/);
});

test("Archive Done, Restore, and Move group each undo exactly", async () => {
  const { controller, view } = await setup([session("api", { group: "core", order: 3 })]);
  controller.selectSession("api");

  view.handleInput("A");
  view.handleInput("d");
  await until(() => /z Undo · Archived · Done → api/.test(text(view)));
  assert.equal((await saved("api"))?.closure, "done");
  view.handleInput("z");
  await until(() => /Undone · Archived · Done → api/.test(text(view)));
  assert.equal((await saved("api"))?.closure, undefined);
  assert.equal((await saved("api"))?.bucket, undefined);

  await controller.closeSession("api", "abandoned", {});
  controller.selectSession("api");
  view.handleInput("U");
  await until(() => /z Undo · Reopened → api/.test(text(view)));
  assert.equal((await saved("api"))?.closure, undefined);
  view.handleInput("z");
  await until(() => /Undone · Reopened → api/.test(text(view)));
  assert.equal((await saved("api"))?.closure, "abandoned");
  assert.equal((await saved("api"))?.bucket, "archived");

  await controller.restoreSessionBucket("api");
  controller.selectSession("api");
  view.handleInput("g");
  for (const char of "backend") view.handleInput(char);
  view.handleInput("\r");
  await until(() => /z Undo · Group backend → api/.test(text(view)));
  assert.equal((await saved("api"))?.group, "backend");
  view.handleInput("z");
  await until(() => /Undone · Group backend → api/.test(text(view)));
  assert.equal((await saved("api"))?.group, "core");
  assert.equal((await saved("api"))?.order, 3);
});

test("Mark read undo returns the explicit request to NEEDS YOU", async () => {
  const now = Date.now();
  await mkdir(heartbeatDir(), { recursive: true });
  await writeFile(heartbeatPath("api"), `${JSON.stringify({
    managedSessionId: "api", cwd: "/tmp/api", piSessionId: "pi-1", state: "waiting", stateSince: 10, updatedAt: now,
    context: { version: 1, updatedAt: now, attention: { requestId: "req-1", kind: "blocked", text: "Need a schema decision" } },
  })}\n`, "utf8");
  const { controller, view } = await setup([session("api", { status: "waiting", piSessionId: "pi-1" })]);
  await controller.refresh(now);
  controller.selectSession("api");
  assert.match(text(view), /NEEDS YOU/);

  view.handleInput("a");
  await until(() => /z Undo · Marked read → api/.test(text(view)));
  assert.equal((await saved("api"))?.dismissedRequestId, "req-1");
  assert.doesNotMatch(text(view), /NEEDS YOU/);

  view.handleInput("z");
  await until(() => /Undone · Marked read → api/.test(text(view)));
  assert.equal((await saved("api"))?.dismissedRequestId, undefined);
  assert.equal((await saved("api"))?.status, "waiting");
  assert.match(text(view), /NEEDS YOU/);
});

test("a newer change replaces the entry and a changed session refuses undo", async () => {
  const { controller, view } = await setup([session("api"), session("web")]);
  controller.selectSession("api");
  view.handleInput("B");
  await until(() => /z Undo · Backlog → api/.test(text(view)));
  controller.selectSession("web");
  view.handleInput("B");
  await until(() => /z Undo · Backlog → web/.test(text(view)));
  view.handleInput("z");
  await until(() => /Undone · Backlog → web/.test(text(view)));
  assert.equal((await saved("web"))?.bucket, undefined);
  assert.equal((await saved("api"))?.bucket, "backlog");

  controller.selectSession("api");
  view.handleInput("U");
  await until(() => /z Undo · Active → api/.test(text(view)));
  await updateRegistry((latest) => ({ ...latest, sessions: latest.sessions.map((row) => row.id === "api" ? { ...row, bucket: "archived" as const, bucketChangedAt: 99 } : row) }));
  view.handleInput("z");
  await until(() => /api changed since; nothing undone/.test(text(view)));
  assert.equal((await saved("api"))?.bucket, "archived");
  view.handleInput("z");
  assert.match(text(view), /nothing to undo/);
});

test("undo works after B empties the workflow board", async () => {
  const { controller, view } = await setup([session("api")], { initialViewState: { grouping: "stage" } });
  controller.selectSession("api");
  view.handleInput("B");
  await until(() => /z Undo · Backlog → api/.test(text(view)));
  assert.match(text(view), /No Active sessions\./);
  view.handleInput("z");
  await until(() => /Undone · Backlog → api/.test(text(view)));
  assert.equal((await saved("api"))?.bucket, undefined);
});

test("z stays literal in the filter, palette, and reply editor", async () => {
  const live = session("api", { status: "idle", piSessionId: "pi-api", interaction: { version: 1, instanceId: "instance" } } as Partial<ManagedSession>);
  const sent: string[] = [];
  const { controller, view } = await setup([live, session("web")], {
    interactionTarget,
    loadInteractionState: async () => ({ questionProtocol: true, pending: [], messageDelivery: "idle" }),
    sendMessage: async (_target, message) => { sent.push(message); },
  });
  controller.selectSession("web");
  view.handleInput("B");
  await until(() => /z Undo · Backlog → web/.test(text(view)));

  view.handleInput("/");
  view.handleInput("z");
  assert.match(text(view), /FILTERING.*z/);
  view.handleInput("\x1b");

  view.handleInput(":");
  view.handleInput("z");
  assert.match(text(view), /: z/);
  assert.equal((await saved("web"))?.bucket, "backlog");
  view.handleInput("\x7f");
  for (const char of "undo") view.handleInput(char);
  assert.match(text(view), /Undo: Backlog → web/);
  view.handleInput("\x1b");

  controller.selectSession("api");
  view.render(120);
  await view.refreshInteraction();
  view.handleInput("p");
  view.handleInput("z");
  view.handleInput("\r");
  await until(() => sent.length === 1);
  assert.deepEqual(sent, ["z"]);
  assert.equal((await saved("web"))?.bucket, "backlog");
});

async function beat(id: string, now: number, stateSince: number, attention?: Record<string, unknown>, contextUpdatedAt = now): Promise<void> {
  await mkdir(heartbeatDir(), { recursive: true });
  await writeFile(heartbeatPath(id), `${JSON.stringify({
    managedSessionId: id, cwd: `/tmp/${id}`, piSessionId: "pi-1", state: "waiting", stateSince, updatedAt: now,
    ...(attention ? { context: { version: 1, updatedAt: contextUpdatedAt, attention } } : {}),
  })}\n`, "utf8");
}

test("a session opened before can mark a new question or blocker read, and it leaves NEEDS YOU", async () => {
  for (const kind of ["question", "blocked"] as const) {
    const now = Date.now();
    // Opened at 50, turn ended at 10: the row is idle, and the producer has since asked something new.
    await beat("api", now, 10, { requestId: `req-${kind}`, kind, text: "Need a decision" });
    const { controller, view } = await setup([session("api", { piSessionId: "pi-1", acknowledgedAt: 50 })]);
    await controller.refresh(now);
    controller.selectSession("api");
    assert.equal(controller.selected()?.status, "idle");
    assert.match(text(view), /NEEDS YOU/);

    view.handleInput("a");
    await until(() => /z Undo · Marked read → api/.test(text(view)));
    assert.equal((await saved("api"))?.dismissedRequestId, `req-${kind}`);
    assert.doesNotMatch(text(view), /NEEDS YOU/);
  }
});

test("opening a handoff records its ID, so a republished handoff stays read and a new ID shows again", async () => {
  const now = Date.now();
  await beat("api", now, 10, { requestId: "req-1", kind: "ready", text: "Review the result" });
  const { controller, view, calls } = await setup([session("api", { status: "waiting", piSessionId: "pi-1" })]);
  await controller.refresh(now);
  controller.selectSession("api");
  assert.match(text(view), /NEEDS YOU/);

  view.handleInput("\r");
  await until(() => calls.some((call) => call.startsWith("switch:") || call.startsWith("attach:")));
  assert.equal((await saved("api"))?.dismissedRequestId, "req-1");

  // Same request, newer context time (a progress note): still read.
  await beat("api", now + 5_000, 10, { requestId: "req-1", kind: "ready", text: "Review the result", progress: "checks passed" }, now + 5_000);
  await controller.refresh(now + 5_000);
  assert.doesNotMatch(text(view), /NEEDS YOU/);

  await beat("api", now + 6_000, 10, { requestId: "req-2", kind: "ready", text: "Review the second result" }, now + 6_000);
  await controller.refresh(now + 6_000);
  assert.match(text(view), /NEEDS YOU/);
});

test("Enter reads an idle handoff without an ID", async () => {
  const now = Date.now();
  await beat("api", now, 10, { kind: "ready", text: "Review the result" });
  const { controller, view, calls } = await setup([session("api", { piSessionId: "pi-1", acknowledgedAt: 50 })]);
  await controller.refresh(now);
  controller.selectSession("api");
  assert.match(text(view), /NEEDS YOU/);
  view.handleInput("\r");
  await until(() => calls.some((call) => call.startsWith("switch:") || call.startsWith("attach:")));
  assert.ok(calls.includes("ack:api"));
  assert.doesNotMatch(text(view), /NEEDS YOU/);
});

test("a Mark read that showed no request refuses one that arrived since", async () => {
  const now = Date.now();
  await beat("api", now, 10, { requestId: "req-new", kind: "ready", text: "Arrived after the page loaded" });
  const { controller } = await setup([session("api", { status: "waiting", piSessionId: "pi-1" })]);
  await controller.refresh(now);
  await assert.rejects(controller.acknowledgeSession("api", now + 1, undefined, true, { piSessionId: "pi-1" }), /Request changed/);
  assert.equal((await saved("api"))?.dismissedRequestId, undefined);
  assert.equal((await saved("api"))?.acknowledgedAt, undefined);
});

test("opening a question or blocker does not dismiss it", async () => {
  const now = Date.now();
  await beat("api", now, 10, { requestId: "req-b", kind: "blocked", text: "Need access" });
  const { controller, view, calls } = await setup([session("api", { status: "waiting", piSessionId: "pi-1" })]);
  await controller.refresh(now);
  controller.selectSession("api");
  view.handleInput("\r");
  await until(() => calls.some((call) => call.startsWith("switch:") || call.startsWith("attach:")));
  assert.equal((await saved("api"))?.dismissedRequestId, undefined);
  assert.match(text(view), /NEEDS YOU/);
});

test("Mark read hides a request without an ID on an idle row", async () => {
  const now = Date.now();
  await beat("api", now, 10, { kind: "ready", text: "Review the result" });
  const { controller, view } = await setup([session("api", { piSessionId: "pi-1", acknowledgedAt: 50 })]);
  await controller.refresh(now);
  controller.selectSession("api");
  assert.equal(controller.selected()?.status, "idle");
  assert.match(text(view), /NEEDS YOU/);

  view.handleInput("a");
  await until(() => /z Undo · Marked read → api/.test(text(view)));
  assert.equal((await saved("api"))?.dismissedRequestId, undefined);
  assert.doesNotMatch(text(view), /NEEDS YOU/);
});

test("Mark read, then the same request republished, then Undo restores the request", async () => {
  const now = Date.now();
  await beat("api", now, 10, { requestId: "req-1", kind: "ready", text: "Review the result" });
  const { controller, view } = await setup([session("api", { status: "waiting", piSessionId: "pi-1" })]);
  await controller.refresh(now);
  controller.selectSession("api");

  view.handleInput("a");
  await until(() => /z Undo · Marked read → api/.test(text(view)));
  await beat("api", now + 5_000, 10, { requestId: "req-1", kind: "ready", text: "Review the result" }, now + 5_000);
  await controller.refresh(now + 5_000);
  assert.doesNotMatch(text(view), /NEEDS YOU/);

  view.handleInput("z");
  await until(() => /Undone · Marked read → api/.test(text(view)));
  assert.equal((await saved("api"))?.dismissedRequestId, undefined);
  assert.match(text(view), /NEEDS YOU/);
});

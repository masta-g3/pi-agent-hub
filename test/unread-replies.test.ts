import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { SessionsController } from "../src/app/controller.js";
import { unreadReplyReader } from "../src/app/unread-replies.js";
import { observeAttentionDelivery, createAttentionDeliveryState } from "../src/app/attention-delivery.js";
import { rowLead } from "../src/core/row-lead.js";
import { loadRegistry, updateRegistry } from "../src/core/registry.js";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import type { RuntimeSession, SessionAttention } from "../src/core/types.js";
import { renderSessions } from "../src/tui/layout.js";
import { buildRenderModel, needsYouOwners, otherRequestCounts, type BuildRenderModelInput } from "../src/tui/render-model.js";
import { placementReason } from "../src/tui/status-evidence.js";
import { buildInboxSnapshot } from "../src/web/inbox.js";
import { heartbeatPath } from "../src/core/paths.js";
import { withTempHubDir } from "./helpers.js";

const NOW = 1_800_000_000_000;
const row = (id: string, extra: Partial<RuntimeSession> = {}): RuntimeSession => ({
  id, title: `Title ${id}`, group: "hub", cwd: `/tmp/${id}`, status: "waiting", createdAt: 1, updatedAt: 1, tmuxSession: `pi-${id}`, piSessionId: `pi-${id}`, lastActivityAt: NOW - 60_000, ...extra,
});
const asks = (kind: SessionAttention["kind"], text: string) => ({ context: { version: 1 as const, updatedAt: NOW, attention: { kind, requestId: `r-${text}`, text } } });
const model = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => buildRenderModel({ sessions, width: 120, height: 60, now: NOW, guidanceHidden: true, ...input });
const tiers = (sessions: RuntimeSession[]) => Object.fromEntries(model(sessions).sections.flatMap((section) => section.groups.flatMap((group) => group.sessions.map((item) => [item.id, section.key]))));
const text = (sessions: RuntimeSession[], input: Partial<BuildRenderModelInput> = {}) => {
  const layout = renderSessions(model(sessions, input));
  return layout.lines.map((line) => stripVTControlCharacters(line).slice(0, layout.listWidth || undefined).trimEnd());
};

test("only a plain unread reply of an Active parent joins the requests", () => {
  const sessions = [
    row("reply"),
    row("interrupted", { turnEnd: { kind: "interrupted", what: "turn" } }),
    row("read", { status: "idle" }),
    row("failed", { turnEnd: { kind: "failed" } }),
    row("fresh", { unopened: true }),
    row("parked", { bucket: "backlog" }),
    row("filed", { bucket: "archived" }),
    row("later", { ...asks("question", "Which?"), deferred: true }),
    row("helped"), row("helper", { kind: "subagent", parentId: "helped", status: "running" }),
    row("orphan", { kind: "subagent", parentId: "gone" }),
  ];
  const { helper: _helper, ...placed } = tiers(sessions);
  assert.deepEqual(placed, {
    reply: "needs-you", interrupted: "needs-you", read: "quiet", failed: "health", fresh: "new", parked: "quiet",
    filed: "archived", later: "quiet", helped: "active", orphan: "quiet",
  });
  assert.equal(placementReason({ kind: "unread-reply", ownerId: "reply", ownerTitle: "Reply" }, "reply"), "unread reply");
});

test("replies follow every request, newest first, and are never counted as one", () => {
  const present = { statusEvidence: { tmux: { state: "present" } } } as Partial<RuntimeSession>;
  const sessions = [
    row("old", { lastActivityAt: NOW - 90_000, ...present }), row("new", { lastActivityAt: NOW - 1_000, ...present }),
    row("done", { ...asks("ready", "Look"), lastActivityAt: NOW - 95_000, ...present }), row("which", { ...asks("question", "Which?"), lastActivityAt: NOW - 99_000, ...present }),
  ];
  const built = model(sessions);
  assert.deepEqual(built.sections[0]!.groups[0]!.sessions.map((item) => item.id), ["which", "done", "new", "old"]);
  assert.deepEqual(needsYouOwners(sessions).map((item) => item.id), ["which", "done"]);
  assert.deepEqual([...otherRequestCounts(sessions).values()].sort(), [1, 1, 2, 2]);
  assert.deepEqual(built.cockpitNavigation[0], { tier: "needs-you", ownerCount: 4, replyCount: 2, firstOwnerId: "which", selected: true });
  const snapshot = buildInboxSnapshot(sessions, NOW);
  assert.equal(snapshot.requestCount, 2);
  assert.deepEqual(snapshot.tiers.map(({ tier, sessions: rows }) => [tier, rows.map((item) => item.id)]), [["needs-you", ["which", "done", "new", "old"]]]);
  const delivery = createAttentionDeliveryState([row("new", { status: "running" })], NOW, 0);
  assert.deepEqual(observeAttentionDelivery(delivery, [row("new")], NOW + 1_000, 0).fresh, [], "a reply sends no notification");
});

test("the heading counts replies apart, a gap parts them, and a reply reads as an ordinary row with its first line", () => {
  const reply = { reply: "Yes, that works. I would start with the list." };
  for (const width of [30, 60, 120]) {
    const lines = text([row("a", reply), row("b"), row("which", asks("question", "Which?"))], { width });
    assert.match(lines.find((line) => line.includes("FOR YOU"))!, /FOR YOU 1 · 2 replies /, `width ${width}`);
  }
  const lines = text([row("a", reply), row("which", asks("question", "Which?"))]);
  const at = lines.findIndex((line) => line.includes("Title a"));
  assert.equal(lines[at - 1], "", lines.join("\n"));
  assert.match(lines[at + 1]!, /^ {4}Yes, that works\. I would start/);
  assert.match(text([row("a")]).find((line) => line.includes("FOR YOU"))!, /FOR YOU 1 reply /, "no request, no zero");
  assert.match(stripVTControlCharacters(renderSessions(model([row("a")], { pinSlots: ["a"] })).lines[0]!), /^(?!.*needs you)/);
});

test("a reply leads the row over its step and task, never over what still holds it up", () => {
  const facts = { live: false, reply: "Done.", stepper: true, task: "Ship it" };
  assert.deepEqual(rowLead(facts), { kind: "reply", text: "Done." });
  assert.equal(rowLead({ ...facts, turnEnd: { kind: "interrupted", what: "turn" } })?.kind, "turn-end");
  assert.equal(rowLead({ ...facts, waiting: { helpers: [{ name: "scout" }] } })?.kind, "waiting");
  assert.equal(rowLead({ ...facts, stale: "5m" })?.kind, "stale");
  const session = buildInboxSnapshot([row("a", { reply: "Done." })], NOW).tiers[0]!.sessions[0]!;
  assert.deepEqual(session.line, { kind: "reply", text: "Done." });
});

test("each ended turn is read once, a silent bridge again later, and the text stays in memory", async () => {
  await withTempHubDir("hub-replies-", async () => {
    const id = "talk";
    const beat = async (stateSince: number, now: number, state = "waiting") => {
      await mkdir(dirname(heartbeatPath(id)), { recursive: true });
      await writeFile(heartbeatPath(id), JSON.stringify({ managedSessionId: id, cwd: "/tmp/talk", piSessionId: "pi-talk", state, stateSince, updatedAt: now, interaction: { version: 1, instanceId: "bridge" } }));
    };
    await updateRegistry((registry) => ({ ...registry, sessions: [row(id)] }));
    const controller = new SessionsController(await loadRegistry(), async () => "present");
    let clock = NOW;
    let answer: () => Promise<Partial<SessionInteractionState>> = async () => { throw new Error("Session interaction unavailable"); };
    let loads = 0;
    let changes = 0;
    const read = unreadReplyReader(controller, async () => { loads += 1; return await answer() as SessionInteractionState; }, () => { changes += 1; }, () => clock);
    const shown = () => controller.snapshot().sessions[0]!.reply;

    await beat(NOW - 10, NOW);
    await controller.refresh(NOW);
    await read(); await read();
    assert.deepEqual([loads, shown()], [1, undefined], "a failed read waits before the next one");
    clock += 15_000;
    answer = async () => ({ lastMessage: "## The **answer**\n\nMore.", messageDelivery: "idle" });
    await Promise.all([read(), read()]);
    await read();
    assert.deepEqual([loads, changes, shown()], [2, 1, "The answer"]);
    assert.doesNotMatch(JSON.stringify(await loadRegistry()), /The answer/);

    // A new turn: the old words go at once, and an answer for the older turn is dropped.
    await beat(NOW + 20_000, NOW + 20_000);
    await controller.refresh(NOW + 20_000);
    assert.equal(shown(), undefined);
    let late!: (state: Partial<SessionInteractionState>) => void;
    answer = () => new Promise((resolve) => { late = resolve; });
    const reading = read();
    await beat(NOW + 30_000, NOW + 30_000);
    await controller.refresh(NOW + 30_000);
    late({ lastMessage: "Old words" });
    await reading;
    assert.equal(shown(), undefined);
    answer = async () => ({ lastMessage: "Next words", messageDelivery: "busy" });
    await read();
    assert.equal(shown(), undefined, "a session that works again keeps its words for the next turn");

    answer = async () => ({ messageDelivery: "idle" });
    await read();
    const before = loads;
    await read();
    assert.deepEqual([loads, shown()], [before, undefined], "a turn without words is not read again");
    await controller.touchSession(id, NOW + 31_000, {});
    assert.equal(controller.unreadReplies().length, 0);
  });
});

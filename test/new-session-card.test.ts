import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { SessionInteractionState } from "../src/core/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { stripAnsi } from "../src/tui/theme.js";
import { deferred, managedSession, tick } from "./helpers.js";

const api = `${homedir()}/Code/api`;
const fresh = (values: Partial<RuntimeSession> = {}) => managedSession("s", { title: "New one", cwd: api, status: "waiting", unopened: true, piSessionId: "pi", interaction: { version: 1, instanceId: "one" },
  model: { provider: "anthropic", id: "claude-opus-5-6", thinking: "high" }, ...values });
const EMPTY: SessionInteractionState = { answerChannel: "rpiv-events", questionProtocol: true, pending: [], messageDelivery: "idle" };

function setup(values: Partial<RuntimeSession> = {}, state: Partial<SessionInteractionState> = {}, options: { branch?: (cwd: string) => Promise<string | undefined>; more?: RuntimeSession[] } = {}) {
  const controller = new SessionsController({ version: 1, sessions: [fresh(values), ...(options.more ?? [])] });
  controller.selectSession("s");
  const live = { state: { ...EMPTY, ...state } as SessionInteractionState };
  const reads: string[] = [];
  let polls = 0;
  let now = 1_000_000;
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 40, now: () => now, interactionTarget,
    loadInteractionState: async () => { polls += 1; return live.state; },
    checkedOutBranch: async (cwd) => { reads.push(cwd); return options.branch ? options.branch(cwd) : "main"; } });
  const text = (width = 120) => stripAnsi(view.render(width).join("\n"));
  const poll = async () => { now += 2_000; text(); await view.refreshInteraction(); await tick(); return text(); };
  return { controller, live, reads, text, poll, throttled: () => view.refreshInteraction(), polls: () => polls };
}

test("a session nothing was said in shows its folder, branch and model", async () => {
  const hub = setup();
  assert.match(hub.text(), /nothing reported yet/, "before the first read");
  const shown = await hub.poll();
  assert.match(shown, /Ready for its first message/);
  assert.match(shown, /FOLDER +~\/Code\/api *\n[^\n]*BRANCH +main *\n[^\n]*MODEL +opus5\.6 high/);
  assert.doesNotMatch(shown, /nothing reported yet/);
  assert.match(hub.text(90), /Ready for its first message[^]*FOLDER[^]*BRANCH[^]*MODEL/);
  assert.deepEqual([...new Set(hub.reads)], [api]);
});

test("a worktree names its repository, several repositories their folders, and what is unknown is left out", async () => {
  const tree = await setup({ cwd: "/hub/worktrees/x", worktrees: [{ role: "primary", repoRoot: `${homedir()}/Code/shop`, path: "/hub/worktrees/x", branch: "feat/x" }] as unknown as RuntimeSession["worktrees"] }, {}, { branch: async () => "feat/x" }).poll();
  assert.match(tree, /FOLDER +~\/Code\/shop *\n[^\n]*BRANCH +feat\/x/);
  assert.match(await setup({ additionalCwds: ["/srv/docs"] }).poll(), /FOLDERS +~\/Code\/api *\n[^\n]* {5,}\/srv\/docs/);
  const bare = await setup({ model: undefined }, {}, { branch: async () => undefined }).poll();
  assert.match(bare, /Ready for its first message/);
  assert.doesNotMatch(bare, /BRANCH|MODEL/);
});

test("every other quiet session keeps a truthful line, and Git is not asked about it", async () => {
  for (const [values, state] of [
    [{ status: "stopped" }, {}],
    [{}, { eventAt: 900_000 }],
    [{}, { previousMessage: { text: "Earlier words" } }],
    [{}, { lastPrompt: "Fix it" }],
    [{}, { messageDelivery: "busy" }],
    [{}, { messageDelivery: undefined }],
    [{}, { queued: { messages: [{ text: "later", delivery: "followUp" }] } }],
    [{ closure: "done", bucket: "archived" }, {}],
    [{ context: { version: 1, updatedAt: 1, progress: { goal: "Ship it", updatedAt: 1 } } }, {}],
    [{ status: "running" }, {}],
    [{ status: "error", error: "boom" }, {}],
  ] as [Partial<RuntimeSession>, Partial<SessionInteractionState>][]) {
    const hub = setup(values, state);
    assert.doesNotMatch(await hub.poll(), /Ready for its first message/, JSON.stringify([values, state]));
    assert.deepEqual(hub.reads, [], JSON.stringify([values, state]));
  }
  const helper = managedSession("h", { kind: "subagent", parentId: "s", status: "running", agentName: "scout" });
  const parent = setup({}, {}, { more: [helper] });
  assert.doesNotMatch(await parent.poll(), /Ready for its first message/);
  assert.deepEqual(parent.reads, []);
});

test("the card goes with the first message, a late branch never reaches another session, and frames run no Git", async () => {
  const hub = setup();
  await hub.poll();
  hub.live.state = { ...EMPTY, lastPrompt: "Fix it", lastPromptAt: 1_000_000, messageDelivery: "busy" };
  assert.doesNotMatch(await hub.poll(), /Ready for its first message/);

  const gate = deferred<string>();
  const late = setup({}, {}, { branch: () => gate.promise, more: [managedSession("other", { title: "Other", status: "waiting", cwd: "/srv/other", piSessionId: "pi-o", interaction: { version: 1, instanceId: "o" } })] });
  await late.poll(); await late.poll();
  assert.equal(late.reads.length, 1, "one read at a time");
  late.controller.selectSession("other"); late.text();
  gate.resolve("mine"); await tick();
  assert.doesNotMatch(late.text(), /mine/);

  const still = setup();
  await still.poll();
  const before = still.reads.length;
  for (let call = 0; call < 5; call += 1) { await still.throttled(); await tick(); }
  assert.deepEqual([still.reads.length, still.polls()], [before, before], "a call that read no bridge reads no branch");
  for (let frame = 0; frame < 50; frame += 1) still.text();
  assert.equal(still.reads.length, before);
  assert.ok(before <= still.polls());
});

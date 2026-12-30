import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { ConversationReader, renderMarkdown } from "../src/tui/conversation.js";
import { createQuestionDialog, handleQuestionInput } from "../src/tui/question-dialog.js";
import { buildDashboardCommands, selectWorkspaceCommands } from "../src/tui/dashboard-commands.js";
import { validateDashboardShortcuts } from "../src/core/dashboard-shortcuts.js";
import { SelectedInteractionObserver } from "../src/tui/conversation.js";
import { renderQuestionPanel } from "../src/tui/question-dialog.js";
import { SessionsView } from "../src/tui/sessions-view.js";
import { SessionsController } from "../src/app/controller.js";
import { interactionTarget } from "../src/app/session-interaction.js";
import type { RuntimeSession } from "../src/core/types.js";
import type { ConversationPage } from "../src/core/conversation.js";
import type { SessionInteractionState, PendingQuestion } from "../src/core/session-interaction.js";
import { stripAnsi } from "../src/tui/theme.js";
import { tick } from "./helpers.js";
const target = { managedId: "a", piSessionId: "pi-a", instanceId: "instance-a" };
test("conversation markdown is control safe and width bounded", () => {
  for (const width of [40, 80, 119, 120, 159, 160, 200]) {
    const lines = renderMarkdown("# Hello\n\n界".repeat(100) + "\n```ts\n" + "long".repeat(100) + "\n```\x1b]52;c;secret\x07", width);
    assert.ok(lines.every(line => visibleWidth(line) <= width));
    assert.ok(!lines.join("\n").includes("52;c;secret"));
  }
});
test("a clipped message keeps its speaker visible without hiding the last content line", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", items: [{ id: "reply", role: "assistant", text: Array.from({ length: 30 }, (_, index) => `Line ${index}`).join("\n\n") }] });
  const lines = reader.render(40, 5).map(stripAnsi);
  assert.equal(lines[0], "  PI");
  assert.ok(lines.some(line => line.includes("Line 29")));
  assert.ok(lines.every(line => visibleWidth(line) <= 40));
});

test("speaker headers use labels without trailing rules", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", items: [
    { id: "u", role: "user", text: "Hello" },
    { id: "p", role: "assistant", text: "Hi" },
    { id: "q", role: "question", text: "Which?", toolCallId: "call" },
    { id: "a", role: "answer", text: "First", toolCallId: "call" },
  ] });
  const lines = reader.render(80, 40).map(stripAnsi);
  assert.deepEqual(lines.filter(line => /^  (YOU|PI)/.test(line)), ["  YOU", "  PI", "  PI · QUESTION", "  YOU · ANSWER"]);
  assert.ok(!lines.some(line => line.includes("─")));
  assert.ok(lines.includes(""), "message spacing stays intact");
});

test("reader preserves an item anchor during older insertion and append", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", items: [{ id: "2", role: "user", text: "second" }], before: "2" });
  reader.render(40, 5);
  reader.scroll(-1);
  reader.accept({ branchId: "b", revision: "1", items: [{ id: "1", role: "user", text: "first" }], before: "1" }, true);
  assert.equal(reader.anchor?.id, "2");
  reader.accept({ branchId: "other", revision: "2", items: [{ id: "3", role: "assistant", text: "replacement" }] });
  assert.deepEqual(reader.items.map(item => item.id), ["3"]);
});
test("final question submits immediately without a review screen", () => {
  const dialog = createQuestionDialog(target, "Login", { toolCallId: "call", params: { questions: [{ header: "Auth", question: "Which?", options: [{ label: "Email", description: "Link" }] }] } });
  assert.deepEqual(dialog.answers, []);
  assert.equal(handleQuestionInput(dialog, "\r"), "submit");
  assert.equal(dialog.page, 0);
  dialog.submitting = true;
  assert.equal(handleQuestionInput(dialog, "\r"), "changed");
});
test("question escape is local and empty multi selections are deliberate", () => {
  const dialog = createQuestionDialog(target, "Login", { toolCallId: "call", params: { questions: [{ header: "Auth", question: "Which?", options: [{ label: "Email", description: "Link" }], multiSelect: true }] } });
  assert.equal(handleQuestionInput(dialog, "\r"), "submit");
  assert.deepEqual(dialog.answers, [{ questionIndex: 0, kind: "multi", optionIndices: [] }]);
  assert.equal(handleQuestionInput(dialog, "\x1b"), "close");
});
test("conversation is optional and pinned panes refuse it; c is reserved", () => {
  assert.throws(() => validateDashboardShortcuts([{ key: "c", send: "hello" }]), /conflicts/);
  const commands = buildDashboardCommands({ sessions: [], pinState: { slots: ["a"], count: 1, capacity: 2, constrained: false } });
  const command = commands.find(command => command.id === "view:conversation");
  assert.equal(command?.enabled, false);
  assert.equal(command?.disabledReason, "Close pinned panes to use Conversation");
});


function liveSession(id: string): RuntimeSession {
  return { id, title: `Session ${id}`, group: "default", cwd: "/repo", tmuxSession: `tmux-${id}`, status: "idle", createdAt: 1, updatedAt: 1, piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: `instance-${id}` } };
}
const request: PendingQuestion = { toolCallId: "call", params: { questions: [{ header: "Auth", question: "Choose sign-in", options: [{ label: "Email", description: "Link", hasPreview: true }, { label: "Password", description: "Secret" }] }] } };
test("observer permits one request per target and drops state from the previous target", async () => {
  const observer = new SelectedInteractionObserver();
  let resolve!: (state: SessionInteractionState) => void;
  const reads: string[] = [];
  observer.setTarget(target);
  const pending = observer.poll(0, (bound) => { reads.push(bound.managedId); return new Promise(done => { resolve = done; }); });
  await observer.poll(5000, async (bound) => { reads.push(bound.managedId); return { questionProtocol: false, pending: [] }; });
  assert.deepEqual(reads, [target.managedId], "the same target waits for its request");
  // A hung request for the old target does not hold back the new one.
  observer.setTarget({ ...target, managedId: "b" });
  assert.equal(await observer.poll(1000, async (bound) => { reads.push(bound.managedId); return { questionProtocol: false, pending: [], lastMessage: "b" }; }), true);
  assert.deepEqual(reads, [target.managedId, "b"]);
  resolve({ answerChannel: "rpiv-events", questionProtocol: true, pending: [request] });
  assert.equal(await pending, false, "the late reply reports a stale target");
  assert.equal(observer.state?.lastMessage, "b");
});

test("observer drops a late reply after the selection leaves and returns to the same target", async () => {
  const observer = new SelectedInteractionObserver();
  let resolve!: (state: SessionInteractionState) => void;
  observer.setTarget(target);
  const hung = observer.poll(0, () => new Promise(done => { resolve = done; }));
  observer.setTarget({ ...target, managedId: "b" });
  observer.setTarget(target);
  const pages: string[] = [];
  await observer.poll(1, async () => ({ questionProtocol: false, pending: [], lastMessage: "fresh" }), async (_, current) => { if (current()) pages.push("fresh"); });
  resolve({ questionProtocol: false, pending: [], lastMessage: "stale" });
  assert.equal(await hung, false);
  assert.equal(observer.state?.lastMessage, "fresh");
  assert.deepEqual(pages, ["fresh"]);
});

test("official preview flags show a Pi marker without disabling the option", () => {
  const dialog = createQuestionDialog(target, "Login", request);
  assert.match(stripAnsi(renderQuestionPanel(dialog, 80).body.join("\n")), /preview in Pi/);
  assert.equal(handleQuestionInput(dialog, "1"), "changed");
  assert.equal(handleQuestionInput(dialog, "\r"), "submit");
  assert.deepEqual(dialog.answers, [{ questionIndex: 0, kind: "option", optionIndex: 0 }]);
});

test("Tab still moves from fleet to Conversation when no question is pending", async () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [liveSession("a")] }), () => {}, {
    interactionTarget, loadInteractionState: async () => ({ answerChannel: "rpiv-events", questionProtocol: true, pending: [] }),
    loadConversation: async () => ({ branchId: "b", revision: "1", items: [{ id: "message", role: "assistant", text: "Completed message" }] }),
    terminalRows: () => 24,
  });
  view.render(120); view.handleInput("c"); await tick(); view.render(120); view.handleInput("\x1b");
  assert.match(stripAnsi(view.render(120).join("\n")), /Fleet focused/);
  view.handleInput("\t");
  const rendered = stripAnsi(view.render(120).join("\n"));
  assert.match(rendered, /Conversation focused/);
  assert.doesNotMatch(rendered, /Direct answering unavailable|Reload Pi/);
});

test("Page Down reads every history paragraph in a short conversation panel", async () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [liveSession("a")] }), () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => ({ branchId: "b", revision: "1", items: [{ id: "long", role: "assistant", text: Array.from({ length: 40 }, (_, i) => `Paragraph${i}`).join("\n\n") }] }),
    terminalRows: () => 20,
  });
  view.render(80); view.handleInput("c"); await tick(); view.render(80);
  view.handleInput("\x1b[H");
  const seen = new Set<string>();
  for (let i = 0; i < 50; i++) {
    const text = stripAnsi(view.render(80).join("\n"));
    for (const match of text.matchAll(/Paragraph\d+/g)) seen.add(match[0]);
    view.handleInput("\x1b[6~");
  }
  assert.deepEqual([...seen], Array.from({ length: 40 }, (_, i) => `Paragraph${i}`));
});

test("question panels keep complete option text for the shared shell to wrap", () => {
  const dialog = createQuestionDialog(target, "Login", request);
  for (const width of [30, 40, 80, 119, 120, 160, 200]) {
    const panel = renderQuestionPanel(dialog, width);
    assert.match(panel.body.join("\n"), /Choose sign-in/);
    assert.match(panel.body.join("\n"), /\[2\] Password/);
    assert.match(panel.keyLine, /Enter Send/);
  }
});

test("custom input is literal, editable, and final Enter submits all four answers", () => {
  const dialog = createQuestionDialog(target, "Login", { toolCallId: "four", params: { questions: Array.from({ length: 4 }, () => request.params.questions[0]!) } });
  handleQuestionInput(dialog, "\x1b[B"); handleQuestionInput(dialog, "\x1b[B"); handleQuestionInput(dialog, "\r");
  handleQuestionInput(dialog, "\x1b[200~literal /skill:review\x1b[201~");
  handleQuestionInput(dialog, "\x1b[D"); handleQuestionInput(dialog, "!");
  handleQuestionInput(dialog, "\r");
  assert.deepEqual(dialog.answers[0], { questionIndex: 0, kind: "custom", text: "literal /skill:revie!w" });
  for (let index = 0; index < 2; index++) assert.equal(handleQuestionInput(dialog, "\r"), "changed");
  assert.equal(handleQuestionInput(dialog, "\r"), "submit");
  assert.equal(dialog.answers.length, 4);
});

test("Conversation bounds every width, reads only selected live rows, and never acknowledges", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  const reads: string[] = [];
  let acknowledgements = 0;
  let now = 0;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async target => { reads.push(target.managedId); return { branchId: target.managedId, revision: "1", items: [{ id: "message", role: "assistant", text: `Only ${target.managedId}` }] }; },
    acknowledgeSession: () => { acknowledgements++; }, terminalRows: () => 24, now: () => now,
  });
  await view.refreshInteraction();
  assert.deepEqual(reads, []);
  view.render(120); view.handleInput("c"); await tick();
  assert.deepEqual(reads, ["a"]);
  for (const width of [39, 40, 80, 119, 120, 159, 160, 200]) {
    const lines = view.render(width);
    assert.ok(lines.length <= 24);
    assert.ok(lines.every(line => visibleWidth(line) <= width), `width ${width}`);
  }
  controller.selectSession("b"); now += 1000; view.render(120); await tick();
  assert.match(stripAnsi(view.render(120).join("\n")), /Only b/);
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /Only a/);
  assert.equal(acknowledgements, 0);
  view.handleInput("c"); now += 1000; await view.refreshInteraction();
  assert.deepEqual(reads, ["a", "b"]);
});

test("a bridge poll requests a render only when what it read differs", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  let renders = 0;
  let now = 0;
  let said = "first";
  // Each read decodes a fresh object, as the bridge does.
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => JSON.parse(JSON.stringify({ questionProtocol: false, pending: [], lastMessage: said })),
    requestRender: () => { renders++; }, terminalRows: () => 24, now: () => now,
  });
  view.render(120);
  await view.refreshInteraction();
  assert.equal(renders, 1, "the first read shows new state");
  now += 1000; renders = 0;
  await view.refreshInteraction();
  assert.equal(renders, 0, "an identical reply requests no render");
  now += 1000; said = "second";
  await view.refreshInteraction();
  assert.equal(renders, 1, "a different reply requests one");
  renders = 0;
  view.handleInput("j"); await tick();
  assert.equal(controller.selected()?.id, "b");
  assert.equal(renders, 1, "a new selection's first read requests one");
  view.disposeInteraction();
});

test("a poll whose page read fails again after a good state read still requests a render", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a")] });
  let renders = 0;
  let now = 0;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => { throw new Error("page failed"); },
    requestRender: () => { renders++; }, terminalRows: () => 24, now: () => now,
  });
  view.render(120); view.handleInput("c"); await tick();
  now += 1000; renders = 0;
  // The state read clears the error before the page read restores it; a frame in between showed the change.
  await view.refreshInteraction();
  assert.equal(renders, 1);
  view.disposeInteraction();
});

test("leaving a session whose bridge hangs reads the next one at once and ignores the late reply", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  let answerA!: (state: SessionInteractionState) => void;
  const reads: string[] = [];
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, terminalRows: () => 24, now: () => 0,
    loadInteractionState: (bound) => {
      reads.push(bound.managedId);
      return bound.managedId === "a" ? new Promise(done => { answerA = done; }) : Promise.resolve({ questionProtocol: false, pending: [], lastMessage: "said by b" });
    },
  });
  view.render(120);
  const hung = view.refreshInteraction();
  view.handleInput("j"); await tick();
  assert.deepEqual(reads, ["a", "b"]);
  assert.match(stripAnsi(view.render(120).join("\n")), /said by b/);
  answerA({ questionProtocol: false, pending: [], lastMessage: "said by a" });
  await hung;
  assert.doesNotMatch(stripAnsi(view.render(120).join("\n")), /said by a/);
  view.disposeInteraction();
});

test("an old conversation page for A arriving after A, B, A is dropped", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  const pages: Array<(page: ConversationPage) => void> = [];
  let now = 0;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, terminalRows: () => 24, now: () => now,
    loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: (bound) => bound.managedId === "a" ? new Promise(done => { pages.push(done); }) : Promise.resolve({ branchId: "b", revision: "1", items: [] }),
  });
  view.render(120); view.handleInput("c"); await tick();
  assert.equal(pages.length, 1);
  controller.selectSession("b"); await view.refreshInteraction();
  controller.selectSession("a"); void view.refreshInteraction(); await tick();
  assert.equal(pages.length, 2);
  pages[1]!({ branchId: "a", revision: "2", items: [{ id: "new", role: "assistant", text: "Fresh page" }] }); await tick();
  pages[0]!({ branchId: "a", revision: "1", items: [{ id: "old", role: "assistant", text: "Stale page" }] }); await tick();
  const screen = stripAnsi(view.render(120).join("\n"));
  assert.match(screen, /Fresh page/);
  assert.doesNotMatch(screen, /Stale page/);
  view.disposeInteraction();
});

test("Answer is separate from Open and shortcut reasons are discoverable", () => {
  const selected = liveSession("a");
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: "a", interactionState: { answerChannel: "rpiv-events", questionProtocol: true, pending: [request] }, capabilities: { answerQuestion: true, openSession: true, runConfiguredShortcut: true }, configuredShortcuts: [{ key: "L", send: "/skill:review" }] });
  assert.equal(commands.find(command => command.id.includes(":answer:"))?.label, "Answer");
  assert.equal(commands.find(command => command.id.startsWith("shortcut:"))?.enabled, false);
  const previous = commands.find(command => command.id.includes(":answer:"))!.id;
  const replaced = buildDashboardCommands({ sessions: [selected], selectedId: "a", interactionState: { answerChannel: "rpiv-events", questionProtocol: true, pending: [{ ...request, toolCallId: "replacement" }] }, capabilities: { answerQuestion: true } });
  assert.ok(!replaced.some(command => command.id === previous));
});

test("unanswerable official prompts offer Open in Pi without an Answer command", () => {
  const selected = liveSession("a");
  const commands = buildDashboardCommands({ sessions: [selected], selectedId: "a", interactionState: { answerChannel: "rpiv-events", questionProtocol: true, pending: [], questionUnavailableReason: "This prompt can only be answered in Pi" }, capabilities: { answerQuestion: true, openSession: true } });
  assert.equal(commands.find(command => command.id === "action:a:open")?.label, "Open in Pi");
  assert.ok(!commands.some(command => command.id.includes(":answer:")));
});

test("inline question submits once to its exact selected session", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  const writes: string[] = [];
  let settle!: () => void;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ answerChannel: "rpiv-events", questionProtocol: true, pending: [request], shortcutDisabledReason: "Question open" }),
    loadConversation: async () => ({ branchId: "branch", revision: "1", items: [] }),
    submitAnswer: async target => { writes.push(target.managedId); await new Promise<void>(resolve => { settle = resolve; }); },
    terminalRows: () => 16,
  });
  await view.refreshInteraction(); view.render(80); view.handleInput("\t"); await tick();
  assert.match(view.render(80).join("\n"), /\[1\] Email/);
  view.handleInput("\r");
  assert.deepEqual(writes, ["a"]);
  settle(); await tick();
});

for (const reason of ["Update rpiv-ask-user-question to 2.15+ to answer from Hub", "This prompt can only be answered in Pi"]) test(`Conversation shows the producer reason and Open in Pi: ${reason}`, async () => {
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [liveSession("a")] }), () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [], questionUnavailableReason: reason }),
    submitAnswer: async () => { assert.fail("unsupported question submitted"); }, terminalRows: () => 24,
  });
  view.render(120); view.handleInput("c"); await tick();
  const text = stripAnsi(view.render(120).join("\n"));
  assert.ok(text.includes(reason), text);
  assert.match(text, /Open in Pi/);
  assert.doesNotMatch(text, /ANSWER NEEDED/);
});

test("unsupported_host removes the inline form and shows the specific Pi-only reason", async () => {
  let unsupported = false;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [liveSession("a")] }), () => {}, {
    interactionTarget, loadInteractionState: async () => unsupported
      ? { answerChannel: "rpiv-events", questionProtocol: true, pending: [], questionUnavailableReason: "This prompt can only be answered in Pi" }
      : { answerChannel: "rpiv-events", questionProtocol: true, pending: [request] },
    submitAnswer: async () => { unsupported = true; throw new Error("This prompt can only be answered in Pi"); }, terminalRows: () => 24,
  });
  view.render(120); await view.refreshInteraction(); view.handleInput("\t"); view.render(120); view.handleInput("\r"); await tick();
  const text = stripAnsi(view.render(120).join("\n"));
  assert.match(text, /This prompt can only be answered in Pi/);
  assert.match(text, /Open in Pi/);
  assert.doesNotMatch(text, /ANSWER NEEDED/);
});

test("synthetic headers clear conversation data and cannot expose stale answer targets", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a")] });
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ answerChannel: "rpiv-events", questionProtocol: true, pending: [request] }),
    loadConversation: async () => ({ branchId: "branch", revision: "1", items: [{ id: "m", role: "user", text: "Secret selected text" }] }),
    submitAnswer: async () => { assert.fail("synthetic header submitted an answer"); }, terminalRows: () => 20,
  });
  view.render(120); view.handleInput("c"); await tick();
  assert.match(view.render(120).join("\n"), /Secret selected text/);
  view.handleInput("\x1b");
  view.handleInput("\x1b[A");
  const lines = view.render(120).join("\n");
  assert.doesNotMatch(lines, /Secret selected text/);
  assert.match(lines, /Select a session/);
});

test("reader caps retained text and following reveals the beginning of a long new message", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "branch", revision: "1", items: [{ id: "initial", role: "user", text: "first" }] });
  reader.render(40, 6);
  reader.accept({ branchId: "branch", revision: "2", items: [{ id: "new", role: "assistant", text: "Beginning\n\n" + "body\n\n".repeat(100) }] });
  assert.match(reader.render(40, 6).join("\n"), /Beginning/);
  reader.scroll(-1);
  for (let index = 0; index < 30; index++) reader.accept({ branchId: "branch", revision: String(index), items: [{ id: `large-${index}`, role: "assistant", text: "x".repeat(64 * 1024) }] });
  assert.ok(reader.items.reduce((bytes, item) => bytes + Buffer.byteLength(item.text), 0) <= 1024 * 1024);
});

test("conversation keeps the previous board presentation and selection", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  const view = new SessionsView(controller, () => {}, { terminalRows: () => 20, now: () => 0 });
  view.handleInput("S"); controller.selectSession("b");
  const before = view.render(120);
  view.handleInput("c"); view.render(120); view.handleInput("c");
  assert.equal(controller.selected()?.id, "b");
  assert.deepEqual(view.render(120), before);
});

test("mouse routes fleet and lower conversation panel by exact rows", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("b")] });
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => ({ branchId: "b", revision: "1", items: [{ id: "m", role: "assistant", text: "body\n\n".repeat(50) }] }), terminalRows: () => 20,
  });
  view.render(120); view.handleInput("c"); await tick(); view.render(120);
  view.handleInput("\x1b[<64;80;12M");
  assert.equal(controller.selected()?.id, "a");
  const rows = view.render(120);
  const aRow = rows.findIndex(line => stripAnsi(line).includes("Session a"));
  assert.ok(aRow >= 0 && aRow < rows.findIndex(line => stripAnsi(line).includes("CONVERSATION")));
  view.handleInput(`\x1b[<0;30;${aRow + 1}M`);
  assert.equal(controller.selected()?.id, "a");
});

test("unconfirmed answer waits for fresh producer validity and native completion closes it", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a")] });
  let queries = 0;
  let writes = 0;
  let fresh!: (state: SessionInteractionState) => void;
  const view = new SessionsView(controller, () => {}, {
    interactionTarget,
    loadInteractionState: async () => { queries++; if (queries > 1) return new Promise(resolve => { fresh = resolve; }); return { answerChannel: "rpiv-events", questionProtocol: true, pending: [request] }; },
    submitAnswer: async () => { writes++; throw new Error("Delivery not confirmed; check Pi before retrying"); }, terminalRows: () => 16,
  });
  await view.refreshInteraction();
  view.handleInput(":"); for (const char of "answer") view.handleInput(char); view.handleInput("\r");
  view.render(80); view.handleInput("\r"); await tick();
  assert.equal(writes, 1);
  assert.match(view.render(80).join("\n"), /Delivery unknown/);
  view.handleInput("\r"); assert.equal(writes, 1);
  fresh({ answerChannel: "rpiv-events", questionProtocol: true, pending: [] }); await tick();
  assert.doesNotMatch(view.render(80).join("\n"), /ANSWER NEEDED/);
});

test("ready configured actions appear in the positive-only workspace", () => {
  const selected = liveSession("a");
  const input = { sessions: [selected], selectedId: selected.id, capabilities: { openSession: true, runConfiguredShortcut: true }, configuredShortcuts: [{ key: "L", label: "Review", send: "/skill:review" }] };
  const ready = buildDashboardCommands({ ...input, interactionState: { questionProtocol: false, pending: [] } });
  assert.ok(selectWorkspaceCommands(selected, ready, 3).actions.some(command => command.label === "Review"));
  const drafted = buildDashboardCommands({ ...input, interactionState: { questionProtocol: false, pending: [], shortcutDisabledReason: "Pi editor contains a draft" } });
  assert.ok(!selectWorkspaceCommands(selected, drafted, 3).actions.some(command => command.label === "Review"));
  assert.equal(drafted.find(command => command.label === "Review")?.disabledReason, "Pi editor contains a draft");
});

test("older paging at the cache cap evicts newer text instead of the requested page", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", before: "20", items: Array.from({ length: 16 }, (_, index) => ({ id: String(20 + index), role: "assistant" as const, text: "x".repeat(64 * 1024) })) });
  reader.render(40, 10); reader.home();
  reader.accept({ branchId: "b", revision: "1", before: "19", items: [{ id: "19", role: "user", text: "Older page" }] }, true);
  assert.equal(reader.items[0]?.id, "19");
  assert.equal(reader.anchor?.id, "20");
  assert.equal(reader.before, "19");
});

test("typing burst in Conversation content focus still dismisses the restart chooser", async () => {
  let now = 10_000;
  const view = new SessionsView(new SessionsController({ version: 1, sessions: [liveSession("a")] }), () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async () => ({ branchId: "b", revision: "1", items: [{ id: "message", role: "assistant", text: "Completed message" }] }),
    terminalRows: () => 24, now: () => now, restart: () => {},
    sidePaneState: () => ({ slots: [undefined, undefined, undefined, undefined], capacity: 2, constrained: false, splitPercent: 50, dashboardFocus: "focused" }),
  });
  view.render(120); view.handleInput("c"); await tick(); view.render(120);
  now += 1_000; view.handleInput("\x1b");
  now += 1_000; view.handleInput("\t");
  assert.match(stripAnsi(view.render(120).join("\n")), /Conversation focused/);
  now += 1_000; view.handleInput("r");
  assert.match(stripAnsi(view.render(120).join("\n")), /Restart selected/);
  now += 30; view.handleInput("x");
  const rendered = stripAnsi(view.render(120).join("\n"));
  assert.doesNotMatch(rendered, /Restart selected/);
  assert.match(rendered, /Typing in the dashboard/);
});

test("Conversation polls send the held newest page's token, keep the view on unchanged, and show a new message on the next poll", async () => {
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a")] });
  const options: unknown[] = [];
  let now = 0;
  let renders = 0;
  let items = [{ id: "m1", role: "assistant" as const, text: "First reply" }];
  const page = (): ConversationPage => ({ branchId: "b", revision: String(items.length), items });
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }),
    loadConversation: async (_target, read) => {
      options.push(read);
      const current = page();
      return read && "since" in read && read.since === `${current.branchId}:${current.revision}` ? { branchId: current.branchId, revision: current.revision, unchanged: true } : current;
    },
    requestRender: () => { renders++; }, terminalRows: () => 24, now: () => now,
  });
  view.render(120); view.handleInput("c"); await tick();
  assert.deepEqual(options, [{ tools: true, live: true }], "the first read has no token");
  const before = stripAnsi(view.render(120).join("\n"));
  now += 1000; renders = 0;
  await view.refreshInteraction();
  assert.deepEqual(options[1], { since: "b:1", tools: true, live: true });
  assert.equal(renders, 0, "an unchanged answer changes nothing on screen");
  assert.equal(stripAnsi(view.render(120).join("\n")), before);
  items = [...items, { id: "m2", role: "assistant", text: "Second reply" }];
  now += 1000;
  await view.refreshInteraction();
  assert.deepEqual(options[2], { since: "b:1", tools: true, live: true });
  assert.match(stripAnsi(view.render(120).join("\n")), /Second reply/);
  assert.equal(renders, 1);
  view.disposeInteraction();
});

/** `count` turns from `from`: a prompt `u<n>` and an answer of three lines. */
const turns = (from: number, count: number, size = 0) => Array.from({ length: count }, (_, index) => from + index).flatMap((n) => [
  { id: `u${n}`, role: "user" as const, text: `Prompt ${n}` },
  { id: `p${n}`, role: "assistant" as const, text: `Answer ${n}\n\nline\n\nline${"x".repeat(size)}` },
]);
const topOf = (reader: ConversationReader, height = 8) => stripAnsi(reader.render(60, height)[1]!).trim();

test("a jump puts your previous or next prompt at the top, also the last ones, and stays there as messages arrive", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", items: turns(1, 4) });
  reader.render(60, 8);
  assert.equal(reader.jumpPrompt(1), false, "nothing comes after the live end");
  assert.equal(reader.following, true);
  for (const n of [4, 3, 2, 1]) { assert.equal(reader.jumpPrompt(-1), true); assert.equal(topOf(reader), `Prompt ${n}`); }
  assert.equal(reader.jumpPrompt(-1), false);
  for (const n of [2, 3, 4]) { assert.equal(reader.jumpPrompt(1), true); assert.equal(topOf(reader), `Prompt ${n}`); }
  assert.equal(reader.jumpPrompt(1), false);
  reader.accept({ branchId: "b", revision: "2", items: [...turns(1, 4), { id: "late", role: "assistant", text: "Late" }] });
  assert.equal(topOf(reader), "Prompt 4"); assert.equal(reader.newMessages, true);
  // From the middle of an answer, back is the prompt it answers.
  reader.jumpPrompt(-1); reader.render(60, 8); reader.scroll(3); reader.render(60, 8);
  assert.equal(reader.jumpPrompt(-1), true); assert.equal(topOf(reader), "Prompt 3");
});

test("an older page read for a jump keeps its prompt when the reader is full", () => {
  const reader = new ConversationReader();
  reader.accept({ branchId: "b", revision: "1", items: turns(10, 4, 250 * 1024), before: "u10" });
  reader.render(60, 8); reader.home(); reader.render(60, 8);
  assert.equal(reader.jumpPrompt(-1), false);
  assert.equal(reader.acceptPrompts({ branchId: "b", revision: "1", items: turns(8, 2, 250 * 1024), before: "u8" }), true);
  assert.equal(topOf(reader), "Prompt 9");
  assert.equal(reader.revision, undefined, "newer turns went, so the end is read again");
  assert.equal(reader.acceptPrompts({ branchId: "b", revision: "1", items: [{ id: "only", role: "assistant", text: "No prompt here" }] }), false);
  assert.equal(reader.acceptPrompts({ branchId: "other", revision: "1", items: turns(1, 1) }), false);
  assert.equal(reader.branchId, "b");
});

test("K and J in Conversation walk your prompts, read older pages until one has a prompt, and end at the newest message", async () => {
  const pages: ConversationPage[] = [
    { branchId: "b", revision: "1", items: turns(5, 2), before: "c1" },
    { branchId: "b", revision: "1", items: [{ id: "n1", role: "assistant", text: "A long stretch of work" }], before: "c2" },
    { branchId: "b", revision: "1", items: turns(3, 2) },
  ];
  const reads: unknown[] = [];
  const quits: string[] = [];
  let now = 0;
  let gate: Promise<void> | undefined;
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("z")] });
  controller.selectSession("a");
  const view = new SessionsView(controller, () => { quits.push("quit"); }, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [], messageDelivery: "idle" }), terminalRows: () => 34, now: () => now,
    loadConversation: async (_target, read) => { reads.push(read); if (read && "before" in read) await gate; return read && "before" in read ? pages[read.before === "c1" ? 1 : 2]! : pages[0]!; },
    sidePaneState: () => ({ slots: [], capacity: 2, constrained: false, splitPercent: 50 }), sendMessage: () => {},
  });
  const shown = () => stripAnsi(view.render(120).join("\n"));
  const top = () => /CONVERSATION[^\n]*\n[^\n]*\n([^\n]*)/u.exec(shown())?.[1]?.trim();
  const press = async (key: string) => { now += 30; view.handleInput(key); await tick(); await tick(); await tick(); shown(); };
  view.render(120); view.handleInput("c"); await tick();
  assert.match(shown(), /K\/J Your prompts/);
  now += 1000;
  // Held down: each repeat steps, and none reads as typing.
  await press("K"); assert.equal(top(), "Prompt 6");
  await press("K"); assert.equal(top(), "Prompt 5");
  await press("K"); assert.equal(top(), "Prompt 4");
  assert.deepEqual(reads.slice(1).map((read) => (read as { before?: string }).before), ["c1", "c2"]);
  assert.doesNotMatch(shown(), /keys ignored/);
  await press("K"); assert.equal(top(), "Prompt 3");
  await press("K"); assert.match(shown(), /First prompt/); assert.equal(top(), "Prompt 3");
  now += 1000; for (const n of [4, 5, 6]) { await press("J"); assert.equal(top(), `Prompt ${n}`); }
  await press("J"); assert.match(shown(), /line/); assert.notEqual(top(), "Prompt 6");
  // With the keyboard in the list they do nothing.
  now += 1000; view.handleInput("\x1b"); const list = shown(); await press("K"); assert.equal(shown(), list);
  assert.deepEqual(quits, []);
  view.disposeInteraction();
});

test("K pressed again while an older page is on its way asks for no other page once it arrives", async () => {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  let now = 0;
  const reads: unknown[] = [];
  const controller = new SessionsController({ version: 1, sessions: [liveSession("a")] });
  controller.selectSession("a");
  const view = new SessionsView(controller, () => {}, {
    interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }), terminalRows: () => 34, now: () => now,
    loadConversation: async (_target, read) => {
      reads.push(read);
      if (read && "before" in read) { await gate; return { branchId: "b", revision: "1", items: turns(1, 2) }; }
      return { branchId: "b", revision: "1", items: turns(3, 1), before: "c" };
    },
  });
  view.render(120); view.handleInput("c"); await tick(); view.render(120);
  for (let press = 0; press < 3; press++) { now += 1000; view.handleInput("K"); await tick(); view.render(120); }
  open(); await tick(); await tick();
  assert.match(stripAnsi(view.render(120).join("\n")), /Prompt 2/);
  now += 2000; await view.refreshInteraction();
  assert.equal(reads.filter((read) => read && "before" in (read as object)).length, 1);
  view.disposeInteraction();
});

test("a page that arrives after you left the session, or moved on, never takes you to a prompt", async () => {
  for (const leave of ["session", "scroll"]) {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const controller = new SessionsController({ version: 1, sessions: [liveSession("a"), liveSession("z")] });
    controller.selectSession("a");
    const view = new SessionsView(controller, () => {}, {
      interactionTarget, loadInteractionState: async () => ({ questionProtocol: false, pending: [] }), terminalRows: () => 34, now: () => 0,
      loadConversation: async (target, read) => {
        if (read && "before" in read) { await gate; return { branchId: "b", revision: "1", items: turns(1, 2) }; }
        return target.managedId === "a" ? { branchId: "b", revision: "1", items: [{ id: "p", role: "assistant", text: "Tail\n\n".repeat(40) }], before: "c" } : { branchId: "z", revision: "1", items: turns(9, 1) };
      },
    });
    view.render(120); view.handleInput("c"); await tick(); view.render(120);
    view.handleInput("K"); await tick();
    if (leave === "session") { controller.selectSession("z"); view.render(120); await view.refreshInteraction(); } else { view.handleInput("\x1b[B"); }
    open(); await tick(); await tick();
    const shown = stripAnsi(view.render(120).join("\n"));
    assert.doesNotMatch(shown, /Prompt [12]/, leave);
    if (leave === "session") assert.match(shown, /Prompt 9/);
    view.disposeInteraction();
  }
});

test("a configured shortcut keeps K or J, and Conversation names only free keys", () => {
  const commands = (keys: string[]) => buildDashboardCommands({ sessions: [], conversation: true, conversationFocused: true, configuredShortcuts: keys.map((key) => ({ key, send: "/x" })) }).filter(({ id }) => id.endsWith("-prompt"));
  assert.deepEqual(commands([]).map(({ displayKey, bindings, enabled }) => [displayKey, bindings.length, enabled]), [["K", 1, true], ["J", 1, true]]);
  assert.deepEqual(commands(["K"]).map(({ displayKey, bindings, enabled }) => [displayKey, bindings.length, enabled]), [[undefined, 0, true], ["J", 1, true]]);
  assert.deepEqual(buildDashboardCommands({ sessions: [], conversation: true }).filter(({ id }) => id.endsWith("-prompt")).map(({ bindings }) => bindings.length), [0, 0]);
  assert.deepEqual(validateDashboardShortcuts([{ key: "K", send: "/x" }]).length, 1);
});

test("the reader drops its token when it evicts the newest items, so the next poll reads a page", () => {
  const reader = new ConversationReader();
  const big = (id: string) => ({ id, role: "assistant" as const, text: "x".repeat(300 * 1024) });
  reader.accept({ branchId: "b", revision: "1", items: [big("m3"), big("m4"), big("m5")], before: "m3" });
  assert.equal(reader.revision, "1");
  reader.render(60, 10); reader.home();
  reader.accept({ branchId: "b", revision: "1", items: [big("m1"), big("m2")] }, true);
  assert.equal(reader.items.at(-1)!.id !== "m5", true, "the newest item was evicted away from the reader's place");
  assert.equal(reader.revision, undefined);
});

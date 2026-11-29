// Renders the same fixture fleet through one build's own server and page. Usage: node driver.mjs <buildRoot> <outDir> <before|after>
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
const [root, out, which] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const { chromium } = await import("/Users/manager/.pi/agent/npm/node_modules/playwright/index.mjs");
const { createWebServer } = await import(pathToFileURL(join(root, "dist/src/web/server.js")).href);
const { readConversation } = await import(pathToFileURL(join(root, "dist/src/core/conversation.js")).href);

const NOW = Date.UTC(2026, 10, 29, 18, 30);
const min = (n) => NOW - n * 60_000;
const model = { provider: "anthropic", id: "claude-haiku-4-5", thinking: "low" };
const row = (id, o = {}) => ({ id, title: id, cwd: "/src/scratch", group: "beta", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: 1, updatedAt: 1,
  piSessionId: `pi-${id}`, interaction: { version: 1, instanceId: `inst-${id}` }, model, ...o });
const ask = (requestId, text) => ({ context: { version: 1, updatedAt: 10, attention: { requestId, kind: "question", text } } });
const steps = [{ id: "plan-md", short: "PL" }, { id: "execute", short: "EX" }, { id: "review", short: "RV" }, { id: "reflect", short: "RF" }, { id: "commit", short: "CM" }];
const sessions = [
  row("pick", { title: "Pick Format", status: "waiting", lastActivityAt: min(8), ...ask("r-pick", "Which output format should the calc report use?") }),
  row("one", { title: "One Question", status: "waiting", lastActivityAt: min(9), ...ask("r-one", "Which accent color?") }),
  row("slow", { title: "Slow Counter", status: "running", lastActivityAt: min(1), contextUsage: { tokens: 9_000, window: 200_000 },
    activity: { current: { tool: "bash", detail: "for i in $(seq 1 500); do echo tick $i; sleep 5; done", at: min(4) }, recent: [{ tool: "set_session_name", detail: "Slow Counter", at: min(5) }], calls: 2 } }),
  row("notes", { title: "Project Notes", status: "waiting", lastActivityAt: min(4), acknowledgedAt: min(3), contextUsage: { tokens: 16_000, window: 200_000 }, worktreeBranch: "main",
    activity: { recent: [{ tool: "agent", detail: "delegate helper-notes", at: min(5) }, { tool: "read", detail: "notes1.txt", at: min(5) }, { tool: "set_workflow_step", detail: "execute", at: min(6) }] },
    context: { version: 1, updatedAt: 10, progress: { goal: "Summarize notes1.txt" } },
    workflow: { steps, activeIndex: 1, updatedAt: 1, lens: { doing: "Implementing", stages: [{ label: "implement", state: "active" }, { label: "verify", state: "pending" }, { label: "done", state: "pending" }],
      progress: { completed: 5, total: 8, unit: "tasks" }, list: { label: "Tasks", head: "5 of 8", items: [{ state: "done", text: "Read the file" }, { state: "active", text: "Write the summary" }, { state: "pending", text: "Check it" }], before: 4, after: 2 } } } }),
  row("helper", { kind: "subagent", parentId: "notes", title: "helper-notes", status: "running", agentName: "helper-notes", taskPreview: "Read README.md and calc.py and reply with a three-line summary.", lastActivityAt: min(2), piSessionId: undefined, interaction: undefined }),
  row("docs", { title: "Docs refresh", group: "alpha", status: "idle", lastActivityAt: min(31), acknowledgedAt: min(30),
    workflow: { steps, activeIndex: 4, updatedAt: 1, lens: { doing: "Archiving the plan" } } }),
];
let n = 0;
const msg = (role, text, at) => ({ type: "message", id: `m${n += 1}`, timestamp: new Date(at).toISOString(), message: { role, content: [{ type: "text", text }] } });
const branches = {
  notes: [msg("user", "Read notes1.txt and say what it is. Use a helper for the README.", min(7)),
    msg("assistant", "Done. The subagent helper-notes returned its summary.\n\n**notes1.txt** holds only the names of Greek letters, written out as space-separated words: about 300 lines of placeholder text with no other content.", min(4))],
  slow: [msg("user", "Count to 500, slowly, one tick every five seconds.", min(6)), msg("assistant", "Starting the counter now.", min(5))],
  helper: [msg("user", "Read README.md and calc.py and reply with a three-line summary.", min(6)),
    msg("assistant", "Scratch is a minimal test project described in README.md.\ncalc.py defines one function, add(a, b), which returns the sum.\nThere are no tests or dependencies.", min(5))],
  pick: [msg("user", "Ask me which output format the calc report should use, and how much detail.", min(9))],
  one: [msg("user", "Ask me which accent color to use.", min(10))],
};
const pending = {
  pick: [{ toolCallId: "call-fmt", params: { questions: [
    { question: "Which output format should the calc report use?", header: "Format", options: [{ label: "Plain text", description: "simple lines" }, { label: "Markdown table", description: "a table per run" }, { label: "JSON", description: "machine readable" }] },
    { question: "How much detail?", header: "Detail", options: [{ label: "Short", description: "totals only" }, { label: "Full", description: "every step" }] }] } }],
  one: [{ toolCallId: "call-one", params: { questions: [{ question: "Which accent color?", header: "Color", options: [{ label: "Petrol", description: "calm" }, { label: "Amber", description: "warm" }] }] } }],
};
const web = createWebServer({
  staticDir: join(root, "web"), sessions: () => sessions, now: () => NOW,
  async loadState(target) { return { answerChannel: "rpiv-events", questionProtocol: true, pending: pending[target.managedId] ?? [], messageDelivery: target.managedId === "slow" ? "busy" : "idle",
    skills: [{ name: "plan-md", description: "Plan" }, { name: "execute", description: "Execute a plan" }, { name: "review", description: "Review finished work" }, { name: "reflect", description: "Reflect" }, { name: "commit", description: "Commit" }] }; },
  async loadConversation(target, options = {}) { return readConversation(branches[target.managedId] ?? [], { branchId: "branch", before: options.before, limit: 20 }); },
  async submitAnswer() {}, async sendMessage() {}, async stop() {}, async acknowledge() {}, async touch() {},
  async loadModels() { return { current: { provider: "anthropic", id: "claude-haiku-4-5" }, thinking: "low", models: [
    ...["claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-haiku-4-5", "claude-haiku-4-5-20251001", "claude-haiku-5-5", "claude-opus-5-5", "claude-sonnet-5"].map((id) => ({ provider: "anthropic", id, levels: ["off", "minimal", "low", "medium", "high"] })),
    ...["gpt-6.1-sol", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra"].map((id) => ({ provider: "openai-codex", id, levels: ["low", "medium", "high"] }))] }; },
  async setModel() {},
  async identify(id) { if (id !== "helper") throw new Error("Session interaction unavailable"); return { piSessionId: "pi-helper", instanceId: "inst-helper" }; },
  shortcuts: [],
});
const port = await new Promise((resolve) => web.server.listen(0, "127.0.0.1", () => resolve(web.server.address().port)));
const base = `http://127.0.0.1:${port}`;
const browser = await chromium.launch({ channel: "chrome" });
const PHONE = { width: 390, height: 844 }, TABLET = { width: 810, height: 1080 }, MID = { width: 1180, height: 820 }, DESK = { width: 1440, height: 900 };
// One step list per build where the two reach the same state differently.
const summary = which === "before" ? ".readout-hit" : ".ro-summary";
const modelKey = which === "before" ? ".model-key" : ".ro-model";
const states = [
  ["list-390", PHONE, "/", []],
  ["list-1180", MID, "/#/s/notes", []],
  ["chat-390", PHONE, "/#/s/notes", []],
  ["chat-810", TABLET, "/#/s/notes", []],
  ["working-390", PHONE, "/#/s/slow", []],
  ["reply-390", PHONE, "/#/s/notes", [["focus", "textarea[data-draft]"]]],
  ["summary-390", PHONE, "/#/s/notes", [["click", summary]]],
  ["summary-810", TABLET, "/#/s/notes", [["click", summary]]],
  ["summary-1440", DESK, "/#/s/notes", []],
  ["question-390", PHONE, "/#/s/pick", []],
  ["model-810", TABLET, "/#/s/notes", [["click", modelKey]]],
  ["subagent-390", PHONE, "/#/s/notes/a/helper", []],
];
const problems = [];
for (const [index, [name, viewport, path, acts]] of states.entries()) {
  const colorScheme = index % 2 ? "dark" : "light";
  const context = await browser.newContext({ viewport, colorScheme, hasTouch: viewport.width < 1000, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on("pageerror", (error) => problems.push(`${name}: ${error.message}`));
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto(`${base}${path}`);
  await page.waitForTimeout(1600);
  for (const [verb, selector] of acts) {
    const target = page.locator(selector).first();
    try { if (verb === "focus") await target.focus({ timeout: 4000 }); else await target.click({ timeout: 4000 }); }
    catch (error) { problems.push(`${name}: ${verb} ${selector}: ${String(error.message).split("\n")[0]}`); }
    await page.waitForTimeout(700);
  }
  await page.screenshot({ path: join(out, `${name}.png`) });
  await context.close();
}
await browser.close();
await web.close();
console.log(which, "done;", problems.length ? problems.join(" | ") : "no problems");
process.exit(0);

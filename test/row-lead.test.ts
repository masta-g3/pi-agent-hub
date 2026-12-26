import test from "node:test";
import assert from "node:assert/strict";
import { handoffEvidence, outcomeHeadline, rowLead, waitedFor, waitingForHelpers, waitingWord } from "../src/core/row-lead.js";
import type { RuntimeSession, SessionAttention } from "../src/core/types.js";
import { managedSession } from "./helpers.js";

function session(attention: SessionAttention, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return managedSession("handoff", { piSessionId: "pi-handoff", title: "Original session title", cwd: "/repo/project", tmuxSession: "pi-agent-hub-handoff",
    status: "waiting", context: { version: 1, updatedAt: 2, attention }, ...overrides });
}

test("outcome headline prefers the producer title without changing session identity", () => {
  assert.equal(outcomeHeadline({ kind: "ready", text: "Full handoff", title: "Outcome headline" }), "Outcome headline");
  assert.equal(outcomeHeadline({ kind: "ready", text: "Full handoff" }), "Full handoff");
});

test("handoff evidence classifies safe sites and path-like files", () => {
  const site = handoffEvidence(session({ requestId: "site-1", kind: "ready", text: "Live", artifact: "https://www.mg3.dev/records" }));
  const file = handoffEvidence(session({ requestId: "file-1", kind: "ready", text: "Changed", artifact: "config/models.py" }));
  assert.deepEqual(site && { kind: site.kind, label: site.label }, { kind: "site", label: "www.mg3.dev" });
  assert.deepEqual(file && { kind: file.kind, label: file.label }, { kind: "file", label: "config/models.py" });
  assert.match(site?.token ?? "", /^[a-f0-9]{24}$/);
  assert.match(file?.token ?? "", /^[a-f0-9]{24}$/);
});

test("handoff evidence binds the exact request and rejects ineligible artifacts", () => {
  const base = session({ requestId: "r1", kind: "ready", text: "Changed", recommendation: "Review it", artifact: "config/models.py" });
  const token = handoffEvidence(base)?.token;
  assert.equal(handoffEvidence({ ...base, piSessionId: undefined }), undefined);
  assert.notEqual(handoffEvidence({ ...base, piSessionId: "replacement" })?.token, token);
  assert.notEqual(handoffEvidence({ ...base, cwd: "/repo/other" })?.token, token);
  assert.notEqual(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Changed again", recommendation: "Review it", artifact: "config/models.py" }))?.token, token);
  assert.notEqual(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Changed", recommendation: "Review it", artifact: "src/models.py" }))?.token, token);
  assert.notEqual(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Changed", recommendation: "Review it", reply: "Yes", artifact: "config/models.py" }))?.token, token);
  assert.equal(handoffEvidence(session({ kind: "ready", text: "No id", artifact: "config/models.py" })), undefined);
  assert.equal(handoffEvidence(session({ requestId: "r1", kind: "question", text: "Look?", artifact: "config/models.py" })), undefined);
  for (const artifact of ["https://user:pass@example.com/x", "https:example.org", "http:///invalid", "https://site/a b", "https://@example.org", "//example.org/path", "https://host/\u202epath"]) {
    assert.equal(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Unsafe", artifact })), undefined, artifact);
  }
  assert.equal(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Unsafe", artifact: "file:///tmp/x" })), undefined);
  assert.equal(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Words", artifact: "all tests passed" })), undefined);
  assert.equal(handoffEvidence(session({ requestId: "r1", kind: "ready", text: "Child", artifact: "result.md" }, { kind: "subagent", parentId: "owner" })), undefined);
});

test("dismissed evidence is not actionable", () => {
  const row = session({ requestId: "r1", kind: "ready", text: "Done", artifact: "result.md" }, { dismissedRequestId: "r1" });
  assert.equal(handoffEvidence(row), undefined);
});

test("a session waits for its helpers when a direct one works and its own turn ended", () => {
  const compaction = { phase: "running" as const, at: 1};
  const call = (tool: string) => ({ activity: { current: { tool, detail: "wait critic", at: 7 } } });
  const parent = (over: Partial<RuntimeSession>) => managedSession("p", { status: "idle", ...over });
  const kid = (over: Partial<RuntimeSession> = {}) => managedSession("k", { kind: "subagent", parentId: "p", status: "running", agentName: "critic", ...over });
  const waits = (over: Partial<RuntimeSession>, ...kids: RuntimeSession[]) => waitingForHelpers(parent(over), kids.length ? kids : [kid()]);
  for (const status of ["idle", "waiting"] as const) assert.deepEqual(waits({ status }), { helpers: [{ name: "critic" }] }, "its turn ended");
  assert.ok(waits({}, kid({ status: "starting" })));
  for (const [why, over] of Object.entries({
    "a call says it itself": { status: "running", ...call("subagent") }, "it thinks": { status: "running" }, starting: { status: "starting" }, stopped: { status: "stopped" }, "a fault": { status: "error" },
    compacting: { status: "idle", activity: { compaction } }, archived: { bucket: "archived" },
    stale: { statusEvidence: { observedAt: 1, reason: "heartbeat-stale", tmux: { state: "present" }, heartbeat: { freshness: "stale", state: "waiting", stateSince: 1, updatedAt: 1 }, acknowledgement: { state: "not-applicable" }, workflow: { source: "absent" } } },
    "its own request": { status: "waiting", context: { version: 1, updatedAt: 1, attention: { kind: "ready", text: "Done", requestId: "r" } } },
  } as Record<string, Partial<RuntimeSession>>)) assert.equal(waits(over), undefined, why);
  for (const [why, child] of Object.entries({ idle: kid({ status: "idle" }), ended: kid({ status: "stopped", ended: { how: "finished", at: 1 } }), nested: kid({ parentId: "other" }), "a session": managedSession("k", { parentId: "p", status: "running" }) })) assert.equal(waits({}, child), undefined, why);
  // What the helper does: its own words, its call, else its task.
  assert.equal(waits({}, kid({ taskPreview: "Review it" }))!.helpers[0]!.doing, "Review it");
  assert.equal(waits({}, kid({ taskPreview: "Review it", activity: { current: { tool: "bash", detail: "npm test", at: 1 } } }))!.helpers[0]!.doing, "npm test");
  assert.equal(waits({}, kid({ lens: { doing: "Reading the diff" }, activity: { current: { tool: "read", detail: "a.ts", at: 1 } } }))!.helpers[0]!.doing, "Reading the diff");
  const three = waits({}, managedSession("k3", { kind: "subagent", parentId: "p", status: "running", agentName: "third", createdAt: 3 }), kid({ createdAt: 1 }), kid({ id: "k2", agentName: "second", createdAt: 2 }))!;
  assert.deepEqual(three.helpers.map(({ name }) => name), ["critic", "second", "third"]);
  assert.deepEqual([waitedFor(three), waitingWord(three), waitedFor(waits({})!), waitingWord(waits({})!)], ["3 subagents", "Waiting for subagents", "critic", "Waiting for subagent"]);
});

test("a wait for helpers leads after a request, a fault, silence and a compaction, and before the step, the note and the call", () => {
  const wait = { helpers: [{ name: "critic" }] };
  const base = { live: true, waiting: wait, stepper: true, doing: "x", activity: { current: { tool: "read", at: 1 } }, child: { agentName: "critic" }, task: "t" };
  assert.deepEqual(rowLead(base), { kind: "waiting", wait });
  assert.equal(rowLead({ ...base, attention: { kind: "ready", text: "x" } })!.kind, "request");
  assert.equal(rowLead({ ...base, error: "x" })!.kind, "error");
  assert.equal(rowLead({ ...base, stale: "5m" })!.kind, "stale");
  assert.equal(rowLead({ ...base, activity: { compaction: { phase: "running", at: 1 } } })!.kind, "compacting");
  assert.equal(rowLead({ ...base, waiting: undefined })!.kind, "stepper");
});

test("a call the row leads with says whether it runs or is the last finished one", () => {
  const call = (tool: string) => ({ tool, detail: "a.ts", at: 1 });
  assert.deepEqual(rowLead({ live: true, activity: { current: call("edit"), recent: [call("read")] } }), { kind: "now", action: call("edit"), live: true });
  assert.deepEqual(rowLead({ live: true, activity: { recent: [call("read")] } }), { kind: "now", action: call("read"), live: false });
  assert.equal(rowLead({ live: false, activity: { recent: [call("read")] } }), undefined);
});

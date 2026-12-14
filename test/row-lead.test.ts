import test from "node:test";
import assert from "node:assert/strict";
import { handoffEvidence, outcomeHeadline } from "../src/core/row-lead.js";
import type { RuntimeSession, SessionAttention } from "../src/core/types.js";

function session(attention: SessionAttention, overrides: Partial<RuntimeSession> = {}): RuntimeSession {
  return {
    id: "handoff",
    piSessionId: "pi-handoff",
    title: "Original session title",
    cwd: "/repo/project",
    group: "default",
    tmuxSession: "pi-agent-hub-handoff",
    status: "waiting",
    createdAt: 1,
    updatedAt: 1,
    context: { version: 1, updatedAt: 2, attention },
    ...overrides,
  };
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

// Usage: node web-matrix.mjs <distDir> -> webActions (GET /api/commands) and registryActionRefusal (write-route guards)
// over a cross-product of session states, including Evidence with and without a token. Compare two builds with `cmp`.
import { writeSync } from "node:fs";
const dist = process.argv[2];
const { webActions, registryActionRefusal, nextSkillRefusal, archiveRefusal, WEB_ACTIONS } = await import(`${dist}/src/web/commands.js`);
const NOW = 1_800_000_000_000;
let buffer = [];
const flush = () => { writeSync(1, buffer.join("\n") + "\n"); buffer = []; };
const log = (s) => { buffer.push(s); if (buffer.length > 2000) flush(); };
const wf = { version: 1, source: "t", activeIndex: 0, updatedAt: NOW, steps: [{ id: "plan" }, { id: "execute" }] };
const base = (id, extra = {}) => ({ id, title: `T ${id}`, cwd: "/repos/api", group: "g", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: 1, updatedAt: 1, ...extra });
const artifacts = [undefined, "/a/plan.md", "https://example.com/x", "bad\u0007path", "//host/x", "   "];
const states = [
  undefined,
  { questionProtocol: true, pending: [], messageDelivery: "idle", skills: [{ name: "execute" }] },
  { questionProtocol: true, pending: [], messageDelivery: "busy", skills: [{ name: "execute" }] },
  { questionProtocol: true, pending: [] },
  { questionProtocol: true, pending: [{ toolCallId: "call:1", params: { questions: [] } }], messageDelivery: "idle", shortcutDisabledReason: "nope" },
  { questionProtocol: false, pending: [], questionUnavailableReason: "old", messageDelivery: "idle" },
];
const names = [...WEB_ACTIONS.map((a) => a.name), "copy-path", "stop-turn", "compact", "dismiss-result", "open", "pin", "slot-1", "info", "unknown"];
let count = 0;
for (const status of ["idle", "waiting", "running", "stopped", "error"]) for (const bucket of [undefined, "backlog", "archived"]) for (const closure of [undefined, "done"])
for (const bound of [false, true]) for (const kind of [undefined, "ready", "question", "blocked"]) for (const artifact of artifacts) for (const dismissed of [false, true])
for (const worktree of [false, true]) for (const complete of [false, true]) for (const id of ["s"]) {
  const attention = kind ? { kind, text: "t", requestId: "rq", ...(artifact !== undefined ? { artifact } : {}) } : undefined;
  const session = base(id, { status, bucket, closure, ...(bound ? { piSessionId: "pi:1", interaction: { version: 1, instanceId: "in:1" } } : {}),
    ...(attention ? { context: { version: 1, updatedAt: NOW, attention, ...(worktree ? { ticket: { id: "t" } } : {}) } } : {}),
    ...(dismissed ? { dismissedRequestId: "rq" } : {}), ...(worktree ? { worktreePath: "/wt" } : {}), workflow: { ...wf, currentStepComplete: complete } });
  const sessions = [session, base("c", { kind: "subagent", parentId: id, status: "idle" }), base("s2")];
  for (const [si, state] of states.entries()) {
    for (const shortcuts of [[], [{ key: "c", send: "/c" }, { key: "C-x", send: "/x", label: "X" }]]) {
      log(`${count} ${JSON.stringify(webActions({ sessions, session, state, shortcuts }))}`);
      log(`${count}u ${JSON.stringify(webActions({ sessions, session, state, unavailable: "down", shortcuts }))}`);
    }
    if (state) log(`${count} next ${nextSkillRefusal(state)}`);
    count++;
  }
  log(`${count} archive ${archiveRefusal(session)} ${names.map((name) => `${name}=${registryActionRefusal(sessions, session, name)}`).join(" ")}`);
}
log(`cases ${count}`);
flush();

import test from "node:test";
import assert from "node:assert/strict";
import { callText, readableCommand } from "../src/core/tool-action.js";
import { QUEUED_SENT, QUEUED_WHEN } from "../src/core/prompt.js";
import { evidenceAction, lastEventAt } from "../src/core/row-lead.js";
import { parseSessionActivity } from "../src/core/heartbeat.js";
import { inboxDetail } from "../src/web/inbox.js";
import type { RuntimeSession } from "../src/core/types.js";
import { managedSession } from "./helpers.js";

test("a command a person reads at a glance shows as it is, without a leading cd", () => {
  for (const [command, shown] of [
    ["npm run test -- payment", "npm run test -- payment"],
    ["cd /repo/x && npm test", "npm test"],
    ["cd \"/a b\"; git status", "git status"],
    ["  git log --oneline -5\n", "git log --oneline -5"],
    ["uv run python scripts/export.py --dry-run", "uv run python scripts/export.py --dry-run"],
    ["npm run build && npm test", "npm run build && npm test"],
    ["git diff | head -20", "git diff | head -20"],
    ["grep -rn 'two words' src", "grep -rn 'two words' src"],
    ["npm test 2>&1 | tail -5", "npm test 2>&1 | tail -5"],
    ["ls src/*.ts", "ls src/*.ts"],
    ["cd a&&make&&make install", "make&&make install"],
    ["uv run pytest -p no:cacheprovider tests", "uv run pytest -p no:cacheprovider tests"],
    ["python3 -m http.server 8000", "python3 -m http.server 8000"],
    ["bash scripts/smoke.sh --count 2", "bash scripts/smoke.sh --count 2"],
    ["node --test dist/test/a.test.js", "node --test dist/test/a.test.js"],
    ["git config user.name=x", "git config user.name=x"],
  ]) assert.equal(readableCommand(command!), shown, command);
});

test("a command that needs study is not shown; so is one in doubt", () => {
  for (const command of [
    "", "   ",
    "npm test\nrm -rf dist",
    "python3 - <<'EOF'\nprint(1)\nEOF", "cat <<EOF", "cat <<< word",
    "echo $HOME", "kill $(cat pid)", "echo `date`", "diff <(ls a) <(ls b)", "A=1 npm test",
    "for f in *.ts; do wc -l $f; done", "while true; do sleep 1; done", "if [ -f a ]; then ls; fi", "until curl localhost; do sleep 1; done",
    "case x in a) ls;; esac", "f() { ls; }", "(cd a; ls)", "{ ls; pwd; }",
    "cat a | grep b | sort | uniq -c", "ls && pwd && git status && npm test",
    "npm test \\", "eval ls", "node -e 'console.log(1)'", "python3 -c 'print(1)'", "bash -lc 'ls'", "sed -n '1,5p;7q' a",
    'uv run python -c "import torch"', 'sudo bash -c "a | b | c | d"', '/bin/bash -lc "a && b"', 'timeout 60 sh -c "a|b"', 'npx tsx -e "import x"', 'node --eval "process"', "node --eval=1",
    "env A=1 npm test", "export FOO=1 && npm test", "sudo A=1 make",
    `echo ${"x".repeat(120)}`, "npm run test -- pay…", "echo 'open",
  ]) assert.equal(readableCommand(command), undefined, command);
});

test("a running call's whole text keeps a command's lines and an argument uncut, without terminal codes", () => {
  assert.equal(callText("bash", { command: "cd /repo && ls\n\u001b[31mpwd\u001b[0m" }, "/repo"), "cd /repo && ls\npwd");
  assert.equal(callText("read", { path: `/repo/${"x".repeat(200)}.ts` }, "/repo"), `${"x".repeat(200)}.ts`);
  assert.equal(callText("bash", {}, "/repo"), undefined);
  assert.equal(callText("bash", { command: "x".repeat(9_000) }, "/repo")!.length, 4_001, "bounded, with its ellipsis");
});

test("a heartbeat says that a command is a script, and drops a malformed mark", () => {
  assert.deepEqual(parseSessionActivity({ current: { tool: "bash", detail: "set -e", at: 5, script: true } })?.current, { tool: "bash", detail: "set -e", at: 5, script: true });
  assert.deepEqual(parseSessionActivity({ current: { tool: "bash", detail: "ls", at: 5, script: "yes" } })?.current, { tool: "bash", detail: "ls", at: 5 });
});

test("last activity is the newest event Pi reported, from the heartbeat or the live bridge, and unknown without one", () => {
  assert.equal(lastEventAt({ eventAt: 5, recent: [{ tool: "read", at: 9 }] }, undefined), 5);
  assert.equal(lastEventAt({ eventAt: 5 }, 100), 100);
  assert.equal(lastEventAt({ eventAt: 5 }, 3), 5);
  assert.equal(lastEventAt(undefined, 3), 3);
  assert.equal(lastEventAt({ current: { tool: "bash", at: 3 } }, undefined), undefined, "a start alone may not be the newest event");
  assert.deepEqual(parseSessionActivity({ eventAt: 7 }), { eventAt: 7 });
  assert.equal(parseSessionActivity({ eventAt: "7" }), undefined);
  assert.equal(detail({ activity: { eventAt: 7 } }).card.eventAt, 7);
  assert.equal(detail({ status: "waiting", activity: { eventAt: 7 } }).card.eventAt, undefined, "only while it works");
});

test("evidence is named by what it opens", () => {
  const site = (artifact: string, label: string) => evidenceAction({ kind: "site", token: "t", label }, artifact);
  assert.equal(site("https://github.com/masta-g3/plaza/pull/42", "github.com"), "View PR #42");
  assert.equal(site("https://github.com/masta-g3/plaza/pull/42/files?w=1", "github.com"), "View PR #42");
  assert.equal(site("https://github.com/masta-g3/plaza/pulls", "github.com"), "Open github.com");
  assert.equal(site("https://evil.test/github.com/a/b/pull/42", "evil.test"), "Open evil.test");
  assert.equal(site("http://localhost:3000/x", "localhost:3000"), "Open localhost:3000");
  assert.equal(evidenceAction({ kind: "file", token: "t", label: "config/models.py" }, "config/models.py"), "Review diff");
});

test("a waiting message says when it is sent", () => {
  assert.deepEqual(QUEUED_WHEN, { steer: "after this step", followUp: "when the agent finishes" });
  assert.deepEqual(QUEUED_SENT, { steer: "Waiting · goes in after this step", followUp: "Waiting · goes in when the agent finishes" });
});

const steps = [["plan-md", "PL", "Plan"], ["execute", "EX", "Execute"], ["review", "RV", undefined]].map(([id, short, label]) => ({ id: id!, short: short!, ...(label ? { label } : {}) }));
const row = (extra: Partial<RuntimeSession>): RuntimeSession => ({ ...managedSession("a", { group: "map", cwd: "/src/map" }), status: "running", ...extra } as RuntimeSession);
const detail = (extra: Partial<RuntimeSession>) => inboxDetail([row(extra)], "a", 100_000)!;

test("the preview's step comes from the producer's own steps, or from one active, named stage", () => {
  assert.deepEqual(detail({ workflow: { steps, activeIndex: 1, updatedAt: 1 } }).card.step, { at: 2, of: 3, label: "Execute" });
  assert.deepEqual(detail({ workflow: { steps, activeIndex: 2, currentStepComplete: true, updatedAt: 1 } }).card.step, { at: 3, of: 3, label: "RV", done: true });
  const stages = (...states: ("done" | "active" | "pending")[]) => detail({ lens: { stages: states.map((state, index) => ({ label: `Stage ${index}`, state })) } }).card.step;
  assert.deepEqual(stages("done", "active", "pending"), { at: 2, of: 3, label: "Stage 1" });
  assert.equal(stages("active", "active"), undefined, "two at once name no step");
  assert.equal(stages("done", "pending"), undefined);
  assert.equal(detail({}).card.step, undefined);
});

test("the call in flight is worded for reading and keeps its start; the list says Shell command too", () => {
  const now = (current: NonNullable<RuntimeSession["activity"]>["current"]) => { const { card, session } = detail({ activity: { current } }); return [card.running, session.line?.text]; };
  assert.deepEqual(now({ tool: "bash", detail: "npm test", at: 7 }), [{ text: "npm test", detail: "npm test", at: 7 }, "bash npm test"]);
  assert.deepEqual(now({ tool: "bash", detail: "set -e", at: 7, script: true }), [{ text: "Shell command", detail: "set -e", at: 7 }, "Shell command"]);
  // An older extension sends no mark: its first line alone decides, and a cut one is in doubt.
  assert.deepEqual(now({ tool: "bash", detail: "echo $HOME", at: 7 }), [{ text: "Shell command", detail: "echo $HOME", at: 7 }, "Shell command"]);
  assert.deepEqual(now({ tool: "bash", at: 7 }), [{ text: "Shell command", at: 7 }, "Shell command"]);
  assert.deepEqual(now({ tool: "read", detail: "src/a.ts", at: 7 }), [{ text: "read src/a.ts", detail: "src/a.ts", at: 7 }, "read src/a.ts"]);
});

test("a repository that only repeats the project says so", () => {
  assert.equal(detail({}).session.repo?.same, true);
  assert.equal(detail({ group: "atlas" }).session.repo?.same, undefined);
});

test("an error's age is the fault's own time, not the last time someone opened the row", () => {
  const evidence = (heartbeat: object) => ({ status: "error" as const, error: "x", lastActivityAt: 99_000, statusEvidence: { observedAt: 1, reason: "heartbeat-error", tmux: { state: "present" }, acknowledgement: { state: "read" }, workflow: { source: "absent" }, heartbeat: { freshness: "fresh", ...heartbeat } } as unknown as RuntimeSession["statusEvidence"] });
  assert.equal(detail(evidence({ state: "error", stateSince: 40_000, updatedAt: 90_000 })).card.errorAt, 40_000);
  assert.equal(detail(evidence({ state: "running", stateSince: 10_000, updatedAt: 60_000 })).card.errorAt, 60_000, "a crash: its last sign of life");
  assert.equal(detail({ status: "error", error: "x", lastActivityAt: 70_000 }).card.errorAt, 70_000);
  assert.equal(detail({ lastActivityAt: 70_000 }).card.errorAt, undefined);
});

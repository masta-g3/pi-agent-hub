import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { multiRepoWorkspacePath, worktreePath } from "../src/core/paths.js";
import type { ManagedSession } from "../src/core/types.js";
import { aggregateUsage, mergeUsageSnapshots, parseUsageSnapshot } from "../src/core/usage.js";
import { usageProjectNames } from "../src/core/usage-projects.js";
import { USAGE_NOW, usageFixture } from "./usage-fixture.js";

test("usage folders are named by repository and add up to one row each", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "hub-usage-projects-")));
  const previous = process.env.AGENT_WORKTREES_DIR;
  const tickets = join(root, "tickets"), repo = join(root, "Code", "pi-agent-hub");
  process.env.AGENT_WORKTREES_DIR = tickets;
  try {
    await mkdir(join(repo, ".git"), { recursive: true });
    for (const id of ["one", "broken"]) await mkdir(join(tickets, id), { recursive: true });
    await writeFile(join(tickets, "one", "worktree.json"), JSON.stringify({ primaryRepository: "hub", repositories: [{ label: "hub", source: repo }] }));
    await writeFile(join(tickets, "broken", "worktree.json"), "{");
    const expected: Record<string, string> = {
      [repo]: "pi-agent-hub",
      [join(repo, "docs", "gone")]: "pi-agent-hub",
      [join(repo, "agent-work", "worktrees", "t", "pi-agent-hub")]: "pi-agent-hub",
      [join(tickets, "one")]: "pi-agent-hub",
      [join(tickets, "one", ".memory", "x")]: "pi-agent-hub",
      [join(tickets, "one", "hub", "src")]: "pi-agent-hub",
      [join(tickets, "broken")]: "multi-repo",
      [join(tickets, "broken", "wf")]: "wf",
      [worktreePath("rules", "0123456789ab", "topic")]: "rules",
      [multiRepoWorkspacePath("live")]: "pi-agent-hub",
      [multiRepoWorkspacePath("gone")]: "Hub workspaces",
      [multiRepoWorkspacePath("gone-too")]: "Hub workspaces",
      "/tmp/x.AbCd": "scratch",
      [homedir()]: "~",
      "/elsewhere/sentiment": "sentiment",
      "/elsewhere/sentiment/.memory/x": "sentiment",
    };
    const raw = usageFixture(), row = raw.history.projects.at(-1)!;
    const data = mergeUsageSnapshots([parseUsageSnapshot({ ...raw, history: { ...raw.history, projects: Object.keys(expected).map((project) => ({ ...row, project })) } }, USAGE_NOW)!]);
    const sessions = [{ id: "live", cwd: repo }] as ManagedSession[];
    const names = await usageProjectNames(data.histories, sessions, new Map());
    assert.deepEqual(Object.fromEntries(names), expected);

    const before = aggregateUsage(data, "all", "cost", "projects", USAGE_NOW).breakdown;
    const after = aggregateUsage({ ...data, projectNames: names }, "all", "cost", "projects", USAGE_NOW).breakdown;
    assert.equal(after.length, new Set(Object.values(expected)).size);
    assert.equal(after.find((item) => item.name === "pi-agent-hub")!.sessions, row.sessions * 7);
    const tokens = (items: typeof after) => items.reduce((sum, item) => sum + item.tokens, 0);
    assert.equal(tokens(after), tokens(before));
  } finally {
    if (previous === undefined) delete process.env.AGENT_WORKTREES_DIR; else process.env.AGENT_WORKTREES_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});

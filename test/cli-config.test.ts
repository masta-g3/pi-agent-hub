import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Doctor queries tmux: a temp socket dir and no `TMUX` keep it off the default server. */
const tmuxDir = mkdtempSync(join(tmpdir(), "pi-agent-hub-cli-tmux-"));
process.on("exit", () => rmSync(tmuxDir, { recursive: true, force: true }));

async function runCli(args: string[], env: NodeJS.ProcessEnv): Promise<{ stdout: string; stderr: string; code: number | null }> {
  const { TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
  const child = spawn(process.execPath, ["dist/cli.js", ...args], {
    cwd: process.cwd(),
    env: { ...inherited, TMUX_TMPDIR: tmuxDir, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
  const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
  return { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8"), code };
}

test("pi-hub config manages worktree-default", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-config-"));
  const env = { PI_AGENT_HUB_DIR: root };

  const set = await runCli(["config", "set", "worktree-default", "true"], env);
  assert.equal(set.code, 0, set.stderr);
  assert.match(set.stdout, /enabled worktree-default/);

  const get = await runCli(["config", "get"], env);
  assert.equal(get.code, 0, get.stderr);
  assert.equal(JSON.parse(get.stdout).session.worktreeDefault, true);

  const unset = await runCli(["config", "unset", "worktree-default"], env);
  assert.equal(unset.code, 0, unset.stderr);
  assert.match(unset.stdout, /unset worktree-default/);
});

test("pi-hub config manages session-prelude", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-config-"));
  const env = { PI_AGENT_HUB_DIR: root };
  const prelude = "echo setup && echo done";

  const set = await runCli(["config", "set", "session-prelude", prelude], env);
  assert.equal(set.code, 0, set.stderr);
  assert.match(set.stdout, /updated session-prelude/);

  const get = await runCli(["config", "get"], env);
  assert.equal(get.code, 0, get.stderr);
  assert.equal(JSON.parse(get.stdout).session.prelude, prelude);

  const doctor = await runCli(["doctor"], env);
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /session prelude: configured/);
  assert.match(doctor.stdout, /cli package: pi-package-missing/);
  assert.doesNotMatch(doctor.stdout, /echo setup/);

  const unset = await runCli(["config", "unset", "session-prelude"], env);
  assert.equal(unset.code, 0, unset.stderr);
  assert.match(unset.stdout, /unset session-prelude/);

  const after = await runCli(["doctor"], env);
  assert.equal(after.code, 0, after.stderr);
  assert.match(after.stdout, /session prelude: none/);
});


test("pi-hub doctor reports sidebar return binding state", async () => {
  const state = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-sidebar-return-"));
  const sidebarReturn = join(state, "sidebar-return");
  await mkdir(sidebarReturn, { recursive: true });
  await writeFile(join(sidebarReturn, "active.json"), JSON.stringify({
    ownerPid: process.pid,
    dashboardSession: "pi-agent-hub",
    sidebarPane: "%1",
    returnKey: "C-q",
    restorePath: join(sidebarReturn, "previous.tmux"),
  }));

  const doctor = await runCli(["doctor"], { PI_AGENT_HUB_DIR: state });

  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /sidebar return: active C-q -> %1/);
});

test("pi-hub doctor reports Pi package CLI drift", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-install-"));
  const agent = join(root, "agent");
  const state = join(root, "state");
  const piPackage = join(agent, "npm", "node_modules", "pi-agent-hub");
  await mkdir(piPackage, { recursive: true });
  await writeFile(join(piPackage, "package.json"), JSON.stringify({ name: "pi-agent-hub", version: "999.0.0" }));

  const doctor = await runCli(["doctor"], { PI_CODING_AGENT_DIR: agent, PI_AGENT_HUB_DIR: state });

  assert.equal(doctor.code, 0, doctor.stderr);
  assert.match(doctor.stdout, /cli package: version-mismatch/);
  assert.match(doctor.stdout, /pi package: .*999\.0\.0/);
  assert.match(doctor.stdout, /cli warning: PATH may resolve a stale global dashboard CLI/);
});

test("pi-hub doctor reports the registry, the lock, rows missing from tmux and orphans", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-doctor-"));
  const env = { PI_AGENT_HUB_DIR: root };

  // A missing registry file is a valid empty registry.
  const empty = await runCli(["doctor"], env);
  assert.equal(empty.code, 0, empty.stderr);
  assert.match(empty.stdout, /registry: +ok \(0 rows\)/);
  assert.match(empty.stdout, /lock: +none/);
  assert.match(empty.stdout, /tmux missing: 0 rows/);
  assert.match(empty.stdout, /orphans: +0 heartbeats, 0 sockets, 0 tmp/);

  const row = { id: "abc", title: "a", cwd: root, group: "default", tmuxSession: "pi-agent-hub-abc", status: "idle", createdAt: 1, updatedAt: 1 };
  await writeFile(join(root, "registry.json"), JSON.stringify({ version: 1, sessions: [row] }), "utf8");
  await mkdir(join(root, "heartbeats"));
  const old = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
  for (const name of ["heartbeats/orphan.json", "registry.json.4194305.2.tmp"]) {
    await writeFile(join(root, name), "{}", "utf8");
    await utimes(join(root, name), old, old);
  }
  // A dead Hub owner: pid 2^22 + 1 is above macOS's and Linux's default pid_max.
  await mkdir(join(root, "registry.lock"));
  await writeFile(join(root, "registry.lock", "4194305.00000000-0000-4000-8000-000000000000.owner"), "", "utf8");
  const full = await runCli(["doctor"], env);
  assert.equal(full.code, 0, full.stderr);
  assert.match(full.stdout, /registry: +ok \(1 rows\)/);
  assert.match(full.stdout, /lock: +present, \d+s, owner 4194305 dead/);
  assert.match(full.stdout, /tmux missing: 1 rows/);
  // No tmux server runs on the test socket, so the sweep cannot confirm the heartbeat's child is gone and keeps it.
  assert.match(full.stdout, /orphans: +0 heartbeats, 0 sockets, 1 tmp/);

  // A zero-byte registry is unreadable, and doctor fails.
  await writeFile(join(root, "registry.json"), "", "utf8");
  const broken = await runCli(["doctor"], env);
  assert.equal(broken.code, 1);
  assert.match(broken.stdout, /registry: +unreadable: Cannot read .*registry\.json: the file is empty/);
  assert.match(broken.stdout, /lock: +present/);
});

test("non-dashboard subcommands never load the Pi coding-agent package", async () => {
  const root = await mkdtemp(join(tmpdir(), "pi-agent-hub-cli-lazy-"));
  // Reports every resolution of the Pi package on stderr, so a static or dynamic load shows up.
  const hook = `import { registerHooks } from "node:module"; registerHooks({ resolve(specifier, context, next) { if (specifier.startsWith("@earendil-works/pi-coding-agent")) process.stderr.write("LOADED pi-coding-agent\\n"); return next(specifier, context); } });`;
  const run = async (args: string[]) => {
    const { TMUX: _tmux, TMUX_PANE: _pane, ...inherited } = process.env;
    const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(hook)}`, "dist/cli.js", ...args], {
      cwd: process.cwd(), env: { ...inherited, TMUX_TMPDIR: tmuxDir, PI_AGENT_HUB_DIR: root }, stdio: ["ignore", "pipe", "pipe"],
    });
    const stderr: Buffer[] = [];
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdout.resume();
    const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
    return { code, stderr: Buffer.concat(stderr).toString("utf8") };
  };
  for (const args of [["--help"], ["list"], ["config", "get"]]) {
    const result = await run(args);
    assert.equal(result.code, 0, `${args.join(" ")}: ${result.stderr}`);
    assert.doesNotMatch(result.stderr, /LOADED pi-coding-agent/, args.join(" "));
  }
});

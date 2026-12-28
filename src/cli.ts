#!/usr/bin/env node
import { constants } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { cliTuiCommand, hasTmux, inspectSidebarReturnBinding, inspectSwitchReturnBinding } from "./core/tmux.js";
import { configPath, effectiveMcpCatalogPath, effectiveSessionPrelude, effectiveSkillPoolDirs, loadSessionsConfig, setSessionPrelude, setWorktreeDefault, unsetSessionPrelude, unsetWorktreeDefault } from "./core/config.js";
import { extensionPath } from "./core/extension-path.js";
import { formatCliInstallDoctor, formatCliInstallWarning, inspectCliInstall, shouldWarnForCommand } from "./core/install-diagnostics.js";
import { CLI_COMMAND } from "./core/names.js";
import { registryPath, sessionsStateDir } from "./core/paths.js";
import { loadRegistry } from "./core/registry.js";
import { dashboardEnv, openDashboard } from "./app/dashboard.js";
import { deleteManagedSession } from "./app/delete-session.js";
import { explainSession } from "./app/explain-session.js";
import { addManagedSession, forkManagedSession, restartManagedSession, startManagedSession, stopManagedSession } from "./app/session-lifecycle.js";
import { sendMessage } from "./app/send-message.js";
import { inspectState } from "./app/state-doctor.js";
import { DEFAULT_WEB_PORT } from "./web/port.js";

const command = process.argv[2] ?? "dashboard";
const args = process.argv.slice(3);

async function main() {
  switch (command) {
    case "dashboard":
      await warnIfStaleCli(command);
      await dashboard();
      return;
    case "tui":
      await warnIfStaleCli(command);
      // The dashboard and web graphs load the Pi package; other subcommands skip them.
      await (await import("./app/run-tui.js")).runTui();
      return;
    case "web":
      await web(args);
      return;
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return;
    case "list":
      await list();
      return;
    case "explain":
      await explain(args[0]);
      return;
    case "send":
      await send(args);
      return;
    case "add":
      await add(args);
      return;
    case "start":
      await start(args[0]);
      return;
    case "stop":
      await stop(args[0]);
      return;
    case "restart":
      await restart(args[0]);
      return;
    case "delete":
      await deleteCommand(args[0]);
      return;
    case "fork":
      await fork(args);
      return;
    case "mcp-pool":
      await mcpPool();
      return;
    case "doctor":
      await doctor();
      return;
    case "config":
      await configCommand(args);
      return;
    default:
      throw new Error(`Unknown command: ${command}`);
  }
}

function printHelp() {
  console.log(`${CLI_COMMAND}

Usage:
  ${CLI_COMMAND}              open dashboard tmux session
  ${CLI_COMMAND} tui          run TUI directly
  ${CLI_COMMAND} list
  ${CLI_COMMAND} explain <session-id-or-prefix>
  ${CLI_COMMAND} send <session-id-or-prefix> [--steer|--queue] <message>   without a message, reads stdin
  ${CLI_COMMAND} add <cwd> [-g group] [--add-cwd path ...]
  ${CLI_COMMAND} start <session-id>
  ${CLI_COMMAND} stop <session-id>
  ${CLI_COMMAND} restart <session-id>
  ${CLI_COMMAND} delete <session-id>
  ${CLI_COMMAND} fork <session-id> [-g group]
  ${CLI_COMMAND} mcp-pool
  ${CLI_COMMAND} web [--port N]   serve the web app on 127.0.0.1 (default ${DEFAULT_WEB_PORT})
  ${CLI_COMMAND} doctor
  ${CLI_COMMAND} config get
  ${CLI_COMMAND} config set session-prelude <shell snippet>
  ${CLI_COMMAND} config unset session-prelude
  ${CLI_COMMAND} config set worktree-default true|false
  ${CLI_COMMAND} config unset worktree-default
`);
}

async function dashboard() {
  if (!(await hasTmux())) throw new Error(`tmux is required for the dashboard session; use \`${CLI_COMMAND} tui\` to run directly`);
  await openDashboard({
    cwd: process.cwd(),
    command: cliTuiCommand({ nodePath: process.execPath, cliPath: currentCliFile() }),
    insideTmux: Boolean(process.env.TMUX),
    env: dashboardEnv(),
  });
}

async function web(argv: string[]) {
  const value = flag(argv, "--port");
  const port = value === undefined ? DEFAULT_WEB_PORT : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Usage: ${CLI_COMMAND} web [--port N]`);
  await (await import("./web/run-web.js")).runWeb({ port });
}

async function list() {
  const registry = await loadRegistry();
  if (!registry.sessions.length) {
    console.log("No managed Pi sessions.");
    return;
  }
  for (const session of registry.sessions) {
    console.log(`${session.id}\t${session.status}\t${session.group}\t${session.title}\t${session.cwd}`);
  }
}

async function explain(query: string | undefined) {
  if (!query) throw new Error(`Usage: ${CLI_COMMAND} explain <session-id-or-prefix>`);
  console.log(await explainSession(query));
}

async function send(argv: string[]) {
  const [query, ...rest] = argv;
  const steer = rest.includes("--steer");
  const queue = rest.includes("--queue");
  const words = rest.filter((arg) => arg !== "--steer" && arg !== "--queue");
  const usage = `Usage: ${CLI_COMMAND} send <session-id-or-prefix> [--steer|--queue] <message>\nQuote the message, or pass it on stdin.`;
  // A lone unknown option is a typo, not a message.
  if (!query || steer && queue || words.length > 1 || /^--\S+$/u.test(words[0] ?? "")) throw new Error(usage);
  const message = words[0] ?? (process.stdin.isTTY ? "" : (await text(process.stdin)).trimEnd());
  if (!message.trim()) throw new Error(usage);
  await sendMessage(query, message, steer ? "steer" : queue ? "followUp" : "send");
  console.log("accepted");
}

async function add(argv: string[]) {
  const cwdArg = argv[0];
  if (!cwdArg) throw new Error(`Usage: ${CLI_COMMAND} add <cwd> [-g group] [--add-cwd path ...]`);
  const group = flag(argv, "-g") ?? flag(argv, "--group");
  const additionalCwds = flags(argv, "--add-cwd");
  const record = await addManagedSession({ cwd: cwdArg, group, additionalCwds });
  console.log(record.id);
}

async function start(id: string | undefined) {
  if (!id) throw new Error(`Usage: ${CLI_COMMAND} start <session-id>`);
  await startManagedSession(id);
}

async function stop(id: string | undefined) {
  if (!id) throw new Error(`Usage: ${CLI_COMMAND} stop <session-id>`);
  await stopManagedSession(id);
}

async function restart(id: string | undefined) {
  if (!id) throw new Error(`Usage: ${CLI_COMMAND} restart <session-id>`);
  await restartManagedSession(id);
}

async function deleteCommand(id: string | undefined) {
  if (!id) throw new Error(`Usage: ${CLI_COMMAND} delete <session-id>`);
  const deleted = await deleteManagedSession(id);
  console.log(`deleted ${deleted.id}\t${deleted.title}`);
}

async function fork(argv: string[]) {
  const sourceId = argv[0];
  if (!sourceId) throw new Error(`Usage: ${CLI_COMMAND} fork <session-id> [-g group]`);
  const group = flag(argv, "-g") ?? flag(argv, "--group");
  const record = await forkManagedSession(sourceId, { group });
  console.log(record.id);
}

async function mcpPool() {
  const { startMcpPool } = await import("./mcp/pool-daemon.js");
  const pool = await startMcpPool({ socketPath: `${sessionsStateDir()}/pool/pool.sock` });
  console.log(`MCP pool listening at ${pool.socketPath}`);
  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
  });
  await pool.close();
}

async function configCommand(argv: string[]) {
  const action = argv[0];
  if (action === "get") {
    console.log(JSON.stringify(await loadSessionsConfig(), null, 2));
    return;
  }
  if (action === "set" && argv[1] === "session-prelude") {
    const prelude = argv.slice(2).join(" ").trim();
    if (!prelude) throw new Error(`Usage: ${CLI_COMMAND} config set session-prelude <shell snippet>`);
    await setSessionPrelude(prelude);
    console.log("updated session-prelude");
    return;
  }
  if (action === "unset" && argv[1] === "session-prelude") {
    await unsetSessionPrelude();
    console.log("unset session-prelude");
    return;
  }
  if (action === "set" && argv[1] === "worktree-default") {
    const value = argv[2];
    if (value !== "true" && value !== "false") throw new Error(`Usage: ${CLI_COMMAND} config set worktree-default true|false`);
    await setWorktreeDefault(value === "true");
    console.log(`${value === "true" ? "enabled" : "disabled"} worktree-default`);
    return;
  }
  if (action === "unset" && argv[1] === "worktree-default") {
    await unsetWorktreeDefault();
    console.log("unset worktree-default");
    return;
  }
  throw new Error(`Usage: ${CLI_COMMAND} config get|set|unset ...`);
}

async function doctor() {
  const dir = sessionsStateDir();
  await mkdir(dir, { recursive: true });
  await access(dir, constants.W_OK);
  const ext = extensionPath();
  console.log(`sessions dir: ${dir}`);
  console.log(`registry file: ${registryPath()}`);
  console.log(`config:     ${configPath()}`);
  console.log(`session prelude: ${(await effectiveSessionPrelude()) ? "configured" : "none"}`);
  console.log(`skill dirs: ${(await effectiveSkillPoolDirs()).join(", ")}`);
  console.log(`mcp:        ${await effectiveMcpCatalogPath()}`);
  console.log(`writable:   ok`);
  console.log(`tmux:       ${(await hasTmux()) ? "ok" : "missing"}`);
  // The sweep's own presence check, so the counts match what it would remove.
  const state = await inspectState();
  for (const line of state.lines) console.log(line);
  if (!state.ok) process.exitCode = 1;
  for (const line of formatCliInstallDoctor(await inspectCliInstall({ currentFile: currentCliFile() }))) console.log(line);
  const returnKey = await inspectSwitchReturnBinding();
  if (returnKey.active) {
    const state = returnKey.stale ? "stale" : "active";
    console.log(`return key: ${state} ${returnKey.returnKey} ${returnKey.targetSession} -> ${returnKey.controlSession}`);
  }
  const sidebarReturn = await inspectSidebarReturnBinding();
  if (sidebarReturn.active) {
    const state = sidebarReturn.stale ? "stale" : "active";
    console.log(`sidebar return: ${state} ${sidebarReturn.returnKey} -> ${sidebarReturn.sidebarPane}`);
  }
  console.log(`extension:  ${ext}`);
}

async function warnIfStaleCli(activeCommand: string) {
  if (!shouldWarnForCommand(activeCommand)) return;
  const warning = formatCliInstallWarning(await inspectCliInstall({ currentFile: currentCliFile() }));
  if (warning) process.stderr.write(`${warning}\n`);
}

function currentCliFile(): string {
  return fileURLToPath(import.meta.url);
}

function flag(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function flags(argv: string[], name: string): string[] {
  const values: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === name && argv[i + 1]) values.push(argv[i + 1]!);
  }
  return values;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});

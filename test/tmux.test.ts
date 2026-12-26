import test from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { darkTmuxChrome } from "../src/core/chrome.js";
import { attachSessionCommand, cliTuiCommand, configureDashboardStatusBar, configureManagedSessionStatusBar, currentTmuxContext, currentTmuxSession, displayClientMessage, inspectSidebarReturnBinding, inspectSwitchReturnBinding, installSidebarReturnBinding, killPane, listSessions, inspectWindow, killSessions, listTmuxClients, presizeSessionWindow, reconcileSidebarReturnBinding, removeSidebarReturnBinding, resetSessionWindowSize, resizePaneWidth, restoreSwitchReturnBinding, selectPane, sessionPresence, sessionPresenceSnapshot, setDashboardMouse, setSessionAttentionCount, setSessionAttentionCounts, setSessionStatusBarVisible, setPaneSlot, setPaneTitle, setWindowPaneBorderStatus, shellQuote, splitPaneAttach, splitWindowAttach, switchClient, switchClientTo, switchClientWithReturn, type TmuxExec } from "../src/core/tmux.js";
import { runTmuxChain } from "./fixtures/tmux-chain.js";
import type { CommandResult } from "../src/core/types.js";

const execFileAsync = promisify(execFile);

interface Call {
  command: string;
  args: string[];
}

/** `calls` holds each tmux process as invoked; `commands` holds each `;`-chained command on its own. */
function fakeTmux(handler: (call: Call) => CommandResult | Promise<CommandResult>): TmuxExec & { calls: Call[]; commands: Call[] } {
  const calls: Call[] = [];
  const commands: Call[] = [];
  return {
    calls,
    commands,
    async exec(command, args) {
      calls.push({ command, args });
      if (!args.includes(";")) {
        commands.push({ command, args });
        return handler({ command, args });
      }
      return runTmuxChain(args, (part) => {
        const call = { command, args: part };
        commands.push(call);
        return handler(call);
      });
    },
  };
}

/** A full-screen handoff from session `control` on client `/dev/ttys011`; `handle` answers first, other commands print nothing. */
function returnExec(handle: (call: Call) => CommandResult | undefined = () => undefined) {
  return fakeTmux((call) => {
    const answer = handle(call);
    if (answer) return answer;
    if (call.args[0] === "display-message") return { stdout: "/dev/ttys011\t\tcontrol\n", stderr: "" };
    return { stdout: "", stderr: "" };
  });
}

/** A `list-keys -T root` table holding the given bindings. */
function rootTable(...lines: string[]): CommandResult {
  return { stdout: lines.map((line) => `${line}\n`).join(""), stderr: "" };
}

test("dashboard tui command uses current node and CLI file", () => {
  const command = cliTuiCommand({ nodePath: "/opt/node bin/node", cliPath: "/pkg/pi-agent-hub/dist/cli's.js" });

  assert.equal(command, "'/opt/node bin/node' '/pkg/pi-agent-hub/dist/cli'\\''s.js' tui");
  assert.doesNotMatch(command, /^pi-hub tui$/);
});

test("switchClient switches the current tmux client", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await switchClient("pi-agent-hub-dashboard", exec);

  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["switch-client", "-t", "pi-agent-hub-dashboard"] }]);
});

test("attachSessionCommand returns tmux attach argv", () => {
  assert.deepEqual(attachSessionCommand("pi-agent-hub-dashboard"), {
    command: "tmux",
    args: ["attach-session", "-t", "pi-agent-hub-dashboard"],
  });
});

test("shellQuote uses POSIX single quote escaping", () => {
  assert.equal(shellQuote("pkg's path"), "'pkg'\\''s path'");
});

test("inspectWindow reads panes, the follow flag and client sessions in one tmux call", async () => {
  const calls: Call[] = [];
  const exec: TmuxExec & { calls: Call[] } = { calls, async exec(command, args) { calls.push({ command, args }); return { stdout: [
    "pane\t1\t%1\t/dev/ttys001\t1\t0\t0\t42\t60\t160\t60\t\tSidebar title",
    "pane\t1\t%2\t/dev/ttys002\t0\t43\t12\t117\t48\t160\t60\t3\tPanel with spaces\tand tabs",
    "pane\t1\t%3\t/dev/ttys003\t0\tnope\t10\t40\t20\t160\t60\t\tIgnored",
    "client\tclient-a\t/dev/ttys002\tpi-agent-hub-api\t%3\tattached",
    "client\tclient-b\t/dev/ttys004\tsession with spaces\t%8\tattached",
    "invalid",
  ].join("\n"), stderr: "" }; } };

  assert.deepEqual(await inspectWindow("%1", exec), {
    panes: [
      { id: "%1", tty: "/dev/ttys001", active: true, left: 0, top: 0, width: 42, height: 60, windowWidth: 160, windowHeight: 60, title: "Sidebar title" },
      { id: "%2", tty: "/dev/ttys002", active: false, left: 43, top: 12, width: 117, height: 48, windowWidth: 160, windowHeight: 60, slot: 3, title: "Panel with spaces\tand tabs" },
    ],
    clientSessions: new Map([["/dev/ttys002", "pi-agent-hub-api"], ["/dev/ttys004", "session with spaces"]]),
    follow: true,
  });
  assert.deepEqual(exec.calls, [{ command: "tmux", args: [
    "list-panes", "-t", "%1", "-F", "pane\t#{@pi_hub_follow}\t#{pane_id}\t#{pane_tty}\t#{pane_active}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{window_width}\t#{window_height}\t#{@pi_hub_slot}\t#{pane_title}",
    ";", "list-clients", "-F", "client\t#{client_name}\t#{client_tty}\t#{client_session}\t#{pane_id}\t#{client_flags}",
  ] }]);
  const unset = fakeTmux(() => ({ stdout: "pane\t\t%1\t/dev/ttys001\t1\t0\t0\t42\t60\t160\t60\t\t\n", stderr: "" }));
  assert.equal((await inspectWindow("%1", unset)).follow, false);
});

test("setPaneSlot writes transient pane-local slot metadata", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await setPaneSlot("%7", 3, exec);
  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["set-option", "-p", "-t", "%7", "@pi_hub_slot", "3"] }]);
});

test("splitWindowAttach creates a detached side pane at its final size", async () => {
  const exec = fakeTmux(() => ({ stdout: "%2\n", stderr: "" }));

  assert.equal(await splitWindowAttach({ pane: "%1", target: "pi-agent-hub-api's", size: 117 }, exec), "%2");

  assert.deepEqual(exec.calls, [
    { command: "tmux", args: ["split-window", "-d", "-h", "-l", "117", "-P", "-F", "#{pane_id}", "-t", "%1", "env -u TMUX tmux attach-session -t 'pi-agent-hub-api'\\''s'"] },
  ]);
});

test("splitPaneAttach creates a detached panel in either direction", async () => {
  const exec = fakeTmux(() => ({ stdout: "%3\n", stderr: "" }));

  assert.equal(await splitPaneAttach({ pane: "%2", target: "pi-agent-hub-api's", direction: "vertical" }, exec), "%3");

  assert.deepEqual(exec.calls, [
    { command: "tmux", args: ["split-window", "-d", "-v", "-P", "-F", "#{pane_id}", "-t", "%2", "env -u TMUX tmux attach-session -t 'pi-agent-hub-api'\\''s'"] },
  ]);
});

test("session sizing helpers use explicit tmux window and client geometry", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await presizeSessionWindow({ target: "pi-agent-hub-api", width: 117, height: 58 }, exec);
  await resetSessionWindowSize("pi-agent-hub-api", exec);

  assert.deepEqual(exec.calls.map((call) => call.args), [
    ["resize-window", "-t", "pi-agent-hub-api", "-x", "117", "-y", "58"],
    ["set-option", "-w", "-t", "pi-agent-hub-api", "window-size", "latest"],
  ]);
});

test("switchClientTo switches a nested client by tty", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await switchClientTo({ clientTty: "/dev/ttys002", target: "pi-agent-hub-docs" }, exec);

  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["switch-client", "-c", "/dev/ttys002", "-t", "pi-agent-hub-docs"] }]);
});

test("pane helpers target pane ids and window-local border chrome", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await killPane("%2", exec);
  await selectPane("%2", exec);
  await resizePaneWidth("%0", 42, exec);
  await setPaneTitle("%2", "LIVE · API", exec);
  await setWindowPaneBorderStatus("%0", true, undefined, exec);
  await setWindowPaneBorderStatus("%0", false, undefined, exec);

  assert.equal(exec.calls.length, 6, "four pane commands, then one process per border state");
  assert.deepEqual(exec.commands, [
    { command: "tmux", args: ["kill-pane", "-t", "%2"] },
    { command: "tmux", args: ["select-pane", "-t", "%2"] },
    { command: "tmux", args: ["resize-pane", "-t", "%0", "-x", "42"] },
    { command: "tmux", args: ["select-pane", "-t", "%2", "-T", "LIVE · API"] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-format", " #{pane_title} "] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-status", "top"] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-status", "off"] },
    { command: "tmux", args: ["set-option", "-w", "-u", "-t", "%0", "pane-border-format"] },
    { command: "tmux", args: ["set-option", "-w", "-u", "-t", "%0", "pane-border-style"] },
    { command: "tmux", args: ["set-option", "-w", "-u", "-t", "%0", "pane-active-border-style"] },
    { command: "tmux", args: ["set-option", "-w", "-u", "-t", "%0", "pane-border-lines"] },
  ]);
});

test("pane border chrome applies theme-derived active and inactive styles", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await setWindowPaneBorderStatus("%0", true, darkTmuxChrome, exec);
  assert.equal(exec.calls.length, 1);
  assert.deepEqual(exec.commands, [
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-format", darkTmuxChrome.paneBorderFormat] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-style", darkTmuxChrome.paneBorderStyle] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-active-border-style", darkTmuxChrome.paneActiveBorderStyle] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-lines", "heavy"] },
    { command: "tmux", args: ["set-option", "-w", "-t", "%0", "pane-border-status", "top"] },
  ]);
});

test("pane border chrome stops at an unsupported option, as the separate calls did", async () => {
  // tmux 3.1 has no pane-border-lines; the options before it apply and the rest do not.
  const exec = fakeTmux((call) => {
    if (call.args.includes("pane-border-lines")) throw new Error("invalid option: pane-border-lines");
    return { stdout: "", stderr: "" };
  });
  await assert.rejects(setWindowPaneBorderStatus("%0", true, darkTmuxChrome, exec), /pane-border-lines/);
  assert.deepEqual(exec.commands.map((call) => call.args[4]), ["pane-border-format", "pane-border-style", "pane-active-border-style", "pane-border-lines"]);
});

test("listTmuxClients parses exact client focus identity and flags", async () => {
  const exec = fakeTmux(() => ({ stdout: "client-a\t/dev/ttys001\tpi-agent-hub-api\t%3\tattached,focused\nclient-b\t/dev/ttys002\tsession with spaces\t%8\tattached\ninvalid\n", stderr: "" }));

  assert.deepEqual(await listTmuxClients(exec), [
    { name: "client-a", tty: "/dev/ttys001", session: "pi-agent-hub-api", paneId: "%3", flags: ["attached", "focused"] },
    { name: "client-b", tty: "/dev/ttys002", session: "session with spaces", paneId: "%8", flags: ["attached"] },
  ]);
  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["list-clients", "-F", "#{client_name}\t#{client_tty}\t#{client_session}\t#{pane_id}\t#{client_flags}"] }]);
});

test("displayClientMessage targets one client for six seconds with literal-safe text", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await displayClientMessage("client-a", "API #{session_name}\u001b]0;secret\u0007\u001b[31m\nneeds you", exec);
  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["display-message", "-d", "6000", "-c", "client-a", "API ##{session_name} needs you"] }]);
});

test("listSessions and sessionPresenceSnapshot classify one list-sessions result", async () => {
  const exec = fakeTmux(() => ({ stdout: "api\t\t\nother\t\t2\n", stderr: "" }));
  assert.deepEqual(await listSessions(exec), new Map([["api", {}], ["other", { attentionOption: "2" }]]));
  assert.deepEqual(await sessionPresenceSnapshot(["api", "missing"], exec), new Map([
    ["api", { presence: "present" }], ["missing", { presence: "missing" }],
  ]));
  assert.deepEqual(exec.calls.map((call) => call.args), [
    ["list-sessions", "-F", "#{session_name}\t#{@pi_hub_exit}\t#{?#{m:*[!0-9]*,#{@pi_hub_needs}},x,#{@pi_hub_needs}}"],
    ["list-sessions", "-F", "#{session_name}\t#{@pi_hub_exit}\t#{?#{m:*[!0-9]*,#{@pi_hub_needs}},x,#{@pi_hub_needs}}"],
  ]);
});

test("one list-sessions call carries each kept pane's exit status, even for names with tabs or spaces", async () => {
  const exec = fakeTmux(() => ({ stdout: "failed\t3\t\nclean\t\t\nodd\tname with space\t127\t4\n", stderr: "" }));
  assert.deepEqual(await sessionPresenceSnapshot(["failed", "clean", "odd\tname with space", "gone"], exec), new Map([
    ["failed", { presence: "present", exitStatus: 3 }],
    ["clean", { presence: "present" }],
    ["odd\tname with space", { presence: "present", exitStatus: 127, attentionOption: "4" }],
    ["gone", { presence: "missing" }],
  ]));
  assert.equal(exec.calls.length, 1);
});

test("a non-numeric attention option cannot shift the listed fields", async () => {
  // tmux renders any value with a non-digit as `x`, so the line keeps exactly three fields.
  const exec = fakeTmux(() => ({ stdout: "api\t\tx\n", stderr: "" }));
  assert.deepEqual(await listSessions(exec), new Map([["api", { attentionOption: "x" }]]));
});

test("sessionPresenceSnapshot maps no-server to missing and retains unknown errors", async () => {
  const noServer = fakeTmux(() => { throw new Error("tmux list-sessions failed: no server running"); });
  assert.deepEqual(await sessionPresenceSnapshot(["api"], noServer), new Map([["api", { presence: "missing" }]]));
  // After a reboot the socket file is gone; that is no server, not a failed query.
  const noSocket = fakeTmux(() => { throw new Error("tmux list-sessions failed: error connecting to /private/tmp/tmux-501/default (No such file or directory)"); });
  assert.deepEqual(await sessionPresenceSnapshot(["api"], noSocket), new Map([["api", { presence: "missing" }]]));
  const refused = fakeTmux(() => { throw new Error("tmux list-sessions failed: error connecting to /private/tmp/tmux-501/default (Connection refused)"); });
  assert.equal((await sessionPresenceSnapshot(["api"], refused)).get("api")?.presence, "unknown");
  const unknown = fakeTmux(() => { throw new Error("tmux list-sessions failed: permission denied"); });
  assert.deepEqual(await sessionPresenceSnapshot(["api"], unknown), new Map([["api", { presence: "unknown", error: "tmux list-sessions failed: permission denied" }]]));
});

test("sessionPresence distinguishes missing sessions from unknown tmux failures", async () => {
  assert.equal(await sessionPresence("api", fakeTmux(() => ({ stdout: "", stderr: "" }))), "present");
  assert.equal(await sessionPresence("api", fakeTmux(() => { throw new Error("tmux has-session -t api failed: can't find session: api"); })), "missing");
  assert.equal(await sessionPresence("api", fakeTmux(() => { throw new Error("tmux has-session -t api failed: no server running on /tmp/tmux"); })), "missing");
  assert.equal(await sessionPresence("api", fakeTmux(() => { throw new Error("tmux has-session -t api failed: failed to connect to server"); })), "unknown");
  assert.equal(await sessionPresence("api", fakeTmux(() => { throw new Error("tmux has-session -t api failed: permission denied"); })), "unknown");
});

test("configureManagedSessionStatusBar sets a Pi-native right footer", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "package", cwd: "/repo/example-service" }, exec);

  assert.deepEqual(exec.calls.map((call) => call.args), [[
    "set-option", "-t", "pi-agent-hub-api", "status", "on",
    ";", "set-option", "-t", "pi-agent-hub-api", "status-style", "bg=#1a1b26,fg=#a9b1d6",
    ";", "set-option", "-t", "pi-agent-hub-api", "status-right", "#{?#{e|<:#{client_width},80},"
      + "#{?@pi_hub_needs,#[fg=#e0af68]⚑ #{@pi_hub_needs}#[default] │ ,}📁 package │ #[fg=#565f89]#[range=user|pi-hub-return]⌂ hub#[norange]#[default] ,"
      + "#[fg=#565f89]#[range=user|pi-hub-return]ctrl+q return#[norange] · alt+r rename#[default] │ #{?@pi_hub_needs,#[fg=#e0af68]⚑ #{@pi_hub_needs} need you#[fg=#565f89] · alt+w next#[default] │ ,}📁 package | example-service }",
    ";", "set-option", "-t", "pi-agent-hub-api", "status-right-length", "100",
    ";", "set-option", "-t", "pi-agent-hub-api", "status-left", "",
    ";", "set-option", "-t", "pi-agent-hub-api", "status-left-length", "120",
    ";", "set-option", "-t", "pi-agent-hub-api", "window-status-style", "fg=#a9b1d6,bg=#1a1b26",
    ";", "set-option", "-t", "pi-agent-hub-api", "window-status-current-style", "fg=#a9b1d6,bg=#1a1b26",
    ";", "set-option", "-t", "pi-agent-hub-api", "window-status-format", " #I:#W#F ",
    ";", "set-option", "-t", "pi-agent-hub-api", "window-status-current-format", " #I:#W#F ",
  ]]);
});

test("configureManagedSessionStatusBar keeps attention branches free of tmux conditional commas", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "package", cwd: "/repo/example-service", theme: { warning: 3, muted: 244 } }, exec);

  const args = exec.calls[0]?.args ?? [];
  const statusRight = args[args.indexOf("status-right") + 1] ?? "";
  const conditionals = [...statusRight.matchAll(/#\{\?@pi_hub_needs,(.*?),\}/g)].map((match) => match[1]);
  assert.deepEqual(conditionals, [
    "#[fg=colour3]⚑ #{@pi_hub_needs}#[default] │ ",
    "#[fg=colour3]⚑ #{@pi_hub_needs} need you#[fg=colour244] · alt+w next#[default] │ ",
  ]);
});

test("setSessionAttentionCounts chains every write and falls back per session when the chain fails", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  assert.deepEqual(await setSessionAttentionCounts([["pi-agent-hub-api", 2], ["pi-agent-hub-docs", 0]], exec), [true, true]);
  assert.deepEqual(exec.calls.map((call) => call.args), [[
    "set-option", "-t", "pi-agent-hub-api", "@pi_hub_needs", "2",
    ";", "set-option", "-u", "-t", "pi-agent-hub-docs", "@pi_hub_needs",
  ]]);
  assert.deepEqual(await setSessionAttentionCounts([], exec), []);
  assert.equal(exec.calls.length, 1, "nothing to write spawns nothing");

  // A session that vanished mid-chain stops the chain; each write then runs on its own.
  const vanished = fakeTmux((call) => {
    if (call.args.includes("pi-agent-hub-gone")) throw new Error("no such session");
    return { stdout: "", stderr: "" };
  });
  assert.deepEqual(await setSessionAttentionCounts([["pi-agent-hub-gone", 1], ["pi-agent-hub-api", 1]], vanished), [false, true]);
  assert.deepEqual(vanished.calls.slice(1).map((call) => call.args), [
    ["set-option", "-t", "pi-agent-hub-gone", "@pi_hub_needs", "1"],
    ["set-option", "-t", "pi-agent-hub-api", "@pi_hub_needs", "1"],
  ]);
});

/** A tmux server holding `live`; a kill of a name in `stuck` fails and leaves it. */
function killTmux(live: Set<string>, stuck: readonly string[] = []) {
  return fakeTmux(({ args }) => {
    if (args[0] === "list-sessions") return { stdout: [...live].map((name) => `${name}\t\t\n`).join(""), stderr: "" };
    const name = args[2]!.slice(1);
    if (!args[2]!.startsWith("=")) throw new Error(`not an exact target: ${args[2]}`);
    if (stuck.includes(name)) throw new Error("server busy");
    if (args[0] === "has-session" ? !live.has(name) : !live.delete(name)) throw new Error(`can't find session: ${name}`);
    return { stdout: "", stderr: "" };
  });
}

test("killSessions ends the exact sessions that exist with one list and one kill command", async () => {
  const live = new Set(["pi-agent-hub-a", "pi-agent-hub-b", "pi-agent-hub-gone-longer"]);
  const exec = killTmux(live);
  await killSessions(["pi-agent-hub-a", "pi-agent-hub-gone", "pi-agent-hub-b"], undefined, exec);
  assert.deepEqual([...live], ["pi-agent-hub-gone-longer"]);
  assert.deepEqual(exec.calls.slice(1).map((call) => call.args), [["kill-session", "-t", "=pi-agent-hub-a", ";", "kill-session", "-t", "=pi-agent-hub-b"]]);
});

test("killSessions tries every session when one cannot be ended, then reports it", async () => {
  const live = new Set(["a", "b", "c"]);
  await assert.rejects(killSessions(["a", "b", "c"], undefined, killTmux(live, ["b"])), /server busy/);
  assert.deepEqual([...live], ["b"]);
});

test("killSessions keeps each command under tmux's 16 KB limit with 500 long names", async () => {
  const names = Array.from({ length: 500 }, (_, index) => `pi-agent-hub-${String(index).padStart(127, "0")}`);
  const live = new Set(names);
  const exec = killTmux(live);
  await killSessions(names, undefined, exec);
  assert.equal(live.size, 0);
  assert.equal(exec.calls.length, 6);
  for (const { args } of exec.calls) assert.ok(args.reduce((bytes, arg) => bytes + arg.length + 1, 0) < 16_384);
});

test("killSessions kills nothing when presence is unknown or the check refuses", async () => {
  const unknown = fakeTmux(() => { throw new Error("permission denied"); });
  await assert.rejects(killSessions(["a"], undefined, unknown), /permission denied/);
  assert.deepEqual(unknown.calls.map((call) => call.args[0]), ["list-sessions"]);
  const live = new Set(["a", "b"]);
  await assert.rejects(killSessions(["a", "b"], async () => { throw new Error("changed"); }, killTmux(live)), /changed/);
  assert.equal(live.size, 2);
});

test("setSessionAttentionCount sets or unsets the session request count", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await setSessionAttentionCount("pi-agent-hub-api", 2, exec);
  await setSessionAttentionCount("pi-agent-hub-api", 0, exec);

  assert.deepEqual(exec.calls.map((call) => call.args), [
    ["set-option", "-t", "pi-agent-hub-api", "@pi_hub_needs", "2"],
    ["set-option", "-u", "-t", "pi-agent-hub-api", "@pi_hub_needs"],
  ]);
});

test("configureManagedSessionStatusBar keeps chrome configured while hidden in a panel", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "package", cwd: "/repo/example-service", visible: false }, exec);

  const args = exec.calls[0]?.args ?? [];
  assert.deepEqual(args.slice(0, 5), ["set-option", "-t", "pi-agent-hub-api", "status", "off"]);
  assert.ok(args.includes("status-right"));
  assert.ok(args.includes("window-status-current-format"));
});

test("configureManagedSessionStatusBar applies theme-derived chrome", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureManagedSessionStatusBar({
    name: "pi-agent-hub-api",
    title: "package",
    cwd: "/repo/example-service",
    theme: { accent: "#010203", border: 240, dim: "445566" },
  }, exec);

  const args = exec.calls[0]?.args.join("\n") ?? "";
  assert.match(args, /status-style\nbg=colour240,fg=#010203/);
  assert.match(args, /#\[fg=#445566\]#\[range=user\|pi-hub-return\]ctrl\+q return#\[norange\] · alt\+r rename#\[default\]/);
  assert.match(args, /window-status-style\nfg=#010203,bg=colour240/);
});

test("configureManagedSessionStatusBar escapes tmux format markers in labels", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "api #1", cwd: "/repo/proj#ect" }, exec);

  assert.match(exec.calls[0]?.args.join("\n"), /api ##1 \| proj##ect/);

  const branchExec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "fix, then {ship}", cwd: "/repo/a,b" }, branchExec);
  const statusRight = branchExec.calls[0]?.args[branchExec.calls[0].args.indexOf("status-right") + 1] ?? "";
  assert.match(statusRight, /📁 fix#, then \{ship#\} \| a#,b /, "conditional branches escape commas and braces");
});

test("configureDashboardStatusBar overrides inherited colored window formats", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureDashboardStatusBar({ name: "pi-agent-hub-dashboard", cwd: "/repo/example-service" }, exec);

  assert.deepEqual(exec.calls.map((call) => call.args), [[
    "set-option", "-t", "pi-agent-hub-dashboard", "status", "on",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "status-style", "bg=#1a1b26,fg=#a9b1d6",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "status-left", "",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "status-right", "#[fg=#565f89]dashboard#[default] │ 📁 example-service ",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "status-right-length", "100",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "window-status-style", "fg=#a9b1d6,bg=#1a1b26",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "window-status-current-style", "fg=#a9b1d6,bg=#1a1b26",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "window-status-format", " #I:#W#F ",
    ";", "set-option", "-t", "pi-agent-hub-dashboard", "window-status-current-format", " #I:#W#F ",
  ]]);
});

test("configureDashboardStatusBar escapes tmux format markers in the project path", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureDashboardStatusBar({ name: "pi-agent-hub-dashboard", cwd: "/repo/proj#ect" }, exec);

  assert.match(exec.calls[0]?.args.join("\n"), /proj##ect/);
});

test("configureDashboardStatusBar applies theme-derived chrome", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureDashboardStatusBar({ name: "pi-agent-hub-dashboard", cwd: "/repo/example-service", theme: { text: "#111111", accent: "#222222", border: "#333333", dim: 244 } }, exec);

  assert.match(exec.calls[0]?.args.join("\n"), /status-style\nbg=#333333,fg=#111111/);
  assert.match(exec.calls[0]?.args.join("\n"), /#\[fg=colour244\]dashboard#\[default\]/);
  assert.match(exec.calls[0]?.args.join("\n"), /window-status-current-style\nfg=#111111,bg=#333333/);
});

test("configureDashboardStatusBar can keep dashboard chrome configured while status is hidden", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await configureDashboardStatusBar({ name: "pi-agent-hub-dashboard", cwd: "/repo/example-service", visible: false }, exec);

  const args = exec.calls[0]?.args ?? [];
  assert.deepEqual(args.slice(0, 5), ["set-option", "-t", "pi-agent-hub-dashboard", "status", "off"]);
  assert.ok(args.includes("status-right"));
  assert.ok(args.includes("window-status-current-format"));
});

test("setSessionStatusBarVisible toggles only the target session status option", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await setSessionStatusBarVisible({ name: "pi-agent-hub-dashboard", visible: false }, exec);
  await setSessionStatusBarVisible({ name: "pi-agent-hub-dashboard", visible: true }, exec);

  assert.deepEqual(exec.calls, [
    { command: "tmux", args: ["set-option", "-t", "pi-agent-hub-dashboard", "status", "off"] },
    { command: "tmux", args: ["set-option", "-t", "pi-agent-hub-dashboard", "status", "on"] },
  ]);
});

test("setDashboardMouse toggles only the dashboard mouse option", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await setDashboardMouse({ name: "pi-agent-hub", enabled: true }, exec);
  await setDashboardMouse({ name: "pi-agent-hub", enabled: false }, exec);

  assert.deepEqual(exec.calls, [
    { command: "tmux", args: ["set-option", "-t", "pi-agent-hub", "mouse", "on"] },
    { command: "tmux", args: ["set-option", "-u", "-t", "pi-agent-hub", "mouse"] },
  ]);
});

test("currentTmuxSession reads and trims the current tmux session", async () => {
  const exec = fakeTmux(() => ({ stdout: "control\n", stderr: "" }));

  await assert.equal(await currentTmuxSession(exec), "control");
  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["display-message", "-p", "#{session_name}"] }]);
});

test("currentTmuxContext reads the session, client and client size in one call", async () => {
  const exec = fakeTmux(() => ({ stdout: "/dev/ttys011\t160 60\t control \n", stderr: "" }));

  assert.deepEqual(await currentTmuxContext(exec), { session: "control", client: "/dev/ttys011", size: { width: 160, height: 60 } });
  assert.deepEqual(exec.calls, [{ command: "tmux", args: ["display-message", "-p", "#{client_name}\t#{client_width} #{client_height}\t#{session_name}"] }]);
  // A tab inside the session name stays in the name.
  assert.equal((await currentTmuxContext(fakeTmux(() => ({ stdout: "/dev/ttys011\t160 60\tcon\ttrol\n", stderr: "" })))).session, "con\ttrol");
  // No size is not an error: pre-sizing is optional.
  assert.deepEqual(await currentTmuxContext(fakeTmux(() => ({ stdout: "/dev/ttys011\t \tcontrol\n", stderr: "" }))), { session: "control", client: "/dev/ttys011" });
  await assert.rejects(currentTmuxContext(fakeTmux(() => ({ stdout: "\t160 60\tcontrol\n", stderr: "" }))), /current client is empty/);
  await assert.rejects(currentTmuxContext(fakeTmux(() => ({ stdout: "/dev/ttys011\t160 60\t\n", stderr: "" }))), /current session is empty/);
});

test("sidebar bindings deliver guarded spatial and return intents to the exact cockpit pane then restore prior bindings", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const exec = fakeTmux((call) => {
    if (call.args[0] === "list-keys") return rootTable(...["C-q", "M-1", "M-2", "M-3", "M-4", "M-Left", "M-Right", "M-x"].map((key) => `bind-key -T root ${key} send-prefix`));
    return { stdout: "", stderr: "" };
  });

  await installSidebarReturnBinding({ dashboardSession: "pi-agent-hub", sidebarPane: "%1", stateDir }, exec);

  const binds = exec.commands.filter((call) => call.args[0] === "bind-key");
  const keys = ["C-q", "M-1", "M-2", "M-3", "M-4", "M-Left", "M-Right"];
  assert.deepEqual(binds.map((call) => call.args[2]), keys);
  const delivered = ["C-q", "Escape '1'", "Escape '2'", "Escape '3'", "Escape '4'", "Escape '[1;3D'", "Escape '[1;3C'"];
  for (const [index, key] of keys.entries()) {
    assert.deepEqual(binds[index]?.args.slice(3), [
      "if-shell", "-F", "#{==:#{session_name},pi-agent-hub}",
      `send-keys -t '%1' ${delivered[index]}`,
      `send-keys ${key}`,
    ]);
  }
  const status = await inspectSidebarReturnBinding({ stateDir });
  assert.deepEqual(status.active && status.keys, keys);
  assert.match(await readFile(join(stateDir, "previous.tmux"), "utf8"), /M-Right/);
  assert.doesNotMatch(await readFile(join(stateDir, "previous.tmux"), "utf8"), /M-x/, "saves only the keys it binds");
  assert.equal(exec.calls.filter((call) => call.args[0] === "list-keys").length, 1, "one table read");
  assert.equal(exec.calls.filter((call) => call.args.includes("bind-key")).length, 1, "one bind invocation");

  await removeSidebarReturnBinding({ stateDir }, exec);

  assert.deepEqual(exec.calls.filter((call) => call.args[0] === "unbind-key").map((call) => call.args.at(-1)), keys);
  assert.deepEqual(exec.calls.at(-1)?.args, ["source-file", join(stateDir, "previous.tmux")]);
  assert.deepEqual(await inspectSidebarReturnBinding({ stateDir }), { active: false });
});

test("sidebar return cleanup supports legacy state without keys", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const restorePath = join(stateDir, "previous.tmux");
  await writeFile(restorePath, "");
  await writeFile(join(stateDir, "active.json"), JSON.stringify({
    ownerPid: process.pid, dashboardSession: "pi-agent-hub", sidebarPane: "%1", returnKey: "C-q", restorePath,
  }));
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  const status = await inspectSidebarReturnBinding({ stateDir });
  assert.deepEqual(status.active && status.keys, ["C-q"]);
  await removeSidebarReturnBinding({ stateDir }, exec);
  assert.deepEqual(exec.calls.map((call) => call.args), [["unbind-key", "-T", "root", "C-q"]]);
});

test("binding state readers propagate malformed JSON and release sidebar locks", async () => {
  const switchStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const sidebarStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  await writeFile(join(switchStateDir, "active.json"), "{");
  await writeFile(join(sidebarStateDir, "active.json"), "{");

  await assert.rejects(() => inspectSwitchReturnBinding({ stateDir: switchStateDir }), SyntaxError);
  await assert.rejects(() => inspectSidebarReturnBinding({ stateDir: sidebarStateDir }), SyntaxError);

  const sidebarExec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await assert.rejects(() => removeSidebarReturnBinding({ stateDir: sidebarStateDir }, sidebarExec), SyntaxError);
  await assert.rejects(() => access(join(sidebarStateDir, "active.json.lock")), { code: "ENOENT" });
  assert.deepEqual(sidebarExec.calls, []);

  const restoreExec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await assert.rejects(() => restoreSwitchReturnBinding({ stateDir: switchStateDir }, restoreExec), SyntaxError);
  assert.deepEqual(restoreExec.calls, []);
});

test("binding cleanup treats missing active state as a no-op", async () => {
  const switchStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const sidebarStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await removeSidebarReturnBinding({ stateDir: sidebarStateDir }, exec);
  await restoreSwitchReturnBinding({ stateDir: switchStateDir }, exec);

  assert.deepEqual(exec.calls, []);
});

test("sidebar binding install failure rolls back the whole binding set", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const exec = fakeTmux((call) => {
    if (call.args[0] === "list-keys") return { stdout: "", stderr: "" };
    if (call.args[0] === "bind-key" && call.args[2] === "M-Right") throw new Error("bind failed");
    return { stdout: "", stderr: "" };
  });
  await assert.rejects(() => installSidebarReturnBinding({ dashboardSession: "pi-agent-hub", sidebarPane: "%1", stateDir }, exec), /bind failed/);
  assert.deepEqual(exec.calls.filter((call) => call.args[0] === "unbind-key").map((call) => call.args.at(-1)), ["C-q", "M-1", "M-2", "M-3", "M-4", "M-Left", "M-Right"]);
  assert.deepEqual(await inspectSidebarReturnBinding({ stateDir }), { active: false });
});

test("sidebar return reconciliation leaves Ctrl+Q to its own full-screen binding and self-heals afterward", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const switchStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = fakeTmux((call) => ({ stdout: call.args[0] === "list-keys" ? "" : "", stderr: "" }));
  await writeFile(join(switchStateDir, "active.json"), JSON.stringify({
    ownerPid: process.pid,
    controlSession: "pi-agent-hub",
    targetSession: "pi-agent-hub-api",
    returnKey: "C-q",
    restorePath: join(switchStateDir, "previous.tmux"),
  }));

  await reconcileSidebarReturnBinding({
    desired: true,
    dashboardSession: "pi-agent-hub",
    sidebarPane: "%1",
    stateDir,
    switchStateDir,
  }, exec);
  const focusKeys = ["M-1", "M-2", "M-3", "M-4", "M-Left", "M-Right"];
  assert.deepEqual(exec.commands.filter((call) => call.args[0] === "bind-key").map((call) => call.args[2]), focusKeys,
    "pin focus keys work while another client is full screen; Ctrl+Q stays with the full-screen binding");
  exec.calls.length = 0;
  exec.commands.length = 0;

  await rm(join(switchStateDir, "active.json"));
  await reconcileSidebarReturnBinding({
    desired: true,
    dashboardSession: "pi-agent-hub",
    sidebarPane: "%1",
    stateDir,
    switchStateDir,
  }, exec);
  assert.deepEqual(exec.commands.filter((call) => call.args[0] === "bind-key").map((call) => call.args[2]), ["C-q", ...focusKeys]);

  await reconcileSidebarReturnBinding({
    desired: false,
    dashboardSession: "pi-agent-hub",
    sidebarPane: "%1",
    stateDir,
    switchStateDir,
  }, exec);
  assert.equal(exec.calls.some((call) => call.args[0] === "unbind-key"), true);
});

test("sidebar reconciliation preserves a live binding owned by another process", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const switchStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  try {
    assert.ok(child.pid);
    await writeFile(join(stateDir, "active.json"), JSON.stringify({
      ownerPid: child.pid,
      dashboardSession: "pi-agent-hub",
      sidebarPane: "%9",
      returnKey: "C-q",
      restorePath: join(stateDir, "previous.tmux"),
    }));
    const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

    await reconcileSidebarReturnBinding({
      desired: false,
      dashboardSession: "pi-agent-hub",
      sidebarPane: "%1",
      stateDir,
      switchStateDir,
    }, exec);

    assert.deepEqual(exec.calls, []);
    const status = await inspectSidebarReturnBinding({ stateDir });
    assert.equal(status.active && status.ownerPid, child.pid);
  } finally {
    child.kill();
  }
});

test("stale full-screen return state does not block sidebar return reconciliation", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-sidebar-return-"));
  const switchStateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = fakeTmux((call) => ({ stdout: call.args[0] === "list-keys" ? "" : "", stderr: "" }));
  await writeFile(join(switchStateDir, "active.json"), JSON.stringify({
    ownerPid: 999999999,
    controlSession: "pi-agent-hub",
    targetSession: "pi-agent-hub-api",
    returnKey: "C-q",
    restorePath: join(switchStateDir, "previous.tmux"),
  }));

  await reconcileSidebarReturnBinding({
    desired: true,
    dashboardSession: "pi-agent-hub",
    sidebarPane: "%1",
    stateDir,
    switchStateDir,
  }, exec);

  assert.equal(exec.calls.some((call) => call.args[0] === "bind-key"), true);
});

test("switchClientWithReturn installs return binding then switches client", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => {
    const subcommand = call.args[0];
    if (subcommand === "display-message") return { stdout: "/dev/ttys011\t160 60\tcontrol\n", stderr: "" };
    if (subcommand === "list-keys") return rootTable("bind-key -T root C-q send-prefix", "bind-key -T root M-x copy-mode");
  });

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec);
  assert.equal(await readFile(join(stateDir, "previous.tmux"), "utf8"), "bind-key -T root C-q send-prefix\n");

  assert.deepEqual(exec.calls.map((call) => call.args[0] === "bind-key" ? call.args.slice(0, 4) : call.args), [
    ["display-message", "-p", "#{client_name}\t#{client_width} #{client_height}\t#{session_name}"],
    ["list-keys", "-T", "root"],
    ["bind-key", "-n", "C-q", "run-shell"],
    ["resize-window", "-t", "pi-agent-hub-target", "-x", "160", "-y", "59"],
    ["switch-client", "-c", "/dev/ttys011", "-t", "pi-agent-hub-target"],
    ["set-option", "-w", "-t", "pi-agent-hub-target", "window-size", "latest"],
  ]);
  const script = exec.calls.find((call) => call.args[0] === "bind-key")?.args[4] ?? "";
  assert.match(script, /pi-agent-hub-\*/);
  assert.doesNotMatch(script, /\*\);/);
  assert.match(script, /control/);
  assert.match(script, /previous\.tmux/);
  assert.match(script, /active\.json/);
  assert.match(script, /source-file/);
  assert.match(script, /unbind-key/);
  assert.match(script, /"action":"return","key":"ctrl-q"/);
  assert.equal(exec.calls.some((call) => call.args[0] === "bind-key" && call.args[2] === "M-q"), false);
});

test("switchClientWithReturn installs rename action binding when requested", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec();

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir, renameKey: "M-r" }, exec);

  const bindCalls = exec.commands.filter((call) => call.args[0] === "bind-key");
  assert.deepEqual(bindCalls.map((call) => call.args.slice(0, 4)), [
    ["bind-key", "-n", "C-q", "run-shell"],
    ["bind-key", "-n", "M-r", "run-shell"],
  ]);
  const renameScript = bindCalls.find((call) => call.args[2] === "M-r")?.args[4] ?? "";
  assert.match(renameScript, /\{"action":"rename","tmuxSession":"%s"\}' "\$S"/, "names the pressing client's session");
  assert.match(renameScript, /dashboard-action\.json/);
  assert.match(renameScript, /tmux switch-client -c "\$C" -t '=control'/);
  assert.match(renameScript, /unbind-key -T root 'C-q'/);
  assert.doesNotMatch(renameScript, /unbind-key -T root 'M-q'/);
  assert.match(renameScript, /unbind-key -T root 'M-r'/);
});

test("switchClientWithReturn installs a forwarding next-request binding and restores it with the others", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => { if (call.args[0] === "list-keys") return rootTable("bind-key -r -T root M-w copy-mode"); });

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir, renameKey: "M-r", nextRequestKey: "M-w" }, exec);

  const bindCalls = exec.commands.filter((call) => call.args[0] === "bind-key");
  assert.deepEqual(bindCalls.map((call) => call.args.slice(0, 4)), [
    ["bind-key", "-n", "C-q", "run-shell"],
    ["bind-key", "-n", "M-r", "run-shell"],
    ["bind-key", "-n", "M-w", "run-shell"],
  ]);
  const nextScript = bindCalls.find((call) => call.args[2] === "M-w")?.args[4] ?? "";
  assert.match(nextScript, /"action":"next-request","tmuxSession":"%s"/);
  assert.match(nextScript, /tmux switch-client -c "\$C" -t '=control'/);
  assert.match(nextScript, /\*\) tmux send-keys -t "\$P" 'M-w';;/);
  assert.match(nextScript, /unbind-key -T root 'M-w'/);
  assert.match(nextScript, /next-request\.previous\.tmux/);
  assert.equal(await readFile(join(stateDir, "next-request.previous.tmux"), "utf8"), "bind-key -r -T root M-w copy-mode\n");
  assert.equal(await readFile(join(stateDir, "rename.previous.tmux"), "utf8"), "", "an unbound key saves nothing to restore");
  assert.equal(exec.calls.filter((call) => call.args.includes("bind-key")).length, 1, "one bind invocation");
  const returnScript = bindCalls.find((call) => call.args[2] === "C-q")?.args[4] ?? "";
  assert.match(returnScript, /unbind-key -T root 'M-w'/);
  assert.doesNotMatch(returnScript, /\*\);/);
});

test("switchClientWithReturn makes the status-bar return hint clickable and keeps other status clicks", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => { if (call.args[0] === "list-keys") return rootTable("bind-key    -T root MouseDown1StatusLeft      select-window -t =", "bind-key -T root MouseDown1Status select-window -t ="); });

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir, statusClickReturn: true }, exec);

  const mouse = exec.commands.find((call) => call.args[0] === "bind-key" && call.args[2] === "MouseDown1Status")?.args ?? [];
  assert.deepEqual(mouse.slice(0, 6), ["bind-key", "-n", "MouseDown1Status", "if-shell", "-F", "#{==:#{mouse_status_range},pi-hub-return}"]);
  assert.match(mouse[6] ?? "", /^run-shell "C=#\{q:client_name\}; S=#\{q:session_name\}/);
  assert.match(mouse[6] ?? "", /switch-client -c \\"\\\$C\\" -t '=control'/);
  assert.match(mouse[6] ?? "", /unbind-key -T root 'MouseDown1Status'/);
  assert.equal(mouse[7], "select-window -t =", "other status clicks keep the previous binding");
  assert.equal(await readFile(join(stateDir, "status-click.previous.tmux"), "utf8"), "bind-key -T root MouseDown1Status select-window -t =\n");
});

test("managed status bar marks the return hint as a click range", async () => {
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));
  await configureManagedSessionStatusBar({ name: "pi-agent-hub-api", title: "package", cwd: "/repo/example-service" }, exec);
  const statusRight = exec.calls[0]?.args[exec.calls[0].args.indexOf("status-right") + 1] ?? "";
  assert.match(statusRight, /#\[range=user\|pi-hub-return\]ctrl\+q return#\[norange\]/);
});

test("switchClientWithReturn can self-heal a missing return session before cleanup", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => {
    if (call.args[0] === "display-message") return { stdout: "/dev/ttys011\t\tpi-agent-hub-dashboard\n", stderr: "" };
  });

  await switchClientWithReturn({
    targetSession: "pi-agent-hub-target",
    stateDir,
    returnSession: {
      name: "pi-agent-hub-dashboard",
      cwd: "/repo/example-service",
      command: "pi-agent-hub tui",
      env: { PI_CODING_AGENT_DIR: "/tmp/pi agent", PI_AGENT_HUB_DIR: "/tmp/pi-agent-hub" },
    },
  }, exec);

  const script = exec.calls.find((call) => call.args[0] === "bind-key")?.args[4] ?? "";
  assert.match(script, /tmux has-session -t '=pi-agent-hub-dashboard'/);
  assert.match(script, /tmux new-session -d -s 'pi-agent-hub-dashboard' -c '\/repo\/example-service'/);
  assert.match(script, /PI_CODING_AGENT_DIR=.*\/tmp\/pi agent/);
  assert.match(script, /PI_AGENT_HUB_DIR=.*\/tmp\/pi-agent-hub/);
  assert.match(script, /if tmux switch-client -c "\$C" -t '=pi-agent-hub-dashboard'/);
  assert.match(script, /tmux unbind-key -T root 'C-q'/);
  assert.match(script, /then .*rm -f .*previous\.tmux.*active\.json.*; fi/);
});

test("switchClientWithReturn handles absent previous binding", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => { if (call.args[0] === "list-keys") return rootTable("bind-key -T root C-qq send-prefix"); });

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec);

  assert.equal(await readFile(join(stateDir, "previous.tmux"), "utf8"), "", "another key that shares a prefix is not C-q");
  assert.equal(exec.calls.some((call) => call.args[0] === "bind-key"), true);
  assert.equal(exec.calls.some((call) => call.args[0] === "switch-client"), true);
});

test("switchClientWithReturn rethrows unexpected list-keys failures", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => { if (call.args[0] === "list-keys") throw new Error("tmux server unavailable"); });

  await assert.rejects(() => switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec), /tmux server unavailable/);
  assert.equal(exec.calls.some((call) => call.args[0] === "bind-key"), false);
  assert.equal(exec.calls.some((call) => call.args[0] === "resize-window"), false);
  assert.equal(exec.calls.some((call) => call.args[0] === "switch-client"), false);
});

test("switchClientWithReturn resets target sizing and restores binding when switch fails after bind", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => {
    if (call.args[0] === "display-message") return { stdout: "/dev/ttys011\t160 60\tcontrol\n", stderr: "" };
    if (call.args[0] === "list-keys") return { stdout: "bind-key -T root C-q send-prefix\n", stderr: "" };
    if (call.args[0] === "switch-client") throw new Error("switch failed");
  });

  await assert.rejects(() => switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec), /switch failed/);

  const switchIndex = exec.calls.findIndex((call) => call.args[0] === "switch-client");
  const resetIndex = exec.calls.findIndex((call, index) => index > switchIndex && call.args.includes("window-size"));
  const unbindIndex = exec.calls.findIndex((call, index) => index > switchIndex && call.args[0] === "unbind-key");
  const sourceIndex = exec.calls.findIndex((call, index) => index > switchIndex && call.args[0] === "source-file");
  assert.notEqual(resetIndex, -1);
  assert.ok(resetIndex < unbindIndex);
  assert.notEqual(unbindIndex, -1);
  assert.notEqual(sourceIndex, -1);
});

test("switchClientWithReturn preserves the return binding when the post-switch size reset fails", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const exec = returnExec((call) => {
    if (call.args[0] === "display-message") return { stdout: "/dev/ttys011\t160 60\tcontrol\n", stderr: "" };
    if (call.args[0] === "list-keys") return { stdout: "bind-key -T root C-q send-prefix\n", stderr: "" };
    if (call.args[0] === "set-option") throw new Error("reset failed");
  });

  await assert.rejects(() => switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec), /reset failed/);

  assert.equal(exec.calls.some((call) => call.args[0] === "switch-client"), true);
  assert.equal(exec.calls.some((call) => call.args[0] === "unbind-key"), false);
  assert.equal(JSON.parse(await readFile(join(stateDir, "active.json"), "utf8")).targetSession, "pi-agent-hub-target");
});

test("inspectSwitchReturnBinding reports missing and stale return state", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));

  assert.deepEqual(await inspectSwitchReturnBinding({ stateDir }), { active: false });

  const previousPath = join(stateDir, "previous.tmux");
  await writeFile(join(stateDir, "active.json"), JSON.stringify({
    ownerPid: 999999999,
    controlSession: "pi-agent-hub-dashboard",
    targetSession: "pi-agent-hub-target",
    returnKey: "C-q",
    restorePath: previousPath,
  }));

  const status = await inspectSwitchReturnBinding({ stateDir });
  assert.equal(status.active, true);
  if (status.active) {
    assert.equal(status.stale, true);
    assert.equal(status.controlSession, "pi-agent-hub-dashboard");
  }
});

test("restoreSwitchReturnBinding restores active binding without rebinding", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const previousPath = join(stateDir, "previous.tmux");
  await writeFile(previousPath, "bind-key -T root C-q send-prefix\n");
  await writeFile(join(stateDir, "active.json"), JSON.stringify({
    ownerPid: process.pid,
    controlSession: "old-control",
    targetSession: "pi-agent-hub-old",
    returnKey: "C-q",
    restorePath: previousPath,
  }));
  const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

  await restoreSwitchReturnBinding({ stateDir }, exec);

  assert.deepEqual(exec.calls.map((call) => call.args), [
    ["unbind-key", "-T", "root", "C-q"],
    ["source-file", previousPath],
  ]);
});

test("switchClientWithReturn refuses to replace a live foreign return binding", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const previousPath = join(stateDir, "previous.tmux");
  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], { stdio: "ignore" });
  try {
    assert.ok(child.pid);
    await writeFile(previousPath, "", "utf8");
    await writeFile(join(stateDir, "active.json"), JSON.stringify({
      ownerPid: child.pid,
      controlSession: "other-control",
      targetSession: "pi-agent-hub-other",
      returnKey: "C-q",
      restorePath: previousPath,
    }));
    const exec = fakeTmux(() => ({ stdout: "", stderr: "" }));

    await assert.rejects(() => switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec), /already active/);
    assert.deepEqual(exec.calls, []);
  } finally {
    child.kill();
  }
});

test("switchClientWithReturn restores stale active binding before rebinding", async () => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  const previousPath = join(stateDir, "previous.tmux");
  await writeFile(previousPath, "bind-key -T root C-q send-prefix\n");
  await writeFile(join(stateDir, "active.json"), JSON.stringify({
    ownerPid: 999999999,
    controlSession: "old-control",
    targetSession: "pi-agent-hub-old",
    returnKey: "C-q",
    restorePath: previousPath,
  }));
  const exec = returnExec();

  await switchClientWithReturn({ targetSession: "pi-agent-hub-target", stateDir }, exec);

  assert.deepEqual(exec.calls.slice(0, 2).map((call) => call.args[0]), ["unbind-key", "source-file"]);
  const active = JSON.parse(await readFile(join(stateDir, "active.json"), "utf8")) as { targetSession: string };
  assert.equal(active.targetSession, "pi-agent-hub-target");
});

/** Runs a generated return script the way tmux would for one pressing client, against a stub `tmux` on PATH. */
async function runReturnScript(script: string, input: {
  client: string; session: string; pane: string;
  clients: ReadonlyArray<readonly [tty: string, session: string]>;
  paneTtys: readonly string[];
}): Promise<string[]> {
  const dir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-run-"));
  try {
    const stub = join(dir, "tmux");
    await writeFile(stub, [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> '${join(dir, "log")}'`,
      "case \"$1\" in",
      `  list-clients) cat '${join(dir, "clients")}';;`,
      `  list-panes) cat '${join(dir, "panes")}';;`,
      "esac",
      "exit 0",
    ].join("\n"), { mode: 0o755 });
    await writeFile(join(dir, "clients"), input.clients.map(([tty, session]) => `${tty} ${session}\n`).join(""));
    await writeFile(join(dir, "panes"), input.paneTtys.map((tty) => `${tty}\n`).join(""));
    await writeFile(join(dir, "log"), "");
    // tmux format expansion for the pressing client, then `##` → `#`.
    const expanded = script
      .replaceAll("#{q:client_name}", input.client)
      .replaceAll("#{q:session_name}", input.session)
      .replaceAll("#{q:pane_id}", input.pane)
      .replaceAll("##", "#");
    await execFileAsync("/bin/sh", ["-c", expanded], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
    return (await readFile(join(dir, "log"), "utf8")).split("\n").filter(Boolean);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function twoClientHandoff() {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-agent-hub-return-"));
  let bound = false;
  const exec = fakeTmux((call) => {
    if (call.args[0] === "display-message") return { stdout: "/dev/ttysB\t\tpi-agent-hub\n", stderr: "" };
    if (call.args[0] === "list-keys") {
      return rootTable(...["C-q", "M-r", "M-w", "MouseDown1Status"].map((key) => bound ? `bind-key -T root ${key} run-shell hub` : `bind-key -T root ${key} display-message user-${key}`));
    }
    if (call.args[0] === "bind-key") bound = true;
    return { stdout: "", stderr: "" };
  });
  const options = { stateDir, renameKey: "M-r", nextRequestKey: "M-w", statusClickReturn: true, sidebarPane: "%1" };
  await switchClientWithReturn({ ...options, targetSession: "pi-agent-hub-a" }, exec);
  exec.calls.length = 0;
  exec.commands.length = 0;
  await switchClientWithReturn({ ...options, targetSession: "pi-agent-hub-b" }, exec);
  const scripts = new Map(exec.commands.filter((call) => call.args[0] === "bind-key").map((call) => [call.args[2]!, call.args.slice(3)]));
  return { stateDir, exec, scripts, script: (key: string) => scripts.get(key)?.[1] ?? "" };
}

test("a second handoff keeps the user's saved bindings instead of saving Hub's own", async () => {
  const { stateDir, exec } = await twoClientHandoff();
  assert.equal(exec.calls.some((call) => call.args[0] === "list-keys" || call.args[0] === "unbind-key"), false);
  assert.equal(await readFile(join(stateDir, "previous.tmux"), "utf8"), "bind-key -T root C-q display-message user-C-q\n");
  assert.equal(await readFile(join(stateDir, "rename.previous.tmux"), "utf8"), "bind-key -T root M-r display-message user-M-r\n");
  assert.equal(await readFile(join(stateDir, "status-click.previous.tmux"), "utf8"), "bind-key -T root MouseDown1Status display-message user-MouseDown1Status\n");
  const active = JSON.parse(await readFile(join(stateDir, "active.json"), "utf8")) as { targetSession: string; keyBindings: { key: string }[] };
  assert.equal(active.targetSession, "pi-agent-hub-b");
  assert.deepEqual(active.keyBindings.map((binding) => binding.key), ["C-q", "M-r", "M-w", "MouseDown1Status"]);
});

test("return keys act on the pressing client, and the binding stays until the last full-screen client returns", async () => {
  const { stateDir, scripts, script } = await twoClientHandoff();
  // Client A returned already; B is still in its session. A pin's nested client (pane tty) does not count.
  const afterA = { clients: [["/dev/ttysA", "pi-agent-hub"], ["/dev/ttysB", "pi-agent-hub-b"], ["/dev/ttys050", "pi-agent-hub-c"]] as const, paneTtys: ["/dev/ttys040", "/dev/ttys050"] };

  const first = await runReturnScript(script("C-q"), { client: "/dev/ttysA", session: "pi-agent-hub-a", pane: "%5", ...afterA });
  assert.ok(first.includes("switch-client -c /dev/ttysA -t =pi-agent-hub"), "switches the pressing client");
  assert.equal(first.some((line) => line.startsWith("unbind-key") || line.startsWith("source-file")), false, "B keeps its keys");
  await access(join(stateDir, "active.json"));
  assert.equal(await readFile(join(stateDir, "dashboard-action.json"), "utf8"), '{"action":"return","key":"ctrl-q"}');

  const rename = await runReturnScript(script("M-r"), { client: "/dev/ttysB", session: "pi-agent-hub-b", pane: "%6", ...afterA });
  assert.ok(rename.includes("switch-client -c /dev/ttysB -t =pi-agent-hub"));
  assert.equal(await readFile(join(stateDir, "dashboard-action.json"), "utf8"), '{"action":"rename","tmuxSession":"pi-agent-hub-b"}', "renames B's own session");
  const next = await runReturnScript(script("M-w"), { client: "/dev/ttysA", session: "pi-agent-hub-a", pane: "%5", ...afterA });
  assert.equal(await readFile(join(stateDir, "dashboard-action.json"), "utf8"), '{"action":"next-request","tmuxSession":"pi-agent-hub-a"}');
  assert.ok(next.includes("switch-client -c /dev/ttysA -t =pi-agent-hub"));
  const outside = await runReturnScript(script("M-w"), { client: "/dev/ttysA", session: "work", pane: "%7", ...afterA });
  assert.deepEqual(outside, ["send-keys -t %7 M-w"], "passes through to the pressing client's pane");
  const inDashboard = await runReturnScript(script("C-q"), { client: "/dev/ttysA", session: "pi-agent-hub", pane: "%2", ...afterA });
  assert.deepEqual(inDashboard, ["send-keys -t %1 C-q"], "a pin's Ctrl+Q still reaches the cockpit");

  const click = scripts.get("MouseDown1Status") ?? [];
  assert.equal(click[4], "display-message user-MouseDown1Status", "other status clicks run the user's binding, not Hub's");
  const tap = (click[3] ?? "").replace(/^run-shell "/, "").replace(/"$/, "").replace(/\\(["\\$])/g, "$1");

  const last = await runReturnScript(tap, { client: "/dev/ttysB", session: "pi-agent-hub-b", pane: "%6",
    clients: [["/dev/ttysA", "pi-agent-hub"], ["/dev/ttysB", "pi-agent-hub"], ["/dev/ttys050", "pi-agent-hub-c"]], paneTtys: afterA.paneTtys });
  assert.ok(last.includes("switch-client -c /dev/ttysB -t =pi-agent-hub"));
  for (const key of ["C-q", "M-r", "M-w", "MouseDown1Status"]) assert.ok(last.includes(`unbind-key -T root ${key}`), key);
  assert.ok(last.includes(`source-file ${join(stateDir, "previous.tmux")}`), "restores the user's original binding");
  await assert.rejects(() => access(join(stateDir, "active.json")), { code: "ENOENT" });
  await assert.rejects(() => access(join(stateDir, "previous.tmux")), { code: "ENOENT" });
});

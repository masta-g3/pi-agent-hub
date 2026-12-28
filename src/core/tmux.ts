import { execFile } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { errorMessage, isErrno, readJsonOr, withFileLock, writeJsonAtomic } from "./atomic-json.js";
import { tmuxChromeFromTheme, type ChromeThemeTokens, type TmuxChrome } from "./chrome.js";
import { MANAGED_SESSION_PREFIX } from "./names.js";
import { sessionsStateDir } from "./paths.js";
import { plainTerminalText } from "./terminal-text.js";
import { pidAlive } from "./web-status.js";
import type { CommandResult, TmuxPresence, TmuxPresenceResult } from "./types.js";

export type { TmuxPresence, TmuxPresenceResult } from "./types.js";

const execFileAsync = promisify(execFile);

export interface TmuxExec {
  exec(command: string, args: string[]): Promise<CommandResult>;
}

export const realTmuxExec: TmuxExec = {
  async exec(command, args) {
    try {
      const result = await execFileAsync(command, args, { encoding: "utf8" });
      return { stdout: result.stdout, stderr: result.stderr };
    } catch (error) {
      if (typeof error === "object" && error !== null && "stdout" in error && "stderr" in error) {
        const failed = error as { stdout: string; stderr: string; message: string };
        throw new Error(`${command} ${args.join(" ")} failed: ${failed.stderr || failed.message}`);
      }
      throw error;
    }
  },
};

export function cliTuiCommand(input: { nodePath: string; cliPath: string }): string {
  return `${shellQuote(input.nodePath)} ${shellQuote(input.cliPath)} tui`;
}

export async function hasTmux(exec: TmuxExec = realTmuxExec): Promise<boolean> {
  try {
    await exec.exec("tmux", ["-V"]);
    return true;
  } catch {
    return false;
  }
}

/** The session option the managed launch wrapper sets to Pi's non-zero exit status while it keeps the pane open. */
export const EXIT_STATUS_OPTION = "@pi_hub_exit";

// No server, and a socket that does not exist (the state after a reboot), both confirm every session is gone.
const NO_SERVER = /no server running|error connecting to .*\(No such file or directory\)/i;

/** Every tmux session by name, with the exit status the launch wrapper recorded and the attention count option, if any. */
export async function listSessions(exec: TmuxExec = realTmuxExec): Promise<Map<string, { exitStatus?: number; attentionOption?: string }>> {
  // Any other attention value reads as `x`, so a hand-set value cannot shift the fields and still differs from every count.
  const needs = `#{@${ATTENTION_COUNT_OPTION}}`;
  const result = await exec.exec("tmux", ["list-sessions", "-F", `#{session_name}\t#{${EXIT_STATUS_OPTION}}\t#{?#{m:*[!0-9]*,${needs}},x,${needs}}`]);
  return new Map(result.stdout.split(/\r?\n/).flatMap((line) => {
    // Both option fields hold no tab, so the last two tabs end the name even if the name holds a tab.
    const needsSplit = line.lastIndexOf("\t");
    const exitSplit = needsSplit < 0 ? -1 : line.lastIndexOf("\t", needsSplit - 1);
    const name = (exitSplit < 0 ? line : line.slice(0, exitSplit)).trim();
    const exit = exitSplit < 0 ? "" : line.slice(exitSplit + 1, needsSplit).trim();
    const needs = exitSplit < 0 ? "" : line.slice(needsSplit + 1).trim();
    if (!name) return [];
    return [[name, { ...(/^\d+$/.test(exit) ? { exitStatus: Number(exit) } : {}), ...(needs ? { attentionOption: needs } : {}) }] as const];
  }));
}

export async function sessionPresenceSnapshot(
  names: readonly string[],
  exec: TmuxExec = realTmuxExec,
): Promise<Map<string, TmuxPresenceResult>> {
  try {
    const listed = await listSessions(exec);
    return new Map(names.map((name): [string, TmuxPresenceResult] => {
      const found = listed.get(name);
      return [name, found ? { presence: "present", ...found } : { presence: "missing" }];
    }));
  } catch (error) {
    const message = errorMessage(error);
    const presence: TmuxPresence = NO_SERVER.test(message) ? "missing" : "unknown";
    return new Map(names.map((name) => [name, { presence, ...(presence === "unknown" ? { error: message } : {}) }]));
  }
}

export async function sessionPresence(name: string, exec: TmuxExec = realTmuxExec): Promise<TmuxPresence> {
  try {
    await exec.exec("tmux", ["has-session", "-t", name]);
    return "present";
  } catch (error) {
    const message = errorMessage(error);
    return /can't find session/i.test(message) || NO_SERVER.test(message) ? "missing" : "unknown";
  }
}

/** When tmux made the session, in whole seconds as milliseconds. */
export async function sessionCreatedAt(name: string, exec: TmuxExec = realTmuxExec): Promise<number> {
  return Number((await exec.exec("tmux", ["display-message", "-p", "-t", `=${name}:`, "#{session_created}"])).stdout) * 1000;
}

export async function sessionExists(name: string, exec: TmuxExec = realTmuxExec): Promise<boolean> {
  return await sessionPresence(name, exec) === "present";
}

export async function newSession(options: {
  name: string;
  cwd: string;
  command: string;
  env?: Record<string, string>;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  const assignments = Object.entries(options.env ?? {}).map(([key, value]) => `${key}=${shellQuote(value)}`);
  const command = [...assignments, options.command].join(" ");
  await exec.exec("tmux", ["new-session", "-d", "-s", options.name, "-c", options.cwd, command]);
}

export async function killSession(name: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["kill-session", "-t", name]);
}

/** Kills in one tmux process: tmux refuses a command line over 16 KB, which 100 names of 140 characters stay under. */
export const KILL_BATCH = 100;

/** Kills up to `KILL_BATCH` exact names in one tmux process. The first failure stops the rest, so the caller retries each alone. */
export async function killSessionBatch(names: readonly string[], exec: TmuxExec = realTmuxExec): Promise<void> {
  if (names.length) await exec.exec("tmux", chainCommands(names.map((name) => ["kill-session", "-t", `=${name}`])));
}

/**
 * Ends every named session that exists. Throws before any kill when tmux cannot say which exist, and after trying
 * them all when one could not be ended. `check` runs right before every kill command and refuses it by throwing.
 */
export async function killSessions(names: readonly string[], check?: () => Promise<void>, exec: TmuxExec = realTmuxExec): Promise<void> {
  if (!names.length) return;
  const found = await sessionPresenceSnapshot(names, exec);
  const unknown = [...found.values()].find((item) => item.presence === "unknown");
  if (unknown) throw new Error(unknown.error);
  const present = [...found.keys()].filter((name) => found.get(name)!.presence === "present");
  const failures: unknown[] = [];
  for (let at = 0; at < present.length; at += KILL_BATCH) {
    const batch = present.slice(at, at + KILL_BATCH);
    await check?.();
    try {
      await killSessionBatch(batch, exec);
    } catch {
      for (const name of batch) {
        await check?.();
        try {
          await killSession(`=${name}`, exec);
        } catch (error) {
          // Already ended by the chain, or on its own.
          if (await sessionPresence(`=${name}`, exec) !== "missing") failures.push(error);
        }
      }
    }
  }
  if (failures.length) throw failures[0];
}

export async function switchClient(name: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["switch-client", "-t", name]);
}

export function attachSessionCommand(name: string): { command: "tmux"; args: ["attach-session", "-t", string] } {
  return { command: "tmux", args: ["attach-session", "-t", name] };
}

export interface WindowPane {
  id: string;
  tty: string;
  active: boolean;
  left: number;
  top: number;
  width: number;
  height: number;
  windowWidth: number;
  windowHeight: number;
  slot?: number;
  title?: string;
}

export interface WindowInspection {
  panes: WindowPane[];
  /** Every tmux client's session by tty; pin panes are nested clients whose tty is the pane tty. */
  clientSessions: Map<string, string>;
  /** The window's transient follow-view flag. */
  follow: boolean;
}

const PANE_LINE = "pane\t";
const CLIENT_LINE = "client\t";
const WINDOW_PANE_FORMAT = "#{pane_id}\t#{pane_tty}\t#{pane_active}\t#{pane_left}\t#{pane_top}\t#{pane_width}\t#{pane_height}\t#{window_width}\t#{window_height}\t#{@pi_hub_slot}\t#{pane_title}";

/** One tmux process for a presence read: the window's panes, its follow flag, and every client's session. */
export async function inspectWindow(pane: string, exec: TmuxExec = realTmuxExec): Promise<WindowInspection> {
  const result = await exec.exec("tmux", [
    "list-panes", "-t", pane, "-F", `${PANE_LINE}#{@pi_hub_follow}\t${WINDOW_PANE_FORMAT}`,
    ";", "list-clients", "-F", `${CLIENT_LINE}${TMUX_CLIENT_FORMAT}`,
  ]);
  const panes: WindowPane[] = [];
  const clientSessions = new Map<string, string>();
  let follow = false;
  for (const line of result.stdout.split(/\r?\n/)) {
    if (line.startsWith(CLIENT_LINE)) {
      const client = parseTmuxClient(line.slice(CLIENT_LINE.length));
      if (client) clientSessions.set(client.tty, client.session);
      continue;
    }
    if (!line.startsWith(PANE_LINE)) continue;
    const rest = line.slice(PANE_LINE.length);
    const split = rest.indexOf("\t");
    if (split < 0) continue;
    if (rest.slice(0, split) === "1") follow = true;
    const windowPane = parseWindowPane(rest.slice(split + 1));
    if (windowPane) panes.push(windowPane);
  }
  return { panes, clientSessions, follow };
}

function parseWindowPane(line: string): WindowPane | undefined {
  if (!line.trim()) return undefined;
  // The first ten fields have fixed meaning. Rejoin the rest because pane
  // titles may contain tabs (and spaces must never be collapsed).
  const [id, tty, active, ...rest] = line.split("\t");
  const geometry = rest.slice(0, 6).map(Number);
  if (!id || !tty || geometry.length !== 6 || geometry.some((value) => !Number.isFinite(value))) return undefined;
  const [left, top, width, height, windowWidth, windowHeight] = geometry as [number, number, number, number, number, number];
  const slot = Number(rest[6]);
  const title = rest.slice(7).join("\t");
  return { id, tty, active: active === "1", left, top, width, height, windowWidth, windowHeight,
    ...(Number.isInteger(slot) && slot >= 1 && slot <= 4 ? { slot } : {}),
    ...(rest.length >= 8 ? { title } : {}),
  };
}

export async function splitWindowAttach(options: { pane: string; target: string; size: number }, exec: TmuxExec = realTmuxExec): Promise<string> {
  return splitPaneAttach({ pane: options.pane, target: options.target, direction: "horizontal", size: options.size }, exec);
}

export async function splitPaneAttach(options: {
  pane: string;
  target: string;
  direction: "horizontal" | "vertical";
  size?: number;
}, exec: TmuxExec = realTmuxExec): Promise<string> {
  const direction = options.direction === "horizontal" ? "-h" : "-v";
  const size = options.size === undefined ? [] : ["-l", String(options.size)];
  const result = await exec.exec("tmux", [
    "split-window", "-d", direction, ...size, "-P", "-F", "#{pane_id}", "-t", options.pane,
    `env -u TMUX tmux attach-session -t ${shellQuote(options.target)}`,
  ]);
  const paneId = result.stdout.trim();
  if (!paneId) throw new Error("tmux did not report the new pane id");
  return paneId;
}

export async function switchClientTo(options: { clientTty: string; target: string }, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["switch-client", "-c", options.clientTty, "-t", options.target]);
}

export async function presizeSessionWindow(options: { target: string; width: number; height: number }, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["resize-window", "-t", options.target, "-x", String(options.width), "-y", String(options.height)]);
}

export async function resetSessionWindowSize(target: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["set-option", "-w", "-t", target, "window-size", "latest"]);
}

export async function killPane(paneId: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["kill-pane", "-t", paneId]);
}

export async function resizePaneWidth(paneId: string, width: number, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["resize-pane", "-t", paneId, "-x", String(width)]);
}

export async function windowZoomed(paneId: string, exec: TmuxExec = realTmuxExec): Promise<boolean> {
  const result = await exec.exec("tmux", ["display-message", "-p", "-t", paneId, "#{window_zoomed_flag}"]);
  return result.stdout.trim() === "1";
}

export async function togglePaneZoom(paneId: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["resize-pane", "-Z", "-t", paneId]);
}

export async function selectPane(paneId: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["select-pane", "-t", paneId]);
}

export async function setPaneTitle(paneId: string, title: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["select-pane", "-t", paneId, "-T", title]);
}

export async function setPaneSlot(paneId: string, slot: number, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["set-option", "-p", "-t", paneId, "@pi_hub_slot", String(slot)]);
}

/** Follow view is transient dashboard-window state, like pin slots; `inspectWindow` reads it. */
export async function setWindowFollowFlag(pane: string, on: boolean, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", on
    ? ["set-option", "-w", "-t", pane, "@pi_hub_follow", "1"]
    : ["set-option", "-wu", "-t", pane, "@pi_hub_follow"]);
}

/** One tmux process; like the sequential calls it replaces, the first failing option stops the rest. */
export async function setWindowPaneBorderStatus(paneId: string, visible: boolean, chrome?: TmuxChrome, exec: TmuxExec = realTmuxExec): Promise<void> {
  const set = (key: string, value: string) => ["set-option", "-w", "-t", paneId, key, value];
  const unset = (key: string) => ["set-option", "-w", "-u", "-t", paneId, key];
  await exec.exec("tmux", chainCommands(visible
    ? [
      set("pane-border-format", chrome?.paneBorderFormat ?? " #{pane_title} "),
      ...(chrome ? [
        set("pane-border-style", chrome.paneBorderStyle),
        set("pane-active-border-style", chrome.paneActiveBorderStyle),
        // Heavy lines make the accent-colored focused outline readable; a background tint fights Pi's own panels.
        set("pane-border-lines", "heavy"),
      ] : []),
      set("pane-border-status", "top"),
    ]
    : [
      set("pane-border-status", "off"),
      unset("pane-border-format"),
      unset("pane-border-style"),
      unset("pane-active-border-style"),
      unset("pane-border-lines"),
    ]));
}

export interface TmuxClient {
  name: string;
  tty: string;
  session: string;
  paneId: string;
  flags: string[];
}

const TMUX_CLIENT_FORMAT = "#{client_name}\t#{client_tty}\t#{client_session}\t#{pane_id}\t#{client_flags}";

export async function listTmuxClients(exec: TmuxExec = realTmuxExec): Promise<TmuxClient[]> {
  const result = await exec.exec("tmux", ["list-clients", "-F", TMUX_CLIENT_FORMAT]);
  return result.stdout.split(/\r?\n/).flatMap((line) => {
    const client = parseTmuxClient(line);
    return client ? [client] : [];
  });
}

function parseTmuxClient(line: string): TmuxClient | undefined {
  const [name, tty, session, paneId, flags] = line.split("\t");
  if (!name || !tty || !session || !paneId || flags === undefined) return undefined;
  return { name, tty, session, paneId, flags: flags.split(",").filter(Boolean) };
}

export async function displayClientMessage(client: string, message: string, exec: TmuxExec = realTmuxExec): Promise<void> {
  const literal = plainTerminalText(message).replace(/#/gu, "##");
  if (!literal) return;
  await exec.exec("tmux", ["display-message", "-d", "6000", "-c", client, literal]);
}

type TmuxStatusOption = readonly [key: string, value: string];

function statusBarArgs(options: {
  name: string;
  chrome: TmuxChrome;
  visible?: boolean | "keep";
  sideOptions: readonly TmuxStatusOption[];
}): string[] {
  const setOption = (key: string, value: string): string[] => [";", "set-option", "-t", options.name, key, value];
  return [
    ...options.visible === "keep" ? [] : setOption("status", options.visible === false ? "off" : "on"),
    ...setOption("status-style", options.chrome.statusStyle),
    ...options.sideOptions.flatMap(([key, value]) => setOption(key, value)),
    ...setOption("window-status-style", options.chrome.windowStatusStyle),
    ...setOption("window-status-current-style", options.chrome.windowStatusCurrentStyle),
    ...setOption("window-status-format", " #I:#W#F "),
    ...setOption("window-status-current-format", " #I:#W#F "),
  ].slice(1);
}

export async function configureManagedSessionStatusBar(options: {
  name: string;
  title: string;
  cwd: string;
  theme?: ChromeThemeTokens;
  /** `keep` leaves the bar shown or hidden as it is, for a caller that does not know the dashboard's pins. */
  visible?: boolean | "keep";
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  const chrome = tmuxChromeFromTheme(options.theme);
  // tmux condition branches use commas, so the attention branch must not contain any.
  const attention = `#{?@${ATTENTION_COUNT_OPTION},#[fg=${chrome.attentionColor}]⚑ #{@${ATTENTION_COUNT_OPTION}} need you#[fg=${chrome.hintColor}] · alt+w next#[default] │ ,}`;
  const phoneAttention = `#{?@${ATTENTION_COUNT_OPTION},#[fg=${chrome.attentionColor}]⚑ #{@${ATTENTION_COUNT_OPTION}}#[default] │ ,}`;
  const returnHint = (label: string) => `#[range=user|${RETURN_STATUS_RANGE}]${label}#[norange]`;
  const title = tmuxBranchText(options.title);
  const wide = `#[fg=${chrome.hintColor}]${returnHint("ctrl+q return")} · alt+r rename#[default] │ ${attention}📁 ${title} | ${tmuxBranchText(projectDisplayName(options.cwd))} `;
  // tmux cuts long status-right text from the left, so phone clients get the tappable return last.
  const phone = `${phoneAttention}📁 ${title} │ #[fg=${chrome.hintColor}]${returnHint("⌂ hub")}#[default] `;
  const statusRight = `#{?#{e|<:#{client_width},${PHONE_STATUS_WIDTH}},${phone},${wide}}`;
  await exec.exec("tmux", statusBarArgs({
    name: options.name,
    chrome,
    visible: options.visible,
    sideOptions: [
      ["status-right", statusRight],
      ["status-right-length", "100"],
      ["status-left", ""],
      ["status-left-length", "120"],
    ],
  }));
}

const ATTENTION_COUNT_OPTION = "pi_hub_needs";
// tmux 3.4+ reports this status-line range on click; older versions ignore the range and keep the text.
const RETURN_STATUS_RANGE = "pi-hub-return";
const PHONE_STATUS_WIDTH = 80;
const STATUS_CLICK_KEY = "MouseDown1Status";

function attentionCountArgs(name: string, count: number): string[] {
  return count > 0
    ? ["set-option", "-t", name, `@${ATTENTION_COUNT_OPTION}`, String(count)]
    : ["set-option", "-u", "-t", name, `@${ATTENTION_COUNT_OPTION}`];
}

export async function setSessionAttentionCount(name: string, count: number, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", attentionCountArgs(name, count));
}

/**
 * Writes every count in one tmux process and reports which writes landed. A failed command stops the chain (a session
 * can vanish mid-chain), so a failed chain retries each write on its own.
 */
export async function setSessionAttentionCounts(counts: readonly (readonly [name: string, count: number])[], exec: TmuxExec = realTmuxExec): Promise<boolean[]> {
  if (!counts.length) return [];
  try {
    await exec.exec("tmux", chainCommands(counts.map(([name, count]) => attentionCountArgs(name, count))));
    return counts.map(() => true);
  } catch {
    const results = await Promise.allSettled(counts.map(([name, count]) => setSessionAttentionCount(name, count, exec)));
    return results.map((result) => result.status === "fulfilled");
  }
}

export async function setSessionStatusBarVisible(options: {
  name: string;
  visible: boolean;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  await exec.exec("tmux", ["set-option", "-t", options.name, "status", options.visible ? "on" : "off"]);
}

export async function setDashboardMouse(options: {
  name: string;
  enabled: boolean;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  if (options.enabled) await exec.exec("tmux", ["set-option", "-t", options.name, "mouse", "on"]);
  else await exec.exec("tmux", ["set-option", "-u", "-t", options.name, "mouse"]);
}

export async function configureDashboardStatusBar(options: {
  name: string;
  cwd: string;
  theme?: ChromeThemeTokens;
  visible?: boolean;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  const chrome = tmuxChromeFromTheme(options.theme);
  const statusRight = `#[fg=${chrome.hintColor}]dashboard#[default] │ 📁 ${tmuxFormatText(projectDisplayName(options.cwd))} `;
  await exec.exec("tmux", statusBarArgs({
    name: options.name,
    chrome,
    visible: options.visible,
    sideOptions: [
      ["status-left", ""],
      ["status-right", statusRight],
      ["status-right-length", "100"],
    ],
  }));
}

export interface SwitchClientOptions {
  targetSession: string;
  returnKey?: string;
  managedPrefix?: string;
  stateDir?: string;
  renameKey?: string;
  nextRequestKey?: string;
  /** Let a tap on the managed status bar's return hint act like the return key. */
  statusClickReturn?: boolean;
  /** Dashboard pane that receives the return key pressed in the dashboard session (pin Ctrl+Q). */
  sidebarPane?: string;
  actionPath?: string;
  returnSession?: {
    name: string;
    cwd: string;
    command: string;
    env?: Record<string, string>;
  };
}

interface SavedKeyBinding {
  key: string;
  restorePath: string;
}

interface ActiveReturnBinding {
  ownerPid: number;
  controlSession: string;
  targetSession: string;
  returnKey: string;
  restorePath: string;
  keyBindings?: SavedKeyBinding[];
}

export type SwitchReturnBindingStatus =
  | { active: false }
  | (ActiveReturnBinding & { active: true; stale: boolean });

export async function currentTmuxSession(exec: TmuxExec = realTmuxExec): Promise<string> {
  const result = await exec.exec("tmux", ["display-message", "-p", "#{session_name}"]);
  const session = result.stdout.trim();
  if (!session) throw new Error("tmux current session is empty");
  return session;
}

/** The current session, client and client size in one read; all three come from the same client context. */
export async function currentTmuxContext(exec: TmuxExec = realTmuxExec): Promise<{ session: string; client: string; size?: { width: number; height: number } }> {
  const result = await exec.exec("tmux", ["display-message", "-p", "#{client_name}\t#{client_width} #{client_height}\t#{session_name}"]);
  // The session name comes last, so a tab inside it stays in the name.
  const [client = "", size = "", ...name] = result.stdout.replace(/\r?\n$/, "").split("\t");
  const session = name.join("\t").trim();
  if (!session) throw new Error("tmux current session is empty");
  if (!client.trim()) throw new Error("tmux current client is empty");
  const [width, height] = size.trim().split(/\s+/).map(Number);
  return {
    session,
    client: client.trim(),
    // Pre-sizing is optional, so a size tmux cannot report is simply absent.
    ...(Number.isFinite(width) && Number.isFinite(height) && size.trim() ? { size: { width: width!, height: height! } } : {}),
  };
}

export async function switchClientWithReturn(
  options: SwitchClientOptions,
  exec: TmuxExec = realTmuxExec,
): Promise<void> {
  const returnKey = options.returnKey ?? "C-q";
  const managedPrefix = options.managedPrefix ?? MANAGED_SESSION_PREFIX;
  const stateDir = options.stateDir ?? join(sessionsStateDir(), "return-key");
  const activePath = join(stateDir, "active.json");
  const restorePath = join(stateDir, "previous.tmux");
  const actionPath = options.actionPath ?? join(stateDir, "dashboard-action.json");

  await mkdir(stateDir, { recursive: true });
  // Another client of this dashboard is still full screen: keep the bindings saved by the first handoff, so the
  // user's own bindings (not Hub's) are what the last return restores.
  const existing = await readJsonOr<ActiveReturnBinding | undefined>(activePath, undefined);
  const reused = existing?.ownerPid === process.pid;
  if (!reused) await restoreSwitchReturnBinding({ stateDir, refuseLiveForeignOwner: true }, exec);

  const { session: controlSession, client: controlClient, size: controlSize } = await currentTmuxContext(exec);
  const returnKeys = [returnKey];
  const keyBindings: SavedKeyBinding[] = reused ? [...savedKeyBindings(existing)] : [];
  // Read once, and only for a key not saved yet: a reused handoff keeps the bindings it saved first.
  let rootBindings: Promise<Map<string, string>> | undefined;
  const saveKeyBinding = async (key: string, path: string) => {
    const saved = keyBindings.find((binding) => binding.key === key);
    if (saved) return await readFile(saved.restorePath, "utf8").catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) return "";
      throw error;
    });
    const previous = (await (rootBindings ??= rootKeyBindings(exec))).get(key) ?? "";
    await writeFile(path, previous, "utf8");
    keyBindings.push({ key, restorePath: path });
    return previous;
  };
  for (const key of returnKeys) await saveKeyBinding(key, restorePath);
  if (options.renameKey) await saveKeyBinding(options.renameKey, join(stateDir, "rename.previous.tmux"));
  if (options.nextRequestKey) await saveKeyBinding(options.nextRequestKey, join(stateDir, "next-request.previous.tmux"));
  const previousStatusClick = options.statusClickReturn
    ? await saveKeyBinding(STATUS_CLICK_KEY, join(stateDir, "status-click.previous.tmux"))
    : "";

  const active: ActiveReturnBinding = {
    ownerPid: process.pid,
    controlSession,
    targetSession: options.targetSession,
    returnKey,
    restorePath,
    keyBindings,
  };
  await writeFile(activePath, `${JSON.stringify(active, null, 2)}\n`, "utf8");

  const script = (action: ReturnAction, extra: { passthroughKey?: string; dashboardKey?: string } = {}) => returnBindingScript({
    controlSession,
    activePath,
    managedPrefix,
    keyBindings,
    returnSession: options.returnSession,
    actionPath,
    action,
    ...extra,
    sidebarPane: options.sidebarPane,
  });
  let targetPresized = false;
  let switched = false;
  const binds: string[][] = returnKeys.map((key) => ["bind-key", "-n", key, "run-shell", script("return", { dashboardKey: key })]);
  if (options.renameKey) binds.push(["bind-key", "-n", options.renameKey, "run-shell", script("rename")]);
  if (options.nextRequestKey) binds.push(["bind-key", "-n", options.nextRequestKey, "run-shell", script("next-request", { passthroughKey: options.nextRequestKey })]);
  if (options.statusClickReturn) {
    const otherClick = boundCommand(previousStatusClick, STATUS_CLICK_KEY);
    binds.push(["bind-key", "-n", STATUS_CLICK_KEY, "if-shell", "-F", `#{==:#{mouse_status_range},${RETURN_STATUS_RANGE}}`,
      `run-shell ${tmuxQuote(script("return"))}`, ...(otherClick ? [otherClick] : [])]);
  }
  try {
    // One tmux process; a failed bind stops the rest and the rollback below restores every saved key.
    await exec.exec("tmux", chainCommands(binds));
    if (controlSize) {
      try {
        await presizeSessionWindow({ target: options.targetSession, width: controlSize.width, height: controlSize.height - 1 }, exec);
        targetPresized = true;
      } catch {
        // Pre-sizing is optional; switching must still work if tmux cannot apply the target geometry.
      }
    }
    await exec.exec("tmux", ["switch-client", "-c", controlClient, "-t", options.targetSession]);
    switched = true;
    if (targetPresized) await resetSessionWindowSize(options.targetSession, exec);
  } catch (error) {
    if (targetPresized && !switched) await resetSessionWindowSize(options.targetSession, exec).catch(() => {});
    // A reused binding still serves the client that is full screen; only a binding made here is rolled back.
    if (!switched && !reused) {
      try {
        await restoreSwitchReturnBinding({ stateDir, onlyOwnerPid: process.pid }, exec);
      } catch (restoreError) {
        throw new Error(`${errorMessage(error)}; restore failed: ${errorMessage(restoreError)}`);
      }
    }
    throw error;
  }
}

export async function inspectSwitchReturnBinding(options: { stateDir?: string } = {}): Promise<SwitchReturnBindingStatus> {
  return inspectSavedBinding<ActiveReturnBinding>(join(options.stateDir ?? join(sessionsStateDir(), "return-key"), "active.json"));
}

async function inspectSavedBinding<T extends { ownerPid: number }>(activePath: string): Promise<{ active: false } | (T & { active: true; stale: boolean })> {
  const active = await readJsonOr<T | undefined>(activePath, undefined);
  if (active === undefined) return { active: false };
  return { ...active, active: true, stale: !pidAlive(active.ownerPid) };
}

/** The saved binding at `activePath`, unless another owner holds it: `onlyOwnerPid` skips it, `refuseLiveForeignOwner` throws for a live one. */
async function readOwnedBinding<T extends { ownerPid: number }>(
  activePath: string,
  name: string,
  options: { onlyOwnerPid?: number; refuseLiveForeignOwner?: boolean },
): Promise<T | undefined> {
  const active = await readJsonOr<T | undefined>(activePath, undefined);
  if (active === undefined) return undefined;
  if (options.onlyOwnerPid !== undefined && active.ownerPid !== options.onlyOwnerPid) return undefined;
  if (options.refuseLiveForeignOwner && active.ownerPid !== process.pid && pidAlive(active.ownerPid)) {
    throw new Error(`${name} is already active for pid ${active.ownerPid}`);
  }
  return active;
}

async function unbindRootKey(key: string, exec: TmuxExec): Promise<void> {
  try {
    await exec.exec("tmux", ["unbind-key", "-T", "root", key]);
  } catch (error) {
    if (!errorMessage(error).includes("unknown key")) throw error;
  }
}

/** Sources the saved `list-keys` lines, if any, then removes the file. */
async function restoreSavedKeys(restorePath: string, exec: TmuxExec): Promise<void> {
  let previous = "";
  try {
    previous = await readFile(restorePath, "utf8");
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  if (previous.trim()) await exec.exec("tmux", ["source-file", restorePath]);
  await rm(restorePath, { force: true });
}

/**
 * Every root-table binding by key, each as its sourceable `list-keys` line. One read for all keys, so an
 * unbound key is simply absent instead of failing a per-key lookup.
 */
async function rootKeyBindings(exec: TmuxExec = realTmuxExec): Promise<Map<string, string>> {
  const result = await exec.exec("tmux", ["list-keys", "-T", "root"]);
  const bindings = new Map<string, string>();
  for (const line of result.stdout.split(/\r?\n/)) {
    const key = /^bind-key\s+(?:-r\s+)?-T\s+root\s+(\S+)/.exec(line)?.[1];
    if (key) bindings.set(key, `${line}\n`);
  }
  return bindings;
}

/** One tmux invocation that runs each command in turn, as tmux's own `\\;` separator does. */
function chainCommands(commands: readonly string[][]): string[] {
  return commands.flatMap((command, index) => index ? [";", ...command] : command);
}

interface ActiveSidebarReturnBinding {
  ownerPid: number;
  dashboardSession: string;
  sidebarPane: string;
  returnKey: string;
  keys?: string[];
  restorePath: string;
}

export type SidebarReturnBindingStatus =
  | { active: false }
  | (ActiveSidebarReturnBinding & { active: true; stale: boolean });

export async function inspectSidebarReturnBinding(options: { stateDir?: string } = {}): Promise<SidebarReturnBindingStatus> {
  const status = await inspectSavedBinding<ActiveSidebarReturnBinding>(join(options.stateDir ?? join(sessionsStateDir(), "sidebar-return"), "active.json"));
  return status.active ? { ...status, keys: status.keys ?? [status.returnKey] } : status;
}

export async function installSidebarReturnBinding(options: {
  dashboardSession: string;
  sidebarPane: string;
  stateDir?: string;
  returnKey?: string;
  /** False while a full-screen return binding owns the return key. */
  includeReturnKey?: boolean;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  const stateDir = options.stateDir ?? join(sessionsStateDir(), "sidebar-return");
  const activePath = join(stateDir, "active.json");
  await withFileLock(activePath, async () => {
    const restorePath = join(stateDir, "previous.tmux");
    const returnKey = options.returnKey ?? "C-q";
    const focusKeys = ["M-1", "M-2", "M-3", "M-4", "M-Left", "M-Right"];
    const keys = options.includeReturnKey === false ? focusKeys : [...new Set([returnKey, ...focusKeys])];
    await removeSidebarReturnBindingUnlocked({ stateDir, refuseLiveForeignOwner: true }, exec);
    const bindings = await rootKeyBindings(exec);
    await writeFile(restorePath, keys.flatMap((key) => bindings.get(key) ?? []).join(""), "utf8");
    await writeJsonAtomic(activePath, {
      ownerPid: process.pid,
      dashboardSession: options.dashboardSession,
      sidebarPane: options.sidebarPane,
      returnKey,
      keys,
      restorePath,
    } satisfies ActiveSidebarReturnBinding);

    const dashboardGuard = `#{==:#{session_name},${options.dashboardSession}}`;
    const bindIntent = (key: string, delivered = key) => [
      "bind-key", "-n", key,
      "if-shell", "-F", dashboardGuard,
      `send-keys -t ${shellQuote(options.sidebarPane)} ${delivered}`,
      `send-keys ${key}`,
    ];
    // Alt+Up/Down stay with Pi, which uses Alt+Up to edit queued messages.
    const arrows = { Left: "D", Right: "C" } as const;
    const binds = [
      ...(keys.includes(returnKey) ? [bindIntent(returnKey)] : []),
      ...[1, 2, 3, 4].map((slot) => bindIntent(`M-${slot}`, `Escape '${slot}'`)),
      ...Object.entries(arrows).map(([direction, suffix]) => bindIntent(`M-${direction}`, `Escape '[1;3${suffix}'`)),
    ];
    try {
      // One tmux process; a failed bind stops the rest and the removal below restores every saved key.
      await exec.exec("tmux", chainCommands(binds));
    } catch (error) {
      await removeSidebarReturnBindingUnlocked({ stateDir, onlyOwnerPid: process.pid }, exec);
      throw error;
    }
  });
}

export async function removeSidebarReturnBinding(
  options: { stateDir?: string; onlyOwnerPid?: number; refuseLiveForeignOwner?: boolean } = {},
  exec: TmuxExec = realTmuxExec,
): Promise<void> {
  const stateDir = options.stateDir ?? join(sessionsStateDir(), "sidebar-return");
  await withFileLock(join(stateDir, "active.json"), () => removeSidebarReturnBindingUnlocked({ ...options, stateDir }, exec));
}

async function removeSidebarReturnBindingUnlocked(
  options: { stateDir: string; onlyOwnerPid?: number; refuseLiveForeignOwner?: boolean },
  exec: TmuxExec,
): Promise<void> {
  const activePath = join(options.stateDir, "active.json");
  const active = await readOwnedBinding<ActiveSidebarReturnBinding>(activePath, "tmux sidebar return binding", options);
  if (active === undefined) return;
  for (const key of active.keys ?? [active.returnKey]) await unbindRootKey(key, exec);
  await restoreSavedKeys(active.restorePath, exec);
  await rm(activePath, { force: true });
}

export async function reconcileSidebarReturnBinding(options: {
  desired: boolean;
  dashboardSession: string;
  sidebarPane: string;
  stateDir?: string;
  switchStateDir?: string;
}, exec: TmuxExec = realTmuxExec): Promise<void> {
  let switchBinding = await inspectSwitchReturnBinding({ stateDir: options.switchStateDir });
  if (switchBinding.active && switchBinding.stale) {
    await restoreSwitchReturnBinding({ stateDir: options.switchStateDir, onlyOwnerPid: switchBinding.ownerPid }, exec);
    switchBinding = await inspectSwitchReturnBinding({ stateDir: options.switchStateDir });
    if (switchBinding.active) return;
  }
  if (switchBinding.active && switchBinding.ownerPid !== process.pid) return;
  // While this dashboard's full-screen binding serves another client, it owns Ctrl+Q (and routes it to the
  // sidebar pane in the dashboard session); the sidebar binds only its focus keys under it.
  const includeReturnKey = !switchBinding.active;

  const sidebarBinding = await inspectSidebarReturnBinding({ stateDir: options.stateDir });
  if (options.desired) {
    // Reinstall only to add the return key once the full-screen binding is gone; removing a set that holds it
    // would restore the key's older binding over the full-screen one.
    if (sidebarBinding.active && !sidebarBinding.stale && (sidebarBinding.ownerPid !== process.pid || !includeReturnKey
      || (sidebarBinding.keys ?? [sidebarBinding.returnKey]).includes(sidebarBinding.returnKey))) return;
    await installSidebarReturnBinding({
      dashboardSession: options.dashboardSession,
      sidebarPane: options.sidebarPane,
      stateDir: options.stateDir,
      includeReturnKey,
    }, exec);
    return;
  }
  if (sidebarBinding.active && (sidebarBinding.stale || sidebarBinding.ownerPid === process.pid)) {
    await removeSidebarReturnBinding({ stateDir: options.stateDir, onlyOwnerPid: sidebarBinding.ownerPid }, exec);
  }
}

export async function restoreSwitchReturnBinding(
  options: { stateDir?: string; onlyOwnerPid?: number; refuseLiveForeignOwner?: boolean } = {},
  exec: TmuxExec = realTmuxExec,
): Promise<void> {
  const activePath = join(options.stateDir ?? join(sessionsStateDir(), "return-key"), "active.json");
  const active = await readOwnedBinding<ActiveReturnBinding>(activePath, "tmux return binding", options);
  if (active === undefined) return;
  const keyBindings = savedKeyBindings(active);
  for (const binding of keyBindings) await unbindRootKey(binding.key, exec);
  for (const binding of keyBindings) await restoreSavedKeys(binding.restorePath, exec);
  await rm(activePath, { force: true });
}

function savedKeyBindings(active: ActiveReturnBinding): SavedKeyBinding[] {
  return active.keyBindings ?? [{ key: active.returnKey, restorePath: active.restorePath }];
}

type ReturnAction = "return" | "rename" | "next-request";

/**
 * Root bindings are server-global, so the script acts only on the client that pressed the key: tmux expands
 * `#{client_name}`, `#{session_name}` and `#{pane_id}` for that client when the binding runs.
 */
function returnBindingScript(input: {
  controlSession: string;
  activePath: string;
  managedPrefix: string;
  keyBindings: SavedKeyBinding[];
  returnSession?: {
    name: string;
    cwd: string;
    command: string;
    env?: Record<string, string>;
  };
  actionPath: string;
  action: ReturnAction;
  passthroughKey?: string;
  /** Key sent to `sidebarPane` when pressed in the dashboard session. */
  dashboardKey?: string;
  sidebarPane?: string;
}): string {
  const prefixPattern = shellCasePrefix(input.managedPrefix);
  const restorePaths = input.keyBindings.map((binding) => binding.restorePath);
  const restore = [
    ...input.keyBindings.map((binding) => `tmux unbind-key -T root ${shellQuote(binding.key)} 2>/dev/null || true`),
    ...restorePaths.map((path) => `test -s ${shellQuote(path)} && tmux source-file ${shellQuote(path)}`),
    `rm -f ${[...restorePaths, input.activePath].map(shellQuote).join(" ")}`,
  ].join("; ");
  const writeAction = input.action === "return"
    ? `printf %s ${shellQuote(JSON.stringify({ action: "return", key: "ctrl-q" }))}`
    : `printf ${shellQuote(`{"action":"${input.action}","tmuxSession":"%s"}`)} "$S"`;
  // Clients still full screen in a managed session. Pin and follow panes are nested clients whose tty is a
  // pane tty; they never wait on this binding.
  const fullScreenRemains = `tmux list-clients -F '#{client_tty} #{client_session}' | while read -r t s; do case "$s" in ${prefixPattern}*) echo "$t";; esac; done`
    + ` | grep -qvxF "$(tmux list-panes -a -F '#{pane_tty}')"`;
  const returnCommand = input.returnSession ? commandWithEnv(input.returnSession.command, input.returnSession.env) : "";
  // `=` matches the name exactly; a bare `pi-agent-hub` would prefix-match a managed session once the dashboard is gone.
  const controlTarget = shellQuote(`=${input.controlSession}`);
  const ensureReturnSession = input.returnSession?.name === input.controlSession
    ? `tmux has-session -t ${controlTarget} 2>/dev/null || tmux new-session -d -s ${shellQuote(input.controlSession)} -c ${shellQuote(input.returnSession.cwd)} ${shellQuote(returnCommand)} 2>/dev/null || true; `
    : "";
  const dashboardBranch = input.dashboardKey && input.sidebarPane
    ? ` ${shellQuote(input.controlSession)}) tmux send-keys -t ${shellQuote(input.sidebarPane)} ${shellQuote(input.dashboardKey)};;`
    : "";
  const script = `case "$S" in ${prefixPattern}*) `
    + `${ensureReturnSession}if tmux switch-client -c "$C" -t ${controlTarget} 2>/dev/null; then `
    + `${writeAction} > ${shellQuote(input.actionPath)}; ${fullScreenRemains} || { ${restore}; }; fi;;`
    + dashboardBranch
    + `${input.passthroughKey ? ` *) tmux send-keys -t "$P" ${shellQuote(input.passthroughKey)};;` : ""} esac`;
  // run-shell expands formats, so every literal `#` is doubled.
  return `C=#{q:client_name}; S=#{q:session_name}; P=#{q:pane_id}; ${tmuxFormatText(script)}`;
}

/** The command part of one `list-keys` line, so a wrapper binding can still run it. */
function boundCommand(listKeysOutput: string, key: string): string {
  const line = listKeysOutput.split(/\r?\n/).find((candidate) => candidate.trim()) ?? "";
  const prefix = new RegExp(`^bind-key\\s+(?:-r\\s+)?-T\\s+root\\s+${key}\\s+`);
  return prefix.test(line) ? line.replace(prefix, "").trim() : "";
}

function tmuxQuote(value: string): string {
  return `"${value.replace(/[\\"$]/g, (char) => `\\${char}`)}"`;
}

function commandWithEnv(command: string, env: Record<string, string> | undefined): string {
  const assignments = Object.entries(env ?? {}).map(([key, value]) => `${key}=${shellQuote(value)}`);
  return [...assignments, command].join(" ");
}

function projectDisplayName(cwd: string): string {
  return basename(cwd) || "~";
}

function tmuxFormatText(value: string): string {
  return value.replaceAll("#", "##");
}

/** Text inside a `#{?cond,a,b}` branch also escapes the comma and brace delimiters. */
function tmuxBranchText(value: string): string {
  return tmuxFormatText(value).replaceAll(",", "#,").replaceAll("}", "#}");
}

function shellCasePrefix(value: string): string {
  return value.replace(/[\\[\]?*]/g, "\\$&");
}

export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

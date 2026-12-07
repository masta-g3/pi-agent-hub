import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSidePaneLifecycle } from "../src/app/side-pane-lifecycle.js";
import { restoreSwitchReturnBinding, sessionPresenceSnapshot } from "../src/core/tmux.js";
import { SessionsController } from "../src/app/controller.js";
import { createRegistryMutator } from "../src/app/refresh-loop.js";
import { updateRegistry } from "../src/core/registry.js";
import { darkTmuxChrome } from "../src/core/chrome.js";
import type { TmuxExec } from "../src/core/tmux.js";
import type { CommandResult, ManagedSession } from "../src/core/types.js";
import { runTmuxChain } from "./fixtures/tmux-chain.js";

interface FakePane { id: string; tty: string; session: string; slot?: 1 | 2 | 3 | 4; title?: string; active: boolean }

class NamedPaneTmux implements TmuxExec {
  readonly commands: string[] = [];
  /** One entry per tmux process, however many `;`-chained commands it ran. */
  readonly invocations: string[] = [];
  readonly events: string[] = [];
  readonly panes: FakePane[];
  ownActive = true;
  ownTitle = "Dashboard";
  ownWidth = 42;
  windowWidth = 160;
  zoomed = false;
  follow = false;
  failSplit?: Error;
  failRetarget?: Error;
  duringRetarget?: () => void;
  failPinTitle?: Error;
  failBorder?: Error;
  nextSplit?: Promise<void>;
  nextListPanes?: Promise<CommandResult>;
  private nextPane = 10;

  constructor(initial: { session: string; slot?: 1 | 2 | 3 | 4; active?: boolean; title?: string }[] = []) {
    this.panes = initial.map((pane, index) => ({ id: `%${index + 2}`, tty: `/dev/ttys00${index + 2}`, slot: (index + 1) as 1 | 2 | 3 | 4, active: pane.active ?? false, ...pane }));
    this.ownActive = !this.panes.some((pane) => pane.active);
  }

  paneOutput(): string {
    const own = `%1\t/dev/ttys001\t${this.ownActive ? 1 : 0}\t0\t0\t${this.zoomed ? this.windowWidth : this.ownWidth}\t59\t${this.windowWidth}\t60\t\t${this.ownTitle}\n`;
    const contentWidth = this.windowWidth - this.ownWidth - 1;
    return own + this.panes.map((pane, index) => {
      const count = this.panes.length;
      const twoColumns = this.windowWidth >= 120 && count > 1;
      const left = this.ownWidth + 1 + (twoColumns && index % 2 ? Math.floor(contentWidth / 2) + 1 : 0);
      const top = count > 2 && index > 1 ? 30 : count === 2 && !twoColumns && index === 1 ? 30 : 0;
      const width = twoColumns ? Math.floor((contentWidth - 1) / 2) : contentWidth;
      const height = count > 2 || (count === 2 && !twoColumns) ? 29 : 59;
      return `${pane.id}\t${pane.tty}\t${pane.active ? 1 : 0}\t${left}\t${top}\t${width}\t${height}\t${this.windowWidth}\t60\t${pane.slot ?? ""}\t${pane.title ?? ""}\n`;
    }).join("");
  }

  async exec(command: string, args: string[]): Promise<CommandResult> {
    assert.equal(command, "tmux");
    this.invocations.push(args.join(" "));
    return runTmuxChain(args, (part) => this.run(part), () => this.follow);
  }

  private async run(args: string[]): Promise<CommandResult> {
    this.commands.push(args.join(" "));
    const action = args[0];
    if (action === "list-panes") {
      this.events.push("inspect");
      if (this.nextListPanes) {
        const pending = this.nextListPanes;
        this.nextListPanes = undefined;
        return pending;
      }
      return { stdout: this.paneOutput(), stderr: "" };
    }
    if (action === "list-clients") return { stdout: this.panes.map((pane) => `client-${pane.id}\t${pane.tty}\t${pane.session}\t${pane.id}\tattached\n`).join(""), stderr: "" };
    if (action === "list-keys") return { stdout: "", stderr: "" };
    if (action === "split-window") {
      if (this.failSplit) throw this.failSplit;
      const target = args.at(-1)?.match(/attach-session -t '([^']+)'/)?.[1] ?? "unknown";
      this.events.push(`split:start:${target}`);
      if (this.nextSplit) {
        const pending = this.nextSplit;
        this.nextSplit = undefined;
        await pending;
      }
      const pane = { id: `%${this.nextPane++}`, tty: `/dev/ttys${this.nextPane + 100}`, session: target, active: false };
      this.panes.push(pane);
      this.events.push(`split:${target}`);
      return { stdout: `${pane.id}\n`, stderr: "" };
    }
    if (action === "kill-pane") {
      const id = args.at(-1)!;
      this.events.push(`kill:${id}`);
      const index = this.panes.findIndex((pane) => pane.id === id);
      if (index >= 0) this.panes.splice(index, 1);
      return { stdout: "", stderr: "" };
    }
    if (action === "select-pane" && args.includes("-T")) {
      const id = args[args.indexOf("-t") + 1]!;
      if (id === "%1") this.ownTitle = args.at(-1)!;
      else {
        if (this.failPinTitle) throw this.failPinTitle;
        const pane = this.panes.find((item) => item.id === id);
        if (pane) pane.title = args.at(-1)!;
      }
      return { stdout: "", stderr: "" };
    }
    if (action === "select-pane") {
      const id = args.at(-1)!;
      this.events.push(`focus:${id}`);
      this.ownActive = id === "%1";
      for (const pane of this.panes) pane.active = pane.id === id;
      return { stdout: "", stderr: "" };
    }
    if (action === "set-option" && args.includes("@pi_hub_slot")) {
      const pane = this.panes.find((item) => item.id === args[args.indexOf("-t") + 1]);
      if (pane) pane.slot = Number(args.at(-1)) as 1 | 2 | 3 | 4;
    }
    if (action === "set-option" && args.includes("status")) this.events.push(`status:${args[args.indexOf("-t") + 1]}:${args.at(-1)}`);
    if (action === "set-option" && args.includes("pane-border-status")) {
      this.events.push(`border:${args.at(-1)}`);
      if (this.failBorder && args.at(-1) === "top") throw this.failBorder;
    }
    if (action === "resize-pane" && args.includes("-Z")) {
      this.zoomed = !this.zoomed;
      this.events.push(`zoom:${this.zoomed}`);
      return { stdout: "", stderr: "" };
    }
    if (action === "resize-pane") this.ownWidth = Number(args.at(-1));
    if (action === "switch-client" && args.includes("-c")) {
      const pane = this.panes.find((item) => item.tty === args[args.indexOf("-c") + 1]);
      if (pane) {
        if (this.failRetarget) throw this.failRetarget;
        this.duringRetarget?.();
        pane.session = args.at(-1)!;
        this.events.push(`retarget:${pane.id}:${args.at(-1)}`);
        return { stdout: "", stderr: "" };
      }
    }
    if (action === "switch-client") this.events.push(`switch:${args.at(-1)}`);
    if (action === "show-options" && args.at(-1) === "@pi_hub_follow") return { stdout: this.follow ? "1\n" : "", stderr: "" };
    if (action === "set-option" && args.at(-1) === "@pi_hub_follow") { this.follow = false; this.events.push("follow:off"); }
    if (action === "set-option" && args.at(-2) === "@pi_hub_follow") { this.follow = args.at(-1) === "1"; this.events.push(`follow:${this.follow ? "on" : "off"}`); }
    if (action === "resize-window") this.events.push(`presize:${args[args.indexOf("-t") + 1]}`);
    if (action === "set-option" && args.includes("window-size")) this.events.push(`window-size:${args[args.indexOf("-t") + 1]}`);
    if (action === "display-message") {
      const format = args.at(-1);
      if (format === "#{window_zoomed_flag}") return { stdout: `${this.zoomed ? 1 : 0}\n`, stderr: "" };
      if (format === "#{session_name}") return { stdout: "pi-agent-hub\n", stderr: "" };
      if (format === "#{client_name}") return { stdout: "/dev/ttys001\n", stderr: "" };
      if (format === "#{client_width} #{client_height}") return { stdout: "160 60\n", stderr: "" };
    }
    return { stdout: "", stderr: "" };
  }
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function session(id: string, status: ManagedSession["status"] = "idle"): ManagedSession {
  return { id, title: id.toUpperCase(), cwd: `/repo/${id}`, group: "test", tmuxSession: `pi-agent-hub-${id}`,
    status, createdAt: 1, updatedAt: 1 };
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 1_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

async function harness(t: TestContext, options: {
  initial?: { session: string; slot?: 1 | 2 | 3 | 4; active?: boolean; title?: string }[];
  sessions?: ManagedSession[];
  width?: number;
  activeRequestIds?: ReadonlyMap<string, string>;
  revealResult?: boolean;
  selected?: string;
  follow?: boolean;
  /** Leave the binding state dirs to their defaults, as run-tui does. */
  defaultBindingDirs?: boolean;
} = {}) {
  const root = await mkdtemp(join(tmpdir(), "pi-hub-named-lifecycle-"));
  const sessions = options.sessions ?? [session("api"), session("docs")];
  const tmux = new NamedPaneTmux(options.initial);
  if (options.width) tmux.windowWidth = options.width;
  tmux.follow = options.follow ?? false;
  let selected = options.selected;
  const events = tmux.events;
  const touched: string[] = [];
  const lifecycle = createSidePaneLifecycle({
    dashboardSession: "pi-agent-hub", dashboardCwd: "/repo", dashboardCommand: "pi-hub tui", dashboardEnv: () => ({}),
    ownPane: () => "%1", insideTmux: () => true, sessions: () => sessions, exec: tmux, selectedSessionId: () => selected,
    revealSession: (id) => { events.push(`reveal:${id}`); return options.revealResult ?? true; },
    activeAttentionRequestId: (id) => options.activeRequestIds?.get(id),
    touchSession: async (id, read) => {
      touched.push(id);
      if (!read) return;
      events.push(`ack:${id}${read.requestId ? `:${read.requestId}` : ""}`);
      const found = sessions.find((item) => item.id === id);
      if (found) found.status = "idle";
    },
    configureManagedSession: async (item, visible) => { events.push(`managed:${item.id}:${visible}`); },
    syncManagedSessionStatusBars: async (hidden) => { events.push(`sync:${[...hidden].join(",")}`); },
    currentChrome: () => darkTmuxChrome, render: () => { events.push("render"); },
    ...(options.defaultBindingDirs ? {} : { sidebarBindingStateDir: join(root, "sidebar"), switchBindingStateDir: join(root, "switch") }),
    presenceIntervalMs: 10,
  });
  lifecycle.start();
  await waitFor(() => events.includes("inspect"));
  t.after(async () => { await lifecycle.stop(); await rm(root, { recursive: true, force: true }); });
  return { lifecycle, tmux, events, sessions, touched, select: (id: string | undefined) => { selected = id; } };
}

function before(events: readonly string[], first: string, second: string) {
  assert.ok(events.indexOf(first) >= 0, `missing ${first}`);
  assert.ok(events.indexOf(first) < events.indexOf(second), `${first} must precede ${second}`);
}

test("presence adopts named pins and publishes the complete live snapshot", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api", active: true, title: "old" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  assert.deepEqual(value.lifecycle.snapshot(), {
    pins: [{ slot: 1, sessionId: "api", tmuxSession: "pi-agent-hub-api", paneId: "%2", title: "API", active: true,
      rect: { left: 43, top: 0, width: 117, height: 59 } }],
    activeSessionId: "api", capacity: 4, constrained: false, hidden: false, following: false, splitPercent: 50, dashboardStatusVisible: false,
    dashboardFocus: "unfocused",
  });
  assert.equal(value.tmux.ownTitle, "PI HUB / PINNED FLEET");
  assert.equal(value.tmux.panes[0]?.title, "LIVE 1 · API · Alt+1–4 · Ctrl+Q");
});

test("named pane title adds subagent owner and ticket when width permits", async (t) => {
  const parent = { ...session("parent"), workflow: { steps: [{ id: "execute", short: "EX", label: "Execute" }], activeIndex: 0, ticketId: "cockpit-007", updatedAt: 1 } };
  const child = { ...session("child"), kind: "subagent" as const, parentId: "parent" };
  const value = await harness(t, { sessions: [parent, child], initial: [{ session: "pi-agent-hub-child" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  assert.equal(value.tmux.panes[0]?.title, "LIVE 1 · CHILD ← PARENT #cockpit-007");
});

test("slot assignment preserves holes, refuses occupants, and numeric focus acknowledges", async (t) => {
  const api = session("api");
  const docs = session("docs", "waiting");
  const value = await harness(t, { sessions: [api, docs], initial: [{ session: "pi-agent-hub-api", slot: 1 }] });
  assert.deepEqual(await value.lifecycle.assign("docs", 1), { kind: "occupied", slot: 1, session: "pi-agent-hub-api" });
  assert.deepEqual(await value.lifecycle.assign("docs", 4), { kind: "pinned", slot: 4, session: "pi-agent-hub-docs" });
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => [pin.slot, pin.sessionId]), [[1, "api"], [4, "docs"]]);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focus(4), { kind: "focused" });
  before(value.events, "reveal:docs", "ack:docs");
  before(value.events, "ack:docs", value.events.find((event) => event.startsWith("focus:"))!);
});

test("exact-session focus re-inspects pin identity and never follows a replaced slot", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting, session("docs")], initial: [{ session: "pi-agent-hub-api", slot: 1 }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focusPinnedSession("api"), { kind: "focused" });
  before(value.events, "reveal:api", "ack:api");
  before(value.events, "ack:api", "focus:%2");

  value.tmux.panes[0]!.session = "pi-agent-hub-docs";
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focusPinnedSession("api"), { kind: "unavailable" });
  assert.equal(value.events.some((event) => event.startsWith("focus:")), false);
  assert.equal(value.events.some((event) => event.startsWith("ack:")), false);
});

test("existing idle pin acknowledges only the exact active delivered request", async (t) => {
  const idle = session("api", "idle");
  const value = await harness(t, { sessions: [idle], initial: [{ session: "pi-agent-hub-api" }], activeRequestIds: new Map([["api", "req-2"]]) });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.pin("api"), { kind: "focused", session: "pi-agent-hub-api", slot: 1 });
  before(value.events, "reveal:api", "ack:api:req-2");
  before(value.events, "ack:api:req-2", "focus:%2");
});

test("pin focus reads an idle row's unread handoff after its announcement expired", async (t) => {
  const handoff = { ...session("api", "idle"), acknowledgedAt: 5, context: { version: 1 as const, updatedAt: 10, attention: { requestId: "req-r", kind: "ready" as const, text: "Review" } } };
  const value = await harness(t, { sessions: [handoff], initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.pin("api"), { kind: "focused", session: "pi-agent-hub-api", slot: 1 });
  before(value.events, "reveal:api", "ack:api");

  const read = { ...handoff, dismissedRequestId: "req-r" };
  value.sessions.splice(0, 1, read);
  value.events.length = 0;
  await value.lifecycle.pin("api");
  assert.equal(value.events.some((event) => event.startsWith("ack:")), false, "nothing unread, nothing to read");
});

test("new pin does not acknowledge and keeps cockpit focus", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting] });
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.pin("api"), { kind: "pinned", session: "pi-agent-hub-api", slot: 1 });
  assert.equal(value.events.includes("ack:api"), false);
  assert.deepEqual(value.touched, []);
  assert.ok(value.events.includes("focus:%1"));
  assert.equal(value.lifecycle.snapshot().pins[0]?.sessionId, "api");
});

test("pinning an existing waiting identity reveals and acknowledges before pane focus", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting], initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.pin("api"), { kind: "focused", session: "pi-agent-hub-api", slot: 1 });
  before(value.events, "reveal:api", "ack:api");
  before(value.events, "ack:api", "focus:%2");
});

test("close and resize use managed identity and commit a re-inspected snapshot", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  assert.deepEqual(await value.lifecycle.resize(1), { kind: "resized", splitPercent: 60 });
  assert.equal(value.lifecycle.snapshot().splitPercent, 50, "fake tmux does not apply split geometry");
  assert.deepEqual(await value.lifecycle.close("docs"), { kind: "closed" });
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api"]);
  assert.ok(value.events.includes("status:pi-agent-hub-docs:on"));
});

test("spatial focus treats cockpit as a synthetic left neighbor", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting], initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focusDirection("right"), { kind: "focused" });
  before(value.events, "reveal:api", "ack:api");
  before(value.events, "ack:api", "focus:%2");
  assert.deepEqual(await value.lifecycle.focusDirection("left"), { kind: "focused" });
  assert.equal(value.events.at(-2) === "focus:%1" || value.events.includes("focus:%1"), true);
});

test("presence reports dashboard focus only while the window has another pane", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().dashboardFocus === "focused");
  value.tmux.ownActive = false;
  value.tmux.panes[0]!.active = true;
  await waitFor(() => value.lifecycle.snapshot().dashboardFocus === "unfocused");
  value.tmux.panes.splice(0, 1);
  value.tmux.ownActive = true;
  await waitFor(() => value.lifecycle.snapshot().pins.length === 0);
  assert.equal(value.lifecycle.snapshot().dashboardFocus, undefined);
});

test("presence follows externally focused pane identity and acknowledges waiting", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting], initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  value.tmux.ownActive = false;
  value.tmux.panes[0]!.active = true;
  await waitFor(() => value.lifecycle.snapshot().activeSessionId === "api");
  before(value.events, "reveal:api", "ack:api");
  assert.deepEqual(value.touched, ["api"]);
});

test("return to cockpit reveals the exact active managed session before focus", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api", active: true }] });
  await waitFor(() => value.lifecycle.snapshot().activeSessionId === "api");
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.returnToCockpit(), { kind: "focused" });
  before(value.events, "reveal:api", "focus:%1");
});

test("duplicate panes are removed before a named focus mutation", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  await value.lifecycle.pin("api");
  before(value.events, "kill:%3", "focus:%2");
});

test("capacity refusal preserves chrome and existing pins", async (t) => {
  const value = await harness(t, { width: 100, initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  value.sessions.push(session("more"));
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  assert.deepEqual(await value.lifecycle.pin("more"), { kind: "capacity", capacity: 2, pins: 2 });
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api", "docs"]);
  assert.equal(value.tmux.panes.length, 2);
});

test("phone-width window hides pins behind a Hub zoom and restores the layout when wide again", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.events.length = 0;
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  assert.equal(value.tmux.zoomed, true);
  assert.ok(value.events.includes("border:off"));
  assert.equal(value.events.some((event) => event.startsWith("kill:")), false, "hiding never closes pins");
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api", "docs"]);

  value.events.length = 0;
  value.tmux.windowWidth = 160;
  await waitFor(() => !value.lifecycle.snapshot().hidden);
  assert.equal(value.tmux.zoomed, false);
  before(value.events, "zoom:false", "border:top");
  assert.ok(value.tmux.commands.includes("resize-pane -t %1 -x 42"), "restores the last wide sidebar width");
  assert.ok(value.events.some((event) => event.startsWith("split:")), "rebuilds pins at the wide geometry");
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId).sort(), ["api", "docs"]);
});

test("Hub never undoes a zoom it did not make", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.tmux.zoomed = true;
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  value.events.length = 0;
  value.tmux.windowWidth = 160;
  await waitFor(() => !value.lifecycle.snapshot().hidden);
  assert.equal(value.tmux.zoomed, true);
  assert.equal(value.events.some((event) => event.startsWith("zoom:")), false);
});

test("a full-window view zooms the pinned dashboard and unzooms only its own zoom", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.events.length = 0;
  await value.lifecycle.fullWindow(true);
  assert.equal(value.tmux.zoomed, true);
  await value.lifecycle.fullWindow(true);
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.deepEqual(value.events.filter((event) => event.startsWith("zoom:") || event.startsWith("kill:") || event.startsWith("split:")), ["zoom:true"], "presence keeps the zoom and the pins");
  assert.equal(value.lifecycle.snapshot().hidden, false);
  await value.lifecycle.fullWindow(false);
  assert.equal(value.tmux.zoomed, false);
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api", "docs"]);

  value.tmux.zoomed = true;
  value.events.length = 0;
  await value.lifecycle.fullWindow(true);
  await value.lifecycle.fullWindow(false);
  assert.equal(value.tmux.zoomed, true, "a user zoom stays");
  assert.equal(value.events.some((event) => event.startsWith("zoom:")), false);
});

test("a full-window view without pins does nothing, and a narrow hide inherits its zoom", async (t) => {
  const empty = await harness(t);
  await empty.lifecycle.fullWindow(true);
  assert.equal(empty.tmux.zoomed, false);

  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  await value.lifecycle.fullWindow(true);
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  await value.lifecycle.fullWindow(false);
  assert.equal(value.tmux.zoomed, true, "pins stay hidden while the window is narrow");
  value.events.length = 0;
  value.tmux.windowWidth = 160;
  await waitFor(() => !value.lifecycle.snapshot().hidden);
  assert.equal(value.tmux.zoomed, false);
  assert.ok(value.events.some((event) => event.startsWith("split:")), "rebuilds pins at the wide geometry");
});

test("hidden pin focus opens the exact session full screen instead of selecting a hidden pane", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting, session("docs")], initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  value.events.length = 0;
  value.touched.length = 0;
  assert.deepEqual(await value.lifecycle.focus(1), { kind: "focused" });
  assert.deepEqual(value.touched, ["api"]);
  before(value.events, "reveal:api", "ack:api");
  before(value.events, "ack:api", "switch:pi-agent-hub-api");
  assert.equal(value.events.some((event) => event.startsWith("focus:%")), false);
  assert.equal(value.tmux.zoomed, true);
  assert.deepEqual(await value.lifecycle.focusPinnedSession("docs"), { kind: "unavailable" });
  assert.deepEqual(await value.lifecycle.focusDirection("right"), { kind: "unavailable" });
});

test("a narrow window hides pins for focus even before presence zooms it", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.tmux.windowWidth = 50;
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focusPinnedSession("api"), { kind: "unavailable" });
  assert.deepEqual(await value.lifecycle.focusDirection("right"), { kind: "unavailable" });
  assert.deepEqual(await value.lifecycle.focus(2), { kind: "focused" });
  assert.equal(value.events.some((event) => /^focus:%[23]$/.test(event)), false, "never selects a hidden pin pane");
  assert.ok(value.events.includes("switch:pi-agent-hub-docs"));
});

test("closing a hidden pin kills only its pane", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.close("docs"), { kind: "closed" });
  assert.deepEqual(value.events.filter((event) => event.startsWith("kill:") || event.startsWith("split:")), ["kill:%3"]);
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api"]);
});

test("handoff reveals and acknowledges before managed chrome and switch", async (t) => {
  const waiting = session("api", "waiting");
  const value = await harness(t, { sessions: [waiting], initial: [{ session: "pi-agent-hub-api" }] });
  value.events.length = 0;
  assert.equal(await value.lifecycle.handoff("pi-agent-hub-api"), true);
  before(value.events, "reveal:api", "ack:api");
  before(value.events, "ack:api", "managed:api:true");
  before(value.events, "managed:api:true", "switch:pi-agent-hub-api");
});

test("handoff installs the rename and next-request session keys", async (t) => {
  const value = await harness(t, { sessions: [session("api")] });
  assert.equal(await value.lifecycle.handoff("pi-agent-hub-api"), true);
  const binds = value.tmux.commands.filter((command) => command.startsWith("bind-key -n ")).map((command) => command.split(" ")[2]);
  assert.deepEqual(binds.filter((key) => key === "M-r" || key === "M-w"), ["M-r", "M-w"]);
});

test("handoff reports unavailable when exact reveal fails", async (t) => {
  const value = await harness(t, { revealResult: false });
  value.events.length = 0;
  assert.equal(await value.lifecycle.handoff("pi-agent-hub-api"), false);
  assert.doesNotMatch(value.events.join("\n"), /switch:pi-agent-hub-api/);
});

test("failed first pin rolls panel chrome back without hiding the original failure", async (t) => {
  const value = await harness(t);
  value.events.length = 0;
  value.tmux.failSplit = new Error("split failed");
  await assert.rejects(() => value.lifecycle.pin("api"), /split failed/);
  before(value.events, "status:pi-agent-hub:off", "status:pi-agent-hub:on");
  before(value.events, "border:top", "border:off");
  assert.equal(value.lifecycle.snapshot().dashboardStatusVisible, true);
  assert.equal(value.tmux.ownTitle, "");
});

test("failed first-pin chrome setup restores dashboard visibility", async (t) => {
  const value = await harness(t);
  value.events.length = 0;
  value.tmux.failBorder = new Error("border failed");
  await assert.rejects(() => value.lifecycle.pin("api"), /border failed/);
  assert.deepEqual(value.tmux.panes, []);
  assert.equal(value.lifecycle.snapshot().dashboardStatusVisible, true);
  assert.equal(value.tmux.ownTitle, "");
  before(value.events, "status:pi-agent-hub:off", "status:pi-agent-hub:on");
});

test("failed first pin after pane creation removes the partial attachment", async (t) => {
  const value = await harness(t);
  value.events.length = 0;
  value.tmux.failPinTitle = new Error("title failed");
  await assert.rejects(() => value.lifecycle.pin("api"), /title failed/);
  assert.deepEqual(value.tmux.panes, []);
  assert.deepEqual(value.lifecycle.snapshot().pins, []);
  assert.equal(value.tmux.ownTitle, "");
  assert.ok(value.events.includes("status:pi-agent-hub:on"));
  assert.ok(value.events.includes("border:off"));
});

test("detach, theme refresh, and managed chrome sync stay on the serialized lifecycle", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }, { session: "pi-agent-hub-docs" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 2);
  value.events.length = 0;
  value.lifecycle.refreshPanelChrome();
  value.lifecycle.sync();
  await waitFor(() => value.events.includes("sync:pi-agent-hub-api,pi-agent-hub-docs"));
  before(value.events, "border:top", "sync:pi-agent-hub-api,pi-agent-hub-docs");
  assert.equal(await value.lifecycle.detach("pi-agent-hub-api"), true);
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["docs"]);
});

test("overlapping named mutations stay serialized behind one live split", async (t) => {
  const value = await harness(t);
  const gate = deferred<void>();
  value.tmux.nextSplit = gate.promise;
  value.events.length = 0;
  const first = value.lifecycle.pin("api");
  await waitFor(() => value.events.includes("split:start:pi-agent-hub-api"));
  const second = value.lifecycle.pin("docs");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(value.events.filter((event) => event.startsWith("split:start:")).length, 1);
  gate.resolve();
  await Promise.all([first, second]);
  assert.deepEqual(value.lifecycle.snapshot().pins.map((pin) => pin.sessionId), ["api", "docs"]);
});

test("shutdown drains an in-flight pane mutation before restoring chrome", async (t) => {
  const value = await harness(t);
  const gate = deferred<void>();
  value.tmux.nextSplit = gate.promise;
  value.events.length = 0;
  const pinning = value.lifecycle.pin("api").then((result) => { value.events.push("pin:done"); return result; });
  await waitFor(() => value.events.includes("split:start:pi-agent-hub-api"));
  let stopped = false;
  const stopping = value.lifecycle.stop().then(() => { stopped = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  gate.resolve();
  assert.deepEqual(await pinning, { kind: "pinned", session: "pi-agent-hub-api", slot: 1 });
  await stopping;
  before(value.events, "pin:done", "status:pi-agent-hub:on");
});

test("shutdown drains an in-flight presence read before restoring chrome and panes", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  const gate = deferred<CommandResult>();
  value.tmux.nextListPanes = gate.promise;
  value.events.length = 0;
  await waitFor(() => value.events.includes("inspect"));
  let stopped = false;
  const stopping = value.lifecycle.stop().then(() => { stopped = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  gate.resolve({ stdout: value.tmux.paneOutput(), stderr: "" });
  await stopping;
  assert.equal(stopped, true);
  assert.ok(value.events.includes("kill:%2"));
});

test("shutdown rejects new mutations and restores footer, panes, and dashboard chrome", async (t) => {
  const value = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
  value.events.length = 0;
  await value.lifecycle.stop();
  assert.deepEqual(await value.lifecycle.close("api"), { kind: "unavailable" });
  before(value.events, "status:pi-agent-hub-api:on", "kill:%2");
  assert.ok(value.events.includes("status:pi-agent-hub:on"));
  assert.equal(value.tmux.ownTitle, "");
  assert.ok(value.events.includes("border:off"));
});

test("follow opens one pane for the selection, keeps cockpit focus, and acknowledges nothing", async (t) => {
  const value = await harness(t, { sessions: [session("api", "waiting"), session("docs")], selected: "api" });
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.follow("api"), { kind: "following" });
  assert.equal(value.tmux.follow, true);
  assert.deepEqual(value.tmux.panes.map((pane) => pane.session), ["pi-agent-hub-api"]);
  assert.equal(value.events.some((event) => event.startsWith("ack:")), false);
  assert.ok(value.tmux.ownActive, "focus stays in the list");
  const snapshot = value.lifecycle.snapshot();
  assert.equal(snapshot.following, true);
  assert.equal(value.tmux.ownTitle, "PI HUB / FOLLOWING");
  assert.equal(value.tmux.panes[0]?.title, "LIVE · API");
});

test("follow is refused with pins open, without a live session, and below 100 columns", async (t) => {
  const pinned = await harness(t, { initial: [{ session: "pi-agent-hub-docs" }] });
  await waitFor(() => pinned.lifecycle.snapshot().pins.length === 1);
  assert.deepEqual(await pinned.lifecycle.follow("api"), { kind: "refused", reason: "close pins first" });
  assert.equal(pinned.tmux.follow, false);
  assert.deepEqual(pinned.tmux.panes.map((pane) => pane.session), ["pi-agent-hub-docs"]);

  const stopped = await harness(t, { sessions: [session("api", "stopped")] });
  assert.deepEqual(await stopped.lifecycle.follow("api"), { kind: "refused", reason: "session is not live" });
  assert.equal(stopped.tmux.panes.length, 0);

  const narrow = await harness(t, { width: 90 });
  assert.deepEqual(await narrow.lifecycle.follow("api"), { kind: "refused", reason: "follow view needs 100 columns" });
  assert.equal(narrow.tmux.panes.length, 0);
});

test("unfollow closes only the follow pane and restores dashboard chrome", async (t) => {
  const value = await harness(t, { selected: "api" });
  await value.lifecycle.follow("api");
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.unfollow(), { kind: "closed" });
  assert.equal(value.tmux.panes.length, 0);
  assert.equal(value.tmux.follow, false);
  assert.equal(value.lifecycle.snapshot().following, false);
  assert.ok(value.events.includes("status:pi-agent-hub-api:on"));
  assert.ok(value.events.includes("status:pi-agent-hub:on"), "dashboard status bar returns");
  assert.equal(value.tmux.commands.some((command) => command.startsWith("kill-session")), false, "Pi keeps running");
});

test("retarget switches the same pane's nested client after pre-sizing, without acknowledging", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("docs", "waiting")], selected: "api" });
  await value.lifecycle.follow("api");
  const paneId = value.tmux.panes[0]!.id;
  value.select("docs");
  value.events.length = 0;
  await value.lifecycle.retarget("docs");
  // Hiding the footer first and pre-sizing to the full pane means Pi sees no resize, so it never redraws twice.
  before(value.events, "status:pi-agent-hub-docs:off", "presize:pi-agent-hub-docs");
  assert.ok(value.tmux.commands.includes("resize-window -t pi-agent-hub-docs -x 117 -y 59"), "pre-size matches the pane exactly");
  assert.equal(value.events.filter((event) => event === "status:pi-agent-hub-docs:off").length, 1, "no redundant footer toggles");
  before(value.events, "presize:pi-agent-hub-docs", `retarget:${paneId}:pi-agent-hub-docs`);
  before(value.events, `retarget:${paneId}:pi-agent-hub-docs`, "window-size:pi-agent-hub-docs");
  assert.deepEqual(value.tmux.panes.map((pane) => [pane.id, pane.session]), [[paneId, "pi-agent-hub-docs"]]);
  assert.ok(value.events.includes("status:pi-agent-hub-api:on"));
  assert.ok(value.events.includes("status:pi-agent-hub-docs:off"));
  assert.equal(value.events.some((event) => event.startsWith("ack:") || event.startsWith("reveal:")), false);
  assert.deepEqual(value.touched, [], "following is not interaction");
  assert.equal(value.lifecycle.snapshot().pins[0]?.sessionId, "docs");
  assert.equal(value.tmux.panes[0]?.title, "LIVE · DOCS");
});

test("retarget is a no-op for real pins, stale or non-live selections, and shown sessions", async (t) => {
  const pinned = await harness(t, { selected: "docs", initial: [{ session: "pi-agent-hub-api" }] });
  await waitFor(() => pinned.lifecycle.snapshot().pins.length === 1);
  await pinned.lifecycle.retarget("docs");
  assert.equal(pinned.tmux.panes[0]?.session, "pi-agent-hub-api", "a real pin never retargets");

  const value = await harness(t, { sessions: [session("api"), session("docs"), session("off", "stopped")], selected: "api" });
  await value.lifecycle.follow("api");
  value.events.length = 0;
  value.select("api");
  await value.lifecycle.retarget("docs");
  value.select("off");
  await value.lifecycle.retarget("off");
  await value.lifecycle.retarget("api");
  assert.equal(value.events.some((event) => event.startsWith("retarget:") || event.startsWith("presize:")), false);
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-api");
});

test("a retarget queued behind another operation drops a selection that moved on", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("docs"), session("more")], selected: "api" });
  await value.lifecycle.follow("api");
  const gate = deferred<CommandResult>();
  value.tmux.nextListPanes = gate.promise;
  const blocking = value.lifecycle.focusPinnedSession("api");
  value.select("docs");
  const queued = value.lifecycle.retarget("docs");
  value.select("more");
  gate.resolve({ stdout: value.tmux.paneOutput(), stderr: "" });
  await blocking;
  await queued;
  assert.equal(value.events.some((event) => event.includes("retarget:") && event.endsWith("pi-agent-hub-docs")), false);
  assert.notEqual(value.tmux.panes[0]?.session, "pi-agent-hub-docs");
});

test("a failed nested switch restores window sizing and keeps the previous attachment", async (t) => {
  const value = await harness(t, { selected: "api" });
  await value.lifecycle.follow("api");
  value.select("docs");
  value.tmux.failRetarget = new Error("switch failed");
  value.events.length = 0;
  await assert.rejects(value.lifecycle.retarget("docs"), /switch failed/);
  assert.ok(value.events.includes("window-size:pi-agent-hub-docs"));
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-api");
  assert.ok(value.events.includes("status:pi-agent-hub-docs:on"), "a failed switch restores the target's footer");
  assert.equal(value.events.includes("status:pi-agent-hub-api:on"), false, "shown session keeps its hidden footer");
  assert.equal(value.lifecycle.snapshot().pins[0]?.sessionId, "api");
});

test("retargeting a focused follow pane is not a focus; explicit focusFollow acknowledges", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("docs", "waiting")], selected: "api" });
  await value.lifecycle.follow("api");
  value.tmux.ownActive = false;
  value.tmux.panes[0]!.active = true;
  await waitFor(() => value.lifecycle.snapshot().activeSessionId === "api");
  value.select("docs");
  value.events.length = 0;
  await value.lifecycle.retarget("docs");
  await waitFor(() => value.events.filter((event) => event === "inspect").length >= 3);
  assert.equal(value.events.some((event) => event.startsWith("ack:")), false);

  value.tmux.ownActive = true;
  value.tmux.panes[0]!.active = false;
  value.tmux.panes[0]!.session = "pi-agent-hub-api";
  await waitFor(() => value.lifecycle.snapshot().pins[0]?.sessionId === "api" && !value.lifecycle.snapshot().activeSessionId);
  value.events.length = 0;
  assert.deepEqual(await value.lifecycle.focusFollow("docs"), { kind: "focused" });
  before(value.events, `retarget:${value.tmux.panes[0]!.id}:pi-agent-hub-docs`, "ack:docs");
  before(value.events, "ack:docs", `focus:${value.tmux.panes[0]!.id}`);
});

test("follow view survives a phone-width hide and resumes on the current selection", async (t) => {
  const value = await harness(t, { selected: "api" });
  await value.lifecycle.follow("api");
  value.tmux.windowWidth = 50;
  await waitFor(() => value.lifecycle.snapshot().hidden);
  value.select("docs");
  await value.lifecycle.retarget("docs");
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-api", "no retarget while hidden");
  value.tmux.windowWidth = 160;
  await waitFor(() => !value.lifecycle.snapshot().hidden);
  await waitFor(() => value.tmux.panes[0]?.session === "pi-agent-hub-docs");
  assert.equal(value.tmux.follow, true);
  assert.equal(value.lifecycle.snapshot().following, true);
});

test("a stale follow flag is cleared by the first real pin and by a vanished follow pane", async (t) => {
  const value = await harness(t, { follow: true, selected: "docs" });
  await value.lifecycle.pin("api");
  assert.equal(value.tmux.follow, false);
  assert.equal(value.lifecycle.snapshot().following, false);
  await value.lifecycle.retarget("docs");
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-api");

  const followed = await harness(t, { selected: "api" });
  await followed.lifecycle.follow("api");
  followed.tmux.panes.splice(0);
  await waitFor(() => !followed.tmux.follow && !followed.lifecycle.snapshot().following);
});

test("follow pane title names a non-live selection without leaving the shown session", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("off", "stopped")], selected: "api" });
  await value.lifecycle.follow("api");
  value.select("off");
  await waitFor(() => value.tmux.panes[0]?.title === "LIVE · API · selected OFF is stopped");
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-api");
});

test("a user focus that lands during a retarget does not acknowledge the new session", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("docs", "waiting")], selected: "api" });
  await value.lifecycle.follow("api");
  value.select("docs");
  value.tmux.duringRetarget = () => { value.tmux.ownActive = false; value.tmux.panes[0]!.active = true; };
  value.events.length = 0;
  await value.lifecycle.retarget("docs");
  await waitFor(() => value.lifecycle.snapshot().activeSessionId === "docs");
  assert.equal(value.events.some((event) => event.startsWith("ack:")), false);
  assert.deepEqual(value.touched, []);
});

test("retarget succeeds when the previously shown session vanished", async (t) => {
  const value = await harness(t, { sessions: [session("api"), session("docs", "waiting")], selected: "api" });
  await value.lifecycle.follow("api");
  value.select("docs");
  const exec = value.tmux.exec.bind(value.tmux);
  value.tmux.exec = async (command, args) => {
    if (args[0] === "set-option" && args.includes("pi-agent-hub-api") && args.at(-1) === "on") throw new Error("can't find session: pi-agent-hub-api");
    return exec(command, args);
  };
  await value.lifecycle.retarget("docs");
  assert.equal(value.tmux.panes[0]?.session, "pi-agent-hub-docs");
});

test("pin keys come back after a full-screen open and return with the default binding state dirs", async (t) => {
  // The default dirs live under PI_AGENT_HUB_DIR; point it at a test-owned directory.
  const stateDir = await mkdtemp(join(tmpdir(), "pi-hub-default-dirs-"));
  const previousStateDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = stateDir;
  const value = await harness(t, { defaultBindingDirs: true, initial: [{ session: "pi-agent-hub-api" }] });
  // Registered after harness(), so lifecycle.stop() cleans up under stateDir before it is restored and removed.
  t.after(async () => {
    if (previousStateDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = previousStateDir;
    await rm(stateDir, { recursive: true, force: true });
  });
  await waitFor(() => value.tmux.commands.some((command) => command.startsWith("bind-key -n M-1 ")));
  assert.equal(await value.lifecycle.handoff("pi-agent-hub-docs"), true);
  assert.ok(value.tmux.commands.includes("unbind-key -T root M-1"), "handoff hands the keys to the full-screen binding");
  // The return script's cleanup after the last client returns.
  await restoreSwitchReturnBinding({}, value.tmux);
  const restoredAt = value.tmux.commands.length;
  const reboundAfterReturn = (key: string) => value.tmux.commands.slice(restoredAt).some((command) => command.startsWith(`bind-key -n ${key} `));
  await waitFor(() => ["M-1", "M-4", "M-Left", "M-Right", "C-q"].every(reboundAfterReturn));
});

test("a settled presence tick spawns one tmux process with one pin and with follow view", async (t) => {
  const settledTick = async (value: Awaited<ReturnType<typeof harness>>) => {
    await waitFor(() => value.lifecycle.snapshot().pins.length === 1);
    // Settled: a whole tick ran only the inspection (titles, footers and bindings already in place).
    await waitFor(() => {
      const inspects = value.tmux.invocations.flatMap((call, index) => call.startsWith("list-panes") ? [index] : []);
      return inspects.length >= 3 && inspects.at(-1)! - inspects.at(-2)! === 1;
    });
    const start = value.tmux.invocations.length;
    const inspections = value.events.filter((event) => event === "inspect").length;
    await waitFor(() => value.events.filter((event) => event === "inspect").length >= inspections + 3);
    const ticks = value.events.filter((event) => event === "inspect").length - inspections;
    return (value.tmux.invocations.length - start) / ticks;
  };
  const pinned = await harness(t, { initial: [{ session: "pi-agent-hub-api" }] });
  assert.equal(await settledTick(pinned), 1);
  const followed = await harness(t, { selected: "api" });
  await followed.lifecycle.follow("api");
  assert.equal(followed.lifecycle.snapshot().following, true);
  assert.equal(await settledTick(followed), 1);
});

test("a settled inside-tmux open with no pins writes the registry once and runs at most 12 tmux processes", async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), "pi-hub-open-count-"));
  const previousStateDir = process.env.PI_AGENT_HUB_DIR;
  process.env.PI_AGENT_HUB_DIR = stateDir;
  t.after(async () => {
    if (previousStateDir === undefined) delete process.env.PI_AGENT_HUB_DIR;
    else process.env.PI_AGENT_HUB_DIR = previousStateDir;
    await rm(stateDir, { recursive: true, force: true });
  });
  const rows = [session("api", "waiting"), session("docs")];
  await updateRegistry(() => ({ version: 1, sessions: rows }));
  const tmux = new NamedPaneTmux();
  const exec: TmuxExec = { exec: (command, args) => args[0] === "list-sessions"
    ? (tmux.invocations.push(args.join(" ")), Promise.resolve({ stdout: rows.map((row) => `${row.tmuxSession}\t\n`).join(""), stderr: "" }))
    : tmux.exec(command, args) };
  const controller = new SessionsController({ version: 1, sessions: rows }, undefined, (names) => sessionPresenceSnapshot(names, exec), exec);
  await controller.refresh();
  let mutations = 0;
  // run-tui's wiring: every registry mutation pauses the loop, writes, then runs one full refresh.
  const mutate = createRegistryMutator({ pause: async () => {}, resume() {}, refresh: () => controller.refresh(), render() {} });
  const lifecycle = createSidePaneLifecycle({
    dashboardSession: "pi-agent-hub", dashboardCwd: "/repo", dashboardCommand: "pi-hub tui", dashboardEnv: () => ({}),
    ownPane: () => "%1", insideTmux: () => true, sessions: () => controller.snapshot().sessions, exec, selectedSessionId: () => undefined,
    revealSession: () => true,
    touchSession: (id, read) => mutate(async () => { mutations += 1; await controller.touchSession(id, Date.now(), read); }),
    configureManagedSession: async (item) => { await exec.exec("tmux", ["set-option", "-t", item.tmuxSession, "status", "on"]); },
    syncManagedSessionStatusBars: async () => {}, currentChrome: () => darkTmuxChrome, render() {},
    sidebarBindingStateDir: join(stateDir, "sidebar"), switchBindingStateDir: join(stateDir, "switch"), presenceIntervalMs: 60_000,
  });
  lifecycle.start();
  await waitFor(() => tmux.events.includes("inspect"));
  t.after(() => lifecycle.stop());
  const start = tmux.invocations.length;

  assert.equal(await lifecycle.handoff("pi-agent-hub-api"), true);

  const opened = tmux.invocations.slice(start);
  assert.ok(tmux.events.includes("switch:pi-agent-hub-api"));
  assert.equal(mutations, 1, "one registry write records the open and the read");
  const api = controller.snapshot().registry.sessions.find((row) => row.id === "api")!;
  assert.equal(api.status, "idle");
  assert.equal(api.unopened, undefined);
  assert.ok(opened.length <= 12, `${opened.length} tmux processes:\n${opened.join("\n")}`);
});

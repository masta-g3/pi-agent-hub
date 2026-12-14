// Usage: node drive.mjs <distDir>  -> prints every frame and event for a scripted session.
const dist = process.argv[2];
// Timers (follow settle, focus grace, receipt emphasis) would fire by wall clock; keep frames deterministic.
const pendingTimers = [];
globalThis.setTimeout = (fn) => { pendingTimers.push(fn); return { unref() {}, ref() {} }; };
globalThis.clearTimeout = () => {};
const { SessionsController } = await import(`${dist}/src/app/controller.js`);
const { SessionsView } = await import(`${dist}/src/tui/sessions-view.js`);
const { darkTheme } = await import(`${dist}/src/tui/theme.js`);
const NOW = 1_800_000_000_000;
const out = [];
const log = (s) => out.push(s);
const wf = { version: 1, source: "t", activeIndex: 1, updatedAt: NOW, steps: [{ id: "plan", short: "PL", label: "Plan" }, { id: "execute", short: "EX", label: "Execute" }] };
function base(id, extra = {}) { return { id, title: `T ${id}`, cwd: `/repos/${id.length % 2 ? "api" : "docs"}`, group: id.startsWith("a") ? "alpha" : "beta", tmuxSession: `pi-agent-hub-${id}`, status: "idle", createdAt: NOW - 1e5, updatedAt: NOW, lastActivityAt: NOW - 6e4, ...extra }; }
const sessions = () => [
  base("a1", { status: "running", workflow: wf }),
  base("a2", { status: "waiting", context: { version: 1, updatedAt: NOW, attention: { kind: "question", text: "Pick one?", requestId: "r1" } } }),
  base("b1", { status: "error" }),
  base("b2", { status: "stopped", bucket: "backlog", bucketChangedAt: NOW - 5 }),
  base("c1", { kind: "subagent", parentId: "a1", agentName: "worker", status: "running" }),
  base("c2", { kind: "subagent", parentId: "a1", agentName: "w2", status: "idle" }),
  ...Array.from({ length: 8 }, (_, i) => base(`z${i}`, { status: "stopped", bucket: "archived", bucketChangedAt: NOW - i })),
  base("n1", { unopened: true }),
  base("q1", { status: "waiting", context: { version: 1, updatedAt: NOW, attention: { kind: "ready", text: "Done", requestId: "r2" } } }),
];
const settle = () => new Promise((r) => setImmediate(r));
async function run(name, mode, keys, opts = {}) {
  for (const width of opts.widths ?? [60, 100, 160]) {
    for (const themed of [false, true]) {
      const controller = new SessionsController({ version: 1, sessions: sessions() });
      let slots = opts.preset ? [...opts.preset] : opts.following ? ["a1", undefined, undefined, undefined] : [undefined, undefined, undefined, undefined];
      const p = (v) => mode === "async" ? Promise.resolve(v) : v;
      const fail = (m) => mode === "async" ? Promise.reject(new Error(m)) : (() => { throw new Error(m); })();
      const ev = (e) => log(`  event ${e}`);
      const actions = {
        now: () => NOW, terminalRows: () => opts.rows ?? 30,
        initialViewState: opts.viewState ?? { grouping: "project" },
        restart: (id) => { ev(`restart ${id}`); return p(undefined); },
        restartNew: (id) => { ev(`restartNew ${id}`); return p(undefined); },
        restartAll: () => { ev("restartAll"); return p(undefined); },
        attachOutsideTmux: (t) => { ev(`attach ${t}`); return p(undefined); },
        acknowledgeSession: (id, r, d) => { ev(`ack ${id} ${r} ${d}`); return p(undefined); },
        pinSidePane: (id) => { ev(`pin ${id}`); if (opts.realPins) slots = [id, ...slots.slice(1)]; return opts.failPin ? fail("pin broke") : p({ kind: "pinned", session: `pi-agent-hub-${id}`, slot: 1 }); },
        assignSidePaneSlot: (id, s) => { ev(`slot ${id} ${s}`); return p({ kind: "occupied", session: "pi-agent-hub-b1", slot: s }); },
        focusSidePaneSlot: (s) => { ev(`focus ${s}`); return p({ kind: "unavailable" }); },
        closeSidePane: (id) => { ev(`close ${id}`); slots = slots.map((slot) => slot === id ? undefined : slot); return p({ kind: "closed" }); },
        resizeSidePane: (d) => { ev(`resize ${d}`); return p({ kind: "resized", splitPercent: 60 }); },
        followSidePane: (id) => { ev(`follow ${id}`); return p({ kind: "refused", reason: "no room" }); },
        unfollowSidePane: () => { ev("unfollow"); return p({ kind: "closed" }); },
        focusFollow: (id) => { ev(`focusFollow ${id}`); return p({ kind: "focused" }); },
        returnToCockpit: () => { ev("return"); return p({ kind: "focused" }); },
        focusPinnedSession: (id) => { ev(`focusPinned ${id}`); return p({ kind: "unavailable" }); },
        syncPiName: (id) => { ev(`sync ${id}`); return opts.failSync ? fail("sync broke") : p({ status: "synced", name: "Fresh" }); },
        backlogSession: (id) => { ev(`backlog ${id}`); return p(undefined); },
        restoreSession: (id) => { ev(`restore ${id}`); return p(undefined); },
        deleteSession: (id) => { ev(`delete ${id}`); return p(undefined); },
        forkSession: (id) => { ev(`fork ${id}`); return p(undefined); },
        renameSession: (id, t) => { ev(`rename ${id} ${t}`); return p(undefined); },
        changeGroup: (id, g) => { ev(`group ${id} ${g}`); return p(undefined); },
        renameGroup: (a, b) => { ev(`renameGroup ${a} ${b}`); return p(undefined); },
        skills: () => p([{ id: "s", name: "skill-a", enabled: false }]),
        mcpServers: () => p([]),
        themeSettings: () => p({ names: ["dark", "light"], setting: "dark", syncPi: false }),
        copy: (t) => ev(`copy ${t}`),
        sidePaneState: () => ({ slots, capacity: width >= 160 ? 4 : width >= 100 ? 2 : 0, constrained: false, splitPercent: 50, ...(opts.following ? { following: true, activeSessionId: slots[0] } : {}) }),
        dashboardShortcuts: [{ key: "Y", send: "status", label: "Status" }],
        interactionTarget: (session) => session.kind === "subagent" ? undefined : { managedId: session.id, piSessionId: "p", instanceId: "i" },
        runDashboardShortcut: (id) => { ev(`shortcut ${id}`); return p(undefined); },
        saveViewState: (s) => ev(`save ${JSON.stringify(s)}`),
        closeIdleSubagents: (ids) => { ev(`closeIdle ${ids}`); return p(undefined); },
        followPreference: { followDefault: () => false, setFollowDefault: (v) => { ev(`followDefault ${v}`); return p(undefined); } },
        attentionDelivery: { attentionBellEnabled: () => false, setAttentionBell: (v) => { ev(`bell ${v}`); return p(undefined); } },
      };
      const view = new SessionsView(controller, () => ev("stop"), actions, themed ? darkTheme : undefined);
      log(`== ${name} mode=${mode} width=${width} themed=${themed}`);
      const frame = (label) => { const lines = view.render(width); log(`-- ${label} sel=${controller.snapshot().selectedId} target=${view.selectedSessionTarget}`); for (const l of lines) log(JSON.stringify(l)); };
      frame("start");
      if (opts.select) { controller.selectSession(opts.select); frame("selected"); }
      for (const key of keys) {
        const k = typeof key === "function" ? key(width) : key;
        if (k.startsWith("api:")) {
          const [, method, arg] = k.split(":");
          log(`  api ${method}(${arg}) -> ${JSON.stringify(view[method](arg))}`);
        } else view.handleInput(k);
        frame(`after ${JSON.stringify(k)}`);
        await settle(); await settle();
        frame(`settled ${JSON.stringify(k)}`);
      }
    }
  }
}
const click = (x, y) => `\u001b[<0;${x};${y}M`;
const wheel = (d, y = 5) => `\u001b[<${d < 0 ? 64 : 65};5;${y}M`;
const scripts = {
  nav: ["j", "j", "j", "\r", "k", "k", "\r", "j", "\u001b[C", "\u001b[D", "\u001b[1;2C", "\u001b[1;2D", "v", "j", "j", "\r", "j", "\r", "v", "S", "j", " ", "S", "G", "\u001b", "i", "i", "C", "C"],
  allkeys: ["Y", "j", "Y", "P", "\u001b", "N", "f", "\u001b", "F", "\u001b", "g", "\u001b", "G", "\u001b", "R", "\u001b", "s", "\u001b", "m", "\u001b", "d", "\u001b", "w", "\u001b", "A", "\u001b", "B", "U", "z", "r", "\u001b", "r", "r", "r", "n", "r", "a", "x", "+", "-", "1", "\u001b1", "\u001b2", "o", "o", "O", "c", "c", "?", "\u001b[B", "\u001b", ":", "pin", "\u001b", "u", "\u001b", "T", "\u001b", "/", "a", "\r", "/", "\u001b", "\u001b", "\u001b", "!", "W", "y", "\u0011", "\u001b[1;3C", "\u001b[1;3D", "q"],
  mouse: [click(3, 3), click(3, 3), click(5, 4), click(5, 4), click(10, 6), click(10, 6), click(70, 8), click(110, 8), wheel(1), wheel(-1), (w) => click(3, 30), (w) => click(8, 30), (w) => click(14, 30), click(2, 1), click(20, 1), click(40, 1), click(60, 1), click(80, 1), click(100, 1), click(130, 1), click(150, 1), "?", wheel(1), click(3, 3), "\u001b", ":", click(5, 10), click(5, 10), "\u001b", "r", click(5, 10), "\u001b", "\u001b", "d", click(10, 12), click(10, 12)],
  headers: [click(3, 2), "\r", "\r", "j", "\r", "k", "k", "k", "k", "\r", "i", "J", "x", "v", click(3, 2), click(3, 2), "j", "j", "\r", "\r", "j", "j", "j", "j", "j", "j", "j", "j", "j", "j", "j", "j", "j", "j", "\r", "J", "/", "z", "\r", "v"],
};
for (const mode of ["sync", "async"]) {
  for (const [name, keys] of Object.entries(scripts)) await run(name, mode, keys);
  await run("failures", mode, ["P", "N", "\u001b", "P"], { failPin: true, failSync: true });
  await run("short", mode, ["j", "j", "\r", "?", "\u001b", "P"], { rows: 8 });
  await run("repoview", mode, ["j", "j", "\r", "j", click(3, 2), click(3, 2), "S", "S", "\r", "j", "\r"], { viewState: { grouping: "project", fleetGrouping: "repo", collapsedSections: ["archived"] } });
  await run("pins", mode, ["P", "+", "-", "\u001b1", "\u001b2", "j", "2", "1", "x", "k", "x", "P", "a", "\u001b"], { realPins: true, widths: [100, 160] });
  await run("following", mode, ["\r", "j", "\r", "o", "P", "\u0011"], { following: true, widths: [100, 160] });
  await run("dialogs", mode, ["t", "j", "\u001b", "t", "\u001b", "s", "\u001b", "m", "\u001b", "s", "q", "j", "j", "j", "j", "R", "f", "g", "G", "N", "B", "r", "\u001b", "X", "x", "j", "j", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "t", "N", "R", "\r"]);
  await run("subagents", mode, ["\u001b[1;2C", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "k", "j", "R", "f", "g", "G", "N", "B", "U", "r", "j", "R", "N", "X", "\u001b[D", "\u001b[1;2C", "j", "j", "R"]);
  await run("child", mode, ["\u001b[1;2C", "j", "R", "\u001b", "f", "g", "G", "N", "B", "U", "r", "X", "j", "R", "\u001b[D", "R"], { select: "c1" });
  await run("api", mode, ["api:openRenameForTmuxSession:pi-agent-hub-c1", "\u001b", "api:openRenameForTmuxSession:pi-agent-hub-b1", "\u001b", "api:openRenameForTmuxSession:pi-agent-hub-a1", "x", "\r", "/", "z", "\r", "api:openRenameForTmuxSession:pi-agent-hub-a2", "\u001b", "api:openNextRequest:pi-agent-hub-a2", "api:revealSession:c2", "api:completeFullScreenReturn:ctrl-q", "api:openRenameForTmuxSession:missing"]);
  await run("resize", mode, ["+", "-", "Y", "X"], { realPins: true, following: false, widths: [160], preset: ["a1", "b1", undefined, undefined] });
  await run("board", mode, ["j", "j", " ", "\u001b[C", "i", "\r", "S"], { viewState: { grouping: "stage" } });
}
process.stdout.write(out.join("\n") + "\n");

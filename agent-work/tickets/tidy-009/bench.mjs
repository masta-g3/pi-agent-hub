// node --expose-gc bench.mjs <dist>: time and heap growth of buildDashboardCommands and renderSessions per call.
const dist = process.argv[2];
const { buildDashboardCommands, selectWorkspaceCommands } = await import(`${dist}/src/tui/dashboard-commands.js`);
const { renderSessions } = await import(`${dist}/src/tui/layout.js`);
const { buildRenderModel } = await import(`${dist}/src/tui/render-model.js`);
const NOW = 1_800_000_000_000;
const live = { piSessionId: "p", interaction: { version: 1, instanceId: "i" } };
const sessions = Array.from({ length: 40 }, (_, i) => ({ id: `s${i}`, title: `Session ${i}`, cwd: "/r", group: `g${i % 4}`, tmuxSession: `t${i}`, status: ["idle", "running", "waiting", "stopped"][i % 4], createdAt: 1, updatedAt: 1, lastActivityAt: NOW - i * 1000, ...live,
  ...(i % 5 === 0 ? { context: { version: 1, updatedAt: NOW, attention: { kind: "ready", text: "done", requestId: `r${i}`, artifact: "/a.md" } } } : {}) }));
const caps = { openSession: true, restart: true, sendMessage: true, stopTurn: true, renameSession: true, forkSession: true, acknowledge: true, evidence: true, pinSidePane: true, assignSidePaneSlot: true };
const input = { sessions, selectedId: "s5", capabilities: caps, interactionState: { questionProtocol: true, pending: [], messageDelivery: "idle" }, pinState: { slots: [undefined, undefined], count: 0, capacity: 2, constrained: false } };
const measure = (label, fn, n) => {
  for (let i = 0; i < n; i++) fn();
  const times = [];
  for (let r = 0; r < 7; r++) { const t = process.hrtime.bigint(); for (let i = 0; i < n; i++) fn(); times.push(Number(process.hrtime.bigint() - t) / n / 1000); }
  times.sort((a, b) => a - b);
  console.log(`${label}: median ${times[3].toFixed(1)} µs/call`);
};
measure("buildDashboardCommands", () => buildDashboardCommands(input), 5000);
const commands = buildDashboardCommands(input);
for (const [name, extra] of [["fleet", {}], ["board", { grouping: "stage" }], ["pins", { pinSlots: ["s1", "s2"] }]]) {
  const model = buildRenderModel({ sessions, selectedId: "s5", width: 160, height: 40, now: NOW, guidanceHidden: true, workspaceCommands: selectWorkspaceCommands(sessions[5], commands, 3), ...extra });
  measure(`renderSessions ${name}`, () => renderSessions(model), 400);
}

// From a built checkout: node agent-work/tickets/web-polish-011/measure.mjs > /tmp/calls.csv
// stdout: per-call evidence. stderr: totals and CPU samples (one warm-up, five timed passes, rotating order).
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { EventEmitter } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sliceByColumn, visibleWidth } from '@earendil-works/pi-tui';

const here = import.meta.dirname;
const root = join(here, '../../..');
const series = (n, gap, duration, offset = 100) => Array.from({ length: n }, (_, i) => [offset + gap * i, duration]);
const scripts = {
  slow: series(4, 3600, 3200),
  fast: series(12, 200, 120),
  parallel: [100, 2600, 5100].flatMap(t => [1850, 2100, 1600, 1950].map(ms => [t, ms])),
  burst: series(40, 100, 80, 500), // open at 1.5 s before the page's first 12-line fold
  mix: [[100, 100], [400, 2800], [3400, 90], [3600, 120], [3900, 80], [4100, 2150, 'Checkpoint'],
    [4100, 1300], [4100, 200], [6500, 80], [6700, 120], [7100, 2600, 'Finishing'], [9900, 90]],
};
const median = values => values.length ? values.toSorted((a,b) => a-b)[Math.floor((values.length-1)/2)] : null;
const designs = ['today', 'recent', 'tail'];

async function patch(dir, file, from, to) {
  const path = join(dir, file);
  const text = await readFile(path, 'utf8');
  assert.equal(text.split(from).length, 2, `check build: ${file}: ${from}`);
  await writeFile(path, text.replace(from, () => to));
}

async function prepare(dir, design) {
  await cp(join(root, 'dist/src'), dir, { recursive: true });
  await cp(join(root, 'web/app.js'), join(dir, 'app.js'));
  // Observe completion of real atomic writes before advancing the clock. Same probe on all builds.
  await patch(dir, 'extension/index.js', 'let heartbeatWrite = Promise.resolve();',
    'let heartbeatWrite = Promise.resolve(); dependencies.drain = () => heartbeatWrite;');
  await patch(dir, 'extension/index.js', 'await write;', 'await write; await dependencies.written(file);');
  const socket = 'socket.on("connect", () => socket.write(frame));';
  await patch(dir, 'core/session-interaction.js', socket, `${socket}
    requestSessionInteraction.cost.bridgeBytes += Buffer.byteLength(frame);
    socket.on('data', data => { requestSessionInteraction.cost.bridgeBytes += data.length; });`);
  if (design === 'recent') {
    // Reuse the three Log entries from detail; move the same three up on the terminal card.
    const page = await readFile(join(dir, 'app.js'), 'utf8');
    const fold = page.match(/if \(!preview && card\.log\.length\) fields\.push[\s\S]*?\);\n/)[0];
    await patch(dir, 'app.js', fold, 'if (!preview && card.log.length) fields.push(field("Recent", cardLog(card.log)));\n');
    await patch(dir, 'tui/layout.js', 'const recent = (session.activity?.recent ?? []).map',
      'const recent = (session.activity?.recent ?? []).slice(3).map');
    const now = 'lines.push(...fieldLines("NOW", styles.live, now, [2]));';
    await patch(dir, 'tui/layout.js', now, `${now}
      const finished = (session.activity?.recent ?? []).slice(0,3).map(a => actionRow(a, options.now, valueWidth, styles, styles.muted));
      lines.push(...fieldLines("RECENT", styles.muted, finished, [3]));`);
    // A row already falls back to the last finished call. Name it honestly, and try the same in a closed turn.
    await patch(dir, 'app.js', 'const [word, tone] = line ? LINE_WORDS[line.kind] : [];',
      'const [word, tone] = line?.kind === "now" && !session.work?.tool ? ["Last"] : line ? LINE_WORDS[line.kind] : [];');
    await patch(dir, 'web/inbox.js', 'const action = row.activity?.current;',
      'const action = row.activity?.current; const last = !action && row.activity?.recent?.[0];');
    const calls = '...(row.activity?.calls ? { calls: row.activity.calls } : {}),';
    await patch(dir, 'web/inbox.js', calls, `${calls} ...(last ? { last: [last.tool,last.detail].filter(Boolean).join(' ') } : {}),`);
    await patch(dir, 'app.js', 'work.tool ?? "Thinking"', 'work.tool ?? (work.last ? "Last: " + work.last : "Thinking")');
  }
  if (design === 'tail') {
    await patch(dir, 'core/conversation.js', '            continue;\n        }\n        const tool = actionTool(call.name);',
      '            target.tools.shift();\n        }\n        const tool = actionTool(call.name);');
  }
  const load = path => import(join(dir, path + '.js'));
  return { extension: (await load('extension/index')).default, ...await load('app/controller'), ...await load('core/registry'),
    ...await load('app/session-interaction'), ...await load('core/session-interaction'), ...await load('core/transcript'), ...await load('web/server'),
    ...await load('tui/dashboard-commands'), ...await load('tui/render-model'), ...await load('tui/layout'), ...await load('tui/theme'),
    page: pageText(await readFile(join(dir, 'app.js'), 'utf8')) };
}

// Run the page's own field/line builders with a text sink instead of DOM nodes. No pixels or scroll inferred.
function pageText(app) {
  const between = (a,b) => { const i = app.indexOf(a), j = app.indexOf(b,i); assert(i >= 0 && j > i); return app.slice(i,j); };
  const functions = ['cardBody', 'cardLog', 'ageShort', 'statusRow', 'turnLines', 'activityLine', 'toolRun']
    .map(name => between(`function ${name}(`, '\n}') + '\n}').join('\n');
  return Function('h', `const nerd = {}, STEP_MARKS = {}, runTime = () => '';
    ${between('const LINE_WORDS =', '\n};') + '\n};'}
    ${between('const lineWord =', '\n')}
    ${between('const plural =', '\n')}
    ${functions}
    ${between('const TURN_LINES =', '\n')}
    return {cardBody, statusRow, turnLines, activityLine, toolRun, TURN_LINES};`)((tag, attrs, ...children) => children.flat(Infinity).filter(Boolean).join(' '));
}

function terminal(hub, sessions, details) {
  const selectedId = sessions[0].id;
  const commands = hub.buildDashboardCommands({ sessions, selectedId, capabilities: { openSession: true, sendMessage: true } });
  const layout = hub.renderSessions(hub.buildRenderModel({ sessions, selectedId, width: 130, height: 48,
    now: Date.now(), guidanceHidden: true, workspaceEvidenceVisible: details,
    workspaceCommands: hub.selectWorkspaceCommands(sessions[0], commands, 3) }), hub.darkTheme);
  const pane = layout.lines.map(line => hub.stripAnsi(sliceByColumn(line, layout.listWidth, visibleWidth(line))))
    .filter(line => line.startsWith('│')).join('\n');
  assert(pane.includes('Probe'), pane);
  return pane;
}

// Deliver GETs in process to the real HTTP handlers. Only the Pi bridge opens sockets (Unix, private).
function webReader(hub, controller, cost) {
  const web = hub.createWebServer({ sessions: () => controller.snapshot().sessions,
    loadState(target) { cost.bridge++; return hub.loadSessionInteractionState(target); },
    loadConversation(target, options) { cost.bridge++; return hub.loadSessionConversation(target, { ...options, limit: 20, tools: true }); },
  });
  const chat = hub.newTranscript();
  let row, card, opened = false;
  function get(url, write) {
    cost.gets++;
    const req = Object.assign(new EventEmitter(), { url, method: 'GET', headers: { host: 'localhost' } });
    const receive = text => { if (text) { cost.webBytes += Buffer.byteLength(text); write(text); } };
    web.server.emit('request', req, { writeHead(status) { assert.equal(status, 200); }, write: receive, end: receive });
  }
  return {
    snapshot() {
      if (!row) get('/api/events', frame => {
        if (frame.startsWith('event: snapshot')) row = JSON.parse(frame.split('data: ')[1]).tiers.flatMap(t => t.sessions)[0];
      });
      else web.publish();
      assert(row);
    },
    async detail() {
      const since = chat.revision ? '?since=' + encodeURIComponent(`${chat.branchId}:${chat.revision}`) : '';
      const data = JSON.parse(await new Promise(done => get(`/api/sessions/probe${since}`, done)));
      assert(!data.unavailable, data.unavailable);
      assert(data.conversation && data.interaction);
      card = data.card;
      if (!data.conversation.unchanged) hub.acceptPage(chat, data.conversation);
    },
    read() {
      const page = hub.page;
      const overview = log => page.cardBody(row, card, { log }, null, null, { thinking: row.work && !card.now });
      const header = row.work ? page.activityLine(row.work) : '';
      // Open from the first poll, when the complete run fits, and follow all later lines.
      const lines = page.turnLines(chat.items.filter(item => item.interim));
      if (lines.length && !opened) { assert(lines.length <= page.TURN_LINES && row.work); opened = true; }
      const list = page.toolRun(lines.filter(line => !line.note));
      return { overview: overview(false), logOpen: overview(true), row: page.statusRow(row, false),
        conversation: header, expanded: [header, list], list };
    }, close: web.close,
  };
}

async function run(hub, name, script, tmp) {
  const dir = await mkdtemp(join(tmp, 'r-'));
  process.env.PI_AGENT_HUB_DIR = dir;
  process.env.PI_AGENT_HUB_SESSION_ID = 'probe';
  mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: 1800000000000 });
  const cost = { writes: 0, heartbeatBytes: 0, gets: 0, bridge: 0, webBytes: 0, bridgeBytes: 0 };
  hub.requestSessionInteraction.cost = cost;
  const handlers = {}, branch = [], notices = [];
  let idle = true;
  const ctx = { cwd: dir, hasUI: false, sessionManager: { getSessionId: () => 'pi-probe', getBranch: () => branch },
    isIdle: () => idle, hasPendingMessages: () => false, ui: { getEditorText: () => '', notify: message => notices.push(message) } };
  const pending = [];
  const deps = { registerMcp: async () => () => {}, written(file) {
    pending.push(stat(file).then(s => { cost.writes++; cost.heartbeatBytes += s.size; }));
  } };
  hub.extension({ on: (key, fn) => { handlers[key] = fn; }, registerTool() {}, getCommands: () => [], events: { on: () => () => {} } }, deps);
  const emit = (type, event = {}) => handlers[type](event, ctx);
  async function flush() { await deps.drain(); await Promise.all(pending.splice(0)); assert.deepEqual(notices, []); }
  const message = (role, content) => branch.push({ type: 'message', id: 'e' + branch.length, timestamp: new Date().toISOString(), message: { role, content } });
  const calls = script.map(([at, duration, note], i) => ({ at, end: at + duration, note, id: i+1,
    toolCallId: 't' + i, toolName: 'read', args: { path: `c${String(i+1).padStart(2, '0')}.ts` } }));
  const finish = Math.max(...calls.map(c => c.end)) + 500;
  const controller = new hub.SessionsController(undefined, async () => 'present');
  let web;
  try {
    const record = { ...hub.createSessionRecord({ cwd: dir }), id: 'probe', title: 'Probe', tmuxSession: 'probe', unopened: false };
    await hub.updateRegistry(registry => { registry.sessions.push(record); });
    await emit('session_start');
    for (const ms of [250, 750, 2000]) { mock.timers.tick(ms); await Promise.resolve(); await flush(); }
    cost.writes = cost.heartbeatBytes = 0;
    const cpu = process.cpuUsage();
    web = webReader(hub, controller, cost);
    if (name === 'mix') branch.push({ type: 'custom', customType: 'workflow-runtime', data: { updatedAt: Date.now(),
      activeStep: 'execute', steps: [{ id: 'execute', short: 'EX', label: 'Execute' }], lens: { doing: 'Checking' } } });
    message('user', 'Check the files');
    idle = false;
    await emit('agent_start');
    const seen = {};
    for (let t = 0; t <= finish + 3000; t += 10) {
      if (t) mock.timers.tick(10);
      await flush();
      for (const c of calls.filter(c => t === c.end)) {
        await emit('tool_execution_end', { ...c, isError: false });
        message('toolResult', [{ type: 'text', text: 'not shown' }]);
      }
      const start = calls.filter(c => t === c.at);
      if (start.length) {
        const blocks = start.map(c => ({ type: 'toolCall', name: c.toolName, id: c.toolCallId, arguments: c.args }));
        if (start[0].note) blocks.unshift({ type: 'text', text: start[0].note });
        message('assistant', blocks);
        for (const c of start) await emit('tool_execution_start', c);
      }
      if (t === finish) {
        message('assistant', 'Finished'); idle = true;
        await emit('agent_end'); await emit('agent_settled');
      }
      if (t % 1000 && t % 1500) continue;
      if (!(t % 1000)) { await controller.refresh(); web.snapshot(); }
      if (!(t % 1500)) await web.detail();
      const sessions = controller.snapshot().sessions;
      assert(sessions[0].statusEvidence);
      const output = web.read();
      if (!(t % 1000)) {
        output.card = terminal(hub, sessions, true);
        output.noDetails = terminal(hub, sessions, false);
        output.now = output.card.split('\n').filter(line => /\bNOW\b/.test(line));
      }
      for (const [key, text] of Object.entries(output)) {
        const surface = seen[key] ??= { first: {}, final: [] };
        surface.final = [...new Set([...String(text).matchAll(/c(\d\d)\.ts/g)].map(match => Number(match[1])))];
        for (const id of surface.final) {
          assert(calls[id-1].at <= t);
          surface.first[id] ??= t - calls[id-1].at;
        }
      }
    }
    const { user, system } = process.cpuUsage(cpu);
    assert.equal(cost.bridge, 2 * (cost.gets - 1));
    assert.equal(controller.snapshot().sessions[0].activity.calls, calls.length);
    if (name === 'slow') for (const [surface, data] of Object.entries(seen)) {
      assert.equal(Object.keys(data.first).length, calls.length, `${surface}: ${JSON.stringify(data)}`);
      if (surface !== 'list') for (const [id, delay] of Object.entries(data.first)) assert(delay < script[id-1][1], surface);
    }
    return { cost, seen, cpu: user + system };
  } finally {
    await web?.close(); await emit('session_shutdown'); await flush(); mock.timers.reset();
    await rm(dir, { recursive: true });
  }
}

for (const key of Object.keys(process.env)) if (key.startsWith('PI_')) delete process.env[key];
const tmp = await mkdtemp('/tmp/gaps-');
const copies = await mkdtemp(join(here, '.build-'));
try {
  process.env.PI_CODING_AGENT_DIR = join(tmp, 'agent');
  process.env.PI_AGENT_HUB_DIR = join(tmp, 'hub');
  await mkdir(process.env.PI_CODING_AGENT_DIR);
  const builds = {};
  for (const design of designs) builds[design] = await prepare(join(copies, design), design);
  const results = {}, times = {};
  for (let i = 0; i < 6; i++) for (let j = 0; j < designs.length; j++) {
    const design = designs[(i+j) % designs.length];
    const current = {};
    let total = 0;
    for (const [name, script] of Object.entries(scripts)) {
      const { cpu, ...data } = await run(builds[design], name, script, tmp);
      total += cpu;
      current[name] = data;
    }
    if (!i) results[design] = current;
    else {
      assert.deepEqual(current, results[design]);
      (times[design] ??= []).push(total);
    }
  }
  for (const [name, baseline] of Object.entries(results.today)) {
    const recent = results.recent[name], tail = results.tail[name];
    assert.deepEqual(recent.seen.overview, baseline.seen.logOpen);
    assert.deepEqual(recent.seen.card.first, baseline.seen.card.first);
    assert.deepEqual(tail.seen.card, baseline.seen.card);
    assert.deepEqual(tail.seen.row, baseline.seen.row);
    if (name !== 'burst') assert.deepEqual(tail.seen.list, baseline.seen.list);
    for (const run of [recent, tail]) for (const key of ['writes','heartbeatBytes','gets','bridge']) assert.equal(run.cost[key], baseline.cost[key]);
  }
  assert.deepEqual(results.today.burst.seen.list.final, Array.from({length: 30}, (_, i) => i+1));
  assert.deepEqual(results.tail.burst.seen.list.final, Array.from({length: 30}, (_, i) => i+11));
  console.log('design,run,surface,made,named,beforeEnd,p50ms,afterTurn,missedIDs,retainedIDs,firstMsByCallID');
  for (const [design, runs] of Object.entries(results)) {
    const totals = {};
    const aggregate = {};
    for (const [name, {cost, seen}] of Object.entries(runs)) {
      for (const [k,v] of Object.entries(cost)) totals[k] = (totals[k] ?? 0) + v;
      for (const [key, {first, final}] of Object.entries(seen)) {
        const calls = scripts[name];
        const missed = calls.flatMap((_,i) => first[i+1] === undefined ? [i+1] : []);
        const delays = Object.values(first);
        const live = calls.filter(([,ms],i) => first[i+1] < ms).length;
        const data = aggregate[key] ??= { live: 0, kept: 0, delays: [] };
        data.live += live; data.kept += final.length; data.delays.push(...delays);
        console.log([design, name, key, calls.length, delays.length, live, median(delays), final.length,
          missed.join(' '), final.join(' '), calls.map((_,i) => first[i+1] ?? '-').join(' ')].join(','));
      }
    }
    console.error(design, 'median CPU ms', median(times[design])/1000, 'passes (µs)', times[design], totals);
    for (const [key, {live, kept, delays}] of Object.entries(aggregate)) {
      console.error(key, { named: delays.length, live, p50ms: median(delays), kept });
    }
  }
} finally {
  await rm(tmp, { recursive: true }); await rm(copies, { recursive: true });
}

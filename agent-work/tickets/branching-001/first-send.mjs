// Run from the isolated Hub checkout: node agent-work/tickets/branching-001/first-send.mjs <pi package root>
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';

const root = resolve(process.argv[2]);
const home = mkdtempSync(join(tmpdir(), 'fork-send-'));
process.on('exit', () => rmSync(home, { recursive: true, force: true }));
process.chdir(home);
const agentDir = join(home, 'agent');
Object.assign(process.env, { HOME: home, PI_CODING_AGENT_DIR: agentDir, PI_AGENT_HUB_DIR: join(home, 'hub') });
const sdkPath = join(root, 'dist/index.js');
const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, VERSION } = await import(sdkPath);
const { createAssistantMessageEventStream } = await import(join(root, 'node_modules/@earendil-works/pi-ai/dist/index.js'));
const text = 'Use DuckDB\n@file';
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const assistant = (body, tokens = 10) => ({
  role: 'assistant', api: 'openai-completions', provider: 'local-proof', model: 'fixture',
  content: [{ type: 'text', text: body }], stopReason: 'stop', timestamp: Date.now(),
  usage: { input: tokens, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: tokens + 1, cost: { ...cost, total: 0 } },
});
const until = async (fn) => {
  for (let i = 0; i < 300; i++) { if (fn()) return; await delay(10); }
  throw Error('Pi did not reach the expected checkpoint');
};

for (const scenario of ['normal', 'transform', 'handled', 'compaction', 'delayed', 'reload', 'timeout']) {
  test(`${VERSION} ${scenario}`, async t => {
    const events = [], errors = [], calls = [];
    let api, ctx, guarding = false, consumed = false;
    const resourceLoader = new DefaultResourceLoader({ cwd: home, agentDir, noSkills: true, noPromptTemplates: true, noThemes: true,
      extensionFactories: [pi => {
        api = pi;
        pi.on('session_start', (e, c) => { ctx = c; events.push(e.reason); });
        pi.on('session_shutdown', e => { events.push('shutdown:' + e.reason); guarding = false; });
        for (const name of ['session_before_tree', 'session_before_switch', 'session_before_fork', 'session_before_compact']) {
          pi.on(name, () => { events.push(`${name}:${guarding}`); if (guarding) return { cancel: true }; });
        }
        for (const name of ['input', 'before_agent_start', 'agent_start', 'agent_settled']) {
          pi.on(name, () => { events.push(name); });
        }
      }, pi => {
        pi.on('input', () => {
          if (scenario === 'transform') return { action: 'transform', text: 'Rewritten by input hook' };
          if (scenario === 'handled') return { action: 'handled' };
          return { action: 'continue' };
        });
      }],
    });
    await resourceLoader.reload();
    const runtime = await ModelRuntime.create({ authPath: join(home, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
    runtime.registerProvider('local-proof', {
      api: 'openai-completions', baseUrl: 'http://127.0.0.1:1', apiKey: 'local-only',
      models: [{ id: 'fixture', name: 'Fixture', reasoning: false, input: ['text'], cost, contextWindow: 32768, maxTokens: 1024 }],
      streamSimple(_model, context) {
        calls.push(context.messages.filter(m => m.role === 'user').map(m => typeof m.content === 'string' ? m.content : m.content[0].text));
        const stream = createAssistantMessageEventStream();
        const message = assistant('local response');
        stream.push({ type: 'start', partial: message });
        stream.push({ type: 'done', reason: 'stop', message });
        stream.end();
        return stream;
      },
    });
    const model = runtime.getModel('local-proof', 'fixture');
    assert.ok(model);
    const manager = SessionManager.create(home, join(home, 'sessions'));
    const user = content => manager.appendMessage({ role: 'user', content, timestamp: Date.now() });
    user('Compare options');
    const old = manager.appendMessage(assistant('First response'));
    const keep = user('Keep this context');
    // Pi needs a real cut point in addition to high reported usage.
    manager.appendMessage(scenario === 'compaction' ? assistant('long response '.repeat(2500), 30000) : assistant('Second response'));
    const settingsManager = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: true, reserveTokens: 8192, keepRecentTokens: 512 } });
    const { session } = await createAgentSession({ cwd: home, agentDir, resourceLoader, sessionManager: manager, settingsManager, modelRuntime: runtime, model, noTools: true });
    t.after(() => session.dispose());
    await session.bindExtensions({ onError: e => errors.push(e.error) });
    const gate = Promise.withResolvers();
    let checking = false;
    const delayed = ['delayed', 'reload', 'timeout'].includes(scenario);
    if (delayed) {
      const check = runtime.checkAuth.bind(runtime);
      // Hold just the public provider auth boundary, not Pi's input or navigation logic.
      runtime.hasConfiguredAuth = () => false;
      runtime.checkAuth = async (...args) => { checking = true; await gate.promise; return check(...args); };
    }
    const send = () => {
      if (consumed) return;
      consumed = guarding = true;
      return api.sendUserMessage(text, { expandPromptTemplates: false });
    };
    assert.equal(send(), undefined);
    send();
    if (scenario === 'handled') {
      await delay(100);
      t.diagnostic(JSON.stringify({ events, idle: ctx.isIdle(), queued: ctx.hasPendingMessages(), calls, errors }));
      assert.deepEqual(calls, []);
      assert.equal(manager.getBranch().filter(e => e.message?.role === 'user').length, 2);
      return;
    }
    if (delayed) {
      await until(() => checking);
      if (scenario === 'timeout') {
        // Simulate releasing the guard after an inconclusive wait, before auth resolves.
        await delay(100);
        guarding = false;
      }
      t.diagnostic(JSON.stringify({ events, idle: ctx.isIdle(), queued: ctx.hasPendingMessages(), calls, errors }));
      if (scenario === 'reload') {
        assert.equal(session.isStreaming || session.isCompacting, false);
        await session.reload();
      }
      try { events.push(`navigation cancelled: ${(await session.navigateTree(old, { summarize: false })).cancelled}`); }
      catch (e) { events.push(`navigation refused: ${e.message}`); }
      gate.resolve();
    }
    await until(() => events.includes('agent_settled') || errors.length);
    const branch = SessionManager.open(manager.getSessionFile()).getBranch();
    const users = branch.filter(e => e.message?.role === 'user');
    const exact = users.filter(e => e.message.content?.[0]?.text === text);
    t.diagnostic(JSON.stringify({ events, calls, errors, kept: users.some(e => e.id === keep), exact: exact.length }));
    assert.deepEqual(errors, []);
    assert.equal(calls.length, 1);
    assert.equal(exact.length, scenario === 'transform' ? 0 : 1);
    if (scenario === 'compaction') {
      assert.ok(events.includes('session_before_compact:true'));
      assert.equal(branch.some(e => e.type === 'compaction'), false);
    }
    assert.ok(users.some(e => e.id === keep), 'The pending edit landed on a different branch');
  });
}

// Browser-to-Pi proof in a disposable Hub, with a local provider and no account.
// Run from the built Hub checkout: node agent-work/tickets/branching-002/web-fork.mjs <pi package root> <rules checkout> <playwright package>
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [pi, rules, playwright] = process.argv.slice(2).map((path) => resolve(path));
const { chromium } = await import(pathToFileURL(join(playwright, 'index.mjs')).href);
const hub = process.cwd();
const T = mkdtempSync('/tmp/hubt.');
for (const dir of ['sock', 'hub', 'agent/extensions', 'repo', 'bin', 'home']) mkdirSync(join(T, dir), { recursive: true });
// The command Pi installs, not another build in the same package.
symlinkSync(join(pi, JSON.parse(readFileSync(join(pi, 'package.json'), 'utf8')).bin.pi), join(T, 'bin/pi'));
execFileSync('git', ['init', '-q', join(T, 'repo')]);
const env = { HOME: join(T, 'home'), USER: 'proof', LOGNAME: 'proof', SHELL: '/bin/bash', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
  PATH: `${T}/bin:${process.env.PATH}`, TMUX_TMPDIR: join(T, 'sock'), PI_CODING_AGENT_DIR: join(T, 'agent'), PI_AGENT_HUB_DIR: join(T, 'hub') };
writeFileSync(join(T, 'agent/settings.json'), JSON.stringify({ defaultProvider: 'local-proof', defaultModel: 'fixture', defaultProjectTrust: 'always', enableInstallTelemetry: false }));
const rulesCopy = join(T, 'agent/extensions/workflow-runtime');
cpSync(join(rules, 'extensions/workflow-runtime'), rulesCopy, { recursive: true });
// Each provider call is one line: the user texts it received. "Track this" sets a workflow step; "Keep working" stays busy until released.
writeFileSync(join(T, 'agent/extensions/local.ts'), `
import { appendFileSync, existsSync } from 'node:fs';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export default (pi) => pi.registerProvider('local-proof', {
  api: 'local-proof', baseUrl: 'http://127.0.0.1:1', apiKey: 'local-only',
  models: [{ id: 'fixture', name: 'Fixture', reasoning: false, input: ['text'], cost, contextWindow: 32768, maxTokens: 1024 }],
  streamSimple(_model, context) {
    const users = context.messages.filter((m) => m.role === 'user').map((m) => typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? '').join(''));
    appendFileSync('${T}/calls.jsonl', JSON.stringify(users) + '\\n');
    const stream = createAssistantMessageEventStream();
    const last = context.messages.at(-1);
    const track = last.role === 'user' && users.at(-1).startsWith('Track this');
    const message = { role: 'assistant', api: 'local-proof', provider: 'local-proof', model: 'fixture', timestamp: Date.now(), stopReason: track ? 'toolUse' : 'stop',
      content: track ? [{ type: 'toolCall', id: 'track-1', name: 'set_workflow_step', arguments: { stepId: 'execute' } }] : [{ type: 'text', text: 'Reply to: ' + users.at(-1) }],
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { ...cost, total: 0 } } };
    const end = () => { stream.push({ type: 'start', partial: message }); stream.push({ type: 'done', reason: message.stopReason, message }); stream.end(); };
    const wait = () => existsSync('${T}/release') ? end() : setTimeout(wait, 50);
    if (users.at(-1).startsWith('Keep working')) wait(); else end();
    return stream;
  },
});
`);
const tmux = (...args) => execFileSync('tmux', ['-f', '/dev/null', ...args], { env, encoding: 'utf8' });
const cli = (...args) => execFileSync(process.execPath, [join(hub, 'dist/cli.js'), ...args], { env, encoding: 'utf8', cwd: join(T, 'repo') });
const registry = () => JSON.parse(readFileSync(join(T, 'hub/registry.json'), 'utf8')).sessions;
const row = (id) => registry().find((item) => item.id === id);
const calls = () => existsSync(join(T, 'calls.jsonl')) ? readFileSync(join(T, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];
const entries = (file) => readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
const dialogue = (file) => entries(file).filter((e) => e.type === 'message' && ['user', 'assistant'].includes(e.message.role))
  .map((e) => [e.message.role, typeof e.message.content === 'string' ? e.message.content : e.message.content.map((b) => b.text ?? `[${b.name}]`).join('')]);
const until = async (what, fn, ms = 40_000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await delay(100)) { try { const value = await fn(); if (value) return value; } catch (error) { last = error; } }
  throw new Error(`Timed out: ${what} ${last ?? ''}`);
};
const ok = (text) => console.log(`ok - ${text}`);

const port = await new Promise((done) => { const probe = createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); }); });
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [join(hub, 'dist/cli.js'), 'web', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => { log += data; });
let browser;
let failed = false;
try {
  await until('web server', async () => (await fetch(`${base}/api/instance`)).ok);
  cli('add', join(T, 'repo'), '-t', 'Storage', '-g', 'proof');
  const names = tmux('show-environment', '-g').split('\n').map((line) => line.split('=')[0]);
  assert.ok(!names.some((name) => /^PI_AGENT_HUB_(?:SESSION_ID|KIND)/u.test(name)), 'nothing of the caller reaches the private tmux server');
  const id = registry()[0].id;
  const read = async (of = id) => (await fetch(`${base}/api/sessions/${of}`)).json();
  await until('bridge', async () => (await read()).interaction);
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(60_000);
  const say = async (text) => {
    await page.getByLabel('Reply', { exact: true }).fill(text);
    await page.locator('.dock').getByRole('button', { name: 'Send', exact: true }).click();
    await until(`"${text}" recorded`, async () => (await read()).conversation.items.some((item) => item.role === 'user' && item.text === text));
  };
  const idle = (text) => until('idle', async () => { const { interaction, conversation } = await read(); return interaction.messageDelivery === 'idle' && conversation.items.at(-1).text === text; });
  await page.goto(`${base}/#/s/${id}`);
  await say('Track this: compare options');
  await idle('Reply to: Track this: compare options');
  assert.ok(row(id).workflow ?? (await until('tracking', () => row(id).workflow)), 'the source is tracked');
  await say('Use SQLite'); await idle('Reply to: Use SQLite');
  await say('Add tests'); await idle('Reply to: Add tests');
  await say('Keep working on it');
  await until('busy', async () => (await read()).interaction.messageDelivery === 'busy');
  const source = row(id);
  const sourceEntries = entries(source.sessionFile);
  ok('a tracked source with later turns is working');

  const startEdit = async (text) => {
    await page.goto('about:blank');
    await page.goto(`${base}/#/s/${id}`);
    await page.locator('.turn.is-user .turn-body', { hasText: 'Use SQLite' }).click();
    await page.getByRole('button', { name: 'Edit in new session' }).click();
    await page.getByLabel('Edited message').fill(text);
    await page.waitForFunction(() => ![...document.querySelectorAll('.send')].find((el) => el.textContent === 'Send in new session').disabled);
  };
  const edited = 'Use DuckDB\n  "literally" @file';
  const before = calls().length;
  await startEdit(edited);
  await page.locator('.edit-note', { hasText: 'Original still working. Both can change the same files.' }).waitFor();
  await page.getByRole('button', { name: 'Send in new session' }).click();
  await page.waitForURL((url) => url.hash.startsWith('#/s/') && !url.hash.endsWith(id));
  assert.equal(registry().length, 2);
  const fork = registry().find((item) => item.id !== id);
  assert.ok(page.url().endsWith(fork.id));
  await page.locator('.turn.is-user', { hasText: 'Use DuckDB' }).waitFor();
  await until('fork reply', () => dialogue(fork.sessionFile).length === 5);
  const said = dialogue(fork.sessionFile);
  assert.deepEqual(said.filter(([role]) => role === 'user').map(([, text]) => text), ['Track this: compare options', edited]);
  assert.deepEqual(said.at(-1), ['assistant', `Reply to: ${edited}`]);
  assert.deepEqual(calls().slice(before), [['Track this: compare options', edited]], 'the provider got the edit once, after the kept history only');
  assert.deepEqual([fork.group, fork.cwd, fork.forkOrigin.sourceId, fork.pendingFork], [source.group, source.cwd, id, undefined]);
  assert.equal(entries(source.sessionFile).slice(0, sourceEntries.length).every((entry, index) => JSON.stringify(entry) === JSON.stringify(sourceEntries[index])), true);
  assert.equal(entries(source.sessionFile).length, sourceEntries.length, 'nothing was added to the original');
  assert.equal((await read()).interaction.messageDelivery, 'busy');
  assert.deepEqual([row(id).piSessionId, row(id).workflow?.currentStepId], [source.piSessionId, source.workflow.currentStepId]);
  ok('one edit from the web made one separate session with only the earlier history; the original kept working');

  assert.equal(row(fork.id).workflow, undefined);
  cli('restart', fork.id);
  await until('restarted fork', async () => (await read(fork.id)).interaction);
  await delay(2_500);
  assert.equal(row(fork.id).workflow, undefined);
  assert.equal(row(fork.id).piSessionId, fork.piSessionId);
  assert.equal(calls().filter((users) => users.at(-1) === edited).length, 1, 'a restart never sends the edit again');
  ok('the new session has no inherited tracking, also after a restart');

  await page.route('**/fork-from-message', async (route) => { await route.fetch({ timeout: 60_000 }); await route.abort(); });
  await startEdit('Use Postgres');
  await page.getByRole('button', { name: 'Send in new session' }).click();
  await page.locator('.edit-row', { hasText: 'The answer was lost' }).waitFor();
  await page.getByRole('button', { name: 'Check for my fork' }).click();
  await page.locator('.edit-row', { hasText: 'Found your new session' }).waitFor();
  assert.equal(registry().length, 3);
  const lost = registry().find((item) => item.id !== id && item.id !== fork.id);
  await page.getByRole('button', { name: 'Open fork' }).click();
  await page.waitForURL((url) => url.hash.endsWith(lost.id));
  await until('lost fork reply', () => dialogue(lost.sessionFile).at(-1)[1] === 'Reply to: Use Postgres');
  assert.equal(registry().length, 3);
  assert.equal(calls().filter((users) => users.at(-1) === 'Use Postgres').length, 1);
  await page.unroute('**/fork-from-message');
  ok('a dropped answer was found by its exact attempt and never sent again');

  writeFileSync(join(T, 'release'), '');
  await idle('Reply to: Keep working on it');
  ok('the original finished its own work');

  // Without the Rules reset a tracked history cannot be copied unlinked.
  rmSync(rulesCopy, { recursive: true });
  cli('restart', id);
  await until('source without Rules', async () => (await read()).interaction?.messageFork);
  const files = readdirSync(resolve(source.sessionFile, '..')).sort();
  const rows = registry().length;
  // The recovered edit stays until the user discards it: finding its session is not proof that Pi took the text.
  await page.goto('about:blank');
  await page.goto(`${base}/#/s/${id}`);
  await page.locator('.edit-row').getByRole('button', { name: 'Discard' }).click();
  await startEdit('Use MySQL');
  await page.getByRole('button', { name: 'Send in new session' }).click();
  await page.locator('.edit-note.fault', { hasText: 'Cannot confirm an unlinked copy. Enable or update Rules and reload Pi.' }).waitFor();
  assert.equal(await page.getByLabel('Edited message').inputValue(), 'Use MySQL');
  assert.deepEqual(readdirSync(resolve(source.sessionFile, '..')).sort(), files);
  assert.equal(registry().length, rows);
  ok('without the reset a tracked copy is refused, leaving no session or file, and the edit stays');
} catch (error) {
  failed = true;
  console.error(error);
  console.error(log);
  try { for (const item of registry()) console.error(item.title, item.status, tmux('capture-pane', '-p', '-t', item.tmuxSession).trim().split('\n').slice(-25).join('\n')); } catch { /* no session yet */ }
} finally {
  await browser?.close();
  server.kill();
  try { tmux('kill-server'); } catch { /* already gone */ }
  await delay(500);
  rmSync(T, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

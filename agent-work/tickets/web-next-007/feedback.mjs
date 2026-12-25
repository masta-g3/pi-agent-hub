// Compact, Reload and Stop from the web against a real Pi in a disposable Hub, with a local provider and no account.
// Run from the built Hub checkout: node agent-work/tickets/web-next-007/feedback.mjs <pi package root> <playwright package>
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [pi, playwright] = process.argv.slice(2).map((path) => resolve(path));
const { chromium } = await import(pathToFileURL(join(playwright, 'index.mjs')).href);
const hub = process.cwd();
const T = mkdtempSync('/tmp/hubt.');
for (const dir of ['sock', 'hub', 'agent/extensions', 'repo', 'bin', 'home']) mkdirSync(join(T, dir), { recursive: true });
// The command Pi installs, not another build in the same package.
symlinkSync(join(pi, JSON.parse(readFileSync(join(pi, 'package.json'), 'utf8')).bin.pi), join(T, 'bin/pi'));
execFileSync('git', ['init', '-q', join(T, 'repo')]);
const env = { HOME: join(T, 'home'), USER: 'proof', LOGNAME: 'proof', SHELL: '/bin/bash', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
  PATH: `${T}/bin:${process.env.PATH}`, TMUX_TMPDIR: join(T, 'sock'), PI_CODING_AGENT_DIR: join(T, 'agent'), PI_AGENT_HUB_DIR: join(T, 'hub') };
writeFileSync(join(T, 'agent/settings.json'), JSON.stringify({ defaultProvider: 'local-proof', defaultModel: 'fixture', defaultProjectTrust: 'always', compaction: { enabled: false, reserveTokens: 1000, keepRecentTokens: 500 }, enableInstallTelemetry: false }));
// Each provider call is one line: the user texts it received. "Keep working" stays busy until stopped; a summary takes 4 seconds.
writeFileSync(join(T, 'agent/extensions/local.ts'), `
import { appendFileSync, existsSync } from 'node:fs';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export default (pi) => pi.registerProvider('local-proof', {
  api: 'local-proof', baseUrl: 'http://127.0.0.1:1', apiKey: 'local-only',
  models: [{ id: 'fixture', name: 'Fixture', reasoning: false, input: ['text'], cost, contextWindow: 32768, maxTokens: 1024 }],
  streamSimple(_model, context, options) {
    const users = context.messages.filter((m) => m.role === 'user').map((m) => typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? '').join(''));
    appendFileSync('${T}/calls.jsonl', JSON.stringify(users) + '\\n');
    const stream = createAssistantMessageEventStream();
    const last = context.messages.at(-1);
    const summary = JSON.stringify(context).includes('summar');
    const big = users.at(-1).startsWith('Fill');
    const text = summary ? 'Summary of the work so far.' : 'Reply to: ' + users.at(-1).slice(0, 40) + (big ? ' filler words'.repeat(3000) : '');
    const message = { role: 'assistant', api: 'local-proof', provider: 'local-proof', model: 'fixture', timestamp: Date.now(), stopReason: 'stop', content: [{ type: 'text', text }],
      usage: { input: big ? 20000 : 100, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: big ? 20001 : 101, cost: { ...cost, total: 0 } } };
    const end = () => { stream.push({ type: 'start', partial: message }); stream.push({ type: 'done', reason: message.stopReason, message }); stream.end(); };
    const stopped = () => { message.stopReason = 'aborted'; stream.push({ type: 'error', reason: 'aborted', error: message }); stream.end(); };
    if (users.at(-1).startsWith('Keep working') && !summary) options?.signal?.addEventListener('abort', stopped);
    else setTimeout(end, summary ? 4000 : 0);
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
  const dock = page.locator('.dock');
  const receipt = dock.locator('.receipt');
  const type = async (text, key = 'Send') => { await page.getByLabel('Reply', { exact: true }).fill(text); await dock.getByRole('button', { name: key, exact: true }).click(); };
  const state = async () => (await read()).interaction?.messageDelivery;
  const heartbeat = () => JSON.parse(readFileSync(join(T, `hub/heartbeats/${id}.json`), 'utf8'));
  const editor = () => tmux('capture-pane', '-p', '-t', row(id).tmuxSession);
  await page.goto(`${base}/#/s/${id}`);
  for (const n of [1, 2]) { await type(`Fill ${n}`); await until(`fill ${n}`, async () => calls().length === n && await state() === 'idle'); }

  await type('/compact');
  await receipt.getByText('Compacting…', { exact: true }).waitFor();
  assert.equal(await state(), 'busy');
  await type('sent too early', 'Queue');
  await receipt.getByText('Rejected · Pi is compacting; send this again when it finishes').waitFor();
  assert.equal(await page.getByLabel('Reply', { exact: true }).inputValue(), 'sent too early');
  await until('compacted', () => heartbeat().activity?.compaction?.phase === 'done');
  const done = heartbeat();
  console.log('  compaction', JSON.stringify(done.activity.compaction), 'context', JSON.stringify(done.contextUsage), 'state', done.state);
  assert.ok(done.activity.compaction.before > done.activity.compaction.after);
  assert.equal(done.contextUsage.tokens, done.activity.compaction.after);
  assert.equal(done.contextUsage.afterCompaction, true);
  assert.equal(done.state, 'waiting');
  await until('idle after compact', async () => await state() === 'idle');
  assert.ok(!calls().some((users) => users.includes('sent too early')));
  ok('Compact: live, a message meanwhile is refused with its draft kept, sizes before and after');

  await type('/compact');
  await receipt.getByText(/^(Rejected · |Compaction failed: )/u).waitFor();
  console.log('  second compact:', await receipt.textContent());
  ok('a compaction Pi refuses says why');

  const before = heartbeat().interaction.instanceId;
  await type('/reload');
  await receipt.getByText(/^Reloaded · /u).waitFor();
  assert.notEqual(heartbeat().interaction.instanceId, before);
  assert.ok(page.url().endsWith(`#/s/${id}`));
  ok('Reload: ends as Reloaded on the same conversation');

  await type('Keep working on it');
  await until('busy', async () => await state() === 'busy');
  tmux('send-keys', '-t', row(id).tmuxSession, '-l', 'half a draft');
  await type('queued\tfirst', 'Queue');
  await receipt.getByText(/Queued/u).waitFor();
  await type('steer second', 'Steer');
  await receipt.getByText(/Steer requested/u).waitFor();
  await dock.getByRole('button', { name: 'Stop', exact: true }).click();
  await receipt.getByText(/Queued messages were not sent; they are in Pi's editor/u).waitFor();
  assert.equal(await page.locator('.turn.local', { hasText: "Not sent · in Pi's editor" }).count(), 2);
  assert.match(editor(), /steer second/u);
  const said = calls().length;
  await receipt.getByRole('button', { name: 'Put in reply box' }).click();
  await until('box', async () => await page.getByLabel('Reply', { exact: true }).inputValue() === 'steer second\n\nqueued    first');
  await until('editor cleared', () => !editor().includes('steer second'));
  assert.match(editor(), /half a draft/u);
  await delay(1_000);
  assert.equal(calls().length, said, 'nothing was sent');
  ok("Stop: both queued messages named, moved to the reply box, gone from Pi's editor, its own draft kept, nothing sent");
} catch (error) {
  failed = true;
  console.error(error);
  console.error(log);
  try { for (const item of registry()) console.error(item.title, item.status, tmux('capture-pane', '-p', '-t', item.tmuxSession).trim().split('\n').slice(-25).join('\n')); } catch { /* no session yet */ }
} finally {
  await browser?.close();
  server.kill();
  try { tmux('kill-server'); } catch { /* already gone */ }
  await delay(3_000); // Pi writes a last heartbeat as it ends.
  rmSync(T, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

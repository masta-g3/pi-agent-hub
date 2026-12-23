// Fork links against real Pi on both surfaces, in a disposable Hub with a local provider and no account.
// Run from the built Hub checkout: node agent-work/tickets/branching-004/fork-links.mjs <pi package root> <rules checkout> <playwright package>
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
// The local provider answers every prompt with its own words.
writeFileSync(join(T, 'agent/extensions/local.ts'), `
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
export default (pi) => pi.registerProvider('local-proof', {
  api: 'local-proof', baseUrl: 'http://127.0.0.1:1', apiKey: 'local-only',
  models: [{ id: 'fixture', name: 'Fixture', reasoning: false, input: ['text'], cost, contextWindow: 32768, maxTokens: 1024 }],
  streamSimple(_model, context) {
    const users = context.messages.filter((m) => m.role === 'user').map((m) => typeof m.content === 'string' ? m.content : m.content.map((b) => b.text ?? '').join(''));
    const stream = createAssistantMessageEventStream();
    const message = { role: 'assistant', api: 'local-proof', provider: 'local-proof', model: 'fixture', timestamp: Date.now(), stopReason: 'stop',
      content: [{ type: 'text', text: 'Reply to: ' + users.at(-1) }],
      usage: { input: 10, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 11, cost: { ...cost, total: 0 } } };
    stream.push({ type: 'start', partial: message }); stream.push({ type: 'done', reason: message.stopReason, message }); stream.end();
    return stream;
  },
});
`);
const tmux = (...args) => execFileSync('tmux', ['-f', '/dev/null', ...args], { env, encoding: 'utf8' });
const cli = (...args) => execFileSync(process.execPath, [join(hub, 'dist/cli.js'), ...args], { env, encoding: 'utf8', cwd: join(T, 'repo') });
const registry = () => JSON.parse(readFileSync(join(T, 'hub/registry.json'), 'utf8')).sessions;
const row = (id) => registry().find((item) => item.id === id);
const until = async (what, fn, ms = 40_000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await delay(100)) { try { const value = await fn(); if (value) return value; } catch (error) { last = error; } }
  throw new Error(`Timed out: ${what} ${last ?? ''}`);
};
const ok = (text) => console.log(`ok - ${text}`);

const DASHBOARD = 'pi-agent-hub';
const screen = () => tmux('capture-pane', '-p', '-t', `=${DASHBOARD}:`);
const shows = (pattern) => until(`dashboard shows ${pattern}`, () => pattern.test(screen()));
const keys = (...names) => tmux('send-keys', '-t', `=${DASHBOARD}:`, ...names);
const type = (text) => tmux('send-keys', '-t', `=${DASHBOARD}:`, '-l', text);
/** The selected card's title: the first row right of the list. */
const selected = (title) => until(`selected ${title}`, () => screen().split('\n').map((line) => line.split('│')[1]).find((right) => right?.trim())?.includes(title));
const act = async (text, pattern) => { type(':'); await shows(/Type to search|Actions/); type(text); await shows(pattern); keys('Enter'); };
const palette = async (text) => { type(':'); await shows(/Type to search|Actions/); type(text); await delay(500); const shown = screen(); keys('Escape'); await delay(300); return shown; };

const port = await new Promise((done) => { const probe = createServer(); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); }); });
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [join(hub, 'dist/cli.js'), 'web', '--port', String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', (data) => { log += data; });
let browser;
let failed = false;
try {
  await until('web server', async () => (await fetch(`${base}/api/instance`)).ok);
  cli('add', join(T, 'repo'), '-g', 'proof');
  const id = registry()[0].id;
  const read = async (of = id) => (await fetch(`${base}/api/sessions/${of}`)).json();
  await until('bridge', async () => (await read()).interaction);
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(60_000);
  const at = (of) => page.waitForURL((url) => url.hash === `#/s/${of}`);
  const visit = async (of) => { await page.goto('about:blank'); await page.goto(`${base}/#/s/${of}`); };
  await visit(id);
  for (const text of ['Compare options', 'Use SQLite', 'Add tests']) {
    await page.getByLabel('Reply', { exact: true }).fill(text);
    await page.locator('.dock').getByRole('button', { name: 'Send', exact: true }).click();
    await until(`"${text}" answered`, async () => { const { interaction, conversation } = await read(); return interaction.messageDelivery === 'idle' && conversation.items.at(-1)?.text === `Reply to: ${text}`; });
  }
  tmux('new-session', '-d', '-s', DASHBOARD, '-x', '120', '-y', '40', '-c', join(T, 'repo'), `${process.execPath} ${join(hub, 'dist/cli.js')} tui`);
  await shows(/1 session/);
  const original = row(id).title;
  await selected(original);
  assert.doesNotMatch(await palette('go to'), /Go to (?:fork|original)/);
  ok('a session without forks offers no link');

  await visit(id);
  await page.locator('.turn.is-user .turn-body', { hasText: 'Use SQLite' }).click();
  await page.getByRole('button', { name: 'Edit in new session' }).click();
  await page.getByLabel('Edited message').fill('Use DuckDB');
  await page.getByRole('button', { name: 'Send in new session' }).click();
  await page.waitForURL((url) => url.hash.startsWith('#/s/') && !url.hash.endsWith(id));
  const web = await until('web fork', () => registry().find((item) => item.id !== id && !item.pendingFork && item.piSessionId));
  await at(web.id);
  await page.locator('.turn.is-user', { hasText: 'Use DuckDB' }).waitFor();
  await page.getByRole('button', { name: `${web.title}, session card` }).click();
  await page.locator('.from-link', { hasText: original }).click();
  await at(id);
  await page.locator('.fork-mark', { hasText: '1 fork ›' }).click();
  await at(web.id);
  ok('web: a fork made there leads to its original by FROM, and back by the mark on the edited prompt');

  await shows(/2 sessions/);
  const files = () => registry().map((item) => [item.id, item.lastActivityAt, item.acknowledgedAt, item.unopened]);
  // The browser's last open of the fork is stamped in the background; the terminal starts after it.
  await until('web open stamped', () => row(web.id).lastActivityAt > row(id).lastActivityAt);
  const before = JSON.stringify(files());
  await act('go to fork', /Go to fork/);
  await selected(web.title);
  await until('FROM', () => screen().includes(`FROM     ${original}`));
  await act('go to original', /Go to original/);
  await selected(original);
  assert.equal(tmux('list-clients').trim(), '', 'nothing was attached');
  assert.equal(JSON.stringify(files()), before, 'nothing was read or stamped');
  ok('terminal: the same links only select');

  await act('fork from', /Fork from message/);
  await shows(/Find:[\s\S]*Add tests/);
  type('sqlite');
  await shows(/Find: sqlite[\s\S]*Use SQLite/);
  keys('Enter');
  await shows(/Replacing "Use SQLite"/);
  keys('C-u');
  type('Use Postgres');
  await shows(/Use Postgres/);
  keys('Enter');
  const second = await until('terminal fork', () => registry().find((item) => ![id, web.id].includes(item.id) && !item.pendingFork && item.piSessionId));
  await selected(second.title);
  await act('go to original', /Go to original/);
  await selected(original);
  await act('go to fork', /Go to fork/);
  await shows(/Forks[\s\S]*Enter Go/);
  console.log(screen().split('\n').filter((line) => line.trim()).join('\n'));
  const list = screen();
  assert.ok(list.indexOf(web.title) < list.indexOf(second.title), 'oldest first');
  keys('Down', 'Enter');
  await selected(second.title);
  await visit(id);
  await page.locator('.fork-mark', { hasText: '2 forks ›' }).click();
  await page.locator('.palette').getByRole('option').nth(1).click();
  await at(second.id);
  await page.locator('.turn.is-user', { hasText: 'Use Postgres' }).waitFor();
  ok('a second fork made in the terminal gives both surfaces a list, oldest first');

  // A new conversation in the web fork ends its link at both ends; the other fork keeps its own.
  await act('go to original', /Go to original/);
  await selected(original);
  const { session } = await read(web.id);
  const restarted = await fetch(`${base}/api/sessions/${web.id}/restart`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ piSessionId: session.piSessionId, mode: 'new' }) });
  assert.equal(restarted.ok, true, await restarted.text());
  await until('replaced conversation', async () => { const now = row(web.id).piSessionId; return now && now !== web.piSessionId && (await read(web.id)).interaction; });
  assert.equal((await fetch(`${base}/api/sessions/${web.id}?expectedPi=${web.piSessionId}`)).status, 409);
  await until('one fork left', async () => (await read()).card.forks?.length === 1);
  assert.equal((await read()).card.forks[0].id, second.id);
  assert.equal((await read(web.id)).card.forkOf, undefined);
  await visit(id);
  await page.locator('.fork-mark', { hasText: '1 fork ›' }).click();
  await at(second.id);
  await delay(2_500);
  await act('go to fork', /Go to fork/);
  await selected(second.title);
  ok('restarting one fork as new removes its link on both surfaces and leaves the other');
} catch (error) {
  failed = true;
  console.error(error);
  console.error(log);
  try { console.error(screen()); for (const item of registry()) console.error(item.title, item.status, tmux('capture-pane', '-p', '-t', `=${item.tmuxSession}:`).trim().split('\n').slice(-15).join('\n')); } catch { /* no session yet */ }
} finally {
  await browser?.close();
  server.kill();
  try { tmux('kill-server'); } catch { /* already gone */ }
  await delay(500);
  rmSync(T, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

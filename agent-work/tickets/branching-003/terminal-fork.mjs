// Dashboard-to-Pi proof in a disposable Hub: real keys, a local provider and no account.
// Run from the built Hub checkout: node agent-work/tickets/branching-003/terminal-fork.mjs <pi package root> <rules checkout>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [pi, rules] = process.argv.slice(2).map((path) => resolve(path));
const hub = process.cwd();
const T = mkdtempSync('/tmp/hubt.');
for (const dir of ['sock', 'hub', 'agent/extensions', 'repo', 'bin', 'home']) mkdirSync(join(T, dir), { recursive: true });
// The command Pi installs, not another build in the same package.
symlinkSync(join(pi, JSON.parse(readFileSync(join(pi, 'package.json'), 'utf8')).bin.pi), join(T, 'bin/pi'));
execFileSync('git', ['init', '-q', join(T, 'repo')]);
const env = { HOME: join(T, 'home'), USER: 'proof', LOGNAME: 'proof', SHELL: '/bin/bash', TERM: 'xterm-256color', LANG: 'en_US.UTF-8',
  PATH: `${T}/bin:${process.env.PATH}`, TMUX_TMPDIR: join(T, 'sock'), PI_CODING_AGENT_DIR: join(T, 'agent'), PI_AGENT_HUB_DIR: join(T, 'hub') };
writeFileSync(join(T, 'agent/settings.json'), JSON.stringify({ defaultProvider: 'local-proof', defaultModel: 'fixture', defaultProjectTrust: 'always', enableInstallTelemetry: false }));
cpSync(join(rules, 'extensions/workflow-runtime'), join(T, 'agent/extensions/workflow-runtime'), { recursive: true });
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
const registry = () => JSON.parse(readFileSync(join(T, 'hub/registry.json'), 'utf8')).sessions;
const row = (id) => registry().find((item) => item.id === id);
const calls = () => existsSync(join(T, 'calls.jsonl')) ? readFileSync(join(T, 'calls.jsonl'), 'utf8').trim().split('\n').map(JSON.parse) : [];
const dialogue = (file) => readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
  .filter((e) => e.type === 'message' && ['user', 'assistant'].includes(e.message.role))
  .map((e) => [e.message.role, typeof e.message.content === 'string' ? e.message.content : e.message.content.map((b) => b.text ?? `[${b.name}]`).join('')]);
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
const openAction = async () => { type(':'); await shows(/Type to search|Actions/); type('fork from'); await shows(/Fork from message/); keys('Enter'); };

let failed = false;
try {
  tmux('new-session', '-d', '-s', 'work', '-x', '120', '-y', '40', '-c', join(T, 'repo'));
  const names = tmux('show-environment', '-g').split('\n').map((line) => line.split('=')[0]);
  assert.ok(!names.some((name) => /^PI_AGENT_HUB_(?:SESSION_ID|KIND)/u.test(name)), 'nothing of the caller reaches the private tmux server');
  execFileSync(process.execPath, [join(hub, 'dist/cli.js'), 'add', join(T, 'repo'), '-g', 'proof'], { env, cwd: join(T, 'repo') });
  tmux('new-session', '-d', '-s', DASHBOARD, '-x', '120', '-y', '40', '-c', join(T, 'repo'), `${process.execPath} ${join(hub, 'dist/cli.js')} tui`);
  await shows(/1 session/);
  const id = registry()[0].id;
  await until('source bridge', () => JSON.parse(readFileSync(join(T, `hub/heartbeats/${id}.json`), 'utf8')).interaction);
  const say = async (text, answered = true) => {
    tmux('send-keys', '-t', `=${row(id).tmuxSession}:`, '-l', text);
    await delay(300);
    tmux('send-keys', '-t', `=${row(id).tmuxSession}:`, 'Enter');
    await until(`"${text}"`, () => dialogue(row(id).sessionFile).some(([role, said]) => role === (answered ? 'assistant' : 'user') && said === (answered ? `Reply to: ${text}` : text)));
  };
  await say('Track this: compare options');
  await until('tracking', () => row(id).workflow);
  await say('Use SQLite');
  await say('Add tests');
  await say('Keep working on it', false);
  await until('busy', () => row(id).status === 'running');
  const source = row(id);
  const sourceText = readFileSync(source.sessionFile, 'utf8');
  const before = calls().length;
  ok('a tracked source with later turns is working');

  await openAction();
  await shows(/Find:[\s\S]*Keep working on it/);
  type('sqlite');
  await shows(/Find: sqlite[\s\S]*Use SQLite/);
  assert.doesNotMatch(screen(), /Add tests/);
  keys('Enter');
  await shows(/Replacing "Use SQLite"[\s\S]*Original still working\. Both can change the same files\./);
  keys('C-u');
  type('Use DuckDB');
  keys('C-j');
  tmux('set-buffer', '\tkeep  the "schema" @file');
  tmux('paste-buffer', '-p', '-t', `=${DASHBOARD}:`);
  await shows(/Use DuckDB\s*│\n│\s+keep {2}the "schema" @file/);
  const edited = 'Use DuckDB\n\tkeep  the "schema" @file';
  keys('Escape');
  await until('editor closed', () => !/Edit in new session/.test(screen()));
  await openAction();
  await shows(/Use DuckDB/);
  ok('the edit survives closing the editor');
  console.log(screen().trimEnd());
  keys('Enter', 'Enter');
  const fork = await until('fork row', () => registry().find((item) => item.id !== id && !item.pendingFork));
  await until('fork reply', () => dialogue(fork.sessionFile).at(-1)[1] === `Reply to: ${edited}`);
  await until('editor closed', () => !/Edit in new session/.test(screen()));
  await until('fork selected', () => { const [, card] = screen().split('\n').filter((line) => line.includes('│')).map((line) => line.split('│')).find(([, right]) => right?.trim()) ?? []; return card?.includes(fork.title); });
  console.log(screen().split('\n').slice(0, 14).join('\n').trimEnd());
  assert.equal(registry().length, 2);
  assert.deepEqual(dialogue(fork.sessionFile).filter(([role]) => role === 'user').map(([, text]) => text), ['Track this: compare options', edited]);
  assert.deepEqual(calls().slice(before), [['Track this: compare options', edited]], 'one provider call, with the kept history and the edit only');
  assert.deepEqual([fork.group, fork.cwd, fork.forkOrigin.sourceId, row(fork.id).workflow], [source.group, source.cwd, id, undefined]);
  assert.equal(readFileSync(source.sessionFile, 'utf8'), sourceText, 'the original file is unchanged');
  assert.deepEqual([row(id).piSessionId, row(id).status, row(id).workflow], [source.piSessionId, 'running', source.workflow]);
  assert.equal(tmux('list-clients').trim(), '', 'nothing was attached');
  ok('one edit made one unlinked session, now selected; the original kept working');

  writeFileSync(join(T, 'release'), '');
  await until('original finished', () => dialogue(source.sessionFile).at(-1)[1] === 'Reply to: Keep working on it');
  assert.equal(calls().filter((users) => users.at(-1) === edited).length, 1);
  ok('the original finished its own work');
} catch (error) {
  failed = true;
  console.error(error);
  try { console.error(screen()); for (const item of registry()) console.error(item.title, item.status, tmux('capture-pane', '-p', '-t', `=${item.tmuxSession}:`).trim().split('\n').slice(-20).join('\n')); } catch { /* no session yet */ }
} finally {
  try { tmux('kill-server'); } catch { /* already gone */ }
  await delay(500);
  rmSync(T, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);

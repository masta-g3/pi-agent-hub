// Run with ./go A prove (no active A). The browser proof runs in a throwaway test page, never in a tester's page.
import assert from 'node:assert/strict';
import { people, flows } from './flows.mjs';
import { sample, summary } from './measure.mjs';
import { aim, replay } from './drive.mjs';
import { readFileSync } from 'node:fs';
import { conversationPicture, readConversation, toolDetail } from '../../../dist/src/core/conversation.js';
import { handoffEvidence } from '../../../dist/src/core/row-lead.js';
import { listChangedFiles, readChangedFile } from '../../../dist/src/app/changed-files.js';
import { readHandoffDiff } from '../../../dist/src/app/handoff-diff.js';

export async function prove(browser, seed, world, files) {
  const sizes = (round,id) => Object.entries(people).filter(([letter,p]) => (letter < 'M') === (round === 1) && p.slice(3).includes(id)).map(([,p]) => p[0]);
  for (let id = 1; id <= 24; id++) assert.deepEqual(sizes(1,id), [390, 820, 1440]);
  for (const id of [2,6,11,14,18,23]) assert.deepEqual(sizes(2,id), [390, 820, 1440]);
  for (let id = 25; id < flows.length; id++) assert.deepEqual(sizes(2,id), id === 27 ? [1440, 1440, 1440] : [390, 820, 1440], `goal ${id}`);
  for (const p of Object.values(people)) assert.ok(p.length <= 9);
  const p = await browser.newPage();
  await p.setContent('<main id="app"><input placeholder="Reply"><output>Ready</output><span class="age">1s</span><p style="margin-top:180px">Read this paragraph before continuing.</p></main>');
  await p.focus('input');
  const point = {x: 40, y: 18};
  const capture = async (anchor) => p.evaluate(sample, {point, anchor});
  const before = await capture();
  assert.ok(before.anchor);
  await p.evaluate(() => { document.querySelector('.age').textContent = '2s'; });
  const calm = summary([before, await capture(before.anchor)]);
  assert.deepEqual([calm.jump, calm.responseMs, calm.lostFocus], [0, null, false]);
  const frames = [await capture()];
  await p.evaluate(() => setTimeout(() => {
    document.querySelector('output').textContent = 'Accepted';
    document.querySelector('p').style.transform = 'translateY(200px)';
    document.activeElement.blur();
  }, 600));
  while (frames.at(-1).ms - frames[0].ms < 760) {
    await p.waitForTimeout(35);
    frames.push(await capture(frames[0].anchor));
  }
  const planted = summary(frames);
  assert.equal(planted.jump, 200);
  assert.equal(planted.lostFocus, true);
  assert.ok(planted.responseMs >= 590 && planted.responseMs < 710, JSON.stringify(planted));
  await p.setContent('<button>Answer</button><button>Answer</button><button disabled>Send</button>');
  assert.deepEqual(await p.evaluate(aim,null),[]);
  assert.equal((await p.evaluate(aim,'Answer')).ambiguous,true);
  assert.equal((await p.evaluate(aim,'Send')).disabled,true);
  assert.equal(await p.evaluate(aim,'Missing'),undefined);
  await p.setContent('<label>Branch <input aria-label="Branch"></label>');
  assert.equal((await p.evaluate(aim,'Branch')).ambiguous,undefined);
  const screenshots = [];
  for (let i=0; i<11; i++) {
    await p.evaluate(i=>document.body.style.background = `rgb(${20*i},${20*i},${20*i})`,i);
    const image=(await p.screenshot({type:'jpeg'})).toString('base64');
    screenshots.push(image,image);
  }
  const played = await p.evaluate(replay,{images:screenshots,width:1440});
  assert.deepEqual(played.indices,[0,4,8,12,16,21]);
  const pair = await p.evaluate(replay,{images:screenshots.slice(0,4),width:390});
  assert.deepEqual(pair.indices,[0,3]);
  await p.close();
  const sim = seed(11);
  const row = id => world().sessions.find(s => s.id === id);
  const user = id => world().branches.get(id).filter(m => m.message.role === 'user').map(m => m.message.content[0].text);
  sim.tick(4000);
  assert.equal(row('fork').status, 'running');
  assert.ok(row('fork').activity.calls >= 5);
  assert.ok(world().sessions.some(s => s.parentId === 'fork'));
  sim.send('fork', 'Windows first', 'steer');
  sim.send('fork', 'Linux after', 'followUp');
  assert.equal(user('fork').at(-1), 'Windows first');
  sim.tick(14000);
  assert.equal(user('fork').at(-1), 'Linux after');
  sim.tick(6000);
  assert.equal(row('fork').status, 'waiting');
  assert.match(world().said.get('fork'), /Linux/);
  assert.equal(row('spec').status, 'error');
  assert.ok(world().pending.has('slow'));
  sim.send('q1', 'Check the build', 'send');
  assert.ok(world().busy.has('q1'));
  sim.stop('q1');
  assert.equal(world().busy.has('q1'), false);
  sim.model('q1', {provider:'anthropic', model:'claude-sonnet-5', thinking:'low'});
  assert.equal(row('q1').model.id, 'claude-sonnet-5');
  sim.touch('q1');
  assert.ok(Date.now() - row('q1').lastActivityAt < 1000);
  sim.answer('lps','call-policy',[{questionIndex:0,kind:'option',optionIndex:1}]);
  // Pi's tool result, as the page reads it: the reader's choice under its question.
  const answered = readConversation(world().branches.get('lps'),{branchId:'branch'}).items.find(item => item.role === 'answer');
  assert.match(answered?.text ?? '', /Build for Shopify, VTEX and Magento only/);
  sim.tick(6000);
  assert.ok(!world().pending.has('lps') && world().said.has('lps'));
  const id = sim.create({cwd:'/src/beta', group:'beta'});
  sim.tick(1600);
  assert.equal(row(id).interaction.version, 1);
  assert.equal(row(id).status, 'idle');
  const first = seed(11);
  first.tick(18000);
  const second = seed(11);
  for (let i=0; i<30; i++) second.tick(600);
  assert.deepEqual(first.events, second.events);
  assert.equal(row('fork').activity.recent.length,6);
  await round2(seed,world,files);
  return JSON.stringify({calm, planted, assignments:'24 × 3, then 6 old and 12 new × 3', story:'passed'});
}

/** Each new goal can be finished, and its fixture answers as the server and the bridge do. */
async function round2(seed, world, files) {
  const row = id => world().sessions.find(s => s.id === id);
  const items = id => readConversation(world().branches.get(id),{branchId:'branch',tools:true,limit:20}).items;
  let sim = seed(25);
  const favorite = world().newOptions.favorites[0];
  let id = sim.create({cwd:favorite.cwds[0],additionalCwds:favorite.cwds.slice(1),workspaceInstructions:favorite.workspaceInstructions,group:favorite.name});
  sim.tick(1600);
  assert.deepEqual([row(id).status,row(id).additionalCwds.length,row(id).group],['idle',2,'storefront']);

  sim = seed(26);
  const calculator = '/Users/me/Code/calculator';
  assert.ok(!world().newOptions.repos.includes(calculator));
  assert.throws(() => sim.create({cwd:'/Users/me/Code/sketches',group:'x',worktree:{branch:'rounding'}}),/not a Git repository/);
  id = sim.create({cwd:calculator,group:'calculator',worktree:{branch:'rounding'}});
  sim.tick(1600);
  assert.deepEqual([row(id).status,row(id).worktreeBranch,row(id).worktreeRepoRoot],['idle','rounding',calculator]);

  sim = seed(27);
  sim.answer('calc','call-fmt',[{questionIndex:0,kind:'option',optionIndex:2},{questionIndex:1,kind:'option',optionIndex:1}]);
  assert.deepEqual(items('calc').find(item => item.role === 'answer').exchange.questions.map(q => q.options.find(o => o.chosen).label),['JSON','A file']);

  seed(28);
  const failed = items('fees').flatMap(item => item.tools ?? []).filter(tool => tool.failed);
  assert.equal(failed.length,1);
  assert.match(JSON.stringify(toolDetail(world().branches.get('fees'),failed[0].call)),/credit note for a cancelled parcel.*16\.90/);
  assert.doesNotMatch(world().said.get('fees'),/invoice/);

  const [repo] = await listChangedFiles(row('totals'));
  assert.deepEqual(repo.files.map(file => [file.path,Boolean(file.note)]).sort(),[['.env.local',true],['src/shipping.js',false],['src/totals.js',false],['test/totals.test.js',false]]);
  assert.match((await readChangedFile(row('totals'),repo.files.find(file => file.path === 'src/shipping.js').token)).patch,/-.*= 5000;\n\+.*= 500;/);
  assert.match(await readHandoffDiff(row('totals'),handoffEvidence(row('totals')).token),/Each line is rounded on its own/);

  const helper = row('critic');
  assert.equal(helper.resultPath,files.answer);
  assert.match(readFileSync(files.answer,'utf8'),/Irish/);
  assert.ok(helper.task.length > helper.taskPreview.length && helper.spend.cost && helper.ended.how === 'finished');

  const last = items('receipts').filter(item => item.role === 'answer').at(-1).exchange;
  assert.deepEqual(last.questions.map(q => q.options.filter(o => !o.chosen).length),[2,1,2]);
  assert.equal(last.questions[2].typed,'The language the customer ordered in');

  sim = seed(32);
  sim.send('guide','How does a customer send something back?','send');
  sim.tick(6000);
  const early = world().writing.get('guide');
  sim.tick(6000);
  const later = world().writing.get('guide');
  assert.ok(later.content[0].text.startsWith(early.content[0].text) && later.content[0].text.length > early.content[0].text.length);
  assert.equal(later.timestamp,early.timestamp);
  sim.tick(9000);
  assert.equal(world().writing.get('guide'),undefined);
  const guide = world().branches.get('guide').at(-1).message;
  assert.equal(guide.timestamp,early.timestamp);
  assert.match(guide.content[0].text,/First step[^]*Last step/);

  sim = seed(33);
  sim.send('ledger','/compact','send');
  assert.equal(row('ledger').activity.compaction.phase,'running');
  assert.throws(() => sim.send('ledger','Hello','steer'),/compacting/);
  sim.tick(5000);
  assert.deepEqual([row('ledger').activity.compaction.phase,row('ledger').contextUsage.tokens],['done',18000]);
  assert.equal(items('ledger').at(-1).role,'compaction');
  sim.send('ledger','/reload','send');
  assert.equal(row('ledger').status,'stopped');
  sim.tick(1600);
  assert.notEqual(row('ledger').interaction.instanceId,'inst-ledger');

  sim = seed(34);
  sim.tick(2000);
  sim.send('rates','Then check Norway.','followUp');
  const {returned} = sim.stop('rates');
  assert.equal(returned.text,'Then check Norway.');
  assert.equal(sim.offer('rates').token,returned.token);
  assert.throws(() => sim.takeBack('rates','other','me'),/no longer known/);
  assert.equal(sim.takeBack('rates',returned.token,'me').text,'Then check Norway.');
  assert.throws(() => sim.takeBack('rates',returned.token,'you'),/Already moved/);
  assert.equal(sim.offer('rates'),undefined);

  seed(35);
  const sent = world().branches.get('poster')[0];
  assert.equal(conversationPicture([sent],sent.id,1).type,'image/png');
}

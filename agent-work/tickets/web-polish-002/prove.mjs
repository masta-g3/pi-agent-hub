// Run with ./go A prove (no active A). The browser proof runs in a throwaway test page, never in a tester's page.
import assert from 'node:assert/strict';
import { people, flows } from './flows.mjs';
import { sample, summary } from './measure.mjs';
import { aim, replay } from './drive.mjs';
import { readConversation } from '../../../dist/src/core/conversation.js';

export async function prove(browser, seed, world) {
  for (let id = 1; id < flows.length; id++) {
    const sizes = Object.values(people).filter(p => p.slice(3).includes(id)).map(p => p[0]);
    assert.deepEqual(sizes, [390, 820, 1440]);
  }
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
  return JSON.stringify({calm, planted, assignments:'24 × 3', story:'passed'});
}

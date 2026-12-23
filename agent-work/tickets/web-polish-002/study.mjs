// ./go A study. Exercise only the disposable web-check page. Visual treatments below are stills, not implementations.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {promptLabel} from '../../../dist/src/core/prompt.js';

export async function study(f,seed) {
  const out='runs/study'; mkdirSync(out,{recursive:true});
  let p,sim;
  const findings=[];
  const inspect=(...args)=>{findings.push(args);writeFileSync(out+'/checks.json',JSON.stringify(findings,null,2));};
  const el=s=>p.locator(s).first();
  const settle=()=>p.waitForTimeout(220);
  const tap=async s=>{await el(s).click();await settle();};
  const shot=async(name,top,height,left=0,width=p.viewportSize().width)=>{
    const clip={x:left,y:top,width,height};
    await p.screenshot({path:`${out}/${name}.png`,clip,caret:'hide'});
  };
  async function visit(hash,width=390,prepare) {
    await p?.close(); sim=seed(3);
    prepare?.(f.world());
    p=await f.browser.newPage({viewport:{width,height:width===390?844:width===820?1024:900},hasTouch:width<900});
    p.setDefaultTimeout(3200);
    await p.route('**/*',route=>new URL(route.request().url()).origin===f.base?route.continue():route.abort());
    await p.goto(f.base+'/#/'+hash);await f.hubFonts(p);await el('.conn.on').waitFor({state:'attached'});await settle();
  }
  const hash=()=>p.evaluate(()=>location.hash);
  const actual=()=>p.evaluate(()=>document.querySelector('#app .band-name')?.innerText);
  const reply=async()=>{await el('#app textarea').fill('Please check the release.');await tap('#app .send');};
  // Direct links vs browser history. No visit goes to a real session or an external site.
  await visit('s/q1');await tap('.back');assert.equal(await hash(),'#/');
  await visit('s/fork/a/reviewer',820,()=>sim.tick(2000));
  assert.match(await el('#app').innerText(),/Conversation not available/i);
  await visit('s/fork/a/reviewer',820,w=>{sim.tick(2000);w.bridges.set('reviewer','test-instance');f.say('reviewer','assistant','Workspace checks complete.');});
  assert.match(await el('#app').innerText(),/Workspace checks complete/);
  assert.equal(await el('#app').locator('textarea').count(),0);
  inspect('deep link app Back to Inbox; child unavailable without bridge; live child read only');
  await visit('',1440);
  await tap('#side [href="#/preview/fork"]');await tap('.message-key');
  const search=p.locator('button[aria-label=Search]:visible');assert.equal(await search.count(),2);
  await tap('#side .find');await el('.pal-input').fill('badge');await p.keyboard.press('Enter');await settle();
  assert.equal(await hash(),'#/preview/badge');await p.goBack();await settle();
  assert.equal(await actual(),'Chat layout');inspect('Back after palette selection',await hash(),await actual());
  await visit('s/q1');await tap('#app .find');await el('.pal-input').fill('backup');await settle();
  await shot('search',0,235);
  const filter=await el('.pal-list').innerText();assert.match(filter,/Search for/);assert.doesNotMatch(filter,/restore from backups/);
  await p.keyboard.press('Enter');await settle();assert.match(await el('.palette').innerText(),/backup/i);
  await visit('s/q1');await tap('#app .find');await tap('.pal-item:has-text("Jump to turn")');
  await el('.pal-input').fill('backup');await settle();
  assert.match(await el('.pal-list').innerText(),/restore from backups/);
  await p.evaluate(()=>{document.querySelector('.pal-head').textContent='Your prompts in Docs refresh';const item=document.querySelector('.pal-item:last-of-type');item.querySelector('.pal-label').textContent='Filter sessions by “backup”';});
  await shot('searchMock',0,235);
  // Answer succeeds while a new session snapshot has landed but the old interaction is still on screen.
  for (const route of ['s/lps','preview/lps','']) {
    await visit(route,1440,w=>{if(!route)w.sessions=w.sessions.filter(s=>!['layout','calc'].includes(s.id));});
    for (let i=0;i<3;i++) {await el('#app .qform input[type=radio]').check(); if(i<2) await tap('#app .q-send .form-key');}
    // A slow bridge read keeps the last detail in memory long enough to see the intermediate state reliably.
    f.world().readDelayMs=350;
    await p.evaluate(()=>{
      window.transitions=[];
      const snap=()=>{const key=['.band-name','.q-pos','.q-count','.receipt'].map(s=>document.querySelector('#app '+s)?.innerText).join('|');if(window.transitions.at(-1)!==key)window.transitions.push(key);};
      snap();new MutationObserver(snap).observe(document.querySelector('#app'),{subtree:true,childList:true,characterData:true});
    });
    await tap('#app .q-send .form-key');await p.waitForTimeout(500);
    const trace=await p.evaluate(()=>window.transitions);
    inspect('answer',route||'pane',trace,await actual());
    assert.equal(f.world().calls.filter(c=>c.startsWith('answer:')).length,1);
    // This is the pre-fix baseline, not the expected outcome once group C ships.
    assert.equal(await actual(),'Orchestrator Count Badge');
    assert.equal(trace.some(line=>line.includes('|0 answered|Accepted')),route==='s/lps',JSON.stringify(trace));
  }
  await visit('s/lps',1440);
  await p.evaluate(()=>{
    const note=document.createElement('p');note.className='receipt accepted';note.textContent='3 answers accepted';document.querySelector('.qform').replaceWith(note);
  });
  await shot('answerMock',0,185,545,800);
  for (const route of ['s/map','preview/map','s/q1']) {
    await visit(route);await reply();inspect('reply',route,await hash(),await actual());
    assert.equal(await hash(),route==='s/q1'?'#/s/q1':'#/preview/layout');
  }
  await visit('preview/map');await tap('.details-key');inspect('sparse preview',await el('.preview-details').innerText());
  await shot('details',0,355);await tap('#app .read-key');assert.equal(await actual(),'Chat layout');
  await visit('s/layout');await p.locator('#app .qform input[type=radio]').last().check();await settle();
  await shot('soloStart',0,259);await tap('.dock-form .form-key');await shot('solo',0,259);
  await visit('s/layout');await p.evaluate(()=>{const question=document.querySelector('.block');const note=document.createElement('p');note.className='receipt accepted';note.textContent='Answer accepted · Bubbles';question.replaceWith(note);});await shot('soloMock',0,259);
  await visit('s/fork',390,()=>sim.tick(2200));await shot('actions',0,122);
  await p.evaluate(()=>{
    const btn=document.createElement('button');btn.className='btn all-actions';btn.textContent='Actions';document.querySelector('.band-id').after(btn);
    const sub=document.querySelector('.ro-sub');sub.style.display='inline-flex';sub.textContent='Helpers 2';
    document.querySelector('.ro-pos')?.remove();document.querySelector('.ro-model').style.fontSize='12px';
  });await shot('actionsMock',0,122);
  await visit('s/fork',820,()=>sim.tick(18000));await tap('.ro-summary');
  inspect('completed helper affordances',await el('.card-body').innerText(),await p.locator('.ro-sub:visible').count());
  await visit('s/q1');await tap('.band-id');assert.match(await el('dialog').innerText(),/Archive/);await tap('button:has-text("All actions")');
  assert.match(await el('.pal-list').innerText(),/Rename/);
  await visit('');await shot('tabs',0,111);await p.evaluate(()=>{
    const tab=document.querySelector('.tabs').lastElementChild;const board=tab.cloneNode(true);board.textContent='Board';tab.before(board);
  });await shot('tabsMock',0,111);
  for(const width of [390,820,1440]) {
    await visit('board',width);
    inspect('Board',width,await p.locator('.lane-head:visible').allInnerTexts());
    if(width===820){await shot('lane',0,275);await p.evaluate(()=>{for(const label of document.querySelectorAll('.lane-title.has-short')) {label.previousElementSibling.remove();label.style.display='inline';}});await shot('laneMock',0,275);}
  }
  await visit('s/q1');await p.keyboard.press('A');await settle();await tap('.pal-item:has-text("Done")');
  await tap('.undo-key');assert.match(await el('#app .receipt').innerText(),/Undone/);await shot('undo',622,178);
  await p.evaluate(()=>document.querySelector('#app .receipt').textContent='Restored to Active');await shot('undoMock',622,178);
  // Read a paragraph above the live edge. Compare a word's y with the viewport left by the two sticky controls.
  for(const width of [390,820,1440]) {
    await visit('s/q1',width);const v=p.viewportSize();
    await p.mouse.move(v.width*.67,v.height*.5);await p.mouse.wheel(0,-Math.round(v.height*.65));await settle();
    const measure=()=>p.evaluate(()=>{
      const top=document.querySelector('.chat-band').getBoundingClientRect().bottom,bottom=document.querySelector('.dock').getBoundingClientRect().top;
      const blocks=[...document.querySelectorAll('.turn-body.md > *')].map(e=>[e.textContent.slice(0,24),Math.round(e.getBoundingClientRect().top)]);
      return {top,bottom,visible:blocks.filter(([,y])=>y>=top&&y<bottom),verification:blocks.find(([s])=>s==='Verification')?.[1]};
    });
    const before=await measure();await p.setViewportSize({width:v.height,height:v.width});await settle();const after=await measure();inspect('rotate',width,before,after);
    if(width===390){await shot('rotate',0,390);await p.evaluate(()=>{const heading=[...document.querySelectorAll('h3')].find(h=>h.textContent==='Verification');window.scrollBy(0,heading.getBoundingClientRect().top-document.querySelector('.chat-band').getBoundingClientRect().bottom-8);});await settle();await shot('rotateMock',0,390);}
  }
  // Preview with an actual fixture prompt, a current tool, and a ticket. Keep the preview off the conversation route.
  const prompt='Add guest checkout. Validate the address before payment, and keep the cart if payment fails.';
  await visit('preview/panel',390,w=>{w.sessions=f.README_FLEET();w.busy.add('panel');f.say('panel','user',prompt);});
  assert.doesNotMatch(await el('.preview-body').innerText(),/Validate the address before payment,/);
  inspect('ticket preview',await el('.preview-body').innerText(),f.world().reads.length);await shot('prompt',0,508);
  await p.evaluate(label=>{const p=document.createElement('p');p.className='preview-copy';p.style.marginBlock='4px';p.style.fontSize='14px';p.style.lineHeight='1.45';const who=document.createElement('span');who.className='muted';who.textContent='You  ';p.append(who,label);document.querySelector('.preview-body .preview-copy').after(p);},promptLabel(prompt));await shot('promptMock',0,508);
  await visit('preview/fork',390,()=>sim.tick(5200));
  await shot('recent',0,430);
  await p.evaluate(()=>{
    const calls=document.querySelector('.preview-log .card-log');
    const now=document.querySelector('.preview-summary .card-field');
    const block=now.cloneNode(true);block.querySelector('.card-label').textContent='Recent';
    const list=calls.cloneNode(true);[...list.children].slice(3).forEach(row=>row.remove());
    block.querySelector('.card-value').replaceChildren(list);now.after(block);
    document.querySelector('.preview-log').remove();
  });
  await shot('recentMock',0,430);
  await visit('',1440);await tap('#side [href="#/preview/fork"]');await tap('.message-key');await shot('fork',0,320,470,940);
  await tap('#side [href="#/preview/badge"]');await shot('badge',0,320,470,940);await p.goBack();await settle();assert.equal(await actual(),'Chat layout');await shot('back',0,320,470,940);
  await visit('s/q1',1440);await p.mouse.wheel(0,-570);await settle();await tap('.side-toggle');inspect('sidebar hidden',await hash(),await el('.band-name').innerText());
  await p.close();
  return JSON.stringify(findings);
}

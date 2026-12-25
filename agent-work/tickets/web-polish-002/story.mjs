import {randomUUID} from 'node:crypto';
import {shopFleet,NEW_SESSION,SCRIPTS} from './shop.mjs';

const report = `## Migration rehearsal

We copied a snapshot into a fresh database without touching production. **Priya signs off** after the morning reconciliation. The old store stays available until Friday.

### Baseline

The dry run covered all regions, including stores that do not issue refunds. Every receipt retained its original timezone. We compared daily counts before comparing amounts because a duplicate and a missing receipt can cancel each other out.

### Import order

Load merchants first. Next, load purchases, then linked refunds. Pause the exporter while the checkpoint changes hands. The importer can retry any completed batch without changing the result.

### Verification

| Region | Receipts | Duplicates |
|---|---:|---:|
| North | 16,920 | 0 |
| Central | 25,311 | 0 |
| South | 8,404 | 0 |

A second pass checked totals by currency. Three shops were using an older tax code. Their historical receipts must not be recalculated at today's rate.

### Rollback

**Roll back if the receipt counts differ by even one.** A slow dashboard alone is not a reason to roll back. Pause writes first. Restore the old checkpoint and reconcile the pending queue before reopening the storefront.

### Cutover window

Keep the store in read-only mode for two minutes, from 07:00 to 07:02 UTC. The copy itself takes forty seconds. That leaves enough time for a second comparison before writes resume.

### After launch

1. Send the daily reconciliation to Finance.
2. Confirm the first refund reaches the warehouse.
3. Check the retry queue after the morning rush.
4. Keep the backup until the Friday review.

All rehearsal checks passed. No production changes were made.`;

const parity = [
  [0, 'I’ll compare the terminal and web paths, then run the checks.', ['read','src/web/server.ts']],
  [200, '', ['read','src/app/fork.ts'], ['read','src/core/session.ts']],
  [400, '', ['bash','git diff --stat']],
  [1200, 'Both paths choose the same branch. I’m checking whether they also keep the working directory.', ['bash','npm run typecheck']],
  [4000, '', ['read','test/fork.ts'], ['read','test/web.ts']],
  [5200, 'The single-repository case passes. A multi-repository session is different: the shell starts inside a workspace, while the agent needs the primary repository. I’ll run both variants with and without a worktree.\n\nI’ll also compare the child process environment and the directory recorded on resume.', ['bash','npm run test:fork']],
  [8400, 'The paths match.', ['read','src/app/restart.ts']],
  [8600, '', ['read','src/app/start.ts']],
  [8800, '', ['bash','git status --short']],
  [9600, 'Next I’ll check the browser entry point and compare the recorded branch against the terminal trace.', ['bash','npm run test:web']],
  [13800, 'The browser check passed. I’ll cross-check the two traces before I report back.', ['bash','diff terminal.trace web.trace']],
  [15600, '', ['read','reports/parity.md']],
];
const steps = [[0,'I’ll check the current version first.', ['read','README.md']], [600,'', ['read','package.json'], ['read','CHANGELOG.md']], [1600,'I’ll verify the build and the release notes together.', ['bash','npm run build']]];
// A script is work on the clock: its steps, and when it ends. `writes` is an answer that grows under its reader.
const PARITY = {steps:parity,end:18000,parity:true}, SHORT = {steps,end:4200};

// Time is a count of active 200 ms ticks. Host time only dates real messages and heartbeats.
export function story(f, goal, theme) {
  const {REQUEST_FLEET, BOARD_FLEET, FLOW, QUESTION, FORMAT, POLICY, session, attention, say, work, change, reset, markInteracted} = f;
  const fleet = REQUEST_FLEET();
  const [spec,,,,slow] = BOARD_FLEET();
  const now = Date.now();
  const model = {provider:'anthropic',id:'claude-opus-4-5',thinking:'high'};
  const ask = (id,title,q,minutes) => session(id,{title,group:'ui',model,status:'waiting',lastActivityAt:now-minutes*60000,
    ...attention('question','r-'+id,q.params.questions[0].question)});
  fleet.push(ask('layout','Chat layout',QUESTION,1),ask('calc','Calc report',FORMAT,3),
    session('winter',{title:'Winter import',group:'plaza',bucket:'archived',bucketChangedAt:now-86400000}),spec,slow);
  for (const s of fleet) {
    s.cwd = '/src/'+s.group;
    s.model = model;
    if (s.id === 'fork') s.workflow = FLOW(1);
    if (s.id === 'badge') s.workflow = FLOW(2);
  }
  reset(fleet);
  const w = f.world();
  // Choose folder: each folder's sub-folders; `*` marks a Git repository.
  w.tree = {'/':['Users'],'/Users':['me'],'/Users/me':['Code','Documents','Downloads'],'/Users/me/Documents':['Launch'],'/Users/me/Downloads':[],'/Users/me/Documents/Launch':[],
    '/Users/me/Code':['calculator*','release-notes*','sketches'],'/Users/me/Code/sketches':[],
    '/Users/me/Code/calculator':Object.assign(['src'],{repo:true}),'/Users/me/Code/calculator/src':[],'/Users/me/Code/release-notes':Object.assign([],{repo:true})};
  Object.assign(w,{theme,usage:f.USAGE_DATA(),undoable:true,imageInput:true,saved:f.savedTheme});
  if (goal > 24) w.newOptions = NEW_SESSION;
  const row = id => w.sessions.find(s => s.id === id);
  const patch = (id, data) => { w.sessions = w.sessions.map(s => s.id === id ? {...s,...data} : s); };
  const message = (id,text,at) => { w.said.set(id,text); return say(id,'assistant',text,at); };
  const question = (id,q) => {
    w.pending.set(id,[q]);
    const call = work(id,'',[['ask_user_question',q.params]]);
    call.message.content[0].id = q.toolCallId;
    patch(id,{status:'waiting',...attention('question','r-'+id,q.params.questions[0].question),activity:undefined});
    w.busy.delete(id);
  };
  // Pi records the answer as the tool's result, which the page shows as the reader's choice (role "answer").
  const settled = (id,toolCallId,q,answers,at=Date.now()) => {
    const details = {cancelled:false,answers:answers.map((a,i) => { const index = a.questionIndex ?? i; return {questionIndex:index,question:q[index].question,kind:a.kind,
      answer:a.kind==='option' ? q[index].options[a.optionIndex].label : a.kind==='custom' ? a.text : null,
      ...(a.kind==='multi' ? {selected:a.optionIndices.map(i => q[index].options[i].label)} : {}),...(a.notes ? {notes:a.notes} : {})}; })};
    const branch = w.branches.get(id) ?? [];
    branch.push({type:'message',id:`m${w.next += 1}`,timestamp:new Date(at).toISOString(),
      message:{role:'toolResult',toolCallId,toolName:'ask_user_question',content:[{type:'text',text:'answered'}],details,isError:false}});
    w.branches.set(id,branch);
  };
  for (const [id,q] of [['lps',POLICY],['calc',FORMAT],['layout',QUESTION]]) question(id,q);
  for (const id of ['badge','dqr','map']) message(id,row(id).context.attention.text, row(id).lastActivityAt);
  message('winter','February was excluded because the bank file was incomplete.',now-86400000);
  for (const [i,[prompt,reply]] of [
    ['What changed in the store?','We now keep the receipt timezone.'],
    ['How are refunds matched?','Each refund links back to its original purchase.'],
    ['Can we restore from backups?','Yes. The last restore rehearsal took 40 seconds.'],
    ['Who owns the cutover?','Operations owns it, with Finance on call.'],
    ['Write the migration report.',report],
  ].entries()) {
    say('q1','user',prompt,now-(12-i*2)*60000);
    message('q1',reply,now-(11-i*2)*60000);
  }
  if (goal > 24) shopFleet(f,f.files,{model,message,settled});
  const runs = new Map(), activeCalls = new Map();
  // A compaction or reload under way; the text so far of an answer; and what the last halt left in Pi's editor.
  const pauses = new Map(), writing = new Map(), returned = new Map(), taken = new Map();
  const completed = id => [ ...(activeCalls.get(id) ?? []).toReversed(), ...(row(id).activity?.recent ?? []) ].slice(0,6);
  let clock = 0, serial = 0;
  const events = [];
  const log = (...event) => events.push([clock,...event]);
  const tools = (id, note, ...calls) => {
    work(id,note,calls.map(([tool,detail]) => [tool, tool === 'bash' ? {command:detail} : {path:'/repo/'+detail}]));
    const prior = row(id).activity;
    const actions = calls.map(([tool,detail]) => ({tool,detail,at:Date.now()}));
    patch(id,{activity:{calls:(prior?.calls ?? 0)+calls.length,current:actions.at(-1),recent:completed(id)}});
    activeCalls.set(id,actions);
    if (note) w.said.set(id,note);
    log(id,'work',note,calls);
  };
  // Pi records a message with the pictures sent in it.
  const said = (id,text,images=[]) => say(id,'user',text).message.content.push(...images.map(image => ({type:'image',...image})));
  const start = (id, prompt, script=SHORT, result, images=[]) => {
    if (prompt) said(id,prompt,images);
    w.said.delete(id);
    w.busy.add(id);
    const use = row(id).contextUsage;
    patch(id,{status:'running',context:undefined,activity:undefined,lastActivityAt:Date.now(),...(use?.afterCompaction ? {contextUsage:{tokens:use.tokens+3000,window:use.window}} : {})});
    runs.set(id,{since:clock,script,result,queue:[],prompt});
    tools(id,...script.steps[0].slice(1));
  };
  const retire = (id,status) => {
    runs.delete(id); w.busy.delete(id);
    patch(id,{status,activity:{calls:row(id).activity?.calls,recent:completed(id)},lastActivityAt:Date.now()});
    activeCalls.delete(id);
    for (const kid of w.sessions.filter(s => s.parentId === id)) patch(kid.id,{status:'idle',activity:undefined,resultSummary:'Checks complete.'});
  };
  const finish = (id,run) => {
    retire(id,'waiting');
    const live = writing.get(id);
    const reply = live?.content[0].text ?? run.result ?? run.script.reply ?? (run.script.parity ? `**Parity confirmed.** Both paths keep the branch and primary repository. Types and web checks passed.${run.steer ? ' I included your change: '+run.steer : ''}` :
      /checklist/i.test(run.prompt) ? 'Release checklist:\n\n- Build the release.\n- Check the migration.\n- Confirm the rollback plan with Priya.' : `Build passed. No errors found while checking “${run.prompt}”.`);
    const entry = message(id,reply);
    if (live) { entry.message.timestamp = live.timestamp; writing.delete(id); }
    if (run.script.parity) patch(id,attention('ready','r-parity','Terminal and web agree. Ready for review.'));
    log(id,'finished',reply);
    if (run.queue.length) {
      const next = run.queue.shift();
      start(id,next.text,SHORT,undefined,next.images); runs.get(id).queue = run.queue;
    }
  };
  start('fork','Check terminal and web parity for forks.',PARITY);
  if (goal > 24) start('rates','Check our shipping prices against the carrier’s new list.',SCRIPTS.rates);
  for (const id of ['slow','spec']) { w.busy.add(id); tools(id,'',['read','src/index.ts']); }
  function tick(ms) {
    assertTicks(ms);
    for (let i=0;i<ms;i+=200) {
      clock += 200;
      const count = events.length;
      if (clock === 2200) tools('spec','Preparing the spec.',['bash','npm run lint']);
      if (clock === 6400) { retire('spec','error'); patch('spec',{error:'The build worker disconnected.'}); log('spec','failed'); }
      if (clock === 10400) {
        question('slow',{toolCallId:'call-slow',params:{questions:[{header:'Counter',question:'Count retries separately?',options:[{label:'Yes',description:''},{label:'No',description:''}]}]}});
        log('slow','asked');
      }
      for (const s of w.sessions) if (s.status === 'starting' && clock >= s.readyAt) {
        const {status,readyAt,...rest} = s; w.sessions = w.sessions.map(r => r.id === s.id ? {...rest,status:'idle',piSessionId:`pi-${s.id}`,interaction:{version:1,instanceId:`inst-${s.id}`},lastActivityAt:Date.now()} : r); log(s.id,'started');
      }
      for (const [id,pause] of [...pauses]) if (clock-pause.since === (pause.reload ? 1600 : 5000)) {
        pauses.delete(id); w.busy.delete(id);
        if (pause.reload) patch(id,{status:'idle',interaction:{version:1,instanceId:`inst-${id}-${clock}`}});
        else {
          const {window=200000,tokens=48000} = row(id).contextUsage ?? {};
          const after = Math.round(tokens*0.12/1000)*1000;
          w.branches.get(id)?.push({type:'compaction',id:`k${w.next += 1}`,timestamp:new Date().toISOString(),tokensBefore:tokens});
          patch(id,{status:'idle',contextUsage:{tokens:after,window,afterCompaction:true},activity:{compaction:{phase:'done',at:Date.now(),before:tokens,after}}});
        }
        log(id,pause.reload ? 'reloaded' : 'compacted');
      }
      for (const [id,run] of [...runs]) {
        const age = clock-run.since;
        if (run.script.parity && age === 1800) {
          for (const [agentName,taskPreview] of [['scout','Compare the branch paths'],['reviewer','Check the workspace tests']]) {
            w.sessions.push(session(agentName,{kind:'subagent',agentName,parentId:id,status:'running',taskPreview,piSessionId:undefined,interaction:undefined}));
            log(id,'child',agentName);
          }
        }
        const step = run.script.steps.find(([at]) => at === age);
        if (step) tools(id,...step.slice(1));
        const {writes,end} = run.script;
        if (writes && age >= writes.from) {
          const part = Math.min(1,(age-writes.from)/(end-writes.from-400));
          writing.set(id,{role:'assistant',timestamp:writing.get(id)?.timestamp ?? Date.now(),content:[{type:'text',text:writes.text.slice(0,Math.ceil(writes.text.length*part))}]});
        }
        if (age === end) finish(id,run);
      }
      if (events.length !== count) f.publish();
    }
  }
  return {
    events,tick,
    state:() => ({goal,clock, rows:w.sessions.map(({id,status,title,bucket,model,activity,dismissedRequestId}) => [id,status,title,bucket,model?.id,activity?.calls,dismissedRequestId]), pending:[...w.pending.keys()], busy:[...w.busy], opens:w.opens, calls:w.calls, theme:w.saved?.setting}),
    writing:id => writing.get(id),
    touch(id) { change(() => patch(id,markInteracted(row(id)))); },
    send(id,text,delivery,images) {
      const run = runs.get(id);
      const command = /^\/(compact|reload)$/.exec(text.trim())?.[1];
      if (pauses.has(id)) throw Error('Pi is compacting; send this again when it finishes');
      if (command) {
        if (w.busy.has(id)) throw Error(`/${command} runs only while Pi is idle`);
        const reload = command === 'reload';
        pauses.set(id,{since:clock,reload});
        if (!reload) w.busy.add(id);
        patch(id,reload ? {status:'stopped',interaction:undefined} : {status:'running',activity:{compaction:{phase:'running',at:Date.now()}}});
        log(id,command); f.publish();
        return;
      }
      log(id,delivery,text,images?.length);
      if (delivery === 'followUp' && run) run.queue.push({text,images});
      else if (delivery === 'steer' && run) { said(id,text,images); run.steer = text; tools(id,'I’ll adjust the check now.',['read','test/platforms.ts']); }
      else start(id,text,id === 'guide' && !images?.length ? SCRIPTS.guide : SHORT,images?.length ? 'Alt text: A blue circle above a green hillside.' : undefined, images);
      f.publish();
    },
    // As the bridge answers: messages still waiting go to Pi's editor, without their pictures.
    stop(id) {
      if (!w.busy.has(id) || pauses.has(id)) throw Error('Pi is not working');
      const queue = runs.get(id)?.queue ?? [];
      const live = writing.get(id);
      retire(id,'idle'); writing.delete(id);
      const entry = message(id,live?.content[0].text || 'Stopped at your request.');
      if (live) entry.message.timestamp = live.timestamp;
      log(id,'stopped',queue.length); f.publish();
      if (!queue.length) return {accepted:true};
      const images = queue.reduce((sum,item) => sum+(item.images?.length ?? 0),0);
      const back = {token:randomUUID(),text:queue.map(item => item.text).join('\n\n'),...(images ? {images} : {})};
      returned.set(id,back);
      return {accepted:true,returned:back};
    },
    offer(id) { const back = returned.get(id); return back && {token:back.token,movable:true,...(back.images ? {images:back.images} : {})}; },
    takeBack(id,token,claim) {
      const given = taken.get(token);
      if (given && given.claim !== claim) throw Error('Already moved to another reply box');
      if (!given && returned.get(id)?.token !== token) throw Error("These messages are no longer known; check Pi's editor");
      const {text} = given ?? returned.get(id);
      taken.set(token,{claim,text}); returned.delete(id); log(id,'took back',text);
      return {accepted:true,text};
    },
    answer(id,toolCallId,answers) {
      const q = w.pending.get(id)?.find(item => item.toolCallId === toolCallId)?.params.questions;
      if (q && answers) settled(id,toolCallId,q,answers);
      w.pending.delete(id); start(id,null,SHORT,'I applied your choices and finished the update.'); log(id,'answered'); f.publish();
    },
    model(id,choice) { change(() => patch(id,{model:{provider:choice.provider,id:choice.model,thinking:choice.thinking}})); },
    create({cwd,group,additionalCwds=[],workspaceInstructions,worktree}) {
      const id = `fresh${++serial}`;
      const all = [cwd,...additionalCwds], name = path => path.split('/').at(-1);
      let made = {cwd,...(additionalCwds.length ? {additionalCwds,workspaceInstructions} : {})};
      if (worktree) {
        const {repos=['/src/alpha','/src/beta'],favorites=[]} = w.newOptions ?? {};
        const known = new Set([...repos,...favorites.flatMap(favorite => favorite.cwds)]);
        for (const path of all) {
          if (!known.has(path) && !w.tree[path]?.repo) throw Error(`Project path is not a Git repository: ${path}`);
          if (worktree.branch === 'main') throw Error(`Branch already exists in ${path}: main`);
        }
        const worktrees = all.map((path,i) => ({path:`/Users/me/.pi/agent/pi-agent-hub/worktrees/${name(path)}/${id}`,repoRoot:path,branch:worktree.branch,baseBranch:'main',role:i ? 'additional' : 'primary'}));
        const [primary,...rest] = worktrees.map(item => item.path);
        made = {...made,cwd:primary,...(rest.length ? {additionalCwds:rest} : {}),worktrees,worktreePath:primary,worktreeRepoRoot:cwd,worktreeBranch:worktree.branch,worktreeBaseBranch:'main',worktreeOwnedByHub:true};
      }
      change(() => w.sessions = [...w.sessions,session(id,{...made,group,title:'New · '+name(cwd),unopened:true,status:'starting',readyAt:clock+800,piSessionId:undefined,interaction:undefined})]);
      return id;
    },
  };
}
function assertTicks(ms) { if (ms % 200 !== 0) throw Error('Use whole story ticks'); }

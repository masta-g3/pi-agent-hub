import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dashboardEnv } from "../src/app/dashboard.js";
import { readFile, readdir } from "node:fs/promises";
import { visibleWidth } from "@earendil-works/pi-tui";
import { ascii, nerd, unicode } from "../src/tui/glyphs.js";

const fixture = `
import assert from 'node:assert/strict';
import { visibleWidth } from '@earendil-works/pi-tui';
import { buildRenderModel } from './dist/src/tui/render-model.js';
import { renderSessions, renderForm, truncate, renderCursorValue } from './dist/src/tui/layout.js';
import { buildDashboardCommands, selectWorkspaceCommands } from './dist/src/tui/dashboard-commands.js';
import { darkTheme, stripAnsi, styleToken, styleBgToken, effectiveDashboardTheme } from './dist/src/tui/theme.js';
import { SessionsController } from './dist/src/app/controller.js';
import { SessionsView } from './dist/src/tui/sessions-view.js';
import { ConversationReader, renderConversationPane, renderMarkdown } from './dist/src/tui/conversation.js';
import { createQuestionDialog, renderQuestionPanel } from './dist/src/tui/question-dialog.js';
import { glyphs, ascii, worktreeGlyph } from './dist/src/tui/glyphs.js';
const steps = [{id:'plan', short:'PL'}, {id:'execute',short:'EX'}, {id:'review',short:'RV'}];
const sessions = ['running','waiting','idle','error','stopped'].map((status,i) => ({
  id:'s'+i, title:'A long readable session title '.repeat(4), cwd:'/tmp/repo', group:'work',
  tmuxSession:'hub-'+i, status, createdAt:1, updatedAt:1,
  worktreePath:'/tmp/worktree', worktreeBranch:'feature',
  workflow:{version:1,source:'test',steps,activeIndex:1,updatedAt:1},
  ...(i === 1 ? {context:{version:1,updatedAt:1,attention:{kind:'ready',text:'Please review',requestId:'r1'}}} : {})
}));
sessions.push({...sessions[0],id:'child',kind:'subagent',parentId:'s0',agentName:'tester', taskPreview:'Verify behavior'});
const commands = buildDashboardCommands({sessions, selectedId:'s0',capabilities:{openSession:true,restart:true}});
const frames = [];
for (const width of [80,160]) for (const grouping of ['project','stage']) for (const height of [16,40]) {
 const frame = renderSessions(buildRenderModel({sessions,selectedId:'s0',width,height,grouping,now:1000,
   expandedProjectParentIds:new Set(['s0']),expandedBoardParentIds:new Set(['s0']),

   workspaceCommands:selectWorkspaceCommands(sessions[0],commands,4), workspaceEvidenceVisible:true}),darkTheme);
 assert.equal(frame.lines.length,height);
 for (const line of frame.lines) assert.equal(visibleWidth(line),width,JSON.stringify(line));
 frames.push(...frame.lines);
}
frames.push(...renderForm({title:'Create session',fields:[{key:'name',label:'Name',value:'example',frame:'input'}],focus:'name',footer:'Enter Create'},80,darkTheme));
for (const width of [80,160]) {
  const view = new SessionsView(new SessionsController({version:1,sessions}),()=>{}, {
    terminalRows:()=>40, newFormContext:()=>({cwd:'/tmp/repo'}), createSession:()=>{}
  },darkTheme);
  for (const key of ['?', ':', 'n']) {
    view.render(width); view.handleInput(key);
    const lines = view.render(width);
    assert.ok(lines.every(line=>visibleWidth(line)<=width));
    frames.push(...lines); view.handleInput('\\x1b');
  }
  const reader = new ConversationReader();
  reader.accept({branchId:'branch',revision:'1',items:[{id:'m1',role:'assistant',text:'# Hello\\n\\nA message.'}]});
  frames.push(...renderConversationPane({width,height:12,title:'CONVERSATION',transcript:reader.render(width,6,darkTheme),
    transcriptHeight:6,status:'Fleet focused',actions:[{id:'open',label:'Open in Pi'}],focusedAction:'open'},darkTheme).lines);
  const question = createQuestionDialog({managedId:'s0',piSessionId:'pi-s0',instanceId:'i'},'Choose',
    {toolCallId:'call',params:{questions:[{header:'Choice',question:'Which option?',multiSelect:true,options:[{label:'First',description:'A choice'}]}]}});
  question.selected.add(0);
  frames.push(...renderQuestionPanel(question,width,darkTheme).body);
}
for (const width of [120,80,60,30]) {
 const selected = sessions[1];
 const commands = buildDashboardCommands({sessions,selectedId:selected.id,capabilities:{openSession:true}});
 const question = createQuestionDialog({managedId:selected.id,piSessionId:'pi',instanceId:'i'},selected.title,
  {toolCallId:'call',params:{questions:[{header:'Scope',question:'Which option?',options:[{label:'First (Recommended)',description:'Full wrapped description '.repeat(8)},{label:'Other',description:''}]}]}});
 const panel = renderQuestionPanel(question,width,darkTheme);
 const framed = renderSessions(buildRenderModel({sessions,selectedId:selected.id,width,height:40,guidanceHidden:true,
  workspaceCommands:selectWorkspaceCommands(selected,commands,3),cardPanel:panel}),darkTheme);
 assert.ok(framed.lines.every(line=>visibleWidth(line)===width));
 assert.ok(framed.lines.some(line=>stripAnsi(line).startsWith(glyphs.selected+' ')), 'the selected card carries its stripe');
 assert.ok(framed.lines.every(line=>!stripAnsi(line).includes(glyphs.topLeft+glyphs.horizontal)), 'the dashboard draws no frames');
 if (!process.env.NO_COLOR) {
   // Header and footer bands share this tone, so only body rows count.
   const fills = framed.lines.slice(1, -1).filter(line=>line.includes('48;2;26;27;38m'));
   assert.ok(fills.length>1, 'cursor fills the wrapped description');
 }
 frames.push(...framed.lines);
}
`;

const stepperCard = `
  const nodes = [{label:'Types',state:'done',progress:{completed:4,total:4}},{label:'Render',state:'active',progress:{completed:3,total:7}},{label:'Docs',state:'pending'},{label:'accept',state:'pending',gate:true,progress:{completed:0,total:5}}];
  const list = {label:'TASKS',items:[{state:'done',text:'One'},{state:'active',text:'Two'},{state:'pending',text:'Three'}],before:0,after:0,progress:{completed:1,total:3}};
  const stepped = {...sessions[0],id:'stepped',title:'Stepped',workflow:{...sessions[0].workflow,steps:[{id:'plan',short:'PL',label:'Plan'},{id:'execute',short:'EX',label:'Execute'}],lens:{stages:nodes,pass:2,list}}};
  console.log(JSON.stringify(renderSessions(buildRenderModel({sessions:[stepped],selectedId:'stepped',width:120,height:20,now:1000}),darkTheme).lines.map(stripAnsi).map(line => line.split('│').pop()).filter(line => /EXECUTE|TASKS/.test(line)).map(line => line.trim())));`;

test("the stepper and the list head keep their text without color", () => {
  const colored = run(stepperCard, {});
  assert.deepEqual(JSON.parse(colored), ["EXECUTE  ✓ Types  ◉ Render 3/7 pass 2  · Docs  ◇ accept 0/5", "TASKS    ▰▰▱ 1/3"]);
  assert.equal(run(stepperCard, { NO_COLOR: "1" }), colored);
});

function run(source: string, env: NodeJS.ProcessEnv): string {
  return execFileSync(process.execPath, ["--input-type=module", "-e", fixture + source], {
    cwd: process.cwd(), env: { ...process.env, NO_COLOR: "", PI_AGENT_HUB_GLYPHS: "", ...env }, encoding: "utf8",
  });
}

test("NO_COLOR removes theme colors and keeps a reverse selected marker", () => {
  run(`
    assert.ok(frames.every(line => !/\\x1b\\[(?:[349][0-7]|[34]8[;:])/.test(line)));
    assert.ok(frames.some(line => line.includes('\\x1b[7m▌\\x1b[27m')));
    // Request labels read as plain words; keycaps become bold words without padding or background.
    assert.ok(frames.some(line => line.includes('READY')));
    assert.ok(frames.some(line => line.includes('\\x1b[1m]\\x1b[22m')));
    assert.equal(styleToken(darkTheme,'accent','hello'),'hello');
    assert.equal(styleBgToken(darkTheme,'selectedBg','hello'),'hello');
    const catalog = {options:[{name:'light',theme:{...darkTheme,accent:'#abcdef'}}],diagnostics:[]};
    const preference = {syncPi:false,theme:'light'};
    const colored = await effectiveDashboardTheme(catalog,preference,'light',{NO_COLOR:''});
    const plain = await effectiveDashboardTheme(catalog,preference,'light',{NO_COLOR:'1'});
    assert.equal(plain.name,'light');
    assert.deepEqual(plain,colored);
  `, { NO_COLOR: "1" });
});

for (const env of [{ NO_COLOR: "1" }, { PI_AGENT_HUB_GLYPHS: "ascii" }, { PI_AGENT_HUB_GLYPHS: "nerd" }, {}]) test(`a keyless card action keeps one whole keycap and exact widths (${JSON.stringify(env)})`, () => {
  run(`
    {
    const busy = {...sessions[0], piSessionId:'pi', interaction:{version:1,instanceId:'i'}};
    const all = [busy, ...sessions.slice(1)];
    const commands = buildDashboardCommands({sessions:all, selectedId:busy.id, capabilities:{openSession:true,sendMessage:true,stopTurn:true},
      interactionState:{questionProtocol:false,pending:[],messageDelivery:'busy'}});
    let shown = 0;
    for (const width of [30,60,80,120,160]) {
      const layout = renderSessions(buildRenderModel({sessions:all,selectedId:busy.id,width,height:30,guidanceHidden:true,
        workspaceCommands:selectWorkspaceCommands(busy,commands,3)}),darkTheme);
      for (const line of layout.lines) assert.equal(visibleWidth(line),width,JSON.stringify(line));
      const plain = layout.lines.map(stripAnsi);
      // The label is never split into a key and a label, and its hit covers the whole keycap.
      assert.ok(!plain.some(line => /Stop turn/.test(line)), plain.join('\\n'));
      const row = plain.findIndex(line => line.includes('Stop\u00a0turn'));
      if (row < 0) continue;
      shown += 1;
      const hit = layout.cardCommandHits.find(hit => hit.row === row && hit.commandId.startsWith('action:'+busy.id+':stop-turn:'));
      assert.ok(hit, width+': no hit');
      // Nerd mode's rounded caps sit inside the hit too.
      assert.ok(plain[row].slice(hit.x - 1, hit.x - 1 + hit.width).includes('Stop\u00a0turn'), width+': '+plain[row]);
    }
    assert.ok(shown >= 2, 'shown at '+shown+' widths');
    }
  `, env);
});

test("empty NO_COLOR and default glyph mode retain color and Unicode", () => {
  run(`assert.ok(frames.some(line => line.includes('\\x1b[38;'))); assert.ok(frames.some(line => line.includes('╭')));`, { NO_COLOR: "", PI_AGENT_HUB_GLYPHS: "unknown" });
});

test("ASCII fleet, dense rows, board, workspace and form chrome fit exact widths", () => {
  run(`
    for (const line of frames) assert.match(stripAnsi(line),/^[\\x20-\\x7e]*$/);
    assert.equal(stripAnsi(truncate('abcdefghij',6)),'abc...');
    for (const width of [2,3,4,6]) {
      assert.ok(visibleWidth(renderCursorValue('a long path',10,width,'start')) <= width);
    }
    assert.equal(truncate('user 雪 text',20),'user 雪 text');
    for (const marker of ['⎇','⇡','⚠']) assert.match(worktreeGlyph(marker),/^[\\x20-\\x7e]+$/);
    for (const glyph of Object.values(ascii)) assert.match(glyph,/^[\\x20-\\x7e]+$/);
    const run = [{...sessions[0],id:'orch',title:'Run epic',orchestration:{ticketIds:['web-002']}},
      {...sessions[0],id:'runner',kind:'subagent',parentId:'orch',agentName:'ticket-runner',workflow:{...sessions[0].workflow,ticketId:'web-002'}}];
    const marked = renderSessions(buildRenderModel({sessions:run,selectedId:'orch',width:120,height:20,now:1000,expandedProjectParentIds:new Set(['orch'])}),darkTheme).lines.map(stripAnsi);
    assert.ok(marked.some(line => line.includes('Run epic @ %')), marked.join('\\n'));
    assert.ok(marked.some(line => line.includes('% web-002')), marked.join('\\n'));
    const nodes = [{label:'Types',state:'done',progress:{completed:4,total:4}},{label:'Render',state:'active',progress:{completed:3,total:7}},{label:'Docs',state:'pending'},{label:'accept',state:'pending',gate:true,progress:{completed:0,total:5}}];
    const stepped = {...sessions[0],id:'stepped',title:'Stepped',workflow:{...sessions[0].workflow,steps:[{id:'plan',short:'PL',label:'Plan'},{id:'execute',short:'EX',label:'Execute'}],lens:{stages:nodes}}};
    const card = renderSessions(buildRenderModel({sessions:[stepped],selectedId:'stepped',width:120,height:20,now:1000}),darkTheme).lines.map(stripAnsi);
    assert.ok(card.some(line => line.includes('EXECUTE  v Types  O Render 3/7  . Docs  = accept 0/5')), card.join('\\n'));
    const gates = ['pending','active','done'].map(state => renderSessions(buildRenderModel({sessions:[{...stepped,workflow:{...stepped.workflow,lens:{stages:[{label:'accept',state,gate:true}]}}}],selectedId:'stepped',width:120,height:20,now:1000}),darkTheme).lines.map(stripAnsi).findLast(line => line.includes('EXECUTE')).replace(/^.*EXECUTE/,'EXECUTE').trim());
    assert.deepEqual(gates, ['EXECUTE  = accept','EXECUTE  + accept','EXECUTE  # accept']);
    const controller = new SessionsController({version:1,sessions:[{...sessions[0],title:'User 雪 → title',group:'Group ✓'}]});
    const view = new SessionsView(controller,()=>{},{terminalRows:()=>40},darkTheme);
    assert.ok(view.render(160).map(stripAnsi).join('\\n').includes('User 雪 → title'));
    const reader = new ConversationReader();
    reader.accept({branchId:'b',revision:'1',items:[{id:'m',role:'user',text:'User 雪 → text'}]});
    assert.ok(reader.render(80,10,darkTheme).map(stripAnsi).join('\\n').includes('User 雪 → text'));
    const markdown = renderMarkdown('> Quoted text\\n\\n| Name | Value |\\n| --- | --- |\\n| One | Two |',80,darkTheme).map(stripAnsi).join('\\n');
    assert.ok(markdown.includes('│ Quoted text'));
    assert.ok(markdown.includes('┌') && markdown.includes('└'));
  `, { PI_AGENT_HUB_GLYPHS: "ascii" });
});

test("Nerd Font mode keeps one-cell icons, exact widths and the default geometry of keys", () => {
  run(`
    const { nerd, unicode, nerdIcons } = await import('./dist/src/tui/glyphs.js');
    const flat = (value) => typeof value === 'string' ? [value] : Object.values(value).flatMap(flat);
    for (const icon of flat(nerdIcons)) assert.equal(visibleWidth(icon), 1);
    // The spinner is a string of one-cell frames; every other glyph keeps its Unicode width.
    for (const key of Object.keys(nerd)) assert.equal(visibleWidth(nerd[key]), key === 'spinner' ? [...nerd.spinner].length : visibleWidth(unicode[key]), key);
    // Each state keeps its own shape, so rows read without color.
    const states = ['running','waiting','idle','error','stopped','requestReady','requestQuestion','requestBlocked'].map(key => nerd[key]);
    assert.equal(new Set(states).size, states.length);
    for (const key of ['selected','horizontal','vertical','pendingStep','topLeft','ellipsis']) assert.equal(nerd[key], unicode[key]);
    assert.equal(worktreeGlyph('⎇'), nerd.worktree);
    const plain = frames.map(stripAnsi);
    for (const old of ['⎇','●','◐','○','×','▰','▱']) assert.ok(plain.every(line => !line.includes(old)), old);
    assert.ok(plain.some(line => line.includes(nerd.worktree)));
    const fleet = renderSessions(buildRenderModel({sessions,selectedId:'s1',width:120,height:40,now:1000}),darkTheme);
    const rows = fleet.lines.map(stripAnsi);
    assert.ok(fleet.lines.every(line => visibleWidth(line) === 120));
    assert.ok(rows.some(line => line.includes(nerdIcons.tiers.active + ' WORKING ')), rows.join('\\n'));
    // The state slot already shows the request, so its label carries no second icon.
    assert.ok(rows.some(line => /^\\S?\\s+READY /u.test(line.slice(line.indexOf('READY') - 4))), rows.join('\\n'));
    assert.ok(rows.every(line => !line.includes(nerd.requestReady + ' READY')), rows.join('\\n'));
    assert.ok(rows.some(line => line.includes(nerdIcons.fields.WHERE + ' WHERE')), rows.join('\\n'));
    assert.ok(rows[0].includes(nerdIcons.brand + ' pi hub') && rows[0].includes(nerdIcons.capLeft + 'FLEET' + nerdIcons.capRight), rows[0]);
    assert.ok(rows.some(line => line.includes(' work · ')));
    assert.ok(rows.at(-1).includes(nerdIcons.capLeft + '?' + nerdIcons.capRight + 'Help'), rows.at(-1));
    const board = renderSessions(buildRenderModel({sessions,selectedId:'s0',width:120,height:40,grouping:'stage',now:1000}),darkTheme).lines.map(stripAnsi);
    // Tier icons stay on headings: no row state reuses one, so the board shows none of them.
    assert.ok(Object.values(nerdIcons.tiers).every(icon => !states.includes(icon)));
    // The preview's own key labels aside, no lane heading carries one.
    assert.ok(board.filter(line => /OTHER ACTIVE|PLAN|EXECUTE/.test(line)).every(line => !Object.values(nerdIcons.tiers).some(icon => line.includes(icon))), 'board lanes carry no tier icon');
  `, { PI_AGENT_HUB_GLYPHS: "nerd" });
  // An unpainted theme keeps the pill's width, so the header does not shift when keycaps lose their surface.
  run(`
    const header = (theme) => stripAnsi(renderSessions(buildRenderModel({sessions,selectedId:'s1',width:120,height:40,now:1000}),theme).lines[0]);
    const painted = header(darkTheme);
    const quiet = header({...darkTheme,selectedBg:'',statusLineBg:''});
    assert.equal(quiet.indexOf('FLEET'), painted.indexOf('FLEET'), quiet);
    assert.equal(quiet.slice(quiet.indexOf('FLEET') - 1, quiet.indexOf('FLEET') + 6), ' FLEET ', quiet);
  `, { PI_AGENT_HUB_GLYPHS: "nerd" });
  // A pill is as wide as the square key, so footer and card key hit ranges match the default set.
  const hits = `const layout = renderSessions(buildRenderModel({sessions,selectedId:'s1',width:120,height:40,now:1000,
    workspaceCommands:selectWorkspaceCommands(sessions[1],buildDashboardCommands({sessions,selectedId:'s1',capabilities:{openSession:true}}),3)}),darkTheme);
    console.log(JSON.stringify([layout.footerItems, layout.cardCommandHits]));`;
  assert.equal(run(hits, { PI_AGENT_HUB_GLYPHS: "nerd" }), run(hits, {}));
});

test("a ready request never shares a mark with a completed step or another state", () => {
  const marks = ["running", "waiting", "idle", "error", "stopped", "ready", "requestQuestion", "requestBlocked", "stalled", "failed"] as const;
  for (const set of [unicode, ascii]) {
    for (const key of marks) assert.notEqual(set.requestReady, set[key], key);
  }
  assert.notEqual(nerd.requestReady, nerd.ready);
  assert.equal(unicode.requestReady, "⚑");
  assert.equal(visibleWidth(unicode.requestReady), 1);
  assert.equal(visibleWidth(ascii.requestReady), 1);
});

test("dashboard recreation forwards glyph and no-color preferences", () => {
  assert.deepEqual(dashboardEnv({ PI_AGENT_HUB_GLYPHS: "ascii", PI_AGENT_HUB_REDUCED_MOTION: "1", NO_COLOR: "1" }), { PI_AGENT_HUB_GLYPHS: "ascii", PI_AGENT_HUB_REDUCED_MOTION: "1", NO_COLOR: "1" });
});

test("dashboard glyph literals stay in the glyph module", async () => {
  const root = "src/tui";
  for (const name of await readdir(root)) {
    if (!name.endsWith(".ts") || name === "glyphs.ts") continue;
    assert.doesNotMatch(await readFile(`${root}/${name}`, "utf8"), /[^\x00-\x7f]/, name);
  }
});

test("ASCII glyphs keep the web app dialog free of QR half blocks", () => {
  const source = `
    const { renderPhoneInboxDialog } = await import('./dist/src/tui/phone-inbox-dialog.js');
    const lines = renderPhoneInboxDialog({ kind: 'phoneInbox', address: 'https://mac.tail1.ts.net', published: true, port: 4747 }, 100, 40,
      { theme: darkTheme, actions: {} }).map(stripAnsi);
    console.log(JSON.stringify(lines));`;
  const ascii = JSON.parse(run(source, { PI_AGENT_HUB_GLYPHS: "ascii" })) as string[];
  assert.ok(ascii.some((line) => line.includes("needs Unicode glyphs")));
  assert.ok(!ascii.some((line) => /[\u2580\u2584\u2588]/u.test(line)));
  const unicode = JSON.parse(run(source, {})) as string[];
  assert.ok(unicode.some((line) => /[\u2580\u2584\u2588]/u.test(line)));
});

for (const env of [{ NO_COLOR: "1" }, { PI_AGENT_HUB_GLYPHS: "ascii" }, { NO_COLOR: "1", PI_AGENT_HUB_GLYPHS: "ascii" }]) test(`Fork from message keeps its warning and send key without color or Unicode (${JSON.stringify(env)})`, () => {
  run(`
    const { interactionTarget } = await import('./dist/src/app/session-interaction.js');
    const source = {id:'src',title:'Storage',cwd:'/tmp',group:'work',tmuxSession:'t',createdAt:1,updatedAt:1,piSessionId:'pi',sessionFile:'/tmp/s',interaction:{version:1,instanceId:'bridge'}};
    const items = ['Compare the storage options before choosing one', 'Use SQLite'].map((text, index) => ({id:'u' + index,role:'user',text,at:index,forkToken:'a'.repeat(64)}));
    for (const width of [30,60,80,140]) for (const height of [10,24]) for (const status of ['idle','running']) {
      const view = new SessionsView(new SessionsController({version:1,sessions:[{...source,status}]}), () => {}, {
        interactionTarget, now: () => 0, terminalRows: () => height, forkFromMessage: async () => ({status:'refused',reason:'no'}),
        loadConversation: async () => ({branchId:'b',revision:'r',items}),
      }, darkTheme);
      const show = (...expected) => {
        const lines = view.render(width);
        const label = width + 'x' + height + ' ' + status + '\\n' + lines.join('\\n');
        assert.ok(lines.length <= height && lines.every(line => visibleWidth(line) <= width), label);
        const plain = lines.map(stripAnsi);
        if (process.env.PI_AGENT_HUB_GLYPHS === 'ascii') assert.ok(plain.every(line => /^[ -~]*$/.test(line)), label);
        if (process.env.NO_COLOR) assert.ok(lines.every(line => !/\\x1b\\[(?:[349][0-7]|[34]8[;:])/.test(line)), label);
        const words = plain.map(line => line.slice(1, -1).trim()).join(' ');
        for (const pattern of expected) assert.match(words, pattern, label);
      };
      for (const key of [':', ...'fork from', '\\r']) view.handleInput(key);
      await new Promise(setImmediate);
      show(/Find:/, /Use SQLite/, /Enter Edit/);
      view.handleInput('\\r');
      view.handleInput('\\n');
      for (const char of 'and more') view.handleInput(char);
      show(/Replacing "/, /Use SQLite/, /and more/, /Later (messages left out|omitted)/, /files/, /Enter Send/);
    }
  `, env);
});

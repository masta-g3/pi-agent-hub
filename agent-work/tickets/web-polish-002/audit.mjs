// Run after Phase 2, before disposing of the ignored runs. Does not read any sessions outside this study.
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {people} from './flows.mjs';
import {promptLabel} from '../../../dist/src/core/prompt.js';
process.chdir(import.meta.dirname);
// The first round only; M to X have their own reports.
const ids=Object.keys(people).filter(id=>id<'M');
const data=file=>readFileSync(file,'utf8');
const log=(run,name)=>data(`runs/${run}/${name}.jsonl`).trim().split('\n').map(s=>JSON.parse(s));
const totals={goals:0,replays:0,actions:0,moves:0,slow:0,focus:0};
const sends=[];
for(const id of ids) {
  const reports=JSON.parse(data(`reports/${id}.json`)).goals;
  assert.deepEqual(reports.map(g=>g.flow),people[id].slice(3));
  // C cited just filenames. Never let a later rerun substitute for a tester's evidence.
  const run=id==='C'?'C-mxzwbo87':reports[0].replays[0].split('/').at(-2);
  const instance=JSON.parse(data(`runs/${run}/instance.json`));
  assert.equal(instance.id,id);
  assert.equal(instance.width,people[id][0]);
  assert.ok(!instance.ports.includes(4747));
  const records=log(run,'actions');
  const replays=new Set(log(run,'replays').map(entry=>entry.path));
  const opens=records.filter(a=>a.action==='open');
  for(const a of opens){
    assert.equal(a.state.goal,Number(a.args[0]));
    assert.equal(a.view.width,instance.width);
  }
  // F restarted goal 24 and I opened 1 before 4. Count only reported assignments.
  for(const goal of reports){
    assert.ok(opens.some(a=>a.state.goal===goal.flow),`${id}: goal ${goal.flow} never opened`);
    totals.goals++;
    for(const pic of goal.replays){
      const parts=pic.split('/'), name=parts.at(-1);
      if(parts.length>1) assert.equal(parts.at(-2),run,pic);
      assert.equal(records.find(a=>a.step===parseInt(name,10))?.state.goal,goal.flow,pic);
      const path=`runs/${run}/${name}`;
      assert.ok(replays.has(path)&&existsSync(path),pic);
      totals.replays++;
    }
  }
  for(const [index,a] of records.entries()) {
    totals.actions++;
    const {jump,responseMs,lostFocus}=a.metrics;
    if(jump) totals.moves++;
    if(responseMs>=250) totals.slow++;
    if(lostFocus) totals.focus++;
    if(jump||responseMs>=250||lostFocus) console.log(id+a.step,a.action,a.args.join(' '),jump,responseMs,lostFocus);
    // Calls accumulate until the next open. Count repeated identical submissions too.
    if(!records[index+1] || records[index+1].action==='open') sends.push(...a.state.calls.filter(call=>call.startsWith('send:')));
  }
}
assert.equal(sends.length,18);
console.log(totals, 'observed tester sends without ticket or goal:', sends.length);
// Deliberate sensitivity set, not a prevalence estimate. First is paired in web-check; others vary one known shape.
const shop='Guest checkout for mobile shoppers';
const pack=(s,rest='')=>`<skill name="review" location="/work/review/SKILL.md">\n${s}\n</skill>`+(rest?'\n\n'+rest:'');
const cases=[
  [shop,'Add guest checkout. Validate the address before payment, and keep the cart if payment fails.'],
  [shop,shop],['Review the card','Review the card.'],['Ship rows','Ship rows'],
  ['Live chat','Can you keep the draft after reconnecting?'],['Review outcomes','Go ahead.'],
  ['Choose a direction for the pilot','Compare the artwork'],['Reviewing changes',pack('Review finished work.')],
  ['Capture the baseline',pack('Review finished work.','Focus on tests.')],['Restyle the web app','/skill:review focus on tests'],
  ['Only the task','<file name="/src/review.md">\n## Review\n</file>\nCompare with the baseline.'],
  ['Guest checkout for mobile shoppers',`Add guest checkout. ${'Validate the address before payment. '.repeat(6)}Keep the cart if payment fails.`],
];
const compact=s=>s.trim().toLowerCase().replace(/[.?!]+$/,'').replace(/\s+/g,' ');
const repeats=cases.filter(([goal,raw])=>compact(goal)===compact(promptLabel(raw)));
assert.equal(repeats.length,3);
assert.equal(promptLabel(cases[7][1]),'/review');
assert.equal(promptLabel(cases[8][1]),'Focus on tests.');
assert.equal(promptLabel(cases[10][1]),'Compare with the baseline.');
console.log('controlled goal pairs:',cases.length,'normalized duplicates:',repeats.length,'longest:',Math.max(...cases.map(c=>promptLabel(c[1]).length)));

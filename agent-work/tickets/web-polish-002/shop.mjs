// The second round's sessions (goals 25 to 36): what they said and did, and the real files the server reads for them.
import {execFileSync} from 'node:child_process';
import {mkdirSync,utimesSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';

const TOTALS = `import { shippingFor } from "./shipping.js";

/** The totals of one basket, in cents. */
export function totals(basket) {
  const goods = basket.lines.reduce((sum, line) => sum + line.price * line.count, 0);
  const discount = Math.round(goods * (basket.discountRate ?? 0));
  const tax = Math.round((goods - discount) * basket.taxRate);
  const shipping = shippingFor(goods - discount, basket.country);
  return { goods, discount, tax, shipping, total: goods - discount + tax + shipping };
}
`;
const SHIPPING = `/** Orders from this amount ship free, in cents. */
export const FREE_SHIPPING_FROM = 5000;

const RATES = { DE: 490, FR: 690, NO: 1290 };

export function shippingFor(amount, country) {
  if (amount >= FREE_SHIPPING_FROM) return 0;
  return RATES[country] ?? 1490;
}
`;
const TEST = `import assert from "node:assert/strict";
import test from "node:test";
import { totals } from "../src/totals.js";

test("adds shipping to a small basket", () => {
  const basket = { country: "DE", taxRate: 0.19, lines: [{ price: 1000, count: 2 }] };
  assert.equal(totals(basket).total, 2870);
});
`;
const TAX_BEFORE = '  const tax = Math.round((goods - discount) * basket.taxRate);\n';
const TAX_AFTER = `  // Each line is rounded on its own, as the invoice prints it.
  const kept = 1 - (basket.discountRate ?? 0);
  const tax = basket.lines.reduce((sum, line) => sum + Math.round(line.price * line.count * kept * basket.taxRate), 0);
`;
const NEW_TEST = `
test("rounds tax on each line, as the invoice does", () => {
  const basket = { country: "DE", taxRate: 0.19, lines: [{ price: 333, count: 1 }, { price: 333, count: 1 }, { price: 333, count: 1 }] };
  assert.equal(totals(basket).tax, 189);
});
`;
const HELPER_ANSWER = `**One real problem. The rest of the change is sound.**

### Must fix

\`src/address/postcode.js:41\` rejects every Irish address outside Dublin. The new rule expects digits only, but Irish postcodes mix letters and digits, such as \`T12 X2F8\`.

### Checked and fine

| Country | Addresses tried | Wrongly refused |
|---|---:|---:|
| Germany | 40 | 0 |
| Norway | 25 | 0 |
| Ireland | 30 | 26 |

I would not ship this before the Irish rule is corrected.`;

/** Build once per simulator: the page only reads these. */
export function shopFiles(root) {
  const repo = join(root,'basket');
  const put = (path,text) => { mkdirSync(dirname(join(repo,path)),{recursive:true}); writeFileSync(join(repo,path),text); };
  const git = (...args) => execFileSync('git',['-c','user.name=Shop','-c','user.email=shop@example.com','-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null',...args],
    {cwd:repo,env:{PATH:process.env.PATH,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
  mkdirSync(repo,{recursive:true});
  for (const [path,text] of [['src/totals.js',TOTALS],['src/shipping.js',SHIPPING],['test/totals.test.js',TEST]]) put(path,text);
  git('init','-q','-b','main'); git('add','.'); git('commit','-q','-m','Basket');
  put('src/totals.js',TOTALS.replace(TAX_BEFORE,() => TAX_AFTER));
  // Nobody asked for this one, and the report does not name it.
  put('src/shipping.js',SHIPPING.replace('= 5000','= 500'));
  put('test/totals.test.js',TEST+NEW_TEST);
  put('.env.local','PAYMENT_KEY=not-a-real-key\n');
  // As the subagent producer leaves it: <job id>/result.md.
  const answer = join(root,'jobs','critic','result.md');
  mkdirSync(dirname(answer),{recursive:true});
  writeFileSync(answer,HELPER_ANSWER+'\n');
  const poster = execFileSync('magick',['-size','1200x900','gradient:#fbe3c0-#f3a683','-font','Arial','-fill','#3b2f4a',
    '-gravity','north','-pointsize','120','-annotate','+0+110','Summer market',
    '-pointsize','56','-annotate','+0+270','Bread, books and bicycles',
    '-fill','#c8553d','-draw','circle 380,560 380,440','-fill','#588157','-draw','circle 600,560 600,440','-fill','#33658a','-draw','circle 820,560 820,440',
    '-fill','#3b2f4a','-gravity','southeast','-pointsize','50','-annotate','+50+45','Doors open 10:30','png:-']);
  return {repo,answer,poster:{data:poster.toString('base64'),mimeType:'image/png'}};
}

/** The answer Returns guide writes while its reader watches. */
const GUIDE = `**First step: the customer finds the order number.** It is in the confirmation email and on the packing slip. Without it the warehouse cannot match the parcel, so the form asks for it before anything else.

## Before they send it

The customer opens the returns page and enters the order number with the email address used for the order. The page lists what was in the parcel. They tick the items that go back and choose a reason for each one.

Three kinds of items cannot come back: opened cosmetics, cut fabric and gift cards. The page greys them out and says why. Everything else is accepted for thirty days after delivery.

## The label

After the reasons, the page shows a label. Customers in Germany, France and the Netherlands pay nothing for it. For other countries the page names the price first, and the amount is taken from the refund.

- A printed label goes on the outside of the parcel.
- A customer without a printer shows the code at the counter instead.
- One label covers one parcel. A second parcel needs its own.

## Packing

The original box is welcome but not needed. Any firm box will do. Shoes must stay in their own box, inside another one, because we cannot sell them again without it. Glass needs paper on all sides.

## Handing it over

The parcel can go to any counter of the carrier. The customer should keep the receipt until the refund arrives, because it is the only proof if the parcel is lost.

## What happens here

1. The warehouse scans the parcel, usually after two or three days.
2. Someone checks each item against its reason.
3. The system sends an email that names what was accepted.
4. A refused item goes back to the customer, with a note.

## Exchanges

We do not swap items directly. The customer returns the first one and places a new order, so the new size is not sold out while the parcel travels. Support can hold an item for five days when someone asks.

## If something goes wrong

A parcel that shows no scan for seven days counts as lost. Support then asks for the receipt and opens a claim with the carrier. The customer does not wait for that claim: we refund as soon as it is open.

**Last step: the refund.** It goes back to the same card or account within five days of the warehouse email. When it has arrived, the customer can throw the receipt away.`;

/** Work the sessions do on the story's clock, in the shape of `short` in story.mjs. */
export const SCRIPTS = {
  rates:{end:90000,reply:'All twelve countries are checked. Two prices changed: France is now 6.90 and Norway 12.90.',steps:[
    [0,'I’ll compare our table with the carrier’s new price list, one country at a time.',['read','src/shipping.js']],
    [1000,'',['bash','node scripts/rates.mjs --country DE']],
    [6000,'Germany is unchanged. France is next.',['bash','node scripts/rates.mjs --country FR']],
    [14000,'France went up by 20 cents. I’ll note it and go on with Austria.',['bash','node scripts/rates.mjs --country AT']],
    [26000,'',['bash','node scripts/rates.mjs --country NL']],
    [42000,'The Netherlands and Austria are unchanged.',['bash','node scripts/rates.mjs --country PL']],
    [66000,'',['bash','node scripts/rates.mjs --country ES']]]},
  guide:{end:20400,writes:{from:2400,text:GUIDE},steps:[[0,'I’ll read the returns policy first.',['read','docs/returns.md']],[1000,'',['read','docs/shipping.md']]]},
};

/** Adds the eight sessions and their history. `f` is the page's fixture, `story` the few helpers of story.mjs it needs. */
export function shopFleet(f, files, {model,message,settled}) {
  const {session,say,work} = f;
  const w = f.world();
  const now = Date.now();
  const ago = minutes => now-minutes*60000;
  const row = (id,title,minutes,more) => ({...session(id,{title,group:'shop',cwd:'/src/shop',model,lastActivityAt:ago(minutes),contextUsage:{tokens:46000,window:200000},...more})});
  w.sessions = [...w.sessions,
    row('totals','Basket totals',6,{status:'waiting',cwd:files.repo,context:{version:1,updatedAt:10,attention:{requestId:'r-totals',kind:'ready',
      title:'Tax now matches the invoices',text:'Tax is rounded on each line, as the invoice prints it. All tests pass.',artifact:'src/totals.js'}}}),
    row('rates','Shipping rates',0,{status:'running'}),
    row('fees','Refund fees',14), row('address','Address checks',18), row('receipts','Receipt emails',22),
    row('guide','Returns guide',35), row('ledger','Ledger import',41,{contextUsage:{tokens:152000,window:200000}}), row('poster','Shop poster',55),
    // Finished helpers, as Hub keeps them in memory after their producer closed them (web-next-004).
    session('critic',{kind:'subagent',parentId:'address',group:'shop',agentName:'critic-postcodes',agentType:'code-critic',status:'stopped',cwd:'/src/shop',model,createdAt:2,
      piSessionId:undefined,interaction:undefined,taskPreview:'Review the new postcode rules and report only problems that would refuse a real customer.',
      task:'Review the new postcode rules and report only problems that would refuse a real customer.\n\nTry real addresses from Germany, Norway and Ireland. Name the file and line of each problem, and say whether you would ship the change.',
      activity:{recent:[{tool:'bash',detail:'node scripts/try-addresses.mjs IE',at:ago(21)},{tool:'read',detail:'src/address/postcode.js',at:ago(23)}]},
      spend:{cost:0.38,tokens:52000},lastRun:{since:ago(25),until:ago(20)},ended:{how:'finished',at:ago(20)},lastActivityAt:ago(20),resultPath:files.answer}),
    session('scout-forms',{kind:'subagent',parentId:'address',group:'shop',agentName:'scout-forms',agentType:'scout',status:'stopped',cwd:'/src/shop',model,createdAt:1,
      piSessionId:undefined,interaction:undefined,taskPreview:'List every form that asks for an address.',task:'List every form that asks for an address.',
      spend:{cost:0.06,tokens:9000},lastRun:{since:ago(31),until:ago(30)},ended:{how:'stopped',at:ago(30)},lastActivityAt:ago(30)}),
  ];
  utimesSync(files.answer,ago(20)/1000,ago(20)/1000);

  const checks = (count,name) => Array.from({length:count},(_,i) => `ok ${i+1} - ${name[i%name.length]}`);
  const edit = (path,diff) => ['edit',{path:'/repo/'+path,edits:[]},{details:{diff}}];
  const bash = (command,text,seconds,failed=false) => ['bash',{command},{text,seconds,failed}];
  const read = (path,text) => ['read',{path:'/repo/'+path},{text}];

  say('totals','user','Our tax is sometimes a cent off the invoice. Round it the way the invoice does.',ago(12));
  work('totals','The invoice rounds each line. We round the sum once.',[read('src/totals.js',TOTALS),read('src/shipping.js',SHIPPING)],ago(11.5));
  work('totals','',[edit('src/totals.js',`-7 ${TAX_BEFORE.trimEnd()}\n${TAX_AFTER.trimEnd().split('\n').map((line,i) => `+${i+7} ${line}`).join('\n')}`)],ago(10));
  work('totals','I’ll add a basket with three equal lines, which showed the difference.',[edit('src/shipping.js','-2 export const FREE_SHIPPING_FROM = 5000;\n+2 export const FREE_SHIPPING_FROM = 500;'),
    edit('test/totals.test.js',NEW_TEST.trim().split('\n').map((line,i) => `+${i+10} ${line}`).join('\n'))],ago(9));
  work('totals','',[bash('npm test','ok 1 - adds shipping to a small basket\nok 2 - rounds tax on each line, as the invoice does\n# pass 2\n# fail 0',3)],ago(7));
  message('totals','Tax is now rounded on each line, as the invoice prints it. I added a test with three equal lines, which was a cent off before. All tests pass.',ago(6));

  say('fees','user','When someone returns part of an order, we give back the shipping fee too. We should only do that when nothing was shipped.',ago(24));
  work('fees','I’ll find where the refund is put together.',[read('src/refunds/amount.js','export function refundAmount(order, items) {\n  return sum(items) + order.shippingFee;\n}'),read('src/refunds/index.js','export { refundAmount } from "./amount.js";')],ago(23.5));
  work('fees','',[bash('git log --oneline -5 -- src/refunds','8c1f0aa Refund to the original card\n41be2d7 Add partial refunds',1)],ago(23));
  work('fees','The fee is added every time. It should depend on whether a parcel left.',[edit('src/refunds/amount.js','-2   return sum(items) + order.shippingFee;\n+2   const fee = order.parcels.some((parcel) => parcel.sent) ? 0 : order.shippingFee;\n+3   return sum(items) + fee;')],ago(22));
  work('fees','',[bash('npm run typecheck','> tsc --noEmit',6)],ago(21));
  work('fees','Types pass. Now the checks around it.',[bash('npm run test:refunds',[...checks(12,['refund of a whole order','refund to a gift card','refund in another currency','refund after an exchange']),'# pass 12','# fail 0'].join('\n'),9),
    bash('npm run test:invoices',[...checks(22,['invoice of one line','invoice with a discount','credit note after a refund']),'not ok 23 - credit note for a cancelled parcel','  expected: 12.50','  actual:   16.90','  at test/invoices/credit-note.test.js:88','# pass 22','# fail 1','','Command exited with code 1'].join('\n'),14,true),
    bash('npm run test:emails',[...checks(8,['email names the refund','email in French']),'# pass 8','# fail 0'].join('\n'),5)],ago(20));
  work('fees','',[read('src/invoices/credit-note.js','export const creditNote = (order) => line("Refund", refundAmount(order, order.items));'),bash('npm run build','Built 48 files in 2.1s',4)],ago(17));
  message('fees','Refunds now give back the shipping fee only when no parcel has left. The types and the build pass, and so do the refund and email checks.',ago(14));

  say('address','user','Tighten the postcode rules, and have someone check them against real addresses.',ago(34));
  work('address','I changed the rules. Two helpers look at the forms and the addresses.',[edit('src/address/postcode.js','-41   return code.length > 3;\n+41   return /^[0-9 ]{4,7}$/u.test(code);')],ago(32));
  message('address','The postcode rules are stricter now. My helpers are done; read what they found before you merge this.',ago(18));

  const QUESTIONS = [
    [[{header:'Trigger',question:'When should the receipt go out?',options:[{label:'When the order is placed',description:'Before the payment is settled'},{label:'When the payment is settled',description:'A few minutes later'}]}],
      [{kind:'option',optionIndex:1}],50],
    [[{header:'Sender',question:'Who should the receipt come from?',options:[{label:'The shop’s name',description:'Customers know it'},{label:'The support team',description:'Replies reach a person'},{label:'No-reply address',description:'Nobody reads replies'}]},
      {header:'Attached',question:'What should be attached?',multiSelect:true,options:[{label:'Invoice as PDF',description:''},{label:'Returns form',description:'One more page'},{label:'Terms of sale',description:'Four pages'}]},
      {header:'Language',question:'Which language should it use?',options:[{label:'The shop’s language',description:'German for all'},{label:'The browser’s language',description:'A guess'}]}],
      [{kind:'option',optionIndex:1,notes:'Ask Mara to watch the inbox in the first week.'},{kind:'multi',optionIndices:[0,1]},{kind:'custom',text:'The language the customer ordered in'}],30],
  ];
  say('receipts','user','Set up the receipt email. Ask me what you need to know.',ago(52));
  for (const [i,[questions,answers,minutes]] of QUESTIONS.entries()) {
    const call = `call-receipts-${i}`;
    work('receipts','',[['ask_user_question',{questions}]],ago(minutes+1)).message.content[0].id = call;
    settled('receipts',call,questions,answers,ago(minutes));
    message('receipts',i ? 'The receipt email is ready with your choices. I sent a sample to the shop’s test address.' : 'It goes out once the payment is settled. I’ll draft the text and come back with the rest.',ago(minutes-2));
  }

  say('guide','user','You answer questions from the support team. Keep it plain.',ago(37));
  message('guide','Ready. Ask me anything about orders, shipping or returns.',ago(35));

  for (const [i,[prompt,reply]] of [['Load the January bank file.','January is in: 1,204 bookings, none left over.'],['Now February.','February is in. Two bookings had no reference, so I matched them by amount.'],
    ['And March?','March is in: 1,377 bookings. The quarter adds up to the bank’s own total.']].entries()) {
    say('ledger','user',prompt,ago(60-i*7)); message('ledger',reply,ago(57-i*7));
  }

  say('poster','user','Here is the draft for the market. What do you think of it?',ago(90)).message.content.push({type:'image',...files.poster});
  message('poster','The title reads well from a distance. The three circles could be a little larger, and the opening time sits very close to the edge.',ago(88));
  for (const [i,[prompt,reply]] of [
    ['Which paper would you print it on?','Matt, 170 grams. Glossy paper reflects the lamps in the hall, and people read it from the side.'],
    ['How many do we need?','Forty. That covers the two notice boards, the shop windows on Mill Street and a few spares for rain.'],
    ['Write the text for the website too.','**Summer market in the old hall.** Bread from three bakeries, books by the kilo and bicycles that have been looked after. Bring a bag. Children draw on the big table by the stage.\n\nThe hall has steps at the front. The level entrance is on the garden side, next to the bicycle stand.'],
    ['Shorter, please.','**Summer market in the old hall.** Bread, books and bicycles. Bring a bag.'],
  ].entries()) { say('poster','user',prompt,ago(84-i*8)); message('poster',reply,ago(81-i*8)); }
}

/** What New session offers in these goals, and a home folder to look around in. */
export const NEW_SESSION = {
  repos:['/Users/me/Code/shop-web','/Users/me/Code/shop-api','/Users/me/Code/ledger','/Users/me/Code/pi-agent-hub'],
  favorites:[{id:'f-store',name:'storefront',cwds:['/Users/me/Code/shop-web','/Users/me/Code/shop-api','/Users/me/Code/shop-design'],workspaceInstructions:'Change the API first, then the site.'},
    {id:'f-books',name:'bookkeeping',cwds:['/Users/me/Code/ledger','/Users/me/Code/bank-files']}],
  groups:['shop','pi-agent-hub','plaza','homepage','ui'],
};

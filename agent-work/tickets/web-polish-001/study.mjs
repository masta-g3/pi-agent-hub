// Run from a built Hub checkout. SHOTS is a scratch directory; see findings.md.
import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = resolve(process.env.SHOTS);
mkdirSync(out, {recursive:true});
const temp = join(out, 'study-check.mjs');
const checks = readFileSync(join(root, 'scripts/web-check.mjs'), 'utf8')
  .replace('dirname(dirname(fileURLToPath(import.meta.url)))', JSON.stringify(root))
  .replace('{ channel: "chrome" }', '{ headless: true }')
  .replace('web = createWebServer({', 'web = createWebServer({ now: () => Date.now(),')
  .replace('process.exit(0);', 'process.exit(1);')
  .replace('// ---- run ----', () => `const here = ${JSON.stringify(here)};\ncheck('polish study', ${study});\n// ---- run ----`);
writeFileSync(temp, checks);
try { execFileSync(process.execPath, [temp, 'polish study'], {stdio:'inherit'}); }
finally { unlinkSync(temp); }

async function study() {
  const dir = process.env.SHOTS;
  const now = Date.UTC(2026,11,22,19,30);
  Date.now = () => now;
  const paths = {inbox:'/', ready:'/#/preview/badge', question:'/#/s/lps', run:'/#/s/fork', summary:'/#/s/q1', new:'/', palette:'/', board:'/#/board', usage:'/#/usage', help:'/'};
  const list = (key, def) => (process.env[key] || def).split(',');
  const themes = process.env.THEMES_DIR || join(homedir(), '.pi/agent/git/github.com/hasit/pi-community-themes/themes');
  const errors = [];
  for (const theme of list('LOOK','latte,mocha')) {
    const paletteName = ['latte','mocha'].includes(theme) ? `catppuccin-${theme}` : theme;
    const fixed = webTheme(JSON.parse(readFileSync(join(themes, paletteName+'.json'))));
    assert(fixed);
    const group=process.env.GROUP;
    const versions=group?['before',`r${group}`,`b${group}`]:list('VERSION','before,recommended,rework,bolder');
    for (const width of list('WIDTH','390,1440').map(Number)) for (const scene of list('SCENE','inbox,ready,question,run,summary,new')) for(const version of versions) {
      if(group==='b' && scene!==(width===390?'inbox':'ready')) continue;
      const fleet = REQUEST_FLEET();
      const find = id => fleet.find(s=>s.id===id);
      const badge = find('badge');
      badge.context.attention.artifact = 'src/web/inbox.ts';
      badge.context.attention.title = 'The new count is ready to test';
      badge.contextUsage = {tokens:54000,window:200000};
      Object.assign(find('fork'), {cwd:'/src/pi-agent-hub',contextUsage:{tokens:86000,window:200000},activity:{current:{tool:'bash',detail:'npm run typecheck',at:now-2000},calls:3}});
      fleet.push(session('export',{title:'Export customer address changes to the warehouse',group:'plaza',status:'waiting',lastActivityAt:now-300000,...attention('blocked','r-export','The staging key expired. Can you renew it?')}));
      reset(['usage','board'].includes(scene)?BOARD_FLEET():scene==='new'?MOCK_LIST():fleet);
      world.theme = webThemeSheet({fixed});
      world.pending.set('lps',[POLICY]);
      world.usage = USAGE_DATA();
      world.busy.add('fork');
      say('fork','user','Does a fork keep the active branch?',now-300000);
      say('fork','assistant','**Yes.** The fork now uses the same branch as the terminal.\n\n```ts\nconst cwd = parent.cwd;\n```\n\n| Path | Result |\n|---|---|\n| Web | Passed |\n| Terminal | Passed |',now-240000);
      say('fork','user','Check the types too.',now-60000);
      work('fork','I’ll check the two entry points.',[['read',{path:'/repo/src/web/server.ts'}],['read',{path:'/repo/src/app/fork.ts'}]],now-50000);
      const height = Number(process.env.HEIGHT) || (width===390?844:900);
      const ctx = await browser.newContext({viewport:{width,height},hasTouch:width<900,reducedMotion:'reduce',deviceScaleFactor:1,colorScheme:theme==='latte'?'light':'dark', timezoneId:'UTC'});
      const p = await ctx.newPage();
      p.on('pageerror', err=>errors.push(err.message));
      p.setDefaultTimeout(5000);
      await p.clock.setFixedTime(now);
      // Static fixture: don't let the detail polling timer replace the rearranged DOM between measurement and capture.
      await p.addInitScript(()=>{ window.setInterval=()=>0; });
      try {
        await open(p, paths[scene]);
        const click = name => p.getByRole('button',{name,exact:true}).first().click();
        if(scene==='inbox') await p.locator('.answer-key').first().waitFor();
        if(scene==='ready') await p.locator('.preview-body').waitFor();
        if(scene==='question') await p.locator('#app').getByLabel('Type an answer').fill('Retest with the June sample.');
        if(scene==='run') { await p.locator('.turn-head').last().click(); await p.locator('.tool-run').first().waitFor(); }
        if(scene==='summary') { await p.locator('.ro-summary').waitFor(); if(!await p.locator('.card-body').isVisible()) await p.locator('.ro-summary').click(); }
        if(scene==='inbox') await p.locator('[data-tier="quiet"][aria-expanded="false"]').first().click();
        if(scene==='new') { await click('New session'); await p.getByRole('radio',{name:/beta/u}).check(); }
        if(scene==='palette') { await click('Search'); await palette(p).waitFor(); }
        if(scene==='help') { await click('Notifications'); await click('Help'); }
        if(scene==='board') await lanes(p).first().waitFor();
        if(scene==='usage') await usage(p).locator('.usage-bars').waitFor();
        await hubFonts(p);
        await p.mouse.move(width-1,height-1);
        await p.waitForTimeout(330);
        const css = join(here,'mock.css');
        await p.route('**/study.css',route=>route.fulfill({contentType:'text/css',body:readFileSync(css,'utf8')+(process.env.LARGE?'html{font-size:125%}':'')}));
        await p.addStyleTag({url:base+'/study.css'});
        {
          const key = `${group?group+'-':''}${version}-${theme}-${width}-${scene}`;
          if(version!=='before') await p.evaluate(`(${readFileSync(join(here,'arrange.js'),'utf8')})(${JSON.stringify({version,scene,group})})`);
          await p.waitForTimeout(170);
          await p.evaluate(async scene=>{
            await document.fonts.ready;
            window.scrollTo(0,scene==='run'?document.body.scrollHeight:0);
            for(const el of document.querySelectorAll('#side,#stage,.card-body,.sheet,dialog,.transcript')) el.scrollTop = scene==='run'&&el.id!=='side'?el.scrollHeight:0;
          },scene);
          await p.waitForTimeout(140);
          const save = (ext,value)=>writeFileSync(join(dir,key+'.'+ext),value);
          if(process.env.DOM) save('html',await p.evaluate(()=>document.body.outerHTML.replaceAll('><','>\n<')));
          const accent=await resolved(p,'--accent');
          const measures=await p.evaluate(`${readFileSync(join(here,'measure.js'),'utf8')}(${JSON.stringify(accent)})`);
          save('json',JSON.stringify(measures,null,2));
          if(measures.misses.length || measures.small.length || !measures.fits || measures.overflow.length || measures.fills.length>1) {
            if(version!=='before') errors.push(key);
            console.warn('CHECK',key,measures.misses,measures.small,measures.overflow,measures.fills);
          }
          if(!process.env.NOPIC) {
            const region = await p.evaluate(({group,scene})=>{
              const crop=(x,y,w,h)=>({x:x+scrollX,y:y+scrollY,width:w,height:h});
              const phone=innerWidth===390;
              if(group==='a') return phone?undefined:crop(0,0,448,900);
              if(group==='b') return phone?crop(0,105,390,560):crop(0,101,448,570);
              if(group==='c' && !phone) return crop(448,0,992,900);
              if(group==='d' && !phone) return scene==='question'?crop(448,0,632,778):crop(584,65,720,540);
              if(group==='e' && !phone) return scene==='ready'?crop(502,724,884,176):crop(448,712,632,188);
              if(group==='f' && scene==='palette') return phone?crop(0,0,390,355):crop(440,108,560,355);
              if(group==='f') return phone?crop(0,384,390,460):crop(420,205,600,490);
            },{group,scene});
            save('png',await p.screenshot({animations:'disabled',caret:'hide',clip:region}));
          }
          console.log(key);
        }
      } catch(e) { console.error(scene,width,e); throw e; }
      finally { await ctx.close(); }
    }
  }
  assert.deepEqual(errors,[]);
}

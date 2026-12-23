// Pictures for the gap review: each scene on the built page, then the same page with a mock edit.
// Run from a built checkout: SHOTS=$(mktemp -d) PLAYWRIGHT_CHROME=… node agent-work/tickets/web-polish-003/shots.mjs
// Same harness as web-polish-001/study.mjs: the web check's fixture server, throwaway state, a frozen clock.
// Mocks are temporary DOM and style edits on the real page. They are pictures, not product code.
import { readFileSync, writeFileSync, mkdirSync, unlinkSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const out = resolve(process.env.SHOTS);
mkdirSync(out, {recursive:true});
const temp = join(out, 'gaps-check.mjs');
const checks = readFileSync(join(root, 'scripts/web-check.mjs'), 'utf8')
  .replace('dirname(dirname(fileURLToPath(import.meta.url)))', JSON.stringify(root))
  .replace('{ channel: "chrome" }', '{ headless: true }')
  .replace('web = createWebServer({', 'web = createWebServer({ now: () => Date.now(),')
  .replace('process.exit(0);', 'process.exit(1);')
  .replace('// ---- run ----', () => `const here = ${JSON.stringify(here)};\ncheck('gap pictures', ${pictures});\n// ---- run ----`);
writeFileSync(temp, checks);
try { execFileSync(process.execPath, [temp, 'gap pictures'], {stdio:'inherit'}); }
finally { unlinkSync(temp); }

async function pictures() {
  const dir = process.env.SHOTS;
  const now = Date.UTC(2026,11,22,19,30);
  Date.now = () => now;
  const themes = process.env.THEMES_DIR || join(homedir(), '.pi/agent/git/github.com/hasit/pi-community-themes/themes');
  const fixed = webTheme(JSON.parse(readFileSync(join(themes, 'catppuccin-latte.json'))));
  const mocks = (await import(join(here, 'mocks.mjs'))).default;
  const only = process.env.ONLY?.split(',');
  const errors = [];
  for (const [name, scene] of Object.entries(mocks)) {
    if (only && !only.includes(name)) continue;
    for (const width of scene.widths) for (const version of (process.env.VERSION ?? 'now,mock').split(',')) {
      const fleet = REQUEST_FLEET();
      const find = id => fleet.find(s => s.id === id);
      const badge = find('badge');
      badge.context.attention.artifact = 'src/web/inbox.ts';
      badge.context.attention.title = 'The new count is ready to test';
      Object.assign(find('fork'), {cwd:'/src/pi-agent-hub',contextUsage:{tokens:86000,window:200000},activity:{current:{tool:'bash',detail:'npm run typecheck',at:now-2000},calls:3}});
      fleet.push(session('export',{title:'Export customer address changes to the warehouse',group:'plaza',status:'waiting',lastActivityAt:now-300000,...attention('blocked','r-export','The staging key expired. Can you renew it?')}));
      scene.fleet?.(fleet, {session, now});
      reset(fleet);
      world.theme = webThemeSheet({fixed});
      world.pending.set('lps',[POLICY]);
      world.busy.add('fork');
      say('fork','user','Does a fork keep the active branch?',now-300000);
      say('fork','assistant','**Yes.** The fork now uses the same branch as the terminal.',now-240000);
      say('fork','user','Check the types too.',now-60000);
      work('fork','I’ll check the two entry points.',[['read',{path:'/repo/src/web/server.ts'}],['read',{path:'/repo/src/app/fork.ts'}]],now-50000);
      say('q1','user','Tighten the README install steps.',now-3_700_000);
      say('q1','assistant','Done. The install section now has three steps, and the old Homebrew note is gone.',now-3_600_000);
      const temps = [];
      const repo = () => {
        // A throwaway Git repo with one changed file, so Review diff has a real patch to show.
        const cwd = mkdtempSync(join(tmpdir(), 'hub-gap-diff-'));
        temps.push(cwd);
        const git = (...args) => execFileSync('git', args, {cwd, encoding:'utf8', env:{PATH:process.env.PATH, HOME:cwd, GIT_CONFIG_NOSYSTEM:'1'}});
        mkdirSync(join(cwd,'src/web'), {recursive:true});
        const file = join(cwd,'src/web/inbox.ts');
        writeFileSync(file, 'export function requestCount(rows) {\n  return rows.length;\n}\n');
        git('init','-q'); git('add','.'); git('-c','user.name=Test','-c','user.email=test@localhost','commit','-qm','initial');
        writeFileSync(file, 'export function requestCount(rows) {\n  // Count only rows that still need you.\n  const open = rows.filter((row) => row.attention);\n  return open.length;\n}\n');
        return cwd;
      };
      scene.fixture?.({world, find, session, say, work, now, repo});
      const height = width === 390 ? 844 : 900;
      const ctx = await browser.newContext({viewport:{width,height},hasTouch:width<900,reducedMotion:'reduce',deviceScaleFactor:1,colorScheme:'light',timezoneId:'UTC'});
      const p = await ctx.newPage();
      p.on('pageerror', err => errors.push(err.message));
      p.setDefaultTimeout(5000);
      await p.clock.setFixedTime(now);
      await p.addInitScript(() => { window.setInterval = () => 0; });
      try {
        await open(p, scene.path);
        await scene.ready?.(p, width);
        await hubFonts(p);
        await p.mouse.move(width-1, height-1);
        await p.waitForTimeout(300);
        if (version === 'mock') {
          // The page's policy refuses inline style, so the mock sheet arrives as a same-origin file.
          if (scene.css) {
            await p.route('**/gap-mock.css', route => route.fulfill({contentType:'text/css', body:scene.css}));
            await p.addStyleTag({url: base+'/gap-mock.css'});
          }
          if (scene.edit) await p.evaluate(`(${scene.edit})(${width})`);
          await p.waitForTimeout(150);
        }
        // `end: 'page'` keeps the scroll position the page chose on open.
        await p.evaluate(async run => {
          await document.fonts.ready;
          if (run !== 'page') window.scrollTo(0, run ? document.body.scrollHeight : 0);
        }, scene.end ?? false);
        if (scene.scrollTo) await p.locator(scene.scrollTo).evaluate(el => el.scrollIntoView({block:'start'}));
        // The proposal's start position: the report's first line just under the sticky header.
        if (version === 'mock' && scene.mockScroll) await p.locator(scene.mockScroll).last().evaluate(el => {
          const band = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
          window.scrollTo(0, el.getBoundingClientRect().top + scrollY - band - 16);
        });
        await p.waitForTimeout(120);
        const clip = scene.clip?.(width);
        writeFileSync(join(dir, `${name}-${version}-${width}.png`), await p.screenshot({animations:'disabled', caret:'hide', clip}));
        console.log(name, version, width);
      } finally {
        await ctx.close();
        for (const dir of temps) rmSync(dir, {recursive:true, force:true});
      }
    }
  }
  assert.deepEqual(errors, []);
}

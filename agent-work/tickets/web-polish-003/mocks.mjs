// Scenes and mock edits for shots.mjs. `css` and `edit` run only for the mock picture. They change the picture, not Hub.
// Desktop crops keep the 672-pixel reading column and its margins, so the text stays legible.
const sheet = w => w === 390 ? undefined : {x:584, y:0, width:720, height:900};
const top = height => w => w === 390 ? undefined : {x:584, y:0, width:720, height};
const SKILLS = [{name:'plan-md',description:'Write a plan for a feature'},{name:'review',description:'Review finished work'},{name:'next-feature',description:'Pick the next ticket'}];

export default {
  // 1. Secondary actions read as plain text. Mock: one quiet outlined key style for every secondary action.
  buttons: { path:'/#/preview/badge', widths:[390,1440], clip:top(540),
    ready: p => p.locator('.preview-body').waitFor(),
    css: `.block-acts .btn, .handoff .block-acts .btn { border: 1px solid var(--edge) !important; padding-inline: 12px !important; border-radius: 10px; min-height: 36px !important; background: var(--paper); }
          .block-acts { gap: 8px !important; }
          .handoff .block-acts { display: flex !important; gap: 8px; }
          .composer .chip { border: 1px solid var(--edge) !important; }`,
  },
  // 2. A finished helper says only "Conversation not available". Mock: its last answer and task, kept when it stops.
  helper: { path:'/#/s/fork/a/h1', widths:[390,1440], clip:top(440),
    fleet: (fleet, {session}) => fleet.push(session('h1',{kind:'subagent',parentId:'fork',status:'stopped',agentName:'reviewer',taskPreview:'review the fork path against the terminal',piSessionId:undefined,interaction:undefined,lastActivityAt:Date.now()-180000})),
    ready: p => p.getByText('Conversation not available').waitFor(),
    edit: w => {
      const main = [...document.querySelectorAll('main, .detail, p')].find(el => el.textContent.trim() === 'Conversation not available');
      const host = main.tagName === 'P' ? main.parentElement : main;
      const t = (cls, text) => { const el = document.createElement('div'); el.className = cls; el.textContent = text; return el; };
      const article = (role, body, md) => { const a = document.createElement('article'); a.className = `turn is-${role}`; const b = t(`turn-body${md ? ' md' : ''}`, ''); for (const line of body) { const p = document.createElement('p'); p.textContent = line; b.append(p); } a.append(b); return a; };
      const note = t('notice', 'Saved when the helper stopped, 3m ago. Read only.');
      note.style.cssText = 'font-size:12.5px;margin-bottom:16px';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:20px';
      wrap.append(note, article('user', ['Review the fork path against the terminal.']),
        article('assistant', ['Both paths keep the branch. The web fork passes cwd from the parent row, and the terminal does the same in fork.ts.', 'One gap: a fork from a worktree session keeps the worktree path but not its branch name in the title. Low risk; no fix needed now.'], true));
      host.replaceChildren(wrap);
    },
  },
  // 3. The answer appears all at once. Mock: the answer grows in place while the agent writes it.
  run: { path:'/#/s/fork', widths:[390,1440], clip:sheet, end:true,
    ready: p => p.locator('.turn-line.running').first().waitFor(),
    edit: w => {
      const live = document.querySelector('.turn-line.running');
      const a = document.createElement('article'); a.className = 'turn is-assistant';
      const b = document.createElement('div'); b.className = 'turn-body md';
      const p = document.createElement('p');
      p.textContent = 'Typecheck passes. Both entry points read parent.cwd, so the fork starts on the same branch. Next I check the';
      const caret = document.createElement('span'); caret.textContent = '▍'; caret.style.cssText = 'color:var(--success);margin-left:2px';
      p.append(caret); b.append(p); a.append(b);
      live.parentElement.append(a);
      const say = live.querySelector('.activity-text'); if (say) say.textContent = 'Writing';
    },
  },
  // 4. A session with no messages shows a blank sheet. Mock: say what this session is, and offer starts.
  empty: { path:'/#/s/q2', widths:[390,1440], clip:sheet,
    fixture: ({world}) => { world.skills = SKILLS; },
    ready: p => p.waitForTimeout(800),
    edit: w => {
      const main = document.querySelector('main.detail.transcript');
      const box = document.createElement('div');
      box.style.cssText = 'display:flex;flex-direction:column;gap:14px;padding-top:24px;max-width:560px';
      const h = document.createElement('p'); h.className = 'card-quiet'; h.textContent = 'No messages yet';
      const p = document.createElement('p'); p.className = 'notice'; p.textContent = 'Pi is ready. Type a task, or start with a skill.';
      const row = document.createElement('div'); row.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px';
      for (const [name, desc] of [['/plan-md','Write a plan'],['/next-feature','Pick the next ticket'],['/review','Review finished work']]) {
        const b = document.createElement('button'); b.className = 'chip'; b.style.cssText = 'display:flex;flex-direction:column;align-items:flex-start;padding:8px 12px;height:auto;border:1px solid var(--edge);background:var(--paper)';
        const n = document.createElement('span'); n.textContent = name; n.style.color = 'var(--accent)';
        const d = document.createElement('span'); d.textContent = desc; d.style.cssText = 'color:var(--muted);font-weight:400;font-size:11.5px';
        b.append(n, d); row.append(b);
      }
      box.append(h, p, row);
      main.replaceChildren(box);
    },
  },
  // 5. Review diff today: plain grey text. Mock: the same patch in catppuccin-latte's toolDiffAdded and toolDiffRemoved, tinted.
  diff: { path:'/#/preview/badge', widths:[390,1440], clip:top(900), scrollTo:'.patch',
    fixture: ({find, repo}) => Object.assign(find('badge'), {cwd: repo()}),
    ready: async p => { await p.getByRole('button',{name:'Review diff',exact:true}).click(); await p.locator('.patch details').first().waitFor(); },
    edit: w => {
      for (const pre of document.querySelectorAll('.patch details pre')) {
        const lines = pre.textContent.split('\n');
        pre.replaceChildren(...lines.map(text => { const s = document.createElement('span'); const mark = text[0]; s.style.cssText = `display:block;${mark === '+' ? 'background:#40a02b1f;color:#40a02b' : mark === '-' ? 'background:#d20f391f;color:#d20f39' : ''}`; s.textContent = text || ' '; return s; }));
      }
      const head = document.querySelector('.patch > pre'); if (head) head.textContent = 'src/web/inbox.ts  +3 −1';
    },
  },
  // 7. A sent picture leaves no trace once Pi records the message. Mock: a small thumbnail in the bubble.
  image: { path:'/#/s/q1', widths:[390,1440], clip:top(520),
    fixture: ({world, now}) => {
      // As Pi records an image reply: text and image blocks in one user message. Hub's read keeps only the text.
      const b = world.branches.get('q1');
      b.push({type:'message', id:'img1', timestamp:new Date(now-120000).toISOString(), message:{role:'user', content:[{type:'text', text:'The header wraps on my phone. See the picture.'},{type:'image', data:'', mimeType:'image/png'}]}});
    },
    ready: p => p.getByText('The header wraps on my phone.').waitFor(),
    edit: w => {
      const bubble = [...document.querySelectorAll('.turn.is-user .turn-body')].find(el => el.textContent.includes('header wraps'));
      const shot = document.createElement('div');
      shot.style.cssText = 'width:120px;height:84px;border-radius:8px;margin-bottom:8px;background:var(--paper);border:1px solid var(--edge);display:flex;flex-direction:column;gap:6px;padding:10px;box-sizing:border-box';
      for (const [width, tone] of [['70%','var(--muted)'],['90%','var(--rule)'],['55%','var(--rule)'],['80%','var(--rule)']]) { const bar = document.createElement('span'); bar.style.cssText = `display:block;height:6px;border-radius:3px;width:${width};background:${tone}`; shot.append(bar); }
      bubble.prepend(shot);
    },
  },
  // 8. Rename is only under All actions. Mock: Rename beside Compact and Archive in the summary.
  rename: { path:'/#/s/q1', widths:[390,1440], clip:top(320),
    ready: async p => { await p.locator('.ro-summary').waitFor(); if(!await p.locator('.card-body').isVisible()) await p.locator('.ro-summary').click(); await p.locator('.card-buttons').waitFor(); },
    edit: w => {
      const row = document.querySelector('.card-buttons');
      const first = row.querySelector('.btn');
      const rename = first.cloneNode(true); rename.textContent = 'Rename…';
      first.before(rename);
    },
  },
  // 9. A long report opens at its end. Mock: it opens at its first line, under the header.
  report: { path:'/#/s/q1', widths:[390,1440], clip:sheet, end:'page', mockScroll:'.turn.is-assistant:last-of-type',
    fixture: ({world, say, now}) => {
      const parts = ['## Release check', 'All 14 checks pass on the branch. Three things need your eye before merge.', '### 1. Migration order', 'The importer now runs before the cache warm-up. On a cold start this adds about 40 seconds.', '### 2. Old config keys', 'Two keys from the 0.9 format still load, with a warning. I kept them for one more release.', '### 3. Phone layout', 'The header wraps below 360 pixels. I did not change it, because the fix moves the Back key.', '### Verification', '- Unit tests: 2,319 pass', '- Browser checks: 363 pass', '- Manual: fresh install on a clean machine', '### Rollback', 'Revert the merge commit. The importer change has no data migration, so nothing else is needed.'];
      say('q1','user','Check the release branch and report.',now-900000);
      say('q1','assistant',parts.join('\n\n'),now-600000);
    },
    ready: p => p.getByText('Release check').waitFor(),
  },
  // 6. Two keys explain nothing: the desktop "?4 ›" and the "Commit" chip. Mock: they say what they do.
  keys: { path:'/#/preview/badge', widths:[1440], clip:sheet,
    ready: p => p.locator('.preview-body').waitFor(),
    edit: w => {
      const next = document.querySelector('.next-request .key-face');
      if (next) next.textContent = 'Next request · 4 ›';
      for (const chip of document.querySelectorAll('.composer .chip')) if (chip.textContent.trim() === 'Commit') chip.textContent = '/commit';
    },
  },
};

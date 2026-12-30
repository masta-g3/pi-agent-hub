import { readFileSync, readdirSync } from 'node:fs'; import { join } from 'node:path'; import { createRequire } from 'node:module';
const root=process.argv[2]; const { webTheme, webThemeSheet } = await import(root+'/dist/src/web/theme.js');
const { chromium } = createRequire('/tmp/')(process.env.HOME+'/.pi/agent/npm/node_modules/playwright-core');
const d=process.env.HOME+'/.pi/agent/git/github.com/hasit/pi-community-themes/themes', css=readFileSync(root+'/web/app.css','utf8');
const T=[['page light','','light'],['page dark','','dark']];
for(const f of readdirSync(d).filter(f=>f.endsWith('.json'))){const t=webTheme(JSON.parse(readFileSync(join(d,f),'utf8')));if(t)T.push([f.slice(0,-5),webThemeSheet({fixed:t}).css,'dark'])}
const b=await chromium.launch({channel:'chrome'}), worst={};
for(const [n,sheet,scheme] of T){const p=await b.newPage({colorScheme:scheme});await p.setContent(`<style>${css}</style><style>${sheet}</style><body>`);
 const r=await p.evaluate(()=>{const c=document.createElement('canvas').getContext('2d',{willReadFrequently:true});const px=v=>{const i=document.createElement('i');i.style.color=v;document.body.append(i);const s=getComputedStyle(i).color;i.remove();c.fillStyle=s;c.fillRect(0,0,1,1);return[...c.getImageData(0,0,1,1).data].slice(0,3)};
  const L=p=>{const f=p.map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*f[0]+.7152*f[1]+.0722*f[2]};const C=(a,b)=>{const[x,y]=[L(px(a)),L(px(b))].sort((m,n)=>n-m);return(x+.05)/(y+.05)};
  const min=(bg,l)=>Math.min(...l.map(t=>C(`var(--${t})`,bg)));const tones=['ink','on-muted','on-success','on-warning','on-error','on-link'];
  const choice='color-mix(in srgb, var(--accent) 12%, var(--paper))';const tiles=[];
  for(let i=0;i<10;i++){const e=document.createElement('span');e.className='tile slot-'+i;document.body.append(e);const s=getComputedStyle(e);tiles.push(C(s.color,s.backgroundColor));e.remove()}
  return {'text on the open row':min('var(--picked)',tones),'text on the open card':min('var(--picked-card)',tones),'open row edge':C('var(--accent)','var(--picked)'),'open card outline':C('var(--accent)','var(--picked-card)'),
   'open row vs list':C('var(--picked)','var(--rail)'),'open card vs other cards':C('var(--picked-card)','var(--paper)'),'text on the chosen answer':min(choice,['ink','on-muted','text']),'chosen answer outline':C('var(--accent)','var(--paper)'),'reply box edge':C('var(--edge)','var(--paper)'),'tile letters':Math.min(...tiles)}});
 for(const[k,v]of Object.entries(r))if(!worst[k]||v<worst[k][0])worst[k]=[v,n];await p.close()}
console.log(T.length+' themes');for(const[k,[v,n]]of Object.entries(worst))console.log(`| ${k} | ${v.toFixed(2)} | ${n} |`);await b.close();

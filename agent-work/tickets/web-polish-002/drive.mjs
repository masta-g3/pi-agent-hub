import {mkdirSync,writeFileSync,appendFileSync,readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {setTimeout as sleep} from 'node:timers/promises';
import {flows} from './flows.mjs';
import {sample,summary} from './measure.mjs';

function reject(publicMessage) { throw Object.assign(Error(publicMessage),{publicMessage}); }

// A label can be aimed at only if it has a point inside the current viewport and is not covered by another control.
export function aim(label) {
  const root = document.querySelector('dialog[open]') ?? document;
  const controls='button,a,input:not([type=hidden]),select,textarea,label,summary,[role=option],[role=button],[role=tab]';
  const disabled = el => el.matches(':disabled,[aria-disabled=true]') || Boolean(el.control?.disabled);
  if (label && typeof label==='object') {
    const el=document.elementFromPoint(label.x,label.y)?.closest(controls);
    return el && root.contains(el) ? {...label,disabled:disabled(el)} : undefined;
  }
  const items = [];
  const norm = s => s?.replace(/\s+/g,' ').trim().toLowerCase();
  for (const el of root.querySelectorAll(controls)) {
    const box=el.getBoundingClientRect();
    if (!box.width || !box.height || box.bottom<=0 || box.top>=innerHeight || box.right<=0 || box.left>=innerWidth) continue;
    const x=(Math.max(0,box.left)+Math.min(innerWidth,box.right))/2;
    const y=(Math.max(0,box.top)+Math.min(innerHeight,box.bottom))/2;
    if (!el.contains(document.elementFromPoint(x,y))) continue;
    const name=el.getAttribute('aria-label');
    const text=el.innerText?.trim();
    const labels=[name,text,el.placeholder,el.title].filter(Boolean).map(norm);
    if (!label) {
      if (name && !text && name.length<=32 && el.tagName==='BUTTON') items.push(name);
    } else if (labels.some(s=>s.includes(norm(label)))) items.push({el,x,y,exact:labels.includes(norm(label)),disabled:disabled(el)});
  }
  if (!label) return [...new Set(items)].slice(0,8);
  const exact=items.filter(t=>t.exact);
  // A field and the label around it are one target.
  const matches=(exact.length ? exact : items).filter((t,_,all)=>!all.some(other=>other!==t && t.el.control===other.el));
  if (matches.length>1) return {ambiguous:true};
  if (!matches[0]) return undefined;
  const {el,...target}=matches[0];
  return target;
}

// Draw on a blank page so replay cannot touch the app, move its clock or generate input.
export async function replay({images,width}) {
  const canvas = document.createElement('canvas');
  canvas.width=240; canvas.height=160;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.imageSmoothingQuality='high';
  const load = async i => {
    const img=new Image(); img.src='data:image/jpeg;base64,'+images[i]; await img.decode(); return img;
  };
  // Compare small versions to avoid picking six copies of a still screen with a blinking caret or spinner.
  const distinct=[];
  let prev;
  for (let i=0;i<images.length;i++) {
    ctx.drawImage(await load(i),0,0,240,160);
    const pixels=ctx.getImageData(0,0,240,160).data;
    let changed=0;
    if (prev) for (let k=0;k<pixels.length;k+=4) {
      if (Math.abs(pixels[k]-prev[k])+Math.abs(pixels[k+1]-prev[k+1])+Math.abs(pixels[k+2]-prev[k+2])>50) changed++;
    }
    if (!prev || changed>=22) { distinct.push(i); prev=pixels; }
  }
  if (distinct.length>1) distinct[distinct.length-1]=images.length-1;
  const indices=distinct.length<=6 ? distinct : Array.from({length:6},(_,i)=>distinct[Math.round(i*(distinct.length-1)/5)]);
  const frames=await Promise.all(indices.map(load));
  const cols=width===390 ? frames.length : Math.min(width===820 ? 3 : 2,frames.length);
  const size=width===390 ? 328 : width===820 ? 550 : 900;
  const scale=Math.min(1,size/Math.max(...frames.map(img=>img.width)));
  const w=Math.ceil(Math.max(...frames.map(img=>img.width))*scale);
  const h=Math.ceil(Math.max(...frames.map(img=>img.height))*scale);
  canvas.width=(w+6)*cols; canvas.height=(h+32)*Math.ceil(frames.length/cols);
  ctx.fillStyle='#25262a'; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#fff'; ctx.font='bold 20px sans-serif'; ctx.textAlign='center'; ctx.imageSmoothingQuality='high';
  frames.forEach((img,i)=>{
    const x=(i%cols)*(w+6)+3, y=Math.floor(i/cols)*(h+32);
    ctx.fillText(String(i+1),x+w/2,y+21);
    ctx.drawImage(img,x+(w-img.width*scale)/2,y+27,img.width*scale,img.height*scale);
  });
  return {indices,data:canvas.toDataURL('image/jpeg',0.91).split(',')[1]};
}

// The large picture is the last frame. Right strip: before, early and late; the complete film stays in the run.
function picture(path,final,frames,view) {
  const scale = Math.min(1,960/view.width,760/view.height);
  const w = Math.round(view.width*scale), h = Math.round(view.height*scale);
  const thumbW = Math.min(260,Math.round(w*0.36)), thumbH=Math.floor(h/3);
  const strip = [frames[0],frames[Math.floor(frames.length/3)],frames[Math.floor(2*frames.length/3)]];
  const args = [final,'-resize',`${w}x${h}!`,'(',...strip.flatMap(f=>['(',f.file,'-resize',`${thumbW}x${thumbH}`,'-background','#222','-gravity','center','-extent',`${thumbW}x${thumbH}`,')']),'-append',')','-gravity','north','+append','-quality','87',path];
  execFileSync('magick',args);
  return scale;
}

export async function drive({fixture:f,seed,out,width,theme}) {
  const viewport={width,height:width===390?844:width===820?1024:900};
  let page,context,cdp,story,scale=1,step=0,active=false,lastShot=0,number=0,restingSince=0;
  const log = (name,data) => appendFileSync(`${out}/${name}.jsonl`,JSON.stringify(data)+'\n');
  const frames=[], films=new Map();
  let inputTime=0;
  mkdirSync(`${out}/frames`);
  const image=execFileSync('magick',['-size','240x160','xc:#e5f6ff','-fill','#267ad5','-draw','circle 82,40 106,40','-fill','#538c45','-draw','ellipse 126,170 160,85 0,360','png:-']);
  function keep(data,tag) {
    const file=`${out}/frames/${String(++number).padStart(6,'0')}.jpg`;
    writeFileSync(file,data,'base64');
    lastShot=Date.now();
    const frame={file,at:lastShot,step,tag};
    log('film',frame);
    frames.push(frame);
    return frame;
  }
  const still = async tag => keep((await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:88})).data,tag);
  async function setup(n) {
    if (!flows[n]) reject('Use an assigned goal number.');
    await context?.close(); f.resume();
    story=seed(n);
    context=await f.browser.newContext({viewport,hasTouch:width<900,colorScheme:theme==='latte'?'light':'dark'});
    await context.route('**/*',route => new URL(route.request().url()).origin===f.base ? route.continue() : route.abort());
    page=await context.newPage();
    page.setDefaultTimeout(3500);
    page.on('pageerror',err=>log('errors',{step,error:err.message}));
    const tab=page, stream=await context.newCDPSession(tab);
    cdp=stream;
    stream.on('Page.screencastFrame',({sessionId,data})=>{
      void stream.send('Page.screencastFrameAck',{sessionId}).catch(err=>{if(!tab.isClosed()) console.error(err);});
      const interval = active ? (Date.now()-inputTime<300 ? 0 : 80) : Date.now()-restingSince<15000 ? 650 : 5000;
      if (Date.now()-lastShot>=interval) keep(data,active?'during':'between');
    });
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:76});
    const path=flows[n][0];
    await page.goto(f.base+(path==='/'?'/':'/#'+path));
    await f.hubFonts(page);
    await page.waitForFunction(() => document.querySelector('.band') && !document.querySelector('.stale'));
  }
  return async (action,args) => {
    const text=args.join(' ');
    if (!page && action!=='open') reject('Open a goal first.');
    if (action==='replay') {
      const entry=films.get(text ? Number(text) : step);
      if (!entry) reject('Choose a picture number from this goal.');
      if (!entry.replay) {
        const studio=await f.browser.newPage();
        try {
          const images=entry.frames.map(frame=>readFileSync(frame.file,'base64'));
          const {indices,data}=await studio.evaluate(replay,{images,width});
          entry.replay=entry.path.replace('.jpg','-replay.jpg');
          writeFileSync(entry.replay,data,'base64');
          log('replays',{path:entry.replay,files:indices.map(i=>entry.frames[i].file)});
        } finally { await studio.close(); }
      }
      return entry.replay;
    }
    let view=page?.viewportSize();
    const pointAt = (a,b) => ({x:Math.round(Number(a)/scale),y:Math.round(Number(b)/scale)});
    let point=view && {x:Math.round(view.width*(view.width>=900?0.66:0.5)),y:Math.round(view.height/2)};
    if (action==='tap') {
      point=text && await page.evaluate(aim,/^\d+ \d+$/.test(text) ? pointAt(...text.split(' ')) : text);
      if (!point) reject('Nothing to tap there. Try visible words or a point in the large picture.');
      if (point.ambiguous) reject('More than one match. Tap a point in the large picture.');
      if (point.disabled) reject('That control is disabled.');
    } else if (['type','key'].includes(action)) {
      point=await page.evaluate(()=>{
        const el=document.activeElement;
        if (el===document.body) return null;
        const r=el.getBoundingClientRect(); return {x:r.left+r.width/2,y:r.top+r.height/2};
      }) ?? point;
      if (action==='type' && !await page.evaluate(()=>document.activeElement.matches('textarea,input:not([type=radio]),[contenteditable]'))) reject('Tap a text field first.');
    } else if (action==='scroll' && args.length===3) point=pointAt(...args.slice(1));
    else if (action==='offline'||action==='online') point={x:view.width-90,y:35};
    else if (action==='attach') point={x:Math.round(view.width*0.55),y:view.height-85};
    const wait = action==='wait' ? Number(args[0] ?? 2) : 0;
    if (action==='wait' && (!Number.isInteger(wait)||wait<1||wait>5)) reject('Wait takes one to five whole seconds.');
    const actionStart=Date.now();
    const between=frames.filter(f=>f.tag==='between');
    frames.length=0;
    step++; active=true;
    const path=`${out}/${String(step).padStart(3,'0')}.jpg`;
    const samples=[];
    const measure=async()=>{
      const s=await page.evaluate(sample,{point,anchor:samples[0]?.anchor});
      samples.push(s);
    };
    try {
      if (action==='open') {
        await setup(Number(text));
        films.clear();
        view=page.viewportSize();
        point={x:Math.round(view.width/2),y:Math.round(view.height/2)};
      } else {
        await still('before');
        await measure();
      }
      const startEvents=story.events.length;
      const inputAt=Date.now();
      inputTime=inputAt;
      switch(action) {
        case 'open': case 'look': case 'wait': break;
        case 'tap': await (width<900?page.touchscreen.tap(point.x,point.y):page.mouse.click(point.x,point.y)); break;
        case 'type': await page.keyboard.insertText(text);break;
        case 'key': await page.keyboard.press(text); break;
        case 'back': await page.evaluate(()=>history.back()); break;
        case 'scroll': {
          const dy={up:-0.65*view.height,down:0.65*view.height}[args[0]] ?? Number(args[0]);
          if (!Number.isFinite(dy)) reject('Scroll up or down.');
          await page.mouse.move(point.x,point.y); await page.mouse.wheel(0,Math.round(dy));break;
        }
        case 'rotate': await page.setViewportSize({width:view.height,height:view.width}); break;
        case 'attach': {
          const picker=page.locator('input[type=file]');
          if (await picker.count()!==1) reject('There is no image picker here.');
          await picker.setInputFiles({name:'landscape.png',mimeType:'image/png',buffer:image});break;
        }
        case 'offline': f.stall();break;
        case 'online': f.resume();break;
        default: reject('Unknown action. See the brief.');
      }
      // Run story time only in the input window, then let the real page finish its own transitions and polls.
      const duration = {open:0,look:0,wait:1000*wait,offline:11000,online:3600}[action] ?? 600;
      let advanced=0, until=inputAt+duration+250;
      do {
        const elapsed=Date.now()-inputAt;
        while (advanced+200<=Math.min(elapsed,duration)) { story.tick(200); advanced+=200; }
        await measure();
        if (story.events.length>startEvents) until=Math.max(until,inputAt+duration+1650);
        if (Date.now()>=until && advanced>=duration) break;
        await sleep(55);
      } while (true);
      const last=await still('final');
      view=page.viewportSize();
      const film=frames.filter(f=>f.at>=actionStart && f.tag!=='between');
      const start=film.findIndex(frame=>frame.tag==='before');
      films.set(step,{path,frames:film.slice(Math.max(0,start),film.indexOf(last)+1)});
      if (between.length>0 && action!=='open') film.unshift(between[0]);
      scale=picture(path,last.file,film,view);
      const state=story.state();
      const metrics=summary(samples);
      if (action==='scroll'||action==='key'&&/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End)$/.test(text)) metrics.jump=null;
      log('actions',{step,path,action,args,inputAt,point,view,scale,first:film[0].file,last:last.file,metrics,events:story.events.slice(startEvents),state});
      log('samples',{step,samples});
      const icons=await page.evaluate(aim,null);
      return [path,icons.length?'Icons: '+icons.join(' · '):'',action==='open'?flows[Number(text)][1]:''].filter(Boolean).join('\n');
    } finally { active=false; restingSince=Date.now(); }
  };
}

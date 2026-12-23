(accent => {
  const $ = s=> document.querySelector(s);
  const all = s=> [...document.querySelectorAll(s)];
  const box = el=>el.getBoundingClientRect();
  const visible = el=> el && el.checkVisibility({visibilityProperty:true,opacityProperty:true}) && box(el).width && box(el).height;
  const css = el=>getComputedStyle(el);
  const rgb = s=>s.match(/[\d.]+/g).map((n,i)=>Number(n)*(s.startsWith('color(srgb ') && i<3 ? 255 : 1));
  const mix = (top, base)=>base.map((c,i)=> c+((top[i]??c)-c)*(top[3]??1));
  const lum = c=>c.reduce((n,v,i)=>n+[.2126,.7152,.0722][i]*(v<=10.31475?v/3294.6:((v/255+.055)/1.055)**2.4),0);
  const ratio = (ink,base)=>{ const a=lum(base)+.05,b=lum(mix(rgb(ink),base))+.05; return Math.max(a/b,b/a); };
  const backdrop = el=>!el?[255,255,255]:mix(rgb(css(el).backgroundColor),backdrop(el.parentElement));
  const rect = el=>[box(el).x,box(el).right,box(el).y,box(el).bottom].map(Math.round);
  const name = el=>el.className||el.tagName;
  const rects={};
  for(const s of ['#stage','.list-band','.list-dock','.key-foot','.tier-head','.row-main','.outcome','.head','.ask-keys','#app .band','#app .band-name','.readout','.ro-state','.preview-headline','.preview-copy','.ev','.handoff','.block','.ask','.option','.typed','.q-foot','.block-acts','.intro','.turn.is-assistant .turn-body','.md-code','.tool-run','.dock','.compose','.card-host','dialog','.grabber','.sheet h2','.repos','.sheet .field','.sheet-foot']) {
    const e=all(s).find(visible); if(e) rects[s]=rect(e);
  }
  const m={rects,layout:$('.card-host')&&css($('.card-host')).getPropertyValue('--card-place').trim(),
    fits:document.documentElement.scrollWidth<=innerWidth, text:22,edge:22,misses:[],small:[],fills:[],overflow:[]};
  const check=(el,color,bg,key,min)=>{
    const value=ratio(color,bg);
    if(!Number.isFinite(value)) throw Error(color);
    if(value<m[key]) {m[key]=value;m[key+'At']=[name(el),color,bg];}
    if(value<min) m.misses.push([name(el),key,value]);
  };
  const dialog = $('dialog[open]');
  for(const el of all(dialog?'dialog[open],dialog[open] *':'body *').filter(visible)) {
    const st=css(el), b=box(el), bg=backdrop(el);
    if(el.matches('.sr, .sr *')) continue;
    if(el.matches('button, a[href], textarea,input:not([type=radio]),.option,summary,[role=option]') && !el.disabled && (b.width<43.99 || b.height<43.99)) m.small.push([name(el),b.width,b.height]);
    if(el.matches('button,.chip,.option') && st.backgroundColor===accent) {m.fills.push(name(el));check(el,st.backgroundColor,backdrop(el.parentElement),'edge',3);}
    if(el.clientWidth && el.scrollWidth>el.clientWidth+1 && (/scroll|auto/.test(st.overflowX)||el.matches('.next-key,.ro-model,.ro-tag,.ro-summary,.quota-left,.foot-key,.send,.chip'))) m.overflow.push([name(el),el.clientWidth,el.scrollWidth]);
    if([...el.childNodes].some(n=>n.nodeType===3 && n.textContent.trim()) || el.matches('input:not([type=radio]),textarea,.icon')) check(el,st.color,bg,'text',4.5);
    if(el.matches('input[placeholder],textarea[placeholder]')) check(el,getComputedStyle(el,'::placeholder').color,bg,'text',4.5);
    if(el.matches('.option input,.field:not(textarea),.btn,.send,.compose,.next-key,.chip,.key-face') && !el.disabled && parseFloat(st.borderLeftWidth) && rgb(st.borderLeftColor)[3]!==0) check(el,st.borderLeftColor,backdrop(el.parentElement),'edge',3);
    if(el.matches('.state-dot,.meter .on,.fleet-cells i,.icon,.ro-glyph')) check(el,el.matches('.icon,.ro-glyph')?st.color:st.backgroundColor,backdrop(el.parentElement),'edge',3);
  }
  m.visibleText=all(dialog?'dialog[open] *':'body *').filter(visible).flatMap(el=>[...el.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim())).filter(Boolean).sort();
  m.actions=all(dialog?'dialog[open] button,dialog[open] input':'a,button,input,textarea,summary').filter(visible).map(el=>el.getAttribute('aria-label')||el.innerText||el.value).sort();
  m.tool=all('.activity-text').filter(visible).map(el=>[el.clientWidth,el.scrollWidth]);
  const stop=rects['.key-foot']?.[2]??rects['.list-dock']?.[2]??innerHeight;
  const rows=all('.list .row').filter(visible);
  m.requests=rows.filter(el=>el.matches('.plate') && box(el).bottom<=stop && box(el).top>=rects['.list-band'][3]).length;
  m.titles=rows.map(row=>row.querySelector('.title')).filter(visible).map(e=>{
    let width=box(e).width;
    const r=document.createRange();r.selectNodeContents(e);
    return Math.min(e.textContent.length,Math.floor(width*e.textContent.length/r.getBoundingClientRect().width + .01)-(e.scrollWidth>e.clientWidth?1:0));
  });
  if(rects['.dock']) m.lines=+( (rects['.dock'][2]-rects['#app .band'][3]) / (parseFloat(css(document.documentElement).fontSize)*(innerWidth>=760?1:.9375)*1.6) ).toFixed(1);
  m.colors=Object.fromEntries(['page','band','plate','text','accent','muted','warning','edge'].map(k=>[k,css(document.body).getPropertyValue('--'+k).trim()]));
  return m;
})

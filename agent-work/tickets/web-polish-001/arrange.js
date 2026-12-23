function arrange({version,scene,group}) {
  const $=s=>document.querySelector(s);
  const data=document.body.dataset;
  const move=(el,parent,first=false)=>{
    if(el&&parent) first?parent.prepend(el):parent.append(el);
  };
  const make=(tag,cls,parent)=>{
    const el=document.createElement(tag);el.className=cls;parent.append(el);return el;
  };
  const recommended={a:'r',b:'b',c:'b',d:'b',e:'b',f:'r'};
  for(const g of Object.keys(recommended)) if(!group||g===group) data[g]=version==='recommended'?recommended[g]:version[0];
  data.scene=scene;
  // Preserve existing native controls; only move them inside the static fixture.
  if(data.a){
    for(const el of document.querySelectorAll('.foot-key')) move(el.querySelector('kbd'),el);
    if(data.a==='b' && innerWidth>=900) move($('.quota'),$('.list-band .band-row'));
  }
  if(data.c&&$('#app > .detail')){
    const band=$('#app .band'), row=band.querySelector('.band-row');
    move($('.intro'),$('.band-id'));
    const read=$('.readout')||make('div','readout preview-readout',band);
    move($('.preview-band .band-row .ro-state'),read,true);
    const card=$('.card-host');
    if(card&&innerWidth>=1440){
      // Only Summary is explicitly expanded in this fixture. Other facts and actions stay on the title disclosure.
      const expanded=scene==='summary';
      card.classList.toggle('study-open',expanded);
      const title=$('.band-id');
      title.setAttribute('aria-expanded',String(expanded));
      const marker=$('.ro-chev');
      move(marker,title.querySelector('.band-name-row'));
      if(!expanded){
        const actions=$('.card-host .all-actions');
        actions.firstChild.textContent='Actions';
        move(actions,row.querySelector('.next-slot')||row,true);
      }
    }
    if($('.preview-actions')){
      const strip=make('div','study-links',$('.preview-body'));
      move($('.preview-details'),strip);move($('.preview-actions'),strip);
    }
  }
  if(data.d&&$('.qform')){
    // Keep the question index separate from the answer tally. Either can change while the other stays fixed.
    const count=$('.q-count');
    if(count?.textContent) {
      const pos=$('.q-pos');
      pos.textContent=pos.textContent.replace(' · ','  ');
      const tally=make('span','study-tally',$('.q-head'));
      tally.textContent=count.textContent.replace(/ of \d+/,'');
    }
    if(innerWidth<760){
      move($('.q-note'),$('.qform').closest('.request').querySelector('.block-acts'),true);
      const next=$('.dock .dock-bar .next-key');
      if(next){
        next.textContent=next.textContent.replace('Next','Next request');
        move(next,$('#app .readout'));
        move($('.dock .mode-key'),$('.dock .dock-form .q-send'),true);
      }
    }
  }
  if(data.e){
    const compose=$('.dock .compose:not([hidden])');
    if(compose){
      const next=$('.dock .dock-bar .next-key');
      if(next && innerWidth<760) {
        if(!$('.ro-ctx')) next.textContent=next.textContent.replace('Next','Next request');
        move(next,$('#app .readout')||$('#app .preview-band .band-row'));
      }
    }
  }
  if(data.f&&scene==='new') $('dialog .sheet-foot .quiet').textContent='Cancel';
  if($('#app > .band')) document.documentElement.style.setProperty('--band-h',`${$('#app > .band').offsetHeight}px`);
  window.dispatchEvent(new Event('resize'));
}

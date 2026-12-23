// Executed in Chromium. Follow the same text, not the same document offset or element instance.
export function sample({point, anchor}) {
  const ms = Math.round(performance.now());
  const {x, y} = point;
  const main = document.querySelector('dialog[open]') ?? document.querySelector('#app') ?? document.body;
  const pane = document.elementFromPoint(x,y)?.closest('dialog,#side,#app') ?? main;
  const inView = r => r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const clock = '.age,.activity-time,time,.usage-age,.sr,[aria-hidden="true"]';
  const focus = document.activeElement;
  const field = focus?.matches('input:not([type=radio]):not([type=checkbox]),textarea,[contenteditable]')
    ? focus.dataset.focus || focus.getAttribute('aria-label') || focus.placeholder || focus.tagName : null;
  // Fingerprint visible feedback close to the aim point; ignore clocks, the caret, focus and unrelated fleet updates.
  const local = [];
  const walker = document.createTreeWalker(pane, NodeFilter.SHOW_ELEMENT);
  const lines = [];
  for (let el = walker.currentNode; el; el = walker.nextNode()) {
    if (el.closest(clock)) continue;
    const control = el.matches('button,input,textarea,[role=option]');
    for (const node of el.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (inView(r) && r.right > x-260 && r.left < x+260 && r.bottom > y-115 && r.top < y+115)
        local.push([node.data.slice(0,140),Math.round(r.left),Math.round(r.top)]);
      if (!el.closest('p,.turn-body,.line-text,.title,.q-head,.option-label,li,.pre') || node.length < 5) continue;
      if (anchor && anchor.text !== node.data) continue;
      if (!anchor && !inView(r)) continue;
      // Pick a word near the middle of the reading pane, not the top of a potentially very long paragraph.
      let offset = anchor?.offset ?? 0;
      if (!anchor && r.height > 48) {
        const caret = document.caretRangeFromPoint(r.left + 5, Math.max(r.top + 5, Math.min(innerHeight * 0.45, r.bottom - 5)));
        if (caret?.startContainer === node) offset = Math.min(node.length-1, caret.startOffset);
      }
      range.setStart(node,offset); range.setEnd(node,offset+1);
      const word = range.getBoundingClientRect();
      if (!word.height || (!anchor && (!inView(word) || !el.contains(document.elementFromPoint(word.left+1,word.top+3))))) continue;
      lines.push({text:node.data,offset,y:Math.round(word.top),x:Math.round(word.left)});
    }
    if (!control) continue;
    const r = el.getBoundingClientRect();
    if (inView(r) && r.right > x-260 && r.left < x+260 && r.bottom > y-115 && r.top < y+115)
      local.push([el.getAttribute('aria-label'),el.value,el.disabled,el.checked,el.getAttribute('aria-expanded'),el.getAttribute('aria-selected')]);
  }
  const score = line => Math.abs(line.y - (anchor?.y ?? innerHeight*0.45)) + Math.abs(line.x - (anchor?.x ?? x))/4;
  const line = lines.sort((a,b) => score(a)-score(b))[0];
  return {ms, local:JSON.stringify(local), field, anchor:line, scroll:Math.round(scrollY), url:location.hash};
}

export function summary(samples) {
  const start = samples[0];
  const response = samples.find(s => s.local !== start.local || s.url !== start.url);
  const comparable = samples.filter(s => start.anchor && s.url === start.url && s.anchor?.text === start.anchor.text);
  return {
    responseMs:response ? response.ms-start.ms : null,
    jump:Math.max(0,...comparable.map((s,i) => Math.abs(s.anchor.y-comparable[Math.max(0,i-1)].anchor.y))),
    lostFocus:Boolean(start.field && samples.some(s => s.field !== start.field)),
  };
}

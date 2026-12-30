// DOM-only schematic and service board; no world actions or mutable game state.
export function renderArrivalTerminal(root,{page,model,selected,el,t,onSelect}){
 root.replaceChildren();
 const text=(key)=>t('arrival.info.ui.'+key);
 if(page==='locked'){
  const screen=el('section','arrival-locked-screen');
  screen.appendChild(el('span','arrival-board-id','GRAILOS / R-7'));
  screen.appendChild(el('div','arrival-lock-symbol',''));
  screen.appendChild(el('span','arrival-lock-code',text('lockedCode')));
  screen.appendChild(el('h3','arrival-lock-title',text('lockedTitle')));
  screen.appendChild(el('p','arrival-lock-instruction',text('lockedInstruction')));
  root.appendChild(screen);return;
 }
 if(!model){root.appendChild(el('p','arrival-info-empty',text('unavailable')));return;}
 const button=(label,id,cls='arrival-point-choice')=>{
  const b=el('button',cls,label);b.type='button';b.dataset.point=id;b.setAttribute('aria-pressed',String(selected===id));
  b.addEventListener('click',()=>onSelect(id));return b;
 };
 const status=(id)=>text('status.'+id),name=(id)=>text('point.'+id);
 const add=(parent,tag,cls,value)=>{const n=el(tag,cls,value);parent.appendChild(n);return n;};
 const header=add(root,'header','arrival-board-head');
 add(header,'span','arrival-board-id','GRAILOS / R-7');
 add(header,'span','arrival-board-state',status(model.registered?'registered':'unregistered'));
 if(page==='navigation'){
  const body=add(root,'div','arrival-board-grid'),mapCol=add(body,'section','arrival-map-col'),side=add(body,'aside','arrival-board-side');
  add(mapCol,'h3','arrival-board-heading',text('schematic'));
  const map=add(mapCol,'div','arrival-schematic');map.style.aspectRatio=String(model.aspect);
  const mark=(node,p)=>{node.style.left=p.x+'%';node.style.top=p.y+'%';};
  // Walls are transformed in the room aspect ratio, not a square screen.
  for(const w of model.walls){
   const n=add(map,'i','arrival-map-wall');
   mark(n,w.from);n.style.width=Math.hypot(w.to.x-w.from.x,(w.to.y-w.from.y)/model.aspect)+'%';
   n.style.transform='rotate('+Math.atan2((w.to.y-w.from.y)/model.aspect,w.to.x-w.from.x)+'rad)';
  }
  const here=add(map,'span','arrival-map-origin',text('here'));mark(here,model.origin);
  for(const d of model.destinations){
   const b=button(String(d.number),d.id,'arrival-map-pin');b.title=name(d.id);b.setAttribute('aria-label',name(d.id));mark(b,d);map.appendChild(b);
  }
  const current=model.destinations.find(d=>d.id===selected)||model.destinations[0];
  if(current){
   add(side,'h3','arrival-board-heading',name(current.id));
   add(side,'span','arrival-status-chip',status(current.status));
   add(side,'strong','arrival-distance',current.distance.toFixed(1)+' '+text('meters'));
   add(side,'small','arrival-distance-label',text('direct'));
  }
  const list=add(side,'div','arrival-point-list');
  for(const d of model.destinations){
   const b=button(d.number+'  '+name(d.id),d.id);add(b,'small','arrival-point-status',status(d.status));list.appendChild(b);
  }
 }else{
  add(root,'h3','arrival-board-heading',text('transport'));
  const card=add(root,'section','arrival-transport-card');
  add(card,'strong','arrival-carrier','SOLTRANS');
  add(card,'span','arrival-status-chip',text('noSchedule'));
  add(card,'small','arrival-distance-label',text('carrierInfo'));
  if(model.destinations.some(d=>d.id==='baggage'))card.appendChild(button(text('locateBaggage'),'baggage'));
 }
}

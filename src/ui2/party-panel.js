// Peaceful portrait rail. Core/engine check current room, proximity and
// availability again; nothing in a DOM drop can change a remote group.
export function partyDropIntent(members, sourceId, targetId = null) {
  const active = members.find(m => m.active), source = members.find(m => m.id === sourceId);
  if (!active?.groupId || !source?.groupId || source.roomId !== active.roomId) return null;
  if (targetId === null) {
    return members.filter(m => m.groupId === source.groupId).length > 1
      ? {source:source.id,target:null} : null;
  }
  const target = members.find(m => m.id === targetId);
  return target?.groupId && target.roomId === active.roomId && source.groupId !== target.groupId
    ? {source:source.id,target:target.id} : null;
}

export function portraitGroups(members) {
  const groups = new Map();
  for (const member of members) {
    if (!groups.has(member.groupId)) groups.set(member.groupId, []);
    groups.get(member.groupId).push(member);
  }
  return [...groups.values()];
}

// Same five authored patterns as interaction.js companionOffset; normalized
// schematic of a leader and three companions, not a second movement rule.
export function formationDiagram(id, count=4) {
  const points = [{x:0,y:0,leader:true}], n = Math.max(0,count-1);
  for(let j=0;j<n;j++){
    const mid=j-(n-1)/2, row=Math.floor(j/2)+1;
    let side,back;
    if(id==='column') {side=0;back=j+1;}
    else if(id==='wedge') {side=(j%2===0?-1:1)*row*.6;back=row;}
    else if(id==='circle') {const a=j/Math.max(1,n)*Math.PI*2+Math.PI;side=Math.sin(a);back=-Math.cos(a);}
    else if(id==='spread') {side=mid*1.1;back=1;}
    else {side=Math.sin(mid*.55);back=1;}
    points.push({x:side,y:back,leader:false});
  }
  const minX=Math.min(...points.map(p=>p.x)),maxX=Math.max(...points.map(p=>p.x));
  const minY=Math.min(...points.map(p=>p.y)),maxY=Math.max(...points.map(p=>p.y));
  const scale=68/Math.max(1.3,maxX-minX,maxY-minY);
  return points.map(p=>({x:50+(p.x-(minX+maxX)/2)*scale,y:50+(p.y-(minY+maxY)/2)*scale,leader:p.leader}));
}

export function mountPartyPanel(host,actions,roomName,translate){
  const make=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e;};
  const button=(text,cls)=>{const b=make('button',cls,text);b.type='button';return b;};
  const rail=make('aside','h2d__party-rail');
  rail.id='partyRail';rail.hidden=true;rail.setAttribute('aria-label',translate('party.title'));
  const rows=make('div','h2d__party-groups'),detach=make('div','h2d__party-drop',translate('party.detach_target'));
  const hint=make('div','h2d__party-hint');hint.setAttribute('role','status');
  detach.hidden=true;
  rail.append(rows,detach,hint);host.appendChild(rail);
  let signature='',dragId=null,busy=false;
  const data=()=>actions.getParty?.()||[];
  function endDrag(){
    dragId=null;delete rail.dataset.dragging;delete detach.dataset.over;detach.hidden=true;
  }
  function startDrag(event,member){
    if(busy){event.preventDefault();return;}
    dragId=member.id;rail.dataset.dragging=dragId;
    detach.hidden=!partyDropIntent(data(),dragId,null);
    if(event.dataTransfer){event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',dragId);}
  }
  async function perform(source,target){
    const intent=partyDropIntent(data(),source,target);endDrag();
    if(!intent||busy)return false;
    busy=true;hint.textContent='';
    try {
      const ok=await actions.movePartyMember?.(intent.source,intent.target);
      if(!ok)hint.textContent=translate(target===null?'party.unavailable':'party.join_near');
      return !!ok;
    } finally {busy=false;refresh(true);}
  }
  function bindDrop(node,target){
    node.addEventListener('dragover',event=>{
      if(!dragId||!partyDropIntent(data(),dragId,target))return;
      event.preventDefault();event.stopPropagation();
      if(event.dataTransfer)event.dataTransfer.dropEffect='move';
      node.dataset.over='true';
    });
    node.addEventListener('dragleave',()=>{delete node.dataset.over;});
    node.addEventListener('drop',event=>{
      if(!dragId||!partyDropIntent(data(),dragId,target))return;
      event.preventDefault();event.stopPropagation();
      delete node.dataset.over;const source=dragId;void perform(source,target);
    });
  }
  bindDrop(detach,null);
  function refresh(force=false){
    const members=data(),active=members.find(m=>m.active);
    rail.hidden=!active?.groupId||members.length<2;
    if(rail.hidden){endDrag();signature='';return false;}
    if(dragId)return true;
    const sig=JSON.stringify(members);
    if(!force&&sig===signature)return true;
    signature=sig;rows.replaceChildren();
    for(const [index,group] of portraitGroups(members).entries()){
      const remote=group[0].roomId!==active.roomId;
      const box=make('div','h2d__party-group'+(remote?' remote':'')+(group.length>1?' linked':''));
      box.setAttribute('aria-label',translate('party.group')+' '+(index+1)+' · '+roomName(group[0].roomId));
      const caption=make('small','h2d__party-caption',remote?translate('party.remote')+' · '+roomName(group[0].roomId):null);
      if(remote){caption.title=roomName(group[0].roomId);box.appendChild(caption);}
      for(const m of group){
        const row=make('div','h2d__party-row'+(m.active?' active':''));
        row.dataset.member=m.id;
        const open=button('','h2d__party-member');
        open.setAttribute('aria-label',(m.name||m.id)+' · '+roomName(m.roomId));open.setAttribute('aria-pressed',m.active?'true':'false');
        open.title=(m.name||m.id)+' · '+roomName(m.roomId)+(remote?'':' · '+translate('party.drag'));
        const face=make('span','h2d__face'),img=make('img');
        img.src=m.id==='noa'||m.id==='test_mate'?'./assets/img/r7-portraits.webp':m.id==='uni7'?'./assets/img/uni.png':'./assets/img/'+m.id+'.png';
        img.alt='';img.draggable=false;img.dataset.hero=m.id;face.appendChild(img);open.appendChild(face);
        open.appendChild(make('span','h2d__party-name',m.name||m.id));
        open.draggable=!remote;
        if(!remote){
          open.addEventListener('dragstart',event=>startDrag(event,m));
          open.addEventListener('dragend',()=>{endDrag();refresh(true);});
          bindDrop(row,m.id);
        }
        open.addEventListener('click',async()=>{
          if(busy||dragId||m.active)return;
          busy=true;hint.textContent='';
          try{const ok=await actions.switchParty?.(m.id);if(!ok)hint.textContent=translate('party.unavailable');}
          finally{busy=false;refresh(true);}
        });
        row.appendChild(open);
        // Touch and keyboard alternative: same local action and validation.
        if(!remote){
          const join=partyDropIntent(members,m.id,active.id),split=partyDropIntent(members,m.id,null);
          if(join){
            const link=button('+','h2d__party-link');
            link.title=translate('party.attach');link.setAttribute('aria-label',link.title);
            link.addEventListener('click',()=>perform(m.id,active.id));row.appendChild(link);
          }
          if(split){
            const unlink=button('−','h2d__party-link');
            unlink.title=translate('party.detach');unlink.setAttribute('aria-label',unlink.title);
            unlink.addEventListener('click',()=>perform(m.id,null));row.appendChild(unlink);
          }
        }
        box.appendChild(row);
      }
      rows.appendChild(box);
    }
    return true;
  }
  return {refresh};
}

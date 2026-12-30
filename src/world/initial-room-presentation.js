// Read existing room assets after the first actual frame, no new loads or render work.
export function collectInitialRoomPresentationRecords(group,{panelRecords=()=>[],visiblePoint=()=>false,hero=null}={}){
 const records=new Set();
 // Observe the current load generation rather than retaining a retired record.
 // A provisional fallback cannot count as ready; failure still releases the
 // existing watchdog. No new model requests, no background NPC wait.
 const actorRecord=(id,ctl,owner=null)=>({id,get status(){
   if(ctl.disposed||(owner&&ctl.root?.parent!==owner))return 'failed';
   const status=ctl.modelLoad?.status;
   return status==='ready'||status==='failed'?status:'pending';
 }});
 if(hero&&!hero.disposed)records.add(actorRecord('actor:active-player',hero));
 const visit=node=>{
  if(!node||node.visible===false)return;
  // Immediate prop GLBs are real current objects; an empty model root still has
  // its authored origin. Remote/non-prop/hidden templates do not qualify.
  const glb=node.userData?.glb;
  if(glb&&!glb.disposed&&glb.ready&&/(?:^|\/)assets\/models\/props\//i.test(glb.url||'')&&visiblePoint(node))
   records.add({id:node.name||glb.url,get status(){return glb.disposed?'failed':glb.loaded?'ready':glb.error?'failed':'pending';}});
  // Actual authored visible placement, using its own live visual controller.
  const id=node.userData?.npcId,ctl=node.userData?.npcBattleActor;
  if(id&&ctl&&!ctl.disposed&&ctl.root?.parent===node&&ctl.root.visible!==false&&visiblePoint(ctl.root))
   records.add(actorRecord('actor:'+id,ctl,node));
  if(node.isMesh)for(const mat of Array.isArray(node.material)?node.material:[node.material])
   for(const record of panelRecords(mat))records.add(record);
  for(const child of node.children||[])visit(child);
 };
 visit(group);return [...records];
}

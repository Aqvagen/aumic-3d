// Scope: first ordinary cold New Arrival only, never distant models/other rooms.
import MATS from '../../assets/data/materials.json' with {type:'json'};
// Separate cold Continue presentation gate. Shares the existing startup
// watchdog budget from the actual loaded event; never starts after hero ready.
export function createInitialArrivalRestoreGate({now=()=>performance.now(),deadlineMs=MATS.loading.watchdogMs}={}){
 let startedAt=null,room=null,records=null;
 const reset=()=>{startedAt=null;room=null;records=null;};
 return {
  get active(){return startedAt!==null;},
  begin(eligible){reset();if(eligible)startedAt=now();},
  afterFrame({phase,roomId,baseReady,group,collect}){
   if(startedAt===null)return {ready:!!baseReady};
   if(phase!=='entry'||(roomId&&roomId!=='loc_main')){reset();return {ready:!!baseReady,cancelled:true};}
   if(baseReady&&group&&group!==room){room=group;records=collect()||[];}
   const states=(records||[]).map(r=>({id:r.id,status:r.status}));
   const total=states.length,resolved=states.filter(r=>r.status==='ready'||r.status==='failed').length;
   const failed=states.filter(r=>r.status==='failed').map(r=>r.id);
   const expired=now()-startedAt>=deadlineMs;
   const ready=!!baseReady&&((records!==null&&resolved===total)||expired);
   const degraded=ready&&expired&&(records===null||resolved!==total);
   if(ready)reset();
   return {ready,total,resolved,failed,states,expired:degraded};
  }
 };
}
export const INITIAL_ARRIVAL_IDS=Object.freeze(['noa','cross','emil_sato','arrival_queue_marek']);
const mandatoryNPC=new Set(INITIAL_ARRIVAL_IDS.slice(1).map(id=>'npc:'+id));
export const isInitialArrivalNPC=node=>mandatoryNPC.has(node?.name);

// The watchdog's provisional mannequin is not the actual model's final result.
// Each load owns its own record, so a replaced/retired generation cannot resolve another.
export function beginCharacterModelLoad(ctl){
 if(ctl.modelLoad)ctl.modelLoad.status='retired';
 const record={status:'pending',promise:null};ctl.modelLoad=record;return record;
}
export function initialArrivalControllers(player,interactives={}){
 const result={noa:player?.def?.id==='noa'?player:null};
 for(const id of INITIAL_ARRIVAL_IDS.slice(1)){
  const node=interactives[id];
  result[id]=node&&node.visible!==false?node.children?.map(child=>child.userData?.ctl).find(ctl=>ctl?.def?.id===id&&!ctl.disposed)||null:null;
 }
 return result;
}
export function createInitialArrivalActorGate({now=()=>performance.now(),deadlineMs=MATS.loading.watchdogMs}={}){
 let startedAt=null;
 return {
  get active(){return startedAt!==null;},
  begin(eligible){startedAt=eligible?now():null;},
  cancel(){startedAt=null;},
  afterFrame({phase,roomId,baseReady,controllers}){
   if(startedAt===null)return {ready:!!baseReady};
   if(phase!=='entry'||(roomId&&roomId!=='loc_main')){startedAt=null;return {ready:!!baseReady,cancelled:true};}
   const states=INITIAL_ARRIVAL_IDS.map(id=>({id,status:controllers?.[id]?.modelLoad?.status||'missing'}));
   const total=states.length,resolved=states.filter(x=>x.status==='ready'||x.status==='failed').length;
   const failed=states.filter(x=>x.status==='failed').map(x=>x.id);
   const expired=now()-startedAt>=deadlineMs;
   const ready=!!baseReady&&(resolved===total||expired);
   if(ready)startedAt=null;
   return {ready,resolved,total,failed,states,expired:ready&&expired&&resolved!==total};
  }
 };
}

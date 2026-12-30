// Local, animation-driven post-registration activity. No dialogue text,
// flags, quest state, timers or teleport of navigation actors.
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const turn=(node,yaw,dt)=>{
 const d=Math.atan2(Math.sin(yaw-node.rotation.y),Math.cos(yaw-node.rotation.y));
 node.rotation.y+=Math.max(-4*dt,Math.min(4*dt,d));
 return Math.abs(d)<.09;
};
const slots=[-.65,0,.65];
const seatStates=new Set(['sit','sitIn','sitOut','sitTalk','typing','sitToType','typeToSit']);
const controller=n=>n.children?.find(c=>c.userData?.ctl)?.userData.ctl;
export function arrivalBenchSlots(bench){
 if(!bench?.position)return [];
 const yaw=bench.rotation.y||0,c=Math.cos(yaw),s=Math.sin(yaw);
 return slots.map(slot=>({slot,x:bench.position.x+slot*c,z:bench.position.z-slot*s,facing:yaw}));
}
export function arrivalBenchSlotReserved(bench,slot){return !!bench?.userData?.npcSeatSlots?.[String(slot)];}
export function createArrivalAfterQueue(props,advance,stop,clearPath,random=Math.random,options={}){
 // Default configuration is the accepted Marek/Emil cycle. An explicit
 // seat-only caller may use the same safe mount without changing that cycle.
 const actorId=options.actorId||'arrival_queue_marek',partnerId=options.partnerId||'emil_sato';
 const marek=props[actorId],emil=props[partnerId],bench=props.arrival_wait;
 if(!marek||!emil||!bench)return null;
 const d=marek.userData;
 let phase='choose',seat=null,approach=null,walkIn=null,pose=null,meet=null,wait=0,gesture=0,elapsed=0;
 const jitter=(a,b)=>a+(b-a)*random();
 const setPhase=p=>{phase=p;elapsed=0;clearPath(marek);};
 const release=()=>{
  if(seat&&bench.userData.npcSeatSlots?.[String(seat.slot)]===actorId)
   delete bench.userData.npcSeatSlots[String(seat.slot)];
  seat=null;
 };
 function setPlacement(p){
  pose={...p};delete d.npcSeatCancel;d.npcSeatPlacement=pose;
 }
 function slide(to,dt,speed){
  const gap=distance(pose,to),step=Math.min(gap,speed*dt);
  if(gap<.015){setPlacement(to);return true;}
  setPlacement({x:pose.x+(to.x-pose.x)*step/gap,z:pose.z+(to.z-pose.z)*step/gap,facing:to.facing});
  return gap-step<.015;
 }
 function reset(){
  release();delete d.npcSeatPlacement;delete d.npcSeatCancel;d.npcAnchor=null;d.npcActivity='idle';d.npcMoving=false;d.npcMoveSpeed=0;
  pose=approach=walkIn=meet=null;wait=gesture=0;setPhase('choose');stop(marek);
 }
 function cancel(){
  release();d.npcAnchor=null;d.npcActivity='idle';if(d.npcSeatPlacement)d.npcSeatCancel=true;
  pose=approach=walkIn=meet=null;wait=gesture=0;setPhase('choose');stop(marek);
 }
 function reachable(nav,from,target){
  const resolved=nav?.resolve?.(target,{x:target.x,z:target.z});
  if(!resolved||distance(resolved,target)>.015)return false;
  const path=nav?.strictRoute?.(from,target);
  return !!path?.length&&distance(path.at(-1),target)<.045;
 }
 function completeSeatOnly(){reset();options.onComplete?.();}
 const busy=(n,ctx)=>n.userData.npcConversation||(!!ctx.target&&ctx.target===n.userData.tag)||ctx.target===(n===marek?actorId:partnerId);
 const people=ctx=>[...(ctx.positions||[]),...Object.values(props).filter(n=>n!==marek&&n?.visible!==false&&(n?.userData?.npcRoutine||n?.userData?.npcId)).flatMap(n=>[n.position,n.userData.npcSeatPlacement])].filter(Boolean);
 const free=(point,ctx,r=.55)=>people(ctx).every(p=>!p||distance(p,point)>=r);
 function clearSeatMotion(from,to,ctx){
  // A new neighbor can reserve a slot 0.65 m away during the guard's sit.
  // Keep the wider approach clearance, but let the guard get back out.
  const radius=options.guardClearance ? (phase==='dismount' ? .55 : .68) : .50;
  const steps=Math.max(1,Math.ceil(distance(from,to)/.12));
  for(let i=1;i<=steps;i++){
   const p={x:from.x+(to.x-from.x)*i/steps,z:from.z+(to.z-from.z)*i/steps};
   if(!free(p,ctx,radius))return false;
  }
  return true;
 }
 function chooseSeat(nav,ctx){
  // Prefer an outer slot so two remain available for the player. Actual
  // approach and exact slot are checked against live nav/occupants before use.
  for(const s of arrivalBenchSlots(bench).sort((a,b)=>Math.abs(b.slot)-Math.abs(a.slot))){
   const fx=Math.sin(s.facing),fz=Math.cos(s.facing);
   const a={x:s.x+fx*1.08,z:s.z+fz*1.08,facing:s.facing};
   if(arrivalBenchSlotReserved(bench,s.slot)||!free(s,ctx,.5)||!free(a,ctx)||!clearSeatMotion(a,s,ctx)||!reachable(nav,marek.position,a))continue;
   bench.userData.npcSeatSlots??={};bench.userData.npcSeatSlots[String(s.slot)]=actorId;
   seat=s;approach=a;walkIn={x:s.x+fx*.37,z:s.z+fz*.37,facing:s.facing+Math.PI};
   setPhase('approach');return true;
  }
  return false;
 }
 function chooseMeet(nav,ctx){
  if(emil.visible===false||busy(emil,ctx))return false;
  const p=emil.position;
  for(const [dx,dz] of [[-1.2,.7],[1.2,.7],[0,1.35],[-1.35,0],[1.35,0]]){
   const target={x:p.x+dx,z:p.z+dz};
   if(!free(target,ctx,.65)||ctx.blockedBetween?.(target.x,target.z,p.x,p.z)||!reachable(nav,marek.position,target))continue;
   meet=target;setPhase('meet');return true;
  }
  return false;
 }
 function cue(n){n.userData.npcGestureKind='talkStand';n.userData.npcGesture=(n.userData.npcGesture||0)+1;}
 return {reset,cancel,talking:()=>phase==='talk',update(dt,nav,ctx){
  if(marek.visible===false){reset();return;}
  if(ctx.paused){stop(marek);return;}
  if(busy(marek,ctx)){stop(marek);return;}
  elapsed+=dt;
  if(phase==='choose'){
   stop(marek);if(wait>0){wait-=dt;return;}
   if(!chooseSeat(nav,ctx)){if(options.seatOnly)completeSeatOnly();else if(!chooseMeet(nav,ctx))wait=jitter(2,4);}
   return;
  }
  if(phase==='approach'){
   if(!seat||!free(seat,ctx,.5)){if(options.seatOnly)completeSeatOnly();else {reset();wait=2;}return;}
   if(advance(marek,approach,dt,nav,people(ctx))){stop(marek);if(!clearSeatMotion(approach,seat,ctx)){if(options.seatOnly)completeSeatOnly();else {reset();wait=2;}return;}setPlacement({...approach,facing:walkIn.facing});setPhase('mount');}
   else if(elapsed>(options.approachTimeout||18)){if(options.seatOnly)completeSeatOnly();else {reset();wait=3;}}
   return;
  }
  if(phase==='mount'){
   if(!clearSeatMotion(pose,walkIn,ctx)){stop(marek);setPhase('dismount');return;}
   // Move the visible actor from the free nav standing point to the chair's
   // front edge. Collider remains on free nav point, no path through bench.
   d.npcMoving=true;d.npcMoveSpeed=.85;
   if(slide(walkIn,dt,.85)){stop(marek);setPhase('turnSeat');}
   return;
  }
  if(phase==='turnSeat'){
   stop(marek);
   if(!clearSeatMotion(pose,seat,ctx)){setPhase('dismount');return;}
   const diff=Math.atan2(Math.sin(seat.facing-pose.facing),Math.cos(seat.facing-pose.facing));
   setPlacement({...pose,facing:pose.facing+Math.max(-4*dt,Math.min(4*dt,diff))});
   if(Math.abs(diff)<.09){setPlacement({...pose,facing:seat.facing});d.npcAnchor={id:'arrival_wait',kind:'seat',...seat};d.npcActivity='sit';setPhase('sitIn');}
   return;
  }
  if(phase==='sitIn'){
   if(!clearSeatMotion(pose,seat,ctx)){stop(marek);d.npcActivity='idle';setPhase('stand');return;}
   // Last .37m is the actual sit transition, not a root teleport.
   stop(marek);d.npcActivity='sit';
   const ctl=controller(marek);
   if(ctl&&!ctl.ready)return;
   slide(seat,dt,.70);
   if((!ctl||ctl.motionState==='sit')&&distance(pose,seat)<.02){setPlacement(seat);wait=jitter(...(options.sitWait||[7,13]));setPhase('sit');}
   return;
  }
  if(phase==='sit'){
   stop(marek);wait-=dt;if(wait<=0){d.npcActivity='idle';setPhase('stand');}return;
  }
  if(phase==='stand'){
   stop(marek);d.npcActivity='idle';
   const ctl=controller(marek);
   if(ctl&&!ctl.ready)return;
   if(ctl&&seatStates.has(ctl.motionState))return;
   setPhase('dismount');return;
  }
  if(phase==='dismount'){
   if(!clearSeatMotion(pose,approach,ctx)){stop(marek);return;}
   d.npcMoving=true;d.npcMoveSpeed=.85;
   if(slide(approach,dt,.85)){
    marek.rotation.y=approach.facing;delete d.npcSeatPlacement;pose=null;d.npcAnchor=null;release();stop(marek);
    if(options.seatOnly)completeSeatOnly();else if(!chooseMeet(nav,ctx)){setPhase('choose');wait=jitter(2,4);}
   }
   return;
  }
  if(phase==='meet'){
   if(emil.visible===false||busy(emil,ctx)||distance(meet,emil.position)>2){stop(marek);setPhase('choose');wait=3;return;}
   if(advance(marek,meet,dt,nav,people(ctx))){stop(marek);wait=jitter(5,9);gesture=0;setPhase('talk');}
   else if(elapsed>18){stop(marek);setPhase('choose');wait=3;}
   return;
  }
  if(phase==='talk'){
   stop(marek);
   if(emil.visible===false||busy(emil,ctx)||distance(marek.position,emil.position)>2||ctx.blockedBetween?.(marek.position.x,marek.position.z,emil.position.x,emil.position.z)){setPhase('choose');wait=2;return;}
   const a=Math.atan2(emil.position.x-marek.position.x,emil.position.z-marek.position.z),b=a+Math.PI;
   const alignedA=turn(marek,a,dt),alignedB=turn(emil,b,dt),aligned=alignedA&&alignedB;
   wait-=dt;gesture-=dt;
   if(aligned&&gesture<=0){cue(elapsed<3?marek:emil);gesture=2.8;}
   if(wait<=0){setPhase('choose');wait=jitter(3,6);}
  }
 }};
}

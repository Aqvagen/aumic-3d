// Arrival-only breaks for the two authored checkpoint patrol guards.
// The west guard always remains in the normal duty scheduler; the east
// guard may temporarily take a real available bench seat or a short exchange.
import {createArrivalAfterQueue} from './arrival-after-queue.js';
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const angle=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
const stop=n=>{n.userData.npcMoving=false;n.userData.npcMoveSpeed=0;};
const rotate=(n,yaw,dt)=>{const diff=angle(yaw,n.rotation.y);n.rotation.y+=Math.max(-4*dt,Math.min(4*dt,diff));return Math.abs(diff)<.12;};
const ctl=n=>n.children?.find(c=>c.userData?.ctl)?.userData.ctl;
const unavailable=(n,ctx,id)=>n.visible===false||n.userData.npcConversation||ctx.target===id||(!!ctx.target&&ctx.target===n.userData.tag);
// Route around a live blocker using only strict nav waypoints. Reject
// shortcuts through walls, and always make space rather than pushing.
export function guardAvoidRoute(nav,from,goal,people){
 const dx=goal.x-from.x,dz=goal.z-from.z,len=Math.hypot(dx,dz);
 if(len<.1)return null;
 const blocked=people.filter(Boolean).sort((a,b)=>distance(from,a)-distance(from,b));
 const near=blocked.find(p=>distance(from,p)<1.35);
 if(!near)return null;
 for(const side of [1,-1])for(const width of [1.0,1.3]){
  const q={x:from.x-side*dz/len*width,z:from.z+side*dx/len*width};
  if(blocked.some(p=>distance(q,p)<.8))continue;
  const leg=nav.strictRoute(from,q),tail=nav.strictRoute(q,goal);
  if(!leg?.length||!tail?.length||distance(leg.at(-1),q)>.045||distance(tail.at(-1),goal)>.045)continue;
  // Don't choose a detour whose first leg approaches the same blocker.
  let prev=from,valid=true;
  for(const p of leg){
   const d=distance(prev,p),steps=Math.max(1,Math.ceil(d/.12));
   for(let i=1;i<=steps;i++){
    const next={x:prev.x+(p.x-prev.x)*i/steps,z:prev.z+(p.z-prev.z)*i/steps};
    if(blocked.some(o=>distance(next,o)<.75&&distance(next,o)<distance(prev,o)-.001)){valid=false;break;}
   }
   if(!valid)break;prev=p;
  }
  if(valid)return [...leg,...tail];
 }
 return null;
}
const cue=n=>{n.userData.npcGestureKind='talkStand';n.userData.npcGesture=(n.userData.npcGesture||0)+1;};
export function createArrivalGuardAmbient(actors,props,random=Math.random){
 const east=actors.find(a=>a.id==='guard'&&a.config?.role==='checkpoint-patrol');
 const west=actors.find(a=>a.id==='arrival_patrol_b'&&a.config?.role==='checkpoint-patrol');
 if(!east||!west||!props.arrival_wait)return null;
 const n=east.node,w=west.node;
 let phase=null,cooldown=7+random()*5,talkLeft=0,talkCue=0,path=null,preferTalk=true,westFacing=null,blockedFor=0;
 const clear=()=>{path=null;blockedFor=0;};
 const finish=()=>{
  if(phase==='talk')west.facing=westFacing;
  westFacing=null;phase=null;east.path=null;east.wait=0;stop(n);clear();cooldown=12+random()*8;preferTalk=!preferTalk;
 };
 function advance(node,to,dt,nav,positions){
  const p=node.position;
  if(distance(p,to)<.045){stop(node);clear();return true;}
  if(!path?.length){path=nav.strictRoute(p,to);if(!path?.length){stop(node);return false;}}
  while(path.length&&distance(p,path[0])<.045)path.shift();
  if(!path.length){stop(node);clear();return distance(p,to)<.045;}
  const q=path[0],gap=distance(p,q),step=Math.min(gap,1.0*dt),next={x:p.x+(q.x-p.x)*step/gap,z:p.z+(q.z-p.z)*step/gap};
  const resolved=nav.resolve?.(p,{...next})||next;
  if(distance(resolved,next)>.015){clear();stop(node);return false;}
  if(positions.some(o=>o&&distance(next,o)<.75&&distance(next,o)<distance(p,o)-.0001)){
   stop(node);blockedFor+=dt;
   if(blockedFor>=.7){path=guardAvoidRoute(nav,p,to,positions);blockedFor=0;}
   return false;
  }
  blockedFor=0;
  rotate(node,Math.atan2(next.x-p.x,next.z-p.z),dt);p.x=next.x;p.z=next.z;
  node.userData.npcMoving=true;node.userData.npcMoveSpeed=step/dt;
  if(step>=gap-1e-8)path.shift();
  return distance(p,to)<.045;
 }
 const seat=createArrivalAfterQueue(props,advance,stop,clear,random,{actorId:'guard',partnerId:'arrival_patrol_b',seatOnly:true,guardClearance:true,sitWait:[4,7],approachTimeout:12,onComplete:finish});
 const canSit=()=>{const c=ctl(n);return !!(c?.ready&&c.impl?.hasMotion&&['sitIn','sit','sitOut'].every(k=>c.impl.hasMotion(k)));};
 const canTalk=(ctx)=>west.wait>0&&distance(n.position,w.position)<3.35&&!ctx.blockedBetween?.(n.position.x,n.position.z,w.position.x,w.position.z)&&!!ctl(n)?.ready&&!!ctl(w)?.ready&&ctl(n).impl?.hasMotion?.('talkStand')&&ctl(w).impl?.hasMotion?.('talkStand');
 const nearby=(ctx)=>[...(ctx.positions||[]),...Object.values(props).filter(o=>o!==n&&o!==w&&o?.visible!==false&&(o?.userData?.npcId||o?.userData?.npcRoutine)).flatMap(o=>[o.position,o.userData.npcSeatPlacement])].filter(Boolean);
 function startTalk(){phase='talk';talkLeft=6.4;talkCue=0;westFacing=west.facing??null;west.wait=Math.max(west.wait,7);}

 function cancel(){
  if(phase==='seat')seat?.cancel();
  if(phase)finish();
 }
 return {handles:id=>phase!==null&&id===east.id,cancel,
  reset(){if(phase==='talk')west.facing=westFacing;westFacing=null;seat?.reset();phase=null;clear();cooldown=7+random()*5;preferTalk=true;},
  update(dt,nav,ctx={}){
   if(ctx.arrivalAlarm&&!ctx.arrivalResolved){cancel();return;}
   if(unavailable(w,ctx,west.id)&&phase){cancel();return;}
   if(ctx.paused){if(phase)stop(n);return;}
   if(unavailable(n,ctx,east.id)){if(phase==='talk')finish();else if(phase)stop(n);return;}
   if(!nav?.strictRoute)return;
   if(phase==='seat'){seat.update(dt,nav,ctx);return;}
   if(phase==='talk'){
    if(!canTalk(ctx)||nearby(ctx).some(p=>distance(n.position,p)<.75||distance(w.position,p)<.75)){finish();return;}
    stop(n);talkLeft-=dt;
    const yaw=Math.atan2(w.position.x-n.position.x,w.position.z-n.position.z);
    west.facing=yaw+Math.PI; // west remains a stationary on-duty patrol post
    const aligned=rotate(n,yaw,dt)&&Math.abs(angle(west.facing,w.rotation.y))<.18;
    if(aligned&&talkCue===0){cue(n);talkCue=1;}
    if(aligned&&talkCue===1&&talkLeft<3.2){cue(w);talkCue=2;}
    if(talkLeft<=0)finish();
    return;
   }
   cooldown-=dt;
   if(cooldown>0||unavailable(w,ctx,west.id))return;
   // Leave one confirmed guard on duty, and only take a break near the
   // existing eastern patrol's southern stop, close to the public bench.
   const nearBench=n.position.x>=7.5&&n.position.z>=-.1;
   if(preferTalk&&canTalk(ctx)&&!nearby(ctx).some(p=>distance(n.position,p)<.8||distance(w.position,p)<.8)){startTalk();return;}
   if(east.wait>0&&nearBench&&canSit()){phase='seat';seat.reset();seat.update(dt,nav,ctx);return;}
   if(canTalk(ctx)&&!nearby(ctx).some(p=>distance(n.position,p)<.8||distance(w.position,p)<.8)){startTalk();return;}
   cooldown=.35;
  }};
}

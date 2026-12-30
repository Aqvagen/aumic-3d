// Short game-scene transition, driven by existing frame updates. All geometry and
// character resources already live in the scene. No added rigs or animation clips.
const clamp=v=>Math.max(0,Math.min(1,v));
export function activateArrivalSecurityActors(built,alarm,onReady){
 if(!built?.addEnemy||!alarm)return false;
 const expected=new Set((alarm.enemies||[]).filter(e=>!alarm.dead?.includes(e.id)).map(e=>e.id));
 for(const node of built.group?.children||[])if(node.userData?.isEnemy&&node.userData.tag?.startsWith('arrival_turret_')&&!expected.has(node.userData.tag))node.visible=false;
 for(const raw of alarm.enemies||[]){
  if(alarm.dead?.includes(raw.id))continue;
  const node=built.addEnemy(raw,null,onReady);
  if(!node)return false;
  if(raw.id.startsWith('arrival_reinforcement_')||raw.id.startsWith('arrival_turret_'))node.visible=false;
  if(raw.id.startsWith('arrival_turret_')){node.position.x=raw.x;node.position.z=raw.z;}
 }
 hideHostileNPCs(built,alarm);
 return true;
}
function hideHostileNPCs(built,alarm){
 for(const id of new Set([...(alarm.enemies||[]).map(e=>e.npcId),...(alarm.deadNpcs||[])])){
  const n=built.props[id];if(!n)continue;
  n.visible=false;n.userData.npcMoving=false;n.userData.npcMoveSpeed=0;
 }
}
export function createArrivalSecurityScene(room,built){
 if(room?.id!=='loc_main'||!room.arrivalSecurity)return null;
 let activeAlarm=null,elapsed=0,doneDeploy=false,lastNow=null;
 function reset(alarm){activeAlarm=alarm;elapsed=0;doneDeploy=false;lastNow=null;}
 const units=()=> (built.group?.children||[]).filter(n=>n.userData?.isEnemy);
 function presentUnits(alarm,t){
  const map=new Map((alarm.enemies||[]).map(e=>[e.id,e]));
  for(const node of units()){
   const e=map.get(node.userData.tag);if(!e)continue;
   if(e.id.startsWith('arrival_reinforcement_')){
    const i=Number(e.id.split('_').at(-1))-1,entry=room.arrivalSecurity.shutters?.[i];if(!entry)continue;
    const f=clamp((t-.42)/.75),direction=entry.side==='w'?-1:1;
    node.visible=t>=.42;node.position.x=e.x+direction*(1-f)*.95;node.position.z=e.z;
    node.userData.enemyActor?.setLocomotion?.(f>0&&f<1?'run':'idle');
   }else if(e.id.startsWith('arrival_turret_')){
    const i=Number(e.id.split('_').at(-1))-1,bay=room.arrivalSecurity.bays?.[i];if(!bay)continue;
    const f=clamp((t-.42)/.7);node.position.x=e.x;node.position.z=e.z;node.visible=t>=.42;node.position.y=(1-f)*Math.max(0,bay.y-.6);
   }
  }
 }
 return {update(dt,nav,ctx={}){
  const a=ctx.arrivalAlarm;
  if(!a){if(activeAlarm)reset(null,null);built.arrivalSecurityVisual?.setProgress(0);return false;}
  if(ctx.arrivalResolved){built.arrivalSecurityVisual?.setProgress(1);return false;}
  const stage=a.stage||'combat';
  if(a!==activeAlarm){reset(a,stage);if(stage!=='combat')hideHostileNPCs(built,a);}
  // Combat owns all participant motion, including civilians. No staging timeout.
  if(stage==='combat'){built.arrivalSecurityVisual?.setProgress(1);return false;}
  if(!Number.isFinite(dt)||dt<=0)return true;
  const now=Number.isFinite(ctx.arrivalNow)?ctx.arrivalNow:null;
  const paused=ctx.paused;
  if(paused){lastNow=now;return true;}
  const previous=lastNow??(Number.isFinite(ctx.arrivalAlarmStartedAt)?ctx.arrivalAlarmStartedAt:now);
  const wallDt=now!==null&&previous!==null?Math.max(0,(now-previous)/1000):dt;
  lastNow=now;elapsed+=wallDt;
  // Path movements use simulation dt, but the player-facing transition uses
  // elapsed real seconds, independent of frame caps/slow hardware.
  if(stage==='evacuating'||stage==='deploying'){
   if(!doneDeploy){
    const expected=(a.enemies||[]).filter(e=>!a.dead?.includes(e.id));
    const nodes=units();
    if(expected.length&&!expected.every(e=>nodes.some(n=>n.userData.tag===e.id)))return true;
    if(elapsed>=.18)ctx.onArrivalDeploySound?.(a);
    built.arrivalSecurityVisual?.setProgress(clamp(elapsed/.42));presentUnits(a,elapsed);
    // The reinforcement / turret reveal ends after 1.23 real seconds, without
    // waiting for distant civilians to complete their entire path.
    if(elapsed>=1.23){
     built.arrivalSecurityVisual?.setProgress(1);presentUnits(a,2);doneDeploy=true;
     ctx.onArrivalSecurityStage?.('combat',ctx.arrivalTiming?{elapsedMs:Math.round(elapsed*1000),expected:expected.length,ready:expected.filter(e=>nodes.find(n=>n.userData.tag===e.id)?.userData.enemyReady===true).length}:undefined);
    }
   }
  }
  return true;
 }};
}

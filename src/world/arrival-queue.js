// One-shot authored registration staging. No timers or new animation assets.
// World simulation calls this only in the active room; persistent flags are owned by the campaign.
import {createArrivalAfterQueue} from './arrival-after-queue.js';
const FIRST='emil_sato', SECOND='arrival_queue_marek', CROSS='cross';
const FIRST_DONE='f_arrival_queue_first_done', DONE='f_arrival_queue_done', WAIT='f_arrival_queue_wait';
const near=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)<.045;
const valid=p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.z);
export function registrationDialogue(flags={}) {
  if(flags.registered||flags[DONE])return null;
  return flags[WAIT]?'arrival_queue.waiting':'arrival_queue.conflict';
}
export function createArrivalQueue(room,props) {
  const spec=room?.arrivalQueue;
  if(room?.id!=='loc_main'||!spec||![spec.firstTerminal,spec.counter,spec.secondExit,spec.lineBack].every(valid)||![FIRST,SECOND,CROSS].every(id=>props[id]))return null;
  const first=props[FIRST], second=props[SECOND];
  const actors=new Set([FIRST,SECOND]);
  for(const node of [first,second]){node.userData.npcRoutine=true;node.userData.npcActivity='idle';node.userData.npcMoveSpeed=0;}
  let elapsed=0, secondElapsed=0, returning=false, lastStage=null, caption=null, exited=false;
  let farewell=0,handoffPending=false,handoffElapsed=0;
  const paths=new Map();
  const ambient=createArrivalAfterQueue(props,advance,stop,node=>paths.delete(node));
  function stop(node){node.userData.npcMoving=false;node.userData.npcMoveSpeed=0;}
  function talk(speaker,text){caption={node:props[speaker],text};}
  function advance(node,to,dt,nav,positions){
    const pos=node.position;
    if(near(pos,to)){stop(node);paths.delete(node);return true;}
    let path=paths.get(node);
    if(!path?.length){path=nav?.strictRoute?.(pos,to);if(!path?.length){stop(node);return false;}paths.set(node,path);}
    while(path.length&&near(pos,path[0]))path.shift();
    if(!path.length){stop(node);paths.delete(node);return near(pos,to);}
    const point=path[0],d=Math.hypot(point.x-pos.x,point.z-pos.z);
    const step=Math.min(d,1.2*dt),x=pos.x+(point.x-pos.x)*step/d,z=pos.z+(point.z-pos.z)*step/d;
    const resolved=nav?.resolve?.(pos,{x,z})||{x,z};
    if(Math.hypot(resolved.x-x,resolved.z-z)>.015){paths.delete(node);stop(node);return false;}
    const obstructed=positions?.some(other=>other&&Math.hypot(x-other.x,z-other.z)<.55&&Math.hypot(x-other.x,z-other.z)<Math.hypot(pos.x-other.x,pos.z-other.z)-.001);
    if(obstructed){stop(node);return false;}
    node.rotation.y=Math.atan2(x-pos.x,z-pos.z);pos.x=x;pos.z=z;node.userData.npcMoving=true;node.userData.npcMoveSpeed=step/dt;
    if(step>=d-1e-8)path.shift();
    return near(pos,to);
  }
  function moveToAnchor(node,point){node.position.x=point.x;node.position.z=point.z;stop(node);paths.delete(node);}
  function reset(flags={}) {
    farewell=0;handoffPending=false;handoffElapsed=0;
    elapsed=0;secondElapsed=0;returning=!!flags[WAIT];lastStage=null;caption=null;exited=false;ambient?.reset();paths.clear();second.visible=true;
    if(flags[FIRST_DONE]||flags[DONE]||flags.registered){moveToAnchor(first,spec.firstTerminal);moveToAnchor(second,flags[DONE]||flags.registered?spec.secondExit:spec.counter);}
    else for(const [node,id] of [[first,FIRST],[second,SECOND]]){const n=room.npcs.find(x=>x.id===id);if(n)moveToAnchor(node,n);}
  }
  return {
    actors, reset, cancelAfterQueue(){ambient?.cancel();exited=false;farewell=0;caption=null;handoffPending=false;}, caption:()=>caption,
    talkingAfterQueue:()=>!!ambient?.talking(),
    // Read the existing verification clock. Standing outside the line cannot
    // advance it or start an independent idle loop.
    checking:()=>lastStage==='second'&&secondElapsed>=4&&secondElapsed<18,
    dialogue:flags=>registrationDialogue(flags),
    update(dt,nav,ctx={}){
      caption=null;
      if(ctx.paused||!Number.isFinite(dt)||dt<=0){if(ctx.paused){farewell=0;handoffPending=false;}stop(first);stop(second);return;}
      dt=Math.min(dt,.1);const flags=ctx.flags||{};
      const done=!!(flags[DONE]||flags.registered), firstDone=!!flags[FIRST_DONE];
      const stage=done?'done':firstDone?'second':'first';
      if(lastStage===null){lastStage=stage;if(firstDone||done){moveToAnchor(first,spec.firstTerminal);moveToAnchor(second,done?spec.secondExit:spec.counter);}}
      if(!done&&flags[WAIT]&&!returning){returning=true;secondElapsed=0;ctx.onQueueReturn?.({...spec.lineBack});}
      if(stage==='done'){
        lastStage='done';
        // Only fresh, uninterrupted natural waiting may lead to an automatic
        // handoff. It is transient, never reconstructed from persistent facts.
        const canHandoff=()=>ctx.listener&&Math.hypot(ctx.listener.x-spec.lineBack.x,ctx.listener.z-spec.lineBack.z)<=1.25
          &&ctx.queueInputIdle===true&&!ctx.target&&!flags.registered&&!ctx.arrivalAlarm;
        if(handoffPending){handoffElapsed+=dt;if(!canHandoff()||handoffElapsed>8)handoffPending=false;}
        // Preserve the original post-queue exit and terminal route. Only
        // after the second actor reaches that exit does ambient activity start.
        if(ctx.arrivalAlarm&&!ctx.arrivalResolved){ambient?.cancel();return;}
        // Keep the existing last line readable during the departure, without
        // postponing the fact, the exit route or the player's turn.
        if(farewell>0){farewell-=dt;talk(CROSS,'dlg.arrival_queue.second_done');}
        if(!first.userData.npcConversation&&ctx.target!==FIRST)
          advance(first,spec.firstTerminal,dt,nav,[...(ctx.positions||[]),second.position]);
        else stop(first);
        if(second.visible===false){ambient?.reset();if(handoffPending){handoffPending=false;ctx.onQueueHandoff?.({...spec.counter});}return;}
        if(!exited){
          if(ctx.target===SECOND||second.userData.npcConversation){stop(second);return;}
          if(advance(second,spec.secondExit,dt,nav,[...(ctx.positions||[]),first.position])){stop(second);exited=true;}
        }else if(ambient)ambient.update(dt,nav,ctx);
        // Once the departing visitor has cleared the authored standing point,
        // attempt the existing registrar approach once; never seize input.
        if(handoffPending&&Math.hypot(second.position.x-spec.counter.x,second.position.z-spec.counter.z)>=1){
          handoffPending=false;ctx.onQueueHandoff?.({...spec.counter});
        }
        return;
      }
      if(stage==='first'){
        elapsed+=dt;
        if(elapsed<.8){talk(CROSS,'dlg.arrival_queue.first_cross');return;}
        if(elapsed<1.5){talk(FIRST,'dlg.arrival_queue.first_emil');return;}
        const firstThere=advance(first,spec.firstTerminal,dt,nav,[...(ctx.positions||[]),second.position]);
        // Start the second only after the first has cleared the registration point.
        if(!firstThere&&!near(first.position,spec.firstTerminal))return;
        talk(CROSS,'dlg.arrival_queue.second_cross');
        if(advance(second,spec.counter,dt,nav,[...(ctx.positions||[]),first.position])){stop(second);ctx.onQueueFact?.(FIRST_DONE);}
        return;
      }
      if(lastStage!=='second'){secondElapsed=0;lastStage='second';}
      stop(first);stop(second);
      // Waiting is an in-world action. Do not quietly finish registration while
      // the player explores or loads a save, or while they are returning to the line.
      const inLine=!ctx.listener||Math.hypot(ctx.listener.x-spec.lineBack.x,ctx.listener.z-spec.lineBack.z)<=1.25;
      if(!inLine)return;
      secondElapsed+=dt;
      if(secondElapsed<2)talk(CROSS,'dlg.arrival_queue.second_verify');
      else if(secondElapsed<4)talk(SECOND,'dlg.arrival_queue.second_name');
      if(secondElapsed>=(flags[WAIT]?5:24)){
        farewell=1.6;talk(CROSS,'dlg.arrival_queue.second_done');
        // Arm the handoff only for this natural completion and an idle player.
        // Pressure dialogue and save restore write the fact independently.
        handoffPending=!!(ctx.listener&&ctx.queueInputIdle===true&&!ctx.target&&ctx.onQueueHandoff);handoffElapsed=0;
        ctx.onQueueFact?.(DONE);
      }
    }
  };
}

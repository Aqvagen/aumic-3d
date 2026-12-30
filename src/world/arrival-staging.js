// Direction for the existing Arrival actors. Routines own all routes, seats,
// clocks and facts. Only Emil and Marek's stationary queue headings live here.
const FIRST='emil_sato', SECOND='arrival_queue_marek';
const delta=a=>Math.atan2(Math.sin(a),Math.cos(a));
const heading=(a,b)=>Math.atan2(b.x-a.x,b.z-a.z);
const near=(a,b,r)=>a&&b&&Math.hypot(a.x-b.x,a.z-b.z)<=r;
const visible=n=>n?.position&&n.visible!==false;
const available=n=>visible(n)&&!n.userData.npcMoving&&!n.userData.npcBattleCivilian&&!n.userData.npcBattleDead;

function face(node,target,dt){
  const d=delta(heading(node.position,target)-node.rotation.y);
  const step=4*Math.min(.1,dt);
  node.rotation.y+=Math.max(-step,Math.min(step,d));
}

function canWork(node,station){
  const a=station?.userData?.interactionAnchor;
  return visible(station)&&a?.kind==='terminal'&&near(node.position,station.position,a.reach)
    &&Math.abs(delta(heading(node.position,station.position)-node.rotation.y))<.10;
}

export function createArrivalStaging(room,props,queue){
  if(room?.id!=='loc_main'||!room.arrivalQueue)return null;
  const spec=room.arrivalQueue,first=props[FIRST],second=props[SECOND],cross=props.cross;
  const examId=room.objects?.find(o=>o.assembly==='exam_console')?.id;
  const cast=['cross',FIRST,SECOND,'mira','vonom','guard','arrival_patrol_b']
    .map(id=>props[id]).filter(n=>n?.userData);
  const directions=cast.map(()=>({yaw:0,pitch:0,beat:null,terminal:false}));
  // Local time belongs to the visible line, never to quest or queue progress.
  // Crossing a cue once avoids queued gestures after fast advance or an alarm.
  let currentActor=null,currentLine=null,elapsed=0;
  let acknowledgedMask=false;
  function direct(node,target,beat=null){
    const d=node?.userData,s=d?.arrivalStage;
    if(!s||!target)return;
    const origin=d.npcSeatPlacement||d.npcSeatedWork||node.position;
    if(near(origin,target,.05))return;
    s.yaw=delta(heading(origin,target)-(origin.facing??node.rotation.y));
    s.beat=beat;
  }
  return function update(dt,ctx){
    const disabled=ctx.arrivalBattleActive||(ctx.arrivalAlarm&&!ctx.arrivalResolved)||!(dt>0);
    let speaker=null;
    for(let i=0;i<cast.length;i++){
      const node=cast[i],d=node.userData,s=directions[i];
      if(disabled||!available(node)||d.npcSeatCancel){d.arrivalStage=null;continue;}
      s.yaw=0;s.pitch=0;s.beat=null;s.terminal=false;s.keyboard=null;s.cue=null;d.arrivalStage=s;
      if(d.npcConversation)speaker=node;
    }
    const id=speaker?.userData.npcDialogueLine;
    if(!speaker||speaker!==currentActor||id!==currentLine){
      currentActor=speaker;currentLine=id;elapsed=0;
    }
    if(disabled)return;
    const {flags={}}=ctx,done=flags.registered||flags.f_arrival_queue_done;
    if(!flags.f_arrival_mask_issued&&!flags.registered&&!speaker)acknowledgedMask=false;
    const terminal=props.main_term,exam=props[examId];
    const meeting=queue?.talkingAfterQueue();
    const atTerminal=available(first)&&near(first.position,spec.firstTerminal,.055);
    // Preserve the after-queue pair's own turn and seat choreography.
    if(!ctx.paused&&!speaker){
      if(atTerminal&&!meeting&&visible(terminal))face(first,terminal.position,dt);
      if(!done&&visible(cross)){
        if(available(first)&&near(first.position,spec.counter,.055))face(first,cross.position,dt);
        if(available(second)&&!second.userData.npcSeatPlacement)face(second,cross.position,dt);
      }
    }
    if(atTerminal&&first.userData.arrivalStage&&!meeting&&speaker!==first&&canWork(first,terminal)){
      const s=first.userData.arrivalStage,k=terminal.userData.arrivalKeys;
      s.terminal=true;
      if(k&&Math.abs(k.x-first.position.x)<.09&&first.position.z>k.front&&
        near(first.position,k,1.2)&&Math.abs(terminal.position.z-k.stationZ)<.01&&
        Math.abs(terminal.position.x-k.stationX)<.01&&!terminal.rotation.y)s.keyboard=k;
    }
    const doctor=props.vonom;
    // A conversation pauses the route controller (which clears npcAnchor).
    // Keep an unrelated doctor at his console through that pause and wait resets.
    if(doctor?.userData.arrivalStage&&speaker!==doctor&&canWork(doctor,exam))doctor.userData.arrivalStage.terminal=true;
    if(speaker){
      direct(speaker,ctx.listener,speaker.userData.npcDialogueLine||'conversation');
      if(speaker.userData.npcSeatedWork||speaker.userData.npcSeatPlacement)speaker.userData.arrivalStage.pitch=-.15;
      const before=elapsed;
      elapsed+=Math.min(dt,.1);
      const pose=speaker.userData.arrivalStage;
      // Read the chip at the console, then look back to deliver the verdict.
      if(speaker===doctor&&visible(exam)&&id==='vonom.medcheck.start'&&elapsed>.32&&elapsed<1.62){
        direct(doctor,exam.position,id);
        pose.pitch=.24;
      }
      if(speaker===doctor&&id==='vonom.medcheck.core'&&elapsed<.42){
        pose.pitch=.18*(1-elapsed/.42);
      }
      if(speaker===second){
        // Both pressure results already set queue_done on entry. Follow
        // Marek's line until Cross actually takes over the conversation.
        const yielded=id==='arrival_queue.pressure_success';
        const grudge=id==='arrival_queue.pressure_fail';
        if(visible(cross)&&(!done||yielded||grudge)){
          direct(cross,(yielded||grudge)&&elapsed>.35?ctx.listener:second.position);
          if((yielded&&elapsed>.38)||(id==='arrival_queue.return'&&elapsed>.55)){
            direct(second,cross.position,id);
          }else if(grudge){
            // Hold eye contact instead of turning back to the desk.
            pose.pitch=-.075;
          }
        }
      }
      if(!done&&speaker===cross&&available(second))direct(second,cross.position);
      if(speaker===cross){
        if(id==='cross.registration.verify'){
          if(elapsed<.65)pose.pitch=.29;
          if(before<.28&&elapsed>=.28)pose.cue='pressButton';
        }else if(id==='cross.registration.setup_self'||id==='cross.registration.setup_helped'){
          if(!acknowledgedMask&&before<.18&&elapsed>=.18){
            pose.cue='agree';
            acknowledgedMask=true;
          }
        }else if(id==='cross.registration.route_mira'||id==='cross.registration.route_vonom'){
          const staff=id.endsWith('mira')?props.mira:doctor;
          if(visible(staff)&&elapsed>.12&&elapsed<1.45){
            direct(cross,staff.userData.npcSeatedWork||staff.position,id);
            if(before<.55&&elapsed>=.55)pose.cue='point';
          }
        }
      }
      return;
    }
    if(ctx.paused||!visible(cross))return;
    const line=queue?.caption();
    if(!done){
      const client=near(first?.position,spec.counter,.055)?first:second;
      if(visible(client)){
        direct(cross,client.position,line?.node===cross?line.text:null);
        direct(client,cross.position,line?.node===client?line.text:null);
        if(client===first&&available(second))direct(second,first.position);
        if(client===second&&queue?.checking()&&cross.userData.arrivalStage){
          // Cross checks the counter while Marek waits for clearance.
          cross.userData.arrivalStage.pitch=.32;
          if(second.userData.arrivalStage)second.userData.arrivalStage.pitch=.13;
        }
      }
    }else if(line?.node===cross&&visible(second)){
      direct(cross,second.position,line.text);
    }else if(near(cross.position,ctx.listener,2.6)&&!ctx.blockedBetween?.(cross.position.x,cross.position.z,ctx.listener.x,ctx.listener.z)){
      direct(cross,ctx.listener);
    }
  };
}

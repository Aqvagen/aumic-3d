// Opt-in, room-local routines. No timers, extra render loops or offscreen simulation.
import MATS from '../../assets/data/materials.json' with { type: 'json' };
import {createArrivalGuardAmbient,guardAvoidRoute} from './arrival-guard-ambient.js';
import CONFIG from '../../assets/data/config.json' with {type:'json'};
const TRANSIT=CONFIG.vonomTransit;
const finite = Number.isFinite;
const distance = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const angleDelta = (a,b) => Math.atan2(Math.sin(b-a),Math.cos(b-a));
const RETRY = 2;
const ARRIVE = 0.025;
const CLEARANCE = 0.75;
const MAX_WAIT = 120;
const routeSignature = (points, config) => JSON.stringify({
  points,
  requiresFlag: config?.requiresFlag ?? null,
  unlessFlag: config?.unlessFlag ?? null,
  requiresAny: Array.isArray(config?.requiresAny) ? config.requiresAny : [],
  unlessAny: Array.isArray(config?.unlessAny) ? config.unlessAny : []
});

export function interactionAnchor(object) {
  if(object.id==='vonom_exam_seat' && object.interactive===false)return null;
  if(['admin_seat','exam_seat','arrival_wait'].includes(object.assembly)){const spec=MATS.weaponAttach.anchors.seat;return {kind:'seat',reach:spec.reach,height:spec.height};}
  if(['admin_console','exam_console'].includes(object.assembly)){const spec=MATS.weaponAttach.anchors.terminal;return {kind:'terminal',reach:spec.reach,height:spec.height};}
  for (const [kind, spec] of Object.entries(MATS.weaponAttach.anchors)) {
    if (spec.types.includes(object.type) || spec.kinds.includes(object.kind)) {
      return {kind, reach:spec.reach, height:spec.height};
    }
  }
  return null;
}

// Match a close object in front of an authored stop. Never change the path,
// move a collider or rotate an NPC to work at a prop behind its back.
function nearestAnchor(point, props) {
  if (point.activity !== 'work' && point.activity !== 'sit') return null;
  let result = null, best = Infinity;
  for (const [id, node] of Object.entries(props)) {
    const anchor = node?.userData?.interactionAnchor;
    if (!anchor || node.visible===false || (point.activity==='sit') !== (anchor.kind==='seat')) continue;
    const p = node.position, d = distance(point,p);
    if (d > anchor.reach || d >= best) continue;
    const facing = Math.atan2(p.x-point.x,p.z-point.z);
    if (point.activity==='work' && finite(point.facing) && Math.abs(angleDelta(point.facing,facing)) > Math.PI/2) continue;
    best = d;
    result = {id, kind:anchor.kind, x:p.x, y:(p.y || 0)+anchor.height, z:p.z, facing};
  }
  return result;
}

function cueGesture(node,kind) {
  const d = node.userData;
  d.npcGestureKind = ['shake','wave','agree','point','shrug','talkStand','talkFemale'].includes(kind) ? kind : kind==='nod'?'agree':'talkStand';
  d.npcGesture = (d.npcGesture || 0)+1;
}

function pointsOf(raw) {
  if (!Array.isArray(raw?.points)) return [];
  return raw.points.filter(p => finite(p?.x) && finite(p?.z)).map(p => ({
    x:p.x,z:p.z,wait:finite(p.wait)?Math.max(0.5,Math.min(120,p.wait)):5,
    facing:finite(p.facing)?p.facing:null, activity:['inspect','work','sit','carry'].includes(p.activity)?p.activity:'idle',
    carried:typeof p.carried==='string'?p.carried:null
  }));
}
export function routineAllowed(record,flags={}) {
  return (!record.requiresFlag||!!flags[record.requiresFlag])&&(!record.unlessFlag||!flags[record.unlessFlag])&&
    (!record.requiresAny?.length||record.requiresAny.some(k=>flags[k]))&&!(record.unlessAny||[]).some(k=>flags[k]);
}

export function createAmbientTalk(scenes, props) {
  const eligible=(scenes||[]).filter(scene=>scene.id&&scene.participants?.length>=2&&scene.lines?.length&&scene.participants.every(id=>props[id]));
  const cooldown=new Map();let active=null,clock=0,probe=0;
  const nodes=scene=>scene.participants.map(id=>props[id]);
  const canHear=(a,b,ctx)=>!ctx.blockedBetween||!ctx.blockedBetween(a.x,a.z,b.x,b.z);
  const ready=(scene,ctx)=>{
    if (!routineAllowed(scene,ctx.flags)||scene.participants.includes(ctx.target))return false;
    const actors=nodes(scene), listener=ctx.listener;
    if (!listener||actors.some(n=>!n||n.visible===false||distance(n.position,listener)>7||!canHear(n.position,listener,ctx)))return false;
    return actors.every(n=>distance(n.position,actors[0].position)<4.3&&canHear(n.position,actors[0].position,ctx));
  };
  function stop(){if(active)cooldown.set(active.scene.id,clock+Math.max(30,active.scene.cooldown||75));active=null;}
  function gesture(){const line=active.scene.lines[active.index];const node=props[line.speaker];if(node)cueGesture(node,line.gesture||'talkStand');}
  return {
    count:eligible.length,
    update(dt,ctx){
      if(ctx.paused){stop();return;}
      clock+=dt;
      if(active){
        if(!ready(active.scene,ctx)){stop();return;}
        active.remaining-=dt;
        if(active.remaining<=0){active.index++;active.remaining=4.2;if(active.index>=active.scene.lines.length)stop();else gesture();}
        return;
      }
      probe-=dt;if(probe>0)return;probe=1.0;
      const scene=eligible.find(s=>(cooldown.get(s.id)||0)<=clock&&ready(s,ctx));
      if(scene){active={scene,index:0,remaining:4.2};gesture();}
    },
    partner(node){if(!active)return null;const people=nodes(active.scene);return people.includes(node)?people.find(n=>n!==node):null;},
    caption(){if(!active)return null;const line=active.scene.lines[active.index];const node=props[line.speaker];return node?{node,text:line.text}:null;}
  };
}
export function createNpcRoutines(npcs, props, scenes=[]) {
  const actors = [];
  const obstacles = [];
  for (const npc of npcs || []) {
    const node = props[npc.id];
    if (!node) continue; // projected actors absent from this room remain absent
    obstacles.push(node);
    const points = pointsOf(npc.routine);
    if (!points.length) continue;
    node.userData.npcRoutine = true;
    node.userData.npcMoving = false;
    actors.push({id:npc.id, signature:routeSignature(points, npc.routine), node, points, config:npc.routine,
      activity:'idle', speed:Math.max(0.3,Math.min(2,finite(npc.routine.speed)?npc.routine.speed:1.1)),
      index:0, wait:Math.max(0,finite(npc.routine.delay)?npc.routine.delay:3), path:null, nav:null});
  }
  const ambient=createAmbientTalk(scenes,props);
  const guardAmbient=createArrivalGuardAmbient(actors,props);
  const idle = a => {
    const d = a.node.userData;
    d.npcMoving=false; d.npcMoveSpeed=0; d.npcActivity='idle'; d.npcAnchor=null; d.npcCarried=null;
  };
  const reached = a => {
    const point=a.points[a.index];
    a.arriving=false;
    a.wait=point.wait; a.index=(a.index+1)%a.points.length; a.path=null;
    a.anchor=nearestAnchor(point,props);
    a.facing=point.activity==='work' && a.anchor ? a.anchor.facing : point.facing;
    a.activity=point.activity==='sit' && !a.anchor ? 'idle' : point.activity;
    a.carried=point.carried || (a.anchor?.kind==='workbench' ? 'tool' : null);
    a.gestureWait=0.9; idle(a);
  };
  const turn = (node,to,dt) => {
    const d=angleDelta(node.rotation.y,to);
    node.rotation.y += Math.max(-4*dt,Math.min(4*dt,d));
  };
  // The narrative flag transfers ownership to the medbay immediately.
  // This actor is only the visible walk out of the currently mounted lobby.
  const doctor=actors.find(a=>a.id==='vonom'&&['arrival-exam','medical-transit','medical-records'].includes(a.config.role));
  const corridor=doctor?.config.role==='medical-transit';
  const door=corridor?props.corridor_medbay_door:props.main_door;
  if(doctor?.config.arriving)doctor.arriving=true;
  function beginVonomDeparture(){
    if(!doctor||!door||doctor.node.visible===false||doctor.departing)return false;
    const a=doctor;
    a.departing=true;a.path=null;a.wait=0;a.blockedFor=0;
    a.node.userData.npcDeparting=true;
    a.exit=corridor?{x:door.position.x-TRANSIT.corridorApproach,z:door.position.z}:{x:door.position.x,z:door.position.z-TRANSIT.hallApproach};
    idle(a);
    return true;
  }
  let opened=0;
  function openDoor(value){
    if(opened===value)return;
    opened=value;
    const smooth=value*value*(3-2*value);
    if(door.userData?.openForTransit)door.userData.openForTransit(smooth);
    else for(const child of door.children||[]){
      if(!/^door-(leaf|handle|lever|indicator)$/.test(child.name))continue;
      child.userData.closedY??=child.position.y;
      child.position.y=child.userData.closedY-TRANSIT.shutterTravel*smooth;
    }
  }
  function crossing(a,dt){
    const node=a.node,pos=node.position;
    const axis=corridor?'x':'z',yaw=corridor?Math.PI/2:0;
    const end=door.position[axis];
    turn(node,yaw,dt);
    if(pos[axis]>=end-ARRIVE){
      // Keep the saved capsule inside the room, but take the last step
      // clear of the moving leaf before it closes behind the actor.
      const stride=node.userData.npcDoorStep||0;
      if(stride<TRANSIT.thresholdStride){
        node.userData.npcDoorStep=Math.min(TRANSIT.thresholdStride,stride+dt*a.speed);
        node.userData.npcMoving=true;node.userData.npcMoveSpeed=a.speed;
        return;
      }
      openDoor(Math.max(0,opened-dt/TRANSIT.doorSeconds));
      if(!opened){
        a.departing=false;a.onward=corridor?TRANSIT.followMedbaySeconds:TRANSIT.followCorridorSeconds;
        node.visible=false;idle(a);
      }
      return;
    }
    openDoor(Math.min(1,opened+dt/TRANSIT.doorSeconds));
    if(opened<1||Math.abs(angleDelta(node.rotation.y,yaw))>.16)return;
    const step=Math.min(dt*a.speed,end-pos[axis]);
    pos[axis]+=step;
    node.userData.npcMoving=true;node.userData.npcMoveSpeed=step/dt;
  }
  if(corridor)beginVonomDeparture();
  return {
    beginVonomDeparture,
    resetTransit:()=>openDoor(0),
    count:actors.length+ambient.count,
    caption:()=>ambient.caption(),
    cancelGuardAmbient:()=>guardAmbient?.cancel(),
    resetGuardAmbient:()=>guardAmbient?.reset(),
    snapshot() {
      const out = {};
      for (const a of actors) {
        const p = a.node.position, rotation = a.node.rotation.y;
        out[a.id] = {
          signature: a.signature, x: p.x, z: p.z, rotation, index: a.index, wait: a.wait,
          ...(a.departing?{departing:true,crossing:!!a.crossing,doorStep:a.node.userData.npcDoorStep||0,opened}:{}),
          ...(a.onward>0?{onward:a.onward}:{}),
          ...(a.arriving?{arriving:true}:{}),
          activity: a.activity, facing: finite(a.facing) ? a.facing : null,
          carried: typeof a.carried === 'string' ? a.carried : null
        };
      }
      return out;
    },
    restore(raw, validatePose) {
      if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { return 0; }
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
      let restored = 0;
      for (const a of actors) {
        const entry = raw[a.id], node = a.node;
        if (!entry || typeof entry !== 'object' || node.visible === false) continue;
        if (entry.signature !== a.signature) continue;
        const { x, z, rotation, index, wait } = entry;
        if (!finite(x) || !finite(z) || !finite(rotation)) continue;
        if (!Number.isInteger(index) || index < 0 || index >= a.points.length) continue;
        if (!finite(wait) || wait < 0 || wait > MAX_WAIT) continue;
        if (validatePose?.(a.id, { x, z, rotation }) !== true) continue;
        node.position.x = x; node.position.z = z; node.rotation.y = rotation;
        a.index = index; a.path = null; a.nav = null;
        const d = node.userData;
        if (wait > 0) {
          a.wait = wait;
          const prev = a.points[(index - 1 + a.points.length) % a.points.length];
          const point = distance({ x, z }, prev) <= ARRIVE + 1e-6 ? prev : null;
          const anchor = point ? nearestAnchor(point, props) : null;
          a.anchor = anchor;
          a.activity = point ? (point.activity === 'sit' && !anchor ? 'idle' : point.activity) : 'idle';
          a.facing = point ? (point.activity === 'work' && anchor ? anchor.facing : point.facing) : null;
          a.carried = point ? (point.carried || (anchor?.kind === 'workbench' ? 'tool' : null)) : null;
          a.gestureWait = 0.9;
          d.npcMoving = false; d.npcActivity = a.activity; d.npcAnchor = a.anchor; d.npcCarried = a.carried;
        } else {
          a.wait = 0; a.activity = 'idle'; a.facing = null; a.anchor = null; a.carried = null; a.gestureWait = 0;
          d.npcMoving = false; d.npcActivity = 'idle'; d.npcAnchor = null; d.npcCarried = null;
        }
        if(a===doctor && a.config.role==='medical-records')a.arriving=entry.arriving===true;
        if(a===doctor && entry.departing===true && (a.departing||beginVonomDeparture())){
          const aligned=corridor?Math.abs(z-a.exit.z)<.05&&x>=a.exit.x-.05:Math.abs(x-a.exit.x)<.05&&z>=a.exit.z-.05;
          a.crossing=entry.crossing===true && aligned;
          if(a.crossing){
            node.userData.npcDoorStep=finite(entry.doorStep)?Math.min(TRANSIT.thresholdStride,Math.max(0,entry.doorStep)):0;
            openDoor(finite(entry.opened)?Math.min(1,Math.max(0,entry.opened)):1);
          }
        }
        restored++;
      }
      return restored;
    },
    update(dt,nav,ctx={}) {
      if (!finite(dt)||dt<=0) return;
      dt=Math.min(dt,0.1);
      if(doctor?.onward>0&&!ctx.paused)doctor.onward=Math.max(0,doctor.onward-dt);
      ambient.update(dt,ctx);
      guardAmbient?.update(dt,nav,ctx);
      if (ctx.paused||!nav?.strictRoute) { actors.filter(a=>!guardAmbient?.handles(a.id)).forEach(idle); return; }
      for (const node of obstacles) {
        const partner=ambient.partner(node);
        if(partner)turn(node,Math.atan2(partner.position.x-node.position.x,partner.position.z-node.position.z),dt);
      }
      for (const a of actors) {
        if(guardAmbient?.handles(a.id))continue;
        const node=a.node, pos=node.position;
        if (node.visible===false||(!a.departing&&ctx.target===node.userData.tag)||ambient.partner(node)||!routineAllowed(a.config,ctx.flags)) { idle(a); continue; }
        if(a.arriving&&node.userData.npcBattleActor?.ready===false){idle(a);continue;}
        if(a.departing){
          idle(a);
          if(node.userData.npcConversation||node.userData.npcBattleActor?.ready===false)continue;
          if(a.crossing){crossing(a,dt);continue;}
          if(distance(pos,a.exit)<=ARRIVE){a.crossing=true;continue;}
        }
        if (a.nav!==nav) { a.path=null; a.nav=nav; }
        if (a.wait>0) {
          a.wait=Math.max(0,a.wait-dt); idle(a); node.userData.npcActivity=a.activity;
          node.userData.npcAnchor=a.anchor || null; node.userData.npcCarried=a.carried || null;
          if (finite(a.facing)) turn(node,a.facing,dt);
          continue;
        }
        a.activity='idle'; a.anchor=null; a.carried=null; a.facing=null;
        idle(a);
        if (!a.path) {
          const target=a.departing?a.exit:a.points[a.index];
          if (distance(pos,target)<=ARRIVE) { reached(a); continue; }
          a.path=nav.strictRoute(pos,target);
          if (!a.path?.length) { a.path=null;a.wait=RETRY;idle(a);continue; }
        }
        while(a.path.length&&distance(pos,a.path[0])<=ARRIVE)a.path.shift();
        if(!a.path.length){if(a.departing)a.path=null;else reached(a);continue;}
        const point=a.path[0], d=distance(pos,point);
        const step=Math.min(a.speed*dt,d);
        const next={x:pos.x+(point.x-pos.x)*step/d,z:pos.z+(point.z-pos.z)*step/d};
        // Never push through a newly appearing collider; wait and ask for a route again.
        const resolved=nav.resolve?.(pos,{...next}) || next;
        let slid=false;
        const correction=distance(next,resolved);
        if((a.departing||a.arriving)&&correction>1e-8){
          // For the authored transfer, slide out of a collision instead of
          // keeping the tolerated penetration and retrying the same diagonal.
          // The projected step is bounded by this frame's ordinary speed.
          const oldContact=distance(pos,nav.resolve?.(pos,{x:pos.x,z:pos.z})||pos);
          let tangent=null,best=d-1e-5;
          for(const p of [resolved,{x:next.x,z:pos.z},{x:pos.x,z:next.z}]){
            const clear=nav.resolve?.(pos,{...p})||p;
            const travel=distance(pos,clear),scale=Math.min(1,step/Math.max(travel,1e-8));
            const candidate={x:pos.x+(clear.x-pos.x)*scale,z:pos.z+(clear.z-pos.z)*scale};
            const contact=distance(candidate,nav.resolve?.(pos,{...candidate})||candidate),remaining=distance(candidate,point);
            if(travel>=0.0001&&remaining<best&&contact<=Math.min(.015,oldContact)+1e-8){tangent=candidate;best=remaining;}
          }
          if(!tangent){a.path=null;a.wait=RETRY;idle(a);continue;}
          next.x=tangent.x;next.z=tangent.z;slid=true;
        }else if(correction>0.015){a.path=null;a.wait=RETRY;idle(a);continue;}
        const obstructed = other => other && distance(next,other)<CLEARANCE && distance(next,other)<distance(pos,other)-0.0001;
        const guard=!!guardAmbient&&['guard','arrival_patrol_b'].includes(a.id);
        const guardPeople=guard?Object.values(props).filter(o=>o!==node&&o?.visible!==false&&(o?.userData?.npcId||o?.userData?.npcRoutine)):obstacles.filter(o=>o!==node&&o.visible!==false);
        const people=[...(ctx.positions||[]),...guardPeople.flatMap(o=>guard?[o.position,o.userData.npcSeatPlacement]:[o.position])];
        if (people.some(obstructed)) {
          if(a.departing||a.arriving){
            a.blockedFor=(a.blockedFor||0)+dt;
            if(a.blockedFor<TRANSIT.yieldSeconds)continue;
            if(!a.detoured){
              a.detoured=true;
              const detour=nav.strictRoute(pos,a.exit||a.points[a.index],people);
              if(detour?.length){a.path=detour;continue;}
            }
            // Never restart the same detour at the mouth of a narrow aisle.
            // After yielding, keep moving along the collision-checked path.
          }else if(guard){
            a.blockedFor=(a.blockedFor||0)+dt;
            if(a.blockedFor>=.7){a.path=guardAvoidRoute(nav,pos,a.points[a.index],people);a.blockedFor=0;if(!a.path)a.wait=RETRY;}
          }
          if(!a.departing&&!a.arriving){idle(a);continue;}
        }else {a.blockedFor=0;a.detoured=false;}
        const heading=Math.atan2(next.x-pos.x,next.z-pos.z);
        turn(node,heading,dt);
        if((a.departing||a.arriving)&&Math.abs(angleDelta(node.rotation.y,heading))>.52)continue;
        const actualStep=distance(pos,next);
        pos.x=next.x;pos.z=next.z;node.userData.npcMoving=true;node.userData.npcMoveSpeed=(slid?actualStep:step)/dt;
        node.userData.npcCarried=a.points[a.index].carried;
        if (slid?distance(pos,point)<=ARRIVE:step>=d-1e-8) { a.path.shift(); if (!a.path.length) {if(a.departing)a.path=null;else reached(a);} }
      }
    }
  };
}

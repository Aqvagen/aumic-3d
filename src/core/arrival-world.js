import { t } from '../i18n.js';
import CONFIG from '../../assets/data/config.json' with {type:'json'};
import { MAREK_PROTOTYPE1_RUNTIME } from '../world/npc-run-motion.js';
// Persistent consequences of the first later visit to the Iron module.
export function arrivalRoomFacts(roomId, flags = {}) {
  if (roomId !== 'loc_iron_hub') return [];
  const result = [];
  if (flags.f_sq10_issued && flags.f_sq10_pending_lin_transfer && !flags.f_sq10_lin_transferred) result.push('f_sq10_lin_transferred');
  if (flags.f_sq10_refused && flags.f_sq10_pending_old_filter_loss && !flags.f_sq10_worker_lost) result.push('f_sq10_worker_lost');
  return result;
}
function visibleEncounterActor(actor,flags) {
  if (!actor || typeof actor !== 'object') return true;
  return (!actor.requiresFlag || !!flags[actor.requiresFlag]) &&
    (!actor.unlessFlag || !flags[actor.unlessFlag]) &&
    !(actor.unlessFlags || []).some(key => flags[key]);
}
export function projectArrivalObjects(room, flags = {}) {
  return (room?.objects || []).filter(actor => visibleEncounterActor(actor, flags));
}
export function projectArrivalEnemies(room, flags = {}, alarm = null) {
  const authored=(room?.enemies || []).filter(actor => visibleEncounterActor(actor, flags));
  if(room?.id==='loc_cocoon_sector_z'&&flags.f_arrival_queue_grudge&&flags.f_arrival_onboarding_complete&&!flags.f_arrival_queue_ambush_resolved&&!alarm?.deadNpcs?.includes('arrival_queue_marek'))return [...authored,{id:'arrival_queue_marek_ambush',npcId:'arrival_queue_marek',arrivalActor:true,enemy:'warehouse_worker',model:MAREK_PROTOTYPE1_RUNTIME,x:-40,z:47.2,rot:1.570796,overrides:{name:t('npc.arrival_queue_marek.name'),tactic:'rush',xp:15,credits:0,drop:null}}];
  if(room?.id!=='loc_main'||!flags.f_arrival_security_alert||flags.f_arrival_security_resolved||!alarm?.enemies)return authored;
  return [...authored,...alarm.enemies.filter(actor=>!alarm.dead?.includes(actor.id))];
}
export function projectArrivalNPCs(room, flags = {}, active = false, alarm = null) {
  const effective = { ...flags };
  if (active) for (const key of arrivalRoomFacts(room?.id, flags)) effective[key] = true;
  const allowed=(room?.npcs || []).filter(npc => visibleEncounterActor(npc, effective)&&!(room?.id==='loc_main'&&npc.id==='arrival_queue_marek'&&effective.f_arrival_queue_grudge&&effective.f_arrival_onboarding_complete));
  if(room?.id!=='loc_main'||!alarm?.enemies||!effective.f_arrival_security_alert)return allowed;
  const removed=new Set(alarm.deadNpcs||[]);
  if(!effective.f_arrival_security_resolved&&alarm.stage!=='evacuating'){
    for(const enemy of alarm.enemies)if(enemy.npcId)removed.add(enemy.npcId);
    // Old saves keep their already evacuated state. New participants remain
    // in their ordinary live NPC nodes until their own confirmed escape.
    for(const id of alarm.evacuated||[])removed.add(id);
    for(const c of alarm.civilians||[])if(c.escaped||c.dead)removed.add(c.npcId);
  }
  const remaining=allowed.filter(npc=>!removed.has(npc.id));
  if(!effective.f_arrival_security_resolved&&alarm.stage==='combat'){
    const positions=new Map((alarm.civilians||[]).filter(c=>!c.escaped&&!c.dead).map(c=>[c.npcId,c]));
    return remaining.map(npc=>{const c=positions.get(npc.id);return c?{...npc,x:c.x,z:c.z,rot:c.rot??npc.rot}:npc;});
  }
  return remaining;
}

// Only one room is mounted. Carry the visible end of the walk across an
// immediate linked transition without changing the quest's NPC projection.
export function vonomTransitCast(room,cast,previous,memory,restoring){
  const saved=memory?.[room.id]?.vonom;
  const prior=memory?.[previous]?.vonom;
  const following=!restoring && (prior?.crossing || prior?.onward>0);
  if(room.id==='loc_corridor' && (restoring?saved?.departing:previous==='loc_main'&&following)){
    const exit=room.objects.find(o=>o.id==='corridor_medbay_door');
    if(!exit||cast.some(n=>n.id==='vonom'))return cast;
    const x=room.spawn.x+CONFIG.vonomTransit.spawnLead,z=exit.position.z;
    return [...cast,{id:'vonom',x,z,rot:Math.PI/2,routine:{
      role:'medical-transit',delay:0,points:[{x:exit.position.x,z}]
    }}];
  }
  if(room.id==='loc_medbay' && previous==='loc_corridor' && following){
    return cast.map(n=>n.id!=='vonom'?n:{...n,x:room.spawn.x+CONFIG.vonomTransit.spawnLead,z:room.spawn.z,
      rot:room.spawn.facing,routine:{...n.routine,delay:0,arriving:true}});
  }
  return cast;
}

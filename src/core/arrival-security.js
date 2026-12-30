import {t} from '../i18n.js';
import {AEGIS_HORIZON_GUARD_RUNTIME} from '../world/npc-run-motion.js';
// Game-only encounter projection for the arrival lobby. Layout supplies all anchors.
// No weapon/rig implementation: use the existing abstract battle profiles.
const GUARD_MODEL='assets/models/characters/aegis_nova/aegis_nova.glb';
const TURRET_MODEL='assets/models/enemies/turret/turret.glb';
// Generic locals use the original shared civilian copy, not the current player rig.
const CIVILIAN_MODEL='assets/models/GG_FULL_ANIM.glb';
const valid=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z);
const isGuard=n=>n?.id==='guard'||n?.routine?.role==='checkpoint-patrol';
const civilianTactic=id=>id==='arrival_queue_marek'?'rush':id==='vonom'?'support':'retreat';
const guardGear=Object.freeze({handR:'pulse_rifle',body:'cf_vest'});
function guardUnit(id,p,npcId,placement=null){
 const officer=placement?.characterId==='guard_officer';
 return {id,npcId,enemy:'guard',model:officer?AEGIS_HORIZON_GUARD_RUNTIME:GUARD_MODEL,...(officer?{characterId:'guard_officer'}:{}),x:p.x,z:p.z,rot:p.rot??0,overrides:{...(officer?{name:t(placement?.name)||t('npc.guard_officer.name')}:{}),weapon:'pulserifle',gear:{...guardGear},tactic:'cover',credits:0}};
}
export function planArrivalSecurity(room,targetId,live={},flags={},prior=null,options=null){
 const spec=room?.arrivalSecurity;
 if(room?.id!=='loc_main'||!spec||(flags.f_arrival_security_resolved&&!prior))return null;
 const active=(room.npcs||[]).filter(n=>!prior?.deadNpcs?.includes(n.id)&&(!n.requiresFlag||flags[n.requiresFlag])&&(!n.unlessFlag||!flags[n.unlessFlag]));
 const target=active.find(n=>n.id===targetId);
 if(!target)return null;
 const pose=n=>valid(live[n.id])?live[n.id]:n;
 const enemies=active.filter(isGuard).filter(n=>valid(pose(n))).map(n=>guardUnit(n.id+'_hostile',pose(n),n.id,n));
 // Non-hostile present actors join initiative. Existing joinRadius is the
 // authoritative encounter boundary; the live engine requires an actual node.
 const civilians=active.filter(n=>!isGuard(n)&&n.id!==targetId&&
   (!options?.requireLive||valid(live[n.id]))&&valid(pose(n))&&
   (!valid(options?.centre)||!Number.isFinite(options?.radius)||Math.hypot(pose(n).x-options.centre.x,pose(n).z-options.centre.z)<=options.radius))
   .map(n=>{const p=pose(n);return {id:n.id+'_civilian',npcId:n.id,enemy:'warehouse_worker',x:p.x,z:p.z,rot:p.rot??0,
     overrides:{name:n.name?(t(n.name)||n.name):n.id,xp:0,credits:0,drop:null}};});
 if(!isGuard(target)){
   const p=pose(target);if(!valid(p))return null;
   const registryModel=typeof options?.resolveModel==='function'?options.resolveModel(targetId):null;
   enemies.push({id:targetId+'_hostile',npcId:targetId,arrivalActor:true,enemy:'warehouse_worker',model:target.model||registryModel||CIVILIAN_MODEL,x:p.x,z:p.z,rot:p.rot??0,
    overrides:{name:target.name?(t(target.name)||target.name):targetId,tactic:civilianTactic(targetId),abilities:targetId==='vonom'?['medic_heal']:[],xp:0,credits:0,drop:null}});
 }
 for(const [i,shutter] of (spec.shutters||[]).entries())if(!prior?.dead?.includes('arrival_reinforcement_'+(i+1))&&valid(shutter.spawn))enemies.push(guardUnit('arrival_reinforcement_'+(i+1),shutter.spawn,null));
 for(const [i,bay] of (spec.bays||[]).entries())if(!prior?.dead?.includes('arrival_turret_'+(i+1))&&valid(bay))enemies.push({id:'arrival_turret_'+(i+1),enemy:'turret',model:TURRET_MODEL,x:bay.x,z:bay.z,rot:0,overrides:{xp:0,credits:0,drop:null}});
 return {targetId, targetEnemyId:targetId+'_hostile', enemies, civilians};
}


// Choose floor cells for the fictional scene props before any deployment node is
// made visible. Bay anchors are ceiling positions, not walkable actor starts.
export function resolveArrivalTurretCells(plan,grid,rect,occupied=[],actorRadius=0){
 const enemies=plan?.enemies||[],turret=e=>e.id?.startsWith('arrival_turret_');
 const skipped=[],reserved=[],result=[];
 const blockedIds=new Set(plan?.dead||[]);
 const maxX=grid&&rect?grid.x0+rect.w:NaN,maxZ=grid&&rect?grid.z0+rect.d:NaN;
 const cellOf=p=>grid&&valid(p)&&p.x>=grid.x0&&p.z>=grid.z0&&p.x<maxX&&p.z<maxZ?
  Math.floor((p.z-grid.z0)/grid.cell)*grid.w+Math.floor((p.x-grid.x0)/grid.cell):null;
 const used=new Set();
 const reserve=p=>{if(!valid(p))return;reserved.push(p);const cell=cellOf(p);if(cell!==null)used.add(cell);};
 for(const p of occupied)reserve(p);
 for(const e of enemies)if(!turret(e)&&!blockedIds.has(e.id))reserve(e);
 for(const c of plan?.civilians||[])if(!c.dead&&!c.escaped)reserve(c);
 const clearance=Math.max(0,Number(actorRadius)||0)*2;
 for(const e of enemies){
  if(!turret(e)||blockedIds.has(e.id)){result.push(e);continue;}
  let best=null,distance=Infinity;
  if(grid&&rect&&valid(e))for(let j=0;j<grid.h;j++)for(let i=0;i<grid.w;i++){
   const index=j*grid.w+i;if(grid.blocked[index]||used.has(index))continue;
   const p={x:grid.x0+(i+.5)*grid.cell,z:grid.z0+(j+.5)*grid.cell};
   if(p.x>=maxX||p.z>=maxZ||reserved.some(o=>Math.hypot(p.x-o.x,p.z-o.z)<clearance-1e-9))continue;
   const d=(p.x-e.x)**2+(p.z-e.z)**2;
   if(d<distance){best=p;distance=d;}
  }
  if(!best){skipped.push(e.id);continue;}
  result.push({...e,...best});reserve(best);
 }
 return {enemies:result,skipped};
}

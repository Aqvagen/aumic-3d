/* R-7: bounded utility planner. Shared by live game and balance lab, pure reads only.
   Scores are relative preference points, not balance stats. */
import {canAct,livingFoes,hasStatus,hpPct,profileOf,rollMistake,overwatchRisk,tacticMoveCell} from './ai.js';
import {abilityDefOf,battleWeaponsOf,battleActionCost,cellAtPoint,cellCentreOf,coverAtCellFor,reachableCells} from './scene.js';
import {effectValue} from '../core/equipment-effects.js';
import {droneHas,droneUpgrade} from '../core/drone-system.js';

const n=(v,d=0)=>Number.isFinite(v)?v:d;
const gap=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const los=(b,a,t)=>!b.hasLineOfSight||b.hasLineOfSight(a.x,a.z,t.x,t.z);
const EPS=1e-6;
const base={rangeFraction:.65,damage:1,control:1,support:1,defense:.8,risk:1,combo:1,focus:.8,ability:1,retreatHpPct:30,move:1,stationary:0,finishBias:1,finishHpPct:30,apEfficiency:.25,stunBias:1,dotBias:1,markBias:1,controlBias:1,positiveCombo:1,buffBias:1,healAtPct:75,medkitAtPct:30,healEmergencyPct:35,areaBias:1,minAreaTargets:1,stillSkillBias:1,mobilitySkillBias:1};
const aliases={rush:'assault',cover:'shooter',flank:'flanker',surround:'surround',hold:'stationary',support:'support',disable:'engineer',retreat:'tank'};
export function roleOf(data,unit,opts={}){
 const roles=data?.ai?.roles||{}, requested=opts.role||unit?.aiRole||unit?.aiTactic||data?.ai?.roleByType?.[unit?.type]||opts.tactic||'shooter';
 const id=roles[requested]?requested:aliases[requested]||'shooter';
 const r={...base,...roles[id],...unit?.aiOverrides,...opts.roleOverrides};
 for(const [k,v] of Object.entries(base))r[k]=n(r[k],v);
 r.rangeFraction=Math.max(.05,Math.min(1,r.rangeFraction));r.retreatHpPct=Math.max(0,Math.min(100,r.retreatHpPct));
 for(const k of ['finishHpPct','healAtPct','medkitAtPct','healEmergencyPct'])r[k]=Math.max(0,Math.min(100,r[k]));
 r.minAreaTargets=Math.max(1,Math.min(8,Math.floor(r.minAreaTargets)));r.apEfficiency=Math.max(0,Math.min(1,r.apEfficiency));
 return {...r,id};
}
/* A party of game NPCs shares a virtual encounter group, not extra stats.
   IDs of fallen NPCs stay in the roster so slot identity does not jump. */
export function squadOf(b,u,data,opts={}){
 const r=roleOf(data,u,opts),cfg=data?.ai?.squads?.[r.id];
 if(u.kind!=='enemy'||!cfg||u.aiSquad==='none')return null;
 const cohesive=cfg.mode==='cohesive';
 const roster=(b.units||[]).filter(v=>v.side===u.side&&v.kind==='enemy'&&v.aiSquad!=='none'&&roleOf(data,v).id===r.id&&String(v.aiSquad||'')===String(u.aiSquad||'')&&(!cohesive||v.type===u.type)).sort((a,b)=>String(a.id).localeCompare(String(b.id)));
 const size=Math.max(1,Math.min(4,Math.floor(n(cfg.size,4)))),idx=roster.indexOf(u);
 if(idx<0)return null;
 const group=roster.slice(Math.floor(idx/size)*size,Math.floor(idx/size)*size+size);
 const live=group.filter(v=>!v.dead&&!v.downed);
 if(live.length<2)return null;
 const slot=cohesive?'unit':cfg.slots?.[idx%size]||'damage', weights=cohesive?(cfg.sharedWeights||{}):(cfg.slotWeights?.[slot]||{});
 return {slot,weights,cohesive,members:live.map(v=>v.id),group:u.aiSquad||'auto:'+Math.floor(idx/size)};
}
const activeRange=(u,data)=>n(battleWeaponsOf(u,data)[0]?.def?.range,n(u.natural?.range,0));
const abilityRange=(u,d,data)=>{const e=d.effect||{};return e.activeWeaponRange||e.weaponRange?activeRange(u,data):n(d.range)+(e.heal!=null||e.healAllies?effectValue(u,'healing_ability_range'):0)+(String(e.requiresItem||'').startsWith('grenade_')?effectValue(u,'grenade_throw_range'):0);};
const targetClass=(t,data)=>t.targetClass||(t.kind==='hero'?data.hero?.targetClass:data.enemies?.[t.type]?.targetClass);
const statusIds=(e,t,data)=>[typeof e.status==='string'?e.status:null,e.pinned?'pinned':null,e.stun?'stunned':null,Number.isFinite(e.mark)?'marked':null,e.droneTracking?'drone_tracking':null,e.hack&&targetClass(t||{},data||{})==='mechanical'?'hacked':null,e.removeCover?'noCover':null,e.stunClass&&targetClass(t||{},data||{})===e.stunClass?'stunned':null,e.paralytic&&targetClass(t||{},data||{})==='organic'?'pinned':null,e.flash?'stunned':null].filter(Boolean);
function statusValue(t,e,r,data){
 const pairs=(data.statusCombos||[]).map(x=>[x.a,x.b]);
 let value=0;const actual=targetClass(t,data);
 if(e.requiredTargetClass&&actual&&e.requiredTargetClass!==actual)return 0;
 for(const id of new Set(statusIds(e,t,data))){
  if(hasStatus(t,id))continue;
  const needed=data.statuses?.[id]?.targetClass||data.statuses?.[id]?.requiredTargetClass;
  if(needed&&actual&&needed!==actual)continue;
  const weight=id==='stunned'||id==='hacked'?r.stunBias:['toxin','burning','bleeding'].includes(id)?r.dotBias:['marked','drone_tracking','exposed','noCover'].includes(id)?r.markBias:r.controlBias;
  value+=r.control*weight*(id==='hacked'?6:id==='stunned'?5:id==='pinned'?3.5:2.5)*(e.flash?.75:1);
  if(pairs.some(p=>p.includes(id)&&p.some(other=>other!==id&&hasStatus(t,other))))value+=4*r.combo;
 }
 return value;
}
function expectedDice(v){
 if(Number.isFinite(v))return v;
 const m=String(v||'').match(/^(\d+)d(\d+)([+-]\d+)?$/i);
 return m?Number(m[1])*(Number(m[2])+1)/2+Number(m[3]||0):0;
}
function positiveValue(t,id,r,data,base=1.5){
 if(hasStatus(t,id))return 0;
 return base*r.buffBias+((data.positiveStatusCombos||[]).some(p=>p.a===id&&hasStatus(t,p.b)||p.b===id&&hasStatus(t,p.a))?3*r.positiveCombo:0);
}
function usable(u,id,d,data){
 const e=d?.effect||{};
 if(!d||n(u.cooldowns?.[id])>0||(d.oncePerBattle&&u.usedOnce?.includes(id))||(e.requiresStill&&u.movedThisTurn)||(e.requiresItem&&!n(u.items?.[e.requiresItem])))return false;
 if(d.drone&&n(u.droneUses?.[id])>0&&(!droneHas(u,'parallel')||d.oncePerBattle||n(u.droneUses?.[id])>=2||(u.droneDoubleIds||[]).length>=n(droneUpgrade(u,'drone_parallel').doubleLimit,1)))return false;
 return n(u.ap)+EPS>=battleActionCost(u,{ability:id},data);
}
function key(a){return [a.kind,a.id||'',a.targetId||'',a.cell?.i??'',a.cell?.j??'',a.options?.destination?.x??'',a.options?.destination?.z??''].join(':');}
export function planProfileActions(b,unitId,opts={}){
 const u=b?.unit(unitId);if(!canAct(u))return [];
 const data=opts.combatData||{},r=roleOf(data,u,opts),difficulty=opts.profile||profileOf(data,opts.profileId);
 const g=b.grid,all=livingFoes(b,u),friends=(b.units||[]).filter(v=>v.side===u.side&&!v.dead&&v.kind!=='decoy');
 const valid=all.filter(t=>u.side!=='party'||b.visibleToParty?.(t)!==false);
 const taunt=u.statuses?.find(s=>s.id==='provoked'&&s.turns>0)?.source;
 const forced=valid.find(v=>v.id===taunt),foes=forced?[forced]:valid;
 const reach=activeRange(u,data),attackCost=Math.max(1,n(battleActionCost(u,{},data),2));
 const stationary=r.stationary>0||u.stationary,retreat=r.retreatHpPct>0&&hpPct(u)<=Math.max(0,Math.min(100,r.retreatHpPct+n(difficulty.retreatHpPct,30)-30));
 const caution=n(difficulty.caution,1),focus=n(difficulty.focus,1);
 const squad=squadOf(b,u,data,opts),teamplay=squad?Math.max(0,n(r.teamplay,1)):0;
 const formation=squad?Math.max(0,n(r.formation,1)):0;
 const groupMates=squad?.cohesive&&g?(squad.members.filter(id=>id!==u.id).map(id=>b.unit(id)).filter(Boolean)):[];
 const spread=p=>groupMates.length?Math.max(...groupMates.map(v=>gap(p,v))):0;
 const spreadNow=spread(u),groupLimit=Math.max(2,n(r.groupRadiusCells,5))*n(g?.cell,1);
 const groupAllows=p=>!groupMates.length||formation===0||spread(p)<=Math.max(groupLimit,spreadNow)+EPS;
 const groupValue=p=>groupMates.length&&formation>0?-Math.max(0,spread(p)-groupLimit*.65)*formation:0;
 const bonusFor=e=>teamplay*((Number.isFinite(e.mark)?n(squad?.weights.mark):0)+(statusIds(e).some(id=>id==='suppressed'||id==='pinned')?n(squad?.weights.control):0));
 const candidates=[],exclude=opts.exclude||new Set();
 const add=(a,s,reason)=>{if(Number.isFinite(s)&&s>0&&!exclude.has(key(a)))candidates.push({...a,score:s,reason:r.id+(squad?' ['+squad.slot+']':'')+': '+reason});};
 const shotCache=new Map();
 const forecast=(actor,t,id)=>{const k=actor.id+':'+t.id+':'+(id||'');if(!shotCache.has(k))shotCache.set(k,b.forecast?.(actor.id,t.id,id?{ability:id}:undefined));return shotCache.get(k);};
 const markedBonus=t=>hasStatus(t,'marked')?teamplay*n(squad?.weights.damage,0):0;
 const threatBonus=t=>markedBonus(t)+(1-hpPct(t)/100)*r.focus*focus*2+(hpPct(t)<=r.finishHpPct?r.finishBias*2:0)+(opts.focusIds?.includes(t.id)?r.focus*focus:0)+(t.kind==='decoy'?3:0)+(t.id===opts.currentTargetId?0.2*r.focus:0);
 const valueShot=(f,t)=>{const hit=n(f?.hitChance)/100,damage=n(f?.damageAvg);return r.damage*(hit*Math.min(damage,t.hp)+((damage>=t.hp&&t.hp>0)?hit*3*r.finishBias:0))+threatBonus(t);};
 const attackValue=t=>{
  if(gap(u,t)>reach+EPS||!los(b,u,t))return 0;
  const f=forecast(u,t);if(!f?.ok||f.canAttack===false||n(f.apCost,attackCost)>u.ap+EPS)return 0;
  const score=valueShot(f,t);
  const effects=[...(battleWeaponsOf(u,data)[0]?.def?.onHit||[]),...(u.onHitStatuses||[])];
  const bonus=effects.filter(e=>!e.requiredTargetClass||e.requiredTargetClass===t.targetClass).reduce((v,e)=>v+statusValue(t,e,r,data),0)*n(f.hitChance)/100;
  add({kind:'attack',targetId:t.id},score+bonus,'attack '+t.id);
  return score+bonus;
 };
 let bestAttack=0;for(const t of foes)bestAttack=Math.max(bestAttack,attackValue(t));
 const hasDecoy=(b.units||[]).some(v=>v.kind==='decoy'&&v.side===u.side&&!v.dead);
 const anyHurt=friends.some(v=>!v.downed&&hpPct(v)<70);
 const used=opts.used||new Map();
 const maxUse=(id,d)=>d.drone&&droneHas(u,'parallel')?2:1;
 for(const id of u.abilities||[]){
  const d=abilityDefOf(id,u,data);if(!usable(u,id,d,data)||n(used.get(id))>=maxUse(id,d))continue;
  const e=d.effect||{},kind=d.target||'self',cost=battleActionCost(u,{ability:id},data);
  const abilityScore=s=>s*r.ability*(1+r.apEfficiency*(attackCost-Math.max(1,cost))/(attackCost+Math.max(1,cost)))-Math.max(0,cost-attackCost)*.45;
  if(e.pickCell){
   const cells=b.chargeCells?.(u.id,id)||[];if(!cells.length||!g)continue;
   if(e.move&&foes.length&&!stationary){
    let best=null,score=0;const near=foes.slice().sort((a,b)=>gap(u,a)-gap(u,b))[0];
    for(const c of cells){
     const p=cellCentreOf(g,c.i,c.j),gain=gap(u,near)-gap(p,near);if(!groupAllows(p))continue;
     const landing=gap(p,near)<=reach+EPS&&los(b,p,near);
     const s=gain*.9+(landing&&u.ap-cost>=attackCost?3.3:0);
     if(gain>.5&&s>score){best=p;score=s;}
    }
    if(best)add({kind:'ability',id,targetId:u.id,options:{destination:best}},abilityScore(score*r.move*r.mobilitySkillBias),'mobility');
   }else if(e.decoy&&!hasDecoy&&foes.length){
    const best=cells.map(c=>cellCentreOf(g,c.i,c.j)).sort((a,b)=>Math.min(...foes.map(t=>gap(a,t)))-Math.min(...foes.map(t=>gap(b,t))))[0];
    if(best)add({kind:'ability',id,targetId:u.id,options:{destination:best}},abilityScore((retreat?5:2)*r.defense),'decoy');
   }else if(e.portableCover&&foes.length&&g){
    const near=foes[0],here=cellAtPoint(g,u.x,u.z);
    if(here&&coverAtCellFor(g,here,near)==='none'){
     const p=cells.map(c=>cellCentreOf(g,c.i,c.j)).sort((a,b)=>gap(a,near)-gap(b,near))[0];
     if(p)add({kind:'ability',id,targetId:u.id,options:{destination:p}},abilityScore((retreat?5:2)*r.defense),'cover');
    }
   }else if((e.area||e.hazard||e.smoke)&&foes.length&&!e.smoke){
    let best=null,sv=0;
    for(const c of cells){
     const p=cellCentreOf(g,c.i,c.j),rad=n(e.area,1),hits=foes.filter(v=>gap(p,v)<=rad+EPS);
     if(hits.length<Math.min(r.minAreaTargets,foes.length)||(!e.enemiesOnly&&e.hitsAllies!==false&&friends.some(v=>!v.downed&&gap(p,v)<=rad+EPS)))continue;
     const val=r.areaBias*hits.reduce((sum,v)=>sum+(e.damage!=null?r.damage*Math.min(v.hp,expectedDice(e.damage))*.65:0)+statusValue(v,e,r,data)+(e.hazard?1.5*r.control:0),0);
     if(val>sv){sv=val;best=p;}
    }
    if(best)add({kind:'ability',id,targetId:u.id,options:{destination:best}},abilityScore(sv),'area');
   }
   continue;
  }
  if(kind==='enemy'||kind==='area'){
   for(const t of foes){
    const ar=abilityRange(u,d,data);if((ar>0&&gap(u,t)>ar+EPS)||!los(b,u,t)||e.requiredTargetClass&&e.requiredTargetClass!==t.targetClass)continue;
    if(e.hack&&t.targetClass!=='mechanical'&&!e.removeCover)continue;
    let value=statusValue(t,e,r,data);
    if(value>0)value+=bonusFor(e);
    const weaponSkill=e.acc!==undefined||e.damage!==undefined||e.damagePerMeter!==undefined;
    if(weaponSkill){const f=forecast(u,t,id);if(f?.ok&&f.canAttack!==false&&n(f.apCost,cost)<=u.ap+EPS)value+=valueShot(f,t);else continue;}
    if(e.droneStrike)value+=3*r.damage;
    if(e.requiresStill&&weaponSkill)value*=r.stillSkillBias+(opts.heroAim?.15:0);
    if(e.hack&&targetClass(t,data)==='mechanical'&&!hasStatus(t,'hacked'))value+=2*r.control*r.stunBias;
    if(e.push)value+=1*r.control;
    if(kind==='area'){
     if(!e.enemiesOnly&&e.hitsAllies!==false&&friends.some(v=>gap(v,t)<=n(e.area,1)+EPS))continue;
     const hits=foes.filter(v=>gap(v,t)<=n(e.area,1)+EPS);if(hits.length<Math.min(r.minAreaTargets,foes.length))continue;
     value=r.areaBias*(value+hits.filter(v=>v!==t).reduce((sum,v)=>sum+Math.min(v.hp,expectedDice(e.damage))*r.damage*.65+statusValue(v,e,r,data),0));
    }
    add({kind:'ability',id,targetId:t.id},abilityScore(value),'skill '+id);
   }
  }else if(kind==='ally'){
   for(const t of friends){
    const ar=abilityRange(u,d,data);if(ar>0&&gap(u,t)>ar+EPS)continue;
    let value=0,options={};
    const negative=b.cleansableStatuses?.(t.id)||[];
    if(e.droneStabilize&&t.downed)value+=10*r.support;
    if(t.downed&&!e.droneStabilize)continue;
    if(e.requiresItem==='medkit'&&hpPct(t)>n(u.kind==='hero'?opts.medkitHpPct:undefined,r.medkitAtPct/100)*100)continue;
    if(e.heal!=null&&hpPct(t)<=r.healAtPct)value+=Math.min(Math.max(0,t.maxHp-t.hp),expectedDice(e.heal)+n(u.attrs?.[e.healAttr]))*.45*r.support*(hpPct(t)<r.healEmergencyPct?1.8:1);
    if(e.droneTherapy&&hpPct(t)<=r.healAtPct)value+=(Math.min(t.maxHp-t.hp,expectedDice(e.droneTherapy))*r.support+positiveValue(t,'drone_therapy',r,data));
    if(e.cleanse&&negative.length)value+=4*r.support;
    if(negative.length&&(e.chooseStatus||e.heal!=null))options.statusId=negative[0].id;
    if(e.intercept&&t!==u&&(hpPct(t)<70||hasStatus(t,'drone_therapy')))value+=r.support*positiveValue(t,'intercepted',r,data,2);
    if(e.grantNextAp&&t!==u&&n(t.nextApBonus)<n(e.grantNextAp))value+=2.5*r.support*r.buffBias;
    if(e.ap&&!hasStatus(t,'stim'))value+=n(e.ap)*r.support+positiveValue(t,'stim',r,data);
    if(e.jointAttack&&t!==u){const tr=activeRange(t,data);const v=valid.filter(x=>gap(t,x)<=tr+EPS&&los(b,t,x)).sort((a,b)=>n(forecast(t,b)?.damageAvg)-n(forecast(t,a)?.damageAvg))[0];if(v){options.attackTargetId=v.id;value+=4*r.support;}}
    add({kind:'ability',id,targetId:t.id,options},abilityScore(value),'support '+id);
   }
  }else if(kind==='self'){
   let v=0;
   if(e.droneAdrenaline&&u.ap<=2&&foes.length)v=7;
   if(e.ap&&u.ap<2&&foes.length)v=n(e.ap)*2;
   if(e.droneScout||e.scout)v=foes.length?0:3;
   if(e.teamInspired)v=friends.filter(t=>t!==u&&!t.downed&&gap(u,t)<=n(e.teamInspired)+EPS).reduce((sum,t)=>sum+positiveValue(t,'inspired',r,data)*r.support,0);
   if(e.healAllies&&anyHurt){const h=e.healAllies;v=friends.filter(t=>!t.downed&&gap(u,t)<=n(h.radius,5)+EPS&&hpPct(t)<=r.healAtPct).reduce((sum,t)=>sum+Math.min(t.maxHp-t.hp,expectedDice(h.heal))*.45*r.support,0);}
   if(e.bastion&&(retreat||hasStatus(u,'drone_therapy')))v=r.defense*positiveValue(u,'bastion',r,data,4);
   if(e.reaction==='enemyMove'&&!hasStatus(u,'overwatch')&&foes.length)v=(bestAttack>0?bestAttack*.5:2.8*r.defense)*r.buffBias+positiveValue(u,'overwatch',r,data,0);
   if(typeof e.status==='string'&&!hasStatus(u,e.status))v=Math.max(v,2*r.ability);
   add({kind:'ability',id,targetId:u.id},abilityScore(v),'self '+id);
  }
 }
 if(u.kind==='hero'&&n(u.items?.medkit)>0){
  for(const t of friends.filter(t=>t.downed&&gap(u,t)<=n(g?.cell,1)+EPS)){
   if(u.ap>=n(data.rules?.reviveAp,2))add({kind:'revive',targetId:t.id},12*r.support,'revive');
  }
 }
 if(u.weaponMode==='reserve'&&u.weapons?.handL&&foes.length){
  const rr=n(data.weapons?.[u.weapons.handL]?.range)+effectValue(u,'weapon_range'),cost=n(data.rules?.reserveSwapAp,1);
  if(u.ap>=cost+attackCost&&foes.every(t=>gap(u,t)>reach||!los(b,u,t))&&foes.some(t=>gap(u,t)<=rr&&los(b,u,t)))add({kind:'swap',targetId:foes[0].id},4*r.damage,'reserve');
 }
 if(g&&!stationary&&!hasStatus(u,'pinned')&&!hasStatus(u,'bastion')&&all.length&&u.ap>=0){
  const here=cellAtPoint(g,u.x,u.z),known=foes.length?foes:all;
  const near=known.slice().sort((a,b)=>gap(u,a)-gap(u,b))[0];
  const hazard=new Set((b.hazardCells?.()||[]).map(c=>c.i+':'+c.j));
  const moveRange=Math.max(g.cell,reach-effectValue(u,'weapon_range_stationary')),desired=Math.max(g.cell,moveRange*r.rangeFraction);
  const fear=u.statuses?.find(s=>s.id==='feared'&&s.turns>0)?.source, fearUnit=fear&&b.unit(fear);
  const injured=friends.filter(t=>t!==u&&(t.downed||hpPct(t)<60)).sort((a,b)=>hpPct(a)-hpPct(b))[0];
  const coverValue=(c,t)=>{const cov=coverAtCellFor(g,c,t);return cov==='full'?3:cov==='half'?1.5:0;};
  const positional=(c,p)=>{
   const d=gap(p,near),seen=d<=moveRange+EPS&&los(b,p,near);
   const flank=r.id==='flanker'&&Number.isFinite(near.facing)&&((p.x-near.x)*Math.sin(near.facing)+(p.z-near.z)*Math.cos(near.facing))<0?2.2:0;
   const support=injured&&r.support>1.2?-Math.max(0,gap(p,injured)-2)*.65*r.support:0;
   if(!groupAllows(p)||fearUnit&&gap(p,fearUnit)<gap(u,fearUnit)-EPS)return -Infinity;
   return (seen?5:0)-Math.abs(d-desired)*(retreat?.25:.65)+coverValue(c,near)*r.defense*caution-(hazard.has(c.i+':'+c.j)?6*r.risk:0)-overwatchRisk(b,u,c,data)*r.risk+(retreat?d*.55*r.defense:0)+flank+support+groupValue(p);
  };
  if(here){
   // Reuse the existing Surround board movement as one optional game action.
   // It competes with all other legal actions and cannot consume a whole turn repeatedly.
   if(formation>0&&squad&&!squad.cohesive&&squad.slot==='movement'&&!u.movedThisTurn&&!retreat&&foes.length){
    const members=new Set(squad.members),groupTargets=new Map([...(opts.enemyTargets||new Map())].filter(([id])=>members.has(id)));
    const groupBattle={...b,units:b.units.filter(v=>v.side!==u.side||members.has(v.id))};
    const c=tacticMoveCell(groupBattle,u,near,{...opts,enemyTargets:groupTargets,tactic:'surround',combatData:data,profile:{...difficulty,idealRange:desired},apPerMeter:n(opts.apPerMeter,1)});
    if(c&&(c.i!==here.i||c.j!==here.j)&&!hazard.has(c.i+':'+c.j)){
     const p=cellCentreOf(g,c.i,c.j),m=b.moveCost?.(u.id,p.x,p.z),cost=n(m?.cost,gap(u,p)*n(opts.apPerMeter,1));
     if(groupAllows(p)&&m?.ok!==false&&cost<=u.ap+EPS&&(!bestAttack||u.ap-cost>=attackCost)&&(!fearUnit||gap(p,fearUnit)>=gap(u,fearUnit)-EPS)){
      add({kind:'move',cell:c,targetId:near.id},formation*n(squad.weights.formation,1)+Math.max(0,positional(c,p)-positional(here,u)),'surround board position');
     }
    }
   }
   const current=positional(here,u),buffer=Math.min(10,Math.max(0,(!u.attackedThisTurn?Math.max(0,effectValue(u,'first_move_before_attack_free')-n(u.gearRuntime?.freeBeforeUsed)):0)+(u.gearRuntime?.afterHitFree?Math.max(0,effectValue(u,'after_attack_free_move')-n(u.gearRuntime?.freeAfterUsed)):0)));
   const cells=reachableCells(g,u,u.ap+buffer,(i,j)=>b.isCellOccupied?.(i,j,u.id),n(opts.apPerMeter,1));
   const ranks=cells.filter(c=>c.i!==here.i||c.j!==here.j).map(c=>{const p=cellCentreOf(g,c.i,c.j);return {c,p,val:positional(c,p)-current};}).filter(x=>x.val>.6).sort((a,b)=>b.val-a.val).slice(0,difficulty.id==='hard'?12:difficulty.id==='easy'?5:8);
   for(const a of ranks){
    const c=b.moveCost?.(u.id,a.p.x,a.p.z),cost=n(c?.cost,gap(u,a.p)*n(opts.apPerMeter,1));if(c?.ok===false||cost>u.ap+EPS)continue;
    const canFollow=u.ap-cost>=attackCost&&gap(a.p,near)<=moveRange+EPS&&los(b,a.p,near);
    const s=a.val*r.move+(canFollow?Math.max(2,bestAttack*.8):0)-cost*.35-(bestAttack>0&&!canFollow?bestAttack*.6:0);
    add({kind:'move',cell:a.c,targetId:near.id},s,'position'+(canFollow?' + follow':''));
   }
   if(!ranks.length&&bestAttack===0&&gap(u,near)>reach){
    const c=tacticMoveCell(b,u,near,{...opts,tactic:'rush',profile:{...difficulty,idealRange:desired},apPerMeter:n(opts.apPerMeter,1)});
    if(c&&!hazard.has(c.i+':'+c.j)&&(!fearUnit||gap(cellCentreOf(g,c.i,c.j),fearUnit)>=gap(u,fearUnit)-EPS)){const p=cellCentreOf(g,c.i,c.j),cost=b.moveCost?.(u.id,p.x,p.z);if(groupAllows(p)&&cost?.ok!==false&&n(cost?.cost,gap(u,p))<=u.ap+EPS)add({kind:'move',cell:c,targetId:near.id},1*r.move,'route');}
   }
  }
 }
 candidates.sort((a,b)=>b.score-a.score||key(a).localeCompare(key(b)));
 if(candidates.length>1&&rollMistake(u,difficulty,opts)){const index=Math.min(candidates.length-1,2);[candidates[0],candidates[index]]=[candidates[index],candidates[0]];}
 return candidates;
}

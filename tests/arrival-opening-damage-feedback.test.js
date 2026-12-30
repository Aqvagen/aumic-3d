import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createArrivalSignals} from '../src/engine/combat-sfx.js';
import {planArrivalSecurity,resolveArrivalTurretCells} from '../src/core/arrival-security.js';
import {createBattle,battleGridOf} from '../src/combat/core.js';
import config from '../assets/data/config.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};

const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
function engineFunction(name){
 const start=source.indexOf('function '+name+'('),end=source.indexOf('\n}',start);
 assert.ok(start>=0&&end>start,name);return source.slice(start,end+2);
}
const openingLine=source.split('\n').find(l=>l.includes('Object.entries(startOpts.openingDamage||{})'));
assert.ok(openingLine);
const room=arrival.rooms.find(r=>r.id==='loc_main');
const marek={id:'arrival_queue_marek',kind:'npc',type:'',name:'Marek',x:.8,z:0,node:{}};
function fixture({roomId='loc_main',hit=true,dmg=3,ability=false}={}){
 const notices=[],floating=[],kills=[],denied=[];
 const entry={hp:20,maxHp:20,dead:false,kind:'npc'};
 const hero={id:'noa',x:0,z:0,attrs:{body:2,reflex:2},weapons:{handR:'test'}};
 const ctx={
  corpseSignature:()=>'[]',mountedCorpseSignature:'[]',
  currentRoom:roomId==='loc_main'?room:{id:roomId},battle:null,battleSelected:ability?{kind:'ability',id:'testAbility'}:{kind:'attack'},
  State:{world:{},flags:{},player:{}},World:{interactives:{}},CHARACTERS:{},
  arrivalIntroAlarm:null,arrivalIntroAt:0,arrivalIntroMounted:null,arrivalEntryObservations:null,battleEntryObservations:()=>[],presentMembers:()=>[],arrivalOpeningFeedback:null,arrivalOpeningArea:null,enemyNodeCache:null,clearPeaceAreaTargeting(){},
  performance:{now:()=>123},peaceAp:9,peaceApStamp:0,REACH_EPS:.001,COMBAT_RULES:{attackAp:2,hitBase:12,critRoll:20,fumbleRoll:1,critMultiplier:2,minDamage:1},COMBAT_DATA:combat,
  bcNum:(v,d)=>Number.isFinite(v)?v:d,peaceHeroUnit:()=>hero,selectedAttackHand:()=> 'handR',
  battleWeaponsOf:()=>[{key:'test',hand:'handR',def:{range:2,band:'melee',acc:0,dice:'test'}}],
  peaceTargetEntry:()=>entry,segmentHitsWall:()=>false,peaceFace(){},player:{root:{position:{x:0,z:0}},act(){},setEquipment(){}},BC:{joinRadius:30},actionClipOf:()=> 'test',
  enemyDefOfPeace:()=>({def:0}),peaceD20:()=>12,attackRollOf:()=>({hit,crit:false}),
  peaceRoll:()=>dmg,damageRollOf:()=>dmg,showPeaceHitNumber:(node,n)=>floating.push(n),
  peaceKill:(desc,e)=>{e.dead=true;kills.push(desc.id)},
  Audio:{play(){}},toast:(msg)=>notices.push(JSON.parse(msg)),t:(key,vars={})=>JSON.stringify({key,...vars}),sfx(){},
  reportBattleError:e=>denied.push(e),denyPeaceTarget:()=>denied.push('wrong-target'),refreshPeacePanel(){},
  planArrivalSecurity,resolveArrivalTurretCells,battleGridOf,CONFIG:config,beginArrivalTiming(){},markArrivalTiming(){},showArrivalDeployHud(){},stopMoving(){},
  Facts:{set(k,v){ctx.State.flags[k]=v;}},Save:{auto(){}},sneaking:false,enemySeeing:new Set(),setSneak(){},startBattle:()=>true,
  abilityDefOf:()=>({name:'testAbility',effect:{damage:'test'},range:2,ap:2}),
  battleSlotsFor:()=>[],peaceSlotReason:()=>null
 };
 ctx.signals=[];
 ctx.arrivalSignal=createArrivalSignals(name=>ctx.signals.push(name));
 runInNewContext(['showPeaceDamageNotice','peaceDamageNotice','flushArrivalOpeningFeedback','prepareArrivalTurretSpawns','startBattleAfterPeaceHit','peaceAttack','peaceApplyAbility','onEnterRoom'].map(engineFunction).join('\n'),ctx);
 const hits=()=>notices.filter(x=>x.key==='combat.peace_damage');
 function mountActual(){
  const plan=ctx.State.world.arrivalSecurity;
  const b=createBattle({rect:room.rect,party:[{id:'noa',name:'Noa',attrs:{body:2,reflex:2,tech:2,will:2,perception:2,charisma:2},hp:26,x:0,z:-2}],enemies:plan.enemies,combat,rng:()=>.5});
  ctx.battle=b;ctx.startOpts={openingDamage:plan.openingDamage};
  runInNewContext(openingLine,ctx); // unchanged production damage transfer
  return b;
 }
 return {ctx,entry,notices,floating,kills,denied,hits,mountActual};
}
test('actual Marek opening damage is carried unchanged; only actual battle HP 23/26 is announced once',()=>{
 const f=fixture();
 f.ctx.peaceAttack(marek);
 assert.equal(f.entry.hp,17);assert.equal(f.entry.maxHp,20);assert.deepEqual(f.floating,[3]);assert.deepEqual(f.hits(),[]);
 const alarm=f.ctx.State.world.arrivalSecurity;assert.equal(alarm.openingDamage.arrival_queue_marek_hostile,3);
 assert.deepEqual(f.ctx.signals,['arrival_alert']);
 assert.equal(alarm.targetEnemyId,'arrival_queue_marek_hostile');
 assert.equal(f.ctx.arrivalOpeningFeedback.alarm,alarm);
 const b=f.mountActual(),u=b.unit('arrival_queue_marek_hostile');assert.equal(u.maxHp,26);assert.equal(u.hp,23);
 f.ctx.flushArrivalOpeningFeedback(room);f.ctx.flushArrivalOpeningFeedback(room);
 assert.deepEqual(f.hits(),[{key:'combat.peace_damage',name:'Marek',n:3,hp:23,max:26}]);
 assert.equal(f.ctx.arrivalOpeningFeedback,null);
});
test('confirmed area opening attaches once to the same real Arrival alarm without damage or item expenditure',()=>{
 const f=fixture(),action={actorId:'noa',abilityId:'grenade_frag',destination:{x:.5,z:.5},availableAp:9};
 assert.equal(f.ctx.startBattleAfterPeaceHit(marek,null,null,action),true);
 const alarm=f.ctx.State.world.arrivalSecurity;
 assert.equal(f.ctx.arrivalOpeningArea.alarm,alarm);assert.equal(f.ctx.arrivalOpeningArea.action,action);
 assert.equal(f.ctx.peaceAp,9);assert.equal(alarm.openingDamage.arrival_queue_marek_hostile,0);
 assert.equal(f.ctx.startBattleAfterPeaceHit(marek,null,null,action),false);
 assert.equal(f.ctx.arrivalOpeningArea.alarm,alarm);
});
test('failed conversion preserves the ordinary surviving peace toast and no pending record',()=>{
 const f=fixture();f.ctx.peaceAttack({...marek,id:'not_here'});
 assert.deepEqual(f.hits(),[{key:'combat.peace_damage',name:'Marek',n:3,hp:17,max:20}]);
 assert.equal(f.ctx.arrivalOpeningFeedback,null);assert.equal(f.ctx.State.world.arrivalSecurity,undefined);
});
test('miss and lethal opening attack preserve old behavior; no damage HP toast is queued',()=>{
 const miss=fixture({hit:false});miss.ctx.peaceAttack(marek);
 assert.equal(miss.entry.hp,20);assert.ok(miss.notices.some(n=>n.key==='combat.peace_miss'));assert.deepEqual(miss.floating,[]);assert.deepEqual(miss.hits(),[]);assert.equal(miss.ctx.arrivalOpeningFeedback,null);
 const lethal=fixture({dmg:20});lethal.ctx.peaceAttack(marek);
 assert.equal(lethal.entry.hp,0);assert.deepEqual(lethal.kills,[marek.id]);assert.deepEqual(lethal.floating,[20]);
 assert.ok(lethal.ctx.State.world.arrivalSecurity.deadNpcs.includes(marek.id));
 assert.deepEqual(lethal.hits(),[]);assert.equal(lethal.ctx.arrivalOpeningFeedback,null);
});
test('non-Arrival NPC attack and ordinary enemy ability retain the original immediate feedback; NPC ability is still denied',()=>{
 const f=fixture({roomId:'loc_other'});f.ctx.peaceAttack(marek);
 assert.deepEqual(f.hits(),[{key:'combat.peace_damage',name:'Marek',n:3,hp:17,max:20}]);
 assert.equal(f.ctx.arrivalOpeningFeedback,null);
 const ability=fixture({ability:true});ability.ctx.peaceApplyAbility('enemy',{...marek,id:'ordinary',kind:'enemy',name:'Enemy'});
 assert.deepEqual(ability.hits(),[{key:'combat.peace_damage',name:'Enemy',n:3,hp:17,max:20}]);assert.equal(ability.ctx.arrivalOpeningFeedback,null);
 const denied=fixture({ability:true});denied.ctx.peaceApplyAbility('enemy',marek);
 assert.deepEqual(denied.denied,['wrong-target']);assert.equal(denied.entry.hp,20);assert.deepEqual(denied.hits(),[]);
});
test('replaced alarm or leaving/reentering Arrival cannot show an old HP notice',()=>{
 const stale=fixture();stale.ctx.peaceAttack(marek);stale.ctx.State.world.arrivalSecurity={...stale.ctx.State.world.arrivalSecurity};stale.mountActual();stale.ctx.flushArrivalOpeningFeedback(room);
 assert.deepEqual(stale.hits(),[]);assert.equal(stale.ctx.arrivalOpeningFeedback,null);
 const left=fixture();left.ctx.peaceAttack(marek);left.ctx.onEnterRoom(null,{id:'loc_other'});left.ctx.onEnterRoom(null,room);left.mountActual();left.ctx.flushArrivalOpeningFeedback(room);
 assert.deepEqual(left.hits(),[]);assert.equal(left.ctx.arrivalOpeningFeedback,null);
 assert.match(source,/peaceHp\.clear\(\);\s*arrivalOpeningFeedback=null;/);
});

test('opening weapon stays drawn through deployment, a rejected conversion never changes stance',()=>{
 const {ctx}=fixture();
 ctx.player.setEquipment=function(...slots){this.equipment=slots;};
 ctx.player.setCombat=function(value){this.combatOn=value;};
 ctx.peaceAttack(marek);
 assert.equal(ctx.player.combatOn,true);
 assert.equal(ctx.player.equipment[0],'test');
 assert.equal(ctx.player.equipment[2],'handR');
 assert.equal(ctx.State.world.arrivalSecurity.stage,'evacuating');
 const denied=fixture().ctx;
 denied.player.equipment=['test',null,'handR'];
 denied.player.setCombat=()=>assert.fail('invalid alarm changed stance');
 assert.equal(denied.startBattleAfterPeaceHit({...marek,id:'missing'},{}),false);
});

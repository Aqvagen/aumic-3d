import test from 'node:test';
import assert from 'node:assert/strict';
import COMBAT from '../assets/data/combat.json' with {type:'json'};
import {chooseAbility} from '../src/combat/ai.js';
import {createBattle} from '../src/combat/core.js';
import {computeEquipment,EQUIPMENT,gearWithItem} from '../src/core/equipment.js';
import {inspectionHtml} from '../src/ui2/combat.js';
import {battleQueueBrief} from '../src/combat/scene.js';
import {battleReachOf,battleSlotsOf} from '../src/combat/scene.js';
const BASE={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
const d20=n=>(n-.5)/20,d6=n=>(n-.5)/6;
function setGear(id,body){
 let g={body};for(const [key,it] of Object.entries(EQUIPMENT))if(it.set===id)g=gearWithItem(g,key);
 return g;
}
function hero(id,gear,opts={}){
 const eq=computeEquipment(gear,BASE);
 return {id,name:id,attrs:eq.attrs,equipment:eq,gearDef:eq.def,gearDr:eq.dr,resist:eq.resist,apMaxDelta:eq.apMaxDelta,initiativeMod:eq.initiative,armor:'none',hp:eq.hpMax,maxHp:eq.hpMax,weaponMode:'reserve',weapons:{handR:'pulserifle',handL:'cfsting'},initiative:100,x:.5,z:.5,items:{medkit:3,stimulator:3,grenade_thermal:3},abilities:['medkit','stimulator','grenade_thermal','engineer_hack'],...opts};
}
function fixture({gear={},opts={},foe={}}={}){
 let q=[];const rng=()=>q.length?q.shift():.5;
 const party=[hero('noa',gear,opts)];
 const b=createBattle({combat:COMBAT,rect:{x:0,z:0,w:24,d:24},party,enemies:[{id:'enemy',enemy:'guard',x:11.5,z:.5,overrides:{hp:200,armor:'none',resist:{kinetic:1,thermal:1,chemical:1},initiative:1},...foe}],rng});
 return {b,rng,push:(...xs)=>q.push(...xs)};
}
test('EQ02 Kepler: modified crit, triple once, no AP on a non-kill',()=>{
 const {b,push}=fixture({gear:setGear('kepler','suit_transit')});
 const u=b.unit('noa'),before=u.ap;
 assert.equal(battleReachOf(u,null,COMBAT),15);
 const forecast=b.forecast('noa','enemy');
 push(d20(12),d6(3),d6(3));
 const hit=b.attack('noa','enemy');
 assert.ok(hit.ok,hit.error);assert.equal(hit.roll,12);
 assert.ok(hit.total>=18);assert.equal(hit.crit,true);
 assert.equal(hit.damage,Math.round((6+forecast.flat-forecast.dr)*forecast.resist*3+2));
 assert.equal(u.ap,before-COMBAT.rules.attackAp);
});
test('EQ02 Kepler: kill refund independent of Chain Reaction and additive',()=>{
 for(const [gear,talents,refund] of [[{accessory1:'acc_kepler_r21'},[],1],[{},['chain'],1],[{accessory1:'acc_kepler_r21'},['chain'],2]]){
  const {b,push}=fixture({gear,opts:{talents},foe:{overrides:{hp:1,armor:'none',resist:{kinetic:1},initiative:1}}});
  const u=b.unit('noa'),before=u.ap;push(d20(20),d6(6),d6(6));
  const hit=b.attack('noa','enemy');assert.ok(hit.ok);assert.equal(b.unit('enemy').dead,true);
  assert.equal(u.ap,before-COMBAT.rules.attackAp+refund);
 }
});
test('EQ02 Flex: split 10 free metres, cooldown once, preview equals actual',()=>{
 const {b}=fixture({gear:setGear('flex','suit_transit'),foe:{x:20.5,z:20.5}});
 const u=b.unit('noa'),before=u.ap;u.cooldowns.test=3;
 for(const x of [6.5,10.5]){assert.equal(b.moveCost('noa',x,.5).cost,0);const result=b.moveTo('noa',x,.5);assert.ok(result.ok,result.error);assert.equal(result.cost,0);}
 assert.equal(u.ap,before);assert.equal(u.cooldowns.test,2);
 assert.equal(b.moveCost('noa',11.5,.5).cost,1);assert.equal(b.moveTo('noa',11.5,.5).cost,1);
 assert.equal(u.cooldowns.test,2);
});
test('EQ02 Maul: movement damage and repeat melee attack with actual dynamic cost',()=>{
 const {b,push}=fixture({gear:setGear('maul','suit_goliath'),opts:{weapons:{handR:'cfsting'}},foe:{x:4.5,z:.5}});
 const u=b.unit('noa');u.ap=12;assert.ok(b.moveTo('noa',3.5,.5).ok);
 const first=b.forecast('noa','enemy');assert.equal(first.apCost,2);
 push(d20(19),d6(3));assert.ok(b.attack('noa','enemy').ok);
 const second=b.forecast('noa','enemy');assert.equal(second.apCost,1);
 const before=u.ap;push(d20(19),d6(3));assert.ok(b.attack('noa','enemy').ok);assert.equal(before-u.ap,1);
 assert.equal(u.gearRuntime.meleeHits,2);
});
test('EQ02 Lavoisier: burn duration and immediate extra tick, without applying twice',()=>{
 const {b,push}=fixture({gear:setGear('lavoisier','suit_evam4'),opts:{weapons:{handR:'thermal_projector'}},foe:{x:5.5,z:.5}});
 const e=b.unit('enemy'),before=e.hp;push(d20(19),d6(4));
 const hit=b.attack('noa','enemy');assert.ok(hit.ok,hit.error);
 assert.equal(e.statuses.find(s=>s.id==='burning').turns,3);
 assert.equal(before-e.hp,hit.damage+3);
});
test('EQ02 AP: first negative status supplies a valid missing combination partner',()=>{
 const {b,push}=fixture({gear:setGear('ap','suit_evam4'),opts:{weapons:{handR:'thermal_projector'}},foe:{x:5.5,z:.5,enemy:'test_subject'}});
 push(d20(19),d6(4),0,.5);
 const hit=b.attack('noa','enemy');assert.ok(hit.ok,hit.error);
 const e=b.unit('enemy');assert.ok(e.statuses.some(s=>s.id==='burning'));assert.ok(e.statuses.some(s=>s.id==='toxin'));assert.ok(e.statuses.some(s=>s.id==='meltdown'));
 assert.equal(b.unit('noa').gearRuntime.firstComboExtra,true);
});
test('EQ02 medkit cost is reduced and Monolith consumable can be conserved',()=>{
 const {b}=fixture({gear:{belt:'belt_medb4'},opts:{hp:5}});
 const u=b.unit('noa'),base=COMBAT.abilities.medkit.ap;
 assert.equal(battleSlotsOf(u,{combatData:COMBAT}).find(x=>x.id==='medkit').ap,Math.max(1,base-1));
 const before=u.ap,res=b.useAbility('noa','medkit','noa');assert.ok(res.ok,res.error);assert.equal(before-u.ap,Math.max(1,base-1));assert.equal(res.consumableSpent,true);
 const m=fixture({gear:{belt:'belt_monolith'},opts:{hp:5}});m.push(0);
 const conserved=m.b.useAbility('noa','medkit','noa');assert.ok(conserved.ok);assert.equal(conserved.consumableSpent,false);assert.equal(m.b.unit('noa').gearRuntime.spentConsumables?.length||0,0);
});
test('EQ02 hack duration and one-time AP refund per character',()=>{
 const {b,push}=fixture({gear:{implant:'implant_nexus',accessory1:'acc_fp_k2'},foe:{enemy:'drone',x:3.5,z:.5}});
 const u=b.unit('noa'),before=u.ap;push(d20(20));
 const hit=b.useAbility('noa','engineer_hack','enemy');assert.ok(hit.ok,hit.error);
 assert.equal(b.unit('enemy').statuses.find(s=>s.id==='hacked').turns,3);
 assert.equal(before-u.ap,COMBAT.abilities.engineer_hack.ap-1);
});


test('EQ02 Monolith: defensive stacks reset on owner turn, retaliatory damage does not',()=>{
 const {b,push}=fixture({gear:setGear('monolith','suit_goliath'),opts:{hp:100,maxHp:100},foe:{x:4.5,z:.5,overrides:{hp:200,armor:'none',resist:{kinetic:1},initiative:1,weapon:'pulserifle'}}});
 assert.equal(b.unit('noa').maxHp,100);
 b.nextTurn();assert.equal(b.current().id,'enemy');
 const u=b.unit('noa'),pre=b.forecast('enemy','noa');
 push(d20(20),d6(4),d6(4));const a=b.attack('enemy','noa');assert.ok(a.ok,a.error);
 const after=b.forecast('enemy','noa');
 assert.equal(after.dr,pre.dr+1);assert.equal(u.gearRuntime.drStacks,1);
 assert.equal(u.gearRuntime.critReducedRound,1);assert.equal(u.gearRuntime.damageStacks,1);
 b.nextTurn();assert.equal(b.current().id,'noa');
 assert.equal(u.gearRuntime.drStacks,0);assert.equal(u.gearRuntime.damageStacks,1);
 push(d20(19),d6(4),d6(4));const hit=b.attack('noa','enemy');assert.ok(hit.ok);
 assert.equal(u.gearRuntime.damageStacks,0);
});
test('EQ02 gear state survives battle snapshot independently and cannot give a second free swap',()=>{
 const {b}=fixture({gear:{implant:'implant_switch'},foe:{x:20.5,z:20.5}});
 let u=b.unit('noa'),ap=u.ap;
 assert.equal(b.swapWeapon('noa').ap,ap);
 const snap=b.snapshot();
 assert.equal(b.swapWeapon('noa').ap,ap-COMBAT.rules.reserveSwapAp);
 assert.equal(b.restore(snap),true);u=b.unit('noa');assert.equal(u.ap,ap);
 assert.equal(b.swapWeapon('noa').ap,ap-COMBAT.rules.reserveSwapAp);
 assert.equal(snap.units.find(x=>x.id==='noa').ap,ap);
 assert.equal(b.restore(snap),true);assert.equal(b.unit('noa').ap,ap);
});
test('EQ02 Phoenix restores all HP and care follows the actual ally',()=>{
 const a=hero('noa',{accessory1:'acc_phoenix',belt:'belt_medb4'},{x:.5,z:.5});
 const mate=hero('uni7',{}, {hp:0,x:1.5,z:.5,initiative:90});
 const b=createBattle({combat:COMBAT,rect:{x:0,z:0,w:20,d:20},party:[a,mate],enemies:[{id:'enemy',enemy:'guard',x:8.5,z:8.5}],rng:()=>.5});
 const before=b.unit('noa').ap;
 const result=b.revive('noa','uni7');
 assert.ok(result.ok,result.error); assert.equal(b.unit('uni7').hp,b.unit('uni7').maxHp);
 assert.equal(before-b.unit('noa').ap,Math.max(1,COMBAT.rules.reviveAp-1));
 assert.equal(b.unit('noa').gearRuntime.spentConsumables[0],'medkit');
 assert.equal(b.unit('uni7').gearRuntime.spentConsumables,undefined);
});
test('EQ02 Salvager refunds only a spent item after victory, exactly once',()=>{
 const {b,push}=fixture({gear:{belt:'belt_salvager'},opts:{hp:5},foe:{overrides:{hp:1,armor:'none',resist:{kinetic:1},initiative:1}}});
 const u=b.unit('noa');u.ap=10;
 const med=b.useAbility('noa','medkit','noa');assert.ok(med.ok);assert.equal(med.consumableSpent,true);
 assert.deepEqual(b.equipmentRefunds(),[]);
 push(d20(20),d6(6),d6(6));assert.ok(b.attack('noa','enemy').ok);
 assert.equal(b.status(),'victory');
 assert.deepEqual(b.equipmentRefunds(),[{id:'medkit',memberId:'noa',count:1}]);
 assert.deepEqual(b.equipmentRefunds(),[]);
});
test('EQ02 Lavoisier zone has one extra round; wearer immune to field effects',()=>{
 const {b}=fixture({gear:setGear('lavoisier','suit_evam4'),foe:{x:20.5,z:20.5}});
 const u=b.unit('noa'),before=u.hp;u.ap=10;
 const res=b.useAbility('noa','grenade_thermal','noa',{destination:{x:1.5,z:.5}});assert.ok(res.ok,res.error);
 assert.ok(b.hazardCells().length>0);assert.ok(b.hazardCells().every(c=>c.turns===4));
 assert.ok(b.moveTo('noa',1.5,.5).ok);assert.equal(u.hp,before);assert.ok(!u.statuses.some(st=>st.id==='burning'));
});
test('EQ02 first stun floor is consumed only once on the equipped hero',()=>{
 const {b}=fixture({gear:{implant:'implant_monolith'}});
 const u=b.unit('noa');
 u.statuses.push({id:'stunned',turns:3,value:null});
 b.nextTurn();b.nextTurn();
 assert.equal(b.current().id,'noa');assert.equal(u.ap,2);
 b.nextTurn();b.nextTurn();
 assert.equal(u.ap,0);assert.equal(u.gearRuntime.stunFloorUsed,true);
});
test('EQ02 AP belt raises an actual Flash resistance DC by one',()=>{
 const {b,push}=fixture({gear:{belt:'belt_ap'},opts:{items:{grenade_flash:1},abilities:['grenade_flash']},foe:{x:4.5,z:.5,overrides:{hp:200,will:2,attrs:{will:2},targetClass:'organic',initiative:1}}});
 push(d20(10));
 const result=b.useAbility('noa','grenade_flash','noa',{destination:{x:4.5,z:.5}});assert.ok(result.ok,result.error);
 assert.ok(b.unit('enemy').statuses.some(st=>st.id==='stunned'));
});


test('EQ02 Flex tier 5 free movement applies to one next move, not multiple moves',()=>{
 const {b,push}=fixture({gear:setGear('flex','suit_transit'),foe:{x:6.5,z:.5}});
 push(d20(19),d6(3),d6(3));assert.ok(b.attack('noa','enemy').ok);
 assert.equal(b.moveTo('noa',1.5,.5).cost,0);
 assert.equal(b.moveCost('noa',2.5,.5).cost,1);
});
test('EQ02 Maul attack discount remembers each successfully struck target for the turn',()=>{
 const a=hero('noa',setGear('maul','suit_goliath'),{weapons:{handR:'cfsting'}});
 const b=createBattle({combat:COMBAT,rect:{x:0,z:0,w:20,d:20},party:[a],
  enemies:[{id:'a',enemy:'guard',x:1.5,z:.5,overrides:{hp:100,armor:'none'}},{id:'b',enemy:'guard',x:.5,z:1.5,overrides:{hp:100,armor:'none'}}],rng:()=>.95});
 b.unit('noa').ap=10;
 assert.ok(b.attack('noa','a').ok);assert.ok(b.attack('noa','b').ok);
 assert.equal(b.forecast('noa','a').apCost,1);
 assert.equal(b.forecast('noa','b').apCost,1);
});

test('MARK range follows active weapon, effective set reach and reserve swap',()=>{
 const ability='marksman_mark';
 const {b}=fixture({gear:setGear('kepler','suit_transit'),opts:{abilities:[ability]},foe:{x:14.5,z:.5}});
 const u=b.unit('noa');
 const range=()=>battleSlotsOf(u,{combatData:COMBAT}).find(x=>x.id===ability)?.range;
 assert.equal(range(),15);assert.equal(battleReachOf(u,{ability},COMBAT),15);
 assert.ok(b.moveTo('noa',1.5,.5).ok);assert.equal(range(),13);
 assert.equal(b.useAbility('noa',ability,'enemy').ok,true);
 const alt=fixture({opts:{abilities:[ability]},foe:{x:10.5,z:.5}}).b;
 const v=alt.unit('noa');assert.equal(battleReachOf(v,{ability},COMBAT),12);
 assert.equal(chooseAbility(alt,v,alt.unit('enemy'),{mode:'offense',combatData:COMBAT})?.id,ability);
 assert.ok(alt.swapWeapon('noa').ok);assert.equal(battleReachOf(v,{ability},COMBAT),1);
 assert.equal(chooseAbility(alt,v,alt.unit('enemy'),{mode:'offense',combatData:COMBAT}),null);
 const before=v.ap;const refused=alt.useAbility('noa',ability,'enemy');
 assert.equal(refused.ok,false);assert.equal(refused.error,'range');assert.equal(v.ap,before);
 assert.equal(battleSlotsOf(v,{combatData:COMBAT}).find(x=>x.id===ability).range,1);
});

test('MARK cannot be used with only a reserve weapon',()=>{
 const {b}=fixture({opts:{abilities:['marksman_mark'],weapons:{handR:null,handL:'pulserifle'}}});
 const u=b.unit('noa'),ap=u.ap;assert.equal(b.useAbility('noa','marksman_mark','enemy').error,'no-weapon');assert.equal(u.ap,ap);
 assert.equal(battleSlotsOf(u,{combatData:COMBAT}).find(x=>x.id==='marksman_mark'),undefined);
});

test('INSPECT actual enemy equipment, set bonuses, defense, resistances and statuses',()=>{
 const gear=setGear('monolith','suit_goliath'),eq=computeEquipment(gear,BASE);
 const {b}=fixture({foe:{x:2.5,z:.5,overrides:{hp:100,attrs:BASE,gear,weapon:'pulserifle',initiative:1}}});
 const enemy=b.unit('enemy');
 const details=b.inspectUnit(enemy.id);
 assert.ok(details);assert.equal(details.dr,eq.dr);assert.equal(details.armorDef,COMBAT.enemies.guard.def+eq.def);assert.equal(details.baseDefense,COMBAT.enemies.guard.def);
 assert.equal(details.defense,COMBAT.rules.hitBase+COMBAT.enemies.guard.def+eq.def);
 const kinetic=Math.round((1-(COMBAT.enemies.guard.resist?.kinetic??1)*eq.resist.kinetic)*100);assert.equal(details.resist.kinetic,kinetic);assert.equal(details.attrs.body,3);
 assert.deepEqual(details.sets.find(s=>s.id==='monolith').activeThresholds,[3,4,5,6]);
 assert.equal(details.gear.layer,'layer_monolith');assert.equal(details.weapons[0].id,'pulserifle');
 // Dynamic stacking is reflected in inspection rather than the static catalog.
 enemy.gearRuntime.drStacks=2;assert.equal(b.inspectUnit(enemy.id).dr,eq.dr+2);
 enemy.statuses.push({id:'marked',turns:2,source:'noa'});
 const brief=battleQueueBrief(enemy,null,{battle:b});
 const html=inspectionHtml({...brief,inspection:b.inspectUnit(enemy.id)});
 assert.match(html,/Vega Monolith/);assert.match(html,/VM K-12 Monolith/);assert.match(html,/6 \/ 6/);assert.ok(html.includes(kinetic+'%'));assert.match(html,/data-inspect-close/);
 assert.ok(!html.includes('stack_dr_after_hits'));
 // No hidden unit inspection, no dead unit inspection.
 enemy.observed=false;assert.equal(b.inspectUnit(enemy.id),null);
 enemy.observed=true;enemy.dead=true;assert.equal(b.inspectUnit(enemy.id),null);
});


test('CRIT-RULE: Kepler expands only successful hits; forecast checks DC',()=>{
 const fresh=()=>fixture({gear:setGear('kepler','suit_transit')});
 const {b,push}=fresh(),e=b.unit('enemy');
 // Pick a DC just above modified total 18, without changing equipment.
 const base=b.forecast('noa','enemy');e.gearDef+=22-base.dc;
 const plan=b.forecast('noa','enemy');assert.equal(plan.dc,22);
 const missFace=18-plan.mod;
 assert.ok(missFace>1&&missFace<20);
 const expected=[...Array(20)].filter((_,i)=>i+1!==1&&((i+1)===20||i+1+plan.mod>=plan.dc)).length*5;
 assert.equal(plan.hitChance,expected);
 push(d20(missFace));const miss=b.attack('noa','enemy');
 assert.equal(miss.total,18);assert.equal(miss.hit,false);assert.equal(miss.crit,false);assert.equal(miss.damage,0);
 push(d20(22-plan.mod),d6(3),d6(3));const hit=b.attack('noa','enemy');assert.equal(hit.hit,true);assert.equal(hit.crit,true);
 const high=fresh();high.b.unit('enemy').gearDef=100;
 assert.equal(high.b.forecast('noa','enemy').hitChance,5);
 high.push(d20(20),d6(3),d6(3));const natural=high.b.attack('noa','enemy');assert.equal(natural.hit,true);assert.equal(natural.crit,true);
});

test('CRIT-RULE: vulnerability 19 does not bypass DC; only natural 20 does',()=>{
 const {b,push}=fixture({opts:{talents:['vulnerability']}});
 const e=b.unit('enemy');e.statuses.push({id:'burning',turns:2});e.gearDef=100;
 assert.equal(b.forecast('noa','enemy').hitChance,5);
 push(d20(19));const miss=b.attack('noa','enemy');assert.equal(miss.hit,false);assert.equal(miss.crit,false);
 push(d20(20),d6(3),d6(3));const hit=b.attack('noa','enemy');assert.equal(hit.hit,true);assert.equal(hit.crit,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import COMBAT from '../assets/data/combat.json' with {type:'json'};
import {BALANCE_BUILD_PRESETS,balancePreset,prepareBalanceMember,prepareBalanceEnemy,validateBalanceDrone} from '../src/combat/balance-builds.js';
import {runBattle,runScenario,summarize,battleSetupOfRoom} from '../src/combat/balance.js';
test('BAL all 12 presets legal, paired builds keep identical progression and actual gear sets',()=>{
 assert.equal(BALANCE_BUILD_PRESETS.length,12);
 for(const p of BALANCE_BUILD_PRESETS){
  const u=prepareBalanceMember(p.spec,COMBAT,{items:{medkit:2}});
  assert.equal(u.maxHp,14+4*u.attrs.body+2*Math.max(...Object.values(u.attrs))+(p.spec.level-1));assert.equal(u.strictAbilities,true);
  assert.equal(u.classIds.length>=1,true);assert.equal(u.talents.length,3);
  assert.ok(u.drone.ai.length);assert.equal(u.weaponMode,'reserve');assert.ok(u.weapons.handR);
  if(p.id.endsWith('-set')){assert.equal(u.equipment.activeSets.length,1);assert.deepEqual(u.equipment.sets[u.equipment.activeSets[0]].activeThresholds,[3,4,5,6]);}
  else assert.equal(u.equipment.activeSets.length,0);
 }
 const a=balancePreset('kepler-base'),b=balancePreset('kepler-set');assert.deepEqual(a.attrs,b.attrs);assert.deepEqual(a.classes,b.classes);assert.deepEqual(a.talents,b.talents);assert.deepEqual(a.drone,b.drone);
});
test('BAL strict validation rejects excessive points, locked class and incompatible actual drone module',()=>{
 const p=balancePreset('kepler-set');
 assert.throws(()=>prepareBalanceMember({...p,attrs:{...p.attrs,body:25}},COMBAT),/attributes/);
 assert.throws(()=>prepareBalanceMember({...p,level:1,attrs:{body:2,reflex:2,tech:2,perception:2,charisma:2,will:2}},COMBAT),/class/);
 assert.throws(()=>validateBalanceDrone({chassis:'drone_base',modules:{ai1:'drone_ai_mika',skill1:'drone_thermal'}}),/incompatible_module/);
 assert.throws(()=>prepareBalanceMember({...p,gear:{body:'suit_goliath',handR:'head_kepler'}},COMBAT),/not_weapon/);
});
test('BAL actual battle receives hero/equipment set and enemy overrides, telemetry reproducible',()=>{
 const spec=balancePreset('flex-set'),enemy=balancePreset('monolith-set');
 const scenario={rect:{x:5,z:3,w:24,d:20},walls:[],covers:[],builds:[spec],enemies:[{type:'guard',gear:enemy.gear,overrides:{hp:250,attrs:enemy.attrs,initiative:1}}],maxRounds:2,items:{medkit:2,grenade_thermal:1}};
 const a=runBattle(COMBAT,scenario,2287),b=runBattle(COMBAT,scenario,2287);
 assert.deepEqual(a,b);
 assert.equal(a.startBuilds[0].maxHp,prepareBalanceMember(spec,COMBAT).maxHp);assert.deepEqual(a.startBuilds[0].sets,['flex']);assert.ok(a.startBuilds[0].drone.ai.length);
 assert.deepEqual(a.endUnits.find(u=>u.id==='e0').sets.monolith.activeThresholds,[3,4,5,6]);assert.equal(a.endUnits.find(u=>u.id==='e0').gear.layer,'layer_monolith');
 assert.ok(a.apSpent>0);assert.ok(a.rounds<=2);assert.ok(Number.isFinite(a.apGained));assert.ok(Number.isFinite(a.itemsSpent));
 const supplyInitial=Object.values(a.itemsInitial).reduce((x,y)=>x+y,0),supplyRemaining=Object.values(a.itemsRemaining).reduce((x,y)=>x+y,0);
 assert.equal(supplyInitial-a.itemsSpent+a.itemsRefunded,supplyRemaining);
 const s=summarize(runScenario(COMBAT,scenario,{battles:1,seed:2287}));
 assert.equal(s.battles,1);assert.equal(s.apSpentPerBattle,a.apSpent);assert.deepEqual(s.combos,a.combos);
});
test('BAL room placement retains NPC explicit gear, combat weapon conversion and drone overrides',()=>{
 const gear=balancePreset('monolith-set').gear;
 const room={rect:{x:0,z:0,w:10,d:10},enemies:[{id:'sample',enemy:'guard',x:2,z:2,gear,drone:{chassis:'drone_base',modules:{ai1:'drone_ai_mika'}}}]};
 const e=battleSetupOfRoom(room).enemies[0];assert.equal(e.overrides.gear.layer,'layer_monolith');assert.equal(e.overrides.weapon,'pressureline');assert.equal(e.overrides.drone.chassis,'drone_base');
 const explicit=prepareBalanceEnemy({type:'guard',gear,drone:null,weapon:null},COMBAT);
 assert.equal(explicit.overrides.weapon,null);assert.equal(explicit.overrides.drone,null);
});

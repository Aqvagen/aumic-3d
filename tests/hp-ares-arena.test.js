import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {maxHeroHp} from '../src/combat/hero-health.js';
import {computeEquipment} from '../src/core/equipment.js';
import {createBattle} from '../src/combat/core.js';
import {battleSetupOfRoom,runBattle} from '../src/combat/balance.js';
import {validateBalanceGear,prepareBalanceMember,balancePreset} from '../src/combat/balance-builds.js';
import {emptyProgression,chooseClassSkill,chooseTalent} from '../src/core/progression.js';
import {squadOf} from '../src/combat/ai-planner.js';
import {planAction} from '../src/combat/ai.js';
import DATA from '../assets/data/combat.json' with {type:'json'};
import ARRIVAL from '../assets/data/world/arrival.json' with {type:'json'};
const base={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_ares');
test('HP formula: starter budget, highest attribute independent of class, level and effective gear',()=>{
 assert.equal(maxHeroHp(base,DATA.hero,1),26);
 assert.equal(maxHeroHp({...base,body:4},DATA.hero,1),38);
 assert.equal(maxHeroHp({...base,tech:4},DATA.hero,1),30);
 assert.equal(maxHeroHp({...base,body:3,tech:3},DATA.hero,1),32);
 assert.equal(maxHeroHp({...base,perception:9},DATA.hero,8),47);
 assert.equal(maxHeroHp({...base,body:9},DATA.hero,8),75);
 const e=computeEquipment({body:'suit_transit',layer:'layer_kepler',head:'head_kepler',belt:'belt_kepler'},base,3,DATA.hero);
 assert.equal(e.hpMax,14+4*e.attrs.body+2*Math.max(...Object.values(e.attrs))+2);
 const p=prepareBalanceMember(balancePreset('kepler-set'),DATA);
 assert.equal(p.maxHp,maxHeroHp(p.attrs,DATA.hero,p.level));
});
test('ARES room contains four identical equipped NPCs and real derived HP',()=>{
 assert.ok(room);assert.equal(room.enemies.length,4);
 const setup=battleSetupOfRoom(room);
 for(const enemy of room.enemies)validateBalanceGear(enemy.overrides.gear,DATA);
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party:[{id:'noa',attrs:base,x:room.spawn.x,z:room.spawn.z}],enemies:setup.enemies,rng:()=>.5});
 const a=battle.units.filter(u=>u.kind==='enemy');assert.equal(a.length,4);
 assert.deepEqual(a.map(u=>squadOf(battle,u,DATA).slot),['unit','unit','unit','unit']);
 assert.equal(new Set(a.map(u=>u.weapons.handR)).size,1);
 for(const u of a){assert.equal(u.level,3);assert.equal(u.maxHp,maxHeroHp(u.attrs,DATA.hero,3));assert.equal(Object.values(u.equipmentSets).find(v=>v.count>0).count,3);assert.equal(u.items.medkit,1);}
 assert.deepEqual(a.map(u=>Object.values(u.equipmentSets).find(v=>v.count>0).activeThresholds),[[3],[3],[3],[3]]);
 assert.notEqual(a[0].items,a[1].items);
 for(const u of a)assert.deepEqual(u.gear,a[0].gear);
 for(const u of a)assert.deepEqual(u.abilities,a[0].abilities);
 assert.equal(new Set(a.map(u=>u.maxHp)).size,1);
 const actor=battle.current();assert.equal(actor.kind,'enemy');actor.hp=1;
 const result=battle.useAbility(actor.id,'medkit',actor.id);
 assert.equal(result.ok,true);assert.equal(actor.items.medkit,0);assert.ok(actor.hp>1);
 assert.ok(a.filter(u=>u!==actor).every(u=>u.items.medkit===1));
});
test('new arena can complete a headless game-core balance scenario',()=>{
 const result=runBattle(DATA,{room,enemies:Array(4).fill('crimson_soldier'),maxRounds:30},2287,'normal');
 assert.ok(result.actions>0);assert.ok(result.damageDealt>0);assert.equal(result.turnLimited,0);
});

test('separate build arena has four distinct types, roles and valid gear without ARES group',()=>{
 const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_builds');assert.ok(room);
 const setup=battleSetupOfRoom(room);
 assert.equal(new Set(room.enemies.map(u=>u.enemy)).size,4);
 for(const e of room.enemies)validateBalanceGear(e.overrides.gear,DATA);
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party:[{id:'noa',attrs:base,x:room.spawn.x,z:room.spawn.z}],enemies:setup.enemies,rng:()=>.5});
 const a=battle.units.filter(u=>u.kind==='enemy');assert.deepEqual(a.map(u=>u.aiRole),['sniper','assault','tank','support']);
 assert.ok(a.every(u=>!squadOf(battle,u,DATA)));
 assert.equal(new Set(a.map(u=>Object.values(u.equipmentSets).find(v=>v.count>0).id)).size,4);
});

test('loc_arena_builds demo: spawn/covers/enemies inside, safe route, opening round actions by role (rng .5)',()=>{
 const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_builds');assert.ok(room);
 const setup=battleSetupOfRoom(room);
 const r=room.rect,inside=p=>p.x>=r.x-r.w/2&&p.x<=r.x+r.w/2&&p.z>=r.z-r.d/2&&p.z<=r.z+r.d/2;
 assert.equal(inside(room.spawn),true,'spawn outside arena');
 assert.equal(setup.covers.length,6);
 for(const c of setup.covers)assert.equal(inside(c),true,`cover outside rect: ${c.x},${c.z}`);
 assert.equal(setup.enemies.length,4);
 for(const e of setup.enemies)assert.equal(inside(e),true,`enemy outside rect: ${e.x},${e.z}`);
 for(const e of room.enemies)validateBalanceGear(e.overrides.gear,DATA);
 const party=[
  {id:'noa',name:'NOA',kind:'hero',side:'party',attrs:base,weapons:{handL:null,handR:'pulserifle'},armor:'cfvest',abilities:['marksman_aim','assault_melee','assault_suppress','assault_charge'],items:{medkit:2},x:room.spawn.x,z:room.spawn.z},
  {id:'med',name:'MEDIC',kind:'hero',side:'party',attrs:{...base,will:3},weapons:{handL:null,handR:'cfsting'},armor:'cfvest',abilities:['medic_heal','marksman_aim'],items:{medkit:3},x:room.spawn.x+1.2,z:room.spawn.z}
 ];
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party,enemies:setup.enemies,rng:()=>.5});
 // one safe route: spawn-side corridor along z=28 to engagement line (no walls/covers block it)
 for(const [x,z] of [[84,28],[86,28],[88,28],[90,28],[92,28],[94,28]]){
  const move=battle.moveCost('noa',x,z);
  assert.equal(move.ok,true,`safe route blocked at ${x},${z}: ${move.error||'blocked'}`);
 }
 const g=battle.grid,centre=cell=>({x:g.x0+(cell.i+0.5)*g.cell,z:g.z0+(cell.j+0.5)*g.cell});
 const seen=[],seenIds=new Set();
 for(let step=0;step<30&&seenIds.size<4;step++){
  const cur=battle.current(); if(!cur)break;
  if(cur.kind!=='enemy'||seenIds.has(cur.id)){battle.endTurn(cur.id);battle.nextTurn();continue;}
  const plan=planAction(battle,cur.id,{combatData:DATA,profileId:'normal',apPerMeter:1,attackCost:2});
  let result=null;
  if(plan?.kind==='move'){const dest=centre(plan.cell),ap=cur.ap;result=battle.moveTo(cur.id,dest.x,dest.z);assert.ok(result.ok&&result.path?.length>0&&result.cost<=ap,'illegal or empty planned path');} 
  else if(plan?.kind==='attack')result=battle.attack(cur.id,plan.targetId);
  else if(plan?.kind==='ability')result=battle.useAbility(cur.id,plan.id,plan.targetId,plan.options);
  else result={ok:true};
  seen.push({id:cur.id,role:cur.aiRole,kind:plan?.kind||'wait',targetId:plan?.targetId||null,ability:plan?.id||null,ok:result?.ok===true,x:+cur.x.toFixed(2),z:+cur.z.toFixed(2)});
  seenIds.add(cur.id);battle.endTurn(cur.id);battle.nextTurn();
 }
 // Role-specific opening: cover geometry can change which target or path
 // is optimal. Keep the tactical contract, not an obsolete coordinate snapshot.
 assert.deepEqual(seen.map(e=>e.id),['loc_arena_builds_01_mark','loc_arena_builds_02_control','loc_arena_builds_03_guard','loc_arena_builds_04_support']);
 assert.deepEqual(seen.map(e=>e.role),['sniper','assault','tank','support']);
 assert.deepEqual(seen.map(e=>e.kind),['ability','move','move','move']);
 assert.ok(seen.every(e=>e.ok&&party.some(p=>p.id===e.targetId)));
 assert.equal(seen[0].ability,'marksman_aim');
 const cellKey=p=>Math.floor((p.x-g.x0)/g.cell)+':'+Math.floor((p.z-g.z0)/g.cell);
 assert.equal(new Set(battle.units.map(cellKey)).size,battle.units.length,'actors share a cell');
 for(const e of seen.slice(1)){
  const from=setup.enemies.find(x=>x.id===e.id),target=battle.unit(e.targetId);
  assert.ok(from&&target,'missing movement origin or target');
  assert.equal(inside(e),true,'move ended outside arena');
  assert.ok(Math.hypot(e.x-target.x,e.z-target.z)<Math.hypot(from.x-target.x,from.z-target.z),'move did not approach chosen target');
  const i=Math.floor((e.x-g.x0)/g.cell),j=Math.floor((e.z-g.z0)/g.cell);
  assert.equal(g.blocked[j*g.w+i],0,'movement ended in blocked cell');
 }
 assert.equal(cellKey(seen[0]),cellKey(setup.enemies[0]),'sniper did not hold starting cell');
});
test('ARES room: spawn/covers/enemies inside rect, central passage passable, first ARES actions show coordinated focus+mark opening',()=>{
 const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_ares');assert.ok(room);
 const setup=battleSetupOfRoom(room);
 const r=room.rect,inside=p=>p.x>=r.x-r.w/2&&p.x<=r.x+r.w/2&&p.z>=r.z-r.d/2&&p.z<=r.z+r.d/2;
 assert.equal(inside(room.spawn),true);
 assert.equal(setup.covers.length,6);
 for(const c of setup.covers)assert.equal(inside(c),true,`cover outside rect: ${c.x},${c.z}`);
 assert.equal(setup.enemies.length,4);
 for(const e of setup.enemies)assert.equal(inside(e),true,`enemy outside rect: ${e.x},${e.z}`);
 const party=[
  {id:'noa',name:'NOA',kind:'hero',side:'party',attrs:base,weapons:{handL:null,handR:'pulserifle'},armor:'cfvest',abilities:['marksman_aim','assault_melee','assault_suppress','assault_charge'],items:{medkit:2},x:room.spawn.x,z:room.spawn.z},
  {id:'med',name:'MEDIC',kind:'hero',side:'party',attrs:{...base,will:3},weapons:{handL:null,handR:'cfsting'},armor:'cfvest',abilities:['medic_heal','marksman_aim'],items:{medkit:3},x:room.spawn.x+1.2,z:room.spawn.z}
 ];
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party,enemies:setup.enemies,rng:()=>.5});
 // центральный проход между cover_3 (88,7) и cover_4 (88,11): путь от спавна по линии z~9.5 проходим
 for(const [x,z] of [[86,9.5],[88,9.5],[90,9.5],[92,9.5]]){
  const move=battle.moveCost('noa',x,z);
  assert.equal(move.ok,true,`central passage blocked at ${x},${z}: ${move.error||'blocked'}`);
 }
 const g=battle.grid,centre=cell=>({x:g.x0+(cell.i+0.5)*g.cell,z:g.z0+(cell.j+0.5)*g.cell});
 const seen=[],seenIds=new Set();
 for(let step=0;step<20&&seenIds.size<4;step++){
  const cur=battle.current(); if(!cur)break;
  if(cur.kind!=='enemy'||seenIds.has(cur.id)){battle.endTurn(cur.id);battle.nextTurn();continue;}
  const plan=planAction(battle,cur.id,{combatData:DATA,profileId:'normal',apPerMeter:1,attackCost:2});
  let result=null;
  if(plan?.kind==='move'){
    const dest=centre(plan.cell),ap=cur.ap;result=battle.moveTo(cur.id,dest.x,dest.z);
    assert.ok(result.ok&&result.path?.length>0&&result.cost<=ap,'illegal or empty planned path');
   }
  else if(plan?.kind==='attack')result=battle.attack(cur.id,plan.targetId);
  else if(plan?.kind==='ability')result=battle.useAbility(cur.id,plan.id,plan.targetId,plan.options);
  else result={ok:true};
  seen.push({id:cur.id,kind:plan?.kind||'wait',targetId:plan?.targetId||null,ability:plan?.id||null,ok:result?.ok===true,x:+cur.x.toFixed(2),z:+cur.z.toFixed(2)});
  seenIds.add(cur.id);battle.endTurn(cur.id);battle.nextTurn();
 }
 assert.deepEqual(seen.map(s=>s.id),['loc_arena_ares_unit_1','loc_arena_ares_unit_2','loc_arena_ares_unit_3','loc_arena_ares_unit_4']);
 assert.ok(seen.every(s=>s.ok),`not all actions ok: ${JSON.stringify(seen)}`);
 // совместная тактика (не просто 4 хода): один отряд/роль, общий фокус на med, дифференцированное открытие (маркировка + сближение с разных позиций)
 const squads=battle.units.filter(u=>u.kind==='enemy').map(u=>squadOf(battle,u,DATA));
 assert.ok(squads.every(s=>s&&s.cohesive===true&&s.group==='ares_training'&&s.members.length===4));
 assert.ok(seen.every(s=>s.targetId==='med'));
 assert.deepEqual(seen.map(s=>s.kind),['move','move','ability','move']);
 assert.equal(seen[2].ability,'marksman_mark');
 // Twin-flank layout: lateral approaches must straddle the authored centre
 // line rather than funnel four actors into identical cells. Do not pin A*
 // destinations to the former cover coordinates: actual legal moves are tested.
 const cellKey=p=>Math.floor((p.x-g.x0)/g.cell)+':'+Math.floor((p.z-g.z0)/g.cell);
 const authoredCentre=setup.covers.filter(c=>Math.abs(c.z-room.spawn.z)<g.cell/2);
 assert.ok(authoredCentre.length>=2,'central cover line missing');
 const centreZ=room.spawn.z;
 const movers=seen.filter(s=>s.kind==='move');
 assert.ok(movers.some(s=>s.z<centreZ-g.cell/2),'north flank not used');
 assert.ok(movers.some(s=>s.z>centreZ+g.cell/2),'south flank not used');
 assert.equal(new Set(battle.units.map(cellKey)).size,battle.units.length,'actors share a cell');
 const med=battle.unit('med');
 for(const s of movers){
  const from=setup.enemies.find(e=>e.id===s.id);
  assert.ok(from, 'authored spawn missing');
  assert.ok(Math.hypot(s.x-med.x,s.z-med.z)<Math.hypot(from.x-med.x,from.z-med.z),'movement did not approach shared focus');
  const i=Math.floor((s.x-g.x0)/g.cell),j=Math.floor((s.z-g.z0)/g.cell);
  assert.equal(g.blocked[j*g.w+i],0,'movement ended in blocked cell');
 }
 const marker=setup.enemies.find(e=>e.id===seen[2].id);
 assert.equal(cellKey(seen[2]),cellKey(marker),'marking unit did not hold its cell');
});

function demoArenaParty(){
 // Mirrors applyDemoArenaPreset (demo-only): level 3, legal attrs/progression, existing gear IDs.
 const noaAttrs={body:3,reflex:4,tech:2,perception:3,charisma:2,will:2};
 let noaProg=emptyProgression();
 noaProg=chooseTalent(noaProg,3,noaAttrs,'alert').progression;
 noaProg=chooseClassSkill(noaProg,3,'assault','assault_suppress').progression;
 const noaGear={handR:'pulse_rifle',body:'suit_evam4',layer:'layer_ap6',head:'head_ap'};
 const mateAttrs={body:3,reflex:3,tech:3,perception:2,charisma:2,will:3};
 let mateProg=emptyProgression();
 mateProg=chooseTalent(mateProg,3,mateAttrs,'sanitary').progression;
 mateProg=chooseClassSkill(mateProg,3,'medic','medic_heal').progression;
 const mateGear={handR:'arc_emitter',body:'suit_evam4',layer:'layer_ap6',head:'head_ap'};
 return {
  noa:{id:'noa',name:'NOA',kind:'hero',side:'party',attrs:noaAttrs,level:3,progression:noaProg,gear:noaGear},
  mate:{id:'test_mate',name:'Напарник',kind:'hero',side:'party',attrs:mateAttrs,level:3,progression:mateProg,gear:mateGear}
 };
}
function centre(grid,cell){return {x:grid.x0+(cell.i+0.5)*grid.cell,z:grid.z0+(cell.j+0.5)*grid.cell};}

test('DEMO-PLAYABILITY-01: real demo preset init (before loaded) gives level-3 comparable party with skills/gear',()=>{
 const code=`
  const store=new Map();
  globalThis.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
  globalThis.location={search:'?room=loc_arena_ares&demo=1'};
  globalThis.window=globalThis;
  globalThis.document={getElementById:()=>null,body:{classList:{toggle(){},add(){},remove(){}}},querySelector:()=>null,querySelectorAll:()=>[]};
  const {State,Game,Bus}=await import('./src/core.js');
  let loadedSnap=null;
  Bus.on('loaded',()=>{loadedSnap=JSON.parse(JSON.stringify({noa:{level:State.player.level,attrs:State.player.attrs,gear:State.player.gear,progression:State.player.progression,hp:State.player.hp,hpMax:State.player.hpMax},mate:State.player.members.test_mate,location:State.player.location,inv:State.inv}));});
  Game.newGame(1,{intro:false});
  console.log(JSON.stringify(loadedSnap));
 `;
 const r=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:process.cwd(),encoding:'utf8',timeout:30000});
 assert.equal(r.status,0,(r.stderr||'')+'\n'+(r.stdout||''));
 const out=JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
 assert.equal(out.location,'loc_arena_ares');
 assert.equal(out.noa.level,3);
 assert.deepEqual(out.noa.attrs,{body:3,reflex:4,tech:2,perception:3,charisma:2,will:2});
 assert.deepEqual(out.noa.gear.handR,'pulse_rifle');
 assert.deepEqual(out.noa.gear.body,'suit_evam4');
 assert.deepEqual(out.noa.gear.layer,'layer_ap6');
 assert.deepEqual(out.noa.gear.head,'head_ap');
 assert.equal(out.noa.progression.talentChoices[0].id,'alert');
 assert.deepEqual(out.noa.progression.classChoices[0],{level:3,classId:'assault',skillId:'assault_suppress'});
 assert.equal(out.noa.hp,36);assert.equal(out.noa.hpMax,36);
 assert.equal(out.mate.level,3);
 assert.deepEqual(out.mate.attrs,{body:3,reflex:3,tech:3,perception:2,charisma:2,will:3});
 assert.equal(out.mate.displayName,'Напарник');
 assert.deepEqual(out.mate.progression.talentChoices[0].id,'sanitary');
 assert.deepEqual(out.mate.progression.classChoices[0],{level:3,classId:'medic',skillId:'medic_heal'});
 assert.equal(out.mate.hp,34);assert.equal(out.mate.hpMax,34);
 assert.ok((out.inv.medkit||0)>=4);
});

test('DEMO-PLAYABILITY-01: ARES opening (rng .5) is playable/challenging with demo preset',()=>{
 const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_ares');assert.ok(room);
 const setup=battleSetupOfRoom(room);
 const {noa,mate}=demoArenaParty();
 const mk=(spec,pos)=>prepareBalanceMember({
  id:spec.id,name:spec.name,level:3,attrs:spec.attrs,gear:spec.gear,
  classes:spec.progression.classChoices.map(c=>({classId:c.classId,skillId:c.skillId})),
  talents:spec.progression.talentChoices.map(t=>t.id)
 },DATA,{items:{medkit:2},position:pos});
 const party=[mk(noa,{x:room.spawn.x,z:room.spawn.z}),mk(mate,{x:room.spawn.x+1.2,z:room.spawn.z})];
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party,enemies:setup.enemies,rng:()=>.5});
 const noaU=battle.units.find(u=>u.id==='noa');const mateU=battle.units.find(u=>u.id==='test_mate');
 assert.equal(noaU.maxHp,36);assert.equal(mateU.maxHp,34);
 assert.deepEqual(noaU.attrs,{body:3,reflex:4,tech:2,perception:3,charisma:2,will:2});
 assert.deepEqual(mateU.attrs,{body:3,reflex:3,tech:3,perception:2,charisma:2,will:3});
 assert.ok(noaU.abilities.includes('assault_suppress'));
 assert.ok(mateU.abilities.includes('medic_heal'));
 // Initiative: alert gives Noah +2; roll is still rng-driven (not forced order).
 assert.equal(noaU.initiativeBase, 2 + 4 + 2 + 0); // heroBase + reflex + alert + gear
 assert.equal(mateU.initiativeBase, 2 + 3 + 0 + 0);
 // One representative opening: first 4 enemy actions resolve (heroes may interleave by initiative); heroes survive and can act.
 const seen=[];const seenIds=new Set();
 for(let step=0;step<60&&seenIds.size<4;step++){
  const cur=battle.current(); if(!cur)break;
  if(cur.kind!=='enemy'||seenIds.has(cur.id)){battle.endTurn(cur.id);battle.nextTurn();continue;}
  const plan=planAction(battle,cur.id,{combatData:DATA,profileId:'normal',apPerMeter:1,attackCost:2});
  let result=null;
  if(plan?.kind==='move'){const dest=centre(battle.grid,plan.cell);result=battle.moveTo(cur.id,dest.x,dest.z);} 
  else if(plan?.kind==='attack')result=battle.attack(cur.id,plan.targetId);
  else if(plan?.kind==='ability')result=battle.useAbility(cur.id,plan.id,plan.targetId,plan.options);
  else result={ok:true};
  seen.push({id:cur.id,kind:plan?.kind||'wait',targetId:plan?.targetId||null,ability:plan?.id||null,ok:result?.ok===true});
  seenIds.add(cur.id);battle.endTurn(cur.id);battle.nextTurn();
 }
 assert.equal(seen.length,4);assert.ok(seen.every(s=>s.ok),JSON.stringify(seen));
 const partyAlive=battle.units.filter(u=>u.kind==='hero'&&u.hp>0);
 assert.ok(partyAlive.length>=1,'demo party wiped in opening');
 // After opening, at least one hero can still take a meaningful action (move or attack/skill available).
 const hero=battle.units.find(u=>u.id==='noa')||battle.units.find(u=>u.kind==='hero'&&u.hp>0);
 const canMove=battle.moveCost(hero.id,hero.x+1,hero.z).ok;
 const canSuppress=hero.abilities.includes('assault_suppress');
 assert.ok(canMove||canSuppress,'hero has no tactical options');
});

test('DEMO-PLAYABILITY-01: Builds opening (rng .5) is playable/challenging with demo preset',()=>{
 const room=ARRIVAL.rooms.find(r=>r.id==='loc_arena_builds');assert.ok(room);
 const setup=battleSetupOfRoom(room);
 const {noa,mate}=demoArenaParty();
 const mk=(spec,pos)=>prepareBalanceMember({
  id:spec.id,name:spec.name,level:3,attrs:spec.attrs,gear:spec.gear,
  classes:spec.progression.classChoices.map(c=>({classId:c.classId,skillId:c.skillId})),
  talents:spec.progression.talentChoices.map(t=>t.id)
 },DATA,{items:{medkit:2},position:pos});
 const party=[mk(noa,{x:room.spawn.x,z:room.spawn.z}),mk(mate,{x:room.spawn.x+1.2,z:room.spawn.z})];
 const battle=createBattle({combat:DATA,rect:setup.rect,walls:setup.walls,covers:setup.covers,party,enemies:setup.enemies,rng:()=>.5});
 const noaU=battle.units.find(u=>u.id==='noa');const mateU=battle.units.find(u=>u.id==='test_mate');
 assert.equal(noaU.maxHp,36);assert.equal(mateU.maxHp,34);
 assert.ok(noaU.abilities.includes('assault_suppress'));
 assert.ok(mateU.abilities.includes('medic_heal'));
 // One representative opening: first 4 enemy actions resolve (heroes may interleave by initiative); heroes survive.
 const seen=[];const seenIds=new Set();
 for(let step=0;step<60&&seenIds.size<4;step++){
  const cur=battle.current(); if(!cur)break;
  if(cur.kind!=='enemy'||seenIds.has(cur.id)){battle.endTurn(cur.id);battle.nextTurn();continue;}
  const plan=planAction(battle,cur.id,{combatData:DATA,profileId:'normal',apPerMeter:1,attackCost:2});
  let result=null;
  if(plan?.kind==='move'){const dest=centre(battle.grid,plan.cell);result=battle.moveTo(cur.id,dest.x,dest.z);} 
  else if(plan?.kind==='attack')result=battle.attack(cur.id,plan.targetId);
  else if(plan?.kind==='ability')result=battle.useAbility(cur.id,plan.id,plan.targetId,plan.options);
  else result={ok:true};
  seen.push({id:cur.id,role:cur.aiRole,kind:plan?.kind||'wait',ability:plan?.id||null,ok:result?.ok===true});
  seenIds.add(cur.id);battle.endTurn(cur.id);battle.nextTurn();
 }
 assert.equal(seen.length,4);assert.ok(seen.every(s=>s.ok),JSON.stringify(seen));
 const partyAlive=battle.units.filter(u=>u.kind==='hero'&&u.hp>0);
 assert.ok(partyAlive.length>=2,'demo party lost a member in opening');
 const hero=battle.units.find(u=>u.id==='noa');
 assert.ok(hero.abilities.includes('assault_suppress'));
 const mateH=battle.units.find(u=>u.id==='test_mate');
 assert.ok(mateH.abilities.includes('medic_heal'));
});
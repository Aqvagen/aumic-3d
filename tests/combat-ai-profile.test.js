import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createBattle} from '../src/combat/core.js';
import {roleOf,planProfileActions,squadOf} from '../src/combat/ai-planner.js';
import {balancePreset,prepareBalanceMember} from '../src/combat/balance-builds.js';
import {runBattle,runScenario,summarize} from '../src/combat/balance.js';
const data=JSON.parse(readFileSync(new URL('../assets/data/combat.json',import.meta.url)));
const actor={id:'a',kind:'hero',side:'party',hp:20,maxHp:20,ap:6,apMax:6,x:0,z:0,statuses:[],abilities:[],weapons:{handR:'pulserifle'},attrs:{}};
const foe=(id,x,hp=20)=>({id,kind:'enemy',side:'hostiles',x,z:0,hp,maxHp:20,statuses:[]});
function mock(a,foes,extra={}){const units=[a,...foes];return {units,unit:id=>units.find(u=>u.id===id),hasLineOfSight:()=>true,visibleToParty:()=>true,forecast:(a,t)=>({ok:true,canAttack:true,hitChance:80,damageAvg:8,apCost:2}),...extra};}
test('all enemy role types configured, per character override wins',()=>{
 for(const type of Object.keys(data.enemies))assert.ok(data.ai.roles[data.ai.roleByType[type]],type);
 const r=roleOf(data,{type:'guard',aiRole:'sniper',aiOverrides:{damage:2.1}},{});
 assert.equal(r.id,'sniper');assert.equal(r.damage,2.1);
});
test('re-evaluates old target, considers actual active equipped range',()=>{
 const close=foe('close',3,4),far=foe('far',8);const a={...actor};
 const rank=planProfileActions(mock(a,[far,close]),a.id,{combatData:data,role:'sniper',currentTargetId:'far'});
 assert.equal(rank[0].targetId,'close');
 assert.ok(rank.some(x=>x.kind==='attack'&&x.targetId==='far'));
});
test('hidden targets not attacked, no invalid skill without consumable',()=>{
 const f=foe('hidden',3);const a={...actor,abilities:['grenade_frag'],items:{}};
 assert.deepEqual(planProfileActions(mock(a,[f],{visibleToParty:()=>false}),a.id,{combatData:data}),[]);
});
test('use actual status combo from data, no duplicate status candidate',()=>{
 const a={...actor,abilities:['test_bleed']};
 const f=foe('pinned',3);f.statuses=[{id:'pinned',turns:2}];
 const candidates=planProfileActions(mock(a,[f]),a.id,{combatData:data,role:'engineer'});
 const apply=candidates.find(x=>x.id==='test_bleed');assert.ok(apply);assert.ok(apply.score>3);
 f.statuses.push({id:'bleeding',turns:1});
 assert.equal(planProfileActions(mock(a,[f]),a.id,{combatData:data,role:'engineer'}).filter(x=>x.id==='test_bleed').length,0);
});
test('actual core receives per-unit role settings, no planning mutations to position/HP/AP',()=>{
 const party=prepareBalanceMember(balancePreset('kepler-base'),data,{position:{x:1.5,z:1.5}});
 const b=createBattle({combat:data,party:[party],enemies:[{id:'guard',enemy:'guard',x:4.5,z:1.5,overrides:{aiRole:'stationary',aiOverrides:{damage:2}}}],rect:{x:4,z:4,w:8,d:8}});
 const u=b.unit('guard');assert.equal(u.aiRole,'stationary');assert.equal(u.aiOverrides.damage,2);
 const before={x:u.x,z:u.z,hp:u.hp,ap:u.ap};const actions=planProfileActions(b,u.id,{combatData:data});assert.ok(!actions.some(a=>a.kind==='move'));
 assert.deepEqual({x:u.x,z:u.z,hp:u.hp,ap:u.ap},before);
});
test('game core short profile simulation makes progress with real builds',()=>{
 const result=runBattle(data,{builds:[{...balancePreset('kepler-set'),id:'noa'},{...balancePreset('monolith-base'),id:'test_mate'}],enemies:['guard','guard'],maxRounds:12},2287,'normal');
 assert.ok(result.actions>0);assert.ok(result.damageDealt>0);assert.ok(result.rounds<=12);
});

test('movement avoids hazard and uses AP budget for follow-up, stationary stays put',()=>{
 const a={...actor,x:1.5,z:1.5,ap:4,weapons:{handR:'cfsting'}};
 const f={...foe('f',5.5),z:1.5,targetClass:'organic'};
 const g={w:8,h:4,cell:1,x0:0,z0:0,blocked:new Uint8Array(32),halfCover:new Uint8Array(32)};
 const b=mock(a,[f],{grid:g,isCellOccupied:(i,j)=>i===5&&j===1,moveCost:(id,x,z)=>({ok:true,cost:Math.hypot(x-a.x,z-a.z)}),hazardCells:()=>[{i:4,j:1}]});
 a.aiOverrides={risk:3};
 const list=planProfileActions(b,a.id,{combatData:data,role:'assault'});
 assert.ok(list.some(x=>x.kind==='move'));
 assert.ok(!list.some(x=>x.kind==='move'&&x.cell.i===4&&x.cell.j===1));
 assert.ok(!planProfileActions(b,a.id,{combatData:data,role:'stationary'}).some(x=>x.kind==='move'));
});

test('ARES Surround is a separate role; other types retain their own roles',()=>{
 assert.equal(roleOf(data,{type:'crimson_soldier'}).id,'surround');
 for(const t of ['ares_droid','ares_droid_low'])assert.equal(roleOf(data,{type:t}).id,'shooter');
 assert.equal(roleOf(data,{type:'guard'}).id,'assault');
 assert.equal(roleOf(data,{type:'crimson_soldier',aiRole:'sniper'}).id,'sniper');
});
const soldier=(id,extra={})=>({...actor,id,type:'crimson_soldier',kind:'enemy',side:'hostiles',abilities:['marksman_mark','assault_suppress'],...extra});
test('Surround groups game NPCs in fours, keeps stable roster and supports explicit groups',()=>{
 const units=Array.from({length:8},(_,i)=>soldier('ares'+i));
 units.push(soldier('disabled',{aiSquad:'none'}),soldier('custom1',{aiSquad:'beta'}),soldier('custom2',{aiSquad:'beta'}));
 const b={units};
 assert.deepEqual(units.slice(0,4).map(u=>squadOf(b,u,data).slot),['unit','unit','unit','unit']);
 assert.deepEqual(squadOf(b,units[0],data).members,units.slice(0,4).map(u=>u.id));
 assert.deepEqual(squadOf(b,units[4],data).members,units.slice(4,8).map(u=>u.id));
 assert.equal(squadOf(b,units[8],data),null);
 assert.deepEqual(squadOf(b,units[9],data).members,['custom1','custom2']);
 units[0].dead=true;assert.equal(squadOf(b,units[1],data).slot,'unit');
 units[2].dead=true;units[3].dead=true;assert.equal(squadOf(b,units[1],data),null);
});
test('Surround NPCs use identical priorities and skip already applied game status',()=>{
 const a=soldier('a'),c=soldier('b'),d=soldier('c'),m=soldier('d');
 const t={...foe('hero',3),kind:'hero',side:'party',targetClass:'organic'};
 const b=mock(a,[c,d,m,t]);
 const plan=u=>planProfileActions(b,u.id,{combatData:data});
 const score=(u,id)=>plan(u).find(v=>v.id===id)?.score;
 assert.equal(score(a,'marksman_mark'),score(c,'marksman_mark'));
 assert.equal(score(c,'assault_suppress'),score(a,'assault_suppress'));
 t.statuses=[{id:'marked',turns:2}];
 assert.equal(score(a,'marksman_mark'),undefined);
 assert.equal(plan(d).find(v=>v.kind==='attack').score,plan(a).find(v=>v.kind==='attack').score);
});
test('four NPCs execute legal game actions in a real balance-lab battle',()=>{
 const result=runBattle(data,{builds:[{...balancePreset('kepler-base'),id:'noa'},{...balancePreset('monolith-base'),id:'test_mate'}],enemies:['crimson_soldier','crimson_soldier','crimson_soldier','crimson_soldier'],maxRounds:12},2287,'normal');
 assert.ok(result.actions>0);assert.ok(result.rounds<=12);assert.equal(result.turnLimited,0);
});

test('cohesive ARES accepts game moves inside the group limit and rejects excessive separation',()=>{
 const npc=(id,x,z)=>soldier(id,{x,z,hp:26,maxHp:26,natural:{range:4},weapons:{},ap:8});
 const a=npc('a',1.5,2.5),c=npc('b',1.5,3.5),d=npc('c',2.5,2.5),m=npc('d',2.5,3.5);
 const t={...foe('p',10.5),kind:'hero',side:'party',z:3.5};
 const units=[a,c,d,m,t],g={w:15,h:8,cell:1,x0:0,z0:0,blocked:new Uint8Array(120),halfCover:new Uint8Array(120)};
 const b=mock(m,[a,c,d,t],{grid:g,isCellOccupied:(i,j,id)=>units.some(v=>v.id!==id&&!v.dead&&Math.floor(v.x)===i&&Math.floor(v.z)===j),moveCost:(id,x,z)=>({ok:true,cost:Math.hypot(x-m.x,z-m.z)})});
 const opts={combatData:data};const moves=planProfileActions(b,m.id,opts).filter(x=>x.kind==='move');
 assert.ok(moves.length>0);
 assert.ok(moves.every(x=>[a,c,d].every(v=>Math.hypot(x.cell.i+.5-v.x,x.cell.j+.5-v.z)<=5+1e-6)));
 a.dead=c.dead=d.dead=true;assert.equal(squadOf(b,m,data),null);
 assert.ok(planProfileActions(b,m.id,opts).some(x=>x.kind==='move'));
});

test('new RPG roles prefer distinct available status abilities on the identical actor',()=>{
 const a={...actor,attrs:{will:4},abilities:['marksman_mark','test_stun','test_expose']};
 const f={...foe('f',3),targetClass:'organic'};
 const b=mock(a,[f]);const plan=role=>planProfileActions(b,a.id,{combatData:data,role});
 assert.equal(plan('observer')[0].id,'marksman_mark');
 assert.equal(plan('controller')[0].id,'test_stun');
 f.statuses=[{id:'marked',turns:2}];
 assert.equal(plan('catalyst')[0].id,'test_expose');
 assert.ok(!plan('observer').some(v=>v.id==='marksman_mark'));
});
test('medic prioritizes real recoverable HP while finisher prioritizes game damage',()=>{
 const a={...actor,attrs:{will:5},abilities:['medic_heal']};
 const friend={...actor,id:'friend',hp:4,maxHp:30,x:1};
 const f={...foe('f',3),targetClass:'organic'};
 const b=mock(a,[friend,f]);
 const plan=role=>planProfileActions(b,a.id,{combatData:data,role});
 assert.equal(plan('medic')[0].id,'medic_heal');assert.equal(plan('medic')[0].targetId,friend.id);
 assert.equal(plan('finisher')[0].kind,'attack');
 friend.hp=29;assert.ok(!plan('medic').some(v=>v.id==='medic_heal'));
});
test('support gives only useful in-game buffs and values positive combos',()=>{
 const a={...actor,abilities:['officer_order','officer_assist']},f={...foe('f',3),targetClass:'organic'};
 const ally={...actor,id:'ally',x:1,statuses:[{id:'stim',turns:1}]};
 const b=mock(a,[ally,f]);const plan=()=>planProfileActions(b,a.id,{combatData:data,role:'support'});
 const combo=plan().find(v=>v.id==='officer_assist').score;
 ally.statuses=[];assert.ok(plan().find(v=>v.id==='officer_assist').score<combo);
 ally.statuses=[{id:'inspired',turns:2}];ally.nextApBonus=2;
 assert.ok(!plan().some(v=>v.id==='officer_assist'||v.id==='officer_order'));
});
test('area specialist can require multiple in-game targets and adjust threshold per NPC',()=>{
 const a={...actor,abilities:['saboteur_emp']};
 const f1={...foe('f1',4),targetClass:'mechanical'},f2={...foe('f2',8),targetClass:'mechanical'};
 const b=mock(a,[f1,f2]);const plan=()=>planProfileActions(b,a.id,{combatData:data,role:'disruptor'});
 assert.ok(!plan().some(v=>v.id==='saboteur_emp'));
 f2.x=5;assert.ok(plan().some(v=>v.id==='saboteur_emp'));
 f2.x=8;a.aiOverrides={minAreaTargets:1};assert.ok(plan().some(v=>v.id==='saboteur_emp'));
});
test('role controls are configurable and only relevant status classes are scored',()=>{
 const a={...actor,attrs:{tech:5},abilities:['drone_overload','test_stun']};
 const f={...foe('f',3),targetClass:'organic'};const b=mock(a,[f]);
 let plan=planProfileActions(b,a.id,{combatData:data,role:'controller'});
 assert.ok(!plan.some(v=>v.id==='drone_overload'));
 f.targetClass='mechanical';f.statuses=[{id:'overloaded',turns:2}];
 plan=planProfileActions(b,a.id,{combatData:data,role:'catalyst'});
 assert.ok(plan.some(v=>v.id==='test_stun'));
 assert.equal(roleOf(data,{type:'beast'}).retreatHpPct,0);
 assert.equal(roleOf(data,{type:'drone'}).id,'observer');
});

test('battle lab records actual NPC action counts independently by role',()=>{
 const scenario={enemies:['drone','revisor','curator','saboteur','beast','renn'],maxRounds:20};
 const stats=runScenario(data,scenario,{battles:2,seed:2287,profileId:'normal'});
 const summary=summarize(stats);assert.ok(Object.keys(summary.enemyRoleActions).some(k=>k.startsWith('observer|')));
 assert.ok(Object.keys(summary.enemyRoleActions).some(k=>k.startsWith('controller|')));
 assert.ok(Object.keys(summary.enemyRoleActions).every(k=>!k.startsWith('hero|')));
 assert.ok(Object.values(summary.enemyRoleActions).every(v=>Number.isInteger(v)&&v>0));
});

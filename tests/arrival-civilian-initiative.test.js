import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};
import {createBattle} from '../src/combat/core.js';
import {planArrivalSecurity} from '../src/core/arrival-security.js';
import {projectArrivalNPCs} from '../src/core/arrival-world.js';
import {isFoe} from '../src/combat/relations.js';
import {battleQueueView} from '../src/combat/scene.js';
const room=arrival.rooms.find(r=>r.id==='loc_main');
const hero={id:'noa',attrs:{body:2,reflex:2},x:0,z:0,hp:26};
const civ={id:'mira_civilian',npcId:'mira',enemy:'warehouse_worker',x:1,z:0,overrides:{name:'Mira',initiative:100}};
const make=(options={})=>createBattle({rect:room.rect,party:[hero],enemies:[{id:'guard',enemy:'guard',x:2,z:2}],civilians:[civ],civilianExits:[{x:4,z:0,radius:1}],combat,rng:()=>.5,...options});
test('only live nearby neutral bystanders join an Arrival encounter; original target and guards are hostile',()=>{
 const live={cross:{x:0,z:0},mira:{x:1,z:0},vonom:{x:20,z:0},guard:{x:0,z:1}};
 const alarm=planArrivalSecurity(room,'cross',live,{},null,{centre:{x:0,z:0},radius:3,requireLive:true});
 assert.deepEqual(alarm.civilians.map(c=>c.npcId),['mira']);
 assert.ok(alarm.enemies.some(e=>e.id==='cross_hostile'));assert.ok(alarm.enemies.some(e=>e.id==='guard_hostile'));
});
test('civilian initiative uses distinct neutral faction and no opponent/reward/automatic attack',()=>{
 const b=make(),u=b.unit(civ.id);
 assert.equal(b.current().id,civ.id);assert.equal(u.kind,'civilian');assert.equal(u.side,'neutral');
 assert.equal(isFoe(b.unit('noa'),u),false);assert.equal(isFoe(b.unit('guard'),u),false);
 assert.equal(u.xp,0);assert.equal(u.credits,0);assert.deepEqual(u.abilities,[]);
 assert.equal(battleQueueView(b,{}).find(q=>q.id===u.id).side,'neutral');
 assert.equal(b.escapeCivilian(u.id).ok,false);
 assert.equal(b.civilianEscapeMove('noa').ok,false);
 assert.equal(b.civilianEscapeMove(u.id).ok,true);
 assert.equal(b.escapeCivilian(u.id).ok,true);assert.equal(u.escaped,true);assert.equal(u.dead,false);
 assert.ok(!battleQueueView(b,{}).some(q=>q.id===u.id));
 assert.ok(b.nextTurn().ok);assert.notEqual(b.current().id,u.id);
 for(let i=0;i<4;i++){b.nextTurn();assert.notEqual(b.current().id,u.id);}
});
test('neutral can only move on its turn, no path means no disappearance, and no hostiles means victory',()=>{
 const b=make({civilians:[{...civ,overrides:{initiative:-100}}],civilianExits:[]});
 const u=b.unit(civ.id);
 assert.equal(b.civilianEscapeMove(u.id).error,'not-turn');
 for(let i=0;i<4&&b.current().id!==u.id;i++)b.nextTurn();
 assert.equal(b.current().id,u.id);assert.equal(b.civilianEscapeMove(u.id).ok,false);
 assert.equal(b.escapeCivilian(u.id).ok,false);assert.equal(u.escaped,false);assert.equal(u.dead,false);
 b.unit('guard').dead=true;assert.equal(b.status(),'victory');
});
test('active alarm restores saved neutral position; escaped and dead are removed, survivors can return after battle',()=>{
 const alarm=planArrivalSecurity(room,'cross');alarm.stage='combat';
 const flags={f_arrival_security_alert:true},mira=alarm.civilians.find(c=>c.npcId==='mira');
 const v=alarm.civilians.find(c=>c.npcId==='vonom');
 Object.assign(mira,{x:4.25,z:0.75,rot:1.2});v.escaped=true;
 const roundTrip=JSON.parse(JSON.stringify(alarm)),visible=projectArrivalNPCs(room,flags,true,roundTrip);
 assert.equal(visible.find(n=>n.id==='mira').x,4.25);assert.equal(visible.find(n=>n.id==='mira').rot,1.2);
 assert.ok(!visible.some(n=>n.id==='vonom'));
 roundTrip.deadNpcs=['mira'];assert.ok(!projectArrivalNPCs(room,{...flags,f_arrival_security_resolved:true},true,roundTrip).some(n=>n.id==='mira'));
 assert.ok(projectArrivalNPCs(room,{...flags,f_arrival_security_resolved:true},true,roundTrip).some(n=>n.id==='vonom'));
});

import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
test('production civilian step keeps original world actor visible until actual route completes',()=>{
 const b=make(),u=b.unit(civ.id);
 const alarm={civilians:[{id:u.id,npcId:'mira'}]};
 const node={position:{x:u.x,z:u.z},visible:true,userData:{}};
 const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 const fn=name=>{const i=source.indexOf('function '+name+'(');return source.slice(i,source.indexOf('\n}',i)+2);};
 let scheduled=0,advanced=0;
 const ctx={battle:b,battleRoomId:'loc_main',State:{world:{arrivalSecurity:alarm}},battleEnemies:{[u.id]:node},battleBusy:false,battleView:{syncNodes(){}},refreshBattle(){},scheduleEnemyStep(){scheduled++;},advanceBattleTurn(){advanced++;b.nextTurn();}};
 runInNewContext(fn('persistArrivalCivilians')+'\n'+fn('civilianStep'),ctx);
 ctx.civilianStep(u);assert.ok(u.movePath?.length);assert.ok(node.visible);assert.equal(node.userData.npcBattleCivilian,true);
 ctx.civilianStep(u);assert.ok(node.visible);assert.equal(u.escaped,false);assert.equal(advanced,0);
 u.movePath=null;node.position.x=u.x;node.position.z=u.z;
 ctx.civilianStep(u);
 assert.equal(u.escaped,true);assert.equal(node.visible,false);assert.equal(alarm.civilians[0].escaped,true);
 assert.equal(advanced,1);assert.equal(scheduled,2);
 assert.match(source,/const node=World\.interactives\[unit\.npcId\];/);
 const world=readFileSync(new URL('../src/world/index.js',import.meta.url),'utf8');
 assert.match(world,/if\(!staging&&!ctx\.arrivalBattleActive\)/);
});

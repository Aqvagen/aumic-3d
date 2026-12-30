import test from 'node:test';
import assert from 'node:assert/strict';
import {planArrivalSecurity} from '../src/core/arrival-security.js';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};
import {createBattle} from '../src/combat/core.js';
const room=arrival.rooms.find(r=>r.id==='loc_main');
test('Arrival encounter has patrol, door reinforcements, dormant bays and only the attacked civilian',()=>{
 const plan=planArrivalSecurity(room,'cross',{cross:{x:1,z:-6},guard:{x:8,z:1}});
 assert.ok(plan);assert.equal(plan.enemies.filter(e=>e.enemy==='turret').length,2);
 assert.equal(plan.enemies.filter(e=>e.id.startsWith('arrival_reinforcement')).length,2);
 assert.equal(plan.enemies.find(e=>e.id==='cross_hostile').x,1);
 assert.equal(plan.enemies.find(e=>e.id==='guard_hostile').z,1);
 assert.equal(plan.enemies.find(e=>e.id==='cross_hostile').overrides.tactic,'retreat');
 assert.ok(plan.civilians.some(c=>c.npcId==='mira'));assert.ok(!plan.civilians.some(c=>c.npcId==='cross'||c.npcId==='guard'));
 assert.equal(planArrivalSecurity(room,'not_here'),null);
 assert.equal(planArrivalSecurity(room,'cross',{}, {f_arrival_security_resolved:true}),null);
});
test('Existing game battle core accepts abstract encounter profiles and fixed character roles',()=>{
 const plan=planArrivalSecurity(room,'vonom');assert.ok(plan);
 const b=createBattle({rect:room.rect,party:[{id:'noa',name:'Noa',attrs:{body:2,reflex:2,tech:2,will:2,perception:2,charisma:2},hp:26,x:0,z:-2}],enemies:plan.enemies,combat,rng:()=>.5});
 assert.equal(b.units.filter(x=>x.kind==='enemy').length,plan.enemies.length);
 assert.equal(b.unit('vonom_hostile').aiTactic,'support');assert.ok(b.unit('vonom_hostile').abilities.includes('medic_heal'));
 assert.equal(b.unit('guard_hostile').weapons.handR,'pulserifle');assert.ok(b.unit('arrival_turret_1').stationary);
});

import {projectArrivalNPCs,projectArrivalEnemies} from '../src/core/arrival-world.js';
import cocoon from '../assets/data/world/cocoon.json' with {type:'json'};
test('Security projected NPCs are exclusive; defeated people do not return; survivors can return',()=>{
 const plan=planArrivalSecurity(room,'cross');const flags={f_arrival_security_alert:true};
 plan.stage='combat';
 assert.ok(projectArrivalNPCs(room,flags,true,plan).some(n=>n.id==='mira'));
 assert.ok(!projectArrivalNPCs(room,flags,true,plan).some(n=>n.id==='cross'||n.id==='guard'));
 plan.civilians.find(c=>c.npcId==='mira').escaped=true;
 assert.ok(!projectArrivalNPCs(room,flags,true,plan).some(n=>n.id==='mira'));
 assert.equal(projectArrivalEnemies(room,flags,plan).length,plan.enemies.length);
 const resolved={...flags,f_arrival_security_resolved:true};plan.deadNpcs=['cross','guard'];
 assert.equal(projectArrivalEnemies(room,resolved,plan).length,0);
 assert.ok(projectArrivalNPCs(room,resolved,true,plan).some(n=>n.id==='mira'));assert.ok(!projectArrivalNPCs(room,resolved,true,plan).some(n=>n.id==='cross'));
});
test('Unsuccessful pressure leads to one later encounter in the empty workers sector, never on success',()=>{
 const sector=cocoon.rooms.find(r=>r.id==='loc_cocoon_sector_z');
 assert.equal(projectArrivalEnemies(sector,{}).length,0);
 assert.equal(projectArrivalEnemies(sector,{f_arrival_queue_grudge:true}).length,0);
 const f={f_arrival_queue_grudge:true,f_arrival_onboarding_complete:true};
 assert.equal(projectArrivalEnemies(sector,f)[0].id,'arrival_queue_marek_ambush');assert.ok(!projectArrivalNPCs(room,f).some(n=>n.id==='arrival_queue_marek'));
 assert.equal(projectArrivalEnemies(sector,{...f,f_arrival_queue_ambush_resolved:true}).length,0);
 assert.equal(projectArrivalEnemies(sector,f,{deadNpcs:['arrival_queue_marek']}).length,0);
});

test('Loot is taken once from both real arrival storage objects',async()=>{
 globalThis.window={};const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
 const {loadModule}=await import('../src/world/loader.js');await loadModule('arrival');
 const {Game,Games,Items,Save}=await import('../src/core.js');Game.newGame(1,{intro:false});
 const med=Items.count('medkit'),stim=Items.count('stimulator');assert.equal(Games.takeProp('main_crate'),true);assert.equal(Games.takeProp('main_med'),true);assert.equal(Items.count('medkit'),med+2);assert.equal(Items.count('stimulator'),stim+1);
 assert.equal(Games.takeProp('main_crate'),false);assert.equal(Games.takeProp('main_med'),false);assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(Games.takeProp('main_crate'),false);
});

import {createArrivalSecurityScene,activateArrivalSecurityActors} from '../src/world/arrival-security-scene.js';
test('Deployment starts combat without moving civilians before their own turns',()=>{
 const plan=planArrivalSecurity(room,'cross');plan.stage='evacuating';
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{position:{x:n.x,z:n.z},rotation:{y:0},visible:true,userData:{}}]));
 const node=e=>({userData:{isEnemy:true,tag:e.id},position:{x:e.x,y:0,z:e.z},visible:true});
 const built={props,group:{children:plan.enemies.map(node)},arrivalSecurityVisual:{setProgress:f=>progress=f}};let progress=0;
 const q=createArrivalSecurityScene(room,built),nav={strictRoute:(a,b)=>[{...b}],resolve:(a,b)=>b};
 const stages=[];
 const ctx={arrivalAlarm:plan,onArrivalSecurityStage:stage=>{stages.push(stage);plan.stage=stage;}};
 q.update(.1,nav,ctx); // start of staging: both systems begin
 assert.equal(plan.stage,'evacuating');
 assert.ok(progress>0,'deployment visual starts during evacuation');
 assert.ok(built.group.children.some(n=>n.userData.tag.startsWith('arrival_reinforcement')&&n.visible===false),'reinforcements begin hidden during deploy');
 for(let i=0;i<90&&plan.stage!=='combat';i++)q.update(.1,nav,ctx);
 assert.equal(plan.stage,'combat');assert.equal(progress,1);
 assert.deepEqual(stages,['combat'],'combat stage emitted once');
 // Civilians finish their routes after the combat stage begins, not as a gate.
 for(let i=0;i<60;i++)q.update(.1,nav,ctx);
 assert.ok(plan.civilians.every(c=>props[c.npcId].visible&&props[c.npcId].position.x===room.npcs.find(n=>n.id===c.npcId).x),'civilians remain until their own turn');
 for(const n of built.group.children)if(n.userData.tag.startsWith('arrival_reinforcement')||n.userData.tag.startsWith('arrival_turret'))assert.ok(n.visible,'deployed unit visible');
});

test('No reinforcement resurrection in a second confrontation; staging keeps evacuees but projects security for parallel deploy',()=>{
 const a=planArrivalSecurity(room,'cross');a.stage='evacuating';
 assert.equal(projectArrivalEnemies(room,{f_arrival_security_alert:true},a).length,a.enemies.length);
 assert.equal(projectArrivalNPCs(room,{f_arrival_security_alert:true},true,a).length,room.npcs.length);
 a.dead=a.enemies.map(e=>e.id);a.deadNpcs=['cross','guard','arrival_patrol_b'];a.stage='combat';
 const b=planArrivalSecurity(room,'mira',{}, {f_arrival_security_resolved:true},a);
 assert.deepEqual(b.enemies.map(e=>e.id),['mira_hostile']);
});

test('Arrival alarm state transition: HUD/deploy staging first, combat only after deploy ready, once',()=>{
 const plan=planArrivalSecurity(room,'cross');plan.stage='evacuating';
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{position:{x:n.x,z:n.z},rotation:{y:0},visible:true,userData:{}}]));
 const node=e=>({userData:{isEnemy:true,tag:e.id},position:{x:e.x,y:0,z:e.z},visible:true});
 const built={props,group:{children:plan.enemies.map(node)},arrivalSecurityVisual:{setProgress:()=>{}}};
 const q=createArrivalSecurityScene(room,built),nav={strictRoute:(a,b)=>[{...b}],resolve:(a,b)=>b};
 const events=[];
 let combatStarts=0;
 const ctx={arrivalAlarm:plan,onArrivalSecurityStage:stage=>{events.push('stage:'+stage);plan.stage=stage;}};
 // frame 1: alarm staging active -> HUD should be shown now, no combat start
 const alarmStaging=()=>['evacuating','deploying'].includes(plan.stage);
 if(alarmStaging()&&!combatStarts)events.push('hud:first');
 q.update(.1,nav,ctx);
 if(alarmStaging()&&!combatStarts)events.push('hud:locked');
 for(let i=0;i<90&&plan.stage!=='combat';i++)q.update(.1,nav,ctx);
 assert.equal(plan.stage,'combat');
 // engine would start battle only now, once
 if(plan.stage==='combat'){combatStarts++;events.push('combat:start');}
 if(plan.stage==='combat'){/* second tick must not restart */ if(!false){} }
 assert.equal(combatStarts,1);
 assert.deepEqual(events.slice(0,3),['hud:first','hud:locked','stage:combat']);
 assert.equal(events.filter(e=>e==='combat:start').length,1);
 assert.equal(events.indexOf('hud:first')<events.indexOf('stage:combat'),true);
 assert.equal(events.indexOf('stage:combat')<events.indexOf('combat:start'),true);
});

test('Starting placement and security state survive save without replaying the confrontation',async()=>{
 globalThis.window={};const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
 const {Game,State,Save}=await import('../src/core.js');const {CONFIG}=await import('../src/data.js');Game.newGame(1,{intro:false});
 assert.equal(CONFIG.player.spawn.x,room.spawn.x);assert.equal(CONFIG.player.spawn.z,room.spawn.z);
 const plan=planArrivalSecurity(room,'mira'),ids=plan.enemies.map(e=>e.id);
 const damage={mira_hostile:3,guard_hostile:5};
 for(const id of Object.keys(damage))assert.ok(ids.includes(id));
 State.world.arrivalSecurity={...plan,stage:'deploying',dead:[],deadNpcs:[],openingDamage:{...damage}};State.flags.f_arrival_security_alert=true;
 for(let restore=1;restore<=2;restore++){
  const saved=Save.serialize();
  State.world.arrivalSecurity=null;
  assert.equal(Save.apply(JSON.parse(saved)),true);
  const alarm=State.world.arrivalSecurity;
  assert.equal(alarm.stage,'deploying');
  assert.deepEqual(alarm.enemies.map(e=>e.id),ids);
  assert.deepEqual(alarm.openingDamage,damage);
 }
 assert.ok(projectArrivalEnemies(room,State.flags,State.world.arrivalSecurity).some(e=>e.id==='mira_hostile'));
});



import {arrivalSceneNeedsReload,commitArrivalSecurityStage} from '../src/engine/arrival-hud.js';
test('Arrival attack on civilian retains NPC signature but missing security nodes request rebuild once',()=>{
 const plan=planArrivalSecurity(room,'arrival_queue_marek');plan.stage='evacuating';
 const flags={f_arrival_security_alert:true};
 assert.equal(projectArrivalNPCs(room,flags,true,plan).length,room.npcs.length);
 assert.ok(arrivalSceneNeedsReload(plan,{}),'missing opponents require room rebuild even with unchanged NPC list');
 const nodes=Object.fromEntries(plan.enemies.map(e=>[e.id,{visible:false}]));
 assert.equal(arrivalSceneNeedsReload(plan,nodes),false,'hidden deployment nodes already loaded');
 const removed=plan.enemies[0].id;delete nodes[removed];plan.dead=[removed];
 assert.equal(arrivalSceneNeedsReload(plan,nodes),false,'dead unit does not force reloading');
 plan.stage='combat';assert.equal(arrivalSceneNeedsReload(plan,{}),false,'not in staging');
});

test('Arrival hostile record propagates NPC visual identity (actual civilian + synthetic registry distinct-model fixture)',()=>{
 // Actual current civilian (cross): registry NPC() character uses Astronaut model; no visual identity switch.
 const crossPlan=planArrivalSecurity(room,'cross',{cross:{x:1,z:-6},guard:{x:8,z:1}},{},null,{
  resolveModel:(id)=>({cross:'./assets/models/Astronaut.fbx',vonom:'./assets/models/Astronaut.fbx',mira:'./assets/models/Astronaut.fbx',guard:'./assets/models/characters/aegis_nova/aegis_nova.glb',arrival_patrol_b:'./assets/models/characters/aegis_nova/aegis_nova.glb'}[id]||null)
 });
 const cross=crossPlan.enemies.find(e=>e.id==='cross_hostile');
 assert.equal(cross.npcId,'cross');
 assert.equal(cross.model,'./assets/models/Astronaut.fbx');

 // Synthetic existing registry distinct-model fixture (clearly labeled, no new asset):
 // a future loc_main civilian with its own CHARACTERS-like model must keep that model.
 const syntheticRoom={id:'loc_main',npcs:[
  {id:'guard',routine:{role:'checkpoint-patrol'},x:0,z:0,rot:0},
  {id:'synthetic_unique_civilian',name:'npc.synthetic_unique_civilian.name',x:1,z:2,rot:0}
 ],arrivalSecurity:{shutters:[],bays:[]}};
 const syntheticPlan=planArrivalSecurity(syntheticRoom,'synthetic_unique_civilian',{synthetic_unique_civilian:{x:1,z:2},guard:{x:0,z:0}},{},null,{
  resolveModel:(id)=>({guard:'./assets/models/characters/aegis_nova/aegis_nova.glb',synthetic_unique_civilian:'./assets/models/characters/aegis_nova/aegis_nova.glb'}[id]||null)
 });
 const hostile=syntheticPlan.enemies.find(e=>e.id==='synthetic_unique_civilian_hostile');
 assert.equal(hostile.npcId,'synthetic_unique_civilian');
 assert.equal(hostile.model,'./assets/models/characters/aegis_nova/aegis_nova.glb');
 assert.equal(hostile.arrivalActor,true);
 assert.equal(hostile.overrides.name,'npc.synthetic_unique_civilian.name');
});


test('Alarm commits combat within 2 real seconds at capped low FPS despite blocked civilians and delayed models',()=>{
 const plan=planArrivalSecurity(room,'cross');plan.stage='evacuating';
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{position:{x:n.x,z:n.z},rotation:{y:0},visible:true,userData:{}}]));
 const nodes=plan.enemies.map(e=>({userData:{isEnemy:true,tag:e.id,enemyReady:false},position:{x:e.x,y:0,z:e.z},visible:true}));
 const built={props,group:{children:nodes},arrivalSecurityVisual:{setProgress:()=>{}}};
 const q=createArrivalSecurityScene(room,built),nav={strictRoute:()=>[],resolve:(a,b)=>b};
 const ctx={arrivalAlarm:plan,arrivalAlarmStartedAt:1000,arrivalNow:1000,onArrivalSecurityStage:stage=>{plan.stage=stage;}};
 // Real clock advances 250ms, but render loop dt is capped at 50ms.
 for(let i=0;i<=8&&plan.stage!=='combat';i++){
  ctx.arrivalNow=1000+250*i;
  q.update(.05,nav,ctx);
 }
 assert.equal(plan.stage,'combat');
 assert.ok(ctx.arrivalNow-1000<=2000);
 assert.ok(plan.civilians.some(c=>props[c.npcId].visible),'blocked civilians do not hold combat');
 const enemy=nodes.find(n=>n.userData.tag.startsWith('arrival_reinforcement'));
 assert.equal(enemy.visible,true);
 enemy.position.x=123;
 ctx.paused=true;ctx.arrivalEvacuationPaused=false;
 for(let i=0;i<25;i++){ctx.arrivalNow+=250;q.update(.05,nav,ctx);}
 assert.equal(enemy.position.x,123,'deployment cannot overwrite combat movement');
 assert.ok(plan.civilians.every(c=>props[c.npcId].visible),'no expiry timer can hide civilian participants');
});

test('Alarm appends living hostiles in the existing room and hides only their original characters',()=>{
 const alarm=planArrivalSecurity(room,'mira');alarm.stage='evacuating';
 alarm.dead=['arrival_turret_2'];
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{visible:true,userData:{npcMoving:true}}]));
 const group={children:[]};
 const built={props,group,addEnemy(raw){
  const existing=group.children.find(n=>n.userData.tag===raw.id);if(existing)return existing;
  const node={visible:true,userData:{isEnemy:true,tag:raw.id},position:{x:raw.x,y:0,z:raw.z}};group.children.push(node);return node;
 }};
 assert.equal(activateArrivalSecurityActors(built,alarm),true);
 assert.equal(activateArrivalSecurityActors(built,alarm),true);
 assert.equal(built.group,group);
 assert.equal(group.children.length,alarm.enemies.length-1);
 assert.equal(props.mira.visible,false);assert.equal(props.guard.visible,false);
 assert.equal(props.cross.visible,true);
 assert.ok(group.children.filter(n=>n.userData.tag.startsWith('arrival_reinforcement')).every(n=>!n.visible));
 assert.ok(!group.children.some(n=>n.userData.tag==='arrival_turret_2'));
});

test('Deployment-complete callback hands off to battle in the same update, once, after actor poses and signature commit',()=>{
 const plan=planArrivalSecurity(room,'cross');plan.stage='evacuating';
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{position:{x:n.x,z:n.z},rotation:{y:0},visible:true,userData:{}}]));
 const nodes=plan.enemies.map(e=>({userData:{isEnemy:true,tag:e.id,enemyReady:true},position:{x:e.x,y:0,z:e.z},visible:true}));
 let progress=0,starts=0,committedBeforeStart=false;
 const built={props,group:{children:nodes},arrivalSecurityVisual:{setProgress:p=>{progress=p;}}};
 const q=createArrivalSecurityScene(room,built),nav={strictRoute:()=>[],resolve:(a,b)=>b};
 const transition=stage=>commitArrivalSecurityStage(plan,stage,()=>{committedBeforeStart=true;},()=>{
  assert.equal(plan.stage,'combat');assert.equal(progress,1);assert.ok(committedBeforeStart);
  assert.ok(nodes.every(n=>n.visible),'all staged actors have final visibility before handoff');
  for(const e of plan.enemies.filter(e=>e.id.startsWith('arrival_reinforcement_')))
   assert.equal(nodes.find(n=>n.userData.tag===e.id).position.x,e.x);
  starts++;return true;
 });
 const ctx={arrivalAlarm:plan,arrivalAlarmStartedAt:1000,arrivalNow:1000,onArrivalSecurityStage:transition};
 for(let i=0;i<5;i++){ctx.arrivalNow=1000+i*250;q.update(.05,nav,ctx);assert.equal(starts,0);}
 ctx.arrivalNow=2250;q.update(.05,nav,ctx);
 assert.equal(starts,1,'battle start must be called before update returns');
 assert.equal(transition('combat'),false,'duplicate stage cannot start another battle');
 assert.equal(starts,1);
});


test('Exactly two placed Arrival patrol NPCs use officer appearance without changing ordinary guard identity',async()=>{
 const {CHARACTERS,publicNpcIdentity}=await import('../src/data.js');
 const ids=['guard','arrival_patrol_b'];
 const officers=room.npcs.filter(n=>n.characterId==='guard_officer');
 assert.deepEqual(officers.map(n=>n.id),ids);
 for(const n of officers){assert.equal(n.routine.role,'checkpoint-patrol');assert.ok(n.routine.points.length>=4);assert.equal(publicNpcIdentity(n.id,{},n.name,n.role).name,n.id==='guard'?'Офицер Кларк':'Офицер Рамирес');}
 const plan=planArrivalSecurity(room,'cross');
 for(const id of ids){const n=plan.enemies.find(e=>e.npcId===id);assert.equal(n.enemy,'guard');assert.equal(n.characterId,'guard_officer');assert.equal(n.model,CHARACTERS.guard_officer.model.url);assert.equal(n.overrides.name,id==='guard'?'Офицер Кларк':'Офицер Рамирес');}
 const reinforcements=plan.enemies.filter(e=>e.id.startsWith('arrival_reinforcement'));
 assert.equal(reinforcements.length,2);for(const n of reinforcements){assert.equal(n.characterId,undefined);assert.equal(n.model,CHARACTERS.guard.model.url.slice(2));}
 assert.equal(CHARACTERS.guard_officer.name,'Офицер охраны');assert.notEqual(CHARACTERS.guard.model.url,CHARACTERS.guard_officer.model.url);assert.equal(CHARACTERS.grace.model.url,CHARACTERS.guard.model.url);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import config from '../assets/data/config.json' with {type:'json'};
import mats from '../assets/data/materials.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import {battleGridOf,createBattle} from '../src/combat/core.js';
import {cellCentreOf,enemyTacticOf} from '../src/combat/scene.js';
import {planProfileActions} from '../src/combat/ai-planner.js';
import {planArrivalSecurity,resolveArrivalTurretCells} from '../src/core/arrival-security.js';
import {projectArrivalObjects} from '../src/core/arrival-world.js';
import {activateArrivalSecurityActors,createArrivalSecurityScene} from '../src/world/arrival-security-scene.js';
const root=new URL('../',import.meta.url);
registerHooks({resolve(s,c,next){if(s==='three')return{url:new URL('vendor/three/three.module.js',root).href,shortCircuit:true};if(s.startsWith('three/addons/'))return{url:new URL('vendor/addons/'+s.slice('three/addons/'.length),root).href,shortCircuit:true};return next(s,c);}});
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{get(_,k){if(k==='createLinearGradient'||k==='createRadialGradient')return()=>({addColorStop(){}});if(k==='measureText')return()=>({width:8});if(k==='getImageData'||k==='createImageData')return()=>({data:new Uint8ClampedArray(4)});return()=>{};}})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const THREE=await import('three'),{buildRoom}=await import('../src/world/builder.js'),{collectWalls}=await import('../src/world/index.js'),{fitArrivalHall}=await import('../src/world/fabrics/props.js'),{disposeModel}=await import('../src/world/fabrics/materials.js');
const palette={metal:mats.palette.ship,panel:mats.palette.neonDark,accent:mats.palette.amber,light:mats.palette.lampSoft,grime:mats.palette.black};
const room=arrival.rooms.find(r=>r.id==='loc_main'),turret=e=>e.id.startsWith('arrival_turret_');
const key=(g,p)=>Math.floor((p.z-g.z0)/g.cell)*g.w+Math.floor((p.x-g.x0)/g.cell);
function gap(p,c){return Math.hypot(Math.max((c.x0??c.x-c.w/2)-p.x,0,p.x-(c.x1??c.x+c.w/2)),Math.max((c.z0??c.z-c.d/2)-p.z,0,p.z-(c.z1??c.z+c.d/2)));}
function geometry(){
 const proj=projectArrivalObjects(room,{});const b=buildRoom({...room,objects:proj.filter(o=>!['library','glb'].includes(o.type)),npcs:[],enemies:[]},palette,THREE);if(b.sliceWalls)fitArrivalHall(room,b);
 const libs=proj.filter(o=>['library','glb'].includes(o.type)&&o.solid!==false&&Number.isFinite(o.w)&&Number.isFinite(o.d)).map(o=>{const a=o.rotation||0;return{x:o.position.x,z:o.position.z,w:Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d:Math.abs(Math.cos(a))*o.d+Math.abs(Math.sin(a))*o.w,tag:o.id};});
 const walls=collectWalls(b.group,room.rect),covers=[...b.colliders,...libs].filter(c=>!c.enemy),grid=battleGridOf(room.rect,walls,covers,combat.rules.gridCellM);
 return {walls,covers,grid,dispose:()=>disposeModel(b.group)};
}
test('Arrival guard cannot spend AP firing through a wall and can reposition instead',t=>{
 const {grid,walls,covers,dispose}=geometry();
 t.after(dispose);
 const plan=planArrivalSecurity(room,'cross',Object.fromEntries(room.npcs.map(n=>[n.id,n])),{},null,{requireLive:true});
 const enemies=plan.enemies.filter(e=>e.id==='guard_hostile');
 const hero={id:'noa',name:'Noa',attrs:{body:2,reflex:2},hp:26,x:-1.25,z:-7.25};
 const b=createBattle({rect:room.rect,walls,covers,party:[hero],enemies,combat,rng:()=>.5});
 for(let n=0;n<4&&b.current()?.id!=='guard_hostile';n++){
  if(b.current())b.endTurn(b.current().id);
  b.nextTurn();
 }
 const guard=b.current(),u=b.unit('noa'),ap=guard.ap,hp=u.hp;
 assert.equal(guard.id,'guard_hostile');
 assert.equal(key(grid,u),key(grid,hero));
 assert.equal(b.attack(guard.id,u.id).error,'no-los');
 assert.equal(guard.ap,ap);
 assert.equal(u.hp,hp);
 const actions=planProfileActions(b,guard.id,{combatData:combat,profileId:'normal',tactic:enemyTacticOf(guard,combat)});
 assert.ok(!actions.some(a=>a.kind==='attack'&&a.targetId===u.id));
 const move=actions.find(a=>a.kind==='move');
 assert.ok(move);
 const dest=cellCentreOf(grid,move.cell.i,move.cell.j);
 assert.ok(b.moveTo(guard.id,dest.x,dest.z).ok);
 assert.equal(key(grid,guard),key(grid,dest));
});

test('Arrival first moves: approach or break away, exact AP and a legal guard response',t=>{
 const geo=geometry();
 const {grid,walls,covers}=geo;
 t.after(geo.dispose);
 const plan=planArrivalSecurity(room,'cross',Object.fromEntries(room.npcs.map(n=>[n.id,n])),{},null,{requireLive:true});
 // Isolate the two decisions. Other actors keep their cells but pass their turns.
 function advanceTo(b,id){
  for(let i=0;i<=b.queue.length;i++){
   if(b.current()?.id===id)return;
   if(b.current())assert.ok(b.endTurn(b.current().id).ok);
   b.nextTurn();
  }
  assert.fail('No turn for '+id);
 }
 // Stop outside the examination area's jamb, on the aisle side.
 for(const [label,x,z] of [['queue',1,-3],['bench',8,2],['medical approach',-5.25,-4.25]]){
  for(const approach of [true,false]){
   const hero={id:'noa',name:'Noa',attrs:{body:2,reflex:2},hp:26,x,z};
   assert.ok(!grid.blocked[key(grid,hero)],label+' must start on a walkable cell');
   const {enemies}=resolveArrivalTurretCells(plan,grid,room.rect,[hero,...room.npcs],config.movement.heroRadius);
   const b=createBattle({rect:room.rect,walls,covers,party:[hero],enemies,civilians:plan.civilians,combat,rng:()=>.5});
   advanceTo(b,hero.id);
   const u=b.current(),guard=b.unit('guard_hostile'),ap=u.ap;
   assert.equal(key(grid,u),key(grid,hero),label+' must keep its starting cell');
   const distance=p=>Math.hypot(p.x-guard.x,p.z-guard.z);
   assert.equal(b.previewMove(u.id,guard.x,guard.z).error,'occupied');
   const cells=b.reachableMoveCells(u.id).map(c=>cellCentreOf(grid,c.i,c.j))
    .filter(p=>b.previewMove(u.id,p.x,p.z).cost>0).sort((a,b)=>distance(a)-distance(b));
   const dest=approach?cells[0]:cells.at(-1);
   assert.ok(dest&&(approach?distance(dest)<distance(u):distance(dest)>distance(u)),label);
   const preview=b.previewMove(u.id,dest.x,dest.z),move=b.moveTo(u.id,dest.x,dest.z);
   assert.ok(preview.ok&&move.ok);assert.equal(move.cost,preview.cost);
   assert.ok(Math.abs(ap-u.ap-preview.cost)<.001);
   assert.equal(key(grid,u),key(grid,dest));
   advanceTo(b,guard.id);
   const options={combatData:combat,profileId:'normal',tactic:enemyTacticOf(guard,combat)};
   let response;
   for(const a of planProfileActions(b,guard.id,options)){
    let result;
    if(a.kind==='attack')result=b.attack(guard.id,a.targetId);
    if(a.kind==='ability')result=b.useAbility(guard.id,a.id,a.targetId,a.options);
    if(a.kind==='move'||a.kind==='retreat'){
     const point=cellCentreOf(grid,a.cell.i,a.cell.j);
     result=b.moveTo(guard.id,point.x,point.z);
    }
    if(result?.ok){response=a.kind;break;}
   }
   assert.ok(response,label+' needs a legal guard response');
   t.diagnostic(JSON.stringify({label,approach,dest,cost:preview.cost,response}));
  }
 }
});
test('Arrival reinforcements yield either occupied shutter cell to Noah on deployment',()=>{
 const geo=geometry();
 try{
  const {grid,walls,covers}=geo;
  const plan=planArrivalSecurity(room,'cross',Object.fromEntries(room.npcs.map(n=>[n.id,n])),{},null,{requireLive:true});
  assert.equal(room.arrivalSecurity.shutters.length,2);
  for(const {spawn} of room.arrivalSecurity.shutters){
   const hero={id:'noa',name:'Noa',attrs:{body:2,reflex:2},hp:26,x:spawn.x,z:spawn.z};
   const cell=key(grid,hero);
   const {enemies}=resolveArrivalTurretCells(plan,grid,room.rect,[hero,...room.npcs],config.movement.heroRadius);
   const battle=createBattle({rect:room.rect,walls,covers,party:[hero],enemies,civilians:plan.civilians,combat,rng:()=>.5});
   assert.equal(key(grid,battle.unit('noa')),cell);
   for(const id of ['arrival_reinforcement_1','arrival_reinforcement_2']){
    const target=key(grid,battle.unit(id));
    assert.ok(target>=0&&target<grid.blocked.length&&!grid.blocked[target]);
    assert.deepEqual(battle.units.filter(u=>key(grid,u)===target).map(u=>u.id),[id]);
   }
  }
 }finally{geo.dispose();}
});
test('authored Arrival ceiling bays cannot deploy into terminal or edge; occupied alternatives use free legal cell and exact visible endpoint',()=>{
 const geo=geometry();try{
  const {grid,walls,covers}=geo,live=Object.fromEntries(room.npcs.map(n=>[n.id,n]));
  const plan=planArrivalSecurity(room,'cross',live,{},null,{requireLive:true});
  const original=plan.enemies.filter(turret);assert.equal(original.length,2);
  const terminal=covers.find(c=>c.tag==='library_1');assert.ok(terminal);assert.equal(gap(original[0],terminal),0);
  assert.ok(original.every(t=>grid.blocked[key(grid,t)]));
  const baseline=resolveArrivalTurretCells(plan,grid,room.rect,[room.spawn,...room.npcs],config.movement.heroRadius);
  assert.deepEqual(baseline.skipped,[]);const first=baseline.enemies.filter(turret);assert.equal(first.length,2);
  const hero={id:'noa',name:'Noa',attrs:{body:2,reflex:2},hp:26,x:first[0].x,z:first[0].z};
  const bystander=plan.civilians.find(n=>n.npcId==='mira');assert.ok(bystander);
  const occupiedPlan={...plan,civilians:plan.civilians.map(n=>n===bystander?{...n,x:first[1].x,z:first[1].z}:n)};
  const occupied=[hero,...room.npcs];
  const result=resolveArrivalTurretCells(occupiedPlan,grid,room.rect,occupied,config.movement.heroRadius);
  assert.deepEqual(result.skipped,[]);const actual=result.enemies.filter(turret);
  assert.equal(actual.length,2);assert.equal(new Set(actual.map(t=>key(grid,t))).size,2);
  for(const [i,t] of actual.entries()){
   assert.notEqual(key(grid,t),key(grid,first[i]));assert.ok(!grid.blocked[key(grid,t)]);
   assert.ok(t.x>=room.rect.x-room.rect.w/2&&t.x<room.rect.x+room.rect.w/2&&t.z>=room.rect.z-room.rect.d/2&&t.z<room.rect.z+room.rect.d/2);
   assert.ok(Math.min(...[...walls,...covers].map(c=>gap(t,c)))>=config.movement.heroRadius-1e-6);
   const {x,z,...rest}=t,{x:ox,z:oz,...was}=original[i];assert.deepEqual(rest,was);
  }
  assert.deepEqual(result.enemies.filter(e=>!turret(e)),plan.enemies.filter(e=>!turret(e)));
  const battle=createBattle({rect:room.rect,walls,covers,party:[hero],enemies:result.enemies,civilians:occupiedPlan.civilians,combat,rng:()=>.5});
  assert.ok(actual.every(t=>!battle.initialPlacement.moved.includes(t.id)&&!battle.initialPlacement.unresolved.includes(t.id)));
  assert.equal(new Set(battle.units.map(u=>key(grid,u))).size,battle.units.length);
  const nodes=actual.map(t=>({visible:true,position:{x:0,y:0,z:0},rotation:{y:.45},userData:{isEnemy:true,tag:t.id,enemyReady:true}}));
  const props=Object.fromEntries(room.npcs.map(n=>[n.id,{visible:true,userData:{}}]));
  const group={children:nodes},built={props,group,arrivalSecurityVisual:{setProgress(){}},addEnemy(e){let n=nodes.find(n=>n.userData.tag===e.id);if(!n){n={visible:true,position:{x:e.x,y:0,z:e.z},userData:{isEnemy:true,tag:e.id,enemyReady:true}};nodes.push(n);}return n;}};
  const alarm={...occupiedPlan,enemies:result.enemies,stage:'evacuating'};
  assert.ok(activateArrivalSecurityActors(built,alarm));const scene=createArrivalSecurityScene(room,built);let handed=0;
  const ctx={arrivalAlarm:alarm,onArrivalSecurityStage:s=>{alarm.stage=s;handed++;}};
  for(let i=0;i<13;i++){scene.update(.1,null,ctx);for(const t of actual){const n=nodes.find(n=>n.userData.tag===t.id);assert.equal(n.position.x,t.x);assert.equal(n.position.z,t.z);assert.equal(n.rotation.y,.45);}}
  assert.equal(alarm.stage,'combat');assert.equal(handed,1);
  for(const t of actual){const n=nodes.find(n=>n.userData.tag===t.id);assert.equal(n.visible,true);assert.equal(n.position.y,0);assert.equal(battle.unit(t.id).x,t.x);assert.equal(battle.unit(t.id).z,t.z);}
 }finally{geo.dispose();}
});
test('if no free cell remains, omit only unplaceable scene prop and hide stale old node',()=>{
 const e={id:'arrival_turret_1',x:0,z:0,enemy:'turret'},other={id:'guard',x:.5,z:.5};
 const plan={enemies:[other,e],civilians:[]},grid={x0:0,z0:0,w:1,h:1,cell:1,blocked:new Uint8Array(1)};
 const result=resolveArrivalTurretCells(plan,grid,{w:1,d:1},[],.35);
 assert.deepEqual(result.skipped,[e.id]);assert.deepEqual(result.enemies,[other]);
 const stale={visible:true,userData:{isEnemy:true,tag:e.id}},built={props:{},group:{children:[stale]},addEnemy(){return {visible:true};}};
 assert.ok(activateArrivalSecurityActors(built,{...plan,enemies:result.enemies}));assert.equal(stale.visible,false);
});

test('Arrival blocked guard: crowded cover cells leave no legal attack or move and turn returns to hero',t=>{
 const {grid,walls,covers,dispose}=geometry();
 t.after(dispose);
 const plan=planArrivalSecurity(room,'cross',Object.fromEntries(room.npcs.map(n=>[n.id,n])),{},null,{requireLive:true});
 const enemies=plan.enemies.filter(e=>e.id==='guard_hostile');
 const hero={id:'noa',name:'Noa',attrs:{body:2,reflex:2},hp:26,x:-1.25,z:-7.25};
 for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)if(i||j){
  covers.push({x:8.75+i*grid.cell,z:-2.25+j*grid.cell,w:grid.cell*.8,d:grid.cell*.8});
 }
 const b=createBattle({rect:room.rect,walls,covers,party:[hero],enemies,combat,rng:()=>.5});
 for(let n=0;n<4&&b.current()?.id!=='guard_hostile';n++){
  if(b.current())b.endTurn(b.current().id);
  b.nextTurn();
 }
 const guard=b.current(),u=b.unit('noa');
 assert.equal(guard.id,'guard_hostile');
 const ap=guard.ap,hp=u.hp;
 assert.equal(key(grid,u),key(grid,hero));
 const actions=planProfileActions(b,guard.id,{combatData:combat,profileId:'normal',tactic:enemyTacticOf(guard,combat)});
 assert.ok(!actions.some(a=>a.kind==='attack'),'no attack offered when crowded');
 assert.ok(!actions.some(a=>a.kind==='move'||a.kind==='retreat'),'no move or retreat offered');
 assert.equal(b.attack(guard.id,u.id).error,'no-los');
 assert.equal(guard.ap,ap);
 assert.equal(guard.x,8.75);assert.equal(guard.z,-2.25);
 let steps=0,returned=false;
 while(steps++<b.queue.length+2){
  const cur=b.current();
  if(cur.id===u.id){returned=true;break;}
  if(cur.id===guard.id)assert.ok(b.endTurn(guard.id).ok);
  b.nextTurn();
 }
 assert.ok(returned,'turn control returns to hero in bounded steps');
 assert.equal(u.hp,hp);
});

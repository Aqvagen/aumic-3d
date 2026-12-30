import test from 'node:test';
import assert from 'node:assert/strict';
import {createBattle} from '../src/combat/core.js';
import {reachableCells,cellAtPoint,cellCentreOf} from '../src/combat/scene.js';
import combat from '../assets/data/combat.json' with {type:'json'};
import world from '../assets/data/world/arrival.json' with {type:'json'};
const key=c=>c.i+','+c.j;
function fixture(roomId,position){
 const room=world.rooms.find(r=>r.id===roomId);
 const covers=room.objects.filter(o=>o.id.startsWith(roomId+'_cover_')).map(o=>({...o.position,w:o.w,d:o.d,cover:'half'}));
 const battle=createBattle({combat,rect:room.rect,covers,rng:()=>.5,
  party:[{id:'noa',cls:'marksman',hp:40,maxHp:40,initiative:100,...position,
   attrs:{body:2,reflex:3,tech:2,perception:2,will:2,charisma:2},weapons:{handR:'pulserifle'}}],
  enemies:room.enemies});
 return battle;
}
function check(battle,label){
 const actor=battle.current(),grid=battle.grid,ap=actor.ap;
 const before=JSON.stringify([battle.units,battle.log()]);
 const t0=performance.now(),cells=battle.reachableMoveCells(actor.id),t1=performance.now();
 const t2=performance.now(),again=battle.reachableMoveCells(actor.id),t3=performance.now();
 assert.equal(again,cells,'stable movement state reuses cached cells');
 assert.equal(JSON.stringify([battle.units,battle.log()]),before,'preview must not alter state');
 const set=new Set(cells.map(key)),old=new Set(reachableCells(grid,actor,ap,(i,j)=>battle.isCellOccupied(i,j,actor.id),combat.rules.apPerMeter).map(key));
 let candidates=0,missing=0,wrong=0;
 for(let j=0;j<grid.h;j++)for(let i=0;i<grid.w;i++){
  if(grid.blocked[j*grid.w+i]||battle.isCellOccupied(i,j,actor.id))continue;
  const p=cellCentreOf(grid,i,j);
  if(Math.round(Math.hypot(p.x-actor.x,p.z-actor.z)*combat.rules.apPerMeter*1000)/1000>ap)continue;
  candidates++;
  const ok=battle.previewMove(actor.id,p.x,p.z).ok,k=key({i,j});
  assert.equal(set.has(k),ok,label+' '+p.x+','+p.z);
  if(ok&&!old.has(k))missing++;if(!ok&&old.has(k))wrong++;
 }
 assert.ok(cells.length<=candidates);
 console.log(JSON.stringify({label,candidates,exact:cells.length,oldMissing:missing,oldWrong:wrong,
  exactMs:+(t1-t0).toFixed(3),cachedMs:+(t3-t2).toFixed(3)}));
 return {actor,grid,cells,set};
}
test('actual ARES: previously omitted 5.831 AP cell is now in whole movement overlay; exact cache hits',()=>{
 const b=fixture('loc_arena_ares',{x:82.5,z:9.5}),{actor,grid,set}=check(b,'ARES');
 const destination=cellAtPoint(grid,79.5,4.5);
 assert.equal(b.previewMove(actor.id,79.5,4.5).cost,5.831);
 assert.ok(set.has(key(destination)));
});
test('actual Builds geometry: whole overlay equals authoritative preview, AP/movement/conditions invalidate cache',()=>{
 const b=fixture('loc_arena_builds',{x:83.5,z:28.5}),{actor,grid,cells}=check(b,'Builds');
 actor.ap=2;
 const reduced=b.reachableMoveCells(actor.id);assert.notEqual(reduced,cells);
 assert.ok(reduced.length<cells.length);
 actor.statuses.push({id:'pinned',turns:1});assert.deepEqual(b.reachableMoveCells(actor.id),[]);
 actor.statuses=actor.statuses.filter(s=>s.id!=='pinned');
 const moved=reduced.find(c=>{const p=cellCentreOf(grid,c.i,c.j);return p.x!==actor.x||p.z!==actor.z;});
 assert.ok(moved);const p=cellCentreOf(grid,moved.i,moved.j);
 assert.ok(b.moveTo(actor.id,p.x,p.z).ok);
 assert.notEqual(b.reachableMoveCells(actor.id),reduced);
});
test('free movement and stationary restriction are reflected without a new route rule',()=>{
 const b=fixture('loc_arena_ares',{x:82.5,z:9.5}),a=b.current();
 a.ap=1;const basic=b.reachableMoveCells(a.id);
 a.equipmentEffects=[{id:'first_move_before_attack_free',value:2}];
 const expanded=b.reachableMoveCells(a.id);assert.notEqual(expanded,basic);
 assert.ok(expanded.length>basic.length);
 a.gearRuntime.freeBeforeUsed=2;
 assert.deepEqual(b.reachableMoveCells(a.id),basic);
 a.stationary=true;assert.deepEqual(b.reachableMoveCells(a.id),[]);
});


test('temporary obstacle rejects its exact tactical destination without moving or spending AP',async()=>{
 const hero={id:'noa',name:'noa',cls:'engineer',attrs:{body:2,reflex:3,tech:2,perception:2,charisma:2,will:2},hp:40,maxHp:40,abilities:['engineer_barricade'],initiative:100,x:.5,z:.5};
 const make=()=>createBattle({combat,rect:{x:0,z:0,w:26,d:26},party:[hero],enemies:[{id:'other',enemy:'guard',x:5.5,z:.5}],rng:()=>.5});
 const battle=make(),destination={x:1.5,z:.5};
 assert.ok(battle.useAbility('noa','engineer_barricade','noa',{destination}).ok);
 const cell=cellAtPoint(battle.grid,destination.x,destination.z);
 assert.equal(battle.grid.blocked[cell.j*battle.grid.w+cell.i],1);
 const expected={ok:false,path:null,cost:0,error:'no-path'};
 const check=b=>{const actor=b.current(),before=JSON.stringify([actor,b.log()]); assert.deepEqual(b.previewMove(actor.id,destination.x,destination.z),expected);assert.deepEqual(b.moveTo(actor.id,destination.x,destination.z),expected);assert.equal(JSON.stringify([actor,b.log()]),before);assert.ok(!b.reachableMoveCells(actor.id).some(c=>key(c)===key(cell)));};
 check(battle);
 const restored=make();assert.ok(restored.restore(battle.snapshot()));check(restored);
 const {findPath}=await import('../src/world/nav.js');
 const freeFallback=findPath(battle.grid,{x:.5,z:.5},destination);
 assert.ok(freeFallback?.length);assert.notDeepEqual(freeFallback.at(-1),destination,'ordinary navigation retains nearest-free fallback');
 const actor=battle.current(),before=actor.ap;const valid={x:.5,z:-.5};const move=battle.moveTo(actor.id,valid.x,valid.z);
 assert.ok(move.ok);assert.deepEqual({x:actor.x,z:actor.z},valid);assert.ok(actor.ap<before);
});

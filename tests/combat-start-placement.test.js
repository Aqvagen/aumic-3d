import test from 'node:test';
import assert from 'node:assert/strict';
import {createBattle} from '../src/combat/core.js';
import {separateInitialBattleCells,applyInitialBattleCell} from '../src/combat/initial-placement.js';
import combat from '../assets/data/combat.json' with {type:'json'};

const hero=(id,x,z)=>({id,name:id,x,z,hp:28,attrs:{body:2,reflex:2,tech:2,perception:2,charisma:2,will:2}});
const enemy=(id,x,z)=>({id,enemy:'guard',x,z});
const make=(party,enemies=[],opts={})=>createBattle({rect:{x:0,z:0,w:10,d:10},party,enemies,combat,rng:()=>.5,...opts});
const cellOf=(g,u)=>({i:Math.floor((u.x-g.x0)/g.cell),j:Math.floor((u.z-g.z0)/g.cell)});
const key=(g,u)=>{const c=cellOf(g,u);return c.j*g.w+c.i;};
const p=(b,id)=>({x:b.unit(id).x,z:b.unit(id).z});

test('Actual battle entry reserves all authored distinct cells before separating party/enemy overlaps',()=>{
 const b=make([hero('noa',.1,.1),hero('mate',.3,.4),hero('reserved',.5,-.5)],[enemy('foe',.2,.2),enemy('other',3.5,3.5)]);
 assert.deepEqual(p(b,'noa'),{x:.5,z:.5});
 assert.deepEqual(p(b,'reserved'),{x:.5,z:-.5});
 assert.deepEqual(p(b,'other'),{x:3.5,z:3.5});
 assert.deepEqual(b.initialPlacement.moved,['mate','foe']);
 assert.deepEqual(b.initialPlacement.unresolved,[]);
 const occupied=b.occupied();
 assert.equal(occupied.length,5);
 assert.equal(new Set(b.units.map(u=>key(b.grid,u))).size,5);
 assert.ok(b.units.every(u=>!b.grid.blocked[key(b.grid,u)]));
 for(const id of ['mate','foe'])assert.equal(Math.hypot(b.unit(id).x-.5,b.unit(id).z-.5),1);
 assert.equal(b.unit('mate').side,'party');assert.equal(b.unit('foe').side,'hostiles');
 assert.equal(b.queue.length,5);
});

test('Mixed hero, hostile and neutral shared cells reserve all distinct actors before initiative',()=>{
 const civilian=(id,x,z)=>({id,npcId:id,enemy:'warehouse_worker',x,z,overrides:{initiative:100}});
 const party=[hero('noa',.1,.1),hero('reserved',.5,-.5)];
 const enemies=[enemy('foe',.2,.2),enemy('secondFoe',2.5,2.5),enemy('other',4.5,3.5)];
 const civilians=[civilian('mira',.3,.4),civilian('emil',2.6,2.6),civilian('vonom',3.5,2.5)];
 const b=make(party,enemies,{civilians});
 assert.deepEqual(b.initialPlacement,{moved:['foe','mira','emil'],unresolved:[]});
 for(const [id,x,z] of [['noa',.5,.5],['reserved',.5,-.5],['secondFoe',2.5,2.5],['other',4.5,3.5],['vonom',3.5,2.5]])assert.deepEqual(p(b,id),{x,z});
 for(const [id,x,z] of [['foe',.5,.5],['mira',.5,.5],['emil',2.5,2.5]])assert.equal(Math.hypot(b.unit(id).x-x,b.unit(id).z-z),1);
 assert.equal(new Set(b.units.map(u=>key(b.grid,u))).size,b.units.length);
 assert.equal(b.occupied().length,b.units.length);
 for(const u of b.units){
  assert.ok(!b.grid.blocked[key(b.grid,u)],u.id);
  assert.ok(u.x>=-5&&u.x<=5&&u.z>=-5&&u.z<=5,u.id);
 }
 assert.equal(b.unit('mira').side,'neutral');assert.equal(b.unit('foe').side,'hostiles');
 const distinct=make(party,[enemy('foe',-.5,.5),...enemies.slice(1)],{civilians:[civilian('mira',1.5,.5),civilian('emil',2.5,1.5),civilians[2]]});
 assert.deepEqual(distinct.initialPlacement,{moved:[],unresolved:[]});
 assert.deepEqual(b.queue,distinct.queue,'position separation must not reorder initiative');
 assert.equal(b.current().id,'mira');
});

test('Actual battle entry leaves already-distinct placements unchanged and resolves deterministically',()=>{
 const a=[hero('noa',.5,.5),hero('mate',1.5,.5)];
 const b=make(a,[enemy('foe',3.5,.5)]);
 assert.deepEqual(b.initialPlacement,{moved:[],unresolved:[]});
 assert.deepEqual(p(b,'mate'),{x:1.5,z:.5});
 const args=[hero('noa',.5,.5),hero('mate',.5,.5),hero('extra',.5,.5)];
 const one=make(args),two=make(args);
 assert.deepEqual(one.units.map(u=>[u.id,u.x,u.z]),two.units.map(u=>[u.id,u.x,u.z]));
});

test('Actual Arrival med locker: a legal world pose cannot snap a lone actor inside furniture at combat start',()=>{
 // loc_main authored main_med collider as returned by buildRoom, 28 Dec:
 const rect={x:0,z:-2,w:23.5,d:15.5};
 const locker={x:-10.15,z:-8.68,w:1.8049999475479126,d:1,h:2.0399999997019767};
 const raw={x:-9.8,z:-7.8}; // actual .38m clear; hero radius .35m
 const gap=(x,z)=>Math.hypot(Math.max(locker.x-locker.w/2-x,0,x-locker.x-locker.w/2),Math.max(locker.z-locker.d/2-z,0,z-locker.z-locker.d/2));
 assert.ok(gap(raw.x,raw.z)>.35);assert.equal(gap(-10.25,-8.25),0);
 const b=make([hero('noa',raw.x,raw.z)],[enemy('foe',-.25,-.25)],{rect,covers:[locker]});
 const g=b.grid,noa=b.unit('noa');
 assert.equal(g.blocked[g.w+1],1,'original snapped cell contains the locker');
 assert.deepEqual(b.initialPlacement,{moved:['noa'],unresolved:[]});
 assert.ok(!g.blocked[key(g,noa)]);assert.ok(gap(noa.x,noa.z)>.35);
 assert.ok(Math.hypot(noa.x+10.25,noa.z+8.25)<=1+1e-9,'nearest legal adjacent cell');
 assert.deepEqual(p(b,'foe'),{x:-.25,z:-.25});
 const node={position:{x:raw.x,y:3,z:raw.z}};
 assert.equal(applyInitialBattleCell(node,noa,new Set(b.initialPlacement.moved)),true);
 assert.deepEqual(node.position,{x:noa.x,y:3,z:noa.z});
 assert.equal(new Set(b.units.map(u=>key(g,u))).size,2);
});

function fakeGrid(w,h,blocks=[]){
 const blocked=new Uint8Array(w*h);
 for(const i of blocks)blocked[i]=1;
 return {w,h,cell:1,x0:0,z0:0,blocked};
}
const u=(id,i,j)=>({id,x:i+.5,z:j+.5,kind:'hero'});
test('Blocked cardinal neighbor and reserved cells force nearest legal alternate, not a collider',()=>{
 const g=fakeGrid(5,5,[7,11]); // north and west of shared cell 12 blocked
 const us=[u('a',2,2),u('b',2,2),u('c',2,2),u('reserved',2,3)];
 const result=separateInitialBattleCells(g,us,{w:5,d:5});
 assert.deepEqual(result,{moved:['b','c'],unresolved:[]});
 assert.equal(key(g,us[0]),12);assert.equal(key(g,us[3]),17);assert.equal(key(g,us[1]),13);
 assert.equal(new Set(us.map(v=>key(g,v))).size,4);
 assert.ok(us.every(v=>!g.blocked[key(g,v)]));
});

test('If shared cell itself is blocked, relocate every overlapping actor to walkable cells',()=>{
 const g=fakeGrid(3,3,[4]),us=[u('a',1,1),u('b',1,1)];
 assert.deepEqual(separateInitialBattleCells(g,us,{w:3,d:3}),{moved:['a','b'],unresolved:[]});
 assert.equal(new Set(us.map(v=>key(g,v))).size,2);
 assert.ok(us.every(v=>!g.blocked[key(g,v)]));
});

test('No legal cell in connected component preserves all actors and reports unavoidable overlap instead of crossing wall',()=>{
 const g=fakeGrid(3,3,[1,4,7]),us=[u('a',0,1),u('b',0,1),u('top',0,0),u('bottom',0,2)];
 assert.deepEqual(separateInitialBattleCells(g,us,{w:3,d:3}),{moved:[],unresolved:['b']});
 assert.equal(us.length,4);assert.equal(key(g,us[1]),3);
});

test('Solitary blocked starting cell with no legal adjacent path is reported, never teleported through a wall',()=>{
 const g=fakeGrid(3,3,[1,3,4,5,7]),us=[u('a',1,1)];
 assert.deepEqual(separateInitialBattleCells(g,us,{w:3,d:3}),{moved:[],unresolved:['a']});
 assert.equal(key(g,us[0]),4);
});

test('Relocation never chooses grid centres beyond the partial room boundary',()=>{
 const g=fakeGrid(3,2),us=[u('a',1,0),u('b',1,0),u('north',0,0),u('south',1,1)];
 const r=separateInitialBattleCells(g,us,{w:2.2,d:2});
 assert.deepEqual(r,{moved:['b'],unresolved:[]});
 assert.deepEqual({x:us[1].x,z:us[1].z},{x:.5,z:1.5});
});

test('Render actor roots use corrected battle position before first frame, leave unaffected roots and height unchanged',()=>{
 const b=make([hero('noa',.1,.1),hero('mate',.3,.4)],[enemy('foe',.2,.2)]);
 const moved=new Set(b.initialPlacement.moved);
 const map=new Map(b.units.map(v=>[v.id,{position:{x:.1,y:3,z:.1}}]));
 for(const unit of b.units)applyInitialBattleCell(map.get(unit.id),unit,moved);
 for(const id of moved)assert.deepEqual(map.get(id).position,{x:b.unit(id).x,y:3,z:b.unit(id).z});
 assert.deepEqual(map.get('noa').position,{x:.1,y:3,z:.1});
});

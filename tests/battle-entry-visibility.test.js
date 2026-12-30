import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createBattle} from '../src/combat/core.js';
import {captureEntryObservations} from '../src/combat/entry-visibility.js';
import {cellAtPoint,battleQueueView} from '../src/combat/scene.js';
import combat from '../assets/data/combat.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
const room=arrival.rooms.find(r=>r.id==='loc_arena_ares');
const covers=room.objects.filter(o=>o.id.startsWith('loc_arena_ares_cover_')).map(o=>({...o.position,w:o.w,d:o.d,cover:'half'}));
const hero={id:'noa',attrs:{body:2,reflex:2},...room.spawn,hp:26,initiative:100};
const make=(initiallyObserved=[],overrides={})=>createBattle({rect:room.rect,covers,colliders:covers,party:[hero],enemies:room.enemies,combat,sightRange:10,roomExplored:true,roomInitiallyKnown:true,rng:()=>.5,initiallyObserved,...overrides});
const observed=(b,id)=>{const u=b.unit(id),cell=cellAtPoint(b.grid,u.x,u.z);return [b.visibleToParty(u),!!b.visibilityCells().visible[cell.j*b.grid.w+cell.i]];};
const ids=room.enemies.map(e=>e.id);
const record=(id,observer=hero)=>({id,position:room.enemies.find(e=>e.id===id),observers:[{id:observer.id,position:observer}]});
test('actual ARES 13–15m open positions: only already observed actors survive entry; no blanket reveal',()=>{
 const baseline=make();
 for(const id of ids){const u=baseline.unit(id);assert.ok(Math.hypot(hero.x-u.x,hero.z-u.z)>10);assert.equal(baseline.hasLineOfSight(hero.x,hero.z,u.x,u.z),true);assert.deepEqual(observed(baseline,id),[false,false]);}
 const b=make([record(ids[0]),record(ids[1])]);
 assert.deepEqual(observed(b,ids[0]),[true,true]);assert.deepEqual(observed(b,ids[1]),[true,true]);
 assert.deepEqual(observed(b,ids[2]),[false,false]);assert.deepEqual(observed(b,ids[3]),[false,false]);
 assert.equal(b.visibilityCells().hidden.length,0);
 b.refreshPartyVisibility();
 const q=battleQueueView(b,{});assert.ok(q.some(u=>u.id===ids[0]));assert.ok(!q.some(u=>u.id===ids[2]));
 // Save/reentry without a new actual observation never infers old visibility.
 assert.deepEqual(observed(make(),ids[0]),[false,false]);
});
test('actual committed observer movement invalidates carryover even if returned without an intervening renderer',()=>{
 const b=make([record(ids[1])]),u=b.unit('noa'),start={x:u.x,z:u.z};
 assert.deepEqual(observed(b,ids[1]),[true,true]);
 assert.equal(b.moveTo(u.id,start.x-1,start.z).ok,true);
 assert.equal(b.moveTo(u.id,start.x,start.z).ok,true);
 assert.deepEqual(observed(b,ids[1]),[false,false]);
});
test('actor movement or newly occluded line removes the carryover permanently, ordinary sight stays available',()=>{
 const b=make([record(ids[0])]),u=b.unit(ids[0]),original={x:u.x,z:u.z};
 u.z+=1;assert.deepEqual(observed(b,ids[0]),[false,false]);
 Object.assign(u,original);assert.deepEqual(observed(b,ids[0]),[false,false]);
 const c=make([record(ids[0])]),h=c.unit('noa'),t=c.unit(ids[0]);
 assert.deepEqual(observed(c,ids[0]),[true,true]);
 const occluder=cellAtPoint(c.grid,86.5,9.5),idx=occluder.j*c.grid.w+occluder.i;
 c.grid.smoke ||= new Uint8Array(c.grid.w*c.grid.h);c.grid.smoke[idx]=1;
 // Choose a blocking cell on the real grid segment if fractional spawn snaps differently.
 if(c.hasLineOfSight(h.x,h.z,t.x,t.z)){
  const i=cellAtPoint(c.grid,86.5,8.5);c.grid.smoke[i.j*c.grid.w+i.i]=1;
 }
 assert.equal(c.hasLineOfSight(h.x,h.z,t.x,t.z),false);
 assert.deepEqual(observed(c,ids[0]),[false,false]);
 c.grid.smoke.fill(0);assert.deepEqual(observed(c,ids[0]),[false,false]);
});
test('capture cannot invent observations from dormant/hidden/offscreen/blocked nodes or missing party observers',()=>{
 const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
 const i=source.indexOf('function battleEntryObservations('),j=source.indexOf('\n}',i);
 class Vector {project(){return this;}}
 const nodes={
   seen:{visible:true,userData:{},getWorldPosition:v=>Object.assign(v,{x:.2,y:-.8,z:0})},
   offscreen:{visible:true,userData:{},getWorldPosition:v=>Object.assign(v,{x:2,y:-.8,z:0})},
   hidden:{visible:false,userData:{},getWorldPosition:v=>Object.assign(v,{x:.2,y:-.8,z:0})},
   dormant:{visible:true,userData:{enemyReady:false},getWorldPosition:v=>Object.assign(v,{x:.2,y:-.8,z:0})},
   blocked:{visible:true,userData:{},getWorldPosition:v=>Object.assign(v,{x:.5,y:-.8,z:0})}
 };
 const ctx={captureEntryObservations,THREE:{Vector3:Vector},camera:{},Items:{member:id=>({hp:id==='dead'?0:20})},sightBlocked:(x,z,tx)=>tx===.5};
 runInNewContext(source.slice(i,j+2),ctx);
 const members=[{id:'noa',ctl:{root:{visible:true,position:{x:0,z:0}}}},{id:'dead',ctl:{root:{visible:true,position:{x:0,z:0}}}}];
 const result=ctx.battleEntryObservations(room,[...Object.keys(nodes),'missing'].map(id=>({id})),members,e=>nodes[e.id]);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),[{id:'seen',position:{x:.2,z:0},observers:[{id:'noa',position:{x:0,z:0}}]}]);
});

test('independent visible observers preserve only their own entry provenance; occluded or unknown seed is ignored',()=>{
 const mate={...hero,id:'mate',x:80.5,z:8.5,initiative:99};
 const row=record(ids[1]);row.observers.push({id:'mate',position:mate});
 const b=make([row],{party:[hero,mate]});
 assert.deepEqual(observed(b,ids[1]),[true,true]);
 const first=b.unit('noa');assert.equal(b.moveTo(first.id,first.x-1,first.z).ok,true);
 assert.deepEqual(observed(b,ids[1]),[true,true]);
 b.nextTurn();const second=b.current();assert.equal(second.id,'mate');
 assert.equal(b.moveTo(second.id,second.x-1,second.z).ok,true);
 assert.deepEqual(observed(b,ids[1]),[false,false]);
 assert.deepEqual(observed(make([record(ids[1])],{roomInitiallyKnown:false}),ids[1]),[false,false]);
 const wall=make([record(ids[1])],{walls:[{x:86.5,z:9,w:1,d:6}]});
 assert.deepEqual(observed(wall,ids[1]),[false,false]);
});

test('entry observation rejects out-of-room original actor or observer instead of clamping to ARES edge',()=>{
 const edge={...hero,x:78.5,z:9.5},target={id:'edge_foe',enemy:'guard',x:97.5,z:9.5};
 const row=(source,targetPosition)=>({id:target.id,position:targetPosition,observers:[{id:edge.id,position:source}]});
 const b=(rows,rect=room.rect)=>make(rows,{rect,party:[edge],enemies:[target],walls:[],covers:[],colliders:[]});
 assert.deepEqual(observed(b([]),target.id),[false,false]);
 assert.deepEqual(observed(b([row(edge,target)]),target.id),[true,true]);
 assert.deepEqual(observed(b([row({...edge,x:-100},target)]),target.id),[false,false]);
 assert.deepEqual(observed(b([row(edge,{...target,x:180})]),target.id),[false,false]);
 // Room width shrinks by .4m while its ceil grid still has the same 20 columns.
 // 97.8 is inside the last ceil-padded cell but outside actual right boundary97.6.
 const partial={...room.rect,x:room.rect.x-.2,w:room.rect.w-.4};
 assert.deepEqual(observed(b([row(edge,target)],partial),target.id),[true,true]);
 assert.deepEqual(observed(b([row(edge,{...target,x:97.8})],partial),target.id),[false,false]);
});
test('opening sight to a hidden foe exposes it at its real queue slot with one current card; departed and still-hidden actors stay out',()=>{
 const b=make([record(ids[0]),record(ids[1])]);
 assert.ok(!battleQueueView(b,{}).some(c=>c.id===ids[2]));
 assert.equal(b.moveTo('noa',85.5,10.5).ok,true);
 b.refreshPartyVisibility();
 assert.deepEqual(observed(b,ids[2]),[true,true]);
 assert.deepEqual(observed(b,ids[3]),[false,false]);
 const live=()=>b.queue.filter(id=>{const u=b.unit(id);return u&&!u.dead&&!u.escaped&&b.visibleToParty(u);});
 assert.deepEqual(live(),['noa',ids[0],ids[2]]);
 const view=battleQueueView(b,{});
 assert.deepEqual(view.map(c=>c.id),live());
 assert.equal(view.filter(c=>c.current).length,1);
 assert.equal(view.find(c=>c.current).id,b.current().id);
 b.unit(ids[0]).dead=true;b.unit(ids[2]).escaped=true;
 const after=battleQueueView(b,{});
 assert.deepEqual(after.map(c=>c.id),['noa']);
 assert.equal(after.filter(c=>c.current).length,1);
});

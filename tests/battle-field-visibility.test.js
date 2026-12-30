import test from 'node:test';
import assert from 'node:assert/strict';
import {createBattle} from '../src/combat/core.js';
import {cellAtPoint} from '../src/combat/scene.js';
import COMBAT from '../assets/data/combat.json' with {type:'json'};
function fixture(opts={}){
 return createBattle({combat:COMBAT,rect:{x:0,z:0,w:20,d:20},rng:()=>.5,sightRange:4,party:[{id:'noa',attrs:{body:2,reflex:2,tech:2,will:2},hp:20,maxHp:20,x:.5,z:.5,initiative:100,weapons:{handR:'pulserifle'}}],enemies:[{id:'near',enemy:'guard',x:3.5,z:.5},{id:'far',enemy:'guard',x:6.5,z:.5}],...opts});
}
const sight=(b,u)=>{const c=cellAtPoint(b.grid,u.x,u.z);return b.visibilityCells().visible[c.j*b.grid.w+c.i]===1;};
test('FOG uses party visibility, caches unchanged view and updates on movement',()=>{
 const b=fixture(),a=b.visibilityCells(),near=b.unit('near'),far=b.unit('far');
 assert.equal(b.visibilityCells(),a);assert.equal(sight(b,near),true);assert.equal(sight(b,far),false);
 assert.equal(sight(b,near),b.visibleToParty(near));assert.equal(sight(b,far),b.visibleToParty(far));
 assert.ok(b.moveTo('noa',2.5,.5).ok);
 assert.notEqual(b.visibilityCells(),a);assert.equal(sight(b,far),true);
 assert.equal(b.visibilityCells().visible.length,b.grid.w*b.grid.h);
});
test('FOG honors smoke and tracked target without exposing whole hidden room',()=>{
 const b=fixture({sightRange:10,smoke:[{x:2.5,z:.5,turns:3}]}),near=b.unit('near'),far=b.unit('far');
 assert.equal(sight(b,near),b.visibleToParty(near));assert.equal(sight(b,far),b.visibleToParty(far));assert.equal(sight(b,far),false);
 const before=b.visibilityCells();
 far.statuses.push({id:'drone_tracking',turns:2,source:'noa'});
 assert.notEqual(b.visibilityCells(),before);assert.equal(sight(b,far),true);assert.equal(sight(b,near),false);
});
test('FOG no vision rules means no visual masking; walls use same LOS',()=>{
 const noFog=fixture({sightRange:0});assert.equal(noFog.visibilityCells(),null);
 const w=fixture({sightRange:10,walls:[{x:2.5,z:.5,w:1,d:1}]});
 assert.equal(sight(w,w.unit('far')),false);assert.equal(sight(w,w.unit('far')),w.visibleToParty(w.unit('far')));
});
test('roomExplored keeps known geometry after loss of LOS, default mode re-hides it',()=>{
 const build=(roomExplored)=>createBattle({combat:COMBAT,rect:{x:0,z:0,w:20,d:20},rng:()=>.5,sightRange:4,roomExplored,
  smoke:[{x:1.5,z:2.5,turns:3}],
  party:[{id:'noa',attrs:{body:2,reflex:2,tech:2,will:2},hp:20,maxHp:20,x:.5,z:.5,initiative:100,weapons:{handR:'pulserifle'}}],
  enemies:[{id:'target',enemy:'guard',x:3.5,z:2.5}]});
 const b=build(false),b2=build(true);
 const target=b.unit('target'),target2=b2.unit('target');
 const tcell=cellAtPoint(b.grid,3.5,2.5),tidx=tcell.j*b.grid.w+tcell.i;
 // До перемещения цель видна (дым не на её линии).
 assert.equal(sight(b,target),true);
 assert.ok(!b.visibilityCells().hidden.some(h=>h.i===tcell.i&&h.j===tcell.j));
 assert.equal(sight(b2,target2),true);
 assert.ok(!b2.visibilityCells().hidden.some(h=>h.i===tcell.i&&h.j===tcell.j));
 // После перемещения линия цель — сквозь дым.
 assert.ok(b.moveTo('noa',0.5,2.5).ok);
 assert.ok(b2.moveTo('noa',0.5,2.5).ok);
 assert.equal(sight(b,target),false);
 assert.equal(sight(b2,target2),false);
 // roomExplored=false: уже виденная клетка снова скрыта.
 assert.equal(b.visibilityCells().visible[tidx],0);
 assert.ok(b.visibilityCells().hidden.some(h=>h.i===tcell.i&&h.j===tcell.j));
 // roomExplored=true: известная геометрия не почернела.
 assert.equal(b2.visibilityCells().visible[tidx],0);
 assert.ok(!b2.visibilityCells().hidden.some(h=>h.i===tcell.i&&h.j===tcell.j));
});

test('combat entry preserves pre-explored room geometry without extending tactical observation',()=>{
 const b=fixture({roomExplored:true,roomInitiallyKnown:true,sightRange:4});
 const far=b.unit('far'),m=b.visibilityCells(),c=cellAtPoint(b.grid,far.x,far.z);
 assert.equal(b.visibleToParty(far),false);
 assert.equal(m.visible[c.j*b.grid.w+c.i],0);
 assert.equal(m.hidden.length,0);
 assert.ok(m.obscured.some(x=>x.i===c.i&&x.j===c.j));
 assert.equal(b.visibilityCells(),m);
});

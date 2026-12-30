import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import config from '../assets/data/config.json' with {type:'json'};
import mats from '../assets/data/materials.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import {buildGrid,findPath} from '../src/world/nav.js';
import {projectArrivalObjects} from '../src/core/arrival-world.js';
const root=new URL('../',import.meta.url);
registerHooks({resolve(s,c,next){if(s==='three')return{url:new URL('vendor/three/three.module.js',root).href,shortCircuit:true};if(s.startsWith('three/addons/'))return{url:new URL('vendor/addons/'+s.slice('three/addons/'.length),root).href,shortCircuit:true};return next(s,c);}});
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{get(_,k){if(k==='createLinearGradient'||k==='createRadialGradient')return()=>({addColorStop(){}});if(k==='measureText')return()=>({width:8});if(k==='getImageData'||k==='createImageData')return()=>({data:new Uint8ClampedArray(4)});return()=>{};}})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const THREE=await import('three'),{buildRoom}=await import('../src/world/builder.js'),{collectWalls}=await import('../src/world/index.js');
const {disposeModel}=await import('../src/world/fabrics/materials.js');
const palette={metal:mats.palette.ship,panel:mats.palette.neonDark,accent:mats.palette.amber,light:mats.palette.lampSoft,grime:mats.palette.black};
const room=arrival.rooms.find(r=>r.id==='loc_security_post'),luis=room.npcs.find(n=>n.id==='luis_costa');
const ns=readFileSync(new URL('../src/world/index.js',import.meta.url),'utf8').replaceAll('\r\n','\n'),is=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(s,name){const i=s.indexOf('function '+name+'(');assert.ok(i>=0,name);return s.slice(i,s.indexOf('\n}',i)+2);}
function fixture(released){
 const proj=projectArrivalObjects(room,{f_sq12_released:released}),objects=proj.filter(o=>['wall','terminal','door','crate'].includes(o.type));
 const b=buildRoom({...room,objects,npcs:[],enemies:[]},palette,THREE);
 const libs=proj.filter(o=>o.type==='library'&&o.solid!==false).map(o=>{const a=o.rotation||0,w=Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d=Math.abs(Math.cos(a))*o.d+Math.abs(Math.sin(a))*o.w;return{x:o.position.x,z:o.position.z,w,d};});
 const colliders=[...collectWalls(b.group,room.rect),...b.colliders,...libs];
 const nc={World:{colliders},buildGrid,findPath,NAV_CELL:config.nav.cellSize,HERO_RADIUS:config.movement.heroRadius};
 runInNewContext(['colliderRect','pushOutOfRect','pushOutOfWalls','makeNav'].map(n=>fn(ns,n)).join('\n'),nc);
 const nav=nc.makeNav(room,room.id),navWithoutGrid=nc.makeNav({rect:{}},'placeholder'),position={...room.spawn},markers=[],sounds=[];
 const ctx={World:{nav,colliders,doorList:[]},State:{player:{access:1,pos:{}}},seatSession:null,pending:'luis_costa',path:[],moveTarget:null,stepAcc:0,energyAcc:0,deniedDoor:null,deps:{player:{root:{position},ready:true,setLocomotion:s=>ctx.deps.motion=s},currentSpeed:1,moveState:'walk',facing:0},_dir:{set(){}},key:()=>false,UI:{isBlocked:()=>false},Core:{touch(){}},Codex:{enterLocation(){}},Game:{notify(){}},hideMarker(){markers.push(false);},showMarker(){markers.push(true);},Audio:{play:s=>sounds.push(s)},M:config.movement,leaveSeat(){throw Error('unreachable seated actor should not stand');}};
 const stop=is.match(/function stopMoving\(\) \{[^\n]*\}/)[0];
 runInNewContext([fn(is,'routeTo'),stop,fn(is,'segmentHitsWall'),fn(is,'inReach'),fn(is,'updateMovement')].join('\n'),ctx);
 const norm=Math.hypot(room.spawn.x-luis.x,room.spawn.z-luis.z),to={x:luis.x+(room.spawn.x-luis.x)/norm*1.9,z:luis.z+(room.spawn.z-luis.z)/norm*1.9};
 return {ctx,nav,navWithoutGrid,to,markers,sounds,dispose:()=>disposeModel(b.group)};
}
test('actual locked security glass: disconnected floor and Luis approach both reject, no-grid placeholder remains compatible',()=>{
 const f=fixture(false);try{
  assert.equal(f.nav.strictRoute(room.spawn,f.to),null);
  assert.equal(f.nav.route(room.spawn,f.to).length,0,'real disconnected grid has no fallback');
  assert.equal(f.navWithoutGrid.route(room.spawn,f.to).length,1,'legacy no-grid placeholder fallback remains');
  assert.equal(f.navWithoutGrid.route(room.spawn,f.to,{allowFallback:false}).length,0);
  assert.equal(f.nav.route(room.spawn,f.to,{allowFallback:false}).length,0);
  f.ctx.routeTo({...f.to},false);
  assert.equal(f.ctx.pending,null);assert.equal(f.ctx.path.length,0);assert.equal(f.ctx.moveTarget,null);assert.equal(f.ctx.deps.currentSpeed,0);assert.equal(f.markers.at(-1),false);
  assert.equal(f.ctx.deps.motion,'idle');
  const start={...f.ctx.deps.player.root.position};
  f.ctx.pending=null;f.ctx.routeTo({x:luis.x,z:luis.z},true);
  for(let i=0;i<400;i++)f.ctx.updateMovement(.05);
  assert.deepEqual(f.ctx.deps.player.root.position,start,'after 20s no endless wall running');
  assert.equal(f.ctx.path.length,0);assert.equal(f.ctx.deps.currentSpeed,0);assert.equal(f.ctx.deps.moveState,'idle');assert.equal(f.markers.at(-1),false);
  f.ctx.pending='luis_costa';f.ctx.seatSession={approach:room.spawn,leaving:false};f.ctx.deps.motion='sit';
  f.ctx.routeTo({...f.to},false);
  assert.equal(f.ctx.pending,null);assert.equal(f.ctx.seatSession.leaving,false);assert.equal(f.ctx.deps.motion,'sit');
 }finally{f.dispose();}
});
test('released glass: same Luis click keeps actual approach route and executes only in range with clear LOS',()=>{
 const f=fixture(true);try{
  assert.ok(f.nav.strictRoute(room.spawn,f.to));
  assert.ok(f.nav.route(room.spawn,{x:luis.x,z:luis.z}).length,'reachable floor route still available after release');
  f.ctx.routeTo({...f.to},false);
  assert.equal(f.ctx.pending,'luis_costa');assert.ok(f.ctx.path.length);
  assert.deepEqual(f.ctx.moveTarget,f.ctx.path.at(-1));
  assert.ok(Math.hypot(f.ctx.moveTarget.x-luis.x,f.ctx.moveTarget.z-luis.z)<config.movement.interactRadius);
  assert.equal(f.ctx.inReach({position:luis}),false);
  f.ctx.deps.player.root.position=f.ctx.moveTarget;
  assert.equal(f.ctx.inReach({position:luis}),true);
 }finally{f.dispose();}
});

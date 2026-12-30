import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import config from '../assets/data/config.json' with {type:'json'};
const src=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const pointer=src.slice(src.indexOf("renderer.domElement.addEventListener('pointerdown', e =>"),src.indexOf("renderer.domElement.addEventListener('pointermove', e =>"));
const touch=src.slice(src.indexOf("renderer.domElement.addEventListener('touchstart', e =>"),src.indexOf('const joyEl ='));
const two=src.slice(src.indexOf('function twoStart('),src.indexOf('function pinchZoom('));
function fixture(){
 let now=0;const handlers={},taps=[],pans=[],zooms=[],orbits=[];
 const ctx={downInfo:null,touchMove:{x:0,y:0,total:0,panning:false,two:null},renderer:{domElement:{addEventListener:(name,fn)=>handlers[name]=fn}},intApi:{npcHover:{clear(){}}},performance:{now:()=>now},battleCineActive:()=>false,handleTap:(...args)=>taps.push(args),CM:config.camera,panByPixels:(...args)=>pans.push(args),camApi:{interruptOrbit:()=>orbits.push('start')},controls:{getDistance:()=>8},camera:{zoom:1},clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),rotateAzimuth:(v)=>orbits.push(v),pinchZoom:(g,d)=>zooms.push(d)};
 runInNewContext(pointer+'\n'+two+'\n'+touch,ctx);
 const p=(x=100,y=100,extra={})=>({clientX:x,clientY:y,button:0,isPrimary:true,pointerType:'touch',shiftKey:false,pointerId:1,...extra});
 const touches=(points,type)=>({type,touches:points.map(([clientX,clientY])=>({clientX,clientY}))});
 return {handlers,taps,pans,zooms,orbits,p,touches,step(ms=20){now+=ms;},down(extra){handlers.pointerdown(p(100,100,extra));handlers.touchstart(touches([[100,100]],'touchstart'));},end(x=100,y=100){handlers.pointerup(p(x,y));handlers.touchend(touches([],'touchend'));}};
}
test('actual canvas short touch dispatches one tap, and pans at slop or out/back never dispatch tap',()=>{
 const plain=fixture();plain.down();plain.step();plain.end();assert.deepEqual(plain.taps,[[100,100,'touch']]);assert.deepEqual(plain.pans,[]);
 const slop=fixture();slop.down();slop.step();const x=100+config.camera.touchPanSlopPx;
 slop.handlers.touchmove(slop.touches([[x,100]],'touchmove'));slop.step();slop.end(x,100);
 assert.equal(slop.pans.length,1);assert.deepEqual(slop.taps,[]);
 const back=fixture();back.down();back.step();back.handlers.touchmove(back.touches([[120,100]],'touchmove'));
 back.step();back.handlers.touchmove(back.touches([[100,100]],'touchmove'));back.step();back.end();
 assert.equal(back.pans.length,2);assert.deepEqual(back.taps,[]);
});
test('cancel and mismatched pointers never dispatch stale tap; new primary touch still works',()=>{
 for(const event of ['pointercancel','touchcancel']){
  const f=fixture();f.down();f.step();
  if(event==='pointercancel')f.handlers.pointercancel(f.p());
  else f.handlers.touchcancel(f.touches([],'touchcancel'));
  f.end();assert.deepEqual(f.taps,[],event);
  f.down();f.step();f.end();assert.equal(f.taps.length,1,event);
 }
 const f=fixture();f.down();f.step();f.handlers.pointerup(f.p(100,100,{pointerId:8}));assert.deepEqual(f.taps,[]);
 f.handlers.pointercancel(f.p(100,100,{pointerId:8}));f.end();assert.equal(f.taps.length,1);
});
test('two-finger camera motion cancels tap after one finger leaves; desktop click/drag thresholds unchanged',()=>{
 const f=fixture();f.down();f.handlers.pointerdown(f.p(120,100,{isPrimary:false,pointerId:2}));
 f.handlers.touchstart(f.touches([[100,100],[120,100]],'touchstart'));
 f.handlers.touchmove(f.touches([[101,100],[130,100]],'touchmove'));
 f.handlers.touchend(f.touches([[100,100]],'touchend'));f.step();f.end();
 assert.deepEqual(f.taps,[]);assert.equal(f.zooms.length,1);assert.ok(f.orbits.length>=1);
 const mouse=fixture(),m=(x,y)=>mouse.p(x,y,{pointerType:'mouse',pointerId:9});
 mouse.handlers.pointerdown(m(100,100));mouse.step();mouse.handlers.pointerup(m(104,100));
 assert.deepEqual(mouse.taps,[[104,100,'mouse']]);
 mouse.handlers.pointerdown(m(100,100));mouse.step();mouse.handlers.pointerup(m(110,100));
 assert.equal(mouse.taps.length,1);assert.deepEqual(mouse.pans,[]);
});

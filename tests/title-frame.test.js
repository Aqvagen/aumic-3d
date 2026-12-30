import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createTitleFrameGate} from '../src/engine/title-frame.js';
import {startDust,createTitleActivity} from '../src/ui2/menu.js';

test('opaque title skips every hidden world frame then resumes normally; pause and developer capture retain render path',()=>{
 const gate=createTitleFrameGate();let draws=0,skipped=0;
 const tick=(title,grab=false)=>{const phase=gate(title,grab);if(phase==='skip'||phase==='suspend')skipped++;else draws++;return phase;};
 assert.equal(tick(true),'suspend');for(let i=1;i<120;i++)assert.equal(tick(true),'skip');
 assert.equal(draws,0);assert.equal(skipped,120);
 assert.equal(tick(false),'resume');assert.equal(tick(false),'draw');
 assert.equal(tick(true,true),'draw');assert.equal(tick(true),'suspend');assert.equal(tick(true,true),'resume');
 assert.equal(draws,4);
 // Actual engine guard must wrap all real simulation and rendering work,
 // not only a subset, while ordinary menu/pause flags retain their roles.
 const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 const frame=engine.slice(engine.indexOf('function loop(now = performance.now())'));
 const guard=frame.indexOf("if(titleFrame==='suspend'||titleFrame==='skip')");
 assert.ok(guard>frame.indexOf('requestAnimationFrame(loop)'));
 const early=frame.indexOf('return;',guard);assert.ok(early>guard);
 for(const op of ['player.update(animDt','World.update(dt','deck?.update(renderer','composer.render()','UI.tick(dt'])assert.ok(frame.indexOf(op)>early,op);
 const ui=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
 assert.ok(ui.includes('isTitleOpen() { return menuOpen; }'));assert.ok(ui.includes('menu.setActive(false)'));assert.ok(ui.includes('menu.setActive(true)'));
});

test('actual title dust and clock stop when hidden, resume exactly once, and release resize listener',t=>{
 const oldWindow=globalThis.window,oldRaf=globalThis.requestAnimationFrame,oldCancel=globalThis.cancelAnimationFrame;
 const rafs=new Map(),timers=new Map(),listeners=new Set();let serial=0,paint=0,clock=0;
 globalThis.window={innerWidth:1000,innerHeight:800,devicePixelRatio:1,addEventListener:(n,f)=>{assert.equal(n,'resize');listeners.add(f)},removeEventListener:(n,f)=>listeners.delete(f)};
 globalThis.requestAnimationFrame=fn=>{const id=++serial;rafs.set(id,fn);return id};globalThis.cancelAnimationFrame=id=>rafs.delete(id);
 t.mock.method(globalThis,'setInterval',(fn)=>{const id=++serial;timers.set(id,fn);return id;});
 t.mock.method(globalThis,'clearInterval',id=>timers.delete(id));
 t.after(()=>{globalThis.window=oldWindow;globalThis.requestAnimationFrame=oldRaf;globalThis.cancelAnimationFrame=oldCancel;});
 const ctx=new Proxy({clearRect(){paint++}}, {get:(o,k)=>o[k]??(()=>{}),set:(o,k,v)=>(o[k]=v,true)});
 const canvas={width:0,height:0,getContext:()=>ctx};
 const activity=createTitleActivity(startDust(canvas),()=>clock++);
 function frame(time){for(const [id,fn] of [...rafs]){rafs.delete(id);fn(time);}}
 try{
   assert.equal(rafs.size,0);assert.equal(timers.size,0);
   activity.setActive(true);activity.setActive(true);assert.deepEqual([rafs.size,timers.size,listeners.size,clock],[1,1,1,1]);
   for(let i=0;i<3;i++)frame(i*16);assert.equal(paint,3);
   activity.setActive(false);activity.setActive(false);assert.deepEqual([rafs.size,timers.size,listeners.size],[0,0,0]);
   for(let i=0;i<120;i++)frame(1000+i*16);assert.equal(paint,3,'no hidden canvas paints');
   activity.setActive(true);frame(4000);assert.deepEqual([rafs.size,timers.size,listeners.size,paint,clock],[1,1,1,4,2]);
   activity.destroy();assert.deepEqual([rafs.size,timers.size,listeners.size],[0,0,0]);
 }finally{activity.destroy();}
});

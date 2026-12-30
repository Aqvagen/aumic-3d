import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mountMenu,routeDemoMenuAction,demoReturnHref} from '../src/ui2/menu.js';
import {createColdTitleGate,shouldDeferInitialScene,afterColdTitlePaint,createColdTitlePresentation} from '../src/engine/cold-title.js';

function fakeMenu(onAction){
 const buttons={},doc=new EventTarget();doc.body=doc;doc.classList={contains:()=>false};
 class Element extends EventTarget{
  style={setProperty(){}};children=[];hidden=false;
  setAttribute(k,v){if(k==='data-test')buttons[v]=this;}
  appendChild(n){n.parentNode=this;this.children.push(n);return n;}
  removeChild(n){n.parentNode=null;this.children=this.children.filter(x=>x!==n);}
  getContext(){return {setTransform(){}};}
  focus(){doc.activeElement=this;}
 }
 doc.createElement=doc.createTextNode=()=>new Element();const host=new Element();
 const stub={document:doc,window:Object.assign(new EventTarget(),{innerWidth:0,innerHeight:0}),requestAnimationFrame:()=>1,cancelAnimationFrame(){}};
 const old=Object.fromEntries(Object.keys(stub).map(k=>[k,globalThis[k]]));Object.assign(globalThis,stub);
 const menu=mountMenu(host,{onAction});
 return {menu,buttons,host,close(){menu.destroy();for(const [k,v] of Object.entries(old)){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}}};
}

test('normal title defers by default; explicit fallback and direct entry query paths keep eager startup',()=>{
 assert.equal(shouldDeferInitialScene('http://127.0.0.1:8000/'),true);
 assert.equal(shouldDeferInitialScene('http://127.0.0.1:8000/?lazyTitle=1'),true);
 for(const q of [ '?play=1','?room=loc_main','?demo=1&room=loc_arena_ares','?dev=1','?editor=levels&token=placeholder','?coop=1','?grab=1','?frames=120','?open=inv','?newrender','?lazyTitle=0','?lazyTitle=1&play=1','?lazyTitle=1&room=loc_main','?lazyTitle=1&demo=1','?lazyTitle=1&dev=1','?lazyTitle=1&token=placeholder','?lazyTitle=1&lazyTitle=1','?lazyTitle=0&play=1','?demo=1&room=loc_main&play=1','?room=loc_main&demo=1&play=1&newrender','?lazyTitle=2','?lazyTitle='])assert.equal(shouldDeferInitialScene('http://127.0.0.1:8000/'+q),false,q);
 const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
 const gate=engine.indexOf('if(coldTitleStartup)await coldTitleStartup;');assert.ok(gate>0);
 for(const needle of ['new THREE.WebGLRenderer','await mountWorldNew','let player = createPlayer','startupDeck.prepareField()'])assert.ok(engine.indexOf(needle)>gate,needle);
 const ready=engine.indexOf('UI.initialSceneReady();');assert.ok(ready>engine.indexOf('UI.init(api);'));assert.ok(ready>engine.lastIndexOf('loop();'));
 const ui=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
 assert.ok(ui.includes('if(coldTitleGate?.request(action))return;'));assert.ok(/boot\.classList\.add\('done'\);\s+return coldTitleGate\.requested;/.test(ui));
 assert.ok(ui.includes('dispatch:onMenuAction'));assert.ok(ui.includes('coldTitlePresentation.start();menu.setActive(false)'));
 assert.ok(ui.includes('return afterColdTitlePaint()'));
 assert.ok(ui.includes("if(State.started)coldTitlePresentation?.beginEntry();"));
 const close=ui.indexOf('function closeMenu()');assert.ok(ui.indexOf('coldTitlePresentation?.beginEntry()',close)<ui.indexOf('menuHost.hidden = true',close));
 const render=engine.indexOf('composer.render();',engine.indexOf('function loop('));
 assert.ok(engine.indexOf('initialActorGate.afterFrame',render)>render);assert.ok(engine.indexOf('UI.initialGameFrameReady(gate.ready&&restoreGate.ready)',render)>render);
 const css=readFileSync(new URL('../src/ui2/base.css',import.meta.url),'utf8');assert.ok(css.includes('#boot.cold-loading:not(.done){opacity:1;transition:none}'));
});

test('mounted title New, Continue, Load, Settings each request exactly one engine startup before their original callback',async()=>{
 for(const [button,action] of [['start','new'],['continue','continue'],['load','load'],['settings','settings']]){
  const dispatched=[];let startup=0,settled=0,requested=false;
  const gate=createColdTitleGate({onStart:()=>startup++,onSettled:()=>settled++,dispatch:a=>dispatched.push(a)});
  gate.requested.then(()=>requested=true);
  const ui=fakeMenu(a=>{if(!gate.request(a))dispatched.push(a)});
  try{
   ui.menu.setSave('existing checkpoint');await Promise.resolve();assert.equal(requested,false);assert.equal(startup,0,'mount title without heavy scene startup');
   ui.buttons[button].dispatchEvent(new Event('click'));ui.buttons[button].dispatchEvent(new Event('click'));ui.buttons.settings.dispatchEvent(new Event('click'));
   await gate.requested;assert.equal(startup,1);assert.deepEqual(dispatched,[]);assert.equal(gate.phase,'loading');
   assert.equal(gate.complete(),true);assert.equal(settled,1);assert.deepEqual(dispatched,[action]);assert.equal(gate.complete(),false);
   ui.buttons[button].dispatchEvent(new Event('click'));assert.deepEqual(dispatched,[action,action]);assert.equal(startup,1);
  }finally{ui.close();}
 }
});

test('cancelled or failed cold action cannot replay; demo navigation bypasses campaign startup',async()=>{
 const events=[];let startup=0,settled=0,nav;
 const gate=createColdTitleGate({onStart:()=>startup++,onSettled:()=>settled++,dispatch:a=>events.push(a)});
 const ui=fakeMenu(action=>{if(gate.request(action))return;if(!routeDemoMenuAction(action,{href:'http://127.0.0.1:8000/?lazyTitle=1',startDemo:a=>events.push(a),navigate:x=>nav=x}))events.push(action);});
 try{
  ui.buttons.demo.dispatchEvent(new Event('click'));ui.buttons['demo-ares'].dispatchEvent(new Event('click'));
  const url=new URL(nav);assert.equal(url.searchParams.get('demo'),'1');assert.equal(url.searchParams.get('room'),'loc_arena_ares');assert.equal(shouldDeferInitialScene(nav),false);assert.equal(startup,0);
  ui.buttons['demo-back'].dispatchEvent(new Event('click'));ui.buttons.start.dispatchEvent(new Event('click'));await gate.requested;
  assert.equal(gate.cancel(),true);assert.equal(gate.cancel(),false);ui.buttons.load.dispatchEvent(new Event('click'));
  assert.equal(gate.complete(),true);assert.deepEqual(events,[]);assert.equal(startup,1);assert.equal(settled,1);
  ui.buttons.load.dispatchEvent(new Event('click'));assert.deepEqual(events,['load']);
 }finally{ui.close();}
 const failGate=createColdTitleGate({onStart:()=>startup++,onSettled:()=>settled++,dispatch:a=>events.push(a)});
 assert.equal(failGate.request('continue'),true);await failGate.requested;assert.equal(failGate.fail(),true);
 assert.equal(failGate.complete(),false);assert.equal(failGate.request('new'),true);assert.equal(failGate.phase,'failed');assert.deepEqual(events,['load']);assert.equal(startup,2);
});


test('deferred startup waits for an opaque loading paint (two frame opportunities), or bounded background fallback',async()=>{
 let id=0;const frames=new Map(),timers=new Map();const schedule=(map,fn)=>{map.set(++id,fn);return id;};
 const run=(map)=>{const [k,fn]=map.entries().next().value;map.delete(k);fn();};
 const deps={raf:fn=>schedule(frames,fn),cancel:n=>frames.delete(n),delay:fn=>schedule(timers,fn),clear:n=>timers.delete(n)};
 let starts=0,ready=false;
 const gate=createColdTitleGate({onStart:()=>{starts++;return afterColdTitlePaint(deps);}});
 gate.requested.then(()=>ready=true);gate.request('new');gate.request('continue');await Promise.resolve();
 assert.equal(starts,1);assert.equal(ready,false);run(frames);await Promise.resolve();assert.equal(ready,false);
 run(frames);await gate.requested;assert.equal(ready,true);assert.equal(frames.size,0);assert.equal(timers.size,0);
 const fallback=afterColdTitlePaint(deps);run(timers);await fallback;assert.equal(frames.size,0);assert.equal(timers.size,0);
});

test('initial cover stays through both real engine and hero readiness, and Continue enters without uncovering the unrendered canvas',()=>{
 const events=[];let p;
 p=createColdTitlePresentation({show:stage=>events.push(['show',stage]),hide:()=>events.push(['hide']),dispatchReady:()=>{events.push(['dispatch']);p.beginEntry();}});
 p.start();p.stage('boot.cold_world');assert.equal(p.engineReady(),false);assert.equal(p.phase,'initial');
 assert.equal(p.frameReady(true),false);assert.ok(!events.some(e=>e[0]==='hide'));
 assert.equal(p.heroReady(),true);assert.equal(p.phase,'entry');assert.equal(p.blockingEntry,true);
 assert.equal(p.beginEntry(),false);assert.equal(p.frameReady(false),false);assert.ok(!events.some(e=>e[0]==='hide'));
 assert.equal(p.frameReady(true),true);assert.equal(p.phase,'complete');assert.equal(p.blockingEntry,false);
 assert.deepEqual(events,[['show','boot.loading'],['show','boot.cold_world'],['dispatch'],['show','boot.cold_entry'],['hide']]);
 assert.equal(p.frameReady(true),false);assert.equal(p.beginEntry(),false);
});

test('New allocation, Settings/Load and cancelled action keep title until ready, then first game entry is covered separately; failed readiness never uncovers',()=>{
 const events=[];const p=createColdTitlePresentation({show:stage=>events.push(stage),hide:()=>events.push('hide'),dispatchReady:()=>events.push('dispatch')});
 p.start();assert.equal(p.heroReady(),false);assert.equal(p.engineReady(),true);assert.equal(p.phase,'ready');
 assert.deepEqual(events,['boot.loading','dispatch','hide']);
 assert.equal(p.beginEntry(),true);assert.equal(p.frameReady(false),false);assert.equal(p.fail(),true);
 assert.equal(p.frameReady(true),false);assert.equal(p.phase,'failed');assert.equal(p.blockingEntry,true);assert.equal(events.at(-1),'boot.cold_entry');
 const q=createColdTitlePresentation({show:()=>{},hide:()=>assert.fail('failed cover hidden'),dispatchReady:()=>assert.fail('failed action dispatched')});q.start();q.fail();q.heroReady();q.engineReady();assert.equal(q.phase,'failed');
});


test('ordinary title launches exact eager demo route and demo return enters default deferred title; explicit fallback preserved',()=>{
 let nav;
 assert.ok(routeDemoMenuAction('demo:loc_arena_ares',{href:'http://127.0.0.1:8000/',startDemo:()=>assert.fail('bare title does not start demo in-place'),navigate:href=>{nav=href;}}));
 const route=new URL(nav);assert.equal(route.searchParams.get('room'),'loc_arena_ares');assert.equal(route.searchParams.get('demo'),'1');assert.equal(route.searchParams.get('play'),'1');
 assert.equal(shouldDeferInitialScene(nav),false);assert.equal(shouldDeferInitialScene(demoReturnHref(nav)),true);
 assert.ok(routeDemoMenuAction('demo:loc_main',{href:'http://127.0.0.1:8000/?lazyTitle=0',navigate:href=>{nav=href;}}));
 assert.equal(shouldDeferInitialScene(nav),false);assert.equal(shouldDeferInitialScene(demoReturnHref(nav)),false);
});

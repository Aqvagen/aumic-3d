import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {bindJournalListWheel} from '../src/ui2/journal-scroll.js';
function setup(active=true){
 let enabled=active, listener, options;
 const raf=[];
 const list={scrollTop:0,scrollHeight:470,clientHeight:320,addEventListener(type,fn,opts){assert.equal(type,'wheel');listener=fn;options=opts;}};
 bindJournalListWheel(list,()=>enabled,fn=>raf.push(fn));
 const wheel=(overrides={})=>{const e={deltaX:0,deltaY:100,deltaMode:0,cancelable:true,ctrlKey:false,defaultPrevented:false,preventDefault(){this.defaultPrevented=true},...overrides};listener(e);return e;};
 return {list,wheel,options,active:v=>enabled=v,frame:()=>raf.shift()?.()};
}
test('narrow active Journal wheel owns one cancelable vertical delta, clamps and reverses',()=>{
 const x=setup();assert.equal(x.options.passive,false);
 assert.equal(x.wheel().defaultPrevented,true);assert.equal(x.list.scrollTop,100);
 x.wheel({deltaY:100});assert.equal(x.list.scrollTop,150);
 x.wheel({deltaY:-2,deltaMode:1});assert.equal(x.list.scrollTop,118);
 x.wheel({deltaY:-1,deltaMode:2});assert.equal(x.list.scrollTop,0);
});
test('Journal wheel leaves other panes, gestures, zoom, unavailable scroll native',()=>{
 const x=setup(false);assert.equal(x.wheel().defaultPrevented,false);x.active(true);
 for(const opts of [{deltaX:200},{ctrlKey:true},{deltaY:0},{deltaY:NaN},{defaultPrevented:true}]){
   const e=x.wheel(opts);assert.equal(e.defaultPrevented,!!opts.defaultPrevented);assert.equal(x.list.scrollTop,0);
 }
 x.list.scrollHeight=320;assert.equal(x.wheel().defaultPrevented,false);
});
test('noncancelable dead compositor wheel recovers only if no native movement occurred',()=>{
 const x=setup();assert.equal(x.wheel({cancelable:false,deltaY:70}).defaultPrevented,false);
 x.wheel({cancelable:false,deltaY:40});assert.equal(x.list.scrollTop,0);
 x.frame();assert.equal(x.list.scrollTop,0);x.frame();assert.equal(x.list.scrollTop,110);
 x.wheel({cancelable:false,deltaY:-50});x.list.scrollTop=95;x.frame();x.frame();assert.equal(x.list.scrollTop,95);
 x.wheel({cancelable:false,deltaY:30});x.active(false);x.frame();x.frame();assert.equal(x.list.scrollTop,95);
 x.active(true);x.wheel({cancelable:false,deltaY:25});x.list.isConnected=false;x.frame();x.frame();assert.equal(x.list.scrollTop,95);
});
test('runtime binds only actual Journal narrow list, preserving existing positions and back code',()=>{
 const source=readFileSync(new URL('../src/ui2/panels.js',import.meta.url),'utf8');
 assert.match(source,/if\(pane===journalList\)bindJournalListWheel\(list,\(\)=>narrow\(\)&&pane.dataset.page==='list'\)/);
 assert.match(source,/pane.dataset.page='list';\s*if\(list\)list.scrollTop=positions.get\(questFilter\)\|\|0/);
});

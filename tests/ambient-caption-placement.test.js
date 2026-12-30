import assert from 'node:assert/strict';
import test from 'node:test';
import {createAmbientCaptionPlacement} from '../src/engine/ambient-caption-placement.js';
import {layoutAmbientCaption} from '../src/engine/ambient-caption-layout.js';

test('actual caption placement invalidates resized minimap and room geometry without per-frame reads',()=>{
 const oldDoc=globalThis.document,oldRO=globalThis.ResizeObserver;
 const observers=[];
 class MockRO {
   constructor(callback){this.callback=callback;this.nodes=new Set();observers.push(this);}
   observe(node){this.nodes.add(node);}
   unobserve(node){this.nodes.delete(node);}
   disconnect(){this.nodes.clear();}
   fire(node){if(this.nodes.has(node))this.callback([{target:node}]);}
 }
 globalThis.ResizeObserver=MockRO;
 let labelReads=0,mapReads=0,sceneScans=0;
 const map={hidden:false,box:{left:840,top:62,width:104,height:90},
   getBoundingClientRect(){mapReads++;return this.box;}};
 const label={style:{},getBoundingClientRect(){labelReads++;return {width:150,height:40};}};
 globalThis.document={querySelector(q){return q==='#minimapWrap'?map:null;}};
 const scene={traverse(){sceneScans++;}};
 const place=createAmbientCaptionPlacement({Vector3:class {}});
 const opts={text:'Same line',scene,camera:{},worldKey:{},roomId:'loc_corridor',anchor:{x:870,y:210},w:960,h:720};
 const position=()=>[label.style.left,label.style.top];
 const expected=()=>{
   const {left,top,width,height}=map.box;
   const p=layoutAmbientCaption({viewport:{w:960,h:720},anchor:opts.anchor,size:{w:150,h:40},
     obstacles:[{x:left,y:top,w:width,h:height,weight:7}]});
   return [Math.round(p.x+p.w/2)+'px',Math.round(p.y+p.h)+'px'];
 };
 try{
   assert.equal(place(label,opts),true);assert.deepEqual(position(),expected());
   const short=position();
   for(let i=0;i<20;i++)place(label,opts);
   assert.equal(mapReads,1);assert.equal(labelReads,1);
   // Resize notification, same room/label/text/window. Old placement overlaps
   // the enlarged minimap; existing text/viewport-only cache did not update.
   map.box={...map.box,height:150};
   for(const observer of observers)observer.fire(map);
   place(label,opts);
   assert.notDeepEqual(expected(),short,'test geometry must require a different caption position');
   assert.deepEqual(position(),expected(),'minimap size change updates actual placement');
   const reads=[mapReads,labelReads];
   for(let i=0;i<20;i++)place(label,opts);
   assert.deepEqual([mapReads,labelReads],reads,'steady frames perform no DOM measurements');

   // Room change can happen before observer delivery (same size key, new world).
   map.box={...map.box,height:90};
   opts.worldKey={};
   place(label,opts);assert.deepEqual(position(),expected(),'world key refreshes rectangles synchronously');
   // Room id alone also invalidates sign scan and geometry.
   map.box={...map.box,height:150};
   opts.roomId='loc_main';
   place(label,opts);assert.deepEqual(position(),expected());
   assert.equal(sceneScans,1);
   place.dispose?.();
   assert.ok(observers.every(o=>o.nodes.size===0),'dispose disconnects observations');
 }finally{
   globalThis.document=oldDoc;globalThis.ResizeObserver=oldRO;
 }
});

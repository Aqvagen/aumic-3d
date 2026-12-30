import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverRenderer,attachQaDrawAttribution,summarizeFireDraws,qaDrawCategory} from '../tools/qa-draw-attribution.js';

const scene={uuid:'scene'},camera={uuid:'camera'};
const obj=(name,triangles=0,lines=0,points=0)=>({name,triangles,lines,points});
function fixture(){
  const render={frame:0,calls:0,triangles:0,lines:0,points:0};
  let resets=0,target=null;
  const info={autoReset:false,render,reset(){resets++;for(const key of ['calls','triangles','lines','points'])render[key]=0;}};
  const renderer={info,shadowMap:{render(run){return run();}},getRenderTarget(){return target;},
    renderBufferDirect(cam,sc,geo,mat,object,group){
      object.nested?.(this);
      render.calls++;render.triangles+=object.triangles;render.lines+=object.lines;render.points+=object.points;
      return 'original';
    }};
  const targetSet=t=>target=t;
  const draw=(object,sc=scene,cam=camera)=>renderer.renderBufferDirect(cam,sc,{}, {}, object,null);
  return {renderer,targetSet,draw,render,resets:()=>resets};
}

test('one-shot real scene callback preserves original inherited hook and arguments',async()=>{
 const renderer={id:'real'};
 const prototype={onBeforeRender(...args){this.previousArgs=args;return 7;}};
 const scene=Object.create(prototype),previous=scene.onBeforeRender;
 const promise=discoverRenderer(scene);
 assert.ok(Object.hasOwn(scene,'onBeforeRender'));
 assert.equal(scene.onBeforeRender(renderer,'scene','cam','target'),7);
 assert.equal(await promise,renderer);
 assert.deepEqual(scene.previousArgs,[renderer,'scene','cam','target']);
 assert.equal(scene.onBeforeRender,previous);assert.equal(Object.hasOwn(scene,'onBeforeRender'),false);
});

test('scene discovery timeout restores exact own method',async()=>{
 const original=()=>{};
 const scene={onBeforeRender:original};
 await assert.rejects(discoverRenderer(scene,{timeoutMs:100}),/timed out/);
 assert.equal(scene.onBeforeRender,original);
});

test('complete explicit reset-delimited frame preserves autoReset, shadow scope, pass identities and primitive types',()=>{
 const f=fixture(),r=f.renderer;
 const originals=[r.info.reset,r.shadowMap.render,r.renderBufferDirect];
 const qa=attachQaDrawAttribution(r);
 try{
   f.draw(obj('ignore before first reset',9));
   r.info.reset();
   f.targetSet({texture:{uuid:'composer-target'}});
   assert.equal(f.draw(obj('battle:fx:fire',30)),'original');
   f.draw(obj('battle:fire',0,72));
   f.draw(obj('battle:burst:grenade_thermal',2));
   f.draw(obj('wall',250));
   r.shadowMap.render(()=>f.draw(obj('wall',250),null,{uuid:'shadow-camera'}));
   f.targetSet(null);
   f.draw(obj('fullscreen',2),{uuid:'screen'},{uuid:'post-cam'});
   assert.equal(qa.snapshot().frames.length,0);
   r.info.reset();
   const frame=qa.snapshot().frames[0];
   assert.ok(frame.complete);assert.deepEqual(frame.unattributed,{calls:0,triangles:0,lines:0,points:0});
   assert.equal(frame.total.calls,6);
   assert.equal(frame.total.triangles,534);
   assert.equal(frame.total.lines,72);
   const check=summarizeFireDraws(frame,{instances:5});
   assert.ok(check.ok);
   assert.equal(check.color.triangles,30);
   assert.equal(check.contour.lines,72);
   assert.equal(check.bursts.triangles,2);
   assert.equal(check.shadow.calls,0);
   assert.deepEqual(check.colorPasses.map(({pass,targetId,cameraId,sceneId})=>({pass,targetId,cameraId,sceneId})),
     [{pass:'render-target',targetId:'composer-target',cameraId:'camera',sceneId:'scene'}]);
   assert.equal(frame.buckets.find(b=>b.pass==='shadow').cameraId,'shadow-camera');
 }finally{qa.detach();}
 assert.equal(r.info.autoReset,false);assert.deepEqual([r.info.reset,r.shadowMap.render,r.renderBufferDirect],originals);
 assert.equal(f.resets(),2);
 assert.ok(qa.snapshot().restoration.every(x=>x.restored));
});

test('nested renderBufferDirect is not double counted',()=>{
 const f=fixture(),r=f.renderer,qa=attachQaDrawAttribution(r);
 try{
   r.info.reset();
   f.draw({...obj('outer',12),nested:()=>f.draw(obj('battle:fx:fire',30),scene,{uuid:'nested-cam'})});
   r.info.reset();
   const frame=qa.snapshot().frames[0];
   assert.ok(frame.complete);
   assert.equal(frame.total.triangles,42);
   assert.equal(frame.buckets.find(b=>b.category==='other').triangles,12);
   assert.equal(frame.buckets.find(b=>b.category==='fire').triangles,30);
   assert.equal(frame.drawWrappers,2);
 }finally{qa.detach();}
});

test('renderer submissions outside wrapper stay explicitly unattributed',()=>{
 const f=fixture(),r=f.renderer,qa=attachQaDrawAttribution(r);
 try{
   r.info.reset();f.draw(obj('battle:fx:fire',30));f.render.calls++;f.render.triangles+=99;
   r.info.reset();
   const frame=qa.snapshot().frames[0];
   assert.equal(frame.complete,false);
   assert.deepEqual(frame.unattributed,{calls:1,triangles:99,lines:0,points:0});
   assert.equal(summarizeFireDraws(frame,{instances:5}).ok,false);
 }finally{qa.detach();}
});

test('separate reflection/camera fire submissions and shadow fire invalidate one-pass assumption',()=>{
 const f=fixture(),r=f.renderer,qa=attachQaDrawAttribution(r);
 try{
   r.info.reset();f.draw(obj('battle:fx:fire',30));
   f.targetSet({uuid:'reflection'});f.draw(obj('battle:fx:fire',30),scene,{uuid:'mirror'});
   r.shadowMap.render(()=>f.draw(obj('battle:fx:fire',30),null,{uuid:'shadow'}));
   r.info.reset();
   const summary=summarizeFireDraws(qa.snapshot().frames[0],{instances:5});
   assert.ok(summary.complete);assert.ok(summary.singleBatchPerBucket);
   assert.equal(summary.color.calls,2);assert.equal(summary.extraColorSubmissions,1);
   assert.equal(summary.shadow.calls,1);assert.equal(summary.ok,false);
 }finally{qa.detach();}
});

test('frame budget detaches automatically and bounded overflow does not certify classification',()=>{
 const f=fixture(),r=f.renderer,original=r.renderBufferDirect;
 const qa=attachQaDrawAttribution(r,{maxFrames:1,maxBuckets:4});
 r.info.reset();for(let i=0;i<8;i++)f.draw(obj('battle:fx:fire',6),scene,{uuid:'cam'+i});
 r.info.reset();
 const snapshot=qa.snapshot();
 assert.equal(snapshot.active,false);assert.equal(snapshot.reason,'frame budget reached');assert.equal(r.renderBufferDirect,original);
 assert.ok(snapshot.restoration.every(x=>x.restored));
 assert.equal(snapshot.frames[0].buckets.length,4);assert.ok(snapshot.frames[0].overflow);
 assert.equal(snapshot.frames[0].total.calls,8);assert.ok(snapshot.frames[0].complete);
 assert.equal(summarizeFireDraws(snapshot.frames[0],{instances:1}).ok,false);
});

test('shadow exceptions preserve original failure and clear scope',()=>{
 const f=fixture(),r=f.renderer,qa=attachQaDrawAttribution(r);
 try{
   r.info.reset();assert.throws(()=>r.shadowMap.render(()=>{throw Error('boom')}),/boom/);
   f.draw(obj('battle:fx:fire',6));r.info.reset();
   assert.equal(qa.snapshot().frames[0].buckets[0].pass,'default-framebuffer');
 }finally{qa.detach();}
});

test('reject unknown reset semantics and duplicate attachment; do not mutate renderer',()=>{
 const f=fixture(),r=f.renderer,original=r.renderBufferDirect;
 r.info.autoReset=true;assert.throws(()=>attachQaDrawAttribution(r),/explicit frame info.reset/);
 assert.equal(r.renderBufferDirect,original);assert.equal(r.info.autoReset,true);
 r.info.autoReset=false;
 const qa=attachQaDrawAttribution(r);
 assert.throws(()=>attachQaDrawAttribution(r),/already has draw attribution/);
 qa.detach();assert.equal(r.renderBufferDirect,original);
 assert.equal(qaDrawCategory({name:'other.contour'}),'other');
});

test('time budget restores methods even if no new frames',async()=>{
 const f=fixture(),r=f.renderer,original=r.renderBufferDirect;
 const qa=attachQaDrawAttribution(r,{timeoutMs:100});
 await new Promise(resolve=>setTimeout(resolve,160));
 assert.equal(qa.snapshot().reason,'time budget reached');
 assert.equal(r.renderBufferDirect,original);
});


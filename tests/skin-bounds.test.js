import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {registerHooks} from 'node:module';
import {cloneSkinned} from '../src/world/skinned.js';
import * as THREE from '../vendor/three/three.module.js';

const hooks=registerHooks({resolve(spec,context,next){
 return spec==='three'?{url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true}:next(spec,context);
}});
const {computeSkinnedBounds,deferSkinSphere}=await import('../src/world/skin-bounds.js');
hooks.deregister();

function fixture(n=64,{interleaved=false,morph=null,detached=false,normalized=false}={}){
 const g=new THREE.BufferGeometry(),p=new Float32Array(n*3),ids=new Uint16Array(n*4),w=normalized?new Uint8Array(n*4):new Float32Array(n*4);
 const bones=Array.from({length:41},(_,i)=>{const b=new THREE.Bone();b.name=i===0?'hips':'bone'+i;b.position.set(i*.021,Math.sin(i)*.27,Math.cos(i)*.17);return b});
 for(let i=0;i<n;i++){
  p.set([Math.sin(i*.031)*.62,Math.cos(i*.07)*.9,Math.sin(i*.013)*.5],i*3);
  ids.set([i%41,(i+7)%41,(i+13)%41,(i+19)%41],i*4);
  w.set(normalized?(i%5===0?[90,75,90,0]:[90,70,50,45]):(i%5===0?[.4,.31,.29,0]:[.25,.33,.21,.21]),i*4);
 }
 const attr=(arr,size,norm=false)=>interleaved?new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(arr,size),size,0,norm):new THREE.BufferAttribute(arr,size,norm);
 g.setAttribute('position',attr(p,3));g.setAttribute('skinIndex',attr(ids,4));g.setAttribute('skinWeight',attr(w,4,normalized));
 if(morph){
  // GLTFLoader materializes sparse accessors into a normal BufferAttribute:
  // untouched entries stay zero (relative) or base values (absolute).
  const m=morph==='relative'?new Float32Array(p.length):p.slice();
  for(let i=0;i<n;i+=3)m[i*3+1]+=.08;
  g.morphAttributes.position=[attr(m,3)];g.morphTargetsRelative=morph==='relative';
 }
 const mesh=new THREE.SkinnedMesh(g,new THREE.MeshBasicMaterial());for(const b of bones)mesh.add(b);
 mesh.position.set(.13,.21,-.18);mesh.rotation.set(.21,.4,-.17);mesh.scale.set(1.15,.92,1.08);mesh.updateMatrixWorld(true);
 mesh.bind(new THREE.Skeleton(bones));mesh.bindMode=detached?'detached':'attached';
 if(morph)mesh.morphTargetInfluences[0]=.61;
 const pose=k=>{for(let i=0;i<bones.length;i++){const b=bones[i];b.rotation.set(i*.02+k*.1,-i*.03+k*.05,Math.sin(i+k)*.22);b.position.y=Math.sin(i+k)*.27;b.scale.set(1+i*.001,1-k*.05,1.02)}mesh.updateMatrixWorld(true)};
 return {mesh,bones,pose};
}
const boxArray=mesh=>[...mesh.boundingBox.min.toArray(),...mesh.boundingBox.max.toArray()];

test('cached matrices are exactly native bounds for every tested pose, normalized and interleaved weights, sparse materialized morphs and bind modes',()=>{
 for(const opts of [{},{interleaved:true,normalized:true},{morph:'relative',normalized:true,detached:true},{morph:'absolute',interleaved:true,detached:true}]){
  const {mesh,pose}=fixture(127,opts);
  for(const k of [0,1,2,4]){
   pose(k);mesh.computeBoundingBox();const expected=boxArray(mesh);
   const box=mesh.boundingBox;computeSkinnedBounds(mesh);assert.equal(mesh.boundingBox,box);assert.deepEqual(boxArray(mesh),expected,JSON.stringify({opts,k}));
  }
 }
});

test('custom mesh vertex and bbox overrides retain the native method',()=>{
 const {mesh}=fixture();let called=0;
 const old=mesh.getVertexPosition;mesh.getVertexPosition=function(...args){called++;return old.apply(this,args)};
 computeSkinnedBounds(mesh);assert.equal(called,64);
 let bboxCalls=0;const original=mesh.computeBoundingBox;mesh.computeBoundingBox=function(){bboxCalls++;return original.call(this)};
 computeSkinnedBounds(mesh);assert.equal(bboxCalls,1);
});

test('first sort/raycast sphere uses the actual first pose and then returns to native r160',()=>{
 for(const opts of [{},{morph:'relative',normalized:true},{morph:'absolute',interleaved:true,detached:true}]){
  const {mesh,pose}=fixture(97,opts);
  const native=mesh.computeBoundingSphere;
  deferSkinSphere(mesh);
  assert.equal(mesh.boundingSphere,null);
  pose(3);
  mesh.computeBoundingSphere();
  const actual=mesh.boundingSphere.clone();
  assert.equal(mesh.computeBoundingSphere,native);
  mesh.computeBoundingSphere();
  assert.deepEqual(actual,mesh.boundingSphere);
  const known=mesh.boundingSphere;
  deferSkinSphere(mesh);
  assert.equal(mesh.boundingSphere,known);assert.equal(mesh.computeBoundingSphere,native);
 }
 const {mesh}=fixture();
 deferSkinSphere(mesh);
 let calls=0;
 const vertex=mesh.getVertexPosition;
 mesh.getVertexPosition=function(...args){calls++;return vertex.apply(this,args)};
 mesh.computeBoundingSphere();
 assert.equal(calls,64);
});

test('a 32000 vertex one-pose bound uses at most 41 bone matrix multiplications, not one per influence',()=>{
 const {mesh,pose}=fixture(32000);pose(1);
 const orig=THREE.Matrix4.prototype.multiplyMatrices;let count=0;
 THREE.Matrix4.prototype.multiplyMatrices=function(a,b){count++;return orig.call(this,a,b)};
 try{
  mesh.computeBoundingBox();const expected=boxArray(mesh),nativeCount=count;
  count=0;computeSkinnedBounds(mesh);assert.deepEqual(boxArray(mesh),expected);
  assert.equal(count,41);assert.equal(nativeCount,121600);
  console.log('bone matrix products per pose: native',nativeCount,'cached',count);
  count=0;mesh.computeBoundingSphere();const reference=mesh.boundingSphere.clone(),originalCount=count;
  mesh.boundingSphere=null;count=0;deferSkinSphere(mesh);mesh.computeBoundingSphere();
  assert.deepEqual(mesh.boundingSphere,reference);
  assert.equal(count,41);assert.equal(originalCount,121600);
  console.log('first sort sphere products: native',originalCount,'prepared',count);
 }finally{THREE.Matrix4.prototype.multiplyMatrices=orig}
});

test('actual character groundClips and Horizon walk floor samples preserve every grounded key and restored mesh pose exactly',()=>{
 const source=readFileSync(new URL('../src/world/player.js',import.meta.url),'utf8');
 const start=source.indexOf('function stabilizeHorizonGaitFloor('),end=source.indexOf('// The new guard preview',start);
 const actual=source.slice(start,end);
 assert.ok(actual.includes('computeSkinnedBounds'));
 function run(bounds,staged=false){
  const {mesh,bones}=fixture(128);const root={up:1,upScale:1};
  const clip=new THREE.AnimationClip('walk',.9,[new THREE.VectorKeyframeTrack('hips.position',[0,.3,.6,.9],[0,0,0,0,.05,0,0,-.2,0,0,0,0]),new THREE.QuaternionKeyframeTrack('hips.quaternion',[0,.3,.9],[0,0,0,1,0,.2,0,.979795897,0,0,0,1])]);
  const before=bones[0].position.toArray();
  const ctx={THREE,FLOOR_Y:.01,computeSkinnedBounds:bounds,clamp:THREE.MathUtils.clamp,hipsPosTrack:clip=>clip.tracks[0]};
  ctx.cloneSkinned=cloneSkinned;
  runInNewContext(actual,ctx);
  const tpl={model:mesh,profile:{}};
  if(staged){
   const steps=ctx.deferredGuardFloor(tpl,clip,root);
   assert.equal(steps.next().done,false);
   assert.deepEqual(bones[0].position.toArray(),before);
   const restored=boxArray(mesh);
   for(const _ of steps)assert.deepEqual(boxArray(mesh),restored);
  }else ctx.groundClips(tpl,[{clip}],root,true);
  assert.deepEqual(bones[0].position.toArray(),before);
  return {keys:Array.from(clip.tracks[0].values),box:boxArray(mesh)};
 }
 assert.deepEqual(run(computeSkinnedBounds),run(mesh=>mesh.computeBoundingBox()));
 assert.deepEqual(run(computeSkinnedBounds,true),run(computeSkinnedBounds));
});

// Real Aegis skeleton and actual embedded/shared animation accessor test.
// Proxy mesh excludes textures/rendering; uses the in-game createPlayer path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {openSync,readSync,closeSync} from 'node:fs';
import {header} from '../tools/rig-structure-audit.mjs';
registerHooks({resolve(s,c,n){if(s==='three')return {url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true};if(s.startsWith('three/addons/'))return {url:new URL('../vendor/addons/'+s.slice(13),import.meta.url).href,shortCircuit:true};return n(s,c)}});
const THREE=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createPlayer}=await import('../src/world/player.js');
const {PREVIOUS_AEGIS_GUARD,CHARACTERS}=await import('../src/data.js');
function rig(doc,proxy=false){
 const bones=new Set(doc.skins?.flatMap(s=>s.joints)||[]);
 const nodes=doc.nodes.map((n,i)=>{
    const o=bones.has(i)?new THREE.Bone():new THREE.Object3D();
    o.name=THREE.PropertyBinding.sanitizeNodeName(n.name||'');
    if(n.matrix)o.matrix.fromArray(n.matrix).decompose(o.position,o.quaternion,o.scale);
    else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}
    return o;
 });
 doc.nodes.forEach((n,i)=>(n.children||[]).forEach(j=>nodes[i].add(nodes[j])));
 const g=new THREE.Group();doc.scenes[doc.scene??0].nodes.forEach(i=>g.add(nodes[i]));
 if(proxy){const m=new THREE.Mesh(new THREE.BoxGeometry(1,1.8,1),new THREE.MeshBasicMaterial());m.position.y=.9;g.add(m);}
 return g;
}
function clips(file,doc,names){
 const fd=openSync(file,'r');try{
 const h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
 function values(i){
   const a=doc.accessors[i],b=doc.bufferViews[a.bufferView],n={SCALAR:1,VEC3:3,VEC4:4}[a.type];
   assert.equal(a.componentType,5126);assert(!a.sparse&&(!b.byteStride||b.byteStride===n*4));
   const raw=Buffer.alloc(a.count*n*4);assert.equal(readSync(fd,raw,0,raw.length,bin+(b.byteOffset||0)+(a.byteOffset||0)),raw.length);
   return Float32Array.from({length:a.count*n},(_,j)=>raw.readFloatLE(j*4));
 }
 return doc.animations.filter(a=>names.includes(a.name)).map(a=>new THREE.AnimationClip(a.name,-1,a.channels.map(c=>{
   const s=a.samplers[c.sampler],p={rotation:'quaternion',translation:'position',scale:'scale'}[c.target.path],C=p==='quaternion'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
   return new C(THREE.PropertyBinding.sanitizeNodeName(doc.nodes[c.target.node].name)+'.'+p,values(s.input),values(s.output),s.interpolation==='STEP'?THREE.InterpolateDiscrete:THREE.InterpolateLinear);
 })));
 }finally{closeSync(fd);}
}
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{
 get:(o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):o[k]??(()=>{}),
 set:(o,k,v)=>(o[k]=v,true)
})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};

test('Original Aegis fallback runtime preserves and plays real shared sitIn/sit/sitOut and standing talk',async t=>{
 const file=PREVIOUS_AEGIS_GUARD.model.url,lib='./assets/models/GG_CLIPS_ONLY.glb';
 const targetDoc=header(file),sourceDoc=header(lib);
 const target=rig(targetDoc,true),source=rig(sourceDoc);
 const own=clips(file,targetDoc,[...new Set(Object.values(PREVIOUS_AEGIS_GUARD.anims).map(a=>a.split('#')[1]))]);
 const shared=clips(lib,sourceDoc,[...new Set([...Object.values(CHARACTERS.mira.anims).map(a=>a.split('#')[1]),'peace_sit_in','peace_sit_idle','peace_sit_out','peace_talk_stand','peace_typing','peace_type_to_sit','peace_sit_to_type','peace_sit_talk'])]);
 t.mock.method(GLTFLoader.prototype,'loadAsync',async p=>{
  if(p===file)return {scene:target,animations:own};
  if(p===lib)return {scene:source,animations:shared};
  throw Error('Unexpected asset '+p);
 });
 // Keep actual motion mapping and peaceful flag from attachCharacter.
 // No weapon asset load is needed to verify character pose preparation.
 const def={...PREVIOUS_AEGIS_GUARD,weapon:null,peacefulAnimations:true};
 const c=await new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
 try{
  assert.equal(c.kind,'fbx');assert(c.mixer);
  for(const name of ['sitIn','sit','sitOut','talkStand'])assert(c.impl.hasMotion(name),name+' real action exists');
  assert(!c.impl.hasMotion('unknown_guard_action'),'no simulated fallback accepted');
  c.setLocomotion('sit');assert.equal(c.motionState,'sitIn');
  for(let i=0;i<150&&c.motionState!=='sit';i++)c.update(.05);
  assert.equal(c.motionState,'sit');assert(c.mixer._actions.some(a=>a.isRunning()&&a.getClip().name==='peace_sit_idle'));
  c.update(.15);c.model.updateWorldMatrix(true,true);
  const bones=new Map();c.model.traverse(n=>{if(n.isBone)bones.set(n.name.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,''),n);});
  const pos=k=>bones.get(k).getWorldPosition(new THREE.Vector3());
  for(const side of ['left','right']){
   const S=pos(side+'arm'),E=pos(side+'forearm'),W=pos(side+'hand'),H=pos(side+'upleg'),K=pos(side+'leg');
   const len=S.distanceTo(E)+E.distanceTo(W),lap=H.clone().lerp(K,.21);
   console.log('Aegis seat',side,'wrist below shoulder',S.y-W.y,'wrist above proximal thigh',W.y-lap.y,'arm length',len,'lap distance',W.distanceTo(lap));
   assert(S.y-W.y>.35*len,'wrist not lifted above lap');
   assert(W.distanceTo(lap)<.65*len,'wrist within reachable vicinity of its own lap');
  }
  c.setLocomotion('idle');assert.equal(c.motionState,'sitOut');
  for(let i=0;i<150&&c.motionState!=='idle';i++)c.update(.05);
  assert.equal(c.motionState,'idle');
  assert(c.act('talkStand')>0);assert(c.mixer._actions.some(a=>a.isRunning()&&a.getClip().name==='peace_talk_stand'));
 }finally{c.dispose();}
});

test('Mira resumes typing through the real sitToType clip after a short interrupted conversation',async t=>{
 const def={...CHARACTERS.mira,weapon:null,peacefulAnimations:true};
 const file=def.model.url,lib=def.clipLibrary,targetDoc=header(file),sourceDoc=header(lib);
 const target=rig(targetDoc,true),source=rig(sourceDoc);
 const names=[...new Set([...Object.values(def.anims).map(a=>a.split('#')[1]),'peace_sit_in','peace_sit_idle','peace_sit_out','peace_typing','peace_type_to_sit','peace_sit_to_type','peace_sit_talk'])];
 const shared=clips(lib,sourceDoc,names);
 t.mock.method(GLTFLoader.prototype,'loadAsync',async p=>{
  if(p===file)return {scene:target,animations:[]};
  if(p===lib)return {scene:source,animations:shared};
  throw Error('Unexpected asset '+p);
 });
 const c=await new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
 const stepUntilEnd=current=>{for(let i=0;i<300&&c.motionState===current;i++)c.update(.025);assert.notEqual(c.motionState,current);};
 try{
  assert.equal(c.kind,'fbx');
  for(const name of ['sitIn','sit','sitOut','typing','sitToType','typeToSit','sitTalk'])assert(c.impl.hasMotion(name),name+' real action exists');
  c.setLocomotion('typing');assert.equal(c.motionState,'sitIn');stepUntilEnd('sitIn');assert.equal(c.motionState,'sitToType');stepUntilEnd('sitToType');assert.equal(c.motionState,'typing');
  c.setLocomotion('sit');assert.equal(c.motionState,'typeToSit');c.update(.15);
  // A player can close a quick dialogue before the return-to-lap motion ends.
  c.setLocomotion('typing');assert.equal(c.motionState,'typeToSit','current transition must finish');
  stepUntilEnd('typeToSit');assert.equal(c.motionState,'sitToType','resume must start from the authored sitting pose, not jump directly to typing');
  stepUntilEnd('sitToType');assert.equal(c.motionState,'typing');
 }finally{c.dispose();}
});
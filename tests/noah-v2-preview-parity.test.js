// Real GLB hierarchy/accessor sample; no model binary mesh/texture decode or renderer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openSync,readSync,closeSync} from 'node:fs';
import {header} from '../tools/rig-structure-audit.mjs';
const THREE=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createFittedClipAdapter}=await import('../tools/avatar-fitted-clip-preview.mjs');
const {createRuntimePosePreview,runtimePoseModels}=await import('../tools/avatar-runtime-pose-preview.mjs');
const {createPlayer,inspectCharacterRig,compareCharacterRigs,sharedHumanoidPoseMode,embeddedHumanoidPoseMode}=await import('../src/world/player.js');
const {CHARACTERS,PREVIOUS_NOA_V2}=await import('../src/data.js');
const {NOAH_INDUSTRIAL_V2_RUNTIME}=await import('../src/world/npc-run-motion.js');
const sourceFile='./assets/models/GG_CLIPS_ONLY.glb';
const v1='./assets/models/characters/noah_cloud_candidate/noah_rig_v1.glb';
const v2='./assets/models/characters/noah_cloud_candidate/noah_rig_v2.glb';
const norm=n=>String(n).toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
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
const sourceDoc=header(sourceFile),oneDoc=header(v1),twoDoc=header(v2);
const raw=clips(sourceFile,sourceDoc,['idle_anim2','walk','run_anim2','aim','cover','cover_idle','crouch','hit_anim2','hit','fire_crouch_good','peace_talk_stand','peace_terminal_code','peace_typing']);
test('Noah real rest headers agree with shared rig; posed joints are not rest',()=>{
 const source=rig(sourceDoc),one=rig(oneDoc),two=rig(twoDoc);
 const s=inspectCharacterRig(source),a=inspectCharacterRig(one),b=inspectCharacterRig(two);
 assert.equal(s.joints.size,41);assert.equal(a.joints.size,41);assert.equal(b.joints.size,41);
 assert.deepEqual(compareCharacterRigs(s,a),{compatible:true,errors:[]});assert.deepEqual(compareCharacterRigs(s,b),{compatible:true,errors:[]});
 const fit=createFittedClipAdapter(source,two),walk=fit(raw.find(c=>c.name==='walk'));
 const mixer=new THREE.AnimationMixer(two);mixer.clipAction(walk).play();mixer.setTime(walk.duration*.43);
 const posed=compareCharacterRigs(s,b);assert.equal(posed.compatible,false);assert(posed.errors.filter(e=>e.startsWith('axis:')).length>20);
 mixer.stopAllAction();assert.equal(compareCharacterRigs(s,b).compatible,true);
 console.log('V1/V2 actual rest axis errors 0; posed live profile errors',posed.errors.length);
});
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{
 get:(o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):o[k]??(()=>{}),
 set:(o,k,v)=>(o[k]=v,true)
})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
test('Noah V2 runtime-policy viewer rotations match actual game createPlayer at rest',async t=>{
 const source=rig(sourceDoc),target=rig(twoDoc,true),previewTarget=rig(twoDoc);
 const preview=createRuntimePosePreview({modelUrl:v2,targetRoot:previewTarget,ownClips:[],sharedRoot:source,sharedClips:raw});
 assert.equal(PREVIOUS_NOA_V2.model.url,v2);assert.equal(PREVIOUS_NOA_V2.clipLibrary,sourceFile);
 const def={...PREVIOUS_NOA_V2,weapon:null,anims:Object.fromEntries(['idle','walk','run','aim','cover','crouch','hit','hitCrouch'].map(k=>[k,PREVIOUS_NOA_V2.anims[k]]))};
 t.mock.method(GLTFLoader.prototype,'loadAsync',async p=>{
   if(p===sourceFile)return {scene:source,animations:raw};
   if(p===v2)return {scene:target,animations:[]};
   throw Error('Unexpected asset '+p);
 });
 const ctl=await new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
 try{
  assert.equal(ctl.kind,'fbx');assert(ctl.mixer);
  ctl.setLocomotion('walk');ctl.setLocomotion('run');ctl.setCombat(true);ctl.setLocomotion('cover');ctl.setLocomotion('idle');ctl.act('typing');
  const sampled=['idle_anim2','walk','run_anim2','cover','peace_typing'];
  let rotationError=0,rootDeltaError=0,tracks=0;
  for(const name of sampled){
   const chosen=ctl.mixer._actions.find(a=>a.getClip().name===name);
   assert(chosen,name);const game=chosen.getClip(),view=preview.prepareRaw(raw.find(c=>c.name===name),sourceFile);
   assert.equal(game.tracks.length,42);assert.equal(view.tracks.length,42);
   for(const gt of game.tracks){
    const vt=view.tracks.find(x=>norm(x.name)===norm(gt.name));
    assert(vt,gt.name);assert.deepEqual(gt.times,vt.times,'Viewer and runtime must use identical keyframe timelines');
    if(gt.name.endsWith('.quaternion')){
      tracks++;
      for(let i=0;i<gt.values.length;i++)rotationError=Math.max(rotationError,Math.abs(gt.values[i]-vt.values[i]));
    }else{
      // Runtime additionally grounds each clip; compare relative hip motion only.
      for(let i=0;i<gt.values.length;i++)rootDeltaError=Math.max(rootDeltaError,Math.abs((gt.values[i]-gt.values[i%3])-(vt.values[i]-vt.values[i%3])));
    }
   }
  }
  assert(rotationError<1e-5);assert(rootDeltaError<.001);
  ctl.update(2);ctl.setCombat(true);
  assert.equal(preview.reactionEntries.length,2);
  for(const base of ['crouch','cover']){
   ctl.setLocomotion(base);ctl.update(.01);
   ctl.act('hitCrouch',{seconds:.6});
   const game=ctl.mixer._actions.find(a=>a.getClip().name==='noah_v2_brief_'+base+'_hit')?.getClip();
   const entry=preview.reactionEntries.find(e=>e.reactionBase===base);
   assert(game&&entry,base);
   const view=preview.prepare(entry);
   assert.equal(view.name,game.name);assert.equal(view.duration,game.duration);
   assert.equal(view,preview.prepareRaw(entry,sourceFile));
   assert.equal(view.tracks.length,game.tracks.length);
   for(const gt of game.tracks){
    const vt=view.tracks.find(x=>norm(x.name)===norm(gt.name));assert(vt,gt.name);
    assert.deepEqual(gt.times,vt.times);
    if(gt.name.endsWith('.quaternion'))assert.deepEqual(gt.values,vt.values,gt.name);
   }
   ctl.update(.61);
  }
  const standing=preview.prepareRaw(raw.find(c=>c.name==='hit'),sourceFile);
  assert.equal(standing.name,'hit','authored standing reaction still accessible');
  console.log('Runtime-policy viewer/game quaternion max component error',rotationError,'relative hips max error',rootDeltaError,'rotation tracks',tracks);
 }finally{ctl.dispose();}
});


test('The runtime viewer list covers every registered GLB and preserves contact and unproven embedded motion',()=>{
 const list=runtimePoseModels();assert.equal(list.length,16);assert(list.some(x=>x.url===NOAH_INDUSTRIAL_V2_RUNTIME));assert(!list.some(x=>x.url===v2));for(const id of ['arrival_queue_marek','emil_sato'])assert(list.some(x=>x.ids.includes(id)&&x.url===CHARACTERS[id].model.url));
 assert(!list.some(x=>x.url===v1||x.url.includes('ancient')));
 const source=rig(sourceDoc),sharedProfile=inspectCharacterRig(source);
 const miraUrl='./assets/models/characters/mira_cloud_candidate/mira_rig_v2.glb',mira=rig(header(miraUrl));
 const m=createRuntimePosePreview({modelUrl:miraUrl,targetRoot:mira,ownClips:[],sharedRoot:source,sharedClips:raw});
 const typing=m.entries.find(e=>e.action==='typing'),terminal=m.entries.find(e=>e.action==='terminalCode'),talk=m.entries.find(e=>e.action==='talkStand');
 assert.equal(typing.raw.name,'peace_typing');assert.equal(terminal.raw.name,'peace_terminal_code');
 assert.equal(m.modeFor(typing),null);assert.equal(m.modeFor(terminal),null);
 assert.equal(m.modeFor(talk),sharedHumanoidPoseMode(miraUrl,sourceFile,'talkStand',sharedProfile,inspectCharacterRig(mira)));
 for(const e of [typing,terminal]){
  const prior=createFittedClipAdapter(source,mira)(e.raw),view=m.prepare(e);
  assert.deepEqual(view.tracks.map(t=>Array.from(t.values)),prior.tracks.map(t=>Array.from(t.values)),'contact calibrated clip retains previous fitted behavior');
 }
 const embeddedUrls=['./assets/models/characters/uni7/uni7.glb','./assets/models/characters/aegis_nova/aegis_nova.glb'];
 const ref={file:sourceFile,profile:sharedProfile,clips:new Map(raw.map(c=>[c.name,c]))};
 let adjusted=0,unchanged=0;
 for(const url of embeddedUrls){
   const doc=header(url),target=rig(doc),own=clips(url,doc,['idle_anim2','idle','walk','run_anim2','run','aim','cover']);
   const p=createRuntimePosePreview({modelUrl:url,targetRoot:target,ownClips:own,sharedRoot:source,sharedClips:raw});
   for(const entry of p.entries.filter(e=>e.file===url&&['idle','walk','run','aim','cover'].includes(e.action))){
     const expected=embeddedHumanoidPoseMode(url,entry.action,entry.raw,ref,inspectCharacterRig(target));
     assert.equal(p.modeFor(entry),expected);
     if(expected){const fixed=p.prepare(entry);assert.notEqual(fixed,entry.raw);assert.equal(fixed.duration,entry.raw.duration);adjusted++;}
     else {assert.equal(p.prepare(entry),entry.raw,'unproven or unique embedded animation not touched');unchanged++;}
   }
 }
 assert(adjusted>0&&unchanged>0);console.log('Registered model URLs',list.length,'sampled proven embedded adjusted',adjusted,'native/unproven retained',unchanged);
});


test('Independent Noah Industrial candidate uses the same action/pose policy without game registration',()=>{
 const file='./tools/qa-models/noah_industrial_two_view_20261227/noah_industrial_rig_v1.glb';
 const doc=header(file),target=rig(doc),source=rig(sourceDoc),p=inspectCharacterRig(target),s=inspectCharacterRig(source);
 assert.equal(doc.skins[0].joints.length,41);assert.equal(doc.animations?.length||0,0);
 assert.equal(doc.accessors[doc.meshes[0].primitives[0].indices].count/3,80000);
 assert.deepEqual(compareCharacterRigs(s,p),{compatible:true,errors:[]});
 assert(!runtimePoseModels().some(x=>x.url===file));assert.equal(CHARACTERS.noa.model.url,NOAH_INDUSTRIAL_V2_RUNTIME);
 const preview=createRuntimePosePreview({modelUrl:file,targetRoot:target,ownClips:[],sharedRoot:source,sharedClips:raw,previewBaseModelUrl:v2});
 assert.equal(preview.reactionEntries.length,0,'unregistered industrial candidate does not inherit V2-only derived reactions');
 assert.equal(preview.prepare(preview.entries.find(e=>e.action==='hitCrouch')).name,'hit');
 const rest=new Map([...p.joints].map(([k,b])=>[k,b.position.clone()]));
 for(const [action,mode] of [['idle','arms'],['walk','arms'],['run','arms'],['cover','full'],['crouch','full'],['hit','full'],['fireCrouch','full'],['typing',null],['terminalCode',null]]){
  const entry=preview.entries.find(e=>e.action===action);assert(entry,action);
  assert.equal(preview.modeFor(entry),mode,action);
  const clip=preview.prepare(entry);assert.equal(clip.tracks.length,42);
  const mixer=new THREE.AnimationMixer(target),a=mixer.clipAction(clip);a.play();mixer.setTime(clip.duration*.43);target.updateMatrixWorld(true);
  for(const [k,b] of p.joints){assert(b.getWorldPosition(new THREE.Vector3()).toArray().every(Number.isFinite));if(k!=='hips')assert(b.position.distanceTo(rest.get(k))<1e-5,k);}
  mixer.stopAllAction();mixer.uncacheRoot(target);
 }
 console.log('Noah Industrial: 41 joints, 80k tris, nine actual preview actions with verified shared pose modes and fixed bone lengths; no registry change.');
});

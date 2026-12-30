// Header and real animation accessor regression, no texture/mesh decoding or renderer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,openSync,readSync,closeSync,statSync} from 'node:fs';
import {header} from '../tools/rig-structure-audit.mjs';
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{
 get:(o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):o[k]??(()=>{}),
 set:(o,k,v)=>(o[k]=v,true)
})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const THREE=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {CHARACTERS}=await import('../src/data.js');
const {createPlayer,inspectCharacterRig,copiedHumanoidMotion,embeddedHumanoidPoseMode}=await import('../src/world/player.js');
const {hasNpcStride}=await import('../src/world/npc-run-motion.js');
const {createRuntimePosePreview}=await import('../tools/avatar-runtime-pose-preview.mjs');
const old='assets/models/characters/helios_technician/helios_me.glb',url='./assets/models/characters/helios_technician/helios_v4.glb';
const expected=['helios_me','helios_mix'];
function rig(doc){
 const joints=new Set(doc.skins?.[0]?.joints||[]);
 const nodes=doc.nodes.map((n,i)=>{
  const o=joints.has(i)?new THREE.Bone():new THREE.Object3D();
  o.name=THREE.PropertyBinding.sanitizeNodeName(n.name||'');
  if(n.translation)o.position.fromArray(n.translation);
  if(n.rotation)o.quaternion.fromArray(n.rotation);
  if(n.scale)o.scale.fromArray(n.scale);
  return o;
 });
 doc.nodes.forEach((n,i)=>(n.children||[]).forEach(j=>nodes[i].add(nodes[j])));
 const g=new THREE.Group();
 doc.scenes[doc.scene??0].nodes.forEach(i=>g.add(nodes[i]));
 // Only a proxy mesh gives prepareTemplate/groundClips a finite test bound.
 if(doc.skins?.length){const proxy=new THREE.Mesh(new THREE.BoxGeometry(1,1.8,1),new THREE.MeshStandardMaterial());proxy.position.y=.9;g.add(proxy);}
 return g;
}
function realClips(doc,names,file=url){
 const fd=openSync(file,'r');try{
  const h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
  const values=i=>{
   const a=doc.accessors[i],b=doc.bufferViews[a.bufferView],n={SCALAR:1,VEC3:3,VEC4:4}[a.type];
   assert.equal(a.componentType,5126);assert(!a.sparse&&(!b.byteStride||b.byteStride===n*4));
   const x=Buffer.alloc(a.count*n*4);assert.equal(readSync(fd,x,0,x.length,bin+(b.byteOffset||0)+(a.byteOffset||0)),x.length);
   return Float32Array.from({length:a.count*n},(_,j)=>x.readFloatLE(j*4));
  };
  return doc.animations.filter(a=>names.has(a.name)).map(a=>new THREE.AnimationClip(a.name,-1,a.channels.map(c=>{
   const s=a.samplers[c.sampler],path=c.target.path,prop={rotation:'quaternion',translation:'position',scale:'scale'}[path],C=path==='rotation'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
   return new C(THREE.PropertyBinding.sanitizeNodeName(doc.nodes[c.target.node].name)+'.'+prop,values(s.input),values(s.output),s.interpolation==='STEP'?THREE.InterpolateDiscrete:THREE.InterpolateLinear);
  })));
 }finally{closeSync(fd);}
}
test('Helios V4 native game registry, PBR, independent IDs and arena references',()=>{
 const doc=header(url),v1=header(old),candidate=header('tools/qa-models/helios_v4_candidate.glb');
 assert.deepEqual(doc,candidate);assert.equal(statSync(url).size,44733720);assert.equal(statSync(old).size,44959920);
 assert.equal(doc.skins[0].joints.length,41);assert.equal(doc.images.length,3);
 assert.deepEqual(doc.materials[0],v1.materials[0]);assert(doc.materials[0].normalTexture&&doc.materials[0].pbrMetallicRoughness.metallicRoughnessTexture);
 const names=new Set(doc.animations.map(a=>a.name));
 for(const id of expected){
   const def=CHARACTERS[id];assert.equal(def.id,id);assert.equal(def.model.url,url);assert.equal(def.anims.run,url+'#run_anim2');
   assert(!def.clipLibrary);for(const spec of Object.values(def.anims)){const [file,name]=spec.split('#');assert.equal(file,url);assert(names.has(name),name);}
 }
 const room=JSON.parse(readFileSync('assets/data/world/arrival.json','utf8'));
 const instances=room.rooms.flatMap(r=>r.enemies||[]).filter(x=>expected.includes(x.enemy));
 assert.equal(instances.length,3);assert(instances.every(e=>e.model===url.slice(2)));
});
test('Helios V4 actual createPlayer native full stride, composed rifle pose and socket, own fitted root',async t=>{
 const doc=header(url),names=new Set([...Object.values(CHARACTERS.helios_me.anims).map(s=>s.split('#')[1]),'rifle_walk','rifle_run','walk']);
 const clips=realClips(doc,names);
 assert.equal(clips.length,names.size);
 const native=clips.find(c=>c.name==='run_anim2');assert(hasNpcStride(native));assert(Math.abs(native.duration-.70833333)<1e-5);
 const legs=native.tracks.filter(t=>/[LR](eft|ight)Leg.quaternion$/.test(t.name));assert.equal(legs.length,2);assert(legs.every(x=>x.times.length===18));
 const target=rig(doc),profile=inspectCharacterRig(target);assert.deepEqual(profile.errors,[]);
 // The runtime loads the shared library solely as a provenance reference for
 // copied embedded poses. Use actual bounded GG animation accessors so this
 // check exercises the successful comparison, not the unavailable fallback.
 const referenceUrl='./assets/models/GG_CLIPS_ONLY.glb',referenceDoc=header(referenceUrl),referenceClips=realClips(referenceDoc,names,referenceUrl);
 const referenceRun=referenceClips.find(c=>c.name==='run_anim2');
 assert.ok(referenceRun);assert.equal(copiedHumanoidMotion(native,referenceRun),true,'exact reconstructed V4 run has proven shared quaternion provenance');
 const referenceRig=rig(referenceDoc),requested=[];
 const reference={file:referenceUrl,profile:inspectCharacterRig(referenceRig),clips:new Map(referenceClips.map(c=>[c.name,c]))};
 const runPolicy=embeddedHumanoidPoseMode(url,'run',native,reference,profile);
 assert.equal(runPolicy,'arms','proven copied nominal run receives only an arms correction');
 console.log('Helios V4 run exact comparison policy',runPolicy??'retain-native');
 const preview=createRuntimePosePreview({modelUrl:url,targetRoot:rig(doc),ownClips:clips,sharedRoot:referenceRig,sharedClips:referenceClips});
 const standRun=preview.entries.find(e=>e.id==='helios_me'&&e.action==='run');assert.ok(standRun);assert.equal(standRun.file,url);assert.equal(standRun.raw,native);assert.equal(preview.modeFor(standRun),runPolicy);
 const view=preview.prepare(standRun);
 t.mock.method(GLTFLoader.prototype,'loadAsync',async p=>{
  requested.push(p);
  if(p===url)return {scene:target,animations:clips};
  if(p===referenceUrl)return {scene:referenceRig,animations:referenceClips};
  if(/assets\/models\/weapons\//.test(p)){const scene=new THREE.Group();scene.add(new THREE.Mesh(new THREE.BoxGeometry(.3,.1,.1),new THREE.MeshStandardMaterial()));return {scene,animations:[]};}
  throw Error('Unexpected external asset '+p);
 });
 for(const id of expected){
  const def={...CHARACTERS[id],npcCombatMotion:true};
  const ctl=await new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
  try{
   assert.equal(ctl.kind,'fbx');assert(ctl.mixer);
   ctl.setLocomotion('run');ctl.update(.30,{speed:2});assert(Math.abs(ctl.impl.clipDuration-native.duration)<1e-6);
   // Both logical actions share the authored name run_anim2. The NPC full
   // stride alias retains native rotations; nominal run may fit copied arms.
   // Mixer action order changes when switching; match by actual tracks instead.
   const runs=ctl.mixer._actions.filter(a=>a.getClip().name==='run_anim2').map(a=>a.getClip());
   assert.equal(runs.length,2);
   const closeRot=(a,b)=>a.tracks.filter(t=>t.name.endsWith('.quaternion')).every(gt=>{
    const vt=b.tracks.find(t=>t.name===gt.name);return vt&&gt.times.length===vt.times.length&&gt.values.length===vt.values.length&&gt.times.every((v,i)=>Math.abs(v-vt.times[i])<1e-7)&&gt.values.every((v,i)=>Math.abs(v-vt.values[i])<1e-5);
   });
   const prepared=runs.find(c=>closeRot(c,native)),nominal=runs.find(c=>closeRot(c,view));
   assert.ok(prepared&&nominal&&prepared!==nominal,'native implicit stride and nominal stand correction both exist');
   const activeFull=ctl.mixer._actions.find(a=>a.getClip()===prepared);
   assert.ok(activeFull.isRunning()&&activeFull.getEffectiveWeight()>.99,'unarmed NPC actively selects the full native stride');
   assert.ok(ctl.mixer._actions.find(a=>a.getClip()===nominal).getEffectiveWeight()<.01||!ctl.mixer._actions.find(a=>a.getClip()===nominal).isRunning(),'nominal preview is not mistakenly the active NPC alias');
   assert.equal(prepared.tracks.length,42);assert.equal(nominal.tracks.length,42);
   for(const src of native.tracks.filter(t=>t.name.endsWith('.quaternion'))){
    const p=prepared.tracks.find(t=>t.name===src.name);assert.ok(p,src.name);assert.deepEqual(p.times,src.times);assert.deepEqual(p.values,src.values,'native full stride rotation '+src.name);
    if(!/^mixamorig(left|right)(shoulder|arm|forearm|hand)/i.test(src.name)){const q=nominal.tracks.find(t=>t.name===src.name);assert.deepEqual(q.times,src.times);assert.deepEqual(q.values,src.values,'nominal preserves native non-arm '+src.name);}
   }
   const hip=prepared.tracks.find(t=>t.name.endsWith('Hips.position'));
   const p=inspectCharacterRig(ctl.model),hips=p.joints.get('hips'),up=new THREE.Vector3(0,1,0).applyQuaternion(p.frame.clone().invert());
   const first=new THREE.Vector3().fromArray(hip.values),nativeHip=native.tracks.find(t=>t.name===hip.name),nativeFirst=new THREE.Vector3().fromArray(nativeHip.values);
   assert.deepEqual(hip.times,nativeHip.times);
   for(let i=0;i<hip.values.length;i+=3){
    const delta=new THREE.Vector3().fromArray(hip.values,i).sub(first);
    const planar=delta.clone().addScaledVector(up,-delta.dot(up));assert(planar.length()<1e-3,'game removes horizontal root travel');
    const nativeDelta=new THREE.Vector3().fromArray(nativeHip.values,i).sub(nativeFirst);
    assert(Math.abs(delta.dot(up)-nativeDelta.dot(up))<1e-3,'native vertical root trajectory retained');
   }
   const leftRest=profile.joints.get('lefthand').position;
   assert(p.joints.get('lefthand').position.distanceTo(leftRest)<1e-5);
   ctl.setEquipment('pulserifle',null,'handR');ctl.setCombat(true);ctl.setLocomotion('run');ctl.update(.30,{speed:2});
   const mixed=ctl.mixer._actions.find(a=>a.getClip().name==='npc_rifle_full_stride');
   assert(mixed&&Math.abs(mixed.getClip().duration-native.duration)<1e-6);
   assert.ok(mixed.isRunning()&&mixed.getEffectiveWeight()>.99,'armed NPC actually selects the composed full-stride action');
   assert(hasNpcStride(mixed.getClip()));
   const aim=clips.find(c=>c.name==='aim');
   ctl.setLocomotion('walk');ctl.setLocomotion('idle');ctl.update(.30,{speed:0});
   const activeAim=ctl.mixer._actions.find(a=>a.getClip().name==='aim');assert.ok(activeAim&&activeAim.isRunning()&&activeAim.getEffectiveWeight()>.99);
   const preparedAim=activeAim.getClip();
   assert.equal(preparedAim.duration,aim.duration);
   const standAim=preview.entries.find(e=>e.id==='helios_me'&&e.action==='aim');assert.ok(standAim&&standAim.file===url);assert.ok(closeRot(preparedAim,preview.prepare(standAim)),'runtime aim rotation matches stand reference policy');
   for(const n of ['LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand']){
    const a=preparedAim.tracks.find(t=>t.name.endsWith(n+'.quaternion')),b=mixed.getClip().tracks.find(t=>t.name.endsWith(n+'.quaternion'));
    assert.deepEqual(Array.from(b.values.slice(0,4)),Array.from(a.values.slice(0,4)));
   }
   for(const src of prepared.tracks.filter(t=>/^(mixamorig)(hips|(left|right)(upleg|leg|foot|toe))/i.test(t.name))){
    const track=mixed.getClip().tracks.find(t=>t.name===src.name);assert.ok(track);assert.deepEqual(track.values,src.values,'native stride lower chain '+src.name);
   }
   const hand=inspectCharacterRig(ctl.model).joints.get('righthand');
   assert(hand.children.some(n=>n.name.startsWith('socket:')),'actual right hand receives weapon socket');
   ctl.setLocomotion('walk');assert.equal(ctl.impl.clipDuration,clips.find(c=>c.name==='rifle_walk').duration);
   ctl.setLocomotion('idle');assert.equal(ctl.impl.clipDuration,aim.duration);
   ctl.act('fire');assert.equal(ctl.motionState,'fire');assert.equal(ctl.impl.clipDuration,clips.find(c=>c.name==='fire').duration);
   const death=ctl.act('death');assert(death>0);
  }finally{ctl.dispose();}
 }
 assert(requested.includes(url));assert(!requested.includes('./'+old));
 assert.equal(requested.filter(p=>p===referenceUrl).length,1,'shared library is one cached comparison reference, not a native animation replacement');
});

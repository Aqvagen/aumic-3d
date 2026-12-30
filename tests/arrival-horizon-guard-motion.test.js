// Exact Horizon guard runtime/viewer parity with real GLB vertex weights, no GPU or image decoding.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openSync,readSync,closeSync,readFileSync} from 'node:fs';
import {header} from '../tools/rig-structure-audit.mjs';
const T=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {CHARACTERS,PREVIOUS_AEGIS_GUARD,CONFIG}=await import('../src/data.js');
const {createPlayer,inspectCharacterRig,compareCharacterRigs,sharedHumanoidPoseMode}=await import('../src/world/player.js');
const {createRuntimePosePreview}=await import('../tools/avatar-runtime-pose-preview.mjs');
const {AEGIS_HORIZON_GUARD_RUNTIME,AEGIS_HORIZON_GUARD_CANDIDATE,isVerifiedHorizonGuardUrl}=await import('../src/world/npc-run-motion.js');
const library='./assets/models/GG_CLIPS_ONLY.glb',newDoc=header(AEGIS_HORIZON_GUARD_RUNTIME),sourceDoc=header(library);
const PEACE=JSON.parse(readFileSync('assets/data/peaceful-animations.json','utf8'));
function reader(file,d){
 const fd=openSync(file,'r'),h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
 function arr(i){const a=d.accessors[i],b=d.bufferViews[a.bufferView],n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type],size={5126:4,5123:2,5125:4,5121:1}[a.componentType];assert(n&&size&&!a.sparse);const stride=b.byteStride||n*size,raw=Buffer.alloc((a.count-1)*stride+n*size);assert.equal(readSync(fd,raw,0,raw.length,bin+(b.byteOffset||0)+(a.byteOffset||0)),raw.length);
 const normal=a.normalized&&(a.componentType===5121?255:a.componentType===5123?65535:1)||1;return Float32Array.from({length:a.count*n},(_,j)=>{const p=Math.floor(j/n)*stride+(j%n)*size;return (a.componentType===5126?raw.readFloatLE(p):a.componentType===5123?raw.readUInt16LE(p):a.componentType===5125?raw.readUInt32LE(p):raw.readUInt8(p))/normal;});}
 return {arr,close:()=>closeSync(fd)};
}
const R=reader(AEGIS_HORIZON_GUARD_RUNTIME,newDoc),p=newDoc.meshes[0].primitives[0],skin=newDoc.skins[0],attrs=p.attributes;
const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(R.arr(attrs.POSITION),3));geometry.setAttribute('normal',new T.Float32BufferAttribute(R.arr(attrs.NORMAL),3));
geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(Uint16Array.from(R.arr(attrs.JOINTS_0)),4));geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(R.arr(attrs.WEIGHTS_0),4));const inverses=R.arr(skin.inverseBindMatrices);R.close();
function rig(doc,mesh=false){
 const boneIds=new Set(doc.skins?.flatMap(s=>s.joints)||[]),nodes=doc.nodes.map((n,i)=>{const o=boneIds.has(i)?new T.Bone():mesh&&n.mesh!==undefined?new T.SkinnedMesh(geometry,new T.MeshBasicMaterial()):new T.Object3D();o.name=T.PropertyBinding.sanitizeNodeName(n.name||'');if(n.matrix)o.matrix.fromArray(n.matrix).decompose(o.position,o.quaternion,o.scale);else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}return o;});
 doc.nodes.forEach((n,i)=>(n.children||[]).forEach(j=>nodes[i].add(nodes[j])));const g=new T.Group();doc.scenes[doc.scene??0].nodes.forEach(i=>g.add(nodes[i]));g.updateMatrixWorld(true);
 if(mesh){const m=nodes.find(o=>o.isSkinnedMesh);m.bind(new T.Skeleton(skin.joints.map(i=>nodes[i]),skin.joints.map((_,i)=>new T.Matrix4().fromArray(inverses,i*16))),m.matrixWorld);g.updateMatrixWorld(true);}
 return g;
}
const sourceR=reader(library,sourceDoc),clips=sourceDoc.animations.map(a=>new T.AnimationClip(a.name,-1,a.channels.map(c=>{const s=a.samplers[c.sampler],p={rotation:'quaternion',translation:'position',scale:'scale'}[c.target.path],C=p==='quaternion'?T.QuaternionKeyframeTrack:T.VectorKeyframeTrack;return new C(T.PropertyBinding.sanitizeNodeName(sourceDoc.nodes[c.target.node].name)+'.'+p,sourceR.arr(s.input),sourceR.arr(s.output),s.interpolation==='STEP'?T.InterpolateDiscrete:T.InterpolateLinear)})));sourceR.close();
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{get:(o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):o[k]??(()=>{}),set:(o,k,v)=>(o[k]=v,true)})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const norm=n=>n.toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
test('Horizon is a separate officer definition; ordinary guards and Grace retain Nova',()=>{
 const officer=CHARACTERS.guard_officer;
 assert.equal(officer.id,'guard_officer');assert.equal(officer.name,'Офицер охраны');
 assert.equal(officer.model.url,AEGIS_HORIZON_GUARD_RUNTIME);assert.equal(officer.model.height,PREVIOUS_AEGIS_GUARD.model.height);
 assert.equal(CHARACTERS.guard,PREVIOUS_AEGIS_GUARD);
 for(const old of [CHARACTERS.guard,CHARACTERS.arrival_patrol_b,CHARACTERS.grace])assert.equal(old.model.url,PREVIOUS_AEGIS_GUARD.model.url);
 assert.deepEqual(CHARACTERS.arrival_patrol_b.anims,PREVIOUS_AEGIS_GUARD.anims);
 for(const key of ['weapon','tint','kind','role'])assert.equal(officer[key],PREVIOUS_AEGIS_GUARD[key]);
 assert.deepEqual(Object.keys(officer.anims),Object.keys(PREVIOUS_AEGIS_GUARD.anims));
 for(const [k,s] of Object.entries(officer.anims))assert.equal(s,library+'#'+PREVIOUS_AEGIS_GUARD.anims[k].split('#')[1]);
 const roster=JSON.parse(readFileSync('assets/data/npcs.json','utf8'));
 const labels=JSON.parse(readFileSync('assets/data/lang/ru/characters.json','utf8'));
 assert.equal(roster.guard_officer.model,officer.model.url.slice(2));
 assert.equal(labels[roster.guard_officer.name],officer.name);
 for(const k of ['idle','walk','run','stop'])assert.equal(roster.guard_officer.anims[k],officer.anims[k].slice(2));
 
 const source=inspectCharacterRig(rig(sourceDoc)),target=inspectCharacterRig(rig(newDoc));
 assert.deepEqual(target.errors,[]);assert.equal(target.joints.size,41);assert.equal(compareCharacterRigs(source,target).compatible,false);
 for(const a of ['idle','walk','run','rifleRun','rifleWalk','sit','sitIn','sitOut','hit','death','cover'])assert.equal(sharedHumanoidPoseMode(AEGIS_HORIZON_GUARD_RUNTIME,library,a,source,target),'full');
 assert(isVerifiedHorizonGuardUrl(AEGIS_HORIZON_GUARD_CANDIDATE));assert(!isVerifiedHorizonGuardUrl(PREVIOUS_AEGIS_GUARD.model.url));
});
test('Horizon exact real rig and all 46 mapped game actions load through createPlayer, viewer matches',async ctx=>{
 const source=rig(sourceDoc),target=rig(newDoc,true),stand=rig(newDoc,true);
 const preview=createRuntimePosePreview({modelUrl:AEGIS_HORIZON_GUARD_RUNTIME,targetRoot:stand,ownClips:[],sharedRoot:source,sharedClips:clips});
 ctx.mock.method(GLTFLoader.prototype,'loadAsync',async file=>{
   if(file===library)return {scene:source,animations:clips};
   if(file===AEGIS_HORIZON_GUARD_RUNTIME)return {scene:target,animations:[]};
   throw Error('unexpected model '+file);
 });
 const def={...CHARACTERS.guard_officer,weapon:null,peacefulAnimations:true};
 const ctl=await new Promise(resolve=>{const c=createPlayer({def,marks:false,onReady:()=>resolve(c)});});
 try{
  assert.equal(ctl.kind,'fbx');assert(ctl.model&&ctl.mixer);const b=inspectCharacterRig(ctl.model);assert.equal(b.joints.size,41);
  const aliases={...CONFIG.characterMotion.clips,...Object.fromEntries(Object.entries(def.anims).map(([k,v])=>[k,v.split('#')[1]])),...PEACE.clips};
  const missing=Object.keys(aliases).filter(a=>!ctl.impl.hasMotion(a));assert.deepEqual(missing,[]);assert.equal(Object.keys(aliases).length,46);
  assert.equal(preview.entries.length,46);
  let err=0,delta=0,tracks=0;
  for(const e of preview.entries){assert.equal(preview.modeFor(e),'full',e.action);const view=preview.prepare(e);const game=ctl.mixer._actions.find(a=>a.getClip().name===e.clipName)?.getClip();assert(game,e.action);assert.equal(game.tracks.length,42);assert.equal(view.tracks.length,42);
   for(const gt of game.tracks){const vt=view.tracks.find(x=>norm(x.name)===norm(gt.name));assert(vt,gt.name);assert.deepEqual(gt.times,vt.times);
    for(let i=0;i<gt.values.length;i++){if(gt.name.endsWith('.quaternion'))err=Math.max(err,Math.abs(gt.values[i]-vt.values[i]));else delta=Math.max(delta,Math.abs((gt.values[i]-gt.values[i%3])-(vt.values[i]-vt.values[i%3])));}
    tracks++;
   }
  }
  assert(err<.006,'runtime/stand rotation delta '+err);assert(delta<.015,'runtime/stand relative grounded root delta '+delta);
  // Check actual skinned ground and foot trajectories for the unchanged authored gait.
  const gait={};
  for(const name of ['walk','run','rifleWalk','rifleRun']){
   const e=preview.entries.find(x=>x.action===name),clip=preview.prepare(e);
   const profile=inspectCharacterRig(stand),mixer=new T.AnimationMixer(stand),act=mixer.clipAction(clip).setLoop(T.LoopOnce,1);
   act.clampWhenFinished=true;act.play();
   const ground=[],stride=[[],[]],knees=[[],[]];
   for(const q of [0,.125,.25,.375,.5,.625,.75,.875,1]){
    mixer.setTime(Math.min(clip.duration-1e-5,clip.duration*q));stand.updateMatrixWorld(true);
    stand.traverse(o=>{if(o.isSkinnedMesh)o.computeBoundingBox();});
    ground.push(new T.Box3().setFromObject(stand).min.y);
    for(const [i,side] of ['left','right'].entries()){
      const p=k=>profile.joints.get(side+k).getWorldPosition(new T.Vector3()),ankle=p('foot'),knee=p('leg'),hip=p('upleg');
      stride[i].push(ankle.z);knees[i].push(hip.sub(knee).angleTo(ankle.clone().sub(knee))*180/Math.PI);
    }
   }
   mixer.stopAllAction();mixer.uncacheRoot(stand);stand.updateMatrixWorld(true);
   const spread=a=>Math.max(...a)-Math.min(...a);
   gait[name]={meshFloor:[Math.min(...ground),Math.max(...ground)],footStride:stride.map(spread),kneeExcursion:knees.map(spread)};
   assert(stride.every(s=>spread(s)>.25),name+' actual full foot stride');
   assert(knees.every(s=>spread(s)>12),name+' actual knee bend');
   assert(Math.min(...ground)>-.012,name+' no gross boot penetration '+Math.min(...ground));
  }
  console.log('Horizon gait actual mesh + floor',JSON.stringify(gait));
  ctl.setLocomotion('sit');assert.equal(ctl.motionState,'sitIn');for(let i=0;i<150&&ctl.motionState!=='sit';i++)ctl.update(.05);assert.equal(ctl.motionState,'sit');ctl.update(.15);ctl.model.updateMatrixWorld(true);
  for(const side of ['left','right']){
   const at=k=>b.joints.get(side+k).getWorldPosition(new T.Vector3()),S=at('arm'),E=at('forearm'),W=at('hand'),H=at('upleg'),K=at('leg'),lap=H.clone().lerp(K,.21),len=S.distanceTo(E)+E.distanceTo(W);
   assert(S.y-W.y>.35*len,'seat hands below shoulder');assert(W.distanceTo(lap)<.75*len,'seat hands near same-side lap');
   console.log(side,'lap wrist delta',S.y-W.y,'lap distance',W.distanceTo(lap));
  }
  ctl.setLocomotion('idle');for(let i=0;i<150&&ctl.motionState!=='idle';i++)ctl.update(.05);assert.equal(ctl.motionState,'idle');
  assert(ctl.act('talkStand')>0);console.log('46 mapped actions; 81 shared sources; compare track count',tracks,'rotation max component',err,'relative root max',delta);
 }finally{ctl.dispose();}
});

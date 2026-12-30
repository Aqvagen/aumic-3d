import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {registerHooks} from 'node:module';
registerHooks({resolve(spec,ctx,next){
 const p=spec==='three'?'vendor/three/three.module.js':spec.startsWith('three/addons/')?'vendor/addons/'+spec.slice(13):null;
 return p?{url:new URL('../'+p,import.meta.url).href,shortCircuit:true}:next(spec,ctx);
}});
const THREE=await import('three');
const {inspectCharacterRig,compareCharacterRigs,sharedHumanoidPoseMode,retargetSharedPoseClip,copiedHumanoidMotion,embeddedHumanoidPoseMode,briefNoahCrouchBase,createBriefNoahCrouchReaction,createPlayer}=await import('../src/world/player.js');
const {CHARACTERS,LOOKS,LEGACY_NOA_COPY,PREVIOUS_NOA_V2}=await import('../src/data.js');
const {default:PEACEFUL}=await import('../assets/data/peaceful-animations.json',{with:{type:'json'}});
// Actual GLB joint TRS and selected animation accessor bytes only. No mesh,
// texture decode, GPU or heavy skin bounding computation.
function rig(path){
 const fd=fs.openSync(new URL('../'+path,import.meta.url),'r'),h=Buffer.alloc(20);
 fs.readSync(fd,h,0,20,0);const n=h.readUInt32LE(12),b=Buffer.alloc(n);
 fs.readSync(fd,b,0,n,20);const j=JSON.parse(b),base=28+n;
 const parts=j.nodes.map(x=>{
   const a=new THREE.Object3D();a.name=x.name?.replaceAll(':','')||'';
   if(x.translation)a.position.fromArray(x.translation);if(x.rotation)a.quaternion.fromArray(x.rotation);if(x.scale)a.scale.fromArray(x.scale);
   if(x.matrix){a.matrix.fromArray(x.matrix);a.matrix.decompose(a.position,a.quaternion,a.scale);}return a;
 });
 j.nodes.forEach((x,i)=>x.children?.forEach(k=>parts[i].add(parts[k])));
 const group=new THREE.Group();j.scenes[j.scene??0].nodes.forEach(i=>group.add(parts[i]));
 const profile=inspectCharacterRig(group);
 function read(i){const a=j.accessors[i],v=j.bufferViews[a.bufferView],width={SCALAR:1,VEC3:3,VEC4:4}[a.type];
   assert.equal(a.componentType,5126);assert.ok(width);assert.ok(!v.byteStride||v.byteStride===width*4);
   const data=Buffer.alloc(width*4*a.count);fs.readSync(fd,data,0,data.length,base+(v.byteOffset||0)+(a.byteOffset||0));
   return new Float32Array(data.buffer,data.byteOffset,data.length/4);
 }
 function clip(name){const a=j.animations.find(x=>x.name===name),tracks=[];assert.ok(a,name);
   for(const ch of a.channels){const {path,node}=ch.target;if(path!=='rotation'&&path!=='translation')continue;
     const s=a.samplers[ch.sampler],p=parts[node].name;assert.ok(['LINEAR','STEP'].includes(s.interpolation||'LINEAR'));const mode=s.interpolation==='STEP'?THREE.InterpolateDiscrete:THREE.InterpolateLinear;
     tracks.push(path==='rotation'?new THREE.QuaternionKeyframeTrack(p+'.quaternion',read(s.input),read(s.output),mode):new THREE.VectorKeyframeTrack(p+'.position',read(s.input),read(s.output),mode));
   }return new THREE.AnimationClip(name,-1,tracks);
 }
 return {group,profile,clip,close:()=>fs.closeSync(fd)};
}
function sample(r,clip){
 // Compare arm pose relative to shoulder and arm span; independent of pelvis
 // height, grounding, body size or camera. Every sample uses the real mixer.
 const anim=clip.clone();anim.tracks=anim.tracks.filter(t=>t.name.endsWith('.quaternion'));
 const m=new THREE.AnimationMixer(r.group),a=m.clipAction(anim);a.setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();
 const rows=[];for(const f of [0,.25,.5,.75,.95]){
   m.setTime(anim.duration*f);r.group.updateMatrixWorld(true);
   const pos=k=>r.profile.joints.get(k).getWorldPosition(new THREE.Vector3());
   for(const side of ['left','right']){const shoulder=pos(side+'arm'),elbow=pos(side+'forearm'),hand=pos(side+'hand');
     const len=shoulder.distanceTo(elbow)+elbow.distanceTo(hand);
     rows.push(hand.sub(shoulder).divideScalar(len));
   }
 }m.stopAllAction();m.uncacheRoot(r.group);return rows;
}
const maxError=(a,b)=>Math.max(...a.map((v,i)=>v.distanceTo(b[i])));
test('Noah V2 previous reference retains strict pose baseline; active Industrial has four verified raw pose checks',()=>{
 for(const def of [PREVIOUS_NOA_V2,CHARACTERS.noa]){
 const previous=def===PREVIOUS_NOA_V2,old=rig(LEGACY_NOA_COPY.model.url),library=rig(def.clipLibrary),v2=rig(def.model.url);
 try{
   assert.equal(compareCharacterRigs(library.profile,v2.profile).compatible,true,'old quaternion test misses refitted bone segment offsets');
   const tpl={profile:v2.profile,nodes:new Map([...v2.profile.joints].map(([k,b])=>[k,b.name]))};
   for(const name of ['cover','crouch','hit','hitCrouch','fireCrouch']){
    const [file,clipName]=def.anims[name].split('#'),oldName=LEGACY_NOA_COPY.anims[name].split('#')[1];
    assert.equal(clipName,oldName);
    assert.equal(sharedHumanoidPoseMode(def.model.url,file,name,library.profile,v2.profile),'full');
    const refSource=old,refClipName=oldName;
    const ref=sample(refSource,refSource.clip(refClipName)),raw=library.clip(clipName),wrong=sample(v2,raw);
    const fixed=sample(v2,retargetSharedPoseClip(raw,tpl,library.profile,null,'full'));
    const bad=maxError(ref,wrong),good=maxError(ref,fixed);
    assert.ok(Number.isFinite(bad)&&Number.isFinite(good),`${name}: sampled transforms must be finite`);
    assert.ok(bad>.10,`${name}: raw clip should reproduce raised arm divergence ${bad}`);
    // Strict .06 bound is preserved on the previous cloud V2 baseline,
    // and all four directly played Industrial actions. Industrial hitCrouch
    // is not played raw: its low-base reaction and the <=15mm parity
    // contract are exercised below. Keep the out-of-bound donor metric
    // visible as diagnostic, not a passed raw pose or visual acceptance.
    if(!previous&&name==='hitCrouch'){
      console.log('Industrial hitCrouch raw standing donor (diagnostic, not checked as runtime low pose):',bad,'→',good,'strict .06 exceeded; actual contextual reaction tested separately');
    }else{
      assert.ok(good<.06&&good<bad*.3,`${name}: refitted pose should match original motion ${bad} → ${good}`);
      console.log(previous?'Previous V2':'Industrial V2',name,`${bad.toFixed(3)} → ${good.toFixed(3)} normalized arm displacement`);
    }
  }
  for(const name of ['idle','run','walk','aim'])assert.equal(sharedHumanoidPoseMode(def.model.url,def.clipLibrary,name,library.profile,v2.profile),'arms');
   for(const name of ['fire','terminalCode'])assert.equal(sharedHumanoidPoseMode(def.model.url,def.clipLibrary,name,library.profile,v2.profile),null);
   for(const name of ['sitIn','typing'])assert.equal(sharedHumanoidPoseMode(def.model.url,def.clipLibrary,name,library.profile,v2.profile),previous?null:'arms');
   assert.equal(sharedHumanoidPoseMode(LEGACY_NOA_COPY.model.url,def.clipLibrary,'crouch',library.profile,old.profile),null);

 }finally{old.close();library.close();v2.close();}
 }
});


test('all registered humanoid GLB models are audited; only differing shared rigs or proven embedded copies are adjusted',()=>{
 const groups=new Map();
 for(const [id,d] of [...Object.entries(CHARACTERS),...Object.entries(LOOKS),['legacy',LEGACY_NOA_COPY]]){
   const u=d.model?.url;if(!u?.endsWith('.glb'))continue;
   const g=groups.get(u)||{id,shared:d.clipLibrary==='./assets/models/GG_CLIPS_ONLY.glb',mapped:new Map()};
   for(const [name,s] of Object.entries(d.anims||{}))if(['idle','run','walk','aim','cover','crouch','hit','hitCrouch','fireCrouch'].includes(name))g.mapped.set(name+'|'+s.split('#')[1],s);
   if(g.shared)for(const name of ['talkStand','talkFemale'])g.mapped.set(name+'|'+PEACEFUL.clips[name],PEACEFUL.library+'#'+PEACEFUL.clips[name]);
   groups.set(u,g);
 }
 const library=rig('./assets/models/GG_CLIPS_ONLY.glb'),reference={file:'./assets/models/GG_CLIPS_ONLY.glb',profile:library.profile,clips:new Map()};
 let tested=0,changed=0;const results=[];
 try{for(const [url,group] of groups){const target=rig(url);try{
   assert.equal(target.profile.errors.length,0,`${url} has invalid humanoid topology; review before expansion`);
   const tpl={profile:target.profile,nodes:new Map([...target.profile.joints].map(([k,b])=>[k,b.name]))};
   const metrics=[],unproven=[];for(const [label,spec] of group.mapped){
     const name=label.split('|')[0],[file,clipName]=spec.split('#');if(file!==url&&file!==reference.file)continue;
     const raw=(file===url?target:library).clip(clipName);tested++;
     if(!reference.clips.has(clipName))try{reference.clips.set(clipName,library.clip(clipName));}catch{reference.clips.set(clipName,null);}
     const ref=reference.clips.get(clipName),embedded=file===url;
     const mode=embedded?embeddedHumanoidPoseMode(url,name,raw,reference,target.profile):sharedHumanoidPoseMode(url,file,name,library.profile,target.profile);
     if(!mode){if(ref){const error=maxError(sample(library,ref),sample(target,raw));
       if(!embedded)assert.ok(error<.12,`${url} ${name} unreviewed shared error ${error}`);
       else if(error>.12){unproven.push(`${label} ${error.toFixed(3)}`);assert.ok(/(aegis_nova|neon_sentinel|crimson_sentinel|ares_droid_me)\.glb$/.test(url),`${url} ${name} embedded deviation needs provenance/visual review`);}
     }continue;}
     assert.ok(ref);if(embedded)assert.ok(copiedHumanoidMotion(raw,ref));
     const expected=sample(library,ref),before=maxError(expected,sample(target,raw));
     const corrected=retargetSharedPoseClip(raw,tpl,library.profile,null,mode,embedded);
     const after=maxError(expected,sample(target,corrected));
     assert.ok(after<before*.55&&after<.13,`${url} ${name} should improve: ${before} -> ${after}`);
     assert.equal(corrected.duration,raw.duration);if(mode==='arms')for(const tr of corrected.tracks.filter(t=>!/mixamorig(?:left|right)(?:shoulder|arm|forearm|hand)/i.test(t.name))){
       const original=raw.tracks.find(t=>t.name===tr.name);assert.ok(original);
       assert.equal(tr.values.length,original.values.length);assert.ok(tr.values.every((v,i)=>Math.abs(v-original.values[i])<2e-6),`${url} ${name} lower-body/torso retained`);assert.deepEqual(tr.times,original.times);
     }
     metrics.push(`${label} ${before.toFixed(3)}→${after.toFixed(3)}`);changed++;
   }
   if(group.shared)for(const name of ['terminalCode','typing','sitIn','sit','sitOut','sitToType','typeToSit']){
     const civilianPrototype=[CHARACTERS.arrival_queue_marek.model.url,CHARACTERS.emil_sato.model.url].includes(url);
     const expected=url===CHARACTERS.guard_officer.model.url?'full':civilianPrototype||url===CHARACTERS.noa.model.url&&name!=='terminalCode'?'arms':null;
     assert.equal(sharedHumanoidPoseMode(url,reference.file,name,library.profile,target.profile),expected,`${url} ${name}: only verified Horizon full / Industrial Noah and exact Prototype1 civilian arms policy; other contacts untouched`);
   }
   results.push({model:url.split('/').at(-1),shared:group.shared,corrected:metrics,unproven});
 }finally{target.close();}}}finally{library.close();}
 assert.ok(groups.size>=13&&tested>60&&changed>20);console.log(JSON.stringify({models:groups.size,tested,changed,results},null,2));
});


test('Noah V2 brief low reaction uses actual short torso delta, keeps the authored low base and normal pace',()=>{
 const def=CHARACTERS.noa,lib=rig(def.clipLibrary),v2=rig(def.model.url),previous=rig(PREVIOUS_NOA_V2.model.url);
 try{
  assert.equal(def.anims.hitCrouch,def.clipLibrary+'#hit');
  assert.equal(briefNoahCrouchBase(def,'hitCrouch','cover'),'cover');
  assert.equal(briefNoahCrouchBase(def,'hitCrouch','crouch'),'crouch');
  assert.equal(briefNoahCrouchBase(LOOKS.soltrans,'hitCrouch','crouch'),null);
  assert.equal(briefNoahCrouchBase(LOOKS.fractal,'hitCrouch','crouch'),null);
  assert.equal(briefNoahCrouchBase(LEGACY_NOA_COPY,'hitCrouch','crouch'),null);
  assert.equal(briefNoahCrouchBase(def,'hit','crouch'),null);
  const tpl={profile:v2.profile,nodes:new Map([...v2.profile.joints].map(([k,b])=>[k,b.name]))};
  const short=retargetSharedPoseClip(lib.clip('hit'),tpl,lib.profile,null,'full');
  const long=retargetSharedPoseClip(lib.clip('rifle_hit_crouch'),tpl,lib.profile,null,'full');
  assert.ok(Math.abs(short.duration-1/6)<1e-6);assert.ok(long.duration>1.8);
  for(const name of ['cover','crouch']){
    const base=retargetSharedPoseClip(lib.clip(name),tpl,lib.profile,null,'full'),reaction=createBriefNoahCrouchReaction(base,short);
    assert.ok(reaction);assert.equal(reaction.duration,short.duration);assert.equal(createBriefNoahCrouchReaction(base,long),null);
    for(const track of reaction.tracks.filter(t=>!/mixamorig(?:spine|spine1|spine2|neck|head)\.quaternion/i.test(t.name))){
      const original=base.tracks.find(t=>t.name===track.name);assert.ok(original);assert.deepEqual(track.times,original.times);assert.deepEqual(track.values,original.values);
    }
    function measure(clip){
      const mixer=new THREE.AnimationMixer(v2.group),action=mixer.clipAction(clip).setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();
      const rows=[];for(const t of [0,1/24,2/24,3/24,short.duration]){
        mixer.setTime(t);v2.group.updateMatrixWorld(true);const pos=k=>v2.profile.joints.get(k).getWorldPosition(new THREE.Vector3());
        const hip=pos('hips'),head=pos('head'),feet=['lefttoebase','righttoebase'].map(pos);
        rows.push({hip:hip.y-Math.min(...feet.map(v=>v.y)),head,arms:['left','right'].map(s=>pos(s+'hand').y-pos(s+'arm').y),knees:['left','right'].map(s=>pos(s+'upleg').sub(pos(s+'leg')).angleTo(pos(s+'foot').sub(pos(s+'leg'))))});
      }mixer.stopAllAction();mixer.uncacheRoot(v2.group);return rows;
    }
    const reference=measure(base),actual=measure(reaction);let headDelta=0,maxLift=0;
    actual.forEach((a,i)=>{const b=reference[i];assert.ok(Math.abs(a.hip-b.hip)<1e-6);a.knees.forEach((v,j)=>assert.ok(Math.abs(v-b.knees[j])<1e-6));assert.ok(a.arms.every(y=>y<0),'hands never reach shoulder level in short reaction');headDelta=Math.max(headDelta,a.head.distanceTo(b.head));maxLift=Math.max(maxLift,...a.arms.map((y,j)=>y-b.arms[j]));});
    assert.ok(headDelta>.005&&headDelta<.2);assert.ok(maxLift<.09);assert.ok(actual.at(-1).head.distanceTo(reference.at(-1).head)<.02);
    // Existing Industrial QA contract: compare the *derived* contextual
    // reaction against previous cloud V2, not the discarded standing donor.
    const previousTpl={profile:previous.profile,nodes:new Map([...previous.profile.joints].map(([k,b])=>[k,b.name]))};
    const previousBase=retargetSharedPoseClip(lib.clip(name),previousTpl,lib.profile,null,'full');
    const previousHit=retargetSharedPoseClip(lib.clip('hit'),previousTpl,lib.profile,null,'full');
    const previousReaction=createBriefNoahCrouchReaction(previousBase,previousHit);
    assert.ok(previousReaction);
    function wristHipSamples(model,clip){
      const mixer=new THREE.AnimationMixer(model.group),action=mixer.clipAction(clip).setLoop(THREE.LoopOnce,1);
      action.clampWhenFinished=true;action.play();
      const rows=[];
      for(const phase of [0,.125,.25,.375,.5,.625,.75,.875,1]){
        mixer.setTime(Math.min(clip.duration-.00001,clip.duration*phase));model.group.updateMatrixWorld(true);
        const y=k=>model.profile.joints.get(k).getWorldPosition(new THREE.Vector3()).y;
        rows.push(['lefthand','righthand'].map(k=>y(k)-y('hips')));
      }
      mixer.stopAllAction();mixer.uncacheRoot(model.group);return rows;
    }
    const prevWrist=wristHipSamples(previous,previousReaction),nowWrist=wristHipSamples(v2,reaction);
    const parity=Math.max(...nowWrist.flatMap((r,i)=>r.map((v,j)=>Math.abs(v-prevWrist[i][j]))));
    assert.ok(parity<.015,`${name}: derived current reaction differs from previous wrist/hip by ${parity}m (15mm limit)`);
    console.log(name,'actual low pose retained, short head deviation',headDelta.toFixed(3),'m, max hand lift',maxLift.toFixed(3),'m, contextual previous wrist/hip delta',parity.toFixed(4),'m');
  }
 }finally{lib.close();v2.close();previous.close();}
});


test('actual player controller preserves explicit 600ms visual lock and unscaled 1/6s low reaction clip',async t=>{
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const source=CHARACTERS.noa,lib=rig(source.clipLibrary),v2=rig(source.model.url),soltrans=rig(LOOKS.soltrans.model.url);
 const oldDoc=globalThis.document;const gradient={addColorStop(){}};
 const ctx=new Proxy({}, {get:(_,k)=>['createRadialGradient','createLinearGradient'].includes(k)?()=>gradient:k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):()=>{},set(){return true;}});
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>ctx}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
 t.after(()=>{globalThis.document=oldDoc;lib.close();v2.close();soltrans.close();});
 // Exact GLB skeleton and selected actual clip bytes; a tiny stand-in bounds
 // mesh keeps this scheduler test independent of textures and full skin load.
 for(const model of [v2,soltrans])model.group.add(new THREE.Mesh(new THREE.BoxGeometry(.4,1.8,.4),new THREE.MeshBasicMaterial()));
 const names=['idle','cover','crouch','hit','hitCrouch','aim'];
 const anims=Object.fromEntries(names.map(name=>[name,source.anims[name]]));
 const clips=[...new Set(Object.values(anims).map(x=>x.split('#')[1]))].map(n=>lib.clip(n));
 t.mock.method(GLTFLoader.prototype,'loadAsync',async url=>{
   if(url===source.model.url)return {scene:v2.group,animations:[]};
   if(url===LOOKS.soltrans.model.url)return {scene:soltrans.group,animations:[]};
   if(url===source.clipLibrary)return {scene:lib.group,animations:clips};
   throw Error('unexpected '+url);
 });
 const def={...source,weapon:null,peacefulAnimations:false,anims};
 const actor=await new Promise(resolve=>{const ctl=createPlayer({def,marks:false,onReady:()=>resolve(ctl)});});
 try{
   assert.ok(actor.ready&&actor.mixer);actor.setCombat(true);actor.setLocomotion('crouch');actor.update(.01);
   const lock=actor.act('hitCrouch',{seconds:.6});assert.equal(lock,.6);
   const active=actor.mixer._actions.find(a=>a.getClip().name==='noah_v2_brief_crouch_hit');
   assert.ok(active);assert.equal(active.getEffectiveTimeScale(),1);assert.ok(Math.abs(active.getClip().duration-1/6)<1e-6);
   actor.update(.18);assert.equal(actor.motionState,'hitCrouch');
   actor.setLocomotion('cover');assert.equal(actor.motionState,'hitCrouch','explicit action lock survives pose change');
   actor.update(.43);assert.equal(actor.motionState,'cover');
   const next=actor.act('hitCrouch',{seconds:.6});assert.equal(next,.6);
   assert.ok(actor.mixer._actions.some(a=>a.getClip().name==='noah_v2_brief_cover_hit'&&a.getEffectiveTimeScale()===1));
 }finally{actor.dispose();}
 const otherDef={...def,...LOOKS.soltrans,id:'test_soltrans',weapon:null,peacefulAnimations:false,anims:Object.fromEntries(names.map(n=>[n,LOOKS.soltrans.anims[n]]))};
 const other=await new Promise(resolve=>{const ctl=createPlayer({def:otherDef,marks:false,onReady:()=>resolve(ctl)});});
 try{
   assert.ok(other.ready&&other.mixer);other.setCombat(true);other.setLocomotion('crouch');other.update(.01);
   assert.equal(other.act('hitCrouch',{seconds:.6}),.6);
   const old=other.mixer._actions.find(a=>a.getClip().name==='hit');assert.ok(old);assert.ok(Math.abs(old.getClip().duration-1/6)<1e-6);assert.equal(old.getEffectiveTimeScale(),1);
   assert.ok(!other.mixer._actions.some(a=>a.getClip().name.startsWith('noah_v2_brief')));
 }finally{other.dispose();}
});

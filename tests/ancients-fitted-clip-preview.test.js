import test from 'node:test';
import assert from 'node:assert/strict';
import {readSync,openSync,closeSync} from 'node:fs';
import {registerHooks} from 'node:module';
registerHooks({resolve(spec,ctx,next){
 if(spec==='three')return {url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true};
 return next(spec,ctx);
}});
const THREE=await import('three');
const {createFittedClipAdapter}=await import('../tools/avatar-fitted-clip-preview.mjs');

function openGLB(name){
 const fd=openSync(new URL('../'+name,import.meta.url),'r');
 const h=Buffer.alloc(20);readSync(fd,h,0,20,0);
 assert.equal(h.toString('ascii',0,4),'glTF');
 const n=h.readUInt32LE(12),b=Buffer.alloc(n);readSync(fd,b,0,n,20);
 const j=JSON.parse(b.toString('utf8')),bin=20+n+8;
 const root=new THREE.Group(),nodes=j.nodes.map(data=>{
  const o=new THREE.Object3D();o.name=data.name||'';
  if(data.matrix)o.matrix.fromArray(data.matrix).decompose(o.position,o.quaternion,o.scale);
  else{
   if(data.translation)o.position.fromArray(data.translation);
   if(data.rotation)o.quaternion.fromArray(data.rotation);
   if(data.scale)o.scale.fromArray(data.scale);
  }
  return o;
 });
 j.nodes.forEach((n,i)=>(n.children||[]).forEach(c=>nodes[i].add(nodes[c])));
 for(const i of j.scenes[j.scene||0].nodes)root.add(nodes[i]);
 root.updateMatrixWorld(true);
 function row(idx,i){
  const a=j.accessors[idx],v=j.bufferViews[a.bufferView],k={SCALAR:1,VEC3:3,VEC4:4}[a.type];
  assert.equal(a.componentType,5126);
  const b=Buffer.alloc(k*4);readSync(fd,b,0,b.length,bin+(v.byteOffset||0)+(a.byteOffset||0)+i*(v.byteStride||b.length));
  return Array.from({length:k},(_,i)=>b.readFloatLE(i*4));
 }
 return {fd,j,root,row,close:()=>closeSync(fd)};
}
test('actual Ancients V2 + source Talking tracks: preserve fitted wrist/forearm and source clip; root starts in rest pose',()=>{
 const source=openGLB('assets/models/GG_CLIPS_ONLY.glb');
 const target=openGLB('tools/qa-models/ancients_rig_candidate_v2.glb');
 try{
  const clip=source.j.animations.find(x=>x.name==='peace_talk_stand');
  const tracks=clip.channels.map(c=>{
   const s=clip.samplers[c.sampler],end=source.j.accessors[s.input].count-1;
   const times=[0,source.row(s.input,end)[0]],values=[...source.row(s.output,0),...source.row(s.output,source.j.accessors[s.output].count-1)];
   const name=source.j.nodes[c.target.node].name,prop={translation:'position',rotation:'quaternion',scale:'scale'}[c.target.path];
   return prop==='quaternion'?new THREE.QuaternionKeyframeTrack(name+'.'+prop,times,values):new THREE.VectorKeyframeTrack(name+'.'+prop,times,values);
  });
  const raw=new THREE.AnimationClip(clip.name,-1,tracks);
  assert.equal(raw.tracks.length,123);
  const wrist=target.root.getObjectByName('mixamorig:RightHand'),fore=target.root.getObjectByName('mixamorig:RightForeArm'),hips=target.root.getObjectByName('mixamorig:Hips');
  const wristRest=wrist.position.clone(),foreRest=fore.position.clone(),hipsRest=hips.position.clone();
  const sourceWrist=raw.tracks.find(t=>t.name==='mixamorig:RightHand.position'),baseline=Array.from(sourceWrist.values);
  assert.ok(wristRest.distanceTo(new THREE.Vector3().fromArray(baseline))>21);
  const adapt=createFittedClipAdapter(source.root,target.root),correct=adapt(raw);
  assert.equal(correct.tracks.length,42);assert.equal(correct.tracks.filter(t=>t.name.endsWith('.position')).length,1);
  assert.equal(correct.tracks.filter(t=>t.name.endsWith('.scale')).length,0);
  assert.equal(correct.tracks.filter(t=>t.name.endsWith('RightHand.quaternion')).length,1);
  assert.equal(adapt(raw),correct,'selection uses cached adapted clip');
  assert.deepEqual(Array.from(sourceWrist.values),baseline,'raw shared clip is unmodified');
  // PropertyBinding requires loader-compatible names (glTFLoader removes colon).
  // Build a second equivalent adapter using that real name form.
  for(const root of [source.root,target.root])root.traverse(o=>{o.name=o.name.replace(/:/g,'');});
  const compatibleRaw=raw.clone();for(const t of compatibleRaw.tracks)t.name=t.name.replace(/:/g,'');
  const applied=createFittedClipAdapter(source.root,target.root)(compatibleRaw);
  const mixer=new THREE.AnimationMixer(target.root);
  const action=mixer.clipAction(applied);action.play();mixer.update(0);
  assert.ok(wrist.position.distanceTo(wristRest)<1e-6);
  assert.ok(fore.position.distanceTo(foreRest)<1e-6);
  assert.ok(hips.position.distanceTo(hipsRest)<1e-5);
  mixer.setTime(applied.duration*.5);
  assert.ok(wrist.position.distanceTo(wristRest)<1e-6);
  assert.ok(fore.position.distanceTo(foreRest)<1e-6);
 }finally{target.close();source.close();}
});

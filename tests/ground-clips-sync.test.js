// Compare former grounding implementation and current function with real shared
// animation accessors and a bounded subset of actual character skin vertices.
import test from 'node:test';
import assert from 'node:assert/strict';
import {openSync,readSync,closeSync,readFileSync} from 'node:fs';
import {header} from '../tools/rig-structure-audit.mjs';
const THREE=await import('three');
const {computeSkinnedBounds}=await import('../src/world/skin-bounds.js');
const {inspectCharacterRig,stabilizeSeatFootContact}=await import('../src/world/player.js');
const {createFittedClipAdapter}=await import('../tools/avatar-fitted-clip-preview.mjs');
const FLOOR_Y=.01;
const norm=n=>String(n||'').split(/[|/:]/).pop().toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
const hipsPosTrack=clip=>clip.tracks.find(t=>t.name.endsWith('.position')&&norm(t.name.split('.')[0])==='hips');
function baseline(tpl,rig,root){
  if(!root||!rig.length)return;
  if(!Number.isFinite(root.upScale)||Math.abs(root.upScale)<1e-9)return;
  const model=tpl.model,saved=[];
  model.traverse(n=>saved.push({n,p:n.position.clone(),q:n.quaternion.clone(),s:n.scale.clone()}));
  const restore=()=>{for(const it of saved){it.n.position.copy(it.p);it.n.quaternion.copy(it.q);it.n.scale.copy(it.s);}model.updateMatrixWorld(true);};
  for(const {clip} of rig){
    const track=hipsPosTrack(clip);if(!track)continue;
    restore();
    const mixer=new THREE.AnimationMixer(model),action=mixer.clipAction(clip);
    action.reset();action.play();action.paused=true;mixer.update(0);
    model.updateMatrixWorld(true);model.traverse(c=>{if(c.isSkinnedMesh)c.computeBoundingBox();});
    const box=new THREE.Box3().setFromObject(model);mixer.stopAllAction();
    if(!Number.isFinite(box.min.y))continue;
    const shift=(FLOOR_Y-box.min.y)/root.upScale;
    for(let i=root.up;i<track.values.length;i+=3)track.values[i]+=shift;
    if(['peace_sit_in','peace_sit_out'].includes(clip.name)){restore();stabilizeSeatFootContact(model,clip,track,root,tpl.profile);}
  }
  restore();model.traverse(c=>{if(c.isSkinnedMesh)c.computeBoundingBox();});
}
const runtime=readFileSync(new URL('../src/world/player.js',import.meta.url),'utf8');
const start=runtime.indexOf('function groundClips('),end=runtime.indexOf('\n}',start)+3;
assert(start>=0&&end>start);
const current=new Function('THREE','hipsPosTrack','FLOOR_Y','stabilizeSeatFootContact','computeSkinnedBounds',runtime.slice(start,end)+';return groundClips;')(THREE,hipsPosTrack,FLOOR_Y,stabilizeSeatFootContact,computeSkinnedBounds);
const lib='./assets/models/GG_CLIPS_ONLY.glb',libDoc=header(lib);
const names=['idle_anim2','walk','run_anim2','peace_sit_in','peace_sit_out','peace_typing'];
function reader(file,doc){
 const fd=openSync(file,'r'),h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
 return {close:()=>closeSync(fd),values(i,start=0,count=doc.accessors[i].count){
    const a=doc.accessors[i],b=doc.bufferViews[a.bufferView],n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type],bytes={5121:1,5123:2,5125:4,5126:4}[a.componentType];
    assert(n&&bytes&&!a.sparse&&!a.normalized&&(!b.byteStride||b.byteStride===n*bytes));
    const raw=Buffer.alloc(count*n*bytes);assert.equal(readSync(fd,raw,0,raw.length,bin+(b.byteOffset||0)+(a.byteOffset||0)+start*n*bytes),raw.length);
    return Array.from({length:count*n},(_,j)=>a.componentType===5126?raw.readFloatLE(j*bytes):a.componentType===5121?raw.readUInt8(j):a.componentType===5123?raw.readUInt16LE(j*bytes):raw.readUInt32LE(j*bytes));
 }};
}
function sourceClips(){
 const r=reader(lib,libDoc);try{return libDoc.animations.filter(a=>names.includes(a.name)).map(a=>new THREE.AnimationClip(a.name,-1,a.channels.map(c=>{
   const s=a.samplers[c.sampler],prop={rotation:'quaternion',translation:'position',scale:'scale'}[c.target.path],C=prop==='quaternion'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
   return new C(THREE.PropertyBinding.sanitizeNodeName(libDoc.nodes[c.target.node].name)+'.'+prop,r.values(s.input),r.values(s.output),s.interpolation==='STEP'?THREE.InterpolateDiscrete:THREE.InterpolateLinear);
 })));}finally{r.close();}
}
function hierarchy(doc,make){
 const nodes=doc.nodes.map((n,i)=>{
   const o=make(n,i);o.name=THREE.PropertyBinding.sanitizeNodeName(n.name||'');
   if(n.matrix)o.matrix.fromArray(n.matrix).decompose(o.position,o.quaternion,o.scale);
   else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}
   return o;
 });
 doc.nodes.forEach((n,i)=>(n.children||[]).forEach(j=>nodes[i].add(nodes[j])));
 const group=new THREE.Group();doc.scenes[doc.scene??0].nodes.forEach(i=>group.add(nodes[i]));group.updateMatrixWorld(true);
 return {group,nodes};
}
function modelFixture(file){
 const doc=header(file),r=reader(file,doc);try{
 const mi=doc.nodes.findIndex(n=>n.mesh!==undefined&&n.skin!==undefined),m=doc.nodes[mi],skin=doc.skins[m.skin],prim=doc.meshes[m.mesh].primitives[0],attrs=prim.attributes;
 const total=doc.accessors[attrs.POSITION].count,count=512,positions=[],indices=[],weights=[];
 for(let i=0;i<count;i++){const j=Math.floor(i*(total-1)/(count-1));positions.push(...r.values(attrs.POSITION,j,1));indices.push(...r.values(attrs.JOINTS_0,j,1));weights.push(...r.values(attrs.WEIGHTS_0,j,1));}
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(indices,4));geo.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
 const ids=new Set(skin.joints),mesh=new THREE.SkinnedMesh(geo,new THREE.MeshBasicMaterial());
 const {group,nodes}=hierarchy(doc,(n,i)=>i===mi?mesh:ids.has(i)?new THREE.Bone():new THREE.Object3D());
 const inv=r.values(skin.inverseBindMatrices),matrices=skin.joints.map((_,i)=>new THREE.Matrix4().fromArray(inv,i*16));
 mesh.bind(new THREE.Skeleton(skin.joints.map(i=>nodes[i]),matrices),new THREE.Matrix4());
 group.updateMatrixWorld(true);mesh.computeBoundingBox();
 const box=new THREE.Box3().setFromObject(group),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
 assert(size.y>0);group.scale.setScalar(1.8/size.y);group.position.set(-center.x*group.scale.x,0,-center.z*group.scale.z);group.updateMatrixWorld(true);
 group.position.y+=FLOOR_Y-new THREE.Box3().setFromObject(group).min.y;group.updateMatrixWorld(true);
 return {group,mesh};
 }finally{r.close();}
}
const actual=sourceClips();
assert.equal(actual.length,names.length);
const source=hierarchy(libDoc,()=>new THREE.Object3D()).group;
function trial(file,algorithm){
 const {group:model,mesh}=modelFixture(file),profile=inspectCharacterRig(model);
 assert.equal(profile.joints.size,41);assert.deepEqual(profile.errors,[]);
 const hips=profile.joints.get('hips'),pm=hips.parent.matrixWorld;let up=0,upScale=0;
 for(let c=0;c<3;c++){const y=pm.elements[c*4+1];if(Math.abs(y)>Math.abs(upScale)){up=c;upScale=y;}}
 const root={rest:hips.position.toArray(),up,upScale},fit=createFittedClipAdapter(source,model),rig=actual.map(c=>({clip:fit(c)}));
 const orig=model.updateMatrixWorld;let syncs=0;model.updateMatrixWorld=function(...args){syncs++;return orig.apply(this,args);};
 algorithm({model,profile},rig,root);
 const finalMatrices=[];model.traverse(n=>finalMatrices.push(n.matrixWorld.elements.slice()));
 const finalBox=[...mesh.boundingBox.min.toArray(),...mesh.boundingBox.max.toArray()];
 const writes=syncs;model.updateMatrixWorld=orig;
 const tracks=rig.map(({clip})=>Array.from(hipsPosTrack(clip).values));
 const poses=[];
 for(const {clip} of rig){
  const mixer=new THREE.AnimationMixer(model),action=mixer.clipAction(clip).setLoop(THREE.LoopOnce,1);action.clampWhenFinished=true;action.play();
  for(const f of [0,.5,.999]){
   mixer.setTime(clip.duration*f);model.updateMatrixWorld(true);mesh.computeBoundingBox();
   const box=new THREE.Box3().setFromObject(model),toes=['lefttoebase','righttoebase'].map(n=>profile.joints.get(n).getWorldPosition(new THREE.Vector3()).y);
   poses.push([box.min.y,...toes]);
  }
  mixer.stopAllAction();model.updateMatrixWorld(true);
 }
 assert(poses.flat().every(Number.isFinite));
 return {writes,tracks,poses,finalMatrices,finalBox,vertexCount:mesh.geometry.attributes.position.count,clips:rig.length};
}
for(const file of ['./assets/models/characters/mira_cloud_candidate/mira_rig_v2.glb','./assets/models/characters/noah_cloud_candidate/noah_rig_v2.glb']){
 test('groundClips restore sync parity on real '+file.split('/').at(-1),()=>{
  const old=trial(file,baseline),next=trial(file,current);
  assert.deepEqual(next.tracks,old.tracks,'all adjusted hip values bit-identical');
  assert.deepEqual(next.poses,old.poses,'sample skin floor and both toes bit-identical');
  assert.deepEqual(next.finalMatrices,old.finalMatrices,'final rest world matrices bit-identical');
  assert.deepEqual(next.finalBox,old.finalBox,'final skin box bit-identical');
  assert.equal(old.writes-next.writes,old.clips+2,'one redundant sync per clip plus both sit transitions');
  console.log(file.split('/').at(-1),'actual sampled skin vertices',next.vertexCount,'clips',next.clips,'root matrix sync count',old.writes,'->',next.writes);
 });
}

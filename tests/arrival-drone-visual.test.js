import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,openSync,readSync,closeSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {registerHooks} from 'node:module';
import {header} from '../tools/rig-structure-audit.mjs';
const ROOT=new URL('../',import.meta.url);
registerHooks({resolve(s,c,n){if(s==='three')return {url:new URL('vendor/three/three.module.js',ROOT).href,shortCircuit:true};if(s.startsWith('three/addons/'))return {url:new URL('vendor/addons/'+s.slice(13),ROOT).href,shortCircuit:true};return n(s,c)}});
const THREE=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createDroneVisualPresentation,droneVisualClips,ARES_PHANTOM_VISUAL_URL,LEGACY_DRONE_VISUAL_URL,isAresPhantomVisual}=await import('../src/world/drone-visual.js');
const {retireModelRequest}=await import('../src/world/fabrics/model.js');
const arrival=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
const raw=arrival.rooms.find(r=>r.id==='loc_arena').enemies.find(r=>r.id==='loc_arena_drone_1');
const doc=header(ARES_PHANTOM_VISUAL_URL);
function actual(){
 const nodes=doc.nodes.map(n=>{
  const o=n.mesh===undefined?new THREE.Group():new THREE.Mesh(new THREE.BoxGeometry(1.55,.73,.82),new THREE.MeshStandardMaterial());
  o.name=n.name;if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);return o;
 });
 doc.nodes.forEach((n,i)=>(n.children||[]).forEach(k=>nodes[i].add(nodes[k])));
 const root=new THREE.Group();doc.scenes[doc.scene??0].nodes.forEach(i=>root.add(nodes[i]));
 const fd=openSync(ARES_PHANTOM_VISUAL_URL,'r');try{
  const h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
  function values(i){const a=doc.accessors[i],v=doc.bufferViews[a.bufferView],m={SCALAR:1,VEC3:3,VEC4:4}[a.type];assert.equal(a.componentType,5126);const data=Buffer.alloc(a.count*m*4);assert.equal(readSync(fd,data,0,data.length,bin+(v.byteOffset||0)+(a.byteOffset||0)),data.length);return Float32Array.from({length:a.count*m},(_,k)=>data.readFloatLE(k*4));}
  const animations=doc.animations.map(a=>new THREE.AnimationClip(a.name,-1,a.channels.map(c=>{
   const s=a.samplers[c.sampler],p=c.target.path==='rotation'?'quaternion':'position',C=p==='quaternion'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
   return new C(doc.nodes[c.target.node].name+'.'+p,values(s.input),values(s.output));
  })));
  return {scene:root,animations};
 }finally{closeSync(fd);}
}
const baseSource=readFileSync(new URL(ARES_PHANTOM_VISUAL_URL,ROOT));
test('Exact owner-accepted GLB and current arena/editor model only; fallback remains in player package',()=>{
 assert.equal(createHash('sha256').update(baseSource).digest('hex'),'c47e352d207ada54d0850e954002e9dd8e76a1dea9c79c185425e0b6d8e28511');
 assert.equal(raw.model,ARES_PHANTOM_VISUAL_URL);
 const npcs=JSON.parse(readFileSync(new URL('assets/data/npcs.json',ROOT),'utf8'));
 assert.equal(npcs.enemies.drone.model,ARES_PHANTOM_VISUAL_URL);
 assert(existsSync(new URL(LEGACY_DRONE_VISUAL_URL,ROOT)));
 assert(isAresPhantomVisual(raw.model));assert(!isAresPhantomVisual(LEGACY_DRONE_VISUAL_URL));
 const exclusions=JSON.parse(readFileSync(new URL('docs/DEMO-PLAYER-EXCLUSIONS-PROPOSED.json',ROOT),'utf8')).exclude;
 assert(!exclusions.some(e=>e.path===ARES_PHANTOM_VISUAL_URL||e.path===LEGACY_DRONE_VISUAL_URL));
});
test('Actual rigid GLB cosmetic clips + game action state and held deactivation, no movement of root',()=>{
 const {scene,animations}=actual(),v=scene.getObjectByName('Phantom_Visual'),rootPose=scene.position.clone();
 const clips=droneVisualClips(THREE,scene,animations);
 assert.deepEqual(clips.map(c=>c.name),['idle','hit','deactivate','fire']);
 for(const c of clips){assert(c.tracks.every(t=>t.name.startsWith('Phantom_Visual.')));assert(c.duration>0);}
 const state=createDroneVisualPresentation(scene,animations,THREE);
 assert.equal(state.actions.death,state.actions.deactivate);assert.equal(state.actions.hitCrouch,state.actions.hit);
 assert(state.idle.isRunning());
 function act(name,hold=false){const a=state.actions[name];state.hold=hold;if(state.current!==a)state.current.fadeOut(.05);a.reset().setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.fadeIn(.05).play();state.current=a;return a.getClip().duration;}
 const start=v.position.clone(),actionTime=act('fire');state.mixer.update(.075);assert(v.position.distanceTo(start)>.01);
 for(let i=0;i<30;i++)state.mixer.update(.02);
 assert.equal(state.current,state.idle);
 const hitTime=act('hit');for(let i=0;i<50;i++)state.mixer.update(.02);assert.equal(state.current,state.idle);
 const deathTime=act('death',true);assert(deathTime>1.9);for(let i=0;i<120;i++)state.mixer.update(.02);
 assert.equal(state.current,state.actions.deactivate);assert(state.hold);assert(v.position.y<start.y-.5);
 assert.deepEqual(scene.position.toArray(),rootPose.toArray());assert.equal(actionTime,.28);assert(hitTime>.6);
});
const mat=JSON.parse(readFileSync(new URL('assets/data/materials.json',ROOT),'utf8'));
const palette={metal:mat.palette.ship,panel:mat.palette.neonDark,accent:mat.palette.amber,light:mat.palette.lampSoft,grime:mat.palette.black};
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{get:(_o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):()=>{},set:(o,k,v)=>(o[k]=v,true)})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const {buildRoom}=await import('../src/world/builder.js');
function build(){return buildRoom({id:'qa',rect:{x:0,z:0,w:5,d:5},h:3,objects:[]},palette,THREE);}
function add(b){return new Promise(resolve=>b.addEnemy({...raw,x:1,z:1},null,resolve));}
test('Actual arena builder wires presentation to the same actor and collider; failing GLB uses original prop',async t=>{
 const obj=actual();let failing=false;
 t.mock.method(GLTFLoader.prototype,'loadAsync',async url=>{assert.equal(url,ARES_PHANTOM_VISUAL_URL);if(failing)throw Error('fixture unavailable');return obj;});
 const room=build(),node=await add(room),state=node.userData.enemyModel;
 assert(state?.actions?.fire&&state?.actions?.death);assert.equal(room.colliders.filter(c=>c.tag===raw.id).length,1);
 assert(node.getObjectByName('Phantom_Visual'));assert.equal(node.position.x,1);assert.equal(node.position.z,1);
 retireModelRequest(ARES_PHANTOM_VISUAL_URL);failing=true;
 t.mock.method(globalThis,'fetch',async u=>{
  assert(String(u).includes('enemy-drone'));return new Response(readFileSync(new URL(LEGACY_DRONE_VISUAL_URL,ROOT),'utf8'));
 });
 const fallback=build(),other=await add(fallback);
 assert(!other.userData.enemyModel);assert.equal(fallback.colliders.filter(c=>c.tag===raw.id).length,1);
 assert(other.children.length>0,'actual original procedural model attached');
 assert(!other.getObjectByName('Phantom_Visual'));
});

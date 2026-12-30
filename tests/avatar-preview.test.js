import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import * as THREE from '../vendor/three/three.module.js';
import {clearanceShift,solveAvatarArm,correctHeldPropPose,findArm} from '../tools/avatar-socket-preview.mjs';
const V=(...args)=>new THREE.Vector3(...args);
test('prop clearance shifts out of generic visual head bounds',()=>{
 const prop=new THREE.Group(),box=new THREE.Box3(V(-.3,-.1,-.1),V(.3,.1,.1));
 prop.updateMatrixWorld(true);
 const center=V(0,.05,0);
 const step=clearanceShift(prop,box,center,.12,.5);
 assert.ok(step.length()>.15);
 prop.position.add(step);prop.updateMatrixWorld(true);
 assert.ok(clearanceShift(prop,box,center,.12,.5).length()<1e-6);
});
test('corrected support wrist follows forearm and reaches target without stretching',()=>{
 const root=new THREE.Group(),arm=new THREE.Bone(),fore=new THREE.Bone(),hand=new THREE.Bone();
 root.add(arm);arm.add(fore);fore.add(hand);fore.position.x=.3;hand.position.x=.3;
 hand.rotation.z=.4;const before=hand.quaternion.clone();root.updateMatrixWorld(true);
 const t=V(.28,.33,.05);
 const r=solveAvatarArm([arm,fore,hand],t,{keepWorldWrist:false});
 assert.ok(r.error<1e-6);assert.ok(hand.quaternion.angleTo(before)<1e-6);
 assert.equal(fore.position.length(),.3);assert.equal(hand.position.length(),.3);
});
registerHooks({resolve(s,c,next){if(s==='three')return {url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true};return next(s,c);}});
function glbJSON(bytes){return JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)).toString('utf8'));}
async function skeletonOnly(path){
 const bytes=readFileSync(path),doc=glbJSON(bytes);
 const {GLTFLoader}=await import('../vendor/addons/loaders/GLTFLoader.js');
 for(const n of doc.nodes){delete n.mesh;delete n.skin;}
 for(const k of ['meshes','materials','textures','images','samplers','extensions','extensionsRequired','extensionsUsed'])delete doc[k];
 const raw=Buffer.from(JSON.stringify(doc)),pad=Buffer.alloc((raw.length+3)&~3,32);raw.copy(pad);
 const offset=20+bytes.readUInt32LE(12);
 const bin=bytes.subarray(offset),head=Buffer.alloc(20);head.writeUInt32LE(0x46546c67,0);head.writeUInt32LE(2,4);head.writeUInt32LE(20+pad.length+bin.length,8);head.writeUInt32LE(pad.length,12);head.writeUInt32LE(0x4e4f534a,16);
 const out=Buffer.concat([head,pad,bin]);
 return new GLTFLoader().parseAsync(out.buffer.slice(out.byteOffset,out.byteOffset+out.byteLength),'');
}
test('Helios actual pose samples: separate visual correction reduces wrist mismatch', {skip:!process.env.HELIOS_V5_GLB},async()=>{
 const gltf=await skeletonOnly(process.env.HELIOS_V5_GLB),root=gltf.scene;
 const right=findArm(root,'right'),left=findArm(root,'left');
 assert.ok(right&&left,'both arm chains');
 const source=JSON.parse(readFileSync(new URL('../assets/data/materials.json',import.meta.url),'utf8')).weaponAttach.byFile;
 const settings=source['ares_arx7_sty003.glb'],bounds=new THREE.Box3(V(-.483,-.23,-.0475),V(.648,.11,.0475));
 const mixer=new THREE.AnimationMixer(root),prop=new THREE.Group();let sumBefore=0,sumAfter=0,count=0;
 root.updateMatrixWorld(true);
 const rawArms=[...right,...left].map(b=>[b,b.quaternion.clone()]);
 for(const name of ['aim','fire','rifle_fire']){
  const clip=gltf.animations.find(c=>c.name===name);assert.ok(clip,name);
  mixer.stopAllAction();const action=mixer.clipAction(clip);action.play();action.paused=true;
  for(const fraction of [.1,.5,.9]){
    for(const [b,q] of rawArms)b.quaternion.copy(q);
    action.time=clip.duration*fraction;mixer.update(0);root.updateMatrixWorld(true);
    const r=correctHeldPropPose({root,rightArm:right,leftArm:left,prop,bounds,settings,scale:1,support:V(...settings.supportGrip)});
    assert.ok(r&&Number.isFinite(r.before)&&Number.isFinite(r.after));
    sumBefore+=r.before;sumAfter+=r.after;count++;
    console.log(name,fraction,'support',r.before.toFixed(3),'->',r.after.toFixed(3),'clearance remainder',r.remaining?.toFixed(3));
  }
 }
 assert.ok(sumAfter<sumBefore*.65,String(sumBefore/count)+' -> '+String(sumAfter/count));
});

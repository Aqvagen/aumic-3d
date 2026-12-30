import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
registerHooks({resolve(spec,ctx,next){return spec==='three'?{url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true}:next(spec,ctx);}});
const THREE=await import('three');
const {createArrivalAttention}=await import('../src/world/arrival-attention.js');
const room=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(r=>r.id==='loc_main');
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
function actor(id,hero){
 const desc=room.npcs.find(n=>n.id===id),node=new THREE.Group(),root=new THREE.Group(),model=new THREE.Group();
 node.position.set(desc.x,0,desc.z);node.rotation.y=desc.rot;node.add(root);root.add(model);
 const hips=new THREE.Bone(),spine=new THREE.Bone(),neck=new THREE.Bone();
 hips.name='mixamorig:Hips';spine.name='mixamorig:Spine1';neck.name='mixamorig:Neck';model.add(hips);hips.add(spine);spine.add(neck);
 const base=desc.seatPose?.facing??desc.rot,origin=desc.seatPose||desc;
 const yaw=wrap(Math.atan2(hero.x-origin.x,hero.z-origin.z)-base);
 node.userData={npcId:id,npcConversation:true,npcSeatedWork:desc.seatPose,arrivalStage:{yaw,pitch:id==='mira'?-.15:0,beat:'actual'} };
 const chr={root,model,ready:true,motionState:id==='mira'?'sit':'idle'},attention=createArrivalAttention();
 const mount=()=>{root.rotation.y=base-desc.rot;if(desc.seatPose){const dx=origin.x-desc.x,dz=origin.z-desc.z,c=Math.cos(desc.rot),s=Math.sin(desc.rot);root.position.set(c*dx-s*dz,0,s*dx+c*dz);}else root.position.set(0,0,0);};
 const tick=(n=1)=>{for(let i=0;i<n;i++){attention.restore();mount();node.updateMatrixWorld(true);attention.apply(node,chr,.05);}};
 return {desc,node,root,hips,spine,neck,chr,attention,tick,base,origin,yaw};
}
test('standing Vonom at actual normal approach faces patient fully and restores authored work root',()=>{
 const a=actor('vonom',{x:-8.1081269147253,z:-6.468053388004667});
 assert.ok(Math.abs(a.yaw)>2.5);a.tick(4);assert.ok(Math.abs(a.root.rotation.y)<Math.abs(a.yaw),'turn blends rather than snapping');
 a.tick(16);assert.ok(Math.abs(wrap(a.root.rotation.y-a.yaw))<.001);assert.equal(a.node.rotation.y,a.desc.rot);assert.equal(a.root.position.length(),0);
 a.node.userData.npcConversation=false;a.node.userData.arrivalStage={yaw:0,pitch:0,beat:null};a.tick(20);
 assert.ok(Math.abs(a.root.rotation.y)<.001);assert.equal(a.node.rotation.y,a.desc.rot);assert.ok(!a.attention.returning);
});
test('Mira actual approach acknowledges via upper body only, seat world position/yaw and pelvis stay authored',()=>{
 const a=actor('mira',{x:6.441138829505845,z:-7.750361898108179});
 assert.ok(Math.abs(a.yaw)>1.5&&Math.abs(a.yaw)<1.9);a.tick(20);
 const q=new THREE.Quaternion(),hip=a.hips.quaternion.angleTo(q),chest=a.spine.quaternion.angleTo(q),head=a.neck.quaternion.angleTo(q);
 assert.ok(hip<.0001);assert.ok(chest>.3&&chest<.75);assert.ok(head>.65&&head<1.15);
 const p=a.root.getWorldPosition(new THREE.Vector3());assert.ok(Math.hypot(p.x-a.origin.x,p.z-a.origin.z)<1e-7);
 assert.ok(Math.abs(wrap(a.node.rotation.y+a.root.rotation.y-a.origin.facing))<1e-7);
 a.node.userData.npcConversation=false;a.node.userData.arrivalStage={yaw:0,pitch:0,beat:null};a.tick(20);
 assert.ok(a.spine.quaternion.angleTo(q)<.001&&a.neck.quaternion.angleTo(q)<.001);assert.ok(!a.attention.returning);
});
test('Mira directly behind chair does not rotate mounted root or overextend head; typing transition clears layer',()=>{
 const d=room.npcs.find(n=>n.id==='mira').seatPose,a=actor('mira',{x:d.x-Math.sin(d.facing),z:d.z-Math.cos(d.facing)});a.tick(20);
 assert.ok(Math.abs(a.yaw)>3);assert.ok(Math.abs(wrap(a.root.rotation.y+a.node.rotation.y-d.facing))<1e-7);assert.ok(a.neck.quaternion.angleTo(new THREE.Quaternion())<1.15);
 a.chr.motionState='typing';a.tick();assert.ok(a.spine.quaternion.angleTo(new THREE.Quaternion())<.001);assert.ok(a.neck.quaternion.angleTo(new THREE.Quaternion())<.001);
});

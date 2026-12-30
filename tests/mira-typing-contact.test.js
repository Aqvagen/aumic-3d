import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
registerHooks({resolve(spec,ctx,next){return spec==='three'?{url:new URL('../vendor/three/three.module.js',import.meta.url).href,shortCircuit:true}:next(spec,ctx);}});
const THREE=await import('three');
const {createMiraTypingContact}=await import('../src/world/mira-typing-contact.js');
test('Mira typing lift preserves wrist lengths; no cumulative pose and exact restore',()=>{
 const root=new THREE.Group();root.rotation.y=2.78;
 const chains=[];
 for(const [side,x] of [['Left',.12],['Right',-.12]]){
  const shoulder=new THREE.Bone();root.add(shoulder);
  const fore=new THREE.Bone();fore.name='mixamorig:'+side+'ForeArm';fore.position.set(x,.75,0);shoulder.add(fore);
  const hand=new THREE.Bone();hand.position.set(0,-.06,.23);fore.add(hand);
  const tip=new THREE.Bone();tip.name='mixamorig:'+side+'HandIndex4';tip.position.set(0,-.05,.15);hand.add(tip);
  chains.push({fore,tip,hand,base:fore.quaternion.clone(),length:tip.position.length()});
 }
 const modelContact=createMiraTypingContact(root);assert.ok(modelContact);
 const worldY=n=>n.getWorldPosition(new THREE.Vector3()).y;
 root.updateMatrixWorld(true);
 const before=chains.map(c=>worldY(c.tip));
 assert.equal(modelContact.apply(1),true);
 const after=chains.map(c=>worldY(c.tip));
 assert.ok(after[0]>before[0]);assert.ok(after[1]>before[1]);
 assert.ok(after[1]-before[1]>after[0]-before[0]);
 for(let i=0;i<10;i++)modelContact.apply(1);
 chains.forEach((c,i)=>{assert.ok(Math.abs(worldY(c.tip)-after[i])<1e-8);assert.equal(c.tip.position.length(),c.length);});
 modelContact.restore();
 for(const [i,c] of chains.entries()){assert.ok(c.fore.quaternion.equals(c.base));assert.ok(Math.abs(worldY(c.tip)-before[i])<1e-8);}
 assert.equal(modelContact.apply(0),false);
 assert.equal(createMiraTypingContact(new THREE.Group()),null);
});

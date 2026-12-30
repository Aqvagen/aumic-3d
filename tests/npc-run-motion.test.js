import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.js';
import {hasNpcStride,composeNpcRifleRun,npcRunTimeScale,isVerifiedHeroRunRig,usesVerifiedHeroRifleRun} from '../src/world/npc-run-motion.js';
const q=[0,0,0,1],bend=[Math.sin(.3),0,0,Math.cos(.3)];
const track=(name,duration,values)=>new THREE.QuaternionKeyframeTrack('mixamorig'+name+'.quaternion',[0,duration],values);
const upper=['Spine','LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand'];
const stride=new THREE.AnimationClip('run_anim2',.75,[
 track('Hips',.75,[...q,...bend]),track('LeftLeg',.75,[...q,...bend]),track('RightLeg',.75,[...bend,...q]),
 ...upper.map(n=>track(n,.75,[...q,...bend]))
]);
const aim=new THREE.AnimationClip('aim',3.5,upper.map(n=>track(n,3.5,[...bend,...q])));
test('NPC-only rifle run retains full lower-body cycle and stable authored upper pose',()=>{
 const mixed=composeNpcRifleRun(stride,aim,THREE);
 assert.ok(mixed);assert.equal(mixed.duration,.75);
 for(const t of mixed.tracks){
  const source=stride.tracks.find(v=>v.name===t.name);
  assert.notEqual(t,source,'must not edit shared source tracks');
  if(/Hips|Leg/.test(t.name))assert.deepEqual(Array.from(t.values),Array.from(source.values));
  else {
   const authored=aim.tracks.find(v=>v.name===t.name);
   assert.deepEqual(Array.from(t.values.slice(0,4)),Array.from(authored.values.slice(0,4)));
   assert.deepEqual(Array.from(t.values.slice(4,8)),Array.from(authored.values.slice(0,4)));
  }
 }
 assert.equal(stride.duration,.75);assert.deepEqual(Array.from(stride.tracks[3].values.slice(4)),Array.from(new Float32Array(bend)));
});
test('Static legs or incomplete rifle baseline cannot be silently treated as a valid new run',()=>{
 const frozen=new THREE.AnimationClip('run_anim2',.75,[track('LeftLeg',.75,[...q,...q])]);
 assert.equal(hasNpcStride(frozen),false);
 assert.equal(composeNpcRifleRun(frozen,aim,THREE),null);
 assert.equal(composeNpcRifleRun(stride,new THREE.AnimationClip('bad',1,[track('Spine',1,[...q,...q])]),THREE),null);
});
test('NPC cadence responds to actual speed and avoids double enemy speed multiplier',()=>{
 assert.equal(npcRunTimeScale(undefined,.75,1.8),1);
 assert.ok(npcRunTimeScale(.2,.75,1.8)<.2);
 assert.ok(npcRunTimeScale(2.5,.75,1.8)>npcRunTimeScale(.5,.75,1.8));
 assert.equal(npcRunTimeScale(5,.75,1.8,2),npcRunTimeScale(2.5,.75,1.8,1));
 assert.equal(npcRunTimeScale(7.5,.75,1.8,3),npcRunTimeScale(2.5,.75,1.8,1));
 assert.equal(npcRunTimeScale(100,.75,1.8),1.6);
});

test('Verified hero rifle profile is restricted to Noah GG and the active pulse rifle',()=>{
 const def={id:'noa',model:{url:'./assets/models/GG_FULL_ANIM.glb'},weapon:'./assets/models/weapons/ares_arx7_sty003.glb'};
 assert.equal(isVerifiedHeroRunRig({def}),true);
 assert.equal(usesVerifiedHeroRifleRun({def}),true);
 for(const equipment of [['pulserifle',null,'handR'],['arcemitter','pulserifle','handL']])assert.equal(usesVerifiedHeroRifleRun({def,equipment}),true);
 for(const equipment of [['arcemitter',null,'handR'],['paralyzer',null,'handR'],['scattergun',null,'handR'],['shockneedler','pulserifle','handR'],['pulserifle',null,'handL'],[null,null,'handR']])assert.equal(usesVerifiedHeroRifleRun({def,equipment}),false);
 assert.equal(usesVerifiedHeroRifleRun({def:{...def,id:'test_mate'}}),false);
 assert.equal(usesVerifiedHeroRifleRun({def:{...def,model:{url:'./assets/models/other.glb'}}}),false);
 assert.equal(usesVerifiedHeroRifleRun({def:{...def,weapon:'./assets/models/weapons/hardsci_fi_rifle_mk7.glb'}}),false);
});

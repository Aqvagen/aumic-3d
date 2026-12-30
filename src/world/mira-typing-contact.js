// Mira's validated seated typing anchor has a fixed keyboard height. This
// narrow pose offset compensates the old Astronaut FBX's below-keyboard
// fingertip positions without lifting the character off her approved seat.
// Values chosen from 12 sampled real typing poses; other clips/rigs unchanged.
import * as THREE from 'three';

const PITCH={left:.18,right:.35};
const nameKey=name=>String(name||'').toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');

export function createMiraTypingContact(model,pitchBySide=PITCH){
 if(!model?.traverse)return null;
 const bones=new Map();
 model.traverse(n=>{if(n.isBone)bones.set(nameKey(n.name),n);});
 const chain=Object.entries(pitchBySide).map(([side,pitch])=>({
  fore:bones.get(side+'forearm'),tip:bones.get(side+'handindex4'),pitch,
  original:new THREE.Quaternion(),applied:false
 }));
 if(chain.some(c=>!c.fore?.parent||!c.tip))return null;
 const elbow=new THREE.Vector3(),tip=new THREE.Vector3(),axis=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);
 const parentQ=new THREE.Quaternion(),delta=new THREE.Quaternion(),worldDelta=new THREE.Quaternion();
 function restore(){
  for(const c of chain)if(c.applied){c.fore.quaternion.copy(c.original);c.applied=false;}
 }
 return {restore,apply(strength=1){
  restore();if(!(strength>0))return false;
  const blend=Math.min(1,strength);
  let changed=false;
  for(const c of chain){
   c.fore.getWorldPosition(elbow);c.tip.getWorldPosition(tip);
   axis.subVectors(tip,elbow).cross(up);
   if(axis.lengthSq()<1e-10)continue;
   axis.normalize();c.original.copy(c.fore.quaternion);c.applied=true;
   c.fore.parent.getWorldQuaternion(parentQ);
   worldDelta.setFromAxisAngle(axis,c.pitch*blend);
   // Convert the lift about the world-space elbow→fingertip plane into the
   // parent bone's local frame. No translation, scale, or muscle twist.
   delta.copy(parentQ).invert().multiply(worldDelta).multiply(parentQ);
   c.fore.quaternion.premultiply(delta).normalize();changed=true;
  }
  return changed;
 }};
}


// Fitted V2 only: follow the authored typing movement within the real key
// surface. Solve shoulder/elbow geometrically; preserve mesh bone lengths.
export function createMiraV2TypingContact(model){
 return createKeyboardContact(model,{x:5.88,z:-8.74,y:.811,left:5.61,right:6.15,
   splitLeft:5.84,splitRight:5.86,back:-8.812,front:-8.674,lean:.17});
}

// World-aligned keyboards facing +Z. Keep the side limits calibrated for
// each workstation, and solve on the actor's own sampled pose.
export function createKeyboardContact(model,keys){
 if(!model?.traverse)return null;
 const bones=new Map();model.traverse(n=>{if(n.isBone)bones.set(nameKey(n.name),n);});
 const chains=['left','right'].map(side=>({side,upper:bones.get(side+'arm'),fore:bones.get(side+'forearm'),tip:bones.get(side+'handindex4'),originalUpper:new THREE.Quaternion(),originalFore:new THREE.Quaternion(),applied:false}));
 const spine=bones.get('spine'),originalSpine=new THREE.Quaternion();let spineApplied=false;
 if(chains.some(c=>!c.upper?.parent||!c.fore?.parent||!c.tip)||!spine?.parent)return null;
 const S=new THREE.Vector3(),E=new THREE.Vector3(),T=new THREE.Vector3(),D=new THREE.Vector3(),axis=new THREE.Vector3(),radial=new THREE.Vector3(),desiredElbow=new THREE.Vector3(),desiredTip=new THREE.Vector3(),u=new THREE.Vector3(),v=new THREE.Vector3();
 const q=new THREE.Quaternion(),parentQ=new THREE.Quaternion(),local=new THREE.Quaternion();
 function rotateToward(bone,from,to,blend,limit){
  if(from.lengthSq()<1e-12||to.lengthSq()<1e-12)return;
  q.setFromUnitVectors(from.normalize(),to.normalize());
  const angle=2*Math.acos(Math.min(1,Math.abs(q.w)));
  q.slerp(new THREE.Quaternion(),1-Math.min(blend,limit/Math.max(1e-9,angle)));
  bone.parent.getWorldQuaternion(parentQ);
  local.copy(parentQ).invert().multiply(q).multiply(parentQ);
  bone.quaternion.premultiply(local).normalize();bone.updateWorldMatrix(false,true);
 }
 function restore(){if(spineApplied){spine.quaternion.copy(originalSpine);spineApplied=false;}for(const c of chains)if(c.applied){c.upper.quaternion.copy(c.originalUpper);c.fore.quaternion.copy(c.originalFore);c.applied=false;}}
 return {restore,apply(strength=1){
  restore();if(!(strength>0))return false;
  const blend=Math.min(1,strength);model.updateWorldMatrix(true,true);
  // Small natural forward lean from the seated torso, never move the root/seat.
  originalSpine.copy(spine.quaternion);spineApplied=true;
  spine.getWorldPosition(S);axis.set(keys.x-S.x,0,keys.z-S.z).normalize();
  q.setFromAxisAngle(u.set(0,1,0).cross(axis).normalize(),keys.lean*blend);
  spine.parent.getWorldQuaternion(parentQ);
  local.copy(parentQ).invert().multiply(q).multiply(parentQ);spine.quaternion.premultiply(local).normalize();spine.updateWorldMatrix(false,true);
  for(const c of chains){
   c.upper.getWorldPosition(S);c.fore.getWorldPosition(E);c.tip.getWorldPosition(T);
   const a=S.distanceTo(E),b=E.distanceTo(T);if(a<.05||b<.05)continue;
   // Keep each animated fingertip in its own half and slightly above keys.
   const left=c.side==='left';
   D.set(THREE.MathUtils.clamp(T.x,left?keys.left:keys.splitLeft,left?keys.splitRight:keys.right),
     keys.y,THREE.MathUtils.clamp(T.z,keys.back,keys.front));
   axis.subVectors(D,S);const reach=axis.length();if(reach<1e-6)continue;axis.divideScalar(reach);
   const dist=THREE.MathUtils.clamp(reach,Math.abs(a-b)+.001,a+b-.001);
   desiredTip.copy(S).addScaledVector(axis,dist);
   const along=(a*a+dist*dist-b*b)/(2*dist);
   radial.subVectors(E,S).addScaledVector(axis,-u.subVectors(E,S).dot(axis));
   if(radial.lengthSq()<1e-8)radial.set(0,-1,0).addScaledVector(axis,axis.y);
   radial.normalize();desiredElbow.copy(S).addScaledVector(axis,along).addScaledVector(radial,Math.sqrt(Math.max(0,a*a-along*along)));
   c.originalUpper.copy(c.upper.quaternion);c.originalFore.copy(c.fore.quaternion);c.applied=true;
   rotateToward(c.upper,u.subVectors(E,S),v.subVectors(desiredElbow,S),blend,.85);
   c.fore.getWorldPosition(E);c.tip.getWorldPosition(T);
   rotateToward(c.fore,u.subVectors(T,E),v.subVectors(desiredTip,E),blend,1.2);
  }
  return chains.some(c=>c.applied);
 }};
}

// Vonom V1 character-presentation only: preserve terminal gesture, align the
// active left fingertip to the authored exam-console button plane. No changes
// to the interaction capsule, routine, game state, or shared clip.
import * as THREE from 'three';
const norm=n=>String(n||'').toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
const KEYS=[-6.934,-6.826,-6.718,-6.610],Y0=1.306,Y1=1.358,Z=-8.546;
export function createVonomTerminalContact(model){
 if(!model?.traverse)return null;
 const bones=new Map();model.traverse(n=>{if(n.isBone)bones.set(norm(n.name),n)});
 const spine=bones.get('spine'),upper=bones.get('leftarm'),fore=bones.get('leftforearm'),tip=bones.get('lefthandindex4');
 if(!spine?.parent||!upper?.parent||!fore?.parent||!tip)return null;
 const original=[spine,upper,fore].map(()=>new THREE.Quaternion());let applied=false;
 const S=new THREE.Vector3(),E=new THREE.Vector3(),T=new THREE.Vector3(),D=new THREE.Vector3(),axis=new THREE.Vector3(),radial=new THREE.Vector3(),elbow=new THREE.Vector3(),target=new THREE.Vector3(),u=new THREE.Vector3(),v=new THREE.Vector3(),Q=new THREE.Quaternion(),P=new THREE.Quaternion(),L=new THREE.Quaternion(),I=new THREE.Quaternion();
 const restore=()=>{if(applied){[spine,upper,fore].forEach((b,i)=>b.quaternion.copy(original[i]));applied=false;}};
 function rotate(b,from,to,strength,cap){
  if(from.lengthSq()<1e-12||to.lengthSq()<1e-12)return;
  Q.setFromUnitVectors(from.normalize(),to.normalize());
  const angle=2*Math.acos(Math.min(1,Math.abs(Q.w)));
  Q.slerp(I,1-Math.min(strength,cap/Math.max(1e-8,angle)));
  b.parent.getWorldQuaternion(P);L.copy(P).invert().multiply(Q).multiply(P);b.quaternion.premultiply(L).normalize();b.updateWorldMatrix(false,true);
 }
 return {restore,apply(){
  restore();model.updateWorldMatrix(true,true);tip.getWorldPosition(T);
  // Only blend during the authored reaching/pressing phase; idle and withdrawal
  // stay unchanged. The nearest button preserves moving finger selection.
  const x=KEYS.reduce((a,b)=>Math.abs(T.x-a)<Math.abs(T.x-b)?a:b);
  D.set(THREE.MathUtils.clamp(T.x,x-.03,x+.03),THREE.MathUtils.clamp(T.y,Y0+.004,Y1-.004),Z+.01);
  const d=T.distanceTo(D);
  const f=THREE.MathUtils.smoothstep(.28-d,0,.11);
  if(f<.001||T.y<1.23||T.z> -8.20)return false;
  [spine,upper,fore].forEach((b,i)=>original[i].copy(b.quaternion));applied=true;
  spine.getWorldPosition(S);axis.set(D.x-S.x,0,D.z-S.z).normalize();
  Q.setFromAxisAngle(u.set(0,1,0).cross(axis).normalize(),.20*f);
  spine.parent.getWorldQuaternion(P);L.copy(P).invert().multiply(Q).multiply(P);spine.quaternion.premultiply(L).normalize();spine.updateWorldMatrix(false,true);
  upper.getWorldPosition(S);fore.getWorldPosition(E);tip.getWorldPosition(T);
  const a=S.distanceTo(E),b=E.distanceTo(T);axis.subVectors(D,S);const reach=axis.length();if(a<.05||b<.05||reach<1e-6){restore();return false;}
  axis.divideScalar(reach);const dist=THREE.MathUtils.clamp(reach,Math.abs(a-b)+.001,a+b-.001);
  target.copy(S).addScaledVector(axis,dist);const along=(a*a+dist*dist-b*b)/(2*dist);
  radial.subVectors(E,S).addScaledVector(axis,-u.subVectors(E,S).dot(axis));
  if(radial.lengthSq()<1e-8)radial.set(0,-1,0).addScaledVector(axis,axis.y);
  elbow.copy(S).addScaledVector(axis,along).addScaledVector(radial.normalize(),Math.sqrt(Math.max(0,a*a-along*along)));
  rotate(upper,u.subVectors(E,S),v.subVectors(elbow,S),f,.65);
  fore.getWorldPosition(E);tip.getWorldPosition(T);
  rotate(fore,u.subVectors(T,E),v.subVectors(target,E),f,1.02);
  return true;
 }};
}

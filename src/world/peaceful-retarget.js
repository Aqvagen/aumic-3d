import * as THREE from 'three';

// Approved motions only. Skeleton topology must already match; legacy FBX
// differs at rest, so an axis-copy is not a valid retarget. Convert once
// to the recipient rig, preserving actual segment directions and bone twist.
export function adaptPeacefulClip(clip,source,target,parents,normalName){
 if(source.errors.length||target.errors.length)throw Error('peaceful rig topology mismatch');
 const map=new Map(),root='hips';
 for(const t of clip.tracks){
   const split=t.name.lastIndexOf('.');
   map.set(normalName(t.name.slice(0,split))+t.name.slice(split),t.createInterpolant());
 }
 const identity=new THREE.Quaternion(),Q=()=>new THREE.Quaternion();
 const sRest=new Map(),tRest=new Map(),out=new Map(),children=new Map();
 for(const [n,parent] of parents){
   const s=source.joints.get(n),d=target.joints.get(n);
   sRest.set(n,(sRest.get(parent)||source.frame||identity).clone().multiply(s.quaternion).normalize());
   tRest.set(n,(tRest.get(parent)||target.frame||identity).clone().multiply(d.quaternion).normalize());
   out.set(n,[]);
   if(parent&&!children.has(parent))children.set(parent,n);
 }
 for(const side of ['left','right'])children.set(side+'hand',side+'handindex1');
 const duration=clip.duration,frames=Math.max(2,Math.ceil(duration*30)+1);
 const times=Array.from({length:frames},(_,i)=>i*duration/(frames-1));
 const hips=[],orig=map.get(root+'.position');
 const first=orig?new THREE.Vector3().fromArray(orig.evaluate(0)):new THREE.Vector3();
 const frame=target.frame.clone().invert().multiply(source.frame);
 const ratio=source.leg&&target.leg?target.leg/source.leg:1;
 for(const t of times){
   const sw=new Map(),tw=new Map();
   for(const [n,parent] of parents){
     const s=source.joints.get(n),track=map.get(n+'.quaternion');
     const local=track?Q().fromArray(track.evaluate(t)).normalize():s.quaternion;
     const sq=(sw.get(parent)||source.frame||identity).clone().multiply(local).normalize();sw.set(n,sq);
     const desired=sq.clone().multiply(sRest.get(n).clone().invert()).multiply(tRest.get(n)).normalize();
     const c=children.get(n);
     if(c){
       const sv=source.joints.get(c).position.clone(),tv=target.joints.get(c).position.clone();
       if(sv.lengthSq()>1e-9&&tv.lengthSq()>1e-9){
         sv.normalize().applyQuaternion(sq);tv.normalize().applyQuaternion(desired);
         desired.premultiply(Q().setFromUnitVectors(tv,sv)).normalize();
       }
     }
     const q=(tw.get(parent)||target.frame||identity).clone().invert().multiply(desired).normalize();
     const arr=out.get(n);
     if(arr.length&&q.dot(Q().fromArray(arr,arr.length-4))<0)q.set(-q.x,-q.y,-q.z,-q.w);
     arr.push(...q.toArray());tw.set(n,desired);
   }
   const delta=orig?new THREE.Vector3().fromArray(orig.evaluate(t)).sub(first).applyQuaternion(frame).multiplyScalar(ratio):new THREE.Vector3();
   hips.push(...delta.add(target.joints.get(root).position).toArray());
 }
 const tracks=[];
 for(const [n,values] of out)tracks.push(new THREE.QuaternionKeyframeTrack(target.joints.get(n).name+'.quaternion',times,values));
 tracks.push(new THREE.VectorKeyframeTrack(target.joints.get(root).name+'.position',times,hips));
 return new THREE.AnimationClip(clip.name,duration,tracks);
}

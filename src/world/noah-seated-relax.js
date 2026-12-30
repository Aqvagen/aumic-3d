// Industrial Noah V2 only. The actual fitted arms are too short to put
// both palms flat on the middle of the lap with the authored upright torso.
// Relax shoulders/elbows/wrists toward their own proximal thigh, without
// stretching bones or asserting actual surface contact. Preserve every
// non-arm track, original clip identity and timeline, including ground hips.
import * as THREE from 'three';

const phases=new Set(['peace_sit_idle','peace_sit_in','peace_sit_out']);
const norm=n=>String(n||'').split('.')[0].toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');
const clamp=THREE.MathUtils.clamp;
function strengthAt(name,t,duration){
 if(name==='peace_sit_idle')return 1;
 const p=duration>0?t/duration:0;
 if(name==='peace_sit_in')return THREE.MathUtils.smoothstep(p,.66,1);
 if(name==='peace_sit_out')return 1-THREE.MathUtils.smoothstep(p,0,.34);
 return 0;
}

export function createIndustrialRelaxedSeatClip(clip,model,profile,{guardLap=false}={}){
 if(!clip||!phases.has(clip.name)||!model||!profile?.joints||!(clip.duration>0))return clip;
 const bones=profile.joints, chains=['left','right'].map(side=>({
   side,upper:bones.get(side+'arm'),fore:bones.get(side+'forearm'),hand:bones.get(side+'hand'),
   tip:bones.get(side+'handindex4'),idx:bones.get(side+'handindex1'),thumb:bones.get(side+'handthumb1')
 }));
 const hipL=bones.get('leftupleg'),hipR=bones.get('rightupleg');
 const kneeL=bones.get('leftleg'),kneeR=bones.get('rightleg');
 if(guardLap&&(!kneeL||!kneeR))return clip;
 if(!hipL||!hipR||chains.some(c=>!c.upper?.parent||!c.fore?.parent||!c.hand?.parent||!c.tip||!c.idx||!c.thumb))return clip;
 const affected=new Set(chains.flatMap(c=>[c.upper,c.fore,c.hand].map(b=>norm(b.name))));
 const originalTracks=clip.tracks.filter(t=>t.name.endsWith('.quaternion')&&affected.has(norm(t.name)));
 if(originalTracks.length!==6)return clip;
 const times=[...new Set(originalTracks.flatMap(t=>Array.from(t.times)))].filter(t=>t>=0&&t<=clip.duration).sort((a,b)=>a-b);
 if(times[0]!==0)times.unshift(0);if(times.at(-1)<clip.duration)times.push(clip.duration);
 const out=new Map(originalTracks.map(t=>[norm(t.name),[]]));
 const saved=[];model.traverse(n=>{saved.push({n,p:n.position.clone(),q:n.quaternion.clone(),s:n.scale.clone()});});
 const mix=new THREE.AnimationMixer(model),action=mix.clipAction(clip).setLoop(THREE.LoopOnce,1);
 action.clampWhenFinished=true;action.play();
 const up=new THREE.Vector3(0,1,0),across=new THREE.Vector3(),front=new THREE.Vector3(),sideAxis=new THREE.Vector3();
 const S=new THREE.Vector3(),E=new THREE.Vector3(),W=new THREE.Vector3(),D=new THREE.Vector3(),axis=new THREE.Vector3(),radial=new THREE.Vector3(),elbow=new THREE.Vector3(),target=new THREE.Vector3();
 const u=new THREE.Vector3(),v=new THREE.Vector3(),finger=new THREE.Vector3(),wantedFinger=new THREE.Vector3(),palm=new THREE.Vector3(),wantedPalm=new THREE.Vector3(),cross=new THREE.Vector3();
 const Q=new THREE.Quaternion(),P=new THREE.Quaternion(),L=new THREE.Quaternion();
 const rotate=(bone,q)=>{bone.parent.getWorldQuaternion(P);L.copy(P).invert().multiply(q).multiply(P);bone.quaternion.premultiply(L).normalize();bone.updateWorldMatrix(false,true);};
 const turn=(bone,from,to)=>{if(from.lengthSq()<1e-12||to.lengthSq()<1e-12)return;Q.setFromUnitVectors(from.normalize(),to.normalize());rotate(bone,Q);};
 try{
  for(const t of times){
   mix.setTime(Math.min(t,Math.max(0,clip.duration-1e-6)));model.updateWorldMatrix(true,true);
   const strength=strengthAt(clip.name,t,clip.duration);
   across.subVectors(hipL.getWorldPosition(u),hipR.getWorldPosition(v));across.y=0;across.normalize();front.crossVectors(across,up).normalize();
   if(strength>0&&across.lengthSq()>.9&&front.lengthSq()>.9)for(const c of chains){
    const originals=[c.upper,c.fore,c.hand].map(b=>b.quaternion.clone());
    sideAxis.copy(across).multiplyScalar(c.side==='left'?1:-1);
    c.upper.getWorldPosition(S);c.fore.getWorldPosition(E);c.hand.getWorldPosition(W);
    const a=S.distanceTo(E),b=E.distanceTo(W);if(a<.05||b<.05)continue;
    // Reachable wrist below the shoulder, near its own hip; relative to
    // actual limb length rather than a world coordinate or furniture ID.
    D.copy(S).addScaledVector(up,-.92*(a+b)).addScaledVector(front,.060).addScaledVector(sideAxis,.025);
    // Aegis's own proximal thigh, not Noah's hand location. Leave armor
    // clearance and clamp to the real arm reach; do not move the pelvis.
    if(guardLap){
      const h=(c.side==='left'?hipL:hipR).getWorldPosition(u);
      const k=(c.side==='left'?kneeL:kneeR).getWorldPosition(v);
      D.copy(h).lerp(k,.21).addScaledVector(up,.32*(a+b)).addScaledVector(sideAxis,.10*(a+b));
    }
    axis.subVectors(D,S);const reach=axis.length();if(reach<1e-6)continue;axis.divideScalar(reach);
    const dist=clamp(reach,Math.abs(a-b)+.002,a+b-.008);
    target.copy(S).addScaledVector(axis,dist);const along=(a*a+dist*dist-b*b)/(2*dist);
    radial.copy(sideAxis).multiplyScalar(.65).addScaledVector(front,-.76);
    radial.addScaledVector(axis,-radial.dot(axis));if(radial.lengthSq()<1e-8)continue;radial.normalize();
    elbow.copy(S).addScaledVector(axis,along).addScaledVector(radial,Math.sqrt(Math.max(0,a*a-along*along)));
    turn(c.upper,u.subVectors(E,S),v.subVectors(elbow,S));
    c.fore.getWorldPosition(E);c.hand.getWorldPosition(W);
    turn(c.fore,u.subVectors(W,E),v.subVectors(target,E));
    // Fingers point down/forward toward the proximal thigh edge. Palm:
    // mirror the anatomical normal for the right hand; keep finger curls.
    c.hand.getWorldPosition(W);c.tip.getWorldPosition(u);finger.subVectors(u,W).normalize();
    wantedFinger.copy(up).multiplyScalar(-.91).addScaledVector(front,.35).addScaledVector(sideAxis,-.15).normalize();
    if(guardLap){
      const h=(c.side==='left'?hipL:hipR).getWorldPosition(u);
      const k=(c.side==='left'?kneeL:kneeR).getWorldPosition(v);
      wantedFinger.subVectors(k,h).normalize().addScaledVector(up,-.32).normalize();
    }
    turn(c.hand,finger,wantedFinger);
    c.hand.getWorldPosition(W);c.tip.getWorldPosition(u);finger.subVectors(u,W).normalize();
    c.idx.getWorldPosition(u);c.thumb.getWorldPosition(v);palm.crossVectors(u.sub(W),v.sub(W)).multiplyScalar(c.side==='left'?1:-1);
    palm.addScaledVector(finger,-palm.dot(finger));
    wantedPalm.copy(sideAxis).negate().addScaledVector(finger,sideAxis.dot(finger));
    if(guardLap)wantedPalm.copy(up).negate().addScaledVector(finger,up.dot(finger));
    if(palm.lengthSq()>1e-8&&wantedPalm.lengthSq()>1e-8){
      palm.normalize();wantedPalm.normalize();
      const angle=Math.atan2(finger.dot(cross.crossVectors(palm,wantedPalm)),clamp(palm.dot(wantedPalm),-1,1));
      Q.setFromAxisAngle(finger,clamp(angle,-1.10,1.10));rotate(c.hand,Q);
    }
    if(strength<1){[c.upper,c.fore,c.hand].forEach((bone,i)=>bone.quaternion.slerp(originals[i],1-strength).normalize());c.upper.updateWorldMatrix(false,true);}
   }
   for(const c of chains)for(const b of [c.upper,c.fore,c.hand]){
    const values=out.get(norm(b.name)),q=b.quaternion.clone();if(values.length>=4){
     const i=values.length-4;if(q.x*values[i]+q.y*values[i+1]+q.z*values[i+2]+q.w*values[i+3]<0)q.set(-q.x,-q.y,-q.z,-q.w);
    }values.push(...q.toArray());
   }
  }
 }finally{
   mix.stopAllAction();mix.uncacheRoot(model);
   for(const {n,p,q,s} of saved){n.position.copy(p);n.quaternion.copy(q);n.scale.copy(s);}model.updateWorldMatrix(true,true);
 }
 const tracks=clip.tracks.map(t=>out.has(norm(t.name))&&t.name.endsWith('.quaternion')?new THREE.QuaternionKeyframeTrack(t.name,times,out.get(norm(t.name)),t.getInterpolation()):t.clone());
 return new THREE.AnimationClip(clip.name,clip.duration,tracks,clip.blendMode);
}

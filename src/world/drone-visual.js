// Presentation-only fictional NPC model. No gameplay movement or physics.
export const ARES_PHANTOM_VISUAL_URL='assets/models/enemies/ares_phantom/ares_phantom_marking_v3.glb';
export const LEGACY_DRONE_VISUAL_URL='assets/props-code/enemy-drone.js';
export function isAresPhantomVisual(url){
 return typeof url==='string'&&url.replace(/^\.\//,'')===ARES_PHANTOM_VISUAL_URL;
}
// Existing embedded body idle/hit/deactivate plus one original stylized
// action cue. Only the rigid visual child moves; parent/root stay untouched.
export function droneVisualClips(THREE,root,authored){
 const visual=root.getObjectByName('Phantom_Visual');
 if(!visual||!['idle','hit','deactivate'].every(n=>authored?.some(c=>c.name===n)))throw Error('Incomplete ARES Phantom visual asset');
 const clips=authored.filter(c=>c.name!=='fire');
 const times=[0,.075,.16,.28],base=visual.position.clone(),q=visual.quaternion.clone(),axis=new THREE.Vector3(1,0,0);
 const positions=[],rotations=[];
 // A brief stylized whole-body response to the existing video-game action;
 // purely interpolated presentation, not any physical/weapon calculation.
 for(const [dy,tilt] of [[0,0],[.038,-.075],[.014,.033],[0,0]]){
  positions.push(base.x,base.y+dy,base.z);
  rotations.push(...q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(axis,tilt)).normalize().toArray());
 }
 clips.push(new THREE.AnimationClip('fire',times.at(-1),[
  new THREE.VectorKeyframeTrack(visual.name+'.position',times,positions),
  new THREE.QuaternionKeyframeTrack(visual.name+'.quaternion',times,rotations)
 ]));
 return clips;
}
export function createDroneVisualPresentation(root,authored,THREE){
 const mixer=new THREE.AnimationMixer(root),clips=droneVisualClips(THREE,root,authored);
 const actions=Object.fromEntries(clips.map(c=>[c.name,mixer.clipAction(c)]));
 actions.death=actions.deactivate;actions.hitCrouch=actions.hit;
 const idle=actions.idle;idle.setLoop(THREE.LoopRepeat,Infinity).play();
 const state={mixer,actions,idle,current:idle,hold:false};
 mixer.addEventListener('finished',e=>{
  if(e.action!==state.current||e.action===idle||state.hold)return;
  e.action.stop();
  idle.reset().setLoop(THREE.LoopRepeat,Infinity).fadeIn(.12).play();
  state.current=idle;
 });
 return state;
}

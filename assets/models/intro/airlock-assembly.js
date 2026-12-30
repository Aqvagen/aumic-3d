// Camera-facing SolTrans dock set, independent of gameplay room/caches.
// Integration: load(path, signal) -> dedicated GLTF {scene, animations}.
// Returns {airlock, animate(seconds), stop()}; caller owns successful root disposal.
import * as T from 'three';
import {cloneSkinned as cloneRig} from '../../../src/world/skinned.js';
import {computeSkinnedBounds} from '../../../src/world/skin-bounds.js';

export const AIRLOCK_ASSETS=Object.freeze({
  shell:'assets/r7slice.glb',
  hatch:'assets/models/props/mag-lock-airlock-hatch.glb',
  checkpoint:'assets/models/props/arrival-checkpoint-kiosk.glb',
  bench:'assets/models/props/tubular-transport-benches.glb',
  crew:'assets/models/characters/soltrans/soltrans_autorig.glb',
});
export const AIRLOCK_DURATION=11; // 8 s passenger exit + 3 s handoff
export const AIRLOCK_BLOCKING=Object.freeze({
  doorOpen:1.8,
  crew:{x:-1.68,z:2.25,yaw:Math.PI*.45},
  passengers:[
    {x:-.42,z:-1.1,delay:.92},
    {x:.42,z:-2.25,delay:1.65},
  ],
  speed:1.10,
});
export function airlockSample(seconds){
  const t=Math.max(0,Math.min(AIRLOCK_DURATION,Number(seconds)||0));
  return {doorTime:Math.min(t,AIRLOCK_BLOCKING.doorOpen),crewTime:t,
    passengers:AIRLOCK_BLOCKING.passengers.map(p=>{
      const elapsed=Math.max(0,t-p.delay);
      return {...p,z:p.z+elapsed*AIRLOCK_BLOCKING.speed,walkTime:elapsed,walking:t>=p.delay};
    })};
}
function release(root){
  const resources=new Set(),images=new Set();
  root.traverse(node=>{
    if(node.geometry)resources.add(node.geometry);
    if(node.skeleton)resources.add(node.skeleton);
    for(const mat of [].concat(node.material||[])){
      resources.add(mat);
      for(const value of Object.values(mat))if(value?.isTexture){
        resources.add(value);
        if(value.image?.close)images.add(value.image);
      }
    }
  });
  for(const resource of resources)resource.dispose?.();
  for(const image of images)image.close();
  root.clear();
}
function clipNamed(asset,name){
  const clip=asset.animations.find(a=>a.name===name);
  if(!clip||!Number.isFinite(clip.duration)||clip.duration<=0)throw Error('Missing airlock clip: '+name);
  return clip;
}
function setPlayerPose(model){
  // Match gameplay's bind-space normalization; update AttachedBindMode first.
  model.updateMatrixWorld(true);
  model.traverse(node=>{if(node.isSkinnedMesh){computeSkinnedBounds(node);node.frustumCulled=false;}});
  const box=new T.Box3().setFromObject(model),size=box.getSize(new T.Vector3()),center=box.getCenter(new T.Vector3());
  if(!Number.isFinite(size.y)||size.y<.1||size.y>4)throw Error('Unexpected SolTrans rig height '+size.y);
  model.scale.setScalar(1.8/size.y);
  model.position.set(-center.x*model.scale.x,0,-center.z*model.scale.z);
  model.updateMatrixWorld(true);
  model.position.y-=new T.Box3().setFromObject(model).min.y;
  model.updateMatrixWorld(true);
}
function action(mixers,root,clip,{once=false}={}){
  const mixer=new T.AnimationMixer(root),a=mixer.clipAction(clip);
  a.setLoop(once?T.LoopOnce:T.LoopRepeat,once?1:Infinity);
  a.clampWhenFinished=once;
  a.play();mixers.push(mixer);
  // Reset action on a backwards seek so a completed door can be replayed.
  let prior=-1;
  return time=>{
    if(time<prior){a.reset();a.play();}
    mixer.setTime(time);prior=time;
  };
}
function mount(root,object,x,z,yaw=0){
  const holder=new T.Group();
  holder.position.set(x,0,z);holder.rotation.y=yaw;holder.add(object);
  root.add(holder);return holder;
}
function shellPiece(source,name){
  const piece=source.getObjectByName(name);
  if(!piece)throw Error('Missing airlock shell piece: '+name);
  return piece.clone(true);
}
export async function createDockAirlock({load,signal}){
  const airlock=new T.Group(),mixers=[],assets={};
  airlock.name='SolTrans_Cinematic_Airlock';
  let stopped=false,closed=false;
  function stop(){
    if(stopped)return;stopped=true;
    for(const mixer of mixers){mixer.stopAllAction();mixer.uncacheRoot(mixer.getRoot());}
    mixers.length=0;
  }
  try{
    await Promise.all(Object.entries(AIRLOCK_ASSETS).map(async([name,path])=>{
      const asset=await load(path,signal);
      if(closed||signal?.aborted){release(asset.scene);return;}
      assets[name]=asset;
      // Retain each owned source root so normal stage disposal includes even unused parts.
      asset.scene.visible=false;airlock.add(asset.scene);
    }));
    signal?.throwIfAborted();
    const shell=assets.shell.scene;
    // R7Slice source floor z=2.714..5.274. Tile it without scaling.
    for(let i=-2;i<=3;i++){
      const floor=shellPiece(shell,'R7Floor');floor.position.z+=i*2.56-2.714;airlock.add(floor);
    }
    // R7Slice wall strips z=2.221..5.745; reuse original industrial surfaces.
    for(let i=-1;i<=2;i++)for(const name of ['R7Left','R7Right']){
      const wall=shellPiece(shell,name);wall.position.z+=i*3.524-2.221;airlock.add(wall);
    }
    const portal=shellPiece(shell,'R7Wall');portal.position.z-=5.35;airlock.add(portal);
    // Actual hatch min/max width [-1.46,1.22], floor Y=0. Center jambs at X=0.
    assets.hatch.scene.visible=true;assets.hatch.scene.position.set(.12,0,0);
    const doorAction=action(mixers,assets.hatch.scene,clipNamed(assets.hatch,'AirlockHatch_Open'),{once:true});
    assets.checkpoint.scene.visible=true;mount(airlock,assets.checkpoint.scene,-1.65,1.25,Math.PI*.5);
    // Bench along the wall, outside the through lane. No added gameplay collider.
    assets.bench.scene.visible=true;mount(airlock,assets.bench.scene,-1.72,5.1,Math.PI*.5);
    const rig=assets.crew.scene;
    setPlayerPose(rig);
    const crewClip=clipNamed(assets.crew,'Thoughtful Head Nod');
    // Exact case matters: source capitalized Idle has a doubled root-height transform.
    const idleClip=clipNamed(assets.crew,'idle');
    const walkClip=clipNamed(assets.crew,'walking');
    const crewModel=cloneRig(rig);crewModel.visible=true;
    mount(airlock,crewModel,AIRLOCK_BLOCKING.crew.x,AIRLOCK_BLOCKING.crew.z,AIRLOCK_BLOCKING.crew.yaw);
    const crewAction=action(mixers,crewModel,crewClip);
    const passengers=AIRLOCK_BLOCKING.passengers.map(p=>{
      const model=cloneRig(rig);model.visible=true;
      const root=mount(airlock,model,p.x,p.z,0);
      // One mixer for movement and waiting; no separate duplicate rig download.
      const mixer=new T.AnimationMixer(model);mixers.push(mixer);
      const idle=mixer.clipAction(idleClip),walk=mixer.clipAction(walkClip);
      idle.play();let moving=false,prior=-1;
      return {root,sample(s){
        if((s.walking!==moving)||s.walkTime<prior){
          idle.stop();walk.stop();(s.walking?walk:idle).reset().play();moving=s.walking;
        }
        mixer.setTime(s.walking?s.walkTime:0);prior=s.walkTime;
      }};
    });
    function animate(seconds){
      if(stopped)return;
      const sample=airlockSample(seconds);
      doorAction(sample.doorTime);crewAction(sample.crewTime);
      passengers.forEach((p,i)=>{const s=sample.passengers[i];p.root.position.z=s.z;p.sample(s);});
    }
    animate(0);
    return {airlock,animate,stop};
  }catch(error){closed=true;stop();release(airlock);throw error;}
}

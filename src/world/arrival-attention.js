import * as THREE from 'three';

const clamp=(x,limit)=>Math.min(limit,Math.max(-limit,x));
const transitions=new Set(['sitIn','sitOut','sitToType','typeToSit']);

// A reversible layer over the sampled clip, independent of bone rest axes.
// Restore before the next mixer evaluation, even if the clip has no head keys.
export function createArrivalAttention(){
  let model=null,torso=null,head=null,beat=null,time=1,body=0,look=0,pitch=0;
  const q=new THREE.Quaternion(),parent=new THREE.Quaternion(),axis=new THREE.Vector3();
  const joint=bone=>({bone,base:new THREE.Quaternion(),applied:false});
  function bind(next){
    model=next;
    const bones=new Map();
    model?.traverse?.(b=>{
      if(b.isBone)bones.set(b.name.split(/[|/:]/).pop().toLowerCase().replace(/^mixamorig/,''),b);
    });
    torso=joint(bones.get('spine1')||bones.get('spine'));
    head=joint(bones.get('neck')||bones.get('head'));
  }
  function rotate(j,yaw,pitch,facing){
    const b=j.bone;
    if(!b?.parent||Math.abs(yaw)+Math.abs(pitch)<.0001)return;
    j.base.copy(b.quaternion);j.applied=true;
    b.parent.getWorldQuaternion(parent);
    parent.invert();
    axis.set(0,1,0).applyQuaternion(parent);
    b.quaternion.premultiply(q.setFromAxisAngle(axis,yaw));
    if(pitch){
      axis.set(Math.cos(facing),0,-Math.sin(facing)).applyQuaternion(parent);
      b.quaternion.premultiply(q.setFromAxisAngle(axis,pitch));
    }
  }
  function release(j){
    if(j?.applied){j.bone.quaternion.copy(j.base);j.applied=false;}
  }
  function restore(){release(head);release(torso);}
  function reset(){restore();body=look=pitch=0;beat=null;time=1;}
  return {
    restore,reset,
    get returning(){return Math.abs(body)+Math.abs(look)>.015;},
    facing(yaw){return Math.abs(yaw-body-look)<.4;},
    apply(node,chr,dt){
      const d=node.userData,s=d.arrivalStage;
      if(!s||!chr.ready||d.npcMoving||d.npcBattleCivilian||d.npcBattleDead||
        transitions.has(chr.motionState)||chr.motionState==='typing'||chr.motionState==='terminalCode'){
        reset();return;
      }
      if(!s.beat&&!s.yaw&&!s.pitch&&!look&&!body&&!pitch){beat=null;time=1;return;}
      if(model!==chr.model){reset();bind(chr.model);}
      const step=Math.min(.1,Math.max(0,dt));
      if(s.beat&&s.beat!==beat)time=0;
      beat=s.beat;
      time=beat?Math.min(1,time+step/.55):1;
      // The eyes/head lead. At a desk the pelvis stays over the seat;
      // standing actors can turn further on the spot to leave the console.
      const seated=!!(d.npcSeatedWork||d.npcSeatPlacement);
      const target=clamp(s.yaw,d.npcConversation?Math.PI:1.14);
      // A standing doctor must acknowledge the patient with his whole body,
      // rather than leaving a ~40-degree torso mismatch at the terminal.
      // Keep the authored interaction node/yaw intact; this local visual root
      // smoothly returns before terminal contact resumes. Seated workers never pivot.
      const standingDoctor=!seated&&d.npcConversation&&d.npcId==='vonom';
      const pivot=seated?0:standingDoctor?target:clamp(target*.76,2.35);
      body+=clamp(pivot-body,step*(standingDoctor?6:4.8));
      look+=clamp(clamp(target-body,seated?1.63:1.02)-look,step*6);
      pitch+=clamp(s.pitch-pitch,step*1.15);
      chr.root.rotation.y+=body; // builder has just placed the root on its authored mount
      const chest=look*.41;
      const facing=node.rotation.y+chr.root.rotation.y+look;
      rotate(torso,chest,0,facing);
      const nod=time<1 ? .095*Math.sin(Math.PI*time)**2 : 0;
      rotate(head,look-chest,pitch+nod,facing);
    }
  };
}

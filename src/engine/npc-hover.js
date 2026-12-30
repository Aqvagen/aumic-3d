// Same hit-to-tag resolution for hover and actual clicks. Skip hidden/no-pick ancestry.
export function pickInteractiveTag(hits, interactions) {
  for(const hit of hits||[]){
    let valid=true;
    for(let o=hit.object;o;o=o.parent)if(o.visible===false||o.userData?.noPick===true){valid=false;break;}
    if(!valid)continue;
    for(let o=hit.object;o;o=o.parent){
      const tag=o.userData?.tag,root=tag&&interactions[tag];
      if(root&&root.visible!==false)return tag;
    }
  }
  return null;
}
// No timer/render pass. Caller reuses the existing frame tick, but raycasts only
// on dirty pointer coordinates or known-target/scene motion, at most 6.25 Hz.
export function createNpcHoverTracker({pick,describe,motion,sceneMotion,show,blocked,now=()=>performance.now(),interval=160}){
  let pointer=null,target=null,dirty=false,last=-Infinity,signature=null,sceneSignature=null,touchUntil=0;
  function clear(){if(pointer||target)show(null);pointer=null;target=null;dirty=false;signature=null;sceneSignature=null;touchUntil=0;}
  function move(x,y){if(blocked()){clear();return;}if(!pointer||pointer.x!==x||pointer.y!==y||touchUntil){pointer={x,y};dirty=true;touchUntil=0;}}
  function touch(tag,x,y){
    if(blocked()){clear();return;}
    const desc=describe(tag);if(!desc){clear();return;}
    pointer={x,y};target=tag;dirty=false;touchUntil=now()+2200;signature=null;sceneSignature=sceneMotion?sceneMotion():null;show({...desc,x,y});
  }
  function refresh(){
    if(!pointer)return;
    if(blocked()){clear();return;}
    const time=now();if(touchUntil&&time>=touchUntil){clear();return;}
    if(time-last<interval)return;last=time;
    if(touchUntil){const d=describe(target);if(!d){clear();return;}show({...d,...pointer});return;}
    const changed=target&&motion(target)!==signature;
    let sceneChanged=false;
    if(!target&&!dirty&&sceneMotion){
      const nextScene=sceneMotion();
      if(nextScene!==sceneSignature){sceneChanged=true;sceneSignature=nextScene;}
    }
    if(dirty||changed||sceneChanged){
      dirty=false;target=pick(pointer.x,pointer.y);signature=target?motion(target):null;
      if(sceneMotion&&!sceneChanged) sceneSignature=sceneMotion();
    }
    const d=target&&describe(target);if(!d){target=null;signature=null;show(null);return;}
    show({...d,...pointer});
  }
  return {move,touch,refresh,clear};
}


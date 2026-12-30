// Stable-key, mouse-only gesture. The caller owns DOM capture and the real
// saved order; this state machine never invokes a slot action.
export function createSkillbarDrag({canStart,canReorder=()=>true,owner,canDrop,onStart,onHover,onDrop,onEnd,threshold=6,clock=()=>performance.now()}){
 let gesture=null,suppressUntil=0;
 const valid=()=>!!gesture&&canStart()&&owner()===gesture.owner&&!!canReorder()===gesture.reorderAllowed;
 function finish(cancelled=false){
  const g=gesture;if(!g)return false;
  gesture=null;
  if(g.active){suppressUntil=clock()+500;onEnd?.(g,cancelled);}
  return g.active;
 }
 return {
  get active(){return !!gesture?.active;},
  get reordering(){return !!(gesture?.active&&gesture.reorderAllowed);},
  get pending(){return !!gesture;},
  get source(){return gesture?.key??null;},
  get pointer(){return gesture?.pointerId??null;},
  clearClick(){suppressUntil=0;},
  consumeClick(e){
   if(!e||e.detail===0)return false;
   if(gesture?.active||suppressUntil>clock()){suppressUntil=0;return true;}
   return false;
  },
  press(e,key){
   if(gesture||!key||!canStart()||e.pointerType!=='mouse'||e.button!==0||e.isPrimary===false)return false;
   const member=owner();if(!member)return false;
   suppressUntil=0;gesture={key,owner:member,pointerId:e.pointerId,x:e.clientX,y:e.clientY,active:false,reorderAllowed:!!canReorder()};
   return true;
  },
  move(e){
   if(!gesture||e.pointerId!==gesture.pointerId)return false;
   if(!valid()||e.buttons===0)return finish(true);
   if(!gesture.active){
    if(Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)<threshold)return false;
    const g=gesture;g.active=true;
    onStart?.(g);
    if(gesture!==g||!valid()){finish(true);return true;}
   }
   if(gesture.reorderAllowed)onHover?.(gesture,e);return true;
  },
  release(e,target){
   if(!gesture||e.pointerId!==gesture.pointerId)return false;
   if(!gesture.active)return finish();
   const g=gesture;
   if(valid()&&g.reorderAllowed&&target&&target!==g.key&&canDrop(g.key,target)){
    // Keep active during the existing guarded persistence callback.
    onDrop?.(g.key,target);
   }
   finish(!valid());return true;
  },
  cancel(pointerId){
   if(!gesture||pointerId!==undefined&&pointerId!==gesture.pointerId)return false;
   return finish(true);
  },
  validate(){if(gesture&&!valid())finish(true);}
 };
}

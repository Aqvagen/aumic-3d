// Scoped wheel handling for the narrow Journal list. Runtime proved this
// list receives noncancelable wheels without native movement, although a plain
// overflow control works. Preserve native scrolling when it does move.
export function bindJournalListWheel(list,isActive,raf=globalThis.requestAnimationFrame){
  let pending=null;
  const move=delta=>{
    const limit=Math.max(0,list.scrollHeight-list.clientHeight);
    list.scrollTop=Math.max(0,Math.min(limit,list.scrollTop+delta));
  };
  const handler=e=>{
    if(!isActive()||e.defaultPrevented||e.ctrlKey||!Number.isFinite(e.deltaY)||!e.deltaY)return;
    if(Math.abs(e.deltaX||0)>Math.abs(e.deltaY))return;
    if(list.scrollHeight<=list.clientHeight)return;
    const unit=e.deltaMode===2?list.clientHeight:e.deltaMode===1?16:1,delta=e.deltaY*unit;
    if(e.cancelable){
      pending=null;e.preventDefault();move(delta);return;
    }
    if(typeof raf!=='function')return;
    // Noncancelable events may be handled by the compositor. Wait two frames;
    // only recover an input for which there was no native scroll movement.
    if(pending){pending.delta+=delta;return;}
    const batch=pending={origin:list.scrollTop,delta};
    raf(()=>raf(()=>{
      if(pending!==batch)return;
      pending=null;
      if(list.isConnected!==false&&isActive()&&list.scrollTop===batch.origin)move(batch.delta);
    }));
  };
  list.addEventListener('wheel',handler,{passive:false});
  return handler;
}

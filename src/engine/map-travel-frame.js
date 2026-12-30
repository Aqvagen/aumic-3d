// One destination frame acknowledgement, supplied only after a successful
// composer render. Timeout is recovery, never evidence of a rendered frame.
export function createMapTravelFrameGate({
  doc=globalThis.document,win=globalThis.window,
  delay=setTimeout,clear=clearTimeout,maxMs=10000
}={}){
  let pending=null;
  function finish(result){
    const request=pending;if(!request)return false;pending=null;
    if(request.timer!==null)clear(request.timer);
    doc?.removeEventListener('visibilitychange',onVisibility);
    win?.removeEventListener('pagehide',onPageHide);
    request.resolve(result);return true;
  }
  function onVisibility(){if(doc?.hidden)finish('hidden');}
  function onPageHide(){finish('pagehide');}
  return {
    get pending(){return pending!==null;},
    wait(roomId){
      if(pending)return Promise.resolve('busy');
      if(typeof roomId!=='string'||!roomId)return Promise.resolve('invalid');
      if(doc?.hidden)return Promise.resolve('hidden');
      return new Promise(resolve=>{
        pending={roomId,resolve,timer:null};
        doc?.addEventListener('visibilitychange',onVisibility);
        win?.addEventListener('pagehide',onPageHide);
        pending.timer=delay(()=>finish('timeout'),maxMs);
      });
    },
    submit(roomId){return pending?.roomId===roomId&&finish('rendered');},
    cancel(){return finish('cancelled');}
  };
}

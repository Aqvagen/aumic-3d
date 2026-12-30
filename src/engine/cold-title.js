// Normal title now defers initial scene startup. Explicit lazyTitle=1 remains
// compatible; loadTrace=1 is diagnostic only. lazyTitle=0 and other queries (direct demo/dev/editor,
// coop/capture/play) retain the proven eager startup path.
export function shouldDeferInitialScene(href){
  try{const q=new URL(href,'http://local.invalid').searchParams;
    if(q.get('loadTrace')==='1')q.delete('loadTrace');
    return [...q].length===0||([...q].length===1&&q.get('lazyTitle')==='1');
  }catch{return false;}
}
const engineActions=new Set(['new','continue','load','settings']);
// One startup and at most one deferred action. A cancelled action is never
// replayed after startup; a failed engine evaluation needs a page reload.
export function createColdTitleGate({onStart=()=>{},onSettled=()=>{},dispatch=()=>{}}={}){
  let phase='idle',pending=null,requestStartup;
  const requested=new Promise(resolve=>{requestStartup=resolve;});
  const gate={
    requested,
    get phase(){return phase;},
    request(action){
      if(phase==='ready')return false;
      if(phase==='loading'||phase==='failed')return true;
      if(!engineActions.has(action))return false;
      if(phase==='idle'){
        phase='loading';pending=action;
        const shown=onStart();
        if(shown && typeof shown.then==='function')shown.then(()=>{if(phase==='loading')requestStartup();},()=>gate.fail());
        else requestStartup();
      }
      return true;
    },
    cancel(){
      if(phase!=='loading'||pending===null)return false;
      pending=null;return true;
    },
    complete(){
      if(phase!=='loading')return false;
      phase='ready';const action=pending;pending=null;onSettled();
      if(action!==null)dispatch(action);
      return true;
    },
    fail(){
      if(phase!=='loading')return false;
      phase='failed';pending=null;onSettled();return true;
    }
  };
  return gate;
}

// The first frame opportunity precedes deferred WebGL startup; the second
// lets the opaque cover paint. A background tab is not allowed to deadlock.
export function afterColdTitlePaint({raf=requestAnimationFrame,cancel=cancelAnimationFrame,
  delay=setTimeout,clear=clearTimeout,maxMs=160}={}){
  return new Promise(resolve=>{
    let first=null,second=null,timer=null,done=false;
    const finish=()=>{if(done)return;done=true;if(first!==null)cancel(first);if(second!==null)cancel(second);if(timer!==null)clear(timer);resolve();};
    timer=delay(finish,maxMs);
    first=raf(()=>{first=null;if(!done)second=raf(()=>{second=null;finish();});});
  });
}

// Ready means both the initialized engine and its actual hero loader have
// reported completion. Entering a campaign is a separate cover until the
// first real rendered, restored scene. No timer is a readiness signal.
export function createColdTitlePresentation({show,hide,dispatchReady}={}){
  let phase='title',engine=false,hero=false;
  const maybeReady=()=>{
    if(phase!=='initial'||!engine||!hero)return false;
    phase='ready';dispatchReady();
    if(phase==='ready')hide(); // New allocation/Settings/Load or cancelled action
    return true;
  };
  return {
    get phase(){return phase;},
    get blockingEntry(){return phase==='entry'||phase==='failed';},
    start(){if(phase!=='title')return false;phase='initial';show('boot.loading');return true;},
    stage(label){if(phase==='initial')show(label);},
    engineReady(){engine=true;return maybeReady();},
    heroReady(){hero=true;return maybeReady();},
    beginEntry(){if(phase!=='ready')return false;phase='entry';show('boot.cold_entry');return true;},
    frameReady(ready){if(phase!=='entry'||!ready)return false;phase='complete';hide();return true;},
    fail(){if(!['initial','entry'].includes(phase))return false;phase='failed';return true;}
  };
}

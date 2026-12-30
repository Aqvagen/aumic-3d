// Local, opt-in diagnostics. No logging, persistence, network requests or
// renderer queries. report() describes CPU-side preparation/submission only.
export function createModelLoadTrace({
  now=()=>performance.now(),
  resourceEntries=name=>performance.getEntriesByName(name,'resource'),
  base=globalThis.document?.baseURI || globalThis.location?.href,
  maxEvents=256,maxPending=64
}={}) {
  let generation=0, nextId=0, dropped=0,lastFrame=null,frameCount=0,over50=0,lastSceneKey=null;
  const frameGaps=[],sceneGenerations=new WeakMap();
  let nextSceneGeneration=0;
  const events=[], pending=new Map(), firstFrames=[];
  const add=row=>{
    if(events.length>=maxEvents){events.shift();dropped++}
    events.push(row);
  };
  const active=token=>token?.generation===generation;
  const mark=(token,phase,detail={})=>{
    if(!active(token))return;
    const at=now();
    add({...token.detail,...detail,id:token.id,kind:token.kind,phase,atMs:at,elapsedMs:at-token.started});
  };
  function begin(kind,detail={}){
    const token={id:++nextId,kind,detail,started:now(),generation};
    mark(token,'begin');return token;
  }
  function event(kind,detail={}){mark({id:++nextId,kind,detail,started:now(),generation},'observed')}
  function resource(token,url){
    if(!active(token))return null;
    try{
      const href=new URL(url,base).href;
      // A resolved template or Three byte-cache can have an old entry with
      // this same URL. Never attribute a previous request to the new load.
      const row=resourceEntries(href).filter(e=>e.startTime>=token.started&&e.responseEnd>=e.startTime).at(-1);
      if(!row)return null;
      const safe=v=>Number.isFinite(v)&&v>=0?v:null;
      return {startMs:safe(row.startTime),responseStartMs:safe(row.responseStart),
        responseEndMs:safe(row.responseEnd),durationMs:safe(row.duration),
        transferBytes:safe(row.transferSize),encodedBytes:safe(row.encodedBodySize),decodedBytes:safe(row.decodedBodySize)};
    }catch{return null}
  }
  function attach(token,object,fallback=false){
    if(!active(token))return;
    mark(token,fallback?'fallback-attached':'model-attached');
    if(!object)return;
    if(pending.has(token.id))mark(token,'frame-superseded');
    else if(pending.size>=maxPending){const [id,old]=pending.entries().next().value;mark(old.token,'frame-dropped');pending.delete(id)}
    let root=object;while(root.parent)root=root.parent;
    pending.set(token.id,{token,object,fallback,at:now(),hadScene:root.isScene===true});
  }
  function afterFrame(scene,context){
    const at=now();
    if(firstFrames.length<600)firstFrames.push({atMs:at,started:!!context?.started,
      roomId:context?.roomId,beginMs:context?.beginMs,renderMs:context?.renderMs});
    if(context?.roomId){
      const group=context.group;
      let generation=null;
      if(group&&typeof group==='object'){
        if(!sceneGenerations.has(group))sceneGenerations.set(group,++nextSceneGeneration);
        generation=sceneGenerations.get(group);
      }
      const key=context.roomId+':'+!!context.started+':'+generation;
      if(key!==lastSceneKey){lastSceneKey=key;event('scene-first-submitted',{roomId:context.roomId,started:!!context.started,generation})}
    }
    if(lastFrame!==null){
      const gap=at-lastFrame;
      frameCount++;
      if(gap>50)over50++;
      if(frameGaps.length<12||gap>frameGaps.at(-1).gapMs){
        frameGaps.push({atMs:at,gapMs:gap});
        frameGaps.sort((a,b)=>b.gapMs-a.gapMs);
        if(frameGaps.length>12)frameGaps.pop();
      }
    }
    lastFrame=at;
    if(!pending.size)return;
    for(const [id,row] of pending){
      // Walk only pending ancestry: no scene traversal, no geometry bounds,
      // no per-frame GPU query. Visible attachment != proven visible pixels.
      let node=row.object, visible=true;
      while(node&&node!==scene){if(node.visible===false)visible=false;node=node.parent}
      if(node===scene){
        row.hadScene=true;
        if(visible){mark(row.token,row.fallback?'fallback-first-submitted':'model-first-submitted');pending.delete(id)}
        else if(now()-row.at>60000){mark(row.token,'frame-not-submitted');pending.delete(id)}
      }else if(row.hadScene||!row.object.parent||now()-row.at>60000){
        // A formerly mounted room can be disposed with all child links still
        // intact. Drop diagnostics' strong references as soon as its root leaves.
        mark(row.token,'frame-not-submitted');pending.delete(id)
      }
    }
  }
  return {begin,mark,event,resource,attach,afterFrame,
    report:()=>({scope:'CPU preparation and first successful frame submission; not pixel proof or GPU timing',events:events.map(e=>({...e,resource:e.resource?{...e.resource}:e.resource})),pending:pending.size,dropped,submissionIntervals:{count:frameCount,over50Ms:over50,top:frameGaps.map(x=>({...x})),firstFrames:firstFrames.map(x=>({...x}))}}),
    clear(){generation++;events.length=0;pending.clear();dropped=0;lastFrame=null;frameCount=0;over50=0;lastSceneKey=null;frameGaps.length=0;firstFrames.length=0}
  };
}

export const modelLoadTrace = (()=>{
  if(typeof window==='undefined')return null;
  try{
    if(new URL(window.location.href).searchParams.get('loadTrace')!=='1')return null;
    const trace=createModelLoadTrace();
    window.__MODEL_LOAD_TRACE__={report:trace.report,clear:trace.clear};
    return trace;
  }catch{return null}
})();

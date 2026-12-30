// Template setup, rig, texture upload and publication share one CPU slice.
// Never yield inside a job: pose measurements mutate the shared template.
export function afterPreparationFrame() {
  return new Promise(resolve=>{
    let raf=null,after=null,timer=null,done=false;
    const finish=()=>{
      if(done)return;done=true;
      if(raf!==null)globalThis.cancelAnimationFrame?.(raf);
      if(after!==null)clearTimeout(after);
      if(timer!==null)clearTimeout(timer);
      resolve();
    };
    timer=setTimeout(finish,50);
    if(typeof requestAnimationFrame==='function'&&globalThis.document?.visibilityState!=='hidden'){
      raf=requestAnimationFrame(()=>{raf=null;if(!done)after=setTimeout(finish,0)});
    }else after=setTimeout(finish,0);
  });
}

export function createCharacterPreparationQueue({
  now=()=>performance.now(),yieldFrame=afterPreparationFrame,budgetMs=12,
  enqueue=queueMicrotask
}={}) {
  const queue=[];
  let running=false,scheduled=false,spent=0,lastFinish=-Infinity,published=false;
  function nextIndex(){
    let index=0, best=-Infinity;
    for(let i=0;i<queue.length;i++){
      const job=queue[i];
      if(job.hero)return i;
      // Re-evaluate after every yield: the player can walk or change rooms.
      const rank=(job.priority?.() ?? 0)*2 + (job.publish ? 1 : 0);
      if(rank>best){index=i;best=rank;}
    }
    return index;
  }
  const request=()=>{
    if(scheduled||running)return;
    scheduled=true;
    enqueue(()=>{scheduled=false;void drain()});
  };
  async function drain(){
    if(running)return;
    running=true;
    try{
      while(queue.length){
        // A natural idle period already allowed rendering; don't add a delay.
        if(now()-lastFinish>=budgetMs){spent=0;published=false;}
        let i=nextIndex();
        // Cheap JS clones can still cost a first geometry upload + shader
        // link at draw time. Separate consecutive cold NPC publications.
        if(spent>=budgetMs || (published && queue[i].publish && !queue[i].hero)){
          try{await yieldFrame()}catch{}
          spent=0;published=false;i=nextIndex();
        }
        const job=queue.splice(i,1)[0],start=now();
        try{
          const result=job.prepare();
          if(job.publish && result!==false)published=true;
          job.resolve(result);
        }catch(error){job.reject(error)}
        lastFinish=now();
        spent+=Math.max(0,lastFinish-start);
        // Allow the finished job's continuation to submit the next stage
        // before starting another low-priority template.
        if(queue.length)await Promise.resolve();
      }
    }finally{
      running=false;
      if(queue.length)request();
    }
  }
  return {run(prepare,{hero=false,priority,publish=false}={}){
    return new Promise((resolve,reject)=>{queue.push({prepare,hero,priority,publish,resolve,reject});request()});
  }};
}

export const characterPreparationQueue=createCharacterPreparationQueue();

const publishedTemplates=new WeakMap();
export function publishCharacter(work,template,install,queue=characterPreparationQueue) {
  if(!work)return install();
  const renderer=work.renderer;
  let seen=renderer && publishedTemplates.get(renderer);
  if(renderer && !seen)publishedTemplates.set(renderer,seen=new WeakSet());
  // On reload clones share geometries and maps. Keep accounting for CPU
  // time but don't impose a separate frame on every warm resident.
  const cold=!seen?.has(template);
  return queue.run(()=>{
    const result=install();
    if(result!==false)seen?.add(template);
    return result;
  },{priority:work.priority,publish:cold});
}

// Scoped to a concrete built group, never just a room id (reload can reuse it).
export function roomCharacterWork(node, room) {
  if(!room)return null;
  const live=()=>room.live(node);
  const priority=()=>{
    if(!live())return -2;
    if(!node.visible)return -1;
    if(room.view?.initialActorPriority?.(node))return 2;
    const origin=room.origin();
    if(!origin)return 0;
    const dx=node.position.x-origin.x, dz=node.position.z-origin.z;
    return dx*dx+dz*dz<=room.radius*room.radius ? 1 : 0;
  };
  return {live,priority,renderer:room.renderer,warm:object=>priority()>=0 && room.view?.warm?.(object)};
}

// Track only successful submissions, per renderer and texture revision.
// Two users may share the same template: cancelling one must not cancel the
// other's upload. The check belongs inside the serialized job.
const submitted = new WeakMap();
export function stageCharacterMaps(model, work, report, queue=characterPreparationQueue) {
  const renderer=work?.renderer;
  if(!renderer?.initTexture || !work.live() || work.priority()<0)return;
  let versions=submitted.get(renderer);
  if(!versions)submitted.set(renderer,versions=new WeakMap());
  const maps=new Set();
  model.traverse(node=>{
    if(!node.isMesh)return;
    for(const mat of Array.isArray(node.material)?node.material:[node.material]){
      for(const slot of ['map','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap']){
        const tex=mat?.[slot];
        if(tex?.isTexture && tex.version>0 && tex.image?.width && tex.image.height &&
           !tex.isRenderTargetTexture && !tex.isVideoTexture && versions.get(tex)!==tex.version)maps.add(tex);
      }
    }
  });
  if(!maps.size)return;
  let count=0,errors=0,cpuMs=0;
  return Promise.all(Array.from(maps,tex=>queue.run(()=>{
    if(!work.live() || work.priority()<0 || versions.get(tex)===tex.version)return;
    const start=performance.now();
    try{
      renderer.initTexture(tex);
      versions.set(tex,tex.version);
      count++;
    }catch{
      // Optional only. The normal render path still owns first use and retry.
      errors++;
    }
    cpuMs+=performance.now()-start;
  },work))).then(()=>report?.({mapsSubmitted:count,mapErrors:errors,cpuMs}));
}

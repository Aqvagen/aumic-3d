import film from '../../assets/data/arrival-film.json' with {type:'json'};

function approvedPlate(video,kind){
  const item=video?.[kind];
  return item?.approved===true&&typeof item.src==='string'&&
    /^assets\/(?:[\w-]+\/)*[\w-]+\.mp4$/.test(item.src)?item.src:null;
}
function approvedLive(models,live){
  return {
    exterior:live?.exterior===true&&!!(models?.transport&&models?.dock),
    interior:live?.interior===true&&!!models?.airlock
  };
}
export function arrivalMode(href,models=film.models,approved=film.approved===true,video=film.video,live=film.liveApproval){
  const url=new URL(href);
  if(['localhost','127.0.0.1','[::1]'].includes(url.hostname)&&url.hash==='#arrival-preview')return 'preview';
  const permit=approvedLive(models,live);
  const ready=approvedPlate(video,'full')||(approvedPlate(video,'exterior')&&permit.interior)||(permit.exterior&&permit.interior);
  return approved===true&&ready?'production':null;
}

const clamp=x=>Math.min(1,Math.max(0,x));
const smooth=x=>x*x*(3-2*x);
// The two approved-shape cinematic models are already metres/Y-up with socket
// origins at the lateral passenger hatch and dock rim. Staging clearance only.
export const EXTERIOR_DOCK_GAP=4.30;
export const EXTERIOR_SLEEVE_BASE=-1.2;
export const EXTERIOR_SLEEVE_END=4.20;
export const AIRLOCK_ACTION_DURATION=film.cuts.arrival-film.cuts.airlock;
export function arrivalShot(time){
  const {approach,docking,shipStop,contact,airlock,handoff,arrival}=film.cuts;
  if(time>=arrival)return {shot:'arrival'};
  const wide=time<approach,closing=time>=approach&&time<docking;
  const inside=time>=airlock,transfer=time>=handoff;
  const approachU=clamp((time-approach)/(docking-approach));
  const dockingU=clamp((time-docking)/(shipStop-docking));
  const wideU=clamp(time/approach),exitU=clamp((time-airlock)/(handoff-airlock));
  const handoffU=clamp((time-handoff)/(arrival-handoff));
  // Three distinct moves: establish distance, approach, ease to a stop.
  // The established safe final gap is never reduced. The sleeve extends only
  // after the ship stops, reaches the measured safe endpoint, then holds.
  const nose=wide?9+26.7097*(1-wideU)*(1-.55*wideU):
    closing?3.2+5.8*(1-approachU)*(1-.20*approachU):3.2*(1-dockingU)**2;
  const eye=transfer?[-1.25,1.55,4+1.2*handoffU]:
    inside?[1.85-.65*exitU,1.4+.16*exitU,8.8-1.0*exitU]:
    wide?[-56+6*wideU,22-4*wideU,83-5*wideU]:
    closing?[-35+5*approachU,11-2*approachU,16-5*approachU]:
    [-22+2*dockingU,6.5-1.3*dockingU,4.3-1.9*dockingU];
  const target=transfer?[0,1.4,8.0+.6*handoffU]:
    inside?[-.3,1.46,1+3.2*exitU]:
    wide?[7,0,12+.33*nose]:closing?[4,0,5+nose*.5]:[0,0,2.15+nose*.5];
  return {
    shot:transfer?'handoff':inside?'airlock':wide?'wide':closing?'approach':'docking',
    nose,shipGap:EXTERIOR_DOCK_GAP+nose,
    connectorReach:-.12+(EXTERIOR_SLEEVE_END+.12)*smooth(clamp((time-shipStop)/(contact-shipStop))),
    connectorVisible:time>shipStop&&!inside,
    fade:1-smooth(clamp(Math.min(time/.7,(arrival-time)/1.65))),
    label:clamp(Math.min((time-.6)/.55,(approach-time-.25)/.55)),
    eye,target,fov:inside?39:wide?42:closing?44:45,
    clipTime:Math.max(0,time-airlock),latched:time>=contact
  };
}

// Local silent clean plates. The media clock drives the existing overlay and
// foley. Only a real ended event hands off a successfully playing plate.
function playPlate({src,end,overlay,signal,present,onReady}){
  return new Promise(resolve=>{
    if(signal.aborted){resolve({ok:false,started:false});return;}
    const media=document.createElement('video');
    let raf,timer,hardTimer,started=false,settled=false,metadataSeen=false,last=-1;
    const finish=ok=>{
      if(settled)return;
      settled=true;
      started=started||(Number.isFinite(media.currentTime)&&media.currentTime>.01);
      clearTimeout(timer);clearTimeout(hardTimer);
      if(raf!=null)cancelAnimationFrame(raf);
      signal.removeEventListener('abort',abort);
      media.onended=media.onerror=media.onloadedmetadata=null;
      media.pause();
      media.removeAttribute('src');
      media.load();
      media.remove();
      resolve({ok,started});
    };
    const abort=()=>finish(false);
    const arm=()=>{clearTimeout(timer);timer=setTimeout(abort,12000);};
    const draw=()=>{
      if(settled)return;
      const at=media.currentTime;
      if(Number.isFinite(at)&&at>last){
        arm();last=at;
        if(at>.01)started=true;
        try{present(Math.min(last,end-.001));}catch{abort();return;}
      }
      raf=requestAnimationFrame(draw);
    };
    signal.addEventListener('abort',abort,{once:true});
    media.muted=media.defaultMuted=true;
    media.playsInline=true;
    media.disablePictureInPicture=true;
    media.setAttribute('aria-hidden','true');
    media.onended=()=>finish((started||media.currentTime>.01)&&media.currentTime>=end-.15);
    media.onerror=abort;
    media.onloadedmetadata=async()=>{
      if(metadataSeen||settled)return;
      metadataSeen=true;
      if(!Number.isFinite(media.duration)||Math.abs(media.duration-end)>.1||!media.videoWidth)return abort();
      try{
        await media.play();
        if(settled)return;
        onReady();
        draw();
      }catch{abort();}
    };
    overlay.prepend(media);
    arm();
    hardTimer=setTimeout(abort,(end+15)*1000);
    media.src=src;
  });
}

// Only called from confirmed character creation. The title frame gate keeps
// the gameplay loop suspended. Reuse its canvas, never its scene or caches.
export async function playArrival({mode,renderer,audio,overlay,video=film.video,models=film.models,approved=film.approved===true,live=film.liveApproval,loadScene=()=>import('./arrival-set.js')}){
  const permit=approvedLive(models,live),diagnostic=mode==='preview';
  // Never turn a debug asset into a production fallback. The New gate and
  // the playback gate must agree even if this method is called independently.
  if(mode!=='preview'&&(mode!=='production'||!approved||
    !(approvedPlate(video,'full')||(approvedPlate(video,'exterior')&&permit.interior)||(permit.exterior&&permit.interior))))return;
  const controller=new AbortController();
  const {signal}=controller;
  let frame,stage,deadline,finish;
  const done=new Promise(resolve=>{finish=resolve;});
  const skip=()=>{controller.abort();finish();};
  const button=overlay.querySelector('button');
  const caption=overlay.querySelector('p');
  let last=null,time=0,cue=0,build;
  function present(at,sample=arrivalShot(at)){
    overlay.dataset.shot=sample.shot;
    overlay.style.setProperty('--black',sample.fade);
    caption.style.opacity=sample.label;
    while(cue<film.cues.length&&at>=film.cues[cue][0]){
      const [start,name]=film.cues[cue++];
      if(at-start<=.5)audio.play(name);
    }
  }
  function prepare(interiorOnly){
    build??=loadScene().then(module=>signal.aborted?null:
      module.createArrivalSet(mode,models,signal,{interiorOnly}))
      .then(set=>{if(signal.aborted)set?.dispose();else stage=set;})
      .catch(error=>{if(!signal.aborted)console.warn('[arrival set]',error);});
    return build;
  }
  function key(event){
    event.stopImmediatePropagation();
    if(event.code==='Escape'||event.code==='Space'){
      event.preventDefault();
      if(!event.repeat)skip();
    }
  }
  try{
    window.addEventListener('keydown',key,true);
    button.addEventListener('click',skip);
    button.focus({preventScroll:true});
    const full=approvedPlate(video,'full'),exterior=approvedPlate(video,'exterior');
    if(full){
      const result=await playPlate({src:full,end:film.cuts.arrival,overlay,signal,present,onReady:()=>{}});
      if(signal.aborted||result.ok||result.started)return;
      // No repeated visual after a partial plate. A fully failed initial plate
      // may try only another approved video (or explicitly approved live set).
    }
    if(exterior&&(diagnostic||permit.interior)){
      const result=await playPlate({src:exterior,end:film.cuts.airlock,overlay,signal,present,
        onReady:()=>{if(permit.interior)prepare(true);}});
      // An exterior-only approved plate can be viewed privately, but rejected
      // humanoid staging is never inserted after it.
      if(signal.aborted||!result.ok||!permit.interior)return;
      time=film.cuts.airlock;
      overlay.style.setProperty('--black',1);
    }else if((full||exterior)&&!(permit.exterior&&permit.interior))return;
    else if(!diagnostic&&!(permit.exterior&&permit.interior))return;
    deadline=setTimeout(skip,15000); // abandon optional film, never signal world readiness
    await Promise.race([prepare(time>=film.cuts.airlock),done]);
    clearTimeout(deadline);
    if(signal.aborted||!stage)return;
    function draw(now){
      if(signal.aborted)return;
      try{
        if(last!==null&&now-last<1000/30-1){frame=requestAnimationFrame(draw);return;}
        if(last!==null)time+=Math.max(0,(now-last)/1000);
        last=now;
        const sample=arrivalShot(time);
        if(sample.shot==='arrival'){finish();return;}
        stage.draw(renderer,sample);
        present(time,sample);
        frame=requestAnimationFrame(draw);
      }catch(error){console.warn('[arrival film]',error);finish();}
    }
    frame=requestAnimationFrame(draw);
    await done;
  }finally{
    clearTimeout(deadline);
    controller.abort();
    if(frame!=null)cancelAnimationFrame(frame);
    window.removeEventListener('keydown',key,true);
    button.removeEventListener('click',skip);
    audio.foley?.stop();
    stage?.dispose();
  }
}

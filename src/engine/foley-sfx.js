const CUES=Object.freeze({
  step:Object.freeze(['step-metal-01.wav','step-metal-02.wav','step-metal-03.wav']),
  door_open:Object.freeze(['door-metal-latch.wav','door-metal-hatch.wav']),
  locker_open:Object.freeze(['door-metal-latch.wav']),
  masklink_handshake:Object.freeze(['masklink-handshake-01.wav','masklink-handshake-02.wav'])
});
const PITCH=[1,.98,1.025,.99,1.015];
export function createFoleySound(ctx,destination){
  const buffers=new Map(), active=new Map(), next={step:0,door_open:0,locker_open:0,masklink_handshake:0};
  let pitch=0,clock=-1;
  const recent=new Map();
  // Decode only once on AudioContext initialization. Failed/pending samples
  // leave the old synthetic cue available; no queued late playback or retries.
  const ready=typeof ctx.decodeAudioData==='function'&&typeof fetch==='function'
    ? Promise.all([...new Set(Object.values(CUES).flat())].map(async file=>{
      try{
        const response=await fetch(new URL('../../assets/audio/foley/'+file,import.meta.url));
        if(!response.ok)return;
        const buffer=await ctx.decodeAudioData(await response.arrayBuffer());
        if(buffer)buffers.set(file,buffer);
      }catch{/* Original fallbacks remain available. */}
    }))
    : Promise.resolve();
  function stop(){
    recent.clear();clock=-1;
    for(const [source,cleanup] of [...active]){try{source.stop()}catch{} cleanup()}
  }
  function play(name,environmentalScale=1,sourceId){
    if(!Object.hasOwn(CUES,name))return false;
    // Only coalesce repeated emissions at the same source, even during decode.
    // Consuming duplicates here also prevents the synthetic fallback firing.
    const now=ctx.currentTime;
    if(sourceId!=null&&Number.isFinite(now)){
      if(now<clock)recent.clear();
      clock=now;
      for(const [key,at] of recent)if(now-at>=.016)recent.delete(key);
      const key=name+':'+sourceId;
      if(recent.has(key))return true;
      if(recent.size>=50)recent.delete(recent.keys().next().value);
      recent.set(key,now);
    }
    const files=CUES[name];
    let buffer;
    // Round-robin over available recordings, skipping a failed individual file.
    for(let i=0;i<files.length;i++){
      const file=files[next[name]++%files.length];
      if(buffers.has(file)){buffer=buffers.get(file);break}
    }
    if(!buffer)return false;
    const source=ctx.createBufferSource(),gain=ctx.createGain();
    source.buffer=buffer;source.playbackRate.value=name==='masklink_handshake'?1:PITCH[pitch++%PITCH.length];
    const baseGain=name==='step'?.7:name==='locker_open'?.45:.65;
    const localScale=(name==='door_open'||name==='locker_open')&&Number.isFinite(environmentalScale)&&environmentalScale>=0&&environmentalScale<=1?environmentalScale:1;
    gain.gain.value=baseGain*localScale;
    source.connect(gain);gain.connect(destination);
    const cleanup=()=>{
      if(!active.delete(source))return;
      try{source.disconnect()}catch{}
      try{gain.disconnect()}catch{}
    };
    source.onended=cleanup;
    active.set(source,cleanup);
    source.start(ctx.currentTime);
    return true;
  }
  return {play,stop,ready};
}

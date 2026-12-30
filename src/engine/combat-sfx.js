// Original non-musical effects for fictional R-7. No external samples.
const RATE=24000;
export const COMBAT_CUES=Object.freeze({shot:.20,melee:.19,hit:.22,absorb:.29,miss:.20,fumble:.20,crit:.32,death:.55,thermal:.68,deny:.13,area_impact:.42,area_cloud:.52,area_pulse:.30,arrival_alert:.14,arrival_deploy:.18,arrival_party:.22,arrival_resolve:.16});
// Audible categories match the existing fictional area-effect presentation.
// No new effects, damage, or persistent ambience are implied by the cue.
const AREA_CUES=Object.freeze({
  grenade_frag:'area_impact',grenade_smoke:'area_cloud',grenade_acid:'area_cloud',
  grenade_flash:'area_pulse',grenade_emp:'area_pulse',grenade_paralytic:'area_pulse'
});
export function emitCombatAreaCue(play,id,centre,result){
  if(typeof play!=='function'||result?.ok!==true||!centre||!Object.hasOwn(AREA_CUES,id))return;
  play(AREA_CUES[id],centre,id+':'+centre.x+','+centre.z);
}
export function combatOutcomeCue(result){
  if(!result?.ok||typeof result.hit!=='boolean')return null;
  if(!result.hit)return result.fumble?'fumble':'miss';
  return Number.isFinite(result.damage)&&result.damage<=0?'absorb':null;
}
// Attack and its outcome are separate transients. Damaging impacts and falls
// come from actual HP transitions, not from the attack's estimated damage.
export function emitCombatAttackCues(play,result,melee,source,target){
  if(typeof play!=='function'||!result?.ok||typeof result.hit!=='boolean')return;
  const sourceKey=source?.id??(source?source.x+','+source.z:'unknown');
  const targetKey=target?.id??(target?target.x+','+target.z:'unknown');
  play(melee?'melee':'shot',source,sourceKey);
  const cue=combatOutcomeCue(result);
  if(cue)play(cue,target,sourceKey+'>'+targetKey);
}
export function renderCombatCue(name, rate=RATE){
  const duration=COMBAT_CUES[name];
  if(!duration)return null;
  const out=new Float32Array(Math.ceil(duration*rate));
  let seed=0x7ad814b3;for(const c of name)seed=Math.imul(seed^c.charCodeAt(0),16777619);
  let smooth=0,slow=0,phase=0;
  const exp=(t,start,decay)=>t<start?0:Math.exp(-(t-start)/decay);
  const ring=(t,start,f,d)=>t<start?0:Math.sin(2*Math.PI*f*(t-start))*exp(t,start,d);
  for(let i=0;i<out.length;i++){
    const t=i/rate;
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    const n=(seed>>>0)/2147483648-1;
    smooth+=.19*(n-smooth);slow+=.026*(n-slow);
    const h=n-smooth,m=smooth-slow,low=slow;
    phase+=2*Math.PI*(680*Math.exp(-t*15)+95)/rate;
    let x=0;
    switch(name){
      case 'shot':x=(.56*h+.33*m)*exp(t,0,.024)+.20*Math.sin(phase)*exp(t,0,.042)+.27*low*exp(t,.018,.07)+.22*h*exp(t,.098,.018);break;
      case 'melee':x=.49*m*Math.sin(Math.PI*Math.min(1,t/.13))**2*(t<.13?1:0)+.29*h*exp(t,.048,.025)+.23*low*exp(t,.04,.08);break;
      case 'hit':x=(.63*m+.42*low)*exp(t,0,.049)+.37*ring(t,0,118,.051)+.15*h*exp(t,.018,.018);break;
      case 'absorb':x=.40*h*exp(t,0,.025)+.34*ring(t,.006,1117,.055)+.2*ring(t,.009,1633,.047)+.11*ring(t,.023,397,.08);break;
      case 'miss':x=.36*m*Math.sin(Math.PI*Math.min(1,t/.14))**2*(t<.14?1:0)+.09*h*exp(t,.11,.018)+.09*ring(t,.115,1439,.017);break;
      case 'fumble':x=.47*h*exp(t,0,.012)+.31*m*exp(t,.06,.025)+.22*ring(t,.064,283,.028);break;
      case 'crit':x=.52*h*exp(t,0,.025)+.52*m*exp(t,0,.056)+.43*ring(t,0,87,.083)+.18*ring(t,.015,879,.041)+.19*h*exp(t,.071,.035);break;
      case 'death':x=.21*m*exp(t,0,.08)+.34*low*exp(t,.12,.11)+.37*ring(t,.14,81,.11)+.27*m*exp(t,.134,.085)+.16*h*exp(t,.24,.036);break;
      case 'thermal':x=.47*m*exp(t,0,.07)+.29*ring(t,0,76,.096)+(.15*m+.09*h)*exp(t,.06,.24)*(1+.5*Math.sin(t*119))+.13*h*exp(t,.18,.035)+.09*h*exp(t,.39,.041);break;
      case 'area_impact':x=.47*m*exp(t,0,.047)+.29*ring(t,0,103,.066)+.22*low*exp(t,.012,.11)+.12*h*exp(t,.09,.044);break;
      case 'area_cloud':x=(.22*h+.48*m)*Math.min(1,t/.035)*exp(t,0,.15)+.13*low*exp(t,.065,.13);break;
      case 'area_pulse':x=.26*h*exp(t,0,.022)+.43*Math.sin(phase*1.7)*exp(t,.005,.063)+.11*ring(t,.062,1193,.036);break;
      case 'arrival_alert':x=.45*h*exp(t,0,.018)+.35*m*exp(t,.01,.028)+.30*ring(t,.02,1207,.045)+.15*ring(t,.05,1943,.03);break;
      case 'arrival_deploy':x=.42*m*exp(t,0,.025)+.33*low*exp(t,.015,.04)+.28*h*exp(t,.06,.032)+.20*ring(t,.08,87,.045);break;
      case 'arrival_party':x=.37*m*Math.sin(Math.PI*Math.min(1,t/.09))**2*(t<.09?1:0)+.31*h*exp(t,.09,.02)+.26*ring(t,.1,668,.04)+.18*ring(t,.13,1329,.03);break;
      case 'arrival_resolve':x=.30*low*exp(t,.02,.06)+.28*m*exp(t,.06,.035)+.22*h*exp(t,.1,.025)+.17*ring(t,.12,523,.045);break;
      case 'deny':x=.22*ring(t,0,211,.022)+.19*m*exp(t,0,.024)+.12*ring(t,.05,149,.023);break;
    }
    out[i]=x*Math.min(1,t/.0015,(duration-t)/.016);
  }
  let peak=0;for(const x of out)peak=Math.max(peak,Math.abs(x));
  const target={shot:.72,melee:.54,hit:.67,absorb:.58,miss:.37,fumble:.42,crit:.82,death:.74,thermal:.73,deny:.33,area_impact:.68,area_cloud:.48,area_pulse:.59,arrival_alert:.62,arrival_deploy:.55,arrival_party:.58,arrival_resolve:.47}[name];
  const gain=target/(peak||1);for(let i=0;i<out.length;i++)out[i]*=gain;
  return out;
}
export function createArrivalSignals(play){
  const ranks=new WeakMap();
  const stages=['evacuating','deploying','combat','party','resolved'];
  const cues=['arrival_alert','arrival_deploy',null,'arrival_party','arrival_resolve'];
  return (alarm,stage)=>{
    if(!alarm)return;
    if(stage===null){ranks.delete(alarm);return;}
    const rank=stages.indexOf(stage),before=ranks.get(alarm)??-1;
    if(rank<=before)return;
    ranks.set(alarm,rank);
    if(cues[rank]&&!(before<0&&stage==='resolved'))play(cues[rank]);
  };
}

export function createCombatSound(ctx,destination){
  const buffers=new Map(),active=new Set(),priority=new WeakSet(),last=new Map();
  let variant=0;
  const stop=()=>{for(const v of active){try{v.stop()}catch{}}active.clear();last.clear()};
  function play(name,options={}){
    if(!Object.hasOwn(COMBAT_CUES,name))return false;
    const now=ctx.currentTime;
    // Deduplicate only matching event identities. Distinct participants must
    // not swallow each other's same-frame outcomes. Untagged legacy calls
    // retain the old per-cue coalescing behavior.
    const key=JSON.stringify([name,String(options.eventKey??'')]);
    for(const [k,t] of last)if(now-t>=.048)last.delete(k);
    if(last.has(key))return true;
    const important=name.startsWith('arrival_');
    if(active.size>=4){
      if(!important)return true;
      const victim=[...active].find(source=>!priority.has(source));
      if(!victim)return true;
      victim.stop();
      victim.onended?.();
    }
    let buffer=buffers.get(name);
    if(!buffer){
      const data=renderCombatCue(name);
      buffer=ctx.createBuffer(1,data.length,RATE);buffer.getChannelData(0).set(data);
      buffers.set(name,buffer);
    }
    const source=ctx.createBufferSource(),gain=ctx.createGain();
    source.buffer=buffer;source.playbackRate.value=[.97,1.035,1,.985,1.02][variant++%5];
    // Four voices x <=.82 peak x .29 => < .96 before master.
    gain.gain.value=.29*Math.max(0,Math.min(1,Number.isFinite(options.level)?options.level:1));
    source.connect(gain);
    const pan=Number(options.pan);
    let panner=null;
    if(Number.isFinite(pan)&&ctx.createStereoPanner){
      panner=ctx.createStereoPanner();panner.pan.value=Math.max(-.8,Math.min(.8,pan));gain.connect(panner);panner.connect(destination);
    }else gain.connect(destination);
    if(important)priority.add(source);
    source.onended=()=>{source.onended=null;active.delete(source);source.disconnect();gain.disconnect();panner?.disconnect()};
    active.add(source);last.set(key,now);source.start(now);
    return true;
  }
  return {play,stop};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {COMBAT_CUES,renderCombatCue,combatOutcomeCue,emitCombatAttackCues,emitCombatAreaCue,createCombatSound} from '../src/engine/combat-sfx.js';
globalThis.window={};
const {createAudio}=await import('../src/engine/audio.js');

function context(){
  const sources=[],gains=[],panners=[];
  const param=(value=0)=>({value,linearRampToValueAtTime(v){this.value=v},setValueAtTime(v){this.value=v},exponentialRampToValueAtTime(v){this.value=v}});
  const node=()=>({connect(dest){this.connected=dest},disconnect(){this.disconnected=true}});
  const ctx={sampleRate:24000,currentTime:1,destination:{},sources,gains,panners,
    createBuffer(c,n,r){const d=new Float32Array(n);return {getChannelData:()=>d,length:n,sampleRate:r}},
    createBufferSource(){const s={...node(),playbackRate:param(1),start(){sources.push(s)},stop(){s.stopped=true;s.onended?.()}};return s},
    createGain(){const g={...node(),gain:param()};gains.push(g);return g},
    createStereoPanner(){const p={...node(),pan:param()};panners.push(p);return p},
    createOscillator(){return {...node(),frequency:param(),start(){},stop(){}}},
    createBiquadFilter(){return {...node(),frequency:param(),Q:param()}},
    resume(){},suspend(){}
  };return ctx;
}

test('combat stop allows immediate restart despite delayed old onended callbacks',()=>{
  const ctx=context(), mix=createCombatSound(ctx,ctx.destination);
  const burst=()=>{for(let i=0;i<4;i++)mix.play('shot',{eventKey:i});};
  burst();
  const old=ctx.sources.slice();
  let stops=0;
  for(const voice of old)voice.stop=()=>{stops++;};
  mix.stop();
  assert.equal(stops,4);
  burst();
  assert.equal(ctx.sources.length,8);
  for(const voice of old)voice.onended();
  mix.play('shot',{eventKey:'overflow'});
  assert.equal(ctx.sources.length,8);
  mix.stop();
  assert.equal(stops,4);
  assert.ok(ctx.sources.slice(4).every(v=>v.stopped));
});

test('Arrival alarm emits once per actual phase and never replays a resolved save',async()=>{
 const {createArrivalSignals}=await import('../src/engine/combat-sfx.js');
 const calls=[],signal=createArrivalSignals(name=>calls.push(name)),alarm={};
 signal({},'resolved');
 for(const phase of ['evacuating','evacuating','deploying','deploying','combat','party','combat','party','resolved','resolved'])signal(alarm,phase);
 assert.deepEqual(calls,['arrival_alert','arrival_deploy','arrival_party','arrival_resolve']);
 const c=context(),mix=createCombatSound(c,c.destination);
 mix.play('arrival_alert');
 for(let i=0;i<3;i++)mix.play('shot',{eventKey:i});
 mix.play('arrival_deploy');
 assert.equal(c.sources.length,5);
 assert.equal(c.sources[1].stopped,true);
 assert.equal(c.sources[1].disconnected,true);
 assert.equal(c.sources.filter(s=>!s.stopped).length,4);
 mix.stop();
 assert.ok(c.sources.every(s=>s.stopped));
});

test('all original cues have distinct finite bounded waveforms and smooth edges',()=>{
  const samples=new Map();
  for(const [name,duration] of Object.entries(COMBAT_CUES)){
    const data=renderCombatCue(name);assert.equal(data.length,Math.ceil(duration*24000));assert.ok(data[0]===0);
    let peak=0,sum=0;for(const v of data){assert.ok(Number.isFinite(v));peak=Math.max(peak,Math.abs(v));sum+=v*v}
    assert.ok(peak>=.3&&peak<=.83,name);assert.ok(Math.sqrt(sum/data.length)>.012,name);
    assert.ok(Math.abs(data.at(-1))<.006,name);samples.set(name,data);
  }
  assert.notDeepEqual(samples.get('shot').slice(0,100),samples.get('miss').slice(0,100));
  assert.equal(renderCombatCue('music'),null);
});
test('only actual resolved hit/failed roll selects outcome, no fake shield or sound for invalid action',()=>{
  assert.equal(combatOutcomeCue({ok:true,hit:true,damage:0}),'absorb');
  assert.equal(combatOutcomeCue({ok:true,hit:false,fumble:true}),'fumble');
  assert.equal(combatOutcomeCue({ok:true,hit:false}),'miss');
  assert.equal(combatOutcomeCue({ok:true,hit:true,damage:7,crit:true}),null);
  assert.equal(combatOutcomeCue({ok:true}),null);assert.equal(combatOutcomeCue({ok:false,hit:false}),null);
});
test('identical area impact coalesces, voice limit bounds mix, variation/cache/pan work',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  assert.equal(a.play('not-a-cue'),false);a.play('hit',{pan:.5,level:.8});a.play('hit');
  assert.equal(c.sources.length,1);assert.equal(c.panners[0].pan.value,.5);const buf=c.sources[0].buffer;
  c.currentTime+=.06;a.play('hit');assert.equal(c.sources[1].buffer,buf);assert.notEqual(c.sources[0].playbackRate.value,c.sources[1].playbackRate.value);
  a.play('shot');a.play('crit');a.play('thermal');assert.equal(c.sources.length,4);
  assert.ok(c.gains.every(g=>g.gain.value<=.29));a.stop();assert.ok(c.sources.every(s=>s.stopped));
  a.play('thermal');assert.equal(c.sources.length,5);
});
test('actual createAudio respects unlock, mute, volume zero and ordinary noncombat cues',()=>{
  const c=context();let v=.6;
  globalThis.window={AudioContext:function(){return c}};
  globalThis.addEventListener=()=>{};globalThis.document={addEventListener(){}};
  const a=createAudio(()=>v);a.play('shot');assert.equal(c.sources.length,0);
  a.init();assert.equal(a.master.gain.value,.3);const base=c.sources.length;
  a.play('shot');assert.equal(c.sources.length,base+1);
  a.toggle();assert.equal(a.master.gain.value,0);assert.ok(c.sources.at(-1).stopped);
  a.play('shot');assert.equal(c.sources.length,base+1);
  a.toggle();v=0;a.volume(v);assert.equal(a.master.gain.value,0);a.play('hit');assert.equal(c.sources.length,base+1);
  v=.4;a.volume(v);assert.equal(a.master.gain.value,.2);a.play('hit');assert.equal(c.sources.length,base+2);
});



test('one attack plus one actual non-damaging outcome; HP reaction owns damaging impact',()=>{
  const fired=[],play=(name,point)=>fired.push([name,point]),from={x:2,z:4},to={x:4,z:5};
  emitCombatAttackCues(play,{ok:false,hit:false},false,from,to);
  emitCombatAttackCues(play,{ok:true},false,from,to);assert.equal(fired.length,0);
  emitCombatAttackCues(play,{ok:true,hit:false},false,from,to);
  assert.deepEqual(fired.splice(0),[['shot',from],['miss',to]]);
  emitCombatAttackCues(play,{ok:true,hit:true,damage:0},true,from,to);
  assert.deepEqual(fired.splice(0),[['melee',from],['absorb',to]]);
  emitCombatAttackCues(play,{ok:true,hit:true,damage:10,crit:true},false,from,to);
  assert.deepEqual(fired.splice(0),[['shot',from]]);
});

test('area feedback is limited to six resolved existing IDs; separate centres remain distinct under voice cap',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  const fired=[],play=(name,point,eventKey)=>{fired.push([name,eventKey]);a.play(name,{eventKey})};
  const p={x:2,z:4},q={x:2,z:5};
  for(const id of ['grenade_frag','grenade_flash','grenade_emp','grenade_paralytic','grenade_smoke','grenade_acid'])
    emitCombatAreaCue(play,id,p,{ok:false});
  emitCombatAreaCue(play,'grenade_frag',p,{});emitCombatAreaCue(play,'unknown',p,{ok:true});
  emitCombatAreaCue(play,'grenade_thermal',p,{ok:true});assert.equal(fired.length,0);
  emitCombatAreaCue(play,'grenade_frag',p,{ok:true});
  emitCombatAreaCue(play,'grenade_frag',p,{ok:true});assert.equal(c.sources.length,1);
  emitCombatAreaCue(play,'grenade_frag',q,{ok:true});
  emitCombatAreaCue(play,'grenade_emp',p,{ok:true});
  emitCombatAreaCue(play,'grenade_smoke',p,{ok:true});
  emitCombatAreaCue(play,'grenade_acid',p,{ok:true});
  emitCombatAreaCue(play,'grenade_flash',p,{ok:true});
  emitCombatAreaCue(play,'grenade_paralytic',p,{ok:true});
  assert.equal(c.sources.length,4);
  assert.deepEqual([...new Set(fired.map(v=>v[0]))],['area_impact','area_pulse','area_cloud']);
  assert.notEqual(fired[0][1],fired[2][1]);
  a.stop();assert.ok(c.sources.every(s=>s.stopped));
});
test('same actor/outcome is suppressed for 48ms, different actor or outcome is heard',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  a.play('hit',{eventKey:'actor-A'});c.currentTime+=.02;
  a.play('hit',{eventKey:'actor-A'});assert.equal(c.sources.length,1);
  a.play('hit',{eventKey:'actor-B'});a.play('crit',{eventKey:'actor-A'});
  assert.equal(c.sources.length,3);
  c.currentTime+=.04;a.play('hit',{eventKey:'actor-A'});assert.equal(c.sources.length,4);
});
test('five independent quick cues cap at four; natural onended cleans graph and releases a slot',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  for(let i=0;i<5;i++){a.play('crit',{eventKey:i,pan:.5});c.currentTime+=.001}
  assert.equal(c.sources.length,4);
  c.sources[0].onended();
  assert.equal(c.sources[0].disconnected,true);
  assert.equal(c.gains[0].disconnected,true);
  assert.equal(c.panners[0].disconnected,true);
  a.play('shot',{eventKey:'new',pan:-1});assert.equal(c.sources.length,5);assert.equal(c.panners.at(-1).pan.value,-.8);
  a.stop();assert.ok(c.sources.every(s=>s.disconnected));assert.ok(c.gains.every(s=>s.disconnected));assert.ok(c.panners.every(s=>s.disconnected));
});
test('attack outcome keys retain two actors targeting the same unit',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  const play=(name,point,eventKey)=>a.play(name,{eventKey});
  const target={id:'target'};
  emitCombatAttackCues(play,{ok:true,hit:false},false,{id:'A'},target);
  emitCombatAttackCues(play,{ok:true,hit:false},false,{id:'B'},target);
  assert.equal(c.sources.length,4);
});
test('actually rendered simultaneous four voices stay below .95 after configured master',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  for(let i=0;i<4;i++)a.play('crit',{eventKey:i});
  const rate=24000,count=Math.ceil(c.sources[0].buffer.length/.97),mix=new Float32Array(count);
  for(let j=0;j<c.sources.length;j++){
    const src=c.sources[j],data=src.buffer.getChannelData(0),r=src.playbackRate.value,g=c.gains[j].gain.value;
    for(let i=0;i<count;i++){const k=i*r,lo=Math.floor(k);if(lo+1<data.length)mix[i]+=g*(data[lo]*(1-(k-lo))+data[lo+1]*(k-lo))}
  }
  const peak=mix.reduce((m,v)=>Math.max(m,Math.abs(v)*.5),0);
  assert.ok(peak<.95);assert.ok(peak>.1);
});
test('pan route and level obey requested range and bounded gain',()=>{
  const c=context(),a=createCombatSound(c,c.destination);
  a.play('hit',{eventKey:'1',pan:1,level:.5});a.play('hit',{eventKey:'2',pan:-1,level:5});
  assert.equal(c.panners[0].pan.value,.8);assert.equal(c.panners[1].pan.value,-.8);
  assert.equal(c.gains[0].gain.value,.145);assert.equal(c.gains[1].gain.value,.29);
  for(let i=0;i<2;i++){assert.equal(c.sources[i].connected,c.gains[i]);assert.equal(c.gains[i].connected,c.panners[i]);assert.equal(c.panners[i].connected,c.destination)}
});

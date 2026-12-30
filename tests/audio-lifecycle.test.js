import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};
const {createAudio}=await import('../src/engine/audio.js');

// WebAudio stand-in: an explicit end time schedules a natural end; stop()
// changes it to an immediate endpoint. Natural onended is asynchronous in
// real WebAudio, so fire it only where the tests explicitly request it.
function fixture(t,{delayed=false}={}){
  const sources=[],oscillators=[],requests=[],listeners=new Map(),input=new Map(),pending=[];
  const param=(value=0)=>({value,setValueAtTime(v){this.value=v},linearRampToValueAtTime(v){this.value=v},exponentialRampToValueAtTime(v){this.value=v}});
  const node=()=>({connect(to){this.connected=to},disconnect(){this.disconnected=true}});
  const playable=(list)=>({...node(),start(){list.push(this)},stop(at){if(at===undefined){this.cancelled=true;}else this.end=at;}});
  const ctx={currentTime:1,sampleRate:24000,destination:{},resumes:0,suspends:0,
    createGain(){return {...node(),gain:param()}},
    createBiquadFilter(){return {...node(),frequency:param(),Q:param()}},
    createBuffer(c,n,r){const d=new Float32Array(n);return {getChannelData:()=>d}},
    createBufferSource(){return {...playable(sources),playbackRate:param(1)}},
    createOscillator(){return {...playable(oscillators),frequency:param()}},
    async decodeAudioData(data){return {data}},
    resume(){this.resumes++},suspend(){this.suspends++}
  };
  const old={fetch:globalThis.fetch,window:globalThis.window,document:globalThis.document,addEventListener:globalThis.addEventListener};
  t.after(()=>Object.assign(globalThis,old));
  globalThis.fetch=async url=>{requests.push(url.href);if(delayed)await new Promise(resolve=>pending.push(resolve));return {ok:true,arrayBuffer:async()=>url.href};};
  globalThis.window={AudioContext:function(){return ctx}};
  globalThis.document={hidden:false,addEventListener(n,cb){listeners.set(n,cb)}};
  globalThis.addEventListener=(n,cb)=>input.set(n,cb);
  let volume=.8;
  const audio=createAudio(()=>volume);
  return {audio,ctx,sources,oscillators,requests,pending,navigateHidden(v){document.hidden=v;listeners.get('visibilitychange')()},unlock(){input.get('pointerdown')()},volume(v){volume=v;audio.volume(v)}};
}
test('visibility stops existing Foley and synthetic cues, drops hidden events and keeps one ambient graph',async t=>{
  const f=fixture(t); f.unlock(); await f.audio.foley.ready;
  assert.equal(f.sources.length,1); assert.equal(f.oscillators.length,2);
  const ambient=f.sources[0],hums=f.oscillators.slice();
  f.audio.play('step');f.audio.play('door_open');f.audio.play('whoosh');f.audio.play('beep');
  assert.equal(f.sources.length,4);assert.equal(f.oscillators.length,3);
  const oneShots=f.sources.slice(1),beep=f.oscillators[2];
  f.navigateHidden(true);assert.equal(f.ctx.suspends,1);
  assert.ok(oneShots.every(n=>n.cancelled));assert.ok(beep.cancelled);
  assert.equal(f.sources[3].disconnected,true);assert.equal(beep.disconnected,true);
  // Suspended AudioContext may defer onended; cancelled recorded nodes must detach immediately.
  for(const n of oneShots.slice(0,2)){assert.equal(n.disconnected,true);assert.equal(n.connected.disconnected,true);n.onended();assert.equal(n.disconnected,true)}
  assert.equal(ambient.cancelled,undefined);assert.ok(hums.every(n=>!n.cancelled));
  f.audio.play('step');f.audio.play('door_open');f.audio.play('beep');f.audio.tone(660,.4,.07);f.audio.burst(330,.09,.18);
  assert.equal(f.sources.length,4);assert.equal(f.oscillators.length,3);
  f.navigateHidden(false);assert.equal(f.ctx.resumes,2);
  assert.equal(f.sources.length,4);assert.equal(f.oscillators.length,3);
  // No duplicated loop/decoded sample set even after repeated visibility changes
  for(let i=0;i<3;i++){f.navigateHidden(true);f.navigateHidden(false)}
  assert.deepEqual(f.requests.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);
  f.audio.play('step');assert.equal(f.sources.length,5);
  assert.equal(f.sources[0],ambient);assert.equal(f.oscillators.length,3);
});
test('muting cancels delayed synthetic cues and does not revive audio in hidden tab or at zero volume',async t=>{
  const f=fixture(t,{delayed:true}); f.unlock();
  f.audio.play('step');f.audio.play('beep');f.audio.play('arpeggio');
  assert.equal(f.sources.length,2);assert.equal(f.oscillators.length,7);
  f.audio.toggle();
  assert.ok(f.sources[1].cancelled);assert.ok(f.sources[1].disconnected);
  assert.ok(f.oscillators.slice(2).every(n=>n.cancelled&&n.disconnected));
  // Decoding after mute does not replay the fallback.
  for(const resolve of f.pending)resolve();
  await f.audio.foley.ready;assert.equal(f.sources.length,2);
  f.navigateHidden(true);const resumes=f.ctx.resumes;
  f.audio.toggle();assert.equal(f.ctx.resumes,resumes);
  f.audio.play('door_open');assert.equal(f.sources.length,2);
  f.navigateHidden(false);assert.equal(f.ctx.resumes,resumes+1);
  f.audio.play('door_open');assert.equal(f.sources.length,3);
  f.audio.play('beep');const beep=f.oscillators.at(-1);
  f.volume(0);assert.ok(f.sources[2].cancelled);assert.ok(beep.cancelled);
  f.audio.tone(660,.4,.07);f.audio.burst(330,.09,.18);assert.equal(f.sources.length,3);assert.equal(f.oscillators.at(-1),beep);
  f.volume(.4);f.audio.play('step');assert.equal(f.sources.length,4);
  f.audio.toggle();f.navigateHidden(true);const before=f.ctx.resumes;f.navigateHidden(false);assert.equal(f.ctx.resumes,before);
});
test('natural end disconnects synthetic graphs and removes them from later cancellation',async t=>{
  const f=fixture(t);f.unlock();await f.audio.foley.ready;
  f.audio.burst(320,.09,.18);f.audio.tone(650,.2,.07);
  const burst=f.sources.at(-1),tone=f.oscillators.at(-1);
  burst.onended();tone.onended();
  assert.ok(burst.disconnected&&burst.connected.disconnected&&burst.connected.connected.disconnected);
  assert.ok(tone.disconnected&&tone.connected.disconnected);
  f.navigateHidden(true);assert.equal(burst.cancelled,undefined);assert.equal(tone.cancelled,undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
globalThis.window={};
const {createAudio}=await import('../src/engine/audio.js');

const base=new URL('../assets/audio/foley/',import.meta.url);
const manifest=JSON.parse(readFileSync(new URL('LICENSES.json',base),'utf8'));
function audioFixture(t,{networkFail=false,decodeFail=false,delayed=false}={}){
  const sources=[], requests=[], decoded=[], filters=[], pending=[];
  const param=(value=0)=>({value,setValueAtTime(v){this.initialValue=v;this.value=v},linearRampToValueAtTime(v){this.value=v},exponentialRampToValueAtTime(v){this.value=v}});
  const node=()=>({connect(to){this.connected=to},disconnect(){this.disconnected=true}});
  const ctx={currentTime:1,sampleRate:24000,destination:{},
    createGain(){return {...node(),gain:param()}},
    createBiquadFilter(){const n={...node(),frequency:param(),Q:param()};filters.push(n);return n},
    createBuffer(c,n,r){const data=new Float32Array(n);return {getChannelData:()=>data}},
    createBufferSource(){const s={...node(),playbackRate:param(1),start(){sources.push(s)},stop(){s.stopped=true;s.onended?.()}};return s},
    createOscillator(){return {...node(),frequency:param(),start(){},stop(){}}},
    async decodeAudioData(data){if(decodeFail)throw Error('decode');const buf={data};decoded.push(buf);return buf},
    resume(){},suspend(){}
  };
  const old={fetch:globalThis.fetch,window:globalThis.window,document:globalThis.document,addEventListener:globalThis.addEventListener};
  t.after(()=>Object.assign(globalThis,old));
  globalThis.fetch=async url=>{
    requests.push(url.href);
    if(delayed)await new Promise(resolve=>pending.push(resolve));
    if(networkFail)return {ok:false};
    return {ok:true,arrayBuffer:async()=>url.href};
  };
  globalThis.window={AudioContext:function(){return ctx}};
  globalThis.document={addEventListener(){}};globalThis.addEventListener=()=>{};
  let volume=.8;
  const audio=createAudio(()=>volume);audio.init();
  return {audio,ctx,sources,requests,decoded,filters,pending,setVolume(v){volume=v;audio.volume(v)}};
}
test('actual approved PCM buffers match manifest and path-relative runtime URLs',()=>{
  assert.deepEqual(Object.fromEntries(manifest.candidates.map(c=>[c.file,c.sha256])), {"step-metal-01.wav": "9165c81e487e86229421a4ab2c13b02f718b1440c948a6b3e0eb45f7dbd07fd4", "step-metal-02.wav": "bda95570b709e97d99b17e6da05ee2835f601af90accbd02d9fae44363ed2430", "step-metal-03.wav": "4f216e4399c2f23ffa643af88fb578d044df4d1218917a111fede7a6586cae45", "door-metal-latch.wav": "9d2a2d140b47e322219b194de674322205567eb16470791f25a530e0d573cb91", "door-metal-hatch.wav": "9d0eb98728f06a589f863d45205a1c4a179ce11318a8614024dc7d0ffcd13ab3", "masklink-handshake-01.wav": "25d5acebdff4537f8a588a14a72f41f5cd1c7a1eaee31f4b09ea2859e835285d", "masklink-handshake-02.wav": "6ff4526c210d9920d0d5e707a6984c1be96b97d36cb4419a3527949ce5d25bcd"});
  for(const c of manifest.candidates){
    const b=readFileSync(new URL(c.file,base));
    assert.equal(createHash('sha256').update(b).digest('hex'),c.sha256);
    assert.equal(b.toString('ascii',0,4),'RIFF');
    assert.equal(b.toString('ascii',8,12),'WAVE');
    assert.equal(b.readUInt16LE(20),1);assert.equal(b.readUInt16LE(22),1);
    assert.equal(b.readUInt32LE(24),48000);assert.equal(b.readUInt16LE(34),16);
  }
});
test('same-source duplicates do not swallow other doors, later steps or loaded sounds',async t=>{
  const f=audioFixture(t);await f.audio.foley.ready;
  const before=f.sources.length;
  const play=(name,id)=>f.audio.play(name,{foleySource:id});
  f.ctx.currentTime=0;
  play('step','hero');play('step','hero');play('door_open','a');play('door_open','b');
  assert.equal(f.sources.length,before+3);
  f.ctx.currentTime=.008;play('door_open','a');play('locker_open','a');
  assert.equal(f.sources.length,before+4);
  f.ctx.currentTime=.21;play('step','hero');
  f.ctx.currentTime=.01;play('step','hero');
  f.audio.stopTransients();play('step','hero');
  assert.equal(f.sources.length,before+7);
});

test('actual dispatcher loads once, picks 3 distinct steps and 2 opening alternatives, no extra fallback',async t=>{
  const f=audioFixture(t);await f.audio.foley.ready;
  assert.deepEqual(f.requests.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);assert.equal(f.decoded.length,7);
  const before=f.sources.length;
  for(let i=0;i<4;i++)f.audio.play('step');
  const steps=f.sources.slice(before);assert.equal(steps.length,4);
  assert.equal(new Set(steps.slice(0,3).map(s=>s.buffer)).size,3);
  assert.equal(steps[0].buffer,steps[3].buffer);
  assert.notEqual(steps[0].playbackRate.value,steps[1].playbackRate.value);
  f.audio.play('door_open');f.audio.play('door_open');
  assert.equal(f.sources.length,before+6);
  assert.notEqual(f.sources.at(-1).buffer,f.sources.at(-2).buffer);
  assert.match(f.sources.at(-1).buffer.data,/door-metal-/);
  assert.equal(steps[0].connected.connected,f.audio.master);
  f.audio.play('whoosh');assert.equal(f.sources.at(-1).buffer,f.audio.noise);
  f.audio.play('shot');assert.notEqual(f.sources.at(-1).buffer,f.audio.noise);
  assert.deepEqual(f.requests.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);
  f.audio.toggle();assert.equal(f.audio.master.gain.value,0);assert.ok(steps.every(s=>s.stopped));
  const n=f.sources.length;f.audio.play('door_open');assert.equal(f.sources.length,n);
  f.audio.toggle();f.setVolume(0);f.audio.play('step');assert.equal(f.sources.length,n);
  f.setVolume(.4);f.audio.play('step');assert.equal(f.audio.master.gain.value,.2);assert.equal(f.sources.length,n+1);
  assert.deepEqual(f.requests.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);
});
test('known local environment distance attenuates only door/locker, and synthetic close; near and unlocated sources retain exact gains',async t=>{
  const f=audioFixture(t);await f.audio.foley.ready;
  const gain=(name,options)=>{f.audio.play(name,options);return f.sources.at(-1).connected.gain.value;};
  assert.equal(gain('door_open',{environmentalDistance:.5}),.65);assert.equal(gain('door_open',{environmentalDistance:2}),.325);assert.equal(gain('door_open',{environmentalDistance:4}),.1625);
  assert.equal(gain('locker_open',{environmentalDistance:2}),.225);assert.equal(gain('locker_open',{}),.45);
  assert.equal(gain('door_open',{environmentalDistance:NaN}),.65);assert.equal(gain('door_open',{environmentalDistance:-2}),.65);
  assert.equal(gain('step',{environmentalDistance:8}),.7);assert.equal(gain('masklink_handshake',{environmentalDistance:8}),.65);
  f.audio.play('whoosh',{environmentalDistance:2});assert.equal(f.sources.at(-1).connected.connected.gain.initialValue,.08);
  f.audio.play('whoosh');assert.equal(f.sources.at(-1).connected.connected.gain.initialValue,.16);
  f.audio.toggle();assert.equal(f.audio.master.gain.value,0);
});
test('local mechanism fallbacks keep identical distance attenuation; missing reader remains silent',async t=>{
  const f=audioFixture(t,{networkFail:true});await f.audio.foley.ready;
  f.audio.play('door_open',{environmentalDistance:2});assert.equal(f.sources.at(-1).connected.connected.gain.initialValue,.08);
  f.audio.play('locker_open',{environmentalDistance:2});assert.equal(f.sources.at(-1).connected.connected.gain.initialValue,.09);
  f.audio.play('shutter',{environmentalDistance:2});assert.equal(f.sources.at(-1).connected.connected.gain.initialValue,.18);
  const n=f.sources.length;f.audio.play('masklink_handshake',{environmentalDistance:2});assert.equal(f.sources.length,n);
});
test('pending, HTTP failure and decode failure preserve exactly one immediate synthetic cue per event',async t=>{
  for(const mode of [{delayed:true},{networkFail:true},{decodeFail:true}]){
    await t.test(JSON.stringify(mode),async st=>{
      const f=audioFixture(st,mode);const n=f.sources.length;
      f.audio.play('step');f.audio.play('door_open');
      assert.equal(f.sources.length,n+2);
      assert.ok(f.sources.slice(n).every(s=>s.buffer===f.audio.noise));
      for(const resolve of f.pending)resolve();
      await f.audio.foley.ready;
      assert.equal(f.sources.length,n+2,'no delayed duplicate');
      f.audio.play('step');assert.equal(f.sources.length,n+3);
      assert.equal(f.sources.at(-1).buffer===f.audio.noise,!mode.delayed);
      assert.deepEqual(f.requests.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);
    });
  }
});
test('actual manual door branch uses new cue only on successful open; close and deny unchanged',()=>{
 const s=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8');
 const branch=s.slice(s.indexOf("  if (tag.startsWith('door:'))"),s.indexOf('  const chr = Object.values(CHARACTERS)'));
 const sounds=[],positions=[],d={id:'A',target:0,access:1,node:{position:{x:3,z:4}}};
 const ctx={tag:'door:A',deps:{player:{root:{position:{x:0,z:0}}}},State:{player:{access:1}},World:{doors:{A:d},setDoor(id,open){if(d.target===Number(open))return false;d.target=Number(open);return true;}},Audio:{play:(n,opt)=>{sounds.push(n);positions.push(opt?.environmentalDistance)}},toast(){},t:k=>k};
 const helper=s.slice(s.indexOf('function environmentalFoleyOptions('),s.indexOf('\n}',s.indexOf('function environmentalFoleyOptions('))+2);
 runInNewContext(helper+'\nfunction go(){'+branch+'}',ctx);
 ctx.go();assert.deepEqual(sounds,['door_open']);ctx.go();assert.deepEqual(sounds,['door_open','whoosh']);assert.deepEqual(positions,[5,5]);
 d.access=2;ctx.go();assert.equal(sounds.at(-1),'deny');
 d.access=1;ctx.World.setDoor=()=>false;const n=sounds.length;ctx.go();assert.equal(sounds.length,n);
 assert.match(s,/if \(d.target < \.5\) \{ if\(World\.setDoor\(d\.id, true\)\)\{ Audio\.play\('door_open',environmentalFoleyOptions\(d\.node\?\.position,deps\.player\?\.root\?\.position\)\); Game\.notify\('door:open'\); \} \}/);
});

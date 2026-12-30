import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=(file)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const loadFoley=(type,globals)=>runInNewContext(source('src/engine/foley-sfx.js',type).replace('export function createFoleySound','function createFoleySound').replaceAll('import.meta.url',JSON.stringify('http://127.0.0.1:8000/src/engine/foley-sfx.js'))+'\ncreateFoleySound;',{...globals,URL});
function fixture(type){
 const handlers=new Map(),starts=[],nodes=[],fetches=[],cancels=[];
 const param=(v=0)=>({value:v,linearRampToValueAtTime(v,t){this.value=v;this.rampUntil=t},cancelAndHoldAtTime(t){cancels.push(t)},setValueAtTime(v){this.value=v},exponentialRampToValueAtTime(v){this.value=v}});
 const node=(kind,extra={})=>{const n={kind,connected:null,connect(to){this.connected=to},disconnect(){this.disconnected=true},...extra};nodes.push(n);return n};
 let resumes=0,suspends=0;
 const ctx={sampleRate:1000,currentTime:4,destination:{},createGain(){return node('gain',{gain:param()})},createBiquadFilter(){return node('filter',{frequency:param(),Q:param()})},createBuffer(c,n,s){return {getChannelData:()=>new Float32Array(n)}},createBufferSource(){return node('source',{playbackRate:param(1),start(){starts.push(this)},stop(){this.stopped=true}})},createOscillator(){return node('osc',{frequency:param(),start(){starts.push(this)},stop(){this.stopped=true}})},decodeAudioData:async data=>({data}),resume(){resumes++},suspend(){suspends++}};
 const Bus={on(e,fn){handlers.set(e,fn)},emit(e,p){handlers.get(e)?.(p)}},State={player:{location:'loc_main'}},document={hidden:false,addEventListener(e,fn){handlers.set(e,fn)}};
 const foley=loadFoley(type,{fetch:async u=>{fetches.push(u.href);return{ok:true,arrayBuffer:async()=>u.href}}});
 const script=source('src/engine/audio.js',type).replace(/^import .*;\r?\n/gm,'').replace('export function createAudio','function createAudio')+'\ncreateAudio;';
 const fn=runInNewContext(script,{Bus,State,window:{AudioContext:function(){return ctx}},document,addEventListener(){},createCombatSound:()=>({play(){return false},stop(){}}),createFoleySound:foley});
 const audio=fn(()=>.8);audio.init();
 return {audio,Bus,State,document,starts,nodes,fetches,cancels,ctx,counters:()=>({resumes,suspends})};
}
const c=fixture('candidate');await c.audio.foley.ready;
const initial=(f)=>{const filters=f.nodes.filter(n=>n.kind==='filter'),gains=f.nodes.filter(n=>n.kind==='gain');return {lowpass:filters[0].frequency.value,bandpass:filters[1].frequency.value,hum:gains[1].gain.value,noise:gains[4].gain.value}};
const old=initial(c);assert.deepEqual(old,{lowpass:210,bandpass:400,hum:.05,noise:.013});
c.State.player.location='loc_corridor';c.Bus.emit('location',{id:'loc_corridor'});
assert.deepEqual(initial(c),{lowpass:165,bandpass:300,hum:.034,noise:.009});assert.equal(c.cancels.length,4);
const sameNodes=c.nodes.length,sameStarts=c.starts.length;
c.Bus.emit('location',{id:'loc_corridor'});assert.equal(c.cancels.length,4,'same committed room no repeat');
c.State.player.location='loc_medbay';c.Bus.emit('loaded');
assert.deepEqual(initial(c),{lowpass:190,bandpass:480,hum:.028,noise:.012});
c.document.hidden=true;c.Bus.emit('visibilitychange');c.State.player.location='loc_main';c.Bus.emit('location',{id:'loc_main'});c.document.hidden=false;c.Bus.emit('visibilitychange');
assert.deepEqual(initial(c),old);assert.equal(c.nodes.length,sameNodes);assert.equal(c.starts.length,sameStarts);assert.deepEqual(c.fetches.map(u=>u.split("/").at(-1)).sort(),["door-metal-hatch.wav", "door-metal-latch.wav", "masklink-handshake-01.wav", "masklink-handshake-02.wav", "step-metal-01.wav", "step-metal-02.wav", "step-metal-03.wav"]);assert.equal(new Set(c.fetches).size,7);
assert.equal(c.nodes.filter(n=>n.kind==='filter')[0].frequency.rampUntil,4.35);
const n=c.starts.length;c.audio.play('locker_open');assert.equal(c.starts.length,n+1);assert.match(c.starts.at(-1).buffer.data,/door-metal-latch\.wav$/);assert.equal(c.starts.at(-1).connected.gain.value,.45);
c.audio.toggle();assert.ok(c.starts.at(-1).stopped);assert.ok(c.starts.at(-1).disconnected);assert.ok(c.starts.at(-1).connected.disconnected);
const graph=()=>({nodes:c.nodes.length,starts:c.starts.length}),stable=graph(),counters=c.counters();
c.audio.toggle();assert.equal(c.audio.enabled,true);assert.equal(c.audio.master.gain.value,.4);assert.equal(c.counters().resumes,counters.resumes+1);
for(let i=0;i<3;i++){
 c.State.player.location='loc_corridor';c.Bus.emit('location',{id:'loc_corridor'});assert.deepEqual(initial(c),{lowpass:165,bandpass:300,hum:.034,noise:.009});
 c.State.player.location='loc_main';c.Bus.emit('location',{id:'loc_main'});assert.deepEqual(initial(c),old);
}
c.State.player.location='loc_medbay';c.Bus.emit('loaded');assert.deepEqual(initial(c),{lowpass:190,bandpass:480,hum:.028,noise:.012});
c.document.hidden=true;c.Bus.emit('visibilitychange');assert.equal(c.counters().suspends,counters.suspends+1);
c.audio.toggle();assert.equal(c.audio.enabled,false);assert.equal(c.audio.master.gain.value,0);
c.audio.toggle();assert.equal(c.audio.enabled,true);assert.equal(c.audio.master.gain.value,.4);assert.equal(c.counters().resumes,counters.resumes+1,'unmute while hidden does not resume');
c.document.hidden=false;c.Bus.emit('visibilitychange');assert.equal(c.counters().resumes,counters.resumes+2);
assert.deepEqual(graph(),stable,'three room round trips, load, hide and mute/unmute keep one ambience graph');
function locker(type,{already=false,denied=false,pressFail=false,pressThrow=false}={}){
 const src=source('src/engine/interaction.js',type),start=src.indexOf('function openBaggageLocker('),end=src.indexOf('\n}',start)+2;
 assert(start>=0&&end>start);
 const audio=[],presses=[];let opened=0,closed;
 const positions=[];const obj={position:{x:3,z:4},userData:{lockerOpen:already,pressAnim(){presses.push(true);if(pressThrow)throw Error('no');if(!pressFail)obj.userData.lockerOpen=!obj.userData.lockerOpen}}};
 const ctx={PROPS:{library_3:{access:denied?2:1}},host:()=>({mode:'local'}),deps:{battle:false,photoMode:false,player:{root:{position:{x:0,z:0}}}},inReach:()=>true,State:{player:{location:'loc_main',access:1}},Items:{activeMemberId:()=> 'noa'},World:{interactives:{library_3:obj}},Audio:{play:(n,opt)=>{audio.push(n);positions.push(opt?.environmentalDistance)}},Baggage:{rows:()=>[]},Core:{host:()=>({dispatch(){}})},t:k=>k,toast(){},reportActionError(){},UI:{openBaggage(a,b,c){opened++;closed=c}},baggageSession:null};
 const i=src.indexOf('function environmentalFoleyOptions('),j=src.indexOf('\n}',i)+2;
 runInNewContext(src.slice(i,j)+'\n'+src.slice(start,end)+'\nopenBaggageLocker("library_3",obj);',{...ctx,obj});
 return {audio,presses,opened,closed,obj,positions};
}

let l=locker('candidate');assert.deepEqual(l.audio,['locker_open']);assert.deepEqual(l.positions,[5]);assert.equal(l.opened,1);l.closed();assert.deepEqual(l.audio,['locker_open'],'close is no fake recorded opening');
assert.deepEqual(locker('candidate',{already:true}).audio,[]);
assert.deepEqual(locker('candidate',{denied:true}).audio,['deny']);
assert.deepEqual(locker('candidate',{pressFail:true}).audio,[]);assert.equal(locker('candidate',{pressFail:true}).opened,0);
assert.deepEqual(locker('candidate',{pressThrow:true}).audio,[]);assert.equal(locker('candidate',{pressThrow:true}).opened,0);
console.log('Room ambience keeps one graph; confirmed existing latch sample plays exactly once.')

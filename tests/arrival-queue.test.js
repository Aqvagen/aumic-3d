import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrivalQueue,registrationDialogue} from '../src/world/arrival-queue.js';
const nearPoint=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z)<.05;
const actor=(x,z)=>({position:{x,z},rotation:{y:0},userData:{},visible:true});
function setup(){
 const props={cross:actor(0,-6.35),emil_sato:actor(0,-4.6),arrival_queue_marek:actor(0,-3.3)};
 const room={id:'loc_main',npcs:[{id:'emil_sato',x:0,z:-4.6},{id:'arrival_queue_marek',x:0,z:-3.3}],arrivalQueue:{firstTerminal:{x:3.4,z:-5.55},counter:{x:0,z:-4.6},secondExit:{x:2,z:4},lineBack:{x:0,z:-2}}};
 const flags={},nav={strictRoute:(p,t)=>[{...t}],resolve:(p,t)=>t};let returned=0;
 const q=createArrivalQueue(room,props),tick=(n=1,extra={})=>{for(let i=0;i<n;i++)q.update(.1,nav,{flags,positions:[],onQueueFact:k=>flags[k]=true,onQueueReturn:()=>returned++,...extra});};
 return {q,props,flags,tick,get returned(){return returned;}};
}
test('First finishes then moves to terminal; second goes to counter and completes normal queue',()=>{
 const {q,props,flags,tick}=setup();tick(1);assert.equal(q.caption().text,'dlg.arrival_queue.first_cross');
 tick(10,{paused:true});assert.equal(props.emil_sato.position.x,0);
 tick(75);assert.equal(flags.f_arrival_queue_first_done,true);assert.equal(registrationDialogue(flags),'arrival_queue.conflict');
 tick(130);assert.equal(flags.f_arrival_queue_done,undefined);tick(120);assert.equal(flags.f_arrival_queue_done,true);assert.equal(registrationDialogue(flags),null);
 tick(150);assert.ok(nearPoint(props.arrival_queue_marek.position,{x:2,z:4}));assert.equal(props.emil_sato.visible,true);
});
test('Voluntary return orders movement once, then waits; pressure output is not repeated',()=>{
 const a=setup();a.tick(75);a.flags.f_arrival_queue_wait=true;a.tick(1);assert.equal(a.returned,1);assert.equal(registrationDialogue(a.flags),'arrival_queue.waiting');a.tick(60);assert.equal(a.returned,1);assert.ok(a.flags.f_arrival_queue_done);
 const b=setup();b.tick(75);b.flags.f_arrival_queue_done=true;b.flags.f_arrival_queue_grudge=true;b.tick(120);assert.equal(registrationDialogue(b.flags),null);assert.ok(nearPoint(b.props.arrival_queue_marek.position,{x:2,z:4}));assert.equal(b.flags.f_arrival_queue_grudge,true);
});
test('Existing registered save does not replay the queue',()=>{const a=setup();a.flags.registered=true;a.tick(1);assert.equal(a.props.emil_sato.position.x,3.4);assert.ok(nearPoint(a.props.arrival_queue_marek.position,{x:2,z:4}));assert.equal(a.q.caption(),null);assert.equal(registrationDialogue(a.flags),null);});

globalThis.window={};const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const {State,Game,Dialogue,Save}=await import('../src/core.js');
function start(){if(State.dialogue)Dialogue.end();Game.newGame(1,{intro:false});if(State.dialogue)Dialogue.end();State.player.location='loc_main';assert.equal(Dialogue.start('arrival_queue.conflict'),true);}
function choose(id){const c=Dialogue._view(State.dialogue.id).choices.find(c=>c.id===id);assert.ok(c,id);assert.equal(Dialogue.choose(c.index),true);}
for(const [good,branch] of [[true,'arrival_queue.pressure_success'],[false,'arrival_queue.pressure_fail']])test('Actual check '+(good?'success':'failure')+' leads to Cross; only failure leaves grudge',async()=>{
 start();const r=Math.random;try{Math.random=()=>good?.9999:0;choose('queue_pressure');await new Promise(r=>setTimeout(r,980));}finally{Math.random=r;}
 assert.equal(State.dialogue.id,branch);assert.equal(!!State.flags.f_arrival_queue_grudge,!good);assert.equal(State.flags.f_arrival_queue_done,true);assert.equal(Dialogue.advance(),true);assert.equal(State.dialogue.id,'cross.hub');Dialogue.end();
 const saved=JSON.parse(Save.serialize());assert.equal(Save.apply(saved),true);assert.equal(!!State.flags.f_arrival_queue_grudge,!good);
});
test('Actual voluntary return has no grudge and no registration reward',()=>{start();choose('queue_return');assert.equal(State.flags.f_arrival_queue_wait,true);assert.equal(!!State.flags.f_arrival_queue_grudge,false);assert.equal(!!State.flags.registered,false);choose('queue_return_end');assert.equal(!!State.dialogue,false);});

test('Marek stays at registration while the player leaves the queue, and both actors enable walk playback',()=>{
 const a=setup();a.tick(75);assert.ok(a.flags.f_arrival_queue_first_done);
 assert.ok(a.props.emil_sato.userData.npcRoutine);assert.ok(a.props.arrival_queue_marek.userData.npcRoutine);
 a.tick(500,{listener:{x:8,z:3}});assert.equal(a.flags.f_arrival_queue_done,undefined);assert.equal(registrationDialogue(a.flags),'arrival_queue.conflict');
 a.tick(100,{listener:{x:0,z:-2}});assert.equal(a.flags.f_arrival_queue_done,undefined);
 a.flags.f_arrival_queue_wait=true;a.tick(1,{listener:{x:4,z:-3}});assert.equal(a.returned,1);a.tick(20,{listener:{x:4,z:-3}});assert.equal(a.flags.f_arrival_queue_done,undefined);
 a.tick(60,{listener:{x:0,z:-2}});assert.equal(a.flags.f_arrival_queue_done,true);
});

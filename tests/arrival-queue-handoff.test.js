import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrivalQueue} from '../src/world/arrival-queue.js';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const actor=(x,z)=>({position:{x,z},rotation:{y:0},userData:{},visible:true});
const DONE='f_arrival_queue_done',FIRST='f_arrival_queue_first_done', WAIT='f_arrival_queue_wait';
function setup(){
 const props={cross:actor(0,-6.35),emil_sato:actor(0,-4.6),arrival_queue_marek:actor(0,-3.3)};
 const lineBack={x:0,z:-2},counter={x:0,z:-4.6};
 const room={id:'loc_main',npcs:[{id:'emil_sato',x:0,z:-4.6},{id:'arrival_queue_marek',x:0,z:-3.3}],arrivalQueue:{firstTerminal:{x:3.4,z:-5.55},counter,secondExit:{x:2,z:4},lineBack}};
 const flags={[FIRST]:true,[WAIT]:true},nav={strictRoute:(p,t)=>[{...t}],resolve:(p,t)=>t};
 let calls=[],blocked=false;
 const q=createArrivalQueue(room,props),tick=(n=1,extra={})=>{for(let i=0;i<n;i++)q.update(.1,blocked?{...nav,strictRoute:()=>[]}:nav,{flags,positions:[],listener:lineBack,queueInputIdle:true,onQueueFact:k=>flags[k]=true,onQueueHandoff:p=>calls.push(p),...extra});};
 function finish(){for(let i=0;i<100&&!flags[DONE];i++)tick();assert.ok(flags[DONE]);assert.equal(calls.length,0);}
 return {q,props,flags,tick,finish,calls,counter,block:()=>{blocked=true}};
}
test('natural completion waits for Marek to clear the counter and fires once',()=>{const a=setup();a.finish();a.tick(4);assert.equal(a.calls.length,0);a.tick(60);assert.deepEqual(a.calls,[a.counter]);a.tick(100);assert.equal(a.calls.length,1);assert.equal(a.q.checking(),false);});
for(const [name,extra] of [['leaving',{listener:{x:8,z:2}}],['other action',{target:'emil_sato'}],['movement',{queueInputIdle:false}],['modal',{paused:true}],['alarm',{arrivalAlarm:{}}]])test(name+' cancels automatic handoff permanently',()=>{const a=setup();a.finish();a.tick(1,extra);a.tick(100);assert.equal(a.calls.length,0);});
test('blocked departure expires safely',()=>{const a=setup();a.finish();a.block();a.tick(100);assert.equal(a.calls.length,0);});
test('done flag externally set or loaded does not replay',()=>{const a=setup();a.flags[DONE]=true;a.tick(100);assert.equal(a.calls.length,0);a.q.reset(a.flags);a.tick(100);assert.equal(a.calls.length,0);});
test('reset during pending cancels automatic interaction',()=>{const a=setup();a.finish();a.q.reset(a.flags);a.tick(100);assert.equal(a.calls.length,0);});
test('no listener or player already busy at natural completion never arms',()=>{const a=setup();a.tick(70,{queueInputIdle:false});assert.ok(a.flags[DONE]);a.tick(100);assert.equal(a.calls.length,0);});
const source=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8').match(/function arrivalQueueInputIdle\(\)\{[\s\S]*?(?=function routeTo\()/)[0];
function api(opts={}){
 const cross={position:{x:0,z:-6.35},visible:true,userData:{npcId:'cross'}};
 const deps={player:{ready:true,root:{position:{y:0}}},...opts.deps},State={flags:{[DONE]:true,...opts.flags},player:{}},World={interactives:{cross,...opts.objects},nav:{resolve:(a,b)=>b}},UI={isBlocked:()=>!!opts.blocked},calls=[];
 const ctx={deps,State,World,UI,localArrivalTalk:()=>true,seatSession:null,pending:null,path:[],THREE:{Vector3:class{constructor(x,y,z){Object.assign(this,{x,y,z});}}},M:{interactRadius:2},segmentHitsWall:()=>!!opts.wall,inReach:()=>!!opts.close,interact:tag=>calls.push(tag)};
 ctx.routeTo=p=>{calls.push(p);if(!opts.routeFail)ctx.path.push(p);else ctx.pending=null;};
 vm.createContext(ctx);vm.runInContext(source,ctx);
 return {ctx,calls,run:()=>ctx.beginArrivalQueueHandoff({x:0,z:-4.6})};
}
test('engine delegates directly if reachable or takes strict pending route',()=>{let a=api({close:true});assert.equal(a.run(),true);assert.deepEqual(a.calls,['cross']);a=api();assert.equal(a.run(),true);assert.equal(a.ctx.pending,'cross');assert.equal(a.calls.length,1);});
test('engine rejects active input, occupied counter, blocked LOS or failed route',()=>{for(const config of [{deps:{currentSpeed:1}},{blocked:true},{flags:{registered:true}},{objects:{other:{position:{x:0,z:-4.6},userData:{npcId:'other'}}}},{wall:true},{routeFail:true}]){const a=api(config);assert.equal(a.run(),false);assert.equal(a.ctx.pending,null);}});

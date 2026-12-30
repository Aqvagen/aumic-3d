import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createArrivalQueue } from '../src/world/arrival-queue.js';

const room=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(r=>r.id==='loc_main');
const worldSource=readFileSync(new URL('../src/world/index.js',import.meta.url),'utf8');
const engineSource=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
const worldReset=worldSource.slice(worldSource.indexOf('  World.resetNpcRoutines='),worldSource.indexOf('  World.update = function',worldSource.indexOf('  World.resetNpcRoutines=')));
const restoreStart=engineSource.indexOf('async function restoreLocation(');
const restore=engineSource.slice(restoreStart,engineSource.indexOf('\nlet demoLoadedOnce',restoreStart));
assert.ok(worldReset.includes('arrivalQueue')&&restore.includes('resetNpcRoutines'));
const point=(x,z)=>({x,z});

for(const [label,flags,first,second] of [
 ['registered',{registered:true},room.arrivalQueue.firstTerminal,room.arrivalQueue.secondExit],
 ['partial',{f_arrival_queue_first_done:true},room.arrivalQueue.firstTerminal,room.arrivalQueue.counter],
 ['fresh',{},point(0,-4.6),point(0,-3.3)]
])for(const recovery of [false,true])test(label+' save: queue anchors match loaded flags before first frame'+(recovery?' (fallback)':''),async()=>{
 const props=Object.fromEntries(room.npcs.map(n=>[n.id,{position:point(n.x,n.z),rotation:{y:0},userData:{},visible:true}]));
 const arrivalQueue=createArrivalQueue(room,props);
 const World={nav:{locationAt:()=>room.id,resolve:(_,p)=>p}};
 const stale={registered:!flags.registered,f_arrival_queue_first_done:true};
 arrivalQueue.reset(stale);
 // Both the actual world closure and engine restore function are executed, not
 // a direct call to reset(flags). No world tick runs before the placement.
 const placed=[];
 const ctx={World,room,built:{props},arrivalQueue,routines:{resetGuardAmbient(){}},routineNpcs:[],
  createNpcRoutines:()=>({}),bindNpcRoutines(){},
  State:{flags,started:true,world:{}},pendingArrival:null,roomPlace:{location:room.id,x:0,z:0},
  supersedeRoomTransition:()=>null,mountedCorpseSignature:"",corpseSignature:()=>"",
  resumeVonomDeparture:()=>false,currentRoom:room,roomNPCSignature:'old',projectArrivalNPCs:()=>[],npcsSignature:()=>recovery?'new':'old',
  reloadRoom:async()=>{throw Error('test fallback')},
  placeHero:(p)=>placed.push(p),toast(){},t:s=>s,console:{warn(){}}
 };
 runInNewContext(worldReset+'\n'+restore,ctx);
 await ctx.restoreLocation({roomId:room.id,pose:{x:1,z:2},npcRestore:true});
 assert.equal(placed.length,1);
 assert.deepEqual(props.emil_sato.position,first);
 assert.deepEqual(props.arrival_queue_marek.position,second);
 assert.equal(arrivalQueue.caption(),null);
 assert.equal(!!props.emil_sato.userData.npcMoving,false);
 assert.equal(!!props.arrival_queue_marek.userData.npcMoving,false);
});

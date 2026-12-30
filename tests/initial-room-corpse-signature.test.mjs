import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {corpseRecords} from '../src/core/corpse-loot.js';
const source=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
const world=readFileSync(new URL('../src/world/index.js',import.meta.url),'utf8');
const extract=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
const init=extract(source,"let mountedCorpseSignature=",'\n');
const signature=extract(source,'const corpseSignature=','\n');
const mount=extract(source,'currentRoom = mounted.room;','/*');
const restore=extract(source,'async function restoreLocation(request) {','\nlet demoLoadedOnce');
const build=extract(world,'export async function mountWorldNew(','\n  return {');
assert.ok(build.includes('buildInto(world, roomId, slice, true)')&&!build.includes('session.onEnterRoom('));
function fixture(){
 let reloads=0,placements=0,failReload=false;const room={id:'loc_main'},state={world:{corpseLoot:[]},flags:{}};
 const ctx={State:state,corpseRecords,mounted:{room},currentRoom:null,pendingArrival:null,roomPlace:{location:room.id,x:0,z:0},
  World:{interactives:{},nav:{locationAt:()=>room.id,resolve:(_,p)=>p},resetNpcRoutines(){}},supersedeRoomTransition:()=>null,
  resumeVonomDeparture:()=>false,projectArrivalNPCs:()=>[],npcsSignature:()=>'',roomNPCSignature:'',enemyNodeCache:null,
  reloadRoom:async()=>{reloads++;if(failReload)throw Error('fixture reload failed');return{room}},placeHero(){placements++},toast(){},t:x=>x,console:{warn(){}}};
 runInNewContext(init+'\n'+signature+'\n'+mount+'\n'+restore,ctx);
 return{ctx,state,room,fail:v=>{failReload=v},restore:()=>ctx.restoreLocation({roomId:room.id,pose:{x:0,z:0},npcRestore:true}),counts:()=>({reloads,placements})};
}
test('ordinary first same-room New reuses exactly the mounted empty corpse projection',async()=>{
 const f=fixture();await f.restore();assert.deepEqual(f.counts(),{reloads:0,placements:1});
});
test('genuine corpse projection change reloads once; repeated load of same save does not',async()=>{
 const f=fixture();await f.restore();const base=f.counts().reloads;
 f.state.world.corpseLoot=[{room:'loc_main',id:'dead_guard',type:'guard',x:1,z:2,facing:0,remaining:[]}];
 await f.restore();assert.equal(f.counts().reloads,base+1);await f.restore();assert.equal(f.counts().reloads,base+1);
 f.state.world.corpseLoot=[];await f.restore();assert.equal(f.counts().reloads,base+2);await f.restore();assert.equal(f.counts().reloads,base+2);
});
test('deliberate corpseReset still rebuilds even when the projection matches',async()=>{
 const f=fixture();await f.restore();const base=f.counts().reloads;
 await f.ctx.restoreLocation({roomId:f.room.id,pose:null,npcRestore:true,corpseReset:true});assert.equal(f.counts().reloads,base+1);
});

test('failed rebuild does not mark an unmounted corpse signature and leaves saved corpse intact',async()=>{
 const f=fixture();await f.restore();const base=f.counts().reloads;
 const corpses=[{room:'loc_main',id:'dead_guard',type:'guard',x:1,z:2,facing:0,remaining:[{id:'medkit',count:1}]}];
 f.state.world.corpseLoot=JSON.parse(JSON.stringify(corpses));f.fail(true);await f.restore();assert.equal(f.counts().reloads,base+1);assert.deepEqual(f.state.world.corpseLoot,corpses);
 f.fail(false);await f.restore();assert.equal(f.counts().reloads,base+2);await f.restore();assert.equal(f.counts().reloads,base+2);assert.deepEqual(f.state.world.corpseLoot,corpses);
});

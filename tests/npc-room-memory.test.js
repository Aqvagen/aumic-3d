import test from 'node:test';
import assert from 'node:assert/strict';
import {createNpcRoomMemory} from '../src/world/npc-room-memory.js';
const routine=(snapshot, log)=>({snapshot:()=>snapshot,restore:(state,validate)=>{log.push(state);return state&&validate('npc',state.npc)?1:0;}});
test('room transitions capture old local state and restore only the destination snapshot',()=>{
 const rooms={},logs=[],m=createNpcRoomMemory({read:id=>rooms[id],write:(id,state)=>rooms[id]=state});
 const a={npc:{x:2,z:1}},b={npc:{x:4,z:3}};
 m.bind('main',routine(a,logs),()=>true);m.detach();
 m.bind('med',routine(b,logs),()=>true);m.detach();
 assert.deepEqual(rooms,{main:a,med:b});
 assert.equal(m.bind('main',routine({},logs),()=>true),1);assert.deepEqual(logs.at(-1),a);
});
test('loading a different save never writes the old scene into new state',()=>{
 let state={},allow=true;const log=[],m=createNpcRoomMemory({read:id=>state[id],write:(id,s)=>state[id]=s,canCapture:()=>allow});
 m.bind('main',routine({npc:{x:9,z:9}},log),()=>true);
 state={main:{npc:{x:1,z:2}}};allow=false;assert.equal(m.detach(),false);
 assert.deepEqual(state.main,{npc:{x:1,z:2}});
 assert.equal(m.bind('main',routine({},log),()=>true),1);assert.deepEqual(log.at(-1),state.main);
});
test('new slot without state stays empty; coop memory does not read or write',()=>{
 let count=0,local=false;const logs=[],m=createNpcRoomMemory({read:()=>{count++;return {};},write:()=>count++,enabled:()=>local});
 m.bind('main',routine({},logs),()=>true);m.detach();assert.equal(count,0);
 local=true;m.bind('main',routine({},logs),()=>false);assert.equal(count,1);
});

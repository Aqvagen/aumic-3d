import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizePartyGroups,splitGroup,selectMember} from '../src/core/party-groups.js';
import {capturePartyRoom,partyRoomMembers,partyFollowers,arrivePartyGroup,battleRoomMembers} from '../src/engine/party-locations.js';
const roster=['noa','uni7','mate'], pose={roomId:'loc_main',x:0,z:1,facing:0};
const init=()=>splitGroup(normalizePartyGroups(null,roster,pose,'noa'),['uni7','mate']);
test('movement and map/door transition relocate only one selected group',()=>{
 const a=init(), b=capturePartyRoom(a,'loc_main',[{id:'noa',x:7,z:8,facing:2},{id:'uni7',x:3,z:2,facing:1}]);
 const c=arrivePartyGroup(selectMember(b,'uni7'),'loc_medbay',{x:5,z:8,facing:3});
 assert.deepEqual(c.participants.noa,{roomId:'loc_main',x:7,z:8,facing:2});
 assert.equal(c.participants.uni7.roomId,'loc_medbay');assert.equal(c.participants.mate.roomId,'loc_medbay');
 assert.deepEqual(partyFollowers(c,'uni7',roster),['mate']);
 assert.deepEqual(partyRoomMembers(c,'loc_main',roster),['noa']);
 // Remote stale model cannot overwrite the recorded pose.
 const d=capturePartyRoom(c,'loc_medbay',[{id:'noa',x:99,z:99,facing:9}]);
 assert.equal(d,c);
});
test('restore/switch preserves positions of other members including same-room separated actor',()=>{
 let a=init();a=capturePartyRoom(a,'loc_main',[{id:'mate',x:4,z:7,facing:1},{id:'uni7',x:8,z:9,facing:2}]);
 const b=arrivePartyGroup(selectMember(a,'uni7'),'loc_main',{x:8,z:9,facing:2},{restore:true});
 assert.equal(b.participants.mate.x,4);assert.equal(b.participants.noa.x,0);
 assert.deepEqual(partyRoomMembers(b,'loc_main',roster),roster);
});
test('combat picks only members inside active room/zone, not remote actors with same xy',()=>{
 const a=arrivePartyGroup(selectMember(init(),'uni7'),'loc_medbay',{x:1,z:1,facing:0});
 assert.deepEqual(battleRoomMembers(a,'loc_medbay',roster,{x:0,z:0,w:10,d:10},[{id:'noa',x:1,z:1},{id:'uni7',x:1,z:1},{id:'mate',x:99,z:1}]),['uni7']);
});

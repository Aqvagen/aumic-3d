import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};
const {State,Game,Save,PartyGroups,setHostMode,testCond,Dialogue}=await import('../src/core.js');
import {splitGroup,relocateGroup} from '../src/core/party-groups.js';
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
function fresh(){setHostMode('local');store.clear();Game.newGame(1,{intro:false});}
test('PARTY-SPLIT legacy/new game stays unsplit; a separate group persists in a real save',()=>{
 fresh();assert.equal(State.player.partyGroups,null);
 State.flags.uni7_joined=true;
 const original=PartyGroups.sync({initialize:true});
 assert.ok(original.participants.noa);assert.ok(original.participants.uni7);
 const split=splitGroup(original,['uni7']);
 const away=relocateGroup(split,'uni7','loc_medbay',{uni7:{x:4,z:9,facing:1}});
 State.player.partyGroups=away;
 assert.equal(Save.save(true,'manual-1'),true);
 assert.equal(Save.save(true,'manual-2'),true);
 State.player.partyGroups=null;Game.newGame(1,{intro:false});
 assert.equal(State.player.partyGroups,null);
 assert.equal(Save.load(true,'manual-1'),true);
 assert.equal(State.player.partyGroups.participants.uni7.roomId,'loc_medbay');
 assert.equal(State.player.partyGroups.participants.noa.roomId,'loc_main');
 assert.equal(State.player.partyGroups.participants.uni7.x,4);
 assert.equal(State.player.partyGroups.participants.uni7.z,9);
 assert.equal(State.player.partyGroups.activeMember,'noa');
 assert.equal(State.player.location,'loc_main');
 const legacy=JSON.parse(Save.serialize());delete legacy.player.partyGroups;
 assert.equal(Save.apply(legacy),true);assert.equal(State.player.partyGroups,null);
});
test('PARTY-SPLIT no local group normalization in coop',()=>{
 fresh();setHostMode('net');assert.equal(PartyGroups.sync({initialize:true}),null);
 setHostMode('local');
});

test('Noah-only personal topics are not available to switched companions',()=>{
 fresh();const condition={member:'noa',quest:'active:q_noa_daughter'};
 assert.equal(testCond(condition).ok,true);
 State.player.activeMember='uni7';
 assert.equal(testCond(condition).ok,false);
 assert.equal(testCond({all:[condition,{always:true}]}).ok,false);
 State.player.activeMember='noa';assert.equal(testCond(condition).ok,true);
});

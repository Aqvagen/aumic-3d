import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};
const store=new Map();globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
const {State,Game,Save,PartyGroups,PartyInformation,applyEffect,Knowledge,applyIntent,Bus,setHostMode,testCond}=await import('../src/core.js');
import {splitGroup,joinGroups,selectMember,relocateGroup} from '../src/core/party-groups.js';
import {codexStateFromGame} from '../src/core/codex-visibility.js';
function fresh(){setHostMode('local');store.clear();Game.newGame(1,{intro:false});State.flags.uni7_joined=true;PartyGroups.sync({initialize:true});}
function change(next){const old=State.player.partyGroups;State.player.partyGroups=next;State.player.activeMember=next.activeMember;PartyInformation.transition(old,next);}
test('C2 real effects, scope switch, read intents, globally unique notifications and physical merge',()=>{
 fresh();applyEffect({knowledgeFound:'cross_admin',codexFound:'cx_cross'});
 change(splitGroup(State.player.partyGroups,['uni7']));
 const events=[];const off=Bus.on('world:event',e=>events.push(e));
 applyEffect({knowledgeFound:'vonom_medical',codexFound:'cx_vonom',flags:{f_c2_global:true}});
 assert.equal(Knowledge.isFound('vonom_medical'),true);assert.equal(applyIntent('readKnowledge',{id:'vonom_medical'}).ok,true);
 change(selectMember(State.player.partyGroups,'uni7'));
 assert.equal(Knowledge.isFound('cross_admin'),true);assert.equal(Knowledge.isFound('vonom_medical'),false);
 assert.equal(testCond({knowledge:'vonom_medical'}).ok,false);
 assert.equal(applyIntent('readKnowledge',{id:'vonom_medical'}).ok,false);
 assert.equal(codexStateFromGame(State).flags['found:cx_vonom'],undefined);assert.equal(State.flags['found:cx_vonom'],true);
 assert.equal(codexStateFromGame(State).facts.f_c2_global,true);
 applyEffect({knowledgeFound:'mira_archive',codexFound:'cx_mira'});
 change(selectMember(State.player.partyGroups,'noa'));
 assert.equal(Knowledge.isFound('mira_archive'),false);
 change(joinGroups(State.player.partyGroups,'noa','uni7'));
 assert.equal(Knowledge.isFound('mira_archive'),true);assert.equal(Knowledge.isRead('vonom_medical'),true);
 assert.equal(codexStateFromGame(State).flags['found:cx_mira'],true);
 assert.equal(events.filter(e=>e==='knowledge:vonom_medical').length,1);
 assert.equal(events.filter(e=>e==='knowledgeRead:vonom_medical').length,1);
 off();
});
test('C2 saved separated group does not relearn someone else’s facts on load, including legacy flag migration',()=>{
 fresh();change(splitGroup(State.player.partyGroups,['uni7']));
 applyEffect({knowledgeFound:'vonom_medical',flags:{f_noa_medical_lead:true},codexFound:'cx_vonom'});
 change(selectMember(State.player.partyGroups,'uni7'));
 assert.equal(Knowledge.isFound('vonom_medical'),false);
 assert.equal(Save.save(true,'manual-1'),true);
 Game.newGame(1,{intro:false});
 assert.equal(Save.load(true,'manual-1'),true);
 assert.equal(State.player.activeMember,'uni7');assert.equal(Knowledge.isFound('vonom_medical'),false);
 assert.equal(State.flags.f_noa_medical_lead,true);
 change(selectMember(State.player.partyGroups,'noa'));
 assert.equal(Knowledge.isFound('vonom_medical'),true);
});
test('C2 visiting a repeatable source separately does not announce the same discovery or reading twice',()=>{
 fresh();change(splitGroup(State.player.partyGroups,['uni7']));const events=[];const off=Bus.on('world:event',e=>events.push(e));
 applyEffect({knowledgeFound:'cross_admin'});applyIntent('readKnowledge',{id:'cross_admin'});
 change(selectMember(State.player.partyGroups,'uni7'));
 assert.equal(Knowledge.isFound('cross_admin'),false);
 applyEffect({knowledgeFound:'cross_admin'});applyIntent('readKnowledge',{id:'cross_admin'});
 assert.equal(Knowledge.isRead('cross_admin'),true);
 assert.equal(events.filter(e=>e==='knowledge:cross_admin').length,1);
 assert.equal(events.filter(e=>e==='knowledgeRead:cross_admin').length,1);
 off();
});

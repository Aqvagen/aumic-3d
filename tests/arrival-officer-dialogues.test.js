import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import roster from '../assets/data/npcs.json' with {type:'json'};
import codex from '../assets/data/codex.json' with {type:'json'};
import {publicNpcIdentity,CHARACTERS} from '../src/data.js';
globalThis.window={};
const storage=new Map();globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const {Game,Dialogue,State}=await import('../src/core.js');
const room=arrival.rooms.find(r=>r.id==='loc_main');
const view=()=>Dialogue._view(State.dialogue.id);
function choose(id){const choice=view().choices.find(c=>c.id===id);assert.ok(choice,id);assert.equal(Dialogue.choose(choice.index),true);}
// Picked UI markers are expected (and remain tested); no other fact is allowed.
const stable=()=>JSON.stringify({flags:Object.fromEntries(Object.entries(State.flags).filter(([key])=>!/^picked:(?:node:)?arrival_officer_(clark|ramirez)\./.test(key))),knowledge:State.knowledge,quests:State.quests,inv:State.inv});
test('both placed named officers expose distinct short dialogues and no new lore, quest or inventory effects',()=>{
 Game.newGame(1,{intro:false});
 const before=stable(),all=[];
 for(const [id,last,name,topics] of [['guard','clark','Офицер Кларк',['access','patrol']],['arrival_patrol_b','ramirez','Офицер Рамирес',['baggage','wait']]]){
  const n=room.npcs.find(x=>x.id===id),prefix='arrival_officer_'+last;
  assert.equal(n.characterId,'guard_officer');assert.equal(n.dialogue,prefix+'.hub');
  assert.equal(publicNpcIdentity(id,{},n.name,n.role).name,name);
  assert.equal(Dialogue.start(n.dialogue),true);assert.equal(view().name,name);
  assert.equal(view().speaker,id);assert.equal(view().choices.length,3);assert.ok(view().text);all.push(view().text);
  for(const topic of topics){
   choose(prefix+'_'+topic);assert.equal(State.dialogue.id,prefix+'.'+topic);
   assert.equal(view().name,name);assert.ok(view().text);all.push(view().text);
   choose(prefix+'_back');assert.equal(State.dialogue.id,n.dialogue);
  }
  choose(prefix+'_bye');assert.equal(State.dialogue,null);
  assert.equal(stable(),before);assert.equal(State.flags['picked:node:'+n.dialogue],true);
  assert.ok(!Object.hasOwn(roster,prefix));
  assert.ok(!Object.values(codex.entries).some(e=>e.speaker===id||e.speaker===prefix));
 }
 assert.equal(new Set(all).size,6);assert.equal(CHARACTERS.guard_officer.name,'Офицер охраны');
});
test('Emil first dialogue works without MaskLink, no forced answer claims registration or new plot discovery',()=>{
 Game.newGame(1,{intro:false});
 assert.equal(!!State.flags.registered,false);
 assert.equal(Dialogue.start(room.npcs.find(n=>n.id==='emil_sato').dialogue),true);
 assert.equal(State.dialogue.id,'emil_sato.first');
 assert.equal(State.flags.f_sq11_emil_met,true);
 const first=view().choices.find(c=>c.id==='emil_how');
 assert.ok(first);assert.equal(first.text,'Вы уже разобрались с оформлением?');
 assert.ok(!view().choices.some(c=>c.id==='emil_implant'));
 choose('emil_how');assert.equal(State.dialogue.id,'emil_sato.how');
 choose('emil_back');assert.equal(State.dialogue.id,'emil_sato.hub');
 Dialogue.end();assert.equal(!!State.flags.registered,false);
});

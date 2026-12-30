import test from 'node:test';
import assert from 'node:assert/strict';
import dialogs from '../assets/data/dialogs.json' with {type:'json'};
import world from '../assets/data/world/arrival.json' with {type:'json'};
import {publicNpcIdentity} from '../src/data.js';
import {t} from '../src/i18n.js';
globalThis.window={};
const mem=new Map(); globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {State,Game,Dialogue}=await import('../src/core.js');
function reset(){Game.newGame(1,{intro:false}); if(State.dialogue)Dialogue.end();}
test('AQ02: every authored NPC speaker and every placed Arrival NPC resolves publicly; only actual system is system',()=>{
 reset();const all=new Set();
 for(const [id,n] of Object.entries(dialogs)){
  if(!n?.speaker)continue;
  State.dialogue={id,history:[]};
  const view=Dialogue._view(id);
  assert.ok(view?.name,id);
  if(n.speaker==='system'){assert.equal(view.name,t('dlg.system_name'),id);continue;}
  all.add(n.speaker);const who=publicNpcIdentity(n.speaker,State.flags);
  assert.ok(who,id);if(n.name)assert.ok(t(n.name),id+' explicit display name');assert.equal(view.name,n.name?t(n.name):who.name,id);assert.notEqual(view.name,t('dlg.system_name'),id);
 }
 assert.ok(all.size>=23);
 for(const room of world.rooms)for(const n of room.npcs||[])assert.ok(publicNpcIdentity(n.id,State.flags,n.name,n.role),room.id+'/'+n.id);
 Dialogue.end();
});
test('AQ02: real scene speaker changes follow the dispute and UNI has no premature companion role',()=>{
 reset();State.player.location='loc_baggage_terminal';assert.equal(Dialogue.start('lin_zhao.hub'),true);
 const seen=[];for(let i=0;i<4;i++){const v=Dialogue._view(State.dialogue.id);seen.push(v.speaker);assert.equal(v.name,publicNpcIdentity(v.speaker,State.flags).name);Dialogue.advance();}
 assert.ok(seen.includes('samir_bek')&&seen.includes('lin_zhao'));Dialogue.end();
 assert.equal(publicNpcIdentity('uni7',{}).role,t('npc.uni7.role_medical'));
 assert.equal(publicNpcIdentity('uni7',{uni7_joined:true}).role,t('npc.uni7.role'));
 assert.equal(publicNpcIdentity('not-a-known-npc'),null);
});


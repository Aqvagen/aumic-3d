import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const ROOT=pathToFileURL(process.cwd()+'/');
globalThis.window={};
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {t}=await import(new URL('src/i18n.js',ROOT));
const {Game,State,Dialogue,Items,Quests,Bus,Save}=await import(new URL('src/core.js',ROOT));
const view=()=>Dialogue._view(State.dialogue.id);
function pick(id){const c=view().choices.find(x=>x.id===id);assert.ok(c,id);assert.equal(Dialogue.choose(c.index),true);}
test('Cross generic greeting has a concrete first-person registration intent only before registration',()=>{
 assert.equal(Game.newGame(1,{intro:false}),true);assert.equal(Dialogue.start('cross.hub'),true);
 assert.equal(view().text,t('dlg.cross.registration.greet'));
 assert.equal(view().choices.find(c=>c.id==='reg_start').text,'Мне нужно зарегистрироваться.');
 assert.equal(view().choices.find(c=>c.id==='reg_defer').text,'Подождите, я осмотрюсь.');
 pick('reg_start');assert.equal(State.dialogue.id,'cross.registration.verify');
 pick('verify_help');assert.equal(Dialogue.advance(),true);
 assert.equal(State.flags.registered,true);assert.equal(Items.count('masklink'),1);assert.equal(State.player.xp,15);
 assert.equal(Quests.status('q_arrival_registration'),'done');
 Dialogue.end();assert.equal(Dialogue.start('cross.hub'),true);
 assert.equal(view().text,t('dlg.cross.registration.greet'));
 assert.ok(!view().choices.some(c=>c.id==='reg_start'||c.id==='reg_defer'));
 assert.ok(view().choices.some(c=>c.id==='reg_resume'));
 Dialogue.end();
});

function captureIssue(){
 const cues=[],facts=[];
 const stopS=Bus.on('sfx',n=>{if(n==='masklink_handshake')cues.push({node:State.dialogue?.id,registered:!!State.flags.registered,issued:!!State.flags.f_arrival_mask_issued,mask:Items.count('masklink'),xp:State.player.xp,access:State.player.access})});
 const stopF=Bus.on('world:event',e=>{if(e==='fact:registered')facts.push(e)});
 return {cues,facts,finish(){stopS();stopF();}};
}
function freshCross(){
 if(State.dialogue)Dialogue.end();mem.clear();assert.equal(Game.newGame(1,{intro:false}),true);assert.equal(Dialogue.start('cross.hub'),true);pick('reg_start');
}
function verifyIssue(o,dest){
 assert.deepEqual(o.cues,[{node:dest,registered:true,issued:true,mask:1,xp:15,access:1}]);
 assert.equal(o.facts.length,1);
}
test('Cross assisted binding emits once only after actual committed issue, restore and revisit silent',()=>{
 const o=captureIssue();
 try{
 freshCross();assert.equal(o.cues.length,0);pick('verify_mask');assert.equal(o.cues.length,0);Dialogue.end();assert.equal(o.cues.length,0);assert.equal(Dialogue.start('cross.hub'),true);
 pick('reg_start');pick('verify_help');verifyIssue(o,'cross.registration.setup_helped');
 assert.equal(Dialogue.advance(),true);Dialogue.end();assert.equal(Save.save(true,'manual-1'),true);assert.equal(Save.load(true,'manual-1'),true);
 assert.equal(Dialogue.start('cross.hub'),true);assert.equal(view().choices.some(c=>c.id==='reg_start'),false);Dialogue.end();
 // Both authored setup branches share the same existing once guard.
 Dialogue.start('cross.registration.setup_self');Dialogue.end();Dialogue.start('cross.registration.setup_helped');Dialogue.end();
 verifyIssue(o,'cross.registration.setup_helped');assert.equal(Items.count('masklink'),1);assert.equal(State.player.xp,15);
 }finally{o.finish();}
});
for(const success of [true,false])test('Cross self check '+(success?'success':'failure assisted fallback')+' issues exact cue once after check resolves',async()=>{
 const o=captureIssue(),random=Math.random;try{
 freshCross();Math.random=()=>success?.99:0;
 pick('verify_self');assert.equal(o.cues.length,0);await new Promise(r=>setTimeout(r,960));
 const dest=success?'cross.registration.setup_self':'cross.registration.setup_helped';
 assert.equal(State.dialogue.id,dest);verifyIssue(o,dest);
 Dialogue.end();assert.equal(Items.count('masklink'),1);assert.equal(State.player.xp,15);
 }finally{Math.random=random;o.finish();}
});
test('Cross interrupted pending check / deferred or informational visit has no fake cue',async()=>{
 const o=captureIssue(),random=Math.random;try{
 freshCross();Math.random=()=>.99;pick('verify_self');Dialogue.end();await new Promise(r=>setTimeout(r,960));
 assert.equal(o.cues.length,0);assert.equal(o.facts.length,0);assert.equal(Items.count('masklink'),0);assert.equal(State.player.xp,0);
 assert.equal(Dialogue.start('cross.hub'),true);pick('reg_defer');Dialogue.end();assert.equal(o.cues.length,0);assert.equal(Items.count('masklink'),0);
 }finally{Math.random=random;o.finish();}
});

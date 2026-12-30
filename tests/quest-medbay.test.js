import test from 'node:test';
import { createBattle } from '../src/combat/core.js';
import {maxHeroHp} from '../src/combat/hero-health.js';
import combat from '../assets/data/combat.json' with {type:'json'};
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import links from '../assets/data/world/links.json' with {type:'json'};
import codex from '../assets/data/codex.json' with {type:'json'};
import { projectArrivalNPCs, projectArrivalEnemies } from '../src/core/arrival-world.js';
const storage=new Map();
globalThis.window=globalThis.window||{};
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const { State, Game, Dialogue, Quests, Save, Bus, StoryChecks, applyIntent, resolveKordaVictory }=await import('../src/core.js');
const rooms=Object.fromEntries(arrival.rooms.map(r=>[r.id,r]));
const qid='q_sq11_side_effects';
function reset(){
  if(State.dialogue)Dialogue.end();
  Game.newGame(1,{intro:false});
  if(State.dialogue)Dialogue.end();
  State.player.hp=State.player.hpMax;
  State.player.location='loc_main';
  Save.clear();
}
function start(id,loc){if(State.dialogue)Dialogue.end();if(loc)State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function view(){return Dialogue._view(State.dialogue.id);}
function has(id){return view().choices.some(c=>c.id===id);}
function choose(id){const c=view().choices.find(c=>c.id===id);assert.ok(c,id+' @ '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
function finish(){if(State.dialogue)Dialogue.end();}
function onboarding(){
  State.flags.registered=true; State.inv.masklink=1;
  start('vonom.hub','loc_main');choose('start_medcheck');choose('scan');choose('finish');choose('accept');finish();
  start('mira.hub','loc_main');choose('assignment');choose('when');finish();
  assert.equal(State.flags.f_arrival_onboarding_complete,true);
}
function accept(){
  start('vonom.office.hub','loc_medbay');
  assert.equal(State.flags.f_vonom_office_visit,true);
  choose('sq11_ask');choose('sq11_accept');
  assert.equal(Quests.status(qid),'active');
  assert.equal(State.flags.f_sq11_uni7_offered,true);
  assert.equal(Dialogue.advance(),true);assert.equal(State.dialogue.id,'vonom.sq11.uni');finish();
}
function current(){return Quests.visibleStages(Quests.list().find(q=>q.id===qid)).find(s=>s.current)?.id;}
const npcs=(id,flags)=>projectArrivalNPCs(rooms[id],flags,true).map(n=>n.id);
test('Medbay linked, dimensions, Vonom move, UNI NPC not duplicated, public dossier neutral',()=>{
  const med=rooms.loc_medbay;
  assert.equal(med.rect.w,16);assert.equal(med.rect.d,18);assert.equal(med.access,0);
  assert.ok(links.links.some(l=>l.from==='corridor_medbay_door'&&l.to==='medbay_corridor_door'));
  assert.ok(links.links.some(l=>l.to==='corridor_medbay_door'&&l.from==='medbay_corridor_door'));
  assert.ok(npcs('loc_main',{}).includes('vonom'));
  assert.equal(npcs('loc_medbay',{}).includes('vonom'),false);
  assert.ok(npcs('loc_medbay',{f_arrival_onboarding_complete:true}).includes('vonom'));
  assert.equal(npcs('loc_main',{f_arrival_onboarding_complete:true}).includes('vonom'),false);
  assert.ok(npcs('loc_main',{}).includes('emil_sato'));
  assert.ok(npcs('loc_medbay',{}).includes('uni7'));
  assert.equal(npcs('loc_medbay',{uni7_joined:true}).includes('uni7'),false);
  assert.equal(npcs('loc_test',{}).includes('uni7'),false);
  assert.deepEqual(codex.entries.cx_uni.discover,{flag:'found:cx_uni'});
  assert.equal(codex.entries.cx_uni.blocks.some(b=>b.t==='quote'||b.t==='redact'),false);
});
test('SQ11 is optional; office visit completes follow-up; Emil and UNI questions gated; no direct bypass',()=>{
 reset();
 start('emil_sato.hub','loc_main');assert.equal(has('emil_implant'),false);finish();
 start('uni7.hub','loc_medbay');assert.equal(has('uni7_join'),false);finish();
 assert.equal(Dialogue.start('vonom.office.hub'),false);
 assert.equal(applyIntent('talk',{nodeId:'uni7.join.done'}).ok,false);
 assert.equal(applyIntent('questStart',{id:qid}).ok,false);
 assert.equal(applyIntent('setFact',{id:'f_sq11_route_raul'}).ok,false);
 onboarding();start('vonom.office.hub','loc_medbay');
 assert.equal(Quests.status('q_vonom_followup'),'done');
 choose('sq11_ask');choose('sq11_later');
 assert.equal(Quests.status(qid),'inactive');
 accept();assert.equal(current(),'emil');
});
test('UNI-7 refusal permits return; one-time recruitment and persistence, no forced join',()=>{
 reset();onboarding();accept();
 start('uni7.hub','loc_medbay');assert.ok(has('uni7_decline'));choose('uni7_decline');finish();
 assert.equal(!!State.flags.uni7_joined,false);
 start('uni7.hub','loc_medbay');choose('uni7_return');
 assert.equal(State.dialogue.id,'uni7.join.hub');choose('uni7_name');choose('uni7_short');choose('uni7_more');
 let joined=0;const off=Bus.on('world:event',e=>{if(e==='party:join:uni7')joined++;});
 choose('uni7_join');finish();assert.equal(State.flags.uni7_joined,true);assert.equal(joined,1);
 assert.equal(Dialogue.start('uni7.hub'),false);
 assert.equal(applyIntent('talk',{nodeId:'uni7.join.done'}).ok,false);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(State.flags.uni7_joined,true);
 assert.equal(npcs('loc_medbay',State.flags).includes('uni7'),false);
 if(typeof off==='function')off();
});
for(const good of [true,false]) test('SQ11 '+(good?'Mendes':'Korda')+': one check, only known route, no reward, persistent',async()=>{
 reset();onboarding();accept();start('emil_sato.hub','loc_main');choose('emil_implant');
 assert.equal(has('emil_pressure'),false);
 choose('emil_model');choose('emil_more');assert.ok(has('emil_pressure'));
 const xp=State.player.xp,check=State.stats.checks,rand=Math.random;
 try{Math.random=()=>good?0.99999:0;choose('emil_pressure');await new Promise(r=>setTimeout(r,980));}finally{Math.random=rand;}
 assert.equal(!!State.flags.f_sq11_route_raul,good);assert.equal(!!State.flags.f_sq11_route_lev,!good);
 assert.equal(Quests.status(qid),'active');assert.equal(current(),good?'raul':'lev');
 assert.deepEqual(Quests.knownLeads(Quests.list().find(q=>q.id===qid)).map(x=>x.id),[good?'sq11_emil_raul':'sq11_emil_lev']);
 assert.equal(Quests.visibleStages(Quests.list().find(q=>q.id===qid)).some(s=>s.id===(good?'lev':'raul')),false);
 assert.equal(State.player.xp,xp);assert.equal(State.stats.checks,check+1);
 assert.equal(StoryChecks.get('sq11_emil_contact','side').outcome,good?'success':'failure');finish();
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);
 start('emil_sato.hub','loc_main');assert.equal(has('emil_implant'),false);
 assert.equal(has('emil_raul'),good);assert.equal(has('emil_lev'),!good);
 assert.equal(current(),good?'raul':'lev');finish();
});

test('Vonom: topics, translated replies, picked markers and UNI reminder preserve conversation context',()=>{
 reset(); onboarding(); start('vonom.office.hub','loc_medbay');
 assert.match(view().text,/просьба/);
 choose('sq11_ask');
 assert.match(view().text,/Поговорите с ними/);
 choose('sq11_why');
 assert.match(view().text,/не хотят/);
 choose('sq11_back');
 assert.equal(view().choices.find(c=>c.id==='sq11_why').picked,true);
 choose('sq11_who');
 assert.match(view().text,/терминала/); choose('sq11_back');
 choose('sq11_accept'); assert.equal(Dialogue.advance(),true);
 assert.match(view().text,/UNI-7/); choose('sq11_uni_ok');
 choose('sq11_uni');
 assert.equal(view().id,'vonom.sq11.uni.reminder');
 assert.match(view().text,/диагностическом зале/); choose('sq11_back');
 assert.equal(has('sq11_status'),false); assert.equal(has('sq11_recap'),true);
 State.flags.f_sq11_contact_resolved=true;
 assert.match(view().choices.find(c=>c.id==='sq11_status').text,/поговорил с Сато/);
 choose('sq11_status');assert.match(view().text,/Попробуйте найти/);
 finish();
});
test('Vonom: returning from a medical topic retains reviewed choice and never restarts examination',()=>{
 reset();State.flags.registered=true;State.inv.masklink=1;
 start('vonom.hub','loc_main');choose('start_medcheck');choose('scan');
 choose('topic_chip');choose('back_med');
 assert.equal(view().choices.find(c=>c.id==='topic_chip').picked,true);
 choose('finish');choose('postpone');assert.equal(Dialogue.advance(),true);
 assert.equal(view().id,'vonom.after.hub');
 assert.equal(view().choices.find(c=>c.id==='topic_chip').picked,true);
 choose('personal_arrivals');choose('back_after');
 assert.equal(view().id,'vonom.after.hub');finish();
});
test('Mira: archive knowledge is granted by hearing it, without disclosing a personal reason',()=>{
 reset();start('mira.hub','loc_main');choose('arrival_lists');
 assert.match(view().text,/архиве/);
 assert.equal(State.flags.f_noa_arrival_archive_lead,true);
 choose('personal_back');assert.equal(view().id,'mira.hub');
 assert.equal(Quests.status('q_noa_daughter'),'active');finish();
});

const kordaRoom=rooms.loc_korda_service;
const hostileUnits=['lev_korda_hostile','korda_maks_hostile','korda_igor_hostile'].map(id=>({id,kind:'enemy',dead:true}));
async function enterKorda(){
 reset();onboarding();accept();start('emil_sato.hub','loc_main');choose('emil_implant');choose('emil_model');choose('emil_more');
 const rand=Math.random;try{Math.random=()=>0;choose('emil_pressure');await new Promise(r=>setTimeout(r,980));}finally{Math.random=rand;}
 assert.equal(current(),'lev');choose('emil_lev_where');assert.match(view().text,/технический отсек/);finish();
 start('lev_korda.hub','loc_korda_service');choose('mention');choose('not_buying');assert.equal(Dialogue.advance(),true);
 assert.equal(view().id,'lev_korda.demand');
}
test('Korda room: 18×8, two-way link, 3 neutral actors and 3 hostile versions never coexist',()=>{
 assert.equal(kordaRoom.rect.w,18);assert.equal(kordaRoom.rect.d,8);assert.equal(kordaRoom.module,'arrival');
 assert.ok(links.links.some(l=>l.from==='bag_service_door'&&l.to==='korda_service_door'));
 assert.ok(links.links.some(l=>l.to==='bag_service_door'&&l.from==='korda_service_door'));
 for(const flags of [{},{f_sq11_route_lev:true},{f_sq11_route_lev:true,f_sq11_korda_hostile:true},{f_sq11_route_lev:true,f_sq11_korda_hostile:true,f_sq11_korda_resolved:true}]){
  const neutral=projectArrivalNPCs(kordaRoom,flags,true),enemies=projectArrivalEnemies(kordaRoom,flags);
  assert.equal(neutral.length,flags.f_sq11_route_lev&&!flags.f_sq11_korda_hostile&&!flags.f_sq11_korda_resolved?3:0);
  assert.equal(enemies.length,flags.f_sq11_korda_hostile&&!flags.f_sq11_korda_resolved?3:0);
 }
});
test('Korda: successful persuasion takes all credits once, no fight, Freeport lead and persistence',async()=>{
 await enterKorda();State.player.credits=237;const rand=Math.random;
 try{Math.random=()=>0.99999;choose('reason');await new Promise(r=>setTimeout(r,980));}finally{Math.random=rand;}
 assert.equal(State.dialogue.id,'lev_korda.peace');assert.equal(State.player.credits,0);
 assert.equal(!!State.flags.f_sq11_korda_hostile,false);assert.equal(State.flags.f_sq11_korda_resolved,true);
 assert.equal(current(),'lev_freeport');assert.equal(!!State.knowledge.found.sq11_korda_freeport_heard,true);assert.equal(!!State.knowledge.found.sq11_korda_manifest,false);
 finish();State.player.credits=19;assert.equal(Dialogue.start('lev_korda.hub'),false);assert.equal(State.player.credits,19);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(current(),'lev_freeport');
 assert.equal(projectArrivalEnemies(kordaRoom,State.flags).length,0);assert.equal(resolveKordaVictory('loc_korda_service',hostileUnits),false);
});
for (const mode of ['failure','attack'])test('Korda: '+mode+' activates combat; evidence only after victory, no forced credit loss',async()=>{
 await enterKorda();State.player.credits=237;
 if(mode==='failure'){const rand=Math.random;try{Math.random=()=>0;choose('reason');await new Promise(r=>setTimeout(r,980));}finally{Math.random=rand;}}
 else choose('attack');
 assert.equal(State.flags.f_sq11_korda_hostile,true);assert.equal(State.player.credits,237);
 assert.equal(current(),'lev');assert.equal(!!State.knowledge.found.sq11_korda_manifest,false);
 assert.equal(projectArrivalEnemies(kordaRoom,State.flags).length,3);
 assert.equal(resolveKordaVictory('loc_korda_service',hostileUnits.slice(0,2)),false);
 finish();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);
 assert.equal(projectArrivalEnemies(kordaRoom,State.flags).length,3);
 assert.equal(resolveKordaVictory('loc_korda_service',hostileUnits),true);
 assert.equal(State.flags.f_sq11_korda_victory,true);assert.equal(State.player.credits,237);
 assert.equal(current(),'lev_freeport');assert.equal(Quests.status(qid),'active');
 assert.equal(State.knowledge.found.sq11_korda_manifest,true);assert.equal(!!State.knowledge.found.sq11_korda_freeport_heard,false);
 assert.equal(resolveKordaVictory('loc_korda_service',hostileUnits),false);assert.equal(projectArrivalEnemies(kordaRoom,State.flags).length,0);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(current(),'lev_freeport');
 assert.equal(Dialogue.start('lev_korda.hub'),false);
});

test('Korda actual combat profiles build three hostile units with finite HP and unique cells',()=>{
 const enemies=projectArrivalEnemies(kordaRoom,{f_sq11_korda_hostile:true});
 const battle=createBattle({rect:kordaRoom.rect,walls:[],covers:[],party:[{id:'noa',name:'Noah',attrs:{body:2,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},hp:50,maxHp:50,x:-18.25,z:29.9,initiative:10,weapons:{handR:'cfsting'}}],enemies,combat,rng:()=>0.5});
 const hostiles=battle.units.filter(u=>u.kind==='enemy');
 assert.equal(hostiles.length,3);
 // Enemy profiles now author fixed level/attributes, not the obsolete 16/24 HP caps.
 for(const u of hostiles){
   const def=combat.enemies[u.type];assert.equal(def.statMode,'attributes');
   assert.equal(u.hp,maxHeroHp(def.attrs,combat.hero,def.level));
 }
 assert.equal(hostiles.every(u=>u.side==='hostiles'&&u.hp>0&&!u.dead),true);
 assert.equal(new Set(hostiles.map(u=>u.x+','+u.z)).size,3);
});

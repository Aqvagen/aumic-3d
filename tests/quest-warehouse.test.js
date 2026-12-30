import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import links from '../assets/data/world/links.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};
import {createBattle} from '../src/combat/core.js';
import {projectArrivalNPCs,projectArrivalEnemies} from '../src/core/arrival-world.js';
globalThis.window={};
const storage=new Map();
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const {State,Game,Dialogue,Quests,Save,applyIntent,applyEffect,resolveWarehouseVictory}=await import('../src/core.js');
const room=arrival.rooms.find(r=>r.id==='loc_cargo_warehouse');
const qid='q_sq01_shortage';
function end(){if(State.dialogue)Dialogue.end();}
function start(id,loc='loc_cargo_warehouse'){end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function view(){return Dialogue._view(State.dialogue.id);}
function has(id){return view().choices.some(c=>c.id===id);}
function choose(id){const c=view().choices.find(c=>c.id===id);assert.ok(c,id+' at '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
function reset(){end();Game.newGame(1,{intro:false});end();State.flags.registered=true;State.player.credits=120;State.player.location=room.id;Save.clear();}
function take(){start('martin_wexler.hub');choose('sq01_job');choose('sq01_accept');end();assert.equal(Quests.status(qid),'active');}
function worker(){start('rashid_najjar.hub');choose('sq01_signatures');end();}
function copy(){start('anton_lem.hub');choose('sq01_copy');end();}
function expose(){start('martin_wexler.hub');choose('sq01_confront');}
function persist(){end();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);}
async function check(good){start('warehouse_ledger.hub');const rand=Math.random;try{Math.random=()=>good?0.9999:0;choose('sq01_verify');await new Promise(r=>setTimeout(r,980));}finally{Math.random=rand;}end();}
const killed=(group)=> (group==='workers'?['rashid_najjar_hostile','anton_lem_hostile']:['martin_wexler_hostile','lucas_ferreira_hostile']).map(id=>({id,kind:'enemy',dead:true}));
test('Warehouse room, link, no overlap, physical journal, independent neutral and hostile actors',()=>{
 assert.equal(room.rect.w,22);assert.equal(room.rect.d,16);assert.equal(room.npcs.length,4);
 for(const r of arrival.rooms.filter(x=>x.id!==room.id&&(x.level||0)===(room.level||0))){const a=room.rect,b=r.rect;assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.z-b.z)>=(a.d+b.d)/2,'room overlap: '+r.id);}
 for(const o of room.objects){assert.ok(Math.abs(o.position.x-room.rect.x)<=room.rect.w/2&&Math.abs(o.position.z-room.rect.z)<=room.rect.d/2,o.id);}
 assert.ok(room.objects.some(o=>o.id==='wh_manifest_terminal'&&o.dialogue==='warehouse_ledger.hub'));
 assert.ok(links.links.some(l=>l.from==='bag_warehouse_door'&&l.to==='warehouse_bag_door'));
 assert.equal(projectArrivalEnemies(room,{}).length,0);
 for(const group of ['workers','manager']){
  const flags={['f_sq01_fight_'+group]:true};
  const enemies=projectArrivalEnemies(room,flags);
  assert.equal(enemies.length,2);assert.equal(projectArrivalNPCs(room,flags,true).length,2);
  assert.equal(projectArrivalEnemies(room,{...flags,['f_sq01_'+group+'_removed']:true}).length,0);
  const b=createBattle({rect:room.rect,party:[{id:'noa',name:'Noah',attrs:{body:2,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},hp:50,maxHp:50,x:-31.2,z:19.3,weapons:{handR:'cfsting'}}],enemies,combat,rng:()=>0.5});
  assert.equal(b.units.filter(u=>u.kind==='enemy').length,2);
 }
});
test('SQ01 false accusation closes the quest and removes only workers; no hidden truth revealed; payment once',()=>{
 reset();assert.equal(applyIntent('questStart',{id:qid}).ok,false);take();assert.equal(applyIntent('questAdvance',{id:qid}).ok,false);
 assert.equal(Dialogue.start('martin_wexler.confront'),false);
 start('grace.hub','loc_baggage_terminal');assert.equal(has('sq01_expose'),false);choose('sq01_accuse');choose('sq01_accuse_confirm');end();
 assert.equal(Quests.status(qid),'done');assert.equal(State.flags.f_sq01_workers_removed,true);assert.equal(!!State.knowledge.found.sq01_manager_admission,false);
 assert.equal(projectArrivalNPCs(room,State.flags,true).length,2);
 start('martin_wexler.hub');choose('sq01_collect');assert.equal(State.player.credits,200);persist();
 start('martin_wexler.hub');assert.equal(has('sq01_collect'),false);end();
});
test('SQ01 failed technical check yields print-log route; exposing network removes only manager and handler',async()=>{
 reset();take();await check(false);assert.equal(State.flags.f_sq01_ledger_failed,true);assert.equal(!!State.flags.f_sq01_duplicate,false);
 copy();worker();expose();assert.equal(State.knowledge.found.sq01_manager_admission,true);choose('sq01_decline');end();
 start('grace.hub','loc_baggage_terminal');choose('sq01_expose');choose('sq01_expose_confirm');persist();
 assert.equal(Quests.status(qid),'done');assert.equal(State.flags.f_sq01_manager_removed,true);assert.equal(!!State.flags.f_sq01_workers_removed,false);assert.equal(projectArrivalNPCs(room,State.flags,true).length,2);
});
test('SQ01 paid concealment and Tarek link accessible even after closure, no duplicate payouts',()=>{
 reset();take();worker();copy();expose();choose('sq01_deal');persist();assert.equal(State.player.credits,270);assert.equal(Quests.status(qid),'done');assert.equal(projectArrivalNPCs(room,State.flags,true).length,4);
 start('tarek_haddad.hub','loc_baggage_terminal');choose('sq09_ask');choose('sq09_accept');end();
 start('warehouse_ledger.hub');choose('sq01_compare_tarek');end();assert.equal(State.knowledge.found.sq09_warehouse_duplicate,true);assert.equal(State.flags.f_sq09_instruments_found,true);
 start('tarek_haddad.hub','loc_baggage_terminal');choose('sq01_tarek_tell');persist();assert.notEqual(Quests.status('q_sq09_off_contract'),'done');assert.equal(State.flags.f_sq09_told_tarek,true);
 assert.equal(State.player.credits,270);
});
test('SQ01 Korda lead unlocks distinct Freeport testimony, successful terminal check independently reveals duplicate',async()=>{
 reset();take();start('lucas_ferreira.hub');assert.equal(has('sq01_freeport'),false);end();
 applyEffect({knowledgeFound:'sq11_korda_manifest'});
 start('lucas_ferreira.hub');choose('sq01_freeport');end();assert.equal(State.knowledge.found.sq01_freeport_shipping,true);
 await check(true);assert.equal(State.flags.f_sq01_duplicate,true);assert.equal(!!State.flags.f_sq01_ledger_failed,false);
 expose();assert.equal(State.knowledge.found.sq01_manager_admission,true);end();
});
for(const group of ['workers','manager'])test('SQ01 '+group+' battle: partial kills cannot complete, correct victory persists',()=>{
 reset();take();
 if(group==='workers'){start('rashid_najjar.hub');choose('sq01_attack_workers');}
 else{worker();copy();expose();choose('sq01_attack_manager');}
 end();assert.equal(projectArrivalEnemies(room,State.flags).length,2);assert.equal(Quests.status(qid),'active');assert.equal(resolveWarehouseVictory(room.id,killed(group).slice(0,1)),false);
 assert.equal(resolveWarehouseVictory(room.id,killed(group)),true);persist();assert.equal(Quests.status(qid),'done');assert.equal(State.flags['f_sq01_'+group+'_removed'],true);assert.equal(resolveWarehouseVictory(room.id,killed(group)),false);
 assert.equal(projectArrivalEnemies(room,State.flags).length,0);assert.equal(projectArrivalNPCs(room,State.flags,true).length,2);
});

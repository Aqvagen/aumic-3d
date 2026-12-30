import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import links from '../assets/data/world/links.json' with {type:'json'};
import {projectArrivalObjects,projectArrivalNPCs} from '../src/core/arrival-world.js';
globalThis.window={};const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const {State,Game,Dialogue,Quests,Save,applyIntent}=await import('../src/core.js');
const room=arrival.rooms.find(r=>r.id==='loc_dock_technical');
const qid='q_sq04_closed_airlock';
function end(){if(State.dialogue)Dialogue.end();}
function start(id,loc='loc_dock_technical'){end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function view(){return Dialogue._view(State.dialogue.id);}
function has(id){return view().choices.some(c=>c.id===id);}
function choose(id){const c=view().choices.find(c=>c.id===id);assert.ok(c,id+' at '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
function reset(){end();Game.newGame(1,{intro:false});end();Save.clear();}
function take(){start('ines_moreno.hub','loc_baggage_terminal');choose('sq04_ask');choose('sq04_accept');end();assert.equal(Quests.status(qid),'active');}
function current(){return Quests.visibleStages(Quests.list().find(q=>q.id===qid)).find(s=>s.current)?.id;}
function objects(){return projectArrivalObjects(room,State.flags).map(x=>x.id);}
function npcs(){return projectArrivalNPCs(room,State.flags,true).map(x=>x.id);}
async function roll(good){const r=Math.random;try{Math.random=()=>good?.9999:0;choose('sq04_open');await new Promise(r=>setTimeout(r,980));}finally{Math.random=r;}}
function verifySafe(){assert.equal(State.flags.f_sq04_all_saved,true);assert.equal(!!State.flags.f_sq04_loss,false);assert.equal(npcs().length,3);assert.ok(objects().includes('dock_main_hatch'));assert.ok(!objects().includes('dock_reserve_hatch'));assert.equal(current(),'report');}
function safe(){start('dock_reserve_panel.hub');choose('sq04_release');end();verifySafe();}
function persist(){end();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);}
test('Dock geometry, 3 separate controls and access, no overlap, optional quest',()=>{
 reset();assert.equal(room.rect.w,18);assert.equal(room.rect.d,12);
 for(const r of arrival.rooms.filter(x=>x.id!==room.id&&(x.level||0)===(room.level||0))){const a=room.rect,b=r.rect;assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.z-b.z)>=(a.d+b.d)/2,'room overlap '+r.id);}
 assert.ok(links.links.some(l=>l.from==='bag_dock_technical_door'&&l.to==='dock_technical_bag_door'));
 assert.equal(room.objects.filter(x=>x.dialogue).length,4);assert.equal(npcs().length,0);
 assert.equal(applyIntent('questStart',{id:qid}).ok,false);
 start('dock_main_panel.hub');assert.equal(has('sq04_open'),false);end();
 start('dock_reserve_panel.hub');assert.equal(has('sq04_release'),false);end();
 assert.equal(Dialogue.start('dock_main_panel.success'),false);assert.equal(applyIntent('setFact',{id:'f_sq04_loss'}).ok,false);
 take();assert.equal(npcs().length,3);assert.equal(current(),'investigate');assert.ok(objects().includes('dock_main_hatch')&&objects().includes('dock_reserve_hatch'));
 assert.equal(applyIntent('questAdvance',{id:qid}).ok,false);
});
test('Successful technique opens main hatch, one named worker lost, report only correct outcome',async()=>{
 reset();take();start('dock_main_panel.hub');await roll(true);
 assert.match(view().text,/Мигель Ортис/);assert.equal(State.flags.f_sq04_loss,true);assert.equal(!!State.flags.f_sq04_all_saved,false);assert.ok(!npcs().includes('miguel_ortiz'));assert.equal(npcs().length,2);assert.ok(!objects().includes('dock_main_hatch'));assert.ok(objects().includes('dock_reserve_hatch'));
 assert.equal(current(),'report');end();persist();
 start('dock_main_panel.hub');assert.equal(view().id,'dock_main_panel.after');end();
 start('ines_moreno.hub','loc_baggage_terminal');assert.equal(has('sq04_report_safe'),false);choose('sq04_report_loss');end();
 assert.equal(Quests.status(qid),'done');assert.equal(State.knowledge.found.sq04_direct_event,true);assert.equal(!!State.knowledge.found.sq04_reserve_event,false);
});
test('Failed technique opens alternate goal, not the hatch; player separately moves to reserve terminal, all survive',async()=>{
 reset();take();start('dock_main_panel.hub');await roll(false);end();
 assert.equal(current(),'reserve');assert.ok(objects().includes('dock_main_hatch')&&objects().includes('dock_reserve_hatch'));assert.equal(npcs().length,3);
 start('dock_main_panel.hub');assert.equal(has('sq04_open'),false);end();safe();persist();verifySafe();
 start('miguel_ortiz.hub');assert.match(view().text,/Спасибо/);end();
 start('ines_moreno.hub','loc_baggage_terminal');assert.equal(has('sq04_report_loss'),false);choose('sq04_report_safe');end();assert.equal(Quests.status(qid),'done');assert.equal(State.knowledge.found.sq04_reserve_event,true);
});
for(const clue of ['panel','worker'])test('Careful player: '+clue+' clue unlocks alternate route without rolling dice',()=>{
 reset();take();start('dock_reserve_panel.hub');assert.equal(has('sq04_release'),false);end();
 const before=State.stats.checks;
 if(clue==='panel'){start('dock_main_panel.hub');choose('sq04_inspect');}
 else{start('dock_intercom.hub');choose('sq04_ask_door');}
 end();assert.equal(current(),'reserve');assert.equal(State.stats.checks,before);safe();assert.equal(State.stats.checks,before);
 const expected=clue==='panel'?'sq04_panel_warning':'sq04_worker_warning';assert.equal(State.knowledge.found[expected],true);assert.equal(!!State.knowledge.found.sq04_failed_panel,false);
 start('ines_moreno.hub','loc_baggage_terminal');choose('sq04_report_safe');persist();assert.equal(Quests.status(qid),'done');
});


test('Dock and navigation clues can converge after either order, without completing the map quest',()=>{
 reset();take();start('dock_main_panel.hub');choose('sq04_inspect');end();safe();
 start('ines_moreno.hub','loc_baggage_terminal');choose('sq04_report_safe');end();
 start('elias_reed.hub','loc_baggage_terminal');choose('sq07_maps');choose('sq07_accept');end();
 start('elias_reed.hub','loc_baggage_terminal');assert.equal(has('sq04_elias_logs'),false);end();
 start('ines_moreno.hub','loc_baggage_terminal');choose('sq04_after_nav');end();
 start('elias_reed.hub','loc_baggage_terminal');choose('sq04_elias_logs');assert.equal(State.knowledge.found.sq07_elias_dock_records,true);choose('return_link');assert.equal(State.dialogue.id,'elias_reed.hub');end();persist();
 assert.equal(Quests.status('q_sq07_hidden_route'),'active');assert.equal(State.flags.f_sq07_maps_found,undefined);
});

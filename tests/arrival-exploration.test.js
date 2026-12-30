import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
globalThis.window={};const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const {State,Game,Dialogue,Quests,Save,applyIntent}=await import('../src/core.js');
function end(){if(State.dialogue)Dialogue.end();}
function reset(){end();Game.newGame(1,{intro:false});end();Save.clear();}
function start(id,room){end();State.player.location=room;assert.equal(Dialogue.start(id),true,id);}
function view(){return Dialogue._view(State.dialogue.id);}
function has(id){return view().choices.some(x=>x.id===id);}
function choose(id){let c=view().choices.find(x=>x.id===id);assert.ok(c,id+' @ '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
const wh='loc_cargo_warehouse',dock='loc_dock_technical',bag='loc_baggage_terminal';
function inspect(room,obj,k){
 const raw=arrival.rooms.find(r=>r.id===room).objects.find(x=>x.id===obj);
 assert.ok(raw.interactive&&raw.dialogue);
 const prefix=raw.dialogue.split('.')[0];
 start(raw.dialogue,room);
 assert.equal(!!State.knowledge.found[k],false,'inspection not automatically learned');
 choose(prefix+'_read');assert.equal(State.knowledge.found[k],true,k);end();
}
function persist(){end();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);}
const q=id=>Quests.list().find(x=>x.id===id);
const current=id=>Quests.visibleStages(q(id)).find(s=>s.current)?.id;
const leads=id=>Quests.knownLeads(q(id)).map(l=>l.id);
test('Arrival exploration: physical evidence discovered early, two documents unlock no-roll SQ01 confrontation only after comparison',()=>{
 reset();State.player.location=bag;assert.equal(Dialogue.start('wh_dispatch_tag.hub'),false);
 State.player.location=wh;assert.equal(Dialogue.start('wh_dispatch_tag.read'),false);
 inspect(wh,'wh_crate_4','sq09_dispatch_tag');assert.equal(Quests.status('q_sq09_off_contract'),'inactive');assert.equal(!!State.flags.f_sq09_instruments_found,false);
 inspect(wh,'wh_crate_5','sq01_service_copy');assert.equal(!!State.flags.f_sq01_duplicate,false);persist();
 start('martin_wexler.hub',wh);choose('sq01_job');choose('sq01_accept');end();
 start('warehouse_ledger.hub',wh);assert.equal(has('sq01_compare_physical'),false);choose('sq01_read_signed');end();
 start('martin_wexler.hub',wh);assert.equal(has('sq01_confront'),false);end();
 const checks=State.stats.checks;
 start('warehouse_ledger.hub',wh);choose('sq01_compare_physical');assert.equal(State.knowledge.found.sq01_physical_match,true);end();
 assert.equal(State.stats.checks,checks);assert.equal(!!State.knowledge.found.sq01_manager_admission,false);
 start('martin_wexler.hub',wh);choose('sq01_confront');assert.equal(State.knowledge.found.sq01_manager_admission,true);choose('sq01_decline');end();
 start('grace.hub',bag);choose('sq01_expose');choose('sq01_expose_confirm');persist();
 assert.equal(Quests.status('q_sq01_shortage'),'done');assert.equal(State.flags.f_sq01_manager_removed,true);assert.equal(!!State.flags.f_sq01_workers_removed,false);
});
test('Arrival exploration: Tarek can be told about physical dispatch tag before or after accepting, no fake final resolution',()=>{
 for(const early of [true,false]){
 reset();
 if(early)inspect(wh,'wh_crate_4','sq09_dispatch_tag');
 start('tarek_haddad.hub',bag);assert.equal(has('sq09_show_tag'),false);choose('sq09_ask');choose('sq09_accept');end();
 if(!early)inspect(wh,'wh_crate_4','sq09_dispatch_tag');
 persist();assert.ok(leads('q_sq09_off_contract').includes('sq09_dispatch_tag'));
 start('tarek_haddad.hub',bag);choose('sq09_show_tag');assert.equal(State.flags.f_sq09_instruments_found,true);assert.equal(current('q_sq09_off_contract'),'tell_tarek');choose('sq09_tag_report');end();
 assert.equal(current('q_sq09_off_contract'),'admin_pending');
 persist();start('tarek_haddad.hub',bag);assert.equal(has('sq09_show_tag'),false);end();
 assert.equal(Quests.status('q_sq09_off_contract'),'active');assert.equal(!!State.flags.f_sq09_admin_resolved,false);
 }
});
test('Arrival exploration: dock maintenance card lets you choose safe route without rolls, no immediate gate opening',()=>{
 reset();inspect(dock,'dock_crate_1','sq04_maintenance_card');assert.equal(Quests.status('q_sq04_closed_airlock'),'inactive');assert.equal(!!State.flags.f_sq04_bypass_known,false);
 start('dock_reserve_panel.hub',dock);assert.equal(has('sq04_compare_card'),false);end();
 start('ines_moreno.hub',bag);choose('sq04_ask');choose('sq04_accept');end();
 const checks=State.stats.checks;start('dock_reserve_panel.hub',dock);assert.equal(has('sq04_release'),false);choose('sq04_compare_card');assert.equal(State.flags.f_sq04_bypass_known,true);assert.equal(!!State.flags.f_sq04_rescue_done,false);choose('sq04_card_return');choose('sq04_release');end();
 assert.equal(State.flags.f_sq04_all_saved,true);assert.equal(!!State.flags.f_sq04_loss,false);assert.equal(State.stats.checks,checks);
 start('ines_moreno.hub',bag);choose('sq04_report_safe');persist();assert.equal(Quests.status('q_sq04_closed_airlock'),'done');
});
test('Arrival exploration: carrier notice and optional dialogue are distinct sources, no daughter identity or future completion',()=>{
 reset();start('elias_reed.hub',bag);assert.equal(has('noa_notice_ask'),false);end();
 inspect(bag,'bag_soltrans_terminal','noa_soltrans_notice');assert.ok(leads('q_noa_daughter').includes('noa_soltrans_notice'));assert.equal(!!State.knowledge.found.noa_elias_flight_ref,false);
 persist();start('elias_reed.hub',bag);choose('noa_notice_ask');end();assert.equal(State.knowledge.found.noa_elias_flight_ref,true);
 assert.equal(Quests.status('q_noa_daughter'),'active');assert.equal(State.quests.q_noa_daughter.stage,0);assert.equal(!!State.flags.f_noa_daughter_resolution,false);
 persist();assert.ok(leads('q_noa_daughter').includes('noa_elias_flight_ref'));assert.equal(applyIntent('talk',{nodeId:'elias_reed.explore_notice'}).ok,false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import combat from '../assets/data/combat.json' with {type:'json'};
import config from '../assets/data/config.json' with {type:'json'};
import {createBattle} from '../src/combat/core.js';
import {planAction,profileOf} from '../src/combat/ai.js';
import {projectArrivalEnemies} from '../src/core/arrival-world.js';
import {buildGrid,findPath} from '../src/world/nav.js';
globalThis.window={};const storage=new Map();
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
const {State,Game,Dialogue,Quests,Save,Items,resolveKordaVictory,resolveWarehouseVictory}=await import('../src/core.js');
const rooms=Object.fromEntries(arrival.rooms.map(r=>[r.id,r]));
const end=()=>{if(State.dialogue)Dialogue.end()};
const view=()=>Dialogue._view(State.dialogue.id);
function start(id,loc){end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function choose(id){const c=view().choices.find(c=>c.id===id);assert.ok(c,id+' @ '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
function advance(){assert.equal(Dialogue.advance(),true,State.dialogue.id);}
function reset(){end();Game.newGame(1,{intro:false});end();Save.clear();}
async function check(id,good){const r=Math.random;try{Math.random=()=>good?.9999:0;choose(id);await new Promise(r=>setTimeout(r,980));}finally{Math.random=r;}}
function onboard(){
 start('cross.hub','loc_main');choose('reg_start');choose('verify_help');advance();choose('topic_directions');choose('dir_vonom');end();
 assert.equal(Items.count('masklink'),1);
 start('vonom.hub','loc_main');choose('start_medcheck');choose('scan');choose('finish');choose('accept');end();
 start('mira.hub','loc_main');choose('assignment');choose('when');advance();choose('arrival_lists');choose('personal_back');end();
 assert.equal(State.flags.f_arrival_onboarding_complete,true);
}
async function korda(){
 onboard();start('vonom.office.hub','loc_medbay');choose('sq11_ask');choose('sq11_accept');advance();choose('sq11_uni_ok');end();
 start('uni7.hub','loc_medbay');choose('uni7_join');end();assert.equal(State.flags.uni7_joined,true);
 start('emil_sato.hub','loc_main');choose('emil_implant');choose('emil_model');choose('emil_more');await check('emil_pressure',false);assert.equal(!!State.knowledge.found.sq11_emil_lev_location,false);choose('emil_lev_where');assert.equal(State.knowledge.found.sq11_emil_lev_location,true);end();
 start('lev_korda.maks_entry','loc_korda_service');choose('ask_korda');choose('mention');choose('ask_origin');choose('not_buying');advance();
}
function takeWarehouse(){
 start('martin_wexler.hub','loc_cargo_warehouse');choose('sq01_job');choose('sq01_accept');end();
}
function covers(r){return r.objects.filter(o=>o.solid!==false&&['library','crate','terminal'].includes(o.type)).map(o=>{
 const w=o.w||1,d=o.d||.8,a=o.rotation||0,ww=Math.abs(Math.cos(a))*w+Math.abs(Math.sin(a))*d,dd=Math.abs(Math.sin(a))*w+Math.abs(Math.cos(a))*d;
 return{x0:o.position.x-ww/2,x1:o.position.x+ww/2,z0:o.position.z-dd/2,z1:o.position.z+dd/2,x:o.position.x,z:o.position.z,w:ww,d:dd,h:o.h||1,type:'solid'};
})}
function seeded(n){return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296}}
function playBattle(room,position){
 const p=[{id:'noa',name:'Noah',cls:'marksman',attrs:{body:2,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},hp:50,maxHp:50,x:position.x,z:position.z,initiative:4,weapons:{handR:'pulserifle'},armor:'cfvest'},{id:'test_mate',name:'Mate',attrs:{body:2,reflex:2,tech:2,perception: 2, charisma: 2, will: 2},hp:50,maxHp:50,x:position.x-.8,z:position.z+.8,initiative:4,weapons:{handR:'cfsting'},armor:'cfvest'}];
 const b=createBattle({rect:room.rect,covers:covers(room),walls:[],party:p,enemies:projectArrivalEnemies(room,State.flags),combat,rng:seeded(173)});
 let attacks=0,enemyAttacks=0;
 for(let turns=0;turns<120&&b.status()==='ongoing'&&b.round<=25;turns++){
  const u=b.current();assert.ok(u);
  for(let i=0;i<12&&b.status()==='ongoing'&&u.ap>0;i++){
   const a=planAction(b,u.id,{tactic:'rush',profile:profileOf(combat,'normal'),combatData:combat,apPerMeter:1,attackCost:2,rng:seeded(2)});
   if(!a||a.kind==='wait')break;
   let q;
   if(a.kind==='attack'){q=b.attack(u.id,a.targetId);if(q.ok){attacks++;if(u.kind==='enemy')enemyAttacks++;}}
   else if(a.kind==='move'||a.kind==='retreat'){const g=b.grid;q=b.moveTo(u.id,g.x0+(a.cell.i+.5)*g.cell,g.z0+(a.cell.j+.5)*g.cell);if(q.ok&&q.cost<=0)break;}
   else if(a.kind==='ability')q=b.useAbility(u.id,a.id,a.targetId);
   if(!q?.ok)break;
  }
  if(b.status()==='ongoing'){b.endTurn(u.id);b.nextTurn();}
 }
 console.log('QA battle '+room.id+': '+b.status()+', round '+b.round+', attacks '+attacks+', enemy attacks '+enemyAttacks+', heroes '+b.units.filter(x=>x.kind==='hero').map(x=>x.id+':'+x.hp).join(', '));
 assert.equal(b.status(),'victory');assert.ok(b.round<=25);return b;
}
test('Approximate solid footprints: all quest interaction targets reachable by actual navigation from spawn',()=>{
 for(const id of ['loc_korda_service','loc_cargo_warehouse','loc_medbay','loc_baggage_terminal']){
  const r=rooms[id],grid=buildGrid(r.rect,covers(r)),targets=[...r.npcs.map(x=>({id:x.id,x:x.x,z:x.z})),...r.objects.filter(o=>o.type==='door'||o.dialogue).map(o=>({id:o.id,...o.position}))];
  for(const t of targets){const end=findPath(grid,r.spawn,t)?.at(-1);assert.ok(end&&Math.hypot(end.x-t.x,end.z-t.z)<=config.movement.interactRadius,id+'/'+t.id);}
 }
});
test('Fresh game: all dialogues through Cross, Vonom, Mira, UNI, Emil, Korda peace, warehouse, Grace and Tarek',async()=>{
 reset();await korda();const credits=State.player.credits;assert.ok(credits>0);await check('reason',true);advance();advance();end();
 assert.equal(State.player.credits,0);assert.equal(State.flags.f_sq11_korda_resolved,true);
 start('vonom.office.hub','loc_medbay');choose('sq11_status_paid');assert.match(view().text,/только его слова/);choose('return_link');end();
 assert.equal(Quests.status('q_sq11_side_effects'),'active');
 start('tarek_haddad.hub','loc_baggage_terminal');choose('sq09_ask');choose('sq09_accept');end();takeWarehouse();
 start('lucas_ferreira.hub','loc_cargo_warehouse');choose('sq01_freeport');end();
 start('warehouse_ledger.hub','loc_cargo_warehouse');await check('sq01_verify',true);choose('sq01_ledger_back');choose('sq01_compare_tarek');end();
 start('martin_wexler.hub','loc_cargo_warehouse');choose('sq01_confront');choose('sq01_decline');end();
 start('grace.hub','loc_baggage_terminal');choose('sq01_expose');choose('sq01_expose_confirm');end();
 start('samir_bek.hub','loc_baggage_terminal');for(let i=0;i<4;i++)advance();choose('sq10_step_aside');end();
 start('samir_bek.hub','loc_baggage_terminal');assert.equal(view().choices.some(c=>c.id==='sq01_samir_rosters'),false);choose('sq01_samir_exposed');choose('return_link');choose('sq01_samir_rosters');assert.equal(State.knowledge.found.sq01_samir_rosters,true);end();
 assert.equal(Quests.status('q_sq10_last_filter'),'inactive');
 start('tarek_haddad.hub','loc_baggage_terminal');choose('sq01_tarek_tell');end();
 assert.equal(Quests.status('q_sq01_shortage'),'done');assert.equal(Quests.status('q_sq11_side_effects'),'active');assert.equal(Quests.status('q_sq09_off_contract'),'active');assert.equal(Quests.status('q_noa_daughter'),'active');
 const before=State.knowledge.order.slice();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.deepEqual(State.knowledge.order,before);assert.equal(State.player.credits,0);
});
test('Fresh game Korda attack: real combat turns and actual victory units unlock only combat evidence',async()=>{
 reset();await korda();choose('attack');end();const b=playBattle(rooms.loc_korda_service,{x:-18.25,z:31.2});assert.equal(resolveKordaVictory('loc_korda_service',b.units),true);
 assert.equal(!!State.knowledge.found.sq11_korda_manifest,true);assert.equal(!!State.knowledge.found.sq11_korda_freeport_heard,false);
 start('vonom.office.hub','loc_medbay');assert.equal(view().choices.some(c=>c.id==='sq11_status_paid'),false);choose('sq11_status_victory');assert.match(view().text,/ни модели чипа/);end();assert.equal(Quests.status('q_sq11_side_effects'),'active');
});
for(const group of ['workers','manager'])test('Warehouse '+group+': real combat ends the chosen quest outcome',()=>{
 reset();takeWarehouse();
 if(group==='workers'){start('rashid_najjar.hub','loc_cargo_warehouse');choose('sq01_attack_workers');}
 else {start('rashid_najjar.hub','loc_cargo_warehouse');choose('sq01_signatures');end();start('anton_lem.hub','loc_cargo_warehouse');choose('sq01_copy');end();start('martin_wexler.hub','loc_cargo_warehouse');choose('sq01_confront');choose('sq01_attack_manager');}
 end();const pos=group==='workers'?{x:-45.5,z:15.7}:{x:-32.5,z:16.1};
 const b=playBattle(rooms.loc_cargo_warehouse,pos);assert.equal(resolveWarehouseVictory('loc_cargo_warehouse',b.units),true);assert.equal(Quests.status('q_sq01_shortage'),'done');
});


test('Warehouse accusation changes Samir response without forcing the filter or daughter quests',()=>{
 reset();onboard();takeWarehouse();
 start('grace.hub','loc_baggage_terminal');choose('sq01_accuse');choose('sq01_accuse_confirm');end();
 start('samir_bek.hub','loc_baggage_terminal');for(let i=0;i<4;i++)advance();choose('sq10_step_aside');end();
 start('samir_bek.hub','loc_baggage_terminal');choose('sq01_samir_accused');assert.match(view().text,/подписей/);choose('return_link');
 assert.equal(view().choices.some(c=>c.id==='sq01_samir_rosters'),false);end();
 assert.equal(Quests.status('q_sq10_last_filter'),'inactive');assert.equal(Quests.status('q_noa_daughter'),'active');assert.equal(Quests.status('q_sq01_shortage'),'done');
});

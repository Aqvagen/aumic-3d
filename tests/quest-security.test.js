import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import links from '../assets/data/world/links.json' with {type:'json'};
import {projectArrivalObjects,projectArrivalNPCs} from '../src/core/arrival-world.js';
globalThis.window={};const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const {State,Game,Dialogue,Quests,Save,applyIntent}=await import('../src/core.js');
const rooms=Object.fromEntries(arrival.rooms.map(r=>[r.id,r]));
const room=rooms.loc_security_post,qid='q_sq12_double_record';
function end(){if(State.dialogue)Dialogue.end();}
function start(id,loc='loc_security_post'){end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
const view=()=>Dialogue._view(State.dialogue.id);
function has(id){return view().choices.some(c=>c.id===id);}
function choose(id){const c=view().choices.find(c=>c.id===id);assert.ok(c,id+' @ '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true,id);}
function reset(){end();Game.newGame(1,{intro:false});end();Save.clear();}
function register(){start('cross.hub','loc_main');choose('reg_start');choose('verify_help');assert.equal(Dialogue.advance(),true);choose('topic_directions');choose('dir_mira');end();}
function take(){start('grace.hub','loc_baggage_terminal');choose('sq12_ask');choose('sq12_accept');end();assert.equal(Quests.status(qid),'active');}
function caseRead(){start('security_case_terminal.hub');choose('sq12_read_case');end();}
function proof(source='carrier'){
 if(source==='carrier'){start('elias_reed.hub','loc_baggage_terminal');choose('sq12_carrier_proof');end();}
 else {start('cross.hub','loc_main');choose('reg_questions');choose('sq12_cross_proof');choose('sq12_cross_back');assert.equal(State.dialogue.id,'cross.registration.hub');end();}
}
function talk(){start('luis_costa.intercom');choose('sq12_call');}
function refuse(){talk();choose('sq12_duplicate');choose('sq12_pback');}
async function trust(good){const r=Math.random;try{Math.random=()=>good?.9999:0;choose('sq12_trust');await new Promise(r=>setTimeout(r,980));}finally{Math.random=r;}}
function release(){start('grace.hub','loc_baggage_terminal');choose('sq12_help');choose('sq12_release');end();}
function persist(){end();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);}
function known(){return Quests.knownLeads(Quests.list().find(q=>q.id==='q_noa_daughter')).map(x=>x.id);}
function held(){return projectArrivalNPCs(room,State.flags,true).some(n=>n.id==='luis_costa');}
function free(){return projectArrivalNPCs(rooms.loc_baggage_terminal,State.flags,true).some(n=>n.id==='luis_costa');}
function gate(){return projectArrivalObjects(room,State.flags).some(o=>o.id==='security_hold_gate');}
test('Security post: non-overlapping room, two physical interactions, optional quest and protected source',()=>{
 reset();assert.equal(room.rect.w,12);assert.equal(room.rect.d,12);
 for(const r of arrival.rooms.filter(x=>x.id!==room.id&&(x.level||0)===(room.level||0))){const a=room.rect,b=r.rect;assert.ok(Math.abs(a.x-b.x)>=(a.w+b.w)/2 || Math.abs(a.z-b.z)>=(a.d+b.d)/2,r.id);}
 assert.ok(links.links.some(l=>l.from==='corridor_security_door'&&l.to==='security_corridor_door'));
 start('grace.hub','loc_baggage_terminal');assert.equal(has('sq12_ask'),false);end();
 assert.equal(applyIntent('questStart',{id:qid}).ok,false);assert.equal(applyIntent('setFact',{id:'f_sq12_alias_known'}).ok,false);
 assert.equal(Dialogue.start('luis_costa.confess'),false);assert.equal(Dialogue.start('cross.sq12.witness'),false);assert.deepEqual(known(),[]);
 register();take();assert.equal(held(),true);assert.equal(free(),false);assert.equal(gate(),true);assert.equal(applyIntent('questAdvance',{id:qid}).ok,false);
 talk();assert.equal(has('sq12_trust'),false);assert.equal(has('sq12_duplicate'),false);assert.equal(has('sq12_ask_exceptions'),false);end();
});
test('Verified carrier, successful trust, personal lead then temporary release and persistence',async()=>{
 reset();register();take();caseRead();proof();refuse();await trust(true);
 assert.match(view().text,/Андре Роша/);assert.equal(State.flags.f_sq12_alias_known,true);choose('sq12_secret_back');choose('sq12_ask_exceptions');
 assert.ok(known().includes('sq12_identity_cases'));end();release();assert.equal(Quests.status(qid),'done');assert.equal(held(),false);assert.equal(free(),true);assert.equal(gate(),false);persist();
 assert.ok(known().includes('sq12_identity_cases'));assert.equal(Quests.status('q_noa_daughter'),'active');assert.equal(held(),false);assert.equal(free(),true);
 start('luis_costa.released','loc_baggage_terminal');assert.equal(has('sq12_why_name'),false);assert.equal(has('sq12_ask_exceptions'),false);end();
});
test('Failed trust is not a dead end; Cross verifies independent arrival, release earns confession later without reroll',async()=>{
 reset();register();take();caseRead();proof('cross');refuse();await trust(false);assert.equal(State.flags.f_sq12_trust_failed,true);assert.equal(!!State.flags.f_sq12_alias_known,false);choose('sq12_pback');assert.equal(has('sq12_trust'),false);end();
 assert.ok(!known().includes('sq12_identity_cases'));release();assert.equal(held(),false);assert.equal(free(),true);
 start('luis_costa.released','loc_baggage_terminal');choose('sq12_why_name');assert.match(view().text,/Андре Роша/);choose('sq12_released_back');choose('sq12_ask_exceptions');end();persist();assert.ok(known().includes('sq12_identity_cases'));assert.equal(Quests.status('q_noa_daughter'),'active');
});
test('Reporting actual confession records only learned alias and keeps detainee held; no release afterwards',async()=>{
 reset();register();take();caseRead();proof();refuse();await trust(true);end();
 start('grace.hub','loc_baggage_terminal');choose('sq12_report_alias');choose('sq12_confirm_alias');persist();
 assert.equal(Quests.status(qid),'done');assert.equal(State.flags.f_sq12_alias_reported,true);assert.equal(held(),true);assert.equal(free(),false);assert.equal(gate(),true);assert.ok(!known().includes('sq12_identity_cases'));
 start('grace.hub','loc_baggage_terminal');assert.equal(has('sq12_help'),false);assert.equal(has('sq12_report_alias'),false);end();
 start('luis_costa.intercom');choose('sq12_call_referred');assert.equal(view().id,'luis_costa.referred');end();
});
test('Case-only report does not invent secret; unresolved case survives save until chosen',()=>{
 reset();register();take();caseRead();persist();assert.equal(Quests.status(qid),'active');assert.equal(held(),true);assert.equal(!!State.flags.f_sq12_referred,false);
 start('grace.hub','loc_baggage_terminal');assert.equal(has('sq12_report_alias'),false);assert.equal(has('sq12_help'),false);choose('sq12_report_collision');choose('sq12_confirm_collision');persist();
 assert.equal(Quests.status(qid),'done');assert.equal(State.flags.f_sq12_referred,true);assert.equal(!!State.flags.f_sq12_alias_reported,false);assert.equal(!!State.knowledge.found.sq12_alias,false);assert.equal(held(),true);assert.equal(gate(),true);
});


test('Doctor offers third independent corroboration, Costa lead can be discussed with Mira without resolving daughter',()=>{
 reset(); register();take();
 start('vonom.hub','loc_main');assert.equal(has('sq12_medical_witness'),false);end();
 caseRead();start('vonom.hub','loc_main');choose('sq12_medical_witness');assert.equal(State.flags.f_sq12_medical,true);assert.equal(!!State.flags.f_sq12_carrier,false);assert.equal(!!State.flags.f_sq12_cross,false);end();
 assert.equal(Quests.visibleStages(Quests.list().find(q=>q.id===qid)).find(s=>s.current)?.id,'report');
 start('mira.hub','loc_main');assert.equal(has('sq12_manual_index'),false);end();release();
 start('luis_costa.released','loc_baggage_terminal');choose('sq12_why_name');choose('sq12_released_back');choose('sq12_ask_exceptions');end();
 start('mira.hub','loc_main');choose('sq12_manual_index');assert.equal(State.knowledge.found.sq12_mira_index,true);choose('return_link');assert.equal(State.dialogue.id,'mira.hub');end();persist();
 assert.ok(known().includes('sq12_mira_index'));assert.equal(Quests.status('q_noa_daughter'),'active');assert.equal(State.flags.f_noa_daughter_resolution,undefined);
 assert.equal(Dialogue.start('vonom.sq12.medical.arrival'),false);assert.equal(Dialogue.start('mira.links.manual_index'),false);
});

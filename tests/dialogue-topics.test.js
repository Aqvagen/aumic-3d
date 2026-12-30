import test from 'node:test';
import assert from 'node:assert/strict';
import {dialogueTopicLayout} from '../src/ui2/dialogue-topics.js';
globalThis.window={};const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {State,Game,Dialogue,Quests,Save,applyIntent}=await import('../src/core.js');
function reset(){mem.clear();Game.newGame(1,{intro:false});if(State.dialogue)Dialogue.end();}
function start(id,loc='loc_main'){if(State.dialogue)Dialogue.end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function view(){return Dialogue._view(State.dialogue.id);}
function choose(id){const c=view().choices.find(x=>x.id===id);assert.ok(c,id+' @ '+State.dialogue.id);assert.equal(Dialogue.choose(c.index),true);}
test('AQ05: visible layout groups only available options, preserves data indexes and back is UI-only',()=>{
 const topic={id:'a',label:'A'},cs=[{index:2,id:'first',enabled:true,topic},{index:4,id:'hidden',enabled:false,topic:{id:'hidden',label:'hidden'}},{index:8,id:'second',enabled:true,topic},{index:9,id:'outside',enabled:true}];
 assert.deepEqual(dialogueTopicLayout(cs).map(x=>x.kind),['topic','choice']);
 const list=dialogueTopicLayout(cs,'a');assert.deepEqual(list.map(x=>x.choice?.index??x.kind),[2,8,'back']);
 assert.equal(dialogueTopicLayout(cs.filter(c=>c.id!=='second'))[0].choice.index,2);
});
test('AQ05: Cross topic expands without changing quest state, valid conversational follow-up learns a second source',()=>{
 reset();State.flags.registered=true;
 start('cross.hub');choose('reg_resume');
 const root=dialogueTopicLayout(view().choices);assert.ok(root.some(x=>x.kind==='topic'&&x.id==='cross_station'));
 const stack=dialogueTopicLayout(view().choices,'cross_station');assert.ok(stack.some(x=>x.choice?.id==='topic_station'));assert.equal(State.dialogue.id,'cross.registration.hub');
 const c=stack.find(x=>x.choice?.id==='topic_station').choice;assert.equal(Dialogue.choose(c.index),true);
 assert.equal(State.knowledge.found.cxlearn_cross_station,true);
 choose('aq_cross_owners');assert.equal(State.knowledge.found.cxlearn_cross_owners,true);choose('owners_back');
 assert.equal(State.dialogue.id,'cross.registration.hub');
});
test('AQ05: Vonom privacy branches differ; disclosure is optional and persists for office',()=>{
 reset();start('vonom.hub');choose('personal_arrivals');choose('aq_vonom_private');assert.equal(State.flags.f_noa_vonom_evasive,true);assert.equal(!!State.flags.f_noa_vonom_confided,false);choose('aq_vonom_private_back');
 choose('personal_arrivals');choose('aq_vonom_confide');assert.equal(State.flags.f_noa_vonom_confided,true);choose('aq_vonom_confide_back');
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);
 // Existing onboarding is a prerequisite for the office; simulate a completed onboarding save.
 Object.assign(State.flags,{f_arrival_onboarding_complete:true,f_vonom_office_visit:true,registered:true,f_arrival_medcheck_done:true,f_arrival_assignment_done:true});
 start('vonom.office.hub','loc_medbay');
 if(State.dialogue.id==='vonom.office.first')Dialogue.advance();
 choose('sq11_personal');assert.ok(view().choices.some(x=>x.id==='aq_vonom_office_daughter'));
 assert.ok(!view().choices.some(x=>x.id==='aq_vonom_office_private'));choose('aq_vonom_office_daughter');assert.equal(State.dialogue.id,'vonom.aq_office_daughter');
 assert.equal(Quests.status('q_noa_daughter'),'active');Dialogue.end();
 assert.equal(applyIntent('talk',{nodeId:'vonom.aq_office_daughter'}).ok,false);
});
test('AQ05: Mira offers separate route to Elias even before reading the notice, no daughter identity invented',()=>{
 reset();start('elias_reed.hub','loc_baggage_terminal');assert.ok(!view().choices.some(c=>c.id==='noa_mira_flight_ask'));
 start('mira.hub');choose('arrival_lists');choose('aq_mira_records_flight');assert.equal(State.knowledge.found.noa_mira_flight_index,true);choose('aq_mira_flight_back');
 start('elias_reed.hub','loc_baggage_terminal');assert.ok(!State.knowledge.found.noa_soltrans_notice);choose('noa_mira_flight_ask');assert.equal(State.knowledge.found.noa_elias_flight_ref,true);
 assert.equal(Quests.status('q_noa_daughter'),'active');assert.equal(State.quests.q_noa_daughter.stage,0);
});


test('AQ05 actual dialogue UI: opening group does not choose a reply; keyboard slot sends original choice index',async()=>{
 reset();State.flags.registered=true;start('cross.hub');choose('reg_resume');const dialogueView=view();
 const old={document:globalThis.document,matchMedia:globalThis.matchMedia,addEventListener:globalThis.addEventListener,removeEventListener:globalThis.removeEventListener};
 class Node{constructor(){this.children=[];this.style={setProperty(){}};this.dataset={};this._text='';this.events={};const cl=new Set();this.classList={add:k=>cl.add(k),remove:k=>cl.delete(k),contains:k=>cl.has(k),toggle:(k,on)=>on?cl.add(k):cl.delete(k)};}
 appendChild(n){this.children.push(n);return n;}set textContent(v){this._text=v;this.children=[];}get textContent(){return this._text;}
 setAttribute(){}addEventListener(k,fn){this.events[k]=fn;}focus(){}querySelectorAll(){return [];}}
 Object.assign(globalThis,{document:{createElement:()=>new Node()},matchMedia:()=>({matches:true}),addEventListener(){},removeEventListener(){}});
 try{
  const {mountDialogue}=await import('../src/ui2/dialogue.js');const ui=mountDialogue(new Node(),{locked:()=>false,setLocked(){}});
  ui.open(dialogueView);
  ui.activateSlot(0);assert.equal(State.dialogue.id,'cross.registration.hub'); // group, not a story choice
  ui.activateSlot(0);assert.equal(State.dialogue.id,'cross.registration.station');
  ui.open(view());ui.activateSlot(1);assert.equal(State.dialogue.id,'cross.registration.owners');
  ui.open(view());ui.activateSlot(0);assert.equal(State.dialogue.id,'cross.registration.hub');
  ui.open(view());
  const buttons=ui.root.children.find(n=>n.id==='dlgChoices').children;
  assert.equal(buttons[0].dataset.i,String(view().choices.find(c=>c.id==='topic_station').index));
  assert.equal(buttons[0].dataset.picked,'1');
  assert.equal(buttons.find(b=>b.dataset.i===String(view().choices.find(c=>c.id==='topic_owners').index)).dataset.picked,'1');
  ui.activateSlot(buttons.length-1);
  assert.equal(ui.root.children.find(n=>n.id==='dlgChoices').children[0].dataset.i,undefined);
  ui.close();
 }finally{Object.assign(globalThis,old);}
});



test('AQ09: topic is picked only when all available choices were discussed',()=>{
 const topic={id:'x',label:'X'},a={index:1,enabled:true,topic,picked:true},b={index:2,enabled:true,topic,picked:true};
 assert.equal(dialogueTopicLayout([a,b])[0].picked,true);
 assert.equal(dialogueTopicLayout([a,{...b,picked:false}])[0].picked,false);
 assert.equal(dialogueTopicLayout([a,b,{index:3,enabled:false,topic}])[0].picked,true);
});
test('AQ09: learning multiple routes reveals one contextual archive question',()=>{
 reset();start('cross.hub');choose('personal_arrivals');Dialogue.end();start('mira.hub');
 assert.ok(view().choices.some(c=>c.id==='arrival_lists_cross'));
 assert.ok(!view().choices.some(c=>c.id==='arrival_lists'));
 choose('arrival_lists_cross');choose('aq_mira_records_flight');Dialogue.end();
 State.knowledge.found.noa_soltrans_notice=true;
 start('elias_reed.hub','loc_baggage_terminal');
 assert.ok(view().choices.some(c=>c.id==='noa_notice_ask'));
 assert.ok(!view().choices.some(c=>c.id==='noa_mira_flight_ask'));
});


test('AQ09: old save preserves read replies when first greeting and repeat hub share a topic',()=>{
 reset();State.flags['picked:emil_sato.first:emil_assignment']=true;State.flags.f_sq11_emil_met=true;
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);start('emil_sato.hub');
 const c=view().choices.find(c=>c.id==='emil_assignment');assert.ok(c?.picked);
 assert.ok(!view().choices.find(c=>c.id==='emil_terminal')?.picked);
});

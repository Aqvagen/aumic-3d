import test from 'node:test';
import assert from 'node:assert/strict';
import codex from '../assets/data/codex.json' with {type:'json'};
import language from '../assets/data/lang/ru/codex.json' with {type:'json'};
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import {codexStatus,codexSearchText,codexBlockVisible,codexStateFromGame} from '../src/core/codex-visibility.js';
const E=codex.entries;
globalThis.window={};const storage=new Map();
Object.defineProperty(globalThis,'localStorage',{value:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},configurable:true});
const {State,Game,Dialogue,Save,applyIntent,PartyInformation}=await import('../src/core.js');
const state=()=>codexStateFromGame(State);
const status=id=>codexStatus(E[id],id,state());
const open=()=>Object.keys(E).filter(id=>['new','read','locked'].includes(status(id))).sort();
function end(){if(State.dialogue)Dialogue.end();}
function reset(){end();Game.newGame(1,{intro:false});end();}
function start(id,loc='loc_main'){end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function choose(id){const c=Dialogue._view(State.dialogue.id).choices.find(x=>x.id===id);assert.ok(c,id);assert.equal(Dialogue.choose(c.index),true);}
function register(){start('cross.hub');choose('reg_start');choose('verify_help');assert.equal(Dialogue.advance(),true);choose('topic_directions');choose('dir_mira');end();}
test('Fresh registration supplies public reference, and save/load does not unlock extra articles',()=>{
 reset();assert.equal(status('cx_masklink'),'hidden');assert.equal(status('cx_station'),'hidden');
 start('cross.hub');assert.equal(status('cx_cross'),'new');assert.equal(status('cx_mira'),'hidden');choose('reg_place');assert.equal(status('cx_station'),'new');assert.equal(status('cx_masklink'),'hidden');end();
 register();for(const id of ['cx_station','cx_masklink','cx_profile','cx_sec_main'])assert.equal(status(id),'new',id);
 for(const id of ['cx_access','cx_ucu','cx_sectors','cx_rules','cx_sec_cocoon','cx_sec_iron','cx_sec_heart','cx_sec_root','cx_sec_ten'])assert.equal(status(id),'hidden',id);
 assert.equal(status('cx_med'),'hidden');assert.equal(status('cx_uni'),'hidden');
 const before=open();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.deepEqual(open(),before);
});
test('Cross optional replies uncover only discussed topics, reload preserves actual discoveries',()=>{
 reset();register();
 const ask=(id)=>{start('cross.hub');choose('reg_questions');choose(id);end();};
 ask('topic_ucu');assert.equal(status('cx_ucu'),'new');assert.equal(status('cx_access'),'hidden');
 ask('topic_safety');assert.equal(status('cx_rules'),'new');
 start('cross.hub');choose('reg_questions');choose('topic_directions');choose('dir_map');end();
 assert.equal(status('cx_sectors'),'new');assert.equal(status('cx_sec_iron'),'hidden');assert.equal(status('cx_sec_ten'),'hidden');
 start('mira.hub');choose('topic_sectors');end();
 for(const id of ['cx_sec_iron','cx_sec_heart','cx_sec_root'])assert.equal(status(id),'new',id);
 assert.equal(status('cx_sec_ten'),'hidden');assert.equal(applyIntent('readCodex',{id:'cx_ucu'}).ok,true);assert.equal(applyIntent('readCodex',{id:'cx_ucu',fragment:'cxlearn_cross_ucu'}).ok,true);
 const before=open();assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.deepEqual(open(),before);assert.equal(status('cx_ucu'),'read');
 // Existing saved read and found flags are still authoritative even without an exact optional dialogue record.
 PartyInformation.markFlag('read:cx_sec_cocoon');PartyInformation.markFlag('found:cx_sec_ten');
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(status('cx_sec_cocoon'),'read');assert.equal(status('cx_sec_ten'),'new');
});
test('Dossiers open only from a heard character, and UNI-7 state is conditional',()=>{
 reset();register();assert.equal(status('cx_elias_reed'),'hidden');assert.equal(status('cx_soltrans'),'hidden');
 start('elias_reed.hub','loc_baggage_terminal');end();assert.equal(status('cx_elias_reed'),'new');assert.equal(status('cx_soltrans'),'new');assert.equal(status('cx_luis_costa'),'hidden');
 start('uni7.hub','loc_medbay');end();assert.equal(status('cx_uni'),'new');
 const conditional=E.cx_uni.blocks.filter(b=>b.when);assert.equal(conditional.length,2);
 assert.deepEqual(conditional.map(b=>codexBlockVisible(b,state())),[true,false]);
 assert.deepEqual(conditional.map(b=>codexBlockVisible(b,{...state(),flags:{...State.flags,uni7_joined:true}})),[false,true]);
 assert.equal(state().flags['read:cx_uni'],undefined);
});
test('Marek dossier reveals only already public name and role after his actual conversation, not arrival or registration',()=>{
 const id='cx_arrival_queue_marek';reset();assert.equal(status(id),'hidden');
 register();assert.equal(status(id),'hidden');assert.equal(state().flags['found:'+id],undefined);
 reset();const before=open(),old=JSON.parse(Save.serialize());
 start('arrival_queue.waiting');end();assert.equal(status(id),'new');
 assert.deepEqual(open().filter(x=>!before.includes(x)),[id]);
 const entry=E[id];assert.equal(entry.speaker,'arrival_queue_marek');assert.equal(language[entry.title],'Марек Новак');
 assert.deepEqual(entry.blocks.map(b=>b.rows.map(row=>row.map(key=>language[key]))),[[['Известная роль','Новоприбывший']]]);
 assert.ok(!entry.fragments?.length);assert.equal(state().flags['found:'+id],true);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(status(id),'new');
 assert.equal(Save.apply(old),true);assert.equal(status(id),'hidden');
});
test('Archive drafts and non-discovered records cannot leak or be read through legacy flags',()=>{
 reset();register();State.flags['found:cx_renn']=true;State.flags.f_cargo=true;State.flags['loc:loc_main']=true;
 assert.equal(status('cx_renn'),'hidden');assert.equal(codexSearchText(E.cx_renn,'cx_renn',state(),k=>language[k]||k),'');
 assert.equal(applyIntent('readCodex',{id:'cx_renn'}).ok,false);assert.equal(applyIntent('setFact',{id:'found:cx_luis_costa'}).ok,false);assert.equal(applyIntent('setFact',{id:'read:cx_luis_costa'}).ok,false);
 assert.equal(status('cx_luis_costa'),'hidden');assert.equal(applyIntent('readCodex',{id:'cx_station'}).ok,true);assert.equal(status('cx_station'),'read');
});
test('Search excludes insufficient-clearance redaction and condition-hidden blocks',()=>{
 const en={title:'public',access:1,discover:{always:true},blocks:[{t:'p',text:'shown'},{t:'redact',level:3,text:'classified'},{t:'p',text:'conditional',when:{flag:'earned'}}]};
 assert.equal(codexSearchText(en,'x',{level:1,flags:{}}),'public shown');
 assert.match(codexSearchText(en,'x',{level:3,flags:{earned:true}}),/classified conditional/);
});
test('The live station reference covers six modules and speaking Arrival NPCs except explicitly display-only officers',()=>{
 assert.equal(codex.sectors.length,6);const seen=new Set();
 for(const sector of codex.sectors){assert.ok(!seen.has(sector.id));seen.add(sector.id);assert.ok(!E['cx_sec_'+sector.id]?.draft);assert.ok(language['cx2.map_zone_'+sector.id]);}
 const npcs=new Set(arrival.rooms.filter(r=>['loc_main','loc_baggage_terminal','loc_medbay','loc_korda_service','loc_cargo_warehouse','loc_dock_technical','loc_security_post'].includes(r.id)).flatMap(r=>r.npcs.filter(n=>n.dialogue).map(n=>n.id)));
 // Roman's explicit 28.12 17:52:20 MSK instruction (Sentinel_c861a7b884908191b9ef83a4d85ce909):
 // officers have display names and dialogues only, no registry/Codex dossiers.
 const displayOnly=new Set(['guard','arrival_patrol_b']);
 for(const npc of displayOnly){assert.ok(npcs.has(npc),npc);assert.ok(!Object.values(E).some(en=>en.speaker===npc),npc);}
 for(const npc of npcs){if(!displayOnly.has(npc))assert.ok(Object.values(E).some(en=>!en.draft&&en.speaker===npc),npc);}
 const active=Object.entries(E).filter(([,v])=>!v.draft);assert.equal(active.length,47);assert.equal(Object.values(E).filter(e=>e.draft).length,37);
 for(const [id,e] of active){assert.ok(language[e.title],id);assert.ok(!e.onRead);for(const rel of e.related||[])assert.ok(E[rel]&&!E[rel].draft,`${id}/${rel}`);}
 assert.ok(!/tau-sigma/i.test(JSON.stringify(codex)+JSON.stringify(language)));
});
// Small DOM surrogate tests the actual list/search/map code without a browser or renderer.
class StubNode {
 append(...nodes){for(const n of nodes)this.appendChild(n);}
 replaceChildren(...nodes){this.textContent='';this.append(...nodes);}
 constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attrs={};this.style={};this.className='';this.events={};this._text='';
  this.classList={toggle:(key,on)=>{const set=new Set(this.className.split(/\s+/).filter(Boolean));if(on===undefined)on=!set.has(key);on?set.add(key):set.delete(key);this.className=[...set].join(' ');},add:key=>this.classList.toggle(key,true)};}
 set textContent(x){this._text=String(x??'');this.children=[];}get textContent(){return this._text+this.children.map(x=>x.textContent).join('');}
 appendChild(n){n.parentNode=this;this.children.push(n);return n;}removeChild(n){this.children=this.children.filter(x=>x!==n);n.parentNode=null;}replaceChild(n,o){const i=this.children.indexOf(o);assert.ok(i>=0);this.children[i]=n;n.parentNode=this;o.parentNode=null;return o;}
 setAttribute(k,v){this.attrs[k]=String(v);if(k==='class')this.className=String(v);}getAttribute(k){return this.attrs[k];}
 addEventListener(k,f){this.events[k]=f;}removeEventListener(){}dispatchEvent(ev){this.events[ev.type]?.(ev);}focus(){}scrollIntoView(){}
 matches(sel){const match=sel.match(/^\[([^=]+)="([^"]*)"\]$/);if(match)return this.attrs[match[1]]===match[2];if(sel.startsWith('.'))return this.className.split(/\s+/).includes(sel.slice(1));return this.tagName.toLowerCase()===sel.toLowerCase();}
 querySelectorAll(sel){let out=[];for(const c of this.children){if(c.matches(sel))out.push(c);out.push(...c.querySelectorAll(sel));}return out;}querySelector(sel){return this.querySelectorAll(sel)[0]||null;}
}
test('Actual codex mount: real search excludes archived card, map exposes only discovered module blocks',async()=>{
 reset();register();globalThis.document={createElement:t=>new StubNode(t),createElementNS:(_,t)=>new StubNode(t),addEventListener(){},removeEventListener(){},body:new StubNode('body')};
 const {mountCodex}=await import('../src/ui2/codex.js');const host=new StubNode('div');
 const mounted=await mountCodex(host,{data:codex,state:state()});try{
  assert.equal(mounted.status('cx_renn'),'hidden');assert.ok(mounted.status('cx_station')==='new'||mounted.status('cx_station')==='read');
  assert.equal(mounted.status('cx_sectors'),'hidden');
  start('cross.hub');choose('reg_questions');choose('topic_directions');choose('dir_map');end();
  mounted.refresh(state());mounted.select('cx_sectors');assert.equal(host.querySelectorAll('.cx-map__sec').length,1);
  start('mira.hub');choose('topic_sectors');end();mounted.refresh(state());mounted.select('cx_sectors');assert.equal(host.querySelectorAll('.cx-map__sec').length,4);
  assert.equal(mounted.status('cx_sec_ten'),'hidden');
  const search=host.querySelector('input');search.value='Джеймс Ренн';search.events.input();
  assert.equal(host.querySelector('[data-test="cxrow_cx_renn"]'),null);assert.equal(host.textContent.includes('TAU-SIGMA'),false);
 }finally{mounted.destroy();}
});

test('AQ04 actual reader: new fragments stay unread on refresh, explicit read consumes only that source',async()=>{
 reset();register();globalThis.document={createElement:t=>new StubNode(t),createElementNS:(_,t)=>new StubNode(t),addEventListener(){},removeEventListener(){},body:new StubNode('body')};
 const {mountCodex}=await import('../src/ui2/codex.js');const host=new StubNode('div');
 const mounted=await mountCodex(host,{data:codex,state:state()});
 try{
   mounted.select('cx_station');assert.equal(host.querySelectorAll('.cx-fragment').length,0);
   start('cross.hub');choose('reg_questions');choose('topic_station');end();
   mounted.refresh(state());assert.equal(host.querySelectorAll('.cx-fragment').length,1);assert.equal(!!State.knowledge.read.cxlearn_cross_station,false);
   const part=host.querySelector('.cx-fragment');assert.ok(part.className.includes('is-new'));await part.querySelector('button').events.click();
   assert.equal(State.knowledge.read.cxlearn_cross_station,true);assert.ok(!host.querySelector('.cx-fragment').className.includes('is-new'));
   start('cross.hub');choose('reg_questions');choose('topic_owners');end();mounted.refresh(state());
   assert.equal(host.querySelectorAll('.cx-fragment').length,2);assert.equal(!!State.knowledge.read.cxlearn_cross_owners,false);
   assert.ok(host.querySelectorAll('.cx-fragment')[1].className.includes('is-new'));
 }finally{mounted.destroy();}
});

function exploreDOM(t,small=false){
 const listeners=new Map();
 t.mock.method(StubNode.prototype,'focus',function(){document.activeElement=this;});
 const old=globalThis.document,media=globalThis.matchMedia;
 globalThis.matchMedia=()=>({matches:small});
 globalThis.document={createElement:t=>new StubNode(t),createElementNS:(_,t)=>new StubNode(t),
   addEventListener(k,fn){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(fn);},
   removeEventListener(k,fn){listeners.get(k)?.delete(fn);},body:new StubNode('body')};
 t.after(()=>{globalThis.document=old;globalThis.matchMedia=media;});
 return {host:new StubNode('div'),listeners};
}
test('ASTRA-04X: direct journal source, same-topic testimony, return, no hidden or unrelated reads',async t=>{
 reset();register();
 const {learnKnowledge}=await import('../src/core/knowledge.js');
 for(const id of ['cross_admin','vonom_medical'])learnKnowledge(State.knowledge,id);
 const {mountCodex}=await import('../src/ui2/codex.js');
 const {host,listeners}=exploreDOM(t,true);
 const before=status('cx_station');
 const ui=await mountCodex(host,{data:codex,state:state(),initial:'knowledge:cross_admin',fromJournal:true});
 try{
   assert.equal(status('cx_station'),before);
   assert.equal(host.querySelector('.cx').getAttribute('data-page'),'read');
   assert.equal(host.querySelectorAll('.cx-version').length,1);
   assert.equal(State.knowledge.read.cross_admin,true);
   assert.ok(!State.knowledge.read.vonom_medical);
   const source=host.querySelector('.cx-read__title').textContent;
   host.querySelector('.cx-read').scrollTop=133;
   host.querySelector('.cx-version').events.click();
   assert.notEqual(host.querySelector('.cx-read__title').textContent,source);
   ui.back();
   assert.equal(host.querySelector('.cx-read__title').textContent,source);
   assert.equal(host.querySelector('.cx-read').scrollTop,133);
   ui.select('knowledge:not_discovered');
   assert.equal(host.querySelector('.cx-read__title').textContent,source);
   ui.refresh(state());ui.refresh(state());
   assert.equal(listeners.get('keydown').size,1);
 }finally{ui.destroy();}
 assert.equal(listeners.get('keydown').size,0);
 assert.equal(host.children.length,0);
});
test('ASTRA-04X: mobile section → list → article → back, repeated arrow navigation, locked search',async t=>{
 reset();register();
 const {mountCodex}=await import('../src/ui2/codex.js');
 const {host,listeners}=exploreDOM(t,true);
 const data={...codex,entries:{...codex.entries,guarded:{section:codex.sections[0].id,access:9,
   title:'Public heading',discover:{always:true},tags:['unreleased-tag'],blocks:[{t:'p',text:'secret-line'}]}}};
 const ui=await mountCodex(host,{data,state:state()});
 const page=()=>host.querySelector('.cx').getAttribute('data-page');
 try{
   assert.equal(page(),'sections');
   host.querySelector('[data-test="cxsec_'+E.cx_station.section+'"]').events.click();
   assert.equal(page(),'list');
   const row=host.querySelector('[data-test="cxrow_cx_station"]');
   assert.ok(row);
   const [key]=listeners.get('keydown');
   const buttons=host.querySelectorAll('.cx-row');
   assert.ok(buttons.length>1);
   key({key:'ArrowDown',target:buttons[0],preventDefault(){}});
   assert.equal(document.activeElement,buttons[1]);
   host.querySelector('.cx-list').scrollTop=72;
   row.events.click();assert.equal(page(),'read');
   ui.back();assert.equal(page(),'list');assert.equal(host.querySelector('.cx-list').scrollTop,72);
   ui.back();assert.equal(page(),'sections');
   const search=host.querySelector('input');
   assert.equal(ui.status('guarded'),'locked');
   for(const q of ['secret-line','unreleased-tag']){
     search.value=q;search.events.input();
     assert.equal(host.querySelector('[data-test="cxrow_guarded"]'),null);
     assert.ok(!host.textContent.includes('secret-line'));
   }
   search.value='Public heading';search.events.input();search.events.keydown({key:'Enter',preventDefault(){}});
   assert.equal(page(),'list');
   host.querySelector('[data-test="cxrow_guarded"]').events.click();
   assert.ok(host.querySelector('.cx-lock'));assert.ok(!host.textContent.includes('secret-line'));
 }finally{ui.destroy();}
});
test('ASTRA-04X: real map projection, safe route, restricted/unknown rooms, touch and stale travel',{timeout:1500},async t=>{
 const {mountStationMap}=await import('../src/ui2/station-map.js');
 const {host}=exploreDOM(t,true);
 const rooms=['loc_main','loc_corridor','loc_medbay','loc_security_post'].map((id,i)=>({
   id,name:'room.'+id+'.name',module:'arrival',access:i===2?4:0,
   rect:{x:i===3?5000:i*12,z:0,w:10,d:10},objects:[{type:'door',tag:'door'+i}]
 }));
 const links=rooms.slice(1).map((r,i)=>({fromRoom:rooms[i].id,toRoom:r.id,from:'door'+i,to:'door'+(i+1),access:0,spawn:{x:0,z:0}}));
 const world={rooms,links},map={known:rooms.slice(0,3).map(r=>r.id),visited:rooms.slice(0,2).map(r=>r.id)};
 let calls=0,finish,source=world,begin;
 const started=new Promise(resolve=>{begin=resolve;});
 const ui=mountStationMap(host,{state:()=>({map,player:{location:'loc_main',access:1}}),worldOf:()=>source,
   canTravel:()=>true,onTravel:id=>{assert.equal(id,'loc_corridor');calls++;begin();return new Promise(resolve=>{finish=resolve;});}});
 await ui.open();
 const rows=()=>host.querySelectorAll('.r7-row');
 assert.equal(rows().length,3);
 assert.equal(host.querySelectorAll('.station-map__room').length,3);
 assert.ok(!host.querySelector('svg').getAttribute('viewBox').includes('5000'));
 assert.ok(Number(host.querySelector('svg').getAttribute('viewBox').split(' ')[2])<100);
 assert.equal(host.querySelectorAll('.station-map__link').length,2);
 assert.ok(!host.textContent.includes('loc_'));
 const body=host.querySelector('.station-map__body');
 host.querySelector('.station-map__tabs').children[1].onclick();
 rows()[2].onclick();
 assert.equal(body.getAttribute('data-page'),'room');
 assert.ok(!host.querySelector('.station-map__travel'));
 ui.back();assert.equal(body.getAttribute('data-page'),'rooms');
 const target=host.querySelectorAll('.station-map__room')[1];
 target.events.keydown({key:'Enter',preventDefault(){},stopPropagation(){}});
 assert.equal(target.getAttribute('aria-pressed'),'true');
 assert.equal(rows()[1].getAttribute('aria-current'),'true');
 assert.equal(host.querySelectorAll('.station-map__step').length,1);
 const travel=host.querySelector('.station-map__travel');
 const pending=travel.onclick();await travel.onclick();
 // The real map intentionally paints its loading cover before onTravel.
 // Keep the duplicate-click and stale completion guarantees, but await the
 // actual callback rather than assuming transfer starts in the click task.
 assert.equal(calls,0);assert.equal(travel.disabled,true);
 await started;assert.equal(calls,1);
 // During a confirmed travel the approved loading transition locks close.
 // Success closes; only subsequently reopening creates a new map generation.
 ui.close();assert.equal(ui.isOpen(),true);await ui.open();assert.equal(calls,1);
 finish(true);await pending;assert.equal(ui.isOpen(),false);assert.equal(rows().length,0);
 await ui.open();assert.equal(ui.isOpen(),true);ui.close();assert.equal(rows().length,0);
 let resolve;source=new Promise(r=>{resolve=r;});
 const old=ui.open();ui.close();resolve(world);await old;assert.equal(rows().length,0);
 map.known=[];map.visited=[];source=world;await ui.open();
 assert.ok(host.querySelector('.r7-empty'));assert.equal(rows().length,0);ui.close();
});

test('Inline relation projection excludes hidden/locked/draft/unrelated and self/duplicate IDs',async()=>{
 const {projectCodexNeighborhood}=await import('../src/ui2/codex-graph.js');
 const entry=(title,related=[],props={})=>({title,related,discover:{always:true},access:1,...props});
 const entries={a:entry('Known A',['b','hidden','locked','draft','unknown','a','b']),
  b:entry('Known B',['a','a','unrelated']), incoming:entry('Known incoming',['a']), unrelated:entry('Known unrelated'),
  hidden:entry('Hidden secret',['a'],{discover:{flag:'seenSecret'}}),
  locked:entry('Locked secret',['a'],{access:3}),
  draft:entry('Draft secret',['a'],{draft:true})};
 const base={level:1,flags:{},read:{b:true}},before=JSON.stringify(base);
 const linked=projectCodexNeighborhood(entries,base,'a');
 assert.deepEqual(linked.map(n=>n.id),['b','incoming']);
 assert.doesNotMatch(JSON.stringify(linked),/hidden|locked|draft|unknown|unrelated|secret/i);
 assert.equal(JSON.stringify(base),before);
 assert.deepEqual(projectCodexNeighborhood(entries,base,'locked'),[]);
 assert.deepEqual(projectCodexNeighborhood(entries,base,'unknown'),[]);
 const grown=projectCodexNeighborhood(entries,{...base,level:3,flags:{seenSecret:true}},'a');
 assert.deepEqual(grown.map(n=>n.id),['b','hidden','locked','incoming']);
});

test('Every disclosed inline neighbor is an actual direct relationship in existing Codex data',async()=>{
 const {projectCodexNeighborhood}=await import('../src/ui2/codex-graph.js');
 const all={level:5,found:Object.fromEntries(Object.keys(E).map(k=>[k,true]))};
 for(const [id,entry] of Object.entries(E)){
  const neighbors=projectCodexNeighborhood(E,all,id),ids=neighbors.map(x=>x.id);
  if(entry.draft){assert.deepEqual(ids,[]);continue;}
  assert.equal(new Set(ids).size,ids.length);
  for(const other of ids){
   assert.notEqual(other,id);assert.ok(!E[other].draft);
   assert.ok(entry.related?.includes(other)||E[other].related?.includes(id),id+'/'+other);
  }
  const expected=Object.keys(E).filter(other=>other!==id&&!E[other].draft&&
   (entry.related?.includes(other)||E[other].related?.includes(id))).sort();
  assert.deepEqual(ids.slice().sort(),expected);
 }
});

test('Actual Codex article: relationships grow inline, no extra mode/button, direct reader and back, stale access',async t=>{
 reset();register();
 const {mountCodex}=await import('../src/ui2/codex.js');
 const {projectCodexNeighborhood}=await import('../src/ui2/codex-graph.js');
 const {host}=exploreDOM(t,true);
 const data={...codex,entries:{...E,guarded:{section:E.cx_masklink.section,access:3,
   title:'Locked inline title',discover:{always:true},related:['cx_masklink'],blocks:[{t:'p',text:'secret inline text'}]},
   archived:{section:E.cx_masklink.section,access:1,draft:true,title:'Archived inline title',related:['cx_masklink'],discover:{always:true}}}};
 const ui=await mountCodex(host,{data,state:state(),initial:'cx_masklink'});
 const page=()=>host.querySelector('.cx').getAttribute('data-page');
 const rel=()=>host.querySelector('.cx-rel');
 try{
  const title=host.querySelector('.cx-read__title').textContent;
  assert.equal(page(),'read');
  assert.equal(host.querySelector('[data-test="cxgraph_reader"]'),null);
  assert.equal(host.querySelector('[data-test="cxgraph_open"]'),null);
  assert.equal(host.querySelector('[data-ui2="graph"]'),null);
  const beforeFlags=JSON.stringify(State.flags),beforeKnowledge=JSON.stringify(State.knowledge);
  const expected=projectCodexNeighborhood(data.entries,state(),'cx_masklink');
  const before=rel().querySelectorAll('.cx-rel__i').length;
  assert.equal(before,expected.length);
  assert.equal(rel().querySelector('[data-test="cxrelated_guarded"]'),null);
  assert.equal(rel().querySelector('[data-test="cxrelated_archived"]'),null);
  assert.equal(rel().querySelector('[data-test="cxrelated_cx_x34r"]'),null);
  assert.doesNotMatch(rel().textContent,/Locked inline title|Archived inline title|secret inline text/);
  assert.equal(JSON.stringify(State.flags),beforeFlags);
  assert.equal(JSON.stringify(State.knowledge),beforeKnowledge);
  host.querySelector('.cx-read').scrollTop=93;
  rel().querySelector('[data-test="cxrelated_cx_profile"]').events.click();
  assert.equal(page(),'read');
  assert.equal(host.querySelector('.cx-read__title').textContent,language[E.cx_profile.title]);
  ui.back();assert.equal(page(),'read');
  assert.equal(host.querySelector('.cx-read__title').textContent,title);
  assert.equal(host.querySelector('.cx-read').scrollTop,93);
  start('cross.hub');choose('reg_questions');choose('topic_ucu');end();
  ui.refresh(state());
  assert.ok(rel().querySelector('[data-test="cxrelated_cx_ucu"]'));
  assert.ok(rel().querySelectorAll('.cx-rel__i').length>before);
  assert.equal(page(),'read');
  rel().querySelector('[data-test="cxrelated_cx_ucu"]').events.click();
  assert.equal(host.querySelector('.cx-read__title').textContent,language[E.cx_ucu.title]);
  ui.back();assert.equal(host.querySelector('.cx-read__title').textContent,title);
  ui.refresh({...state(),level:3});
  const stale=rel().querySelector('[data-test="cxrelated_guarded"]');assert.ok(stale);
  ui.refresh(state());
  assert.equal(rel().querySelector('[data-test="cxrelated_guarded"]'),null);
  stale.events.click();assert.equal(host.querySelector('.cx-read__title').textContent,title);
 }finally{ui.destroy();}
});

test('fresh registration + actual two officers + public terminal do not disclose secret titles through current Codex UI or save',async t=>{
 reset();
 assert.equal(open().length,0,'full test inventory alone does not disclose dossiers');
 start('cross.hub');choose('reg_start');choose('verify_help');end();
 const permitted=['cx_cross','cx_masklink','cx_profile','cx_sec_main','cx_station'].sort();
 assert.deepEqual(open(),permitted);
 const knownBefore=structuredClone(State.knowledge);
 for(const [npc,topic] of [['arrival_officer_clark','access'],['arrival_officer_ramirez','baggage']]){
  start(npc+'.hub');choose(npc+'_'+topic);choose(npc+'_back');choose(npc+'_bye');
 }
 assert.deepEqual(open(),permitted);
 const {arrivalPublicTerminal,arrivalTerminalMode}=await import('../src/core/arrival-terminal.js');
 const flagsBefore=structuredClone(State.flags);
 assert.equal(arrivalTerminalMode(State.flags),'public');
 assert.deepEqual(arrivalPublicTerminal(State.flags,State.inv).map(p=>p.id),['navigation','schedule']);
 assert.deepEqual(State.flags,flagsBefore);assert.deepEqual(State.knowledge,knownBefore);
 const {mountCodex}=await import('../src/ui2/codex.js');
 const {host}=exploreDOM(t,true);
 const ui=await mountCodex(host,{data:codex,state:state(),initial:'cx_station'});
 const rejected=['cx_x34r','cx_sec_ten','cx_ceres','cx_fraktal','cx_drevnie','cx_ruki','cx_soltrans','cx_renn'];
 try{
  const title=host.querySelector('.cx-read__title').textContent;
  for(const id of rejected){
   assert.equal(ui.status(id),'hidden',id);
   assert.equal(codexSearchText(E[id],id,state(),x=>language[x]||x),'');
   assert.equal(host.querySelector('[data-test="cxrelated_'+id+'"]'),null);
   ui.select(id);assert.equal(host.querySelector('.cx-read__title').textContent,title);
   assert.equal(applyIntent('readCodex',{id}).ok,false);
  }
  for(const term of ['X-34R','Тень','Фрактал','Древние','Джеймс Ренн','SolTrans']){
   const search=host.querySelector('input');search.value=term;search.events.input();
   assert.equal(host.querySelectorAll('.cx-row').length,0,term);
  }
  const clear=host.querySelector('input');clear.value='';clear.events.input();
  host.querySelector('[data-test="cxsec_orgs"]').events.click();
  assert.equal(host.querySelectorAll('.cx-row').length,0);
  host.querySelector('[data-test="cxfilter_locked"]').events.click();
  assert.equal(host.querySelectorAll('.cx-row').length,0);
  host.querySelector('[data-test="cxfilter_all"]').events.click();
  ui.select('cx_masklink');
  assert.ok(host.querySelector('[data-test="cxrelated_cx_profile"]'));
  for(const id of rejected)assert.equal(host.querySelector('[data-test="cxrelated_'+id+'"]'),null);
  assert.equal(Save.apply(JSON.parse(Save.serialize())),true);ui.refresh(state());
  assert.deepEqual(open(),permitted);assert.deepEqual(State.knowledge,knownBefore);
  for(const id of rejected)assert.equal(ui.status(id),'hidden');
 }finally{ui.destroy();}
});

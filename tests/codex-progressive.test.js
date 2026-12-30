import test from 'node:test';
import assert from 'node:assert/strict';
import data from '../assets/data/codex.json' with {type:'json'};
import registry from '../assets/data/knowledge.json' with {type:'json'};
import dialogs from '../assets/data/dialogs.json' with {type:'json'};
import {codexStatus,codexVisibleFragments,codexSearchText,codexFragmentRead,codexStateFromGame} from '../src/core/codex-visibility.js';
import {t} from '../src/i18n.js';
globalThis.window={};
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {State,Game,Dialogue,Save,applyIntent,applyEffect}=await import('../src/core.js');
function reset(){mem.clear();Game.newGame(1,{intro:false});if(State.dialogue)Dialogue.end();}
function state(){return codexStateFromGame(State);}
function parts(id){return codexVisibleFragments(data.entries[id],state()).map(x=>x.id);}
function status(id){return codexStatus(data.entries[id],id,state());}
function start(id,loc='loc_main'){if(State.dialogue)Dialogue.end();State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function choose(id){const v=Dialogue._view(State.dialogue.id);const c=v.choices.find(x=>x.id===id);assert.ok(c,id+' at '+v.id);assert.ok(Dialogue.choose(c.index));}
function goToNode(next){
 const v=Dialogue._view(State.dialogue.id);const raw=dialogs[v.id];
 const c=raw.choices?.find(x=>x.next===next);
 assert.ok(c,next+' missing from '+v.id);choose(c.id);
}
test('AQ04: initial registered public article has no automatic fragments, hidden text cannot be read or searched',()=>{
 reset();State.flags.registered=true;
 assert.equal(status('cx_station'),'new');assert.deepEqual(parts('cx_station'),[]);
 assert.equal(status('cx_x34r'),'hidden');assert.equal(status('cx_history'),'hidden');
 assert.equal(applyIntent('readCodex',{id:'cx_station',fragment:'cxlearn_cross_place'}).ok,false);
 assert.equal(applyIntent('readCodex',{id:'cx_station'}).ok,true);assert.equal(status('cx_station'),'read');
 const before=codexSearchText(data.entries.cx_station,'cx_station',state(),k=>t(k)||k);
 assert.ok(!before.includes('32'));assert.equal(applyIntent('talk',{nodeId:'cross.registration.place'}).ok,false);
 // actual choice of station information, not a debug setFact.
 start('cross.hub');goToNode('cross.registration.hub');goToNode('cross.registration.station');Dialogue.end();
 assert.deepEqual(parts('cx_station'),['cxlearn_cross_station']);
 assert.equal(status('cx_station'),'new');assert.equal(!!State.knowledge.read.cxlearn_cross_station,false);
 const after=codexSearchText(data.entries.cx_station,'cx_station',state(),k=>t(k)||k);
 assert.ok(after.includes('ceres foundry'));assert.ok(!after.includes('32'));
 assert.equal(applyIntent('readCodex',{id:'cx_station',fragment:'cxlearn_cross_station'}).ok,true);
 assert.equal(status('cx_station'),'read');
 // a later real exposition adds a new unread source without reopening all old text.
 start('cross.hub');goToNode('cross.registration.hub');goToNode('cross.registration.owners');Dialogue.end();
 assert.deepEqual(parts('cx_station'),['cxlearn_cross_station','cxlearn_cross_owners']);assert.equal(status('cx_station'),'new');
 assert.equal(State.knowledge.read.cxlearn_cross_station,true);assert.equal(!!State.knowledge.read.cxlearn_cross_owners,false);
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(status('cx_station'),'new');
 assert.equal(applyIntent('readCodex',{id:'cx_station',fragment:'cxlearn_cross_owners'}).ok,true);assert.equal(status('cx_station'),'read');
});
test('AQ04: visitor dossier only base role until knowledge sources arrive, competing accounts remain independent',()=>{
 reset();State.flags['found:cx_luis_costa']=true;
 assert.deepEqual(parts('cx_luis_costa'),[]);const en=data.entries.cx_luis_costa;
 const search=()=>codexSearchText(en,'cx_luis_costa',state(),k=>t(k)||k);
 assert.ok(!search().includes('роша'));
 applyEffect({knowledgeFound:'sq12_claim'});assert.deepEqual(parts('cx_luis_costa'),['sq12_claim']);assert.ok(!search().includes('роша'));
 applyEffect({knowledgeFound:'sq12_case'});assert.deepEqual(parts('cx_luis_costa'),['sq12_claim','sq12_case']);
 assert.equal(applyIntent('readCodex',{id:'cx_luis_costa',fragment:'sq12_alias'}).ok,false);
 applyEffect({knowledgeFound:'sq12_alias'});assert.ok(search().includes('роша'));
 assert.equal(parts('cx_luis_costa').length,3);
 assert.equal(applyIntent('readCodex',{id:'cx_luis_costa',fragment:'sq12_case'}).ok,true);
 assert.equal(State.knowledge.read.sq12_case,true);assert.equal(!!State.knowledge.read.sq12_claim,false);
 assert.equal(codexFragmentRead('cx_luis_costa',en.fragments.find(x=>x.id==='sq12_case'),state()),true);
});
test('AQ04: all fragment refs exist and no archived entry is returned as a fragment source',()=>{
 let count=0;
 for(const [id,en] of Object.entries(data.entries)){
  const seen=new Set();
  for(const f of en.fragments||[]){assert.ok(!seen.has(f.id),id+'/'+f.id);seen.add(f.id);assert.ok(registry[f.knowledge],id+'/'+f.knowledge);count++;}
  if(en.draft)assert.deepEqual(codexVisibleFragments(en,{level:5,flags:{registered:true}}),[]);
 }
 assert.ok(count>=100);
});


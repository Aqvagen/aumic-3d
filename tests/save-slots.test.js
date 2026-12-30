import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/data.js';
globalThis.window={};
const { State, Game, Save, StationMap, Codex, applyIntent, setHostMode } = await import('../src/core.js');
import { mountSaveSlots } from '../src/ui2/save-slots.js';

const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const fresh=()=>{setHostMode('local');store.clear();Game.newGame(1,{intro:false});};
const slot=id=>Save.slots().find(s=>s.id===id);
function save(id,overwrite=false){return applyIntent('saveGame',{slot:id,silent:true,overwrite});}
function load(id){return applyIntent('loadGame',{slot:id,silent:true});}
test('AQ01: manual branches remain isolated and autosave/quick/new game cannot overwrite them',()=>{
 fresh();State.player.location='loc_medbay';State.player.pos={x:15,z:14};State.player.credits=111;
 State.flags.uni7_joined=true;State.flags.f_sq01_workers_removed=true;State.inv.medkit=3;State.quests.q_noa_daughter={status:'active',stage:0};State.knowledge={found:{cross_admin:true},order:['cross_admin'],read:{}};
 assert.equal(save('manual-1').ok,true);const a=store.get(CONFIG.saveKey+':slots:solo:manual-1');
 State.flags.uni7_joined=false;delete State.flags.f_sq01_workers_removed;State.flags.f_sq01_manager_removed=true;State.player.location='loc_main';State.player.credits=22;State.inv.medkit=1;State.knowledge={found:{},order:[],read:{}};
 assert.equal(save('manual-2').ok,true);
 const b=store.get(CONFIG.saveKey+':slots:solo:manual-2');
 for(let i=0;i<6;i++){State.player.credits=i;Save.auto();}
 assert.equal(Save.slots().filter(s=>s.kind==='auto'&&s.status==='ready').length,3);
 assert.equal(save('quick').ok,true);assert.equal(Save.info().id,'quick');
 Game.newGame(1,{intro:false});
 assert.equal(store.get(CONFIG.saveKey+':slots:solo:manual-1'),a);assert.equal(store.get(CONFIG.saveKey+':slots:solo:manual-2'),b);
 assert.equal(load('manual-1').ok,true);assert.equal(State.player.credits,111);assert.equal(State.player.location,'loc_medbay');assert.equal(State.inv.medkit,3);assert.equal(State.flags.uni7_joined,true);assert.equal(State.flags.f_sq01_workers_removed,true);assert.equal(State.knowledge.found.cross_admin,true);
 assert.equal(load('manual-2').ok,true);assert.equal(State.player.credits,22);assert.equal(State.player.location,'loc_main');assert.equal(State.flags.f_sq01_manager_removed,true);assert.equal(!!State.flags.f_sq01_workers_removed,false);assert.equal(!!State.knowledge.found.cross_admin,false);
});
test('AQ01: manual overwrite and deletion are explicit; corrupt slot does not block Continue',()=>{
 fresh();State.player.credits=14;assert.equal(save('manual-1').ok,true);
 State.player.credits=99;assert.equal(save('manual-1').ok,false);
 assert.equal(load('manual-1').ok,true);assert.equal(State.player.credits,14);
 State.player.credits=99;assert.equal(save('manual-1',true).ok,true);
 store.set(CONFIG.saveKey+':slots:solo:manual-2','{broken');
 assert.equal(slot('manual-2').status,'corrupt');
 assert.equal(load('manual-2').ok,false);assert.equal(State.player.credits,99);
 assert.equal(Save.info().id,'manual-1');
 assert.equal(applyIntent('deleteSave',{slot:'manual-1'}).ok,false);
 assert.equal(slot('manual-1').status,'ready');
 assert.equal(applyIntent('deleteSave',{slot:'manual-1',confirmed:true}).ok,true);
 assert.equal(slot('manual-1').status,'empty');
});
test('AQ01: legacy slot is preserved and directly loadable; no destructive migration',()=>{
 fresh();store.clear();
 State.player.credits=456;const legacy=Save.serialize();store.set(CONFIG.saveKey,legacy);
 assert.equal(slot('legacy').status,'ready');assert.equal(Save.info().id,'legacy');
 assert.equal(Game.continueGame(),true);assert.equal(State.player.credits,456);
 assert.equal(save('manual-1').ok,true);assert.equal(store.get(CONFIG.saveKey),legacy);
 assert.equal(Save.info().id,'manual-1');
});
test('AQ01: import target is explicit and quota failures do not change prior saves or current campaign',()=>{
 fresh();State.player.credits=77;assert.equal(save('manual-1').ok,true);
 const raw=store.get(CONFIG.saveKey+':slots:solo:manual-1');
 const src=JSON.parse(Save.serialize());src.player.credits=888;
 assert.equal(applyIntent('importSave',{text:JSON.stringify(src),slot:'manual-1'}).ok,false);
 assert.equal(State.player.credits,77);assert.equal(store.get(CONFIG.saveKey+':slots:solo:manual-1'),raw);
 const set=localStorage.setItem;try{localStorage.setItem=()=>{throw Error('quota')};
 assert.equal(applyIntent('importSave',{text:JSON.stringify(src),slot:'manual-2'}).ok,false);assert.equal(State.player.credits,77);
 assert.equal(save('manual-1',true).ok,false);assert.equal(store.get(CONFIG.saveKey+':slots:solo:manual-1'),raw);
 }finally{localStorage.setItem=set;}
 assert.equal(applyIntent('importSave',{text:JSON.stringify(src),slot:'manual-2'}).ok,true);assert.equal(State.player.credits,888);
 assert.equal(load('manual-1').ok,true);assert.equal(State.player.credits,77);
 assert.equal(load('manual-2').ok,true);assert.equal(State.player.credits,888);
});
test('AQ01: coop save storage is separate from solo and local to its scope',()=>{
 fresh();State.player.credits=50;assert.equal(save('manual-1').ok,true);
 setHostMode('net');try{
 assert.equal(slot('manual-1').status,'empty');State.player.credits=60;assert.equal(Save.save(true,'manual-1'),true);
 assert.equal(Save.load(true,'manual-1'),true);assert.equal(State.player.credits,60);
 }finally{setHostMode('local');}
 assert.equal(load('manual-1').ok,true);assert.equal(State.player.credits,50);
});
test('AQ01: actual slot overlay selects slot and asks before overwriting/deleting',async()=>{
 fresh();State.player.credits=24;assert.equal(save('manual-1').ok,true);State.player.credits=55;
 const oldDoc=globalThis.document;
 class Elem extends EventTarget{
  constructor(){super();this.children=[];this.dataset={};this.classes=new Set();this.classList={add:x=>this.classes.add(x),remove:x=>this.classes.delete(x),contains:x=>this.classes.has(x)};this._text='';}
  appendChild(n){this.children.push(n);return n;}
  set textContent(v){this._text=v;this.children=[];}
  get textContent(){return this._text;}
  setAttribute(k,v){this[k]=v;}
 }
 globalThis.document={createElement:()=>new Elem()};
 const all=(n,p)=>[...(p(n)?[n]:[]),...n.children.flatMap(c=>all(c,p))];const click=b=>b.dispatchEvent(new Event('click'));
 const tick=()=>new Promise(r=>setImmediate(r));
 try{
  let actionDone=null;
  const ui=mountSaveSlots(new Elem(),{list:()=>Save.slots(),perform(action,id,overwrite,text){return applyIntent(({save:'saveGame',delete:'deleteSave',load:'loadGame',import:'importSave'})[action],{slot:id,silent:true,overwrite,confirmed:overwrite,text});}});
  const row=id=>all(ui.root,x=>x.dataset?.slot===id)[0];
  const confirm=()=>all(ui.root,x=>x.className==='slots-confirm')[0];
  ui.open('save',{onSuccess:a=>actionDone=a});click(row('manual-1').children[1]);
  assert.equal(confirm().hidden,false);assert.equal(actionDone,null);
  click(confirm().children[1]);await tick();assert.equal(actionDone,'save');assert.equal(ui.isOpen(),false);
  State.player.credits=0;
  ui.open('load',{onSuccess:a=>actionDone=a});click(row('manual-1').children[1]);await tick();assert.equal(State.player.credits,55);assert.equal(actionDone,'load');
  ui.open('load');click(row('manual-1').children[2]);assert.equal(slot('manual-1').status,'ready');click(confirm().children[1]);await tick();assert.equal(slot('manual-1').status,'empty');assert.equal(ui.isOpen(),true);
 }finally{globalThis.document=oldDoc;}
});

test('AQ08 autosave hot path reads only ring slots after warmup, not every manual slot',async()=>{
 const {createSaveSlots}=await import('../src/core/save-slots.js');
 let count=0;const mem=new Map();const slots=createSaveSlots({get:k=>{count++;return mem.get(k)??null;},set:(k,v)=>{mem.set(k,v);return true;},del:k=>mem.delete(k)},'test',v=>v?.v===3);
 const d={v:3,player:{level:1}};
 assert.ok(slots.put(slots.autoTarget(),d));
 count=0;for(let i=0;i<5;i++)assert.ok(slots.put(slots.autoTarget(),d));
 assert.ok(count<=20,'synchronous reads '+count);
 assert.equal(slots.list().filter(s=>s.kind==='auto'&&s.status==='ready').length,3);
});


test('MAP-01A: real room entry and separate save slots preserve distinct discoveries',async()=>{
 const {loadWorld}=await import('../src/world/loader.js');await loadWorld({modules:['arrival','cocoon']});
 fresh();Codex.enterLocation('loc_main');
 assert.deepEqual(StationMap.sync().visited,['loc_main']);
 Codex.enterLocation('loc_arena');assert.deepEqual(StationMap.sync().visited,['loc_main']);
 State.flags.f_arrival_assignment_done=true;
 assert.ok(StationMap.sync().known.includes('loc_cocoon_hub'));
 assert.ok(!StationMap.sync().known.includes('loc_korda_service'));
 assert.ok(!StationMap.sync().known.includes('loc_ten_hub'));
 assert.equal(save('manual-1').ok,true);
 StationMap.grant('workers_sketch');
 Codex.enterLocation('loc_cargo_warehouse');
 assert.ok(StationMap.sync().visited.includes('loc_cargo_warehouse'));
 assert.equal(save('manual-2').ok,true);
 assert.equal(load('manual-1').ok,true);
 assert.ok(!StationMap.sync().known.includes('loc_cargo_warehouse'));
 assert.equal(load('manual-2').ok,true);
 assert.ok(StationMap.sync().known.includes('loc_cargo_warehouse'));
 assert.ok(StationMap.sync().visited.includes('loc_cargo_warehouse'));
 Game.newGame(1,{intro:false});assert.deepEqual(StationMap.sync().known,[]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const {loadModule}=await import('../src/world/loader.js'); await loadModule('arrival');
const {State,Game,Games,Items,Save,applyIntent}=await import('../src/core.js');
const fresh=()=>{store.clear();Game.newGame(1,{intro:false});};
test('crate: opening is read-only, select one, reopen and save/load remaining, take all without duplication',()=>{
 fresh();
 const before={stimulator:Items.count('stimulator'),medkit:Items.count('medkit')};
 assert.deepEqual(Games.propContents('main_crate'),[{id:'stimulator',count:1},{id:'medkit',count:1}]);
 assert.deepEqual(Games.propContents('main_crate'),[{id:'stimulator',count:1},{id:'medkit',count:1}]);
 assert.equal(Items.count('stimulator'),before.stimulator);
 assert.equal(Items.count('medkit'),before.medkit);
 assert.equal(Games.takeProp('main_crate','unknown'),false);
 assert.equal(Games.takeProp('main_crate','stimulator'),true);
 assert.equal(Items.count('stimulator'),before.stimulator+1);
 assert.equal(Items.count('medkit'),before.medkit);
 assert.equal(Games.propTaken('main_crate'),false);
 assert.equal(!!State.flags.f_arrival_main_crate_looted,false);
 assert.deepEqual(Games.propContents('main_crate'),[{id:'medkit',count:1}]);
 assert.equal(Games.takeProp('main_crate','stimulator'),false);
 assert.equal(applyIntent('saveGame',{slot:'manual-1',silent:true}).ok,true);
 assert.equal(Games.takeProp('main_crate'),true);
 assert.equal(applyIntent('loadGame',{slot:'manual-1',silent:true}).ok,true);
 assert.deepEqual(Games.propContents('main_crate'),[{id:'medkit',count:1}]);
 assert.equal(Items.count('medkit'),before.medkit);
 assert.equal(Games.takeProp('main_crate'),true);
 assert.equal(Items.count('medkit'),before.medkit+1);
 assert.equal(State.flags.f_arrival_main_crate_looted,true);
 assert.deepEqual(Games.propContents('main_crate'),[]);
 assert.equal(Games.takeProp('main_crate'),false);
 assert.equal(Items.count('medkit'),before.medkit+1);
});
test('locker: inspect, take all, empty; pre-existing once flag stays empty',()=>{
 fresh();const n=Items.count('medkit');
 assert.deepEqual(Games.propContents('main_med'),[{id:'medkit',count:1}]);
 assert.equal(Items.count('medkit'),n);
 assert.equal(Games.takeProp('main_med'),true);
 assert.equal(Items.count('medkit'),n+1);
 assert.equal(Games.propTaken('main_med'),true);
 assert.equal(Games.takeProp('main_med'),false);
 fresh();State.flags.f_arrival_main_med_looted=true;
 assert.deepEqual(Games.propContents('main_med'),[]);
 assert.equal(Games.takeProp('main_med'),false);
 assert.equal(Games.takeProp('not_an_object'),false);
});

test('medbay locker uses the authored medkit event through real loot window state, once across save/load',()=>{
 fresh();const n=Items.count('medkit');
 State.player.location='loc_medbay';
 assert.deepEqual(Games.propContents('med_locker'),[{id:'medkit',count:1}]);
 assert.deepEqual(Games.propContents('med_locker'),[{id:'medkit',count:1}]);
 assert.equal(Items.count('medkit'),n,'inspection does not take or emit item');
 assert.equal(Games.takeProp('med_locker','unknown'),false);
 assert.equal(Games.takeProp('med_locker','medkit'),true);
 assert.equal(Items.count('medkit'),n+1);
 assert.equal(Games.propTaken('med_locker'),true);
 assert.equal(Games.takeProp('med_locker'),false);
 assert.equal(applyIntent('saveGame',{slot:'manual-1',silent:true}).ok,true);
 Game.newGame(1,{intro:false});
 assert.equal(applyIntent('loadGame',{slot:'manual-1',silent:true}).ok,true);
 assert.deepEqual(Games.propContents('med_locker'),[]);
 assert.equal(Items.count('medkit'),n+1);
 assert.equal(Games.takeProp('med_locker'),false);
 assert.deepEqual(Games.propContents('main_med'),[{id:'medkit',count:1}]);
});
test('actual loot overlay: close without taking, selected item click and take all',async t=>{
 fresh();const before=Items.count('medkit');
 const {mountLoot}=await import('../src/ui2/loot.js');
 class Elem extends EventTarget{
  constructor(){super();this.children=[];this.hidden=false;this.disabled=false;this.className='';}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  setAttribute(k,v){this[k]=v;}
  focus(){document.activeElement=this;}
 }
 const old=globalThis.document;globalThis.document=new EventTarget();globalThis.document.createElement=()=>new Elem();
 const registrations=[];const add=document.addEventListener.bind(document);
 document.addEventListener=(type,fn,options)=>{registrations.push({type,options});return add(type,fn,options);};
 try{
  const host=new Elem(),changes=[],ui=mountLoot(host,{onOpenChange:()=>changes.push(ui.isOpen())});
  const find=(node,cls)=>node.className===cls?node:node.children.map(c=>find(c,cls)).find(Boolean);
  const click=el=>el.dispatchEvent(new Event('click'));
  const open=()=>ui.open('Crate',()=>Games.propContents('main_crate'),id=>Games.takeProp('main_crate',id));
  open();assert.equal(ui.isOpen(),true);assert.equal(Items.count('medkit'),before);
  click(find(host,'loot-close'));assert.equal(ui.isOpen(),false);assert.equal(Items.count('medkit'),before);
  open();
  const stimBefore=Items.count('stimulator'),original=find(host,'loot-item');
  original.focus();click(original);assert.equal(Games.propContents('main_crate').length,1);
  // Rapid repeat on a removed row cannot grant another copy.
  click(original);click(original);
  assert.equal(Items.count('stimulator'),stimBefore+1);
  assert.deepEqual(Games.propContents('main_crate'),[{id:'medkit',count:1}]);
  assert.equal(Items.count('medkit'),before);
  const all=find(host,'loot-all');click(all);click(all);assert.equal(Items.count('medkit'),before+1);
  assert.equal(ui.isOpen(),false);assert.equal(changes.at(-1),false);
  assert.equal(Games.propContents('main_crate').length,0);
  // A fully exhausted container remains empty even after save/load.
  assert.equal(applyIntent('saveGame',{slot:'manual-1',silent:true}).ok,true);
  assert.equal(applyIntent('loadGame',{slot:'manual-1',silent:true}).ok,true);
  assert.deepEqual(Games.propContents('main_crate'),[]);
  assert.equal(Items.count('medkit'),before+1);
  assert.equal(Items.count('stimulator'),stimBefore+1);
  open();assert.equal(find(host,'loot-all').disabled,true);assert.ok(find(host,'loot-empty'));
  ui.close();
  const key=(repeat=false)=>{
   const event=new Event('keydown',{cancelable:true,bubbles:true});
   const stop=event.stopPropagation.bind(event);event.stoppedForWorld=false;
   event.stopPropagation=()=>{event.stoppedForWorld=true;stop();};
   Object.assign(event,{key:' ',code:'Space',repeat});document.dispatchEvent(event);return event;
  };
  assert.ok(registrations.some(r=>r.type==='keydown'&&r.options===true),'Space must intercept at document capture, before focused buttons and world');
  fresh();open();
  assert.equal(document.activeElement,find(host,'loot-close'));
  assert.equal(find(host,'loot-all')['aria-keyshortcuts'],'Space');
  const held=key(true);assert.equal(held.defaultPrevented,true);assert.equal(held.stoppedForWorld,true);
  assert.equal(ui.isOpen(),true);assert.equal(Items.count('medkit'),before);
  const pressed=key();assert.equal(pressed.defaultPrevented,true);assert.equal(pressed.stoppedForWorld,true);assert.equal(ui.isOpen(),false);
  assert.equal(Items.count('medkit'),before+1);
  assert.equal(Games.propContents('main_crate').length,0);
  assert.equal(key().defaultPrevented,false);
  assert.equal(Items.count('medkit'),before+1);
  fresh();ui.open('Crate',()=>Games.propContents('main_crate'),()=>false);
  assert.equal(key().defaultPrevented,true);assert.equal(ui.isOpen(),true);
  assert.equal(Items.count('medkit'),before);
  assert.equal(find(host,'loot-hint').textContent,(await import('../src/i18n.js')).t('loot.unavailable'));
  ui.close();
  await t.test('two guard bodies: cancel, select, take all and restore with independent remainders',async()=>{
   const {rememberCorpse,corpseContents,takeCorpseLoot}=await import('../src/core/corpse-loot.js');
   const {ITEMS}=await import('../src/data.js');
   fresh();
   const room=State.player.location,guards=['arrival_reinforcement_1','arrival_reinforcement_2'];
   const progress=()=>({xp:State.player.xp,credits:State.player.credits,quests:structuredClone(State.quests)});
   const initial=progress(),vests=Items.count('cf_vest');
   for(const [x,id] of guards.entries()){
    rememberCorpse(State.world,room,{id,x,z:2,type:'guard',kind:'enemy',dead:true,drop:'cf_vest'},ITEMS);
   }
   const rows=id=>corpseContents(State.world,room,id,ITEMS);
   const inspect=id=>ui.open(id,()=>rows(id),item=>{
    const chosen=takeCorpseLoot(State.world,room,id,item,ITEMS);
    for(const row of chosen)Items.add(row.id,row.count);
    return chosen.length>0;
   });
   const restore=()=>{const data=Save.serialize();fresh();assert.equal(Save.apply(JSON.parse(data)),true);};
   inspect(guards[0]);click(find(host,'loot-close'));
   assert.equal(Items.count('cf_vest'),vests);
   assert.deepEqual(guards.map(id=>rows(id).length),[1,1]);
   inspect(guards[0]);const row=find(host,'loot-item');click(row);click(row);ui.close();
   restore();
   assert.equal(Items.count('cf_vest'),vests+1);
   assert.deepEqual(guards.map(id=>rows(id).length),[0,1]);
   inspect(guards[1]);click(all);click(all);
   assert.equal(ui.isOpen(),false);
   restore();
   for(const id of guards){inspect(id);assert.equal(all.disabled,true);click(all);ui.close();}
   assert.deepEqual(guards.map(rows),[[],[]]);
   assert.equal(Items.count('cf_vest'),vests+2);
   assert.deepEqual(progress(),initial);
  });
 }finally{globalThis.document=old;}
});

test('real propLoot stack: open no-take, take one, save/load remaining, take all without duplication',()=>{
  fresh();
  const tag='main_med';
  const before=Items.count('medkit');
  State.world.propLoot={...(State.world.propLoot||{}),[tag]:['medkit','medkit']};
  assert.deepEqual(Games.propContents(tag),[{id:'medkit',count:2}]);
  assert.equal(Items.count('medkit'),before);
  assert.equal(!!State.flags.f_arrival_main_med_looted,false);

  assert.equal(Games.takeProp(tag,'medkit'),true);
  assert.equal(Items.count('medkit'),before+1);
  assert.deepEqual(Games.propContents(tag),[{id:'medkit',count:1}]);
  assert.equal(Games.propTaken(tag),false);
  assert.equal(!!State.flags.f_arrival_main_med_looted,false);

  assert.equal(applyIntent('saveGame',{slot:'manual-1',silent:true}).ok,true);
  assert.equal(Games.takeProp(tag),true);
  assert.equal(Items.count('medkit'),before+2);
  assert.equal(applyIntent('loadGame',{slot:'manual-1',silent:true}).ok,true);

  assert.deepEqual(Games.propContents(tag),[{id:'medkit',count:1}]);
  assert.equal(Items.count('medkit'),before+1);
  assert.equal(!!State.flags.f_arrival_main_med_looted,false);

  assert.equal(Games.takeProp(tag),true);
  assert.equal(Items.count('medkit'),before+2);
  assert.deepEqual(Games.propContents(tag),[]);
  assert.equal(Games.propTaken(tag),true);
  assert.equal(State.flags.f_arrival_main_med_looted,true);
  assert.equal(Games.takeProp(tag),false);
  assert.equal(Items.count('medkit'),before+2);
});

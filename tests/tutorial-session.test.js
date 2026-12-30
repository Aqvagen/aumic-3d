import test from 'node:test';
import assert from 'node:assert/strict';
import {createTutorialSession,panelLesson,combatLesson,dialogueLesson} from '../src/core/tutorial-session.js';
import {mountTutorial} from '../src/ui2/tutorial.js';

function memory(){
  const data=new Map();
  return {getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};
}
test('old profiles stay quiet, first-use history survives load separately, skipped rules stay accessible',()=>{
  const storage=memory();
  const s=createTutorialSession(storage);
  s.start();
  assert.equal(s.visit('inv','inventory'),null);
  s.start({fresh:true});
  assert.equal(s.visit('world','movement'),'movement');
  s.skip();
  assert.equal(s.visit('world','movement'),null);
  assert.equal(s.visit('locker','storage'),'storage');
  assert.equal(s.visit('locker','storage',9),null);
  s.setEnabled(false);
  assert.equal(s.visit('inv','inventory'),null);
  const load=createTutorialSession(storage);
  load.start();
  assert.equal(load.enabled,false);
  assert.deepEqual(load.library().map(x=>[x.id,x.status]),[['storage','shown'],['movement','dismissed'],['inventory','available']]);
  load.setEnabled(true);
  assert.equal(load.visit('world','movement'),null);
  assert.equal(load.visit('inv','inventory'),'inventory');
  load.start({demo:true});
  assert.equal(load.visit('fight','combat_ap'),null);
  assert.equal(load.library().some(x=>x.id==='combat_ap'),false);
});

test('demo toggles cannot activate, enroll, alter or leak topics into the campaign profile',()=>{
  const storage=memory(),key='aumic.tutorials.v1';
  const s=createTutorialSession(storage);
  s.start({demo:true});
  s.setEnabled(true);
  assert.equal(s.active,false);
  assert.equal(s.visit('world','movement'),null);
  s.complete('inventory');
  assert.equal(storage.getItem(key),undefined);
  s.start();
  assert.equal(s.active,false);
  s.setEnabled(true); // explicit opt-in on a legacy ordinary save
  assert.equal(s.visit('world','movement'),'movement');
  s.skip();
  s.setEnabled(false);
  const previous=storage.getItem(key);
  s.start({demo:true,fresh:true});
  s.setEnabled(true);
  s.setEnabled(false);
  s.complete('inventory');
  assert.equal(s.visit('fight','combat_ap'),null);
  assert.equal(storage.getItem(key),previous);
  assert.equal(s.enabled,false);
  s.start();
  assert.equal(s.active,true);
  assert.equal(s.enabled,false);
  assert.equal(s.known('movement'),true);
  assert.equal(s.library().some(x=>x.id==='inventory'||x.id==='combat_ap'),false);
  s.start({suspended:true});
  assert.equal(s.active,false);
  s.setEnabled(true); // ordinary intro-less test/restore can explicitly opt in
  assert.equal(s.visit('inv','inventory'),'inventory');
});

test('one rule per visible surface, no spectator checks or enemy turn, no stale queue',()=>{
  const s=createTutorialSession({getItem(){throw Error();},setItem(){throw Error();}});
  s.start({fresh:true});
  assert.equal(s.visit('world','movement'),'movement');
  assert.equal(s.visit('map',panelLesson('map')),'station_map');
  assert.equal(s.visit('empty',null),null);
  assert.equal(s.visit('world','movement'),null);
  assert.equal(panelLesson('inv','grow'),'growth');
  assert.equal(panelLesson('inv','drone'),'drones');
  assert.equal(panelLesson('inv','classes'),'class_choice');
  assert.equal(panelLesson('loot'),'loot');
  assert.equal(panelLesson('merchant'),'trade');
  assert.equal(dialogueLesson({view:true},[{check:{}}]),null);
  assert.equal(dialogueLesson({id:'npc'},[{check:{}}]),'skill_check');
  assert.equal(combatLesson({canAct:false},{cell:'move'}),null);
  assert.equal(combatLesson({canAct:true,idle:true}),null);
  const view={canAct:true};
  assert.equal(combatLesson(view),'combat_ap');
  assert.equal(combatLesson(view,{cell:'move'}),'combat_move');
  assert.equal(combatLesson(view,{cell:'cover'}),'combat_cover');
  assert.equal(combatLesson(view,{forecast:'hit'}),'combat_hit');
  assert.equal(combatLesson(view,{ending:true}),'combat_wait_end');
});

class NodeStub extends EventTarget{
  dataset={};children=[];
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(){this.children=[];}
  get lastChild(){return this.children.at(-1);}
  setAttribute(){}
  focus(){}
}
test('real act entry and Cross branch, MaskLink, kiosk, manual completion and help after restore',async()=>{
  const storage=globalThis.localStorage=memory();
  globalThis.window=Object.assign(new EventTarget(),{localStorage:storage});
  const {Game,State,Dialogue,Bus,Facts}=await import('../src/core.js');
  globalThis.document={createElement:()=>new NodeStub()};
  const host=new NodeStub();
  const tutor=mountTutorial(host,()=>false),card=host.lastChild;
  const ui={};
  Bus.on('dialogue',v=>{ui.dialogue=v;tutor.visibleChoices(v.choices);});
  Bus.on('dialogue:end',({id})=>{ui.dialogue=null;tutor.dialogueEnd(id);});
  Game.newGame(1,{intro:false});
  tutor.start(State,{fresh:true});
  const ctx={player:{root:{position:{x:0,z:0}}}};
  function check(expected){
    tutor.tick(.1,State,ctx,ui);
    assert.equal(card.hidden?null:card.dataset.lesson,expected);
  }
  check(null);
  Dialogue.start('act1.intro');check(null);
  Dialogue.advance();Dialogue.end();check('movement');
  ctx.speed=1;ctx.player.root.position.x+=.6;check('camera');
  tutor.complete('camera');check(null);
  ctx.nearest='cross';check('interact');
  Facts.set('f_arrival_queue_first_done',true);Facts.set('f_arrival_queue_done',true);
  assert.equal(Dialogue.start('cross.hub'),true);check('dialogue');
  assert.equal(Dialogue.choose('reg_start'),true);tutor.choice();check('registration');
  assert.equal(Dialogue.choose('verify_help'),true);tutor.choice({registration:true});check(null);
  Dialogue.advance();Dialogue.end();check('masklink');
  ui.panel='term';ui.unavailable=true;check(null);
  ui.unavailable=false;check('terminal');tutor.terminalSelection('schedule');
  ui.panel='inv';ui.tab='gear';check('inventory');
  tutor.selected('inv','inventory','equipment');check('equipment');
  card.children[2].onclick();check(null);
  tutor.start(State,{restore:true});
  ui.panel=null;check('journal');
  const help=new NodeStub();
  tutor.help(help,()=>{});
  const labels=help.children.slice(3).map(row=>row.children[0].textContent);
  assert.ok(labels.includes('MaskLink'));
  assert.ok(labels.includes('Экипировка'));
  assert.ok(!labels.includes('Торговля'));
  assert.ok(!Object.keys(State.flags).some(key=>key.includes('tutorial')));
  const beforeDemo=storage.getItem('aumic.tutorials.v1');
  tutor.start(State,{demo:true});
  const demoHelp=new NodeStub();
  tutor.help(demoHelp,()=>{});
  demoHelp.children[1].onclick();
  ui.panel='merchant';
  check(null);
  assert.equal(tutor.active,false);
  assert.equal(storage.getItem('aumic.tutorials.v1'),beforeDemo);
  tutor.start(State,{restore:true});
  assert.equal(tutor.active,true);
  check('trade');
});

import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};const mem=new Map();
globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {State,Game,Dialogue,Bus,Save}=await import('../src/core.js');
const old={document:globalThis.document,matchMedia:globalThis.matchMedia,addEventListener:globalThis.addEventListener,removeEventListener:globalThis.removeEventListener};
class Node{
 constructor(){this.children=[];this.style={setProperty(){}};this.dataset={};this._text='';this.events={};this.className='';this.attrs={};this.classList={add:k=>{if(!this.classList.contains(k))this.className+=' '+k;},remove:k=>{this.className=this.className.split(/\s+/).filter(x=>x!==k).join(' ');},contains:k=>this.className.split(/\s+/).includes(k),toggle:(k,on)=>on?this.classList.add(k):this.classList.remove(k)};}
 appendChild(n){this.children.push(n);return n;}set textContent(v){this._text=v;this.children=[];}get textContent(){return this._text;}
 setAttribute(k,v){this.attrs[k]=v;}addEventListener(k,fn){this.events[k]=fn;}focus(){}
 querySelectorAll(sel){const cls=sel.slice(1);return this.children.flatMap(c=>[...(c.classList.contains(cls)?[c]:[]),...c.querySelectorAll(sel)]);}
}
Object.assign(globalThis,{document:{createElement:()=>new Node()},matchMedia:()=>({matches:false}),addEventListener(){},removeEventListener(){}});
const {mountDialogue}=await import('../src/ui2/dialogue.js');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
function reset(){if(State.dialogue)Dialogue.end();mem.clear();Game.newGame(1,{intro:false});}
function start(id,loc='loc_main'){State.player.location=loc;assert.equal(Dialogue.start(id),true,id);}
function choose(id){const c=Dialogue._view(State.dialogue.id).choices.find(x=>x.id===id);assert.ok(c,id);assert.equal(Dialogue.choose(c.index),true);}
function openUI(){
 let locked=false,dice=0;const choices=[],host=new Node(),ui=mountDialogue(host,{locked:()=>locked,setLocked:v=>{locked=v;},onCommittedChoice:c=>choices.push(c)});
 const off=[Bus.on('dialogue',v=>ui.open(v)),Bus.on('dialogue:end',()=>ui.close()),Bus.on('dice',()=>dice++)];
 ui.open(Dialogue._view(State.dialogue.id));
 return {ui,host,choices,dice:()=>dice,locked:()=>locked,close(){ui.close();off.forEach(f=>f());}};
}
for(const success of [true,false])test('AQ08 actual UI starts Cross roll with '+(success?'keyboard success':'mouse failure')+' once, even while typing',async()=>{
 reset();start('cross.hub');choose('reg_start');
 const u=openUI(),rnd=Math.random;
 try{
  assert.equal(u.ui.typing,true);
  if(success){
    // An intent rejected by the rules must unlock the same visible node.
    const hp=State.player.hp;State.player.hp=0;u.ui.activateSlot(0);
    assert.equal(u.locked(),false);assert.equal(u.dice(),0);assert.equal(u.choices.length,0);State.player.hp=hp;
    Math.random=()=>.999;
    u.ui.activateSlot(0);
  }else{
    Math.random=()=>0;
    const b=u.host.querySelectorAll('.choice').find(x=>x.dataset.i==='0');assert.ok(b);b.events.click();
  }
  assert.equal(u.locked(),true);assert.equal(u.dice(),1);
  u.ui.activateSlot(0);assert.equal(u.dice(),1);assert.deepEqual(u.choices,[{check:true,registration:true}]);
  await wait(730);
  assert.equal(State.dialogue.id,success?'cross.registration.setup_self':'cross.registration.setup_helped');
  assert.equal(u.locked(),false);assert.equal(State.flags.registered,true);
 }finally{Math.random=rnd;u.close();}
});
test('AQ08 story check via real UI records one outcome, enters branch, unlocks and persists',async()=>{
 reset();State.quests.q_sq11_side_effects={status:'active',stage:0};State.flags.f_sq11_started=true;State.flags.f_sq11_emil_met=true;
 start('emil_sato.hub','loc_main');choose('emil_implant');choose('emil_contact');choose('emil_more');
 const u=openUI(),rnd=Math.random;
 try{
  Math.random=()=>0;
  const choices=Dialogue._view(State.dialogue.id).choices;
  const idx=choices.find(c=>c.id==='emil_pressure').index;
  const slot=u.host.querySelectorAll('.choice').findIndex(c=>c.dataset.i===String(idx));assert.ok(slot>=0);
  u.ui.activateSlot(slot);assert.equal(u.locked(),true);assert.equal(u.dice(),1);
  u.ui.activateSlot(slot);assert.equal(u.dice(),1);
  await wait(730);
  assert.equal(State.dialogue.id,'emil_sato.lev');assert.equal(u.locked(),false);assert.equal(State.flags.f_sq11_route_lev,true);
  assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.ok(Object.values(State.storyChecks).some(r=>r.outcome==='failure'&&r.branch.status==='completed'));
 }finally{Math.random=rnd;u.close();}
});
test('AQ08 legacy timer cannot enter an old response after closing and starting a different conversation',async()=>{
 reset();start('cross.hub');choose('reg_start');
 const u=openUI(),rnd=Math.random;
 try{Math.random=()=>.999;u.ui.activateSlot(0);assert.equal(u.dice(),1);Dialogue.end();start('mira.hub');await wait(730);assert.equal(State.dialogue.id,'mira.hub');assert.equal(!!State.flags.registered,false);}
 finally{Math.random=rnd;u.close();Object.assign(globalThis,old);}
});


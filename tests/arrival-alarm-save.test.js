import test from 'node:test';
import assert from 'node:assert/strict';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
import {planArrivalSecurity} from '../src/core/arrival-security.js';
import {t} from '../src/i18n.js';
const memory=new Map();
globalThis.window={};globalThis.location={href:'http://localhost/',search:''};
globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
const {State,Game,Save,applyIntent}=await import('../src/core.js');
const {mountPause}=await import('../src/ui2/pause.js');
const room=arrival.rooms.find(r=>r.id==='loc_main');
const fresh=()=>{memory.clear();Game.newGame(1,{intro:false});};
const alarm=stage=>{State.player.location='loc_main';State.flags.f_arrival_security_alert=true;State.flags.f_arrival_security_resolved=false;State.world.arrivalSecurity={...planArrivalSecurity(room,'cross'),stage,openingDamage:{cross_hostile:3},dead:[],deadNpcs:[]};};
const slots=()=>[...memory];
const save=(slot,overwrite=false)=>applyIntent('saveGame',{slot,silent:true,overwrite});
test('unresolved ordinary Arrival staging and combat reject writes, so previous safe slot survives defeat/return',()=>{
 fresh();State.player.credits=123;
 assert.equal(save('manual-1').ok,true);assert.equal(Save.info().id,'manual-1');
 const before=slots();
 for(const stage of ['evacuating','deploying','combat']){
  alarm(stage);State.player.credits=7;
  assert.equal(Save.arrivalSaveBlocked(),true);
  assert.equal(save('manual-2').ok,false);assert.equal(save('manual-1',true).ok,false);
  assert.equal(Save.save(true,'quick'),false);Save.auto();
  assert.deepEqual(slots(),before);assert.equal(Save.info().id,'manual-1');
 }
 assert.equal(Save.load(true),true);assert.equal(State.player.credits,123);assert.equal(Save.arrivalSaveBlocked(),false);
 assert.equal(!!State.flags.f_arrival_security_alert,false);
 assert.equal(save('manual-2').ok,true);
});
test('resolved Arrival can save persistent consequences again; unrelated location is not affected',()=>{
 fresh();alarm('combat');assert.equal(Save.arrivalSaveBlocked(),true);
 State.flags.f_arrival_security_resolved=true;State.world.arrivalSecurity.deadNpcs=['cross'];
 assert.equal(Save.arrivalSaveBlocked(),false);assert.equal(save('manual-1').ok,true);
 assert.equal(Save.load(true,'manual-1'),true);assert.deepEqual(State.world.arrivalSecurity.deadNpcs,['cross']);
 alarm('combat');State.player.location='loc_medbay';assert.equal(Save.arrivalSaveBlocked(),false);assert.equal(save('manual-2').ok,true);
});
class E extends EventTarget{
 constructor(tag){super();this.tag=tag;this.children=[];this.tabIndex=0;const names=new Set();this.classList={add:k=>names.add(k),remove:k=>names.delete(k),contains:k=>names.has(k)};}
 set textContent(v){this.text=v;this.children=[];}get textContent(){return (this.text||'')+this.children.map(c=>c.textContent).join('');}
 setAttribute(k,v){this[k]=v;}appendChild(n){n.parentNode=this;this.children.push(n);return n;}
 all(){return [this,...this.children.flatMap(c=>c.all())];}find(id){return this.all().find(n=>n.id===id);}
 closest(sel){if(sel.split(/,\s*/).some(s=>s==='#'+this.id||(s==='[hidden]'&&this.hidden)||(s==='[inert]'&&this.inert)))return this;return this.parentNode?.closest(sel);}
 querySelectorAll(sel){return this.all().filter(n=>sel.includes(n.tag+':enabled')&&!n.disabled);}querySelector(sel){return this.querySelectorAll(sel)[0];}
 focus(){if(!this.disabled&&!this.closest('[hidden],[inert]'))document.activeElement=this;}
 click(){if(!this.disabled&&!this.closest('[hidden],[inert]')){this.focus();this.dispatchEvent(new Event('click'));}}
}
test('actual pause shows why Arrival save unavailable, keeps Load active, restores save control after resolution',()=>{
 fresh();assert.equal(save('manual-1').ok,true);
 const body=new E('body');globalThis.document={body,activeElement:body,createElement:tag=>new E(tag)};
 const calls=[];const panel=mountPause(body,{onSaveSlots:m=>calls.push(m)});panel.open();
 const button=panel.root.find('pauseSave'),load=panel.root.find('pauseLoad'),info=panel.root.find('pauseInfo');
 assert.equal(button.disabled,false);assert.equal(load.disabled,false);
 alarm('combat');panel.refresh();assert.equal(button.disabled,true);assert.equal(load.disabled,false);
 assert.equal(button.title,t('pause.arrival_save_blocked'));assert(info.textContent.includes(t('pause.arrival_save_blocked')));button.click();load.click();assert.deepEqual(calls,['load']);
 State.flags.f_arrival_security_resolved=true;panel.refresh();assert.equal(button.disabled,false);assert.equal(button.title,'');assert(!info.textContent.includes(t('pause.arrival_save_blocked')));button.click();assert.deepEqual(calls,['load','save']);
 panel.close();
});

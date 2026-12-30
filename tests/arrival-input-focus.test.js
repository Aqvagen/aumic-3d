import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {CONFIG} from '../src/data.js';
import {creationHtml,mountAttributeCreation} from '../src/ui2/attribute-creation.js';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8').replaceAll('\r\n','\n');
const css=read('../src/ui2/panels.css'), engine=read('../src/engine.js');
const base=CONFIG.player.attrs,budget=CONFIG.player.startAttributePoints,max=CONFIG.player.startAttributeMax;
function dom(){
 const doc={activeElement:null};let children=[],listeners={},content;
 const button=(key,value,disabled=false)=>({key,value,disabled,isConnected:true,dataset:{acPlus:value,acMinus:value},focus(){if(!this.disabled)doc.activeElement=this;},addEventListener(name,f){this[name]=f;}});
 const selector=s=>children.filter(b=>s==='button:not(:disabled)'?!b.disabled:s.startsWith('['+b.key)&&(s===`[${b.key}]`||s===`[${b.key}="${b.value}"]`));
 const root={hidden:true,classList:{add(){},remove(){}},setAttribute(){},addEventListener(k,v){listeners[k]=v;},querySelector(s){return s==='.ac-content'?content:selector(s)[0];},querySelectorAll:selector,set innerHTML(html){children=Array.from(html.matchAll(/<button[^>]*\b(data-ac-[a-z]+)(?:="([^"]+)")?([^>]*)>/g),m=>button(m[1],m[2],/\bdisabled\b/.test(m[3])));content={scrollTop:0};doc.activeElement=null;}};
 doc.createElement=()=>root;globalThis.document=doc;
 const trigger=button('trigger');trigger.focus();
 function key(key,extra={}){const event={key,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};listeners.keydown(event);return event;}
 return {doc,root,trigger,key,host:{appendChild(){}}};
}
test('creation footer is a nonshrinking sibling of scroll area at compact 960x640 and wide 1152x768 (source layout contract)',()=>{
 const html=creationHtml({...base,body:4},base,budget,max,{});
 assert.match(html,/<\/small><\/div><div class="ac-actions">/);
 assert.match(css,/\.ac-window\{width:min\(760px,95vw\);max-height:90vh\}/);
 assert.match(css,/\.ac-content\{[^}]*overflow-y:auto;min-height:0;flex:1 1 auto/);
 assert.match(css,/\.ac-actions\{[^}]*flex:none/);
 // Existing .win supplies the responsive column container; action footer never participates in the scroll area.
 assert.match(css,/\.win\{[^}]*display:flex;flex-direction:column/);
});
test('creation rerender keeps scroll and enabled native focus; cancellation restores opener; one successful Start',()=>{
 const f=dom();let done=[];const api=mountAttributeCreation(f.host,{base,budget,max,hero:{},onOpenChange(){}});
 api.open(a=>done.push(a));assert.equal(f.doc.activeElement.key,'data-ac-cancel');
 f.root.querySelector('.ac-content').scrollTop=137;
 f.root.querySelector('[data-ac-plus="body"]').click();assert.equal(f.root.querySelector('.ac-content').scrollTop,137);assert.equal(f.doc.activeElement.key,'data-ac-plus');
 f.root.querySelector('[data-ac-plus="body"]').click();assert.equal(f.doc.activeElement.key,'data-ac-minus');
 assert.equal(f.key(' ').prevented,undefined);assert.equal(f.key(' ').stopped,true);
 f.root.querySelector('[data-ac-start]').focus();const tab=f.key('Tab');assert.equal(tab.prevented,true);assert.equal(f.doc.activeElement.key,'data-ac-cancel');
 f.key('Escape',{repeat:true});assert.equal(api.isOpen(),true);f.key('Escape');assert.equal(api.isOpen(),false);assert.equal(f.doc.activeElement,f.trigger);assert.deepEqual(done,[]);
 api.open(a=>done.push(a));f.root.querySelector('[data-ac-plus="body"]').click();f.root.querySelector('[data-ac-plus="body"]').click();const start=f.root.querySelector('[data-ac-start]');start.click();start.click();assert.equal(done.length,1);assert.equal(done[0].body,4);
});
function keysFixture(){
 const events={},calls=[],keys=new Set();let modal=false,dialogue=false,battle=false,selection=false;
 const ctx={addEventListener:(k,v)=>events[k]=v,keys,performance:{now:()=>1},lastInput:0,SWITCH_KEYS:[],UI:{isModal:()=>modal,isBlocked:()=>modal||dialogue,escape:()=>calls.push('escape'),dialogueChoice:i=>calls.push(['choice',i])},Dialogue:{get active(){return dialogue;}},get battle(){return battle;},Battle:{screen:{closeInspection:()=>false}},battleCineActive:()=>false,cancelBattleSelection:()=>{if(selection){calls.push('cancel selection');selection=false;return true;}return false;},useBattleSlot:n=>calls.push(['slot',n]),endHeroTurn:()=>calls.push('end'),interactNearest:()=>calls.push('interact'),intApi:{npcHover:{clear:()=>calls.push('clear hover')}}};
 runInNewContext(engine.slice(engine.indexOf("addEventListener('keydown', e => {"),engine.indexOf("controls.addEventListener('start',")),ctx);
 const press=(code,{button=false,...extra}={})=>{const e={code,target:{closest:s=>button&&s.includes('button')?{}:null},preventDefault(){this.prevented=true;},...extra};events.keydown(e);return e;};
 return {ctx,events,calls,keys,press,set(o){if('modal'in o)modal=o.modal;if('dialogue'in o)dialogue=o.dialogue;if('battle'in o)battle=o.battle;if('selection'in o)selection=o.selection;}};
}
test('actual world handler preserves UI native tab/space, ignores handled input and repeat Escape, retains normal game hotkeys',()=>{
 const f=keysFixture();f.set({modal:true});assert.equal(f.press('Tab',{button:true}).prevented,undefined);assert.equal(f.press('Space',{button:true}).prevented,undefined);assert.deepEqual(f.calls,[]);
 f.press('Escape');f.press('Escape',{repeat:true});assert.deepEqual(f.calls,['escape']);f.set({modal:false,dialogue:true});f.press('Space',{button:true});f.press('Escape');f.press('Escape',{repeat:true});assert.deepEqual(f.calls,['escape','escape']);
 f.set({dialogue:false,battle:true,selection:true});f.press('Escape');f.press('Escape',{repeat:true});f.press('Digit1');f.press('Space');assert.deepEqual(f.calls.slice(2),['cancel selection',['slot',0],'end']);
 f.set({battle:false});f.press('Space',{defaultPrevented:true});f.press('Space');assert.equal(f.calls.at(-1),'interact');assert.equal(f.calls.filter(c=>c==='interact').length,1);
 runInNewContext('downInfo={pointerId:3}',f.ctx);f.keys.add('KeyW');f.events.blur();assert.equal(f.keys.size,0);assert.equal(runInNewContext('downInfo',f.ctx),null);assert.equal(f.calls.at(-1),'clear hover');
});

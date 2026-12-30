import test from 'node:test';
import assert from 'node:assert/strict';
import {pickInteractiveTag,createNpcHoverTracker} from '../src/engine/npc-hover.js';
import {mountNpcHover} from '../src/ui2/npc-hover.js';
test('AQ03: same tag from nested mesh, hidden nodes excluded, first actual target wins',()=>{
 const npc={userData:{tag:'emil_sato',npcId:'emil_sato'},visible:true},prop={userData:{tag:'document'},visible:true};
 const child={userData:{},parent:npc},hidden={visible:false,parent:npc};
 const targets={emil_sato:npc,document:prop};
 assert.equal(pickInteractiveTag([{object:child}],targets),'emil_sato');
 assert.equal(pickInteractiveTag([{object:prop},{object:child}],targets),'document');
 assert.equal(pickInteractiveTag([{object:hidden},{object:prop}],targets),'document');
 npc.visible=false;assert.equal(pickInteractiveTag([{object:child}],targets),null);
});
test('AQ03: hover refresh limited, no raycast when pointer and target stationary, motion and UI clear respected',()=>{
 let time=0,changed='a',count=0,block=false,near=false;
 const states=[];
 const h=createNpcHoverTracker({pick:()=>{count++;return 'tarek';},describe:()=>({name:'Tarek',action:near?'talk':'approach'}),motion:()=>changed,show:v=>states.push(v),blocked:()=>block,now:()=>time});
 h.move(100,200);h.refresh();assert.equal(count,1);assert.equal(states.at(-1).name,'Tarek');
 time=80;h.move(101,200);h.refresh();assert.equal(count,1);
 time=160;h.refresh();assert.equal(count,2);
 time=320;near=true;h.refresh();assert.equal(count,2);assert.equal(states.at(-1).action,'talk');
 changed='b';time=480;h.refresh();assert.equal(count,3);
 block=true;h.refresh();assert.equal(states.at(-1),null);
 block=false;time=1000;h.touch('tarek',30,50);assert.equal(states.at(-1).x,30);
 time=3300;h.refresh();assert.equal(states.at(-1),null);
});
test('ARR-NPC-HOVER-02: stationary cursor over empty floor repicks when camera/NPC motion changes, not on static scene',()=>{
 let time=0,picks=0,scene='a';
 const states=[];
 const h=createNpcHoverTracker({pick:()=>{picks++; return scene==='b'?'mira':null;},describe:tag=>tag==='mira'?{name:'Mira'}:null,motion:()=>'mira-still',sceneMotion:()=>scene,show:v=>states.push(v),blocked:()=>false,now:()=>time});
 h.move(100,200);h.refresh();
 assert.equal(picks,1);assert.equal(states.at(-1),null);
 time=160;h.refresh();
 assert.equal(picks,1);
 scene='b';time=320;h.refresh();
 assert.equal(picks,2);assert.deepEqual(states.at(-1),{name:'Mira',x:100,y:200});
 time=480;h.refresh();
 assert.equal(picks,2);
});
test('AQ03: one tooltip updates name/action and clears without allocating extra UI',()=>{
 const old=globalThis.document,ow=globalThis.innerWidth,oh=globalThis.innerHeight;
 class Node {constructor(){this.children=[];this.style={};}appendChild(n){this.children.push(n);}setAttribute(){}}
 globalThis.document={createElement:()=>new Node()};globalThis.innerWidth=900;globalThis.innerHeight=600;
 try{
 const host=new Node(),tip=mountNpcHover(host);tip.set({name:'Tarek',action:'approach',x:850,y:580});
 assert.equal(host.children.length,1);assert.equal(tip.root.children[0].textContent,'Tarek');assert.equal(tip.root.hidden,false);assert.equal(tip.root.style.left,'682px');
 tip.set({name:'Mira',action:'talk',x:30,y:40});assert.equal(tip.root.children[0].textContent,'Mira');assert.equal(tip.root.children[1].textContent,'talk');
 tip.set(null);assert.equal(tip.root.hidden,true);assert.equal(host.children.length,1);
 }finally{globalThis.document=old;globalThis.innerWidth=ow;globalThis.innerHeight=oh;}
});


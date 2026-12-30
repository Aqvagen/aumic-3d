import test from 'node:test';
import assert from 'node:assert/strict';
import {createTutorialSession} from '../src/core/tutorial-session.js';
function memory(initial){const data=new Map(initial?[['aumic.tutorials.v1',JSON.stringify(initial)]]:[]);return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};}
test('shown, elapsed, hidden, complete and skip are independent',()=>{
 const store=memory(),s=createTutorialSession(store);s.start({fresh:true});
 assert.equal(s.visit('world','movement'),'movement');
 assert.equal(s.visit('world','movement',9),null);
 assert.equal(s.known('movement'),false);assert.equal(s.library()[0].status,'shown');
 assert.equal(s.visit('other','movement'),null);
 s.complete('movement');assert.equal(s.known('movement'),true);assert.equal(s.library()[0].status,'seen');
 s.visit('interact','interact');s.skip();assert.equal(s.library().find(x=>x.id==='interact').status,'dismissed');
});
test('new context, carry same id, hide and reload never invent action',()=>{
 const store=memory(),s=createTutorialSession(store);s.start({fresh:true});
 s.visit('world','journal');assert.equal(s.visit('panel','journal'),'journal');s.hide();
 assert.equal(s.known('journal'),false);
 const restored=createTutorialSession(store);restored.start();
 assert.equal(restored.visit('panel','journal'),null);assert.equal(restored.library()[0].status,'shown');
 assert.equal(restored.replay('journal'),true);assert.equal(restored.visit('panel','journal'),'journal');
 restored.reset();assert.equal(restored.library().length,0);
});
test('disabled and demo do not consume or change profile; legacy seen migrates to shown',()=>{
 const store=memory({enrolled:true,enabled:false,topics:{seen:['movement'],dismissed:['camera']}});
 const s=createTutorialSession(store);s.start();
 assert.equal(s.library().find(x=>x.id==='movement').status,'shown');
 assert.equal(s.known('movement'),false);
 s.complete('movement');assert.equal(s.known('movement'),false);
 s.setEnabled(true);s.complete('movement');assert.equal(s.known('movement'),true);
 s.start({demo:true});const before=store.getItem('aumic.tutorials.v1');assert.equal(s.reset(),false);assert.equal(s.replay('movement'),false);s.complete('dialogue');s.setEnabled(false);assert.equal(store.getItem('aumic.tutorials.v1'),before);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {collectInitialRoomPresentationRecords as collect} from '../src/world/initial-room-presentation.js';
function npc(id,status='pending',screen=true){
 const n={userData:{npcId:id},visible:true,children:[]};
 const root={parent:n,visible:true,screen,children:[]};
 const ctl={root,modelLoad:{status}}; n.userData.npcBattleActor=ctl;n.children.push(root);return {n,root,ctl};
}
const call=(nodes,hero)=>collect({children:nodes},{visiblePoint:n=>n.screen,hero});
test('cold restore includes active hero and distinct projected officers; no distant or hidden waits',()=>{
 const a=npc('guard','provisional'),b=npc('arrival_patrol_b','ready'),off=npc('mira','pending',false),hide=npc('emil_sato');hide.n.visible=false;
 const hero={modelLoad:{status:'provisional'}};
 const r=call([a.n,b.n,off.n,hide.n],hero);
 assert.deepEqual(r.map(x=>[x.id,x.status]),[['actor:active-player','pending'],['actor:guard','pending'],['actor:arrival_patrol_b','ready']]);
 hero.modelLoad.status='ready';a.ctl.modelLoad={status:'ready'};assert.deepEqual(r.map(x=>x.status),['ready','ready','ready']);
});
test('current load replacement tracked rather than stale ready; failure/retirement does not masquerade as ready',()=>{
 const a=npc('cross','ready'),r=call([a.n],null)[0];assert.equal(r.status,'ready');a.ctl.modelLoad={status:'pending'};assert.equal(r.status,'pending');a.ctl.modelLoad.status='failed';assert.equal(r.status,'failed');a.ctl.root.parent={};assert.equal(r.status,'failed');
});
test('provisional hero without resolved generation stays pending; terminal failure releases existing gate',()=>{
 const hero={ready:true};const r=call([],hero)[0];assert.equal(r.status,'pending');hero.modelLoad={status:'provisional'};assert.equal(r.status,'pending');hero.modelLoad.status='failed';assert.equal(r.status,'failed');
});
test('existing props and panel record remain identical, no new work',()=>{
 const finish={id:'finish',status:'pending'},node={name:'desk',screen:true,userData:{glb:{url:'assets/models/props/desk.glb',ready:Promise.resolve(),loaded:false}},children:[]};
 const root={children:[{isMesh:true,material:finish,children:[]},node]};const r=collect(root,{visiblePoint:n=>n.screen,panelRecords:m=>[m]});
 assert.deepEqual(r.map(x=>[x.id,x.status]),[['finish','pending'],['desk','pending']]);node.userData.glb.loaded=true;assert.equal(r[1].status,'ready');
});

const {createInitialArrivalRestoreGate,beginCharacterModelLoad}=await import('../src/engine/arrival-initial-actors.js');
test('actual restore gate suppresses revealed control for hero/visible provisional; warm and watchdog unchanged',()=>{
 let now=100;const gate=createInitialArrivalRestoreGate({now:()=>now,deadlineMs:45000});
 const hero={ready:true,modelLoad:{status:'provisional'}}, a=npc('cross','provisional'), hidden=npc('mira','pending',false),group={children:[a.n,hidden.n]};
 const snapshot=()=>gate.afterFrame({phase:'entry',roomId:'loc_main',group,baseReady:true,collect:()=>collect(group,{hero,visiblePoint:n=>n.screen})});
 gate.begin(true);assert.equal(snapshot().ready,false);
 hero.modelLoad.status='ready';assert.equal(snapshot().ready,false);
 a.ctl.modelLoad.status='ready';assert.equal(snapshot().ready,true);assert.equal(gate.active,false);
 gate.begin(false);a.ctl.modelLoad.status='pending';assert.deepEqual(snapshot(),{ready:true});
 gate.begin(true);now+=45000;const fallback=snapshot();assert.equal(fallback.ready,true);assert.equal(fallback.expired,true);assert.equal(gate.active,false);
});
test('actual Continue ignores late completion of replaced hero and visible officer loads',()=>{
 let now=100;const gate=createInitialArrivalRestoreGate({now:()=>now,deadlineMs:45000});
 const hero={},a=npc('guard','pending'),group={children:[a.n]},oldHero=beginCharacterModelLoad(hero),oldGuard=beginCharacterModelLoad(a.ctl);
 const snapshot=()=>gate.afterFrame({phase:'entry',roomId:'loc_main',group,baseReady:true,collect:()=>collect(group,{hero,visiblePoint:n=>n.screen})});
 gate.begin(true);assert.deepEqual(snapshot().states.map(s=>[s.id,s.status]),[['actor:active-player','pending'],['actor:guard','pending']]);
 beginCharacterModelLoad(hero);beginCharacterModelLoad(a.ctl);oldHero.status=oldGuard.status='ready';
 const late=snapshot();assert.equal(late.ready,false);assert.deepEqual(late.states.map(s=>s.status),['pending','pending']);
 hero.modelLoad.status='ready';assert.equal(snapshot().ready,false);a.ctl.modelLoad.status='ready';assert.equal(snapshot().ready,true);assert.equal(gate.active,false);
});

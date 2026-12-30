import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {INITIAL_ARRIVAL_IDS,isInitialArrivalNPC,initialArrivalControllers,beginCharacterModelLoad,createInitialArrivalActorGate} from '../src/engine/arrival-initial-actors.js';
const marker=status=>({modelLoad:{status},ready:true,kind:status==='ready'?'fbx':'humanoid'});
const collection=(status='ready')=>Object.fromEntries(INITIAL_ARRIVAL_IDS.map(id=>[id,marker(status)]));
const frame=(gate,controllers,extra={})=>gate.afterFrame({phase:'entry',roomId:'loc_main',baseReady:true,controllers,...extra});
test('actual required Arrival cohort only; controller is current visible authored node, not distal or retired copy',()=>{
 const room=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(r=>r.id==='loc_main');
 const noa={def:{id:'noa'}},cross={def:{id:'cross'}},emil={def:{id:'emil_sato'}},marek={def:{id:'arrival_queue_marek'}};
 const node=(ctl,visible=true)=>({visible,children:[{userData:{}},{userData:{ctl}}]});
 const actors=initialArrivalControllers(noa,{cross:node(cross),emil_sato:node(emil),arrival_queue_marek:node(marek),mira:node({def:{id:'mira'}})});
 assert.deepEqual(Object.keys(actors),INITIAL_ARRIVAL_IDS);assert.deepEqual(actors,{noa,cross,emil_sato:emil,arrival_queue_marek:marek});
 for(const id of INITIAL_ARRIVAL_IDS.slice(1)){assert.ok(room.npcs.some(n=>n.id===id));assert.ok(isInitialArrivalNPC({name:'npc:'+id}));}
 assert.equal(isInitialArrivalNPC({name:'npc:mira'}),false);
 assert.equal(initialArrivalControllers(noa,{cross:node(cross,false)}).cross,null);
 assert.equal(initialArrivalControllers(noa,{cross:node({...cross,disposed:true})}).cross,null);
});
test('provisional watchdog mannequin does not satisfy real first-frame readiness; terminal failure is reported and cannot deadlock',()=>{
 let now=100;const gate=createInitialArrivalActorGate({now:()=>now,deadlineMs:45000});gate.begin(true);
 const actors=collection();actors.cross=marker('provisional');actors.arrival_queue_marek=marker('pending');actors.mira=marker('pending');
 const first=frame(gate,actors);assert.equal(first.ready,false);assert.equal(first.resolved,2);assert.equal(first.total,4);assert.deepEqual(first.failed,[]);
 actors.cross.modelLoad.status='ready';actors.arrival_queue_marek.modelLoad.status='failed';
 assert.equal(frame(gate,actors,{baseReady:false}).ready,false,'actual composed world frame still required');
 const done=frame(gate,actors);assert.equal(done.ready,true);assert.equal(done.resolved,4);assert.deepEqual(done.failed,['arrival_queue_marek']);assert.equal(done.expired,false);assert.equal(gate.active,false);
});
test('single deadline from Start, not from later model readiness; retry/cancel and Continue/demo do not inherit gate',()=>{
 let now=1000;const gate=createInitialArrivalActorGate({now:()=>now,deadlineMs:45000});gate.begin(true);
 const actors=collection('provisional');now=45999;assert.equal(frame(gate,actors).ready,false);
 now=46000;const expired=frame(gate,actors);assert.equal(expired.ready,true);assert.equal(expired.expired,true);assert.equal(expired.resolved,0);assert.equal(gate.active,false);
 gate.begin(true);assert.equal(frame(gate,actors,{phase:'ready'}).cancelled,true);assert.equal(gate.active,false);
 gate.begin(true);assert.equal(frame(gate,actors,{roomId:'loc_medbay'}).cancelled,true);
 gate.begin(false);assert.deepEqual(frame(gate,actors),{ready:true});assert.deepEqual(frame(gate,actors,{baseReady:false}),{ready:false});
});
test('current model load generation cannot be satisfied by late previous result',()=>{
 const ctl={};const old=beginCharacterModelLoad(ctl);old.status='provisional';const current=beginCharacterModelLoad(ctl);
 assert.equal(old.status,'retired');assert.equal(current.status,'pending');old.status='ready';assert.equal(ctl.modelLoad,current);assert.equal(ctl.modelLoad.status,'pending');
 const gate=createInitialArrivalActorGate({now:()=>0});gate.begin(true);const actors=collection();actors.cross=ctl;assert.equal(frame(gate,actors).ready,false);
 current.status='ready';assert.equal(frame(gate,actors).ready,true);
});
test('source wires actual load promise outcomes and composes before first normal New reveal',()=>{
 const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');const player=read('src/world/player.js'),engine=read('src/engine.js'),ui=read('src/ui2/index.js');
 assert.match(player,/modelLoad\.promise=loadPreferred\(\)\.then/);assert.match(player,/fallback\('provisional'\)/);assert.match(player,/ctl\.kind = 'fbx'; ctl\.ready = true; ctl\.contact\.visible = true;\s*modelLoad\.status='ready'/);
 assert.match(player,/if \(ctl\.ready\) \{ modelLoad\.status='failed'; return; \}/);assert.match(engine,/initialActorGate\.begin\(!!coldTitleStartup&&!restore&&!demoNew/);
 assert.ok(engine.indexOf('composer.render();')<engine.indexOf('initialActorGate.afterFrame'));assert.match(engine,/UI\.initialGameFrameReady\(gate\.ready&&restoreGate\.ready\)/);
 assert.match(ui,/initialActorsProgress\(done,total,labelKey=/);assert.match(ui,/coldTitlePresentation\?\.phase!=='entry'/);
});

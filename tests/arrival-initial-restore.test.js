import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createInitialArrivalRestoreGate} from '../src/engine/arrival-initial-actors.js';
import {collectInitialRoomPresentationRecords} from '../src/world/initial-room-presentation.js';
const frame=(gate,group,collect,extra={})=>gate.afterFrame({phase:'entry',roomId:'loc_main',baseReady:true,group,collect,...extra});
test('cold Continue waits for actual existing critical surface and projected prop records, then releases once',()=>{
 let now=100;const gate=createInitialArrivalRestoreGate({now:()=>now,deadlineMs:45000});const room={};
 const a={id:'floor',status:'pending'},b={id:'desk',status:'pending'};let visits=0;
 const collect=()=>{visits++;return[a,b]};
 gate.begin(true);
 assert.equal(frame(gate,room,collect,{baseReady:false}).ready,false);assert.equal(visits,0);
 assert.deepEqual(frame(gate,room,collect),{ready:false,total:2,resolved:0,failed:[],states:[a,b],expired:false});
 a.status='ready';assert.equal(frame(gate,room,collect).ready,false);assert.equal(visits,1);
 b.status='failed';const done=frame(gate,room,collect);assert.equal(done.ready,true);assert.deepEqual(done.failed,['desk']);assert.equal(gate.active,false);
 assert.equal(frame(gate,room,collect).ready,true);assert.equal(visits,1);
});
test('one existing watchdog from Continue, no new hero-ready deadline; pending timeout is explicit',()=>{
 let now=0;const gate=createInitialArrivalRestoreGate({now:()=>now,deadlineMs:45000});const room={};
 gate.begin(true);now=44999;assert.equal(frame(gate,room,()=>[{id:'floor',status:'pending'}]).ready,false);
 now=45000;const expired=frame(gate,room,()=>{throw Error('should not recollect')});
 assert.equal(expired.ready,true);assert.equal(expired.expired,true);assert.equal(expired.resolved,0);
 gate.begin(true);now+=45000;assert.equal(frame(gate,room,()=>[],{baseReady:false}).ready,false,'cannot reveal before actual frame');
 assert.equal(frame(gate,room,()=>[],{baseReady:true}).ready,true);
});
test('current room generation changes invalidate records, cancelled or demo/New eligibility never waits',()=>{
 const gate=createInitialArrivalRestoreGate();const stale={},live={};
 gate.begin(true);assert.equal(frame(gate,stale,()=>[{id:'old',status:'pending'}]).ready,false);
 assert.equal(frame(gate,live,()=>[{id:'new',status:'ready'}]).ready,true);
 gate.begin(true);assert.equal(frame(gate,live,()=>[],{roomId:'loc_corridor'}).cancelled,true);
 gate.begin(true);assert.equal(frame(gate,live,()=>[],{phase:'ready'}).cancelled,true);
 gate.begin(false);assert.equal(frame(gate,live,()=>{throw Error('inactive')}).ready,true);
});
test('collect only current visible panel records and projected prop GLB roots; dedup shared textures, observe actual statuses',()=>{
 const finish={id:'finish',status:'pending'},hiddenFinish={id:'hidden',status:'pending'};
 const mesh=mat=>({isMesh:true,material:mat,children:[]});
 const prop=(name,screen,url='assets/models/props/desk.glb')=>({name,screen,userData:{glb:{url,ready:Promise.resolve(),loaded:false}},children:[]});
 const on=prop('desk',true),off=prop('distal',false),npc=prop('actor',true,'assets/models/characters/npc.glb'),hidden=prop('hidden',true);hidden.visible=false;
 const root={children:[mesh([finish,finish]),mesh(finish),on,off,npc,{visible:false,children:[mesh(hiddenFinish),hidden]}]};
 const records=collectInitialRoomPresentationRecords(root,{panelRecords:mat=>[mat],visiblePoint:n=>n.screen});
 assert.deepEqual(records.map(r=>r.id),['finish','desk']);assert.deepEqual(records.map(r=>r.status),['pending','pending']);
 on.userData.glb.loaded=true;finish.status='failed';assert.deepEqual(records.map(r=>r.status),['failed','ready']);
});
test('actual texture loader callback record is pending until real decode, terminal failures resolve; no duplicate request',()=>{
 const source=readFileSync(new URL('../src/world/fabrics/materials.js',import.meta.url),'utf8');
 const start=source.indexOf('function trackedFinishTexture('),end=source.indexOf('export function criticalPanelTextureRecords',start);
 const callbacks=[],textures=new WeakMap(),context={finishLoadRecords:textures,markShared:x=>x,THREE:{TextureLoader:class{load(url,onLoad,_,onError){const t={url};callbacks.push({onLoad,onError});return t;}}}};
 runInNewContext(source.slice(start,end),context);
 let bake=0;const t=context.trackedFinishTexture('floor',()=>bake++),u=context.trackedFinishTexture('wall');
 assert.equal(callbacks.length,2);assert.equal(textures.get(t).status,'pending');assert.equal(bake,0);
 callbacks[0].onLoad();callbacks[1].onError();assert.equal(textures.get(t).status,'ready');assert.equal(textures.get(u).status,'failed');assert.equal(bake,1);
 assert.match(source,/textureSet\('finish:' \+ id \+ ':' \+ repeat/);assert.match(source,/panelLoadRecords\.set\(material,textures\.map/);
});
test('actual production Continue only, same composed frame and current mounted room; New and demo remain independent',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8'),engine=read('src/engine.js'),world=read('src/world/index.js');
 assert.match(engine,/initialRestoreGate\.begin\(!!coldTitleStartup&&!!restore&&!Save\.isDemo\?\.\(\)&&State\.player\.location==='loc_main'/);
 assert.match(engine,/initialActorGate\.begin\(!!coldTitleStartup&&!restore&&!demoNew/);
 assert.ok(engine.indexOf('composer.render();')<engine.indexOf('initialRestoreGate.afterFrame'));
 assert.match(engine,/group:World\.roomRenderGroup,collect:\(\)=>World\.initialPresentationRecords\(camera,player\)/);
 assert.match(world,/collectInitialRoomPresentationRecords\(session\.built\?\.group/);
 assert.match(engine,/UI\.initialGameFrameReady\(gate\.ready&&restoreGate\.ready\)/);
});

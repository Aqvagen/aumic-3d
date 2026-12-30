import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {registerHooks} from 'node:module';
import {planBaggageTransfer,planBaggageBulkTransfer,baggageRows} from '../src/core/baggage-storage.js';
const room=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(x=>x.id==='loc_main');
const config=JSON.parse(readFileSync(new URL('../assets/data/config.json',import.meta.url),'utf8'));
globalThis.window={};
const store=new Map();
globalThis.localStorage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
registerHooks({resolve(spec,context,next){
 const path=spec==='three'?'vendor/three/three.module.js':spec.startsWith('three/addons/')?'vendor/addons/'+spec.slice(13):null;
 return path?{url:new URL('../'+path,import.meta.url).href,shortCircuit:true}:next(spec,context);
}});
const ctxOf=()=>new Proxy({},{
 get(o,k){return o[k]??(k==='createLinearGradient'||k==='createRadialGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'||k==='createImageData'?()=>({data:new Uint8ClampedArray(4)}):()=>{})},
 set(o,k,v){o[k]=v;return true}
});
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>ctxOf()}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};
const {loadModule}=await import('../src/world/loader.js');await loadModule('arrival');
const core=await import('../src/core.js');
const {State,Game,Items,Baggage,Facts,Dialogue,Save,host,applyIntent,setBaggageMutationGuard}=core;
const {PROPS,ITEMS}=await import('../src/data.js');
const {createIntakeLocker}=await import('../src/world/fabrics/props.js');
const THREE=await import('three');

test('pure transfer prevents partial, quest, invalid and overflow changes; no arbitrary inventory cap',()=>{
 const items={medkit:{},masklink:{quest:true}},inv={medkit:10,masklink:1},stored={};
 const deposit=planBaggageTransfer(inv,stored,items,{id:'medkit',direction:'deposit',count:3});
 assert.deepEqual(deposit,{ok:true,inventory:{medkit:7,masklink:1},stored:{medkit:3}});
 const withdraw=planBaggageTransfer(deposit.inventory,deposit.stored,items,{id:'medkit',direction:'withdraw',count:3});
 assert.deepEqual(withdraw,{ok:true,inventory:inv,stored:{}});
 for(const [request,error] of [
  [{id:'masklink',direction:'deposit',count:1},'baggage_protected'],
  [{id:'medkit',direction:'deposit',count:11},'baggage_missing'],
  [{id:'medkit',direction:'withdraw',count:1},'baggage_missing'],
  [{id:'medkit',direction:'deposit',count:0},'baggage_invalid'],
  [{id:'medkit',direction:'deposit',count:1.2},'baggage_invalid'],
  [{id:'__proto__',direction:'withdraw',count:1},'baggage_invalid']
 ])assert.deepEqual(planBaggageTransfer(inv,stored,items,request),{ok:false,error});
 assert.equal(planBaggageTransfer(inv,{medkit:Number.MAX_SAFE_INTEGER},items,{id:'medkit',direction:'deposit',count:1}).error,'baggage_no_space');
 assert.deepEqual(inv,{medkit:10,masklink:1});assert.deepEqual(stored,{});
 assert.deepEqual(baggageRows(inv,stored,items),{inventory:[{id:'medkit',count:10}],stored:[]});
});

function freshRegistered(){
 store.clear();Game.newGame(1,{intro:false});
 Facts.set('f_arrival_queue_first_done',true);Facts.set('f_arrival_queue_done',true);
 assert.equal(Dialogue.start('cross.hub'),true);assert.equal(Dialogue.choose('reg_start'),true);
 assert.equal(Dialogue.choose('verify_help'),true);assert.equal(Dialogue.advance(),true);Dialogue.end();
 assert.equal(State.flags.registered,true);assert.equal(Items.count('masklink'),1);
}
function interactionHarness(){
 const raw=room.objects.find(x=>x.id==='library_3'),other=room.objects.find(x=>x.id==='intake_locker');
 const locker=createIntakeLocker(),neighbor=createIntakeLocker();
 for(const [node,data] of [[locker,raw],[neighbor,other]]){node.position.set(data.position.x,0,data.position.z);node.rotation.y=data.rotation;node.updateMatrixWorld(true);}
 const source=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8');
 const fn=name=>{const start=source.indexOf('function '+name+'(');return source.slice(start,source.indexOf('\n}',start)+2)};
 const guardStart=source.indexOf('setBaggageMutationGuard(({tag,roomId,memberId})=>{'),guardEnd=source.indexOf('\n });',guardStart)+4;
 assert.ok(guardStart>0&&guardEnd>guardStart);
 const deps={player:{root:{position:new THREE.Vector3(raw.position.x,0,raw.position.z-1.1)}},battle:null,photoMode:false,wallRects:null};
 const World={interactives:{library_3:locker,intake_locker:neighbor},colliders:[]};
 let panel=null;
 const ctx={State,Items,Baggage,setBaggageMutationGuard,Core:core.default,PROPS,CHARACTERS:{},M:config.movement,World,deps,host,
  UI:{openBaggage(read,transfer,close){panel={read,transfer,close}}},baggageSession:null,seatSession:null,
  stopMoving(){},faceObject(){},toast(){},t:k=>k,Audio:{play(){}},reportActionError(_,err){throw err}
 };
 runInNewContext(source.slice(guardStart,guardEnd)+'\n'+['environmentalFoleyOptions','segmentHitsWall','inReach','openBaggageLocker','interact'].map(fn).join('\n'),ctx);
 return {ctx,World,deps,locker,neighbor,get panel(){return panel}};
}
test('actual Arrival locker interaction, physical doors, atomic stash, reach/wall/stale guards and normal save/load',()=>{
 freshRegistered();const a=interactionHarness(),id=Items.activeMemberId();
 const raw=room.objects.find(x=>x.id==='library_3');
 const intent=(direction,item,count=1,tag='library_3')=>host().dispatch({name:'baggageTransfer',payload:{tag,roomId:'loc_main',memberId:id,id:item,direction,count}});
 assert.equal(intent('deposit','medkit').ok,false,'no open live session');
 assert.equal(a.locker.userData.lockerOpen,false);assert.deepEqual(Baggage.rows().stored,[]);
 const open=a.ctx.UI.openBaggage;a.ctx.UI.openBaggage=()=>{throw Error('fixture modal failure')};
 assert.throws(()=>a.ctx.interact('library_3'),/fixture modal failure/);
 assert.equal(a.locker.userData.lockerOpen,false,'failed modal leaves physical locker closed');
 assert.equal(intent('deposit','medkit').ok,false,'failed modal leaves no session');
 a.ctx.UI.openBaggage=open;
 const before=Items.count('medkit'),probe=new THREE.Raycaster(new THREE.Vector3(-9.68,1.35,3.95),new THREE.Vector3(0,0,1));
 assert.equal(probe.intersectObject(a.locker,true)[0].object.name,'intake-leaf');
 a.ctx.interact('library_3');assert.ok(a.panel);a.locker.updateMatrixWorld(true);
 assert.equal(a.locker.userData.lockerOpen,true);assert.equal(a.neighbor.userData.lockerOpen,false);
 assert.equal(probe.intersectObject(a.locker,true)[0].object.name,'intake-casing');
 assert.deepEqual(a.panel.read().stored,[]);assert.equal(Items.count('medkit'),before,'open is read-only');
 assert.ok(!a.panel.read().inventory.some(x=>x.id==='masklink'));
 const notifications=[];const off=core.Bus.on('items',()=>notifications.push([Items.count('medkit'),Baggage.rows().stored.find(x=>x.id==='medkit')?.count||0]));
 assert.equal(a.panel.transfer({id:'medkit',direction:'deposit',count:3}).ok,true);
 assert.deepEqual(notifications.at(-1),[before-3,3]);
 assert.equal(a.panel.transfer({id:'medkit',direction:'withdraw',count:1}).ok,true);
 assert.equal(Items.count('medkit'),before-2);assert.deepEqual(Baggage.rows().stored,[{id:'medkit',count:2}]);
 assert.equal(intent('deposit','masklink').ok,false);
 assert.equal(intent('deposit','medkit',1,'intake_locker').ok,false);
 assert.equal(Items.equip('pulse_rifle','handR'),true);const gear=Items.equipped('handR');
 assert.equal(Items.count('pulse_rifle'),0);assert.equal(intent('deposit','pulse_rifle').ok,false);assert.equal(Items.equipped('handR'),gear);
 a.deps.player.root.position.x+=8;assert.equal(intent('withdraw','medkit').ok,false);
 a.deps.player.root.position.x=raw.position.x;
 a.deps.wallRects=[{x0:raw.position.x-.2,x1:raw.position.x+.2,z0:raw.position.z-.7,z1:raw.position.z-.6}];
 assert.equal(intent('withdraw','medkit').ok,false);a.deps.wallRects=[];
 assert.equal(a.panel.transfer({id:'medkit',direction:'withdraw',count:3}).ok,false);
 const old=a.panel;old.close();a.locker.updateMatrixWorld(true);
 assert.equal(a.locker.userData.lockerOpen,false);assert.equal(probe.intersectObject(a.locker,true)[0].object.name,'intake-leaf');
 assert.equal(old.transfer({id:'medkit',direction:'withdraw',count:1}).ok,false);
 assert.equal(Save.save(true,'manual-1'),true);
 assert.equal(applyIntent('enterLocation',{locId:'loc_corridor'}).ok,true);
 assert.deepEqual(Baggage.rows().stored,[{id:'medkit',count:2}]);assert.equal(intent('withdraw','medkit').ok,false);
 assert.equal(applyIntent('enterLocation',{locId:'loc_main'}).ok,true);
 a.ctx.interact('library_3');assert.equal(a.panel.transfer({id:'medkit',direction:'withdraw',count:2}).ok,true);
 assert.equal(Items.count('medkit'),before);assert.deepEqual(Baggage.rows().stored,[]);
 a.panel.close();assert.equal(Save.load(true,'manual-1'),true);
 assert.equal(Items.count('medkit'),before-2);assert.deepEqual(Baggage.rows().stored,[{id:'medkit',count:2}]);
 a.ctx.interact('library_3');assert.equal(a.panel.transfer({id:'medkit',direction:'withdraw',count:2}).ok,true);a.panel.close();
 assert.equal(Items.count('medkit'),before);assert.deepEqual(Baggage.rows().stored,[]);
 off();setBaggageMutationGuard(null);
 assert.equal(Game.newGame(1,{intro:false}),true);assert.deepEqual(Baggage.rows().stored,[]);
});

test('bulk planner preserves protected/unknown items and merges exact quantities or rejects entire batch',()=>{
 const items={medkit:{},stimulator:{},masklink:{quest:true}};
 const inv={medkit:7,stimulator:3,masklink:1,unknown:9},st={medkit:2,stimulator:1};
 const dep=planBaggageBulkTransfer(inv,st,items,'deposit');
 assert.deepEqual(dep,{ok:true,inventory:{masklink:1,unknown:9},stored:{medkit:9,stimulator:4}});
 assert.deepEqual(planBaggageBulkTransfer(dep.inventory,dep.stored,items,'withdraw'),{ok:true,inventory:{masklink:1,unknown:9,medkit:9,stimulator:4},stored:{}});
 const overflow={medkit:2,stimulator:Number.MAX_SAFE_INTEGER};
 assert.deepEqual(planBaggageBulkTransfer(inv,overflow,items,'deposit'),{ok:false,error:'baggage_no_space'});
 assert.deepEqual(inv,{medkit:7,stimulator:3,masklink:1,unknown:9});
 assert.deepEqual(overflow,{medkit:2,stimulator:Number.MAX_SAFE_INTEGER});
 assert.equal(planBaggageBulkTransfer({masklink:1},{},items,'deposit').error,'baggage_missing');
 assert.equal(planBaggageBulkTransfer(inv,{},items,'withdraw').error,'baggage_missing');
 assert.equal(planBaggageBulkTransfer(inv,st,items,'other').error,'baggage_invalid');
});
test('actual guarded bulk intent uses one atomic event, leaves equipped/protected items and persists',()=>{
 freshRegistered();const a=interactionHarness(),memberId=Items.activeMemberId();
 const bulk=direction=>({direction,all:true});
 const direct=(direction,extra={})=>host().dispatch({name:'baggageTransfer',payload:{tag:'library_3',roomId:'loc_main',memberId,direction,all:true,...extra}});
 assert.equal(direct('deposit').ok,false,'no live authorized interaction');
 a.ctx.interact('library_3');assert.ok(a.panel);
 assert.equal(Items.equip('pulse_rifle','handR'),true);
 const gear=Items.equipped('handR'),before={...State.inv},expected=Baggage.rows().inventory;
 let itemsEvents=0;const off=core.Bus.on('items',()=>itemsEvents++);
 const fail=(request,error)=>{assert.equal(request.error,error);assert.equal(itemsEvents,0);assert.deepEqual(State.inv,before);assert.deepEqual(Baggage.rows().stored,[]);};
 fail(direct('deposit',{id:'medkit'}),'baggage_invalid');
 fail(direct('deposit',{count:2}),'baggage_invalid');
 fail(direct('deposit',{all:'true'}),'baggage_invalid');
 fail(direct('withdraw'),'baggage_missing');
 a.deps.player.root.position.x+=8;fail(direct('deposit'),'baggage_unavailable');a.deps.player.root.position.x-=8;
 assert.equal(a.panel.transfer(bulk('deposit')).ok,true);
 assert.equal(itemsEvents,1);assert.deepEqual(Baggage.rows().stored,expected);assert.equal(Items.count('masklink'),1);
 assert.deepEqual(Items.equipped('handR'),gear);assert.equal(Items.count('pulse_rifle'),0);
 assert.equal(a.panel.transfer(bulk('deposit')).ok,false);assert.equal(itemsEvents,1);
 assert.equal(a.locker.userData.lockerOpen,true);assert.equal(a.neighbor.userData.lockerOpen,false);
 a.panel.close();assert.equal(Save.save(true,'manual-1'),true);
 a.ctx.interact('library_3');assert.equal(a.panel.transfer(bulk('withdraw')).ok,true);
 assert.deepEqual(State.inv,before);assert.deepEqual(Baggage.rows().stored,[]);
 assert.equal(a.panel.transfer(bulk('withdraw')).ok,false);
 a.panel.close();assert.equal(Save.load(true,'manual-1'),true);
 assert.deepEqual(Baggage.rows().stored,expected);assert.equal(Items.count('masklink'),1);
 a.ctx.interact('library_3');assert.equal(a.panel.transfer(bulk('withdraw')).ok,true);
 assert.deepEqual(State.inv,before);assert.deepEqual(Baggage.rows().stored,[]);assert.deepEqual(Items.equipped('handR'),gear);
 a.panel.close();off();setBaggageMutationGuard(null);
});

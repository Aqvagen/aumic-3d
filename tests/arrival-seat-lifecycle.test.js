import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {arrivalBenchSlots,arrivalBenchSlotReserved} from '../src/world/arrival-after-queue.js';

const src=readFileSync(new URL('../src/engine/interaction.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
function fn(name,indent=''){
 const start=src.indexOf('function '+name+'(');assert.ok(start>=0,name);
 const end=src.indexOf('\n'+indent+'}',start);assert.ok(end>start,name);
 return src.slice(start,end+2+indent.length);
}
function harness(){
 const point=(x,y,z)=>({x,y,z,clone(){return point(this.x,this.y,this.z);},set(x,y,z){Object.assign(this,{x,y,z});},copy(p){this.set(p.x,p.y,p.z);}});
 const root={position:point(2,0,2),rotation:{y:0}},routes=[];
 const ctx={arrivalBenchSlots,arrivalBenchSlotReserved,seatSession:null,path:[],moveTarget:null,pending:null,stepAcc:0,energyAcc:0,deniedDoor:null,
  State:{player:{location:'loc_main',pos:{}}},World:{interactives:{},doorList:[],nav:{resolve(){},locationAt(){return null;},route(from,to){routes.push([from.x,from.z,to.x,to.z]);return [to];}}},
  deps:{player:{ready:true,root,setLocomotion(s){this.motionState=s;}},currentSpeed:0,moveState:'idle'},
  key:()=>false,M:{accel:8},Core:{touch(){}},_dir:{set(){}},inReach:()=>true,hideMarker(){},showMarker(){},Audio:{play(){}},UI:{isBlocked:()=>false}};
 const oneLine=name=>{const at=src.indexOf('function '+name+'(');assert.ok(at>=0,name);return src.slice(at,src.indexOf('\n',at));};
 runInNewContext([fn('occupySeat',' '),fn('leaveSeat',' '),fn('routeTo'),oneLine('stopMoving'),oneLine('cancelSeatSession'),fn('updateMovement')].join('\n'),ctx);
 return {ctx,root,routes,sit:()=>ctx.occupySeat('arrival_exam_chair',{position:{x:3,z:2},rotation:{y:0}})};
}
test('Vonom exam chair cannot start a seat session even with a stale interaction',()=>{
 const {ctx,root}=harness();
 ctx.occupySeat('vonom_exam_seat',{position:{x:3,z:2},rotation:{y:0}});
 assert.equal(ctx.seatSession,null);assert.equal(root.position.x,2);
});
test('Arrival bench approach, turn and land gradually, with cancellable slot ownership',()=>{
 const tag='arrival_wait';
  const {ctx,root}=harness(),obj={position:{x:2,z:1},rotation:{y:0},userData:{npcSeatSlots:{'-0.65':'guard'}}};
  ctx.occupySeat(tag,obj);
  assert.equal(root.position.z,2);
  assert.equal(obj.userData.npcSeatSlots['0'],'player');
  const phases=new Set();
  for(let i=0;i<100&&ctx.seatSession.mount;i++){
   const z=root.position.z,y=root.rotation.y;
   ctx.updateMovement(.05);phases.add(ctx.deps.player.motionState);
   assert.ok(Math.abs(root.position.z-z)<.06&&Math.abs(root.rotation.y-y)<=.251);
  }
  assert.deepEqual([...phases],['idle','walk','sit']);
  assert.equal(root.position.z,1);assert.equal(root.rotation.y,0);
  ctx.leaveSeat();for(let i=0;i<32&&ctx.seatSession;i++)ctx.updateMovement(.05);
  assert.equal(root.position.z,2);assert.equal(ctx.seatSession,null);
  ctx.occupySeat(tag,obj);ctx.updateMovement(.05);ctx.cancelSeatSession();
  assert.deepEqual(obj.userData.npcSeatSlots,{'-0.65':'guard'});
});
test('ordinary seated movement waits for standing clip then walks smoothly to original approach',()=>{
 const {ctx,root,sit}=harness();sit();
 assert.equal(root.position.x,3);assert.equal(ctx.seatSession.leaving,false);
 ctx.stopMoving();assert.ok(ctx.seatSession,'ordinary stopping must not clear the chair session');
 ctx.leaveSeat();ctx.deps.player.motionState='sitOut';
 ctx.updateMovement(.05);assert.equal(root.position.x,3);
 ctx.deps.player.motionState='idle';ctx.updateMovement(.05);
 assert.equal(ctx.deps.player.motionState,'walk');
 assert.ok(root.position.x<3&&root.position.x>2,'walk, not teleport');
 for(let i=0;i<30&&ctx.seatSession;i++)ctx.updateMovement(.05);
 assert.equal(ctx.seatSession,null);assert.equal(root.position.x,2);assert.equal(root.position.z,2);
});
test('battle entry, battle exit and same-room load clear stale seat before stop, preserve actual actor pose',()=>{
 assert.match(engine,/intApi.cancelSeatSession\(\);\n  stopMoving\(\);\n  if\(traceArrival\)markArrivalTiming\('battle-bind-ready'\)/);
 assert.match(engine,/battleRectBox = null;\n  intApi.cancelSeatSession\(\);\n  stopMoving\(\);/);
 assert.match(engine,/lastLocation = null; intApi.cancelSeatSession\(\); stopMoving\(\); Codex.refresh\(\);/);
 for(const lifecycle of ['battle-entry','battle-exit','load/new-game']){
  const {ctx,root,routes,sit}=harness();sit();
  root.position.set(9,0,9);ctx.cancelSeatSession();ctx.stopMoving();
  assert.equal(ctx.seatSession,null,lifecycle);
  assert.deepEqual([root.position.x,root.position.z],[9,9],lifecycle);
  ctx.routeTo({x:10,z:9},false);
  assert.deepEqual(routes[0],[9,9,10,9],lifecycle);
 }
});

test('manual camera returns once only on a valid floor move, never for UI, dialogue, targeting or cancellation',()=>{
 const {ctx}=harness();let returns=0;
 Object.assign(ctx,{pickAt:()=>null,tapPoint:()=>({x:4,z:2}),performance:{now:()=>1},peaceClick:()=>false,
   centerOnHero(){returns++;ctx.deps.camBound=true;}});
 ctx.M.arriveDist=.1;ctx.deps.camBound=false;
 runInNewContext(fn('handleTap'),ctx);
 ctx.UI.isBlocked=()=>true;ctx.handleTap(1,2);ctx.UI.isBlocked=()=>false;
 ctx.State.dialogue={};ctx.handleTap(1,2);ctx.State.dialogue=null;
 ctx.deps.battleSelected='attack';ctx.handleTap(1,2);ctx.deps.battleSelected=null;
 const route=ctx.World.nav.route;ctx.World.nav.route=()=>[];ctx.handleTap(1,2);
 ctx.World.nav.route=()=>[{x:2,z:2}];ctx.handleTap(1,2);
 assert.equal(returns,0);
 ctx.World.nav.route=route;ctx.handleTap(1,2);ctx.handleTap(1,2);
 assert.equal(returns,1);
 ctx.deps.camBound=false;ctx.stopMoving();assert.equal(returns,1);
});

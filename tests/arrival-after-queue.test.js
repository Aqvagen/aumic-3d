import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrivalAfterQueue,arrivalBenchSlots,arrivalBenchSlotReserved} from '../src/world/arrival-after-queue.js';
import {createArrivalQueue} from '../src/world/arrival-queue.js';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
const room=arrival.rooms.find(r=>r.id==='loc_main');
const dist=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
const actor=(x,z,yaw=0)=>({position:{x,z},rotation:{y:yaw},userData:{},visible:true});
function setup(){
 const m=actor(room.arrivalQueue.secondExit.x,room.arrivalQueue.secondExit.z),e=actor(room.arrivalQueue.firstTerminal.x,room.arrivalQueue.firstTerminal.z);
 const b=room.objects.find(o=>o.id==='arrival_wait'),bench=actor(b.position.x,b.position.z,b.rotation);
 const props={arrival_queue_marek:m,emil_sato:e,arrival_wait:bench};
 m.userData.npcRoutine=true;e.userData.npcRoutine=true;
 const stop=n=>{n.userData.npcMoving=false;n.userData.npcMoveSpeed=0;};
 const nav={strictRoute:(p,t)=>[{...t}],resolve:(p,t)=>t};
 function advance(n,to,dt,nav,positions){
  const d=dist(n.position,to);if(d<.04){stop(n);return true;}
  const path=nav.strictRoute(n.position,to);if(!path)return false;
  const step=Math.min(d,dt*1.2);
  n.position.x+=(to.x-n.position.x)*step/d;n.position.z+=(to.z-n.position.z)*step/d;
  n.userData.npcMoving=true;return dist(n.position,to)<.04;
 }
 const q=createArrivalAfterQueue(props,advance,stop,()=>{},()=>.5);
 const ctx={positions:[],flags:{}};
 const tick=(n=1)=>{for(let i=0;i<n;i++)q.update(.1,nav,ctx);};
 return {m,e,bench,props,ctx,nav,q,tick};
}
test('Marek walks, turns, sits, stands, returns to approach and talks without teleport or blocking the other two slots',()=>{
 const a=setup();let sat=false,talk=false,everReserved=false,prev={...a.m.position},prevVisual={...a.m.position};
 for(let i=0;i<700;i++){
  a.tick();const visual=a.m.userData.npcSeatPlacement||a.m.position;
  assert(dist(a.m.position,prev)<.121,'navigation movement bounded');assert(dist(visual,prevVisual)<.17,'model mount movement bounded');
  prev={...a.m.position};prevVisual={...visual};
  const occupied=arrivalBenchSlots(a.bench).filter(s=>arrivalBenchSlotReserved(a.bench,s.slot));
  assert(occupied.length<=1);everReserved ||= occupied.length===1;
  if(a.m.userData.npcActivity==='sit'){sat=true;assert.equal(occupied.length,1);assert(dist(a.m.position,occupied[0])>1.0);}
  if(a.m.userData.npcGesture&&a.e.userData.npcGesture){talk=true;assert(dist(a.m.position,a.e.position)<2);assert.equal(occupied.length,0);break;}
 }
 assert(everReserved&&sat&&talk,'full cycle reached both gestures');assert.equal(a.m.userData.npcSeatPlacement,undefined);
});
test('Occupied bench falls back to reachable talk, busy Emil is not interrupted',()=>{
 const a=setup();a.bench.userData.npcSeatSlots={'-.65':'other','-0.65':'other','0':'other','0.65':'other'};
 a.ctx.target='emil_sato';const start={...a.m.position};a.tick(90);
 assert(dist(a.m.position,start)<.01);assert(!a.e.userData.npcGesture);
 delete a.ctx.target;a.tick(220);assert(a.m.userData.npcGesture||a.e.userData.npcGesture);
 assert.equal(a.m.userData.npcSeatPlacement,undefined);assert.equal(a.bench.userData.npcSeatSlots['0'],'other');
});
test('Unreachable seat does not reserve; pending Marek and pause prevent movement; alarm releases occupied slot',()=>{
 const a=setup();a.nav.strictRoute=()=>null;a.tick(60);assert.equal(Object.keys(a.bench.userData.npcSeatSlots||{}).length,0);
 a.nav.strictRoute=(p,t)=>[{...t}];a.ctx.target='arrival_queue_marek';const start={...a.m.position};a.tick(80);assert(dist(a.m.position,start)<.01);
 delete a.ctx.target;a.ctx.paused=true;a.tick(60);assert(dist(a.m.position,start)<.01);delete a.ctx.paused;
 for(let i=0;i<180&&!a.m.userData.npcSeatPlacement;i++)a.tick();
 assert(a.m.userData.npcSeatPlacement);a.q.cancel();
 assert.equal(Object.keys(a.bench.userData.npcSeatSlots||{}).length,0);assert.equal(a.m.userData.npcActivity,'idle');assert(a.m.userData.npcSeatCancel);
});
test('Queue remains unchanged before its actual completion and ambient model begins only after reaching exit',()=>{
 const a=setup();const m=room.npcs.find(n=>n.id==='arrival_queue_marek'),e=room.npcs.find(n=>n.id==='emil_sato');
 Object.assign(a.m.position,{x:m.x,z:m.z});Object.assign(a.e.position,{x:e.x,z:e.z});
 a.props.cross=actor(0,-6.35);
 const q=createArrivalQueue(room,a.props),flags={};const ctx={flags,listener:room.spawn,positions:[],onQueueFact:k=>flags[k]=true};
 for(let i=0;i<95;i++)q.update(.1,a.nav,ctx);
 assert(flags.f_arrival_queue_first_done);assert(!flags.f_arrival_queue_done);assert(!a.m.userData.npcSeatPlacement);
 flags.f_arrival_queue_done=true;
 let prev={...a.m.position};
 for(let i=0;i<220&&!a.m.userData.npcSeatPlacement;i++){
  q.update(.1,a.nav,ctx);assert(dist(a.m.position,prev)<=.121);prev={...a.m.position};
 }
 assert(a.m.userData.npcSeatPlacement);assert(dist(a.m.position,room.arrivalQueue.secondExit)<4);
 q.cancelAfterQueue();ctx.arrivalAlarm={stage:'deploying'};q.update(.1,a.nav,ctx);
 assert.equal(Object.keys(a.bench.userData.npcSeatSlots||{}).length,0);
 assert(a.m.userData.npcSeatCancel);
});


test('Marek never walks through a player who enters the reserved seat mount after approach',()=>{
 const a=setup();
 for(let i=0;i<180&&!a.m.userData.npcSeatPlacement;i++)a.tick();
 const p={...a.m.userData.npcSeatPlacement};assert.ok(Number.isFinite(p.x));
 const seat=arrivalBenchSlots(a.bench).find(s=>arrivalBenchSlotReserved(a.bench,s.slot));assert.ok(seat);
 const blocker={x:(p.x+seat.x)/2,z:(p.z+seat.z)/2};a.ctx.positions=[blocker];
 for(let i=0;i<12;i++){
  a.tick();const placement=a.m.userData.npcSeatPlacement||a.m.position;
  assert(dist(placement,blocker)>=dist(p,blocker)-.001,'must not advance through a live occupant');
  assert.notEqual(a.m.userData.npcActivity,'sit');
 }
 a.ctx.positions=[];a.tick(250);assert.ok(a.m.userData.npcGesture||a.e.userData.npcGesture,'ambient cycle resumes when path is clear');
});

test('Marek avoids the actual model placement of a departing bench occupant even after reservation releases',()=>{
 const a=setup();const slot=arrivalBenchSlots(a.bench)[0];
 const guard=actor(9,0);guard.userData.npcRoutine=true;
 guard.userData.npcSeatPlacement={...slot};guard.userData.npcSeatCancel=true;a.props.guard=guard;
 a.tick();
 assert.notEqual(a.bench.userData.npcSeatSlots?.[String(slot.slot)],'arrival_queue_marek');
 assert.equal(Object.values(a.bench.userData.npcSeatSlots||{}).filter(id=>id==='arrival_queue_marek').length,1,'adjacent bench slots remain usable');
});


test('Marek releases a blocked standing approach reservation before a visual mount begins',()=>{
 const a=setup();a.tick();
 const seat=arrivalBenchSlots(a.bench).find(s=>arrivalBenchSlotReserved(a.bench,s.slot));assert.ok(seat);
 const approach={x:seat.x+Math.sin(seat.facing)*1.08,z:seat.z+Math.cos(seat.facing)*1.08};
 // An actor steps into the mounting corridor, but not into the seat.
 const blocker={x:(approach.x+seat.x)/2,z:(approach.z+seat.z)/2};
 a.ctx.positions=[blocker];
 for(let i=0;i<100&&arrivalBenchSlotReserved(a.bench,seat.slot);i++)a.tick();
 assert.equal(arrivalBenchSlotReserved(a.bench,seat.slot),false);
 assert.equal(a.m.userData.npcSeatPlacement,undefined);
 assert.notEqual(a.m.userData.npcActivity,'sit');
});
test('Guard standing up from a middle seat is not locked by a neighboring actor waiting at the next slot',()=>{
 const benchSpec=room.objects.find(o=>o.id==='arrival_wait');
 const bench=actor(benchSpec.position.x,benchSpec.position.z,benchSpec.rotation);
 bench.userData.npcSeatSlots={'-0.65':'player','0.65':'other'};
 const guard=actor(9,.22),west=actor(-3,.55);west.userData.npcRoutine=true;
 const props={guard,arrival_patrol_b:west,arrival_wait:bench};
 const nav={strictRoute:(p,t)=>[{...t}],resolve:(p,t)=>t};
 const stop=n=>{n.userData.npcMoving=false;n.userData.npcMoveSpeed=0;};
 function advance(n,to,dt,nav){
  const d=dist(n.position,to);if(d<.04){stop(n);return true;}
  const path=nav.strictRoute(n.position,to);if(!path)return false;
  const step=Math.min(d,dt*1.2);
  n.position.x+=(to.x-n.position.x)*step/d;n.position.z+=(to.z-n.position.z)*step/d;
  n.userData.npcMoving=true;return dist(n.position,to)<.04;
 }
 let done=0;
 const q=createArrivalAfterQueue(props,advance,stop,()=>{},()=>.5,{
  actorId:'guard',partnerId:'arrival_patrol_b',seatOnly:true,guardClearance:true,
  sitWait:[4,7],approachTimeout:12,onComplete:()=>done++
 });
 const ctx={positions:[]};
 for(let i=0;i<180&&guard.userData.npcActivity!=='sit';i++)q.update(.1,nav,ctx);
 assert.equal(guard.userData.npcActivity,'sit');
 assert.equal(bench.userData.npcSeatSlots['0'],'guard');
 for(let i=0;i<10;i++)q.update(.1,nav,ctx);
 assert.ok(dist(guard.userData.npcSeatPlacement,bench.position)<.02);
 const blocker=actor(8.84,2.90);blocker.userData.npcRoutine=true;props.arrival_queue_marek=blocker;
 bench.userData.npcSeatSlots['0.65']='arrival_queue_marek';
 for(let i=0;i<200&&!done;i++)q.update(.1,nav,ctx);
 assert.equal(done,1,'guard leaves the seat while the neighboring actor keeps its own wait point');
 assert.equal(bench.userData.npcSeatSlots['0'],undefined);
 assert.equal(bench.userData.npcSeatSlots['0.65'],'arrival_queue_marek');
 assert.equal(guard.userData.npcSeatPlacement,undefined);
});
test('cancel clears stale walking and reserves no seat',()=>{
 const {m,bench,q,tick}=setup();
 tick(2);
 assert.equal(m.userData.npcMoving,true);
 q.cancel();
 assert.equal(m.userData.npcMoving,false);
 assert.equal(m.userData.npcMoveSpeed,0);
 assert.equal(Object.values(bench.userData.npcSeatSlots||{}).includes('arrival_queue_marek'),false);
});
test('meet interruption on busy partner clears walking frame',()=>{
 const {m,e,bench,q,tick,ctx,nav}=setup();
 bench.userData.npcSeatSlots={'-0.65':'x','0':'x','0.65':'x'};
 tick(2);
 assert.equal(m.userData.npcMoving,true);
 e.userData.npcConversation=true;
 q.update(.1,nav,ctx);
 assert.equal(m.userData.npcMoving,false);
 assert.equal(m.userData.npcMoveSpeed,0);
});
test('emil leaving during meet clears walking',()=>{
 const {m,e,bench,q,tick,ctx,nav}=setup();
 bench.userData.npcSeatSlots={'-0.65':'x','0':'x','0.65':'x'};
 tick(2);
 assert.equal(m.userData.npcMoving,true);
 e.visible=false;
 q.update(.1,nav,ctx);
 assert.equal(m.userData.npcMoving,false);
 assert.equal(m.userData.npcMoveSpeed,0);
});

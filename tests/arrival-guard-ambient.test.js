import test from 'node:test';
import assert from 'node:assert/strict';
import {createArrivalGuardAmbient,guardAvoidRoute} from '../src/world/arrival-guard-ambient.js';
import {arrivalBenchSlots,arrivalBenchSlotReserved} from '../src/world/arrival-after-queue.js';
import arrival from '../assets/data/world/arrival.json' with {type:'json'};
const room=arrival.rooms.find(r=>r.id==='loc_main');
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
function setup(support=true){
 const ctl=()=>({ready:true,motionState:'idle',impl:{hasMotion:k=>support||k==='talkStand'}});
 const node=(x,z,yaw=0)=>({position:{x,z},rotation:{y:yaw},userData:{npcRoutine:true},visible:true,children:[{userData:{ctl:ctl()}}]});
 const east=node(9,.22,-Math.PI/2),west=node(-3,.55,Math.PI/2);
 const a={id:'guard',config:{role:'checkpoint-patrol'},node:east,wait:5,path:null},b={id:'arrival_patrol_b',config:{role:'checkpoint-patrol'},node:west,wait:5,path:null};
 const benchSpec=room.objects.find(o=>o.id==='arrival_wait'),bench={position:{...benchSpec.position},rotation:{y:benchSpec.rotation},userData:{},visible:true};
 const props={guard:east,arrival_patrol_b:west,arrival_wait:bench};
 const m=createArrivalGuardAmbient([a,b],props,()=>.5),nav={strictRoute:(p,t)=>[{...t}],resolve:(p,t)=>t},ctx={positions:[]};
 function tick(count=1){for(let i=0;i<count;i++){
  const c=east.children[0].userData.ctl;c.motionState=east.userData.npcActivity==='sit'?'sit':'idle';
  m.update(.1,nav,ctx);if(Number.isFinite(b.facing))west.rotation.y=b.facing;assert(!m.handles('arrival_patrol_b'),'west stays in normal patrol');
 }}
 return {east,west,a,b,bench,props,m,nav,ctx,tick};
}
test('One east guard sometimes sits and stands; west remains on duty; no more than 1 new reserved bench slot',()=>{
 const o=setup();let saw=false,ended=false,prior={...o.east.position};
 for(let i=0;i<650;i++){
  o.tick();assert(distance(o.east.position,prior)<.101);prior={...o.east.position};
  const reserved=arrivalBenchSlots(o.bench).filter(s=>arrivalBenchSlotReserved(o.bench,s.slot));
  assert(reserved.length<=1);
  if(o.east.userData.npcActivity==='sit'){saw=true;assert.equal(reserved.length,1);assert(o.m.handles('guard'));assert.equal(o.bench.userData.npcSeatSlots[String(reserved[0].slot)],'guard');}
  if(saw&&!o.m.handles('guard')){ended=true;assert.equal(reserved.length,0);assert.equal(o.east.userData.npcSeatPlacement,undefined);break;}
 }
 assert(saw&&ended);assert.equal(o.a.wait,0);assert.equal(o.b.wait,5);
});
test('Bench reserved by Marek remains reserved; no seat if actual sit motions unavailable; short talk reaches both',()=>{
 const o=setup(false);o.east.position.x=3.8;o.east.position.z=.22;o.west.position.x=.9;o.west.position.z=.55;
 o.bench.userData.npcSeatSlots={'-0.65':'arrival_queue_marek'};
 o.tick(340);assert(o.east.userData.npcGesture&&o.west.userData.npcGesture);assert(!o.east.userData.npcSeatPlacement);
 assert.equal(o.bench.userData.npcSeatSlots['-0.65'],'arrival_queue_marek');
});
test('Alarm immediately cancels guard break and frees only its own slot; missing or busy west prevents break',()=>{
 const o=setup();o.bench.userData.npcSeatSlots={'0':'arrival_queue_marek'};
 o.west.visible=false;o.tick(400);assert(!o.m.handles('guard'));
 o.west.visible=true;o.ctx.target='arrival_patrol_b';o.tick(100);assert(!o.m.handles('guard'));
 delete o.ctx.target;
 for(let i=0;i<400&&!o.east.userData.npcSeatPlacement;i++)o.tick();
 assert(o.east.userData.npcSeatPlacement);
 o.ctx.arrivalAlarm={stage:'deploying'};o.tick();
 assert(!o.m.handles('guard'));assert(o.east.userData.npcSeatCancel);
 assert.deepEqual(o.bench.userData.npcSeatSlots,{'0':'arrival_queue_marek'});
});

test('Guard detour uses actual strict route and moves away from an actor; refuses blocked alternate',()=>{
 const from={x:0,z:0},goal={x:4,z:0},people=[{x:.7,z:0}];
 const nav={strictRoute:(a,b)=>[{...b}]};
 const route=guardAvoidRoute(nav,from,goal,people);
 assert(route&&route.length===2);assert(Math.abs(route[0].z)>=1);
 assert.deepEqual(route.at(-1),goal);
 assert.equal(guardAvoidRoute({strictRoute:()=>null},from,goal,people),null);
});
test('Standing guard exchange holds duty stop and alternates, not simultaneous gestures',()=>{
 const o=setup(false);
 o.east.position.x=3.8;o.east.position.z=.22;
 o.west.position.x=.9;o.west.position.z=.55;
 o.b.wait=2;o.b.facing=Math.PI;
 let first,second;
 for(let i=0;i<200;i++){
  o.tick();
  if(o.east.userData.npcGesture&&!first)first=i;
  if(o.west.userData.npcGesture&&!second)second=i;
  if(first&&second)break;
 }
 assert(first&&second&&second-first>=10);
 assert(o.b.wait>=6);
});
test('Player entering the requested bench mount prevents the guard from entering it',()=>{
 const o=setup();
 for(let i=0;i<300&&!o.east.userData.npcSeatPlacement;i++)o.tick();
 const p=o.east.userData.npcSeatPlacement;
 assert(p);
 o.ctx.positions=[{x:p.x-.45,z:p.z}];
 for(let i=0;i<10;i++)o.tick();
 assert.notEqual(o.east.userData.npcActivity,'sit');
 const placement=o.east.userData.npcSeatPlacement;
 assert(!placement||distance(placement,o.ctx.positions[0])>=distance(p,o.ctx.positions[0])-.001);
});

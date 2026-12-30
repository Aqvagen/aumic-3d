import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import * as THREE from '../vendor/three/three.module.js';
import {arrivalDialogueSpeaker,createDialogueActorBinding} from '../src/engine/arrival-dialogue-focus.js';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const source=read('src/engine/camera.js'), CM=JSON.parse(read('assets/data/config.json')).camera;
const DIALOGUES=JSON.parse(read('assets/data/dialogs.json'));
const room=JSON.parse(read('assets/data/world/arrival.json')).rooms.find(r=>r.id==='loc_main');
const npc=room.npcs.find(n=>n.id==='cross');
const talkSource=source.slice(source.indexOf('const talkDelta'),source.indexOf('const returnStart'));
const updateStart=source.indexOf('function updateCamera(dt)');
const updateSource=source.slice(updateStart,source.indexOf('\n}',updateStart)+2);
assert.ok(talkSource.includes('frameArrivalTalk')&&updateSource.includes('frameArrivalTalk'));

function setup(nodeId='cross.registration.hub',heroAt=null,speakerAt=null){
 const v=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
 const camera=new THREE.OrthographicCamera(-13.333,13.333,7.5,-7.5,.1,700);
 camera.zoom=CM.aimZoom;camera.updateProjectionMatrix();
 const authored=Object.fromEntries(room.npcs.map(n=>[n.id,n]));
 const selected=DIALOGUES[nodeId].speaker,actorAt=speakerAt||(selected==='arrival_queue_marek'?room.arrivalQueue.counter:authored[selected]);
 const hero=heroAt?v(heroAt.x,0,heroAt.z):v(actorAt.x,0,actorAt.z+1.1),base=hero.clone().add(v(0,CM.followHeight,0)),head=v(actorAt.x,1.59,actorAt.z);
 camera.position.copy(base).add(v(-8,11,15));camera.lookAt(base);camera.updateMatrixWorld();
 let top=400,reads=0,open=true,observed=null,observeCount=0,disconnects=0,instances=0,observer=null;
 const sheet={classList:{contains:()=>open},get offsetTop(){reads++;return top}};
 class ResizeObserver {
  constructor(fn){instances++;this.fn=fn;observer=this}
  observe(node){observeCount++;observed=node}
  disconnect(){disconnects++;observed=null}
  emit(node=observed){if(node)this.fn([{target:node}])}
 }
 const State={player:{location:'loc_main'},dialogue:{id:nodeId}};
 let cutawayActor=null,passages=0;
 const World={nav:{},interactives:Object.fromEntries(Object.entries(authored).map(([id,n])=>[id,{visible:true,userData:{},position:id===selected?actorAt:id==='arrival_queue_marek'?room.arrivalQueue.counter:n}])),updateCutaway(cam,actors,interaction){cutawayActor=interaction;}};
 const deps={camera,battle:null,photoMode:false,camBound:true,player:{ready:true,root:{position:hero}},party:[],focus:base.clone(),_v:v(),gfx:{},currentSpeed:0,nearestTag:null};
 const controls={target:base.clone(),update(){}};
 const ctx={THREE,CM,DIALOGUES,World,State,deps,controls,ResizeObserver,arrivalDialogueSpeaker,
  clamp:THREE.MathUtils.clamp,up:v(),right:v(),dragging:false,innerWidth:1280,innerHeight:720,
  document:{getElementById:id=>id==='dlg'?sheet:null},inTerminal:()=>State.player.location==='loc_main'&&!deps.battle&&!deps.photoMode,
  crit:null,gradeU:{time:{value:0},resolution:{value:{y:720}}},params:{},lastNav:World.nav,
  panVelocity:v(),prediction:v(),accent:v(),previousHero:hero.clone(),velocity:v(),returning:false,actors:[],scene:{children:[]},framed:null,
  panCamera(){},applyAzimuth(){},applyZoom(){},cancelZoom(){},interruptOrbit(){},framePassage(){passages++;},syncCameraToFocus(){controls.target.copy(deps.focus)}, 
 };
 runInNewContext(talkSource+'\n'+updateSource,ctx);
 const tick=()=>{for(let i=0;i<20;i++)ctx.updateCamera(.1)};
 const projectedY=()=>((1-head.clone().sub(deps.focus).dot(v(0,1,0).applyQuaternion(camera.quaternion))*camera.projectionMatrix.elements[5])*ctx.innerHeight/2);
 const screen=(point)=>{const delta=point.clone().sub(deps.focus),u=v(1,0,0).applyQuaternion(camera.quaternion),y=v(0,1,0).applyQuaternion(camera.quaternion);return {x:(1+delta.dot(u)*camera.projectionMatrix.elements[0])*ctx.innerWidth/2,y:(1-delta.dot(y)*camera.projectionMatrix.elements[5])*ctx.innerHeight/2};};
 return {ctx,State,World,deps,base,controls,tick,projectedY,sheet,screen,get cutawayActor(){return cutawayActor},get passages(){return passages},get reads(){return reads},get instances(){return instances},get observed(){return observed},get observeCount(){return observeCount},get disconnects(){return disconnects},
  resizePanel(n){top=n;observer?.emit()},emitStale(){observer?.emit(sheet)},setOpen(v){open=v}};
}
test('same-node real dialogue panel height change reframes without per-frame measurement or duplicate observer',()=>{
 const a=setup();a.tick();assert.ok(a.projectedY()>30&&a.projectedY()<400-24);
 const shoe=a.screen(new THREE.Vector3(npc.x,0,npc.z));assert.ok(shoe.y<400-24,JSON.stringify(shoe));
 const initialReads=a.reads;
 a.tick();assert.equal(a.reads,initialReads);
 a.resizePanel(160);a.tick();
 assert.ok(a.projectedY()<160-40,'speaker face clears resized panel, not cached y223.2');
 assert.equal(a.reads,initialReads+1);assert.equal(a.instances,1);assert.equal(a.observeCount,1);
 a.tick();assert.equal(a.reads,initialReads+1);
 a.ctx.innerHeight=721;a.tick();assert.equal(a.reads,initialReads+2,'viewport resize also invalidates');
});

test('drag, manual unbinding, close, room change release observation and do not move free camera; re-entry observes once',()=>{
 const a=setup();a.tick();assert.equal(a.observed,a.sheet);
 a.ctx.dragging=true;a.tick();assert.ok(a.deps.focus.distanceTo(a.base)<.01);assert.equal(a.observed,null);
 a.resizePanel(160);a.ctx.dragging=false;a.tick();assert.ok(a.projectedY()<120);assert.equal(a.instances,1);
 a.deps.camBound=false;const manual=a.base.clone().add(new THREE.Vector3(2,0,0));a.controls.target.copy(manual);
 a.tick();assert.ok(a.deps.focus.distanceTo(manual)<.001);assert.equal(a.observed,null);
 a.emitStale();a.tick();assert.ok(a.deps.focus.distanceTo(manual)<.001);
 a.deps.camBound=true;a.tick();assert.equal(a.observed,a.sheet);
 a.State.dialogue=null;a.setOpen(false);a.tick();assert.equal(a.observed,null);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
 a.State.dialogue={id:'cross.registration.hub'};a.setOpen(true);a.tick();assert.equal(a.observed,a.sheet);assert.ok(a.projectedY()<120);
 a.State.player.location='loc_corridor';a.tick();assert.equal(a.observed,null);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
 assert.equal(a.instances,1);
});

test('actual queue conflict follows Marek, not the Cross interaction, and retains the player in the visible frame',()=>{
 const a=setup('arrival_queue.conflict',{x:-1.4787925846047028,z:-6.519826973313271});
 a.deps.nearestTag='cross';a.tick();
 assert.equal(DIALOGUES[a.State.dialogue.id].speaker,'arrival_queue_marek');
 assert.equal(a.cutawayActor,a.World.interactives.arrival_queue_marek);assert.equal(a.passages,0);
 const pos=a.World.interactives.arrival_queue_marek.position;
 const head=new THREE.Vector3(pos.x,1.59,pos.z),hero=a.deps.player.root.position.clone().add(new THREE.Vector3(0,1.59,0));
 const speaker=a.screen(head),player=a.screen(hero);
 assert.ok(speaker.x>0&&speaker.x<a.ctx.innerWidth&&speaker.y>0&&speaker.y<360,JSON.stringify(speaker));
 assert.ok(player.x>0&&player.x<a.ctx.innerWidth&&player.y>0&&player.y<360,JSON.stringify(player));
 a.State.dialogue={id:'act1.intro'};a.tick();assert.equal(a.cutawayActor,null);assert.equal(a.passages,0);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
 a.State.dialogue=null;a.setOpen(false);a.deps.nearestTag=null;a.tick();assert.equal(a.observed,null);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
});

test('ordinary existing Cross, Mira and Vonom dialogues resolve their own actor without stale Cross cutaway',()=>{
 for(const id of ['cross.registration.hub','mira.hub','vonom.hub']){
  const a=setup(id);a.deps.nearestTag='cross';a.tick();assert.equal(a.cutawayActor,a.World.interactives[DIALOGUES[id].speaker]);assert.equal(a.passages,0);
  a.State.dialogue=null;a.deps.nearestTag=null;a.setOpen(false);a.tick();assert.equal(a.observed,null);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
 }
});

test('actual speaker binding releases clicked Cross, turns standing Marek only and restores exact yaw on transition or close',()=>{
 const player={position:{x:-1.4787925846047028,z:-6.519826973313271}};
 const actor=(position,y,seated=false)=>({visible:true,position,rotation:{y},userData:{npcConversation:false,npcSeatedWork:seated,playPeaceful(){this.calls=(this.calls||0)+1;}}});
 const cross=actor({x:0,z:-6.35},0),marek=actor(room.arrivalQueue.counter,Math.PI),mira=actor({x:6.3,z:-7.62},.68,true),vonom=actor({x:-6.87,z:-7.84},2.84);
 const map={cross,arrival_queue_marek:marek,mira,vonom};const binding=createDialogueActorBinding(()=>player);
 const speak=id=>{const talk=arrivalDialogueSpeaker({id},DIALOGUES,map,'loc_main');binding.bind(talk?.actor||null,talk?.speaker==='arrival_queue_marek');};
 speak('cross.registration.hub');assert.equal(cross.userData.npcConversation,true);
 speak('arrival_queue.conflict');assert.equal(cross.userData.npcConversation,false);assert.equal(marek.userData.npcConversation,true);
 assert.equal(marek.rotation.y,Math.atan2(player.position.x-marek.position.x,player.position.z-marek.position.z));
 speak('arrival_queue.return');assert.equal(marek.userData.calls,1);
 speak('mira.hub');assert.equal(marek.userData.npcConversation,false);assert.equal(marek.rotation.y,Math.PI);assert.equal(mira.rotation.y,.68);assert.equal(mira.userData.npcConversation,true);
 speak('vonom.hub');assert.equal(mira.userData.npcConversation,false);assert.equal(vonom.rotation.y,2.84);binding.clear();assert.equal(vonom.userData.npcConversation,false);
 marek.visible=false;speak('arrival_queue.conflict');assert.equal(marek.userData.npcConversation,false);assert.equal(arrivalDialogueSpeaker({id:'arrival_queue.conflict'},DIALOGUES,map,'loc_corridor'),null);
});


test('full visible character envelope clears the real Arrival dialogue panel at 1152x768',()=>{
 const fixtures=[
  ['arrival_queue.conflict',{x:-1.4787842123895774,z:-6.5198353297695695},room.npcs.find(n=>n.id==='arrival_queue_marek'),450],
  ['arrival_queue.conflict',{x:-1.4787842123895774,z:-6.5198353297695695},room.arrivalQueue.counter,450],
  ['mira.hub',{x:5.75,z:-6.6},room.npcs.find(n=>n.id==='mira'),350],
 ];
 for(const [id,hero,actor,top] of fixtures){
  const a=setup(id,hero,actor);
  a.ctx.innerWidth=1152;a.ctx.innerHeight=768;a.resizePanel(top);a.tick();
  for(const point of [hero,actor]){
   const head=a.screen(new THREE.Vector3(point.x,1.59,point.z)),feet=a.screen(new THREE.Vector3(point.x,0,point.z));
   assert.ok(head.y>=29&&feet.y<=top-23,'head/feet '+id+' '+JSON.stringify({head,feet,top}));
   assert.ok(head.x>55&&head.x<1097,'horizontal '+id+' '+JSON.stringify(head));
  }
 }
});
test('scoped compact dialogue and side tutorial leave desktop central toast lane disjoint',()=>{
 const dialogue=read('src/ui2/dialogue.js'),style=read('src/ui2/dialogue.css'),tutorial=read('src/ui2/tutorial.js'),pause=read('src/ui2/pause.css');
 assert.match(dialogue,/arrival-staged',isArrivalFramedSpeaker\(v.speaker,State.player.location\)/);
 assert.match(style,/#dlg\.arrival-staged\{[^}]*max-height:min\(43vh,420px\)/);
 assert.match(tutorial,/card\.dataset\.arrival=String\(state.player.location==='loc_main'\)/);
 assert.match(pause,/width:min\(310px,calc\(50vw - 236px\)\)/);
 for(const width of [1000,1152,1920])assert.ok(16+Math.min(310,width/2-236)<(width-420)/2);
});


test('seated Arrival framing follows the rendered bench mount, not its navigation proxy',()=>{
 const bench=room.objects.find(o=>o.id==='arrival_wait');
 // Exact outer seat and free nav approach from arrivalBenchSlots/chooseSeat.
 const yaw=bench.rotation,slot=.65;
 const seat={x:bench.position.x+slot*Math.cos(yaw),z:bench.position.z-slot*Math.sin(yaw),facing:yaw};
 const approach={x:seat.x+Math.sin(yaw)*1.08,z:seat.z+Math.cos(yaw)*1.08};
 const hero={x:approach.x-.75,z:approach.z};
 for(const [id,node] of [['arrival_queue.after','arrival_queue_marek'],['arrival_officer_clark.hub','guard']]){
  const atMount=setup(id,hero,seat),atProxy=setup(id,hero,approach);
  for(const a of [atMount,atProxy]){
   const data=a.World.interactives[node].userData;
   data.npcSeatPlacement={...seat};data.npcActivity='sit';data.npcMoving=false;
   a.ctx.innerWidth=1152;a.ctx.innerHeight=768;a.resizePanel(420);a.tick();
  }
  assert.ok(atMount.deps.focus.distanceTo(atProxy.deps.focus)<1e-7,id+' camera must target visible mount, independent of capsule');
  const head=atProxy.screen(new THREE.Vector3(seat.x,1.34,seat.z));
  const feet=atProxy.screen(new THREE.Vector3(seat.x,0,seat.z));
  assert.ok(head.y>=29&&feet.y<397,JSON.stringify({id,head,feet}));
 }
});

// Real recorded medbay office-first dialogue: panel top ~=351 of 768px.
// Both heads must remain in view, even though this is not loc_main.
test('medbay long Vonom office dialogue frames both actors and releases focus normally',()=>{
 const medbay=JSON.parse(read('assets/data/world/arrival.json')).rooms.find(r=>r.id==='loc_medbay');
 const v=medbay.npcs.find(n=>n.id==='vonom'),hero={x:17.849546909724463,z:10.561029787550629};
 const a=setup('vonom.office.first',hero,v);a.State.player.location='loc_medbay';a.ctx.innerWidth=1152;a.ctx.innerHeight=768;
 a.resizePanel(351);a.tick();
 const doctor=new THREE.Vector3(v.x,1.59,v.z),head=new THREE.Vector3(hero.x,1.59,hero.z);
 for(const p of [doctor,head]){const q=a.screen(p);assert.ok(q.y>30&&q.y<327,JSON.stringify(q));assert.ok(q.x>0&&q.x<1152,JSON.stringify(q));}
 assert.equal(a.cutawayActor,a.World.interactives.vonom);assert.equal(a.observed,a.sheet);
 a.resizePanel(230);a.tick();for(const p of [doctor,head])assert.ok(a.screen(p).y<206,JSON.stringify(a.screen(p)));
 a.State.dialogue={id:'vonom.office.hub'};a.tick();assert.equal(a.cutawayActor,a.World.interactives.vonom);
 // Keep original interaction/compact-panel behavior scoped to Arrival.
 assert.equal(arrivalDialogueSpeaker(a.State.dialogue,DIALOGUES,a.World.interactives,'loc_medbay'),null);
 assert.equal(arrivalDialogueSpeaker({id:'mira.hub'},DIALOGUES,a.World.interactives,'loc_medbay',{cameraMedbay:true}),null);
 a.ctx.innerWidth=760;a.ctx.innerHeight=400;a.deps.camera.left=-14.25;a.deps.camera.right=14.25;a.deps.camera.updateProjectionMatrix();a.resizePanel(136);a.tick();
 for(const p of [doctor,head]){const q=a.screen(p);assert.ok(q.y>0&&q.y<112&&q.x>0&&q.x<760,JSON.stringify(q));}
 a.State.dialogue=null;a.setOpen(false);a.tick();assert.equal(a.observed,null);assert.ok(a.deps.focus.distanceTo(a.base)<.01);
});

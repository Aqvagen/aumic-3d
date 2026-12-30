import test from 'node:test';
import assert from 'node:assert/strict';
import { createNpcRoutines, createAmbientTalk, interactionAnchor } from '../src/world/npc-routines.js';
import { registerHooks } from 'node:module';
const node = (x,z,tag) => ({position:{x,z},rotation:{y:0},userData:{tag},visible:true});
const make = () => {
  const a=node(0,0,'a'), b=node(4,4,'b');
  const records=[{id:'a',routine:{speed:1,delay:0,points:[{x:2,z:0,wait:1},{x:0,z:0,wait:1}]}},{id:'b'}];
  const routines=createNpcRoutines(records,{a,b});
  let calls=0;
  const nav={strictRoute:(_,to)=>(calls++,[{x:to.x,z:to.z}]),resolve:(_,p)=>p};
  return {a,b,routines,nav,calls:()=>calls,records};
};
const tick=(r,nav,secs,ctx={})=>{for(let i=0;i<Math.round(secs*20);i++)r.update(.05,nav,ctx);};
test('work anchors respect authored facing, seat reach, interruption and gesture type',()=>{
  const a=node(0,0,'a'), b=node(1,0,'b'), front=node(0,1,'desk'), back=node(0,-.5,'terminal');
  front.userData.interactionAnchor=interactionAnchor({kind:'grailtool_bench'});
  back.userData.interactionAnchor=interactionAnchor({type:'terminal'});
  const record={id:'a',routine:{delay:0,points:[{x:0,z:0,facing:0,activity:'work',wait:2}]}};
  const r=createNpcRoutines([record],{a,back,front}),nav={strictRoute:(_,p)=>[p]};
  tick(r,nav,.2);
  assert.equal(a.userData.npcAnchor.kind,'workbench');
  assert.equal(a.userData.npcCarried,'tool');
  tick(r,nav,.2,{paused:true});
  assert.equal(a.userData.npcAnchor,null); assert.equal(a.userData.npcCarried,null);
  record.routine.points[0].activity='sit';
  front.userData.interactionAnchor=interactionAnchor({type:'chair'});
  tick(createNpcRoutines([record],{a,front}),nav,.2);
  assert.equal(a.userData.npcActivity,'idle');
  front.position.z=.4;
  tick(createNpcRoutines([record],{a,front}),nav,.2);
  assert.equal(a.userData.npcActivity,'sit');
  const talk=createAmbientTalk([{id:'g',participants:['a','b'],lines:[{speaker:'b',gesture:'shake'}]}],{a,b});
  talk.update(.1,{listener:a.position});assert.equal(b.userData.npcGestureKind,'shake');
});

test('per-actor sockets, late GLB, independent support target and bounded reversible IK',async t=>{
  const hook=registerHooks({resolve(spec,ctx,next){
    const path=spec==='three'?'three/three.module.js':spec.startsWith('three/addons/')?spec.slice(6):'';
    return path?{url:new URL('../vendor/'+path,import.meta.url).href,shortCircuit:true}:next(spec,ctx);
  }});
  t.after(()=>hook.deregister());
  const T=await import('three');
  const { GLTFLoader }=await import('three/addons/loaders/GLTFLoader.js');
  const { createCharacterSockets }=await import('../src/world/character-sockets.js');
  const load=t.mock.method(GLTFLoader.prototype,'loadAsync',async()=>({scene:new T.Group()}));
  function rig(supportIK) {
    const model=new T.Group(), bones={};
    model.scale.setScalar(.01); model.rotation.y=.3;
    for(const name of ['leftarm','leftforearm','lefthand','righthand']) bones[name]=new T.Bone();
    model.add(bones.leftarm,bones.righthand);
    bones.leftarm.add(bones.leftforearm);bones.leftforearm.add(bones.lefthand);
    bones.leftforearm.position.set(25,-10,0); bones.lefthand.position.set(25,10,0);
    const sockets=createCharacterSockets({findBone:key=>bones[key],model,def:{supportIK}});
    sockets.setEquipment('pulserifle','glasshot');sockets.setCombat(true);
    return {sockets,...bones};
  }
  const a=rig(true),b=rig(false);
  assert.equal(b.sockets.setEquipment('pulserifle','glasshot','handL'),'pistol');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(load.mock.callCount(),1);
  assert.equal(b.righthand.children[0].name,'socket:pistol');
  assert.equal(a.righthand.children[0].name,'socket:rifle');
  const location=joint=>joint.getWorldPosition(new T.Vector3());
  assert.ok(a.sockets.muzzleWorld().distanceTo(location(a.righthand))<1);
  assert.equal(b.sockets.gripError(),null);
  assert.equal(a.sockets.solvePose('aim'),false); // target outside joint limits
  const toWrist=location(a.lefthand).sub(a.sockets.gripTargetWorld());
  a.righthand.position.copy(toWrist.applyAxisAngle(new T.Vector3(0,1,0),-.3).multiplyScalar(100));
  a.righthand.position.y+=3;
  assert.ok(Math.abs(a.sockets.gripError()-.03)<1e-6);
  const pose=a.leftarm.quaternion.clone(), finger=location(a.righthand);
  for (const state of ['aim','fire','fireCrouch']) {
    assert.equal(a.sockets.solvePose(state),true);
    assert.ok(a.sockets.gripError()<1e-6);
    assert.ok(finger.distanceTo(location(a.righthand))<1e-6);
    assert.equal(a.leftforearm.position.x,25);
  }
  a.sockets.restorePose();
  assert.ok(a.leftarm.quaternion.equals(pose));
  a.righthand.position.x+=500;
  assert.equal(a.sockets.solvePose('fire'),false);
  assert.ok(a.leftarm.quaternion.equals(pose));
  a.sockets.setCarried('medkit');
  assert.equal(a.sockets.muzzleWorld(),null);
  a.sockets.setCombat(false);
  assert.equal(a.righthand.children[0].name,'socket:medkit');
  a.sockets.setCarried(null);
  assert.equal(a.righthand.children.length,0);
  a.sockets.dispose();b.sockets.dispose();
  assert.equal(b.righthand.children.length,0);
});
test('NPCs only move when opted in, walk then pause, reuse path',()=>{
  const {a,b,routines,nav,calls}=make(); assert.equal(routines.count,1);
  tick(routines,nav,1);assert.ok(Math.abs(a.position.x-1)<.001);assert.equal(a.userData.npcMoving,true);assert.equal(calls(),1);
  tick(routines,nav,1);assert.equal(a.position.x,2);assert.equal(a.userData.npcMoving,false);assert.deepEqual(b.position,{x:4,z:4});
  tick(routines,nav,1.5);assert.ok(a.position.x<2&&a.position.x>1);assert.equal(calls(),2);
});
test('NPC stops for approach, dialogue or combat and resumes the same route',()=>{
  const {a,routines,nav,calls}=make();tick(routines,nav,.5);const x=a.position.x;
  tick(routines,nav,2,{target:'a'});assert.equal(a.position.x,x);assert.equal(a.userData.npcMoving,false);
  tick(routines,nav,2,{paused:true});assert.equal(a.position.x,x);
  tick(routines,nav,.5);assert.ok(a.position.x>x);assert.equal(calls(),1);
});
test('NPC waits on blocked routes and does not force movement through a collider or actor',()=>{
  const {a,routines,nav,calls}=make();tick(routines,{strictRoute:()=>null},.5);assert.equal(a.position.x,0);
  tick(routines,nav,3,{positions:[{x:.5,z:0}]});assert.equal(a.position.x,0);assert.equal(a.userData.npcMoving,false);
  tick(routines,nav,.5);assert.ok(a.position.x>0);const x=a.position.x;
  tick(routines,{...nav,resolve:(_,p)=>({...p,x:p.x+.2})},.5);assert.equal(a.position.x,x);assert.equal(a.userData.npcMoving,false);assert.ok(calls()<5);
});
test('NPC absent due to quest state is not spawned by routines',()=>{
  const {records,b}=make();assert.equal(createNpcRoutines(records,{b}).count,0);
});

test('routine flags gate movements and inspection pose is cleared on interruption',()=>{
 const a=node(0,0,'a');const records=[{id:'a',routine:{requiresFlag:'rescue',delay:0,points:[{x:0,z:0,wait:2,activity:'inspect'}]}}];
 const r=createNpcRoutines(records,{a}),nav={strictRoute:(_,p)=>[p],resolve:(_,p)=>p};
 tick(r,nav,1);assert.equal(a.userData.npcActivity,'idle');
 tick(r,nav,.2,{flags:{rescue:true}});assert.equal(a.userData.npcActivity,'inspect');
 tick(r,nav,.2,{paused:true});assert.equal(a.userData.npcActivity,'idle');
 tick(r,nav,.2,{flags:{rescue:true}});assert.equal(a.userData.npcActivity,'inspect');
});
test('ambient scene checks flags, witnesses, speaker and player proximity; interruption cancels',()=>{
 const a=node(0,0,'a'),b=node(2,0,'b');const record={id:'talk',participants:['a','b'],requiresFlag:'done',lines:[{speaker:'a',text:'one'},{speaker:'b',text:'two'}]};
 const t=createAmbientTalk([record],{a,b}); const ctx={flags:{done:true},listener:{x:0,z:1}};
 t.update(.1,{...ctx,flags:{}});assert.equal(t.caption(),null);
 t.update(1.1,{...ctx,blockedBetween:()=>true});assert.equal(t.caption(),null);
 t.update(1.1,{...ctx,listener:{x:40,z:40}});assert.equal(t.caption(),null);
 t.update(1.1,ctx);assert.equal(t.caption().text,'one');assert.equal(t.partner(a),b);
 t.update(4.3,ctx);assert.equal(t.caption().text,'two');
 t.update(.1,{...ctx,target:'b'});assert.equal(t.caption(),null);assert.equal(t.partner(a),null);
 t.update(1.1,ctx);assert.equal(t.caption(),null);assert.equal(createAmbientTalk([record],{a}).count,0);
});

test('authored ambient consequences use actual quest projection and translated lines',async()=>{
 const {readFileSync}=await import('node:fs');const {projectArrivalNPCs}=await import('../src/core/arrival-world.js');
 const root=new URL('../',import.meta.url);const rooms=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',root),'utf8')).rooms;
 const lang=JSON.parse(readFileSync(new URL('assets/data/lang/ru/dialogues.json',root),'utf8'));
 for(const room of rooms)for(const scene of room.ambient||[]){
   assert.ok(scene.participants.every(id=>room.npcs.some(n=>n.id===id)));
   assert.ok(scene.lines.every(l=>scene.participants.includes(l.speaker)&&typeof lang[l.text]==='string'));
 }
 const room=rooms.find(r=>r.id==='loc_cargo_warehouse');
 for(const [flags,wanted] of [[{f_sq01_manager_removed:true,f_sq01_resolved:true},'warehouse_manager_removed'],[{f_sq01_workers_removed:true,f_sq01_resolved:true},'warehouse_workers_removed']]){
   const selected=projectArrivalNPCs(room,flags,true);const props=Object.fromEntries(selected.map((n,i)=>[n.id,node(i,0,n.id)]));
   const t=createAmbientTalk(room.ambient,props);t.update(.1,{flags,listener:{x:1,z:1}});
   assert.ok(t.caption(),wanted);assert.equal(t.caption().text,room.ambient.find(s=>s.id===wanted).lines[0].text);
 }
});

test('Consecutive waypoints do not reset walking; ambient lines request the approved default talk once',()=>{
 const a=node(0,0,'a'),b=node(4,4,'b');
 const r=createNpcRoutines([{id:'a',routine:{delay:0,speed:1,points:[{x:2,z:0,wait:1}]}}],{a,b});
 const nav={strictRoute:()=>[{x:0,z:0},{x:.5,z:0},{x:.5,z:0},{x:1,z:0},{x:2,z:0}],resolve:(_,p)=>p};
 tick(r,nav,.05);assert.equal(a.userData.npcMoving,true);
 for(let i=0;i<35;i++){r.update(.05,nav,{});assert.equal(a.userData.npcMoving,true);assert.ok(a.userData.npcMoveSpeed>0);}
 b.position={x:.5,z:.5};const talk=createAmbientTalk([{id:'quiet',participants:['a','b'],lines:[{speaker:'a',text:'hello'}]}],{a,b});
 talk.update(.1,{listener:a.position});
 assert.equal(a.userData.npcGestureKind,'talkStand');
 assert.equal(a.userData.npcGesture,1);
 for(let i=0;i<10;i++)talk.update(.1,{listener:a.position});
 assert.equal(a.userData.npcGesture,1,'one cue per spoken line, not a reset every frame');
});

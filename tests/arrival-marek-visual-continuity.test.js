import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync,existsSync,openSync,readSync,closeSync} from 'node:fs';
const ROOT=new URL('../',import.meta.url);
const MATS=JSON.parse(readFileSync(new URL('assets/data/materials.json',ROOT),'utf8'));
registerHooks({
  resolve(spec, context, next) {
    if (spec === 'three') return { url: new URL('vendor/three/three.module.js', ROOT).href, shortCircuit: true };
    if (spec.startsWith('three/addons/')) {
      return { url: new URL('vendor/addons/' + spec.slice('three/addons/'.length), ROOT).href, shortCircuit: true };
    }
    return next(spec, context);
  }
});

/* ── заглушка канваса: 2d-контекст, у которого есть любые методы ────────── */
const GRADIENT = { addColorStop() {} };
function ctxOf() {
  const own = {};
  return new Proxy(own, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => GRADIENT;
      if (key === 'measureText') return () => ({ width: 8 });
      if (key === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      /* нормал-мапы читают карту высоты через getImageData и пишут через
         createImageData: заглушка отдаёт те же 4 байта, картинка не нужна */
      if (key === 'createImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => {};
    },
    set(target, key, value) { target[key] = value; return true; }
  });
}
/* Document в Node нет, а боевой код его спрашивает (канвас текстур, i18n на
   загрузке): заглушка отдаёт пустые выборки и 2d-контекст, который ничего не
   рисует. Проверяются поля узлов и клонов, а не картинка. */
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxOf() }),
  querySelectorAll: () => [],
  querySelector: () => null,
  getElementById: () => null,
  addEventListener() {},
  documentElement: {}
};

const THREE = await import('three');
const { buildRoom } = await import('../src/world/builder.js');
const { setupLighting3 } = await import('../src/world/lighting3.js');
const PALETTE = {
  metal: MATS.palette.ship, panel: MATS.palette.neonDark, accent: MATS.palette.amber,
  light: MATS.palette.lampSoft, grime: MATS.palette.black
};

/* комната без геометрии: пол и стены в этих проверках не нужны */
function roomWith(objects) {
  return { id: 'test', rect: { x: 0, z: 0, w: 0, d: 0 }, h: 0, objects: objects || [] };
}

test('Arrival staging through room callbacks: handoff, desk interruption, seated dialogue and alarm',async t=>{
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js');
 for(const Loader of [GLTFLoader,FBXLoader])t.mock.method(Loader.prototype,'loadAsync',()=>new Promise(()=>{}));
 const {createArrivalQueue}=await import('../src/world/arrival-queue.js');
 const {createArrivalStaging}=await import('../src/world/arrival-staging.js');
 const {createNpcRoutines,interactionAnchor}=await import('../src/world/npc-routines.js');
 const {createDialogueActorBinding}=await import('../src/engine/arrival-dialogue-focus.js');
 const room=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_main');
 const npcs=room.npcs.filter(n=>['cross','mira','vonom','emil_sato','arrival_queue_marek'].includes(n.id));
 const {props,updatables}=buildRoom({...roomWith(room.objects.filter(o=>o.id==='main_term')),id:'loc_main',npcs},PALETTE,THREE);
 const {cross,mira,vonom,emil_sato:emil,arrival_queue_marek:marek}=props;
 const ctl=n=>n.userData.npcBattleActor;
 const gestures=[];
 for(const {id} of npcs){
   const c=ctl(props[id]);t.after(()=>c.dispose());
   c.ready=true;c.model=new THREE.Group();c.root.add(c.model);
   const spine=new THREE.Bone(),neck=new THREE.Bone();
   spine.name='mixamorig:Spine1';neck.name='mixamorig:Neck';
   c.model.add(spine);spine.add(neck);
   if(id==='emil_sato'){
     const bone=(parent,name,x,y,z)=>{
       const b=new THREE.Bone();b.name='mixamorig:'+name;b.position.set(x,y,z);parent.add(b);return b;
     };
     const back=bone(c.model,'Spine',0,.94,0);
     for(const side of ['Left','Right']){
       const arm=bone(back,side+'Arm',side==='Left' ? .15 : -.15,.43,0);
       const elbow=bone(arm,side+'ForeArm',0,-.30,.12);
       bone(elbow,side+'HandIndex4',0,-.12,.40);
     }
   }
   c.act=name=>gestures.push([id,name]);
 }
 assert.ok(props.main_term.userData.arrivalKeys);
 for(const o of room.objects.filter(o=>o.assembly==='exam_console')){
   const n=props[o.id]=new THREE.Group();n.position.set(o.position.x,0,o.position.z);
   n.userData.interactionAnchor=interactionAnchor(o);
 }
 const q=createArrivalQueue(room,props),stage=createArrivalStaging(room,props,q);
 const routines=createNpcRoutines(npcs.filter(n=>!q.actors.has(n.id)),props);
 const player=new THREE.Group();player.position.set(0,0,-2);
 const nav={strictRoute:(p,to)=>[{...to}],resolve:(_,to)=>to};
 const flags={},ctx={flags,listener:player.position,onQueueFact:k=>flags[k]=true};
 const dialogue=createDialogueActorBinding(()=>player);
 const tick=(count=1)=>{for(let i=0;i<count;i++){
   routines.update(.05,nav,ctx);q.update(.05,nav,ctx);stage(.05,ctx);
   for(const cb of updatables)cb(.05);
 }};
 const turn=n=>ctl(n).model.getObjectByName('mixamorig:Neck').quaternion;
 const identity=new THREE.Quaternion();
 tick(4);assert.ok(turn(cross).angleTo(identity)>.04);
 tick(15);assert.ok(turn(emil).angleTo(identity)>.03);
 tick(205);
 assert.equal(flags.f_arrival_queue_first_done,true);
 assert.equal(ctl(emil).locomotion,'terminalCode');
 const keys=props.main_term.userData.arrivalKeys;
 const atDesk=ctl(emil).root.getWorldPosition(new THREE.Vector3());
 assert.ok(Math.abs(atDesk.z-keys.z-.55)<.01);
 assert.ok(Math.abs(emil.position.z-room.arrivalQueue.firstTerminal.z)<.05);
 for(const side of ['Left','Right']){
   const tip=ctl(emil).model.getObjectByName('mixamorig:'+side+'HandIndex4').getWorldPosition(new THREE.Vector3());
   assert.ok(Math.abs(tip.y-keys.y)<.015&&tip.z>=keys.back-.01&&tip.z<=keys.front+.01,JSON.stringify(tip));
   assert.ok(tip.x>=keys.left-.01&&tip.x<=keys.right+.01);
 }
 assert.equal(ctl(vonom).locomotion,'terminalCode');
 assert.equal(ctl(mira).locomotion,'typing');
 assert.ok(turn(cross).angleTo(identity)>.28,'checking the counter during verification');
 assert.ok(Math.cos(emil.rotation.y)<-.99&&Math.cos(marek.rotation.y)<-.99);
 const marekYaw=marek.rotation.y;
 player.position.set(-1.48,0,-6.52);ctx.paused=true;
 dialogue.bind(marek,true,'arrival_queue.conflict');
 assert.equal(marek.rotation.y,marekYaw,'dialogue never snaps the queue capsule');
 tick();
 const firstTurn=Math.abs(ctl(marek).root.rotation.y);
 assert.ok(firstTurn>0&&firstTurn<=.241,'bounded first step toward Noah');
 tick(9);assert.equal(ctl(vonom).locomotion,'terminalCode');
 assert.ok(Math.abs(ctl(marek).root.rotation.y)>firstTurn);
 assert.ok(gestures.some(([id,a])=>id==='arrival_queue_marek'&&a==='talkStand'));
 assert.ok(Math.abs(dialogue.faceSpeaker(.05))<=.301);
 for(let i=0;i<20;i++)dialogue.faceSpeaker(.05);
 assert.ok(Math.abs(player.rotation.y-Math.atan2(marek.position.x-player.position.x,marek.position.z-player.position.z))<1e-7);
 const lookAtPlayer=marek.userData.arrivalStage.yaw;
 flags.f_arrival_queue_done=true;
 dialogue.bind(marek,true,'arrival_queue.pressure_fail');tick(12);
 assert.equal(marek.userData.arrivalStage.yaw,lookAtPlayer);
 assert.ok(marek.userData.arrivalStage.pitch<0);
 dialogue.bind(marek,true,'arrival_queue.pressure_success');tick(4);
 assert.equal(marek.userData.arrivalStage.yaw,lookAtPlayer);
 tick(6);assert.ok(Math.abs(marek.userData.arrivalStage.yaw)<.01);
 delete flags.f_arrival_queue_done;
 const chair=mira.userData.npcSeatedWork,origin=mira.position.clone();
 player.position.set(7,0,-6.7);dialogue.bind(mira,false,'mira.hub');tick(12);
 assert.equal(marek.rotation.y,marekYaw);
 assert.equal(ctl(mira).locomotion,'sit');
 const at=ctl(mira).root.getWorldPosition(new THREE.Vector3());
 assert.ok(Math.hypot(at.x-chair.x,at.z-chair.z)<1e-7);
 assert.ok(turn(mira).angleTo(identity)>.4);
 const still=turn(mira).clone();tick(15);assert.ok(turn(mira).angleTo(still)<1e-6);
 dialogue.bind(mira,false,'mira.hub');tick();
 assert.equal(gestures.filter(([id,a])=>id==='mira'&&a==='sitTalk').length,1);
 for(let i=0;i<16;i++)dialogue.faceSpeaker(.05);
 assert.ok(Math.abs(player.rotation.y-Math.atan2(chair.x-player.position.x,chair.z-player.position.z))<1e-7);
 player.position.set(-6.5,0,-6.4);dialogue.bind(vonom,false,'vonom.hub');tick(16);
 const patientYaw=vonom.userData.arrivalStage.yaw;
 dialogue.bind(vonom,false,'vonom.medcheck.start');tick(12);
 assert.ok(vonom.userData.arrivalStage.pitch>.2);
 assert.ok(Math.abs(vonom.userData.arrivalStage.yaw-patientYaw)>.1);
 dialogue.bind(vonom,false,'vonom.medcheck.core');tick(12);
 assert.equal(vonom.userData.arrivalStage.pitch,0);
 assert.ok(Math.abs(vonom.userData.arrivalStage.yaw-patientYaw)<.001);
 assert.equal(ctl(mira).locomotion,'typing');assert.ok(mira.position.equals(origin));
 assert.ok(turn(mira).equals(identity));assert.ok(Math.abs(ctl(vonom).root.rotation.y)>1);
 dialogue.clear();ctx.paused=false;tick(17);
 assert.equal(ctl(vonom).locomotion,'terminalCode');assert.equal(ctl(vonom).root.rotation.y,0);
 assert.equal(dialogue.faceSpeaker(.05),undefined);
 // Close before the doctor has finished turning. No deferred gesture at work.
 const count=gestures.length;
 ctx.paused=true;dialogue.bind(vonom,false,'vonom.hub');tick();dialogue.clear();
 ctx.paused=false;tick(12);
 assert.equal(gestures.length,count);assert.equal(ctl(vonom).locomotion,'terminalCode');
 // Replacing the model must detach the old overlay and bind the new bones.
 ctx.paused=true;dialogue.bind(cross,false,'cross.hub');tick(10);
 const oldNeck=turn(cross),c=ctl(cross);
 assert.ok(oldNeck.angleTo(identity)>.1);
 c.root.remove(c.model);c.model=c.model.clone();c.root.add(c.model);
 c.model.traverse(b=>b.quaternion.identity());
 tick(8);assert.ok(oldNeck.equals(identity));assert.ok(turn(cross).angleTo(identity)>.1);
 const cues=kind=>gestures.filter(([id,a])=>id==='cross'&&a===kind).length;
 const presses=cues('pressButton');
 dialogue.bind(cross,false,'cross.registration.verify');tick(3);
 assert.ok(cross.userData.arrivalStage.pitch>0);
 dialogue.bind(cross,false,'cross.registration.hub');tick(9);
 assert.equal(cues('pressButton'),presses,'skipping the check cancels the cue');
 dialogue.bind(cross,false,'cross.registration.verify');tick(20);
 assert.equal(cues('pressButton'),presses+1);
 assert.equal(cross.userData.arrivalStage.pitch,0);
 const nods=cues('agree');
 dialogue.bind(cross,false,'cross.registration.setup_helped');tick(12);
 assert.equal(cues('agree'),nods+1);
 dialogue.bind(cross,false,'cross.registration.hub');tick(4);
 dialogue.bind(cross,false,'cross.registration.setup_self');tick(12);
 assert.equal(cues('agree'),nods+1,'one acknowledgement across both setup branches');
 const points=cues('point');
 for(const [person,sign] of [['vonom',-1],['mira',1]]){
   dialogue.bind(cross,false,'cross.registration.route_'+person);tick(14);
   assert.equal(Math.sign(cross.userData.arrivalStage.yaw),sign);
   tick(20);
 }
 assert.equal(cues('point'),points+2);
 dialogue.bind(cross,false,'cross.registration.verify');tick(3);
 ctx.arrivalAlarm={stage:'deploying'};tick(8);
 assert.equal(cross.userData.arrivalStage,null);
 assert.equal(cues('pressButton'),presses+1);
 delete ctx.arrivalAlarm;
 dialogue.clear();ctx.paused=false;
 props.main_term.visible=false;tick(12);assert.equal(ctl(emil).locomotion,'idle');
 assert.ok(ctl(emil).root.position.length()<.001);
 assert.ok(ctl(emil).model.getObjectByName('mixamorig:Spine').quaternion.equals(identity));
 props.main_term.visible=true;tick(12);assert.equal(ctl(emil).locomotion,'terminalCode');
 flags.f_arrival_queue_wait=true;player.position.set(0,0,-2);tick(104);
 assert.ok(flags.f_arrival_queue_done);assert.equal(q.caption().text,'dlg.arrival_queue.second_done');
 const previous=marek.position.clone();tick(4);assert.ok(marek.position.distanceTo(previous)>.1);
 tick(32);assert.equal(q.caption(),null);
 ctx.arrivalBattleActive=true;stage(.05,ctx);
 for(const {id} of npcs)assert.equal(props[id].userData.arrivalStage,null);
 assert.equal(createArrivalStaging({...room,id:'loc_corridor'},props,q),null);
});

test('ARR-D30-CLIPS-A02: real Cross controller cancels started pressButton/point on alarm and keeps combat motion available',async t=>{
 const {header}=await import('../tools/rig-structure-audit.mjs');
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {CHARACTERS}=await import('../src/data.js');
 const PEACEFUL=(await import('../assets/data/peaceful-animations.json',{with:{type:'json'}})).default;
 const {createArrivalStaging}=await import('../src/world/arrival-staging.js');
 const {createNpcRoutines}=await import('../src/world/npc-routines.js');
 const {createDialogueActorBinding}=await import('../src/engine/arrival-dialogue-focus.js');
 const crossDef=CHARACTERS.cross;
 const tag='?qa=arr-d30-clips-a02';
 const modelFile=crossDef.model.url;
 const libraryFile=crossDef.clipLibrary;
 const saved={url:crossDef.model.url,library:crossDef.clipLibrary,anims:{...crossDef.anims},peaceful:PEACEFUL.library};
 const withTag=spec=>{const [file,id]=String(spec).split('#');return file+tag+(id?'#'+id:'');};
 const rig=(doc,proxy=false)=>{
   const bones=new Set(doc.skins?.flatMap(s=>s.joints)||[]);
   const nodes=doc.nodes.map((n,i)=>{
     const o=bones.has(i)?new THREE.Bone():new THREE.Object3D();
     o.name=THREE.PropertyBinding.sanitizeNodeName(n.name||'');
     if(n.matrix)o.matrix.fromArray(n.matrix).decompose(o.position,o.quaternion,o.scale);
     else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale);}
     return o;
   });
   doc.nodes.forEach((n,i)=>(n.children||[]).forEach(j=>nodes[i].add(nodes[j])));
   const g=new THREE.Group();doc.scenes[doc.scene??0].nodes.forEach(i=>g.add(nodes[i]));
   if(proxy){const m=new THREE.Mesh(new THREE.BoxGeometry(1,1.8,1),new THREE.MeshBasicMaterial());m.position.y=.9;g.add(m);}
   return g;
 };
 const clips=(file,doc,names)=>{
   const fd=openSync(file,'r');
   try{
     const h=Buffer.alloc(20);readSync(fd,h);const bin=28+h.readUInt32LE(12);
     const values=i=>{
       const a=doc.accessors[i],b=doc.bufferViews[a.bufferView],n={SCALAR:1,VEC3:3,VEC4:4}[a.type];
       assert.equal(a.componentType,5126);assert(!a.sparse&&(!b.byteStride||b.byteStride===n*4));
       const raw=Buffer.alloc(a.count*n*4);assert.equal(readSync(fd,raw,0,raw.length,bin+(b.byteOffset||0)+(a.byteOffset||0)),raw.length);
       return Float32Array.from({length:a.count*n},(_,j)=>raw.readFloatLE(j*4));
     };
     return doc.animations.filter(a=>names.includes(a.name)).map(a=>new THREE.AnimationClip(a.name,-1,a.channels.map(c=>{
       const s=a.samplers[c.sampler],p={rotation:'quaternion',translation:'position',scale:'scale'}[c.target.path],C=p==='quaternion'?THREE.QuaternionKeyframeTrack:THREE.VectorKeyframeTrack;
       return new C(THREE.PropertyBinding.sanitizeNodeName(doc.nodes[c.target.node].name)+'.'+p,values(s.input),values(s.output),s.interpolation==='STEP'?THREE.InterpolateDiscrete:THREE.InterpolateLinear);
     })));
   }finally{closeSync(fd);}
 };
 const targetFile=modelFile,libraryTarget=libraryFile;
 const targetDoc=header(targetFile),sourceDoc=header(libraryTarget);
 const clipNames=[...new Set([...Object.values(crossDef.anims).map(a=>a.split('#')[1]),'peace_press_button','peace_point','peace_agree','cover_idle','fire'])];
 const shared=clips(libraryTarget,sourceDoc,clipNames);
 assert.equal(shared.length,clipNames.length);
 t.mock.method(GLTFLoader.prototype,'loadAsync',async p=>{
   const file=String(p).split('?')[0];
   if(file===targetFile)return {scene:rig(targetDoc,true),animations:[]};
   if(file===libraryTarget)return {scene:rig(sourceDoc),animations:shared};
   throw Error('Unexpected asset '+p);
 });
 crossDef.model.url=modelFile+tag;
 crossDef.clipLibrary=libraryFile+tag;
 for(const key of Object.keys(crossDef.anims))crossDef.anims[key]=withTag(saved.anims[key]);
 PEACEFUL.library=saved.peaceful+tag;
 try{
   const room=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_main');
   const npc=room.npcs.find(n=>n.id==='cross');
   const {props,updatables}=buildRoom({...roomWith([]),id:'loc_main',npcs:[npc]},PALETTE,THREE);
   const cross=props.cross,c=cross.userData.npcBattleActor;
   t.after(()=>c.dispose());
   await new Promise(resolve=>{if(c.ready)resolve();else c.onReady=()=>resolve();});
   assert.equal(c.kind,'fbx');assert.equal(c.ready,true);
   for(const name of ['pressButton','point','fire','cover'])assert.ok(c.impl.hasMotion(name),name+' real action exists');
   createNpcRoutines([npc],props);
   // A visible colleague that only supplies the route target for the point cue.
   props.mira=new THREE.Group();props.mira.position.set(3,0,-5);
   const player=new THREE.Group();player.position.set(0,0,-2);
   const ctx={flags:{},listener:player.position};
   const stage=createArrivalStaging(room,props,null);
   const dialogue=createDialogueActorBinding(()=>player);
   const tick=(n=1)=>{for(let i=0;i<n;i++){stage(.05,ctx);for(const cb of updatables)cb(.05);}};
   dialogue.bind(cross,false,'cross.registration.verify');
   let started=false;
   for(let i=0;i<30&&!started;i++){tick();started=c.motionState==='pressButton';}
   assert.ok(started,'staging starts real pressButton through builder');
   const pressToken=c.motionToken;
   assert.ok(Number.isFinite(pressToken)&&c.motionProgress<.8,'pressButton has started but not finished');
   ctx.arrivalAlarm={stage:'deploying'};tick();
   assert.equal(cross.userData.arrivalStage,null);
   assert.equal(c.motionState,'idle','alarm cancels the already-started pressButton');
   assert.equal(c.motionToken,null);
   tick(8);assert.equal(c.motionState,'idle');
   delete ctx.arrivalAlarm;tick(20);
   assert.ok(cross.userData.arrivalStage,'staging is active again after the alarm');
   assert.equal(c.motionState,'idle','pressButton does not return after the alarm ends');
   assert.equal(c.motionToken,null);
   dialogue.clear();tick();
   dialogue.bind(cross,false,'cross.registration.route_mira');
   let pointing=false;
   for(let i=0;i<40&&!pointing;i++){tick();pointing=c.motionState==='point';}
   assert.ok(pointing,'staging starts real point through builder');
   const pointToken=c.motionToken;
   assert.notEqual(pointToken,pressToken);
   assert.ok(c.motionProgress<.8,'point has started but not finished');
   ctx.arrivalAlarm={stage:'deploying'};tick();
   assert.equal(c.motionState,'idle','alarm cancels the already-started point');
   assert.equal(c.motionToken,null);
   delete ctx.arrivalAlarm;tick(16);
   assert.equal(c.motionState,'idle','point does not return after the alarm ends');
   dialogue.clear();tick();
   // Combat can take ownership before the staging callback sees the alarm.
   dialogue.bind(cross,false,'cross.registration.verify');
   for(let i=0;i<30&&c.motionState!=='pressButton';i++)tick();
   assert.equal(c.motionState,'pressButton');
   const staleToken=c.motionToken;
   assert.ok(Number.isFinite(staleToken));
   assert.ok(c.act('fire')>0);
   const combatToken=c.motionToken;
   assert.notEqual(combatToken,staleToken);
   ctx.arrivalAlarm={stage:'deploying'};tick();
   assert.equal(cross.userData.arrivalStage,null);
   assert.equal(c.motionState,'fire','stale gesture cleanup must preserve combat fire');
   assert.equal(c.motionToken,combatToken);
   dialogue.clear();tick(80);
   delete ctx.arrivalAlarm;tick();
   // The cancelled staged shot must not hold a combat pose or combat action out.
   c.setLocomotion('cover');
   assert.equal(c.motionState,'cover','combat cover pose starts after the cancelled gesture');
   assert.ok(c.act('fire')>0);assert.equal(c.motionState,'fire');
 }finally{
   crossDef.model.url=saved.url;crossDef.clipLibrary=saved.library;
   for(const key of Object.keys(saved.anims))crossDef.anims[key]=saved.anims[key];
   PEACEFUL.library=saved.peaceful;
 }
});

test('ARR-MAREK-LOOK-CONTINUITY-02: actual peaceful and hostile builders choose the same non-Noah model',async t=>{
 const {CHARACTERS,LEGACY_NOA_COPY}=await import('../src/data.js');
 const {planArrivalSecurity}=await import('../src/core/arrival-security.js');
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js');
 // Real room and controller construction; block asset I/O only, inspecting
 // selected URL synchronously before model decode (no renderer/texture loads).
 t.mock.method(GLTFLoader.prototype,'loadAsync',()=>new Promise(()=>{}));
 t.mock.method(FBXLoader.prototype,'loadAsync',()=>new Promise(()=>{}));
 const room=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_main');
 const ids=['mira','arrival_queue_marek','emil_sato','cross','vonom','guard','arrival_patrol_b'];
 const built=buildRoom({...roomWith([]),id:'loc_main',npcs:room.npcs.filter(n=>ids.includes(n.id))},PALETTE,THREE);
 t.after(()=>{for(const id of ids)built.props[id]?.children.find(n=>n.userData.ctl)?.userData.ctl.dispose();});
 assert.equal(LEGACY_NOA_COPY.model.url,'./assets/models/GG_FULL_ANIM.glb');
 const {MAREK_PROTOTYPE1_RUNTIME,EMIL_PROTOTYPE1_RUNTIME}=await import('../src/world/npc-run-motion.js');
 assert.equal(CHARACTERS.arrival_queue_marek.model.url,MAREK_PROTOTYPE1_RUNTIME);
 assert.equal(CHARACTERS.emil_sato.model.url,EMIL_PROTOTYPE1_RUNTIME);
 assert.notEqual(MAREK_PROTOTYPE1_RUNTIME,EMIL_PROTOTYPE1_RUNTIME);
 for(const id of ['arrival_queue_marek','emil_sato'])assert(!CHARACTERS[id].player&&!CHARACTERS[id].weapon);
 for(const id of ids){
  const peaceful=built.props[id].children.find(n=>n.userData.ctl)?.userData.ctl;
  assert.ok(peaceful,id+' peaceful controller');
  const plan=planArrivalSecurity(room,id,{}, {},null,{resolveModel:key=>CHARACTERS[key]?.model?.url||null});
  const record=plan.enemies.find(e=>e.npcId===id);
  assert.ok(record,id+' real alarm projection');
  const node=built.addEnemy(record),hostile=node.userData.enemyActor;
  t.after(()=>hostile.dispose());
  assert.equal(hostile.def.model.url,peaceful.def.model.url,id+' visual switch');
  const placement=room.npcs.find(n=>n.id===id);
  assert.equal(hostile,peaceful,id+' must keep the live controller');
  assert.equal(hostile.def.model.url,CHARACTERS[placement.characterId||id].model.url);
  const restored=buildRoom({...roomWith([]),id:'loc_main',npcs:[],enemies:[JSON.parse(JSON.stringify(record))]},PALETTE,THREE);
  const afterLoad=restored.group.children.find(n=>n.userData.isEnemy).userData.enemyActor;
  t.after(()=>afterLoad.dispose());
  assert.equal(afterLoad.def.id,hostile.def.id);
  assert.deepEqual(afterLoad.def.model,hostile.def.model);
  assert.deepEqual(afterLoad.def.anims,hostile.def.anims);
  assert.notEqual(hostile.def.model.url,CHARACTERS.noa.model.url);
  assert.equal(record.model.replace(/^\.\//,''),hostile.def.model.url.replace(/^\.\//,''),id+' record matches runtime model');
  assert.ok(existsSync(new URL(hostile.def.model.url,ROOT)),id+' actual asset exists');
  // Enemy placement owns world coordinates and yaw. A previously spawned NPC
  // must not apply its registry spawn again to its child visual controller.
  assert.deepEqual(hostile.root.position.toArray(),[0,0,0],id+' local mesh offset');
  assert.equal(hostile.root.rotation.y,0,id+' local mesh yaw');
  node.updateWorldMatrix(true,true);
  assert.ok(hostile.root.getWorldPosition(new THREE.Vector3()).distanceTo(node.getWorldPosition(new THREE.Vector3()))<1e-8,id+' mesh at occupied cell');
  node.position.x+=.8;node.position.z-=.5;node.rotation.y=.73;node.updateWorldMatrix(true,true);
  assert.ok(hostile.root.getWorldPosition(new THREE.Vector3()).distanceTo(node.getWorldPosition(new THREE.Vector3()))<1e-8,id+' mesh follows moved cell');
  assert.ok(hostile.root.getWorldQuaternion(new THREE.Quaternion()).angleTo(node.getWorldQuaternion(new THREE.Quaternion()))<1e-7,id+' facing follows enemy node');
 }
});


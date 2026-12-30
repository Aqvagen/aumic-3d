// Uses the real Three FileLoader + GLTFLoader with tiny in-memory HTTP fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={location:{href:'https://r7.invalid/?loadTrace=1'}};
const {modelLoadTrace}=await import('../src/engine/model-load-trace.js');
delete globalThis.window;
const {header}=await import('../tools/rig-structure-audit.mjs');
const THREE=await import('three');
const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createPlayer,inspectCharacterRig,setCharacterDeck}=await import('../src/world/player.js');
const {characterPreparationQueue,roomCharacterWork}=await import('../src/world/character-preparation.js');
const {loadModel}=await import('../src/world/fabrics/model.js');
globalThis.ProgressEvent??=class extends Event{constructor(type,init){super(type);Object.assign(this,init)}};
globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>new Proxy({},{
 get:(o,k)=>k==='createRadialGradient'||k==='createLinearGradient'?()=>({addColorStop(){}}):k==='measureText'?()=>({width:8}):k==='getImageData'?()=>({data:new Uint8ClampedArray(4)}):o[k]??(()=>{}),
 set:(o,k,v)=>(o[k]=v,true)
})}),querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,addEventListener(){},documentElement:{}};

const template=header('./assets/models/GG_CLIPS_ONLY.glb');
function glb(model){
 const doc={asset:{version:'2.0'},scene:0,scenes:structuredClone(template.scenes),nodes:structuredClone(template.nodes),bufferViews:[],accessors:[],buffers:[]};
 const chunks=[];let len=0;
 const acc=(values,type,count,extras={})=>{
   const b=Buffer.from(new Float32Array(values).buffer);
   const idx=doc.bufferViews.length;doc.bufferViews.push({buffer:0,byteOffset:len,byteLength:b.length});chunks.push(b);len+=b.length;
   const aid=doc.accessors.length;doc.accessors.push({bufferView:idx,componentType:5126,type,count,...extras});return aid;
 };
 if(model){
   const pos=acc([0,0,0,.4,0,0,0,1.8,0],'VEC3',3,{min:[0,0,0],max:[.4,1.8,0]});
   doc.meshes=[{primitives:[{attributes:{POSITION:pos}}]}];
   const i=doc.nodes.length;doc.nodes.push({name:'fixture-mesh',mesh:0});doc.scenes[0].nodes.push(i);
 }else{
   const hips=doc.nodes.findIndex(n=>/Hips$/.test(n.name));
   const rot=doc.nodes[hips].rotation||[0,0,0,1],p=doc.nodes[hips].translation||[0,0,0];
   const t=acc([0,1],'SCALAR',2,{min:[0],max:[1]});
   const q=acc([...rot,...rot],'VEC4',2);
   const root=acc([...p,p[0],p[1]+.01,p[2]],'VEC3',2);
   doc.animations=['idle','walk'].map(name=>({name,samplers:[{input:t,output:q,interpolation:'LINEAR'},{input:t,output:root,interpolation:'LINEAR'}],channels:[{sampler:0,target:{node:hips,path:'rotation'}},{sampler:1,target:{node:hips,path:'translation'}}]}));
 }
 doc.buffers=[{byteLength:len}];
 const j=Buffer.from(JSON.stringify(doc)),json=Buffer.concat([j,Buffer.alloc((4-j.length%4)%4,32)]),bin=Buffer.concat(chunks);
 const out=Buffer.alloc(28+json.length+bin.length);out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);out.writeUInt32LE(json.length,12);out.write('JSON',16);json.copy(out,20);out.writeUInt32LE(bin.length,20+json.length);out.write('BIN',24+json.length);bin.copy(out,28+json.length);
 return out;
}

test('character GLB transport cache is released after parse while parsed templates and shared actions remain',async t=>{
 const origin='https://r7.invalid/assets/character-cache-test/',modelA=origin+'a.glb',modelB=origin+'b.glb',shared=origin+'shared.glb',unrelated=origin+'fixture-other.glb';
 const bodies=new Map([[modelA,glb(true)],[modelB,glb(true)],[shared,glb(false)],[unrelated,glb(true)]]);
 const calls=[];
 t.mock.method(globalThis,'fetch',async req=>{
   const url=req.url;calls.push(url);const b=bodies.get(url);if(!b)throw Error('Unexpected fetch '+url);
   const r=new Response(b,{status:200});Object.defineProperty(r,'url',{value:url});return r;
 });
 // Show actual transport buffers exist in THREE.Cache at the GLTFLoader parse entry.
 const observed=new Set();const parse=GLTFLoader.prototype.parse;
 t.mock.method(GLTFLoader.prototype,'parse',function(data,...args){
   for(const url of bodies.keys())if(THREE.Cache.get(url)===data)observed.add(url);
   return parse.call(this,data,...args);
 });
 const make=(id,url)=>({id,kind:'fbx',model:{url,height:1.8},clipLibrary:shared,anims:{idle:shared+'#idle',walk:shared+'#walk'}});
 const actor=def=>new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
 const [a,b,c]=await Promise.all([actor(make('fixture-a',modelA)),actor(make('fixture-b',modelB)),actor(make('fixture-a-second',modelA))]);
 const controllers=[a,b,c];
 try{
   // Repeated instances use the parsed caches, not another fetch.
   const first=await loadModel(modelA),second=await loadModel(modelA);
   assert.equal(first,second);
   const d=await actor(make('fixture-a-third',modelA));controllers.push(d);
   for(const ctl of controllers){
     assert.equal(ctl.kind,'fbx');assert.equal(ctl.ready,true);
     assert.equal(inspectCharacterRig(ctl.model).joints.size,41);
     assert(Math.abs(ctl.impl.clipDuration-1)<1e-8);
     ctl.setLocomotion('walk');ctl.update(.25,{speed:1});
     assert.equal(ctl.motionState,'walk');assert(ctl.mixer._actions.some(x=>x.getClip().name==='walk'));
   }
   const mesh=ctl=>ctl.model.getObjectByProperty('isMesh',true);
   assert.equal(mesh(a).geometry,mesh(c).geometry);assert.equal(mesh(a).geometry,mesh(d).geometry);assert.notEqual(mesh(a),mesh(c));
   assert.equal(mesh(a).geometry.attributes.position.getY(2),Math.fround(1.8));
   for(const url of [modelA,modelB,shared]){
     assert(observed.has(url),'actual raw transport observed during parse '+url);
     assert.equal(THREE.Cache.get(url),undefined,'redundant raw buffer released '+url);
     assert.equal(calls.filter(x=>x===url).length,1,'one fetch '+url);
   }
   // Non-character GLBs still have the existing loader behavior.
   await loadModel(unrelated);
   assert(THREE.Cache.get(unrelated) instanceof ArrayBuffer);
   assert.equal(calls.filter(x=>x===unrelated).length,1);
   console.log('Three raw transport released for',observed.size-1,'character URLs; parsed reuse and shared clips verified');
 }finally{controllers.forEach(x=>x.dispose());for(const url of bodies.keys())THREE.Cache.remove(url);}
});

test('real player loader: retirement during publish, same-room reentry, watchdog replacement, look switch and first submission',async t=>{
 modelLoadTrace.clear();
 const base='https://r7.invalid/arrival-reentry/',url=base+'body.glb',library=base+'walk.glb';
 const def={id:'stream-actor',kind:'fbx',model:{url,height:1.8},clipLibrary:library,anims:{idle:library+'#idle'}};
 const calls=[];
 t.mock.method(globalThis,'fetch',async req=>{
   calls.push(req.url);assert.ok(req.url===url||req.url===library);
   const response=new Response(glb(req.url===url),{status:200});
   Object.defineProperty(response,'url',{value:req.url});return response;
 });
 const scene=new THREE.Scene(),deck={field:{},shadowDirty:false};
 setCharacterDeck(scene,deck);
 const renderer={},ready=[],linked=[],actors=[];
 let current;
 function spawn(){
   const group=new THREE.Group();current=group;scene.add(group);
   const node=new THREE.Group();group.add(node);
   const characterWork=roomCharacterWork(node,{live:()=>current===group,renderer,origin:()=>node.position,radius:4,
     view:{warm:object=>{linked.push(object);return true}}});
   const actor=createPlayer({def,characterWork,marks:false,onReady:fallback=>ready.push(fallback)});
   node.add(actor.root);actors.push(actor);return actor;
 }
 // Hold only the actual publication boundary. Transport, GLTF parse, clips,
 // rig cache, clone, fallback and callbacks are the production implementations.
 let held=Promise.withResolvers();
 const callbacks=new WeakMap(),schedule=globalThis.setTimeout;
 t.mock.method(globalThis,'setTimeout',(callback,...args)=>{
   const timer=schedule(callback,...args);callbacks.set(timer,callback);return timer;
 });
 const original=characterPreparationQueue.run;
 t.mock.method(characterPreparationQueue,'run',(fn,opts)=>{
   if(!opts?.publish)return original(fn,opts);
   const gate=Promise.withResolvers();
   held.resolve(async()=>{const result=fn();gate.resolve(result);return result;});
   return gate.promise;
 });
 try{
   const old=spawn(),retire=await held.promise;
   scene.remove(current);held=Promise.withResolvers();
   const replacement=spawn();
   assert.equal(await retire(),false);
   assert.equal(old.model,null);assert.deepEqual(ready,[]);
   old.dispose();
   const superseded=await held.promise;
   held=Promise.withResolvers();
   replacement.setLook({...def,id:'active-look'},'suit');
   assert.equal(await superseded(),false);
   const publish=await held.promise;
   // Drive the existing watchdog deterministically without sleeping 45 s.
   callbacks.get(replacement.watchdog)();
   assert.equal(replacement.kind,'humanoid');assert.deepEqual(ready,[true]);
   const temporary=replacement.model;
   await publish();
   assert.equal(temporary.parent,null);assert.equal(replacement.kind,'fbx');
   assert.equal(replacement.lookId,'suit');assert.equal(deck.shadowDirty,true);
   assert.deepEqual(ready,[true]);assert.equal(linked.length,1);
   assert.equal(linked[0],replacement.model);assert.ok(replacement.suit);
   assert.deepEqual(calls.sort(),[url,library].sort());
   modelLoadTrace.afterFrame(scene,{roomId:'loc_main',started:true,group:current});
   const result=modelLoadTrace.report(),rows=result.events.filter(e=>e.kind==='character-load');
   assert.equal(result.pending,0);
   assert.equal(rows.filter(e=>e.phase==='retired').length,2);
   assert.equal(rows.filter(e=>e.phase==='character-installed'&&e.shaderSubmitted&&e.queueMs>=0).length,1);
   assert.equal(rows.filter(e=>e.phase==='model-attached').length,1);
   assert.equal(rows.at(-1).phase,'model-first-submitted');
 }finally{
   for(const actor of actors)actor.dispose();
   setCharacterDeck(scene,null);
 }
});

test('first walk requested before warmup is grounded exactly once and shared with subsequent actors',async t=>{
 const origin='https://r7.invalid/walk-before-warm/',lib=origin+'movement.glb';
 t.mock.method(globalThis,'fetch',async request=>{
   const response=new Response(glb(request.url!==lib),{status:200});
   Object.defineProperty(response,'url',{value:request.url});return response;
 });
 const original=characterPreparationQueue.run,held=[];
 t.mock.method(characterPreparationQueue,'run',(job,opts)=>{
   if(opts?.priority?.()!==-.5)return original(job,opts);
   return new Promise(resolve=>held.push(()=>resolve(job())));
 });
 const actors=[];
 async function walk(file,stageFloor){
   const def={id:'test-walker',kind:'fbx',model:{url:origin+file,height:1.8},clipLibrary:lib,
     anims:{idle:lib+'#idle',walk:lib+'#walk'}};
   const ctrl=await new Promise(resolve=>{const a=createPlayer({def,stageFloor,marks:false,onReady:()=>resolve(a)});});
   actors.push(ctrl);
   assert.equal(ctrl.kind,'fbx');assert.deepEqual(ctrl.clips,['idle','walk']);
   ctrl.setLocomotion('walk');ctrl.update(.125,{speed:1});
   const clip=ctrl.mixer._actions.find(a=>a.getClip().name==='walk').getClip();
   return clip.tracks.find(t=>t.name.endsWith('.position')).values;
 }
 try{
   const eager=await walk('eager.glb',false),first=await walk('staged.glb',true);
   assert.equal(held.length,1);assert.deepEqual(first,eager);
   held.shift()();await new Promise(resolve=>setImmediate(resolve));
   const second=await walk('staged.glb',true);
   assert.equal(second,first);assert.deepEqual(second,eager);assert.equal(held.length,0);
 }finally{for(const a of actors)a.dispose();}
});

test('buildRoom custom NPC: shared GLB attaches to the current group only, retired failure cannot spawn a fallback',async t=>{
 const {buildRoom}=await import('../src/world/builder.js');
 const url='https://r7.invalid/arrival-copy/actor.glb',missing=url+'-missing.glb';
 const wait=Promise.withResolvers(),attached=Promise.withResolvers(),requests=[];
 t.mock.method(globalThis,'fetch',async req=>{
   requests.push(req.url);
   await wait.promise;
   if(req.url===missing)throw Error('retired model');
   const response=new Response(glb(true),{status:200});
   Object.defineProperty(response,'url',{value:req.url});return response;
 });
 const base={id:'copy-test',rect:{x:0,z:0,w:0,d:0},h:0,objects:[]};
 const npc={id:'local',model:url,x:1,z:2,rot:.5};
 const scene=new THREE.Scene();
 let active;
 function enter(npcs){
   const characterRoom={live:node=>active===built&&node.parent===built.group&&built.group.parent===scene,
     renderer:{},origin:()=>npc,radius:4,view:{warm:object=>attached.resolve(object)}};
   const built=buildRoom({...base,npcs},{},THREE,{characterRoom});
   scene.add(built.group);active=built;return built;
 }
 const old=enter([npc,{...npc,id:'expired',model:missing}]);
 scene.remove(old.group);
 const current=enter([npc]);
 wait.resolve();
 const model=await attached.promise;
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(model.parent,current.props.local);
 assert.deepEqual(current.props.local.position.toArray(),[1,0,2]);
 assert.equal(current.props.local.userData.interactive,true);
 assert.equal(old.props.local.children.length,0);assert.equal(old.props.expired.children.length,0);
 assert.equal(old.props.expired.userData.npcBattleActor,undefined);
 assert.deepEqual(requests.sort(),[url,missing].sort());
});

test('Arrival alert transfers the loaded actor once, including its rig and equipment, without a second mixer',async t=>{
 const {buildRoom}=await import('../src/world/builder.js');
 const {CHARACTERS}=await import('../src/data.js');
 const {activateArrivalSecurityActors}=await import('../src/world/arrival-security-scene.js');
 const id='test_doctor',url='https://r7.invalid/alert/doctor.glb',library='https://r7.invalid/alert/actions.glb';
 CHARACTERS[id]={id,kind:'fbx',model:{url,height:1.83},clipLibrary:library,anims:{idle:library+'#idle',walk:library+'#walk'}};
 const RequestBase=globalThis.Request;
 globalThis.Request=class extends RequestBase{constructor(input,options){super(new URL(input,'https://r7.invalid/'),options);}};
 t.after(()=>{delete CHARACTERS[id];globalThis.Request=RequestBase;});
 t.mock.method(globalThis,'fetch',async req=>{
   const response=new Response(glb(req.url===url),{status:200});
   Object.defineProperty(response,'url',{value:req.url});return response;
 });
 const npc={id,x:1,z:2,rot:.5};
 const built=buildRoom({id:'loc_main',rect:{x:0,z:0,w:0,d:0},h:0,objects:[],npcs:[npc]},{},THREE);
 const original=built.props[id],actor=original.userData.npcBattleActor;
 await actor.modelLoad.promise;
 assert.equal(actor.modelLoad.status,'ready');
 actor.setEquipment('pulserifle',null);
 const {model,impl,equipment}=actor;
 const raw={...npc,id:id+'_hostile',enemy:'warehouse_worker',model:url,npcId:id,arrivalActor:true};
 const alarm={enemies:[raw],stage:'deploying'};
 assert.ok(activateArrivalSecurityActors(built,alarm));
 assert.ok(activateArrivalSecurityActors(built,alarm));
 const enemies=built.group.children.filter(n=>n.userData.isEnemy);
 assert.equal(enemies.length,1);
 const enemy=enemies[0],combat=enemy.userData.enemyActor;
 t.after(()=>{actor.dispose();if(actor!==combat)combat.dispose();});
 assert.equal(combat===actor,true,'alarm replaced the character controller');
 assert.equal(original.visible,false);assert.equal(actor.root.parent,enemy);
 assert.equal(enemy.userData.enemyReady,true);
 const spy=t.mock.method(actor,'update');
 actor.setCombat(true);actor.setLocomotion('walk');
 for(const tick of built.updatables)tick(.05);
 assert.equal(spy.mock.callCount(),1);
 assert.equal(actor.locomotion,'walk');
 assert.equal(actor.equipment,equipment);assert.equal(actor.model,model);assert.equal(actor.impl,impl);
 actor.reset();
 assert.equal(actor.model,model);assert.equal(actor.combatOn,false);
});

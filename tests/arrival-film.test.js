import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync,statSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {arrivalMode,arrivalShot,playArrival,EXTERIOR_DOCK_GAP,EXTERIOR_SLEEVE_END} from '../src/engine/arrival-film.js';
import {shouldDeferInitialScene} from '../src/engine/cold-title.js';
import film from '../assets/data/arrival-film.json' with {type:'json'};

const preview='http://localhost:8000/#arrival-preview';
test('actual title actions gate film on confirmation and keep demo, direct entry and Continue separate',async()=>{
  const source=readFileSync(new URL('../src/ui2/index.js',import.meta.url),'utf8');
  function slice(start,end){
    const from=source.indexOf(start);
    assert.ok(from>=0&&source.indexOf(end,from)>from);
    return source.slice(from,source.indexOf(end,from));
  }
  const calls=[];
  const noop=()=>{};
  let confirm,finish,demo=false;
  const ctx={
    document:{body:{classList:{add:noop,remove:noop},append:noop},createElement:()=>({classList:{add:noop},append:noop,remove:noop})},
    api:{arrivalMode:()=>arrivalMode(preview),playArrival:()=>new Promise(resolve=>{calls.push('film');finish=resolve;}),teleportHome:noop},
    Game:{newGame:(act,opts)=>calls.push(opts.demoRoom||opts.startingAttrs?.key||'direct'),continueGame:()=>calls.push('continue')},
    Save:{isDemo:()=>demo,demoRoom:()=>'loc_main'},DEMO_ROOMS:new Set(['loc_main']),DEMO_ROOM_LABEL:{},
    attributeCreation:{open:fn=>{confirm=fn;}},routeDemoMenuAction:()=>false,location:{href:preview},
    coldTitleGate:null,coldTitlePresentation:{phase:'ready',blockingEntry:true},boot:{classList:{add:noop}},
    menuOpen:true,menu:{setActive:noop},closeMenu:()=>{ctx.menuOpen=false;},
    tutorial:{start:()=>calls.push('learn')},State:{},panels:{renderQuests:noop,renderLog:noop},
    hud:{pushToast:noop},t:noop,ROMAN:[],refreshTitle:noop
  };
  const {UI,onMenuAction}=runInNewContext(
    slice('let arrivalCover=','function closeMenu()')+
    slice('function onMenuAction(action)','/* ── кодекс')+
    'const UI={'+slice('  startNew(actId','  openMenu:')+'};({UI,onMenuAction})',ctx);
  onMenuAction('new');
  assert.deepEqual(calls,[]);
  confirm({key:'configured'});
  assert.deepEqual(calls,['film']);
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,['film','configured','learn']);
  onMenuAction('continue');
  UI.startNew(1,{intro:false});
  demo=true;
  UI.startNew();
  assert.deepEqual(calls.slice(3),['continue','direct','loc_main']);
});
test('local hash leaves real cold load intact, public builds require every approved slot',()=>{
  assert.equal(shouldDeferInitialScene(preview),true);
  assert.equal(arrivalMode(preview),'preview');
  const models={dock:'dock.glb',transport:'ship.glb'};
  assert.equal(arrivalMode('https://game.example/#arrival-preview',models),null);
  assert.equal(arrivalMode('http://localhost:8000/',models),null);
  const complete={...models,airlock:'hall.glb'};
  assert.equal(film.approved,false);
  assert.equal(arrivalMode('https://game.example/',complete),null);
  assert.equal(arrivalMode('http://localhost:8000/',complete,false),null);
  assert.deepEqual(film.liveApproval,{exterior:false,interior:false});
  assert.equal(arrivalMode('https://game.example/',complete,true),null);
  assert.equal(arrivalMode('https://game.example/',complete,true,{}, {exterior:true,interior:true}),'production');
  const full={full:{approved:true,src:'assets/video/arrival-approved.mp4'}};
  const exterior={exterior:{approved:true,src:'assets/video/arrival-exterior.mp4'}};
  assert.equal(arrivalMode('https://game.example/',{},false,full),null);
  assert.equal(arrivalMode('https://game.example/',{},true,full),'production');
  assert.equal(arrivalMode('https://game.example/',complete,true,exterior),null);
  assert.equal(arrivalMode('https://game.example/',complete,true,exterior,{interior:true}),'production');
  assert.equal(arrivalMode('https://game.example/',complete,true,{full:{approved:true,src:'https://external.example/a.mp4'}}),null);
  assert.equal(arrivalMode('https://game.example/',models,true),null);
  assert.equal(film.models.airlock,'assets/models/intro/airlock-assembly.js');
});

test('exact thirty-second phase timing, continuous safe approach, latch and handoff',()=>{
  const {approach,docking,shipStop,contact,airlock,handoff,arrival}=film.cuts;
  assert.deepEqual([approach,docking-approach,airlock-docking,handoff-airlock,arrival-handoff],[8,6,5,8,3]);
  assert.equal(arrivalShot(0).fade,1);
  assert.equal(arrivalShot(approach).shot,'approach');
  assert.equal(arrivalShot(docking).shot,'docking');
  for(const t of [approach,docking,shipStop,contact])
    assert.ok(Math.abs(arrivalShot(t-.0001).nose-arrivalShot(t).nose)<.001);
  assert.equal(arrivalShot(shipStop).nose,0);
  assert.equal(arrivalShot(shipStop).connectorVisible,false);
  assert.equal(arrivalShot(contact).latched,true);
  assert.equal(arrivalShot(contact).connectorVisible,true);
  assert.equal(arrivalShot(airlock).clipTime,0);
  assert.equal(arrivalShot(handoff).shot,'handoff');
  assert.equal(arrivalShot(handoff).clipTime,8);
  assert.equal(arrivalShot(arrival).shot,'arrival');
  assert.ok(arrivalShot(arrival-.01).fade>.99);
});

test('real Three scene graph switches sets and releases all staging geometry without a WebGL session',async()=>{
  registerHooks({resolve(spec,context,next){
    const path=spec==='three'?'three/three.module.js':spec.startsWith('three/addons/')?spec.slice(6):null;
    return path?{url:new URL('../vendor/'+path,import.meta.url).href,shortCircuit:true}:next(spec,context);
  }});
  const {createArrivalSet}=await import('../src/engine/arrival-set.js');
  const stage=await createArrivalSet('preview');
  const graphs=new Set(),geometry=new Set(),freed=new Set();
  const renderer={domElement:{width:1280,height:720},info:{reset(){}},render(scene,camera){
    graphs.add(scene);
    assert.ok(camera.projectionMatrix.elements.every(Number.isFinite));
    scene.traverse(n=>{
      if(!n.geometry||geometry.has(n.geometry))return;
      geometry.add(n.geometry);
      n.geometry.addEventListener('dispose',()=>freed.add(n.geometry));
    });
  }};
  for(const t of [0,5,11,18.4,23.6,28])stage.draw(renderer,arrivalShot(t));
  assert.equal(graphs.size,2);
  assert.ok(geometry.size>0);
  stage.dispose();
  assert.equal(freed.size,geometry.size);
  for(const scene of graphs)assert.equal(scene.children.length,0);
});

test('finish and skip during async load release listeners, RAF, audio and late scene exactly once',async()=>{
  globalThis.window=new EventTarget();
  const button=Object.assign(new EventTarget(),{focus(){}});
  const overlay={querySelector:s=>s==='button'?button:{style:{}},style:{setProperty(){}},dataset:{}};
  let next,stops=0,disposals=0;
  const sounds=[],shots=new Set();
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1;};
  globalThis.cancelAnimationFrame=()=>{next=null;};
  const audio={play:name=>sounds.push(name),foley:{stop(){stops++;}}};
  const set={draw(_,s){shots.add(s.shot);},dispose(){disposals++;}};
  const run=createArrivalSet=>playArrival({mode:'preview',overlay,audio,loadScene:async()=>({createArrivalSet})});
  const full=run(()=>set);
  await new Promise(resolve=>setImmediate(resolve));
  for(let i=0;i<310&&next;i++){const fn=next;next=null;fn(i*100);}
  await full;
  assert.deepEqual([...shots],['wide','approach','docking','airlock','handoff']);
  assert.deepEqual(sounds,film.cues.map(c=>c[1]));
  let resolveLoad;
  const skipped=run(()=>new Promise(r=>{resolveLoad=r;}));
  await new Promise(resolve=>setImmediate(resolve));
  button.dispatchEvent(new Event('click'));
  await skipped;
  resolveLoad(set);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(stops,2);
  assert.equal(disposals,2);
  assert.equal(next,null);
});


test('private preview substitutes actual airlock assembly without loading nonexistent exterior assets; stage owns disposal once',async()=>{
  const T=await import('three');
  const {createArrivalSet,AIRLOCK_ASSEMBLY_PATH}=await import('../src/engine/arrival-set.js');
  const opened=[],meshes=[],freed=new Map();
  const build=(name)=>{
    const scene=new T.Group();scene.name=name;
    const mesh=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial());
    scene.add(mesh);meshes.push(mesh);
    mesh.geometry.addEventListener('dispose',()=>freed.set(mesh,(freed.get(mesh)||0)+1));
    return scene;
  };
  const paths=[];
  let stops=0,assemblyCalls=0;
  const module={async createDockAirlock({load,signal}){
    assemblyCalls++;
    const glb=await load('assets/fixture-airlock-source.glb',signal);
    return {airlock:glb.scene,animate(t){opened.push(t);},stop(){stops++;}};
  }};
  const options={loadGLB:async(path)=>{paths.push(path);return {scene:build(path),animations:[]};},
    loadAssembly:async()=>module};
  const renderNames=[];
  const renderer={domElement:{width:1280,height:720},info:{reset(){}},render(scene){renderNames.push(scene.children.map(n=>n.name));}};
  const preview=await createArrivalSet('preview',{transport:null,dock:null,airlock:AIRLOCK_ASSEMBLY_PATH},new AbortController().signal,options);
  preview.draw(renderer,arrivalShot(0));preview.draw(renderer,arrivalShot(19));preview.draw(renderer,arrivalShot(21.5));
  assert.equal(assemblyCalls,1);assert.deepEqual(paths,['assets/fixture-airlock-source.glb']);
  assert.deepEqual(opened,[0,2.5]);
  assert.ok(renderNames[1].includes('assets/fixture-airlock-source.glb'));
  preview.dispose();assert.equal(stops,1);assert.equal(freed.get(meshes[0]),1);
  const production=await createArrivalSet('production',{transport:'ship.glb',dock:'dock.glb',airlock:AIRLOCK_ASSEMBLY_PATH},new AbortController().signal,options);
  production.draw(renderer,arrivalShot(0));production.draw(renderer,arrivalShot(19));
  assert.equal(assemblyCalls,2);
  assert.deepEqual(paths.slice(1).sort(),['assets/fixture-airlock-source.glb','dock.glb','ship.glb']);
  assert.ok(renderNames.at(-2).includes('ship.glb')&&renderNames.at(-2).includes('dock.glb'));
  production.dispose();assert.equal(stops,2);assert.ok(meshes.every(mesh=>freed.get(mesh)===1));
});

test('abort during staged airlock assembly disposes late GLB once and never mounts stale scene',async()=>{
  const T=await import('three');
  const {createArrivalSet,AIRLOCK_ASSEMBLY_PATH}=await import('../src/engine/arrival-set.js');
  const ctrl=new AbortController();
  const obj=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial()),root=new T.Group();root.add(obj);
  let releaseLoad,freed=0,installed=0;
  obj.geometry.addEventListener('dispose',()=>freed++);
  const pending=createArrivalSet('preview',{airlock:AIRLOCK_ASSEMBLY_PATH},ctrl.signal,{
    loadGLB:()=>new Promise(resolve=>{releaseLoad=resolve;}),
    loadAssembly:async()=>({async createDockAirlock({load,signal}){
      const staged=await load('asset.glb',signal);installed++;
      return {airlock:staged.scene,animate(){},stop(){}};
    }})
  });
  await new Promise(r=>setImmediate(r));
  ctrl.abort();releaseLoad({scene:root,animations:[]});
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(freed,1);assert.equal(installed,0);
});


test('actual module path resolves and builds its complete airlock graph from five unique model fixtures',async()=>{
  const T=await import('three');
  const {createArrivalSet,AIRLOCK_ASSEMBLY_PATH}=await import('../src/engine/arrival-set.js');
  const {AIRLOCK_ASSETS}=await import('../assets/models/intro/airlock-assembly.js');
  const fetched=[],geometries=[],freed=new Map();
  function mesh(name,w=1,h=1,d=1){
    const m=new T.Mesh(new T.BoxGeometry(w,h,d),new T.MeshStandardMaterial());
    m.name=name;m.position.y=h/2;
    geometries.push(m.geometry);m.geometry.addEventListener('dispose',()=>freed.set(m.geometry,(freed.get(m.geometry)||0)+1));
    return m;
  }
  function clip(name,duration){
    return new T.AnimationClip(name,duration,[new T.NumberKeyframeTrack('leaf.position[x]',[0,duration],[0,.1])]);
  }
  const stage=await createArrivalSet('preview',{airlock:AIRLOCK_ASSEMBLY_PATH},new AbortController().signal,{
    async loadGLB(path){
      fetched.push(path);
      const scene=new T.Group();let animations=[];
      if(path===AIRLOCK_ASSETS.shell){
        for(const name of ['R7Left','R7Right','R7Floor','R7Wall'])scene.add(mesh(name));
      }else if(path===AIRLOCK_ASSETS.hatch){
        scene.add(mesh('leaf'));animations=[clip('AirlockHatch_Open',1.8)];
      }else if(path===AIRLOCK_ASSETS.crew){
        scene.add(mesh('leaf',.5,1.8,.3));animations=[clip('Thoughtful Head Nod',4),clip('idle',3),clip('walking',1.04)];
      }else scene.add(mesh('furniture'));
      return {scene,animations};
    }
  });
  assert.deepEqual(fetched.sort(),Object.values(AIRLOCK_ASSETS).sort());
  let airlock;
  const renderer={domElement:{width:1280,height:720},info:{reset(){}},render(scene){airlock=scene.getObjectByName('SolTrans_Cinematic_Airlock');}};
  stage.draw(renderer,arrivalShot(19));assert.ok(airlock);
  const pax=airlock.children.find(n=>n.position.x===-.42);assert.equal(pax.position.z,-1.1);
  stage.draw(renderer,arrivalShot(20.8));assert.ok(pax.position.z<0);
  stage.draw(renderer,arrivalShot(23.9));assert.ok(pax.position.z>3);
  stage.draw(renderer,arrivalShot(27));assert.ok(pax.position.z>6);
  stage.draw(renderer,arrivalShot(29.99));assert.ok(pax.position.z<10.24&&pax.position.z>9);
  stage.dispose();assert.ok(geometries.every(g=>freed.get(g)===1));
});


test('exact optimized exterior files stay private and lateral approach never overlaps their audited bounds',()=>{
  assert.equal(film.approved,false);
  assert.equal(arrivalMode('http://localhost:8000/',film.models),null);
  assert.equal(arrivalMode(preview,film.models),'preview');
  assert.equal(statSync(new URL('../'+film.models.dock,import.meta.url)).size,14588176);
  assert.equal(statSync(new URL('../'+film.models.transport,import.meta.url)).size,11963336);
  // Actual optimized-mesh CPU geometry receipt: dock maxZ 3.611, ship minZ -.529
  // normalized at its passenger-side hatch, actual closest sampled center-side 4.261.
  const dockMax=3.611,shipMin=-.529,sideMin=4.261;
  let previousGap=Infinity,previousReach=-Infinity;
  for(let i=0;i<=1900;i++){
    const t=i/100,s=arrivalShot(t);
    assert.ok(s.shipGap+shipMin-dockMax>=.15999);
    assert.ok(s.shipGap<=previousGap+1e-9);
    assert.ok(s.connectorReach>=previousReach-1e-9);
    assert.ok(s.connectorReach<=EXTERIOR_SLEEVE_END+1e-9);
    assert.ok(sideMin+s.shipGap-EXTERIOR_DOCK_GAP-s.connectorReach>=.06099);
    previousGap=s.shipGap;previousReach=s.connectorReach;
  }
  const latched=arrivalShot(film.cuts.contact);
  assert.equal(latched.shipGap,4.30);assert.equal(latched.connectorReach,4.20);
  assert.ok(latched.eye.every((n,i)=>Math.abs(n-[-20,5.2,2.4][i])<1e-9));
});

test('actual stage moves canonical ship root laterally, keeps cinematic connector bounded and frames hatch and rim',async()=>{
  const T=await import('three');
  const {createArrivalSet}=await import('../src/engine/arrival-set.js');
  const stage=await createArrivalSet('preview',film.models,new AbortController().signal,{
    async loadGLB(path){const scene=new T.Group();scene.name=path;return {scene,animations:[]};},
    async loadAssembly(){return {async createDockAirlock(){return {airlock:new T.Group(),animate(){},stop(){}};}};}
  });
  let graph,camera;
  const renderer={domElement:{width:1280,height:720},info:{reset(){}},render(s,c){graph=s;camera=c;graph.updateMatrixWorld(true);camera.updateMatrixWorld(true);}};
  stage.draw(renderer,arrivalShot(0));
  const ship=graph.getObjectByName(film.models.transport),dock=graph.getObjectByName(film.models.dock);
  const sleeve=graph.getObjectByName('SolTrans_Visual_Connector');
  assert.ok(ship&&dock&&sleeve);assert.equal(sleeve.visible,false);
  assert.ok(ship.position.z>39);assert.equal(dock.position.z,0);
  stage.draw(renderer,arrivalShot(film.cuts.contact));
  assert.ok(sleeve.visible);assert.equal(ship.position.z,EXTERIOR_DOCK_GAP);
  const bbox=new T.Box3().setFromObject(sleeve);
  assert.ok(bbox.min.x>=-.700001&&bbox.max.x<=.700001);
  assert.ok(bbox.min.y>=-.900001&&bbox.max.y<=.900001);
  assert.ok(bbox.min.z>=-1.20001&&bbox.max.z<=4.20001);
  for(const anchor of [[0,0,0],[0,0,EXTERIOR_DOCK_GAP]]){
    const p=new T.Vector3(...anchor).project(camera);
    assert.ok(Math.abs(p.x)<.85&&Math.abs(p.y)<.85&&Math.abs(p.z)<1);
  }
  stage.dispose();
});


test('slow 4fps presentation still reaches handoff at thirty seconds without stale sound bursts',async()=>{
  globalThis.window=new EventTarget();
  const button=Object.assign(new EventTarget(),{focus(){}});
  const overlay={querySelector:s=>s==='button'?button:{style:{}},style:{setProperty(){}},dataset:{}};
  let next,disposed=0;
  const frames=[],sounds=[];
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1;};
  globalThis.cancelAnimationFrame=()=>{next=null;};
  const run=playArrival({mode:'preview',overlay,audio:{play:name=>sounds.push(name),foley:{stop(){}}},
    loadScene:async()=>({createArrivalSet:()=>({draw(_,s){frames.push(s.shot);},dispose(){disposed++;}})})});
  await new Promise(r=>setImmediate(r));
  // Real wall-time, not 0.1 simulated seconds per frame: 121 samples at 4fps.
  let samples=0;
  for(let i=0;i<=121&&next;i++){const fn=next;next=null;fn(i*250);samples++;}
  await run;
  assert.equal(samples,121);
  assert.ok(frames.includes('handoff')&&frames.includes('docking'));assert.equal(disposed,1);
  assert.equal(next,null);
  assert.ok(sounds.length>0);
});

test('video gates require explicit approval and local MP4 paths',()=>{
  const url='https://game.example/';
  const full={approved:true,src:'assets/intro/full.mp4'};
  assert.equal(arrivalMode(url,{},true,{full}),'production');
  assert.equal(arrivalMode(url,{},false,{full}),null);
  assert.equal(arrivalMode(url,{},true,{full:{...full,approved:false}}),null);
  for(const src of ['https://elsewhere.example/cut.mp4','assets/../cut.mp4','assets/intro/a.mp4?x']){
    assert.equal(arrivalMode(url,{},true,{full:{...full,src}}),null);
  }
  assert.equal(arrivalMode(url,{airlock:'hall'},true,{exterior:full},{interior:false}),null);
  assert.equal(arrivalMode(url,{airlock:'hall'},true,{exterior:full},{interior:true}),'production');
  assert.equal(film.video.exterior.approved,false);
  assert.equal(film.video.full.approved,false);
});

test('silent video clock, real ended to assembly only, full movie bypass, metadata failure and skip',async()=>{
  const {createArrivalSet}=await import('../src/engine/arrival-set.js');
  const T=await import('three');
  const previous=globalThis.document;
  try{
    for(const kind of ['exterior','full','invalid','skip']){
      globalThis.window=new EventTarget();
      let next,media,removed=0,loaded=0,disposed=0;
      const sounds=[],poses=[],paths=[];
      const button=Object.assign(new EventTarget(),{focus(){}});
      const overlay={querySelector:s=>s==='button'?button:{style:{}},style:{setProperty(){}},dataset:{},
        prepend(m){media=m;}};
      globalThis.document={createElement:()=>({
        videoWidth:1920,duration:kind==='full'?30:19,currentTime:0,
        setAttribute(){},removeAttribute(){},load(){},pause(){},remove(){removed++;},
        async play(){assert.ok(this.muted&&this.playsInline);}
      })};
      globalThis.requestAnimationFrame=fn=>{next=fn;return 1;};
      globalThis.cancelAnimationFrame=()=>{next=null;};
      const full={approved:kind==='full'||kind==='invalid',src:'assets/intro/full.mp4'};
      const exterior={approved:true,src:'assets/intro/side.mp4'};
      const run=playArrival({mode:'preview',overlay,video:{full,exterior},live:{interior:true,exterior:false},
        renderer:{domElement:{width:1280,height:720},info:{reset(){}},render(){}},
        audio:{play:s=>sounds.push(s),foley:{stop(){}}},
        loadScene:async()=>{loaded++;return {createArrivalSet:(mode,models,signal,options)=>
          createArrivalSet(mode,models,signal,{...options,
            loadGLB:path=>{paths.push(path);throw Error('unexpected exterior');},
            loadAssembly:async()=>({createDockAirlock:async()=>({
              airlock:new T.Group(),animate:t=>poses.push(t),stop:()=>disposed++
            })})})};}});
      if(kind==='skip'){
        button.dispatchEvent(new Event('click'));
        await run;
        assert.equal(removed,1);assert.equal(loaded,0);assert.equal(next,undefined);
        continue;
      }
      if(kind==='invalid'){
        await media.onloadedmetadata();
        await new Promise(r=>setImmediate(r));
        assert.equal(removed,1);
      }
      assert.equal(media.src,kind==='full'?full.src:exterior.src);
      await media.onloadedmetadata();
      await new Promise(r=>setImmediate(r));
      for(const n of [8,8,14,16.8,18.2]){media.currentTime=n;next(n*1000);}
      assert.deepEqual(sounds,['whoosh','whoosh','door_open','beep']);
      assert.equal(overlay.dataset.shot,'docking');
      assert.deepEqual(poses,[]);
      media.currentTime=media.duration;
      media.onended();
      await new Promise(r=>setImmediate(r));
      if(kind!=='full'){
        next(50000);assert.equal(overlay.dataset.shot,'airlock');
        assert.equal(poses[0],0);assert.equal(sounds.at(-1),'door_open');
        next(58000);assert.equal(overlay.dataset.shot,'handoff');
        next(61000);
      }
      await run;
      assert.deepEqual(paths,[]);
      assert.equal(loaded,kind==='full'?0:1);
      assert.equal(disposed,loaded);
      assert.equal(next,null);
    }
  }finally{globalThis.document=previous;}
});


function plateHarness({duration=30,play=()=>Promise.resolve()}={}){
  globalThis.window=new EventTarget();
  const button=Object.assign(new EventTarget(),{focus(){}});
  const caption={style:{}},media=[],sounds=[],frames=[],stages=[];
  let next=null,stops=0;
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1;};
  globalThis.cancelAnimationFrame=()=>{next=null;};
  globalThis.document={createElement(tag){
    assert.equal(tag,'video');
    const m={currentTime:0,duration,videoWidth:1920,removed:0,paused:0,loads:0,
      setAttribute(){},removeAttribute(name){if(name==='src')this.src='';},
      play,pause(){this.paused++;},load(){this.loads++;},remove(){this.removed++;}};
    media.push(m);return m;
  }};
  const overlay={querySelector:s=>s==='button'?button:caption,style:{setProperty(){}},dataset:{},prepend(){}};
  const audio={play:n=>sounds.push(n),foley:{stop(){stops++;}}};
  const loadScene=async()=>({createArrivalSet(_mode,_models,_signal,options){
    const stage={interiorOnly:options.interiorOnly,disposed:0,draw(_r,s){frames.push(s.shot);},dispose(){this.disposed++;}};
    stages.push(stage);return stage;
  }});
  return {button,media,sounds,frames,stages,overlay,audio,loadScene,stops:()=>stops,
    async ready(index=0){await new Promise(r=>setImmediate(r));await media[index].onloadedmetadata();},
    advance(at,index=0){media[index].currentTime=at;if(next){const fn=next;next=null;fn(at*1000);}},
    raf(ms){if(next){const fn=next;next=null;fn(ms);}},
    noRaf:()=>next===null};
}

test('approved full silent plate bypasses all rejected live assets and releases once on actual ended',async()=>{
  const h=plateHarness(),video={full:{approved:true,src:'assets/video/full.mp4'}};
  const run=playArrival({mode:'production',approved:true,video,live:{exterior:false,interior:false},...h});
  await h.ready();assert.equal(h.media[0].muted,true);assert.equal(h.media[0].playsInline,true);
  for(let t=0;t<30;t+=.1)h.advance(t);
  h.media[0].currentTime=30;h.media[0].onended();await run;
  assert.equal(h.stages.length,0);assert.equal(h.media[0].removed,1);assert.equal(h.media[0].paused,1);
  assert.equal(h.media[0].src,'');assert.equal(h.media[0].onended,null);assert.equal(h.stops(),1);assert.ok(h.noRaf());
  assert.deepEqual(h.sounds,film.cues.map(c=>c[1]));
});

test('approved video cannot make rejected live remainder public and failing full plate never mounts it',async()=>{
  const h=plateHarness(),video={full:{approved:true,src:'assets/video/full.mp4'},exterior:{approved:true,src:'assets/video/exterior.mp4'}};
  await playArrival({mode:'production',approved:false,video,...h});
  assert.equal(h.media.length,0);
  await playArrival({mode:'production',approved:true,video:{exterior:video.exterior},...h});
  assert.equal(h.media.length,0);
  const run=playArrival({mode:'production',approved:true,video,...h});
  await new Promise(r=>setImmediate(r));h.media[0].onerror();await run;
  assert.equal(h.media.length,1);assert.equal(h.media[0].removed,1);assert.equal(h.stages.length,0);
});

test('wrong-length full plate and skip during a pending media.play clean up without replay',async()=>{
  const wrong=plateHarness({duration:27});
  const video={full:{approved:true,src:'assets/video/full.mp4'}};
  const a=playArrival({mode:'production',approved:true,video,...wrong});
  await wrong.ready();await a;
  assert.equal(wrong.media[0].removed,1);assert.equal(wrong.stages.length,0);
  let resumePlay;
  const h=plateHarness({play:()=>new Promise(r=>{resumePlay=r;})});
  const b=playArrival({mode:'production',approved:true,video,...h});
  const pending=h.ready();await new Promise(r=>setImmediate(r));h.button.dispatchEvent(new Event('click'));
  await b;resumePlay();await pending;
  assert.equal(h.media[0].removed,1);assert.equal(h.media[0].loads,1);assert.equal(h.stages.length,0);
  assert.ok(h.noRaf());assert.equal(h.stops(),1);
});

test('video no-progress watchdog and hard deadline release optional plate with no live fallback',async()=>{
  const savedSet=globalThis.setTimeout,savedClear=globalThis.clearTimeout;
  const timers=new Map();let next=0;
  globalThis.setTimeout=(fn,ms)=>{timers.set(++next,{fn,ms});return next;};
  globalThis.clearTimeout=id=>timers.delete(id);
  try{
    const h=plateHarness(),video={full:{approved:true,src:'assets/video/full.mp4'}};
    const run=playArrival({mode:'production',approved:true,video,...h});
    const watchdog=[...timers.values()].find(t=>t.ms===12000);
    assert.ok(watchdog);assert.ok([...timers.values()].some(t=>t.ms===45000));
    watchdog.fn();await run;
    assert.equal(h.media[0].removed,1);assert.equal(h.stages.length,0);assert.equal(timers.size,0);
  }finally{globalThis.setTimeout=savedSet;globalThis.clearTimeout=savedClear;}
});

test('only approved hybrid preloads the interior; successful plate hands off at 19s without exterior replay',async()=>{
  const video={exterior:{approved:true,src:'assets/video/exterior.mp4'}};
  const h=plateHarness({duration:19});
  const run=playArrival({mode:'production',approved:true,video,live:{exterior:false,interior:true},...h});
  await h.ready();await new Promise(r=>setImmediate(r));
  assert.equal(h.stages.length,1);assert.equal(h.stages[0].interiorOnly,true);
  h.advance(8);h.advance(18.3);h.media[0].currentTime=19;
  h.media[0].onended();await new Promise(r=>setImmediate(r));
  for(let i=0;i<52;i++)h.raf(i*250);
  await run;
  assert.deepEqual([...new Set(h.frames)],['airlock','handoff']);
  assert.equal(h.stages[0].disposed,1);assert.equal(h.media[0].removed,1);
  assert.equal(h.sounds.filter(x=>x==='beep').length,2);
});

test('mid-plate decoder failure cannot draw live exterior using a prepared interior-only stage',async()=>{
  const h=plateHarness({duration:19}),video={exterior:{approved:true,src:'assets/video/exterior.mp4'}};
  const run=playArrival({mode:'production',approved:true,video,live:{exterior:true,interior:true},...h});
  await h.ready();await new Promise(r=>setImmediate(r));
  h.advance(4.0);h.media[0].onerror();await run;
  assert.equal(h.stages.length,1);assert.equal(h.stages[0].interiorOnly,true);
  assert.equal(h.stages[0].disposed,1);assert.equal(h.frames.length,0);assert.equal(h.media[0].removed,1);
});

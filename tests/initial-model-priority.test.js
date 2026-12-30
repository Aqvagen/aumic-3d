import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {initialCharacterPreloadPlan,initialHeroPreloadPlan} from '../src/world/initial-model-priority.js';
import {MAREK_PROTOTYPE1_RUNTIME,EMIL_PROTOTYPE1_RUNTIME} from '../src/world/npc-run-motion.js';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const room=JSON.parse(read('assets/data/world/arrival.json')).rooms.find(r=>r.id==='loc_main');
const cfg=JSON.parse(read('assets/data/config.json'));
const radius=cfg.movement.isoHeight/(2*cfg.camera.aimZoom);
const shared=JSON.parse(read('assets/data/peaceful-animations.json')).library;
const near={
 arrival_queue_marek:{model:{url:MAREK_PROTOTYPE1_RUNTIME,height:1.8},clipLibrary:shared},
 emil_sato:{model:{url:EMIL_PROTOTYPE1_RUNTIME,height:1.8},clipLibrary:shared}
};

test('actual Arrival spawn prioritizes Marek and Emil before authored farther order, then their single shared library',()=>{
 assert.deepEqual(room.spawn,{x:0,z:-2,facing:3.141593});
 const authored=room.npcs.map(n=>n.id);
 assert.deepEqual(authored,['cross','vonom','mira','guard','arrival_patrol_b','emil_sato','arrival_queue_marek']);
 const distances=Object.fromEntries(room.npcs.map(n=>[n.id,Math.hypot(n.x-room.spawn.x,n.z-room.spawn.z)]));
 assert.equal(+distances.arrival_queue_marek.toFixed(2),1.3);assert.equal(+distances.emil_sato.toFixed(2),2.6);
 assert.ok(distances.cross>radius);
 // Exact registry uses these constants and shared library for the two current
 // placed NPCs; synthetic far definitions must never get a preload.
 const data=read('src/data.js');
 assert.ok(data.includes("queueCivilian('arrival_queue_marek',MAREK_PROTOTYPE1_RUNTIME"));
 assert.ok(data.includes("queueCivilian('emil_sato',EMIL_PROTOTYPE1_RUNTIME"));
 const plan=initialCharacterPreloadPlan(room.npcs,room.spawn,radius,n=>near[n.id]??{model:{url:n.id+'.glb'}});
 assert.deepEqual(plan.map(x=>[x.id,x.kind,x.url]),[
  ['arrival_queue_marek','model',MAREK_PROTOTYPE1_RUNTIME],
  ['emil_sato','model',EMIL_PROTOTYPE1_RUNTIME],
  ['arrival_queue_marek','library',shared]
 ]);
 assert.deepEqual(room.npcs.map(n=>n.id),authored,'scene creation and routines retain authored order');
});

test('only selected known near registry GLB sources; no custom texture, custom model, FBX, far or duplicate source',()=>{
 const npcs=[{id:'hidden',x:0,z:1},{id:'custom',x:0,z:1},{id:'texture',x:0,z:1},{id:'fbx',x:0,z:1},{id:'far',x:99,z:0},{id:'a',x:1,z:0},{id:'b',x:1,z:0}];
 const selected=npcs.filter(n=>n.id!=='hidden');
 const defs={texture:{model:{url:'paint.glb',texture:'custom.png'}},fbx:{model:{url:'legacy.fbx'}},far:{model:{url:'far.glb'}},a:{model:{url:'a.glb'},clipLibrary:'library.glb'},b:{model:{url:'a.glb'},clipLibrary:'library.glb'}};
 assert.deepEqual(initialCharacterPreloadPlan(selected,{x:0,z:0},2,n=>defs[n.id]).map(x=>x.url),['a.glb','library.glb']);
 const builder=read('src/world/builder.js'),world=read('src/world/index.js');
 assert.ok(builder.includes('if(npcModelOf(npc))return null'));
 assert.ok(builder.includes('for(const {url} of plan)loadModel(url).catch(()=>{});'));
 assert.ok(world.includes('initial&&roomId===MAIN_ROOM?'));
 assert.equal((world.match(/buildInto\(world, roomId, slice, true\)/g)||[]).length,1);
 assert.ok(world.slice(world.indexOf('export async function mountWorldNew')).includes('buildInto(world, roomId, slice, true)'));
});

test('current Noah model and exactly its required shared clip source are requested before world mount, same loader identity',async()=>{
 const {CHARACTERS}=await import('../src/data.js');
 const hero=CHARACTERS.noa,model=hero.model.url,library=hero.clipLibrary;
 assert.equal(library,'./assets/models/GG_CLIPS_ONLY.glb');
 assert.notEqual(model,library);
 assert.deepEqual(initialHeroPreloadPlan([hero]),[model,library]);
 assert.ok(Object.values(hero.anims).every(spec=>spec.split('#')[0]===library));
 const other={model:{url:'other.glb'},clipLibrary:'never-preload.glb'};
 assert.deepEqual(initialHeroPreloadPlan([hero,other,{model:{url:'custom.glb',texture:'skin.png'}},{model:{url:'legacy.fbx'}}]),[model,'other.glb',library]);
 assert.deepEqual(initialHeroPreloadPlan([{model:{url:'same.glb'},clipLibrary:'same.glb'}, {model:{url:'same.glb'}}]),['same.glb']);
 assert.deepEqual(initialHeroPreloadPlan([{model:{url:'custom.glb',texture:'skin.png'},clipLibrary:'not-needed.glb'}]),[]);
 const engine=read('src/engine.js'),player=read('src/world/player.js');
 const earliest=engine.indexOf('for (const url of initialHeroPreloadPlan');
 assert.ok(earliest>=0&&earliest<engine.indexOf('await mountWorldNew'));
 assert.ok(engine.slice(earliest,engine.indexOf('await mountWorldNew')).includes('loadModel(url).catch(() => {})'));
 assert.ok(player.includes('if (library) files.add(library)')&&player.includes('clipLibrary(file, manager)')&&player.includes('return loadModel(file, { manager })'));
});
test('actual loadModel promise cache coalesces early/ordinary requests including failure and a later retry',async()=>{
 const source=read('src/world/fabrics/model.js');
 const start=source.indexOf('export function loadModel('),end=source.indexOf('\n}',start)+2;
 const requests=[],templates=new Map(),retiring=new Map();let fail=false;
 const ctx={templates,retiring,modelLoadTrace:null,GLB_EXT:'glb',pathOf:p=>p,THREE:{Cache:{remove(){}}},failureOf:(_,error)=>error,
  loadOf:(url,opts)=>{requests.push({url,opts});if(fail)throw Error('fixture unavailable');return Promise.resolve({url,source:'glb'})}};
 runInNewContext(source.slice(start,end).replace('export function','function'),ctx);
 const plan=initialCharacterPreloadPlan(room.npcs,room.spawn,radius,n=>near[n.id]);
 const pending=plan.map(x=>ctx.loadModel(x.url));
 const ordinary=plan.map(x=>ctx.loadModel(x.url,{manager:{fixture:true}}));
 for(let i=0;i<plan.length;i++)assert.equal(pending[i],ordinary[i]);
 await Promise.all(ordinary);
 assert.deepEqual(requests.map(x=>x.url),plan.map(x=>x.url));
 fail=true;const first=ctx.loadModel('failure.glb'),second=ctx.loadModel('failure.glb',{manager:{}});
 assert.equal(first,second);await assert.rejects(first,/fixture unavailable/);
 fail=false;await ctx.loadModel('failure.glb');assert.equal(requests.filter(x=>x.url==='failure.glb').length,2);
});

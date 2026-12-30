import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createCharacterPreparationQueue,afterPreparationFrame,roomCharacterWork,publishCharacter,stageCharacterMaps} from '../src/world/character-preparation.js';

test('hero priority then FIFO, one atomic rig and a natural yield only after CPU budget',async()=>{
 let clock=0,yields=0,active=false;const order=[];
 const queue=createCharacterPreparationQueue({now:()=>clock,yieldFrame:async()=>{assert.equal(active,false);order.push('frame');yields++},budgetMs:12});
 const job=(name,ms,hero=false)=>queue.run(()=>{assert.equal(active,false);active=true;order.push(name);clock+=ms;active=false;return name},{hero});
 const a=job('npc1',13),b=job('npc2',4),c=job('hero',14,true),d=job('npc3',4);
 assert.deepEqual(await Promise.all([a,b,c,d]),['npc1','npc2','hero','npc3']);
 assert.deepEqual(order,['hero','frame','npc1','frame','npc2','npc3']);assert.equal(yields,2);
});

test('light jobs and natural idle incur no delay; failed atomic jobs release subsequent work',async()=>{
 let clock=0,yields=0;const queue=createCharacterPreparationQueue({now:()=>clock,yieldFrame:async()=>{yields++},budgetMs:12});
 const a=queue.run(()=>{clock+=3;return 1}),b=queue.run(()=>{clock+=4;return 2});
 assert.deepEqual(await Promise.all([a,b]),[1,2]);assert.equal(yields,0);
 const failed=queue.run(()=>{clock+=7;throw Error('fixture preparation')});
 const later=queue.run(()=>{clock+=1;return 3});
 await assert.rejects(failed,/fixture preparation/);assert.equal(await later,3);assert.equal(yields,1);
 clock+=50;assert.equal(await queue.run(()=>4),4);assert.equal(yields,1);
});

test('actual preparation yield has bounded completion without RAF and room readiness still tests stale token',async()=>{
 const started=performance.now();await afterPreparationFrame();assert.ok(performance.now()-started<500);
 const src=readFileSync(new URL('../src/world/player.js',import.meta.url),'utf8');
 const scheduled=src.indexOf('return characterPreparationQueue.run(()=>{');
 assert.ok(scheduled>0);
 assert.ok(src.indexOf('if (tpl.rigs.has(key))',scheduled)>scheduled);
 assert.ok(src.indexOf('groundClips(tpl, batch, root',scheduled)>scheduled);
 assert.ok(src.includes("const order = {hero:def.id==='noa' && !work,priority:work?.priority}"));
 const installed=src.indexOf('loadPreferred().then');
 const stale=src.indexOf('if (stale()) {',src.indexOf('function installPrepared',installed));
 assert.ok(stale>installed&&stale<src.indexOf('ctl.root.add(model);',installed));
});

test('actual Arrival positions: hero, close NPCs, reselect after movement, hidden last, warm reload without forced frames',async()=>{
 const read=p=>JSON.parse(readFileSync(new URL('../assets/data/'+p,import.meta.url),'utf8'));
 const room=read('world/arrival.json').rooms.find(r=>r.id==='loc_main'),cfg=read('config.json');
 let origin=room.spawn;
 const owner={origin:()=>origin,radius:cfg.movement.isoHeight/(2*cfg.camera.aimZoom),renderer:{},live:()=>true};
 const work={},templates={},order=[];
 for(const position of room.npcs){
  work[position.id]=roomCharacterWork({position,visible:position.id!=='mira'},owner);
  templates[position.id]={};
 }
 assert.equal(work.arrival_queue_marek.priority(),1);assert.equal(work.emil_sato.priority(),1);
 assert.equal(work.cross.priority(),0);assert.equal(work.mira.priority(),-1);
 const queue=createCharacterPreparationQueue({now:()=>0,yieldFrame:async()=>{
   order.push('frame');origin=room.npcs.find(n=>n.id==='vonom');
 }});
 const load=id=>publishCharacter(work[id],templates[id],()=>order.push(id),queue);
 const ids=['mira','cross','vonom','emil_sato','arrival_queue_marek'];
 await Promise.all([...ids.map(load),queue.run(()=>order.push('hero'),{hero:true})]);
 assert.deepEqual(order.slice(0,4),['hero','emil_sato','frame','vonom']);
 assert.equal(order.at(-1),'mira');assert.equal(order.filter(s=>s==='frame').length,4);
 order.length=0;
 await Promise.all(ids.map(load));
 assert.equal(order.includes('frame'),false);
});

test('uploads share the rig budget and are versioned, optional and cancellable per owner',async()=>{
 let clock=0,live=true;const uploads=[],reports=[];
 const queue=createCharacterPreparationQueue({now:()=>clock,yieldFrame:async()=>uploads.push('frame')});
 const renderer={initTexture(tex){clock+=13;uploads.push(tex.id);if(tex.fail)throw Error('optional')}};
 const work={renderer,live:()=>live,priority:()=>1};
 const map={id:'color',version:1,isTexture:true,image:{width:512,height:512}};
 const pbr={...map,id:'pbr',fail:true};
 const model={traverse(fn){fn({isMesh:true,material:[{map,roughnessMap:pbr,metalnessMap:pbr},{map}]})}};
 const stage=()=>stageCharacterMaps(model,work,r=>reports.push(r),queue);
 await stage();assert.deepEqual(uploads,['color','frame','pbr']);assert.equal(reports[0].mapErrors,1);
 pbr.fail=false;
 await Promise.all([stage(),stage()]);
 assert.equal(uploads.filter(x=>x==='pbr').length,2);
 map.version++;
 const pending=stage();live=false;await pending;
 assert.equal(uploads.filter(x=>x==='color').length,1);
 live=true;await stage();assert.equal(uploads.filter(x=>x==='color').length,2);
 assert.equal(stageCharacterMaps(model,{...work,renderer:{}},null,queue),undefined);
});

test('late KHR shader submission is subtree-only, uses actual scene lights and restores the composer target even on error',()=>{
 const src=readFileSync(new URL('../src/engine/camera.js',import.meta.url),'utf8');
 const start=src.indexOf('function warmStartShaders(');
 const fn=src.slice(start,src.indexOf('\n}',start)+2);
 let has=false,fail=false,active='previous';
 const calls=[],scene={},camera={},object={},buffer={};
 const renderer={extensions:{has:k=>has&&k==='KHR_parallel_shader_compile'},
  getRenderTarget:()=>active,setRenderTarget:t=>active=t,
  compile(...args){calls.push([...args,active]);if(fail)throw Error('link')}};
 const prepared=[];
 const effects={prepareMaterials(root){prepared.push([root,active,calls.length]);}};
 const ctx={renderer,scene,effects,syncCounter(){},deps:{camera},composer:{readBuffer:buffer},console:{warn(){}}};
 runInNewContext(fn,ctx);
 ctx.warmStartShaders('character',object);assert.equal(calls.length,0);
 assert.equal(prepared.length,0);
 has=true;assert.equal(ctx.warmStartShaders('character',object),true);
 assert.deepEqual(prepared,[[object,buffer,0]]);
 assert.deepEqual(calls[0],[object,camera,scene,buffer]);assert.equal(active,'previous');
 fail=true;ctx.warmStartShaders('character',object);assert.equal(active,'previous');
 fail=false;ctx.warmStartShaders('scene');
 assert.deepEqual(prepared.at(-1),[scene,buffer,2]);
 assert.deepEqual(calls.at(-1),[scene,camera,buffer]);
 assert.equal(active,'previous');
});

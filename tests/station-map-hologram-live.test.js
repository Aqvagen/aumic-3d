import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadWorld} from '../src/world/loader.js';
import {grantMap,visitRoom,visibleMap,mapRoomStatus} from '../src/core/station-map.js';
import {CAMP_MAP_SOURCES,isCampaignMapRoom} from '../src/core/station-map-catalog.js';
import {buildLiveHologramData,placeLiveRoom,prepareLiveHologramElements} from '../src/ui2/station-map-hologram-live.js';
import {t} from '../src/i18n.js';
const world=await loadWorld(),design=JSON.parse(await readFile(new URL('../docs/R7-STATION-GEOMETRY-PROPOSAL-03.json',import.meta.url),'utf8'));
const eligible=world.rooms.filter(r=>isCampaignMapRoom(r.id)),ids=eligible.map(r=>r.id);
const candidates=eligible.map(r=>({id:r.id,module:r.module,name:r.name,rect:r.rect,h:r.h,access:r.access||0,blocked:!!(r.locked||r.lockdown)}));
const load=async name=>JSON.parse(await readFile(new URL('../assets/data/station-hologram/'+name+'.json',import.meta.url),'utf8'));
async function build(map,player,allowTravel=true){
 const requested=[],{rooms,links}=visibleMap(map,candidates,world.links);
 const data=await buildLiveHologramData({world,map,player,flags:{},rooms,links,allowTravel,
  nameOf:r=>t(r.name),moduleOf:r=>t('module.'+r.module),readAsset:async n=>{requested.push(n);return load(n);}});
 return {data,requested};
}
test('live M uses current authored room transforms, exact approved V03 corners and module depth',async()=>{
 for(const m of design.modules){
  const manifest=await load(m.id);assert.equal(manifest.rooms,undefined);assert.equal(manifest.name,undefined);
  assert.ok(manifest.reserve_volumes.every(r=>!Object.hasOwn(r,'name')));
  for(const r of m.rooms){
   const live=candidates.find(x=>x.id===r.id);if(!live)continue;
   const actual=placeLiveRoom(live,manifest);assert.ok(actual,r.id);
   if(JSON.stringify(live.rect)===JSON.stringify(r.authored_rect)){
    assert.ok(actual.global_center.every((v,i)=>Math.abs(v-r.global_center[i])<1e-4));
    assert.ok(actual.global_corners.every((p,j)=>p.every((v,i)=>Math.abs(v-r.global_corners[j][i])<1e-4)),r.id);
   }
  }
 }
});
test('before official map grant only current visited room/module asset fetched, no undiscovered branch or owner data',async()=>{
 const map=visitRoom({},'loc_main',ids),{data,requested}=await build(map,{location:'loc_main',access:0});
 assert.deepEqual(requested.sort(),['arrival','bulk']);assert.deepEqual(data.modules.map(m=>m.id),['arrival']);
 assert.deepEqual(data.modules[0].rooms.map(r=>r.id),['loc_main']);assert.equal(data.connections.length,0);
 assert.equal(data.passages.length,0);assert.deepEqual(data.routes,{});
});
test('official map loads only known modules, link data and current real travel eligibility',async()=>{
 let map=grantMap({},'official_work',CAMP_MAP_SOURCES);
 for(const id of ['loc_main','loc_corridor','loc_medbay','loc_cocoon_hub'])map=visitRoom(map,id,ids);
 const player={location:'loc_main',access:1},{data,requested}=await build(map,player);
 assert.deepEqual(requested.sort(),['arrival','bulk','cocoon','heart','link-arrival-cocoon','link-cocoon-heart']);
 assert.equal(data.modules.reduce((n,m)=>n+m.rooms.length,0),11);
 assert.equal(data.passages.length,10);assert.deepEqual(data.connections.map(c=>c.id),['A1','L2']);
 assert.equal(data.routes.loc_cocoon_hub.length,2);assert.equal(data.routes.loc_cocoon_workers,undefined);
 for(const id of ['loc_korda_service','loc_cocoon_water','loc_dock_technical','loc_security_post','loc_arena_ares','ten','S6'])assert.ok(!JSON.stringify(data).includes('"'+id+'"'),id);
 const blocked=(await build(map,{...player,access:0})).data;
 assert.ok(blocked.passages.some(p=>p.state==='restricted'));assert.equal(blocked.routes.loc_cocoon_hub,undefined);
 const disabled=(await build(map,player,false)).data;assert.deepEqual(disabled.routes,{});
});
test('M only allocates renderer after opening and disposes it on close; render request uses active modal gate',async()=>{
 const game=await readFile(new URL('../src/ui2/station-map.js',import.meta.url),'utf8');
 const renderer=await readFile(new URL('../src/ui2/station-hologram-renderer.js',import.meta.url),'utf8');
 assert.ok(game.indexOf("await import('./station-hologram-renderer.js')")>game.indexOf('async function open()'));
 assert.match(game,/generation\+\+;root.hidden=true;hologram\?\.dispose\(\)/);
 assert.match(game,/active:\(\)=>token===generation&&!root.hidden&&!travelPending/);
 assert.match(renderer,/!document.hidden&&activeNow\(\)/);
 assert.match(renderer,/renderer.dispose\(\);renderer.forceContextLoss\(\)/);
 assert.match(game,/await onTravel\?\.\(room.id\)/);
});

test('localized hologram copy keys exist and preserve the dynamic labels',async()=>{
 const paths=['../src/ui2/station-hologram-renderer.js','../src/ui2/station-map-hologram-live.js'];
 for(const path of paths){
  const source=await readFile(new URL(path,import.meta.url),'utf8');
  const keys=[...source.matchAll(/t\('([^']+)'/g)].map(m=>m[1]).filter(k=>k.startsWith('map.hologram.'));
  assert.ok(keys.length>0,path);
  for(const key of new Set(keys))assert.ok(t(key),key);
 }
 assert.equal(t('map.hologram.module_summary',{count:3,floor:'-4'}),'3 помещ. · Y -4 м');
 assert.equal(t('map.hologram.room_dimensions',{w:2,d:3,h:4,access:1}),'2 × 3 × 4 м · допуск 1');
 assert.equal(t('map.hologram.known_count',{modules:2,rooms:7}),'2 модулей / 7 помещений');
 assert.equal(t('demo.companion_name'),'Напарник');
});


test('live map turn and zoom controls have localized descriptive titles and accessible names',()=>{
 const old=globalThis.document;
 class El{
  constructor(){this.children=[];this.dataset={};this.attrs={};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(key,value){this.attrs[key]=value;}
 }
 globalThis.document={createElement:()=>new El()};
 try{
  const {controlRoot}=prepareLiveHologramElements({view:new El(),list:new El(),side:new El(),label:t});
  for(const [attr,value,key] of [['turn','-1','map.cutaway_turn_left'],['turn','1','map.cutaway_turn_right'],['zoom','-1','hud.minimap_zoom_out'],['zoom','1','hud.minimap_zoom_in']]){
    const button=controlRoot.children.find(n=>n.dataset[attr]===value);
    assert.ok(button,key);assert.ok(t(key),key);assert.equal(button.title,t(key));
    assert.equal(button.attrs['aria-label'],t(key));assert.notEqual(button.title,button.textContent);
  }
 }finally{globalThis.document=old;}
});

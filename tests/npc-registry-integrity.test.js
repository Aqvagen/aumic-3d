import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {CHARACTERS,LEGACY_NOA_COPY,publicNpcIdentity} from '../src/data.js';
import {projectArrivalNPCs} from '../src/core/arrival-world.js';
import {t} from '../src/i18n.js';
import roster from '../assets/data/npcs.json' with {type:'json'};
import dialogues from '../assets/data/dialogs.json' with {type:'json'};
import codex from '../assets/data/codex.json' with {type:'json'};
const folder=new URL('../assets/data/world/',import.meta.url);
const rooms=readdirSync(folder).filter(n=>n.endsWith('.json')).flatMap(n=>JSON.parse(readFileSync(new URL(n,folder),'utf8')).rooms||[]);
const placed=rooms.flatMap(room=>(room.npcs||[]).map(npc=>({room,npc})));
const inside=(r,p)=>p.x>=r.x-r.w/2&&p.x<r.x+r.w/2&&p.z>=r.z-r.d/2&&p.z<r.z+r.d/2;
const modelExists=url=>typeof url==='string'&&existsSync(new URL('../'+url.replace(/^\.\//,'').split('#')[0],import.meta.url));
test('authored NPC placements and routes across current station resolve registry, dialogue, translated names and model/fallback',()=>{
 const fallback=LEGACY_NOA_COPY.model.url;assert.ok(modelExists(fallback));
 let count=0,generic=0;const byRoom=new Set();
 for(const {room,npc} of placed){
  const key=room.id+'/'+npc.id,modelId=npc.characterId||npc.id;assert.ok(!byRoom.has(key),key);byRoom.add(key);
  assert.ok(Object.hasOwn(roster,modelId),key);assert.ok(Object.hasOwn(dialogues,npc.dialogue),key);
  const identity=publicNpcIdentity(npc.id,{},npc.name,npc.role);assert.ok(identity?.name,key);assert.equal(identity.name,t(npc.name),key);
  for(const name of [npc.name,npc.role,roster[modelId].name,roster[modelId].role])if(name)assert.ok(t(name),key+'/'+name);
  if(roster[modelId].model)assert.ok(modelExists(roster[modelId].model),key);
  const def=CHARACTERS[modelId]||CHARACTERS[npc.id];const url=npc.model||def?.model?.url||fallback;assert.ok(modelExists(url),key);
  if(!npc.model&&!def?.model?.url)generic++;
  for(const point of [npc,...(npc.routine?.points||[])]){assert.ok(Number.isFinite(point.x)&&Number.isFinite(point.z)&&inside(room.rect,point),key);count++;}
 }
 assert.ok(placed.length>=34);assert.ok(count>=106);assert.ok(generic>0);
 const main=rooms.find(r=>r.id==='loc_main');
 for(const [id,key] of [['guard','arrival_officer_clark'],['arrival_patrol_b','arrival_officer_ramirez']]){
  const placement=main.npcs.find(n=>n.id===id);assert.equal(placement.characterId,'guard_officer');assert.equal(placement.dialogue,key+'.hub');
  assert.ok(!Object.hasOwn(roster,key));assert.ok(!Object.values(codex.entries).some(e=>e.speaker===id||e.speaker===key));
 }
});
test('cross-room duplicates project mutually exclusively for every relevant authored flag combination',()=>{
 const groups=new Map();for(const {room,npc} of placed){const a=groups.get(npc.id)||[];a.push({room,npc});groups.set(npc.id,a);}
 const duplicates=[...groups].filter(([,a])=>a.length>1);assert.deepEqual(duplicates.map(([id])=>id).sort(),['lin_zhao','luis_costa','vonom']);
 for(const [id,a] of duplicates){
  const keys=[...new Set(a.flatMap(({npc})=>[npc.requiresFlag,npc.unlessFlag,...(npc.unlessFlags||[])].filter(Boolean)))];
  let active=0;
  for(let mask=0;mask<2**keys.length;mask++){
   const flags=Object.fromEntries(keys.map((k,i)=>[k,!!(mask&(1<<i))]));
   const visible=a.filter(({room})=>projectArrivalNPCs(room,flags).some(n=>n.id===id));
   assert.ok(visible.length<=1,id+': '+JSON.stringify(flags));active+=visible.length;
  }
  assert.ok(active>=2,id);
 }
});

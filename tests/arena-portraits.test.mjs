import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';import {arenaPortraitFace} from '../src/ui2/arena-portraits.js';
const world=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url)));
const expected={'crimson_sentinel.glb':'arena-crimson','helios_v4.glb':'arena-helios','neon_sentinel.glb':'arena-neon','aegis_nova.glb':'arena-aegis'};
test('Arena portraits are exact authored model matches; never override other actors by type',()=>{
 const rooms=world.rooms.filter(r=>['loc_arena_ares','loc_arena_builds'].includes(r.id));
 assert.equal(rooms.length,2);
 for(const room of rooms)for(const e of room.enemies){
  const face=expected[e.model.split('/').at(-1)];assert.ok(face,'unknown current model '+e.model);
  assert.equal(arenaPortraitFace(e),face,e.id);
 }
 const builds=rooms.find(r=>r.id==='loc_arena_builds');
 for(const id of ['loc_arena_builds_01_mark','loc_arena_builds_04_support']){
  const e=builds.enemies.find(x=>x.id===id);assert.ok(e,id);
  assert.equal(e.model,'assets/models/characters/helios_technician/helios_v4.glb');
  assert.equal(arenaPortraitFace(e),'arena-helios');
 }
 assert.equal(arenaPortraitFace({id:'some_guard',type:'guard'}),null);assert.equal(arenaPortraitFace({id:'noa'}),null);
});

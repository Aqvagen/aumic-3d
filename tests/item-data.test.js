import test from 'node:test';
import assert from 'node:assert/strict';
import ordinary from '../assets/data/items.json' with {type:'json'};
globalThis.window={};
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {ITEMS}=await import('../src/data.js');
const {ITEM_USES}=await import('../src/games.js');
const {t}=await import('../src/i18n.js');
const {equipmentItemDefs}=await import('../src/core/equipment.js');
const {droneItemDefs}=await import('../src/core/drone-system.js');
const {Game,State,Save,Items}=await import('../src/core.js');
test('ordinary item JSON resolves all existing localisation, refs, and metadata; other registries retain precedence',()=>{
 for(const [id,record] of Object.entries(ordinary)){
  assert.ok(ITEMS[id],id);
  const expected={};
  for(const [k,v] of Object.entries(record)){
   if(k==='nameKey')expected.name=t(v);
   else if(k==='descKey')expected.desc=t(v);
   else if(k==='useRef'){assert.ok(Object.hasOwn(ITEM_USES,v),id);expected.use=ITEM_USES[v];}
   else expected[k]=v;
  }
  assert.deepEqual(ITEMS[id],expected,id);
  assert.ok(ITEMS[id].name&&ITEMS[id].desc,id);
 }
 for(const catalog of [droneItemDefs,equipmentItemDefs]){
  for(const [id,record] of Object.entries(catalog)){
   if(!Object.hasOwn(ordinary,id)&&(!Object.hasOwn(equipmentItemDefs,id)||catalog===equipmentItemDefs))assert.equal(ITEMS[id],record,id);
  }
 }
 assert.equal(ITEMS.medkit.use,ITEM_USES.medkit);
 assert.equal(ITEMS.masklink.name,'MaskLink');
 assert.equal(ITEMS.blackdrive.name,'BlackDrive');
 assert.equal(ITEMS.bio_suit.look,'soltrans');
 assert.deepEqual(ITEMS.keycard2.use,{access:2});
 assert.deepEqual(ITEMS.keycard3.use,{access:3});
 assert.deepEqual(ITEMS.datashard.use,{xp:15});
 assert.equal(ITEMS.bo_tape.codex,'cx_rec_bo');
 for(const [id,record] of Object.entries(ordinary))if(id.startsWith('grenade_'))assert.equal(ITEMS[id].use,undefined,id);
});
test('legacy inventory IDs survive actual save/load, and existing medkit handler works unchanged',()=>{
 Game.newGame(1,{intro:false});
 State.inv={medkit:2,grenade_frag:1,keycard2:1,datashard:1,pulse_rifle:1};
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);
 for(const [id,count] of Object.entries({medkit:2,grenade_frag:1,keycard2:1,datashard:1,pulse_rifle:1}))assert.equal(Items.count(id),count,id);
 State.player.hp=1;
 const max=State.player.hpMax??State.player.maxHp;
 assert.equal(Items.use('medkit'),true);
 assert.equal(Items.count('medkit'),1);
 assert.equal(State.player.hp,Math.min(max,1+ITEM_USES.medkit.hp));
});

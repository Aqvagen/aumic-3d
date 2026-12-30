import test from 'node:test';
import assert from 'node:assert/strict';
globalThis.window={};
const {State,Game,Save,Items}=await import('../src/core.js');
const {ITEMS}=await import('../src/data.js');
const eq=await import('../src/core/equipment.js');
const {t}=await import('../src/i18n.js');
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};

const BASE={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
const SET_IDS=['flex','ap','monolith','lavoisier','kepler','maul'];
const QUEST_IDS=['masklink','chips','bo_tape','manifest','ledger_kov','archive_lodge','blackdrive','keycard2','keycard3','moss','detonator','datashard'];
const LEGACY_IDS=['cf_sting','shock_needler','pressure_line','glasshot','arc_emitter','ir_lash','pulse_rifle','scattergun','thermal_projector','toxin_projector','paralyzer','ak90sp','cf_vest','bio_suit','riot_vest','cf_glove','medkit','grenade_thermal','grenade_frag','grenade_flash','grenade_paralytic','grenade_emp','grenade_acid','grenade_smoke','stimulator','suppression_module'];
const EXPECTED_COMPAT={
  light:{light:{},medium:{attrs:{body:-1,reflex:-1}},heavy:{attrs:{body:-2,reflex:-2}}},
  medium:{light:{},medium:{},heavy:{ap:-2,initiative:-2}},
  heavy:{light:{defense:-2,resistPP:-25},medium:{},heavy:{}}
};

function setParts(setId){return Object.keys(eq.EQUIPMENT).filter(id=>eq.EQUIPMENT[id].set===setId);}
function gearWithSetParts(setId,count){
  let g=eq.normalizeGear({});
  for(const id of setParts(setId).slice(0,count)) g=eq.gearWithItem(g,id);
  return g;
}
function setup(){
  Game.newGame(1,{intro:false});
  const p=State.player;
  p.activeMember='noa';
  p.hp=31;
  p.gear={handL:null,handR:'cf_sting',body:'cf_vest'};
  p.gears={noa:p.gear,test_mate:{handL:null,handR:'glasshot',body:'cf_vest'}};
  p.members={noa:{hp:31},test_mate:{hp:25,hpMax:50,maxHp:50,attrs:{body:3,reflex:2,tech:2,perception:2,charisma:2,will:2},level:1,xp:0,points:1}};
  State.inv={layer_flex:1,head_flex:1,layer_monolith:1,head_monolith:1,implant_monolith:1,glasshot:1,riot_vest:1,medkit:1};
  return {off(){}};
}

test('EQ-01: catalog contains 80 equipment ids, all resolvable',()=>{
  const ids=Object.keys(eq.EQUIPMENT);
  assert.equal(ids.length,80);
  for(const id of ids) assert.ok(eq.isEquipmentId(id),id);
  assert.equal(Object.keys(eq.equipmentItemDefs).length,80);
});

test('EQ-01: six sets, each with six unique parts and thresholds 3/4/5/6',()=>{
  assert.deepEqual(eq.SET_IDS,SET_IDS);
  for(const id of SET_IDS){
    const parts=setParts(id);
    assert.equal(parts.length,6);
    assert.equal(new Set(parts).size,6);
    assert.deepEqual(Object.keys(eq.SETS[id].thresholds),['3','4','5','6']);
  }
});

test('EQ-01: compatibility matrix covers all nine suit/layer combinations',()=>{
  for(const suit of ['light','medium','heavy'])for(const layer of ['light','medium','heavy']){
    const c=eq.compatibilityForTypes(suit,layer);
    assert.equal(c.suitType,suit);
    assert.equal(c.layerType,layer);
    assert.deepEqual(c.penalty,EXPECTED_COMPAT[suit][layer]);
    assert.equal(c.mismatch,Object.keys(EXPECTED_COMPAT[suit][layer]).length>0);
  }
});

test('EQ-01: set thresholds are cumulative; 3 parts reach only tier 3; full set reaches all',()=>{
  // «3+3»: a set assembles from 3 core parts plus 3 more
  for(const id of SET_IDS){
    const parts=setParts(id);
    assert.equal(parts.slice(0,3).length,3);
    assert.equal(parts.slice(3).length,3);
  }
  const r3=eq.computeEquipment(gearWithSetParts('flex',3),BASE);
  assert.equal(r3.sets.flex.count,3);
  assert.deepEqual(r3.sets.flex.activeThresholds,[3]);
  assert.equal(r3.sets.flex.thresholds['3'].active,true);
  assert.equal(r3.sets.flex.thresholds['4'].active,false);
  assert.equal(r3.sets.flex.thresholds['4'].reached,false);
  const r6=eq.computeEquipment(gearWithSetParts('flex',6),BASE);
  assert.equal(r6.sets.flex.count,6);
  assert.deepEqual(r6.sets.flex.activeThresholds,[3,4,5,6]);
  assert.equal(r6.sets.flex.thresholds['6'].active,true);
  assert.equal(r6.sets.flex.thresholds['6'].reached,true);
});

test('EQ-01: set parts are unique and an id placed in a wrong slot is not counted twice',()=>{
  for(const id of SET_IDS){
    const parts=setParts(id);
    assert.equal(new Set(parts).size,parts.length);
  }
  const r=eq.computeEquipment({layer:'layer_flex',head:'layer_flex'},BASE);
  assert.equal(r.sets.flex.count,1);
  assert.deepEqual(r.sets.flex.parts,['layer_flex']);
});

test('EQ-01: suit/layer mismatch applies penalty, disables set bonuses, keeps item effects',()=>{
  const r=eq.computeEquipment({body:'suit_transit',layer:'layer_maul'},BASE);
  assert.equal(r.compatibility.mismatch,true);
  assert.deepEqual(r.compatibility.penalty,{attrs:{body:-2,reflex:-2}});
  for(const id of SET_IDS){
    assert.equal(r.sets[id].disabled,true);
    assert.equal(r.sets[id].activeThresholds.length,0);
    assert.equal(r.sets[id].effects.length,0);
  }
  assert.ok(r.itemEffects.length>0);
  const r2=eq.computeEquipment({body:'suit_transit',layer:'layer_maul'},{body:5,reflex:5,tech:2,perception:2,charisma:2,will:2});
  assert.equal(r2.attrs.body,3);
  assert.equal(r2.attrs.reflex,3);
  const r3=eq.computeEquipment({body:'suit_transit',layer:'layer_flex'},BASE);
  assert.equal(r3.compatibility.mismatch,false);
  assert.equal(r3.sets.flex.disabled,false);
  assert.equal(r3.sets.flex.count,1);
});

test('EQ-01: effective attributes clamp at 1 and HP uses effective attributes; equip change clamps HP without free heal',()=>{
  const r=eq.computeEquipment({body:'suit_transit',layer:'layer_maul'},{body:1,reflex:2,tech:2,perception:2,charisma:2,will:2});
  assert.equal(r.attrs.body,1);
  assert.equal(r.maxHp,22);
  const member={attrs:{...BASE},hp:15,hpMax:20,maxHp:20};
  const gear=gearWithSetParts('monolith',3);
  const max=eq.syncGearHealth(member,gear,member.attrs,'equip');
  assert.equal(max,32);
  assert.equal(member.hpMax,32);
  assert.equal(member.hp,15);
  const member2={attrs:{...BASE},hp:30,hpMax:32,maxHp:32};
  eq.syncGearHealth(member2,{},member2.attrs,'equip');
  assert.equal(member2.hp,26);
  assert.equal(member2.hpMax,26);
});

test('EQ-01: equipment equips are per character and survive save/load',()=>{
  setup();
  assert.equal(Items.equip('layer_flex',undefined,'noa'),true);
  assert.equal(Items.equip('head_flex',undefined,'test_mate'),true);
  assert.equal(Items.equipped('layer','noa'),'layer_flex');
  assert.equal(Items.equipped('head','test_mate'),'head_flex');
  assert.equal(Items.equipped('layer','test_mate'),null);
  assert.equal(Items.equipped('head','noa'),null);
  assert.equal(Items.equip('layer_flex','head','noa'),false);
  assert.equal(Items.equipped('layer','noa'),'layer_flex');
  const saved=JSON.parse(Save.serialize());
  Game.newGame(1,{intro:false});
  assert.equal(Save.apply(saved),true);
  assert.equal(Items.equipped('layer','noa'),'layer_flex');
  assert.equal(Items.equipped('head','test_mate'),'head_flex');
});

test('EQ-01: quest item ids and legacy ids are preserved; equipment items carry no economy fields',()=>{
  for(const id of QUEST_IDS) assert.ok(ITEMS[id],id);
  for(const id of LEGACY_IDS) assert.ok(ITEMS[id],id);
  for(const id of Object.keys(eq.EQUIPMENT)){
    for(const k of ['price','cost','economy','market','buy','sell']) assert.equal(eq.EQUIPMENT[id][k],undefined,id+'.'+k);
  }
});

test('EQ-01: default test inventory is accessible and equipment ids can be added and equipped',()=>{
  setup();
  assert.equal(Items.count('medkit'),1);
  State.inv.layer_flex=1;
  assert.equal(Items.count('layer_flex'),1);
  assert.equal(Items.equip('layer_flex',undefined,'noa'),true);
  assert.equal(Items.equipped('layer','noa'),'layer_flex');
});

test('EQ-01: slot labels and fixed inv.* strings resolve through i18n',()=>{
  for(const k of ['slot.layer','slot.head','slot.implant','slot.body','slot.belt','slot.accessory','slot.accessory1','slot.accessory2','slot.arm_left','slot.arm_right']) assert.ok(t(k),k);
  assert.equal(t('inv.effect'),'Эффект');
  assert.equal(t('inv.effective_hp'),'Эффективные HP: {hp}');
});

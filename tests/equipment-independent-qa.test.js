import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEquipment, EQUIPMENT } from '../src/core/equipment.js';
import { t } from '../src/i18n.js';
globalThis.window = {};
const { Game, State, Items, Skill, testCond, setPartyBattleItemUseHandler } = await import('../src/core.js');
const storage = new Map();
globalThis.localStorage = { getItem: k => storage.get(k) ?? null, setItem: (k,v) => storage.set(k,String(v)), removeItem: k => storage.delete(k) };
const attrs = {body: 2, reflex: 2, tech: 2, perception: 2, charisma: 2, will: 2};

test('EQ independent: actual 3+3 loadout activates two distinct tier-3 bonuses only', () => {
  const eq = computeEquipment({body:'suit_evam4', layer:'layer_lavoisier', head:'head_lavoisier', implant:'implant_lavoisier', belt:'belt_maul', accessory1:'acc_maul_a16', accessory2:'acc_maul_r16'}, attrs);
  assert.deepEqual(eq.sets.lavoisier.activeThresholds,[3]);
  assert.deepEqual(eq.sets.maul.activeThresholds,[3]);
  assert.equal(eq.attrs.will,3);
  assert.equal(eq.attrs.body,3);
  assert.equal(eq.hpMax,32);
  assert.equal(eq.attrs.reflex,2);
});

test('EQ independent: Lavoisier four-part static resistance stacks exactly once', () => {
  const gear = {body:'suit_evam4', layer:'layer_lavoisier', head:'head_lavoisier', implant:'implant_lavoisier', belt:'belt_lavoisier', accessory1:'acc_lavoisier_a18', accessory2:'acc_lavoisier_r18'};
  const full = computeEquipment(gear,attrs);
  assert.equal(full.resistPct.thermal,50);
  assert.equal(full.resistPct.chemical,50);
  assert.equal(full.resist.thermal,0.5);
  const mismatch = computeEquipment({...gear,body:'suit_transit'},attrs);
  assert.equal(mismatch.compatibility.mismatch,true);
  assert.equal(mismatch.resistPct.thermal,35);
  assert.equal(mismatch.resistPct.chemical,35);
});

test('EQ independent: legacy outer armor cannot bypass compatibility or add a second armor layer', () => {
  Game.newGame(1,{intro:false});
  const p=State.player;
  p.gear={body:'riot_vest',layer:'layer_flex',handR:'cf_sting'};
  p.gears={noa:p.gear}; p.activeMember='noa';
  const equipped=Items.loadout('noa');
  assert.equal(equipped.armor,'none');
  assert.equal(equipped.equipment.compatibility.suitType,'heavy');
  assert.equal(equipped.equipment.compatibility.mismatch,true);
  assert.equal(equipped.equipment.resistPct.kinetic,-25);
  assert.equal(equipped.gearDef,0);
  assert.equal(equipped.gearDr,0);
  p.gear.layer=null;
  assert.equal(Items.loadout('noa').armor,'riotvest');
});

test('EQ independent: item descriptions do not reveal references or Fractal origin', () => {
  for (const id of Object.keys(EQUIPMENT)) {
    const desc=t('item.'+id+'.desc');
    assert.ok(desc && desc!=='item.'+id+'.desc',id);
    assert.doesNotMatch(desc,/\u043e\u0442\u0441\u044b\u043b\u043a|star wars|batman|mirror.{0,2}s edge|HAL 9000|Halo|\u043a\u0432\u0435\u0441\u0442\u043e\u0432\u0430\u044f \u043d\u0430\u0433\u0440\u0430\u0434\u0430/i,id);
  }
  assert.doesNotMatch(t('item.implant_nexus.desc'),/\u0424\u0440\u0430\u043a\u0442\u0430\u043b/i);
});

test('EQ independent: story checks use effective gear attributes and scoped accessory bonuses', () => {
  Game.newGame(1,{intro:false});
  const p=State.player;
  p.attrs={...attrs,body:4,tech:2,charisma:2};
  p.gear={body:'suit_transit',layer:'layer_maul',accessory1:'acc_service2',accessory2:'acc_social4',implant:'implant_nexus'};
  p.gears={noa:p.gear};p.activeMember='noa';
  assert.equal(testCond({attr:['body',3]}).ok,false);
  assert.equal(Skill._check('tech',12,'outOfCombat').mod,4);
  assert.equal(Skill._check('charisma',12,'dialogue').mod,3);
  assert.equal(Skill._check('charisma',12,'outOfCombat').mod,2);
  assert.equal(Skill._check('tech',12,'combat').mod,3);
  assert.equal(p.attrs.body,4);
  assert.equal(p.attrs.tech,2);
  assert.doesNotThrow(()=>Game.setHero('noa'));
});


test('EQ independent: duplicate accessories do not stack or occupy both slots',()=>{
 Game.newGame(1,{intro:false});
 State.inv.acc_kepler_r21=2;
 assert.equal(Items.equip('acc_kepler_r21','accessory1','noa'),true);
 assert.equal(Items.equip('acc_kepler_r21','accessory2','noa'),false);
 assert.equal(Items.count('acc_kepler_r21'),1);
 const eq=computeEquipment({accessory1:'acc_kepler_r21',accessory2:'acc_kepler_r21'},attrs);
 assert.equal(eq.effects.filter(e=>e.id==='ranged_kill_restore_ap').length,1);
});
test('EQ independent: battle item routing cannot fall back to free inventory healing after AP refusal',()=>{
 Game.newGame(1,{intro:false});
 State.player.hp=5;State.inv.medkit=2;
 let calls=0;
 setPartyBattleItemUseHandler((id,ctx,member)=>{calls++;assert.equal(id,'medkit');assert.equal(member,'noa');return {ok:false,error:'no-ap'};});
 try {
  assert.equal(Items.use('medkit'),false);
  assert.equal(State.player.hp,5);
  assert.equal(Items.count('medkit'),2);
  assert.equal(calls,1);
 } finally {setPartyBattleItemUseHandler(null);}
});

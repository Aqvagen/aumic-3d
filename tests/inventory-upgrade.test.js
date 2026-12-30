import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {inventoryKind,slotFilter,inventoryIcon,chooseEquipSlot} from '../src/ui2/inventory-ui.js';
import {createBattle} from '../src/combat/core.js';
import {computeEquipment,EQUIPMENT,gearWithItem,planSetEquip} from '../src/core/equipment.js';
import {droneSlotHtml,liveDroneHtml} from '../src/ui2/drone-loadout.js';
import {DRONE_DATA,allowedDroneModule} from '../src/core/drone-system.js';
globalThis.window={};
const {inventoryTarget}=await import('../src/ui2/panels.js');
const {State,Game,Items,Save,Combat,applyIntent,setGroundMutationGuard,setPartyActionGuard}=await import('../src/core.js');
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const base={body:2,reflex:2,tech:2,perception:2,charisma:2,will:2};
const start=()=>{Game.newGame(1,{intro:false});State.player.location='loc_main';State.player.activeMember='noa';State.player.hp=20;State.player.attrs={...base};State.player.members={test_mate:{hp:20,attrs:{...base}}};State.player.gear={body:'cf_vest',handR:'cf_sting'};State.player.gears={noa:State.player.gear,test_mate:{body:'cf_vest',handR:'glasshot',accessory1:'acc_kepler_a21'}};State.inv={medkit:3,masklink:1,riot_vest:1};};
test('INV artwork is item-specific and empty slots retain their pictograms',()=>{
 for (const [id,kind,file] of [
  ['cf_sting','weapon','pilot-cf-kn1.png'],
  ['ir_lash','weapon','pilot-cf-k24.png'],
  ['cf_glove','implant','pilot-cf-glove.png'],
  ['cf_vest','suit','pilot-cf-vest.png'],
  ['suit_evam4','suit','pilot-cf-evam4.png'],
  ['layer_foundation','layer','pilot-cf-l01.png'],
  ['head_cf9000','head','pilot-cf-h9000.png'],
  ['implant_mr3','implant','pilot-cf-mr3.png'],
  ['acc_relay4','accessory','pilot-cf-relay4.png'],
  ['acc_cf_t04','accessory','pilot-cf-t04.png'],
  ['acc_service2','accessory','pilot-cf-service2.png'],
  ['acc_monolith_a12','accessory','pilot-vm-ka12.png'],
  ['layer_monolith','layer','pilot-vm-k12.png'],
  ['layer_maul','layer','pilot-vm-h16.png'],
  ['head_vmh08','head','pilot-vm-h08.png'],
  ['belt_monolith','belt','pilot-vm-kb12.png'],
  ['acc_maul_a16','accessory','pilot-vm-ha16.png'],
  ['pressure_line','weapon','pilot-vm-molot.png'],
  ['arc_emitter','weapon','pilot-vm-e08.png'],
  ['head_monolith','head','pilot-vm-kh12.png'],
  ['head_maul','head','pilot-vm-hh16.png'],
  ['implant_monolith','implant','pilot-vm-kn12.png'],
  ['implant_maul','implant','pilot-vm-hn16.png'],
  ['belt_maul','belt','pilot-vm-hb16.png'],
  ['acc_monolith_r12','accessory','pilot-vm-kr12.png'],
  ['acc_maul_r16','accessory','pilot-vm-hr16.png'],
  ['acc_ap_a6','accessory','pilot-ares-apa6.png'],
  ['layer_ap6','layer','pilot-ares-ap6.png'],
  ['head_ap','head','pilot-ares-aph6.png'],
  ['implant_ap','implant','pilot-ares-apn6.png'],
  ['belt_ap','belt','pilot-ares-apb6.png'],
  ['acc_ap_a7','accessory','pilot-ares-apa7.png'],
  ['layer_bulwark','layer','pilot-ares-h9.png'],
  ['glasshot','weapon','pilot-ares-rx23.png'],
  ['pulse_rifle','weapon','pilot-ares-arx7.png'],
  ['scattergun','weapon','pilot-ares-s6.png'],
  ['suppression_module','implant','pilot-ares-n17.png'],
  ['implant_k9','implant','pilot-ares-k9.png'],
  ['acc_a117','accessory','pilot-ares-a117.png'],
  ['acc_pen4','accessory','pilot-ares-pen4.png'],
  ['acc_los3','accessory','pilot-ares-los3.png'],
  ['acc_kepler_a21','accessory','pilot-po-a21.png'],
  ['head_kepler','head','pilot-po-h21.png'],
  ['layer_kepler','layer','pilot-po-l21.png'],
  ['belt_kepler','belt','pilot-po-b21.png'],
  ['implant_kepler','implant','pilot-po-n21.png'],
  ['acc_kepler_r21','accessory','pilot-po-r21.png'],
  ['acc_social4','accessory','pilot-gt-social4.png'],
  ['acc_hemo3','accessory','pilot-gtb-hemo3.png'],
  ['layer_flex','layer','pilot-gt-flex2.png'],
  ['layer_seal','layer','pilot-gtb-seal04.png'],
  ['head_flex','head','pilot-gt-flexh2.png'],
  ['head_gtbr04','head','pilot-gtb-r04.png'],
  ['implant_flex','implant','pilot-gt-flexn2.png'],
  ['implant_vita6','implant','pilot-gtb-vita6.png'],
  ['shock_needler','weapon','pilot-gt-p9.png'],
  ['paralyzer','weapon','pilot-gt-l15.png'],
  ['toxin_projector','weapon','pilot-gt-bx14.png'],
  ['head_optic7','head','pilot-gt-optic7.png'],
  ['belt_flex','belt','pilot-gt-flexb08.png'],
  ['belt_utility','belt','pilot-gt-b27.png'],
  ['acc_flex_a2','accessory','pilot-gt-flexa2.png'],
  ['acc_flex_r2','accessory','pilot-gt-flexr2.png'],
  ['acc_cq47','accessory','pilot-gt-cq47.png'],
  ['implant_n42','implant','pilot-gtb-n42.png'],
  ['belt_medb4','belt','pilot-gtb-medb4.png'],
  ['belt_dose2','belt','pilot-gtb-dose2.png'],
  ['belt_gemini','belt','pilot-gtb-gemini.png'],
  ['acc_lv426','accessory','pilot-gtb-lv426.png'],
  ['acc_phoenix','accessory','pilot-gtb-phoenix.png'],
  ['acc_gtb_s3','accessory','pilot-gtb-s3.png'],
  ['acc_e84','accessory','pilot-hd-e84.png'],
  ['layer_lavoisier','layer','pilot-hd-l18.png'],
  ['head_lavoisier','head','pilot-hd-lh18.png'],
  ['belt_lavoisier','belt','pilot-hd-lb18.png'],
  ['implant_lavoisier','implant','pilot-hd-ln18.png'],
  ['layer_th9','layer','pilot-hd-th9.png'],
  ['layer_faraday','layer','pilot-hd-m12.png'],
  ['acc_lavoisier_a18','accessory','pilot-hd-la18.png'],
  ['acc_lavoisier_r18','accessory','pilot-hd-lr18.png'],
  ['acc_hd_charge3','accessory','pilot-hd-charge3.png'],
  ['thermal_projector','weapon','pilot-hd-f451.png'],
  ['suit_transit','suit','pilot-st-l2.png'],
  ['layer_stp3','layer','pilot-st-p3.png'],
  ['head_stv3','head','pilot-st-v3.png'],
  ['belt_stb8','belt','pilot-st-b8.png'],
  ['acc_st_e6','accessory','pilot-st-e6.png'],
  ['implant_switch','implant','pilot-fp-0.png'],
  ['belt_salvager','belt','pilot-fp-w08.png'],
  ['acc_fp_k2','accessory','pilot-fp-k2.png'],
  ['medkit','consumable','pilot-medkit.png'],
  ['drone_base','drone','pilot-drone-base.png'],
  ['ak90sp','weapon','pilot-ak90sp.png'],
  ['implant_nexus','implant','pilot-implant-nexus.png'],
  ['drone_advanced','drone','pilot-drone-advanced.png'],
  ['implant_homeostat','implant','pilot-implant-homeostat.png'],
  ['suit_goliath','suit','pilot-suit-goliath.png'],
  ['grenade_thermal','consumable','pilot-grenade-thermal.png'],
  ['grenade_frag','consumable','pilot-grenade-frag.png'],
  ['grenade_emp','consumable','pilot-grenade-emp.png'],
  ['grenade_flash','consumable','pilot-grenade-flash.png'],
  ['grenade_smoke','consumable','pilot-grenade-smoke.png'],
  ['grenade_acid','consumable','pilot-grenade-acid.png'],
  ['grenade_paralytic','consumable','pilot-grenade-paralytic.png'],
  ['archive_lodge','other','pilot-archive-lodge.png'],
  ['blackdrive','other','pilot-blackdrive.png'],
  ['chips','other','pilot-chips.png'],
  ['bo_tape','other','pilot-bo-tape.png'],
  ['manifest','other','pilot-manifest.png'],
  ['ledger_kov','other','pilot-ledger-kov.png'],
  ['bio_suit','suit','pilot-bio-suit.png'],
  ['riot_vest','suit','pilot-riot-vest.png'],
  ['stimulator','consumable','pilot-stimulator.png'],
  ['moss','other','pilot-moss.png'],
  ['masklink','other','pilot-masklink.png'],
  ['datashard','consumable','pilot-datashard.png'],
  ['keycard2','other','pilot-keycard2.png'],
  ['keycard3','other','pilot-keycard3.png'],
 ]) {
  const html=inventoryIcon({id,kind});
  const src=html.match(/<img [^>]*src="([^"]+)"/)?.[1];
  assert.equal(src,'assets/img/inventory/'+file);
  assert.ok(existsSync(new URL('../'+src,import.meta.url)));
  assert.match(inventoryIcon({kind}),/^<svg/);
  assert.match(inventoryIcon({kind,id:'other_item'}),/^<svg/);
 }
});
test('INV classification: all consumption categories, quest protection, slot selection',()=>{
 assert.equal(inventoryKind({id:'grenade_emp'}),'consumable');assert.equal(inventoryKind({id:'stimulator'}),'consumable');assert.equal(inventoryKind({id:'medkit',use:{hp:20}}),'consumable');assert.equal(inventoryKind({id:'keycard2',quest:true,use:{access:2}}),'other');
 assert.equal(slotFilter('handL'),'weapon');assert.equal(slotFilter('body'),'suit');assert.equal(slotFilter('accessory2'),'accessory');
 assert.equal(chooseEquipSlot({kind:'weapon',slot:'handR'},{handR:'w'},null),'handL');
 assert.equal(chooseEquipSlot({kind:'accessory',slot:'accessory'},{accessory1:'a'},'accessory2'),'accessory2');
 assert.match(inventoryIcon({kind:'layer'}),/<svg/);assert.notEqual(inventoryIcon({kind:'layer'}),inventoryIcon({kind:'head'}));
});
test('INV unequip only selected companion, item returned once, blocked weapon mutation in combat',()=>{
 start();assert.equal(applyIntent('itemUnequip',{slot:'accessory1',memberId:'test_mate'}).ok,true);
 assert.equal(Items.equipped('accessory1','test_mate'),null);assert.equal(Items.count('acc_kepler_a21'),1);assert.equal(Items.equipped('handR','noa'),'cf_sting');
 assert.equal(applyIntent('itemUnequip',{slot:'accessory1',memberId:'test_mate'}).ok,false);
 setPartyActionGuard((id,action)=>action!=='weaponEquip');try{assert.equal(applyIntent('itemUnequip',{slot:'handR',memberId:'test_mate'}).ok,false);assert.equal(Items.equipped('handR','test_mate'),'glasshot');}finally{setPartyActionGuard(null);}
});
test('INV party browser does not switch avatar and is read-only for nonacting ally',()=>{
 start();const api={inventoryContext:()=>({id:'noa',canAct:true,inBattle:false})};
 assert.equal(inventoryTarget(api,'test_mate').id,'test_mate');assert.equal(inventoryTarget(api,'test_mate').canAct,true);assert.equal(Items.activeMemberId(),'noa');
 assert.equal(inventoryTarget({inventoryContext:()=>({id:'noa',canAct:true,inBattle:true})},'test_mate').canAct,false);
});
test('INV ground drop round-trip, persistence, no quest deletion, no duplicate or cross-room pickup',()=>{
 start();const position={roomId:'loc_main',x:1,y:0,z:2};
 assert.equal(applyIntent('itemDrop',{id:'masklink',...position}).ok,false);
 assert.equal(applyIntent('itemDrop',{id:'medkit',...position}).ok,true);
 assert.equal(Items.count('medkit'),2);
 const tag=Object.keys(State.world.groundItems)[0];assert.deepEqual(State.world.groundItems[tag],{id:'medkit',count:1,...position});
 assert.equal(Save.apply(JSON.parse(Save.serialize())),true);assert.equal(Items.count('medkit'),2);assert.ok(State.world.groundItems[tag]);
 assert.equal(applyIntent('itemPickup',{tag,roomId:'other'}).ok,false);
 assert.equal(applyIntent('itemPickup',{tag,roomId:'loc_main'}).ok,true);assert.equal(Items.count('medkit'),3);
 assert.equal(applyIntent('itemPickup',{tag,roomId:'loc_main'}).ok,false);assert.equal(Items.count('medkit'),3);
 setGroundMutationGuard(()=>false);try{assert.equal(applyIntent('itemDrop',{id:'medkit',...position}).ok,false);}finally{setGroundMutationGuard(null);}
});
test('INV drone abilities share one icon without replacing AI, chassis or upgrade icons',()=>{
 const src='assets/img/inventory/pilot-drone-skill.png';
 assert.ok(existsSync(new URL('../'+src,import.meta.url)));
 for(const id of Object.keys(DRONE_DATA.skills))assert.ok(inventoryIcon({id,kind:'drone'}).includes(src),id);
 for(const id of Object.keys({...DRONE_DATA.ai,...DRONE_DATA.materials,...DRONE_DATA.chassis}))assert.ok(!inventoryIcon({id,kind:'drone'}).includes(src),id);
});
test('INV installed drone highlighted; compatible modules listed first',()=>{
 const chassis=Object.keys(DRONE_DATA.chassis)[0],ai=Object.keys(DRONE_DATA.ai)[0];
 const d={id:'drone_1',chassis,modules:{ai1:ai},upgrades:{}},bay={instances:{drone_1:d},equipped:{noa:'drone_1'}};
 assert.match(droneSlotHtml(d,true),/slot--filled.*slot--selected/);
 assert.ok(droneSlotHtml({chassis:'drone_base'}).includes(inventoryIcon({id:'drone_base',kind:'drone'})));
 assert.ok(droneSlotHtml({chassis:'drone_advanced'}).includes(inventoryIcon({id:'drone_advanced',kind:'drone'})));
 assert.match(droneSlotHtml(),/<svg/);
 const ids=Object.keys(DRONE_DATA.skills),ok=ids.filter(id=>allowedDroneModule(d,'skill1',id)),bad=ids.filter(id=>!allowedDroneModule(d,'skill1',id));
 const html=liveDroneHtml({bay,inv:Object.fromEntries([...bad,...ok].map(id=>[id,1])),memberId:'noa',selected:'skill1'});
 assert.equal(html.split('pilot-drone-skill.png').length-1,ids.length);
 assert.ok(html.includes('class="dr-module-symbol">M</span>'));
 d.modules.skill1=ok[0];
 const installed=liveDroneHtml({bay,inv:{},memberId:'noa',selected:'skill1'});
 assert.ok(installed.includes('class="dr-module-symbol">'+inventoryIcon({id:ok[0],kind:'drone'})));
 assert.ok(installed.includes('class="dr-module-symbol">AI</span>'));
 if(ok.length&&bad.length)assert.ok(html.indexOf('data-dr-install="'+ok[0]+'"')<html.indexOf('data-dr-install="'+bad[0]+'"'));
});
function makeSet(id,body){let gear={body};for(const [key,it] of Object.entries(EQUIPMENT))if(it.set===id)gear=gearWithItem(gear,key);return gear;}
test('NPC full set shares gear calculation, actual defensive effect and is independent of others',()=>{
 const gear=makeSet('monolith','suit_goliath');const eq=computeEquipment(gear,base);
 const b=createBattle({combat:Combat.data,rect:{x:0,z:0,w:24,d:24},rng:()=>.55,party:[{id:'noa',name:'Noah',attrs:base,hp:20,maxHp:20,x:.5,z:.5,weapons:{handR:'pulserifle'},initiative:100}],enemies:[{id:'geared',enemy:'guard',x:2.5,z:.5,overrides:{gear,attrs:base,hp:100,initiative:1}},{id:'plain',enemy:'guard',x:4.5,z:.5,overrides:{attrs:base,hp:100,initiative:1}}]});
 const u=b.unit('geared'),other=b.unit('plain');
 assert.equal(u.maxHp,106);assert.equal(other.maxHp,100);assert.equal(u.gearDr,eq.dr);assert.equal(u.gearDef,eq.def);assert.deepEqual(u.equipmentSets.monolith.activeThresholds,[3,4,5,6]);
 assert.ok(u.equipmentEffects.some(e=>e.id==='stack_dr_after_hits'));assert.ok(!other.equipmentEffects?.length);
 const hit=b.attack('noa','geared');assert.ok(hit.ok,hit.error);assert.equal(u.gearRuntime.drStacks,1);assert.equal(other.gearRuntime?.drStacks||0,0);
});

test('ASTRA-04Y: set threshold activation and loss follow effective gear, with no mutation',async()=>{
 const {equipmentChanges}=await import('../src/ui2/inventory-ui.js');
 const slots={head:'head_kepler',layer:'layer_kepler'};
 const before=computeEquipment(slots,base,6);
 const after=computeEquipment(gearWithItem(slots,'acc_kepler_a21','accessory2'),base,6);
 const snapshot=JSON.stringify([before,after]);
 const keys=Object.keys(base);
 const rows=equipmentChanges(before,after,keys);
 assert.deepEqual(rows.find(r=>r.kind==='set'),{kind:'set',key:'kepler',before:2,after:3});
 const active=after.sets.kepler.thresholds[3].active;
 assert.equal(rows.some(r=>r.kind==='bonus'&&r.after===true),!!active);
 for(const r of rows){
   assert.ok(equipmentChanges(after,before,keys).some(s=>s.kind===r.kind&&s.key===r.key&&s.after===r.before&&s.before===r.after));
 }
 assert.deepEqual(equipmentChanges(before,before,keys),[]);
 assert.equal(JSON.stringify([before,after]),snapshot);
});

test('One-click set equips only owned parts on selected companion, keeps suit and refunds replaced accessories',()=>{
 start();const original=JSON.stringify(Items.gearOf('noa'));
 State.player.gears.test_mate.accessory2='acc_relay4';
 for(const [id,it] of Object.entries(EQUIPMENT))if(it.set==='kepler'&&id!=='acc_kepler_a21')State.inv[id]=1;
 State.inv.acc_kepler_a21=1; // extra copy may not occupy the other accessory slot
 const before=JSON.stringify(State.inv);
 const plan=planSetEquip('kepler',Items.gearOf('test_mate'),State.inv);
 assert.equal(plan.length,5);assert.equal(JSON.stringify(State.inv),before);
 assert.equal(applyIntent('itemEquipSet',{setId:'kepler',memberId:'test_mate'}).ok,true);
 assert.equal(computeEquipment(Items.gearOf('test_mate'),base).sets.kepler.count,6);
 assert.equal(Items.count('acc_relay4'),1);assert.equal(Items.count('acc_kepler_a21'),1);
 assert.equal(Items.equipped('body','test_mate'),'cf_vest');
 assert.equal(JSON.stringify(Items.gearOf('noa')),original);
 assert.equal(applyIntent('itemEquipSet',{setId:'kepler',memberId:'test_mate'}).ok,false);
});
test('Missing parts are not created; unavailable member cannot equip a set',()=>{
 start();State.inv.head_kepler=1;State.inv.layer_kepler=1;
 setPartyActionGuard(()=>false);try{
   assert.equal(applyIntent('itemEquipSet',{setId:'kepler',memberId:'test_mate'}).ok,false);
   assert.equal(Items.count('head_kepler'),1);
 }finally{setPartyActionGuard(null);}
 assert.equal(applyIntent('itemEquipSet',{setId:'kepler',memberId:'test_mate'}).ok,true);
 assert.equal(computeEquipment(Items.gearOf('test_mate'),base).sets.kepler.count,3);
 assert.equal(Items.count('head_kepler'),0);assert.equal(Items.equipped('implant','test_mate'),null);
});
test('Comparison includes defense, absorption, AP, initiative and resistance deltas',async()=>{
 const {equipmentChanges}=await import('../src/ui2/inventory-ui.js');
 const a={def:1,dr:1,initiative:0,apMaxDelta:0,resistPct:{kinetic:0}},b={def:2,dr:3,initiative:-2,apMaxDelta:-2,resistPct:{kinetic:25}};
 const rows=equipmentChanges(a,b,[]);
 assert.deepEqual(rows.map(r=>[r.kind,r.key,r.before,r.after]),[['stat','defense',1,2],['stat','absorption',1,3],['stat','initiative',0,-2],['stat','ap',0,-2],['resist','kinetic',0,25]]);
});

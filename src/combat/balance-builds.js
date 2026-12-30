/* Legal test builds use the same progression, equipment and combat-member contracts as the game. */
import {ITEMS} from '../data.js';
import {ATTR_KEYS,normalizeAttributes} from './attributes.js';
import {EQUIPMENT,EQUIP_SLOTS,itemFitsSlot,gearWithItem,equipmentLoadout,normalizeGear} from '../core/equipment.js';
import {emptyProgression,chooseClassSkill,chooseTalent} from '../core/progression.js';
import {DRONE_DATA,droneSlots,allowedDroneModule} from '../core/drone-system.js';
import {partyBattleMember} from '../engine/party-equipment.js';
import CLASS_DATA from '../../assets/data/class-tree-preview.json' with {type:'json'};
import TALENT_DATA from '../../assets/data/talent-tree-preview.json' with {type:'json'};
export {CLASS_DATA,TALENT_DATA,DRONE_DATA,EQUIP_SLOTS};
export const BALANCE_ATTRS=ATTR_KEYS;
export const BALANCE_ITEMS=ITEMS;
const copy=v=>JSON.parse(JSON.stringify(v));
const failure=(field,error)=>{throw new Error(field+': '+error);};
export function validateBalanceGear(raw={},combat){
 const gear=normalizeGear(raw),seen=new Set();
 for(const slot of EQUIP_SLOTS){
   const id=gear[slot];if(!id)continue;
   const item=ITEMS[id];if(!item)failure(slot,'unknown_item '+id);
   if(seen.has(id))failure(slot,'duplicate_item '+id);seen.add(id);
   if(slot==='handR'||slot==='handL'){
     if(item.kind!=='weapon'||!combat?.weapons?.[item.combat])failure(slot,'not_weapon '+id);
   }else if(EQUIPMENT[id]){
     if(!itemFitsSlot(id,slot))failure(slot,'wrong_slot '+id);
   }else if(slot==='body'&&item.kind==='suit'){
     if(!combat?.armors?.[item.combat])failure(slot,'unknown_armor '+id);
   }else if(item.slot!==slot)failure(slot,'wrong_slot '+id);
 }
 return gear;
}
export function validateBalanceDrone(raw){
 if(!raw?.chassis)return null;
 if(!DRONE_DATA.chassis[raw.chassis])failure('drone','unknown_chassis');
 const modules={...(raw.modules||{})},upgrades={};
 const slots=droneSlots(raw.chassis).map(s=>s.id);
 const instance={chassis:raw.chassis,modules,upgrades};
 for(const [slot,item] of Object.entries(modules)){
   if(!item){delete modules[slot];continue;}
   if(!slots.includes(slot)||!allowedDroneModule(instance,slot,item))failure('drone '+slot,'incompatible_module '+item);
 }
 for(const [id,rank] of Object.entries(raw.upgrades||{})){
   if(rank===1)continue;
   if(rank!==2||!Object.values(modules).includes(id)||!DRONE_DATA.skills[id]?.upgrade)failure('drone upgrade','invalid '+id);
   upgrades[id]=2;
 }
 return instance;
}
export function prepareBalanceMember(spec,combat,options={}){
 const level=Number(spec.level??1);if(!Number.isInteger(level)||level<1||level>30)failure('level','1-30');
 const attrs=normalizeAttributes(spec.attrs);
 if(ATTR_KEYS.some(k=>!Number.isInteger(attrs[k])||attrs[k]<2||attrs[k]>level+3))failure('attributes','invalid value');
 const spent=ATTR_KEYS.reduce((n,k)=>n+attrs[k]-2,0),budget=level+1;
 if(spent>budget)failure('attributes','spent '+spent+' of '+budget);
 let progression=emptyProgression();
 for(const c of spec.classes||[]){const r=chooseClassSkill(progression,level,c.classId,c.skillId);if(!r.ok)failure('class '+c.skillId,r.error);progression=r.progression;}
 for(const id of spec.talents||[]){const r=chooseTalent(progression,level,attrs,id);if(!r.ok)failure('talent '+id,r.error);progression=r.progression;}
 const gear=validateBalanceGear(spec.gear,combat),drone=validateBalanceDrone(spec.drone);
 const loadout=equipmentLoadout(gear,attrs,ITEMS,level,combat?.hero||{});
 const universal=Object.keys(combat.abilities||{}).filter(id=>{const a=combat.abilities[id];return !a.class&&!a.legacyOnly&&!a.npcOnly&&!a.drone;});
 const member=partyBattleMember({id:spec.id||'noa',name:spec.name||spec.id||'noa',progress:{level,attrs,progression},loadout,drone,combat,baseAbilities:universal,unique:spec.id==='uni7'?['npc_uni7_fieldcare']:[],items:options.items||{},position:options.position||{x:1.5,z:2.5}});
 return {...member,level,balanceTactic:spec.tactic||null,buildSpec:copy(spec),droneChassis:drone?.chassis||null};
}
export function prepareBalanceEnemy(spec,combat){
 const type=spec.type||spec.enemy;if(!combat.enemies?.[type])failure('enemy','unknown '+type);
 const gear=validateBalanceGear(spec.gear||{},combat);
 const drone=validateBalanceDrone(spec.drone);
 const overrides={...(spec.overrides||{})};
 if(spec.gear){overrides.gear=gear;if(gear.handR)overrides.weapon=ITEMS[gear.handR].combat;}
 if(Object.hasOwn(spec,'drone'))overrides.drone=drone;
 if(spec.weapon!==undefined)overrides.weapon=spec.weapon||null;
 return {type,overrides};
}
const cls=(classId,skillId)=>({classId,skillId});
const attrs=(body,reflex,tech,perception,charisma,will)=>({body,reflex,tech,perception,charisma,will});
const drone=(ai,skill1,skill2)=>({chassis:'drone_base',modules:{ai1:ai,skill1,skill2},upgrades:{}});
const rows=[
 ['monolith','Tank',attrs(5,4,3,3,2,4),[cls('tank','tank_taunt'),cls('tank','tank_bastion')],['hardening','anchor','emergency'],'pressure_line','arc_emitter','suit_goliath',drone('drone_ai_bastion','drone_pin','drone_compensator')],
 ['flex','Assault',attrs(4,5,3,4,2,3),[cls('assault','assault_charge'),cls('assault','assault_melee')],['signal','airlock','chain'],'ak90sp','ir_lash','suit_transit',drone('drone_ai_vanguard','drone_thermal','drone_adrenaline')],
 ['kepler','Marksman',attrs(4,4,3,5,2,3),[cls('marksman','marksman_aim'),cls('marksman','marksman_mark')],['alert','waiting','sector'],'paralyzer','pulse_rifle','suit_transit',drone('drone_ai_surveyor','drone_track','drone_scout')],
 ['ap','Status',attrs(4,3,5,4,2,3),[cls('engineer','engineer_hack'),cls('assault','assault_suppress')],['service','drone1','drone2'],'arc_emitter','thermal_projector','suit_evam4',drone('drone_ai_relay','drone_overload','drone_diagnosis')],
 ['lavoisier','Medic',attrs(4,3,4,3,2,5),[cls('medic','medic_heal'),cls('medic','medic_toxin')],['sanitary','field_protocol','triage'],'toxin_projector','thermal_projector','suit_evam4',drone('drone_ai_mika','drone_therapy','drone_stabilize')],
 ['maul','Melee',attrs(5,4,3,3,2,4),[cls('assault','assault_charge'),cls('assault','assault_melee')],['hardening','airlock','chain'],'ir_lash','pressure_line','suit_goliath',drone('drone_ai_bastion','drone_pin','drone_adrenaline')]
];
// Maul chain needs Reflexes 5, not 4; keep same total attribute budget.
rows[5][2]=attrs(5,5,2,3,2,4);
export const BALANCE_BUILD_PRESETS=rows.flatMap(([set,label,a,classes,talents,handR,handL,body,d])=>{
 let gear={body,handR,handL};for(const [id,it] of Object.entries(EQUIPMENT))if(it.set===set)gear=gearWithItem(gear,id);
 const ordinary={body,handR,handL};
 // A valid ordinary layer of the same suit type is preferred, without set bonuses.
 const suitType=EQUIPMENT[body].suitType;
 const layer=Object.entries(EQUIPMENT).find(([,v])=>v.kind==='layer'&&!v.set&&v.layerType===suitType);
 if(layer)ordinary.layer=layer[0];
 const tactics={monolith:'tank',flex:'assault',kepler:'sniper',ap:'engineer',lavoisier:'medic',maul:'assault'};
 const base={id:'noa',level:8,attrs:a,classes,talents,drone:d,tactic:tactics[set]};
 return [{id:set+'-base',label:label+' / ordinary',spec:copy({...base,gear:ordinary})},{id:set+'-set',label:label+' / '+set,spec:copy({...base,gear})}];
});
export const balancePreset=id=>{const p=BALANCE_BUILD_PRESETS.find(p=>p.id===id);return p?copy(p.spec):null;};

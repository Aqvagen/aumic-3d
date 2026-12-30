import {emptyProgression,normalizeProgression,progressionLoadout} from '../core/progression.js';
import {droneCombatLoadout} from '../core/drone-system.js';
import {computeEquipment,normalizeGear,syncGearHealth} from '../core/equipment.js';
import {effectOf,effectValue,gearRuntime} from '../core/equipment-effects.js';
// Combat inventory follows the acting ally, independently of exploration selection.
export function inventoryContextFor(battle,active,{busy=false,result=false,cinematic=false}={}) {
  if(!battle)return {id:active,inBattle:false,canAct:true};
  const cur=battle.current();
  const ally=cur?.kind==='hero'&&!cur.dead&&!cur.downed;
  const id=ally?cur.id:active;
  const unit=battle.unit(id);
  return {id,inBattle:true,canAct:!!ally&&!busy&&!result&&!cinematic,hp:unit?.hp,hpMax:unit?.maxHp};
}
export function refreshMemberLoadout(battle,id,loadout) {
  if(battle?.unit(id)?.kind!=='hero')return false;
  return battle.setLoadout(id,loadout);
}
export function healMemberInBattle(battle,id,delta,fallbackHp,detail={}) {
  const target=battle?.unit(id);
  if(!target||target.kind!=='hero'||target.downed||target.dead)return null;
  const before=target.hp;
  target.hp=Math.min(target.maxHp,Number.isFinite(delta)?target.hp+delta:fallbackHp);
  const gs=gearRuntime(target);
  if(target.hp>before&&effectOf(target,'after_heal_dr'))gs.healDr=effectValue(target,'after_heal_dr');
  if(detail.spent&&detail.id)(gs.spentConsumables ||= []).push(detail.id);
  return target.hp;
}

// Player root is a view of the selected member; maps are the actual per-member storage.
const MEMBER_KEYS=['xp','level','points','attrs','hp','hpMax','maxHp','progression'];
export function snapshotMemberProgress(p){return Object.fromEntries(MEMBER_KEYS.map(k=>[k,k==='attrs'?{...(p?.attrs||{})}:k==='progression'?normalizeProgression(p?.progression):p?.[k]]));}
export function storeActiveMember(p,id){if(!id)return;p.members=p.members||{};p.gears=p.gears||{};p.members[id]=snapshotMemberProgress(p);p.gears[id]=normalizeGear(p.gear||{});}
export function activateMember(p,id,makeDefault,defaultGear){
 p.members=p.members||{};p.gears=p.gears||{};
 if(!p.members[id])p.members[id]=makeDefault(id);
 if(!p.gears[id]||!Object.keys(p.gears[id]).length)p.gears[id]=normalizeGear(defaultGear(id));
 p.gears[id]=normalizeGear(p.gears[id]);
 Object.assign(p,snapshotMemberProgress(p.members[id]));p.gear=p.gears[id];p.gears[id]=p.gear;p.activeMember=id;
 syncGearHealth(p,p.gear,undefined,'equip');
 return p;
}
export function swapPartyMember(p,fromId,toId,makeDefault,defaultGear){if(fromId)storeActiveMember(p,fromId);return activateMember(p,toId,makeDefault,defaultGear);}
export function partyBattleMember({id,name,targetClass,progress,loadout,drone,combat,baseAbilities=[],debugAbilities=[],debugClass=null,unique=[],items={},position={},facing}){
 const gear=loadout?.gear||{};
 const equipment=computeEquipment(gear,progress?.attrs||{},progress?.level,combat?.hero||{});
 const attrs={...equipment.attrs},learned=progressionLoadout(progress?.progression||emptyProgression());
 const maxHp=equipment.hpMax;const hp=Number.isFinite(progress?.hp)?Math.max(0,Math.min(maxHp,progress.hp)):maxHp;
 const modules=droneCombatLoadout(drone);
 const valid=learned.skills.filter(key=>combat?.abilities?.[key]&&!combat.abilities[key].legacyOnly);
 return {id,name,level:progress?.level||1,weaponMode:loadout?.weaponMode||null,targetClass:targetClass||(id==='uni7'?'mechanical':undefined),cls:learned.classes[0]||debugClass,classIds:learned.classes,talents:learned.talents,drone:modules,strictAbilities:true,attrs,hp,maxHp,weapons:{...(loadout?.weapons||{})},armor:loadout?.armor||'none',onHitStatuses:loadout?.onHitStatuses||[],resist:{...(equipment.resist||{})},gearDef:equipment.def,gearDr:equipment.dr,apMaxDelta:equipment.apMaxDelta,initiativeMod:equipment.initiative,equipment,abilities:[...new Set([...baseAbilities,...valid,...unique,...modules.abilities,...debugAbilities])],items:{...items},facing,x:position.x||0,z:position.z||0};
}
export function writeBackPartyHp(battle,memberOf){
 let changed=false;
 for(const u of battle?.units||[]){if(u.kind!=='hero')continue;const p=memberOf(u.id);if(!p)continue;
  const hp=Math.max(0,Math.min(u.maxHp,Math.round(u.hp)));if(p.hp!==hp||p.hpMax!==u.maxHp||p.maxHp!==u.maxHp){p.hp=hp;p.hpMax=u.maxHp;p.maxHp=u.maxHp;changed=true;}
 }
 return changed;
}
export function awardBattlePartyXp(battle,amount,award){
 if(!(amount>0))return [];
 const ids=[...new Set((battle?.units||[]).filter(u=>u.kind==='hero'&&!u.dead).map(u=>u.id))];
 for(const id of ids)award(amount,id);return ids;
}

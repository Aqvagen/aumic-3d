/* Equipment catalog and static model (EQ-01).
   Machine-readable numbers live in assets/data/equipment.json. This module
   only derives effective attributes/HP, compatibility penalties, set progress
   and the static effect contract. Dynamic combat effects are EQ-02. */
import EQUIPMENT_DATA from '../../assets/data/equipment.json' with { type: 'json' };
import { t } from '../i18n.js';
import { ATTR_KEYS, normalizeAttributes } from '../combat/attributes.js';
import { maxHeroHp } from '../combat/hero-health.js';

export const RESIST_TYPES = Object.freeze(['kinetic', 'thermal', 'tech', 'acoustic', 'chemical']);
export const EQUIPMENT = EQUIPMENT_DATA.items;
export const COMPATIBILITY = EQUIPMENT_DATA.compatibility;
export const SETS = EQUIPMENT_DATA.sets;
export const SET_IDS = Object.freeze(Object.keys(SETS));

/* Slots stored in gear (drone stays in State.droneBay). */
export const EQUIP_SLOTS = Object.freeze(['handR', 'handL', 'body', 'layer', 'head', 'implant', 'belt', 'accessory1', 'accessory2']);
export const GEAR_SLOTS = Object.freeze(['body', 'layer', 'head', 'implant', 'belt', 'accessory1', 'accessory2']);
export const SET_PART_SLOTS = Object.freeze(['layer', 'head', 'implant', 'belt', 'accessory1', 'accessory2']);
export const SLOT_KIND = Object.freeze({
  body: 'suit', layer: 'layer', head: 'head', implant: 'implant',
  belt: 'belt', accessory1: 'accessory', accessory2: 'accessory'
});
export const SET_THRESHOLDS = Object.freeze([3, 4, 5, 6]);
/* Legacy player outer suits retain their IDs for quest rewards and old saves. */
const LEGACY_SUIT_TYPES = Object.freeze({ cf_vest: 'medium', bio_suit: 'light', riot_vest: 'heavy' });

const copy = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

export function equipmentDef(id) {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(EQUIPMENT, id) ? EQUIPMENT[id] : null;
}

export function isEquipmentId(id) {
  return !!equipmentDef(id);
}

export function defaultGear() {
  return normalizeGear({ handR: 'cf_sting', body: 'cf_vest' });
}

function isAccessoryId(id) {
  return equipmentDef(id)?.kind === 'accessory';
}

/* Normalize a gear record without deleting legacy data. pocket1/pocket2 from
   old saves migrate to accessory slots when they hold an accessory; any other
   non-empty legacy pocket value is kept for diagnostics instead of being lost. */
export function normalizeGear(gear) {
  const src = gear && typeof gear === 'object' && !Array.isArray(gear) ? gear : {};
  const out = {};
  for (const [key, value] of Object.entries(src)) {
    if (key === 'pocket1' || key === 'pocket2') continue;
    out[key] = value;
  }
  for (const slot of EQUIP_SLOTS) {
    out[slot] = typeof src[slot] === 'string' && src[slot] ? src[slot] : null;
  }
  for (const [pocket, slot] of [['pocket1', 'accessory1'], ['pocket2', 'accessory2']]) {
    const id = src[pocket];
    if (typeof id !== 'string' || !id) continue;
    if (!out[slot] && isAccessoryId(id)) out[slot] = id;
    else out[pocket] = id;
  }
  return out;
}

export function slugOfItem(id) {
  const meta = equipmentDef(id);
  if (!meta) return null;
  if (meta.kind === 'suit') return 'body';
  if (meta.kind === 'accessory') return 'accessory';
  return SLOT_KIND[meta.slot] ? meta.slot : null;
}

export function itemFitsSlot(id, slot) {
  const meta = equipmentDef(id);
  if (!meta || !slot) return false;
  if (slot === 'accessory') return meta.kind === 'accessory';
  const expected = SLOT_KIND[slot];
  return !!expected && meta.kind === expected;
}

/* Build the 80 catalog item definitions for src/data.js. Visible strings are
   taken through t(); numeric fields stay machine-readable on the item. */
export const equipmentItemDefs = Object.fromEntries(Object.entries(EQUIPMENT).map(([id, meta]) => {
  const def = {
    name: t(`item.${id}.name`) || id,
    desc: t(`item.${id}.desc`) || '',
    effect: t(`item.${id}.effect`) || '',
    kind: meta.kind,
    slot: meta.slot,
    equipment: id
  };
  for (const key of ['suitType', 'layerType', 'def', 'dr', 'initiative', 'resist', 'set', 'rarity', 'attrs', 'effects', 'onHitStatuses']) {
    if (meta[key] !== undefined) def[key] = copy(meta[key]);
  }
  return [id, def];
}));

export function compatibilityForTypes(suitType, layerType) {
  if (!suitType || !layerType) return { suitType: suitType || null, layerType: layerType || null, penalty: {}, mismatch: false };
  const penalty = COMPATIBILITY?.[suitType]?.[layerType];
  if (!penalty || typeof penalty !== 'object') return { suitType, layerType, penalty: {}, mismatch: false };
  const out = copy(penalty);
  return { suitType, layerType, penalty: out, mismatch: Object.keys(out).length > 0 };
}

/* Place a candidate item into a hypothetical gear copy for previews. */
export function gearWithItem(gear, id, requestedSlot) {
  const out = normalizeGear(gear);
  const meta = equipmentDef(id);
  if (!meta) return out;
  let slot = requestedSlot;
  if (meta.kind === 'suit') slot = 'body';
  else if (meta.kind !== 'accessory') slot = slugOfItem(id);
  if (meta.kind === 'accessory') {
    if (slot !== 'accessory1' && slot !== 'accessory2') {
      slot = !out.accessory1 ? 'accessory1' : !out.accessory2 ? 'accessory2' : 'accessory1';
    }
  }
  if (itemFitsSlot(id, slot) && !(meta.kind==='accessory'&&out[slot==='accessory1'?'accessory2':'accessory1']===id)) out[slot] = id;
  return out;
}

// Plan only missing, owned set pieces. Keep the suit and existing set parts;
// accessories occupy free/non-set slots, never duplicate a piece.
export function planSetEquip(setId, gear, inventory) {
  if (!SET_IDS.includes(setId)) return [];
  const next = normalizeGear(gear);
  const plan = [];
  for (const [id, meta] of Object.entries(EQUIPMENT)) {
    if (meta.set !== setId || !(Number(inventory?.[id]) > 0) || SET_PART_SLOTS.some(slot => next[slot] === id)) continue;
    const slot = meta.kind === 'accessory'
      ? ['accessory1','accessory2'].find(k => !next[k]) || ['accessory1','accessory2'].find(k => equipmentDef(next[k])?.set !== setId)
      : meta.slot;
    if (!SET_PART_SLOTS.includes(slot) || !itemFitsSlot(id, slot)) continue;
    plan.push({id, slot});
    next[slot] = id;
  }
  return plan;
}

/* Effective static model for one gear set and base (unmodified) attributes. */
export function computeEquipment(gear = {}, baseAttrs = {}, level=1, hero={}) {
  const source = gear && typeof gear === 'object' ? gear : {};
  const items = [];
  for (const slot of GEAR_SLOTS) {
    const id = source[slot];
    if (typeof id !== 'string' || !id) continue;
    const meta = equipmentDef(id);
    if (!meta || !itemFitsSlot(id, slot) || items.some(item=>item.id===id)) continue;
    items.push({ id, slot, meta });
  }
  const suit = items.find(item => item.slot === 'body') || null;
  const layer = items.find(item => item.slot === 'layer') || null;
  const suitType = suit?.meta.suitType || LEGACY_SUIT_TYPES[source.body] || null;
  const layerType = layer?.meta.layerType || null;
  const legacyArmorReplaced = Boolean(layer && LEGACY_SUIT_TYPES[source.body]);
  const compat = compatibilityForTypes(suitType, layerType);
  const mismatch = compat.mismatch;
  const penalty = compat.penalty || {};

  const attrsDelta = Object.fromEntries(ATTR_KEYS.map(key => [key, 0]));
  let initiative = Number.isFinite(Number(penalty.initiative)) ? Number(penalty.initiative) : 0;
  let apMaxDelta = Number.isFinite(Number(penalty.ap)) ? Number(penalty.ap) : 0;
  let defenseDelta = Number.isFinite(Number(penalty.defense)) ? Number(penalty.defense) : 0;
  const resistPP = Number.isFinite(Number(penalty.resistPP)) ? Number(penalty.resistPP) : 0;
  if (penalty.attrs) {
    for (const key of ATTR_KEYS) {
      if (Number.isFinite(Number(penalty.attrs[key]))) attrsDelta[key] += Number(penalty.attrs[key]);
    }
  }

  let def = 0;
  let dr = 0;
  const resistPct = Object.fromEntries(RESIST_TYPES.map(type => [type, 0]));
  const itemEffects = [];
  const onHitStatuses = [];

  for (const { id, slot, meta } of items) {
    if (Number.isFinite(meta.def)) def += meta.def;
    if (Number.isFinite(meta.dr)) dr += meta.dr;
    if (Number.isFinite(meta.initiative)) initiative += meta.initiative;
    if (meta.attrs) {
      for (const key of ATTR_KEYS) {
        if (Number.isFinite(Number(meta.attrs[key]))) attrsDelta[key] += Number(meta.attrs[key]);
      }
    }
    if (meta.resist) {
      for (const [type, value] of Object.entries(meta.resist)) {
        if (Number.isFinite(Number(value))) resistPct[type] = (resistPct[type] || 0) + Number(value);
      }
    }
    if (Array.isArray(meta.effects)) {
      for (const effect of meta.effects) itemEffects.push({ source: id, slot, ...copy(effect) });
    }
    if (Array.isArray(meta.onHitStatuses)) {
      for (const status of meta.onHitStatuses) {
        if (!onHitStatuses.some(existing => existing.status === status.status && existing.duration === status.duration)) {
          onHitStatuses.push(copy(status));
        }
      }
    }
  }
  def += defenseDelta;
  for (const type of RESIST_TYPES) resistPct[type] += resistPP;

  const partIds = Object.fromEntries(SET_IDS.map(setId => [setId, new Set()]));
  for (const { id, slot, meta } of items) {
    if (!SET_PART_SLOTS.includes(slot)) continue;
    if (typeof meta.set === 'string' && partIds[meta.set]) partIds[meta.set].add(id);
  }

  const sets = {};
  const setEffects = [];
  const activeSets = [];
  for (const setId of SET_IDS) {
    const data = SETS[setId] || {};
    const ids = partIds[setId] ? [...partIds[setId]] : [];
    const count = ids.length;
    const thresholds = {};
    const activeThresholds = [];
    const effects = [];
    const setAttrs = Object.fromEntries(ATTR_KEYS.map(key => [key, 0]));
    for (const threshold of SET_THRESHOLDS) {
      const def = data.thresholds?.[threshold] || {};
      const reached = count >= threshold;
      const active = reached && !mismatch;
      thresholds[threshold] = {
        threshold,
        reached,
        active,
        attrs: copy(def.attrs || {}),
        effects: copy(def.effects || [])
      };
      if (!active) continue;
      activeThresholds.push(threshold);
      if (def.attrs) {
        for (const key of ATTR_KEYS) {
          if (!Number.isFinite(Number(def.attrs[key]))) continue;
          const value = Number(def.attrs[key]);
          setAttrs[key] += value;
          attrsDelta[key] += value;
        }
      }
      for (const effect of Array.isArray(def.effects) ? def.effects : []) {
        const entry = { source: `set:${setId}`, set: setId, threshold, ...copy(effect) };
        effects.push(entry);
        setEffects.push(entry);
        // Static item resistances already enter resistPct above; only this active set bonus is extra.
        if (effect.id === 'resist_thermal_chemical' && Number.isFinite(Number(effect.value))) {
          resistPct.thermal += Number(effect.value);
          resistPct.chemical += Number(effect.value);
        }
      }
    }
    sets[setId] = {
      id: setId,
      nameKey: `set.${setId}.name`,
      count,
      parts: ids,
      disabled: !!mismatch,
      thresholds,
      activeThresholds,
      attrs: setAttrs,
      effects
    };
    if (activeThresholds.length) activeSets.push(setId);
  }

  const base = normalizeAttributes(baseAttrs);
  const effectiveAttrs = {};
  for (const key of ATTR_KEYS) {
    const value = (Number.isFinite(base[key]) ? base[key] : 2) + (attrsDelta[key] || 0);
    effectiveAttrs[key] = Math.max(1, value);
  }
  const hpMax = maxHeroHp(effectiveAttrs,hero,level);
  const resist = {};
  for (const type of RESIST_TYPES) {
    resist[type] = Math.round((1 - resistPct[type] / 100) * 10000) / 10000;
  }

  return {
    gear: normalizeGear(source),
    baseAttrs: { ...base },
    attrs: effectiveAttrs,
    effectiveAttrs: { ...effectiveAttrs },
    attrsDelta,
    maxHp: hpMax,
    hpMax,
    def,
    defense: def,
    dr,
    resist,
    resistPct,
    initiative,
    apMaxDelta,
    ap: apMaxDelta,
    legacyArmorReplaced,
    compatibility: {
      suitType,
      layerType,
      penalty: copy(penalty),
      mismatch,
      setBonusesDisabled: !!mismatch
    },
    sets,
    setIds: [...SET_IDS],
    activeSets,
    itemEffects,
    setEffects,
    effects: [...itemEffects, ...setEffects],
    onHitStatuses
  };
}

/* Synchronize derived max HP and clamp current HP according to mode:
   - ratio: migrate old saves preserving injury fraction;
   - wounds: attribute purchase keeping existing wounds;
   - equip/clamp: equipment change, never free-heal when max grows. */
export function syncGearHealth(member, gear, hero, mode = 'equip') {
  if (!member || typeof member !== 'object') return 0;
  const equipment = computeEquipment(gear, member.attrs || {});
  const max = maxHeroHp(equipment.attrs, hero || {}, member.level);
  const old = member.hpMax ?? member.maxHp;
  const hp = member.hp;
  member.hpMax = max;
  member.maxHp = max;
  if (!Number.isFinite(hp)) {
    member.hp = max;
    return max;
  }
  if (hp <= 0) {
    member.hp = 0;
    return max;
  }
  let next = hp;
  if (Number.isFinite(old) && old > 0 && old !== max) {
    if (mode === 'ratio') next = Math.max(1, Math.round(hp * max / old));
    else if (mode === 'wounds') next = Math.max(1, hp + max - old);
  }
  member.hp = Math.min(max, Math.max(0, next));
  return max;
}

// Single translation from inventory ids to combat ids, reused by live party and balance stand.
export function equipmentLoadout(gear,attrs,items,level=1,hero={}){
  const equipment=computeEquipment(gear,attrs,level,hero);
  const key=id=>typeof items[id]?.combat==='string'?items[id].combat:null;
  const onHitStatuses=[];
  for(const id of new Set(Object.values(gear||{}).filter(id=>typeof id==='string'&&id))){
    for(const status of items[id]?.onHitStatuses||[]){
      if(!onHitStatuses.some(old=>old.status===status.status&&old.duration===status.duration))onHitStatuses.push({...status});
    }
  }
  return {weaponMode:'reserve',weapons:{handL:gear.handL===gear.handR?null:key(gear.handL),handR:key(gear.handR)},armor:equipment.legacyArmorReplaced?'none':key(gear.body)||'none',onHitStatuses,gear:normalizeGear(gear),equipment,gearDef:equipment.def,gearDr:equipment.dr,resist:{...equipment.resist},apMaxDelta:equipment.apMaxDelta,initiativeMod:equipment.initiative};
}

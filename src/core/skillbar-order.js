import { isPeaceAreaConsumable } from './peace-area-action.js';
const PREFIXES = ['attack:', 'swap:', 'ability:'];

function isOrderKey(key) {
  return typeof key === 'string' && PREFIXES.some((prefix) => key.startsWith(prefix) && key.length > prefix.length);
}

export function slotIdentity(slot) {
  if (!slot || typeof slot !== 'object') return null;
  if (slot.kind === 'attack' && (slot.hand === 'handR' || slot.hand === 'handL')) {
    return `attack:${slot.hand}`;
  }
  if (slot.kind === 'swap' && slot.id === 'swap_weapon') return 'swap:swap_weapon';
  if (slot.kind === 'ability' && typeof slot.id === 'string' && slot.id.length > 0) {
    return `ability:${slot.id}`;
  }
  return null;
}

export function normalizeSkillbarOrder(raw) {
  const result = [];
  if (!Array.isArray(raw)) return result;
  const seen = new Set();
  for (const key of raw) {
    if (!isOrderKey(key) || seen.has(key)) continue;
    seen.add(key);
    result.push(key);
    if (result.length === 100) break;
  }
  return result;
}

export function orderSkillbarSlots(slots, raw) {
  const list = Array.isArray(slots) ? slots : [];
  const result = [];
  const used = new Set();
  const ids = list.map(slotIdentity);
  for (const key of normalizeSkillbarOrder(raw)) {
    const index = ids.findIndex((id, i) => id === key && !used.has(i));
    if (index !== -1) {
      used.add(index);
      result.push(list[index]);
    }
  }
  for (let i = 0; i < list.length; i += 1) {
    if (!used.has(i) && ids[i] !== null) {
      used.add(i);
      result.push(list[i]);
    }
  }
  for (let i = 0; i < list.length; i += 1) {
    if (!used.has(i)) result.push(list[i]);
  }
  return result;
}

export function moveSkillbarSlot(raw, slots, fromKey, toKey) {
  const base = normalizeSkillbarOrder(raw);
  if (typeof fromKey !== 'string' || typeof toKey !== 'string' || fromKey === toKey) return base;
  const list = Array.isArray(slots) ? slots : [];
  const available = [];
  const availableSet = new Set();
  for (const slot of list) {
    const key = slotIdentity(slot);
    if (key !== null && !availableSet.has(key)) {
      availableSet.add(key);
      available.push(key);
    }
  }
  if (!availableSet.has(fromKey) || !availableSet.has(toKey)) return base;
  const layout = base.slice();
  for (const key of available) {
    if (!layout.includes(key)) layout.push(key);
  }
  const positions = [];
  const sequence = [];
  for (let i = 0; i < layout.length; i += 1) {
    if (availableSet.has(layout[i])) {
      positions.push(i);
      sequence.push(layout[i]);
    }
  }
  const fromIndex = sequence.indexOf(fromKey);
  const toIndex = sequence.indexOf(toKey);
  const [moved] = sequence.splice(fromIndex, 1);
  sequence.splice(toIndex, 0, moved);
  positions.forEach((position, i) => { layout[position] = sequence[i]; });
  return normalizeSkillbarOrder(layout);
}


// The editor may list combat-only skills, but the ordinary peaceful bar
// keeps the same availability rule it used before customization.
export function skillbarAbilityIds(ids, combatData, editing = false) {
  const abilities = Array.isArray(ids) ? ids : [];
  if (editing) return abilities.slice();
  return abilities.filter(id => {
    const def = combatData?.abilities?.[id], e = def?.effect || {};
    return !def?.drone && (e.heal !== undefined || e.damage !== undefined && !e.stunClass || id === 'shove');
  });
}

// The peaceful bar uses the same full ordered card set whether locked or
// unlocked. Availability is a flag, not a filter (indices cannot drift).
export function peaceSkillbarSlotsOf(slots,abilityIds,combatData){
  const allowed=new Set(skillbarAbilityIds(abilityIds,combatData,false));
  return (Array.isArray(slots)?slots:[]).map(slot=>
    slot?.kind==='ability'&&!isPeaceAreaConsumable(slot.id,combatData)&&(!allowed.has(slot.id)||slot.picksCell)
      ? {...slot,peaceBlocked:true}
      : slot);
}

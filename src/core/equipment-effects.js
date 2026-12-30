/* Runtime equipment effects. Static values are applied only by computeEquipment. */
export function effectOf(unit, id) {
  return (unit?.equipmentEffects||unit?.equipment?.effects||[]).find(effect => effect.id === id) || null;
}
export function effectValue(unit,id,fallback=0) {
  const matches=(unit?.equipmentEffects||unit?.equipment?.effects||[]).filter(e=>e.id===id && Number.isFinite(Number(e.value)));
  return matches.length ? matches.reduce((n,e)=>n+Number(e.value),0) : fallback;
}
export function gearRuntime(unit) {
  return unit.gearRuntime ||= {};
}
export function resetGearTurn(unit) {
  const s=gearRuntime(unit);
  Object.assign(s,{meters:0,sinceAttack:0,freeBeforeUsed:0,freeAfterUsed:0,afterHitFree:false,
    movedCooldown:false,firstMoveReaction:false,firstAttackAfterMove:false,switched:false,
    firstSwitchUsed:false,shoved:false,meleeTarget:null,meleeHits:0,meleeHitTarget:null,meleeHitTargets:[],
    drStacks:0,firstNegative:false,firstDirectDot:false,firstComboExtra:false,healDr:0});
  return s;
}
export function attachEquipment(unit,equipment) {
  unit.equipmentEffects=Array.isArray(equipment?.effects)?equipment.effects.map(e=>({...e})):[];
  gearRuntime(unit);
}

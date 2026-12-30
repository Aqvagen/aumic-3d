// No animation or room reload owns the HUD: the committed security alarm does.
export function arrivalHudPending(roomId, flags, battle) {
  return !battle && roomId === 'loc_main' && !!flags?.f_arrival_security_alert && !flags?.f_arrival_security_resolved;
}
export function ensureArrivalDeployHud(screen, view) {
  if (!screen || screen.isBattle()) return false;
  if (screen.isOpen()) screen.setView(view);
  else screen.show(view);
  screen.setLog([], {});
  return true;
}

// NPC signature can stay unchanged during evacuation (civilians remain until they walk out).
// The plan already includes security units, so rebuild when those expected nodes are missing.
export function arrivalSceneNeedsReload(alarm, sceneNodes) {
  if (!alarm || !['evacuating','deploying'].includes(alarm.stage)) return false;
  return (alarm.enemies || []).some(e => !(alarm.dead || []).includes(e.id) && !sceneNodes?.[e.id]);
}

// The scene calls this only after completing deployment. Commit the projected
// scene signature, then hand off to combat synchronously in the same tick.
// A failed start remains eligible for the existing updateBattle retry.
export function commitArrivalSecurityStage(alarm,stage,onCommitted,startCombat) {
  if (!alarm) return false;
  const previous = alarm.stage;
  alarm.stage = stage;
  if (stage !== 'combat' || !['evacuating','deploying'].includes(previous)) return false;
  onCommitted?.();
  return !!startCombat?.();
}

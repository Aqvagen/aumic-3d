/* ══════════════════════════════════════════════════════════════════════════
   src/combat/ai.js · чистые решения боя

   Не импортирует движок, мир, THREE и DOM: только боевые хелперы scene.js.
   Вход — боевой объект (battle: units, grid, forecast, isCellOccupied) и
   профиль из assets/data/combat.json → ai.profiles. Выход — приказ:
   { kind: 'attack' | 'move' | 'wait', ... }.

   Здесь только решение. Исполняет приказ движок (src/engine.js), поэтому
   интеграция идёт отдельным шагом после графики. Тактики врагов остаются
   в enemies.<type>.tactic; профиль сложности задаёт веса, а не порядок.

   chooseAction(battle, unitId, { profileId, combatData, apPerMeter }):
     attack  — цель в дальности, видна и хватает ОД;
     move    — лучшая достижимая клетка по укрытию/дистанции;
     wait    — нет цели или некуда двигаться.
   ══════════════════════════════════════════════════════════════════════════ */
import {
  cellAtPoint, cellCentreOf, coverAtCellFor, reachableCells,
  abilityDefOf, flankTargetFor, enemyOnFlankSide, flankCells,
  enemyReachOf, battleReachOf, enemyTargetReachable, battleWeaponsOf
} from './scene.js';

const num = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);

/* Значения по умолчанию: те же поля, что у профиля в данных. */
export const DEFAULT_PROFILE = {
  id: 'normal',
  aggression: 1,
  caution: 1,
  focus: 1,
  retreatHpPct: 30,
  mistakeChance: 0,
  idealRange: 3
};

function profilesOf(combatData) {
  const ai = combatData && combatData.ai && typeof combatData.ai === 'object' ? combatData.ai : {};
  const profiles = ai.profiles && typeof ai.profiles === 'object' ? ai.profiles : {};
  return { ai, profiles };
}

/* Профиль по id; неизвестный id даёт умолчания, а не пустоту. */
export function profileOf(combatData, id) {
  const { ai, profiles } = profilesOf(combatData);
  const key = id || ai.defaultProfile || DEFAULT_PROFILE.id;
  const picked = profiles[key] && typeof profiles[key] === 'object' ? profiles[key] : {};
  return { ...DEFAULT_PROFILE, ...picked, id: key };
}

export function hpPct(unit) {
  const max = unit && Number.isFinite(unit.maxHp) && unit.maxHp > 0 ? unit.maxHp : 0;
  return max > 0 ? Math.max(0, Math.min(100, (unit.hp / max) * 100)) : 100;
}

export function isFoe(a, b) {
  return !!a && !!b && a.side !== b.side;
}

/* Статус действует: запись есть и не истекла. */
export function hasStatus(unit, id) {
  return !!(unit && Array.isArray(unit.statuses)
    && unit.statuses.some(s => s && s.id === id && !(Number.isFinite(s.turns) && s.turns <= 0)));
}

/* Источник статуса (провокация, страх): id юнита или null. */
function sourceOfStatus(unit, id) {
  const status = (Array.isArray(unit && unit.statuses) ? unit.statuses : [])
    .find(s => s && s.id === id && !(Number.isFinite(s.turns) && s.turns <= 0));
  return status && status.source ? status.source : null;
}

/* Юнит может действовать: жив, не лежит и не оглушён. */
export function canAct(unit) {
  return !!unit && !unit.dead && !unit.downed && !hasStatus(unit, 'stunned');
}

/* Живые противники: лежащий и погибший не цели. */
export function livingFoes(battle, unit) {
  return ((battle && battle.units) || [])
    .filter(other => other && other !== unit && !other.dead && !other.downed && isFoe(unit, other));
}

/* Ценность цели: ожидаемый урон × уязвимость − расстояние.
   Числа берутся из того же прогноза, что видит игрок, поэтому ИИ не спорит
   с правилами боя. */
export function targetScore(battle, unit, target, profile = DEFAULT_PROFILE, options = {}) {
  if (!target) return -Infinity;
  const f = battle && typeof battle.forecast === 'function' ? battle.forecast(unit.id, target.id) : null;
  const hit = f && f.ok ? num(f.hitChance) : 0;
  const damage = f && f.ok ? num(f.damageAvg) : 0;
  const threat = (hit / 100) * damage;
  /* уязвимость: раненый и «сломанный» статусами хуже, чем целый */
  const broken = (hasStatus(target, 'stunned') ? 0.3 : 0)
    + (hasStatus(target, 'pinned') ? 0.2 : 0) + (hasStatus(target, 'exposed') ? 0.2 : 0);
  const vulnerability = 1 - hpPct(target) / 100 + broken;
  /* групповой фокус: цель, которую уже бьёт союзник, ценнее */
  const focusIds = Array.isArray(options.focusIds) ? options.focusIds : [];
  const focus = focusIds.includes(target.id) ? 2 * profile.focus : 0;
  /* не дёргать цель каждый ход: прежняя цель получает небольшой бонус */
  const hold = options.currentTargetId && target.id === options.currentTargetId ? profile.focus : 0;
  /* провокация: источник обязан стать целью, остальные хуже */
  const provoked = sourceOfStatus(unit, 'provoked');
  const taunt = provoked ? (target.id === provoked ? 6 * profile.focus : -3) : 0;
  /* голограмма-приманка выглядит заманчивой целью */
  const holo = target.kind === 'decoy' ? 6 * profile.focus : 0;
  const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
  return threat * (1 + vulnerability * profile.focus) + focus + hold + taunt + holo
    - gap * 0.01 * profile.aggression;
}

export function chooseTarget(battle, unit, profile = DEFAULT_PROFILE, options = {}) {
  let best = null;
  let bestScore = -Infinity;
  let worst = null;
  let worstScore = Infinity;
  for (const target of livingFoes(battle, unit)) {
    const score = targetScore(battle, unit, target, profile, options);
    if (score > bestScore) { bestScore = score; best = target; }
    if (score < worstScore) { worstScore = score; worst = target; }
  }
  /* ошибка сложности: easy иногда выбирает худшую цель */
  return options.mistake === true ? worst : best;
}

/* Союзник, которому нужнее поддержка: наименьший % HP, живые и не лежащие. */
export function supportTarget(battle, unit) {
  let best = null;
  let bestPct = Infinity;
  for (const other of (battle && battle.units) || []) {
    if (!other || other === unit || other.dead || other.downed || other.side !== unit.side) continue;
    const pct = hpPct(other);
    if (pct < bestPct) { bestPct = pct; best = other; }
  }
  return best;
}

/* Пора отходить: HP не выше порога профиля. */
export function shouldRetreat(unit, profile = DEFAULT_PROFILE) {
  return hpPct(unit) <= profile.retreatHpPct;
}

/* Детерминированная ошибка сложности: боевой RNG не расходуется. rng можно
   передать из теста или движка; иначе берётся хеш состояния юнита. */
function hash01(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function rollMistake(unit, profile = DEFAULT_PROFILE, options = {}) {
  const chance = num(profile.mistakeChance, 0);
  if (!(chance > 0) || !unit) return false;
  const rng = typeof options.rng === 'function' ? options.rng : null;
  const roll = rng
    ? num(rng(), 1)
    : hash01(unit.id + ':' + num(unit.hp) + ':' + num(unit.ap)
      + ':' + num(unit.x) + ':' + num(unit.z));
  return roll < chance;
}

/* Риск реакции: враг с overwatch видит клетку. Полное укрытие от него
   снижает риск, но не убирает совсем. */
export function overwatchRisk(battle, unit, cell, combatData) {
  const grid = battle && battle.grid;
  if (!grid || !cell) return 0;
  const centre = cellCentreOf(grid, cell.i, cell.j);
  let risk = 0;
  for (const other of (battle.units || [])) {
    if (!other || other === unit || other.dead || other.downed || !isFoe(unit, other)) continue;
    if (!hasStatus(other, 'overwatch')) continue;
    if (typeof battle.hasLineOfSight === 'function'
      && !battle.hasLineOfSight(centre.x, centre.z, other.x, other.z)) continue;
    const arms = battleWeaponsOf(other, combatData || {});
    const reach = arms.reduce((max, arm) => Math.max(max, num(arm.def && arm.def.range, 0)), 0);
    const range = reach > 0 ? reach : grid.cell;
    if (Math.hypot(centre.x - other.x, centre.z - other.z) > range + 1e-9) continue;
    risk += coverAtCellFor(grid, cell, other) === 'full' ? 0.25 : 1;
  }
  return risk;
}

/* Риск реакции ближника: клетка рядом с живым врагом с природным ближним
   оружием. У героев оружие из данных, поэтому здесь только природное. */
export function meleeRisk(battle, unit, cell) {
  const grid = battle && battle.grid;
  if (!grid || !cell) return 0;
  const centre = cellCentreOf(grid, cell.i, cell.j);
  let risk = 0;
  for (const other of (battle.units || [])) {
    if (!other || other === unit || other.dead || other.downed || !isFoe(unit, other)) continue;
    const natural = other.natural;
    if (!natural || num(natural.range, 99) > grid.cell + 1e-9) continue;
    if (Math.hypot(other.x - centre.x, other.z - centre.z) <= grid.cell + 1e-9) risk += 1;
  }
  return risk;
}

/* Ценность клетки: укрытие от цели, линия видимости, дистанция до идеальной,
   риск overwatch, при низком HP — желание отойти. Клетку проверяет тот, кто
   её предлагает. */
export function positionScore(battle, unit, cell, target, profile = DEFAULT_PROFILE, options = {}) {
  if (!cell || !target) return -Infinity;
  const grid = battle && battle.grid;
  const cover = grid ? coverAtCellFor(grid, cell, target) : 'none';
  const centre = grid ? cellCentreOf(grid, cell.i, cell.j) : { x: unit.x, z: unit.z };
  const gap = Math.hypot(centre.x - target.x, centre.z - target.z);
  /* страх: к источнику нельзя приближаться */
  const feared = sourceOfStatus(unit, 'feared');
  if (feared) {
    const source = (battle.units || []).find(u => u && u.id === feared);
    if (source) {
      const now = Math.hypot(unit.x - source.x, unit.z - source.z);
      const next = Math.hypot(centre.x - source.x, centre.z - source.z);
      if (next < now - 1e-9) return -Infinity;
    }
  }
  const los = typeof battle.hasLineOfSight === 'function'
    ? battle.hasLineOfSight(centre.x, centre.z, target.x, target.z)
    : true;
  const coverScore = cover === 'full' ? 30 : cover === 'half' ? 15 : 0;
  /* недовольство дистанцией несимметрично: отходить от цели дороже, чем
     подойти, иначе юнит качается вокруг идеальной дистанции */
  const off = gap - profile.idealRange;
  const rangeScore = off > 0 ? -off * 2 : off * 0.5;
  const retreating = hpPct(unit) <= profile.retreatHpPct;
  const distanceScore = retreating
    ? gap * profile.caution
    : -gap * 0.1 * profile.aggression;
  const risk = overwatchRisk(battle, unit, cell, options.combatData);
  const melee = meleeRisk(battle, unit, cell);
  return coverScore * profile.caution + rangeScore + distanceScore
    + (los ? 4 : -8) - risk * 8 * profile.caution - melee * 6 * profile.caution;
}

/* Лучшая достижимая клетка на остаток ОД. */
export function chooseCell(battle, unit, target, profile = DEFAULT_PROFILE, options = {}) {
  if (!battle || !battle.grid || !unit || !target) return null;
  const grid = battle.grid;
  const perMeter = num(options.apPerMeter, 1);
  const here = cellAtPoint(grid, unit.x, unit.z);
  const cells = reachableCells(grid, unit, num(unit.ap), battle.isCellOccupied, perMeter);
  let best = null;
  let bestScore = -Infinity;
  for (const cell of cells) {
    /* своя клетка — не перемещение: иначе приказ «идти» тратит ход впустую */
    if (here && cell.i === here.i && cell.j === here.j) continue;
    const score = positionScore(battle, unit, cell, target, profile, options);
    if (score > bestScore) { bestScore = score; best = cell; }
  }
  return best;
}

/* ── тактики ─────────────────────────────────────────────────────────────
   planAction собирает одно действие хода: способность, атака или шаг.
   Движок исполняет приказ, правила боя остаются в core.js.
   options: tactic, profile/profileId, combatData, apPerMeter, focusIds,
   enemyTargets (Map для фланга), targetClassOf, attackCost, supportHpPct. */

function visible(battle, from, to) {
  return typeof battle.hasLineOfSight !== 'function'
    || battle.hasLineOfSight(from.x, from.z, to.x, to.z);
}

function inRange(unit, target, def) {
  const range = num(def && def.range, 0);
  return range <= 0 || Math.hypot(target.x - unit.x, target.z - unit.z) <= range + 1e-9;
}

/* Цель в дальности обычной атаки: дальность из данных для любого юнита
   (battleReachOf), затем линия видимости. */
function targetInReach(battle, unit, target, combatData) {
  if (!target) return false;
  const cell = battle.grid ? battle.grid.cell : 0;
  const range = Math.max(battleReachOf(unit, {}, combatData), cell);
  if (Math.hypot(target.x - unit.x, target.z - unit.z) > range + 1e-9) return false;
  return typeof battle.hasLineOfSight !== 'function'
    || battle.hasLineOfSight(unit.x, unit.z, target.x, target.z);
}

function abilityUsable(unit, id, def) {
  if (!def) return false;
  if (num(unit.cooldowns && unit.cooldowns[id], 0) > 0) return false;
  if (def.oncePerBattle && Array.isArray(unit.usedOnce) && unit.usedOnce.includes(id)) return false;
  if (def.requiresStill && unit.movedThisTurn) return false;
  const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
  if (effect.requiresItem && !(num(unit.items && unit.items[effect.requiresItem]) > 0)) return false;
  return num(unit.ap) + 1e-9 >= num(def.ap, 0);
}

/* Способность под тактику: support лечит союзника, disable ищет техно-урон
   по механике, остальные бьют выбранную цель. */
export function chooseAbility(battle, unit, target, options = {}) {
  const mode = options.mode || 'attack';
  const ids = Array.isArray(unit.abilities) ? unit.abilities : [];
  for (const id of ids) {
    const def = abilityDefOf(id, unit, options.combatData);
    if (!abilityUsable(unit, id, def)) continue;
    const kind = typeof def.target === 'string' ? def.target : 'self';
    const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
    /* чистая прокачка (acc/ap/движение) не должна вытеснять атаку */
    const offensive = effect.damage !== undefined || effect.damageType !== undefined
      || effect.status !== undefined || effect.pinned !== undefined || effect.stun !== undefined
      || effect.mark !== undefined || effect.heal !== undefined || effect.cleanse !== undefined
      || effect.hack !== undefined;
    if (mode === 'offense' && !offensive) continue;
    if (mode === 'buff' && offensive) continue;
    if (mode === 'support') {
      if (kind !== 'ally' || effect.heal === undefined) continue;
      const ally = supportTarget(battle, unit);
      if (ally && hpPct(ally) <= num(options.supportHpPct, 60) && inRange(unit, ally, def)) {
        return { kind: 'ability', id, targetId: ally.id };
      }
      continue;
    }
    if (kind === 'enemy' || kind === 'area') {
      if (!target) continue;
      if (mode === 'disable') {
        const tech = effect.damageType === 'tech' || effect.status === 'overloaded'
          || def.status === 'overloaded' || effect.hack !== undefined;
        if (!tech) continue;
      }
      if (!inRange(unit, target, def) || !visible(battle, unit, target)) continue;
      return { kind: 'ability', id, targetId: target.id };
    }
    if (kind === 'self' && Number.isFinite(effect.move) && effect.move > 0) {
      return { kind: 'ability', id, targetId: unit.id };
    }
  }
  return null;
}

/* Лучшая механическая цель для disable: больше HP, при равенстве — ближе. */
export function mechanicalTarget(battle, unit, targetClassOf) {
  let best = null;
  let bestHp = -Infinity;
  let bestGap = Infinity;
  for (const other of (battle && battle.units) || []) {
    if (!other || other.side === unit.side || other.dead || other.downed) continue;
    if (typeof targetClassOf === 'function' && targetClassOf(other) !== 'mechanical') continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (other.hp > bestHp + 1e-9 || (Math.abs(other.hp - bestHp) <= 1e-9 && gap < bestGap)) {
      best = other;
      bestHp = other.hp;
      bestGap = gap;
    }
  }
  return best;
}

function reachableSetOf(battle, unit, perMeter) {
  const grid = battle.grid;
  const set = new Set();
  if (!grid) return set;
  for (const c of reachableCells(grid, unit, num(unit.ap), battle.isCellOccupied, perMeter)) {
    set.add(c.j * grid.w + c.i);
  }
  return set;
}

function firstReachable(cells, set, grid) {
  for (const c of cells || []) {
    if (set.has(c.j * grid.w + c.i)) return { i: c.i, j: c.j };
  }
  return null;
}

/* Клетка под тактику. cover/retreat ищут укрытие, rush идёт в контакт,
   flank обходит цель, остальные подходят на свою дальность. */
export function tacticMoveCell(battle, unit, target, options = {}) {
  const grid = battle && battle.grid;
  if (!grid || !target) return null;
  const tactic = options.tactic || '';
  const profile = options.profile || DEFAULT_PROFILE;
  const perMeter = num(options.apPerMeter, 1);
  if (tactic === 'hold') return null;
  if (tactic === 'rush') {
    /* раш давит: подойти на свою дальность, по возможности зайти со стороны
       спины. Укрытие — слабый бонус, а не причина стоять. */
    const reach = enemyReachOf(unit, grid.cell);
    const ideal = Math.min(Math.max(1, reach - 0.5), 4);
    const here = cellAtPoint(grid, unit.x, unit.z);
    const cells = reachableCells(grid, unit, num(unit.ap), battle.isCellOccupied, perMeter);
    let best = null;
    let bestScore = -Infinity;
    for (const cell of cells) {
      if (here && cell.i === here.i && cell.j === here.j) continue;
      const centre = cellCentreOf(grid, cell.i, cell.j);
      const gap = Math.hypot(centre.x - target.x, centre.z - target.z);
      /* заход со стороны, противоположной взгляду цели */
      const behind = Number.isFinite(target.facing)
        && ((centre.x - target.x) * Math.sin(target.facing)
          + (centre.z - target.z) * Math.cos(target.facing)) < 0;
      const cover = coverAtCellFor(grid, cell, target);
      const score = -Math.abs(gap - ideal) * 2 + (behind ? 4 : 0)
        + (cover === 'half' ? 1 : cover === 'full' ? 0.5 : 0);
      if (score > bestScore) { bestScore = score; best = cell; }
    }
    return best;
  }
  if (tactic === 'flank') {
    const ctx = { units: battle.units, enemyTargets: options.enemyTargets || new Map(), grid };
    /* уже на фланговой стороне: держим позицию, иначе дрон качается между
       флангом и обычным подходом */
    if (enemyOnFlankSide(unit, target, ctx)) return null;
    const cell = firstReachable(
      flankCells(unit, target, { ...ctx, isCellOccupied: battle.isCellOccupied }),
      reachableSetOf(battle, unit, perMeter), grid);
    if (cell) return cell;
    /* фланговой клетки нет или не дотянуться: подойти, но не метаться */
    if (enemyTargetReachable(battle, unit, target)) return null;
    const approach = chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
    if (!approach) return null;
    const here = cellAtPoint(grid, unit.x, unit.z);
    return positionScore(battle, unit, approach, target, profile)
      - positionScore(battle, unit, here, target, profile) > 3 ? approach : null;
  }
  if (tactic === 'cover' || tactic === 'retreat') {
    const here = cellAtPoint(grid, unit.x, unit.z);
    if (here && coverAtCellFor(grid, here, target) === 'full') return null;
    const cell = chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
    if (!cell) return null;
    const gain = positionScore(battle, unit, cell, target, profile)
      - positionScore(battle, unit, here, target, profile);
    return gain > 3 ? cell : null;
  }
  if (enemyTargetReachable(battle, unit, target)) return null;
  return chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
}

/* Одно действие хода по тактике. null — юнит не действует. */
export function planAction(battle, unitId, options = {}) {
  const unit = battle && typeof battle.unit === 'function' ? battle.unit(unitId) : null;
  if (!canAct(unit)) return null;
  const profile = options.profile || profileOf(options.combatData, options.profileId);
  const tactic = typeof options.tactic === 'string' ? options.tactic : '';
  const enemyTargets = options.enemyTargets instanceof Map ? options.enemyTargets : new Map();
  const target = tactic === 'flank'
    ? flankTargetFor(unit, battle.units, enemyTargets)
    : chooseTarget(battle, unit, profile, {
      focusIds: options.focusIds, currentTargetId: options.currentTargetId
    });
  if (tactic === 'support') {
    const heal = chooseAbility(battle, unit, target, {
      combatData: options.combatData, mode: 'support', supportHpPct: options.supportHpPct
    });
    if (heal) return heal;
  }
  if (tactic === 'disable') {
    const mech = mechanicalTarget(battle, unit, options.targetClassOf);
    const tech = chooseAbility(battle, unit, mech, {
      combatData: options.combatData, mode: 'disable'
    });
    if (tech) return tech;
  }
  const ability = chooseAbility(battle, unit, target, {
    combatData: options.combatData, mode: 'offense'
  });
  if (ability) return ability;
  const attackCost = num(options.attackCost, 2);
  const reachable = !!target && (unit.kind === 'enemy'
    ? enemyTargetReachable(battle, unit, target)
    : targetInReach(battle, unit, target, options.combatData));
  if (reachable && num(unit.ap) + 1e-9 >= attackCost) {
    return { kind: 'attack', targetId: target.id };
  }
  /* атаки нет: бафф/рывок, затем сближение */
  const buff = chooseAbility(battle, unit, target, {
    combatData: options.combatData, mode: 'buff'
  });
  if (buff) return buff;
  /* уже в дальности, но ОД на атаку нет: не топтаться туда-обратно */
  if (reachable) return { kind: 'wait', targetId: target.id };
  const cell = tacticMoveCell(battle, unit, target, { ...options, tactic, profile });
  if (cell) return { kind: 'move', cell, targetId: target ? target.id : null };
  return { kind: 'wait', targetId: target ? target.id : null };
}

/* Приказ на ход. Способности подключаются следующими шагами (ИИ-7/ИИ-8). */
export function chooseAction(battle, unitId, options = {}) {
  const unit = battle && typeof battle.unit === 'function' ? battle.unit(unitId) : null;
  if (!canAct(unit)) return null;
  const profile = options.profile || profileOf(options.combatData, options.profileId);
  const mistake = rollMistake(unit, profile, options);
  const target = chooseTarget(battle, unit, profile, { ...options, mistake });
  if (!target) return { kind: 'wait' };
  /* низкое HP и нет полного укрытия: сначала отойти в лучшую клетку */
  if (shouldRetreat(unit, profile) && battle.grid) {
    const here = cellAtPoint(battle.grid, unit.x, unit.z);
    if (here && coverAtCellFor(battle.grid, here, target) !== 'full') {
      const cell = chooseCell(battle, unit, target, profile, options);
      if (cell && positionScore(battle, unit, cell, target, profile)
        > positionScore(battle, unit, here, target, profile)) {
        return { kind: 'retreat', cell, targetId: target.id };
      }
    }
  }
  const attackCost = num(options.attackCost, 2);
  if (unit.ap + 1e-9 >= attackCost) {
    const f = typeof battle.forecast === 'function' ? battle.forecast(unit.id, target.id) : null;
    if (f && f.ok && f.canAttack !== false) return { kind: 'attack', targetId: target.id };
  }
  const cell = chooseCell(battle, unit, target, profile, options);
  if (cell) return { kind: 'move', cell, targetId: target.id };
  return { kind: 'wait', targetId: target.id };
}

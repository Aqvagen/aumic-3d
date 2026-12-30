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
  cellAtPoint, cellCentreOf, coverAtCellFor, reachableCells, BATTLE_NEIGHBOURS,
  abilityDefOf, flankTargetFor, enemyOnFlankSide, flankCells,
  enemyReachOf, battleReachOf, enemyTargetReachable, battleWeaponsOf, battlePathCells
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

/* Профиль с поправками тактики из combat.json → ai.tactics.<tactic>. */
export function tacticProfileOf(combatData, profile, tactic) {
  const ai = combatData && combatData.ai && typeof combatData.ai === 'object' ? combatData.ai : {};
  const all = ai.tactics && typeof ai.tactics === 'object' ? ai.tactics : {};
  const over = tactic && all[tactic] && typeof all[tactic] === 'object' ? all[tactic] : {};
  return { ...(profile || DEFAULT_PROFILE), ...over };
}

export function hpPct(unit) {
  const max = unit && Number.isFinite(unit.maxHp) && unit.maxHp > 0 ? unit.maxHp : 0;
  return max > 0 ? Math.max(0, Math.min(100, (unit.hp / max) * 100)) : 100;
}

export function isFoe(a, b) {
  return !!a && !!b && a.side!=='neutral' && b.side!=='neutral' && !a.escaped && !b.escaped && a.side !== b.side;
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

/* Живые противники: лежащий, погибший и ушедший в вентиляцию не цели. */
export function livingFoes(battle, unit) {
  return ((battle && battle.units) || [])
    .filter(other => other && other !== unit && !other.dead && !other.downed
      && !other.inVent && isFoe(unit, other));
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

/* Лучшая достижимая клетка на остаток ОД. Сетка для оценки хода та же, что у
   ядра (занятые клетки непроходимы, диагональ не срезает угол), иначе ИИ
   выбирал клетку, до которой moveTo не хватает ОД. */
export function chooseCell(battle, unit, target, profile = DEFAULT_PROFILE, options = {}) {
  if (!battle || !battle.grid || !unit || !target) return null;
  const grid = battle.grid;
  const perMeter = num(options.apPerMeter, 1);
  const here = cellAtPoint(grid, unit.x, unit.z);
  const cells = reachableCells(blockedGridFor(battle, unit, null), unit, num(unit.ap), () => false, perMeter);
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

function inRange(unit, target, def, combatData) {
  const activeRange=def?.effect?.activeWeaponRange;
  const arms=activeRange?battleWeaponsOf(unit,combatData):null;
  const range=activeRange?num((arms.find(a=>a.hand==='handR')||arms[0])?.def?.range,0):num(def && def.range, 0);
  if(activeRange&&range<=0)return false;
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
      if (ally && hpPct(ally) <= num(options.supportHpPct, 60) && inRange(unit, ally, def, options.combatData)) {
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
      if (!inRange(unit, target, def, options.combatData) || !visible(battle, unit, target)) continue;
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
    if (!other || !isFoe(unit,other) || other.dead || other.downed) continue;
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

/* Свободная клетка рядом с целью: куда идти, если сама клетка цели занята. */
function goalCellNear(battle, unit, target) {
  const grid = battle && battle.grid;
  if (!grid || !target) return null;
  const cell = cellAtPoint(grid, target.x, target.z);
  if (!cell) return null;
  if (!grid.blocked[cell.j * grid.w + cell.i] && !battle.isCellOccupied(cell.i, cell.j, unit.id)) {
    return cell;
  }
  let best = null, bestGap = Infinity;
  for (const [di, dj] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const i = cell.i + di, j = cell.j + dj;
    if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
    if (grid.blocked[j * grid.w + i]) continue;
    if (battle.isCellOccupied(i, j, unit.id)) continue;
    const centre = cellCentreOf(grid, i, j);
    const gap = Math.hypot(centre.x - unit.x, centre.z - unit.z);
    if (gap < bestGap) { bestGap = gap; best = { i, j }; }
  }
  return best;
}

/* Сетка, как её видит ход ядра (gridForActor): клетки других юнитов — стена.
   A* по ней даёт тот же маршрут и цену, что moveTo, а не короткий срез по
   диагонали между двумя занятыми клетками. exempt — клетка цели: в неё путь
   строить надо, хотя она занята. */
function blockedGridFor(battle, unit, exempt) {
  const grid = battle.grid;
  const blocked = grid.blocked.slice();
  if (typeof battle.isCellOccupied !== 'function') return { ...grid, blocked };
  for (let j = 0; j < grid.h; j += 1) {
    for (let i = 0; i < grid.w; i += 1) {
      if (exempt && exempt.i === i && exempt.j === j) continue;
      if (battle.isCellOccupied(i, j, unit.id)) blocked[j * grid.w + i] = 1;
    }
  }
  return { ...grid, blocked };
}

function pathTo(battle, unit, goal, perMeter) {
  if (!goal) return null;
  return battlePathCells(unit, goal, {
    grid: blockedGridFor(battle, unit, goal), isCellOccupied: () => false, perMeter
  });
}

/* Есть ли вообще путь до цели: для липкой цели, чтобы не держаться за
   недостижимую. */
function targetPathExists(battle, unit, target, perMeter) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !target) return false;
  const cell = cellAtPoint(grid, target.x, target.z);
  if (!cell) return false;
  if (enemyTargetReachable(battle, unit, target)) return true;
  if (pathTo(battle, unit, cell, perMeter)) return true;
  /* соседняя свободная клетка цели тоже годится: сама клетка занята целью */
  return !!pathTo(battle, unit, goalCellNear(battle, unit, target), perMeter);
}

/* Шаг по настоящему пути: A* по сетке, затем идём вдоль маршрута, пока
   хватает ОД. Возвращает последнюю достижимую клетку или null. Нужен там, где
   по прямой до цели мешает стена: иначе юнит упирается в неё.
   Цель маршрута — клетка самой цели: она не меняется от шага к шагу, иначе
   ближайшая свободная соседняя клетка перескакивала и юнит ходил туда-обратно.
   В саму клетку цели не встаём: она занята. */
function pathStepTo(battle, unit, target, perMeter, note) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !target) return null;
  const targetCell = cellAtPoint(grid, target.x, target.z);
  let goal = targetCell;
  let stopBeforeGoal = true;
  let path = pathTo(battle, unit, goal, perMeter);
  if (!path) {
    /* клетка цели недоступна (например, помечена стеной): идём к соседней */
    goal = goalCellNear(battle, unit, target);
    stopBeforeGoal = false;
    path = pathTo(battle, unit, goal, perMeter);
  }
  if (!path || path.length < 2) {
    if (note) note('path:none');
    return null;
  }
  const start = cellCentreOf(grid, path[0].i, path[0].j);
  let ap = num(unit.ap) - Math.hypot(unit.x - start.x, unit.z - start.z) * perMeter;
  const steps = [];
  for (let k = 1; k < path.length; k += 1) {
    if (stopBeforeGoal && path[k].i === goal.i && path[k].j === goal.j) break;
    const a = cellCentreOf(grid, path[k - 1].i, path[k - 1].j);
    const b = cellCentreOf(grid, path[k].i, path[k].j);
    const cost = Math.hypot(b.x - a.x, b.z - a.z) * perMeter;
    if (cost > ap + 1e-9) break;
    ap -= cost;
    steps.push(path[k]);
  }
  /* страховка: цена хода ядра может отличаться от оценки A* (сглаживание
     маршрута, занятая клетка). Отступаем, пока moveTo не согласится. */
  if (typeof battle.moveCost === 'function') {
    while (steps.length) {
      const cell = steps[steps.length - 1];
      const centre = cellCentreOf(grid, cell.i, cell.j);
      const check = battle.moveCost(unit.id, centre.x, centre.z);
      if (check && check.ok === true && check.cost <= num(unit.ap) + 1e-9) break;
      steps.pop();
    }
  }
  const last = steps.length ? steps[steps.length - 1] : null;
  if (!last) {
    if (note) note('path:no-step');
    return null;
  }
  if (note) note('path:' + last.i + ',' + last.j);
  return last;
}

/* Поле потока к цели: BFS по проходимым клеткам, затем среди достижимых за ОД
   выбираем ближайшую к цели. Работает и когда путь к цели недостижим: отряд
   идёт до фронта, пока есть прогресс, и не качается между клетками. */
function flowStepTo(battle, unit, target, perMeter) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !target) return null;
  const goal = cellAtPoint(grid, target.x, target.z);
  if (!goal) return null;
  const total = grid.w * grid.h;
  const dist = new Int32Array(total).fill(-1);
  const queue = [goal.j * grid.w + goal.i];
  dist[queue[0]] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const v = queue[head];
    const vi = v % grid.w, vj = Math.floor(v / grid.w);
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const i = vi + di, j = vj + dj;
      if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
      const nb = j * grid.w + i;
      if (grid.blocked[nb] || dist[nb] >= 0) continue;
      if (di !== 0 && dj !== 0 && (grid.blocked[vj * grid.w + i] || grid.blocked[j * grid.w + vi])) continue;
      dist[nb] = dist[v] + 1;
      queue.push(nb);
    }
  }
  const here = cellAtPoint(grid, unit.x, unit.z);
  let best = null;
  let bestD = here ? dist[here.j * grid.w + here.i] : Infinity;
  if (bestD < 0) bestD = Infinity;
  for (const c of reachableCells(grid, unit, num(unit.ap), battle.isCellOccupied, perMeter)) {
    if (here && c.i === here.i && c.j === here.j) continue;
    const d = dist[c.j * grid.w + c.i];
    if (d >= 0 && d < bestD) { bestD = d; best = { i: c.i, j: c.j }; }
  }
  return best;
}

/* Клетка под тактику. cover/retreat ищут укрытие, rush идёт в контакт,
   flank обходит цель, остальные подходят на свою дальность. */
export function tacticMoveCell(battle, unit, target, options = {}) {
  const grid = battle && battle.grid;
  if (!grid || !target) return null;
  const tactic = options.tactic || '';
  const profile = options.profile || DEFAULT_PROFILE;
  const perMeter = num(options.apPerMeter, 1);
  const note = typeof options.note === 'function' ? options.note : null;
  if (tactic === 'hold') { if (note) note('hold'); return null; }
  if (tactic === 'rush') {
    /* раш давит: подойти на свою дальность, по возможности зайти со стороны
       спины. Укрытие — слабый бонус, а не причина стоять. */
    const reach = enemyReachOf(unit, grid.cell);
    const ideal = Math.min(Math.max(1, reach - 0.5), 4);
    /* далеко и не видно: идём лабиринтом, а не жадным шагом к цели, иначе
       отряд качается между двумя клетками у стены */
    if (!enemyTargetReachable(battle, unit, target)) {
      const step = pathStepTo(battle, unit, target, perMeter, note);
      if (step) return step;
    }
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
    if (note) note(best ? 'rush:' + best.i + ',' + best.j : 'rush:no-cell');
    return best;
  }
  if (tactic === 'flank') {
    const ctx = { units: battle.units, enemyTargets: options.enemyTargets || new Map(), grid };
    /* уже на фланговой стороне: держим позицию, иначе дрон качается между
       флангом и обычным подходом */
    if (enemyOnFlankSide(unit, target, ctx)) { if (note) note('flank:on-side'); return null; }
    const cell = firstReachable(
      flankCells(unit, target, { ...ctx, isCellOccupied: battle.isCellOccupied }),
      reachableSetOf(battle, unit, perMeter), grid);
    if (cell) { if (note) note('flank:' + cell.i + ',' + cell.j); return cell; }
    /* фланговой клетки нет или не дотянуться: подойти, но не метаться */
    if (enemyTargetReachable(battle, unit, target)) { if (note) note('flank:in-reach'); return null; }
    const approach = chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
    if (!approach) { if (note) note('flank:no-cell'); return null; }
    const here = cellAtPoint(grid, unit.x, unit.z);
    const gain = positionScore(battle, unit, approach, target, profile)
      - positionScore(battle, unit, here, target, profile);
    if (gain > 3) { if (note) note('flank:approach'); return approach; }
    if (note) note('flank:wait');
    return null;
  }
  if (tactic === 'surround') {
    /* окружать имеет смысл только когда цель уже достаётся; иначе идём
       лабиринтом по кратчайшему пути, иначе отряд топчется у дальних клеток
       "в дальности" по прямой через стены */
    if (!enemyTargetReachable(battle, unit, target)) {
      const step = flowStepTo(battle, unit, target, perMeter);
      if (step) {
        if (note) note('surround:flow');
        return step;
      }
      /* совсем заперт: ждать */
      if (note) note('surround:no-path');
      return null;
    }
    const ctx = { units: battle.units, enemyTargets: options.enemyTargets || new Map(), grid };
    const reach = reachableSetOf(battle, unit, perMeter);
    const cells = flankCells(unit, target, { ...ctx, isCellOccupied: battle.isCellOccupied })
      .filter(c => reach.has(c.j * grid.w + c.i))
      /* клетка должна простреливаться: иначе шаг туда без выстрела */
      .filter(c => {
        const centre = cellCentreOf(grid, c.i, c.j);
        return typeof battle.hasLineOfSight !== 'function'
          || battle.hasLineOfSight(centre.x, centre.z, target.x, target.z);
      });
    if (cells.length) {
      /* бойцы отряда расходятся по разным клеткам вокруг цели */
      const pick = cells[Math.floor(hash01(unit.id) * cells.length) % cells.length];
      if (note) note('surround:flank:' + pick.i + ',' + pick.j);
      return { i: pick.i, j: pick.j };
    }
    if (note) note('surround:no-flank');
    return null;
  }
  if (tactic === 'cover' || tactic === 'retreat') {
    const here = cellAtPoint(grid, unit.x, unit.z);
    if (here && coverAtCellFor(grid, here, target) === 'full') { if (note) note('cover:full'); return null; }
    const cell = chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
    if (!cell) { if (note) note('cover:no-cell'); return null; }
    const gain = positionScore(battle, unit, cell, target, profile)
      - positionScore(battle, unit, here, target, profile);
    if (gain > 3) { if (note) note('cover:move'); return cell; }
    if (note) note('cover:wait');
    return null;
  }
  if (enemyTargetReachable(battle, unit, target)) { if (note) note('in-reach'); return null; }
  const step = pathStepTo(battle, unit, target, perMeter, note);
  if (step) return step;
  const cell = chooseCell(battle, unit, target, profile, { apPerMeter: perMeter });
  if (note) note(cell ? 'approach' : 'no-cell');
  return cell;
}

/* ── оценка баффов ────────────────────────────────────────────────────────
   Баффы (прицел, дежурство, адреналин) оцениваются в единицах ожидаемого
   урона и сравниваются с обычной атакой: жёсткие ветки «offense/buff» этого
   не умели. Веса - combat.json → ai.buffValues. */

/* Ожидаемый урон одного выстрела по цели (0, если бить нечем). */
function shotValue(battle, unit, target) {
  if (!target || typeof battle.forecast !== 'function') return { hit: 0, dmg: 0, value: 0 };
  const f = battle.forecast(unit.id, target.id);
  if (!f || !f.ok || f.canAttack === false) return { hit: 0, dmg: 0, value: 0 };
  const hit = num(f.hitChance) / 100;
  const dmg = num(f.damageAvg);
  return { hit, dmg, value: hit * dmg };
}

export function buffValue(battle, unit, id, def, target, options = {}) {
  const effect = def && def.effect && typeof def.effect === 'object' ? def.effect : {};
  const weights = ((options.combatData || {}).ai || {}).buffValues || {};
  const ap = num(def && def.ap, 0);
  if (!unit || num(unit.ap) + 1e-9 < ap) return 0;
  if (num(unit.cooldowns && unit.cooldowns[id]) > 0) return 0;
  if (def.requiresStill && unit.movedThisTurn) return 0;
  const attackCost = Math.max(1, num(options.attackCost, 2));
  const plain = shotValue(battle, unit, target);

  /* дежурство: ожидаемый урон реакции по движению врага (заряды × шанс × урон).
     canAttack здесь не важен: дежурство и ставят, когда сейчас не достать */
  if (effect.reaction === 'enemyMove') {
    if (hasStatus(unit, 'overwatch')) return 0;
    const foes = livingFoes(battle, unit);
    if (!foes.length) return 0;
    const charges = Math.max(1, num(effect.charges, 1));
    const shot = typeof battle.forecast === 'function' ? battle.forecast(unit.id, foes[0].id) : null;
    const hit = shot && shot.ok ? num(shot.hitChance) / 100 : num(weights.baseHit, 0.3);
    const dmg = shot && shot.ok ? num(shot.damageAvg) : 0;
    return charges * hit * dmg * num(weights.overwatchChance, 0.4);
  }

  /* усиленный выстрел (прицел): прирост урона с поправкой на лишние ОД */
  if (effect.requiresStill && num(effect.acc) > 0
    && effect.damage === undefined && effect.status === undefined && target) {
    if (!(plain.value > 0)) return 0;
    const aimed = battle.forecast(unit.id, target.id, { ability: id });
    if (!aimed || !aimed.ok) return 0;
    const aimValue = num(aimed.hitChance) / 100 * num(aimed.damageAvg);
    const extraAp = Math.max(0, ap - attackCost) * (plain.value / attackCost);
    return aimValue - plain.value - extraAp;
  }

  /* бафф за 0 ОД (адреналин) берётся всегда: ход ещё не кончился */
  if (ap === 0) return num(weights.freeBuff, 1);
  return 0;
}

/* Лучший бафф по оценке: null, если ни один не выгоднее обычной атаки. */
export function chooseBuff(battle, unit, target, options = {}) {
  const combatData = options.combatData || {};
  const ids = Array.isArray(unit && unit.abilities) ? unit.abilities : [];
  const attackCost = num(options.attackCost, 2);
  const attackValue = num(unit && unit.ap) + 1e-9 >= attackCost
    ? shotValue(battle, unit, target).value : 0;
  let best = null;
  let bestValue = 0;
  for (const id of ids) {
    const def = abilityDefOf(id, unit, combatData);
    if (!def) continue;
    if (def.oncePerBattle && Array.isArray(unit.usedOnce) && unit.usedOnce.includes(id)) continue;
    const kind = typeof def.target === 'string' ? def.target : 'self';
    if (kind !== 'self' && !target) continue;
    const value = buffValue(battle, unit, id, def, target, { ...options, attackCost });
    if (!(value > bestValue)) continue;
    bestValue = value;
    best = { kind: 'ability', id, targetId: kind === 'self' ? unit.id : target.id };
  }
  if (!best) return null;
  const def = abilityDefOf(best.id, unit, combatData);
  /* бесплатный бафф не конкурирует с атакой */
  if (num(def && def.ap) === 0) return best;
  return bestValue > attackValue + 1e-9 ? best : null;
}

/* Одно действие хода по тактике. null — юнит не действует.
   options.debug = true добавляет к приказу поле reason: по шагам, почему
   выбран именно он (ждёт, нет пути, нет линии видимости, не хватает ОД,
   держит дистанцию). Это только для ?aiDebug=1, на игру не влияет. */
export function planAction(battle, unitId, options = {}) {
  const debug = options.debug === true;
  const trace = debug ? [] : null;
  const note = trace ? (msg) => trace.push(msg) : null;
  const finish = (action) => {
    if (!debug) return action;
    const reason = trace.length ? trace.join(';') : 'none';
    return action ? { ...action, reason } : { kind: 'wait', reason };
  };
  const unit = battle && typeof battle.unit === 'function' ? battle.unit(unitId) : null;
  if (!canAct(unit)) {
    if (note) note(unit && (unit.dead || unit.downed) ? 'cannot-act:down' : 'cannot-act:stunned');
    return finish(null);
  }
  const tactic = typeof options.tactic === 'string' ? options.tactic : '';
  const base = options.profile || profileOf(options.combatData, options.profileId);
  const profile = tacticProfileOf(options.combatData, base, tactic);
  /* ошибка сложности: на easy ИИ иногда берёт худшую цель (детерминированно,
     боевой RNG не тратится) */
  const mistake = rollMistake(unit, profile, options);
  const perMeter = num(options.apPerMeter, 1);
  const enemyTargets = options.enemyTargets instanceof Map ? options.enemyTargets : new Map();
  /* липкая цель: пока она жива и до неё есть путь, не переключаемся */
  let target = null;
  const taunter=sourceOfStatus(unit,'provoked');
  const forced=taunter&&battle.unit(taunter);
  if(forced&&!forced.dead&&!forced.downed&&isFoe(unit,forced)&&enemyTargetReachable(battle,unit,forced))target=forced;
  if (!target && options.currentTargetId) {
    const held = typeof battle.unit === 'function'
      ? battle.unit(options.currentTargetId)
      : (battle.units || []).find(u => u && u.id === options.currentTargetId) || null;
    if (held && !held.dead && !held.downed && isFoe(unit, held)
      && targetPathExists(battle, unit, held, perMeter)) {
      target = held;
      if (note) note('sticky:' + target.id);
    } else if (note && held) {
      note('drop:' + held.id);
    }
  }
  if (!target) {
    target = tactic === 'flank'
      ? flankTargetFor(unit, battle.units, enemyTargets)
      : chooseTarget(battle, unit, profile, {
        focusIds: options.focusIds, currentTargetId: options.currentTargetId, mistake
      });
    if (note) note(target ? 'pick:' + target.id : 'no-target');
  }
  if (!target) return finish({ kind: 'wait' });
  if (tactic === 'support') {
    const heal = chooseAbility(battle, unit, target, {
      combatData: options.combatData, mode: 'support', supportHpPct: options.supportHpPct
    });
    if (heal) { if (note) note('support:' + heal.id); return finish(heal); }
  }
  if (tactic === 'disable' && target!==forced) {
    const mech = mechanicalTarget(battle, unit, options.targetClassOf);
    const tech = chooseAbility(battle, unit, mech, {
      combatData: options.combatData, mode: 'disable'
    });
    if (tech) { if (note) note('disable:' + tech.id); return finish(tech); }
  }
  /* бафф по оценке ценности: прицел, дежурство, адреналин - до обычной атаки */
  const buff = chooseBuff(battle, unit, target, { ...options, attackCost: num(options.attackCost, 2) });
  if (buff) { if (note) note('buff:' + buff.id); return finish(buff); }
  const ability = chooseAbility(battle, unit, target, {
    combatData: options.combatData, mode: 'offense'
  });
  if (ability) { if (note) note('ability:' + ability.id); return finish(ability); }
  const attackCost = num(options.attackCost, 2);
  const reachable = !!target && (unit.kind === 'enemy'
    ? enemyTargetReachable(battle, unit, target)
    : targetInReach(battle, unit, target, options.combatData));
  if (reachable && num(unit.ap) + 1e-9 >= attackCost) {
    if (note) note('attack');
    return finish({ kind: 'attack', targetId: target.id });
  }
  if (reachable) {
    /* цель достаётся, но на атаку ОД не хватает: короткий бафф ещё уместен */
    const buff = chooseAbility(battle, unit, target, {
      combatData: options.combatData, mode: 'buff'
    });
    if (buff) { if (note) note('buff:' + buff.id); return finish(buff); }
    if (note) note('attack:no-ap');
    return finish({ kind: 'wait', targetId: target.id });
  }
  /* цель вне дальности атаки: сначала сближение, баффы не тратят ОД */
  if (note) {
    const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
    const reach = unit.kind === 'enemy'
      ? enemyReachOf(unit, battle.grid ? battle.grid.cell : 0)
      : battleReachOf(unit, {}, options.combatData);
    note(gap <= reach + 1e-9 ? 'los:false' : 'out-of-range');
    note('buff:deferred');
  }
  /* низкое HP и нет полного укрытия: отойти в лучшую клетку. Раньше это жило
     в chooseAction; теперь одна точка принятия решений - planAction. */
  if (shouldRetreat(unit, profile) && battle.grid) {
    const here = cellAtPoint(battle.grid, unit.x, unit.z);
    if (here && coverAtCellFor(battle.grid, here, target) !== 'full') {
      const cell = chooseCell(battle, unit, target, profile, options);
      if (cell && positionScore(battle, unit, cell, target, profile)
        > positionScore(battle, unit, here, target, profile)) {
        if (note) note('retreat');
        return finish({ kind: 'retreat', cell, targetId: target.id });
      }
    }
  }
  const cell = tacticMoveCell(battle, unit, target, {
    ...options, tactic, profile, perMeter, note
  });
  if (cell) {
    if (note) note('move');
    return finish({ kind: 'move', cell, targetId: target.id });
  }
  if (note) note('wait');
  return finish({ kind: 'wait', targetId: target.id });
}

/* Приказ на ход собирает planAction: chooseAction убран, чтобы не было двух
   расходящихся точек принятия решений. */

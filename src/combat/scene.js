/* ══════════════════════════════════════════════════════════════════════════
   src/combat/scene.js · чистая модель и математика боевой сцены.
   Ни Three.js, ни DOM, ни engine.js, ни сети: только данные на входе и
   данные на выходе. Числа боя приходят из assets/data/combat.json
   (combatData) или из assets/data/config.json (grid/rules), не хранятся
   здесь. Всё, что нужно от боевого объекта ядра, передаётся аргументом
   (grid, units, isCellOccupied, hasLineOfSight) — сам ядрёный объект этот
   модуль не создаёт.
   ══════════════════════════════════════════════════════════════════════════ */

import {isCivilian,isFoe} from './relations.js';
import {resolveClassAbility,classReviveReach} from './class-effects.js';
import {talentAttackCost} from '../core/talent-effects.js';
import {effectOf,effectValue} from '../core/equipment-effects.js';
import {droneAbility} from '../core/drone-system.js';
import { isMeleeAttack, isWeaponAbility,comboAbilityCost,directionalCoverOf } from './core.js';

/* восемь соседей клетки: укрытие и путь считаются по ним, диагональ тоже
   сторона */
export const BATTLE_NEIGHBOURS = [
  [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]
];
export const REACH_EPS = 1e-9;
const SQRT2 = Math.SQRT2;

const num = (value, fallback) => (Number.isFinite(value) ? value : fallback);

/* Кратчайшая дуга угла: разворот моделей идёт по ней, а не через 2π. */
export function shortest(a) {
  return ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

/* ── клетки ─────────────────────────────────────────────────────────────── */

export function cellCentreOf(grid, i, j) {
  return { x: grid.x0 + (i + 0.5) * grid.cell, z: grid.z0 + (j + 0.5) * grid.cell };
}

export function cellAtPoint(grid, x, z) {
  const i = Math.floor((x - grid.x0) / grid.cell);
  const j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return null;
  return { i, j };
}

// The cheap flood fill estimates the whole board. For the single cell under
// the pointer use the click planner, including corner smoothing and gear.
export function moveFocusOf(battle, actor, cell) {
  const grid = battle?.grid;
  if (!grid || !actor || !cell || grid.blocked[cell.j * grid.w + cell.i]) return null;
  const start = cellAtPoint(grid, actor.x, actor.z);
  if (!start || (start.i === cell.i && start.j === cell.j)
    || battle.isCellOccupied(cell.i, cell.j, actor.id)) return null;
  const goal = cellCentreOf(grid, cell.i, cell.j);
  const plan = battle.previewMove(actor.id, goal.x, goal.z);
  const cells = plan.path ? [start, ...plan.path.map(p => cellAtPoint(grid, p.x, p.z))] : null;
  return { cell, cells, cost: plan.cost, error: plan.error, ok: plan.ok };
}

export function reconcileMoveFocus(moveCells, focus) {
  if (!focus) return moveCells;
  if (['pinned', 'stationary', 'bastion'].includes(focus.error)) return [];
  const index = moveCells.findIndex(c => c.i === focus.cell.i && c.j === focus.cell.j);
  if (index < 0 && focus.ok) return [...moveCells, focus.cell];
  if (index >= 0 && !focus.ok) return moveCells.filter((_, i) => i !== index);
  return moveCells;
}

/* ── очередь A* для подсветки: по f, параллельные массивы ────────────────── */
function heapPush(hf, hv, f, v) {
  hf.push(f); hv.push(v);
  let c = hf.length - 1;
  while (c > 0) {
    const p = (c - 1) >> 1;
    if (hf[p] <= hf[c]) break;
    const tf = hf[p]; hf[p] = hf[c]; hf[c] = tf;
    const tv = hv[p]; hv[p] = hv[c]; hv[c] = tv;
    c = p;
  }
}

function heapPop(hf, hv) {
  const f = hf[0], v = hv[0];
  const lastF = hf.pop(), lastV = hv.pop();
  if (hf.length) {
    hf[0] = lastF; hv[0] = lastV;
    let p = 0;
    for (;;) {
      const l = p * 2 + 1, r = l + 1;
      let m = p;
      if (l < hf.length && hf[l] < hf[m]) m = l;
      if (r < hf.length && hf[r] < hf[m]) m = r;
      if (m === p) break;
      const tf = hf[p]; hf[p] = hf[m]; hf[m] = tf;
      const tv = hv[p]; hv[p] = hv[m]; hv[m] = tv;
      p = m;
    }
  }
  return { f, v };
}

/* Достижимые клетки на оставшиеся AP: Дейкстра по восьми соседям от клетки
   героя. Цена шага — клетка × rules.apPerMeter, диагональ — × √2; AP дробные,
   сравнение точное. Занятость проверяет isOccupied(i, j) движка: своя клетка
   юнита непроходима, в подсветку не попадает. Решение всё равно за ядром:
   moveTo проверит свой путь, свои AP и занятость. */
export function reachableCells(grid, unit, ap, isOccupied, apPerMeter) {
  const w = grid.w, h = grid.h, cell = grid.cell;
  const perMeter = num(apPerMeter, 1);
  const occupiedBy = typeof isOccupied === 'function' ? isOccupied : function () { return false; };
  const start = cellAtPoint(grid, unit.x, unit.z);
  if (!start) return [];
  const total = w * h;
  const cost = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const hf = [], hv = [];
  const startIndex = start.j * w + start.i;
  const centre = cellCentreOf(grid, start.i, start.j);
  cost[startIndex] = Math.hypot(centre.x - unit.x, centre.z - unit.z) * perMeter;
  heapPush(hf, hv, cost[startIndex], startIndex);
  const out = [];
  while (hf.length) {
    const f = heapPop(hf, hv);
    const v = f.v;
    if (f.f > cost[v]) continue;
    if (cost[v] > ap + REACH_EPS) continue;
    const ci = v % w, cj = Math.floor(v / w);
    if (!occupiedBy(ci, cj)) out.push({ i: ci, j: cj });
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const nb = j * w + i;
      if (grid.blocked[nb]) continue;
      /* диагональ не срезает угол: то же правило, что в battlePathCells
         и в nav.js findPath, которым ходит ядро */
      if (di !== 0 && dj !== 0 && (grid.blocked[cj * w + i] || grid.blocked[j * w + ci])) continue;
      if (occupiedBy(i, j)) continue;
      const step = cell * perMeter * (di !== 0 && dj !== 0 ? SQRT2 : 1);
      const next = cost[v] + step;
      if (next >= cost[nb]) continue;
      if (next > ap + REACH_EPS) continue;
      cost[nb] = next;
      heapPush(hf, hv, next, nb);
    }
  }
  return out;
}

/* Клетки в укрытии — одним правилом с ядром: сетка боя уже помечает клетки,
   у которых со стеной, перегородкой или коллидером общая сторона. Подсветка
   показывает ровно то, что считает укрытие, а не свою копию правила. */
export function coverCells(grid) {
  const out = [];
  if (!grid) return out;
  const flags = grid.coverCells;
  for (let j = 0; j < grid.h; j += 1) {
    for (let i = 0; i < grid.w; i += 1) {
      const index = j * grid.w + i;
      if (grid.blocked[index]) continue;
      if(grid.coverBlocked){if(coverDirectionsOf(grid,{i,j}).length)out.push({i,j});continue;}
      /* сетка старого снапшота без флагов: клетка у стены считается так же */
      if (flags) { if (flags[index]) out.push({ i, j }); continue; }
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
        if (grid.blocked[nj * grid.w + ni]) { out.push({ i, j }); break; }
      }
    }
  }
  return out;
}

/* Клетки прямой (Брезенхэм) между двумя клетками, включая обе крайние */
export function lineCellsOf(from, to) {
  const cells = [];
  let i = from.i, j = from.j;
  const dx = Math.abs(to.i - from.i), dy = Math.abs(to.j - from.j);
  const sx = from.i < to.i ? 1 : -1, sy = from.j < to.j ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard <= dx + dy + 1; guard += 1) {
    cells.push({ i, j });
    if (i === to.i && j === to.j) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; i += sx; }
    if (e2 < dx) { err += dx; j += sy; }
  }
  return cells;
}

/* Прямая видимость между юнитами. Источники по старшинству: прогноз ядра
   (поле los/canAttack — то же правило, по которому удар разрешён или запрещён),
   метод ядра hasLineOfSight, затем свой расчёт по клеткам прямой: стена на
   любой промежуточной клетке линию выстрела отменяет (grid.wallBlocked, без
   него — общий blocked). ctx: { grid, hasLineOfSight }. */
export function battleLineOfSight(a, b, forecast, ctx) {
  if (!a || !b) return true;
  if (forecast && typeof forecast.los === 'boolean') return forecast.los;
  if (forecast && typeof forecast.canAttack === 'boolean') return forecast.canAttack;
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  if (typeof world.hasLineOfSight === 'function') {
    const los = world.hasLineOfSight(a.x, a.z, b.x, b.z);
    if (typeof los === 'boolean') return los;
  }
  const grid = world.grid;
  if (!grid) return true;
  let walls = grid.wallBlocked;
  if (walls && typeof walls.some === 'function' && !walls.some(function (v) { return v; })) walls = null;
  const solid = walls || grid.blocked;
  const from = cellAtPoint(grid, a.x, a.z);
  const to = cellAtPoint(grid, b.x, b.z);
  if (!from || !to) return true;
  const cells = lineCellsOf(from, to);
  for (let k = 1; k < cells.length - 1; k += 1) {
    const c = cells[k];
    if (solid[c.j * grid.w + c.i]) return false;
  }
  return true;
}

/* Путь до клетки под курсором — тем же правилом, что ходит ядро: восемь
   соседей, диагональ √2, стены и чужие клетки непроходимы, цена шага —
   rules.apPerMeter. Дейкстра (он же A* с нулевой эвристикой), потому что
   нужен сам путь, а ядро отдаёт только цену (moveCost). null — пути нет.
   ctx: { grid, isCellOccupied, perMeter }. */
export function battlePathCells(unit, target, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const grid = world.grid;
  if (!grid || !unit || !target) return null;
  if (!Number.isInteger(target.i) || !Number.isInteger(target.j)) return null;
  const w = grid.w, h = grid.h;
  if (target.i < 0 || target.j < 0 || target.i >= w || target.j >= h) return null;
  const occupied = typeof world.isCellOccupied === 'function' ? world.isCellOccupied : null;
  const start = cellAtPoint(grid, unit.x, unit.z);
  if (!start) return null;
  const goal = target.j * w + target.i;
  if (grid.blocked[goal]) return null;
  if (occupied && occupied(target.i, target.j, unit.id)) return null;
  const startIndex = start.j * w + start.i;
  const total = w * h;
  const cost = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(total).fill(-1);
  const hf = [], hv = [];
  cost[startIndex] = 0;
  heapPush(hf, hv, 0, startIndex);
  const perMeter = num(world.perMeter, 1);
  while (hf.length) {
    const f = heapPop(hf, hv);
    const v = f.v;
    if (f.f > cost[v]) continue;
    if (v === goal) break;
    const ci = v % w, cj = Math.floor(v / w);
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const nb = j * w + i;
      if (grid.blocked[nb]) continue;
      /* диагональ не срезает угол: как в nav.js findPath, которым ходит ядро */
      if (di !== 0 && dj !== 0 && (grid.blocked[cj * w + i] || grid.blocked[j * w + ci])) continue;
      if (nb !== goal && occupied && occupied(i, j, unit.id)) continue;
      const step = grid.cell * perMeter * (di !== 0 && dj !== 0 ? SQRT2 : 1);
      const next = cost[v] + step;
      if (next >= cost[nb]) continue;
      cost[nb] = next;
      prev[nb] = v;
      heapPush(hf, hv, next, nb);
    }
  }
  if (!(cost[goal] < Number.POSITIVE_INFINITY)) return null;
  const cells = [];
  for (let cur = goal; cur !== -1; cur = prev[cur]) {
    cells.push({ i: cur % w, j: Math.floor(cur / w) });
    if (cells.length > total) return null;
  }
  cells.reverse();
  return cells;
}

/* Точки сектора: origin, затем веер по углам. Каждый луч идёт до первой
   стены (wallBlocked) или до радиуса: полигон повторяет видимую зону.
   Возвращает [] без сетки/направления/радиуса. */
export function sectorPolygon(grid, origin, facing, radius, arcDegrees, steps = 24) {
  if (!grid || !origin || !Number.isFinite(facing) || !(radius > 0)) return [];
  const half = num(arcDegrees, 90) * Math.PI / 360;
  const count = Math.max(2, Math.floor(num(steps, 24)));
  const points = [{ x: origin.x, z: origin.z }];
  for (let s = 0; s <= count; s += 1) {
    const angle = facing - half + (2 * half * s) / count;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    let best = 0;
    for (let d = grid.cell * 0.5; d <= radius + 1e-9; d += grid.cell * 0.5) {
      const x = origin.x + dx * d, z = origin.z + dz * d;
      const i = Math.floor((x - grid.x0) / grid.cell);
      const j = Math.floor((z - grid.z0) / grid.cell);
      if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) break;
      const index = j * grid.w + i;
      const wall = grid.wallBlocked ? grid.wallBlocked[index] : grid.blocked[index];
      if (wall) break;
      best = d;
    }
    points.push({ x: origin.x + dx * best, z: origin.z + dz * best });
  }
  return points;
}

/* ── данные боя: оружие, способности, слоты ─────────────────────────────── */

export function abilityDefOf(id, unit, combatData) {
  const data = combatData && typeof combatData === 'object' ? combatData : {};
  const heroes = data.abilities && typeof data.abilities === 'object' ? data.abilities : {};
  const enemies = data.enemyAbilities && typeof data.enemyAbilities === 'object' ? data.enemyAbilities : {};
  const found = unit && unit.kind === 'hero' ? (heroes[id] || enemies[id]) : (enemies[id] || heroes[id]);
  const resolved=found?.drone?droneAbility(id,unit,found):(found && typeof found === 'object' ? resolveClassAbility(found,unit,combatData) : null);
  return comboAbilityCost(resolved,unit,combatData);
}

/* Оружие в руках: слот атаки на каждую руку, но двуручное (заняло обе руки —
   один и тот же ключ) даёт один слот. Порядок — правая, левая. */
export function battleWeaponsOf(unit, combatData) {
  const out = [];
  const data = combatData && combatData.weapons && typeof combatData.weapons === 'object' ? combatData.weapons : {};
  const hands = unit && unit.weapons ? unit.weapons : {};
  const seen = [];
  for (const hand of unit?.weaponMode==='reserve'?['handR']:['handR', 'handL']) {
    const key = hands[hand];
    if (typeof key !== 'string' || !key) continue;
    if (seen.indexOf(key) >= 0) continue;
    const def = data[key];
    if (!def || typeof def !== 'object') continue;
    seen.push(key);
    const reach=num(def.range)+effectValue(unit,'weapon_range')+(!unit?.movedThisTurn?effectValue(unit,'weapon_range_stationary'):0);
    out.push({ hand, key, def:{...def,range:reach} });
  }
  return out;
}

/* Выбранное оружие атаки: рука из выбора слота, по умолчанию правая */
export function selectedAttackHand(selection) {
  if (!selection || selection.kind !== 'attack') return null;
  return selection.hand || 'handR';
}

/* Выбор действия для прогноза: способность из слота, иначе рука выбранной
   атаки. Одно правило на наведение на поле и на карточку очереди ходов. */
export function battleForecastOptions(selection) {
  if (!selection) return undefined;
  if (selection.kind === 'ability') return { ability: selection.id };
  const hand = selectedAttackHand(selection);
  return hand ? { weaponSlot: hand } : undefined;
}

/* Дальность действия в метрах — для строки прогноза «вне дальности»: ядро
   отдаёт cover и dc, а расстоянию с дальностью учит данные (combat.json →
   weapons.*.range, abilities.*.range). */
export function battleReachOf(unit, options, combatData) {
  const opts = options && typeof options === 'object' ? options : {};
  const hand = typeof opts.weaponSlot === 'string' ? opts.weaponSlot : 'handR';
  const arms = battleWeaponsOf(unit, combatData);
  const arm = arms.find(function (a) { return a.hand === hand; }) || arms[0];
  let reach = arm ? num(arm.def.range, 0) : 0;
  if (typeof opts.ability === 'string' && opts.ability) {
    const def = abilityDefOf(opts.ability, unit, combatData);
    const abilityReach = uiAbilityRange(unit,def);
    if (def?.effect?.activeWeaponRange) return num((arms.find(a=>a.hand==='handR')||arms[0])?.def?.range,0);
    if (def?.effect?.weaponRange) return reach;
    if (isWeaponAbility(def)) return abilityReach;
    if (abilityReach > reach) reach = abilityReach;
  }
  return reach;
}

/* Цена действия в ОД — для строки «не хватает ОД»: атака стоит rules.attackAp,
   способность — свой ap из combat.json. */
function uiAbilityRange(unit,def){
  const e=def?.effect||{};
  return num(def?.range)+(typeof e.requiresItem==='string'&&e.requiresItem.startsWith('grenade_')?effectValue(unit,'grenade_throw_range'):0)+(e.heal!=null||e.healAllies?effectValue(unit,'healing_ability_range'):0);
}
function uiMedkitCost(unit,base,id){
  const e=id==='medkit'?effectOf(unit,'medkit_ap_cost'):null;
  return e&&base>0?Math.max(num(e.min,1),base+num(e.value)):base;
}
function uiAttackCost(unit,base,melee,targetId=null){
  const cost=talentAttackCost(unit,base),e=effectOf(unit,'repeated_melee_attack_ap_reduction');
  return e&&melee&&((targetId&&(unit?.gearRuntime?.meleeHitTargets||[]).includes(targetId))||(!targetId&&(unit?.gearRuntime?.meleeHitTargets||[]).length))&&cost>0?Math.max(num(e.min,1),cost-num(e.value)):cost;
}
export function battleActionCost(unit, options, combatData) {
  const opts = options && typeof options === 'object' ? options : {};
  const rules = combatData && combatData.rules && typeof combatData.rules === 'object' ? combatData.rules : {};
  if (typeof opts.ability === 'string' && opts.ability) {
    const def = abilityDefOf(opts.ability, unit, combatData);
    const weapon=battleWeaponsOf(unit,combatData)[0]?.def;
    return isWeaponAbility(def)?uiAttackCost(unit,num(def?.ap),isMeleeAttack(weapon,def,num(rules.gridCellM,1)),opts.targetId):uiMedkitCost(unit,num(def?.ap),def?.effect?.requiresItem);
  }
  return uiAttackCost(unit,num(rules.attackAp,0),isMeleeAttack(battleWeaponsOf(unit,combatData)[0]?.def,null,num(rules.gridCellM,1)),opts.targetId);
}

/* Рывок с выбором клетки: у способности effect.pickCell и effect.move — её
   цель не юнит, а клетка на сетке, по клику она сразу не срабатывает */
export function isCellAbility(id, unit, combatData) {
  const def = abilityDefOf(id, unit, combatData);
  const effect = def && def.effect && typeof def.effect === 'object' ? def.effect : null;
  if (!effect || effect.pickCell !== true) return false;
  /* голограмма и переносное укрытие тоже ставятся в клетку, но героя не двигают */
  if (effect.decoy || effect.portableCover) return true;
  /* граната: бросок на пустую клетку - область, дым или опасная зона */
  if (effect.area || effect.smoke || effect.hazard) return true;
  return Number.isFinite(effect.move) && effect.move > 0;
}

/* Павший союзник вплотную — цель подъёма. Расстояние то же, что проверяет
   ядро (core.js: revive — cellDistance ≤ rules.gridCellM): юниты стоят в
   центрах клеток, поэтому сосед по стороне отстоит ровно на gridCellM. */
export function battleReviveTargetOf(unit, units, gridCellM) {
  if (!unit || !Array.isArray(units)) return null;
  const cell = num(gridCellM, 1) || 1;
  let best = null;
  for (const other of units) {
    if (!other || other.id === unit.id) continue;
    if (other.side !== unit.side || !other.downed || other.dead) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (gap > cell + REACH_EPS) continue;
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* Восемь слотов панели: атака (по слоту на руку с оружием — с именем оружия и
   его дальностью), дальше способности класса этого героя, последним — подъём
   павшего союзника вплотную. Пустые слоты экран дорисует сам.
   ctx: { selection, combatData, abilities, units, gridCellM, nameOf }. */
export function battleSlotsOf(unit, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const combatData = world.combatData || {};
  const rules = combatData.rules && typeof combatData.rules === 'object' ? combatData.rules : {};
  const selection = world.selection || null;
  const nameOf = typeof world.nameOf === 'function' ? world.nameOf : (u) => ((u && (u.name || u.id)) || '');
  const out = [];
  const attackAp = battleActionCost(unit,null,combatData);
  const attackHand = selectedAttackHand(selection);
  const arms = battleWeaponsOf(unit, combatData);
  const cellM = num(rules.gridCellM, 1);
  /* лучшая дальность стрелкового оружия: ближнее для aim/overwatch не в счёт */
  const shotReach = arms.reduce((max, arm) =>
    isMeleeAttack(arm.def, null, cellM) ? max : Math.max(max, num(arm.def.range, 0)), 0);
  if (!arms.length) {
    out.push({
      kind: 'attack',
      id: 'attack',
      hand: 'handR',
      label: 'combat.attack',
      hint: 'combat.attack_hint',
      ap: attackAp,
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      noWeapon: true,
      range: 0,
      cooldownMax: 0,
      selected: false
    });
  }
  for (const arm of arms) {
    out.push({
      kind: 'attack',
      id: 'attack',
      hand: arm.hand,
      weapon: arm.key,
      /* подпись несёт, чем бьём и насколько далеко: «Атака · КФ-стинг (1 м)» */
      label: 'combat.attack_weapon',
      vars: { name: arm.def.name, n: num(arm.def.range, 0) },
      hint: 'combat.attack_hint',
      ap: attackAp,
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      noWeapon: false,
      range: num(arm.def.range, 0),
      cooldownMax: 0,
      selected: attackHand === arm.hand
    });
  }
  if(unit?.weaponMode==='reserve'&&unit.weapons?.handL&&unit.weapons.handL!==unit.weapons.handR){
    const reserve=combatData.weapons?.[unit.weapons.handL];if(reserve)out.push({kind:'swap',id:'swap_weapon',label:'combat.swap_weapon',vars:{weapon:reserve.name},hint:'combat.swap_weapon_hint',ap:world.inBattle===false?0:effectOf(unit,'first_weapon_switch_ap_cost')&&!unit?.gearRuntime?.firstSwitchUsed?effectValue(unit,'first_weapon_switch_ap_cost'):num(rules.reserveSwapAp,1),cooldown:0,selected:false});
  }
  const ids = Array.isArray(unit && unit.abilities)
    ? unit.abilities
    : (Array.isArray(world.abilities) ? world.abilities : []);
  for (const id of ids) {
    const def = abilityDefOf(id, unit, combatData);
    if (!def) continue;
    /* способности, зависящие от оружия, без стрелкового оружия не показываются */
    const weaponRange = !!(def.effect && def.effect.weaponRange);
    const activeRange = def.effect?.activeWeaponRange ? num((arms.find(a=>a.hand==='handR')||arms[0])?.def?.range,0) : null;
    if(activeRange!==null&&activeRange<=0)continue;
    if (weaponRange && !(shotReach > 0)) continue;
    /* расходник кончился - слот исчезает (гранаты, аптечка) */
    const needItem = def.effect && def.effect.requiresItem;
    if (needItem && !(num(unit && unit.items && unit.items[needItem]) > 0)) continue;
    out.push({
      kind: 'ability',
      id,
      label: def.name,
      hint: def.desc,
      ap: battleActionCost(unit,{ability:id},combatData),
      cooldown: Math.max(0, Math.round(Number(unit.cooldowns && unit.cooldowns[id]) || 0)),
      usedOnce: Array.isArray(unit.usedOnce) && unit.usedOnce.indexOf(id) >= 0,
      oncePerBattle: def.oncePerBattle === true,
      requiresStill: !!(def.effect && def.effect.requiresStill),
      target: typeof def.target === 'string' ? def.target : 'self',
      cooldownMax: num(def.cooldown),
      range: activeRange!==null ? activeRange : weaponRange ? shotReach : uiAbilityRange(unit,def),
      /* рывок целится в клетку: ждёт клика по сетке, а не цели-юниту */
      picksCell: isCellAbility(id, unit, combatData),
      selected: !!selection && selection.kind === 'ability' && selection.id === id
    });
  }
  /* подъём павшего: не способность класса, а действие у лежащего рядом
     союзника. Цену AP, долю HP и дальность считает ядро (rules.reviveAp,
     reviveHpPercent, gridCellM), движок только выставляет слот и аптечку */
  const fallen = battleReviveTargetOf(unit,world.units,classReviveReach(unit,combatData,rules.gridCellM)+effectValue(unit,'healing_ability_range'));
  if (fallen) {
    out.push({
      kind: 'revive',
      id: 'revive',
      target: fallen.id,
      label: 'combat.revive',
      vars: { name: nameOf(fallen) },
      hint: 'combat.revive_hint',
      ap: uiMedkitCost(unit,num(rules.reviveAp,0),'medkit'),
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      needsMedkit: true,
      selected: false
    });
  }
  /* вентиляция: стоит на решётке - можно спрятаться и выйти на парной клетке
     в свой следующий ход (ядро: useVent, правила ventAp) */
  const ventPoints = Array.isArray(world.ventPoints) ? world.ventPoints : [];
  const onVent = !!unit && ventPoints.some((p) => p
    && Math.hypot(Number(p.x) - unit.x, Number(p.z) - unit.z) <= cellM / 2 + 1e-6);
  if (onVent) {
    out.push({
      kind: 'vent',
      id: 'vent',
      label: 'combat.vent',
      hint: 'combat.vent_hint',
      ap: num(rules.ventAp, 1),
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      selected: false
    });
  }
  return out;
}

/* ── очередь хода ───────────────────────────────────────────────────────── */

/* Состояние юнита в очереди — ключ словаря («лежит без сознания» / «мёртв»).
   В строю — null: строка состояния не показывается. */
export function battleQueueStateOf(unit) {
  if (!unit) return null;
  if (unit.dead) return 'combat.state_dead';
  if(isCivilian(unit))return 'combat.state_civilian';
  return unit.downed ? 'combat.state_downed' : null;
}

/* От кого смотрим укрытие и фланг юнита очереди. Враг — от текущего героя
   (его выбранное действие), в ход врага — от первого живого героя. Свой —
   от текущего врага, а в ход героя — от ближайшего живого врага. */
export function battleQueueObserverOf(unit, battle) {
  if (!battle || !unit) return null;
  const cur = battle.current();
  const hostile = (u) => isFoe(u,unit) && !u.dead;
  /* наблюдатель только тот, кого реально видно: враг за стеной не должен
     дёргать позу укрытия */
  const seen = (u) => hostile(u) && (typeof battle.hasLineOfSight !== 'function'
    || battle.hasLineOfSight(unit.x, unit.z, u.x, u.z));
  if (unit.side !== 'party') {
    if (hostile(cur) && cur.kind === 'hero' && seen(cur)) return cur;
    return battle.units.find((u) => seen(u) && u.kind === 'hero') || null;
  }
  if (hostile(cur) && seen(cur)) return cur;
  let best = null;
  let bestGap = Infinity;
  for (const u of battle.units) {
    if (!seen(u)) continue;
    const gap = Math.hypot(u.x - unit.x, u.z - unit.z);
    if (gap < bestGap) { bestGap = gap; best = u; }
  }
  return best;
}

/* Прогноз по юниту очереди: тем же выбором действия, что наведение на поле,
   если смотрит текущий герой; иначе оружие по умолчанию. null — считать
   нечем (нет наблюдателя или оружия). */
export function battleQueueForecastOf(unit, battle, selection) {
  const observer = battleQueueObserverOf(unit, battle);
  if (!observer) return null;
  const cur = battle.current();
  const options = cur && cur.kind === 'hero' && observer.id === cur.id
    ? battleForecastOptions(selection) : undefined;
  const forecast = battle.forecast(observer.id, unit.id, options);
  if (!forecast || forecast.ok !== true) return null;
  return { observer, options, forecast };
}

/* Краткая инфа юнита очереди: имя, HP, состояние, укрытие/фланг. Укрытия
   нет данных — полей cover/flanked нет («только применимое»). seen — уже
   посчитанный прогноз (undefined — посчитать здесь).
   ctx: { nameOf, battle, selection }. */
export function battleQueueBrief(unit, seen, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const nameOf = typeof world.nameOf === 'function' ? world.nameOf : (u) => ((u && (u.name || u.id)) || '');
  const brief = {
    id: unit.id,
    type: unit.type,
    name: nameOf(unit),
    side: unit.side,
    hp: unit.hp,
    maxHp: unit.maxHp,
    downed: !!unit.downed,
    dead: !!unit.dead,
    state: battleQueueStateOf(unit),
    /* поза боя: укрытие/присед/стойка/бег — видно в карточке очереди */
    pose: unit.battlePose || null,
    /* В карточке остаётся снимок хода, даже если ядро уже сняло эффект. */
    statuses: (Array.isArray(unit.statuses) ? unit.statuses : [])
      .filter(status => status && status.id && status.turns > 0)
      .map(({ id, turns }) => ({ id, turns })),
    /* расширенная карточка (ПКМ по очереди): ОД, инициатива, способности */
    ap: unit.ap,
    apMax: unit.apMax,
    initiative: unit.initiative,
    abilities: Array.isArray(unit.abilities) ? unit.abilities.slice() : []
  };
  const data = seen === undefined && world.battle
    ? battleQueueForecastOf(unit, world.battle, world.selection)
    : seen;
  if (data) {
    brief.cover = data.forecast.cover;
    brief.flanked = !!data.forecast.flanked;
    if (data.observer) brief.observerName = nameOf(data.observer);
  }
  /* клетка помечена как укрытие самой сеткой: видно, совпадает ли она с
     направленным укрытием от наблюдателя */
  const grid = world.battle && world.battle.grid;
  const cell = grid ? cellAtPoint(grid, unit.x, unit.z) : null;
  if (grid && cell && grid.coverCells) {
    brief.cellCover = !!grid.coverCells[cell.j * grid.w + cell.i];
  }
  return brief;
}

export function battleQueueView(battle, ctx) {
  if (!battle) return [];
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const cur = battle.current();
  const curId = cur ? cur.id : null;
  const out = [];
  for (const id of battle.queue) {
    const unit = battle.unit(id);
    /* мертвец в очереди хода только мешает: его карточка ничего не открывает */
    if (!unit || unit.dead || unit.escaped || unit.observed===false) continue;
    const brief = battleQueueBrief(unit, undefined, Object.assign({}, world, { battle }));
    out.push(Object.assign(brief, {
      current: id === curId,
      initial: (brief.name || id).trim().charAt(0).toUpperCase()
    }));
  }
  return out;
}

/* Расстояние между центрами клеток двух юнитов — та же метрика, что в ядре
   (core.js: cellDistance). Позиции и так в центрах, но восстановленный старый
   снапшот мог прийти с любыми координатами, а прогноз обязан совпадать с
   проверкой дальности в атаке. */
export function battleCellGap(a, b, grid) {
  if (!grid || !a || !b) return 0;
  const ca = cellAtPoint(grid, a.x, a.z);
  const cb = cellAtPoint(grid, b.x, b.z);
  if (!ca || !cb) return Math.hypot(b.x - a.x, b.z - a.z);
  const pa = cellCentreOf(grid, ca.i, ca.j);
  const pb = cellCentreOf(grid, cb.i, cb.j);
  return Math.hypot(pb.x - pa.x, pb.z - pa.z);
}

/* ── укрытие, фланг и геометрия тактик ──────────────────────────────────── */

/* Сила укрытия клетки от героя — то же правило ядра coverOf: защищает только
   объект укрытия в непосредственно прилегающей к клетке клетке луча к
   атакующему. Он даёт full (или half для halfCover); боковые, дальние
   препятствия и стены (они отдельно режут LOS) укрытия не дают. */
export function coverAtCellFor(grid, cell, hero) {
  return directionalCoverOf(grid,cell,hero&&cellAtPoint(grid,hero.x,hero.z)).cover;
}

/* Directional potential shields: only real cover cells, never a side wall.
   The bright marker uses exactly the same blocker as the combat forecast. */
export function coverDirectionsOf(grid,cell) {
  if(!grid||!cell)return [];
  const list=[],holder=grid.coverBlocked||grid.blocked;
  for(const [di,dj] of BATTLE_NEIGHBOURS){
    const i=cell.i+di,j=cell.j+dj;
    if(i<0||j<0||i>=grid.w||j>=grid.h)continue;
    const idx=j*grid.w+i;
    if(!holder?.[idx]||grid.wallBlocked?.[idx])continue;
    list.push({i:cell.i,j:cell.j,di,dj,cover:grid.halfCover?.[idx]?'half':'full',blocker:{i,j}});
  }
  return list;
}
export function activeCoverMarker(grid,cell,attacker){
  if(!grid||!cell||!attacker)return null;
  const from=cellAtPoint(grid,attacker.x,attacker.z);
  const {cover,blocker}=directionalCoverOf(grid,cell,from);
  return blocker?{...cell,di:blocker.i-cell.i,dj:blocker.j-cell.j,cover,blocker}:null;
}

/* One focused cell, no map-wide shield markers. Only known, living
   opponents with line of sight can contribute a directional cue.
   A mixed direction is conservatively marked open: cover cannot be
   promised when another known enemy from that side has an exposed shot. */
export function focusedCoverCueOf(battle,current,hoverCell,moveCells=[]) {
  const grid=battle?.grid;
  if(!grid||!current||current.dead||current.downed||typeof battle.hasLineOfSight!=='function')return null;
  const valid=c=>c&&c.i>=0&&c.j>=0&&c.i<grid.w&&c.j<grid.h&&!grid.blocked[c.j*grid.w+c.i];
  const same=(a,b)=>!!a&&!!b&&a.i===b.i&&a.j===b.j;
  const known=(battle.units||[]).filter(u=>u&&!u.dead&&!u.downed&&!u.escaped&&
    (u.side===current.side||(u.observed!==false&&typeof battle.visibleToParty==='function'&&battle.visibleToParty(u))));
  const own=cellAtPoint(grid,current.x,current.z);
  const focus=hoverCell||own;
  if(!valid(focus))return null;
  const occupant=known.find(u=>same(cellAtPoint(grid,u.x,u.z),focus));
  // A hovered empty cell must actually be a legal reachable destination.
  // An unobserved occupant is deliberately indistinguishable from empty.
  if(hoverCell&&!occupant&&!same(focus,own)&&!moveCells.some(c=>same(c,focus)))return null;
  const point=cellCentreOf(grid,focus.i,focus.j);
  const attackers=occupant&&isFoe(occupant,current)?[current]:known.filter(u=>isFoe(u,current));
  const byDirection=new Map(),kinds=new Set();
  for(const attacker of attackers){
    if(!battle.hasLineOfSight(attacker.x,attacker.z,point.x,point.z))continue;
    const source=cellAtPoint(grid,attacker.x,attacker.z);if(!source)continue;
    const di=source.i-focus.i,dj=source.j-focus.j;
    if(!di&&!dj)continue;
    const marker=activeCoverMarker(grid,focus,attacker);
    // Same major-axis rule as directional cover, even for exposed short range.
    const ax=Math.abs(di),az=Math.abs(dj);
    const cue=marker||{i:focus.i,j:focus.j,di:ax>=az?Math.sign(di):0,dj:az>=ax?Math.sign(dj):0,cover:'none'};
    const key=cue.di+','+cue.dj;
    kinds.add(cue.cover);
    const old=byDirection.get(key),severity={none:0,half:1,full:2};
    if(!old||severity[cue.cover]<severity[old.cover])byDirection.set(key,cue);
  }
  if(!byDirection.size)return null;
  const markers=[...byDirection.values()].sort((a,b)=>a.di-b.di||a.dj-b.dj);
  const summary=kinds.size>1?'mixed':kinds.has('none')?'exposed':kinds.has('full')?'full':'half';
  return {cell:{i:focus.i,j:focus.j},markers,summary};
}

/* Цель фланга: противник, которого в прошлом действии бил союзник, — из
   таких ближайший к юниту; союзник никого не бил — ближайший живой
   противник. Сторона важна: взломанный юнит воюет за взломщика. */
export function flankTargetFor(unit, units, enemyTargets) {
  let best = null;
  for (const ally of units || []) {
    if (!ally || ally.side !== unit.side || ally.dead || ally.id === unit.id) continue;
    const id = enemyTargets && typeof enemyTargets.get === 'function' ? enemyTargets.get(ally.id) : null;
    if (typeof id !== 'string' || !id) continue;
    const foe = (units || []).find((u) => u && u.id === id);
    if (!foe || foe.side === unit.side || foe.dead || foe.downed) continue;
    const gap = Math.hypot(foe.x - unit.x, foe.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: foe };
  }
  if (best) return best.unit;
  let near = null;
  let nearGap = Infinity;
  for (const other of units || []) {
    if (!other || other.dead || other.downed || other.side === unit.side) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (gap < nearGap) { nearGap = gap; near = other; }
  }
  return near;
}

/* Ось фланга: от цели в сторону союзника, который заходит на неё. Сначала
   союзник, чья последняя цель — этот же герой (его атака), иначе просто
   ближайший к цели живой союзник. Союзников нет — null: обходить некого,
   flank ведёт себя как approachTarget. */
export function flankReferencePoint(unit, target, units, enemyTargets) {
  if (!unit || !target) return null;
  let attacking = null, attackingGap = Infinity;
  let nearest = null, nearestGap = Infinity;
  for (const ally of units || []) {
    if (!ally || ally.side !== unit.side || ally.dead || ally.id === unit.id) continue;
    const gap = Math.hypot(ally.x - target.x, ally.z - target.z);
    if (enemyTargets && enemyTargets.get(ally.id) === target.id && gap < attackingGap) { attackingGap = gap; attacking = ally; }
    if (gap < nearestGap) { nearestGap = gap; nearest = ally; }
  }
  const ref = attacking || nearest;
  return ref ? { x: ref.x, z: ref.z } : null;
}

/* Направление «цель → союзник», единичный вектор. null — союзника нет или
   он в клетке цели (вырожденная ось). */
export function flankAxis(unit, target, units, enemyTargets) {
  const ref = flankReferencePoint(unit, target, units, enemyTargets);
  if (!ref) return null;
  const ax = ref.x - target.x, az = ref.z - target.z;
  const len = Math.hypot(ax, az);
  if (!(len > 1e-6)) return null;
  return { x: ax / len, z: az / len };
}

/* Стоит ли враг на фланговой стороне цели: по противоположную сторону от
   оси союзника (союзник — цель — враг на одной прямой, враг за целью).
   ctx: { units, enemyTargets, grid }. */
export function enemyOnFlankSide(unit, target, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const axis = flankAxis(unit, target, world.units, world.enemyTargets);
  const grid = world.grid;
  if (!axis || !grid) return false;
  const cell = cellAtPoint(grid, unit.x, unit.z);
  if (!cell) return false;
  const centre = cellCentreOf(grid, cell.i, cell.j);
  return (centre.x - target.x) * axis.x + (centre.z - target.z) * axis.z < -1e-9;
}

/* Клетки фланга: свободные клетки с противоположной стороны цели (ось
   союзника) в дальности природного оружия — оттуда враг достанет цель.
   Ближайшие к врагу первыми. ctx: { units, enemyTargets, grid, isCellOccupied }. */
export function flankCells(unit, target, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const grid = world.grid;
  const axis = flankAxis(unit, target, world.units, world.enemyTargets);
  if (!grid || !axis) return [];
  const here = cellAtPoint(grid, unit.x, unit.z);
  const reach = enemyReachOf(unit, grid.cell);
  const cells = [];
  for (let j = 0; j < grid.h; j += 1) {
    for (let i = 0; i < grid.w; i += 1) {
      if (here && here.i === i && here.j === j) continue;
      if (!enemyCellFree(grid, unit, i, j, world.isCellOccupied)) continue;
      const centre = cellCentreOf(grid, i, j);
      if (Math.hypot(centre.x - target.x, centre.z - target.z) > reach + 1e-9) continue;
      if ((centre.x - target.x) * axis.x + (centre.z - target.z) * axis.z >= -1e-9) continue;
      cells.push({ i, j, centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) });
    }
  }
  cells.sort(function (a, b) { return a.gap - b.gap; });
  return cells;
}

/* Клетки в 1 м от цели (rush): сперва соседние по стороне (ровно клетка
   сетки), диагональ — только если по стороне свободной нет; ближайшие к
   врагу первыми. Юниты стоят в центрах клеток — расстояние центров и есть
   метры. ctx: { grid, isCellOccupied }. */
export function rushCells(unit, target, ctx) {
  const world = ctx && typeof ctx === 'object' ? ctx : {};
  const grid = world.grid;
  if (!grid) return [];
  const start = cellAtPoint(grid, target.x, target.z);
  if (!start) return [];
  const ortho = [], diag = [];
  for (const [di, dj] of BATTLE_NEIGHBOURS) {
    const i = start.i + di, j = start.j + dj;
    if (!enemyCellFree(grid, unit, i, j, world.isCellOccupied)) continue;
    const centre = cellCentreOf(grid, i, j);
    const item = { i, j, centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) };
    if (di === 0 || dj === 0) ortho.push(item); else diag.push(item);
  }
  ortho.sort(function (a, b) { return a.gap - b.gap; });
  diag.sort(function (a, b) { return a.gap - b.gap; });
  return ortho.concat(diag);
}

/* Враг в 1 м от цели: расстояние центров клеток не больше клетки сетки. */
export function enemyInContact(unit, target, cellM) {
  const cell = num(cellM, 0);
  if (!(cell > 0)) return false;
  return Math.hypot(target.x - unit.x, target.z - unit.z) <= cell + 1e-9;
}

/* Дальность природного оружия врага (метры) — как в ядре: не меньше клетки. */
export function enemyReachOf(unit, cellM) {
  const cell = num(cellM, 0);
  return Math.max(cell, num(unit && unit.natural && unit.natural.range, cell));
}

/* Свободна ли клетка для врага: не стена и не занята другим юнитом. */
export function enemyCellFree(grid, unit, i, j, isOccupied) {
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  if (grid.blocked[j * grid.w + i]) return false;
  if (typeof isOccupied === 'function' && isOccupied(i, j, unit.id)) return false;
  return true;
}

/* Достижимые на остаток ОД клетки — множество индексов: reachableCells даёт
   сетку хода (стены и чужие клетки непроходимы, цена — rules.apPerMeter). */
export function enemyReachableSet(unit, grid, isOccupied, apPerMeter) {
  const out = new Set();
  if (!grid || !unit) return out;
  const ap = Number.isFinite(unit.ap) ? unit.ap : 0;
  const occupied = (i, j) => (typeof isOccupied === 'function' ? isOccupied(i, j, unit.id) : false);
  for (const c of reachableCells(grid, unit, ap, occupied, apPerMeter)) out.add(c.j * grid.w + c.i);
  return out;
}

/* ── выбор цели ─────────────────────────────────────────────────────────── */

/* Ближайший живой герой боя: к нему враг разворачивается, когда стоит, и
   относительно него же меряется укрытие его клетки. */
export function nearestLivingHeroOf(battle, unit) {
  if (!battle || !unit) return null;
  let best = null, bestD = Infinity;
  for (const other of battle.units) {
    if (!other || other.kind !== 'hero' || other.dead) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) { bestD = d; best = other; }
  }
  return best;
}

/* Ближайший живой враг боя: к нему герой (и спутник) разворачивается, когда
   стоит, — зеркало nearestLivingHeroOf для врагов. */
export function nearestLivingEnemyOf(battle, unit) {
  if (!battle || !unit) return null;
  let best = null, bestD = Infinity;
  for (const other of battle.units) {
    if (!other || other.kind !== 'enemy' || other.dead) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) { bestD = d; best = other; }
  }
  return best;
}

/* Ближайший живой герой — цель врага. Лежащий (downed) не цель: добивать его
   бессмысленно, а очередь боя всё равно доводит счётчик лежания до смерти. */
export function nearestHeroFor(battle, unit) {
  let best = null;
  for (const other of (battle && battle.units) || []) {
    if (other.kind !== 'hero' || other.dead || other.downed) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* Цель видна и в дальности природного оружия: с неё враг может ударить (ядро
   всё равно проверит само — battle.attack). */
export function enemyTargetReachable(battle, unit, target) {
  if (!battle || !unit || !target) return false;
  const grid = battle.grid;
  const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
  if (gap > enemyReachOf(unit, grid ? grid.cell : 0) + 1e-9) return false;
  return typeof battle.hasLineOfSight === 'function'
    ? battle.hasLineOfSight(unit.x, unit.z, target.x, target.z) : true;
}

/* Ближайший живой герой, до которого враг дотягивается (видим и в
   дальности). Нет такого — null. */
export function nearestReachableHero(battle, unit) {
  let best = null;
  for (const other of (battle && battle.units) || []) {
    if (!other || other.kind !== 'hero' || other.dead || other.downed) continue;
    if (!enemyTargetReachable(battle, unit, other)) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* Тип врага у юнита — unit.type, тактика — в его записи combat.json →
   enemies. Нет типа или поля — null (старое поведение). */
export function enemyTacticOf(unit, combatData) {
  if (!unit || unit.kind !== 'enemy' || typeof unit.type !== 'string' || !unit.type) return null;
  const enemies = combatData && combatData.enemies && typeof combatData.enemies === 'object' ? combatData.enemies : {};
  const def = enemies[unit.type];
  const tactic = def && typeof def.tactic === 'string' ? def.tactic : '';
  return tactic || null;
}

/* Класс цели для тактики disable: запись юнита в combat.json (unit.targetClass,
   иначе enemies.<type>.targetClass — юнит с type). У героев поля нет — null. */
export function enemyTargetClassOf(unit, combatData) {
  if (!unit) return null;
  if (typeof unit.targetClass === 'string' && unit.targetClass) return unit.targetClass;
  const enemies = combatData && combatData.enemies && typeof combatData.enemies === 'object' ? combatData.enemies : {};
  const def = typeof unit.type === 'string' && unit.type ? enemies[unit.type] : null;
  const cls = def && typeof def.targetClass === 'string' ? def.targetClass : '';
  return cls || null;
}

/* Ближний бой: оружие с band «melee», способность с дальностью в одну клетку
   или природное оружие врага короче клетки. Числа — из данных боя. */
export function battleShotIsMelee(unit, weaponId, abilityId, combatData, cellM) {
  const weapons = combatData && combatData.weapons && typeof combatData.weapons === 'object' ? combatData.weapons : {};
  const weapon = weaponId && weapons[weaponId] ? weapons[weaponId] : null;
  const def = abilityId ? abilityDefOf(abilityId, unit, combatData) : null;
  return isMeleeAttack(weapon || unit?.natural, def, num(cellM, 0));
}

/* ── кости и бросок ────────────────────────────────────────────────────── */

const PEACE_DICE_RE = /^(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?$/i;

/* Кости вне боя: «2d6+2» → сумма. rng подменяется в тестах. */
export function peaceRoll(spec, rng = Math.random) {
  const m = typeof spec === 'string' ? PEACE_DICE_RE.exec(spec.trim()) : null;
  if (!m) return 0;
  const count = m[1] ? parseInt(m[1], 10) : 1;
  const sides = parseInt(m[2], 10);
  const bonus = m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0;
  let sum = bonus;
  for (let i = 0; i < count; i += 1) sum += 1 + Math.floor(rng() * sides);
  return sum;
}

export function peaceD20(rng = Math.random) {
  return 1 + Math.floor(rng() * 20);
}

/* Исход броска d20: сумма, крит и провисание. Натуральный крит-номер попадает
   всегда, натуральное провисание промахивается при любых бонусах. */
export function attackRollOf({ roll, mod, dc, critRoll = 20, fumbleRoll = 1 }) {
  const total = roll + mod;
  const fumble = roll === fumbleRoll;
  const hit = !fumble && (roll === 20 || total >= dc);
  const crit = hit && (roll === 20 || roll >= critRoll);
  return { total, crit, fumble, hit };
}

/* Урон одного удара: кости + бонус − DR, не ниже minDamage; множитель
   сопротивления и крит ×critMultiplier — до округления; итог тоже не ниже
   minDamage и не отрицательный. */
export function damageRollOf({ rolled, bonus = 0, dr = 0, resist = 1, crit = false, critMultiplier = 1, minDamage = 1 }) {
  let damage = rolled + bonus - dr;
  if (damage < minDamage) damage = minDamage;
  damage *= Number.isFinite(resist) ? resist : 1;
  if (crit) damage *= critMultiplier;
  damage = Math.round(damage);
  if (damage < minDamage) damage = minDamage;
  return Math.max(0, damage);
}

/* Запись врага из combat.json по типу (вне боя та же таблица). */
export function enemyDefOfPeace(type, combatData) {
  const enemies = combatData && combatData.enemies && typeof combatData.enemies === 'object' ? combatData.enemies : {};
  const def = typeof type === 'string' && type ? enemies[type] : null;
  return def && typeof def === 'object' ? def : null;
}

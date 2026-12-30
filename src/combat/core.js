/* ══════════════════════════════════════════════════════════════════════════
   src/combat/core.js · боевое ядро: инициатива, AP, движение, атака, прогноз,
   способности, падение, трофеи, лог, снапшот.

   Модуль чистый: ни Three.js, ни DOM, ни engine.js — только числа, сетка и
   данные. Числа боя приходят из assets/data/combat.json через createBattle
   (rules, hero, weapons, armors, enemies, enemyAbilities, abilities, statuses);
   своих чисел у кода нет. Сетка — из src/world/nav.js (buildGrid/findPath):
   размер клетки rules.gridCellM. Препятствия приходят двумя списками: walls
   (стены комнаты, перегородки, закрытая дверь) и covers (ящики, мебель,
   укрытия); старый единый colliders принимается как covers. Нав-модуль не
   менялся, ядро только читает его функции.

   Броски идут через opts.rng (по умолчанию Math.random): тесты передают
   детерминированный генератор, и бой не зависит от рендера и кадра.

   Формула попадания (docs/COMBAT.md):
     d20 + attrs[attr] + weapon.acc + способность + статусы + pointBlankMod
       против hitBase + def цели + укрытие − фланг.
   Урон: кости оружия + bonus оружия + способность, минус dr брони, не ниже
   minDamage. Удар в сектор спины умножает урон на rearMultiplier отдельно
   от фланга. Крит умножает на critMultiplier. Pierce игнорирует укрытие цели.

   Строки лога (breakdown и записи log) — технические токены вида
   «d20=14 acc=+4 dc=13 hit»: без текста интерфейса и без своих чисел, подача
   и перевод — слой UI (AGENTS.md: в коде ни чисел, ни видимых строк).
   Запись лога: { round, text }.

   Геометрия — по клеткам, а не по сантиметрам: при создании боя каждый юнит
   ставится в центр своей клетки (grid.x0 + (i + 0.5) * cell), moveTo приезжает
   туда же, а дальность атаки, способности и воскрешения считается между
   центрами клеток. Поэтому «соседняя клетка» — ровно rules.gridCellM метров, и
   дальность оружия сравнивается с ней честно.

   Стена и укрытие — не одно и то же. Клетки стен (grid.wallBlocked) не
   пропускают ни взгляд, ни выстрел: hasLineOfSight идёт по клеткам прямой
   (Брезенхэм) и клетка стены отменяет удар с причиной 'no-los'. Клетки укрытий
   (grid.coverBlocked) закрывают проход, но не вид: сквозь ящик стреляют, цель
   получает штраф укрытия. Правило включается/выключается данными —
   rules.losBlocksAttack (false — стрелять сквозь стену снова можно).

   Концевые клетки прямой не проверяются: в первой стоит стрелок, в последней —
   цель, и стены в них быть не может. Проверяются только клетки между ними.
   В упор (расстояние ≤ rules.losMeleeCellsPardon клеток) видно всегда: цель
   стоит у стены, её модель её задевает, и достать через угол можно.
   Для ходьбы препятствия не разделены: blocked — объединение обоих списков.

   Укрытие даёт только препятствие, стоящее в клетке на линии выстрела:
   простое соседство со стеной или ящиком укрытием не считается.

   Сила укрытия — свойство препятствия из covers (поле cover: 'full' | 'half',
   без поля — 'full'): клетки препятствий с cover='half' помечаются в
   grid.halfCover. Такая клетка на линии выстрела вплотную к цели даёт
   полуукрытие, а не полное; полное остаётся за полным препятствием вплотную.
   Препятствие на линии дальше от цели защиты не даёт.

   Статусы: { id, turns, value }. turns убывает в конце хода владельца, поэтому
   статус с turns=1 честно живёт до конца следующего хода цели. Кулдауны
   убывают в начале хода владельца (docs/COMBAT.md). Параметры статуса —
   из combat.json → statuses[id]: hpPerTurn (bleeding/toxin: снять HP в начале
   хода владельца, не ниже нуля; ноль — обычный applyDamage, герой ложится,
   враг погибает), acc (к попаданию владельца: pinned −2, toxin −1,
   disoriented −2), accAgainst (к попаданию по владельцу: marked +2), def
   (в DC цели, вместе с def брони: exposed −2), ap (к AP на ход, итог не ниже
   нуля: stim +1, overloaded −1; stunned забирает ход целиком), targetClass
   (статус не ложится на цель чужого класса: у героя hero.targetClass, у
   врага enemies.<тип>.targetClass). stack: refresh — статус один на id:
   повторное наложение поднимает turns до максимума из текущего и нового,
   штрафы не складываются. effect.status + effect.duration способности
   накладывают статус на цель (с проверкой targetClass).

   Опорный огонь (overwatch): способность с effect.reaction='enemyMove' кладёт
   на себя статус overwatch с зарядами в value (каждый вызов +1; цена вызова —
   ap способности, 2 ОД = 1 заряд). turns = duration + 1: баф на себя обязан
   пережить tickStatuses в конце собственного хода, иначе реакция не доживёт
   до чужого хода. overwatchTrigger(moverId) зовёт движок после перемещения:
   наблюдатели противоположной стороны с зарядом, видящие mover и достающие
   его своим оружием, бьют его обычной атакой без AP и кулдаунов (resolveAttack,
   reaction=true), тратят 1 заряд, на нуле статус снимается; возвращает события
   выстрелов (hit/crit/damage/… + watcherId/targetId/charges/ended).

   Типы урона (kinetic, thermal, tech, acoustic): weapon.damageType, у
   способности effect.damageType главнее; rules.defaultDamageType — если типа
   нет. Урон = round(база × resist цели[type] × resist брони[type]), база —
   кости + бонус − dr, не ниже minDamage; крит ×critMultiplier; итог не ниже
   minDamage. resist — словари в combat.json (enemies.<тип>, armors.<id>,
   герой — member.resist), нет записи — множитель 1. forecast считает
   damageMin/Max/Avg через damageFrom, поэтому множитель уже в прогнозе.

   effect.stunClass (ЭМИ: mechanical): урон способности по области (и по
   одиночной цели) дополнительно накладывает stunned на цели этого класса;
   органика получает только урон.

   Очки действия дробные: цена хода — метры × rules.apPerMeter без округления
   до целого (минимум 0), поэтому ap юнита — число с долями. Клетка юнита
   занята, но не стена: в неё и сквозь неё нельзя (moveTo → occupied), соседние
   свободны. Рывок (effect.move + effect.pickCell) идёт по прямой до выбранной
   клетки и обрывается о стену или юнита; для врага клетку выбирает ядро —
   свободную рядом с ближайшим героем.
   ══════════════════════════════════════════════════════════════════════════ */

import {isCivilian,isFoe} from './relations.js';
import {normalizeAttributes} from './attributes.js';
import {classPassiveValue,resolveClassAbility,classReviveReach} from './class-effects.js';
import {talentEffect,talentAttackCost,consumableHealing} from '../core/talent-effects.js';
import {droneAbility,droneHas,droneUpgrade,droneCombatLoadout} from '../core/drone-system.js';
import {computeEquipment,RESIST_TYPES} from '../core/equipment.js';
import {maxHeroHp} from './hero-health.js';
import {effectOf, effectValue, gearRuntime, resetGearTurn, attachEquipment} from '../core/equipment-effects.js';
import { buildGrid, findPath } from '../world/nav.js';
import { separateInitialBattleCells } from './initial-placement.js';
import { isPeaceAreaConsumable } from '../core/peace-area-action.js';

/* ── структурные константы ──────────────────────────────────────────────── */
/* Грань атаки: формула боя — d20, это часть системы, а не настройка. Пороги
   крита и провала (rules.critRoll / rules.fumbleRoll) — уже данные. */
const ATTACK_DIE = 20;
const EPS = 1e-9;
/* Восемь соседей клетки: по ним ищется укрытие с другой стороны цели (фланг)
   и свободная клетка рядом. */
const NEIGHBOURS = [
  [-1, -1], [0, -1], [1, -1], [-1, 0],
  [1, 0], [-1, 1], [0, 1], [1, 1]
];
/* Четыре стороны клетки: маску подсветки coverCells (withCoverCells) даёт
   только клетка с общей стороной от препятствия; диагональ стороной не
   считается. */
const COVER_SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const DICE_RE = /^(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?$/i;

/* ── числа и кости ──────────────────────────────────────────────────────── */
function num(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

// Shared by runtime and UI so the one-shot support discount is displayed exactly.
export function comboAbilityCost(def,unit,combat) {
  const buff=unit?.statuses?.find(s=>s.id==='battle_ready'&&s.turns>0);
  const discount=combat?.statuses?.battle_ready?.abilityDiscount||0;
  return def&&buff&&discount>0&&Number.isFinite(def.ap)&&def.ap>1?{...def,ap:Math.max(1,def.ap-discount),comboDiscount:true}:def;
}

export function isWeaponAbility(ability) {
  return ability?.target === 'enemy' && Number.isFinite(ability.effect?.acc);
}

/* Одна классификация для броска и анимации. Удар вплотную остаётся ударом
   даже с винтовкой в руках. У природного оружия врага нет поля band. */
export function isMeleeAttack(weapon, ability, cellM) {
  if (ability && Number.isFinite(ability.range) && ability.range <= cellM + EPS) return true;
  if (weapon && typeof weapon.band === 'string') return weapon.band === 'melee';
  return !!weapon && Number.isFinite(weapon.range) && weapon.range <= cellM + EPS;
}

/* Поворот вокруг Y задаётся как в движке: 0 вдоль +Z, π/2 вдоль +X. */
function faceTowards(unit, from, to) {
  const dx = to.x - from.x, dz = to.z - from.z;
  if (Math.hypot(dx, dz) > EPS) unit.facing = Math.atan2(dx, dz);
}

/* Сектор за спиной цели не зависит от укрытий и фланга. Неизвестную позу
   старого снимка нельзя трактовать как поворот на ноль радиан. */
function fromRear(attacker, target, arcDegrees) {
  if (!Number.isFinite(target.facing) || !(arcDegrees > 0)) return false;
  const dx = target.x - attacker.x, dz = target.z - attacker.z;
  const length = Math.hypot(dx, dz);
  if (!(length > EPS)) return false;
  const dot = dx * Math.sin(target.facing) + dz * Math.cos(target.facing);
  return dot / length + EPS >= Math.cos(arcDegrees * Math.PI / 360);
}

/* Цель в переднем секторе наблюдателя: тот же расчёт, что у fromRear, но
   от взгляда наблюдателя. Без известного поворота сектор не режет. */
function inFrontSector(observer, target, arcDegrees) {
  if (!Number.isFinite(observer.facing) || !(arcDegrees > 0)) return true;
  const dx = target.x - observer.x, dz = target.z - observer.z;
  const length = Math.hypot(dx, dz);
  if (!(length > EPS)) return true;
  const dot = dx * Math.sin(observer.facing) + dz * Math.cos(observer.facing);
  return dot / length + EPS >= Math.cos(arcDegrees * Math.PI / 360);
}

/* Класс цели («organic», «mechanical») из данных: строка или null. */
function classNameOf(value) {
  return typeof value === 'string' && value ? value : null;
}

/* Сопротивления: словарь тип урона → множитель. Всё, что не число, не
   переносится; отсутствующий тип считается множителем 1 (resistMultiplier). */
function resistMapOf(source) {
  const out = {};
  if (!source || typeof source !== 'object') return out;
  for (const key of Object.keys(source)) {
    const value = Number(source[key]);
    if (Number.isFinite(value)) out[key] = value;
  }
  return out;
}

function clampInt(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  const v = Math.floor(value);
  return v < lo ? lo : (v > hi ? hi : v);
}

function dist(a, b) {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/* ОД в журнале дробные, поэтому в текст идёт один знак после запятой без
   хвоста «.0»: «ap 4.3», «ap 3». Округление только для текста — в бою ОД
   точные (movementCost не округляет до целого). */
function apText(value) {
  return String(Math.round(num(value) * 10) / 10);
}

/* Спецификация костей: «2d6+1», «d20» или готовое число. null — мусор.
   {count, sides, bonus}: у числа count/sides нулевые, bonus равен числу. */
function parseDice(spec) {
  if (Number.isFinite(spec)) return { count: 0, sides: 0, bonus: spec };
  if (typeof spec !== 'string') return null;
  const m = DICE_RE.exec(spec.trim());
  if (!m) return null;
  const sides = Number(m[2]);
  if (!(sides > 0)) return null;
  const count = m[1] === '' ? 1 : Number(m[1]);
  const bonus = m[3] ? Number(m[3].replace(/\s+/g, '')) : 0;
  return {
    count: Number.isFinite(count) && count > 0 ? count : 0,
    sides,
    bonus: Number.isFinite(bonus) ? bonus : 0
  };
}

/* Один бросок dN через rng: rng() ∈ [0,1). Значение зажато в 1..sides —
   генератор может отдать ровно 1.0, и без зажима выпало бы sides+1. */
function die(rng, sides) {
  const raw = typeof rng === 'function' ? rng() : 0;
  const r = Number.isFinite(raw) ? raw : 0;
  return clampInt(Math.floor(r * sides) + 1, 1, sides);
}

/* Сумма по спецификации: кости + бонус. null — спецификация битая. */
function rollSpec(spec, rng) {
  const dice = parseDice(spec);
  if (!dice) return null;
  let sum = dice.bonus;
  for (let i = 0; i < dice.count; i++) sum += die(rng, dice.sides);
  return sum;
}

/* Границы той же спецификации — для прогноза, без броска. */
function specBounds(spec) {
  const dice = parseDice(spec);
  if (!dice) return null;
  return { min: dice.count + dice.bonus, max: dice.count * dice.sides + dice.bonus };
}

/* ── сетка: клетка точки и отрезок по клеткам ───────────────────────────── */
function cellOf(grid, x, z) {
  return {
    i: clampInt((x - grid.x0) / grid.cell, 0, grid.w - 1),
    j: clampInt((z - grid.z0) / grid.cell, 0, grid.h - 1)
  };
}

/* Клетки отрезка Брезенхэмом, включая обе крайние: по ним проверяется, что
   стоит между целью и атакующим. */
function lineCells(grid, from, to) {
  const cells = [];
  let i = from.i, j = from.j;
  const dx = Math.abs(to.i - from.i), dy = Math.abs(to.j - from.j);
  const sx = from.i < to.i ? 1 : -1, sy = from.j < to.j ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard <= dx + dy + 1; guard++) {
    cells.push({ i, j });
    if (i === to.i && j === to.j) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; i += sx; }
    if (e2 < dx) { err += dx; j += sy; }
  }
  return cells;
}

/* ── укрытие и фланг ────────────────────────────────────────────────────── */
/* Сетка боя = сетка проходимости (nav.js: buildGrid) плюс маска coverCells:
   клетка с общей стороной от занятой (стена, перегородка, мебель) помечается
   там для подсветки (engine.js). Правило укрытия (coverOf) её не читает:
   укрытие даёт только препятствие в клетке на линии выстрела. halfCover —
   маска клеток препятствий с cover='half'; она приходит из battleGridOf. */
function withCoverCells(grid, halfCover) {
  if (!grid) return grid;
  const { w, h, blocked } = grid;
  const half = halfCover instanceof Uint8Array && halfCover.length === w * h
    ? halfCover
    : new Uint8Array(w * h);
  grid.halfCover = half;
  const coverCells = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const index = j * w + i;
      if (blocked[index]) continue;
      for (const [di, dj] of COVER_SIDES) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
        const neighbour = nj * w + ni;
        if (blocked[neighbour] || half[neighbour]) { coverCells[index] = 1; break; }
      }
    }
  }
  grid.coverCells = coverCells;
  return grid;
}

/* ── стены и укрытия: сетка боя ─────────────────────────────────────────── */
/* Сетка боя строится одной нав-функцией несколько раз по одному
   прямоугольнику: все препятствия (проходимость), только стены, только
   укрытия, только полуукрытия. Размеры от одного rect и rules.gridCellM,
   поэтому сетки совпадают по клеткам.
   blocked — объединение: по нему ходят, и это поведение прежнее, не меняется.
   wallBlocked — стены: сквозь них не видно и не летит (hasLineOfSight).
   coverBlocked — укрытия: клетку закрывают, но взгляд и выстрел проходят.
   halfCover — клетки препятствий с cover='half': дают полуукрытие, даже стоя
   вплотную к цели. */
export function battleGridOf(rect, walls, covers, cell) {
  const grid = buildGrid(rect, walls.concat(covers), cell);
  if (!grid) return null;
  const wallGrid = buildGrid(rect, walls, cell);
  const coverGrid = buildGrid(rect, covers.filter(item=>item?.cover!=='none'), cell);
  const halfCovers = covers.filter(item => item && item.cover === 'half');
  const halfGrid = buildGrid(rect, halfCovers, cell);
  const fits = probe => probe && probe.w === grid.w && probe.h === grid.h;
  grid.wallBlocked = fits(wallGrid) ? wallGrid.blocked : new Uint8Array(grid.w * grid.h);
  grid.coverBlocked = fits(coverGrid) ? coverGrid.blocked : new Uint8Array(grid.w * grid.h);
  /* Тонкая стена на границе клеток может не задеть ни один центр клетки и
     исчезнуть из сетки. Стены помечаем пересечением с клеткой, а не центром. */
  markWallCells(grid, walls, cell);
  const halfMask = fits(halfGrid) ? halfGrid.blocked : new Uint8Array(grid.w * grid.h);
  return withCoverCells(grid, halfMask);
}

/* Прямоугольник препятствия в мировых осях: грани или центр + размеры. */
function wallRectOf(item) {
  if (!item || typeof item !== 'object') return null;
  if ([item.x0, item.x1, item.z0, item.z1].every(Number.isFinite)) {
    return { x0: item.x0, x1: item.x1, z0: item.z0, z1: item.z1 };
  }
  if ([item.x, item.z, item.w, item.d].every(Number.isFinite)) {
    return {
      x0: item.x - item.w / 2, x1: item.x + item.w / 2,
      z0: item.z - item.d / 2, z1: item.z + item.d / 2
    };
  }
  return null;
}

/* Все клетки, которые пересекает стена, становятся непроходимыми и
   непрозрачными. Касание краем не считается: нужен зазор больше 1e-6. */
function markWallCells(grid, walls, cell) {
  if (!grid) return;
  const size = Number.isFinite(cell) && cell > 0 ? cell : grid.cell;
  for (const item of walls || []) {
    const r = wallRectOf(item);
    if (!r) continue;
    const i0 = Math.max(0, Math.floor((r.x0 - grid.x0) / size));
    const i1 = Math.min(grid.w - 1, Math.ceil((r.x1 - grid.x0) / size) - 1);
    const j0 = Math.max(0, Math.floor((r.z0 - grid.z0) / size));
    const j1 = Math.min(grid.h - 1, Math.ceil((r.z1 - grid.z0) / size) - 1);
    if (i1 < i0 || j1 < j0) continue;
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const index = j * grid.w + i;
        if (r.x1 - (grid.x0 + i * size) <= 1e-6) continue;
        if (r.z1 - (grid.z0 + j * size) <= 1e-6) continue;
        if (r.x0 - (grid.x0 + (i + 1) * size) >= -1e-6) continue;
        if (r.z0 - (grid.z0 + (j + 1) * size) >= -1e-6) continue;
        grid.blocked[index] = 1;
        grid.wallBlocked[index] = 1;
      }
    }
  }
}

/* Линия видимости по клеткам прямой (Брезенхэм). Клетка стены — видимости нет;
   клетки укрытий не мешают: сквозь ящик стреляют, цель получает штраф укрытия.
   Концевые клетки не проверяются: в первой стоит смотрящий, в последней —
   цель, и стена в их клетке невозможна. Смотрят только клетки между ними.
   В упор (расстояние ≤ pardonCells клеток) видно всегда: цель вплотную к стене
   задевает её моделью, и через угол её тоже достают. Порог — данные
   rules.losMeleeCellsPardon; pardonCells ≤ 0 правило выключает.
   Сетки нет (комната без габаритов или размера клетки) — считается, что видно
   всё: без сетки стены геометрией не заданы. */
function lineOfSight(grid, fromX, fromZ, toX, toZ, pardonCells = 0) {
  if (!grid) return true;
  if (!Number.isFinite(fromX) || !Number.isFinite(fromZ)
    || !Number.isFinite(toX) || !Number.isFinite(toZ)) return true;
  const from = cellOf(grid, fromX, fromZ);
  const to = cellOf(grid, toX, toZ);
  if (from.i === to.i && from.j === to.j) return true;
  /* ближний бой: в упор стена между ними не мешает */
  const pardon = num(pardonCells);
  if (pardon > EPS && dist({ x: fromX, z: fromZ }, { x: toX, z: toZ }) <= pardon * grid.cell + EPS) {
    return true;
  }
  const cells = lineCells(grid, from, to);
  for (let k = 1; k < cells.length - 1; k++) {
    const c = cells[k];
    if (grid.wallBlocked && grid.wallBlocked[c.j * grid.w + c.i]) return false;
    /* дым закрывает взгляд, но не ход: клетка помечена отдельно */
    if (grid.smoke && grid.smoke[c.j * grid.w + c.i]) return false;
  }
  return true;
}

/* Клетка, непосредственно примыкающая к цели со стороны атакующего: луч из
   центра клетки цели к центру клетки атакующего выходит из клетки цели через
   сторону по большей оси смещения, а при равных осях — через угол (диагональ).
   Прежний выбор cells[1] у Брезенхэма давал узкий несимметричный сектор:
   боковое укрытие терялось при смещении 3:2, а диагональное срабатывало для
   бокового выстрела. Ближний атакующий (шаг ≤ 1 клетки) промежуточной клетки
   не имеет. */
function coverNeighbourOf(from, to) {
  const di = to.i - from.i, dj = to.j - from.j;
  const ax = Math.abs(di), ay = Math.abs(dj);
  if (ax <= 1 && ay <= 1) return null;
  if (ax > ay) return { i: from.i + (di > 0 ? 1 : -1), j: from.j };
  if (ay > ax) return { i: from.i, j: from.j + (dj > 0 ? 1 : -1) };
  return { i: from.i + (di > 0 ? 1 : -1), j: from.j + (dj > 0 ? 1 : -1) };
}

/* Укрытие считается по направлению «цель → атакующий» и только по
   непосредственно примыкающей к цели клетке со стороны выстрела
   (coverNeighbourOf). Объект укрытия в ней даёт full (coverFull),
   полуукрытие (halfCover) — half (coverHalf). Боковой объект, объект за целью
   или дальше по лучу защитой не считаются. Стены сюда не входят: их отдельно
   проверяет линия видимости (wallBlocked), поэтому coverBlocked только из
   covers. */
export function directionalCoverOf(grid, from, to) {
  const none={cover:'none',blocker:null};
  if(!grid||!from||!to) return none;
  const blocker=coverNeighbourOf(from,to);
  if(!blocker||blocker.i<0||blocker.j<0||blocker.i>=grid.w||blocker.j>=grid.h) return none;
  const index=blocker.j*grid.w+blocker.i;
  const holder=grid.coverBlocked||grid.blocked;
  if(!holder?.[index]||grid.wallBlocked?.[index]) return none;
  return {cover:grid.halfCover?.[index]?'half':'full',blocker};
}
function coverOf(grid,target,attacker) {
  if(!grid)return 'none';
  return directionalCoverOf(grid,cellOf(grid,target.x,target.z),cellOf(grid,attacker.x,attacker.z)).cover;
}

/* Фланг — позиция, а не укрытие: атакующий вне переднего сектора цели.
   Сектор задаёт rules.flankArcDegrees (по умолчанию 180°, то есть фланг —
   это за линией плеч). Без известного поворота цели фланга нет. */
function isFlanked(target, attacker, rules) {
  if (!target || !attacker || !Number.isFinite(target.facing)) return false;
  const dx = attacker.x - target.x, dz = attacker.z - target.z;
  const length = Math.hypot(dx, dz);
  if (!(length > EPS)) return false;
  const dot = dx * Math.sin(target.facing) + dz * Math.cos(target.facing);
  const arc = num(rules && rules.flankArcDegrees, 180);
  return dot / length + EPS < Math.cos(arc * Math.PI / 360);
}

/* Укрытие: конкретный объект укрытия в прилегающей к цели клетке со стороны
   атакующего (coverOf). Боковая отметка coverCells и дальние препятствия
   защитой не считаются; стена отдельно режет видимость (lineOfSight). */
function coverState(grid, target, attacker, rules) {
  /* фланг только если атакующий реально видит цель: сквозь стену не флангуют */
  const clear = !grid || lineOfSight(grid, attacker.x, attacker.z, target.x, target.z, 0);
  const flanked = clear && isFlanked(target, attacker, rules || {});
  if (!grid) return { cover: 'none', flanked };
  return { cover: coverOf(grid, target, attacker), flanked };
}
// Shared flank interpretation for the full combat forecast and the rendering-only
// cover pose query. Do not duplicate the covered-only rule in the renderer.
function flankActiveOf(state,rules) {
  return state.flanked && !(rules.flankOnlyIfCovered === true && state.cover === 'none');
}


/* Эффекты, которые ядро умеет исполнять (useAbility), и служебные ключи,
   которые сами ничего не делают, но и не ошибка данных. Всё прочее — не
   выдумываем поведение: вызывающий получает отказ not-implemented. */
const KNOWN_EFFECTS = new Set([
  'damage', 'heal', 'move', 'acc', 'pinned', 'mark', 'stun', 'scout',
  'removeCover', 'cleanse', 'ap', 'requiresStill', 'requiresItem', 'status', 'decoy', 'hack', 'portableCover', 'healAllies',
  /* reaction: опорный огонь — заряд выстрела по движущемуся врагу (overwatch) */
  'reaction',
  /* grantAp: передача очков действия союзнику (офицер) */
  'grantAp','grantNextAp','teamInspired','jointAttack','intercept','bastion',
  /* поля боя: дым закрывает взгляд, опасная клетка бьёт при входе */
  'smoke', 'hazard','flash','paralytic','droneTherapy','droneStabilize','droneScout','droneTracking','droneStrike','droneAdrenaline'
]);
const NEUTRAL_EFFECTS = new Set([
  'duration', 'area', 'vision', 'dc', 'damageType', 'hitsAllies', 'enemiesOnly', 'pierce', 'charges',
  /* damagePerMeter: бонус урона за дальность (прицельный выстрел) */
  'damageAttr', 'push', 'pushDamage', 'weaponRange', 'activeWeaponRange', 'damagePerMeter',
  /* pickCell: рывок целится в клетку, а не в юнита — исполняет dash */
  'pickCell',
  /* stunClass: класс цели, которую урон способности ещё и оглушает (ЭМИ → техника) */
  'stunClass',
  /* форма урона: конус и линия по направлению к цели */
  'cone','line','resistWill','resistDc','rangeScale','dashDamage','dashDamageAttr','healAttr','grantApScale','requiredTargetClass','chooseStatus','fixedCharges'
]);

function effectSupported(effect) {
  const keys = Object.keys(effect && typeof effect === 'object' ? effect : {});
  let known = 0;
  for (const key of keys) {
    if (KNOWN_EFFECTS.has(key)) { known += 1; continue; }
    if (!NEUTRAL_EFFECTS.has(key)) return false;
  }
  return known > 0;
}

/* ── создание боя ───────────────────────────────────────────────────────── */
/**
 * Собрать бой из данных комнаты и данных правил.
 * @param {Object} options
 * @param {{x:number,z:number,w:number,d:number}} options.rect комната
 * @param {Array<{x:number,z:number,w:number,d:number}>} [options.walls]
 *   стены и перегородки: сквозь них не видно и не летит
 * @param {Array<{x:number,z:number,w:number,d:number,cover?:'full'|'half'}>} [options.covers]
 *   укрытия, мебель, ящики: клетку закрывают, но выстрел сквозь них идёт;
 *   cover='half' — полуукрытие (низкий барьер), без поля — полное
 * @param {Array<{x:number,z:number,w:number,d:number}>} [options.colliders]
 *   старый единый список препятствий: складывается с covers (считается
 *   укрытием, не стеной)
 * @param {Array<Object>} options.party герои
 * @param {Array<{id:string,enemy:string,x:number,z:number,overrides?:Object}>}
 *   options.enemies расстановка врагов комнаты
 * @param {Object} [options.combat] весь assets/data/combat.json: тогда
 *   rules/hero/weapons/armors/enemies(типы)/enemyAbilities/abilities/statuses
 *   берутся из него, а отдельные поля ниже не нужны
 * @param {Object} [options.rules] rules из combat.json
 * @param {Object} [options.weapons] weapons
 * @param {Object} [options.armors] armors
 * @param {Object} [options.abilities] abilities
 * @param {Object} [options.enemyAbilities] enemyAbilities
 * @param {Object} [options.statuses] statuses
 * @param {Object} [options.enemyTypes] enemies (типы врагов)
 * @param {Object} [options.hero] hero (скаляры героя)
 * @param {Function} [options.rng] генератор [0,1), по умолчанию Math.random
 * @returns {Object} боевой объект: см. возврат в конце createBattle
 */
export function createBattle(options = {}) {
  const opts = options || {};
  const combat = opts.combat && typeof opts.combat === 'object' ? opts.combat : null;

  const rules = opts.rules || (combat && combat.rules) || {};
  const weaponsData = opts.weapons || (combat && combat.weapons) || {};
  const armorsData = opts.armors || (combat && combat.armors) || {};
  const abilitiesData = opts.abilities || (combat && combat.abilities) || {};
  const enemyAbilitiesData = opts.enemyAbilities || (combat && combat.enemyAbilities) || {};
  const statusesData = opts.statuses || (combat && combat.statuses) || {};
  const barksData = opts.barks || (combat && combat.barks) || {};
  const enemyTypes = opts.enemyTypes || (combat && combat.enemies) || {};
  const heroData = opts.hero || (combat && combat.hero) || {};
  /* пары статусов, которые срабатывают вместе (exposed + stunned и т.п.) */
  const statusCombosData = Array.isArray(opts.statusCombos) ? opts.statusCombos
    : ((combat && Array.isArray(combat.statusCombos)) ? combat.statusCombos : []);
  /* сюрприз: сторона, получившая преимущество ('party' — враги пропускают
     первый ход), и сторона, которая поэтому пропускает */
  const surpriseFor = opts.surprise === 'party' || opts.surprise === 'enemy' ? opts.surprise : null;
  /* кого застали врасплох: сторона героев или врагов (side врагов —
     'hostiles', поэтому сравнивается kind, а не строка стороны) */
  const surprisedKind = surpriseFor === 'party' ? 'enemy' : surpriseFor === 'enemy' ? 'hero' : null;
  const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;

  /* ── состояние ── */
  let rect = opts.rect || null;
  /* Препятствия двумя списками: стены и укрытия. Старый единый colliders
     остаётся входом и уходит в covers: раньше он означал «препятствие вообще»,
     а прежние вызовы стен не различали. Оба входа складываются, а не заменяют
     друг друга: вызывающий может передать и colliders, и covers. */
  const legacyColliders = Array.isArray(opts.colliders) ? opts.colliders : [];
  let walls = Array.isArray(opts.walls) ? opts.walls : [];
  let covers = (Array.isArray(opts.covers) ? opts.covers : []).concat(legacyColliders);
  let colliders = walls.concat(covers);
  let cellSize = num(rules.gridCellM, 0) > 0 ? rules.gridCellM : undefined;
  let grid = battleGridOf(rect, walls, covers, cellSize);

  const units = [];
  const byId = new Map();
  let queue = [];
  let openingActor=null,openingAreaResult=null;
  let moveOccupancyEpoch=0,moveReachCache=null;
  let turnIndex = 0;
  let round = 1;
  let fled = false;
  let logEntries = [];
  /* занятость клеток юнитами (см. refreshOccupancy): объявлена здесь, потому
     что первый пересчёт идёт сразу после расстановки, до прочих помощников */
  const occupied = new Map();
  /* реплики: последняя на юнита {round, priority} — анти-спам и перебивание */
  const barkState = new Map();
  /* поля боя: дым (закрывает взгляд, но не ход) и опасные клетки (урон при
     входе и в начале хода). Ключ — индекс клетки; тикают в конце раунда. */
  const smoke = new Map();
  const hazards = new Map();
  /* вентиляция: пары клеток из opts.vents, переход стоит rules.ventAp.
     Клетки можно задать индексами {i,j} или точкой мира {x,z}. */
  const ventLinks = new Map();
  if (grid) {
    const cellOfPoint = (p) => {
      if (!p || typeof p !== 'object') return null;
      if (Number.isFinite(p.x) && Number.isFinite(p.z)) return cellOf(grid, p.x, p.z);
      if (Number.isFinite(p.i) && Number.isFinite(p.j)) return { i: p.i, j: p.j };
      return null;
    };
    for (const pair of Array.isArray(opts.vents) ? opts.vents : []) {
      if (!pair) continue;
      const from = cellOfPoint(pair.from);
      const to = cellOfPoint(pair.to);
      if (!from || !to) continue;
      const a = from.i + ':' + from.j;
      const b = to.i + ':' + to.j;
      if (!ventLinks.has(a)) ventLinks.set(a, to);
      if (!ventLinks.has(b)) ventLinks.set(b, from);
    }
    /* стартовые поля боя комнаты: огонь/пар и дым из данных локации */
    for (const item of Array.isArray(opts.hazards) ? opts.hazards : []) {
      if (item && Number.isFinite(item.x) && Number.isFinite(item.z)) addHazardAt(item.x, item.z, item);
    }
    for (const item of Array.isArray(opts.smoke) ? opts.smoke : []) {
      if (!item || !Number.isFinite(item.x) || !Number.isFinite(item.z)) continue;
      const c = cellOf(grid, item.x, item.z);
      applySmoke(c.j * grid.w + c.i, item.turns);
    }
  }

  function cellIndexAt(x, z) {
    if (!grid) return -1;
    const c = cellOf(grid, x, z);
    return c.j * grid.w + c.i;
  }

  function applySmoke(index, turns) {
    if (!grid || !(index >= 0)) return;
    const left = Math.max(0, num(turns));
    if (left > 0) smoke.set(index, left); else smoke.delete(index);
    if (!grid.smoke) grid.smoke = new Uint8Array(grid.w * grid.h);
    grid.smoke[index] = left > 0 ? 1 : 0;
  }

  function addHazardAt(x, z, spec) {
    const index = cellIndexAt(x, z);
    if (index < 0 || !spec) return null;
    const hazard = {
      type: typeof spec.type === 'string' ? spec.type : 'fire',
      turns: Math.max(1, num(spec.turns, 2)),
      damage: Math.max(0, num(spec.damage))
    };
    hazards.set(index, hazard);
    return hazard;
  }

  /* урон от опасной клетки под юнитом: сначала статус (огонь → горит, кислота →
     токсин...), а урон приходит уже от статуса в начале хода. Прямой урон hazard
     остаётся для зон без статуса. Возвращает снятые HP. */
  function hazardDamage(target, lines) {
    if (!target || target.dead || target.downed) return 0;
    const hazard = hazards.get(cellIndexAt(target.x, target.z));
    if (!hazard) return 0;
    if(effectOf(target,'immune_to_own_fire_acid_zones')&&['fire','acid'].includes(hazard.type))return 0;
    const mapped = rules.hazardStatuses && typeof rules.hazardStatuses === 'object'
      ? rules.hazardStatuses[hazard.type] : null;
    const statusId = typeof hazard.status === 'string' && hazard.status ? hazard.status
      : (typeof mapped === 'string' ? mapped : null);
    if (statusId) {
      const def = statusesData[statusId];
      const statusTurns = Math.max(1, num(hazard.statusTurns, num(def && def.turns, 2)));
      const status = addStatus(target, statusId, statusTurns, null, null, lines);
      if (status && Array.isArray(lines)) lines.push(`${target.id}: status ${statusId}`);
    }
    if (!(hazard.damage > 0)) return 0;
    const before = target.hp;
    applyDamage(target, hazard.damage, lines || []);
    return Math.max(0, before - target.hp);
  }

  function tickFields() {
    for (const [index, left] of Array.from(smoke)) applySmoke(index, left - 1);
    for (const [index, hazard] of Array.from(hazards)) {
      hazard.turns -= 1;
      if (hazard.turns <= 0) hazards.delete(index);
    }
  }

  /* клетки области вокруг точки: центр в радиусе (евклид) */
  function areaCells(centre, radius) {
    if (!grid) return [];
    const from = cellOf(grid, centre.x, centre.z);
    const span = Math.max(0, Math.ceil(num(radius)));
    const out = [];
    for (let j = from.j - span; j <= from.j + span; j += 1) {
      for (let i = from.i - span; i <= from.i + span; i += 1) {
        if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
        const point = centreOfCell({ i, j });
        if (Math.hypot(point.x - centre.x, point.z - centre.z) <= radius + EPS) out.push({ i, j });
      }
    }
    return out;
  }

  /* направление способности: от актора к цели, иначе по взгляду */
  function facingVector(actor, target) {
    const dx = target.x - actor.x, dz = target.z - actor.z;
    const length = Math.hypot(dx, dz);
    if (length > EPS) return { x: dx / length, z: dz / length };
    const facing = Number.isFinite(actor.facing) ? actor.facing : 0;
    return { x: Math.sin(facing), z: Math.cos(facing) };
  }

  /* конус: враги в секторе arc градусов длиной length */
  function coneTargets(actor, target, spec) {
    const conf = spec && typeof spec === 'object' ? spec : {};
    const length = num(conf.length, 4);
    const arc = num(conf.arc, 60);
    const dir = facingVector(actor, target);
    const out = [];
    for (const other of units) {
      if (other === actor || other.dead || !isFoe(other,actor)) continue;
      const dx = other.x - actor.x, dz = other.z - actor.z;
      const distance = Math.hypot(dx, dz);
      if (!(distance <= length + EPS)) continue;
      if (distance > EPS) {
        const cos = (dx * dir.x + dz * dir.z) / distance;
        if (cos + EPS < Math.cos((arc * Math.PI) / 360)) continue;
      }
      out.push(other);
    }
    return out;
  }

  /* линия: враги на клетках прямой от актора в направлении цели, стена рвёт */
  function lineTargets(actor, target, spec) {
    if (!grid) return [];
    const conf = spec && typeof spec === 'object' ? spec : {};
    const length = num(conf.length, 6);
    const dir = facingVector(actor, target);
    const from = cellOf(grid, actor.x, actor.z);
    const to = cellOf(grid, actor.x + dir.x * length, actor.z + dir.z * length);
    const cells = new Set();
    for (const c of lineCells(grid, from, to)) {
      if (grid.wallBlocked && grid.wallBlocked[c.j * grid.w + c.i]) break;
      cells.add(c.j * grid.w + c.i);
    }
    return units.filter(u => u !== actor && !u.dead && isFoe(u,actor)
      && cells.has(cellIndexAt(u.x, u.z)));
  }

  /* эффект при смерти врага (взрыв): enemies.<тип>.onDeath = { damage, area,
     damageType }. Вложенные смерти не уходят в бесконечную цепочку. */
  let onDeathDepth = 0;
  function onDeathEffect(target) {
    if (onDeathDepth > 0 || !target || target.kind !== 'enemy' || !target.type) return;
    const def = enemyTypes[target.type];
    const onDeath = def && def.onDeath && typeof def.onDeath === 'object' ? def.onDeath : null;
    if (!onDeath) return;
    onDeathDepth += 1;
    try {
      const radius = num(onDeath.area, 1);
      const lines = [];
      for (const other of units) {
        if (other === target || other.dead || other.downed) continue;
        if (Math.hypot(other.x - target.x, other.z - target.z) > radius + EPS) continue;
        const armor = armorOf(other);
        const rawAmount = damageFrom({
          flat: num(rollSpec(onDeath.damage, rng)),
          dr: num(armor.dr),
          minDamage: num(rules.minDamage),
          critMultiplier: 1,
          resist: resistMultiplier(other, armor, damageTypeOf(onDeath, null))
        }, 0, false);
        const amount=Math.max(0,Math.round(rawAmount*(1+effectValue(other,'incoming_area_damage')/100)));
        lines.push(`onDeath ${target.id}: ${other.id} dmg ${amount}`);
        applyDamage(other, amount, lines);
      }
      if (lines.length) pushLog(lines);
    } finally {
      onDeathDepth -= 1;
    }
  }
  /* очередь реплик на время атаки: emitBark/flushBarks */
  let deferredBarks = null;
  let decoySeq = 0;
  let coverSeq = 0;

  /* ── лог ── */
  function pushLog(lines, modifiers) {
    for (const line of lines) {
      const entry = { round, text: line };
      if (modifiers && line.startsWith('d20=')) Object.assign(entry, modifiers);
      logEntries.push(entry);
    }
  }

  /* Реплика юнита: событие из combat.json → barks.events. Не чаще одной
     реплики в ход и не чаще cooldownRounds раундов; в одном ходу более
     важное событие перебивает бытовое. Текст выбирает UI по строке
     «bark: <unitId> <event>», в ядре текстов нет. */
  function emitBark(unit, event) {
    if (!unit || unit.dead) return;
    const def = barksData && barksData.events ? barksData.events[event] : null;
    if (!def) return;
    const priority = num(def.priority);
    const last = barkState.get(unit.id);
    if (last) {
      if (last.round === round) {
        if (priority <= last.priority) return;
      } else if (round - last.round < num(barksData.cooldownRounds, 0)) return;
    }
    const entry = { round, text: `bark: ${unit.id} ${event}` };
    /* во время атаки реплика ждёт: иначе она встанет в журнал раньше самой
       атаки, потому что урон считается до pushLog(breakdown) */
    if (deferredBarks) deferredBarks.push({ unitId: unit.id, priority, entry });
    else commitBark(unit.id, priority, entry);
  }

  /* Реплика в журнал: важное перебивает бытовое в том же ходу, старая строка
     юнита уходит, чтобы в журнале и ленте осталась одна. */
  function commitBark(unitId, priority, entry) {
    const last = barkState.get(unitId);
    // Deferred damage can queue multiple events before barkState is committed.
    // Apply the same existing priority/cooldown policy at commit time too.
    if (last) {
      if (last.round === entry.round) {
        if (priority <= last.priority) return;
        if (last.entry) {
          let at = logEntries.indexOf(last.entry);
          // Deserialized log and barkState entries need not share identity.
          if (at < 0) at = logEntries.findIndex(e => e.round === last.entry.round && e.text === last.entry.text);
          if (at >= 0) logEntries.splice(at, 1);
        }
      } else if (entry.round - last.round < num(barksData.cooldownRounds, 0)) return;
    }
    logEntries.push(entry);
    barkState.set(unitId, { round: entry.round, priority, entry });
  }

  function flushBarks() {
    if (!deferredBarks) return;
    const list = deferredBarks;
    deferredBarks = null;
    for (const item of list) commitBark(item.unitId, item.priority, item.entry);
  }

  /* Союзники узнают о падении или гибели товарища. */
  function barkAlliesDown(fallen) {
    if (!fallen || fallen.kind === 'decoy') return;
    for (const other of units) {
      if (other === fallen || other.dead || other.downed || other.side !== fallen.side) continue;
      emitBark(other, 'allyDown');
    }
  }

  /* ── юниты ── */
  function makeUnit(base) {
    return Object.assign({
      id: '', name: '', side: 'enemy', kind: 'enemy', cls: null, type: null,
      targetClass: null, classIds: [], talents: [], drone:null, strictAbilities: false, onHitStatuses: [], weaponMode:null,
      attrs: normalizeAttributes({},0),
      hp: 0, maxHp: 0,
      weapons: { handL: null, handR: null },
      armorId: 'none',
      baseDefense: 0, gearDef: 0, gearDr: 0, apMaxDelta: 0, initiativeMod: 0,
      /* сопротивления юнита: тип урона → множитель (данные: enemies/resist) */
      resist: {},
      abilities: [],
      items: {},
      ap: 0, apMax: num(rules.apPerTurn),
      initiativeBase: 0, initiativeRoll: 0, initiative: 0,
      x: 0, z: 0, facing: null,
      downed: false, dead: false, downedTurns: 0,
      statuses: [], cooldowns: {}, usedOnce: [], movedThisTurn: false,
      drop: null, credits: 0, xp: 0, stationary: false, natural: null,
      order: 0
    }, base);
  }

  function normalizeAttrs(source) { return normalizeAttributes(source,num(heroData.attrDefault)); }

  const initDice = parseDice(rules.initiativeDice);

  function initiativeRoll() {
    const value = initDice ? rollSpec(rules.initiativeDice, rng) : 0;
    return Number.isFinite(value) ? value : 0;
  }

  function orderIndex() {
    return units.length;
  }

  function addUnit(unit) {
    units.push(unit);
    byId.set(unit.id, unit);
    return unit;
  }

  function heroUnit(member, index) {
    const attrs = normalizeAttrs(member.attrs);
    const maxHp = Number.isFinite(member.maxHp)
      ? member.maxHp
      : maxHeroHp(attrs,heroData,member.level);
    const currentHp = Number.isFinite(member.hp)?Math.max(0,Math.min(maxHp,member.hp)):maxHp;
    const initiativeBase = (Number.isFinite(member.initiative)
      ? member.initiative
      : num(heroData.initiativeBase) + attrs.reflex + num(member.initiativeMod))+num(talentEffect(member,"alert").initiative)+(droneHas(member,"initiative")?1:0);
    const roll = initiativeRoll();
    const hero = makeUnit({
      id: typeof member.id === 'string' && member.id ? member.id : `hero${index + 1}`,
      name: typeof member.name === 'string' ? member.name : '',
      side: 'party',
      kind: 'hero',
      cls: typeof member.cls === 'string' ? member.cls : null,
      classIds: Array.isArray(member.classIds)?member.classIds.slice():[], talents:Array.isArray(member.talents)?member.talents.slice():[], drone:member.drone?clone(member.drone):null, strictAbilities:member.strictAbilities===true,
      /* класс цели для статусов: у героя — hero.targetClass из данных */
      targetClass: classNameOf(member.targetClass) || classNameOf(heroData.targetClass),
      attrs,
      hp: currentHp,
      maxHp,downed:currentHp===0,downedTurns:currentHp===0?num(rules.downedTurns):0,
      weapons: {
        handL: member.weapons && typeof member.weapons.handL === 'string' ? member.weapons.handL : null,
        handR: member.weapons && typeof member.weapons.handR === 'string' ? member.weapons.handR : null
      },
      armorId: typeof member.armor === 'string' ? member.armor : 'none',
      gear:member.equipment?.gear?clone(member.equipment.gear):{}, equipmentSets:member.equipment?.sets?clone(member.equipment.sets):{},
      gearDef: num(member.gearDef), gearDr: num(member.gearDr),
      apMaxDelta: num(member.apMaxDelta), initiativeMod: num(member.initiativeMod),
      weaponMode:member.weaponMode==='reserve'?'reserve':null,
      onHitStatuses: Array.isArray(member.onHitStatuses)?clone(member.onHitStatuses):[],
      resist: resistMapOf(member.resist),
      abilities: Array.isArray(member.abilities) ? member.abilities.slice() : [],
      items: member.items && typeof member.items === 'object' ? Object.assign({}, member.items) : {},
      apMax: Math.max(0, num(rules.apPerTurn) + num(member.apMaxDelta)),
      initiativeBase,
      initiativeRoll: roll,
      initiative: initiativeBase + roll,
      x: Number.isFinite(member.x) ? member.x : 0,
      z: Number.isFinite(member.z) ? member.z : 0,
      facing: num(member.facing, null),
      order: orderIndex()
    });
    attachEquipment(hero,member.equipment);
    return hero;
  }

  function enemyUnit(place, index) {
    const type = enemyTypes[place.enemy] || {};
    const overrides = place.overrides && typeof place.overrides === 'object' ? place.overrides : {};
    const stats = Object.assign({}, type, overrides);
    const gear={...(type.gear||{}),...(place.gear||{}),...(overrides.gear||{})};
    const hasGear=Object.values(gear).some(Boolean);
    const fixed=stats.statMode==='attributes';
    const level=Math.max(1,Math.floor(num(stats.level,1)));
    const authoredAttrs={...(type.attrs||{}),...(overrides.attrs||{})};
    const baseAttrs=normalizeAttributes({...authoredAttrs,will:num(authoredAttrs.will,num(heroData.attrDefault,2))},fixed||hasGear?num(heroData.attrDefault,2):0);
    const eq=hasGear?computeEquipment(gear,baseAttrs,level,heroData):null;
    const effectiveAttrs=eq?eq.attrs:baseAttrs;
    const derivedHp=maxHeroHp(baseAttrs,heroData,level);
    // Explicit per-placement HP/initiative overrides remain for scripted QA scenarios.
    // The base profile's old hp/initiative mirrors are never used for fixed profiles.
    const baseHp=fixed?num(overrides.hp,derivedHp):num(stats.hp,derivedHp);
    const maxHp=eq?Math.max(1,baseHp+maxHeroHp(effectiveAttrs,heroData,level)-derivedHp):baseHp;
    const drone=stats.drone?.chassis?droneCombatLoadout(stats.drone):null;
    const fixedInit=num(heroData.initiativeBase,2)+num(effectiveAttrs.reflex);
    const initiativeBase=(fixed?num(overrides.initiative,fixedInit):num(stats.initiative))+num(eq?.initiative)+(droneHas({drone},'initiative')?1:0);
    const resist=resistMapOf(stats.resist);
    if(eq)for(const [damageType,mult] of Object.entries(eq.resist))resist[damageType]=num(resist[damageType],1)*mult;
    const roll = initiativeRoll();
    const enemy=makeUnit({
      id: typeof place.id === 'string' && place.id ? place.id : `${place.enemy || 'enemy'}${index + 1}`,
      name: typeof stats.name === 'string' ? stats.name : '',
      side: 'hostiles',
      kind: 'enemy',
      type: typeof place.enemy === 'string' ? place.enemy : null,
      level,
      items:stats.items&&typeof stats.items==='object'?{...stats.items}:{},
      aiRole: typeof overrides.aiRole==='string'?overrides.aiRole:typeof stats.aiRole==='string'?stats.aiRole:null,
      aiOverrides: {...(type.aiOverrides||{}),...(overrides.aiOverrides||{})},
      aiSquad: typeof stats.aiSquad==='string'?stats.aiSquad:null,
      aiTactic: typeof overrides.tactic==='string'?overrides.tactic:null,
      /* класс цели — enemies.<тип>.targetClass; override расстановки уже влит
         в stats и может его заменить */
      targetClass: classNameOf(stats.targetClass),
      /* Точность: эффективный атрибут + бонус оружия/природной атаки. */
      attrs:effectiveAttrs,
      gear: eq?.gear, equipmentSets:eq?.sets, drone, droneChassis:stats.drone?.chassis||null,
      hp: maxHp,
      maxHp,
      weapons: {
        handL: null,
        handR: typeof stats.weapon === 'string' && stats.weapon ? stats.weapon : null
      },
      /* броня врага приходит только overrides: у типов в данных её нет */
      armorId: eq&&(gear.body||gear.layer)?'none':typeof stats.armor === 'string' ? stats.armor : 'none',
      baseDefense:num(stats.def),gearDef:num(eq?.def),gearDr:num(eq?.dr),initiativeMod:num(eq?.initiative),apMaxDelta:num(eq?.apMaxDelta),
      onHitStatuses:eq?.onHitStatuses||[],
      resist,
      abilities:[...new Set([...(Array.isArray(stats.abilities)?stats.abilities:[]),...(drone?.abilities||[])])],
      apMax: Math.max(0,num(stats.apPerTurn, num(rules.apPerTurn))+num(eq?.apMaxDelta)),
      initiativeBase,
      initiativeRoll: roll,
      initiative: initiativeBase + roll,
      x: Number.isFinite(place.x) ? place.x : 0,
      z: Number.isFinite(place.z) ? place.z : 0,
      facing: num(place.facing, null),
      natural: {
        id: 'natural',
        dice: stats.dice,
        bonus: 0,
        acc: num(stats.acc),
        range: num(stats.range),
        pierce: false,
        band: null,
        attr: typeof stats.naturalAttr==='string'?stats.naturalAttr:null
      },
      stationary: stats.stationary === true,
      drop: typeof stats.drop === 'string' && stats.drop ? stats.drop : null,
      credits: num(stats.credits),
      xp: num(stats.xp),
      order: orderIndex()
    });
    if(eq)attachEquipment(enemy,eq);
    return enemy;
  }

  function civilianUnit(place,index){
    const u=enemyUnit(place,index);
    Object.assign(u,{kind:'civilian',side:'neutral',type:null,npcId:place.npcId,
      weapons:{handL:null,handR:null},natural:null,abilities:[],strictAbilities:true,
      items:{},xp:0,credits:0,drop:null,stationary:false,escaped:false,
      escapeExits:Array.isArray(opts.civilianExits)?opts.civilianExits.filter(e=>Number.isFinite(e?.x)&&Number.isFinite(e?.z)&&Number.isFinite(e?.radius)&&e.radius>0).map(e=>({...e})):[]});
    return u;
  }

  const party = Array.isArray(opts.party) ? opts.party : [];
  const placements = Array.isArray(opts.enemies) ? opts.enemies : [];
  for (let i = 0; i < party.length; i++) addUnit(heroUnit(party[i], i));
  for (let i = 0; i < placements.length; i++) addUnit(enemyUnit(placements[i], i));
  for(const [i,p] of (Array.isArray(opts.civilians)?opts.civilians:[]).entries())addUnit(civilianUnit(p,i));
  /* Юниты стоят в центрах клеток: «соседняя клетка» — ровно rules.gridCellM
     метров, и дальность оружия сравнивается с ней, а не с тем, куда модель
     встала в мире (герой на 41.5 и напарник на 40.58 — это две клетки, и между
     ними должен быть ровно 1 м). */
  for (const placed of units) snapToCellCentre(placed);
  const initialPlacement=separateInitialBattleCells(grid,units,rect);
  refreshOccupancy();

  /* ── очередь ── */
  /* Порядок по убыванию инициативы; равенство — герой раньше врага, дальше
     порядок в файле. Бросок инициативы входит в initiative (docs/COMBAT.md:
     инициатива из данных + rules.initiativeDice). */
  const ordered = units.slice().sort((a, b) => {
    if (b.initiative !== a.initiative) return b.initiative - a.initiative;
    if (a.kind !== b.kind && (a.kind==='hero'||b.kind==='hero')) return a.kind === 'hero' ? -1 : 1;
    return a.order - b.order;
  });
  queue = ordered.map(u => u.id);

  /* ── вспомогательное состояние ── */
  function unit(id) {
    return byId.get(id) || null;
  }

  function current() {
    return byId.get(queue[turnIndex]) || null;
  }

  /* ── занятые клетки ─────────────────────────────────────────────────────
     Юнит занимает свою клетку, но она не стена: непроходима она только для
     других (и в путь, и как цель), соседние и дальние свободны. Список
     пересобирается после движения и смерти (refreshOccupancy). Мёртвые клеток
     не занимают, лежащий (downed) — занимает: на его клетку не встать. */
  function cellIndex(cell) {
    return cell.j * grid.w + cell.i;
  }

  function isCellOccupied(i, j, exceptId) {
    if (!grid) return false;
    if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
    const id = occupied.get(j * grid.w + i);
    return !!id && id !== exceptId;
  }

  function refreshOccupancy() {
    moveOccupancyEpoch++;
    occupied.clear();
    if (!grid) return;
    for (const other of units) {
      if (other.dead || other.escaped || other.kind === 'decoy') continue;
      const cell = cellOf(grid, other.x, other.z);
      const index = cellIndex(cell);
      if (!occupied.has(index)) occupied.set(index, other.id);
    }
  }

  /* Клетки, занятые юнитами: для подсветки хода — по занятой клетке не ходят */
  function occupiedCells() {
    if (!grid) return [];
    const out = [];
    for (const [index, id] of occupied) out.push({ i: index % grid.w, j: Math.floor(index / grid.w), id });
    return out;
  }

  /* ── переносное укрытие ─────────────────────────────────────────────────
     Объект в covers с полями portable/hp/dr. Постановка и разрушение
     пересобирают сетку: препятствие появляется и исчезает на живом ходу. */
  function rebuildGrid() {
    colliders = walls.concat(covers);
    grid = battleGridOf(rect, walls, covers, cellSize);
    refreshOccupancy();
  }

  function deployCover(actor, spec, at) {
    if (!grid || !at) return null;
    const cell = cellOf(grid, at.x, at.z);
    if (grid.blocked[cell.j * grid.w + cell.i]) return null;
    if (isCellOccupied(cell.i, cell.j)) return null;
    const s = spec && typeof spec === 'object' ? spec : {};
    const maxHp = Math.ceil(num(s.hp, 12)*num(talentEffect(actor,"reinforced").deployableHpMultiplier,1));
    const cover = {
      id: 'cover' + (++coverSeq),
      x: at.x,
      z: at.z,
      w: num(s.w, 1),
      d: num(s.d, 1),
      cover: 'half',
      portable: true,
      hp: maxHp,
      maxHp,
      dr: num(s.dr, 2)
    };
    covers.push(cover);
    rebuildGrid();
    return cover;
  }

  function damageCover(cover, amount, breakdown) {
    if (!cover || !cover.portable) return;
    const dealt = Math.max(0, Math.round(num(amount)) - num(cover.dr, 0));
    const before = num(cover.hp);
    cover.hp = Math.max(0, before - dealt);
    breakdown.push(`${cover.id}: hp ${before} -> ${cover.hp}`);
    if (cover.hp > 0) return;
    covers = covers.filter(c => c !== cover);
    rebuildGrid();
    breakdown.push(`${cover.id}: destroyed`);
  }

  /* Площадной урон задевает переносные укрытия в радиусе. */
  function damageCoversInArea(centre, radius, amount, breakdown) {
    if (!centre || !(radius > 0) || !(amount > 0)) return;
    for (const cover of covers.filter(c => c.portable)) {
      const gap = Math.hypot(cover.x - centre.x, cover.z - centre.z);
      if (gap <= radius + Math.max(cover.w, cover.d) / 2 + EPS) {
        damageCover(cover, amount, breakdown);
      }
    }
  }

  /* Голограмма-приманка: отдельная цель на свободной соседней клетке. Клетку
     не занимает, не ходит и не влияет на победу; живёт duration раундов или
     до разрушения. */
  function spawnDecoy(actor, spec, at) {
    const s = spec && typeof spec === 'object' ? spec : {};
    const chosen = at && Number.isFinite(at.x) && Number.isFinite(at.z)
      ? { x: at.x, z: at.z } : null;
    let place = chosen || { x: actor.x, z: actor.z };
    if (!chosen && grid) {
      const foe = nearestHostile(actor);
      const mine = cellOf(grid, actor.x, actor.z);
      const cells = [];
      for (let dj = -1; dj <= 1; dj += 1) {
        for (let di = -1; di <= 1; di += 1) {
          if (!di && !dj) continue;
          const i = mine.i + di, j = mine.j + dj;
          if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
          if (grid.blocked[j * grid.w + i]) continue;
          if (isCellOccupied(i, j)) continue;
          const centre = centreOfCell({ i, j });
          cells.push({ centre, gap: foe ? Math.hypot(centre.x - foe.x, centre.z - foe.z) : 0 });
        }
      }
      cells.sort((a, b) => a.gap - b.gap);
      if (cells.length) place = cells[0].centre;
    }
    const hp = Math.ceil(num(s.hp, 8)*num(talentEffect(actor,"reinforced").deployableHpMultiplier,1));
    const duration = Math.max(1, num(s.duration, 2));
    const decoy = makeUnit({
      id: 'decoy' + (++decoySeq),
      name: 'combat.decoy_name',
      kind: 'decoy',
      side: actor.side,
      hp,
      maxHp: hp,
      armorId: 'none',
      x: place.x,
      z: place.z,
      facing: null,
      ap: 0,
      apMax: 0,
      expiresRound: round + duration
    });
    decoy.statuses.push({ id: 'projection', turns: duration, value: null });
    units.push(decoy);
    byId.set(decoy.id, decoy);
    return decoy;
  }

  /* Копия сетки, где клетки других юнитов помечены занятыми. По ней A* ищет
     обход: сквозь юнита ходить нельзя, но его клетка — не стена, и путь идёт
     вокруг. Своя клетка не помечается: с неё движение и начинается. */
  function gridForActor(actor) {
    if (!grid) return null;
    if (occupied.size === 0) return grid;
    const copy = {
      w: grid.w, h: grid.h, cell: grid.cell, x0: grid.x0, z0: grid.z0,
      blocked: grid.blocked.slice()
    };
    for (const [index, id] of occupied) {
      if (!actor || id !== actor.id) copy.blocked[index] = 1;
    }
    return copy;
  }

  function centreOfCell(cell) {
    return {
      x: grid.x0 + (cell.i + 0.5) * grid.cell,
      z: grid.z0 + (cell.j + 0.5) * grid.cell
    };
  }

  /* Поставить юнита в центр его клетки: у боя сетка 1 м, и юнит живёт в
     клетке, а не между ними. Позиция модели в мире — следствие, а не источник
     геометрии боя. */
  function snapToCellCentre(target) {
    if (!grid || !target) return target;
    const centre = centreOfCell(cellOf(grid, target.x, target.z));
    target.x = centre.x;
    target.z = centre.z;
    return target;
  }

  /* Расстояние между центрами клеток двух юнитов — то, чем меряется дальность
     оружия, способности и воскрешения. Юниты и так стоят в центрах
     (snapToCellCentre), но восстановленный старый снапшот мог прийти с
     произвольными координатами — центры клеток дают честную клеточную метрику
     в любом случае: соседняя клетка — ровно grid.cell метров. */
  function cellDistance(a, b) {
    if (!grid) return dist(a, b);
    return dist(centreOfCell(cellOf(grid, a.x, a.z)), centreOfCell(cellOf(grid, b.x, b.z)));
  }

  /* Линия видимости между точками мира по клеткам сетки боя. Порог прощения
     ближнего боя — данные rules.losMeleeCellsPardon (клетки, не метры). */
  function hasLineOfSight(fromX, fromZ, toX, toZ) {
    return lineOfSight(grid, fromX, fromZ, toX, toZ, num(rules.losMeleeCellsPardon));
  }

  /* Можно ли бить по цели: правило rules.losBlocksAttack (false в данных —
     запрет снят) и линия видимости от атакующего к цели. Укрытия вид не режут,
     стены режут: сквозь стену не летит. */
  function losAllows(actor, target) {
    if (rules.losBlocksAttack === false) return true;
    return hasLineOfSight(actor.x, actor.z, target.x, target.z);
  }

  /* Прямая между клетками свободна от стен и юнитов: по клеткам линии (Брезенхэм)
     с проверкой диагонального угла. Свою клетку юнит не блокирует. */
  function lineClearFor(actor, fromPoint, toPoint, throughEnemies=false) {
    if (!grid) return false;
    const from = cellOf(grid, fromPoint.x, fromPoint.z);
    const to = cellOf(grid, toPoint.x, toPoint.z);
    const cells = lineCells(grid, from, to);
    let prev = null;
    for (const cell of cells) {
      const index = cell.j * grid.w + cell.i;
      if (grid.blocked[index]) return false;
      if(isCellOccupied(cell.i,cell.j,actor.id)){const u=unit(occupied.get(index));if(!throughEnemies||!u||!isFoe(u,actor))return false;}
      if (prev && prev.i !== cell.i && prev.j !== cell.j) {
        if (grid.blocked[prev.j * grid.w + cell.i] || grid.blocked[cell.j * grid.w + prev.i]) return false;
        if (isCellOccupied(cell.i, prev.j, actor.id) || isCellOccupied(prev.i, cell.j, actor.id)) return false;
      }
      prev = cell;
    }
    return true;
  }

  /* Клетки выбора для способности: рывок — в радиусе effect.move по прямой,
     голограмма — соседние свободные клетки. Одна функция и на подсветку,
     и на правило клика. */
  function adjustedAbilityRange(actor,ability,fallback=0) {
    const effect=ability?.effect||{};
    return num(ability?.range,fallback)
      +(typeof effect.requiresItem==='string'&&effect.requiresItem.startsWith('grenade_')?effectValue(actor,'grenade_throw_range'):0)
      +(effect.heal!=null||effect.healAllies?effectValue(actor,'healing_ability_range'):0);
  }
  function chargeCellsOf(actorId, abilityId) {
    const actor = unit(actorId);
    if (!actor || !grid) return [];
    const ability = abilityDefinition(abilityId, actor);
    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : null;
    if (!effect) return [];
    const reach = num(effect.move);
    const decoy = effect.decoy && typeof effect.decoy === 'object' ? effect.decoy : null;
    const barricade = effect.portableCover && typeof effect.portableCover === 'object'
      ? effect.portableCover : null;
    /* бросок: граната, дымовая шашка, опасная зона - поле ставится в клетку */
    const throwable = !!(effect.area || effect.smoke || effect.hazard);
    if (!(reach > EPS) && !decoy && !barricade && !throwable) return [];
    const out = [];
    if ((decoy&&!decoy.reach)||barricade) {
      const mine = cellOf(grid, actor.x, actor.z);
      for (const [di, dj] of NEIGHBOURS) {
        const i = mine.i + di, j = mine.j + dj;
        if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
        if (grid.blocked[j * grid.w + i]) continue;
        if (isCellOccupied(i, j, actor.id)) continue;
        out.push({ i, j });
      }
    }
    if(decoy&&num(decoy.reach)>0){
      for(let j=0;j<grid.h;j++)for(let i=0;i<grid.w;i++){const cell={i,j};if(grid.blocked[cellIndex(cell)]||isCellOccupied(i,j,actor.id))continue;const point=centreOfCell(cell);if(dist(actor,point)<=decoy.reach+EPS&&losAllows(actor,point))out.push(cell);}
    }
    if (reach > EPS) {
      for (let j = 0; j < grid.h; j++) {
        for (let i = 0; i < grid.w; i++) {
          const cell = { i, j };
          if (out.some(c => c.i === i && c.j === j)) continue;
          if (grid.blocked[cellIndex(cell)]) continue;
          if (isCellOccupied(i, j, actor.id)) continue;
          const centre = centreOfCell(cell);
          if (dist(actor, centre) > reach + EPS) continue;
          if (!lineClearFor(actor,actor,centre,!!effect.dashDamage)) continue;
          out.push(cell);
        }
      }
    }
    /* бросок (граната, дымовая шашка, опасная зона): любая свободная клетка
       в дальности способности - через стену бросок идёт по дуге */
    if (effect.area || effect.smoke || effect.hazard) {
      const range = adjustedAbilityRange(actor,ability,6);
      for (let j = 0; j < grid.h; j++) {
        for (let i = 0; i < grid.w; i++) {
          if (out.some(c => c.i === i && c.j === j)) continue;
          if (grid.blocked[j * grid.w + i]) continue;
          const centre = centreOfCell({ i, j });
          if (dist(actor, centre) > range + EPS) continue;
          out.push({ i, j });
        }
      }
    }
    return out;
  }

  /* Свободная клетка рядом с юнитом — куда встать рывком: у врага нет выбора
     клетки, он едет к ближайшему герою, но не в него самого. */
  function freeCellNear(actor, target) {
    if (!grid || !target) return null;
    const cell = cellOf(grid, target.x, target.z);
    let best = null;
    for (const [di, dj] of NEIGHBOURS) {
      const i = cell.i + di, j = cell.j + dj;
      if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
      if (grid.blocked[j * grid.w + i]) continue;
      if (isCellOccupied(i, j, actor.id)) continue;
      const centre = centreOfCell({ i, j });
      const gap = dist(actor, centre);
      if (!best || gap < best.gap) best = { gap, centre };
    }
    return best ? best.centre : null;
  }

  function armorOf(target) {
    const armor = armorsData[target.armorId];
    const base = armor && typeof armor === 'object' ? armor : { def: 0, dr: 0 };
    const gearDef = num(target.baseDefense)+num(target.gearDef);
    const gs=gearRuntime(target);
    const half=effectOf(target,'below_half_hp_dr');
    const gearDr = num(target.gearDr)+(effectOf(target,'stack_dr_after_hits')?num(gs.drStacks):0)+(effectOf(target,'after_heal_dr')?num(gs.healDr):0)+(half&&target.maxHp>0&&target.hp/target.maxHp*100<half.thresholdPercent?num(half.value):0);
    if (gearDef === 0 && gearDr === 0) return base;
    return { ...base, def: num(base.def) + gearDef, dr: num(base.dr) + gearDr };
  }

  /* Тип урона удара: свой тип способности главнее типа оружия; если нет ни
     того, ни другого — rules.defaultDamageType (кинетика из данных). */
  function damageTypeOf(effect, weapon) {
    return classNameOf(effect && effect.damageType)
      || classNameOf(weapon && weapon.damageType)
      || classNameOf(rules.defaultDamageType);
  }

  /* Множитель сопротивления: resist цели × resist её брони по типу урона.
     Нет записи или не число — 1; отрицательный множитель не лечил бы ударом. */
  function resistMultiplier(target, armor, type) {
    if (!type) return 1;
    const own = target && target.resist && typeof target.resist === 'object' ? target.resist : null;
    const gear = armor && armor.resist && typeof armor.resist === 'object' ? armor.resist : null;
    const pick = (map) => {
      if (!map) return 1;
      const value = map[type];
      return Number.isFinite(value) && value >= 0 ? value : 1;
    };
    return pick(own) * pick(gear);
  }

  /* Сумма def статусов цели (exposed −2): снижает DC попадания, как и def
     брони; статус один на id, штрафы не складываются */
  function inspectUnit(id) {
    const target=unit(id);
    if(!target||target.dead||target.observed===false)return null;
    const armor=armorOf(target);
    const weapons=[];
    const main=weaponOf(target,'handR');
    if(main)weapons.push({slot:'handR',id:main.id,name:main.name||null,dice:main.dice||null,bonus:num(main.bonus),accuracy:num(main.acc),range:num(main.range),damageType:damageTypeOf({},main)});
    if(target.weapons?.handL&&target.weapons.handL!==target.weapons.handR&&weaponsData[target.weapons.handL]){
      const w=weaponsData[target.weapons.handL];weapons.push({slot:'handL',id:target.weapons.handL,name:w.name||null,dice:w.dice||null,bonus:num(w.bonus),accuracy:num(w.acc),range:num(w.range),damageType:damageTypeOf({},w),reserve:true});
    }
    return {
      id:target.id,level:target.level??null,attrs:{...target.attrs},targetClass:unitClass(target),cls:target.cls||null,
      armorId:target.armorId||'none',baseDefense:num(target.baseDefense),armorDef:num(armor.def),statusDef:statusDefOf(target),
      defense:num(rules.hitBase)+num(armor.def)+statusDefOf(target),dr:num(armor.dr),
      resist:Object.fromEntries(RESIST_TYPES.map(type=>[type,Math.round((1-resistMultiplier(target,armor,type))*100)])),
      weapons,gear:clone(target.gear||{}),
      sets:Object.entries(target.equipmentSets||{}).filter(([,v])=>v&&v.count>0).map(([id,v])=>({id,count:v.count,activeThresholds:[...(v.activeThresholds||[])],disabled:!!v.disabled})),
      items:Object.fromEntries(Object.entries(target.items||{}).filter(([,n])=>Number.isFinite(n)&&n>0)),
      cooldowns:{...target.cooldowns},drone:target.drone?clone(target.drone):null,droneChassis:target.droneChassis||null
    };
  }

  function statusDefOf(target) {
    let total = 0;
    for (const status of Array.isArray(target.statuses) ? target.statuses : []) {
      const def = statusesData[status.id];
      if (def && Number.isFinite(def.def)) total += num(def.def);
    }
    return total;
  }

  function statusOf(target, id) {
    if (!target || !Array.isArray(target.statuses)) return null;
    return target.statuses.find(s => s.id === id) || null;
  }

  /* Снимок действующих статусов для карточек: id и остаток ходов.
     Истёкшие (turns <= 0) не показываем; порядок наложения сохраняем. */
  function statusSnapshot(target) {
    return (Array.isArray(target.statuses) ? target.statuses : [])
      .filter(status => status && status.id && num(status.turns) > 0)
      .map(({ id, turns }) => ({ id, turns }));
  }

  function statusTurns(id, effect) {
    if (effect && Number.isFinite(effect.duration) && effect.duration > 0) return effect.duration;
    const data = statusesData[id];
    return data && Number.isFinite(data.turns) && data.turns > 0 ? data.turns : 1;
  }

  /* Класс цели статуса: у героя — hero.targetClass (organic), у врага —
     enemies.<тип>.targetClass (override расстановки уже влит в stats). Юнит
     из старого снапшота без поля ищет класс по герою/типу. */
  function unitClass(target) {
    if (!target) return null;
    const own = classNameOf(target.targetClass);
    if (own) return own;
    if (target.kind === 'hero') return classNameOf(heroData.targetClass);
    const type = target.type ? enemyTypes[target.type] : null;
    return type ? classNameOf(type.targetClass) : null;
  }

  /* Статус с targetClass ложится только на свой класс цели: bleeding/toxin —
     органика, overloaded — механика; статус без targetClass — на любую цель. */
  function statusFits(target, id) {
    const def = statusesData[id];
    const needed = def && typeof def === 'object' ? classNameOf(def.targetClass) : null;
    return !needed || unitClass(target) === needed;
  }

  /* Положительные статусы: снятие статуса не должно лечить. Всё прочее
     считается негативным (метка, страх, провокация тоже вредят цели). */
  const POSITIVE_STATUSES = new Set(['aimed', 'stim', 'inspired', 'scout', 'overwatch', 'projection','adrenaline','intercepted','bastion','drone_therapy','drone_scout','battle_ready']);

  function cleanseStatus(target, count) {
    const list = Array.isArray(target && target.statuses) ? target.statuses : [];
    let left = Math.max(0, Math.floor(num(count, 1)));
    const kept = [];
    for (const status of list) {
      if (left > 0 && status && !POSITIVE_STATUSES.has(status.id)) { if(status.id==='hacked'&&status.originalSide)target.side=status.originalSide; left -= 1; continue; }
      kept.push(status);
    }
    const removed = list.length - kept.length;
    if (target) target.statuses = kept;
    return removed;
  }

  /* A combination triggers on the newly applied missing component. Existing
     active pairs are not refreshed by ordinary attacks or status stacks. */
  function activateStatusCombos(target, addedId, source, breakdown) {
    if (!target || target.dead || target.downed) return;
    const active = id => { const st=statusOf(target,id); return st && num(st.turns)>0; };
    for (const rule of statusCombosData) {
      if (!rule || !rule.effect || (rule.a!==addedId && rule.b!==addedId)) continue;
      if (!active(rule.a) || !active(rule.b)) continue;
      const resultId=rule.effect.status;
      if (typeof resultId!=='string' || !statusesData[resultId] || !statusFits(target,resultId)) continue;
      const result=addStatus(target,resultId,statusTurns(resultId,rule.effect),null,source,breakdown,false);
      if (!result) continue;
      if (rule.effect.autoCrit===true) result.autoCritReady=true;
      const lines=[`combo ${rule.a}+${rule.b}${rule.effect.autoCrit===true?' auto-crit':''}`,`${target.id}: status ${resultId}`];
      const owner=source&&unit(source), bonus=effectOf(owner,'negative_status_combo_extra_damage');
      if(bonus&&owner.side!==target.side&&!target.dead&&!target.downed)applyDamage(target,num(rollSpec(bonus.dice,rng)),lines,false,owner);
      if (Array.isArray(breakdown)) breakdown.push(...lines);
      else pushLog(lines);
    }
    for(const rule of combat?.positiveStatusCombos||[]){
      if((rule.a!==addedId&&rule.b!==addedId)||!active(rule.a)||!active(rule.b))continue;
      const effect=rule.effect||{},lines=[`combo-positive ${rule.name}`];
      if(effect.status&&statusesData[effect.status])addStatus(target,effect.status,statusTurns(effect.status,effect),null,source,lines,false);
      if(effect.extraReaction){const ow=statusOf(target,'overwatch');if(ow)ow.value=num(ow.value)+num(effect.extraReaction);}
      if(effect.cleanse){const removed=cleanseStatus(target,effect.cleanse);lines.push(`${target.id}: cleanse ${removed}`);}
      if(effect.healPct){const amount=Math.ceil(target.maxHp*effect.healPct),before=target.hp;target.hp=Math.min(target.maxHp,target.hp+amount);gearHealing(target,target,before,false);lines.push(`${target.id}: heal ${amount} hp ${before} -> ${target.hp}`);}
      if(Array.isArray(breakdown))breakdown.push(...lines);else pushLog(lines);
    }
  }

  function addStatus(target, id, turns, value, source, breakdown, triggerCombos=true, gearProc=true) {
    if (!statusFits(target, id)) return null;
    if(!statusOf(target,id)&&!(target.supportImmunityUsed)&&units.some(u=>{const e=talentEffect(u,'support').allyStatusImmunity;return u!==target&&!u.dead&&!u.downed&&!u.inVent&&u.side===target.side&&e?.statuses.includes(id)&&dist(u,target)<=e.radius+EPS;})){target.supportImmunityUsed=true;const line=`${target.id}: talent support blocks ${id}`;if(Array.isArray(breakdown))breakdown.push(line);else pushLog([line]);return null;}
    const owner=source&&unit(source);
    const negative=!POSITIVE_STATUSES.has(id);
    const hostile=owner&&owner.side!==target.side&&negative;
    const ownerState=hostile?gearRuntime(owner):null;
    if(negative){
      const incoming={burning:'incoming_burning_duration',toxin:'incoming_toxin_duration',bleeding:'incoming_bleeding_duration'}[id];
      const selfDot=effectOf(target,'dot_duration_self');
      turns=Math.max(1,num(turns,1)+(incoming?effectValue(target,incoming):0)+(selfDot?.incoming?.includes(id)?num(selfDot.value):0));
      if(hostile&&triggerCombos&&gearProc){
        const first=effectOf(owner,'first_negative_status_duration');
        if(first&&!ownerState.firstNegative&&!first.excludes?.includes(id)){turns+=num(first.value);ownerState.firstNegative=true;}
        const direct=effectOf(owner,'direct_dot_duration');
        if(direct?.statuses?.includes(id))turns+=num(direct.value);
      }
    }
    const existing = statusOf(target, id);
    const wasActive=!!existing && num(existing.turns)>0;
    const finish=status=>{
      if(hostile&&gearProc&&triggerCombos&&id==='overloaded'&&effectOf(owner,'first_overload_ap_penalty')&&!ownerState.overloadUsed){ownerState.overloadUsed=true;target.apDebt=num(target.apDebt)+effectValue(owner,'first_overload_ap_penalty');}
      if(triggerCombos&&!wasActive&&num(status.turns)>0)activateStatusCombos(target,id,source,breakdown);
      if(hostile&&triggerCombos&&gearProc&&!target.dead&&!target.downed){
        const tick=effectOf(owner,'first_direct_dot_extra_tick');
        if(tick?.statuses?.includes(id)&&!ownerState.firstDirectDot){
          ownerState.firstDirectDot=true;
          const reduction=effectOf(target,'dot_tick_damage_reduction');
          const dmg=Math.max(0,-num(statusesData[id]?.hpPerTurn)*Math.max(1,num(status.value,1))-(reduction?.statuses?.includes(id)?num(reduction.value):0));
          if(dmg>0)applyDamage(target,dmg,Array.isArray(breakdown)?breakdown:[],false,owner);
        }
        const extra=effectOf(owner,'first_negative_status_extra_missing_combo_component');
        if(extra&&!ownerState.firstComboExtra&&!target.dead&&!target.downed){
          ownerState.firstComboExtra=true;
          const partners=[...new Set(statusCombosData.filter(r=>r.a===id||r.b===id).map(r=>r.a===id?r.b:r.a))].filter(partner=>!statusOf(target,partner)&&statusFits(target,partner));
          if(partners.length){
            const partner=partners[Math.min(partners.length-1,Math.floor(rng()*partners.length))];
            addStatus(target,partner,num(extra.duration,1),null,source,breakdown,true,false);
          }
        }
      }
      return status;
    };
    const statusDef = statusesData[id];
    /* stack: add - наложения складываются до maxStacks (кровотечение 1→3):
       тик урона умножается на число наложений */
    if (existing && statusDef && statusDef.stack === 'add') {
      const cap = Number.isFinite(statusDef.maxStacks) ? statusDef.maxStacks : Number.POSITIVE_INFINITY;
      const step = Number.isFinite(value) ? value : 1;
      existing.value = Math.min(cap, num(existing.value, 1) + step);
      existing.turns = Math.max(num(existing.turns), num(turns));
      if (source && !existing.source) existing.source = source;
      return finish(existing);
    }
    /* stack: refresh — статус один на id: повторное наложение поднимает turns
       до максимума из текущего и нового, штрафы не складываются */
    if (existing) {
      existing.turns = Math.max(num(existing.turns), num(turns));
      if (Number.isFinite(value)) existing.value = value;
      if (source && !existing.source) existing.source = source;
      return finish(existing);
    }
    const status = { id, turns: num(turns, 1), value: Number.isFinite(value) ? value : null };
    if (statusDef && statusDef.stack === 'add' && !Number.isFinite(status.value)) status.value = 1;
    if (source) status.source = source;
    if (!Array.isArray(target.statuses)) target.statuses = [];
    target.statuses.push(status);
    /* немедленная и отложенная цена статуса (адреналин): apNow — сейчас,
       apNext — долг к началу следующего своего хода */
    const def = statusesData[id];
    if (def && Number.isFinite(def.apNow)) target.ap = num(target.ap) + def.apNow;
    if (def && Number.isFinite(def.apNext)) target.apDebt = num(target.apDebt) + def.apNext;
    return finish(status);
  }

  const tacticalSight=Math.max(0,num(opts.sightRange));
  /* roomExplored: известные геометрия помечается explored, но видимость
     юнитов по-прежнему считается по радиусу и LOS. */
  const roomExplored=opts.roomExplored===true;
  const explored=roomExplored&&grid?new Uint8Array(grid.w*grid.h):null;
  // Exploration mode already displays the whole room before combat starts.
  // Only the caller with that knowledge may seed it; tactical sight remains unchanged.
  const initiallyKnown=!!explored&&opts.roomInitiallyKnown===true;
  if(initiallyKnown)explored.fill(1);
  const partySightRange=h=>tacticalSight+num(statusOf(h,'drone_scout')?.value)+effectValue(h,'observe_range');
  const partySightObserver=h=>h.kind==='hero'&&h.side==='party'&&!h.dead&&!h.downed&&!h.inVent;
  // Tactical observation continuity lasts only while the actual pre-battle
  // target and at least one of its clear observers remain in their entry cells.
  const entryObservation=new Map();
  const cellKey=p=>{
    if(!grid||!Number.isFinite(p?.x)||!Number.isFinite(p?.z))return null;
    // Observation provenance must be inside the actual room, not clamped to an edge or ceil-padded cell.
    if(p.x<grid.x0||p.z<grid.z0||p.x>=grid.x0+rect.w||p.z>=grid.z0+rect.d)return null;
    const c=cellOf(grid,p.x,p.z);
    return c&&c.i>=0&&c.i<grid.w&&c.j>=0&&c.j<grid.h?c.j*grid.w+c.i:null;
  };
  if(initiallyKnown&&Array.isArray(opts.initiallyObserved))for(const row of opts.initiallyObserved){
    const target=unit(row?.id),cell=cellKey(row?.position);
    if(!target||!isFoe(target,{side:'party'})||cell===null||cell!==cellKey(target))continue;
    const observers=new Map();
    for(const seen of Array.isArray(row.observers)?row.observers:[]){
      const h=unit(seen?.id),c=cellKey(seen?.position);
      if(h&&partySightObserver(h)&&c!==null&&c===cellKey(h)&&lineOfSight(grid,h.x,h.z,target.x,target.z,0))observers.set(h.id,c);
    }
    if(observers.size)entryObservation.set(target.id,{cell,observers});
  }
  function visibleAtEntry(target){
    const seen=entryObservation.get(target?.id);if(!seen)return false;
    if(target.inVent||target.escaped||!isFoe(target,{side:'party'})||cellKey(target)!==seen.cell){entryObservation.delete(target.id);return false;}
    for(const [id,c] of seen.observers){
      const h=unit(id);
      if(!h||!partySightObserver(h)||cellKey(h)!==c||!lineOfSight(grid,h.x,h.z,target.x,target.z,0))seen.observers.delete(id);
    }
    if(!seen.observers.size){entryObservation.delete(target.id);return false;}
    return true;
  }
  function pruneEntryObservations(){
    for(const id of entryObservation.keys())visibleAtEntry(unit(id));
  }
  let sightGrid=null,sightKey=null,sightMask=null;
  // A render query, not a change to combat visibility. Recalculate only when
  // observer cells, sight modifiers, smoke or grid change.
  function visibilityCells(){
    if(!grid||!tacticalSight)return null;
    const observers=units.filter(partySightObserver);
    const reveals=units.filter(u=>u.side!=='party'&&!u.inVent&&!u.escaped&&(visibleAtEntry(u)||(!u.dead&&(u.seenAttackRound===round||(()=>{const track=statusOf(u,'drone_tracking'),source=track&&unit(track.source);return !!(track&&source?.side==='party'&&!source.dead&&!source.downed);})()))));
    const key=JSON.stringify([observers.map(h=>[h.x,h.z,partySightRange(h)]),[...smoke.keys()].sort((a,b)=>a-b),reveals.map(u=>[u.x,u.z])]);
    if(sightGrid===grid&&sightKey===key&&sightMask)return sightMask;
    const visible=new Uint8Array(grid.w*grid.h);
    for(const h of observers){
      const c=cellOf(grid,h.x,h.z),distance=partySightRange(h),radius=Math.ceil(distance/grid.cell);
      for(let j=Math.max(0,c.j-radius);j<=Math.min(grid.h-1,c.j+radius);j++){
        for(let i=Math.max(0,c.i-radius);i<=Math.min(grid.w-1,c.i+radius);i++){
          const index=j*grid.w+i;if(visible[index])continue;
          const point=centreOfCell({i,j});
          if(Math.hypot(i-c.i,j-c.j)*grid.cell<=distance+EPS&&losAllows(h,point))visible[index]=1;
        }
      }
    }
    for(const u of reveals){const c=cellOf(grid,u.x,u.z);if(c.i>=0&&c.i<grid.w&&c.j>=0&&c.j<grid.h)visible[c.j*grid.w+c.i]=1;}
    if(explored)for(let index=0;index<visible.length;index++)if(visible[index])explored[index]=1;
    const hidden=[];for(let j=0;j<grid.h;j++)for(let i=0;i<grid.w;i++){const index=j*grid.w+i;if(!visible[index]&&( !(explored&&explored[index]) ))hidden.push({i,j});}
    // Known geometry remains legible; the renderer may mark non-observed cells
    // with a lighter veil without exposing units, targeting or field effects.
    const obscured=initiallyKnown?[]:null;
    if(obscured)for(let j=0;j<grid.h;j++)for(let i=0;i<grid.w;i++)if(!visible[j*grid.w+i])obscured.push({i,j});
    sightGrid=grid;sightKey=key;sightMask={visible,hidden,...(obscured?{obscured}: {})};return sightMask;
  }

  function visibleToParty(target){
    if(target?.escaped)return false;
    if(!target||isCivilian(target)||target.side==='party'||!tacticalSight)return true;
    if(target.inVent){visibleAtEntry(target);return false;}
    if(visibleAtEntry(target))return true;
    const track=statusOf(target,'drone_tracking'),source=track&&unit(track.source);
    if(track&&source?.side==='party'&&!source.dead&&!source.downed)return true;
    if(target.seenAttackRound===round)return true;
    return units.some(h=>partySightObserver(h)&&cellDistance(h,target)<=partySightRange(h)+EPS&&losAllows(h,target));
  }
  function refreshPartyVisibility(){for(const u of units)u.observed=visibleToParty(u);}
  function abilityDefinition(id, actor) {
    if (typeof id !== 'string' || !id) return null;
    const own = actor && actor.kind === 'hero' ? abilitiesData[id] : enemyAbilitiesData[id];
    const other = actor && actor.kind === 'hero' ? enemyAbilitiesData[id] : abilitiesData[id];
    const found = own || other || null;
    const resolved=found?.drone?droneAbility(id,actor,found):(found && typeof found === 'object' ? resolveClassAbility(found,actor,combat) : null);
    return comboAbilityCost(resolved,actor,combat);
  }

  function weaponOf(actor, slot) {
    const withRange=(w)=>w?{...w,range:num(w.range)+effectValue(actor,'weapon_range')+(!actor.movedThisTurn?effectValue(actor,'weapon_range_stationary'):0)}:null;
    if(actor.weaponMode==='reserve'){if(slot==='handL')return null;const id=actor.weapons?.handR,def=id&&weaponsData[id];return def?withRange({id,...def}):null;}
    const wanted = slot === 'handL' ? 'handL' : 'handR';
    const other = wanted === 'handR' ? 'handL' : 'handR';
    const id = actor.weapons && actor.weapons[wanted]
      ? actor.weapons[wanted]
      : (actor.weapons && actor.weapons[other] ? actor.weapons[other] : null);
    const data = id ? weaponsData[id] : null;
    if (data && typeof data === 'object') return withRange(Object.assign({ id }, data));
    if (actor.natural) return Object.assign({}, actor.natural);
    return null;
  }

  /* Лучшая дальность стрелкового оружия в руках: ближнее не считается. */
  function activeWeaponRange(actor) {
    const key=actor.weapons?.handR||(actor.weaponMode==='reserve'?null:actor.weapons?.handL);
    return key&&weaponsData[key]?Math.max(0,num(weaponOf(actor,'handR')?.range)):0;
  }

  function maxShotRange(actor) {
    const cellM = grid ? grid.cell : num(rules.gridCellM, 1);
    let max = 0;
    for (const hand of ['handL', 'handR']) {
      const weapon = weaponOf(actor, hand);
      if (!weapon || isMeleeAttack(weapon, null, cellM)) continue;
      max = Math.max(max, num(weapon.range));
    }
    return max;
  }

  /* Ближнее оружие в руках: им бьёт атака по возможности. */
  function meleeAttackOf(actor, cellM) {
    for (const hand of ['handL', 'handR']) {
      const weapon = weaponOf(actor, hand);
      if (weapon && isMeleeAttack(weapon, null, cellM)) return { hand, weapon };
    }
    return null;
  }

  /* Соседние клетки по восьми направлениям. */
  function adjacentTo(a, b) {
    if (!a || !b) return false;
    if (!grid) return cellDistance(a, b) <= num(rules.gridCellM, 1) + EPS;
    const ca = cellOf(grid, a.x, a.z), cb = cellOf(grid, b.x, b.z);
    return Math.max(Math.abs(ca.i - cb.i), Math.abs(ca.j - cb.j)) <= 1
      && !(ca.i === cb.i && ca.j === cb.j);
  }

  /* Реакция по возможности: mode 'leave' — уход из соседства, 'attack' —
     атака рядом. Одна реакция за раунд на юнита, без траты ОД. */
  function beginTalentMove(mover){mover.talentMoveProtected=!!talentEffect(mover,'airlock').firstMoveNoReaction&&!mover.airlockUsed;if(mover.talentMoveProtected)mover.airlockUsed=true;}
  function opportunityAttacks(mover, from, mode, exceptId, options) {
    if(mode==='leave'&&mover?.talentMoveProtected)return [];
    if (!mover || mover.dead || mover.downed || isOver()) return [];
    const events = [];
    const cellM = grid ? grid.cell : num(rules.gridCellM, 1);
    for (const watcher of units) {
      if (!watcher || watcher.dead || watcher.downed || watcher.inVent || watcher.id === mover.id) continue;
      if (exceptId && watcher.id === exceptId) continue;
      if (!isFoe(watcher,mover)) continue;
      if (num(watcher.reactionRound) === round) continue;
      if (statusOf(watcher, 'stunned') || statusOf(watcher, 'pinned')) continue;
      const melee = meleeAttackOf(watcher, cellM);
      if (!melee) continue;
      const isNear = adjacentTo(watcher, mover);
      const wasNear = from ? adjacentTo(watcher, from) : isNear;
      if (mode === 'leave' ? !(wasNear && !isNear) : !isNear) continue;
      const shot = resolveAttack(watcher.id, mover.id,
        {
          weaponSlot: melee.hand,
          opportunity: true,movementReaction:mode==='leave',
          ignoreCover: options && options.ignoreCover === true
        }, true);
      if (shot.ok) {
        watcher.reactionRound = round;
        events.push(Object.assign({}, shot, { watcherId: watcher.id, targetId: mover.id }));
      }
      if (mover.dead || mover.downed) break;
    }
    return events;
  }

  /* Подавление: действие подавленного юнита провоцирует ответ наблюдателя.
     Одна реакция: статус снимается до выстрела. */
  function suppressedReaction(mover, exceptId, options) {
    if(mover?.talentMoveProtected)return;
    if (!mover || mover.dead || mover.downed || isOver()) return;
    const status = statusOf(mover, 'suppressed');
    if (!status || !status.source) return;
    const source = unit(status.source);
    mover.statuses = mover.statuses.filter(s => s !== status);
    if (!source || source.dead || source.downed || source.id === exceptId) return;
    if (!losAllows(source, mover)) return;
    let slot = 'handR';
    let reach = 0;
    for (const hand of ['handL', 'handR']) {
      const weapon = weaponOf(source, hand);
      if (weapon && num(weapon.range) > reach) { reach = num(weapon.range); slot = hand; }
    }
    if (!(reach > 0) || cellDistance(source, mover) > reach + EPS) return;
    resolveAttack(source.id, mover.id, {
      weaponSlot: slot,
      opportunity: true,
      ignoreCover: options && options.ignoreCover === true
    }, true);
  }

  /* Толчок: цель отлетает от источника по прямой. Столкновение со стеной,
     укрытием или юнитом даёт урон обоим; дезориентация только при
     столкновении. Принудительное движение провоцирует реакции, кроме самого
     источника толчка. Возвращает { id, from, to, steps, hit } или null. */
  function pushUnit(target, pusher, maxCells, impactDice, breakdown) {
    if (!target || target.dead || target.downed || target.kind === 'decoy') return null;
    if(statusOf(target,'bastion')){breakdown?.push(`${target.id}: push blocked`);return null;}
    if((target.anchorUses||0)<num(talentEffect(target,'anchor').forcedMoveImmunityUses)){target.anchorUses=(target.anchorUses||0)+1;breakdown?.push(`${target.id}: talent anchor`);return null;}
    if (!grid || !pusher || !(maxCells > 0)) return null;
    maxCells+=Math.floor(effectValue(pusher,'shove_push_distance')/num(grid.cell,1));
    const from = { x: target.x, z: target.z };
    const start = cellOf(grid, target.x, target.z);
    const origin = cellOf(grid, pusher.x, pusher.z);
    const di = Math.sign(start.i - origin.i);
    const dj = Math.sign(start.j - origin.j);
    if (!di && !dj) return null;
    let last = { ...from };
    let steps = 0;
    let hit = null;
    let hitUnit = null;
    const route = [];
    for (let n = 1; n <= maxCells; n += 1) {
      const i = start.i + di * n, j = start.j + dj * n;
      if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) { hit = 'wall'; break; }
      const index = j * grid.w + i;
      if (grid.blocked[index]) { hit = 'wall'; break; }
      const otherId = occupied.get(index);
      if (otherId && otherId !== target.id) { hit = 'unit'; hitUnit = unit(otherId); break; }
      last = centreOfCell({ i, j });
      route.push({ x: last.x, z: last.z });
      steps += 1;
    }
    if (steps > 0) {
      target.lastFrom = from;
      target.x = last.x;
      target.z = last.z;
      setMovePath(target, route, last, from);
      refreshOccupancy();
      breakdown.push(`${target.id}: pushed ${steps} cell(s)`);
    } else {
      breakdown.push(`${target.id}: push blocked`);
    }
    if (hit) {
      const extra=effectOf(pusher,'shove_collision_damage');
      const impact = (impactDice ? Math.max(0, num(rollSpec(impactDice, rng))) : 0)+(extra?Math.max(0,num(rollSpec(extra.dice,rng))):0);
      if (impact > 0) {
        applyDamage(target, impact, breakdown,false,pusher);
        if (hitUnit) applyDamage(hitUnit, impact, breakdown,false,pusher);
      }
      addStatus(target, 'disoriented', 1);
      breakdown.push(`${target.id}: hit ${hit}${hitUnit ? ' ' + hitUnit.id : ''}, disoriented`);
    }
    opportunityAttacks(target, from, 'leave', pusher.id, { ignoreCover: true });
    suppressedReaction(target, pusher.id, { ignoreCover: true });
    /* оттолкнули в огонь/пар — среда бьёт */
    const hazardLines = [];
    hazardDamage(target, hazardLines);
    breakdown.push(...hazardLines);
    if(steps>0||hit)gearRuntime(pusher).shoved=true;
    return { id: target.id, from, to: { x: target.x, z: target.z }, steps, hit };
  }

  /* ── проверки действий ── */
  function guardActor(actor) {
    if (!actor) return 'no-unit';
    if (isOver()) return 'over';
    if (actor.dead) return 'dead';
    if (actor.downed) return 'downed';
    if (actor.escaped||actor.inVent) return 'in-vent';
    if (actor.waitPending) return 'acted';
    if (!current() || current().id !== actor.id) return 'not-turn';
    return null;
  }

  /* Стрелок реакции (опорный огонь) бьёт вне своего хода: проверяем только
     то, что он в строю и бой идёт, — очередь хода здесь не при чём. */
  function guardReactionActor(actor) {
    if (!actor) return 'no-unit';
    if (isOver()) return 'over';
    if (actor.dead) return 'dead';
    if (actor.downed) return 'downed';
    return null;
  }

  function isOver() {
    if (fled) return 'fled';
    // Downed allies remain revivable only while another playable hero is
    // standing. An entirely incapacitated party cannot act or revive itself.
    const heroesStanding = units.some(u => u.kind === 'hero' && !u.dead && !u.downed && u.hp > 0);
    if (!heroesStanding) return 'defeat';
    const enemiesAlive = units.some(u => u.kind === 'enemy' && !u.dead);
    if (!enemiesAlive) return 'victory';
    return null;
  }

  /* ── ход ── */
  function tickCooldowns(target) {
    for (const id of Object.keys(target.cooldowns || {})) {
      target.cooldowns[id] = Math.max(0, num(target.cooldowns[id]) - 1);
    }
  }

  /* Статусы убывают в конце хода владельца: статус, наложенный врагом с
     turns=1, действует на цель весь её следующий ход и снимается после. */
  function tickStatuses(target) {
    if (!Array.isArray(target.statuses) || target.statuses.length === 0) return;
    const lines = [];
    const keep = [];
    for (const status of target.statuses) {
      if(statusesData[status.id]?.expireAtSourceStart){const caster=unit(status.source);if(caster&&!caster.dead&&!caster.downed){keep.push(status);continue;}}
      status.turns = num(status.turns) - 1;
      if (status.turns > 0) keep.push(status);
      else {
        /* взлом кончился: юнит возвращается на свою сторону */
        if (status.id === 'hacked' && status.originalSide) target.side = status.originalSide;
        lines.push(`${target.id}: status ${status.id} ends`);
      }
    }
    target.statuses = keep;
    if (lines.length > 0) pushLog(lines);
  }

  /* hpPerTurn (bleeding, toxin): в начале хода владельца снять HP, не ниже
     нуля; ноль — обычный applyDamage (герой ложится, враг погибает). tick
     статуса — startOfTargetTurn; статус с другим tick HP в начале хода не
     трогает. Строки уходят в общий журнал хода (lines). */
  function statusTurnDamage(target, lines) {
    if (!Array.isArray(target.statuses) || target.statuses.length === 0) return;
    for (const status of target.statuses.slice()) {
      const def = statusesData[status.id];
      if (!def || !Number.isFinite(def.hpPerTurn)) continue;
      if (typeof def.tick === 'string' && def.tick !== 'startOfTargetTurn') continue;
      const stacks = Number.isFinite(status.value) ? Math.max(1, status.value) : 1;
      const reduction=effectOf(target,'dot_tick_damage_reduction');
      const amount = Math.max(0,-num(def.hpPerTurn) * stacks-(status.id==='bleeding'?num(talentEffect(target,'hardening').bleedingDamageReduction):0)-(reduction?.statuses?.includes(status.id)?num(reduction.value):0));
      if (!(amount > 0) || target.hp <= 0) continue;
      applyDamage(target, amount, lines);
    }
  }

  function startTurn(target) {
    for(const bearer of units) {
      if(!Array.isArray(bearer.statuses))continue;
      const ended=bearer.statuses.filter(st=>statusesData[st.id]?.expireAtSourceStart&&st.source===target.id);
      bearer.statuses=bearer.statuses.filter(st=>!ended.includes(st));
      if(ended.length)pushLog(ended.map(st=>`${bearer.id}: status ${st.id} ends`));
    }
    target.ap = num(target.apMax)+Math.max(0,num(target.nextApBonus))+(round===1&&!target.firstRoundTalentApplied?num(talentEffect(target,"signal").firstRoundAp):0);
    resetGearTurn(target);
    target.firstRoundTalentApplied=true;target.attackedThisTurn=false;target.triageUsed=false;target.talentMoveProtected=false;
    target.droneFirstAttackUsed=false;target.droneReserveUsed=false;target.droneUses={};target.dronePending={};target.droneDoubleIds=[];
    const droneLines=[];
    if(droneHas(target,'medic')){const negative=(target.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id));if(negative.length&&rng()<0.5){const st=negative[Math.min(negative.length-1,Math.floor(rng()*negative.length))];st.turns--;if(st.turns<=0){target.statuses=target.statuses.filter(x=>x!==st);if(st.id==='hacked'&&st.originalSide)target.side=st.originalSide;}droneLines.push(`${target.id}: drone mika ${st.id}`);}}
    const therapy=statusOf(target,'drone_therapy');if(therapy&&!target.downed){const before=target.hp;target.hp=Math.min(target.maxHp,target.hp+num(therapy.value));gearHealing(target,target,before,false);droneLines.push(`${target.id}: heal ${therapy.value} hp ${before} -> ${target.hp}`);}if(droneLines.length)pushLog(droneLines);
    target.nextApBonus=0;target.firstMoveReactionUsed=false;target.firstLongRangeUsed=false;
    /* выход из вентиляции: в свой ход юнит появляется на парной клетке */
    if (target.inVent && grid) {
      const out = centreOfCell(target.inVent);
      target.lastFrom = { x: target.x, z: target.z };
      target.x = out.x;
      target.z = out.z;
      target.inVent = null;
      target.movePath = null;
      target.movedThisTurn = true;
      /* перемещение скачком: вид ставит модель сразу на место, без бега */
      target.teleported = true;
      refreshOccupancy();
      pushLog([`${target.id}: out of vent at ${out.x.toFixed(1)},${out.z.toFixed(1)}`]);
    }
    /* долг адреналина: −2 ОД в следующем своём ходу */
    if (Number.isFinite(target.apDebt) && target.apDebt !== 0) {
      target.ap = Math.max(0, target.ap + target.apDebt);
      target.apDebt = 0;
    }
    target.movedThisTurn = false;
    target.overwatchDone = false;
    /* вентиляцией можно воспользоваться раз за ход: иначе переход туда-обратно */
    target.ventedThisTurn = false;
    /* ap статусов складывается (stim +1, overloaded −1): число наложения —
       value, если оно есть, иначе ap из данных; skipTurn (stunned) забирает
       ход целиком и считается ниже отдельно */
    for (const status of Array.isArray(target.statuses) ? target.statuses : []) {
      const def = statusesData[status.id];
      if (!def || def.skipTurn === true || !Number.isFinite(def.ap)) continue;
      target.ap += Number.isFinite(status.value) ? status.value : num(def.ap);
    }
    const stunned = statusOf(target, 'stunned');
    if (stunned && statusesData.stunned && statusesData.stunned.skipTurn) {
      target.ap = Math.max(0, num(stunned.value, num(statusesData.stunned.ap)));
      const gs=gearRuntime(target), floor=effectOf(target,'stunned_ap_floor');
      if(floor&&!gs.stunFloorUsed){gs.stunFloorUsed=true;target.ap=Math.max(target.ap,num(floor.value));}
    }
    target.ap = Math.max(0, num(target.ap));
    target.actedThisTurn = false;
    /* окружён: в начале хода рядом двое и больше противников */
    const surroundDef = barksData.events && barksData.events.surrounded;
    if (surroundDef) {
      let near = 0;
      const reach = num(rules.gridCellM, 1) * 1.5 + EPS;
      for (const other of units) {
        if (other === target || other.dead || other.downed || !isFoe(other,target)) continue;
        if (Math.hypot(other.x - target.x, other.z - target.z) <= reach) near += 1;
      }
      if (near >= num(surroundDef.enemiesNear, 2)) emitBark(target, 'surrounded');
    }
    const damageLines = [];
    const gs=gearRuntime(target), home=effectOf(target,'low_hp_start_turn_heal_percent');
    if(home&&!gs.homeostatUsed&&!target.downed&&target.hp>0&&target.hp<target.maxHp*num(home.thresholdPercent)/100){gs.homeostatUsed=true;target.hp=Math.min(target.maxHp,target.hp+Math.ceil(target.maxHp*num(home.healPercent)/100));}
    statusTurnDamage(target, damageLines);
    /* опасная клетка под юнитом бьёт в начале его хода */
    hazardDamage(target, damageLines);
    tickCooldowns(target);
    /* строка хода — только если цель в строю: hpPerTurn в начале хода мог
       уложить или убить её (ap 0, слот пропускается в nextTurn), тогда в
       журнале остаются только строки урона и падения */
    const lines = target.downed || target.dead
      ? damageLines
      : [`${target.id}: turn round ${round} ap ${apText(target.ap)}`, ...damageLines];
    pushLog(lines);
  }

  function startFirstTurn() {
    pushLog([`initiative ${queue.join(' > ')}`]);
    if (isOver() === 'defeat') return;
    const first = current();
    if(first&&!first.downed&&!first.dead)startTurn(first);else if(first)nextTurn();
  }

  function nextTurn() {
    if (isOver()) return { ok: false, error: 'over', status: isOver(), round, id: null };
    /* истёкшие голограммы убираются до ходов */
    for (const u of units) {
      if (u.kind !== 'decoy' || u.dead) continue;
      if (round < num(u.expiresRound, Number.POSITIVE_INFINITY)) continue;
      u.dead = true;
      u.hp = 0;
      pushLog([`${u.id}: decoy ends`]);
    }
    const outgoing = current();
    if (outgoing?.waitPending) {
      queue.splice(turnIndex, 1);
      queue.push(outgoing.id);
      turnIndex--;
      outgoing.waitPending = false;
    } else if (outgoing) {outgoing.previousTurnStill=!outgoing.movedThisTurn;for(const [id,cd] of Object.entries(outgoing.dronePending||{}))outgoing.cooldowns[id]=Math.max(num(outgoing.cooldowns[id]),num(cd));outgoing.dronePending={};tickStatuses(outgoing);}
    for (let step = 0; step < queue.length; step++) {
      const terminal = isOver();
      if (terminal) return { ok: false, error: 'over', status: terminal, round, id: null };
      turnIndex += 1;
      if (turnIndex >= queue.length) {
        turnIndex = 0; round += 1; tickFields();
        if(units.some(u=>u.waitedRound===round-1)) queue.sort((a,b) => {const x=unit(a),y=unit(b);return y.initiative-x.initiative || (x.kind!==y.kind ? (x.kind==='hero'?-1:y.kind==='hero'?1:0):0) || x.order-y.order;});
      }
      const next = current();
      if (!next) continue;
      if (next.dead||next.escaped) continue;
      if (next.downed) {
        /* лежащий слот занимает: каждый его ход — минус один до смерти */
        if(num(next.droneStabilized)>0){next.droneStabilized--;next.ap=0;pushLog([`${next.id}: drone stabilized`]);continue;}
        next.downedTurns = num(next.downedTurns) - 1;
        const lines = [`${next.id}: downed, ${next.downedTurns} turns left`];
        if (next.downedTurns <= 0) {
          next.dead = true;
          next.downed = false;
          refreshOccupancy();
          lines.push(`${next.id}: dead`);
        }
        next.ap = 0;
        pushLog(lines);
        continue;
      }
      /* сюрприз: в первом раунде сторона, застигнутая врасплох, пропускает
         свой ход целиком (ОД не выдаются, статусы не тикают) */
      if (round === 1 && surprisedKind && next.kind === surprisedKind && !next.surpriseDone) {
        next.surpriseDone = true;
        next.ap = 0;
        pushLog([`${next.id}: surprised`]);
        continue;
      }
      if (next.waitedRound !== round) startTurn(next);
      pruneEntryObservations();
      // Start-of-turn status/hazard damage can incapacitate the last hero.
      // Do not advance to another actor or begin their turn after defeat.
      const terminalAfterStart = isOver();
      if (terminalAfterStart) return { ok: false, error: 'over', status: terminalAfterStart, round, id: null };
      /* hpPerTurn в начале хода мог уложить/убить: слот пропускается, как
         лежащий (его счётчик тикает на следующем круге очереди) */
      if (next.dead || next.downed) continue;
      return { ok: true, id: next.id, round, ap: next.ap, turnIndex };
    }
    return { ok: false, error: 'no-units', status: isOver(), round, id: null };
  }

  function endTurn(unitId) {
    const target = unit(unitId);
    const guard = guardActor(target);
    if (guard) return { ok: false, error: guard };
    target.ap = 0;
    pushLog([`${target.id}: end turn`]);
    return { ok: true, id: target.id, ap: 0 };
  }

  /* Wait — перенос своего ещё не использованного хода в конец текущего раунда.
     Начало хода уже обработано; при возврате не повторяем его эффекты. */
  function canDelay(unitId) {
    const target = unit(unitId), guard = guardActor(target);
    if (guard) return { ok: false, error: guard };
    if (target.actedThisTurn || target.waitedRound === round) return { ok: false, error: 'acted' };
    if (!queue.slice(turnIndex + 1).some(id => {const u=unit(id); return u&&!u.dead&&!u.downed;}))
      return { ok: false, error: 'no-wait-target' };
    return { ok: true };
  }
  function delay(unitId) {
    const check=canDelay(unitId);
    if(!check.ok) return check;
    const target=unit(unitId);
    target.waitedRound=round;
    target.waitPending=true;
    pushLog([`${target.id}: delay`]);
    return {ok:true,id:target.id,ap:target.ap};
  }
  function committedAction(fn) {
    return (actorId,...args) => {
      const result=fn(actorId,...args);
      if(result?.ok && unit(actorId)) unit(actorId).actedThisTurn=true;
      pruneEntryObservations();
      return result;
    };
  }

  /* ── побег из боя ─────────────────────────────────────────────────────────
     Отряд оторвался: живых врагов нет ближе fleeRadius ни к одному герою и
     никто из врагов не видит героя. Иначе побег превратился бы в телепорт
     из окружения. Живые враги после побега остаются в мире с полным HP:
     бой выбрасывается, а новый собирается из данных заново. */
  function fleeState() {
    const heroes = units.filter(u => u.kind === 'hero' && !u.dead);
    const foes = units.filter(u => u.kind === 'enemy' && !u.dead && !u.downed);
    if (!heroes.length) return { ok: false, reason: 'no-heroes' };
    if (!foes.length) return { ok: false, reason: 'no-enemies' };
    const radius = Math.max(0, num(rules.fleeRadius, 14));
    for (const foe of foes) {
      if (heroes.some(h => Math.hypot(h.x - foe.x, h.z - foe.z) <= Math.max(0,radius-effectValue(h,'escape_distance_reduction')))) {
        return { ok: false, reason: 'too-close' };
      }
      if (heroes.some(h => hasLineOfSight(h.x, h.z, foe.x, foe.z))) {
        return { ok: false, reason: 'seen' };
      }
    }
    return { ok: true, reason: null };
  }

  function commitFlee() {
    fled = true;
    pushLog(['party: fled']);
    return { ok: true, error: null };
  }

  function flee() {
    if (fled) return { ok: false, error: 'over', reason: 'over' };
    const cur = current();
    if (!cur || cur.kind !== 'hero') return { ok: false, error: 'not-turn', reason: 'not-turn' };
    const stateFlee = fleeState();
    if (!stateFlee.ok) return { ok: false, error: 'cannot-flee', reason: stateFlee.reason };
    return commitFlee();
  }

  /* Побег через выход из локации (дверь/лифт/шлюз): дистанцию и линию
     видимости проверяет движок по факту подхода героя к выходу — у самого
     выхода враги обычно и видят, и стоят в радиусе, поэтому обычный flee
     здесь не срабатывал бы. */
  function fleeByExit() {
    if (fled) return { ok: false, error: 'over', reason: 'over' };
    const cur = current();
    if (!cur || cur.kind !== 'hero') return { ok: false, error: 'not-turn', reason: 'not-turn' };
    return commitFlee();
  }

  /* ── движение ── */
  function pathCostMeters(path, from) {
    let total = 0;
    let px = from.x, pz = from.z;
    for (const point of path) {
      total += Math.hypot(point.x - px, point.z - pz);
      px = point.x;
      pz = point.z;
    }
    return total;
  }

  /* Стоимость хода точная: метры × apPerMeter, без округления до целого —
     AP у юнита дробные. Минимум 0: отрицательной цены не бывает. Шум
     плавающей точки срезается до тысячных, чтобы в журнал и интерфейс шло
     «4.3», а не «4.300000000000001». */
  function gearFreeMove(mover,meters,consume=false) {
    const st=gearRuntime(mover);
    const before=!mover.attackedThisTurn?Math.max(0,effectValue(mover,'first_move_before_attack_free')-num(st.freeBeforeUsed)):0;
    const after=st.afterHitFree?Math.max(0,effectValue(mover,'after_attack_free_move')-num(st.freeAfterUsed)):0;
    const useBefore=Math.min(meters,before),useAfter=Math.min(Math.max(0,meters-useBefore),after);
    if(consume){st.freeBeforeUsed=num(st.freeBeforeUsed)+useBefore;if(after>0&&meters>0)st.freeAfterUsed=effectValue(mover,'after_attack_free_move');}
    return useBefore+useAfter;
  }
  function registerGearMove(mover,meters,spendFree=true) {
    if(!(meters>0))return;
    const st=gearRuntime(mover);
    if(spendFree)gearFreeMove(mover,meters,true);
    st.meters=num(st.meters)+meters;st.sinceAttack=num(st.sinceAttack)+meters;
    const cd=effectOf(mover,'move_6m_cooldown_reduction');
    if(cd&&!st.movedCooldown&&st.meters>=num(cd.metres)){
      st.movedCooldown=true;
      for(const id of Object.keys(mover.cooldowns||{}))mover.cooldowns[id]=Math.max(0,num(mover.cooldowns[id])-num(cd.value));
    }
  }
  function movementCost(path, from) {
    const meters = Math.max(0,pathCostMeters(path, from)-gearFreeMove(from,pathCostMeters(path,from)));
    const perMeter = num(rules.apPerMeter, 1);
    if (!(meters > EPS)) return 0;
    const cost = meters * perMeter;
    if (!(cost > 0)) return 0;
    return Math.round(cost * 1000) / 1000;
  }

  /* Маршрут для вида: точки обхода от старой клетки к новой. Копия, чтобы
     вид не портил возвращённый result.path. Недоеденная прошлая часть
     остаётся впереди: следующее действие не срезает с текущей точки модели
     к новой клетке через стену. */
  function setMovePath(target, points, end, from) {
    if (!target) return;
    const route = [];
    const append = (point) => {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return;
      const prev = route[route.length - 1];
      if (prev && Math.hypot(prev.x - point.x, prev.z - point.z) <= EPS) return;
      route.push({ x: point.x, z: point.z });
    };
    const old = Array.isArray(target.movePath) ? target.movePath : null;
    const oldLast = old && old.length ? old[old.length - 1] : null;
    if (oldLast && from && Number.isFinite(oldLast.x) && Number.isFinite(oldLast.z)
      && Math.hypot(oldLast.x - from.x, oldLast.z - from.z) <= EPS) {
      for (const point of old) append(point);
    }
    for (const point of Array.isArray(points) ? points : []) append(point);
    const fx = end && Number.isFinite(end.x) ? end.x : target.x;
    const fz = end && Number.isFinite(end.z) ? end.z : target.z;
    const last = route[route.length - 1];
    if (last && Math.hypot(last.x - fx, last.z - fz) <= EPS) {
      last.x = fx; last.z = fz;
    } else append({ x: fx, z: fz });
    target.movePath = route;
  }

  /* Клетки пути заняты юнитами — сквозь них ходить нельзя. Гладим каждый
     отрезок пути по клеткам (Брезенхэм), а не только опорные точки: маршрут
     nav сглажен, и юнит между точками иначе остался бы незаметным. Клетка
     юнита при этом не стена: занята только она, соседние и дальние свободны. */
  function pathBlockedByUnits(target, path) {
    if (!grid) return false;
    let prev = { x: target.x, z: target.z };
    for (const point of path) {
      const from = cellOf(grid, prev.x, prev.z);
      const to = cellOf(grid, point.x, point.z);
      for (const cell of lineCells(grid, from, to)) {
        if (isCellOccupied(cell.i, cell.j, target.id)) return true;
      }
      prev = point;
    }
    return false;
  }

  /* Страх: нельзя сокращать расстояние до источника. Клетки на том же или
     большем удалении разрешены, обход вокруг источника тоже. */
  function fearBlocks(who, x, z) {
    const feared = statusOf(who, 'feared');
    const src = feared && feared.source ? unit(feared.source) : null;
    if (!src || src.dead) return false;
    const before = Math.hypot(who.x - src.x, who.z - src.z);
    const after = Math.hypot(x - src.x, z - src.z);
    return after < before - EPS;
  }

  // Planning stops before the first AP, position, reaction or log change.
  // The pointer and the click must agree even for smoothed diagonals and free steps.
  function moveRestriction(target){
    const guard=guardActor(target);if(guard)return guard;
    if(statusOf(target,'bastion'))return 'bastion';
    if(statusOf(target,'pinned')&&statusesData.pinned?.move===false)return 'pinned';
    if(target.stationary)return 'stationary';
    return grid?null:'no-grid';
  }
  function previewMove(unitId, x, z) {
    return planMove(unitId,x,z,null);
  }
  function planMove(unitId,x,z,routeGrid) {
    const target=unit(unitId),restriction=moveRestriction(target);
    if(restriction)return {ok:false,path:null,cost:0,error:restriction};
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { ok: false, path: null, cost: 0, error: 'bad-target' };
    }

    /* целевая клетка занята юнитом — отказ: встать в него нельзя. Обход
       занятых клеток по дороге — задача A*, а не повод отказать */
    const landing = cellOf(grid, x, z);
    // An exact tactical cell cannot snap to a neighbouring free cell.
    // Keep the shared navigation planner's nearest-free behaviour elsewhere.
    if (grid.blocked[landing.j * grid.w + landing.i]) {
      return { ok: false, path: null, cost: 0, error: 'no-path' };
    }
    const landingCentre = centreOfCell(landing);
    if (fearBlocks(target, landingCentre.x, landingCentre.z)) {
      return { ok: false, path: null, cost: 0, error: 'feared' };
    }
    /* клетка союзника: не отказ, а обмен местами (см. ветку ниже) */
    const mate = units.find(u => u !== target && !u.dead && !u.downed&&!u.escaped
      && !isCivilian(target)&&u.side === target.side
      && cellOf(grid, u.x, u.z).i === landing.i && cellOf(grid, u.x, u.z).j === landing.j) || null;
    if (isCellOccupied(landing.i, landing.j, target.id) && !mate) {
      return { ok: false, path: null, cost: 0, error: 'occupied' };
    }
    if (mate) {
      /* обмен с союзником: только соседняя клетка, цена как за метр хода */
      const here = cellOf(grid, target.x, target.z);
      if (Math.max(Math.abs(here.i - landing.i), Math.abs(here.j - landing.j)) !== 1) {
        return { ok: false, path: null, cost: 0, error: 'occupied' };
      }
      const centre = centreOfCell(landing);
      const cost = movementCost([centre], target);
      if (cost > target.ap + EPS) return { ok: false, path: null, cost, error: 'no-ap' };
      return { ok: true, path: [centre], cost, error: null, swapped: mate.id };
    }
    const path = findPath(routeGrid || gridForActor(target) || grid, { x: target.x, z: target.z }, landingCentre);
    if (!path) return { ok: false, path: null, cost: 0, error: 'no-path' };
    const cost = movementCost(path, target);
    if (cost > target.ap + EPS) return { ok: false, path, cost, error: 'no-ap' };
    if (pathBlockedByUnits(target, path)) {
      return { ok: false, path: null, cost: 0, error: 'occupied' };
    }
    return { ok: true, path, cost, error: null };
  }

  // Exact empty-cell highlights use the same planner as a click. The direct
  // distance is only a lower bound including the actor's actual free movement.
  // The batch is bounded to that local radius and recomputed only on a state
  // change, not for each hover. Occupied ally swap keeps its separate UI rule.
  function reachableMoveCells(unitId){
    const target=unit(unitId);
    if(moveRestriction(target))return [];
    const free=gearFreeMove(target,Infinity),perMeter=num(rules.apPerMeter,1);
    const fear=statusOf(target,'feared'),source=fear?.source?unit(fear.source):null;
    const key=JSON.stringify([target.id,target.x,target.z,target.ap,free,round,turnIndex,moveOccupancyEpoch,
      fear?.source??null,source?.x??null,source?.z??null,source?.dead??null]);
    if(moveReachCache?.grid===grid&&moveReachCache.key===key)return moveReachCache.cells;
    const radius=perMeter>0?free+(target.ap+.0005+EPS)/perMeter:Infinity;
    const from=cellOf(grid,target.x,target.z);
    const span=Number.isFinite(radius)?Math.ceil(radius/grid.cell)+1:Math.max(grid.w,grid.h);
    const cells=[],routeGrid=gridForActor(target)||grid;
    for(let j=Math.max(0,from.j-span);j<=Math.min(grid.h-1,from.j+span);j++){
      for(let i=Math.max(0,from.i-span);i<=Math.min(grid.w-1,from.i+span);i++){
        if(grid.blocked[j*grid.w+i]||isCellOccupied(i,j,target.id))continue;
        const centre=centreOfCell({i,j});
        if(movementCost([centre],target)>target.ap+EPS)continue;
        if(planMove(unitId,centre.x,centre.z,routeGrid).ok)cells.push(Object.freeze({i,j}));
      }
    }
    moveReachCache={grid,key,cells:Object.freeze(cells)};
    return moveReachCache.cells;
  }

  function moveTo(unitId, x, z) {
    const plan = previewMove(unitId, x, z);
    if (!plan.ok) return plan;
    const { path, cost } = plan;
    const target = unit(unitId);
    if (plan.swapped != null) {
      const mate = unit(plan.swapped);
      const centre = path[0];
      const from = { x: target.x, z: target.z };
      const mateFrom = { x: mate.x, z: mate.z };
      target.ap -= cost;
      registerGearMove(target,pathCostMeters([centre],target));
      target.x = mateFrom.x;
      target.z = mateFrom.z;
      mate.x = from.x;
      mate.z = from.z;
      setMovePath(target, [mateFrom], mateFrom, from);
      setMovePath(mate, [from], from, mateFrom);
      target.movedThisTurn = true;
      refreshOccupancy();
      pushLog([`${target.id} <-> ${mate.id}: swap, ap ${apText(target.ap)}`]);
      beginTalentMove(target);opportunityAttacks(target, from, 'leave');
      suppressedReaction(target);
      return plan;
    }

    const meters = pathCostMeters(path, target);
    /* последняя точка маршрута — центр клетки: ядро округляет приезд к центру,
       даже если A* увёл цель в соседнюю свободную клетку */
    const last = centreOfCell(cellOf(grid, path[path.length - 1].x, path[path.length - 1].z));
    target.ap -= cost;
    registerGearMove(target,meters);
    faceTowards(target, path.at(-2) || target, last);
    /* откуда ушёл: нужно конусу overwatch поймать и выход из сектора */
    const from = { x: target.x, z: target.z };
    target.lastFrom = from;
    target.x = last.x;
    target.z = last.z;
    setMovePath(target, path, last, from);
    target.movedThisTurn = true;
    refreshOccupancy();
    pushLog([`${target.id}: move ${meters.toFixed(1)} m, ap ${apText(target.ap)}`]);
    /* уход из соседства с ближником провоцирует реакцию; события отдаются
       движку, чтобы реакция была видна на поле, а не только в журнале */
    beginTalentMove(target);const reactions = opportunityAttacks(target, target.lastFrom, 'leave');
    suppressedReaction(target);
    /* вошёл в опасную клетку — получает её урон */
    const hazardLines = [];
    hazardDamage(target, hazardLines);
    if (hazardLines.length) pushLog(hazardLines);
    return { ok: true, path, cost, error: null, reactions };
  }

  function civilianAtExit(u){
    return !!u?.escapeExits?.some(e=>Math.hypot(u.x-e.x,u.z-e.z)<=e.radius+EPS);
  }
  function civilianEscapeMove(id){
    const u=unit(id),guard=guardActor(u);
    if(guard||!isCivilian(u))return {ok:false,error:guard||'bad-target'};
    if(civilianAtExit(u))return {ok:true,atExit:true,moved:false};
    if(!grid||u.ap<=EPS)return {ok:false,error:'no-ap'};
    const routeGrid=gridForActor(u),start={x:u.x,z:u.z};
    let best=null;
    for(const e of u.escapeExits||[]){
      const c=cellOf(grid,e.x,e.z),span=Math.ceil(e.radius/grid.cell)+1;
      for(let j=Math.max(0,c.j-span);j<=Math.min(grid.h-1,c.j+span);j++)
        for(let i=Math.max(0,c.i-span);i<=Math.min(grid.w-1,c.i+span);i++){
          const end=centreOfCell({i,j});
          if(Math.hypot(end.x-e.x,end.z-e.z)>e.radius+EPS||routeGrid.blocked[j*grid.w+i])continue;
          const path=findPath(routeGrid,start,end);
          if(!path?.length)continue;
          const distance=pathCostMeters(path,start);
          if(!best||distance<best.distance)best={path,distance};
        }
    }
    if(!best)return {ok:false,error:'no-path'};
    const routeCells=[];let prev=start;
    for(const wp of best.path){
      for(const c of lineCells(grid,cellOf(grid,prev.x,prev.z),cellOf(grid,wp.x,wp.z)))routeCells.push(c);
      prev=wp;
    }
    const used=new Set();
    for(const c of routeCells.reverse()){
      const key=c.i+':'+c.j;if(used.has(key))continue;used.add(key);
      const point=centreOfCell(c);
      if(Math.hypot(point.x-u.x,point.z-u.z)<=EPS||movementCost([point],u)>u.ap+EPS)continue;
      const plan=previewMove(id,point.x,point.z);
      if(!plan.ok||plan.swapped)continue;
      const result=moveTo(id,point.x,point.z);
      if(result.ok)return {...result,moved:true,atExit:!u.dead&&civilianAtExit(u)};
    }
    return {ok:false,error:'no-path'};
  }
  function escapeCivilian(id){
    const u=unit(id),guard=guardActor(u);
    if(guard||!isCivilian(u)||!civilianAtExit(u))return {ok:false,error:guard||'bad-target'};
    u.escaped=true;u.ap=0;u.movePath=null;u.observed=false;
    refreshOccupancy();pushLog([id+': escaped']);
    return {ok:true,id};
  }

  /* Стоимость хода в точку без самого хода — для подсказки под курсором.
     Клетка занята юнитом — отказ: идти туда нельзя, цена не нужна. */
  function moveCostOf(unitId, x, z) {
    const target = unit(unitId);
    if (!target || !grid) return { ok: false, cost: 0, error: 'no-grid' };
    if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, cost: 0, error: 'bad-target' };
    const cell = cellOf(grid, x, z);
    if (isCellOccupied(cell.i, cell.j, target.id)) return { ok: false, cost: 0, error: 'occupied' };
    /* цена — как у moveTo: ход считается до центра клетки, куда кликнули */
    const path = findPath(gridForActor(target) || grid, { x: target.x, z: target.z }, centreOfCell(cell));
    if (!path) return { ok: false, cost: 0, error: 'no-path' };
    return { ok: true, cost: movementCost(path, target), error: null };
  }

  /* Вентиляция: юнит прячется в решётке и появляется на парной клетке в свой
     следующий ход. Вход стоит rules.ventAp и остаток хода (ОД обнуляются):
     пока юнит в вентиляции, он не цель и не действует. */
  function useVent(unitId) {
    const target = unit(unitId);
    const guard = guardActor(target);
    if (guard) return { ok: false, error: guard };
    if(statusOf(target,'bastion'))return {ok:false,error:'bastion'};
    if (!grid) return { ok: false, error: 'no-grid' };
    const here = cellOf(grid, target.x, target.z);
    const to = ventLinks.get(here.i + ':' + here.j);
    if (!to) return { ok: false, error: 'no-vent' };
    const cost = Math.max(0, num(rules.ventAp, 1));
    if (target.ap + 1e-9 < cost) return { ok: false, error: 'no-ap' };
    target.ap = 0;
    target.ventedThisTurn = true;
    target.inVent = { i: to.i, j: to.j };
    target.movePath = null;
    pushLog([`${target.id}: vent -> ${to.i},${to.j}`]);
    return { ok: true, to, ap: target.ap };
  }

  /* ── атака: расчёт (общий для attack и forecast) ── */
  function attackPlan(attacker, target, options) {
    const opts2 = options && typeof options === 'object' ? options : {};
    const reaction = opts2.reaction === true && opts2.joint!==true;
    const opportunity = opts2.opportunity === true;
    const abilityId = typeof opts2.ability === 'string' && opts2.ability ? opts2.ability : null;
    const ability = abilityId ? abilityDefinition(abilityId, attacker) : null;
    if (abilityId && !ability) return { ok: false, error: 'no-ability' };
    if(abilityId&&attacker.strictAbilities&&!attacker.abilities.includes(abilityId))return {ok:false,error:'not-known'};

    const slot = typeof opts2.weaponSlot === 'string' ? opts2.weaponSlot : 'handR';
    const weapon = weaponOf(attacker, slot);
    if (!weapon) return { ok: false, error: 'no-weapon' };

    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : {};
    const attr = typeof opts2.attr === 'string' && opts2.attr ? opts2.attr
      : (ability && typeof ability.attr === 'string' ? ability.attr
        : (weapon.attr || (weapon.band === 'melee' ? 'body' : 'reflex')));
    const attrMod = num(attacker.attrs && attacker.attrs[attr]);
    let accMod = num(weapon.acc) + num(effect.acc)
      + (reaction && !opportunity ? num(rules.overwatchAcc) : 0);

    /* статусы владельца: def.acc — к его попаданию (suppressed −2, toxin −1,
       disoriented −2); aimed хранит бонус заряда в value */
    const movePenalty=opts2.movementReaction&&!target.firstMoveReactionUsed?classPassiveValue(target,'firstMoveReactionPenalty',combat):0;
    let statusMod = -movePenalty;
    for (const status of Array.isArray(attacker.statuses) ? attacker.statuses : []) {
      const def = statusesData[status.id];
      /* провокация: −2 только если бьёшь не по источнику */
      if (status.id === 'provoked' && status.source && target.id === status.source) continue;
      if (def && Number.isFinite(def.acc)) {
        const replacement=status.id==='disoriented'?effectOf(attacker,'disoriented_hit_penalty_replacement'):null;
        statusMod += replacement ? num(replacement.to) : num(def.acc);
      }
    }
    const aimed = statusOf(attacker, 'aimed');
    if (aimed && Number.isFinite(aimed.value)) statusMod += aimed.value;
    /* статусы цели: def.accAgainst — бонус к попаданию по ней (marked +2);
       наложение с числом держит его в value, без числа — берётся из данных */
    for (const status of Array.isArray(target.statuses) ? target.statuses : []) {
      const def = statusesData[status.id];
      if (!def || !Number.isFinite(def.accAgainst)) continue;
      statusMod += Number.isFinite(status.value) ? status.value : num(def.accAgainst);
    }

    const state = coverState(grid, target, attacker, rules);
    const cellM = grid ? grid.cell : num(rules.gridCellM);
    const isStrike = !ability || isWeaponAbility(ability);
    const rearAttack = isStrike && fromRear(attacker, target, num(rules.rearArcDegrees));
    const inReach = cellDistance(attacker, target) <= cellM + EPS;
    const pointBlankMod = !effectOf(attacker,'point_blank_penalty_removed') && isStrike && inReach && !rearAttack && !reaction
      && !isMeleeAttack(weapon, ability, cellM)
      ? num(rules.pointBlankMod) : 0;
    const es=gearRuntime(attacker), ts=gearRuntime(target);
    const protectedVictim=directProtection(target,0).victim, ps=gearRuntime(protectedVictim);
    const distance=cellDistance(attacker,target), melee=isMeleeAttack(weapon,ability,cellM);
    const negative=(target.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id)).length;
    const gearMovePenalty=opts2.movementReaction&&!ts.firstMoveReaction ? -effectValue(target,'first_enemy_reaction_aim_penalty') : 0;
    statusMod-=gearMovePenalty;
    accMod+= (distance>=10?effectValue(attacker,'hit_distance_10m'):0)
      +(melee?effectValue(attacker,'hit_melee'):effectValue(attacker,'hit_ranged'))
      +(state.cover!=='none'?effectValue(attacker,'hit_target_in_cover'):0)
      +(negative?effectValue(attacker,'hit_vs_negative_status_target'):0)
      +(es.switched?effectValue(attacker,'after_weapon_switch_first_attack_hit'):0);
    const opposingWeapon=weaponOf(target,'handR');
    if(melee&&opposingWeapon&&!isMeleeAttack(opposingWeapon,null,cellM))accMod+=effectValue(attacker,'melee_hit_vs_ranged_weapon');
    const armor = armorOf(target);
    /* тип урона и общий множитель сопротивлений (цель × броня) — в план,
       чтобы attack и forecast считали урон одной формулой (damageFrom) */
    const damageType = damageTypeOf(effect, weapon);
    const resist = resistMultiplier(target, armor, damageType);
    /* слагаемые DC считаются по отдельности: журнал показывает не голое
       число, а из чего оно вышло («против 18 (12 база + 5 укрытие + 1 броня)»,
       подача — слой UI) */
    const dcBase = num(rules.hitBase);
    /* def статусов цели (exposed −2) входит в слагаемое armor: строка
       «dc: hitBase … armor … cover … flank … -> dc» — формат, который
       разбирает ui2/combat.js; отдельного слагаемого под статусы там нет */
    const statusDef = statusDefOf(target);
    const dcArmor = num(armor.def) + statusDef;
    let dcCover = state.cover === 'half' ? num(rules.coverHalf)
      : (state.cover === 'full' ? num(rules.coverFull) : 0);
    /* укрытие снято взломом у цели или разведчик атакующего его игнорирует */
    const uncovered = statusOf(target, 'noCover') !== null;
    const scouted = statusOf(attacker, 'scout') !== null
      && statusesData.scout && statusesData.scout.ignoreCover === true;
    const pierce = weapon.pierce === true || effect.pierce === true;
    /* реакция на толчок: цель в полёте/приземлении не успевает встать за укрытие */
    const ignoreCover = opts2.ignoreCover === true;
    if (uncovered || scouted || pierce || ignoreCover) dcCover = 0;
    const flankActive = flankActiveOf(state,rules);
    const dcFlank = flankActive ? -num(rules.flankBonus) : 0;

    /* способность со своими костями заменяет кости оружия; числовой урон
       способности складывается с оружием */
    const abilityDice = typeof effect.damage === 'string' ? effect.damage : null;
    const diceSpec = abilityDice || weapon.dice;
    const damageAttr = typeof effect.damageAttr === 'string' ? effect.damageAttr : null;
    /* бонус за дальность: метры до цели × damagePerMeter (прицельный выстрел),
       округляется сразу: в журнал и прогноз идёт целое слагаемое урона */
    const rangeBonus = Number.isFinite(effect.damagePerMeter)
      ? Math.max(0, Math.round(cellDistance(attacker, target) * effect.damagePerMeter)) : 0;
    /* The status combination was applied when the second component landed.
       Only the pending one-shot critical charge affects this attack plan. */
    const autoCritStatus=(Array.isArray(target.statuses)?target.statuses:[])
      .find(st=>st && num(st.turns)>0 && st.autoCritReady===true)||null;
    const longBonus=cellDistance(attacker,target)>=num(combat?.classPassives?.marksman?.minDistance,8)&&!attacker.firstLongRangeUsed?classPassiveValue(attacker,'firstLongRangeDamage',combat):0;
    const droneBonus=droneHas(attacker,'firstDamage')&&!attacker.droneFirstAttackUsed&&current()?.id===attacker.id?1:0;
    const afterMove=effectOf(attacker,'after_move_first_attack_damage');
    const seq=effectOf(attacker,'sequential_melee_hit_damage');
    const gearFlat=(distance>=10?effectValue(attacker,'damage_distance_10m')+(target.hp===target.maxHp?effectValue(attacker,'full_hp_target_damage_distance_10m'):0):0)
      +(negative?effectValue(attacker,'damage_vs_negative_status_target'):0)
      +(negative>=2?effectValue(attacker,'damage_vs_target_two_negative_statuses'):0)
      +((damageType==='chemical'&&statusOf(target,'burning')||damageType==='thermal'&&statusOf(target,'toxin'))?effectValue(attacker,'damage_vs_burning_with_chemical_or_toxin_with_thermal'):0)
      +(reaction?effectValue(attacker,'reaction_attack_damage'):0)
      +(afterMove&&!es.firstAttackAfterMove&&num(es.meters)>=afterMove.metres?num(afterMove.value):0)
      +(effectOf(attacker,'stack_damage_after_hits')?num(es.damageStacks):0)
      +(melee?effectValue(attacker,'melee_damage')+effectValue(attacker,'melee_damage_per_metre_since_turn_or_attack')*num(es.sinceAttack)
        +(es.shoved?effectValue(attacker,'after_shove_melee_damage'):0)
        +((statusOf(target,'pinned')||statusOf(target,'stunned'))?effectValue(attacker,'melee_damage_vs_pinned_or_stunned'):0)
        +(seq&&es.meleeTarget===target.id?Math.min(num(seq.max),num(es.meleeHits)*num(seq.perHit)):0):0);
    const critGear=effectOf(attacker,'crit_threshold_distance_stationary');
    const gearCost=effectOf(attacker,'repeated_melee_attack_ap_reduction');
    const baseCost=talentAttackCost(attacker,ability ? num(ability.ap) : num(rules.attackAp,0));
    const flat = (abilityDice ? 0
      : num(weapon.bonus) + (Number.isFinite(effect.damage) ? effect.damage : 0))
      + (damageAttr ? num(attacker.attrs && attacker.attrs[damageAttr]) : 0)
      + rangeBonus+longBonus+droneBonus+gearFlat;

    return {
      ok: true,
      attacker, target, weapon, slot,
      ability, abilityId,
      attr, attrMod, accMod, statusMod,
      mod: attrMod + accMod + statusMod + pointBlankMod,
      rearAttack, rearMultiplier: rearAttack ? num(rules.rearMultiplier, 1) : 1,
      pointBlankMod,
      /* толчок: способность или свойство оружия, исполняется после урона */
      push: num(effect.push, weapon.push),
      pushDamage: typeof effect.pushDamage === 'string'
        ? effect.pushDamage : (weapon.pushDamage || null),
      cover: state.cover, flanked: flankActive,
      dc: Math.max(0, dcBase + dcArmor + dcCover + dcFlank),
      dcParts: { base: dcBase, armor: dcArmor, cover: dcCover, flank: dcFlank },
      diceSpec: diceSpec === undefined ? null : diceSpec,
      flat,
      rangeBonus,longBonus,movePenalty,droneBonus,gearMovePenalty,melee,distance,
      gearCritThreshold:critGear&&distance>=critGear.distance&&(!critGear.stationary||!attacker.movedThisTurn)?critGear.threshold:null,
      gearCritBonus:effectValue(attacker,'crit_damage_bonus'),
      reactionDamageMultiplier:reaction?1+effectValue(protectedVictim,'enemy_reaction_damage')/100:1,
      incomingCritMultiplier:effectOf(protectedVictim,'first_incoming_crit_damage_reduction')&&ps.critReducedRound!==round?1-effectValue(protectedVictim,'first_incoming_crit_damage_reduction')/100:1,
      autoCritStatus,
      pierce,
      dr: Math.max(0,num(armor.dr)-effectValue(attacker,'attacks_ignore_dr')),
      damageType,
      resist,
      minDamage: num(rules.minDamage),
      critMultiplier: distance>=10&&effectOf(attacker,'crit_damage_distance_10m_multiplier')?num(effectOf(attacker,'crit_damage_distance_10m_multiplier').multiplier,3):num(rules.critMultiplier, 1),
      critMin: (target.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id)).length>=num(talentEffect(attacker,"vulnerability").targetNegativeStatusMin,Infinity)?num(talentEffect(attacker,"vulnerability").critMin,num(rules.critRoll)):num(rules.critRoll),
      apCost: reaction||opportunity||opts2.joint?0:gearCost&&melee&&(es.meleeHitTargets||[]).includes(target.id)&&baseCost>0?Math.max(num(gearCost.min,1),baseCost-num(gearCost.value)):baseCost
    };
  }

  // A natural 20 is the only roll that bypasses DC. Expanded critical
  // ranges and a pending combo charge upgrade successful hits, not misses.
  function attackOutcome(roll, plan) {
    const total = roll + plan.mod;
    const fumble = roll === num(rules.fumbleRoll, 1);
    const hit = !fumble && (roll === ATTACK_DIE || total >= plan.dc);
    const rawCrit = hit && (roll === ATTACK_DIE || roll >= plan.critMin || !!plan.autoCritStatus
      || (Number.isFinite(plan.gearCritThreshold) && total >= plan.gearCritThreshold));
    return { total, fumble, hit, rawCrit };
  }

  /* Урон удара: кости + бонус − dr, не ниже minDamage. Множители resist
     (сопротивление цели × сопротивление брони), rearMultiplier и
     critMultiplier применяются до округления. Итог не ниже minDamage, чтобы
     сопротивление не съело удар в ноль. */
  function damageFrom(plan, rolled, crit) {
    const min = num(plan.minDamage);
    let damage = num(rolled) + num(plan.flat) - num(plan.dr);
    if (damage < min) damage = min;
    damage *= Number.isFinite(plan.resist) ? plan.resist : 1;
    damage *= num(plan.rearMultiplier, 1);
    if (crit) damage = (damage * plan.critMultiplier + num(plan.gearCritBonus)) * num(plan.incomingCritMultiplier,1);
    damage *= num(plan.reactionDamageMultiplier,1);
    damage = Math.round(damage);
    if (damage < min) damage = min;
    return Math.max(0, damage);
  }

  function directProtection(target,amount,consume=false,breakdown=[]) {
    let victim=target,raw=amount;
    const intercept=statusOf(target,'intercepted'),protector=intercept&&unit(intercept.source);
    if(protector&&!protector.dead&&!protector.downed&&protector.side===target.side&&protector.id!==target.id) {
      victim=protector;raw*=0.75;
      if(consume){target.statuses=target.statuses.filter(st=>st!==intercept);breakdown.push(`${protector.id}: intercept ${target.id}`);}
    }
    if(statusOf(victim,'bastion'))raw*=num(statusesData.bastion?.damageMultiplier,0.7);
    const tank=classPassiveValue(victim,'firstHitReduction',combat);
    if(tank>0&&victim.firstHitRound!==round){raw-=tank;if(consume)victim.firstHitRound=round;}
    return {victim,amount:Math.max(0,Math.round(raw))};
  }

  function registerDirectGearHit(target,before){
    if(before<=target.hp)return;
    const ds=gearRuntime(target), dr=effectOf(target,'stack_dr_after_hits'), dmg=effectOf(target,'stack_damage_after_hits');
    if(dr)ds.drStacks=Math.min(num(dr.max),num(ds.drStacks)+num(dr.perHit));
    if(dmg)ds.damageStacks=Math.min(num(dmg.max),num(ds.damageStacks)+num(dmg.perHit));
  }
  function applyDamage(target, amount, breakdown, alreadyAdjusted=false, source=null) {
    if(target.escaped)return;
    if(!alreadyAdjusted&&statusOf(target,'bastion'))amount*=num(statusesData.bastion?.damageMultiplier,0.7);
    const before = target.hp;
    target.hp = Math.max(0, before - Math.max(0, Math.round(num(amount))));
    const emergency=talentEffect(target,"emergency");if(before>0&&target.hp===0&&(target.emergencyUses||0)<num(emergency.lethalSaveUses)){target.emergencyUses=(target.emergencyUses||0)+1;target.hp=num(emergency.remainingHp,1);breakdown.push(`${target.id}: talent emergency`);}
    breakdown.push(`${target.id}: hp ${before} -> ${target.hp}`);
    const dealt = before - target.hp;
    if(dealt>0){
      const gs=gearRuntime(target), emergencyAp=effectOf(target,'below_half_hp_next_turn_ap');
      if(emergencyAp&&!gs.emergencyApUsed&&target.hp>0&&before>=target.maxHp*num(emergencyAp.thresholdPercent)/100&&target.hp<target.maxHp*num(emergencyAp.thresholdPercent)/100){
        gs.emergencyApUsed=true;target.nextApBonus=num(target.nextApBonus)+num(emergencyAp.value);
      }
    }
    // A fatal/downing hit must not create a contradictory living hurt bark.
    if (dealt > 0 && target.hp > 0) {
      const hurt = barksData.events && barksData.events.hurt;
      if (dealt >= num(hurt && hurt.minDamage, 1)) emitBark(target, 'hurt');
      const low = barksData.events && barksData.events.low;
      if (target.hp > 0 && target.maxHp > 0
        && (target.hp / target.maxHp) * 100 <= num(low && low.hpPct, 30)) emitBark(target, 'low');
    }
    if (target.hp > 0) return;
    if (target.kind === 'hero') {
      /* герой не умирает сразу: лежит rules.downedTurns своих ходов и ждёт
         подъёма, иначе уходит из боя (docs/COMBAT.md). Лежащего добивают —
         счётчик ходов при этом не начинает новый отсчёт. */
      if (target.downed) {
        breakdown.push(`${target.id}: still downed, ${target.downedTurns} turns left`);
        return;
      }
      target.downed = true;
      target.downedTurns = num(rules.downedTurns);
      target.ap = 0;
      barkAlliesDown(target);
      breakdown.push(`${target.id}: downed ${target.downedTurns} turns`);
    } else {
      if (target.dead) return;
      if(source&&target.kind==='enemy'&&source.side!==target.side){
        if(current()?.id===source.id)source.ap+=num(talentEffect(source,'chain').apPerKill);
        const firstKill=effectOf(source,'first_kill_reduce_cooldowns'), sf=gearRuntime(source);
        if(firstKill&&!sf.firstKillReduced){sf.firstKillReduced=true;for(const id of Object.keys(source.cooldowns||{}))source.cooldowns[id]=Math.max(0,num(source.cooldowns[id])-num(firstKill.value));}
      }
      target.dead = true;
      target.downed = false;
      target.ap = 0;
      refreshOccupancy();
      breakdown.push(`${target.id}: dead`);
      barkAlliesDown(target);
      onDeathEffect(target);
    }
  }

  /* effect.status: id статуса из combat.json → statuses + необязательный
     duration (без него — turns из данных). Статус с targetClass не ложится
     на цель чужого класса: отказ строкой в журнал, без наложения. */
  function resistsStatus(target,effect,actor,ability,statusId,breakdown) {
    if(effect?.resistWill!==true)return false;
    const dc=(Number.isFinite(effect.resistDc)?effect.resistDc:num(rules.statusResistBase,10)+num(actor?.attrs?.[ability?.attr]))+effectValue(actor,'hostile_status_resist_dc');
    const own=num(talentEffect(target,'cool_head').statusResistance?.[statusId]);
    const aura=Math.max(0,...units.filter(u=>u!==target&&!u.dead&&!u.downed&&!u.inVent&&u.side===target.side).map(u=>{const e=talentEffect(u,'authority').allyStatusResistance;return e&&dist(u,target)<=e.radius+EPS?num(e[statusId]):0;}));
    let roll=die(rng,ATTACK_DIE);
    const gs=gearRuntime(target);
    if(roll===1&&effectOf(target,'reroll_status_resist_fumble')&&!gs.resistRerollUsed){gs.resistRerollUsed=true;roll=die(rng,ATTACK_DIE);}
    const mod=own+aura+num(target?.attrs?.will)+(statusId==='stunned'?effectValue(target,'status_resist_stunned'):0)+(target.statuses||[]).filter(st=>st.turns>0).reduce((n,st)=>n+num(statusesData[st.id]?.resistBonus),0),total=roll+mod;
    const resisted=roll===ATTACK_DIE||(roll!==1&&total>=dc);
    breakdown.push(`resist: ${target.id} ${statusId} d20=${roll} + will ${mod} = ${total} vs ${dc} -> ${resisted?'success':'fail'}`);
    return resisted;
  }

  function applyEffectStatus(target, effect, breakdown, actor, ability) {
    if (!effect || typeof effect.status !== 'string' || !effect.status) return;
    const id = effect.status;
    if(effect.requiredTargetClass&&unitClass(target)!==effect.requiredTargetClass)return;
    const def = statusesData[id];
    if (!def || typeof def !== 'object') {
      breakdown.push(`${target.id}: status ${id} unknown`);
      return;
    }
    if (!statusFits(target, id)) {
      breakdown.push(`${target.id}: status ${id} skipped (class)`);
      return;
    }
    if(resistsStatus(target,effect,actor,ability,id,breakdown))return;
    if(addStatus(target, id, statusTurns(id, effect), null, actor && actor.id, breakdown))breakdown.push(`${target.id}: status ${id}`);
  }

  function attackStatusEffects(actor, target, ability, breakdown) {
    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : null;
    if (!effect) return;
    if (effect.pinned) {
      addStatus(target, 'pinned', statusTurns('pinned', effect), null, actor.id, breakdown);
      breakdown.push(`${target.id}: status pinned`);
    }
    if (Number.isFinite(effect.mark)) {
      addStatus(target, 'marked', statusTurns('marked', effect), effect.mark, actor.id, breakdown);
      breakdown.push(`${target.id}: status marked +${effect.mark}`);
    }
    if (effect.stun && !resistsStatus(target,effect,actor,ability,'stunned',breakdown)) {
      addStatus(target, 'stunned', statusTurns('stunned', effect), null, actor.id, breakdown);
      breakdown.push(`${target.id}: status stunned`);
    }
    if (effect.removeCover) {
      addStatus(target, 'noCover', statusTurns('noCover', effect));
      breakdown.push(`${target.id}: status noCover`);
    }
    if (effect.scout && actor) {
      addStatus(actor, 'scout', statusTurns('scout', effect), num(effect.vision));
      breakdown.push(`${actor.id}: status scout`);
    }
    applyEffectStatus(target, effect, breakdown, actor, ability);
  }

  /* Обычная атака — только в свой ход (guardActor). Общая механика вынесена
     в resolveAttack: ею же бьёт реакция наблюдателя (overwatchTrigger), у
     которой свой страж и нет стоимости AP и кулдаунов. */
  function attack(attackerId, targetId, options) {
    const acting=unit(attackerId);if(acting)acting.talentMoveProtected=false;
    const result = resolveAttack(attackerId, targetId, options, false);
    const attacker = unit(attackerId);
    /* атака рядом с ближником провоцирует реакцию */
    if (result.ok && attacker && !attacker.dead && !attacker.downed) {
      const reactions = opportunityAttacks(attacker, { x: attacker.x, z: attacker.z }, 'attack');
      suppressedReaction(attacker);
      if (reactions.length) result.reactions = [...(result.reactions||[]),...reactions];
    }
    return result;
  }

  function resolveAttack(attackerId, targetId, options, reaction) {
    const attacker = unit(attackerId);
    const target = unit(targetId);
    const guard = reaction ? guardReactionActor(attacker) : guardActor(attacker);
    if (guard) return { ok: false, error: guard, breakdown: [] };
    if (!target) return { ok: false, error: 'no-target', breakdown: [] };
    if(!reaction&&attacker.side==='party'&&target.side!==attacker.side&&!visibleToParty(target))return {ok:false,error:'not-visible',breakdown:[]};
    if (target.dead) return { ok: false, error: 'dead-target', breakdown: [] };
    if (target.id === attacker.id) return { ok: false, error: 'self-target', breakdown: [] };

    if(isCivilian(attacker)||isCivilian(target)||target.escaped)return {ok:false,error:'bad-target',breakdown:[]};
    const plan = attackPlan(attacker, target, reaction
      ? { ...(options || {}), reaction: true } : options);
    if (!plan.ok) return { ok: false, error: plan.error, breakdown: [] };

    /* requiresStill: целься только с места (marksman_aim, sentinel_aim) */
    const effect = plan.ability && plan.ability.effect ? plan.ability.effect : {};
    if (effect.requiresStill && attacker.movedThisTurn) {
      return { ok: false, error: 'moved', breakdown: [] };
    }
    /* выстрел реакции уже оплачен зарядом дежурства (2 ОД за заряд при
       применении способности), поэтому AP и кулдауны он не трогает */
    const apCost = reaction ? 0 : plan.apCost;
    if (attacker.ap < apCost - EPS) return { ok: false, error: 'no-ap', breakdown: [] };
    if (plan.abilityId) {
      const cooldown = num(attacker.cooldowns[plan.abilityId]);
      if (cooldown > 0) return { ok: false, error: 'cooldown', breakdown: [] };
      if (plan.ability.oncePerBattle && attacker.usedOnce.includes(plan.abilityId)) {
        return { ok: false, error: 'once', breakdown: [] };
      }
    }

    const reach = effect.weaponRange?num(plan.weapon.range):isWeaponAbility(plan.ability) ? num(plan.ability.range)
      : Math.max(num(plan.weapon.range), num(plan.ability && plan.ability.range));
    /* дальность — между центрами клеток: юнит стоит в клетке, и «соседняя
       клетка» должна быть ровно в пределах дальности 1, а не «чуть дальше» */
    const distance = cellDistance(attacker, target);
    /* атака по возможности уже проверена на соседство в момент ухода:
       цель могла отойти, дальность финальной позиции здесь не решает */
    const opportunity = options && options.opportunity === true;
    if (!opportunity && distance > reach + EPS) {
      return { ok: false, error: 'range', breakdown: [], distance, range: reach };
    }
    /* видимость: сквозь стену не стреляют, и это не штраф, а запрет —
       ошибка без броска и без AP. Укрытие видимость не режет (см. coverOf) */
    if (!losAllows(attacker, target)) {
      return { ok: false, error: 'no-los', breakdown: [] };
    }

    const breakdown = [];
    const apBefore = attacker.ap;
    if(attacker.side!=='party'&&target.side==='party')attacker.seenAttackRound=round;
    attacker.ap -= apCost;
    if(!reaction&&plan.ability?.comboDiscount)attacker.statuses=attacker.statuses.filter(s=>s.id!=='battle_ready');
    if(!reaction){const base=plan.ability?num(plan.ability.ap):num(rules.attackAp);if(apCost<base)attacker.waitingUses=(attacker.waitingUses||0)+1;attacker.attackedThisTurn=true;}
    faceTowards(attacker, attacker, target);
    if (plan.abilityId) {
      attacker.cooldowns[plan.abilityId] = num(plan.ability.cooldown);
      if (plan.ability.oncePerBattle) attacker.usedOnce.push(plan.abilityId);
    }

    if(plan.movePenalty>0)target.firstMoveReactionUsed=true;
    if(plan.gearMovePenalty>0)gearRuntime(target).firstMoveReaction=true;
    const eqState=gearRuntime(attacker);
    if(!reaction){eqState.sinceAttack=0;eqState.switched=false;eqState.firstAttackAfterMove=true;if(plan.melee)eqState.shoved=false;}
    if(plan.longBonus>0)attacker.firstLongRangeUsed=true;
    if(plan.droneBonus>0)attacker.droneFirstAttackUsed=true;
    const roll = die(rng, ATTACK_DIE);
    const { total, fumble, hit, rawCrit } = attackOutcome(roll, plan);
    const critTarget=directProtection(target,0).victim;
    const critGuard=rawCrit&&droneHas(critTarget,'critGuard')&&num(critTarget.droneCritGuardUsed)<num(droneUpgrade(critTarget,'drone_compensator').critUses,1);
    const crit = rawCrit&&!critGuard;
    if(critGuard){critTarget.droneCritGuardUsed=num(critTarget.droneCritGuardUsed)+1;breakdown.push(`${critTarget.id}: drone crit_guard`);}

    breakdown.push(`d20=${roll}${fumble ? ' fumble' : ''}${crit ? ' crit' : ''}`);
    breakdown.push(`acc: ${plan.attr} ${plan.attrMod}, weapon ${plan.accMod}, statuses ${plan.statusMod} -> ${plan.mod}`);
    breakdown.push(`dc: hitBase ${plan.dcParts.base} armor ${plan.dcParts.armor} cover ${plan.dcParts.cover} flank ${plan.dcParts.flank} -> ${plan.dc}`);
    breakdown.push(`total=${total} ${hit ? (crit ? 'crit-hit' : 'hit') : (fumble ? 'fumble-miss' : 'miss')}`);

    let damage = 0;
    let damageVictim=target;
    let pushed = null;
    const outerBarks = deferredBarks;
    deferredBarks = [];
    if (hit) {
      /* множители урона в разбивке: без них «2d6=7 → 8» выглядит ошибкой,
         хотя 8 = 7 × сопротивление 0.75 × тыл 1.5 с округлением */
      const factors = (plan.damageType ? `, type ${plan.damageType}` : '')
        + (plan.resist !== 1 ? `, resist ${plan.resist}` : '')
        + (plan.rearMultiplier !== 1 ? `, rear ${plan.rearMultiplier}` : '');
      if (plan.diceSpec !== null) {
        const rolled = num(rollSpec(plan.diceSpec, rng));
        const base = damageFrom(plan, rolled, false);
        damage = crit ? damageFrom(plan, rolled, true) : base;
        breakdown.push(`dmg: dice ${plan.diceSpec}=${rolled}, flat ${plan.flat}, dr ${plan.dr}${factors} -> ${base}`);
        if (crit) breakdown.push(`crit x${plan.critMultiplier} -> ${damage}`);
      } else {
        const base = damageFrom(plan, 0, false);
        damage = crit ? damageFrom(plan, 0, true) : base;
        breakdown.push(`dmg: flat ${plan.flat}, dr ${plan.dr}${factors} -> ${base}`);
        if (crit) breakdown.push(`crit x${plan.critMultiplier} -> ${damage}`);
      }
      const adjusted=directProtection(target,damage,true,breakdown);damage=adjusted.amount;damageVictim=adjusted.victim;
      const hpBefore=damageVictim.hp, wasDead=damageVictim.dead;
      applyDamage(damageVictim,damage,breakdown,true,attacker);
      if(crit&&plan.incomingCritMultiplier<1)gearRuntime(damageVictim).critReducedRound=round;
      registerDirectGearHit(damageVictim,hpBefore);
      eqState.damageStacks=0;
      if(!reaction){
        if(effectOf(attacker,'after_attack_free_move')&&!eqState.afterHitFree){eqState.afterHitFree=true;}
        if(plan.melee){eqState.meleeHits=eqState.meleeTarget===target.id?num(eqState.meleeHits)+1:1;eqState.meleeTarget=target.id;eqState.meleeHitTarget=target.id;if(!(eqState.meleeHitTargets||=[]).includes(target.id))eqState.meleeHitTargets.push(target.id);}
        else {eqState.meleeTarget=null;eqState.meleeHits=0;eqState.meleeHitTarget=null;}
      }
      if(!wasDead&&damageVictim.dead&&damageVictim.kind==='enemy'&&damageVictim.side!==attacker.side&&current()?.id===attacker.id){
        const refund=effectOf(attacker,'ranged_kill_restore_ap');
        if(refund&&!plan.melee&&plan.distance>=num(refund.distance,10))attacker.ap+=num(refund.value);
      }
      /* ближний удар задевает переносное укрытие рядом с целью */
      if (isMeleeAttack(plan.weapon, plan.ability, grid ? grid.cell : num(rules.gridCellM))) {
        const cellM = grid ? grid.cell : num(rules.gridCellM, 1);
        const near = covers.find(c => c.portable
          && Math.hypot(c.x - target.x, c.z - target.z) <= cellM * 1.5 + EPS);
        if (near) damageCover(near, damage, breakdown);
      }
      if (!attacker.dead && (target.dead || target.downed)) emitBark(attacker, 'kill');
      // Consume only the charge present before the attack, never one newly
      // created by applying this attack's second component.
      if (plan.autoCritStatus) plan.autoCritStatus.autoCritReady=false;
      if(crit&&!damageVictim.dead&&!damageVictim.downed&&effectOf(attacker,'crit_applies_marked'))addStatus(damageVictim,'marked',num(effectOf(attacker,'crit_applies_marked').duration,2),null,attacker.id,breakdown);
      attackStatusEffects(attacker, damageVictim, plan.ability, breakdown);
      if (plan.weapon.stun===true && !plan.ability?.effect?.stun && !damageVictim.dead && !damageVictim.downed) {
        const electronicStun={status:'stunned',duration:1,resistWill:true};
        applyEffectStatus(damageVictim,electronicStun,breakdown,attacker,{attr:'tech'});
      }
      if(!damageVictim.dead&&!damageVictim.downed){
        const applied=new Set([plan.ability?.effect?.status]);
        for(const spec of [...(plan.weapon.onHit||[]),...(attacker.onHitStatuses||[])]){
          if(!spec?.status||applied.has(spec.status))continue;
          applied.add(spec.status);applyEffectStatus(damageVictim,spec,breakdown,attacker,{attr:spec.attr||plan.attr});
        }
      }
      if (plan.push > 0) {
        pushed = pushUnit(damageVictim, attacker, plan.push, plan.pushDamage, breakdown);
      }
    } else if(droneHas(attacker,'reserve')&&!attacker.droneReserveUsed&&current()?.id===attacker.id&&target.side!==attacker.side&&!target.dead){
      attacker.droneReserveUsed=true;damage=num(rollSpec(droneUpgrade(attacker,'drone_reserve').reserveDice||'1d4',rng));applyDamage(target,damage,breakdown,false,attacker);breakdown.push(`${attacker.id}: drone reserve ${damage}`);
    }    /* строка ap закрывает пачку атаки в журнале (RE_DROP в ui2/combat.js);
       у реакции она нулевая, но нужна, чтобы промах не висел до новой атаки */
    if (apCost !== 0 || reaction) breakdown.push(`ap: ${apText(apBefore)} -> ${apText(attacker.ap)}`);
    if(!reaction&&!hit){eqState.meleeTarget=null;eqState.meleeHits=0;if(eqState.meleeHitTarget!==target.id)eqState.meleeHitTarget=null;}
    const { rearAttack, rearMultiplier, pointBlankMod } = plan;
    pushLog(breakdown, {
      rearAttack, rearMultiplier, pointBlankMod, targetId: target.id,
      /* чей удар: строки реакции пишет не тот юнит, чей сейчас ход */
      actorId: attacker.id
    });
    flushBarks();
    deferredBarks = outerBarks;

    const sectorReactions=[];
    if(!hit&&!reaction&&!isOver())for(const ally of units){
      const spec=talentEffect(ally,'sector').allyMissReaction;
      if(!spec||ally===target||ally===attacker||ally.dead||ally.downed||ally.inVent||ally.side!==target.side||statusOf(ally,'stunned')||ally.sectorRound===round)continue;
      const hand=['handR','handL'].find(h=>{const w=weaponOf(ally,h);return w&&w.band!=='melee'&&num(w.range)>0&&cellDistance(ally,attacker)<=num(w.range)+EPS;});
      if(!hand||!losAllows(ally,attacker))continue;
      const shot=resolveAttack(ally.id,attacker.id,{weaponSlot:hand},true);if(shot.ok){ally.sectorRound=round;sectorReactions.push({...shot,watcherId:ally.id,targetId:attacker.id});}if(attacker.dead||attacker.downed)break;
    }
    return {
      ok: true,
      error: null,
      reactions:sectorReactions,
      roll,
      total,
      dc: plan.dc,
      hit,
      crit,
      fumble,
      damage,
      targetHp: damageVictim.hp, damageTargetId:damageVictim.id,
      rearAttack, rearMultiplier, pointBlankMod,
      pushed,
      cover: plan.cover,
      flanked: plan.flanked,
      weapon: plan.weapon.id,
      ability: plan.abilityId,
      damageType: plan.damageType,
      resist: plan.resist,
      reaction: reaction === true,
      ap: attacker.ap,
      breakdown
    };
  }

  /* ── опорный огонь (overwatch) ───────────────────────────────────────────
     Применение способности с effect.reaction='enemyMove' кладёт на стрелка
     статус overwatch: value — заряды (каждый вызов +1 заряд, цена вызова —
     2 ОД способности), turns — duration + 1: баф на себя обязан пережить
     tickStatuses в конце собственного хода владельца (иначе реакция не
     доживёт до чужого хода), то есть держится до конца следующего своего
     хода — как durationRule «buff на себя». Повторный вызов добавляет заряд
     и обновляет длительность до максимума; статус один на id. */
  function addOverwatch(actor, effect, abilityId,breakdown) {
    const turns = statusTurns('overwatch', effect) + 1;
    const existing = statusOf(actor, 'overwatch');
    if (existing) {
      existing.turns = Math.max(num(existing.turns), turns);
      existing.value = num(existing.value) + num(effect.charges, 1);
      if (typeof abilityId === 'string' && abilityId) existing.source = abilityId;
      return existing;
    }
    const status = { id: 'overwatch', turns, value: num(effect.charges, 1) };
    if (typeof abilityId === 'string' && abilityId) status.source = abilityId;
    if (!Array.isArray(actor.statuses)) actor.statuses = [];
    actor.statuses.push(status);
    activateStatusCombos(actor,'overwatch',actor.id,breakdown);
    return status;
  }

  /**
   * Проверка дежурства после того, как юнит переместился. Для каждого
   * наблюдателя с зарядом overwatch, если mover — противоположной стороны,
   * жив, виден (LOS) и в дальности его оружия, — обычный выстрел (оружие
   * наблюдателя, без AP и кулдаунов) и трата одного заряда; на нуле статус
   * снимается. Один вызов — один выстрел на наблюдателя; если после выстрела
   * заряды остались, overwatch остаётся.
   * @param {string} moverId кто переместился
   * @returns {Array<Object>} события: поля результата атаки (hit/crit/damage/
   *   targetHp/weapon/breakdown/…) плюс watcherId, targetId, charges, ended
   */
  function overwatchTrigger(moverId, options) {
    const mover = unit(moverId);
    if(mover?.talentMoveProtected){mover.talentMoveProtected=false;return [];}
    if (!mover || mover.overwatchDone || mover.inVent) return [];
    const events = [];
    for (const watcher of units) {
      if (!watcher || watcher.dead || watcher.downed || watcher.inVent) continue;
      if (watcher.id === mover.id || !isFoe(watcher,mover)) continue;
      const status = statusOf(watcher, 'overwatch');
      if (!status || !(num(status.value) > 0)) continue;
      /* цель уже снята предыдущим наблюдателем — остальные не стреляют */
      if (mover.dead || mover.downed || isOver()) break;
      /* дальность сектора — лучшее оружие наблюдателя, им же и стреляем */
      let slot = 'handR';
      let reach = 0;
      for (const hand of ['handL', 'handR']) {
        const w = weaponOf(watcher, hand);
        if (w && num(w.range) > reach) { reach = num(w.range); slot = hand; }
      }
      if (!(reach > 0)) continue;
      if (cellDistance(watcher, mover) > reach + EPS) continue;
      if (!losAllows(watcher, mover)) continue;
      /* конус: вход и выход из сектора оба провоцируют */
      const arc = num(rules.overwatchArcDegrees, 90);
      const from = mover.lastFrom;
      const inside = (x, z) => inFrontSector(watcher, { x, z }, arc);
      if (!inside(mover.x, mover.z) && !(from && inside(from.x, from.z))) continue;
      /* строка способности перед пачкой атаки: журнал называет стрелка
         реакции, а не движущегося (translateLog берёт actor из неё) */
      const source = typeof status.source === 'string' && status.source ? status.source : '';
      const apNow = apText(watcher.ap);
      pushLog([`${watcher.id}: ability ${source || 'overwatch'} -> ${mover.id} (ap ${apNow} -> ${apNow})`]);
      /* за провокацию до двух выстрелов, пока есть заряды */
      let fired = 0;
      while (fired < 2 && num(status.value) > 0 && !mover.dead && !mover.downed && !isOver()) {
        const shot = resolveAttack(watcher.id, mover.id, {
          weaponSlot: slot,movementReaction:true,
          ignoreCover: options && options.ignoreCover === true
        }, true);
        if (!shot.ok) break;
        fired += 1;
        status.value = num(status.value) - 1;
        events.push(Object.assign({}, shot, {
          watcherId: watcher.id,
          targetId: mover.id,
          charges: Math.max(0, num(status.value)),
          ended: !(status.value > 0)
        }));
      }
      if (fired > 0 && !(status.value > 0)) {
        watcher.statuses = watcher.statuses.filter(s => s !== status);
        pushLog([`${watcher.id}: status overwatch ends`]);
      }
    }
    if (events.length) {
      /* остались заряды у наблюдателей — второй заход в этом ходу возможен */
      const left = units.some(w => w && !w.dead && !w.downed && w.side !== mover.side
        && num((statusOf(w, 'overwatch') || {}).value) > 0);
      if (!left) mover.overwatchDone = true;
    }
    return events;
  }

  /* ── прогноз для наведения: без броска ── */
  // The visual cover pose needs only the default attack's cover/flank projection,
  // not damage ranges, d20 hit enumeration, status snapshots, AP or resistance.
  // These checks exactly match forecast() with no options: attacker, target and
  // default weapon; attackPlan has no additional failure conditions in that case.
  // Both queries share coverState and flankActiveOf, including the no-LOS rule.
  function coverForecast(attackerId,targetId) {
    const attacker=unit(attackerId), target=unit(targetId);
    if(!attacker)return {ok:false,error:'no-unit'};
    if(!target)return {ok:false,error:'no-target'};
    if(!weaponOf(attacker,'handR'))return {ok:false,error:'no-weapon'};
    const state=coverState(grid,target,attacker,rules);
    return {ok:true,error:null,cover:state.cover,flanked:flankActiveOf(state,rules)};
  }

  function forecast(attackerId, targetId, options) {
    const attacker = unit(attackerId);
    const target = unit(targetId);
    if (!attacker) return { ok: false, error: 'no-unit' };
    if (!target) return { ok: false, error: 'no-target' };
    if(isCivilian(attacker)||isCivilian(target)||target.escaped)return {ok:false,error:'bad-target'};
    const plan = attackPlan(attacker, target, options);
    if (!plan.ok) return { ok: false, error: plan.error };

    const bounds = plan.diceSpec === null ? { min: 0, max: 0 } : (specBounds(plan.diceSpec) || { min: 0, max: 0 });
    const baseMin = directProtection(target,damageFrom(plan,bounds.min, false)).amount;
    const baseMax = directProtection(target,damageFrom(plan,bounds.max, false)).amount;
    const critMin = directProtection(target,damageFrom(plan,bounds.min, true)).amount;
    const critMax = directProtection(target,damageFrom(plan,bounds.max, true)).amount;

    let hits = 0;
    let damageSum = 0;
    let damageMin = Infinity;
    let damageMax = 0;
    for (let face = 1; face <= ATTACK_DIE; face++) {
      const { hit, rawCrit } = attackOutcome(face, plan);
      const guard=directProtection(target,0).victim;
      const crit=rawCrit&&!(droneHas(guard,'critGuard')&&num(guard.droneCritGuardUsed)<num(droneUpgrade(guard,'drone_compensator').critUses,1));
      if (!hit) continue;
      hits += 1;
      const faceMin = crit ? critMin : baseMin;
      const faceMax = crit ? critMax : baseMax;
      if (faceMin < damageMin) damageMin = faceMin;
      if (faceMax > damageMax) damageMax = faceMax;
      damageSum += (faceMin + faceMax) / 2;
    }

    const hitChance = (hits / ATTACK_DIE) * 100;
    const damageAvg = hits > 0 ? damageSum / hits : 0;
    /* видимость — отдельным полем: интерфейс показывает «не видно цели», а не
       выводит её из укрытия. canAttack — можно ли ударить по правилам боя:
       без линии видимости удар запрещён (rules.losBlocksAttack). */
    const los = hasLineOfSight(attacker.x, attacker.z, target.x, target.z);
    return {
      ok: true,
      error: null,
      los,
      canAttack: los || rules.losBlocksAttack === false,
      hitChance,
      hitFaces: hits,
      damageMin: hits > 0 ? damageMin : 0,
      damageMax: hits > 0 ? damageMax : 0,
      damageAvg,damageTargetId:directProtection(target,0).victim.id,apCost:plan.apCost,
      rearAttack: plan.rearAttack,
      rearMultiplier: plan.rearMultiplier,
      pointBlankMod: plan.pointBlankMod,
      /* статусы цели: карточка противника (и героя, когда цель — герой)
         показывает их тем же снимком, что и очередь ходов */
      statuses: statusSnapshot(target),
      cover: plan.cover,
      flanked: plan.flanked,
      dc: plan.dc,
      dcParts: plan.dcParts,
      mod: plan.mod,
      dice: plan.diceSpec,
      flat: plan.flat,
      dr: plan.dr,
      pierce: plan.pierce,
      /* тип урона и множитель сопротивлений: damageMin/Max/Avg уже через damageFrom */
      damageType: plan.damageType,
      resist: plan.resist
    };
  }

  /* ── способности ── */
  /* Рывок идёт по клеткам прямой, а не по маршруту A*: он не огибает
     препятствия, а обрывается на первой стене или юните — «не сквозь стены,
     не сквозь врагов». Останавливается на центре последней свободной клетки,
     куда хватает effect.move метров. */
  function dash(actor, destination, maxMeters, breakdown,effect={}) {
    if (!grid) {
      breakdown.push(`${actor.id}: dash skipped (no-grid)`);
      return 0;
    }
    const fromPoint = { x: actor.x, z: actor.z };
    const from = cellOf(grid, actor.x, actor.z);
    const to = cellOf(grid, destination.x, destination.z);
    const cells = lineCells(grid, from, to);
    let px = actor.x, pz = actor.z;
    let prev = from;
    let moved = 0;
    let reached = null;const passed=[];let victims=[];
    const route = [];
    let reachedRoute = null;
    for (const cell of cells) {
      if (cell.i === from.i && cell.j === from.j) continue;
      const index = cell.j * grid.w + cell.i;
      if (grid.blocked[index]) break;
      const occupant=isCellOccupied(cell.i,cell.j,actor.id)?unit(occupied.get(index)):null;
      if(occupant&&(!effect.dashDamage||!isFoe(occupant,actor)))break;
      /* диагональ сквозь угол стены или юнита — тоже стена */
      if (prev.i !== cell.i && prev.j !== cell.j) {
        if (grid.blocked[prev.j * grid.w + cell.i] || grid.blocked[cell.j * grid.w + prev.i]) break;
        if (isCellOccupied(cell.i, prev.j, actor.id) || isCellOccupied(prev.i, cell.j, actor.id)) break;
      }
      const centre = centreOfCell(cell);
      const step = Math.hypot(centre.x - px, centre.z - pz);
      if (moved + step > maxMeters + EPS) break;
      moved += step;
      px = centre.x;
      pz = centre.z;
      route.push({ x: centre.x, z: centre.z });
      if(occupant){if(!passed.includes(occupant))passed.push(occupant);}else{reached=centre;victims=passed.slice();reachedRoute=route.slice();}
      prev = cell;
    }
    if (!reached || !(moved > EPS)) {
      breakdown.push(`${actor.id}: dash skipped (too close)`);
      return 0;
    }
    faceTowards(actor, actor, reached);
    actor.lastFrom = { x: actor.x, z: actor.z };
    actor.x = reached.x;
    actor.z = reached.z;
    setMovePath(actor, reachedRoute || [], reached, fromPoint);
    actor.movedThisTurn = true;
    registerGearMove(actor,moved,false);
    refreshOccupancy();
    breakdown.push(`${actor.id}: dash ${moved.toFixed(1)} m`);
    if(effect.dashDamage)for(const victim of victims){
      if(victim.dead||victim.downed)continue;
      const armor=armorOf(victim),rolled=num(rollSpec(effect.dashDamage,rng))+num(actor.attrs?.[effect.dashDamageAttr]);
      const rawAmount=damageFrom({flat:0,dr:num(armor.dr),resist:resistMultiplier(victim,armor,'physical'),minDamage:num(rules.minDamage)},rolled,false);
      const amount=Math.max(0,Math.round(rawAmount*(1+effectValue(victim,'incoming_area_damage')/100)));
      const before=victim.hp;applyDamage(victim,amount,[],false,actor);breakdown.push(`sweep ${actor.id} -> ${victim.id}: dmg ${amount}, hp ${before} -> ${victim.hp}${victim.dead?' dead':victim.downed?' downed':''}`);
    }
    beginTalentMove(actor);opportunityAttacks(actor, actor.lastFrom, 'leave');
    return moved;
  }

  function nearestHostile(actor) {
    let best = null;
    for (const other of units) {
      if (other.dead || !isFoe(other,actor)) continue;
      const gap = dist(actor, other);
      if (!best || gap < best.gap) best = { gap, unit: other };
    }
    return best ? best.unit : null;
  }

  function areaTargets(actor, centre, radius) {
    const out = [];
    for (const other of units) {
      if (other.dead || other.inVent || !isFoe(other,actor)) continue;
      if (dist(centre, other) <= radius + EPS) out.push(other);
    }
    return out;
  }

  /**
   * Применить способность.
   * @param {string} actorId чей ход
   * @param {string} abilityId способность
   * @param {string} [targetId] цель (юнит); без неё цель — сам действующий
   * @param {{destination?:{x:number,z:number}}} [options] для рывка с
   *   effect.pickCell — выбранная игроком клетка (её центр)
   */
  function consumeGearItem(actor,id) {
    if(!id)return null;
    const gs=gearRuntime(actor), chance=effectOf(actor,'consumable_chance_not_spent');
    if(chance&&rng()<num(chance.percent)/100)return false;
    (gs.spentConsumables ||= []).push(id);
    if(actor.kind==='enemy'&&actor.items)actor.items[id]=Math.max(0,num(actor.items[id])-1);
    return true;
  }
  function equipmentRefunds() {
    if(status()!=='victory')return [];
    const refunds=[];
    for(const actor of units){
      const gs=gearRuntime(actor), spec=effectOf(actor,'victory_refund_random_spent_consumable');
      if(actor.kind!=='hero'||gs.refundClaimed||!spec||!gs.spentConsumables?.length)continue;
      gs.refundClaimed=true;
      const i=Math.min(gs.spentConsumables.length-1,Math.floor(rng()*gs.spentConsumables.length));
      refunds.push({id:gs.spentConsumables[i],memberId:actor.id,count:1});
    }
    return refunds;
  }
  function gearHealing(actor,target,before,consumable=false) {
    const restored=Math.max(0,target.hp-before);
    if(!restored)return;
    const dr=effectOf(target,'after_heal_dr');
    if(dr)gearRuntime(target).healDr=num(dr.value);
    if(actor!==target&&actor.side===target.side){
      const gs=gearRuntime(actor), cleanse=effectOf(actor,'first_ally_heal_cleanse_statuses');
      if(cleanse&&!gs.healCleanseUsed){gs.healCleanseUsed=true;cleanseStatus(target,num(cleanse.value,1));}
      const gemini=consumable&&effectOf(actor,'ally_medkit_heal_self_percent');
      if(gemini&&!actor.downed&&!actor.dead){
        const prev=actor.hp;actor.hp=Math.min(actor.maxHp,actor.hp+Math.round(restored*num(gemini.percent)/100));
        if(actor.hp>prev&&effectOf(actor,'after_heal_dr'))gearRuntime(actor).healDr=effectValue(actor,'after_heal_dr');
      }
    }
  }
  function gearMedkitCost(actor,base,id) {
    const spec=id==='medkit'?effectOf(actor,'medkit_ap_cost'):null;
    return spec&&base>0?Math.max(num(spec.min,1),base+num(spec.value)):base;
  }
  function useAbility(actorId, abilityId, targetId, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const actor = unit(actorId);
    const guard = guardActor(actor);
    // Sole exception is the private constructor-time area action below.
    if (guard && !(guard==='not-turn'&&actor===openingActor)) return { ok: false, error: guard, breakdown: [] };
    if(isCivilian(actor)||isCivilian(unit(targetId))||unit(targetId)?.escaped)return {ok:false,error:'bad-target',breakdown:[]};
    const ability = abilityDefinition(abilityId, actor);
    if (!ability) return { ok: false, error: 'no-ability', breakdown: [] };
    if (Array.isArray(actor.abilities) && (actor.strictAbilities || actor.abilities.length > 0)
      && !actor.abilities.includes(abilityId)) {
      return { ok: false, error: 'not-known', breakdown: [] };
    }

    const effect = ability.effect && typeof ability.effect === 'object' ? ability.effect : {};
    /* прицельный выстрел и опорный огонь живут только со стрелковым оружием */
    if ((effect.weaponRange === true && !(maxShotRange(actor) > 0)) || (effect.activeWeaponRange === true && !(activeWeaponRange(actor) > 0))) {
      return { ok: false, error: 'no-weapon', breakdown: [] };
    }
    /* эффект, которого ядро не знает, не списывает AP: пусть вызывающий видит
       отказ, а не потраченный ход */
    if (!effectSupported(effect)) return { ok: false, error: 'not-implemented', breakdown: [] };
    /* ядро исполняет только реакцию на движение (опорный огонь); прочие
       значения reaction — не выдумываем поведение */
    if (effect.reaction !== undefined && effect.reaction !== 'enemyMove') {
      return { ok: false, error: 'not-implemented', breakdown: [] };
    }
    if (effect.requiresStill && actor.movedThisTurn) return { ok: false, error: 'moved', breakdown: [] };
    const apCost = isWeaponAbility(ability)?talentAttackCost(actor,num(ability.ap)):gearMedkitCost(actor,num(ability.ap),effect.requiresItem);
    if (!isWeaponAbility(ability)&&actor.ap < apCost) return { ok: false, error: 'no-ap', breakdown: [] };
    if (num(actor.cooldowns[abilityId]) > 0) return { ok: false, error: 'cooldown', breakdown: [] };
    if(ability.drone&&num(actor.droneUses?.[abilityId])>0&&(!droneHas(actor,'parallel')||ability.oncePerBattle||num(actor.droneUses[abilityId])>=2||(actor.droneDoubleIds||[]).length>=num(droneUpgrade(actor,'drone_parallel').doubleLimit,1)))return {ok:false,error:'cooldown',breakdown:[]};
    if (ability.oncePerBattle && actor.usedOnce.includes(abilityId)) {
      return { ok: false, error: 'once', breakdown: [] };
    }
    if (effect.requiresItem && !(num(actor.items && actor.items[effect.requiresItem]) > 0)) {
      return { ok: false, error: 'no-item', breakdown: [] };
    }

    /* выбор клетки: рывок или голограмма. Проверяем до списания AP */
    const moves = Number.isFinite(effect.move) && effect.move > 0;
    if(moves&&statusOf(actor,'bastion'))return {ok:false,error:'bastion',breakdown:[]};
    const decoySpec = effect.decoy && typeof effect.decoy === 'object' ? effect.decoy : null;
    const coverSpec = effect.portableCover && typeof effect.portableCover === 'object'
      ? effect.portableCover : null;
    const picksCell = effect.pickCell === true && (moves || decoySpec || coverSpec
      || !!(effect.area || effect.smoke || effect.hazard));
    /* бросок летит в любую клетку, включая занятую врагом: там и бывает
       главная цель гранаты */
    const throwable = !!(effect.area || effect.smoke || effect.hazard);
    let destination = opts.destination && Number.isFinite(opts.destination.x) && Number.isFinite(opts.destination.z)
      ? { x: opts.destination.x, z: opts.destination.z }
      : null;
    if (destination) {
      if (!picksCell) return { ok: false, error: 'bad-target', breakdown: [] };
      const landing = cellOf(grid, destination.x, destination.z);
      if(!grid||landing.i<0||landing.i>=grid.w||landing.j<0||landing.j>=grid.h||grid.blocked[cellIndex(landing)])return {ok:false,error:'bad-target',breakdown:[]};
      if (moves) {
        if (cellDistance(actor, destination) > num(effect.move) + EPS) {
          return { ok: false, error: 'range', breakdown: [], distance: cellDistance(actor, destination), range: num(effect.move) };
        }
        const dashTo = centreOfCell(landing);
        if (fearBlocks(actor, dashTo.x, dashTo.z)) return { ok: false, error: 'feared', breakdown: [] };
        if (!lineClearFor(actor,actor,destination,!!effect.dashDamage)) return { ok: false, error: 'bad-target', breakdown: [] };
      }
      if(decoySpec&&num(decoySpec.reach)>0){if(cellDistance(actor,destination)>decoySpec.reach+EPS||!losAllows(actor,destination))return {ok:false,error:'range',breakdown:[]};}
      if ((decoySpec&&!decoySpec.reach)||coverSpec) {
        const mine = cellOf(grid, actor.x, actor.z);
        const adjacent = Math.max(Math.abs(landing.i - mine.i), Math.abs(landing.j - mine.j)) <= 1
          && !(landing.i === mine.i && landing.j === mine.j);
        if (!adjacent) return { ok: false, error: 'bad-target', breakdown: [] };
      }
      if (!throwable && isCellOccupied(landing.i, landing.j, actor.id)) {
        return { ok: false, error: 'occupied', breakdown: [] };
      }
    }

    const targetKind = typeof ability.target === 'string' ? ability.target : 'self';
    /* бросок на клетку (граната): цели-юнита нет, точка - клетка назначения */
    const aimPoint = opts.destination && Number.isFinite(opts.destination.x) && Number.isFinite(opts.destination.z)
      ? { x: opts.destination.x, z: opts.destination.z } : null;
    const cellAim = targetKind === 'area' && aimPoint && effect.pickCell === true;
    const target = cellAim
      ? {
          id: 'cell', name: '', side: null, kind: 'cell',
          x: aimPoint.x, z: aimPoint.z, hp: 0, maxHp: 0, statuses: []
        }
      : targetKind === 'self'
        ? (targetId ? unit(targetId) : actor)
        : unit(targetId);
    if (!target) return { ok: false, error: 'no-target', breakdown: [] };
    if (target.dead) return { ok: false, error: 'dead-target', breakdown: [] };
    if(targetKind==='enemy'&&actor.side==='party'&&!visibleToParty(target))return {ok:false,error:'not-visible',breakdown:[]};
    if (targetKind === 'self' && target.id !== actor.id) {
      return { ok: false, error: 'bad-target', breakdown: [] };
    }
    if (targetKind === 'ally' && target.side !== actor.side) {
      return { ok: false, error: 'bad-target', breakdown: [] };
    }
    if (targetKind === 'enemy' || targetKind === 'area') {
      if (target.side === actor.side) return { ok: false, error: 'bad-target', breakdown: [] };
    }
    if(effect.requiredTargetClass&&unitClass(target)!==effect.requiredTargetClass)return {ok:false,error:effect.requiredTargetClass==='mechanical'?'nonmechanical':'nonorganic',breakdown:[]};
    if(effect.droneStabilize&&(!target.downed||target.dead))return {ok:false,error:'not-downed',breakdown:[]};
    if(effect.droneTherapy&&target.downed)return {ok:false,error:'bad-target',breakdown:[]};
    if((effect.intercept||Number.isFinite(effect.grantNextAp)||effect.jointAttack)&&target.id===actor.id)return {ok:false,error:'self-target',breakdown:[]};
    if(effect.healAttr&&target.downed)return {ok:false,error:'bad-target',breakdown:[]};
    let chosenStatus=opts.statusId;
    const triage=talentEffect(actor,'triage').healCleanseAll,field=talentEffect(actor,'field_protocol').healCleanse;
    const eligibleHeal=effect.heal!=null&&target.id!==actor.id&&target.side===actor.side&&target.hp<target.maxHp*(triage?.belowHpFraction??field?.belowHpFraction??0);
    const healCleanAll=eligibleHeal&&triage&&!actor.triageUsed;
    const healCleanOne=eligibleHeal&&field&&!triage;
    const healNegative=(target.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id));
    if(healCleanOne&&healNegative.length){if(!chosenStatus&&healNegative.length===1)chosenStatus=healNegative[0].id;if(!healNegative.some(st=>st.id===chosenStatus))return {ok:false,error:'select-status',statuses:healNegative.map(st=>st.id),breakdown:[]};}
    if(effect.chooseStatus){
      const negative=(target.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id));
      if(!negative.length)return {ok:false,error:'no-negative-status',breakdown:[]};
      if(!chosenStatus&&negative.length===1)chosenStatus=negative[0].id;
      if(!negative.some(st=>st.id===chosenStatus))return {ok:false,error:'select-status',statuses:negative.map(st=>st.id),breakdown:[]};
    }
    let jointEnemy=null;
    if(effect.jointAttack){
      jointEnemy=unit(opts.attackTargetId);
      if(!jointEnemy)return {ok:false,error:'select-joint-target',breakdown:[]};
      if(target.dead||target.downed||target.inVent||statusOf(target,'stunned')||jointEnemy.inVent||jointEnemy.dead||jointEnemy.side===actor.side||!losAllows(target,jointEnemy))return {ok:false,error:'joint-invalid',breakdown:[]};
      const weapon=weaponOf(target,'handR');
      if(!weapon||cellDistance(target,jointEnemy)>num(weapon.range)+EPS)return {ok:false,error:'joint-invalid',breakdown:[]};
    }
    const range = effect.activeWeaponRange === true ? activeWeaponRange(actor) : effect.weaponRange === true ? maxShotRange(actor) : adjustedAbilityRange(actor,ability);
    if (range > 0 && cellDistance(actor, target) > range + EPS) {
      return { ok: false, error: 'range', breakdown: [], distance: cellDistance(actor, target), range };
    }
    /* Прицел, подавление и удар по врагу с модификатором точности — атаки.
       Бросок, списание ОД, кулдаун и эффекты попадания выполняются один раз. */
    if (isWeaponAbility(ability)) {
      let weaponSlot;
      if(effect.weaponRange){const lh=weaponOf(actor,'handL'),rh=weaponOf(actor,'handR');if(num(lh?.range)>num(rh?.range))weaponSlot='handL';}
      return resolveAttack(actorId,target.id,{ability:abilityId,weaponSlot},false);
    }
    /* способность в врага требует видимости, как и удар; на себя, союзника и
       по площади — нет: стена не мешает лечить своего или бить по точке */
    if ((targetKind === 'enemy'||ability.drone&&targetKind==='ally') && !losAllows(actor, target)) {
      return { ok: false, error: 'no-los', breakdown: [] };
    }

    const breakdown = [];
    const apBefore = actor.ap;
    actor.ap -= apCost;
    const consumableSpent=consumeGearItem(actor,effect.requiresItem);
    if(ability.comboDiscount)actor.statuses=actor.statuses.filter(s=>s.id!=='battle_ready');
    if(ability.drone){
      actor.droneUses=actor.droneUses||{};actor.dronePending=actor.dronePending||{};
      actor.droneUses[abilityId]=(actor.droneUses[abilityId]||0)+1;
      const limit=num(droneUpgrade(actor,'drone_parallel').doubleLimit,1),canParallel=droneHas(actor,'parallel')&&!ability.oncePerBattle&&ability.cooldown>0;
      if(canParallel&&(actor.droneDoubleIds||[]).length<limit&&actor.droneUses[abilityId]===1){actor.dronePending[abilityId]=ability.cooldown;}
      else {actor.cooldowns[abilityId]=ability.cooldown;delete actor.dronePending[abilityId];if(canParallel&&actor.droneUses[abilityId]===2){(actor.droneDoubleIds??=[]).push(abilityId);if(actor.droneDoubleIds.length>=limit){for(const [id,cd] of Object.entries(actor.dronePending))actor.cooldowns[id]=cd;actor.dronePending={};}}}
    }else if (Number.isFinite(ability.cooldown) && ability.cooldown > 0) {actor.cooldowns[abilityId] = ability.cooldown;}
    if (ability.oncePerBattle) actor.usedOnce.push(abilityId);
    breakdown.push(`${actor.id}: ability ${abilityId} -> ${target.id} (ap ${apText(apBefore)} -> ${apText(actor.ap)})`);

    let jointResult=null,droneShot=null;
    if(effect.droneTherapy){addStatus(target,'drone_therapy',num(effect.duration,2)+(target===actor?1:0),effect.droneTherapy,actor.id,breakdown);breakdown.push(`${target.id}: drone therapy`);}
    if(effect.droneStabilize)target.droneStabilized=Math.max(num(target.droneStabilized),num(effect.droneStabilize));
    if(effect.droneScout){addStatus(actor,'drone_scout',num(effect.duration,1),effect.droneScout,actor.id,breakdown);breakdown.push(`${actor.id}: drone scout`);}
    if(effect.droneTracking){addStatus(target,'drone_tracking',num(effect.duration,2),null,actor.id,breakdown);breakdown.push(`${target.id}: drone tracking`);}
    if(effect.droneAdrenaline){actor.ap+=2;actor.apDebt=num(actor.apDebt)-2;breakdown.push(`${actor.id}: ap ${apText(apBefore)} -> ${apText(actor.ap)}`);}
    if(effect.droneStrike){const armor=armorOf(target),cover=coverState(grid,target,actor,rules),dc=num(rules.hitBase)+num(armor.def)+statusDefOf(target)+(cover.cover==='full'?num(rules.coverFull):cover.cover==='half'?num(rules.coverHalf):0);const mod=num(actor.attrs?.tech)+(droneHas(actor,'tech')?1:0),roll=die(rng,ATTACK_DIE),hit=roll===20||(roll!==1&&roll+mod>=dc);let damage=0;
      if(hit){damage=damageFrom({flat:0,dr:num(armor.dr),minDamage:num(rules.minDamage),critMultiplier:1,resist:resistMultiplier(target,armor,'thermal')},num(rollSpec(effect.droneStrike,rng)),false);const before=target.hp;applyDamage(target,damage,breakdown,false,actor);registerDirectGearHit(target,before);}
      droneShot={hit,roll,total:roll+mod,dc,damage};breakdown.push(`d20=${roll}`, `total=${roll+mod} ${hit?'hit':'miss'}`);
    }
    if(effect.intercept)addStatus(target,'intercepted',1,null,actor.id,breakdown);
    if(effect.bastion)addStatus(actor,'bastion',1,null,actor.id,breakdown);
    if(effect.teamInspired)for(const ally of units){
      if(ally.id===actor.id||ally.side!==actor.side||ally.dead||ally.downed||dist(actor,ally)>num(effect.teamInspired)+EPS)continue;
      addStatus(ally,'inspired',statusTurns('inspired',effect),null,actor.id,breakdown);breakdown.push(`${ally.id}: status inspired`);
    }
    if(effect.jointAttack)jointResult=resolveAttack(target.id,jointEnemy.id,{joint:true},true);
    if(Number.isFinite(effect.grantNextAp)){
      const scale=effect.grantApScale||{},amount=effect.grantNextAp+(num(actor.attrs?.[scale.attr])>=num(scale.threshold,Infinity)?num(scale.bonus):0);
      target.nextApBonus=Math.max(num(target.nextApBonus),amount);breakdown.push(`${target.id}: next ap +${amount}`);
    }
    if(effect.paralytic){
      for(const victim of areaTargets(actor,target,num(effect.area))){
        if(victim.downed||victim.dead||unitClass(victim)!=='organic')continue;
        if(droneHas(victim,'areaEvade')&&rng()<.5){breakdown.push(`${victim.id}: drone evade`);continue;}
        if(!resistsStatus(victim,effect,actor,ability,'pinned',breakdown)&&addStatus(victim,'pinned',statusTurns('pinned',effect),null,actor.id,breakdown))breakdown.push(`${victim.id}: status pinned`);
      }
    }
    if(effect.flash){
      for(const victim of areaTargets(actor,target,num(effect.area))){
        if(victim.downed||victim.dead)continue;
        if(droneHas(victim,'areaEvade')&&rng()<.5){breakdown.push(`${victim.id}: drone evade`);continue;}
        const resisted=resistsStatus(victim,effect,actor,ability,'stunned',breakdown),id=resisted?'disoriented':'stunned';
        if(addStatus(victim,id,statusTurns(id,effect),null,actor.id,breakdown))breakdown.push(`${victim.id}: status ${id}`);
      }
    }
    const damage = effect.damage;
    if (damage !== undefined && damage !== null) {
      /* урон способности: тип — свой у способности (иначе rules.defaultDamageType),
         множитель — resist цели × resist её брони; stunClass (ЭМИ) оглушает
         только цель этого класса (технику), органика получает лишь урон */
      const stunClass = classNameOf(effect.stunClass);
      const amountFor = (victim, rolled) => {
        const armor = armorOf(victim);
        return damageFrom({
          flat: num(rolled),
          dr: num(armor.dr),
          minDamage: num(rules.minDamage),
          critMultiplier: 1,
          resist: resistMultiplier(victim, armor, damageTypeOf(effect, null))
        }, 0, false);
      };
      const stunHit = (victim) => {
        if (!stunClass || unitClass(victim) !== stunClass) return;
        addStatus(victim, 'stunned', statusTurns('stunned', effect), null, actor.id, breakdown);
        breakdown.push(`${victim.id}: status stunned`);
      };
      const sweep = effect.cone ? coneTargets(actor, target, effect.cone)
        : (effect.line ? lineTargets(actor, target, effect.line) : null);
      if (sweep) {
        /* урон по форме: одна строка на жертву. Внутренние строки applyDamage
           не выпускаем - иначе журнал показывал двойное попадание */
        for (const victim of sweep) {
          if(droneHas(victim,'areaEvade')&&rng()<.5){breakdown.push(`${victim.id}: drone evade`);continue;}
          const rolled = rollSpec(damage, rng);
          const amount = Math.max(0,Math.round(amountFor(victim, rolled)*(1+effectValue(victim,'incoming_area_damage')/100)));
          const before = victim.hp;
          applyDamage(victim, amount, [],false,actor);
          const ended = victim.dead ? ' dead' : (victim.downed ? ' downed' : '');
          breakdown.push(`sweep ${actor.id} -> ${victim.id}: dmg ${amount}, hp ${before} -> ${victim.hp}${ended}`);
          stunHit(victim);
        }
      } else if (targetKind === 'area') {
        const radius = num(effect.area);
        let areaAmount = 0;
        for (const victim of areaTargets(actor, target, radius)) {
          if(droneHas(victim,'areaEvade')&&rng()<.5){breakdown.push(`${victim.id}: drone evade`);continue;}
          const rolled = rollSpec(damage, rng);
          const amount = Math.max(0,Math.round(amountFor(victim, rolled)*(1+effectValue(victim,'incoming_area_damage')/100)));
          if (!areaAmount) areaAmount = amount;
          breakdown.push(`area ${victim.id}: dmg ${amount}`);
          applyDamage(victim, amount, breakdown,false,actor);
          stunHit(victim);
        }
        /* то же пламя/ЭМИ достаётся переносным укрытиям в радиусе */
        if (areaAmount > 0) damageCoversInArea(target, radius, areaAmount, breakdown);
      } else {
        const rolled = rollSpec(damage, rng);
        const amount = amountFor(target, rolled);
        const before=target.hp;applyDamage(target, amount, breakdown,false,actor);registerDirectGearHit(target,before);
        stunHit(target);
      }
    }

    if (effect.heal !== undefined && effect.heal !== null) {
      if (!target.downed) {
        let rolled = num(rollSpec(effect.heal, rng))+num(actor.attrs?.[effect.healAttr]);
        if(effect.requiresItem)rolled=consumableHealing(actor,rolled);
        const before = target.hp;
        target.hp = Math.min(num(target.maxHp), before + rolled);
        gearHealing(actor,target,before,!!effect.requiresItem);
        breakdown.push(`${target.id}: heal ${rolled} hp ${before} -> ${target.hp}`);
        if(healCleanAll){const removed=cleanseStatus(target,target.statuses.length);if(removed>0)actor.triageUsed=true;breakdown.push(`${target.id}: cleanse ${removed}`);}
        else if(healCleanOne&&chosenStatus){const st=statusOf(target,chosenStatus);if(st&&st.id==='hacked'&&st.originalSide)target.side=st.originalSide;target.statuses=target.statuses.filter(x=>x!==st);breakdown.push(`${target.id}: cleanse 1`);}
      } else {
        breakdown.push(`${target.id}: heal skipped (downed)`);
      }
    }

    /* полевая помощь UNI-7: лечит всех союзников в радиусе и снимает по
       одному негативному статусу с каждого */
    if (effect.healAllies && typeof effect.healAllies === 'object') {
      const spec = effect.healAllies;
      const radius = Math.max(0, num(spec.radius, 5)+effectValue(actor,'healing_ability_range'));
      const count = Math.max(0, Math.floor(num(spec.cleanse, 0)));
      let healed = 0;
      for (const ally of units) {
        if (!ally || ally.dead || ally.side !== actor.side) continue;
        if (Math.hypot(ally.x - actor.x, ally.z - actor.z) > radius + EPS) continue;
        if (ally.downed) continue;
        const rolled = num(rollSpec(spec.heal, rng));
        const before = ally.hp;
        ally.hp = Math.min(num(ally.maxHp), before + rolled);
        gearHealing(actor,ally,before,false);
        if (count > 0) cleanseStatus(ally, count);
        breakdown.push(`${ally.id}: fieldcare ${rolled} hp ${before} -> ${ally.hp}`);
        healed += 1;
      }
      breakdown.push(`${actor.id}: fieldcare allies ${healed}`);
    }

    /* передача ОД союзнику (офицер): не выше apMax цели */
    if (Number.isFinite(effect.grantAp)) {
      const amount = Math.max(0, effect.grantAp);
      const before = num(target.ap);
      target.ap = Math.min(num(target.apMax), before + amount);
      breakdown.push(`${target.id}: ap ${apText(before)} -> ${apText(target.ap)}`);
    }

    /* дым: клетки закрывают взгляд, но не ход */
    if (grid && effect.smoke && typeof effect.smoke === 'object') {
      const turns = num(effect.smoke.turns, 2);
      const cells = num(effect.area) > 0 ? areaCells(target, num(effect.area))
        : [cellOf(grid, target.x, target.z)];
      for (const c of cells) applySmoke(c.j * grid.w + c.i, turns);
      breakdown.push(`${target.id}: smoke ${cells.length} cells`);
    }
    /* опасная клетка: огонь/пар/электричество */
    if (grid && effect.hazard && typeof effect.hazard === 'object') {
      const cells = num(effect.area) > 0 ? areaCells(target, num(effect.area))
        : [cellOf(grid, target.x, target.z)];
      let placed = 0;
      for (const c of cells) {
        const point = centreOfCell(c);
        const extended={...effect.hazard};
        if(typeof effect.requiresItem==='string'&&effect.requiresItem.startsWith('grenade_')&&['fire','acid'].includes(extended.type))extended.turns=num(extended.turns,2)+effectValue(actor,'own_grenade_zone_duration');
        if (addHazardAt(point.x, point.z, extended)) placed += 1;
      }
      breakdown.push(`${target.id}: hazard ${placed} cells`);
    }

    if (moves) {
      /* Рывок: выбранная клетка — туда; иначе к цели, а если способность на
         себя — к свободной клетке рядом с ближайшим врагом (у рывка в данных
         нет направления). В саму клетку юнита рывок не встаёт. */
      if (!destination) {
        const hostile = target.id === actor.id ? nearestHostile(actor) : target;
        destination = hostile ? (freeCellNear(actor, hostile) || { x: hostile.x, z: hostile.z }) : null;
      }
      if (destination) dash(actor,destination,effect.move,breakdown,effect);
      else breakdown.push(`${actor.id}: dash skipped (no-target)`);
    }
    if (effect.pinned) {
      addStatus(target, 'pinned', statusTurns('pinned', effect), null, actor.id, breakdown);
      breakdown.push(`${target.id}: status pinned`);
    }
    if (Number.isFinite(effect.mark)) {
      addStatus(target, 'marked', statusTurns('marked', effect), effect.mark, actor.id, breakdown);
      breakdown.push(`${target.id}: status marked +${effect.mark}`);
    }
    if (effect.stun && !resistsStatus(target,effect,actor,ability,'stunned',breakdown)) {
      addStatus(target, 'stunned', statusTurns('stunned', effect), null, actor.id, breakdown);
      breakdown.push(`${target.id}: status stunned`);
    }
    if (effect.scout) {
      addStatus(actor, 'scout', statusTurns('scout', effect), num(effect.vision));
      breakdown.push(`${actor.id}: status scout`);
    }
    if (effect.decoy) {
      const decoy = spawnDecoy(actor, effect.decoy, destination);
      if (decoy) breakdown.push(`${actor.id}: decoy ${decoy.id}`);
    }
    if (effect.portableCover) {
      const cover = deployCover(actor, effect.portableCover, destination);
      breakdown.push(cover ? `${actor.id}: cover ${cover.id}` : `${actor.id}: cover skipped`);
    }
    if (effect.removeCover) {
      addStatus(target, 'noCover', statusTurns('noCover', effect));
      breakdown.push(`${target.id}: status noCover`);
    }
    /* взлом техники: проверка tech против dc, успех переворачивает сторону
       на duration ходов; органику не взламываем */
    if (effect.hack) {
      const spec = effect.hack && typeof effect.hack === 'object' ? effect.hack : {};
      if (unitClass(target) !== 'mechanical') {
        breakdown.push(`${target.id}: hack skipped (not mechanical)`);
      } else {
        const dc = num(effect.dc, 12);
        const attr = typeof ability.attr === 'string' ? ability.attr : 'tech';
        const bonus = num(actor.attrs && actor.attrs[attr])+(attr==='tech'&&droneHas(actor,'tech')?1:0);
        const roll = die(rng, ATTACK_DIE);
        const total = roll + bonus;
        const success = roll === ATTACK_DIE || (roll !== 1 && total >= dc);
        breakdown.push(`hack: ${actor.id} d20=${roll} + ${attr} ${bonus} = ${total} vs ${dc} -> ${success ? 'success' : 'fail'}`);
        if(!success&&!actor.hackRefundUsed){const refund=Math.min(apCost,classPassiveValue(actor,'firstFailedHackRefund',combat));if(refund>0){actor.hackRefundUsed=true;actor.ap+=refund;breakdown.push(`${actor.id}: ap refund ${refund}`);}}
        if (success) {
          const status = addStatus(target, 'hacked', Math.max(1, num(spec.duration, 2)+effectValue(actor,'hack_success_extra_duration')), null, actor.id);
          if (status) {
            if (!status.originalSide) status.originalSide = target.side;
            target.side = actor.side;
            const gs=gearRuntime(actor), bonus=effectOf(actor,'first_successful_hack_ap');
            if(bonus&&!gs.hackApUsed){gs.hackApUsed=true;actor.ap+=num(bonus.value);}
            breakdown.push(`${target.id}: status hacked`);
          }
        }
      }
    }
    if (effect.cleanse) {
      /* снимается один негативный статус, а не все: так обещает описание */
      let removed;
      if(effect.chooseStatus){const old=target.statuses.length;const selected=statusOf(target,chosenStatus);if(chosenStatus==='hacked'&&selected?.originalSide)target.side=selected.originalSide;target.statuses=target.statuses.filter(st=>st.id!==chosenStatus);removed=old-target.statuses.length;}else removed=cleanseStatus(target,1);
      breakdown.push(`${target.id}: cleanse ${removed}`);
    }
    if (Number.isFinite(effect.ap)) {
      const boost=effect.requiresItem==='stimulator'?effectOf(actor,'stimulator_next_turn_ap'):null;
      const apValue=boost&&effect.ap===boost.from?num(boost.to):effect.ap;
      addStatus(target, 'stim', statusTurns('stim', effect)+(target===actor?1:0), apValue);
      breakdown.push(`${target.id}: status stim +${apValue} ap`);
    }
    /* effect.acc на себя/союзника — бонус к следующей атаке (заряд, прицел);
       на врага acc живёт в самой способности и применяется в attack() */
    if (Number.isFinite(effect.acc) && target.side === actor.side) {
      addStatus(target, 'aimed', statusTurns('aimed', effect), effect.acc);
      breakdown.push(`${target.id}: status aimed ${effect.acc}`);
    }
    /* effect.status — статус на цель способности (с проверкой targetClass) */
    if(!droneShot||droneShot.hit)applyEffectStatus(target, effect, breakdown, actor, ability);
    /* reaction: дежурство — заряд выстрела по врагу, который движется; статус
       ложится на самого стрелка (см. addOverwatch / overwatchTrigger) */
    if (effect.reaction === 'enemyMove') {
      const status = addOverwatch(actor, effect, abilityId,breakdown);
      breakdown.push(`${actor.id}: status overwatch +${status.value}`);
      /* остаток ОД вкладывается в наблюдение: полные 6 ОД дают 4 заряда
         (две провокации по два выстрела) */
      if (!effect.fixedCharges && actor.ap >= 3) {
        const more = addOverwatch(actor, effect, abilityId,breakdown);
        breakdown.push(`${actor.id}: status overwatch +${num(more.value) - num(status.value)}`);
      }
      /* наблюдение завершает ход: остаток ОД сгорает */
      if(!effect.fixedCharges){actor.ap=0;breakdown.push(`${actor.id}: turn ends`);}
    }

    pushLog(breakdown);
    return { ok: true, error: null, ability: abilityId, target: target.id, ap: actor.ap, breakdown,consumableSpent,...(droneShot||{}), ...(jointResult?{jointAttack:jointResult,jointActorId:target.id,jointTargetId:jointEnemy.id}:{}) };
  }

  /* ── падение и воскрешение ── */
  function revive(actorId, targetId) {
    const actor = unit(actorId);
    const target = unit(targetId);
    const guard = guardActor(actor);
    if (guard) return { ok: false, error: guard };
    if (!target) return { ok: false, error: 'no-target' };
    if (!target.downed || target.dead) return { ok: false, error: 'not-downed' };
    if (actor.id === target.id) return { ok: false, error: 'self-target' };
    if (target.side !== actor.side) return { ok: false, error: 'bad-target' };
    const touch=classReviveReach(actor,combat,num(rules.gridCellM)||1)+effectValue(actor,'healing_ability_range');
    if (cellDistance(actor, target) > touch + EPS) {
      return { ok: false, error: 'range', distance: cellDistance(actor, target), range: touch };
    }
    if (cellDistance(actor,target)>num(rules.gridCellM)+EPS&&!losAllows(actor,target))return {ok:false,error:'no-los'};
    const cost = gearMedkitCost(actor,num(rules.reviveAp),'medkit');
    if (actor.ap < cost) return { ok: false, error: 'no-ap' };

    actor.ap -= cost;
    const consumableSpent=consumeGearItem(actor,'medkit');
    const before=target.hp;
    const percent = effectValue(actor,'revived_ally_hp_percent',num(rules.reviveHpPercent));
    target.hp = Math.min(target.maxHp,Math.max(1,consumableHealing(actor,Math.round(target.maxHp * percent / 100))));
    target.downed = false;
    target.downedTurns = 0;
    gearHealing(actor,target,before,true);
    const breakdown = [
      `${actor.id}: revive ${target.id} (ap ${apText(actor.ap)})`,
      `${target.id}: hp ${target.hp} (${percent}% of ${target.maxHp})`
    ];
    pushLog(breakdown);
    return { ok: true, error: null, target: target.id, hp: target.hp, ap: actor.ap, breakdown,consumableSpent };
  }

  /* ── итог боя и трофеи ── */
  function status() {
    return isOver() || 'ongoing';
  }

  function loot() {
    const bag = new Map();
    for (const unitOfBattle of units) {
      if (unitOfBattle.kind !== 'enemy' || !unitOfBattle.dead) continue;
      const item = unitOfBattle.drop;
      if (typeof item !== 'string' || !item) continue;
      bag.set(item, num(bag.get(item)) + 1);
    }
    return Array.from(bag, ([item, count]) => ({ item, count }));
  }

  function log() {
    return logEntries.slice();
  }

  /* ── сериализация ── */
  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function snapshot() {
    return clone({
      rect,
      colliders,
      walls,
      covers,
      queue,
      turnIndex,
      round,
      units,
      log: logEntries,
      /* состояние реплик: антиспам и приоритеты переживают загрузку */
      barks: Array.from(barkState, ([id, value]) => [id, value]),
      /* поля боя: дым и опасные клетки — тоже состояние боя */
      smoke: Array.from(smoke),
      hazards: Array.from(hazards, ([index, hazard]) => [index, { ...hazard }])
    });
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    const list = Array.isArray(data.units) ? data.units : [];
    if (list.length === 0) return false;

    const rebuilt = [];
    const map = new Map();
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') return false;
      const unitCopy = makeUnit(raw);
      unitCopy.statuses = Array.isArray(raw.statuses) ? clone(raw.statuses) : [];
      unitCopy.cooldowns = raw.cooldowns && typeof raw.cooldowns === 'object' ? clone(raw.cooldowns) : {};
      unitCopy.usedOnce = Array.isArray(raw.usedOnce) ? raw.usedOnce.slice() : [];
      if(Array.isArray(raw.equipmentEffects))unitCopy.equipmentEffects=clone(raw.equipmentEffects);
      if(raw.gearRuntime&&typeof raw.gearRuntime==='object')unitCopy.gearRuntime=clone(raw.gearRuntime);
      unitCopy.weapons = raw.weapons && typeof raw.weapons === 'object'
        ? Object.assign({ handL: null, handR: null }, raw.weapons)
        : { handL: null, handR: null };
      unitCopy.attrs = normalizeAttrs(raw.attrs);
      rebuilt.push(unitCopy);
      map.set(unitCopy.id, unitCopy);
    }

    units.length = 0;
    byId.clear();
    for (const unitCopy of rebuilt) {
      units.push(unitCopy);
      byId.set(unitCopy.id, unitCopy);
    }
    /* счётчики голограмм и баррикад: продолжаем с максимума существующих id,
       иначе после загрузки новая голограмма получит id старой и byId потеряет
       одного из юнитов. Вывод из данных надёжнее новых полей снапшота: старые
       сейвы тоже работают. */
    let maxDecoy = decoySeq, maxCover = coverSeq;
    for (const unitCopy of rebuilt) {
      const decoy = /^decoy(\d+)$/.exec(unitCopy.id);
      if (decoy) maxDecoy = Math.max(maxDecoy, Number(decoy[1]));
    }
    decoySeq = maxDecoy;
    queue = Array.isArray(data.queue) && data.queue.length > 0
      ? data.queue.filter(id => byId.has(id))
      : rebuilt.map(u => u.id);
    if (queue.length === 0) queue = rebuilt.map(u => u.id);
    turnIndex = clampInt(num(data.turnIndex), 0, Math.max(0, queue.length - 1));
    round = Math.max(1, num(data.round, 1));
    logEntries = Array.isArray(data.log)
      ? data.log.map(entry => {
          const out = {
            round: num(entry && entry.round, round),
            text: String(entry && entry.text !== undefined ? entry.text : '')
          };
          /* поля удара восстанавливаются по наличию ключей, а не по истинности:
             0 и false у обычного выстрела тоже значение */
          if (entry && ('rearAttack' in entry || 'pointBlankMod' in entry)) {
            out.rearAttack = entry.rearAttack === true;
            out.rearMultiplier = num(entry.rearMultiplier, 1);
            out.pointBlankMod = num(entry.pointBlankMod);
          }
          if (entry && entry.targetId) out.targetId = entry.targetId;
          if (entry && entry.actorId) out.actorId = entry.actorId;
          return out;
        })
      : [];
    if (data.rect && typeof data.rect === 'object') {
      rect = data.rect;
      /* снапшот нового формата помнит стены и укрытия по отдельности; старый —
         один colliders, и он идёт в укрытия, как и во входе createBattle */
      const saved = Array.isArray(data.colliders) ? data.colliders : [];
      walls = Array.isArray(data.walls) ? data.walls : [];
      covers = Array.isArray(data.covers) ? data.covers : saved;
      colliders = walls.concat(covers);
      grid = battleGridOf(rect, walls, covers, cellSize);
    }
    /* баррикады (переносные укрытия) живут в covers, их id тоже продолжаются */
    for (const item of covers) {
      const cover = /^cover(\d+)$/.exec((item && item.id) || '');
      if (cover) coverSeq = Math.max(coverSeq, Number(cover[1]));
    }
    /* реплики: состояние из снапшота, старый снимок без него просто сбрасывает */
    barkState.clear();
    for (const pair of Array.isArray(data.barks) ? data.barks : []) {
      if (!Array.isArray(pair) || pair.length < 2 || !pair[1]) continue;
      barkState.set(String(pair[0]), pair[1]);
    }
    /* поля боя: дым восстанавливается через сетку, опасные клетки картой */
    smoke.clear();
    for (const pair of Array.isArray(data.smoke) ? data.smoke : []) {
      if (Array.isArray(pair)) applySmoke(Number(pair[0]), Number(pair[1]));
    }
    hazards.clear();
    for (const pair of Array.isArray(data.hazards) ? data.hazards : []) {
      if (Array.isArray(pair) && pair[1]) hazards.set(Number(pair[0]), { ...pair[1] });
    }
    /* юниты снова в центрах клеток: старый снапшот мог помнить положение
       модели, а не клетки */
    for (const unitCopy of units) snapToCellCentre(unitCopy);
    /* занятость — производная от позиций: после восстановления пересобираем */
    refreshOccupancy();
    return true;
  }

  /* ── снаряжение на ходу ─────────────────────────────────────────────────── */
  /**
   * Сменить оружие и броню юнита во время боя. Нужен потому, что юнит берёт
   * снаряжение не только при старте: смена в рюкзаке (src/core.js →
   * Items.equip шлёт событие) должна сразу влиять на слоты атаки и прогноз.
   * @param {string} unitId чей юнит
   * @param {{weapons?:{handL?:string|null,handR?:string|null}, armor?:string}} loadout
   * @returns {boolean} принято ли снаряжение (юнит есть)
   */
  function swapWeapon(unitId){
    const target=unit(unitId),guard=guardActor(target);if(guard)return {ok:false,error:guard};
    if(target.weaponMode!=='reserve'||!target.weapons?.handL||target.weapons.handL===target.weapons.handR)return {ok:false,error:'no-weapon'};
    const gs=gearRuntime(target), free=effectOf(target,'first_weapon_switch_ap_cost')&&!gs.firstSwitchUsed;
    const cost=free?effectValue(target,'first_weapon_switch_ap_cost'):Math.max(0,num(rules.reserveSwapAp,1));if(target.ap<cost)return {ok:false,error:'no-ap'};
    if(free)gs.firstSwitchUsed=true;gs.switched=true;
    [target.weapons.handR,target.weapons.handL]=[target.weapons.handL,target.weapons.handR||null];target.ap-=cost;
    return {ok:true,ap:target.ap};
  }
  function setLoadout(unitId, loadout) {
    const target = unit(unitId);
    if (!target) return false;
    const next = loadout && typeof loadout === 'object' ? loadout : {};
    if (next.weapons && typeof next.weapons === 'object') {
      const wanted = {
        handL: typeof next.weapons.handL === 'string' ? next.weapons.handL : null,
        handR: typeof next.weapons.handR === 'string' ? next.weapons.handR : null
      };
      /* руки: двуручное оружие занимает две, rules.handsFree - сколько всего.
         Одно и то же оружие в обоих слотах (так двуручное и лежит в сумке
         снаряжения) считается один раз, а не два. */
      const handsOf = (id) => {
        const def = id ? weaponsData[id] : null;
        return def ? Math.max(1, num(def.hands, 1)) : 0;
      };
      const held = [...new Set([wanted.handL, wanted.handR].filter(Boolean))];
      const handsUsed = held.reduce((n, id) => n + handsOf(id), 0);
      if(target.weaponMode==='reserve'){if(wanted.handR!==target.weapons.handR||wanted.handL!==target.weapons.handL)return false;}
      else if (handsUsed > num(rules.handsFree, 2)) return false;
      /* смена оружия в свой ход стоит rules.swapWeaponAp (0 - бесплатно) */
      const changed = wanted.handL !== target.weapons.handL || wanted.handR !== target.weapons.handR;
      const cost = changed ? Math.max(0, num(rules.swapWeaponAp)) : 0;
      if (cost > 0) {
        const cur = current();
        if (!cur || cur.id !== target.id) return false;
        if (target.ap + 1e-9 < cost) return false;
        target.ap = Math.round((target.ap - cost) * 1000) / 1000;
      }
      target.weapons = wanted;
    }
    if (typeof next.armor === 'string') target.armorId = next.armor;
    if(Array.isArray(next.onHitStatuses))target.onHitStatuses=clone(next.onHitStatuses);
    if (next.equipment && typeof next.equipment === 'object') {
      const eq = next.equipment;
      attachEquipment(target,eq);
      target.gear=eq.gear?clone(eq.gear):{};target.equipmentSets=eq.sets?clone(eq.sets):{};
      const oldReflex = num(target.attrs?.reflex);
      const oldInitMod = num(target.initiativeMod);
      if (eq.attrs && typeof eq.attrs === 'object') target.attrs = normalizeAttrs(eq.attrs);
      target.gearDef = num(eq.def);
      target.gearDr = num(eq.dr);
      if (eq.resist && typeof eq.resist === 'object') target.resist = resistMapOf(eq.resist);
      const nextApDelta = num(eq.apMaxDelta);
      if (nextApDelta !== num(target.apMaxDelta)) {
        target.apMaxDelta = nextApDelta;
        target.apMax = Math.max(0, num(rules.apPerTurn) + nextApDelta);
        if (target.ap > target.apMax) target.ap = target.apMax;
      }
      const nextInit = Number.isFinite(eq.initiative) ? num(eq.initiative) : oldInitMod;
      const delta = (num(target.attrs?.reflex) - oldReflex) + (nextInit - oldInitMod);
      target.initiativeMod = nextInit;
      if (delta !== 0) {
        target.initiativeBase = num(target.initiativeBase) + delta;
        target.initiative = num(target.initiativeBase) + num(target.initiativeRoll);
      }
      if (Number.isFinite(eq.hpMax)) {
        target.maxHp = Math.max(1, Math.round(eq.hpMax));
        if (target.hp > target.maxHp) target.hp = target.maxHp;
        if (target.hp <= 0) { target.hp = 0; target.downed = true; }
      }
    }
    return true;
  }

  /* Клетки формы способности для подсветки: конус, линия или круглая область
     по направлению от актора к точке. Правило то же, что у урона (coneTargets /
     lineTargets / areaCells), поэтому подсветка и попадание не расходятся. */
  function shapeCells(actorId, abilityId, x, z) {
    const actor = unit(actorId);
    if (!actor || !grid || !Number.isFinite(x) || !Number.isFinite(z)) return [];
    const ability = abilityDefinition(abilityId, actor);
    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : null;
    if (!effect) return [];
    const point = { x, z };
    if (effect.cone) {
      const conf = effect.cone && typeof effect.cone === 'object' ? effect.cone : {};
      const length = num(conf.length, 4);
      const arc = num(conf.arc, 60);
      const dir = facingVector(actor, point);
      const out = [];
      for (let j = 0; j < grid.h; j += 1) {
        for (let i = 0; i < grid.w; i += 1) {
          const centre = centreOfCell({ i, j });
          const dx = centre.x - actor.x, dz = centre.z - actor.z;
          const distance = Math.hypot(dx, dz);
          if (!(distance <= length + EPS)) continue;
          if (distance > EPS && (dx * dir.x + dz * dir.z) / distance + EPS < Math.cos(arc * Math.PI / 360)) continue;
          out.push({ i, j });
        }
      }
      return out;
    }
    if (effect.line) {
      const conf = effect.line && typeof effect.line === 'object' ? effect.line : {};
      const length = num(conf.length, 6);
      const dir = facingVector(actor, point);
      const from = cellOf(grid, actor.x, actor.z);
      const to = cellOf(grid, actor.x + dir.x * length, actor.z + dir.z * length);
      const out = [];
      for (const c of lineCells(grid, from, to)) {
        if (grid.wallBlocked && grid.wallBlocked[c.j * grid.w + c.i]) break;
        out.push({ i: c.i, j: c.j });
      }
      return out;
    }
    if (num(effect.area) > 0) return areaCells(point, num(effect.area));
    return [];
  }

  /* ── сборка боевого объекта ── */
  const battle = {
    get grid() { return grid; },
    get units() { return units; },
    get initialPlacement() { return { moved:initialPlacement.moved.slice(), unresolved:initialPlacement.unresolved.slice() }; },
    get openingAreaResult() { return openingAreaResult; },
    get queue() { return queue.slice(); },
    get turnIndex() { return turnIndex; },
    get round() { return round; },
    get rules() { return rules; },
    visibleToParty,refreshPartyVisibility,visibilityCells,
    unit,
    current,
    canFlee: fleeState,
    flee,
    fleeByExit,
    get surprise() { return surpriseFor; },
    status,
    loot,
    log,
    logSince:index=>logEntries.slice(Math.max(0,index||0)),
    nextTurn,
    endTurn,
    delay, canDelay,
    moveTo: committedAction(moveTo),
    civilianEscapeMove:committedAction(civilianEscapeMove),escapeCivilian,
    previewMove,
    reachableMoveCells,
    moveCost: moveCostOf,
    useVent: committedAction(useVent),
    isCellOccupied,
    damageCover,
    portableCovers: () => covers.filter(c => c.portable),
    occupied: occupiedCells,
    chargeCells: chargeCellsOf,
    attack: committedAction(attack),
    forecast,
    coverForecast,
    inspectUnit,
    hasLineOfSight,
    useAbility: committedAction(useAbility),
    cleansableStatuses:id=>(unit(id)?.statuses||[]).filter(st=>st.turns>0&&!POSITIVE_STATUSES.has(st.id)).map(st=>({id:st.id,turns:st.turns})),
    overwatchTrigger,
    revive: committedAction(revive),equipmentRefunds,
    setLoadout,swapWeapon: committedAction(swapWeapon),
    /* поля боя для вида: клетки огня, дыма и вентиляции */
    hazardCells: () => (grid ? Array.from(hazards, ([index, hazard]) => ({
      i: index % grid.w, j: Math.floor(index / grid.w), ...hazard
    })) : []),
    smokeCells: () => (grid ? Array.from(smoke, ([index, turns]) => ({
      i: index % grid.w, j: Math.floor(index / grid.w), turns
    })) : []),
    ventCells: () => (grid ? Array.from(ventLinks.keys()).map((key) => {
      const [i, j] = key.split(':').map(Number);
      return { i, j };
    }) : []),
    shapeCells,
    snapshot,
    restore
  };

  // A confirmed peaceful area action uses exactly the normal resolver once,
  // before dispatching any turn. It cannot be invoked on a running battle.
  if(opts.openingArea){
    const p=opts.openingArea,actor=unit(p.actorId);
    openingAreaResult={ok:false,error:'bad-target'};
    if(actor?.kind==='hero'&&!actor.dead&&!actor.downed&&isPeaceAreaConsumable(p.abilityId,combat)){
      const dest=p.destination,def=abilityDefinition(p.abilityId,actor);
      const affected=dest&&Number.isFinite(dest.x)&&Number.isFinite(dest.z)
        &&areaTargets(actor,dest,num(def?.effect?.area)).length>0;
      if(affected&&Number.isFinite(p.availableAp)&&p.availableAp>=0){
        const budget=Math.min(num(actor.apMax),p.availableAp);
        const previousAp=actor.ap;
        actor.ap=budget;
        openingActor=actor;
        try {
          openingAreaResult=useAbility(actor.id,p.abilityId,actor.id,{destination:dest});
          if(openingAreaResult.ok){
            const spent=Math.max(0,budget-actor.ap);
            actor.apDebt=num(actor.apDebt)-spent; // same cost carries into actual first turn
            openingAreaResult={...openingAreaResult,spent};
          }
        } finally {
          openingActor=null;actor.ap=previousAp;
        }
      }
    }
  }
  if(!openingAreaResult?.ok||!isOver())startFirstTurn();
  refreshPartyVisibility();
  return battle;
}

export default createBattle;

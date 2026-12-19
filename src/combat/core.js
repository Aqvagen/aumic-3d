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
   Препятствие на линии дальше от цели — полуукрытие.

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

import { buildGrid, findPath } from '../world/nav.js';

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
function battleGridOf(rect, walls, covers, cell) {
  const grid = buildGrid(rect, walls.concat(covers), cell);
  if (!grid) return null;
  const wallGrid = buildGrid(rect, walls, cell);
  const coverGrid = buildGrid(rect, covers, cell);
  const halfCovers = covers.filter(item => item && item.cover === 'half');
  const halfGrid = buildGrid(rect, halfCovers, cell);
  const fits = probe => probe && probe.w === grid.w && probe.h === grid.h;
  grid.wallBlocked = fits(wallGrid) ? wallGrid.blocked : new Uint8Array(grid.w * grid.h);
  grid.coverBlocked = fits(coverGrid) ? coverGrid.blocked : new Uint8Array(grid.w * grid.h);
  const halfMask = fits(halfGrid) ? halfGrid.blocked : new Uint8Array(grid.w * grid.h);
  return withCoverCells(grid, halfMask);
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
  }
  return true;
}

/* Укрывающая клетка для фланга: занятая масса — препятствие (стена, мебель,
   перегородка) в клетке blocked либо полуукрытие из halfCover. Соседство со
   стеной (маска coverCells) массой не считается. */
function massAt(grid, i, j) {
  if (!grid || i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  const index = j * grid.w + i;
  if (grid.blocked[index]) return true;
  return !!(grid.halfCover && grid.halfCover[index]);
}

/* Укрытие считается по направлению «цель → атакующий»: идём по клеткам луча
   от цели. Занята первая же клетка за целью — цель стоит вплотную за
   препятствием: полное препятствие даёт full (coverFull), полупрепятствие
   (halfCover) — half (coverHalf). Занята клетка дальше — между ними есть
   масса, но цель открыта сверху (half, coverHalf).

   Стена рядом с линией выстрела укрытием не считается: укрытие — только
   препятствие в клетке на самом луче. */
function coverOf(grid, target, attacker) {
  if (!grid) return 'none';
  const from = cellOf(grid, target.x, target.z);
  const to = cellOf(grid, attacker.x, attacker.z);
  const cells = lineCells(grid, from, to);
  /* последняя клетка — сам атакующий: он в ней стоит, она не укрытие */
  for (let k = 1; k < cells.length - 1; k++) {
    const c = cells[k];
    const index = c.j * grid.w + c.i;
    const half = !!(grid.halfCover && grid.halfCover[index]);
    if (grid.blocked[index]) return k === 1 && !half ? 'full' : 'half';
    if (half) return 'half';
  }
  return 'none';
}

/* Есть ли у цели укрытие «с другой стороны»: укрывающий сосед, в сторону
   которого атакующий не смотрит (скалярное произведение ≤ 0 — сосед сбоку
   или за спиной цели). Это и есть фланг из docs/COMBAT.md. */
function coverOnOtherSide(grid, target, attacker) {
  if (!grid) return false;
  const cell = cellOf(grid, target.x, target.z);
  const dx = attacker.x - target.x, dz = attacker.z - target.z;
  const len = Math.hypot(dx, dz);
  if (!(len > EPS)) return false;
  const ux = dx / len, uz = dz / len;
  for (const [di, dj] of NEIGHBOURS) {
    const i = cell.i + di, j = cell.j + dj;
    if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
    if (!massAt(grid, i, j)) continue;
    const vl = Math.hypot(di, dj);
    if ((di * ux + dj * uz) / vl <= 0) return true;
  }
  return false;
}

function coverState(grid, target, attacker, rules) {
  if (!grid) return { cover: 'none', flanked: false };
  const cover = coverOf(grid, target, attacker);
  const otherSide = coverOnOtherSide(grid, target, attacker);
  /* rules.flankOnlyIfCovered: фланг работает только когда у цели есть
     укрытие с другой стороны. Флаг выключен — фланг считается всегда. */
  const needCover = rules.flankOnlyIfCovered !== false;
  const flanked = cover !== 'full' && (needCover ? otherSide : true);
  return { cover, flanked };
}

/* Эффекты, которые ядро умеет исполнять (useAbility), и служебные ключи,
   которые сами ничего не делают, но и не ошибка данных. Всё прочее — не
   выдумываем поведение: вызывающий получает отказ not-implemented. */
const KNOWN_EFFECTS = new Set([
  'damage', 'heal', 'move', 'acc', 'pinned', 'mark', 'stun', 'scout',
  'removeCover', 'cleanse', 'ap', 'requiresStill', 'requiresItem', 'status', 'decoy', 'hack', 'portableCover',
  /* reaction: опорный огонь — заряд выстрела по движущемуся врагу (overwatch) */
  'reaction'
]);
const NEUTRAL_EFFECTS = new Set([
  'duration', 'area', 'vision', 'dc', 'damageType', 'hitsAllies', 'enemiesOnly', 'pierce', 'charges',
  'damageAttr', 'push', 'pushDamage', 'weaponRange',
  /* pickCell: рывок целится в клетку, а не в юнита — исполняет dash */
  'pickCell',
  /* stunClass: класс цели, которую урон способности ещё и оглушает (ЭМИ → техника) */
  'stunClass'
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
  let turnIndex = 0;
  let round = 1;
  let logEntries = [];
  /* занятость клеток юнитами (см. refreshOccupancy): объявлена здесь, потому
     что первый пересчёт идёт сразу после расстановки, до прочих помощников */
  const occupied = new Map();
  /* реплики: последняя на юнита {round, priority} — анти-спам и перебивание */
  const barkState = new Map();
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
    if (last && last.round === entry.round && last.entry) {
      const at = logEntries.indexOf(last.entry);
      if (at >= 0) logEntries.splice(at, 1);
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
      targetClass: null,
      attrs: { body: 0, reflex: 0, tech: 0, mind: 0 },
      hp: 0, maxHp: 0,
      weapons: { handL: null, handR: null },
      armorId: 'none',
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

  function normalizeAttrs(source) {
    const attrs = source && typeof source === 'object' ? source : {};
    const fallback = num(heroData.attrDefault);
    return {
      body: num(attrs.body, fallback),
      reflex: num(attrs.reflex, fallback),
      tech: num(attrs.tech, fallback),
      mind: num(attrs.mind, fallback)
    };
  }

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
      : num(heroData.hpBase) + num(heroData.hpPerBody) * attrs.body;
    const initiativeBase = Number.isFinite(member.initiative)
      ? member.initiative
      : num(heroData.initiativeBase) + attrs.reflex;
    const roll = initiativeRoll();
    return makeUnit({
      id: typeof member.id === 'string' && member.id ? member.id : `hero${index + 1}`,
      name: typeof member.name === 'string' ? member.name : '',
      side: 'party',
      kind: 'hero',
      cls: typeof member.cls === 'string' ? member.cls : null,
      /* класс цели для статусов: у героя — hero.targetClass из данных */
      targetClass: classNameOf(member.targetClass) || classNameOf(heroData.targetClass),
      attrs,
      hp: Number.isFinite(member.hp) ? member.hp : maxHp,
      maxHp,
      weapons: {
        handL: member.weapons && typeof member.weapons.handL === 'string' ? member.weapons.handL : null,
        handR: member.weapons && typeof member.weapons.handR === 'string' ? member.weapons.handR : null
      },
      armorId: typeof member.armor === 'string' ? member.armor : 'none',
      resist: resistMapOf(member.resist),
      abilities: Array.isArray(member.abilities) ? member.abilities.slice() : [],
      items: member.items && typeof member.items === 'object' ? Object.assign({}, member.items) : {},
      apMax: num(rules.apPerTurn),
      initiativeBase,
      initiativeRoll: roll,
      initiative: initiativeBase + roll,
      x: Number.isFinite(member.x) ? member.x : 0,
      z: Number.isFinite(member.z) ? member.z : 0,
      facing: num(member.facing, null),
      order: orderIndex()
    });
  }

  function enemyUnit(place, index) {
    const type = enemyTypes[place.enemy] || {};
    const overrides = place.overrides && typeof place.overrides === 'object' ? place.overrides : {};
    const stats = Object.assign({}, type, overrides);
    const maxHp = num(stats.hp);
    const initiativeBase = num(stats.initiative);
    const roll = initiativeRoll();
    return makeUnit({
      id: typeof place.id === 'string' && place.id ? place.id : `${place.enemy || 'enemy'}${index + 1}`,
      name: typeof stats.name === 'string' ? stats.name : '',
      side: 'hostiles',
      kind: 'enemy',
      type: typeof place.enemy === 'string' ? place.enemy : null,
      /* класс цели — enemies.<тип>.targetClass; override расстановки уже влит
         в stats и может его заменить */
      targetClass: classNameOf(stats.targetClass),
      /* у врага нет характеристик героя: его точность уже в acc из данных,
         поэтому атрибуты нулевые, а не hero.attrDefault */
      attrs: { body: 0, reflex: 0, tech: 0, mind: 0 },
      hp: maxHp,
      maxHp,
      weapons: { handL: null, handR: null },
      /* броня врага приходит только overrides: у типов в данных её нет */
      armorId: typeof stats.armor === 'string' ? stats.armor : 'none',
      /* resist типа врага; overrides расстановки уже влит в stats */
      resist: resistMapOf(stats.resist),
      abilities: Array.isArray(stats.abilities) ? stats.abilities.slice() : [],
      apMax: num(stats.apPerTurn, num(rules.apPerTurn)),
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
        band: null
      },
      stationary: stats.stationary === true,
      drop: typeof stats.drop === 'string' && stats.drop ? stats.drop : null,
      credits: num(stats.credits),
      xp: num(stats.xp),
      order: orderIndex()
    });
  }

  const party = Array.isArray(opts.party) ? opts.party : [];
  const placements = Array.isArray(opts.enemies) ? opts.enemies : [];
  for (let i = 0; i < party.length; i++) addUnit(heroUnit(party[i], i));
  for (let i = 0; i < placements.length; i++) addUnit(enemyUnit(placements[i], i));
  /* Юниты стоят в центрах клеток: «соседняя клетка» — ровно rules.gridCellM
     метров, и дальность оружия сравнивается с ней, а не с тем, куда модель
     встала в мире (герой на 41.5 и напарник на 40.58 — это две клетки, и между
     ними должен быть ровно 1 м). */
  for (const placed of units) snapToCellCentre(placed);
  refreshOccupancy();

  /* ── очередь ── */
  /* Порядок по убыванию инициативы; равенство — герой раньше врага, дальше
     порядок в файле. Бросок инициативы входит в initiative (docs/COMBAT.md:
     инициатива из данных + rules.initiativeDice). */
  const ordered = units.slice().sort((a, b) => {
    if (b.initiative !== a.initiative) return b.initiative - a.initiative;
    if (a.kind !== b.kind) return a.kind === 'hero' ? -1 : 1;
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
    occupied.clear();
    if (!grid) return;
    for (const other of units) {
      if (other.dead || other.kind === 'decoy') continue;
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
    const maxHp = num(s.hp, 12);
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
    const hp = num(s.hp, 8);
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
  function lineClearFor(actor, fromPoint, toPoint) {
    if (!grid) return false;
    const from = cellOf(grid, fromPoint.x, fromPoint.z);
    const to = cellOf(grid, toPoint.x, toPoint.z);
    const cells = lineCells(grid, from, to);
    let prev = null;
    for (const cell of cells) {
      const index = cell.j * grid.w + cell.i;
      if (grid.blocked[index]) return false;
      if (isCellOccupied(cell.i, cell.j, actor.id)) return false;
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
    if (!(reach > EPS) && !decoy && !barricade) return [];
    const out = [];
    if (decoy || barricade) {
      const mine = cellOf(grid, actor.x, actor.z);
      for (const [di, dj] of NEIGHBOURS) {
        const i = mine.i + di, j = mine.j + dj;
        if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
        if (grid.blocked[j * grid.w + i]) continue;
        if (isCellOccupied(i, j, actor.id)) continue;
        out.push({ i, j });
      }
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
          if (!lineClearFor(actor, actor, centre)) continue;
          out.push(cell);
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
    return armor && typeof armor === 'object' ? armor : { def: 0, dr: 0 };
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

  function addStatus(target, id, turns, value, source) {
    if (!statusFits(target, id)) return null;
    const existing = statusOf(target, id);
    /* stack: refresh — статус один на id: повторное наложение поднимает turns
       до максимума из текущего и нового, штрафы не складываются */
    if (existing) {
      existing.turns = Math.max(num(existing.turns), num(turns));
      if (Number.isFinite(value)) existing.value = value;
      if (source && !existing.source) existing.source = source;
      return existing;
    }
    const status = { id, turns: num(turns, 1), value: Number.isFinite(value) ? value : null };
    if (source) status.source = source;
    if (!Array.isArray(target.statuses)) target.statuses = [];
    target.statuses.push(status);
    /* немедленная и отложенная цена статуса (адреналин): apNow — сейчас,
       apNext — долг к началу следующего своего хода */
    const def = statusesData[id];
    if (def && Number.isFinite(def.apNow)) target.ap = num(target.ap) + def.apNow;
    if (def && Number.isFinite(def.apNext)) target.apDebt = num(target.apDebt) + def.apNext;
    return status;
  }

  function abilityDefinition(id, actor) {
    if (typeof id !== 'string' || !id) return null;
    const own = actor && actor.kind === 'hero' ? abilitiesData[id] : enemyAbilitiesData[id];
    const other = actor && actor.kind === 'hero' ? enemyAbilitiesData[id] : abilitiesData[id];
    const found = own || other || null;
    return found && typeof found === 'object' ? found : null;
  }

  function weaponOf(actor, slot) {
    const wanted = slot === 'handL' ? 'handL' : 'handR';
    const other = wanted === 'handR' ? 'handL' : 'handR';
    const id = actor.weapons && actor.weapons[wanted]
      ? actor.weapons[wanted]
      : (actor.weapons && actor.weapons[other] ? actor.weapons[other] : null);
    const data = id ? weaponsData[id] : null;
    if (data && typeof data === 'object') return Object.assign({ id }, data);
    if (actor.natural) return Object.assign({}, actor.natural);
    return null;
  }

  /* Лучшая дальность стрелкового оружия в руках: ближнее не считается. */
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
  function opportunityAttacks(mover, from, mode, exceptId, options) {
    if (!mover || mover.dead || mover.downed || isOver()) return [];
    const events = [];
    const cellM = grid ? grid.cell : num(rules.gridCellM, 1);
    for (const watcher of units) {
      if (!watcher || watcher.dead || watcher.downed || watcher.id === mover.id) continue;
      if (exceptId && watcher.id === exceptId) continue;
      if (watcher.side === mover.side) continue;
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
          opportunity: true,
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
    if (!grid || !pusher || !(maxCells > 0)) return null;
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
    for (let n = 1; n <= maxCells; n += 1) {
      const i = start.i + di * n, j = start.j + dj * n;
      if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) { hit = 'wall'; break; }
      const index = j * grid.w + i;
      if (grid.blocked[index]) { hit = 'wall'; break; }
      const otherId = occupied.get(index);
      if (otherId && otherId !== target.id) { hit = 'unit'; hitUnit = unit(otherId); break; }
      last = centreOfCell({ i, j });
      steps += 1;
    }
    if (steps > 0) {
      target.lastFrom = from;
      target.x = last.x;
      target.z = last.z;
      refreshOccupancy();
      breakdown.push(`${target.id}: pushed ${steps} cell(s)`);
    } else {
      breakdown.push(`${target.id}: push blocked`);
    }
    if (hit) {
      const impact = impactDice ? Math.max(0, num(rollSpec(impactDice, rng))) : 0;
      if (impact > 0) {
        applyDamage(target, impact, breakdown);
        if (hitUnit) applyDamage(hitUnit, impact, breakdown);
      }
      addStatus(target, 'disoriented', 1);
      breakdown.push(`${target.id}: hit ${hit}${hitUnit ? ' ' + hitUnit.id : ''}, disoriented`);
    }
    opportunityAttacks(target, from, 'leave', pusher.id, { ignoreCover: true });
    suppressedReaction(target, pusher.id, { ignoreCover: true });
    return { id: target.id, from, to: { x: target.x, z: target.z }, steps, hit };
  }

  /* ── проверки действий ── */
  function guardActor(actor) {
    if (!actor) return 'no-unit';
    if (isOver()) return 'over';
    if (actor.dead) return 'dead';
    if (actor.downed) return 'downed';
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
    const enemiesAlive = units.some(u => u.kind === 'enemy' && !u.dead);
    const heroesAlive = units.some(u => u.kind === 'hero' && !u.dead);
    if (!enemiesAlive) return 'victory';
    if (!heroesAlive) return 'defeat';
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
      const amount = -num(def.hpPerTurn);
      if (!(amount > 0) || target.hp <= 0) continue;
      applyDamage(target, amount, lines);
    }
  }

  function startTurn(target) {
    target.ap = num(target.apMax);
    /* долг адреналина: −2 ОД в следующем своём ходу */
    if (Number.isFinite(target.apDebt) && target.apDebt !== 0) {
      target.ap = Math.max(0, target.ap + target.apDebt);
      target.apDebt = 0;
    }
    target.movedThisTurn = false;
    target.overwatchDone = false;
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
    }
    target.ap = Math.max(0, num(target.ap));
    /* окружён: в начале хода рядом двое и больше противников */
    const surroundDef = barksData.events && barksData.events.surrounded;
    if (surroundDef) {
      let near = 0;
      const reach = num(rules.gridCellM, 1) * 1.5 + EPS;
      for (const other of units) {
        if (other === target || other.dead || other.downed || other.side === target.side) continue;
        if (Math.hypot(other.x - target.x, other.z - target.z) <= reach) near += 1;
      }
      if (near >= num(surroundDef.enemiesNear, 2)) emitBark(target, 'surrounded');
    }
    const damageLines = [];
    statusTurnDamage(target, damageLines);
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
    const first = current();
    if (first) startTurn(first);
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
    if (outgoing) tickStatuses(outgoing);
    for (let step = 0; step < queue.length; step++) {
      turnIndex += 1;
      if (turnIndex >= queue.length) { turnIndex = 0; round += 1; }
      const next = current();
      if (!next) continue;
      if (next.dead) continue;
      if (next.downed) {
        /* лежащий слот занимает: каждый его ход — минус один до смерти */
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
      startTurn(next);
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
  function movementCost(path, from) {
    const meters = pathCostMeters(path, from);
    const perMeter = num(rules.apPerMeter, 1);
    if (!(meters > EPS)) return 0;
    const cost = meters * perMeter;
    if (!(cost > 0)) return 0;
    return Math.round(cost * 1000) / 1000;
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

  function moveTo(unitId, x, z) {
    const target = unit(unitId);
    const guard = guardActor(target);
    if (guard) return { ok: false, path: null, cost: 0, error: guard };
    const pinned = statusOf(target, 'pinned');
    if (pinned && statusesData.pinned && statusesData.pinned.move === false) {
      return { ok: false, path: null, cost: 0, error: 'pinned' };
    }
    if (target.stationary) return { ok: false, path: null, cost: 0, error: 'stationary' };
    if (!grid) return { ok: false, path: null, cost: 0, error: 'no-grid' };
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      return { ok: false, path: null, cost: 0, error: 'bad-target' };
    }

    /* целевая клетка занята юнитом — отказ: встать в него нельзя. Обход
       занятых клеток по дороге — задача A*, а не повод отказать */
    const landing = cellOf(grid, x, z);
    if (isCellOccupied(landing.i, landing.j, target.id)) {
      return { ok: false, path: null, cost: 0, error: 'occupied' };
    }
    /* приезд — точно в центр целевой клетки: юнит стоит в клетке, а не рядом
       с её краем, и следующий шаг считается целыми метрами */
    const goal = centreOfCell(landing);

    const path = findPath(gridForActor(target) || grid, { x: target.x, z: target.z }, goal);
    if (!path) return { ok: false, path: null, cost: 0, error: 'no-path' };

    const cost = movementCost(path, target);
    if (cost > target.ap + EPS) return { ok: false, path, cost, error: 'no-ap' };
    /* страховка: путь не должен проходить клетку юнита (сетка обхода могла
       устареть, если позиции менялись без refreshOccupancy) */
    if (pathBlockedByUnits(target, path)) {
      return { ok: false, path: null, cost: 0, error: 'occupied' };
    }

    const meters = pathCostMeters(path, target);
    /* последняя точка маршрута — центр клетки: ядро округляет приезд к центру,
       даже если A* увёл цель в соседнюю свободную клетку */
    const last = centreOfCell(cellOf(grid, path[path.length - 1].x, path[path.length - 1].z));
    target.ap -= cost;
    faceTowards(target, path.at(-2) || target, last);
    /* откуда ушёл: нужно конусу overwatch поймать и выход из сектора */
    target.lastFrom = { x: target.x, z: target.z };
    target.x = last.x;
    target.z = last.z;
    target.movedThisTurn = true;
    refreshOccupancy();
    pushLog([`${target.id}: move ${meters.toFixed(1)} m, ap ${apText(target.ap)}`]);
    /* уход из соседства с ближником провоцирует реакцию */
    opportunityAttacks(target, target.lastFrom, 'leave');
    suppressedReaction(target);
    return { ok: true, path, cost, error: null };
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

  /* ── атака: расчёт (общий для attack и forecast) ── */
  function attackPlan(attacker, target, options) {
    const opts2 = options && typeof options === 'object' ? options : {};
    const reaction = opts2.reaction === true;
    const opportunity = opts2.opportunity === true;
    const abilityId = typeof opts2.ability === 'string' && opts2.ability ? opts2.ability : null;
    const ability = abilityId ? abilityDefinition(abilityId, attacker) : null;
    if (abilityId && !ability) return { ok: false, error: 'no-ability' };

    const slot = typeof opts2.weaponSlot === 'string' ? opts2.weaponSlot : 'handR';
    const weapon = weaponOf(attacker, slot);
    if (!weapon) return { ok: false, error: 'no-weapon' };

    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : {};
    const attr = typeof opts2.attr === 'string' && opts2.attr ? opts2.attr
      : (ability && typeof ability.attr === 'string' ? ability.attr
        : (weapon.band === 'melee' ? 'body' : 'reflex'));
    const attrMod = num(attacker.attrs && attacker.attrs[attr]);
    const accMod = num(weapon.acc) + num(effect.acc)
      + (reaction && !opportunity ? num(rules.overwatchAcc) : 0);

    /* статусы владельца: def.acc — к его попаданию (pinned −2, toxin −1,
       disoriented −2); aimed хранит бонус заряда в value */
    let statusMod = 0;
    for (const status of Array.isArray(attacker.statuses) ? attacker.statuses : []) {
      const def = statusesData[status.id];
      if (def && Number.isFinite(def.acc)) statusMod += num(def.acc);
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
    const pointBlankMod = isStrike && inReach && !rearAttack && !reaction
      && !isMeleeAttack(weapon, ability, cellM)
      ? num(rules.pointBlankMod) : 0;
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
    const dcFlank = state.flanked ? -num(rules.flankBonus) : 0;

    /* способность со своими костями заменяет кости оружия; числовой урон
       способности складывается с оружием */
    const abilityDice = typeof effect.damage === 'string' ? effect.damage : null;
    const diceSpec = abilityDice || weapon.dice;
    const damageAttr = typeof effect.damageAttr === 'string' ? effect.damageAttr : null;
    const flat = (abilityDice ? 0
      : num(weapon.bonus) + (Number.isFinite(effect.damage) ? effect.damage : 0))
      + (damageAttr ? num(attacker.attrs && attacker.attrs[damageAttr]) : 0);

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
      cover: state.cover, flanked: state.flanked,
      dc: Math.max(0, dcBase + dcArmor + dcCover + dcFlank),
      dcParts: { base: dcBase, armor: dcArmor, cover: dcCover, flank: dcFlank },
      diceSpec: diceSpec === undefined ? null : diceSpec,
      flat,
      pierce,
      dr: num(armor.dr),
      damageType,
      resist,
      minDamage: num(rules.minDamage),
      critMultiplier: num(rules.critMultiplier, 1),
      apCost: ability ? num(ability.ap) : num(rules.attackAp, 0)
    };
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
    if (crit) damage *= plan.critMultiplier;
    damage = Math.round(damage);
    if (damage < min) damage = min;
    return Math.max(0, damage);
  }

  function applyDamage(target, amount, breakdown) {
    const before = target.hp;
    target.hp = Math.max(0, before - Math.max(0, Math.round(num(amount))));
    breakdown.push(`${target.id}: hp ${before} -> ${target.hp}`);
    const dealt = before - target.hp;
    if (dealt > 0) {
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
      target.dead = true;
      target.downed = false;
      target.ap = 0;
      refreshOccupancy();
      breakdown.push(`${target.id}: dead`);
      barkAlliesDown(target);
    }
  }

  /* effect.status: id статуса из combat.json → statuses + необязательный
     duration (без него — turns из данных). Статус с targetClass не ложится
     на цель чужого класса: отказ строкой в журнал, без наложения. */
  function applyEffectStatus(target, effect, breakdown, actor) {
    if (!effect || typeof effect.status !== 'string' || !effect.status) return;
    const id = effect.status;
    const def = statusesData[id];
    if (!def || typeof def !== 'object') {
      breakdown.push(`${target.id}: status ${id} unknown`);
      return;
    }
    if (!statusFits(target, id)) {
      breakdown.push(`${target.id}: status ${id} skipped (class)`);
      return;
    }
    addStatus(target, id, statusTurns(id, effect), null, actor && actor.id);
    breakdown.push(`${target.id}: status ${id}`);
  }

  function attackStatusEffects(actor, target, ability, breakdown) {
    const effect = ability && ability.effect && typeof ability.effect === 'object' ? ability.effect : null;
    if (!effect) return;
    if (effect.pinned) {
      addStatus(target, 'pinned', statusTurns('pinned', effect));
      breakdown.push(`${target.id}: status pinned`);
    }
    if (Number.isFinite(effect.mark)) {
      addStatus(target, 'marked', statusTurns('marked', effect), effect.mark);
      breakdown.push(`${target.id}: status marked +${effect.mark}`);
    }
    if (effect.stun) {
      addStatus(target, 'stunned', statusTurns('stunned', effect));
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
    applyEffectStatus(target, effect, breakdown, actor);
  }

  /* Обычная атака — только в свой ход (guardActor). Общая механика вынесена
     в resolveAttack: ею же бьёт реакция наблюдателя (overwatchTrigger), у
     которой свой страж и нет стоимости AP и кулдаунов. */
  function attack(attackerId, targetId, options) {
    const result = resolveAttack(attackerId, targetId, options, false);
    const attacker = unit(attackerId);
    /* атака рядом с ближником провоцирует реакцию */
    if (result.ok && attacker && !attacker.dead && !attacker.downed) {
      opportunityAttacks(attacker, { x: attacker.x, z: attacker.z }, 'attack');
      suppressedReaction(attacker);
    }
    return result;
  }

  function resolveAttack(attackerId, targetId, options, reaction) {
    const attacker = unit(attackerId);
    const target = unit(targetId);
    const guard = reaction ? guardReactionActor(attacker) : guardActor(attacker);
    if (guard) return { ok: false, error: guard, breakdown: [] };
    if (!target) return { ok: false, error: 'no-target', breakdown: [] };
    if (target.dead) return { ok: false, error: 'dead-target', breakdown: [] };
    if (target.id === attacker.id) return { ok: false, error: 'self-target', breakdown: [] };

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

    const reach = isWeaponAbility(plan.ability) ? num(plan.ability.range)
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
    attacker.ap -= apCost;
    faceTowards(attacker, attacker, target);
    if (plan.abilityId) {
      attacker.cooldowns[plan.abilityId] = num(plan.ability.cooldown);
      if (plan.ability.oncePerBattle) attacker.usedOnce.push(plan.abilityId);
    }

    const roll = die(rng, ATTACK_DIE);
    const total = roll + plan.mod;
    const crit = roll === num(rules.critRoll);
    const fumble = roll === num(rules.fumbleRoll);
    const hit = crit || (!fumble && total >= plan.dc);

    breakdown.push(`d20=${roll}${fumble ? ' fumble' : ''}${crit ? ' crit' : ''}`);
    breakdown.push(`acc: ${plan.attr} ${plan.attrMod}, weapon ${plan.accMod}, statuses ${plan.statusMod} -> ${plan.mod}`);
    breakdown.push(`dc: hitBase ${plan.dcParts.base} armor ${plan.dcParts.armor} cover ${plan.dcParts.cover} flank ${plan.dcParts.flank} -> ${plan.dc}`);
    breakdown.push(`total=${total} ${hit ? (crit ? 'crit-hit' : 'hit') : (fumble ? 'fumble-miss' : 'miss')}`);

    let damage = 0;
    let pushed = null;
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
      applyDamage(target, damage, breakdown);
      /* ближний удар задевает переносное укрытие рядом с целью */
      if (isMeleeAttack(plan.weapon, plan.ability, grid ? grid.cell : num(rules.gridCellM))) {
        const cellM = grid ? grid.cell : num(rules.gridCellM, 1);
        const near = covers.find(c => c.portable
          && Math.hypot(c.x - target.x, c.z - target.z) <= cellM * 1.5 + EPS);
        if (near) damageCover(near, damage, breakdown);
      }
      if (!attacker.dead && (target.dead || target.downed)) emitBark(attacker, 'kill');
      attackStatusEffects(attacker, target, plan.ability, breakdown);
      if (plan.push > 0) {
        pushed = pushUnit(target, attacker, plan.push, plan.pushDamage, breakdown);
      }
    }    /* строка ap закрывает пачку атаки в журнале (RE_DROP в ui2/combat.js);
       у реакции она нулевая, но нужна, чтобы промах не висел до новой атаки */
    if (apCost !== 0 || reaction) breakdown.push(`ap: ${apText(apBefore)} -> ${apText(attacker.ap)}`);
    const { rearAttack, rearMultiplier, pointBlankMod } = plan;
    pushLog(breakdown, { rearAttack, rearMultiplier, pointBlankMod, targetId: target.id });
    flushBarks();

    return {
      ok: true,
      error: null,
      roll,
      total,
      dc: plan.dc,
      hit,
      crit,
      fumble,
      damage,
      targetHp: target.hp,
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
  function addOverwatch(actor, effect, abilityId) {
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
    if (!mover || mover.overwatchDone) return [];
    const events = [];
    for (const watcher of units) {
      if (!watcher || watcher.dead || watcher.downed) continue;
      if (watcher.id === mover.id || watcher.side === mover.side) continue;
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
          weaponSlot: slot,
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
  function forecast(attackerId, targetId, options) {
    const attacker = unit(attackerId);
    const target = unit(targetId);
    if (!attacker) return { ok: false, error: 'no-unit' };
    if (!target) return { ok: false, error: 'no-target' };
    const plan = attackPlan(attacker, target, options);
    if (!plan.ok) return { ok: false, error: plan.error };

    const bounds = plan.diceSpec === null ? { min: 0, max: 0 } : (specBounds(plan.diceSpec) || { min: 0, max: 0 });
    const baseMin = damageFrom(plan, bounds.min, false);
    const baseMax = damageFrom(plan, bounds.max, false);
    const critMin = damageFrom(plan, bounds.min, true);
    const critMax = damageFrom(plan, bounds.max, true);

    let hits = 0;
    let damageSum = 0;
    let damageMin = Infinity;
    let damageMax = 0;
    for (let face = 1; face <= ATTACK_DIE; face++) {
      const crit = face === num(rules.critRoll);
      const fumble = face === num(rules.fumbleRoll);
      const hit = crit || (!fumble && face + plan.mod >= plan.dc);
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
      damageAvg,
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
  function dash(actor, destination, maxMeters, breakdown) {
    if (!grid) {
      breakdown.push(`${actor.id}: dash skipped (no-grid)`);
      return 0;
    }
    const from = cellOf(grid, actor.x, actor.z);
    const to = cellOf(grid, destination.x, destination.z);
    const cells = lineCells(grid, from, to);
    let px = actor.x, pz = actor.z;
    let prev = from;
    let moved = 0;
    let reached = null;
    for (const cell of cells) {
      if (cell.i === from.i && cell.j === from.j) continue;
      const index = cell.j * grid.w + cell.i;
      if (grid.blocked[index]) break;
      if (isCellOccupied(cell.i, cell.j, actor.id)) break;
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
      reached = centre;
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
    actor.movedThisTurn = true;
    refreshOccupancy();
    breakdown.push(`${actor.id}: dash ${moved.toFixed(1)} m`);
    opportunityAttacks(actor, actor.lastFrom, 'leave');
    return moved;
  }

  function nearestHostile(actor) {
    let best = null;
    for (const other of units) {
      if (other.dead || other.side === actor.side) continue;
      const gap = dist(actor, other);
      if (!best || gap < best.gap) best = { gap, unit: other };
    }
    return best ? best.unit : null;
  }

  function areaTargets(actor, centre, radius) {
    const out = [];
    for (const other of units) {
      if (other.dead || other.side === actor.side) continue;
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
  function useAbility(actorId, abilityId, targetId, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const actor = unit(actorId);
    const guard = guardActor(actor);
    if (guard) return { ok: false, error: guard, breakdown: [] };
    const ability = abilityDefinition(abilityId, actor);
    if (!ability) return { ok: false, error: 'no-ability', breakdown: [] };
    if (Array.isArray(actor.abilities) && actor.abilities.length > 0
      && !actor.abilities.includes(abilityId)) {
      return { ok: false, error: 'not-known', breakdown: [] };
    }

    const effect = ability.effect && typeof ability.effect === 'object' ? ability.effect : {};
    /* прицельный выстрел и опорный огонь живут только со стрелковым оружием */
    if (effect.weaponRange === true && !(maxShotRange(actor) > 0)) {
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
    const apCost = num(ability.ap);
    if (actor.ap < apCost) return { ok: false, error: 'no-ap', breakdown: [] };
    if (num(actor.cooldowns[abilityId]) > 0) return { ok: false, error: 'cooldown', breakdown: [] };
    if (ability.oncePerBattle && actor.usedOnce.includes(abilityId)) {
      return { ok: false, error: 'once', breakdown: [] };
    }
    if (effect.requiresItem && !(num(actor.items && actor.items[effect.requiresItem]) > 0)) {
      return { ok: false, error: 'no-item', breakdown: [] };
    }

    /* выбор клетки: рывок или голограмма. Проверяем до списания AP */
    const moves = Number.isFinite(effect.move) && effect.move > 0;
    const decoySpec = effect.decoy && typeof effect.decoy === 'object' ? effect.decoy : null;
    const coverSpec = effect.portableCover && typeof effect.portableCover === 'object'
      ? effect.portableCover : null;
    const picksCell = effect.pickCell === true && (moves || decoySpec || coverSpec);
    let destination = opts.destination && Number.isFinite(opts.destination.x) && Number.isFinite(opts.destination.z)
      ? { x: opts.destination.x, z: opts.destination.z }
      : null;
    if (destination) {
      if (!picksCell) return { ok: false, error: 'bad-target', breakdown: [] };
      const landing = cellOf(grid, destination.x, destination.z);
      if (moves) {
        if (cellDistance(actor, destination) > num(effect.move) + EPS) {
          return { ok: false, error: 'range', breakdown: [], distance: cellDistance(actor, destination), range: num(effect.move) };
        }
        if (!lineClearFor(actor, actor, destination)) return { ok: false, error: 'bad-target', breakdown: [] };
      }
      if (decoySpec || coverSpec) {
        const mine = cellOf(grid, actor.x, actor.z);
        const adjacent = Math.max(Math.abs(landing.i - mine.i), Math.abs(landing.j - mine.j)) <= 1
          && !(landing.i === mine.i && landing.j === mine.j);
        if (!adjacent) return { ok: false, error: 'bad-target', breakdown: [] };
      }
      if (isCellOccupied(landing.i, landing.j, actor.id)) {
        return { ok: false, error: 'occupied', breakdown: [] };
      }
    }

    const targetKind = typeof ability.target === 'string' ? ability.target : 'self';
    const target = targetKind === 'self'
      ? (targetId ? unit(targetId) : actor)
      : unit(targetId);
    if (!target) return { ok: false, error: 'no-target', breakdown: [] };
    if (target.dead) return { ok: false, error: 'dead-target', breakdown: [] };
    if (targetKind === 'self' && target.id !== actor.id) {
      return { ok: false, error: 'bad-target', breakdown: [] };
    }
    if (targetKind === 'ally' && target.side !== actor.side) {
      return { ok: false, error: 'bad-target', breakdown: [] };
    }
    if (targetKind === 'enemy' || targetKind === 'area') {
      if (target.side === actor.side) return { ok: false, error: 'bad-target', breakdown: [] };
    }
    const range = effect.weaponRange === true ? maxShotRange(actor) : num(ability.range);
    if (range > 0 && cellDistance(actor, target) > range + EPS) {
      return { ok: false, error: 'range', breakdown: [], distance: cellDistance(actor, target), range };
    }
    /* Прицел, подавление и удар по врагу с модификатором точности — атаки.
       Бросок, списание ОД, кулдаун и эффекты попадания выполняются один раз. */
    if (isWeaponAbility(ability)) {
      return resolveAttack(actorId, target.id, { ability: abilityId }, false);
    }
    /* способность в врага требует видимости, как и удар; на себя, союзника и
       по площади — нет: стена не мешает лечить своего или бить по точке */
    if (targetKind === 'enemy' && !losAllows(actor, target)) {
      return { ok: false, error: 'no-los', breakdown: [] };
    }

    const breakdown = [];
    const apBefore = actor.ap;
    actor.ap -= apCost;
    if (Number.isFinite(ability.cooldown) && ability.cooldown > 0) {
      actor.cooldowns[abilityId] = ability.cooldown;
    }
    if (ability.oncePerBattle) actor.usedOnce.push(abilityId);
    breakdown.push(`${actor.id}: ability ${abilityId} -> ${target.id} (ap ${apText(apBefore)} -> ${apText(actor.ap)})`);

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
        addStatus(victim, 'stunned', statusTurns('stunned', effect));
        breakdown.push(`${victim.id}: status stunned`);
      };
      if (targetKind === 'area') {
        const radius = num(effect.area);
        let areaAmount = 0;
        for (const victim of areaTargets(actor, target, radius)) {
          const rolled = rollSpec(damage, rng);
          const amount = amountFor(victim, rolled);
          if (!areaAmount) areaAmount = amount;
          breakdown.push(`area ${victim.id}: dmg ${amount}`);
          applyDamage(victim, amount, breakdown);
          stunHit(victim);
        }
        /* то же пламя/ЭМИ достаётся переносным укрытиям в радиусе */
        if (areaAmount > 0) damageCoversInArea(target, radius, areaAmount, breakdown);
      } else {
        const rolled = rollSpec(damage, rng);
        const amount = amountFor(target, rolled);
        applyDamage(target, amount, breakdown);
        stunHit(target);
      }
    }

    if (effect.heal !== undefined && effect.heal !== null) {
      if (!target.downed) {
        const rolled = num(rollSpec(effect.heal, rng));
        const before = target.hp;
        target.hp = Math.min(num(target.maxHp), before + rolled);
        breakdown.push(`${target.id}: heal ${rolled} hp ${before} -> ${target.hp}`);
      } else {
        breakdown.push(`${target.id}: heal skipped (downed)`);
      }
    }

    if (moves) {
      /* Рывок: выбранная клетка — туда; иначе к цели, а если способность на
         себя — к свободной клетке рядом с ближайшим врагом (у рывка в данных
         нет направления). В саму клетку юнита рывок не встаёт. */
      if (!destination) {
        const hostile = target.id === actor.id ? nearestHostile(actor) : target;
        destination = hostile ? (freeCellNear(actor, hostile) || { x: hostile.x, z: hostile.z }) : null;
      }
      if (destination) dash(actor, destination, effect.move, breakdown);
      else breakdown.push(`${actor.id}: dash skipped (no-target)`);
    }
    if (effect.pinned) {
      addStatus(target, 'pinned', statusTurns('pinned', effect));
      breakdown.push(`${target.id}: status pinned`);
    }
    if (Number.isFinite(effect.mark)) {
      addStatus(target, 'marked', statusTurns('marked', effect), effect.mark);
      breakdown.push(`${target.id}: status marked +${effect.mark}`);
    }
    if (effect.stun) {
      addStatus(target, 'stunned', statusTurns('stunned', effect));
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
        const bonus = num(actor.attrs && actor.attrs[attr]);
        const roll = die(rng, ATTACK_DIE);
        const total = roll + bonus;
        const success = roll === ATTACK_DIE || (roll !== 1 && total >= dc);
        breakdown.push(`hack: ${actor.id} d20=${roll} + ${attr} ${bonus} = ${total} vs ${dc} -> ${success ? 'success' : 'fail'}`);
        if (success) {
          const status = addStatus(target, 'hacked', Math.max(1, num(spec.duration, 2)), null, actor.id);
          if (status) {
            if (!status.originalSide) status.originalSide = target.side;
            target.side = actor.side;
            breakdown.push(`${target.id}: status hacked`);
          }
        }
      }
    }
    if (effect.cleanse) {
      const removed = Array.isArray(target.statuses) ? target.statuses.length : 0;
      target.statuses = [];
      breakdown.push(`${target.id}: cleanse ${removed}`);
    }
    if (Number.isFinite(effect.ap)) {
      addStatus(target, 'stim', statusTurns('stim', effect), effect.ap);
      breakdown.push(`${target.id}: status stim +${effect.ap} ap`);
    }
    /* effect.acc на себя/союзника — бонус к следующей атаке (заряд, прицел);
       на врага acc живёт в самой способности и применяется в attack() */
    if (Number.isFinite(effect.acc) && target.side === actor.side) {
      addStatus(target, 'aimed', statusTurns('aimed', effect), effect.acc);
      breakdown.push(`${target.id}: status aimed ${effect.acc}`);
    }
    /* effect.status — статус на цель способности (с проверкой targetClass) */
    applyEffectStatus(target, effect, breakdown, actor);
    /* reaction: дежурство — заряд выстрела по врагу, который движется; статус
       ложится на самого стрелка (см. addOverwatch / overwatchTrigger) */
    if (effect.reaction === 'enemyMove') {
      const status = addOverwatch(actor, effect, abilityId);
      breakdown.push(`${actor.id}: status overwatch +${status.value}`);
      /* остаток ОД вкладывается в наблюдение: полные 6 ОД дают 4 заряда
         (две провокации по два выстрела) */
      if (actor.ap >= 3) {
        const more = addOverwatch(actor, effect, abilityId);
        breakdown.push(`${actor.id}: status overwatch +${num(more.value) - num(status.value)}`);
      }
      /* наблюдение завершает ход: остаток ОД сгорает */
      actor.ap = 0;
      breakdown.push(`${actor.id}: turn ends`);
    }

    pushLog(breakdown);
    return { ok: true, error: null, ability: abilityId, target: target.id, ap: actor.ap, breakdown };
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
    const touch = num(rules.gridCellM) > 0 ? num(rules.gridCellM) : 1;
    if (cellDistance(actor, target) > touch + EPS) {
      return { ok: false, error: 'range', distance: cellDistance(actor, target), range: touch };
    }
    const cost = num(rules.reviveAp);
    if (actor.ap < cost) return { ok: false, error: 'no-ap' };

    actor.ap -= cost;
    const percent = num(rules.reviveHpPercent);
    target.hp = Math.max(1, Math.round(target.maxHp * percent / 100));
    target.downed = false;
    target.downedTurns = 0;
    const breakdown = [
      `${actor.id}: revive ${target.id} (ap ${apText(actor.ap)})`,
      `${target.id}: hp ${target.hp} (${percent}% of ${target.maxHp})`
    ];
    pushLog(breakdown);
    return { ok: true, error: null, target: target.id, hp: target.hp, ap: actor.ap, breakdown };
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
      log: logEntries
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
    queue = Array.isArray(data.queue) && data.queue.length > 0
      ? data.queue.filter(id => byId.has(id))
      : rebuilt.map(u => u.id);
    if (queue.length === 0) queue = rebuilt.map(u => u.id);
    turnIndex = clampInt(num(data.turnIndex), 0, Math.max(0, queue.length - 1));
    round = Math.max(1, num(data.round, 1));
    logEntries = Array.isArray(data.log)
      ? data.log.map(entry => ({
          round: num(entry && entry.round, round),
          text: String(entry && entry.text !== undefined ? entry.text : ''),
          ...(entry?.rearAttack || entry?.pointBlankMod ? {
            rearAttack: entry.rearAttack === true,
            rearMultiplier: num(entry.rearMultiplier, 1), pointBlankMod: num(entry.pointBlankMod)
          } : {}),
          ...(entry?.targetId ? { targetId: entry.targetId } : {})
        }))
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
  function setLoadout(unitId, loadout) {
    const target = unit(unitId);
    if (!target) return false;
    const next = loadout && typeof loadout === 'object' ? loadout : {};
    if (next.weapons && typeof next.weapons === 'object') {
      target.weapons = {
        handL: typeof next.weapons.handL === 'string' ? next.weapons.handL : null,
        handR: typeof next.weapons.handR === 'string' ? next.weapons.handR : null
      };
    }
    if (typeof next.armor === 'string') target.armorId = next.armor;
    return true;
  }

  /* ── сборка боевого объекта ── */
  const battle = {
    get grid() { return grid; },
    get units() { return units; },
    get queue() { return queue.slice(); },
    get turnIndex() { return turnIndex; },
    get round() { return round; },
    get rules() { return rules; },
    unit,
    current,
    status,
    loot,
    log,
    nextTurn,
    endTurn,
    moveTo,
    moveCost: moveCostOf,
    isCellOccupied,
    damageCover,
    portableCovers: () => covers.filter(c => c.portable),
    occupied: occupiedCells,
    chargeCells: chargeCellsOf,
    attack,
    forecast,
    hasLineOfSight,
    useAbility,
    overwatchTrigger,
    revive,
    setLoadout,
    snapshot,
    restore
  };

  startFirstTurn();
  return battle;
}

export default createBattle;

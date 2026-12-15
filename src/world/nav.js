/* ══════════════════════════════════════════════════════════════════════════
   src/world/nav.js · сетка проходимости комнаты и поиск пути по ней (A*).
   Маршрут героя — не прямая из двух точек: между кликом и целью могут стоять
   мебель и перегородки, и герой обязан их обходить, а не упираться в угол.
   Поэтому комната один раз раскладывается в сетку квадратных клеток
   (buildGrid), по ней ищется путь (findPath), а гладкий маршрут отдаётся
   движку — он идёт по точкам через updateMovement (src/engine.js).

   Клетка проходима, если её центр не попадает в препятствие, расширенное на
   радиус героя: тело героя — круг, а не точка, и в проём уже своего диаметра
   он не пройдёт. Радиус и размер клетки — assets/data/config.json
   (movement.heroRadius, nav.cellSize); в коде чисел нет.

   Форматы:
   rect      { x, z, w, d } — прямоугольник комнаты, центр с габаритами;
   colliders [{ x, z, w, d }] — препятствия, центр с габаритами (так их отдаёт
             World.colliders: он же кладёт рядом грани x0/x1/z0/z1, их принимаем
             как запасной формат — так препятствие не теряется, откуда бы ни
             пришло);
   grid      { w, h, cell, x0, z0, blocked: Uint8Array } — w на h клеток,
             x0/z0 — левый дальний угол сетки, blocked[j * w + i] = 1 — клетка
             занята;
   путь      массив { x, z } от старта к цели БЕЗ первой точки (герой уже
             стоит в стартовой клетке) либо null — пути нет.

   Модуль чистый: ни Three.js, ни DOM, ни World — только числа и сетка. Его
   импортирует src/world/index.js (makeNav) и он же стоит в tests/nav.test.js.
   ══════════════════════════════════════════════════════════════════════════ */

import CONFIG from '../../assets/data/config.json' with { type: 'json' };

/* ── числа из данных ────────────────────────────────────────────────────── */
/* Радиус героя, м: препятствие расширяется на него. Нет числа — герой точка,
   препятствие не расширяется. */
const HERO_RADIUS_RAW = CONFIG.movement && CONFIG.movement.heroRadius;
const HERO_RADIUS = Number.isFinite(HERO_RADIUS_RAW) && HERO_RADIUS_RAW > 0 ? HERO_RADIUS_RAW : 0;
/* Размер клетки по умолчанию, м: nav.cellSize. Нет числа или оно битое —
   DEFAULT_CELL = 0, и buildGrid такую сетку не строит: пусть вызывающий
   останется с прямой (маршрут из одной точки). */
const CELL_RAW = CONFIG.nav && CONFIG.nav.cellSize;
const DEFAULT_CELL = Number.isFinite(CELL_RAW) && CELL_RAW > 0 ? CELL_RAW : 0;
/* Поиск свободной клетки рядом с занятой, в клетках: цель может прийтись на
   мебель или на стену — берём ближайшую проходимую в этом радиусе. */
const FREE_SEARCH_CELLS = 3;
/* Предел проверенных узлов A*: комнат-лабиринтов у станции нет, и упор в
   предел означает, что данных кривые, а не что путь длинный. null вместо
   зависания кадра. */
const MAX_NODES = 4000;
const SQRT2 = Math.SQRT2;
const EPS = 1e-9;

/* ── вспомогательное ────────────────────────────────────────────────────── */
function clampInt(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  const v = Math.floor(value);
  return v < lo ? lo : (v > hi ? hi : v);
}

/* Прямоугольник препятствия по любому из двух форматов: габариты + центр
   (x/z/w/d) или сразу грани (x0/x1/z0/z1). null — формат не тот (круглое
   препятствие старого мира, мусор). */
function rectOf(item) {
  if (!item || typeof item !== 'object') return null;
  if (Number.isFinite(item.x0) && Number.isFinite(item.x1)
    && Number.isFinite(item.z0) && Number.isFinite(item.z1)) {
    return { x0: item.x0, x1: item.x1, z0: item.z0, z1: item.z1 };
  }
  if (Number.isFinite(item.x) && Number.isFinite(item.z)
    && Number.isFinite(item.w) && Number.isFinite(item.d)) {
    return {
      x0: item.x - item.w / 2, x1: item.x + item.w / 2,
      z0: item.z - item.d / 2, z1: item.z + item.d / 2
    };
  }
  return null;
}

/* Клетка точки: ближайшая внутри сетки (точка за габаритами — не ошибка:
   герой у самой стены бывает; clamp ставит его в крайнюю клетку). */
function cellOf(grid, x, z) {
  return {
    i: clampInt((x - grid.x0) / grid.cell, 0, grid.w - 1),
    j: clampInt((z - grid.z0) / grid.cell, 0, grid.h - 1)
  };
}

/* Центр клетки в мировых координатах. */
function centreOf(grid, i, j) {
  return { x: grid.x0 + (i + 0.5) * grid.cell, z: grid.z0 + (j + 0.5) * grid.cell };
}

/* ── сетка проходимости ─────────────────────────────────────────────────── */
/**
 * Разложить прямоугольник комнаты в сетку проходимости.
 * Клетка занята, если её центр попал в препятствие, расширенное на радиус
 * героя. Сама комната препятствием не считается: её грани держат стены, а они
 * приходят в colliders (src/world/index.js: collectWalls).
 * @param {{x:number,z:number,w:number,d:number}|null} rect комната
 * @param {Array<{x:number,z:number,w:number,d:number}>} colliders препятствия
 * @param {number} [cell] размер клетки, м; нет — nav.cellSize из config.json
 * @returns {{w:number,h:number,cell:number,x0:number,z0:number,
 *   blocked:Uint8Array}|null} null — комната без габаритов либо нет размера
 *   клетки в данных
 */
export function buildGrid(rect, colliders, cell) {
  const size = Number.isFinite(cell) && cell > 0 ? cell : DEFAULT_CELL;
  if (!(size > 0)) return null;
  if (!rect || typeof rect !== 'object') return null;
  const rw = Number.isFinite(rect.w) ? rect.w : 0;
  const rd = Number.isFinite(rect.d) ? rect.d : 0;
  if (!(rw > 0) || !(rd > 0)) return null;

  const cx = Number.isFinite(rect.x) ? rect.x : 0;
  const cz = Number.isFinite(rect.z) ? rect.z : 0;
  const w = Math.max(1, Math.ceil(rw / size));
  const h = Math.max(1, Math.ceil(rd / size));
  const x0 = cx - rw / 2;
  const z0 = cz - rd / 2;

  /* расширенные препятствия считаются один раз на сетку, а не на клетку */
  const pads = [];
  const source = Array.isArray(colliders) ? colliders : [];
  for (const item of source) {
    const r = rectOf(item);
    if (!r) continue;
    pads.push({
      x0: r.x0 - HERO_RADIUS, x1: r.x1 + HERO_RADIUS,
      z0: r.z0 - HERO_RADIUS, z1: r.z1 + HERO_RADIUS
    });
  }

  const blocked = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    const cz2 = z0 + (j + 0.5) * size;
    for (let i = 0; i < w; i++) {
      const cx2 = x0 + (i + 0.5) * size;
      for (const p of pads) {
        if (cx2 >= p.x0 && cx2 <= p.x1 && cz2 >= p.z0 && cz2 <= p.z1) {
          blocked[j * w + i] = 1;
          break;
        }
      }
    }
  }

  return { w, h, cell: size, x0, z0, blocked };
}

/* ── ближайшая свободная клетка ─────────────────────────────────────────── */
/* Старт и цель могут прийтись на занятую клетку (мебель, стена, край сетки):
   тогда берётся ближайшая проходимая в радиусе FREE_SEARCH_CELLS по обоим
   осям. Квадрат, а не круг: клеток мало, и углы квадрата — запас в пользу
   «найти хоть что-то»; ближайшая по расстоянию выбирается уже внутри. */
function nearestFree(grid, cell) {
  const { w, h } = grid;
  let best = null;
  for (let dj = -FREE_SEARCH_CELLS; dj <= FREE_SEARCH_CELLS; dj++) {
    const j = cell.j + dj;
    if (j < 0 || j >= h) continue;
    for (let di = -FREE_SEARCH_CELLS; di <= FREE_SEARCH_CELLS; di++) {
      const i = cell.i + di;
      if (i < 0 || i >= w) continue;
      if (grid.blocked[j * w + i]) continue;
      const d = di * di + dj * dj;
      if (!best || d < best.d) best = { i, j, d };
    }
  }
  return best;
}

/* ── отрезок по сетке (Брезенхэм) ───────────────────────────────────────── */
/* Свободен ли прямой отрезок между центрами двух клеток: идём по клеткам линии
   и проверяем каждую. Диагональный шаг дополнительно проверяет оба соседних
   ортогональных прохода — иначе сглаженный путь срезал бы угол препятствия,
   и герой прошёл бы сквозь него телом. */
function lineFree(grid, from, to) {
  const { w, h, blocked } = grid;
  let i = from.i, j = from.j;
  const dx = Math.abs(to.i - from.i), dy = Math.abs(to.j - from.j);
  const sx = from.i < to.i ? 1 : -1, sy = from.j < to.j ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard <= dx + dy + 1; guard++) {
    if (i < 0 || j < 0 || i >= w || j >= h) return false;
    if (blocked[j * w + i]) return false;
    if (i === to.i && j === to.j) return true;
    const e2 = 2 * err;
    let stepX = false, stepY = false;
    if (e2 > -dy) { err -= dy; i += sx; stepX = true; }
    if (e2 < dx) { err += dx; j += sy; stepY = true; }
    if (stepX && stepY) {
      /* сосед справа (i - sx, j) и сосед снизу (i, j - sy): оба должны быть
         свободны, иначе это проход через угол */
      if (blocked[j * w + (i - sx)] || blocked[(j - sy) * w + i]) return false;
    }
  }
  return false;
}

/* ── очередь A*: двоичная куча по f, параллельные массивы без объектов ──── */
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
  const top = hv[0];
  const lastF = hf.pop(), lastV = hv.pop();
  if (hf.length > 0) {
    hf[0] = lastF; hv[0] = lastV;
    let p = 0;
    const n = hf.length;
    for (;;) {
      const l = p * 2 + 1, r = l + 1;
      let m = p;
      if (l < n && hf[l] < hf[m]) m = l;
      if (r < n && hf[r] < hf[m]) m = r;
      if (m === p) break;
      const tf = hf[p]; hf[p] = hf[m]; hf[m] = tf;
      const tv = hv[p]; hv[p] = hv[m]; hv[m] = tv;
      p = m;
    }
  }
  return top;
}

/* Октильная эвристика: диагональ стоит SQRT2, ортогональ — 1. Точна для
   пустой сетки, допустима для занятой. */
function heuristic(i, j, gi, gj) {
  const dx = Math.abs(gi - i), dy = Math.abs(gj - j);
  const lo = dx < dy ? dx : dy;
  const hi = dx < dy ? dy : dx;
  return (hi - lo) + SQRT2 * lo;
}

/* ── поиск пути ─────────────────────────────────────────────────────────── */
/**
 * A* по сетке: 8 направлений, диагональ запрещена, если занят хотя бы один из
 * двух соседних ортогональных проходов (углы не срезаются). Путь отдаётся от
 * старта к цели без первой точки — герой уже там, — и сглаживается: точки,
 * между которыми отрезок свободен, выбрасываются.
 * @param {object} grid сетка из buildGrid
 * @param {{x:number,z:number}} from герой
 * @param {{x:number,z:number}} to цель
 * @returns {Array<{x:number,z:number}>|null} null — пути нет (занят проход,
 *   предел узлов, битые входные данные)
 */
export function findPath(grid, from, to) {
  if (!grid || !from || !to) return null;
  const { w, h, blocked } = grid;
  if (!(w > 0) || !(h > 0) || !(grid.cell > 0)) return null;
  if (!Number.isFinite(from.x) || !Number.isFinite(from.z)) return null;
  if (!Number.isFinite(to.x) || !Number.isFinite(to.z)) return null;

  /* цель внутри занятой клетки — свободная рядом; стоит ли цель в свободной
     клетке, помним: тогда последней точкой маршрута будет сама цель, а не
     центр клетки */
  const goalCell = cellOf(grid, to.x, to.z);
  const goalFree = blocked[goalCell.j * w + goalCell.i] === 0;
  const startCell = cellOf(grid, from.x, from.z);
  const start = blocked[startCell.j * w + startCell.i] ? nearestFree(grid, startCell)
    : { i: startCell.i, j: startCell.j };
  if (!start) return null;
  const goal = goalFree ? { i: goalCell.i, j: goalCell.j } : nearestFree(grid, goalCell);
  if (!goal) return null;

  const startIndex = start.j * w + start.i;
  const goalIndex = goal.j * w + goal.i;

  /* герой и цель в одной клетке: идти по сетке некуда, маршрут — сама цель
     (если она в свободной клетке) либо пусто */
  if (startIndex === goalIndex) {
    if (!goalFree) return null;
    return [{ x: to.x, z: to.z }];
  }

  const size = w * h;
  const gScore = new Float64Array(size).fill(Infinity);
  const cameFrom = new Int32Array(size).fill(-1);
  const closed = new Uint8Array(size);
  const hf = [], hv = [];
  gScore[startIndex] = 0;
  heapPush(hf, hv, heuristic(start.i, start.j, goal.i, goal.j), startIndex);

  let reached = false;
  let expanded = 0;
  while (hf.length > 0) {
    const current = heapPop(hf, hv);
    if (closed[current]) continue;
    closed[current] = 1;
    if (current === goalIndex) { reached = true; break; }
    if (++expanded > MAX_NODES) return null;

    const ci = current % w;
    const cj = (current - ci) / w;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        if (di === 0 && dj === 0) continue;
        const ni = ci + di, nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= w || nj >= h) continue;
        const next = nj * w + ni;
        if (closed[next] || blocked[next]) continue;
        /* диагональ — только когда оба ортогональных прохода свободны */
        if (di !== 0 && dj !== 0 && (blocked[cj * w + ni] || blocked[nj * w + ci])) continue;
        const step = di !== 0 && dj !== 0 ? SQRT2 : 1;
        const candidate = gScore[current] + step;
        if (candidate >= gScore[next] - EPS) continue;
        gScore[next] = candidate;
        cameFrom[next] = current;
        heapPush(hf, hv, candidate + heuristic(ni, nj, goal.i, goal.j), next);
      }
    }
  }
  if (!reached) return null;

  /* клетки пути от старта к цели */
  const cells = [];
  for (let cur = goalIndex; cur !== -1 && cells.length <= size; cur = cameFrom[cur]) {
    const ci = cur % w;
    cells.push({ i: ci, j: (cur - ci) / w });
    if (cur === startIndex) break;
  }
  if (cells.length === 0 || cells[cells.length - 1].i !== start.i
    || cells[cells.length - 1].j !== start.j) return null;
  cells.reverse();

  /* сглаживание: от текущей опоры ищем самую дальнюю клетку, до которой
     отрезок свободен; промежуточные выкидываются. Стартовая клетка в маршрут
     не попадает вовсе — герой уже в ней. */
  const out = [];
  let anchor = 0;
  while (anchor < cells.length - 1) {
    let next = cells.length - 1;
    while (next > anchor + 1 && !lineFree(grid, cells[anchor], cells[next])) next--;
    out.push(centreOf(grid, cells[next].i, cells[next].j));
    anchor = next;
  }
  if (out.length === 0) return null;

  /* цель в свободной клетке — последняя точка ровно цель: маркер клика и
     остановка героя должны быть там, куда игрок нажал */
  if (goalFree) out[out.length - 1] = { x: to.x, z: to.z };
  return out;
}

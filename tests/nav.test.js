/* tests/nav.test.js · сетка проходимости и A*: прямая в пустой комнате, обход
   препятствия, цель внутри препятствия, коридор уже героя.
   Запуск: node --test tests/
   Импортируется боевой src/world/nav.js — в нём только числа и сетка, без
   Three.js и DOM. Радиус героя и размер клетки берутся из assets/data/config.json
   (movement.heroRadius, nav.cellSize): своих чисел у теста нет. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildGrid, findPath } from '../src/world/nav.js';

const CONFIG = JSON.parse(readFileSync(new URL('../assets/data/config.json', import.meta.url), 'utf8'));
const R = CONFIG.movement.heroRadius;
const CELL = CONFIG.nav.cellSize;

/* комната 10×10 в начале координат: одна и та же для всех случаев */
const room = () => ({ x: 0, z: 0, w: 10, d: 10 });

/* препятствие по центру: габариты + центр, как их отдаёт World.colliders */
const box = (x, z, w, d) => ({ x, z, w, d });

test('пустая комната: путь — одна точка, ровно цель, старт не дублируется', () => {
  const grid = buildGrid(room(), []);
  assert.ok(grid);
  assert.equal(grid.cell, CELL);
  assert.equal(grid.w, Math.ceil(10 / CELL));
  assert.equal(grid.h, Math.ceil(10 / CELL));
  assert.equal(grid.blocked.length, grid.w * grid.h);
  assert.equal(grid.blocked.some(v => v !== 0), false);
  assert.equal(grid.x0, -5);

  const from = { x: -4, z: -4 };
  const to = { x: 4, z: 4 };
  const path = findPath(grid, from, to);
  assert.ok(Array.isArray(path));
  /* отрезок свободен целиком — сглаживание оставляет только цель: герой уже
     стоит в стартовой клетке, её в маршруте нет */
  assert.equal(path.length, 1);
  assert.equal(path[0].x, to.x);
  assert.equal(path[0].z, to.z);
});

test('препятствие посередине: путь обходит его, а не идёт сквозь', () => {
  const grid = buildGrid(room(), [box(0, 0, 4, 4)]);
  assert.ok(grid);
  const from = { x: -4, z: 0 };
  const to = { x: 4, z: 0 };
  const path = findPath(grid, from, to);
  assert.ok(Array.isArray(path));
  assert.ok(path.length >= 2);
  /* ни одна точка не в препятствии, расширенном на радиус героя: мебель стоит
     на месте, тело в неё не заходит */
  const half = 2 + R;
  for (const p of path) {
    assert.ok(Math.abs(p.x) > half || Math.abs(p.z) > half,
      'точка маршрута внутри препятствия: ' + p.x + ', ' + p.z);
  }
  /* стартовая точка не первая: герой уже в ней */
  assert.ok(!(path[0].x === from.x && path[0].z === from.z));
  const last = path[path.length - 1];
  assert.ok(Math.hypot(last.x - to.x, last.z - to.z) < CELL, 'последняя точка не у цели');
});

test('цель внутри препятствия: путь ведёт к ближайшей свободной клетке', () => {
  /* столб метр на метр в центре: цель — его середина */
  const grid = buildGrid(room(), [box(0, 0, 1, 1)]);
  assert.ok(grid);
  const half = 0.5 + R;
  const from = { x: -4, z: 0 };
  const to = { x: 0, z: 0 };
  const path = findPath(grid, from, to);
  assert.ok(Array.isArray(path), 'путь к ближайшей свободной клетке не найден');
  const last = path[path.length - 1];
  assert.ok(Math.abs(last.x) > half || Math.abs(last.z) > half,
    'маршрут закончился внутри столба: ' + last.x + ', ' + last.z);
  /* свободная клетка ищется в радиусе 3 клеток от цели */
  assert.ok(Math.hypot(last.x - to.x, last.z - to.z) <= 3 * CELL * Math.SQRT2 + 1e-9);
});

test('коридор уже героя: пути нет — null, действующая сетка не разрешает прямой обход', () => {
  /* две стены, проём 0.4 м: меньше диаметра героя (2 × heroRadius), проходимой
     клетки в нём нет вовсе */
  const gap = 0.4 / 2;
  const grid = buildGrid(room(), [
    { x: -(5 + gap) / 2, z: 0, w: 5 - gap, d: 10 },
    { x: (5 + gap) / 2, z: 0, w: 5 - gap, d: 10 }
  ]);
  assert.ok(grid);
  assert.equal(findPath(grid, { x: 0, z: -4.5 }, { x: 0, z: 4.5 }), null);
});

test('коридор шире героя: тот же проход, но путь есть', () => {
  /* стены с проёмом 1.5 м: центр клетки в проёме свободен, A* ведёт по нему */
  const gap = 1.5 / 2;
  const grid = buildGrid(room(), [
    { x: -5 + (5 - gap) / 2, z: 0, w: 5 - gap, d: 10 },
    { x: 5 - (5 - gap) / 2, z: 0, w: 5 - gap, d: 10 }
  ]);
  assert.ok(grid);
  const path = findPath(grid, { x: 0, z: -4.5 }, { x: 0, z: 4.5 });
  assert.ok(Array.isArray(path));
  assert.ok(path.length >= 1);
  const last = path[path.length - 1];
  assert.ok(Math.hypot(last.x, last.z - 4.5) < CELL);
});

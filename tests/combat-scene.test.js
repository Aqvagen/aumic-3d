import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import config from '../assets/data/config.json' with { type: 'json' };
import { createBattle } from '../src/combat/core.js';
import { createTurretPresentation } from '../src/world/turret-presentation.js';
import { battleSetupOfRoom } from '../src/combat/balance.js';
import {
  BATTLE_NEIGHBOURS, REACH_EPS, shortest, cellCentreOf, cellAtPoint, reachableCells, coverCells, sectorPolygon,
  lineCellsOf, battleLineOfSight, battlePathCells, moveFocusOf, reconcileMoveFocus, abilityDefOf, battleWeaponsOf, selectedAttackHand,
  battleForecastOptions, battleReachOf, battleActionCost, isCellAbility, battleReviveTargetOf,
  battleSlotsOf, battleQueueStateOf, battleQueueObserverOf, battleQueueForecastOf, battleQueueBrief,
  battleQueueView, battleCellGap, coverAtCellFor, coverDirectionsOf, activeCoverMarker, focusedCoverCueOf, flankTargetFor, flankReferencePoint, flankAxis,
  enemyOnFlankSide, flankCells, rushCells, enemyInContact, enemyReachOf, enemyCellFree,
  enemyReachableSet, nearestLivingHeroOf, nearestLivingEnemyOf, nearestHeroFor,
  enemyTargetReachable, nearestReachableHero, enemyTacticOf, enemyTargetClassOf,
  battleShotIsMelee, peaceRoll, peaceD20, attackRollOf, damageRollOf, enemyDefOfPeace
} from '../src/combat/scene.js';
import COMBAT_JSON from '../assets/data/combat.json' with { type: 'json' };
import {
  DEFAULT_PROFILE, profileOf, hpPct, livingFoes, chooseTarget, chooseCell,
  hasStatus, canAct, targetScore, positionScore, overwatchRisk, meleeRisk, shouldRetreat, supportTarget,
  chooseAbility, mechanicalTarget, planAction, rollMistake, tacticMoveCell, tacticProfileOf, chooseBuff
} from '../src/combat/ai.js';

/* ── общие данные ──────────────────────────────────────────────────────── */

function makeGrid(w = 6, h = 6, x0 = 0, z0 = 0, cell = 1) {
  return { x0, z0, cell, w, h, blocked: new Uint8Array(w * h) };
}

function makeBattle(units, currentId, grid = null) {
  const map = new Map(units.map((u) => [u.id, u]));
  return {
    units,
    queue: units.map((u) => u.id),
    grid,
    unit: (id) => map.get(id) || null,
    current: () => map.get(currentId) || null,
    forecast: (a, b, options) => ({ ok: true, cover: 'half', flanked: false, attacker: a, target: b, options })
  };
}

const combatData = {
  rules: {
    attackAp: 2, apPerMeter: 1, gridCellM: 1, reviveAp: 2,
    hitBase: 12, critRoll: 20, fumbleRoll: 1, critMultiplier: 2, minDamage: 1
  },
  weapons: {
    rifle: { id: 'rifle', name: 'Rifle', range: 7, acc: 2, dice: '1d8', band: 'ranged' },
    blade: { id: 'blade', name: 'Blade', range: 1, acc: 1, dice: '1d6', band: 'melee' }
  },
  abilities: {
    dash: { name: 'Dash', ap: 2, range: 1, target: 'enemy', effect: { pickCell: true, move: 4 } },
    aim: { name: 'Aim', ap: 1, range: 9, target: 'self', effect: { acc: 2 } },
    heal: { name: 'Heal', ap: 2, range: 2, target: 'ally', effect: { heal: '1d8' } }
  },
  enemyAbilities: {
    slam: { name: 'Slam', ap: 2, range: 1, target: 'enemy' }
  },
  enemies: {
    drone: { tactic: 'flank', targetClass: 'mechanical', hp: 16, range: 7 },
    guard: { tactic: 'rush', hp: 24 }
  }
};

/* ── константы и угол ──────────────────────────────────────────────────── */

test('BATTLE_NEIGHBOURS: восемь соседей, диагонали тоже сторона', () => {
  assert.equal(BATTLE_NEIGHBOURS.length, 8);
  assert.ok(BATTLE_NEIGHBOURS.some(([i, j]) => i === -1 && j === -1));
  assert.ok(BATTLE_NEIGHBOURS.some(([i, j]) => i === 1 && j === 1));
});

test('REACH_EPS: положительный допуск сравнения AP', () => {
  assert.ok(REACH_EPS > 0 && REACH_EPS < 1e-6);
});

test('shortest: кратчайшая дуга в [-π, π)', () => {
  assert.ok(Math.abs(shortest(0.1) - 0.1) < 1e-9);
  assert.ok(Math.abs(shortest(Math.PI + 0.1) - (-Math.PI + 0.1)) < 1e-9);
  assert.ok(Math.abs(shortest(-Math.PI - 0.1) - (Math.PI - 0.1)) < 1e-9);
});

/* ── клетки ────────────────────────────────────────────────────────────── */

test('cellCentreOf: центр клетки по сетке', () => {
  const grid = makeGrid(4, 4, 2, -1, 2);
  assert.deepEqual(cellCentreOf(grid, 1, 0), { x: 5, z: 0 });
  assert.deepEqual(cellCentreOf(grid, 0, 0), { x: 3, z: 0 });
});

test('cellAtPoint: попадание в клетку и выход за сетку', () => {
  const grid = makeGrid(5, 5);
  assert.deepEqual(cellAtPoint(grid, 0.1, 0.9), { i: 0, j: 0 });
  assert.deepEqual(cellAtPoint(grid, 4.9, 2.2), { i: 4, j: 2 });
  assert.equal(cellAtPoint(grid, -0.1, 0), null);
  assert.equal(cellAtPoint(grid, 5, 0), null);
  assert.equal(cellAtPoint(grid, 0, 5), null);
});

test('COM-TACTICAL-PLAY-01: actual ARES geometry, focused route and movement debit agree across the grid estimate boundary', () => {
  const room = JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(r=>r.id==='loc_arena_ares');
  const covers = room.objects.filter(o=>o.id.startsWith('loc_arena_ares_cover_')).map(o=>({...o.position,w:o.w,d:o.d,cover:'half'}));
  assert.equal(covers.length,6);
  const battle=createBattle({combat:COMBAT_JSON,rect:room.rect,covers,colliders:covers,rng:()=>.5,
    party:[{id:'noa',cls:'marksman',hp:40,maxHp:40,initiative:100,x:82.5,z:9.5,
      attrs:{body:2,reflex:3,tech:2,perception:2,charisma:2,will:2},weapons:{handR:'pulserifle'}}],
    enemies:[{id:'drone1',enemy:'drone',x:95.5,z:9.5}]});
  const actor=battle.current(), grid=battle.grid;
  const destination=cellAtPoint(grid,79.5,4.5);
  const broad=reachableCells(grid,actor,actor.ap,(i,j)=>battle.isCellOccupied(i,j,actor.id),COMBAT_JSON.rules.apPerMeter);
  assert.equal(broad.some(c=>c.i===destination.i&&c.j===destination.j),false);
  const snapshot=()=>JSON.stringify([battle.units,battle.log(),battle.current().id]);
  const before=snapshot(), ap=actor.ap;
  const focus=moveFocusOf(battle,actor,destination);
  assert.ok(focus.ok && focus.cost<=ap);
  assert.equal(focus.cost,5.831);
  assert.deepEqual(reconcileMoveFocus(broad,focus),[...broad,destination]);
  assert.deepEqual(focus.cells,[cellAtPoint(grid,actor.x,actor.z),destination]);
  const far=moveFocusOf(battle,actor,cellAtPoint(grid,96.5,3.5));
  assert.equal(far.error,'no-ap');
  assert.deepEqual(reconcileMoveFocus([far.cell],far),[]);
  assert.equal(snapshot(),before);
  const moved=battle.moveTo(actor.id,79.5,4.5);
  assert.equal(moved.cost,focus.cost);
  assert.equal(actor.ap,ap-focus.cost);
  assert.deepEqual(moved.path.map(p=>cellAtPoint(grid,p.x,p.z)),focus.cells.slice(1));
});

test('reachableCells: Дейкстра по AP, диагональ дороже, занятая клетка не подсвечена', () => {
  const grid = makeGrid(5, 5);
  const unit = { id: 'h1', x: 2.5, z: 2.5 };
  const occupied = (i, j) => i === 3 && j === 2;
  const cells = reachableCells(grid, unit, 1.5, occupied, 1);
  const has = (i, j) => cells.some((c) => c.i === i && c.j === j);
  assert.ok(has(1, 2), 'сторона на 1 AP');
  assert.ok(has(2, 3), 'сторона на 1 AP');
  assert.ok(has(3, 3), 'диагональ 1.41 укладывается в 1.5 AP');
  assert.equal(has(3, 2), false, 'занятая клетка пропущена');
  assert.equal(has(4, 2), false, '2 AP не хватает');
  assert.equal(has(0, 0), false, 'далеко');
});

test('reachableCells: диагональ не срезает угол, как путь ядра', () => {
  const grid = makeGrid(3, 3);
  grid.blocked[0 * 3 + 1] = 1;   /* (1,0) */
  grid.blocked[1 * 3 + 0] = 1;   /* (0,1) */
  const unit = { id: 'h1', x: 0.5, z: 0.5 };
  const cells = reachableCells(grid, unit, 10, () => false, 1);
  const has = (i, j) => cells.some((c) => c.i === i && c.j === j);
  assert.equal(has(1, 1), false, 'диагональ между двумя стенами подсвечена');
  assert.equal(battlePathCells(unit, { i: 1, j: 1 }, { grid, perMeter: 1 }), null,
    'путь через угол построен');
});

test('coverCells: клетки у препятствия; флаги ядра главнее своего пересчёта', () => {
  const grid = makeGrid(4, 4);
  grid.blocked[0] = 1;                     /* (0,0) */
  const near = coverCells(grid);
  assert.deepEqual(near.map((c) => `${c.i},${c.j}`).sort(), ['0,1', '1,0']);
  grid.coverCells = new Uint8Array(16);
  grid.coverCells[2 * 4 + 2] = 1;
  assert.deepEqual(coverCells(grid), [{ i: 2, j: 2 }]);
});

test('sectorPolygon: веер по взгляду, радиусу и стенам', () => {
  const grid = makeGrid(20, 20);
  const origin = { x: 2.5, z: 10.5 };
  const points = sectorPolygon(grid, origin, Math.PI / 2, 5, 45, 8);
  assert.equal(points.length, 10);   /* origin + 9 точек веера */
  assert.deepEqual(points[0], origin);
  for (const point of points.slice(1)) {
    const gap = Math.hypot(point.x - origin.x, point.z - origin.z);
    assert.ok(gap <= 5 + 1e-9, 'точка дальше радиуса');
    assert.ok(point.x >= origin.x - 1e-9, 'точка вне сектора: ' + JSON.stringify(point));
  }
  grid.wallBlocked = new Uint8Array(grid.w * grid.h);
  const wallI = Math.floor(origin.x + 3 - grid.x0);
  const wallJ = Math.floor(origin.z - grid.z0);
  grid.wallBlocked[wallJ * grid.w + wallI] = 1;
  const clipped = sectorPolygon(grid, origin, Math.PI / 2, 5, 45, 8);
  const middle = clipped[5];
  assert.ok(Math.hypot(middle.x - origin.x, middle.z - origin.z) < 5, 'стена не укоротила луч');
});

/* ── линии и видимость ────────────────────────────────────────────────── */

test('lineCellsOf: прямая включает обе крайние клетки', () => {
  const straight = lineCellsOf({ i: 0, j: 0 }, { i: 3, j: 0 });
  assert.deepEqual(straight.map((c) => `${c.i},${c.j}`), ['0,0', '1,0', '2,0', '3,0']);
  const diagonal = lineCellsOf({ i: 0, j: 0 }, { i: 2, j: 2 });
  assert.equal(diagonal.length, 3);
  assert.deepEqual(diagonal[1], { i: 1, j: 1 });
});

test('battleLineOfSight: прогноз главнее, затем ядро, затем стены по клеткам', () => {
  const a = { x: 0.5, z: 0.5 }, b = { x: 4.5, z: 0.5 };
  assert.equal(battleLineOfSight(a, b, { los: false }), false);
  assert.equal(battleLineOfSight(a, b, { canAttack: true }), true);
  assert.equal(battleLineOfSight(a, b, null, { hasLineOfSight: () => false }), false);
  const grid = makeGrid(5, 1);
  assert.equal(battleLineOfSight(a, b, null, { grid }), true, 'открытая прямая');
  grid.blocked[2] = 1;
  assert.equal(battleLineOfSight(a, b, null, { grid }), false, 'стена на промежуточной клетке');
  grid.blocked[0] = 1; grid.blocked[4] = 1;
  assert.equal(battleLineOfSight({ x: 0.5, z: 0.5 }, { x: 1.5, z: 0.5 }, null, { grid }), true,
    'крайние клетки не считаются');
  const walled = makeGrid(5, 1);
  walled.wallBlocked = new Uint8Array(5);
  walled.wallBlocked[2] = 1;
  assert.equal(battleLineOfSight(a, b, null, { grid: walled }), false, 'wallBlocked главнее blocked');
  const covered = makeGrid(5, 1);
  covered.blocked[2] = 1;
  assert.equal(battleLineOfSight(a, b, null, { grid: covered, hasLineOfSight: () => true }), true,
    'укрытие не запрещает линию, если ядро её разрешает');
});

test('battlePathCells: путь по сетке, стены и занятость отсекают', () => {
  const grid = makeGrid(4, 4);
  const unit = { id: 'h1', x: 0.5, z: 0.5 };
  const path = battlePathCells(unit, { i: 3, j: 0 }, { grid, isCellOccupied: () => false, perMeter: 1 });
  assert.ok(path);
  assert.deepEqual(path[0], { i: 0, j: 0 });
  assert.deepEqual(path[path.length - 1], { i: 3, j: 0 });
  assert.equal(path.length, 4);
  assert.equal(battlePathCells(unit, { i: 3, j: 0 }, { grid, isCellOccupied: (i, j) => i === 3 && j === 0 }), null,
    'цель занята');
  const walled = makeGrid(3, 3);
  for (let j = 0; j < 3; j += 1) walled.blocked[j * 3 + 1] = 1;
  assert.equal(battlePathCells({ id: 'h1', x: 0.5, z: 0.5 }, { i: 2, j: 0 }, { grid: walled }), null,
    'стена на всю колонку — пути нет');
});

/* ── оружие, способности, слоты ────────────────────────────────────────── */

test('abilityDefOf: герой сначала ищет свои способности, враг — вражеские', () => {
  assert.equal(abilityDefOf('dash', { kind: 'hero' }, combatData).name, 'Dash');
  assert.equal(abilityDefOf('slam', { kind: 'enemy' }, combatData).name, 'Slam');
  assert.equal(abilityDefOf('slam', { kind: 'hero' }, combatData).name, 'Slam', 'запасной путь');
  assert.equal(abilityDefOf('nope', { kind: 'hero' }, combatData), null);
});

test('battleWeaponsOf: двуручное оружие даёт один слот, порядок — правая, левая', () => {
  const both = battleWeaponsOf({ weapons: { handR: 'rifle', handL: 'rifle' } }, combatData);
  assert.equal(both.length, 1);
  assert.equal(both[0].hand, 'handR');
  const two = battleWeaponsOf({ weapons: { handL: 'blade', handR: 'rifle' } }, combatData);
  assert.deepEqual(two.map((a) => a.hand), ['handR', 'handL']);
  assert.equal(battleWeaponsOf({ weapons: { handR: 'unknown' } }, combatData).length, 0);
});

test('selectedAttackHand: рука выбранной атаки, по умолчанию правая', () => {
  assert.equal(selectedAttackHand(null), null);
  assert.equal(selectedAttackHand({ kind: 'ability', id: 'dash' }), null);
  assert.equal(selectedAttackHand({ kind: 'attack' }), 'handR');
  assert.equal(selectedAttackHand({ kind: 'attack', hand: 'handL' }), 'handL');
});

test('battleForecastOptions: способность или рука атаки', () => {
  assert.equal(battleForecastOptions(null), undefined);
  assert.deepEqual(battleForecastOptions({ kind: 'ability', id: 'dash' }), { ability: 'dash' });
  assert.deepEqual(battleForecastOptions({ kind: 'attack', hand: 'handL' }), { weaponSlot: 'handL' });
});

test('battleReachOf: дальность оружия и способности, дальняя побеждает', () => {
  const unit = { weapons: { handR: 'rifle' } };
  assert.equal(battleReachOf(unit, undefined, combatData), 7);
  assert.equal(battleReachOf(unit, { ability: 'aim' }, combatData), 9);
  assert.equal(battleReachOf(unit, { ability: 'dash' }, combatData), 7);
  assert.equal(battleReachOf({ weapons: {} }, {}, combatData), 0);
});

test('battleActionCost: атака — rules.attackAp, способность — свой ap', () => {
  const unit = { weapons: { handR: 'rifle' } };
  assert.equal(battleActionCost(unit, undefined, combatData), 2);
  assert.equal(battleActionCost(unit, { ability: 'aim' }, combatData), 1);
});

test('isCellAbility: только pickCell + move', () => {
  const unit = { kind: 'hero' };
  assert.equal(isCellAbility('dash', unit, combatData), true);
  assert.equal(isCellAbility('aim', unit, combatData), false);
  assert.equal(isCellAbility('nope', unit, combatData), false);
});

test('battleReviveTargetOf: ближайший лежащий союзник вплотную', () => {
  const unit = { id: 'h1', side: 'party', x: 0, z: 0 };
  const units = [
    { id: 'h2', side: 'party', downed: true, x: 2, z: 0 },
    { id: 'h3', side: 'party', downed: true, x: 0.5, z: 0 },
    { id: 'h4', side: 'party', downed: true, x: 0.9, z: 0 },
    { id: 'e1', side: 'enemy', downed: true, x: 0.2, z: 0 },
    { id: 'h5', side: 'party', downed: false, x: 0.1, z: 0 }
  ];
  assert.equal(battleReviveTargetOf(unit, units, 1).id, 'h3');
  assert.equal(battleReviveTargetOf(unit, [{ id: 'h2', side: 'party', downed: true, x: 5, z: 0 }], 1), null);
});

test('battleSlotsOf: атака по рукам, способности класса, подъём павшего', () => {
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0, weapons: { handR: 'rifle' }, abilities: ['dash', 'aim'],
    cooldowns: { dash: 1 }, usedOnce: []
  };
  const slots = battleSlotsOf(unit, {
    selection: { kind: 'attack', hand: 'handR' },
    combatData,
    units: [{ id: 'h2', side: 'party', downed: true, x: 0.5, z: 0, hp: 1, maxHp: 10 }],
    nameOf: () => 'Лежащий'
  });
  assert.deepEqual(slots.map((s) => s.id), ['attack', 'dash', 'aim', 'revive']);
  assert.equal(slots[0].selected, true);
  assert.equal(slots[1].cooldown, 1);
  assert.equal(slots[1].picksCell, true);
  assert.equal(slots[3].target, 'h2');
  assert.deepEqual(slots[3].vars, { name: 'Лежащий' });
  const bare = battleSlotsOf({ id: 'h3', kind: 'hero', weapons: {}, abilities: [] }, { combatData });
  assert.equal(bare.length, 1);
  assert.equal(bare[0].noWeapon, true);
});

/* ── очередь хода ──────────────────────────────────────────────────────── */

test('battleQueueStateOf: мёртв, лежит, в строю', () => {
  assert.equal(battleQueueStateOf({ dead: true }), 'combat.state_dead');
  assert.equal(battleQueueStateOf({ downed: true }), 'combat.state_downed');
  assert.equal(battleQueueStateOf({}), null);
  assert.equal(battleQueueStateOf(null), null);
});

test('battleQueueObserverOf: врага смотрим от героя, героя — от врага', () => {
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 5, z: 0 };
  const e2 = { id: 'e2', kind: 'enemy', side: 'hostile', x: 1, z: 0 };
  const battle = makeBattle([h1, e1, e2], 'h1');
  assert.equal(battleQueueObserverOf(e1, battle).id, 'h1');
  assert.equal(battleQueueObserverOf(h1, battle).id, 'e2', 'в ход героя — ближайший враг');
  battle.current = () => e1;
  assert.equal(battleQueueObserverOf(h1, battle).id, 'e1');
});

test('battleQueueForecastOf: выбор действия текущего героя доходит до прогноза', () => {
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 1, z: 0 };
  const battle = makeBattle([h1, e1], 'h1');
  const seen = battleQueueForecastOf(e1, battle, { kind: 'ability', id: 'dash' });
  assert.equal(seen.observer.id, 'h1');
  assert.deepEqual(seen.options, { ability: 'dash' });
  assert.equal(seen.forecast.ok, true);
  battle.forecast = () => ({ ok: false });
  assert.equal(battleQueueForecastOf(e1, battle, null), null);
});

test('battleQueueBrief: имя, HP, состояние и поля прогноза только при данных', () => {
  const unit = { id: 'e1', name: 't.combat.drone', side: 'hostile', hp: 5, maxHp: 16, downed: false, dead: false };
  const brief = battleQueueBrief(unit, { forecast: { cover: 'full', flanked: true } }, { nameOf: () => 'Дрон' });
  assert.equal(brief.name, 'Дрон');
  assert.equal(brief.cover, 'full');
  assert.equal(brief.flanked, true);
  const bare = battleQueueBrief(unit, null, {});
  assert.equal('cover' in bare, false);
});

test('battleQueueView: порядок очереди, текущий и начальная буква', () => {
  const h1 = { id: 'h1', name: 'Герой', side: 'party', hp: 10, maxHp: 10 };
  const e1 = { id: 'e1', name: 'Дрон', side: 'hostile', hp: 5, maxHp: 16 };
  const battle = makeBattle([h1, e1], 'h1');
  const view = battleQueueView(battle, { nameOf: (u) => u.name, selection: null });
  assert.equal(view.length, 2);
  assert.equal(view[0].current, true);
  assert.equal(view[0].initial, 'Г');
  assert.equal(view[1].current, false);
  /* мертвец не занимает место в полосе очереди */
  e1.dead = true;
  assert.equal(battleQueueView(battle, { nameOf: (u) => u.name, selection: null }).length, 1);
  assert.equal(battleQueueView(null, {}).length, 0);
});

test('battleCellGap: расстояние между центрами клеток, не между точками', () => {
  const grid = makeGrid(5, 5);
  assert.equal(battleCellGap({ x: 0.2, z: 0.2 }, { x: 2.7, z: 0.2 }, grid), 2);
  assert.equal(battleCellGap(null, { x: 0, z: 0 }, grid), 0);
});

/* ── укрытие и фланг ──────────────────────────────────────────────────── */

test('coverAtCellFor: прилегающее препятствие по направлению — full/half, дальнее — none', () => {
  const grid = makeGrid(5, 1);
  grid.blocked[2] = 1;
  const hero = { x: 4.5, z: 0.5 };
  assert.equal(coverAtCellFor(grid, { i: 1, j: 0 }, hero), 'full');
  assert.equal(coverAtCellFor(grid, { i: 0, j: 0 }, hero), 'none');
  grid.halfCover = new Uint8Array(5);
  grid.halfCover[2] = 1;
  assert.equal(coverAtCellFor(grid, { i: 1, j: 0 }, hero), 'half');
  assert.equal(coverAtCellFor(makeGrid(5, 1), { i: 0, j: 0 }, hero), 'none');
});

test('flankTargetFor: цель союзника важнее ближайшего героя', () => {
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0 };
  const h2 = { id: 'h2', kind: 'hero', side: 'party', x: 1, z: 0 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 5, z: 0 };
  const e2 = { id: 'e2', kind: 'enemy', side: 'hostile', x: 6, z: 0 };
  const units = [h1, h2, e1, e2];
  const targets = new Map([['e1', 'h1']]);
  assert.equal(flankTargetFor(e2, units, targets).id, 'h1');
  assert.equal(flankTargetFor(e2, units, new Map()).id, 'h2', 'иначе ближайший живой герой');
});

test('flankReferencePoint и flankAxis: ось от цели к союзнику', () => {
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 2, z: 0 };
  const e2 = { id: 'e2', kind: 'enemy', side: 'hostile', x: 6, z: 0 };
  const units = [h1, e1, e2];
  const targets = new Map([['e1', 'h1']]);
  assert.deepEqual(flankReferencePoint(e2, h1, units, targets), { x: 2, z: 0 });
  assert.deepEqual(flankAxis(e2, h1, units, targets), { x: 1, z: 0 });
  assert.equal(flankReferencePoint(e2, h1, [h1, e2], targets), null, 'союзников нет');
  assert.equal(flankAxis(e2, h1, [h1, e2], targets), null);
});

test('enemyOnFlankSide: враг по противоположную сторону от союзника', () => {
  const grid = makeGrid(10, 10, -5, -5);
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 2.5, z: 0.5 };
  const e2 = { id: 'e2', kind: 'enemy', side: 'hostile', x: -1.5, z: 0.5 };
  const e3 = { id: 'e3', kind: 'enemy', side: 'hostile', x: 4.5, z: 0.5 };
  const units = [h1, e1, e2, e3];
  const targets = new Map([['e1', 'h1']]);
  assert.equal(enemyOnFlankSide(e2, h1, { units, enemyTargets: targets, grid }), true);
  assert.equal(enemyOnFlankSide(e3, h1, { units, enemyTargets: targets, grid }), false,
    'враг с той же стороны, что союзник');
});

test('flankCells: только противоположная сторона в дальности, ближние первыми', () => {
  const grid = makeGrid(10, 10, -5, -5);
  const h1 = { id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5 };
  const e1 = { id: 'e1', kind: 'enemy', side: 'hostile', x: 4.5, z: 0.5 };
  const e2 = { id: 'e2', kind: 'enemy', side: 'hostile', x: -4.5, z: 0.5, natural: { range: 3 } };
  const cells = flankCells(e2, h1, {
    units: [h1, e1, e2], enemyTargets: new Map([['e1', 'h1']]), grid, isCellOccupied: () => false
  });
  assert.ok(cells.length > 0);
  for (const c of cells) {
    assert.ok(c.centre.x < 0.5, 'клетка с противоположной от союзника стороны');
    assert.ok(Math.hypot(c.centre.x - h1.x, c.centre.z - h1.z) <= 3 + 1e-9, 'в дальности оружия');
  }
  for (let k = 1; k < cells.length; k += 1) assert.ok(cells[k - 1].gap <= cells[k].gap);
});

test('rushCells: соседи цели, сперва по стороне, диагональ после', () => {
  const grid = makeGrid(5, 5);
  const target = { x: 2.5, z: 2.5 };
  const unit = { id: 'e1', x: 0.5, z: 0.5 };
  const cells = rushCells(unit, target, { grid, isCellOccupied: () => false });
  assert.equal(cells.length, 8);
  const firstDiag = cells.findIndex((c) => c.i !== 2 && c.j !== 2);
  const lastOrtho = cells.map((c) => c.i === 2 || c.j === 2).lastIndexOf(true);
  assert.ok(firstDiag > lastOrtho, 'все ортогональные раньше диагоналей');
});

test('enemyInContact, enemyReachOf, enemyCellFree: метры и преграды', () => {
  assert.equal(enemyInContact({ x: 0, z: 0 }, { x: 1, z: 0 }, 1), true);
  assert.equal(enemyInContact({ x: 0, z: 0 }, { x: 1.2, z: 0 }, 1), false);
  assert.equal(enemyReachOf({}, 1), 1);
  assert.equal(enemyReachOf({ natural: { range: 2.5 } }, 1), 2.5);
  assert.equal(enemyReachOf({ natural: { range: 0.5 } }, 1), 1);
  const grid = makeGrid(3, 3);
  grid.blocked[1 * 3 + 1] = 1;
  const occupied = (i, j) => i === 0 && j === 1;
  assert.equal(enemyCellFree(grid, { id: 'e1' }, 2, 2, occupied), true);
  assert.equal(enemyCellFree(grid, { id: 'e1' }, 1, 1, occupied), false);
  assert.equal(enemyCellFree(grid, { id: 'e1' }, 0, 1, occupied), false);
  assert.equal(enemyCellFree(grid, { id: 'e1' }, -1, 0, occupied), false);
});

test('enemyReachableSet: индексы клеток на остаток ОД', () => {
  const grid = makeGrid(5, 5);
  const unit = { id: 'e1', x: 2.5, z: 2.5, ap: 1 };
  const set = enemyReachableSet(unit, grid, () => false, 1);
  assert.ok(set.has(2 * 5 + 3), 'сторона на 1 AP');
  assert.equal(set.has(3 * 5 + 3), false, 'диагональ 1.41 не влезает');
});

/* ── цели ─────────────────────────────────────────────────────────────── */

test('nearestLivingHeroOf и nearestLivingEnemyOf: ближайший живой своей стороны', () => {
  const e1 = { id: 'e1', kind: 'enemy', x: 0, z: 0 };
  const h1 = { id: 'h1', kind: 'hero', dead: false, x: 5, z: 0 };
  const h2 = { id: 'h2', kind: 'hero', dead: true, x: 0.1, z: 0 };
  const battle = makeBattle([e1, h1, h2], 'e1');
  assert.equal(nearestLivingHeroOf(battle, e1).id, 'h1');
  assert.equal(nearestLivingEnemyOf(battle, h1).id, 'e1');
});

test('nearestHeroFor: лежащий и мёртвый не цель', () => {
  const e1 = { id: 'e1', kind: 'enemy', x: 0, z: 0 };
  const battle = makeBattle([
    e1,
    { id: 'h1', kind: 'hero', downed: true, x: 0.1, z: 0 },
    { id: 'h2', kind: 'hero', dead: true, x: 0.2, z: 0 },
    { id: 'h3', kind: 'hero', x: 5, z: 0 }
  ], 'e1');
  assert.equal(nearestHeroFor(battle, e1).id, 'h3');
});

test('enemyTargetReachable и nearestReachableHero: дальность и линия видимости', () => {
  const grid = makeGrid(10, 1);
  const battle = makeBattle([], null, grid);
  battle.hasLineOfSight = () => true;
  const unit = { id: 'e1', x: 0.5, z: 0.5, natural: { range: 2 } };
  assert.equal(enemyTargetReachable(battle, unit, { x: 1.2, z: 0.5 }), true);
  assert.equal(enemyTargetReachable(battle, unit, { x: 3, z: 0.5 }), false);
  battle.hasLineOfSight = () => false;
  assert.equal(enemyTargetReachable(battle, unit, { x: 1.2, z: 0.5 }), false);
  battle.hasLineOfSight = () => true;
  battle.units = [
    { id: 'h1', kind: 'hero', x: 5, z: 0.5 },
    { id: 'h2', kind: 'hero', x: 1.2, z: 0.5 }
  ];
  assert.equal(nearestReachableHero(battle, unit).id, 'h2');
});

test('enemyTacticOf и enemyTargetClassOf: тактика и класс из combat.json', () => {
  assert.equal(enemyTacticOf({ kind: 'enemy', type: 'drone' }, combatData), 'flank');
  assert.equal(enemyTacticOf({ kind: 'enemy', type: 'unknown' }, combatData), null);
  assert.equal(enemyTacticOf({ kind: 'hero' }, combatData), null);
  assert.equal(enemyTargetClassOf({ id: 'e1', targetClass: 'mechanical' }, combatData), 'mechanical');
  assert.equal(enemyTargetClassOf({ id: 'e1', type: 'drone' }, combatData), 'mechanical');
  assert.equal(enemyTargetClassOf({ id: 'h1' }, combatData), null);
});

/* ── ближний бой, кости, урон ──────────────────────────────────────────── */

test('battleShotIsMelee: полоса оружия, дальность способности, природное оружие', () => {
  assert.equal(battleShotIsMelee({}, 'blade', null, combatData, 1), true);
  assert.equal(battleShotIsMelee({}, 'rifle', null, combatData, 1), false);
  assert.equal(battleShotIsMelee({ kind: 'hero' }, null, 'dash', combatData, 1), true);
  assert.equal(battleShotIsMelee({ kind: 'hero' }, null, 'aim', combatData, 1), false);
  assert.equal(battleShotIsMelee({ natural: { range: 0.5 } }, null, null, combatData, 1), true);
  assert.equal(battleShotIsMelee({ natural: { range: 5 } }, null, null, combatData, 1), false);
});

test('peaceRoll: кости из строки с бонусом, rng подменяется', () => {
  assert.equal(peaceRoll('1d6', () => 0), 1);
  assert.equal(peaceRoll('2d6+2', () => 0), 4);
  assert.equal(peaceRoll('d8', () => 0.999), 8);
  assert.equal(peaceRoll('не кости'), 0);
});

test('peaceD20: грань 1..20', () => {
  assert.equal(peaceD20(() => 0), 1);
  assert.equal(peaceD20(() => 0.999), 20);
});

test('attackRollOf: крит и провисание главнее суммы', () => {
  assert.deepEqual(attackRollOf({ roll: 20, mod: 0, dc: 999 }), { total: 20, crit: true, fumble: false, hit: true });
  assert.deepEqual(attackRollOf({ roll: 1, mod: 100, dc: 5 }), { total: 101, crit: false, fumble: true, hit: false });
  assert.equal(attackRollOf({ roll: 10, mod: 2, dc: 12 }).hit, true);
  assert.equal(attackRollOf({ roll: 10, mod: 2, dc: 13 }).hit, false);
});

test('damageRollOf: DR, сопротивление, крит и минимум', () => {
  assert.equal(damageRollOf({ rolled: 5, bonus: 2, dr: 1, resist: 0.5 }), 3);
  assert.equal(damageRollOf({ rolled: 5, bonus: 2, dr: 1, resist: 0.5, crit: true, critMultiplier: 2 }), 6);
  assert.equal(damageRollOf({ rolled: 1, bonus: 0, dr: 10, minDamage: 2 }), 2);
});

test('enemyDefOfPeace: запись врага по типу или null', () => {
  assert.equal(enemyDefOfPeace('drone', combatData).hp, 16);
  assert.equal(enemyDefOfPeace('nope', combatData), null);
  assert.equal(enemyDefOfPeace('', combatData), null);
});

/* Представление проверяем на том же Three.js, который загружает карта импортов. */
const hooks = registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'three') return { url: new URL('../vendor/three/three.module.js', import.meta.url).href, shortCircuit: true };
    return next(spec, ctx);
  }
});
const THREE = await import('three');
const { createBattleView } = await import('../src/combat/scene-view.js');
hooks.deregister();

function tacticalScene(data=combatData,callbacks={}) {
  const scene = new THREE.Scene();
  const hero = { id: 'h', kind: 'hero', x: .5, z: .5, facing: 0 };
  const enemy = { id: 'e', kind: 'enemy', x: 2.5, z: .5, facing: Math.PI / 2 };
  const battle = makeBattle([hero, enemy], hero.id, makeGrid(3, 2));
  const h = new THREE.Group(), e = new THREE.Group();
  h.position.set(hero.x, -3.2, hero.z);
  e.position.set(enemy.x, -3.2, enemy.z);
  const state = { battle, deckY: -3.2, rectBox: { x0: 0, z0: 0, x1: 2.8, z1: 2 },
    heroes: { h: { ctl: { root: h } } }, enemies: { e } };
  const view = createBattleView({ scene, config, state, combatData:data,callbacks });
  view.start();
  return { scene, view, state, hero, enemy, h, e, get: kind => scene.getObjectByName('battle:' + kind) };
}

/* Бой с ядром и видом для проверки маршрута модели: сетка 6×5, герой слева,
   враг справа, стена по умолчанию — колонна клеток (2,0..2). */
function routedBattle(options = {}) {
  const walls = options.walls || [{ x: 2.5, z: 1.5, w: 1, d: 3 }];
  const battle = createBattle({
    combat: COMBAT_JSON,
    rect: options.rect || { x: 3, z: 2.5, w: 6, d: 5 },
    walls,
    rng: () => .5,
    party: [{
      id: 'noa', attrs: { body: 2, reflex: 3, tech: 2, perception: 2, charisma: 2, will: 2 },
      hp: 40, maxHp: 40, x: options.heroX ?? .5, z: options.heroZ ?? .5,
      initiative: options.heroInitiative ?? 100, weapons: { handR: 'pulserifle', handL: null }, armor: 'cfvest',
      abilities: ['assault_charge'], items: { medkit: 2 }
    }],
    enemies: [{ id: 'drone1', enemy: 'drone', x: options.enemyX ?? 5.5, z: options.enemyZ ?? 4.5 }]
  });
  const hero = battle.unit('noa'), enemy = battle.unit('drone1');
  const scene = new THREE.Scene();
  const heroNode = new THREE.Group(), enemyNode = new THREE.Group();
  heroNode.position.set(hero.x, 0, hero.z);
  enemyNode.position.set(enemy.x, 0, enemy.z);
  const enemyActor = { setLocomotion() {}, setPlaybackRate() {} };
  enemyNode.userData.enemyActor = enemyActor;
  const ctl = { root: heroNode, setLocomotion() {}, setPlaybackRate() {} };
  const state = {
    battle, deckY: 0, rectBox: { x0: 0, z0: 0, x1: 6, z1: 5 },
    heroes: { noa: { ctl } }, enemies: { drone1: enemyNode },
    enemyPrev: new Map([['drone1', { x: enemy.x, z: enemy.z, moving: false }]]),
    party: [{ id: 'noa', ctl }]
  };
  const view = createBattleView({ scene, config, state, combatData: COMBAT_JSON });
  view.start();
  return { battle, scene, view, state, hero, enemy, heroNode, enemyNode, ctl };
}

test('единая область хода без шва между клетками, граница по комнате, повтор не грузит буфер', () => {
  const { view, get, state } = tacticalScene();
  state.battle.grid.blocked[4]=1; // real adjacent cover for (1,0)
  const move = [{ i: 1, j: 0 }, { i: 2, j: 0 }];
  view.setLayers({ move });
  const layer = get('move');
  assert.equal(get('overlay').position.y, -3.2);
  assert.equal(get('overlay').userData.noPick, true);
  assert.ok(layer.visible && layer.material.forceSinglePass);
  const { position, color } = layer.geometry.attributes;
  let edge = false;
  for (let k = 0; k < layer.geometry.drawRange.count; k++) {
    const x = position.getX(k), z = position.getZ(k);
    assert.ok(x >= 1 && x <= 2.80001 && z >= 0 && z <= 1);
    if (color.getW(k) < .5) continue;
    edge = true;
    assert.ok(x < 1.05 || x > 2.75 || z < .05 || z > .95);
  }
  assert.ok(edge);
  const version = position.version;
  view.setLayers({ move: [...move].reverse(), cover: [move[0],move[1]] });
  assert.equal(position.version, version);
  // Legacy whole-room cover list must no longer produce a shield field.
  assert.ok(!get('cover').visible&&!get('coverActive').visible);
  view.setLayers({ move,coverCue:{cell:move[0],summary:'half',markers:[
    {...move[0],di:0,dj:1,cover:'half'},{...move[1],di:0,dj:1,cover:'full'}]} });
  assert.ok(get('coverActive').visible&&!get('cover').visible);
  assert.equal(get('coverActive').geometry.drawRange.count,6,'one rail, and reject stray cell marker');
  assert.equal(get('coverActive').material.color.getHexString(),'91d6c8');
  const coverGeometry=get('coverActive').geometry,coverVersion=coverGeometry.attributes.position.version;
  view.setLayers({move,coverCue:{cell:move[0],summary:'half',markers:[{...move[0],di:0,dj:1,cover:'half'}]}});
  assert.equal(coverGeometry.attributes.position.version,coverVersion,'same focused cue does not reupload');
  view.setLayers({ move,coverCue:{cell:move[0],summary:'full',markers:[{...move[0],di:0,dj:1,cover:'full'}]} });
  assert.equal(get('coverActive').geometry.drawRange.count,12,'full cover has two rails');
  view.setLayers({ move,coverCue:{cell:move[0],summary:'exposed',markers:[{...move[0],di:0,dj:1,cover:'none'}]} });
  assert.ok(!get('coverActive').visible&&get('cover').visible);
  assert.equal(get('cover').material.color.getHexString(),'ff9980');
  assert.equal(get('cover').geometry.drawRange.count,12,'exposed direction uses two separated dashes');
  view.setLayers({charge:move,coverCue:{cell:move[0],summary:'half',markers:[{...move[0],di:0,dj:1,cover:'half'}]}});
  assert.ok(get('charge').visible && !layer.visible && !get('cover').visible&&!get('coverActive').visible);
  view.stop();
});

test('поля и туман используют одни границы палубы и маску обзора, без повторной выгрузки', () => {
  const { view, get, state, scene } = tacticalScene();
  const acid = { i: 2, j: 0, type: 'acid' }, fire = { i: 1, j: 0, type: 'fire' };
  const steam = { i: 0, j: 0, type: 'steam' }, smoke = { i: 2, j: 1 };
  let fog = { visible: Uint8Array.of(1,0,1,1,0,0), hidden: [fire,{i:1,j:1},smoke] };
  state.battle.visibilityCells = () => fog;
  state.battle.hazardCells = () => [acid,fire,steam];
  state.battle.smokeCells = () => [smoke];
  state.battle.ventCells = () => [fire];
  view.updateFields();
  assert.equal(get('fx:fire'),undefined);
  assert.equal(get('fx:smoke'),undefined);
  for (const kind of ['fire','smoke','vent']) assert.equal(get(kind).visible,false);
  const veil = get('fog'), pool = get('fx:acid');
  assert.ok(veil.material.depthTest && veil.material.forceSinglePass);
  assert.equal(veil.geometry.drawRange.count,18);
  const {position,color} = veil.geometry.attributes;
  // Left/right, then left, then top. No wrap to the next row on the right.
  assert.deepEqual([0,6,12].map(k=>color.getZ(k)),[5,1,2]);
  assert.deepEqual([0,6,12].map(k=>color.getW(k)),[2,5,0]);
  const matrix = new THREE.Matrix4(), box = new THREE.Box3();
  pool.getMatrixAt(0,matrix);
  const plane = pool.geometry.attributes.position;
  for (let k=0;k<plane.count;k++) box.expandByPoint(new THREE.Vector3().fromBufferAttribute(plane,k).applyMatrix4(matrix));
  assert.ok(box.min.y>0 && box.max.y-box.min.y<1e-6);
  assert.ok(Math.abs(box.min.x-2)<1e-6 && Math.abs(box.max.x-2.8)<1e-6);
  assert.equal(box.min.z,0);
  assert.equal(box.max.z,1);
  for(let k=0;k<18;k++){
    const x=position.getX(k),z=position.getZ(k);
    assert.ok(x>=1 && x<=2.80001 && z>=0 && z<=2 && (x<=2 || z>=1));
  }
  const attrs=[position,color,pool.instanceMatrix,get('acid').geometry.attributes.position];
  const versions=attrs.map(a=>a.version);
  fog={...fog,hidden:[...fog.hidden].reverse()};
  view.updateFields();
  assert.equal(veil.geometry.attributes.position,position);
  assert.equal(get('fx:acid'),pool);
  assert.deepEqual(attrs.map(a=>a.version),versions);
  fog={visible:Uint8Array.of(0,1,0,1,1,1),hidden:[steam,acid]};
  view.updateFields();
  for(const kind of ['acid','steam']){
    assert.equal(get(kind).visible,false);
    assert.equal(get('fx:'+kind).count,0);
  }
  for(const kind of ['fire','smoke','vent']) assert.equal(get(kind).visible,true);
  assert.equal(get('fx:fire').count,1);
  assert.equal(get('fx:smoke').count,1);
  fog=null;
  view.updateFields();
  assert.equal(veil.visible,false);
  assert.equal(get('fx:acid'),pool);
  assert.equal(pool.count,1);
  let released=0;
  for(const res of [veil.geometry,veil.material,pool,pool.geometry,pool.material]){
    res.addEventListener('dispose',()=>released++);
  }
  view.stop();
  assert.equal(released,5);
  assert.equal(scene.children.length,0);
});

test('маршрут идёт к цели и меняет цвет по доступности, линия обзора прерывается за преградой', () => {
  const { view, get, hero, enemy, state } = tacticalScene();
  const cells = [{ i: 0, j: 0 }, { i: 1, j: 0 }, { i: 1, j: 1 }];
  view.setLayers({ move: cells.slice(1) });
  view.pathLine(cells);
  const path = get('path');
  const geo = path.geometry;
  const pos = geo.attributes.position;
  assert.equal(path.position.y, state.deckY + config.combat.pathLine.lift);
  assert.equal(path.material.color.getHexString(), config.combat.pathLine.color.slice(1));
  assert.ok(pos.getX(1) > pos.getX(0) && pos.getX(6) > pos.getX(7));
  assert.ok(pos.getZ(19) > pos.getZ(18) && pos.getZ(24) > pos.getZ(25));
  view.setLayers({ move: [cells[1]] });
  view.pathLine(cells);
  assert.equal(path.geometry, geo);
  assert.equal(path.material.color.getHexString(), config.combat.pathLine.exhaustedColor.slice(1));
  const count=geo.drawRange.count;
  view.pathLine([cells[0],{i:2,j:0}]);
  assert.equal(geo.drawRange.count,count,'a straight smoothed two-cell leg still has two arrows');
  view.aimLine(hero, enemy, false);
  const aim = get('aim');
  assert.ok(!path.visible && aim.visible && aim.geometry.drawRange.count > 2);
  const buffer = aim.geometry.attributes.position;
  view.aimLine(hero, enemy, true);
  assert.equal(aim.geometry.attributes.position, buffer);
  assert.equal(aim.geometry.drawRange.count, 2);
  view.hideTargeting();
  assert.ok(!path.visible && !aim.visible);
  view.stop();
});

test('поза покоя учитывает направление ядра, шеврон следует за движущейся моделью', () => {
  const { view, get, h, e, hero, enemy } = tacticalScene();
  view.updateNodes(1);
  assert.equal(h.rotation.y, 0);
  assert.ok(Math.abs(e.rotation.y - enemy.facing) < .001);
  hero.z = 1.5;
  view.updateNodes(.01);
  assert.equal(get('turn').position.z, h.position.z);
  assert.ok(h.position.z < hero.z);
  view.stop();
});

test('COM-RUSH: обычный ход ведёт модель героя по обходному маршруту, не сквозь стену', () => {
  const { battle, view, hero, heroNode } = routedBattle();
  hero.ap = 20;
  const moved = battle.moveTo('noa', 4.5, 0.5);
  assert.equal(moved.ok, true, String(moved.error));
  assert.ok(moved.path.length >= 2, 'A* должен дать обходной маршрут вокруг стены');
  const grid = battle.grid;
  assert.equal(grid.blocked[0 * grid.w + 2], 1, 'стена не попала в клетку (2,0)');
  let frames = 0, throughWall = false;
  while (Math.hypot(heroNode.position.x - hero.x, heroNode.position.z - hero.z) > 1e-6 && frames < 2000) {
    view.updateNodes(1 / 60);
    frames += 1;
    const cell = cellAtPoint(grid, heroNode.position.x, heroNode.position.z);
    if (!cell || grid.blocked[cell.j * grid.w + cell.i]) throughWall = true;
  }
  assert.ok(frames > 0 && frames < 2000, 'модель героя не доехала до клетки');
  assert.equal(throughWall, false, 'анимация прошла сквозь стену');
  assert.ok(Math.hypot(heroNode.position.x - 4.5, heroNode.position.z - 0.5) <= 1e-6);
  assert.equal(hero.movePath, null, 'маршрут не снят после приезда');
  view.stop();
});

test('COM-RUSH: враг идёт по маршруту в обход стены, а не срезает по прямой', () => {
  const { battle, view, enemy, enemyNode } = routedBattle({ heroZ: 4.5, enemyX: 5.5, enemyZ: 0.5, heroInitiative: -100 });
  enemy.ap = 20;
  const moved = battle.moveTo('drone1', 0.5, 0.5);
  assert.equal(moved.ok, true, String(moved.error));
  assert.ok(moved.path.length >= 2, 'A* должен дать обходной маршрут вокруг стены');
  const grid = battle.grid;
  let frames = 0, throughWall = false;
  while (Math.hypot(enemyNode.position.x - enemy.x, enemyNode.position.z - enemy.z) > 1e-6 && frames < 2000) {
    view.updateNodes(1 / 60);
    frames += 1;
    const cell = cellAtPoint(grid, enemyNode.position.x, enemyNode.position.z);
    if (!cell || grid.blocked[cell.j * grid.w + cell.i]) throughWall = true;
  }
  assert.ok(frames > 0 && frames < 2000, 'модель врага не доехала до клетки');
  assert.equal(throughWall, false, 'враг проанимирован сквозь стену');
  assert.ok(Math.hypot(enemyNode.position.x - 0.5, enemyNode.position.z - 0.5) <= 1e-6);
  assert.equal(enemy.movePath, null, 'маршрут врага не снят после приезда');
  view.stop();
});

test('COM-RUSH: если маршрута нет, ход отклонён и модель остаётся на месте', () => {
  const { battle, view, hero, heroNode } = routedBattle({ walls: [{ x: 2.5, z: 2.5, w: 1, d: 5 }] });
  hero.ap = 20;
  const moved = battle.moveTo('noa', 4.5, 0.5);
  assert.equal(moved.ok, false);
  assert.equal(moved.error, 'no-path');
  assert.equal(hero.x, 0.5);
  assert.equal(hero.z, 0.5);
  assert.ok(!hero.movePath || hero.movePath.length === 0);
  view.updateNodes(1 / 60);
  assert.ok(Math.hypot(heroNode.position.x - 0.5, heroNode.position.z - 0.5) <= 1e-6);
  view.stop();
});

test('COM-RUSH: рывок обрывается о стену и ведёт модель по клеткам до препятствия', () => {
  const { battle, view, hero, heroNode } = routedBattle({ walls: [{ x: 3.5, z: 0.5, w: 1, d: 1 }] });
  hero.ap = 20;
  const behind = battle.useAbility('noa', 'assault_charge', 'noa', { destination: { x: 4.5, z: 0.5 } });
  assert.equal(behind.ok, false);
  assert.equal(behind.error, 'bad-target');
  assert.equal(hero.x, 0.5);
  assert.equal(hero.ap, 20);
  assert.ok(!hero.movePath || hero.movePath.length === 0);

  const used = battle.useAbility('noa', 'assault_charge', 'noa', { destination: { x: 2.5, z: 0.5 } });
  assert.equal(used.ok, true, String(used.error));
  assert.equal(hero.x, 2.5);
  assert.equal(hero.z, 0.5);
  assert.ok(Array.isArray(hero.movePath) && hero.movePath.length >= 1);
  assert.ok(Math.hypot(hero.movePath.at(-1).x - 2.5, hero.movePath.at(-1).z - 0.5) <= 1e-9);
  const grid = battle.grid;
  let frames = 0, throughWall = false;
  while (Math.hypot(heroNode.position.x - hero.x, heroNode.position.z - hero.z) > 1e-6 && frames < 2000) {
    view.updateNodes(1 / 60);
    frames += 1;
    const cell = cellAtPoint(grid, heroNode.position.x, heroNode.position.z);
    if (!cell || grid.blocked[cell.j * grid.w + cell.i]) throughWall = true;
  }
  assert.ok(frames > 0 && frames < 2000, 'модель после рывка не доехала');
  assert.equal(throughWall, false, 'рывок проанимирован сквозь стену');
  assert.ok(Math.hypot(heroNode.position.x - 2.5, heroNode.position.z - 0.5) <= 1e-6);
  assert.equal(hero.movePath, null, 'маршрут рывка не снят после приезда');
  view.stop();
});

test('ASTRA-02: темп хода ИИ управляет только противниками и не обрывает падение или кинокамеру', () => {
  const { view, state, hero, enemy, h, e } = tacticalScene();
  state.enemyRate = config.combat.enemyFastRate;
  assert.equal(state.enemyRate, 2);
  let rate;
  e.userData.enemyActor = { setPlaybackRate(value) { rate = value; } };
  state.heroes.h.ctl.setPlaybackRate = () => assert.fail('темп героя не меняется');
  state.enemyPrev = new Map();
  view.syncNodes();
  assert.equal(rate, 1);
  const start = e.position.clone(), heroStart = h.position.clone();
  hero.z += 1;
  enemy.z += 1;
  view.updateNodes(.02);
  const normal = e.position.clone(), heroNormal = h.position.clone();
  e.position.copy(start); h.position.copy(heroStart);
  state.battle.current = () => enemy;
  view.syncNodes();
  assert.equal(rate, 2);
  view.updateNodes(.01);
  assert.ok(e.position.distanceTo(normal) < 1e-6);
  assert.ok(h.position.z < heroNormal.z);
  assert.equal(enemy.z, 1.5);
  state.cinematic = true;
  view.syncEnemyRate();
  assert.equal(rate, 1);
  state.cinematic = false;
  view.syncEnemyRate();
  assert.equal(rate, 2);
  // Skip mode applies only to hostiles, never to a neutral's visible own turn.
  state.enemyRate=0;
  assert.equal(view.enemyRate(),100);view.syncEnemyRate();assert.equal(rate,0);
  state.battle.current=()=>({id:'neutral',kind:'civilian',side:'neutral'});
  assert.equal(view.enemyRate(),1);view.syncEnemyRate();assert.equal(rate,1);
  state.enemyRate=2;state.battle.current=()=>enemy;view.syncEnemyRate();assert.equal(rate,2);
  enemy.dead = true;
  state.battle.current = () => hero;
  view.syncNodes();
  assert.equal(rate, 2);
  view.restoreEnemyNode(e);
  assert.equal(rate, 1);
  view.stop();
});

test('ASTRA-02: оружие из результата реакции, обмен резерва, точка выстрела и запасной источник', () => {
  const { view, state, hero, enemy, e, get } = tacticalScene();
  hero.side = 'party'; enemy.side = 'enemy';
  const binds = [], other = [];
  const ctl = state.heroes.h.ctl;
  ctl.setEquipment = (...args) => binds.push(args);
  e.userData.enemyActor = { setEquipment: (...args) => other.push(args) };
  hero.weapons = { handR: 'blade', handL: 'rifle' };
  enemy.weapons = { handR: 'rifle' };
  view.syncNodes();
  view.syncWeapon(hero, 'rifle');
  view.syncNodes();
  assert.deepEqual(binds, [['blade', 'rifle', 'handR'], ['blade', 'rifle', 'handL']]);
  hero.weapons = { handR: 'rifle', handL: 'blade' };
  hero.weaponMode = 'reserve';
  view.syncNodes();
  assert.deepEqual(binds.at(-1), ['rifle','blade','handR']);
  assert.deepEqual(other, [['rifle', null, 'handR']]);
  const origin = new THREE.Vector3(.7,-1.9,.6);
  ctl.muzzleWorld = () => origin;
  view.shotFx(hero.id, enemy.id, 'rifle');
  const flash = () => get('fx').children.filter(n => n.isSprite).at(-1);
  assert.ok(flash().position.equals(origin));
  ctl.muzzleWorld = () => ({ x: NaN, y: 0, z: 0 });
  view.shotFx(hero.id, enemy.id, 'rifle');
  assert.equal(flash().position.y, state.deckY + config.combat.aimHeightM);
  assert.equal(flash().position.x, hero.x);
  view.stop();
});

test('COM-FX-WHITE-01: вспышка ARES, искры и крит имеют прозрачный край и яркий центр', t=>{
  const {view,get,hero,enemy,e}=tacticalScene();
  t.after(()=>view.stop());
  hero.side='party';enemy.side='enemy';
  const muzzle=new THREE.Vector3(2.188,-1.86,.5);
  e.userData.enemyActor={muzzleWorld:()=>muzzle};
  const fire=hit=>view.shotFx(enemy.id,hero.id,'rifle',null,{ok:true,hit});
  fire(true);
  const group=get('fx');
  const flash=group.children.find(n=>n.isSprite);
  const tracer=group.children.find(n=>n.type==='Line');
  const sparks=group.children.find(n=>n.isPoints);
  assert.ok(flash.position.equals(muzzle) && flash.visible);
  assert.equal(flash.scale.x,config.combat.fx.flashSizeM);
  assert.ok(new THREE.Vector3().fromBufferAttribute(tracer.geometry.attributes.position,0).distanceTo(muzzle)<1e-5);
  const map=flash.material.map;
  assert.ok(map?.isDataTexture,'У вспышки нет RGBA-маски, виден весь квадрат Sprite');
  const {data,width,height}=map.image;
  const alpha=(x,y)=>data[4*(y*width+x)+3];
  assert.equal(width,height);
  assert.equal(map.magFilter,THREE.LinearFilter);
  for(let i=0;i<width;i++){
    assert.equal(alpha(i,0)+alpha(0,i)+alpha(width-1,i)+alpha(i,height-1),0);
  }
  const mid=width/2;
  assert.ok(alpha(mid,mid)>245);
  assert.ok(alpha(mid/2,mid)>0 && alpha(mid/2,mid)<alpha(mid,mid));
  assert.equal(alpha(mid/4,mid/4),0);
  const check=node=>{
    assert.equal(node.material.map,map);
    assert.ok(node.material.transparent && node.material.opacity>0 && !node.material.depthWrite);
  };
  check(flash);check(sparks);
  let disposed=0;
  map.addEventListener('dispose',()=>disposed++);
  view.updateFx(1);
  fire(false);
  assert.ok(group.children.includes(flash) && group.children.includes(tracer));
  assert.ok(!group.children.some(n=>n.isPoints));
  view.updateFx(1);
  const shot=view.startCritFx(enemy.id,hero.id,'rifle');
  view.updateCritFx('enter',0);
  const muzzleFlash=group.children.find(n=>n.isSprite && n.visible);
  check(muzzleFlash);
  view.updateCritFx('flight',.5);
  const projectile=get('crit-projectile');
  check(projectile);
  assert.ok(projectile.visible && projectile.position.distanceTo(shot.from.clone().lerp(shot.to,.5))<1e-5);
  view.updateCritFx('impact',.25);
  assert.ok(!projectile.visible && get('crit-sparks').visible);
  check(get('crit-sparks'));
  assert.equal(muzzleFlash.visible,false);
  const impact=group.children.find(n=>n.isSprite && n.visible);
  check(impact);
  assert.ok(impact.position.equals(shot.to));
  view.endCritFx();
  assert.equal(disposed,0);
  fire(true);
  check(group.children.find(n=>n.isSprite));
  view.stop();view.stop();
  assert.equal(disposed,1);
});

test('ASTRA-05V: попадание, перенаправление, промах и укрытие используют результат одного броска',()=>{
  const {view,get,hero,enemy,state,scene}=tacticalScene();
  hero.side='party';enemy.side='enemy';
  const fire=result=>view.shotFx('h','e','rifle',null,result);
  fire({ok:false});fire({ok:true,ability:'debuff'});
  assert.equal(get('fx'),undefined);
  const miss={ok:true,hit:false,cover:'half',flanked:false};
  fire(miss);fire(miss);view.updateFx(.01);
  const group=get('fx'),signals=get('outcomes');
  const sparks=()=>group.children.find(n=>n.isPoints);
  const tracer=()=>group.children.find(n=>n.type==='Line');
  assert.equal(signals.count,1);
  assert.equal(signals.geometry.attributes.cue.getX(0),1);
  assert.equal(group.children.filter(n=>n.isSprite).length,1);
  assert.equal(sparks(),undefined);
  const line=tracer();
  assert.ok(line.geometry.attributes.position.getX(1)<enemy.x);
  view.updateFx(1);
  fire({...miss,flanked:true});view.updateFx(.02);
  assert.equal(signals.geometry.attributes.cue.getX(0),0);
  assert.equal(tracer(),line);
  assert.notEqual(line.geometry.attributes.position.getZ(1),enemy.z);
  view.updateFx(1);
  const victim={...enemy,id:'bodyguard',x:1.5,z:1.5};
  const absorbed={ok:true,hit:true,damage:0};
  fire(absorbed);fire(absorbed);view.updateFx(.01);
  assert.equal(signals.count,1);
  assert.equal(signals.geometry.attributes.cue.getX(0),8);
  assert.equal(sparks(),undefined);
  view.updateFx(1);
  assert.equal(signals.count,0);
  const find=state.battle.unit;
  state.battle.unit=id=>id===victim.id?victim:find(id);
  const hit={ok:true,hit:true,damageTargetId:victim.id};
  fire(hit);fire(hit);
  const particles=sparks();
  assert.equal(group.children.filter(n=>n.isPoints).length,1);
  assert.equal(particles.position.x,victim.x);
  assert.equal(line.geometry.attributes.position.getZ(1),victim.z);
  view.updateFx(1);fire({...hit,damageTargetId:'e'});
  assert.equal(sparks(),particles);
  assert.equal(particles.position.x,enemy.x);
  assert.ok(particles.geometry.attributes.position.array.every(x=>x===0));
  let disposed=0;
  for(const r of [line.geometry,particles.geometry,signals,signals.material,signals.geometry])
    r.addEventListener('dispose',()=>disposed++);
  view.updateFx(1);view.stop();view.stop();
  assert.equal(disposed,5);
  assert.equal(scene.children.length,0);
});

test('ASTRA-05V: статусы, комбо, падение и восстановление не повторяются при синхронизации',()=>{
  const {view,get,enemy,state}=tacticalScene(COMBAT_JSON);
  const sync=()=>{view.syncNodes();view.updateFields();view.updateFx(.01);};
  const modes=()=>{
    const m=get('outcomes');
    return Array.from({length:m?.count||0},(_,i)=>m.geometry.attributes.cue.getX(i));
  };
  const set=(...ids)=>{enemy.statuses=ids.map(id=>({id,turns:2}));sync();};
  set('marked');sync();
  assert.deepEqual(modes(),[2]);
  view.updateFx(1);enemy.statuses[0].turns--;sync();
  assert.deepEqual(modes(),[]);
  set('marked','exposed','analyzed');
  assert.deepEqual(modes(),[4]);
  view.updateFx(1);set();
  assert.deepEqual(modes(),[3]);
  view.updateFx(1);set('toxin','pinned');
  assert.deepEqual(modes(),[6,7]);
  const grenade={ok:true};
  for(let i=0;i<2;i++)view.grenadeFx('grenade_paralytic',enemy,1,grenade);
  assert.equal(get('overlay').children.filter(n=>n.name.startsWith('battle:burst')).length,1);
  view.updateFx(1);
  state.critDisplaySnapshot={e:{dead:false}};enemy.downed=true;sync();
  assert.deepEqual(modes(),[]);
  state.critDisplaySnapshot=null;sync();enemy.dead=true;sync();
  assert.deepEqual(modes(),[5]);
  view.updateFx(1);
  enemy.dead=enemy.downed=false;sync();
  for(let i=0;i<30;i++)set(...(i%2?[]:['pinned']));
  assert.equal(get('outcomes').count,config.combat.fx.cueLimit);
  view.stop();view.start();sync();
  assert.equal(get('outcomes'),undefined);
  view.stop();
});

test('ASTRA-05V: туман убирает следы, сектор, модель и сигнал смерти, раскрытие не воспроизводит скрытый ход',()=>{
  const {view,get,state,hero,enemy,e}=tacticalScene();
  hero.side='party';enemy.side='enemy';
  const sector={id:'e',points:[enemy,hero,{x:.5,z:1.5}]};
  view.setWatch([sector]);
  const watch=get('watchSector:e'),buffer=watch.geometry.attributes.position;
  view.setWatch([sector]);assert.equal(watch.geometry.attributes.position,buffer);
  view.aimLine(hero,enemy,true);
  view.shotFx('h','e','rifle',null,{ok:true,hit:true});
  enemy.statuses=[{id:'pinned',turns:1}];view.syncNodes();view.updateFx(.02);
  assert.equal(get('outcomes').count,1);
  const cell={i:2,j:0};
  const fog={visible:Uint8Array.of(1,1,0,1,1,1),hidden:[cell]};
  state.battle.visibilityCells=()=>fog;
  state.battle.hazardCells=()=>[{...cell,type:'electric',turns:1}];
  state.dying=new Map([['e',{node:e}]]);
  enemy.dead=true;view.syncNodes();view.updateFields();view.updateFx(.04);
  assert.ok(!watch.visible&&!e.visible&&!get('aim').visible);
  assert.equal(get('fx').children.length,2);
  assert.equal(get('outcomes').count,0);
  assert.equal(get('electric').visible,false);
  assert.equal(get('fog').material.uniforms.clock.value,.06);
  enemy.dead=false;enemy.observed=false;state.battle.visibilityCells=()=>null;
  view.syncNodes();view.updateFields();
  assert.equal(e.visible,false);
  assert.ok(get('electric').visible && get('fx:electric').count===1);
  assert.equal(get('fx:steam'),undefined);
  view.grenadeFx('grenade_paralytic',enemy,1,{ok:true});
  assert.equal(get('burst:grenade_paralytic'),undefined);
  enemy.statuses=[{id:'toxin',turns:2}];view.syncNodes();
  enemy.observed=true;view.syncNodes();view.updateFx(.1);
  assert.ok(e.visible);assert.equal(get('outcomes').count,0);
  view.stop();
});

test('ASTRA-05V: ядро → вид, восстановление боя заменяет поля и не создаёт ложные события',()=>{
  const battle=createBattle({combat:COMBAT_JSON,rect:{x:0,z:0,w:8,d:6},rng:()=>.5,
    party:[{id:'noa',attrs:{body:2,reflex:2,tech:2,will:2},hp:20,maxHp:20,x:.5,z:.5,
      initiative:100,weapons:{handR:'pulserifle'}}],enemies:[{id:'near',enemy:'guard',x:3.5,z:.5}],
    hazards:[{x:1.5,z:.5,type:'acid',turns:1},{x:2.5,z:1.5,type:'electric',turns:2}],
    smoke:[{x:1.5,z:2.5,turns:1}]});
  const scene=new THREE.Scene(),state={battle,graphicsProfile:'max'};
  const view=createBattleView({scene,config,state,combatData:COMBAT_JSON});
  const get=k=>scene.getObjectByName('battle:'+k);
  view.start();
  for(const k of ['acid','electric','smoke'])assert.equal(get('fx:'+k).count,1);
  const save=battle.snapshot();
  const result=battle.attack('noa','near');
  assert.ok(result.ok,result.error);
  view.shotFx('noa','near',result.weapon,null,result);
  view.updateFx(.01);
  assert.equal(get('fx').children.some(n=>n.isPoints),result.hit);
  state.graphicsProfile='potato';view.updateFx(.01);
  assert.equal(get('fx:smoke').material.uniforms.samples.value,3);
  save.units.find(u=>u.id==='near').statuses=[{id:'toxin',turns:1}];
  save.hazards=[];save.smoke=[];
  assert.ok(battle.restore(save));
  view.syncNodes();view.updateFields();view.updateFx(.01);
  assert.equal(get('fx').children.length,2);
  assert.ok(!get('outcomes')?.count);
  for(const k of ['acid','electric','smoke'])assert.ok(!get(k).visible&&!get('fx:'+k).count);
  view.stop();assert.equal(scene.children.length,0);
});

test('при росте подсветки и на выходе из боя буферы и материалы освобождаются однократно', () => {
  const { view, get, scene, hero, enemy, state } = tacticalScene();
  const one = { i: 0, j: 0 }, two = { i: 2, j: 0 };
  view.setLayers({ move: [one] });
  const old = get('move').geometry;
  let releases = 0;
  for (const res of [old, get('move').material]) res.addEventListener('dispose', () => releases++);
  view.setLayers({ move: [one, two] });
  assert.equal(releases, 1);
  view.pathLine([one, two]);
  view.aimLine(hero, enemy, true);
  for (const res of [get('move').geometry, get('path').geometry, get('path').material, get('aim').geometry]) {
    res.addEventListener('dispose', () => releases++);
  }
  view.stop();
  state.battle = null;
  view.pathLine([one, two]);
  view.aimLine(hero, enemy, true);
  view.stop();
  assert.equal(releases, 6);
  assert.equal(scene.children.length, 0);
});

/* ── ИИ: чистые решения (src/combat/ai.js) ─────────────────────────────── */
test('ai: профиль из данных, неизвестный id даёт умолчания', () => {
  const normal = profileOf(COMBAT_JSON, 'normal');
  assert.equal(normal.id, 'normal');
  assert.equal(normal.aggression, COMBAT_JSON.ai.profiles.normal.aggression);
  const hard = profileOf(COMBAT_JSON, 'hard');
  assert.ok(hard.caution > normal.caution);
  const unknown = profileOf(COMBAT_JSON, 'nope');
  assert.equal(unknown.id, 'nope');
  assert.equal(unknown.focus, DEFAULT_PROFILE.focus);
  assert.equal(profileOf(COMBAT_JSON).id, COMBAT_JSON.ai.defaultProfile);
});

test('ai: hpPct и живые противники', () => {
  assert.equal(hpPct({ hp: 5, maxHp: 10 }), 50);
  assert.equal(hpPct({ hp: 5, maxHp: 0 }), 100);
  const battle = {
    units: [
      { id: 'h1', side: 'party' },
      { id: 'e1', side: 'enemy' },
      { id: 'e2', side: 'enemy', dead: true },
      { id: 'e3', side: 'enemy', downed: true }
    ]
  };
  assert.deepEqual(livingFoes(battle, battle.units[0]).map(u => u.id), ['e1']);
});

test('ai: цель выбирается по ожидаемому урону и уязвимости', () => {
  const battle = {
    units: [
      { id: 'h1', side: 'party', hp: 10, maxHp: 10, x: 0, z: 0 },
      { id: 'e1', side: 'enemy', hp: 2, maxHp: 10, x: 2, z: 0 },
      { id: 'e2', side: 'enemy', hp: 10, maxHp: 10, x: 2.2, z: 0 }
    ],
    forecast: (a, b) => ({ ok: true, hitChance: 50, damageAvg: b === 'e1' ? 6 : 2 })
  };
  assert.equal(chooseTarget(battle, battle.units[0]).id, 'e1');
});

test('ai: клетка выбирается по укрытию и дистанции', () => {
  const grid = makeGrid(5, 1);
  grid.blocked[2] = 1;   /* стена в (2,0) */
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 10 };
  const target = { id: 'e1', side: 'enemy', x: 4.5, z: 0.5, hp: 10, maxHp: 10 };
  const battle = { grid, units: [unit, target], isCellOccupied: () => false };
  const cell = chooseCell(battle, unit, target, { ...DEFAULT_PROFILE, idealRange: 3 }, { apPerMeter: 1 });
  assert.ok(cell, 'клетка не выбрана');
  assert.equal(coverAtCellFor(grid, cell, target), 'full');
});

test('ai: приказ атаковать, идти или ждать', () => {
  const grid = makeGrid(10, 1);
  const unit = {
    id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    dead: false, downed: false
  };
  const near = { id: 'e1', side: 'enemy', x: 1.5, z: 0.5, hp: 10, maxHp: 10 };
  const base = {
    grid,
    units: [unit, near],
    unit: (id) => [unit, near].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    forecast: () => ({ ok: true, canAttack: true, hitChance: 50, damageAvg: 5 })
  };
  assert.deepEqual(planAction(base, 'h1', { apPerMeter: 1 }), { kind: 'attack', targetId: 'e1' });

  const far = { ...near, x: 9.5 };
  const farBattle = {
    ...base,
    units: [unit, far],
    unit: (id) => [unit, far].find(u => u.id === id) || null,
    forecast: () => ({ ok: true, canAttack: false, hitChance: 0, damageAvg: 0 })
  };
  const move = planAction(farBattle, 'h1', { apPerMeter: 1 });
  assert.equal(move.kind, 'move');
  assert.equal(move.targetId, 'e1');

  const empty = { ...base, units: [unit], unit: (id) => (id === 'h1' ? unit : null) };
  assert.deepEqual(planAction(empty, 'h1'), { kind: 'wait' });
});

test('ai: статусы и способность действовать', () => {
  assert.equal(hasStatus({ statuses: [{ id: 'stunned', turns: 1 }] }, 'stunned'), true);
  assert.equal(hasStatus({ statuses: [{ id: 'stunned', turns: 0 }] }, 'stunned'), false);
  assert.equal(hasStatus({ statuses: [] }, 'stunned'), false);
  assert.equal(canAct({ dead: false, downed: false, statuses: [] }), true);
  assert.equal(canAct({ dead: false, downed: false, statuses: [{ id: 'stunned', turns: 1 }] }), false);
  assert.equal(canAct({ dead: true }), false);
  assert.equal(canAct({ downed: true }), false);
});

test('ai: оглушённая цель уязвимее', () => {
  const target = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0, statuses: [] };
  const battle = {
    units: [{ id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10 }, target],
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  const plain = targetScore(battle, battle.units[0], target);
  const stunned = targetScore(battle, battle.units[0], { ...target, statuses: [{ id: 'stunned', turns: 1 }] });
  assert.ok(stunned > plain, `${stunned} vs ${plain}`);
});

test('ai: overwatch повышает риск клетки, полное укрытие снижает', () => {
  const grid = makeGrid(6, 1);
  grid.blocked[3] = 1;   /* стена в (3,0) */
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5 };
  const watcher = { id: 'e1', side: 'enemy', x: 5.5, z: 0.5, statuses: [{ id: 'overwatch', turns: 1 }] };
  const battle = { grid, units: [unit, watcher], hasLineOfSight: () => true };
  const covered = overwatchRisk(battle, unit, { i: 2, j: 0 });
  const exposed = overwatchRisk(battle, unit, { i: 4, j: 0 });
  assert.ok(exposed > covered, `${exposed} vs ${covered}`);
  watcher.statuses = [];
  assert.equal(overwatchRisk(battle, unit, { i: 4, j: 0 }), 0);
});

test('ai: клетка без линии видимости хуже', () => {
  const grid = makeGrid(5, 1);
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10 };
  const target = { id: 'e1', side: 'enemy', x: 4.5, z: 0.5 };
  const battle = {
    grid,
    units: [unit, target],
    hasLineOfSight: (x1) => x1 < 2
  };
  const near = positionScore(battle, unit, { i: 1, j: 0 }, target);
  const far = positionScore(battle, unit, { i: 3, j: 0 }, target);
  assert.ok(near > far, `${near} vs ${far}`);
});

test('ai: оглушённый юнит не получает приказ', () => {
  const unit = {
    id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    dead: false, downed: false, statuses: [{ id: 'stunned', turns: 1 }]
  };
  const battle = {
    units: [unit],
    unit: (id) => (id === 'h1' ? unit : null),
    grid: makeGrid(3, 3),
    isCellOccupied: () => false
  };
  assert.equal(planAction(battle, 'h1'), null);
});

test('ai: групповой фокус поднимает цель в приоритете', () => {
  const a = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const b = { id: 'e2', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const battle = {
    units: [{ id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10 }, a, b],
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  const hero = battle.units[0];
  assert.equal(chooseTarget(battle, hero).id, 'e1', 'без фокуса первый по порядку');
  assert.equal(chooseTarget(battle, hero, DEFAULT_PROFILE, { focusIds: ['e2'] }).id, 'e2');
});

test('ai: поддержка ищет самого раненого союзника, отступление — по HP', () => {
  const unit = { id: 'u1', side: 'party', hp: 10, maxHp: 10 };
  const battle = {
    units: [
      unit,
      { id: 'a1', side: 'party', hp: 8, maxHp: 10 },
      { id: 'a2', side: 'party', hp: 2, maxHp: 10 },
      { id: 'a3', side: 'party', hp: 1, maxHp: 10, dead: true },
      { id: 'e1', side: 'enemy', hp: 1, maxHp: 10 }
    ]
  };
  assert.equal(supportTarget(battle, unit).id, 'a2');
  assert.equal(shouldRetreat({ hp: 2, maxHp: 10 }, DEFAULT_PROFILE), true);
  assert.equal(shouldRetreat({ hp: 8, maxHp: 10 }, DEFAULT_PROFILE), false);
});

test('ai: низкое HP отводит в укрытие', () => {
  const grid = makeGrid(5, 1);
  grid.blocked[2] = 1;
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 2, maxHp: 10, ap: 10, statuses: [] };
  const target = { id: 'e1', side: 'enemy', x: 4.5, z: 0.5, hp: 10, maxHp: 10 };
  const battle = {
    grid,
    units: [unit, target],
    unit: (id) => [unit, target].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    hasLineOfSight: () => true,
    forecast: () => ({ ok: true, canAttack: true, hitChance: 50, damageAvg: 5 })
  };
  const action = planAction(battle, 'h1', { apPerMeter: 1 });
  assert.equal(action.kind, 'retreat', JSON.stringify(action));
  assert.equal(coverAtCellFor(grid, action.cell, target), 'full');
});

test('ai: способность выбирается под режим тактики', () => {
  const data = {
    abilities: {
      heal: { ap: 1, range: 3, target: 'ally', effect: { heal: 5 } },
      tech: { ap: 1, range: 3, target: 'enemy', effect: { damageType: 'tech' } },
      shot: { ap: 1, range: 3, target: 'enemy', effect: { damage: 2 } }
    },
    enemyAbilities: {}
  };
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0, ap: 6,
    cooldowns: {}, usedOnce: [], movedThisTurn: false, abilities: ['heal', 'tech', 'shot']
  };
  const ally = { id: 'a1', side: 'party', kind: 'hero', x: 1, z: 0, hp: 2, maxHp: 10 };
  const enemy = { id: 'e1', side: 'enemy', kind: 'enemy', x: 2, z: 0, hp: 10, maxHp: 10 };
  const battle = { units: [unit, ally, enemy], grid: makeGrid(4, 4) };
  assert.equal(chooseAbility(battle, unit, enemy, { combatData: data, mode: 'support', supportHpPct: 60 }).id, 'heal');
  assert.equal(chooseAbility(battle, unit, enemy, { combatData: data, mode: 'disable' }).id, 'tech');
  assert.equal(chooseAbility(battle, unit, enemy, { combatData: data }).id, 'tech');
});

test('ai: механическая цель для disable — больше HP, потом ближе', () => {
  const unit = { id: 'h1', side: 'party', x: 0, z: 0 };
  const battle = {
    units: [
      unit,
      { id: 'm1', side: 'enemy', hp: 10, x: 5, z: 0 },
      { id: 'm2', side: 'enemy', hp: 20, x: 9, z: 0 },
      { id: 'o1', side: 'enemy', hp: 99, x: 1, z: 0 }
    ]
  };
  const cls = (u) => (u.id === 'o1' ? 'organic' : 'mechanical');
  assert.equal(mechanicalTarget(battle, unit, cls).id, 'm2');
});

test('ai: planAction отдаёт атаку, шаг или ожидание', () => {
  const grid = makeGrid(8, 1);
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    statuses: [], abilities: [], cooldowns: {}, usedOnce: [], movedThisTurn: false
  };
  const near = { id: 'e1', kind: 'enemy', side: 'enemy', x: 2.5, z: 0.5, hp: 10, maxHp: 10 };
  const battle = {
    grid,
    units: [unit, near],
    unit: (id) => [unit, near].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    hasLineOfSight: () => true
  };
  const data = { abilities: {}, enemyAbilities: {} };
  const plan = planAction(battle, 'h1', { tactic: 'rush', combatData: data, apPerMeter: 1 });
  assert.notEqual(plan.kind, 'wait', JSON.stringify(plan));
  const empty = { ...battle, units: [unit], unit: () => unit };
  assert.equal(planAction(empty, 'h1', { tactic: 'hold', combatData: data }).kind, 'wait');
});

test('ai: провокация тянет к источнику, страх запрещает приближаться', () => {
  const a = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const b = { id: 'e2', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const hero = {
    id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10,
    statuses: [{ id: 'provoked', turns: 1, source: 'e2' }]
  };
  const battle = {
    units: [hero, a, b], grid: makeGrid(10, 10),
    hasLineOfSight: () => true,
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  assert.equal(chooseTarget(battle, hero).id, 'e2');

  const feared = { ...hero, statuses: [{ id: 'feared', turns: 2, source: 'e1' }] };
  const fearBattle = { ...battle, units: [feared, a, b] };
  const near = positionScore(fearBattle, feared, { i: 1, j: 0 }, a);
  const far = positionScore(fearBattle, feared, { i: 5, j: 0 }, a);
  assert.equal(near, -Infinity, 'страх не запретил приближаться');
  assert.ok(Number.isFinite(far));
});

test('ai: голограмма-приманка делает цель привлекательнее', () => {
  const plain = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0, statuses: [] };
  const decoy = { ...plain, id: 'decoy1', kind: 'decoy', hp: 8, maxHp: 8 };
  const hero = { id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10 };
  const battle = {
    units: [hero, plain],
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  assert.ok(targetScore(battle, hero, decoy) > targetScore(battle, hero, plain));
});

test('flankTargetFor: взломанный юнит выбирает бывших союзников', () => {
  const hero = { id: 'h1', side: 'party', kind: 'hero', x: 0, z: 0, hp: 10, maxHp: 10 };
  const hacked = { id: 'd1', side: 'party', kind: 'enemy', x: 1, z: 0, hp: 10, maxHp: 10 };
  const guard = { id: 'g1', side: 'hostiles', kind: 'enemy', x: 5, z: 0, hp: 10, maxHp: 10 };
  assert.equal(flankTargetFor(hacked, [hero, hacked, guard], new Map()).id, 'g1');
});

test('ai: взломанный юнит выбирает бывших союзников', () => {
  const hero = { id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10, statuses: [] };
  const hacked = {
    id: 'd1', side: 'party', kind: 'enemy', x: 1, z: 0, hp: 10, maxHp: 10,
    statuses: [{ id: 'hacked', turns: 2 }]
  };
  const guard = { id: 'g1', side: 'hostiles', kind: 'enemy', x: 5, z: 0, hp: 10, maxHp: 10, statuses: [] };
  const battle = {
    units: [hero, hacked, guard],
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  assert.equal(chooseTarget(battle, hacked).id, 'g1');
});

test('ai: overwatch вне дальности оружия не пугает', () => {
  const grid = makeGrid(12, 3);
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5 };
  const watcher = {
    id: 'e1', side: 'enemy', x: 9.5, z: 0.5,
    statuses: [{ id: 'overwatch', turns: 1, value: 1 }], natural: { range: 1 }
  };
  const battle = { grid, units: [unit, watcher], hasLineOfSight: () => true };
  assert.equal(overwatchRisk(battle, unit, { i: 5, j: 0 }), 0);
});

test('ai: соседство с ближником повышает риск клетки', () => {
  const grid = makeGrid(10, 5);
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10 };
  const beast = { id: 'b1', side: 'enemy', x: 4.5, z: 2.5, natural: { range: 1 } };
  const battle = { grid, units: [unit, beast], hasLineOfSight: () => true };
  assert.ok(meleeRisk(battle, unit, { i: 4, j: 2 }) > 0);
  assert.equal(meleeRisk(battle, unit, { i: 0, j: 0 }), 0);
});

test('ai: surround двигает бойца к цели', () => {
  const grid = makeGrid(14, 8);
  const unit = { id: 's1', side: 'enemy', x: 12.5, z: 3.5, hp: 10, maxHp: 10, ap: 6 };
  const target = { id: 'h1', side: 'party', x: 3.5, z: 3.5, hp: 10, maxHp: 10 };
  const ally = { id: 's2', side: 'enemy', x: 12.5, z: 5.5, hp: 10, maxHp: 10 };
  const battle = { grid, units: [unit, target, ally], isCellOccupied: () => false };
  const cell = tacticMoveCell(battle, unit, target, { tactic: 'surround', apPerMeter: 1 });
  assert.ok(cell, 'клетка не выбрана');
  assert.ok(cell.i < 12, 'окружение не двинулось к цели: ' + JSON.stringify(cell));
});

test('ai: surround обходит лабиринт, а не упирается в стену', () => {
  const grid = makeGrid(12, 5);
  for (let j = 1; j < 5; j += 1) grid.blocked[j * 12 + 6] = 1;  /* проход только сверху */
  const unit = { id: 's1', side: 'enemy', x: 2.5, z: 2.5, hp: 10, maxHp: 10, ap: 6 };
  const target = { id: 'h1', side: 'party', x: 10.5, z: 2.5, hp: 10, maxHp: 10 };
  const battle = { grid, units: [unit, target], isCellOccupied: () => false };
  const cell = tacticMoveCell(battle, unit, target, { tactic: 'surround', apPerMeter: 1 });
  assert.ok(cell, 'клетка не выбрана');
  assert.equal(grid.blocked[cell.j * grid.w + cell.i], 0, 'шаг в стену');
  assert.ok(cell.j <= 1 || cell.i >= 7, 'не пошёл в обход: ' + JSON.stringify(cell));
});

/* Отряд настоящей комнаты loc_arena_2 из arrival.json: каждый живой враг за
   десять раундов должен сократить путь до героя или атаковать его. Раньше
   четверо из пяти тратили ход впустую: ИИ считал путь короче, чем ход ядра. */
test('ai: отряд loc_arena_2 проходит лабиринт к герою', () => {
  const arrival = JSON.parse(readFileSync(
    new URL('../assets/data/world/arrival.json', import.meta.url), 'utf8'));
  const room = (arrival.rooms || []).find(r => r.id === 'loc_arena_2');
  assert.ok(room, 'комната loc_arena_2 не найдена');
  const setup = battleSetupOfRoom(room);
  assert.ok(setup && setup.enemies.length >= 5, 'состав отряда комнаты не прочитан');
  let seed = 2287;
  const rng = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const battle = createBattle({
    rect: setup.rect,
    walls: setup.walls,
    covers: setup.covers,
    party: [{
      id: 'hero', name: 'hero', cls: 'marksman',
      attrs: { body: 2, reflex: 3, tech: 2, perception: 2, charisma: 2, will: 2 },
      hp: 500, maxHp: 500,
      weapons: { handL: null, handR: 'pulserifle' },
      armor: 'cfvest', abilities: [], items: {}, initiative: 10,
      x: setup.spawn.x, z: setup.spawn.z
    }],
    enemies: setup.enemies,
    combat: COMBAT_JSON,
    rng
  });
  const hero = battle.unit('hero');
  const enemies = battle.units.filter(u => u.kind === 'enemy');
  assert.equal(enemies.length, room.enemies.length, 'в бой встали не все враги комнаты');
  const perMeter = COMBAT_JSON.rules.apPerMeter;
  /* Путь до клетки героя по сетке, где чужие юниты непроходимы, как у ядра:
   * бесконечность — все проходы заняты. */
  function heroPathCost(unit) {
    const g = battle.grid;
    const goal = cellAtPoint(g, hero.x, hero.z);
    if (!goal) return Infinity;
    const blocked = g.blocked.slice();
    for (let j = 0; j < g.h; j += 1) {
      for (let i = 0; i < g.w; i += 1) {
        if (battle.isCellOccupied(i, j, unit.id)) blocked[j * g.w + i] = 1;
      }
    }
    blocked[goal.j * g.w + goal.i] = 0;
    const path = battlePathCells(unit, goal, {
      grid: { ...g, blocked }, isCellOccupied: () => false, perMeter
    });
    if (!path) return Infinity;
    let meters = 0;
    for (let k = 1; k < path.length; k += 1) {
      const a = cellCentreOf(g, path[k - 1].i, path[k - 1].j);
      const b = cellCentreOf(g, path[k].i, path[k].j);
      meters += Math.hypot(b.x - a.x, b.z - a.z);
    }
    return meters * perMeter;
  }
  const start = new Map(enemies.map(e => [e.id, heroPathCost(e)]));
  const best = new Map(start);
  const attacked = new Set();
  const targets = new Map();
  function act(unit, action) {
    if (!action) return false;
    if (action.kind === 'ability') return battle.useAbility(unit.id, action.id, action.targetId).ok;
    if (action.kind === 'attack') {
      const res = battle.attack(unit.id, action.targetId);
      if (res.ok && action.targetId === hero.id) attacked.add(unit.id);
      return res.ok;
    }
    if (action.kind === 'move') {
      const c = cellCentreOf(battle.grid, action.cell.i, action.cell.j);
      const res = battle.moveTo(unit.id, c.x, c.z);
      return res.ok && res.cost > 0;
    }
    return false;
  }
  let guard = 0;
  while (battle.round <= 10 && battle.status() === 'ongoing' && guard++ < 3000) {
    const cur = battle.current();
    if (!cur) break;
    if (cur.kind !== 'enemy') { battle.endTurn(cur.id); battle.nextTurn(); continue; }
    for (let step = 0; step < 12 && cur.ap > 0; step += 1) {
      const planned = planAction(battle, cur.id, {
        tactic: (COMBAT_JSON.enemies[cur.type] || {}).tactic || null,
        combatData: COMBAT_JSON, apPerMeter: perMeter,
        focusIds: [], currentTargetId: targets.get(cur.id) || null,
        enemyTargets: targets, targetClassOf: (u) => u.targetClass,
        attackCost: COMBAT_JSON.rules.attackAp
      });
      if (!planned || planned.kind === 'wait' || !act(cur, planned)) break;
      if (planned.targetId) targets.set(cur.id, planned.targetId);
      best.set(cur.id, Math.min(best.get(cur.id), heroPathCost(cur)));
    }
    battle.endTurn(cur.id);
    battle.nextTurn();
  }
  for (const e of enemies) {
    const from = start.get(e.id);
    const to = best.get(e.id);
    assert.ok(attacked.has(e.id) || to < from - 0.5,
      `${e.id} не продвинулся и не атаковал: путь ${from} → ${to}`);
  }
});

test('battleQueueObserverOf: невидимый враг не наблюдатель', () => {
  const hero = { id: 'h1', side: 'party', kind: 'hero', x: 0, z: 0 };
  const near = { id: 'e1', side: 'hostiles', kind: 'enemy', x: 1, z: 0 };
  const far = { id: 'e2', side: 'hostiles', kind: 'enemy', x: 5, z: 0 };
  const battle = {
    current: () => hero,
    units: [hero, near, far],
    hasLineOfSight: (x1, z1, x2, z2) => x2 > 2
  };
  assert.equal(battleQueueObserverOf(hero, battle).id, 'e2');
});

test('ai: поправки тактики накладываются на профиль', () => {
  const base = profileOf(COMBAT_JSON, 'normal');
  const rush = tacticProfileOf(COMBAT_JSON, base, 'rush');
  assert.equal(rush.aggression, COMBAT_JSON.ai.tactics.rush.aggression);
  assert.equal(rush.focus, base.focus);
  const none = tacticProfileOf(COMBAT_JSON, base, 'nope');
  assert.equal(none.aggression, base.aggression);
});

test('battleSlotsOf: aim и overwatch зависят от стрелкового оружия', () => {
  const hero = {
    id: 'h1', kind: 'hero', side: 'party',
    weapons: { handL: null, handR: 'cfsting' },
    abilities: ['marksman_aim', 'marksman_overwatch']
  };
  const melee = battleSlotsOf(hero, { combatData: COMBAT_JSON });
  assert.equal(melee.some(s => s.id === 'marksman_aim'), false, 'aim с ближним оружием');
  assert.equal(melee.some(s => s.id === 'marksman_overwatch'), false, 'overwatch с ближним оружием');

  const ranged = { ...hero, weapons: { handL: null, handR: 'glasshot' } };
  const shot = battleSlotsOf(ranged, { combatData: COMBAT_JSON });
  assert.equal(shot.find(s => s.id === 'marksman_aim').range, COMBAT_JSON.weapons.glasshot.range);
  assert.equal(shot.find(s => s.id === 'marksman_overwatch').range, COMBAT_JSON.weapons.glasshot.range);
  const attack = shot.find(s => s.kind === 'attack' && s.weapon === 'glasshot');
  assert.equal(attack.range, COMBAT_JSON.weapons.glasshot.range, 'у атаки нет дальности');
});

test('battleQueueBrief: ОД, инициатива и способности для карточки юнита', () => {
  const unit = {
    id: 'd1', type: 'drone', name: 't.combat.enemy.drone.name', side: 'hostiles',
    hp: 5, maxHp: 10, ap: 3.5, apMax: 6, initiative: 7,
    abilities: ['drone_mark'], statuses: []
  };
  const brief = battleQueueBrief(unit, null, {});
  assert.equal(brief.ap, 3.5);
  assert.equal(brief.apMax, 6);
  assert.equal(brief.initiative, 7);
  assert.deepEqual(brief.abilities, ['drone_mark']);
});

test('ai: слишком близко не хуже, чем слишком далеко', () => {
  const grid = makeGrid(10, 1);
  const unit = { id: 'h1', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10 };
  const target = { id: 'e1', side: 'enemy', x: 5.5, z: 0.5 };
  const battle = { grid, units: [unit, target], hasLineOfSight: () => true };
  const close = positionScore(battle, unit, { i: 3, j: 0 }, target);  /* 1 м ближе идеала */
  const far = positionScore(battle, unit, { i: 1, j: 0 }, target);    /* 1 м дальше идеала */
  assert.ok(close > far, `${close} vs ${far}`);
});

test('ai: прежняя цель удерживается при равных вариантах', () => {
  const a = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const b = { id: 'e2', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const battle = {
    units: [{ id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10 }, a, b],
    forecast: () => ({ ok: true, hitChance: 50, damageAvg: 5 })
  };
  const hero = battle.units[0];
  assert.equal(chooseTarget(battle, hero).id, 'e1');
  assert.equal(chooseTarget(battle, hero, DEFAULT_PROFILE, { currentTargetId: 'e2' }).id, 'e2');
});

test('ai: раш идёт к цели, а не стоит в укрытии', () => {
  const grid = makeGrid(10, 1);
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6, statuses: []
  };
  const target = {
    id: 'e1', kind: 'enemy', side: 'enemy', x: 9.5, z: 0.5, hp: 10, maxHp: 10, facing: Math.PI
  };
  const battle = {
    grid, units: [unit, target], isCellOccupied: () => false, hasLineOfSight: () => true
  };
  const cell = tacticMoveCell(battle, unit, target, { tactic: 'rush', apPerMeter: 1 });
  assert.ok(cell, 'клетка не выбрана');
  assert.ok(cell.i > 2, 'раш не продвинулся к цели: ' + JSON.stringify(cell));
});

test('ai: mistakeChance срабатывает по rng и ведёт к худшей цели', () => {
  const easy = profileOf(COMBAT_JSON, 'easy');
  assert.equal(rollMistake({ id: 'u1' }, easy, { rng: () => 0.1 }), true);
  assert.equal(rollMistake({ id: 'u1' }, easy, { rng: () => 0.9 }), false);
  assert.equal(rollMistake({ id: 'u1' }, profileOf(COMBAT_JSON, 'normal'), { rng: () => 0.1 }), false);
  const a = { id: 'e1', side: 'enemy', hp: 10, maxHp: 10, x: 2, z: 0 };
  const b = { id: 'e2', side: 'enemy', hp: 2, maxHp: 10, x: 2, z: 0 };
  const battle = {
    units: [{ id: 'h1', side: 'party', x: 0, z: 0, hp: 10, maxHp: 10 }, a, b],
    forecast: (x, y) => ({ ok: true, hitChance: 50, damageAvg: y === 'e2' ? 6 : 2 })
  };
  const hero = battle.units[0];
  assert.equal(chooseTarget(battle, hero).id, 'e2');
  assert.equal(chooseTarget(battle, hero, DEFAULT_PROFILE, { mistake: true }).id, 'e1');
});

test('ai: способность с requiresItem не предлагается без предмета', () => {
  const data = {
    abilities: { heal: { ap: 1, range: 3, target: 'ally', effect: { heal: 5, requiresItem: 'medkit' } } },
    enemyAbilities: {}
  };
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0, z: 0, ap: 6,
    cooldowns: {}, usedOnce: [], items: {}, abilities: ['heal']
  };
  const ally = { id: 'a1', side: 'party', kind: 'hero', x: 1, z: 0, hp: 2, maxHp: 10 };
  const battle = { units: [unit, ally], grid: makeGrid(4, 4) };
  const pick = () => chooseAbility(battle, unit, null, {
    combatData: data, mode: 'support', supportHpPct: 60
  });
  assert.equal(pick(), null);
  unit.items.medkit = 1;
  assert.equal(pick().id, 'heal');
});

test('ai: бафф не тратит ОД, пока цель вне дальности атаки', () => {
  const data = {
    abilities: { aim: { ap: 3, range: 12, target: 'enemy', effect: { acc: 2, requiresStill: true } } },
    enemyAbilities: {}
  };
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    cooldowns: {}, usedOnce: [], movedThisTurn: false, abilities: ['aim'],
    weapons: { handL: null, handR: 'pulserifle' }
  };
  const near = { id: 'e1', side: 'enemy', kind: 'enemy', x: 1.5, z: 0.5, hp: 10, maxHp: 10 };
  const make = (target) => ({
    grid: makeGrid(10, 1),
    units: [unit, target],
    unit: (id) => [unit, target].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    hasLineOfSight: () => true
  });
  assert.equal(planAction(make(near), 'h1', {
    tactic: 'hold', combatData: data, apPerMeter: 1
  }).kind, 'attack');
  const far = { ...near, x: 8.5 };
  const farPlan = planAction(make(far), 'h1', {
    tactic: 'hold', combatData: data, apPerMeter: 1
  });
  assert.notEqual(farPlan.id, 'aim', 'бафф потратил ОД вне дальности');
  assert.equal(farPlan.kind, 'wait');
});

test('ai: бафф оценивается в уроне — прицел выгоден вдали, не вблизи', () => {
  const grid = makeGrid(10, 1);
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    abilities: ['marksman_aim'], statuses: [], cooldowns: {}, movedThisTurn: false,
    weapons: { handL: null, handR: 'pulserifle' }
  };
  const foe = { id: 'e1', side: 'enemy', kind: 'enemy', x: 8.5, z: 0.5, hp: 10, maxHp: 10 };
  const data = {
    abilities: { marksman_aim: { ap: 3, target: 'enemy', range: 12, effect: { acc: 2, requiresStill: true } } },
    enemyAbilities: {}, ai: { buffValues: {} }
  };
  const battle = (aimed) => ({
    grid, units: [unit, foe],
    unit: (id) => [unit, foe].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    hasLineOfSight: () => true,
    forecast: (a, b, opts) => (opts && opts.ability === 'marksman_aim' ? aimed : { ok: true, canAttack: true, hitChance: 30, damageAvg: 4 })
  });
  /* 8 м: прицел даёт +2 к попаданию и большой бонус урона за дальность */
  assert.equal(chooseBuff(battle({ ok: true, canAttack: true, hitChance: 50, damageAvg: 12 }), unit, foe,
    { combatData: data, attackCost: 2 }).id, 'marksman_aim');
  /* вблизи прироста нет: лишний ОД не оправдан */
  assert.equal(chooseBuff(battle({ ok: true, canAttack: true, hitChance: 60, damageAvg: 5 }), unit, foe,
    { combatData: data, attackCost: 2 }), null);
  /* planAction берёт бафф той же оценкой */
  assert.equal(planAction(battle({ ok: true, canAttack: true, hitChance: 50, damageAvg: 12 }), 'h1', {
    combatData: data, apPerMeter: 1, attackCost: 2
  }).id, 'marksman_aim');
});

test('ai: дежурство ставится, когда бить нечем, и не повторяется', () => {
  const grid = makeGrid(10, 1);
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, hp: 10, maxHp: 10, ap: 6,
    abilities: ['marksman_overwatch'], statuses: [], cooldowns: {}, movedThisTurn: false,
    weapons: { handL: null, handR: 'pulserifle' }
  };
  const foe = { id: 'e1', side: 'enemy', kind: 'enemy', x: 9.5, z: 0.5, hp: 10, maxHp: 10 };
  const battle = {
    grid, units: [unit, foe],
    unit: (id) => [unit, foe].find(u => u.id === id) || null,
    isCellOccupied: () => false,
    hasLineOfSight: () => true,
    forecast: () => ({ ok: true, canAttack: false, hitChance: 40, damageAvg: 5 })
  };
  const data = {
    abilities: { marksman_overwatch: { ap: 3, target: 'self', effect: { reaction: 'enemyMove', charges: 2 } } },
    enemyAbilities: {}, ai: { buffValues: {} }
  };
  assert.equal(chooseBuff(battle, unit, foe, { combatData: data, attackCost: 2 }).id, 'marksman_overwatch');
  /* второй раз дежурство не ставится */
  unit.statuses = [{ id: 'overwatch', turns: 1, value: 2 }];
  assert.equal(chooseBuff(battle, unit, foe, { combatData: data, attackCost: 2 }), null);
});

test('ai: бесплатный бафф берётся сразу', () => {
  const unit = {
    id: 'h1', kind: 'hero', side: 'party', x: 0.5, z: 0.5, ap: 1,
    abilities: ['marksman_adrenaline'], statuses: [], cooldowns: {}, movedThisTurn: false
  };
  const foe = { id: 'e1', side: 'enemy', x: 5.5, z: 0.5, hp: 10, maxHp: 10 };
  const battle = { grid: makeGrid(10, 1), units: [unit, foe], isCellOccupied: () => false,
    forecast: () => ({ ok: true, canAttack: true, hitChance: 10, damageAvg: 1 }) };
  const data = {
    abilities: { marksman_adrenaline: { ap: 0, target: 'self', effect: { status: 'adrenaline' } } },
    enemyAbilities: {}, ai: { buffValues: {} }
  };
  assert.equal(chooseBuff(battle, unit, foe, { combatData: data, attackCost: 2 }).id, 'marksman_adrenaline');
});

test('battleSlotsOf: граната в панели, пока есть в инвентаре', () => {
  const hero = {
    id: 'h1', kind: 'hero', side: 'party', weapons: {},
    abilities: ['grenade_thermal'], items: { grenade_thermal: 2 }
  };
  assert.ok(battleSlotsOf(hero, { combatData: COMBAT_JSON }).some(s => s.id === 'grenade_thermal'));
  assert.equal(battleSlotsOf({ ...hero, items: {} }, { combatData: COMBAT_JSON })
    .some(s => s.id === 'grenade_thermal'), false);
});


test('attackRollOf: expanded threshold never bypasses DC',()=>{
 assert.deepEqual(attackRollOf({roll:19,mod:0,dc:22,critRoll:19}),{total:19,crit:false,fumble:false,hit:false});
 assert.deepEqual(attackRollOf({roll:19,mod:3,dc:22,critRoll:19}),{total:22,crit:true,fumble:false,hit:true});
});

test('COM-COVER-01 visual: side markers show only real cover; active marker identifies the same obstacle',()=>{
  const grid=makeGrid(7,7);
  grid.coverBlocked=new Uint8Array(49);
  grid.wallBlocked=new Uint8Array(49);
  grid.halfCover=new Uint8Array(49);
  const cell={i:3,j:3}, right=3*7+4, side=4*7+3, distant=3*7+1;
  grid.blocked[right]=grid.coverBlocked[right]=1;
  grid.halfCover[right]=1;
  grid.blocked[side]=grid.wallBlocked[side]=1;
  grid.blocked[distant]=grid.coverBlocked[distant]=1;
  const dirs=coverDirectionsOf(grid,cell);
  assert.deepEqual(dirs.map(m=>[m.di,m.dj,m.cover]),[[1,0,'half']]);
  const rightAttacker=cellCentreOf(grid,6,3),leftAttacker=cellCentreOf(grid,0,3);
  assert.deepEqual(activeCoverMarker(grid,cell,rightAttacker)?.blocker,{i:4,j:3});
  assert.equal(activeCoverMarker(grid,cell,leftAttacker),null);
});


test('legacy natural enemy keeps authored visual weapon; real equipment removal clears it', () => {
  const { view, enemy, hero, state, e } = tacticalScene();
  const calls = [], heroCalls = [];
  e.userData.enemyActor = { def: { weapon: 'authored.glb' }, setEquipment: (...args) => calls.push(args) };
  state.heroes.h.ctl.setEquipment = (...args) => heroCalls.push(args);
  enemy.weapons = { handR: null, handL: null };
  hero.weapons = { handR: null, handL: null };
  view.syncWeapon(enemy);
  view.syncWeapon(enemy, 'natural');
  view.syncWeapon(hero);
  assert.deepEqual(calls, []);
  assert.deepEqual(heroCalls, [[null, null, 'handR']]);
  enemy.weapons.handR = 'rifle';
  view.syncWeapon(enemy);
  enemy.weapons.handR = null;
  view.syncWeapon(enemy);
  assert.deepEqual(calls, [['rifle', null, 'handR'], [null, null, 'handR']]);
  view.stop();
});

test('known room uses a light single fog veil, unknown room restores strong density',()=>{
 const {view,get,state}=tacticalScene();
 const cell={i:2,j:0};
 let fog={visible:Uint8Array.of(1,1,0,1,1,1),hidden:[],obscured:[cell]};
 state.battle.visibilityCells=()=>fog;
 view.updateFields();
 const veil=get('fog');
 assert.equal(veil.visible,true);
 assert.equal(veil.material.uniforms.density.value,.28);
 assert.equal(veil.geometry.drawRange.count,6);
 fog={visible:fog.visible,hidden:[cell]};view.updateFields();
 assert.ok(veil.material.uniforms.density.value>=.64);
 assert.equal(veil.geometry.drawRange.count,6);
 view.stop();
});


test('focused cover cue uses only one reachable or occupied cell and actual directional cover',()=>{
  const grid=makeGrid(7,7),cur={id:'noa',side:'party',x:2.5,z:2.5};
  const foe={id:'seen',side:'hostiles',x:5.5,z:2.5};
  const hidden={id:'hidden',side:'hostiles',x:2.5,z:5.5};
  grid.coverBlocked=new Uint8Array(49);grid.halfCover=new Uint8Array(49);
  grid.coverBlocked[2*7+3]=1;grid.halfCover[2*7+3]=1;
  const battle={grid,units:[cur,foe,hidden],hasLineOfSight:()=>true,visibleToParty:u=>u.id==='seen'};
  const own=focusedCoverCueOf(battle,cur,null,[]);
  assert.deepEqual(own.cell,{i:2,j:2});
  assert.equal(own.summary,'half');
  assert.deepEqual(own.markers.map(({i,j,di,dj,cover})=>({i,j,di,dj,cover})),[{i:2,j:2,di:1,dj:0,cover:'half'}]);
  grid.halfCover[2*7+3]=0;
  assert.equal(focusedCoverCueOf(battle,cur,null,[]).summary,'full');
  const free={i:1,j:2};
  assert.equal(focusedCoverCueOf(battle,cur,free,[]),null,'unreachable hover cannot promise cover');
  const reachable=focusedCoverCueOf(battle,cur,free,[free]);
  assert.equal(reachable.summary,'exposed');
  assert.equal(reachable.markers.length,1);
  assert.ok(reachable.markers.every(m=>m.i===free.i&&m.j===free.j));
  assert.equal(focusedCoverCueOf(battle,cur,{i:2,j:5},[]),null,'unobserved hostile not revealed by occupied-cell exception');
  battle.hasLineOfSight=()=>false;
  assert.equal(focusedCoverCueOf(battle,cur,null,[]),null,'no known LOS means no exposed warning');
});

test('focused cover distinguishes mixed known directions, never includes unseen attackers or nonfocused cells',()=>{
  const grid=makeGrid(7,7),cur={id:'noa',side:'party',x:2.5,z:2.5};
  const distant={id:'seen1',side:'hostiles',x:5.5,z:2.5},close={id:'seen2',side:'hostiles',x:3.5,z:2.5};
  const south={id:'seen3',side:'hostiles',x:2.5,z:5.5},hide={id:'hidden',side:'hostiles',x:.5,z:2.5};
  grid.coverBlocked=new Uint8Array(49);grid.coverBlocked[2*7+3]=1;
  grid.halfCover=new Uint8Array(49);grid.halfCover[2*7+3]=1;
  const battle={grid,units:[cur,distant,close,south,hide],hasLineOfSight:()=>true,visibleToParty:u=>u.id!=='hidden'};
  const cue=focusedCoverCueOf(battle,cur,null,[]);
  assert.equal(cue.summary,'mixed');
  assert.equal(cue.markers.length,2,'same direction is deduplicated and hidden foe contributes nothing');
  const east=cue.markers.find(m=>m.di===1&&m.dj===0);
  assert.equal(east.cover,'none','nearby exposed attacker prevents false protection promise');
  assert.ok(cue.markers.every(m=>m.i===2&&m.j===2&&m.di>=0));
  const enemyFocus=focusedCoverCueOf(battle,cur,{i:5,j:2},[]);
  assert.deepEqual(enemyFocus.cell,{i:5,j:2});
  assert.equal(enemyFocus.markers.length,1,'enemy hover uses current actor only');
  assert.equal(enemyFocus.markers[0].di,-1);
});

test('render-only cover pose avoids full damage forecasts and unused settled-enemy pose lookups',()=>{
  const {battle,view,state,hero,enemy,ctl,enemyNode}=routedBattle({walls:[],heroX:.5,heroZ:.5,enemyX:4.5,enemyZ:.5});
  const original=battle.coverForecast,queries=[];
  const poses=[];
  battle.coverForecast=(attacker,target)=>{queries.push([attacker,target]);return original(attacker,target);};
  battle.forecast=()=>{throw Error('renderer must not request full damage forecast for poses');};
  ctl.setLocomotion=pose=>poses.push({id:'noa',pose});
  enemyNode.userData.enemyActor.setLocomotion=pose=>poses.push({id:'drone1',pose});
  hero.facing=0;enemy.facing=0;
  try{
    view.updateNodes(.016);
    assert.deepEqual(queries.map(q=>q[1]),['noa'],'only stationary hero needs cover pose; finite enemy facing does not');
    assert.ok(poses.some(p=>p.id==='noa'));
    queries.length=0;
    enemy.facing=null;
    view.updateNodes(.016);
    assert.deepEqual(queries.map(q=>q[1]),['noa','drone1'],'enemy fallback yaw still queries actual cover');
    queries.length=0;poses.length=0;
    state.enemyPrev.get('drone1').moving=true;
    view.updateNodes(.016);
    assert.deepEqual(queries.map(q=>q[1]),['noa','drone1'],'just arrived pose reused by fallback facing in same frame');
    assert.ok(poses.some(p=>p.id==='drone1'),'arrival still selects locomotion pose');
  }finally{view.stop();}
});


test('Arrival fictional turret visuals preserve mount and present selected direction before normal and critical effects',()=>{
  const {view,get,hero,enemy,e}=tacticalScene();
  hero.side='party';enemy.side='enemy';
  const asset=readFileSync(new URL('../assets/models/enemies/turret/turret.glb',import.meta.url));
  const meta=JSON.parse(asset.toString('utf8',20,20+asset.readUInt32LE(12)));
  const parts=meta.nodes.map(n=>{const x=new THREE.Group();x.name=n.name;if(n.translation)x.position.fromArray(n.translation);return x;});
  meta.nodes.forEach((n,i)=>n.children?.forEach(c=>parts[i].add(parts[c])));
  const copy=new THREE.Group();meta.scenes[meta.scene??0].nodes.forEach(i=>copy.add(parts[i]));
  e.add(copy);e.rotation.y=.73;
  const initialMount=e.rotation.y;
  const model=createTurretPresentation(e,copy,THREE);e.userData.enemyModel=model;
  const base=copy.getObjectByName('Turret_Base'),initialBase=base.getWorldQuaternion(new THREE.Quaternion());
  const look=()=>{
    const pivot=model.yaw.getWorldPosition(new THREE.Vector3()),tip=model.muzzleWorld();
    const forward=tip.sub(pivot).setY(0).normalize();
    const direction=new THREE.Vector3(hero.x-enemy.x,0,hero.z-enemy.z).normalize();
    assert.ok(forward.dot(direction)>.99999);
    assert.equal(e.rotation.y,initialMount);
    assert.ok(base.getWorldQuaternion(new THREE.Quaternion()).angleTo(initialBase)<1e-6);
  };
  try{
    view.shotFx(enemy.id,hero.id,'rifle',null,{ok:true,hit:true});look();
    const flash=get('fx').children.find(n=>n.isSprite);
    assert.ok(flash.position.distanceTo(model.muzzleWorld())<1e-6);
    view.updateNodes(.016);look();
    hero.x=enemy.x;hero.z=enemy.z+2;
    const crit=view.startCritFx(enemy.id,hero.id,'rifle');look();
    assert.ok(crit.from.distanceTo(model.muzzleWorld())<1e-6);
  }finally{view.stop();}
});

test('COM-SFX-PASS-01 production view maps real roll, melee, absorbed hit, thermal and suppresses repeat result',()=>{
  const fired=[];
  const {view,hero,enemy,state}=tacticalScene(combatData,{sfx:(name,point,eventKey)=>fired.push({name,id:point?.id,key:eventKey})});
  try {
    hero.side='party';enemy.side='enemy';
    const fire=(result,weapon='rifle')=>view.shotFx(hero.id,enemy.id,weapon,null,result);
    fire({ok:false});fire({ok:true,ability:'debuff'});assert.equal(fired.length,0);
    const miss={ok:true,hit:false,damage:0},blocked={ok:true,hit:true,damage:0};
    fire(miss);fire(miss);
    assert.deepEqual(fired.splice(0),[{name:'shot',id:'h',key:'h'},{name:'miss',id:'e',key:'h>e'}]);
    fire(blocked,'blade');fire(blocked,'blade');
    assert.deepEqual(fired.splice(0),[{name:'melee',id:'h',key:'h'},{name:'absorb',id:'e',key:'h>e'}]);
    fire({ok:true,hit:true,damage:6,crit:true});
    assert.deepEqual(fired.splice(0),[{name:'shot',id:'h',key:'h'}]);
    const grenade={ok:true};
    view.grenadeFx('grenade_thermal',enemy,1,grenade);view.grenadeFx('grenade_thermal',enemy,1,grenade);
    assert.deepEqual(fired.splice(0),[{name:'thermal',id:'e',key:undefined}]);
    for(const [id,name] of Object.entries({grenade_frag:'area_impact',grenade_flash:'area_pulse',grenade_emp:'area_pulse',grenade_paralytic:'area_pulse',grenade_smoke:'area_cloud',grenade_acid:'area_cloud'})){
      const area={ok:true};view.grenadeFx(id,enemy,1,{ok:false});assert.equal(fired.length,0);
      view.grenadeFx(id,enemy,1,area);view.grenadeFx(id,enemy,1,area);
      assert.deepEqual(fired.splice(0),[{name,id:'e',key:id+':'+enemy.x+','+enemy.z}]);
    }
    enemy.observed=false;
    view.grenadeFx('grenade_thermal',enemy,1,{ok:true});
    view.grenadeFx('grenade_frag',enemy,1,{ok:true});assert.equal(fired.length,0);
    // The hidden attack presentation must not expose a hidden position.
    view.shotFx(enemy.id,hero.id,'rifle',null,{ok:true,hit:false});
    assert.equal(fired.length,0);
  }finally{view.stop()}
});

test('COM-FIELD: all persistent VFX sit below tactical marks, distinct bounded contours reuse batches',()=>{
 const {view,get,state,scene}=tacticalScene();
 try{
  const hazards=[{i:0,j:0,type:'acid',turns:2},{i:1,j:0,type:'electric',turns:2},
    {i:2,j:0,type:'steam',turns:2},{i:0,j:1,type:'fire',turns:2}];
  const smoke=[{i:1,j:1,turns:2}];
  state.battle.hazardCells=()=>hazards;
  state.battle.smokeCells=()=>smoke;
  let fog={visible:Uint8Array.of(1,1,1,1,1,1),hidden:[]};
  state.battle.visibilityCells=()=>fog;
  view.updateFields();
  const kinds=['fire','acid','electric','steam','smoke'];
  assert.equal(get('overlay').children.filter(n=>n.name.startsWith('battle:fx:')).length,5,'one VFX batch per existing type');
  for(const kind of kinds){
   const effect=get('fx:'+kind),contour=get(kind);
   assert.equal(effect.count,1);
   assert.ok(effect.material.depthTest&&!effect.material.depthWrite&&effect.material.forceSinglePass);
   assert.ok(effect.renderOrder<contour.renderOrder,kind+' footprint stays above physical effect');
   assert.ok(contour.renderOrder<get('move').renderOrder&&contour.renderOrder<get('target').renderOrder,kind+' cannot cover tactical marks');
  }
  assert.deepEqual(kinds.map(k=>get(k).geometry.drawRange.count),[24,48,96,48,72]);
  // Steam is a paired line, whereas acid retains the existing soft fade.
  const steam=get('steam'),acid=get('acid');
  const alphas=m=>Array.from({length:m.geometry.drawRange.count},(_,i)=>m.geometry.attributes.color.getW(i));
  assert.ok(alphas(steam).every(a=>a>0));
  assert.ok(alphas(acid).some(a=>a===0));
  // The last steam cell is clipped to the existing room footprint.
  const pos=steam.geometry.attributes.position;
  for(let i=0;i<steam.geometry.drawRange.count;i++){
   assert.ok(pos.getX(i)>=2&&pos.getX(i)<=2.80001);
   assert.ok(pos.getZ(i)>=0&&pos.getZ(i)<=1);
  }
  const fire=get('fx:fire');
  assert.equal(fire.geometry.index.count,18,'unchanged six triangles per cell');
  assert.deepEqual(Object.keys(fire.material.uniforms),['clock']);
  const refs=kinds.flatMap(k=>[get(k).geometry.attributes.position,get('fx:'+k).instanceMatrix]);
  const versions=refs.map(a=>a.version);
  view.updateFields();assert.deepEqual(refs.map(a=>a.version),versions,'no geometry upload while same visible cells');
  fog={visible:Uint8Array.of(1,1,0,1,1,1),hidden:[hazards[2]]};view.updateFields();
  assert.equal(steam.visible,false);assert.equal(get('fx:steam').count,0);
  smoke[0].turns=0;view.updateFields();
  assert.equal(get('smoke').visible,false);assert.equal(get('fx:smoke').count,0);
 }finally{view.stop();assert.equal(scene.children.length,0);}
});

/* tests/combat-core.test.js · боевое ядро src/combat/core.js.
   Проверяется чистая логика: инициатива, AP, движение, атака, укрытие/фланг,
   крит и pierce, прогноз, способности с кулдауном и requiresStill, опорный
   огонь (overwatch), ЭМИ-стан, типы урона и resist, предметы дропа, падение,
   воскрешение, победа, трофеи, снапшот.
   Запуск: node --test tests
   Числа — из assets/data/combat.json, своих у теста нет. Все броски идут через
   переданный rng, поэтому тест детерминированный; Math.random в тестах не
   участвует. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBattle } from '../src/combat/core.js';
import { classPassiveValue, resolveClassAbility, classReviveReach } from '../src/combat/class-effects.js';
import { battleForecastOptions, battleReachOf, battleShotIsMelee, cellAtPoint, coverAtCellFor, activeCoverMarker, battleSlotsOf } from '../src/combat/scene.js';

const COMBAT = JSON.parse(readFileSync(new URL('../assets/data/combat.json', import.meta.url), 'utf8'));
/* словарь ru разбит на части assets/data/lang/ru/*.json — сливаем */
const RU = {};
for (const name of ['codex.json', 'combat.json', 'dialogues.json', 'quests.json',
  'world.json', 'characters.json', 'items.json', 'interface.json']) {
  Object.assign(RU, JSON.parse(readFileSync(new URL('../assets/data/lang/ru/' + name, import.meta.url), 'utf8')));
}
const RULES = COMBAT.rules;

/* ── генераторы ─────────────────────────────────────────────────────────── */
/* Сценарный rng: значения из очереди, дальше 0.5 (середина: d4 → 3, d20 → 11).
   calls считает обращения — так проверяется, что прогноз не бросает кости. */
function scripted() {
  const queue = [];
  let calls = 0;
  const fn = () => {
    calls += 1;
    return queue.length > 0 ? queue.shift() : 0.5;
  };
  fn.push = (...values) => { queue.push(...values); return fn; };
  Object.defineProperty(fn, 'calls', { get: () => calls });
  return fn;
}

/* mulberry32: одинаковый поток для проверки средних значений прогноза */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* значение rng, дающее ровно грань на кости нужного размера */
const face = (value, sides) => (value - 0.5) / sides;
const d20 = (value) => face(value, 20);
const dN = (value, sides) => face(value, sides);

/* ── фикстура боя ───────────────────────────────────────────────────────── */
const HERO = {
  id: 'noa', name: 'noa', cls: 'marksman',
  attrs: { body: 2, reflex: 3, tech: 2, perception: 2, charisma: 2, will: 2 },
  hp: 40, maxHp: 40,
  weapons: { handL: null, handR: 'pulserifle' },
  armor: 'cfvest',
  abilities: ['marksman_aim', 'assault_melee', 'assault_suppress', 'assault_charge', 'medic_heal'],
  items: { medkit: 2 },
  initiative: 10,
  x: 0.5, z: 0.5
};

const DRONE = { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 };

function makeBattle(options = {}) {
  const rng = options.rng || scripted();
  const battle = createBattle({
    rect: options.rect || { x: 0, z: 0, w: 20, d: 20 },
    colliders: options.colliders || [],
    /* стены и укрытия — разными списками: сквозь стены не видно, укрытия
       видимость не режут (ядро: battleGridOf, lineOfSight) */
    walls: options.walls || [],
    covers: options.covers || [],
    rules: options.rules,
    party: options.party || [HERO],
    enemies: options.enemies || [DRONE],
    /* свой набор данных — для способностей/статусов, которых ещё нет в combat.json */
    combat: options.combat || COMBAT,
    vents: options.vents,
    sightRange:options.sightRange,
    surprise: options.surprise || null,
    rng
  });
  return { battle, rng };
}

/* ── сопротивления: ожидания — из combat.json, не руками ─────────────────── */
/* множитель урона: resist цели (тип врага из данных; герой без своего
   resist — 1) × resist её брони; тип без записи — множитель 1 */
function resistFactor(enemyType, armorId, type) {
  const enemy = enemyType ? COMBAT.enemies[enemyType] : null;
  const own = enemy && enemy.resist && Number.isFinite(enemy.resist[type]) ? enemy.resist[type] : 1;
  const armor = COMBAT.armors[armorId];
  const gear = armor && armor.resist && Number.isFinite(armor.resist[type]) ? armor.resist[type] : 1;
  return own * gear;
}

/* урон по формуле ядра: база = max(minDamage, raw − dr), × resist, крит
   ×critMultiplier до округления; итог не ниже minDamage */
function damageOf(raw, dr, factor, crit = false) {
  let damage = Math.max(RULES.minDamage, raw - dr);
  damage *= factor;
  if (crit) damage *= RULES.critMultiplier;
  damage = Math.round(damage);
  return Math.max(RULES.minDamage, damage);
}

/* ── 1. инициатива и порядок ────────────────────────────────────────────── */
test('инициатива: initiative из данных + бросок rules.initiativeDice, порядок по убыванию', () => {
  const { battle, rng } = makeBattle();
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  const roll = COMBAT.enemies.drone.initiative; // база врага
  assert.equal(battle.queue[0], 'noa', 'герой не первый: очередь ' + battle.queue.join(','));
  /* бросок 0.5 → грань d4 = 3 */
  assert.equal(hero.initiative, HERO.initiative + 3);
  assert.equal(drone.initiative, roll + 3);
  assert.equal(battle.round, 1);
  assert.equal(battle.turnIndex, 0);
  assert.equal(battle.current().id, 'noa');
  assert.equal(hero.ap, RULES.apPerTurn, 'первый ход не начался с полных AP');
  assert.ok(rng.calls >= 2, 'инициатива не брошена');
});

test('инициатива: при равенстве герой раньше врага, дальше порядок файла', () => {
  /* герой 3 + 3 = 6 и дрон 3 + 3 = 6 — ровно равенство */
  const hero = Object.assign({}, HERO, { initiative: 3 });
  const { battle } = makeBattle({ party: [hero] });
  assert.equal(battle.unit('noa').initiative, battle.unit('drone1').initiative);
  assert.equal(battle.queue[0], 'noa', 'при равенстве враг обошёл героя');
  assert.equal(battle.queue[1], 'drone1');
});

/* ── 2. ход и очередь ───────────────────────────────────────────────────── */
test('nextTurn: AP обновляются, ход по кругу, round растёт, движуха сбрасывается', () => {
  const { battle } = makeBattle();
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(hero.ap, RULES.apPerTurn);

  battle.moveTo('noa', 2.5, 0.5);
  assert.equal(hero.movedThisTurn, true);

  const first = battle.nextTurn();
  assert.equal(first.ok, true);
  assert.equal(first.id, 'drone1');
  assert.equal(battle.round, 1);
  assert.equal(drone.ap, COMBAT.enemies.drone.apPerTurn, 'враг не получил свои AP');

  const second = battle.nextTurn();
  assert.equal(second.id, 'noa');
  assert.equal(battle.round, 2);
  assert.equal(hero.ap, RULES.apPerTurn, 'AP не обновились на новом круге');
  assert.equal(hero.movedThisTurn, false, 'флаг движения не сброшен');

  assert.equal(battle.endTurn('noa').ok, true);
  assert.equal(hero.ap, 0);
  assert.equal(battle.endTurn('drone1').error, 'not-turn');
});

/* ── 3. движение и AP ───────────────────────────────────────────────────── */
test('moveTo: путь по сетке, 1 AP за метр, последняя точка — цель', () => {
  const { battle } = makeBattle();
  const hero = battle.unit('noa');
  const result = battle.moveTo('noa', 3.5, 0.5);
  assert.equal(result.ok, true, String(result.error));
  assert.ok(Array.isArray(result.path) && result.path.length >= 1);
  const last = result.path[result.path.length - 1];
  assert.equal(last.x, 3.5);
  assert.equal(last.z, 0.5);
  assert.equal(result.cost, 3);
  assert.equal(hero.ap, RULES.apPerTurn - 3);
  assert.equal(hero.x, 3.5);
  assert.equal(hero.z, 0.5);
});

test('moveTo: не хватает AP — отказ, очки и позиция не меняются', () => {
  const { battle } = makeBattle();
  const hero = battle.unit('noa');
  const result = battle.moveTo('noa', 15.5, 0.5);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-ap');
  assert.ok(result.cost > hero.ap);
  assert.equal(hero.ap, RULES.apPerTurn);
  assert.equal(hero.x, 0.5);
  assert.equal(hero.z, 0.5);
});

test('moveTo: проём уже тела — пути нет (null), ошибка no-path', () => {
  const gap = 0.2;
  const { battle } = makeBattle({
    party: [Object.assign({}, HERO, { x: -5, z: 0.5 })],
    colliders: [
      { x: -(10 + gap) / 2, z: 0, w: 10 - gap, d: 20 },
      { x: (10 + gap) / 2, z: 0, w: 10 - gap, d: 20 }
    ]
  });
  /* цель за стеной, но не на клетке дрона (5.5, 0.5 занята им) */
  const result = battle.moveTo('noa', 5.5, 5.5);
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-path');
  assert.equal(result.path, null);
  assert.equal(battle.unit('noa').ap, RULES.apPerTurn);
});

/* ── 4. атака ───────────────────────────────────────────────────────────── */
test('attack: d20 + attrs + acc против hitBase + def, попадание на фиксированном rng', () => {
  const { battle, rng } = makeBattle();
  rng.push(d20(10), dN(4, 6), dN(5, 6));
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.ok, true, String(result.error));
  assert.equal(result.roll, 10);
  /* Ожидание изменилось: acc pulserifle в assets/data/combat.json вырос 1 → 2,
     поэтому проверяем формулу d20 + reflex + acc по данным, а не прежнее
     число: старое 14 было посчитано под acc 1. */
  const mod = HERO.attrs.reflex + COMBAT.weapons.pulserifle.acc;
  assert.equal(result.total, 10 + mod);
  assert.equal(result.dc, RULES.hitBase + COMBAT.armors.none.def);
  assert.equal(result.hit, true);
  assert.equal(result.crit, false);
  assert.equal(result.fumble, false);
  /* 2d6 = 4 + 5, dr 0; тип урона — из оружия, множитель resist — дрон × броня none */
  assert.equal(result.damageType, COMBAT.weapons.pulserifle.damageType);
  const factor = resistFactor('drone', 'none', COMBAT.weapons.pulserifle.damageType);
  const expectedDamage = damageOf(4 + 5, 0, factor);
  assert.equal(result.damage, expectedDamage);
  assert.equal(result.targetHp, COMBAT.enemies.drone.hp - expectedDamage);
  assert.ok(Array.isArray(result.breakdown));
  assert.equal(typeof result.breakdown[0], 'string');
  /* всё событие попало в лог одной записью с номером раунда */
  const log = battle.log();
  assert.ok(log.length >= 2);
  assert.equal(log[log.length - 1].round, 1);
  assert.equal(typeof log[log.length - 1].text, 'string');
});

test('attack: промах и провал на фиксированном rng, урона нет', () => {
  const miss = makeBattle();
  miss.rng.push(d20(5));
  const missed = miss.battle.attack('noa', 'drone1');
  assert.equal(missed.hit, false);
  assert.equal(missed.damage, 0);
  assert.equal(missed.targetHp, COMBAT.enemies.drone.hp);

  const fumbled = makeBattle();
  fumbled.rng.push(d20(RULES.fumbleRoll));
  const result = fumbled.battle.attack('noa', 'drone1');
  assert.equal(result.fumble, true);
  assert.equal(result.hit, false);
  assert.equal(result.damage, 0);
});

/* ── 5. укрытие и фланг ─────────────────────────────────────────────────── */
test('укрытие: полное и половина поднимают DC, фланг позиционный', () => {
  const open = makeBattle().battle.forecast('noa', 'drone1');
  assert.equal(open.cover, 'none');
  assert.equal(open.dc, RULES.hitBase);

  /* укрытие вплотную к цели: только тогда оно вообще считается */
  const half = makeBattle({ covers: [{ x: 4.5, z: 0.5, w: 1, d: 1, cover: 'half' }] }).battle
    .forecast('noa', 'drone1');
  assert.equal(half.cover, 'half');
  assert.equal(half.dc, RULES.hitBase + RULES.coverHalf);
  assert.equal(half.flanked, false);

  const full = makeBattle({ covers: [{ x: 4.5, z: 0.5, w: 1, d: 1, cover: 'full' }] }).battle
    .forecast('noa', 'drone1');
  assert.equal(full.cover, 'full');
  assert.equal(full.dc, RULES.hitBase + RULES.coverFull);
  assert.equal(full.flanked, false, 'укрытие со стороны атакующего — не фланг');

  /* flankOnlyIfCovered: в чистом поле фланг не даёт бонуса (правило данных) */
  const side = makeBattle();
  side.battle.unit('drone1').facing = Math.PI / 4;
  const flank = side.battle.forecast('noa', 'drone1');
  assert.equal(flank.cover, 'none');
  assert.equal(flank.flanked, false);
  assert.equal(flank.dc, RULES.hitBase);
});

/* Укрытие даёт только препятствие на линии выстрела И только когда цель
   стоит в клетке укрытия. Дальняя стена по линии укрытия не даёт. Маска
   coverCells остаётся для подсветки и для этой проверки. */
test('укрытие — только в клетке укрытия: дальняя стена по линии не даёт half', () => {
  /* коллидер занимает клетку (12, 10); дрон (15, 10) далеко и не в клетке
     укрытия. Герой (10, 10) — в 0.5, дрон (15, 10) — в 5.5 */
  const { battle } = makeBattle({ colliders: [{ x: 2.5, z: 0.5, w: 1, d: 1 }] });
  const grid = battle.grid;
  assert.ok(grid.coverCells, 'ядро не пометило укрытия от стен');
  assert.equal(grid.blocked[10 * grid.w + 12], 1, 'стена не заняла свою клетку');
  assert.equal(grid.coverCells[10 * grid.w + 13], 1, 'клетка у стены не укрывающая');
  assert.equal(grid.coverCells[10 * grid.w + 14], 0, 'укрытие растянулось дальше стороны');
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.cover, 'none', 'дальняя стена дала укрытие');
  assert.equal(forecast.dc, RULES.hitBase);

  /* стена в клетке (12, 11) — рядом с лучом (общая сторона с (12, 10)),
     но не на нём: укрытия нет */
  const aside = makeBattle({ colliders: [{ x: 2.5, z: 1.5, w: 1, d: 1 }] }).battle;
  assert.equal(aside.grid.coverCells[10 * aside.grid.w + 12], 1,
    'клетка рядом со стеной не помечена в маске подсветки');
  const asideForecast = aside.forecast('noa', 'drone1');
  assert.equal(asideForecast.cover, 'none', 'соседство со стеной дало укрытие');
  assert.equal(asideForecast.dc, RULES.hitBase);
});

/* ── 5c. линия видимости: стена и укрытие ───────────────────────────────── */
/* Стена занимает клетку (12, 10) на прямой герой (10, 10) → дрон (15, 10).
   Ящик на (14, 10) закрывает клетку, но взгляд и выстрел сквозь него идут. */
const WALL_MID = { x: 2.5, z: 0.5, w: 1, d: 1 };
const BOX_NEAR = { x: 4.5, z: 0.5, w: 1, d: 1 };

test('сектор за спиной включает границу, не включает бок и неизвестный поворот', () => {
  /* геометрия сектора проверяется без правила flankOnlyIfCovered: оно ниже */
  const { battle, rng } = makeBattle({ rules: { ...RULES, flankOnlyIfCovered: false } });
  const target = battle.unit('drone1');
  const calls = rng.calls;
  const half = RULES.rearArcDegrees * Math.PI / 360;
  const back = Math.PI / 2;
  /* rear — узкий сектор тыла; flanked — позиция вне передних 180° */
  for (const [facing, rear, flank] of [
    [null, false, false], [undefined, false, false], [NaN, false, false],
    [0, false, false], [-back, false, false],
    [back, true, true], [back + half, true, true], [back - half, true, true],
    [back + half + 0.001, false, true]
  ]) {
    target.facing = facing;
    const view = battle.forecast('noa', 'drone1');
    assert.equal(view.rearAttack, rear, String(facing));
    assert.equal(view.rearMultiplier, rear ? RULES.rearMultiplier : 1);
    assert.equal(view.flanked, flank, String(facing));
    assert.equal(view.dc, flank ? RULES.hitBase - RULES.flankBonus : RULES.hitBase);
  }
  assert.equal(rng.calls, calls);
  assert.equal(battle.unit('noa').facing, null);
  /* сбоку: не тыл, но фланг */
  const side = makeBattle({ rules: { ...RULES, flankOnlyIfCovered: false } }).battle;
  side.unit('drone1').facing = Math.PI / 6;
  const sideView = side.forecast('noa', 'drone1');
  assert.equal(sideView.flanked, true);
  assert.equal(sideView.rearAttack, false);
  assert.equal(sideView.rearMultiplier, 1);
  assert.equal(sideView.dc, RULES.hitBase - RULES.flankBonus);
  /* стена между атакующим и целью отменяет фланг */
  const walled = makeBattle({ walls: [{ x: 2.5, z: 0.5, w: 1, d: 1 }] }).battle;
  walled.unit('drone1').facing = Math.PI / 2;
  assert.equal(walled.forecast('noa', 'drone1').flanked, false, 'фланг сквозь стену');
});

test('выстрел со спины в упор: бонус тыла есть, штраф в упор не применяется', () => {
  const { battle, rng } = makeBattle({ enemies: [{ ...DRONE, x: 1.5, facing: Math.PI / 2 }] });
  const view = battle.forecast('noa', 'drone1');
  const baseMod = HERO.attrs.reflex + COMBAT.weapons.pulserifle.acc;
  const factor = resistFactor('drone', 'none', COMBAT.weapons.pulserifle.damageType) * RULES.rearMultiplier;
  assert.equal(view.rearAttack, true);
  assert.equal(view.pointBlankMod, 0);
  assert.equal(view.mod, baseMod);
  assert.equal(view.hitFaces, 21 - (view.dc - view.mod));
  assert.equal(view.damageMin, damageOf(2, 0, factor));
  assert.equal(view.damageMax, damageOf(12, 0, factor, true));
  rng.push(d20(view.dc - baseMod - 1), d20(RULES.critRoll), dN(6, 6), dN(6, 6));
  const miss = battle.attack('noa', 'drone1');
  assert.equal(miss.hit, false);
  assert.equal(miss.total, miss.roll + view.mod);
  assert.equal(battle.unit('noa').facing, Math.PI / 2);
  const hit = battle.attack('noa', 'drone1');
  assert.equal(hit.crit, true);
  assert.equal(hit.total, hit.roll + view.mod);
  assert.equal(hit.damage, view.damageMax);
  const entry = battle.log().find(e => e.text.startsWith('d20='));
  for (const key of ['rearAttack', 'rearMultiplier', 'pointBlankMod']) {
    assert.equal(hit[key], view[key]);
    assert.equal(entry[key], view[key]);
  }
  const copy = makeBattle().battle;
  assert.ok(copy.restore(battle.snapshot()));
  assert.equal(copy.unit('noa').facing, Math.PI / 2);
  assert.deepEqual(copy.log(), battle.log());
});

test('штраф в упор касается стрелкового оружия на дистанции одной клетки', () => {
  const close = { ...DRONE, x: 1.5 };
  for (const [weapon, enemy, mod] of [
    ['pulserifle', close, RULES.pointBlankMod], ['glasshot', close, RULES.pointBlankMod],
    ['cfsting', close, 0], ['irlash', close, 0],
    ['pulserifle', { ...close, z: 1.5 }, 0], ['pulserifle', { ...close, x: 2.5 }, 0]
  ]) {
    const actor = { ...HERO, weapons: { handR: weapon } };
    const { battle } = makeBattle({ party: [actor], enemies: [enemy] });
    assert.equal(battle.forecast('noa', 'drone1').pointBlankMod, mod, weapon);
  }
  /* штраф входит в попадание, но не в урон: та же цель и оружие на разной дистанции */
  const near = makeBattle({ enemies: [close] }).battle.forecast('noa', 'drone1');
  const far = makeBattle().battle.forecast('noa', 'drone1');
  assert.equal(near.pointBlankMod, RULES.pointBlankMod);
  assert.equal(near.mod, far.mod + RULES.pointBlankMod);
  assert.ok(near.hitChance < far.hitChance, 'штраф не уменьшил шанс попадания');
  assert.equal(near.damageMin, far.damageMin);
  assert.equal(near.damageMax, far.damageMax);
  const { battle } = makeBattle({ enemies: [close] });
  assert.equal(battle.forecast('noa', 'drone1', { ability: 'assault_melee' }).pointBlankMod, 0);
  assert.equal(battleShotIsMelee(HERO, 'pulserifle', 'assault_melee', COMBAT, RULES.gridCellM), true);
  assert.equal(battleReachOf(HERO, { ability: 'assault_melee' }, COMBAT), COMBAT.abilities.assault_melee.range);
  assert.equal(makeBattle().battle.useAbility('noa', 'assault_melee', 'drone1').error, 'range');
});

test('оружие врагов, броня героя и направление атаки используют те же модификаторы', () => {
  const party = [{ ...HERO, initiative: 0, facing: -Math.PI / 2 }];
  const { battle, rng } = makeBattle({ party, enemies: [{ ...DRONE, x: 1.5 }] });
  const view = battle.forecast('drone1', 'noa');
  assert.equal(view.rearAttack, true);
  assert.equal(view.pointBlankMod, 0, 'в спину штраф в упор не применяется');
  assert.equal(view.mod, COMBAT.enemies.drone.attrs.reflex + COMBAT.enemies.drone.acc);
  rng.push(d20(18), dN(6, 6));
  const shot = battle.attack('drone1', 'noa');
  assert.equal(shot.hit, true);
  assert.equal(shot.total, 18 + view.mod);
  assert.equal(shot.damage, damageOf(6, COMBAT.armors.cfvest.dr, view.resist * RULES.rearMultiplier));
  assert.ok(shot.breakdown.some(line => line.includes('rear ' + RULES.rearMultiplier)),
    'в разбивке урона нет множителя тыла');
  assert.equal(battle.unit('drone1').facing, -Math.PI / 2);
  const beast = makeBattle({ party, enemies: [{ ...DRONE, enemy: 'beast', x: 1.5 }] }).battle;
  assert.equal(beast.forecast('drone1', 'noa').pointBlankMod, 0);
});

test('полное и частичное укрытия согласованы с прогнозом, обходом и броском', () => {
  for (const cover of ['half', 'full']) {
    const { battle, rng } = makeBattle({ covers: [{ ...BOX_NEAR, cover }], enemies: [{ ...DRONE, facing: Math.PI / 2 }] });
    const view = battle.forecast('noa', 'drone1');
    const enemyCell = cellAtPoint(battle.grid, DRONE.x, DRONE.z);
    assert.equal(view.cover, cover);
    assert.equal(view.canAttack, true);
    assert.equal(view.rearAttack, true);
    assert.equal(view.dc, RULES.hitBase + (cover === 'half' ? RULES.coverHalf : RULES.coverFull) - RULES.flankBonus);
    assert.equal(coverAtCellFor(battle.grid, enemyCell, HERO), cover);
    rng.push(d20(18), dN(4, 6), dN(4, 6));
    const shot = battle.attack('noa', 'drone1');
    assert.equal(shot.cover, cover);
    assert.equal(shot.dc, view.dc);
    assert.equal(shot.damage, damageOf(8, 0, view.resist * RULES.rearMultiplier));
    const blocked = cellAtPoint(battle.grid, BOX_NEAR.x, BOX_NEAR.z);
    assert.equal(battle.grid.blocked[blocked.j * battle.grid.w + blocked.i], 1);
    const detour = makeBattle({ covers: [{ ...WALL_MID, cover }] }).battle;
    const walk = detour.moveTo('noa', 4.5, 0.5);
    assert.ok(walk.ok, walk.error);
    assert.ok(walk.cost > 4 * RULES.apPerMeter);
    const last = walk.path.at(-1), prev = walk.path.at(-2);
    assert.equal(detour.unit('noa').facing, Math.atan2(last.x - prev.x, last.z - prev.z));
  }
});

test('стена на прямой: атака запрещена — ok false, ошибка no-los, AP и HP целы', () => {
  const { battle } = makeBattle({ walls: [WALL_MID] });
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), false,
    'стена не закрыла линию видимости');
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-los');
  assert.equal(hero.ap, RULES.apPerTurn, 'запрет списал ОД');
  assert.equal(drone.hp, COMBAT.enemies.drone.hp, 'запрет нанёс урон');
});

test('укрытие видимость не режет: атака через ящик проходит, укрытие в DC', () => {
  const { battle, rng } = makeBattle({ covers: [BOX_NEAR] });
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), true,
    'ящик зря перекрыл видимость');
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.los, true);
  assert.equal(forecast.canAttack, true);
  assert.equal(forecast.cover, 'full');
  assert.equal(forecast.dc, RULES.hitBase + RULES.coverFull);

  rng.push(d20(RULES.critRoll)); /* крит попадает всегда: важен не бросок, а DC */
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.ok, true, String(result.error));
  assert.equal(result.cover, 'full');
  assert.equal(result.dc, RULES.hitBase + RULES.coverFull);
});

test('цель на прямой без стен видна; стена в стороне линию не режет', () => {
  const open = makeBattle().battle;
  assert.equal(open.hasLineOfSight(0.5, 0.5, 5.5, 0.5), true);
  const openForecast = open.forecast('noa', 'drone1');
  assert.equal(openForecast.los, true);
  assert.equal(openForecast.canAttack, true);

  /* стена на той же линии z, но далеко в стороне (z = 5.5) */
  const aside = makeBattle({ walls: [{ x: 2.5, z: 5.5, w: 1, d: 1 }] }).battle;
  assert.equal(aside.hasLineOfSight(0.5, 0.5, 5.5, 0.5), true, 'стена в стороне закрыла вид');
  assert.equal(aside.forecast('noa', 'drone1').canAttack, true);
});

test('прогноз за стеной: los false, canAttack false', () => {
  const { battle } = makeBattle({ walls: [WALL_MID] });
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.ok, true, String(forecast.error));
  assert.equal(forecast.los, false);
  assert.equal(forecast.canAttack, false);
});

test('rules.losBlocksAttack false: сквозь стену снова видно и можно бить', () => {
  const { battle } = makeBattle({
    walls: [WALL_MID],
    rules: Object.assign({}, RULES, { losBlocksAttack: false })
  });
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.los, false, 'стена обязана быть на линии — иначе тест пустой');
  assert.equal(forecast.canAttack, true);
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.ok, true, String(result.error));
});

/* ── 5d. линия видимости: концевые клетки и ближний бой ─────────────────── */
/* Сетка комнаты центрирована (rect 20×20 от −10), поэтому индекс клетки
   считается от grid.x0/grid.z0, а не руками. */
function cellIndex(g, x, z) {
  return Math.floor((z - g.z0) / g.cell) * g.w + Math.floor((x - g.x0) / g.cell);
}

/* Дрон стоит вплотную к стене за спиной — модель цели задевает стену, но стена
   за целью, а не на линии выстрела. */
const WALL_BEHIND = { x: 6.5, z: 0.5, w: 1, d: 1 };
/* Одна клетка стены между героем (0.5, 0.5) и дроном (3.5, 0.5) */
const WALL_ONE = { x: 1.5, z: 0.5, w: 1, d: 1 };
/* Две клетки стены подряд на той же линии */
const WALL_TWO = [{ x: 1.5, z: 0.5, w: 1, d: 1 }, { x: 2.5, z: 0.5, w: 1, d: 1 }];

test('цель вплотную к стене за спиной видна: концевая клетка не проверяется', () => {
  const { battle } = makeBattle({ walls: [WALL_BEHIND] });
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  const grid = battle.grid;
  /* стена настоящая: иначе тест ничего не проверяет */
  assert.equal(grid.wallBlocked[cellIndex(grid, WALL_BEHIND.x, WALL_BEHIND.z)], 1,
    'стена не заняла клетку за целью');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), true,
    'стена за целью закрыла вид на цель вплотную к ней');
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.los, true);
  assert.equal(forecast.canAttack, true);
});

test('клетка стены между стрелком и целью на расстоянии 3 клетки: не видно', () => {
  const { battle } = makeBattle({
    walls: [WALL_ONE],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  });
  const grid = battle.grid;
  assert.equal(grid.wallBlocked[cellIndex(grid, WALL_ONE.x, WALL_ONE.z)], 1,
    'стена не встала между ними');
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), false,
    'стена между ними не закрыла вид');
  assert.equal(battle.forecast('noa', 'drone1').canAttack, false);
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.ok, false);
  assert.equal(result.error, 'no-los');
});

test('стрелок и цель в упор (≤ losMeleeCellsPardon клеток) через стену: видно', () => {
  /* та же стена между ними, но расстояние 2 клетки — правило прощает */
  const makeMelee = (extraRules) => makeBattle({
    walls: [WALL_ONE],
    rules: extraRules,
    enemies: [{ id: 'drone1', enemy: 'drone', x: 2.5, z: 0.5 }]
  }).battle;
  /* правило выключено — та же расстановка обязана быть невидимой: иначе тест пуст */
  const strict = makeMelee(Object.assign({}, RULES, { losMeleeCellsPardon: 0 }));
  const heroCell = strict.unit('noa');
  const droneCell = strict.unit('drone1');
  assert.equal(strict.hasLineOfSight(heroCell.x, heroCell.z, droneCell.x, droneCell.z), false,
    'без правила ближнего боя стена должна резать вид');

  const battle = makeMelee(RULES);
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(Math.hypot(drone.x - hero.x, drone.z - hero.z),
    RULES.losMeleeCellsPardon * battle.grid.cell, 'расстояние не равно порогу прощения');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), true,
    'losMeleeCellsPardon не простил выстрел в упор');
  assert.equal(battle.forecast('noa', 'drone1').los, true);
});

test('две клетки стены подряд на линии: не видно, порог прощения не помогает', () => {
  const { battle } = makeBattle({
    walls: WALL_TWO,
    enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  });
  const grid = battle.grid;
  assert.equal(grid.wallBlocked[cellIndex(grid, WALL_TWO[0].x, WALL_TWO[0].z)], 1);
  assert.equal(grid.wallBlocked[cellIndex(grid, WALL_TWO[1].x, WALL_TWO[1].z)], 1,
    'вторая стена не встала на линию');
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(battle.hasLineOfSight(hero.x, hero.z, drone.x, drone.z), false,
    'две клетки стены подряд пропустили взгляд');
  assert.equal(battle.forecast('noa', 'drone1').canAttack, false);
});

test('способность в врага требует видимости, на себя — нет', () => {
  const { battle } = makeBattle({ walls: [WALL_MID] });
  const refused = battle.useAbility('noa', 'assault_suppress', 'drone1');
  assert.equal(refused.ok, false);
  assert.equal(refused.error, 'no-los');

  /* self-цель стену не замечает: правило видимости к ней не относится */
  const selfTarget = battle.useAbility('noa', 'assault_charge', 'noa');
  assert.equal(selfTarget.ok, true, String(selfTarget.error));
});

test('код ошибки no-los переводится: ключ combat.err_no_los есть в словаре', () => {
  assert.equal(typeof RU['combat.err_no_los'], 'string', 'в словаре нет combat.err_no_los');
  assert.ok(RU['combat.err_no_los'].length > 0);
});

/* ── 5b. юниты в центрах клеток ─────────────────────────────────────────── */
test('юниты стоят в центрах клеток: соседняя клетка — ровно gridCellM метров', () => {
  /* модели пришли не из центра: герой 0.58, дрон 1.42 — это соседние клетки */
  const hero = Object.assign({}, HERO, {
    x: 0.58, z: 0.42, weapons: { handL: null, handR: 'cfsting' }, abilities: []
  });
  const { battle } = makeBattle({
    party: [hero],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 1.42, z: 0.58 }]
  });
  const me = battle.unit('noa');
  const drone = battle.unit('drone1');
  assert.equal(me.x, 0.5);
  assert.equal(me.z, 0.5);
  assert.equal(drone.x, 1.5);
  assert.equal(drone.z, 0.5);
  assert.equal(Math.hypot(drone.x - me.x, drone.z - me.z), RULES.gridCellM);
  /* меч бьёт на 1 м — соседняя клетка достаётся */
  const shot = battle.attack('noa', 'drone1');
  assert.equal(shot.ok, true, String(shot.error));
});

/* ── 6. крит и pierce ───────────────────────────────────────────────────── */
test('крит на critRoll: попадание и урон ×critMultiplier', () => {
  const { battle, rng } = makeBattle({
    enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5, overrides: { hp: 30 } }]
  });
  rng.push(d20(RULES.critRoll), dN(6, 6), dN(6, 6));
  const result = battle.attack('noa', 'drone1');
  assert.equal(result.crit, true);
  assert.equal(result.hit, true);
  /* 2d6 = 12, dr 0, крит ×critMultiplier; множитель resist — дрон kinetic × броня none */
  const factor = resistFactor('drone', 'none', COMBAT.weapons.pulserifle.damageType);
  const expectedDamage = damageOf(12, 0, factor, true);
  assert.equal(result.damage, expectedDamage);
  assert.equal(result.targetHp, 30 - expectedDamage);
});

test('pierce игнорирует укрытие цели, dr брони остаётся', () => {
  /* Ожидание и расстановка изменились: irlash в assets/data/combat.json стал
     ближним (band melee, range 2), а не дальним на 10 м. С прежних 0.5 м им
     не достать — ядро отвечает 'range', поэтому второй герой стоит в клетке
     (3, 0): ровно 2 м до дрона, то есть на границе дальности. */
  const heroPierce = Object.assign({}, HERO, {
    id: 'irl', initiative: 9, weapons: { handL: null, handR: 'irlash' },
    attrs: { body: 2, reflex: 2, tech: 2, perception: 2, charisma: 2, will: 2 },
    x: 3.5, z: 0.5
  });
  /* ящик в клетке (4, 0) — вплотную к дрону на линии выстрела: полное укрытие */
  const box = { x: 4.5, z: 0.5, w: 1, d: 1 };
  const { battle, rng } = makeBattle({
    party: [HERO, heroPierce],
    covers: [box],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5, overrides: { hp: 60, armor: 'riotvest' } }]
  });
  const armor = COMBAT.armors.riotvest;

  const plainForecast = battle.forecast('noa', 'drone1');
  assert.ok(plainForecast.dcParts.cover > 0, 'обычный выстрел — укрытие в DC');
  assert.equal(plainForecast.dr, armor.dr);
  assert.equal(plainForecast.pierce, false);

  /* первый герой: 2d6 = 8, dr брони съедает 2; resist дрона kinetic × riotvest kinetic */
  const plainFactor = resistFactor('drone', 'riotvest', COMBAT.weapons.pulserifle.damageType);
  const piercedFactor = resistFactor('drone', 'riotvest', COMBAT.weapons.irlash.damageType);
  rng.push(d20(15), dN(4, 6), dN(4, 6));
  const plain = battle.attack('noa', 'drone1');
  assert.equal(plain.hit, true);
  assert.equal(plain.damage, damageOf(8, armor.dr, plainFactor));

  battle.nextTurn();
  const pierceForecast = battle.forecast('irl', 'drone1');
  assert.equal(pierceForecast.pierce, true);
  assert.equal(pierceForecast.dcParts.cover, 0, 'pierce снимает укрытие');
  assert.equal(pierceForecast.dr, armor.dr, 'pierce не обнуляет dr брони');

  /* второй герой с pierce: 1d10 = 8 + bonus оружия, dr брони вычитается */
  rng.push(d20(15), dN(8, 10));
  const pierced = battle.attack('irl', 'drone1');
  assert.equal(pierced.hit, true, String(pierced.error));
  assert.equal(pierced.damage, damageOf(8 + COMBAT.weapons.irlash.bonus, armor.dr, piercedFactor));
});

/* ── 7. прогноз ─────────────────────────────────────────────────────────── */
test('forecast: не бросает кости и совпадает со средним по броскам', () => {
  const quiet = makeBattle();
  const callsBefore = quiet.rng.calls;
  const forecast = quiet.battle.forecast('noa', 'drone1');
  assert.equal(quiet.rng.calls, callsBefore, 'прогноз потратил бросок');

  /* Ожидание изменилось: acc pulserifle в assets/data/combat.json вырос 1 → 2,
     мод попадания стал 5, dc = 12 → попадают грани 7..20, то есть 14 из 20
     (70%), а не 13 из 20. Число граней считаем из данных, чтобы тест проверял
     формулу попадания, а не подгонял 65 под фактическое 70.
     Провал (fumbleRoll = 1) и крит (critRoll = 20) в этих гранях уже учтены:
     грань 1 в диапазон не входит, грань 20 входит всегда. */
  const mod = HERO.attrs.reflex + COMBAT.weapons.pulserifle.acc;
  const hitFaces = 20 - (RULES.hitBase - mod) + 1;
  assert.equal(forecast.hitFaces, hitFaces);
  assert.equal(forecast.hitChance, (hitFaces / 20) * 100);
  assert.equal(forecast.cover, 'none');
  assert.equal(forecast.flanked, false);
  /* 2d6: min 2, max 12; множитель resist (дрон kinetic × броня none) входит в
     damageFrom; крит ×critMultiplier — максимум крита */
  const kinetic = resistFactor('drone', 'none', COMBAT.weapons.pulserifle.damageType);
  assert.equal(forecast.damageType, COMBAT.weapons.pulserifle.damageType);
  assert.equal(forecast.damageMin, damageOf(2, 0, kinetic));
  assert.equal(forecast.damageMax, damageOf(12, 0, kinetic, true));
  /* средний урон за попадание: обычная грань — середина min..max, критовая
     (одна из hitFaces) — середина min×critMultiplier..max */
  const plainAvg = (forecast.damageMin + forecast.damageMax / RULES.critMultiplier) / 2;
  const critAvg = (forecast.damageMin * RULES.critMultiplier + forecast.damageMax) / 2;
  const expectedAvg = ((hitFaces - 1) * plainAvg + critAvg) / hitFaces;
  assert.ok(Math.abs(forecast.damageAvg - expectedAvg) < 1e-9,
    'средний урон за попадание посчитан неверно: ' + forecast.damageAvg);

  /* тот же бой, но с настоящим потоком: частота и средние должны сойтись */
  const sim = makeBattle({ rng: mulberry32(7) });
  const target = sim.battle.unit('drone1');
  const N = 6000;
  let hits = 0;
  let damageSum = 0;
  let damageMin = Infinity;
  let damageMax = 0;
  for (let i = 0; i < N; i++) {
    target.hp = target.maxHp;
    target.dead = false;
    target.downed = false;
    /* атака стоит rules.attackAp — на 6000 ударов очков не напасёшься */
    sim.battle.unit('noa').ap = 1000;
    const shot = sim.battle.attack('noa', 'drone1');
    assert.equal(shot.ok, true);
    if (!shot.hit) continue;
    hits += 1;
    damageSum += shot.damage;
    if (shot.damage < damageMin) damageMin = shot.damage;
    if (shot.damage > damageMax) damageMax = shot.damage;
  }
  const chance = sim.battle.forecast('noa', 'drone1').hitChance;
  assert.ok(Math.abs((hits / N) * 100 - chance) < 1.5,
    'частота попаданий ' + ((hits / N) * 100).toFixed(2) + ' против прогноза ' + chance);
  /* прогноз берёт середину min..max на грань; при resist с округлением
     (round(2d6 × 0.5)) это чуть расходится с истинным средним — допуск 0.5 */
  assert.ok(Math.abs(damageSum / hits - forecast.damageAvg) < 0.5,
    'средний урон по броскам ' + (damageSum / hits).toFixed(2) + ' против прогноза ' + forecast.damageAvg);
  assert.equal(damageMin, forecast.damageMin);
  assert.equal(damageMax, forecast.damageMax);
});

/* ── 8. способности ─────────────────────────────────────────────────────── */
test('способность с кулдауном не срабатывает второй раз', () => {
  const medic = Object.assign({}, HERO, { id: 'med', initiative: 10, x: 0.5, z: 0.5 });
  const patient = Object.assign({}, HERO, {
    id: 'pat', initiative: 9, hp: 10, maxHp: 40, x: 1.5, z: 0.5,
    weapons: { handL: null, handR: null }
  });
  const { battle, rng } = makeBattle({ party: [medic, patient] });
  rng.push(dN(5, 8));
  const first = battle.useAbility('med', 'medic_heal', 'pat');
  assert.equal(first.ok, true, String(first.error));
  assert.equal(battle.unit('pat').hp, 18);
  assert.equal(battle.unit('med').ap, RULES.apPerTurn - COMBAT.abilities.medic_heal.ap);
  assert.equal(battle.unit('med').cooldowns.medic_heal, COMBAT.abilities.medic_heal.cooldown);

  const apAfterFirst = battle.unit('med').ap;
  const second = battle.useAbility('med', 'medic_heal', 'pat');
  assert.equal(second.ok, false);
  assert.equal(second.error, 'cooldown');
  assert.equal(battle.unit('med').ap, apAfterFirst, 'отказ потратил AP');
  assert.equal(battle.unit('pat').hp, 18);

  /* requiresItem: без аптечки лечение не проходит */
  const bare = makeBattle({ party: [Object.assign({}, medic, { items: {} }), patient] });
  const noItem = bare.battle.useAbility('med', 'medic_heal', 'pat');
  assert.equal(noItem.ok, true); // The class heal does not consume a medkit.
});

test('requiresStill блокирует прицеливание после движения', () => {
  const { battle, rng } = makeBattle();
  const moved = battle.moveTo('noa', 1.5, 0.5);
  assert.equal(moved.ok, true, String(moved.error));
  const apAfterMove = battle.unit('noa').ap;

  const blocked = battle.attack('noa', 'drone1', { ability: 'marksman_aim' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'moved');
  assert.equal(battle.unit('noa').ap, apAfterMove, 'отказ требует AP');

  /* с места та же способность проходит: попадание = d20 + reflex + acc оружия
     + acc способности. Слагаемые — из данных: acc pulserifle вырос 1 → 2,
     поэтому прежнее 14 (под acc 1) больше не верно. */
  const fresh = makeBattle();
  fresh.rng.push(d20(8), dN(3, 6), dN(3, 6));
  const shot = fresh.battle.attack('noa', 'drone1', { ability: 'marksman_aim' });
  assert.equal(shot.ok, true, String(shot.error));
  assert.equal(shot.hit, true);
  const aimAcc = COMBAT.abilities.marksman_aim.effect.acc;
  assert.equal(shot.total, 8 + HERO.attrs.perception + COMBAT.weapons.pulserifle.acc + aimAcc);
  assert.equal(fresh.battle.unit('noa').ap, RULES.apPerTurn - COMBAT.abilities.marksman_aim.ap);
});

test('прицел из слота движка стреляет с модификаторами прогноза, без LOS не расходует ОД', () => {
  const id = 'marksman_aim', def = COMBAT.abilities[id];
  const selection = { kind: 'ability', id };
  const { battle, rng } = makeBattle({ enemies: [{ ...DRONE, x: 1.5, facing: Math.PI / 2 }] });
  const forecast = battle.forecast('noa', 'drone1', battleForecastOptions(selection));
  assert.equal(forecast.pointBlankMod, 0, 'в спину штраф в упор не применяется');
  assert.equal(forecast.mod, HERO.attrs.perception + COMBAT.weapons.pulserifle.acc + def.effect.acc);
  const before = battle.unit('noa').ap, hp = battle.unit('drone1').hp;
  const calls = rng.calls;
  rng.push(d20(16), dN(5, 6), dN(5, 6));
  const shot = battle.useAbility('noa', selection.id, 'drone1');
  assert.ok(shot.hit);
  assert.equal(shot.ability, selection.id);
  assert.equal(shot.total, 16 + forecast.mod);
  assert.equal(shot.damage, damageOf(10, 0, forecast.resist * RULES.rearMultiplier));
  assert.equal(battle.unit('drone1').hp, hp - shot.damage);
  assert.equal(battle.unit('noa').ap, before - def.ap);
  assert.equal(rng.calls - calls, 3);
  const blocked = makeBattle({ walls: [WALL_MID] });
  const quiet = blocked.rng.calls;
  assert.equal(blocked.battle.useAbility('noa', selection.id, 'drone1').error, 'no-los');
  assert.equal(blocked.battle.unit('noa').ap, before);
  assert.equal(blocked.battle.unit('noa').facing, null);
  assert.equal(blocked.rng.calls, quiet);
});

test('подавление: suppressed даёт −acc и реакцию, но не блокирует движение', () => {
  const { battle, rng } = makeBattle();
  const apBefore = battle.unit('noa').ap;
  const used = battle.useAbility('noa', 'assault_suppress', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  assert.equal(battle.unit('noa').ap, apBefore - COMBAT.abilities.assault_suppress.ap);
  const suppressed = battle.unit('drone1').statuses.find(s => s.id === 'suppressed');
  assert.ok(suppressed, 'статус suppressed не наложен');
  assert.equal(suppressed.source, 'noa');
  assert.equal(used.hit, true);
  const missed = makeBattle();
  missed.rng.push(d20(RULES.fumbleRoll));
  assert.equal(missed.battle.useAbility('noa', 'assault_suppress', 'drone1').hit, false);
  assert.equal(missed.battle.unit('drone1').statuses.length, 0);

  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  /* атакует подавленный: штраф статуса входит в модификатор */
  const forecast = battle.forecast('drone1', 'noa');
  assert.equal(forecast.mod, COMBAT.enemies.drone.attrs.reflex + COMBAT.enemies.drone.acc + COMBAT.statuses.suppressed.acc);
  /* движение не запрещено, но провоцирует реакцию наблюдателя */
  const hp = battle.unit('drone1').hp;
  rng.push(d20(20), dN(4, 6), dN(4, 6));
  const move = battle.moveTo('drone1', 3.5, 0.5);
  assert.equal(move.ok, true, String(move.error));
  assert.ok(battle.unit('drone1').hp < hp, 'реакция на движение не сработала');
});

test('прогноз отдаёт действующие статусы цели для карточки противника', () => {
  const { battle } = makeBattle();
  const drone = battle.unit('drone1');
  drone.statuses.push({ id: 'marked', turns: 2 }, { id: 'pinned', turns: 0 });
  assert.deepEqual(battle.forecast('noa', 'drone1').statuses, [{ id: 'marked', turns: 2 }],
    'истёкший статус попал в карточку');
  drone.statuses[0].turns = 1;
  assert.deepEqual(battle.forecast('noa', 'drone1').statuses, [{ id: 'marked', turns: 1 }]);
  drone.statuses = [];
  assert.deepEqual(battle.forecast('noa', 'drone1').statuses, []);
});

/* ── барки боя ─────────────────────────────────────────────────────────── */
test('барки: важное перебивает бытовое, в журнале одна реплика юнита за ход', () => {
  const { battle, rng } = makeBattle();
  const drone = battle.unit('drone1');
  drone.hp = 10;
  drone.maxHp = 100;
  rng.push(d20(15), dN(2, 6), dN(2, 6), d20(15), dN(2, 6), dN(2, 6));
  battle.attack('noa', 'drone1');
  battle.attack('noa', 'drone1');
  const own = battle.log().filter(e => e.text.startsWith('bark: drone1 '));
  assert.equal(own.length, 1, JSON.stringify(own.map(e => e.text)));
  assert.equal(own[0].text, 'bark: drone1 low', 'низкое HP не перебило урон');
  /* реплика не встаёт в журнал раньше самой атаки */
  const texts = battle.log().map(e => e.text);
  const barkAt = texts.indexOf('bark: drone1 low');
  const firstHpAt = texts.findIndex((line) => line.startsWith('drone1: hp'));
  assert.ok(barkAt > firstHpAt, 'реплика стоит раньше атаки, которая её вызвала');
});

test('барки: добивание и падение союзника', () => {
  const { battle, rng } = makeBattle({
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5, overrides: { hp: 1 } },
      { id: 'drone2', enemy: 'drone', x: 6.5, z: 2.5 }
    ]
  });
  rng.push(d20(20), dN(6, 6), dN(6, 6));
  battle.attack('noa', 'drone1');
  const barks = battle.log().filter(e => e.text.startsWith('bark:')).map(e => e.text);
  assert.ok(barks.includes('bark: noa kill'), JSON.stringify(barks));
  assert.ok(barks.includes('bark: drone2 allyDown'), JSON.stringify(barks));
});

/* ── 9. падение и воскрешение ───────────────────────────────────────────── */
test('падение: HP 0 → downed, каждый свой ход −1, на нуле — мёртв', () => {
  const fragile = Object.assign({}, HERO, {
    id: 'noa', hp: 5, maxHp: 5, initiative: 0, weapons: { handL: null, handR: 'cfsting' }
  });
  const { battle, rng } = makeBattle({
    party: [fragile, {...HERO, id: 'survivor', initiative: -10, x: 1.5}],
    enemies: [{ id: 'renn1', enemy: 'renn', x: 5.5, z: 0.5 }]
  });
  assert.equal(battle.current().id, 'renn1');

  /* ренн: acc 2, def цели cfvest 1 → DC 13; 1d8+2 = 8, dr 1, resist cfvest
     (kinetic 0.75; у героя своего resist нет — множитель 1) */
  rng.push(d20(11), dN(6, 8));
  const shot = battle.attack('renn1', 'noa');
  assert.equal(shot.hit, true);
  const cfFactor = resistFactor(null, 'cfvest', RULES.defaultDamageType);
  assert.equal(shot.damage, damageOf(8, COMBAT.armors.cfvest.dr, cfFactor));
  const hero = battle.unit('noa');
  assert.equal(hero.downed, true);
  assert.equal(hero.hp, 0);
  const cell = cellAtPoint(battle.grid, hero.x, hero.z);
  assert.ok(battle.isCellOccupied(cell.i, cell.j), 'павший герой ещё занимает клетку');
  assert.equal(hero.downedTurns, RULES.downedTurns);
  assert.ok(battle.occupied().some(c => c.id === 'noa'), 'лежащего ещё можно поднять');

  /* слот лежащего тикает: следующий ход героя сокращает счётчик */
  assert.equal(battle.status(), 'ongoing', 'remaining standing ally can still revive');
  for(let i=0;i<RULES.downedTurns;i++){
    const before=hero.downedTurns;
    for(let j=0;j<4&&hero.downedTurns===before;j++)battle.nextTurn();
    assert.equal(hero.downedTurns,before-1);
  }
  assert.equal(hero.dead, true);
  assert.ok(!battle.occupied().some(c => c.id === 'noa'));
  assert.equal(battle.isCellOccupied(cell.i, cell.j), false, 'мёртвый герой занимает клетку');
  assert.equal(battle.status(), 'ongoing');
});

test('last playable hero downed ends battle immediately without advancing enemy turns', () => {
  const fragile = {...HERO, hp:1, maxHp:5, initiative:0};
  const {battle, rng}=makeBattle({party:[fragile],enemies:[{id:'renn1',enemy:'renn',x:5.5,z:.5}]});
  assert.equal(battle.current().id,'renn1');
  rng.push(d20(20),dN(8,8));
  const shot=battle.attack('renn1','noa');
  assert.equal(shot.ok,true);
  assert.equal(battle.unit('noa').downed,true);
  assert.equal(battle.unit('noa').dead,false);
  assert.equal(battle.status(),'defeat');
  const snapshot=battle.snapshot();
  assert.equal(battle.nextTurn().error,'over');
  assert.equal(battle.endTurn('renn1').error,'over');
  assert.equal(battle.attack('renn1','noa').error,'over');
  assert.deepEqual(battle.snapshot(),snapshot,'no extra actions or downed turn countdown');
});

test('last standing hero downed while an ally already fell immediately ends battle', () => {
  const {battle,rng}=makeBattle({party:[{...HERO,hp:0,initiative:0},
    {...HERO,id:'mate',hp:1,x:1.5,initiative:-1}],
    enemies:[{id:'renn1',enemy:'renn',x:5.5,z:.5}]});
  assert.equal(battle.status(),'ongoing');
  assert.equal(battle.current().id,'renn1');
  rng.push(d20(20),dN(8,8));
  assert.equal(battle.attack('renn1','mate').ok,true);
  assert.equal(battle.status(),'defeat');
  assert.equal(battle.unit('noa').downedTurns,RULES.downedTurns);
  assert.equal(battle.unit('mate').downedTurns,RULES.downedTurns);
});

test('last hero downed by start-turn damage stops nextTurn before another enemy starts', () => {
  const {battle}=makeBattle({party:[{...HERO,hp:1,initiative:0}],
    enemies:[{id:'renn1',enemy:'renn',x:5.5,z:.5}]});
  assert.equal(battle.current().id,'renn1');
  battle.unit('noa').statuses=[{id:'bleeding',turns:2}];
  battle.endTurn('renn1');
  const turn=battle.nextTurn();
  assert.equal(turn.ok,false);
  assert.equal(turn.status,'defeat');
  assert.equal(battle.current().id,'noa');
  assert.equal(battle.unit('noa').downed,true);
  assert.equal(battle.unit('renn1').ap,0,'enemy turn was not restarted');
});

test('all heroes already downed at battle construction do not start an enemy turn', () => {
  const {battle}=makeBattle({party:[{...HERO,hp:0,initiative:0}],
    enemies:[{id:'renn1',enemy:'renn',x:5.5,z:.5}]});
  assert.equal(battle.status(),'defeat');
  assert.equal(battle.unit('renn1').ap,0);
  assert.equal(battle.nextTurn().error,'over');
});


test('воскрешение: reviveAp AP, reviveHpPercent от максимума, только вплотную', () => {
  const medic = Object.assign({}, HERO, { id: 'med', initiative: 10, x: 0.5, z: 0.5 });
  const fallen = Object.assign({}, HERO, {
    id: 'pat', initiative: 9, x: 1.5, z: 0.5, weapons: { handL: null, handR: null }
  });
  const { battle } = makeBattle({ party: [medic, fallen] });
  assert.equal(battle.current().id, 'med');

  const patient = battle.unit('pat');
  patient.downed = true;
  patient.hp = 0;
  patient.downedTurns = RULES.downedTurns;

  /* далеко — отказ */
  patient.x = 5.5;
  const far = battle.revive('med', 'pat');
  assert.equal(far.ok, false);
  assert.equal(far.error, 'range');

  patient.x = 1.5;
  const revived = battle.revive('med', 'pat');
  assert.equal(revived.ok, true, String(revived.error));
  assert.equal(patient.downed, false);
  assert.equal(patient.hp, Math.round(patient.maxHp * RULES.reviveHpPercent / 100));
  assert.equal(patient.downedTurns, 0);
  assert.equal(battle.unit('med').ap, RULES.apPerTurn - RULES.reviveAp);
});

/* ── 10. итог боя и трофеи ──────────────────────────────────────────────── */
test('победа: все враги мертвы → victory; трофеи складываются по drop', () => {
  const { battle, rng } = makeBattle({
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5, overrides: { hp: 1 } },
      { id: 'drone2', enemy: 'drone', x: 6.5, z: 0.5, overrides: { hp: 1 } }
    ]
  });
  assert.equal(battle.status(), 'ongoing');

  rng.push(d20(15), dN(3, 6), dN(3, 6));
  const first = battle.attack('noa', 'drone1');
  assert.equal(first.targetHp, 0);
  assert.equal(battle.unit('drone1').dead, true);
  assert.equal(battle.status(), 'ongoing', 'бой закончился на первом враге');

  rng.push(d20(15), dN(3, 6), dN(3, 6));
  battle.attack('noa', 'drone2');
  assert.equal(battle.unit('drone2').dead, true);
  assert.equal(battle.status(), 'victory');
  assert.deepEqual(battle.loot(), [{ item: COMBAT.enemies.drone.drop, count: 2 }]);
});

/* ── 11. рывок, неизвестный эффект, область ─────────────────────────────── */
test('assault charge moves and damages enemies on the line', () => {
  const { battle } = makeBattle({ enemies: [
    { id: 'a', enemy: 'drone', x: 1.5, z: 0.5 },
    { id: 'b', enemy: 'drone', x: 3.5, z: 0.5 }
  ] });
  const hero = battle.unit('noa');
  const hp = [battle.unit('a').hp,battle.unit('b').hp];
  const used = battle.useAbility('noa', 'assault_charge','noa',{destination:{x:5.5,z:0.5}});
  assert.equal(used.ok,true,String(used.error));
  assert.equal(hero.x,5.5);
  assert.ok(battle.unit('a').hp<hp[0]); assert.ok(battle.unit('b').hp<hp[1]);
  assert.equal(hero.ap,RULES.apPerTurn-COMBAT.abilities.assault_charge.ap);
  assert.equal(hero.cooldowns.assault_charge,2);
});

test('неизвестный ядру эффект не списывает AP', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_unknown = Object.assign({}, COMBAT.abilities.marksman_overwatch, {
    effect: { teleport: true }
  });
  const marksman = Object.assign({}, HERO, { abilities: ['test_unknown'] });
  const { battle } = makeBattle({ party: [marksman], combat: data });
  const apBefore = battle.unit('noa').ap;
  const used = battle.useAbility('noa', 'test_unknown');
  assert.equal(used.ok, false);
  assert.equal(used.error, 'not-implemented');
  assert.equal(battle.unit('noa').ap, apBefore);
});

/* ── 11b. опорный огонь (overwatch) ─────────────────────────────────────── */
const OVERWATCH_ID = 'marksman_overwatch';
const OVERWATCH = COMBAT.abilities[OVERWATCH_ID];

test('overwatch: 3 ОД дают 2 выстрела реакции, статус снимается на нуле', () => {
  const marksman = Object.assign({}, HERO, { abilities: [OVERWATCH_ID, 'marksman_aim'] });
  const { battle, rng } = makeBattle({ party: [marksman] });
  const hero = battle.unit('noa');
  const drone = battle.unit('drone1');
  /* ровно 3 ОД: без «вложения остатка» проверяем снятие статуса на нуле */
  hero.ap = 3;
  const used = battle.useAbility('noa', OVERWATCH_ID);
  assert.equal(used.ok, true, String(used.error));
  assert.equal(hero.ap, 0, 'наблюдение не завершило ход');
  const status = hero.statuses.find(s => s.id === 'overwatch');
  assert.ok(status, 'статус overwatch не наложен');
  assert.equal(status.value, OVERWATCH.effect.charges, 'заряды не записаны');

  /* конец своего хода не снимает дежурство: turns = duration + 1 */
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  assert.ok(hero.statuses.some(s => s.id === 'overwatch'), 'overwatch снялся в конце своего хода');

  /* дрон движется — наблюдатель стреляет дважды: 15 + reflex 3 + acc 2 + 2 = 22 ≥ DC 12 */
  rng.push(d20(15), dN(4, 6), dN(4, 6), d20(15), dN(4, 6), dN(4, 6));
  assert.equal(battle.moveTo('drone1', 4.5, 0.5).ok, true);
  const events = battle.overwatchTrigger('drone1');
  assert.equal(events.length, 2, 'два выстрела реакции не случились');
  const factor = resistFactor('drone', 'none', COMBAT.weapons.pulserifle.damageType);
  const damage = damageOf(4 + 4, 0, factor);
  assert.equal(events[0].charges, 1);
  assert.equal(events[0].ended, false);
  assert.equal(events[1].charges, 0);
  assert.equal(events[1].ended, true);
  assert.equal(events[1].reaction, true);
  assert.equal(events[1].hit, true);
  assert.equal(drone.hp, COMBAT.enemies.drone.hp - 2 * damage);
  assert.equal(hero.statuses.some(s => s.id === 'overwatch'), false, 'статус не снялся на нуле зарядов');
  /* выстрел реакции не стоит ОД и не трогает кулдаун способности */
  assert.equal(hero.ap, 0);
  assert.equal(Number(hero.cooldowns[OVERWATCH_ID] || 0), OVERWATCH.cooldown);
  /* одна провокация за ход: второй вызов проверки ничего не добавляет */
  assert.deepEqual(battle.overwatchTrigger('drone1'), []);
});

test('overwatch: fixed two charges and cost three AP', () => {
  const { battle, rng } = makeBattle({party:[{...HERO,abilities:[OVERWATCH_ID]}]});
  const hero=battle.unit('noa');
  assert.equal(battle.useAbility('noa',OVERWATCH_ID).ok,true);
  assert.equal(hero.ap,RULES.apPerTurn-3);
  assert.equal(hero.statuses.find(s=>s.id==='overwatch').value,2);
  battle.nextTurn();
  rng.push(d20(15),dN(4,6),dN(4,6),d20(15),dN(4,6),dN(4,6));
  assert.equal(battle.moveTo('drone1',4.5,0.5).ok,true);
  assert.equal(battle.overwatchTrigger('drone1').length,2);
  assert.equal(hero.statuses.some(s=>s.id==='overwatch'),false);
});

test('overwatch: не стреляет вне LOS, вне дальности оружия и по своим', () => {
  const marksman = Object.assign({}, HERO, { abilities: [OVERWATCH_ID] });
  /* стена в клетке (12, 10) между героем (0.5, 0.5) и дроном (5.5, 0.5) */
  const wall = makeBattle({ party: [marksman], walls: [{ x: 2.5, z: 0.5, w: 1, d: 1 }] });
  const heroWall = wall.battle.unit('noa');
  assert.equal(wall.battle.useAbility('noa', OVERWATCH_ID).ok, true);
  wall.battle.nextTurn();
  assert.equal(wall.battle.current().id, 'drone1');
  assert.equal(wall.battle.moveTo('drone1', 4.5, 0.5).ok, true);
  assert.equal(wall.battle.hasLineOfSight(heroWall.x, heroWall.z,
    wall.battle.unit('drone1').x, wall.battle.unit('drone1').z), false, 'стена не закрыла вид — тест пуст');
  const wallCalls = wall.rng.calls;
  assert.deepEqual(wall.battle.overwatchTrigger('drone1'), [], 'выстрел сквозь стену');
  assert.equal(wall.rng.calls, wallCalls, 'отказ потратил бросок');
  assert.equal(heroWall.statuses.find(s => s.id === 'overwatch').value, OVERWATCH.effect.charges, 'отказ потратил заряд');

  /* длительность: дежурство держится до конца следующего своего хода */
  wall.battle.nextTurn();
  assert.equal(wall.battle.current().id, 'noa');
  assert.ok(heroWall.statuses.some(s => s.id === 'overwatch'), 'overwatch снялся раньше срока');
  wall.battle.nextTurn();
  assert.equal(wall.battle.current().id, 'drone1');
  assert.equal(heroWall.statuses.some(s => s.id === 'overwatch'), false, 'overwatch не снялся по turns');

  /* вне дальности оружия: герой и дрон в противоположных углах (≈25.5 м > range) */
  const far = makeBattle({
    party: [Object.assign({}, marksman, { x: -9.5, z: -9.5 })],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 9.5, z: 9.5 }]
  });
  const heroFar = far.battle.unit('noa');
  assert.equal(far.battle.useAbility('noa', OVERWATCH_ID).ok, true);
  far.battle.nextTurn();
  assert.equal(far.battle.current().id, 'drone1');
  assert.equal(far.battle.moveTo('drone1', 8.5, 8.5).ok, true);
  const farDrone = far.battle.unit('drone1');
  assert.ok(Math.hypot(farDrone.x - heroFar.x, farDrone.z - heroFar.z) > COMBAT.weapons.pulserifle.range,
    'цель в дальности оружия — тест пуст');
  const farCalls = far.rng.calls;
  assert.deepEqual(far.battle.overwatchTrigger('drone1'), [], 'выстрел вне дальности');
  assert.equal(far.rng.calls, farCalls, 'отказ потратил бросок');
  assert.equal(heroFar.statuses.find(s => s.id === 'overwatch').value, OVERWATCH.effect.charges, 'отказ потратил заряд');

  /* свой юнит реакции не вызывает: стрелок на опорном огне, союзник двигается */
  const ally = Object.assign({}, HERO, { id: 'ally', initiative: 9, x: 0.5, z: 1.5 });
  const own = makeBattle({ party: [marksman, ally] });
  const heroOwn = own.battle.unit('noa');
  assert.equal(own.battle.useAbility('noa', OVERWATCH_ID).ok, true);
  own.battle.nextTurn();
  assert.equal(own.battle.current().id, 'ally');
  assert.equal(own.battle.moveTo('ally', 1.5, 1.5).ok, true);
  const ownCalls = own.rng.calls;
  assert.deepEqual(own.battle.overwatchTrigger('ally'), [], 'выстрел по своему');
  assert.equal(own.rng.calls, ownCalls, 'отказ потратил бросок');
  assert.equal(heroOwn.statuses.find(s => s.id === 'overwatch').value, OVERWATCH.effect.charges, 'отказ потратил заряд');
});

test('overwatch: конус не стреляет сбоку, но ловит выход из сектора', () => {
  const setup = () => {
    const marksman = Object.assign({}, HERO, { abilities: [OVERWATCH_ID] });
    const { battle, rng } = makeBattle({ party: [marksman] });
    const used = battle.useAbility('noa', OVERWATCH_ID);
    assert.equal(used.ok, true, String(used.error));
    battle.nextTurn();
    return { battle, rng };
  };
  /* герой смотрит в −x, дрон сзади: движение вне сектора не провоцирует */
  const side = setup();
  side.battle.unit('noa').facing = -Math.PI / 2;
  assert.equal(side.battle.moveTo('drone1', 4.5, 0.5).ok, true);
  assert.deepEqual(side.battle.overwatchTrigger('drone1'), []);

  /* герой смотрит в +x: дрон был в секторе и ушёл в сторону — выход */
  const out = setup();
  out.battle.unit('noa').facing = Math.PI / 2;
  const movedOut = out.battle.moveTo('drone1', 3.5, 4.5);
  assert.equal(movedOut.ok, true, String(movedOut.error));
  out.rng.push(d20(15), dN(4, 6), dN(4, 6), d20(15), dN(4, 6), dN(4, 6));
  assert.equal(out.battle.overwatchTrigger('drone1').length, 2, 'выход из сектора не спровоцировал');
});

/* ── 11c. зона контроля ближника ─────────────────────────────────────────── */
test('зона контроля: уход из соседства провоцирует реакцию ближника', () => {
  const brawler = Object.assign({}, HERO, { weapons: { handL: null, handR: 'cfsting' } });
  const { battle, rng } = makeBattle({
    party: [brawler], enemies: [{ id: 'drone1', enemy: 'drone', x: 1.5, z: 0.5 }]
  });
  const drone = battle.unit('drone1');
  const hp = drone.hp;
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  rng.push(d20(20), dN(6, 6), dN(6, 6));
  assert.equal(battle.moveTo('drone1', 4.5, 0.5).ok, true);
  assert.ok(drone.hp < hp, 'реакция не нанесла урон');
});

test('зона контроля: атака рядом провоцирует ближника', () => {
  const { battle, rng } = makeBattle({
    enemies: [
      { id: 'beast1', enemy: 'beast', x: 1.5, z: 0.5 },
      { id: 'drone1', enemy: 'drone', x: 9.5, z: 0.5 }
    ]
  });
  const hero = battle.unit('noa');
  const hp = hero.hp;
  rng.push(d20(15), dN(4, 6), dN(4, 6), d20(20), dN(6, 8));
  assert.equal(battle.attack('noa', 'drone1').ok, true);
  assert.ok(hero.hp < hp, 'атака рядом не спровоцировала ближника');
});

test('зона контроля: одна реакция за раунд', () => {
  const brawler = Object.assign({}, HERO, { weapons: { handL: null, handR: 'cfsting' } });
  const { battle, rng } = makeBattle({
    party: [brawler],
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 1.5, z: 0.5 },
      { id: 'drone2', enemy: 'drone', x: 0.5, z: 1.5 }
    ]
  });
  const d1 = battle.unit('drone1'), d2 = battle.unit('drone2');
  const hp1 = d1.hp, hp2 = d2.hp;
  battle.nextTurn();
  const first = battle.current();
  rng.push(d20(20), dN(6, 6), dN(6, 6));
  assert.equal(battle.moveTo(first.id, first.id === 'drone1' ? 4.5 : 0.5,
    first.id === 'drone1' ? 0.5 : 4.5).ok, true);
  battle.nextTurn();
  const second = battle.current();
  assert.notEqual(second.id, first.id);
  assert.equal(battle.moveTo(second.id, second.id === 'drone1' ? 4.5 : 0.5,
    second.id === 'drone1' ? 0.5 : 4.5).ok, true);
  assert.equal([d1, d2].filter(d => d.hp < (d === d1 ? hp1 : hp2)).length, 1,
    'реакций больше одной за раунд');
});

test('зона контроля: оглушённый ближник не реагирует', () => {
  const brawler = Object.assign({}, HERO, { weapons: { handL: null, handR: 'cfsting' } });
  const { battle } = makeBattle({
    party: [brawler], enemies: [{ id: 'drone1', enemy: 'drone', x: 1.5, z: 0.5 }]
  });
  const drone = battle.unit('drone1');
  const hp = drone.hp;
  battle.unit('noa').statuses.push({ id: 'stunned', turns: 2 });
  battle.nextTurn();
  assert.equal(battle.moveTo('drone1', 4.5, 0.5).ok, true);
  assert.equal(drone.hp, hp);
});

test('адреналин: +2 ОД сразу и −2 в следующем ходу', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_adrenaline = {
    ap: 0, target: 'self', range: 0, effect: { status: 'adrenaline', duration: 1 }
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_adrenaline'] });
  const { battle } = makeBattle({ party: [hero], combat: data });
  const unit = battle.unit('noa');
  const apBefore = unit.ap;
  const used = battle.useAbility('noa', 'test_adrenaline', 'noa');
  assert.equal(used.ok, true, String(used.error));
  assert.equal(unit.ap, apBefore + COMBAT.statuses.adrenaline.apNow);
  battle.nextTurn();   /* дрон */
  battle.nextTurn();   /* снова герой, раунд 2 */
  assert.equal(unit.ap, RULES.apPerTurn + COMBAT.statuses.adrenaline.apNext);
});

test('провокация: источник статуса записывается', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_taunt = {
    ap: 0, target: 'enemy', range: 6, effect: { status: 'provoked', duration: 1 }
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_taunt'] });
  const { battle } = makeBattle({ party: [hero], combat: data });
  const used = battle.useAbility('noa', 'test_taunt', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  const provoked = battle.unit('drone1').statuses.find(s => s.id === 'provoked');
  assert.ok(provoked, 'статус провокации не наложен');
  assert.equal(provoked.source, 'noa');
});

test('адреналин класса: 0 ОД, +2 сразу, кулдаун 3', () => {
  const hero = Object.assign({}, HERO, { abilities: ['marksman_adrenaline'] });
  const { battle } = makeBattle({ party: [hero] });
  const unit = battle.unit('noa');
  const apBefore = unit.ap;
  const used = battle.useAbility('noa', 'marksman_adrenaline', 'noa');
  assert.equal(used.ok, true, String(used.error));
  assert.equal(unit.ap, apBefore + COMBAT.statuses.adrenaline.apNow);
  assert.equal(unit.cooldowns.marksman_adrenaline, COMBAT.abilities.marksman_adrenaline.cooldown);
});

test('голограмма-приманка: отдельная цель и не занимает клетку', () => {
  const hero = Object.assign({}, HERO, { abilities: ['engineer_holo'] });
  const { battle } = makeBattle({
    party: [hero], enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  });
  const used = battle.useAbility('noa', 'engineer_holo', 'noa');
  assert.equal(used.ok, true, String(used.error));
  const decoy = battle.units.find(u => u.kind === 'decoy');
  assert.ok(decoy, 'приманка не создана');
  assert.equal(decoy.side, battle.unit('noa').side);
  assert.ok(decoy.statuses.some(s => s.id === 'projection'));
  const cell = cellAtPoint(battle.grid, decoy.x, decoy.z);
  assert.equal(battle.isCellOccupied(cell.i, cell.j), false, 'приманка заняла клетку');
});

test('голограмма-приманка: принимает урон и исчезает по сроку', () => {
  const hero = Object.assign({}, HERO, { abilities: ['engineer_holo'] });
  const { battle, rng } = makeBattle({
    party: [hero], enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  });
  assert.equal(battle.useAbility('noa', 'engineer_holo', 'noa').ok, true);
  const decoy = battle.units.find(u => u.kind === 'decoy');
  const hp = decoy.hp;
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  rng.push(d20(20), dN(6, 6));
  const shot = battle.attack('drone1', decoy.id);
  assert.equal(shot.ok, true, String(shot.error));
  assert.ok(decoy.hp < hp, 'урон не прошёл в приманку');

  const second = makeBattle({
    party: [Object.assign({}, HERO, { abilities: ['engineer_holo'] })],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  }).battle;
  assert.equal(second.useAbility('noa', 'engineer_holo', 'noa').ok, true);
  const fading = second.units.find(u => u.kind === 'decoy');
  fading.expiresRound = second.round;
  second.nextTurn();
  assert.equal(fading.dead, true, 'приманка не исчезла по сроку');
});

test('голограмма ставится в выбранную соседнюю клетку', () => {
  const hero = Object.assign({}, HERO, { abilities: ['engineer_holo'] });
  const { battle } = makeBattle({
    party: [hero], enemies: [{ id: 'drone1', enemy: 'drone', x: 3.5, z: 0.5 }]
  });
  const cells = battle.chargeCells('noa', 'engineer_holo');
  assert.ok(cells.length > 0, 'нет клеток для голограммы');
  const far = { x: battle.grid.x0 + 5.5 * battle.grid.cell, z: battle.grid.z0 + 5.5 * battle.grid.cell };
  const bad = battle.useAbility('noa', 'engineer_holo', 'noa', { destination: far });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'range');
  const cell = cells[0];
  const centre = {
    x: battle.grid.x0 + (cell.i + 0.5) * battle.grid.cell,
    z: battle.grid.z0 + (cell.j + 0.5) * battle.grid.cell
  };
  const used = battle.useAbility('noa', 'engineer_holo', 'noa', { destination: centre });
  assert.equal(used.ok, true, String(used.error));
  const decoy = battle.units.find(u => u.kind === 'decoy');
  assert.ok(Math.hypot(decoy.x - centre.x, decoy.z - centre.z) < 1e-9, 'приманка не в выбранной клетке');
});

test('взлом: успех переворачивает сторону, истечение возвращает', () => {
  const engineer = Object.assign({}, HERO, {
    id: 'eng', initiative: 10, abilities: ['engineer_hack'],
    attrs: { ...HERO.attrs, tech: 6 }
  });
  const { battle, rng } = makeBattle({
    party: [engineer], enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 }]
  });
  const drone = battle.unit('drone1');
  const enemySide = drone.side;
  rng.push(d20(20));
  const used = battle.useAbility('eng', 'engineer_hack', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  assert.ok(drone.statuses.some(s => s.id === 'hacked'), 'нет статуса взлома');
  assert.equal(drone.side, battle.unit('eng').side);
  for (let i = 0; i < 8 && drone.statuses.some(s => s.id === 'hacked'); i += 1) battle.nextTurn();
  assert.equal(drone.side, enemySide, 'сторона не вернулась');
});

test('взлом: провал и органика сторону не меняют', () => {
  const engineer = Object.assign({}, HERO, {
    id: 'eng', initiative: 10, abilities: ['engineer_hack'],
    attrs: { ...HERO.attrs, tech: 6 }
  });
  const miss = makeBattle({
    party: [engineer], enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 }]
  });
  const drone = miss.battle.unit('drone1');
  const enemySide = drone.side;
  miss.rng.push(d20(1));
  assert.equal(miss.battle.useAbility('eng', 'engineer_hack', 'drone1').ok, true);
  assert.equal(drone.statuses.some(s => s.id === 'hacked'), false);
  assert.equal(drone.side, enemySide);

  const organic = makeBattle({
    party: [engineer], enemies: [{ id: 'beast1', enemy: 'beast', x: 3.5, z: 0.5 }]
  }).battle;
  assert.equal(organic.useAbility('eng', 'engineer_hack', 'beast1').ok, true);
  assert.equal(organic.unit('beast1').statuses.some(s => s.id === 'hacked'), false);
});

test('переносное укрытие: ставится, блокирует, разрушается и освобождает клетку', () => {
  const engineer = Object.assign({}, HERO, { abilities: ['engineer_barricade'] });
  const { battle } = makeBattle({
    party: [engineer], enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 }]
  });
  const cells = battle.chargeCells('noa', 'engineer_barricade');
  assert.ok(cells.length > 0, 'нет клеток для укрытия');
  const cell = cells[0];
  const centre = {
    x: battle.grid.x0 + (cell.i + 0.5) * battle.grid.cell,
    z: battle.grid.z0 + (cell.j + 0.5) * battle.grid.cell
  };
  const used = battle.useAbility('noa', 'engineer_barricade', 'noa', { destination: centre });
  assert.equal(used.ok, true, String(used.error));
  const cover = battle.portableCovers()[0];
  assert.ok(cover, 'укрытие не создано');
  const index = cell.j * battle.grid.w + cell.i;
  assert.equal(battle.grid.blocked[index], 1, 'клетка укрытия не заблокирована');
  battle.damageCover(cover, cover.maxHp + cover.dr, []);
  assert.equal(battle.portableCovers().length, 0, 'укрытие не разрушилось');
  assert.equal(battle.grid.blocked[index], 0, 'клетка не освободилась');
});

test('подавление: действие подавленного провоцирует одну реакцию наблюдателя', () => {
  const { battle, rng } = makeBattle();
  const drone = battle.unit('drone1');
  drone.statuses.push({ id: 'suppressed', turns: 1, source: 'noa' });
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  const hp = drone.hp;
  /* атака дрона: d20 + 1d6; затем реакция героя: d20 + 2d6 */
  rng.push(d20(15), dN(4, 6), d20(20), dN(4, 6), dN(4, 6));
  assert.equal(battle.attack('drone1', 'noa').ok, true);
  assert.ok(drone.hp < hp, 'реакция не нанесла урон');
  assert.equal(drone.statuses.some(s => s.id === 'suppressed'), false, 'статус не снят');

  const hp2 = drone.hp;
  rng.push(d20(15), dN(4, 6));
  assert.equal(battle.attack('drone1', 'noa').ok, true);
  assert.equal(drone.hp, hp2, 'реакция повторилась');
});

test('стена на границе клеток всё равно блокирует путь', () => {
  const { battle } = makeBattle({
    party: [Object.assign({}, HERO, { x: -9.5, z: 0.5 })],
    walls: [{ x: -8, z: 0, w: 0.2, d: 20 }]
  });
  const cell = cellAtPoint(battle.grid, -8, 0);
  const index = cell.j * battle.grid.w + cell.i;
  assert.equal(battle.grid.blocked[index], 1, 'тонкая стена на границе не попала в сетку');
  assert.equal(battle.grid.wallBlocked[index], 1, 'стена не закрыла видимость');
  assert.equal(battle.moveTo('noa', -6, 0.5).ok, false, 'герой прошёл сквозь стену');
});

test('толчок: цель отлетает, при стене останавливается и дезориентируется', () => {
  const open = makeBattle({
    party: [Object.assign({}, HERO, { abilities: ['shove'] })],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 1.5, z: 0.5 }]
  });
  open.rng.push(d20(15), dN(4, 4), dN(4, 4));
  const used = open.battle.useAbility('noa', 'shove', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  assert.ok(used.breakdown.some(line => line.includes('pushed')), JSON.stringify(used.breakdown));
  const drone = open.battle.unit('drone1');
  assert.equal(drone.x, 3.5, 'цель не отлетела на 2 клетки');
  assert.equal(drone.statuses.some(s => s.id === 'disoriented'), false,
    'дезориентация без столкновения');

  const wall = makeBattle({
    party: [Object.assign({}, HERO, { abilities: ['shove'] })],
    enemies: [{ id: 'drone1', enemy: 'drone', x: 1.5, z: 0.5 }],
    walls: [{ x: 2.5, z: 0.5, w: 1, d: 1 }]
  });
  wall.rng.push(d20(15), dN(4, 4), dN(4, 4));
  assert.equal(wall.battle.useAbility('noa', 'shove', 'drone1').ok, true);
  const blocked = wall.battle.unit('drone1');
  assert.equal(blocked.x, 1.5, 'цель прошла сквозь стену');
  assert.ok(blocked.statuses.some(s => s.id === 'disoriented'), 'нет дезориентации при столкновении');
});

test('реакция на толчок игнорирует укрытие', () => {
  /* укрытие вплотную к цели: только тогда оно вообще считается */
  const { battle } = makeBattle({ covers: [{ x: 4.5, z: 0.5, w: 1, d: 1, cover: 'full' }] });
  const normal = battle.forecast('noa', 'drone1');
  const ignored = battle.forecast('noa', 'drone1', { ignoreCover: true });
  assert.ok(normal.dcParts.cover > 0, 'укрытие не попало в DC');
  assert.equal(ignored.dcParts.cover, 0, 'укрытие не снято');
});

test('область: ЭМИ бьёт всех врагов в радиусе area от цели, дальних не трогает', () => {
  const engineer = Object.assign({}, HERO, {
    id: 'eng', initiative: 10, abilities: ['engineer_emp', 'engineer_hack']
  });
  const { battle, rng } = makeBattle({
    party: [engineer],
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 },
      { id: 'drone2', enemy: 'drone', x: 6.5, z: 0.5 },
      { id: 'drone3', enemy: 'drone', x: 15.5, z: 0.5 }
    ]
  });
  rng.push(dN(4, 6), dN(4, 6), dN(4, 6), dN(4, 6));
  const used = battle.useAbility('eng', 'engineer_emp', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  /* 2d6 = 8, тип tech из способности (оружие героя — kinetic): дрон tech 1.5 × броня none */
  const type = COMBAT.abilities.engineer_emp.effect.damageType;
  const expected = damageOf(4 + 4, 0, resistFactor('drone', 'none', type));
  const hp = COMBAT.enemies.drone.hp;
  assert.equal(battle.unit('drone1').hp, hp - expected);
  assert.equal(battle.unit('drone2').hp, hp - expected, 'сосед в радиусе не задет');
  assert.equal(battle.unit('drone3').hp, hp, 'дальний враг задет');
  /* техника в радиусе оглушена, дальняя — нет */
  assert.ok(battle.unit('drone1').statuses.some(s => s.id === 'stunned'), 'дрон в эпицентре не оглушён');
  assert.ok(battle.unit('drone2').statuses.some(s => s.id === 'stunned'), 'дрон рядом не оглушён');
  assert.equal(battle.unit('drone3').statuses.some(s => s.id === 'stunned'), false, 'дальний дрон оглушён');
  assert.equal(battle.unit('eng').ap, RULES.apPerTurn - COMBAT.abilities.engineer_emp.ap);
});

test('ЭМИ: механике — оглушение и урон tech, органике — только урон; оглушённый теряет ход', () => {
  const engineer = Object.assign({}, HERO, { id: 'eng', initiative: 10, abilities: ['engineer_emp'] });
  const { battle, rng } = makeBattle({
    party: [engineer],
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 },
      { id: 'guard1', enemy: 'guard', x: 5.5, z: 1.5 }
    ]
  });
  rng.push(dN(4, 6), dN(4, 6), dN(4, 6), dN(4, 6));
  const used = battle.useAbility('eng', 'engineer_emp', 'drone1');
  assert.equal(used.ok, true, String(used.error));
  const drone = battle.unit('drone1');
  const guard = battle.unit('guard1');
  const type = COMBAT.abilities.engineer_emp.effect.damageType;
  assert.equal(drone.hp, COMBAT.enemies.drone.hp - damageOf(8, 0, resistFactor('drone', 'none', type)));
  assert.equal(guard.hp, COMBAT.enemies.guard.hp - damageOf(8, 0, resistFactor('guard', 'none', type)));
  const stunned = drone.statuses.find(s => s.id === 'stunned');
  assert.ok(stunned, 'механика не оглушена');
  assert.equal(stunned.turns, COMBAT.statuses.stunned.turns, 'оглушение не на duration');
  assert.equal(guard.statuses.some(s => s.id === 'stunned'), false, 'органика оглушена ЭМИ');

  /* очередь: eng (10+3) > guard1 (4+3) > drone1 (3+3); оглушённый дрон теряет ход */
  battle.nextTurn();
  assert.equal(battle.current().id, 'guard1');
  assert.equal(guard.ap, COMBAT.enemies.guard.apPerTurn, 'органика потеряла ход');
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  assert.equal(drone.ap, 0, 'оглушённая техника не потеряла ход');
});

/* ── 11c. типы урона и сопротивления ────────────────────────────────────── */
test('resist: тип урона оружия, множитель врага и брони — в уроне и прогнозе', () => {
  const shooter = Object.assign({}, HERO, {
    id: 'sh', initiative: 12, weapons: { handL: null, handR: 'shockneedler' }
  });
  const { battle, rng } = makeBattle({
    party: [shooter],
    enemies: [
      { id: 'drone1', enemy: 'drone', x: 2.5, z: 0.5 },
      { id: 'guard1', enemy: 'guard', x: 1.5, z: 0.5, overrides: { hp: 60 } },
      { id: 'drone2', enemy: 'drone', x: 1.5, z: 2.5, overrides: { armor: 'cfvest' } }
    ]
  });
  const weapon = COMBAT.weapons.shockneedler;
  const type = weapon.damageType;
  const dice = weapon.dice.split('d').map(Number);
  const minRaw = dice[0] + weapon.bonus;
  const maxRaw = dice[0] * dice[1] + weapon.bonus;

  /* прогноз учитывает множитель: техника (tech 1.5) слабее органики (tech 0.5) */
  const fcDrone = battle.forecast('sh', 'drone1');
  assert.equal(fcDrone.damageType, type);
  assert.equal(fcDrone.resist, resistFactor('drone', 'none', type));
  assert.equal(fcDrone.damageMin, damageOf(minRaw, 0, resistFactor('drone', 'none', type)));
  assert.equal(fcDrone.damageMax, damageOf(maxRaw, 0, resistFactor('drone', 'none', type), true));
  const fcGuard = battle.forecast('sh', 'guard1');
  assert.equal(fcGuard.damageMin, damageOf(minRaw, 0, resistFactor('guard', 'none', type)));
  assert.ok(fcGuard.damageMin < fcDrone.damageMin, 'органика не слабее к tech, чем техника');

  /* урон: 1d6 = 4 + bonus; множитель — цель × броня */
  rng.push(d20(15), dN(4, 6));
  const vsDrone = battle.attack('sh', 'drone1');
  assert.equal(vsDrone.hit, true, String(vsDrone.error));
  assert.equal(vsDrone.damage, damageOf(4 + weapon.bonus, 0, resistFactor('drone', 'none', type)));
  assert.equal(battle.unit('drone1').hp, COMBAT.enemies.drone.hp - vsDrone.damage);

  rng.push(d20(15), dN(4, 6));
  const vsGuard = battle.attack('sh', 'guard1');
  assert.equal(vsGuard.hit, true, String(vsGuard.error));
  assert.equal(vsGuard.damage, damageOf(4 + weapon.bonus, 0, resistFactor('guard', 'none', type)));
  assert.equal(battle.unit('guard1').hp, 60 - vsGuard.damage);

  rng.push(d20(15), dN(4, 6));
  const vsArmored = battle.attack('sh', 'drone2');
  assert.equal(vsArmored.hit, true, String(vsArmored.error));
  assert.equal(vsArmored.damage,
    damageOf(4 + weapon.bonus, COMBAT.armors.cfvest.dr, resistFactor('drone', 'cfvest', type)));
  assert.equal(battle.unit('drone2').hp, COMBAT.enemies.drone.hp - vsArmored.damage);
});

test('типы урона и сопротивления заданы данными: у оружия damageType, у врагов и брони resist', () => {
  const TYPES = ['kinetic', 'thermal', 'tech', 'acoustic','chemical'];
  for (const id of Object.keys(COMBAT.weapons)) {
    const weapon = COMBAT.weapons[id];
    assert.ok(TYPES.includes(weapon.damageType), `у оружия ${id} нет damageType из известных типов`);
  }
  for (const type of TYPES) {
    for (const id of Object.keys(COMBAT.enemies)) {
      const resist = COMBAT.enemies[id].resist;
      assert.ok(resist && Number.isFinite(resist[type]), `у врага ${id} нет resist.${type}`);
    }
    for (const id of Object.keys(COMBAT.armors)) {
      const resist = COMBAT.armors[id].resist;
      assert.ok(resist && Number.isFinite(resist[type]), `у брони ${id} нет resist.${type}`);
    }
  }
});

/* ── 11d. предметы боевого лута ─────────────────────────────────────────── */
test('items: каждый drop ссылается на существующий предмет/оружие/броню; у предметов есть имя и описание в словаре', () => {
  const known = new Set([
    ...Object.keys(COMBAT.items || {}),
    ...Object.keys(COMBAT.weapons),
    ...Object.keys(COMBAT.armors)
  ]);
  for (const id of Object.keys(COMBAT.enemies)) {
    const drop = COMBAT.enemies[id].drop;
    if (drop === null || drop === undefined) continue;
    assert.ok(known.has(drop), `drop ${id} → ${drop} никуда не ведёт`);
  }
  for (const id of ['chips', 'medkit', 'blackdrive', 'masklink']) {
    const item = COMBAT.items && COMBAT.items[id];
    assert.ok(item, 'в combat.json нет items.' + id);
    assert.equal(typeof RU[item.name], 'string', 'нет имени предмета ' + item.name);
    assert.equal(typeof RU[item.desc], 'string', 'нет описания предмета ' + item.desc);
  }
});

/* ── 12. сериализация ───────────────────────────────────────────────────── */
test('snapshot/restore: состояние восстанавливается один в один', () => {
  const first = makeBattle();
  const hero = first.battle.unit('noa');
  first.battle.moveTo('noa', 3.5, 0.5);
  first.rng.push(d20(12), dN(4, 6), dN(4, 6));
  first.battle.attack('noa', 'drone1', { ability: 'marksman_aim' });

  const snapshot = first.battle.snapshot();
  const second = makeBattle();
  assert.equal(second.battle.restore(snapshot), true);
  assert.deepEqual(second.battle.snapshot(), snapshot);
  assert.equal(second.battle.current().id, first.battle.current().id);
  assert.equal(second.battle.round, first.battle.round);
  assert.equal(second.battle.unit('noa').hp, hero.hp);
  assert.equal(second.battle.unit('drone1').hp, first.battle.unit('drone1').hp);
  assert.equal(second.battle.unit('noa').ap, hero.ap);
  assert.equal(second.battle.log().length, first.battle.log().length);
});

/* ── 13. дробные ОД, занятые клетки, рывок по клетке ───────────────────── */
test('движение: цена — метры × apPerMeter без округления, ОД остаются дробными', () => {
  const { battle } = makeBattle();
  const hero = battle.unit('noa');
  /* центр (0.5, 0.5) → центр (2.5, 1.5): 2 м и 1 м по прямой = 2.236 м,
     1 ОД за метр → 2.236 ОД, а не 2 и не 3 — юнит приезжает в центр клетки */
  const moved = battle.moveTo('noa', 2.5, 1.5);
  assert.equal(moved.ok, true, String(moved.error));
  const metres = Math.hypot(2, 1);
  assert.equal(moved.cost, Math.round(metres * 1000) / 1000);
  assert.ok(moved.cost > 2 && moved.cost < 3, 'цена не дробная: ' + moved.cost);
  assert.equal(hero.ap, RULES.apPerTurn - moved.cost);
  /* подсказка под курсором: соседняя клетка — ровно gridCellM метров */
  const cost = battle.moveCost('noa', 2.5, 2.5);
  assert.equal(cost.ok, true);
  assert.equal(cost.cost, RULES.gridCellM);
  assert.equal(hero.x, 2.5);
  assert.equal(hero.z, 1.5);
});

test('после гибели врага клетка сразу свободна и не даёт укрытие', () => {
  const { battle, rng } = makeBattle({
    enemies: [{ ...DRONE, x: 1.5 }, { ...DRONE, id: 'drone2', x: 2.5 }]
  });
  battle.unit('drone1').hp = 1;
  assert.ok(battle.isCellOccupied(11, 10));
  rng.push(d20(20));
  assert.ok(battle.attack('noa', 'drone1').ok);
  assert.ok(battle.unit('drone1').dead);
  assert.equal(battle.isCellOccupied(11, 10), false);
  assert.equal(battle.forecast('noa', 'drone2').cover, 'none');
  assert.equal(battle.moveCost('noa', 1.5, 0.5).cost, RULES.gridCellM);
  assert.ok(battle.moveTo('noa', 1.5, 0.5).ok);
});

test('клетка юнита занята: в неё нельзя, сквозь неё тоже — путь её обходит', () => {
  const { battle } = makeBattle();
  /* сетка 20×20 от −10 при клетке 1 м: дрон на 5.5, 0.5 — клетка (15, 10) */
  assert.equal(battle.isCellOccupied(15, 10), true);
  assert.equal(battle.isCellOccupied(16, 10), false);
  const into = battle.moveTo('noa', 5.5, 0.5);
  assert.equal(into.ok, false);
  assert.equal(into.error, 'occupied');
  assert.equal(battle.unit('noa').ap, RULES.apPerTurn);
  assert.equal(battle.unit('noa').x, 0.5);

  /* клетка юнита не стена: цель за дроном достижима обходом, но не насквозь.
     Обход длиннее шести ОД, поэтому очки поднимаются в тесте напрямую. */
  battle.unit('noa').ap = 10;
  const around = battle.moveTo('noa', 6.5, 0.5);
  assert.equal(around.ok, true, String(around.error));
  assert.equal(battle.unit('noa').x, 6.5);
  for (const point of around.path) {
    const cell = { i: Math.floor(point.x + 10), j: Math.floor(point.z + 10) };
    assert.equal(cell.i === 15 && cell.j === 10, false, 'путь прошёл сквозь дрона');
  }
});

test('рывок: клетки в радиусе effect.move без стен и юнитов, клик — переезд', () => {
  const { battle } = makeBattle();
  const hero = battle.unit('noa');
  const charge = COMBAT.abilities.assault_charge;
  const cells = battle.chargeCells('noa', 'assault_charge');
  assert.ok(cells.length > 0, 'клеток рывка нет');
  /* центр клетки при сетке 20×20 от −10 */
  const centre = (cell) => ({ x: -10 + cell.i + 0.5, z: -10 + cell.j + 0.5 });
  for (const cell of cells) {
    const gap = Math.hypot(centre(cell).x - hero.x, centre(cell).z - hero.z);
    assert.ok(gap <= charge.effect.move + 1e-9, 'клетка за радиусом рывка: ' + gap);
    assert.equal(battle.isCellOccupied(cell.i, cell.j, 'noa'), false, 'клетка занята чужим юнитом');
  }
  /* клетка дрона в выбор не попадает */
  assert.equal(cells.some((cell) => cell.i === 15 && cell.j === 10), false);

  /* дальше радиуса — отказ до списания ОД */
  const far = battle.useAbility('noa', 'assault_charge', 'noa', { destination: { x: 10.5, z: 10.5 } });
  assert.equal(far.ok, false);
  assert.equal(far.error, 'range');
  assert.equal(hero.ap, RULES.apPerTurn);

  const used = battle.useAbility('noa', 'assault_charge', 'noa', { destination: { x: 2.5, z: 2.5 } });
  assert.equal(used.ok, true, String(used.error));
  assert.equal(hero.x, 2.5);
  assert.equal(hero.z, 2.5);
  assert.equal(hero.ap, RULES.apPerTurn - charge.ap);
  assert.equal(hero.movedThisTurn, true);
});

test('рывок обрывается о стену: за препятствие не перелетает', () => {
  const { battle } = makeBattle({ colliders: [{ x: 2.5, z: 0.5, w: 1, d: 3 }] });
  const hero = battle.unit('noa');
  const cells = battle.chargeCells('noa', 'assault_charge');
  /* стена в клетке (11, 10) — клетки за ней (i > 11) в выборе не появляются */
  assert.equal(cells.some((cell) => cell.i > 11 && cell.j === 10), false);
  const used = battle.useAbility('noa', 'assault_charge', 'noa', { destination: { x: 4.5, z: 0.5 } });
  assert.equal(used.ok, false);
  assert.equal(used.error, 'bad-target');
  assert.equal(hero.x, 0.5);
});

/* ── 14. статусы: наложение способностью, кровотечение, классы целей ─────── */
test('bleeding: способность накладывает статус на органику, на механику — нет; hpPerTurn бьёт в начале хода цели', () => {
  /* способности со статусом в combat.json ещё нет — собираем её из
     assault_suppress: ap, range и прочие числа — из данных */
  const data = JSON.parse(JSON.stringify(COMBAT));
  const template = COMBAT.abilities.assault_suppress;
  data.abilities.test_bleed = Object.assign({}, template, {
    cooldown: 0,
    effect: { status: 'bleeding', duration: COMBAT.statuses.bleeding.turns }
  });
  const hero = Object.assign({}, HERO, { abilities: ['test_bleed'] });
  const { battle } = makeBattle({
    combat: data,
    party: [hero],
    enemies: [
      { id: 'guard1', enemy: 'guard', x: 2.5, z: 0.5 },
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 }
    ]
  });
  const guard = battle.unit('guard1');
  const drone = battle.unit('drone1');
  assert.equal(battle.unit('noa').targetClass, COMBAT.hero.targetClass, 'у героя не тот класс цели');
  assert.equal(guard.targetClass, COMBAT.enemies.guard.targetClass);
  assert.equal(drone.targetClass, COMBAT.enemies.drone.targetClass);

  const onOrganic = battle.useAbility('noa', 'test_bleed', 'guard1');
  assert.equal(onOrganic.ok, true, String(onOrganic.error));
  assert.ok(guard.statuses.find(s => s.id === 'bleeding'), 'bleeding не наложен на органику');
  const onMechanical = battle.useAbility('noa', 'test_bleed', 'drone1');
  assert.equal(onMechanical.ok, true, String(onMechanical.error));
  assert.equal(drone.statuses.some(s => s.id === 'bleeding'), false, 'bleeding лёг на механику');
  assert.equal(guard.hp, COMBAT.enemies.guard.hp);
  assert.equal(drone.hp, COMBAT.enemies.drone.hp);

  /* очередь: noa (10+3) > guard1 (4+3) > drone1 (3+3) */
  battle.nextTurn();
  assert.equal(battle.current().id, 'guard1');
  assert.equal(guard.hp, COMBAT.enemies.guard.hp + COMBAT.statuses.bleeding.hpPerTurn);
  /* длительность 2 хода цели: второй удар — в начале следующего хода guard1 */
  battle.nextTurn();  /* конец хода guard1: turns 2 -> 1, ход drone1 */
  battle.nextTurn();  /* ход noa */
  battle.nextTurn();  /* снова guard1: ещё hpPerTurn */
  assert.equal(guard.hp, COMBAT.enemies.guard.hp + 2 * COMBAT.statuses.bleeding.hpPerTurn);
  battle.nextTurn();  /* конец хода guard1: turns 1 -> 0, статус снят */
  assert.equal(guard.statuses.some(s => s.id === 'bleeding'), false, 'bleeding не снялся по истечении turns');
  assert.equal(drone.hp, COMBAT.enemies.drone.hp, 'механика кровотечением не затронута');

  /* HP до нуля: не ниже 0 и обычный механизм смерти врага */
  const low = makeBattle({
    combat: data,
    party: [hero],
    enemies: [{
      id: 'guard1', enemy: 'guard', x: 2.5, z: 0.5,
      overrides: { hp: -COMBAT.statuses.bleeding.hpPerTurn }
    }]
  });
  assert.equal(low.battle.useAbility('noa', 'test_bleed', 'guard1').ok, true);
  const cell = cellAtPoint(low.battle.grid, 2.5, 0.5);
  assert.equal(low.battle.isCellOccupied(cell.i, cell.j), true);
  low.battle.nextTurn();
  assert.equal(low.battle.unit('guard1').hp, 0);
  assert.equal(low.battle.unit('guard1').dead, true);
  assert.equal(low.battle.isCellOccupied(cell.i, cell.j), false);
  assert.equal(low.battle.status(), 'victory');
});

test('exposed, overloaded, toxin, disoriented: def в DC, acc в попадание, AP на ход, refresh не складывает', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  const template = COMBAT.abilities.assault_suppress;
  const add = (id, status) => {
    data.abilities[id] = Object.assign({}, template, {
      cooldown: 0,
      effect: { status, duration: COMBAT.statuses[status].turns }
    });
  };
  add('test_toxin', 'toxin');
  add('test_expose', 'exposed');
  add('test_overload', 'overloaded');
  add('test_disorient', 'disoriented');
  const hero = Object.assign({}, HERO, {
    abilities: ['test_toxin', 'test_expose', 'test_overload', 'test_disorient']
  });
  const { battle } = makeBattle({
    combat: data,
    party: [hero],
    enemies: [
      { id: 'guard1', enemy: 'guard', x: 2.5, z: 0.5 },
      { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 }
    ]
  });
  const guard = battle.unit('guard1');
  const drone = battle.unit('drone1');
  /* на пять наложений ОД хода не хватит — поднимаем запас, как в тесте занятой клетки */
  battle.unit('noa').ap = template.ap * 5;
  assert.equal(battle.useAbility('noa', 'test_toxin', 'guard1').ok, true);
  assert.equal(battle.useAbility('noa', 'test_expose', 'drone1').ok, true);
  assert.equal(battle.useAbility('noa', 'test_expose', 'drone1').ok, true);
  assert.equal(battle.useAbility('noa', 'test_overload', 'drone1').ok, true);
  assert.equal(battle.useAbility('noa', 'test_disorient', 'drone1').ok, true);

  /* refresh: exposed один, turns — максимум из наложений, штраф один */
  const exposed = drone.statuses.filter(s => s.id === 'exposed');
  assert.equal(exposed.length, 1, 'exposed сложился несколько раз');
  assert.equal(exposed[0].turns, COMBAT.statuses.exposed.turns);

  /* def статуса цели — в DC, как def брони: у drone брони нет, укрытия нет */
  const dc = RULES.hitBase + COMBAT.armors.none.def + COMBAT.statuses.exposed.def;
  assert.equal(battle.forecast('noa', 'drone1').dc, dc);

  /* acc владельца: toxin −1 у органики (guard1), disoriented −2 у механики */
  assert.equal(battle.forecast('guard1', 'noa').mod,
    COMBAT.enemies.guard.attrs.body + COMBAT.enemies.guard.acc + COMBAT.statuses.toxin.acc);
  assert.equal(battle.forecast('drone1', 'noa').mod,
    COMBAT.enemies.drone.attrs.reflex + COMBAT.enemies.drone.acc + COMBAT.statuses.disoriented.acc);

  /* начало хода guard1: toxin снимает hpPerTurn */
  battle.nextTurn();
  assert.equal(battle.current().id, 'guard1');
  assert.equal(guard.hp, COMBAT.enemies.guard.hp + COMBAT.statuses.toxin.hpPerTurn);

  /* начало хода drone1: overloaded −1 AP, итог не ниже 0 */
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  assert.equal(drone.ap, COMBAT.enemies.drone.apPerTurn + COMBAT.statuses.overloaded.ap);

  /* disoriented с move: true движение не запрещает */
  const move = battle.moveTo('drone1', 4.5, 0.5);
  assert.equal(move.ok, true, String(move.error));
  assert.equal(drone.x, 4.5);
});

test('прицельный выстрел: бонус урона растёт с дальностью (effect.damagePerMeter)', () => {
  const perMeter = COMBAT.abilities.marksman_aim.effect.damagePerMeter;
  assert.ok(perMeter > 0, 'у прицельного выстрела нет бонуса за дальность');
  const near = makeBattle({ enemies: [{ id: 'drone1', enemy: 'drone', x: 2.5, z: 0.5 }] });
  const far = makeBattle({ enemies: [{ id: 'drone1', enemy: 'drone', x: 7.5, z: 0.5 }] });
  const aimNear = near.battle.forecast('noa', 'drone1', { ability: 'marksman_aim' });
  const aimFar = far.battle.forecast('noa', 'drone1', { ability: 'marksman_aim' });
  const shotNear = near.battle.forecast('noa', 'drone1');
  /* 2 м против 7 м: разница 5 м × бонус за метр попадает в урон */
  assert.ok(aimFar.damageMax > aimNear.damageMax);
  assert.ok(aimFar.damageAvg > aimNear.damageAvg);
  /* обычный выстрел бонуса за дальность не получает: прицел не слабее его */
  assert.ok(aimNear.damageMax >= shotNear.damageMax);
});

test('flankOnlyIfCovered: в чистом поле фланг не даёт бонуса, у укрытия даёт', () => {
  const open = makeBattle().battle;
  open.unit('drone1').facing = Math.PI / 2;
  const openView = open.forecast('noa', 'drone1');
  assert.equal(openView.flanked, false);
  assert.equal(openView.dc, RULES.hitBase);

  const covered = makeBattle({ covers: [{ x: 4.5, z: 0.5, w: 1, d: 1 }] }).battle;
  covered.unit('drone1').facing = Math.PI / 2;
  const coveredView = covered.forecast('noa', 'drone1');
  assert.equal(coveredView.cover, 'full');
  assert.equal(coveredView.flanked, true);
  assert.equal(coveredView.dc, RULES.hitBase + RULES.coverFull - RULES.flankBonus);
});

test('снапшот: голограмма и баррикада после загрузки продолжаются с новых id', () => {
  const hero = Object.assign({}, HERO, { abilities: ['engineer_holo', 'engineer_barricade'] });
  const first = makeBattle({ party: [hero] }).battle;
  first.unit('noa').ap = 6;
  assert.equal(first.useAbility('noa', 'engineer_holo', 'noa', { destination: { x: 1.5, z: 0.5 } }).ok, true);
  assert.equal(first.useAbility('noa', 'engineer_barricade', 'noa', { destination: { x: 0.5, z: 1.5 } }).ok, true);
  const saved = first.snapshot();
  const second = makeBattle({ party: [hero] }).battle;
  assert.equal(second.restore(saved), true);
  second.unit('noa').ap = 6;
  second.unit('noa').cooldowns = {};
  assert.equal(second.useAbility('noa', 'engineer_holo', 'noa', { destination: { x: 0.5, z: -0.5 } }).ok, true);
  assert.equal(second.useAbility('noa', 'engineer_barricade', 'noa', { destination: { x: -0.5, z: 0.5 } }).ok, true);
  const decoys = second.units.filter(u => u.kind === 'decoy').map(u => u.id).sort();
  assert.deepEqual(decoys, ['decoy1', 'decoy2']);
  assert.equal(second.unit('decoy2').id, 'decoy2');
  const covers = second.portableCovers().map(c => c.id).sort();
  assert.deepEqual(covers, ['cover1', 'cover2']);
});

test('снапшот: поля удара (тыл, упор, цель) переживают загрузку и у обычного выстрела', () => {
  const { battle } = makeBattle();
  battle.unit('noa').ap = 6;
  assert.equal(battle.attack('noa', 'drone1').ok, true);
  const plain = battle.log().filter(e => 'rearAttack' in e && e.targetId === 'drone1');
  assert.ok(plain.length > 0, 'атака не записала полей удара');
  assert.ok(plain.every(e => e.rearAttack === false && e.pointBlankMod === 0));
  const saved = battle.snapshot();
  const { battle: second } = makeBattle();
  assert.equal(second.restore(saved), true);
  const restored = second.log().filter(e => 'rearAttack' in e && e.targetId === 'drone1');
  assert.equal(restored.length, plain.length);
  assert.ok(restored.every(e => e.rearAttack === false && e.rearMultiplier === 1 && e.pointBlankMod === 0));
  assert.ok(restored.every(e => e.actorId === 'noa'), 'кто бил — потерялось после загрузки');
});

test('реакция при выходе из боя: события удара возвращаются движку', () => {
  /* страж с ближним оружием стоит вплотную: уход героя провоцирует удар */
  const { battle } = makeBattle({
    enemies: [{ id: 'guard1', enemy: 'guard', x: 1.5, z: 0.5, overrides: { weapon: 'cfsting' } }]
  });
  battle.unit('noa').ap = 6;
  const moved = battle.moveTo('noa', 4.5, 0.5);
  assert.equal(moved.ok, true, String(moved.error));
  assert.ok(Array.isArray(moved.reactions), 'moveTo не отдал реакции');
  assert.equal(moved.reactions.length, 1);
  assert.equal(moved.reactions[0].watcherId, 'guard1');
  assert.equal(moved.reactions[0].targetId, 'noa');
});

test('снапшот: состояние реплик переживает загрузку', () => {
  const { battle } = makeBattle();
  battle.unit('noa').ap = 6;
  battle.attack('noa', 'drone1');
  const saved = battle.snapshot();
  assert.ok(Array.isArray(saved.barks) && saved.barks.length > 0, 'реплики не записались в снапшот');
  const { battle: second } = makeBattle();
  assert.equal(second.restore(saved), true);
  assert.deepEqual(second.snapshot().barks, saved.barks);
});

test('руки и смена оружия: двуручное не влезает, смена в свой ход стоит rules.swapWeaponAp', () => {
  const { battle } = makeBattle();
  const noa = battle.unit('noa');
  /* pulserifle двуручный: стинг во вторую руку не влезает */
  assert.equal(battle.setLoadout('noa', { weapons: { handL: 'cfsting', handR: 'pulserifle' } }), false);
  assert.equal(noa.weapons.handL, null);
  /* две одноручки влезают */
  assert.equal(battle.setLoadout('noa', { weapons: { handL: 'cfsting', handR: 'glasshot' } }), true);
  /* двуручное в обоих слотах (так его держит сумка) — это две руки, не четыре */
  assert.equal(battle.setLoadout('noa', { weapons: { handL: 'pulserifle', handR: 'pulserifle' } }), true);

  const costly = makeBattle({ rules: { ...RULES, swapWeaponAp: 1 } }).battle;
  const hero = costly.unit('noa');
  hero.ap = 6;
  assert.equal(costly.setLoadout('noa', { weapons: { handL: null, handR: 'glasshot' } }), true);
  assert.equal(hero.ap, 5);
});

test('форма способности для подсветки: конус, линия и область', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_cone = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'enemy', range: 10,
    effect: { damage: '1d6', cone: { length: 5, arc: 90 } }, desc: ''
  };
  data.abilities.test_line = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'enemy', range: 10,
    effect: { damage: '1d6', line: { length: 6 } }, desc: ''
  };
  data.abilities.test_area = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'area', range: 10,
    effect: { damage: '1d6', area: 2 }, desc: ''
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_cone', 'test_line', 'test_area'] });
  const { battle } = makeBattle({ combat: data, party: [hero] });
  /* герой в клетке (10,10), прицел вправо по +x */
  const cone = battle.shapeCells('noa', 'test_cone', 9.5, 0.5);
  assert.ok(cone.some(c => c.i === 12 && c.j === 10), 'клетка по оси не попала в конус');
  assert.ok(!cone.some(c => c.i === 10 && c.j === 12), 'клетка сбоку попала в конус');
  const line = battle.shapeCells('noa', 'test_line', 9.5, 0.5);
  assert.ok(line.some(c => c.i === 15 && c.j === 10));
  assert.ok(line.every(c => c.j === 10));
  const area = battle.shapeCells('noa', 'test_area', 5.5, 0.5);
  assert.ok(area.some(c => c.i === 15 && c.j === 10));
  assert.equal(battle.shapeCells('noa', 'cfsting', 1, 1).length, 0);
});

test('Wait: очередь переносится без ОД; следующий раунд восстанавливает инициативу', () => {
  const mate = {...HERO, id:'mate', x:0.5,z:3.5};
  const {battle}=makeBattle({party:[HERO,mate]});
  const first=battle.current(), original=battle.queue, ap=first.ap;
  first.cooldowns.marksman_aim=3;
  first.statuses.push({id:'burning',turns:3,value:2});
  const hp=first.hp;
  assert.equal(battle.delay(first.id).ok,true);
  assert.equal(first.ap,ap);
  assert.equal(battle.moveTo(first.id, 1.5, 0.5).ok,false);
  battle.nextTurn();
  assert.equal(battle.current().id,original[1]);
  assert.equal(battle.round,1);
  assert.equal(first.statuses.find(s=>s.id==='burning').turns,3);
  battle.endTurn(battle.current().id); battle.nextTurn();
  assert.equal(battle.current().id,original[2]);
  battle.endTurn(battle.current().id); battle.nextTurn();
  assert.equal(battle.current().id,first.id);
  assert.equal(battle.round,1);
  assert.equal(first.ap,ap);
  assert.equal(first.hp,hp);
  assert.equal(first.cooldowns.marksman_aim,3);
  assert.equal(battle.delay(first.id).ok,false);
  battle.endTurn(first.id); battle.nextTurn();
  assert.equal(battle.round,2);
  assert.deepEqual(battle.queue,original);
  assert.equal(first.cooldowns.marksman_aim,2);
});

test('Wait: действие, а не изменение ОД, запрещает ожидание',()=>{
  const {battle}=makeBattle();
  const first=battle.current();
  first.ap=1;
  assert.equal(battle.canDelay(first.id).ok,true);
  first.ap=first.apMax;
  assert.equal(battle.moveTo(first.id,1.5,0.5).ok,true);
  first.ap=first.apMax;
  assert.equal(battle.delay(first.id).error,'acted');
});

test('Wait: сохранение отложенного хода и запрет ожидания последнего юнита',()=>{
  const {battle}=makeBattle();
  const first=battle.current(), ap=first.ap;
  assert.equal(battle.delay(first.id).ok,true);
  battle.nextTurn();
  const saved=battle.snapshot();
  const restored=makeBattle().battle;
  assert.equal(restored.restore(saved),true);
  restored.endTurn(restored.current().id);restored.nextTurn();
  assert.equal(restored.current().id,first.id);
  assert.equal(restored.current().ap,ap);
  assert.equal(restored.canDelay(first.id).ok,false);
  const other=makeBattle().battle;
  other.endTurn(other.current().id);other.nextTurn();
  assert.equal(other.canDelay(other.current().id).error,'no-wait-target');
});

test('обмен с союзником: соседняя клетка меняет местами за цену хода', () => {
  const mate = Object.assign({}, HERO, { id: 'mate', x: 1.5, z: 0.5 });
  const { battle } = makeBattle({ party: [HERO, mate] });
  const noa = battle.unit('noa');
  noa.ap = 6;
  const res = battle.moveTo('noa', 1.5, 0.5);
  assert.equal(res.ok, true, String(res.error));
  assert.equal(res.swapped, 'mate');
  assert.equal(noa.x, 1.5);
  assert.equal(battle.unit('mate').x, 0.5);
});

test('кровотечение копится до maxStacks и тикает сильнее', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_bleed = Object.assign({}, COMBAT.abilities.assault_suppress, {
    cooldown: 0, effect: { status: 'bleeding', duration: 2 }
  });
  const hero = Object.assign({}, HERO, { abilities: ['test_bleed'] });
  const { battle } = makeBattle({
    combat: data, party: [hero], enemies: [{ id: 'guard1', enemy: 'guard', x: 2.5, z: 0.5 }]
  });
  battle.unit('noa').ap = 30;
  for (let i = 0; i < 4; i += 1) {
    assert.equal(battle.useAbility('noa', 'test_bleed', 'guard1').ok, true);
  }
  const guard = battle.unit('guard1');
  const status = guard.statuses.find(s => s.id === 'bleeding');
  assert.equal(status.value, data.statuses.bleeding.maxStacks);
  const hp = guard.hp;
  battle.nextTurn();
  assert.equal(battle.current().id, 'guard1');
  assert.equal(guard.hp, hp + data.statuses.bleeding.hpPerTurn * data.statuses.bleeding.maxStacks);
});

test('комбо статусов: exposed + stunned даёт авто-крит', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_expose = Object.assign({}, COMBAT.abilities.assault_suppress, {
    cooldown: 0, effect: { status: 'exposed', duration: 1 }
  });
  data.abilities.test_stun = Object.assign({}, COMBAT.abilities.assault_suppress, {
    cooldown: 0, effect: { status: 'stunned', duration: 1 }
  });
  const hero = Object.assign({}, HERO, { abilities: ['test_expose', 'test_stun'] });
  const rng = scripted();
  const { battle } = makeBattle({ combat: data, party: [hero], rng });
  battle.unit('noa').ap = 20;
  assert.equal(battle.useAbility('noa', 'test_expose', 'drone1').ok, true);
  assert.equal(battle.useAbility('noa', 'test_stun', 'drone1').ok, true);
  const comboStatus=battle.unit('drone1').statuses.find(s=>s.id==='shattered');
  assert.ok(comboStatus,'комбо должно сработать сразу после второго статуса');
  assert.equal(comboStatus.autoCritReady,true);
  assert.ok(battle.forecast('noa','drone1').hitChance<100);
  // The pending charge survives a save/load.
  assert.equal(battle.restore(battle.snapshot()),true);
  assert.equal(battle.unit('drone1').statuses.find(s=>s.id==='shattered').autoCritReady,true);
  /* Автокрит не отменяет проверку попадания и не тратится на промахе. */
  battle.unit('drone1').gearDef=6;
  rng.push(d20(1),d20(2),d20(18));
  const fumble=battle.attack('noa','drone1');
  assert.equal(fumble.hit,false);assert.equal(fumble.crit,false);
  const miss=battle.attack('noa','drone1');
  assert.equal(miss.hit,false);assert.equal(miss.crit,false);
  assert.equal(battle.unit('drone1').statuses.find(s=>s.id==='shattered').autoCritReady,true);
  const shot = battle.attack('noa', 'drone1');
  assert.equal(shot.ok, true, String(shot.error));
  assert.equal(shot.crit, true);
  assert.equal(shot.hit, true);
  /* пара статусов превращается в уникальный статус, а не в голый +2 */
  assert.ok(battle.unit('drone1').statuses.some(s => s.id === 'shattered'), 'комбо не перешло в shattered');
  assert.equal(battle.unit('drone1').statuses.find(s=>s.id==='shattered').autoCritReady,false);
  // Both component statuses can remain, but another attack cannot recharge the combo.
  assert.ok(battle.forecast('noa','drone1').hitChance<100);
  const current=battle.unit('drone1');
  assert.ok(current.statuses.some(s=>s.id==='exposed')&&current.statuses.some(s=>s.id==='stunned'));
});

test('провокация: штраф по чужой цели, без штрафа по источнику', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_taunt = {
    ap: 0, target: 'enemy', range: 6, effect: { status: 'provoked', duration: 1 }
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_taunt'] });
  const { battle } = makeBattle({ party: [hero], combat: data });
  assert.equal(battle.useAbility('noa', 'test_taunt', 'drone1').ok, true);
  const status = battle.unit('drone1').statuses.find(s => s.id === 'provoked');
  const atSource = battle.forecast('drone1', 'noa');
  status.source = 'someone-else';
  const atOther = battle.forecast('drone1', 'noa');
  assert.equal(atOther.mod, atSource.mod + COMBAT.statuses.provoked.acc);
});

test('комбо burning + toxin накладывает meltdown до атаки, тики идут в начале хода', () => {
  const data=JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_burning={ap:0,cooldown:0,target:'enemy',range:8,effect:{status:'burning',duration:2}};
  data.abilities.test_toxin={ap:0,cooldown:0,target:'enemy',range:8,effect:{status:'toxin',duration:2}};
  const {battle}=makeBattle({combat:data,party:[{...HERO,abilities:['test_burning','test_toxin']}],enemies:[{id:'guard1',enemy:'guard',x:2.5,z:0.5}]});
  const guard=battle.unit('guard1');guard.hp=200;guard.maxHp=200;
  assert.equal(battle.useAbility('noa','test_burning','guard1').ok,true);
  assert.equal(battle.useAbility('noa','test_toxin','guard1').ok,true);
  assert.ok(guard.statuses.some(st=>st.id==='meltdown'),'комбо не наложило meltdown');
  assert.equal(guard.hp,200);
  battle.nextTurn();
  assert.equal(battle.current().id,'guard1');
  assert.equal(guard.hp,200-3-2-5);
});

test('страх: к источнику нельзя, от источника можно', () => {
  const { battle } = makeBattle();
  battle.nextTurn();               /* ход дрона: движение вне своего хода запрещено */
  const drone = battle.unit('drone1');
  drone.ap = 12;
  drone.statuses.push({ id: 'feared', turns: 2, source: 'noa' });
  const closer = battle.moveTo('drone1', 4.5, 0.5);
  assert.equal(closer.ok, false);
  assert.equal(closer.error, 'feared');
  const away = battle.moveTo('drone1', 7.5, 0.5);
  assert.equal(away.ok, true, String(away.error));
});

test('снятие статуса: один негативный, положительные остаются', () => {
  const hero = Object.assign({}, HERO, { abilities: ['medic_cleanse'] });
  const mate = Object.assign({}, HERO, { id: 'mate', x: 1.5, hp: 30, maxHp: 40 });
  const { battle } = makeBattle({ party: [hero, mate] });
  battle.unit('noa').ap = 6;
  const med = battle.unit('mate');
  med.statuses.push({ id: 'bleeding', turns: 2, value: 1 }, { id: 'burning', turns: 2 }, { id: 'inspired', turns: 2 });
  assert.equal(battle.useAbility('noa','medic_cleanse','mate').error,'select-status');
  const res = battle.useAbility('noa', 'medic_cleanse', 'mate',{statusId:'burning'});
  assert.equal(res.ok, true, String(res.error));
  assert.equal(med.statuses.filter(s => s.id === 'bleeding' || s.id === 'burning').length, 1);
  assert.ok(med.statuses.some(s => s.id === 'inspired'), 'положительный статус снят');
});

test('полевая помощь UNI-7: лечит всех союзников в 5 м и снимает по статусу', () => {
  const hero = Object.assign({}, HERO, { abilities: ['npc_uni7_fieldcare'] });
  const mate = Object.assign({}, HERO, { id: 'mate', x: 0.5, z: 3.5, hp: 10, maxHp: 40 });
  const { battle } = makeBattle({ party: [hero, mate] });
  const noa = battle.unit('noa');
  noa.hp = 20;
  noa.ap = 8;
  const med = battle.unit('mate');
  med.statuses.push({ id: 'bleeding', turns: 2, value: 1 }, { id: 'inspired', turns: 2 });
  const hpNoa = noa.hp, hpMate = med.hp;
  const res = battle.useAbility('noa', 'npc_uni7_fieldcare', 'noa');
  assert.equal(res.ok, true, String(res.error));
  assert.ok(noa.hp > hpNoa, 'лекарь не вылечил себя');
  assert.ok(med.hp > hpMate, 'союзник в радиусе не вылечен');
  assert.ok(!med.statuses.some(s => s.id === 'bleeding'), 'негативный статус не снят');
  assert.ok(med.statuses.some(s => s.id === 'inspired'), 'положительный статус снят');
});

test('сюрприз: застигнутые врасплох враги пропускают первый ход', () => {
  const { battle } = makeBattle({ surprise: 'party' });
  assert.equal(battle.current().id, 'noa');
  battle.nextTurn();
  /* дрон в первом раунде пропущен, очередь вернулась к герою во втором */
  assert.equal(battle.current().id, 'noa');
  assert.equal(battle.round, 2);
  assert.equal(battle.unit('drone1').ap, 0);
  assert.ok(battle.log().some(row => /drone1: surprised/.test(row.text || row)));
});

test('побег: вплотную нельзя, далеко и без видимости можно', () => {
  const rules = { ...COMBAT.rules, fleeRadius: 6 };
  const { battle } = makeBattle({ rules });
  assert.equal(battle.canFlee().reason, 'too-close');
  const drone = battle.unit('drone1');
  drone.x = 9.5; drone.z = 9.5;
  /* открытое поле: далеко, но враг всё ещё видит */
  assert.equal(battle.canFlee().reason, 'seen');
  assert.equal(battle.flee().ok, false);
});

test('побег: стена скрывает отряд, бой заканчивается', () => {
  const rules = { ...COMBAT.rules, fleeRadius: 6 };
  const wall = { x0: 4, x1: 5, z0: -10, z1: 10 };
  const { battle } = makeBattle({ rules, walls: [wall] });
  const drone = battle.unit('drone1');
  drone.x = 9.5; drone.z = 9.5;
  const stateFlee = battle.canFlee();
  assert.equal(stateFlee.ok, true, stateFlee.reason);
  const res = battle.flee();
  assert.equal(res.ok, true, res.error);
  assert.equal(battle.status(), 'fled');
});

test('офицер: передача ОД и воодушевление союзнику', () => {
  const hero = Object.assign({}, HERO, { abilities: ['officer_order', 'officer_assist'] });
  const mate = Object.assign({}, HERO, { id: 'mate', x: 0.5, z: 3.5 });
  const { battle } = makeBattle({ party: [hero, mate] });
  const noa = battle.unit('noa');
  const med = battle.unit('mate');
  noa.ap = 8;
  med.ap = 1;
  assert.equal(battle.useAbility('noa', 'officer_order', 'mate').ok, true);
  assert.equal(med.ap, 1);
  assert.equal(med.nextApBonus, 2);
  assert.equal(battle.useAbility('noa', 'officer_assist', 'noa').ok, true);
  assert.ok(med.statuses.some(s => s.id === 'inspired'));
});

test('конус и линия: урон в форме по направлению', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_cone = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'enemy', range: 10,
    effect: { damage: '1d6', cone: { length: 5, arc: 90 } }, desc: ''
  };
  data.abilities.test_line = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'enemy', range: 10,
    effect: { damage: '1d6', line: { length: 9 } }, desc: ''
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_cone', 'test_line'] });
  const { battle } = makeBattle({
    combat: data, party: [hero], enemies: [
      { id: 'e1', enemy: 'guard', x: 4.5, z: 0.5 },
      { id: 'e2', enemy: 'guard', x: 3.5, z: 4.5 },
      { id: 'e3', enemy: 'guard', x: 7.5, z: 0.5 }
    ]
  });
  battle.unit('noa').ap = 20;
  assert.equal(battle.useAbility('noa', 'test_cone', 'e1').ok, true);
  assert.ok(battle.unit('e1').hp < COMBAT.enemies.guard.hp);
  assert.equal(battle.unit('e2').hp, COMBAT.enemies.guard.hp);
  const hp1 = battle.unit('e1').hp;
  assert.equal(battle.useAbility('noa', 'test_line', 'e1').ok, true);
  assert.ok(battle.unit('e1').hp < hp1);
  assert.equal(battle.unit('e2').hp, COMBAT.enemies.guard.hp);
  assert.ok(battle.unit('e3').hp < COMBAT.enemies.guard.hp);
});

test('эффект при смерти врага: взрыв бьёт соседей', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.enemies.guard.onDeath = { damage: '1d6', area: 2, damageType: 'kinetic' };
  const { battle } = makeBattle({
    combat: data, enemies: [
      { id: 'g1', enemy: 'guard', x: 3.5, z: 0.5, overrides: { hp: 1 } },
      { id: 'g2', enemy: 'guard', x: 4.5, z: 0.5 }
    ]
  });
  battle.unit('noa').ap = 6;
  const before = battle.unit('g2').hp;
  const shot = battle.attack('noa', 'g1');
  assert.equal(shot.ok, true, String(shot.error));
  assert.equal(battle.unit('g1').dead, true);
  assert.ok(battle.unit('g2').hp < before);
});

test('опасная клетка: накладывает статус, урон идёт от статуса', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_fire = {
    attr: 'reflex', ap: 1, cooldown: 0, target: 'area', range: 10,
    effect: { hazard: { type: 'fire', turns: 1 }, area: 0 }, desc: ''
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_fire'] });
  const { battle } = makeBattle({ combat: data, party: [hero] });
  battle.unit('noa').ap = 6;
  assert.equal(battle.useAbility('noa', 'test_fire', 'drone1').ok, true);
  const drone = battle.unit('drone1');
  const hp = drone.hp;
  battle.nextTurn();
  assert.equal(battle.current().id, 'drone1');
  /* на клетке огня - статус «горит», прямого урона нет */
  assert.equal(drone.hp, hp);
  assert.ok(drone.statuses.some(s => s.id === 'burning'));
  battle.nextTurn(); /* дрон -> noa: раунд кончился, клетка огня угасла */
  battle.nextTurn(); /* noa -> дрон: тик статуса */
  assert.equal(battle.current().id, 'drone1');
  assert.equal(drone.hp, hp + data.statuses.burning.hpPerTurn);
});

test('дым: линия взгляда рвётся, ход сквозь дым разрешён', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_smoke = {
    attr: 'reflex', ap: 1, cooldown: 0, target: 'area', range: 12,
    effect: { smoke: { turns: 3 }, area: 2 }, desc: ''
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_smoke'] });
  const { battle } = makeBattle({ combat: data, party: [hero] });
  battle.unit('noa').ap = 6;
  assert.equal(battle.forecast('noa', 'drone1').canAttack, true);
  assert.equal(battle.useAbility('noa', 'test_smoke', 'drone1').ok, true);
  const view = battle.forecast('noa', 'drone1');
  assert.equal(view.canAttack, false);
  assert.equal(view.los, false);
  const move = battle.moveTo('noa', 3.5, 0.5);
  assert.equal(move.ok, true, String(move.error));
});

test('вентиляция: вход в решётку, исчезновение и выход в свой следующий ход', () => {
  /* герой стоит в (0.5, 0.5) — это клетка (10,10) комнаты 20×20 с началом в −10 */
  const { battle } = makeBattle({ vents: [{ from: { i: 10, j: 10 }, to: { i: 16, j: 16 } }] });
  const noa = battle.unit('noa');
  noa.ap = 6;
  const enter = battle.useVent('noa');
  assert.equal(enter.ok, true, String(enter.error));
  assert.deepEqual(enter.to, { i: 16, j: 16 });
  /* вход забирает остаток хода, выход - в начале своего следующего хода */
  assert.equal(noa.ap, 0);
  assert.deepEqual(noa.inVent, { i: 16, j: 16 });
  assert.equal(battle.attack('noa', 'drone1').ok, false, 'из вентиляции не действуют');
  battle.nextTurn(); /* ход дрона */
  battle.nextTurn(); /* снова ход героя: выход на парной клетке */
  assert.equal(battle.current().id, 'noa');
  assert.equal(noa.inVent, null);
  assert.equal(noa.x, 6.5);
  assert.equal(noa.z, 6.5);
  /* выход - скачок: вид ставит модель сразу, без бега через комнату */
  assert.equal(noa.teleported, true);
});

test('граната: бросок на пустую клетку ставит поле в точку', () => {
  const data = JSON.parse(JSON.stringify(COMBAT));
  data.abilities.test_grenade = {
    attr: 'reflex', ap: 2, cooldown: 0, target: 'area', range: 8,
    effect: { pickCell: true, area: 1, damage: '1d6', hazard: { type: 'fire', turns: 2 } }, desc: ''
  };
  const hero = Object.assign({}, HERO, { abilities: ['test_grenade'] });
  const { battle } = makeBattle({ combat: data, party: [hero] });
  battle.unit('noa').ap = 6;
  /* клетки броска: свободные клетки в дальности, включая пустые */
  const cells = battle.chargeCells('noa', 'test_grenade');
  assert.ok(cells.some(c => c.i === 13 && c.j === 10), 'пустая клетка не предлагается для броска');
  const point = { x: battle.grid.x0 + 13.5, z: battle.grid.z0 + 10.5 };
  const res = battle.useAbility('noa', 'test_grenade', null, { destination: point });
  assert.equal(res.ok, true, String(res.error));
  assert.ok(battle.hazardCells().some(c => c.i === 13 && c.j === 10), 'поле не появилось в точке броска');
  /* клетка с врагом — тоже законная цель броска: там граната и нужна */
  const drone = battle.unit('drone1');
  const cell = cellAtPoint(battle.grid, drone.x, drone.z);
  assert.ok(cells.some(c => c.i === cell.i && c.j === cell.j), 'клетка врага не предлагается для броска');
  const hpBefore = drone.hp;
  const enemyPoint = { x: battle.grid.x0 + cell.i + 0.5, z: battle.grid.z0 + cell.j + 0.5 };
  const resEnemy = battle.useAbility('noa', 'test_grenade', null, { destination: enemyPoint });
  assert.equal(resEnemy.ok, true, String(resEnemy.error));
  assert.ok(drone.hp < hpBefore || drone.dead, 'граната на клетке врага не задела его');
});

test('all six status combos resolve on second application, in either order, without an attack or duplicate refresh',()=>{
 for(const rule of COMBAT.statusCombos) for(const reverse of [false,true]){
  const data=JSON.parse(JSON.stringify(COMBAT));
  const [a,b]=reverse?[rule.b,rule.a]:[rule.a,rule.b];
  data.abilities.combo_a={ap:0,cooldown:0,range:8,target:'enemy',effect:{status:a,duration:2}};
  data.abilities.combo_b={ap:0,cooldown:0,range:8,target:'enemy',effect:{status:b,duration:2}};
  const organic=['bleeding','toxin'].some(id=>[a,b].includes(id));
  const enemy=organic?'guard':'drone';
  const hero={...HERO,abilities:['combo_a','combo_b']};
  const {battle}=makeBattle({party:[hero],combat:data,enemies:[{id:'target',enemy,x:2.5,z:0.5}]});
  assert.equal(battle.useAbility('noa','combo_a','target').ok,true,a);
  assert.equal(battle.unit('target').statuses.some(s=>s.id===rule.effect.status),false);
  assert.equal(battle.useAbility('noa','combo_b','target').ok,true,b);
  const result=battle.unit('target').statuses.find(s=>s.id===rule.effect.status);
  assert.ok(result,rule.a+'+'+rule.b);
  assert.equal(result.turns,rule.effect.duration);
  // Reapplication of an already present component does not refresh the combo.
  result.turns=1;
  const value=result.value;
  assert.equal(battle.useAbility('noa','combo_b','target').ok,true);
  assert.equal(result.turns,1);
  assert.equal(result.value,value);
  // A component that actually expires and is newly applied enables a new combo.
  battle.unit('target').statuses=battle.unit('target').statuses.filter(s=>s.id!==b);
  assert.equal(battle.useAbility('noa','combo_b','target').ok,true);
  assert.equal(result.turns,rule.effect.duration);
  if(rule.effect.autoCrit)assert.equal(result.autoCritReady,true);
 }
});
test('shorted lasts two target turns and remains after stun expires',()=>{
 const data=JSON.parse(JSON.stringify(COMBAT));
 data.abilities.overload={ap:0,cooldown:0,range:8,target:'enemy',effect:{status:'overloaded',duration:1}};
 data.abilities.stun={ap:0,cooldown:0,range:8,target:'enemy',effect:{status:'stunned',duration:1}};
 const {battle}=makeBattle({combat:data,party:[{...HERO,abilities:['overload','stun']}]});
 assert.equal(battle.useAbility('noa','overload','drone1').ok,true);
 assert.equal(battle.useAbility('noa','stun','drone1').ok,true);
 const foe=battle.unit('drone1');
 assert.equal(foe.statuses.find(s=>s.id==='shorted').turns,2);
 battle.nextTurn();assert.equal(battle.current().id,'drone1');assert.equal(foe.ap,0);
 battle.nextTurn();assert.ok(!foe.statuses.some(s=>s.id==='stunned'));
 assert.equal(foe.statuses.find(s=>s.id==='shorted').turns,1);
 battle.nextTurn();assert.equal(battle.current().id,'drone1');assert.equal(foe.ap,foe.apMax-2);
 battle.nextTurn();assert.ok(!foe.statuses.some(s=>s.id==='shorted'));
});
test('immobilization blocks movement without an accuracy penalty',()=>{
 const {battle}=makeBattle();
 const original=battle.forecast('noa','drone1').mod;
 battle.unit('noa').statuses.push({id:'pinned',turns:1});
 assert.equal(battle.forecast('noa','drone1').mod,original);
 const move=battle.moveTo('noa',1.5,0.5);
 assert.equal(move.ok,false);assert.equal(move.error,'pinned');
});

test('Will resistance: same d20 and source difficulty produce different outcomes with different Will',()=>{
 const data=JSON.parse(JSON.stringify(COMBAT));
 data.abilities.will_probe={ap:0,cooldown:0,target:'enemy',range:8,attr:'body',effect:{status:'feared',duration:2,resistWill:true}};
 for(const will of [1,5]){
  const rng=scripted();
  const {battle}=makeBattle({combat:data,party:[{...HERO,abilities:['will_probe']}],enemies:[{id:'guard1',enemy:'guard',x:2.5,z:0.5,overrides:{attrs:{will}}}],rng});
  rng.push(d20(9));
  const res=battle.useAbility('noa','will_probe','guard1');assert.equal(res.ok,true);
  const target=battle.unit('guard1');assert.equal(target.attrs.will,will);
  assert.equal(target.statuses.some(s=>s.id==='feared'),will===1);
  assert.ok(res.breakdown.some(l=>l.includes('resist: guard1 feared')&&l.endsWith(will===5?'success':'fail')));
 }
});


test('live class acquisition: strict combat rejects unlearned class ability without spending AP', () => {
 const {battle}=makeBattle({party:[{...HERO,classIds:['marksman'],strictAbilities:true,abilities:['marksman_aim']}]});
 const hero=battle.unit('noa'),ap=hero.ap;
 const r=battle.useAbility('noa','engineer_holo','noa',{destination:{x:1.5,z:.5}});
 assert.equal(r.ok,false); assert.equal(hero.ap,ap);
 assert.equal(battle.attack('noa','drone1',{ability:'assault_melee'}).ok,false);
 assert.equal(hero.ap,ap);
});

test('officer order grants AP on the ally next turn, not immediately',()=>{
 const {battle}=makeBattle({party:[{...HERO,classIds:['officer'],attrs:{...HERO.attrs,charisma:5},abilities:['officer_order']},{...HERO,id:'mate',initiative:9,x:1.5}]});
 const mate=battle.unit('mate'); const before=mate.ap;
 assert.equal(battle.useAbility('noa','officer_order','mate').ok,true);
 assert.equal(mate.ap,before); assert.equal(mate.nextApBonus,3);
 battle.nextTurn(); assert.equal(battle.current().id,'mate');
 assert.equal(mate.ap,RULES.apPerTurn+3); assert.equal(mate.nextApBonus,0);
});

test('hologram accepts a free cell at six metres',()=>{
 const {battle}=makeBattle({party:[{...HERO,abilities:['engineer_holo']}]});
 const r=battle.useAbility('noa','engineer_holo','noa',{destination:{x:.5,z:6.5}});
 assert.equal(r.ok,true,String(r.error));
 assert.ok(battle.units.some(u=>u.kind==='decoy'&&u.x===.5&&u.z===6.5));
});

test('joint attack uses ally weapon without consuming ally AP',()=>{
 const {battle}=makeBattle({party:[{...HERO,abilities:['officer_joint']},{...HERO,id:'mate',initiative:9,x:1.5}]});
 const mate=battle.unit('mate'),ap=mate.ap;
 const r=battle.useAbility('noa','officer_joint','mate',{attackTargetId:'drone1'});
 assert.equal(r.ok,true,String(r.error)); assert.equal(mate.ap,ap);
});


test('all six passives scale at 5 and 10 and only for learned classes',()=>{
 for(const [id,spec] of Object.entries(COMBAT.classPassives)){
  for(const [value,rank] of [[2,1],[5,2],[10,3]]){
   const unit={classIds:[id,id],attrs:{[spec.attr]:value}};
   assert.equal(classPassiveValue(unit,spec.kind,COMBAT),rank+(spec.offset||0),id);
   assert.equal(classPassiveValue({...unit,classIds:[]},spec.kind,COMBAT),0,id);
  }
 }
 const multi={classIds:['officer','medic'],attrs:{charisma:5,will:10}};
 assert.equal(resolveClassAbility(COMBAT.abilities.officer_order,multi,COMBAT).range,8);
 assert.equal(classReviveReach(multi,COMBAT,1),4);
 assert.equal(resolveClassAbility(COMBAT.abilities.tank_taunt,{attrs:{will:12}},COMBAT).range,25);
});

test('intercept transfers the next direct attack to the tank and is consumed',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,classIds:['tank'],abilities:['tank_intercept']},{...HERO,id:'mate',initiative:9,x:1.5}]});
 const tank=battle.unit('noa'),mate=battle.unit('mate');
 assert.equal(battle.useAbility('noa','tank_intercept','mate').ok,true);
 while(battle.current().id!=='drone1')battle.nextTurn();
 const hp=tank.hp, other=mate.hp;
 rng.push(d20(20),dN(5,6),dN(5,6));
 const r=battle.attack('drone1','mate');
 assert.equal(r.ok,true,String(r.error)); assert.equal(mate.hp,other); assert.ok(tank.hp<hp);
 assert.equal(mate.statuses.some(s=>s.id==='intercepted'),false);
});


test('talents: signal and alert modify only their owner, once in first round',()=>{
 const {battle}=makeBattle({party:[{...HERO,talents:['signal','alert']},{...HERO,id:'mate',initiative:9,x:1.5}]});
 const hero=battle.unit('noa');assert.equal(hero.initiativeBase,HERO.initiative+2);assert.equal(hero.ap,RULES.apPerTurn+1);
 battle.nextTurn();assert.equal(battle.current().id,'mate');assert.equal(battle.current().ap,RULES.apPerTurn);
 for(let i=0;i<4&&battle.current().id!=='noa';i++)battle.nextTurn();assert.equal(hero.ap,RULES.apPerTurn);
});

test('talents: hardening reduces bleeding tick and emergency prevents one lethal hit',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,talents:['hardening','emergency'],hp:10}]});const hero=battle.unit('noa');
 hero.statuses.push({id:'bleeding',turns:3,value:2});battle.nextTurn();battle.nextTurn();
 assert.equal(hero.hp,10-Math.max(0,-COMBAT.statuses.bleeding.hpPerTurn*2-1));
 hero.hp=1;battle.nextTurn();rng.push(d20(20));assert.equal(battle.attack('drone1','noa').ok,true);assert.equal(hero.hp,1);assert.equal(hero.downed,false);
 battle.unit('drone1').ap=6;rng.push(d20(20));assert.equal(battle.attack('drone1','noa').ok,true);assert.equal(hero.downed,true);
});

test('talents: reinforced increases hologram and barricade hp',()=>{
 const {battle}=makeBattle({party:[{...HERO,talents:['reinforced'],abilities:['engineer_holo','engineer_barricade']}]});
 assert.equal(battle.useAbility('noa','engineer_holo','noa',{destination:{x:.5,z:2.5}}).ok,true);
 assert.equal(battle.units.find(u=>u.kind==='decoy').hp,12);
 assert.equal(battle.useAbility('noa','engineer_barricade','noa',{destination:{x:1.5,z:.5}}).ok,true);
 assert.equal(battle.portableCovers()[0].hp,18);
});

test('talents: anchor blocks first forced move only',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,abilities:['shove']},{...HERO,id:'mate',initiative:5,x:0.5,z:2.5}],enemies:[{...DRONE,x:1.5}]});
 const victim=battle.unit('drone1');victim.talents=['anchor'];
 rng.push(d20(20)); assert.equal(battle.useAbility('noa','shove','drone1').ok,true);assert.equal(victim.x,1.5);
 const hero=battle.unit('noa');hero.cooldowns.shove=0;hero.ap=6;rng.push(d20(20));
 assert.equal(battle.useAbility('noa','shove','drone1').ok,true);assert.equal(victim.x,3.5);
});

test('talents: field protocol requires selected negative status; triage clears all once per turn',()=>{
 const mate={...HERO,id:'mate',initiative:9,x:1.5,hp:10,maxHp:40};
 const setup=talents=>makeBattle({party:[{...HERO,abilities:['medic_heal'],talents},mate]});
 const {battle}=setup(['field_protocol']);const p=battle.unit('mate');p.statuses.push({id:'bleeding',turns:2},{id:'burning',turns:2},{id:'inspired',turns:2});
 assert.equal(battle.useAbility('noa','medic_heal','mate').error,'select-status');
 assert.equal(battle.useAbility('noa','medic_heal','mate',{statusId:'burning'}).ok,true);
 assert.deepEqual(p.statuses.map(s=>s.id),['bleeding','inspired']);
 const t=setup(['field_protocol','triage']).battle;const q=t.unit('mate');q.statuses.push({id:'bleeding',turns:2},{id:'burning',turns:2},{id:'inspired',turns:2});
 assert.equal(t.useAbility('noa','medic_heal','mate').ok,true);assert.deepEqual(q.statuses.map(s=>s.id),['inspired']);
 q.hp=10;q.statuses.push({id:'burning',turns:2});t.unit('noa').cooldowns.medic_heal=0;
 assert.equal(t.useAbility('noa','medic_heal','mate').ok,true);assert.ok(q.statuses.some(s=>s.id==='burning'));
});

test('talents: waiting discounts first attack after a stationary turn and uses at most twice',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,talents:['waiting']}]});const hero=battle.unit('noa');
 assert.equal(battle.forecast('noa','drone1').apCost,RULES.attackAp);
 battle.nextTurn();battle.nextTurn();assert.equal(battle.forecast('noa','drone1').apCost,RULES.attackAp-1);
 rng.push(d20(1));assert.equal(battle.attack('noa','drone1').ok,true);assert.equal(hero.ap,RULES.apPerTurn-RULES.attackAp+1);
 assert.equal(battle.forecast('noa','drone1').apCost,RULES.attackAp);
 battle.nextTurn();battle.nextTurn();rng.push(d20(1));assert.equal(battle.attack('noa','drone1').ok,true);
 battle.nextTurn();battle.nextTurn();assert.equal(battle.forecast('noa','drone1').apCost,RULES.attackAp);
});

test('talents: vulnerability extends crit range only on negative status; chain refunds kills',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,talents:['vulnerability','chain']}],enemies:[{...DRONE},{...DRONE,id:'drone2',x:6.5}]});const hero=battle.unit('noa'),d=battle.unit('drone1');d.hp=1;d.statuses.push({id:'burning',turns:2});
 rng.push(d20(19));const hit=battle.attack('noa','drone1');assert.equal(hit.crit,true);assert.equal(d.dead,true);assert.equal(hero.ap,RULES.apPerTurn-RULES.attackAp+1);
 rng.push(d20(19));assert.equal(battle.attack('noa','drone2').crit,false);
});

test('talents: sector reacts to an enemy miss against another ally once per round',()=>{
 const {battle,rng}=makeBattle({party:[{...HERO,talents:['sector']},{...HERO,id:'mate',initiative:9,x:1.5}]});
 while(battle.current().id!=='drone1')battle.nextTurn();const d=battle.unit('drone1');d.ap=10;
 rng.push(d20(1),d20(20));const a=battle.attack('drone1','mate');assert.equal(a.hit,false);assert.equal(a.reactions?.length,1);assert.equal(a.reactions[0].watcherId,'noa');
 rng.push(d20(1));assert.equal(battle.attack('drone1','mate').reactions?.length,0);
});

test('talents: support protects each ally from first fear or provocation, authority and cool head stack with different sources',()=>{
 const data=structuredClone(COMBAT);data.abilities.test_fear={ap:0,target:'enemy',range:10,attr:'will',cooldown:0,effect:{status:'feared',duration:2,resistWill:true,resistDc:12}};
 const {battle,rng}=makeBattle({combat:data,party:[{...HERO,talents:['support','authority']},{...HERO,id:'mate',initiative:9,x:1.5,talents:['cool_head']}]});
 const d=battle.unit('drone1'),m=battle.unit('mate');d.abilities=['test_fear'];while(battle.current().id!==d.id)battle.nextTurn();
 rng.push(d20(6));assert.equal(battle.useAbility(d.id,'test_fear',m.id).ok,true);assert.equal(m.statuses.some(s=>s.id==='feared'),false);assert.equal(m.supportImmunityUsed,undefined);
 rng.push(d20(1));assert.equal(battle.useAbility(d.id,'test_fear',m.id).ok,true);assert.equal(m.statuses.some(s=>s.id==='feared'),false);assert.equal(m.supportImmunityUsed,true);
 rng.push(d20(1));assert.equal(battle.useAbility(d.id,'test_fear',m.id).ok,true);assert.equal(m.statuses.some(s=>s.id==='feared'),true);
});

test('talents: airlock protects first voluntary move and not second',()=>{
 const {battle}=makeBattle({party:[{...HERO,talents:['airlock']}]});const h=battle.unit('noa');
 assert.equal(battle.moveTo('noa',1.5,.5).ok,true);assert.equal(h.talentMoveProtected,true);assert.deepEqual(battle.overwatchTrigger('noa'),[]);assert.equal(h.talentMoveProtected,false);
 assert.equal(battle.moveTo('noa',2.5,.5).ok,true);assert.equal(h.talentMoveProtected,false);
});


const droneHero=(abilities=[],passives=[],talents=[],upgrades={})=>({...HERO,abilities:[...HERO.abilities,...abilities],drone:{abilities,passives,skills:abilities.concat(passives.map(p=>({reserve:'drone_reserve',parallel:'drone_parallel',critGuard:'drone_compensator'}[p])).filter(Boolean)),upgrades},talents,strictAbilities:true});
test('drone combat: free adrenaline, parallel processor and cooldown/talent work without a separate unit',()=>{
 const {battle}=makeBattle({party:[droneHero(['drone_adrenaline'],['parallel'],['drone1','drone2'])]});const h=battle.unit('noa'),ap=h.ap;
 assert.equal(battle.useAbility('noa','drone_adrenaline','noa').ok,true);assert.equal(h.ap,ap+2);assert.equal(h.cooldowns.drone_adrenaline||0,0);
 assert.equal(battle.useAbility('noa','drone_adrenaline','noa').ok,true);assert.equal(h.ap,ap+4);assert.equal(h.cooldowns.drone_adrenaline,2);assert.equal(battle.useAbility('noa','drone_adrenaline','noa').ok,false);
 assert.equal(battle.units.length,2);battle.nextTurn();battle.nextTurn();assert.equal(h.ap,ap-4);assert.equal(h.cooldowns.drone_adrenaline,1);
});
test('drone combat: once-per-battle scout cannot repeat and expands tactical visibility, track does not allow shots through walls',()=>{
 const h=droneHero(['drone_scout','drone_track'],['parallel']);const {battle}=makeBattle({party:[h],sightRange:4,enemies:[{...DRONE,x:5.5}]});const d=battle.unit('drone1');
 assert.equal(battle.visibleToParty(d),false);assert.equal(battle.useAbility('noa','drone_scout','noa').ok,true);assert.equal(battle.visibleToParty(d),true);assert.equal(battle.useAbility('noa','drone_scout','noa').ok,false);
 assert.equal(battle.useAbility('noa','drone_track','drone1').ok,true);battle.nextTurn();battle.nextTurn();assert.equal(battle.visibleToParty(d),true);
 const wall=makeBattle({party:[h],sightRange:10,walls:[{x:2.5,z:.5,w:1,d:1}]}).battle;wall.unit('drone1').statuses.push({id:'drone_tracking',turns:2,source:'noa'});assert.equal(wall.visibleToParty(wall.unit('drone1')),true);assert.equal(wall.attack('noa','drone1').error,'no-los');
});
test('drone combat: mika shortens harmful status before tick and therapy heals next two turns',()=>{
 const p={...HERO,id:'mate',x:1.5,initiative:9,hp:10,maxHp:40};const {battle,rng}=makeBattle({party:[droneHero(['drone_therapy'],['medic']),p]});const h=battle.unit('noa'),m=battle.unit('mate');
 assert.equal(battle.useAbility('noa','drone_therapy','mate').ok,true);battle.nextTurn();assert.equal(m.hp,13);h.statuses.push({id:'bleeding',turns:1,value:2});rng.push(.1,.1);battle.nextTurn();battle.nextTurn();assert.ok(!h.statuses.some(s=>s.id==='bleeding'));battle.nextTurn();assert.equal(m.hp,16);battle.nextTurn();battle.nextTurn();battle.nextTurn();assert.equal(m.hp,16);
});
test('drone combat: stabilize suspends downed countdown, does not revive',()=>{
 const p={...HERO,id:'mate',x:1.5,initiative:9};const {battle}=makeBattle({party:[droneHero(['drone_stabilize']),p]});const m=battle.unit('mate');m.hp=0;m.downed=true;m.downedTurns=2;
 assert.equal(battle.useAbility('noa','drone_stabilize','mate').ok,true);battle.nextTurn();assert.equal(m.downedTurns,2);battle.nextTurn();battle.nextTurn();assert.equal(m.downedTurns,2);battle.nextTurn();battle.nextTurn();assert.equal(m.downedTurns,1);assert.equal(m.downed,true);
});
test('drone combat: relay upgrades hack checks and applies only mechanical statuses',()=>{
 const h=droneHero(['drone_overload','drone_diagnosis'],['tech']);h.abilities.push('engineer_hack');const {battle,rng}=makeBattle({party:[h]});
 rng.push(d20(9));assert.equal(battle.useAbility('noa','engineer_hack','drone1').ok,true);assert.equal(battle.unit('drone1').side,'party');
 const b=makeBattle({party:[h]}).battle;assert.equal(b.useAbility('noa','drone_overload','drone1').ok,true);assert.equal(b.unit('drone1').statuses.find(s=>s.id==='overloaded').turns,2);assert.equal(b.useAbility('noa','drone_diagnosis','drone1').ok,true);assert.ok(b.unit('drone1').statuses.some(s=>s.id==='exposed'));
});
test('drone combat: reserve miss damage only once in own turn; vanguard +1 first attack',()=>{
 const {battle,rng}=makeBattle({party:[droneHero([],['reserve','firstDamage'])]});const d=battle.unit('drone1'),hp=d.hp;const first=battle.forecast('noa','drone1').flat;
 rng.push(d20(1),dN(3,4));const shot=battle.attack('noa','drone1');assert.equal(shot.hit,false);assert.equal(d.hp,hp-3);assert.equal(battle.forecast('noa','drone1').flat,first-1);rng.push(d20(1));battle.attack('noa','drone1');assert.equal(d.hp,hp-3);
});
test('drone combat: thermal hits apply burn, misses do not; pin and intimidation use existing statuses',()=>{
 const {battle,rng}=makeBattle({party:[droneHero(['drone_thermal','drone_pin','drone_intimidate'])]});const d=battle.unit('drone1');rng.push(d20(20),dN(3,4));const hit=battle.useAbility('noa','drone_thermal','drone1');assert.equal(hit.ok,true);assert.equal(hit.hit,true);assert.ok(d.statuses.some(s=>s.id==='burning'));battle.nextTurn();battle.nextTurn();battle.unit('noa').cooldowns.drone_thermal=0;rng.push(d20(1));assert.equal(battle.useAbility('noa','drone_thermal','drone1').hit,false);battle.unit('noa').ap=6;d.x=4.5;assert.equal(battle.useAbility('noa','drone_pin','drone1').ok,true);assert.ok(d.statuses.some(s=>s.id==='pinned'));rng.push(d20(1));assert.equal(battle.useAbility('noa','drone_intimidate','drone1').ok,true);assert.ok(d.statuses.some(s=>s.id==='feared'));
});
test('drone combat: compensation negates one critical; area evade avoids damage',()=>{
 const data=structuredClone(COMBAT);data.abilities.fake_aoe={ap:1,target:'area',range:8,cooldown:0,effect:{damage:'1d6',area:2}};
 const {battle,rng}=makeBattle({combat:data,party:[droneHero([],['critGuard','areaEvade'])]});const h=battle.unit('noa'),d=battle.unit('drone1');h.hp=100;h.maxHp=100;d.abilities=['fake_aoe'];battle.nextTurn();d.ap=10;
 rng.push(d20(20));const first=battle.attack(d.id,h.id);assert.equal(first.crit,false);assert.equal(first.hit,true);rng.push(d20(20));assert.equal(battle.attack(d.id,h.id).crit,true);const hp=h.hp;rng.push(.1);assert.equal(battle.useAbility(d.id,'fake_aoe',h.id).ok,true);assert.equal(h.hp,hp);
});


test('approved status fixes: self stim survives outgoing turn and grants exactly one next-turn AP',()=>{
 const {battle}=makeBattle({party:[{...HERO,abilities:['stimulator'],items:{stimulator:1}}]});const h=battle.unit('noa'),base=h.ap;
 assert.equal(battle.useAbility('noa','stimulator','noa').ok,true);assert.equal(h.ap,base-1);
 battle.nextTurn();battle.nextTurn();assert.equal(h.ap,base+1);
 battle.nextTurn();battle.nextTurn();assert.equal(h.ap,base);
});
test('approved status fixes: tracking is a cleansable hostile status',()=>{
 const {battle}=makeBattle({party:[droneHero(['drone_track'])]});const enemy=battle.unit('drone1');
 assert.equal(battle.useAbility('noa','drone_track','drone1').ok,true);
 assert.ok(battle.cleansableStatuses(enemy.id).some(s=>s.id==='drone_tracking'));
});
test('approved status fixes: existing ARC equipment flag applies stun on hit and honors resistance',()=>{
 const h={...HERO,attrs:{...HERO.attrs,reflex:9,tech:9},weapons:{handR:'arcemitter'},armor:'none'};
 const e={id:'guard1',enemy:'guard',x:5.5,z:.5};const {battle}=makeBattle({party:[h],enemies:[e],rng:()=>.5});
 const result=battle.attack('noa','guard1');assert.equal(result.hit,true);assert.ok(battle.unit('guard1').statuses.some(s=>s.id==='stunned'));
 const other=makeBattle({party:[h],enemies:[e],rng:()=>.99}).battle;assert.equal(other.attack('noa','guard1').hit,true);assert.ok(!other.unit('guard1').statuses.some(s=>s.id==='stunned'));
});
test('approved status fixes: thermal grenade creates fire field; fragmentation does direct damage without field',()=>{
 const h={...HERO,abilities:['grenade_thermal','grenade_frag'],items:{grenade_thermal:1,grenade_frag:1}};
 const {battle}=makeBattle({party:[h]});const drone=battle.unit('drone1'),point={x:drone.x,z:drone.z},hp=drone.hp;
 assert.equal(battle.useAbility('noa','grenade_thermal',null,{destination:point}).ok,true);assert.equal(drone.hp,hp);assert.ok(battle.hazardCells().length>0);
 battle.nextTurn();assert.ok(drone.statuses.some(s=>s.id==='burning'));
 const other=makeBattle({party:[h]}).battle,d=other.unit('drone1');assert.equal(other.useAbility('noa','grenade_frag',null,{destination:{x:d.x,z:d.z}}).ok,true);assert.ok(d.hp<hp);assert.equal(other.hazardCells().length,0);
});


test('status sources: needle pins, glasshot bleeds organic targets, and equipped suppression applies only on successful hits',()=>{
 const h={...HERO,attrs:{...HERO.attrs,reflex:9,body:9},weapons:{handR:'shockneedler'},onHitStatuses:[{status:'suppressed',duration:1}]};
 const e={id:'guard1',enemy:'guard',x:2.5,z:.5};const {battle}=makeBattle({party:[h],enemies:[e],rng:()=>.5});const guard=battle.unit('guard1');
 assert.equal(battle.attack('noa','guard1').hit,true);assert.ok(guard.statuses.some(s=>s.id==='pinned'));assert.ok(guard.statuses.some(s=>s.id==='suppressed'));
 assert.equal(battle.setLoadout('noa',{weapons:{handR:'glasshot'},onHitStatuses:[]}),true);guard.statuses=[];assert.equal(battle.attack('noa','guard1').hit,true);assert.ok(guard.statuses.some(s=>s.id==='bleeding'));assert.ok(!guard.statuses.some(s=>s.id==='suppressed'));
 const m=makeBattle({party:[{...h,weapons:{handR:'glasshot'}}],enemies:[DRONE],rng:()=>.5}).battle;assert.equal(m.attack('noa','drone1').hit,true);assert.ok(!m.unit('drone1').statuses.some(s=>s.id==='bleeding'));
});
test('flash grenade selects disorientation on success and stun on failed Will save without direct HP damage',()=>{
 const h={...HERO,abilities:['grenade_flash'],items:{grenade_flash:1}};const {battle,rng}=makeBattle({party:[h],enemies:[{id:'a',enemy:'guard',x:5.5,z:.5},{id:'b',enemy:'guard',x:6.5,z:.5}]});
 const a=battle.unit('a'),b=battle.unit('b'),hp=a.hp;rng.push(d20(20),d20(1));
 assert.equal(battle.useAbility('noa','grenade_flash',null,{destination:{x:5.5,z:.5}}).ok,true);
 assert.ok(a.statuses.some(s=>s.id==='disoriented'));assert.ok(!a.statuses.some(s=>s.id==='stunned'));assert.ok(b.statuses.some(s=>s.id==='stunned'));assert.equal(a.hp,hp);assert.equal(b.hp,hp);
});
test('positive combos: real officer inspiration and self-stimulator grant one discounted active ability, consumed on use',()=>{
 const h={...HERO,abilities:['officer_assist']},m={...HERO,id:'mate',initiative:9,x:1.5,abilities:['stimulator','medic_heal','marksman_overwatch'],items:{stimulator:1}};
 const {battle}=makeBattle({party:[h,m]});assert.equal(battle.useAbility('noa','officer_assist','noa').ok,true);battle.nextTurn();const mate=battle.unit('mate');assert.equal(mate.id,battle.current().id);
 assert.equal(battle.useAbility('mate','stimulator','mate').ok,true);assert.ok(mate.statuses.some(s=>s.id==='battle_ready'));const ap=mate.ap;assert.equal(battle.useAbility('mate','medic_heal','mate').ok,true);assert.equal(mate.ap,ap-1);assert.ok(!mate.statuses.some(s=>s.id==='battle_ready'));
 assert.equal(battle.useAbility('mate','marksman_overwatch','mate').ok,true);assert.equal(mate.statuses.find(s=>s.id==='overwatch').value,3);
});
test('positive combos: therapy and intercept cleanse once; therapy and bastion heal ten percent',()=>{
 const h=droneHero(['drone_therapy']);h.abilities.push('tank_intercept','tank_bastion');const m={...HERO,id:'mate',initiative:9,x:1.5,hp:10,maxHp:40};
 const {battle}=makeBattle({party:[h,m]});const mate=battle.unit('mate');mate.statuses.push({id:'bleeding',turns:2,value:1});
 assert.equal(battle.useAbility('noa','tank_intercept','mate').ok,true);assert.equal(battle.useAbility('noa','drone_therapy','mate').ok,true);assert.ok(!mate.statuses.some(s=>s.id==='bleeding'));
 const other=makeBattle({party:[{...h,hp:10,maxHp:40}]}).battle;const own=other.unit('noa');assert.equal(other.useAbility('noa','drone_therapy','noa').ok,true);assert.equal(other.useAbility('noa','tank_bastion','noa').ok,true);assert.equal(own.hp,14);
});


test('reserve weapon cannot attack or extend ability range until explicitly swapped for one AP',()=>{
 const h={...HERO,weaponMode:'reserve',weapons:{handR:'cfsting',handL:'pulserifle'}};const {battle}=makeBattle({party:[h]});const hero=battle.unit('noa'),ap=hero.ap;
 let slots=battleSlotsOf(hero,{combatData:COMBAT,inBattle:true});assert.equal(slots.filter(s=>s.kind==='attack').length,1);assert.equal(slots.find(s=>s.kind==='attack').weapon,'cfsting');assert.equal(slots.find(s=>s.kind==='swap').ap,1);
 assert.equal(battle.attack('noa','drone1',{weaponSlot:'handL'}).ok,false);assert.equal(battle.attack('noa','drone1').ok,false);assert.equal(battle.useAbility('noa','marksman_aim','drone1').ok,false);assert.equal(hero.ap,ap);
 assert.equal(battle.setLoadout('noa',{weapons:{handR:'arcemitter',handL:'pulserifle'}}),false);
 assert.equal(battle.swapWeapon('noa').ok,true);assert.equal(hero.ap,ap-1);assert.equal(hero.weapons.handR,'pulserifle');
 slots=battleSlotsOf(hero,{combatData:COMBAT,inBattle:true});assert.equal(slots.find(s=>s.kind==='attack').weapon,'pulserifle');assert.ok(battle.attack('noa','drone1').ok);
 battle.nextTurn();assert.equal(battle.swapWeapon('noa').ok,false);
});
test('new catalog: approved damage and range, elemental statuses and fear remain distinct',()=>{
 const cases=[['scattergun','acoustic','feared',6,2],['thermal_projector','thermal','burning',7,2],['toxin_projector','chemical','toxin',8,2],['paralyzer','kinetic','pinned',15,3]];
 for(const [key,type,status,range,bonus] of cases){
  const w=COMBAT.weapons[key];assert.equal(w.range,range);if(key==='paralyzer')assert.equal(w.bonus,bonus);
  const h={...HERO,attrs:{...HERO.attrs,reflex:9,tech:9},weaponMode:'reserve',weapons:{handR:key}};const {battle}=makeBattle({party:[h],enemies:[{id:'guard1',enemy:'guard',x:5.5,z:.5}],rng:()=>.5});
  const shot=battle.attack('noa','guard1');assert.equal(shot.hit,true,key);assert.equal(shot.damageType,type,key);assert.ok(battle.unit('guard1').statuses.some(s=>s.id===status),key);
 }
 assert.equal(COMBAT.abilities.grenade_acid.effect.damageType,'chemical');
});
test('paralytic grenade uses an organic-only failed Will save and no direct damage',()=>{
 const h={...HERO,abilities:['grenade_paralytic'],items:{grenade_paralytic:1}};
 const {battle,rng}=makeBattle({party:[h],enemies:[{id:'a',enemy:'guard',x:5.5,z:.5},{id:'b',enemy:'drone',x:6.5,z:.5}]});
 const a=battle.unit('a'),b=battle.unit('b'),hp=a.hp;rng.push(d20(1));assert.equal(battle.useAbility('noa','grenade_paralytic',null,{destination:{x:5.5,z:.5}}).ok,true);assert.ok(a.statuses.some(s=>s.id==='pinned'));assert.equal(a.hp,hp);assert.ok(!b.statuses.some(s=>s.id==='pinned'));
});

test('AK-90 SP: station variant uses the agreed game stats, normal cover and no status proc',()=>{
 const w=COMBAT.weapons.ak90sp;assert.equal(w.dice,'2d6');assert.equal(w.bonus,2);assert.equal(w.range,9);assert.equal(w.acc,0);assert.equal(w.pierce,false);assert.equal(w.damageType,'kinetic');assert.equal(w.onHit,undefined);
 const h={...HERO,attrs:{...HERO.attrs,reflex:9},weaponMode:'reserve',weapons:{handR:'ak90sp'}};
 const {battle}=makeBattle({party:[h],rng:()=>.5});const target=battle.unit('drone1'),before=target.hp,ap=battle.unit('noa').ap;
 const shot=battle.attack('noa','drone1');assert.ok(shot.hit);assert.ok(target.hp<before);assert.equal(battle.unit('noa').ap,ap-2);assert.equal(target.statuses.length,0);
});


test('NPC-STATS: all authored types fixed and derived, independent of player level',()=>{
 const keys=['body','reflex','tech','perception','charisma','will'];
 const hp=(attrs,level)=>COMBAT.hero.hpBase+COMBAT.hero.hpPerBody*attrs.body+COMBAT.hero.hpPerHighest*Math.max(...keys.map(k=>attrs[k]))+COMBAT.hero.hpPerLevel*(level-1);
 for(const [id,def] of Object.entries(COMBAT.enemies)){
  assert.equal(def.statMode,'attributes',id);assert.ok(Number.isInteger(def.level)&&def.level>=1,id);
  for(const key of keys)assert.ok(Number.isInteger(def.attrs[key])&&def.attrs[key]>=1,id+' '+key);
  const scenario={enemies:[{id:'npc',enemy:id,x:5.5,z:.5}]};
  const low=makeBattle({...scenario,party:[{...HERO,level:1}]}).battle;
  const high=makeBattle({...scenario,party:[{...HERO,level:8,attrs:{...HERO.attrs,body:9}}]}).battle;
  const u=low.unit('npc'),v=high.unit('npc');
  assert.deepEqual(u.attrs,def.attrs,id);assert.equal(u.level,def.level,id);
  assert.equal(u.maxHp,hp(def.attrs,def.level),id);
  assert.equal(u.maxHp,def.hp,id+' mirror');assert.equal(u.initiativeBase,def.initiative,id+' mirror');
  assert.equal(u.initiativeBase,COMBAT.hero.initiativeBase+def.attrs.reflex,id);
  assert.equal(low.inspectUnit('npc').defense,COMBAT.rules.hitBase+def.def,id);
  assert.equal(low.inspectUnit('npc').level,def.level,id);
  assert.deepEqual([v.level,v.maxHp,v.attrs,v.initiativeBase],[u.level,u.maxHp,u.attrs,u.initiativeBase],id);
 }
});

test('NPC-STATS: partial authored overrides derive HP and initiative; explicit fixture HP is supported',()=>{
 const base=COMBAT.enemies.guard;
 const def={id:'npc',enemy:'guard',x:5.5,z:.5,overrides:{level:5,attrs:{body:5,reflex:4},def:2}};
 const {battle}=makeBattle({enemies:[def]});
 const u=battle.unit('npc');
 assert.deepEqual(u.attrs,{...base.attrs,body:5,reflex:4});
 assert.equal(u.maxHp,14+4*5+2*5+4);
 assert.equal(u.initiativeBase,COMBAT.hero.initiativeBase+4);
 assert.equal(battle.inspectUnit('npc').defense,RULES.hitBase+2);
 assert.equal(battle.forecast('npc','noa').mod,5+base.acc);
 const explicit=makeBattle({enemies:[{...def,overrides:{...def.overrides,hp:8,initiative:1}}]}).battle.unit('npc');
 assert.equal(explicit.hp,8);assert.equal(explicit.initiativeBase,1);
});


test('COM-COVER-01: боковое укрытие не делает дальний ящик укрытием от стрелка',()=>{
  const {battle}=makeBattle({covers:[
    {x:5.5,z:1.5,w:1,d:1,cover:'full'},
    {x:2.5,z:0.5,w:1,d:1,cover:'half'}
  ]});
  const prediction=battle.forecast('noa','drone1');
  assert.equal(prediction.cover,'none');
  assert.equal(prediction.dc,RULES.hitBase);
});

test('COM-COVER-01: направленное укрытие — фронт, сторона, даль, диагональ, LOS и единый расчёт',()=>{
  const sideFar=makeBattle({covers:[
    {x:5.5,z:1.5,w:1,d:1,cover:'full'},
    {x:2.5,z:0.5,w:1,d:1,cover:'half'}
  ]});
  const enemyCell=cellAtPoint(sideFar.battle.grid,DRONE.x,DRONE.z);
  assert.equal(coverAtCellFor(sideFar.battle.grid,enemyCell,HERO),'none');
  sideFar.rng.push(d20(2));
  const sideShot=sideFar.battle.attack('noa','drone1');
  assert.equal(sideShot.ok,true,String(sideShot.error));
  assert.equal(sideShot.cover,'none');
  assert.equal(sideShot.dc,RULES.hitBase);

  for(const [cover,dc] of [['full',RULES.hitBase+RULES.coverFull],['half',RULES.hitBase+RULES.coverHalf]]){
    const {battle}=makeBattle({covers:[{x:4.5,z:0.5,w:1,d:1,cover}]});
    const view=battle.forecast('noa','drone1');
    assert.equal(view.cover,cover);
    assert.equal(view.dc,dc);
    assert.equal(coverAtCellFor(battle.grid,enemyCell,HERO),cover);
  }

  const behind=makeBattle({covers:[{x:6.5,z:0.5,w:1,d:1,cover:'full'}]}).battle;
  assert.equal(behind.forecast('noa','drone1').cover,'none');

  const north=makeBattle({
    party:[{...HERO,x:5.5,z:2.5}],
    covers:[{x:5.5,z:1.5,w:1,d:1,cover:'full'}]
  }).battle;
  assert.equal(north.forecast('noa','drone1').cover,'full');

  const diag=makeBattle({
    party:[{...HERO,x:0.5,z:5.5}],
    covers:[{x:4.5,z:1.5,w:1,d:1,cover:'full'}]
  }).battle;
  assert.equal(diag.forecast('noa','drone1').cover,'full');
  const diagSide=makeBattle({
    party:[{...HERO,x:0.5,z:5.5}],
    covers:[{x:5.5,z:1.5,w:1,d:1,cover:'full'}]
  }).battle;
  assert.equal(diagSide.forecast('noa','drone1').cover,'none');

  const walled=makeBattle({walls:[{x:4.5,z:0.5,w:1,d:1}]}).battle;
  const wallView=walled.forecast('noa','drone1');
  assert.equal(wallView.los,false);
  assert.equal(wallView.canAttack,false);
  assert.equal(wallView.cover,'none');
});

test('COM-COVER-01: переносное укрытие защищает вплотную и перестаёт после разрушения',()=>{
  const engineer={...HERO,x:3.5,z:0.5,abilities:['engineer_barricade']};
  const {battle}=makeBattle({party:[engineer]});
  assert.equal(battle.useAbility('noa','engineer_barricade','noa',{destination:{x:4.5,z:0.5}}).ok,true);
  const enemyCell=cellAtPoint(battle.grid,DRONE.x,DRONE.z);
  const hero={x:3.5,z:0.5};
  assert.equal(battle.forecast('noa','drone1').cover,'half');
  assert.equal(coverAtCellFor(battle.grid,enemyCell,hero),'half');
  const cover=battle.portableCovers()[0];
  battle.damageCover(cover,cover.maxHp+cover.dr,[]);
  assert.equal(battle.forecast('noa','drone1').cover,'none');
  assert.equal(coverAtCellFor(battle.grid,enemyCell,hero),'none');
});

test('COM-COVER-01: cover none blocks movement but not shooting or hit DC',()=>{
  const {battle}=makeBattle({covers:[{x:4.5,z:0.5,w:1,d:1,cover:'none'}]});
  const cell=cellAtPoint(battle.grid,4.5,.5);
  assert.equal(battle.grid.blocked[cell.j*battle.grid.w+cell.i],1);
  assert.equal(battle.forecast('noa','drone1').cover,'none');
});

test('COM-TACTICAL-PLAY-01: preview uses the same movement restrictions as a click, without committing an action',()=>{
  for(const error of ['bastion','pinned','feared']){
    const {battle}=makeBattle();
    const actor=battle.unit('noa');
    actor.statuses.push({id:error,turns:1,source:'drone1'});
    const before=JSON.stringify([actor,battle.log()]);
    const plan=battle.previewMove('noa',1.5,.5);
    assert.equal(plan.error,error);
    assert.equal(JSON.stringify([actor,battle.log()]),before);
    assert.deepEqual(battle.moveTo('noa',1.5,.5),plan);
  }
});

test('COM-COVER-01: real loc_arena_builds half-cover geometry — opposing directions match forecast/actual and differ from wall LOS',()=>{
  // Read the actual authored cover transform as the arena layout evolves.
  const room=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8')).rooms.find(r=>r.id==='loc_arena_builds');
  const rect=room.rect;
  const object=room.objects.find(o=>o.id==='loc_arena_builds_cover_1');
  const cover={x:object.position.x,z:object.position.z,w:object.w,d:object.d,cover:'half'};
  const size=RULES.gridCellM;
  const cx=rect.x-rect.w/2+(Math.floor((cover.x-(rect.x-rect.w/2))/size)+.5)*size;
  const cz=rect.z-rect.d/2+(Math.floor((cover.z-(rect.z-rect.d/2))/size)+.5)*size;
  const hero={...HERO,id:'noa',x:cx,z:cz-2*size}; // north of cover
  const foe={id:'drone1',enemy:'drone',x:cx,z:cz+size}; // south of cover (defender behind cover from north attacker)
  const north=makeBattle({rect,party:[hero],enemies:[foe],covers:[cover]});
  const northView=north.battle.forecast('noa','drone1');
  north.rng.push(d20(11));
  const northShot=north.battle.attack('noa','drone1');
  assert.equal(northView.cover,'half');
  assert.equal(northView.dc,RULES.hitBase+RULES.coverHalf);
  assert.equal(northView.dcParts.cover,RULES.coverHalf);
  assert.equal(northView.los,true);
  assert.equal(northView.canAttack,true);
  assert.equal(northShot.cover,'half');
  assert.equal(northShot.dc,northView.dc);

  const southHero={...HERO,id:'noa',x:cx,z:cz+3*size}; // south attacker, cover is behind defender
  const south=makeBattle({rect,party:[southHero],enemies:[{...foe}],covers:[cover]});
  const southView=south.battle.forecast('noa','drone1');
  south.rng.push(d20(11));
  const southShot=south.battle.attack('noa','drone1');
  assert.equal(southView.cover,'none');
  assert.equal(southView.dc,RULES.hitBase);
  assert.equal(southView.dcParts.cover,0);
  assert.equal(southView.los,true);
  assert.equal(southView.canAttack,true);
  assert.equal(southShot.cover,'none');
  assert.equal(southShot.dc,southView.dc);

  // Same geometry as wall: blocks LOS from north, not from south (wall is on north side of defender)
  const wallNorth=makeBattle({rect,party:[hero],enemies:[{...foe}],walls:[{x:cover.x,z:cover.z,w:cover.w,d:cover.d}]});
  const wallNorthView=wallNorth.battle.forecast('noa','drone1');
  assert.equal(wallNorthView.los,false);
  assert.equal(wallNorthView.canAttack,false);
  assert.equal(wallNorthView.cover,'none');
  const wallSouth=makeBattle({rect,party:[southHero],enemies:[{...foe}],walls:[{x:cover.x,z:cover.z,w:cover.w,d:cover.d}]});
  const wallSouthView=wallSouth.battle.forecast('noa','drone1');
  assert.equal(wallSouthView.los,true);
  assert.equal(wallSouthView.cover,'none');
});

test('COM-COVER-01: сторона укрытия по оси смещения — скат, диагональ и обе стороны',()=>{
  /* цель (5.5,0.5) = клетка (15,10); укрытие в клетке (14,10) — прямо к западу.
     Атакующий (2.5,2.5) = клетка (12,12): смещение (-3,+2), луч выходит из
     клетки цели на запад — боковое укрытие обязано защитить. */
  const {battle:slant,rng}=makeBattle({
    party:[{...HERO,x:2.5,z:2.5}],
    covers:[{x:4.5,z:0.5,w:1,d:1,cover:'full'}]
  });
  const enemyCell=cellAtPoint(slant.grid,DRONE.x,DRONE.z);
  const hero={x:2.5,z:2.5};
  const slantView=slant.forecast('noa','drone1');
  assert.equal(slantView.cover,'full');
  assert.equal(slantView.dc,RULES.hitBase+RULES.coverFull);
  assert.equal(coverAtCellFor(slant.grid,enemyCell,hero),'full');
  assert.deepEqual(activeCoverMarker(slant.grid,enemyCell,hero)?.blocker,{i:14,j:10});
  rng.push(d20(2));
  const slantShot=slant.attack('noa','drone1');
  assert.equal(slantShot.ok,true,String(slantShot.error));
  assert.equal(slantShot.cover,'full');
  assert.equal(slantShot.dc,slantView.dc);

  /* точная диагональ (-3,+3): боковое укрытие защитой не является,
     диагональная клетка (14,11) — является; смещение 3:2 диагональ не берёт. */
  const diagHero={x:2.5,z:3.5};
  const diagSide=makeBattle({
    party:[{...HERO,...diagHero}],
    covers:[{x:4.5,z:0.5,w:1,d:1,cover:'full'}]
  }).battle;
  assert.equal(diagSide.forecast('noa','drone1').cover,'none');
  const diag=makeBattle({
    party:[{...HERO,...diagHero}],
    covers:[{x:4.5,z:1.5,w:1,d:1,cover:'full'}]
  }).battle;
  const diagGridCell=cellAtPoint(diag.grid,DRONE.x,DRONE.z);
  const diagView=diag.forecast('noa','drone1');
  assert.equal(diagView.cover,'full');
  assert.equal(diagView.dc,RULES.hitBase+RULES.coverFull);
  assert.equal(coverAtCellFor(diag.grid,diagGridCell,diagHero),'full');
  assert.deepEqual(activeCoverMarker(diag.grid,diagGridCell,diagHero)?.blocker,{i:14,j:11});
  const diagSlant=makeBattle({
    party:[{...HERO,...hero}],
    covers:[{x:4.5,z:1.5,w:1,d:1,cover:'full'}]
  }).battle;
  assert.equal(diagSlant.forecast('noa','drone1').cover,'none');

  /* одно и то же препятствие к западу от цели, атакующие на равной дистанции
     с запада и с востока: защищает только сторона, откуда идёт выстрел. */
  for(const [x,expected] of [[1.5,'full'],[9.5,'none']]){
    const {battle}=makeBattle({
      party:[{...HERO,x,z:0.5}],
      covers:[{x:4.5,z:0.5,w:1,d:1,cover:'full'}]
    });
    assert.equal(battle.forecast('noa','drone1').cover,expected,'x='+x);
  }
});

test('COM-GEOM: preview cells and actual damage agree at cone, line and circle boundaries',()=>{
 const configs=[
  {id:'cone',effect:{cone:{length:5,arc:90}},target:'enemy',aim:[4.5,.5],units:[[5.5,.5],[6.5,.5],[3.5,2.5],[1.5,4.5]]},
  {id:'line',effect:{line:{length:6}},target:'enemy',aim:[4.5,.5],units:[[6.5,.5],[7.5,.5],[4.5,1.5],[3.5,.5]]},
  {id:'circle',effect:{area:2},target:'area',aim:[4.5,.5],units:[[6.5,.5],[7.5,.5],[4.5,2.5],[4.5,3.5]]}
 ];
 for(const c of configs){
  const data=JSON.parse(JSON.stringify(COMBAT)),id='test_preview_'+c.id;
  data.abilities[id]={attr:'reflex',ap:2,cooldown:0,target:c.target,range:10,effect:{damage:'1d6',...c.effect},desc:''};
  const enemies=[{id:'aim',enemy:'guard',x:c.aim[0],z:c.aim[1]},...c.units.map(([x,z],i)=>({id:'e'+i,enemy:'guard',x,z}))];
  const {battle}=makeBattle({combat:data,party:[{...HERO,abilities:[id]}],enemies});
  const aim=battle.unit('aim'),cells=battle.shapeCells('noa',id,aim.x,aim.z);
  const predicted=new Set(cells.map(v=>v.i+','+v.j));
  const before=new Map(enemies.map(e=>[e.id,battle.unit(e.id).hp]));
  const inside=enemies.filter(e=>{const u=battle.unit(e.id),v=cellAtPoint(battle.grid,u.x,u.z);return predicted.has(v.i+','+v.j)}).map(e=>e.id).sort();
  assert.ok(inside.length>1&&inside.length<enemies.length,c.id+' boundary fixture');
  battle.unit('noa').ap=20;
  const hit=battle.useAbility('noa',id,'aim');
  assert.equal(hit.ok,true,c.id+': '+String(hit.error));
  assert.deepEqual(enemies.filter(e=>battle.unit(e.id).hp<before.get(e.id)).map(e=>e.id).sort(),inside,c.id);
 }
});

test('render-only cover forecast equals full forecast for real cover, flank, LOS and weapon cases without mutating combat',()=>{
  const expect=(battle,attacker,target)=>{
    const before=battle.snapshot(),result=battle.coverForecast(attacker,target);
    assert.deepEqual(battle.snapshot(),before,'visual cover query is read-only');
    const prior=battle.forecast(attacker,target);
    const projected=prior.ok?{ok:true,error:null,cover:prior.cover,flanked:prior.flanked}:{ok:false,error:prior.error};
    assert.deepEqual(result,projected);
    return result;
  };
  for(const [type,setup] of [
    ['none',{}],['half',{covers:[{...BOX_NEAR,cover:'half'}]}],
    ['full',{covers:[BOX_NEAR]}],['none',{walls:[WALL_MID]}]
  ]){
    const {battle,rng}=makeBattle(setup);
    const calls=rng.calls;
    const drone=battle.unit('drone1');
    for(const facing of [0,Math.PI/2,-Math.PI/2]){
      drone.facing=facing;
      const r=expect(battle,'noa','drone1');
      assert.equal(r.cover,type);
      if(setup.walls)assert.equal(r.flanked,false,'wall blocks flank');
      expect(battle,'drone1','noa'); // natural strike or actual enemy weapon
    }
    assert.equal(rng.calls,calls,'neither forecast consumes RNG');
  }
  const {battle}=makeBattle({covers:[BOX_NEAR]});
  const target=battle.unit('drone1'),hero=battle.unit('noa');
  target.statuses.push({id:'noCover',turns:1,source:'noa'});
  hero.statuses.push({id:'scout',turns:1,source:'noa'});
  expect(battle,'noa','drone1');
  target.statuses.push({id:'bastion',turns:1,source:target.id});
  expect(battle,'noa','drone1'); // protection is irrelevant to displayed cover
  hero.weapons={};hero.weaponMode='reserve';hero.natural=null;
  assert.deepEqual(expect(battle,'noa','drone1'),{ok:false,error:'no-weapon'});
  assert.deepEqual(expect(battle,'missing','drone1'),{ok:false,error:'no-unit'});
  assert.deepEqual(expect(battle,'noa','missing'),{ok:false,error:'no-target'});
  const openFlank=makeBattle({rules:{...RULES,flankOnlyIfCovered:false}}).battle;
  openFlank.unit('drone1').facing=Math.PI/2;
  expect(openFlank,'noa','drone1');
});

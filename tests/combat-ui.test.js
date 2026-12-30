/* tests/combat-ui.test.js · слой экрана боя src/ui2/combat.js.
   Проверяется то, что можно проверить без браузера: перевод журнала ядра на
   русский, причина недоступности слота и модель прогноза. Для переключателей
   используется простой DOM без отрисовки и расчёта геометрии.
   Числа — из assets/data/combat.json, строки — из assets/data/lang/ru.json:
   своих у теста нет. Броски идут через переданный rng.
   Запуск: node --test tests */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBattle } from '../src/combat/core.js';
import { battleQueueBrief, battleSlotsOf } from '../src/combat/scene.js';
import {
  translateLog, slotReason, forecastView, labelOf, textOfKey, abilityOf,
  apNumber, slotLabel, dcText, dcPartsOf, actionIcon, queueTipView, unitCardView, hpAnchor, battleLessonPosition, barkText,
  barkFeedRows, filterLogRows, groupRows, mountCombat
} from '../src/ui2/combat.js';
import { t } from '../src/i18n.js';

const COMBAT = JSON.parse(readFileSync(new URL('../assets/data/combat.json', import.meta.url), 'utf8'));
/* словарь ru разбит на части assets/data/lang/ru/*.json — сливаем */
const RU = {};
for (const name of ['codex.json', 'combat.json', 'dialogues.json', 'quests.json',
  'world.json', 'characters.json', 'items.json', 'interface.json']) {
  Object.assign(RU, JSON.parse(readFileSync(new URL('../assets/data/lang/ru/' + name, import.meta.url), 'utf8')));
}
const CONFIG = JSON.parse(readFileSync(new URL('../assets/data/config.json', import.meta.url), 'utf8'));
const RULES = COMBAT.rules;

/* rng по сценарию: значения из очереди, дальше 0.5 (середина колоды) */
function scripted() {
  const queue = [];
  const fn = () => (queue.length > 0 ? queue.shift() : 0.5);
  fn.push = (...values) => { queue.push(...values); return fn; };
  return fn;
}
/* значение rng, дающее ровно нужную грань кости */
const face = (value, sides) => (value - 0.5) / sides;

const HERO = {
  id: 'noa', name: 'НОА', cls: 'marksman',
  attrs: { body: 2, reflex: 3, tech: 2, perception: 2, charisma: 2, will: 2 },
  hp: 40, maxHp: 40,
  weapons: { handL: null, handR: 'pulserifle' },
  armor: 'cfvest',
  abilities: ['marksman_aim', 'assault_charge', 'medic_heal'],
  items: { medkit: 2 },
  initiative: 10,
  x: 0.5, z: 0.5
};
const DRONE = { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 };

function makeBattle(options = {}) {
  const rng = options.rng || scripted();
  const battle = createBattle({
    rect: { x: 0, z: 0, w: 20, d: 20 },
    colliders: options.colliders || [],
    party: options.party || [HERO],
    enemies: options.enemies || [DRONE],
    combat: COMBAT,
    rng
  });
  const units = {};
  for (const unit of battle.units) units[unit.id] = unit;
  return { battle, units, rng };
}

/* ── 1. имена ────────────────────────────────────────────────────────────── */
test('имя врага — ключ combat.json из словаря, имя героя — строка как есть', () => {
  assert.equal(labelOf('t.combat.enemy.drone.name'), RU['t.combat.enemy.drone.name']);
  assert.equal(labelOf('НОА'), 'НОА');
  assert.equal(textOfKey('t.combat.enemy.turret.name'), RU['t.combat.enemy.turret.name']);
  assert.equal(labelOf('combat.attack'), RU['combat.attack']);
  /* ключа нет — остаётся исходная строка, а не пустое место */
  assert.equal(labelOf('combat.нет_такого'), 'combat.нет_такого');
});

/* ── 2. журнал: начало боя ───────────────────────────────────────────────── */
test('журнал ядра переводится: инициатива, ход и ОД — русскими строками', () => {
  const { battle, units } = makeBattle();
  const rows = translateLog(battle.log(), units);
  assert.ok(rows.length >= 2, 'в журнале нет строк о начале боя');
  assert.match(rows[0].text, /^ОЧЕРЁДНОСТЬ: /);
  /* имя врага переведено, а не оставлено ключом */
  assert.ok(rows[0].text.includes(RU['t.combat.enemy.drone.name']), rows[0].text);
  /* технический токен «initiative a > b» на экран не попадает */
  assert.equal(rows.some((row) => row.text.includes('initiative')), false);
  const turn = rows.find((row) => row.text.includes('ход — раунд'));
  assert.ok(turn, 'нет строки о ходе');
  assert.match(turn.text, new RegExp(RULES.apPerTurn + '$'));
});

/* ── 3. журнал: атака склеивается в одну фразу ───────────────────────────── */
test('атака в журнале — короткая фраза, подробности в подсказке', () => {
  /* rng после создания боя: бросок инициативы при создании уже съел свои
     значения, иначе 14 на d20 не выпадет */
  const { battle, units, rng } = makeBattle();
  rng.push(face(14, 20), face(3, 6), face(4, 6));
  const heroId = battle.current().id;
  assert.equal(heroId, 'noa');
  const shot = battle.attack('noa', 'drone1');
  assert.equal(shot.ok, true);
  assert.equal(shot.roll, 14);

  const rows = translateLog(battle.log(), units);
  const line = rows.find((row) => row.kind === 'attack');
  assert.ok(line, 'фразы об атаке нет: ' + JSON.stringify(rows));
  assert.match(line.text, /^НОА → .+: (попадание|критическое попадание), \d+ урона$/);
  const tip = line.tip.lines.join('\n');
  assert.ok(tip.includes('2d6='), tip);
  assert.ok(tip.includes(RU['combat.log_damage_dr'].replace('{n}', '0')), tip);
  /* слагаемые расчёта на экран не попадают */
  const joined = rows.map((row) => row.text).join('\n');
  assert.equal(joined.includes('d20='), false);
  assert.equal(joined.includes('acc:'), false);
  assert.equal(joined.includes('dc:'), false);
  assert.equal(joined.includes('dmg:'), false);
});

/* ── 4. журнал: промах без урона ─────────────────────────────────────────── */
test('промах в журнале — без урона и с русским словом', () => {
  const { battle, units, rng } = makeBattle();
  rng.push(face(1, 20));   /* осечка: rules.fumbleRoll */
  battle.attack('noa', 'drone1');
  const rows = translateLog(battle.log(), units);
  const line = rows.find((row) => row.kind === 'attack');
  assert.ok(line, 'фразы об атаке нет');
  assert.match(line.text, /^НОА → .+: (промах|осечка)$/);
  assert.equal(/\d+ урона/.test(line.text), false);
  /* фраза стоит на своём месте в журнале, а не в конце списка: после неё
     остаются строки о ходе и конце хода */
  battle.endTurn('noa');
  const after = translateLog(battle.log(), units);
  const at = after.findIndex((row) => row.kind === 'attack');
  const end = after.findIndex((row) => row.text.includes('конец хода'));
  assert.ok(at >= 0 && end > at, 'промах ушёл в конец журнала: ' + JSON.stringify(after.map((row) => row.text)));
});

/* ── 5. журнал: гибель врага идёт в ту же фразу ──────────────────────────── */
test('добивание: «повержен» вклеивается в фразу атаки, отдельной строки нет', () => {
  const { battle, units, rng } = makeBattle({
    enemies: [{ id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5, overrides: { hp: 2 } }]
  });
  /* d20 = 20 — крит (rules.critRoll), дальше полный урон по 2d6 */
  for (let i = 0; i < 40; i += 1) rng.push(face(20, 20), face(6, 6), face(6, 6));
  let over = null;
  for (let i = 0; i < 20 && over === null; i += 1) {
    const who = battle.current();
    if (!who || who.kind !== 'hero') break;
    const shot = battle.attack(who.id, 'drone1');
    if (shot.ok && shot.targetHp <= 0) over = battle.status();
    if (!shot.ok) break;
  }
  assert.equal(over, 'victory', 'дрон не погиб за отведённые удары');
  const rows = translateLog(battle.log(), units);
  const kill = rows.find((row) => row.text.includes('повержен'));
  assert.ok(kill, 'нет строки о добивании: ' + JSON.stringify(rows.map((row) => row.text)));
  assert.ok(kill.text.includes('урона'), kill.text);
  assert.match(kill.text, /урона · .+ повержен$/, kill.text);
  /* гибель не дублируется отдельной строкой */
  assert.equal(rows.some((row) => row.text.endsWith(': погибает')), false);
});

/* ── 6. журнал: движение и конец хода ────────────────────────────────────── */
test('движение и конец хода — русскими строками с метрами и ОД', () => {
  const { battle, units } = makeBattle();
  battle.moveTo('noa', 3.5, 0.5);
  battle.endTurn('noa');
  const rows = translateLog(battle.log(), units);
  const move = rows.find((row) => row.text.includes('движение'));
  assert.ok(move, 'нет строки о движении');
  assert.match(move.text, /^НОА: движение [\d.]+ м, осталось ОД [\d.]+$/);
  /* дробные ОД: строка «ap 3.5» переводится, а не уходит в сырой вид */
  const frac = translateLog([{ round: 1, text: 'noa: move 2.5 m, ap 3.5' }], units);
  assert.match(frac[0].text, /осталось ОД 3\.5$/);
  const end = rows.find((row) => row.text.includes('конец хода'));
  assert.ok(end, 'нет строки о конце хода');
  assert.equal(end.text, 'НОА: конец хода');
});

/* ── 7. слоты: причина недоступности ─────────────────────────────────────── */
test('причина недоступности слота: ход врага, чужой ход, кулдаун, раз за бой, AP', () => {
  const base = { kind: 'ability', id: 'marksman_aim', ap: 3, cooldown: 0, usedOnce: false, oncePerBattle: false, requiresStill: false };
  const state = { busy: false, canAct: true, apLeft: 6, movedThisTurn: false };
  assert.equal(slotReason(base, state), null);
  assert.equal(slotReason({ ...base, kind: 'empty' }, state), null);
  assert.deepEqual(slotReason(base, { ...state, busy: true }), { key: 'combat.reason_busy', vars: {} });
  assert.deepEqual(slotReason(base, { ...state, canAct: false }), { key: 'combat.reason_not_turn', vars: {} });
  assert.deepEqual(slotReason({ ...base, cooldown: 2 }, state), { key: 'combat.reason_cooldown', vars: { n: 2 } });
  assert.deepEqual(slotReason({ ...base, oncePerBattle: true, usedOnce: true }, state), { key: 'combat.reason_once', vars: {} });
  assert.deepEqual(slotReason({ ...base, requiresStill: true }, { ...state, movedThisTurn: true }), { key: 'combat.reason_moved', vars: {} });
  assert.deepEqual(slotReason({ ...base, ap: 7 }, state), { key: 'combat.reason_no_ap', vars: { n: 7 } });
  assert.deepEqual(slotReason({ ...base, noWeapon: true }, state), { key: 'combat.reason_no_weapon', vars: {} });
  /* каждая причина — готовый ключ словаря, а не голая строка */
  for (const key of ['combat.reason_busy', 'combat.reason_not_turn', 'combat.reason_cooldown',
    'combat.reason_once', 'combat.reason_moved', 'combat.reason_no_ap', 'combat.reason_no_weapon']) {
    assert.equal(typeof RU[key], 'string', 'в словаре нет ключа ' + key);
  }
});

/* ── 8. прогноз: подписи укрытия и урона ─────────────────────────────────── */
test('прогноз: шанс попадания, урон мин–макс (средний), укрытие', () => {
  const { battle } = makeBattle({ colliders: [{ x: 6, z: 0.5, w: 1, d: 2 }] });
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.ok, true);
  const view = forecastView(Object.assign({ name: 't.combat.enemy.drone.name', hp: 16, maxHp: 16 }, forecast));
  assert.equal(view.empty, false);
  assert.equal(view.name, RU['t.combat.enemy.drone.name']);
  assert.ok(view.hit >= 0 && view.hit <= 100, 'шанс попадания вне 0…100: ' + view.hit);
  assert.match(view.damage, /^\d+–\d+ \(сред\. \d+\)$/);
  const allowedCovers = [
    RU['combat.cover_none'], RU['combat.cover_half'], RU['combat.cover_full'], RU['combat.cover_flank'],
    RU['combat.cover_none_open'],
    RU['combat.cover_side_half']?.replace('{n}', String(forecast.dcParts?.cover ?? '')),
    RU['combat.cover_side_full']?.replace('{n}', String(forecast.dcParts?.cover ?? '')),
    RU['combat.cover_side_ignored']?.replace('{cover}', RU['combat.cover_' + (forecast.cover || 'none')] || ''),
    RU['combat.cover_flanked_open']?.replace('{n}', String(Math.abs(Number(forecast.dcParts?.flank) || 0))),
  ].filter(Boolean);
  assert.ok(allowedCovers.includes(view.cover) || (forecast.flanked && view.cover.includes(RU['combat.cover_flank'])), 'укрытие не из словаря: ' + view.cover);
});

/* ── 9. прогноз: без оружия и пустой ─────────────────────────────────────── */
test('прогноз пуст, если считать нечего: без оружия и без цели', () => {
  const unarmed = { ...HERO, weapons: { handL: null, handR: null } };
  const { battle } = makeBattle({ party: [unarmed] });
  const view = forecastView(battle.forecast('noa', 'drone1'));
  assert.equal(view.empty, true);
  assert.equal(view.text, RU['combat.forecast_no_weapon']);
  assert.equal(forecastView(null).empty, true);
  assert.equal(forecastView(null).text, RU['combat.forecast_empty']);
});

/* ── 9b. прогноз: причина, почему удар не пройдёт ────────────────────────── */
test('прогноз: причина — вне дальности с числами, не видно цели, не хватает ОД', () => {
  const { battle } = makeBattle();
  const forecast = battle.forecast('noa', 'drone1');
  assert.equal(forecast.ok, true);
  const base = Object.assign({ name: 't.combat.enemy.drone.name', hp: 16, maxHp: 16 }, forecast);
  /* цель в 5.5 м, оружие бьёт на 1 м: строка с числами, а не общий текст */
  const far = forecastView({ ...base, dist: 5.5, range: 1, apCost: 2, apLeft: 6 });
  assert.deepEqual(far.reason, { key: 'combat.forecast_out_of_range', vars: { n: '5.5', m: '1' } });
  /* Полное укрытие повышает сложность, блокировка линии огня проверяется отдельно. */
  const covered = forecastView({ ...base, cover: 'full', dcParts: { base: 12, armor: 0, cover: 5, flank: 0 }, canAttack: true, dist: 5, range: 9, apCost: 2, apLeft: 6 });
  assert.equal(covered.reason, null);
  assert.match(covered.cover, /с этой стороны/);
  assert.match(covered.cover, /\+5/);
  const los = forecastView({ ...base, cover: 'none', canAttack: false, dist: 5, range: 9, apCost: 2, apLeft: 6 });
  assert.deepEqual(los.reason, { key: 'combat.forecast_no_los', vars: {} });
  /* очков меньше цены действия */
  const ap = forecastView({ ...base, dist: 5, range: 9, apCost: 3, apLeft: 1 });
  assert.deepEqual(ap.reason, { key: 'combat.forecast_no_ap', vars: {} });
  /* в дальности и с ОД причины нет */
  assert.equal(forecastView({ ...base, dist: 5, range: 9, apCost: 2, apLeft: 6 }).reason, null);
  /* все три строки есть в словаре, а дальность подставляется числом */
  for (const key of ['combat.forecast_out_of_range', 'combat.forecast_no_los', 'combat.forecast_no_ap']) {
    assert.equal(typeof RU[key], 'string', 'в словаре нет ключа ' + key);
  }
  const text = t(far.reason.key, far.reason.vars);
  assert.match(text, /5\.5 м/);
  assert.match(text, /1 м/);
});

test('прогноз: укрытие объясняет сторону и эффект, фланг и blocked LOS не вводят в заблуждение', () => {
  /* реальная геометрия: укрытие защищает только со стороны атаки */
  const rect = { x: 0, z: 0, w: 20, d: 14 };
  const cover = { x: 4.5, z: 0.5, w: 1, d: 1, cover: 'half' };
  const foe = { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 };
  const north = createBattle({ rect, walls: [], covers: [cover], party: [{ ...HERO, id: 'noa', x: 2.5, z: 0.5 }], enemies: [foe], combat: COMBAT, rng: scripted() });
  const south = createBattle({ rect, walls: [], covers: [cover], party: [{ ...HERO, id: 'noa', x: 7.5, z: 0.5 }], enemies: [{ ...foe }], combat: COMBAT, rng: scripted() });

  const northView = forecastView(north.forecast('noa', 'drone1'));
  assert.equal(northView.empty, false);
  assert.match(northView.cover, /с этой стороны/);
  assert.match(northView.cover, /\+2/);
  assert.match(northView.cover, /защите/);

  const southView = forecastView(south.forecast('noa', 'drone1'));
  assert.equal(southView.empty, false);
  assert.match(southView.cover, /открыта с этой стороны/);
  assert.doesNotMatch(southView.cover, /\+\d/);

  /* полное укрытие: эффект +5 */
  const full = createBattle({
    rect, walls: [], covers: [{ ...cover, cover: 'full' }],
    party: [{ ...HERO, id: 'noa', x: 2.5, z: 0.5 }], enemies: [{ ...foe }], combat: COMBAT, rng: scripted()
  });
  const fullView = forecastView(full.forecast('noa', 'drone1'));
  assert.match(fullView.cover, /с этой стороны/);
  assert.match(fullView.cover, /\+5/);

  /* фланг у укрытия: видно и укрытие, и что цель открыта с фланга */
  const flankedBattle = createBattle({
    rect, walls: [], covers: [{ ...cover, cover: 'full' }],
    party: [{ ...HERO, id: 'noa', x: 2.5, z: 0.5 }],
    enemies: [{ ...foe, facing: Math.PI / 2 }],
    combat: COMBAT, rng: scripted()
  });
  const flankedForecast = flankedBattle.forecast('noa', 'drone1');
  const flankView = forecastView(flankedForecast);
  assert.equal(flankedForecast.flanked, true);
  assert.match(flankView.cover, /Фланг/i);
  assert.match(flankView.cover, /−2|-\s?2/);
  assert.match(flankView.cover, /\+5/);

  /* линия огня закрыта стеной: причина отдельно, укрытие не притворяется защитой */
  const walled = createBattle({
    rect, walls: [{ x: 4.5, z: 0.5, w: 1, d: 1 }], covers: [],
    party: [{ ...HERO, id: 'noa', x: 2.5, z: 0.5 }], enemies: [{ ...foe }], combat: COMBAT, rng: scripted()
  });
  const blocked = walled.forecast('noa', 'drone1');
  const blockedView = forecastView(blocked);
  assert.equal(blocked.los, false);
  assert.deepEqual(blockedView.reason, { key: 'combat.forecast_no_los', vars: {} });
  assert.doesNotMatch(blockedView.cover, /\+\d/);

  /* укрытие есть геометрически, но не действует (пробивание/игнор): не обещать защиту */
  const ignored = forecastView({ ...north.forecast('noa', 'drone1'), dcParts: { base: 12, armor: 0, cover: 0, flank: 0 } });
  assert.match(ignored.cover, /не действует/);
  assert.doesNotMatch(ignored.cover, /\+\d/);
});

test('прогноз в DOM: укрытие показывает сторону и эффект', () => {
  const saved = new Map(['document', 'location', 'window', 'ResizeObserver'].map(k => [k, globalThis[k]]));
  const body = new Element('body');
  globalThis.document = {body, createElement: tag => new Element(tag), querySelectorAll: () => []};
  globalThis.location = {search: ''};
  globalThis.window = {innerWidth: 1280, innerHeight: 720};
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const rect = { x: 0, z: 0, w: 20, d: 14 };
    const cover = { x: 4.5, z: 0.5, w: 1, d: 1, cover: 'half' };
    const foe = { id: 'drone1', enemy: 'drone', x: 5.5, z: 0.5 };
    const north = createBattle({ rect, walls: [], covers: [cover], party: [{ ...HERO, id: 'noa', x: 2.5, z: 0.5 }], enemies: [foe], combat: COMBAT, rng: scripted() });
    const screen = mountCombat(body);
    screen.show({ round: 1, apLeft: 4, apMax: 6, canAct: true, queue: [{id:'noa',side:'party',name:'Ноа',current:true,hp:20,maxHp:22}], slots: [] });
    screen.setForecast({ ...north.forecast('noa', 'drone1'), ...foe, name: 'Дрон', hp: 16, maxHp: 16, x: 100, y: 100 });
    const forecast = screen.root.querySelector('.b2d-forecast');
    assert.equal(forecast.hidden, false);
    assert.match(forecast.innerHTML, /с этой стороны/);
    assert.match(forecast.innerHTML, /\+2/);
    screen.setForecast({ ...north.forecast('noa', 'drone1'), ...foe, name: 'Дрон', hp: 16, maxHp: 16, x: 100, y: 100, canAttack: false, los: false, cover: 'none', dcParts: { base: 12, armor: 0, cover: 0, flank: 0 } });
    const blocked = screen.root.querySelector('.b2d-forecast');
    assert.match(blocked.innerHTML, /Не видно цели/);
    assert.doesNotMatch(blocked.innerHTML, /\+\d к защите/);
    screen.close();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

/* ── 10. ключи журнала есть в словаре ────────────────────────────────────── */
test('все ключи журнала боя есть в assets/data/lang/ru.json', () => {
  const keys = ['combat.log_initiative', 'combat.log_turn', 'combat.log_end_turn',
    'combat.log_move', 'combat.log_attack_short', 'combat.log_attack_short_miss', 'combat.log_attack_short_kill',
    'combat.log_status', 'combat.log_status_end', 'combat.log_hp', 'combat.log_hp_revived',
    'combat.log_downed', 'combat.log_dead', 'combat.log_ability', 'combat.log_heal',
    'combat.log_heal_skipped', 'combat.log_dash', 'combat.log_ap', 'combat.log_revive',
    'combat.log_area', 'combat.log_cleanse', 'combat.log_raw',
    'combat.log_dc', 'combat.dc_base', 'combat.dc_cover', 'combat.dc_armor', 'combat.dc_flank',
    /* разбивка урона: «8 урона (1d8=6 + 2, броня −0, крит ×2)» */
    'combat.log_damage_detail', 'combat.log_damage_dice_bonus', 'combat.log_damage_dice_penalty',
    'combat.log_damage_bonus', 'combat.log_damage_penalty', 'combat.log_damage_dr',
    'combat.log_damage_crit',
    'combat.attack_weapon', 'combat.cell_move', 'combat.cell_charge',
    'combat.log_result_hit', 'combat.log_result_crit', 'combat.log_result_miss', 'combat.log_result_fumble'];
  for (const key of keys) assert.equal(typeof RU[key], 'string', 'в словаре нет ключа ' + key);
  /* имена статусов, на которые ссылается combat.json, тоже переведены */
  for (const id of Object.keys(COMBAT.statuses)) {
    const key = COMBAT.statuses[id].name;
    assert.equal(typeof RU[key], 'string', 'в словаре нет ключа статуса ' + key);
  }
});

/* ── 11. способности врагов: имя и описание есть в словаре ───────────────── */
test('у каждой способности врага из combat.json есть имя и описание в словаре', () => {
  for (const id of Object.keys(COMBAT.enemyAbilities)) {
    const def = COMBAT.enemyAbilities[id];
    assert.equal(typeof RU[def.name], 'string', 'в словаре нет ключа ' + def.name);
    assert.equal(typeof RU[def.desc], 'string', 'в словаре нет ключа ' + def.desc);
    /* и подпись способности — переведённое имя, а не технический id */
    assert.equal(abilityOf(id), RU[def.name]);
  }
});

/* ── 12. журнал: способность названа именем, статус — из данных ──────────── */
test('строка применения способности — русское имя, а не id из ядра', () => {
  const units = { drone1: { name: 't.combat.enemy.drone.name' }, noa: { name: 'НОА' } };
  const rows = translateLog([
    { round: 2, text: 'drone1: ability drone_mark -> noa (ap 2 -> 1)' },
    { round: 2, text: 'noa: status marked +2' }
  ], units);
  assert.equal(rows.length, 2, JSON.stringify(rows));
  assert.ok(rows[0].text.includes(RU['t.combat.enemy.drone.name']), rows[0].text);
  assert.ok(rows[0].text.includes(RU['t.combat.drone_mark.name']), rows[0].text);
  assert.equal(rows[0].text.includes('drone_mark'), false, rows[0].text);
  assert.ok(rows[1].text.includes(RU['t.combat.status.marked']), rows[1].text);
});

test('карточка, прогноз и подсказка очереди получают снимок действующих статусов', () => {
  const unit = {
    id: 'd1', type: 'drone', name: 't.combat.enemy.drone.name', side: 'enemy',
    statuses: [{ id: 'marked', turns: 2 }, { id: 'pinned', turns: 0 }]
  };
  const brief = battleQueueBrief(unit, null, {});
  unit.statuses[0].turns = 1;
  assert.equal(brief.type, 'drone');
  assert.deepEqual(brief.statuses, [{ id: 'marked', turns: 2 }]);
  const briefLabel = RU['t.combat.status.marked'] + ' · ' + t('combat.status_turns', { n: 2 });
  const label = briefLabel + ' — ' + COMBAT.statuses.marked.effect;
  assert.ok(label.includes('2'));
  assert.deepEqual(queueTipView(brief).statuses, [briefLabel]);
  assert.deepEqual(forecastView(brief).statuses, [briefLabel]);
  assert.deepEqual(unitCardView(brief).statuses, [label]);
  for (const view of [queueTipView, unitCardView, forecastView]) {
    assert.deepEqual(view({ statuses: [] }).statuses, []);
    assert.deepEqual(view({}).statuses, []);
  }
});

test('журнал: урон по форме переводится одной строкой без технического токена', () => {
  const units = { a: { id: 'a', type: 'test_subject' }, h: { id: 'h', type: 'noa' } };
  const rows = translateLog([
    { round: 1, text: 'sweep a -> h: dmg 2, hp 50 -> 48' },
    { round: 1, text: 'sweep a -> h: dmg 9, hp 9 -> 0 dead' }
  ], units);
  assert.equal(rows.length, 2);
  assert.ok(rows[0].text.includes('2'), rows[0].text);
  assert.ok(!rows[0].text.includes('sweep'), rows[0].text);
  assert.notEqual(rows[0].text, rows[1].text);
});

/* ── 12b. барки ─────────────────────────────────────────────────────────── */
test('барки: голос юнита, запасной common и отсутствие перевода', () => {
  const units = {
    guard1: { id: 'guard1', type: 'guard' },
    noa: { id: 'noa' },
    drone9: { id: 'drone9', type: 'unknown' }
  };
  assert.ok([1,2,3].map(n=>RU['combat.bark.guard.hurt.'+n]).includes(barkText(units,'guard1','hurt',1)));
  assert.ok([1,2,3].map(n=>RU['combat.bark.noa.low.'+n]).includes(barkText(units,'noa','low',1)));
  const common = [1,2,3].map(n=>RU['combat.bark.common.hurt.'+n]);
  assert.ok(common.includes(barkText(units, 'drone9', 'hurt', 1)), 'нет запасного голоса');
  assert.equal(barkText(units, 'drone9', 'hurt', 1), barkText(units, 'drone9', 'hurt', 1),
    'вариант не детерминирован');
  assert.equal(barkText(units, 'nobody', 'unknown_event', 1), '');
});

test('барки в журнале: строка переводится, без перевода не показывается', () => {
  const units = { guard1: { id: 'guard1', type: 'guard' } };
  const rows = translateLog([
    { round: 1, text: 'bark: guard1 hurt' },
    { round: 1, text: 'bark: guard1 no_such_event' }
  ], units);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.ok([1,2,3].map(n=>RU['combat.bark.guard.hurt.'+n]).includes(rows[0].text));
  assert.equal(rows[0].bark, true);
  assert.equal(rows[0].side, 'enemy');
  assert.equal(typeof rows[0].speaker, 'string');
  const party = translateLog([{ round: 1, text: 'bark: noa low' }], { noa: { id: 'noa', side: 'party' } });
  assert.equal(party[0].side, 'party');
});

test('повторные барки одного события чередуют варианты и остаются стабильными при повторном рендере', () => {
  const units = { unknown: { id: 'unknown', type: 'unknown' }, guard1: { id:'guard1', type:'guard' } };
  const entries = Array.from({length: 6}, (_, i) => ({ round: Math.floor(i/2)+1, text:'bark: unknown hurt' }));
  const rows = translateLog(entries, units);
  assert.equal(rows.length, entries.length);
  assert.deepEqual(translateLog(entries, units), rows);
  assert.deepEqual(translateLog(entries.slice(0,3), units), rows.slice(0,3));
  assert.ok(new Set(rows.map(row=>row.text)).size>=2);
  for(let i=1;i<rows.length;i++) assert.notEqual(rows[i].text, rows[i-1].text);
  const fixed=translateLog([{round:1,text:'bark: guard1 hurt'},{round:2,text:'bark: guard1 hurt'}],units);
  assert.notEqual(fixed[0].text, fixed[1].text);
});

test('лента барков: без повторов, не больше лимита', () => {
  const rows = [
    { bark: true, text: 'A', speaker: 'a', side: 'enemy' },
    { bark: true, text: 'A', speaker: 'b', side: 'enemy' },
    { text: 'обычная строка' },
    { bark: true, text: 'B', speaker: 'c', side: 'party' },
    { bark: true, text: 'C', speaker: 'd', side: 'party' }
  ];
  assert.deepEqual(barkFeedRows(rows, 2).map(r => r.text), ['B', 'C']);
  assert.deepEqual(barkFeedRows(rows, 3).map(r => r.text), ['A', 'B', 'C']);
  assert.deepEqual(barkFeedRows([], 2), []);
});

test('оружие и каждое из классовых действий имеют ячейку атласа', () => {
  const [attack] = battleSlotsOf({ weapons: { handR: 'cfsting' } }, { combatData: COMBAT });
  assert.equal(actionIcon(attack), 13);
  assert.equal(actionIcon({ id: 'attack' }), 0);
  assert.equal(actionIcon({ id: 'revive' }), actionIcon({ id: 'medic_heal' }));
  assert.equal(actionIcon({ id: 'unknown' }), undefined);
  for (const id of Object.keys(COMBAT.abilities)) {
    const index = actionIcon({ id });
    assert.ok(Number.isInteger(index) && index >= 0 && index < 16, id);
  }
});

test('полоса здоровья смещается от панелей и соседних бойцов, при нехватке места пропускается', () => {
  const panel = { left: 40, right: 230, top: 0, bottom: 80 };
  const first = hpAnchor(140, 88, [panel]);
  assert.ok(first.top >= panel.bottom);
  assert.equal(hpAnchor(140, 88, [panel, first]), null);
  assert.equal(hpAnchor(300, 88, [panel]).bottom, 88);
  const current = hpAnchor(140, 108, [panel], 35);
  assert.ok(current.top >= panel.bottom);
  assert.equal(current.bottom - current.top, 35);
});

test('множитель со спины и штраф в упор совпадают в прогнозе и журнале', () => {
  const effects = { rearAttack: true, rearMultiplier: 1.5, pointBlankMod: -2 };
  const modifiers = forecastView(effects).modifiers;
  assert.deepEqual(modifiers, [
    { label: RU['combat.rear_attack'], value: '×1.5' },
    { label: RU['combat.point_blank'], value: '−2' }
  ]);
  assert.deepEqual(forecastView({ rearAttack: false, rearMultiplier: 1, pointBlankMod: 0 }).modifiers, []);
  const rows = translateLog([
    { round: 1, text: 'noa: turn round 1 ap 6' },
    { round: 1, text: 'd20=14', ...effects },
    { round: 1, text: 'total=18 hit' },
    { round: 1, text: 'drone1: hp 16 -> 9' }
  ], {});
  const line = rows.find(row => row.kind === 'attack');
  assert.ok(line, JSON.stringify(rows));
  const tip = line.tip.lines.join('\n');
  for (const { label, value } of modifiers) {
    assert.ok(label && tip.includes(label + ' ' + value), tip);
  }
  assert.equal(line.text.includes(RU['combat.point_blank']), false,
    'поправка осталась в короткой строке: ' + line.text);
});

test('журнал: множители урона видны, а HP-строка не подменяет посчитанный урон', () => {
  const units = { noa: { name: 'НОА' }, guard1: { name: 'ОХРАННИК' } };
  const rows = translateLog([
    { round: 1, text: 'noa: turn round 1 ap 6' },
    { round: 1, text: 'd20=12', rearAttack: true, rearMultiplier: 1.5, pointBlankMod: 0 },
    { round: 1, text: 'total=17 hit' },
    { round: 1, text: 'dmg: dice 2d6=11, flat 0, dr 0, resist 0.75, rear 1.5 -> 12' },
    { round: 1, text: 'guard1: hp 8 -> 0' },
    { round: 1, text: 'guard1: dead' }
  ], units);
  const line = rows.find(row => row.kind === 'attack');
  assert.ok(line, JSON.stringify(rows));
  assert.ok(line.text.includes('12 урона'), line.text);
  assert.equal(line.text.includes('8 урона'), false, line.text);
  const tip = line.tip.lines.join('\n');
  assert.ok(tip.includes(RU['combat.log_damage_resist'].replace('{n}', '0.75')), tip);
  assert.ok(tip.includes(RU['combat.log_damage_rear'].replace('{n}', '1.5')), tip);
  assert.ok(tip.includes(
    RU['combat.tip_overkill'].replace('{over}', '4').replace('{hp}', '8')), tip);
});

/* ── 13. разбивка DC ─────────────────────────────────────────────────────── */
test('DC в журнале — не голое число, а слагаемые', () => {
  const parts = dcPartsOf('dc: hitBase 12 armor 1 cover 5 flank 0 -> 18');
  assert.deepEqual(parts, { base: 12, armor: 1, cover: 5, flank: 0, dc: 18 });
  assert.equal(dcText(18, parts), t('combat.log_dc', {
    dc: '18',
    parts: [t('combat.dc_base', { n: 12 }), t('combat.dc_cover', { n: 5 }), t('combat.dc_armor', { n: 1 })].join(' + ')
  }));
  /* без разбивки — прежнее голое число, а не пустое место */
  assert.equal(dcText(18, null), '18');

  const units = { noa: { name: 'НОА' }, drone1: { name: 't.combat.enemy.drone.name' } };
  const rows = translateLog([
    { round: 1, text: 'noa: turn round 1 ap 6' },
    { round: 1, text: 'd20=14' },
    { round: 1, text: 'acc: reflex 3, weapon 1, statuses 0 -> 4' },
    { round: 1, text: 'dc: hitBase 12 armor 1 cover 5 flank 0 -> 18' },
    { round: 1, text: 'total=18 hit' },
    { round: 1, text: 'dmg: dice 2d6=7, flat 0, dr 0 -> 7' },
    { round: 1, text: 'drone1: hp 16 -> 9' },
    { round: 1, text: 'ap: 6 -> 4' }
  ], units);
  const line = rows.find((row) => row.kind === 'attack');
  assert.ok(line, JSON.stringify(rows));
  assert.ok(line.tip.lines.join('\n').includes('18 (12 база + 5 укрытие + 1 броня)'),
    line.tip.lines.join('\n'));
});

/* ── 14. статусы — русские имена из данных ───────────────────────────────── */
test('статусы журнала переводятся по combat.json → statuses[id].name', () => {
  const units = { noa: { name: 'НОА' } };
  const rows = translateLog([
    { round: 1, text: 'noa: status aimed +1' },
    { round: 1, text: 'noa: status pinned' },
    { round: 1, text: 'noa: status marked +2' },
    { round: 1, text: 'noa: status stunned' },
    { round: 1, text: 'noa: status noCover' }
  ], units);
  const text = rows.map((row) => row.text).join('\n');
  assert.ok(text.includes(RU['t.combat.status.aimed'] + ' +1'), text);
  assert.ok(text.includes(RU['t.combat.status.pinned']), text);
  assert.ok(text.includes(RU['t.combat.status.marked'] + ' +2'), text);
  assert.ok(text.includes(RU['t.combat.status.stunned']), text);
  assert.ok(text.includes(RU['t.combat.status.noCover']), text);
});

/* ── 15. дробные ОД и подпись слота атаки ────────────────────────────────── */
test('ОД одним знаком, слот атаки подписан оружием и дальностью', () => {
  assert.equal(apNumber(4.3), '4.3');
  assert.equal(apNumber(6), '6.0');
  assert.equal(apNumber(0), '0.0');
  assert.equal(apNumber(2.25), '2.3');

  const weapon = COMBAT.weapons.cfsting;
  const label = slotLabel({ label: 'combat.attack_weapon', vars: { name: weapon.name, n: weapon.range } });
  assert.equal(label, t('combat.attack_weapon', { name: RU[weapon.name], n: weapon.range }));
  assert.ok(label.includes(RU[weapon.name]), label);
  assert.ok(label.includes(String(weapon.range) + ' м'), label);
  /* слот без vars подписывается как раньше */
  assert.equal(slotLabel({ label: 'combat.attack' }), RU['combat.attack']);
});

/* ── 16. полоски здоровья: числа и цвета в данных, а не в коде ───────────── */
test('config.combat.bars: высота, ширина, толщина, отступ и цвета — в данных', () => {
  const bars = CONFIG.combat && CONFIG.combat.bars;
  assert.ok(bars && typeof bars === 'object', 'нет config.combat.bars');
  for (const key of ['heightM', 'widthM', 'thicknessM', 'insetM', 'fillThickness']) {
    assert.ok(Number.isFinite(bars[key]) && bars[key] > 0, 'нет положительного числа ' + key);
  }
  /* заливка умещается в фон: отступ не съедает ширину целиком */
  assert.ok(bars.widthM > bars.insetM * 2, 'отступ шире полоски');
  for (const key of ['heroFill', 'enemyFill', 'backdrop', 'downedFill']) {
    assert.match(bars[key], /^#[0-9a-f]{6}$/i, 'нет цвета ' + key);
  }
  /* мигание лежачего задано временем, а не числом кадров */
  assert.ok(Number.isFinite(bars.blinkMs) && bars.blinkMs > 0, 'нет blinkMs');
});

/* ── 17. подсказки журнала ───────────────────────────────────────────────── */
test('подсказка атаки: слагаемые, тип урона и тыл', () => {
  const units = { noa: { name: 'НОА' }, drone1: { name: 'ДРОН', type: 'drone' } };
  const rows = translateLog([
    { round: 1, text: 'noa: turn round 1 ap 6' },
    { round: 1, text: 'd20=14', rearAttack: true, rearMultiplier: 1.5, pointBlankMod: 0 },
    { round: 1, text: 'acc: reflex 3, weapon 1, statuses 0 -> 4' },
    { round: 1, text: 'dc: hitBase 12 armor 1 cover 5 flank 0 -> 18' },
    { round: 1, text: 'total=18 hit' },
    { round: 1, text: 'dmg: dice 2d6=7, flat 0, dr 0, type kinetic, resist 0.75, rear 1.5 -> 8' },
    { round: 1, text: 'drone1: hp 16 -> 8' },
    { round: 1, text: 'ap: 6 -> 4' }
  ], units);
  const row = rows.find(r => r.kind === 'attack');
  assert.ok(row && row.tip, JSON.stringify(rows));
  assert.ok(row.tip.title.includes('НОА') && row.tip.title.includes('ДРОН'), row.tip.title);
  const tip = row.tip.lines.join('\n');
  assert.ok(tip.includes('14 + 4 = 18'), tip);
  assert.ok(tip.includes(RU['combat.log_damage_type'].replace('{type}', RU['combat.damage_type.kinetic'])), tip);
  assert.ok(tip.includes(RU['combat.log_damage_rear'].replace('{n}', '1.5')), tip);
});

test('подсказка промаха: не хватило до сложности и укрытие', () => {
  const units = { noa: { name: 'НОА' }, drone1: { name: 'ДРОН' } };
  const rows = translateLog([
    { round: 1, text: 'noa: turn round 1 ap 6' },
    { round: 1, text: 'd20=5' },
    { round: 1, text: 'acc: reflex 3, weapon 1, statuses 0 -> 4' },
    { round: 1, text: 'dc: hitBase 12 armor 1 cover 5 flank 0 -> 18' },
    { round: 1, text: 'total=9 miss' },
    { round: 1, text: 'ap: 6 -> 4' }
  ], units);
  const tip = rows.find(r => r.kind === 'attack').tip.lines.join('\n');
  assert.ok(tip.includes(RU['combat.tip_miss_gap'].replace('{n}', '9')), tip);
  assert.ok(tip.includes(RU['combat.tip_miss_cover'].replace('{n}', '5')), tip);
});

test('фильтр журнала: атаки, статусы, движение и барки', () => {
  const rows = [
    { kind: 'attack', text: 'a' }, { kind: 'status', text: 's' },
    { kind: 'move', text: 'm' }, { kind: 'bark', text: 'b' }
  ];
  assert.equal(filterLogRows(rows, 'all').length, 4);
  assert.deepEqual(filterLogRows(rows, 'bark').map(r => r.text), ['b']);
  assert.deepEqual(filterLogRows([], 'attack'), []);
});

test('группировка журнала: барки и перемещения одного юнита', () => {
  const rows = groupRows([
    { round: 2, kind: 'bark', text: 'Боец упал!' },
    { round: 2, kind: 'bark', text: 'Боец упал!' },
    { round: 2, kind: 'move', unitId: 'g1', unitName: 'ОХРАНА', meters: 2.4, detail: 'рывок 2.4 м', text: 'рывок' },
    { round: 2, kind: 'move', unitId: 'g1', unitName: 'ОХРАНА', meters: 4.8, detail: 'движение 4.8 м', text: 'движение' },
    { round: 2, kind: 'bark', text: 'Цель снята.' }
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].text, 'Боец упал! ×2');
  assert.equal(rows[1].kind, 'move');
  assert.ok(rows[1].tip && rows[1].tip.lines.length === 2, JSON.stringify(rows[1]));
  assert.equal(rows[1].text, t('combat.log_move_group', { name: 'ОХРАНА', m: '7.2' }));
});

test('карточка юнита: ОД, инициатива и способности', () => {
  const card = unitCardView({
    id: 'd1', name: 't.combat.enemy.drone.name', side: 'enemy', hp: 5, maxHp: 10,
    ap: 3, apMax: 6, initiative: 4, abilities: ['drone_mark']
  });
  assert.equal(card.ap, 3);
  assert.equal(card.apMax, 6);
  assert.equal(card.initiative, 4);
  assert.deepEqual(card.abilities, ['drone_mark']);
  assert.equal(unitCardView({ id: 'x' }).ap, null);
});

test('журнал: проверка взлома переводится', () => {
  const rows = translateLog([
    { round: 1, text: 'hack: eng d20=15 + tech 4 = 19 vs 12 -> success' }
  ], { eng: { name: 'ИНЖЕНЕР' } });
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.ok(rows[0].text.includes('ИНЖЕНЕР'), rows[0].text);
  assert.ok(rows[0].text.includes('успех'), rows[0].text);
  assert.ok(rows[0].text.includes('19'), rows[0].text);
});

test('подсказка очереди: поза боя', () => {
  const brief = battleQueueBrief({
    id: 'd1', type: 'drone', name: 't.combat.enemy.drone.name', side: 'hostiles',
    hp: 5, maxHp: 10, battlePose: 'crouch', statuses: []
  }, null, {});
  assert.equal(brief.pose, 'crouch');
  assert.equal(queueTipView(brief).pose, RU['combat.pose_crouch']);
  assert.equal(queueTipView({}).pose, '');
});

test('BACKLOG 16: реальная метка противника показывает два хода, один ход, затем исчезает', () => {
 const { battle, units, rng } = makeBattle({party:[{...HERO,abilities:[...HERO.abilities,'marksman_mark']}]});
 rng.push(face(20,20));
 const result=battle.useAbility('noa','marksman_mark','drone1');
 assert.equal(result.ok,true,String(result.error));
 const enemy=battle.unit('drone1'), label=RU['t.combat.status.marked'];
 const snapshot=()=>battleQueueBrief(enemy,null,{});
 const verify=n=>{
   const brief=snapshot();
   const row=label+' · '+t('combat.status_turns',{n});
   assert.deepEqual(queueTipView(brief).statuses,n?[row]:[]);
   assert.deepEqual(unitCardView(brief).statuses,n?[row+' — '+COMBAT.statuses.marked.effect]:[]);
   assert.deepEqual(forecastView(battle.forecast('noa','drone1')).statuses,n?[row]:[]);
 };
 verify(2);
 assert.equal(battle.nextTurn().id,'drone1');verify(2);
 assert.equal(battle.nextTurn().id,'noa');verify(1);
 assert.equal(battle.nextTurn().id,'drone1');verify(1);
 assert.equal(battle.nextTurn().id,'noa');verify(0);
 assert.equal(enemy.statuses.some(s=>s.id==='marked'),false);
 assert.ok(translateLog(battle.log(),units).some(r=>r.kind==='status'&&r.text.includes(label)&&r.text.includes('законч')));
});

// Общий адаптер для проверки событий на реальных панелях без браузера.
class Element {
    constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.handlers = {};
      this.style = {setProperty(name,value){this[name]=value;}, removeProperty(name){delete this[name];}};
      const names = new Set();
      this.classList = { add: x=>names.add(x), remove: x=>names.delete(x), contains: x=>names.has(x),
        toggle: (x,on)=> on===undefined?(names.has(x)?names.delete(x):names.add(x)):(on?names.add(x):names.delete(x)) };
    }
    set innerHTML(html) { this.html = html; this.children = []; }
    get innerHTML() { return this.html || ''; }
    appendChild(n) { this.children.push(n); return n; }
    append(...nodes) { this.children.push(...nodes); }
    contains(node) { return this === node || this.children.some(c => c.contains(node)); }
    getAttribute(name) { return this[name]; }
    removeAttribute(name) { delete this[name]; }
    getBoundingClientRect() { return {left: 100, top: 600, width: 80, height: 80}; }
    setAttribute(name, value) { this[name] = value; }
    querySelector(selector) {
      for (const child of this.children) {
        if (child['data-slot'] !== undefined && selector === '[data-slot="' + child['data-slot'] + '"]') return child;
        if (child.className?.split(' ').includes(selector.slice(1))) return child;
        const nested = child.querySelector(selector);
        if (nested) return nested;
      }
      return null;
    }
    addEventListener(k,fn) { this.handlers[k]=fn; }
    find(id) { if(this.id===id)return this;for(const child of this.children){const hit=child.find(id);if(hit)return hit;}return null; }
    querySelectorAll(sel) { return this.children.flatMap(c=>[...(sel==='[data-track]' && c.dataset.track!==undefined?[c]:[]),...c.querySelectorAll(sel)]); }
    canPlayType() { return ''; }
    load() {}
}

test('COMBAT-ANIM-SPEED: настройка темпа врага читает/переключает 4 режима и понимает старые значения', async () => {
  const prior=globalThis.document, priorWindow=globalThis.window;
  globalThis.window={};
  const body=new Element('body');globalThis.document={body,createElement:t=>new Element(t)};
  try {
    const {mountSettings}=await import('../src/ui2/settings.js');
    assert.equal(CONFIG.defaults.fastEnemyMode, 1);
    assert.equal(RU['settings.fast_enemy_mode'], 'Темп ходов врага');
    const params={...CONFIG.defaults};
    const events=[];
    const api={params,setParam(k,v){events.push([k,v]);params[k]=v; return v;}};
    const panel=mountSettings(body,{api:()=>api});panel.open();
    const control=body.find('setFastEnemyMode');
    assert.ok(control);
    assert.equal(control.textContent, '×1');
    control.handlers.click();
    assert.deepEqual(events,[['fastEnemyMode',2]]);
    params.fastEnemyMode=2; panel.sync();
    assert.equal(control.textContent, '×2');
    params.fastEnemyMode=3; panel.sync();
    assert.equal(control.textContent, '×3');
    params.fastEnemyMode=0; panel.sync();
    assert.match(String(control.textContent), /Пропуск|Skip/);
    // старое сохранение: fastEnemyTurns=true должно читаться как ×2
    delete params.fastEnemyMode; params.fastEnemyTurns=true; panel.sync();
    assert.equal(control.textContent, '×2');
    // старое сохранение: fastEnemyTurns=false должно читаться как ×1
    params.fastEnemyTurns=false; panel.sync();
    assert.equal(control.textContent, '×1');
    // повторное открытие читает текущее состояние
    params.fastEnemyMode=0; panel.close(); panel.open();
    assert.match(String(control.textContent), /Пропуск|Skip/);
  } finally { if(prior===undefined)delete globalThis.document;else globalThis.document=prior;
    if(priorWindow===undefined)delete globalThis.window;else globalThis.window=priorWindow; }
});

test('штатный бой R-7: текущий ход, цена действия, дробные ОД и края прогноза', () => {
  const saved = new Map(['document', 'location', 'window', 'ResizeObserver'].map(k => [k, globalThis[k]]));
  const body = new Element('body');
  globalThis.document = {body, createElement: tag => new Element(tag), querySelectorAll: () => []};
  globalThis.location = {search: ''};
  globalThis.window = {innerWidth: 1280, innerHeight: 720};
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const {battle} = makeBattle();
    const screen = mountCombat(body);
    const {root} = screen;
    const hero = {id: 'noa', name: 'Ноа', side: 'party', hp: 20, maxHp: 22, current: true};
    const foe = {id: 'drone1', type: 'drone', name: 'Дрон', side: 'enemy', hp: 16, maxHp: 16};
    const state = {
      round: 1, apLeft: 4.3, apMax: 6, canAct: true, queue: [hero, foe],
      slots: [
        {kind: 'attack', id: 'attack', label: 'combat.attack', ap: 2, selected: true},
        {kind: 'ability', id: 'marksman_aim', label: COMBAT.abilities.marksman_aim.name, ap: 3},
        {kind: 'ability', id: 'medic_heal', label: COMBAT.abilities.medic_heal.name, ap: 2, cooldown: 1}
      ]
    };
    screen.show(state);
    assert.ok(root.classList.contains('is-tactical'));
    const bar = root.querySelector('.b2d-bar');
    const queue = root.querySelector('.b2d-queue');
    const slots = root.querySelector('.b2d-slots');
    const pips = root.querySelector('.b2d-pips');
    assert.equal(slots.style['--columns'], '3');
    assert.equal(slots.querySelector('.is-selected')['aria-pressed'], 'true');
    assert.ok(slots.querySelector('.is-off')['aria-description']);
    assert.match(queue.innerHTML, /data-id="noa" aria-current="true"/);
    assert.match(pips.innerHTML, /--keep:30%;--fill:100%/);
    assert.match(pips.innerHTML, /--keep:0%;--fill:30%/);
    assert.match(pips.innerHTML, /4\.3 ОД/);
    const selected = pips.innerHTML;
    const hover = i => slots.handlers.mouseover({target: {closest: () => slots.children[i].querySelector('.b2d-slot__btn')}});
    hover(1);
    assert.notEqual(pips.innerHTML, selected);
    hover(2);
    assert.match(pips.innerHTML, /--keep:30%;--fill:30%/);
    slots.handlers.mouseleave();
    assert.equal(pips.innerHTML, selected);
    assert.equal(state.apLeft, 4.3);
    screen.setUnitHp([{...hero, x: 140, y: 220}]);
    assert.ok(root.querySelector('.b2d-hpu').className.includes('is-current'));
    bar.offsetHeight = 108;
    const cell=root.querySelector('.b2d-celltip');
    const field=t('combat.field_fire'),cover=t('combat.cover_focus_half');
    const electric=t('combat.field_electric'),steam=t('combat.field_steam');
    screen.setCellTip({x:1260,y:565,apLeft:4.3,cost:1.5,label:[cover,field,electric,steam].join(' · ')});
    assert.ok([field,cover,electric,steam].every(label=>cell.innerHTML.includes(label)));
    assert.match(cell.innerHTML,/Переход · 1\.5 ОД/);
    assert.match(cell.innerHTML,/Останется 2\.8/);
    assert.match(pips.innerHTML,/--keep:80%;--fill:100%/);
    assert.match(pips.innerHTML,/4\.3 ОД/);
    assert.ok(parseInt(cell.style.top)+26 < 565 && parseInt(cell.style.left)+120 < 1260);
    screen.setCellTip({x:400,y:250,cost:4.301,apLeft:4.3,blocked:true});
    assert.match(cell.innerHTML,/Не хватает &lt;0\.1 ОД/);
    assert.doesNotMatch(cell.innerHTML,/Останется/);
    assert.ok(cell.classList.contains('is-blocked'));
    screen.setCellTip({x:400,y:250,reason:t('combat.err_bastion'),blocked:true});
    assert.ok(cell.innerHTML.includes(t('combat.err_bastion')));
    screen.setCellTip(null);
    assert.ok(cell.hidden);
    assert.equal(pips.innerHTML,selected);
    // Refresh after a turn/expiry removes the whole old field tooltip.
    screen.setCellTip({x:400,y:250,apLeft:4.3,cost:1,label:electric+' · '+steam});
    assert.ok(!cell.hidden);
    screen.setView(state);assert.ok(cell.hidden);
    const forecast = root.querySelector('.b2d-forecast');
    const data = {...battle.forecast('noa','drone1'), ...foe, x: 1260, y: 565};
    screen.setForecast({...data,canAttack:true,apCost:1,apLeft:4.3});
    assert.match(forecast.innerHTML,/Действие · 1\.0 ОД/);
    assert.match(forecast.innerHTML,/Останется 3\.3/);
    assert.notEqual(pips.innerHTML,selected);
    screen.setForecast({...data,canAttack:false,apCost:1,apLeft:4.3});
    assert.doesNotMatch(forecast.innerHTML,/Останется/);
    screen.setForecast({...data,canAttack:true,apCost:2,apLeft:1.5});
    assert.match(forecast.innerHTML,/Не хватает 0\.5 ОД/);
    assert.doesNotMatch(forecast.innerHTML,/Останется/);
    screen.setForecast({...data,canAttack:true,apCost:1,apLeft:4.3,needsSelection:true});
    assert.ok(forecast.innerHTML.includes(t('combat.need_action')));
    assert.match(forecast.innerHTML,/b2d-fc__hp/);
    assert.doesNotMatch(forecast.innerHTML,/b2d-price|b2d-fc__hit|b2d-fc__damage|b2d-fc__scale|b2d-fc__reason/);
    assert.equal(pips.innerHTML,selected);
    screen.setForecast({...data,needsSelection:false,canAttack:true});
    assert.match(forecast.innerHTML,/b2d-fc__hit/);
    screen.setForecast({...data,needsSelection:false,ok:false,error:'no-weapon'});
    assert.ok(forecast.hidden);assert.equal(forecast.innerHTML,'');
    screen.setForecast({...data,needsSelection:true,ok:false,error:'no-weapon',cover:'half'});
    assert.ok(!forecast.hidden);assert.ok(forecast.innerHTML.includes(t('combat.need_action')));
    assert.doesNotMatch(forecast.innerHTML,/b2d-price|b2d-fc__hit|b2d-fc__damage|b2d-fc__scale/);
    screen.setForecast(null);
    assert.equal(pips.innerHTML,selected);
    screen.setForecast({...data, canAttack: true});
    assert.match(forecast.innerHTML, /b2d-fc__scale/);
    assert.ok(parseInt(forecast.style.left) + 220 < data.x);
    assert.ok(parseInt(forecast.style.top) + 140 < data.y);
    screen.setForecast({...data, canAttack: false});
    assert.ok(forecast.className.includes('is-blocked'));
    assert.ok(forecast.innerHTML.includes(t('combat.forecast_no_los')));
    screen.setCellTip({x:400,y:250,cost:2.1,apLeft:4.3});
    screen.setView({...state, busy: true, canAct: false, slots: [], queue: [{...hero, current: false}, {...foe, current: true}]});
    assert.ok(cell.hidden);
    assert.ok(bar.classList.contains('is-observing'));
    assert.ok(root.querySelector('.b2d-actor').classList.contains('is-enemy'));
    assert.match(queue.innerHTML, /data-id="drone1" aria-current="true"/);
    screen.setView({...state, idle: true});
    assert.equal(root.classList.contains('is-tactical'), false);
    assert.equal(slots.style['--columns'], undefined);
    assert.doesNotMatch(pips.innerHTML, /--keep/);
    screen.close();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('ASTRA-03.1: смена A/B сохраняет действие, прогноз и ожидание в текущем бою', () => {
  const saved = new Map(['document', 'location', 'ResizeObserver'].map(key => [key, globalThis[key]]));
  const body = new Element('body');
  globalThis.document = {body, createElement: tag => new Element(tag), querySelectorAll: () => []};
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const {battle} = makeBattle();
    const state = {
      round: 1, apLeft: 4, apMax: 5, canAct: true, canDelay: true,
      queue: [{id: 'noa', side: 'party', name: 'Ноа', current: true, hp: 20, maxHp: 22}],
      slots: [{kind: 'attack', weapon: 'cfsting', ap: 2, selected: true}]
    };
    for (const initial of ['', 'unknown', 'a', 'b']) {
      globalThis.location = {search: initial ? '?astra03=' + initial : ''};
      const events = [];
      const screen = mountCombat(body, {onSlot: i => events.push(i), onDelayTurn: () => events.push('delay')});
      const {root} = screen;
      screen.show(state);
      const toggle = root.querySelector('.b2d-layout');
      if (!['a', 'b'].includes(initial)) {
        assert.equal(toggle, null);
        assert.equal(root.dataset.astra03, undefined);
        screen.close();
        continue;
      }
      assert.equal(root.dataset.astra03, initial);
      assert.equal(toggle.textContent, initial.toUpperCase());
      const selected = root.querySelector('.is-selected');
      const delay = root.querySelector('.b2d-delay');
      assert.equal(delay.disabled, false);
      screen.setForecast({...battle.forecast('noa', 'drone1'), hp: 16, maxHp: 16});
      const forecast = root.querySelector('.b2d-forecast');
      assert.equal(forecast.hidden, false);
      const before = forecast.innerHTML;
      assert.match(before, /b2d-fc__hit/);
      assert.match(before, /b2d-fc__damage/);
      toggle.handlers.click();
      assert.equal(root.dataset.astra03, initial === 'a' ? 'b' : 'a');
      assert.equal(toggle.textContent, root.dataset.astra03.toUpperCase());
      assert.equal(root.querySelector('.is-selected'), selected);
      assert.equal(forecast.innerHTML, before);
      assert.deepEqual(events, []);
      selected.handlers.click();
      delay.handlers.click();
      assert.deepEqual(events, [0, 'delay']);
      // QA: the real mounted button follows denial from battle.canDelay,
      // including the last actor in the queue; a busy phase also disables it.
      screen.setView({...state, canDelay:false});
      assert.equal(delay.disabled,true);
      screen.setView({...state, canDelay:true, busy:true});
      assert.equal(delay.disabled,true);
      screen.setView({...state, canDelay:true, busy:false});
      assert.equal(delay.disabled,false);
      screen.setView({idle: true});
      assert.equal(root.dataset.astra03, undefined);
      assert.equal(forecast.hidden, true);
      screen.show(state);
      assert.equal(root.dataset.astra03, initial === 'a' ? 'b' : 'a');
      screen.close();
      assert.equal(root.dataset.astra03, undefined);
    }
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});


test('enemy playback speed is a single accessible queue control, not a skillbar action', () => {
  const saved = new Map(['document', 'location', 'ResizeObserver'].map(key => [key, globalThis[key]]));
  const body = new Element('body');
  globalThis.document = {body, createElement: tag => new Element(tag), querySelectorAll: () => []};
  globalThis.location = {search: ''};
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const events = [];
    const api = {params:{fastEnemyMode:1}, setParam(k,v){ events.push([k,v]); api.params[k]=v; return v; }};
    const state = {battle:{}, round:1, apLeft:4, apMax:5, canAct:true, slots:[], enemyRate:1};
    const screen = mountCombat(body, {api:()=>api});
    screen.show(state);
    const top = screen.root.querySelector('.b2d-top');
    const bar = screen.root.querySelector('.b2d-bar');
    const speed = top.querySelector('.b2d-speed');
    assert.ok(speed);
    assert.equal(bar.querySelector('.b2d-speed'), null);
    assert.equal(speed.textContent, '×1');
    assert.equal(speed.disabled, false);
    assert.equal(speed['aria-pressed'], 'false');
    assert.ok(speed['aria-label']);
    assert.ok(speed.title);
    speed.handlers.click(); // 1 -> 2
    assert.deepEqual(events.at(-1), ['fastEnemyMode', 2]);
    assert.equal(speed.textContent,'×2');
    assert.equal(speed['aria-pressed'],'false');
    screen.setView({...state, enemyRate:2});
    speed.handlers.click(); // 2 -> 3
    assert.deepEqual(events.at(-1), ['fastEnemyMode', 3]);
    screen.setView({...state, enemyRate:3});
    speed.handlers.click(); // 3 -> 0 (skip)
    assert.deepEqual(events.at(-1), ['fastEnemyMode', 0]);
    screen.setView({...state, enemyRate:0});
    assert.equal(speed.textContent, RU['combat.enemy_rate_skip'] || 'Пропуск');
    assert.equal(speed['aria-pressed'],'true');
    speed.handlers.click(); // 0 -> 1
    assert.deepEqual(events.at(-1), ['fastEnemyMode', 1]);
    screen.setView({...state, enemyRate:2});  // external Settings preference update
    assert.equal(speed.textContent,'×2');
    screen.setView({idle:true, enemyRate:2});
    assert.equal(speed.disabled,true);
    screen.close();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

test('COM-CORE: setLog обновляет DOM при изменении первой записи при той же длине и последней строке', () => {
  const saved = new Map(['document', 'location', 'window', 'ResizeObserver'].map(k => [k, globalThis[k]]));
  const body = new Element('body');
  globalThis.document = { body, createElement: tag => new Element(tag), querySelectorAll: () => [] };
  globalThis.location = { search: '' };
  globalThis.window = { innerWidth: 1280, innerHeight: 720 };
  globalThis.ResizeObserver = class { observe() {} };
  try {
    const screen = mountCombat(body);
    screen.show({ round: 1, apLeft: 4, apMax: 6, canAct: true, queue: [], slots: [] });
    const units = { noa: { name: 'Ноа' }, drone1: { name: 'Дрон' } };
    const last = { round: 1, text: 'drone1: end turn' };

    screen.setLog([{ round: 1, text: 'noa: end turn' }, last], units);
    const log = screen.root.querySelector('.b2d-log__list');
    const before = log.innerHTML;
    const endTurnNoa = t('combat.log_end_turn', { name: 'Ноа' });
    const moveNoa = t('combat.log_move', { name: 'Ноа', m: '2', ap: 4 });
    const endTurnDrone = t('combat.log_end_turn', { name: 'Дрон' });
    assert.ok(before.includes(endTurnNoa), 'первая запись должна быть в DOM до обновления');
    assert.ok(before.includes(endTurnDrone), 'последняя запись должна быть в DOM до обновления');

    // Первая запись изменилась, длина и последняя строка те же.
    screen.setLog([{ round: 1, text: 'noa: move 2 m, ap 4' }, last], units);
    const after = log.innerHTML;
    assert.notEqual(after, before, 'DOM должен обновиться при изменении первой записи');
    assert.ok(after.includes(moveNoa), 'новая первая запись должна отрисоваться');
    assert.ok(!after.includes(endTurnNoa), 'старая первая запись не должна оставаться');
    assert.ok(after.includes(endTurnDrone), 'неизменная последняя запись должна остаться');
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});


import { arrivalHudPending, ensureArrivalDeployHud } from '../src/engine/arrival-hud.js';
test('Committed arrival alarm switches the real shared HUD once, stays locked across staging, no peace overwrite', () => {
  const saved=new Map(['document','location','ResizeObserver'].map(k=>[k,globalThis[k]]));
  const body=new Element('body');
  globalThis.document={body,createElement:tag=>new Element(tag),querySelectorAll:()=>[]};
  globalThis.location={search:''};globalThis.ResizeObserver=class{observe(){}};
  try {
    const calls=[];
    const screen=mountCombat(body,{api:()=>({}),onEndTurn:()=>calls.push('end'),
      onDelayTurn:()=>calls.push('delay'),onFlee:()=>calls.push('flee'),onSlot:i=>calls.push(i)});
    const peace={idle:true,canAct:true,slots:[{kind:'attack',id:'attack',ap:2}],queue:[],apLeft:4,apMax:4};
    screen.show(peace);
    assert.equal(screen.isBattle(),false);
    const root=screen.root;
    const part=name=>root.querySelector('.b2d-'+name);
    const frame=['top','round','queue','speed','log','bar','actor','slots','side','pips','end','delay','flee']
      .map(name=>[name,part(name)]);
    const sameFrame=()=>{
      for(const [name,node] of frame){
        assert.ok(node,name);
        assert.equal(part(name),node,name+' remains mounted');
      }
      assert.equal(part('bar').classList.contains('is-observing'),false);
      assert.ok(root.classList.contains('is-arrival'));
      assert.ok(screen.isBattle() && body.classList.contains('combat-on') && !root.hidden);
    };
    assert.ok(part('slot__btn'));
    // Accepted HUD-PEACE-AP-01: peace mode does not expose an AP meter.
    assert.equal(part('pips').hidden,true);
    assert.equal(part('pips').innerHTML,'');
    assert.equal(part('pips').getAttribute('aria-valuenow'),undefined);
    const flags={f_arrival_security_alert:true,f_arrival_security_resolved:false};
    const pending=()=>arrivalHudPending('loc_main',flags,null);
    const rate={enemyRate:2,toggleEnemyRate:()=>{calls.push('rate');return 3;}};
    const stage={...rate,arrivalDeploying:true,busy:true,canAct:false,canDelay:false,canFlee:false,
      slots:[],queue:[],round:0,apLeft:0,apMax:0,hint:t('combat.arrival_deploying')};
    assert.equal(pending(),true);
    assert.equal(ensureArrivalDeployHud(screen,stage),true);
    assert.equal(screen.isBattle(),true);
    assert.ok(body.classList.contains('combat-on'));
    assert.ok(!body.classList.contains('combat-idle'));
    sameFrame();
    assert.ok(root.classList.contains('is-deploying'));
    assert.match(part('round').innerHTML,/Тревога/);
    assert.doesNotMatch(part('round').innerHTML,/Раунд|ХОД ВРАГА/);
    assert.equal(part('deploy-phase').textContent,'Развёртывание');
    assert.equal(part('queue').innerHTML,'');
    assert.equal(part('queue').children.length,1);
    assert.equal(part('queue').dataset.active,undefined);
    assert.match(part('actor').innerHTML,/Прибытие/);
    assert.doesNotMatch(part('actor').innerHTML,/b2d-q__hp/);
    const notice=part('command-notice');
    assert.equal(notice.getAttribute('role'),'status');
    assert.equal(notice.textContent,t('combat.arrival_deploying'));
    assert.ok(notice.textContent.includes('Ходы'));
    assert.equal(part('slots').children.length,1);
    assert.equal(part('slot'),null);
    assert.equal(part('hint').hidden,true);
    assert.equal(part('ap-lock').hidden,false);
    assert.equal(part('ap-lock').getAttribute('aria-describedby'),notice.id);
    assert.equal(part('pips').hidden,true);
    assert.equal(part('pips').innerHTML,'');
    assert.equal(part('pips').getAttribute('role'),undefined);
    assert.equal(part('pips').getAttribute('aria-valuenow'),undefined);
    assert.equal(part('speed').textContent,'×2');
    for(const name of ['speed','delay','flee','end']){
      assert.equal(part(name).disabled,true);
      part(name).handlers.click();
    }
    assert.deepEqual(calls,[]);
    for(let i=0;i<30;i++){
      assert.equal(ensureArrivalDeployHud(screen,stage),false,'no repeated render while staging');
      assert.equal(part('command-notice'),notice);
    }
    // Actual battle takes ownership, even while the alert flag is still true.
    assert.equal(arrivalHudPending('loc_main',flags,{}),false);
    screen.show({}); // apiOpen before refreshBattle
    sameFrame();
    assert.equal(part('command-notice'),notice);
    assert.ok(root.classList.contains('is-deploying') && part('pips').hidden);
    const foe={id:'guard',name:'Охрана',side:'enemy',current:true,hp:15,maxHp:18};
    const hero={id:'noa',name:'Ноа',side:'party',current:true,hp:20,maxHp:22};
    screen.setView({...rate,round:1,busy:true,canAct:false,slots:[],queue:[foe],currentName:foe.name,
      apLeft:3,apMax:5,hint:t('combat.wait')});
    sameFrame();
    assert.ok(!root.classList.contains('is-deploying'));
    assert.equal(part('deploy-phase'),null);
    assert.equal(part('command-notice').textContent,t('combat.wait'));
    assert.match(part('queue').innerHTML,/data-id="guard"/);
    assert.equal(part('pips').getAttribute('aria-valuenow'),'3');
    assert.equal(part('speed').disabled,false);
    assert.equal(part('end').disabled,true);
    part('speed').handlers.click();
    assert.equal(part('speed').textContent,'×3');
    const turn={...peace,...rate,idle:false,round:1,currentName:hero.name,queue:[hero],canDelay:true,canFlee:false};
    screen.setView(turn);
    sameFrame();
    assert.equal(part('command-notice'),null);
    assert.equal(part('hint').hidden,true); // Persistent generic key instructions removed by owner.
    assert.equal(part('hint').textContent,'');
    assert.equal(part('ap-lock').hidden,true);
    assert.equal(part('pips').hidden,false);
    assert.equal(part('pips').getAttribute('role'),'meter');
    assert.match(part('pips').innerHTML,/4\.0 ОД/);
    assert.match(part('actor').innerHTML,/Ноа/);
    assert.equal(part('slots').children.length,turn.slots.length);
    assert.equal(part('delay').disabled,false);
    assert.equal(part('end').disabled,false);
    assert.equal(part('flee').disabled,true);
    part('slot__btn').handlers.click();
    part('delay').handlers.click();
    part('end').handlers.click();
    assert.deepEqual(calls,['rate',0,'delay','end']);
    screen.close();
    assert.ok(!root.classList.contains('is-arrival'));
    // Cold alarm, followed directly by a player turn.
    assert.equal(ensureArrivalDeployHud(screen,stage),true);
    sameFrame();
    assert.ok(part('pips').hidden && part('end').disabled);
    screen.setView(turn);
    sameFrame();
    assert.ok(!part('end').disabled && !part('pips').hidden);
    screen.setView(peace);
    assert.equal(screen.isBattle(),false);
    assert.ok(!root.classList.contains('is-arrival') && body.classList.contains('combat-idle'));
    flags.f_arrival_security_resolved=true;assert.equal(pending(),false);
    assert.equal(arrivalHudPending('loc_main',{f_arrival_security_alert:false},null),false);
    assert.equal(arrivalHudPending('loc_elsewhere',{f_arrival_security_alert:true},null),false);
  } finally{
    for(const [k,v] of saved){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}
  }
});


test('All visible enemy override names in both real demo arenas resolve to localized labels',()=>{
 const world=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8'));
 for(const room of world.rooms.filter(r=>['loc_arena_ares','loc_arena_builds'].includes(r.id))){
  for(const enemy of room.enemies){const key=enemy.overrides?.name;assert.ok(key&&RU[key],key);assert.equal(labelOf(key),RU[key]);assert.ok(!labelOf(key).startsWith('t.'),key);}
 }
});

test('civilian barks stay neutral, robotic voices never fall back to human and old rounds disappear',()=>{
 const units={civil:{id:'civil',kind:'civilian',side:'neutral',type:'warehouse_worker'},tur:{id:'tur',type:'turret',side:'enemy'},d:{id:'d',type:'ares_droid_low',side:'enemy'},beast:{id:'beast',type:'beast'}};
 const rows=translateLog([{round:1,text:'bark: civil hurt'},{round:1,text:'bark: tur hurt'},{round:1,text:'bark: d low'},{round:1,text:'bark: civil kill'},{round:1,text:'bark: beast hurt'}],units);
 assert.equal(rows.length,3);assert.equal(rows[0].side,'neutral');assert.equal(rows[0].unitId,'civil');
 assert.ok([1,2,3].map(n=>RU['combat.bark.civilian.hurt.'+n]).includes(rows[0].text));
 assert.ok([1,2,3].map(n=>RU['combat.bark.drone.hurt.'+n]).includes(rows[1].text));
 assert.ok([1,2,3].map(n=>RU['combat.bark.drone.low.'+n]).includes(rows[2].text));
 assert.equal(barkText(units,'tur','unknown_event',1),'');
 assert.equal(barkText(units,'civil','kill',1),'');
 assert.deepEqual(barkFeedRows([...rows,{round:2,text:'ordinary log'}]),[]);
 const grouped=groupRows([{round:1,kind:'bark',text:'same',unitId:'a'},{round:1,kind:'bark',text:'same',unitId:'b'}]);
 assert.equal(grouped.length,2);
});


// COM-BARK-POST-FIGHT-01: same mounted HUD is reused in exploration.
function withBarkHud(fn) {
  const saved=new Map(['document','location','window','ResizeObserver'].map(k=>[k,globalThis[k]]));
  const body=new Element('body');globalThis.document={body,createElement:tag=>new Element(tag),querySelectorAll:()=>[]};
  globalThis.location={search:''};globalThis.window={innerWidth:1280,innerHeight:720};globalThis.ResizeObserver=class{observe(){}};
  try {
    const screen=mountCombat(body), feed=screen.root.querySelector('.b2d-barks'), log=screen.root.querySelector('.b2d-log__list');
    const battleState={round:1,apLeft:4,apMax:6,canAct:true,queue:[],slots:[]};
    const peaceState={idle:true,queue:[],slots:[]};
    const units={guard1:{id:'guard1',type:'guard'},noa:{id:'noa',side:'party'}};
    const rows=[{round:1,text:'bark: guard1 hurt'},{round:1,text:'bark: noa low'}];
    screen.show(battleState);screen.setLog(rows,units);
    assert.match(feed.innerHTML,/b2d-bark__t/,'actual mounted combat bark shown before outcome');
    fn({screen,feed,log,battleState,peaceState,units,rows});
  } finally {for(const [k,v] of saved){if(v===undefined)delete globalThis[k];else globalThis[k]=v;}}
}
test('COM-BARK: victory immediately clears floating feed, keeps combat journal and rejects late repaint',()=>withBarkHud(({screen,feed,log,units,rows})=>{
  const combatJournal=log.innerHTML;
  screen.showResult('victory',{xp:15,loot:[]});
  assert.equal(feed.innerHTML,'');assert.equal(log.innerHTML,combatJournal,'outcome retains combat journal');
  screen.setLog([...rows,{round:1,text:'bark: noa hurt'}],units);
  assert.equal(feed.innerHTML,'','late result log callback cannot repaint floating bark');
}));
test('COM-BARK: close and peace reopen do not retain rows; stale callback during peace stays invisible',()=>withBarkHud(({screen,feed,log,battleState,peaceState,units,rows})=>{
  screen.close();assert.equal(feed.innerHTML,'');
  screen.setLog(rows,units);assert.equal(feed.innerHTML,'','late callback after close must not repopulate');
  screen.show(peaceState);assert.equal(feed.innerHTML,'');
  screen.setLog(rows,units);assert.equal(feed.innerHTML,'','late callback during exploration must not repopulate');
  screen.show(battleState);assert.equal(feed.innerHTML,'','previous battle cannot leak into new fight');
  screen.setLog(rows,units);assert.match(feed.innerHTML,/b2d-bark__t/,'same authored bark remains usable in a new fight');
}));
test('COM-BARK: direct idle transition and defeat/load restore clear floating feed',()=>withBarkHud(({screen,feed,battleState,peaceState,units,rows})=>{
  screen.setView(peaceState);assert.equal(feed.innerHTML,'','idle mode transition clears bark without close');
  screen.setLog(rows,units);assert.equal(feed.innerHTML,'');
  screen.show(battleState);screen.setLog(rows,units);assert.match(feed.innerHTML,/b2d-bark__t/);
  screen.showResult('defeat',{canLoad:true});assert.equal(feed.innerHTML,'');
  screen.close();screen.show(peaceState);assert.equal(feed.innerHTML,'','restored peaceful HUD has no old battle bark');
}));

test('battleLessonPosition avoids obstacles and falls back safely', () => {
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom });

  const obstacle = rect(350, 200, 430, 232);
  const vw = 1152, vh = 768, w = 365, h = 180;

  const avoided = battleLessonPosition(vw, vh, w, h, [obstacle]);
  assert.ok(avoided && typeof avoided.left === 'number' && typeof avoided.top === 'number');
  const overlap = (r) =>
    Math.max(0, Math.min(r.left + w, obstacle.right) - Math.max(r.left, obstacle.left)) *
    Math.max(0, Math.min(r.top + h, obstacle.bottom) - Math.max(r.top, obstacle.top));
  assert.equal(overlap(avoided), 0, 'chosen position should not overlap obstacle');

  const fallback = battleLessonPosition(vw, vh, w, h, []);
  assert.ok(Math.abs(fallback.left - 16) < 1e-6, 'default left should be 16');
  assert.ok(Math.abs(fallback.top - vh * 0.21) < 1e-6, 'default top should be 21vh');

  const small = battleLessonPosition(320, 480, 300, 180, []);
  assert.ok(small.left >= 0 && small.left + 300 <= 320 + 1e-6);
  assert.ok(small.top >= 0 && small.top + 180 <= 480 + 1e-6);
});

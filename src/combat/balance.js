/* ══════════════════════════════════════════════════════════════════════════
   src/combat/balance.js · метрики балансного стенда

   Чистые функции без DOM, движка и THREE. Стенд гоняет настоящее боевое
   ядро (createBattle + planAction) и складывает результат сюда, поэтому
   числа сценариев считаются одинаково в Node и в HTML-редакторе.

   lcg(seed)              детерминированный ГПСЧ: один seed → один бой
   emptyStats()           пустой аккумулятор
   addBattle(stats, r)    учесть один бой
   mergeStats(into, from) слить два аккумулятора
   summarize(stats)       проценты и средние
   compareSummaries(a,b)  дельта варианта к базе
   ══════════════════════════════════════════════════════════════════════════ */
import { createBattle } from './core.js';
import { planAction, profileOf } from './ai.js';

export function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function emptyStats() {
  return {
    battles: 0,
    rounds: 0,
    turns: 0,
    actions: 0,
    moves: 0,
    attacks: 0,
    abilities: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    heroDowns: 0,
    units: {},
    abilityIds: {}
  };
}

const SUM_KEYS = ['battles', 'rounds', 'turns', 'actions', 'moves', 'attacks', 'abilities', 'heroDowns'];

/* Один бой: исход, счётчики, использованные способности. */
export function addBattle(stats, result) {
  const out = stats || emptyStats();
  const r = result || {};
  for (const key of SUM_KEYS) out[key] += Number(r[key]) || 0;
  out.battles += r.count === undefined ? 1 : Number(r.count) || 0;
  if (r.outcome === 'victory') out.wins += 1;
  else if (r.outcome === 'defeat') out.losses += 1;
  else out.draws += 1;
  for (const [id, n] of Object.entries(r.abilityIds || {})) {
    out.abilityIds[id] = (out.abilityIds[id] || 0) + n;
  }
  for (const [id, u] of Object.entries(r.units || {})) {
    const row = out.units[id] || (out.units[id] = {
      attacks: 0, abilities: 0, damageDealt: 0, damageTaken: 0, kills: 0, downs: 0
    });
    for (const key of Object.keys(row)) row[key] += Number(u[key]) || 0;
  }
  return out;
}

export function mergeStats(into, from) {
  const out = into || emptyStats();
  const src = from || emptyStats();
  for (const key of [...SUM_KEYS, 'wins', 'losses', 'draws']) out[key] += Number(src[key]) || 0;
  for (const [id, n] of Object.entries(src.abilityIds || {})) {
    out.abilityIds[id] = (out.abilityIds[id] || 0) + n;
  }
  for (const [id, u] of Object.entries(src.units || {})) {
    const row = out.units[id] || (out.units[id] = {
      attacks: 0, abilities: 0, damageDealt: 0, damageTaken: 0, kills: 0, downs: 0
    });
    for (const key of Object.keys(row)) row[key] += Number(u[key]) || 0;
  }
  return out;
}

export function summarize(stats) {
  const s = stats || emptyStats();
  const n = s.battles || 1;
  return {
    battles: s.battles,
    winRate: (s.wins / n) * 100,
    lossRate: (s.losses / n) * 100,
    drawRate: (s.draws / n) * 100,
    avgRounds: s.rounds / n,
    avgTurns: s.turns / n,
    avgActions: s.actions / n,
    attacksPerBattle: s.attacks / n,
    abilitiesPerBattle: s.abilities / n,
    heroDownsPerBattle: s.heroDowns / n,
    abilityIds: { ...s.abilityIds }
  };
}

/* Дельта варианта к базе по числовым полям сводки. */
export function compareSummaries(base, variant) {
  const a = summarize(base);
  const b = summarize(variant);
  const out = {};
  for (const key of Object.keys(a)) {
    if (key === 'abilityIds' || key === 'battles') continue;
    out[key] = { base: a[key], variant: b[key], delta: b[key] - a[key] };
  }
  return out;
}

/* ── боевой прогон стенда ─────────────────────────────────────────────────
   Один и тот же код для CLI и HTML-редактора: настоящие createBattle и
   planAction, без браузера и движка. */

/* Два героя разных ролей: числа способностей и снаряжения - из combat.json. */
export const BALANCE_PARTY = [
  {
    id: 'noa', name: 'NOA', kind: 'hero', side: 'party', hp: 40, maxHp: 40,
    weapons: { handL: null, handR: 'pulserifle' }, armor: 'cfvest',
    abilities: ['marksman_aim', 'assault_melee', 'assault_suppress', 'assault_charge'],
    items: { medkit: 2 }, initiative: 10, x: 1.5, z: 2.5
  },
  {
    id: 'med', name: 'MEDIC', kind: 'hero', side: 'party', hp: 34, maxHp: 34,
    weapons: { handL: null, handR: 'cfsting' }, armor: 'cfvest',
    abilities: ['medic_heal', 'marksman_aim'], items: { medkit: 3 },
    initiative: 9, x: 1.5, z: 4.5
  }
];

export const BALANCE_SCENARIOS = [
  { id: 'mixed', title: 'mixed squad', enemies: ['guard', 'guard', 'drone', 'revisor'] },
  { id: 'flank', title: 'flankers and cover', enemies: ['drone', 'saboteur', 'renn'] },
  { id: 'hold', title: 'defense', enemies: ['turret', 'curator', 'guard'] },
  { id: 'boss', title: 'boss', enemies: ['boss', 'drone', 'guard'] }
];

function cellCentre(battle, cell) {
  const g = battle.grid;
  return { x: g.x0 + (cell.i + 0.5) * g.cell, z: g.z0 + (cell.j + 0.5) * g.cell };
}

function targetClassOf(unit, combatData) {
  if (unit.targetClass) return unit.targetClass;
  if (unit.kind === 'enemy') {
    const def = combatData.enemies && combatData.enemies[unit.type];
    return (def && def.targetClass) || 'organic';
  }
  return 'organic';
}

/* Габариты и расстановка реальной комнаты для стенда. Объекты комнаты уже в
   метрах: position — центр, w/d — размеры; поворот на 90° меняет стороны
   местами. Толщина по умолчанию 0.4 м: в мире она из материала, здесь нужна
   только для сетки. Укрытие ниже fullCoverH считается полуукрытием. */
export function battleSetupOfRoom(room, options = {}) {
  if (!room || typeof room !== 'object') return null;
  const rect = room.rect && typeof room.rect === 'object' ? { ...room.rect } : null;
  if (!rect) return null;
  const fullCoverH = Number.isFinite(options.fullCoverH) ? options.fullCoverH : 1.5;
  const defDepth = Number.isFinite(options.defaultDepth) ? options.defaultDepth : 0.4;
  const walls = [];
  const covers = [];
  for (const obj of Array.isArray(room.objects) ? room.objects : []) {
    if (!obj || !obj.position
      || !Number.isFinite(obj.position.x) || !Number.isFinite(obj.position.z)) continue;
    const rotation = Number.isFinite(obj.rotation) ? obj.rotation : 0;
    const swap = Math.abs(Math.sin(rotation)) > 0.5;
    const rawW = Number.isFinite(obj.w) ? obj.w : defDepth;
    const rawD = Number.isFinite(obj.d) ? obj.d : defDepth;
    const item = {
      x: obj.position.x,
      z: obj.position.z,
      w: swap ? rawD : rawW,
      d: swap ? rawW : rawD
    };
    if (obj.type === 'wall') walls.push(item);
    else if (obj.type === 'cover' || obj.type === 'obstacle' || obj.type === 'barrier') {
      const h = Number.isFinite(obj.h) ? obj.h : fullCoverH;
      let cover = 'full';
      if (obj.cover === 'half' || obj.cover === 'full') cover = obj.cover;
      else if (h < fullCoverH) cover = 'half';
      covers.push({ ...item, cover });
    }
  }
  const enemies = (Array.isArray(room.enemies) ? room.enemies : []).map((e, i) => ({
    id: e.id || 'e' + i,
    enemy: e.enemy,
    x: Number.isFinite(e.x) ? e.x : 0,
    z: Number.isFinite(e.z) ? e.z : 0
  }));
  return { rect, walls, covers, enemies, spawn: room.spawn || null };
}

/* Один бой от расстановки до победы/поражения или лимита раундов. */
export function runBattle(combatData, scenario, seed = 2287, profileId = 'normal') {
  const combat = combatData || {};
  const rules = combat.rules || {};
  const sc = scenario || BALANCE_SCENARIOS[0];
  const profile = profileOf(combat, profileId);
  const party = Array.isArray(sc.party) && sc.party.length ? sc.party : BALANCE_PARTY;
  const room = sc.room && typeof sc.room === 'object' ? sc.room : null;
  const setup = room ? battleSetupOfRoom(room, { fullCoverH: sc.fullCoverH }) : null;
  const rect = sc.rect || (setup && setup.rect) || { x: 0, z: 0, w: 20, d: 14 };
  const walls = Array.isArray(sc.walls) ? sc.walls
    : (setup && setup.walls) || [{ x: 8.5, z: 0.5, w: 1, d: 5 }];
  const covers = Array.isArray(sc.covers) ? sc.covers
    : (setup && setup.covers) || [
      { x: 5.5, z: 5.5, w: 2, d: 1, cover: 'half' },
      { x: 6.5, z: 9.5, w: 1, d: 1, cover: 'full' }
    ];
  /* враги из состава встают на реальные точки комнаты, если они есть */
  const anchors = setup && setup.enemies.length ? setup.enemies : null;
  const types = Array.isArray(sc.enemies) && sc.enemies.length
    ? sc.enemies
    : (anchors ? anchors.map(e => e.enemy) : ['guard']);
  const enemies = types.map((type, i) => {
    const a = anchors ? anchors[i % anchors.length] : null;
    return {
      id: 'e' + i,
      enemy: type,
      x: a ? a.x : 14 + (i % 2) * 2,
      z: a ? a.z : 2 + i * 2.5
    };
  });
  const spawn = sc.spawn || (setup && setup.spawn) || null;
  const battle = createBattle({
    rect,
    walls,
    covers,
    party: party.map((h, i) => ({
      ...h,
      x: spawn ? spawn.x + (i % 2) * 1.2 : h.x,
      z: spawn ? spawn.z + i * 1.2 : h.z
    })),
    enemies,
    rules,
    combat,
    rng: lcg(seed)
  });
  const targets = new Map();
  const own = {
    rounds: 0, turns: 0, actions: 0, moves: 0, attacks: 0, abilities: 0,
    heroDowns: 0, units: {}, abilityIds: {}
  };
  /* по юнитам: враги одного типа складываются, герои считаются по id */
  const keyOf = (u) => (u && u.kind === 'enemy' ? (u.type || 'enemy') : (u && u.id) || 'unit');
  const rec = (u) => {
    const key = keyOf(u);
    return own.units[key] || (own.units[key] = {
      attacks: 0, abilities: 0, damageDealt: 0, damageTaken: 0, kills: 0, downs: 0
    });
  };
  let guard = 0;
  while (battle.status() === 'ongoing' && battle.round <= 40) {
    const unit = battle.current();
    if (!unit) break;
    if (unit.dead || unit.downed) { battle.nextTurn(); own.turns += 1; continue; }
    let perTurn = 0;
    while (battle.status() === 'ongoing' && perTurn < 12) {
      perTurn += 1;
      guard += 1;
      if (guard > 4000) throw new Error('зациклилось: ' + unit.id);
      const focusIds = [...targets.entries()]
        .filter(([id, targetId]) => id !== unit.id && targetId
          && battle.unit(id) && battle.unit(id).side === unit.side)
        .map(([, targetId]) => targetId);
      const tactic = unit.kind === 'enemy'
        ? ((combat.enemies && combat.enemies[unit.type] || {}).tactic || '') : 'cover';
      const action = planAction(battle, unit.id, {
        tactic,
        profile,
        combatData: combat,
        apPerMeter: rules.apPerMeter,
        focusIds,
        enemyTargets: targets,
        targetClassOf: (u) => targetClassOf(u, combat),
        attackCost: rules.attackAp,
        supportHpPct: 60
      });
      if (!action || action.kind === 'wait') break;
      let ok = false;
      if (action.kind === 'ability') {
        ok = battle.useAbility(unit.id, action.id, action.targetId).ok;
        if (ok) {
          own.abilities += 1;
          rec(unit).abilities += 1;
          own.abilityIds[action.id] = (own.abilityIds[action.id] || 0) + 1;
          targets.set(unit.id, action.targetId);
        }
      } else if (action.kind === 'attack') {
        const shot = battle.attack(unit.id, action.targetId);
        ok = shot.ok;
        if (ok) {
          own.attacks += 1;
          targets.set(unit.id, action.targetId);
          const actor = rec(unit);
          const dealt = Number(shot.damage) || 0;
          actor.attacks += 1;
          actor.damageDealt += dealt;
          const victim = battle.unit(action.targetId);
          if (victim) {
            rec(victim).damageTaken += dealt;
            if (shot.targetHp <= 0) actor.kills += 1;
          }
        }
      } else if (action.kind === 'move' || action.kind === 'retreat') {
        const centre = cellCentre(battle, action.cell);
        ok = battle.moveTo(unit.id, centre.x, centre.z).ok;
        if (ok) own.moves += 1;
      }
      if (ok) own.actions += 1;
      if (!ok || unit.ap <= 0.01) break;
    }
    battle.nextTurn();
    own.turns += 1;
  }
  own.rounds = battle.round;
  own.heroDowns = battle.units.filter(u => u.kind === 'hero' && (u.dead || u.downed)).length;
  for (const u of battle.units) {
    if (u.kind === 'hero' && (u.dead || u.downed)) rec(u).downs += 1;
  }
  const status = battle.status();
  return {
    ...own,
    outcome: status === 'victory' ? 'victory' : status === 'defeat' ? 'defeat' : 'ongoing'
  };
}

/* Серия боёв сценария: seed + номер боя, как в CLI и редакторе. */
export function runScenario(combatData, scenario, options = {}) {
  const battles = Math.max(1, Number(options.battles) || 40);
  const seed = Number(options.seed) || 2287;
  const profileId = options.profileId || 'normal';
  const stats = emptyStats();
  for (let i = 0; i < battles; i += 1) {
    addBattle(stats, runBattle(combatData, scenario, seed + i, profileId));
  }
  return stats;
}

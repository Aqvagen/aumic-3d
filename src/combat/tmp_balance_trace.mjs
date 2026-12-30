/* ══════════════════════════════════════════════════════════════════════════
   src/combat/balance.js · балансный стенд на настоящем боевом ядре

   Чистые функции без DOM, движка и THREE. Стенд гоняет боевое ядро
   (createBattle + planAction) тем же порядком, что движок игры
   (src/engine.js): действие за действием, реакции, подъём, конец хода.
   Числа сценариев считаются одинаково в Node (tools/balance-run.mjs) и
   в HTML-редакторе (tools/balance-editor.html).

   Что воспроизводит стенд:
   - отряд как в игре: участники config.party.members, характеристики героя
     из HEROES (src/data.js), класс из config.combat.classOf, способности
     класса по combat.json → progression.abilitiesAtStart;
   - комнату боя: прямоугольник, стены и двери, твёрдые объекты укрытиями,
     расстановку врагов с поворотом и overrides, точку спавна;
   - все действия ядра: атака рукой, способности (включая рывок с выбором
     клетки), ходьба, отход; опорный огонь (overwatchTrigger) после
     перемещения; подъём павшего союзника аптечкой; липкую цель ИИ.

   lcg(seed)              детерминированный ГПСЧ: один seed → один бой
   emptyStats()           пустой аккумулятор
   addBattle(stats, r)    учесть один бой
   mergeStats(into, from) слить два аккумулятора
   summarize(stats)       проценты и средние
   compareSummaries(a,b)  дельта варианта к базе
   abilitiesOfClass(cls, combatData)  способности класса героя
   partyFromGame(...)     отряд из данных игры
   battleSetupOfRoom(...) препятствия и расстановка комнаты
   runBattle(...)         один бой от расстановки до исхода
   runScenario(...)       серия боёв подряд
   ══════════════════════════════════════════════════════════════════════════ */
import * as coremod from './core.js';
const createBattle = (opts) => { const b = coremod.createBattle(opts);
  (globalThis.__ARES_BATTLES = globalThis.__ARES_BATTLES || []).push(b); return b; };
import { planAction, profileOf } from './ai.js';
import {planProfileActions,roleOf} from './ai-planner.js';
import {prepareBalanceMember,prepareBalanceEnemy,BALANCE_ITEMS,balancePreset} from './balance-builds.js';
import {npcGearDefinition} from '../data.js';
import {abilityDefOf,battleActionCost,battleWeaponsOf} from './scene.js';
import {effectOf,effectValue} from '../core/equipment-effects.js';
import {droneHas} from '../core/drone-system.js';

export function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/* Счётчики боя: суммы по всем боям серии. units и abilityIds копятся
   отдельно: units по юнитам (враги одного типа складываются), abilityIds
   по id способности. */
export function emptyStats() {
  return {
    battles: 0, rounds: 0, turns: 0, actions: 0, moves: 0, attacks: 0, abilities: 0,
    wins: 0, losses: 0, draws: 0, heroDowns: 0,
    hits: 0, misses: 0, crits: 0, damageDealt: 0, damageTaken: 0,
    kills: 0, downs: 0, revives: 0, overwatchShots: 0,
    roundSamples: [], units: {}, abilityIds: {}, statuses:{}, combos:{}, gearProcs:{},enemyRoleActions:{}, itemsSpent:0, itemsSaved:0, itemsRefunded:0, roundLimited:0, apSpent:0, apGained:0, apLeft:0, turnLimited:0, swaps:0, heroSurvivors:0
  };
}

const SUM_KEYS = [
  'battles', 'rounds', 'turns', 'actions', 'moves', 'attacks', 'abilities', 'heroDowns',
  'hits', 'misses', 'crits', 'damageDealt', 'damageTaken', 'kills', 'downs', 'revives',
  'overwatchShots','itemsSpent','itemsSaved','itemsRefunded','roundLimited','apSpent','apGained','apLeft','turnLimited','swaps','heroSurvivors'
];

/* Строка юнита: поля суммируются по боям; неизвестные ключи тоже не теряются. */
function mergeUnitRow(out, id, row) {
  const target = out.units[id] || (out.units[id] = {});
  for (const [key, value] of Object.entries(row || {})) {
    target[key] = (Number(target[key]) || 0) + (Number(value) || 0);
  }
  return target;
}

/* Один бой: исход, счётчики, использованные способности. */
export function addBattle(stats, result) {
  const out = stats || emptyStats();
  const r = result || {};
  for (const key of SUM_KEYS) out[key] = (Number(out[key])||0)+(Number(r[key])||0);
  if (Number.isFinite(r.rounds)) out.roundSamples.push(r.rounds);
  out.battles += r.count === undefined ? 1 : Number(r.count) || 0;
  if (r.outcome === 'victory') out.wins += 1;
  else if (r.outcome === 'defeat') out.losses += 1;
  else out.draws += 1;
  for (const [id, n] of Object.entries(r.abilityIds || {})) {
    out.abilityIds[id] = (out.abilityIds[id] || 0) + n;
  }
  for(const table of ['statuses','combos','gearProcs','enemyRoleActions']){out[table]||={};for(const [id,n] of Object.entries(r[table]||{}))out[table][id]=(out[table][id]||0)+n;}
  for (const [id, u] of Object.entries(r.units || {})) mergeUnitRow(out, id, u);
  return out;
}

export function mergeStats(into, from) {
  const out = into || emptyStats();
  const src = from || emptyStats();
  for (const key of [...SUM_KEYS, 'wins', 'losses', 'draws']) out[key] = (Number(out[key])||0)+(Number(src[key])||0);
  out.roundSamples.push(...(src.roundSamples || []));
  for (const [id, n] of Object.entries(src.abilityIds || {})) {
    out.abilityIds[id] = (out.abilityIds[id] || 0) + n;
  }
  for(const table of ['statuses','combos','gearProcs','enemyRoleActions']){out[table]||={};for(const [id,n] of Object.entries(src[table]||{}))out[table][id]=(out[table][id]||0)+n;}
  for (const [id, u] of Object.entries(src.units || {})) mergeUnitRow(out, id, u);
  return out;
}

export function summarize(stats) {
  const s = stats || emptyStats();
  const n = s.battles || 1;
  const sorted = (s.roundSamples || []).slice().sort((a, b) => a - b);
  const p95 = sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
  /* 95% интервал Уилсона для доли побед */
  const win = s.wins / n;
  const z = 1.96;
  const denom = 1 + (z * z) / n;
  const centre = (win + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((win * (1 - win)) / n + (z * z) / (4 * n * n))) / denom;
  const shots = s.hits + s.misses;
  return {
    battles: s.battles,
    winRate: win * 100,
    winLow: Math.max(0, (centre - half) * 100),
    winHigh: Math.min(100, (centre + half) * 100),
    lossRate: (s.losses / n) * 100,
    drawRate: (s.draws / n) * 100,
    avgRounds: s.rounds / n,
    p95Rounds: p95,
    avgTurns: s.turns / n,
    avgActions: s.actions / n,
    actionsPerTurn: s.turns ? s.actions / s.turns : 0,
    attacksPerBattle: s.attacks / n,
    abilitiesPerBattle: s.abilities / n,
    heroDownsPerBattle: s.heroDowns / n,
    hitRate: shots ? (s.hits / shots) * 100 : 0,
    critsPerBattle: s.crits / n,
    damagePerBattle: s.damageDealt / n,
    damageTakenPerBattle: s.damageTaken / n,
    killsPerBattle: s.kills / n,
    downsPerBattle: s.downs / n,
    revivesPerBattle: s.revives / n,
    overwatchPerBattle: s.overwatchShots / n,
    apSpentPerBattle:s.apSpent/n,apGainedPerBattle:s.apGained/n,apLeftPerBattle:s.apLeft/n,turnLimitedPerBattle:s.turnLimited/n,swapsPerBattle:s.swaps/n,heroSurvivorsPerBattle:s.heroSurvivors/n,itemsSpentPerBattle:s.itemsSpent/n,itemsSavedPerBattle:s.itemsSaved/n,itemsRefundedPerBattle:s.itemsRefunded/n,roundLimitedPerBattle:s.roundLimited/n,
    statuses:{...s.statuses},combos:{...s.combos},gearProcs:{...s.gearProcs},enemyRoleActions:{...s.enemyRoleActions},
    abilityIds: { ...s.abilityIds }
  };
}

/* Дельта варианта к базе по числовым полям сводки. */
export function compareSummaries(base, variant) {
  const a = summarize(base);
  const b = summarize(variant);
  const out = {};
  for (const key of Object.keys(a)) {
    if (typeof a[key] !== 'number' || typeof b[key] !== 'number') continue;
    out[key] = { base: a[key], variant: b[key], delta: b[key] - a[key] };
  }
  return out;
}

/* ── отряд и способности из данных игры ───────────────────────────────────
   Правило способностей класса повторяет src/engine.js: abilitiesOfClass.
   Стенд держит свою копию, потому что engine.js тянет DOM и движок; правило
   одно и то же, тест сверяет состав с combat.json. */
export function abilitiesOfClass(cls, combatData) {
  if (!cls) return [];
  const all = (combatData && combatData.abilities) || {};
  const limitRaw = combatData && combatData.progression && combatData.progression.abilitiesAtStart;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : Number.POSITIVE_INFINITY;
  const classList = Object.keys(all)
    .filter((id) => all[id] && all[id].class === cls && all[id].uiHidden !== true && !all[id].legacyOnly && !all[id].npcOnly)
    .slice(0, limit);
  /* способности без класса доступны всем и не вытесняют классовые */
  const universal = Object.keys(all).filter((id) => all[id] && !all[id].class && !all[id].legacyOnly && !all[id].npcOnly && !all[id].drone);
  return [...classList, ...universal];
}

/* Отряд из данных игры: участники config.party.members, характеристики
   из HEROES (src/data.js), класс из config.combat.classOf, снаряжение и
   аптечки из настроек стенда (gear по id героя, medkits общие на отряд).
   positions: точки спавна подставляются в runBattle, здесь только данные. */
export function partyFromGame(config, heroes, combatData, options = {}) {
  const conf = config || {};
  const heroTable = heroes || {};
  const ids = conf.party && Array.isArray(conf.party.members) && conf.party.members.length
    ? conf.party.members
    : [(conf.player && conf.player.hero) || 'noa'];
  const classOf = (conf.combat && conf.combat.classOf) || {};
  const gear = options.gear && typeof options.gear === 'object' ? options.gear : {};
  const medkits = Number.isFinite(options.medkits) ? options.medkits : 3;
  return ids.map((id, i) => {
    const hero = heroTable[id] || {};
    const attrs = hero.attrs || (conf.player && conf.player.attrs) || {};
    const cls = classOf[id] || null;
    const slot = gear[id] || {};
    return {
      id,
      name: id,
      kind: 'hero',
      side: 'party',
      cls,
      attrs: { ...attrs },
      weapons: { handL: slot.handL || null, handR: slot.handR || 'pulserifle' },
      armor: slot.armor || 'cfvest',
      abilities: abilitiesOfClass(cls, combatData),
      items: { medkit: medkits },
      x: 1.5,
      z: 2.5 + i * 2
    };
  });
}

/* Два героя по умолчанию, когда сценарий не задаёт отряд. */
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
  { id: 'boss', title: 'boss', enemies: ['boss', 'drone', 'guard'] },
  { id: 'ares', title: 'ARES / Surround — 4 NPC', enemies: ['crimson_soldier','crimson_soldier','crimson_soldier','crimson_soldier'] },
  { id: 'builds', title: 'Build specialists', enemies: ['helios_mix','neon_assault','guard','helios_me'] }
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

/* Типы объектов комнаты, которые в собранном мире становятся стеной
   (World.colliders, src/world/index.js): стены, закрытые двери, шлюзы.
   Твёрдые объекты (мебель, ящики, укрытия) идут в covers с силой укрытия. */
const WALL_TYPES = new Set(['wall', 'door', 'airlock', 'gate', 'divider']);
const SOLID_TYPES = new Set(['cover', 'obstacle', 'barrier', 'solid', 'crate', 'furniture']);

/* Габариты и расстановка реальной комнаты для стенда. Объекты комнаты уже в
   метрах: position — центр, w/d — размеры; поворот на 90° меняет стороны
   местами. Толщина по умолчанию 0.4 м: в мире она из материала, здесь нужна
   только для сетки. Укрытие ниже fullCoverH считается полуукрытием.
   Дверь считается закрытой, если в данных нет open: true. */
export function battleSetupOfRoom(room, options = {}) {
  if (!room || typeof room !== 'object') return null;
  const rect = room.rect && typeof room.rect === 'object' ? { ...room.rect } : null;
  if (!rect) return null;
  const fullCoverH = Number.isFinite(options.fullCoverH) ? options.fullCoverH : 1.5;
  const defDepth = Number.isFinite(options.defaultDepth) ? options.defaultDepth : 0.4;
  const walls = [];
  const covers = [];
  const hazards=[],smoke=[],ventGroups=new Map();
  for (const obj of Array.isArray(room.objects) ? room.objects : []) {
    if (!obj || !obj.position
      || !Number.isFinite(obj.position.x) || !Number.isFinite(obj.position.z)) continue;
    const pos={x:obj.position.x,z:obj.position.z};
    if(obj.type==='hazard'){hazards.push({...pos,type:obj.hazard?.type||'fire',damage:Number.isFinite(obj.hazard?.damage)?obj.hazard.damage:2,turns:Number.isFinite(obj.hazard?.turns)?obj.hazard.turns:99});continue;}
    if(obj.type==='smoke'){smoke.push({...pos,turns:Number.isFinite(obj.smoke?.turns)?obj.smoke.turns:99});continue;}
    if(obj.type==='vent'){const key=obj.group||'a',list=ventGroups.get(key)||[];list.push(pos);ventGroups.set(key,list);continue;}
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
    if (WALL_TYPES.has(obj.type)) {
      if (obj.open === true) continue;
      walls.push(item);
    } else if (SOLID_TYPES.has(obj.type)) {
      const h = Number.isFinite(obj.h) ? obj.h : fullCoverH;
      let cover = 'full';
      if (obj.cover === 'half' || obj.cover === 'full') cover = obj.cover;
      else if (h < fullCoverH) cover = 'half';
      covers.push({ ...item, cover });
    }
  }
  const enemies = (Array.isArray(room.enemies) ? room.enemies : [])
    .filter((e) => e && typeof e.enemy === 'string')
    .map((e, i) => {
      const out = {
        id: e.id || 'e' + i,
        enemy: e.enemy,
        x: Number.isFinite(e.x) ? e.x : 0,
        z: Number.isFinite(e.z) ? e.z : 0
      };
      const facing = Number.isFinite(e.rot) ? e.rot : e.rotation;
      if (Number.isFinite(facing)) out.facing = facing;
      const npc=npcGearDefinition(e.npcId||String(e.id||'').replace(/_hostile$/,''));
      const gear={...npc.gear,...(e.gear||{}),...(e.overrides?.gear||{})};
      if(e.overrides&&typeof e.overrides==='object')out.overrides={...e.overrides};
      if(Object.values(gear).some(Boolean)){out.overrides={...out.overrides,gear};if(gear.handR&&BALANCE_ITEMS[gear.handR]?.combat)out.overrides.weapon=BALANCE_ITEMS[gear.handR].combat;}
      if(npc.drone||e.drone)out.overrides={...out.overrides,drone:e.drone||npc.drone};
      return out;
    });
  const vents=[];for(const list of ventGroups.values())for(let i=0;i+1<list.length;i+=2)vents.push({from:list[i],to:list[i+1]});
  return { rect, walls, covers, enemies, spawn: room.spawn || null,hazards,smoke,vents };
}

/* ── боевой прогон стенда ─────────────────────────────────────────────────── */

/* Один бой от расстановки до победы/поражения или лимита раундов.
   Сценарий: { party, enemies, room, fullCoverH, walls, covers, rect, spawn,
   medkits, supportHpPct, maxRounds }.
   Профиль ИИ общий для обеих сторон: героем тоже управляет planAction
   (в игре героем управляет игрок), так стенд воспроизводит бой без человека. */
export function runBattle(combatData, scenario, seed = 2287, profileId = 'normal') {
  const combat = combatData || {};
  const rules = combat.rules || {};
  const sc = scenario || BALANCE_SCENARIOS[0];
  const profile = profileOf(combat, profileId);
  const party = Array.isArray(sc.builds)&&sc.builds.length?sc.builds.map((spec,i)=>prepareBalanceMember(spec,combat,{items:sc.items||{},position:{x:1.5,z:2.5+i*2}})):Array.isArray(sc.party) && sc.party.length ? sc.party : ['kepler-base','monolith-base'].map((id,i)=>prepareBalanceMember({...balancePreset(id),id:i?'test_mate':'noa'},combat,{items:sc.items||{},position:{x:1.5,z:2.5+i*2}}));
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
  /* враги из состава встают на реальные точки комнаты, если они есть;
     лишние (состав шире комнаты) сдвигаются на свободные клетки, чтобы два
     юнита не оказались в одной */
  const anchors = setup && setup.enemies.length ? setup.enemies : null;
  const types = Array.isArray(sc.enemies) && sc.enemies.length
    ? sc.enemies
    : (anchors ? anchors.map((e) => e.enemy) : ['guard']);
  const cellM = Number.isFinite(rules.gridCellM) && rules.gridCellM > 0 ? rules.gridCellM : 1;
  const usedSpots = new Map();
  const spotOf = (x, z) => {
    const key = x.toFixed(2) + ',' + z.toFixed(2);
    const n = usedSpots.get(key) || 0;
    usedSpots.set(key, n + 1);
    return n === 0 ? { x, z } : { x: x + n * cellM, z };
  };
  const freeAnchors=new Set(anchors||[]);
  const enemies = types.map((entry, i) => {
    const type = typeof entry === 'string' ? entry : (entry && entry.type) || 'guard';
    const custom=typeof entry==='object'?prepareBalanceEnemy({...entry,type},combat).overrides:{};
    const a=[...freeAnchors].find(p=>p.enemy===type)||[...freeAnchors][0]||(anchors?anchors[i%anchors.length]:null);if(a)freeAnchors.delete(a);
    const roomOverrides=a?.enemy===type?a.overrides||{}:{};
    const overrides={...roomOverrides,...custom};
    if(roomOverrides.gear||custom.gear)overrides.gear={...(roomOverrides.gear||{}),...(custom.gear||{})};
    const spot = spotOf(a ? a.x : 14 + (i % 2) * 2, a ? a.z : 2 + i * 2.5);
    return {
      id: 'e' + i,
      enemy: type,
      x: spot.x,
      z: spot.z,
      ...(a && Number.isFinite(a.facing) ? { facing: a.facing } : {}),
      ...(Object.keys(overrides).length?{overrides}:{})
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
    hazards:sc.hazards||(room?.hazards?.length?room.hazards:setup?.hazards)||[],smoke:sc.smoke||(room?.smoke?.length?room.smoke:setup?.smoke)||[],vents:sc.vents||(room?.vents?.length?room.vents:setup?.vents)||[],
    rules,
    combat,
    sightRange:Math.max(0,Number(sc.sightRange)||0),
    rng: lcg(seed)
  });
  const own = {
    rounds: 0, turns: 0, actions: 0, moves: 0, attacks: 0, abilities: 0,
    heroDowns: 0, hits: 0, misses: 0, crits: 0, damageDealt: 0, damageTaken: 0,
    kills: 0, downs: 0, revives: 0, overwatchShots: 0, units: {}, abilityIds: {},statuses:{},combos:{},gearProcs:{},enemyRoleActions:{},itemsSpent:0,itemsSaved:0,itemsRefunded:0,roundLimited:0,apSpent:0,apGained:0,apLeft:0,turnLimited:0,swaps:0,heroSurvivors:0,
    startBuilds:party.map(h=>({id:h.id,level:h.level||null,attrs:{...h.attrs},hp:h.hp,maxHp:h.maxHp,weapons:{...h.weapons},armor:h.armor,gear:h.equipment?.gear||{},sets:h.equipment?.activeSets||[],classIds:h.classIds||[],talents:h.talents||[],drone:h.drone||null,abilities:h.abilities||[]}))
  };
  /* по юнитам: враги одного типа складываются, герои считаются по id */
  const keyOf = (u) => (u && u.kind === 'enemy' ? (u.type || 'enemy') : (u && u.id) || 'unit');
  const rec = (u) => {
    const key = keyOf(u);
    return own.units[key] || (own.units[key] = {});
  };
  const plus = (u, field, n = 1) => { const row = rec(u); row[field] = (Number(row[field]) || 0) + n; };

  /* липкие цели: тот же Map, что battleEnemyTarget в движке */
  const targets = new Map();

  /* аптечки общие на отряд, как сумка в игре */
  const bag={...(sc.items||{})};
  if(Number.isFinite(sc.medkits))bag.medkit=Math.max(0,sc.medkits);
  else if(bag.medkit===undefined)bag.medkit=party.reduce((n,h)=>n+(Number(h.items?.medkit)||0),0);
  const syncMedkits=()=>{for(const u of battle.units)if(u.kind==='hero')u.items={...bag};};
  syncMedkits();own.itemsInitial={...bag};
  const spend=(id,res,actor)=>{
    if(!id||!res?.ok||actor.kind!=='hero')return;
    if(res.consumableSpent===false){own.itemsSaved++;plus(actor,'itemsSaved');}
    else {bag[id]=Math.max(0,(Number(bag[id])||0)-1);own.itemsSpent++;plus(actor,'itemsSpent');}
    syncMedkits();
  };
  let logCursor=0;
  const bump=(table,key,n=1)=>{table[key]=(table[key]||0)+n;};
  const readLog=()=>{const lines=battle.logSince(logCursor);logCursor+=lines.length;for(const {text} of lines){
    const combo=/^combo(?:-positive)? (.+)/.exec(text);
    if(combo){bump(own.combos,combo[1]);continue;}
    const status=/: status ([a-z_][a-z_0-9]*)/.exec(text);if(status&&combat.statuses?.[status[1]])bump(own.statuses,status[1]);
  }};
  const tracked={freeBeforeUsed:'first_move_before_attack_free',freeAfterUsed:'after_attack_free_move',movedCooldown:'move_6m_cooldown_reduction',firstMoveReaction:'first_enemy_reaction_aim_penalty',firstSwitchUsed:'first_weapon_switch_ap_cost',firstNegative:'first_negative_status_duration',firstDirectDot:'first_direct_dot_extra_tick',firstComboExtra:'first_negative_status_extra_missing_combo_component',overloadUsed:'first_overload_ap_penalty',drStacks:'stack_dr_after_hits',healDr:'after_heal_dr',stunFloorUsed:'stunned_ap_floor',homeostatUsed:'low_hp_start_turn_heal_percent',emergencyApUsed:'below_half_hp_next_turn_ap',resistRerollUsed:'reroll_status_resist_fumble',critReducedRound:'first_incoming_crit_damage_reduction',healCleanseUsed:'first_ally_heal_cleanse_statuses',hackApUsed:'first_successful_hack_ap'};
  const stateOf=()=>new Map(battle.units.map(u=>[u.id,{hp:u.hp,downed:u.downed,dead:u.dead,ap:u.ap,gearRuntime:{...(u.gearRuntime||{})}}]));
  /* Реакции и промахи видны по разнице состояния: любой урон (в том числе
     от опорного огня и ударов при выходе из боя) учитывается один раз. */
  const applyDelta = (actor,before,spent=0,turnStart=false) => {
    if(actor?.kind==='hero'){own.apSpent+=spent;plus(actor,'apSpent',spent);}
    readLog();
    for (const u of battle.units) {
      const b = before.get(u.id);
      if (!b) continue;
      if(u.kind==='hero'){
        const gained=turnStart?(u.id===battle.current()?.id?Math.max(0,u.ap-u.apMax):0):Math.max(0,u.ap-b.ap+(actor?.id===u.id?spent:0));
        own.apGained+=gained;plus(u,'apGained',gained);
      }
      for(const [id,effect] of Object.entries(tracked)){
        if(!effectOf(u,effect))continue;
        const value=u.gearRuntime?.[id],old=b.gearRuntime?.[id];
        if((typeof value==='boolean'&&value&&!old)||(typeof value==='number'&&value>Number(old||0))){
          bump(own.gearProcs,id);plus(u,'proc:'+id);
        }
      }
      const lost = Math.max(0, (Number(b.hp) || 0) - u.hp);
      if (lost > 0) {
        plus(u, 'damageTaken', lost);
        if (actor && actor.id !== u.id) {
          plus(actor, 'damageDealt', lost);
          /* итоги сводки - за сторону героев: нанесено отрядом, получено отрядом */
          if (actor.side === 'party'&&u.side!==actor.side) own.damageDealt += lost;
          if (u.side === 'party') own.damageTaken += lost;
        } else if (u.side === 'party') {
          own.damageTaken += lost; /* урон без атакующего: статус, среда */
        } else if(!actor)own.damageDealt+=lost;
      }
      if (!b.downed && u.downed) { own.downs += 1; plus(u, 'downs', 1); }
      if (!b.dead && u.dead) {
        if (u.side !== 'party') own.kills += 1;
        if (actor && actor.id !== u.id) plus(actor, 'kills', 1);
      }
    }
  };
  const overwatch = (unit) => {
    if (typeof battle.overwatchTrigger !== 'function') return;
    const events = battle.overwatchTrigger(unit.id) || [];
    own.overwatchShots += events.length;
  };

  const attackCost = Number.isFinite(rules.attackAp) ? rules.attackAp : 2;
  /* тактика героя: planAction умеет те же тактики, что у врагов; в игре
     героем управляет игрок, на стенде - выбранный шаблон поведения */
  const useProfile=!!combat.ai?.roles;
  const heroTactic = typeof sc.heroTactic === 'string' ? sc.heroTactic : 'cover';
  const heroTactics=Object.fromEntries(party.map(h=>[h.id,h.balanceTactic]));
  const enemyTactics=Object.fromEntries(enemies.map(e=>[e.id,e.overrides?.tactic]));
  /* Способности на себя planAction не выбирает (это не атака): прицеливание,
     адреналин, дежурство, голограмма, баррикада. Стенд применяет их, когда
     ход кончается с запасом ОД и делать больше нечего, - как поступил бы
     игрок. Для способностей с выбором клетки ядро даёт список клеток, стенд
     берёт ближайшую к врагу. */
  const recordShot=(unit,res)=>{
    if(typeof res?.hit!=='boolean')return;
    if(res.hit){own.hits++;plus(unit,'hits');}else{own.misses++;plus(unit,'misses');}
    if(res.crit){own.crits++;plus(unit,'crits');}
  };
  const doAbility=(unit,id,targetId,options)=>{
    const def=abilityDefOf(id,unit,combat);if(!def)return false;
    const cost=battleActionCost(unit,{ability:id,targetId},combat),before=stateOf(),x=unit.x,z=unit.z;
    const res=battle.useAbility(unit.id,id,targetId,options);
    if(!res.ok)return false;
    spend(def.effect?.requiresItem,res,unit);
    if(unit.x!==x||unit.z!==z)overwatch(unit);
    applyDelta(unit,before,cost);
    own.abilities++;own.actions++;plus(unit,'abilities');bump(own.abilityIds,id);
    recordShot(unit,res);if(res.jointAttack)recordShot(battle.unit(res.jointActorId)||unit,res.jointAttack);
    return true;
  };
  const trySelfAction = (unit) => {
    const defs = combat.abilities || {};
    for (const aid of unit.abilities || []) {
      const def = defs[aid];
      if (!def || def.target !== 'self') continue;
      if (Number(unit.cooldowns && unit.cooldowns[aid]) > 0) continue;
      if (def.oncePerBattle && (unit.usedOnce || []).includes(aid)) continue;
      if (unit.ap + 1e-9 < (Number(def.ap) || 0)) continue;
      const effect = def.effect || {};
      if (effect.requiresItem && !(Number(unit.items && unit.items[effect.requiresItem]) > 0)) continue;
      if (effect.requiresStill && unit.movedThisTurn) continue;
      let options;
      if (effect.pickCell) {
        const cells = typeof battle.chargeCells === 'function' ? battle.chargeCells(unit.id, aid) : null;
        if (!Array.isArray(cells) || !cells.length) continue;
        const foe = battle.units.find((u) => u.side !== unit.side && !u.dead && !u.downed);
        const dist = (c) => {
          const p = cellCentre(battle, c);
          return foe ? Math.hypot(p.x - foe.x, p.z - foe.z) : 0;
        };
        const cell = cells.reduce((a, c) => (dist(c) < dist(a) ? c : a));
        options = { destination: cellCentre(battle, cell) };
      } else if (Number(effect.move) > 0) {
        continue; /* рывок уже выбирает chooseAbility */
      }
      if(doAbility(unit,aid,unit.id,options))return true;
    }
    return false;
  };
  const trySpecial=(actor,used)=>{
    if(actor.kind!=='hero')return false;
    const friends=battle.units.filter(u=>u.kind==='hero'&&u.side===actor.side&&!u.dead);
    const foes=battle.units.filter(u=>u.side!==actor.side&&!u.dead&&!u.downed&&!u.inVent&&(battle.visibleToParty?.(u)!==false));
    const nearest=(list)=>list.slice().sort((a,b)=>Math.hypot(a.x-actor.x,a.z-actor.z)-Math.hypot(b.x-actor.x,b.z-actor.z))[0];
    const weak=friends.filter(u=>!u.downed&&u.hp<u.maxHp*.72).sort((a,b)=>a.hp/a.maxHp-b.hp/b.maxHp);
    const target=nearest(foes),other=friends.find(u=>u!==actor&&!u.downed);
    const run=(id,to=actor.id,opts)=>{
      if(!(actor.abilities||[]).includes(id)||((used.get(id)||0)>=(droneHas(actor,'parallel')&&id.startsWith('drone_')?2:1)))return false;
      if(doAbility(actor,id,to,opts)){used.set(id,(used.get(id)||0)+1);return true;}return false;
    };
    if(actor.ap<=2&&foes.length&&run('drone_adrenaline'))return true;
    if(!foes.length&&run('drone_scout'))return true;
    const down=friends.find(u=>u.downed);if(down&&run('drone_stabilize',down.id))return true;
    const afflicted=friends.find(u=>!u.downed&&battle.cleansableStatuses?.(u.id)?.length);
    if(afflicted&&run('medic_cleanse',afflicted.id,{statusId:battle.cleansableStatuses(afflicted.id)[0].id}))return true;
    if(weak.length&&(run('medic_heal',weak[0].id)||run('drone_therapy',weak[0].id)))return true;
    if(other&&foes.length&&(run('officer_joint',other.id,{attackTargetId:target.id})||run('officer_order',other.id)))return true;
    if(other&&other.hp<other.maxHp*.75&&run('tank_intercept',other.id))return true;
    if(target){
      for(const id of ['drone_track','drone_diagnosis','drone_overload','drone_thermal','drone_pin','drone_intimidate','medic_toxin','marksman_mark']){
        if(run(id,target.id))return true;
      }
      // Throw only if at least one foe is in radius and no ally is in the same area.
      for(const id of ['grenade_frag','grenade_thermal','grenade_acid','grenade_emp','grenade_flash','grenade_paralytic']){
        const def=abilityDefOf(id,actor,combat);
        if(!def||!(bag[id]>0)||!(actor.abilities||[]).includes(id)||(used.get(id)||0)>0)continue;
        const r=Number(def.effect?.area)||1,cells=battle.chargeCells(actor.id,id)||[];
        const candidate=cells.map(c=>cellCentre(battle,c)).filter(c=>friends.every(u=>def.effect?.enemiesOnly||Math.hypot(u.x-c.x,u.z-c.z)>r+1e-9)).map(c=>({c,n:foes.filter(u=>Math.hypot(u.x-c.x,u.z-c.z)<=r+1e-9).length})).sort((a,b)=>b.n-a.n)[0];
        if(candidate?.n>=2&&run(id,actor.id,{destination:candidate.c}))return true;
      }
      if(actor.weaponMode==='reserve'&&actor.weapons?.handL){
        const reach=battleWeaponsOf(actor,combat)[0]?.def?.range||0;
        const reserve=combat.weapons?.[actor.weapons.handL]?.range||0;
        const gap=Math.hypot(target.x-actor.x,target.z-actor.z);
        if(gap>reach&&gap<=reserve){
          const before=stateOf(),ap=actor.ap,res=battle.swapWeapon(actor.id);
          if(res.ok){own.swaps++;own.actions++;applyDelta(actor,before,Math.max(0,ap-actor.ap));return true;}
        }
      }
    }
    return false;
  };
  const supportHpPct = Number.isFinite(sc.supportHpPct) ? sc.supportHpPct : 60;
  const maxRounds = Number.isFinite(sc.maxRounds) && sc.maxRounds > 0 ? sc.maxRounds : 40;
  let guard = 0;
  while (battle.status() === 'ongoing' && battle.round <= maxRounds) {
    const unit = battle.current();
    if (!unit) break;
    if (unit.dead || unit.downed) { battle.nextTurn(); own.turns += 1; continue; }

    /* аптечка, когда здоровье на исходе: та же способность, что у игрока на
       панели (heal + requiresItem), и общий запас аптечек отряда. Лечится самый
       раненый в касании - сам герой или союзник рядом. */
    if (!useProfile && unit.kind === 'hero' && (bag.medkit||0)>0 && unit.hp > 0) {
      const pct = Number.isFinite(sc.medkitHpPct) ? sc.medkitHpPct : 0.25;
      const hurt = battle.units
        .filter((u) => u.side === unit.side && !u.dead && !u.downed && u.hp > 0 && u.maxHp > 0
          && u.hp <= u.maxHp * pct
          && Math.hypot(u.x - unit.x, u.z - unit.z) <= cellM + 1e-9)
        .sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
      const healId = hurt && (unit.abilities || []).find((aid) => {
        const def = (combat.abilities || {})[aid];
        const effect = def && def.effect ? def.effect : {};
        return effect.heal !== undefined && effect.requiresItem === 'medkit'
          && unit.ap + 1e-9 >= (Number(def.ap) || 0);
      });
      if (healId) {
        doAbility(unit,healId,hurt.id);
      }
    }

    /* прицел: planAction баффы не выбирает. Если враг уже в дальности
       оружия и виден, герой не двигался и ОД хватает на прицел и выстрел,
       он целится, как поступил бы игрок (тумблер heroAim). */
    if (!useProfile && unit.kind === 'hero' && sc.heroAim === true && !unit.movedThisTurn) {
      const aimId = (unit.abilities || []).find((aid) => {
        const def = (combat.abilities || {})[aid];
        const effect = def && def.effect ? def.effect : {};
        return def && def.target === 'enemy' && effect.requiresStill === true
          && Number(effect.acc) > 0 && effect.damage === undefined && effect.status === undefined;
      });
      if (aimId) {
        const reach=battleWeaponsOf(unit,combat).reduce((max,w)=>Math.max(max,w.def.range||0),0);
        const foe = battle.units.find((u) => u.side !== unit.side && !u.dead && !u.downed
          && reach > 0 && Math.hypot(u.x - unit.x, u.z - unit.z) <= reach + 1e-9
          && battle.hasLineOfSight(unit.x, unit.z, u.x, u.z));
        const aimCost = Number((combat.abilities[aimId] || {}).ap) || 0;
        if (foe && unit.ap + 1e-9 >= aimCost + attackCost) {
          doAbility(unit,aimId,foe.id);
        }
      }
    }

    /* подъём павшего союзника, как игрок: если лежащий рядом — сразу,
       если в паре клеток — сначала подойти (аптечка и ОД тратятся ядром) */
    if (!useProfile && unit.kind === 'hero' && (bag.medkit||0)>0) {
      const ally = battle.units.find((u) => u !== unit && u.side === unit.side && u.downed && !u.dead);
      if (ally && Math.hypot(ally.x - unit.x, ally.z - unit.z) > 3 * cellM + 1e-9) {
        /* далеко: не геройская забота этого хода */
      } else if (ally) {
        if (Math.hypot(ally.x - unit.x, ally.z - unit.z) > cellM + 1e-9) {
          const g = battle.grid;
          const home = { i: Math.floor((ally.x - g.x0) / g.cell), j: Math.floor((ally.z - g.z0) / g.cell) };
          let best = null, bestD = Infinity;
          for (const [di, dj] of [[0, -1], [0, 1], [-1, 0], [1, 0], [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
            const i = home.i + di, j = home.j + dj;
            if (i < 0 || j < 0 || i >= g.w || j >= g.h) continue;
            if (g.blocked[j * g.w + i]) continue;
            if (battle.isCellOccupied(i, j, unit.id)) continue;
            const c = cellCentre(battle, { i, j });
            const d = Math.hypot(c.x - unit.x, c.z - unit.z);
            if (d < bestD) { bestD = d; best = { i, j }; }
          }
          if (best) {
            const c = cellCentre(battle, best);
            const before=stateOf();const moved = battle.moveTo(unit.id, c.x, c.z);
            if(moved.ok){own.moves++;own.actions++;plus(unit,'moves');if(moved.cost>0)overwatch(unit);applyDelta(unit,before,moved.cost||0);}
          }
        }
        if (Math.hypot(ally.x - unit.x, ally.z - unit.z) <= cellM + 1e-9
          && unit.ap + 1e-9 >= (rules.reviveAp || 0)) {
          const before = stateOf();
          const cost=effectOf(unit,'medkit_ap_cost')?Math.max(effectOf(unit,'medkit_ap_cost').min||1,(rules.reviveAp||0)+effectValue(unit,'medkit_ap_cost')):rules.reviveAp||0;
          const res = battle.revive(unit.id, ally.id);
          if(res.ok){spend('medkit',res,unit);applyDelta(unit,before,cost);own.revives++;own.actions++;plus(unit,'revives');}

        }
      }
    }

    let perTurn = 0;const used=new Map();
    while (battle.status() === 'ongoing' && perTurn < 24) {
      perTurn += 1;
      guard += 1;
      if (guard > 6000){own.turnLimited++;break;}
      battle.refreshPartyVisibility?.();
      if(!useProfile&&trySpecial(unit,used))continue;
      const focusIds = [...targets.entries()]
        .filter(([id, targetId]) => id !== unit.id && targetId
          && battle.unit(id) && battle.unit(id).side === unit.side)
        .map(([, targetId]) => targetId);
      const tactic = unit.kind === 'enemy'
        ? (enemyTactics[unit.id]??((combat.enemies && combat.enemies[unit.type] || {}).tactic || '')) : (heroTactics[unit.id]||heroTactic);
      if(useProfile){
        const ranked=planProfileActions(battle,unit.id,{role:unit.kind==='hero'?tactic:undefined,tactic,profile,combatData:combat,apPerMeter:rules.apPerMeter,focusIds,enemyTargets:targets,currentTargetId:targets.get(unit.id),used,medkitHpPct:sc.medkitHpPct,heroAim:sc.heroAim});
        let success=false;
        for(const a of ranked){
          const before=stateOf();let res=null;
          if(a.kind==='ability'){
            if(!doAbility(unit,a.id,a.targetId,a.options))continue;
            used.set(a.id,(used.get(a.id)||0)+1);success=true;
          }else if(a.kind==='attack'){
            const cost=battleActionCost(unit,{targetId:a.targetId},combat);res=battle.attack(unit.id,a.targetId);if(!res.ok)continue;
            own.attacks++;own.actions++;plus(unit,'attacks');recordShot(unit,res);applyDelta(unit,before,cost);success=true;
          }else if(a.kind==='move'){
            const p=cellCentre(battle,a.cell);res=battle.moveTo(unit.id,p.x,p.z);if(!res.ok)continue;
            own.moves++;own.actions++;plus(unit,'moves');if(res.cost>0)overwatch(unit);applyDelta(unit,before,res.cost||0);success=true;
          }else if(a.kind==='swap'){
            const ap=unit.ap;res=battle.swapWeapon(unit.id);if(!res.ok)continue;own.swaps++;own.actions++;applyDelta(unit,before,Math.max(0,ap-unit.ap));success=true;
          }else if(a.kind==='revive'){
            res=battle.revive(unit.id,a.targetId);if(!res.ok)continue;spend('medkit',res,unit);own.revives++;own.actions++;plus(unit,'revives');applyDelta(unit,before,rules.reviveAp||0);success=true;
          }
          if(success){if(unit.kind==='enemy'){const role=roleOf(combat,unit,{tactic}).id;bump(own.enemyRoleActions,role+'|'+a.kind+(a.kind==='ability'?'|'+a.id:''));}if(a.targetId&&battle.unit(a.targetId)?.side!==unit.side)targets.set(unit.id,a.targetId);break;}
        }
        if(!success)break;
        continue;
      }
      const action = planAction(battle, unit.id, {
        tactic,
        profile,
        combatData: combat,
        apPerMeter: rules.apPerMeter,
        focusIds,
        currentTargetId: targets.get(unit.id),
        enemyTargets: targets,
        targetClassOf: (u) => targetClassOf(u, combat),
        attackCost:battleActionCost(unit,{targetId:targets.get(unit.id)},combat),
        supportHpPct
      });
      if (!action || action.kind === 'wait') {
        if (unit.kind === 'hero' && trySelfAction(unit)) continue;
        break;
      }
      const before = stateOf();
      let ok = false,spent=0,handled=false;
      if (action.kind === 'ability') {
        /* рывок целится в клетку: ядро даёт список клеток, стенд берёт
           ближайшую к цели (так поступил бы игрок) */
        const cells = typeof battle.chargeCells === 'function'
          ? battle.chargeCells(unit.id, action.id) : null;
        if (Array.isArray(cells) && cells.length) {
          const goal = battle.unit(action.targetId);
          const dist = (c) => {
            const p = cellCentre(battle, c);
            return goal ? Math.hypot(p.x - goal.x, p.z - goal.z) : 0;
          };
          const cell = cells.reduce((a, c) => (dist(c) < dist(a) ? c : a));
          const centre = cellCentre(battle, cell);
          ok=doAbility(unit,action.id,unit.id,{destination:centre});handled=ok;
        } else {
          const target=battle.unit(action.targetId),def=abilityDefOf(action.id,unit,combat);
          if(unit.kind!=='hero'||target?.side===unit.side||battle.visibleToParty?.(target)!==false)ok=doAbility(unit,action.id,action.targetId,def?.effect?.chooseStatus?{statusId:battle.cleansableStatuses?.(action.targetId)?.[0]?.id}:undefined);handled=ok;
        }

      } else if (action.kind === 'attack') {
        spent=battleActionCost(unit,{targetId:action.targetId},combat);
        const shot=unit.kind==='hero'&&battle.visibleToParty?.(battle.unit(action.targetId))===false?{ok:false}:battle.attack(unit.id,action.targetId);
        ok = shot.ok === true;
        if (ok) {
          own.attacks += 1;
          plus(unit, 'attacks', 1);
          recordShot(unit,shot);
        }
      } else if (action.kind === 'move' || action.kind === 'retreat') {
        const centre = cellCentre(battle, action.cell);
        const moved = battle.moveTo(unit.id, centre.x, centre.z);
        ok = moved.ok === true;
        if (ok) {
          spent=moved.cost||0;
          own.moves += 1;
          plus(unit, 'moves', 1);
          if (moved.cost > 0) overwatch(unit);
        }
      }
      if(!handled)applyDelta(unit,before,ok?spent:0);
      if (ok) {
        if(!handled)own.actions++;
        if (action.targetId) targets.set(unit.id, action.targetId);
      }
      if(!ok){
        // An advisory AI action may be invalid under the newer build contract.
        // Fall back to a legal attack, then an unused buff, before ending the turn.
        const foe=battle.unit(action.targetId);
        if(foe&&foe.side!==unit.side&&(unit.kind!=='hero'||battle.visibleToParty?.(foe)!==false)){
          const old=stateOf(),cost=battleActionCost(unit,{targetId:foe.id},combat),shot=battle.attack(unit.id,foe.id);
          if(shot.ok){own.actions++;own.attacks++;plus(unit,'attacks');recordShot(unit,shot);applyDelta(unit,old,cost);continue;}
        }
        if(unit.kind==='hero'&&trySelfAction(unit))continue;
        break;
      }
    }
    if(perTurn>=24)own.turnLimited++;
    if(unit.kind==='hero'){own.apLeft+=Math.max(0,unit.ap);plus(unit,'apLeft',Math.max(0,unit.ap));}
    const turnBefore=stateOf();battle.nextTurn();applyDelta(null,turnBefore,0,true);
    own.turns += 1;
    if(guard>6000)break;
  }
  own.rounds = Math.min(battle.round,maxRounds);own.roundLimited=battle.status()==='ongoing'&&battle.round>maxRounds?1:0;
  own.heroDowns = battle.units.filter((u) => u.kind === 'hero' && (u.dead || u.downed)).length;
  own.heroSurvivors=battle.units.filter(u=>u.kind==='hero'&&!u.dead&&!u.downed).length;
  for(const refund of battle.equipmentRefunds?.()||[]){own.itemsRefunded+=refund.count||1;bag[refund.id]=(bag[refund.id]||0)+(refund.count||1);}
  readLog();own.itemsRemaining={...bag};own.endUnits=battle.units.filter(u=>u.kind==='hero'||u.kind==='enemy').map(u=>({id:u.id,hp:u.hp,maxHp:u.maxHp,dead:u.dead,downed:u.downed,gear:u.gear||{},sets:u.equipmentSets||{}}));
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
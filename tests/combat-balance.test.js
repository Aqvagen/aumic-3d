import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lcg, emptyStats, addBattle, mergeStats, summarize, compareSummaries, battleSetupOfRoom,
  abilitiesOfClass, partyFromGame, runBattle
} from '../src/combat/balance.js';
import COMBAT from '../assets/data/combat.json' with { type: 'json' };
import CONFIG from '../assets/data/config.json' with { type: 'json' };

test('lcg: один seed даёт одну последовательность', () => {
  const a = lcg(2287), b = lcg(2287), c = lcg(2288);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, [c(), c(), c()]);
  assert.ok(seqA.every(v => v >= 0 && v < 1));
});

test('addBattle и summarize: исходы, средние, способности', () => {
  const stats = emptyStats();
  addBattle(stats, {
    outcome: 'victory', rounds: 10, turns: 20, actions: 30,
    moves: 5, attacks: 8, abilities: 4, heroDowns: 0, abilityIds: { aim: 2 },
    units: { noa: { attacks: 8, damageDealt: 20 } }
  });
  addBattle(stats, {
    outcome: 'defeat', rounds: 20, turns: 40, actions: 50,
    moves: 10, attacks: 12, abilities: 6, heroDowns: 2,
    abilityIds: { aim: 1, charge: 3 }, units: { guard: { attacks: 4, damageDealt: 9 } }
  });
  addBattle(stats, { outcome: 'ongoing', rounds: 40 });
  const s = summarize(stats);
  assert.equal(s.battles, 3);
  assert.ok(Math.abs(s.winRate - 100 / 3) < 1e-9);
  assert.ok(Math.abs(s.avgRounds - 70 / 3) < 1e-9);
  assert.equal(s.p95Rounds, 40);
  assert.ok(s.winLow <= s.winRate && s.winRate <= s.winHigh);
  assert.equal(stats.abilityIds.aim, 3);
  assert.equal(stats.abilityIds.charge, 3);
  assert.equal(stats.units.noa.attacks, 8);
  assert.equal(stats.units.guard.damageDealt, 9);
});

test('mergeStats и compareSummaries: сумма и дельта', () => {
  const a = addBattle(emptyStats(), {
    outcome: 'victory', rounds: 10, attacks: 5, units: { noa: { attacks: 1 } }
  });
  const b = addBattle(emptyStats(), {
    outcome: 'defeat', rounds: 20, attacks: 7, units: { guard: { attacks: 2 } }
  });
  const delta = compareSummaries(a, b);
  assert.equal(delta.avgRounds.delta, 10);
  assert.equal(delta.winRate.delta, -100);
  const all = mergeStats(a, b);
  assert.equal(all.battles, 2);
  assert.equal(all.attacks, 12);
  assert.equal(all.units.noa.attacks, 1);
  assert.equal(all.units.guard.attacks, 2);
});

test('battleSetupOfRoom: габариты, поворот, укрытия и точки комнаты', () => {
  const room = {
    rect: { x: 10, z: 5, w: 20, d: 10 },
    spawn: { x: 2, z: 5 },
    objects: [
      { type: 'wall', position: { x: 10, z: 10 }, w: 3, rotation: Math.PI / 2 },
      { type: 'cover', position: { x: 4, z: 4 }, w: 2, d: 1, h: 1.2, rotation: 0 },
      { type: 'cover', position: { x: 6, z: 4 }, w: 2, d: 1, h: 2, rotation: 0 },
      { type: 'light', position: { x: 1, z: 1 }, w: 1 }
    ],
    enemies: [{ id: 'g1', enemy: 'guard', x: 15, z: 5 }]
  };
  const setup = battleSetupOfRoom(room, { fullCoverH: 1.5 });
  assert.deepEqual(setup.rect, room.rect);
  assert.equal(setup.walls.length, 1);
  assert.equal(setup.walls[0].w, 0.4);
  assert.equal(setup.walls[0].d, 3);
  assert.equal(setup.covers.length, 2);
  assert.equal(setup.covers[0].cover, 'half');
  assert.equal(setup.covers[1].cover, 'full');
  assert.deepEqual(setup.enemies, [{ id: 'g1', enemy: 'guard', x: 15, z: 5 }]);
  assert.deepEqual(setup.spawn, { x: 2, z: 5 });
  assert.equal(battleSetupOfRoom(null), null);
});

test('battleSetupOfRoom: закрытая дверь — стена, открытая пропускается, враг с поворотом', () => {
  const room = {
    rect: { x: 0, z: 0, w: 10, d: 10 },
    objects: [
      { type: 'door', position: { x: 1, z: 1 }, w: 2, d: 0.4 },
      { type: 'door', position: { x: 2, z: 1 }, w: 2, d: 0.4, open: true },
      { type: 'solid', position: { x: 3, z: 3 }, w: 1, d: 1, h: 2 }
    ],
    enemies: [
      { id: 'e1', enemy: 'guard', x: 5, z: 5, rot: 1.57, overrides: { weapon: 'pulserifle' } },
      { id: 'e2', enemy: 'drone', x: 6, z: 6 }
    ]
  };
  const setup = battleSetupOfRoom(room, { fullCoverH: 1.5 });
  assert.equal(setup.walls.length, 1);
  assert.equal(setup.walls[0].x, 1);
  assert.equal(setup.covers.length, 1);
  assert.equal(setup.covers[0].cover, 'full');
  assert.equal(setup.enemies[0].facing, 1.57);
  assert.deepEqual(setup.enemies[0].overrides, { weapon: 'pulserifle' });
  assert.ok(!('facing' in setup.enemies[1]));
});

test('abilitiesOfClass: класс по лимиту, скрытые не выдаются, общие в конце', () => {
  const list = abilitiesOfClass('marksman', COMBAT);
  const limit = 3; // Explicit debug simulation, not normal starting loadout.
  const classIds = Object.keys(COMBAT.abilities)
    .filter((id) => COMBAT.abilities[id].class === 'marksman' && COMBAT.abilities[id].uiHidden !== true && !COMBAT.abilities[id].legacyOnly && !COMBAT.abilities[id].npcOnly);
  assert.ok(list.includes('marksman_aim'));
  assert.ok(list.length <= limit + Object.keys(COMBAT.abilities).filter((id) => !COMBAT.abilities[id].class).length);
  assert.deepEqual(list.slice(0, Math.min(limit, classIds.length)), classIds.slice(0, limit));
  assert.ok(list.includes('shove'));
  assert.ok(!abilitiesOfClass('engineer', COMBAT).includes('engineer_scout'));
  assert.deepEqual(abilitiesOfClass(null, COMBAT), []);
});

test('partyFromGame: участники, характеристики, класс и снаряжение из данных', () => {
  const heroes = { noa: { attrs: { body: 2, reflex: 3, tech: 4, perception: 2, charisma: 2, will: 2 } } };
  const party = partyFromGame(CONFIG, heroes, COMBAT, {
    gear: { noa: { handR: 'pulserifle', armor: 'riotvest' } }, medkits: 4
  });
  assert.deepEqual(party.map((h) => h.id), CONFIG.party.members);
  const noa = party[0];
  assert.deepEqual(noa.attrs, { body: 2, reflex: 3, tech: 4, perception: 2, charisma: 2, will: 2 });
  assert.equal(noa.cls, (CONFIG.combat.classOf || {}).noa || null);
  assert.equal(noa.weapons.handR, 'pulserifle');
  assert.equal(noa.armor, 'riotvest');
  assert.equal(noa.items.medkit, 4);
  assert.ok(noa.abilities.length > 0);
  /* второй участник без записи в HEROES получает характеристики из config */
  assert.deepEqual(party[1].attrs, CONFIG.player.attrs);
  assert.equal(party[1].weapons.handR, 'pulserifle');
  assert.equal(party[1].armor, 'cfvest');
});

test('runBattle: настоящий бой детерминирован и заполняет метрики', () => {
  const scenario = {
    rect: { x: 0, z: 0, w: 16, d: 12 },
    party: [{
      id: 'h', kind: 'hero', side: 'party', weapons: { handR: 'cfsting' },
      armor: 'cfvest', abilities: ['shove'], x: 2.5, z: 2.5
    }],
    enemies: ['guard'],
    maxRounds: 12
  };
  const a = runBattle(COMBAT, scenario, 1234);
  const b = runBattle(COMBAT, scenario, 1234);
  assert.deepEqual(a, b);
  for (const key of ['rounds', 'turns', 'attacks', 'hits', 'misses', 'damageDealt',
    'damageTaken', 'kills', 'overwatchShots', 'revives']) {
    assert.ok(Number.isFinite(a[key]), key);
  }
  assert.ok(['victory', 'defeat', 'ongoing'].includes(a.outcome));
  assert.ok(a.rounds >= 1);
  assert.ok(a.units.guard || a.units.h, 'юнит должен попасть в статистику');
  const s = summarize(addBattle(emptyStats(), a));
  assert.ok(s.hitRate >= 0 && s.hitRate <= 100);
});

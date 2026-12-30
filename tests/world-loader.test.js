/* tests/world-loader.test.js · читатель мира: точка прибытия у двери перехода,
   повтор тега двери и отчёт ensureExits.
   Запуск: node --test tests/
   Импортируется боевой src/world/loader.js — в нём только данные, без Three.js
   и DOM. Числа прибытия берутся из assets/data/config.json (movement). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadWorld, ensureRoom, ensureExits, findRoom, invalidateModule, reloadLinks } from '../src/world/loader.js';

const CONFIG = JSON.parse(readFileSync(new URL('../assets/data/config.json', import.meta.url), 'utf8'));
const GAP = CONFIG.movement.doorArrivalGap;
const CENTRE_RADIUS = CONFIG.movement.doorCentreRadius;

/* мир-заготовка: один модуль, комнаты и переходы передаются готовыми */
const MODULES = [{ id: 'm', name: 'module.m' }];

function room(id, rect, objects) {
  return { id, module: 'm', rect, objects };
}

function door(tag, x, z, rotation) {
  return { id: tag, type: 'door', tag, position: { x, z }, rotation: rotation || 0 };
}

test('дверь в середине помещения: прибытие перед дверью по её повороту', async () => {
  /* дверь в метре от центра rect — ближе зазора плюс doorCentreRadius:
     нормаль к центру у такой двери ничего не значит, точка идёт вперёд по
     rotation (0 → +Z), лицом по повороту полотна */
  assert.ok(CENTRE_RADIUS > 0);
  const world = await loadWorld({
    modules: MODULES,
    styles: {},
    rooms: [
      room('a', { x: 0, z: 0, w: 10, d: 10 }, [door('door_a', 0, 0, 0)]),
      room('b', { x: 20, z: 0, w: 10, d: 10 }, [door('door_b', 20, 1, 0)])
    ],
    links: [{ from: 'door_a', to: 'door_b', kind: 'door', access: 0 }]
  });
  const spawn = world.links[0].spawn;
  assert.equal(spawn.x, 20);
  assert.ok(Math.abs(spawn.z - (1 + GAP)) < 1e-12);
  assert.equal(spawn.facing, 0);
});

test('дверь у периметра: прибытие по нормали к центру комнаты', async () => {
  /* дверь на стене +Z в пяти метрах от центра — правило середины помещения
     не срабатывает, сторона берётся к центру: зазор внутрь комнаты, лицом от
     двери (π) */
  const world = await loadWorld({
    modules: MODULES,
    styles: {},
    rooms: [
      room('a', { x: 0, z: 0, w: 10, d: 10 }, [door('door_a', 0, 0, 0)]),
      room('b', { x: 20, z: 0, w: 10, d: 10 }, [door('door_b', 20, 5, 0)])
    ],
    links: [{ from: 'door_a', to: 'door_b', kind: 'door', access: 0 }]
  });
  const spawn = world.links[0].spawn;
  assert.equal(spawn.x, 20);
  assert.ok(Math.abs(spawn.z - (5 - GAP)) < 1e-12);
  /* направление нормали внутрь комнаты — −Z; знак угла у atan2(−0, −1) = −π */
  assert.ok(Math.abs(Math.abs(spawn.facing) - Math.PI) < 1e-12);
});

test('повтор тега двери: предупреждение вместо ошибки, используется первая', async () => {
  const world = await loadWorld({
    modules: MODULES,
    styles: {},
    rooms: [
      room('a', { x: 0, z: 0, w: 10, d: 10 }, [door('d1', 0, 5, 0)]),
      room('b', { x: 20, z: 0, w: 10, d: 10 }, [door('d1', 20, 5, 0)])
    ],
    links: [{ from: 'd1', to: 'd1', kind: 'door', access: 0 }]
  });
  assert.deepEqual(world.warnings, [
    'тег двери «d1» объявлен дважды: комнаты a и b; используется первая'
  ]);
  assert.equal(world.links[0].fromRoom, 'a');
  assert.equal(world.links[0].toRoom, 'a');
});

test('ensureExits: каждый прочитанный модуль в отчёте по одному разу', async () => {
  const roomTest = await ensureRoom('loc_test');
  assert.equal(roomTest.id, 'loc_test');
  const read = await ensureExits('loc_test');
  assert.ok(read.length > 0);
  assert.equal(new Set(read).size, read.length);
  assert.deepEqual(await ensureExits('loc_test'), []);
});

test('полный мир читается дважды: комнаты те же, повторов тегов в warnings нет', async () => {
  const first = await loadWorld();
  const second = await loadWorld();
  assert.equal(second.rooms.length, first.rooms.length);
  assert.deepEqual(second.warnings.filter(text => text.includes('объявлен дважды')), []);
});

test('invalidateModule: комнаты модуля уходят из индекса и читаются заново', async () => {
  /* сброс кеша модуля (?dev): повторный loadModule читает файл заново, а
     комната прежнего чтения не должна остаться в индексе — иначе правка
     файла не заменила бы её, а добавила вторую */
  const first = await ensureRoom('loc_main');
  assert.ok(first);
  const moduleId = first.module;
  assert.equal(invalidateModule('нет-такого-модуля'), false);
  assert.equal(invalidateModule(moduleId), true);
  assert.equal(findRoom('loc_main'), null);
  const again = await ensureRoom('loc_main');
  assert.equal(again.id, 'loc_main');
  assert.equal(again.module, moduleId);
  /* после повторного чтения модуль снова в памяти: сбрасывать есть что */
  assert.equal(invalidateModule(moduleId), true);
  assert.ok(await ensureRoom('loc_main'));
});

test('reloadLinks: принимает файл переходов, мусор — отказ', async () => {
  /* переходы станции — переменная (?dev: world/links.json приходит в игру без
     перезагрузки страницы): сборка мира берёт LINKS.links на каждый вызов */
  const original = JSON.parse(readFileSync(new URL('../assets/data/world/links.json', import.meta.url), 'utf8'));
  assert.equal(reloadLinks(null), false);
  assert.equal(reloadLinks({ noLinks: true }), false);
  assert.equal(reloadLinks({ links: [] }), true);
  assert.equal((await loadWorld()).links.length, 0);
  assert.equal(reloadLinks(original), true);
  assert.equal((await loadWorld()).links.length, original.links.length);
});

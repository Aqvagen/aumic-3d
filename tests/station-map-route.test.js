import test from 'node:test';
import assert from 'node:assert/strict';

import { findMapRoute } from '../src/core/station-map-route.js';

const allowAll = () => true;

function makeRooms(accessById) {
  return Object.fromEntries(
    Object.entries(accessById).map(([id, access]) => [id, { id, access }]),
  );
}

function link(id, fromRoom, toRoom, access = 0) {
  return { id, fromRoom, toRoom, access };
}

function findRoute(overrides) {
  return findMapRoute({
    access: 1,
    isSafeRoom: allowAll,
    isAllowedLink: allowAll,
    ...overrides,
  });
}

test('строит безопасный маршрут из двух рёбер и возвращает исходные ссылки', () => {
  const first = link('l1', 'a', 'b');
  const second = link('l2', 'b', 'c');
  const links = [first, second];

  const route = findRoute({
    from: 'a',
    to: 'c',
    visited: new Set(['a', 'b', 'c']),
    rooms: makeRooms({ a: 0, b: 0, c: 0 }),
    links,
  });

  assert.ok(Array.isArray(route));
  assert.equal(route.length, 2);
  assert.strictEqual(route[0], first);
  assert.strictEqual(route[1], second);
});

test('выбирает кратчайший маршрут по числу рёбер независимо от порядка ссылок', () => {
  const ab = link('ab', 'a', 'b');
  const bc = link('bc', 'b', 'c');
  const cd = link('cd', 'c', 'd');
  const ad = link('ad', 'a', 'd');

  const route = findRoute({
    from: 'a',
    to: 'd',
    visited: new Set(['a', 'b', 'c', 'd']),
    rooms: makeRooms({ a: 0, b: 0, c: 0, d: 0 }),
    links: [ab, bc, cd, ad],
  });

  assert.deepEqual(route, [ad]);
});

test('отвергает короткий обход через непосещённую комнату и выбирает длинный посещённый', () => {
  const ab = link('ab', 'a', 'b');
  const bd = link('bd', 'b', 'd');
  const ac = link('ac', 'a', 'c');
  const ce = link('ce', 'c', 'e');
  const ed = link('ed', 'e', 'd');

  const route = findRoute({
    from: 'a',
    to: 'd',
    visited: ['a', 'c', 'e', 'd'],
    rooms: makeRooms({ a: 0, b: 0, c: 0, d: 0, e: 0 }),
    links: [ab, bd, ac, ce, ed],
  });

  assert.deepEqual(route, [ac, ce, ed]);
});

test('блокирует ссылку по access и по предикату isAllowedLink', () => {
  const expensive = link('ab-expensive', 'a', 'b', 2);
  const bd = link('bd', 'b', 'd');
  const ac = link('ac', 'a', 'c', 1);
  const cd = link('cd', 'c', 'd', 1);

  const routeByAccess = findRoute({
    from: 'a',
    to: 'd',
    visited: new Set(['a', 'b', 'c', 'd']),
    rooms: makeRooms({ a: 0, b: 0, c: 0, d: 0 }),
    links: [expensive, bd, ac, cd],
    access: 1,
  });
  assert.deepEqual(routeByAccess, [ac, cd]);

  const ab = link('ab', 'a', 'b');
  const routeByPredicate = findRoute({
    from: 'a',
    to: 'd',
    visited: new Set(['a', 'b', 'c', 'd']),
    rooms: makeRooms({ a: 0, b: 0, c: 0, d: 0 }),
    links: [ab, bd, ac, cd],
    isAllowedLink: (candidate) => candidate !== ab,
  });
  assert.deepEqual(routeByPredicate, [ac, cd]);
});

test('блокирует комнату по access, включая старт и цель', () => {
  const links = [
    link('ab', 'a', 'b'),
    link('bd', 'b', 'd'),
    link('ac', 'a', 'c'),
    link('cd', 'c', 'd'),
  ];
  const visited = new Set(['a', 'b', 'c', 'd']);

  assert.deepEqual(
    findRoute({
      from: 'a',
      to: 'd',
      visited,
      rooms: makeRooms({ a: 0, b: 2, c: 0, d: 0 }),
      links,
    }),
    [links[2], links[3]],
  );

  assert.equal(
    findRoute({
      from: 'a',
      to: 'd',
      visited,
      rooms: makeRooms({ a: 2, b: 0, c: 0, d: 0 }),
      links,
    }),
    null,
  );
  assert.equal(
    findRoute({
      from: 'a',
      to: 'd',
      visited,
      rooms: makeRooms({ a: 0, b: 0, c: 0, d: 2 }),
      links,
    }),
    null,
  );
});

test('не пропускает маршрут через опасную комнату по isSafeRoom', () => {
  const ab = link('ab', 'a', 'b');
  const bd = link('bd', 'b', 'd');
  const ac = link('ac', 'a', 'c');
  const cd = link('cd', 'c', 'd');
  const links = [ab, bd, ac, cd];
  const visited = new Set(['a', 'b', 'c', 'd']);
  const rooms = makeRooms({ a: 0, b: 0, c: 0, d: 0 });

  assert.deepEqual(
    findRoute({
      from: 'a',
      to: 'd',
      visited,
      rooms,
      links,
      isSafeRoom: (room) => room.id !== 'b',
    }),
    [ac, cd],
  );

  assert.equal(
    findRoute({
      from: 'a',
      to: 'd',
      visited,
      rooms,
      links,
      isSafeRoom: (room) => room.id !== 'd',
    }),
    null,
  );
});

test('не строит обратные связи из односторонних ссылок', () => {
  const ab = link('ab', 'a', 'b');
  const bc = link('bc', 'b', 'c');
  const base = {
    visited: new Set(['a', 'b', 'c']),
    rooms: makeRooms({ a: 0, b: 0, c: 0 }),
    links: [ab, bc],
  };

  assert.deepEqual(findRoute({ ...base, from: 'a', to: 'c' }), [ab, bc]);
  assert.equal(findRoute({ ...base, from: 'c', to: 'a' }), null);
  assert.equal(findRoute({ ...base, from: 'b', to: 'a' }), null);
});

test('возвращает null для неизвестного или текущего пункта назначения', () => {
  const ab = link('ab', 'a', 'b');
  const base = {
    from: 'a',
    visited: new Set(['a', 'b']),
    rooms: makeRooms({ a: 0, b: 0 }),
    links: [ab],
  };

  assert.equal(findRoute({ ...base, to: 'a' }), null);
  assert.equal(findRoute({ ...base, to: 'missing' }), null);
  assert.equal(findRoute({ ...base, from: 'missing', to: 'b' }), null);
  assert.equal(
    findRoute({ ...base, to: 'b', visited: new Set(['a']) }),
    null,
  );
  assert.equal(
    findRoute({ ...base, from: 'b', to: 'a', visited: new Set(['a']) }),
    null,
  );
});

test('не зацикливается и не посещает комнаты повторно', () => {
  const ab = link('ab', 'a', 'b');
  const ba = link('ba', 'b', 'a');
  const bc = link('bc', 'b', 'c');
  const cb = link('cb', 'c', 'b');
  const cc = link('cc', 'c', 'c');
  const cd = link('cd', 'c', 'd');
  const base = {
    from: 'a',
    to: 'd',
    visited: new Set(['a', 'b', 'c', 'd']),
    rooms: makeRooms({ a: 0, b: 0, c: 0, d: 0 }),
  };

  assert.deepEqual(
    findRoute({ ...base, links: [ab, ba, bc, cb, cc, cd] }),
    [ab, bc, cd],
  );
  assert.equal(
    findRoute({ ...base, links: [ab, ba, bc, cb, cc] }),
    null,
  );
});

test('fail closed: отсутствие или некорректный результат предикатов запрещает маршрут', () => {
  const ab = link('ab', 'a', 'b');
  const base = {
    from: 'a',
    to: 'b',
    visited: new Set(['a', 'b']),
    rooms: makeRooms({ a: 0, b: 0 }),
    links: [ab],
    access: 1,
  };

  assert.equal(
    findMapRoute({ ...base, isAllowedLink: () => true }),
    null,
  );
  assert.equal(
    findMapRoute({ ...base, isSafeRoom: () => true }),
    null,
  );
  assert.equal(
    findMapRoute({
      ...base,
      isSafeRoom: () => true,
      isAllowedLink: () => true,
    }).length,
    1,
  );
  assert.equal(findRoute({ ...base, isSafeRoom: () => 1 }), null);
  assert.equal(findRoute({ ...base, isAllowedLink: () => 'yes' }), null);
  assert.equal(
    findRoute({
      ...base,
      isSafeRoom: () => {
        throw new Error('safe predicate failed');
      },
    }),
    null,
  );
  assert.equal(
    findRoute({
      ...base,
      isAllowedLink: () => {
        throw new Error('link predicate failed');
      },
    }),
    null,
  );
});

test('некорректные данные и отрицательный доступ возвращают null', () => {
  const valid = () => ({
    from: 'a',
    to: 'b',
    visited: new Set(['a', 'b']),
    rooms: makeRooms({ a: 0, b: 0 }),
    links: [link('ab', 'a', 'b')],
    access: 1,
    isSafeRoom: () => true,
    isAllowedLink: () => true,
  });

  assert.equal(findMapRoute(null), null);
  assert.equal(findMapRoute(undefined), null);
  assert.equal(findMapRoute('invalid'), null);

  for (const access of [-1, -0.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null]) {
    assert.equal(findMapRoute({ ...valid(), access }), null);
  }

  assert.equal(
    findMapRoute({ ...valid(), rooms: makeRooms({ a: -1, b: 0 }) }),
    null,
  );
  assert.equal(
    findMapRoute({
      ...valid(),
      rooms: { a: { id: 'a', access: 0 }, b: { id: 'b' } },
    }),
    null,
  );
  assert.equal(
    findMapRoute({ ...valid(), links: [link('ab', 'a', 'b', -1)] }),
    null,
  );
  assert.equal(
    findMapRoute({
      ...valid(),
      links: [{ id: 'ab', fromRoom: 'a', toRoom: 'b' }],
    }),
    null,
  );
  assert.equal(findMapRoute({ ...valid(), links: [null] }), null);
  assert.equal(findMapRoute({ ...valid(), links: 'not-array' }), null);
  assert.equal(findMapRoute({ ...valid(), links: [] }), null);
  assert.equal(findMapRoute({ ...valid(), rooms: null }), null);
  assert.equal(findMapRoute({ ...valid(), visited: null }), null);
  assert.equal(findMapRoute({ ...valid(), visited: ['a', 42, 'b'] }), null);
  assert.equal(
    findMapRoute({ ...valid(), visited: new Set(['a', 'b', 'ghost']) }),
    null,
  );
  assert.equal(findMapRoute({ ...valid(), from: '' }), null);
  assert.equal(findMapRoute({ ...valid(), to: '   ' }), null);
});

test('не изменяет вход и возвращает новый массив ссылок', () => {
  const first = Object.freeze(link('l1', 'a', 'b'));
  const second = Object.freeze(link('l2', 'b', 'c'));
  const links = Object.freeze([first, second]);
  const rooms = Object.freeze({
    a: Object.freeze({ id: 'a', access: 0 }),
    b: Object.freeze({ id: 'b', access: 0 }),
    c: Object.freeze({ id: 'c', access: 0 }),
  });
  const visited = new Set(['a', 'b', 'c']);

  const route = findRoute({ from: 'a', to: 'c', visited, rooms, links });

  assert.deepEqual(route, [first, second]);
  assert.notStrictEqual(route, links);
  assert.deepEqual([...visited], ['a', 'b', 'c']);
});

test('принимает комнаты массивом и ссылки с полями from/to', () => {
  const rooms = [
    { id: 'a', access: 0 },
    { id: 'b', access: 0 },
    { id: 'c', access: 0 },
  ];
  const first = { id: 'l1', from: 'a', to: 'b', access: 0 };
  const second = { id: 'l2', from: 'b', to: 'c', access: 0 };

  const route = findRoute({
    from: 'a',
    to: 'c',
    visited: new Set(['a', 'b', 'c']),
    rooms,
    links: [first, second],
  });

  assert.deepEqual(route, [first, second]);
});

test('MAP-01B real station: visit checks, door tags and arrival spawn',async()=>{
 const {loadWorld}=await import('../src/world/loader.js');
 const {campaignMapRoute}=await import('../src/core/station-map-travel.js');
 const world=await loadWorld();
 const player={location:'loc_main',access:0},map={visited:['loc_main','loc_corridor','loc_medbay']};
 const route=campaignMapRoute({world,map,player,to:'loc_medbay'});
 assert.ok(route?.length>0);
 assert.equal(route.at(-1).toRoom,'loc_medbay');assert.ok(route.at(-1).spawn);
 assert.equal(campaignMapRoute({world,map:{visited:['loc_main','loc_medbay']},player,to:'loc_medbay'}),null);
 assert.equal(campaignMapRoute({world,map,player,to:'loc_ten_hub'}),null);
 const blocked={...world,rooms:world.rooms.map(r=>r.id==='loc_corridor'?{...r,lockdown:true}:r)};
 assert.equal(campaignMapRoute({world:blocked,map,player,to:'loc_medbay'}),null);
});

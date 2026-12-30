/* tests/cocoon-furniture.test.js · COCOON-01A: реальные P0 GLB в двух комнатах
   Кокона. Проверяет контракт загрузчика библиотеки, точные пути и габариты
   GLB, метаданные мира, повёрнутые AABB коллайдеров, компоновку 8 спальных
   мест, ориентацию столовой мебели и достижимость на штатной сетке навигации.
   Без браузера, рендера и Three.js-сцены: браузерный importmap «three»
   подставляется хуком только ради импорта sourceOf из fabrics/library.js. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const CONFIG = JSON.parse(readFileSync(new URL('assets/data/config.json', ROOT), 'utf8'));
const LIBRARY = JSON.parse(readFileSync(new URL('assets/data/props-library.json', ROOT), 'utf8'));
const DATA = JSON.parse(readFileSync(new URL('assets/data/world/cocoon.json', ROOT), 'utf8'));
const LINKS = JSON.parse(readFileSync(new URL('assets/data/world/links.json', ROOT), 'utf8'));

registerHooks({
  resolve(spec, context, next) {
    if (spec === 'three') return { url: new URL('vendor/three/three.module.js', ROOT).href, shortCircuit: true };
    if (spec.startsWith('three/addons/')) {
      return { url: new URL('vendor/addons/' + spec.slice('three/addons/'.length), ROOT).href, shortCircuit: true };
    }
    return next(spec, context);
  }
});

const HERO_R = CONFIG.movement.heroRadius;
const WALL_T = 0.11; // assets/data/materials.json → wall.thicknessM
const EPS = 1e-3;

/* П0-комплект: имя файла и фактический размер GLB (X, Z, Y в метрах). */
const P0 = {
  cocoon_table: ['cocoon-table-c01.glb', 2.4, 0.9, 0.78],
  cocoon_bench: ['cocoon-bench-c01.glb', 1.42, 0.55, 0.89],
  cocoon_chair: ['cocoon-chair-c01.glb', 0.52, 0.55, 0.9],
  cocoon_locker: ['cocoon-locker-c01.glb', 0.9, 0.55, 1.96],
  cocoon_counter: ['cocoon-counter-c01.glb', 1.8, 0.8, 1.1],
  cocoon_counter_corner: ['cocoon-counter-corner-c01.glb', 0.8, 0.8, 1.1],
  cocoon_berth_shell: ['cocoon-berth-c01.glb', 2.35, 1.24, 1.74],
  cocoon_privacy: ['cocoon-privacy-c01.glb', 1.75, 0.16, 2.2]
};

/* ── разбор GLB: габарит всех мешей активной сцены с учётом иерархии узлов ── */
function matMul(a, b) {
  const out = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    out[c * 4 + r] = s;
  }
  return out;
}
function trs(node) {
  const t = node.translation || [0, 0, 0];
  const q = node.rotation || [0, 0, 0, 1];
  const s = node.scale || [1, 1, 1];
  const [x, y, z, w] = q;
  return [
    (1 - 2 * (y * y + z * z)) * s[0], (2 * (x * y + z * w)) * s[0], (2 * (x * z - y * w)) * s[0], 0,
    (2 * (x * y - z * w)) * s[1], (1 - 2 * (x * x + z * z)) * s[1], (2 * (y * z + x * w)) * s[1], 0,
    (2 * (x * z + y * w)) * s[2], (2 * (y * z - x * w)) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    t[0], t[1], t[2], 1
  ];
}
function transform(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
  ];
}
const boundsCache = new Map();
function glbBounds(url) {
  if (boundsCache.has(url)) return boundsCache.get(url);
  const buffer = readFileSync(new URL(url, ROOT));
  assert.equal(buffer.toString('ascii', 0, 4), 'glTF', url);
  const json = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString('utf8'));
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  function visit(index, parent) {
    const node = json.nodes[index];
    const m = matMul(parent, trs(node));
    if (node.mesh != null) for (const prim of json.meshes[node.mesh].primitives) {
      const acc = json.accessors[prim.attributes.POSITION];
      assert.ok(acc && acc.min && acc.max, 'нет bounds у POSITION: ' + url);
      for (let X = 0; X < 2; X++) for (let Y = 0; Y < 2; Y++) for (let Z = 0; Z < 2; Z++) {
        const p = transform(m, [X ? acc.max[0] : acc.min[0], Y ? acc.max[1] : acc.min[1], Z ? acc.max[2] : acc.min[2]]);
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
      }
    }
    for (const child of node.children || []) visit(child, m);
  }
  assert.ok(json.scenes && json.scenes.length, 'нет сцены: ' + url);
  for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, identity);
  const out = { min, max, w: max[0] - min[0], h: max[1] - min[1], d: max[2] - min[2] };
  boundsCache.set(url, out);
  return out;
}

function sourceUrl(obj) {
  if (obj.type === 'library') return LIBRARY[obj.kind]?.source?.url || null;
  if (obj.type === 'glb') return obj.url || null;
  return null;
}

/* Мировая AABB повёрнутого GLB: Three.js rotation.y,
   x' = x cos + z sin, z' = -x sin + z cos. */
function aabbOf(obj, url) {
  const b = glbBounds(url);
  const angle = obj.rotation || 0;
  const c = Math.cos(angle), s = Math.sin(angle);
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  const x = obj.position.x + cx * c + cz * s;
  const z = obj.position.z - cx * s + cz * c;
  const hw = Math.abs(c) * (b.w / 2) + Math.abs(s) * (b.d / 2);
  const hd = Math.abs(s) * (b.w / 2) + Math.abs(c) * (b.d / 2);
  return { id: obj.id, x, z, w: 2 * hw, d: 2 * hd, x0: x - hw, x1: x + hw, z0: z - hd, z1: z + hd };
}
function overlapArea(a, b) {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
    * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));
}
function rectOverlap(a, b) {
  return Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0))
    * Math.max(0, Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0));
}
function distanceTo(box, x, z) {
  return Math.hypot(Math.max(box.x0 - x, 0, x - box.x1), Math.max(box.z0 - z, 0, z - box.z1));
}
function boundsOf(rect) {
  return { x0: rect.x - rect.w / 2, x1: rect.x + rect.w / 2, z0: rect.z - rect.d / 2, z1: rect.z + rect.d / 2 };
}
function roomOf(id) {
  const room = DATA.rooms.find(r => r.id === id);
  assert.ok(room, id);
  return room;
}
function objOf(room, id) {
  const obj = room.objects.find(o => o.id === id);
  assert.ok(obj, room.id + '/' + id);
  return obj;
}
function furniture(room) {
  return room.objects.filter(o => o.solid !== false && sourceUrl(o))
    .map(o => ({ obj: o, url: sourceUrl(o), box: aabbOf(o, sourceUrl(o)) }));
}
function wallPoint(door, room) {
  // Builder doorSpec nearestSide + placeDoor. Raw rotation is relative to wall,
  // so a west/east wall already applies its own quarter turn.
  const lim=boundsOf(room.rect), {x,z}=door.position;
  const candidates=[{dist:Math.abs(x-lim.x0),x:lim.x0,z,nx:1,nz:0},{dist:Math.abs(x-lim.x1),x:lim.x1,z,nx:-1,nz:0},{dist:Math.abs(z-lim.z0),x,z:lim.z0,nx:0,nz:1},{dist:Math.abs(z-lim.z1),x,z:lim.z1,nx:0,nz:-1}];
  return candidates.sort((a,b)=>a.dist-b.dist)[0];
}
function doorArrival(door, room) {
  const p=wallPoint(door,room), gap=CONFIG.movement.doorArrivalGap + .25;
  return {x:p.x+p.nx*gap,z:p.z+p.nz*gap};
}

test('COCOON-01A: все cocoon-определения ведут на существующие P0 GLB без масштаба; глобальные kind не тронуты', async () => {
  const { sourceOf } = await import('../src/world/fabrics/library.js');
  assert.equal(Object.prototype.hasOwnProperty.call(LIBRARY, 'cocoon_shelf'), false);
  for (const [kind, [file, w, d, h]] of Object.entries(P0)) {
    const url = 'assets/models/props/cocon/' + file;
    assert.match(url, /^assets\/models\/props\/cocon\/cocoon-.*\.glb$/);
    assert.equal(existsSync(new URL(url, ROOT)), true, url);
    const def = LIBRARY[kind];
    assert.ok(def, kind);
    assert.equal(def.source.type, 'glb', kind);
    assert.equal(def.source.url, url, kind);
    assert.equal(def.source.scale, 1, kind);
    assert.equal(def.source.parts, undefined, kind);
    assert.deepEqual(sourceOf(kind, LIBRARY), { type: 'glb', url, scale: 1 });
    const b = glbBounds(url);
    assert.ok(Math.abs(b.w - w) < EPS && Math.abs(b.d - d) < EPS && Math.abs(b.h - h) < EPS, url + ' ' + JSON.stringify(b));
    assert.ok(Math.abs(b.min[1]) < 0.002, 'не пол-центр по Y: ' + url);
  }
  for (const kind of ['cabinet_metal', 'bench_metal']) {
    assert.equal(LIBRARY[kind].source.type, 'json', kind);
    assert.ok(LIBRARY[kind].source.parts.length > 0, kind);
  }
});

test('COCOON-01A: штатный загрузчик читает обе комнаты с прежними дверями, спавнами, NPC и вывесками', async () => {
  const { loadWorld } = await import('../src/world/loader.js');
  const world = await loadWorld();
  const cocoonRooms = world.rooms.filter(r => r.module === 'cocoon');
  assert.equal(cocoonRooms.length, 6);
  for (const id of DATA.rooms.map(r => r.id)) {
    const loaded = world.rooms.find(r => r.id === id);
    const authored = roomOf(id);
    assert.ok(loaded);
    assert.deepEqual(loaded.rect, authored.rect, id);
    assert.deepEqual(loaded.spawn, authored.spawn, id);
    assert.deepEqual(loaded.npcs, authored.npcs, id);
    assert.deepEqual(loaded.signage, authored.signage, id);
    /* загрузчик нормализует position дверей, добавляя y: 0 */
    const doorsOf = room => room.objects.filter(o => o.type === 'door').map(o => ({
      ...o, position: { x: o.position.x, z: o.position.z }
    }));
    assert.deepEqual(doorsOf(loaded), doorsOf(authored), id);
    assert.equal(loaded.objects.length, authored.objects.length, id);
    const ids = loaded.objects.map(o => o.id);
    assert.equal(new Set(ids).size, ids.length, id);
  }
  for (const tag of ['cocoon_arrival_door', 'cocoon_workers_door', 'cocoon_hub_door']) {
    const outgoing = world.links.find(l => l.from === tag);
    assert.ok(outgoing && outgoing.toRoom && outgoing.toDoor, tag);
  }
  assert.equal(LINKS.links.filter(l => l.from.startsWith('cocoon_') || l.to.startsWith('cocoon_')).length, 14);
});

test('COCOON-01A: метаданные равны фактическим габаритам GLB, повёрнутые AABB не пересекаются и не выходят за стены', () => {
  for (const room of DATA.rooms) {
    const items = furniture(room);
    const lim = boundsOf(room.rect);
    for (const { obj, url, box } of items) {
      const b = glbBounds(url);
      assert.ok(Math.abs(obj.w - b.w) < EPS, room.id + '/' + obj.id + ' w');
      assert.ok(Math.abs(obj.d - b.d) < EPS, room.id + '/' + obj.id + ' d');
      assert.ok(Math.abs(obj.h - b.h) < EPS, room.id + '/' + obj.id + ' h');
      /* поворот на четверть оси переставляет w и d (builder.js: colliderOfObject) */
      const quarter = Math.abs(Math.round((obj.rotation || 0) / (Math.PI / 2))) % 2 === 1;
      assert.ok(Math.abs(box.w - (quarter ? obj.d : obj.w)) < EPS, room.id + '/' + obj.id + ' footprint x');
      assert.ok(Math.abs(box.d - (quarter ? obj.w : obj.d)) < EPS, room.id + '/' + obj.id + ' footprint z');
      assert.ok(box.x0 >= lim.x0 + WALL_T / 2 - EPS && box.x1 <= lim.x1 - WALL_T / 2 + EPS, room.id + '/' + obj.id + ' x');
      assert.ok(box.z0 >= lim.z0 + WALL_T / 2 - EPS && box.z1 <= lim.z1 - WALL_T / 2 + EPS, room.id + '/' + obj.id + ' z');
    }
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const area = overlapArea(items[i].box, items[j].box);
      assert.ok(area < 1e-6, 'пересечение ' + items[i].obj.id + ' × ' + items[j].obj.id + ' = ' + area);
    }
  }
});

test('COCOON-01A: 8 полуприватных спальных мест открыты в проход, шкафчики и перегородки не мешают доступу', () => {
  const room = roomOf('loc_cocoon_workers');
  const items = furniture(room);
  const boxOf = id => items.find(i => i.obj.id === id).box;
  for (const n of [1, 2, 3, 4]) {
    for (const [side, sign] of [['L', 1], ['R', -1]]) {
      const bed = objOf(room, 'cocoon_berth_' + side + n);
      const locker = objOf(room, 'cocoon_locker_' + side + n);
      assert.equal(bed.kind, 'cocoon_berth_shell');
      assert.equal(locker.kind, 'cocoon_locker');
      assert.ok(Math.abs(bed.rotation - sign * Math.PI / 2) < EPS, bed.id + ' поворот');
      assert.ok(Math.abs(locker.rotation - sign * Math.PI / 2) < EPS, locker.id + ' поворот');
      const b = boxOf(bed.id);
      /* длинная ось (2.35) идёт вдоль стены Z, доступ — короткой стороной в проход */
      assert.ok(Math.abs(b.d - 2.35) < EPS && Math.abs(b.w - 1.24) < EPS, bed.id + ' габарит');
      const front = sign > 0 ? b.x1 : b.x0;
      const back = sign > 0 ? b.x0 : b.x1;
      assert.ok(Math.abs(front + 19.8) < Math.abs(back + 19.8), bed.id + ' фасад не в проход');
      const bedAisle = { x0: sign > 0 ? front : front - 0.9, x1: sign > 0 ? front + 0.9 : front, z0: b.z0 + 0.3, z1: b.z1 - 0.3 };
      for (const other of items) if (other.obj.id !== bed.id) assert.ok(rectOverlap(bedAisle, other.box) < 1e-6, bed.id + ' проход перекрыт ' + other.obj.id);
      /* подход к шкафчику со стороны прохода: 0.9 м перед фасадом */
      const lb = boxOf(locker.id);
      const lFront = sign > 0 ? lb.x1 : lb.x0;
      const approach = { x0: sign > 0 ? lFront : lFront - 0.9, x1: sign > 0 ? lFront + 0.9 : lFront, z0: lb.z0, z1: lb.z1 };
      for (const other of items) if (other.obj.id !== locker.id) assert.ok(rectOverlap(approach, other.box) < 1e-6, locker.id + ' подход перекрыт ' + other.obj.id);
      if (n < 4) {
        const div = objOf(room, 'cocoon_divider_' + side + n);
        assert.equal(div.kind, 'cocoon_privacy');
        assert.ok(Math.abs(div.rotation) < EPS, div.id + ' поворот');
        const d = boxOf(div.id);
        const next = boxOf('cocoon_berth_' + side + (n + 1));
        assert.ok(d.z0 > b.z1 && d.z1 < next.z0, div.id + ' не между койками');
        assert.ok(sign > 0 ? d.x1 > front + 0.2 && d.x0 < b.x0 : d.x0 < front - 0.2 && d.x1 > b.x1, div.id + ' не прикрывает отсек');
      }
    }
  }
});

test('COCOON-01A: лавки хаба смотрят на стол, между наборами есть проход, спавн/двери/NPC свободны', async () => {
  const { buildGrid, findPath } = await import('../src/world/nav.js');
  for (const room of DATA.rooms) {
    const items = furniture(room);
    const lim = boundsOf(room.rect);
    const walls = [
      { x: lim.x0, z: room.rect.z, w: WALL_T, d: room.rect.d },
      { x: lim.x1, z: room.rect.z, w: WALL_T, d: room.rect.d },
      { x: room.rect.x, z: lim.z0, w: room.rect.w, d: WALL_T },
      { x: room.rect.x, z: lim.z1, w: room.rect.w, d: WALL_T }
    ];
    const grid = buildGrid(room.rect, [...walls, ...items.map(i => i.box)]);
    assert.ok(grid, room.id);
    /* спавн, точки прибытия у дверей и NPC не стоят в мебели с радиусом героя */
    const points = [
      ['spawn', room.spawn],
      ...room.objects.filter(o => o.type === 'door').map(o => ['door:' + o.id, doorArrival(o, room)]),
      ...room.npcs.map(n => ['npc:' + n.id, n])
    ];
    for (const [label, p] of points) {
      const clearance = Math.min(...items.map(i => distanceTo(i.box, p.x, p.z)));
      assert.ok(clearance > HERO_R + 0.2, room.id + '/' + label + ' clearance ' + clearance.toFixed(3));
      const path = findPath(grid, room.spawn, p);
      assert.ok(path, room.id + '/' + label + ' недостижим');
      const end = path.at(-1);
      assert.ok(Math.hypot(end.x - p.x, end.z - p.z) < 0.6, room.id + '/' + label + ' недоведён');
    }
  }

  const hub = roomOf('loc_cocoon_hub');
  const items = furniture(hub);
  const boxOf = id => items.find(i => i.obj.id === id).box;
  for (let i = 1; i <= 4; i++) {
    const table = objOf(hub, 'cocoon_table_' + i);
    assert.equal(table.kind, 'cocoon_table');
    for (const side of [1, 2]) {
      const bench = objOf(hub, 'cocoon_bench_' + i + '_' + side);
      assert.equal(bench.kind, 'cocoon_bench');
      const fx = Math.sin(bench.rotation || 0), fz = Math.cos(bench.rotation || 0);
      const dx = table.position.x - bench.position.x, dz = table.position.z - bench.position.z;
      assert.ok((fx * dx + fz * dz) / Math.hypot(dx, dz) > 0.99, bench.id + ' смотрит не на стол');
      const gap = Math.hypot(dx, dz) - (boxOf(table.id).d + boxOf(bench.id).d) / 2;
      assert.ok(gap > 0.2 && gap < 0.5, bench.id + ' зазор до стола ' + gap.toFixed(3));
    }
  }
  for (const [a, b] of [[1, 2], [3, 4]]) {
    const near = boxOf('cocoon_bench_' + a + '_2').z1;
    const far = boxOf('cocoon_bench_' + b + '_1').z0;
    assert.ok(far - near > 1.5, 'проход между наборами ' + a + '/' + b);
  }
  for (const id of ['cocoon_lounge_1', 'cocoon_lounge_2']) {
    const bench = objOf(hub, id);
    assert.ok(Math.abs((bench.rotation || 0) + Math.PI / 2) < EPS, id + ' должен смотреть в зал (-X)');
  }
  assert.equal(objOf(roomOf('loc_cocoon_dining'), 'cocoon_ration_counter').kind, 'cocoon_counter');
  assert.equal(objOf(hub, 'cocoon_storage').kind, 'cocoon_locker');
  assert.equal(objOf(hub, 'cocoon_lounge_shelf').kind, 'cocoon_locker');

  const workers = roomOf('loc_cocoon_workers');
  assert.equal(objOf(workers, 'cocoon_shift_counter').kind, 'cocoon_counter');
  assert.equal(objOf(workers, 'cocoon_shift_seat').kind, 'cocoon_bench');
  assert.equal(objOf(workers, 'cocoon_wash_shelf').kind, 'cocoon_locker');
  assert.equal(objOf(workers, 'cocoon_dryshower').url, 'assets/models/props/cocon/dryshower-x9.glb');
});


test('COCOON-01B: три согласованные комнаты, двусторонние связи, локализация и размещение служб', async () => {
  const { loadWorld } = await import('../src/world/loader.js');
  const world = await loadWorld();
  const { buildGrid, findPath } = await import('../src/world/nav.js');
  const strings = JSON.parse(readFileSync(new URL('assets/data/lang/ru/world.json', ROOT), 'utf8'));
  const ids = DATA.rooms.flatMap(room => room.objects.map(o => o.id));
  assert.equal(new Set(ids).size, ids.length, 'повтор object id');
  const hub = roomOf('loc_cocoon_hub');
  for (const suffix of ['sector_z', 'dining', 'cantina']) {
    const room = roomOf('loc_cocoon_' + suffix);
    const tag = 'cocoon_' + suffix + '_door', returnTag = 'cocoon_' + suffix + '_hub_door';
    assert.ok(hub.objects.some(o => o.tag === tag));
    assert.ok(room.objects.some(o => o.tag === returnTag));
    const go = LINKS.links.find(l => l.from === tag && l.to === returnTag);
    const back = LINKS.links.find(l => l.from === returnTag && l.to === tag);
    assert.equal(go.access, 1); assert.equal(back.access, 1);
    for (const [dest,link] of [[room,go],[hub,back]]) {
      const lim = boundsOf(dest.rect), items = furniture(dest);
      assert.ok(link.spawn.x > lim.x0 + HERO_R && link.spawn.x < lim.x1 - HERO_R && link.spawn.z > lim.z0 + HERO_R && link.spawn.z < lim.z1 - HERO_R);
      assert.ok(items.every(i => distanceTo(i.box, link.spawn.x, link.spawn.z) > HERO_R + .2));
      const grid = buildGrid(dest.rect, items.map(i => i.box));
      const path = findPath(grid, dest.spawn, link.spawn); assert.ok(path, link.from);
      assert.ok(Math.hypot(path.at(-1).x-link.spawn.x,path.at(-1).z-link.spawn.z) < .6, link.from);
    }
    assert.ok(hub.signage.some(s => s.door === tag && s.destination === room.id));
    assert.ok(room.signage.some(s => s.door === returnTag && s.destination === hub.id));
    for (const key of [room.name, ...room.objects.flatMap(o=>[o.label,o.prompt]), ...room.signage.flatMap(s=>[s.label,s.short,s.subtitle])]) assert.ok(strings[key], key);
    for (const other of world.rooms) if (other.id !== room.id) assert.ok(rectOverlap(boundsOf(room.rect),boundsOf(other.rect)) < 1e-6, room.id+' overlap '+other.id);
  }
  const dining = roomOf('loc_cocoon_dining');
  for (const id of ['cocoon_dispenser_1','cocoon_dispenser_2','cocoon_ration_counter']) {
    assert.ok(!hub.objects.some(o=>o.id===id)); assert.ok(dining.objects.some(o=>o.id===id));
  }
  assert.equal(dining.npcs.filter(n=>n.id==='cocoon_nadia_volkova').length,1);
  assert.ok(!hub.npcs.some(n=>n.id==='cocoon_nadia_volkova'));
  const sectorZ=roomOf('loc_cocoon_sector_z');
  const items=furniture(sectorZ), grid=buildGrid(sectorZ.rect,items.map(i=>i.box));
  const beds=items.filter(i=>i.obj.kind==='cocoon_berth_shell'); assert.equal(beds.length,5);
  for (const entry of [...beds,...items.filter(i=>i.obj.kind==='cocoon_locker')]) {
    const o=entry.obj,b=entry.box,sgn=Math.sign(Math.sin(o.rotation));
    const front=sgn>0?b.x1:b.x0; const spot={x:front+sgn*.9,z:o.position.z};
    assert.ok(items.every(i=>i.obj.id===o.id||distanceTo(i.box,spot.x,spot.z)>HERO_R+.1),o.id);
    const path=findPath(grid,sectorZ.spawn,spot); assert.ok(path,o.id);assert.ok(Math.hypot(path.at(-1).x-spot.x,path.at(-1).z-spot.z)<.6,o.id);
  }
});


test('COCOON/HEART: водораспределение и открытый административный маршрут, без раскрытия закрытых отсеков', async () => {
  const { loadWorld } = await import('../src/world/loader.js');
  const { buildGrid, findPath } = await import('../src/world/nav.js');
  const { CAMP_MAP_SOURCES } = await import('../src/core/station-map-catalog.js');
  const world=await loadWorld(); const heart=JSON.parse(readFileSync(new URL('assets/data/world/heart.json',ROOT),'utf8'));
  const all=[...DATA.rooms,...heart.rooms]; const by=id=>all.find(r=>r.id===id);
  const rooms=['loc_cocoon_water','loc_heart_admin','loc_heart_comms'];
  const loc=JSON.parse(readFileSync(new URL('assets/data/lang/ru/world.json',ROOT),'utf8'));
  for (const id of rooms) {
    const r=by(id),lim=boundsOf(r.rect),items=furniture(r);
    assert.ok(world.rooms.some(x=>x.id===id));assert.equal(r.access,1);
    assert.ok(items.length>=5);
    for(const {obj,url,box} of items){const b=glbBounds(url);assert.ok(Math.abs(obj.w-b.w)<EPS&&Math.abs(obj.d-b.d)<EPS&&Math.abs(obj.h-b.h)<EPS,obj.id);assert.ok(box.x0>=lim.x0+WALL_T/2-EPS&&box.x1<=lim.x1-WALL_T/2+EPS&&box.z0>=lim.z0+WALL_T/2-EPS&&box.z1<=lim.z1-WALL_T/2+EPS,obj.id);}
    for(let i=0;i<items.length;i++)for(let j=i+1;j<items.length;j++)assert.ok(overlapArea(items[i].box,items[j].box)<1e-6,items[i].obj.id+' x '+items[j].obj.id);
    for(const other of world.rooms)if(other.id!==r.id)assert.ok(rectOverlap(lim,boundsOf(other.rect))<1e-6,id+' vs '+other.id);
    for(const key of [r.name,...r.objects.flatMap(o=>[o.label,o.prompt]),...r.signage.flatMap(s=>[s.label,s.short,s.subtitle])])assert.ok(loc[key],key);
  }
  function obstacles(r){const items=furniture(r).map(i=>i.box);for(const o of r.objects.filter(o=>o.type==='lift')){const {x,z}=o.position;items.push({x,z,w:o.w,d:o.d,x0:x-o.w/2,x1:x+o.w/2,z0:z-o.d/2,z1:z+o.d/2});}return items;}
  for(const [from,to] of [['cocoon_water_door','cocoon_water_hub_door'],['cocoon_heart_lift','heart_admin_cocoon_lift'],['heart_admin_comms_door','heart_comms_admin_door']]){
    for(const [a,b] of [[from,to],[to,from]]){
      const link=LINKS.links.find(l=>l.from===a&&l.to===b);assert.ok(link);assert.equal(link.access,1);
      const r=all.find(r=>r.objects.some(o=>o.tag===b));assert.ok(r);const boxes=obstacles(r);const grid=buildGrid(r.rect,boxes);
      assert.ok(r.signage.some(s=>s.door===b));
      assert.ok(boxes.every(box=>distanceTo(box,link.spawn.x,link.spawn.z)>HERO_R+.1),b+' spawn');
      const path=findPath(grid,r.spawn,link.spawn);assert.ok(path,b);assert.ok(Math.hypot(path.at(-1).x-link.spawn.x,path.at(-1).z-link.spawn.z)<.6,b);
      const origin=all.find(r=>r.objects.some(o=>o.tag===a));const target=origin.objects.find(o=>o.tag===a);const originGrid=buildGrid(origin.rect,obstacles(origin));
      const arrival=LINKS.links.find(l=>l.from===b&&l.to===a).spawn;
      // The runtime routes to free space in front of a solid prop, not its centre.
      const fitted=wallPoint(target,origin);
      assert.ok(Math.hypot(arrival.x-fitted.x,arrival.z-fitted.z)<=CONFIG.movement.interactRadius,a+' fitted arrival interaction radius');
      if(target.type==='door')assert.equal(target.rotation,0,'relative wall rotation '+a);
      const approach=findPath(originGrid,origin.spawn,arrival)?.at(-1);assert.ok(approach&&Math.hypot(approach.x-fitted.x,approach.z-fitted.z)<=CONFIG.movement.interactRadius,a+' approach');
    }
  }
  for(const id of ['loc_heart_admin','loc_heart_comms'])assert.ok(CAMP_MAP_SOURCES.official_work.includes(id));
  assert.ok(!CAMP_MAP_SOURCES.official_work.includes('loc_heart_hub'));
  assert.ok(!CAMP_MAP_SOURCES.official_work.includes('loc_cocoon_water'));
  assert.ok(CAMP_MAP_SOURCES.workers_sketch.includes('loc_cocoon_water'));
  assert.equal(by('loc_heart_hub').access,3);
  assert.ok(!LINKS.links.some(l=>by('loc_heart_hub').objects.some(o=>o.tag===l.from||o.tag===l.to)));
});


test('COCOON-LIVE: existing residents follow reachable local routes without leaving quest locations', async () => {
  const {buildGrid,findPath}=await import('../src/world/nav.js');
  const {loadWorld}=await import('../src/world/loader.js');
  const world=await loadWorld();let checked=0;
  for(const room of DATA.rooms){
    const items=furniture(room),grid=buildGrid(room.rect,items.map(i=>i.box));
    const loaded=world.rooms.find(r=>r.id===room.id);
    for(const npc of room.npcs){
      const n=loaded.npcs.find(x=>x.id===npc.id);assert.deepEqual(n.routine,npc.routine,npc.id);
      const ps=[npc,...npc.routine.points,npc.routine.points[0]];
      for(const point of ps)assert.ok(items.every(i=>distanceTo(i.box,point.x,point.z)>HERO_R+.1),npc.id+' point '+JSON.stringify(point));
      for(let i=1;i<ps.length;i++){const path=findPath(grid,ps[i-1],ps[i]);assert.ok(path,npc.id+' segment '+i);assert.ok(Math.hypot(path.at(-1).x-ps[i].x,path.at(-1).z-ps[i].z)<.6,npc.id+' segment end '+i);}
      checked++;
    }
  }
  assert.equal(checked,4);
});

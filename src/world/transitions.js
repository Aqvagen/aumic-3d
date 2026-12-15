/* ══════════════════════════════════════════════════════════════════════════
   src/world/transitions.js · переходы между комнатами через двери.
   Вход: мир из ./loader.js (комнаты, links), собранная комната из
   ./builder.js и колбэк смены комнаты. Выход: раскладка «дверь → link»,
   проверка радиуса и trigger() для движка.
   Ввод здесь не слушается: момент нажатия взаимодействия знает движок, он
   и зовёт trigger(tag, heroPos, access). Радиус — из assets/data/config.json
   (movement.interactRadius), своих чисел в коде нет. Позицию героя и уровень
   его допуска присылает вызывающий: модуль не знает ни игрока, ни UI — только
   данные и узлы комнаты. Уровень допуска у перехода — link.access (0–5, по
   умолчанию 0); он выше присланного уровня — перехода нет, отказ возвращается
   текстом access.denied (assets/data/lang/ru.json).
   Колбэк только сообщает «переход выбран»; что именно произойдёт (сборка
   комнаты, перенос героя) решают ./index.js и движок.
   ══════════════════════════════════════════════════════════════════════════ */

import CONFIG from '../../assets/data/config.json' with { type: 'json' };
import { t } from '../i18n.js';
import { getExits } from './loader.js';

/* имена-контракты: builder.js называет группу комнаты «room:<id>» */
const ROOM_PREFIX = 'room:';
/* виды проёма, которыми проходят: переход объявлен любым из них, а не только
   «door». Набор — канон данных: assets/data/world.schema.json и
   tools/check-world.mjs (LINK_KINDS), tools/level-editor.html (CFG.link.kinds),
   ./builder.js (DOOR_TYPES — правило интерактивности и список проёмов там же).
   Прежняя проверка
   «kind === 'door'» молча теряла переходы шлюзов и лифтов: комната за такой
   дверью (например лифт чужого модуля) оставалась недостижимой. */
const PASSAGE_KINDS = new Set(['door', 'airlock', 'lift']);
/* ключ текста отказа в доступе: assets/data/lang/ru.json, {n} — нужный уровень */
const ACCESS_DENIED_KEY = 'access.denied';

/* ── служебное ─────────────────────────────────────────────────────────── */
function num(v, dflt) { return typeof v === 'number' && Number.isFinite(v) ? v : dflt; }

function isId(v) { return typeof v === 'string' && v.trim() !== ''; }

function asArray(v) { return Array.isArray(v) ? v : []; }

function fail(at, text) { throw new Error('[transitions] ' + at + ': ' + text); }

/* радиус взаимодействия задан движку в данных; без него дверь не нажать */
function interactRadius() {
  const movement = CONFIG && typeof CONFIG === 'object' ? CONFIG.movement : null;
  return num(movement && movement.interactRadius, null);
}

/* id комнаты из имени группы, которую собрал builder.js */
function roomIdOf(built) {
  const name = built && built.group && typeof built.group.name === 'string' ? built.group.name : '';
  if (name.indexOf(ROOM_PREFIX) !== 0) return null;
  const id = name.slice(ROOM_PREFIX.length);
  return isId(id) ? id : null;
}

/* теги дверей комнаты в порядке объявления — правило то же, что в builder.js:
   object.id, иначе «door#<index>». Пару «переход ↔ дверь» задаёт fromDoor.tag,
   а не порядок: список нужен, чтобы найти двери, оставшиеся без перехода. */
function doorTagsOf(room) {
  const out = [];
  asArray(room && room.objects).forEach(function (object, index) {
    if (!object || typeof object !== 'object' || !PASSAGE_KINDS.has(object.type)) return;
    out.push(isId(object.id) ? object.id : object.type + '#' + index);
  });
  return out;
}

function findRoom(world, id) {
  return asArray(world && world.rooms).find(function (room) {
    return room && room.id === id;
  }) || null;
}

/* мировые (x, z) узла: группа комнаты смещена rect.x/rect.z, поворотов нет */
function worldXZ(node) {
  const out = { x: 0, z: 0 };
  let n = node;
  while (n && n.position) {
    out.x += num(n.position.x, 0);
    out.z += num(n.position.z, 0);
    n = n.parent;
  }
  return out;
}

function linkLabel(link) {
  if (isId(link.label)) return link.label;   /* ключ подписи, если он есть в данных */
  return '«' + (isId(link.from) ? link.from : '?') + '→' + (isId(link.to) ? link.to : '?') + '»';
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Раскладывает переходы комнаты по её дверям и вешает на дверь userData.exit.
 * @param {{ rooms: Array<object>, links: Array<object> }} world мир из loadWorld()
 * @param {{ group: object, props: Object<string, object> }} built результат buildRoom()
 * @param {function(object): void} onEnterRoom колбэк смены комнаты: получает
 *   { roomId, spawn } — комнату назначения и точку прибытия (может быть null)
 * @returns {{ roomId: string|null, radius: number, list: Array<object>, warnings: string[],
 *   linkOf: function(string): object|null,
 *   inRange: function(string, object): boolean,
 *   trigger: function(string, object, number): object|null }}
 *   list — [{ tag, link, node }], по записи на подключённую дверь
 */
export function setupTransitions(world, built, onEnterRoom) {
  if (!world || typeof world !== 'object') fail('world', 'мир не передан');
  if (!built || !built.group || !built.props) fail('built', 'комната не собрана');
  if (typeof onEnterRoom !== 'function') fail('onEnterRoom', 'не передан колбэк смены комнаты');

  const warnings = [];
  const radius = interactRadius();
  if (!(radius > 0)) fail('config.json', 'movement.interactRadius должен быть больше нуля');

  const roomId = roomIdOf(built);
  if (!roomId) warnings.push('переходы не подключены: у группы комнаты нет имени «room:<id>»');
  const room = roomId ? findRoom(world, roomId) : null;
  if (roomId && !room) warnings.push('комната «' + roomId + '» не найдена в мире — переходы не подключены');

  const exits = roomId ? getExits(world.links, roomId).filter(function (link) {
    return link && PASSAGE_KINDS.has(link.kind);
  }) : [];
  const tags = doorTagsOf(room);

  const byTag = {};
  const list = [];

  exits.forEach(function (link) {
    /* дверь выхода задана самим переходом, порядок массивов больше ничего не значит */
    const tag = link.fromDoor && isId(link.fromDoor.tag) ? link.fromDoor.tag : null;
    if (!tag) {
      warnings.push('переход ' + linkLabel(link) + ' пропущен: у перехода нет тега двери выхода (fromDoor.tag)');
      return;
    }
    const node = built.props[tag];
    if (!node) {
      warnings.push('переход ' + linkLabel(link) + ' пропущен: дверь «' + tag + '» не собрана');
      return;
    }
    const exit = {
      fromRoom: link.fromRoom,
      toRoom: link.toRoom,
      kind: link.kind,
      access: link.access,
      spawn: link.spawn || null
    };
    /* дверь помнит свой переход: узлу это не мешает, а движку и отладке видно */
    if (node.userData && typeof node.userData === 'object') node.userData.exit = exit;
    if (byTag[tag]) { warnings.push('дверь «' + tag + '» объявлена повторно — второй переход пропущен'); return; }
    byTag[tag] = link;
    list.push({ tag, link, node });
  });

  for (const tag of tags) {
    if (byTag[tag]) continue;
    warnings.push('дверь «' + tag + '» без перехода в links — остаётся обычной дверью');
  }

  function linkOf(tag) {
    return byTag[tag] || null;
  }

  function inRange(tag, heroPos) {
    if (!linkOf(tag)) return false;
    if (!heroPos || typeof heroPos !== 'object') return false;
    const hx = num(heroPos.x, null);
    const hz = num(heroPos.z, null);
    if (hx === null || hz === null) return false;
    const node = built.props[tag];
    if (!node || !node.position) return false;
    const point = worldXZ(node);
    return Math.hypot(hx - point.x, hz - point.z) <= radius;
  }

  /* Нажато взаимодействие на двери: если герой в радиусе — отдаём link.
     access — текущий уровень допуска героя (MaskLink), его присылает движок:
     уровень живёт в состоянии игрока, а модуль состояния не читает. Уровня нет
     или он не число — считаем 0. Требование перехода выше уровня — отказ
     { denied, access, text }: комната не меняется, текст — по ключу
     access.denied из assets/data/lang/ru.json. */
  function trigger(tag, heroPos, access) {
    const link = linkOf(tag);
    if (!link) return null;
    if (!inRange(tag, heroPos)) return null;
    const level = num(access, 0);
    const need = num(link.access, 0);
    if (need > level) {
      return { denied: true, access: need, text: t(ACCESS_DENIED_KEY, { n: need }) };
    }
    onEnterRoom({ roomId: link.toRoom, spawn: link.spawn });
    return link;
  }

  return { roomId, radius, list, warnings, linkOf, inRange, trigger };
}

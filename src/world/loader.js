/* ══════════════════════════════════════════════════════════════════════════
   src/world/loader.js · читатель данных мира: модули, комнаты, связи.
   Источники: assets/data/world/modules.json (объявление модулей и каталог
   стилей), assets/data/world/<module>.json (комнаты модуля) и
   assets/data/world/links.json (все переходы станции).
   Статически читаются только modules.json и links.json: они малы и нужны
   карте и переходам. Файлы модулей грузятся лениво — loadModule(id) читает
   assets/data/world/<id>.json динамическим import() и держит комнаты в кэше;
   loadWorld() собирает мир из уже прочитанных комнат (без аргументов читает
   все модули — прежняя совместимая форма).
   Ни DOM, ни Three.js, ни геометрии — только данные и валидация.
   Числа прибытия у двери перехода — assets/data/config.json (movement).
   loadWorld(source) по-прежнему принимает готовый источник, остальное — чистое.
   ══════════════════════════════════════════════════════════════════════════ */

import MODULES from '../../assets/data/world/modules.json' with { type: 'json' };
import LINKS_JSON from '../../assets/data/world/links.json' with { type: 'json' };
import CONFIG from '../../assets/data/config.json' with { type: 'json' };

/* ── модули: ленивая загрузка ──────────────────────────────────────────── */
/* Объявленные модули в порядке modules.json — единственный источник имён
   файлов (assets/data/world/<id>.json): посторонний id не прочитается. */
const DECLARED = asArray(MODULES.modules).filter(m => m && isId(m.id)).map(m => m.id);
const DECLARED_SET = new Set(DECLARED);

/* Переходы станции — переменная, а не константа: правка world/links.json из
   редактора (?dev) приходит в игру без перезагрузки страницы (reloadLinks).
   Читают их ensureExits и loadWorld, сборка мира берёт LINKS.links на каждый
   вызов, поэтому подмена таблицы видна сразу. */
let LINKS = LINKS_JSON;

/* Кэш: id модуля → его комнаты (уже собранные записи, см. buildRoom).
   Файл читается один раз, повторный loadModule отдаёт тот же массив. */
const MODULE_ROOMS = new Map();
/* id модуля → обещание чтения: параллельные вызовы ждут одну загрузку */
const MODULE_PENDING = new Map();
/* id модуля → номер перечитывания. Он же query динамического import(): модуль
   браузера кэширует по адресу, и без смены номера повторное чтение вернуло бы
   старую запись. В обычной игре номера нет (адрес файла прежний). */
const MODULE_EPOCH = new Map();

/* Индексы прочитанного: комната по id, модуль комнаты, тег двери → комната */
const ROOM_BY_ID = new Map();
const ROOM_MODULE = new Map();
const TAG_ROOM = new Map();

/* Комнаты прочитанных модулей одним массивом. Список живой: loadModule
   дописывает его в конец, а подписчики (src/data.js, src/world/index.js)
   пересобирают свои таблицы по onRoomsChange. До первой
   загрузки пуст — модуль стартовой комнаты читает ./index.js при монтировании. */
export const ROOMS = [];

const ROOM_LISTENERS = new Set();

/* Подписка на пополнение ROOMS: function (rooms). Возвращает отписку. */
export function onRoomsChange(fn) {
  if (typeof fn !== 'function') return function () {};
  ROOM_LISTENERS.add(fn);
  return function () { ROOM_LISTENERS.delete(fn); };
}

function notifyRooms() {
  for (const fn of ROOM_LISTENERS) {
    try { fn(ROOMS); } catch (err) { console.error('[world] подписчик комнат упал:', err); }
  }
}

/* Один файл модуля: комнаты валидны и объявлены именно этим модулем.
   epoch — номер перечитывания (MODULE_EPOCH): он уходит query адреса, и
   браузер читает файл заново, а не отдаёт закэшированную запись. */
async function readModule(moduleId, epoch) {
  const suffix = epoch ? '?reload=' + epoch : '';
  const file = await import('../../assets/data/world/' + moduleId + '.json' + suffix,
    { with: { type: 'json' } });
  const raw = file && file.default ? file.default : file;
  const rooms = buildRooms(asArray(raw && raw.rooms), DECLARED_SET);
  for (const room of rooms) {
    if (room.module !== moduleId) {
      fail('модуль «' + moduleId + '»', 'комната «' + room.id + '» объявлена в модуле «' + room.module + '»');
    }
  }
  return rooms;
}

/* Повтор тега двери по станции — предупреждение, а не ошибка: первая дверь
   побеждает. Текст один на оба места (indexDoors и buildDoorTags), поэтому
   ленивый мир и полный говорят одинаково и не дублируют строку в warnings. */
const TAG_WARNINGS = [];

function dupTagWarning(warnings, tag, firstRoomId, roomId) {
  const text = 'тег двери «' + tag + '» объявлен дважды: комнаты ' + firstRoomId
    + ' и ' + roomId + '; используется первая';
  if (!warnings.includes(text)) warnings.push(text);
}

/* Тег двери в индекс: тег уникален по станции, первую встречу не перебиваем.
   Повтор попадает в warnings — ровно так же, как в полной сборке
   (buildDoorTags): ленивый режим не молчит и не бросает. */
function indexDoors(room, warnings) {
  for (const object of asArray(room.objects)) {
    if (!object || !DOOR_TYPES.has(object.type) || !isId(object.tag)) continue;
    if (TAG_ROOM.has(object.tag)) {
      dupTagWarning(warnings, object.tag, TAG_ROOM.get(object.tag), room.id);
      continue;
    }
    TAG_ROOM.set(object.tag, room.id);
  }
}

/* Прочитанный модуль кладётся в индексы и в живой список ROOMS один раз.
   Два прохода: сначала весь список проверяется на повторы, потом добавляется.
   fail() бросает посреди списка, и при записи в том же проходе часть комнат
   уже лежала бы в ROOMS/ROOM_BY_ID/TAG_ROOM без MODULE_ROOMS — повторный
   loadModule падал бы на собственной комнате модуля. Теперь ошибка проверки
   не меняет ни один индекс. */
function absorb(moduleId, rooms, epoch) {
  /* модуль перечитан, пока шло чтение (invalidateModule): ответ устарел — в
     индексы он не идёт, иначе комнаты, удалённые из файла, пережили бы сброс */
  if ((MODULE_EPOCH.get(moduleId) || 0) !== epoch) return rooms;
  const batch = new Set();
  for (const room of rooms) {
    if (ROOM_BY_ID.has(room.id)) {
      fail('модуль «' + moduleId + '»', 'комната «' + room.id + '» уже объявлена в модуле «'
        + ROOM_MODULE.get(room.id) + '»');
    }
    if (batch.has(room.id)) {
      fail('модуль «' + moduleId + '»', 'комната «' + room.id + '» объявлена в модуле дважды');
    }
    batch.add(room.id);
  }
  for (const room of rooms) {
    ROOM_BY_ID.set(room.id, room);
    ROOM_MODULE.set(room.id, moduleId);
    indexDoors(room, TAG_WARNINGS);
    ROOMS.push(room);
  }
  MODULE_ROOMS.set(moduleId, rooms);
  notifyRooms();
  return rooms;
}

/**
 * Прочитать модуль станции (assets/data/world/<moduleId>.json) и вернуть его
 * комнаты. Повторный вызов отдаёт закэшированный массив; параллельные вызовы
 * ждут одно чтение. id вне modules.json — ошибка, файла не будет.
 * @param {string} moduleId id модуля из modules.json
 * @returns {Promise<Array<object>>} комнаты модуля (см. buildRoom)
 */
export async function loadModule(moduleId) {
  if (!isId(moduleId)) fail('modules', 'модуль без id');
  const cached = MODULE_ROOMS.get(moduleId);
  if (cached) return cached;
  if (!DECLARED_SET.has(moduleId)) {
    fail('modules', 'модуль «' + moduleId + '» не объявлен в assets/data/world/modules.json');
  }
  let pending = MODULE_PENDING.get(moduleId);
  if (!pending) {
    /* номер перечитывания фиксируется на момент чтения: invalidateModule во
       время загрузки делает этот ответ устаревшим (см. absorb) */
    const epoch = MODULE_EPOCH.get(moduleId) || 0;
    pending = readModule(moduleId, epoch).then(function (rooms) {
      return absorb(moduleId, rooms, epoch);
    });
    MODULE_PENDING.set(moduleId, pending);
    /* неудачное чтение из кэша убирается: следующий вызов пробует файл снова.
       Проверка на свой pending: сброс кэша (invalidateModule) мог уже убрать
       запись, и новое чтение не должно быть стёрто старым отказом. */
    pending.catch(function () {
      if (MODULE_PENDING.get(moduleId) === pending) MODULE_PENDING.delete(moduleId);
    });
  }
  return pending;
}

/**
 * Забыть модуль: его комнаты уходят из индексов, следующий loadModule читает
 * файл заново (?dev: правка world/<module>.json приходит в игру без
 * перезагрузки страницы). Недочитанное чтение модуля отменяется — его ответ
 * в индексы не попадёт (см. absorb). Подписчики ROOMS (src/data.js,
 * src/world/index.js) получают уведомление: карта и индексы соберутся заново
 * с тем, что осталось.
 * @param {string} moduleId id модуля из modules.json
 * @returns {boolean} был ли модуль в памяти (false — сбрасывать нечего)
 */
export function invalidateModule(moduleId) {
  if (!isId(moduleId)) return false;
  const rooms = MODULE_ROOMS.get(moduleId);
  const pending = MODULE_PENDING.has(moduleId);
  if (!rooms && !pending) return false;
  MODULE_EPOCH.set(moduleId, (MODULE_EPOCH.get(moduleId) || 0) + 1);
  MODULE_PENDING.delete(moduleId);       /* недочитанный ответ не переиспользуется */
  MODULE_ROOMS.delete(moduleId);
  const gone = new Set(asArray(rooms).map(function (room) { return room.id; }));
  if (gone.size) {
    for (const roomId of gone) {
      /* комната могла быть уже перечитана другим модулем: чужую запись не
         вынимаем, иначе новый модуль остался бы без неё */
      const room = ROOM_BY_ID.get(roomId);
      ROOM_BY_ID.delete(roomId);
      ROOM_MODULE.delete(roomId);
      if (!room) continue;
      const at = ROOMS.indexOf(room);
      if (at >= 0) ROOMS.splice(at, 1);
    }
    for (const [tag, roomId] of TAG_ROOM) {
      if (gone.has(roomId)) TAG_ROOM.delete(tag);
    }
  }
  notifyRooms();
  return true;
}

/**
 * Перечитать переходы станции (?dev): правка assets/data/world/links.json из
 * редактора уровней применяется без перезагрузки страницы. Мир собирается
 * заново из уже прочитанных модулей (loadWorld), поэтому сборку комнаты после
 * подмены делает вызывающий (world/reloadRoom).
 * @param {{ links?: unknown }} table содержимое links.json
 * @returns {boolean} файл принят (объект с массивом links)
 */
export function reloadLinks(table) {
  if (!table || typeof table !== 'object' || Array.isArray(table)) return false;
  if (!Array.isArray(table.links)) return false;
  LINKS = table;
  return true;
}

/** id прочитанных модулей в порядке modules.json */
export function loadedModules() {
  return DECLARED.filter(moduleId => MODULE_ROOMS.has(moduleId));
}

/** Комната по id из прочитанных; null, если модуль комнаты ещё не прочитан. */
export function findRoom(roomId) {
  if (!isId(roomId)) return null;
  return ROOM_BY_ID.get(roomId) || null;
}

/**
 * Комната по id: уже прочитанная отдаётся сразу, иначе модули читаются по
 * порядку modules.json, пока комната не найдётся. null — такой комнаты нет
 * ни в одном модуле (все объявленные прочитаны).
 * @returns {Promise<object|null>}
 */
export async function ensureRoom(roomId) {
  const cached = findRoom(roomId);
  if (cached) return cached;
  if (!isId(roomId)) return null;
  for (const moduleId of DECLARED) {
    if (MODULE_ROOMS.has(moduleId)) continue;
    await loadModule(moduleId);
    const room = findRoom(roomId);
    if (room) return room;
  }
  return null;
}

/* id комнаты по значению стороны перехода: тег двери либо id комнаты (старая
   форма данных). null — значение не разрешено в прочитанных модулях. */
function roomIdOfSide(value) {
  if (!isId(value)) return null;
  if (TAG_ROOM.has(value)) return TAG_ROOM.get(value);
  return ROOM_BY_ID.has(value) ? value : null;
}

/**
 * Дочитать модули, в которых стоят двери назначения переходов комнаты: без
 * них переход из комнаты не разрешается в комнату. Читаются только нужные
 * модули и никогда — повторно. Возвращает id прочитанных здесь модулей.
 * @param {string} roomId комната, чьи переходы должны быть разрешены
 * @returns {Promise<Array<string>>}
 */
export async function ensureExits(roomId) {
  if (!isId(roomId)) return [];
  const read = [];
  for (;;) {
    let missing = null;
    for (const raw of asArray(LINKS.links)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      if (roomIdOfSide(raw.from) !== roomId) continue;
      if (roomIdOfSide(raw.to)) continue;
      missing = raw.to;
      break;
    }
    if (missing === null) return read;
    let found = false;
    for (const moduleId of DECLARED) {
      if (MODULE_ROOMS.has(moduleId)) continue;
      /* запись до await и только один раз: модуль попадает в отчёт о прочитанном
         ровно одной записью, даже если целей в нём ищут несколько */
      if (!read.includes(moduleId)) read.push(moduleId);
      await loadModule(moduleId);
      if (roomIdOfSide(missing)) { found = true; break; }
    }
    /* цели нет ни в одном модуле: битые данные, переход останется без
       комнаты назначения и попадёт в предупреждения сборки мира */
    if (!found) return read;
  }
}

/* Зазор между дверью назначения и точкой прибытия, м — assets/data/config.json,
   movement.doorArrivalGap (штатный) и movement.doorArrivalGapMin (уменьшенный:
   им пользуются, если штатный зазор выводит за прямоугольник комнаты).
   Чисел в коде нет: нет числа в данных — точка от двери не считается, прибытие
   идёт по spawn самой комнаты (см. getSpawn). */
const ARRIVAL_GAP = num(CONFIG.movement && CONFIG.movement.doorArrivalGap, null);
const ARRIVAL_GAP_MIN = num(CONFIG.movement && CONFIG.movement.doorArrivalGapMin, null);
/* Радиус «дверь в середине помещения», м — movement.doorCentreRadius: дверь
   ближе к центру rect, чем зазор плюс этот радиус, стоит не в стене периметра,
   а во внутренней перегородке (см. doorArrival). Нет числа в данных — правило
   выключено, двери считаются периметровыми. */
const ARRIVAL_CENTRE_RADIUS = num(CONFIG.movement && CONFIG.movement.doorCentreRadius, null);

/* ── служебное ─────────────────────────────────────────────────────────── */
function isId(v) { return typeof v === 'string' && v.trim() !== ''; }

function num(v, dflt) { return typeof v === 'number' && Number.isFinite(v) ? v : dflt; }

function asArray(v) { return Array.isArray(v) ? v : []; }

/* _comment и прочие пояснения — для людей в JSON мира, в игру не попадают */
function strip(raw) {
  const out = {};
  for (const key of Object.keys(raw)) if (!key.startsWith('_')) out[key] = raw[key];
  return out;
}

function fail(at, text) { throw new Error('[world] ' + at + ': ' + text); }

/* поиск по id: массив, Map или карта { id: запись } */
function pick(list, id) {
  if (!isId(id)) return null;
  if (Array.isArray(list)) {
    const hit = list.find(e => e && e.id === id);
    return hit || null;
  }
  if (list && typeof list.get === 'function') return list.get(id) || null;
  if (list && typeof list === 'object') return list[id] || null;
  return null;
}

/* ── модули ────────────────────────────────────────────────────────────── */
/* name — ключ i18n из modules.json (по схеме), title — человекочитаемое имя
   оттуда же (styles), style — описание стиля, palette — пять цветов модуля. */
function buildModules(declared, styles) {
  const catalog = styles && typeof styles === 'object' ? styles : {};
  const list = [];
  const seen = new Set();

  const add = function (id, name) {
    if (seen.has(id)) fail('modules', 'модуль «' + id + '» объявлен повторно');
    seen.add(id);
    const style = catalog[id] && typeof catalog[id] === 'object' ? catalog[id] : {};
    list.push({
      id,
      name: isId(name) ? name : null,
      title: isId(style.name) ? style.name : null,
      style: isId(style.style) ? style.style : null,
      palette: style.palette && typeof style.palette === 'object' ? { ...style.palette } : null
    });
  };

  for (const raw of asArray(declared)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('modules', 'модуль — не объект');
    if (!isId(raw.id)) fail('modules', 'модуль без id');
    add(raw.id, raw.name);
  }
  for (const id of Object.keys(catalog)) {
    if (id.startsWith('_')) continue;
    if (!seen.has(id)) add(id, null);
  }
  return list;
}

/* ── комнаты ───────────────────────────────────────────────────────────── */
function buildObjects(rawList, at) {
  const out = [];
  asArray(rawList).forEach(function (raw, i) {
    const here = at + '.objects[' + i + ']';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(here, 'объект — не объект');
    if (!isId(raw.type)) fail(here, 'объект без поля type' + (isId(raw.id) ? ' (id «' + raw.id + '»)' : ''));
    const position = raw.position && typeof raw.position === 'object' ? raw.position : {};
    out.push({
      ...strip(raw),
      id: isId(raw.id) ? raw.id : null,
      type: raw.type,
      position: { x: num(position.x, 0), y: num(position.y, 0), z: num(position.z, 0) },
      rotation: num(raw.rotation, 0),
      show_if: asArray(raw.show_if)
    });
  });
  return out;
}

/* ── свет комнаты ──────────────────────────────────────────────────────── */
/* Поле light комнаты — двух видов: id старой раскладки (строка, например
   «amber») либо свой свет комнаты блоком { key, strips, ambient, exposure }
   (его читает ./lighting3.js: withRoomLight). Блок нужен движку целиком,
   поэтому объект не отбрасывается и не подменяется null; мусор — null. */
function buildLight(raw) {
  if (isId(raw)) return raw;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  return null;
}

function buildRoom(raw, index, moduleIds) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('rooms[' + index + ']', 'комната — не объект');
  const at = 'rooms[' + index + ']' + (isId(raw.id) ? ' «' + raw.id + '»' : '');
  if (!isId(raw.id)) fail(at, 'комната без id');
  if (!isId(raw.module)) fail(at, 'комната без поля module');
  if (!moduleIds.has(raw.module)) fail(at, 'модуль «' + raw.module + '» не объявлен');

  const rect = raw.rect && typeof raw.rect === 'object' ? raw.rect : {};
  const spawn = raw.spawn && typeof raw.spawn === 'object' ? raw.spawn : {};

  return {
    ...strip(raw),
    id: raw.id,
    module: raw.module,
    rect: { x: num(rect.x, 0), z: num(rect.z, 0), w: num(rect.w, 0), d: num(rect.d, 0) },
    h: num(raw.h, 0),
    floor: isId(raw.floor) ? raw.floor : null,
    light: buildLight(raw.light),
    access: num(raw.access, 0),
    level: num(raw.level, 0),
    spawn: { x: num(spawn.x, num(rect.x, 0)), z: num(spawn.z, num(rect.z, 0)), facing: num(spawn.facing, 0) },
    objects: buildObjects(raw.objects, at),
    npcs: asArray(raw.npcs),
    ambient: asArray(raw.ambient),
    signage: asArray(raw.signage)
  };
}

function buildRooms(rawList, moduleIds) {
  const list = [];
  const seen = new Set();
  asArray(rawList).forEach(function (raw, i) {
    const room = buildRoom(raw, i, moduleIds);
    if (seen.has(room.id)) fail('rooms[' + i + ']', 'комната «' + room.id + '» объявлена повторно');
    seen.add(room.id);
    list.push(room);
  });
  return list;
}

/* ── теги дверей ───────────────────────────────────────────────────────── */
/* Переход адресуется тегом двери, а не id комнаты. Индекс: тег →
   { roomId, tag, position, rotation, kind }; roomId — комната, где стоит дверь,
   rotation — поворот полотна (по нему считается нормаль прибытия, см.
   doorArrival). Тег берётся у объектов типов проёмов (DOOR_TYPES) с полем tag. */
const DOOR_TYPES = new Set(['door', 'airlock', 'lift']);

function buildDoorTags(rooms, warnings) {
  const tags = new Map();
  for (const room of asArray(rooms)) {
    for (const obj of asArray(room.objects)) {
      if (!obj || !DOOR_TYPES.has(obj.type) || !isId(obj.tag)) continue;
      /* повтор — предупреждением, а не ошибкой: индекс уже держит первую дверь,
         и в ленивом мире (indexDoors) поведение то же самое */
      if (tags.has(obj.tag)) {
        dupTagWarning(warnings, obj.tag, tags.get(obj.tag).roomId, room.id);
        continue;
      }
      const position = obj.position && typeof obj.position === 'object' ? obj.position : {};
      tags.set(obj.tag, {
        roomId: room.id,
        tag: obj.tag,
        position: { x: num(position.x, 0), z: num(position.z, 0) },
        rotation: num(obj.rotation, 0),
        kind: obj.type
      });
    }
  }
  return tags;
}

/* ── связи ─────────────────────────────────────────────────────────────── */
/* Точка внутри прямоугольника комнаты; грани включаются — точка на грани это
   ещё комната, а стена за ней уже нет. */
function insideRect(rect, x, z) {
  const hw = num(rect.w, 0) / 2;
  const hd = num(rect.d, 0) / 2;
  if (!(hw > 0) || !(hd > 0)) return false;
  return Math.abs(x - num(rect.x, 0)) <= hw && Math.abs(z - num(rect.z, 0)) <= hd;
}

/* Точка прибытия у двери назначения: зазор внутрь комнаты строго по нормали
   полотна, лицом от двери: { x: door.x + nx * gap, z: door.z + nz * gap, facing },
   где (nx, nz) — единичный вектор нормали. Поперёк оси двери смещения нет:
   координата вдоль полотна берётся из данных как есть, поэтому герой встаёт на
   ось двери, а не сбоку.
   Нормаль — ось двери по её rotation; rotation.y у героя и у полотна считается
   одинаково (facing === rotation.y), поэтому 0 → +Z, π/2 → +X, π → −Z, −π/2 → −X.
   Внутрь комнаты ведёт тот знак оси, что смотрит на центр rect: полотно стоит в
   стене, и при одной и той же rotation 0 у main_door (стена +Z) ось смотрит из
   комнаты, а у corridor_door (стена −Z) — в комнату. Сторона выбирается один
   раз и не переворачивается: если точка на зазоре ARRIVAL_GAP вышла за rect,
   зазор уменьшается до ARRIVAL_GAP_MIN той же стороной (тесная комната), а
   точка на уменьшенном зазоре тоже вне комнаты — двери в ней нет, возвращаем
   null: точка по ней не считается.
   Нормаль к центру rect верна только для двери у периметра. Дверь во внутренней
   перегородке стоит в середине помещения: расстояние от неё до центра меньше
   зазора плюс ARRIVAL_CENTRE_RADIUS (movement.doorCentreRadius), и «сторона к
   центру» там ничего не значит — центр рядом в любую сторону. Для такой двери
   точка ставится перед ней по её повороту: (sin, cos) rotation и есть «вперёд»
   полотна (facing === rotation.y). Зазоры те же; точка по повороту вне rect —
   правило не сработало, считаем дверь периметровой, как выше.
   null также, если нет двери, комнаты или зазора в данных. */
function doorArrival(door, room) {
  if (!door || !room || !(ARRIVAL_GAP > 0)) return null;
  const rect = room.rect && typeof room.rect === 'object' ? room.rect : null;
  if (!rect) return null;
  const position = door.position && typeof door.position === 'object' ? door.position : {};
  const x0 = num(position.x, 0);
  const z0 = num(position.z, 0);
  const angle = num(door.rotation, 0);
  const ax = Math.sin(angle);
  const az = Math.cos(angle);
  const cx = num(rect.x, 0);
  const cz = num(rect.z, 0);
  /* зазоры по порядку: штатный, затем уменьшенный — той же стороной */
  const gaps = ARRIVAL_GAP_MIN > 0 && ARRIVAL_GAP_MIN < ARRIVAL_GAP
    ? [ARRIVAL_GAP, ARRIVAL_GAP_MIN]
    : [ARRIVAL_GAP];
  /* дверь во внутренней перегородке: точка перед полотном по его повороту */
  if (ARRIVAL_CENTRE_RADIUS > 0 && insideRect(rect, x0, z0)
    && Math.hypot(cx - x0, cz - z0) < ARRIVAL_GAP + ARRIVAL_CENTRE_RADIUS) {
    for (const gap of gaps) {
      const x = x0 + ax * gap;
      const z = z0 + az * gap;
      if (!insideRect(rect, x, z)) continue;
      return { x, z, facing: Math.atan2(ax, az) };
    }
  }
  /* дверь у периметра: знак нормали — к центру комнаты */
  const toCentre = (cx - x0) * ax + (cz - z0) * az;
  const sign = toCentre < 0 ? -1 : 1;
  const nx = ax * sign;
  const nz = az * sign;
  for (const gap of gaps) {
    const x = x0 + nx * gap;
    const z = z0 + nz * gap;
    if (!insideRect(rect, x, z)) continue;
    return { x, z, facing: Math.atan2(nx, nz) };
  }
  return null;
}

/* spawn — точка прибытия в целевой комнате: { x, z, facing }. Явная точка из
   данных главнее расчётной; без неё точка считается от двери назначения
   (doorArrival), а если её не из чего считать — null, и прибытие берёт spawn
   комнаты (getSpawn: spawn комнаты, иначе центр rect). */
function buildLinkSpawn(raw, at) {
  if (raw.spawn === undefined || raw.spawn === null) return null;
  const here = at + '.spawn';
  if (typeof raw.spawn !== 'object' || Array.isArray(raw.spawn)) fail(here, 'точка прибытия — не объект');
  return {
    x: num(raw.spawn.x, 0),
    z: num(raw.spawn.z, 0),
    facing: num(raw.spawn.facing, 0)
  };
}

/* Сторона перехода: from/to — тег двери (новая форма) либо id комнаты
   (старая форма, оставлена ради прежних данных). Тег проверяется первым:
   если значение совпало и с тегом, и с id комнаты, побеждает дверь.
   Ленивый мир: дверь цели может быть в ещё не прочитанном модуле. Тогда
   строгий режим (весь мир в памяти) — ошибка данных, как раньше, а ленивый —
   сторона остаётся без комнаты и переход попадает в warnings: цель разрешает
   ensureExits/ensureRoom до сборки комнаты, а здесь только сборка мира. */
function resolveSide(at, field, value, roomIds, doorTags, strict, warnings) {
  const door = doorTags.get(value);
  if (door) return { roomId: door.roomId, door: { ...door } };
  if (roomIds.has(value)) return { roomId: value, door: null };
  if (strict) {
    fail(at, 'поле ' + field + ' «' + value + '» не найдено: нет двери с таким тегом ' +
      '(type door|airlock|lift, поле tag в objects[]) и нет комнаты с таким id');
  }
  warnings.push(at + ': поле ' + field + ' «' + value
    + '» — нет в прочитанных модулях, переход остался без комнаты назначения');
  return { roomId: null, door: null };
}

/* kind по умолчанию 'door', access — уровень MaskLink, 0 = открыто.
   fromRoom/toRoom — комнаты, где стоят двери с тегами from/to; они же
   разрешённые id в старой форме. fromDoor/toDoor — запись индекса тегов
   либо null. Сам from/to остаётся как в данных.
   spawn — явный из данных, иначе точка у двери назначения в целевой комнате,
   иначе null (прибытие по spawn комнаты).
   strict — весь мир в памяти: неразрешённая сторона это ошибка данных. Иначе
   (ленивый мир) неразрешённая сторона остаётся null, а переход попадает в
   warnings: см. resolveSide. */
function buildLinks(rawList, rooms, doorTags, strict, warnings) {
  const byId = new Map();
  for (const room of asArray(rooms)) byId.set(room.id, room);
  const roomIds = new Set(byId.keys());
  const list = [];
  asArray(rawList).forEach(function (raw, i) {
    const at = 'links[' + i + ']';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail(at, 'переход — не объект');
    if (!isId(raw.from)) fail(at, 'переход без поля from');
    if (!isId(raw.to)) fail(at, 'переход без поля to');
    const from = resolveSide(at, 'from', raw.from, roomIds, doorTags, strict, warnings);
    const to = resolveSide(at, 'to', raw.to, roomIds, doorTags, strict, warnings);
    const declared = buildLinkSpawn(raw, at);
    list.push({
      from: raw.from,
      to: raw.to,
      fromRoom: from.roomId,
      toRoom: to.roomId,
      fromDoor: from.door,
      toDoor: to.door,
      kind: isId(raw.kind) ? raw.kind : 'door',
      access: num(raw.access, 0),
      /* ручной spawn главнее: точка у двери считается только без него */
      spawn: declared || doorArrival(to.door, byId.get(to.roomId)) || null
    });
  });
  return list;
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/* Сборка мира из уже имеющихся записей: modules — объявление модулей и
   каталог стилей, rooms — комнаты, links — переходы. Файлов не читает.
   extraWarnings — предупреждения, найденные при чтении модулей (повтор тега
   двери, TAG_WARNINGS): они принадлежат станции, поэтому подмешиваются только
   на пути чтения; сборка из готового источника их не берёт. Текст повтора
   одинаковый, поэтому одна и та же находка не дублируется. */
function buildWorld(src, strict, extraWarnings) {
  const modules = buildModules(src.modules, src.styles);
  const moduleIds = new Set(modules.map(m => m.id));
  const rooms = buildRooms(src.rooms, moduleIds);
  const warnings = [];
  const doorTags = buildDoorTags(rooms, warnings);
  const links = buildLinks(src.links, rooms, doorTags, strict, warnings);
  for (const text of asArray(extraWarnings)) {
    if (!warnings.includes(text)) warnings.push(text);
  }
  return { modules, rooms, links, warnings };
}

/**
 * Собирает мир из прочитанных модулей. Бросает Error с понятным текстом на
 * битых данных.
 * Формы вызова:
 *   loadWorld() — прочитать ВСЕ модули станции и собрать полный мир (прежняя
 *     совместимая форма);
 *   loadWorld({ modules: ['arrival', ...] }) — дочитать перечисленные модули и
 *     собрать мир из всех уже прочитанных комнат (карта и переходы видят
 *     всё, что в памяти);
 *   loadWorld(source) с готовым { modules, styles, rooms, links } — собрать
 *     без чтения файлов (проверки и тесты).
 * Проверка переходов строгая только на полном мире: в ленивом мире дверь
 * цели может быть в ещё не прочитанном модуле — такой переход остаётся без
 * комнаты и попадает в поле warnings.
 * @param {{ modules?: unknown, styles?: unknown, rooms?: unknown, links?: unknown }|{ modules?: string[] }} [source]
 * @returns {Promise<{ modules: Array<object>, rooms: Array<object>, links: Array<object>, warnings: Array<string> }>}
 */
export async function loadWorld(source) {
  const opts = source && typeof source === 'object' && !Array.isArray(source) ? source : null;
  if (opts && Array.isArray(opts.rooms)) {
    return buildWorld({
      modules: opts.modules,
      styles: opts.styles,
      rooms: opts.rooms,
      links: Array.isArray(opts.links) ? opts.links : LINKS.links
    }, true);
  }
  /* какие модули читать: перечисленные либо все объявленные */
  const wanted = opts && Array.isArray(opts.modules) ? opts.modules.filter(isId) : DECLARED.slice();
  for (const moduleId of wanted) {
    if (!DECLARED_SET.has(moduleId)) {
      fail('modules', 'модуль «' + moduleId + '» не объявлен в assets/data/world/modules.json');
    }
  }
  const missing = wanted.filter(moduleId => !MODULE_ROOMS.has(moduleId));
  if (missing.length) await Promise.all(missing.map(loadModule));

  const full = DECLARED.every(moduleId => MODULE_ROOMS.has(moduleId));
  return buildWorld({
    modules: MODULES.modules,
    styles: MODULES.styles,
    rooms: ROOMS.slice(),
    links: LINKS.links
  }, full, TAG_WARNINGS);
}

/**
 * Комната по id; null, если такой нет. rooms — массив, Map или карта по id.
 * @returns {object|null}
 */
export function getRoom(rooms, id) {
  const room = pick(rooms, id);
  return room && typeof room === 'object' ? room : null;
}

/* ── палубы ────────────────────────────────────────────────────────────── */
/* Палуба комнаты — поле level (без него 0). У каждой палубы свой уровень в
   мире: y = level × высота этажа, поэтому комната палубы −1 стоит под нулевой,
   и герой, приехавший туда, оказывается на полу своей палубы, а не на нулевой.
   Отдельного поля «высота этажа» в данных нет — ею служит высота самой комнаты
   (room.h): этаж и есть высота помещений на нём. Высоты у комнаты нет — палуба
   не смещается (y = 0), и прибытие просто остаётся внутри её прямоугольника.
   Знак берётся из level как есть: −1 — ниже, +1 — выше. */
export function deckY(room) {
  if (!room || typeof room !== 'object') return 0;
  const h = num(room.h, 0);
  const level = num(room.level, 0);
  return h > 0 ? level * h : 0;
}

/**
 * Точка появления: spawn комнаты, иначе центр rect; facing — 0, level — палуба
 * комнаты, y — уровень этой палубы в мире (см. deckY).
 * @returns {{ x: number, z: number, facing: number, level: number, y: number }|null}
 */
export function getSpawn(room) {
  if (!room || typeof room !== 'object') return null;
  const spawn = room.spawn && typeof room.spawn === 'object' ? room.spawn : {};
  const rect = room.rect && typeof room.rect === 'object' ? room.rect : {};
  return {
    x: num(spawn.x, num(rect.x, 0)),
    z: num(spawn.z, num(rect.z, 0)),
    facing: num(spawn.facing, 0),
    level: num(room.level, 0),
    y: deckY(room)
  };
}

/**
 * Переходы из комнаты: у перехода комната выхода (fromRoom) === roomId, то
 * есть комната, где стоит дверь с тегом from. Для старых данных без fromRoom
 * работает прежнее правило from === roomId. Каждый переход — копией.
 * @returns {Array<{ from: string, to: string, fromRoom: string|null,
 *   toRoom: string|null, fromDoor: object|null, toDoor: object|null,
 *   kind: string, access: number, spawn: { x: number, z: number, facing: number }|null }>}
 */
export function getExits(links, roomId) {
  if (!isId(roomId)) return [];
  return asArray(links)
    .filter(link => link && (isId(link.fromRoom) ? link.fromRoom === roomId : link.from === roomId))
    .map(link => ({ ...link }));
}

/**
 * Палитра модуля { metal, panel, accent, light, grime }; null, если модуля нет.
 * @returns {Object<string, string>|null}
 */
export function getPalette(modules, moduleId) {
  const module = pick(modules, moduleId);
  return module && module.palette && typeof module.palette === 'object' ? module.palette : null;
}

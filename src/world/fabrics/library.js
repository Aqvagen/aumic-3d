/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/library.js · фабрика объекта из библиотеки определений.
   Библиотека — assets/data/props-library.json, объект «id определения →
   определение»:
     { "table_metal": { "name": "Металлический стол",
                        "tags": ["мебель", "стол"],
                        "source": { "type": "glb", "url": "...", "scale": 1 } } }
   Объект комнаты ссылается на определение полем kind:
     { "type": "library", "kind": "table_metal", "position": {…} }  (./builder.js)
   Два вида источника — по одному существующему фабричному пути, своей
   геометрии здесь нет:
     json — parts собираются createPrimitive (./primitives.js) как boxes;
     glb  — файл грузится createGlb (./glb.js), готовность и ошибка — в
            group.userData.glb.ready, как у типа «glb».
   Третий вид — js, код из assets/props-code/*.js (./jscode.js): он
   асинхронный, поэтому собран здесь не бывает. Определение с source.type «js»
   эту фабрику возвращает null, а собирает её билдер веткой source.type «js»
   сразу после чтения sourceOf() — так объект встаёт в сцену синхронно, как
   прочие, и коллайдер ему считают там же.
   Ключи определения с «_» (например «_comment») — пояснения, определениями
   не считаются: id с «_» не ищется. Неизвестный id и битая запись (не объект)
   — null: билдер предупредит и пропустит объект.
   Определение найдено, а source битый — ошибка с настоящей причиной, а не
   null: «нет определения» и «определение есть, но неверное» — разные поломки,
   и вторая обязана звучать в консоли адресно (тип источника, id). Сюда
   относятся: source не объект, пустой или не строковый type, незнакомый type
   (например «GLB» вместо «glb»). Ошибка данных внутри известного типа (пустой
   parts, нет url, scale ≤ 0) пробрасывается так же — билдер ловит её в
   try/catch общей ветки и показывает.
   Имя и теги определения — в userData двумя парами: как в данных и
   переведённые. libraryTitle/libraryTagsRaw — строка и массив из
   props-library.json, libraryName — t(имя): его берёт UI, libraryTagsRaw —
   сырой список тегов (перевод тегов не заводится).
   Ни чисел, ни цветов: всё из определения и палитры модуля.
   ══════════════════════════════════════════════════════════════════════════ */

import { createPrimitive } from './primitives.js';
import { createGlb } from './glb.js';
import { t } from '../../i18n.js';

/* тип источника → ветка сборки; «js» собирает билдер, прочее — не определение */
const SOURCE_JSON = 'json';
const SOURCE_GLB = 'glb';
const SOURCE_JS = 'js';

/* ── служебное ─────────────────────────────────────────────────────────── */
function isId(v) { return typeof v === 'string' && v.trim() !== ''; }

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/* определение по id: библиотека — объект «id → определение», ключи «_…» не
   определения. Карта и массив тоже принимаются: библиотеку можно собрать в
   памяти (tests/*) и не зависеть от файла. */
function definitionOf(libId, lib) {
  if (!isId(libId)) return null;
  const id = libId.trim();
  if (Array.isArray(lib)) {
    const hit = lib.find(function (e) { return isPlainObject(e) && e.id === id; });
    return isPlainObject(hit) ? hit : null;
  }
  if (lib && typeof lib.get === 'function') {
    const hit = lib.get(id);
    return isPlainObject(hit) ? hit : null;
  }
  if (!isPlainObject(lib)) return null;
  if (id.startsWith('_')) return null;
  if (!Object.prototype.hasOwnProperty.call(lib, id)) return null;
  const hit = lib[id];
  return isPlainObject(hit) ? hit : null;
}

/* палитра нужна фабрике коробок: без цвета у части палитра — единственный
   запасной цвет, поэтому проверяется так же, как в прочих фабриках. */

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Источник определения: source из записи библиотеки либо null.
 * Нужен билдеру: по source.type «js» он выбирает асинхронную сборку
 * (./jscode.js), всё остальное отдаёт createFromLibrary ниже.
 * @param {string} libId id определения — поле kind объекта
 * @param {Object<string, object>|Map|Array} lib библиотека определений
 * @returns {{ type?: string, parts?: Array, url?: string, file?: string }|null}
 */
export function sourceOf(libId, lib) {
  const def = definitionOf(libId, lib);
  return def && isPlainObject(def.source) ? def.source : null;
}
/**
 * Собирает объект по определению библиотеки. Низ узла на y = 0, центр — на
 * (0, 0): место в комнате ставит билдер, как у всех фабрик.
 * @param {string} libId id определения — поле kind объекта в данных
 * @param {Object<string, object>|Map|Array} lib библиотека определений
 * @param {{ palette?: object }} [ctx] палитра модуля: фабрики коробок и glb
 *   берут Three.js сами, поэтому модуль в контексте не нужен
 * @returns {object|null} THREE.Group собранного объекта; null — определения
 *   нет или source.type «js» (у него своя ветка билдера: см. sourceOf выше).
 * @throws {Error} определение найдено, а source битый: нет поля source, пустой
 *   или незнакомый type, ошибка данных внутри типа (пустой parts, нет url,
 *   scale ≤ 0) — причина названа в тексте, id определения тоже
 */
export function createFromLibrary(libId, lib, ctx) {
  const context = isPlainObject(ctx) ? ctx : {};

  const def = definitionOf(libId, lib);
  if (!def) return null;
  const id = typeof libId === 'string' ? libId.trim() : '';
  const palette = isPlainObject(context.palette) ? context.palette : null;
  /* Определение есть — дальше любая поломка source это ошибка, а не «нет
     определения»: молчаливый null скрывал опечатку вроде «GLB» вместо «glb». */
  if (!isPlainObject(def.source)) {
    throw new Error('[library] определение «' + id + '»: нет поля source (объект с type)');
  }
  const source = def.source;
  const type = typeof source.type === 'string' ? source.type.trim() : '';
  if (type === '') {
    throw new Error('[library] определение «' + id + '»: у source нет строкового type');
  }

  let node = null;
  if (type === SOURCE_JSON) {
    /* parts — те же коробки, что boxes у типа primitive: одна геометрия на
       объект, цвета частей из определения, без цвета — metal палитры */
    const parts = Array.isArray(source.parts) ? source.parts : [];
    node = createPrimitive({ boxes: parts, palette });
  } else if (type === SOURCE_GLB) {
    /* url и scale — из определения; масштаб проверяет сама фабрика glb.
       Наружу идёт группа: описание с микшером и клипами фабрика вешает на
       group.userData.glb, оттуда его берут ./builder.js и анимации. */
    node = createGlb(id, { url: source.url, palette: palette, scale: source.scale }).group;
  } else if (type === SOURCE_JS) {
    /* js — асинхронный код: собирает билдер (./jscode.js), здесь null —
       это не битая запись, а другой путь сборки */
    return null;
  } else {
    throw new Error('[library] определение «' + id + '»: незнакомый source.type «' + type
      + '» (ждали «' + SOURCE_JSON + '», «' + SOURCE_GLB + '» или «' + SOURCE_JS + '»)');
  }

  node.name = 'library:' + id;
  /* id определения виден на узле: по нему отчёт и редактор отличают объекты
     библиотеки от собранных вручную */
  node.userData.libraryId = id;
  if (isId(def.name)) {
    /* как в данных и переведённое: t() на не-ключе даёт null (i18n: нет ключа —
       не поломка), тогда остаётся строка из props-library.json */
    node.userData.libraryTitle = def.name;
    node.userData.libraryName = t(def.name) || def.name;
  }
  if (Array.isArray(def.tags)) node.userData.libraryTagsRaw = def.tags.slice();
  return node;
}

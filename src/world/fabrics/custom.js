/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/custom.js · реестр фабрик, описанных своим JS-кодом.
   Объект в данных: { type: 'custom', kind: '<имя фабрики>', params: {...} }.
   Фабрика — (ctx) => THREE.Group, где ctx = { THREE, params, palette }:
     params  — поле params объекта из данных (размеры, цвета);
     palette — палитра модуля, чтобы свой объект жил в стиле комнаты.
   Где писать фабрики: ./custom-core.js — его registerAll(registerCustom)
   вызывает ./builder.js один раз при загрузке модуля.
   Ни чисел, ни цветов здесь нет: всё приходит из params и палитры.
   Габарит группы считает ./builder.js (Box3 собранного узла → коллайдер).
   ══════════════════════════════════════════════════════════════════════════ */

/* имя kind → фабрика (ctx) => THREE.Group */
const REGISTRY = new Map();

/* ── служебное ─────────────────────────────────────────────────────────── */
function nameOf(kind) {
  return typeof kind === 'string' ? kind.trim() : '';
}

/**
 * Регистрирует фабрику по имени. Повторная регистрация того же kind
 * заменяет прежнюю: это позволяет переопределять образцы из ./custom-core.js.
 * @param {string} kind имя фабрики, оно же поле kind объекта в данных
 * @param {(ctx: { THREE: object, params: object, palette: object|null }) => object} factory
 * @returns {void}
 */
export function registerCustom(kind, factory) {
  const name = nameOf(kind);
  if (!name) throw new Error('[custom] имя kind — непустая строка');
  if (typeof factory !== 'function') throw new Error('[custom] фабрика «' + name + '» — не функция');
  REGISTRY.set(name, factory);
}

/**
 * Собирает объект зарегистрированной фабрикой.
 * @param {string} kind имя фабрики из поля kind объекта
 * @param {object} [params] поле params объекта (копия: фабрика не правит данные)
 * @param {object} THREE модуль Three.js
 * @param {object} [palette] палитра модуля; без неё ctx.palette === null
 * @returns {object|null} Object3D (обычно THREE.Group); null — kind не зарегистрирован
 */
export function createCustom(kind, params, THREE, palette) {
  const name = nameOf(kind);
  const factory = name ? REGISTRY.get(name) : undefined;
  /* неизвестный kind — не ошибка: билдер сам предупредит и пропустит объект */
  if (!factory) return null;
  if (!THREE || typeof THREE.Group !== 'function') throw new Error('[custom] не передан модуль THREE');

  const ctx = {
    THREE,
    params: params && typeof params === 'object' ? { ...params } : {},
    palette: palette && typeof palette === 'object' ? palette : null
  };
  const node = factory(ctx);
  if (node === undefined || node === null) return null;
  if (typeof node !== 'object' || node.isObject3D !== true) {
    throw new Error('[custom] фабрика «' + name + '» вернула не THREE.Group');
  }
  return node;
}

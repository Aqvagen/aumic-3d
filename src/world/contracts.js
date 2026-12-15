/* ══════════════════════════════════════════════════════════════════════════
   src/world/contracts.js · контракты между сборкой комнаты и данными.
   Один ключ объекта — одно правило на весь мир: props сборки (./builder.js),
   плоский индекс PROPS (src/data.js) и данные для интерактивных объектов
   (./builder.js: interactiveData) обязаны называть объект одинаково, иначе
   объект с одним и тем же полем оказывается в одной таблице под одним ключом,
   а в другой — под другим (или не попадает вовсе).
   Модуль без зависимостей специально: его читают и src/world, и src/data.js,
   поэтому ни THREE, ни данных, ни загрузчика мира здесь быть не может.
   ══════════════════════════════════════════════════════════════════════════ */

/* строка-идентификатор: непустая после trim */
function isId(value) { return typeof value === 'string' && value.trim() !== ''; }

/**
 * Ключ объекта в props, в PROPS и в данных комнаты. Приоритет полей:
 * id → tag → type#index. Последнее правило — для безымянного объекта: место
 * в room.objects и есть его имя, поэтому index обязателен, когда у объекта нет
 * ни id, ни tag. Без индекса ключ берётся с нулём: ключ не бывает пустым.
 * @param {object} object запись объекта из room.objects
 * @param {number} [index] место объекта в room.objects (для «type#index»)
 * @returns {string} непустой ключ; у объекта без type — «object#<index>»
 */
export function keyOf(object, index) {
  const source = object && typeof object === 'object' ? object : {};
  if (isId(source.id)) return source.id.trim();
  if (isId(source.tag)) return source.tag.trim();
  const type = isId(source.type) ? source.type.trim() : 'object';
  const at = Number.isInteger(index) && index >= 0 ? index : 0;
  return type + '#' + at;
}

/* ══════════════════════════════════════════════════════════════════════════
   src/core/state.js · контейнер состояния.
   Одно место, где живёт игровое состояние. Читают его через getState(),
   меняют через patchState/setState — тогда stateBus сообщает, какие ключи
   корня изменились. На этих событиях и держится кооп: сервер присылает
   намерения и снимки состояния, клиент подписывается на «change».
   Корень — обычный объект, поэтому чтения остаются бесплатными: getState()
   отдаёт тот же объект, вложенные поля правятся как раньше.
   ══════════════════════════════════════════════════════════════════════════ */

const handlers = new Map();

/** Шина изменений состояния: emit('change', key) и emit('reset', state). */
export const stateBus = {
  on(evt, fn) {
    if (typeof fn !== 'function') return () => {};
    if (!handlers.has(evt)) handlers.set(evt, new Set());
    handlers.get(evt).add(fn);
    return () => stateBus.off(evt, fn);
  },
  off(evt, fn) { handlers.get(evt)?.delete(fn); },
  emit(evt, payload) {
    handlers.get(evt)?.forEach(fn => { try { fn(payload); } catch (e) { console.error('[state]', evt, e); } });
  }
};

let root = null;

/* снимок корня на один уровень вглубь: этого хватает, чтобы увидеть
   правку State.player.hp или новый State.flags[x], не сравнивая всё дерево */
function snapshot(state) {
  const map = new Map();
  for (const key of Object.keys(state)) {
    const value = state[key];
    map.set(key, value && typeof value === 'object' && !Array.isArray(value) ? { ...value } : value);
  }
  return map;
}

function sameShallow(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every(key => Object.is(a[key], b[key]));
}

/* какие ключи корня изменились между снимками */
function diff(before, after) {
  const changed = [];
  const keys = new Set([...before.keys(), ...after.keys()]);
  for (const key of keys) {
    if (!sameShallow(before.get(key), after.get(key))) changed.push(key);
  }
  return changed;
}

/**
 * Инициализировать состояние. Корень создаётся один раз: setState и Game.newGame
 * меняют содержимое того же объекта, поэтому ссылки на getState() не устаревают
 * (на этом стоит прокси State и подписчики коопа).
 * @param {object} [initial] начальные поля корня
 * @returns {object} живой объект состояния
 */
export function createState(initial = {}) {
  if (root === null) root = {};
  for (const key of Object.keys(root)) delete root[key];
  if (initial && typeof initial === 'object') Object.assign(root, initial);
  return root;
}

/** Текущее состояние (тот же объект, что вернул createState). */
export function getState() {
  if (root === null) root = {};
  return root;
}

/**
 * Заменить всё состояние целиком (загрузка сейва, снимок от сервера).
 * Содержимое корня меняется на месте, ссылка на корень сохраняется.
 * @param {object} next новое состояние
 * @returns {object} живой объект состояния
 */
export function setState(next) {
  const state = getState();
  const before = snapshot(state);
  for (const key of Object.keys(state)) delete state[key];
  if (next && typeof next === 'object') Object.assign(state, next);
  for (const key of diff(before, snapshot(state))) stateBus.emit('change', key);
  stateBus.emit('reset', state);
  return state;
}

/**
 * Изменить состояние на месте. fn(state) получает живой корень и правит его;
 * после возврата stateBus получает 'change' по каждому изменённому ключу.
 * @param {(state: object) => any} fn правка состояния
 * @returns {any} что вернул fn, иначе само состояние
 */
export function patchState(fn) {
  const state = getState();
  if (typeof fn !== 'function') return state;
  const before = snapshot(state);
  const out = fn(state);
  for (const key of diff(before, snapshot(state))) stateBus.emit('change', key);
  return out === undefined ? state : out;
}

/**
 * Прокси над контейнером: State.inv, State.player читаются и пишутся как
 * раньше, но запись проходит через patchState и даёт событие изменения.
 * Ссылка на корень стабильна, поэтому прокси не устаревает при setState.
 * @returns {Proxy} обёртка, которую src/core.js отдаёт как State
 */
export function createStateProxy() {
  const target = getState();
  return new Proxy(target, {
    set(_t, key, value) { patchState(state => { state[key] = value; }); return true; },
    deleteProperty(_t, key) { patchState(state => { delete state[key]; }); return true; }
  });
}

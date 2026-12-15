/* ══════════════════════════════════════════════════════════════════════════
   src/core/intents.js · намерения.
   Действие игрока описывается намерением, а не прямой правкой State:
   «поговорить», «применить предмет», «взять наряд». Намерение проверяет
   правила (жив ли герой, есть ли предмет, открыт ли доступ) и возвращает
   {ok, error, events}. Клиент коопа шлёт намерение как есть, мир применяет
   его у себя и рассылает вернувшиеся события — поэтому правила живут в одном
   месте, а не в двух экземплярах игры.
   ══════════════════════════════════════════════════════════════════════════ */

import { stateBus } from './state.js';

const handlers = new Map();

/**
 * Зарегистрировать обработчик намерения. Повторная регистрация того же имени
 * заменяет обработчик: реестр — единственный источник правды.
 * @param {string} name имя намерения (talk, useItem, questStart …)
 * @param {(payload: object, ctx: object) => {ok?: boolean, error?: string, events?: object[], result?: any}} handler
 * @returns {() => void} снять регистрацию
 */
export function registerIntent(name, handler) {
  if (typeof name !== 'string' || !name || typeof handler !== 'function') return () => {};
  handlers.set(name, handler);
  return () => { if (handlers.get(name) === handler) handlers.delete(name); };
}

/** Есть ли такой обработчик. */
export function hasIntent(name) { return handlers.has(name); }

/** Все зарегистрированные имена намерений. */
export function listIntents() { return [...handlers.keys()]; }

/**
 * Применить намерение: обработчик проверяет правила и меняет состояние.
 * Ошибка обработчика не роняет игру — она возвращается в error, как и отказ
 * по правилам. События возвращаются клиенту, рассылает их dispatch.
 * @param {string} name имя намерения
 * @param {object} [payload] параметры намерения
 * @param {object} [ctx] контекст вызывающего (кто, откуда)
 * @returns {{ok: boolean, error: string|null, events: object[], result: any}}
 */
export function applyIntent(name, payload = {}, ctx = {}) {
  const handler = handlers.get(name);
  if (!handler) return { ok: false, error: 'unknown_intent:' + name, events: [], result: null };
  let out;
  try { out = handler(payload || {}, ctx || {}) || {}; }
  catch (e) { return { ok: false, error: (e && e.message) || String(e), events: [], result: null }; }
  const events = Array.isArray(out.events) ? out.events.filter(Boolean) : [];
  if (out.ok === false) return { ok: false, error: out.error || 'denied', events, result: out.result ?? null };
  return { ok: true, error: null, events, result: 'result' in out ? out.result : out };
}

/**
 * Точка входа клиента: применить намерение и разослать его события.
 * Событие — {type, payload}; без type уходит как 'event'. Шина — stateBus.
 * @param {{name?: string, intent?: string, payload?: object, ctx?: object}|string} intent
 * @returns {{ok: boolean, error: string|null, events: object[], result: any}}
 */
export function dispatch(intent) {
  const msg = typeof intent === 'string' ? { name: intent } : (intent || {});
  const name = msg.name || msg.intent || '';
  const res = applyIntent(name, msg.payload || {}, msg.ctx || {});
  for (const ev of res.events) {
    const type = ev && typeof ev === 'object' && ev.type ? ev.type : 'event';
    const payload = ev && typeof ev === 'object' && 'payload' in ev ? ev.payload : ev;
    stateBus.emit(type, payload);
  }
  stateBus.emit('intent', { name, ok: res.ok, error: res.error, payload: msg.payload || {} });
  return res;
}

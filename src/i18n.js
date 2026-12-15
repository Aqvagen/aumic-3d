/* ══════════════════════════════════════════════════════════════════════════
   src/i18n.js · слой текста
   Все видимые строки живут в assets/data/lang/ru.json (AGENTS.md: числа и текст
   в данных, не в коде). Код обращается по ключу: t('quest.tab_active').

   t(key)            → строка по ключу
   t(key, {n: 3})    → подстановка {n} в строку
   нет ключа         → null, без предупреждения: отсутствие ключа — не поломка
                       слоя, ключи в ru.json появляются позже правок данных,
                       и предупреждение на каждый такой ключ заливает консоль
   нет словаря языка → предупреждение: это настоящая ошибка (языка нет)

   ВАЖНО: t() возвращает plain text, не HTML. Строку из словаря нельзя
   вставлять в разметку через innerHTML: в тексте могут оказаться «<» и «&»,
   и они станут тегами. Для вставки в разметку использовать textContent,
   не innerHTML.
   ══════════════════════════════════════════════════════════════════════════ */
import ru from '../assets/data/lang/ru.json' with { type: 'json' };

const LANGS = { ru };
let lang = 'ru';

export function setLang(code) {
  if (LANGS[code]) { lang = code; return lang; }
  /* запрошен язык, файла которого нет: это настоящая ошибка данных, не ключ */
  console.warn('[i18n] нет языка:', code);
  return lang;
}

export function getLang() {
  return lang;
}

/* Возвращает plain text, не HTML: экранирования здесь нет. Для вставки в
   разметку использовать textContent, не innerHTML. */
export function t(key, vars) {
  const dict = LANGS[lang];
  if (!dict) { console.warn('[i18n] нет словаря языка:', lang); return null; }
  const found = dict[key];
  /* нет ключа — молча null: вызывающий сам решает, что показать вместо строки */
  if (found === undefined) return null;
  let out = found;
  if (vars) {
    for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
  }
  return out;
}

export const LANG_KEYS = Object.keys(LANGS.ru);

/**
 * Перечитать словарь языка (?dev: правка assets/data/lang/ru.json приходит в
 * игру без перезагрузки страницы). Разметка с data-i18n обновляется сразу;
 * строки, уже разложенные по состоянию и экранам, обновит их перерисовка.
 * @param {string} code язык; пусто — текущий
 * @param {Object<string, string>} dict словарь целиком
 * @returns {boolean} принят ли словарь (объект «ключ → строка»)
 */
export function reloadDictionary(code, dict) {
  const target = typeof code === 'string' && code ? code : lang;
  if (!dict || typeof dict !== 'object' || Array.isArray(dict)) return false;
  LANGS[target] = dict;
  if (target === lang && typeof document !== 'undefined') applyStatic();
  return true;
}

/* Разметка index.html держит не текст, а ключи: <b data-i18n="html.xxx">.
   Подстановка идёт один раз при загрузке модуля (он грузится после разметки). */
export function applyStatic(root) {
  const doc = root || (typeof document !== 'undefined' ? document : null);
  if (!doc) return 0;
  const dict = LANGS[lang];
  if (!dict) { console.warn('[i18n] нет словаря языка:', lang); return 0; }
  let n = 0;
  doc.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const val = dict[key];
    /* нет ключа — разметка остаётся с ключом, как и раньше, но без шума в консоли */
    if (val !== undefined) { el.textContent = val; n += 1; }
  });
  ['placeholder', 'title', 'aria-label'].forEach((attr) => {
    doc.querySelectorAll('[data-i18n-' + attr + ']').forEach((el) => {
      const key = el.getAttribute('data-i18n-' + attr);
      const val = dict[key];
      if (val !== undefined) { el.setAttribute(attr, val); n += 1; }
    });
  });
  return n;
}

if (typeof document !== 'undefined') applyStatic();

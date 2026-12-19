/* ══════════════════════════════════════════════════════════════════════════
   src/i18n.js · слой текста
   Все видимые строки живут в assets/data/lang/ru/*.json (AGENTS.md: числа и текст
   в данных, не в коде). Код обращается по ключу: t('quest.tab_active').

   t(key)            → строка по ключу
   t(key, {n: 3})    → подстановка {n} в строку
   нет ключа         → null, без предупреждения: отсутствие ключа — не поломка
                       слоя, ключи в словаре появляются позже правок данных,
                       и предупреждение на каждый такой ключ заливает консоль
   нет словаря языка → предупреждение: это настоящая ошибка (языка нет)

   ВАЖНО: t() возвращает plain text, не HTML. Строку из словаря нельзя
   вставлять в разметку через innerHTML: в тексте могут оказаться «<» и «&»,
   и они станут тегами. Для вставки в разметку использовать textContent,
   не innerHTML.
   ══════════════════════════════════════════════════════════════════════════ */
/* Словарь разбит на смысловые части (assets/data/lang/ru/*.json, решение
   владельца): здесь они сливаются обратно в один плоский «ключ → строка».
   Порядок слияния фиксирован списком файлов; ключи не пересекаются. */
import ruCodex from '../assets/data/lang/ru/codex.json' with { type: 'json' };
import ruCombat from '../assets/data/lang/ru/combat.json' with { type: 'json' };
import ruDialogues from '../assets/data/lang/ru/dialogues.json' with { type: 'json' };
import ruQuests from '../assets/data/lang/ru/quests.json' with { type: 'json' };
import ruWorld from '../assets/data/lang/ru/world.json' with { type: 'json' };
import ruCharacters from '../assets/data/lang/ru/characters.json' with { type: 'json' };
import ruItems from '../assets/data/lang/ru/items.json' with { type: 'json' };
import ruInterface from '../assets/data/lang/ru/interface.json' with { type: 'json' };

const ru = {
  ...ruCodex, ...ruCombat, ...ruDialogues, ...ruQuests,
  ...ruWorld, ...ruCharacters, ...ruItems, ...ruInterface
};

/* Имена частей словаря в порядке слияния: их перечитывает ?dev-hot-reload
   (src/engine.js) и грузит редактор диалогов. */
export const RU_PARTS = [
  'codex.json', 'combat.json', 'dialogues.json', 'quests.json',
  'world.json', 'characters.json', 'items.json', 'interface.json'
];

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
  if (target === lang && typeof document !== 'undefined') {
    applyStatic();
    document.dispatchEvent(new CustomEvent('i18n:reload', { detail: { lang: target } }));
  }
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

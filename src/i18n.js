/* ══════════════════════════════════════════════════════════════════════════
   src/i18n.js · слой текста
   Все видимые строки живут в assets/data/lang/ru.json (AGENTS.md: числа и текст
   в данных, не в коде). Код обращается по ключу: t('quest.tab_active').

   t(key)            → строка по ключу
   t(key, {n: 3})    → подстановка {n} в строку
   нет ключа         → возвращает сам ключ и пишет предупреждение в консоль
   ══════════════════════════════════════════════════════════════════════════ */
import ru from '../assets/data/lang/ru.json' with { type: 'json' };

const LANGS = { ru };
let lang = 'ru';

export function setLang(code) {
  if (LANGS[code]) lang = code;
  return lang;
}

export function getLang() {
  return lang;
}

export function t(key, vars) {
  const dict = LANGS[lang] || {};
  let out = dict[key];
  if (out === undefined) {
    console.warn('[i18n] нет ключа:', key);
    return key;
  }
  if (vars) {
    for (const k of Object.keys(vars)) out = out.split('{' + k + '}').join(String(vars[k]));
  }
  return out;
}

export const LANG_KEYS = Object.keys(LANGS.ru);

/* Разметка index.html держит не текст, а ключи: <b data-i18n="html.xxx">.
   Подстановка идёт один раз при загрузке модуля (он грузится после разметки). */
export function applyStatic(root) {
  const doc = root || (typeof document !== 'undefined' ? document : null);
  if (!doc) return 0;
  let n = 0;
  doc.querySelectorAll('[data-i18n]').forEach((el) => {
    const key = el.getAttribute('data-i18n');
    const val = LANGS[lang][key];
    if (val !== undefined) { el.textContent = val; n += 1; }
    else console.warn('[i18n] нет ключа:', key);
  });
  ['placeholder', 'title', 'aria-label'].forEach((attr) => {
    doc.querySelectorAll('[data-i18n-' + attr + ']').forEach((el) => {
      const key = el.getAttribute('data-i18n-' + attr);
      const val = LANGS[lang][key];
      if (val !== undefined) { el.setAttribute(attr, val); n += 1; }
      else console.warn('[i18n] нет ключа:', key);
    });
  });
  return n;
}

if (typeof document !== 'undefined') applyStatic();

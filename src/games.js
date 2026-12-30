/* ══════════════════════════════════════════════════════════════════════════
   src/games.js · центральный реестр игровых таблиц.
   Все данные для игровых систем собираются здесь и раздаются ссылками:
   data.js реэкспортирует их, core.js читает через него. Так добавление
   реплики, квеста или проверки — это правка в одном файле, без обхода.

   Числа — в assets/data/config.json (economy), тексты — в assets/data/lang/ru.json.
   Здесь текста нет: только ключи t() и идентификаторы.
   ══════════════════════════════════════════════════════════════════════════ */

import dialogs from '../assets/data/dialogs.json' with { type: 'json' };
import questTable from '../assets/data/quests.json' with { type: 'json' };
import knowledgeTable from '../assets/data/knowledge.json' with { type: 'json' };
import cfg from '../assets/data/config.json' with { type: 'json' };
import { t, getLang } from './i18n.js';

const E = cfg.economy;

/* ── ЛЕНИВЫЙ СЛОЙ ТЕКСТА ───────────────────────────────────────────────────
   В данных лежат ключи ru.json. Перевод берётся при доступе, а не один раз
   при импорте: иначе setLang после загрузки модуля ни на что не влияет.
   Язык сверяется на каждом чтении; смена языка пересобирает таблицу.
   Записи во время работы (тесты, отладка) лежат в overlay и смену языка
   переживают. Готовая таблица сбрасывается и по требованию (bust): правка
   исходника (?dev) должна собраться заново, не дожидаясь смены языка. */
const BUSTERS = new WeakMap();

function lazyTable(build) {
  const overlay = new Map();
  let lang = null, cache = null;
  const sync = () => {
    const cur = getLang();
    if (cur !== lang) { lang = cur; cache = build(); }
    return cache;
  };
  const has = (k) => overlay.has(k) || k in sync();
  const value = (k) => (overlay.has(k) ? overlay.get(k) : sync()[k]);
  const table = new Proxy({}, {
    get: (_, k) => value(k),
    has: (_, k) => has(k),
    ownKeys: () => [...new Set([...Object.keys(sync()), ...overlay.keys()])],
    getOwnPropertyDescriptor: (_, k) => has(k)
      ? { value: value(k), writable: true, enumerable: true, configurable: true }
      : undefined,
    set: (_, k, v) => { overlay.set(k, v); return true; },
    deleteProperty: (_, k) => (overlay.has(k) ? overlay.delete(k) : (delete sync()[k], true))
  });
  /* готовая таблица забывается: следующий доступ соберёт её из RAW_* */
  BUSTERS.set(table, () => { cache = null; });
  return table;
}

const rawTable = (src) => Object.fromEntries(
  Object.entries(src).filter(([id]) => !id.startsWith('_'))
);

/* ── ДИАЛОГИ ───────────────────────────────────────────────────────────────
   Узел: { speaker, text, effect, next, end, choices[] }. */
const RAW_DIALOGUES = rawTable(dialogs);

function buildDialogues() {
  const out = {};
  for (const [id, node] of Object.entries(RAW_DIALOGUES)) {
    const n = { ...node };
    if (n.text) n.text = t(n.text);
    if (n.choices) {
      n.choices = n.choices.map(c => ({ ...c, text: c.text ? t(c.text) : '' }));
    }
    out[id] = n;
  }
  return out;
}

export const DIALOGUES = lazyTable(buildDialogues);

/* ── КВЕСТЫ ──────────────────────────────────────────────────────────────── */
const RAW_QUESTS = rawTable(questTable);

function buildQuests() {
  const out = {};
  for (const [id, q] of Object.entries(RAW_QUESTS)) {
    out[id] = {
      ...q,
      title: q.title ? t(q.title) : id,
      summary: q.summary ? t(q.summary) : '',
      stages: (q.stages || []).map(s => ({ ...s, text: s.text ? t(s.text) : '' })),
      leads: (q.leads || []).map(l => ({ ...l, source: l.source ? t(l.source) : '', text: l.text ? t(l.text) : '' }))
    };
  }
  return out;
}

export const QUESTS = lazyTable(buildQuests);

/* ── СВЕДЕНИЯ (реестр показаний) ─────────────────────────────────────────────
   Запись: topicId, sourceId, sourceType, sourceFaction?, sourceKey, topicKey,
   textKey, ties?. Текст — ключ t(); ключи источника/темы/текста остаются в
   записи, а готовые строки собираются при чтении, как у остальных таблиц. */
const RAW_KNOWLEDGE = rawTable(knowledgeTable);

function buildKnowledge() {
  const out = {};
  for (const [id, entry] of Object.entries(RAW_KNOWLEDGE)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    out[id] = {
      ...entry,
      id,
      source: entry.source != null ? entry.source : (entry.sourceKey ? t(entry.sourceKey) || entry.sourceKey : ''),
      topic: entry.topic != null ? entry.topic : (entry.topicKey ? t(entry.topicKey) || entry.topicKey : ''),
      text: entry.text != null ? entry.text : (entry.textKey ? t(entry.textKey) || entry.textKey : ''),
    };
  }
  return out;
}

export const KNOWLEDGE = lazyTable(buildKnowledge);

/* ── ПЕРЕЧИТЫВАНИЕ ТАБЛИЦ (?dev) ───────────────────────────────────────────
   Правка assets/data/dialogs.json или quests.json приходит в игру без
   перезагрузки страницы: исходник заменяется, готовая таблица сбрасывается и
   соберётся заново при следующем чтении. Ключи «_…» — пояснения, как и при
   импорте (rawTable). Файл не таблица (не объект) — отказ, старая остаётся. */
function replaceRaw(target, src) {
  if (!src || typeof src !== 'object' || Array.isArray(src)) return false;
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, rawTable(src));
  return true;
}

/**
 * Перечитать dialogs.json (?dev).
 * @param {Object<string, object>} src содержимое файла целиком
 * @returns {boolean} принят ли файл
 */
export function reloadDialogues(src) {
  if (!replaceRaw(RAW_DIALOGUES, src)) return false;
  const bust = BUSTERS.get(DIALOGUES);
  if (bust) bust();
  return true;
}

/**
 * Перечитать quests.json (?dev).
 * @param {Object<string, object>} src содержимое файла целиком
 * @returns {boolean} принят ли файл
 */
export function reloadQuests(src) {
  if (!replaceRaw(RAW_QUESTS, src)) return false;
  const bust = BUSTERS.get(QUESTS);
  if (bust) bust();
  return true;
}

/**
 * Перечитать knowledge.json (?dev).
 * @param {Object<string, object>} src содержимое файла целиком
 * @returns {boolean} принят ли файл
 */
export function reloadKnowledge(src) {
  if (!replaceRaw(RAW_KNOWLEDGE, src)) return false;
  const bust = BUSTERS.get(KNOWLEDGE);
  if (bust) bust();
  return true;
}

/* ── ПРЕДМЕТЫ: что делает применение ──────────────────────────────────────
   Числа — из economy: одна медкарта HP, один заряд батареи. */
export const ITEM_USES = {
  medkit: { hp: E.medkit.hp }
};

/* Проверка навыка на терминале без дополнительного расходуемого ресурса. */
export const TERMINAL_CHECKS = {
  main_term: { attr: 'tech', dc: 11 }
};

/* ── ФАКТЫ ─────────────────────────────────────────────────────────────────
   Имена фактов для подписи источника в кодексе (cx2.source_fact):
   t('fact.' + id). Человекочитаемое имя, не идентификатор. */
export const factName = (id) => t('fact.' + id);

export default { DIALOGUES, QUESTS, KNOWLEDGE, ITEM_USES, TERMINAL_CHECKS, factName };

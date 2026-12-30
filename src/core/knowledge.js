/* ══════════════════════════════════════════════════════════════════════════
   src/core/knowledge.js · чистый слой сведений (показаний).
   Реестр — assets/data/knowledge.json (src/games.js → KNOWLEDGE).
   Состояние — State.knowledge: { found:{id:true}, order:[id...], read:{id:true} }.
   Никакого поля truth/правды здесь нет: запись показывает, что и от кого
   узнал герой, а не какая версия канонически верна. Найденное и прочитанное
   хранятся раздельно: открытие записи не равно прочтению.
   ══════════════════════════════════════════════════════════════════════════ */

import { KNOWLEDGE } from '../games.js';
import { t } from '../i18n.js';

const hasOwn = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);

/** Пустое состояние сведений. */
export function emptyKnowledge() {
  return { found: {}, order: [], read: {} };
}

/** Запись реестра по устойчивому id или null. */
export function knowledgeEntry(id, registry = KNOWLEDGE) {
  return typeof id === 'string' && id && registry && hasOwn(registry, id)
    ? registry[id] || null
    : null;
}

/** Есть ли id в реестре (неизвестный id условию не верит). */
export function isKnowledgeId(id, registry = KNOWLEDGE) {
  return !!knowledgeEntry(id, registry);
}

/** Список id из cond/effect (строка или массив строк). */
export function knowledgeIds(value) {
  if (typeof value === 'string') return value ? [value] : [];
  if (!Array.isArray(value)) return [];
  return value.filter((id) => typeof id === 'string' && id);
}

/**
 * Привести сохранённые/внешние сведения к канонической форме.
 * Чужие id, не найденные и не прочитанные записи, лишние поля отбрасываются.
 * @param {object} raw {found, order, read} из сохранения или состояния
 * @param {object} [registry]
 * @returns {{found: object, order: string[], read: object}}
 */
export function normalizeKnowledge(raw, registry = KNOWLEDGE) {
  const out = emptyKnowledge();
  if (!raw || typeof raw !== 'object') return out;
  const foundSet = new Set();
  if (Array.isArray(raw.found)) {
    for (const id of raw.found) if (isKnowledgeId(id, registry)) foundSet.add(id);
  } else if (raw.found && typeof raw.found === 'object') {
    for (const [id, on] of Object.entries(raw.found)) {
      if (on && isKnowledgeId(id, registry)) foundSet.add(id);
    }
  }
  const ordered = Array.isArray(raw.order) ? raw.order : [];
  /* Порядок лишь упорядочивает найденное: id из order без отметки в found
     не становится находкой (иначе битый сейв раскрыл бы будущую запись). */
  for (const id of ordered) {
    if (foundSet.has(id) && !out.found[id]) {
      out.found[id] = true;
      out.order.push(id);
    }
  }
  const foundKeys = Array.isArray(raw.found)
    ? raw.found
    : (raw.found && typeof raw.found === 'object' ? Object.keys(raw.found) : []);
  for (const id of foundKeys) {
    if (foundSet.has(id) && !out.found[id]) {
      out.found[id] = true;
      out.order.push(id);
    }
  }
  const markRead = (id) => {
    if (typeof id === 'string' && out.found[id]) out.read[id] = true;
  };
  if (Array.isArray(raw.read)) {
    for (const id of raw.read) markRead(id);
  } else if (raw.read && typeof raw.read === 'object') {
    for (const [id, on] of Object.entries(raw.read)) if (on) markRead(id);
  }
  return out;
}

/** Найдено ли сведение (только id из реестра). */
export function isKnowledgeFound(knowledge, id, registry = KNOWLEDGE) {
  return isKnowledgeId(id, registry) && !!knowledge?.found?.[id];
}

/** Прочитано ли найденное сведение. */
export function isKnowledgeRead(knowledge, id, registry = KNOWLEDGE) {
  return isKnowledgeFound(knowledge, id, registry) && !!knowledge?.read?.[id];
}

/**
 * Запомнить найденное сведение. Идемпотентно: повтор не меняет порядок.
 * @returns {boolean} true — сведение добавлено впервые
 */
export function learnKnowledge(knowledge, id, registry = KNOWLEDGE) {
  if (!isKnowledgeId(id, registry)) return false;
  const k = knowledge && typeof knowledge === 'object' ? knowledge : null;
  if (!k) return false;
  if (!k.found || typeof k.found !== 'object') k.found = {};
  if (!Array.isArray(k.order)) k.order = [];
  if (!k.read || typeof k.read !== 'object') k.read = {};
  if (k.found[id]) return false;
  k.found[id] = true;
  k.order.push(id);
  return true;
}

/**
 * Отметить найденное сведение прочитанным. До находки читать нечего.
 * @returns {{ok: boolean, error?: string, fresh?: boolean}}
 */
export function markKnowledgeRead(knowledge, id, registry = KNOWLEDGE) {
  if (!isKnowledgeId(id, registry)) return { ok: false, error: 'no_such_knowledge' };
  if (!isKnowledgeFound(knowledge, id, registry)) return { ok: false, error: 'knowledge_not_found' };
  if (!knowledge.read || typeof knowledge.read !== 'object') knowledge.read = {};
  if (knowledge.read[id]) return { ok: true, fresh: false };
  knowledge.read[id] = true;
  return { ok: true, fresh: true };
}

/**
 * Чистая проекция для UI: только найденные сведения, сгруппированные по теме,
 * в порядке находки. Будущие/ненайденные записи в результат не попадают.
 * @param {object} knowledge {found, order, read}
 * @param {object} [registry]
 * @returns {Array<{topicId: string, topic: string, records: Array<object>}>}
 */
export function projectKnowledge(knowledge, registry = KNOWLEDGE) {
  const k = normalizeKnowledge(knowledge, registry);
  const groups = new Map();
  for (const id of k.order) {
    const en = knowledgeEntry(id, registry);
    if (!en) continue;
    const topicId = typeof en.topicId === 'string' && en.topicId ? en.topicId : 'other';
    let group = groups.get(topicId);
    if (!group) {
      group = {
        topicId,
        topic: en.topic != null ? en.topic : (en.topicKey ? t(en.topicKey) || en.topicKey : topicId),
        records: [],
      };
      groups.set(topicId, group);
    }
    const record = {
      id,
      topicId,
      sourceId: en.sourceId || '',
      source: en.source != null ? en.source : (en.sourceKey ? t(en.sourceKey) || en.sourceKey : (en.sourceId || '')),
      sourceType: en.sourceType || '',
      text: en.text != null ? en.text : (en.textKey ? t(en.textKey) || en.textKey : ''),
      read: !!k.read[id],
    };
    if (en.sourceFaction) record.sourceFaction = en.sourceFaction;
    if (Array.isArray(en.ties) && en.ties.length) record.ties = en.ties.slice();
    group.records.push(record);
  }
  return [...groups.values()];
}

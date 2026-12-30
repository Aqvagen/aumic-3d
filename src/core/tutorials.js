/**
 * Pure contextual tutorial registry and immutable state transitions for R-7.
 * Topics become available only through an explicit unlockTutorial(state, id) call.
 */
import { t } from '../i18n.js';

const TUTORIAL_IDS = [
  'masklink',
  'dialogue',
  'skill_check',
  'clues',
  'station_map',
  'storage',
  'trade',
  'party',
  'equipment',
  'drones',
  'combat_ap',
  'combat_action',
  'combat_move',
  'combat_cover',
  'combat_hit',
  'combat_wait_end',
  'level_up',
  'class_choice',
  'movement',
  'camera',
  'interact',
  'registration',
  'inventory',
  'journal',
  'loot',
  'terminal',
  'growth',
  'talents',
];

const TUTORIAL_DATA = TUTORIAL_IDS.map((id) => ({
  id,
  title: t('tutorial.' + id + '.title') ?? '',
  body: t('tutorial.' + id + '.body') ?? '',
}));

export const TUTORIALS = Object.freeze(
  TUTORIAL_DATA.map((tutorial) => Object.freeze({ ...tutorial })),
);

const ORDER = new Map(TUTORIALS.map((tutorial, index) => [tutorial.id, index]));
const KNOWN_IDS = new Set(ORDER.keys());

function freezeState({ available = [], seen = [], dismissed = [] } = {}) {
  return Object.freeze({
    available: Object.freeze([...available]),
    seen: Object.freeze([...seen]),
    dismissed: Object.freeze([...dismissed]),
  });
}

function readList(source, key) {
  if (!Object.prototype.hasOwnProperty.call(source, key)) return [];
  const value = source[key];
  return Array.isArray(value) ? value : [];
}

function canonicalize(list) {
  if (!Array.isArray(list)) return [];
  const unique = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const id = list[index];
    if (typeof id === 'string' && KNOWN_IDS.has(id)) unique.add(id);
  }
  return [...unique].sort((a, b) => ORDER.get(a) - ORDER.get(b));
}

export function makeTutorialState(raw) {
  let source = raw;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch {
      return freezeState();
    }
  }
  if (source === null || typeof source !== 'object' || Array.isArray(source)) {
    return freezeState();
  }

  try {
    const seen = canonicalize(readList(source, 'seen'));
    const seenSet = new Set(seen);
    const dismissed = canonicalize(readList(source, 'dismissed')).filter(
      (id) => !seenSet.has(id),
    );
    const resolved = new Set([...seen, ...dismissed]);
    const available = canonicalize(readList(source, 'available')).filter(
      (id) => !resolved.has(id),
    );
    return freezeState({ available, seen, dismissed });
  } catch {
    return freezeState();
  }
}

export function unlockTutorial(state, id) {
  const current = makeTutorialState(state);
  if (typeof id !== 'string' || !KNOWN_IDS.has(id)) return current;
  if (
    current.available.includes(id) ||
    current.seen.includes(id) ||
    current.dismissed.includes(id)
  ) {
    return current;
  }
  return makeTutorialState({
    available: [...current.available, id],
    seen: current.seen,
    dismissed: current.dismissed,
  });
}

export function resolveTutorial(state, id, options = {}) {
  const current = makeTutorialState(state);
  if (typeof id !== 'string' || !current.available.includes(id)) return current;

  const skip = options?.skip === true;
  const available = current.available.filter((entryId) => entryId !== id);
  const seen = skip ? current.seen : [...current.seen, id];
  const dismissed = skip ? [...current.dismissed, id] : current.dismissed;
  return makeTutorialState({ available, seen, dismissed });
}

export function pendingTutorial(state) {
  const current = makeTutorialState(state);
  const id = current.available.find(
    (entryId) =>
      !current.seen.includes(entryId) && !current.dismissed.includes(entryId),
  );
  return id === undefined ? null : TUTORIALS[ORDER.get(id)];
}

export function tutorialLibrary(state) {
  const current = makeTutorialState(state);
  const statusById = new Map();
  for (const id of current.available) statusById.set(id, 'available');
  for (const id of current.seen) statusById.set(id, 'seen');
  for (const id of current.dismissed) statusById.set(id, 'dismissed');

  const library = [];
  for (const tutorial of TUTORIALS) {
    const status = statusById.get(tutorial.id);
    if (status === undefined) continue;
    library.push(
      Object.freeze({
        ...tutorial,
        status,
        resolved: status !== 'available',
        skipped: status === 'dismissed',
      }),
    );
  }
  return Object.freeze(library);
}

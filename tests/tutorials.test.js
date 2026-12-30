import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TUTORIALS,
  makeTutorialState,
  unlockTutorial,
  resolveTutorial,
  pendingTutorial,
  tutorialLibrary,
} from '../src/core/tutorials.js';

const EXPECTED_IDS = [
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

const EMPTY = { available: [], seen: [], dismissed: [] };

test('TUTORIALS is a frozen registry with the agreed IDs and concise safe copy', () => {
  assert.ok(Object.isFrozen(TUTORIALS));
  assert.equal(TUTORIALS.length, EXPECTED_IDS.length);
  assert.deepEqual(TUTORIALS.map((entry) => entry.id), EXPECTED_IDS);

  for (const entry of TUTORIALS) {
    assert.ok(Object.isFrozen(entry));
    assert.deepEqual(Object.keys(entry).sort(), ['body', 'id', 'title']);
    assert.ok(entry.title.trim().length > 0);
    assert.ok(entry.body.trim().length > 0);

    const sentences = entry.body.split(/(?<=[.!?])\s+/).filter(Boolean);
    assert.ok(sentences.length >= 1 && sentences.length <= 2, entry.id);
    if(entry.id==='skill_check'){assert.match(entry.body,/d20/);assert.doesNotMatch(entry.body.replace(/d20|20|1/g,''),/\d/);}
    else assert.doesNotMatch(entry.body, /\d/, entry.id);
    assert.doesNotMatch(
      entry.body,
      /(?:^|[^а-яё])сон(?:[^а-яё]|$)|спать|энерг|автоматическ|клавиш|кнопк/iu,
      entry.id,
    );
  }
});

test('old and corrupted saves become an empty canonical state', () => {
  const invalidInputs = [
    undefined,
    null,
    0,
    false,
    '',
    'not json',
    '{"available":["masklink"]',
    [],
    {},
    { level: 7, tutorialSeen: ['masklink'] },
    { available: 'masklink' },
    { available: [null, 1, {}, 'unknown', '__proto__'] },
  ];
  for (const raw of invalidInputs) {
    assert.deepEqual(makeTutorialState(raw), EMPTY);
  }

  const malicious = JSON.parse(
    '{"__proto__":{"polluted":true},"available":["masklink","masklink","dialogue",null,"__proto__","toString"],"seen":"dialogue"}',
  );
  const sanitized = makeTutorialState(malicious);
  assert.deepEqual(sanitized, {
    available: ['masklink', 'dialogue'],
    seen: [],
    dismissed: [],
  });
  assert.equal({}.polluted, undefined);

  const restoredFromText = makeTutorialState(
    '{"available":["dialogue","masklink","masklink","unknown"]}',
  );
  assert.deepEqual(restoredFromText, {
    available: ['masklink', 'dialogue'],
    seen: [],
    dismissed: [],
  });
});

test('makeTutorialState dedupes, canonicalizes order, and keeps buckets exclusive', () => {
  const raw = {
    available: ['trade', 'masklink', 'trade', 'bogus', 'dialogue'],
    seen: ['storage', 'dialogue', 'storage', 'masklink'],
    dismissed: ['storage', 'combat_ap', 'combat_ap'],
  };
  const availableBefore = [...raw.available];
  const seenBefore = [...raw.seen];
  const dismissedBefore = [...raw.dismissed];

  const state = makeTutorialState(raw);
  assert.deepEqual(state, {
    available: ['trade'],
    seen: ['masklink', 'dialogue', 'storage'],
    dismissed: ['combat_ap'],
  });
  assert.deepEqual(raw.available, availableBefore);
  assert.deepEqual(raw.seen, seenBefore);
  assert.deepEqual(raw.dismissed, dismissedBefore);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.available));
  assert.ok(Object.isFrozen(state.seen));
  assert.ok(Object.isFrozen(state.dismissed));

  assert.deepEqual(
    makeTutorialState({ available: ['trade'], seen: ['trade'], dismissed: ['trade'] }),
    { available: [], seen: ['trade'], dismissed: [] },
  );
  assert.deepEqual(
    makeTutorialState({ available: ['trade'], dismissed: ['trade'] }),
    { available: [], seen: [], dismissed: ['trade'] },
  );
});

test('unknown or malformed IDs are ignored without changing state', () => {
  const state = makeTutorialState(null);
  for (const badId of ['unknown', '__proto__', 'toString', '', null, undefined, 42, {}]) {
    assert.deepEqual(unlockTutorial(state, badId), EMPTY);
    assert.deepEqual(resolveTutorial(state, badId), EMPTY);
    assert.deepEqual(resolveTutorial(state, badId, { skip: true }), EMPTY);
  }
  assert.equal(pendingTutorial(state), null);
  assert.deepEqual(tutorialLibrary(state), []);
});

test('unlockTutorial unlocks one known ID once and never opens neighbors', () => {
  const empty = makeTutorialState(null);
  const first = unlockTutorial(empty, 'masklink');
  assert.deepEqual(first, { available: ['masklink'], seen: [], dismissed: [] });
  assert.deepEqual(empty, EMPTY);

  const second = unlockTutorial(first, 'masklink');
  assert.deepEqual(second, first);
  assert.equal(second.available.filter((id) => id === 'masklink').length, 1);

  const withCombat = unlockTutorial(second, 'combat_ap');
  assert.deepEqual(withCombat.available, ['masklink', 'combat_ap']);
  assert.ok(!withCombat.available.includes('combat_move'));
  assert.deepEqual(first.available, ['masklink']);
  assert.deepEqual(second.available, ['masklink']);
});

test('pendingTutorial returns the oldest available tutorial in canonical FIFO order', () => {
  let state = makeTutorialState(null);
  assert.equal(pendingTutorial(state), null);

  state = unlockTutorial(state, 'masklink');
  state = unlockTutorial(state, 'dialogue');
  state = unlockTutorial(state, 'skill_check');

  const first = pendingTutorial(state);
  assert.equal(first.id, 'masklink');
  assert.deepEqual(Object.keys(first).sort(), ['body', 'id', 'title']);
  assert.ok(Object.isFrozen(first));

  state = resolveTutorial(state, 'masklink');
  assert.equal(pendingTutorial(state).id, 'dialogue');

  state = resolveTutorial(state, 'dialogue', { skip: true });
  assert.equal(pendingTutorial(state).id, 'skill_check');

  state = resolveTutorial(state, 'skill_check');
  assert.equal(pendingTutorial(state), null);
  assert.deepEqual(state, {
    available: [],
    seen: ['masklink', 'skill_check'],
    dismissed: ['dialogue'],
  });
});

test('resolveTutorial resolves only available IDs and keeps seen/skip exclusive', () => {
  let state = unlockTutorial(makeTutorialState(null), 'masklink');
  state = unlockTutorial(state, 'dialogue');

  assert.deepEqual(resolveTutorial(state, 'unknown', { skip: true }), state);
  assert.deepEqual(resolveTutorial(state, 'trade'), state);

  const seen = resolveTutorial(state, 'masklink');
  assert.deepEqual(seen, {
    available: ['dialogue'],
    seen: ['masklink'],
    dismissed: [],
  });
  assert.deepEqual(resolveTutorial(seen, 'masklink', { skip: true }), seen);
  assert.deepEqual(unlockTutorial(seen, 'masklink'), seen);

  const skipped = resolveTutorial(state, 'dialogue', { skip: true });
  assert.deepEqual(skipped, {
    available: ['masklink'],
    seen: [],
    dismissed: ['dialogue'],
  });
  assert.deepEqual(resolveTutorial(skipped, 'dialogue'), skipped);
  assert.deepEqual(resolveTutorial(skipped, 'dialogue', { skip: true }), skipped);
  assert.deepEqual(unlockTutorial(skipped, 'dialogue'), skipped);

  const dialogueRecord = TUTORIALS.find((entry) => entry.id === 'dialogue');
  assert.deepEqual(
    tutorialLibrary(skipped).find((entry) => entry.id === 'dialogue'),
    {
      ...dialogueRecord,
      status: 'dismissed',
      resolved: true,
      skipped: true,
    },
  );
  assert.ok(!skipped.seen.includes('dialogue'));

  const explicitFalse = resolveTutorial(
    unlockTutorial(makeTutorialState(null), 'clues'),
    'clues',
    { skip: false },
  );
  assert.deepEqual(explicitFalse.seen, ['clues']);
  assert.deepEqual(explicitFalse.dismissed, []);
});

test('tutorialLibrary shows only unlocked topics, retains skipped ones, and is side-effect free', () => {
  let state = makeTutorialState(null);
  assert.deepEqual(tutorialLibrary(state), []);

  state = unlockTutorial(state, 'trade');
  state = unlockTutorial(state, 'masklink');
  state = unlockTutorial(state, 'station_map');
  state = resolveTutorial(state, 'masklink');
  state = resolveTutorial(state, 'station_map', { skip: true });

  const before = JSON.stringify(state);
  const library = tutorialLibrary(state);
  assert.ok(Object.isFrozen(library));
  assert.ok(library.every((entry) => Object.isFrozen(entry)));
  assert.deepEqual(library.map((entry) => entry.id), ['masklink', 'station_map', 'trade']);
  assert.deepEqual(library.map((entry) => entry.status), ['seen', 'dismissed', 'available']);
  assert.deepEqual(library.map((entry) => entry.resolved), [true, true, false]);
  assert.deepEqual(library.map((entry) => entry.skipped), [false, true, false]);
  assert.ok(library.some((entry) => entry.id === 'station_map'));
  assert.ok(!library.some((entry) => entry.id === 'dialogue'));
  assert.ok(!library.some((entry) => entry.id === 'combat_ap'));

  assert.equal(JSON.stringify(state), before);
  const again = tutorialLibrary(state);
  assert.deepEqual(again, library);
  assert.notStrictEqual(again, library);
  assert.deepEqual(state.available, ['trade']);
});

test('state transitions are immutable and detach from mutable input arrays', () => {
  const raw = { available: ['masklink'], seen: [], dismissed: [] };
  const state = makeTutorialState(raw);
  raw.available.push('dialogue');
  raw.seen.push('masklink');
  assert.deepEqual(state.available, ['masklink']);
  assert.deepEqual(state.seen, []);

  const unlocked = unlockTutorial(state, 'dialogue');
  const skipped = resolveTutorial(unlocked, 'masklink', { skip: true });

  assert.deepEqual(state.available, ['masklink']);
  assert.deepEqual(unlocked.available, ['masklink', 'dialogue']);
  assert.deepEqual(skipped.available, ['dialogue']);
  assert.deepEqual(skipped.dismissed, ['masklink']);
  assert.deepEqual(state.dismissed, []);

  assert.throws(() => { state.available.push('trade'); }, TypeError);
  assert.throws(() => { unlocked.available[0] = 'trade'; }, TypeError);
  assert.throws(() => { unlocked.seen.push('trade'); }, TypeError);
});

test('JSON serialize and restore preserves pending queue, library, and skipped topics', () => {
  let state = makeTutorialState(null);
  state = unlockTutorial(state, 'masklink');
  state = unlockTutorial(state, 'dialogue');
  state = unlockTutorial(state, 'combat_ap');
  state = resolveTutorial(state, 'masklink', { skip: true });

  const restored = makeTutorialState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored, state);
  assert.equal(pendingTutorial(restored).id, 'dialogue');
  assert.deepEqual(tutorialLibrary(restored), tutorialLibrary(state));
  assert.deepEqual(unlockTutorial(restored, 'masklink'), restored);
  assert.ok(tutorialLibrary(restored).some((entry) => entry.id === 'masklink' && entry.skipped));

  const afterNext = resolveTutorial(restored, 'dialogue');
  assert.equal(pendingTutorial(afterNext).id, 'combat_ap');
  assert.equal(
    tutorialLibrary(afterNext).find((entry) => entry.id === 'masklink').status,
    'dismissed',
  );
});

test('combat tutorials are not opened by level, state flags, or unrelated unlocks', () => {
  const combatIds = ['combat_ap', 'combat_action', 'combat_move', 'combat_cover', 'combat_hit', 'combat_wait_end'];
  const nonCombatIds = [
    'masklink', 'dialogue', 'skill_check', 'clues', 'station_map', 'storage',
    'trade', 'party', 'equipment', 'drones', 'level_up', 'class_choice',
  ];

  let state = makeTutorialState({ level: 99, energy: 100, inCombat: true });
  assert.deepEqual(state, EMPTY);
  assert.equal(pendingTutorial(state), null);

  for (const id of nonCombatIds) {
    state = unlockTutorial(state, id);
  }
  state = resolveTutorial(state, 'masklink');
  state = resolveTutorial(state, 'dialogue', { skip: true });

  const library = tutorialLibrary(state);
  for (const id of combatIds) {
    assert.ok(!state.available.includes(id));
    assert.ok(!state.seen.includes(id));
    assert.ok(!state.dismissed.includes(id));
    assert.ok(!library.some((entry) => entry.id === id));
  }

  const oneEvent = unlockTutorial(state, 'combat_ap');
  assert.deepEqual(oneEvent.available.filter((id) => combatIds.includes(id)), ['combat_ap']);
  assert.ok(!oneEvent.available.includes('combat_move'));
  assert.ok(!oneEvent.available.includes('combat_cover'));
  assert.equal(tutorialLibrary(oneEvent).filter((entry) => combatIds.includes(entry.id)).length, 1);

  let explicit = makeTutorialState(null);
  for (const id of combatIds) {
    explicit = unlockTutorial(explicit, id);
  }
  assert.deepEqual(explicit.available, combatIds);
});

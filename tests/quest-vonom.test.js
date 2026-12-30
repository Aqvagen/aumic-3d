import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

const { State, Dialogue, Save, Quests, Items, Bus } = await import('../src/core.js');
let lastView = null;
Bus.on('dialogue', v => { lastView = v; });

function reset() {
  Save.apply({
    v: 3, t: Date.now(), act: 1,
    player: { hero: 'noa', name: 'НОА МЕРРИК', attrs: { body:2, reflex:2, tech:2, perception: 2, charisma: 2, will: 2 }, hp: 50, hpMax: 50, maxHp: 50, level: 1, xp: 0, xpNext: 100, credits: 100, energy: 100, access: 1, location: 'loc_main', pos: { x: 0, z: -2 }, facing: 0, status: [] },
    inv: { medkit: 1 },
    quests: {},
    flags: {},
    world: { items: {}, props: {} },
    stats: { kills: 0, questsDone: 0, dialogs: 0, checks: 0, crits: 0 },
    log: []
  });
  if (State.dialogue) Dialogue.end();
}
function startNode(id) {
  if (State.dialogue) Dialogue.end();
  return Dialogue.start(id);
}
function view() { return lastView; }
function ids() { return (view()?.choices || []).map(c => c.id); }
function chooseById(id) {
  const c = (view()?.choices || []).find(x => x.id === id);
  assert.ok(c, 'choice not found: ' + id);
  return Dialogue.choose(c.index);
}

test('Q02: до регистрации осмотр не стартует, Воном направляет к Кроссу', () => {
  reset();
  State.flags.registered = false;
  State.player.access = 1;
  assert.equal(startNode('vonom.hub'), true);
  assert.match(view().name, /Воном/i);
  assert.ok(ids().includes('unreg'));
  assert.ok(!ids().includes('start_medcheck'));
  assert.equal(Dialogue.start('vonom.medcheck.start'), false);
  assert.equal(Dialogue.start('vonom.medcheck.complete'), false);
  chooseById('unreg');
  assert.match(view()?.id || '', /vonom\.redirect_cross/);
  assert.equal(Quests.status('q_arrival_medcheck'), 'inactive');
  assert.equal(!!State.flags.f_arrival_medcheck_done, false);
});

test('Q02: после регистрации запускается и завершается первичный осмотр без дублей', () => {
  reset();
  State.flags.registered = true;
  State.flags.f_arrival_mask_issued = true;
  State.player.access = 1;
  State.inv = { masklink: 1, medkit: 1 };

  assert.equal(startNode('vonom.hub'), true);
  assert.ok(ids().includes('start_medcheck'));
  assert.ok(!ids().includes('unreg'));

  chooseById('start_medcheck');
  assert.equal(State.flags.f_vonom_contact, true);
  assert.equal(Quests.status('q_arrival_medcheck'), 'active');
  assert.equal(State.flags['found:cx_vonom'], true);
  assert.equal(State.flags['found:cx_med'], true);
  assert.equal(State.flags['found:cx_masklink'], true);
  assert.equal(State.flags['found:cx_access'], true);
  assert.equal(State.flags['found:cx_ucu'], true);
  assert.equal(!!State.flags['read:cx_med'], false);
  assert.equal(Items.count('medkit'), 2);

  assert.equal(view().id, 'vonom.medcheck.start');
  assert.match(view().text, /Считаю данные с чипа/);
  assert.deepEqual(ids(), ['scan']);
  const scanEvents=[];
  const stopScanWatch=Bus.on('sfx',n=>{if(n==='masklink_handshake')scanEvents.push({name:n,node:State.dialogue?.id})});
  chooseById('scan');
  assert.deepEqual(scanEvents,[{name:'masklink_handshake',node:'vonom.medcheck.core'}]);
  assert.equal(view().id, 'vonom.medcheck.core');
  assert.match(view().text, /никаких острых отклонений/);
  assert.equal(Items.count('medkit'), 2);
  assert.ok(ids().includes('topic_health'));
  chooseById('topic_health');
  chooseById('back_med');
  assert.equal(scanEvents.length,1);
  chooseById('finish');
  assert.equal(scanEvents.length,1);
  stopScanWatch();

  assert.equal(State.flags.f_arrival_medcheck_done, true);
  assert.equal(Quests.status('q_arrival_medcheck'), 'done');
  assert.equal(Items.count('medkit'), 2);
  assert.match(view().text, /загляните ко мне в кабинет/);
  assert.deepEqual(ids(), ['accept', 'decline', 'postpone']);

  Dialogue.end();
  assert.equal(startNode('vonom.hub'), true);
  assert.ok(!ids().includes('start_medcheck'));
  assert.ok(ids().includes('after_topics'));
  chooseById('after_topics');
  assert.ok(ids().includes('topic_services'));
  assert.ok(ids().includes('followup'));
  Dialogue.end();
  assert.equal(Dialogue.start('vonom.medcheck.start'), false);
  assert.equal(Dialogue.start('vonom.medcheck.complete'), false);
  assert.equal(Items.count('medkit'), 2);
});

test('Q02: допквест принять/отказаться/отложить; предложение можно взять позже; дублей нет', () => {
  reset();
  State.flags.registered = true;
  State.flags.f_arrival_mask_issued = true;
  State.flags.f_arrival_medcheck_done = true;
  State.flags.f_vonom_contact = true;
  State.flags.f_cross_contact = true;
  State.flags.f_cross_met = true;
  State.quests.q_arrival_medcheck = { status: 'done', stage: 2 };

  startNode('vonom.after.hub');
  chooseById('followup');
  chooseById('postpone');
  assert.equal(Quests.status('q_vonom_followup'), 'inactive');
  assert.equal(!!State.flags.f_vonom_followup_accepted, false);

  startNode('vonom.after.hub');
  chooseById('followup');
  chooseById('decline');
  assert.equal(Quests.status('q_vonom_followup'), 'inactive');
  assert.equal(State.flags.f_vonom_followup_declined, true);
  assert.equal(!!State.flags.f_vonom_followup_accepted, false);

  startNode('vonom.after.hub');
  chooseById('followup');
  chooseById('accept');
  assert.equal(State.flags.f_vonom_followup_accepted, true);
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup.stage, 0);

  startNode('vonom.after.hub');
  assert.ok(!ids().includes('followup'));
  assert.equal(Quests.status('q_vonom_followup'), 'active');

  Dialogue.end();
  assert.equal(Dialogue.start('vonom.followup.accept'), false);
});

test('Q02: старое сохранение с принятым допквестом не даёт фиктивного завершения', () => {
  reset();
  Save.apply({
    v: 3, t: Date.now(), act: 1,
    player: { hero: 'noa', name: 'НОА МЕРРИК', attrs: { body:2, reflex:2, tech:2, perception: 2, charisma: 2, will: 2 }, hp: 50, hpMax: 50, maxHp: 50, level: 1, xp: 0, xpNext: 100, credits: 100, energy: 100, access: 1, location: 'loc_main', pos: { x: 0, z: -2 }, facing: 0, status: [] },
    inv: { medkit: 1, masklink: 1 },
    quests: {},
    flags: { registered: true, f_arrival_mask_issued: true, f_cross_contact: true, f_cross_met: true, f_arrival_medcheck_done: true, f_vonom_followup_accepted: true },
    world: { items: {}, props: {} },
    stats: { kills: 0, questsDone: 0, dialogs: 0, checks: 0, crits: 0 },
    log: []
  });
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup?.stage, 0);
  assert.notEqual(Quests.status('q_vonom_followup'), 'done');
  assert.equal(Quests.status('q_arrival_medcheck'), 'done');
});

test('Q01 не ломается: регистрация Кросса по-прежнему работает', () => {
  reset();
  State.player.access = 0;
  State.inv = {};
  startNode('cross.hub');
  const got = ids();
  assert.ok(got.includes('reg_start') || got.includes('reg_who') || got.includes('reg_defer'));
  Dialogue.end();
});

test('Q01: Cross place before registration opens codex without issuing MaskLink', () => {
  reset();
  State.flags.registered = false;
  State.inv = { medkit: 1 };
  assert.equal(startNode('cross.hub'), true);
  assert.ok(ids().includes('reg_place'));
  assert.equal(chooseById('reg_place'), true);
  assert.equal(view().id, 'cross.registration.place');
  assert.equal(State.flags['found:cx_station'], true);
  assert.notEqual(State.flags['read:cx_station'], true);
  assert.equal(Items.count('masklink'), 0);
  assert.notEqual(State.flags.registered, true);
  assert.equal(chooseById('place_back'), true);
  assert.equal(view().id, 'cross.hub');
  assert.equal(view().choices.find(c => c.id === 'reg_place').picked, true);
  Dialogue.end();
  State.flags.registered = true;
  assert.equal(startNode('cross.hub'), true);
  assert.ok(!ids().includes('reg_place'));
});

test('Q02: приглашение появляется сразу после осмотра и принимается без отдельного меню', () => {
  reset();
  State.flags.registered = true;
  startNode('vonom.hub');
  chooseById('start_medcheck');
  chooseById('scan');
  chooseById('finish');
  chooseById('accept');
  assert.equal(view().id, 'vonom.followup.accept');
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(Items.count('medkit'), 2);
  Dialogue.advance();
  assert.equal(view().id, 'vonom.after.hub');
  assert.ok(!ids().includes('followup'));
});

test('Q02: отложить просьбу, загрузить, отказаться и вернуться без раскрытия личной темы', () => {
  reset();
  assert.equal(startNode('cross.hub'), true);
  assert.equal(chooseById('reg_start'), true);
  assert.equal(chooseById('verify_help'), true);
  assert.equal(Dialogue.advance(), true);
  assert.equal(chooseById('topic_directions'), true);
  assert.equal(chooseById('dir_vonom'), true);
  assert.equal(Dialogue.advance(), true);
  assert.equal(chooseById('hub_end'), true);
  assert.equal(startNode('vonom.hub'), true);
  for (const id of ['start_medcheck', 'scan', 'finish', 'postpone']) {
    assert.equal(chooseById(id), true);
  }
  assert.equal(view().id, 'vonom.followup.postpone');
  assert.equal(Dialogue.advance(), true);
  assert.ok(ids().includes('followup'));
  assert.equal(chooseById('personal_arrivals'), true);
  assert.equal(chooseById('aq_vonom_private'), true);
  assert.doesNotMatch(view().text, /дочь|дочери/i);
  assert.equal(chooseById('aq_vonom_private_after'), true);
  Dialogue.end();

  for (const answer of ['decline', 'accept']) {
    const saved = Save.serialize();
    reset();
    assert.equal(Save.apply(JSON.parse(saved)), true);
    assert.equal(State.player.location, 'loc_main');
    assert.equal(State.flags.f_noa_vonom_evasive, true);
    assert.ok(!State.flags.f_noa_vonom_confided);
    assert.equal(Quests.status('q_vonom_followup'), 'inactive');
    assert.equal(!!State.flags.f_vonom_followup_declined, answer === 'accept');
    assert.equal(startNode('vonom.after.hub'), true);
    assert.equal(chooseById('followup'), true);
    assert.equal(chooseById(answer), true);
    Dialogue.end();
  }
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(Quests.stage('q_vonom_followup'), 0);
  assert.equal(startNode('vonom.after.hub'), true);
  assert.ok(!ids().includes('followup'));
  assert.ok(!State.flags.f_vonom_office_visit);
  assert.equal(State.player.xp, 25);
  assert.equal(Items.count('medkit'), 2);
  Dialogue.end();
});

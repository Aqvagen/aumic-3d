/* tests/core-state.test.js · контейнер состояния и намерения.
   Запуск: node --test tests/
   Импортируется боевой src/core.js. window и localStorage подставлены
   до импорта: правила пишут в localStorage только через Store (под try),
   а RulesApi вешают на window — в Node его нет. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

const { State, Items, Skill, Dialogue, Bus, Save, Game, applyEffect } = await import('../src/core.js');
const { getState, patchState, setState, createState, stateBus } = await import('../src/core/state.js');
const { applyIntent, dispatch, registerIntent, listIntents } = await import('../src/core/intents.js');
const { ITEMS, QUESTS, CONFIG } = await import('../src/data.js');
/* величина лечения аптечки — из данных, а не число в тесте: реестр ItemUSES */
const { ITEM_USES } = await import('../src/games.js');
/* здоровье героя — формула боя из данных, а не число в коде: 10 × тело */
const COMBAT = JSON.parse(readFileSync(new URL('../assets/data/combat.json', import.meta.url), 'utf8'));

test('чтение State идёт из контейнера', () => {
  assert.equal(State.inv.medkit, 1);
  assert.equal(State.player.hp, 14+4*State.player.attrs.body+2*Math.max(...Object.values(State.player.attrs)));
  /* максимум — та же величина под двумя именами: боевое maxHp и прежнее hpMax */
  assert.equal(State.player.hpMax, State.player.hp);
  assert.equal(State.player.maxHp, State.player.hp);
  assert.equal(getState().inv, State.inv);
  assert.equal(getState().player, State.player);
});

test('patchState виден через State и даёт change по ключу', () => {
  const keys = [];
  const off = stateBus.on('change', k => keys.push(k));
  patchState(s => { s.inv.medkit = 2; });
  off();
  assert.equal(State.inv.medkit, 2);
  assert.ok(keys.includes('inv'));
});

test('запись в корень через прокси State идёт через контейнер', () => {
  const keys = [];
  const off = stateBus.on('change', k => keys.push(k));
  State.started = true;
  off();
  assert.equal(getState().started, true);
  assert.ok(keys.includes('started'));
  State.started = false;
});

test('реестр: намерения коопа, включая ход разговора', () => {
  assert.deepEqual(listIntents().sort(),
    ['arrivalRoomEntered', 'baggageTransfer', 'checkSkill', 'chooseClassSkill', 'chooseTalent', 'deleteSave', 'droneAction', 'enterLocation', 'importSave', 'interact', 'itemDrop', 'itemEquip', 'itemEquipSet', 'itemPickup',
      'itemRemove', 'itemUnequip', 'linkCodexItem', 'loadGame', 'merchantExchange', 'merchantTrade', 'move', 'questAdvance',
      'questStart', 'readCodex', 'readKnowledge', 'saveGame', 'setFact', 'spendProgress', 'talk',
      'talkAdvance', 'talkChoose', 'talkEnd', 'useItem']);
});

test('talk применяется и возвращает событие', () => {
  const res = applyIntent('talk', { nodeId: 'act1.intro' });
  assert.equal(res.ok, true);
  assert.equal(res.events[0].type, 'talk');
  assert.equal(State.dialogue.id, 'act1.intro');
  Dialogue.end();
});

test('неизвестный узел — отказ, не исключение', () => {
  assert.deepEqual(applyIntent('talk', { nodeId: 'nope' }), { ok: false, error: 'no_such_node', events: [], result: null });
});

test('useItem тратит предмет и лечит', () => {
  patchState(s => { s.inv.medkit = 1; s.player.hp = 10; });
  const healed = [];
  const off = Bus.on('item:heal', hp => healed.push(hp));
  const res = applyIntent('useItem', { id: 'medkit' });
  off();
  assert.equal(res.ok, true);
  /* Ожидание изменилось: лечение аптечки — число из данных
     (assets/data/config.json → economy.medkit.hp, было 40, стало 20), а
     максимум героя — формула боя 10 × тело 2 = 50. Поэтому 10 + 20 = 30,
     а не 50: проверяем «лечит на величину из данных в пределах максимума»,
     а не прежнее число 50. */
  assert.equal(State.player.hp, Math.min(State.player.hpMax, 10 + ITEM_USES.medkit.hp));
  assert.deepEqual(healed, [State.player.hp]);
  assert.equal(Items.count('medkit'), 0);
});

test('useItem без предмета — отказ', () => {
  assert.equal(applyIntent('useItem', { id: 'medkit' }).error, 'no_item');
});

test('Q01: контакт, регистрация, темы открывают кодекс и маршрут Миры', () => {
  const before = structuredClone(getState());
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  try {
    Game.newGame(1, { intro: false });
    assert.equal(State.quests.q_arrival_registration.status, 'active');
    assert.equal(State.quests.q_arrival_registration.stage, 0);
    assert.equal(State.quests.q_order, undefined);
    assert.equal(Items.count('masklink'), 0);
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(State.flags.f_cross_contact, true);
    assert.equal(State.quests.q_arrival_registration.stage, 0);
    assert.equal(choose('reg_start'), true);
    assert.equal(State.dialogue.id, 'cross.registration.verify');
    assert.equal(choose('verify_help'), true);
    assert.equal(State.dialogue.id, 'cross.registration.setup_helped');
    assert.equal(State.quests.q_arrival_registration.stage, 1);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(State.quests.q_arrival_medcheck?.status, 'active');
    assert.equal(State.quests.q_arrival_assignment?.status, 'active');
    assert.equal(State.flags.registered, true);
    assert.equal(Items.count('masklink'), 1);
    assert.ok(Dialogue.advance());
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    assert.equal(State.flags['found:cx_station'], undefined);
    assert.equal(choose('topic_station'), true);
    assert.equal(State.flags['found:cx_station'], true);
    assert.equal(State.flags['read:cx_station'], undefined);
    assert.equal(choose('station_back'), true);
    for (const [topic, back, id] of [
      ['topic_mask', 'mask_help_back', 'cx_masklink'],
      ['topic_access', 'access_back', 'cx_access'],
      ['topic_ucu', 'ucu_back', 'cx_ucu']
    ]) {
      assert.equal(choose(topic), true, topic);
      assert.equal(State.flags['found:' + id], true, id);
      assert.equal(State.flags['read:' + id], undefined, id);
      assert.equal(choose(back), true, back);
    }
    assert.equal(choose('topic_communication'), true);
    assert.equal(choose('comm_back'), true);
    assert.equal(choose('topic_directions'), true);
    assert.equal(State.dialogue.id, 'cross.registration.directions');
    assert.equal(choose('dir_mira'), true);
    assert.equal(State.dialogue.id, 'cross.registration.route_mira');
    assert.equal(State.flags.f_arrival_directions, true);
    assert.equal(State.flags.f_arrival_route_mira, true);
    assert.notEqual(State.flags.f_arrival_route_vonom, true);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(Items.count('masklink'), 1);
    assert.ok(Dialogue.advance());
    Dialogue.end();
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_questions'), true);
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    assert.equal(choose('topic_directions'), true);
    assert.equal(choose('dir_mira'), false, 'повторный маршрут не проходит');
    Dialogue.end();
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(Items.count('masklink'), 1);
  } finally { setState(before); }
});

test('Q01: прерывание, возврат и маршрут Вонома без дубля MaskLink', () => {
  const before = structuredClone(getState());
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  try {
    Game.newGame(1, { intro: false });
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(State.quests.q_arrival_registration.stage, 0);
    assert.equal(choose('reg_defer'), true);
    assert.equal(State.dialogue.id, 'cross.registration.defer');
    Dialogue.end();
    assert.equal(State.quests.q_arrival_registration.status, 'active');
    assert.equal(State.quests.q_arrival_registration.stage, 0);
    assert.equal(State.flags.registered, undefined);
    assert.equal(Items.count('masklink'), 0);
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_who'), true);
    assert.equal(State.dialogue.id, 'cross.registration.who');
    assert.equal(choose('who_defer'), true);
    Dialogue.end();
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_start'), true);
    assert.equal(choose('verify_mask'), true);
    assert.equal(State.dialogue.id, 'cross.registration.mask_before');
    assert.equal(choose('mask_help'), true);
    assert.equal(State.dialogue.id, 'cross.registration.setup_helped');
    assert.equal(Items.count('masklink'), 1);
    assert.equal(State.quests.q_arrival_registration.stage, 1);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(State.quests.q_arrival_medcheck?.status, 'active');
    assert.equal(State.quests.q_arrival_assignment?.status, 'active');
    Dialogue.end();
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_resume'), true);
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    assert.equal(choose('topic_directions'), true);
    assert.equal(choose('dir_vonom'), true);
    assert.equal(State.dialogue.id, 'cross.registration.route_vonom');
    assert.equal(State.flags.f_arrival_directions, true);
    assert.equal(State.flags.f_arrival_route_vonom, true);
    assert.equal(State.flags.f_arrival_route_mira, undefined);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    Dialogue.end();
    assert.equal(Items.count('masklink'), 1);
  } finally { setState(before); }
});

test('Q01: старое сохранение получает доступ к кодексу и не теряет MaskLink', () => {
  const before = structuredClone(getState());
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  try {
    const old = {
      v: 3, act: 1,
      player: {
        hero: 'noa', hp: 50, hpMax: 50,
        attrs: { body: 2, reflex: 2, tech: 2, perception: 2, charisma: 2, will: 2 },
        location: 'loc_main', pos: { x: 0, z: 0.8 }, facing: 3.14
      },
      inv: { masklink: 1, medkit: 1 },
      quests: { q_order: { status: 'done', stage: 3 } },
      flags: {
        registered: true, f_cross_met: true, f_shift_open: true,
        f_order_taken: true, f_term_ok: true, f_order_done: true,
        'found:cx_access': true, 'read:cx_ucu': true
      },
      world: { night: false }, stats: { dialogs: 1, checks: 0 }, log: []
    };
    assert.equal(Save.apply(old), true);
    assert.equal(State.inv.masklink, 1);
    assert.equal(State.flags.registered, true);
    assert.equal(State.flags.f_arrival_mask_issued, true);
    assert.equal(State.flags.f_cross_contact, true);
    assert.equal(State.flags['found:cx_access'], true);
    assert.equal(State.flags['read:cx_ucu'], true);
    assert.equal(!!State.flags['found:cx_ucu'],false);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(State.quests.q_arrival_registration.stage, 1);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(State.quests.q_arrival_medcheck?.status, 'active');
    assert.equal(State.quests.q_arrival_assignment?.status, 'active');
    assert.equal(State.quests.q_order.status, 'done');
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_resume'), true);
    assert.equal(choose('topic_directions'), true);
    assert.equal(choose('dir_vonom'), true);
    assert.equal(State.quests.q_arrival_registration.status, 'done');
    assert.equal(State.inv.masklink, 1);
    Dialogue.end();
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('legacy_work'), true);
    assert.equal(State.dialogue.id, 'cross.topic_work');
    Dialogue.end();
  } finally { setState(before); }
});

test('Q01: прямой talk и setFact не обходят выдачу и закрытие', () => {
  const before = structuredClone(getState());
  try {
    Game.newGame(1, { intro: false });
    for (const node of [
      'cross.registration.setup_self', 'cross.registration.setup_helped',
      'cross.registration.route_vonom', 'cross.registration.route_mira',
      'cross.reg', 'cross.work', 'cross.turnin', 'mira.order'
    ]) assert.equal(Dialogue.start(node), false, node);
    // legacy issue node must not grant mask/xp/registration
    Dialogue.start('cross.registration.issue');
    Dialogue.end();
    assert.equal(State.flags.registered, undefined);
    assert.equal(State.flags.f_arrival_directions, undefined);
    assert.equal(Items.count('masklink'), 0);
    assert.equal(applyIntent('setFact', { id: 'registered' }).error, 'story_fact');
    assert.equal(applyIntent('setFact', { id: 'f_arrival_directions' }).error, 'story_fact');
  } finally { setState(before); }
});

test('Q01: недоступные скрыты, picked помечается, once исчезает, reload сохраняет', () => {
  const before = structuredClone(getState());
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  let view = null;
  const onView = v => { view = v; };
  Bus.on('dialogue', onView);
  try {
    Game.newGame(1, { intro: false });
    assert.ok(Dialogue.start('cross.hub'));
    // reg_resume/reg_questions require registered flag -> hidden
    const ids = () => (view.choices || []).map(c => c.id);
    const indexes = () => (view.choices || []).map(c => c.index);
    assert.ok(!ids().includes('reg_resume'));
    assert.ok(!ids().includes('reg_questions'));
    // visible choices keep original indexes (no numbering holes in data mapping)
    const idxs = indexes();
    assert.deepEqual(idxs, [...idxs].sort((a,b)=>a-b));
    assert.ok(idxs.every(Number.isInteger));
    // numeric/keyboard selection uses visible slot, but dispatch uses original index:
    // first visible choice is reg_start (original index 0 in data)
    assert.equal(view.choices[0].id, 'reg_start');
    assert.equal(view.choices[0].index, 0);

    // Go through help path to register
    assert.equal(choose('reg_start'), true); // original index
    assert.equal(State.dialogue.id, 'cross.registration.verify');
    assert.equal(choose('verify_help'), true);
    assert.equal(State.flags.registered, true);

    // After registration, hub shows registered topics; one-shot reg_start was used
    assert.ok(Dialogue.advance()); // setup_helped -> hub
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    assert.ok(!ids().includes('reg_start')); // once used, hidden
    assert.ok(ids().includes('topic_station'));
    // repeatable topic not picked yet
    const station = view.choices.find(c => c.id === 'topic_station');
    assert.equal(station.picked, false);

    // choose station topic (legal choice)
    assert.equal(choose(station.index), true);
    assert.equal(State.dialogue.id, 'cross.registration.station');
    assert.equal(choose('station_back'), true); // explicit back among the new follow-up choices
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    const stationAfter = view.choices.find(c => c.id === 'topic_station');
    assert.equal(stationAfter.picked, true); // marked as discussed
    assert.equal(stationAfter.enabled, true); // still available

    // state persists after save/load (reload equivalent)
    const saved = JSON.parse(Save.exportJSON());
    assert.equal(saved.flags['picked:cross.registration.hub:topic_station'], true);
    assert.equal(Save.apply(saved), true);
    assert.equal(State.flags['picked:cross.registration.hub:topic_station'], true);
    // open hub again - picked marker remains
    assert.ok(Dialogue.start('cross.hub'));
    // after registration reg_resume/reg_questions become available
    assert.ok(ids().includes('reg_questions') || ids().includes('reg_resume'));
    // reg_start was once-used before save -> still hidden
    assert.ok(!ids().includes('reg_start'));
    // go to registration hub and confirm picked marker persisted
    const resumeId = ids().includes('reg_questions') ? 'reg_questions' : 'reg_resume';
    assert.equal(choose(resumeId), true);
    assert.equal(State.dialogue.id, 'cross.registration.hub');
    const stationReloaded = view.choices.find(c => c.id === 'topic_station');
    assert.equal(stationReloaded.picked, true);
  } finally {
    Bus.off('dialogue', onView);
    setState(before);
  }
});

test('Диалог: все варианты недоступны — нет тупика, advance закрывает/продолжает', async () => {
  const before = structuredClone(getState());
  const { DIALOGUES } = await import('../src/data.js');
  const tmpId = '__test_deadend__';
  const nextId = '__test_deadend_next__';
  try {
    DIALOGUES[tmpId] = {
      speaker: 'cross',
      text: 'dlg.cross.registration.hub',
      next: nextId,
      choices: [
        { id: 'x', text: 'dlg.cross.registration.opt.yes', next: nextId, cond: { flag: 'nope' } }
      ]
    };
    DIALOGUES[nextId] = { speaker: 'cross', text: 'dlg.cross.registration.hub', end: true };
    Game.newGame(1, { intro: false });
    assert.ok(Dialogue.start(tmpId));
    // choice is hidden by cond
    let view = null;
    const onView = v => { view = v; };
    Bus.on('dialogue', onView);
    // re-enter to capture view
    Dialogue._enter(tmpId);
    assert.deepEqual(view.choices, []);
    // advance should work (no dead end)
    assert.equal(Dialogue.advance(), true);
    assert.equal(State.dialogue.id, nextId);
    Bus.off('dialogue', onView);
  } finally {
    delete DIALOGUES[tmpId];
    delete DIALOGUES[nextId];
    setState(before);
  }
});

test('Q01: self-setup [Техника] успех/провал дают одну выдачу, без bypass', async () => {
  const before = structuredClone(getState());
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  let view = null;
  const onView = v => { view = v; };
  Bus.on('dialogue', onView);
  const random = Math.random;
  try {
    // FAIL path
    Game.newGame(1, { intro: false });
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_start'), true);
    assert.equal(State.dialogue.id, 'cross.registration.verify');
    const self = view.choices.find(c => c.id === 'verify_self');
    assert.ok(self);
    assert.deepEqual(self.check, { attr: 'tech', dc: 10 });
    Math.random = () => 0; // roll 1 -> fail
    assert.equal(choose('verify_self'), true);
    await new Promise(r => setTimeout(r, 950));
    assert.equal(State.dialogue.id, 'cross.registration.setup_helped');
    assert.equal(State.flags.registered, true);
    assert.equal(Items.count('masklink'), 1);
    assert.equal(State.player.xp, 15); // issued once
    // cannot get second issuance by direct talk
    Dialogue.end();
    Dialogue.start('cross.registration.issue');
    Dialogue.end();
    assert.equal(Items.count('masklink'), 1);
    assert.equal(State.player.xp, 15);

    // SUCCESS path (fresh game)
    Bus.off('dialogue', onView);
    setState(before);
    Bus.on('dialogue', onView);
    Math.random = () => 0.99; // roll 20 -> success
    Game.newGame(1, { intro: false });
    assert.ok(Dialogue.start('cross.hub'));
    assert.equal(choose('reg_start'), true);
    assert.equal(choose('verify_self'), true);
    await new Promise(r => setTimeout(r, 950));
    assert.equal(State.dialogue.id, 'cross.registration.setup_self');
    assert.equal(State.flags.registered, true);
    assert.equal(Items.count('masklink'), 1);
    assert.equal(State.player.xp, 15);
    assert.ok(Dialogue.advance());
    assert.equal(State.dialogue.id, 'cross.registration.hub');
  } finally {
    Math.random = random;
    Bus.off('dialogue', onView);
    setState(before);
  }
});

test('Q01: четыре базовые записи справочника закрыты до регистрации или фактического знакомства', async () => {
  const codex = JSON.parse(readFileSync(new URL('../assets/data/codex.json', import.meta.url), 'utf8'));
  for (const id of ['cx_station', 'cx_masklink', 'cx_access', 'cx_ucu']) {
    assert.ok(codex.entries[id], id);
    assert.notEqual(codex.entries[id].discover?.always, true, id);
    const {codexStatus}=await import('../src/core/codex-visibility.js');
    assert.equal(codexStatus(codex.entries[id],id,{flags:{}}),'hidden',id);
    assert.equal(codexStatus(codex.entries[id],id,{flags:{registered:true}}),['cx_station','cx_masklink'].includes(id)?'new':'hidden',id);
    assert.equal(codexStatus(codex.entries[id],id,{flags:{['found:'+id]:true}}),'new',id);
  }
});

test('смена, наряд и контур проходят по порядку, без повторных списаний и наград', async () => {
  const { Games } = await import('../src/core.js');
  const { PROPS } = await import('../src/data.js');
  const before = structuredClone(getState()), old = PROPS.main_term, random = Math.random;
  const choose = choice => applyIntent('talkChoose', { choice }).ok;
  try {
    PROPS.main_term = { terminal: true };
    Game.newGame(1, { intro: false });
    assert.equal(State.quests.q_order, undefined);
    assert.equal(State.quests.q_arrival_registration.status, 'active');
    assert.equal(applyIntent('questStart', { id: 'q_order' }).ok, false);
    assert.equal(Dialogue.start('cross.work'), false);
    assert.equal(Dialogue.start('mira.hub'), true);
    assert.equal(choose('order'), false);
    Dialogue.end();
    assert.equal(Games.terminalCheck('main_term').error, 'order_required');
    assert.equal(Object.hasOwn(State.player,'energy'),false);
    /* старый наряд доступен только сохранению, где регистрация и смена уже были */
    State.flags.registered = true;
    State.flags.f_shift_open = true;
    assert.ok(Dialogue.start('cross.hub') && choose('legacy_work') && choose('work'));
    assert.equal(State.quests.q_order.stage, 0);
    assert.ok(Dialogue.advance());
    assert.equal(choose('work'), false);
    assert.equal(choose('turnin'), false);
    Dialogue.end();
    assert.ok(Dialogue.start('mira.hub') && choose('order'));
    Dialogue.end();
    assert.equal(State.quests.q_order.stage, 1);
    Math.random = () => 0;
    assert.equal(Games.terminalCheck('main_term').success, false);
    assert.equal(State.quests.q_order.stage, 1);
    Math.random = () => 0.99;
    assert.equal(Games.terminalCheck('main_term').success, true);
    assert.equal(State.quests.q_order.stage, 2);
    assert.equal(Games.terminalCheck('main_term').error, 'terminal_done');
    assert.equal(Object.hasOwn(State.player,'energy'),false);
    assert.ok(Dialogue.start('cross.hub') && choose('legacy_work') && choose('turnin'));
    assert.equal(State.quests.q_order.status, 'done');
    Dialogue.end();
    assert.ok(Dialogue.start('cross.hub') && choose('legacy_work'));
    assert.equal(choose('turnin'), false);
    Dialogue.end();
  } finally {
    Math.random = random;
    if (old) PROPS.main_term = old; else delete PROPS.main_term;
    setState(before);
  }
});

test('checkSkill возвращает бросок, Skill.check — та же обёртка', () => {
  const res = applyIntent('checkSkill', { attr: 'tech', dc: 11 });
  assert.equal(res.ok, true);
  assert.equal(res.result.attr, 'tech');
  assert.equal(typeof res.result.success, 'boolean');
  assert.equal(typeof Skill.check('tech', 11).success, 'boolean');
});

test('выведенный герой не действует', () => {
  patchState(s => { s.player.hp = 0; });
  assert.equal(applyIntent('checkSkill', { attr: 'tech', dc: 11 }).error, 'hero_down');
  assert.equal(Skill.check('tech', 11).success, false);
  patchState(s => { s.player.hp = 100; });
});

test('dispatch рассылает события намерения в stateBus', () => {
  const seen = [];
  const off = stateBus.on('testPing', p => seen.push(p));
  registerIntent('testPing', () => ({ ok: true, events: [{ type: 'testPing', payload: { n: 1 } }] }));
  const res = dispatch({ name: 'testPing' });
  off();
  assert.equal(res.ok, true);
  assert.deepEqual(seen, [{ n: 1 }]);
});

test('move меняет позицию через patchState', () => {
  dispatch({ name: 'move', payload: { x: 1.5, z: -2 } });
  assert.equal(State.player.pos.x, 1.5);
  assert.equal(State.player.pos.z, -2);
  assert.equal(applyIntent('move', { x: 'nope', z: 0 }).error, 'bad_position');
});

test('interact и questStart отказывают на неизвестной цели', () => {
  assert.equal(applyIntent('interact', { tag: 'nope' }).error, 'no_such_prop');
  assert.equal(applyIntent('questStart', { id: 'nope' }).error, 'no_such_quest');
});

test('экипировка второго предмета в тот же слот возвращает первый в инвентарь', () => {
  const SLOT = 'handR';
  /* Второго предмета с тем же слотом в данных нет — стенд подставляет свой. */
  ITEMS.test_gear = { name: 'Тестовый клинок', slot: SLOT };
  patchState(s => {
    s.player.gear[SLOT] = 'cf_sting';
    delete s.inv.cf_sting;
    s.inv.test_gear=1;
  });
  assert.equal(Items.equip('test_gear'), true);
  assert.equal(Items.equipped(SLOT), 'test_gear');
  assert.equal(Items.count('cf_sting'), 1);          /* снятый — в сумке */
  assert.ok(State.log[0].text.includes('Снят'));     /* и запись в журнале */
  delete ITEMS.test_gear;
  patchState(s => { s.player.gear[SLOT] = 'cf_sting'; delete s.inv.cf_sting; });
});

test('одноручное надевается в левую руку, правая остаётся своей', () => {
  /* числа рук — assets/data/combat.json: glasshot hands 1, pressureline hands 2 */
  patchState(s => {
    s.player.gear.handL = null; s.player.gear.handR = 'cf_sting';
    s.inv.glasshot=1;
  });
  assert.equal(Items.equip('glasshot', 'handL'), true);
  assert.equal(Items.equipped('handL'), 'glasshot');
  assert.equal(Items.equipped('handR'), 'cf_sting');
  patchState(s => { s.player.gear.handL = null; s.player.gear.handR = 'cf_sting'; delete s.inv.glasshot; });
});

test('reserve takes one slot regardless of former hand count and returns only that slot item',()=>{
 const before=structuredClone(getState());try{
  State.player.gear={handL:'glasshot',handR:'cf_sting'};State.inv={pressure_line:1};
  assert.equal(Items.equip('pressure_line','handL'),true);
  assert.equal(Items.equipped('handR'),'cf_sting');assert.equal(Items.equipped('handL'),'pressure_line');
  assert.equal(Items.count('glasshot'),1);assert.equal(Items.count('cf_sting'),0);
 }finally{setState(before);}
});
test('legacy duplicate two-hand record does not duplicate refund when changing reserve',()=>{
 const before=structuredClone(getState());try{
  State.player.gear={handL:'pressure_line',handR:'pressure_line'};State.inv={glasshot:1};
  assert.equal(Items.equip('glasshot','handL'),true);assert.equal(Items.equipped('handR'),'pressure_line');assert.equal(Items.count('pressure_line'),0);
  assert.equal(Items.equipped('handL'),'glasshot');
 }finally{setState(before);}
});

test('смена снаряжения шлёт событие gear: бой берёт новое оружие без перезапуска', () => {
  const seen = [];
  const off = Bus.on('gear', g => seen.push(g));
  patchState(s => { s.player.gear.handR = null; s.inv.glasshot=1; });
  assert.equal(Items.equip('glasshot'), true);
  off();
  assert.ok(seen.length >= 1, 'событие gear не отправлено');
  assert.equal(seen[seen.length - 1].handR, 'glasshot');
  assert.equal(Items.equipped('handR'), 'glasshot');
  patchState(s => { s.player.gear.handR = 'cf_sting'; delete s.inv.glasshot; });
});

test('active and reserve weapons preserve inventory and swapping uses active damage only',()=>{
 const before=structuredClone(getState());try{
  State.player.gear={handR:'cf_sting',handL:null};State.inv={cf_sting:1,pressure_line:1};
  assert.equal(Items.equip('pressure_line','handL'),true);assert.equal(Items.count('pressure_line'),0);
  assert.equal(Items.equip('cf_sting','handL'),false);
  assert.equal(Items.damage(),COMBAT.weapons.cfsting.dice+' + '+COMBAT.weapons.cfsting.bonus);
  const inv=JSON.stringify(State.inv);assert.equal(Items.swapWeapons(),true);assert.equal(Items.equipped('handR'),'pressure_line');assert.equal(Items.equipped('handL'),'cf_sting');
  assert.equal(Items.damage(),COMBAT.weapons.pressureline.dice);assert.equal(JSON.stringify(State.inv),inv);
 }finally{setState(before);}
});

test('базовая защита берётся из правил попадания и надетой брони', () => {
  const before = structuredClone(getState());
  try {
    State.player.gear = { body: 'cf_vest' };
    State.inv = { cf_vest: 1, riot_vest: 1 };
    assert.equal(Items.defense(), COMBAT.rules.hitBase + COMBAT.armors.cfvest.def);
    assert.equal(Items.equip('cf_vest'), true);
    assert.equal(Items.count('cf_vest'), 1);
    assert.equal(Items.equip('riot_vest'), true);
    assert.equal(Items.count('cf_vest'), 2);
    assert.equal(Items.defense(), COMBAT.rules.hitBase + COMBAT.armors.riotvest.def);
    State.player.gear.body = null;
    assert.equal(Items.defense(), COMBAT.rules.hitBase);
  } finally { setState(before); }
});

test('отказ записи не подтверждает saveGame, не затирает слот и не применяет импорт', () => {
  const storage = globalThis.localStorage;
  const saved = [], notices = [];
  const off = Bus.on('saved', time => saved.push(time));
  const offToast = Bus.on('toast', info => notices.push(info.kind));
  const old = Save.serialize(), hp = State.player.hp;
  try {
    let slot = old;
    globalThis.localStorage = {
      getItem: () => slot,
      setItem() { throw new Error('QuotaExceededError'); }
    };
    assert.equal(applyIntent('saveGame', {}).error, 'save_failed');
    assert.equal(Save.save(true), false);
    const imported = JSON.parse(old);
    imported.player.hp = 1;
    assert.equal(Save.importJSON(JSON.stringify(imported)), false);
    assert.equal(State.player.hp, hp);
    assert.equal(slot, old);
    assert.deepEqual(saved, []);
    assert.deepEqual(notices, ['bad', 'bad']);
    slot = null;
    assert.equal(applyIntent('saveGame', { silent: true }).ok, false);
    assert.equal(Save.has(), false);
    assert.deepEqual(saved, []);
    globalThis.localStorage.setItem = (key, raw) => { if (key.startsWith(CONFIG.saveKey+':slots:solo:')) slot = raw; };
    assert.equal(applyIntent('saveGame', { silent: true }).ok, true);
    assert.equal(Save.has(), true);
    assert.equal(saved.length, 1);
  } finally { off(); offToast(); globalThis.localStorage = storage; }
});

test('продолжение передаёт движку комнату и конечные координаты, новая игра начинает с точки входа', () => {
  const before = structuredClone(getState()), storage = globalThis.localStorage;
  const arrivals = [];
  const off = Bus.on('loaded', (_, restore) => arrivals.push(restore));
  try {
    let slot = null;
    globalThis.localStorage = {
      getItem: () => slot, setItem: (_, raw) => { slot = raw; }, removeItem: () => { slot = null; }
    };
    Object.assign(State.player, { location: 'loc_corridor', pos: { x: 0, z: 8 }, facing: -1.5 });
    assert.equal(Save.save(true), true);
    State.player.location = 'loc_main';
    State.player.pos.z = -2;
    assert.equal(Game.continueGame(), true);
    assert.deepEqual(arrivals.at(-1), { roomId: 'loc_corridor', pose: { x: 0, z: 8, facing: -1.5 } });
    assert.equal(State.player.location, 'loc_corridor');
    assert.deepEqual(State.player.pos, { x: 0, z: 8 });
    assert.equal(State.player.facing, -1.5);
    assert.equal(Save.apply({ v: 3, player: { hpMax: 63, hp: 49 } }), true);
    assert.equal(State.player.maxHp, 26);
    assert.equal(State.player.hp, Math.round(49*26/63));
    assert.deepEqual(arrivals.at(-1), { roomId: CONFIG.player.spawn.location, pose: null });
    assert.equal(Save.apply({ v: 3, player: { location: 'loc_corridor', pos: { x: Infinity, z: 8 } } }), true);
    assert.deepEqual(arrivals.at(-1), { roomId: 'loc_corridor', pose: null });
    assert.equal(Save.apply({ v: 3, player: null }), false);
    assert.equal(Save.apply({ v: 2, player: {} }), false);
    assert.equal(arrivals.length, 3);
    Game.newGame(1, { intro: false });
    assert.equal(arrivals.length, 4);
    assert.equal(arrivals.at(-1), undefined);
  } finally { off(); setState(before); globalThis.localStorage = storage; }
});

test('флаг эффекта идёт через fact: и двигает стадию наряда', () => {
  QUESTS.test_fact_q = {
    title: 't',
    stages: [{ text: 'шаг 1', event: 'fact:f_test_flag' }, { text: 'шаг 2' }]
  };
  patchState(s => {
    delete s.flags.f_test_flag;
    s.quests.test_fact_q = { status: 'active', stage: 0 };
  });
  applyEffect({ flag: 'f_test_flag' });
  assert.equal(State.flags.f_test_flag, true);
  assert.equal(State.quests.test_fact_q.stage, 1);
  delete QUESTS.test_fact_q;
  patchState(s => { delete s.flags.f_test_flag; delete s.quests.test_fact_q; });
});

test('setState меняет содержимое на месте, прокси не устаревает', () => {
  const root = getState();
  const backup = structuredClone(root);
  setState({ inv: { medkit: 5 }, player: { hp: 7 }, started: false });
  assert.equal(getState(), root);
  assert.equal(State.inv.medkit, 5);
  assert.equal(State.player.hp, 7);
  createState(backup);
});

test('createState сбрасывает корень для чистого старта', () => {
  createState({ inv: { medkit: 1 }, player: { hp: 100 }, started: false });
  assert.equal(State.inv.medkit, 1);
  assert.equal(State.player.hp, 100);
});

test('codex.json: нет кириллицы', () => {
  const raw = readFileSync(new URL('../assets/data/codex.json', import.meta.url), 'utf8');
  assert.equal(/[А-Яа-яЁё]/.test(raw), false);
});

test('codex.json: все ключи cx.* присутствуют в ru.json', () => {
  const codex = JSON.parse(readFileSync(new URL('../assets/data/codex.json', import.meta.url), 'utf8'));
  /* словарь ru разбит на части assets/data/lang/ru/*.json — сливаем */
  const ru = {};
  for (const name of ['codex.json', 'combat.json', 'dialogues.json', 'quests.json',
    'world.json', 'characters.json', 'items.json', 'interface.json']) {
    Object.assign(ru, JSON.parse(readFileSync(new URL('../assets/data/lang/ru/' + name, import.meta.url), 'utf8')));
  }
  const missing = [];
  function walk(v) {
    if (typeof v === 'string') {
      if (v.startsWith('cx.') && ru[v] === undefined) missing.push(v);
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (v && typeof v === 'object') Object.values(v).forEach(walk);
  }
  walk(codex);
  assert.deepEqual(missing, []);
});

test('src/: нет видимых кириллических литералов (без комментариев/console/throw/log)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const base = fileURLToPath(new URL('..', import.meta.url));
  function walk(dir, out) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, out);
      else if (/\.js$/i.test(e.name)) out.push(p);
    }
  }
  const files = [];
  walk(root, files);
  const hits = [];
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
    let inBlock = false;
    lines.forEach((line, i) => {
      let code = line;
      if (inBlock) { if (code.includes('*/')) { inBlock = false; code = code.split('*/').slice(1).join('*/'); } else return; }
      while (code.includes('/*')) { const a = code.indexOf('/*'); const b = code.indexOf('*/', a + 2); if (b >= 0) { code = code.slice(0, a) + code.slice(b + 2); } else { inBlock = true; code = code.slice(0, a); break; } }
      const sl = code.indexOf('//');
      if (sl >= 0) code = code.slice(0, sl);
      if (!/[А-Яа-яЁё]/.test(code)) return;
      if (/console\./.test(code)) return;
      if (/\bthrow\b/.test(code)) return;
      if (/\b(?:log|warn|warnOf|fail|trace|traceAlways|note|broken)\s*\(/.test(code)) return;
      if (/new Error\s*\(/.test(code)) return;
      if (/warnings\.push\s*\(/.test(code)) return;
      if (/reject\s*\(/.test(code)) return;
      if (/^\s*[+?]/.test(code)) return;
      if (/^\s*:/.test(code)) return;
      if (/^\s*['"`]/.test(code)) return;
      if (/\bpalette\b/.test(code)) return;
      if (/\bconst\s+text\s*=/.test(code)) return;
      // ??????????????? ?????? ?????? ????/?????? (?? UI)
      if (/\b(?:pending|msgOf)\b/.test(code)) return;
      if (/^return\s+['"`]/.test(code.trim())) return;
      if (!/["'\x60][^"'\x60]*[А-Яа-яЁё]/.test(code)) return;
      hits.push(path.relative(base, f).replace(/\\/g, '/') + ':' + (i + 1) + ': ' + code.trim().slice(0, 120));
    });
  }
  assert.deepEqual(hits, []);
});

test('меню после монтирования реагирует на появление и исчезновение сохранения', async () => {
  const { mountMenu } = await import('../src/ui2/menu.js');
  const buttons = {}, actions = [];
  /* Тестируем настоящий mountMenu и его события. DOM и холст нужны только
     для построения дерева, анимацию пыли в Node не запускаем. */
  const doc = new EventTarget();
  doc.body = doc;
  doc.classList = { contains: () => false };
  class Element extends EventTarget {
    style = { setProperty() {} };
    setAttribute(name, value) { if (name === 'data-test') buttons[value] = this; }
    appendChild(node) { node.parentNode = this; }
    removeChild(node) { node.parentNode = null; }
    getContext() { return { setTransform() {} }; }
    focus() { doc.activeElement = this; }
  }
  doc.createElement = doc.createTextNode = () => new Element();
  const host = new Element();
  const stub = {
    document: doc, window: Object.assign(new EventTarget(), { innerWidth: 0, innerHeight: 0 }),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}
  };
  const old = Object.fromEntries(Object.keys(stub).map(key => [key, globalThis[key]]));
  const down = () => doc.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'ArrowDown' }));
  let menu;
  try {
    Object.assign(globalThis, stub);
    menu = mountMenu(host, { onAction: action => actions.push(action) });
    const resume = buttons.continue;
    assert.equal(resume.disabled, true);
    resume.dispatchEvent(new Event('click'));
    assert.deepEqual(actions, []);
    buttons.start.focus();
    down();
    assert.equal(doc.activeElement, buttons.load);
    buttons.load.dispatchEvent(new Event('click'));
    assert.deepEqual(actions, ['load']);
    for (const hint of ['save 1', 'save 2']) {
      menu.setSave(hint);
      menu.setSave(hint);
      assert.equal(resume.disabled, false);
      buttons.start.focus();
      down();
      assert.equal(doc.activeElement, resume);
      resume.dispatchEvent(new Event('click'));
      menu.setSave(null);
      assert.equal(resume.disabled, true);
      resume.dispatchEvent(new Event('click'));
    }
    assert.deepEqual(actions, ['load', 'continue', 'continue']);
    host.hidden = true;
    assert.equal(down(), true);
  } finally {
    menu?.destroy();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
});

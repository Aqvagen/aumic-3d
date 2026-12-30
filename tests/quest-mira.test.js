import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

const { State, Dialogue, Save, Quests, Bus, Game, applyIntent } = await import('../src/core.js');
const { QUESTS } = await import('../src/games.js');
let lastView = null;
Bus.on('dialogue', v => { lastView = v; });

const MIRA_START = 'Меррик... Нашла. Астрофизик, значит. В отделе связи как раз нужен человек для разбора показаний. Отправлю вас туда, в административный блок.';
const MIRA_CONFIRM = 'Не сегодня. Сначала вам нужно заселиться в Коконе, это жилой модуль. Как устроитесь, идите в отдел связи. Там вам скажут, с чего начать.';
const PERSONAL_LISTS = 'Списки старых рейсов? В архиве, в административном блоке. А что?';
const PERSONAL_LEAD = 'Тогда начните с архива. Я занимаюсь только нынешними назначениями, старые списки у меня не хранятся.';

function player(over = {}) {
  return {
    hero: 'noa', name: 'НОА МЕРРИК', attrs: { body: 2, reflex: 2, tech: 2, perception: 2, charisma: 2, will: 2 },
    hp: 50, hpMax: 50, maxHp: 50, level: 1, xp: 0, xpNext: 100, credits: 100,
    energy: 100, access: 1, location: 'loc_main', pos: { x: 0, z: -2 }, facing: 0, status: [],
    ...over
  };
}

function reset({ flags = {}, quests = {}, inv = { medkit: 1 }, playerOver = {} } = {}) {
  if (State.dialogue) Dialogue.end();
  Save.apply({
    v: 3, t: Date.now(), act: 1,
    player: player(playerOver),
    inv: { ...inv },
    quests: { ...quests },
    flags: { ...flags },
    world: { items: {}, props: {} },
    stats: { kills: 0, questsDone: 0, dialogs: 0, checks: 0, crits: 0 },
    log: []
  });
  lastView = null;
}

function registeredState() {
  reset({
    flags: {
      registered: true, f_arrival_directions: true, f_arrival_route_mira: true,
      f_cross_contact: true, f_cross_met: true, f_arrival_mask_issued: true
    },
    inv: { masklink: 1, medkit: 1 }
  });
}

function startNode(id) {
  if (State.dialogue) Dialogue.end();
  return Dialogue.start(id);
}
function view() { return lastView; }
function actualView() { return Dialogue._view(State.dialogue.id); }
function ids(v = actualView()) { return (v.choices || []).map(c => c.id); }
function chooseById(id) {
  const c = (actualView().choices || []).find(x => x.id === id);
  assert.ok(c, 'choice not found: ' + id);
  return Dialogue.choose(c.index);
}
function clearFoundCodex() {
  for (const key of Object.keys(State.flags)) if (key.startsWith('found:')) delete State.flags[key];
}
function completeMiraAssignment() {
  assert.equal(startNode('mira.hub'), true);
  assert.equal(chooseById('assignment'), true);
  assert.equal(view().id, 'mira.assignment.start');
  assert.equal(chooseById('when'), true);
  assert.equal(view().id, 'mira.assignment.confirm');
  Dialogue.end();
}
function completeVonomExam(acceptFollowup = false) {
  assert.equal(startNode('vonom.hub'), true);
  assert.equal(chooseById('start_medcheck'), true);
  assert.equal(chooseById('scan'), true);
  assert.equal(view().id, 'vonom.medcheck.core');
  assert.equal(chooseById('finish'), true);
  assert.equal(view().id, 'vonom.medcheck.complete');
  assert.equal(State.flags.f_arrival_medcheck_done, true);
  if (acceptFollowup) {
    assert.equal(chooseById('accept'), true);
    assert.equal(view().id, 'vonom.followup.accept');
  }
  Dialogue.end();
}

test('Q03/личный: новая игра запускает личный квест Ноа и метаданные категорий', () => {
  Game.newGame(1, { intro: false });
  if (State.dialogue) Dialogue.end();
  assert.equal(Quests.status('q_arrival_registration'), 'active');
  assert.equal(Quests.status('q_arrival_assignment'), 'inactive');
  assert.equal(State.quests.q_order, undefined);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);

  const byId = Object.fromEntries(Quests.list().map(q => [q.id, q]));
  assert.equal(byId.q_arrival_registration.category, 'main');
  assert.equal(byId.q_noa_daughter.category, 'personal');
  assert.equal(QUESTS.q_arrival_registration.category, 'main');
  assert.equal(QUESTS.q_arrival_medcheck.category, 'main');
  assert.equal(QUESTS.q_arrival_assignment.category, 'main');
  assert.equal(QUESTS.q_noa_daughter.category, 'personal');
  assert.equal(QUESTS.q_vonom_followup.category, 'side');

  assert.equal(byId.q_noa_daughter.title, 'Найти дочь');
  assert.equal(byId.q_noa_daughter.summary, 'Ваша дочь отправилась на R-7 под чужим именем в один из прошлых циклов. Найдите её.');
  assert.equal(byId.q_noa_daughter.stages[0].text, 'Найти следы дочери на R-7.');
  assert.equal(byId.q_noa_daughter.stages.length, 1);
  assert.deepEqual(byId.q_noa_daughter.leads.map(x=>x.id), ['cross_admin', 'vonom_medical', 'mira_archive', 'elias_carrier_lists', 'grace_special_permits', 'sq12_identity_cases', 'sq12_mira_index', 'sq01_samir_rosters', 'noa_soltrans_notice', 'noa_elias_flight_ref', 'noa_mira_flight_index']);
  assert.equal(Quests.knownLeads(byId.q_noa_daughter).length, 0);
});

test('Q03: до регистрации Мира направляет к Кроссу, личная тема доступна и независима', () => {
  reset();
  assert.equal(startNode('mira.hub'), true);
  let v = actualView();
  assert.match(v.text, /слушаю вас/);
  for (const id of ['unreg', 'arrival_lists', 'bye']) assert.ok(ids(v).includes(id), id);
  for (const hidden of ['assignment', 'topic_cocoon', 'topic_ucu', 'topic_shifts', 'topic_sectors',
    'topic_access', 'topic_about', 'topic_medcheck', 'order', 'why', 'check', 'after', 'stock', 'thanks']) {
    assert.ok(!ids(v).includes(hidden), hidden);
  }

  assert.equal(chooseById('unreg'), true);
  assert.equal(view().id, 'mira.redirect_cross');
  assert.match(view().text, /Кросс/);
  assert.equal(!!State.flags.registered, false);
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  assert.equal(chooseById('arrival_lists'), true);
  assert.equal(view().id, 'mira.personal.lists');
  assert.equal(view().text, PERSONAL_LISTS);
  assert.equal(actualView().choices.find(c => c.id === 'personal_lead').text,
    'Ищу одного знакомого. Думал, он мог прилететь раньше.');
  assert.equal(chooseById('personal_lead'), true);
  assert.equal(view().id, 'mira.personal.lead');
  assert.equal(view().text, PERSONAL_LEAD);
  assert.equal(State.flags.f_noa_arrival_archive_lead, true);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);
  assert.ok(Quests.knownLeads(Quests.list().find(q => q.id === 'q_noa_daughter')).some(l => l.id === 'mira_archive'));
  assert.equal(State.flags['found:cx_daughter'], undefined);
  assert.equal(State.flags['read:cx_daughter'], undefined);
  assert.equal(!!State.flags.f_noa_arrival_archive_access, false);
  assert.equal(State.quests.q_arrival_assignment, undefined);
  assert.equal(!!State.flags.registered, false);
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  assert.equal(actualView().choices.find(c => c.id === 'arrival_lists').picked, true);
  assert.equal(chooseById('arrival_lists'), true);
  assert.equal(chooseById('personal_lead'), true);
  assert.equal(State.flags.f_noa_arrival_archive_lead, true);
  assert.equal(State.quests.q_noa_daughter.stage, 0);
  assert.ok(Quests.knownLeads(Quests.list().find(q => q.id === 'q_noa_daughter')).some(l => l.id === 'mira_archive'));
  assert.equal(Quests.status('q_noa_daughter'), 'active');
});

test('Q03: после регистрации назначение Миры, факты и награды однократны', () => {
  registeredState();
  const access0 = State.player.access;
  const inv0 = JSON.stringify(State.inv);
  const xp0 = State.player.xp || 0;

  assert.equal(startNode('mira.hub'), true);
  let v = actualView();
  for (const id of ['assignment', 'topic_cocoon', 'topic_ucu', 'topic_shifts', 'topic_sectors',
    'topic_access', 'topic_about', 'topic_medcheck', 'arrival_lists', 'bye']) {
    assert.ok(ids(v).includes(id), id);
  }
  for (const hidden of ['unreg', 'order', 'why', 'check', 'after', 'stock', 'thanks']) {
    assert.ok(!ids(v).includes(hidden), hidden);
  }

  assert.equal(chooseById('assignment'), true);
  assert.equal(view().id, 'mira.assignment.start');
  assert.equal(view().text, MIRA_START);
  assert.equal(State.flags.f_mira_contact, true);
  assert.equal(Quests.status('q_arrival_assignment'), 'active');
  assert.equal(State.quests.q_arrival_assignment.stage, 0);
  assert.equal(State.player.access, access0);
  assert.equal(JSON.stringify(State.inv), inv0);
  assert.equal(State.player.xp || 0, xp0);
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false);

  assert.equal(actualView().choices.find(c => c.id === 'when').text, 'Когда приступать?');
  assert.equal(chooseById('when'), true);
  assert.equal(view().id, 'mira.assignment.confirm');
  assert.equal(view().text, MIRA_CONFIRM);
  assert.equal(State.flags.f_arrival_assignment_done, true);
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(State.player.xp || 0, xp0 + 10);
  assert.equal(State.player.access, access0);
  assert.equal(JSON.stringify(State.inv), inv0);
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false, 'без Q02 оформление не завершено');
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  v = actualView();
  assert.ok(!ids(v).includes('assignment'));
  for (const id of ['topic_cocoon', 'topic_ucu', 'topic_shifts', 'topic_sectors',
    'topic_access', 'topic_about', 'arrival_lists', 'bye']) {
    assert.ok(ids(v).includes(id), id);
  }
  assert.equal(chooseById('bye'), true);
  assert.equal(State.player.xp || 0, xp0 + 10);
});

test('Q03: справочные темы открывают только соответствующий codexFound, не read, и помечаются picked', () => {
  const cases = [
    ['topic_about', 'cx_mira', 'mira.topic.about'],
    ['topic_cocoon', 'cx_life', 'mira.topic.cocoon'],
    ['topic_ucu', 'cx_ucu', 'mira.topic.ucu'],
    ['topic_access', 'cx_access', 'mira.topic.access'],
    ['topic_sectors', 'cx_sectors', 'mira.topic.sectors']
  ];
  const watched = ['cx_mira', 'cx_life', 'cx_ucu', 'cx_access', 'cx_sectors'];
  for (const [choiceId, codexId, nodeId] of cases) {
    registeredState();
    clearFoundCodex();
    for (const id of watched) assert.equal(State.flags['found:' + id], undefined, id + ' before');
    assert.equal(startNode('mira.hub'), true);
    assert.equal(State.flags['found:cx_mira'],true,'dossier upon first conversation');
    assert.equal(chooseById(choiceId), true);
    assert.equal(view().id, nodeId);
    assert.ok(view().text.length > 10);
    for (const id of watched) {
      assert.equal(State.flags['found:' + id], id === codexId || id === 'cx_mira' ? true : undefined, choiceId + ':' + id);
      assert.equal(State.flags['read:' + id], undefined, choiceId + ':read:' + id);
    }
    assert.equal(chooseById('back'), true);
    assert.equal(view().id, 'mira.hub');
    const picked = actualView().choices.find(c => c.id === choiceId);
    assert.equal(picked.picked, true);
    assert.equal(picked.enabled, true);
  }
  registeredState();
  clearFoundCodex();
  assert.equal(startNode('mira.hub'), true);
  assert.equal(chooseById('topic_shifts'), true);
  assert.match(view().text, /двадцать шесть часов/);
  assert.equal(State.flags['found:cx_life'], true);
  assert.equal(State.flags['read:cx_life'], undefined);
  Dialogue.end();
});

test('Q03: медосмотр советуют до Q02 и он не блокирует распределение', () => {
  registeredState();
  assert.equal(startNode('mira.hub'), true);
  assert.ok(ids().includes('topic_medcheck'));
  assert.equal(chooseById('topic_medcheck'), true);
  assert.equal(view().id, 'mira.topic.medcheck');
  assert.match(view().text, /Воном/);
  assert.match(view().text, /не влияет/);
  assert.equal(chooseById('back'), true);
  assert.ok(ids().includes('assignment'));
  Dialogue.end();

  State.flags.f_arrival_medcheck_done = true;
  assert.equal(startNode('mira.hub'), true);
  assert.ok(!ids().includes('topic_medcheck'));
});

test('Оформление: порядок Мира → Воном и принятый follow-up после условия', () => {
  registeredState();
  completeMiraAssignment();
  assert.equal(State.flags.f_arrival_assignment_done, true);
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false);
  assert.equal(Quests.status('q_vonom_followup'), 'inactive');

  completeVonomExam(false);
  assert.equal(State.flags.f_arrival_onboarding_complete, true);
  assert.equal(Quests.status('q_vonom_followup'), 'inactive');
  assert.equal(!!State.flags.f_vonom_office_visit, false);

  assert.equal(startNode('vonom.after.hub'), true);
  assert.equal(chooseById('followup'), true);
  assert.equal(chooseById('accept'), true);
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup.stage, 1, 'принятый follow-up сразу после завершённого оформления без фиктивного визита');
  assert.equal(!!State.flags.f_vonom_office_visit, false);
});

test('Оформление: порядок Воном → Мира продвигает ранее принятый follow-up без визита', () => {
  registeredState();
  completeVonomExam(true);
  assert.equal(State.flags.f_arrival_medcheck_done, true);
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup.stage, 0);
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false);

  completeMiraAssignment();
  assert.equal(State.flags.f_arrival_onboarding_complete, true);
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup.stage, 1);
  assert.notEqual(Quests.status('q_vonom_followup'), 'done');
  assert.equal(!!State.flags.f_vonom_office_visit, false);
});

test('Сохранение: миграция старого сейва Ноа, оформление и личный квест', () => {
  reset();
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);
  assert.equal(State.quests.q_arrival_assignment, undefined);
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false);

  reset({ flags: { f_noa_arrival_archive_lead: true } });
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);
  assert.ok(Quests.knownLeads(Quests.list().find(q => q.id === 'q_noa_daughter')).some(l => l.id === 'mira_archive'));

  reset({
    flags: {
      registered: true, f_arrival_directions: true, f_arrival_route_vonom: true,
      f_arrival_medcheck_done: true, f_arrival_assignment_done: true,
      f_vonom_followup_accepted: true
    },
    inv: { masklink: 1, medkit: 1 }
  });
  assert.equal(Quests.status('q_arrival_registration'), 'done');
  assert.equal(Quests.status('q_arrival_medcheck'), 'done');
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(State.flags.f_arrival_onboarding_complete, true);
  assert.equal(Quests.status('q_vonom_followup'), 'active');
  assert.equal(State.quests.q_vonom_followup.stage, 1);
  assert.equal(!!State.flags.f_vonom_office_visit, false);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);

  const old = {
    v: 3, act: 1,
    player: player(),
    inv: { medkit: 1 },
    quests: { q_order: { status: 'done', stage: 3 } },
    flags: { registered: true, f_shift_open: true, f_arrival_directions: true, f_arrival_assignment_done: true },
    world: { night: false }, stats: { dialogs: 1, checks: 0 }, log: []
  };
  assert.equal(Save.apply(old), true);
  assert.equal(Quests.status('q_arrival_registration'), 'done');
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(!!State.flags.f_arrival_onboarding_complete, false, 'без Q02 оформление не завершено');
});

test('Сохранение: перезагрузка посреди Q03 не дублирует факты и XP', () => {
  registeredState();
  const xp0 = State.player.xp || 0;
  assert.equal(startNode('mira.hub'), true);
  assert.equal(chooseById('assignment'), true);
  assert.equal(view().id, 'mira.assignment.start');
  Dialogue.end();

  assert.equal(Save.apply(JSON.parse(Save.exportJSON())), true);
  assert.equal(Quests.status('q_arrival_assignment'), 'active');
  assert.equal(State.quests.q_arrival_assignment.stage, 0);
  assert.equal(State.flags.f_mira_contact, true);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);

  assert.equal(startNode('mira.hub'), true);
  assert.ok(ids().includes('assignment'));
  assert.equal(chooseById('assignment'), true);
  assert.equal(State.quests.q_arrival_assignment.stage, 0);
  assert.equal(State.player.xp || 0, xp0);
  assert.equal(chooseById('when'), true);
  assert.equal(State.flags.f_arrival_assignment_done, true);
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(State.player.xp || 0, xp0 + 10);
  Dialogue.end();

  assert.equal(Save.apply(JSON.parse(Save.exportJSON())), true);
  assert.equal(State.flags.f_arrival_assignment_done, true);
  assert.equal(Quests.status('q_arrival_assignment'), 'done');
  assert.equal(State.player.xp || 0, xp0 + 10);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
});

test('Защита: новые story facts и узлы-последствия недоступны напрямую', () => {
  registeredState();
  const xp0 = State.player.xp || 0;
  for (const id of ['f_mira_contact', 'f_arrival_assignment_done',
    'f_noa_arrival_archive_lead', 'f_noa_arrival_archive_access', 'f_arrival_onboarding_complete']) {
    const r = applyIntent('setFact', { id, silent: true });
    assert.equal(r.ok, false, id);
    assert.equal(r.error, 'story_fact', id);
    assert.equal(!!State.flags[id], false, id);
  }
  for (const node of ['mira.assignment.start', 'mira.assignment.confirm', 'mira.personal.lead']) {
    assert.equal(Dialogue.start(node), false, node);
  }
  assert.equal(Quests.status('q_arrival_assignment'), 'active');
  assert.equal(State.quests.q_arrival_assignment.stage, 0);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);
  assert.equal(State.player.xp || 0, xp0);
});

test('Журнал: реальные цели и только раскрытые этапы; после регистрации обе цели доступны', () => {
  reset();
  const daughter = () => Quests.list().find(q => q.id === 'q_noa_daughter');
  assert.deepEqual(Quests.visibleStages(daughter()).map(s => s.text), ['Найти следы дочери на R-7.']);
  assert.equal(Quests.current().id, 'q_arrival_registration');
  assert.equal(startNode('mira.hub'), true);
  chooseById('arrival_lists');
  chooseById('personal_lead');
  assert.deepEqual(Quests.visibleStages(daughter()).map(s => s.text), ['Найти следы дочери на R-7.']);
  assert.deepEqual(Quests.knownLeads(daughter()).map(l => l.id), ['mira_archive']);
  Dialogue.end();
  reset({ flags: { registered: true }, inv: { masklink: 1 } });
  assert.equal(Quests.status('q_arrival_registration'), 'done');
  assert.equal(Quests.status('q_arrival_medcheck'), 'active');
  assert.equal(Quests.status('q_arrival_assignment'), 'active');
  assert.equal(Quests.current().category, 'main');
  assert.equal(!!State.flags.f_arrival_directions, false);
});

test('Расследование: независимые зацепки в любом порядке, без обязательного архива и без раскрытия судьбы', () => {
  for (const [first,second] of [['cross.hub','vonom.hub'],['vonom.hub','cross.hub']]) {
    reset();
    const daughter=()=>Quests.list().find(q=>q.id==='q_noa_daughter');
    assert.deepEqual(Quests.knownLeads(daughter()), []);
    for (const id of [first,second]) {
      assert.equal(startNode(id),true);
      assert.equal(chooseById('personal_arrivals'),true);
      assert.equal(Quests.status('q_noa_daughter'),'active');
      assert.equal(State.quests.q_noa_daughter.stage,0);
      assert.equal(!!State.flags.f_noa_arrival_archive_lead,false);
      chooseById('back');
      assert.equal(chooseById('personal_arrivals'),true);
      Dialogue.end();
    }
    assert.deepEqual(Quests.knownLeads(daughter()).map(l=>l.id),['cross_admin','vonom_medical']);
    assert.equal(startNode('mira.hub'),true);
    chooseById('arrival_lists_cross'); chooseById('personal_lead');
    assert.deepEqual(Quests.knownLeads(daughter()).map(l=>l.id),['cross_admin','vonom_medical','mira_archive']);
    assert.equal(Quests.status('q_noa_daughter'),'active');
    assert.equal(Save.apply(JSON.parse(Save.exportJSON())),true);
    assert.deepEqual(Quests.knownLeads(daughter()).map(l=>l.id),['cross_admin','vonom_medical','mira_archive']);
    assert.equal(State.quests.q_noa_daughter.stage,0);
    for (const id of ['f_noa_admin_lead','f_noa_medical_lead','f_noa_daughter_resolution']) assert.equal(applyIntent('setFact',{id}).ok,false);
    for (const id of ['cross.personal.arrivals','vonom.personal.arrivals']) assert.equal(startNode(id),false);
  }
});

for (const first of ['vonom', 'mira']) {
  test(`Q01–Q03: ${first} → сохранение и загрузка → второй визит, без повторных наград`, t => {
    reset();
    const facts = [];
    t.after(Bus.on('world:event', e => facts.push(e)));
    const journalRows = () => Quests.changes().flatMap(g => g.rows.map(r => r.text));
    function reload(xp) {
      assert.equal(State.dialogue, null);
      assert.equal(State.player.xp, xp);
      const rows = journalRows();
      const saved = Save.exportJSON();
      reset();
      assert.equal(State.player.xp, 0);
      assert.equal(Save.apply(JSON.parse(saved)), true);
      assert.equal(State.player.location, 'loc_main');
      assert.equal(State.player.xp, xp);
      assert.equal(State.inv.masklink, 1);
      assert.equal(Quests.status('q_arrival_registration'), 'done');
      assert.deepEqual(journalRows(), rows);
      assert.doesNotMatch(rows.join('\n'), /дочь|дочери|списки прибывших/i);
      assert.deepEqual(Quests.knownLeads(Quests.list().find(q => q.id === 'q_noa_daughter')), []);
    }

    assert.equal(startNode('cross.hub'), true);
    assert.equal(chooseById('reg_start'), true);
    assert.equal(chooseById('verify_help'), true);
    assert.equal(Dialogue.advance(), true);
    assert.equal(chooseById('topic_directions'), true);
    assert.equal(chooseById('dir_' + first), true);
    assert.equal(Dialogue.advance(), true);
    assert.equal(chooseById('hub_end'), true);
    assert.equal(State.player.xp, 15);
    assert.deepEqual(journalRows(), [
      'Направление после регистрации выбрано', 'Разговор с Итаном Кроссом в регистратуре'
    ]);

    const doctorFirst = first === 'vonom';
    if (doctorFirst) completeVonomExam();
    else completeMiraAssignment();
    reload(25);
    assert.equal(State.flags['f_arrival_route_' + first], true);
    assert.equal(Quests.status('q_arrival_medcheck'), doctorFirst ? 'done' : 'active');
    assert.equal(Quests.status('q_arrival_assignment'), doctorFirst ? 'active' : 'done');
    assert.equal(Quests.current().id, doctorFirst ? 'q_arrival_assignment' : 'q_arrival_medcheck');
    assert.ok(!State.flags.f_arrival_onboarding_complete);

    if (doctorFirst) completeMiraAssignment();
    else completeVonomExam();
    reload(35);
    assert.equal(State.flags.f_arrival_onboarding_complete, true);
    assert.ok(!State.flags.f_vonom_office_visit);
    for (const id of ['q_arrival_assignment', 'q_arrival_medcheck']) {
      assert.equal(Quests.status(id), 'done');
      assert.equal(Quests.stage(id), 1);
    }
    for (const row of ['Назначение в отдел связи получено', 'Оформление при прибытии завершено']) {
      assert.equal(journalRows().filter(r => r === row).length, 1, row);
    }
    assert.equal(startNode('mira.hub'), true);
    assert.ok(!ids().includes('assignment'));
    assert.equal(startNode('vonom.hub'), true);
    assert.ok(!ids().includes('start_medcheck'));
    Dialogue.end();
    assert.equal(State.player.xp, 35);
    assert.equal(State.inv.medkit, 2);
    for (const id of ['registered', 'f_arrival_directions', 'f_vonom_contact', 'f_mira_contact',
      'f_arrival_medcheck_done', 'f_arrival_assignment_done', 'f_arrival_onboarding_complete']) {
      assert.equal(facts.filter(e => e === 'fact:' + id).length, 1, id);
    }
  });
}

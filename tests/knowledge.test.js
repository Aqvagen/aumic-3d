import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.window = globalThis.window || {};
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: k => { store.delete(k); },
};

const {
  State, Dialogue, Save, Quests, Bus, Game, Knowledge,
  applyIntent, applyEffect, testCond
} = await import('../src/core.js');
const {
  emptyKnowledge, learnKnowledge, markKnowledgeRead,
  normalizeKnowledge, projectKnowledge
} = await import('../src/core/knowledge.js');
const { t } = await import('../src/i18n.js');

const PERSONAL_LISTS = 'Списки старых рейсов? В архиве, в административном блоке. А что?';
const PERSONAL_LEAD = 'Тогда начните с архива. Я занимаюсь только нынешними назначениями, старые списки у меня не хранятся.';
const MIRA_LISTS_LEAD = 'Ищу одного знакомого. Думал, он мог прилететь раньше.';

let lastView = null;
Bus.on('dialogue', v => { lastView = v; });

function player(over = {}) {
  return {
    hero: 'noa', name: 'НОА МЕРРИК', attrs: { body: 2, reflex: 2, tech: 2, perception: 2, charisma: 2, will: 2 },
    hp: 50, hpMax: 50, maxHp: 50, level: 1, xp: 0, xpNext: 100, credits: 100,
    energy: 100, access: 1, location: 'loc_main', pos: { x: 0, z: -2 }, facing: 0, status: [],
    ...over
  };
}

function reset({ flags = {}, quests = {}, inv = { medkit: 1 }, playerOver = {}, knowledge } = {}) {
  if (State.dialogue) Dialogue.end();
  const data = {
    v: 3, t: Date.now(), act: 1,
    player: player(playerOver),
    inv: { ...inv },
    quests: { ...quests },
    flags: { ...flags },
    world: { items: {}, props: {} },
    stats: { kills: 0, questsDone: 0, dialogs: 0, checks: 0, crits: 0 },
    log: []
  };
  if (knowledge !== undefined) data.knowledge = knowledge;
  Save.apply(data);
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
function daughter() { return Quests.list().find(q => q.id === 'q_noa_daughter'); }

const OPPOSING = {
  alpha_report: {
    topicId: 'topic_x', sourceId: 'alpha', sourceFaction: 'faction_x',
    sourceType: 'document', source: 'Source A', topic: 'Topic X',
    text: 'Version A: the door stayed locked.'
  },
  beta_account: {
    topicId: 'topic_x', sourceId: 'beta', sourceFaction: 'faction_y',
    sourceType: 'dialogue', source: 'Source B', topic: 'Topic X',
    text: 'Version B: the door was open.'
  },
  gamma_future: {
    topicId: 'topic_x', sourceId: 'gamma', sourceType: 'observation',
    source: 'Source C', topic: 'Topic X', text: 'Not yet found.'
  },
};

test('Сведения: противоположные показания сосуществуют, порядок и прочтение раздельны', () => {
  const st = emptyKnowledge();
  assert.equal(learnKnowledge(st, 'alpha_report', OPPOSING), true);
  assert.equal(learnKnowledge(st, 'alpha_report', OPPOSING), false, 'повтор — no-op');
  assert.equal(learnKnowledge(st, 'beta_account', OPPOSING), true);
  assert.equal(learnKnowledge(st, 'unknown_id', OPPOSING), false);
  assert.deepEqual(st.order, ['alpha_report', 'beta_account']);
  assert.deepEqual(st.found, { alpha_report: true, beta_account: true });
  assert.deepEqual(st.read, {});

  assert.equal(learnKnowledge(st, 'alpha_report', OPPOSING), false);
  assert.deepEqual(st.order, ['alpha_report', 'beta_account'], 'повтор не меняет порядок');

  assert.equal(markKnowledgeRead(st, 'unknown_id', OPPOSING).ok, false);
  assert.equal(markKnowledgeRead(st, 'gamma_future', OPPOSING).ok, false, 'до находки читать нечего');
  assert.deepEqual(st.read, {});

  const first = markKnowledgeRead(st, 'beta_account', OPPOSING);
  assert.equal(first.ok, true);
  assert.equal(first.fresh, true);
  assert.equal(markKnowledgeRead(st, 'beta_account', OPPOSING).fresh, false);
  assert.deepEqual(st.read, { beta_account: true });

  const groups = projectKnowledge(st, OPPOSING);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].topicId, 'topic_x');
  assert.equal(groups[0].topic, 'Topic X');
  assert.deepEqual(groups[0].records.map(r => [r.id, r.sourceId, r.sourceFaction, r.read]),
    [['alpha_report', 'alpha', 'faction_x', false], ['beta_account', 'beta', 'faction_y', true]]);
  assert.deepEqual(groups[0].records.map(r => r.text),
    ['Version A: the door stayed locked.', 'Version B: the door was open.']);
  for (const r of groups[0].records) {
    assert.equal('truth' in r, false);
    assert.equal('accuracy' in r, false);
    assert.equal('canonical' in r, false);
  }
});

test('Сведения: sanitize отбрасывает неизвестные id, будущие записи и чтение без находки', () => {
  const raw = {
    found: { alpha_report: true, ghost: true },
    order: ['ghost', 'alpha_report', 'gamma_future', 'alpha_report'],
    read: { alpha_report: true, beta_account: true, ghost: true }
  };
  const st = normalizeKnowledge(raw, OPPOSING);
  assert.deepEqual(st, {
    found: { alpha_report: true },
    order: ['alpha_report'],
    read: { alpha_report: true }
  });
  const groups = projectKnowledge(raw, OPPOSING);
  assert.deepEqual(groups.flatMap(g => g.records.map(r => r.id)), ['alpha_report'],
    'ненайденные и будущие записи в проекцию не попадают');
});

test('Сведения: эффект knowledgeFound, намерение readKnowledge и cond all/any', () => {
  reset();
  assert.deepEqual(State.knowledge, emptyKnowledge());
  assert.equal(testCond({ knowledge: 'alpha_report' }).ok, false);
  assert.equal(testCond({ knowledge: 'unknown_id' }).ok, false);
  assert.equal(testCond({ knowledgeRead: 'cross_admin' }).ok, false);
  assert.equal(applyIntent('readKnowledge', { id: 'cross_admin' }).error, 'knowledge_not_found');
  assert.equal(applyIntent('readKnowledge', { id: 'unknown_id' }).error, 'no_such_knowledge');
  assert.deepEqual(State.knowledge, emptyKnowledge());

  applyEffect({ knowledgeFound: ['cross_admin', 'unknown_id'] });
  assert.deepEqual(State.knowledge.found, { cross_admin: true });
  assert.deepEqual(State.knowledge.order, ['cross_admin']);
  assert.deepEqual(State.knowledge.read, {}, 'находка не отмечает прочитанным');
  assert.equal(testCond({ knowledge: 'cross_admin' }).ok, true);
  assert.equal(testCond({ knowledge: 'unknown_id' }).ok, false);
  assert.equal(testCond({ knowledge: ['cross_admin', 'vonom_medical'] }).ok, false);
  assert.equal(testCond({ knowledgeRead: 'cross_admin' }).ok, false);
  assert.equal(testCond({ all: [{ knowledge: 'cross_admin' }, { knowledge: 'unknown_id' }] }).ok, false);
  assert.equal(testCond({ any: [{ knowledge: 'unknown_id' }, { knowledge: 'cross_admin' }] }).ok, true);
  assert.equal(testCond({ any: [{ knowledge: 'unknown_id' }, { knowledge: 'other_unknown' }] }).ok, false);
  assert.equal(testCond({ all: [{ knowledge: 'cross_admin' }, { quest: 'active:q_noa_daughter' }] }).ok, true);

  let events = 0;
  const off = Bus.on('knowledge', () => { events++; });
  const read = applyIntent('readKnowledge', { id: 'cross_admin' });
  assert.equal(read.ok, true);
  assert.equal(events, 1);
  assert.deepEqual(State.knowledge.read, { cross_admin: true });
  assert.equal(testCond({ knowledgeRead: 'cross_admin' }).ok, true);
  assert.equal(testCond({ all: [{ knowledge: 'cross_admin' }, { knowledgeRead: 'cross_admin' }] }).ok, true);
  assert.equal(applyIntent('readKnowledge', { id: 'cross_admin' }).ok, true);
  assert.equal(events, 1, 'повторное чтение — no-op без события');
  off();

  applyEffect({ knowledgeFound: 'cross_admin' });
  assert.deepEqual(State.knowledge.order, ['cross_admin']);
});

test('Реальные диалоги: три независимые зацепки, журнал и Кодекс из реестра', () => {
  reset();
  assert.deepEqual(Quests.knownLeads(daughter()), []);

  assert.equal(startNode('vonom.hub'), true);
  assert.equal(chooseById('personal_arrivals'), true);
  assert.equal(view().id, 'vonom.personal.arrivals');
  assert.equal(State.flags.f_noa_medical_lead, true);
  assert.deepEqual(State.knowledge.order, ['vonom_medical']);
  assert.equal(Knowledge.isFound('vonom_medical'), true);
  assert.equal(Knowledge.isRead('vonom_medical'), false);
  chooseById('back');
  Dialogue.end();

  assert.equal(startNode('cross.hub'), true);
  assert.equal(chooseById('personal_arrivals'), true);
  assert.equal(view().id, 'cross.personal.arrivals');
  assert.equal(State.flags.f_noa_admin_lead, true);
  assert.deepEqual(State.knowledge.order, ['vonom_medical', 'cross_admin']);
  chooseById('back');
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  assert.ok(!ids().includes('arrival_lists'));
  assert.ok(ids().includes('arrival_lists_cross'), 'вариант после сведения Кросса виден');
  assert.equal(chooseById('arrival_lists_cross'), true);
  assert.equal(view().id, 'mira.personal.lists');
  assert.equal(view().text, PERSONAL_LISTS);
  assert.equal(chooseById('personal_lead'), true);
  assert.equal(view().id, 'mira.personal.lead');
  assert.equal(view().text, PERSONAL_LEAD);
  assert.equal(State.flags.f_noa_arrival_archive_lead, true);
  assert.deepEqual(State.knowledge.order, ['vonom_medical', 'cross_admin', 'mira_archive']);
  assert.deepEqual(State.knowledge.read, {}, 'диалоги не отмечают найденное прочитанным');
  Dialogue.end();

  const leads = Quests.knownLeads(daughter());
  assert.deepEqual(leads.map(l => l.id), ['cross_admin', 'vonom_medical', 'mira_archive']);
  assert.deepEqual(leads.map(l => l.source), ['ИТАН КРОСС', 'ДОКТОР ВОНОМ', 'МИРА ВАН']);
  assert.deepEqual(leads.map(l => l.text), [
    t('quest.noa_daughter.clue.admin'),
    t('quest.noa_daughter.clue.medical'),
    t('quest.noa_daughter.clue.archive'),
  ]);
  for (const lead of leads) assert.equal(lead.knowledge, lead.id);
  for (const lead of leads) assert.ok(lead.text && lead.source);

  const groups = Knowledge.project();
  assert.equal(groups.length, 1);
  assert.equal(groups[0].topic, 'Найти дочь');
  assert.deepEqual(groups[0].records.map(r => r.id), ['vonom_medical', 'cross_admin', 'mira_archive']);
  assert.deepEqual(groups[0].records.map(r => r.source), ['ДОКТОР ВОНОМ', 'ИТАН КРОСС', 'МИРА ВАН']);
  assert.deepEqual(groups[0].records.map(r => r.text), [
    t('quest.noa_daughter.clue.medical'),
    t('quest.noa_daughter.clue.admin'),
    t('quest.noa_daughter.clue.archive'),
  ]);
  assert.deepEqual(groups[0].records.map(r => r.read), [false, false, false]);
  for (const r of groups[0].records) {
    assert.equal('truth' in r, false);
    assert.equal('accuracy' in r, false);
    assert.equal('canonical' in r, false);
  }
  assert.equal(Quests.status('q_noa_daughter'), 'active');
  assert.equal(State.quests.q_noa_daughter.stage, 0);
});

test('Мира: условный вариант скрыт до сведения Кросса, обычный вопрос остаётся независимым', () => {
  reset();
  assert.equal(startNode('mira.hub'), true);
  assert.ok(ids().includes('arrival_lists'));
  assert.equal(ids().includes('arrival_lists_cross'), false);
  assert.equal(chooseById('arrival_lists'), true);
  assert.equal(view().id, 'mira.personal.lists');
  assert.equal(view().text, PERSONAL_LISTS);
  assert.equal(actualView().choices.find(c => c.id === 'personal_lead').text, MIRA_LISTS_LEAD);
  assert.equal(chooseById('personal_back'), true);
  assert.equal(view().id, 'mira.hub');
  Dialogue.end();

  reset();
  assert.equal(startNode('mira.hub'), true);
  assert.equal(ids().includes('arrival_lists_cross'), false);
  chooseById('bye');
  Dialogue.end();

  reset();
  assert.equal(startNode('cross.hub'), true);
  assert.equal(chooseById('personal_arrivals'), true);
  assert.equal(State.knowledge.found.cross_admin, true);
  assert.equal(State.knowledge.read.cross_admin, undefined);
  chooseById('back');
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  assert.ok(!ids().includes('arrival_lists'));
  assert.ok(ids().includes('arrival_lists_cross'));
  assert.equal(actualView().choices.find(c => c.id === 'arrival_lists_cross').text,
    'Кросс отправил меня в администрацию. Где искать списки старых рейсов?');
  assert.equal(chooseById('arrival_lists_cross'), true);
  assert.equal(view().id, 'mira.personal.lists');
  assert.equal(view().text, PERSONAL_LISTS);
  assert.equal(chooseById('personal_lead'), true);
  assert.equal(view().id, 'mira.personal.lead');
  assert.equal(view().text, PERSONAL_LEAD);
  assert.deepEqual(State.knowledge.order, ['cross_admin', 'mira_archive']);
  assert.deepEqual(State.knowledge.read, {});
  Dialogue.end();

  assert.equal(startNode('mira.hub'), true);
  assert.ok(!ids().includes('arrival_lists'));
  assert.ok(ids().includes('arrival_lists_cross'));
  assert.equal(chooseById('arrival_lists_cross'), true);
  assert.equal(view().id, 'mira.personal.lists');
  assert.equal(chooseById('personal_lead'), true);
  assert.equal(view().id, 'mira.personal.lead');
  assert.deepEqual(State.knowledge.order, ['cross_admin', 'mira_archive'], 'повтор не дублирует зацепку');
  Dialogue.end();
});

test('Сохранение: serialize/apply/import/newGame, sanitize и миграция старых флагов', () => {
  reset({
    flags: {
      f_noa_admin_lead: true,
      f_noa_medical_lead: true,
      f_noa_arrival_archive_lead: true
    }
  });
  assert.deepEqual(State.knowledge, {
    found: { cross_admin: true, vonom_medical: true, mira_archive: true },
    order: ['cross_admin', 'vonom_medical', 'mira_archive'],
    read: {}
  });
  assert.equal(State.flags.f_noa_admin_lead, true);
  assert.equal(State.flags.f_noa_medical_lead, true);
  assert.equal(State.flags.f_noa_arrival_archive_lead, true);
  assert.deepEqual(Quests.knownLeads(daughter()).map(l => l.id),
    ['cross_admin', 'vonom_medical', 'mira_archive']);

  reset();
  applyEffect({ knowledgeFound: 'cross_admin' });
  assert.equal(applyIntent('readKnowledge', { id: 'cross_admin' }).ok, true);
  const saved = Save.exportJSON();
  const parsed = JSON.parse(saved);
  assert.deepEqual(parsed.knowledge, {
    found: { cross_admin: true }, order: ['cross_admin'], read: { cross_admin: true }
  });

  const dirty = JSON.parse(saved);
  dirty.knowledge.found.ghost = true;
  dirty.knowledge.found.mira_archive = true;
  dirty.knowledge.order.push('ghost', 'mira_archive');
  dirty.knowledge.read.ghost = true;
  dirty.knowledge.read.mira_archive = true;
  dirty.knowledge.read.vonom_medical = true;
  assert.equal(Save.apply(dirty), true);
  assert.deepEqual(State.knowledge, {
    found: { cross_admin: true, mira_archive: true },
    order: ['cross_admin', 'mira_archive'],
    read: { cross_admin: true, mira_archive: true }
  }, 'неизвестные id и чтение без находки отброшены, прочитанное найденное остаётся');

  assert.equal(Save.importJSON(saved), true);
  assert.deepEqual(State.knowledge, {
    found: { cross_admin: true }, order: ['cross_admin'], read: { cross_admin: true }
  });
  assert.deepEqual(Quests.knownLeads(daughter()).map(l => l.id), ['cross_admin']);

  Game.newGame(1, { intro: false });
  assert.deepEqual(State.knowledge, emptyKnowledge());
  assert.deepEqual(Quests.knownLeads(daughter()), []);
  assert.equal(Save.apply(JSON.parse(saved)), true);
  assert.deepEqual(State.knowledge, {
    found: { cross_admin: true }, order: ['cross_admin'], read: { cross_admin: true }
  });
  assert.equal(Knowledge.isRead('cross_admin'), true);
  assert.equal(Quests.status('q_noa_daughter'), 'active');
});

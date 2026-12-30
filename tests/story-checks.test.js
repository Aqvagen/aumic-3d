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
  State, Dialogue, Save, Quests, Bus, Game, Skill, StoryChecks,
  applyIntent, applyEffect, applyEffect: _applyEffect, testCond
} = await import('../src/core.js');
const { setHostMode } = await import('../src/core.js');
const { createNetHost } = await import('../src/core/host.js');
const { DIALOGUES, QUESTS, KNOWLEDGE } = await import('../src/data.js');

const installed = { dialogues: [], quests: [], knowledge: [] };
let lastView = null;
Bus.on('dialogue', v => { lastView = v; });

function putDialog(id, node) { installed.dialogues.push(id); DIALOGUES[id] = node; }
function putQuest(id, quest) { installed.quests.push(id); QUESTS[id] = { id, ...quest }; }
function putKnowledge(id, entry) { installed.knowledge.push(id); KNOWLEDGE[id] = entry; }

function clearFixtures() {
  for (const id of installed.dialogues) delete DIALOGUES[id];
  for (const id of installed.quests) delete QUESTS[id];
  for (const id of installed.knowledge) delete KNOWLEDGE[id];
  installed.dialogues.length = installed.quests.length = installed.knowledge.length = 0;
}

function resetState() {
  Game.newGame(1, { intro: false });
  State.quests = {};
  State.flags = {};
  State.knowledge = { found: {}, order: [], read: {} };
  State.storyChecks = {};
  State.inv = {};
  State.stats = { dialogs: 0, checks: 0 };
  State.log = [];
  State.player.hp = State.player.hpMax;
  lastView = null;
  Save.clear();
}

function cleanup() {
  lastView = null;
  if (State.dialogue) Dialogue.end();
  Game.newGame(1, { intro: false });
  clearFixtures();
}

function viewChoices() { return lastView?.choices || []; }
function hasChoice(id) { return viewChoices().some(c => c.id === id); }
function chooseId(id) {
  const c = viewChoices().find(x => x.id === id);
  assert.ok(c, 'choice not found: ' + id + ' in ' + (lastView?.id || 'none'));
  return Dialogue.choose(c.index);
}
function chooseDataIndex(index) { return Dialogue.choose(index); }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function installStoryFixture() {
  putKnowledge('fx_evidence_a', {
    topicId: 'fx_topic', sourceId: 'fx_archive', sourceType: 'document',
    sourceKey: 'fx.source.a', topicKey: 'fx.topic', textKey: 'fx.text.a',
    source: 'Archive', topic: 'Incident', text: 'Official report A'
  });
  putKnowledge('fx_evidence_b', {
    topicId: 'fx_topic', sourceId: 'fx_witness', sourceType: 'dialogue',
    sourceKey: 'fx.source.b', topicKey: 'fx.topic', textKey: 'fx.text.b',
    source: 'Witness', topic: 'Incident', text: 'Witness account B'
  });
  putQuest('fx_quest', {
    title: 'Fixture investigation', category: 'main',
    graph: { entry: 'fx_start' },
    stages: [
      {
        id: 'fx_start', text: 'Ask about the archive',
        cond: { any: [{ flag: 'fx_fact_archive_seen' }, { flag: 'fx_fact_witness_alerted' }] },
        branches: [
          { cond: { flag: 'fx_fact_archive_seen' }, goto: 'fx_goal_success' },
          { cond: { flag: 'fx_fact_witness_alerted' }, goto: 'fx_goal_failure' }
        ]
      },
      {
        id: 'fx_goal_success', text: 'Success route: compare accounts',
        cond: { knowledge: ['fx_evidence_a', 'fx_evidence_b'] },
        next: 'fx_finale'
      },
      {
        id: 'fx_goal_failure', text: 'Failure route: use the alternate record',
        cond: { all: [{ flag: 'fx_alt_route' }, { knowledge: 'fx_evidence_a' }, { knowledge: 'fx_evidence_b' }] },
        next: 'fx_finale'
      },
      { id: 'fx_finale', text: 'Reach the finale', cond: { flag: 'fx_finale_done' } }
    ],
    rewards: { xp: 1 }
  });
  putDialog('fx.start', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    choices: [
      {
        id: 'try_decode', text: 'dlg.cross.registration.opt.reg',
        check: {
          attr: 'tech', dc: 12, storyId: 'fx_archive_decode', context: 'main',
          success: 'fx.success', fail: 'fx.failure'
        },
        effect: { item: 'add:medkit:1' }
      },
      { id: 'leave', text: 'dlg.cross.registration.opt.bye', end: true }
    ]
  });
  putDialog('fx.success', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { flag: 'fx_fact_archive_seen', knowledgeFound: 'fx_evidence_a' },
    choices: [{ id: 'continue', text: 'dlg.cross.registration.opt.yes', next: 'fx.hub' }]
  });
  putDialog('fx.failure', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { flag: 'fx_fact_witness_alerted', flags: { fx_alt_route: true }, knowledgeFound: 'fx_evidence_b' },
    choices: [
      { id: 'continue', text: 'dlg.cross.registration.opt.yes', next: 'fx.hub' },
      { id: 'alt_route', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_hub' }
    ]
  });
  putDialog('fx.hub', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    choices: [
      { id: 'go_alt', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_hub' },
      {
        id: 'go_gate', text: 'dlg.cross.registration.opt.yes', next: 'fx.gate',
        cond: { knowledge: ['fx_evidence_a', 'fx_evidence_b'] }
      },
      { id: 'leave', text: 'dlg.cross.registration.opt.bye', end: true }
    ]
  });
  putDialog('fx.alt_hub', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    choices: [
      { id: 'alt_a', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_a', cond: { flag: 'fx_alt_route' } },
      { id: 'alt_b', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_b' },
      { id: 'back', text: 'dlg.cross.registration.opt.yes', next: 'fx.hub' }
    ]
  });
  putDialog('fx.alt_a', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { knowledgeFound: 'fx_evidence_a' },
    choices: [{ id: 'back', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_hub' }]
  });
  putDialog('fx.alt_b', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { knowledgeFound: 'fx_evidence_b' },
    choices: [{ id: 'back', text: 'dlg.cross.registration.opt.yes', next: 'fx.alt_hub' }]
  });
  putDialog('fx.gate', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    cond: { knowledge: ['fx_evidence_a', 'fx_evidence_b'] },
    choices: [{ id: 'to_finale', text: 'dlg.cross.registration.opt.yes', next: 'fx.finale' }]
  });
  putDialog('fx.finale', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { flag: 'fx_finale_done' }, end: true
  });
}

function installFlowFixture() {
  putDialog('fx_flow.start', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    choices: [
      {
        id: 'roll', text: 'dlg.cross.registration.opt.reg',
        check: {
          attr: 'tech', dc: 10, storyId: 'fx_flow_check',
          success: 'fx_flow.pos', fail: 'fx_flow.neg'
        },
        effect: { item: 'add:medkit:1' }
      },
      { id: 'other', text: 'dlg.cross.registration.opt.yes', next: 'fx_flow.other' },
      { id: 'leave', text: 'dlg.cross.registration.opt.bye', end: true }
    ]
  });
  putDialog('fx_flow.pos', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { flag: 'fx_flow_pos_flag' }, end: true
  });
  putDialog('fx_flow.neg', {
    speaker: 'cross', text: 'dlg.cross.registration.hub',
    onEnter: { flag: 'fx_flow_neg_flag' }, end: true
  });
  putDialog('fx_flow.other', {
    speaker: 'cross', text: 'dlg.cross.registration.hub', end: true
  });
  putDialog('fx_flow.foreign', {
    speaker: 'cross', text: 'dlg.cross.registration.hub', end: true
  });
}

test('Story C scenario: both success and failure routes converge at the finale', async () => {
  const random = Math.random;
  try {
    for (const success of [true, false]) {
      resetState();
      clearFixtures();
      installStoryFixture();
      assert.equal(Quests.start('fx_quest'), true);
      const quest = () => Quests.list().find(q => q.id === 'fx_quest');
      assert.deepEqual(Quests.visibleStages(quest()).map(s => [s.id, s.completed, s.current]),
        [['fx_start', false, true]]);

      Math.random = () => (success ? 0.99 : 0);
      assert.equal(Dialogue.start('fx.start'), true);
      const medBefore = State.inv.medkit || 0;
      assert.equal(chooseId('try_decode'), true);
      const key = StoryChecks.key('fx_archive_decode', 'main');
      const rec = State.storyChecks[key];
      assert.ok(rec);
      assert.equal(rec.storyId, 'fx_archive_decode');
      assert.equal(rec.context, 'main');
      assert.equal(rec.attr, 'tech');
      assert.equal(rec.dc, 12);
      assert.equal(rec.roll, success ? 20 : 1);
      assert.equal(rec.mod, State.player.attrs.tech);
      assert.equal(rec.total, rec.roll + rec.mod);
      assert.equal(rec.outcome, success ? 'success' : 'failure');
      assert.equal(rec.branch.source, 'fx.start');
      assert.equal(rec.branch.choice, 'try_decode');
      assert.equal(rec.branch.target, success ? 'fx.success' : 'fx.failure');
      assert.equal(rec.branch.status, 'pending');
      assert.equal(State.dialogue.id, 'fx.start');
      assert.equal(State.inv.medkit || 0, medBefore + 1);

      // fast repeat while pending does not reroll or reapply the choice effect
      assert.equal(Dialogue.choose(0), true);
      assert.equal(State.storyChecks[key].roll, success ? 20 : 1);
      assert.equal(State.inv.medkit || 0, medBefore + 1);

      await wait(950);
      assert.equal(State.dialogue.id, success ? 'fx.success' : 'fx.failure');
      assert.equal(State.storyChecks[key].branch.status, 'completed');
      assert.equal(State.inv.medkit || 0, medBefore + 1);
      if (success) {
        assert.equal(State.flags.fx_fact_archive_seen, true);
        assert.equal(State.flags.fx_fact_witness_alerted, undefined);
        assert.deepEqual(State.knowledge.order, ['fx_evidence_a']);
        assert.equal(State.quests.fx_quest.current, 'fx_goal_success');
      } else {
        assert.equal(State.flags.fx_fact_witness_alerted, true);
        assert.equal(State.flags.fx_alt_route, true);
        assert.equal(State.flags.fx_fact_archive_seen, undefined);
        assert.deepEqual(State.knowledge.order, ['fx_evidence_b']);
        assert.equal(State.quests.fx_quest.current, 'fx_goal_failure');
      }
      assert.deepEqual(Quests.visibleStages(quest()).map(s => s.id),
        ['fx_start', success ? 'fx_goal_success' : 'fx_goal_failure']);
      assert.equal(Quests.visibleStages(quest()).some(s => s.id === (success ? 'fx_goal_failure' : 'fx_goal_success')), false);

      if (success) {
        assert.equal(chooseId('continue'), true);
        assert.equal(State.dialogue.id, 'fx.hub');
        assert.equal(hasChoice('go_gate'), false);
        assert.equal(chooseDataIndex(1), false, 'gated choice cannot be forced by data index');
        assert.equal(Dialogue.start('fx.gate'), false, 'gated node cannot be started directly');
        assert.equal(State.dialogue.id, 'fx.hub');
        assert.equal(chooseId('go_alt'), true);
        assert.equal(State.dialogue.id, 'fx.alt_hub');
        assert.equal(hasChoice('alt_a'), false);
        assert.equal(chooseId('alt_b'), true);
        assert.equal(State.dialogue.id, 'fx.alt_b');
        assert.equal(chooseId('back'), true);
        assert.equal(chooseId('back'), true);
        assert.equal(State.dialogue.id, 'fx.hub');
      } else {
        assert.equal(chooseId('alt_route'), true);
        assert.equal(State.dialogue.id, 'fx.alt_hub');
        assert.equal(hasChoice('alt_a'), true);
        assert.equal(chooseId('alt_a'), true);
        assert.equal(State.dialogue.id, 'fx.alt_a');
        assert.equal(chooseId('back'), true);
        assert.equal(chooseId('back'), true);
        assert.equal(State.dialogue.id, 'fx.hub');
      }
      assert.deepEqual(State.knowledge.order, success
        ? ['fx_evidence_a', 'fx_evidence_b']
        : ['fx_evidence_b', 'fx_evidence_a']);
      assert.equal(State.storyChecks[key].branch.status, 'completed');
      assert.equal(State.stats.checks, 1, 'alternate evidence must not reroll the check');
      assert.equal(State.quests.fx_quest.current, 'fx_finale');
      assert.ok(Quests.visibleStages(quest()).some(s => s.id === 'fx_finale' && s.current));
      assert.equal(hasChoice('go_gate'), true);
      assert.equal(Dialogue.start('fx.gate'), true);

      assert.equal(chooseId('to_finale'), true);
      assert.equal(State.dialogue.id, 'fx.finale');
      assert.equal(State.flags.fx_finale_done, true);
      assert.equal(State.quests.fx_quest.status, 'done');
      assert.equal(State.player.xp, 1);
      assert.deepEqual(Quests.visibleStages(quest()).map(s => [s.id, s.completed]),
        [['fx_start', true], [success ? 'fx_goal_success' : 'fx_goal_failure', true], ['fx_finale', true]]);

      // completed story check is hidden and cannot be clicked through by data index
      Dialogue.end();
      assert.equal(Dialogue.start('fx.start'), true);
      assert.equal(hasChoice('try_decode'), false);
      assert.equal(chooseDataIndex(0), false);
      assert.equal(State.stats.checks, 1);
      assert.equal(State.inv.medkit || 0, medBefore + 1);
      assert.equal(State.storyChecks[key].roll, success ? 20 : 1);
      Dialogue.end();
    }
  } finally {
    Math.random = random;
    cleanup();
  }
});

test('Story checks: repeat, explicit context, save/load/import/newGame', async () => {
  const random = Math.random;
  try {
    resetState();
    installFlowFixture();
    let rolls = 0;
    Math.random = () => { rolls++; return 0; };
    assert.equal(Dialogue.start('fx_flow.start'), true);
    const medBefore = State.inv.medkit || 0;
    let diceEvents = 0;
    const offDice = Bus.on('dice', () => { diceEvents++; });
    try {
      assert.equal(chooseId('roll'), true);
      assert.equal(chooseId('roll'), true);
      assert.equal(rolls, 1);
      assert.equal(diceEvents, 1);
      assert.equal(State.stats.checks, 1);
      assert.equal(State.inv.medkit || 0, medBefore + 1);
      const key = StoryChecks.key('fx_flow_check');
      const first = State.storyChecks[key];
      assert.equal(first.branch.status, 'pending');
      assert.equal(first.outcome, 'failure');

      // same storyId + new explicit context is a new attempt, old record is immutable
      Math.random = () => { rolls++; return 0.99; };
      const secondRes = applyIntent('checkSkill', {
        attr: 'tech', dc: 10,
        story: { storyId: 'fx_flow_check', context: 'retry', success: 'fx_flow.pos', fail: 'fx_flow.neg' }
      });
      assert.equal(secondRes.ok, true);
      assert.equal(secondRes.result.outcome, 'success');
      assert.equal(secondRes.result.roll, 20);
      assert.equal(secondRes.result.key, 'fx_flow_check:retry');
      assert.equal(rolls, 2);
      assert.equal(State.stats.checks, 2);
      assert.equal(State.storyChecks[key].outcome, 'failure');

      // repeat of second context returns stored result without calling dice
      Math.random = () => { rolls++; return 0; };
      const repeatRes = applyIntent('checkSkill', {
        attr: 'tech', dc: 10,
        story: { storyId: 'fx_flow_check', context: 'retry', success: 'fx_flow.pos', fail: 'fx_flow.neg' }
      });
      assert.equal(repeatRes.ok, true);
      assert.equal(repeatRes.result.outcome, 'success');
      assert.equal(repeatRes.result.roll, 20);
      assert.equal(rolls, 2);
      assert.equal(State.stats.checks, 2);
    } finally { offDice(); }

    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.neg');
    assert.equal(State.flags.fx_flow_neg_flag, true);
    assert.equal(State.storyChecks[StoryChecks.key('fx_flow_check')].branch.status, 'completed');

    const saved = Save.serialize();
    const parsed = JSON.parse(saved);
    assert.deepEqual(parsed.storyChecks, State.storyChecks);
    const expected = structuredClone(State.storyChecks);
    assert.equal(Save.apply(JSON.parse(saved)), true);
    assert.deepEqual(State.storyChecks, expected);
    assert.equal(State.dialogue, null);

    State.storyChecks = {};
    assert.equal(Save.importJSON(saved), true);
    assert.deepEqual(State.storyChecks, expected);
    assert.equal(Save.importJSON(saved), true);
    assert.deepEqual(State.storyChecks, expected);

    Game.newGame(1, { intro: false });
    assert.deepEqual(State.storyChecks, {});
  } finally {
    Math.random = random;
    cleanup();
  }
});

test('Story checks: pending survives interruption and save/load, branch opens once', async () => {
  const random = Math.random;
  try {
    resetState();
    installFlowFixture();
    Math.random = () => 0;
    assert.equal(Dialogue.start('fx_flow.start'), true);
    const medBefore = State.inv.medkit || 0;
    assert.equal(chooseId('roll'), true);
    const key = StoryChecks.key('fx_flow_check');
    assert.equal(State.storyChecks[key].branch.status, 'pending');
    const saved = Save.serialize();
    Dialogue.end();
    assert.equal(State.dialogue, null);
    await wait(950);
    assert.equal(State.flags.fx_flow_neg_flag, undefined);
    assert.equal(State.storyChecks[key].branch.status, 'pending');
    assert.equal(State.inv.medkit || 0, medBefore + 1);

    assert.equal(Save.apply(JSON.parse(saved)), true);
    assert.equal(State.dialogue, null);
    assert.equal(State.storyChecks[key].branch.status, 'pending');
    assert.equal(State.storyChecks[key].roll, 1);
    assert.equal(State.inv.medkit || 0, medBefore + 1);

    assert.equal(Dialogue.start('fx_flow.start'), true);
    assert.equal(State.dialogue.id, 'fx_flow.start');
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.neg');
    assert.equal(State.storyChecks[key].branch.status, 'completed');
    assert.equal(State.flags.fx_flow_neg_flag, true);
    assert.equal(State.inv.medkit || 0, medBefore + 1);
    assert.equal(State.dialogue.history.filter(id => id === 'fx_flow.neg').length, 1);
    Dialogue.end();
  } finally {
    Math.random = random;
    cleanup();
  }
});

test('Story checks: refusal and pending are not failures and save no fake outcome', async () => {
  const random = Math.random;
  const oldMode = setHostMode('local')?.mode || 'local';
  let net = null;
  try {
    resetState();
    installFlowFixture();

    // rules refusal: hero down
    State.player.hp = 0;
    const denied = applyIntent('checkSkill', {
      attr: 'tech', dc: 10,
      story: { storyId: 'fx_refused', success: 'fx_flow.pos', fail: 'fx_flow.neg' }
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.error, 'hero_down');
    assert.deepEqual(State.storyChecks, {});
    assert.equal(State.stats.checks, 0);

    State.player.hp = State.player.hpMax;
    assert.equal(Dialogue.start('fx_flow.start'), true);
    State.player.hp = 0;
    const medBefore = State.inv.medkit || 0;
    assert.equal(chooseId('roll'), false);
    assert.deepEqual(State.storyChecks, {});
    assert.equal(State.stats.checks, 0);
    assert.equal(State.inv.medkit || 0, medBefore);
    assert.equal(State.dialogue.id, 'fx_flow.start');
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.start');
    assert.equal(State.flags.fx_flow_neg_flag, undefined);
    assert.equal(State.flags.fx_flow_pos_flag, undefined);
    State.player.hp = State.player.hpMax;
    Dialogue.end();

    // invalid story spec is also a refusal, not a failure
    const bad = applyIntent('checkSkill', {
      attr: 'tech', dc: 10, story: { storyId: 'bad:id', success: 'a', fail: 'b' }
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.error, 'bad_story');
    assert.deepEqual(State.storyChecks, {});

    // non-leader pending: wait for leader, do not invent a record
    net = createNetHost(() => true, null, { id: 'guest', leaderId: 'leader' });
    setHostMode('net', net);
    const pending = Skill.check('tech', 10, undefined, {
      storyId: 'fx_pending', success: 'fx_flow.pos', fail: 'fx_flow.neg',
      source: 'fx_flow.start', choice: 'roll'
    });
    assert.equal(pending.pending, true);
    assert.equal(typeof pending.reply?.then, 'function');
    assert.equal(pending.outcome, undefined);
    assert.deepEqual(State.storyChecks, {});
    assert.equal(State.stats.checks, 0);
    net.dispose();
    net = null;
    setHostMode(oldMode === 'net' ? 'local' : oldMode);
  } finally {
    if (net) net.dispose();
    setHostMode('local');
    Math.random = random;
    cleanup();
  }
});

test('Story checks: stale timers do not cross changed nodes, foreign dialogues or newGame', async () => {
  const random = Math.random;
  try {
    resetState();
    installFlowFixture();
    Math.random = () => 0;
    const key = StoryChecks.key('fx_flow_check');

    // same dialogue, another branch before the delayed transition
    assert.equal(Dialogue.start('fx_flow.start'), true);
    assert.equal(chooseId('roll'), true);
    assert.equal(chooseId('other'), true);
    assert.equal(State.dialogue.id, 'fx_flow.other');
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.other');
    assert.equal(State.flags.fx_flow_neg_flag, undefined);
    assert.equal(State.storyChecks[key].branch.status, 'pending');
    Dialogue.end();
    assert.equal(Dialogue.start('fx_flow.start'), true);
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.neg');
    assert.equal(State.storyChecks[key].branch.status, 'completed');
    assert.equal(State.dialogue.history.filter(id => id === 'fx_flow.neg').length, 1);

    // pending branch must not fire inside an unrelated dialogue
    resetState();
    installFlowFixture();
    assert.equal(Dialogue.start('fx_flow.start'), true);
    assert.equal(chooseId('roll'), true);
    assert.equal(Dialogue.start('fx_flow.foreign'), true);
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.foreign');
    assert.equal(State.flags.fx_flow_neg_flag, undefined);
    assert.equal(State.storyChecks[key].branch.status, 'pending');
    Dialogue.end();
    assert.equal(Dialogue.start('fx_flow.start'), true);
    await wait(950);
    assert.equal(State.dialogue.id, 'fx_flow.neg');
    assert.equal(State.storyChecks[key].branch.status, 'completed');

    // newGame cancels old queue and clears checks
    resetState();
    installFlowFixture();
    assert.equal(Dialogue.start('fx_flow.start'), true);
    assert.equal(chooseId('roll'), true);
    Game.newGame(1, { intro: false });
    assert.deepEqual(State.storyChecks, {});
    await wait(950);
    assert.equal(State.flags.fx_flow_neg_flag, undefined);
    assert.equal(State.dialogue, null);
  } finally {
    Math.random = random;
    cleanup();
  }
});

test('Quest graph: any/OR, known-knowledge AND, early events, hidden stages, persistence', () => {
  try {
    resetState();
    putKnowledge('fx_k1', { topicId: 'fx_topic', sourceId: 'fx_a', sourceType: 'document', sourceKey: 'fx.s1', topicKey: 'fx.topic', textKey: 'fx.t1', text: 'K1' });
    putKnowledge('fx_k2', { topicId: 'fx_topic', sourceId: 'fx_b', sourceType: 'document', sourceKey: 'fx.s2', topicKey: 'fx.topic', textKey: 'fx.t2', text: 'K2' });
    putQuest('fx_graph_or', {
      title: 'Graph OR/AND', category: 'main',
      graph: { entry: 's_start' },
      stages: [
        { id: 's_start', text: 'Start', any: 'fx_g1|fx_g2', next: 's_and' },
        { id: 's_and', text: 'Both known', cond: { knowledge: ['fx_k1', 'fx_k2'] }, next: 's_early' },
        { id: 's_early', text: 'Early flag', cond: { flag: 'fx_early' }, next: 's_hidden' },
        { id: 's_hidden', text: 'Hidden auto', hidden: true, optional: true, next: 's_final' },
        { id: 's_final', text: 'Final goal', cond: { flag: 'fx_final' } }
      ],
      rewards: { xp: 2 }
    });
    assert.equal(Quests.start('fx_graph_or'), true);
    const quest = () => Quests.list().find(q => q.id === 'fx_graph_or');
    assert.deepEqual(Quests.visibleStages(quest()).map(s => s.id), ['s_start']);
    assert.equal(applyIntent('questAdvance', { id: 'fx_graph_or' }).error, 'quest_event_required');

    // events arrive while their stages are still future/not active
    applyEffect({ knowledgeFound: ['fx_k1', 'fx_k2'] });
    applyEffect({ flag: 'fx_early' });
    assert.equal(State.quests.fx_graph_or.current, 's_start');
    assert.equal(testCond({ knowledge: ['fx_k1', 'fx_k2'] }).ok, true);
    assert.equal(testCond({ knowledge: 'fx_k1' }).ok, true);
    assert.equal(testCond({ all: [{ knowledge: 'fx_k1' }, { flag: 'fx_early' }] }).ok, true);

    // OR stage completes on the second token
    applyEffect({ flag: 'fx_g2' });
    assert.equal(State.quests.fx_graph_or.current, 's_final');
    assert.deepEqual(State.quests.fx_graph_or.visited, ['s_start', 's_and', 's_early', 's_hidden', 's_final']);
    assert.deepEqual(State.quests.fx_graph_or.completed, ['s_start', 's_and', 's_early', 's_hidden']);
    assert.deepEqual(Quests.visibleStages(quest()).map(s => [s.id, s.completed, s.current]),
      [['s_start', true, false], ['s_and', true, false], ['s_early', true, false], ['s_final', false, true]]);
    assert.equal(Quests.visibleStages(quest()).some(s => s.id === 's_hidden'), false);
    assert.equal(State.player.xp, 0);

    const saved = Save.serialize();
    assert.equal(Save.apply(JSON.parse(saved)), true);
    assert.deepEqual(State.quests.fx_graph_or.visited, ['s_start', 's_and', 's_early', 's_hidden', 's_final']);
    assert.deepEqual(State.quests.fx_graph_or.completed, ['s_start', 's_and', 's_early', 's_hidden']);
    assert.equal(State.quests.fx_graph_or.current, 's_final');
    assert.deepEqual(Quests.visibleStages(quest()).map(s => s.id), ['s_start', 's_and', 's_early', 's_final']);

    applyEffect({ flag: 'fx_final' });
    assert.equal(State.quests.fx_graph_or.status, 'done');
    assert.equal(State.quests.fx_graph_or.current, null);
    assert.equal(State.player.xp, 2);
    assert.deepEqual(Quests.visibleStages(quest()).map(s => [s.id, s.completed]),
      [['s_start', true], ['s_and', true], ['s_early', true], ['s_final', true]]);
    applyEffect({ flag: 'fx_final' });
    assert.equal(State.player.xp, 2);
  } finally { cleanup(); }
});

test('Quest graph: conditional branches choose different goals and converge', () => {
  try {
    const cases = [
      { chooseA: true, done: 'fx_a_done', knowledge: ['fx_k1', 'fx_k2'], goal: 'path_a' },
      { chooseA: false, done: 'fx_b_done', knowledge: ['fx_k1', 'fx_k2'], goal: 'path_b' },
      { chooseA: false, done: 'fx_c_done', knowledge: ['fx_k1'], goal: 'path_c' }
    ];
    for (const c of cases) {
      resetState();
      clearFixtures();
      putKnowledge('fx_k1', { topicId: 'fx_topic', sourceId: 'fx_a', sourceType: 'document', sourceKey: 'fx.s1', topicKey: 'fx.topic', textKey: 'fx.t1', text: 'K1' });
      putKnowledge('fx_k2', { topicId: 'fx_topic', sourceId: 'fx_b', sourceType: 'document', sourceKey: 'fx.s2', topicKey: 'fx.topic', textKey: 'fx.t2', text: 'K2' });
      putQuest('fx_graph_branch', {
        title: 'Graph branch', category: 'main',
        graph: { entry: 'start' },
        stages: [
          {
            id: 'start', text: 'Start', cond: { flag: 'fx_go' },
            branches: [
              { cond: { flag: 'fx_choose_a' }, next: 'path_a' },
              { cond: { knowledge: ['fx_k1', 'fx_k2'] }, goto: 'path_b' }
            ],
            next: 'path_c'
          },
          { id: 'path_a', text: 'Path A', cond: { flag: 'fx_a_done' }, next: 'finale' },
          { id: 'path_b', text: 'Path B', cond: { flag: 'fx_b_done' }, next: 'finale' },
          { id: 'path_c', text: 'Path C', cond: { flag: 'fx_c_done' }, goto: 'finale' },
          { id: 'finale', text: 'Finale', cond: { flag: 'fx_end' } }
        ]
      });
      assert.equal(Quests.start('fx_graph_branch'), true);
      if (c.knowledge.length) applyEffect({ knowledgeFound: c.knowledge });
      // Snapshot the branch conditions at the triggering event, before completing any target.
      if (c.chooseA) applyEffect({ flag: 'fx_choose_a' });
      assert.equal(State.quests.fx_graph_branch.current, 'start');
      applyEffect({ flag: 'fx_go' });
      const q = Quests.list().find(x => x.id === 'fx_graph_branch');
      assert.equal(State.quests.fx_graph_branch.current, c.goal, c.goal);
      assert.deepEqual(State.quests.fx_graph_branch.visited, ['start', c.goal]);
      const visible = Quests.visibleStages(q).map(s => s.id);
      assert.deepEqual(visible, ['start', c.goal]);
      for (const other of ['path_a', 'path_b', 'path_c', 'finale']) {
        if (other !== c.goal) assert.equal(visible.includes(other), false, other);
      }
      // A later fact cannot retroactively select another branch or reveal it in the journal.
      if (!c.chooseA) applyEffect({ flag: 'fx_choose_a' });
      if (c.knowledge.length === 1) applyEffect({ knowledgeFound: 'fx_k2' });
      assert.equal(State.quests.fx_graph_branch.current, c.goal);
      assert.deepEqual(State.quests.fx_graph_branch.visited, ['start', c.goal]);
      applyEffect({ flag: c.done });
      assert.equal(State.quests.fx_graph_branch.current, 'finale');
      assert.deepEqual(State.quests.fx_graph_branch.visited, ['start', c.goal, 'finale']);
      applyEffect({ flag: 'fx_end' });
      assert.equal(State.quests.fx_graph_branch.status, 'done');
      assert.deepEqual(State.quests.fx_graph_branch.visited, ['start', c.goal, 'finale']);
    }
  } finally { cleanup(); }
});

test('Quest graph: rejects unknown targets and invalid graphs, blocks repeat loops', () => {
  const warn = console.warn;
  const warnings = [];
  try {
    resetState();
    putQuest('fx_bad_next', { title: 'Bad next', stages: [{ id: 'a', text: 'A', next: 'missing' }] });
    putQuest('fx_bad_branch', { title: 'Bad branch', stages: [{ id: 'a', text: 'A', branches: [{ cond: { always: true }, goto: 'missing' }] }] });
    putQuest('fx_bad_dup', { title: 'Dup', stages: [{ id: 'a', text: 'A' }, { id: 'a', text: 'B' }] });
    putQuest('fx_bad_entry', { title: 'Bad entry', graph: { entry: 'nope' }, stages: [{ id: 'a', text: 'A' }] });
    for (const id of ['fx_bad_next', 'fx_bad_branch', 'fx_bad_dup', 'fx_bad_entry']) {
      assert.equal(Quests.start(id), false, id);
      assert.equal(State.quests[id], undefined, id);
    }

    console.warn = (...args) => { warnings.push(args.join(' ')); };
    putQuest('fx_cycle', {
      title: 'Cycle', graph: { entry: 'a' },
      stages: [
        { id: 'a', text: 'A', cond: { flag: 'fx_go' }, next: 'b' },
        { id: 'b', text: 'B', cond: { flag: 'fx_go' }, next: 'a' }
      ]
    });
    assert.equal(Quests.start('fx_cycle'), true);
    applyEffect({ flag: 'fx_go' });
    assert.equal(State.quests.fx_cycle.status, 'active');
    assert.equal(State.quests.fx_cycle.current, 'b');
    assert.deepEqual(State.quests.fx_cycle.visited, ['a', 'b']);
    assert.deepEqual(State.quests.fx_cycle.completed, ['a']);
    assert.ok(warnings.some(w => w.includes('repeat')));
    assert.equal(Quests.advance('fx_cycle'), false);
    assert.equal(State.quests.fx_cycle.current, 'b');

    warnings.length = 0;
    putQuest('fx_runtime', {
      title: 'Runtime unknown', graph: { entry: 'a' },
      stages: [
        { id: 'a', text: 'A', cond: { flag: 'fx_r1' }, next: 'b' },
        { id: 'b', text: 'B', cond: { flag: 'fx_r2' }, next: 'c' },
        { id: 'c', text: 'C' }
      ]
    });
    assert.equal(Quests.start('fx_runtime'), true);
    QUESTS.fx_runtime.stages[0].next = 'missing';
    applyEffect({ flag: 'fx_r1' });
    assert.equal(State.quests.fx_runtime.current, 'a');
    assert.deepEqual(State.quests.fx_runtime.completed, []);
    assert.ok(warnings.some(w => w.includes('unknown')));
  } finally {
    console.warn = warn;
    cleanup();
  }
});

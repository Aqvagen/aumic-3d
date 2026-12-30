/* tests/host.test.js · слой исполнения правил: local, net, ведущий.
   Запуск: node --test tests/
   Как и core-state.test.js, боевой src/core.js импортируется с подставленными
   window и localStorage: правила пишут в localStorage только через Store
   (под try), а RulesApi вешают на window — в Node его нет. */
import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis.window || {};
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

const { createLocalHost, createNetHost, attachRemoteHost } = await import('../src/core/host.js');
const { getState, patchState } = await import('../src/core/state.js');
const core = await import('../src/core.js');   /* регистрирует боевые намерения */
const { host, setHostMode, Items, Games } = core;
const { PROPS } = await import('../src/data.js');
const { ITEM_USES } = await import('../src/games.js'); /* величина лечения — из данных */

/* Контейнер состояния для сетевых тестов: у двух окон он свой, как в
   браузере. Форма та же, что у src/core/state.js: getState, patchState,
   шина 'change' по ключам корня. */
function makeStore(initial) {
  const root = structuredClone(initial);
  const subs = new Map();
  const bus = {
    on(evt, fn) {
      if (typeof fn !== 'function') return () => {};
      if (!subs.has(evt)) subs.set(evt, new Set());
      subs.get(evt).add(fn);
      return () => bus.off(evt, fn);
    },
    off(evt, fn) { subs.get(evt)?.delete(fn); },
    emit(evt, payload) { subs.get(evt)?.forEach(fn => fn(payload)); }
  };
  const api = {
    getState: () => root,
    patchState(fn) {
      const before = structuredClone(root);
      const out = fn(root);
      for (const key of new Set([...Object.keys(before), ...Object.keys(root)])) {
        if (JSON.stringify(before[key]) !== JSON.stringify(root[key])) bus.emit('change', key);
      }
      return out === undefined ? root : out;
    }
  };
  return { api, bus, root };
}

/* Личные поля должны оставаться у владельца даже при изменениях внутри
   вложенных объектов (как в боевых Items._use/Progress.hp). */
function useMedkit(intent, seat) {
  if (intent.name !== 'useItem') return { ok: false, error: 'unknown_intent', events: [] };
  const state = seat.store.api.getState();
  state.inv.medkit -= 1;
  state.player.hp = 50;
  return { ok: true, events: [{ type: 'useItem', payload: { id: intent.payload.id } }] };
}

function setFact(intent, seat) {
  if (intent.name !== 'setFact') return { ok: false, error: 'unknown_intent', events: [] };
  seat.store.api.getState().flags[intent.payload.id] = true;
  return { ok: true, events: [{ type: 'fact', payload: intent.payload }] };
}

/* Стенд комнаты: у каждого окна своё состояние, канал синхронный и, как
   serve.py, не возвращает пакет отправителю. Кто ведёт — говорит пакет leader
   (specs[id].lead). applied — сколько намерений окно исполнило САМО: по нему
   видно, что правила исполняются в одном месте, а не в каждом окне. */
function makeRoom(specs, applyFor) {
  const seats = new Map();
  const sent = [];                       /* всё, что ушло в канал */
  const wire = from => msg => {
    sent.push({ from, ...msg });
    for (const [id, seat] of seats) {
      if (id !== from) seat.host.receive({ ...msg, room: 'r' });
    }
    return true;
  };
  for (const [id, spec] of Object.entries(specs)) {
    seats.set(id, {
      id, store: makeStore(spec.init || {}), lead: spec.lead || null,
      host: null, applied: 0, dialogues: [], ends: [], diffs: [], terminals: []
    });
  }
  for (const seat of seats.values()) {
    seat.host = createNetHost(wire(seat.id), null, {
      id: seat.id,
      state: seat.store.api,
      bus: seat.store.bus,
      leaderId: seat.lead,
      apply: intent => { seat.applied++; return applyFor(intent, seat); },
      onDiff: keys => seat.diffs.push(keys),
      onTerminal: result => seat.terminals.push({ result, state: structuredClone(seat.store.api.getState()) }),
      onDialogue: msg => seat.dialogues.push(msg),
      onDialogueEnd: msg => seat.ends.push(msg)
    });
  }
  return { seats, sent, seat: id => seats.get(id) };
}

test('терминал: итог ведущего и гостя приходит после фактов и журнала, без повтора при sync', async () => {
  const room = makeRoom({ a: { lead: 'a' }, b: { lead: 'a' } }, ({ payload }, seat) => {
    if (payload.deny) return { ok: false, error: 'denied' };
    const state = seat.store.api.getState();
    state.flags = { checked: true };
    state.log = [{ text: 'checked' }];
    return { ok: true, result: { success: false, roll: seat.applied } };
  });
  const a = room.seat('a'), b = room.seat('b');
  const check = { name: 'checkSkill', payload: { terminal: 'main_term' } };
  for (const actor of [b, a]) {
    const reply = await actor.host.dispatch(check);
    assert.deepEqual(b.terminals.at(-1), {
      result: reply.result, state: { flags: { checked: true }, log: [{ text: 'checked' }] }
    });
  }
  a.host.shareState('b');
  await b.host.dispatch({ name: 'checkSkill', payload: { terminal: 'main_term', deny: true } });
  await a.host.dispatch('checkSkill');
  b.host.receive({ type: 'state', from: 'c', diff: {}, terminal: { success: true } });
  assert.equal(b.applied, 0);
  assert.equal(a.terminals.length, 0);
  assert.deepEqual(b.terminals.map(t => t.result.roll), [1, 2]);
});

test('локальный host: намерение применяется, состояние меняется', async () => {
  setHostMode('local');
  const local = createLocalHost();
  /* поля результата доступны синхронно — обёртки core.js не ждут промис */
  const sync = local.dispatch({ name: 'move', payload: { x: 2.5, z: -1.5 } });
  assert.equal(sync.ok, true);
  assert.deepEqual(local.lastChanges(), ['player']);
  assert.equal(getState().player.pos.x, 2.5);
  assert.equal(getState().player.pos.z, -1.5);

  const waited = await local.dispatch({ name: 'move', payload: { x: 0, z: 0 } });
  assert.equal(waited.ok, true);
  assert.equal(getState().player.pos.x, 0);

  const denied = local.dispatch({ name: 'talk', payload: { nodeId: 'nope' } });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'no_such_node');
  assert.equal(local.dispatch({ name: 'nope' }).error, 'unknown_intent:nope');
  /* локальному окну делиться нечем: ведущий он сам, рассылки нет */
  assert.equal(local.isLeader(), true);
  assert.equal(local.shareDialogue({ id: 'x' }), false);
  assert.equal(local.shareState(), false);
  local.dispose();
});

test('обёртки core.js исполняются через текущий host', () => {
  setHostMode('local');
  assert.equal(host().mode, 'local');
  assert.equal(typeof host().dispatch, 'function');
  patchState(s => { s.inv.medkit = 1; s.player.hp = 10; });
  assert.equal(Items.use('medkit'), true);       /* прежний возврат — bool */
  /* Ожидание изменилось: лечение аптечки — из данных (economy.medkit.hp, было
     40, стало 20), потолок — максимум героя из формулы боя (30 + 10 × тело 2).
     Тест проверяет, что правила исполнил текущий host, поэтому величина
     считается по данным, а не подгоняется под прежнее 50. */
  assert.equal(getState().player.hp,
    Math.min(getState().player.hpMax, 10 + ITEM_USES.medkit.hp));
  assert.equal(Items.use('medkit'), false);      /* второй раз предмета нет */
});

test('не ведущий: проверка терминала ждёт итога и не пишет факт', () => {
  PROPS.main_term = { tag: 'main_term', terminal: true };
  patchState(s => { s.flags = {}; });
  const net = createNetHost(() => true, null, { id: 'b', leaderId: 'a' });
  setHostMode('net', net);
  const res = Games.terminalCheck('main_term');
  assert.equal(res.pending, true);               /* итога ещё нет — это ожидание */
  assert.equal(getState().flags.f_term_ok, undefined);
  assert.equal(getState().flags.f_term_fail, undefined);
  setHostMode('local');
  delete PROPS.main_term;
});

test('отказ правил на проверке терминала не пишет факт', () => {
  PROPS.main_term = { tag: 'main_term', terminal: true };
  setHostMode('local');
  patchState(s => { s.flags = {}; s.player.hp = 0; });
  const res = Games.terminalCheck('main_term');
  assert.equal(res.error, 'hero_down');
  assert.equal(getState().flags.f_term_ok, undefined);
  assert.equal(getState().flags.f_term_fail, undefined);
  patchState(s => { s.player.hp = 100; });
  delete PROPS.main_term;
});

test('аптечка, HP и расход предметов остаются у владельца в обе стороны', async () => {
  const room = makeRoom({
    a: { init: { inv: { medkit: 2 }, player: { hp: 15 } }, lead: 'a' },
    b: { init: { inv: { medkit: 1 }, player: { hp: 10 } }, lead: 'a' }
  }, useMedkit);
  const a = room.seat('a'), b = room.seat('b');
  const res = await b.host.dispatch({ name: 'useItem', payload: { id: 'medkit' } });
  assert.equal(res.ok, true);
  assert.equal(b.applied, 1);
  assert.equal(a.applied, 0);
  assert.equal(a.store.api.getState().inv.medkit, 2);
  assert.equal(a.store.api.getState().player.hp, 15);
  assert.equal(b.store.api.getState().inv.medkit, 0);
  assert.equal(b.store.api.getState().player.hp, 50);
  assert.equal(a.host.dispatch({ name: 'useItem', payload: { id: 'medkit' } }).ok, true);
  assert.equal(a.store.api.getState().inv.medkit, 1);
  assert.equal(b.store.api.getState().inv.medkit, 0);
  assert.deepEqual(room.sent, []);
});

test('личные намерения и JSON слота не уходят в сеть, входящие не исполняются', () => {
  const room = makeRoom({ a: { init: {}, lead: 'a' }, b: { init: {}, lead: 'a' } },
    (msg, seat) => {
      seat.store.api.getState().log = [{ text: msg.payload.text }];
      return { ok: true };
    });
  const a = room.seat('a'), b = room.seat('b');
  const local = ['saveGame', 'loadGame', 'importSave', 'itemEquip', 'itemRemove', 'itemUnequip', 'itemDrop', 'itemPickup', 'useItem', 'move', 'spendProgress'];
  for (const name of local) {
    const intent = { name, payload: { text: 'private' } };
    assert.equal(b.host.dispatch(intent).ok, true, name);
    assert.equal(a.host.dispatch(intent).ok, true, name);
    assert.equal(a.host.receive({ type: 'intent', id: 'b:1', from: 'b', ...intent }), true);
  }
  assert.equal(a.applied, local.length);
  assert.equal(b.applied, local.length);
  assert.deepEqual(room.sent, []);
});

test('общее намерение партнёра исполняет ведущий, diff доезжает до всех без личных полей', async () => {
  const room = makeRoom({
    a: { init: { flags: {}, inv: { medkit: 1 }, player: { hp: 10 } }, lead: 'a' },
    b: { init: { flags: {}, inv: { medkit: 2 }, player: { hp: 20 } }, lead: 'a' },
    c: { init: { flags: {} }, lead: 'a' }
  }, (intent, seat) => {
    useMedkit({ name: 'useItem', payload: { id: 'medkit' } }, seat);
    return setFact(intent, seat);
  });
  const a = room.seat('a'), b = room.seat('b');
  const res = await b.host.dispatch({ name: 'setFact', payload: { id: 'f_order' } });
  assert.equal(res.ok, true);
  assert.equal(b.applied, 0);
  assert.equal(a.applied, 1);
  for (const seat of room.seats.values()) assert.equal(seat.store.api.getState().flags.f_order, true);
  assert.deepEqual(b.diffs.at(-1), ['flags']);
  assert.equal(b.store.api.getState().inv.medkit, 2);
  assert.equal(b.store.api.getState().player.hp, 20);
  assert.ok(room.sent.some(m => m.type === 'intent' && m.name === 'setFact' && m.from === 'b'));
  assert.ok(room.sent.some(m => m.type === 'intentResult' && m.ok && m.from === 'a' && m.to === 'b'));
  assert.deepEqual(room.sent.find(m => m.type === 'state' && m.from === 'a').diff, { flags: { f_order: true } });
});

test('сведения общие: readKnowledge исполняет ведущий, diff и снимок несут knowledge', async () => {
  const applyFor = (intent, seat) => {
    if (intent.name !== 'readKnowledge') return { ok: false, error: 'unknown_intent', events: [] };
    const state = seat.store.api.getState();
    const id = intent.payload.id;
    state.knowledge = {
      ...state.knowledge,
      read: { ...(state.knowledge?.read || {}), [id]: true }
    };
    return { ok: true, events: [{ type: 'knowledge', payload: { id, read: true } }] };
  };
  const initial = {
    found: { cross_admin: true }, order: ['cross_admin'], read: {}
  };
  const room = makeRoom({
    a: { init: { flags: {}, knowledge: structuredClone(initial), player: { hp: 10 }, inv: { medkit: 1 } }, lead: 'a' },
    b: { init: { flags: {}, knowledge: { found: {}, order: [], read: {} }, player: { hp: 20 }, inv: { medkit: 2 } }, lead: 'a' }
  }, applyFor);
  const a = room.seat('a'), b = room.seat('b');

  const res = await b.host.dispatch({ name: 'readKnowledge', payload: { id: 'cross_admin' } });
  assert.equal(res.ok, true);
  assert.equal(b.applied, 0);
  assert.equal(a.applied, 1);
  assert.equal(a.store.api.getState().knowledge.read.cross_admin, true);
  assert.equal(b.store.api.getState().knowledge.read.cross_admin, true);
  assert.ok(b.diffs.at(-1).includes('knowledge'));
  assert.ok(room.sent.some(m => m.type === 'intent' && m.name === 'readKnowledge' && m.from === 'b'));
  const diffPacket = room.sent.find(m => m.type === 'state' && m.from === 'a' && m.diff?.knowledge);
  assert.deepEqual(diffPacket.diff.knowledge, {
    found: { cross_admin: true }, order: ['cross_admin'], read: { cross_admin: true }
  });
  assert.equal('player' in diffPacket.diff, false);
  assert.equal('inv' in diffPacket.diff, false);

  const cInit = {};
  room.seats.set('c', {
    id: 'c', store: makeStore(cInit), lead: 'a',
    host: null, applied: 0, dialogues: [], ends: [], diffs: [], terminals: []
  });
  const c = room.seat('c');
  c.host = createNetHost(() => true, null, {
    id: 'c', state: c.store.api, bus: c.store.bus, leaderId: 'a',
    apply: intent => applyFor(intent, c),
  });
  const before = room.sent.length;
  assert.equal(a.host.receive({ type: 'hello', id: 'c', room: 'r' }), false);
  const snap = room.sent.slice(before).find(m => m.type === 'state' && m.from === 'a' && m.diff);
  assert.ok(snap);
  assert.deepEqual(snap.diff.knowledge, {
    found: { cross_admin: true }, order: ['cross_admin'], read: { cross_admin: true }
  });
  assert.equal('player' in snap.diff, false);
  assert.equal('inv' in snap.diff, false);
});

test('ведущий исполняет и своё намерение — синхронно, как локальный host', () => {
  const room = makeRoom({ a: { init: { inv: { medkit: 1 }, player: { hp: 100 } }, lead: 'a' } }, useMedkit);
  const a = room.seat('a');
  const res = a.host.dispatch({ name: 'useItem', payload: { id: 'medkit' } });
  assert.equal(res.ok, true);                    /* поля доступны без await */
  assert.equal(a.store.api.getState().inv.medkit, 0);
  assert.equal(a.host.isLeader(), true);
});

test('наряд общий: стадия правится на месте и приезжает целиком, status не теряется', () => {
  const applyFor = (intent, seat) => {
    if (intent.name !== 'questAdvance') return { ok: false, error: 'unknown_intent', events: [] };
    const st = seat.store.api.getState().quests.q_order;
    st.stage += 1;                       /* вложенное поле, как Quests.advance */
    return { ok: true, events: [{ type: 'quest', payload: { id: 'q_order', stage: st.stage } }] };
  };
  const room = makeRoom({
    a: { init: { quests: { q_order: { status: 'active', stage: 0 } } }, lead: 'a' },
    b: { init: { quests: { q_order: { status: 'active', stage: 0 } } }, lead: 'a' }
  }, applyFor);
  const b = room.seat('b');

  b.host.dispatch({ name: 'questAdvance', payload: { id: 'q_order' } });
  const q = b.store.api.getState().quests.q_order;
  assert.equal(q.stage, 1);
  assert.equal(q.status, 'active');      /* неполная разница срезала бы status */
});

test('пакет leader назначает ведущего, смена ведущего передаёт исполнение', () => {
  const room = makeRoom({
    a: { init: { flags: {} } },
    b: { init: { flags: {} } }
  }, setFact);
  const a = room.seat('a'), b = room.seat('b');

  /* пока ведущий не назван — окно исполняет у себя: ждать ответа не от кого */
  assert.equal(a.host.leaderId, null);
  assert.equal(b.host.dispatch({ name: 'setFact', payload: { id: 'before' } }).ok, true);
  assert.equal(b.applied, 1);

  /* сервер назвал ведущего — исполняет только он */
  for (const seat of room.seats.values()) seat.host.receive({ type: 'leader', id: 'a', room: 'r' });
  assert.equal(a.host.isLeader(), true);
  assert.equal(b.host.isLeader(), false);
  b.host.dispatch({ name: 'setFact', payload: { id: 'during' } });
  assert.equal(a.applied, 1);
  assert.equal(b.store.api.getState().flags.during, true);
  assert.equal(b.applied, 1);                    /* b больше не исполняет */

  /* a ушёл: сервер передаёт ведение b, и b снова исполняет сам */
  b.host.receive({ type: 'leader', id: 'b', room: 'r' });
  assert.equal(b.host.leaderId, 'b');
  assert.equal(b.host.isLeader(), true);
  const res = b.host.dispatch({ name: 'setFact', payload: { id: 'after' } });
  assert.equal(res.ok, true);
  assert.equal(b.applied, 2);
});

test('ожидание ответа прежнего ведущего снимается при смене ведущего', async () => {
  const room = makeRoom({ b: { init: { flags: {} } } }, setFact);
  const b = room.seat('b');
  b.host.setLeader('a');                         /* ведущий назван, но его нет */
  const wait = b.host.dispatch({ name: 'setFact', payload: { id: 'pending' } });
  assert.equal(b.host.receive({ type: 'intentResult', id: room.sent[0].id, from: 'c', ok: true }), false);
  b.host.setLeader('b');                         /* ответа от «a» уже не будет */
  const res = await wait;
  assert.equal(res.ok, false);
  assert.equal(res.error, 'leader_changed');
});

test('диалог: ведущий рассылает узел всем, from — кто начал разговор', () => {
  const applyFor = (intent, seat) => {
    if (intent.name === 'talkChoose') {
      const state = seat.store.api.getState();
      state.dialogue.id = 'cross.next';
      state.dialogue.history.push(state.dialogue.id);
      state.flags = { spoken: true };
      state.log = [{ text: 'cross.next' }];
      seat.host.shareDialogue({ id: state.dialogue.id, depth: 2, choices: [] });
      return { ok: true };
    }
    if (intent.name === 'talkEnd') {
      seat.store.api.getState().dialogue = null;
      seat.host.shareDialogueEnd({ id: 'cross.next' });
      return { ok: true };
    }
    if (intent.name !== 'talk') return { ok: false, error: 'unknown_intent', events: [] };
    /* правила разговора на стенде: состояние правится на месте (как в
       Dialogue._start) и узел транслируется окнам */
    seat.store.api.getState().dialogue = {
      id: intent.payload.nodeId, history: [intent.payload.nodeId], actor: intent.from
    };
    seat.host.shareDialogue({ id: intent.payload.nodeId, depth: 1, choices: [] });
    return { ok: true, events: [] };
  };
  const room = makeRoom({
    a: { init: {}, lead: 'a' },
    b: { init: {}, lead: 'a' },
    c: { init: {}, lead: 'a' }
  }, applyFor);
  const a = room.seat('a'), b = room.seat('b'), c = room.seat('c');

  b.host.dispatch({ name: 'talk', payload: { nodeId: 'cross.hub' } });
  assert.equal(a.applied, 1);
  assert.equal(b.applied, 0);

  /* узел доехал всем, кроме ведущего (он показал его сам) */
  for (const seat of [b, c]) {
    assert.equal(seat.dialogues.length, 1);
    assert.equal(seat.dialogues[0].node, 'cross.hub');
    assert.equal(seat.dialogues[0].from, 'b');   /* начал разговор b */
  }
  assert.equal(a.dialogues.length, 0);

  /* состояние (State.dialogue) уходит раньше вида узла: экран не откроет
     узел, которого ещё нет в состоянии */
  const stateAt = room.sent.findIndex(m => m.type === 'state' && m.diff && m.diff.dialogue);
  const viewAt = room.sent.findIndex(m => m.type === 'dialogue');
  assert.ok(stateAt >= 0 && viewAt > stateAt);

  /* смотрящее окно не рассылает узел обратно */
  assert.equal(b.host.shareDialogue({ id: 'cross.hub' }), false);
  assert.equal(room.seat('b').host.isLeader(), false);
  b.host.dispatch({ name: 'talkChoose', payload: { choice: 0 } });
  for (const seat of [b, c]) {
    assert.deepEqual(seat.store.api.getState(), a.store.api.getState());
    assert.equal(seat.dialogues[1].node, 'cross.next');
    assert.equal(seat.dialogues[1].from, 'b');
  }
  b.host.dispatch('talkEnd');
  for (const seat of [b, c]) {
    assert.equal(seat.ends.length, 1);
    assert.equal(seat.store.api.getState().dialogue, null);
  }
  assert.equal(a.applied, 3);
  assert.equal(b.applied, 0);
});

test('новичок получает сюжет на hello: наряды, факты, акт, журнал — без героя', () => {
  const room = makeRoom({
    a: {
      init: {
        quests: { q_order: { status: 'active', stage: 1 } },
        flags: { f_order_taken: true },
        act: 2, log: [{ t: '18:00', tag: 'SYS', text: 'x' }],
        player: { hp: 70, name: 'ECHO-7' }, inv: { medkit: 2 }
      },
      lead: 'a'
    },
    b: { init: {}, lead: 'a' }
  }, useMedkit);
  const a = room.seat('a'), b = room.seat('b');

  /* hello разбирает канал, но ведущий на него отвечает снимком сюжета */
  assert.equal(a.host.receive({ type: 'hello', id: 'b', room: 'r' }), false);
  const packet = room.sent.find(m => m.type === 'state' && m.from === 'a' && m.diff);
  assert.ok(packet);
  assert.equal(packet.to, 'b');
  assert.equal(packet.diff.quests.q_order.stage, 1);
  assert.equal(packet.diff.flags.f_order_taken, true);
  assert.equal(packet.diff.act, 2);
  assert.ok(Array.isArray(packet.diff.log));
  assert.equal('player' in packet.diff, false);  /* герой у каждого окна свой */
  assert.equal('inv' in packet.diff, false);

  /* не ведущий на hello не отвечает: снимок — дело ведущего */
  const before = room.sent.length;
  assert.equal(b.host.receive({ type: 'hello', id: 'a', room: 'r' }), false);
  assert.equal(room.sent.length, before);
});

test('боевой диалог через ведущего: узел уходит пакетом dialogue, конец — dialogue:end', () => {
  const sent = [];
  setHostMode('local');
  /* ведущий с боевыми правилами: core.js исполняет намерения через него */
  const leader = createNetHost(msg => { sent.push(msg); return true; }, null, { id: 'me', leaderId: 'me' });
  setHostMode('net', leader);

  const res = leader.dispatch({ name: 'talk', payload: { nodeId: 'act1.intro' } });
  assert.equal(res.ok, true);
  assert.equal(getState().dialogue.id, 'act1.intro');
  const stateAt = sent.findIndex(m => m.type === 'state' && m.diff && m.diff.dialogue);
  const viewAt = sent.findIndex(m => m.type === 'dialogue');
  assert.ok(stateAt >= 0 && viewAt > stateAt);      /* состояние раньше вида */
  const view = sent[viewAt];
  assert.equal(view.node, 'act1.intro');
  assert.equal(view.from, 'me');                    /* начал ведущий */
  assert.ok(Array.isArray(view.view.choices));

  /* выбор — намерение: ветка исполняется здесь же и транслируется дальше */
  const before = sent.length;
  leader.dispatch({ name: 'talkEnd' });
  assert.equal(getState().dialogue, null);
  assert.ok(sent.slice(before).some(m => m.type === 'dialogue:end'));
  assert.ok(sent.slice(before).some(m => m.type === 'state' && m.diff.dialogue === null));

  setHostMode('local');
});

test('повторное применение diff не даёт зацикливания, факты окна не теряются', () => {
  const C = makeStore({ inv: { medkit: 1 }, flags: { 'loc:main': true }, quests: {} });
  const seenDiff = [];
  let out = 0;
  const net = createNetHost(() => { out++; return true; }, null, {
    id: 'c', leaderId: 'peer', state: C.api, bus: C.bus, onDiff: keys => seenDiff.push(keys)
  });
  const remote = attachRemoteHost(null, null, {
    id: 'd', state: C.api, send: () => { out++; return true; }
  });

  const packet = { type: 'state', from: 'peer', diff: { inv: { medkit: 5 }, flags: { f_x: true } } };
  assert.equal(net.receive({ ...packet, from: 'not-leader' }), true);
  assert.equal(net.receive({ ...packet, to: 'other' }), true);
  assert.equal(C.api.getState().flags.f_x, undefined);
  assert.deepEqual(seenDiff, []);
  assert.equal(net.receive(packet), true);
  assert.equal(net.receive(packet), true);         /* тот же пакет второй раз */
  assert.equal(C.api.getState().inv.medkit, 1);
  /* flags копятся поверх: собственная находка окна не пропала */
  assert.equal(C.api.getState().flags.f_x, true);
  assert.equal(C.api.getState().flags['loc:main'], true);
  assert.deepEqual(seenDiff.at(-1), ['flags']);
  assert.equal(out, 0);                            /* ни одного сообщения в канал */

  assert.equal(remote.receive(packet), false);     /* diff — не намерение */
  assert.equal(out, 0);
  /* ответ на чужое намерение: здесь такого не ждут — дальше сообщение не идёт */
  assert.equal(net.receive({ type: 'intentResult', id: 'x', ok: true }), false);
  assert.equal(out, 0);

  net.dispose(); remote.dispose();
  setHostMode('local');
});

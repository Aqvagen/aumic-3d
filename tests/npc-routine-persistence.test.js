import test from 'node:test';
import assert from 'node:assert/strict';
import { createNpcRoutines, interactionAnchor } from '../src/world/npc-routines.js';

const node = (x, z, tag) => ({ position: { x, z }, rotation: { y: 0 }, userData: { tag }, visible: true });
const tick = (r, nav, secs, ctx = {}) => {
  for (let i = 0; i < Math.round(secs * 20); i++) r.update(.05, nav, ctx);
};

test('moving snapshot/restore is JSON-safe and recomputes route', () => {
  const a = node(0, 0, 'a');
  const record = { id: 'a', routine: { speed: 1, delay: 0, points: [{ x: 4, z: 0, wait: 1 }, { x: 0, z: 0, wait: 1 }] } };
  const r = createNpcRoutines([record], { a });
  let calls = 0;
  const nav = { strictRoute: (_, to) => (calls++, [{ x: to.x, z: to.z }]), resolve: (_, p) => p };
  tick(r, nav, 1);
  assert.ok(a.position.x > 0 && a.position.x < 4);
  const raw = JSON.parse(JSON.stringify(r.snapshot()));
  const saved = raw.a;
  assert.equal(saved.signature, r.snapshot().a.signature);
  assert.deepEqual(Object.keys(saved).sort(), ['activity', 'carried', 'facing', 'index', 'rotation', 'signature', 'wait', 'x', 'z']);
  assert.equal(saved.wait, 0);
  assert.equal(saved.index, 0);
  for (const value of Object.values(saved)) assert.ok(value === null || typeof value !== 'object');

  const b = node(0, 0, 'a');
  const r2 = createNpcRoutines([record], { a: b });
  const seen = [];
  assert.equal(r2.restore(raw, (id, pose) => (seen.push([id, pose]), true)), 1);
  assert.deepEqual(seen, [['a', { x: saved.x, z: saved.z, rotation: saved.rotation }]]);
  assert.equal(b.position.x, saved.x);
  assert.equal(b.position.z, saved.z);
  assert.equal(b.rotation.y, saved.rotation);
  assert.equal(b.userData.npcMoving, false);
  const before = calls;
  tick(r2, nav, .05);
  assert.equal(calls, before + 1, 'route is requested again after restore');
  assert.ok(b.position.x > saved.x);
});

test('waiting snapshot keeps pause progress and restores anchor/activity from authored stop', () => {
  const a = node(0, 0, 'a');
  const desk = node(2, 1, 'desk');
  desk.userData.interactionAnchor = interactionAnchor({ kind: 'grailtool_bench' });
  const record = { id: 'a', routine: { delay: 0, points: [{ x: 2, z: 0, wait: 10, activity: 'work', facing: 0 }] } };
  const nav = { strictRoute: (_, to) => [{ x: to.x, z: to.z }], resolve: (_, p) => p };
  const r = createNpcRoutines([record], { a, desk });
  tick(r, nav, 3);
  assert.ok(a.userData.npcAnchor);
  assert.equal(a.userData.npcCarried, 'tool');
  tick(r, nav, 2, { paused: true });
  const left = r.snapshot().a.wait;
  assert.ok(left > 5 && left < 10, `pause keeps remaining wait: ${left}`);
  const raw = JSON.parse(JSON.stringify(r.snapshot()));
  raw.a.activity = 'sit';
  raw.a.carried = 'clip:evil';
  raw.a.facing = 3;

  const b = node(0, 0, 'a');
  const r2 = createNpcRoutines([record], { a: b, desk });
  assert.equal(r2.restore(raw, () => true), 1);
  assert.equal(b.position.x, raw.a.x);
  assert.equal(b.position.z, raw.a.z);
  assert.equal(r2.snapshot().a.wait, left);
  assert.equal(b.userData.npcActivity, 'work');
  assert.equal(b.userData.npcAnchor.kind, 'workbench');
  assert.equal(b.userData.npcCarried, 'tool');
  assert.equal(r2.snapshot().a.carried, 'tool');
  tick(r2, nav, .5);
  const resumed = r2.snapshot().a.wait;
  assert.ok(resumed < left && resumed > left - .6, `wait resumes from restored value: ${resumed}`);
  assert.equal(b.userData.npcActivity, 'work');
  tick(r2, nav, .5, { paused: true });
  assert.equal(r2.snapshot().a.wait, resumed);
});

test('incompatible signature, invalid pose and bad state keep authored spawn', () => {
  const record = { id: 'a', routine: { delay: 0, points: [{ x: 3, z: 0, wait: 2 }] } };
  const nav = { strictRoute: (_, to) => [{ x: to.x, z: to.z }] };
  const a = node(0, 0, 'a');
  const r = createNpcRoutines([record], { a });
  tick(r, nav, .5);
  const raw = JSON.parse(JSON.stringify(r.snapshot()));

  const changed = { ...record, routine: { ...record.routine, requiresFlag: 'power' } };
  const b = node(0, 0, 'a');
  const r2 = createNpcRoutines([changed], { a: b });
  assert.notEqual(r2.snapshot().a.signature, raw.a.signature);
  assert.equal(r2.restore(raw, () => true), 0);
  assert.deepEqual(b.position, { x: 0, z: 0 });

  for (const patch of [
    { x: NaN }, { z: Infinity }, { rotation: -Infinity }, { index: .5 }, { index: -1 }, { index: 1 },
    { wait: -1 }, { wait: Infinity }, { wait: 121 }
  ]) {
    const c = node(0, 0, 'a');
    const rc = createNpcRoutines([record], { a: c });
    assert.equal(rc.restore({ a: { ...raw.a, ...patch } }, () => true), 0);
    assert.deepEqual(c.position, { x: 0, z: 0 });
  }

  const d = node(0, 0, 'a');
  const rd = createNpcRoutines([record], { a: d });
  let validated = 0;
  assert.equal(rd.restore(raw, (id, pose) => {
    validated++;
    assert.equal(id, 'a');
    assert.deepEqual(pose, { x: raw.a.x, z: raw.a.z, rotation: raw.a.rotation });
    return false;
  }), 0);
  assert.equal(validated, 1);
  assert.deepEqual(d.position, { x: 0, z: 0 });
  assert.equal(rd.restore(raw, () => 'yes'), 0);
});

test('absent and hidden actors are skipped while independent actors restore', () => {
  const records = [
    { id: 'a', routine: { delay: 0, points: [{ x: 2, z: 0, wait: 1 }] } },
    { id: 'b', routine: { delay: 0, points: [{ x: 0, z: 2, wait: 1 }] } },
    { id: 'missing', routine: { delay: 0, points: [{ x: 1, z: 1, wait: 1 }] } }
  ];
  const nav = { strictRoute: (_, to) => [{ x: to.x, z: to.z }] };
  const a = node(0, 0, 'a'), b = node(0, 0, 'b');
  const r = createNpcRoutines(records, { a, b });
  tick(r, nav, .5);
  const raw = JSON.parse(JSON.stringify(r.snapshot()));
  raw.missing = { ...raw.a, x: 9, z: 9 };

  const a2 = node(0, 0, 'a'), b2 = node(0, 0, 'b');
  b2.visible = false;
  const r2 = createNpcRoutines(records, { a: a2, b: b2 });
  const count = r2.restore(raw, () => true);
  assert.equal(count, 1);
  assert.equal(a2.position.x, raw.a.x);
  assert.equal(a2.position.z, raw.a.z);
  assert.deepEqual(b2.position, { x: 0, z: 0 });
  assert.equal(r2.snapshot().b.signature, raw.b.signature);
});

test('existing count/caption/update API remains available', () => {
  const a = node(0, 0, 'a');
  const r = createNpcRoutines([{ id: 'a', routine: { delay: 0, points: [{ x: 1, z: 0, wait: 1 }] }, }], { a }, [{ id: 'talk', participants: ['a', 'b'], lines: [{ speaker: 'a', text: 'hi' }] }]);
  assert.equal(typeof r.count, 'number');
  assert.equal(r.caption(), null);
  assert.equal(typeof r.update, 'function');
  assert.equal(r.snapshot().a.activity, 'idle');
});

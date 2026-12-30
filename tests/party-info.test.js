import test from 'node:test';
import assert from 'node:assert/strict';
import { mergePartyInfo, reconcilePartyInfo, projectPartyCodexFlags } from '../src/core/party-info.js';
const reg = Object.fromEntries('a b c d n m x y z r r1 r2 s t'.split(' ').map((id) => [id, true]));
const rec = (found = [], read = [], flags = {}) => ({
  knowledge: { found: Object.fromEntries(found.map((id) => [id, true])), order: [...found], read: Object.fromEntries(read.map((id) => [id, true])) },
  flags: { ...Object.fromEntries(found.map((id) => [`found:${id}`, true])), ...Object.fromEntries(read.map((id) => [`read:${id}`, true])), ...flags },
});
const party = (activeMember, groups) => ({
  participants: Object.fromEntries(groups.flatMap((g) => g.members).map((id) => [id, {}])), groups, activeMember,
});
test('legacy migration seeds clones and ledgers', () => {
  const live = rec(['a', 'b'], ['b'], { 'loc:a': true, registered: true });
  const next = party('a', [{ id: 'g1', members: ['a', 'b'] }]);
  const out = reconcilePartyInfo(null, null, next, live, reg);
  assert.deepEqual(out.byMember.a.knowledge, live.knowledge); assert.deepEqual(out.byMember.b.knowledge, live.knowledge);
  assert.notEqual(out.byMember.a, out.byMember.b); assert.notEqual(out.byMember.a.knowledge.found, out.byMember.b.knowledge.found);
  assert.deepEqual(out.notifiedFound, { a: true, b: true }); assert.deepEqual(out.notifiedRead, { b: true });
  assert.equal(out.byMember.a.flags.registered, undefined);
});
test('split preserves knowledge at split and isolates later updates', () => {
  const prev = party('a', [{ id: 'g1', members: ['a', 'b', 'c'] }]);
  const seed = reconcilePartyInfo(null, null, prev, rec(['x']), reg);
  const split = party('a', [{ id: 'g1', members: ['a', 'b'] }, { id: 'g2', members: ['c'] }]);
  const atSplit = reconcilePartyInfo(seed, prev, split, rec(['x']), reg);
  for (const id of ['a', 'b', 'c']) assert.deepEqual(atSplit.byMember[id].knowledge.found, { x: true });
  const after = reconcilePartyInfo(atSplit, split, split, rec(['x', 'z']), reg);
  assert.deepEqual(after.byMember.a.knowledge.found, { x: true, z: true }); assert.deepEqual(after.byMember.b.knowledge.found, { x: true, z: true });
  assert.deepEqual(after.byMember.c.knowledge.found, { x: true });
});
test('switch applies live to old active group only', () => {
  const prev = party('a', [{ id: 'g1', members: ['a', 'b'] }, { id: 'g2', members: ['c', 'd'] }]);
  const seed = reconcilePartyInfo(null, null, prev, rec(['x']), reg);
  const first = reconcilePartyInfo(seed, prev, prev, rec(['x', 'y']), reg);
  const out = reconcilePartyInfo(first, prev, party('c', prev.groups), rec(['x', 'y', 'z']), reg);
  assert.deepEqual(out.byMember.a.knowledge.found, { x: true, y: true, z: true }); assert.deepEqual(out.byMember.b.knowledge.found, { x: true, y: true, z: true });
  assert.deepEqual(out.byMember.c.knowledge.found, { x: true }); assert.deepEqual(out.byMember.d.knowledge.found, { x: true });
});
test('merge unions both orders, reads, and filters flags', () => {
  const a = rec(['x', 'y', 'r1'], ['r1'], { 'loc:x': true, registered: true, 'found:x': false });
  const b = rec(['y', 'z', 'r2', 'r1'], ['r2', 'r1'], { 'read:z': true, quest: true });
  const ab = mergePartyInfo([a, b], reg), ba = mergePartyInfo([b, a], reg);
  assert.deepEqual(ab.knowledge.found, { x: true, y: true, r1: true, z: true, r2: true }); assert.deepEqual(ab.knowledge.order, ['x', 'y', 'r1', 'z', 'r2']); assert.deepEqual(ab.knowledge.read, { r1: true, r2: true });
  assert.deepEqual(ba.knowledge.order, ['y', 'z', 'r2', 'r1', 'x']); assert.deepEqual(ba.knowledge.read, { r2: true, r1: true });
  assert.equal(ab.flags['found:y'], true); assert.equal(ab.flags['found:x'], undefined); assert.equal(ab.flags.registered, undefined); assert.equal(ab.flags.quest, undefined);
  assert.deepEqual(ba.flags, ab.flags);
});
test('join unions member records across groups', () => {
  const before = party('a', [{ id: 'g1', members: ['a'] }, { id: 'g2', members: ['b'] }]);
  const raw = reconcilePartyInfo(null, null, before, rec(['x'], [], { 'loc:x': true }), reg);
  raw.byMember.b = rec(['x', 'y'], ['x'], { 'read:x': true });
  const out = reconcilePartyInfo(raw, before, party('a', [{ id: 'g1', members: ['a', 'b'] }]), rec(['x'], [], { 'loc:x': true }), reg);
  assert.deepEqual(out.byMember.a.knowledge.found, { x: true, y: true }); assert.deepEqual(out.byMember.b.knowledge.found, { x: true, y: true });
  assert.deepEqual(out.byMember.a.knowledge.read, { x: true }); assert.equal(out.byMember.a.flags['read:x'], true);
});
test('project flags keeps global facts and replaces scoped flags', () => {
  const global = { registered: true, 'quest:q1': true, 'found:old': true, 'read:old': true, 'loc:old': true };
  const out = projectPartyCodexFlags(global, rec(['new'], ['new'], { 'loc:new': true, 'quest:q2': true }));
  assert.deepEqual(out, { registered: true, 'quest:q1': true, 'found:new': true, 'read:new': true, 'loc:new': true });
  const legacy = projectPartyCodexFlags(global, null);
  assert.deepEqual(legacy, global); assert.notEqual(legacy, global);
});
test('roster add inherits actual group only and removal discards id', () => {
  const prev = party('a', [{ id: 'g1', members: ['a', 'b'] }, { id: 'g2', members: ['c'] }]);
  const raw = reconcilePartyInfo(null, null, prev, rec(['x']), reg);
  raw.byMember.c = rec(['y']); raw.notifiedFound = { a: true, removed: true };
  const add = party('a', [{ id: 'g1', members: ['a', 'b', 'n'] }, { id: 'g2', members: ['c'] }]);
  const out = reconcilePartyInfo(raw, prev, add, rec(['x', 'z']), reg);
  assert.deepEqual(out.byMember.n.knowledge.found, { x: true, z: true }); assert.deepEqual(out.byMember.c.knowledge.found, { y: true });
  const addRemote = party('a', [{ id: 'g1', members: ['a', 'b', 'n'] }, { id: 'g2', members: ['c', 'm'] }]);
  const out2 = reconcilePartyInfo(out, add, addRemote, rec(['x', 'z']), reg);
  assert.deepEqual(out2.byMember.m.knowledge.found, { y: true }); assert.deepEqual(out2.byMember.m.flags, out2.byMember.c.flags);
  const removed = party('a', [{ id: 'g1', members: ['a', 'n'] }, { id: 'g2', members: ['c', 'm'] }]);
  const out3 = reconcilePartyInfo(out2, addRemote, removed, rec(['x', 'z']), reg);
  assert.equal(out3.byMember.b, undefined); assert.deepEqual(out3.notifiedFound, { a: true, removed: true });
});
test('save roundtrip keeps records and monotonic ledgers', () => {
  const prev = party('a', [{ id: 'g1', members: ['a', 'b'] }]);
  const raw = reconcilePartyInfo(null, null, prev, rec(['x', 'r'], ['r'], { 'loc:x': true }), reg);
  raw.notifiedFound = { ...raw.notifiedFound, old: true }; raw.notifiedRead = { ...raw.notifiedRead, oldr: true };
  const saved = JSON.parse(JSON.stringify(raw));
  const out = reconcilePartyInfo(saved, prev, prev, rec(['x', 'y', 'r', 's'], ['r', 's'], { 'loc:y': true }), reg);
  assert.deepEqual(out.byMember.a.knowledge.found, { x: true, r: true, y: true, s: true }); assert.deepEqual(out.byMember.a.knowledge.order, ['x', 'r', 'y', 's']);
  assert.deepEqual(out.byMember.b.knowledge, out.byMember.a.knowledge); assert.deepEqual(out.notifiedFound, { x: true, r: true, old: true });
  assert.deepEqual(out.notifiedRead, { r: true, oldr: true });
  const again = reconcilePartyInfo(JSON.parse(JSON.stringify(out)), prev, prev, rec(['x', 'y', 'r', 's', 'z', 't'], ['r', 's', 't']), reg);
  assert.deepEqual(again.notifiedFound, { x: true, r: true, old: true }); assert.deepEqual(again.notifiedRead, { r: true, oldr: true });
});

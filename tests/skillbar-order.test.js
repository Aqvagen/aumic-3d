import test from 'node:test';
import assert from 'node:assert/strict';
import { slotIdentity, normalizeSkillbarOrder, orderSkillbarSlots, moveSkillbarSlot } from '../src/core/skillbar-order.js';
const R = Object.freeze({ kind: 'attack', id: 'attack', hand: 'handR' }), R2 = Object.freeze({ kind: 'attack', id: 'attack', hand: 'handR' }), L = Object.freeze({ kind: 'attack', id: 'attack', hand: 'handL' });
const SW = Object.freeze({ kind: 'swap', id: 'swap_weapon' }), A = Object.freeze({ kind: 'ability', id: 'skill_a' }), B = Object.freeze({ kind: 'ability', id: 'skill_b' }), M = Object.freeze({ kind: 'ability', id: 'medkit' });
const REV = Object.freeze({ kind: 'revive', id: 'revive' }), VENT = Object.freeze({ kind: 'vent', id: 'vent' });
test('identities', () => {
  assert.deepEqual([R, L, SW, A].map(slotIdentity), ['attack:handR', 'attack:handL', 'swap:swap_weapon', 'ability:skill_a']);
  assert.deepEqual([REV, VENT, { kind: 'swap', id: 'wrong' }, { kind: 'attack', hand: 'both' }, null, {}, 7].map(slotIdentity), Array(7).fill(null));
});
test('normalize', () => {
  const raw = ['attack:handR', 'ability:skill_a', 'junk', 'attack:handR', null, 5, 'swap:swap_weapon', 'revive'];
  const snapshot = JSON.stringify(raw);
  const keys = normalizeSkillbarOrder(raw);
  assert.deepEqual(keys, ['attack:handR', 'ability:skill_a', 'swap:swap_weapon']);
  assert.notEqual(keys, raw);
  assert.equal(JSON.stringify(raw), snapshot);
  assert.deepEqual(normalizeSkillbarOrder(null), []);
  const many = Array.from({ length: 105 }, (_, i) => `ability:skill_${i}`);
  const capped = normalizeSkillbarOrder(many);
  assert.equal(capped.length, 100);
  assert.equal(capped[99], 'ability:skill_99');
});
test('order', () => {
  const raw = ['ability:skill_b', 'ability:ghost', 'attack:handR', 'ability:skill_b'];
  const malformed = {};
  const slots = [SW, R, REV, A, B, R2, null, malformed, L, VENT];
  const ordered = orderSkillbarSlots(slots, raw);
  assert.deepEqual(ordered, [B, R, SW, A, R2, L, REV, null, malformed, VENT]);
  for (const [i, expected] of [B, R, SW, A, R2, L, REV, null, malformed, VENT].entries()) assert.equal(ordered[i], expected);
  assert.equal(ordered.length, slots.length);
});
test('temporary missing consumable', () => {
  const saved = ['attack:handR', 'ability:medkit', 'ability:skill_b', 'attack:handL'];
  assert.deepEqual(orderSkillbarSlots([L, R, B], saved), [R, B, L]);
  assert.deepEqual(orderSkillbarSlots([L, M, R, B], saved), [R, M, B, L]);
});
test('move stable keys', () => {
  const raw = ['attack:handR', 'ability:medkit', 'ability:skill_b', 'attack:handL'];
  const snapshot = raw.slice();
  assert.deepEqual(moveSkillbarSlot(raw, [R, B, L], 'ability:skill_b', 'attack:handR'), ['ability:skill_b', 'ability:medkit', 'attack:handR', 'attack:handL']);
  assert.deepEqual(moveSkillbarSlot(raw, [R, B, L], 'attack:handR', 'attack:handL'), ['ability:skill_b', 'ability:medkit', 'attack:handL', 'attack:handR']);
  assert.deepEqual(raw, snapshot);
});
test('new availability', () => {
  const raw = ['attack:handR', 'ability:medkit'];
  assert.deepEqual(moveSkillbarSlot(raw, [R, A, B], 'attack:handR', 'ability:skill_b'), ['ability:skill_a', 'ability:medkit', 'ability:skill_b', 'attack:handR']);
});
test('invalid moves', () => {
  const raw = ['attack:handR', 'ability:medkit', 'attack:handR', 'junk', 'ability:skill_a'];
  const base = ['attack:handR', 'ability:medkit', 'ability:skill_a'];
  const slots = [R, A, REV, VENT];
  for (const [from, to] of [
    ['ability:medkit', 'attack:handR'],
    ['revive', 'attack:handR'],
    ['attack:handR', 'vent'],
    ['attack:handR', 'ability:skill_b'],
    ['attack:handR', 'attack:handR'],
  ]) {
    const result = moveSkillbarSlot(raw, slots, from, to);
    assert.deepEqual(result, base);
    assert.notEqual(result, raw);
  }
});
test('independent orders and JSON', () => {
  const raw = ['attack:handR', 'ability:skill_a'];
  const first = normalizeSkillbarOrder(raw);
  const second = moveSkillbarSlot(raw, [R, A], 'attack:handR', 'ability:skill_a');
  first.push('ability:skill_b');
  assert.deepEqual(raw, ['attack:handR', 'ability:skill_a']);
  assert.deepEqual(second, ['ability:skill_a', 'attack:handR']);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), ['attack:handR', 'ability:skill_a', 'ability:skill_b']);
  assert.deepEqual(JSON.parse(JSON.stringify(second)), ['ability:skill_a', 'attack:handR']);
});

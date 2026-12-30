/* tests/combat-perception.test.js · чистые правила восприятия
   (src/combat/perception.js): конус, шкала тревоги, пересечение отрезка. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PERCEPTION, perceptionOf, angleDelta, inSight, alertStep, segmentHitsRect
} from '../src/combat/perception.js';

test('perceptionOf: общие настройки, затем переопределение, мусор игнорируется', () => {
  const p = perceptionOf({ sightRange: 12, alertSeconds: 2 }, { sightRange: 6, sightArcDegrees: 360, junk: 5 });
  assert.equal(p.sightRange, 6);
  assert.equal(p.sightArcDegrees, 360);
  assert.equal(p.alertSeconds, 2);
  assert.equal(p.junk, undefined);
  assert.equal(perceptionOf(null, null).sightRange, DEFAULT_PERCEPTION.sightRange);
});

test('angleDelta: кратчайшая разница через границу ±π', () => {
  assert.ok(Math.abs(Math.abs(angleDelta(Math.PI - 0.1, -Math.PI + 0.1)) - 0.2) < 1e-9);
  assert.equal(angleDelta(0, 0), 0);
});

test('inSight: конус, круг и дальность', () => {
  const front = { distance: 5, bearing: 0, sightRange: 10, sightArcDegrees: 110 };
  assert.equal(inSight(front), true);
  assert.equal(inSight({ ...front, bearing: Math.PI / 2 }), false, 'вбок за пределами 110°');
  assert.equal(inSight({ ...front, bearing: Math.PI }), false, 'сзади');
  assert.equal(inSight({ ...front, distance: 11 }), false, 'дальше радиуса');
  assert.equal(inSight({ ...front, bearing: Math.PI, sightArcDegrees: 360 }), true, 'круговой обзор');
});

test('alertStep: заполняется за alertSeconds, гаснет и не выходит за 0…1', () => {
  const opts = { alertSeconds: 1, alertDecayPerSec: 0.5 };
  assert.equal(alertStep(0, 0.5, true, opts), 0.5);
  assert.equal(alertStep(0.5, 0.5, true, opts), 1);
  assert.equal(alertStep(1, 2, true, opts), 1);
  assert.equal(alertStep(1, 1, false, opts), 0.5);
  assert.equal(alertStep(0.2, 1, false, opts), 0);
  assert.equal(alertStep(0.4, 0, true, opts), 0.4);
});

test('segmentHitsRect: пересечение, мимо и касание угла', () => {
  const rect = { x0: -1, x1: 1, z0: -1, z1: 1 };
  assert.equal(segmentHitsRect(-2, 0, 2, 0, rect), true);
  assert.equal(segmentHitsRect(-2, 5, 2, 5, rect), false);
  assert.equal(segmentHitsRect(0, 0, 2, 0, rect), true, 'начало внутри');
  assert.equal(segmentHitsRect(-2, -1, 2, -1, rect), true, 'касание грани');
  assert.equal(segmentHitsRect(-2, -3, -2, 3, rect), false);
});

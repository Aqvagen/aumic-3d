/* ══════════════════════════════════════════════════════════════════════════
   src/combat/perception.js · восприятие до боя
   Чистые правила: расстояние, конус направления, шкала тревоги и пересечение
   отрезка с прямоугольником. Ни DOM, ни сцены, ни данных игры здесь нет —
   числа приходят из config.json/combat.json, геометрия комнаты из engine.js.
   Так их можно проверить в Node без браузера.
   ══════════════════════════════════════════════════════════════════════════ */

export const DEFAULT_PERCEPTION = Object.freeze({
  sightRange: 10,
  sightArcDegrees: 110,
  hearingRange: 4,
  alertSeconds: 0.8,
  alertDecayPerSec: 0.8,
  sneakRangeMul: 0.45,
  sneakSpeedMul: 0.55,
  fleeRadius: 14
});

/* Слияние: сначала общие настройки, затем переопределение (тип врага,
   комната). Берутся только конечные неотрицательные числа из известных
   полей — мусор в данных не ломает восприятие. */
export function perceptionOf(base, override) {
  const out = { ...DEFAULT_PERCEPTION };
  for (const src of [base, override]) {
    if (!src || typeof src !== 'object') continue;
    for (const key of Object.keys(DEFAULT_PERCEPTION)) {
      if (Number.isFinite(src[key]) && src[key] >= 0) out[key] = src[key];
    }
  }
  return out;
}

/* Кратчайшая разница углов: результат в (−π, π]. */
export function angleDelta(a, b) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

/* Виден ли по расстоянию и конусу. bearing уже относительный (радианы от
   направления взгляда), 0 — прямо перед наблюдателем. 360° и больше —
   круговой обзор. Линию видимости проверяет вызывающий: у неё своя геометрия. */
export function inSight({ distance, bearing, sightRange, sightArcDegrees }) {
  const range = Number.isFinite(sightRange) ? sightRange : DEFAULT_PERCEPTION.sightRange;
  if (!(distance >= 0) || distance > range) return false;
  const arc = Number.isFinite(sightArcDegrees) ? sightArcDegrees : DEFAULT_PERCEPTION.sightArcDegrees;
  if (!(arc > 0) || arc >= 360) return true;
  const half = (arc * Math.PI / 180) / 2;
  return Math.abs(angleDelta(bearing, 0)) <= half + 1e-9;
}

/* Шаг шкалы тревоги: увидел → растёт за alertSeconds, потерял → гаснет.
   Возврат всегда 0…1. */
export function alertStep(value, dt, seen, opts) {
  const p = perceptionOf(opts);
  const cur = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (!step) return cur;
  if (seen) return Math.min(1, cur + step / Math.max(1e-6, p.alertSeconds));
  return Math.max(0, cur - step * p.alertDecayPerSec);
}

/* Пересекает ли отрезок прямоугольник {x0,x1,z0,z1}: слэбы по двум осям.
   Тем же правилом в engine.js считается линия видимости до врага. */
export function segmentHitsRect(x0, z0, x1, z1, rect) {
  if (!rect) return false;
  const minX = Number.isFinite(rect.x0) ? rect.x0 : (Number.isFinite(rect.x) ? rect.x - (rect.w || 0) / 2 : null);
  const maxX = Number.isFinite(rect.x1) ? rect.x1 : (Number.isFinite(minX) ? minX + (rect.w || 0) : null);
  const minZ = Number.isFinite(rect.z0) ? rect.z0 : (Number.isFinite(rect.z) ? rect.z - (rect.d || 0) / 2 : null);
  const maxZ = Number.isFinite(rect.z1) ? rect.z1 : (Number.isFinite(minZ) ? minZ + (rect.d || 0) : null);
  if (minX === null || minZ === null) return false;
  const dx = x1 - x0, dz = z1 - z0;
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-6) {
    if (x0 < minX || x0 > maxX) return false;
  } else {
    const a = (minX - x0) / dx, b = (maxX - x0) / dx;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  if (Math.abs(dz) < 1e-6) {
    if (z0 < minZ || z0 > maxZ) return false;
  } else {
    const a = (minZ - z0) / dz, b = (maxZ - z0) / dz;
    t0 = Math.max(t0, Math.min(a, b));
    t1 = Math.min(t1, Math.max(a, b));
    if (t0 > t1) return false;
  }
  return t1 > 1e-4 && t0 < 1 - 1e-4 && t1 - t0 > 1e-4;
}

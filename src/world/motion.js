/* ══════════════════════════════════════════════════════════════════════════
   src/world/motion.js · процедурное движение объекта по данным.
   applyMotion(node, motion, THREE) ставит узлу простое движение из поля
   motion объекта (assets/data/room.json) и отдаёт функцию кадра update(dt)
   либо null, если движения нет (данных мало или они битые).
     motion = { type: 'spin' | 'sway' | 'pulse', axis: 'x' | 'y' | 'z',
                speed, amplitude, offset }
       spin  — поворот вокруг оси axis: speed радиан в секунду;
       sway  — покачивание: поворот вокруг axis колеблется синусом,
               amplitude радиан, speed — частота в аргументе синуса;
       pulse — пульсация масштаба: 1 + sin(t * speed) * amplitude;
       offset — сдвиг фазы в радианах: у spin это начальный сдвиг угла, у sway
               и pulse — слагаемое в аргументе синуса.
   Движение считается относительно исходной позы узла: поворот и масштаб
   запоминаются при постановке (после placeNode в ./builder.js), поэтому объект
   стоит там, куда его поставили. Положение (position) не меняется вовсе —
   ни spin, ни sway, ни pulse его не двигают: объект остаётся в точке данных.
   Время копится по dt кадра, поэтому от частоты кадров движение не зависит:
   функция кладётся в updatables и вызывается ./index.js каждый кадр.
   Своих чисел в коде нет, кроме умолчаний ниже: это те же значения, которые
   редактор уровней не пишет в данные (tools/level-editor.html, CFG.motion.
   defaults), так что «поле не задано» и «поле равно умолчанию» — одно и то же
   движение.
   Ошибка в данных — null и никакого падения: объект остаётся статичным, а
   комната собирается. Ошибка — это не объект в motion, незнакомый type и ось
   не из x/y/z у spin/sway; нечисловые speed/amplitude/offset — умолчание
   (одно битое число не должно лишать объект движения). Ось pulse не читает:
   масштаб от неё не зависит, поэтому битая ось пульсацию не отменяет.
   THREE приходит от вызывающего, как в остальных файлах мира (узел построен
   этим же модулем), но математика здесь своя: нужны только position,
   rotation и scale узла, а угол и синус считает Math, без векторов и
   кватернионов.
   ══════════════════════════════════════════════════════════════════════════ */

/* типы движения: других нет; иной type — ошибка данных */
const TYPE_SPIN = 'spin';
const TYPE_SWAY = 'sway';
const TYPE_PULSE = 'pulse';
const MOTION_TYPES = new Set([TYPE_SPIN, TYPE_SWAY, TYPE_PULSE]);
/* оси вращения: у Object3D это поля rotation.x/y/z */
const AXIS_X = 'x';
const AXIS_Y = 'y';
const AXIS_Z = 'z';
const MOTION_AXES = new Set([AXIS_X, AXIS_Y, AXIS_Z]);
/* умолчания полей motion — CFG.motion.defaults редактора уровней: ось y
   (вертикаль), темп 1 рад/с, покачивание 0.2 рад, сдвиг фазы 0. Поля с этими
   значениями редактор в room.json не пишет. */
const DEFAULT_AXIS = AXIS_Y;
const DEFAULT_SPEED = 1;
const DEFAULT_AMPLITUDE = 0.2;
const DEFAULT_OFFSET = 0;
/* полный оборот: накопленная фаза приводится к нему, иначе за долгую сессию
   аргумент синуса вырос бы до чисел, где double теряет точность */
const TURN = Math.PI * 2;

function numOr(value, dflt) {
  if (value === null || value === undefined || value === '') return dflt;
  const n = Number(value);
  return Number.isFinite(n) ? n : dflt;
}

/* Узел, к которому можно применить движение: у Object3D есть rotation и
   scale. Иное — null: функция кадра без узла бессмысленна. */
function isNode(node) {
  return !!node && typeof node === 'object'
    && !!node.rotation && typeof node.rotation === 'object'
    && !!node.scale && typeof node.scale === 'object';
}

/* Ось движения: пустое поле — умолчание, незнакомое значение — null (ошибка
   данных, о которой скажет ./builder.js предупреждением). */
function axisOf(raw) {
  if (raw === null || raw === undefined) return DEFAULT_AXIS;
  if (typeof raw !== 'string') return null;
  const axis = raw.trim().toLowerCase();
  if (axis === '') return DEFAULT_AXIS;
  return MOTION_AXES.has(axis) ? axis : null;
}

/* Шаг времени: кадр отдаёт dt в секундах. Нуль, минус и нечисло не двигают
   время — кадр без правды о dt движение не ломает. */
function stepOf(dt) {
  const step = Number(dt);
  return Number.isFinite(step) && step > 0 ? step : 0;
}

/* Фаза в пределах одного оборота: синусу и повороту это одно и то же число,
   а точность не теряется. Работает и для отрицательной фазы. */
function turnOf(phase) {
  const half = TURN / 2;
  return ((phase + half) % TURN + TURN) % TURN - half;
}

/**
 * Ставит узлу простое движение из данных объекта.
 * @param {object} node собранный узел (Object3D): его rotation/scale и есть поза
 * @param {object} motion поле motion объекта из assets/data/room.json
 * @param {object} THREE модуль Three.js (как у других файлов мира; считаем Math)
 * @returns {function(number): void | null} update(dt) для updatables билдера
 *   либо null — движения в данных нет или оно не собирается
 */
export function applyMotion(node, motion, THREE) {
  if (!isNode(node)) return null;
  if (!motion || typeof motion !== 'object' || Array.isArray(motion)) return null;

  const type = typeof motion.type === 'string' ? motion.type.trim().toLowerCase() : '';
  if (!MOTION_TYPES.has(type)) return null;

  /* ось читают только вращение и покачивание: пульсация масштаба от неё не
     зависит, и битая ось у pulse не повод не пульсировать */
  const axis = axisOf(motion.axis);
  if (type !== TYPE_PULSE && axis === null) return null;

  const speed = numOr(motion.speed, DEFAULT_SPEED);
  const amplitude = numOr(motion.amplitude, DEFAULT_AMPLITUDE);
  const offset = numOr(motion.offset, DEFAULT_OFFSET);

  if (type === TYPE_SPIN) {
    const start = numOr(node.rotation[axis], 0);
    let phase = offset;
    return function (dt) {
      phase = turnOf(phase + speed * stepOf(dt));
      node.rotation[axis] = start + phase;
    };
  }

  if (type === TYPE_SWAY) {
    const start = numOr(node.rotation[axis], 0);
    let phase = 0;
    return function (dt) {
      phase = turnOf(phase + speed * stepOf(dt));
      node.rotation[axis] = start + Math.sin(phase + offset) * amplitude;
    };
  }

  /* pulse: масштаб относительно исходного, множитель 1 + sin(...) * amplitude */
  const baseX = numOr(node.scale.x, 1);
  const baseY = numOr(node.scale.y, 1);
  const baseZ = numOr(node.scale.z, 1);
  let phase = 0;
  return function (dt) {
    phase = turnOf(phase + speed * stepOf(dt));
    const k = 1 + Math.sin(phase + offset) * amplitude;
    node.scale.x = baseX * k;
    node.scale.y = baseY * k;
    node.scale.z = baseZ * k;
  };
}

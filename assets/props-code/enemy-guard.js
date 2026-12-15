/* enemy-guard.js — процедурная модель врага «охранник периметра» (guard).
   Прямоугольный корпус, голова-куб, две руки-цилиндры; ноги — короткие
   коробки, на груди красная полоса-маркер. Рост — GUARD.height (как у героя,
   около 1.8 м). Анимации нет: охранник стоит, ход и бой даёт игра.
   Цвета — из палитры модуля (metal/panel/accent/light/grime).
   Возврат — { group }; низ группы на y = 0. */

/* Числа модели: геометрия примитивов. */
const GUARD = {
  height: 1.8,        // рост до макушки, м
  legH: 0.8,          // высота ноги, м
  bodyW: 0.62,        // ширина корпуса, м
  bodyH: 0.66,        // высота корпуса, м
  bodyD: 0.36,        // глубина корпуса, м
  headS: 0.32,        // ребро головы-куба, м
  armR: 0.075,        // радиус руки-цилиндра, м
  armH: 0.62,         // длина руки, м
  markColor: '#ff3b30' // красный маркер врага
};

/* Палитра модуля: параметр palette или поле { palette } в аргументе; нет —
   пустой объект и запасные цвета. */
function enemyPalette(options) {
  const given = options && typeof options === 'object' && options.palette
    && typeof options.palette === 'object' ? options.palette : null;
  if (given) return given;
  if (typeof palette !== 'undefined' && palette && typeof palette === 'object') return palette;
  return {};
}

/* Цвет из палитры: только строка #rrggbb, иначе запасной. */
function paletteHex(pal, key, fallback) {
  const v = pal && typeof pal[key] === 'string' ? pal[key].trim() : '';
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

function createEnemyGuard(options = {}) {
  const P = enemyPalette(options);
  const mats = {
    shell: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#6f747c'), metalness: 0.66, roughness: 0.6
    }),
    dark: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'panel', '#4a4f57'), metalness: 0.4, roughness: 0.8
    }),
    grime: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'grime', '#2a2c31'), metalness: 0.25, roughness: 0.95
    }),
    visor: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.2, metalness: 0, roughness: 0.35, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: GUARD.markColor, emissive: GUARD.markColor, emissiveIntensity: 1.7,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-guard';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. ноги: две короткие коробки, ступня-накладка у каждой */
  const legW = 0.19;
  for (const side of [-1, 1]) {
    const x = side * (legW * 0.62);
    mesh(new THREE.BoxGeometry(legW, GUARD.legH, legW * 1.15), mats.dark,
      side < 0 ? 'Guard_Leg_L' : 'Guard_Leg_R', x, GUARD.legH / 2, 0);
    mesh(new THREE.BoxGeometry(legW * 1.1, 0.09, legW * 1.5), mats.grime,
      side < 0 ? 'Guard_Foot_L' : 'Guard_Foot_R', x, 0.045, 0.03);
  }

  /* 2. корпус: коробка с нагрудной накладкой */
  const bodyY = GUARD.legH + GUARD.bodyH / 2;
  mesh(new THREE.BoxGeometry(GUARD.bodyW, GUARD.bodyH, GUARD.bodyD), mats.shell,
    'Guard_Body', 0, bodyY, 0);
  mesh(new THREE.BoxGeometry(GUARD.bodyW * 0.78, GUARD.bodyH * 0.52, 0.06), mats.dark,
    'Guard_Chest', 0, bodyY + 0.05, GUARD.bodyD / 2 + 0.03);

  /* красная полоса-маркер на груди — отличать врага от своих */
  mesh(new THREE.BoxGeometry(GUARD.bodyW * 0.7, 0.07, 0.03), mats.mark,
    'Guard_Mark', 0, bodyY + GUARD.bodyH * 0.26, GUARD.bodyD / 2 + 0.07);

  /* 3. голова-куб с визором */
  const headY = GUARD.legH + GUARD.bodyH + GUARD.headS / 2 + 0.03;
  mesh(new THREE.BoxGeometry(GUARD.headS, GUARD.headS, GUARD.headS), mats.shell,
    'Guard_Head', 0, headY, 0);
  mesh(new THREE.BoxGeometry(GUARD.headS * 0.72, 0.07, 0.03), mats.visor,
    'Guard_Visor', 0, headY + 0.03, GUARD.headS / 2 + 0.01);

  /* 4. две руки-цилиндра: кисти-коробки, чуть разведены в стороны */
  for (const side of [-1, 1]) {
    const armX = side * (GUARD.bodyW / 2 + GUARD.armR * 0.9);
    const arm = mesh(new THREE.CylinderGeometry(GUARD.armR, GUARD.armR, GUARD.armH, 10),
      mats.dark, side < 0 ? 'Guard_Arm_L' : 'Guard_Arm_R',
      armX, bodyY - 0.04, 0.02);
    arm.rotation.z = side * 0.08;

    mesh(new THREE.BoxGeometry(GUARD.armR * 2, GUARD.armR * 2.2, GUARD.armR * 2.2), mats.grime,
      side < 0 ? 'Guard_Fist_L' : 'Guard_Fist_R',
      armX, bodyY - GUARD.armH / 2 - 0.02, 0.03);
  }

  return { group: root };
}

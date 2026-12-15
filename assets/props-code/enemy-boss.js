/* enemy-boss.js — процедурная модель врага «администратор контура» (boss).
   Крупный корпус на толстых ногах, широкие наплечники, голова-куб с визором;
   на груди красная полоса-маркер. Рост — BOSS.height (2.4 м: выше героя в
   полтора раза, выше всех врагов). Анимации нет: поза и вес читаются
   статикой. Цвета — из палитры модуля (metal/panel/accent/light/grime).
   Возврат — { group }; низ на y = 0. */

/* Числа модели: геометрия примитивов. */
const BOSS = {
  height: 2.4,        // рост до макушки, м
  legH: 0.92,         // высота ноги, м
  bodyW: 1.0,         // ширина корпуса, м
  bodyH: 0.96,        // высота корпуса, м
  bodyD: 0.58,        // глубина корпуса, м
  headS: 0.41,        // ребро головы-куба, м
  padR: 0.3,          // радиус наплечника, м
  armR: 0.13,         // радиус руки-цилиндра, м
  armH: 0.86,         // длина руки, м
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

function createEnemyBoss(options = {}) {
  const P = enemyPalette(options);
  const mats = {
    shell: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#6f747c'), metalness: 0.38, roughness: 0.74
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
      emissiveIntensity: 1.6, metalness: 0, roughness: 0.32, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: BOSS.markColor, emissive: BOSS.markColor, emissiveIntensity: 2.0,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-boss';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. толстые ноги с широкой ступнёй */
  const legW = 0.28;
  for (const side of [-1, 1]) {
    const x = side * (legW * 0.85);
    mesh(new THREE.BoxGeometry(legW, BOSS.legH, legW * 1.15), mats.dark,
      side < 0 ? 'Boss_Leg_L' : 'Boss_Leg_R', x, BOSS.legH / 2, 0);
    mesh(new THREE.BoxGeometry(legW * 1.15, 0.13, legW * 1.6), mats.grime,
      side < 0 ? 'Boss_Foot_L' : 'Boss_Foot_R', x, 0.065, 0.04);
  }

  /* 2. крупный корпус: коробка, нагрудная плита и пояс */
  const bodyY = BOSS.legH + BOSS.bodyH / 2;
  mesh(new THREE.BoxGeometry(BOSS.bodyW, BOSS.bodyH, BOSS.bodyD), mats.shell,
    'Boss_Body', 0, bodyY, 0);
  mesh(new THREE.BoxGeometry(BOSS.bodyW * 0.82, BOSS.bodyH * 0.6, 0.08), mats.dark,
    'Boss_Chest', 0, bodyY + 0.04, BOSS.bodyD / 2 + 0.04);
  mesh(new THREE.BoxGeometry(BOSS.bodyW * 1.02, 0.12, BOSS.bodyD * 1.04), mats.grime,
    'Boss_Belt', 0, BOSS.legH + 0.04, 0);

  /* красная полоса-маркер через грудь — самая заметная на станции */
  mesh(new THREE.BoxGeometry(BOSS.bodyW * 0.76, 0.1, 0.035), mats.mark,
    'Boss_Mark', 0, bodyY + BOSS.bodyH * 0.3, BOSS.bodyD / 2 + 0.09);

  /* 3. наплечники: широкие сегменты над плечами, выше корпуса */
  const shoulderY = BOSS.legH + BOSS.bodyH + 0.04;
  for (const side of [-1, 1]) {
    mesh(new THREE.SphereGeometry(BOSS.padR, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62),
      mats.shell, side < 0 ? 'Boss_Pad_L' : 'Boss_Pad_R',
      side * (BOSS.bodyW / 2 + BOSS.padR * 0.5), shoulderY, 0)
      .scale.set(1, 1.1, 1.15);
    mesh(new THREE.BoxGeometry(0.06, 0.05, BOSS.padR * 1.6), mats.mark,
      side < 0 ? 'Boss_Pad_Mark_L' : 'Boss_Pad_Mark_R',
      side * (BOSS.bodyW / 2 + BOSS.padR * 0.5), shoulderY - 0.02, BOSS.padR * 0.5);
  }

  /* 4. голова-куб с визором между наплечниками */
  const headY = shoulderY + BOSS.headS / 2 + 0.02;
  mesh(new THREE.BoxGeometry(BOSS.headS, BOSS.headS, BOSS.headS * 1.05), mats.dark,
    'Boss_Head', 0, headY, 0);
  mesh(new THREE.BoxGeometry(BOSS.headS * 0.78, 0.08, 0.03), mats.visor,
    'Boss_Visor', 0, headY + 0.03, BOSS.headS * 0.55);
  mesh(new THREE.BoxGeometry(BOSS.headS * 1.1, 0.06, BOSS.headS * 1.15), mats.shell,
    'Boss_Crest', 0, headY + BOSS.headS / 2 + 0.02, 0);

  /* 5. толстые руки-цилиндры с кулаками */
  for (const side of [-1, 1]) {
    const armX = side * (BOSS.bodyW / 2 + BOSS.armR * 0.8);
    const arm = mesh(new THREE.CylinderGeometry(BOSS.armR, BOSS.armR * 0.9, BOSS.armH, 12),
      mats.dark, side < 0 ? 'Boss_Arm_L' : 'Boss_Arm_R',
      armX, bodyY - 0.08, 0.02);
    arm.rotation.z = side * 0.07;
    mesh(new THREE.BoxGeometry(BOSS.armR * 2.2, BOSS.armR * 2.2, BOSS.armR * 2.2), mats.grime,
      side < 0 ? 'Boss_Fist_L' : 'Boss_Fist_R',
      armX, bodyY - 0.08 - BOSS.armH / 2 - 0.02, 0.03);
  }

  return { group: root };
}

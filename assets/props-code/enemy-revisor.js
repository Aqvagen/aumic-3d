/* enemy-revisor.js — процедурная модель врага «ревизор GrailTech» (revisor).
   Как охранник, но вытянутый: узкий высокий корпус, длинные ноги, короткие
   руки; на голове антенна, спереди — сканер-линза. На груди красная
   полоса-маркер. Рост — REVISOR.height (около 1.8 м, вытянутость — за счёт
   узкого корпуса). Анимации нет. Цвета — из палитры модуля
   (metal/panel/accent/light/grime). Возврат — { group }; низ на y = 0. */

/* Числа модели: геометрия примитивов. */
const REVISOR = {
  height: 1.8,        // рост до макушки, м
  legH: 0.7,          // высота ноги, м
  bodyW: 0.44,        // ширина корпуса, м
  bodyH: 0.62,        // высота корпуса, м
  bodyD: 0.32,        // глубина корпуса, м
  headS: 0.26,        // ребро головы-куба, м
  armR: 0.06,         // радиус руки-цилиндра, м
  armH: 0.5,          // длина руки, м
  antennaH: 0.16,     // высота антенны, м
  lensR: 0.085,       // радиус сканер-линзы, м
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

function createEnemyRevisor(options = {}) {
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
    scan: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.6, metalness: 0, roughness: 0.3, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: REVISOR.markColor, emissive: REVISOR.markColor, emissiveIntensity: 1.7,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-revisor';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. длинные тонкие ноги */
  const legW = 0.14;
  for (const side of [-1, 1]) {
    const x = side * (legW * 0.7);
    mesh(new THREE.BoxGeometry(legW, REVISOR.legH, legW * 1.05), mats.dark,
      side < 0 ? 'Revisor_Leg_L' : 'Revisor_Leg_R', x, REVISOR.legH / 2, 0);
    mesh(new THREE.BoxGeometry(legW * 1.2, 0.08, legW * 1.7), mats.grime,
      side < 0 ? 'Revisor_Foot_L' : 'Revisor_Foot_R', x, 0.04, 0.04);
  }

  /* 2. вытянутый корпус: узкая коробка с продольной накладкой */
  const bodyY = REVISOR.legH + REVISOR.bodyH / 2;
  mesh(new THREE.BoxGeometry(REVISOR.bodyW, REVISOR.bodyH, REVISOR.bodyD), mats.shell,
    'Revisor_Body', 0, bodyY, 0);
  mesh(new THREE.BoxGeometry(REVISOR.bodyW * 0.62, REVISOR.bodyH * 0.72, REVISOR.bodyD + 0.05),
    mats.dark, 'Revisor_Spine', 0, bodyY, -0.01);

  /* красная полоса-маркер поперёк груди */
  mesh(new THREE.BoxGeometry(REVISOR.bodyW * 0.94, 0.05, 0.03), mats.mark,
    'Revisor_Mark', 0, bodyY + REVISOR.bodyH * 0.3, REVISOR.bodyD / 2 + 0.06);

  /* 3. голова, сканер-линза спереди и антенна сверху */
  const headY = REVISOR.legH + REVISOR.bodyH + REVISOR.headS / 2 + 0.02;
  mesh(new THREE.BoxGeometry(REVISOR.headS, REVISOR.headS, REVISOR.headS * 1.1), mats.shell,
    'Revisor_Head', 0, headY, 0);
  mesh(new THREE.SphereGeometry(REVISOR.lensR, 14, 12), mats.scan,
    'Revisor_Scanner', 0, headY + 0.01, REVISOR.headS * 0.55 + 0.03);
  mesh(new THREE.CylinderGeometry(REVISOR.lensR * 1.3, REVISOR.lensR * 1.3, 0.05, 14),
    mats.dark, 'Revisor_Scanner_Rim', 0, headY + 0.01, REVISOR.headS * 0.55 + 0.005)
    .rotation.x = Math.PI / 2;

  const antenna = mesh(new THREE.CylinderGeometry(0.012, 0.012, REVISOR.antennaH, 6),
    mats.dark, 'Revisor_Antenna', REVISOR.headS * 0.3, headY + REVISOR.headS / 2 + REVISOR.antennaH / 2, -0.02);
  mesh(new THREE.SphereGeometry(0.035, 10, 8), mats.scan,
    'Revisor_Antenna_Tip', antenna.position.x,
    antenna.position.y + REVISOR.antennaH / 2 + 0.02, antenna.position.z);

  /* 4. короткие руки-цилиндры по бокам корпуса */
  for (const side of [-1, 1]) {
    const armX = side * (REVISOR.bodyW / 2 + REVISOR.armR * 0.9);
    const arm = mesh(new THREE.CylinderGeometry(REVISOR.armR, REVISOR.armR, REVISOR.armH, 10),
      mats.dark, side < 0 ? 'Revisor_Arm_L' : 'Revisor_Arm_R',
      armX, bodyY - 0.06, 0.02);
    arm.rotation.z = side * 0.1;
    mesh(new THREE.BoxGeometry(REVISOR.armR * 2, REVISOR.armR * 2, REVISOR.armR * 2.4), mats.grime,
      side < 0 ? 'Revisor_Hand_L' : 'Revisor_Hand_R',
      armX, bodyY - 0.06 - REVISOR.armH / 2, 0.02);
  }

  return { group: root };
}

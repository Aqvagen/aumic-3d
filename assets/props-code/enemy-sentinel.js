/* enemy-sentinel.js — процедурная модель врага «страж контура» (sentinel).
   Узкий корпус на низкой опоре, две линзы-сферы спереди вместо лица;
   на груди красная полоса-маркер. Рост — SENTINEL.height (около 1.8 м,
   узость — за счёт тонкого корпуса). Анимации нет: страж стоит на посту.
   Цвета — из палитры модуля (metal/panel/accent/light/grime).
   Возврат — { group }; низ на y = 0. */

/* Числа модели: геометрия примитивов. */
const SENTINEL = {
  height: 1.8,        // рост до макушки, м
  baseR: 0.24,        // радиус опоры, м
  baseH: 0.14,        // высота опоры, м
  bodyW: 0.36,        // ширина корпуса, м
  bodyH: 1.38,        // высота корпуса, м
  bodyD: 0.3,         // глубина корпуса, м
  headW: 0.32,        // ширина головы, м
  headH: 0.26,        // высота головы, м
  headD: 0.34,        // глубина головы, м
  lensR: 0.075,       // радиус линзы, м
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

function createEnemySentinel(options = {}) {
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
    lens: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.9, metalness: 0, roughness: 0.28, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: SENTINEL.markColor, emissive: SENTINEL.markColor, emissiveIntensity: 1.7,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-sentinel';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. низкая опора на полу: цилиндр и грязная пятка */
  mesh(new THREE.CylinderGeometry(SENTINEL.baseR * 1.1, SENTINEL.baseR * 1.25, SENTINEL.baseH, 16),
    mats.dark, 'Sentinel_Base', 0, SENTINEL.baseH / 2, 0);
  mesh(new THREE.CylinderGeometry(SENTINEL.baseR * 1.3, SENTINEL.baseR * 1.3, 0.04, 16),
    mats.grime, 'Sentinel_Foot', 0, 0.02, 0);

  /* 2. узкий корпус: тонкая коробка с продольными рёбрами */
  const bodyY = SENTINEL.baseH + SENTINEL.bodyH / 2;
  mesh(new THREE.BoxGeometry(SENTINEL.bodyW, SENTINEL.bodyH, SENTINEL.bodyD), mats.shell,
    'Sentinel_Body', 0, bodyY, 0);
  for (const side of [-1, 1]) {
    mesh(new THREE.BoxGeometry(0.05, SENTINEL.bodyH * 0.86, SENTINEL.bodyD + 0.03), mats.dark,
      side < 0 ? 'Sentinel_Rib_L' : 'Sentinel_Rib_R',
      side * (SENTINEL.bodyW / 2 - 0.01), bodyY, 0);
  }

  /* красная полоса-маркер поперёк корпуса */
  mesh(new THREE.BoxGeometry(SENTINEL.bodyW * 0.9, 0.06, 0.03), mats.mark,
    'Sentinel_Mark', 0, bodyY + SENTINEL.bodyH * 0.24, SENTINEL.bodyD / 2 + 0.02);

  /* 3. голова с двумя линзами-сферами спереди */
  const headY = SENTINEL.baseH + SENTINEL.bodyH + SENTINEL.headH / 2 + 0.01;
  mesh(new THREE.BoxGeometry(SENTINEL.headW, SENTINEL.headH, SENTINEL.headD), mats.dark,
    'Sentinel_Head', 0, headY, 0);
  for (const side of [-1, 1]) {
    mesh(new THREE.SphereGeometry(SENTINEL.lensR, 14, 12), mats.lens,
      side < 0 ? 'Sentinel_Lens_L' : 'Sentinel_Lens_R',
      side * SENTINEL.headW * 0.22, headY + 0.01, SENTINEL.headD / 2 + 0.02);
    mesh(new THREE.CylinderGeometry(SENTINEL.lensR * 1.25, SENTINEL.lensR * 1.25, 0.04, 14),
      mats.shell, side < 0 ? 'Sentinel_Rim_L' : 'Sentinel_Rim_R',
      side * SENTINEL.headW * 0.22, headY + 0.01, SENTINEL.headD / 2 - 0.005)
      .rotation.x = Math.PI / 2;
  }

  /* 4. короткие руки-накладки по бокам корпуса */
  for (const side of [-1, 1]) {
    mesh(new THREE.BoxGeometry(0.07, 0.5, 0.12), mats.shell,
      side < 0 ? 'Sentinel_Arm_L' : 'Sentinel_Arm_R',
      side * (SENTINEL.bodyW / 2 + 0.035), bodyY - 0.1, 0);
  }

  return { group: root };
}

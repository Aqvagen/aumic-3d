/* weapon-rifle.js — процедурная модель винтовки (простая, из примитивов).
   Корпус-коробка, ствол-цилиндр вперёд, приклад сзади, магазин снизу,
   рукоять под углом, планка прицела сверху. Длина всей винтовки — RIFLE.length,
   ось ствола (патронник) — на высоте RIFLE.chamberY.
   Начало координат — у рукояти (точка хвата); ствол смотрит в +Z.
   Цвета — из палитры модуля (metal/panel/grime).
   Возврат — { group }. */

/* Числа модели: геометрия примитивов и материалы. */
const RIFLE = {
  length: 0.85,          // полная длина винтовки от приклада до дула, м
  chamberY: 0.05,        // высота оси ствола над точкой хвата, м

  bodyLen: 0.55,         // длина корпуса, м
  bodyH: 0.10,           // высота корпуса, м
  bodyW: 0.07,           // толщина корпуса, м
  bodyRearZ: -0.20,      // задняя кромка корпуса по Z, м

  stockLen: 0.14,        // длина приклада, м
  stockH: 0.11,          // высота приклада, м
  stockW: 0.05,          // толщина приклада, м
  stockBackZ: -0.30,     // задняя кромка приклада; дуло — stockBackZ + length, м

  barrelLen: 0.25,       // длина ствола-цилиндра, м
  barrelR: 0.018,        // радиус ствола, м
  barrelSeg: 12,         // сегментов цилиндра

  magW: 0.06,            // толщина магазина, м
  magH: 0.16,            // высота магазина, м
  magD: 0.09,            // глубина магазина, м
  magY: -0.065,          // центр магазина ниже точки хвата, м
  magZ: 0.085,           // магазин по Z от точки хвата, м
  magTilt: -0.15,        // наклон магазина (низ вперёд), рад

  gripW: 0.036,          // толщина рукояти, м
  gripH: 0.12,           // длина рукояти, м
  gripD: 0.046,          // глубина рукояти, м
  gripY: -0.02,          // центр рукояти ниже точки хвата, м
  gripZ: -0.01,          // рукоять по Z от точки хвата, м
  gripTilt: 0.28,        // наклон рукояти (низ назад), рад

  railW: 0.026,          // ширина планки прицела, м
  railH: 0.012,          // высота планки, м
  railLen: 0.32,         // длина планки, м
  railZ: 0.10,           // планка по Z от точки хвата, м
  sightW: 0.022,         // ширина стойки прицела, м
  sightH: 0.03,          // высота стойки прицела, м
  sightD: 0.03,          // глубина стойки прицела, м
  sightRearZ: -0.02,     // задняя стойка прицела по Z, м
  sightFrontZ: 0.23,     // передняя стойка прицела по Z, м

  metalness: 0.72,       // металличность корпуса
  roughness: 0.5,        // шероховатость корпуса
  darkMetalness: 0.68,   // металличность ствола и прицела
  darkRoughness: 0.54,   // шероховатость ствола и прицела
  gripMetalness: 0.6,    // металличность приклада, рукояти и магазина
  gripRoughness: 0.6     // шероховатость приклада, рукояти и магазина
};

/* Палитра модуля: параметр palette или поле { palette } в аргументе; нет —
   пустой объект и запасные цвета. */
function weaponPalette(options) {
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

function createWeaponRifle(options = {}) {
  const P = weaponPalette(options);
  const mats = {
    metal: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#3f444b'),
      metalness: RIFLE.metalness, roughness: RIFLE.roughness
    }),
    dark: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'panel', '#2d3238'),
      metalness: RIFLE.darkMetalness, roughness: RIFLE.darkRoughness
    }),
    grip: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'grime', '#23262b'),
      metalness: RIFLE.gripMetalness, roughness: RIFLE.gripRoughness
    })
  };

  const root = new THREE.Group();
  root.name = 'weapon-rifle';

  function mesh(geo, mat, name, x, y, z) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
    return m;
  }

  /* производные продольные координаты: всё считается из констант, чтобы
     полная длина оставалась RIFLE.length */
  const bodyCenterZ = RIFLE.bodyRearZ + RIFLE.bodyLen / 2;
  const muzzleZ = RIFLE.stockBackZ + RIFLE.length;
  const barrelCenterZ = muzzleZ - RIFLE.barrelLen / 2;

  /* 1. корпус: вытянутая коробка вдоль +Z, центр на оси ствола */
  mesh(new THREE.BoxGeometry(RIFLE.bodyW, RIFLE.bodyH, RIFLE.bodyLen), mats.metal,
    'Rifle_Body', 0, RIFLE.chamberY, bodyCenterZ);

  /* 2. ствол: тонкий цилиндр вперёд, задним концом входит в корпус */
  const barrelGeo = new THREE.CylinderGeometry(RIFLE.barrelR, RIFLE.barrelR,
    RIFLE.barrelLen, RIFLE.barrelSeg);
  barrelGeo.rotateX(Math.PI / 2);   // ось цилиндра — вдоль local +Z
  mesh(barrelGeo, mats.dark, 'Rifle_Barrel', 0, RIFLE.chamberY, barrelCenterZ);

  /* 3. приклад: коробка сзади, передней частью входит в корпус */
  mesh(new THREE.BoxGeometry(RIFLE.stockW, RIFLE.stockH, RIFLE.stockLen), mats.grip,
    'Rifle_Stock', 0, RIFLE.chamberY,
    RIFLE.stockBackZ + RIFLE.stockLen / 2);

  /* 4. магазин: коробка снизу, верх входит в корпус, низ чуть вперёд */
  const mag = mesh(new THREE.BoxGeometry(RIFLE.magW, RIFLE.magH, RIFLE.magD), mats.grip,
    'Rifle_Magazine', 0, RIFLE.magY, RIFLE.magZ);
  mag.rotation.x = RIFLE.magTilt;

  /* 5. рукоять: под наклоном, верх входит в корпус у точки хвата */
  const grip = mesh(new THREE.BoxGeometry(RIFLE.gripW, RIFLE.gripH, RIFLE.gripD), mats.grip,
    'Rifle_Grip', 0, RIFLE.gripY, RIFLE.gripZ);
  grip.rotation.x = RIFLE.gripTilt;

  /* 6. прицел: планка сверху корпуса и две стойки на ней */
  const railY = RIFLE.chamberY + RIFLE.bodyH / 2 + RIFLE.railH / 2;
  mesh(new THREE.BoxGeometry(RIFLE.railW, RIFLE.railH, RIFLE.railLen), mats.dark,
    'Rifle_Rail', 0, railY, RIFLE.railZ);

  const sightY = railY + RIFLE.railH / 2 + RIFLE.sightH / 2;
  mesh(new THREE.BoxGeometry(RIFLE.sightW, RIFLE.sightH, RIFLE.sightD), mats.dark,
    'Rifle_Sight_Rear', 0, sightY, RIFLE.sightRearZ);
  mesh(new THREE.BoxGeometry(RIFLE.sightW * 0.6, RIFLE.sightH * 1.4, RIFLE.sightD * 0.7),
    mats.dark, 'Rifle_Sight_Front', 0, sightY + RIFLE.sightH * 0.2, RIFLE.sightFrontZ);

  return { group: root };
}

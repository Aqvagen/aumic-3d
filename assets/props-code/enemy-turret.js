/* enemy-turret.js — процедурная модель врага «турель» (combat.json: turret,
   stationary). Цилиндр-основание на полу, поворотный блок на нём и ствол в
   проёме блока; ствол чуть покачивается, блок медленно поводит по сектору —
   update(dt). Цвета — из палитры модуля (metal/panel/accent/light/grime),
   красная полоса-маркер палитрой не меняется. Возврат — { group, update };
   низ группы на y = 0. */

/* Числа модели: геометрия примитивов и скорость анимации. */
const TURRET = {
  baseR: 0.5,         // радиус основания, м
  baseH: 0.28,        // высота основания, м
  ringR: 0.36,        // радиус опорного кольца, м
  pivotR: 0.3,        // радиус поворотного блока, м
  pivotH: 0.42,       // высота поворотного блока, м
  barrelR: 0.09,      // радиус ствола, м
  barrelLen: 0.9,     // длина ствола, м
  yawAmp: 0.22,       // сектор поводки блока, рад
  yawSpeed: 0.5,      // скорость поводки, рад/с
  pitchAmp: 0.05,     // качание ствола, рад
  pitchSpeed: 1.1,    // скорость качания ствола, рад/с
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

function createEnemyTurret(options = {}) {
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
    glow: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.5, metalness: 0, roughness: 0.35, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: TURRET.markColor, emissive: TURRET.markColor, emissiveIntensity: 1.8,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-turret';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. основание: усечённый цилиндр плюс опорное кольцо и грязная подошва */
  mesh(new THREE.CylinderGeometry(TURRET.baseR * 0.84, TURRET.baseR, TURRET.baseH, 20),
    mats.shell, 'Turret_Base', 0, TURRET.baseH / 2, 0);
  mesh(new THREE.CylinderGeometry(TURRET.baseR + 0.03, TURRET.baseR + 0.03, 0.05, 20),
    mats.grime, 'Turret_Foot', 0, 0.025, 0);
  mesh(new THREE.CylinderGeometry(TURRET.ringR, TURRET.ringR, 0.07, 18),
    mats.dark, 'Turret_Ring', 0, TURRET.baseH + 0.035, 0);

  /* 2. поворотный блок на кольце: он и поводит по сектору */
  const pivot = new THREE.Group();
  pivot.name = 'Turret_Pivot';
  pivot.position.y = TURRET.baseH + 0.07;
  root.add(pivot);

  mesh(new THREE.CylinderGeometry(TURRET.pivotR * 0.9, TURRET.pivotR, TURRET.pivotH, 16),
    mats.shell, 'Turret_Head', 0, TURRET.pivotH / 2, 0, pivot);
  mesh(new THREE.CylinderGeometry(TURRET.pivotR * 1.06, TURRET.pivotR * 1.06, 0.05, 16),
    mats.dark, 'Turret_Cap', 0, TURRET.pivotH, 0, pivot);

  /* красная полоса-маркер поперёк блока */
  mesh(new THREE.BoxGeometry(TURRET.pivotR * 1.7, 0.06, 0.03),
    mats.mark, 'Turret_Mark', 0, TURRET.pivotH * 0.62, TURRET.pivotR * 0.95, pivot);

  /* линза наведения сбоку блока */
  mesh(new THREE.SphereGeometry(0.07, 12, 10), mats.glow,
    'Turret_Lens', 0, TURRET.pivotH * 0.3, TURRET.pivotR * 0.95, pivot);

  /* 3. ствол в проёме блока: качание — pitch, вокруг оси блока */
  const gun = new THREE.Group();
  gun.name = 'Turret_Gun';
  gun.position.set(0, TURRET.pivotH * 0.55, TURRET.pivotR * 0.5);
  pivot.add(gun);

  const barrelGeo = new THREE.CylinderGeometry(TURRET.barrelR, TURRET.barrelR * 1.15, TURRET.barrelLen, 12);
  barrelGeo.rotateX(Math.PI / 2);   // ствол лежит вдоль local +z
  mesh(barrelGeo, mats.dark, 'Turret_Barrel', 0, 0, TURRET.barrelLen * 0.5, gun);
  mesh(new THREE.CylinderGeometry(TURRET.barrelR * 1.5, TURRET.barrelR * 1.5, 0.12, 12),
    mats.shell, 'Turret_Muzzle', 0, 0, TURRET.barrelLen * 0.99, gun);
  mesh(new THREE.CylinderGeometry(TURRET.barrelR * 1.7, TURRET.barrelR * 1.7, 0.1, 12),
    mats.grime, 'Turret_Breech', 0, 0, 0.02, gun);

  /* 4. анимация: поводка блока и качание ствола — от delta time */
  let phase = 0;
  function update(dt = 0.016) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!step) return;
    phase += step;
    pivot.rotation.y = Math.sin(phase * TURRET.yawSpeed) * TURRET.yawAmp;
    gun.rotation.x = Math.sin(phase * TURRET.pitchSpeed) * TURRET.pitchAmp;
  }

  return { group: root, update };
}

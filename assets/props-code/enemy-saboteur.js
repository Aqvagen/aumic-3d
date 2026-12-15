/* enemy-saboteur.js — процедурная модель врага «саботажник» (saboteur).
   Мелкий силуэт: конус-капюшон над корпусом-капсулой, ноги-коробки; под
   капюшоном тусклая полоса-визор, на груди красная полоса-маркер.
   Рост — SABOTEUR.height (около 1.5 м: ниже героя). Анимации нет.
   Цвета — из палитры модуля (metal/panel/accent/light/grime).
   Возврат — { group }; низ на y = 0. */

/* Числа модели: геометрия примитивов. */
const SABOTEUR = {
  height: 1.5,        // рост до верха капюшона, м
  capsuleR: 0.19,     // радиус корпуса-капсулы, м
  capsuleLen: 0.38,   // длина цилиндрической части капсулы, м
  hoodR: 0.26,        // радиус капюшона у основания, м
  hoodH: 0.38,        // высота конуса-капюшона, м
  legH: 0.46,         // высота ноги, м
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

function createEnemySaboteur(options = {}) {
  const P = enemyPalette(options);
  const mats = {
    cloth: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'panel', '#4a4f57'), metalness: 0.16, roughness: 0.86
    }),
    shell: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#6f747c'), metalness: 0.55, roughness: 0.66
    }),
    grime: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'grime', '#2a2c31'), metalness: 0.35, roughness: 0.94
    }),
    visor: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.1, metalness: 0, roughness: 0.4, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: SABOTEUR.markColor, emissive: SABOTEUR.markColor, emissiveIntensity: 1.7,
      metalness: 0.1, roughness: 0.45, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-saboteur';

  function mesh(geo, mat, name, x, y, z, parent = root) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  /* 1. ноги: две тонкие коробки, низ — грязная подошва */
  const legW = 0.13;
  for (const side of [-1, 1]) {
    const x = side * (legW * 0.8);
    mesh(new THREE.BoxGeometry(legW, SABOTEUR.legH, legW * 1.1), mats.grime,
      side < 0 ? 'Saboteur_Leg_L' : 'Saboteur_Leg_R', x, SABOTEUR.legH / 2, 0);
    mesh(new THREE.BoxGeometry(legW * 1.2, 0.07, legW * 1.8), mats.shell,
      side < 0 ? 'Saboteur_Foot_L' : 'Saboteur_Foot_R', x, 0.035, 0.03);
  }

  /* 2. корпус-капсула: вертикальная, сужена к поясу */
  const bodyY = SABOTEUR.legH + SABOTEUR.capsuleLen / 2 + SABOTEUR.capsuleR * 0.4;
  const capsule = new THREE.Mesh(
    new THREE.CapsuleGeometry(SABOTEUR.capsuleR, SABOTEUR.capsuleLen, 6, 12),
    mats.cloth
  );
  capsule.name = 'Saboteur_Body';
  capsule.position.set(0, bodyY, 0);
  capsule.scale.set(1, 1, 0.82);
  capsule.castShadow = true;
  capsule.receiveShadow = true;
  root.add(capsule);

  /* красная полоса-маркер поперёк груди */
  mesh(new THREE.BoxGeometry(SABOTEUR.capsuleR * 1.9, 0.055, 0.03), mats.mark,
    'Saboteur_Mark', 0, bodyY + SABOTEUR.capsuleR * 0.55, SABOTEUR.capsuleR * 0.72);

  /* 3. конус-капюшон вместо головы: верх — вершина, низ — шире плеч */
  const hoodY = bodyY + SABOTEUR.capsuleLen / 2 + SABOTEUR.capsuleR * 1.1;
  mesh(new THREE.ConeGeometry(SABOTEUR.hoodR, SABOTEUR.hoodH, 14, 1, true), mats.cloth,
    'Saboteur_Hood', 0, hoodY + SABOTEUR.hoodH / 2, 0);
  mesh(new THREE.CylinderGeometry(SABOTEUR.hoodR * 0.94, SABOTEUR.hoodR * 1.02, 0.05, 14),
    mats.grime, 'Saboteur_Hood_Rim', 0, hoodY + 0.01, 0);

  /* визор в тени капюшона */
  mesh(new THREE.BoxGeometry(SABOTEUR.hoodR * 1.1, 0.05, 0.03), mats.visor,
    'Saboteur_Visor', 0, hoodY + 0.09, SABOTEUR.hoodR * 0.82);

  /* 4. руки-плети по бокам капсулы */
  for (const side of [-1, 1]) {
    const arm = mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.46, 8), mats.cloth,
      side < 0 ? 'Saboteur_Arm_L' : 'Saboteur_Arm_R',
      side * (SABOTEUR.capsuleR + 0.05), bodyY - 0.02, 0.01);
    arm.rotation.z = side * 0.16;
  }

  return { group: root };
}

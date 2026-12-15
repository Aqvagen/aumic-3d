/* enemy-beast.js — процедурная модель врага «симбиот» (beast).
   Тёмный комок: сфера-тулово и 3–4 цилиндра-щупальца у пола; пульсирует —
   тулово дышит, щупальца шевелятся в update(dt). На тулове красная полоса-
   маркер. Низ группы на y = 0, рост — BEAST.height (около 1.1 м: зверь ниже
   человека). Цвета — из палитры модуля (metal/panel/accent/light/grime).
   Возврат — { group, update }. */

/* Числа модели: геометрия примитивов и скорость анимации. */
const BEAST = {
  height: 1.1,        // высота комка, м
  blobR: 0.52,        // радиус сферы-тулова, м
  tentacles: 4,       // щупалец вокруг тулова
  tentacleR: 0.085,   // радиус щупальца, м
  tentacleH: 0.7,     // длина щупальца, м
  pulseAmp: 0.06,     // амплитуда пульса, доля радиуса
  pulseSpeed: 1.9,    // скорость пульса, рад/с
  swayAmp: 0.14,      // качание щупалец, рад
  swaySpeed: 1.3,     // скорость качания, рад/с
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

function createEnemyBeast(options = {}) {
  const P = enemyPalette(options);
  const flesh = new THREE.MeshStandardMaterial({
    color: paletteHex(P, 'grime', '#22242a'), metalness: 0.12, roughness: 0.88
  });
  const mats = {
    flesh: flesh,
    hide: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'panel', '#4a4f57'), metalness: 0.18, roughness: 0.8
    }),
    rim: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#6f747c'), metalness: 0.55, roughness: 0.7
    }),
    eye: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 0.9, metalness: 0, roughness: 0.4, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: BEAST.markColor, emissive: BEAST.markColor, emissiveIntensity: 1.6,
      metalness: 0.1, roughness: 0.45, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-beast';

  /* 1. комок: сфера, сплюснутая по вертикали, с двумя тёмными наростами */
  const core = new THREE.Group();
  core.name = 'Beast_Core';
  core.position.y = BEAST.blobR * 1.05;
  root.add(core);

  const blob = new THREE.Mesh(new THREE.SphereGeometry(BEAST.blobR, 18, 14), mats.flesh);
  blob.name = 'Beast_Blob';
  blob.scale.set(1.12, 0.92, 1.05);
  blob.castShadow = true;
  blob.receiveShadow = true;
  core.add(blob);

  for (const side of [-1, 1]) {
    const lump = new THREE.Mesh(new THREE.SphereGeometry(BEAST.blobR * 0.55, 12, 10), mats.hide);
    lump.name = side < 0 ? 'Beast_Lump_L' : 'Beast_Lump_R';
    lump.position.set(side * BEAST.blobR * 0.62, BEAST.blobR * 0.34, -BEAST.blobR * 0.2);
    lump.castShadow = true;
    core.add(lump);
  }

  /* красная полоса-маркер по «лбу» комка */
  const mark = new THREE.Mesh(
    new THREE.BoxGeometry(BEAST.blobR * 1.05, 0.06, 0.03), mats.mark
  );
  mark.name = 'Beast_Mark';
  mark.position.set(0, BEAST.blobR * 0.42, BEAST.blobR * 0.92);
  core.add(mark);

  /* глаза-точки: пара тусклых огоньков спереди */
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), mats.eye);
    eye.name = side < 0 ? 'Beast_Eye_L' : 'Beast_Eye_R';
    eye.position.set(side * BEAST.blobR * 0.3, BEAST.blobR * 0.1, BEAST.blobR * 0.88);
    core.add(eye);
  }

  /* 2. щупальца: цилиндры из-под комка, развёрнутые наружу */
  const tentacles = [];
  const tentGeo = new THREE.CylinderGeometry(BEAST.tentacleR * 0.55, BEAST.tentacleR, BEAST.tentacleH, 8);
  tentGeo.translate(0, -BEAST.tentacleH / 2, 0);   // верх щупальца в начале координат
  for (let i = 0; i < BEAST.tentacles; i++) {
    const angle = (i / BEAST.tentacles) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.name = `Beast_Tentacle_${i + 1}`;
    pivot.position.set(
      Math.sin(angle) * BEAST.blobR * 0.55,
      BEAST.blobR * 1.5,
      Math.cos(angle) * BEAST.blobR * 0.55
    );
    pivot.rotation.z = Math.sin(angle) * 0.35;
    pivot.rotation.x = Math.cos(angle) * 0.35;
    root.add(pivot);

    const tentacle = new THREE.Mesh(tentGeo, mats.rim);
    tentacle.name = `Beast_Tentacle_Mesh_${i + 1}`;
    tentacle.castShadow = true;
    tentacle.rotation.y = angle;
    pivot.add(tentacle);
    tentacles.push({ pivot, angle });
  }

  /* 3. пульс и шевеление щупалец — от delta time */
  let phase = 0;
  function update(dt = 0.016) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!step) return;
    phase += step;
    const pulse = 1 + Math.sin(phase * BEAST.pulseSpeed) * BEAST.pulseAmp;
    const squash = 2 - pulse;               // дышит: шире — ниже, и наоборот
    core.scale.set(pulse, squash, pulse);
    core.position.y = BEAST.blobR * 0.92 * squash + 0.06;   // низ комка остаётся у пола
    for (const item of tentacles) {
      const sway = Math.sin(phase * BEAST.swaySpeed + item.angle) * BEAST.swayAmp;
      item.pivot.rotation.z = Math.sin(item.angle) * 0.35 + sway;
      item.pivot.rotation.x = Math.cos(item.angle) * 0.35 + sway * 0.5;
    }
  }

  return { group: root, update };
}

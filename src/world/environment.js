/* ══════════════════════════════════════════════════════════════════════════
   src/world/environment.js · отражения сцены: своё окружение станции.
   Раньше scene.environment брался из RoomEnvironment — белая студия three:
   металл отражал белое ничто, «мокрого металла» в кадре не было. Здесь
   окружение строится кодом из assets/data/lighting.json → environment:
     1) база — очень тёмный серо-синий, ниже горизонта ещё темнее: металл
        отражает темень помещения и остаётся живым, а не чёрным;
     2) тёплый широкий источник сверху-сбоку — янтарный свет станции;
     3) узкий холодный блик с противоположной стороны — контраст лампам;
     4) едва заметная светлая полоса у горизонта: читается помещение,
        а не пустота.
   Карта — равнопромежуточная (equirect), как панорама: пиксель (u, v) —
   направление, v = 0 — низ, v = 1 — верх, u — азимут от +x к +z. Это та же
   координата, что у equirectUv в шейдерах three, поэтому карта встаёт в
   окружение без поворотов. Дальше — PMREMGenerator.fromEquirectangular:
   тот же путь, что был у RoomEnvironment, только вместо сцены текстура.
   Файлов нет: всё считается из чисел lighting.json. В коде ни чисел, ни
   цветов — только запасные значения FALLBACK на случай, когда секции
   environment в данных нет.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import LIGHTING from '../../assets/data/lighting.json' with { type: 'json' };

const DEG = Math.PI / 180;

/* узел данных; нет — окружение всё равно строится по FALLBACK */
export const ENV_CONFIG = LIGHTING.environment && typeof LIGHTING.environment === 'object'
  ? LIGHTING.environment
  : null;
/** Секция environment есть в lighting.json (нет — движок предупреждает). */
export const HAS_ENV_CONFIG = ENV_CONFIG !== null;

/* запасные значения: те же поля, что у lighting.json → environment. Нужны,
   когда секции нет вовсе: сцена остаётся с осмысленными отражениями. */
const FALLBACK = {
  size: { width: 512, height: 256 },
  base: { color: '#243040', intensity: 1, groundDim: 0.45 },
  warm: { color: '#ffb066', intensity: 3, azimuthDeg: 36, elevationDeg: 46, spreadDeg: 42, falloff: 2 },
  cold: { color: '#5f8dab', intensity: 1.8, azimuthDeg: -144, elevationDeg: 10, spreadDeg: 10, falloff: 3 },
  horizon: { color: '#9fb8d6', intensity: 0.55, heightDeg: 5 }
};

/* ── служебное ─────────────────────────────────────────────────────────── */
function obj(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }

function num(value, dflt) { return typeof value === 'number' && Number.isFinite(value) ? value : dflt; }

function clampNum(value, lo, hi) { return value < lo ? lo : value > hi ? hi : value; }

/* цвет данных → линейный rgb: THREE.Color сам переводит sRGB в рабочее
   пространство, поэтому в карту пишутся линейные значения (как их ждёт
   освещение three, а не как они выглядят в JSON) */
function rgbOf(value, dflt) {
  const c = new THREE.Color(typeof value === 'string' && value.trim() !== '' ? value : dflt);
  return [c.r, c.g, c.b];
}

/* направление источника: азимут — от +x к +z (как atan2(z, x) у equirectUv),
   наклон — над горизонтом, градусы */
function directionOf(azimuthDeg, elevationDeg) {
  const az = azimuthDeg * DEG, el = elevationDeg * DEG;
  return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}

/* источник окружения: конус света с мягким краем. spreadDeg — полуугол
   конуса, falloff — насколько плавно край гаснет */
function lobeOf(spec, dflt) {
  const spreadDeg = clampNum(num(spec.spreadDeg, dflt.spreadDeg), 0.1, 180);
  const azimuthDeg = num(spec.azimuthDeg, dflt.azimuthDeg);
  const elevationDeg = num(spec.elevationDeg, dflt.elevationDeg);
  return {
    rgb: rgbOf(spec.color, dflt.color),
    intensity: Math.max(0, num(spec.intensity, dflt.intensity)),
    azimuthDeg,
    elevationDeg,
    spreadDeg,
    falloff: Math.max(0.01, num(spec.falloff, dflt.falloff)),
    dir: directionOf(azimuthDeg, elevationDeg),
    cosSpread: Math.cos(spreadDeg * DEG)
  };
}

/** Числа окружения по данным: секция lighting.json → environment либо, если её
 *  нет, FALLBACK. Цвета — линейный rgb, направления — единичные векторы, углы —
 *  градусы (азимут и наклон) плюс косинус полуугла конуса. */
export function environmentConfig(cfg) {
  const src = obj(cfg === undefined || cfg === null ? ENV_CONFIG : cfg);
  const size = obj(src.size);
  const base = obj(src.base);
  const horizon = obj(src.horizon);
  const warm = lobeOf(obj(src.warm), FALLBACK.warm);
  const cold = lobeOf(obj(src.cold), FALLBACK.cold);
  return {
    size: {
      width: Math.max(1, Math.round(num(size.width, FALLBACK.size.width))),
      height: Math.max(1, Math.round(num(size.height, FALLBACK.size.height)))
    },
    base: {
      rgb: rgbOf(base.color, FALLBACK.base.color),
      intensity: Math.max(0, num(base.intensity, FALLBACK.base.intensity)),
      /* насколько низ темнее верха: 1 — как верх, 0 — чёрный */
      groundDim: clampNum(num(base.groundDim, FALLBACK.base.groundDim), 0, 1)
    },
    warm,
    cold,
    horizon: {
      rgb: rgbOf(horizon.color, FALLBACK.horizon.color),
      intensity: Math.max(0, num(horizon.intensity, FALLBACK.horizon.intensity)),
      /* полуширина полосы над горизонтом, радианы */
      widthRad: Math.max(1e-4, num(horizon.heightDeg, FALLBACK.horizon.heightDeg) * DEG)
    }
  };
}

/* ── карта окружения ─────────────────────────────────────────────────────── */
/* Вес источника в направлении (x, y, z): 0 вне конуса, 1 в его оси. */
function lobeWeight(x, y, z, lobe) {
  if (!(lobe.intensity > 0) || !(lobe.cosSpread < 1)) return 0;
  const dot = x * lobe.dir[0] + y * lobe.dir[1] + z * lobe.dir[2];
  const t = (dot - lobe.cosSpread) / (1 - lobe.cosSpread);
  return t > 0 ? lobe.intensity * Math.pow(t, lobe.falloff) : 0;
}

/* Пиксели карты по уже разобранным числам: линейный rgb, строка за строкой,
   строка 0 — низ карты (v ≈ 0, −90°), последняя — верх (+90°). */
function pixelsOf(C, width, height) {
  const data = new Float32Array(width * height * 3);
  const base = C.base, warm = C.warm, cold = C.cold, horizon = C.horizon;
  const invWidthRad = 1 / horizon.widthRad;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const elevation = (v - 0.5) * Math.PI;      /* −90° … +90° */
    const sinE = Math.sin(elevation), cosE = Math.cos(elevation);
    /* полоса у горизонта: гауссова по наклону, вокруг всей карты */
    const band = Math.exp(-Math.pow(elevation * invWidthRad, 2)) * horizon.intensity;
    /* низ темнее верха: к −90° база уходит в groundDim */
    const groundK = sinE < 0 ? 1 + (base.groundDim - 1) * -sinE : 1;
    const baseK = base.intensity * groundK;
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      const nx = cosE * Math.cos(azimuth), nz = cosE * Math.sin(azimuth), ny = sinE;
      const w = lobeWeight(nx, ny, nz, warm);
      const c = lobeWeight(nx, ny, nz, cold);
      const i = (y * width + x) * 3;
      for (let k = 0; k < 3; k++) {
        data[i + k] = base.rgb[k] * baseK + warm.rgb[k] * w + cold.rgb[k] * c + horizon.rgb[k] * band;
      }
    }
  }
  return { width, height, data };
}

/**
 * Пиксели карты окружения: чем больше контраст, тем яснее металл отражает
 * источник. Отдельная функция — её проверяет тест без WebGL.
 * @param {object} [cfg] секция lighting.json → environment; нет — из данных
 * @param {number} [width] ширина карты в пикселях; нет — из данных
 * @param {number} [height] высота карты в пикселях; нет — из данных
 * @returns {{ width: number, height: number, data: Float32Array }} линейный rgb
 */
export function environmentPixels(cfg, width, height) {
  const C = environmentConfig(cfg);
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : C.size.width;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : C.size.height;
  return pixelsOf(C, w, h);
}

/* Текстура-панорама по числам: половина точности хватает с запасом (источник
   до нескольких единиц яркости), линейная фильтрация — по ядру WebGL2. */
function textureOf(C) {
  const painted = pixelsOf(C, C.size.width, C.size.height);
  const count = painted.width * painted.height;
  const toHalf = THREE.DataUtils.toHalfFloat;
  const half = new Uint16Array(count * 4);
  for (let i = 0; i < count; i++) {
    const src = i * 3, dst = i * 4;
    half[dst] = toHalf(painted.data[src]);
    half[dst + 1] = toHalf(painted.data[src + 1]);
    half[dst + 2] = toHalf(painted.data[src + 2]);
    half[dst + 3] = toHalf(1);
  }
  const texture = new THREE.DataTexture(half, painted.width, painted.height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = 'aumic:environment';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  /* строка 0 данных — низ карты: так же её читает equirectUv, поворота нет */
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Текстура-панорама окружения (до PMREM): equirect, half-float. Для проверок
 * и для тех, кому нужна карта без рендера.
 * @param {object} [cfg] секция lighting.json → environment
 * @returns {THREE.DataTexture}
 */
export function environmentTexture(cfg) {
  return textureOf(environmentConfig(cfg));
}

/**
 * Готовое окружение для сцены: панорама проходит через PMREMGenerator — так
 * же, как раньше проходила сцена RoomEnvironment. Панорама освобождается сразу:
 * PMREM её уже прочитал.
 * @param {THREE.WebGLRenderer} renderer рендер движка — PMREM строится на нём
 * @param {object} [cfg] секция lighting.json → environment
 * @returns {{ texture: THREE.Texture, target: object, config: object,
 *   size: { width: number, height: number }, dispose: function(): void }}
 */
export function createEnvironment(renderer, cfg) {
  if (!renderer || typeof renderer.getRenderTarget !== 'function') {
    throw new Error('[environment] нужно окружение, а рендера нет: PMREM строится на WebGLRenderer');
  }
  const C = environmentConfig(cfg);
  const equirect = textureOf(C);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target;
  try { target = pmrem.fromEquirectangular(equirect); }
  finally { pmrem.dispose(); }
  equirect.dispose();
  if (!target) throw new Error('[environment] PMREM не построен: fromEquirectangular вернул пусто');
  const made = {
    texture: target.texture,
    target,
    config: C,
    size: { width: C.size.width, height: C.size.height },
    dispose: function () {
      if (made.target) { made.target.dispose(); made.target = null; }
      made.texture = null;
    }
  };
  return made;
}

/* ── окружение сцены ─────────────────────────────────────────────────────
   Одно окружение на сцену: строится один раз и ставится в scene.environment.
   Повторный вызов с теми же данными карту не пересобирает — только ставит
   её снова (это и нужно при смене комнаты: сборка комнаты могла сбросить
   scene.environment). Смена данных (правка lighting.json и перезагрузка
   модуля) даёт другую подпись — карта пересобирается, старая освобождается. */
let current = null;

function release() {
  if (!current) return;
  if (typeof current.dispose === 'function') current.dispose();
  current = null;
}

/**
 * Поставить окружение в сцену. Возвращает то же, что createEnvironment, плюс
 * signature — по ней понимается, что данные не менялись.
 * @param {THREE.Scene} scene сцена движка
 * @param {THREE.WebGLRenderer} renderer рендер движка
 * @param {object} [cfg] секция lighting.json → environment
 */
export function applyEnvironment(scene, renderer, cfg) {
  if (!scene) return null;
  const source = cfg === undefined ? ENV_CONFIG : cfg;
  const signature = JSON.stringify(source && typeof source === 'object' ? source : null);
  if (current && current.signature === signature) {
    scene.environment = current.texture;
    return current;
  }
  release();
  current = createEnvironment(renderer, source);
  current.signature = signature;
  scene.environment = current.texture;
  return current;
}

/** Поставить уже собранное окружение снова (смена комнаты, сброс сцены).
 *  Карта не пересобирается; окружения ещё нет — null и ничего не меняется. */
export function ensureEnvironment(scene) {
  if (!current) return null;
  if (scene && scene.environment !== current.texture) scene.environment = current.texture;
  return current;
}

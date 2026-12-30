/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/materials.js · материалы и текстуры фабрик геометрии.
   Панели станции читаются из локальных WebP, служебные карты получаем
   в момент загрузки. Настройки материалов — assets/data/textures.json.
   Материалы и текстуры кешируются по палитре: на палитру ровно один экземпляр.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import TEX from '../../../assets/data/textures.json' with { type: 'json' };
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import { cloneModel } from '../skinned.js';
import { clearMergeCache } from './merge-cache.js';

export const FABRICS = TEX.fabrics;

/* ── общие ресурсы ──────────────────────────────────────────────────────
   Материалы и текстуры фабрик кешированы по палитре: на палитру ровно один
   экземпляр, и он живёт всю сессию. При смене комнаты (src/world/index.js:
   disposeRoom) освобождается только то, что собрано под эту комнату;
   помеченное здесь не освобождается — иначе следующая комната осталась бы с
   пустыми текстурами. Отметку ставят владельцы кешей: этот файл (пол, стены,
   пропсы), ./primitives.js (материалы по цвету) и ./glb.js (ресурсы шаблона
   модели, общие с её клонами). Пометки и кеши живут до перезагрузки страницы;
   забыть их разом может clearShared() — им пользуются тесты и hot-reload. */
const SHARED = new Set();

/** Пометить ресурс общим: disposeRoom его не освобождает. Возвращает ресурс. */
export function markShared(resource) {
  if (resource && typeof resource === 'object') SHARED.add(resource);
  return resource;
}

/** Ресурс общий (из кеша) — освобождать при смене комнаты нельзя. */
export function isSharedResource(resource) {
  return !!resource && SHARED.has(resource);
}

const TEXTURE_FIELDS = [
  'map', 'bumpMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap',
  'alphaMap', 'aoMap', 'displacementMap', 'lightMap', 'specularMap',
  'clearcoatMap', 'clearcoatNormalMap', 'clearcoatRoughnessMap',
  'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap', 'thicknessMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap',
  'specularColorMap', 'specularIntensityMap'
];

/* У каждого экземпляра свой Skeleton с boneTexture. Геометрия, материалы
   и карты шаблонов переживают удаление клонов. Ресурс может встречаться
   на нескольких мешах, поэтому освобождаем его один раз за обход. */
export function disposeModel(root) {
  const seen = new Set();
  function release(resource) {
    if (!resource || seen.has(resource) || isSharedResource(resource)) return;
    seen.add(resource);
    if (resource.isMaterial) for (const field of TEXTURE_FIELDS) release(resource[field]);
    resource.dispose?.();
  }
  root.traverse(node => {
    // Один запрос может обслуживать сразу две комнаты. Отписываем только
    // удалённый узел, чтобы после dispose в него не пришла копия модели.
    const glb = node.userData?.glb;
    if (glb?.group === node) glb.disposed = true;
    release(node.skeleton);
    release(node.geometry);
    if (Array.isArray(node.material)) node.material.forEach(release);
    else release(node.material);
  });
}

/** Забыть общие ресурсы вместе с кешами. Без вызова пометки и кеши живут до
 *  перезагрузки страницы; зовут ради тестов (чистый прогон) и hot-reload.
 *  Кеши забываются вместе с пометками: иначе материал остался бы в кеше без
 *  пометки и disposeRoom освободил бы его текстуры, нужные следующей комнате.
 *  Сами текстуры и материалы не освобождаются — только перестают быть общими. */
export function clearShared() {
  clearMergeCache();
  SHARED.clear();
  textureSets.clear();
  materialSets.clear();
}

const SOURCES = MATS.materials;
const DEFAULTS = MATS.defaults;
const RUST = (SOURCES.rust && SOURCES.rust.color) || null;
const KEYS = ['metal', 'panel', 'accent', 'light', 'grime'];
const TAU = Math.PI * 2;

/* ── сила отражений окружения ───────────────────────────────────────────
   Отражения даёт карта окружения (lighting.json → environment, строит
   ../environment.js), а силу решает поверхность — не одно число на всё.
   Классы поверхности — таблица fabrics.reflect файла textures.json: пол,
   стена, металл, стекло, прочие пропсы. Порядок выбора:
     1) своё число записи (envMapIntensity) — правка одного материала;
     2) её тип (reflect) — запись сама называет класс, когда он не совпадает
        с разделом: стеклянная стена, металлическая передняя панель шкафа;
     3) сила материала-источника из materials.json (source) — сталь и ребро
        жесткости отражают сильнее панели;
     4) тип раздела: floor, wall или prop;
     5) строка default;
     6) materials.json → defaults.envMapIntensity, когда таблицы нет вовсе.
   Ни одной силы отражения в коде: только имена классов и порядок. */
export function reflectIntensity(spec, src, type) {
  const own = spec && typeof spec === 'object' ? spec : {};
  const from = src && typeof src === 'object' ? src : {};
  const table = FABRICS.reflect && typeof FABRICS.reflect === 'object' ? FABRICS.reflect : {};
  const byType = table.byType && typeof table.byType === 'object' ? table.byType : {};
  const ownType = typeof own.reflect === 'string' ? own.reflect : '';
  const sectionType = typeof type === 'string' ? type : '';
  const value = firstDefined(
    typeof own.envMapIntensity === 'number' ? own.envMapIntensity : undefined,
    byType[ownType],
    typeof from.envMapIntensity === 'number' ? from.envMapIntensity : undefined,
    byType[sectionType],
    byType.default
  );
  return typeof value === 'number' ? value : DEFAULTS.envMapIntensity;
}

/* ── палитра ──────────────────────────────────────────────────────────── */
/* Ключ палитры кэширован по самому объекту палитры: фабрики и материалы зовут
   paletteKey по несколько раз на один объект (коробки, тень, лампа), а строка
   из пяти цветов каждый раз одна и та же. WeakMap не держит палитру живой:
   ушла палитра — ушёл и ключ. Палитра считается неизменной после создания
   (её собирает модуль один раз), поэтому кэш не ломает ход игры. */
const paletteKeys = new WeakMap();

export function paletteKey(palette) {
  const p = palette && typeof palette === 'object' ? palette : {};
  const cached = paletteKeys.get(p);
  if (cached !== undefined) return cached;
  const key = KEYS.map(function (k) {
    const v = p[k];
    if (typeof v !== 'string' || v === '') throw new Error('[fabrics] в палитре нет цвета «' + k + '»');
    return v;
  }).join('|');
  /* в кэш — только удачно собранный ключ: палитра без цвета бросает каждый раз */
  paletteKeys.set(p, key);
  return key;
}

/* ── цвет ─────────────────────────────────────────────────────────────── */
function channels(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function scaled(hex, k) {
  return channels(hex).map(function (v) { return Math.max(0, Math.min(255, Math.round(v * k))); });
}
function shade(hex, k) {
  return '#' + scaled(hex, k).map(function (v) { return v.toString(16).padStart(2, '0'); }).join('');
}
function rgba(hex, a) {
  return 'rgba(' + channels(hex).join(',') + ',' + a + ')';
}
function tone(hex, k, a) {
  return 'rgba(' + scaled(hex, k).join(',') + ',' + a + ')';
}

/* ── канвас и шум ─────────────────────────────────────────────────────── */
function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function random(seed) {
  let s = (seed >>> 0) || 1;
  return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function dot(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }

/* пятна: цвет берётся из палитры по имени, «rust» — из materials.json */
function speckle(g, W, H, layer, colorOf, next) {
  for (let i = 0; i < layer.count; i++) {
    const c = colorOf(layer.colors[(next() * layer.colors.length) | 0]);
    g.fillStyle = rgba(c, layer.aMin + next() * (layer.aMax - layer.aMin));
    dot(g, next() * W, next() * H, layer.rMin + next() * (layer.rMax - layer.rMin));
  }
}

/* трафарет: текст + выеденная грязью краска */
function stamp(g, x, y, text, colorHex, sizePx, alpha, next, wear, grime) {
  const font = FABRICS.font;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = colorHex;
  g.font = font.weight + ' ' + Math.round(sizePx) + 'px ' + font.family;
  g.textBaseline = 'alphabetic';
  const width = g.measureText(text).width;
  g.fillText(text, x, y);
  g.restore();
  for (let i = 0; i < wear.count; i++) {
    g.fillStyle = rgba(grime, wear.aMin + next() * (wear.aMax - wear.aMin));
    g.fillRect(x + next() * width, y - sizePx + next() * sizePx * wear.ySpan,
      wear.wMin + next() * (wear.wMax - wear.wMin), wear.hMin + next() * (wear.hMax - wear.hMin));
  }
}

function texture(canvas, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb === false ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = FABRICS.anisotropy;
  t.needsUpdate = true;
  /* текстуры рождаются только для кеша (textureSet) — сразу помечаются общими */
  return markShared(t);
}

/* Участок чистой обшивки из того же листа подменяет отдельные детали.
   Растушёвка по краям оставляет швы и градиент освещения самого листа. */
function wallStrip(image, cfg) {
  const S = Math.min(image.width, 1024);
  const strip = canvasOf(S * cfg.variants.length, S), ctx = strip.getContext('2d');
  const blank = cfg.blank;
  const patch = canvasOf(S, S), g = patch.getContext('2d');
  function cover(left, [x, y, w, h]) {
    g.globalCompositeOperation = 'source-over';
    g.drawImage(image, ...blank.source.map(n => n * image.width), 0, 0, S, S);
    g.globalCompositeOperation = 'destination-in';
    for (const horizontal of [true, false]) {
      const fade = g.createLinearGradient(0, 0, horizontal ? S : 0, horizontal ? 0 : S);
      const edge = blank.feather / (horizontal ? w : h);
      fade.addColorStop(0, 'transparent');
      fade.addColorStop(edge, 'black');
      fade.addColorStop(1 - edge, 'black');
      fade.addColorStop(1, 'transparent');
      g.fillStyle = fade;
      g.fillRect(0, 0, S, S);
    }
    ctx.drawImage(patch, left + x * S, y * S, w * S, h * S);
  }
  cfg.variants.forEach((variant, i) => {
    ctx.drawImage(image, i * S, 0, S, S);
    if (variant !== 'service') for (const rect of blank.handles) cover(i * S, rect);
    if (variant === 'plain') cover(i * S, blank.vent);
  });
  return strip;
}

/* В одной линейной текстуре R задаёт высоту, G шероховатость, B металл.
   Два холста получают одни контуры в метрах. Потёртости краски и пятна
   не участвуют в расчёте рельефа. */
// Общая раскладка для тиснения и выступающих граней решётки.
export function deckLayout(detailed = false) {
  const D = FABRICS.floor.surface.deck, next = random(D.seed);
  const span = FABRICS.floor.tileM * D.tiles, bays = [];
  let left = 0;
  const slots = detailed ? D.arrival.lanes : D.bandsM.map(width => [width]);
  for (const [i, [width, zone, ends, hatches]] of slots.entries()) {
    const rack = detailed ? zone === 'drain' : D.grates.includes(i);
    const runner = detailed ? D.arrival.railM : D.runnerM;
    const x = left + runner, w = width - runner;
    let index = 0;
    for (let y = 0; y < (detailed ? D.arrival.spanM[1] : span);) {
      const len = detailed ? ends[index] - y : D.lengthsM[Math.floor(next() * D.lengthsM.length)];
      const h = detailed || span - y >= len + 1 ? len : span - y;
      const crossing = detailed && y === D.arrival.crossingM[0] && ends[index] === D.arrival.crossingM[1];
      const grate = rack && (detailed ? !crossing : next() > 0.18);
      const aisle = zone === 'aisle' || crossing;
      const tint = grate ? 0 : aisle ? 0.62 + next() * 0.37 : next() * (detailed ? 0.58 : 1);
      const stripe = rack && next() > 0.58;
      const bars = [];
      if (grate) {
        const count = Math.round((w - 0.14) / D.pitchM), pitch = (w - 0.14) / count;
        for (let j = 0; j < count; j++) {
          bars.push({ x: x + 0.07 + (j + (1 - D.barFraction) / 2) * pitch,
            y: y + 0.074, w: pitch * D.barFraction, h: h - 0.148 });
        }
      }
      bays.push({ left, x, y, w, h, tint, stripe, bars, zone, crossing, hatch: hatches?.includes(index) });
      index++;
      y += h;
    }
    left += width;
  }
  return bays;
}

function deckArt(color, mask, cfg, detailed) {
  const pbr = FABRICS.pbr;
  const D = detailed ? { ...cfg.deck, wear: { ...cfg.deck.wear, ...pbr.wear } } : cfg.deck;
  const span = FABRICS.floor.tileM * D.tiles;
  const [width, depth] = detailed ? D.arrival.spanM : [span, span];
  const density = cfg.maskSize / depth;
  const contexts = [color, mask];
  const wear = random(D.wear.seed);
  const mill = random(D.seed);
  const grind = random(D.wear.seed);
  for (const g of contexts) {
    g.save();
    g.scale(Math.round(density * width) / width, density);
  }
  function rect(kind, x, y, w, h) {
    const finish = D.finishes[kind];
    for (let i = 0; i < 2; i++) {
      contexts[i].fillStyle = detailed && kind === 'lock' && !i ? pbr.lock : finish[i];
      contexts[i].fillRect(x, y, w, h);
    }
  }
  function bolt(x, y) {
    for (let i = 0; i < 2; i++) {
      const g = contexts[i];
      g.fillStyle = D.finishes.joint[i];
      dot(g, x, y, 0.024);
      g.fillStyle = D.finishes.stud[i];
      dot(g, x, y, 0.016);
      g.fillStyle = D.finishes.rubber[i];
      dot(g, x, y, 0.007);
    }
  }
  // Короткие швы на несъёмном стрингере. Окалина и выступы совпадают
  // в альбедо и в упакованных каналах рельефа, шероховатости и металла.
  function stitch(x, y) {
    const { weldLengthM, weldPitchM } = D.wear;
    rect('socket', x, y, 0.043, weldLengthM);
    for (let t = 0; t < weldLengthM; t += weldPitchM) {
      rect('weld', x + 0.004 + mill() * 0.006, y + t, 0.031, weldPitchM * 0.72);
    }
  }
  function latch(x, y, marked) {
    rect('socket', x - 0.058, y - 0.204, 0.116, 0.408);
    rect('lip', x - 0.058, y + 0.193, 0.116, 0.011);
    rect('joint', x - 0.042, y - 0.134, 0.084, 0.268);
    rect('rail', x - 0.023, y - 0.117, 0.046, 0.234);
    rect('lip', x - 0.023, y - 0.117, 0.011, 0.234);
    if (marked) rect('lock', x - 0.023, y - 0.069, 0.046, 0.138);
    bolt(x, y - 0.166);
    bolt(x, y + 0.166);
  }
  // Полировка непрерывна через стыки листов, но швы, крепёж и решётки
  // сохраняют свой материал. Запекаем в прежние два холста один раз.
  function traffic(g, x, y, w, h, ink, strength) {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    for (const [cx, cy, width, length, angle, weight] of D.wear.paths) {
      g.save();
      g.translate(cx, cy);
      g.rotate(angle);
      g.scale(width, length);
      const fade = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      fade.addColorStop(0, ink);
      fade.addColorStop(0.42, ink + 'b0');
      fade.addColorStop(1, ink + '00');
      g.globalAlpha = weight * strength;
      g.fillStyle = fade;
      g.fillRect(-1, -1, 2, 2);
      g.restore();
    }
    g.restore();
  }
  function brushedPlate(x, y, w, h, tint, transverse) {
    const tones = D.wear.plateTones || D.plateTones;
    color.fillStyle = tones[Math.floor(tint * tones.length)];
    color.fillRect(x, y, w, h);
    // Матовая окалина по краям и две нерегулярно заполированные колеи.
    const skew = detailed ? (tint - 0.5) * 0.38 : 0;
    const track = transverse
      ? mask.createLinearGradient(x+w/2, y, x+w/2+h*skew, y+h)
      : mask.createLinearGradient(x, y+h/2, x+w, y+h/2+w*skew);
    for (const [u, value] of D.wear.track) {
      track.addColorStop(u, value);
    }
    mask.fillStyle = track;
    mask.fillRect(x, y, w, h);
    // Листы с разной степенью полировки. Риски проката вытянуты вдоль
    // прохода и затухают с мипами атласа, без шума в экранных координатах.
    mask.fillStyle = '#a5d095';
    mask.globalAlpha = tint * tint * 0.65;
    mask.fillRect(x, y, w, h);
    mask.globalAlpha = 1;
    if (detailed) {
      traffic(mask, x, y, w, h, D.wear.polish, 1 - tint * 0.18);
      traffic(color, x, y, w, h, D.wear.clean, 0.28);
      // Пыль оседает рядом с бортами листа, где её не снимают подошвы.
      // Канал высоты прежний, меняются только цвет и шероховатость.
      for (const sign of [-1, 1]) {
        const start = sign > 0 ? y : y+h;
        const end = start + sign * D.wear.seamDustM * (0.58 + grind());
        for (const g of contexts) {
          const veil = g.createLinearGradient(x, start, x, end);
          const ink = g === color ? '#302a24' : '#a5eb58';
          veil.addColorStop(0, ink+'89');
          veil.addColorStop(0.27, ink+'39');
          veil.addColorStop(1, ink+'00');
          g.fillStyle = veil;
          g.fillRect(x,y,w,h);
        }
      }
    }
    const grain = detailed ? grind : mill;
    for (let i = 0; i < w * D.wear.brushPerM; i++) {
      const u = x + (w - 1 / density) * grain();
      const length = h * (0.12 + grain() * 0.86);
      const v = y + (h - length) * grain();
      const bright = grain() > 0.5;
      color.fillStyle = bright ? 'rgba(246,245,232,.089)' : 'rgba(18,27,32,.10)';
      mask.fillStyle = bright ? 'rgba(166,97,199,.24)' : 'rgba(164,202,159,.21)';
      for (const g of contexts) {
        g.globalAlpha = detailed ? (g === color ? .22 : .49) : 1;
        g.fillRect(u, v, 1 / density, length);
        g.globalAlpha = 1;
      }
    }
    for (const horizontal of [true, false]) {
      const axis = horizontal ? w : h;
      const fade = color.createLinearGradient(x, y, x + (horizontal ? w : 0), y + (horizontal ? 0 : h));
      fade.addColorStop(0, 'rgba(19,24,28,.39)');
      fade.addColorStop(0.054 / axis, 'rgba(19,24,28,0)');
      fade.addColorStop(1 - 0.12 / axis, 'rgba(28,30,28,0)');
      fade.addColorStop(1, 'rgba(28,30,28,.25)');
      color.fillStyle = fade;
      color.fillRect(x, y, w, h);
    }
    // Независимый генератор не смещает кассеты при изменении плотности штрихов.
    const strokes = Math.floor(w * h * D.wear.strokesPerM2);
    const total = strokes + Math.floor((w + h) * D.wear.edgeStrokesPerM);
    for (let i = 0; i < total; i++) {
      const edge = i >= strokes;
      const length = 0.013 + wear() ** 2 * (edge ? 0.12 : 0.34);
      const width = (0.5 + wear() * 0.94) / density;
      const offset = wear() ** 3 * 0.035;
      const side = wear() > 0.5;
      const bright = edge || wear() > 0.5;
      color.fillStyle = edge ? 'rgba(234,222,184,.48)'
        : bright ? 'rgba(232,229,211,.21)' : 'rgba(38,34,29,.22)';
      mask.fillStyle = edge ? '#b172ed' : bright ? '#aa94cb' : '#9bc488';
      if (edge && i % 2) {
        const start = x + wear() * (w - length);
        for (const g of contexts) g.fillRect(start, y + (side ? offset : h - offset - width), length, width);
      } else {
        const u = edge ? (side ? offset : w - offset - width) : wear() * (w - width);
        const start = y + wear() * (h - length);
        for (const g of contexts) g.fillRect(x + u, start, width, length);
      }
    }
  }
  function bay({ x, y, w, h, bars, tint, crossing, zone }) {
    rect('rubber', x, y, w, h);
    rect('rail', x + 0.009, y + 0.009, w - 0.018, h - 0.018);
    rect('lip', x + 0.014, y + 0.014, w - 0.028, 0.009);
    rect('joint', x + 0.058, y + 0.058, w - 0.116, h - 0.116);
    if (bars.length) {
      // Поперечные перемычки под ламелями, опора посередине кассеты.
      for (let t = 0.21; t < h - 0.12; t += 0.27) {
        rect('rubber', x + 0.06, y + t, w - 0.12, 0.032);
      }
      for (const bar of bars) {
        rect('grate', bar.x, bar.y, bar.w, bar.h);
        rect('lip', bar.x, bar.y, 0.009, bar.h);
      }
      rect('rail', x + 0.054, y + h / 2 - 0.026, w - 0.108, 0.052);
    } else {
      rect('plate', x + 0.077, y + 0.077, w - 0.154, h - 0.154);
      rect('lip', x + 0.077, y + 0.077, 0.012, h - 0.154);
      brushedPlate(x + 0.089, y + 0.089, w - 0.178, h - 0.178, tint, crossing && zone!=='aisle');
      for (const edge of [x + 0.166, x + w - 0.166]) {
        for (const pos of [y + 0.15, y + h - 0.15]) {
          rect('socket', edge - 0.069, pos - 0.046, 0.138, 0.092);
          rect('rail', edge - 0.056, pos - 0.036, 0.112, 0.072);
          bolt(edge, pos);
        }
        if (tint < (detailed ? pbr.latchChance : 0.68)) latch(edge, y + h / 2, tint < 0.38);
      }
    }
    for (const edge of [x + 0.032, x + w - 0.032]) {
      bolt(edge, y + 0.082);
      bolt(edge, y + h - 0.082);
    }
  }
  // Съёмная крышка с резиновым уплотнением, парными ручками и фланцем.
  function hatch({x,y,w,h}) {
    const cx = x+w/2, cy = y+h/2, radius = D.arrival.lidM;
    for (const [k, r] of [['joint',1.13],['rail',1.09],['rubber',0.95],['lip',0.89],['socket',0.87]]) {
      contexts.forEach((g,i) => {
        g.fillStyle = D.finishes[k][i];
        dot(g,cx,cy,r*radius);
      });
    }
    for (let j=0; j<D.arrival.clamps; j++) {
      const a = TAU * j / D.arrival.clamps;
      const u = Math.cos(a)*radius, v = Math.sin(a)*radius;
      bolt(cx+u,cy+v);
      for (const [i,g] of contexts.entries()) {
        g.strokeStyle = i ? D.finishes.paint[i] : D.arrival.paint;
        g.lineWidth = radius*.044;
        g.beginPath();
        g.arc(cx,cy,radius*.77,a,a+Math.PI/D.arrival.clamps);
        g.stroke();
      }
    }
    for (const sign of [-1,1]) latch(cx+sign*radius*.52,cy,true);
    rect('joint',cx-.014,cy-radius*.87,.028,radius*1.74);
    rect('rail',cx+.014,cy-radius*.87,.018,radius*1.74);
  }
  // Вставка из рифлёной резины перед восточным порогом. Кладём
  // в те же карты высоты и шероховатости, за границей стальной губки.
  function eastTread(x,y,w,h) {
    const sill=MATS.architecture.eastThreshold;
    const right=width/2+sill.position[0]-sill.size[0]/2;
    const span=sill.size[2]+.24;
    const top=y+(h-span)/2;
    const run=right-x-.34;
    if (run<.8 || right>x+w-.2 || span>h-.6) return;
    rect('joint',right-run,top,run,span);
    rect('rail',right-run+.024,top+.024,run-.048,span-.048);
    const gap=.044, pad=(span-3*gap)/2;
    for (const offset of [gap,pad+2*gap]) {
      const v=top+offset;
      rect('rubber',right-run+gap,v,run-2*gap,pad);
      const n=Math.floor((run-4*gap)/.105);
      for (let i=0;i<n;i++) {
        const u=right-run+2*gap+(i+.5)*(run-4*gap)/n;
        rect('socket',u-.027,v+.042,.054,pad-.084);
        rect('rail',u-.027,v+.042,.009,pad-.084);
      }
    }
    for (const v of [top,top+span-.024]) {
      rect('lip',right-run+.024,v,run-.048,.012);
      for(const u of [right-run+.14,right-.14]) rect('paint',u-.074,v,.148,.024);
    }
  }
  function guides({x,y,w,h,zone,crossing}) {
    if (crossing && zone === 'aisle') return;
    const east = crossing && x+w>width-.01;
    if (east) eastTread(x,y,w,h);
    const inset = D.arrival.insetM;
    for (const side of [-1,1]) {
      for (const [i,g] of contexts.entries()) {
        g.save();
        g.translate(x+w/2,y+h/2);
        if (crossing) g.rotate(Math.PI/2);
        const a = (crossing ? h : w)/2, b = (crossing ? w : h)/2;
        // Полоса проходит внутри ряда болтов, оставляя головки и
        // замки открытыми. Риски только у решёток и со стороны шлюза.
        const u = side*(a-inset-.182);
        g.fillStyle = i ? D.finishes.paint[i] : D.arrival.paint;
        const reach=b-inset;
        if(zone==='drain'){
          for(const v of [-.095,0,.095])g.fillRect(u-side*.16,v-.027,side*.22,.054);
        }else{
          g.fillRect(u-.028,-reach,.056,2*reach);
          if(east) {
            g.fillRect(u,-reach,-side*.31,.07);
            g.fillRect(u-side*.12,-reach+.14,-side*.19,.046);
          } else if(!crossing && h>2) {
            g.fillRect(u,-.13,-side*.087,.26);
          }
        }
        if(zone!=='drain'){
          g.fillStyle = i ? D.finishes.plate[i] : D.finishes.socket[i];
          const chips = random(Math.floor(x*1000+y*17)+side);
          for (let j=0;j<b*47;j++) g.fillRect(u-.028+chips()*.04,(chips()-.5)*(2*reach-.04),.016,.038*chips());
        }
        g.restore();
      }
    }
  }
  rect('joint', 0, 0, width, depth);
  for (const part of deckLayout(detailed)) {
    const { left, y, stripe } = part;
    if (detailed) {
      const runner = D.arrival.railM;
      rect('rail',left+.012,y,runner-.024,part.h);
      rect('lip',left+.015,y,.009,part.h);
      bay(part);
      if (part.hatch) hatch(part);
      if (part.zone === 'aisle' || part.crossing) guides(part);
      if (!part.bars.length && !part.crossing) stitch(left+.021,y+part.h-.27);
      continue;
    }
    if (!y) {
      rect('rail', left + 0.018, 0, D.runnerM - 0.036, span);
      rect('lip', left + 0.022, 0, 0.01, span);
    }
    bay(part);
    stitch(left + D.runnerM / 2 - 0.019, y + part.h - 0.27);
    if (part.bars.length) {
      // Съёмная решётка крепится к поперечине двумя барашками.
      for (const edge of [part.x + 0.115, part.x + part.w - 0.115]) {
        rect('socket', edge - 0.052, y + part.h / 2 - 0.053, 0.104, 0.106);
        bolt(edge, y + part.h / 2);
      }
    }
    if (stripe) for (let k = 0; k < 3; k++) rect('paint', left + 0.037, y + 0.14 + k * 0.1, 0.054, 0.057);
  }
  for (const g of contexts) g.restore();
}

function wallChannels(ctx, cfg) {
  const S = cfg.maskSize;
  const wear = random(FABRICS.floor.surface.deck.wear.seed);
  ctx.save();
  ctx.scale(S, S);
  for (const variant of cfg.variants) {
    function strip(color, x, y, w, h) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    }
    strip(variant === 'service' ? '#a9b665' : variant === 'plain' ? '#a9bf3e' : '#a9ab81', 0, 0, 1, 1);
    // Тонкая пыль у цоколя и затёртая краска на выступах.
    const dust = ctx.createLinearGradient(0, 0.69, 0, 0.86);
    dust.addColorStop(0, 'rgba(169,218,57,0)');
    dust.addColorStop(1, '#a9da39');
    strip(dust, 0, 0.69, 1, 0.17);
    for (const y of [0.14, 0.85]) {
      strip('#60e534', 0, y - 0.016, 1, 0.032);
      strip('#c790d4', 0, y + 0.017, 1, 0.008);
      for (let i = 0; i < 80; i++) strip('#c977ed', wear() * 0.965, y + 0.016 + wear() * 0.008, wear() * 0.035, 0.002);
    }
    for (const x of [0, 0.455, 0.878]) {
      strip('#75e235', x, 0.203, 0.007, 0.595);
      strip('#b9a2b5', x + 0.007, 0.203, 0.004, 0.595);
    }
    if (variant !== 'plain') {
      for (const x of [0.5, 0.641]) {
        strip('#50f122', x, 0.265, 0.123, 0.111);
        for (let k = 0; k < 9; k++) strip('#ac8bcf', x, 0.269 + k * 0.012, 0.123, 0.006);
      }
    }
    if (variant === 'service') {
      for (const x of [0.04, 0.894]) strip('#c983d9', x, 0.464, 0.014, 0.089);
    }
    ctx.translate(1, 0);
  }
  ctx.restore();
}

function surfaceMaps(section, detailed = false) {
  const cfg = FABRICS[section].surface;
  return textureSet(cfg.image + (detailed && cfg.deck ? ':pbr' : ''), () => {
    const count = cfg.variants?.length || 1;
    const arrival = detailed && cfg.deck?.arrival;
    const width = arrival ? Math.round(cfg.maskSize * arrival.spanM[0] / arrival.spanM[1]) : cfg.maskSize * count;
    const canvas = typeof document === 'undefined' ? null : canvasOf(width, cfg.maskSize);
    const ctx = canvas?.getContext('2d');
    if (ctx) {
      ctx.fillStyle = cfg.neutral;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    const packed = canvas ? texture(canvas, false) : markShared(new THREE.Texture());
    const map = markShared(new THREE.Texture());
    map.repeat.x = packed.repeat.x = 1 / count;
    if (cfg.deck) {
      if (arrival) map.repeat.set(...arrival.spanM.map(m => FABRICS.floor.tileM / m));
      else map.repeat.setScalar(1 / cfg.deck.tiles);
      packed.repeat.copy(map.repeat);
    }
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = FABRICS.anisotropy;
    const url = new URL('../../../assets/img/' + cfg.image, import.meta.url);
    map.name = cfg.image;
    if (ctx && cfg.deck) {
      map.image = canvasOf(width, cfg.maskSize);
      deckArt(map.image.getContext('2d'), ctx, cfg, detailed);
      map.needsUpdate = true;
      packed.needsUpdate = true;
    } else if (ctx && typeof Image !== 'undefined') {
      const image = new Image();
      image.onload = function () {
        map.image = wallStrip(image, cfg);
        wallChannels(ctx, cfg);
        map.needsUpdate = true;
        packed.needsUpdate = true;
      };
      image.onerror = function () {
        console.error('[fabrics] ' + url.href);
        const base = canvasOf(1, 1);
        const fill = base.getContext('2d');
        fill.fillStyle = cfg.fallback;
        fill.fillRect(0, 0, 1, 1);
        map.image = base;
        map.needsUpdate = true;
      };
      image.src = url.href;
    }
    return { map, bumpMap: packed, roughnessMap: packed, metalnessMap: packed };
  });
}

/* ── кеши: одна текстура и один материал на палитру ───────────────────── */
const textureSets = new Map();
const materialSets = new Map();

function textureSet(id, make) {
  let set = textureSets.get(id);
  if (!set) { set = make(); textureSets.set(id, set); }
  return set;
}
function materialOf(id, make) {
  let m = materialSets.get(id);
  if (!m) { m = markShared(make()); materialSets.set(id, m); }
  return m;
}

// Периодическая интерполяция: последняя ячейка переходит в первую без шва.
function variationLayer(next, cells) {
  const grid = Float32Array.from({ length: cells * cells }, next);
  return (u, v) => {
    const x = u * cells, y = v * cells;
    const i = Math.floor(x), j = Math.floor(y);
    const a = THREE.MathUtils.smoothstep(x - i, 0, 1);
    const b = THREE.MathUtils.smoothstep(y - j, 0, 1);
    const row = j * cells, below = ((j + 1) % cells) * cells, right = (i + 1) % cells;
    return (1 - b) * ((1 - a) * grid[row + i] + a * grid[row + right])
      + b * ((1 - a) * grid[below + i] + a * grid[below + right]);
  };
}

function variationMap() {
  const { size, seed, tiles, platesPerTile, layers } = FABRICS.floor.surface.variation;
  const next = random(seed);
  const noise = layers.map(([cells]) => variationLayer(next, cells));
  const tone = variationLayer(next, tiles * 2);
  const count = tiles * platesPerTile;
  const plates = Float32Array.from({ length: count * count }, next);
  const bytes = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size, v = (y + 0.5) / size;
      const i = (y * size + x) * 4;
      let wet = 0;
      for (let k = 0; k < noise.length; k++) wet += layers[k][1] * noise[k](u, v);
      bytes[i] = 255 * wet;
      bytes[i + 1] = 255 * tone(u, v);
      bytes[i + 2] = 255 * plates[Math.floor(v * count) * count + Math.floor(u * count)];
      bytes[i + 3] = 255 * next();
    }
  }
  const map = new THREE.DataTexture(new Uint8Array(bytes.buffer), size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return markShared(map);
}

// Observe the existing shared texture requests, not new copies or GPU fences.
const finishLoadRecords=new WeakMap(),panelLoadRecords=new WeakMap();
function trackedFinishTexture(url,onLoad){
  const record={id:url,status:'pending'};
  const texture=markShared(new THREE.TextureLoader().load(url,()=>{
    record.status='ready';onLoad?.();
  },undefined,()=>{record.status='failed';}));
  finishLoadRecords.set(texture,record);
  return texture;
}
export function criticalPanelTextureRecords(material){return panelLoadRecords.get(material)||[];}

function finishTexture(id, repeat = 1) {
  return textureSet('finish:' + id + ':' + repeat, () => {
    const url = new URL('../../../assets/img/r7-' + id + '.webp', import.meta.url);
    const t = trackedFinishTexture(url.href);
    t.name = id;
    if (id.endsWith('-color')) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.setScalar(repeat);
    t.anisotropy = FABRICS.anisotropy;
    return t;
  });
}

export function profileFinish(kind, tileM = MATS.architecture.finish.tileM, colorMap = null) {
  if (typeof document === 'undefined' || !document.createElementNS) return {};
  const spec = FABRICS.pbr[kind];
  const repeat = tileM / spec.tileM;
  const arm = finishTexture(kind + '-arm', repeat);
  return {
    map: colorMap ?? finishTexture(kind + '-color', repeat),
    normalMap: finishTexture(kind + '-normal', repeat),
    normalScale: new THREE.Vector2(spec.normal, spec.normal),
    roughness: spec.roughness ?? 1, metalness: 1, roughnessMap: arm, metalnessMap: arm,
    envMapIntensity: spec.envMapIntensity ?? 1
  };
}

// Шкаф приёмной. UV из GLB уже в метрах. Второй канал привязан к граням
// в локальных координатах до слияния, поэтому следы на створке движутся с ней.
const lockerFinish = FABRICS.arrivalLocker;
const lockerShape = MATS.architecture.shell.service.locker;

function lockerAtlas(light) {
  const { tilePx: n, seed, scratches, amber, cyan, indicatorM, wallCenterM, wallHeightM } = lockerFinish;
  const canvas = canvasOf(2*n, 2*n);
  const g = canvas.getContext('2d');
  const next = random(seed);
  // Четверти: полки и мелкие детали, стенки, фасад, оборот двери.
  for (let tile = 0; tile < 4; tile++) {
    g.save();
    g.translate((tile%2)*n, Math.floor(tile/2)*n);
    g.beginPath();
    g.rect(0, 0, n, n);
    g.clip();
    g.fillStyle = light ? '#000' : '#eee';
    g.fillRect(0, 0, n, n);
    if (light) {
      if (tile === 1) {
        const wash = g.createLinearGradient(0, 0, 0, n*.23);
        wash.addColorStop(0, cyan);
        wash.addColorStop(1, '#000');
        g.fillStyle = wash;
        g.fillRect(0, 0, n, n);
      } else if (tile === 2) {
        const x = n * indicatorM[0] / (2*lockerShape.door.centerM);
        const y = n * (.5 - indicatorM[1] / lockerShape.door.sealSpanM[1]);
        const glow = g.createRadialGradient(x,y,0,x,y,n*.16);
        glow.addColorStop(0, amber);
        glow.addColorStop(.38, rgba(amber,.35));
        glow.addColorStop(1, rgba(amber,0));
        g.fillStyle = glow;
        g.fillRect(0, 0, n, n);
      }
    } else {
      for (const axis of [[n,0],[0,n]]) {
        const edge = g.createLinearGradient(0,0,...axis);
        const shade = tile === 1 ? .72 : .42;
        for (const [p,a] of [[0,shade],[.09,0],[.91,0],[1,shade]]) edge.addColorStop(p,rgba('#161919',a));
        g.fillStyle = edge;
        g.fillRect(0,0,n,n);
      }
      if (tile === 1) for (const h of lockerShape.shelvesM) {
        const y = n*(.5 - (h-wallCenterM)/wallHeightM);
        const joint = g.createLinearGradient(0,y-n*.03,0,y+n*.08);
        joint.addColorStop(0,'transparent');
        joint.addColorStop(.28,'rgba(0,0,0,.82)');
        joint.addColorStop(1,'transparent');
        g.fillStyle = joint;
        g.fillRect(0,0,n,n);
      }
      for (let i=0; i<scratches; i++) {
        const x = next()*n, y = next()*n;
        g.strokeStyle = i%3 ? 'rgba(36,29,19,.23)' : 'rgba(255,255,246,.62)';
        g.beginPath();
        g.moveTo(x,y);
        g.lineTo(x+n*(next()-.5)*.14,y+n*(next()-.5)*.034);
        g.stroke();
      }
    }
    g.restore();
  }
  const map = markShared(new THREE.CanvasTexture(canvas));
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.channel = 1;
  return map;
}

function lockerUV(mesh, door) {
  const geo = mesh.geometry = mesh.geometry.clone();
  geo.computeBoundingBox();
  const { min } = geo.boundingBox;
  const size = geo.boundingBox.getSize(new THREE.Vector3());
  const { position, normal } = geo.attributes;
  const uv = new THREE.BufferAttribute(new Float32Array(position.count*2), 2);
  const point = new THREE.Vector3();
  const tall = size.y >= lockerShape.door.sealSpanM[1];
  for (let i=0; i<position.count; i++) {
    point.fromBufferAttribute(position,i).sub(min).divide(size);
    const tile = !tall ? 0 : !door ? 1 : normal.getZ(i)>0 ? 2 : 3;
    const u = size.x >= size.z ? point.x : point.z;
    const v = size.y > Math.min(size.z,size.x) ? 1-point.y : point.z;
    // Отступ от соседних четвертей при фильтрации.
    uv.setXY(i, (tile%2 + .01 + .98*u)/2, (Math.floor(tile/2) + .01 + .98*v)/2);
  }
  geo.setAttribute('uv1',uv);
}

export function finishArrivalLocker(root) {
  const pivot = root.getObjectByName('LockerDoorPivot');
  root.traverse(mesh => {
    if (!mesh.isMesh || !mesh.material.isMeshStandardMaterial) return;
    // У девяти слотов restraint-bench-locker нет имён. Исходные коэффициенты
    // металличности однозначны для перечисленных покрытий. Лампы и декаль остаются.
    const key = mesh.material.metalness;
    const spec = lockerFinish.slots[key];
    if (!spec) return;
    const { finish, ...pbr } = spec;
    if (finish === 'paint') lockerUV(mesh, mesh.parent === pivot);
    mesh.material = materialOf('arrivalLocker:' + key, () => {
      const wear = finish === 'paint' && typeof document !== 'undefined' && document.createElementNS
        ? textureSet('locker:wear', () => lockerAtlas(false)) : null;
      const maps = profileFinish(finish, 1, wear);
      if (wear) {
        maps.emissiveMap = textureSet('locker:light', () => lockerAtlas(true));
        maps.emissive = 0xffffff;
        maps.emissiveIntensity = lockerFinish.spill;
      }
      return new THREE.MeshStandardMaterial({ ...maps, ...pbr });
    });
  });
}

// Ключ отделки ограничен каталогом. Общие карты остаются в textureSets,
// а материал палубы, стекло, модели и реквизит не меняют своих параметров.
function shellFinish(palette, role) {
  return MATS.architecture.moduleFinishes?.[palette.shellFinish]?.[role];
}
function shellKey(palette, finish) {
  return paletteKey(palette) + (finish ? ':shell:' + palette.shellFinish : '');
}
function coated(options, finish) {
  if (!finish) return options;
  return { ...options, color: finish.color ?? options.color,
    roughness: finish.roughness ?? options.roughness, metalness: finish.metalness ?? options.metalness };
}
function panelMaterial(section, options, detailed = false, finish) {
  const material = new THREE.MeshStandardMaterial(coated(options, finish));
  const lining = finish?.lining;
  const cfg = FABRICS[section].surface;
  const floor = section === 'floor';
  const kind = floor ? 'steel' : 'paint';
  const scan = detailed && typeof document !== 'undefined' && document.createElementNS && FABRICS.pbr[kind];
  const arrival = scan && floor && cfg.deck.arrival;
  const bake = arrival && textureSet('bake:' + arrival.bake, () => {
    const url = new URL('../../../assets/' + arrival.bake, import.meta.url);
    const ready = { value: 0 };
    const atlas = trackedFinishTexture(url.href, () => { ready.value = 1; });
    atlas.name = arrival.bake;
    return { atlas, ready };
  });
  const maps = scan && {
    finishColor: finishTexture(kind + '-color'), finishArm: finishTexture(kind + '-arm'),
    finishNormal: finishTexture(kind + '-normal'), finishHeight: finishTexture(kind + '-height'),
    finishGrime: finishTexture('grime')
  };
  if(scan){
    const textures=[...Object.values(maps),...(bake?[bake.atlas]:[])];
    panelLoadRecords.set(material,textures.map(texture=>finishLoadRecords.get(texture)).filter(Boolean));
  }
  const variation = textureSet('panelVariation', variationMap);
  const period = FABRICS.floor.surface.variation.tiles;
  if (floor) material.userData.deckRelief = { value: cfg.deck.recessM / (cfg.deck.tiles * FABRICS.floor.tileM) };
  if (!lining) material.userData.r7Metal = true;
  material.customProgramCacheKey = () => 'r7-panel-' + section + (scan ? '-pbr' : '')
    + (lining ? '-woven' : finish ? '-coated' : '');
  material.onBeforeCompile = shader => {
    if (bake) {
      shader.uniforms.deckBake = { value: bake.atlas };
      shader.uniforms.deckReady = bake.ready;
      shader.uniforms.deckWarm = { value: new THREE.Vector3(...arrival.warm) };
      shader.uniforms.deckCool = { value: new THREE.Vector3(...arrival.cool) };
    }
    if (scan) {
      for (const [name, value] of Object.entries(maps)) shader.uniforms[name] = { value };
      shader.uniforms.finishParams = { value: new THREE.Vector4(
        scan.normal, scan.reliefM / scan.tileM, scan.heightMid, scan.meanLinear
      ) };
    }
    shader.uniforms.panelVariation = { value: variation };
    if (floor) shader.uniforms.deckRelief = material.userData.deckRelief;
    shader.uniforms.panelParams = { value: new THREE.Vector4(
      cfg.filmHeight, cfg.rimMetal,
      finish?.wetPolish ?? cfg.wetPolish, cfg.toneRange
    ) };
    if (finish) shader.uniforms.seamWear = { value: finish.wear };
    if (lining) {
      shader.uniforms.lining = { value: new THREE.Vector4(
        lining.bottomM, lining.topM, lining.pitchM, lining.strength) };
      shader.uniforms.liningColor = { value: new THREE.Color(lining.color) };
    }
    // У стен UV начинаются заново на каждом отрезке. Проекция на плоскость
    // стены сохраняет непрерывность плёнки и после объединения геометрии.
    shader.vertexShader = 'varying vec2 vPanelUv;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', `#include <project_vertex>
      vec3 panelPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vPanelUv = ${floor ? 'uv' : 'vec2(panelPos.x + panelPos.z, panelPos.y) / ' + FABRICS.wall.tileM[0].toFixed(4)}
        / ${period.toFixed(4)};`);
    // Все три служебные карты разделяют RGB и UV. Одна выборка для G/B
    // оставляет бюджет второй выборки под плёнку. Bump остаётся штатным.
    shader.fragmentShader = `varying vec2 vPanelUv;
      ${bake ? 'uniform sampler2D deckBake; uniform float deckReady; uniform vec3 deckWarm, deckCool;' : ''}
      ${scan ? 'uniform sampler2D finishColor, finishNormal, finishArm, finishHeight, finishGrime; uniform vec4 finishParams;' : ''}
      uniform sampler2D panelVariation;
      ${floor ? 'uniform float deckRelief;' : ''}
      uniform vec4 panelParams;
      ${finish ? 'uniform float seamWear;' : ''}
      ${lining ? 'uniform vec4 lining; uniform vec3 liningColor;' : ''}
    ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      vec3 coating = texture2D(roughnessMap, vRoughnessMapUv).rgb;
      vec4 field = texture2D(panelVariation, vPanelUv);
      float plate = field.g;
      float flatPaint = smoothstep(panelParams.x * 0.65, panelParams.x, coating.r);
      ${floor ? `
      // Смещаем дно канавки под неподвижной губкой. При уменьшении до
      // субпиксельных размеров остаётся фильтрованное затенение канавки.
      vec3 deckEye = inverseTransformDirection(isOrthographic ? vec3(0., 0., 1.) : normalize(vViewPosition), viewMatrix);
      float closeDetail = 1.0 - smoothstep(0.0008, 0.0022, length(fwidth(vRoughnessMapUv)));
      vec2 recessUv = vRoughnessMapUv - vec2(deckEye.x, -deckEye.z)
        * deckRelief * closeDetail / max(0.36, deckEye.y);
      vec3 recess = texture2D(roughnessMap, recessUv).rgb;
      float cavity = (1.0 - flatPaint) * (0.50 + 0.45 * max(0.0, recess.r - coating.r));
      diffuseColor.rgb *= 1.0 - cavity;
      ` : `
      diffuseColor.rgb *= mix(0.64, 1.0, flatPaint);
      diffuseColor.rgb *= mix(vec3(0.83,0.78,0.70),vec3(1.0),1.0 - smoothstep(0.70,0.90,coating.g));
      `}
      float rim = smoothstep(panelParams.y * 0.88, panelParams.y, coating.b);
      // На полу плёнка остаётся вдоль заполированных колей. Шум
      // модулирует толщину, но сам по себе не создаёт луж на сухом металле.
      float film = ${floor
        ? `(1.0 - smoothstep(0.41, 0.72, coating.g)) * (0.46 + field.r * 0.54)`
        : `smoothstep(0.425, 0.625, field.r + (field.a - 0.5) * 0.09)`}
        * flatPaint * (1.0 - rim);
      diffuseColor.rgb *= 1.0 + panelParams.w * (plate - 0.5) * flatPaint;
      diffuseColor.rgb *= mix(vec3(1.0), ${floor ? 'vec3(0.91, 0.94, 0.97)' : 'vec3(0.78, 0.83, 0.86)'}, film);
      float roughnessFactor = max(0.24, roughness * coating.g - panelParams.z * film);
      float metalnessFactor = metalness * coating.b;
      ${finish ? `
      // Dirt collects in recessed joints. Exposed edges stay polished.
      float worn = seamWear * (1.0 - flatPaint) * (0.5 + 0.5 * field.a);
      diffuseColor.rgb *= 1.0 - worn;
      roughnessFactor = mix(roughnessFactor, 1.0, worn);
      metalnessFactor *= 1.0 - worn;
      ` : ''}
      ${lining ? `
      // Wall-local height, continuous warp/weft across adjacent panels.
      float heightM = vMapUv.y * ${FABRICS.wall.tileM[1].toFixed(4)};
      vec2 threads = vPanelUv * ${(FABRICS.wall.tileM[0] * period).toFixed(4)} / lining.z;
      vec2 footprint = fwidth(threads);
      float edgeM = max(fwidth(heightM), lining.z);
      float inset = smoothstep(0.0, edgeM, min(heightM - lining.x, lining.y - heightM))
        * flatPaint * (1.0 - rim) * lining.w;
      float weave = sin(threads.x * PI2) * sin(threads.y * PI2)
        * (1.0 - smoothstep(0.25, 0.5, max(footprint.x, footprint.y)));
      diffuseColor.rgb *= mix(vec3(1.0), liningColor * (1.0 + 0.12 * weave), inset);
      roughnessFactor = mix(roughnessFactor, 0.96, inset);
      metalnessFactor *= 1.0 - inset;
      ` : ''}
      ${scan ? `
      vec2 metres = vPanelUv * ${((floor ? FABRICS.floor.tileM : FABRICS.wall.tileM[0]) * period).toFixed(4)};
      vec2 surfaceUv = metres / ${scan.tileM.toFixed(4)};
      vec2 dxUV = dFdx(surfaceUv), dyUV = dFdy(surfaceUv);
      vec3 dxP = dFdx(-vViewPosition), dyP = dFdy(-vViewPosition);
      vec3 N = normalize(cross(dxP, dyP));
      vec3 A = cross(dyP, N), B = cross(N, dxP);
      vec3 T = A * dxUV.x + B * dyUV.x;
      vec3 V = A * dxUV.y + B * dyUV.y;
      float scaleUV = inversesqrt(max(1e-18, max(dot(T,T), dot(V,V))));
      T *= scaleUV;
      V *= scaleUV;
      // Геометрия канавок и кромок остаётся на месте, смещается только фактура.
      float relief = 1.0 - smoothstep(0.006, 0.014, length(fwidth(metres)));
      if (relief > 0.0) {
        vec3 eyeDir = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
        float dz = texture2D(finishHeight, surfaceUv).r - finishParams.z;
        surfaceUv += vec2(dot(T, eyeDir), dot(V, eyeDir)) * dz * finishParams.y
          * relief * flatPaint / max(0.42, dot(N,eyeDir));
      }
      vec3 arm = texture2D(finishArm, surfaceUv).rgb;
      vec3 base = texture2D(finishColor, surfaceUv).rgb;
      vec2 micro = texture2D(finishNormal, surfaceUv).xy * 2.0 - 1.0;
      // Косое направление следов очистки не совпадает с шагом стальных листов.
      vec2 wipeUv = mat2(0.94, 0.342, -0.342, 0.94) * metres;
      float dirt = texture2D(finishGrime, wipeUv / ${FABRICS.pbr.grimeM.toFixed(4)}).r
        * ${(scan.dirtStrength ?? 1).toFixed(4)};
      float skin = flatPaint * (1.0 - rim);
      ${floor ? `
      film *= 1.0 - smoothstep(0.08,0.55,dirt) * 0.42;
      micro.y *= 0.81 - 0.45 * film;
      ` : `
      float skirt = 1.0 - smoothstep(0.0, 0.52, metres.y);
      dirt = min(1.0, dirt * (0.72 + skirt) + skirt * 0.19);
      film *= 0.26;
      diffuseColor.rgb *= 1.0 - skirt * 0.18 * skin;
      `}
      diffuseColor.rgb *= mix(vec3(1.), clamp(base / finishParams.w, 0.38, 1.9), 0.78 * skin);
      diffuseColor.rgb *= arm.r * (1.0 - dirt * 0.32);
      roughnessFactor = mix(roughnessFactor, clamp(arm.g + dirt * 0.23
        + (coating.g - 0.5) * 0.31 - film * ${(scan.filmPolish ?? 0.18).toFixed(4)}, 0.20, 0.86), skin * 0.84);
      // Под порошковым покрытием металл виден только на оголённых кромках.
      metalnessFactor = mix(metalnessFactor, ${floor ? 'arm.b * 0.84' : '0.0'}, skin) * (1.0 - dirt * 0.50);
      ` : ''}
    `).replace('#include <metalnessmap_fragment>', '');
    if (scan) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      normal = normalize(normal + (T * micro.x + V * micro.y) * finishParams.x * skin);
    `);
    if (bake) shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      // Полировка задаёт русло. Кромка лужи следует неоднородностям стали,
      // а сглаживание нормалей и снижение шероховатости совпадают с отражением.
      vec2 waterUv = metres * vec2(0.19, 0.11);
      float moisture = texture2D(panelVariation, waterUv).r + (field.a - 0.5) * 0.14;
      float level = moisture + film * 0.48 - dirt * 0.15;
      float pool = smoothstep(${arrival.wetThreshold.toFixed(4)}, ${(arrival.wetThreshold + arrival.wetRange).toFixed(4)}, level)
        * smoothstep(0.0,0.73,film) * skin;
      film = mix(film, pool, 0.56);
      micro *= 1.0 - pool * 0.68;
      roughnessFactor = mix(max(roughnessFactor,0.35),${arrival.wetRoughness.toFixed(4)},pool);
      diffuseColor.rgb *= mix(vec3(.74,.82,.88),vec3(.63,.73,.82),pool);
      #include <normal_fragment_maps>
    `).replace('#include <lights_fragment_end>', `
      #include <lights_fragment_end>
      // Убираем широкую засветку от ключевого прожектора. У цветных
      // плафонов и подсветки шлюза остаётся больший запас яркости.
      vec3 directDeck = reflectedLight.directSpecular;
      float peakDeck = max(directDeck.r,max(directDeck.g,directDeck.b));
      float chromaDeck = 1.0-min(directDeck.r,min(directDeck.g,directDeck.b))/max(peakDeck,1e-5);
      float limitDeck = mix(${arrival.keyShoulder.toFixed(4)},${arrival.accentShoulder.toFixed(4)},smoothstep(.44,.84,chromaDeck));
      reflectedLight.directSpecular *= limitDeck / (limitDeck + peakDeck);
      // R — видимость полусферы, GB — раздельные группы источников Cycles.
      vec3 indirectDeck = texture2D(deckBake,vMapUv).rgb;
      float visibility = mix(1.0, indirectDeck.r, deckReady * ${arrival.ao.toFixed(4)});
      reflectedLight.indirectDiffuse *= visibility;
      reflectedLight.indirectSpecular *= visibility;
      reflectedLight.indirectDiffuse += diffuseColor.rgb * deckReady *
        (deckWarm * indirectDeck.g + deckCool * indirectDeck.b);
    `);
    if (floor) material.userData.bindFloorReflection?.(shader);
  };
  return material;
}

export function floorMaterial(palette, detailed = false) {
  const finish = !detailed && shellFinish(palette, 'floor');
  const key = shellKey(palette, finish) + (detailed ? ':pbr' : '');
  return materialOf('floor:' + key, () => {
    const M = FABRICS.floor.material;
    return panelMaterial('floor', {
      ...M, ...surfaceMaps('floor', detailed),
      envMapIntensity: reflectIntensity(M, null, 'floor'),
      vertexColors: true
    }, detailed, finish);
  });
}

export function wallMaterial(palette) {
  const key = paletteKey(palette);
  return materialOf('wall:' + key, () => {
    const M = FABRICS.wall.material;
    return panelMaterial('wall', {
      ...M, ...surfaceMaps('wall'),
      envMapIntensity: reflectIntensity(M, null, 'wall')
    });
  });
}

/* ── типы стен: поле style объекта ──────────────────────────────────────
   Записи — fabrics.wall.styles файла assets/data/textures.json: толщина,
   имя процедурной текстуры (wall — панели, grate — решётка) и параметры
   поверхности. Ключи с «_» — пояснения файла, типом стены не считаются.
   Имя типа — данные, а не код: незнакомый style приводит к styleDefault, а
   сколько типов есть, решает файл. */
const WALL_STYLE_TABLE = (function () {
  const src = FABRICS.wall.styles && typeof FABRICS.wall.styles === 'object' ? FABRICS.wall.styles : {};
  const out = {};
  for (const key of Object.keys(src)) {
    if (key.startsWith('_')) continue;
    const def = src[key];
    if (def && typeof def === 'object' && !Array.isArray(def)) out[key] = Object.assign({ id: key }, def);
  }
  return out;
})();
const WALL_STYLE_KEYS = Object.keys(WALL_STYLE_TABLE);
/* тип стены по умолчанию — styleDefault файла; его нет — первый тип таблицы */
export const WALL_STYLE_DEFAULT = WALL_STYLE_KEYS.indexOf(FABRICS.wall.styleDefault) >= 0
  ? FABRICS.wall.styleDefault
  : (WALL_STYLE_KEYS[0] || '');

/** Есть ли такой тип стены в данных. */
export function hasWallStyle(style) {
  return typeof style === 'string' && Object.prototype.hasOwnProperty.call(WALL_STYLE_TABLE, style.trim());
}

/** Запись типа стены из данных: { id, thicknessM, texture, material, ribs } либо
 *  null — типа нет вовсе (таблица пуста). Незнакомое имя — styleDefault. */
export function wallStyleDef(style) {
  const id = hasWallStyle(style) ? style.trim() : WALL_STYLE_DEFAULT;
  return id === '' ? null : WALL_STYLE_TABLE[id];
}

/* поверхность настила решётки: прорези по сетке, тень внутрь, светлая кромка */
function grateTextures(pal) {
  const T = FABRICS.wall.grate;
  const S = T.size;
  const map = canvasOf(S, S), g = map.getContext('2d');
  const bump = canvasOf(S, S), bg = bump.getContext('2d');
  const next = random(T.seed);
  const colorOf = function (name) { return name === 'rust' ? (RUST || pal.grime) : pal[name]; };

  g.fillStyle = shade(pal[T.base.color], T.base.shade);
  g.fillRect(0, 0, S, S);
  bg.fillStyle = T.canvases.bumpBase;
  bg.fillRect(0, 0, S, S);
  speckle(g, S, S, T.speckle, colorOf, next);

  const SL = T.slots;
  for (let y = SL.insetPx; y + SL.hPx <= S; y += SL.stepY) {
    for (let x = SL.insetPx; x + SL.wPx <= S; x += SL.stepX) {
      roundRect(g, x, y, SL.wPx, SL.hPx, SL.radiusPx);
      g.fillStyle = rgba(FABRICS.overlay.shadow, SL.darkAlpha);
      g.fill();
      g.strokeStyle = tone(pal.metal, SL.hiShade, SL.hiAlpha);
      g.lineWidth = SL.edgePx;
      g.stroke();
      roundRect(bg, x, y, SL.wPx, SL.hPx, SL.radiusPx);
      bg.fillStyle = SL.bump;
      bg.fill();
    }
  }

  /* рамка по краю полотна: решётка в стальной обвязке */
  const F = T.frame;
  const frame = function (x, y, w, h) {
    g.fillStyle = tone(pal[F.color], F.shade, F.alpha);
    g.fillRect(x, y, w, h);
    bg.fillStyle = F.bump;
    bg.fillRect(x, y, w, h);
  };
  frame(0, 0, S, F.px);
  frame(0, S - F.px, S, F.px);
  frame(0, 0, F.px, S);
  frame(S - F.px, 0, F.px, S);

  /* ржавчина и царапины — как у панельной стены */
  speckle(g, S, S, T.wear.rust, colorOf, next);
  const SK = T.wear.scratches;
  for (let i = 0; i < SK.count; i++) {
    const x = next() * S, y = next() * S, l = SK.lenMin + next() * (SK.lenMax - SK.lenMin);
    g.save();
    g.translate(x, y);
    g.rotate((next() - 0.5) * SK.angleSpread);
    g.fillStyle = tone(pal.metal, SK.shade, SK.aMin + next() * (SK.aMax - SK.aMin));
    g.fillRect(0, 0, l, SK.hMin + next() * (SK.hMax - SK.hMin));
    g.restore();
  }

  return { map: texture(map), bump: texture(bump, false) };
}

/* прорезь решётки: скруглённый прямоугольник — путь контекста без заливки */
function roundRect(g, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/* Поверхность полотна стены по её типу: цвет — литерал данных или запись
 * assets/data/materials.json (source), прочие поля — свойства three.
 * Прозрачный тип (в данных есть opacity) собирается MeshPhysicalMaterial с
 * transparent: true и transmission из данных — у стекла это 0, то есть простая
 * прозрачность без дорогого физического преломления (мобильный кадр).
 * Кеш — на тип и палитру, как у прочих материалов фабрик. */
export function wallStyleMaterial(palette, style, detailed = false) {
  const def = wallStyleDef(style);
  if (!def) return wallMaterial(palette);
  const finish = !detailed && def.id === FABRICS.wall.styleDefault && shellFinish(palette, 'wall');
  const key = shellKey(palette, finish) + (detailed ? ':pbr' : '');
  const id = 'wallStyle:' + def.id + ':' + key;
  return materialOf(id, function () {
    const spec = def.material && typeof def.material === 'object' ? def.material : {};
    const src = (spec.source && SOURCES[spec.source]) || {};
    const color = typeof spec.color === 'string' ? spec.color : (src.color || FABRICS.wall.material.color);
    const options = {
      color: new THREE.Color(color),
      roughness: firstDefined(spec.roughness, src.roughness, DEFAULTS.roughness),
      metalness: firstDefined(spec.metalness, src.metalness, DEFAULTS.metalness),
      envMapIntensity: reflectIntensity(spec, src, 'wall')
    };
    if (def.texture === 'wall') {
      Object.assign(options, surfaceMaps('wall'));
      options.bumpScale = spec.bumpScale ?? FABRICS.wall.material.bumpScale;
    } else if (def.texture === 'grate') {
      const t = textureSet(id, () => grateTextures(palette));
      options.map = t.map;
      options.bumpMap = t.bump;
      options.bumpScale = spec.bumpScale;
    }
    if (spec.opacity !== undefined) {
      options.transparent = true;
      options.opacity = spec.opacity;
      if (spec.depthWrite !== undefined) options.depthWrite = spec.depthWrite;
      if (spec.transmission !== undefined) options.transmission = spec.transmission;
      return new THREE.MeshPhysicalMaterial(options);
    }
    return def.texture === 'wall' ? panelMaterial('wall', options, detailed, finish) : new THREE.MeshStandardMaterial(options);
  });
}

/* вспомогательные детали: параметры — из materials.json, цвет — из палитры.
   Ключ палитры проверяет paletteColor (на опечатке он бросает), но бросать
   наружу нельзя: деталь без цвета не повод не собрать комнату. Опечатка даёт
   серый из умолчаний и одно предупреждение на ключ — молчаливого чёрного
   (shade(undefined) = #000000) больше нет. */
const missingColors = new Set();
function auxColor(role, spec, palette) {
  try {
    return paletteColor(palette, spec.palette, spec.shade);
  } catch (err) {
    if (!missingColors.has(spec.palette)) {
      missingColors.add(spec.palette);
      console.warn('[fabrics] деталь «' + role + '»: ' + (err.message || err)
        + ' — взят ' + DEFAULTS.fallbackColor);
    }
    return DEFAULTS.fallbackColor;
  }
}

function auxMaterial(role, spec, palette, type) {
  const finish = role === 'floorAccent' ? shellFinish(palette, 'marking')
    : role === 'wallTrim' || role === 'floorFrame' ? shellFinish(palette, 'trim') : null;
  const key = shellKey(palette, finish);
  return materialOf(role + ':' + key, function () {
    const src = SOURCES[spec.source] || {};
    return new THREE.MeshStandardMaterial(coated({
      color: new THREE.Color(auxColor(role, spec, palette)),
      roughness: src.roughness !== undefined ? src.roughness : DEFAULTS.roughness,
      metalness: src.metalness !== undefined ? src.metalness : DEFAULTS.metalness,
      envMapIntensity: reflectIntensity(spec, src, type)
    }, finish));
  });
}

export function floorFrameMaterial(palette) { return auxMaterial('floorFrame', FABRICS.floor.frameMaterial, palette, 'floor'); }
export function floorAccentMaterial(palette) { return auxMaterial('floorAccent', FABRICS.floor.accentMaterial, palette, 'floor'); }
export function wallEdgeMaterial(palette) { return auxMaterial('wallEdge', FABRICS.wall.edge, palette, 'wall'); }
export function wallTrimMaterial(palette) { return auxMaterial('wallTrim', FABRICS.wall.trim, palette, 'wall'); }
export function wallPlinthMaterial(palette) { return auxMaterial('wallPlinth', FABRICS.wall.plinth, palette, 'wall'); }

/* ══ ПРОПСЫ: терминал, шкаф, ящик, дверь, лампа ═══════════════════════════
   Рецепт из tools/style-stand.html. Текстуры и материалы кешируются по
   палитре, как у пола и стены. За пределами CanvasTexture в DOM не ходим.
   ══════════════════════════════════════════════════════════════════════ */

/* ── подмена готовыми моделями (GLB) ────────────────────────────────────
   Точка расширения фабрик пропсов: загрузчик кладёт шаблон через
   registerGlb(kind, object3d), фабрики первым делом спрашивают tryGlb(kind).
   Требования к модели: метры, низ на y = 0, центр по (0,0). Пока моделей
   нет — заглушка отдаёт null, и фабрика строит примитивами. */
const glbTemplates = new Map();

export function registerGlb(kind, template) {
  if (template && template.isObject3D) { markGlbTemplate(template); glbTemplates.set(kind, template); }
  else glbTemplates.delete(kind);
}

/* Ресурсы шаблона модели общие: клон делит с ним геометрию и материалы
   (tryGlb → clone, ./glb.js: template.scene.clone), поэтому при смене комнаты
   они не освобождаются. */
export function markGlbTemplate(template) {
  if (!template || typeof template.traverse !== 'function') return template;
  function keep(material) {
    if (!material) return;
    markShared(material);
    for (const field of TEXTURE_FIELDS) markShared(material[field]);
  }
  template.traverse(function (node) {
    if (!node || !node.isMesh) return;
    markShared(node.geometry);
    if (Array.isArray(node.material)) node.material.forEach(keep);
    else keep(node.material);
  });
  return template;
}

export function tryGlb(kind) {
  const template = glbTemplates.get(kind);
  if (!template) return null;
  /* клон с учётом скелета: скиннед-модель (../skinned.js) копируется через
     cloneSkinned, иначе две копии делили бы один скелет и двигались синхронно */
  const copy = cloneModel(kind, template);
  if (!copy) return null;
  copy.name = kind;
  return copy;
}

function firstDefined() {
  for (let i = 0; i < arguments.length; i++) {
    const v = arguments[i];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

function paletteColor(palette, name, k) {
  const hex = palette[name];
  if (typeof hex !== 'string' || hex === '') throw new Error('[fabrics] в палитре нет цвета «' + name + '»');
  return shade(hex, k === undefined ? 1 : k);
}

/* цвет по токену: имя ключа палитры, «rust», «base» или { of, k }, { color } */
function propColorOf(palette, base) {
  const ofToken = function (name) {
    if (name === 'base') {
      if (typeof base !== 'string') throw new Error('[fabrics] токен «base» без базового цвета');
      return base;
    }
    if (name === 'rust') return RUST || palette.grime;
    return paletteColor(palette, name);
  };
  return function (color) {
    if (typeof color === 'string') return ofToken(color);
    if (color && color.of !== undefined) return shade(ofToken(color.of), color.k === undefined ? 1 : color.k);
    if (color && color.color !== undefined) return color.color;
    throw new Error('[fabrics] непонятный цвет пропса: ' + JSON.stringify(color));
  };
}

/* ── ящик: прорезиненный корпус, накладки, маркировка ─────────────────── */
function crateSet(palette) {
  const T = FABRICS.props.textures.crate;
  const S = T.size;
  const canvas = canvasOf(S, S), g = canvas.getContext('2d');
  const bumpCanvas = canvasOf(S, S), bg = bumpCanvas.getContext('2d');
  const next = random(T.seed);
  const shadow = FABRICS.overlay.shadow, light = FABRICS.overlay.light;
  const base = (SOURCES[T.base.source] || {}).color || palette.grime;
  const colorOf = propColorOf(palette, base);

  g.fillStyle = base;
  g.fillRect(0, 0, S, S);
  bg.fillStyle = T.canvases.bumpBase;
  bg.fillRect(0, 0, S, S);
  speckle(g, S, S, T.speckle, colorOf, next);

  /* рифление резины */
  const R = T.ribs;
  for (let y = 0; y < S; y += R.stepPx) {
    g.fillStyle = rgba(shadow, R.darkAlpha);
    g.fillRect(0, y, S, R.darkPx);
    g.fillStyle = rgba(light, R.hiAlpha);
    g.fillRect(0, y + R.hiPx, S, R.hiHeightPx);
  }

  /* металлические накладки по краям и заклёпки в них */
  const P = T.pads;
  g.fillStyle = rgba(colorOf(P.color), P.alpha);
  g.fillRect(0, 0, S, P.px); g.fillRect(0, S - P.px, S, P.px);
  g.fillRect(0, 0, P.px, S); g.fillRect(S - P.px, 0, P.px, S);
  bg.fillStyle = P.bump;
  bg.fillRect(0, 0, S, P.px); bg.fillRect(0, S - P.px, S, P.px);
  bg.fillRect(0, 0, P.px, S); bg.fillRect(S - P.px, 0, P.px, S);
  for (let x = P.px * P.holeStartK; x < S; x += P.px * P.holeStepK) {
    g.fillStyle = rgba(shadow, P.holeAlpha);
    dot(g, x, P.px * P.holeY, P.holeR);
    dot(g, x, S - P.px * P.holeY, P.holeR);
  }

  /* маркировка */
  for (const st of T.stencils) {
    stamp(g, S * st.xFrac, S * st.yFrac, st.text, colorOf(st.color), S * st.sizeFrac, st.alpha,
      next, FABRICS.stencilWear, palette.grime);
  }

  /* царапины и затемнение к краям */
  const SK = T.scratches;
  for (let i = 0; i < SK.count; i++) {
    const x = next() * S, y = next() * S, l = SK.lenMin + next() * (SK.lenMax - SK.lenMin);
    g.save();
    g.translate(x, y);
    g.rotate((next() - 0.5) * SK.angleSpread);
    g.fillStyle = rgba(colorOf(SK.color), SK.aMin + next() * (SK.aMax - SK.aMin));
    g.fillRect(0, 0, l, SK.hMin + next() * (SK.hMax - SK.hMin));
    g.restore();
  }
  const V = T.vignette;
  const vg = g.createRadialGradient(S * 0.5, S * 0.5, S * V.innerFrac, S * 0.5, S * 0.5, S * V.outerFrac);
  vg.addColorStop(0, rgba(shadow, 0));
  vg.addColorStop(1, rgba(shadow, V.alpha));
  g.fillStyle = vg;
  g.fillRect(0, 0, S, S);

  return { map: texture(canvas), bump: texture(bumpCanvas, false) };
}

/* R — рельеф, G — шероховатость. Следы шлифовки меняют только G. */
function brushedCoat(g, bg, W, H, next) {
  const T = FABRICS.props.textures.housing.grain;
  const { light, shadow } = FABRICS.overlay;
  for (let i = 0; i < T.count; i++) {
    const x = next() * W, y = next() * H, length = next() * T.length;
    g.fillStyle = rgba(next() < 0.5 ? light : shadow, next() * T.alpha);
    g.fillRect(x, y, length, 1);
    bg.fillStyle = rgba(next() < 0.5 ? T.matte : T.smooth, next());
    bg.fillRect(next() * W, next() * H, length, 1);
  }
}

/* В BoxGeometry каждая грань занимает UV 0..1. На узких ребрах оставляем
   только кант и шлифовку, на панелях добавляем скобы и прорези. */
function housingSet(panel) {
  const T = FABRICS.props.textures.housing;
  const S = T.size, next = random(T.seed);
  const canvas = canvasOf(S, S), g = canvas.getContext('2d');
  const data = canvasOf(S, S), bg = data.getContext('2d');
  const { shadow, light } = FABRICS.overlay;
  const { inset, gap, lip } = T.rim;
  function strip(x, y, w, h, color, surface) {
    g.fillStyle = color;
    g.fillRect(x, y, w, h);
    bg.fillStyle = surface;
    bg.fillRect(x, y, w, h);
  }
  strip(0, 0, S, S, T.coat, T.surface);
  brushedCoat(g, bg, S, S, next);
  for (let side = 0; side < 4; side++) {
    strip(0, 0, S, lip, rgba(light, T.rim.outerAlpha), T.edge);
    strip(inset, inset, S - 2 * inset, gap, rgba(shadow, T.rim.gapAlpha), T.recess);
    strip(inset + gap, inset + gap, S - 2 * (inset + gap), lip, rgba(light, T.rim.lipAlpha), T.edge);
    const wear = T.wear;
    for (let i = 0; i < wear.count; i++) {
      const x = next() * S, y = next() * lip + (i % 2 ? inset - lip : 0);
      strip(x, y, next() * wear.length, next() * wear.width, rgba(light, next()), T.edge);
    }
    if (panel) {
      const C = T.clips;
      for (const x of [C.offset, S - C.offset - C.length]) {
        strip(x, inset, C.length, C.width, rgba(shadow, C.shadowAlpha), T.recess);
        strip(x + lip, inset - lip, C.length - 2 * lip, C.width, light, T.edge);
      }
    }
    for (const ctx of [g, bg]) {
      ctx.translate(S, 0);
      ctx.rotate(Math.PI / 2);
    }
  }
  if (panel) {
    const V = T.grille;
    for (let i = 0; i < V.count; i++) {
      const y = V.y + i * V.gap;
      strip(V.x, y, V.width, V.slot, rgba(shadow, V.shadowAlpha), T.recess);
      strip(V.x, y + V.slot, V.width, lip, light, T.edge);
    }
  }
  const bump = texture(data, false);
  return { map: texture(canvas), bump, rough: bump };
}

/* ── шкаф: дверь с вентиляцией, ручки, заклёпки, потёки ───────────────── */
function cabinetSet(palette) {
  const T = FABRICS.props.textures.cabinet;
  const W = T.sizeW, H = T.sizeH;
  const canvas = canvasOf(W, H), g = canvas.getContext('2d');
  const bumpCanvas = canvasOf(W, H), bg = bumpCanvas.getContext('2d');
  const next = random(T.seed);
  const shadow = FABRICS.overlay.shadow;
  const base = paletteColor(palette, T.base.palette, T.base.shade);
  const colorOf = propColorOf(palette, base);

  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  bg.fillStyle = T.canvases.bumpBase;
  bg.fillRect(0, 0, W, H);
  speckle(g, W, H, T.speckle, colorOf, next);

  /* дверь: рамка со створками */
  brushedCoat(g, bg, W, H, random(T.seed));
  const F = T.frame;
  bg.strokeStyle = bg.fillStyle = T.vents.bump;
  bg.lineWidth = F.widthPx;
  bg.strokeRect(W * F.xFrac, H * F.yFrac, W * F.wFrac, H * F.hFrac);
  bg.fillRect(W * T.seam.xFrac, H * F.yFrac, T.seam.wPx, H * F.hFrac);
  g.strokeStyle = rgba(palette.grime, F.alpha);
  g.lineWidth = F.widthPx;
  g.strokeRect(W * F.xFrac, H * F.yFrac, W * F.wFrac, H * F.hFrac);
  g.strokeStyle = rgba(colorOf(F.color), F.hiAlpha);
  g.lineWidth = F.hiWidthPx;
  g.strokeRect(W * (F.xFrac + F.hiInsetFrac), H * (F.yFrac + F.hiInsetFrac),
    W * (F.wFrac - F.hiInsetFrac * 2), H * (F.hFrac - F.hiInsetFrac * 2));
  g.fillStyle = rgba(palette.grime, T.seam.alpha);
  g.fillRect(W * T.seam.xFrac, H * F.yFrac, T.seam.wPx, H * F.hFrac);

  /* вентиляция */
  const V = T.vents;
  for (let side = 0; side < V.sides; side++) {
    const x0 = W * (V.x0Frac + side * V.dxFrac);
    for (let i = 0; i < V.count; i++) {
      const y = H * (V.topFrac + i * V.stepFrac);
      g.fillStyle = rgba(shadow, V.darkAlpha);
      g.fillRect(x0, y, W * V.wFrac, H * V.hFrac);
      g.fillStyle = rgba(colorOf(V.color), V.hiAlpha);
      g.fillRect(x0, y + H * V.hFrac, W * V.wFrac, V.hiPx);
      bg.fillStyle = V.bump;
      bg.fillRect(x0, y, W * V.wFrac, H * V.hFrac);
    }
  }

  /* ручки */
  const HA = T.handles;
  for (let side = 0; side < HA.sides; side++) {
    const x = W * (HA.x0Frac + side * HA.dxFrac);
    g.fillStyle = rgba(palette.metal, HA.alpha);
    g.fillRect(x, H * HA.yFrac, W * HA.wFrac, H * HA.hFrac);
    g.fillStyle = rgba(shadow, HA.shadowAlpha);
    g.fillRect(x + W * HA.wFrac - HA.shadowPx, H * HA.yFrac, HA.shadowPx, H * HA.hFrac);
  }

  /* заклёпки по краю двери */
  const RV = T.rivets;
  for (let y = H * RV.topFrac; y < H * RV.bottomFrac; y += H * RV.stepFrac) {
    for (const fx of RV.xFracs) {
      const x = W * fx;
      g.fillStyle = rgba(shadow, RV.shadowAlpha);
      dot(g, x + RV.shadowPx, y + RV.shadowPx, RV.r);
      g.fillStyle = rgba(colorOf(RV.color), RV.hiAlpha);
      dot(g, x, y, RV.r);
      bg.fillStyle = RV.bump;
      dot(bg, x, y, RV.bumpR);
    }
  }

  /* маркировка */
  for (const st of T.stencils) {
    stamp(g, W * st.xFrac, H * st.yFrac, st.text, colorOf(st.color), H * st.sizeFrac, st.alpha,
      next, FABRICS.stencilWear, palette.grime);
  }

  /* потёки грязи */
  const ST = T.streaks;
  for (let i = 0; i < ST.count; i++) {
    const x = next() * W, y = next() * H, l = ST.lenMin + next() * (ST.lenMax - ST.lenMin);
    const grad = g.createLinearGradient(x, y, x, y + l);
    grad.addColorStop(0, rgba(palette.grime, ST.aMin + next() * (ST.aMax - ST.aMin)));
    grad.addColorStop(1, rgba(palette.grime, ST.aEnd));
    g.fillStyle = grad;
    g.fillRect(x, y, ST.wMin + next() * (ST.wMax - ST.wMin), l);
  }

  const bump = texture(bumpCanvas, false);
  return { map: texture(canvas), bump, rough: bump };
}

/* ── экран терминала: шапка, строки данных, скан-линии ────────────────── */
function screenSet(palette) {
  const T = FABRICS.props.textures.screen;
  const W = T.sizeW, H = T.sizeH;
  const canvas = canvasOf(W, H), g = canvas.getContext('2d');
  const next = random(T.seed);
  const colorOf = propColorOf(palette);

  g.fillStyle = colorOf(T.bg);
  g.fillRect(0, 0, W, H);
  const glow = g.createLinearGradient(0, 0, 0, H);
  glow.addColorStop(0, rgba(palette[T.glow.color], T.glow.topAlpha));
  glow.addColorStop(0.5, rgba(palette[T.glow.color], 0));
  glow.addColorStop(1, rgba(palette[T.glow.color], T.glow.bottomAlpha));
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);

  /* шапка */
  const HD = T.header;
  g.fillStyle = rgba(palette[HD.color], HD.alpha);
  g.fillRect(0, 0, W, H * HD.hFrac);
  g.fillStyle = colorOf(HD.textColor);
  g.font = FABRICS.font.weight + ' ' + Math.round(H * HD.textSizeFrac) + 'px ' + FABRICS.font.family;
  g.textBaseline = 'alphabetic';
  g.fillText(HD.text, W * HD.xFrac, H * HD.yFrac);

  /* строки данных */
  const R = T.rows;
  for (let i = 0; i < R.count; i++) {
    const y = H * (R.topFrac + i * R.stepFrac);
    const name = i % R.everyThird === 0 ? R.colors[0] : R.colors[1];
    g.fillStyle = rgba(palette[name], R.alpha);
    g.fillRect(W * R.xFrac, y, W * (R.wMinFrac + next() * (R.wMaxFrac - R.wMinFrac)), H * R.rowH);
    if (next() > R.chance) {
      g.fillStyle = rgba(palette[R.rightColor], R.rightAlpha);
      g.fillRect(W * R.rightXFrac, y, W * R.rightWFrac, H * R.rowH);
    }
  }

  /* скан-линии и рамка */
  const SC = T.scanlines;
  g.fillStyle = rgba(FABRICS.overlay.shadow, SC.alpha);
  for (let y = 0; y < H; y += SC.stepPx) g.fillRect(0, y, W, SC.hPx);
  const B = T.border;
  g.strokeStyle = rgba(colorOf(B.color), B.alpha);
  g.lineWidth = B.widthPx;
  g.strokeRect(B.insetPx, B.insetPx, W - B.insetPx * 2, H - B.insetPx * 2);

  return { map: texture(canvas) };
}

/* ── свечение лампы и тень под предметом ──────────────────────────────── */
function glowSet(palette) {
  const T = FABRICS.props.textures.glow;
  const S = T.size;
  const canvas = canvasOf(S, S), g = canvas.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const stop of T.stops) grd.addColorStop(stop[0], tone(palette.light, stop[1], stop[2]));
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return { map: texture(canvas) };
}

function blobSet() {
  const T = FABRICS.props.textures.blob;
  const S = T.size;
  const canvas = canvasOf(S, S), g = canvas.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  for (const stop of T.stops) grd.addColorStop(stop[0], rgba(FABRICS.overlay.shadow, stop[1]));
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return { map: texture(canvas) };
}

/* ── текстуры пропсов: одна генерация на имя и палитру ────────────────── */
const PROP_PAINTERS = {
  crate: crateSet, cabinet: cabinetSet, screen: screenSet, glow: glowSet,
  housing: () => housingSet(true), rim: () => housingSet(false)
};

function propTextureSet(name, palette) {
  const paint = PROP_PAINTERS[name];
  if (!paint) throw new Error('[fabrics] нет текстуры пропса «' + name + '»');
  return textureSet('prop:' + name + ':' + paletteKey(palette), function () { return paint(palette); });
}

/* ── материалы пропсов: роль из fabrics.props.materials ─────────────────
   spec: source (materials.json), palette/shade или color, roughness,
   metalness, envMapIntensity, side, map (имя текстуры), bumpScale,
   emissive { palette|color, shade, intensity, map }. */
export function propMaterial(role, palette) {
  const key = paletteKey(palette);
  return materialOf('prop:' + role + ':' + key, function () {
    const spec = (FABRICS.props.materials || {})[role];
    if (!spec) throw new Error('[fabrics] нет описания материала пропса «' + role + '»');
    const src = (spec.source && SOURCES[spec.source]) || {};
    const options = {
      color: new THREE.Color(spec.color || paletteColor(palette, spec.palette, spec.shade)),
      roughness: firstDefined(spec.roughness, src.roughness, DEFAULTS.roughness),
      metalness: firstDefined(spec.metalness, src.metalness, DEFAULTS.metalness),
      envMapIntensity: reflectIntensity(spec, src, 'prop')
    };
    if (spec.side === 'double') options.side = THREE.DoubleSide;
    if (spec.map) {
      const t = propTextureSet(spec.map, palette);
      options.map = t.map;
      if (t.bump && spec.bumpScale !== undefined) { options.bumpMap = t.bump; options.bumpScale = spec.bumpScale; }
      if (t.rough) options.roughnessMap = t.rough;
    }
    if (spec.emissive) {
      const e = spec.emissive;
      options.emissive = new THREE.Color(e.color || paletteColor(palette, e.palette, e.shade));
      options.emissiveIntensity = e.intensity === undefined ? 1 : e.intensity;
      if (e.map === true) options.emissiveMap = options.map;
    }
    const material = new THREE.MeshStandardMaterial(options);
    // These painters author registered albedo, height (R) and optional roughness (G).
    if (options.bumpMap && ['housing', 'rim', 'crate', 'cabinet'].includes(spec.map)) {
      material.userData.relief = true;
      material.userData.r7Metal = true;
    }
    return material;
  });
}

/* Общие для цвета и рельефа контуры, в координатах рисунка створки. */
function paintDoorLeaf(g, spec, pal, mask, finish, next) {
  const seal = mask ? finish.gasket : shade(pal.grime, 0.48);
  const lip = mask ? finish.lip : shade(pal.metal, 1.52);
  const plate = mask ? finish.plate : pal.metal;
  const panel = mask ? finish.recess : pal.panel;
  function cut(points, fill, width) {
    g.beginPath();
    for (const [x, y] of points) g.lineTo(x, y);
    g.closePath();
    g.lineJoin = 'round';
    g.strokeStyle = seal;
    g.lineWidth = width;
    g.stroke();
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = lip;
    g.lineWidth = 2;
    g.stroke();
  }
  cut(spec.plate, plate, 26);
  const [w, h] = spec.sizePx;
  for (const sign of [1, -1]) {
    g.save();
    if (sign < 0) { g.translate(0, h); g.scale(1, -1); }
    cut(spec.recess, panel, 16);
    for (const [x, y] of spec.bolts) {
      g.fillStyle = seal; dot(g, x, y, 7);
      g.fillStyle = lip; dot(g, x, y, 5);
      g.fillStyle = seal; dot(g, x, y, 2);
    }
    g.restore();
  }

  // Метки хода на краске и полированная полоса под запором.
  g.fillStyle = mask ? finish.paint : spec.paint;
  for (const [x, y] of spec.marks) {
    g.fillRect(x, y, 39, 7);
    g.fillRect(w - x - 39, y, 39, 7);
  }
  g.fillStyle = mask ? finish.wear : lip;
  for (let i = 0; i < spec.scratches / 4; i++) {
    g.globalAlpha = next() * 0.42;
    g.fillRect(next() * w, h * (0.44 + next() * 0.12), next() * finish.scratchLengthPx, 1);
  }
  // Сток под головками крепежа.
  for (let i = 0; i < spec.drips; i++) {
    const [x, y] = spec.bolts[i % spec.bolts.length];
    g.globalAlpha = next() * 0.14;
    g.fillStyle = mask ? finish.deposit : pal.grime;
    g.fillRect(x + (next() - 0.5) * 14, next() > 0.5 ? y : h - y, next() * 5, next() * spec.dripLengthPx);
  }
  g.globalAlpha = 1;
}

function doorMaps(part, pal, spec) {
  const [w, h] = spec.sizePx;
  const finish = FABRICS.props.door.finish;
  const frame = FABRICS.props.materials[spec.mat];
  const base = frame ? paletteColor(pal, frame.palette, frame.shade) : pal.panel;
  function layer(mask) {
    const canvas = canvasOf(w, h), g = canvas.getContext('2d');
    const next = random(spec.seed);
    g.fillStyle = mask ? finish.base : shade(base, spec.mat ? 1.55 : 1);
    g.fillRect(0, 0, w, h);
    if (part === 'leaf') paintDoorLeaf(g, spec, pal, mask, finish, next);
    for (let i = 0; i < spec.scratches; i++) {
      const bright = next() > 0.5;
      g.fillStyle = mask ? (bright ? finish.wear : finish.deposit) : (bright ? pal.light : pal.grime);
      g.globalAlpha = next() * 0.34;
      g.fillRect(next() * w, next() * h, next() * finish.scratchLengthPx, 1);
    }
    const pixels = g.getImageData(0, 0, w, h);
    const data = pixels.data;
    let brush;
    for (let i = 0; i < data.length; i += 4) {
      if (i % (4 * w) === 0) brush = (next() - 0.5) * finish.brush;
      const grain = (next() - 0.5) * finish.grain;
      if (mask) {
        data[i] += grain;
        data[i + 1] += brush;
      } else {
        for (let c = 0; c < 3; c++) data[i + c] += grain + brush;
      }
    }
    g.putImageData(pixels, 0, 0);
    const map = texture(canvas, !mask);
    if (part === 'leaf') map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    return map;
  }
  const packed = layer(true);
  return { map: layer(false), bumpMap: packed, roughnessMap: packed, metalnessMap: packed };
}

export function doorMaterial(part, palette) {
  const id = 'door:' + part + ':' + paletteKey(palette);
  const spec = FABRICS.props.door[part];
  return materialOf(id, function () {
    const maps = typeof document === 'undefined' ? { color: palette.metal }
      : textureSet(id, () => doorMaps(part, palette, spec));
    return new THREE.MeshStandardMaterial({
      ...maps, roughness: 1, metalness: 1, bumpScale: spec.bumpScale,
      envMapIntensity: reflectIntensity(spec, null, 'prop')
    });
  });
}

export function propGlowMaterial(palette) {
  const key = paletteKey(palette);
  return materialOf('propGlow:' + key, function () {
    const G = FABRICS.props.glowMaterial;
    return new THREE.SpriteMaterial({
      map: propTextureSet('glow', palette).map,
      color: new THREE.Color(paletteColor(palette, G.palette, G.shade)),
      transparent: true, opacity: G.opacity,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
  });
}

export function propBlobMaterial() {
  return materialOf('propBlob', function () {
    const B = FABRICS.props.blobMaterial;
    return new THREE.MeshBasicMaterial({
      map: textureSet('prop:blob', blobSet).map,
      color: new THREE.Color(FABRICS.overlay.shadow),
      transparent: true, opacity: B.opacity, depthWrite: false
    });
  });
}

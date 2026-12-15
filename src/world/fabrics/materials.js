/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/materials.js · материалы и текстуры фабрик геометрии.
   Рецепт настила, стены и пропсов перенесён из эталона tools/style-stand.html.
   Цвета — только из палитры модуля и из assets/data/materials.json,
   числа — из assets/data/textures.json → fabrics. В коде ни чисел, ни цветов.
   Материалы и текстуры кешируются по палитре: на палитру ровно один экземпляр.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import TEX from '../../../assets/data/textures.json' with { type: 'json' };
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import { cloneModel } from '../skinned.js';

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

/** Забыть общие ресурсы вместе с кешами. Без вызова пометки и кеши живут до
 *  перезагрузки страницы; зовут ради тестов (чистый прогон) и hot-reload.
 *  Кеши забываются вместе с пометками: иначе материал остался бы в кеше без
 *  пометки и disposeRoom освободил бы его текстуры, нужные следующей комнате.
 *  Сами текстуры и материалы не освобождаются — только перестают быть общими. */
export function clearShared() {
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

/* ── настил ───────────────────────────────────────────────────────────── */
function floorTextures(pal) {
  const T = FABRICS.floor;
  const S = T.size;
  const pxm = S / T.tileM;
  const map = canvasOf(S, S), g = map.getContext('2d');
  const wear = canvasOf(S, S), wg = wear.getContext('2d');
  const next = random(T.seed);
  const shadow = FABRICS.overlay.shadow;
  const colorOf = function (name) { return name === 'rust' ? (RUST || pal.grime) : pal[name]; };

  /* прорезиненный настил */
  g.fillStyle = shade(pal[T.base.color], T.base.shade);
  g.fillRect(0, 0, S, S);
  wg.fillStyle = T.wearCanvas.base;
  wg.fillRect(0, 0, S, S);
  speckle(g, S, S, T.speckle.base, colorOf, next);

  /* рифление: тень, блик, тонкая кромка */
  const R = T.ribs;
  for (let y = 0; y < S; y += R.px + R.gapPx) {
    g.fillStyle = rgba(shadow, R.shadowAlpha);
    g.fillRect(0, y, S, R.px * R.shadowHeight);
    g.fillStyle = rgba(pal.metal, R.hiAlpha);
    g.fillRect(0, y + R.px * R.shadowHeight, S, R.hiPx);
  }
  for (let x = 0; x < S; x += R.px + R.gapPx) {
    g.fillStyle = rgba(shadow, R.sideAlpha);
    g.fillRect(x, 0, R.px * R.sideWidth, S);
  }

  /* металлические полосы-стыки плит настила */
  const PL = T.plates;
  const step = PL.stepM * pxm, band = PL.bandM * pxm;
  const strip = function (x, y, sw, sh) {
    g.fillStyle = tone(pal.metal, PL.shade, PL.alpha);
    g.fillRect(x, y, sw, sh);
    g.fillStyle = tone(pal.metal, PL.hiShade, PL.hiAlpha);
    g.fillRect(x, y, sw, PL.hiPx);
    wg.fillStyle = T.wearCanvas.strip;
    wg.fillRect(x, y, sw, sh);
  };
  for (let x = step; x < S - 1; x += step) strip(x - band / 2, 0, band, S);
  for (let y = step; y < S - 1; y += step) strip(0, y - band / 2, S, band);

  /* заклёпки по полосам */
  const RV = PL.rivets;
  for (let x = step; x < S - 1; x += step) {
    for (let y = band * RV.startBand; y < S; y += band * RV.bandStep) {
      const r = band * RV.rBand;
      g.fillStyle = tone(pal.metal, RV.hiShade, RV.hiAlpha);
      dot(g, x, y, r);
      g.fillStyle = rgba(shadow, RV.shadowAlpha);
      dot(g, x + RV.shadowOffset, y + RV.shadowOffset, r);
      g.fillStyle = tone(pal.metal, RV.coreShade, RV.coreAlpha);
      dot(g, x, y, r * RV.coreR);
    }
  }

  /* трафареты отсеков на полу */
  for (const st of T.stencils) {
    stamp(g, S * st.xFrac, S * st.yFrac, st.text, colorOf(st.color), S * st.sizeFrac, st.alpha,
      next, FABRICS.stencilWear, pal.grime);
  }

  /* затёртости, грязь, потёки */
  const SC = T.scuffs;
  for (let i = 0; i < SC.count; i++) {
    const x = next() * S, y = next() * S, l = SC.lenMin + next() * (SC.lenMax - SC.lenMin);
    g.save();
    g.translate(x, y);
    g.rotate(next() * Math.PI);
    g.fillStyle = rgba(colorOf(SC.colors[(next() * SC.colors.length) | 0]), SC.aMin + next() * (SC.aMax - SC.aMin));
    g.fillRect(0, 0, l, SC.hMin + next() * (SC.hMax - SC.hMin));
    g.restore();
  }
  speckle(g, S, S, T.speckle.wear, colorOf, next);
  speckle(g, S, S, T.speckle.rust, colorOf, next);

  return { map: texture(map), wear: texture(wear, false) };
}

/* ── стена ────────────────────────────────────────────────────────────── */
function wallTextures(pal) {
  const T = FABRICS.wall;
  const W = T.sizeW, H = T.sizeH;
  const map = canvasOf(W, H), g = map.getContext('2d');
  const bump = canvasOf(W, H), bg = bump.getContext('2d');
  const rough = canvasOf(W, H), rg = rough.getContext('2d');
  const next = random(T.seed);
  const shadow = FABRICS.overlay.shadow;
  const colorOf = function (name) { return name === 'rust' ? (RUST || pal.grime) : pal[name]; };

  g.fillStyle = pal[T.base.color];
  g.fillRect(0, 0, W, H);
  bg.fillStyle = T.canvases.bumpBase;
  bg.fillRect(0, 0, W, H);
  rg.fillStyle = T.canvases.roughBase;
  rg.fillRect(0, 0, W, H);
  speckle(g, W, H, T.speckle, colorOf, next);

  /* панели: сетка + фаска */
  const P = T.panels;
  const cw = W / P.cols, ch = H / P.rows;
  for (let i = 0; i < P.cols; i++) {
    for (let j = 0; j < P.rows; j++) {
      const x = i * cw, y = j * ch;
      const fill = P.fills[(i + j) % P.fills.length];
      g.fillStyle = rgba(pal[fill.color], fill.alpha);
      g.fillRect(x + P.insetPx, y + P.insetPx, cw - P.insetPx * 2, ch - P.insetPx * 2);
      g.strokeStyle = tone(pal.metal, P.bevel.hiShade, P.bevel.hiAlpha);
      g.lineWidth = P.bevel.hiWidth;
      g.beginPath();
      g.moveTo(x + P.bevel.insetPx, y + ch - P.bevel.insetPx);
      g.lineTo(x + P.bevel.insetPx, y + P.bevel.insetPx);
      g.lineTo(x + cw - P.bevel.insetPx, y + P.bevel.insetPx);
      g.stroke();
      g.strokeStyle = rgba(pal.grime, P.shadeEdge.darkAlpha);
      g.lineWidth = P.shadeEdge.darkWidth;
      g.beginPath();
      g.moveTo(x + cw - P.bevel.insetPx, y + P.bevel.insetPx);
      g.lineTo(x + cw - P.bevel.insetPx, y + ch - P.bevel.insetPx);
      g.lineTo(x + P.bevel.insetPx, y + ch - P.bevel.insetPx);
      g.stroke();
      rg.fillStyle = rgba(shadow, P.roughInset.alpha);
      rg.fillRect(x + P.roughInset.px, y + P.roughInset.px, cw - P.roughInset.px * 2, ch - P.roughInset.px * 2);
    }
  }

  /* сварные стыки по сетке: горелая кайма, канавка, капли-валики */
  const WD = T.weld;
  const weld = function (x1, y1, x2, y2) {
    g.lineCap = 'round';
    g.strokeStyle = rgba(RUST || pal.grime, WD.scorchAlpha);
    g.lineWidth = WD.width * WD.scorchWidth;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    g.strokeStyle = rgba(pal.grime, WD.darkAlpha);
    g.lineWidth = WD.width;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
    bg.strokeStyle = WD.bump;
    bg.lineWidth = WD.width;
    bg.beginPath(); bg.moveTo(x1, y1); bg.lineTo(x2, y2); bg.stroke();
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(WD.minBeads, Math.round(len / WD.step));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
      const r = WD.beadR * (WD.beadScaleMin + next() * (WD.beadScaleMax - WD.beadScaleMin));
      g.fillStyle = tone(pal.metal, WD.beadShade, WD.beadAlphaMin + next() * (WD.beadAlphaMax - WD.beadAlphaMin));
      dot(g, x, y, r);
      bg.fillStyle = WD.beadBump;
      dot(bg, x, y, r);
      rg.fillStyle = WD.beadRough;
      dot(rg, x, y, r * WD.beadRoughR);
    }
  };
  for (let i = 1; i < P.cols; i++) weld(i * cw, 0, i * cw, H);
  for (let j = 1; j < P.rows; j++) weld(0, j * ch, W, j * ch);

  /* заклёпки вдоль стыков */
  const RV = T.rivets;
  const rivet = function (x, y) {
    const r = WD.width * RV.rFactor;
    g.fillStyle = rgba(shadow, RV.shadowAlpha);
    dot(g, x + RV.offsetPx, y + RV.offsetPx, r);
    g.fillStyle = tone(pal.metal, RV.hiShade, RV.hiAlpha);
    dot(g, x, y, r);
    g.fillStyle = tone(pal.metal, RV.loShade, RV.loAlpha);
    dot(g, x + r * RV.loOffset, y + r * RV.loOffset, r * RV.loR);
    bg.fillStyle = RV.bump;
    dot(bg, x, y, r * RV.bumpR);
  };
  for (let i = 1; i < P.cols; i++) for (let y = RV.stepPx; y < H; y += RV.stepPx) rivet(i * cw, y);
  for (let j = 1; j < P.rows; j++) for (let x = RV.stepPx; x < W; x += RV.stepPx) rivet(x, j * ch);

  /* кант сверху, плинтус снизу, кабель-канал */
  const B = T.bands;
  g.fillStyle = rgba(pal.panel, B.top.alpha);
  g.fillRect(0, 0, W, H * B.top.heightFrac);
  g.fillStyle = tone(pal.metal, B.top.hiShade, B.top.hiAlpha);
  g.fillRect(0, H * B.top.heightFrac, W, B.top.hiPx);
  g.fillStyle = rgba(pal.grime, B.plinth.alpha);
  g.fillRect(0, H * B.plinth.topFrac, W, H * B.plinth.heightFrac);
  g.fillStyle = tone(pal.metal, B.plinth.hiShade, B.plinth.hiAlpha);
  g.fillRect(0, H * B.plinth.topFrac, W, B.plinth.hiPx);
  g.fillStyle = rgba(pal.grime, B.channel.alpha);
  g.fillRect(0, H * B.channel.topFrac, W, H * B.channel.heightFrac);
  g.fillStyle = tone(pal.metal, B.channel.hiShade, B.channel.hiAlpha);
  g.fillRect(0, H * B.channel.topFrac + B.channel.hiPx, W, B.channel.hiPx);
  const CL = B.clamps;
  for (let x = W * CL.startFrac; x < W; x += W * CL.stepFrac) {
    g.fillStyle = rgba(pal.metal, CL.alpha);
    g.fillRect(x, H * CL.topFrac, CL.widthPx, H * CL.heightFrac);
    g.fillStyle = rgba(shadow, CL.shadowAlpha);
    g.fillRect(x + CL.shadowOffsetPx, H * CL.topFrac, CL.shadowWidthPx, H * CL.heightFrac);
  }

  /* нумерация отсека и трафареты */
  for (const st of T.stencils) {
    stamp(g, W * st.xFrac, H * st.yFrac, st.text, colorOf(st.color), H * st.sizeFrac, st.alpha,
      next, FABRICS.stencilWear, pal.grime);
  }

  /* табличка */
  const PT = T.plate;
  g.fillStyle = rgba(shadow, PT.bgAlpha);
  g.fillRect(W * PT.xFrac, H * PT.yFrac, W * PT.wFrac, H * PT.hFrac);
  g.strokeStyle = rgba(pal.metal, PT.borderAlpha);
  g.lineWidth = PT.borderWidth;
  g.strokeRect(W * PT.xFrac, H * PT.yFrac, W * PT.wFrac, H * PT.hFrac);
  const LN = PT.lines;
  for (let i = 0; i < LN.count; i++) {
    g.fillStyle = rgba(pal.metal, LN.alpha);
    g.fillRect(W * LN.xFrac, H * LN.yFrac + i * H * LN.dyFrac,
      W * (LN.wMinFrac + next() * (LN.wMaxFrac - LN.wMinFrac)), LN.heightPx);
  }

  /* ржавчина, потёки, царапины */
  speckle(g, W, H, T.wear.rust, colorOf, next);
  const ST = T.wear.streaks;
  for (let i = 0; i < ST.count; i++) {
    const x = next() * W, y = next() * H * ST.yMaxFrac, l = ST.lenMin + next() * (ST.lenMax - ST.lenMin);
    const grad = g.createLinearGradient(x, y, x, y + l);
    grad.addColorStop(0, rgba(pal.grime, ST.aMin + next() * (ST.aMax - ST.aMin)));
    grad.addColorStop(1, rgba(pal.grime, ST.aEnd));
    g.fillStyle = grad;
    g.fillRect(x, y, ST.wMin + next() * (ST.wMax - ST.wMin), l);
  }
  const SK = T.wear.scratches;
  for (let i = 0; i < SK.count; i++) {
    const x = next() * W, y = next() * H, l = SK.lenMin + next() * (SK.lenMax - SK.lenMin);
    g.save();
    g.translate(x, y);
    g.rotate((next() - 0.5) * SK.angleSpread);
    g.fillStyle = tone(pal.metal, SK.shade, SK.aMin + next() * (SK.aMax - SK.aMin));
    g.fillRect(0, 0, l, SK.hMin + next() * (SK.hMax - SK.hMin));
    g.restore();
  }

  return { map: texture(map), bump: texture(bump, false), rough: texture(rough, false) };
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

export function floorMaterial(palette) {
  const key = paletteKey(palette);
  const id = 'floor:' + key;
  return materialOf(id, function () {
    const M = FABRICS.floor.material;
    const t = textureSet(id, function () { return floorTextures(palette); });
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(M.color),
      map: t.map, roughnessMap: t.wear, bumpMap: t.wear,
      roughness: M.roughness, metalness: M.metalness, envMapIntensity: reflectIntensity(M, null, 'floor'),
      vertexColors: true
    });
  });
}

export function wallMaterial(palette) {
  const key = paletteKey(palette);
  const id = 'wall:' + key;
  return materialOf(id, function () {
    const M = FABRICS.wall.material;
    const t = textureSet(id, function () { return wallTextures(palette); });
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(M.color),
      map: t.map, bumpMap: t.bump, roughnessMap: t.rough,
      roughness: M.roughness, metalness: M.metalness, envMapIntensity: reflectIntensity(M, null, 'wall')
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

/* отрисовщики поверхностей стен по полю texture из данных */
const WALL_PAINTERS = { wall: wallTextures, grate: grateTextures };

/* Поверхность полотна стены по её типу: цвет — литерал данных или запись
 * assets/data/materials.json (source), прочие поля — свойства three.
 * Прозрачный тип (в данных есть opacity) собирается MeshPhysicalMaterial с
 * transparent: true и transmission из данных — у стекла это 0, то есть простая
 * прозрачность без дорогого физического преломления (мобильный кадр).
 * Кеш — на тип и палитру, как у прочих материалов фабрик. */
export function wallStyleMaterial(palette, style) {
  const key = paletteKey(palette);
  const def = wallStyleDef(style);
  if (!def) return wallMaterial(palette);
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
    const paint = def.texture ? WALL_PAINTERS[def.texture] : null;
    if (paint) {
      const t = textureSet(id, function () { return paint(palette); });
      options.map = t.map;
      if (t.bump && spec.bumpScale !== undefined) { options.bumpMap = t.bump; options.bumpScale = spec.bumpScale; }
      if (t.rough) options.roughnessMap = t.rough;
    }
    if (spec.opacity !== undefined) {
      options.transparent = true;
      options.opacity = spec.opacity;
      if (spec.depthWrite !== undefined) options.depthWrite = spec.depthWrite;
      if (spec.transmission !== undefined) options.transmission = spec.transmission;
      return new THREE.MeshPhysicalMaterial(options);
    }
    return new THREE.MeshStandardMaterial(options);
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
  const key = paletteKey(palette);
  return materialOf(role + ':' + key, function () {
    const src = SOURCES[spec.source] || {};
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(auxColor(role, spec, palette)),
      roughness: src.roughness !== undefined ? src.roughness : DEFAULTS.roughness,
      metalness: src.metalness !== undefined ? src.metalness : DEFAULTS.metalness,
      envMapIntensity: reflectIntensity(spec, src, type)
    });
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
  template.traverse(function (node) {
    if (!node || !node.isMesh) return;
    markShared(node.geometry);
    if (Array.isArray(node.material)) node.material.forEach(markShared);
    else markShared(node.material);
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
  const F = T.frame;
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

  return { map: texture(canvas), bump: texture(bumpCanvas, false) };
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
const PROP_PAINTERS = { crate: crateSet, cabinet: cabinetSet, screen: screenSet, glow: glowSet };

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
    return new THREE.MeshStandardMaterial(options);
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

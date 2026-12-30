/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/wall.js · фабрика стены: панели со сварными стыками,
   торцы стальные, сверху кант, снизу плинтус. Размеры в метрах,
   центр в (0,0), низ на y = 0, стена идёт вдоль axis: 'x' или 'z'.
   Вид и материалы — из tools/style-stand.html (см. ./materials.js).
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import {
  FABRICS, paletteKey, wallStyleMaterial, wallStyleDef, hasWallStyle,
  wallEdgeMaterial, wallTrimMaterial, wallPlinthMaterial
} from './materials.js';

function scaleUV(geo, ku, kv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
  uv.needsUpdate = true;
}

/* положительное число из данных либо запасное значение файла */
function positive(v, dflt) {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : dflt;
}

/**
 * Стена в локальных координатах: низ на y = 0, центр по (0,0), длина w вдоль axis.
 * Тип стены — поле style: запись fabrics.wall.styles файла assets/data/
 * textures.json. metal — панели как у стены комнаты, grate — решётка с
 * прорезями, bulkhead — толще и с рёбрами жёсткости, glass — прозрачное стекло
 * (MeshPhysicalMaterial, transmission = 0). Незнакомый style — ошибка данных.
 * thickness — толщина полотна из объекта комнаты (поле thickness): главнее
 * толщины типа, чтобы стены-арены были в метр независимо от вида.
 * @param {{ w: number, h: number, palette: { metal: string, panel: string, accent: string, light: string, grime: string }, axis?: 'x' | 'z', style?: string, thickness?: number }} spec
 * @returns {THREE.Group}
 */
export function createWall({ w, h, palette, axis, style, recessed = false, thickness }) {
  const along = axis === undefined ? 'x' : axis;
  if (along !== 'x' && along !== 'z') throw new Error('[wall] axis: ожидается «x» или «z», получено «' + along + '»');
  if (!(w > 0) || !(h > 0)) throw new Error('[wall] w и h должны быть больше нуля');
  paletteKey(palette);
  if (style !== undefined && style !== null && !hasWallStyle(style)) {
    throw new Error('[wall] style: ожидается тип из fabrics.wall.styles (assets/data/textures.json), получено «'
      + String(style) + '»');
  }

  const W = FABRICS.wall;
  const def = wallStyleDef(style);
  const alongX = along === 'x';
  const t = positive(thickness, positive(def && def.thicknessM, W.thicknessM));
  const surface = def && def.material && typeof def.material === 'object' ? def.material : {};
  /* прозрачное полотно (у стекла в данных есть opacity): одна поверхность на
     все грани и без тени — тень от стекла была бы тенью монолита */
  const clear = surface.opacity !== undefined;
  const cast = surface.castShadow !== false;
  /* длина и толщина меняются местами в зависимости от оси */
  const box = function (len, height, thick) {
    return new THREE.BoxGeometry(alongX ? len : thick, height, alongX ? thick : len);
  };

  const group = new THREE.Group();
  group.name = 'wall';
  if (def && typeof def.id === 'string') group.userData.style = def.id;

  /* полотно: панели на обе широкие грани, торцы — сталью; у прозрачного иначе */
  const bodyGeo = box(w, h, t);
  scaleUV(bodyGeo, w / W.tileM[0], h / W.tileM[1]);
  const face = wallStyleMaterial(palette, style, recessed);
  const leafMats = function () {
    if (clear) return face;
    const edge = wallEdgeMaterial(palette);
    return alongX ? [edge, edge, edge, edge, face, face] : [face, face, edge, edge, edge, edge];
  };
  const body = new THREE.Mesh(bodyGeo, leafMats());
  if (recessed && !clear) {
    const inset = Math.min(t / 4, MATS.architecture.shell.insetM);
    body.scale[alongX ? 'z' : 'x'] = 1 - 2 * inset / t;
  }
  body.position.y = h / 2;
  body.castShadow = cast;
  body.receiveShadow = true;
  body.name = 'wall-body';
  group.add(body);

  /* рёбра жёсткости: у переборки, шаг и размеры — из данных. Рёбра ставятся
     равномерно по длине полотна: обрезка стены не оставляет висеть одно ребро. */
  const ribs = def && def.ribs && typeof def.ribs === 'object' ? def.ribs : null;
  const stepM = ribs ? positive(ribs.stepM, 0) : 0;
  const ribW = ribs ? positive(ribs.widthM, 0) : 0;
  const ribD = ribs ? positive(ribs.depthM, 0) : 0;
  if (stepM > 0 && ribW > 0 && ribD > 0) {
    const trim = wallTrimMaterial(palette);
    const count = Math.max(1, Math.round(w / stepM));
    for (let i = 0; i <= count; i++) {
      const at = -w / 2 + (w * i) / count;
      const rib = new THREE.Mesh(box(ribW, h, t + ribD * 2), trim);
      rib.position.set(alongX ? at : 0, h / 2, alongX ? 0 : at);
      rib.castShadow = cast;
      rib.receiveShadow = true;
      rib.name = 'wall-rib';
      group.add(rib);
    }
  }

  /* верхний кант: нависает над полотном, как в витрине */
  const cap = new THREE.Mesh(
    box(w + W.trim.overhangM * 2, W.trim.heightM, t + W.trim.overhangM * 2),
    wallTrimMaterial(palette)
  );
  cap.position.y = h;
  cap.castShadow = true;
  cap.receiveShadow = recessed;
  group.add(cap);

  /* плинтус */
  const plinth = new THREE.Mesh(
    box(w + W.plinth.overhangM * 2, W.plinth.heightM, t + W.plinth.overhangM * 2),
    recessed ? cap.material : wallPlinthMaterial(palette)
  );
  plinth.position.y = W.plinth.heightM / 2;
  // В loc_main обе окантовки из одного сплава. mergeStatic собирает
  // их внутри отдельной секции вместе с её силовыми рёбрами.
  plinth.castShadow = recessed;
  plinth.receiveShadow = true;
  group.add(plinth);

  return group;
}

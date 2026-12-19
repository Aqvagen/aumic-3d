/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/floor.js · фабрика пола: настил, металлическая рамка,
   кант акцентного цвета. Геометрия — в метрах, центр в (0,0), пол в XZ.
   Вид и материалы — из tools/style-stand.html (см. ./materials.js).
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import {
  FABRICS, paletteKey, floorMaterial, floorFrameMaterial, floorAccentMaterial, deckLayout
} from './materials.js';

/* сплошное полотно: UV растянуты по метрам, к краям настил гаснет (вершинный цвет) */
function floorSurface(w, d, palette, detailed) {
  const T = FABRICS.floor;
  const segX = Math.max(1, Math.round(w / T.edgeFalloff.stepM));
  const segZ = Math.max(1, Math.round(d / T.edgeFalloff.stepM));
  const geo = new THREE.PlaneGeometry(w, d, segX, segZ);
  scaleUV(geo, w / T.tileM, d / T.tileM);
  edgeShade(geo, w, d, T.edgeFalloff);

  const mesh = new THREE.Mesh(geo, floorMaterial(palette, detailed));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  mesh.name = 'floor-surface';
  return mesh;
}

// Один индексированный меш на все кромки ламелей. Верх остаётся текстурой
// настила, скосы дают движущийся блик, тёмные внутренние грани — глубину.
function grateLips(w, d, palette, detailed) {
  const T = FABRICS.floor, D = T.surface.deck, span = T.tileM * D.tiles;
  const positions = [], colors = [], indices = [], uv = [];
  const bays = deckLayout();
  for (let ox = 0; ox < w; ox += span) {
    // CanvasTexture инвертирует Y, UV начинаются с нижнего края отсека.
    for (let oy = d - Math.ceil(d / span) * span; oy < d; oy += span) {
      for (const bay of bays) for (const bar of bay.bars) {
        const x = ox + bar.x, y = Math.max(0, oy + bar.y), h = Math.min(oy + bar.y + bar.h, d) - y;
        if (x + bar.w * 1.12 > w || h <= 0) continue;
        for (const right of [false, true]) {
          const start = positions.length / 3;
          const edge = right ? x + bar.w : x;
          for (const [offset, height, intensity] of [[-0.12, 0, 0.19], [0.1, 1, 1.26], [0.28, 0, 0.86]]) {
            const u = edge + (right ? -1 : 1) * offset * bar.w;
            for (const v of [y, y + h]) {
              positions.push(u - w / 2, d / 2 - v, height * D.lipM);
              colors.push(intensity, intensity, intensity);
              uv.push(u / T.tileM, (d - v) / T.tileM);
            }
          }
          for (const a of [start, start + 2]) {
            if (right) indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
            else indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
          }
        }
      }
    }
  }
  if (!indices.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, floorMaterial(palette, detailed));
  mesh.rotation.x = -Math.PI / 2;
  mesh.name = 'floor-grate-lips';
  mesh.userData.noMerge = true;
  mesh.receiveShadow = true;
  return mesh;
}

/* рамка по краю пола */
function floorFrame(group, w, d, palette) {
  const E = FABRICS.floor.frame;
  const fw = E.widthM;
  if (w < fw || d < fw) return;
  const mat = floorFrameMaterial(palette);
  const hw = w / 2, hd = d / 2;
  const strip = function (sw, sd, x, z) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw, E.heightM, sd), mat);
    mesh.position.set(x, E.heightM / 2, z);
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  strip(w, fw, 0, hd - fw / 2);
  strip(w, fw, 0, -(hd - fw / 2));
  if (d > fw * 2) {
    strip(fw, d - fw * 2, hw - fw / 2, 0);
    strip(fw, d - fw * 2, -(hw - fw / 2), 0);
  }
}

/* акцентный кант внутри рамки: длинные полосы по X, короткие упираются в них */
function floorAccent(group, w, d, palette) {
  const E = FABRICS.floor.frame;
  const inset = E.accentInsetM, aw = E.accentWidthM, ah = E.accentHeightM;
  if (w <= inset * 2 || d <= inset * 2) return;
  const mat = floorAccentMaterial(palette);
  const hw = w / 2, hd = d / 2;
  const line = function (sw, sd, x, z) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sw, ah, sd), mat);
    mesh.position.set(x, ah / 2, z);
    group.add(mesh);
  };
  const spanX = w - inset * 2, spanZ = d - inset * 2;
  line(spanX, aw, 0, hd - inset);
  line(spanX, aw, 0, -(hd - inset));
  if (spanZ > aw) {
    line(aw, spanZ - aw, hw - inset - aw / 2, 0);
    line(aw, spanZ - aw, -(hw - inset - aw / 2), 0);
  }
}

function scaleUV(geo, ku, kv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
  uv.needsUpdate = true;
}

/* затемнение к краям: lerp(тень, свет) по расстоянию до ближайшей кромки */
function edgeShade(geo, w, d, cfg) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const dx = w / 2 - Math.abs(pos.getX(i));
    const dz = d / 2 - Math.abs(pos.getY(i));
    const t = Math.min(1, Math.min(dx, dz) / cfg.fadeM);
    const k = 1 - cfg.strength * (1 - t * t * (3 - 2 * t));
    colors[i * 3] = k; colors[i * 3 + 1] = k; colors[i * 3 + 2] = k;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Пол в локальных координатах: центр (0,0), плоскость XZ, верх на y = 0.
 * @param {{ w: number, d: number, palette: { metal: string, panel: string, accent: string, light: string, grime: string } }} spec
 * @returns {THREE.Group}
 */
export function createFloor({ w, d, palette, detailed = false }) {
  if (!(w > 0) || !(d > 0)) throw new Error('[floor] w и d должны быть больше нуля');
  paletteKey(palette);

  const group = new THREE.Group();
  group.name = 'floor';
  group.add(floorSurface(w, d, palette, detailed));
  const lips = grateLips(w, d, palette, detailed);
  if (lips) group.add(lips);
  floorFrame(group, w, d, palette);
  floorAccent(group, w, d, palette);
  return group;
}

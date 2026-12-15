/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/primitives.js · фабрика объекта из коробок.
   Объект типа primitive собирается в редакторе уровней и лежит в room.json
   записью { type: 'primitive', boxes: [{ x, y, z, w, h, d, color }] }:
     x, z — центр коробки в метрах от центра объекта;
     y    — низ коробки в метрах над низом объекта (сам объект стоит на y = 0);
     w, h, d — габарит коробки в метрах;
     color   — цвет коробки, #rrggbb.
   Параметры поверхности — из assets/data/materials.json → defaults, в коде
   ни чисел, ни цветов: цвет приходит из данных, палитра — запасной вариант.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import { paletteKey, markShared, reflectIntensity } from './materials.js';

const DEFAULTS = MATS.defaults;
const HEX = /^#[0-9a-fA-F]{6}$/;

/* один материал на цвет: у объекта из коробок цветов обычно мало.
   Материал общий для всех сборок цвета — при смене комнаты не освобождается
   (./materials.js: markShared → isSharedResource, src/world/index.js). */
const materials = new Map();

function materialOf(color) {
  let mat = materials.get(color);
  if (!mat) {
    mat = markShared(new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: DEFAULTS.roughness,
      metalness: DEFAULTS.metalness,
      /* отражения — по классу поверхности (textures.json → fabrics.reflect):
         у коробки нет своей записи материала, значит это пропс */
      envMapIntensity: reflectIntensity(null, null, 'prop')
    }));
    materials.set(color, mat);
  }
  return mat;
}

/* цвет коробки: свой, иначе metal палитры — молча серым не красим */
function colorOf(box, palette) {
  const own = typeof box.color === 'string' ? box.color.trim() : '';
  if (HEX.test(own)) return own;
  const fallback = palette && typeof palette.metal === 'string' ? palette.metal : '';
  if (HEX.test(fallback)) return fallback;
  throw new Error('[primitives] у коробки нет цвета «#rrggbb», а в палитре нет metal');
}

/* x, y, z: отсутствующее поле — ноль, нечисловое — ошибка данных */
function offsetOf(box, index) {
  const read = function (name) {
    const raw = box[name];
    if (raw === undefined || raw === null) return 0;
    const v = Number(raw);
    if (!Number.isFinite(v)) {
      throw new Error('[primitives] boxes[' + index + ']: ' + name + ' должен быть числом');
    }
    return v;
  };
  return { x: read('x'), y: read('y'), z: read('z') };
}

function sizeOf(box, index) {
  const w = Number(box.w), h = Number(box.h), d = Number(box.d);
  if (!(w > 0) || !(h > 0) || !(d > 0)) {
    throw new Error('[primitives] boxes[' + index + ']: w, h, d должны быть больше нуля');
  }
  return { w: w, h: h, d: d };
}

/**
 * Объект из коробок: одна THREE.Mesh на коробку, низ объекта на y = 0.
 * @param {{
 *   boxes: Array<{ x?: number, y?: number, z?: number, w: number, h: number, d: number, color?: string }>,
 *   palette?: { metal: string, panel: string, accent: string, light: string, grime: string }
 * }} spec
 * @returns {THREE.Group}
 */
export function createPrimitive({ boxes, palette }) {
  if (!Array.isArray(boxes)) throw new Error('[primitives] boxes должен быть массивом');
  if (!boxes.length) throw new Error('[primitives] нечего строить: boxes пуст');
  if (palette) paletteKey(palette);

  const group = new THREE.Group();
  group.name = 'primitive';

  boxes.forEach(function (box, i) {
    if (!box || typeof box !== 'object' || Array.isArray(box)) {
      throw new Error('[primitives] boxes[' + i + ']: ожидался объект коробки');
    }
    const size = sizeOf(box, i);
    const offset = offsetOf(box, i);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(size.w, size.h, size.d),
      materialOf(colorOf(box, palette))
    );
    mesh.position.set(offset.x, offset.y + size.h / 2, offset.z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'primitive-box-' + i;
    group.add(mesh);
  });

  return group;
}

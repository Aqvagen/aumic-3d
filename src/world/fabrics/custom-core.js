/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/custom-core.js · ядро своих JS-объектов.
   Здесь дописываются фабрики; ничего другого этот файл не делает.
   Как добавить свой объект:
     1. написать ниже function myProp(ctx) { ... return group; }
        (ctx.THREE, ctx.params, ctx.palette) — низ объекта на y = 0, центр
        по XZ в (0,0): так же строят фабрики ./primitives.js и ./props.js;
     2. в registerAll вызвать registerCustom('my_prop', myProp);
     3. в данных комнаты: "type": "custom", "kind": "my_prop", "params": {…}.
   Размеры и цвета — из params объекта: в коде ни чисел, ни цветов, кроме
   PILLAR_DEFAULTS ниже — запасных значений образца на случай пустых params.
   Материал собирается по assets/data/materials.json → defaults (как в
   ./primitives.js): цвет — свой из params, иначе из палитры модуля.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import { reflectIntensity } from './materials.js';

const DEFAULTS = MATS.defaults;
const HEX = /^#[0-9a-fA-F]{6}$/;
/* запасной цвет, если ни params, ни палитры нет: сталь из materials.json */
const STEEL = (MATS.materials.steel && MATS.materials.steel.color) || null;

/* запасные параметры образца: метры и поля params, которые он читает.
   Это пример, а не движок: в объекте данных те же поля в params главнее. */
const PILLAR_DEFAULTS = {
  w: 0.24, d: 0.24, h: 1.6,          /* стойка: сечение и высота */
  capW: 0.36, capD: 0.36, capH: 0.06  /* оголовок: сечение и толщина */
};

/* ── служебное ─────────────────────────────────────────────────────────── */
function positive(value, dflt) {
  const v = Number(value);
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

/* цвет: свой из params, иначе из палитры, иначе сталь из materials.json;
   молча серым не красим — без цвета не строим */
function colorOf(own, fallback) {
  const mine = typeof own === 'string' ? own.trim() : '';
  if (HEX.test(mine)) return mine;
  const alt = typeof fallback === 'string' ? fallback.trim() : '';
  if (HEX.test(alt)) return alt;
  if (HEX.test(STEEL || '')) return STEEL;
  throw new Error('[custom-core] нет цвета «#rrggbb»: ни в params, ни в палитре, ни в materials.json');
}

function materialOf(THREE_M, color) {
  return new THREE_M.MeshStandardMaterial({
    color: new THREE_M.Color(color),
    roughness: DEFAULTS.roughness,
    metalness: DEFAULTS.metalness,
    /* отражения — по классу поверхности (textures.json → fabrics.reflect) */
    envMapIntensity: reflectIntensity(null, null, 'prop')
  });
}

function boxOf(THREE_M, group, size, y, color, name) {
  const mesh = new THREE_M.Mesh(new THREE_M.BoxGeometry(size[0], size[1], size[2]), materialOf(THREE_M, color));
  mesh.position.set(0, y + size[1] / 2, 0);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = name;
  group.add(mesh);
  return mesh;
}

/* ── образец: стойка из двух коробок ──────────────────────────────────── */
/**
 * sample_pillar: стойка (стойка + оголовок), две коробки, низ на y = 0.
 * params: { w, d, h, capW, capD, capH, color, capColor } — любое поле
 * необязательно, отсутствующее берётся из PILLAR_DEFAULTS или палитры.
 * @param {{ THREE: object, params: object, palette: object|null }} ctx
 * @returns {object} THREE.Group
 */
function samplePillar(ctx) {
  const T = ctx.THREE;
  const p = ctx.params || {};
  const palette = ctx.palette || {};

  const w = positive(p.w, PILLAR_DEFAULTS.w);
  const d = positive(p.d, PILLAR_DEFAULTS.d);
  const h = positive(p.h, PILLAR_DEFAULTS.h);
  const capW = positive(p.capW, PILLAR_DEFAULTS.capW);
  const capD = positive(p.capD, PILLAR_DEFAULTS.capD);
  const capH = positive(p.capH, PILLAR_DEFAULTS.capH);

  const group = new T.Group();
  group.name = 'sample_pillar';
  boxOf(T, group, [w, h, d], 0, colorOf(p.color, palette.metal), 'sample-pillar-post');
  boxOf(T, group, [capW, capH, capD], h, colorOf(p.capColor, palette.accent), 'sample-pillar-cap');
  return group;
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Регистрирует все свои фабрики. Зовётся один раз из ./builder.js.
 * @param {(kind: string, factory: Function) => void} registerCustom registerCustom из ./custom.js
 * @returns {void}
 */
export function registerAll(registerCustom) {
  if (typeof registerCustom !== 'function') throw new Error('[custom-core] registerAll ждёт функцию registerCustom');
  registerCustom('sample_pillar', samplePillar);
  /* свои фабрики — строками ниже: registerCustom('my_prop', myProp); */
}

/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/props.js · фабрики пропсов: терминал, шкаф, ящик,
   дверь, лампа. Размеры в метрах, центр по (0,0), низ на y = 0.
   У лампы центр XZ — по монтажной планке (она вешается на стену),
   низ тоже на y = 0.
   Вид, числа и материалы — из tools/style-stand.html через ./materials.js.
   Точка расширения: каждая фабрика первым делом спрашивает tryGlb(kind);
   если готовая модель не зарегистрирована, строится примитивами.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import {
  FABRICS, paletteKey, tryGlb, propMaterial, propBlobMaterial, propGlowMaterial, wallMaterial
} from './materials.js';

/* ── геометрия по описанию из конфига ─────────────────────────────────── */
function geometryOf(part) {
  switch (part.shape) {
    case 'box':
      return new THREE.BoxGeometry(part.size[0], part.size[1], part.size[2]);
    case 'plane':
      return new THREE.PlaneGeometry(part.size[0], part.size[1]);
    case 'cyl':
      /* seg не задан — Three возьмёт дефолт (32): в конфиге его может не быть */
      return new THREE.CylinderGeometry(part.rTop, part.rBottom, part.h, part.seg, 1, part.open === true);
    case 'sphere':
      return new THREE.SphereGeometry(part.r, part.segW, part.segH);
    case 'torus':
      return new THREE.TorusGeometry(part.r, part.tube, part.segR, part.segT);
    default:
      throw new Error('[props] неизвестная форма «' + part.shape + '»');
  }
}

function materialOfPart(part, palette) {
  if (part.faces) return part.faces.map(function (role) { return propMaterial(role, palette); });
  if (part.mat) return propMaterial(part.mat, palette);
  throw new Error('[props] у детали «' + (part.name || part.shape) + '» нет материала');
}

function partMesh(part, palette, nodes) {
  const mesh = new THREE.Mesh(geometryOf(part), materialOfPart(part, palette));
  mesh.name = part.name || part.shape;
  if (part.pos) mesh.position.fromArray(part.pos);
  if (part.rot) mesh.rotation.fromArray(part.rot);
  mesh.castShadow = part.cast !== false;
  mesh.receiveShadow = part.receive !== false;
  if (part.node) {
    const node = nodes[part.node];
    if (!node) throw new Error('[props] нет узла «' + part.node + '»');
    node.add(mesh);
  } else {
    nodes.$root.add(mesh);
  }
  return mesh;
}

/* ── сборка по описанию: узлы с поворотом, детали, тень под предметом ─── */
function buildParts(config, palette) {
  const nodes = { $root: new THREE.Group() };
  const N = config.nodes || {};
  for (const name of Object.keys(N)) {
    const node = new THREE.Group();
    node.name = name;
    if (N[name].pos) node.position.fromArray(N[name].pos);
    if (N[name].rot) node.rotation.fromArray(N[name].rot);
    nodes[name] = node;
    nodes.$root.add(node);
  }
  for (const part of config.parts) partMesh(part, palette, nodes);
  addBlob(nodes.$root, config.blob);
  return nodes.$root;
}

function addBlob(root, blob) {
  if (!blob) return;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(blob.size[0], blob.size[1]), propBlobMaterial());
  mesh.rotation.x = -Math.PI / 2;
  /* yM < 0 уронил бы тень под пол: держим её на полу, а не под ним */
  mesh.position.y = Math.max(0, blob.yM);
  mesh.name = 'prop-blob';
  root.add(mesh);
}

/* ── посадка: низ на y = 0, центр по XZ (у лампы XZ не трогаем) ───────── */
function meshBounds(root) {
  const box = new THREE.Box3();
  root.updateMatrixWorld(true);
  root.traverse(function (o) {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld));
  });
  return box;
}

function seat(root, config, name) {
  const box = meshBounds(root);
  if (!box.isEmpty()) {
    root.position.y -= box.min.y;
    if (config.seatCenter !== 'mount') {
      root.position.x -= (box.min.x + box.max.x) / 2;
      root.position.z -= (box.min.z + box.max.z) / 2;
    }
  }
  const group = new THREE.Group();
  group.name = name;
  group.add(root);
  return group;
}

function propConfig(name) {
  const config = FABRICS.props[name];
  if (!config) throw new Error('[props] нет описания пропса «' + name + '»');
  return config;
}

/* примитивный путь: конфиг → узлы и детали → посадка */
function primitive(name, palette) {
  const config = propConfig(name);
  return seat(buildParts(config, palette), config, name);
}

function scaleUV(geo, ku, kv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ku, uv.getY(i) * kv);
  uv.needsUpdate = true;
}

/**
 * Терминал: корпус, столешница, экран на стойке, клавиатура, индикатор.
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string } }} spec
 * @returns {THREE.Group}
 */
export function createTerminal({ palette }) {
  const swap = tryGlb('terminal');
  if (swap) return swap;
  paletteKey(palette);
  return primitive('terminal', palette);
}

/**
 * Шкаф: стальной корпус, дверь с вентиляцией на лицевой грани, плинтус, кант.
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string } }} spec
 * @returns {THREE.Group}
 */
export function createLocker({ palette }) {
  const swap = tryGlb('locker');
  if (swap) return swap;
  paletteKey(palette);
  return primitive('locker', palette);
}

/**
 * Ящик: прорезиненный корпус, металлические уголки и стяжки.
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string } }} spec
 * @returns {THREE.Group}
 */
export function createCrate({ palette }) {
  const swap = tryGlb('crate');
  if (swap) return swap;
  paletteKey(palette);
  return primitive('crate', palette);
}

/**
 * Дверь: полотно с панелями стены, стальная коробка, ручка, световой индикатор.
 * Полотно шириной w и высотой h; коробка добавляет 2 × widthM по бокам и topM сверху.
 * GLB-подмена идёт как есть: w и h размеры модели не меняют, но проверяются
 * на обоих путях — подменённая дверь не должна молча собираться на w = 0.
 * Тень под порогом (blob из конфига) ставится тоже до подмены: она часть вида
 * двери, а не примитивной сборки.
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string }, w: number, h: number }} spec
 * @returns {THREE.Group}
 */
export function createDoor({ palette, w, h }) {
  /* проверка до подмены: на GLB-пути прежний return прятал её от вызывающего */
  if (!(w > 0) || !(h > 0)) throw new Error('[props] w и h двери должны быть больше нуля');

  const config = propConfig('door');
  const swap = tryGlb('door');
  if (swap) {
    addBlob(swap, config.blob);
    return swap;
  }
  paletteKey(palette);

  const L = config.leaf, F = config.frame, H = config.handle, I = config.indicator;
  const root = new THREE.Group();
  root.name = 'door-body';

  const thick = L.thicknessM;
  const fw = F.widthM, fd = F.depthM, top = F.topM, sill = F.sillM;

  /* полотно: панели стены на обе широкие грани, торцы сталью */
  const leafGeo = new THREE.BoxGeometry(w, h, thick);
  scaleUV(leafGeo, w / FABRICS.wall.tileM[0], h / FABRICS.wall.tileM[1]);
  const face = wallMaterial(palette), edge = propMaterial(L.edge, palette);
  const leaf = new THREE.Mesh(leafGeo, [edge, edge, edge, edge, face, face]);
  leaf.position.set(0, sill + h / 2, 0);
  leaf.castShadow = true;
  leaf.receiveShadow = true;
  leaf.name = 'door-leaf';
  root.add(leaf);

  /* коробка: косяки, перекладина, порог */
  const frameMat = propMaterial(F.mat, palette);
  const jambH = sill + h + top;
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(fw, jambH, fd), frameMat);
    jamb.position.set(sx * (w / 2 + fw / 2), jambH / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    jamb.name = 'door-jamb';
    root.add(jamb);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, top, fd), frameMat);
  lintel.position.set(0, sill + h + top / 2, 0);
  lintel.castShadow = true;
  lintel.receiveShadow = true;
  lintel.name = 'door-lintel';
  root.add(lintel);
  const threshold = new THREE.Mesh(new THREE.BoxGeometry(w + fw * 2, sill, fd), frameMat);
  threshold.position.set(0, sill / 2, 0);
  threshold.receiveShadow = true;
  threshold.name = 'door-threshold';
  root.add(threshold);

  /* ручка: накладка на полотне и рычаг наружу */
  const handleFace = thick / 2 + H.zM;
  const hx = w / 2 - H.insetXM;
  const hy = sill + h * H.yFrac;
  const hz = handleFace + H.sizeM[2] / 2;
  const handleMat = propMaterial(H.mat, palette);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(H.sizeM[0], H.sizeM[1], H.sizeM[2]), handleMat);
  plate.position.set(hx, hy, hz);
  plate.castShadow = true;
  plate.name = 'door-handle';
  root.add(plate);
  const lever = new THREE.Mesh(new THREE.BoxGeometry(H.barM[0], H.barM[1], H.barM[2]), handleMat);
  lever.position.set(hx, hy, hz + H.sizeM[2] / 2 + H.barM[2] / 2);
  lever.castShadow = true;
  lever.name = 'door-lever';
  root.add(lever);

  /* индикатор доступа */
  const indicator = new THREE.Mesh(
    new THREE.BoxGeometry(I.sizeM[0], I.sizeM[1], I.sizeM[2]),
    propMaterial(I.mat, palette)
  );
  indicator.position.set(w / 2 - I.insetXM, sill + h * I.yFrac, handleFace + I.zM + I.sizeM[2] / 2);
  indicator.name = 'door-indicator';
  root.add(indicator);

  return seat(root, config, 'door');
}

/* ── препятствия боя: укрытие, препятствие, бортик ─────────────────────────
   Объекты типов cover (укрытие), obstacle (препятствие) и barrier (бортик):
   низ на y = 0, центр по XZ, габарит — w, d, h объекта, а числа умолчания и
   роли материалов (body — тело, trim — юбка, кант, стойки) лежат в
   fabrics.props.blocks файла assets/data/textures.json. Взаимодействия у них
   нет: это только препятствие, коллайдер по габариту ставит builder. Готовая
   модель подменяет вид тем же путём, что у crate (tryGlb), а поле model
   объекта читает уже builder. */
function positiveNum(value, dflt) {
  const v = Number(value);
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

/**
 * Препятствие: тело в стальной юбке, кант сверху, стойки по углам, тень под
 * низом. Габарит задаёт объект, умолчания — данные.
 * @param {'cover'|'obstacle'|'barrier'} kind
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string },
 *   w?: number, d?: number, h?: number }} spec
 * @returns {THREE.Group}
 */
export function createBlock(kind, { palette, w, d, h }) {
  const name = typeof kind === 'string' ? kind.trim() : '';
  const blocks = FABRICS.props.blocks && typeof FABRICS.props.blocks === 'object' ? FABRICS.props.blocks : {};
  const config = blocks[name];
  if (!config || typeof config !== 'object') throw new Error('[props] нет описания препятствия «' + name + '»');

  const swap = tryGlb(name);
  if (swap) return swap;
  paletteKey(palette);

  const W = positiveNum(w, config.w);
  const D = positiveNum(d, config.d);
  const H = positiveNum(h, config.h);
  if (!(W > 0) || !(D > 0) || !(H > 0)) {
    throw new Error('[props] у препятствия «' + name + '» w, d и h должны быть больше нуля');
  }

  const body = propMaterial(config.body, palette);
  const trim = propMaterial(config.trim, palette);
  const skirtM = positiveNum(config.skirtM, 0);
  const capM = positiveNum(config.capM, 0);
  const postM = positiveNum(config.postM, 0);

  const root = new THREE.Group();
  root.name = 'block-body';

  /* тело между юбкой и кантом */
  const bodyH = H - skirtM - capM;
  if (bodyH > 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(W, bodyH, D), body);
    mesh.position.set(0, skirtM + bodyH / 2, 0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'block-face';
    root.add(mesh);
  }

  /* юбка: тёмный пояс у пола, в габарите тела — препятствие считается по нему */
  if (skirtM > 0) {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(W, skirtM, D), trim);
    skirt.position.y = skirtM / 2;
    skirt.castShadow = true;
    skirt.receiveShadow = true;
    skirt.name = 'block-skirt';
    root.add(skirt);
  }

  /* кант: верхняя плита в габарите тела */
  if (capM > 0) {
    const cap = new THREE.Mesh(new THREE.BoxGeometry(W, capM, D), trim);
    cap.position.y = H - capM / 2;
    cap.castShadow = true;
    cap.name = 'block-cap';
    root.add(cap);
  }

  /* стойки по углам: у укрытия и бортика читается каркас */
  if (postM > 0 && postM < W && postM < D) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(postM, H, postM), trim);
        post.position.set(sx * (W - postM) / 2, H / 2, sz * (D - postM) / 2);
        post.castShadow = true;
        post.name = 'block-post';
        root.add(post);
      }
    }
  }

  addBlob(root, config.blob);
  return seat(root, config, name);
}

/**
 * Лампа: монтажная планка, кронштейн, отражатель, колба, PointLight и свечение.
 * @param {{ palette: { metal: string, panel: string, accent: string, light: string, grime: string }, intensity?: number }} spec
 * @returns {THREE.Group}
 */
export function createLamp({ palette, intensity }) {
  const swap = tryGlb('lamp');
  if (swap) return swap;
  paletteKey(palette);

  const config = propConfig('lamp');
  const root = buildParts(config, palette);
  const L = config.light;
  const power = typeof intensity === 'number' && intensity >= 0 ? intensity : L.intensity;

  const light = new THREE.PointLight(new THREE.Color(palette.light), power, L.distance, L.decay);
  light.position.fromArray(L.pos);
  light.castShadow = true;
  light.shadow.mapSize.set(L.shadow, L.shadow);
  light.shadow.bias = L.bias;
  light.shadow.camera.near = L.near;
  /* distance = 0 у PointLight значит «без ограничения», но у фрустума теней
     far = 0 — пустой фрустум и ни одной тени: подменяем далёкой границей */
  light.shadow.camera.far = L.distance > 0 ? L.distance : L.shadowFarFallback;
  light.name = 'lamp-light';
  root.add(light);

  const glow = new THREE.Sprite(propGlowMaterial(palette));
  glow.position.fromArray(config.glow.pos);
  glow.scale.set(config.glow.scale, config.glow.scale, 1);
  glow.name = 'lamp-glow';
  root.add(glow);

  return seat(root, config, 'lamp');
}

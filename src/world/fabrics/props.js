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
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import {
  FABRICS, paletteKey, tryGlb, propMaterial, propBlobMaterial, propGlowMaterial, doorMaterial
} from './materials.js';

/* ── геометрия по описанию из конфига ─────────────────────────────────── */
/* Узкая фаска в исходном габарите. Внешние вершины соседних граней
   совпадают, их нормали общие. Внутренний прямоугольник остаётся плоским. */
function caseGeometry(w, h, d, tile = 0) {
  const spec = FABRICS.props.bevel;
  const size = Math.min(w, h, d);
  const r = size >= spec.minSizeM ? Math.min(size * spec.maxFraction, spec.radiusM) : 0;
  const segments = r ? 3 : 1;
  const geo = new THREE.BoxGeometry(w, h, d, segments, segments, segments);
  const { position, normal, uv } = geo.attributes;
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const half = [w / 2, h / 2, d / 2];
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i);
    const uSize = normal.getX(i) ? d : w, vSize = normal.getY(i) ? d : h;
    if (r) {
      for (let axis = 0; axis < 3; axis++) {
        const a = p.getComponent(axis), sign = Math.sign(a);
        n.setComponent(axis, Math.abs(a) > half[axis] * 0.5 ? sign : 0);
        p.setComponent(axis, sign * (half[axis] - r));
      }
      n.normalize();
      p.addScaledVector(n, r);
      position.setXYZ(i, p.x, p.y, p.z);
      normal.setXYZ(i, n.x, n.y, n.z);
    }
    const u = uv.getX(i), v = uv.getY(i);
    const x = u === 0 || u === 1 ? u * uSize : u < 0.5 ? r : uSize - r;
    const y = v === 0 || v === 1 ? v * vSize : v < 0.5 ? r : vSize - r;
    uv.setXY(i, x / (tile || uSize), y / (tile || vSize));
  }
  return geo;
}

/* Смежные группы с одной поверхностью рисуются одним вызовом. */
export function groupFaces(geo, faces) {
  if (!Array.isArray(faces)) return;
  const groups = geo.groups;
  for (let i = groups.length - 1; i > 0; i--) {
    if (faces[groups[i - 1].materialIndex] !== faces[groups[i].materialIndex]) continue;
    groups[i - 1].count += groups[i].count;
    groups.splice(i, 1);
  }
}

function geometryOf(part) {
  switch (part.shape) {
    case 'box':
      return caseGeometry(...part.size);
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
  groupFaces(mesh.geometry, mesh.material);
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

const A = MATS.architecture;
const S = A.shell;
const V = S.service;
/* Один бесшовный образец шлифовки на все профили. Зелёный канал задаёт
   шероховатость, светлые потёртости на скосах заданы цветами вершин. */
function brushedSteel() {
  const { px, grain, brush, seed } = A.finish;
  const pixels = new Uint8Array(px * px * 4);
  let state = seed;
  const random = () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
  for (let x=0; x<px; x++) {
    const line = random() * brush;
    for (let y=0; y<px; y++) {
      const u = x * 2 * Math.PI / px, v = y * 2 * Math.PI / px;
      const stain = (1 + Math.sin(3*u + Math.sin(v*5)) * Math.cos(2*v + Math.sin(u*4))) / 2;
      const value = Math.round(255 * (1 - line - grain * random() - stain * brush));
      const i = (x + y * px) * 4;
      pixels[i] = pixels[i+1] = pixels[i+2] = value;
      pixels[i+3] = 255;
    }
  }
  const tex = new THREE.DataTexture(pixels, px, px);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = tex.needsUpdate = true;
  return tex;
}
const brushed = brushedSteel();

/* Профили собираются прямо в один буфер на узел. Локальная XY — плоскость
   накладки, +Z — наружу. У каждого контура срезаны углы, передняя кромка
   скошена. Оборот скрыт опорной поверхностью. */
function profiles(root, name, luminous = false, service = false) {
  const points = [], colors = [], uv = [];
  const tint = new THREE.Color();
  const wear = new THREE.Color(A.lip);
  const basis = new THREE.Euler();
  const rotated = new THREE.Vector3();
  function panel(x, y, z, w, h, depth, paint, corner = A.bevelM) {
    if (Math.min(w, h, depth) <= 0) return;
    const b = Math.min(A.bevelM, depth * .6, w / 6, h / 6);
    const c = Math.min(corner, w * .35, h * .35);
    const contour = (inset, dz) => {
      const u = w / 2 - inset, v = h / 2 - inset, k = c * (1 - inset / Math.min(w, h));
      return [[-u+k,-v],[u-k,-v],[u,-v+k],[u,v-k],[u-k,v],[-u+k,v],[-u,v-k],[-u,-v+k]]
        .map(([px,py]) => new THREE.Vector3(x+px,y+py,z+dz));
    };
    const tri = (p,q,r) => {
      for (const v of [p,q,r]) {
        const u = w > h ? v.y : v.x, t = w > h ? v.x : v.y;
        uv.push((u+v.z)/A.finish.tileM,t/A.finish.tileM);
        rotated.copy(v).applyEuler(basis);
        points.push(rotated.x,rotated.y,rotated.z);
        colors.push(tint.r,tint.g,tint.b);
      }
    };
    tint.set(paint);
    // Узкие шины и ламели занимают несколько пикселей. Достаточно одного
    // наклонного профиля с четырьмя скосами и без закрытой задней грани.
    if (service && Math.min(w,h) <= V.flangeM) {
      const corners = (a, dz) => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sy]) =>
        new THREE.Vector3(x+sx*(w/2-a),y+sy*(h/2-a),z+dz));
      const base = corners(0,0), top = corners(b,depth);
      tri(top[0],top[1],top[2]); tri(top[0],top[2],top[3]);
      if (paint !== A.seal) tint.lerp(wear, A.finish.wear);
      for(let i=0;i<4;i++) {
        const j=(i+1)%4;
        tri(base[i],base[j],top[j]); tri(base[i],top[j],top[i]);
      }
      return;
    }
    const back = contour(0,0), rim = contour(0,depth-b), front = contour(b,depth);
    for (let i=1; i<7; i++) tri(front[0],front[i],front[i+1]);
    for (let i=0; i<8; i++) {
      const j = (i+1)%8;
      tint.set(paint);
      tri(back[i],back[j],rim[j]); tri(back[i],rim[j],rim[i]);
      if (!luminous && paint !== A.seal) tint.lerp(wear, A.finish.wear);
      tri(rim[i],rim[j],front[j]); tri(rim[i],front[j],front[i]);
    }
  }
  // Сначала положить крышку горизонтально, потом ориентировать вдоль стены.
  panel.pose = (rx, ry) => basis.set(rx, ry, 0, service ? 'YXZ' : 'XYZ');
  panel.finish = () => {
    if (!points.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points,3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
    geo.computeVertexNormals();
    const mat = luminous
      ? new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color().multiplyScalar(A.lampIntensity) })
      : new THREE.MeshStandardMaterial({ vertexColors: true, map: brushed, roughnessMap: brushed, ...A.metal });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = !luminous;
    mesh.name = name;
    root.add(mesh);
  };
  return panel;
}

/* Глубина отсчитывается от утопленной обшивки. Задняя сторона внешней
   стены за пределами комнаты, у перегородок читаются обе стороны. */
function wallBays(panel, root, w, h, axis, t, face) {
  const glass = root.userData.style === 'glass';
  const grate = root.userData.style === 'grate';
  const rib = root.getObjectByName('wall-rib');
  const bays = rib ? root.children.filter(n => n.name === 'wall-rib').length - 1
    : Math.max(1, Math.round(w / (grate ? A.panelPitchM : S.bayM)));
  const pitch = w / bays;
  const inset = glass ? 0 : Math.min(S.insetM,t/4);
  const z = t/2 - inset;
  // Торцевые стойки переборки задают глубину коллайдера. Вставки
  // между стойками не выходят из исходного профиля общей накладки.
  const d = inset + (rib ? 0 : FABRICS.wall.trim.overhangM);
  const post = Math.min(S.postM,pitch / 4);
  const skirt = S.skirtM, rail = S.lintelM;
  for (const side of face ? [face] : [-1,1]) {
    panel.pose(0,(axis === 'z' ? Math.PI/2 : 0) + (side < 0 ? Math.PI : 0));
    for (let i=0; i<=bays; i++) {
      const end = !i || i===bays;
      const x = -w/2 + i*pitch + (end ? (i ? -1 : 1)*post/2 : 0);
      if (!rib) {
        panel(x,h/2,z,post,h,d*.62,S.anodized);
        panel(x,(h+skirt*1.4-rail*1.6)/2,z+d*.62,post*.58,h-skirt*1.4-rail*1.6,d*.38,S.alloy);
        panel(x,skirt*.7,z+d*.62,post,skirt*1.36,d*.38,A.plate);
        panel(x,h-rail,z+d*.62,post,rail,d*.38,S.ochre);
      }
      if (!i || glass) continue;
      const mid = x - pitch/2 + (end ? post/2 : 0);
      const span = pitch - 2*post - A.jointM;
      panel(mid,skirt/2,z,span,skirt,d*.72,A.plate);
      panel(mid,skirt*.62,z+d*.72,span*.9,rail*.53,d*.28,A.seal);
      const variant = (i + (axis === 'z' ? 1 : 0) + (side < 0 ? 2 : 0)) % 4;
      // Магистраль проходит через секции под верхним поясом. Крайние
      // хомуты привязаны к силовым стойкам. Часть трассы закрыта кожухами.
      const run = h - V.runM*.76;
      panel(mid,run,z,span,V.runM,d*.32,V.duct);
      for (const s of [-1,1]) {
        panel(mid,run+s*V.pipeM*.82,z+d*.32,span-A.jointM,V.pipeM,d*.38,s>0?V.copper:V.feed);
        panel(mid+s*(span/2-V.flangeM),run,z+d*.7,V.flangeM,V.runM,d*.3,S.alloy);
      }
      if (variant === 1 || rib)
        panel(mid,run,z+d*.7,span*.55,V.runM,d*.3,V.clad,A.cornerM);
      if (grate) {
        // На решётке широкий противоударный фартук с парой опор,
        // вентиляционные окна над и под ним остаются открытыми.
        const y = h*.45;
        panel(mid,y,z,span,V.apronM,d*.5,V.duct,A.cornerM);
        panel(mid,y,z+d*.5,span*.65,skirt,d*.32,V.clad,V.cornerM);
        panel(mid,y,z+d*.82,span*.38,V.grilleM,d*.18,A.seal);
        for (const sign of [-1,1]) {
          const shoulder = mid+sign*span*.42;
          panel(shoulder,y,z+d*.5,post*.8,V.apronM,d*.5,V.guard);
          for (const dir of [-1,1]) {
            const top = dir>0 ? h - V.runM*1.26 : skirt;
            const from = y + dir*V.apronM/2;
            panel(shoulder,(top+from)/2,z,V.flangeM,Math.abs(top-from),d*.82,S.alloy);
          }
        }
      } else if (variant===0 || variant===3) {
        const width = Math.min(span*.85, A.panelPitchM);
        const center = h - rail*2.65;
        panel(mid,center,z,width,skirt,d*.48,A.seal);
        for (let j=-1;j<=1;j++)
          panel(mid,center+j*A.railM*1.28,z+d*.48,width*.92,S.finM,d*.52,A.steel);
      } else if (span > 2*V.apronM) {
        const x = mid + (variant===1 ? 1 : -1)*span*.24;
        const cover = Math.min(span*.41,A.panelPitchM);
        const y = h*.53;
        panel(x,y,z,cover,h*.61,d*.38,V.duct,V.cornerM);
        panel(x,y,z+d*.38,cover-V.clipM,h*.61-V.clipM,d*.42,variant===1?V.clad:S.alloy,V.cornerM);
        for (const s of [-1,1]) {
          panel(x,y+s*h*.2,z+d*.8,cover*.66,V.pipeM,d*.2,S.anodized);
          panel(x+s*cover*.29,y,z+d*.8,V.clipM,skirt,d*.2,V.copper);
        }
      }
    }
  }
}

export function fitWallProfiles(root, w, h, axis, detailed, face = 0) {
  const body = root.getObjectByName('wall-body');
  if (!body || w < A.housingM || h < A.housingM) return;
  const wall = FABRICS.wall, trim = wall.trim;
  const t = body.geometry.parameters[axis === 'x' ? 'depth' : 'width'];
  const rib = root.getObjectByName('wall-rib');
  const ribWidth = rib ? rib.geometry.parameters[axis === 'x' ? 'width' : 'depth'] : 0;
  const cap = root.children.find(child => child.position.y === h && child.isMesh);
  if (!cap) return;
  const panel = profiles(root, 'wall-profiles', false, detailed);
  if (detailed) wallBays(panel,root,w,h,axis,t,face);
  if (!Array.isArray(body.material)) {
    panel.finish();
    return;
  }
  const depth = Math.min(A.capDepthM, trim.heightM / 2);
  // Снимаем слой под крышки. Общий габарит секции остаётся прежним.
  cap.scale.y = 1 - depth / trim.heightM;
  cap.position.y -= depth / 2;
  const y = h + trim.heightM / 2 - depth;
  const count = Math.max(1, Math.round(w / A.panelPitchM)), pitch = w / count;
  panel.pose(-Math.PI / 2, axis === 'x' ? 0 : Math.PI / 2);
  for (let i = 0; i < count; i++) {
    const x = (i + .5) * pitch - w / 2;
    panel(x,0,y,pitch-A.jointM,t,depth*.55,A.seal);
    for (const s of [-1,1]) {
      panel(x,s*t*.23,y+depth*.55,pitch-2*A.jointM,t*.32,depth*.45,A.steel);
    }
    if (detailed) {
      panel(x,0,y+depth*.55,pitch-2*A.jointM,t*.12,depth*.45,V.copper);
      for (const s of [-1,1])
        panel(x+s*pitch*.39,s*t*.44,y+depth*.55,V.clipM,t*.09,depth*.45,V.latch);
    }
  }
  for (const s of [-1,1]) {
    const edge = Math.max(trim.overhangM, ribWidth / 2);
    const d = Math.min(depth, edge);
    panel.pose(0, (axis === 'x' ? Math.PI / 2 : 0) + (s < 0 ? Math.PI : 0));
    // У переборки край уже занят стойкой, заглубляем только торцевые стойки.
    if (rib) {
      const key = axis === 'x' ? 'x' : 'z';
      const post = root.children.find(n => n.name === 'wall-rib' && s*n.position[key] > w/2 - A.jointM);
      if (post) post.position[key] -= s*d;
    }
    const z = w/2 + edge - d;
    panel(0,h/2,z,t*.93,h,d*.45,A.seal);
    for (const sign of [-1,1]) {
      panel(sign*t*.38,h/2,z+d*.45,t*.12,h*.97,d*.55,A.lip);
    }
    const plates = detailed ? [[.17,.29,S.alloy],[.53,.36,A.plate],[.9,.15,S.alloy]]
      : [[.17,.31,A.plate],[.57,.46,A.steel],[.9,.16,A.plate]];
    for (const [frac, size, paint] of plates) {
      panel(0,h*frac,z+d*.45,t*.56,h*size,d*.55,paint);
    }
    if (detailed) for (let i=0;i<3;i++)
      panel(0,h*(.734+i*.026),z+d*.45,t*.52,S.finM,d*.55,S.alloy);
    for (const frac of [.33,.81]) panel(0,h*frac,z+d*.45,t*.57,h*.014,d*.55,A.paint);
  }
  panel.finish();
}

function glazing(root,w,h,x,y,z) {
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(w,h),new THREE.MeshStandardMaterial(S.glass));
  glass.name = 'equipment-glass';
  glass.position.set(x,y,z);
  root.add(glass);
}

// Съёмная кассета охлаждения на неподвижной крыше шкафа или автомата.
function serviceCover(p, x, z, top, w, d) {
  const b = A.bevelM;
  p.pose(-Math.PI/2,0);
  p(x,-z,top,w*.91,d*.89,b,V.duct,A.cornerM);
  p(x+w*.13,-z,top+b,w*.54,d*.78,b*2,V.clad,A.cornerM);
  p(x+w*.13,-z,top+3*b,w*.38,V.pipeM,b,S.anodized);
  for (let i=-2;i<=2;i++)
    p(x-w*.26,-z+d*.14*i,top+b,w*.23,S.finM,b*2,V.feed);
  for (const s of [-1,1])
    p(x+w*.28,-z+s*d*.32,top+3*b,V.clipM,S.finM,b,V.guard);
  p.pose(0,0);
}

/* Габариты монтажных плит совпадают с локальными осями конкретных
   моделей. Комплект ставится на корень, вне иерархии клипа GLB. */
export function fitEquipment(root, object) {
  const file = root.userData.glb?.url?.split('/').pop();
  const mount = S.machines[file];
  const kind = object.type;
  if (file === 'restraint-bench-locker.glb') {
    // Поворотная дверца и её траектория свободны, крепёж на крыше.
    const p = profiles(root,'equipment-profiles',false,true);
    const { x,z,top,width,depth } = V.locker;
    serviceCover(p,x,z,top,width,depth);
    for (const s of [-1,1]) {
      const edge = x+s*(width-V.pipeM)/2;
      p(edge,top*.52,z+depth/2,V.pipeM,top*.88,A.bevelM,V.clad);
      p(edge,top*.77,z+depth/2+A.bevelM,V.pipeM,V.apronM,A.bevelM,V.guard);
    }
    p.finish();
    return;
  }
  if (!mount && (file || !['terminal','crate','locker'].includes(kind))) return;
  const p = profiles(root,'equipment-profiles',false,true);
  const r = A.railM, b = A.bevelM, shoe = S.shoeM;
  const [w,h,d] = mount ? [mount.width,mount.y,mount.depth] : propConfig(kind).parts[0].size;
  const z = mount?.z ?? 0;
  const height = mount ? h : shoe;
  for (const turn of [0,Math.PI]) {
    p.pose(0,turn);
    const front = (turn ? -z : z) + d/2;
    for (const s of [-1,1]) {
      const x = s*(w/2-shoe);
      p(x,height/2,front,shoe*1.65,height,b*2,S.anodized);
      p(x,height*.64,front+b*2,shoe*1.4,height*.54,b,S.alloy);
      p(x,height*.64,front+b*3,r*.54,height*.45,b,A.seal);
    }
  }
  p.pose(0,0);
  if (mount) {
    if (file === 'arrival-checkpoint-kiosk.glb') {
      // Пояс под экраном, кассета охлаждения и боковые опоры стойки.
      p(0,.98,.17,.79,.38,r,A.seal,A.cornerM);
      for (let i=0;i<4;i++) p(0,.87+i*.07,.17+r,.65,S.finM,r*.46,V.feed);
      for (const s of [-1,1]) {
        p(s*.445,.7,.14,shoe,.99,r,V.clad,A.cornerM);
        p(s*.445,.81,.14+r,r,.51,b,V.duct);
        p(s*.445,.42,.14+r,V.clipM,.22,b,V.guard);
        p(s*.45,.21,.14,shoe*1.42,.16,shoe,S.anodized);
        p(s*.45,.21,.14+shoe,r,.087,b,A.lip);
        p.pose(0,s*Math.PI/2);
        p(s*.1,.73,.42,.46,.92,b,V.duct,A.cornerM);
        p(s*.1,.75,.42+b,.4,.8,b*2,V.clad,A.cornerM);
        p(s*.1,.75,.42+b*3,V.grilleM,.59,b,V.copper);
        p.pose(0,0);
      }
      glazing(root,.6,.34,0,.44,.214);
    } else {
      // Боковые кассеты не заходят на дверцу автомата и колесо модуля.
      const dispenser = file === 'supply-dispenser-animated.glb';
      for (const s of [-1,1]) {
        p.pose(0,s*Math.PI/2);
        const side = dispenser ? .44 : .7205;
        for (const y of [.46,1.29]) {
          p(0,y,side,d*.7,.65,b,A.seal,A.cornerM);
          p(0,y,side+b,d*.62,.54,b*2,S.alloy,A.cornerM);
          for (let j=0;j<3;j++)
            p(0,y+.08+j*r,side+b*3,d*.41,b*2,b,A.seal);
        }
      }
      serviceCover(p,0,0,mount.deck,w,d);
    }
  } else if (kind === 'crate') {
    for (const turn of [0,Math.PI/2,Math.PI,-Math.PI/2]) {
      p.pose(0,turn);
      p(0,h*.5,d/2,w*.78,h*.51,b,V.duct,A.cornerM);
      p(0,h*.5,d/2+b,w*.69,h*.39,b,V.feed,A.cornerM);
      for (const s of [-1,1]) p(s*w*.26,h*.5,d/2+b*2,r,h*.44,b,V.latch);
      p(0,h*.5,d/2+b*2,w*.27,V.clipM,b,A.seal);
    }
    p.pose(-Math.PI/2,0);
    p(0,0,h,w*.89,d*.89,b,A.plate,A.cornerM);
    p(0,0,h+b,w*.76,d*.69,b,S.ochre,A.cornerM);
    for (const s of [-1,1]) p(s*w*.26,0,h+2*b,r,d,r*.5,S.alloy);
  } else {
    for (const s of [-1,1]) {
      p(s*w*.44,h*.52,d/2,r,h*.8,r,S.alloy);
      p.pose(0,s*Math.PI/2);
      p(0,h*.5,w/2,d*.84,h*.65,b,A.seal,A.cornerM);
      p(0,h*.5,w/2+b,d*.69,h*.54,b,S.alloy,A.cornerM);
      p.pose(0,0);
    }
    if (kind === 'locker') {
      const cap = propConfig(kind).parts.find(part => part.name==='cap');
      serviceCover(p,0,0,cap.pos[1]+cap.size[1]/2,w,d);
      p(0,h*.8,d/2,w*.76,V.runM,b,V.duct,A.cornerM);
      for (let i=-1;i<=1;i++) p(0,h*.8+i*r,d/2+b,w*.58,S.finM,b,V.feed);
      p(0,h*.19,d/2,w*.78,V.apronM,b,V.clad,A.cornerM);
      p(0,h*.19,d/2+b,w*.51,V.grilleM,b,V.copper);
    } else if (kind === 'terminal') {
      const screen = root.getObjectByName('screen');
      if (screen) glazing(screen,.56,.34,0,0,.032);
      p(0,h*.41,d/2,w*.63,h*.32,b,A.seal);
      for (let j=0;j<3;j++) p(0,h*.32+j*r,d/2+b,w*.54,S.finM,b,S.alloy);
    }
  }
  p.finish();
}

function fitHatch(root, w, h, wallHeight, config, detailed) {
  const { frame: F, leaf: L } = config;
  const p = profiles(root,'door-profiles'), lamp = profiles(root,'door-lamps',true);
  const top = F.sillM + h + F.topM;
  const extra = Math.max(0, wallHeight - top);
  const rail = A.railM, lip = A.bevelM;
  const z = A.housingM, half = w/2;
  for (const turn of [0,Math.PI]) {
    p.pose(0,turn); lamp.pose(0,turn);
    if (detailed) {
      p(0,F.sillM/2,F.depthM/2,w, F.sillM,rail*2,S.alloy);
      p(0,F.sillM/2,F.depthM/2+rail*2,w*.83,F.sillM*.62,lip,A.seal);
      p(0,top-F.topM*1.9,L.thicknessM/2,w*.88,rail,rail,A.seal);
      for (const side of [-1,1]) {
        p(side*(half-rail*1.38),h/2+F.sillM,L.thicknessM/2,rail*.69,h,rail,A.seal);
        p(side*(half-rail*1.38),h/2+F.sillM,L.thicknessM/2+rail,lip,h*.88,lip,S.alloy);
      }
    }
    // Щит над проёмом и выступающая поперечина с утопленным световым окном.
    p(0,top+extra/2,0,w+2*F.widthM,extra,z*.75,A.plate);
    p(0,top+extra*.57,z*.75,w*.95,extra*.56,rail*.45,A.seal,A.cornerM);
    p(0,top+extra*.57,z*.75+rail*.45,w*.87,extra*.42,lip,A.steel,A.cornerM);
    p(0,top,F.depthM/2,w+2*z,z,z-F.depthM/2,A.steel,A.cornerM);
    p(0,top,z,w*.83,z*.66,rail*.45,A.seal);
    lamp(0,top,z+rail*.45,w*.54,rail*.72,lip,A.lamp);
    for (const side of [-1,1]) {
      const x = side*(half+rail);
      p(x,top/2,F.depthM/2,z,top,z-F.depthM/2,A.seal);
      p(x,top*.52,z,z*.72,top*.82,rail,A.steel,A.cornerM);
      p(x,top*.52,z+rail,z*.3,top*.58,lip,A.plate);
      p(side*(half-rail*.68),top/2,L.thicknessM/2,rail*.58,top,z*.66,A.lip);
      for (const frac of [.095,.91]) {
        p(x,top*frac,z,z*1.13,top*.16,rail*1.35,A.plate,A.cornerM);
        for (const dy of [-rail,rail]) p(x,top*frac+dy,z+rail*1.35,A.boltM,A.boltM,lip,A.lip);
      }
      lamp(x,top*.72,z+rail+lip,rail*.6,top*.12,lip,A.lamp);
      for (let i=0;i<3;i++) p(x,top*.22+i*rail,z+rail+lip,z*.62,rail*.48,lip,A.paint);
      // На створке повторяем скосы штампованной панели.
      for (const frac of [.17,.83]) {
        p(side*w*.36,F.sillM+h*frac,L.thicknessM/2,rail*.82,h*.21,rail*.6,A.steel);
      }
    }
    p(0,F.sillM+h*.5,L.thicknessM/2,w*.38,rail*2,rail*.68,A.seal);
    p(0,F.sillM+h*.5,L.thicknessM/2+rail*.68,w*.3,rail,lip,A.paint);
  }
  p.finish(); lamp.finish();
}

/** Дверь: гермополотно, стальная коробка, ручка, световой индикатор.
 * Высота стены передаётся только для проёма периметра. В перегородках
 * препятствие считается по габаритам двери, там остаётся штатная коробка.
 * GLB-подмена сохраняет собственные размеры.
 * @returns {THREE.Group}
 */
export function createDoor({ palette, w, h, wallHeight = 0, detailed = false }) {
  /* проверка до подмены: на GLB-пути прежний return прятал её от вызывающего */
  if (!(w > 0) || !(h > 0)) throw new Error('[props] w и h двери должны быть больше нуля');

  let config = propConfig('door');
  const swap = tryGlb('door');
  if (swap) {
    addBlob(swap, config.blob);
    return swap;
  }
  paletteKey(palette);

  if (detailed && wallHeight) config = { ...config, leaf: { ...config.leaf, thicknessM: S.leafM } };
  const L = config.leaf, F = config.frame, H = config.handle, I = config.indicator;
  const root = new THREE.Group();
  root.name = 'door-body';

  const thick = L.thicknessM;
  const fw = F.widthM, fd = F.depthM, top = F.topM, sill = F.sillM;

  /* На обеих широких гранях — полный рисунок створки. */
  const leafGeo = caseGeometry(w, h, thick);
  const face = doorMaterial('leaf', palette), edge = propMaterial(L.edge, palette);
  const leaf = new THREE.Mesh(leafGeo, [edge, edge, edge, edge, face, face]);
  groupFaces(leafGeo, leaf.material);
  leaf.position.set(0, sill + h / 2, 0);
  leaf.castShadow = true;
  leaf.receiveShadow = true;
  leaf.name = 'door-leaf';
  root.add(leaf);

  /* коробка: косяки, перекладина, порог */
  const frameMat = doorMaterial('frame', palette);
  function framePart(width, height) {
    return new THREE.Mesh(caseGeometry(width, height, fd, F.tileM), frameMat);
  }
  const jambH = sill + h + top;
  for (const sx of [-1, 1]) {
    const jamb = framePart(fw, jambH);
    jamb.position.set(sx * (w / 2 + fw / 2), jambH / 2, 0);
    jamb.castShadow = true;
    jamb.receiveShadow = true;
    jamb.name = 'door-jamb';
    root.add(jamb);
  }
  const lintel = framePart(w + fw * 2, top);
  lintel.position.set(0, sill + h + top / 2, 0);
  lintel.castShadow = true;
  lintel.receiveShadow = true;
  lintel.name = 'door-lintel';
  root.add(lintel);
  const threshold = framePart(w + fw * 2, sill);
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
  if (wallHeight > 0) fitHatch(root, w, h, wallHeight, config, detailed);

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
    const mesh = new THREE.Mesh(caseGeometry(W, bodyH, D), body);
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

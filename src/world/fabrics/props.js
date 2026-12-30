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
import { arrivalMarkMaterial } from '../wayfinding.js';
import MATS from '../../../assets/data/materials.json' with { type: 'json' };
import LIGHTING from '../../../assets/data/lighting.json' with { type: 'json' };
import {
  FABRICS, paletteKey, tryGlb, propMaterial, propBlobMaterial, propGlowMaterial, doorMaterial, profileFinish, finishArrivalLocker
} from './materials.js';
import { mergeStatic } from './merge.js';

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

/** Нижние мостки собираются в системе координат отсека. На каждой стороне
 * x вдоль пролёта, z от края наружу. Всё находится ниже игровой плоскости. */
export function createServiceTier(w, d) {
  const T = MATS.architecture.serviceTier;
  const root = new THREE.Group();
  root.name = 'service-tier';
  const boxes = [], pipes = [], lights = [];
  const up = new THREE.Vector3(0, 1, 0);
  const sideMatrix = new THREE.Matrix4();
  const lamp = new THREE.Vector3();
  const amber = new THREE.Color(T.bulb);
  const paint = new Map();
  function add(batch, center, rot, size, tone) {
    const matrix = new THREE.Matrix4().compose(center, rot, size).premultiply(sideMatrix);
    if (!paint.has(tone)) paint.set(tone, new THREE.Color(tone));
    const color = paint.get(tone).clone();
    // Светильник под поручнем подсвечивает решётку, рёбра и сами стойки.
    // Дальние секции постепенно проваливаются в холодную тень шахты.
    if (batch !== lights) {
      const power = Math.max(0, 1 - center.distanceToSquared(lamp) / (T.washM*T.washM));
      color.multiplyScalar(THREE.MathUtils.clamp(1.22 + center.y*.15 - center.z*.073, .21, 1));
      if (power) color.add(amber.clone().multiplyScalar(power*power*T.washStrength));
    }
    batch.push({matrix, color});
  }
  const identity = new THREE.Quaternion();
  function box(x,y,z,a,b,c,tone,batch = boxes) {
    add(batch, new THREE.Vector3(x,y,z), identity, new THREE.Vector3(a,b,c), tone);
  }
  function tube(x,y,z,dx,dy,dz,r,tone) {
    const axis = new THREE.Vector3(dx,dy,dz);
    const length = axis.length();
    const rot = new THREE.Quaternion().setFromUnitVectors(up, axis.normalize());
    add(pipes, new THREE.Vector3(x+dx/2,y+dy/2,z+dz/2), rot, new THREE.Vector3(r,length,r), tone);
  }
  function ram(x,y,z,dx,dy,dz) {
    const length = Math.hypot(dx,dy,dz);
    const k = Math.min(.22,T.collarM/length);
    tube(x,y,z,dx,dy,dz,T.strutM,T.pipe);
    for (const t of [0,1-k])
      tube(x+dx*t,y+dy*t,z+dz*t,dx*k,dy*k,dz*k,T.collarM,T.saddle);
  }
  for (const [side, runs] of T.runs.entries()) {
    const half = (side%2 ? d : w)/2, edge = (side%2 ? w : d)/2;
    sideMatrix.makeRotationY(side * Math.PI/2);
    sideMatrix.multiply(new THREE.Matrix4().makeTranslation(0,0,edge));
    // Под южным шлюзом два вертикальных теплообменника уходят
    // в шахту к следующей ферме. Обратная магистраль связывает галереи.
    if (side===0) {
      const { radiusM:r, offsetM:v, heightM:h, topM:t, centersM, hubM:hub, bandM:b } = T.pump;
      const left = half*runs[1][1], right = half*runs[0][0];
      const mid = (left+right)/2;
      lamp.set(mid,t,v+r);
      tube(left,T.vaultM,T.busM,right-left,0,0,T.trunkRadiusM,T.coolant);
      box(mid,t-b,v,right-left,b,r*2,T.web);
      box(mid,t-b,v+r,hub*3,b*2,b,T.base);
      box(mid,t-b,v+r+b,hub*2,b*.53,b,T.bulb,lights);
      for (const u of centersM) {
        tube(u,t-h,v,0,h-b,0,r,T.shell);
        for (const level of [t-b*2,t-r*2,t-h+b]) {
          tube(u,level,v,0,b,0,r+b*.45,T.flange);
          tube(u,level+b,v,0,b*.25,0,r+b*.61,T.edge);
        }
        tube(u,t-b*.5,v,0,b,0,r,T.sleeve);
        tube(u,t+b*.5,v,0,b,0,hub,T.web);
        for (let j=0;j<8;j++) {
          const angle = j*Math.PI/4;
          const x = u + (r-b)*Math.cos(angle), z = v + (r-b)*Math.sin(angle);
          tube(x,t+b*.5,z,0,b*.32,0,b*.27,T.base);
        }
        for (const s of [-1,1]) {
          const x = u+s*(r+b);
          tube(x,t-h,v,0,h-b*2,0,b*.54,T.insulator);
          tube(x,t-b*2,v,-s*b*2,0,0,b*.54,T.flange);
          ram(x,t-r*2,v,0,-r*3,-v);
        }
      }
    }
    for (const [from,to,z,y,lit] of runs) {
      const x = from*half, span = (to-from)*half, mid = x + span/2;
      const n = Math.max(2, Math.round(span/T.spacingM)), pitch = span/n;
      const outer = z + T.widthM, center = (z+outer)/2;
      lamp.set(x+(lit+.5)*pitch,y+.70,outer-.06);
      // Силовой коллектор под кромкой палубы. Между поясами видны
      // раскосы, ступенчатые муфты и спуск к нижней галерее.
      const bus = T.busM, vault = T.vaultM, rad = T.trunkRadiusM;
      for (let i=0; i<n; i++) {
        const u = x+i*pitch, v = u+pitch/2;
        const feed = (side+i)%3 === 0;
        tube(u,vault,bus,pitch,0,0,rad,feed ? T.insulator : T.coolant);
        tube(u,vault,bus,rad,0,0,T.flangeRadiusM,T.sleeve);
        tube(u+rad*.32,vault,bus,rad*.36,0,0,T.flangeRadiusM+.015,T.base);
        box(v,vault+rad,bus-.14,pitch,.064,.43,T.steel);
        box(u,vault,bus-.28,.22,.63,.32,T.web);
        if (i===lit) {
          box(v,vault-.24,bus+.17,pitch*.75,.18,.31,T.web);
          box(v,vault-.28,bus+.33,pitch*.56,.072,.038,T.signal,lights);
        }
        if ((i+lit)%3===0) {
          tube(u,vault,bus,0,y-vault-.25,0,rad*.76,T.coolant);
          for (const h of [vault-rad*2,y+.27])
            tube(u,h,bus,0,rad,0,rad,T.flange);
          ram(u,vault-.19,bus+.07,pitch*.82,y-vault-.05,z-bus);
        }
      }
      // Продольные двутавры и несущие связи с технической галереей.
      for (const line of [z,outer]) {
        for(let j=0;j<n;j++){
          const u=x+(j+.5)*pitch;
          box(u,y-.21,line,pitch,.34,.09,T.web);
          box(u,y-.40,line,pitch,.05,.19,T.steel);
          box(u,y-.05,line,pitch,.10,.16,T.steel);
        }
        for (const h of [T.railM, T.railM*.48])
          for(let i=0;i<n;i++) tube(x+i*pitch,y+h,line,pitch,0,0,.030,T.guard);
      }
      for (let i=0; i<=n; i++) {
        const u = x+i*pitch;
        box(u,y-.14,center,.082,.18,T.widthM,T.web);
        for (const line of [z,outer]) {
          box(u,y+T.railM/2,line,.054,T.railM,.054,T.steel);
          box(u,y+.09,line,.106,.18,.092,T.edge);
        }
        // Подвес за нижнюю полку перекрытия, с косынкой и двутавром под решёткой.
        if (i===0 || i===n || (i%3===0 && i<n-1)) {
          const step = -1.62-y;
          box(u,y+step/2-.12,.42,.25,step+.42,.35,T.edge);
          box(u,-1.63,.43,.36,.18,.45,T.flange);
          box(u,y-.18,z/2+.19,.23,.28,z-.18,T.steel);
          box(u,y-.037,z/2+.19,.29,.045,z-.18,T.edge);
          const paired = (side+i+lit)%2===0;
          if(paired) {
            const wing=Math.min(.58,pitch*.41);
            box(u,-1.8,.49,.27,.27,.37,T.web);
            for(const s of [-1,1]) {
              if(i===0 && s<0 || i===n && s>0) continue;
              ram(u,-1.8,.49,s*wing,y+1.65,z-.49);
            }
          } else ram(u,-1.73,.455,0,y+1.63,z-.455);
          box(u,y-.32,center,.15,.18,T.widthM,T.edge);
          box(u,y-.40,z,.34,.28,.31,T.saddle);
          if (paired) {
            ram(u,-4.94,z,0,y+4.48,0);
            box(u,y-.44,outer,.34,.24,.31,T.saddle);
          } else box(u,(y-.46-5)/2,z,.20,y+4.54,.22,T.steel);
          ram(u,y-.42,outer,0,-Math.min(.96,4.41+y),-T.widthM);
        }
        if (i===0 || i===n) {
          for (const h of [T.railM,T.railM*.48]) tube(u,y+h,z,0,0,T.widthM,.025,T.guard);
          box(u,y-.36,(z+5.95)/2,.32,.49,5.95-z,T.web);
          box(u,(y-.60-5)/2,outer,.27,y+4.40,.31,T.steel);
          tube(u,y-.56,center,0,-Math.min(.94,4.33+y),T.widthM/2,.091,T.steel);
        }
      }
      // Открытая решётка с настоящими просветами, поперёк видны коллекторы.
      const slats = Math.round(span/T.gratingPitchM);
      for (let i=0;i<slats;i++)
        box(x+span*(i+.5)/slats,y-.034,center,span/slats*.48,.066,T.widthM-.16,T.steel);
      for (const line of [center-.32,center+.32]) {
        tube(x,y-.45,line,span,0,0,.145,T.pipe);
        for (let i=1;i<n;i+=2) tube(x+i*pitch,y-.45,line,.10,0,0,.173,T.flange);
      }
      box(lamp.x,lamp.y+.05,outer,pitch*.54,.14,.17,T.web);
      box(lamp.x,lamp.y,outer+.088,pitch*.49,.073,.045,T.bulb,lights);
      // Блок теплообменника на несущей консоли, утопленные окна и обвязка.
      const u = lit < n/2 ? x+span-.72 : x+.72, v = outer+.84;
      box(u,y-.23,v,1.65,.16,1.62,T.web);
      const h = Math.min(1.52,-y-1.48);
      if ((side + (from<0 ? 1 : 0))%2) {
        // Парные ресиверы вместо второй одинаковой кассеты.
        const r=T.tankRadiusM;
        for(const sign of [-1,1]) {
          const cx=u+sign*.36;
          box(cx,y-.10,v,.62,.10,1.22,T.saddle);
          tube(cx,y-.05,v,0,h-.23,0,r,T.shell);
          for(const level of [.08,h*.56,h-.34])
            tube(cx,y+level,v,0,.064,0,r+.032,T.sleeve);
          tube(cx,y+h-.28,v,0,.1,0,r*.51,T.web);
          tube(cx,y+h-.18,v,0,.095,0,r*.32,T.flange);
        }
        tube(u-.36,y+h-.114,v,.72,0,0,.042,T.pipe);
        continue;
      }
      box(u,y-.15+h/2,v,1.28,h,1.18,T.shell);
      for(const sign of [-1,1]) {
        box(u+sign*.65,y-.15+h/2,v,.041,h*.81,.87,T.web);
        box(u+sign*.675,y-.15+h/2,v,.023,h*.69,.74,T.saddle);
        for (const s of [-1,1]) box(u+sign*.69,y-.15+h/2,v+s*.29,.032,h*.75,.041,T.sleeve);
      }
      box(u,y-.11+h,v,1.39,.08,1.27,T.steel);
      const top = y+h-.07;
      box(u,top+.015,v,.91,.03,.97,T.base);
      for(let i=-4;i<=4;i++) box(u,top+.045,v+i*.099,.84,.039,.057,T.guard);
      for(const sign of [-1,1]) {
        box(u+sign*.54,top+.027,v,.072,.054,1.27,T.edge);
        for(const j of [-1,1]) box(u+sign*.54,top+.067,v+j*.48,.094,.033,.068,T.flange);
      }
      for(const sign of [-1,1]) {
        box(u+sign*.55,y-.15+h/2,v,.094,h,1.27,T.edge);
        box(u,y-.15+h/2,v+sign*.60,.94,h*.69,.028,T.base);
        for(let i=0;i<7;i++)
          box(u,y-.15+h*(.22+i*.092),v+sign*.637,.89,.039,.057,T.steel);
      }
    }
  }
  // Короба галерей поворачиваются только вокруг Y. Камера всегда выше
  // настила, поэтому нижняя грань каждой ламели и стойки невидима.
  const gantry = new THREE.BoxGeometry();
  gantry.setIndex(Array.from(gantry.index.array).filter(i=>gantry.attributes.normal.getY(i)>=0));
  gantry.clearGroups();
  for(const [batch,shape,name] of [
    [boxes,gantry,'gantry'],
    [pipes,new THREE.CylinderGeometry(1,1,1,T.pipeSides),'manifold'],
    [lights,new THREE.BoxGeometry(),'lights']
  ]) {
    const material = batch===lights
      ? new THREE.MeshBasicMaterial({color:new THREE.Color().multiplyScalar(T.emission)})
      : new THREE.MeshStandardMaterial(T.metal);
    if (batch!==lights) {
      const finish = profileFinish('aluminum');
      if (finish.map) {
        Object.assign(material,finish);
        material.normalScale.setScalar(T.brushedNormal);
        material.roughness = T.brushedRoughness;
      }
      // Галерея под свесом получает лишь часть верхнего света.
      // Ограничиваем пики на плоских опорах, оставляя градиент на трубах.
      material.onBeforeCompile = shader => {
        shader.uniforms.tierResponse = { value:new THREE.Vector2(T.deckShade,T.highlight) };
        shader.fragmentShader = 'uniform vec2 tierResponse;\n'+shader.fragmentShader.replace(
          '#include <opaque_fragment>', `
          outgoingLight -= (1. - tierResponse.x) * reflectedLight.directDiffuse;
          outgoingLight /= 1. + max(0., max3(outgoingLight) - tierResponse.y) / tierResponse.y;
          #include <opaque_fragment>`);
      };
    }
    const mesh = new THREE.InstancedMesh(shape,material,batch.length);
    mesh.name = 'service-tier-' + name;
    batch.forEach(({matrix,color},i)=>{mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color);});
    mesh.raycast=()=>{};
    mesh.castShadow=false;
    root.add(mesh);
  }
  return root;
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
const PRESS = V.pressing;
const INTAKE = S.intakeFinish;
const trimMetals = new Set([A.steel,A.lip,V.lip,V.latch,V.coupling,V.clad,S.alloy,V.feed,PRESS.skin]);
const trimInserts = new Set([V.guard,V.copper,V.paint,S.ochre,A.paint]);
function intakeStock(paint) {
  if (paint===A.seal || paint===V.recess || paint===PRESS.reveal) return INTAKE.seal;
  if (trimMetals.has(paint)) return INTAKE.alloy;
  return trimInserts.has(paint) ? INTAKE.bronze : INTAKE.enamel;
}

// Лицевая эмаль, открытый срез и резина принадлежат одному профилю.
// Два байта на вершину вместо дополнительных групп и выборки metalnessMap.
function finishIntakeProfiles(geometry, material, stock) {
  geometry.setAttribute('r7Stock',new THREE.Uint8BufferAttribute(stock,2,true));
  material.metalnessMap=null;
  material.roughness=1;
  material.normalScale.setScalar(INTAKE.normal);
  material.customProgramCacheKey=()=>'r7-intake-profiles';
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute vec2 r7Stock; varying vec2 vStock;\n'+shader.vertexShader.replace(
      '#include <color_vertex>', '#include <color_vertex>\n vStock = r7Stock;');
    // Среднее G скана алюминия 62/255. На порошковой краске оставляем
    // микрорельеф проката, но приглушаем контраст полировки самого листа.
    shader.fragmentShader='varying vec2 vStock;\n'+shader.fragmentShader.replace(
      '#include <metalnessmap_fragment>', `
      float metalnessFactor = vStock.y;
      #ifdef USE_ROUGHNESSMAP
        roughnessFactor = clamp(vStock.x + (roughnessFactor - 0.243) * (0.34 + 0.51*vStock.y), 0.29, 0.91);
      #else
        roughnessFactor = vStock.x;
      #endif`);
  };
}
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
function profiles(root, name, luminous = false, service = false, gasket = false) {
  const points = [], colors = [], uv = [];
  // Та же фабрика собирает мебель и сканер. Отделка относится только
  // к поименованным стенам зала и металлической обвязке его проёмов.
  const stock = service && ((name==='wall-profiles' && root.name.startsWith('wall:')) || name==='arrival-frame') ? [] : null;
  let phase=0;
  if (stock) for (const ch of root.name) phase=(phase*31+ch.charCodeAt(0))%997;
  const tint = new THREE.Color();
  const wear = new THREE.Color(service ? V.lip : A.lip);
  const polish = service ? V.wear : A.finish.wear;
  const basis = new THREE.Euler();
  const rotated = new THREE.Vector3();
  function panel(x, y, z, w, h, depth, paint, corner = A.bevelM, draw = 0, rear = null) {
    if (Math.min(w, h, depth) <= 0) return;
    const b = Math.min(A.bevelM, depth * .6, w / 6, h / 6);
    const c = Math.min(corner, w * .35, h * .35);
    const contour = (inset, dz) => {
      const u = w / 2 - inset, v = h / 2 - inset, k = c * (1 - inset / Math.min(w, h));
      return [[-u+k,-v],[u-k,-v],[u,-v+k],[u,v-k],[u-k,v],[-u+k,v],[-u,v-k],[-u,-v+k]]
        .map(([px,py]) => new THREE.Vector3(x+px,y+py,z+dz));
    };
    const finish = stock && intakeStock(paint);
    // Одинаковые кассеты нарезаны с разных участков рулона. Привязка
    // к секции и центру детали сохраняется при срезе и повторной сборке.
    const roll = stock ? (phase*.071 + x*1.37 + y*.29 + basis.y*.59) : 0;
    const batch = stock ? (roll-Math.floor(roll)-.5)*INTAKE.batch : 0;
    const tile = stock && finish===INTAKE.enamel ? INTAKE.rollM : A.finish.tileM;
    const tri = (p,q,r, surface=finish) => {
      for (const v of [p,q,r]) {
        const u = w > h ? v.y : v.x, t = w > h ? v.x : v.y;
        uv.push((u+v.z)/tile+roll,(service ? t+v.z : t)/tile);
        rotated.copy(v).applyEuler(basis);
        points.push(rotated.x,rotated.y,rotated.z);
        if (stock) {
          stock.push(Math.round((surface[0]+batch)*255),Math.round(surface[1]*255));
          const tone = surface===INTAKE.enamel ? 1-batch*1.7 : 1;
          colors.push(tint.r*tone,tint.g*tone,tint.b*tone);
        } else colors.push(tint.r,tint.g,tint.b);
      }
    };
    const bevel = stock && finish!==INTAKE.seal && finish!==INTAKE.bronze ? INTAKE.lip : finish;
    if (gasket) tint.setRGB(1,1,1);
    else if (service && (paint === A.paint || paint === S.ochre)) tint.set(V.paint);
    else tint.set(service && paint === A.lip ? V.lip : paint);
    // Узкие шины и ламели занимают несколько пикселей. Достаточно одного
    // наклонного профиля с четырьмя скосами и без закрытой задней грани.
    if (service && Math.min(w,h) <= V.flangeM) {
      const corners = (a, dz) => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([sx,sy]) =>
        new THREE.Vector3(x+sx*(w/2-a),y+sy*(h/2-a),z+dz));
      const base = corners(0,0), top = corners(b,depth);
      tri(top[0],top[1],top[2]); tri(top[0],top[2],top[3]);
      if (paint !== A.seal) tint.lerp(wear, polish);
      for(let i=0;i<4;i++) {
        const j=(i+1)%4;
        tri(base[i],base[j],top[j],bevel); tri(base[i],top[j],top[i],bevel);
      }
      return;
    }
    const back = contour(0,0), rim = contour(0,depth-b), front = contour(b,depth);
    // Штампованная кромка, скос и дно составляют одну поверхность.
    // Тёмный уступ получает тень обода, в плоскости дна нет второй грани.
    let lid = front;
    if (draw > 0) {
      const flange = Math.min(PRESS.edgeM, Math.min(w,h)*.19);
      const mouth = contour(flange,depth);
      lid = contour(flange+draw*.76,depth-draw);
      for (let i=0;i<8;i++) {
        const j=(i+1)%8;
        tint.set(paint);
        tri(front[i],front[j],mouth[j]); tri(front[i],mouth[j],mouth[i]);
        tint.set(PRESS.sill);
        tri(mouth[i],mouth[j],lid[j],bevel); tri(mouth[i],lid[j],lid[i],bevel);
      }
      tint.set(paint).multiplyScalar(.70);
    }
    for (let i=1; i<7; i++) tri(lid[0],lid[i],lid[i+1]);
    for (let i=0; i<8; i++) {
      const j = (i+1)%8;
      tint.set(paint);
      tri(back[i],back[j],rim[j]); tri(back[i],rim[j],rim[i]);
      if (!luminous && paint !== A.seal) tint.lerp(wear, polish);
      tri(rim[i],rim[j],front[j],bevel); tri(rim[i],front[j],front[i],bevel);
    }
    // Короб проёма виден с обеих сторон. Замыкаем исходный контур
    // с обратной нормалью, не дублируя скосы и лицевую обшивку.
    if (rear !== null) {
      tint.set(rear);
      for (let i=1; i<back.length-1; i++) tri(back[0],back[i+1],back[i]);
    }
  }
  panel.cover = (x,y,z,w,h,depth,paint,vent=false) => {
    if (Math.min(w,h) < V.runM || depth<=0) return;
    const stud = Math.min(A.jointM,depth*.18);
    depth -= stud;
    const draw = Math.min(depth*.58,PRESS.drawM);
    const edge = Math.min(PRESS.edgeM,Math.min(w,h)*.19);
    const top = z+depth, bottom = top-draw;
    panel(x,y,z,w,h,depth,paint,edge*1.25,draw);
    const socket = Math.min(PRESS.socketM,edge*.55);
    for (const sx of [-1,1]) for (const sy of [-1,1]) {
      const u=x+sx*(w/2-edge*.57), v=y+sy*(h/2-edge*1.28);
      panel(u,v,top,socket,socket,stud*.58,A.seal);
      panel(u,v,top+stud*.58,socket*.58,socket*.58,stud*.42,PRESS.sill);
    }
    if (!vent) return;
    const width = w - 2*(edge+draw+A.jointM);
    const height = h - 2*(edge+draw+A.jointM);
    const slots = Math.max(2,Math.floor(height/PRESS.ventPitchM));
    const pitch=height/slots;
    panel(x,y,bottom,width,height,draw*.12,PRESS.reveal);
    for(let i=0;i<slots;i++) {
      const v=y+(i+.5)*pitch-height/2;
      panel(x,v,bottom+draw*.12,width*.97,pitch*.44,draw*.78,PRESS.skin);
    }
  };
  // Сначала положить крышку горизонтально, потом ориентировать вдоль стены.
  panel.pose = (rx, ry) => basis.set(rx, ry, 0, service ? 'YXZ' : 'XYZ');
  function append(geometry, paint) {
    const attr = geometry.attributes.position;
    const finish = stock && intakeStock(paint);
    tint.set(paint);
    for (let i = 0; i < geometry.index.count; i++) {
      const j = geometry.index.getX(i);
      points.push(attr.getX(j), attr.getY(j), attr.getZ(j));
      colors.push(tint.r, tint.g, tint.b);
      if (stock) stock.push(Math.round(finish[0]*255),Math.round(finish[1]*255));
      uv.push(geometry.attributes.uv.getX(j), geometry.attributes.uv.getY(j));
    }
    geometry.dispose();
  }
  panel.part = append;
  panel.cable = (path, radius, paint) => {
    const { sections, sides } = V.loom;
    const line = new THREE.CatmullRomCurve3(path.map(v => new THREE.Vector3(...v)));
    append(new THREE.TubeGeometry(line, sections, radius, sides), paint);
  };
  panel.pin = (y, radius, height, paint) => {
    append(new THREE.CylinderGeometry(radius, radius, height, V.loom.sides).translate(0,y,0), paint);
  };
  panel.finish = () => {
    if (!points.length) return;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(points,3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv,2));
    geo.computeVertexNormals();
    const mat = luminous
      ? new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color().multiplyScalar(A.lampIntensity) })
      : new THREE.MeshStandardMaterial({ vertexColors: true, map: brushed, roughnessMap: brushed, ...A.metal,
          ...(service ? profileFinish(gasket ? 'rubber' : 'aluminum') : {}) });
    if (stock) finishIntakeProfiles(geo,mat,stock);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = !luminous;
    mesh.castShadow = service && !gasket;
    mesh.name = name;
    root.add(mesh);
    return mesh;
  };
  return panel;
}

/* Глубина отсчитывается от утопленной обшивки. Задняя сторона внешней
   стены за пределами комнаты, у перегородок читаются обе стороны. */
function wallBays(panel, root, w, h, axis, t, face) {
  const glass = root.userData.style === 'glass';
  const grate = root.userData.style === 'grate';
  const clinical = root.name==='wall:exam_screen'||root.name==='wall:exam_south';
  const counter = root.name==='wall:registry_east'||root.name==='wall:registry_west';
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
      if(clinical){
        // Замкнутые моющиеся кассеты по обеим сторонам экрана.
        // Отбойный поручень прерывается у силовых стоек и проёма.
        const top=run-V.runM*.68, sill=skirt+.04;
        const split=1.036, depth=d*.44;
        panel(mid,(split+sill)/2,z,span,split-sill,depth,S.anodized,.047);
        panel(mid,(top+split)/2,z,span,top-split,depth,INTAKE.exam,.069,.009);
        panel(mid,split,z+depth,span-.02,.227,d*.2,V.recess,.035);
        panel(mid,split+.015,z+d*.64,span-.082,.136,d*.36,V.enamel,.034);
        panel(mid,split+.092,z+d*.64,span-.038,.027,d*.32,V.latch);
        for(const end of [-1,1])panel(mid+end*(span/2-.044),split,z+d*.64,.055,.177,d*.36,A.steel);
      }else if(counter && side===1){
        // Боковые щёки окна с той же эмалью и кантом, что у лотка.
        const top=run-V.runM*.7, waist=1.01;
        panel(mid,(waist+skirt)/2,z,span,waist-skirt-.03,d*.52,INTAKE.counter,.044);
        panel(mid,(top+waist)/2,z,span,top-waist-.04,d*.46,V.cabinet,.064,.012);
        panel(mid,waist,z+d*.38,span,.123,d*.52,S.anodized);
        panel(mid,waist+.022,z+d*.9,span-.044,.035,d*.1,V.guard);
        panel.cover(mid,top-.291,z+d*.46,span-.08,.404,d*.51,V.duct,true);
      }else if (grate) {
        // На решётке широкий противоударный фартук с парой опор,
        // вентиляционные окна над и под ним остаются открытыми.
        const y = h*.45;
        const inner = span*.84 - V.flangeM - A.jointM*2;
        const upper = h - V.runM*1.26;
        const slot = upper-y-V.apronM/2;
        if (variant % 2) {
          panel.cover(mid,upper-slot/2,z,inner,slot-A.jointM*2,d*.92,V.cabinet,true);
        } else {
          // Магистраль в углублении соседней секции, прижимы по краям.
          panel(mid,upper-slot/2,z,inner,slot-A.jointM*2,d*.22,V.recess);
          const sign = variant ? -1 : 1;
          panel.cover(mid+sign*inner*.14,upper-slot/2,z+d*.22,inner*.68,
            slot-V.clampM,d*.64,V.feed);
          for (const s of [-1,1]) {
            panel(mid-sign*inner*.34+s*inner*.055,upper-slot/2,z+d*.22,
              inner*.085,slot-A.jointM*2,d*.42,s<0?V.coupling:S.anodized);
            panel(mid-sign*inner*.34,upper-slot/2+s*slot*.29,z+d*.64,
              inner*.255,V.clampM,d*.27,V.coupling);
          }
        }
        const lower = y - V.apronM/2 - skirt;
        panel.cover(mid,skirt+lower/2,z,inner,lower-A.jointM*2,d*.78,PRESS.sill);
        panel(mid,y,z,span,V.apronM,d*.5,V.duct,A.cornerM);
        panel(mid,y,z+d*.5,span*.74,skirt,d*.32,V.cabinet,V.cornerM);
        panel(mid,y,z+d*.82,span*.54,V.grilleM,d*.18,V.recess);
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
        if(variant===1) {
          panel.cover(x,y,z+d*.38,cover-V.clipM,h*.61-V.clipM,d*.42,V.cabinet);
          for (const s of [-1,1])
            panel(x+s*cover*.41,y+s*h*.15,z+d*.80,V.clipM,skirt,d*.2,V.coupling);
        } else {
          panel.cover(x,y+h*.12,z+d*.38,cover-V.clipM,h*.32,d*.53,V.feed,true);
          panel.cover(x,y-h*.17,z+d*.38,cover-V.clipM,h*.21,d*.53,S.anodized);
        }
      }
    }
  }
}

// Угловой стык двух витражей Миры. Полотна остаются на месте. Вставка
// входит в профиль поперечной стойки, а обвязки стыкуются торец в торец.
function joinOfficeGlass(root, panel, cap, w, h, t, offset) {
  const {trim,plinth}=FABRICS.wall;
  const gap=offset-t/2;
  if (gap<=2*Math.max(trim.overhangM,plinth.overhangM) || gap>S.postM) return;
  const foot=root.children.find(n=>n.isMesh && n.position.y===plinth.heightM/2);
  if(!foot) return;
  for(const [mesh,overhang] of [[cap,trim.overhangM],[foot,plinth.overhangM]]){
    const extension=gap-2*overhang;
    mesh.scale.z+=extension/mesh.geometry.parameters.depth;
    mesh.position.z+=extension/2;
  }
  // Спрятать скосы вставки под обвязками, иначе у их края останется просвет.
  const low=plinth.heightM-A.bevelM, high=h-trim.heightM/2+A.bevelM;
  const reach=gap-A.jointM;
  panel.pose(0,0);
  panel(0,(low+high)/2,w/2,t+trim.overhangM,high-low,reach,S.anodized);
  // Прижимные накладки продолжают сатинированные грани соседней стойки.
  for(const side of [-1,1]){
    panel.pose(0,side*Math.PI/2);
    panel(-side*(w/2+reach/2), (h+S.skirtM*1.4-S.lintelM*1.6)/2, t/2,
      reach-A.jointM,h-S.skirtM*1.4-S.lintelM*1.6,trim.overhangM,S.alloy);
  }
}

export function fitWallProfiles(root, w, h, axis, detailed, face = 0, returnOffset = 0) {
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
  if (returnOffset>0 && axis==='z' && root.userData.style==='glass')
    joinOfficeGlass(root,panel,cap,w,h,t,returnOffset);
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
function serviceCover(p, x, z, top, w, d, mode='duct') {
  const b = A.bevelM;
  p.pose(-Math.PI/2,0);
  p(x,-z,top,w*.91,d*.89,b,V.duct,A.cornerM);
  if (mode==='duct') {
    p.cover(x,-z,top+b,w*.76,d*.73,b*3,V.cabinet,true);
  } else if(mode==='cell') {
    for(const s of [-1,1]){
      p.cover(x+s*w*.21,-z,top+b,w*.39,d*.74,b*2,V.coupling);
      p(x+s*w*.21,-z+d*.26,top+b*3,w*.18,V.clampM,b,V.recess);
    }
  } else {
    p.cover(x+w*.13,-z,top+b,w*.54,d*.78,b*3,V.feed);
    for (let i=-2;i<=2;i++)
      p(x-w*.26,-z+d*.14*i,top+b,w*.23,S.finM,b*2,V.coupling);
  }
  p.pose(0,0);
}

// Вводы в боковой кожух заканчиваются в колодке на палубе. Запас
// длины собран в петлю за стойкой, вне хода дверец и органов управления.
function loom(p, x, top, z, depth) {
  const { wireM:r, gapM:gap, footM:foot, lugM:lug, bendM:bend, hose, sheath } = V.loom;
  const s = Math.sign(x);
  p.pose(0,s*Math.PI/2);
  p(-s*z,top,Math.abs(x),lug*3,foot,lug,V.recess);
  p(-s*z,top,Math.abs(x)+lug,lug*2.7,lug,r,V.coupling);
  p.pose(-Math.PI/2,0);
  p(x+s*lug,-z+depth,0,foot*2,foot*2,foot*.54,V.duct);
  p(x+s*lug,-z+depth,foot*.54,foot*1.72,foot*1.66,r,V.guard);
  p.pose(0,0);
  for (const dir of [-1,1]) {
    const v = z+dir*gap/2;
    p.cable([[x+s*lug,top,v],[x+s*(lug+bend*.76),top-r,v],
      [x+s*(lug+bend),top-bend,v-depth*.45],[x+s*lug,foot+bend,v-depth],
      [x+s*lug,foot*.6,v-depth]], r, dir>0 ? hose : sheath);
  }
}

function benchMount(root) {
  const { widthM:w, heightM:h, spanM:d, offsetM:x } = V.bench;
  const p = profiles(root,'equipment-profiles',false,true);
  for (const turn of [0, Math.PI]) {
    p.pose(0,turn);
    p(0,h*.73,0,w,h*.54,d/2,V.duct);
    for (const s of [-1,1]) {
      p(s*x,h/2,0,S.postM,h,d/2,V.cabinet);
      p(s*x,h*.15,0,S.postM*2,h*.3,d*.73,V.clad);
      p(s*x,h*.72,d/2,S.postM*1.7,h*.39,A.bevelM,V.safety);
    }
    p(0,h*.72,d/2,x*1.53,S.finM,A.bevelM,V.feed);
  }
  p.finish();
}

// Координаты дверцы от оси петли. Шильдик, жалюзи, рукоятка и лампа
// остаются родными, штамповка опирается на плоскость под ними.
function lockerDoor(pivot) {
  const { door:d, hingeY, leafM, pinRadiusM:r, pinHeightM:h, hingeOffsetM } = V.locker;
  const p = profiles(pivot,'locker-door-profiles',false,true);
  const { centerM:x, skinM:z, sealM:b, rimM:rim, sealSpanM:[w,height] } = d;
  function plate([u,v,width,length,depth],paint,draw=0,side=1) {
    p(side*u,v,z,width,length,depth,paint,V.clampM,draw);
  }
  plate(d.badge,V.duct);
  plate(d.stamp,V.feed,rim);
  plate(d.skirt,V.cabinet,rim);
  plate(d.socket,V.duct);
  for (const y of d.ventY) p(x,y,z,...d.ventM,V.coupling,b,rim);
  for (const s of [-1,1]) {
    p(x+s*w/2,0,z,b,height+b,rim,V.coupling);
    p(x,s*height/2,z,w,b,rim,V.clad);
    p(d.socket[0],d.socket[1]+s*d.gripY,d.gripBaseM,d.gripWidthM,d.gripHeightM,d.gripDepthM,V.safety);
  }
  for (const y of hingeY) {
    p(hingeOffsetM,y,z,...leafM,V.latch,b);
    p.pin(y,r,h,V.duct);
    p.pin(y,r+rim/2,leafM[1],V.clad);
    for (const s of [-1,1]) p.pin(y+s*h/2,r,rim,V.guard);
  }
  // Со стороны полок — замкнутый уплотнитель и две тяги ригеля.
  p.pose(0,Math.PI);
  plate(d.innerStamp,V.clad,rim,-1);
  plate(d.strike,V.duct,0,-1);
  for (const y of d.ventY) p.cover(-x,y,z,...d.innerVentM,V.feed,true);
  for (const s of [-1,1]) {
    p(-x+s*w/2,0,z,b,height+b,d.sealDepthM,A.seal);
    p(-x,s*height/2,z,w,b,d.sealDepthM,A.seal);
    p(-d.strike[0],s*d.rodY,z,d.rodWidthM,d.rodLengthM,b,V.latch);
    p(-d.strike[0],s*d.keeperY,z,...d.keeperM,V.guard);
  }
  p.finish();
  // Сборка комнаты пропускает всё поддерево анимации. Здесь объединяем
  // только жёсткие детали створки в локальных координатах самой петли.
  mergeStatic(pivot);
}

function arrivalLocker(root,p) {
  const pivot = root.getObjectByName('LockerDoorPivot');
  const bench = root.getObjectByName('MicrogravityBench');
  if (!pivot || !bench) return;
  const { x,z,benchWidthM,clearanceM,shelvesM,shelfSizeM:[w,d],shelfCenterM,
    shelfFrontM,shelfRailM:rail,shelfSocketM:socket,shelfLipM:lip } = V.locker;
  // Левый край скамьи остаётся на месте. Заводская средняя полка
  // выступала за боковины и сквозь закрытую дверь.
  bench.scale.x *= (benchWidthM-clearanceM)/benchWidthM;
  bench.position.x -= clearanceM/2;
  const middle = pivot.parent.children.find(n => n.isMesh && n.position.y === pivot.position.y &&
    n.position.x === 0 && n.position.z === 0);
  if (middle) {
    const size = new THREE.Box3().setFromBufferAttribute(middle.geometry.attributes.position)
      .getSize(new THREE.Vector3());
    middle.scale.set(w/size.x,1,d/size.z);
    middle.position.z = shelfCenterM;
  }
  finishArrivalLocker(root);
  lockerDoor(pivot);
  for (const y of shelvesM) {
    p(x,y,z+shelfFrontM,w,rail,lip,V.clad);
    for (const s of [-1,1]) {
      const u = x+s*(w-socket)/2;
      p(u,y-rail,z+shelfCenterM-d/2,socket,rail,d,V.duct);
      p(u,y,z+shelfFrontM+lip,socket,rail,lip,V.guard);
    }
  }
}

// Изолированный отсек ARES. Четыре кассеты на штатных стенах и одна
// вставка в настил. Укрытия остаются самостоятельными игровыми узлами.
export function fitAresBay(room, group) {
  if (room.id !== 'loc_arena_ares' || group.getObjectByName('ares-deck')) return;
  const {x:cx,z:cz,w,d}=room.rect;
  const finish=panel=>{
    const mesh=panel.finish();
    mesh.castShadow=false;
    mesh.userData.noPick=mesh.userData.noMerge=true;
    mesh.raycast=()=>{};
    return mesh;
  };

  // Вытяжные банки на торцах, забор воздуха через парные жалюзи.
  // Кожухи несут вертикальные прижимы и общий верхний короб.
  for(const [side,yaw] of [['n',0],['s',Math.PI],['w',Math.PI/2],['e',-Math.PI/2]]){
    const wall=group.getObjectByName('wall:'+side);
    const span=wall?.userData.lightSpan;
    if (!span) continue;
    const end=side==='w'||side==='e';
    const p=profiles(wall,'ares-bulkhead-'+side,false,true);
    p.pose(0,yaw);
    const face=span.thickness/2, width=span.length-.74;
    // Полосы освещения на 0,25 и 2,60 м оставлены в открытых пазах.
    for(const y of [.38,2.47,2.73]){
      p(0,y,face,width,.088,.064,S.anodized);
      p(0,y+.017,face+.064,width-.06,.024,.012,V.feed);
    }
    const count=end?3:5, pitch=width/count;
    for(let i=0;i<count;i++){
      const x=(i-(count-1)/2)*pitch;
      const center=Math.abs(x)<.01;
      const casing=pitch-.23;
      p(x,2.93,face,pitch-.035,.275,.075,V.duct,.055);
      p(x,2.94,face+.075,pitch-.24,.119,.017,V.cabinet);
      p(x,1.425,face,casing,1.91,.026,V.recess,.145);
      if(end || center){
        const bank=(casing-.33)/2;
        for(const s of [-1,1]){
          const u=x+s*(bank+.1)/2;
          p(u,1.58,face+.026,bank,1.31,.051,V.feed,.116,.028);
          p(u,1.58,face+.05,bank-.2,1.1,.013,A.seal);
          for(let j=-4;j<=4;j++){
            const y=1.58+j*.117;
            p(u,y,face+.063,bank-.23,.057,.043,V.duct);
            p(u,y+.016,face+.106,bank-.25,.018,.009,A.steel);
          }
          p.cover(u,.684,face+.026,bank,.314,.062,S.anodized);
        }
        p(x,1.42,face+.026,.082,1.72,.086,V.guard);
        p(x,2.325,face+.026,casing*.52,.057,.054,end?V.safety:V.enamel);
      }else{
        // Кассета фильтра над закрытыми приводами направляющих.
        const dir=Math.sign(x), u=x-dir*casing*.157;
        p.cover(u,1.656,face+.026,casing*.618,1.214,.068,V.cabinet);
        p(u,1.731,face+.063,casing*.48,.068,.015,V.feed);
        p(u,1.518,face+.063,casing*.48,.068,.015,V.feed);
        p.cover(x+dir*casing*.316,1.656,face+.026,casing*.255,1.214,.061,S.anodized,true);
        p.cover(x,.76,face+.026,casing-.24,.406,.052,V.duct);
        for(const s of [-1,1])p(x+s*casing*.36,.76,face+.047,.11,.224,.025,V.latch);
      }
    }
    for(let j=0;j<=count;j++){
      const x=(j-count/2)*pitch;
      p(x,1.425,face,.196,1.99,.071,S.anodized,.042);
      p(x,1.425,face+.071,.094,1.91,.044,V.feed);
      for(const y of [.64,2.21]){
        p(x,y,face+.115,.175,.16,.023,V.guard,.023);
        p(x,y,face+.138,.076,.062,.009,A.seal);
      }
    }
    finish(p);
  }

  // На этой палубе рёбра решёток утоплены до 2,2 мм. Вставки занимают
  // 2,5–7,5 мм над настилом, под туманом боя (9 мм) и сеткой (12 мм).
  const lips=group.getObjectByName('floor-grate-lips');
  if(lips) lips.scale.z=.2;
  const deck=profiles(group,'ares-deck',false,true);
  deck.pose(-Math.PI/2,0);
  const plate=(x,z,width,depth,paint,yMM=2.5,thickMM=2,bevel=.018)=>
    deck(x,-z,yMM/1000,width,depth,thickMM/1000,paint,bevel);
  const pitch=(w-1.4)/6;
  for(const s of [-1,1]){
    // Центральный путь между латунными шинами. На внешней стороне
    // каждого фланга — прерывистый кант холодной эмали.
    for(let j=0;j<6;j++){
      const x=(j-2.5)*pitch;
      plate(x,s*.88,pitch-.035,.152,A.seal);
      plate(x,s*.88,pitch-.065,.091,V.guard,4.5,1.5);
      for(const k of [-1,1]){
        plate(x+k*(pitch*.5-.30),s*.88,.155,.09,V.safety,6,1.5);
        plate(x+k*(pitch*.5-.20),s*2.15,.26,.075,S.alloy);
      }
      plate(x,s*2.15,pitch-.81,.084,V.enamel);
      const z=s*(d/2-.94);
      plate(x,z,pitch-.054,.582,S.anodized,2.5,2,.085);
      plate(x,z,pitch-.172,.4,A.seal,4.5,1.5,.06);
      for(let k=-8;k<=8;k++)plate(x+k*.158,z,.066,.374,V.feed,6,1.5);
    }
    // Запирающие скобы на обоих концах ходовых шин.
    for(const k of [-1,1]){
      const x=s*(w/2-.69);
      plate(x,k*.88,.414,.583,V.cabinet,2.5,4,.086);
      plate(x,k*.88,.168,.376,V.recess,6.5,1);
    }
  }
  for(const o of room.objects){
    if(o.type!=='cover')continue;
    const x=o.position.x-cx,z=o.position.z-cz;
    // Опорная плита заподлицо, крепёж вынесен за край реальной юбки.
    plate(x,z,o.w+.42,o.d+.29,V.recess,2.5,2,.145);
    for(const s of [-1,1]){
      plate(x,z+s*(o.d/2+.068),o.w-.11,.064,A.steel,4.5,1.5);
      const u=x+s*(o.w/2+.091);
      plate(u,z,.135,o.d-.02,V.feed,4.5,1.5);
      for(const k of [-1,1])plate(u,z+k*o.d*.32,.092,.108,V.safety,6,1.5);
    }
  }
  finish(deck).position.set(cx,0,cz);
}

// Стенды проверки приводов. Центры трёх поворотных гнёзд заданы от
// середины отсека. К ним же привязаны дуги промера на палубе.
export function fitCalibrationBay(room, group) {
  if (room.id !== 'loc_arena_builds' || group.getObjectByName('calibration-scales')) return;
  const {x:cx,z:cz,d}=room.rect;
  const finish=(parts,yaw=0,face=0)=>{
    const mesh=parts.finish();
    mesh.rotation.y=yaw;
    // Утапливаем корпус до малой монтажной глубины от плоскости стены.
    // Первая боевая клетка открыта даже напротив выступающего зажима.
    if(face){
      mesh.scale.z=.6;
      mesh.translateZ(face*(1-mesh.scale.z));
    }
    mesh.castShadow=false;
    mesh.userData.noMerge=true;
    mesh.userData.noPick=true;
    mesh.raycast=()=>{};
    return mesh;
  };
  // Плоская шкала утоплена в покрытие. Верх на 6 мм, под туманом и сеткой.
  const lips=group.getObjectByName('floor-grate-lips');
  if(lips) lips.scale.z=.25;
  const scale=profiles(group,'calibration-scales',false,true);
  const arc=(p,x,y,z,inner,outer,start,sweep,paint,segments)=>{
    p.part(new THREE.RingGeometry(inner,outer,segments,1,start,sweep).translate(x,y,z),paint);
  };
  function gauge(x,sign){
    const y=sign*d/2, zero=-sign*Math.PI/2;
    // Не замыкаем шкалы вокруг игровых клеток. Разрывы между сегментами
    // совпадают с длинными рисками через каждые три деления.
    for(let i=-3;i<3;i++){
      const start=zero+i*.3+.009;
      arc(scale,x,y,.004,1.72,2.22,start,.282,V.recess,6);
      arc(scale,x,y,.005,1.76,2.18,start,.282,S.anodized,6);
      arc(scale,x,y,.006,2.105,2.18,start,.282,i<0?V.clad:V.guard,6);
    }
    for(let i=-9;i<=9;i++){
      const major=i%3===0;
      arc(scale,x,y,.006,major?1.78:1.93,2.065,zero+i*.1-.013,.026,
          i===0?V.safety:major?S.ceramic:V.latch,1);
    }
  }
  for(const [side,sign,stations] of [['n',1,[-3,1]],['s',-1,[-2]]]){
    const wall=group.getObjectByName('wall:'+side);
    const p=profiles(wall,'calibration-'+side,false,true);
    const face=wall.userData.lightSpan.thickness/2;
    const axis=1.48;
    // Общая силовая шина с изолированными токосъёмниками у каждой головки.
    const run=stations.at(-1)-stations[0]+7.2;
    const mid=sign*(stations[0]+stations.at(-1))/2;
    p(mid,axis,face,run,.66,.044,V.recess,.16);
    for(const s of [-1,1]){
      p(mid,axis+s*.19,face+.044,run-.16,.09,.036,V.copper);
      for(const k of [-1,1])p(mid+k*(run/2-.28),axis+s*.19,face+.08,.265,.196,.043,S.ceramic,.045);
    }
    for(const offset of stations){
      const x=sign*offset;
      gauge(offset,sign);
      // Литая рама и ступенчатый фланец. Глубина гнезда набрана
      // открытыми обечайками, в центре видна тёмная задняя плита.
      p(x,axis,face+.08,2.08,2.02,.048,V.cabinet,.34,.021);
      p(x,axis,face+.107,1.79,1.79,.025,A.seal,.51);
      const sleeve=(outer,inner,z,depth,paint)=>{
        const shell=new THREE.CylinderGeometry(outer,outer,depth,32,1,true);
        p.part(shell.rotateX(Math.PI/2).translate(x,axis,z+depth/2),paint);
        const bore=new THREE.CylinderGeometry(inner,inner,depth,32,1,true);
        // Вывернутая внутренняя стенка без двустороннего материала.
        p.part(bore.scale(-1,1,1).rotateX(Math.PI/2).translate(x,axis,z+depth/2),V.duct);
        arc(p,x,axis,z+depth,inner,outer,0,2*Math.PI,paint,32);
      };
      sleeve(.838,.595,face+.132,.066,V.feed);
      sleeve(.52,.374,face+.132,.044,V.copper);
      for(let j=0;j<4;j++){
        const a=j*Math.PI/2;
        arc(p,x,axis,face+.199,.69,.812,a+.14,1.29,j===1?V.paint:S.alloy,7);
        const u=Math.cos(a),v=Math.sin(a);
        p(x+u*.59,axis+v*.59,face+.132,.18+Math.abs(u)*.22,.18+Math.abs(v)*.22,.084,S.anodized,.04);
        p(x+u*.48,axis+v*.48,face+.216,.137,.137,.015,V.latch,.022);
      }
      for(const s of [-1,1]){
        // Керамические разделители и утопленные контактные группы по бокам.
        const u=x+s*1.29;
        p(u,axis,face+.08,.42,1.59,.065,S.alloy,.116,.031);
        for(let i=-2;i<=2;i++){
          p(u,axis+i*.257,face+.114,.247,.19,.039,V.duct,.036);
          p(u,axis+i*.257,face+.153,.155,.066,.021,i===0?V.safety:V.copper);
        }
      }
    }
    finish(p,sign===1?0:Math.PI,face);
  }
  const dial=finish(scale);
  dial.rotation.x=-Math.PI/2;
  dial.position.set(cx,0,cz);

  // На торцах — парные мерные стойки. Нулевая отметка на высоте осей.
  for(const [side,yaw] of [['w',Math.PI/2],['e',-Math.PI/2]]){
    const wall=group.getObjectByName('wall:'+side);
    const p=profiles(wall,'calibration-'+side,false,true);
    const face=wall.userData.lightSpan.thickness/2;
    for(const s of [-1,1]){
      const x=s*2.5;
      p(x,1.48,face,1.22,2.04,.073,S.anodized,.17,.034);
      p(x,1.48,face+.039,.29,1.85,.055,V.clad,.035);
      for(let i=-6;i<=6;i++){
        const w=i%3===0?.31:.155;
        p(x+s*(.19+w/2),1.48+i*.132,face+.039,w,.047,.022,i===0?V.safety:V.latch);
      }
      p(x,1.48,face+.094,.414,.328,.066,V.cabinet,.057);
      p(x,1.48,face+.16,.32,.065,.014,V.safety);
      for(const k of [-1,1])p(x,1.48+k*.802,face+.094,.364,.116,.034,S.ceramic);
    }
    finish(p,yaw,face);
  }
}

// Белая эмаль на съёмных кожухах, синяя полоса на постах, латунь на
// подвижных стыках. Только зал прибытия, исходные материалы GLB не меняются.
const intake = { enamel: '#d3d7d0', blue: '#36688c', brass: '#d99d54', glass: '#182f39', ice: '#b6dfe3' };

// Облицовка штатного заполнения окна. Собирается после расчёта физики:
// задняя сторона свободна для рук Кросса, всё оборудование в ширине окна.
function registrationDesk(root) {
  const p=profiles(root,'arrival-reader',false,true);
  const {graphite,ink,edge,copper}=officeFinish;
  // Верхняя силовая полка, тёмный отбойник и сменные кассеты под ним.
  p(0,.654,.216,2.19,.704,.094,graphite,.074);
  p(0,.961,.31,2.16,.085,.033,S.anodized);
  p(-.303,.64,.31,1.472,.484,.031,V.recess,.068);
  p(-.303,.64,.341,1.418,.435,.017,'#406066',.06,.009);
  p.cover(.748,.64,.31,.526,.481,.046,V.cabinet,true);
  // Вертикальные замки сопрягают переднюю фаску с несущей рамой.
  for(const s of [-1,1]){
    p(s*1.052,.654,.31,.092,.68,.044,A.steel);
    for(const y of [.39,.918])p(s*1.052,y,.354,.047,.046,.009,A.seal);
  }
  p(-.3,.656,.351,1.135,.114,.012,A.seal);
  p(-.3,.677,.363,1.046,.042,.009,V.guard);
  for(const x of [-.804,.204])p(x,.59,.359,.04,.05,.009,S.alloy);

  // Проходной лоток с загнутыми кромками и парой износостойких полозьев.
  p.pose(-Math.PI/2,0);
  p(0,0,1.031,2.226,.66,.043,edge,.048);
  p(0,0,1.074,2.15,.6,.01,graphite,.05);
  p(-.155,0,1.084,.982,.58,.022,V.clad,.049,.014);
  p(-.155,0,1.092,.838,.452,.009,S.anodized,.04);
  for(const s of [-1,1]){
    p(-.155+s*.437,0,1.102,.053,.512,.025,S.alloy);
    p(-.155,s*.193,1.101,.678,.042,.008,V.feed);
  }
  // Контактная площадка посетителя вне оси лица и отдельный подпятник экрана.
  p(-.874,0,1.084,.342,.445,.027,V.recess,.052);
  p(-.874,0,1.111,.273,.358,.009,ink,.035);
  for(const s of [-1,1])p(-.874+s*.11,0,1.12,.014,.288,.003,copper);
  p(.725,.027,1.084,.617,.376,.043,S.anodized,.056);
  p(.725,.027,1.127,.28,.173,.105,V.duct,.032);
  p.pose(0,0);
  p(.725,1.319,-.101,.634,.354,.138,V.cabinet,.061);
  p.cover(.725,1.319,.037,.577,.302,.022,graphite,true);
  p(.725,1.438,.06,.42,.031,.011,V.guard);
  p.pose(0,Math.PI);
  p(-.725,1.319,.101,.546,.267,.012,ink,.024);
  for(let i=0;i<3;i++)p(-.808+i*.036,1.362-i*.055,.113,.251+i*.071,.018,.003,V.clad);
  p(-.548,1.375,.113,.065,.057,.003,V.safety);
  const mesh=p.finish();
  mesh.castShadow=false;
  mesh.userData.noPick=true;
  mesh.raycast=()=>{};
}

// Координаты отсчитываются от лицевой плоскости печати.
function markChannel(frame,x,y,z,span){
  frame(x,y,z-.029,span+.084,.45,.025,V.recess,.027);
  for(const s of [-1,1]){
    frame(x,y+s*.205,z-.004,span+.018,.018,.016,A.steel);
    const u=x+s*(span/2+.023);
    frame(u,y,z-.004,.05,.386,.025,S.anodized);
    for(const dy of [-.13,.13]) frame(u,y+dy,z+.021,.025,.025,.005,A.lip);
  }
}

// Обрамление от торца до торца. Проход и окно используют те же
// профили, ширина и положение следуют за стенами из плана.
function fitArrivalOpening(room, opening, built, deck, downlight, lensGain) {
  const a = room.objects.find(o => o.id === opening.left);
  const b = room.objects.find(o => o.id === opening.right);
  if (!a || !b || a.rotation !== b.rotation) return;
  // Наличник строится в локальной плоскости проёма. У бокового
  // входа ось вправо направлена на север, лицевая сторона на восток.
  const lateral = a.rotation === Math.PI/2;
  const along = p => lateral ? -p.z : p.x;
  const across = p => lateral ? p.x : p.z;
  if (across(a.position) !== across(b.position)) return;
  const { brass, ice } = intake;
  const left = along(a.position)+a.w/2, right = along(b.position)-b.w/2;
  const x = (left+right)/2, width = right-left, z = across(a.position);
  // Окно, в отличие от проходных дверей, читается с очереди сверху вниз.
  // Утопленная перемычка освобождает линию от камеры до шлема сотрудника.
  const windowBay=opening.mark==='registry';
  const faceZ=z+(windowBay ? .055 : .331), headerY=windowBay ? 2.89 : 2.83;
  const portal = new THREE.Group();
  portal.rotation.y = a.rotation;
  portal.name = 'arrival-opening-' + opening.left;
  portal.userData.noMerge = true;
  built.group.add(portal);
  built.arrivalFrames.push(portal);
  const frame = profiles(portal,'arrival-frame',false,true);
  const lens = profiles(portal,'arrival-lens',true,false);
  const jambWidth=.154;
  // Для лучей к столу и креслу пустота под перемычкой не является стеной.
  // Объёмы в локальной системе рамы, отдельно от физических коллайдеров.
  const sightBoxes=[room.officeView,room.examView].some(view=>view?.walls.includes(opening.left)) ? [] : null;
  if(sightBoxes)portal.userData.sightBoxes=sightBoxes;
  for (const s of [-1,1]) {
    const u=x+s*width/2;
    frame(u,1.52,z-.255,jambWidth,3.04,.51,V.recess,.045,0,S.anodized);
    sightBoxes?.push(new THREE.Box3(new THREE.Vector3(u-jambWidth/2,0,z-.255),
      new THREE.Vector3(u+jambWidth/2,3.04,z+.314)));
    frame(u,1.48,z+.255,.137,2.91,.038,V.clad,.044);
    frame(u,1.18,z+.302,.082,.15,.012,brass);
    lens(u,2.08,z+.302,.029,.56,.012,ice);
    if (lateral) deck(z,u-s*.14,.013,.84,.043,.005,brass);
    else deck(u-s*.14,-z,.013,.043,.84,.005,brass);
  }
  if(windowBay){
    frame(x,2.876,z-.257,width+.17,.512,.281,S.anodized,.053,0,S.anodized);
    frame(x,headerY,z+.024,width+.08,.46,.002,V.cabinet,.026);
    for(const s of [-1,1]){
      const u=x+s*width/2;
      frame(u,2.864,z+.024,.157,.53,.249,V.cabinet,.038);
      frame(u,2.99,z+.273,.101,.071,.024,V.guard);
    }
  }else{
    frame(x,2.79,z-.25,width+.17,.69,.5,S.anodized,.083,0,S.anodized);
    frame(x,2.83,z+.25,width+.09,.48,.051,V.cabinet,.062);
  }
  sightBoxes?.push(new THREE.Box3(new THREE.Vector3(left-.09,downlight?2.365:2.445,z-.275),
    new THREE.Vector3(right+.09,3.172,z+.331)));
  // Стальной паз под сменную маркировку, утопленную между прижимами.
  const span=width-.18;
  markChannel(frame,x,headerY,faceZ,span);
  if(!windowBay){
    frame(x,2.54,z+.25,width-.12,.09,.032,V.recess);
    lens(x,2.54,z+.282,width-.24,.037,.009,ice);
  }
  frame.pose(0,Math.PI);
  if(windowBay)frame(-x,2.872,-z+.257,width+.1,.442,.018,V.clad,.049);
  else frame(-x,2.81,-z+.25,width+.1,.58,.022,V.clad,.07);
  frame.pose(-Math.PI/2,0);
  frame(x,-z+(windowBay ? .111 : 0),3.12,width+.18,windowBay ? .328 : .55,.052,V.cabinet,.045);
  // Нижняя кассета под перемычкой. Свет падает на обе стороны
  // проёма, утопленная линза закрыта от таблички стальной кромкой.
  if(downlight){
    frame.pose(Math.PI/2,0);
    lens.pose(Math.PI/2,0);
    const lightZ=windowBay?z-.119:z, base=windowBay?2.625:2.45;
    const depth=windowBay ? .237 : .344;
    frame(x,lightZ,-base,width-.31,depth,.042,S.anodized,.056);
    const pitch=(width-.46)/3;
    for(const i of [-1,0,1]){
      frame(x+i*pitch,lightZ,.04-base,pitch-.021,depth-.083,.025,V.recess,.033);
      lens(x+i*pitch,lightZ,.064-base,pitch-.093,windowBay ? .115 : .151,.008,downlight.color);
    }
    for(const s of [-1,1])frame(x,lightZ+s*(depth/2-.03),.04-base,width-.4,.026,.045,V.clad);
    if(!windowBay){
      lens.pose(0,0);
      lens(x,2.404,z+.174,width-.59,.019,.008,downlight.color);
    }
  }
  frame.finish();
  // Тихая кромка под матовым трафаретом. У линзы собственный материал,
  // рабочий свет перемычки задаётся отдельно в lighting3.
  lens.finish().material.color.multiplyScalar(lensGain);

  const sign=new THREE.Mesh(new THREE.PlaneGeometry(span,.434),arrivalMarkMaterial(THREE,opening));
  sign.name='arrival-sign';
  sign.userData.label=opening.label;
  sign.userData.purpose=opening.purpose || opening.label;
  sign.position.set(x,headerY,faceZ);
  portal.add(sign);
  portal.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.userData.noPick = true;
    mesh.raycast = () => {};
  });
}

// Рабочая ниша Миры. Координаты от заднего кабельного канала.
// Отдельные партии для срезаемой приборной части и низкой опоры.
export function createAdminAssembly(kind) {
  const root=new THREE.Group();
  root.userData.noMerge=true;
  const chassis=profiles(root,kind+'-chassis',false,true);
  const surface=profiles(root,kind+'-surface',false,true);
  const seat=kind==='admin_seat';
  if(seat) adminChair(chassis,surface);
  else {
    const display=profiles(root,'admin-display',true);
    adminConsole(chassis,surface,display);
    display.finish();
  }
  chassis.finish();
  const finish=surface.finish();
  finish.userData.keepOnCutaway=true;
  Object.assign(finish.material,profileFinish(seat?'rubber':'paint',A.finish.tileM,brushed));
  return root;
}

const officeFinish={graphite:'#303a3c',edge:'#87908c',ink:'#112127',
  textile:'#4b5553',copper:'#b87e49',signal:'#e8ae61',phosphor:'#a5c3b7'};

function adminConsole(head,base,display){
  const {graphite,edge,ink,copper,signal,phosphor}=officeFinish;
  // Полая балка под столом связывает боковую опору с правой
  // аппаратной колонной. Задний паз скрывает ввод питания монитора.
  const bracket=(w,h,d,x,y,z,tint,tilt=0)=>base.part(
    caseGeometry(w,h,d,A.finish.tileM).rotateX(tilt).translate(x,y,z),tint);
  bracket(2.08,.163,.134,0,.602,-.143,S.anodized);
  bracket(.149,.064,.692,-1.012,.034,.134,graphite);
  for(const side of [-1,1]){
    bracket(.097,.64,.092,-1.012,.36,.138+side*.128,edge,-side*.29);
    bracket(.125,.086,.143,-1.012,.104,.14+side*.20,S.anodized);
    bracket(.127,.096,.162,-1.012,.65,.14+side*.049,A.steel);
  }
  bracket(.622,.087,.61,.759,.046,.116,graphite);
  bracket(.67,.611,.658,.759,.391,.111,S.anodized);
  // Запираемая кассета выдачи, рабочая щель и нижний сервисный люк.
  base(.765,.55,.44,.613,.221,.036,A.steel,.035);
  base(.765,.55,.476,.519,.114,.012,V.recess);
  base(.765,.536,.488,.419,.028,.017,edge);
  base(.765,.503,.489,.448,.022,.059,graphite);
  base.cover(.765,.252,.44,.613,.314,.044,graphite,true);
  for(const dx of [-.267,.267])base(.765+dx,.55,.476,.027,.068,.012,copper);

  // Одна гнутая кромка с выемкой под предплечья. Верх, кант и
  // подстолье следуют одному контуру с фасками по всему периметру.
  function top(y,h,inset,tint){
    const g=new THREE.BoxGeometry(2,2,2,32,2,8), pos=g.attributes.position;
    for(let i=0;i<pos.count;i++){
      const u=pos.getX(i),v=pos.getY(i),w=pos.getZ(i);
      const bevel=Math.min(h*.32,.007)*Math.abs(v);
      const cut=Math.max(0,(Math.abs(w)-.75)*4);
      const x=u*(1.12-inset-bevel)-Math.sign(u)*.083*cut*Math.abs(u)**12;
      const hollow=.128*Math.exp(-(((x+.354)/.56)**4));
      const front=.576-hollow-inset-bevel, back=-.213+inset+bevel;
      pos.setXYZ(i,x,y+v*h/2,back+(w+1)*.5*(front-back));
    }
    base.part(g,tint);
  }
  top(.712,.066,.016,graphite);
  top(.755,.020,0,edge);
  top(.774,.018,.009,S.anodized);
  // Слева клавиатура по оси экрана, справа отдельная зона допуска.
  base.pose(-Math.PI/2,0);
  base(-.352,-.298,.783,.643,.242,.012,V.recess,.026);
  for(let row=0;row<4;row++)for(let i=0;i<12;i++){
    if(row===0 && i>2 && i<8) continue;
    const space=row===0 && i===2;
    base(-.62+i*.049+(space ? .1225 : 0),-.37+row*.048,.795,space ? .286 : .041,.036,.012,
      i===11?copper:row===3?edge:A.steel,.005);
  }
  base(.106,-.298,.783,.197,.237,.01,graphite,.024);
  base(.106,-.281,.793,.175,.177,.006,ink);
  base(.106,-.392,.793,.163,.016,.008,A.steel);
  base(.789,-.271,.783,.441,.454,.036,graphite,.063);
  base(.789,-.262,.819,.366,.334,.015,ink,.042);
  for(const dx of [-.152,.152])base(.789+dx,-.26,.834,.019,.254,.018,edge);
  base(.789,-.146,.834,.29,.021,.027,copper);
  base(.789,-.316,.834,.192,.131,.009,S.anodized,.023);
  for(let j=0;j<5;j++)base(.789,-.274-j*.021,.843,.126,.008,.004,edge);
  base(.789,-.453,.819,.092,.014,.007,signal);
  base.pose(0,0);

  // Широкий дисплей на наклонной опоре. Вся разводка проходит
  // внутри стойки. На корпусе нет дублирующей текстовой вывески.
  head.part(caseGeometry(.292,.048,.21,A.finish.tileM).translate(-.33,.807,-.056),edge);
  head.part(caseGeometry(.147,.47,.098,A.finish.tileM).rotateX(.28).translate(-.33,1.024,-.016),graphite);
  head.part(new THREE.CylinderGeometry(.061,.061,.352,24).rotateZ(Math.PI/2).translate(-.33,1.219,.058),A.steel);
  const pitch=-.155;
  const y=1.251*Math.cos(pitch)+.056*Math.sin(pitch);
  const z=.056*Math.cos(pitch)-1.251*Math.sin(pitch);
  head.pose(pitch,0); display.pose(pitch,0);
  head(-.33,y,z,1.113,.572,.084,graphite,.054);
  head(-.33,y,z+.084,1.067,.516,.016,edge,.028);
  head(-.33,y,z+.100,1.042,.488,.008,ink,.021);
  // Форма допуска с портретной областью и ведомостью назначений.
  const datum=z+.109;
  display(-.33,y+.191,datum,.964,.016,.002,copper);
  display(-.694,y+.012,datum,.213,.282,.002,'#243c40');
  for(const [dy,w,h] of [[.064,.081,.097],[-.035,.147,.067]])
    display(-.694,y+dy,datum+.002,w,h,.003,'#809b93',.03);
  for(let i=0;i<5;i++){
    const v=y+.129-i*.069;
    display(-.527,v,datum,.026,.026,.002,i===1?signal:'#435858');
    display(-.34,v,datum,i===1 ? .278 : .245,.011,.002,i===1?phosphor:'#597477');
    display(-.048,v,datum,.135,.012,.002,'#425d62');
    display(.113,v,datum,.047,.017,.002,i===1?signal:'#597477');
  }
  head(-.33,y-.257,z+.102,.262,.022,.011,V.recess);
  display(-.33,y-.257,z+.113,.102,.009,.002,signal);
  head.pose(0,0);
  // Задняя крышка и теплоотвод при взгляде со стороны среза.
  head.part(caseGeometry(1.042,.497,.058,A.finish.tileM).rotateX(pitch).translate(-.33,1.252,.04),S.anodized);

  // Считыватель и щель возврата пропуска стоят на оси правой кассеты.
  head.part(caseGeometry(.455,.438,.182,A.finish.tileM).translate(.789,1.004,-.074),graphite);
  head.pose(-.27,0);display.pose(-.27,0);
  const cy=1.022*Math.cos(.27),cz=1.022*Math.sin(.27);
  head(.789,cy,cz,.416,.379,.079,A.steel,.044);
  head(.789,cy+.052,cz+.079,.355,.166,.014,ink,.023);
  head(.789,cy-.092,cz+.079,.29,.057,.032,V.recess);
  display(.789,cy-.092,cz+.111,.224,.009,.002,signal);
  for(let i=0;i<8;i++) display(.675+i*.032,cy+.052,cz+.093,.012,i%3 ? .077 : .104,.002,i<5?phosphor:'#526462');
}

function adminChair(p,fabric){
  const {graphite,edge,textile,copper}=officeFinish;
  // Пять лучей, парные ролики и телескопический газлифт.
  for(let i=0;i<5;i++){
    const a=i*Math.PI*2/5, x=Math.sin(a),z=Math.cos(a);
    p.part(caseGeometry(.048,.036,.269,A.finish.tileM).rotateX(.22).rotateY(a)
      .translate(.161*x,.112,.161*z),A.steel);
    for(const s of [-1,1])p.part(new THREE.CylinderGeometry(.037,.037,.023,14)
      .rotateZ(Math.PI/2).rotateY(a).translate(.285*x+s*.017*z,.038,.285*z-s*.017*x),A.seal);
    p.part(new THREE.CylinderGeometry(.019,.019,.058,12).translate(.285*x,.071,.285*z),edge);
  }
  for(const [r,h,y,tint] of [[.071,.091,.13,graphite],[.047,.154,.23,A.steel],[.03,.106,.35,A.lip],[.062,.025,.309,copper]])
    p.part(new THREE.CylinderGeometry(r,r,h,22).translate(0,y,0),tint);
  p.part(caseGeometry(.296,.072,.344,A.finish.tileM).translate(0,.405,-.014),graphite);
  p.cable([[0,.4,0],[.139,.393,.014],[.208,.401,.063]],.012,A.steel);
  p.part(caseGeometry(.068,.024,.098,A.finish.tileM).translate(.205,.399,.086),graphite);

  // Контур натянутой спинки с поясничным изгибом и узкой талией.
  // Внешняя вилка остаётся видимой со стороны посетителя.
  for(const back of [false,true]){
    const g=new THREE.BoxGeometry(2,2,2,12,12,4), pos=g.attributes.position;
    for(let i=0;i<pos.count;i++){
      const a=pos.getX(i),b=pos.getY(i),c=pos.getZ(i);
      const k=(a**6+b**6+c**6)**(-1/6),u=a*k,v=b*k,w=c*k;
      if(back)pos.setXYZ(i,u*(.194+.022*v+.012*v*v),.816+v*.276,
        -.218-.052*v+.038*u*u+.043*Math.exp(-((v+.54)**2)*6)+w*.026);
      else pos.setXYZ(i,u*(.238+.012*w),.485+v*.047+.032*u*u-.021*w**4,.012+.233*w);
    }
    fabric.part(g,textile);
  }
  for(const s of [-1,1]){
    p.cable([[s*.074,.408,-.055],[s*.081,.43,-.226],[s*.097,.606,-.248],
      [s*.162,.802,-.247],[s*.182,1.018,-.255]],.022,edge);
    p.cable([[s*.089,.42,-.047],[s*.249,.441,-.033],[s*.268,.557,-.04],[s*.268,.65,.011]],.021,graphite);
    fabric.part(caseGeometry(.07,.044,.259,A.finish.tileM).translate(s*.268,.667,.013),graphite);
    p.part(new THREE.CylinderGeometry(.04,.04,.045,18).rotateZ(Math.PI/2).translate(s*.105,.588,-.242),copper);
  }
  p.cable([[-.16,.788,-.233],[0,.757,-.273],[.16,.788,-.233]],.016,A.steel);
}

// Открытая зона ожидания. Три независимые гнутые чаши на общей
// поперечине. Начало координат на палубе под средней секцией.
export function createWaitingSeats(){
  const root=new THREE.Group();
  root.userData.noMerge=true;
  const steel=profiles(root,'waiting-beam',false,true);
  const skin=profiles(root,'waiting-shell',false,true);
  const pads=profiles(root,'waiting-upholstery',false,true);
  const {graphite,edge,copper}=officeFinish;
  const crossbar=(x,y,z,w,h,d,tone)=>steel.part(
    caseGeometry(w,h,d,A.finish.tileM).translate(x,y,z),tone);
  crossbar(0,.292,0,2.032,.106,.122,graphite);
  crossbar(0,.292,.062,2.01,.025,.008,edge);
  for(const s of [-1,1]){
    const x=s*.662;
    crossbar(x,.021,0,.184,.042,.536,S.anodized);
    for(const side of [-1,1]){
      for(const dx of [-.064,.064]){
        steel.part(new THREE.CylinderGeometry(.014,.017,.013,6)
          .translate(x+dx,.048,side*.226),edge);
      }
      steel.part(caseGeometry(.096,.274,.062,A.finish.tileM)
        .rotateX(-side*.615).translate(x,.146,side*.111),A.steel);
    }
    crossbar(x,.265,0,.152,.108,.168,S.anodized);
    crossbar(s*1.015,.292,0,.036,.115,.134,copper);
  }

  // Развёртка по дуге от передней кромки через поясничный изгиб
  // до плеч. Вогнутая середина и завальцованные края с обеих сторон.
  const curve=new THREE.CatmullRomCurve3([
    [0,.359,.315],[0,.397,.278],[0,.38,-.128],[0,.419,-.215],
    [0,.535,-.236],[0,.664,-.224],[0,.917,-.302],[0,.994,-.313]
  ].map(v=>new THREE.Vector3(...v)));
  function bucket(x){
    const g=new THREE.BoxGeometry(2,2,2,12,24,1), pos=g.attributes.position;
    const along=curve.getSpacedPoints(24);
    for(let i=0;i<pos.count;i++){
      const u=pos.getX(i),v=pos.getY(i),j=Math.round((v+1)*12);
      const q=along[j],a=along[Math.max(0,j-1)],b=along[Math.min(24,j+1)];
      const dy=b.y-a.y,dz=b.z-a.z;
      const offset=(.018*pos.getZ(i)+.042*u**4)/Math.hypot(dy,dz);
      const half=.278-.046*Math.abs(v)**12-.03*Math.exp(-((q.y-.56)**2)/.009);
      pos.setXYZ(i,x+half*u,q.y-dz*offset,q.z+dy*offset);
    }
    skin.part(g,edge);
  }
  function pad(x,y,z,w,h,tilt,tint){
    const g=new THREE.BoxGeometry(2,2,2,12,8,4), pos=g.attributes.position;
    for(let i=0;i<pos.count;i++){
      const a=pos.getX(i),b=pos.getY(i),c=pos.getZ(i);
      const k=(a**6+b**6+c**6)**(-1/6),u=a*k,v=b*k;
      pos.setXYZ(i,u*w*.5*(1-.07*v*v),v*h*.5,c*k*.042+.048*u**4);
    }
    pads.part(g.rotateX(tilt).translate(x,y,z),tint);
  }
  for(const x of [-.662,0,.662]){
    for(const s of [-1,1]){
      crossbar(x+s*.181,.349,.041,.063,.058,.398,A.steel);
      steel.cable([[x+s*.181,.326,-.013],[x+s*.187,.354,-.204],
        [x+s*.198,.465,-.257],[x+s*.198,.687,-.263],[x+s*.178,.899,-.31]],.019,graphite);
    }
    bucket(x);
    pad(x,.445,.055,.51,.457,-1.525,'#39484b');
    pad(x,.736,-.194,.477,.442,-.234,'#485a5b');
    // Задняя стяжка соединяет обе стойки под верхней кромкой.
    crossbar(x,.887,-.317,.407,.054,.041,graphite);
    for(const s of [-1,1])steel.part(new THREE.CylinderGeometry(.012,.012,.012,6)
      .rotateX(Math.PI/2).translate(x+s*.176,.887,-.342),edge);
  }
  for(const x of [-.993,-.331,.331,.993]){
    steel.cable([[x,.303,0],[x,.415,-.119],[x,.609,-.142],
      [x,.654,.015],[x,.63,.191],[x,.412,.15],[x,.319,.047]],.023,A.steel);
    pads.part(caseGeometry(.079,.047,.292,A.finish.tileM).translate(x,.678,.039),graphite);
    crossbar(x,.63,.21,.057,.021,.014,copper);
  }
  steel.finish();
  Object.assign(skin.finish().material,profileFinish('paint',A.finish.tileM,brushed));
  Object.assign(pads.finish().material,profileFinish('rubber',A.finish.tileM,brushed));
  return root;
}

// Багажный шкаф у входа. Локальный +Z обращён в зал, справа от замка
// оставлена низкая площадка, на которую можно поставить сумку.
export function createIntakeLocker(){
  const root=new THREE.Group();
  root.userData.noMerge=true;
  const frame=profiles(root,'intake-chassis',false,true);
  const skin=profiles(root,'intake-casing',false,true);
  const door=profiles(root,'intake-leaf',false,true);
  const {graphite,ink,edge,copper,signal}=officeFinish;
  const beam=(x,y,z,w,h,d,tint)=>frame.part(
    caseGeometry(w,h,d,A.finish.tileM).translate(x,y,z),tint);
  for(const x of [-1.115,.50,1.135]){
    beam(x,.021,0,.218,.042,.454,S.anodized);
    beam(x,.088,0,.112,.104,.308,A.steel);
    for(const side of [-1,1])for(const dx of [-.076,.076]){
      frame.part(new THREE.CylinderGeometry(.016,.018,.014,6)
        .translate(x+dx,.049,side*.182),edge);
    }
  }
  beam(0,.168,0,2.46,.088,.423,graphite);
  beam(-.32,1.16,-.183,1.83,1.92,.056,ink);
  for(const x of [-1.212,.425,.562])beam(x,1.15,0,.056,1.91,.416,A.steel);
  beam(-.32,2.106,0,1.848,.124,.438,graphite);
  skin(-.32,2.117,.205,1.85,.13,.032,edge,.046,.014);
  // Съёмные тыльные крышки и утопленные продольные рёбра на крыше.
  skin.pose(0,Math.PI);
  for(const x of [-.79,.145]){
    skin(-x,1.144,.207,.89,1.85,.022,graphite,.071,.012);
    for(const dx of [-.28,.28])skin(-x+dx,1.14,.217,.074,1.62,.024,A.steel,.029);
    beam(x,2.18,0,.886,.032,.405,A.steel);
  }
  skin.pose(0,0);
  // Нижняя полка открыта в обоих состояниях. Направляющие створки
  // проходят за левой кассетой и не пересекают внутренний отсек.
  beam(-.395,.614,0,1.58,.066,.43,A.steel);
  beam(-.392,1.344,-.028,.04,1.402,.248,graphite);
  for(const y of [.662,2.028])beam(-.395,y,.131,1.58,.03,.07,ink);
  for(const x of [-.79,0]){
    for(let i=-2;i<=2;i++){
      beam(x+i*.142,.221,.018,.048,.022,.364,A.steel);
      beam(x+i*.142,.659,-.02,.048,.026,.25,edge);
    }
    skin(x,1.342,-.155,.72,1.28,.026,A.steel,.062,.018);
  }
  skin(-.79,1.345,.17,.79,1.396,.052,graphite,.043,.024);
  skin.cover(-.79,1.68,.199,.63,.54,.022,A.steel);
  skin.cover(-.79,.919,.199,.63,.278,.023,A.steel,true);
  skin(-.79,1.24,.199,.63,.21,.028,edge,.032,.014);
  frame.cable([[-1,1.24,.211],[-.977,1.24,.237],[-.926,1.24,.24],
    [-.654,1.24,.24],[-.603,1.24,.237],[-.58,1.24,.211]],.013,graphite);
  door(0,1.345,.107,.778,1.332,.042,edge,.041,.021);
  for(const x of [-.258,-.144])door(x,1.34,.128,.062,1.134,.016,A.steel,.03);
  door(.25,1.233,.128,.154,.436,.026,ink,.04,.016);
  door(.222,1.233,.138,.036,.356,.025,copper,.017);
  door(.25,1.78,.128,.147,.032,.009,copper);
  // Ответная планка замка, цилиндр и защищённый паз считывателя.
  skin(.492,1.342,.164,.22,1.401,.047,graphite,.03);
  frame(.491,1.222,.21,.177,.45,.024,A.steel,.032,.013);
  frame(.491,1.331,.221,.142,.064,.012,ink);
  frame(.491,1.341,.233,.103,.012,.005,signal);
  for(const [r,z,tint] of [[.054,.229,graphite],[.038,.241,edge]]){
    frame.part(new THREE.CylinderGeometry(r,r,.015,20).rotateX(Math.PI/2)
      .translate(.491,1.123,z),tint);
  }
  frame(.491,1.123,.248,.012,.047,.004,ink);
  // Стол выдачи на боковой раме с открытым просветом под роликами.
  for(const z of [-.151,.151])beam(1.139,.482,z,.079,.557,.078,A.steel);
  for(const z of [-.188,.188])beam(.921,.779,z,.645,.094,.069,graphite);
  for(let i=0;i<7;i++){
    const x=.648+i*.09;
    frame.part(new THREE.CylinderGeometry(.034,.034,.323,16)
      .rotateX(Math.PI/2).translate(x,.805,0),edge);
    frame.part(new THREE.CylinderGeometry(.014,.014,.012,6)
      .rotateX(Math.PI/2).translate(x,.805,.225),copper);
  }
  frame.finish();
  const leaf=door.finish();
  for(const mesh of [skin.finish(),leaf])
    Object.assign(mesh.material,profileFinish('paint',A.finish.tileM,brushed));
  // Два положения без микшера GLB. Габарит, точка нажатия и проход неизменны.
  root.userData.lockerOpen=false;
  root.userData.pressAnim=()=>{
    root.userData.lockerOpen=!root.userData.lockerOpen;
    leaf.position.x=root.userData.lockerOpen ? -.79 : 0;
  };
  return root;
}

// Выдача на западной стене. Между верхней кассетой и приводом оставлен
// сквозной до заднего ската проём. Лоток и отбортовка целиком в габарите.
export function createSupplyDispenser(){
  const node=new THREE.Group();
  node.userData.noMerge=true;
  const frame=profiles(node,'dispenser-frame',false,true);
  const skin=profiles(node,'dispenser-covers',false,true);
  const tray=profiles(node,'dispenser-tray',false,true);
  const lamp=profiles(node,'dispenser-indicator',true,true);
  const {graphite,edge,ink,copper,signal,phosphor}=officeFinish;
  const bar=(x,y,z,w,h,d,paint)=>frame.part(
    caseGeometry(w,h,d,A.finish.tileM).translate(x,y,z),paint);
  const axle=(x,y,z,r,length,paint)=>frame.part(new THREE.CylinderGeometry(r,r,length,20)
    .rotateZ(Math.PI/2).translate(x,y,z),paint);
  const bay=-.135;
  for(const x of [-.459,.459]){
    bar(x,.031,0,.248,.062,.447,S.anodized);
    bar(x,.111,-.016,.173,.113,.315,A.steel);
    for(const z of [-.185,.185])for(const dx of [-.086,.086])
      frame.part(new THREE.CylinderGeometry(.016,.019,.015,6).translate(x+dx,.069,z),edge);
  }
  bar(0,.414,-.032,1.124,.528,.363,graphite);
  bar(0,1.39,-.188,1.122,1.485,.06,ink);
  for(const x of [-.543,.273]){
    bar(x,1.391,-.011,.074,1.535,.355,A.steel);
    skin(x,1.372,.162,.084,1.562,.032,edge,.033);
  }
  skin.cover(bay,.409,.147,.77,.432,.038,A.steel,true);
  // Кассета с утопленной рукояткой, боковыми фиксаторами и верхними полозьями.
  bar(bay,1.654,-.012,.742,.956,.344,graphite);
  skin(bay,1.674,.154,.733,.873,.053,edge,.074,.027);
  skin(bay,1.453,.18,.568,.24,.022,graphite,.047,.014);
  for(const s of [-1,1]){
    const x=bay+s*.216;
    frame(x,1.452,.188,.065,.103,.042,A.steel,.018);
    bar(x,2.149,-.02,.101,.04,.33,A.steel);
    skin(bay+s*.295,1.91,.18,.062,.191,.043,graphite,.02);
    frame(bay+s*.295,1.945,.223,.046,.073,.011,copper);
  }
  axle(bay,1.452,.227,.022,.462,edge);
  // Подающий вал и разделённая шторка находятся в глубине горловины.
  axle(bay,1.124,-.08,.052,.742,A.steel);
  for(let i=-2;i<=2;i++){
    const x=bay+i*.142;
    axle(x,1.124,-.08,.06,.101,ink);
    frame(x,.984,-.13,.138,.231,.018,graphite,.018);
    frame(x,.885,-.112,.13,.021,.007,A.steel);
  }
  tray.part(caseGeometry(.738,.032,.393,A.finish.tileM).rotateX(.19)
    .translate(bay,.736,.046),edge);
  for(const s of [-1,1])tray(bay+s*.357,.741,-.145,.032,.145,.391,A.steel,.014);
  tray(bay,.708,.216,.744,.084,.033,graphite,.024);
  tray(bay,.732,.249,.57,.017,.007,copper);
  frame(bay,1.195,.156,.742,.057,.063,ink);
  lamp(bay,1.188,.22,.516,.018,.006,0xffffff);
  // Отдельная узкая колонка управления и нижний люк привода.
  bar(.443,1.192,-.023,.269,1.681,.369,graphite);
  skin.cover(.442,.507,.16,.248,.503,.032,A.steel);
  skin(.442,1.286,.158,.275,.969,.05,A.steel,.05,.019);
  frame(.442,1.364,.188,.216,.503,.033,ink,.04,.016);
  lamp(.442,1.528,.205,.138,.042,.007,0xffffff);
  for(const [r,z,tint] of [[.084,.218,edge],[.067,.232,graphite],[.051,.244,copper]])
    frame.part(new THREE.CylinderGeometry(r,r,.016,24).rotateX(Math.PI/2)
      .translate(.442,1.261,z),tint);
  frame.finish();
  tray.finish();
  Object.assign(skin.finish().material,profileFinish('paint',A.finish.tileM,brushed));
  // Подтверждение нажатия без выдачи предметов и без запуска клипа GLB.
  const indicator=lamp.finish().material;
  const show=tone=>indicator.color.set(tone).multiplyScalar(A.lampIntensity);
  let remaining=0;
  show(signal);
  node.userData.pressAnim=()=>{ remaining=.8; show(phosphor); };
  function update(dt){
    if(remaining>0 && (remaining-=dt)<=0)show(signal);
  }
  return { node, update };
}

// Низкие острова общего зала. Одинаковые опорные башмаки, гнутые
// кромки и кассеты обслуживания, отдельный силуэт под каждую функцию.
export function createArrivalFixture(kind){
  const root=new THREE.Group();
  root.userData.noMerge=true;
  const metal=profiles(root,kind+'-frame',false,true);
  const shell=profiles(root,kind+'-skin',false,true);
  const pad=profiles(root,kind+'-rubber',false,true);
  const light=profiles(root,kind+'-light',true,true);
  const {graphite,ink,edge,copper,signal,textile}=officeFinish;
  const block=(p,x,y,z,w,h,d,tone,rx=0)=>p.part(
    caseGeometry(w,h,d,A.finish.tileM).rotateX(rx).translate(x,y,z),tone);
  const shaft=(p,x,y,z,r,length,tone,alongX=false)=>{
    const g=new THREE.CylinderGeometry(r,r,length,16);
    if(alongX)g.rotateZ(Math.PI/2);else g.rotateX(Math.PI/2);
    p.part(g.translate(x,y,z),tone);
  };
  function plate(p,x,y,z,w,d,t,tone,corner=.06,draw=0){
    p.pose(-Math.PI/2,0);
    p(x,-z,y,w,d,t,tone,corner,draw);
    p.pose(0,0);
  }
  function shoe(x){
    plate(metal,x,0,0,.258,.672,.042,S.anodized,.055);
    block(metal,x,.077,0,.152,.078,.446,A.steel);
    for(const s of [-1,1])for(const dx of [-.081,.081])
      metal.part(new THREE.CylinderGeometry(.016,.018,.013,6)
        .translate(x+dx,.048,s*.253),edge);
  }
  if(kind==='baggage_bed'){
    // Пассивный рольганг. Два открытых пролёта под рамой, центральный
    // сервисный короб и торцевые ограничители выше плоскости роликов.
    for(const x of [-1.474,0,1.474]){
      shoe(x);
      for(const s of [-1,1]){
        block(metal,x,.371,s*.246,.114,.585,.096,edge,-s*.318);
        block(metal,x,.226,s*.163,.128,.085,.125,graphite,-s*.318);
      }
    }
    block(metal,0,.431,0,.556,.579,.606,graphite);
    for(const s of [-1,1]){
      shell.pose(0,s===1?0:Math.PI);
      shell.cover(0,.426,.301,.49,.416,.041,A.steel,true);
      block(metal,0,.655,s*.329,3.325,.145,.093,S.anodized);
      block(metal,0,.215,s*.194,3.09,.069,.079,A.steel);
      shell(0,.734,.364,3.38,.141,.046,graphite,.06);
      shell(0,.618,.372,3.125,.038,.018,copper);
      for(const x of [-1.474,0,1.474])shell(x,.657,.386,.201,.228,.043,edge,.04,.018);
      for(let i=-11;i<=11;i++)
        shaft(metal,i*.135,.762,s*.412,.018,.021,edge);
      for(const x of [-.891,.891])block(metal,x,.251,s*.07,1.124,.034,.06,edge);
    }
    for(let i=-11;i<=11;i++){
      const x=i*.135;
      shaft(metal,x,.762,0,.056,.678,edge);
      for(const s of [-1,1])shaft(pad,x,.762,s*.212,.059,.086,graphite);
    }
    for(const s of [-1,1]){
      block(metal,s*1.61,.746,0,.148,.147,.721,A.steel);
      metal.cable([[s*1.614,.772,-.347],[s*1.67,.893,-.288],[s*1.67,.9,0],
        [s*1.67,.893,.288],[s*1.614,.772,.347]],.026,edge);
      shaft(pad,s*1.67,.9,0,.036,.428,ink);
    }
  }else if(kind==='waiting_rail'){
    // Ожидание стоя со стороны +Z. Под наклонной опорой багаж
    // удерживают продольные трубы и низкий отбойник со стороны ног.
    for(const x of [-1.156,0,1.156]){
      shoe(x);
      block(metal,x,.516,-.161,.097,.907,.128,edge,-.265);
      block(metal,x,.228,0,.116,.073,.66,graphite);
      block(metal,x,.859,-.254,.117,.157,.155,graphite,-.265);
    }
    for(const z of [-.236,-.096,.044,.184,.306])
      shaft(metal,0,.282,z,.025,2.476,A.steel,true);
    shaft(metal,0,.355,.305,.029,2.474,copper,true);
    shaft(metal,0,.942,-.268,.065,2.468,S.anodized,true);
    for(const x of [-.578,.578]){
      block(metal,x,.932,-.176,1.109,.25,.073,edge,.24);
      block(pad,x,.94,-.125,1.075,.232,.115,textile,.24);
      shaft(pad,x,1.035,-.098,.053,1.072,graphite,true);
      for(const dx of [-.474,.474])block(pad,x+dx,.94,-.064,.015,.188,.01,ink,.24);
    }
    for(const s of [-1,1]){
      const x=s*1.23;
      metal.cable([[x,.942,-.269],[x,.831,-.27],[x,.372,-.255],
        [x,.33,-.17],[x,.355,.252],[x,.355,.306]],.029,edge);
      shaft(metal,x,.942,-.268,.073,.047,copper,true);
    }
  }else{
    // Короткий пюпитр перед регистрацией и двойная гостевая поверхность.
    // Вся подводка внутри стоек. Вынос консолей оставляет место для ног.
    const guest=kind==='guest_ledge', span=guest?4.32:1.89;
    const top=guest?1.005:1.064, post=span/2-.19;
    const bays=guest?[-1.055,1.055]:[0];
    for(const x of guest?[-post,0,post]:[-post,post]){
      shoe(x);
      block(metal,x,.548,-.204,.154,.951,.207,A.steel,-.134);
      block(metal,x,top-.123,-.022,.16,.102,.637,graphite);
      block(metal,x,top-.283,.01,.089,.522,.067,edge,.92);
      block(metal,x,.206,-.135,.179,.131,.25,graphite,-.134);
    }
    block(metal,0,top-.18,-.254,span-.28,.236,.173,graphite);
    shaft(metal,0,.254,-.032,.031,span-.286,edge,true);
    plate(metal,0,top-.087,0,span,.762,.067,edge,.137);
    plate(pad,0,top-.022,0,span-.029,.741,.022,graphite,.126);
    if(guest){
      block(metal,0,.498,-.131,.494,.796,.406,graphite);
      shell.cover(0,.452,.07,.428,.593,.038,A.steel);
      shell(0,.629,.096,.236,.063,.033,ink,.026,.018);
      for(const s of [-1,1])shell.cover(s*1.051,top-.201,-.17,1.279,.161,.031,A.steel,true);
    }
    for(const x of bays){
      // Съёмная рабочая вкладка, прижим для бланков и инструментальный
      // канал под световой головкой. Никаких экранов или текстовых плашек.
      plate(shell,x,top,-.008,guest?1.527:1.365,.585,.019,A.steel,.065,.007);
      if(!guest){
        plate(metal,x,top+.012,.249,1.123,.032,.019,copper,.009);
        for(let i=0;i<3;i++)
          block(metal,.751,top+.11+i*.065,-.047,.189,.018,.395,edge,-.1);
        block(metal,.751,top+.151,-.251,.193,.288,.055,graphite);
      }
      const arm=x-(guest ? .693 : .584);
      block(metal,arm,top+.177,-.291,.076,.372,.117,graphite,-.166);
      block(metal,arm,top+.318,-.219,.087,.074,.257,edge);
      shaft(metal,arm,top+.331,-.113,.05,.116,copper,true);
      block(metal,arm+.394,top+.336,-.105,.769,.066,.104,S.anodized);
      light(arm+.403,top+.311,-.054,.671,.012,.006,signal);
      block(metal,x,top+.061,-.287,1.031,.116,.108,graphite);
      for(const dx of [-.34,.34]){
        shell(x+dx,top+.061,-.233,.206,.087,.017,edge,.016);
        for(const u of [-.041,.041])metal(x+dx+u,top+.061,-.216,.05,.026,.01,ink);
      }
    }
  }
  metal.finish();
  const painted=shell.finish();
  if(painted)Object.assign(painted.material,profileFinish('paint',A.finish.tileM,brushed));
  Object.assign(pad.finish().material,profileFinish('rubber',A.finish.tileM,brushed));
  light.finish();
  return root;
}

function fitArchive(root) {
  const p=profiles(root,'archive-panels',false,true);
  // Верх и тыльная крышка видны в изометрии после среза западной стены.
  p.pose(-Math.PI/2,0);
  p(0,0,1.952,.916,.573,.039,V.recess,.041);
  p.cover(0,0,1.991,.834,.48,.02,V.cabinet,true);
  p.pose(0,Math.PI);
  p.cover(0,1.062,.27,.842,1.65,.031,S.anodized);
  p(0,.198,.274,.835,.095,.02,V.recess);
  for(const s of [-1,1]){
    p.pose(0,s*Math.PI/2);
    p.cover(0,1,.446,.467,1.734,.021,V.cabinet);
  }
  p.pose(0,0);
  p(0,1.782,.272,.762,.098,.018,intake.blue);
  for(const y of [.43,.84,1.25]){
    p(0,y,.272,.702,.016,.011,V.recess);
    p(-.235,y+.098,.272,.204,.057,.017,V.clad);
  }
  p.finish();
}

// Узел Вонома. Консоль и кресло разделены по следу на палубе, чтобы
// оставить свободным подход врача. Геометрия собирается по покрытиям.
const examFinish = {
  enamel:'#9eaa9f', shell:'#525f61', seal:'#182327', trim:'#416362',
  pad:'#395555', lens:'#09191e', cold:'#82d5d6', amber:'#e1964d'
};

export function createExamAssembly(kind) {
  const root = new THREE.Group();
  root.userData.noMerge = true;
  const p = profiles(root,kind+'-chassis',false,true);
  const skin = profiles(root,kind+'-shell',false,true);
  const luminous = kind === 'exam_console';
  const detail = profiles(root,kind+(luminous ? '-optics' : '-padding'),luminous,true);
  if (luminous) examConsole(p,skin,detail);
  else examSeat(p,skin,detail);
  p.finish();
  Object.assign(skin.finish().material,profileFinish('paint',A.finish.tileM,brushed));
  const finish = detail.finish().material;
  if (!luminous) Object.assign(finish,profileFinish('rubber',A.finish.tileM,brushed));
  return root;
}

function examConsole(p,skin,led) {
  const {enamel,shell,seal,trim,lens,cold,amber}=examFinish;
  // Несущая кассета на двух вертикальных шинах. Глубокий левый
  // карман под расходники, ниже инструмента оставлено место для ног.
  p(0,1.32,-.42,2.76,2.64,.17,seal,.14);
  for (const x of [-1.29,1.29]) {
    p(x,1.33,-.25,.13,2.46,.3,S.anodized);
    skin(x,1.36,.05,.085,2.22,.025,shell);
  }
  p(-.91,1.24,-.25,.73,2.36,.55,S.anodized,.085);
  skin.cover(-.91,2.13,.30,.67,.44,.065,shell,true);
  // Кассеты запираются эксцентриком. На верхней секции оставлена
  // ниша под два съёмных датчика с раздельными контактными гнёздами.
  const socket=(x,y,z,r,d,tint,segments=16)=>{
    p.part(new THREE.CylinderGeometry(r,r,d,segments).rotateX(Math.PI/2).translate(x,y,z+d/2),tint);
  };
  for(const [y,h] of [[.41,.48],[.79,.25],[1.06,.25]]){
    skin(-.91,y,.30,.655,h-.012,.046,shell,.035,.013);
    p(-.937,y+.012,.346,.422,.102,.009,seal,.028);
    for(const dx of [-.175,.175])p(-.937+dx,y+.014,.355,.039,.076,.04,A.steel);
    p(-.937,y+.032,.395,.389,.03,.023,A.lip);
    socket(-.664,y,.346,.038,.018,seal);
    skin(-.664,y,.364,.043,.01,.005,amber);
  }
  skin.cover(-.91,.292,.346,.52,.157,.018,V.cabinet,true);
  p(-.91,1.537,.30,.661,.653,.032,seal,.052);
  for(const x of [-1.052,-.772]){
    skin(x,1.535,.332,.243,.596,.019,trim,.04);
    p(x,1.535,.351,.202,.537,.012,V.recess,.032);
    p.part(new THREE.CylinderGeometry(.046,.062,.34,16).translate(x,1.526,.37),A.lip);
    for(const y of [1.352,1.694])p(x,y,.362,.168,.103,.056,S.anodized,.021);
    skin(x,1.675,.418,.129,.033,.002,enamel);
    led(x,1.298,.366,.064,.012,.003,cold);
  }
  // Монитор двух каналов над общей колодкой. Левый порт занят,
  // правый открыт, его внутренний изолятор и контакты видны снаружи.
  p(-.108,1.5,-.25,.855,1.78,.41,V.recess,.085);
  for(const x of [-.49,.274]){
    p(x,1.59,.16,.065,1.31,.11,A.steel);
    for(const y of [1.04,1.94,2.17])socket(x,y,.27,.019,.009,seal,6);
  }
  skin.cover(-.108,2.121,.16,.672,.264,.075,shell,true);
  p(-.108,1.692,.16,.68,.539,.109,S.anodized,.05);
  skin(-.108,1.701,.269,.644,.46,.025,trim,.042);
  p(-.108,1.711,.294,.593,.376,.019,seal,.032);
  p(-.108,1.711,.313,.55,.328,.006,lens,.015);
  for(let i=0;i<9;i++)p(-.345+i*.048,1.712,.319,.002,.272,.001,trim);
  for(const y of [1.636,1.784]){
    p(-.155,y,.319,.414,.003,.001,shell);
    for(let i=0;i<4;i++)led(.087+i*.016,y,.32,.009,.026+.01*i,.002,i===3?amber:cold);
  }
  led.cable([[-.357,1.78,.323],[-.31,1.78,.323],[-.277,1.793,.323],[-.259,1.758,.323],
    [-.237,1.844,.323],[-.215,1.759,.323],[-.194,1.787,.323],[-.146,1.778,.323],
    [-.107,1.801,.323],[-.073,1.78,.323],[.038,1.78,.323]],.004,cold);
  led.cable([[-.357,1.614,.323],[-.285,1.614,.323],[-.225,1.686,.323],[-.164,1.638,.323],
    [-.118,1.644,.323],[-.035,1.616,.323],[.038,1.614,.323]],.004,amber);
  skin(-.108,1.322,.16,.676,.175,.122,shell);
  for(let i=0;i<4;i++){
    p(-.364+i*.108,1.322,.282,.093,.105,.026,seal);
    skin(-.364+i*.108,1.332,.308,.067,.052,.012,i===0?trim:V.clad);
  }
  socket(.118,1.322,.282,.07,.022,seal);
  socket(.118,1.322,.304,.055,.044,A.lip);
  skin(.118,1.35,.348,.009,.038,.003,amber);
  for(const x of [-.315,.088]){
    socket(x,1.061,.16,.109,.044,S.anodized,8);
    socket(x,1.061,.204,.086,.033,A.steel);
    socket(x,1.061,.237,.065,.012,seal);
    for(const dx of [-.021,.021])for(const dy of [-.021,.021])
      socket(x+dx,1.061+dy,.249,.008,.007,V.copper,8);
    led(x,1.193,.161,.061,.016,.004,x<0?cold:amber);
  }
  socket(-.315,1.061,.249,.058,.066,trim);
  p.cable([[-.315,1.061,.311],[-.315,1.04,.372],[-.332,.805,.365],[-.117,.565,.233],[-.117,.49,.065]],.025,V.loom.sheath);
  p(-.1,.39,-.25,.76,.67,.32,S.anodized);
  skin.cover(-.1,.39,.07,.696,.55,.053,trim,true);
  // Каретка на паре направляющих. Вилка несёт головку за боковые
  // цапфы, открытый сектор кольца обращён к лицу пациента.
  p(.77,1.23,-.25,.89,2.42,.27,S.anodized,.09);
  skin.cover(.77,1.13,.02,.66,2.12,.047,seal);
  p(.51,.255,.067,.142,.154,.369,V.recess);
  socket(.51,.255,.408,.052,.064,A.steel);
  skin(0,2.485,-.25,2.52,.245,.53,shell,.073);
  p(-.48,2.486,.28,1.34,.12,.014,V.recess);
  p(.77,1.99,.066,.842,.273,.17,S.anodized,.04);
  for(const sign of [-1,1]){
    const x=.77+sign*.361;
    p.part(new THREE.CylinderGeometry(.034,.034,1.96,14).translate(x,1.32,.095),A.lip);
    for(const y of [.44,2.19])p(x,y,.02,.113,.19,.126,V.cabinet);
    p.part(caseGeometry(.101,.14,.735,A.finish.tileM).translate(x,1.994,.52),A.steel);
    skin.part(caseGeometry(.111,.074,.436,A.finish.tileM).translate(x,2.044,.415),trim);
    for(const [r,len,offset,tone] of [[.103,.128,0,seal],[.073,.024,.07,shell],[.033,.012,.088,V.copper]])
      p.part(new THREE.CylinderGeometry(r,r,len,20).rotateZ(Math.PI/2).translate(x+sign*offset,1.988,.87),tone);
    const pod=.77+sign*.189;
    skin(pod,1.942,1.032,.141,.17,.112,shell,.035);
    socket(pod,1.94,1.144,.052,.014,seal);
    socket(pod,1.94,1.158,.038,.007,lens);
    led(pod,1.94,1.165,.025,.011,.002,cold);
  }
  p.cable([[.54,2.34,.065],[.51,2.26,.284],[.575,2.188,.454],[.46,2.063,.534]],.021,V.loom.sheath);
  const arc=(batch,r,tube,y,tint,gap)=>batch.part(
    new THREE.TorusGeometry(r,tube,10,44,Math.PI*2-gap*2)
      .rotateZ(Math.PI/2+gap).rotateX(Math.PI/2+.16).translate(.77,y,.87),tint);
  arc(p,.303,.071,1.992,S.anodized,.64);
  arc(skin,.308,.042,2.026,shell,.66);
  arc(p,.277,.034,1.945,seal,.64);
  arc(led,.257,.012,1.923,cold,.76);
}

function examSeat(p,skin,pad) {
  const {shell,seal,trim,pad:vinyl,amber}=examFinish;
  // Палубный фланец, телескопическая опора и два поворотных узла.
  for(const [r1,r2,h,y,tint] of [[.34,.385,.075,.038,seal],[.245,.32,.084,.117,A.steel],
      [.184,.206,.22,.26,S.anodized],[.155,.155,.16,.433,A.lip],[.25,.26,.078,.49,seal]]){
    p.part(new THREE.CylinderGeometry(r1,r2,h,32).translate(0,y,.045),tint);
  }
  const slab=(batch,w,h,d,y,z,angle,color)=>{
    batch.part(caseGeometry(w,h,d,A.finish.tileM).rotateX(angle).translate(0,y,z),color);
  };
  slab(p,.692,.129,.697,.545,.072,-.07,S.anodized);
  // Спина опирается на центральную балку и два наклонных лонжерона.
  // Подголовник вынесен на выдвижной шток с фиксатором.
  slab(p,.268,.889,.098,.996,-.363,-.355,seal);
  slab(skin,.174,.248,.075,1.381,-.481,-.355,A.lip);
  slab(p,.247,.082,.106,1.353,-.471,-.355,S.anodized);
  slab(skin,.455,.529,.102,.404,.589,-.67,shell);
  slab(p,.561,.073,.329,.179,.851,.095,seal);
  for(let i=0;i<5;i++)slab(p,.49,.017,.018,.227-i*.005,.751+i*.051,.095,A.steel);
  // Мягкие секции формируются по суперэллипсоиду с индивидуальной
  // талией, расширением к плечам и охватом по бокам.
  function cushion(w,h,d,y,z,angle,tone,wrap,taper=0,x=0){
    const g=new THREE.BoxGeometry(2,2,2,12,8,4), pos=g.attributes.position;
    for(let i=0;i<pos.count;i++){
      const a=pos.getX(i), b=pos.getY(i), c=pos.getZ(i);
      const r=(a**4+b**4+c**4)**(-.25);
      const u=a*r, v=b*r;
      pos.setXYZ(i,u*w*.5*(1+taper*v),v*h*.5,c*r*d*.5+wrap*u*u);
    }
    pad.part(g.rotateX(angle).translate(x,y,z),tone);
  }
  cushion(.646,.599,.148,.65,.092,-1.64,vinyl,.083,.035);
  cushion(.556,.235,.144,.853,-.192,-.355,trim,.085,-.12);
  cushion(.59,.416,.141,1.142,-.295,-.355,vinyl,.116,.15);
  cushion(.392,.217,.154,1.491,-.413,-.355,trim,.081);
  cushion(.449,.414,.113,.461,.665,-.67,vinyl,.047);
  for(const s of [-1,1]){
    const x=s*.406;
    p.cable([[s*.313,.612,-.163],[s*.281,.885,-.305],[s*.306,1.134,-.387],[s*.251,1.313,-.424],
      [s*.106,1.335,-.45]],.041,A.steel);
    // Боковины поддерживают плечи, между лопатками свободен шток.
    skin.cable([[s*.248,.962,-.287],[s*.315,1.168,-.299],[s*.285,1.275,-.345],[s*.163,1.304,-.385]],.039,shell);
    cushion(.111,.324,.122,1.13,-.191,-.368,seal,.013,.15,s*.275);
    cushion(.092,.18,.135,1.489,-.345,-.355,seal,.01,0,s*.171);
    // Независимые шарниры спинки, подлокотника и опоры голеней.
    const joint=(u,y,z,r,len,tone)=>p.part(
      new THREE.CylinderGeometry(r,r,len,24).rotateZ(Math.PI/2).translate(s*u,y,z),tone);
    joint(.38,.627,-.166,.121,.158,S.anodized);
    joint(.462,.627,-.166,.099,.031,shell);
    joint(.482,.627,-.166,.069,.014,seal);
    joint(.492,.627,-.166,.037,.016,A.lip);
    joint(.285,.586,.422,.082,.133,S.anodized);
    joint(.356,.586,.422,.058,.021,A.steel);
    joint(.371,.586,.422,.032,.013,seal);
    joint(.253,.219,.763,.061,.112,A.steel);
    p.cable([[s*.296,.586,.422],[s*.258,.463,.517],[s*.253,.219,.763]],.027,A.lip);
    p.cable([[x,.627,-.166],[x,.773,-.19],[x,.862,-.094],[x,.894,.117]],.037,A.steel);
    p.cable([[s*.302,.586,.422],[x,.645,.347],[x,.831,.258],[x,.898,.136]],.024,A.lip);
    joint(.404,.841,.25,.047,.105,shell);
    joint(.461,.841,.25,.026,.018,V.copper);
    skin.part(caseGeometry(.128,.067,.358,A.finish.tileM).rotateX(.09).translate(x,.888,.079),shell);
    cushion(.152,.453,.072,.94,.078,-1.48,seal,.014,.095,x);
    skin(x,.872,.259,.072,.018,.011,amber);
  }
  p.cable([[-.26,.255,-.612],[-.26,.22,-.46],[-.24,.154,-.28],[-.139,.168,-.07]],.029,V.loom.sheath);
}

// Нижняя кассета принимает удары у витража. На уровне глаз остаётся
// прозрачное стекло. Меняем только экземпляры двух полотен кабинета.
function fitOfficeGlazing(built,id) {
  const root=built.props[id], pane=root?.getObjectByName('wall-body');
  if(!pane?.material?.isMeshPhysicalMaterial)return;
  const {width,depth}=pane.geometry.parameters;
  const length=Math.max(width,depth), face=Math.min(width,depth)/2;
  const surface=pane.material.clone();
  surface.color.set('#527078');
  surface.opacity=.145;
  surface.envMapIntensity=.34;
  surface.roughness=.26;
  pane.material=surface;
  const p=profiles(root,'office-glazing',false,true);
  const clear=length-2*S.postM;
  for(const side of [-1,1]){
    p.pose(0,(width<depth?Math.PI/2:0)+(side<0?Math.PI:0));
    p(0,.31,face,clear,.44,.009,V.recess,.022);
    p(0,.31,face+.009,clear-.047,.387,.008,S.anodized,.044);
    p(0,.503,face+.017,clear,.055,.003,V.latch);
    p(0,.19,face+.017,clear-.13,.038,.003,V.feed);
    // Маркировка безопасной высоты на обеих сторонах стекла.
    p(0,1.075,face,clear,.018,.001,V.clad);
    for(const s of [-1,1]){
      p(s*(clear/2-.144),1.14,face,.288,.058,.002,V.guard);
      p(s*(clear/2-.319),1.14,face,.031,.058,.002,S.alloy);
    }
  }
  const rail=p.finish();
  rail.userData.noPick=true;
  rail.castShadow=false;
  rail.raycast=()=>{};
}

// Остающиеся при срезе опоры перегородок лежат внутри плинтуса, поэтому
// у целой стены ничего не выступает. Не продлеваем их через дверной просвет.
function partitionSills(room,deck){
  for(const o of room.objects){
    if(o.type!=='wall')continue;
    const lateral=o.rotation===Math.PI/2;
    const {x,z}=o.position;
    const span=o.w-.012;
    const t=FABRICS.wall.styles[o.style]?.thicknessM ?? FABRICS.wall.thicknessM;
    const strip=(u,len,width,base,thick,tone)=>{
      if(lateral)deck(x,-z+u,base,width,len,thick,tone);
      else deck(x+u,-z,base,len,width,thick,tone);
    };
    strip(0,span,t,0,.054,V.recess);
    strip(0,span-.022,t,.054,.012,S.anodized);
    strip(0,span-.07,t*.32,.066,.004,V.feed);
    for(const side of [-1,1])strip(side*(span/2-.082),.067,t+.005,.07,.007,V.latch);
  }
}

// Сменные противоскользящие накладки перед оборудованием. Продольные
// дренажные решётки остаются открытыми, в том числе под рольгангом.
function landingTreads(room,p){
  const lanes=FABRICS.floor.surface.deck.arrival.lanes;
  const drains=[];
  let edge=room.rect.x-room.rect.w/2;
  for(const [width,zone] of lanes){
    if(zone==='drain')drains.push([edge-.035,edge+width+.035]);
    edge+=width;
  }
  p.pose(-Math.PI/2,0);
  function section(x,z,length,across,tone){
    const plate=(u,v,w,d,y,t,ink,chamfer)=>
      across?p(x+v,-z+u,y,d,w,t,ink,chamfer):p(x+u,-z-v,y,w,d,t,ink,chamfer);
    if(length<.42)return;
    plate(0,0,length,.532,.001,.002,V.recess,.07);
    plate(0,0,length-.043,.485,.003,.0016,S.anodized,.055);
    for(const s of [-1,1]){
      plate(s*(length/2-.095),0,.073,.379,.0046,.0024,tone);
      plate(0,s*.198,length-.313,.021,.0046,.0016,V.feed);
    }
    const count=Math.max(1,Math.floor(length/.75)),pitch=(length-.35)/count;
    for(let i=0;i<count;i++){
      const u=(i-(count-1)/2)*pitch;
      for(let j=-1;j<=1;j++)plate(u,j*.102,pitch-.022,.074,.0046,.0018,V.duct);
    }
  }
  for(const o of room.objects){
    const {x,z}=o.position??{};
    if(o.assembly==='arrival_wait'){
      section(x-o.d/2-.42,z,o.w-.08,true,V.latch);
      continue;
    }
    if(!['baggage_bed','waiting_rail','guest_ledge'].includes(o.assembly))continue;
    const baggage=o.assembly==='baggage_bed';
    const center=z+(o.assembly==='waiting_rail'?1:-1)*(o.d/2+.39);
    const tone=baggage?V.guard:V.latch;
    let start=x-o.w/2+.04;
    const end=x+o.w/2-.04;
    for(const [lo,hi] of drains){
      if(hi<=start||lo>=end)continue;
      section((start+lo)/2,center,lo-start,false,tone);
      start=hi;
    }
    section((start+end)/2,center,end-start,false,tone);
  }
  p.finish();
}

// Координаты палубы в метрах. Сборка после установки R7, до снимка
// срезов. Отдельные меши не влияют на плоскости стен, обход или клики.
export function fitArrivalHall(room, built) {
  const security = room.arrivalSecurity, line = room.arrivalQueue;
  if (room.id !== 'loc_main' || !security || !line || built.arrivalTrim) return;
  const localRig=LIGHTING.lighting3?.arrival?.roomRig?.[room.id];
  const finishStyle=localRig?.trim ?? {};
  const { enamel, brass, glass, ice } = intake;
  const blue=finishStyle.inlay ?? intake.blue;
  const trim = built.arrivalTrim = new Map();
  const windowNode=built.props.arrival_registration;
  if(windowNode && room.objects.some(o=>o.id==='arrival_registration' && o.infill==='window'))
    registrationDesk(windowNode);
  fitOfficeGlazing(built,'office_corner');
  fitOfficeGlazing(built,'office_glass');
  const shutters=[], lids=[];
  built.arrivalSecurityVisual={setProgress(value){const f=Math.max(0,Math.min(1,Number(value)||0));for(const e of shutters)e.mesh.position.z=f===0?0:e.dz*f;for(const mesh of lids){mesh.position.y=.43*f;mesh.position.z=f===0?0:-.1*f;}}};
  const batch = (side, name, gain = null) => {
    const p = profiles(built.group, name, gain !== null, gain === null);
    const finish = p.finish;
    p.finish = () => {
      const mesh = finish();
      if (!mesh) return;
      if (gain !== null) mesh.material.color.multiplyScalar(gain);
      mesh.userData.noPick = mesh.userData.noMerge = true;
      mesh.raycast = () => {};
      if (!side) { mesh.castShadow = false; return; }
      const key = 'wall:' + side;
      if (!trim.has(key)) trim.set(key, []);
      trim.get(key).push(mesh);
      return mesh;
    };
    return p;
  };
  landingTreads(room,batch(null,'arrival-treads'));
  // Три парные засечки оставляют подошвы и решётку настила открытыми.
  // Отметки заканчиваются до порога. Разрыв справа показывает выход.
  const deck = batch(null, 'arrival-inlay');
  deck.pose(-Math.PI/2,0);
  partitionSills(room,deck);
  const mark = (x,z,w,d,c) => deck(x,-z,.004,w,d,.003,c,.012);
  const second = room.npcs?.find(n => n.id === 'arrival_queue_marek');
  for (const [i,pos] of [line.counter,second,line.lineBack].entries()) {
    if (!pos) continue;
    for (const s of [-1,1]) {
      deck(pos.x+s*.73,-pos.z,.001,.151,1.212,.003,V.recess,.033);
      mark(pos.x+s*.41,pos.z-.26,.35,.063,i ? enamel : brass);
      mark(pos.x+s*.56,pos.z-.15,.052,.15,i ? enamel : brass);
      mark(pos.x+s*.73,pos.z,.088,1.14,i ? blue : V.guard);
    }
  }
  for (const s of [-1,1]) {
    mark(line.counter.x+s*.73,-.98,.088,.67,blue);
    mark(line.counter.x+s*.73,-.51,.088,.14,enamel);
  }
  for (const x of [1.24,1.59,1.94,2.29]) mark(x,line.counter.z-.12,.235,.052,brass);
  for (const x of [-.47,.47]) mark(line.firstTerminal.x+x,line.firstTerminal.z,.06,.52,blue);
  mark(line.firstTerminal.x,line.firstTerminal.z+.24,.87,.046,enamel);
  built.arrivalFrames = [];
  const rig=localRig?.warm;
  const fittings=new Map([...(room.light?.warm?.additional ?? []),...(rig?.additional ?? [])]
    .map(f=>[f.id,{...f,...rig?.overrides?.[f.id]}]));
  const underLintel={exam:'exam_entry',registry:'north',assignment:'office_entry'};
  for (const opening of room.arrivalOpenings ?? [])
    fitArrivalOpening(room,opening,built,deck,fittings.get(underLintel[opening.mark]),finishStyle.lensGain ?? 1);
  const signs=built.group.getObjectByName('wayfinding');
  const exit=signs?.userData.wayfinding?.find(s=>s.mark==='corridor');
  if(exit){
    const rail=profiles(signs,'arrival-channel',false,true);
    rail(0,0,-.2,exit.width-.06,.33,.171,S.anodized);
    markChannel(rail,0,0,0,exit.width);
    const channel=rail.finish();
    channel.rotation.y=exit.wall.yaw;
    channel.position.set(exit.wall.x,exit.wall.y,exit.wall.z);
    channel.userData.noPick=channel.userData.noMerge=true;
    channel.raycast=()=>{};
  }
  deck.finish();

  // От порога до развилки — две съёмные противоскользящие решётки
  // в одном посадочном месте, заподлицо с обвязкой настила.
  const entry=room.objects.find(o=>o.id==='main_door')?.position;
  if(entry && built.props.arrival_baggage && built.props.arrival_perch){
    const sill=batch(null,'arrival-entry-grate');
    sill.pose(-Math.PI/2,0);
    const z=entry.z-1.84;
    sill(entry.x,-z,.011,2.47,1.89,.009,S.anodized,.17);
    for(const s of [-1,1]){
      const x=entry.x+s*.551;
      sill(x,-z,.02,1.063,1.69,.004,officeFinish.ink,.065);
      for(let i=-9;i<=9;i++)
        sill(x,-z+i*.086,.024,Math.abs(i)===9 ? .91 : .997,.047,.006,A.steel,.012);
      for(const k of [-1,1]){
        sill(entry.x+s*1.15,-z+k*.399,.02,.096,.767,.009,officeFinish.edge,.025);
        sill(entry.x+s*1.15,-z+k*.674,.029,.07,.13,.004,brass,.012);
      }
    }
    sill.finish();
  }

  // Сдвижные служебные створки на глухих панелях боковых стен.
  // Никаких тегов перехода, новых проёмов или точек взаимодействия.
  for (const { side, z } of security.shutters) {
    const sign = side === 'w' ? 1 : -1;
    const u = -sign*z, back = sign*room.rect.x-room.rect.w/2+.355;
    const p = batch(side,'arrival-shutter-'+side);
    p.pose(0,sign*Math.PI/2);
    p(u,1.34,back-.18,2.19,2.68,.19,V.recess,.24);
    p(u,1.34,back+.01,2.06,2.64,.062,V.clad,.21);
    p(u,1.25,back+.072,1.73,2.47,.018,A.seal,.17);
    for (const s of [-1,1]) {
      const leaf=batch(side,'arrival-shutter-leaf-'+side+'-'+s);
      leaf.pose(0,sign*Math.PI/2);
      const x = u+s*.407;
      leaf(x,1.23,back+.09,.789,2.36,.042,S.anodized,.115);
      leaf.cover(x,1.61,back+.132,.69,1.37,.029,finishStyle.shutterEnamel ?? enamel);
      leaf.cover(x,.49,back+.132,.69,.705,.029,V.cabinet,true);
      leaf(x,1.49,back+.161,.604,.126,.006,blue);
      leaf(u+s*.106,1.18,back+.161,.085,.38,.019,V.recess);
      leaf(u+s*.106,1.27,back+.18,.04,.12,.009,brass);
      const mesh=leaf.finish();if(mesh)shutters.push({mesh,dz:-sign*s*.8});
      p(u+s*.932,1.29,back+.072,.082,2.11,.076,V.recess);
      for (const y of [.48,1.94]) p(u+s*.932,y,back+.148,.072,.21,.009,brass);
    }
    p(u,2.535,back+.072,.82,.108,.038,glass);
    p(u,2.535,back+.11,.34,.032,.006,brass);
    p.finish();
  }
  // Плафоны между рёбрами оболочки. Маска совпадает со срезом своей
  // стены, коллайдеров и собственных теневых карт у рассеивателей нет.
  for(const [side,source] of [['w',rig?.overrides?.corner_west],['s',fittings.get('south')]]){
    if(!source?.position)continue;
    const [x,y,z]=source.position, west=side==='w', yaw=west?Math.PI/2:Math.PI;
    const u=west?-z:-x, v=west?room.rect.x-room.rect.w/2+.355:-room.rect.z-room.rect.d/2+.355;
    const width=west?1.47:2.16;
    const body=batch(side,'arrival-sconce-'+side);
    const lens=batch(side,'arrival-sconce-lens-'+side,finishStyle.sconceGain ?? 1);
    body.pose(0,yaw);
    lens.pose(0,yaw);
    body(u,y+.112,v-.091,width,.31,.24,S.anodized,.061);
    body(u,y+.131,v+.147,width-.164,.168,.063,V.clad,.031);
    body(u,y+.102,v+.21,width-.254,.073,.022,V.recess);
    lens(u,y+.102,v+.232,width-.328,.035,.009,source.color);
    for(const s of [-1,1])body(u+s*(width/2-.074),y+.11,v+.14,.122,.242,.112,A.steel,.024);
    lens.pose(Math.PI/2,0);
    if(west)lens(v+.041,-u,-y+.043,.165,width-.238,.009,source.color);
    else lens(-u,-v-.041,-y+.043,width-.238,.165,.009,source.color);
    body.finish();
    lens.finish();
  }

  // Общий шинопровод над обслуживанием и две скрытые ниши.
  const n = batch('n','arrival-gantry'), lamp = batch('n','arrival-diffusers',finishStyle.diffuserGain ?? 1);
  const rail = room.rect.z-room.rect.d/2+.56;
  for (const [i,{x,y,z}] of security.bays.entries()) {
    n(x,y,z-.14,1.31,.53,.67,V.recess,.105);
    const lid=batch('n','arrival-bay-lid-'+i);
    lid(x,y,z+.53,1.22,.44,.039,V.clad,.07);
    lid.cover(x,y,z+.569,.98,.345,.025,S.anodized,true);
    n.pose(-Math.PI/2,0);
    n(x,-z-.21,y+.25,1.21,.66,.03,V.cabinet,.073);
    lid.pose(Math.PI/2,0);
    for (const s of [-1,1]) lid(x+s*.29,z+.21,-y+.265,.566,.68,.017,V.clad,.033);
    const mesh=lid.finish();if(mesh)lids.push(mesh);
    n.pose(0,0);
  }
  // Консоль над регистрацией привязана к реальному тёплому прожектору.
  const work = {...room.light?.warm?.overrides?.workbench,...rig?.overrides?.workbench};
  const [cx,cy,cz]=work.position ?? [
    room.rect.x+(work.x??0)*room.rect.w/2,room.h-(work.drop??.35),
    room.rect.z+(work.z??-.816)*room.rect.d/2
  ];
  const consoles=[[cx,cy,cz,2.83,work.color??'#ffe1b2']];
  for(const [id,width] of [['exam_work',1.82],['mira_work',2.21]]){
    const source=fittings.get(id);
    if(!source?.position)continue;
    const [x,y,z]=source.position;
    consoles.push([x,y+.1,z,width,source.color]);
  }
  // Шина до крайних подвесов: при смещении рабочей оптики кронштейн
  // не должен остаться висеть за торцом шины. Не заходим за линию ниш.
  const start=Math.min(...consoles.map(([x,,,w])=>x-w*.36-.17));
  const end=Math.max(...consoles.map(([x,,,w])=>x+w*.36+.17));
  n((start+end)/2,3.067,rail-.32,end-start,.22,.414,V.recess,.054);
  n((start+end)/2,3.067,rail+.094,end-start-.07,.115,.017,blue);
  for (const [x,y,z,width,color] of consoles) {
    for (const s of [-1,1]) n(x+s*width*.36,y+.134,rail,.104,.152,z-rail,V.cabinet);
    n(x,y+.106,z-.17,width,.211,.322,V.clad,.065);
    n(x,y+.088,z+.152,width-.08,.136,.021,V.recess);
    // С торца видны три секции рассеивателя и нижняя губка отражателя.
    // Цвет приходит от той же оптики, что освещает соответствующий стол.
    const pitch=(width-.24)/3;
    for(const i of [-1,0,1]){
      const u=x+i*pitch;
      lamp(u,y+.076,z+.173,pitch-.041,.039,.006,color);
      n(u,y+.049,z+.173,pitch-.026,.014,.016,V.latch);
    }
    for(const sign of [-1,1])
      n(x+sign*(width/2-.083),y+.096,z+.173,.061,.118,.017,V.copper);
    n.pose(-Math.PI/2,0);
    n(x,-z,y+.207,width-.06,.29,.012,S.anodized);
    n.pose(Math.PI/2,0);
    n(x,z,-y-.016,width-.06,.29,.015,V.recess);
    n.pose(0,0);
    lamp.pose(Math.PI/2,0);
    for(const i of [-1,0,1])lamp(x+i*pitch,z,-y,pitch-.032,.209,.01,color);
    lamp.pose(0,0);
  }
  n.finish();
  lamp.finish();
}

/* Габариты монтажных плит совпадают с локальными осями конкретных
   моделей. Комплект ставится на корень, вне иерархии клипа GLB. */
export function fitEquipment(root, object) {
  const file = root.userData.glb?.url?.split('/').pop();
  const mount = S.machines[file];
  const kind = object.type;
  if (file==='cocoon-locker-c01.glb' && ['arrival_admin_files_a','arrival_admin_files_b'].includes(object.id)) return fitArchive(root);
  if (file === 'tubular-transport-benches.glb') return benchMount(root);
  if (file === 'restraint-bench-locker.glb') {
    const p = profiles(root,'equipment-profiles',false,true);
    if (object.kind === 'bench_locker_arrival') arrivalLocker(root,p);
    const { x,z,top,width,depth } = V.locker;
    serviceCover(p,x,z,top,width,depth,'cell');
    loom(p,x+width/2,top*.68,z,depth*.47);
    for (const s of [-1,1]) {
      const edge = x+s*(width-V.pipeM)/2;
      p(edge,top*.52,z+depth/2,V.pipeM,top*.88,A.bevelM,V.clad);
      p(edge,top*.77,z+depth/2+A.bevelM,V.pipeM,V.apronM,A.bevelM,V.guard);
      // Плоскость боковины 0,46 м от оси. Кассеты заканчиваются
      // на внешнем контуре постамента и не заходят на петлю дверцы.
      p.pose(0,s*Math.PI/2);
      const face=s*x+width/2-.02;
      // Шкаф с длинной утопленной дверцей и узким выпуском у цоколя.
      p.cover(-s*z,1.08,face,depth*.82,1.39,.038,V.cabinet);
      p(-s*z+s*depth*.25,1.05,face+.031,V.clampM,.28,.011,V.recess);
      p.cover(-s*z,.23,face,depth*.82,.25,.038,S.anodized,true);
      p.pose(0,0);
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
  if (mount || kind === 'terminal') {
    const sign = file === 'supply-dispenser-animated.glb' ? -1 : 1;
    loom(p,sign*w/2,mount ? mount.deck*.7 : h*.76,z-d*.17,d*.28);
  }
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
      p.cover(0,.98,.17,.79,.38,r*1.46,V.cabinet,true);
      for (const s of [-1,1]) {
        // Щёки охватывают опоры под подвижным прибором.
        p(s*.516,.66,.146,.085,.98,.083,S.anodized);
        p(s*.516,1.085,.229,.085,.18,b,V.clad);
        p(s*.516,.24,.229,.085,.14,b,V.clad);
        p(s*.445,.7,.14,shoe,.99,r,V.clad,A.cornerM);
        p(s*.445,.81,.14+r,r,.51,b,V.duct);
        p(s*.445,.42,.14+r,V.clipM,.22,b,V.guard);
        p(s*.45,.21,.14,shoe*1.42,.16,shoe,S.anodized);
        p(s*.45,.21,.14+shoe,r,.087,b,A.lip);
        p.pose(0,s*Math.PI/2);
        p.cover(s*.10,.71,.51,.39,.85,b*3,V.cabinet);
        p(s*.10,.86,.54,.24,V.clampM,b,V.recess);
        p.pose(0,0);
      }
      glazing(root,.6,.34,0,.44,.214);
      // Несущие полозья и наружные упоры стойки у основания.
      for (const sign of [-1,1]) {
        p(sign*.51,.126,.24,.187,.19,.34,V.cabinet);
        p(sign*.51,.129,.58,.123,.11,b,V.safety);
        p(sign*.51,.129,.58+b,.061,.048,b,V.recess);
      }
    } else {
      // Боковые кассеты не заходят на дверцу автомата и колесо модуля.
      const dispenser = file === 'supply-dispenser-animated.glb';
      for (const s of [-1,1]) {
        p.pose(0,s*Math.PI/2);
        const side = dispenser ? .44 : .7205;
        if(dispenser) {
          p.cover(0,.64,side,d*.74,.93,b*4,V.cabinet);
          p.cover(0,1.37,side,d*.74,.40,b*4,V.feed,true);
        } else {
          p(0,.92,side,d*.73,1.41,b,V.recess,A.cornerM);
          for(let j=0;j<V.coolingRibs;j++)
            p(d*.58*(j/(V.coolingRibs-1)-.5),.92,side+b,S.finM,1.32,b*2,V.coupling);
          for(const dir of [-1,1])
            p(0,.92+dir*.45,side+b*3,d*.72,V.clampM,b,V.feed);
        }
      }
      serviceCover(p,0,0,mount.deck,w,d,dispenser?'duct':'manifold');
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
      if (kind==='locker') p(s*w*.44,h*.52,d/2,r,h*.8,r,S.alloy);
      p.pose(0,s*Math.PI/2);
      p(0,h*.5,w/2,d*.84,h*.65,b,A.seal,A.cornerM);
      p.cover(0,h*.5,w/2+b,d*.69,h*.54,b,PRESS.skin,kind==='locker');
      p.pose(0,0);
    }
    if (kind === 'locker') {
      const cap = propConfig(kind).parts.find(part => part.name==='cap');
      serviceCover(p,0,0,cap.pos[1]+cap.size[1]/2,w,d);
      p(0,h*.66,d/2,w*.78,h*.54,b*2,V.medical,A.cornerM);
      p(0,h*.72,d/2+2*b,w*.68,h*.33,b,V.enamel,A.cornerM);
      p(0,h*.72,d/2+3*b,w*.39,w*.13,b,V.medical);
      for (const sign of [-1,1])
        p(0,h*.72+sign*w*.13,d/2+3*b,w*.13,w*.13,b,V.medical);
      p(0,h*.47,d/2+2*b,w*.43,r,b,V.duct);
      p.cover(0,h*.19,d/2,w*.78,V.apronM,b*2,V.cabinet,true);
    } else if (kind === 'terminal') {
      const screen = root.getObjectByName('screen');
      if (screen) {
        glazing(screen,.56,.34,0,0,.032);
        const hood = profiles(screen,'terminal-hood',false,true);
        for (const s of [-1,1]) {
          hood(s*.34,0,-.04,.082,.49,.122,V.cabinet);
          hood(s*.34,.133,.082,.052,.137,b,V.safety);
        }
        hood(0,.224,-.05,.76,.071,.18,V.duct);
        hood(0,.224,.13,.71,.033,b,V.clad);
        hood.finish();
      }
      for (const sign of [-1,1]) {
        p(sign*w*.4,h*.5,d/2,r*2,h,r,V.cabinet);
        p(sign*w*.4,h*.77,d/2+r,r*1.33,h*.21,b,V.safety);
      }
      p(0,h+r*.44,.32,w*1.1,r,b,V.enamel);
      p(0,h*.41,d/2,w*.63,h*.32,b,A.seal);
      for (let j=0;j<3;j++) p(0,h*.32+j*r,d/2+b,w*.54,S.finM,b,S.alloy);
    }
  }
  p.finish();
}

function fitHatch(root, w, h, wallHeight, config, detailed) {
  const { frame: F, leaf: L } = config;
  const p = profiles(root,'door-profiles',false,detailed), lamp = profiles(root,'door-lamps',true);
  const gasket = detailed ? profiles(root,'door-gasket',false,true,true) : null;
  const top = F.sillM + h + F.topM;
  const extra = Math.max(0, wallHeight - top);
  const rail = A.railM, lip = A.bevelM;
  const z = A.housingM, half = w/2;
  for (const turn of [0,Math.PI]) {
    p.pose(0,turn); lamp.pose(0,turn);
    if (detailed) {
      p(0,F.sillM/2,F.depthM/2,w, F.sillM,rail*2,S.alloy);
      gasket.pose(0,turn);
      gasket(0,F.sillM/2,F.depthM/2+rail*2,w*.83,F.sillM*.62,lip,A.seal);
      gasket(0,top-F.topM*1.9,L.thicknessM/2,w*.88,rail,rail,A.seal);
      for (const side of [-1,1]) {
        gasket(side*(half-rail*1.38),h/2+F.sillM,L.thicknessM/2,rail*.69,h,rail,A.seal);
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
  p.finish(); lamp.finish(); gasket?.finish();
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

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
  const [repeatX, repeatY] = detailed ? D.arrival.spanM : [span, span];
  const positions = [], colors = [], indices = [], uv = [];
  const bays = deckLayout(detailed);
  for (let ox = 0; ox < w; ox += repeatX) {
    // CanvasTexture инвертирует Y, UV начинаются с нижнего края отсека.
    for (let oy = d - Math.ceil(d / repeatY) * repeatY; oy < d; oy += repeatY) {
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
  if (!detailed) floorAccent(group, w, d, palette);
  return group;
}

/** Отдельный узел за границей игрового пола. Освобождается вместе с нижним ярусом. */
export function createDeckSection(w, d, openings = []) {
  const S = FABRICS.floor.section;
  const root = new THREE.Group();
  root.name = 'deck-section';
  const cube = new THREE.BoxGeometry();
  const tube = new THREE.CylinderGeometry(1, 1, 1, S.ribs);
  const tint = Object.fromEntries(Object.entries(S.colors).map(([k,v]) => [k,new THREE.Color(v)]));
  const batch = () => ({ pos: [], normals: [], colors: [], indices: [] });
  const shell = batch(), light = batch();
  const cuts = Array.from({length:4}, batch);
  let cut;
  const vertex = new THREE.Vector3(), normal = new THREE.Vector3(), color = new THREE.Color();
  const glow = new THREE.Color();
  const origin = new THREE.Vector3(), scale = new THREE.Vector3(), turn = new THREE.Quaternion();
  const edge = new THREE.Matrix4(), matrix = new THREE.Matrix4(), axis = new THREE.Vector3(0,0,1);
  let lamps;

  // Одни буферы на четыре стороны. Локальная X идёт вдоль края, Z направлена наружу.
  function part(shape, paint, x, y, z, a, b, c, angle = 0, continuous = false) {
    const buf = cut || (paint === 'lamp' ? light : shell);
    const first = buf.pos.length / 3;
    turn.setFromAxisAngle(axis, angle);
    matrix.compose(origin.set(x,y,z),turn,scale.set(a,b,c)).premultiply(edge);
    const { position, normal: n } = shape.attributes;
    for (let i=0;i<position.count;i++) {
      vertex.fromBufferAttribute(position,i).applyMatrix4(matrix);
      normal.fromBufferAttribute(n,i).applyQuaternion(turn);
      color.copy(tint[paint]);
      if (cut) {
        // Открытый металл у плоскости среза, окклюзия у дна кабельного канала.
        color.multiplyScalar(.42 + .72 * THREE.MathUtils.clamp(vertex.y/.18,0,1));
      } else if (buf === shell) {
        // Затенение под свесом и локальный тёплый рефлекс от плафона.
        const exposed = THREE.MathUtils.clamp(z*1.8 + normal.y*.19 - Math.abs(y)*.17,0,1);
        color.multiplyScalar(.38 + exposed*.62);
        const u = shape === tube ? x + position.getY(i)*b : x + position.getX(i)*a;
        if (shape === tube) {
          // Снизу труба матовая, наверху протёрта до чистого металла.
          color.multiplyScalar(.93 + .22 * normal.y + .055 * Math.sin(x*7.3 + y));
        }
        for (const lamp of lamps) {
          const r2 = (u-lamp)**2 + (y+.39)**2 + (z-.29)**2;
          color.add(glow.copy(tint.hot).multiplyScalar(.25*Math.exp(-r2*6)));
        }
      }
      normal.transformDirection(edge);
      buf.pos.push(vertex.x,vertex.y,vertex.z);
      buf.normals.push(normal.x,normal.y,normal.z);
      buf.colors.push(color.r,color.g,color.b);
    }
    // Торцы сквозных магистралей закрыты соседней секцией либо угловым кожухом.
    const end = continuous ? shape.groups[0].count : shape.index.count;
    for (let i=0; i<end; i++) {
      const j = shape.index.array[i];
      if (shape !== cube || angle || n.getY(j) >= 0) buf.indices.push(first+j);
    }
  }
  const box = (...args) => part(cube,...args);
  const pipe = (paint,x,y,z,span,r,continuous) => part(tube,paint,x,y,z,r,span,r,-Math.PI/2,continuous);
  function landing(x) {
    const width=S.landingWidthM, depth=S.reachM;
    box('recess',x,-.119,depth/2,width,.18,depth);
    for(let j=0;j<12;j++) {
      box('plate',x+width*((j+.5)/12-.5),-.022,depth/2,width/12-.009,.018,depth-.024);
    }
    box('edge',x,-.06,depth-.012,width,.074,.024);
    for(const side of [-1,1]) {
      const u=x+side*(width/2-.1);
      box('guard',u,-.01,depth/2,.063,.008,depth-.04);
      box('web',u,-.235,.34,.16,.24,.34);
      box('seal',u,-.26,.52,.12,.108,.024);
      box('lamp',u,-.26,.535,.08,.024,.012);
    }
  }
  function fixture(x) {
    box('void',x,-.39,.19,.65,.183,.24);
    box('guard',x,-.39,.315,.53,.12,.035);
    box('lamp',x,-.39,.34,.42,.052,.023);
    for (const s of [-1,1]) {
      box('web',x+s*.137,-.39,.36,.018,.125,.038);
      box('plate',x,-.39+s*.082,.30,.63,.025,.175);
    }
  }
  // Короб стоит на опорной стойке, кабели и трубопровод проходят внутри.
  function shroud(u, vent) {
    const {widthM:b, heightM:h, depthM:t, slots} = S.shroud;
    const face = .29+t*.5;
    box('recess',u,-.92,.29,b,h,t);
    box('web',u,-.92,face+.009,b-.084,h-.076,.018);
    for (const s of [-1,1]) {
      const post=u+s*(b/2-.09);
      box('plate',post,-.92,face+.03,.058,h-.016,.035);
      for(const j of [-1,1]) box('seal',post,-.92+j*.254,face+.053,.023,.023,.014);
      const gland = u+s*(b/2+.018);
      pipe('seal',gland,-.83,.274,.061,.151);
      pipe('plate',gland+s*.028,-.83,.274,.027,.165);
      pipe('plate',gland,-1.107,.285,.051,.092);
    }
    box('void',u,-.92,face+.024,b-.32,h-.21,.016);
    if (vent) {
      const step = (h-.21)/slots;
      for (let j=0;j<slots;j++)
        box('plate',u,-.92+(j+.5-slots/2)*step,face+.044,b-.33,step*.5,.036);
    } else {
      box('plate',u,-.92,face+.037,b-.35,h-.24,.021);
      box('recess',u,-.81,face+.053,b*.27,.066,.016);
    }
  }
  // Срез начинается с наружной стороны игровой палубы. Оба шпангоута
  // у проёма заканчиваются до корпуса перехода, включая их наружные полки.
  function partition(lo,hi,side) {
    const span=hi-lo, mid=(lo+hi)/2;
    if (span < .12) return;
    box('void',mid,.014,.35,span,.056,.70);
    box('plate',mid,.087,.036,span,.18,.072);
    box('edge',mid,.17,.085,span,.026,.026);
    box('web',mid,.076,.66,span,.164,.08);
    box('plate',mid,.158,.629,span,.028,.052);
    box('recess',mid,.072,.282,span,.108,.035);
    box('pipe',mid,.12,.278,span,.034,.063);
    pipe('copper',mid,.093,.39,span,.044);
    pipe('pipe',mid,.082,.518,span,.031);
    const count=Math.max(1,Math.round(span/(S.pitchM*.58))), step=span/count;
    for (let i=0;i<=count;i++) {
      const u=lo+.05+(span-.1)*i/count;
      box('web',u,.103,.347,.064,.15,.538);
      box('plate',u,.176,.347,.099,.022,.538);
      if (i===count || step<.35) continue;
      const x=lo+(i+.5)*step;
      // Пакеты теплоизоляции чередуются с открытыми ячейками. Съёмные
      // накладки перекрывают только часть трассы, сохраняя просветы.
      if ((i+side)%5!==2)
        box('guard',x,.086,.17,step-.24,.102,.126);
      if ((i+side)%3===1) {
        box('plate',x,.151,.447,step*.61,.024,.282);
        for (const s of [-1,1]) box('web',x+s*.19*step,.166,.447,.041,.008,.26);
      } else {
        box('web',x,.139,.45,.055,.018,.274);
      }
    }
  }
  for(let side=0;side<4;side++) {
    const length=side%2?d:w, radius=(side%2?w:d)/2;
    edge.makeRotationY(side*Math.PI/2).multiply(new THREE.Matrix4().makeTranslation(0,0,radius));
    const count=2*Math.max(1,Math.round(length/(2*S.pitchM))), pitch=length/count;
    const gaps=openings.filter(g=>g.side===side).sort((a,b)=>a.x-b.x);
    const center=i=>(i+.5-count/2)*pitch;
    lamps=[];
    for(let i=0;i<count;i++) {
      if ((i+side+1)%S.lampStride === 0) lamps.push(center(i));
    }
    // Межпалубный шов, пояс жёсткости, затем открытая сервисная ниша.
    box('void',0,-S.slabM/2,-.13,length,.55,.26);
    box('recess',0,-.06,.043,length,.11,.093);
    box('edge',0,-.022,.095,length,.029,.016);
    box('web',0,-S.slabM+.036,.085,length,.072,.22);
    box('recess',0,-S.depthM+.065,.087,length,.13,.31);
    for (let i=0;i<count;i++) {
      const x=center(i);
      box(i%3?'web':'plate',x,-.225,.04,pitch-.018,.155,.108);
      box('plate',x,-.31,.066,pitch-.012,.029,.124);
      for(const sign of [-1,1]) {
        box('recess',x+sign*(pitch/2-.14),-.222,.101,.076,.082,.026);
        box('edge',x+sign*(pitch/2-.14),-.222,.118,.036,.037,.016);
      }
      const diagonal=Math.atan2(1.08,pitch-.15)*(i%2?1:-1);
      box('web',x,-1.15,-.086,Math.hypot(1.08,pitch-.15),.139,.142,diagonal);
      box('plate',x,-1.15,-.004,Math.hypot(1.08,pitch-.15),.053,.028,diagonal);
      const u=x-pitch/2;
      box('web',u,-1.086,.084,.149,1.316,.266);
      box('plate',u,-.475,.134,.245,.17,.17);
      box('plate',u,-1.674,.117,.246,.205,.232);
      // Трубные секции стыкуются внутри квадратных угловых кожухов.
      pipe('pipe',x,-.83,.274,pitch,S.pipeRadiusM,true);
      pipe('copper',x,-1.107,.285,pitch,.068,true);
      for(const j of [-1,0,1]) pipe('seal',x,-1.42+j*.094,.272,pitch,.041,true);
      const variant = (i+side*2)%7;
      const joint=x+(i%2?-.21:.21)*pitch;
      if (i>0 && (variant===1 || variant===4)) shroud(u,variant===1);
      if (variant===2 || variant===6) {
        // Сменная муфта и пара подвесных тяг к верхнему поясу.
        pipe('web',joint,-.83,.274,.59,.14);
        for(const s of [-1,1]) {
          pipe('plate',joint+s*.26,-.83,.274,.054,.159);
          box('web',joint+s*.26,-.638,.322,.056,.265,.08);
          box('plate',joint+s*.26,-.545,.29,.139,.05,.255);
        }
      }
      pipe('seal',joint,-.83,.274,.14,.136);
      for(const sign of [-1,1]) {
        pipe('edge',joint+sign*.047,-.83,.274,.043,.161);
        pipe('plate',joint+sign*.044,-1.107,.285,.028,.088);
      }
      for(const v of [u,x]) {
        box('web',v,-1.42,.326,.067,.33,.042);
        if (v===u || variant%3===0) box('plate',v,-.83,.337,.069,.35,.151);
      }
    }
    // Один угловой башмак на каждую пару смежных граней.
    box('recess',length/2,-.94,.024,.37,1.8,.39);
    box('web',length/2+.161,-1.126,.161,.524,1.17,.524);
    for (const y of [-.596,-1.679]) box('plate',length/2+.161,y,.161,.555,.099,.555);
    for(const x of lamps) fixture(x);
    for (const gap of gaps) landing(gap.x);
    cut=cuts[side];
    let start=-length/2;
    for (const {x,width} of gaps) {
      partition(start,Math.min(length/2,x-width/2),side);
      start=Math.max(start,x+width/2);
    }
    partition(start,length/2+.70,side);
    cut=null;
  }
  cube.dispose();
  tube.dispose();
  const steel = new THREE.MeshStandardMaterial({vertexColors:true,...S.steel});
  for (const buf of [shell, light, ...cuts]) {
    const geometry = new THREE.BufferGeometry();
    for (const [key,data] of [['position',buf.pos],['normal',buf.normals],['color',buf.colors]]) {
      geometry.setAttribute(key,new THREE.Float32BufferAttribute(data,3));
    }
    geometry.setIndex(buf.indices);
    const material = buf !== light ? steel
      : new THREE.MeshBasicMaterial({vertexColors:true,color:new THREE.Color().multiplyScalar(S.lampIntensity)});
    const mesh = new THREE.Mesh(geometry,material);
    mesh.name = buf === shell ? 'deck-section-steel' : buf === light ? 'deck-section-lights'
      : 'deck-cut-'+cuts.indexOf(buf);
    mesh.raycast = () => {};
    mesh.castShadow = false;
    root.add(mesh);
  }
  return root;
}

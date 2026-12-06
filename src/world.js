/* ══════════════════════════════════════════════════════════════════════════
   src/world.js · ЛОР-РЕДАКЦИЯ · часть 2/3
   Геометрия строится из данных: LOCATIONS (assets/data/room.json).
   Одна большая комната loc_main: коридоров, дверей и проёмов между узлами нет.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { CONFIG, CHARACTERS, LOCATIONS, CORRIDORS, DOORS, SECTORS } from './data.js';
import MATS from '../assets/data/materials.json' with { type: 'json' };
import LIGHTS from '../assets/data/lighting.json' with { type: 'json' };
import TEX from '../assets/data/textures.json' with { type: 'json' };

const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const M = CONFIG.movement;
const EPS = 0.02;

/* ── данные сцены: материалы, свет, текстуры ──────────────────────────── */
const PAL = MATS.palette;
const MDEF = MATS.defaults;
const css = name => PAL[name];
const colorOf = name => new THREE.Color(css(name));
const emissiveOf = name => MATS.emissive[name];

const matCache = new Map();
function mat(name, extra) {
  if (!extra && matCache.has(name)) return matCache.get(name);
  const d = MATS.materials[name];
  const m = new THREE.MeshStandardMaterial({
    color: new THREE.Color(d.color),
    roughness: d.roughness ?? MDEF.roughness,
    metalness: d.metalness ?? MDEF.metalness,
    envMapIntensity: d.envMapIntensity ?? MDEF.envMapIntensity
  });
  if (d.transparent) { m.transparent = true; m.opacity = d.opacity; m.depthWrite = d.depthWrite !== false; }
  if (d.side === 'double') m.side = THREE.DoubleSide;
  if (extra?.map) m.map = extra.map;
  if (!extra) matCache.set(name, m);
  return m;
}

/* неон приглушён: станция, а не киберпанк-улица */
const NEON_GAIN = MATS.neonGain;
const neonMats = [];
function neonMat(hex, base, flicker = false, manual = false) {
  const m = new THREE.MeshStandardMaterial({ color: colorOf('neonDark'), emissive: new THREE.Color(hex), emissiveIntensity: base });
  if (!manual) neonMats.push({ m, base: base * NEON_GAIN, flicker });
  return m;
}
function neonOf(name, colorHex) {
  const e = MATS.neon[name];
  return neonMat(colorHex ?? css(e.color), e.intensity, !!e.flicker, !!e.manual);
}
function basicMat(name, extra = {}) {
  const b = MATS.basic[name];
  return new THREE.MeshBasicMaterial({
    color: colorOf(b.color), transparent: true, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false,
    ...(b.opacity !== undefined ? { opacity: b.opacity } : {}), ...extra
  });
}
function pointsMat(name, extra = {}) {
  const b = MATS.basic[name];
  return new THREE.PointsMaterial({
    size: b.size, map: softDot, color: colorOf(b.color), transparent: true,
    opacity: b.opacity, depthWrite: false, blending: THREE.AdditiveBlending, ...extra
  });
}
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const softDot = canvasTex(TEX.softDot.size, TEX.softDot.size, g => {
  const S = TEX.softDot;
  const r = g.createRadialGradient(S.center, S.center, 0, S.center, S.center, S.radius);
  for (const [p, c] of S.stops) r.addColorStop(p, c);
  g.fillStyle = r; g.fillRect(0, 0, S.size, S.size);
});
const coneGrad = canvasTex(TEX.coneGrad.w, TEX.coneGrad.h, g => {
  const S = TEX.coneGrad;
  const r = g.createLinearGradient(0, 0, 0, S.h);
  for (const [p, c] of S.stops) r.addColorStop(p, c);
  g.fillStyle = r; g.fillRect(0, 0, S.w, S.h);
});
const floorTexCache = {};
function floorTex(sector, kind) {
  const key = sector + ':' + kind;
  if (floorTexCache[key]) return floorTexCache[key];
  const F = TEX.floor, size = F.size;
  const t = canvasTex(size, size, g => {
    g.fillStyle = F.base[kind] || F.baseDefault; g.fillRect(0, 0, size, size);
    /* крупные плиты с тёмными швами */
    const step = F.seamStep[kind] || F.seamStep.default;
    g.strokeStyle = F.seam.color; g.lineWidth = F.seam.width;
    for (let i = 0; i <= size; i += step) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, size); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(size, i); g.stroke();
    }
    /* светлая фаска шва */
    g.strokeStyle = F.bevel.color; g.lineWidth = F.bevel.width;
    for (let i = 1; i <= size; i += step) {
      g.beginPath(); g.moveTo(i + F.bevel.offset, 0); g.lineTo(i + F.bevel.offset, size); g.stroke();
      g.beginPath(); g.moveTo(0, i + F.bevel.offset); g.lineTo(size, i + F.bevel.offset); g.stroke();
    }
    /* решётка */
    if (kind === 'grate') {
      const G = F.grate;
      g.fillStyle = G.fill;
      for (let y = 0; y < size; y += G.cell) for (let x = 0; x < size; x += G.cell) g.fillRect(x + G.bar[0], y + G.bar[1], G.bar[2], G.bar[3]);
      g.fillStyle = G.rail;
      for (let y = 0; y < size; y += G.cell) g.fillRect(0, y + G.railY, size, G.railH);
    }
    /* мох и порода */
    if (kind === 'moss') { const S = F.moss; g.fillStyle = S.fill; for (let i = 0; i < S.count; i++) { const r = S.rMin + Math.random() * (S.rMax - S.rMin); g.beginPath(); g.arc(Math.random() * size, Math.random() * size, r, 0, 7); g.fill(); } }
    if (kind === 'rock') { const S = F.rock; g.fillStyle = S.fill; for (let i = 0; i < S.count; i++) { g.beginPath(); g.arc(Math.random() * size, Math.random() * size, S.rMin + Math.random() * (S.rMax - S.rMin), 0, 7); g.fill(); } }
    /* мокрые разводы: тёмные лужи с мягким краем */
    { const S = F.wet; for (let i = 0; i < S.count; i++) { const r = S.rMin + Math.random() * (S.rMax - S.rMin); const cx = Math.random() * size, cy = Math.random() * size;
      const rr = g.createRadialGradient(cx, cy, 0, cx, cy, r); rr.addColorStop(0, S.color); rr.addColorStop(1, S.edge);
      g.fillStyle = rr; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); } }
    /* масляные пятна и царапины */
    { const O = F.oil; g.fillStyle = O.fill; for (let i = 0; i < O.count; i++) { g.beginPath(); g.arc(Math.random() * size, Math.random() * size, O.rMin + Math.random() * (O.rMax - O.rMin), 0, 7); g.fill(); } }
    { const S = F.scratch; g.strokeStyle = S.color; g.lineWidth = 1; for (let i = 0; i < S.count; i++) { const x = Math.random() * size, y = Math.random() * size; g.beginPath(); g.moveTo(x, y); g.lineTo(x + S.lenMin + Math.random() * (S.lenMax - S.lenMin), y + (Math.random() - .5) * S.spread); g.stroke(); } }
    { const S = F.speck; g.fillStyle = S.color; for (let i = 0; i < S.count; i++) g.fillRect(Math.random() * size, Math.random() * size, S.size, S.size); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  floorTexCache[key] = t;
  return t;
}

/* ── реестр узлов (комнаты; коридоров в схеме нет) ────────────────────── */
const NODES = {};
for (const l of Object.values(LOCATIONS)) NODES[l.id] = { id: l.id, kind: 'room', ...l.rect, h: l.h, sector: l.sector, data: l };
for (const c of CORRIDORS) NODES[c.id] = { id: c.id, kind: 'corr', ...c, sector: null, data: c };
const rect = n => ({ x0: n.x - n.w / 2, x1: n.x + n.w / 2, z0: n.z - n.d / 2, z1: n.z + n.d / 2 });
const R = {}; for (const id in NODES) R[id] = rect(NODES[id]);

function overlap(a, b) {
  const x0 = Math.max(a.x0, b.x0), x1 = Math.min(a.x1, b.x1);
  const z0 = Math.max(a.z0, b.z0), z1 = Math.min(a.z1, b.z1);
  if (x1 < x0 - EPS || z1 < z0 - EPS) return null;
  return { x0, x1, z0, z1, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2 };
}
/* проёмы стороны: где соседний узел касается границы */
function sideGaps(id, side) {
  const a = R[id], out = [];
  for (const other in R) {
    if (other === id) continue;
    const b = R[other];
    if (side === 'n' && !(b.z0 <= a.z0 + EPS && b.z1 >= a.z0 - EPS)) continue;
    if (side === 's' && !(b.z0 <= a.z1 + EPS && b.z1 >= a.z1 - EPS)) continue;
    if (side === 'w' && !(b.x0 <= a.x0 + EPS && b.x1 >= a.x0 - EPS)) continue;
    if (side === 'e' && !(b.x0 <= a.x1 + EPS && b.x1 >= a.x1 - EPS)) continue;
    const o = overlap(a, b); if (!o) continue;
    if (side === 'n' || side === 's') { if (o.x1 - o.x0 > .4) out.push([o.x0, o.x1]); }
    else { if (o.z1 - o.z0 > .4) out.push([o.z0, o.z1]); }
  }
  return out.sort((p, q) => p[0] - q[0]);
}

export const World = {
  refs: {}, nodes: NODES, rects: R, colliders: [], mapDots: [],
  floors: [], interactiveRoots: [], interactives: {}, npcs: {}, player: null,
  doors: {}, doorList: [], nav: null
};

/* ═══ ПЕРСОНАЖИ ═══════════════════════════════════════════════════════ */
const normBone = v => String(v || '').split(/[|/:]/).pop().toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^mixamorig/, '');

function proceduralHumanoid(tint) {
  const suit = mat('charSuit').clone(); suit.color.set(tint || css('charSuit'));
  const accent = mat('charAccent');
  const visor = mat('charVisor');
  const dark = mat('charDark');
  const g = new THREE.Group(); g.scale.setScalar(.88);
  const hips = new THREE.Group(); hips.position.y = .95; g.add(hips);
  hips.add(new THREE.Mesh(new THREE.BoxGeometry(.34, .22, .24), dark));
  const spine = new THREE.Group(); spine.position.y = .12; hips.add(spine);
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(.26, .34, 4, 14), suit); torso.position.y = .32; spine.add(torso);
  const chest = new THREE.Mesh(new THREE.BoxGeometry(.2, .12, .05), neonOf('chest')); chest.position.set(0, .4, .25); spine.add(chest);
  const pack = new THREE.Mesh(new THREE.BoxGeometry(.32, .44, .18), suit); pack.position.set(0, .35, -.28); spine.add(pack);
  const head = new THREE.Group(); head.position.y = .62; spine.add(head);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(.21, 20, 16), suit); helmet.position.y = .12; head.add(helmet);
  const vis = new THREE.Mesh(new THREE.SphereGeometry(.165, 18, 14), visor); vis.scale.z = .62; vis.position.set(0, .12, .1); head.add(vis);
  const mkArm = s => { const a = new THREE.Group(); a.position.set(s * .31, .5, 0); spine.add(a);
    const up = new THREE.Mesh(new THREE.CapsuleGeometry(.07, .26, 4, 10), suit); up.position.y = -.16; a.add(up);
    const fo = new THREE.Mesh(new THREE.CapsuleGeometry(.06, .24, 4, 10), suit); fo.position.y = -.45; a.add(fo);
    const gl = new THREE.Mesh(new THREE.SphereGeometry(.075, 10, 10), accent); gl.position.y = -.62; a.add(gl); return a; };
  const armL = mkArm(-1), armR = mkArm(1);
  const mkLeg = s => { const l = new THREE.Group(); l.position.set(s * .12, -.08, 0); hips.add(l);
    const th = new THREE.Mesh(new THREE.CapsuleGeometry(.09, .3, 4, 10), suit); th.position.y = -.2; l.add(th);
    const sh = new THREE.Mesh(new THREE.CapsuleGeometry(.075, .3, 4, 10), suit); sh.position.y = -.58; l.add(sh);
    const bt = new THREE.Mesh(new THREE.BoxGeometry(.15, .11, .26), accent); bt.position.set(0, -.8, .05); l.add(bt); return l; };
  const legL = mkLeg(-1), legR = mkLeg(1);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  let phase = 0, gest = null;
  return { group: g,
    gesture(t) { gest = { type: t, t: 1 }; },
    update(dt, ctx) {
      const st = ctx.state || 'idle';
      phase += dt * (st === 'run' ? 10 : 2) * (ctx.anim || 1);
      const amp = st === 'run' ? .75 : .05;
      legL.rotation.x = Math.sin(phase) * amp; legR.rotation.x = -Math.sin(phase) * amp;
      armL.rotation.x = -Math.sin(phase) * amp * .8; armR.rotation.x = Math.sin(phase) * amp * .8;
      armL.rotation.z = 0; armR.rotation.z = 0;
      hips.position.y = .95 + (st === 'idle' ? Math.sin(phase) * .02 : Math.abs(Math.cos(phase)) * .05);
      spine.rotation.x = st === 'run' ? .18 : 0;
      head.rotation.set(0, Math.sin(phase * .5) * .06, 0);
      if (gest) {
        gest.t = Math.max(0, gest.t - dt / 1.1);
        const p = 1 - gest.t, e = gest.t;
        if (gest.type === 'nod') head.rotation.x = Math.sin(p * Math.PI * 3) * .32 * e;
        else if (gest.type === 'shake') head.rotation.y = Math.sin(p * Math.PI * 4) * .42 * e;
        else if (gest.type === 'wave') { const lift = Math.sin(clamp(p * 1.4, 0, 1) * Math.PI); armR.rotation.z = -1.7 * lift * e; armR.rotation.x += Math.sin(p * 14) * .3 * lift * e; }
        if (gest.t <= 0) gest = null;
      }
    } };
}

function buildHologram(def) {
  const color = new THREE.Color(def.color || '#37e6ff');
  const uniforms = { uTime: { value: 0 }, uColor: { value: color.clone() }, uBoost: { value: 0 } };
  const holoMat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vN; varying vec3 vW;
      void main(){ vN=normalize(mat3(modelMatrix)*normal); vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz;
        gl_Position=projectionMatrix*viewMatrix*wp; }`,
    fragmentShader: `uniform float uTime; uniform vec3 uColor; uniform float uBoost;
      varying vec3 vN; varying vec3 vW;
      void main(){ vec3 V=normalize(cameraPosition-vW);
        float fr=pow(1.0-abs(dot(normalize(vN),V)),1.7);
        float scan=0.62+0.38*sin(vW.y*46.0-uTime*4.5);
        float fl=0.9+0.1*sin(uTime*23.0+sin(uTime*7.3)*2.0);
        float a=(0.28+0.85*fr)*scan*fl*(0.85+0.5*uBoost);
        gl_FragColor=vec4((uColor*(1.0+1.4*fr)+vec3(0.15)*fr)*a,1.0); }`
  });
  const root = new THREE.Group();
  const baseMetal = mat('hologramBase');
  const proj = new THREE.Mesh(new THREE.CylinderGeometry(.5, .6, .14, 20), baseMetal); proj.position.y = .07; proj.castShadow = true; root.add(proj);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.46, .04, 8, 32), neonMat(color.getHex(), emissiveOf('hologramRing'))); ring.rotation.x = Math.PI / 2; ring.position.y = .15; root.add(ring);
  const fig = new THREE.Group(); fig.position.y = .5; root.add(fig);
  const add = (geo, x, y, z, rz = 0) => { const m = new THREE.Mesh(geo, holoMat); m.position.set(x, y, z); m.rotation.z = rz; fig.add(m); };
  add(new THREE.SphereGeometry(.16, 18, 14), 0, 1.6, 0);
  add(new THREE.CapsuleGeometry(.17, .36, 4, 12), 0, 1.22, 0);
  add(new THREE.ConeGeometry(.32, .7, 16), 0, .6, 0);
  add(new THREE.CapsuleGeometry(.05, .4, 4, 8), -.26, 1.18, 0, .35);
  add(new THREE.CapsuleGeometry(.05, .4, 4, 8), .26, 1.18, 0, -.35);
  const HL = LIGHTS.hologram;
  const light = new THREE.PointLight(color.clone(), HL.intensity, HL.distance, HL.decay); light.position.y = HL.y; root.add(light);
  const lc = document.createElement('canvas'); lc.width = 512; lc.height = 128;
  const lt = new THREE.CanvasTexture(lc); lt.colorSpace = THREE.SRGBColorSpace;
  const drawLabel = hex => { const g = lc.getContext('2d'); g.clearRect(0, 0, 512, 128);
    g.font = '700 40px Jura, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = hex; g.shadowBlur = 20; g.fillStyle = hex; g.fillText(def.label || def.name, 256, 64); lt.needsUpdate = true; };
  drawLabel(def.color || '#37e6ff');
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: lt, transparent: true, depthWrite: false }));
  sp.scale.set(2, .5, 1); sp.position.y = 2.45; root.add(sp);
  return { group: root, uniforms, light, ring, drawLabel,
    gesture() {},
    update(dt, ctx) {
      uniforms.uTime.value = ctx.t;
      uniforms.uBoost.value += ((ctx.dialogue ? 1 : 0) - uniforms.uBoost.value) * Math.min(1, dt * 4);
      fig.position.y = .5 + Math.sin(ctx.t * .8) * .06; fig.rotation.y = ctx.t * .3;
    },
    setHue(hex) { uniforms.uColor.value.set(hex); ring.material.emissive.set(hex); light.color.set(hex); drawLabel(hex); } };
}

/* ── кэш моделей: тринадцать персонажей грузят один Astronaut.fbx ──────── */
THREE.Cache.enabled = true;
const templateCache = new Map();   /* url -> Promise<{ model, nodes, height }> */
const clipCache = new Map();       /* url -> Promise<AnimationClip> */

function parallelTraverse(a, b, cb) {
  cb(a, b);
  for (let i = 0; i < a.children.length; i++) parallelTraverse(a.children[i], b.children[i], cb);
}
/* клон скелетной модели: свой скелет и кости, общие geometry/material */
function cloneSkinned(source) {
  const sourceOf = new Map(), cloneOf = new Map();
  const clone = source.clone();
  parallelTraverse(source, clone, (s, c) => { sourceOf.set(c, s); cloneOf.set(s, c); });
  clone.traverse(node => {
    if (!node.isSkinnedMesh) return;
    const src = sourceOf.get(node);
    node.skeleton = src.skeleton.clone();
    node.bindMatrix.copy(src.bindMatrix);
    node.skeleton.bones = src.skeleton.bones.map(b => cloneOf.get(b));
    node.bind(node.skeleton, node.bindMatrix);
  });
  return clone;
}
function prepareTemplate(model, def) {
  const height = def.model.height || 1.8;
  const sb = new THREE.Box3().setFromObject(model);
  const size = sb.getSize(new THREE.Vector3()), center = sb.getCenter(new THREE.Vector3());
  model.scale.setScalar(height / Math.max(size.y, .001));
  model.position.set(-center.x * model.scale.x, 0, -center.z * model.scale.z);
  model.updateMatrixWorld(true);
  const sb2 = new THREE.Box3().setFromObject(model);
  model.position.y += .01 - sb2.min.y; model.updateMatrixWorld(true);
  model.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true;
    if (c.isSkinnedMesh) c.frustumCulled = false;
    if (c.material) { c.material.side = THREE.DoubleSide; c.material.needsUpdate = true; } } });
  const nodes = new Map();
  model.traverse(n => { if (n.isSkinnedMesh && n.skeleton) for (const b of n.skeleton.bones) {
    if (!b || !b.name) continue; b.name = b.name.replace(/:/g, '');
    const k = normBone(b.name); if (k && !nodes.has(k)) nodes.set(k, b.name); } });
  model.traverse(n => { if (!n.name) return; n.name = n.name.replace(/:/g, '');
    const k = normBone(n.name); if (k && !nodes.has(k)) nodes.set(k, n.name); });
  return { model, nodes, height };
}
/* имена дорожек клипа приводятся к скелету шаблона; клип клонируется на персонажа */
function retargetClip(clip, nodes, def) {
  const ok = [];
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'); if (dot < 1) continue;
    const k = normBone(tr.name.slice(0, dot)), prop = tr.name.slice(dot), target = nodes.get(k);
    if (!target) continue;
    if (k === 'hips' && prop === '.position') continue;
    tr.name = target + prop; ok.push(tr);
  }
  clip.tracks = ok;
  if (!ok.length) throw new Error('клип не совпал со скелетом ' + def.id);
  return clip;
}
/* шаблон и клипы грузятся один раз на url, дальше — из кэша */
function characterAssets(def, manager) {
  const loader = new FBXLoader(manager);
  const modelUrl = def.model.url;
  if (!templateCache.has(modelUrl)) templateCache.set(modelUrl, loader.loadAsync(modelUrl).then(m => prepareTemplate(m, def)));
  const keys = Object.keys(def.anims || {});
  const clips = keys.map(k => {
    const url = def.anims[k];
    if (!clipCache.has(url)) clipCache.set(url, loader.loadAsync(url)
      .then(r => r.animations?.[0] || null)
      .catch(e => { console.warn('[world] ' + k + ':', e.message || e); return null; }));
    return clipCache.get(url);
  });
  return Promise.all([templateCache.get(modelUrl), ...clips]).then(([tpl, ...cs]) => {
    const rig = [];
    keys.forEach((k, i) => {
      if (!cs[i]) return;
      try { rig.push({ k, clip: retargetClip(cs[i].clone(), tpl.nodes, def) }); }
      catch (e) { console.warn('[world]', e.message); }
    });
    return { tpl, rig };
  });
}

function loadFBXCharacter(ctl, def, onProgress) {
  const manager = new THREE.LoadingManager();
  if (def.model?.texture) manager.setURLModifier(u => /\.(png|jpe?g|tga)$/i.test(u) ? def.model.texture : u);
  if (onProgress) manager.onProgress = (u, l, t) => onProgress(l / Math.max(t, 1));
  let settled = false;
  const fallback = () => {
    const h = proceduralHumanoid(def.tint);
    ctl.root.add(h.group); ctl.impl = h; ctl.ready = true; ctl.kind = 'humanoid'; ctl.onReady?.(true);
  };
  const watchdog = setTimeout(() => { if (!settled) { settled = true; fallback(); } }, MATS.loading.watchdogMs);
  characterAssets(def, manager).then(({ tpl, rig }) => {
    if (settled) return; settled = true; clearTimeout(watchdog);
    const model = cloneSkinned(tpl.model);
    const fit = (def.model.height || tpl.height) / tpl.height;
    if (Math.abs(fit - 1) > 1e-3) { model.scale.multiplyScalar(fit); model.updateMatrixWorld(true); }
    ctl.root.add(model);
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const { k, clip } of rig) actions[k] = mixer.clipAction(clip);
    if (!actions.idle) { ctl.root.remove(model); fallback(); return; }
    const findBone = k => { const name = tpl.nodes.get(k); if (!name) return null; let f = null;
      model.traverse(n => { if (n.name === name) f = n; }); return f; };
    const bones = { head: findBone('head'), armR: findBone('rightarm'), foreR: findBone('rightforearm') };
    let active = null, cur = 'idle', gest = null, ts = 1;
    const fade = (next, dur = .2) => {
      if (!next || active === next) return;
      next.reset(); next.enabled = true; next.setEffectiveTimeScale(1); next.setEffectiveWeight(1); next.fadeIn(dur);
      if (active) active.crossFadeTo(next, dur, false);
      next.play(); active = next;
    };
    actions.idle.setLoop(THREE.LoopRepeat, Infinity); fade(actions.idle, .01);
    mixer.addEventListener('finished', e => {
      if (e.action === actions.stop && cur === 'stopping') { actions.idle.setLoop(THREE.LoopRepeat, Infinity); fade(actions.idle, .18); cur = 'idle'; }
    });
    ctl.impl = {
      gesture(t) { if (bones.head || bones.armR) gest = { type: t, t: 1 }; },
      setLocomotion(n) {
        if (n === cur) return;
        if (n === 'run' && actions.run) { actions.run.setLoop(THREE.LoopRepeat, Infinity); actions.run.clampWhenFinished = false; fade(actions.run, .16); cur = 'run'; }
        else if (n === 'idle') {
          if (cur === 'run' && actions.stop) {
            const s = actions.stop; s.reset(); s.setLoop(THREE.LoopOnce, 1); s.clampWhenFinished = true; s.fadeIn(.12);
            if (active) active.crossFadeTo(s, .12, false); s.play(); active = s; cur = 'stopping';
          } else if (cur !== 'stopping') { fade(actions.idle, .22); cur = 'idle'; }
        }
      },
      update(dt, ctx) {
        mixer.timeScale = ctx.anim || 1;
        if (cur === 'run' && actions.run) {
          const target = clamp((ctx.speed || 0) / M.run, .6, 1.9);
          ts += (target - ts) * Math.min(1, dt * 6); actions.run.setEffectiveTimeScale(ts);
        }
        mixer.update(dt);
        if (gest) {
          gest.t = Math.max(0, gest.t - dt / 1.1);
          const p = 1 - gest.t, e = gest.t;
          if (gest.type === 'nod' && bones.head) bones.head.rotation.x += Math.sin(p * Math.PI * 3) * .32 * e;
          else if (gest.type === 'shake' && bones.head) bones.head.rotation.y += Math.sin(p * Math.PI * 4) * .42 * e;
          else if (gest.type === 'wave' && bones.armR) {
            const lift = Math.sin(clamp(p * 1.4, 0, 1) * Math.PI);
            bones.armR.rotation.z -= 1.5 * lift * e;
            if (bones.foreR) bones.foreR.rotation.z += Math.sin(p * 14) * .4 * lift * e;
          }
          if (gest.t <= 0) gest = null;
        }
      }
    };
    ctl.kind = 'fbx'; ctl.ready = true;
    mixer.update(0); model.updateMatrixWorld(true);
    model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
    const pb = new THREE.Box3().setFromObject(model);
    if (Number.isFinite(pb.min.y)) { model.position.y += .01 - pb.min.y; model.updateMatrixWorld(true); }
    ctl.onReady?.(false);
  }).catch(err => {
    console.warn('[world] FBX ' + def.id + ':', err.message || err);
    if (settled) return; settled = true; clearTimeout(watchdog); fallback();
  });
}

export function createCharacter(def, opts = {}) {
  const ctl = { def, root: new THREE.Group(), ready: false, kind: def.kind, impl: null, onReady: opts.onReady,
    setLocomotion(n) { this.impl?.setLocomotion?.(n); },
    gesture(t) { this.impl?.gesture?.(t); },
    update(dt, ctx) { this.impl?.update?.(dt, ctx); } };
  if (def.kind === 'hologram') { ctl.impl = buildHologram(def); ctl.root.add(ctl.impl.group); ctl.ready = true; }
  else loadFBXCharacter(ctl, def, opts.onProgress);
  if (def.spawn) { ctl.root.position.set(def.spawn.x, 0, def.spawn.z); ctl.root.rotation.y = def.spawn.facing || 0; }
  return ctl;
}
export function createPlayer(opts = {}) {
  const ctl = createCharacter(CHARACTERS.echo7, opts);
  const ring = new THREE.Mesh(new THREE.RingGeometry(.55, .66, 32), basicMat('playerRing'));
  ring.rotation.x = -Math.PI / 2; ring.position.y = .012; ctl.root.add(ring);
  const blob = new THREE.Mesh(new THREE.CircleGeometry(.5, 24), basicMat('blobShadow', { blending: THREE.NormalBlending }));
  blob.rotation.x = -Math.PI / 2; blob.position.y = .014; blob.visible = false; ctl.root.add(blob);
  World.refs.blobShadow = blob; World.player = ctl;
  return ctl;
}

/* ═══ ПРОПСЫ ═══════════════════════════════════════════════════════════ */
const metal = mat('steel');
const panel = mat('dark');
const fabric = mat('fabric');

function screenMat(hex, w = 256, h = 160, title = 'GrailOS') {
  const S = MATS.screen;
  const tex = canvasTex(w, h, g => {
    g.fillStyle = S.bg; g.fillRect(0, 0, w, h);
    g.fillStyle = hex; g.font = `700 ${S.titleSize}px JetBrains Mono, monospace`; g.fillText(title, S.pad, S.titleY);
    g.strokeStyle = hex + S.alphaSuffix; g.lineWidth = S.borderWidth;
    for (let i = 0; i < S.rows; i++) { g.beginPath(); g.moveTo(S.pad, S.lineTop + i * S.lineStep); g.lineTo(w - S.pad - Math.random() * S.lineJitter, S.lineTop + i * S.lineStep); g.stroke(); }
    g.strokeStyle = hex; g.strokeRect(S.border, S.border, w - S.border * 2, h - S.border * 2);
  });
  const m = new THREE.MeshStandardMaterial({ color: colorOf('black'), emissive: colorOf('white'), emissiveMap: tex, emissiveIntensity: S.emissiveIntensity });
  neonMats.push({ m, base: S.emissiveIntensity, flicker: false });
  return m;
}
/* экраны и таблички — двусторонние: комната одна, камера облетает её и кругом
   только текст. Пустой ободок обратной стороны дёргать не даёт. */
function fixScreen(m) { if (m && m.material) m.material.side = THREE.DoubleSide; return m; }

function buildProp(p, sectorColor) {
  /* экраны смотрят в комнату: билдер выравнивает пропу по ближайшей стене,
     а данные задают только место и поворот */
  const r = R[p.location] || R[Object.keys(R)[0]];
  const nearZ = Math.min(Math.abs(p.z - r.z0), Math.abs(p.z - r.z1));
  const nearX = Math.min(Math.abs(p.x - r.x0), Math.abs(p.x - r.x1));
  const side = nearZ < nearX ? (p.z > 0 ? 0 : Math.PI) : (p.x < 0 ? Math.PI / 2 : -Math.PI / 2);
  const g = new THREE.Group();
  const box = (w, h, d, mat, y, x = 0, z = 0) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m; };
  const glow = neonMat(sectorColor, emissiveOf('sectorGlow'));
  switch (p.type) {
    case 'desk': box(2.2, .95, .8, metal, .48); box(2.2, .06, .9, panel, .98); fixScreen(box(1.4, .5, .05, screenMat(sectorColor, 256, 128, p.label), 1.3, 0, -.3)); break;
    case 'kiosk': box(.5, 1.2, .4, metal, .6); fixScreen(box(.9, .7, .08, screenMat(sectorColor, 256, 180, p.label), 1.5)); break;
    case 'terminal': box(.6, 1.0, .5, metal, .5); { const s = fixScreen(box(1.3, .85, .08, screenMat(sectorColor, 320, 200, p.label), 1.4, 0, .06)); s.rotation.x = -.28; } box(1.0, .05, .35, panel, 1.02, 0, .3); break;
    case 'locker': box(.9, 1.6, .5, panel, .8); box(.92, .08, .52, glow, 1.2); fixScreen(box(.62, .34, .04, screenMat(sectorColor, 256, 128, p.label), 1.28, 0, .26)); break;
    case 'safe': box(.8, .9, .7, metal, .45); box(.82, .1, .72, neonOf('safe'), .7); break;
    case 'bench': box(2.0, .12, .6, fabric, .45); box(.15, .45, .5, metal, .22, -.85); box(.15, .45, .5, metal, .22, .85); break;
    case 'bunk': box(2.2, .4, 1.1, metal, .2); box(2.0, .16, .95, fabric, .48); box(.5, .12, .6, neonOf('bunk'), .58, -.7); box(.12, 1.0, 1.1, metal, .5, -1.1); break;
    case 'table': { const t = new THREE.Mesh(new THREE.CylinderGeometry(.8, .8, .07, 20), metal); t.position.y = .76; t.castShadow = true; g.add(t);
      const l = new THREE.Mesh(new THREE.CylinderGeometry(.09, .13, .74, 10), metal); l.position.y = .38; g.add(l);
      for (const s of [-1, 1]) { const st = new THREE.Mesh(new THREE.CylinderGeometry(.28, .28, .08, 14), fabric); st.position.set(s * 1.2, .48, 0); g.add(st); } break; }
    case 'counter': box(2.6, 1.0, .8, metal, .5); box(2.6, .06, .9, panel, 1.03); box(2.4, .06, .06, glow, 1.06, 0, .42); break;
    case 'vending': box(1.05, 1.9, .7, panel, .95); box(.9, 1.4, .04, screenMat(css('screenPink'), 200, 300, 'КОФЕИН'), 1.05, 0, .36); break;
    case 'dispenser': box(.8, 1.5, .6, metal, .75); box(.6, .35, .05, screenMat(css('screenCyan'), 200, 120, 'ВОДА'), 1.2, 0, .31); break;
    case 'pod': { const b = new THREE.Mesh(new THREE.CylinderGeometry(.7, .8, .25, 18), metal); b.position.y = .12; b.castShadow = true; g.add(b);
      const sh = new THREE.Mesh(new THREE.CapsuleGeometry(.55, 1.3, 6, 14), mat('capsuleGhost')); sh.position.y = 1.35; g.add(sh);
      const r = new THREE.Mesh(new THREE.TorusGeometry(.62, .05, 8, 28), neonOf('podRing')); r.rotation.x = Math.PI / 2; r.position.y = .3; g.add(r); g.userData.ring = r.material; break; }
    case 'rack': box(1.15, 2.2, .6, panel, 1.1); for (let j = 0; j < 5; j++) box(.9, .06, .03, neonMat([colorOf('cyan'), colorOf('amber'), colorOf('green')][j % 3], emissiveOf('rackLed')), .4 + j * .36, 0, .32); break;
    case 'crate': box(.95, .95, .95, panel, .48); box(.97, .12, .97, glow, .6); break;
    case 'pipe': { for (let i = 0; i < 3; i++) { const t = new THREE.Mesh(new THREE.CylinderGeometry(.16, .16, 4.2, 10), metal); t.rotation.z = Math.PI / 2; t.position.set(0, 1.2 + i * .5, i * .3 - .3); t.castShadow = true; g.add(t); } break; }
    case 'node': { const b = new THREE.Mesh(new THREE.CylinderGeometry(.5, .62, .5, 16), metal); b.position.y = .25; b.castShadow = true; g.add(b);
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(.42, 1), neonOf('nodeCore')); s.position.y = 1.15; g.add(s); g.userData.spin = s;
      const r = new THREE.Mesh(new THREE.TorusGeometry(.62, .03, 8, 30), neonOf('nodeRing')); r.position.y = 1.15; r.rotation.x = 1.1; g.add(r); g.userData.ring2 = r; break; }
    case 'core': { const b = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.2, .4, 24), metal); b.position.y = .2; b.castShadow = true; g.add(b);
      const s = new THREE.Mesh(new THREE.IcosahedronGeometry(.75, 2), basicMat('coreWire', { wireframe: true, side: THREE.FrontSide })); s.position.y = 1.5; g.add(s); g.userData.spin = s;
      const c = new THREE.Mesh(new THREE.CylinderGeometry(.22, .22, 2.2, 12), neonOf('coreColumn')); c.position.y = 1.3; g.add(c); break; }
    case 'grove': { for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2, r = .35 + Math.random() * .7;
        const m = new THREE.Mesh(new THREE.SphereGeometry(.22 + Math.random() * .2, 10, 8), neonOf('groveLeaf'));
        m.position.set(Math.sin(a) * r, .15 + Math.random() * .5, Math.cos(a) * r); m.scale.y = .6; g.add(m); }
      const GL = LIGHTS.grove;
      const l = new THREE.PointLight(colorOf('green'), GL.intensity, GL.distance, GL.decay); l.position.y = GL.y; g.add(l); break; }
    case 'valve': { const b = new THREE.Mesh(new THREE.CylinderGeometry(.45, .55, 1.1, 14), metal); b.position.y = .55; b.castShadow = true; g.add(b);
      const w = new THREE.Mesh(new THREE.TorusGeometry(.4, .06, 8, 20), neonOf('valveWheel')); w.position.y = 1.25; g.add(w); g.userData.spin = w; break; }
    case 'shuttle': { const h = box(4.4, 1.2, 2.0, panel, 1.1); h.castShadow = true;
      box(1.4, .8, 1.4, metal, 1.7, 1.6); box(.3, .5, 2.6, metal, .6, -1.8);
      for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(.3, .35, .6, 12), neonOf('shuttleEngine')); e.rotation.z = Math.PI / 2; e.position.set(-2.4, 1.1, s * .6); g.add(e); } break; }
    case 'antenna': { const p2 = new THREE.Mesh(new THREE.CylinderGeometry(.08, .12, 3.2, 8), metal); p2.position.y = 1.6; p2.castShadow = true; g.add(p2);
      const d = new THREE.Mesh(new THREE.SphereGeometry(.7, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), panel); d.position.y = 3.1; d.rotation.x = -.7; g.add(d);
      const t = new THREE.Mesh(new THREE.SphereGeometry(.09, 8, 8), neonOf('antennaTip')); t.position.y = 3.5; g.add(t); break; }
    case 'radio': box(.7, .9, .5, metal, .45); box(.55, .35, .04, screenMat(css('screenCyan'), 200, 120, 'ЭФИР'), .75, 0, .26); break;
    case 'lift': { box(2.4, .2, 2.4, metal, .1); for (const s of [-1, 1]) box(.14, 3.0, .14, metal, 1.5, s * 1.1, -1.1);
      box(2.4, .16, .16, neonOf('liftBar'), 2.9, 0, -1.1); break; }
    case 'archive': box(1.8, 2.0, .5, panel, 1.0); for (let j = 0; j < 4; j++) box(1.6, .05, .04, neonOf('archiveSlat'), .5 + j * .45, 0, .26); break;
    case 'airlock': { box(3.0, 3.4, .3, panel, 1.7); box(3.0, .18, .34, neonOf('airlockBar'), 3.3); break; }
    case 'sign': { const m = screenMat(sectorColor, 512, 128, p.label); const s = new THREE.Mesh(new THREE.PlaneGeometry(2.6, .65), m); s.position.y = 2.4; fixScreen(s); g.add(s); break; }
    default: box(.8, .8, .8, panel, .4);
  }
  g.position.set(p.x, 0, p.z); g.rotation.y = side;
  g.userData.tag = p.tag; g.userData.prop = p;
  return g;
}

/* ═══ ПОСТРОЙКА ═══════════════════════════════════════════════════════ */
export function initWorld(scene, renderer) {
  const refs = World.refs;
  const wallMat = mat('wall', { map: wallTex() });

  /* космос в кадр не попадает: станция — закрытые интерьеры */
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(320, 24, 16), basicMat('space', { side: THREE.BackSide, transparent: false, depthWrite: true, blending: THREE.NormalBlending, fog: false, toneMapped: false })));
  const starGeo = new THREE.BufferGeometry();
  { const n = 1500, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const r = 190 + Math.random() * 80, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
      p[i * 3] = r * Math.sin(ph) * Math.cos(th); p[i * 3 + 1] = r * Math.cos(ph); p[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th); }
    starGeo.setAttribute('position', new THREE.BufferAttribute(p, 3)); }
  const starMat = pointsMat('starPoints', { fog: false, toneMapped: false });
  const starsObj = new THREE.Points(starGeo, starMat); starsObj.visible = false; scene.add(starsObj); refs.starGeo = starGeo; refs.starMat = starMat;

  const planet = new THREE.Mesh(new THREE.SphereGeometry(26, 40, 28), mat('planet'));
  planet.material.fog = false;
  planet.position.set(-90, 40, -60); planet.visible = false; scene.add(planet); refs.planet = planet;
  const halo = new THREE.Mesh(new THREE.SphereGeometry(27.6, 28, 20), basicMat('halo', { side: THREE.BackSide }));
  halo.material.fog = false;
  halo.position.copy(planet.position); scene.add(halo);

  const traffic = new THREE.Group(); traffic.visible = false; scene.add(traffic); refs.traffic = traffic; refs.ships = [];
  const shipMat = mat('ship'); shipMat.fog = false;
  for (let i = 0; i < 5; i++) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BoxGeometry(3, .6, 1.1), shipMat));
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1, .5, .8), shipMat); cab.position.set(1.4, .4, 0); g.add(cab);
    const em = new THREE.SpriteMaterial({ map: softDot, color: colorOf(MATS.basic.shipGlow.color), transparent: true, opacity: .9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    for (const s of [-1, 1]) { const e = new THREE.Sprite(em); e.scale.set(1.4, 1.4, 1); e.position.set(-1.7, 0, s * .35); g.add(e); }
    const dir = i % 2 ? 1 : -1;
    g.userData = { speed: (6 + i * 2.5) * dir, dir };
    g.position.set(-140 + Math.random() * 280, 10 + i * 7, -70 - i * 15);
    if (dir < 0) g.rotation.y = Math.PI;
    traffic.add(g); refs.ships.push(g);
  }

  /* полы, стены, проёмы */
  function wallTex() {
  const W = TEX.wall, size = W.size;
  const t = canvasTex(size, size, g => {
    g.fillStyle = W.base; g.fillRect(0, 0, size, size);
    /* крупные панели */
    const P = W.panels;
    for (let y = 0; y < size; y += P.h) {
      for (let x = 0; x < size; x += P.w) {
        g.fillStyle = P.colors[(x / P.w + y / P.h) % 2 | 0];
        g.fillRect(x + P.inset, y + P.inset, P.w - P.inset * 2, P.h - P.inset * 2);
      }
    }
    g.strokeStyle = W.seam.color; g.lineWidth = W.seam.width;
    for (let y = 0; y <= size; y += P.h) { g.beginPath(); g.moveTo(0, y); g.lineTo(size, y); g.stroke(); }
    for (let x = 0; x <= size; x += P.w) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, size); g.stroke(); }
    /* заклёпки */
    g.fillStyle = W.rivets.color;
    for (let y = W.rivets.startY; y < size; y += P.h) for (let x = W.rivets.startY; x < size; x += W.rivets.stepX) g.fillRect(x, y, W.rivets.size, W.rivets.size);
    /* потёртости */
    g.fillStyle = W.scuffs.color;
    for (let i = 0; i < W.scuffs.count; i++) g.fillRect(Math.random() * size, Math.random() * size, W.scuffs.wMin + Math.random() * (W.scuffs.wMax - W.scuffs.wMin), W.scuffs.h);
    /* грязь и потёки: тёмные вертикальные разводы, кляксы, ржавые пятна */
    const D = W.dirt;
    for (let i = 0; i < D.streakCount; i++) {
      const w = D.streakWMin + Math.random() * (D.streakWMax - D.streakWMin);
      const h = D.streakHMin + Math.random() * (D.streakHMax - D.streakHMin);
      const x = Math.random() * size, y = Math.random() * (size - h * .3) - h * D.bottomBias;
      g.fillStyle = D.streakColor; g.fillRect(x, y, w, h);
    }
    for (let i = 0; i < D.splashCount; i++) {
      g.fillStyle = D.splashColor;
      g.beginPath(); g.arc(Math.random() * size, Math.random() * size, D.splashRMin + Math.random() * (D.splashRMax - D.splashRMin), 0, 7); g.fill();
    }
    for (let i = 0; i < D.rustCount; i++) {
      g.fillStyle = D.rustColor;
      g.beginPath(); g.arc(Math.random() * size, Math.random() * size, D.rustRMin + Math.random() * (D.rustRMax - D.rustRMin), 0, 7); g.fill();
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
function ceilingTex() {
  const C = TEX.ceiling, size = C.size;
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.fillStyle = C.base; g.fillRect(0, 0, size, size);
  g.strokeStyle = C.grid.color; g.lineWidth = C.grid.width;
  for (let i = 0; i <= size; i += C.grid.step) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, size); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(size, i); g.stroke();
  }
  g.fillStyle = C.stains.color;
  for (let i = 0; i < C.stains.count; i++) g.fillRect(Math.random() * size, Math.random() * size, C.stains.w, C.stains.h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function enclosure(id, height, mat) {
    const n = NODES[id], r = R[id];
    const sides = [
      { s: 'n', axis: 'x', fixed: r.z0, from: r.x0, to: r.x1 },
      { s: 's', axis: 'x', fixed: r.z1, from: r.x0, to: r.x1 },
      { s: 'w', axis: 'z', fixed: r.x0, from: r.z0, to: r.z1 },
      { s: 'e', axis: 'z', fixed: r.x1, from: r.z0, to: r.z1 }
    ];
    for (const sd of sides) {
      const gaps = sideGaps(id, sd.s);
      let cursor = sd.from;
      const segs = [];
      for (const [g0, g1] of gaps) { if (g0 > cursor) segs.push([cursor, g0]); cursor = Math.max(cursor, g1); }
      if (cursor < sd.to) segs.push([cursor, sd.to]);
      for (const [a, b] of segs) {
        const len = b - a; if (len < .05) continue;
        const mid = (a + b) / 2;
        const geo = sd.axis === 'x' ? new THREE.BoxGeometry(len, height, .25) : new THREE.BoxGeometry(.25, height, len);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(sd.axis === 'x' ? mid : sd.fixed, height / 2, sd.axis === 'x' ? sd.fixed : mid);
        m.castShadow = false; m.receiveShadow = true; scene.add(m);
        /* стена — препятствие не только для ходьбы, но и для линии взгляда (P5-05) */
        World.colliders.push(sd.axis === 'x'
          ? { type: 'wall', x0: a, x1: b, z0: sd.fixed - .125, z1: sd.fixed + .125 }
          : { type: 'wall', x0: sd.fixed - .125, x1: sd.fixed + .125, z0: a, z1: b });
      }
    }
  }

  /* палуба станции: под комнатой, ровно по её контуру. Модулей больше одного нет,
     а пустая рубашка данных о недоступных помещениях в кадре не нужна */
  /* ── детализация комнаты: рёбра на стенах, трубы, хлам ─────────────── */
  const ribMat = mat('rib');
  const pipeMat = mat('pipe');
  const crateMats = [mat('crateA'), mat('crateB'), mat('crateC')];

  /* потолочные светильники комнаты: раскладка и параметры из lighting.json */
  function ceilingGrid(loc) {
    const r = R[loc.id], h = loc.h, cfg = LIGHTS.rooms[loc.id];
    if (!cfg) return;
    /* подвесы светильников — только если потолок выше камеры облёта */
    const intakeVisible = h > LIGHTS.cameraFloor + .5;
    if (!intakeVisible) return;   /* низкий потолок: фактический свет — globalFill */

    const [gx, gz] = cfg.grid, pos = [];
    if (cfg.layout === 'inset') {
      const sx = gx > 1 ? (r.x1 - r.x0 - cfg.trim[0]) / (gx - 1) : 0;
      const sz = gz > 1 ? (r.z1 - r.z0 - cfg.trim[1]) / (gz - 1) : 0;
      for (let ix = 0; ix < gx; ix++) for (let iz = 0; iz < gz; iz++) pos.push([r.x0 + cfg.inset[0] + ix * sx, r.z0 + cfg.inset[1] + iz * sz]);
    } else if (cfg.layout === 'grid') {
      for (let ix = 0; ix < gx; ix++) for (let iz = 0; iz < gz; iz++) pos.push([r.x0 + cfg.offset[0] + ix * cfg.step[0], r.z0 + cfg.offset[1] + iz * cfg.step[1]]);
    } else {
      for (let ix = 0; ix < gx; ix++) for (let iz = 0; iz < gz; iz++) pos.push([r.x0 + (r.x1 - r.x0) * cfg.at[ix], r.z0 + (r.z1 - r.z0) * cfg.at[iz]]);
    }
    const bulb = neonMat(new THREE.Color(cfg.bulbColor), cfg.bulbIntensity);
    for (const [x, z] of pos) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(1.7, .1, .22), mat('dark'));
      housing.position.set(x, h - .12, z); housing.visible = intakeVisible; scene.add(housing);
      const slab = new THREE.Mesh(new THREE.BoxGeometry(1.5, .05, .11), bulb);
      slab.position.set(x, h - .18, z); slab.visible = intakeVisible; scene.add(slab);
      /* потолочный светильник виден, только если потолок выше камеры: иначе источник бьёт в плафон */
      const lamp = new THREE.PointLight(new THREE.Color(cfg.color), cfg.intensity, cfg.distance, cfg.decay);
      lamp.position.set(x, h - cfg.y, z); scene.add(lamp);
    }
  }

  /* ── «Прибытие»: собранный вручную зал регистрации ─────────────────── */
  function buildArrival(loc) {
    const r = R[loc.id], h = loc.h;
    const bx = (w, hh, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
    };
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const steel = mat('steel');
    const dark = mat('dark');
    const wood = mat('wood');
    const glass = mat('glass');
    const screen = neonOf(cfg.materials.screen);
    const marking = mat('marking');

    /* стойка регистрации: Г-образная, у западной стены */
    bx(4.6, .95, 1.0, cx - 3.4, .48, cz - 3.2, dark);
    bx(4.8, .08, 1.15, cx - 3.4, .98, cz - 3.2, steel);
    bx(1.0, .95, 3.4, cx - 5.3, .48, cz - 1.6, dark);
    bx(1.15, .08, 3.5, cx - 5.3, .98, cz - 1.6, steel);
    /* мониторы на стойке */
    [cx - 4.3, cx - 3.0, cx - 1.9].forEach((x, i) => {
      bx(.75, .5, .06, x, 1.32, cz - 3.35, dark);
      bx(.62, .38, .02, x, 1.32, cz - 3.31, screen);
      bx(.1, .34, .1, x, 1.12, cz - 3.25, steel);
    });
    /* стойка за стойкой: шкаф с папками */
    for (let i = 0; i < 4; i++) bx(.9, .3, .5, cx - 5.3, 1.2 + i * .42, cz + .1, wood);
    bx(1.0, 1.9, .55, cx - 5.3, .95, cz + .1, dark);

    /* ограждения очереди */
    const post = (x, z) => { bx(.06, 1.0, .06, x, .5, z, steel); };
    for (let z = cz - 1.6; z <= cz + 2.2; z += 1.9) { post(cx - .4, z); post(cx + 1.4, z); }
    for (let z = cz - 1.6; z <= cz + 2.2; z += 1.9) {
      bx(.05, .05, 1.9, cx - .4, .92, z + .95, steel);
      bx(.05, .05, 1.9, cx + 1.4, .92, z + .95, steel);
    }
    /* лента-направляющая на полу */
    bx(.12, .01, 4.2, cx - .4, .015, cz + .3, marking);
    bx(.12, .01, 4.2, cx + 1.4, .015, cz + .3, marking);

    /* стена выдачи MaskLink: шкафчики с подсветкой */
    for (let i = 0; i < 6; i++) {
      const z = cz - 1.8 + i * .62;
      bx(.5, .7, .55, r.x1 - .45, 1.15, z, steel);
      bx(.36, .12, .02, r.x1 - .72, 1.18, z, screen);
    }
    bx(.6, .12, 4.2, r.x1 - .35, 1.62, cz + .05, dark);

    /* карантинные benches у южной стены */
    for (let i = 0; i < 3; i++) {
      const x = cx - 3.2 + i * 2.4;
      bx(2.0, .12, .62, x, .46, r.z1 - 1.2, wood);
      bx(.12, .46, .55, x - .85, .23, r.z1 - 1.2, steel);
      bx(.12, .46, .55, x + .85, .23, r.z1 - 1.2, steel);
    }
    /* карантинная перегородка из стекла */
    bx(.06, 2.4, 3.4, cx + 3.6, 1.2, r.z1 - 2.6, glass);

    /* вывеска SolTrans на северной стене */
    {
      const t = screenMat(css('screenSlate'), 512, 128, 'SOLTRANS');
      const s = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.05), t);
      s.position.set(cx + 1.2, h - 1.25, r.z0 + .22);
      scene.add(s);
    }
    /* вентрешётка */
    {
      for (let i = 0; i < 5; i++) bx(1.6, .06, .06, r.x0 + 2.2, 2.4 + i * .12, r.z1 - .2, steel);
    }
    /* мусор и ведро у входа */
    bx(.5, .7, .5, r.x1 - 1.4, .35, r.z1 - .9, mat('bin'));
    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(.22, .18, .45, 10), steel);
    bucket.position.set(r.x0 + 1.0, .22, r.z1 - 1.0); scene.add(bucket);
  }
  /* ── «Кокон»: жилой сектор, собранный вручную ─────────────────────── */
  function buildZhil(loc) {
    const r = R[loc.id], h = loc.h;
    const bx = (w, hh, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
    };
    const steel = mat('steel');
    const dark = mat('dark');
    const fabric = mat('fabric');
    const wood = mat('wood');
    const screen = neonOf('zhilScreen');
    const marking = mat('marking');

    /* двухъярусные койки вдоль западной стены: рама, матрасы, шторки */
    for (let i = 0; i < 2; i++) {
      const z = r.z0 + 2.6 + i * 5.4;
      /* рама */
      bx(.1, 2.0, 2.3, r.x0 + 1.0, 1.0, z, steel);
      bx(.1, 2.0, 2.3, r.x0 + 2.4, 1.0, z, steel);
      bx(1.6, .08, 2.2, r.x0 + 1.7, 1.55, z, steel);
      bx(1.6, .08, 2.2, r.x0 + 1.7, .45, z, steel);
      bx(1.45, .18, 2.0, r.x0 + 1.7, 1.68, z, fabric);
      bx(1.45, .18, 2.0, r.x0 + 1.7, .58, z, fabric);
      bx(.55, .12, .8, r.x0 + 1.7, 1.82, z - .6, mat('mattress'));
      /* шторка */
      bx(.03, 1.1, 2.2, r.x0 + 2.5, 1.15, z, mat('curtain'));
      /* тумба под койкой */
      bx(.6, .5, .5, r.x0 + 2.9, .25, z + 1.3, wood);
    }
    /* шкафчики у восточной стены */
    for (let i = 0; i < 5; i++) {
      bx(.55, 1.8, .6, r.x0 + 5.2, .9, r.z0 + 2.2 + i * .66, steel);
      bx(.02, .5, .5, r.x0 + 5.49, 1.25, r.z0 + 2.2 + i * .66, dark);
    }
    /* кухонный блок: стойка, полки, кастрюли */
    const kx = r.x0 + 8.4;
    bx(3.6, .92, .8, kx, .46, r.z0 + 1.0, dark);
    bx(3.7, .07, .95, kx, .96, r.z0 + 1.0, steel);
    for (let i = 0; i < 3; i++) bx(1.0, .06, .35, kx - 1.2 + i * 1.2, 1.55 + i * .04, r.z0 + .75, steel);
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(.16, .14, .22, 12), steel);
    pot.position.set(kx - .9, 1.11, r.z0 + 1.0); scene.add(pot);
    const pot2 = pot.clone(); pot2.position.x = kx + .5; scene.add(pot2);
    /* общий стол и табуреты */
    const tx = r.x0 + 8.0, tz = r.z0 + 5.0;
    bx(2.4, .08, 1.4, tx, .76, tz, wood);
    bx(.12, .76, .12, tx - 1.0, .38, tz - .55, steel);
    bx(.12, .76, .12, tx + 1.0, .38, tz - .55, steel);
    bx(.12, .76, .12, tx - 1.0, .38, tz + .55, steel);
    bx(.12, .76, .12, tx + 1.0, .38, tz + .55, steel);
    [[-1.6, 0], [1.6, 0]].forEach(([dx, dz]) => {
      const st = new THREE.Mesh(new THREE.CylinderGeometry(.2, .2, .45, 10), dark);
      st.position.set(tx + dx, .22, tz + dz); scene.add(st);
    });
    /* граффити на стене: «Я БЫЛ НА ЗЕМЛЕ» */
    {
      const t = screenMat(css('screenAmber'), 512, 96, 'Я БЫЛ НА ЗЕМЛЕ');
      const s = new THREE.Mesh(new THREE.PlaneGeometry(3.6, .7), t);
      s.position.set(r.x0 + 6.4, 2.15, r.z1 - .22);
      scene.add(s);
    }
    /* вода: корпус автомата, жетоноприёмник, очередь-лента */
    bx(.8, 1.9, .7, r.x1 - 1.4, .95, r.z0 + 3.0, steel);
    bx(.5, .35, .02, r.x1 - 1.4, 1.45, r.z0 + 2.63, screen);
    bx(.06, .01, 3.0, r.x1 - 2.3, .015, r.z0 + 4.4, marking);
    /* вентиляция и труба под потолком */
    for (let i = 0; i < 6; i++) bx(.9, .05, .05, r.x1 - 2.2, h - .45, r.z0 + 1.2 + i * .35, steel);
  }
  /* ── «Кокон»: столовая, медблок, админ-блок ──────────────────────── */
  function buildCocoon(kind, loc) {
    const r = R[loc.id], h = loc.h;
    const bx = (w, hh, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
    };
    const steel = mat('steel');
    const dark = mat('dark');
    const wood = mat('wood');
    const fabric = mat('fabric');
    const white = mat('white');
    const screen = neonOf(cfg.materials.screen);
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;

    if (kind === 'canteen') {
      /* линия раздачи */
      bx(4.4, .95, 1.0, cx - 1.6, .48, r.z0 + 1.6, steel);
      bx(4.5, .07, 1.1, cx - 1.6, .99, r.z0 + 1.6, white);
      for (let i = 0; i < 4; i++) bx(.45, .06, .55, cx - 3.2 + i * .8, 1.04, r.z0 + 1.5, steel);
      /* меню-борд */
      {
        const t = screenMat(css('screenAmber'), 512, 128, 'РАЗДАЧА · 15:00—19:00');
        const s = new THREE.Mesh(new THREE.PlaneGeometry(3.4, .85), t);
        s.position.set(cx - 1.6, h - 1.35, r.z0 + .24); scene.add(s);
      }
      /* столы с табуретами */
      [[cx - 3.0, cz + 1.6], [cx + .6, cz + 1.6], [cx + 3.4, cz + 1.6]].forEach(([tx, tz]) => {
        bx(2.0, .08, 1.0, tx, .75, tz, wood);
        bx(.1, .75, .1, tx - .8, .37, tz - .4, steel);
        bx(.1, .75, .1, tx + .8, .37, tz + .4, steel);
        [[-1.3, 0], [1.3, 0]].forEach(([dx]) => {
          const st = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, .42, 10), dark);
          st.position.set(tx + dx, .21, tz); scene.add(st);
        });
        bx(.28, .12, .28, tx, .85, tz - .2, white);
      });
      /* кофейный автомат и стеллаж подносов */
      bx(.9, 1.8, .7, r.x1 - 1.6, .9, r.z0 + 1.4, dark);
      bx(.55, .4, .02, r.x1 - 1.6, 1.45, r.z0 + 1.02, screen);
      for (let i = 0; i < 3; i++) bx(1.4, .06, .5, r.x0 + 2.0, .6 + i * .45, r.z1 - .7, steel);
      /* лента очереди */
      bx(.06, .01, 3.4, cx - 3.4, .015, cz, mat('marking'));
    }

    if (kind === 'med') {
      /* койки с мониторами */
      for (let i = 0; i < 2; i++) {
        const z = r.z0 + 2.4 + i * 3.4;
        bx(1.0, .55, 2.1, r.x0 + 2.0, .28, z, steel);
        bx(.92, .16, 1.9, r.x0 + 2.0, .62, z, white);
        bx(.55, .12, .5, r.x0 + 2.0, .74, z - .65, white);
        bx(.6, .5, .06, r.x0 + 2.0, 1.15, z + 1.15, dark);
        bx(.5, .38, .02, r.x0 + 2.0, 1.15, z + 1.19, screen);
        /* стойка капельницы */
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 1.8, 6), steel);
        pole.position.set(r.x0 + 3.0, .9, z - .8); scene.add(pole);
      }
      /* шкафы с медикаментами */
      for (let i = 0; i < 4; i++) bx(.5, 1.9, .7, r.x1 - .5, .95, r.z0 + 1.6 + i * .78, white);
      /* сканер-арка */
      bx(2.4, .25, .6, cx + 1.6, h - .9, cz, dark);
      bx(.25, 1.5, .6, cx + .5, 1.2, cz, steel);
      bx(.25, 1.5, .6, cx + 2.7, 1.2, cz, steel);
      bx(2.4, .1, .3, cx + 1.6, .08, cz, steel);
      /* раковина */
      bx(1.2, .9, .6, cx - 2.4, .45, r.z1 - .8, white);
      bx(.5, .12, .04, cx - 2.4, 1.0, r.z1 - 1.08, steel);
      /* ширма */
      bx(.04, 1.9, 2.4, cx - .6, .95, cz, fabric);
    }

    if (kind === 'admin') {
      /* два рабочих места */
      [[cx - 2.4, cz - 1.4], [cx + 1.6, cz - 1.4]].forEach(([dx, dz]) => {
        bx(2.2, .08, 1.1, dx, .76, dz, wood);
        bx(.1, .76, .1, dx - .9, .38, dz - .45, steel);
        bx(.1, .76, .1, dx + .9, .38, dz + .45, steel);
        bx(.7, .5, .06, dx, 1.1, dz - .35, dark);
        bx(.6, .38, .02, dx, 1.1, dz - .31, screen);
        const chair = new THREE.Mesh(new THREE.CylinderGeometry(.22, .2, .45, 10), dark);
        chair.position.set(dx, .22, dz + .8); scene.add(chair);
      });
      /* стеллаж архива */
      for (let i = 0; i < 4; i++) bx(2.6, .06, .45, r.x0 + 2.2, .5 + i * .5, r.z0 + .8, steel);
      bx(.08, 2.0, .5, r.x0 + .95, 1.0, r.z0 + .8, steel);
      bx(.08, 2.0, .5, r.x0 + 3.45, 1.0, r.z0 + .8, steel);
      /* сейф и картотека */
      bx(1.0, 1.3, .8, r.x1 - 1.4, .65, r.z0 + 1.4, dark);
      bx(.3, .18, .03, r.x1 - 1.4, .95, r.z0 + .98, steel);
      for (let i = 0; i < 3; i++) bx(.8, .55, .5, r.x1 - 1.4, .3 + i * .58, r.z1 - 1.2, steel);
      /* ресепшн-терминал */
      bx(.7, 1.6, .5, cx, .8, r.z1 - .9, dark);
      bx(.5, .35, .02, cx, 1.25, r.z1 - 1.14, screen);
    }
  }
  /* ── «Железо», «Сердце», «Корень», «Тень» ─────────────────────────── */
  function buildModule(kind, loc) {
    const r = R[loc.id], h = loc.h;
    const bx = (w, hh, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, hh, d), mat);
      m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; scene.add(m); return m;
    };
    const steel = mat('steel');
    const dark = mat('dark');
    const rust = mat('rust');
    const ore = mat('ore');
    const mossMat = mat('moss');
    const screen = neonOf('moduleScreen');
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;

    if (kind === 'mine') {
      /* буровая установка */
      bx(2.6, .5, 2.6, cx, .25, cz, rust);
      bx(.4, 2.4, .4, cx - 1.0, 1.6, cz, steel);
      bx(.4, 2.4, .4, cx + 1.0, 1.6, cz, steel);
      bx(2.6, .35, .4, cx, 2.7, cz, steel);
      const drill = new THREE.Mesh(new THREE.CylinderGeometry(.22, .06, 1.6, 10), steel);
      drill.position.set(cx, 1.0, cz); scene.add(drill);
      /* отвалы породы */
      for (let i = 0; i < 4; i++) {
        const pile = new THREE.Mesh(new THREE.ConeGeometry(.9 + i * .1, .7, 8), ore);
        pile.position.set(r.x0 + 2.2 + i * 1.6, .35, r.z1 - 2.4); scene.add(pile);
      }
      /* крепь и рельсы */
      for (let x = r.x0 + 1.5; x < r.x1 - 1; x += 2.4) {
        bx(.18, h - .2, .18, x, (h - .2) / 2, r.z0 + 1.2, rust);
      }
      bx(2.0, .12, 5.0, cx - 2.2, .06, cz + 2.6, steel);
      /* ящики с инструментом и каска на крючке */
      bx(1.1, .6, .7, r.x1 - 1.6, .3, r.z0 + 1.6, rust);
      const helmet = new THREE.Mesh(new THREE.SphereGeometry(.22, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), mat('helmet'));
      helmet.position.set(r.x1 - 2.6, 1.7, r.z0 + .4); scene.add(helmet);
      bx(2.0, .01, .5, cx + 2.4, .015, r.z1 - 1.4, mat('marking'));
    }

    if (kind === 'dock') {
      /* штабель контейнеров */
      for (let i = 0; i < 3; i++) {
        for (let lvl = 0; lvl < 2; lvl++) bx(2.2, 1.1, 1.2, r.x0 + 2.4 + i * 2.5, .55 + lvl * 1.15, r.z0 + 2.2, i % 2 ? rust : steel);
      }
      /* погрузчик-платформа и лента */
      bx(3.2, .35, 1.4, cx + 1.8, .18, cz + 2.4, steel);
      for (let i = 0; i < 6; i++) bx(.4, .06, 1.2, cx + .6 + i * .5, .38, cz + 2.4, dark);
      /* кабельные барабаны */
      [r.x0 + 2.0, r.x0 + 3.4].forEach((x, i) => {
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(.6, .6, .5, 12), i ? rust : dark);
        drum.position.set(x, .6, r.z1 - 2.2); drum.rotation.z = Math.PI / 2; scene.add(drum);
      });
      /* стропы и разметка */
      bx(2.2, .01, .4, cx, .015, r.z1 - 1.0, mat('marking'));
      bx(.01 + .2, .06, 3.0, r.x1 - 2.6, .05, cz, steel);
    }

    if (kind === 'tech') {
      /* электрошкафы и трансформатор */
      for (let i = 0; i < 4; i++) {
        bx(.9, 2.1, .6, r.x0 + 1.6 + i * 1.1, 1.05, r.z0 + .9, dark);
        bx(.6, .12, .03, r.x0 + 1.6 + i * 1.1, 1.7, r.z0 + .62, screen);
      }
      bx(2.0, 1.6, 1.4, r.x1 - 2.0, .8, r.z0 + 1.8, rust);
      /* коллектор с вентилями */
      const manifold = new THREE.Mesh(new THREE.CylinderGeometry(.18, .18, 4.0, 12), steel);
      manifold.position.set(cx, 1.5, r.z1 - 1.0); manifold.rotation.z = Math.PI / 2; scene.add(manifold);
      for (let i = 0; i < 4; i++) {
        const valve = new THREE.Mesh(new THREE.TorusGeometry(.16, .045, 8, 16), rust);
        valve.position.set(cx - 1.5 + i, 1.5, r.z1 - 1.25); scene.add(valve);
      }
      /* кабельные лотки над головой */
      for (let i = 0; i < 3; i++) bx(6.0, .06, .3, cx, h - .6 - i * .25, r.z0 + 2.2 + i * .5, steel);
      /* перфорированный настил */
      for (let i = 0; i < 3; i++) bx(2.6, .02, 1.6, cx - 2.6 + i * 2.6, .02, cz + 1.2, dark);
    }

    if (kind === 'server') {
      /* ряды стоек */
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < 4; i++) {
          bx(.8, 2.2, 1.1, r.x0 + 2.2 + i * 1.2, 1.1, r.z0 + 2.0 + row * 3.4, dark);
          for (let k = 0; k < 5; k++) bx(.5, .05, .02, r.x0 + 2.2 + i * 1.2, 1.6 - k * .22, r.z0 + 1.44 + row * 3.4, neonMat([colorOf('green'), colorOf('cyan')][k % 2], emissiveOf('serverLed')));
        }
      }
      /* охлаждающие трубы */
      for (let i = 0; i < 2; i++) {
        const pipe = new THREE.Mesh(new THREE.CylinderGeometry(.12, .12, r.x1 - r.x0 - 2, 10), steel);
        pipe.position.set(cx, h - .7 - i * .35, r.z1 - 1.2); pipe.rotation.z = Math.PI / 2; scene.add(pipe);
      }
      /* пульт и аварийный щит */
      bx(1.8, .9, .7, cx, .45, r.z1 - 1.0, steel);
      bx(1.2, .5, .03, cx, 1.0, r.z1 - 1.3, screen);
      bx(.6, .9, .1, r.x1 - .6, 1.5, cz, rust);
    }

    if (kind === 'b12') {
      /* роща: стволы, корни, лужа, споры */
      for (let i = 0; i < 5; i++) {
        const x = r.x0 + 2.6 + (i % 3) * 2.4, z = r.z0 + 2.4 + Math.floor(i / 3) * 3.2;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(.22, .3, 2.4, 10), mat('trunk'));
        trunk.position.set(x, 1.2, z); scene.add(trunk);
        const crown = new THREE.Mesh(new THREE.SphereGeometry(.9, 12, 10), mossMat);
        crown.position.set(x, 2.6, z); scene.add(crown);
        for (let k = 0; k < 3; k++) {
          const root = new THREE.Mesh(new THREE.CylinderGeometry(.06, .1, 1.4, 6), mossMat);
          root.position.set(x + Math.cos(k * 2) * .6, .2, z + Math.sin(k * 2) * .6);
          root.rotation.z = Math.cos(k) * .5; scene.add(root);
        }
      }
      /* лужа и порог */
      const pool = new THREE.Mesh(new THREE.CircleGeometry(1.6, 20), mat('pool'));
      pool.rotation.x = -Math.PI / 2; pool.position.set(cx + 2.0, .02, cz + 1.6); scene.add(pool);
      /* споры в воздухе */
      for (let i = 0; i < 14; i++) {
        const sp = new THREE.Mesh(new THREE.SphereGeometry(.05, 6, 6), neonOf('spore'));
        sp.position.set(r.x0 + 2 + Math.random() * (r.x1 - r.x0 - 4), 1 + Math.random() * 2, r.z0 + 2 + Math.random() * (r.z1 - r.z0 - 4));
        scene.add(sp);
      }
      /* каменная арка входа */
      bx(.6, 2.6, .6, cx - 1.4, 1.3, r.z1 - .5, mat('stone'));
      bx(.6, 2.6, .6, cx + 1.4, 1.3, r.z1 - .5, mat('stone'));
      bx(3.4, .5, .6, cx, 2.75, r.z1 - .5, mat('stone'));
    }
  }
  function dressRoom(loc, r, col) {
    const h = loc.h;
    /* всё, что выше камеры облёта (балки, оголовок, кабель), в комнате с низким
       потолком убирается из кадра: изометрия смотрит сверху, эти детали заслоняют пол */
    const overhead = h - LIGHTS.cameraFloor > .5;
    /* балки потолка: сверху читаются как перекрытие, а не как открытая коробка */
    for (let x = r.x0 + 2; overhead && x < r.x1 - 1; x += 3.4) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(.18, .22, (r.z1 - r.z0) - .9), ribMat);
      beam.position.set(x, h - .12, (r.z0 + r.z1) / 2);
      scene.add(beam);
    }
    /* воздуховод в углу: при низком потолке он выше камеры и заслоняет зал */
    if (overhead) {
      const duct = new THREE.Mesh(new THREE.BoxGeometry(.55, h - .6, .55), ribMat);
      duct.position.set(r.x1 - .7, (h - .6) / 2, r.z0 + .7);
      scene.add(duct);
      const ductTop = new THREE.Mesh(new THREE.BoxGeometry(.7, .2, .7), ribMat);
      ductTop.position.set(r.x1 - .7, h - .5, r.z0 + .7);
      scene.add(ductTop);
    }
    /* шкафчики вдоль стены */
    for (let i = 0; i < 3; i++) {
      const lock = new THREE.Mesh(new THREE.BoxGeometry(.55, 1.7, .45), crateMats[i % 3]);
      lock.position.set(r.x0 + 1.4 + i * .62, .85, r.z1 - .35);
      lock.castShadow = true;
      scene.add(lock);
    }
    /* стол с ящиками */
    const desk = new THREE.Mesh(new THREE.BoxGeometry(1.7, .08, .7), crateMats[1]);
    desk.position.set(r.x1 - 2.4, .78, r.z1 - .8); scene.add(desk);
    const legA = new THREE.Mesh(new THREE.BoxGeometry(.08, .78, .08), ribMat);
    legA.position.set(r.x1 - 3.1, .39, r.z1 - .8); scene.add(legA);
    const legB = legA.clone(); legB.position.x = r.x1 - 1.7; scene.add(legB);
    /* рёбра жёсткости по стенам */
    for (let x = r.x0 + 1.6; x <= r.x1 - 1.2; x += 2.6) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(.12, h - .1, .07), ribMat);
      rib.position.set(x, (h - .1) / 2, r.z0 + .18); scene.add(rib);
      const rib2 = rib.clone(); rib2.position.z = r.z1 - .18; scene.add(rib2);
    }
    for (let z = r.z0 + 1.6; z <= r.z1 - 1.2; z += 2.6) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(.07, h - .1, .12), ribMat);
      rib.position.set(r.x0 + .18, (h - .1) / 2, z); scene.add(rib);
      const rib2 = rib.clone(); rib2.position.x = r.x1 - .18; scene.add(rib2);
    }
    /* хлам: ящики и бочки по углам */
    const slots = [
      [r.x0 + 1.5, r.z0 + 1.5], [r.x1 - 1.6, r.z0 + 1.6],
      [r.x0 + 1.6, r.z1 - 1.6], [r.x1 - 1.7, r.z1 - 1.7]
    ];
    slots.forEach(([x, z], i) => {
      if ((i + loc.id.length) % 3 === 0) return;
      const s = .5 + ((i % 2) ? .25 : 0);
      const box = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), crateMats[i % crateMats.length]);
      box.position.set(x, s / 2, z); box.castShadow = true; box.receiveShadow = true; scene.add(box);
      if (i % 2) {
        const can = new THREE.Mesh(new THREE.CylinderGeometry(.24, .24, .8, 12), crateMats[(i + 1) % 3]);
        can.position.set(x + (x < r.x0 + 2 ? .9 : -.9), .4, z); can.castShadow = true; scene.add(can);
      }
    });
    /* оголовок стен: стены читаются как законченные конструкции */
    if (overhead) {
      const f1 = new THREE.Mesh(new THREE.BoxGeometry(r.x1 - r.x0, .16, .32), ribMat);
      f1.position.set((r.x0 + r.x1) / 2, h + .02, r.z0 + .16); scene.add(f1);
      const f2 = f1.clone(); f2.position.z = r.z1 - .16; scene.add(f2);
      const f3 = new THREE.Mesh(new THREE.BoxGeometry(.32, .16, r.z1 - r.z0), ribMat);
      f3.position.set(r.x0 + .16, h + .02, (r.z0 + r.z1) / 2); scene.add(f3);
      const f4 = f3.clone(); f4.position.x = r.x1 - .16; scene.add(f4);
    }
    /* вертикальные трубы по боковым стенам */
    for (let i = 0; i < 2; i++) {
      const vp = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, h - .4, 8), pipeMat);
      vp.position.set(i ? r.x1 - .25 : r.x0 + .25, (h - .4) / 2, r.z0 + 2.2 + i * 3.1);
      scene.add(vp);
    }
    /* жёлто-чёрная разметка у порога */
    {
      const stripe = canvasTex(TEX.stripe.w, TEX.stripe.h, g => {
        const S = TEX.stripe;
        g.fillStyle = S.base; g.fillRect(0, 0, S.w, S.h);
        g.fillStyle = S.slash;
        for (let x = -S.step; x < S.w; x += S.step) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + S.w, 0); g.lineTo(x + S.w + S.span, S.h); g.lineTo(x + S.w - S.span, S.h); g.closePath(); g.fill(); }
      });
      const mark = new THREE.Mesh(new THREE.PlaneGeometry(2.6, .5), mat('marking', { map: stripe }));
      mark.rotation.x = -Math.PI / 2;
      mark.position.set((r.x0 + r.x1) / 2, .012, r.z1 - 1.1);
      scene.add(mark);
    }
    /* щиток на стене */
    {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(.7, .9, .12), crateMats[2]);
      panel.position.set(r.x1 - 1.6, 1.5, r.z0 + .2);
      scene.add(panel);
      const led = new THREE.Mesh(new THREE.PlaneGeometry(.28, .1), neonOf('consoleLed'));
      led.position.set(r.x1 - 1.6, 1.78, r.z0 + .27);
      scene.add(led);
    }
    /* стеллажи вдоль стен: плотность без перекрытия проходов */
    for (let i = 0; i < 2; i++) {
      const sx = r.x0 + 2.2 + i * ((r.x1 - r.x0) * .28);
      for (let lvl = 0; lvl < 3; lvl++) {
        const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.7, .07, .5), crateMats[(i + lvl) % 3]);
        shelf.position.set(sx, .45 + lvl * .55, r.z0 + .5);
        scene.add(shelf);
        const boxn = new THREE.Mesh(new THREE.BoxGeometry(.65, .32, .38), crateMats[(i + lvl + 1) % 3]);
        boxn.position.set(sx - .45 + (lvl % 2) * .9, .64 + lvl * .55, r.z0 + .5);
        scene.add(boxn);
      }
      const post1 = new THREE.Mesh(new THREE.BoxGeometry(.08, 1.7, .08), ribMat);
      post1.position.set(sx - .85, .85, r.z0 + .28); scene.add(post1);
      const post2 = post1.clone(); post2.position.x = sx + .85; scene.add(post2);
    }
    /* провисающий кабель под потолком */
    if (overhead) {
      const cab = new THREE.Mesh(new THREE.BoxGeometry((r.x1 - r.x0) * .7, .04, .04), ribMat);
      cab.position.set((r.x0 + r.x1) / 2, h - 1.5, r.z0 + 1.1);
      cab.rotation.z = .03;
      scene.add(cab);
    }
    /* настенные светильники: в зале без потолка свет держится на стенах */
    for (const side of [r.x0 + .3, r.x1 - .3]) {
      for (let i = 0; i < 3; i++) {
        const z = r.z0 + (r.z1 - r.z0) * (.2 + i * .3);
        const cage = new THREE.Mesh(new THREE.BoxGeometry(.16, .5, .5), mat('dark'));
        cage.position.set(side, 3.2, z); scene.add(cage);
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(.36, .36), neonOf('zhilLamp'));
        glow.position.set(side + (side < 0 ? .09 : -.09), 3.2, z);
        glow.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
        scene.add(glow);
      }
    }
    /* табличка модуля на стене */
    {
      const sTex = screenMat(col, 512, 128, String(loc.name || '').toUpperCase());
      const sMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, .8), sTex);
      sMesh.position.set(r.x0 + 3.2, h - 1.05, r.z1 - .24);
      sMesh.rotation.y = Math.PI;
      scene.add(sMesh);
    }
    /* решётка слива в полу */
    {
      const drain = new THREE.Mesh(new THREE.PlaneGeometry(.8, .8), mat('drain', { map: floorTex('heart', 'grate') }));
      drain.rotation.x = -Math.PI / 2;
      drain.position.set(r.x1 - 2.2, .015, r.z0 + 2.4);
      scene.add(drain);
    }
    /* настенные консоли и служебные панели */
    for (let i = 0; i < 2; i++) {
      const w = .9 + i * .25, hh = .55;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, hh, .18), ribMat);
      body.position.set(r.x0 + 1.2 + i * 1.6, 1.35, r.z1 - .22);
      scene.add(body);
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(w * .74, hh * .55), neonOf(i ? 'wallConsoleCool' : 'wallConsoleWarm'));
      scr.position.set(body.position.x, body.position.y + .02, r.z1 - .32);
      scr.rotation.y = Math.PI;
      scene.add(scr);
    }
  }
  /* ── комната: сборка по шаблону из данных (декор — loc[data.decor]) ── */
  const DRESS = { main: dressRoom };
  for (const loc of Object.values(LOCATIONS)) {
    const col = (SECTORS[loc.sector] || { color: css('amber') }).color;
    const tex = floorTex(loc.sector, loc.floor).clone();
    tex.needsUpdate = true; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(loc.rect.w / TEX.floor.repeatPerMeter, loc.rect.d / TEX.floor.repeatPerMeter);
    const f = new THREE.Mesh(new THREE.PlaneGeometry(loc.rect.w, loc.rect.d), mat('floor', { map: tex }));
    f.rotation.x = -Math.PI / 2; f.position.set(loc.rect.x, 0, loc.rect.z);
    f.receiveShadow = true; f.userData.walkable = true; f.userData.loc = loc.id;
    scene.add(f); World.floors.push(f);
    enclosure(loc.id, loc.h, wallMat);
    (DRESS[loc.decor] || dressRoom)(loc, R[loc.id]);
    /* потолок: лицевая сторона смотрит вниз, поэтому сверху не закрывает обзор.
       cameraFloor в lighting.json — высота камеры облёта: всё, что под ней, убирается из кадра */
    {
      const r = R[loc.id];
      const ct = ceilingTex().clone();
      ct.needsUpdate = true; ct.wrapS = ct.wrapT = THREE.RepeatWrapping;
      ct.repeat.set(Math.max(1, (r.x1 - r.x0) / 8), Math.max(1, (r.z1 - r.z0) / 8));
      const ceil = new THREE.Mesh(
        new THREE.PlaneGeometry(r.x1 - r.x0, r.z1 - r.z0),
        mat('ceiling', { map: ct })
      );
      ceil.rotation.x = Math.PI / 2;
      ceil.position.set((r.x0 + r.x1) / 2, loc.h, (r.z0 + r.z1) / 2);
      ceil.visible = loc.h > LIGHTS.cameraFloor;
      scene.add(ceil);
    }
    /* лампа под потолком комнаты: интерьер должен читаться, а не тонуть в темноте */
    {
      const r = R[loc.id], CL = LIGHTS.ceilingLamp;
      const visible = loc.h - CL.visibleDrop > LIGHTS.cameraFloor;
      if (visible) {
        const lamp = new THREE.PointLight(new THREE.Color(CL.color), CL.intensity, Math.max(r.x1 - r.x0, r.z1 - r.z0) * CL.distanceScale, CL.decay);
        lamp.position.set((r.x0 + r.x1) / 2, loc.h - CL.y, (r.z0 + r.z1) / 2);
        scene.add(lamp);
      }
      const bulb = new THREE.Mesh(new THREE.BoxGeometry((r.x1 - r.x0) * .55, .07, .16), neonMat(new THREE.Color(CL.bulbColor), CL.bulbIntensity));
      bulb.position.set((r.x0 + r.x1) / 2, loc.h - .07, (r.z0 + r.z1) / 2);
      bulb.visible = visible;
      scene.add(bulb);
      const frame = new THREE.Mesh(new THREE.BoxGeometry((r.x1 - r.x0) * .58, .1, .26), metal);
      frame.position.set((r.x0 + r.x1) / 2, loc.h - .02, (r.z0 + r.z1) / 2);
      frame.visible = visible;
      scene.add(frame);
      /* низкий потолок: плафон ложится на пол плашмя — свет и пятно остаются в кадре */
      const flat = LIGHTS.ceilingLampFlat;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(flat.size[0], flat.size[1], flat.size[1]),
        neonMat(new THREE.Color(CL.bulbColor), CL.bulbIntensity));
      plate.position.set((r.x0 + r.x1) / 2, flat.y, (r.z0 + r.z1) / 2);
      plate.visible = !visible;
      scene.add(plate);
    }
    World.mapDots.push({ x: loc.rect.x, z: loc.rect.z, loc: loc.id });
    /* указатель зоны */
    const lm = screenMat(col, 512, 128, loc.name.toUpperCase());
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, .8), lm);
    sign.position.set(loc.rect.x, loc.h - .9, loc.rect.z - loc.rect.d / 2 + .2);
    scene.add(sign);
  }

  /* пропсы */
  for (const loc of Object.values(LOCATIONS)) {
    const col = (SECTORS[loc.sector] || { color: css('amber') }).color;
    for (const p of loc.props || []) {
      const g = buildProp(p, col);
      scene.add(g);
      World.interactiveRoots.push(g); World.interactives[p.tag] = g;
      const rad = ['shuttle', 'counter', 'desk', 'bunk', 'archive'].includes(p.type) ? 1.2 : p.type === 'core' ? 1.3 : .7;
      World.colliders.push({ x: p.x, z: p.z, r: rad });
      World.mapDots.push({ x: p.x, z: p.z });
    }
  }

  /* NPC */
  for (const id of Object.keys(CHARACTERS)) {
    const def = CHARACTERS[id];
    if (def.player || !def.spawn) continue;
    const ctl = createCharacter(def);
    scene.add(ctl.root); World.npcs[id] = ctl;
    if (def.tag) { ctl.root.userData.tag = def.tag; World.interactives[def.tag] = ctl.root; World.interactiveRoots.push(ctl.root);
      World.colliders.push({ x: def.spawn.x, z: def.spawn.z, r: def.radius || .7 }); }
    refs[id + 'Group'] = ctl.root;
  }

  /* свет: значения из assets/data/lighting.json */
  scene.add(new THREE.AmbientLight(new THREE.Color(LIGHTS.ambient.color), LIGHTS.ambient.intensity));
  const hemi = new THREE.HemisphereLight(new THREE.Color(LIGHTS.hemi.sky), new THREE.Color(LIGHTS.hemi.ground), LIGHTS.hemi.intensity); scene.add(hemi);
  const k = LIGHTS.key;
  const keySpot = new THREE.SpotLight(new THREE.Color(k.color), k.intensity, k.distance, k.angle, k.penumbra, k.decay);
  keySpot.position.set(k.position[0], k.position[1], k.position[2]); keySpot.castShadow = k.castShadow;
  keySpot.shadow.mapSize.set(k.shadowMap, k.shadowMap);
  keySpot.shadow.camera.near = k.shadowNear; keySpot.shadow.camera.far = k.shadowFar;
  keySpot.shadow.bias = k.shadowBias; keySpot.shadow.normalBias = k.shadowNormalBias;
  scene.add(keySpot, keySpot.target);
  const rimCfg = LIGHTS.rim;
  const rim = new THREE.DirectionalLight(new THREE.Color(rimCfg.color), rimCfg.intensity);
  rim.position.set(rimCfg.position[0], rimCfg.position[1], rimCfg.position[2]); scene.add(rim);
  const roomLights = [];
  const rf = LIGHTS.roomFill;
  for (let i = 0; i < rf.count; i++) {
    const l = new THREE.PointLight(new THREE.Color(rf.color), rf.intensity, rf.distance, rf.decay);
    scene.add(l); roomLights.push(l);
  }
  Object.assign(refs, { hemi, keySpot, rim, roomLights });

  /* объёмный заполняющий свет: низкий потолок и большой зал не дают лампе комнаты
     разойтись по площади, поэтому полку держат мягкие источники в один ряд по комнате */
  const GF = LIGHTS.globalFill;
  for (const loc of Object.values(LOCATIONS)) {
    const r = R[loc.id];
    for (let i = 0; i < GF.count; i++) {
      const f = GF.count > 1 ? (i + .5) / GF.count : .5;
      const l = new THREE.PointLight(new THREE.Color(LIGHTS.key.color), GF.intensity, GF.distance, GF.decay);
      l.position.set(r.x0 + (r.x1 - r.x0) * (.5 + (f - .5) * (1 - GF.inset * 2)),
                     Math.min(GF.y, loc.h - .6),
                     (r.z0 + r.z1) / 2);
      scene.add(l); roomLights.push(l);
    }
  }

  /* пыль */
  const dustGeo = new THREE.BufferGeometry();
  { const n = 260, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { p[i * 3] = (Math.random() - .5) * 60; p[i * 3 + 1] = .3 + Math.random() * 3.4; p[i * 3 + 2] = -16 + Math.random() * 106; }
    dustGeo.setAttribute('position', new THREE.BufferAttribute(p, 3)); }
  const dust = new THREE.Points(dustGeo, pointsMat('dustPoints'));
  dust.visible = false; scene.add(dust); refs.dust = dust; refs.dustGeo = dustGeo;

  /* маркер / ripple / конфетти */
  const marker = new THREE.Group();
  { const r = new THREE.Mesh(new THREE.RingGeometry(.3, .42, 32), basicMat('marker'));
    r.rotation.x = -Math.PI / 2; marker.add(r);
    const d = new THREE.Mesh(new THREE.CircleGeometry(.08, 16), r.material.clone()); d.rotation.x = -Math.PI / 2; marker.add(d); }
  marker.visible = false; scene.add(marker); refs.marker = marker;
  const ripple = new THREE.Mesh(new THREE.RingGeometry(.4, .5, 32), basicMat('ripple'));
  ripple.rotation.x = -Math.PI / 2; ripple.visible = false; scene.add(ripple);
  let rippleT = 1;
  const cN = 60, cGeo = new THREE.BufferGeometry(), cP = new Float32Array(cN * 3), cV = new Float32Array(cN * 3);
  cGeo.setAttribute('position', new THREE.BufferAttribute(cP, 3));
  const cMat = pointsMat('confetti');
  const confetti = new THREE.Points(cGeo, cMat); confetti.visible = false; scene.add(confetti);
  let cLife = 0;

  /* ── навигация ── */
  const inside = (r, x, z, inset = 0) => x >= r.x0 + inset && x <= r.x1 - inset && z >= r.z0 + inset && z <= r.z1 - inset;
  const nav = {
    nodeAt(x, z) { for (const id in R) if (inside(R[id], x, z)) return id; return null; },
    locationAt(x, z) { for (const l of Object.values(LOCATIONS)) if (inside(R[l.id], x, z)) return l.id; return null; },
    nearestNode(x, z) {
      let best = null, bd = Infinity;
      for (const id in R) {
        const r = R[id];
        const cx = clamp(x, r.x0 + M.wallInset, r.x1 - M.wallInset);
        const cz = clamp(z, r.z0 + M.wallInset, r.z1 - M.wallInset);
        const d = (cx - x) ** 2 + (cz - z) ** 2;
        if (d < bd) { bd = d; best = { id, x: cx, z: cz }; }
      }
      return best;
    },
    doorBlocked(d, access) { return d.t < .55 || (d.access || 1) > access; },
    resolve(prev, next, access) {
      if (!nav.nodeAt(next.x, next.z)) {
        const n = nav.nearestNode(next.x, next.z);
        if (n) { next.x = n.x; next.z = n.z; }
      }
      for (const d of World.doorList) {
        if (!nav.doorBlocked(d, access)) continue;
        const half = d.w / 2 + .1;
        if (d.axis === 'z') {
          if (Math.abs(next.x - d.x) > half) continue;
          if (Math.abs(next.z - d.z) < .45) next.z = prev.z < d.z ? d.z - .46 : d.z + .46;
        } else {
          if (Math.abs(next.z - d.z) > half) continue;
          if (Math.abs(next.x - d.x) < .45) next.x = prev.x < d.x ? d.x - .46 : d.x + .46;
        }
      }
      for (const c of World.colliders) {
        if (c.type === 'wall') continue;   /* стены держат ходьбу через nodeAt, здесь только круглые препятствия */
        const dx = next.x - c.x, dz = next.z - c.z, dd = Math.hypot(dx, dz), min = c.r + .34;
        if (dd < min && dd > 1e-4) { const k = min / dd; next.x = c.x + dx * k; next.z = c.z + dz * k; }
      }
      if (!nav.nodeAt(next.x, next.z)) { const n = nav.nearestNode(next.x, next.z); if (n) { next.x = n.x; next.z = n.z; } }
      return next;
    },
    /* маршрут: BFS по графу комнат и коридоров, путевые точки — центры стыков */
    route(from, to) {
      const start = nav.nodeAt(from.x, from.z) || nav.nearestNode(from.x, from.z)?.id;
      const goal = nav.nodeAt(to.x, to.z) || nav.nearestNode(to.x, to.z)?.id;
      if (!start || !goal) return [to.clone()];
      if (start === goal) return [to.clone()];
      const adj = {};
      const ids = Object.keys(R);
      for (const a of ids) adj[a] = [];
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        if (overlap(R[ids[i]], R[ids[j]])) { adj[ids[i]].push(ids[j]); adj[ids[j]].push(ids[i]); }
      }
      const prev = { [start]: null }, q = [start];
      while (q.length) {
        const cur = q.shift();
        if (cur === goal) break;
        for (const nb of adj[cur]) if (!(nb in prev)) { prev[nb] = cur; q.push(nb); }
      }
      if (!(goal in prev)) return [to.clone()];
      const chain = []; let c = goal;
      while (c) { chain.unshift(c); c = prev[c]; }
      const pts = [];
      for (let i = 0; i < chain.length - 1; i++) {
        const o = overlap(R[chain[i]], R[chain[i + 1]]);
        if (o) pts.push(new THREE.Vector3(o.cx, 0, o.cz));
      }
      pts.push(to.clone());
      return pts;
    },
    doorsBetween(a, b) { return World.doorList.filter(d => (d.a === a && d.b === b) || (d.a === b && d.b === a)); }
  };
  World.nav = nav;

  /* ── публичные методы ── */
  World.setDoor = (id, open) => { const d = World.doors[id]; if (!d || d.target === (open ? 1 : 0)) return false; d.target = open ? 1 : 0; return true; };
  World.setAllDoors = open => { for (const d of World.doorList) if (d.auto) d.target = open ? 1 : 0; };
  World.setMarker = v => { marker.position.set(v.x, .02, v.z); marker.visible = true; };
  World.hideMarker = () => { marker.visible = false; };
  World.spawnRipple = p => { ripple.position.set(p.x, .03, p.z); rippleT = 0; ripple.visible = true; };
  World.confetti = (pos, hex) => {
    cMat.color.set(hex); cLife = 1; confetti.visible = true;
    for (let i = 0; i < cN; i++) { cP[i * 3] = pos.x; cP[i * 3 + 1] = pos.y + 1.2; cP[i * 3 + 2] = pos.z;
      cV[i * 3] = (Math.random() - .5) * 3.4; cV[i * 3 + 1] = 2 + Math.random() * 3; cV[i * 3 + 2] = (Math.random() - .5) * 3.4; }
    cGeo.attributes.position.needsUpdate = true;
  };
  World.setHue = hex => { World.npcs.curator?.impl?.setHue?.(hex); };
  World.propState = (tag, on) => { const g = World.interactives[tag]; if (g?.userData?.ring) g.userData.ring.emissive.set(css(MATS.states[on ? 'propOn' : 'propOff'])); };

  World.applyProfile = (gfx, params) => {
    const shadowsOn = gfx.shadow > 0;
    if (shadowsOn) { if (keySpot.shadow.map) { keySpot.shadow.map.dispose(); keySpot.shadow.map = null; } keySpot.shadow.mapSize.set(gfx.shadow, gfx.shadow); }
    starGeo.setDrawRange(0, gfx.stars); dustGeo.setDrawRange(0, gfx.dust);
    if (refs.blobShadow) refs.blobShadow.visible = !shadowsOn;
    refs.ships.forEach((s, i) => s.visible = params.traffic && i < gfx.ships);
    refs.roomLights.forEach((l, i) => l.visible = gfx.extraLights || i < 2);
    return shadowsOn;
  };

  let nightT = 0;
  const warm = colorOf(MATS.grading.warm), cool = colorOf(MATS.grading.cool), red = colorOf(MATS.grading.alarm);
  const tmp = new THREE.Vector3();

  World.update = (dt, ctx) => {
    const t = ctx.t, params = ctx.params, pp = ctx.playerPos;
    for (const id in World.npcs) World.npcs[id].update(dt, { t, speed: 0, state: 'idle', anim: 1, dialogue: ctx.dialogue && ctx.speaker === id });
    for (const tag in World.interactives) {
      const g = World.interactives[tag], u = g.userData;
      if (u.spin) { u.spin.rotation.y += dt * .6; u.spin.rotation.x += dt * .2; }
      if (u.ring2) u.ring2.rotation.z += dt * .8;
    }
    refs.planet.rotation.y += dt * .01;
    refs.ships.forEach(s => { if (!s.visible) return; s.position.x += s.userData.speed * dt;
      if (s.userData.dir > 0 && s.position.x > 150) s.position.x = -150;
      if (s.userData.dir < 0 && s.position.x < -150) s.position.x = 150; });
    dust.rotation.y += dt * .004;
    if (marker.visible) { const s = 1 + .15 * Math.sin(t * 6); marker.scale.set(s, 1, s); marker.children[0].material.opacity = .65 + .3 * Math.sin(t * 6); }
    if (ripple.visible) { rippleT += dt * 2; if (rippleT >= 1) ripple.visible = false;
      else { const s = .5 + rippleT * 2.4; ripple.scale.set(s, 1, s); ripple.material.opacity = .8 * (1 - rippleT); } }
    if (cLife > 0) { cLife -= dt * .7;
      for (let i = 0; i < cN; i++) { cP[i * 3] += cV[i * 3] * dt; cP[i * 3 + 1] += cV[i * 3 + 1] * dt; cP[i * 3 + 2] += cV[i * 3 + 2] * dt; cV[i * 3 + 1] -= 4 * dt; }
      cGeo.attributes.position.needsUpdate = true; cMat.opacity = Math.max(0, cLife); if (cLife <= 0) confetti.visible = false; }
    for (const d of World.doorList) {
      d.t += (d.target - d.t) * Math.min(1, dt * 1.8);
      d.L.position.x = -(d.half / 2 + d.t * d.half);
      d.R.position.x = d.half / 2 + d.t * d.half;
      const moving = Math.abs(d.target - d.t) > .02;
      d.lamp.emissiveIntensity = moving ? (Math.sin(t * 10) > 0 ? 2.6 : .4) : d.target > .5 ? 1.8 : .8;
    }
    /* ключевой свет следует за игроком */
    keySpot.position.set(pp.x, 9, pp.z + .5);
    keySpot.target.position.set(pp.x, 0, pp.z);
    keySpot.target.updateMatrixWorld();
    /* четыре ближайших комнаты получают источник света */
    const near = Object.values(LOCATIONS)
      .map(l => ({ l, d: (l.rect.x - pp.x) ** 2 + (l.rect.z - pp.z) ** 2 }))
      .sort((a, b) => a.d - b.d).slice(0, refs.roomLights.length);
    refs.roomLights.forEach((light, i) => {
      const n = near[i]; if (!n) { light.intensity = 0; return; }
      light.position.set(n.l.rect.x, n.l.h - rf.y, n.l.rect.z);
      light.color.set((SECTORS[n.l.sector] || { color: css('amber') }).color);
      light.intensity = rf.intensity * params.light;
      light.distance = Math.max(n.l.rect.w, n.l.rect.d) * rf.distanceScale;
    });
    nightT += ((ctx.night ? 1 : 0) - nightT) * Math.min(1, dt * 2);
    const L = params.light, neon = params.neon * (1 + .6 * nightT);
    const alarm = ctx.alarm > 0 ? Math.abs(Math.sin(t * 6)) : 0;
    const K = LIGHTS.key, HK = LIGHTS.hemi, RK = LIGHTS.rim;
    const keyBase = lerp(K.intensity, K.nightIntensity, nightT) * L;
    keySpot.intensity = ctx.alarm > 0 ? keyBase * (K.alarmIntensity / K.intensity) * (K.alarmFloor + K.alarmSwing * alarm) : keyBase;
    keySpot.color.copy(ctx.alarm > 0 ? red : warm).lerp(cool, ctx.alarm > 0 ? 0 : nightT);
    hemi.intensity = HK.intensity * L * lerp(1, HK.nightMultiplier, nightT) * (ctx.alarm > 0 ? HK.alarmMultiplier : 1);
    rim.intensity = RK.intensity * L * lerp(1, RK.nightMultiplier, nightT);
    for (const e of neonMats) {
      let f = 1;
      if (e.flicker) { const s = Math.sin(t * 13) + Math.sin(t * 7.3); f = s > 1.7 ? .3 : 1; }
      e.m.emissiveIntensity = e.base * neon * f;
    }
    refs.starMat.opacity = .8 + .12 * Math.sin(t * .7);
    return { nightT, alarmBoost: ctx.alarm > 0 ? .15 : 0 };
  };

  return World;
}

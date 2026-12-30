/* ══════════════════════════════════════════════════════════════════════════
   src/world/player.js · герой в кадре: модель, скелет, анимации, жесты.
   Перенесено из старого мира (src/world.js) без изменения поведения: шаблон
   модели и клипы грузятся один раз на url, персонаж получает клон скелета,
   клипы перенацеливаются на имена костей шаблона. Модели и клипы (.glb/.fbx)
   живут в assets/models: у героя один GLB со всеми клипами (anims — «файл#имя»),
   числа — в materials.json и config.json (movement).
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { createCharacterSockets } from './character-sockets.js';
import {hasNpcStride,composeNpcRifleRun,npcRunTimeScale,isVerifiedHeroRunRig,usesVerifiedHeroRifleRun,isVerifiedNoahFittedRigUrl,isVerifiedIndustrialNoahV2Url,isVerifiedCivilianPrototype1Url,isVerifiedHorizonGuardUrl} from './npc-run-motion.js';
import {qaAncientsKeepsLocalPose} from './qa-ancients-look.js';
import {createIndustrialRelaxedSeatClip} from './noah-seated-relax.js';
export { mergeWeaponMeshes } from './character-sockets.js';
import { CONFIG, CHARACTERS, PREVIOUS_AEGIS_GUARD } from '../data.js';
/* файл модели грузит одна точка на все форматы (fabrics/model.js: .glb —
   GLTFLoader, .fbx — FBXLoader); кеш — по url внутри неё */
import { loadModel } from './fabrics/model.js';
/* клон скелетной модели — общий для героя и объектов комнаты: ./skinned.js
   (у копии свой скелет и кости, geometry/material общие с шаблоном) */
import { cloneSkinned } from './skinned.js';
import { computeSkinnedBounds, deferSkinSphere } from './skin-bounds.js';
import { modelLoadTrace } from '../engine/model-load-trace.js';
import { characterPreparationQueue, publishCharacter, stageCharacterMaps } from './character-preparation.js';
import { beginCharacterModelLoad } from '../engine/arrival-initial-actors.js';
import { disposeModel, markGlbTemplate, markShared, propBlobMaterial } from './fabrics/materials.js';
import MATS from '../../assets/data/materials.json' with { type: 'json' };
import PEACEFUL from '../../assets/data/peaceful-animations.json' with { type: 'json' };
import { adaptPeacefulClip } from './peaceful-retarget.js';

const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
/* пол под ногами персонажа: на него ставится нижняя точка модели — при
   подготовке шаблона, при приземлении клипов и доводкой после загрузки */
const FLOOR_Y = .01;

/* ── разовый боевой клип (fire/hit/death) ────────────────────────────────
   Идёт поверх idle у врага-персонажа (охранник: CHARACTERS.guard, модель
   security.fbx со скелетом и клипами). Сроки — assets/data/config.json →
   combat.enemyClips: fadeMs — плавный переход клипа и возврата в idle, hitMs —
   сколько клип попадания держится до возврата (его считает движок боя).
   Нет числа в данных — переход берёт прежнее значение перехода локомоции. */
const CLIP_CFG = CONFIG.combat && CONFIG.combat.enemyClips && typeof CONFIG.combat.enemyClips === 'object'
  ? CONFIG.combat.enemyClips : {};
const CLIP_FADE = Number.isFinite(CLIP_CFG.fadeMs) && CLIP_CFG.fadeMs >= 0 ? CLIP_CFG.fadeMs / 1000 : .12;

/* ── материалы персонажа: те же имена, что в assets/data/materials.json ── */
const PAL = MATS.palette;
const MDEF = MATS.defaults;
const css = name => PAL[name];
const colorOf = name => new THREE.Color(css(name));
const MOTION = CONFIG.characterMotion;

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
  if (!extra) matCache.set(name, markShared(m));
  return m;
}

/* неон приглушён: станция, а не киберпанк-улица */
function neonMat(hex, base) {
  return new THREE.MeshStandardMaterial({ color: colorOf('neonDark'), emissive: new THREE.Color(hex), emissiveIntensity: base });
}
function neonOf(name, colorHex) {
  const e = MATS.neon[name];
  return neonMat(colorHex ?? css(e.color), e.intensity);
}
function basicMat(name, extra = {}) {
  const b = MATS.basic[name];
  return new THREE.MeshBasicMaterial({
    color: colorOf(b.color), transparent: true, side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending, depthWrite: false,
    ...(b.opacity !== undefined ? { opacity: b.opacity } : {}), ...extra
  });
}

/* ═══ ПЕРСОНАЖИ ═══════════════════════════════════════════════════════ */
const normBone = v => String(v || '').split(/[|/:]/).pop().toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^mixamorig/, '');

/* Только палуба loc_main. Сцена переживает смену комнаты, а её поле света
   и материалы костюмов отпускаем вместе с комнатой. Шаблоны GLB/FBX общие. */
const characterDecks = new WeakMap();
export function setCharacterDeck(scene, deck) {
  if (deck) characterDecks.set(scene, deck);
  else {
    characterDecks.delete(scene);
    scene.traverse(node => node.userData.ctl?.suit?.release());
  }
}

function deckOf(root) {
  while (root.parent) root = root.parent;
  return characterDecks.get(root);
}

function suitMaterial(source, field) {
  const cfg = MATS.arrivalSuit;
  const mat = source.isMeshStandardMaterial ? source.clone() : new THREE.MeshStandardMaterial({
    name: source.name, color: source.color, map: source.map, side: source.side,
    vertexColors: source.vertexColors, normalMap: source.normalMap
  });
  mat.envMapIntensity *= cfg.environment;
  mat.customProgramCacheKey = () => 'arrival-suit';
  mat.onBeforeCompile = shader => {
    shader.uniforms.suitField = { value: field.texture };
    shader.uniforms.suitRect = { value: field.rect };
    shader.uniforms.suitResponse = { value: new THREE.Vector4(...cfg.albedoRange, cfg.fabricRoughness, cfg.shellRoughness) };
    shader.uniforms.suitSurface = { value: new THREE.Vector2(cfg.minRoughness, cfg.floorTint) };
    shader.fragmentShader = `
      uniform sampler2D suitField;
      uniform vec4 suitRect, suitResponse;
      uniform vec2 suitSurface;
    ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
      #include <roughnessmap_fragment>
      #ifdef USE_ROUGHNESSMAP
        roughnessFactor = max(suitSurface.x, roughnessFactor);
      #else
        float panel = smoothstep(suitResponse.x, suitResponse.y, luminance(diffuseColor.rgb));
        roughnessFactor = mix(suitResponse.z, suitResponse.w, panel);
      #endif
    `).replace('#include <lights_fragment_maps>', `
      #include <lights_fragment_maps>
      // Цвет нижней полусферы окружения. Энергию переотражения уже добавляет
      // общий проход кадра, поэтому здесь нормируем цвет по яркости.
      vec3 suitP = cameraPosition - vViewPosition * mat3(viewMatrix);
      vec3 probe = texture2D(suitField, (suitP.xz - suitRect.xy) / suitRect.zw).rgb;
      float energy = luminance(probe);
      vec3 tint = (probe - energy) / max(energy, 0.04);
      float lower = 0.5 - 0.5 * dot(geometryNormal, viewMatrix[1].xyz);
      iblIrradiance *= 1.0 + suitSurface.y * lower * tint;
      radiance *= 1.0 + suitSurface.y * lower * lower * tint;
    `);
  };
  return mat;
}

/* Две проекции подошв на уже существующей плоскости контакта. Пятка и
   носок задают поворот и подъём каждой ноги независимо, без новых мешей. */
function soleContact(ctl, bones) {
  const feet = ['left', 'right'].map(side => ({
    ankle: bones.get(side + 'foot'), toe: bones.get(side + 'toebase'), pose: new THREE.Vector4()
  }));
  if (feet.some(f => !f.ankle || !f.toe)) return null;
  const cfg = MATS.arrivalSuit.sole, mesh = ctl.contact, mat = mesh.material;
  const base = CONFIG.characterContact, previous = mat.onBeforeCompile;
  const fade = new THREE.Vector2(), ankle = new THREE.Vector3(), toe = new THREE.Vector3();
  const inverse = new THREE.Matrix4();
  mesh.scale.set(cfg.areaM[0] / base.widthM, cfg.areaM[1] / base.depthM, 1);
  mat.opacity = cfg.opacity;
  mat.onBeforeCompile = shader => {
    shader.uniforms.leftSole = { value: feet[0].pose };
    shader.uniforms.rightSole = { value: feet[1].pose };
    shader.uniforms.soleFade = { value: fade };
    shader.uniforms.soleSize = { value: new THREE.Vector4(...cfg.areaM, cfg.widthM, cfg.depthM) };
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_pars_fragment>', `
      #include <map_pars_fragment>
      uniform vec4 leftSole, rightSole, soleSize;
      uniform vec2 soleFade;
      float soleMask(vec4 pose) {
        vec2 d = (vMapUv - 0.5) * vec2(soleSize.x, -soleSize.y) - pose.xy;
        vec2 uv = vec2(dot(d, vec2(pose.w, -pose.z)), dot(d, pose.zw)) / soleSize.zw + 0.5;
        return texture2D(map, clamp(uv, 0.0, 1.0)).a;
      }
    `).replace('#include <map_fragment>', `
      diffuseColor.a *= max(soleMask(leftSole) * soleFade.x, soleMask(rightSole) * soleFade.y);
    `);
  };
  mat.needsUpdate = true;
  return {
    update() {
      ctl.root.updateWorldMatrix(true, false);
      inverse.copy(ctl.root.matrixWorld).invert();
      for (let i = 0; i < feet.length; i++) {
        const foot = feet[i];
        foot.ankle.getWorldPosition(ankle).applyMatrix4(inverse);
        foot.toe.getWorldPosition(toe).applyMatrix4(inverse);
        const lift = Math.min(ankle.y - cfg.ankleM, toe.y - cfg.toeM);
        fade.setComponent(i, 1 - THREE.MathUtils.smoothstep(lift, 0, cfg.fadeM));
        const x = toe.x - ankle.x, z = toe.z - ankle.z, length = Math.hypot(x, z);
        ankle.lerp(toe, cfg.center);
        foot.pose.set(ankle.x, ankle.z, length ? x / length : 0, length ? z / length : 1);
      }
    },
    release() {
      mesh.scale.setScalar(1);
      mat.opacity = base.opacity;
      mat.onBeforeCompile = previous;
      mat.needsUpdate = true;
    }
  };
}

function fitSuit(ctl, field) {
  const original = new Map(), finishes = new Map(), bones = new Map();
  const finish = source => {
    if (!source?.map) return source;
    if (!finishes.has(source)) finishes.set(source, suitMaterial(source, field));
    return finishes.get(source);
  };
  ctl.model.traverse(node => {
    if (node.isBone) bones.set(normBone(node.name), node);
    if (!node.isSkinnedMesh) return;
    original.set(node, node.material);
    node.material = Array.isArray(node.material) ? node.material.map(finish) : finish(node.material);
  });
  const soles = soleContact(ctl, bones);
  ctl.suit = {
    soles,
    release() {
      for (const [mesh, material] of original) mesh.material = material;
      for (const material of finishes.values()) material.dispose();
      soles?.release();
      ctl.suit = null;
    }
  };
}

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
  const hand = arm => {
    const anchor = new THREE.Group();
    anchor.position.y = -.62;
    arm.add(anchor);
    return anchor;
  };
  const joints = { head, hips, spine, rightarm: armR, leftarm: armL,
    righthand: hand(armR), lefthand: hand(armL), leftupleg: legL, rightupleg: legR };
  let phase = 0;
  return { group: g, findBone: key => joints[key],
    update(dt, state) {
      const moving = state === 'run' || state === 'walk';
      const stride = state === 'walk' ? MOTION.walkRate : 1;
      phase += dt * (moving ? 10 * stride : 2);
      const amp = moving ? .75 * stride : .05;
      legL.rotation.x = Math.sin(phase) * amp; legR.rotation.x = -legL.rotation.x;
      armL.rotation.x = -legL.rotation.x * .8; armR.rotation.x = legL.rotation.x * .8;
      hips.position.y = .95 + (!moving ? Math.sin(phase) * .02 : Math.abs(Math.cos(phase)) * .05);
      spine.rotation.x = moving ? .18 : 0;
      head.rotation.set(0, Math.sin(phase * .5) * .06, 0);
    } };
}

/* ── модель персонажа: шаблон и клипы грузятся один раз на url ───────────
   Файл грузит fabrics/model.js (кеш по url внутри неё), здесь — шаблон после
   prepareTemplate (он меняет скелет: масштаб, низ на полу, имена костей) и
   клипы. THREE.Cache держит сырые файлы и текстуры: тот же url — один запрос. */
THREE.Cache.enabled = true;
const templateCache = new Map();   /* url -> Promise<{ model, nodes, height }> */
const clipCache = new Map();       /* url -> Promise<{profile, clips}> */

// The parsed model/clip Promise is already retained by loadModel. GLTFLoader
// copies the BIN chunk and each bufferView, so its transport ArrayBuffer
// need not remain indefinitely in THREE.Cache after a successful parse.
// Only release character GLB transport data; leave texture/FBX caches intact.
function loadCharacterSource(file, manager) {
  return loadModel(file, { manager }).then(loaded => {
    const path = String(file).trim();
    if (/\.glb(?:[?#]|$)/i.test(path)) {
      const key = manager?.resolveURL(path) ?? path;
      if (THREE.Cache.get(key) instanceof ArrayBuffer) THREE.Cache.remove(key);
    }
    return loaded;
  });
}


function prepareTemplate(model, def) {
  const height = def.model.height || 1.8;
  /* r160: SkinnedMesh в AttachedBindMode — bindMatrixInverse следует за
     matrixWorld и обновляется только в updateMatrixWorld, а Box3.setFromObject
     зовёт updateWorldMatrix. cloneSkinned после bind() оставляет bindMatrixInverse
     единичной: у GLB героя Armature (scale 0.01 и поворот 90° по X) тогда
     применяется к скиннед-мешу второй раз — Box3 даёт 0.0053 вместо 2.0 и
     модель выходит в 338 раз больше (677 м вместо 1.8). Поэтому сперва
     пересчитываем мир и bbox скелета (как в loadFBXCharacter/loadPartner),
     и только потом меряем. */
  model.updateMatrixWorld(true);
  model.traverse(c => { if (c.isSkinnedMesh) computeSkinnedBounds(c); });
  const sb = new THREE.Box3().setFromObject(model);
  const size = sb.getSize(new THREE.Vector3()), center = sb.getCenter(new THREE.Vector3());
  model.scale.setScalar(height / Math.max(size.y, .001));
  model.position.set(-center.x * model.scale.x, 0, -center.z * model.scale.z);
  model.updateMatrixWorld(true);
  const sb2 = new THREE.Box3().setFromObject(model);
  model.position.y += FLOOR_Y - sb2.min.y; model.updateMatrixWorld(true);
  model.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true;
    if (c.isSkinnedMesh) c.frustumCulled = false;
    if (c.material) { c.material.side = THREE.DoubleSide; c.material.needsUpdate = true; } } });
  const nodes = new Map();
  model.traverse(n => { if (n.isSkinnedMesh && n.skeleton) for (const b of n.skeleton.bones) {
    if (!b || !b.name) continue; b.name = b.name.replace(/:/g, '');
    const k = normBone(b.name); if (k && !nodes.has(k)) nodes.set(k, b.name); } });
  model.traverse(n => { if (!n.name) return; n.name = n.name.replace(/:/g, '');
    const k = normBone(n.name); if (k && !nodes.has(k)) nodes.set(k, n.name); });
  return { model, nodes, height, profile: inspectCharacterRig(model), clips: new Map() };
}
// Контракт mixamo41-v1 допускает дополнительные кости вне этих цепочек.
// В библиотеке без skin GLTFLoader загружает суставы как Object3D.
const parents = new Map();
function chain(...names) {
  for (let i = 1; i < names.length; i++) parents.set(names[i], names[i - 1]);
}
chain(null, 'hips', 'spine', 'spine1', 'spine2', 'neck', 'head', 'headtopend');
for (const side of ['left','right']) {
  chain('hips', ...['upleg','leg','foot','toebase','toeend'].map(n => side + n));
  chain('spine2', ...['shoulder','arm','forearm','hand'].map(n => side + n));
  for (const digit of ['thumb','index']) {
    const hand = side + 'hand';
    chain(hand, ...[1,2,3,4].map(i => hand + digit + i));
  }
}

export function inspectCharacterRig(group) {
  const joints = new Map(), errors = [];
  group.updateMatrixWorld(true);
  group.traverse(node => {
    const name = normBone(node.name);
    if (!parents.has(name)) return;
    if (joints.has(name)) errors.push('duplicate:' + name);
    joints.set(name, node);
  });
  for (const [name, parent] of parents) {
    const joint = joints.get(name);
    if (!joint) errors.push('missing:' + name);
    else if (parent && joint.parent !== joints.get(parent)) errors.push('parent:' + name);
  }
  const hips = joints.get('hips');
  const frame = hips?.parent?.getWorldQuaternion(new THREE.Quaternion()).normalize();
  const leg = ['leftleg','leftfoot','rightleg','rightfoot'].reduce(
    (sum, name) => sum + (joints.get(name)?.position.length() || 0), 0) / 2;
  if (!frame || !(leg > 0)) errors.push('frame');
  return { joints, errors, frame, leg, version: 'mixamo41-v1' };
}

export function compareCharacterRigs(source, target) {
  const errors = [...source.errors, ...target.errors];
  if (!errors.length) for (const [name, a] of source.joints) {
    const b = target.joints.get(name);
    const qa = a.quaternion.clone().normalize(), qb = b.quaternion.clone().normalize();
    if (name === 'hips') {
      qa.premultiply(source.frame);
      qb.premultiply(target.frame);
    }
    if (!(qa.angleTo(qb) <= MOTION.axisToleranceRad)) errors.push('axis:' + name);
  }
  return { compatible: !errors.length, errors };
}

function hipsPosTrack(clip) {
  return clip.tracks.find(t => t.name.endsWith('.position') && normBone(t.name.split('.')[0]) === 'hips');
}

function hipsRootOf(tpl) {
  const hips = tpl.profile.joints.get('hips');
  if (!hips?.parent) return null;
  const pm = hips.parent.matrixWorld;
  let up = 0, upScale = 0;
  for (let c = 0; c < 3; c++) {
    const wy = pm.elements[c * 4 + 1];
    if (Math.abs(wy) > Math.abs(upScale)) { up = c; upScale = wy; }
  }
  return { rest: hips.position.toArray(), up, upScale };
}

// Только при подготовке. Длины звеньев, масштаб и покой берём у получателя.
// Переносится вращение костей и вертикальный ход таза в долях длины ног.
function retargetClip(clip, tpl, source, root, external) {
  const target = tpl.profile;
  const turn = external && target.frame && source.frame
    ? target.frame.clone().invert().multiply(source.frame) : null;
  const ratio = turn && target.leg && source.leg ? target.leg / source.leg : 1;
  const ok = [];
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.');
    const key = normBone(tr.name.slice(0, dot)), prop = tr.name.slice(dot);
    const name = tpl.nodes.get(key);
    if (!name) continue;
    const v = tr.values;
    if (prop === '.quaternion') {
      if (key === 'hips' && turn) {
        const q = new THREE.Quaternion();
        for (let i = 0; i < v.length; i += 4) q.fromArray(v, i).premultiply(turn).normalize().toArray(v, i);
      }
    } else if (key === 'hips' && prop === '.position' && root) {
      const first = new THREE.Vector3().fromArray(v), p = new THREE.Vector3();
      for (let i = 0; i < v.length; i += 3) {
        p.fromArray(v, i).sub(first);
        if (turn) p.applyQuaternion(turn);
        for (let c = 0; c < 3; c++) v[i + c] = root.rest[c] + (c === root.up ? ratio * p.getComponent(c) : 0);
      }
    } else continue;
    tr.name = name + prop;
    ok.push(tr);
  }
  if (!ok.some(t => t.name.endsWith('.quaternion'))) throw new Error('нет вращений скелета: ' + clip.name);
  clip.tracks = ok;
  return clip;
}

// A refitted shared rig can keep the legacy rest rotations while its local
// segment directions change. Classify once per prepared clip from real joints.
const sharedCombatPoseActions = new Set(['cover','crouch','hit','hitCrouch','fireCrouch']);
const sharedFreePoseActions = new Set(['idle','walk','run','aim','talkStand','talkFemale']);
// The exact accepted Industrial V2 candidate has measured 19-27 degree
// seated arm-axis errors. Restore authored arm directions only; all other
// models keep their existing individually calibrated seat/contact policies.
const industrialSeatPoseActions = new Set(['sitIn','sit','sitOut','sitToType','typeToSit','sitTalk','typing']);
// Exact prototype1 recolors: measured 17-22 degree source arm-axis errors
// on these formerly uncorrected actions (QA 44 actions x 9 phases).
// Keep existing full-pose low combat correction and all other rigs unchanged.
const prototype1ArmActions=new Set(['npcFullRun','stop','fire','death','deathCrouch','deathFall','deathHeadshot','crouchIn','crouchOut','grenade','rifleRun','rifleWalk','turnLeft','turnRight','nod','sitIn','sit','sitOut','carry','melee','meleeCrouch','pistol_idle','melee_idle','push','terminalCode','sitToType','typing','typeToSit','agree','pressButton','point','shrug','sitTalk','floorPickup']);
export function sharedHumanoidPoseMode(modelUrl,file,name,source,target) {
  if (file!=='./assets/models/GG_CLIPS_ONLY.glb' || file===modelUrl ||
      modelUrl==='./assets/models/GG_FULL_ANIM.glb' || source.errors.length || target.errors.length) return null;
  // Horizon has intentionally geometry-fitted axes (35 differ), so a raw
  // copy or arms-only policy would twist both arms and the walking chain.
  if(isVerifiedHorizonGuardUrl(modelUrl))return 'full';
  if(!compareCharacterRigs(source,target).compatible)return null;
  // This isolated candidate's measured fitted local rotations are already
  // calibrated to the reconstructed arms; do not re-align them again.
  if(qaAncientsKeepsLocalPose(modelUrl,name))return null;
  const industrialSeat=isVerifiedIndustrialNoahV2Url(modelUrl)&&industrialSeatPoseActions.has(name);
  const civilianArms=isVerifiedCivilianPrototype1Url(modelUrl)&&prototype1ArmActions.has(name);
  const mode=sharedCombatPoseActions.has(name)?'full':sharedFreePoseActions.has(name)||industrialSeat||civilianArms?'arms':null;
  if (!mode) return null;
  // Exclude shoulder-offset/finger differences which need not lift the arms.
  const differs=['leftforearm','lefthand','rightforearm','righthand'].some(k=>{
    const a=source.joints.get(k)?.position,b=target.joints.get(k)?.position;
    return a&&b&&a.lengthSq()>1e-9&&b.lengthSq()>1e-9&&a.angleTo(b)>.18;
  });
  return differs?mode:null;
}
// Embedded motion is eligible only when the complete local quaternion tracks
// match the reference, including between keys and clamped end padding
// (up to one 24fps sample). Embedded timing itself remains untouched. Never infer
// provenance from a clip name alone; independently authored motions stay intact.
function compareCopiedHumanoidMotion(raw,reference) {
  if(!raw||!reference||raw.name!==reference.name||Math.abs(raw.duration-reference.duration)>.05)return false;
  const rotations=clip=>new Map(clip.tracks.filter(t=>t.name.endsWith('.quaternion')).map(t=>[normBone(t.name.split('.')[0]),t]));
  const a=rotations(raw),b=rotations(reference);
  if(a.size!==b.size||a.size<30)return false;
  const q1=new THREE.Quaternion(),q2=new THREE.Quaternion();
  for(const [key,t] of a){
    const r=b.get(key);if(!r)return false;
    const x=t.createInterpolant(),y=r.createInterpolant();
    const check=time=>q1.fromArray(x.evaluate(time)).normalize().angleTo(q2.fromArray(y.evaluate(time)).normalize())<=.012;
    for(const times of [t.times,r.times])for(let i=0;i<times.length;i++){
      if(!check(times[i]) || (i>0&&!check((times[i-1]+times[i])*.5)))return false;
    }
  }
  return true;
}
const copiedPoseMemo=new WeakMap();
export function copiedHumanoidMotion(raw,reference){
  if(!raw||!reference)return false;
  let map=copiedPoseMemo.get(raw);
  if(!map){map=new WeakMap();copiedPoseMemo.set(raw,map);}
  if(!map.has(reference))map.set(reference,compareCopiedHumanoidMotion(raw,reference));
  return map.get(reference);
}
export function embeddedHumanoidPoseMode(modelUrl,name,raw,reference,target){
  if(!reference||!sharedHumanoidPoseMode(modelUrl,reference.file,name,reference.profile,target))return null;
  return copiedHumanoidMotion(raw,reference.clips.get(raw.name))?'arms':null;
}
export function retargetSharedPoseClip(raw,tpl,source,root,mode,embedded=false) {
  const fixed=retargetClip(adaptPeacefulClip(raw,source,tpl.profile,parents,normBone),tpl,tpl.profile,root,false);
  if (mode==='full') return fixed;
  // Walking, standing and free gestures retain the original lower-body/root
  // and torso tracks. Only decorative upper-limb animation is replaced.
  const affected=tr=>/^(left|right)(shoulder|arm|forearm|hand)/.test(normBone(tr.name.split('.')[0]));
  const base=retargetClip(raw.clone(),tpl,embedded?tpl.profile:source,root,!embedded);
  const corrected=new Map(fixed.tracks.filter(affected).map(t=>[t.name,t]));
  base.tracks=base.tracks.map(t=>corrected.get(t.name)||t);
  return base;
}

// Поворот самого узла выполняет движок. Удаляем накопленный разворот таза,
// сохраняя локальный наклон и движение ног.
function stripTurnYaw(clip, profile) {
  const tr = clip.tracks.find(t => t.name.endsWith('.quaternion') && normBone(t.name.split('.')[0]) === 'hips');
  if (!tr || !profile.frame) return;
  const axis = new THREE.Vector3(0,1,0).applyQuaternion(profile.frame.clone().invert());
  const firstInv = new THREE.Quaternion().fromArray(tr.values).invert();
  const q = new THREE.Quaternion(), twist = new THREE.Quaternion();
  for (let i = 0; i < tr.values.length; i += 4) {
    q.fromArray(tr.values, i);
    twist.copy(q).multiply(firstInv);
    const d = twist.x * axis.x + twist.y * axis.y + twist.z * axis.z;
    twist.set(axis.x * d, axis.y * d, axis.z * d, twist.w).normalize().invert();
    q.premultiply(twist).toArray(tr.values, i);
  }
}

/* ── приземление клипов: нижняя точка первого кадра — на полу ─────────────
   Клипы приходят из разных выгрузок: у героя (GG_FULL_ANIM.glb) стойка aim,
   hit и death написаны в другой вертикальной привязке, чем Idle/Running (корень
   на высоте покоя скелета, а не стойки), — без поправки модель в них висит или
   тонет на ~0.8 м, а Running и Run_To_Stop «плывут» над полом. Поэтому после
   перенацеливания каждый клип ставится нижней точкой своего первого кадра
   ровно на пол (FLOOR_Y): вертикальный трек корня hips сдвигается на столько,
   сколько не хватает до полу (Box3 по скиннед-мешам в текущей позе — тот же
   замер, что в loadFBXCharacter). Остальные кадры клипа сохраняют собственный
   вертикальный ход (бег подпрыгивает, стоп опускается). Шаблон после замера
   возвращается в покой: его клонируют герой, спутник и NPC. */
/* Some legacy chair clips have practically no pelvis displacement: their
   feet rise/fall ~0.5 m during the transition. Keep the original rotations
   but derive the missing vertical root motion from the actual toe contact. */
export function stabilizeSeatFootContact(model,clip,track,root,profile){
  if(!['peace_sit_in','peace_sit_out'].includes(clip.name)||!track||!Number.isFinite(root.upScale)||Math.abs(root.upScale)<1e-9)return;
  const toes=['lefttoebase','righttoebase'].map(n=>profile.joints.get(n)).filter(Boolean);
  if(toes.length!==2||track.times.length<2)return;
  const m=new THREE.AnimationMixer(model),a=m.clipAction(clip).setLoop(THREE.LoopOnce,1);
  a.clampWhenFinished=true;a.play();
  const ys=[],point=new THREE.Vector3();
  for(const t of track.times){
    m.setTime(Math.min(t,Math.max(0,clip.duration-1e-5)));model.updateMatrixWorld(true);
    ys.push(Math.min(...toes.map(n=>n.getWorldPosition(point).y)));
  }
  m.stopAllAction();
  const first=ys[0];
  for(let i=0;i<ys.length;i++)if(Number.isFinite(ys[i]))track.values[i*3+root.up]+=(first-ys[i])/root.upScale;
}

// Horizon's independently fitted legs follow the authored stride, but the
// rifle-run boot sole was measured 8.5cm below floor mid-cycle after the
// ordinary first-frame grounding. Clamp only the visual vertical root when
// the actual skinned sole crosses the floor. No gait timing or rotations.
function stabilizeHorizonGaitFloor(model,clip,track,root){
  for(const _ of gaitSamples(model,clip,track,root)){ /* synchronous first use */ }
}
function* gaitSamples(model,clip,track,root,isolated=false){
  if(!['walk','run','run_anim2','rifle_walk','rifle_run'].includes(clip.name)||!track||!(clip.duration>0))return;
  // Only the deferred path is resumable. Keep the sampled pose out of the
  // shared template; geometry and material references remain shared.
  if(isolated)model=cloneSkinned(model);
  const count=Math.max(9,Math.min(25,Math.ceil(clip.duration*18)+1));
  const mixer=new THREE.AnimationMixer(model),action=mixer.clipAction(clip).setLoop(THREE.LoopOnce,1);
  action.clampWhenFinished=true;action.play();const lifts=[];
  for(let i=0;i<count;i++){
    mixer.setTime(Math.min(clip.duration-1e-5,clip.duration*i/(count-1)));model.updateMatrixWorld(true);
    model.traverse(c=>{if(c.isSkinnedMesh)computeSkinnedBounds(c);});
    const y=new THREE.Box3().setFromObject(model).min.y;
    lifts.push(Number.isFinite(y)?Math.min(.15,Math.max(0,FLOOR_Y+.002-y)):0);
    if(isolated && i+1<count)yield;
  }
  mixer.stopAllAction();
  for(let i=0;i<track.times.length;i++){
    const x=clamp(track.times[i]/clip.duration,0,1)*(count-1),j=Math.min(count-2,Math.floor(x));
    const rise=THREE.MathUtils.lerp(lifts[j],lifts[j+1],x-j);
    track.values[i*3+root.up]+=rise/root.upScale;
  }
}
function* deferredGuardFloor(tpl,clip,root) {
  groundClips(tpl,[{clip}],root,false);
  if(!root || !Number.isFinite(root.upScale) || Math.abs(root.upScale)<1e-9)return;
  yield* gaitSamples(tpl.model,clip,hipsPosTrack(clip),root,true);
}
function groundClips(tpl, rig, root, horizonGait=false) {
  if (!root || !rig.length) return;
  if (!Number.isFinite(root.upScale) || Math.abs(root.upScale) < 1e-9) return;
  const model = tpl.model;
  const saved = [];
  model.traverse(n => saved.push({ n: n, p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() }));
  const restore = (sync = true) => {
    for (const it of saved) { it.n.position.copy(it.p); it.n.quaternion.copy(it.q); it.n.scale.copy(it.s); }
    if (sync) model.updateMatrixWorld(true);
  };
  for (const { clip } of rig) {
    const track = hipsPosTrack(clip);
    if (!track) continue;
    // Mixer writes local TRS; its following explicit world sync covers the restored pose.
    restore(false);
    const mixer = new THREE.AnimationMixer(model);
    const action = mixer.clipAction(clip);
    action.reset(); action.play(); action.paused = true;   /* кадр 0 (t = 0) */
    mixer.update(0);
    model.updateMatrixWorld(true);
    model.traverse(c => { if (c.isSkinnedMesh) computeSkinnedBounds(c); });
    const box = new THREE.Box3().setFromObject(model);
    mixer.stopAllAction();
    if (!Number.isFinite(box.min.y)) continue;
    const shift = (FLOOR_Y - box.min.y) / root.upScale;
    for (let i = root.up; i < track.values.length; i += 3) track.values[i] += shift;
    if(['peace_sit_in','peace_sit_out'].includes(clip.name)){restore(false);stabilizeSeatFootContact(model,clip,track,root,tpl.profile);}
    if(horizonGait){restore(false);stabilizeHorizonGaitFloor(model,clip,track,root);}
  }
  restore();
  // The private template is always restored to the same pose. Later jobs
  // restore its exact box instead of skinning all vertices a second time.
  tpl.restBoxes ??= new Map();
  model.traverse(c => {
    if(!c.isSkinnedMesh)return;
    const rest=tpl.restBoxes.get(c);
    if(rest)c.boundingBox.copy(rest);
    else {
      computeSkinnedBounds(c);
      tpl.restBoxes.set(c,c.boundingBox.clone());
    }
  });
}
// The new guard preview uses the same runtime turn and floor preparation.
// All older viewer paths remain unchanged.
export function finalizeHorizonPreviewClip(clip,model,profile,action){
 if(action==='turnLeft'||action==='turnRight')stripTurnYaw(clip,profile);
 const root=hipsRootOf({profile});
 groundClips({model,profile},[{clip}],root,true);
 return clip;
}
/* ── текстуры персонажа из data.js: model.texture (albedo) и PBR-карты ─────
   Модель со своей текстурой внутри файла (герой: GG_FULL_ANIM.glb, материал
   с baseColorTexture) приходит с материалом, у которого map уже есть, —
   поля data.js его не трогают, а без них applyModelTextures выходит сразу.
   Модель без материала (security.fbx: FBXLoader ставит серый
   MeshPhongMaterial) получает MeshStandardMaterial с картами: texture → map
   (sRGB), normal → normalMap, roughness → roughnessMap, metallic →
   metalnessMap. Множители roughness/metalness при картах — 1: значение берёт
   сама карта (каналы G и B, как в three). Текстура грузится один раз на url,
   ошибка загрузки — предупреждение в консоль, материал остаётся прежним. */
const TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap'];
const textureCache = new Map();   /* url → Promise<Texture> */

function characterTexture(url, srgb) {
  if (textureCache.has(url)) return textureCache.get(url);
  const p = new Promise((resolve, reject) => {
    new THREE.TextureLoader().load(url,
      tex => { if (srgb) tex.colorSpace = THREE.SRGBColorSpace; resolve(tex); },
      undefined, () => reject(new Error('текстура ' + url + ' не загрузилась')));
  });
  textureCache.set(url, p);
  return p;
}

function applyModelTextures(tpl, def) {
  const m = def.model || {};
  const urls = { map: m.texture, normalMap: m.normal, roughnessMap: m.roughness, metalnessMap: m.metallic };
  const keys = TEX_KEYS.filter(k => typeof urls[k] === 'string' && urls[k].trim() !== '');
  if (!keys.length) return Promise.resolve(tpl);
  /* карты — только в материалы без своей текстуры (материал героя не трогаем) */
  const meshes = [];
  tpl.model.traverse(n => {
    if (!n.isMesh || !n.material) return;
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    if (mats.some(mat => !mat.map)) meshes.push(n);
  });
  if (!meshes.length) return Promise.resolve(tpl);
  const jobs = keys.map(k => characterTexture(urls[k].trim(), k === 'map')
    .then(tex => ({ k: k, tex: tex }))
    .catch(err => { console.warn('[world/player] текстуры ' + def.id + ': ' + (err.message || err)); return null; }));
  return Promise.all(jobs).then(loaded => {
    const maps = {};
    for (const item of loaded) if (item) maps[item.k] = item.tex;
    if (!Object.keys(maps).length) return tpl;
    const replaced = new Map();
    const convert = old => {
      if (!old) return old;
      if (old.map || replaced.has(old)) return replaced.get(old) || old;
      const mat = new THREE.MeshStandardMaterial();
      mat.name = old.name || '';
      mat.side = THREE.DoubleSide;
      mat.vertexColors = old.vertexColors === true;
      mat.roughness = maps.roughnessMap ? 1 : MDEF.roughness;
      mat.metalness = maps.metalnessMap ? 1 : MDEF.metalness;
      mat.envMapIntensity = MDEF.envMapIntensity;
      if (old.transparent) { mat.transparent = true; mat.opacity = old.opacity; }
      if (!maps.map && old.color) mat.color.copy(old.color);
      for (const k of Object.keys(maps)) mat[k] = maps[k];
      mat.needsUpdate = true;
      replaced.set(old, mat);
      return mat;
    };
    for (const mesh of meshes) {
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(convert);
      else mesh.material = convert(mesh.material);
    }
    return tpl;
  }).catch(err => { console.warn('[world/player] текстуры ' + def.id + ': ' + (err.message || err)); return tpl; });
}

function clipLibrary(file, manager) {
  if (!clipCache.has(file)) {
    clipCache.set(file, loadCharacterSource(file, manager).then(({ group, animations }) => ({
      file, profile: inspectCharacterRig(group), first: animations[0],
      clips: new Map(animations.map(clip => [clip.name, clip]))
    })).catch(err => {
      clipCache.delete(file);
      console.warn('[world/player]', err.message);
      return null;
    }));
  }
  return clipCache.get(file);
}

// Старые записи anims[k] = файл или файл#имя имеют приоритет. Для нового
// совместимого рига достаточно model.url и clipLibrary без дублирования GLB.
async function characterAssets(def, manager, work, trace, staged) {
  const modelUrl = def.model.url;
  const order = {hero:def.id==='noa' && !work,priority:work?.priority};
  if (!templateCache.has(modelUrl)) {
    const fit=loaded=>{
      const start=trace && performance.now();
      const template=prepareTemplate(cloneSkinned(loaded.group), def);
      if(trace)modelLoadTrace.mark(trace,'template-fitted',{cpuMs:performance.now()-start});
      return template;
    };
    // Cache the whole operation, not an individual room's consumer. A new
    // visit may still need this template after the original actor retires.
    templateCache.set(modelUrl, loadCharacterSource(modelUrl, manager)
      .then(loaded => work ? characterPreparationQueue.run(()=>fit(loaded),order) : fit(loaded))
      .then(tpl => applyModelTextures(tpl, def))
      .then(tpl => { markGlbTemplate(tpl.model); return tpl; })
      .catch(err => { templateCache.delete(modelUrl); throw err; }));
  }
  const specs = new Map(Object.entries(def.anims || {}).map(([k, spec]) => [k, String(spec).trim().split('#')]));
  const library = def.clipLibrary || specs.get('idle')?.[0];
  if(def.npcCombatMotion&&library)specs.set('npcFullRun',[library,'run_anim2']);
  const files = new Set([...specs.values()].map(([file]) => file));
  if (library) files.add(library);
  const peacefulFile=def.peacefulAnimations ? PEACEFUL.library : (modelUrl.endsWith('GG_FULL_ANIM.glb')?modelUrl:(def.clipLibrary===PEACEFUL.library?def.clipLibrary:null));
  if(peacefulFile)files.add(peacefulFile);
  const template=templateCache.get(modelUrl);
  // Maps can be submitted while the shared motion library is still in flight.
  // The hero and the boot promise never wait on background NPC uploads.
  const ready=work ? template.then(async tpl=>{
    await stageCharacterMaps(tpl.model,work,detail=>modelLoadTrace?.mark(trace,'maps-staged',detail));
    return tpl;
  }) : template;
  const [tpl, ...sources] = await Promise.all([ready, ...Array.from(files, file => clipLibrary(file, manager))]);
  if(work && !work.live())return null;
  const key = JSON.stringify([def.anims, library, peacefulFile, !!def.npcCombatMotion]);
  tpl.rigs ??= new Map();
  if (tpl.rigs.has(key)) { if(modelLoadTrace)modelLoadTrace.event('character-rig-cache',{characterId:def.id,url:modelUrl}); return tpl.rigs.get(key); }
  const usable = new Map();
  for (const src of sources) {
    if (!src) continue;
    // Сохраняем только прежний путь отдельных авторских FBX → FBX.
    const legacy = /\.fbx$/i.test(src.file) && /\.fbx$/i.test(modelUrl) && !def.clipLibrary;
    if (src.file !== modelUrl && !legacy) {
      const { compatible, errors } = compareCharacterRigs(src.profile, tpl.profile);
      if (!compatible && !(src.file===peacefulFile && !src.profile.errors.length && !tpl.profile.errors.length)) {
        console.warn('[world/player]', def.id, src.file, 'mixamo41-v1:', errors[0]);
        continue;
      }
    }
    usable.set(src.file, src);
  }
  // One shared cached reference, never added as a required asset. If absent,
  // embedded clips keep their original behavior and can be retried on reload.
  const embeddedReference=library===modelUrl && modelUrl.endsWith('.glb') &&
    modelUrl!=='./assets/models/GG_FULL_ANIM.glb' && modelUrl!==PEACEFUL.library
    ? await clipLibrary(PEACEFUL.library,manager) : null;
  const queuedTrace=modelLoadTrace?.begin('character-rig-queue',{characterId:def.id,url:modelUrl});
  return characterPreparationQueue.run(()=>{
    if(work && !work.live())return null;
    if(queuedTrace)modelLoadTrace.mark(queuedTrace,'started');
    // Another request for this exact rig may have prepared it while we waited.
    if (tpl.rigs.has(key)) { if(modelLoadTrace)modelLoadTrace.event('character-rig-cache',{characterId:def.id,url:modelUrl}); return tpl.rigs.get(key); }
    const prepared=prepareRig(tpl,def,library,peacefulFile,specs,usable,embeddedReference,staged);
    if (usable.size === files.size) tpl.rigs.set(key, prepared);
    return prepared;
  },order);
}

// clipFor lives in the shared rig cache. Its lexical scope must never retain
// the requesting controller, the room group or the renderer.
function prepareRig(tpl,def,library,peacefulFile,specs,usable,embeddedReference,staged) {
  const modelUrl=def.model.url;
  const fittedNoah=isVerifiedNoahFittedRigUrl(modelUrl);
  const prepTrace=modelLoadTrace?.begin('character-rig-prepare',{characterId:def.id,url:modelUrl});
  const root = hipsRootOf(tpl);
  const horizon=isVerifiedHorizonGuardUrl(modelUrl);
  // Aliases (e.g. two roles for a shared run) point to the same clip.
  // A mixer must never receive an ungrounded clip, even when an action
  // starts immediately after attachment or on a cache hit in another room.
  const pending=tpl.pendingFloor ??= new Map();
  const rig = [], batch = [];
  const deferred=Symbol('resolved-source');
  function clipFor(name, batch = null) {
    const approved=peacefulFile && PEACEFUL.clips[name];
    const [file, id] = approved ? [peacefulFile,approved] : specs.get(name) || [library, MOTION.clips[name]];
    const src = usable.get(file);
    if (!src || (!id && !specs.has(name))) return null;
    const raw = id ? src.clips.get(id) : src.first;
    if (!raw?.duration) return null;
    const turn = name === 'turnLeft' || name === 'turnRight';
    const embeddedPose=src.file===modelUrl&&embeddedHumanoidPoseMode(modelUrl,name,raw,embeddedReference,tpl.profile);
    const fittedPose=embeddedPose||sharedHumanoidPoseMode(modelUrl,src.file,name,src.profile,tpl.profile);
    const cacheKey = raw.uuid + (turn ? ':inPlace' : '') + (fittedPose ? (embeddedPose?':embeddedPose:':':sharedPose:')+fittedPose : '');
    const defer=batch && staged && name!=='idle';
    // Horizon's preferred/fallback check needs all retargets validated now.
    // For the rest, resolve the authored source now and adapt it on demand.
    if(defer && !horizon && !tpl.clips.has(cacheKey)){
      if(!pending.has(cacheKey))pending.set(cacheKey,{name,run:()=>clipFor(name)});
      return deferred;
    }
    if(!defer){
      const job=pending.get(cacheKey);
      pending.delete(cacheKey);
      if(job?.samples)for(const _ of job.samples){ /* finish before mixer binding */ }
    }
    if (!tpl.clips.has(cacheKey)) {
      try {
        const adapted=(approved || fittedNoah) && src.file !== modelUrl && !compareCharacterRigs(src.profile,tpl.profile).compatible;
        let clip = fittedPose ? retargetSharedPoseClip(raw,tpl,embeddedPose?embeddedReference.profile:src.profile,root,fittedPose,!!embeddedPose) : adapted ? retargetClip(adaptPeacefulClip(raw,src.profile,tpl.profile,parents,normBone),tpl,tpl.profile,root,false) : retargetClip(raw.clone(), tpl, src.profile, root, src.file !== modelUrl);
        if((isVerifiedIndustrialNoahV2Url(modelUrl)||isVerifiedCivilianPrototype1Url(modelUrl))&&['sit','sitIn','sitOut'].includes(name))
          clip=createIndustrialRelaxedSeatClip(clip,tpl.model,tpl.profile);
        if((modelUrl==='./assets/models/characters/aegis_nova/aegis_nova.glb'||isVerifiedHorizonGuardUrl(modelUrl))&&['sit','sitIn','sitOut'].includes(name))
          clip=createIndustrialRelaxedSeatClip(clip,tpl.model,tpl.profile,{guardLap:true});
        if (turn) stripTurnYaw(clip, tpl.profile);
        if (defer) pending.set(cacheKey,{name,samples:deferredGuardFloor(tpl,clip,root)});
        else if (batch) batch.push({ clip });
        else groundClips(tpl, [{ clip }], root,horizon);
        tpl.clips.set(cacheKey, clip);
      } catch (e) {
        console.warn('[world/player]', def.id, name, e.message);
        tpl.clips.set(cacheKey, null);
      }
    }
    return tpl.clips.get(cacheKey);
  }
  for (const k of new Set(['idle', ...specs.keys()])) {
    const clip = clipFor(k, batch);
    if (clip) rig.push(clip===deferred ? {k} : {k,clip});
    else console.warn('[world/player]', def.id, 'missing:', k);
  }
  groundClips(tpl, batch, root,horizon);
  const prepared = { tpl, rig, clipFor };
  if(prepTrace)modelLoadTrace.mark(prepTrace,'rig-ready',{actionCount:rig.length,preparedClips:batch.length,deferredFloor:pending.size});
  return prepared;
}

// One clip or isolated gait sample per job. Never suspend a mutation of the
// shared template. Visible installations and hero work go first.
async function warmFloorClips(prepared,stale,trace) {
  const {tpl}=prepared;
  if(!tpl.pendingFloor.size || tpl.warmingFloor)return;
  tpl.warmingFloor=true;
  let count=0,peakMs=0,peakClip;
  try{
    while(tpl.pendingFloor.size && !stale()){
      await characterPreparationQueue.run(()=>{
        if(stale() || !tpl.pendingFloor.size)return;
        const [key,job]=tpl.pendingFloor.entries().next().value;
        const start=trace && performance.now();
        if(!job.samples || job.samples.next().done){
          tpl.pendingFloor.delete(key);
          job.run?.();
          count++;
        }
        if(trace){
          const cost=performance.now()-start;
          if(cost>peakMs){peakMs=cost;peakClip=job.name;}
        }
      },{priority:()=>-.5});
    }
    if(trace)modelLoadTrace.mark(trace,'floor-warm-end',{count,peakMs,peakClip,remaining:tpl.pendingFloor.size});
  }finally{tpl.warmingFloor=false;}
}

const moving = state => state === 'run' || state === 'walk';
const low = state => state === 'cover' || state === 'crouch';
const attacking = name => ['melee','meleeCrouch','fire','fireCrouch','aim','push'].includes(name);

// Только визуальные поправки. В начале следующего кадра сначала восстанавливаем
// исходную позу, даже если у клипа нет дорожки этой кости или время на паузе.
function poseOverlay(findBone, model) {
  const head = findBone('head'), arm = findBone('rightarm'), fore = findBone('rightforearm');
  const spine = findBone('spine'), hips = findBone('hips');
  const saved = new Map();
  function bend(node, axis, angle) {
    if (!node) return;
    if (!saved.has(node)) saved.set(node, node.quaternion.clone());
    node.rotation[axis] += angle;
  }
  const initialY = model.position.y;
  let time = 0;
  return {
    restore() {
      for (const [node, q] of saved) node.quaternion.copy(q);
      saved.clear();
      model.position.y = initialY;
    },
    apply(state, shot, dt) {
      time += dt;
      const p = shot ? Math.min(1, shot.elapsed / shot.duration) : 0;
      const pulse = Math.sin(Math.PI * p);
      const name = shot?.name || state;
      const amount = shot ? pulse : 1;
      if (name === 'work' || name === 'use' || name === 'carry') {
        bend(spine, 'x', MOTION.bend * amount);
        bend(arm, 'x', -MOTION.workReach * amount);
        bend(fore, 'x', -(MOTION.workReach + Math.sin(time * MOTION.workFrequency) * MOTION.bend) * amount);
      } else if (name === 'nod' || name === 'shake') {
        bend(head, name === 'nod' ? 'x' : 'y', Math.sin(p * Math.PI * 4) * MOTION.bend * pulse);
      } else if (name === 'wave') {
        bend(arm, 'z', -MOTION.lift * pulse);
        bend(fore, 'z', Math.cos(p * Math.PI * 4) * MOTION.bend * pulse);
      } else if (name.startsWith('turn')) {
        bend(spine, 'y', (name === 'turnLeft' ? -1 : 1) * MOTION.turn * pulse);
      } else if (name.startsWith('death') || name === 'revive') {
        const t = name === 'revive' ? 1 - p : p;
        bend(hips, 'x', MOTION.fall * t);
        model.position.y -= MOTION.fallDrop * t;
      } else if (name === 'sit' || low(name)) {
        model.position.y -= (name === 'sit' ? MOTION.sitDrop : MOTION.crouchDrop) * amount;
        bend(spine, 'x', MOTION.bend * amount);
      } else if (name.startsWith('hit')) bend(spine, 'x', -MOTION.bend * pulse);
      else if (attacking(name) || name === 'grenade') bend(arm, 'x', -MOTION.lift * amount);
    }
  };
}

// Noah V2 only: the existing short hit is a standing clip. Its small authored
// torso/head rotation delta is usable, but its standing leg/arm pose is not.
// Apply that short motion to the active low base without stretching time or
// replacing the supported stance. Other models use their original actions.
export function briefNoahCrouchBase(def,name,pose){
  return name==='hitCrouch' && (isVerifiedNoahFittedRigUrl(def?.model?.url)||isVerifiedCivilianPrototype1Url(def?.model?.url)) &&
    def?.anims?.hitCrouch==='./assets/models/GG_CLIPS_ONLY.glb#hit'
    ? (pose==='cover'?'cover':'crouch') : null;
}
export function createBriefNoahCrouchReaction(base,hit){
  if(!base||!hit||!['cover','crouch'].includes(base.name)||hit.name!=='hit'||
    !(hit.duration>.14&&hit.duration<.19)||base.duration<hit.duration)return null;
  const torso=new Set(['spine','spine1','spine2','neck','head']);
  const source=new Map(hit.tracks.filter(t=>t.name.endsWith('.quaternion')).map(t=>[normBone(t.name.split('.')[0]),t]));
  let changed=0;
  const tracks=base.tracks.map(track=>{
    const name=normBone(track.name.split('.')[0]),donor=torso.has(name)&&track.name.endsWith('.quaternion')&&source.get(name);
    if(!donor)return track.clone();
    const a=track.createInterpolant(),b=donor.createInterpolant(),zero=new THREE.Quaternion().fromArray(b.evaluate(0)).normalize().invert();
    const q=new THREE.Quaternion(),d=new THREE.Quaternion(),values=[];
    const times=Array.from(donor.times).filter(t=>t>=0&&t<=hit.duration);
    if(times[0]!==0)times.unshift(0);if(times.at(-1)<hit.duration)times.push(hit.duration);
    for(const t of times){q.fromArray(a.evaluate(t)).normalize();d.copy(zero).multiply(new THREE.Quaternion().fromArray(b.evaluate(t)).normalize());q.multiply(d).normalize();values.push(...q.toArray());}
    changed++;return new THREE.QuaternionKeyframeTrack(track.name,times,values);
  });
  return changed===torso.size?new THREE.AnimationClip('noah_v2_brief_'+base.name+'_hit',hit.duration,tracks):null;
}

function installMotion(ctl, findBone, clipFor, procedural) {
  const model = ctl.model;
  const sockets = createCharacterSockets({ findBone, model, def: ctl.def });
  const mixer = ctl.mixer = clipFor ? new THREE.AnimationMixer(model) : null;
  const overlay = poseOverlay(findBone, model);
  const actions = new Map();
  function action(name) {
    if (!actions.has(name)) {
      let clip = name==='npcRifleRun' ? composeNpcRifleRun(clipFor?.('npcFullRun'),clipFor?.('aim'),THREE) :
        name==='heroRifleRun' ? composeNpcRifleRun(clipFor?.('run'),clipFor?.('aim'),THREE,'hero_rifle_full_stride') : clipFor?.(name);
      if(name==='npcFullRun'&&!hasNpcStride(clip))clip=null;
      actions.set(name, clip ? mixer.clipAction(clip) : null);
    }
    return actions.get(name);
  }
  let active = null, state = 'idle', shot = null, simulated = false, shotSerial=0;
  let stance = ctl.stance || (ctl.def.weapon ? 'rifle' : 'unarmed');
  if (ctl.equipment) stance = sockets.setEquipment(...ctl.equipment);
  function play(next, once, speed = 1, reverse = false) {
    if (!next) return;
    const prior = active;
    next.reset().setEffectiveWeight(1).setEffectiveTimeScale(reverse ? -speed : speed);
    if (reverse) next.time = next.getClip().duration;
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
    next.clampWhenFinished = once;
    if (prior && prior !== next) prior.crossFadeTo(next, once ? CLIP_FADE : MOTION.transitionSeconds, false);
    active = next.play();
  }
  function hands() {
    sockets.setCombat(ctl.combatOn || attacking(shot?.name));
    sockets.setCarried(shot?.itemId || ctl.carried);
  }
  function loop() {
    if (shot) return;
    const pose = ctl.locomotion;
    state = pose;
    if (pose === 'idle' && ctl.combatOn && stance !== 'unarmed') {
      // Прежняя боевая стойка вооружённого: авторский aim, отдельно заданные
      // стойки пистолета/мили имеют приоритет. Старый NPC с авторским GLB
      // сохраняет stance rifle благодаря syncWeapon; реально безоружный — idle.
      const special = stance === 'pistol' || stance === 'melee' ? stance + '_idle' : null;
      state = special && ctl.def.anims?.[special] && action(special) ? special : 'aim';
    }
    let next = action(state);
    if (state === 'aim' && !next) { state = 'idle'; next = action('idle'); }
    if(state==='run'&&ctl.def.npcCombatMotion){
      const full=action('npcFullRun');
      if(ctl.combatOn&&stance==='rifle')next=action('npcRifleRun')||action('rifleRun')||next;
      else if(full)next=full;
    }else if (ctl.combatOn && stance === 'rifle') {
      if (state === 'run') next = (usesVerifiedHeroRifleRun(ctl) ? action('heroRifleRun') : null) || action('rifleRun') || next;
      if (state === 'walk') next = action('rifleWalk') || next;
    }
    if(ctl.def.npcCombatMotion&&ctl.combatOn&&stance==='rifle'&&state==='walk')next=action('rifleWalk')||next;
    if (state === 'walk' && !next) next = action('run');
    if (low(state) && !next) next = action(state === 'cover' ? 'crouch' : 'cover');
    simulated = !next;
    next ||= action('idle');
    if (next && (next !== active || next.clampWhenFinished)) play(next, false);
    hands();
  }
  function act(raw, options = {}) {
    const o = options || {};
    const name = raw === 'turn' ? (o.direction < 0 ? 'turnLeft' : 'turnRight') : raw;
    if (!name || name === 'idle' || (shot?.hold && name !== 'revive')) return 0;
    if ((name === 'revive' && !shot?.hold) || (name.startsWith('turn') && (shot || moving(ctl.locomotion)))) return 0;
    const dying = name.startsWith('death');
    const revive = name === 'revive';
    let next = revive ? shot.action : action(name);
    const reactionBase=briefNoahCrouchBase(ctl.def,name,ctl.locomotion);
    if(reactionBase&&next&&mixer){
      const key='noahV2BriefHit:'+reactionBase;
      if(!actions.has(key)){
        const clip=createBriefNoahCrouchReaction(clipFor?.(reactionBase),next.getClip());
        actions.set(key,clip?mixer.clipAction(clip):null);
      }
      next=actions.get(key)||next;
    }
    if (!next && dying) next = action('death');
    if (!next && name.endsWith('Crouch')) next = action(name.slice(0, -6));
    const gesture = ['wave','nod','shake'].includes(name);
    const turn = name.startsWith('turn');
    const duration = revive ? MOTION.reviveSeconds : turn ? MOTION.turnSeconds :
      next?.getClip().duration || (dying ? MOTION.fallSeconds : gesture ? MOTION.gestureSeconds :
        ['use','work','sit'].includes(name) ? MOTION.useSeconds : MOTION.reactionSeconds);
    if (!next && !dying && !revive && !gesture && !turn && !attacking(name)
      && !['work','use','sit','hit','hitCrouch','grenade'].includes(name)) return 0;
    const speed = Number.isFinite(o.speed) && o.speed > 0 ? o.speed : 1;
    // Мили-клип должен укладываться в шаг боя, а не догонять уже
    // отыгранную атаку. Не меняем расчёт ОД, урона или темп хода.
    const isMelee = name === 'melee' || name === 'meleeCrouch' || name === 'push';
    const authoredLimit = isMelee ? Math.min(duration, MOTION.meleeSeconds || .42) : duration;
    const limit = Number.isFinite(o.seconds) && o.seconds > 0 ? o.seconds : authoredLimit / speed;
    shot = { name, action: next, hold: dying || !!o.hold, elapsed: 0, duration: limit, itemId: o.itemId, serial:++shotSerial };
    if (next) play(next, true, isMelee ? next.getClip().duration / limit : speed * next.getClip().duration / duration, revive);
    else if (active?.clampWhenFinished) play(action('idle'), false);
    hands();
    return limit / ctl.playbackRate;
  }
  const impl = {
    sockets, act,
    hasMotion(name) { return !!action(name); },
    get state() { return shot?.name || state; },
    get shotToken(){return shot?.serial??null;},
    get shotProgress(){return shot&&shot.duration>0?Math.min(1,Math.max(0,shot.elapsed/shot.duration)):null;},
    get clipDuration() { return active?.getClip()?.duration || 0; },
    gesture(name) {
      if ((!shot || shot.name === 'stop' || shot.name.startsWith('turn')) && !moving(ctl.locomotion)) act(name);
    },
    setStance(value) { if (stance !== value) { stance = value; loop(); } else if(isVerifiedHeroRunRig(ctl)&&ctl.locomotion==='run')loop(); },
    setCombat() { hands(); loop(); },
    setLocomotion(previous) {
      const pose = ctl.locomotion;
      if (shot?.hold || shot?.name.startsWith('hit') || shot?.name === 'revive') return;
      const seatTransition=['sitIn','sitToType','typeToSit','sitOut'].includes(shot?.name);
      if(seatTransition)return;
      if(shot&&!moving(pose)&&!['sit','typing','sitTalk'].includes(previous))return;
      if (moving(pose)) shot = null;
      if (previous === 'typing' && pose !== 'typing' && act('typeToSit')) return;
      if (previous === 'sit' && pose !== 'typing' && act('sitOut')) return;
      if (pose === 'typing') {
        if (previous === 'sit' && act('sitToType')) return;
        if (act('sitIn')) return;
      }
      if (pose === 'sit' && act('sitIn')) return;
      // В бою у авторских cover/crouch своя поза рук с оружием.
      // Старый контроллер плавно переходил прямо между этими позами и aim;
      // общие crouchIn/Out имеют другие исходные/конечные положения кистей.
      // Не проигрываем несовместимый переход поверх винтовочной стойки.
      if (!ctl.combatOn) {
        if (!low(previous) && low(pose) && act('crouchIn')) return;
        if (low(previous) && pose === 'idle' && act('crouchOut')) return;
      }
      if (previous === 'run' && pose === 'idle' && act('stop')) return;
      loop();
    },
    reset() { shot = null; loop(); },
    update(dt, ctx = {}) {
      const step = dt * ctl.playbackRate * (Number.isFinite(ctx.anim) ? Math.max(0, ctx.anim) : 1);
      sockets.restorePose();
      overlay.restore();
      if (active && !shot && moving(state)) {
        const npcFullStride=ctl.def.npcCombatMotion&&state==='run'&&
          (active===action('npcFullRun')||active===action('npcRifleRun'));
        const heroFullStride=state==='run'&&usesVerifiedHeroRifleRun(ctl)&&active===action('heroRifleRun');
        const rate=(npcFullStride||heroFullStride)?npcRunTimeScale(ctx.speed,active.getClip().duration,ctl.def.model?.height,ctl.playbackRate):
          Number.isFinite(ctx.speed) ? clamp(ctx.speed / M.run, MOTION.minRunRate, MOTION.maxRunRate) : 1;
        active.setEffectiveTimeScale(state === 'run' ? rate : active === action('run') ? MOTION.walkRate : 1);
      }
      mixer?.update(step);
      procedural?.update(step, shot ? 'idle' : state);
      if (shot) {
        shot.elapsed += step;
        if (!shot.hold && shot.elapsed >= shot.duration) {
          const ended=shot.name;shot=null;
          if (ended==='sitIn' && ctl.locomotion==='typing' && act('sitToType')) { /* typing follows sit */ }
          else if(ended==='sitIn' && ctl.locomotion!=='sit' && ctl.locomotion!=='typing' && act('sitOut')) { /* interrupted sit */ }
          else if(ended==='sitToType' && ctl.locomotion!=='typing' && act('typeToSit')) { /* interrupted typing */ }
          else if(ended==='typeToSit' && ctl.locomotion==='typing' && act('sitToType')) { /* resume from the completed seat pose */ }
          else if(ended==='typeToSit' && ctl.locomotion!=='sit' && ctl.locomotion!=='typing' && act('sitOut')) { /* stand before moving */ }
          else loop();
        }
      }
      if (shot ? !shot.action : simulated) overlay.apply(state, shot, step);
      sockets.solvePose(impl.state);
    },
    dispose() {
      sockets.dispose();
      overlay.restore();
      mixer?.stopAllAction();
      mixer?.uncacheRoot(model);
      ctl.mixer = null;
    }
  };
  ctl.impl = impl;
  loop();
  mixer?.update(0);
  if (ctl.held) act(...ctl.held);
}

function loadFBXCharacter(ctl, def, onProgress) {
  const trace=modelLoadTrace?.begin('character-load',{characterId:def.id,url:def.model?.url});
  const manager = new THREE.LoadingManager();
  if (def.model?.texture) manager.setURLModifier(u => /\.(png|jpe?g|tga)$/i.test(u) ? def.model.texture : u);
  if (onProgress) manager.onProgress = (u, l, t) => onProgress(l / Math.max(t, 1));
  /* Номер загрузки модели у контроллера: смена облика (setLook) начинает
     новую загрузку и делает прежнюю ненужной. Её результат — модель,
     процедурная подмена, предупреждение и onReady — отбрасывается по stale():
     иначе старая модель легла бы в узел поверх новой (или вместо неё). */
  const token = ctl.loadToken = (Number.isFinite(ctl.loadToken) ? ctl.loadToken : 0) + 1;
  const modelLoad=beginCharacterModelLoad(ctl);
  const owner=ctl.characterWork;
  const staged=!!owner || ctl.stageFloor;
  const stale = () => token !== ctl.loadToken || (owner && !owner.live());
  const work=owner && {...owner,live:()=>!stale()};
  let settled = false;
  let temporaryDeck;
  const fallback = (status='failed') => {
    if (stale()) return;
    const h = proceduralHumanoid(def.tint);
    ctl.root.add(h.group); ctl.model = h.group;
    installMotion(ctl, h.findBone, null, h);
    ctl.ready = true;
    ctl.contact.visible = true; ctl.kind = 'humanoid';
    if(trace)modelLoadTrace.attach(trace,h.group,true);
    modelLoad.status=status;
    ctl.onReady?.(true);
  };
  const watchdog = ctl.watchdog = setTimeout(() => {
    if (settled || stale()) return;
    // На палубе запуск не ждёт медленный FBX. После загрузки сменим
    // только временный манекен, без повторного onReady и перезапуска игры.
    temporaryDeck = deckOf(ctl.root);
    settled = true;
    console.warn('[world/player] FBX ' + def.id + ': загрузка не уложилась в '
      + MATS.loading.watchdogMs + ' мс — процедурная замена');
    fallback('provisional');
  }, MATS.loading.watchdogMs);
  const loadPreferred=async()=>{
    if(!isVerifiedHorizonGuardUrl(def.model?.url)||def.id!=='guard_officer')return characterAssets(def,manager,work,trace,staged);
    try{
      const prepared=await characterAssets(def,manager,work,trace,staged);
      if(stale())return null;
      if(!Object.keys(def.anims||{}).every(k=>prepared.rig.some(action=>action.k===k)))throw Error('Horizon guard shared clips incomplete');
      return prepared;
    }catch(err){
      if(stale())throw err;
      console.warn('[world/player] Horizon guard: original Aegis fallback',err.message||err);
      if(trace)modelLoadTrace.mark(trace,'preferred-fallback',{fallbackUrl:PREVIOUS_AEGIS_GUARD.model.url});
      return characterAssets({...PREVIOUS_AEGIS_GUARD,id:def.id,name:def.name,role:def.role},manager,work,trace,staged);
    }
  };
  modelLoad.promise=loadPreferred().then(prepared => {
    if(stale()){
      modelLoad.status='retired';
      if(trace)modelLoadTrace.mark(trace,'retired');
      return;
    }
    const {tpl,rig}=prepared;
    if(trace)modelLoadTrace.mark(trace,'character-assets-ready',{actionCount:rig.length});
    const queuedAt=trace && performance.now();
    const install=()=>installPrepared(prepared,queuedAt);
    return publishCharacter(work,tpl.model,install);
  }).catch(failed);

  function installPrepared(prepared,queuedAt) {
    const {tpl,rig,clipFor}=prepared;
    // A look change, watchdog or scene transition may intervene during yield.
    if (stale()) {
      modelLoad.status='retired';
      if(trace)modelLoadTrace.mark(trace,'retired');
      return false;
    }
    const started=trace && performance.now();
    clearTimeout(watchdog);
    if (settled && (!temporaryDeck || temporaryDeck !== deckOf(ctl.root))) { modelLoad.status='failed'; return false; }
    settled = true;
    if (!rig.some(action => action.k === 'idle')) {
      if (!temporaryDeck) fallback(); else modelLoad.status='failed';
      return false;
    }
    const model = cloneSkinned(tpl.model);
    const fit = (def.model.height || tpl.height) / tpl.height;
    if (Math.abs(fit - 1) > 1e-3) { model.scale.multiplyScalar(fit); model.updateMatrixWorld(true); }
    if (temporaryDeck) {
      ctl.impl?.dispose();
      ctl.root.remove(ctl.model);
      disposeModel(ctl.model);
      temporaryDeck.shadowDirty = true;
    }
    ctl.root.add(model);
    ctl.model = model;
    const nodes = new Map();
    model.traverse(n => {
      if (n.name) nodes.set(n.name, n);
      if (n.isSkinnedMesh) deferSkinSphere(n);
    });
    const findBone = k => nodes.get(tpl.nodes.get(k));
    ctl.clips = rig.map(r => r.k);
    installMotion(ctl, findBone, clipFor);
    // Late arrivals can finish the suit here instead of all doing it in
    // the next animation tick. Early arrivals retain the lazy field path.
    const field=work && deckOf(ctl.root)?.field;
    if(field)fitSuit(ctl,field);
    ctl.kind = 'fbx'; ctl.ready = true; ctl.contact.visible = true;
    modelLoad.status='ready';
    const submitted=!!(field && work.warm?.(model));
    if(trace)modelLoadTrace.mark(trace,'character-installed',{queueMs:started-queuedAt,cpuMs:performance.now()-started,
      priority:work?.priority(),suit:!!field,shaderSubmitted:submitted});
    if(trace)modelLoadTrace.attach(trace,model);
    if (!temporaryDeck) ctl.onReady?.(false);
    if(tpl.pendingFloor.size)warmFloorClips(prepared,stale,trace).catch(error=>console.warn('[world/player] floor warmup',error));
  }
  function failed(err) {
    if(trace)modelLoadTrace.mark(trace,'failed');
    if (stale()) { modelLoad.status='retired'; return; }
    console.warn('[world/player] FBX ' + def.id + ':', err.message || err);
    clearTimeout(watchdog);
    if (ctl.ready) { modelLoad.status='failed'; return; }
    settled = true;
    if (ctl.model) {
      ctl.impl?.dispose();
      ctl.root.remove(ctl.model);
      disposeModel(ctl.model);
    }
    fallback();
  }
}

/* Контакт с палубой в координатах персонажа, ниже кольца и боевой разметки.
   Общая карта пропсов остаётся в кеше, материал и плоскость снимает disposeModel. */
function createContact(root) {
  const { widthM, depthM, liftM, opacity } = CONFIG.characterContact;
  const material = propBlobMaterial().clone();
  material.opacity = opacity;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(widthM, depthM), material);
  mesh.name = 'character-contact';
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = liftM;
  mesh.renderOrder = -1;
  mesh.visible = false;
  mesh.raycast = () => {};
  mesh.boundingBox = new THREE.Box3(); // декаль не расширяет габариты персонажа
  root.add(mesh);
  return mesh;
}

/* Кольцо — знак управляемого героя. При переключении группы
   его гасят у спутника и зажигают у нового активного (createPlayer.setMark). */
function footMarks(root) {
  const ring = new THREE.Mesh(new THREE.RingGeometry(.55, .66, 32), basicMat('playerRing'));
  ring.name = 'markRing';
  ring.rotation.x = -Math.PI / 2; ring.position.y = .012; root.add(ring);
  return { ring };
}

/* Герой: модель персонажа из data.js (CHARACTERS.noa — Ноа Меррик) + кольцо и
   мягкая тень под ногами.
   Кольцо и тень — свои материалы, модель приходит из assets/models.
   opts.def — персонаж из CHARACTERS (группа строит этим же конструктором:
   у активного и у спутников одна механика — жесты, idle/run/stop);
   opts.marks === false — без кольца героя (спутник не управляется игроком). */
export function createPlayer(opts = {}) {
  const def = opts.def || CHARACTERS.noa;
  const ctl = { def, root: new THREE.Group(), ready: false, kind: def.kind, impl: null, marks: null,
    combatOn: false,
    /* модель в узле (снимается при смене облика) и id надетого облика
       (LOOKS, null — базовый): по нему движок не пересоздаёт модель без нужды */
    model: null, lookId: null,
    onReady: opts.onReady, characterWork:opts.characterWork, stageFloor:opts.stageFloor===true,
    locomotion: 'idle', playbackRate: 1, carried: null, held: null,
    get motionState() { return this.impl?.state ?? this.locomotion; },
    get motionToken(){return this.impl?.shotToken??null;},
    get motionProgress(){return this.impl?.shotProgress??null;},
    setLocomotion(n) {
      if (n === this.locomotion || this.held) return;
      const previous = this.locomotion;
      this.locomotion = n;
      this.impl?.setLocomotion(previous);
    },
    setPlaybackRate(value) { this.playbackRate = Number.isFinite(value) && value > 0 ? value : 1; },
    setStance(value) { this.stance = value; this.impl?.setStance(value); },
    setCombat(on) {
      if (this.combatOn === (on === true)) return;
      this.combatOn = on === true;
      this.impl?.setCombat();
    },
    setEquipment(primary, secondary, slot = 'handR') {
      if (this.equipment && this.equipment[0] === primary && this.equipment[1] === secondary && this.equipment[2] === slot) return;
      this.equipment = [primary, secondary, slot];
      if (this.impl) this.setStance(this.impl.sockets.setEquipment(...this.equipment));
    },
    setCarried(id) { this.carried = id || null; this.impl?.sockets.setCarried(this.carried); },
    muzzleWorld() { return this.impl?.sockets.muzzleWorld() ?? null; },
    gripTargetWorld() { return this.impl?.sockets.gripTargetWorld() ?? null; },
    gripError() { return this.impl?.sockets.gripError() ?? null; },
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.loadToken++;
      if(this.modelLoad)this.modelLoad.status='retired';
      clearTimeout(this.watchdog);
      this.suit?.release();
      this.impl?.dispose();
      disposeModel(this.root);
      this.root.clear();
      delete this.root.userData.ctl;
      this.model = this.impl = null;
      this.onDispose?.();
      this.onDispose = this.onReady = null;
      this.ready = false;
    },
    setLook(def2, lookId) {
      if (this.disposed || typeof def2?.model?.url !== 'string') return false;
      clearTimeout(this.watchdog);
      this.suit?.release();
      this.impl?.dispose();
      if (this.model) {
        this.root.remove(this.model);
        disposeModel(this.model);
        this.model = null;
      }
      this.impl = null;
      this.ready = false;
      this.contact.visible = false;
      this.kind = def2.kind || this.kind;
      this.def = def2;
      this.lookId = typeof lookId === 'string' && lookId ? lookId : null;
      loadFBXCharacter(this, def2);
      return true;
    },
    gesture(t) { this.impl?.gesture?.(t); },
    act(name, opts) {
      if (name === 'revive') {
        this.held = null;
        this.locomotion = 'idle';
      } else if ((name?.startsWith('death') || opts?.hold) && !this.held) {
        this.held = [name, opts];
      }
      return this.impl?.act(name, opts) ?? 0;
    },
    reset() {
      this.combatOn = false;
      this.held = this.carried = null;
      this.locomotion = 'idle';
      this.playbackRate = 1;
      this.impl?.reset();
    },
    setMark(on) { if (this.marks) this.marks.ring.visible = !!on; },
    update(dt, ctx) {
      this.impl?.update?.(dt, ctx);
      if (this.kind !== 'fbx' || !this.ready) return;
      // Поле света появляется после готовности геометрии. Кости ног
      // читаем уже в позе текущего кадра, включая шаг спутника и NPC.
      if (!this.suit) {
        const field = deckOf(this.root)?.field;
        if (field) fitSuit(this, field);
      }
      this.suit?.soles?.update();
    } };
  ctl.contact = createContact(ctl.root);
  loadFBXCharacter(ctl, def, opts.onProgress);
  if (def.spawn) { ctl.root.position.set(def.spawn.x, 0, def.spawn.z); ctl.root.rotation.y = def.spawn.facing || 0; }
  ctl.marks = opts.marks === false ? null : footMarks(ctl.root);
  ctl.root.userData.ctl = ctl;   /* отладка/проверка: ctl узла из консоли */
  return ctl;
}

/* ── второй герой (?coop) ─────────────────────────────────────────────────
   Полноценная копия героя: модель клонируется из того же шаблона, что у
   героя (cloneSkinned → SkinnedMesh со своим Skeleton), клипы idle/run — те же
   FBX, что у героя, дорожки перенацелены на кости шаблона. У копии свой
   AnimationMixer: позу ей задаёт сеть, анимацию — флаг moving из пакета позы.
   Скелет копируется, поэтому копия не замирает в T-позе.
   opts.marks === false — без кольца под ногами: тем же
   createPartner строит NPC (src/world/builder.js), а кольцо фокуса — знак
   управляемого героя, не персонажа. */
export function createPartner(opts = {}) {
  return createPlayer({ ...opts, def: CHARACTERS.noa });
}

/* ══════════════════════════════════════════════════════════════════════════
   src/world/player.js · герой в кадре: модель, скелет, анимации, жесты.
   Перенесено из старого мира (src/world.js) без изменения поведения: шаблон
   модели и клипы грузятся один раз на url, персонаж получает клон скелета,
   клипы перенацеливаются на имена костей шаблона. Модели и клипы (.glb/.fbx)
   живут в assets/models: у героя один GLB со всеми клипами (anims — «файл#имя»),
   числа — в materials.json и config.json (movement).
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
/* слияние геометрий — тот же модуль, что у комнаты (fabrics/merge.js) */
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, CHARACTERS } from '../data.js';
/* файл модели грузит одна точка на все форматы (fabrics/model.js: .glb —
   GLTFLoader, .fbx — FBXLoader); кеш — по url внутри неё */
import { loadModel } from './fabrics/model.js';
/* код модели винтовки (CHARACTERS.*.weapon → assets/props-code) собирает та же
   фабрика, что и объекты комнаты: текст кода приходит по /__code. Модель
   оружия может быть и файлом .glb — её грузит loadModel выше */
import { createFromCode } from './fabrics/jscode.js';
/* клон скелетной модели — общий для героя и объектов комнаты: ./skinned.js
   (у копии свой скелет и кости, geometry/material общие с шаблоном) */
import { cloneSkinned } from './skinned.js';
import { disposeModel, markGlbTemplate, markShared, propBlobMaterial } from './fabrics/materials.js';
import MATS from '../../assets/data/materials.json' with { type: 'json' };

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
/* винтовка в руке (CHARACTERS.*.weapon): кость и посадка — materials.json →
   weaponAttach (общая) и weaponAttach.byFile (своя на файл оружия); подгонка
   по кадру правится там, своих чисел в коде нет */
const WA = MATS.weaponAttach && typeof MATS.weaponAttach === 'object' ? MATS.weaponAttach : {};
const WA_BONE = typeof WA.bone === 'string' && WA.bone.trim() !== '' ? WA.bone.trim() : 'righthand';
const WA_SCALE = Number.isFinite(WA.scale) && WA.scale > 0 ? WA.scale : 1;
const waVec3 = raw => {
  const a = Array.isArray(raw) ? raw : [];
  return [0, 1, 2].map(i => (Number.isFinite(a[i]) ? a[i] : 0));
};
const waScale = raw => (Number.isFinite(raw) && raw > 0 ? raw : WA_SCALE);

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
    /* последний жест побеждает; одновременных жестов нет: новый вызов
       перезаписывает текущий, начатый жест обрывается на середине */
    gesture(t) { gest = { type: t, t: 1 }; },
    update(dt, ctx) {
      const st = ctx.state || 'idle';
      phase += dt * (st === 'run' ? 10 : 2) * (Number.isFinite(ctx.anim) ? ctx.anim : 1);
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

/* ── модель персонажа: шаблон и клипы грузятся один раз на url ───────────
   Файл грузит fabrics/model.js (кеш по url внутри неё), здесь — шаблон после
   prepareTemplate (он меняет скелет: масштаб, низ на полу, имена костей) и
   клипы. THREE.Cache держит сырые файлы и текстуры: тот же url — один запрос. */
THREE.Cache.enabled = true;
const templateCache = new Map();   /* url -> Promise<{ model, nodes, height }> */
const clipCache = new Map();       /* url -> Promise<AnimationClip> */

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
  model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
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
  return { model, nodes, height };
}
/* ── корень (hips) клипа: вертикальная дельта от стойки ──────────────────
   В клипах Mixamo трек hips.position — абсолютная высота корня (в стойке
   1.135 м, в приседе 0.501 м; у героя те же величины в см), а скелет шаблона
   живёт в своих локальных координатах (покой hips в security.fbx — 0.209).
   Применить значение как есть нельзя — модель прыгнет на разницу высот.
   Поэтому корень берёт только вертикальную дельту от стойки (первый кадр
   idle): покой + (значение − стойка). Присед и укрытие опускают корень на
   столько, на сколько это сделано в клипе, а стойка остаётся как была.
   Горизонталь (root motion бега и падения) в клип не идёт: две горизонтальные
   оси остаются в покое скелета, узел двигает движок (движение, поворот,
   смерть). Какая ось вертикальная — зависит от скелета: у охранника (security.fbx)
   вверх смотрит Y, у героя (GG_FULL_ANIM2.glb, Armature повёрнут на 90° по X) —
   Z, а вперёд — Y. Поэтому ось берётся из матрицы родителя hips, а не задана
   жёстко: иначе бег героя ехал бы вперёд внутри узла (root motion в Y), а
   высота стояла бы в покое скелета и не следовала за клипом. */
function hipsPosTrack(clip) {
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'); if (dot < 1) continue;
    if (normBone(tr.name.slice(0, dot)) === 'hips' && tr.name.slice(dot) === '.position') return tr;
  }
  return null;
}
/* ── кадр скелета: мировая ориентация родителя корневой кости (hips) ───────
   Локальный поворот кости в клипе умножается на мир её родителя, поэтому
   цифры клипа лежат в системе координат СВОЕГО скелета. У героя
   (GG_FULL_ANIM2.glb) родитель hips — Armature, повёрнутый на 90° по X; у
   FBX-клипов охранника (security/aim.fbx и др.) родитель hips — корень файла
   без поворота. По этой ориентации retargetClip отличает клип чужого скелета
   (стойка охранника на скелете героя) и переносит позу на скелет шаблона.
   Кости hips нет — null (переносить нечего). */
function skeletonFrame(rootObj) {
  if (!rootObj || typeof rootObj.traverse !== 'function') return null;
  let hips = null;
  rootObj.traverse(n => { if (!hips && n.isBone && normBone(n.name) === 'hips') hips = n; });
  if (!hips || !hips.parent) return null;
  rootObj.updateMatrixWorld(true);
  return hips.parent.getWorldQuaternion(new THREE.Quaternion());
}
/* опорные числа корня: покой кости hips в шаблоне (в его локальных единицах),
   стойка — первый кадр трека hips.position у клипа idle, и вертикальная ось
   hips: какая локальная ось родителя смотрит вверх (up) и сколько мирового Y
   даёт её единица (upScale — по ней приземление клипов сдвигает корень).
   Нет кости или трека — null: тогда трек корня клипов пропускается, как раньше. */
function hipsRootOf(tpl, keys, cs) {
  const name = tpl.nodes ? tpl.nodes.get('hips') : null;
  const idle = keys.indexOf('idle');
  const stand = idle >= 0 && cs[idle] ? hipsPosTrack(cs[idle]) : null;
  let hipsNode = null;
  if (name) tpl.model.traverse(n => { if (!hipsNode && n.name === name) hipsNode = n; });
  if (!hipsNode || !stand) return null;
  tpl.model.updateMatrixWorld(true);
  const rest = [hipsNode.position.x, hipsNode.position.y, hipsNode.position.z];
  const standV = [stand.values[0], stand.values[1], stand.values[2]];
  const pm = hipsNode.parent ? hipsNode.parent.matrixWorld : hipsNode.matrixWorld;
  let up = 0, upScale = 0;
  for (let c = 0; c < 3; c++) {
    const wy = pm.elements[c * 4 + 1];
    if (Math.abs(wy) > Math.abs(upScale)) { up = c; upScale = wy; }
  }
  return { rest: rest, stand: standV, up: up, upScale: upScale };
}
/* имена дорожек клипа приводятся к скелету шаблона; клип клонируется на персонажа.
   Корень hips (hipsRootOf): в клип идёт только вертикальная дельта от стойки
   (ось root.up), две горизонтальные оси — покой скелета (root motion в клип не
   идёт). Опорных чисел нет (root === null) — трек корня пропускается, как раньше.

   ── клип чужого скелета (xfer) ───────────────────────────────────────────
   Герой в бою стоит в стойке охранника: aim — файл security/aim.fbx, снятый на
   скелете охранника (security.fbx). Скелеты Mixamo: имена и иерархия костей
   (hips → spine → … → hand, см. normBone) и мировая система (Y вверх) у обоих
   одни, поэтому поза целиком задана МИРОВОЙ ориентацией костей. Локальный
   поворот кости = мир родителя × лок, а родитель у всех костей ниже корня —
   та же самая кость, значит их дорожки переносятся как есть. Исключение —
   корень hips: мир его родителя у героя свой (Armature, повёрнут на 90° по X),
   поэтому поворот дорожки умножается слева на G = ownFrame⁻¹ × srcFrame
   (ownFrame — кадр шаблона, srcFrame — кадр файла клипа, skeletonFrame).
   Покой скелетов не нужен: поза — это мировые ориентации, а деформация меша
   идёт от своего покоя. Клипы своего скелета G единичный (xfer === null) —
   их дорожки не меняются. Корень hips.position чужого клипа — в единицах и
   осях своего файла: берётся только вертикальный ход от первого кадра (в
   метрах мира, оси через srcFrame), горизонталь — покой шаблона; абсолютная
   высота не важна — первый кадр ставится на пол в groundClips. */
function retargetClip(clip, nodes, def, root, xfer) {
  const ok = [];
  const foreign = xfer && xfer.turn ? xfer : null;
  const us = root && Number.isFinite(root.upScale) && Math.abs(root.upScale) > 1e-9 ? root.upScale : 0;
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'); if (dot < 1) continue;
    const k = normBone(tr.name.slice(0, dot)), prop = tr.name.slice(dot), target = nodes.get(k);
    if (!target) continue;
    if (foreign && k === 'hips' && prop === '.quaternion') {
      const v = tr.values, src = new THREE.Quaternion(), out = new THREE.Quaternion();
      for (let i = 0; i + 3 < v.length; i += 4) {
        src.fromArray(v, i); out.copy(foreign.turn).multiply(src);
        v[i] = out.x; v[i + 1] = out.y; v[i + 2] = out.z; v[i + 3] = out.w;
      }
    }
    if (k === 'hips' && prop === '.position') {
      if (!root) continue;
      const v = tr.values;
      if (foreign) {
        const w = new THREE.Vector3();
        const first = new THREE.Vector3(v[0], v[1], v[2]).applyQuaternion(foreign.frame);
        for (let i = 0; i + 2 < v.length; i += 3) {
          w.set(v[i], v[i + 1], v[i + 2]).applyQuaternion(foreign.frame);
          const d = us ? (w.y - first.y) / us : 0;
          for (let c = 0; c < 3; c++) v[i + c] = root.rest[c] + (c === root.up ? d : 0);
        }
      } else {
        for (let i = 0; i + 2 < v.length; i += 3) {
          for (let c = 0; c < 3; c++) {
            v[i + c] = c === root.up ? root.rest[c] + (v[i + c] - root.stand[c]) : root.rest[c];
          }
        }
      }
    }
    tr.name = target + prop; ok.push(tr);
  }
  clip.tracks = ok;
  if (!ok.length) throw new Error('клип не совпал со скелетом ' + def.id);
  return clip;
}
/* ── приземление клипов: нижняя точка первого кадра — на полу ─────────────
   Клипы приходят из разных выгрузок: у героя (GG_FULL_ANIM2.glb) стойка aim,
   hit и death написаны в другой вертикальной привязке, чем Idle/Running (корень
   на высоте покоя скелета, а не стойки), — без поправки модель в них висит или
   тонет на ~0.8 м, а Running и Run_To_Stop «плывут» над полом. Поэтому после
   перенацеливания каждый клип ставится нижней точкой своего первого кадра
   ровно на пол (FLOOR_Y): вертикальный трек корня hips сдвигается на столько,
   сколько не хватает до полу (Box3 по скиннед-мешам в текущей позе — тот же
   замер, что в loadFBXCharacter). Остальные кадры клипа сохраняют собственный
   вертикальный ход (бег подпрыгивает, стоп опускается). Шаблон после замера
   возвращается в покой: его клонируют герой, спутник и NPC. */
function groundClips(tpl, rig, root) {
  if (!root || !rig.length) return;
  if (!Number.isFinite(root.upScale) || Math.abs(root.upScale) < 1e-9) return;
  const model = tpl.model;
  const saved = [];
  model.traverse(n => saved.push({ n: n, p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() }));
  const restore = () => {
    for (const it of saved) { it.n.position.copy(it.p); it.n.quaternion.copy(it.q); it.n.scale.copy(it.s); }
    model.updateMatrixWorld(true);
  };
  for (const { clip } of rig) {
    const track = hipsPosTrack(clip);
    if (!track) continue;
    restore();
    const mixer = new THREE.AnimationMixer(model);
    const action = mixer.clipAction(clip);
    action.reset(); action.play(); action.paused = true;   /* кадр 0 (t = 0) */
    mixer.update(0);
    model.updateMatrixWorld(true);
    model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
    const box = new THREE.Box3().setFromObject(model);
    mixer.stopAllAction();
    if (!Number.isFinite(box.min.y)) continue;
    const shift = (FLOOR_Y - box.min.y) / root.upScale;
    for (let i = root.up; i < track.values.length; i += 3) track.values[i] += shift;
  }
  restore();
  model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
}
/* ── винтовка в руке: CHARACTERS.*.weapon — путь к модели оружия ──────────
   Два источника модели:
   • путь кончается на .glb/.gltf — файл грузит fabrics/model.js (loadModel,
     тот же путь, что у моделей персонажей). Шаблон в кэше общий на url (его
     делят и герой, и спутник), поэтому в кисть идёт КЛОН шаблона: геометрия
     и материалы общие, узел свой; меши клона сливаются по материалу в один
     меш на материал (mergeWeaponMeshes) — файл оружия это до 170 вызовов
     отрисовки на персонажа;
   • иначе — код в assets/props-code (weapon-rifle.js: createWeaponRifle), его
     собирает fabrics/jscode.js (createFromCode) по имени файла без папки и
     расширения — тем же путём, что объекты комнаты.
   Готовая модель садится дочерним узлом в кость кисти (materials.json →
   weaponAttach.bone, нормализованное имя как в tpl.nodes): дальше она едет
   вместе с рукой и анимациями. Посадка — materials.json → weaponAttach:
   position и rotation в системе координат кости (position — метры в мировом
   масштабе персонажа: локальное смещение делится на масштаб кости, иначе
   модель, подогнанная по росту из сантиметров, получила бы смещение в 100
   раз меньше), scale — множитель мирового размера. Масштаб кости
   компенсируется и у самой винтовки: она остаётся в своих метрах (0.85 м).
   У файла может быть своя посадка: weaponAttach.byFile[имя файла с
   расширением] — position/rotation/scale, которых там нет, берутся из общей.
   Вне боя оружия в руках нет: группа оружия по умолчанию скрыта (visible =
   false), показом управляет loadFBXCharacter (setCombat/reset) через
   onAttached: видимость ставится по текущему флагу боя, в том числе если
   оружие догрузилось уже после setCombat(true).
   Кость не найдена или модель не собралась — предупреждение в консоль,
   персонаж остаётся без винтовки. */
function weaponCodeOf(path) {
  const text = String(path || '').trim();
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  const file = text.slice(cut + 1);
  const dot = file.lastIndexOf('.');
  return dot < 0 ? file : file.slice(0, dot);
}

/* имя файла оружия без папки — ключ своей посадки в weaponAttach.byFile */
function weaponFileOf(path) {
  const text = String(path || '').trim();
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return text.slice(cut + 1);
}

/* посадка оружия этого файла: weaponAttach.byFile[файл] поверх общей.
   Поля нет ни в своей записи, ни в общей — по умолчанию (нули и WA_SCALE). */
function weaponAttachOf(path) {
  const by = WA.byFile && typeof WA.byFile === 'object' ? WA.byFile : {};
  const own = by[weaponFileOf(path)];
  const o = own && typeof own === 'object' ? own : {};
  return {
    position: waVec3(o.position !== undefined ? o.position : WA.position),
    rotation: waVec3(o.rotation !== undefined ? o.rotation : WA.rotation),
    scale: waScale(o.scale !== undefined ? o.scale : WA.scale)
  };
}

/* модель оружия из .glb — файлом, а не кодом */
const WEAPON_FILE = /\.(glb|gltf)$/i;

/* ── оружие из .glb: меши по материалу → один меш на материал ─────────────
   Файл оружия приходит набором отдельных мешей (ares_arx7_sty003.glb — 141,
   hardsci_fi_rifle_mk7.glb — 170): каждый меш — вызов отрисовки, а в кадре
   7 персонажей с оружием. Винтовка висит в кисти целиком и по частям не
   анимируется, поэтому её меши сливаются в один меш на материал
   (mergeGeometries): у ares_arx7 — 16 материалов, у hardsci —
   11. Слияние — до навешивания на кость, здесь.
   Поза меша относительно корня группы запекается в КОПИЮ геометрии
   (geometry.clone().applyMatrix4): геометрии и материалы общие с шаблоном в
   кэше loadModel, оригиналы трогать нельзя; слитый меш встаёт ребёнком нового
   корня с единичной позой и оказывается там же, где стояли части. Индекс
   разворачивается (toNonIndexed): внутри одного материала меши файла есть и
   индексированные, и нет, а mergeGeometries требует одинаковой индексации —
   иначе материал распался бы на два меша.
   Меш с массивом материалов идёт мимо слияния, но остаётся: та же геометрия
   с запечённой позой и тот же материал-массив. Скелетный меш, геометрия без
   атрибутов или mergeGeometries вернул null (разные наборы атрибутов) —
   фолбэк: возвращается исходная группа как есть, вид важнее числа вызовов. */
export function mergeWeaponMeshes(group) {
  if (!group || typeof group.traverse !== 'function') return group;
  group.updateMatrixWorld(true);
  /* поза относительно корня: сам корень получает посадку attachHandWeapon */
  const toRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const buckets = new Map();   /* материал → геометрии с запечённой позой */
  const singles = [];          /* массив материалов: не сливается, но остаётся */
  let bail = false;
  group.traverse(node => {
    if (bail || !node.isMesh) return;
    const geometry = node.geometry;
    if (node.isSkinnedMesh || !geometry || geometry.isBufferGeometry !== true
      || !geometry.attributes || !geometry.attributes.position) { bail = true; return; }
    const rel = new THREE.Matrix4().multiplyMatrices(toRoot, node.matrixWorld);
    const baked = geometry.clone().applyMatrix4(rel);
    const flat = baked.index ? baked.toNonIndexed() : baked;
    if (flat !== baked) baked.dispose();
    const material = node.material;
    if (!material || Array.isArray(material)) { singles.push({ geometry: flat, material: material }); return; }
    let list = buckets.get(material);
    if (!list) { list = []; buckets.set(material, list); }
    list.push(flat);
  });
  if (bail) return group;
  const root = new THREE.Group();
  for (const [material, list] of buckets) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (!merged) {
      /* атрибуты не совпали — части остаются как были, исходная группа */
      for (const s of singles) s.geometry.dispose();
      return group;
    }
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true; mesh.receiveShadow = true;
    root.add(mesh);
  }
  for (const s of singles) {
    const mesh = new THREE.Mesh(s.geometry, s.material);
    mesh.castShadow = true; mesh.receiveShadow = true;
    root.add(mesh);
  }
  return root;
}

function attachHandWeapon(findBone, def, model, onAttached) {
  const path = typeof def.weapon === 'string' ? def.weapon.trim() : '';
  if (!path) return;
  const hand = findBone(WA_BONE);
  if (!hand) {
    console.warn('[world/player] ' + def.id + ': кость «' + WA_BONE + '» не найдена — винтовка не надета');
    return;
  }
  /* GLB — клон шаблона из кэша loadModel (шаблон делят все персонажи с этим
     файлом), код — сборка из assets/props-code; ошибки обоих путей ловит
     один catch ниже */
  const source = WEAPON_FILE.test(path)
    ? loadModel(path).then(loaded => (loaded && loaded.group
      ? mergeWeaponMeshes(markGlbTemplate(loaded.group).clone(true)) : null))
    : createFromCode(weaponCodeOf(path), { THREE: THREE }).then(built => (built && built.group ? built.group : null));
  source.then(g => {
    if (!model.parent) { if (g) disposeModel(g); return; }
    if (!g) {
      console.warn('[world/player] ' + def.id + ': винтовка «' + path + '» не собралась');
      return;
    }
    const wa = weaponAttachOf(path);
    const pos = wa.position, rot = wa.rotation;
    /* мировой масштаб кости: модель могли подогнать по росту из сантиметров
       (0.01) — локальные смещение и масштаб обратны ему */
    model.updateMatrixWorld(true);
    const ws = hand.getWorldScale(new THREE.Vector3());
    const sx = Math.abs(ws.x) > 1e-6 ? ws.x : 1;
    const sy = Math.abs(ws.y) > 1e-6 ? ws.y : 1;
    const sz = Math.abs(ws.z) > 1e-6 ? ws.z : 1;
    g.position.set(pos[0] / sx, pos[1] / sy, pos[2] / sz);
    g.rotation.set(rot[0], rot[1], rot[2]);
    g.scale.set(wa.scale / sx, wa.scale / sy, wa.scale / sz);
    g.traverse(n => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; } });
    hand.add(g);
    /* вне боя оружия в руках нет: по умолчанию скрыто; onAttached
       (loadFBXCharacter) выставляет видимость по текущему флагу боя */
    g.visible = false;
    if (typeof onAttached === 'function') onAttached(g);
  }).catch(err => {
    console.warn('[world/player] ' + def.id + ': винтовка «' + path + '»: ' + (err.message || err));
  });
}
/* ── текстуры персонажа из data.js: model.texture (albedo) и PBR-карты ─────
   Модель со своей текстурой внутри файла (герой: GG_FULL_ANIM2.glb, материал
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

/* клип для записи anims[k]: значение — путь к файлу отдельного клипа
   (клип — animations[0], как было) либо «файл#имя клипа», когда все клипы
   лежат в одном файле (GG_FULL_ANIM2.glb: 81 клип на один скелет). Файл
   грузится один раз по части до «#» (loadModel кэширует по url), клип
   ищется по точному имени; кэш здесь — по полному значению «файл#имя».
   Имени нет в файле — предупреждение в консоль, клип null: персонаж
   остаётся на процедурной подмене, если это idle, а не молча в T-позе.
   Возврат — { clip, frame }: кадр скелета файла (skeletonFrame) нужен
   retargetClip, чтобы отличить клип чужого скелета (aim охранника у героя)
   и перенести позу на скелет шаблона; у клипа из своего файла кадр совпадает
   с кадром шаблона и дорожки не меняются. */
function characterClip(spec, key, manager) {
  const raw = String(spec ?? '').trim();
  const cut = raw.indexOf('#');
  const file = (cut < 0 ? raw : raw.slice(0, cut)).trim();
  const name = cut < 0 ? '' : raw.slice(cut + 1).trim();
  return loadModel(file, { manager }).then(loaded => {
    const list = loaded.animations || [];
    const frame = skeletonFrame(loaded.group);
    if (!name) return { clip: list[0] || null, frame: frame };
    const clip = list.find(c => c && c.name === name) || null;
    if (!clip) console.warn('[world/player] ' + key + ': в «' + file + '» нет клипа «' + name + '»');
    return { clip: clip, frame: frame };
  }).catch(e => { console.warn('[world/player] ' + key + ':', e.message || e); return null; });
}

/* шаблон и клипы грузятся один раз на url, дальше — из кэша.
   Загрузчик выбирается по расширению в fabrics/model.js: .fbx и .glb идут
   одним путём, персонаж от формата модели не зависит. loadModel отдаёт общий
   на url шаблон, а не копию, поэтому prepareTemplate получает клон
   (cloneSkinned): он меняет масштаб, низ и имена костей, а шаблон из кэша
   принадлежит и другим слоям (комната, NPC) и должен остаться нетронутым. */
function characterAssets(def, manager) {
  const modelUrl = def.model.url;
  if (!templateCache.has(modelUrl)) {
    templateCache.set(modelUrl, loadModel(modelUrl, { manager })
      .then(loaded => prepareTemplate(cloneSkinned(loaded.group), def))
      .then(tpl => applyModelTextures(tpl, def))
      .then(tpl => { markGlbTemplate(tpl.model); return tpl; })
      .catch(err => { templateCache.delete(modelUrl); throw err; }));
  }
  const keys = Object.keys(def.anims || {});
  const clips = keys.map(k => {
    const spec = def.anims[k];
    if (!clipCache.has(spec)) clipCache.set(spec, characterClip(spec, k, manager));
    return clipCache.get(spec);
  });
  return Promise.all([templateCache.get(modelUrl), ...clips]).then(([tpl, ...items]) => {
    const rig = [];
    const root = hipsRootOf(tpl, keys, items.map(it => (it && it.clip ? it.clip : null)));
    /* кадр своего шаблона: у клипа из чужого скелета (aim охранника у героя)
       корень hips переводится из кадра файла в кадр шаблона (retargetClip) */
    const ownFrame = skeletonFrame(tpl.model);
    keys.forEach((k, i) => {
      const item = items[i];
      if (!item || !item.clip) return;
      let xfer = null;
      if (ownFrame && item.frame) {
        const turn = ownFrame.clone().invert().multiply(item.frame);
        if (turn.angleTo(new THREE.Quaternion()) > 1e-3) xfer = { turn: turn, frame: item.frame };
      }
      try { rig.push({ k, clip: retargetClip(item.clip.clone(), tpl.nodes, def, root, xfer) }); }
      catch (e) { console.warn('[world/player]', e.message); }
    });
    /* каждый клип приземляется на пол (FLOOR_Y) — до клонирования шаблона */
    groundClips(tpl, rig, root);
    return { tpl, rig };
  });
}

/* ── плавный переход клипов: fadeIn на новом, crossFade со старого ─────────
   Общий для героя и для копии партнёра (?coop). active — клип, который играет
   сейчас: им гасится Run_To_Stop, когда герой остановился. */
function makeFader() {
  const f = { active: null };
  f.fade = (next, dur = .2) => {
    if (!next || f.active === next) return;
    next.reset(); next.enabled = true; next.setEffectiveTimeScale(1); next.setEffectiveWeight(1); next.fadeIn(dur);
    if (f.active) f.active.crossFadeTo(next, dur, false);
    next.play(); f.active = next;
  };
  f.play = action => { f.active = action; };
  return f;
}

function loadFBXCharacter(ctl, def, onProgress) {
  const manager = new THREE.LoadingManager();
  if (def.model?.texture) manager.setURLModifier(u => /\.(png|jpe?g|tga)$/i.test(u) ? def.model.texture : u);
  if (onProgress) manager.onProgress = (u, l, t) => onProgress(l / Math.max(t, 1));
  /* Номер загрузки модели у контроллера: смена облика (setLook) начинает
     новую загрузку и делает прежнюю ненужной. Её результат — модель,
     процедурная подмена, предупреждение и onReady — отбрасывается по stale():
     иначе старая модель легла бы в узел поверх новой (или вместо неё). */
  const token = ctl.loadToken = (Number.isFinite(ctl.loadToken) ? ctl.loadToken : 0) + 1;
  const stale = () => token !== ctl.loadToken;
  let settled = false;
  const fallback = () => {
    if (stale()) return;
    const h = proceduralHumanoid(def.tint);
    ctl.root.add(h.group); ctl.model = h.group; ctl.impl = h; ctl.ready = true;
    ctl.contact.visible = true; ctl.kind = 'humanoid'; ctl.onReady?.(true);
  };
  const watchdog = setTimeout(() => {
    if (settled || stale()) return;
    settled = true;
    console.warn('[world/player] FBX ' + def.id + ': загрузка не уложилась в '
      + MATS.loading.watchdogMs + ' мс — процедурная замена');
    fallback();
  }, MATS.loading.watchdogMs);
  characterAssets(def, manager).then(({ tpl, rig }) => {
    if (settled) return; settled = true; clearTimeout(watchdog);
    /* загрузка устарела (модель уже сменил setLook) — узел не трогаем */
    if (stale()) return;
    const model = cloneSkinned(tpl.model);
    const fit = (def.model.height || tpl.height) / tpl.height;
    if (Math.abs(fit - 1) > 1e-3) { model.scale.multiplyScalar(fit); model.updateMatrixWorld(true); }
    ctl.root.add(model);
    ctl.model = model;
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const { k, clip } of rig) actions[k] = mixer.clipAction(clip);
    if (!actions.idle) { ctl.root.remove(model); ctl.model = null; fallback(); return; }
    const findBone = k => { const name = tpl.nodes.get(k); if (!name) return null; let f = null;
      model.traverse(n => { if (n.name === name) f = n; }); return f; };
    const bones = { head: findBone('head'), armR: findBone('rightarm'), foreR: findBone('rightforearm') };
    /* вооружён (CHARACTERS.*.weapon): бег идёт клипом rifleRun, если он есть */
    const armed = typeof def.weapon === 'string' && def.weapon.trim() !== '';
    /* Стойка покоя: в бою персонаж с клипом aim (вооружённый охранник, герой и
       спутник — CHARACTERS.*.anims) стоит в aim (винтовка у плеча), вне боя —
       обычный idle. Флаг боя ставит движок боя (setCombat), а не загрузка: в
       мире персонаж стоит в idle. */
    let combat = false;
    const idleAct = () => (combat && actions.aim ? actions.aim : actions.idle);
    let cur = 'idle', gest = null;
    const fader = makeFader(), fade = fader.fade;
    actions.idle.setLoop(THREE.LoopRepeat, Infinity); fade(actions.idle, .01);
    mixer.addEventListener('finished', e => {
      if (e.action === actions.stop && cur === 'stopping') { const idle = idleAct(); idle.setLoop(THREE.LoopRepeat, Infinity); fade(idle, .18); cur = 'idle'; }
    });
    /* разовый боевой клип: { action, hold, left }. hold — остаться в последнем
       кадре (смерть), left — сколько секунд клип держится до возврата в idle
       (убывает по dt: темп не зависит от частоты кадров) */
    let oneShot = null;
    /* винтовка в руке (attachHandWeapon): группа оружия. Вне боя её в руках
       нет — скрыта; видна только в бою (setCombat). Оружие приходит
       асинхронно, поэтому applyWeapon ставит видимость по флагу combat на
       момент навешивания: setCombat(true) до загрузки модели не теряется. */
    let weapon = null;
    const applyWeapon = g => { weapon = g; g.visible = combat === true; };
    ctl.impl = {
      gesture(t) { if (bones.head || bones.armR) gest = { type: t, t: 1 }; },
      /* Боевой клип (fire/hit/death), см. src/engine.js → enemyClip. Клип играет
         один раз; opts.hold — не возвращаться в idle (смерть остаётся в позе
         последнего кадра), opts.seconds — сколько секунд держать клип (не задано —
         его длительность). Возвращает длительность клипа в секундах; 0 — клипа
         нет (NPC без боевых клипов, процедурная подмена) либо смерть уже
         сыграна: поза не меняется, ошибки нет. */
      act(name, opts) {
        const action = actions[name];
        if (!action || name === 'idle') return 0;
        if (oneShot && oneShot.hold) return 0;
        const o = opts && typeof opts === 'object' ? opts : {};
        const hold = o.hold === true;
        const length = action.getClip().duration;
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        /* тот же клип ещё играет (враг бьёт второй раз подряд) — начинаем заново:
           fade сам по себе при том же действии ничего не делает */
        if (fader.active === action) { action.reset(); action.play(); }
        else fade(action, CLIP_FADE);
        cur = name;
        const left = hold ? 0 : (Number.isFinite(o.seconds) && o.seconds > 0 ? o.seconds : length);
        oneShot = { action: action, hold: hold, left: left };
        return length;
      },
      /* Бой идёт или кончился (src/engine.js: startBattle/exitBattle): в бою
         вооружённый персонаж стоит в aim и держит оружие, вне боя — в idle и
         без оружия в руках. Стойка меняется сразу, если персонаж стоит в
         покое; бег и разовый клип (fire/hit/death) не перебиваются — по их
         конце стойка берётся по флагу (idleAct). Видимость оружия — по флагу
         combat, даже если поза сейчас в разовом клипе. */
      setCombat(on) {
        const next = on === true;
        if (next === combat) return;
        combat = next;
        if (weapon) weapon.visible = combat;
        if (oneShot || cur !== 'idle') return;
        const idle = idleAct();
        if (fader.active === idle) return;
        idle.setLoop(THREE.LoopRepeat, Infinity);
        fade(idle, CLIP_FADE);
      },
      /* Сброс боевых клипов (новая игра после поражения): узел снова живой —
         клип смерти больше не держит позу, бой кончился, оружие убрано из
         рук, обычный idle играет заново. Нечего сбрасывать (клипов не было,
         персонаж стоит) — только стойка вне боя и скрытое оружие. */
      reset() {
        oneShot = null;
        combat = false;
        if (weapon) weapon.visible = false;
        cur = 'idle';
        const idle = idleAct();
        idle.setLoop(THREE.LoopRepeat, Infinity);
        fade(idle, CLIP_FADE);
      },
      /* Локомоция: n — 'run' | 'idle' | 'crouch' | 'cover'. Вооружённый
         персонаж бегает клипом rifleRun (нет клипа — обычный run), как решает
         CHARACTERS.*.weapon. Стойка покоя — idleAct: в бою с клипом aim (у
         охранника и героя), вне боя idle. Укрытие (охранник в бою, engine.js: enemyCoverPose):
         'crouch' — клип crouch, 'cover' — клип cover; нет клипа — остаётся
         прежняя поза. Возврат из укрытия — как из idle: следующий вызов
         'idle' гасит клип укрытия и берёт idleAct. Разовый боевой клип
         (fire/hit): бег его перебивает и запускает клип бега, а idle/crouch/
         cover не трогает — реакция доигрывает и сама возвращается в стойку
         (idleAct) по сроку (oneShot). Смерть (hold) не перебивается ничем. */
      setLocomotion(n) {
        if (n === cur) return;
        if (n === 'run') {
          const runAct = armed && actions.rifleRun ? actions.rifleRun : actions.run;
          if (!runAct) return;
          if (oneShot && oneShot.hold) return;
          oneShot = null;
          runAct.setLoop(THREE.LoopRepeat, Infinity); runAct.clampWhenFinished = false;
          fade(runAct, .16); cur = 'run';
        } else if (n === 'idle') {
          if (oneShot) return;
          if (cur === 'run' && actions.stop) {
            const s = actions.stop; s.reset(); s.setLoop(THREE.LoopOnce, 1); s.clampWhenFinished = true; s.fadeIn(.12);
            if (fader.active) fader.active.crossFadeTo(s, .12, false); s.play(); fader.play(s); cur = 'stopping';
          } else if (cur !== 'stopping') { const idle = idleAct(); idle.setLoop(THREE.LoopRepeat, Infinity); fade(idle, .22); cur = 'idle'; }
        } else if (n === 'crouch' || n === 'cover') {
          if (oneShot) return;
          const pose = actions[n] || (n === 'crouch' ? actions.cover : actions.crouch);
          if (!pose) return;
          pose.setLoop(THREE.LoopRepeat, Infinity); pose.clampWhenFinished = false;
          fade(pose, .22); cur = n;
        }
      },
      update(dt, ctx) {
        /* anim: 0 — пауза, а не «взять 1»: время клипа считает timeScale */
        mixer.timeScale = Number.isFinite(ctx.anim) ? ctx.anim : 1;
        /* разовый боевой клип: срок вышел — плавно назад в idle; hold (смерть)
           остаётся в последнем кадре и другими клипами уже не перебивается */
        if (oneShot) {
          oneShot.left = Math.max(0, oneShot.left - dt);
          if (oneShot.left <= 0 && !oneShot.hold) {
            oneShot = null;
            cur = 'idle';
            fade(idleAct(), CLIP_FADE);
          }
        }
        /* темп бега: у героя — по скорости хода; у врага скорость в кадре не
           передаётся (ctx.speed нет) — клип идёт в своём темпе (1). Скорость
           ставится сразу, без плавного подтягивания: ts = 1 — клип проходит
           свой шаг (M.run × длительность клипа, Running 0.733 с → 3.08 м) за
           свой цикл, поэтому ts = скорость / M.run совпадает клип с узлом
           кадр в кадр. Плавное подтягивание (dt × 6) за ход по клетке боя
           (0.33 с) не успевало к цели, и клип расходился с бегом. */
        if (cur === 'run' && fader.active) {
          const target = Number.isFinite(ctx.speed) ? clamp(ctx.speed / M.run, .6, 1.9) : 1;
          fader.active.setEffectiveTimeScale(target);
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
    ctl.kind = 'fbx'; ctl.ready = true; ctl.contact.visible = true;
    /* бой начался до готовности модели — стойка aim применяется сейчас */
    if (ctl.combatOn === true) ctl.impl.setCombat(true);
    mixer.update(0); model.updateMatrixWorld(true);
    model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
    const pb = new THREE.Box3().setFromObject(model);
    if (Number.isFinite(pb.min.y)) { model.position.y += FLOOR_Y - pb.min.y; model.updateMatrixWorld(true); }
    /* винтовка в правой кисти: только у персонажа с полем weapon (герой,
       спутник, охранник) — файл .glb или код из assets/props-code */
    attachHandWeapon(findBone, def, model, applyWeapon);
    ctl.onReady?.(false);
  }).catch(err => {
    if (stale()) return;
    console.warn('[world/player] FBX ' + def.id + ':', err.message || err);
    if (settled) return; settled = true; clearTimeout(watchdog); fallback();
  });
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
    onReady: opts.onReady,
    setLocomotion(n) { this.impl?.setLocomotion?.(n); },
    /* бой/мир: боевая стойка вооружённого персонажа (aim) или обычный idle.
       До загрузки модели флаг запоминается и применится по её готовности. */
    setCombat(on) { this.combatOn = on === true; this.impl?.setCombat?.(on === true); },
    /* Смена облика (броня в сумке → src/data.js LOOKS): новая модель и клипы
       грузятся тем же путём, что и первая (loadFBXCharacter), прежняя модель
       снимается с узла (кольцо героя footMarks остаётся), старый impl
       освобождается. Состояние сохраняется: combatOn не сбрасывается —
       loadFBXCharacter сам ставит стойку aim в бою, а винтовку (attachHandWeapon
       + applyWeapon) показывает по флагу боя; вне боя — idle и скрытое оружие.
       lookId — надетый облик (null — базовый), его помнит контроллер. */
    setLook(def2, lookId) {
      if (!def2 || !def2.model || typeof def2.model.url !== 'string') return false;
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
    /* боевой клип (fire/hit/death): до загрузки модели и у персонажей без
       боевых клипов возвращает 0 — бой идёт как раньше, ошибки нет */
    act(name, opts) { return this.impl?.act?.(name, opts) ?? 0; },
    /* сброс боевых клипов (новая игра после поражения): снова обычный idle
       (бой кончился — флаг снимается и до загрузки модели) */
    reset() { this.combatOn = false; this.impl?.reset?.(); },
    setMark(on) { if (this.marks) this.marks.ring.visible = !!on; },
    update(dt, ctx) { this.impl?.update?.(dt, ctx); } };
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
  const def = CHARACTERS.noa;
  const ctl = { def, root: new THREE.Group(), ready: false, kind: def.kind, impl: null,
    mixer: null, clips: [],
    dispose() {
      this.disposed = true;
      this.mixer?.stopAllAction();
      disposeModel(this.root);
      this.root.clear();
      this.ready = false;
      this.mixer = this.impl = null;
    },
    setLocomotion(n) { this.impl?.setLocomotion?.(n); },
    update(dt, ctx) { this.impl?.update?.(dt, ctx); } };
  ctl.contact = createContact(ctl.root);
  loadPartner(ctl, opts.onProgress);
  if (opts.marks !== false) footMarks(ctl.root);
  return ctl;
}

function loadPartner(ctl, onProgress) {
  const def = ctl.def;
  const manager = new THREE.LoadingManager();
  if (def.model?.texture) manager.setURLModifier(u => /\.(png|jpe?g|tga)$/i.test(u) ? def.model.texture : u);
  if (onProgress) manager.onProgress = (u, l, t) => onProgress(l / Math.max(t, 1));
  /* шаблон и клипы уже в кэше героя (characterAssets): загрузка не повторяется.
     Сторож тот же, что у героя: зависшая загрузка не оставляет напарника тихо
     без модели — по таймауту материалов в консоль идёт предупреждение. */
  let settled = false;
  const watchdog = setTimeout(() => {
    if (settled || ctl.disposed) return;
    settled = true;
    console.warn('[world/player] копия партнёра: загрузка не уложилась в '
      + MATS.loading.watchdogMs + ' мс — копия не поставлена');
  }, MATS.loading.watchdogMs);
  characterAssets(def, manager).then(({ tpl, rig }) => {
    if (settled) return; settled = true; clearTimeout(watchdog);
    if (ctl.disposed) return;
    const model = cloneSkinned(tpl.model);
    ctl.root.add(model);
    const mixer = new THREE.AnimationMixer(model);
    const actions = {};
    for (const { k, clip } of rig) actions[k] = mixer.clipAction(clip);
    if (!actions.idle) { ctl.root.remove(model); return; }
    let cur = 'idle';
    const fader = makeFader(), fade = fader.fade;
    actions.idle.setLoop(THREE.LoopRepeat, Infinity); fade(actions.idle, .01);
    ctl.mixer = mixer;
    ctl.clips = rig.map(r => r.k);
    ctl.impl = {
      /* переключение только при смене состояния: fade сам выходит, если клип тот же */
      setLocomotion(n) {
        if (n === cur) return;
        if (n === 'run' && actions.run) {
          actions.run.setLoop(THREE.LoopRepeat, Infinity); actions.run.clampWhenFinished = false;
          fade(actions.run, .16); cur = 'run';
        } else if (n === 'idle') { fade(actions.idle, .22); cur = 'idle'; }
      },
      update(dt, ctx) {
        mixer.timeScale = Number.isFinite(ctx && ctx.anim) ? ctx.anim : 1;
        mixer.update(dt);
      }
    };
    ctl.ready = true; ctl.contact.visible = true;
    /* поза Idle применяется сразу и ноги ставятся на пол так же, как у героя:
       без этого копия на мгновение висит над полом и стоит в T-позе */
    mixer.update(0); model.updateMatrixWorld(true);
    model.traverse(c => { if (c.isSkinnedMesh) c.computeBoundingBox(); });
    const pb = new THREE.Box3().setFromObject(model);
    if (Number.isFinite(pb.min.y)) { model.position.y += FLOOR_Y - pb.min.y; model.updateMatrixWorld(true); }
    ctl.onReady?.(true);
  }).catch(err => {
    console.warn('[world/player] копия партнёра:', err.message || err);
    if (settled) return; settled = true; clearTimeout(watchdog);
  });
}

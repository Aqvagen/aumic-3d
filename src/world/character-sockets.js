import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import MATS from '../../assets/data/materials.json' with { type: 'json' };
import { loadModel } from './fabrics/model.js';
import { createFromCode } from './fabrics/jscode.js';
import { disposeModel, markGlbTemplate } from './fabrics/materials.js';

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

const WA = MATS.weaponAttach;
const weaponTemplates = new WeakMap();
const familyTemplates = new Map();

export function weaponStance(id) {
  const family = WA.families[id];
  if (family === 'blade' || family === 'hammer') return 'melee';
  if (family === 'pistol') return 'pistol';
  return family ? 'rifle' : 'unarmed';
}

function carriedFamily(id) {
  if (id.startsWith('grenade_')) return 'grenade';
  return WA.grip[id]?.parts ? id : 'parcel';
}

// A fallback is immediately available while a GLB loads. Only meshes share
// geometry and materials. The mount, selection and markers belong to one actor.
function familyCopy(family) {
  const key = family === 'heavy' ? 'rifle' : family;
  const style = WA.grip, shape = style[key];
  if (!familyTemplates.has(key)) {
    const group = new THREE.Group();
    const materials = new Map();
    for (const [size, center, color] of shape.parts) {
      if (!materials.has(color)) materials.set(color, new THREE.MeshStandardMaterial({
        color:style.colors[color], metalness:style.metalness, roughness:style.roughness
      }));
      const part = new THREE.Mesh(new THREE.BoxGeometry(...size), materials.get(color));
      part.position.fromArray(center);
      group.add(part);
    }
    familyTemplates.set(key, markGlbTemplate(mergeWeaponMeshes(group)));
  }
  return familyTemplates.get(key).clone(true);
}

async function fileCopy(path) {
  if (/\.gl(?:b|tf)$/i.test(path)) {
    const { group } = await loadModel(path);
    if (!group) return null;
    if (!weaponTemplates.has(group)) {
      weaponTemplates.set(group, markGlbTemplate(mergeWeaponMeshes(markGlbTemplate(group))));
    }
    return weaponTemplates.get(group).clone(true);
  }
  const code = path.split(/[\\/]/).pop().replace(/\.js$/i, '');
  return (await createFromCode(code, { THREE }))?.group;
}

function supportArm(findBone) {
  const arm = findBone('leftarm'), forearm = findBone('leftforearm'), hand = findBone('lefthand');
  if (!arm?.parent || forearm?.parent !== arm || hand?.parent !== forearm) return null;
  const chain = [arm, forearm, hand];
  const saved = chain.map(() => new THREE.Quaternion());
  const [a,b,c,goal,axis,bend,elbow,direction] = Array.from({length:8}, () => new THREE.Vector3());
  const delta = new THREE.Quaternion(), parent = new THREE.Quaternion(), wrist = new THREE.Quaternion();
  const cfg = WA.supportIK;
  let applied = false;
  function restore() {
    if (!applied) return;
    chain.forEach((bone, i) => bone.quaternion.copy(saved[i]));
    applied = false;
  }
  function rotate(bone, from, to, limit) {
    bone.parent.getWorldQuaternion(parent).invert();
    from.applyQuaternion(parent).normalize();
    to.applyQuaternion(parent).normalize();
    delta.setFromUnitVectors(from, to);
    if (Math.abs(delta.w) < Math.cos(limit / 2)) return false;
    bone.quaternion.premultiply(delta);
    return true;
  }
  function solve(target) {
    restore();
    if (!target) return false;
    arm.getWorldPosition(a); forearm.getWorldPosition(b); hand.getWorldPosition(c);
    target.getWorldPosition(goal);
    const upper = a.distanceTo(b), lower = b.distanceTo(c), dist = goal.distanceTo(a);
    // Skip unreachable poses. Never pull a wrist past its reach or stretch a bone.
    if (!(dist > Math.abs(upper-lower)+cfg.extensionMargin && dist < upper+lower-cfg.extensionMargin)) return false;
    axis.subVectors(goal,a).normalize();
    bend.subVectors(b,a);
    bend.addScaledVector(axis,-bend.dot(axis));
    if (bend.lengthSq() < Number.EPSILON) return false;
    const projection = (upper*upper-lower*lower+dist*dist)/(2*dist);
    elbow.copy(a).addScaledVector(axis,projection)
      .addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,upper*upper-projection*projection)));
    chain.forEach((bone,i) => saved[i].copy(bone.quaternion));
    hand.getWorldQuaternion(wrist);
    applied = true;
    let valid = rotate(arm,b.sub(a),direction.subVectors(elbow,a),cfg.maxArm);
    if (valid) {
      hand.getWorldPosition(c);
      valid = rotate(forearm,c.sub(elbow),direction.subVectors(goal,elbow),cfg.maxForearm);
    }
    if (valid) {
      // Preserve the authored palm orientation without twisting the cuff too far.
      forearm.getWorldQuaternion(parent).invert();
      hand.quaternion.multiplyQuaternions(parent,wrist);
      valid = Math.abs(saved[2].dot(hand.quaternion)) >= Math.cos(cfg.maxWrist/2);
    }
    if (!valid) restore();
    return valid;
  }
  return { restore, solve };
}

// handR and handL select the primary and reserve item. The supported clips
// always grip with RightHand. LeftHand is measured independently for IK.
export function createCharacterSockets({ findBone, model, def }) {
  const hand = findBone(WA.bone);
  const support = findBone('lefthand');
  const ik = def.supportIK === true ? supportArm(findBone) : null;
  let family = def.weapon ? 'rifle' : null;
  let file = def.weapon || null;
  let combat = false, carried = null, disposed = false;
  let serial = 0, selected = null, mount = null, muzzle = null, target = null;

  function clear() {
    ik?.restore();
    if (mount) {
      hand.remove(mount);
      disposeModel(mount);
    }
    mount = muzzle = target = null;
  }
  function attach(group, name, pose, markers) {
    clear();
    const scale = hand.getWorldScale(new THREE.Vector3());
    if (![scale.x,scale.y,scale.z].every(n => Number.isFinite(n) && Math.abs(n)>Number.EPSILON)) {
      disposeModel(group);
      return;
    }
    group.name = 'socket:' + name;
    group.position.fromArray(pose.position).divide(scale);
    group.rotation.set(...pose.rotation);
    group.scale.setScalar(pose.scale ?? WA.scale).divide(scale);
    group.traverse(node => { if (node.isMesh) node.castShadow = node.receiveShadow = true; });
    function marker(id, point) {
      if (!point) return null;
      const anchor = new THREE.Object3D();
      anchor.name = id;
      anchor.position.fromArray(point);
      group.add(anchor);
      return anchor;
    }
    muzzle = marker('muzzle', markers.muzzle);
    target = marker('supportGrip', markers.supportGrip);
    mount = group;
    hand.add(group);
  }
  function sync() {
    if (disposed || !hand) return;
    const name = carried || (combat ? family : null);
    const path = !carried && combat ? file : null;
    const key = name && (name + ':' + (path || ''));
    if (key === selected) return;
    selected = key;
    const request = ++serial;
    if (!name) { clear(); return; }
    const shape = WA.grip[name] || WA.grip.rifle;
    attach(familyCopy(name), name, WA.grip, shape);
    if (!path) return;
    const owner = model.parent;
    const variant = Object.values(WA.itemFiles || {}).includes(path);
    const reference = variant ? WA.files[name] : null;
    const load = async () => {
      let group = null;
      try { group = await fileCopy(path); }
      catch (err) { if (!reference) throw err; }
      if (!group && reference && reference !== path) {
        group = await fileCopy(reference);
        return { group, usedPath: reference };
      }
      return { group, usedPath: path };
    };
    load().then(({group, usedPath}) => {
      if (!group) return;
      if (disposed || request !== serial || model.parent !== owner) {
        disposeModel(group);
        return;
      }
      const posePath = variant ? (reference || usedPath) : usedPath;
      const pose = { ...WA, ...WA.byFile[posePath.split(/[\\/]/).pop()] };
      attach(group, name, pose, pose);
    }).catch(err => console.warn('[character-sockets]', def.id, path, err.message));
  }
  const world = node => node?.getWorldPosition(new THREE.Vector3()) ?? null;
  return {
    setCombat(on) { combat = on === true; sync(); },
    setEquipment(primaryId, secondaryId, activeSlot = 'handR') {
      const id = activeSlot === 'handL' ? secondaryId : primaryId;
      family = Object.hasOwn(WA.families, id) ? WA.families[id] : null;
      file = WA.itemFiles?.[id] || WA.files[family] || null;
      sync();
      return weaponStance(id);
    },
    setCarried(id) { carried = typeof id === 'string' && id ? carriedFamily(id) : null; sync(); },
    muzzleWorld() { return world(muzzle); },
    gripTargetWorld() { return world(target); },
    gripError() { return target && support ? world(target).distanceTo(world(support)) : null; },
    restorePose() { ik?.restore(); },
    solvePose(state) {
      const aiming = state === 'aim' || state === 'fire' || state === 'fireCrouch';
      return ik?.solve(aiming && combat && !carried ? target : null) ?? false;
    },
    dispose() { disposed = true; clear(); }
  };
}


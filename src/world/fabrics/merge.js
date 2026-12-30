/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/merge.js · слияние статической геометрии комнаты.
   Комната собирается из множества отдельных мешей: коробка примитива, кант
   стены, рамка двери, деталь модели .glb — каждый меш это вызов отрисовки
   (renderer.info.render.calls). Меши, которые не двигаются и не нажимаются,
   склеиваются в один меш на материал (BufferGeometryUtils.mergeGeometries):
   вызовов становится в разы меньше, а картинка остаётся той же — поза каждой
   части запекается в геометрию.
   Сливаются только кандидаты, у которых ВСЁ верно:
     • это THREE.Mesh с BufferGeometry и ОДНИМ материалом (массив — мимо);
     • нет skinning, morph-целей, инстансинга и квантованных (normalized)
       position/normal/tangent: такие геометрии нельзя печь без потерь;
     • нет userData.interactive === true, userData.isEnemy, userData.tag,
       userData.noPick — по этим пометкам движок находит объекты (луч, бой);
     • ни у него, ни у предков нет userData.noMerge === true — так сборка
       помечает движимое (motion) и то, что принадлежит другому контракту
       (стены по имени «wall:*», пол, светильники);
     • его не двигает анимация модели: имена узлов из треков клипов .glb
       (PropertyBinding.parseTrackName) и их поддеревья остаются как есть —
       это створка, вентилятор, ползунок, а корпус модели статичен и
       сливается;
     • ни он, ни предки не под защищённым узлом (options.protect): узел из
       props/дверей/светильников обязан остаться в сцене — по нему движок
       берёт точку объекта, — но его внутренние меши сливать можно.
   Группировка — по ссылке на материал, а внутри материала ещё по:
     • состоянию теней (castShadow, receiveShadow) — разные проходы, не
       смешивать;
     • прозрачности (material.transparent) — отдельно от непрозрачных;
     • renderOrder — порядок отрисовки задаётся мешу, а не геометрии;
     • набору атрибутов и индексированности — mergeGeometries требует
       одинаковых: разные наборы дали бы null вместо геометрии.
   Трансформации: к копии каждой геометрии применяется мировая матрица меша
   в системе координат корня (geometry.clone().applyMatrix4(...)), поэтому
   слитый меш встаёт ребёнком корня с единичной позой и стоит там же, где
   стояли части. Корень не обязан быть в нуле (группа комнаты сдвигается на
   палубу уже после сборки) — запекается поза относительно корня.
   Геометрии-источники освобождаются (dispose), если они не общие
   (./materials.js: isSharedResource): геометрия шаблона .glb общая с клоном и
   живёт в кеше, её освобождать нельзя. Слитые геометрии не общие — их
   освобождает disposeRoom (src/world/index.js), поэтому выгрузка комнаты
   по-прежнему освобождает всё своё.
   Файл ничего не решает за сборку: какие узлы трогать нельзя, говорит
   userData.noMerge и options.protect, а порог слияния — данные
   (assets/data/config.json → graphics.merge). Нет minMeshes в данных —
   слияния нет вовсе: числа в коде не заводятся.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import CONFIG from '../../../assets/data/config.json' with { type: 'json' };
import { isSharedResource } from './materials.js';
import { mergeKey, cachedMerge, rememberMerge } from './merge-cache.js';

/* ── порог из данных ───────────────────────────────────────────────────── */
const GRAPHICS = CONFIG && CONFIG.graphics && typeof CONFIG.graphics === 'object' ? CONFIG.graphics : {};
const CFG = GRAPHICS.merge && typeof GRAPHICS.merge === 'object' ? GRAPHICS.merge : {};
/* enabled: false — слияние выключено целиком (быстрый способ вернуть прежнее
   число вызовов, не трогая код) */
const ENABLED = CFG.enabled !== false;
/* minMeshes — сколько мешей в группе уже повод сливать: 1 сливать нечего,
   2 (по умолчанию в данных) — минимальная осмысленная группа */
const MIN_MESHES = Number.isFinite(CFG.minMeshes) ? CFG.minMeshes : 0;

const INTERACTIVE_FIELD = 'interactive';
const MERGED_PREFIX = 'merged:';

/* ── служебное ─────────────────────────────────────────────────────────── */
function isId(v) { return typeof v === 'string' && v.trim() !== ''; }

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/* Атрибуты, которые нельзя печь в другую позу: у квантованных (normalized)
   запись значения теряет точность — нормаль после матрицы уже не единичная
   длина, а позиция округляется до шага сетки. Такие меши остаются как есть. */
function isQuantized(geometry) {
  for (const name of ['position', 'normal', 'tangent']) {
    const attr = geometry.attributes[name];
    if (attr && attr.normalized === true) return true;
  }
  return false;
}

/* morph-цели: три вершины на цель, слияние требует одинакового набора у всех
   геометрий группы; у морфящихся мешей своя жизнь — не трогаем */
function hasMorph(geometry) {
  const morph = geometry.morphAttributes;
  if (!isPlainObject(morph)) return false;
  for (const name of Object.keys(morph)) {
    if (Array.isArray(morph[name]) && morph[name].length > 0) return true;
  }
  return false;
}

/* Имена узлов, которые двигает анимация модели. Клип адресует узел по имени
   (трек вида «Узел.position», разбор — тот же PropertyBinding.parseTrackName,
   каким связывается сам микшер), поэтому анимированные узлы и их поддеревья
   идут мимо слияния, а остальная геометрия модели статична и сливается: у
   .glb-моделей анимация обычно двигает створку, вентилятор или ползунок, а не
   корпус. Клипов нет или треки пустые — имён нет, модель статична целиком.
   Разбор имён общий на весь вызов: поддерево одного корня. */
function animatedNamesOf(root) {
  const names = new Set();
  function take(api) {
    if (!isPlainObject(api) || !Array.isArray(api.clips)) return;
    for (const clip of api.clips) {
      const tracks = clip && Array.isArray(clip.tracks) ? clip.tracks : [];
      for (const track of tracks) {
        const name = track && typeof track.name === 'string' ? track.name : '';
        if (name === '') continue;
        const parsed = THREE.PropertyBinding.parseTrackName(name);
        const nodeName = parsed && typeof parsed.nodeName === 'string' ? parsed.nodeName : '';
        if (nodeName !== '') names.add(nodeName);
      }
    }
  }
  if (root.userData) take(root.userData.glb);
  root.traverse(function (node) {
    if (node !== root && node.userData) take(node.userData.glb);
  });
  return names;
}

/* Поддерево узла трогать нельзя: пометки движка (взаимодействие, враг, тег,
   запрет выбора), общий запрет слияния (noMerge) и всё, что двигается или
   собирается позже: узел, который двигает анимация .glb, действие или код
   объекта, оболочка кода. Флаг ставит сборка (src/world/builder.js). */
function blocksSubtree(node, animated) {
  const u = node && node.userData ? node.userData : null;
  if (!u) return false;
  if (u.noMerge === true) return true;
  if (u[INTERACTIVE_FIELD] === true) return true;
  if (u.isEnemy) return true;
  if (isId(u.tag)) return true;
  if (u.noPick) return true;
  if (u.pressAnim) return true;
  if (u.action) return true;
  if (u.code) return true;
  /* узел назван в треке анимации — его двигают */
  if (animated && isId(node.name) && animated.has(node.name)) return true;
  return false;
}

/* Корень проверяется отдельно: пометки, которые делают поддерево живым
   (действие или код объекта, враг), запрещают слияние внутри целиком.
   noMerge корня — наоборот: так сборка просит «в общий меш не тяни, но внутри
   себя слей» (стены, пол), поэтому здесь он не значит ничего. Анимация корня
   запрещает не всё поддерево: двигают только узлы из треков (см. выше). */
function blocksRoot(node) {
  const u = node && node.userData ? node.userData : null;
  if (!u) return false;
  if (u.action || u.code) return true;
  /* Нажатие у готовой модели запускает клип, а не произвольный код.
     Корень остаётся целью луча и держит микшер. Поддеревья из треков
     исключаются отдельно в blocksSubtree, в том числе у спящих клипов. */
  if (u.pressAnim && !(u.glb?.loaded && u.glb.group === node && Array.isArray(u.glb.clips))) return true;
  if (u.isEnemy) return true;
  /* запрет выбора: у слитого меша пометки нет, и луч движка (src/engine.js)
     начал бы цеплять то, что цеплять не должен */
  if (u.noPick) return true;
  return false;
}

/* Кандидат: материал меша либо null. Защищённый узел (props, дверь,
   светильник) не сливается сам, но его дети — можно: они не адресуются
   снаружи, а поза запекается. */
function candidateOf(node, protect) {
  if (node.isSkinnedMesh || node.isInstancedMesh) return null;
  if (protect.has(node)) return null;
  const geometry = node.geometry;
  if (!geometry || geometry.isBufferGeometry !== true) return null;
  if (!geometry.attributes || !geometry.attributes.position) return null;
  if (hasMorph(geometry) || isQuantized(geometry)) return null;
  /* ограниченный диапазон отрисовки: слияние нарисовало бы лишние
     треугольники — такой меш остаётся как есть. Группы геометрии (у коробки
     их шесть) при одном материале не рисуются, поэтому не мешают. */
  if (geometry.drawRange && Number.isFinite(geometry.drawRange.count)) return null;
  const material = node.material;
  if (!material || Array.isArray(material)) return null;
  return material;
}

/* Подпись группы внутри материала: тени, прозрачность, порядок отрисовки,
   индексированность и набор атрибутов. Две геометрии с разной подписью
   mergeGeometries не сольёт (вернёт null), поэтому в одну группу они не идут. */
function signatureOf(node, material) {
  const geometry = node.geometry;
  const attrs = [];
  for (const name of Object.keys(geometry.attributes)) {
    const attr = geometry.attributes[name];
    const kind = attr && attr.array && attr.array.constructor ? attr.array.constructor.name : '?';
    attrs.push(name + ':' + (attr ? attr.itemSize : 0) + ':' + kind + ':' + (attr && attr.normalized ? 1 : 0));
  }
  attrs.sort();
  return [
    material.uuid,
    material.transparent === true ? 'T' : 'O',
    node.castShadow ? 1 : 0,
    node.receiveShadow ? 1 : 0,
    node.renderOrder | 0,
    geometry.index ? 'i' : 'n',
    geometry.morphTargetsRelative ? 1 : 0,
    attrs.join(',')
  ].join('|');
}

/* сколько мешей в поддереве (для before/after отчёта) */
function countMeshes(root) {
  let n = 0;
  root.traverse(function (node) { if (node.isMesh) n++; });
  return n;
}

/**
 * Слить статическую геометрию поддерева в один меш на материал.
 * Вызывается сборкой комнаты (src/world/builder.js) по концу сборки и по
 * готовности каждой модели .glb — до слияния сборка обязана выставить флаги
 * теней и посчитать коллайдеры, иначе слитые меши ушли бы из габарита узла.
 * Повторный вызов безопасен: слитые меши помечены userData.noMerge и во
 * второй проход не попадают.
 * @param {object} root THREE.Group (или любой Object3D) — корень слияния;
 *   слитые меши встают его детьми с единичной позой
 * @param {{ protect?: Set<object>|Array<object>, minMeshes?: number, mergePivots?: boolean, transparentGroup?: Function }} [options]
 *   transparentGroup — явная группа прозрачных деталей модели, null оставляет меш отдельным;
 *   mergePivots — сливать неподвижные детали в системе координат узла клипа;
 *   protect — узлы, которые нельзя убирать из сцены (props, двери,
 *   светильники): их собственный меш не сливается, внутренние — можно;
 *   minMeshes — порог группы (по умолчанию assets/data/config.json →
 *   graphics.merge.minMeshes)
 * @returns {{ before: number, after: number, removed: number, groupCount: number,
 *   bakedMeshes: number, reusedMeshes: number }}
 *   before/after — мешей в поддереве до и после, removed — сколько мешей
 *   ушло в слитые, groupCount — сколько слитых мешей добавлено.
 *   bakedMeshes и reusedMeshes считают исходные меши с преобразованием
 *   вершин и с повторным использованием готового результата соответственно.
 */
export function mergeStatic(root, options) {
  const opts = isPlainObject(options) ? options : {};
  const stats = { before: 0, after: 0, removed: 0, groupCount: 0, bakedMeshes: 0, reusedMeshes: 0 };
  if (!root || typeof root.traverse !== 'function') return stats;
  if (!ENABLED) return stats;
  const minMeshes = Number.isFinite(opts.minMeshes) ? opts.minMeshes : MIN_MESHES;
  /* нет числа в данных — слияния нет: порог не выдумывается в коде */
  if (!(minMeshes >= 2)) return stats;

  const protect = opts.protect instanceof Set ? opts.protect
    : new Set(Array.isArray(opts.protect) ? opts.protect : []);

  /* поза мешей считается по мировым матрицам: комната уже собрана */
  root.updateMatrixWorld(true);
  stats.before = countMeshes(root);
  /* живой корень (код, враг, запрет выбора) не сливается внутри себя */
  if (blocksRoot(root)) {
    stats.after = stats.before;
    return stats;
  }

  /* поза относительно корня: слитый меш встаёт ребёнком корня и должен
     оказаться там же, где стояли части, даже если сам корень сдвинут */
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  /* узлы, которые двигает анимация моделей этого поддерева */
  const animated = animatedNamesOf(root);
  const model = root.userData?.glb;
  const groups = new Map();

  /* корень не проверяется на noMerge: если его позвали сливать изнутри, то
     внутри сливать можно (так сливаются стены и пол — они помечены noMerge,
     чтобы не уехать в общий меш комнаты, но внутри себя сливаются свободно) */
  function collect(node, parent, inverse) {
    // При переносе к корню нельзя потерять видимость родителя или порядок группы.
    if (model && node !== root && (!node.visible || (node.isGroup && node.renderOrder !== 0))) return;
    const pivot = node !== root && model && opts.mergePivots && (animated.has(node.name) || animated.has(node.uuid));
    if (node !== root && blocksSubtree(node, pivot ? null : animated)) return;
    if (pivot) {
      // Вложенный трек начинает отдельную группу. Сам узел остаётся у микшера.
      if (node.isBone || node.isMesh || !node.children.length
        || !node.matrixWorld.determinant()) return;
      parent = node;
      inverse = new THREE.Matrix4().copy(node.matrixWorld).invert();
    }
    const kids = Array.isArray(node.children) ? node.children : [];
    for (const kid of kids) collect(kid, parent, inverse);
    if (node === parent) return;
    const material = candidateOf(node, protect);
    if (!material) return;
    let cluster = '';
    if (model) {
      // Сохраняем родителя дочерних узлов, сортировку стекла и ориентацию
      // зеркальных деталей. У запечённого меша матрица единичная.
      if (node.children.length || material.transmission > 0
        || node.layers.mask !== 1 || !node.frustumCulled
        || node.matrixWorld.determinant() * inverse.determinant() <= 0) return;
      if (material.transparent) {
        cluster = opts.transparentGroup?.(node, material);
        if (cluster == null) return;
      }
    }
    const key = parent.id + '|' + cluster + '|' + signatureOf(node, material);
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        material: material, castShadow: node.castShadow === true,
        receiveShadow: node.receiveShadow === true, renderOrder: node.renderOrder | 0,
        parent, inverse, meshes: []
      };
      groups.set(key, entry);
    }
    entry.meshes.push(node);
  }
  collect(root, root, toRoot);

  for (const entry of groups.values()) {
    if (entry.meshes.length < minMeshes) continue;
    const matrix = new THREE.Matrix4();
    // Только общие геометрии шаблона. Процедурные дополнения, геометрия
    // редактора и подвижные части не расширяют кэш статических моделей.
    const key = model && entry.parent === root && entry.meshes.every(m => isSharedResource(m.geometry))
      ? mergeKey(entry, matrix) : null;
    let merged = key && cachedMerge(key);
    if (merged) {
      stats.reusedMeshes += entry.meshes.length;
    } else {
      const baked = [];
      for (const mesh of entry.meshes) {
        const geometry = mesh.geometry.clone();
        matrix.multiplyMatrices(entry.inverse, mesh.matrixWorld);
        geometry.applyMatrix4(matrix);
        baked.push(geometry);
      }
      stats.bakedMeshes += baked.length;
      merged = mergeGeometries(baked, false);
      for (const geometry of baked) geometry.dispose();
      if (key && merged) rememberMerge(key, merged);
    }
    if (!merged) {
      /* разные наборы атрибутов не дали геометрию — части остаются как были:
         вид важнее числа вызовов, о такой группе говорит вызывающий */
      continue;
    }
    const node = new THREE.Mesh(merged, entry.material);
    node.castShadow = entry.castShadow;
    node.receiveShadow = entry.receiveShadow;
    node.renderOrder = entry.renderOrder;
    node.name = MERGED_PREFIX + (stats.groupCount + 1);
    /* метка: второй проход слияния этот меш не трогает */
    node.userData.noMerge = true;
    entry.parent.add(node);
    for (const mesh of entry.meshes) {
      if (mesh.parent && typeof mesh.parent.remove === 'function') mesh.parent.remove(mesh);
      /* геометрия-источник больше не нужна; общую с кешем (шаблон .glb)
         освобождать нельзя — её держит кеш моделей */
      if (mesh.geometry && !isSharedResource(mesh.geometry)
        && typeof mesh.geometry.dispose === 'function') {
        mesh.geometry.dispose();
      }
    }
    stats.groupCount++;
    stats.removed += entry.meshes.length;
  }

  stats.after = countMeshes(root);
  return stats;
}

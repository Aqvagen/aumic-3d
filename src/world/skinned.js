/* ══════════════════════════════════════════════════════════════════════════
   src/world/skinned.js · клон модели: обычный либо со своим скелетом.
   Копий моделей в комнате много: герой и спутники (./player.js), объекты
   .glb (./fabrics/glb.js), подмена фабрик готовыми моделями
   (./fabrics/materials.js: tryGlb). Обычный Object3D.clone(true) копирует
   ссылки на Skeleton и кости, поэтому у скиннед-модели две копии делят один
   скелет и двигаются синхронно: анимация одной дёргает другую. Клон скелета
   собирается здесь: у копии свои Skeleton и кости, geometry и material —
   общие с шаблоном (ресурсы помечает markGlbTemplate в ./fabrics/materials.js).
   Замена vendor/addons/utils/SkeletonUtils.js: в vendor только
   BufferGeometryUtils, поэтому клон скелета собирается здесь и переиспользуется
   героем, вторым игроком (?coop) и объектами комнаты.
   Выбор клона — одно место: cloneModel по наличию SkinnedMesh в шаблоне.
   ══════════════════════════════════════════════════════════════════════════ */

/* обход двух деревьев параллельно: копия повторяет структуру шаблона */
function parallelTraverse(a, b, cb) {
  cb(a, b);
  for (let i = 0; i < a.children.length; i++) parallelTraverse(a.children[i], b.children[i], cb);
}

/* есть ли в модели скелет: isSkinnedMesh стоит на самом меше, поэтому хватает
   прохода по узлам. Проверка нужна до клонирования — от неё зависит способ. */
export function hasSkinned(root) {
  if (!root || typeof root.traverse !== 'function') return false;
  let found = false;
  root.traverse(function (node) {
    if (node && node.isSkinnedMesh) found = true;
  });
  return found;
}

/* клон скелетной модели: свой скелет и кости, общие geometry/material */
export function cloneSkinned(source) {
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

/* ключи уже предупреждённых моделей: url модели .glb либо вид шаблона фабрики
   (kind). Одно предупреждение на ключ за сессию — копий много. */
const warnedKeys = new Set();

/**
 * Клон модели с учётом скелета: скиннед-шаблон клонируется через cloneSkinned,
 * остальной — обычным clone(true). Ошибка здесь не бросается: нет модели —
 * null (фабрика построит примитивами).
 * @param {string} key ключ модели для предупреждения: url файла либо kind шаблона
 * @param {object} source шаблон THREE.Object3D
 * @returns {object|null} независимая копия
 */
export function cloneModel(key, source) {
  if (!source || typeof source.clone !== 'function') return null;
  if (!hasSkinned(source)) return source.clone(true);
  if (!warnedKeys.has(key)) {
    warnedKeys.add(key);
    console.warn('[skinned] модель «' + key + '»: скиннед-модель, клонирована через cloneSkinned');
  }
  return cloneSkinned(source);
}

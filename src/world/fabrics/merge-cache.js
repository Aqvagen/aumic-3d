/* Только результат mergeGeometries для неизменяемых шаблонов моделей.
   Прототип не попадает в сцену или WebGL. У каждой комнаты своя копия
   буферов, поэтому правки редактора и disposeModel остаются локальными. */
import CONFIG from '../../../assets/data/config.json' with { type: 'json' };

const limits = CONFIG.graphics?.merge;
const entries = new Map();
const ids = new WeakMap();
let nextId = 0, bytes = 0;

function id(value) {
  if (!ids.has(value)) ids.set(value, ++nextId);
  return ids.get(value);
}

// needsUpdate увеличивает version. Замена атрибута или массива при той же
// версии тоже инвалидирует ключ. У InterleavedBuffer версия общая для полей.
function attributeKey(a) {
  const buffer = a.isInterleavedBufferAttribute ? a.data : a;
  return [id(a), id(buffer.array), buffer.version, a.itemSize, a.count,
    a.normalized, a.gpuType, buffer.stride, a.offset];
}

export function mergeKey(entry, matrix) {
  if (!Number.isSafeInteger(limits?.templateCacheBytes) || limits.templateCacheBytes < 1 ||
      !Number.isSafeInteger(limits.templateCacheEntries) || limits.templateCacheEntries < 1) return null;
  const parts = [];
  for (const mesh of entry.meshes) {
    const g = mesh.geometry;
    const attrs = [];
    for (const name of Object.keys(g.attributes)) {
      const a = g.attributes[name];
      if (!a?.array || a.isInstancedBufferAttribute || a.data?.isInstancedInterleavedBuffer) return null;
      attrs.push([name, attributeKey(a)]);
    }
    matrix.multiplyMatrices(entry.inverse, mesh.matrixWorld);
    if (!matrix.elements.every(Number.isFinite)) return null;
    // Сохраняем даже знак нуля. Округление матриц даёт ложные совпадения.
    const transform = matrix.elements.map(x => Object.is(x, -0) ? '-0' : x);
    parts.push([id(g), g.index && attributeKey(g.index), g.morphTargetsRelative, attrs, transform]);
  }
  // Порядок мешей задаёт порядок вершин и индексов. Материал, тени,
  // отсечение и родитель выбираются заново до и после получения геометрии.
  return JSON.stringify(parts);
}

export function cachedMerge(key) {
  const hit = entries.get(key);
  if (!hit) return null;
  entries.delete(key);
  entries.set(key, hit);
  return hit.geometry.clone();
}

export function rememberMerge(key, geometry) {
  const size = 2 * key.length + (geometry.index?.array.byteLength || 0) +
    Object.values(geometry.attributes).reduce((sum,a) => sum + a.array.byteLength, 0);
  if (size > limits.templateCacheBytes) return;
  while (entries.size >= limits.templateCacheEntries || bytes + size > limits.templateCacheBytes) {
    const oldest = entries.keys().next().value;
    bytes -= entries.get(oldest).size;
    entries.delete(oldest);
  }
  entries.set(key, { geometry: geometry.clone(), size });
  bytes += size;
}

export function clearMergeCache() {
  entries.clear();
  bytes = 0;
}

export function mergeCacheInfo() {
  return { entries: entries.size, bytes };
}

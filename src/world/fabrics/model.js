/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/model.js · одна точка загрузки моделей: .glb и .fbx.
   Загрузчик выбирается по расширению url (без учёта ?query и #hash):
   .glb и .gltf — GLTFLoader, .fbx — FBXLoader. Иное расширение — отказ с
   именем файла: грузить незнакомый формат «наугад» нельзя, а что поставить
   вместо модели, решает вызывающий слой (./glb.js — пустая группа,
   ./builder.js — копия героя).

   Наружу — шаблон, а не готовый объект: кэш по url хранит ОДНУ загрузку на
   файл, поэтому массивные и скелетные модели не грузятся дважды. Клон
   делает вызывающий, и для скелетной модели это cloneSkinned (./player.js):
   Object3D.clone делит скелет с шаблоном, и поза клона перестаёт слушаться
   своих костей. loadModel поэтому шаблон не клонирует и не рассчитан на то,
   что клон сделает сам three.

   options.scale — множитель габарита (число больше нуля, по умолчанию 1).
   options.height — целевая высота в метрах: масштаб подбирается по bounding
   box загруженной модели (height / size.y) и главнее scale — подбор замещает
   множитель, а не умножается на него, иначе «высота» перестала бы быть
   высотой. options.manager — THREE.LoadingManager (нужен ./player.js:
   подмена текстур и прогресс загрузки), без него — общий менеджер three.
   Масштаб применяется к шаблону, а не к копии: кэш один на url, поэтому
   options первого вызова остаются за url — так данные и задают модель
   (url → одна запись в assets/data), а второй вызов с другими options
   получит уже подогнанный шаблон, а не второй файл с диска.

   Возврат: { group, animations, source }. group — корень модели (.glb это
   gltf.scene, .fbx — сам корень файла), animations — клипы файла массивом
   (пустой, если клипов нет), source — расширение, которым файл грузили
   ('glb', 'gltf' или 'fbx'). Клипы принадлежат шаблону: они общие на url, и
   клонам клип достаётся ссылкой, как обычно у AnimationMixer.

   Ошибка — Promise.reject с текстом, где есть имя файла:
   «[model] «Astronaut.fbx» (./assets/models/Astronaut.fbx) не загрузилась:
   <причина>». Неудачный url из кэша вылетает: следующий вызов пробует файл
   снова (как было у .glb до объединения).
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { modelLoadTrace } from '../../engine/model-load-trace.js';

const GLB_EXT = 'glb';
const GLTF_EXT = 'gltf';
const FBX_EXT = 'fbx';

/* url → Promise<{ group, animations, source }>: одна загрузка на файл.
   Неудачная загрузка из кэша удаляется — следующий вызов пробует снова. */
const templates = new Map();
// FileLoader объединяет одновременные GET по URL даже после удаления Cache.
// При правке в редакторе следующий читатель ждёт окончания прежнего GET,
// иначе ему достанется старый ответ. Другие URL и игровой цикл не ждут.
const retiring = new Map();

export function retireModelRequest(path) {
  const old = templates.get(path);
  if (!old) return;
  templates.delete(path);
  const finish = () => {
    if (retiring.get(path) !== barrier) return;
    THREE.Cache.remove(path);
    retiring.delete(path);
  };
  const barrier = old.then(finish, finish);
  retiring.set(path, barrier);
}

/* путь без ?query и #hash: расширение и имя файла берутся из пути */
function pathOf(url) {
  const cut = url.search(/[?#]/);
  return cut < 0 ? url : url.slice(0, cut);
}

function extOf(url) {
  const path = pathOf(url);
  const dot = path.lastIndexOf('.');
  return dot < 0 ? '' : path.slice(dot + 1).toLowerCase();
}

/* имя файла для сообщения: полный url в отчёте длинный, а искать надо файл */
function nameOf(url) {
  const path = pathOf(url);
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return path.slice(cut + 1) || path;
}

/* Текст отказа: имя файла, url и причина. err.message может уже содержать url
   (загрузчик иногда кладёт его в текст), тогда url повторится — это не
   ломает отчёт, читаемость важнее аккуратности: оставляем как есть. */
function failureOf(url, err) {
  const reason = err && err.message ? err.message : String(err);
  return new Error('[model] «' + nameOf(url) + '» (' + url + ') не загрузилась: ' + reason, { cause: err });
}

// r160 FileLoader передаёт HttpError.response. Не принимаем ошибку
// внешнего .bin, карты или текст исключения парсера за отсутствие модели.
export function missingModelStatus(url, error) {
  const response = error?.cause?.response;
  if (response?.status !== 404 && response?.status !== 410) return null;
  if (response.url && response.url !== url) {
    try {
      const root = new URL(url, globalThis.document?.baseURI || globalThis.location?.href);
      const actual = new URL(response.url, root);
      root.hash = actual.hash = '';
      if (root.href !== actual.href) return null;
    } catch { return null; }
  }
  return response.status;
}

/* число больше нуля либо null («не задано»); мусор — ошибка загрузки с именем
   файла: молча подставлять множитель вместо явно указанного нельзя */
function positiveOf(raw, name) {
  if (raw === undefined || raw === null) return null;
  const v = Number(raw);
  if (!Number.isFinite(v) || !(v > 0)) {
    throw new Error('options.' + name + ' должен быть числом больше нуля');
  }
  return v;
}

function loaderFor(url, manager) {
  const ext = extOf(url);
  if (ext === GLB_EXT || ext === GLTF_EXT) return new GLTFLoader(manager);
  if (ext === FBX_EXT) return new FBXLoader(manager);
  throw new Error('расширение «' + (ext || '—') + '» не поддержано: грузятся .glb и .fbx');
}

/* Масштаб шаблона: height (целевая высота в метрах) по габариту модели,
   иначе множитель scale. Копии наследуют масштаб шаблона — поэтому здесь
   только шаблон, копия величины не трогает. */
function fitOf(group, options) {
  const height = positiveOf(options.height, 'height');
  const scale = positiveOf(options.scale, 'scale');
  if (height !== null) {
    group.updateMatrixWorld(true);
    const size = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
    if (!(size.y > 0)) throw new Error('у модели нулевая высота — масштаб по options.height не подбирается');
    group.scale.multiplyScalar(height / size.y);
    return;
  }
  if (scale !== null && scale !== 1) group.scale.multiplyScalar(scale);
}

/* сама загрузка: разные загрузчики отдают разное — GLTF { scene, animations },
   FBX — корень файла с полем animations. Приводим к одной форме. */
function loadOf(url, options) {
  const loader = loaderFor(url, options.manager);
  const trace = modelLoadTrace?.begin('model-load',{url});
  const pending=loader.loadAsync(url).then(function (result) {
    if(trace)modelLoadTrace.mark(trace,'parsed',{resource:modelLoadTrace.resource(trace,url)});
    const group = result && result.scene ? result.scene
      : (result && result.isObject3D ? result : (result && result.scenes ? result.scenes[0] : null));
    if (!group) throw new Error('в файле нет сцены');
    const animations = Array.isArray(result.animations) ? result.animations.slice() : [];
    fitOf(group, options);
    group.updateMatrixWorld(true);
    if(trace)modelLoadTrace.mark(trace,'template-ready',{clipCount:animations.length});
    return { group: group, animations: animations, source: extOf(url) };
  });
  return trace?pending.catch(err=>{modelLoadTrace.mark(trace,'failed');throw err;}):pending;
}

/**
 * Загрузка модели одного url: шаблон для клонирования вызывающим слоем.
 * @param {string} url путь к .glb/.gltf/.fbx
 * @param {{ scale?: number, height?: number, manager?: object }} [options]
 *   scale — множитель габарита (по умолчанию 1); height — целевая высота в
 *   метрах, главнее scale (масштаб подбирается по bounding box модели);
 *   manager — THREE.LoadingManager для загрузчика (текстуры, прогресс).
 * @returns {Promise<{ group: object, animations: Array<object>, source: string }>}
 *   group — шаблон модели, animations — клипы файла, source — расширение,
 *   которым файл грузили. Повторный вызов того же url файл не грузит: из кэша
 *   приходит тот же шаблон. Отказ — Error с именем файла и причиной.
 */
export function loadModel(url, options) {
  const path = typeof url === 'string' ? url.trim() : '';
  if (path === '') return Promise.reject(new Error('[model] не задан url модели'));
  const cached = templates.get(path);
  if (cached) { if(modelLoadTrace)modelLoadTrace.event('model-template-cache',{url:path}); return cached; }
  const opts = options && typeof options === 'object' ? options : {};
  const barrier = retiring.get(path);
  const pending = (barrier || Promise.resolve()).then(() => loadOf(path, opts)).then(function (loaded) {
    // Environment props keep the parsed template, not the original transport
    // buffer. The vendored GLTFLoader copies BIN and buffer views. Only remove
    // the exact default-manager cache key after a live, successful parse;
    // retired requests, custom URL managers, and other asset kinds stay intact.
    if (templates.get(path) === pending && loaded.source === GLB_EXT &&
        /(?:^|\/)assets\/models\/props\/[^?#]+\.glb$/i.test(pathOf(path)) &&
        !pathOf(path).split('/').includes('..') &&
        (!opts.manager || opts.manager === THREE.DefaultLoadingManager) &&
        THREE.DefaultLoadingManager.resolveURL(path) === path &&
        THREE.Cache.get(path) instanceof ArrayBuffer) {
      THREE.Cache.remove(path);
    }
    return loaded;
  }).catch(function (err) {
    if (templates.get(path) === pending) {
      templates.delete(path);
      // HTTP 200 уже поместил байты в THREE.Cache до parse(). После сбоя
      // повторная попытка должна снова пройти штатную HTTP-проверку ETag.
      THREE.Cache.remove(path);
    }
    throw failureOf(path, err);
  });
  templates.set(path, pending);
  return pending;
}

/* ══════════════════════════════════════════════════════════════════════════
   src/world/fabrics/glb.js · своя модель как объект комнаты.
   Файлы лежат в assets/models/props/ (список отдаёт serve.py → GET /__models),
   объект в room.json — запись { type: 'glb', url: 'assets/models/props/x.glb',
   scale: 1 }. Расширение выбирает загрузчик в ./model.js: .glb — GLTFLoader,
   .fbx — FBXLoader, поэтому тип «glb» и поле look.type «glb» принимают оба
   формата без особой ветки; имя типа — историческое, раздела по формату нет.
   Требования к модели: метры, низ на y = 0, центр по (0, 0) — те же, что у
   точки расширения registerGlb в ./materials.js.
   Загрузка асинхронная: файл грузится ровно один раз на url (кеш по url),
   каждый объект получает клон сцены. createGlb возвращает описание сразу —
   группу пустую, пока файл в полёте; готовность отдаётся обещанием
   api.ready (и дублируется в group.userData.glb.ready, как раньше).
   Ошибка загрузки пробрасывается отказом этого обещания (и повтором при
   следующем вызове: неудачный url из кеша вылетает).
   Файла нет по пути (проверка HEAD ответила 404/410) — это не ошибка сборки:
   объекта в комнате не должно пропадать из-за пропавшей модели, а 404 не
   должен повторяться на каждый вызов. Такой url разрешается пустой сценой
   (шаблон остаётся в кеше, второй проверки нет), а предупреждение печатается
   один раз за сессию (см. probeOf и missing ниже).
   Анимации клипов из файла (gltf.animations у .glb, animations у .fbx) —
   вместе с кешем сцены: клипы
   клонам не принадлежат, они общие на url. По готовности у копии создаётся
   THREE.AnimationMixer, а на каждый клип — AnimationAction; наружу они идут
   в { mixer, clips, actions }. Запуск действия — playAction(действие), где
   действие { clip, mode, speed }: loop — зациклено (LoopRepeat), once — один
   раз и держать последний кадр (LoopOnce + clampWhenFinished), onceReturn —
   один раз вперёд и обратно тем же клипом (по событию finished клип идёт с
   отрицательным темпом -speed и встаёт на нуле), иной mode — loop. speed —
   множитель темпа (setEffectiveTimeScale). Запущенное действие и его режим
   запоминаются в current/currentMode: по current переключение знает, какое
   действие играет (./builder.js: press «toggle» берёт следующее в списке).
   play(имя, opts) — прежняя форма: opts { once, speed, clamp }, булево вместо
   opts — once; оба пути запускают клип одинаково.
   По умолчанию ничего не проигрывается: момент и клип выбирает движок
   (./builder.js — поле anim объекта: actions/press/autoplay/speed).
   Запуск до готовности файла запоминается одной просьбой и исполняется по
   загрузке. Пауза и переключение — pause() и toggle(имя, opts) у того же
   описания: они работают с последним запущенным клипом (current).
   Масштаб — из данных объекта; единица здесь нейтральный множитель,
   как k === undefined ? 1 : k в ./materials.js, а не параметр стиля.
   Описание объекта (info) лежит на группе — group.userData.glb — и держит
   group, mixer и actions: это живой объект, а не данные, поэтому его нельзя
   ни сериализовать, ни клонировать вместе с узлом (three копирует userData
   через JSON). Клона сцен-шаблонов это не касается: шаблон кеша userData
   группы не имеет.
   Палитра не перекрашивает модель: материалы у GLB авторские. Она принимается
   ради общего контракта фабрик и проверяется, если передана.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
/* файл грузит одна точка на все форматы — ./model.js (.glb — GLTFLoader,
   .fbx — FBXLoader), клон даёт ./skinned.js (скелет — свой у каждой копии) */
import { loadModel } from './model.js';
import { paletteKey, markGlbTemplate } from './materials.js';
import { cloneModel } from '../skinned.js';

/* режимы действия (playAction → mode): loop — зациклено, once — один раз и
   держать последний кадр, onceReturn — один раз вперёд и обратно тем же
   клипом. Режим не несущий состояния: всё, что нужно возврату и переключению,
   лежит на самом описании (current, currentMode, currentSpeed, returning). */
const MODE_LOOP = 'loop';
const MODE_ONCE = 'once';
const MODE_ONCE_RETURN = 'onceReturn';

/* url → Promise<{ scene, clips }>: одна загрузка на файл, клон на каждый
   объект; клипы кладутся рядом со сценой и живут столько же.
   Неудачная загрузка из кеша удаляется — следующий вызов пробует файл снова. */
const templates = new Map();

/* url, про который сервер уже сказал «файла нет»: одно предупреждение на url
   за сессию. Шаблон с пустой сценой остаётся в templates, поэтому повторной
   проверки HEAD и повтора 404 нет: объект с пропавшей моделью тихо стоит в
   комнате пустой группой. */
const missing = new Set();

/* Файл есть ли: HEAD отдаёт заголовки, не отдавая байтов модели (serve.py
   отвечает на HEAD так же, как на GET). 404/410 — файла нет, грузить нечего.
   Прочий ответ (405 «HEAD не умею», 5xx, обрыв сети) — неизвестно: решает сама
   загрузка. Проверка не имеет права запретить модель, которая на самом деле
   есть. */
function probeOf(url) {
  return fetch(url, { method: 'HEAD', cache: 'no-store' }).then(function (res) {
    return !!res && (res.status === 404 || res.status === 410);
  }, function () {
    return false;
  });
}

/* Шаблон url: { scene, clips }. Нет файла — шаблон с пустой сценой и без
   клипов: createGlb получает обычную готовность, объект остаётся на месте
   (и встроенный вид по типу не подставляется — грузить вместо пропавшей
   модели нечего), а 404 не повторяется. */
function templateOf(url) {
  const cached = templates.get(url);
  if (cached) return cached;
  const pending = probeOf(url).then(function (gone) {
    if (gone) {
      if (!missing.has(url)) {
        missing.add(url);
        console.warn('[glb] файла модели «' + url + '» нет (404) — объект остаётся пустой группой');
      }
      return { scene: new THREE.Group(), clips: [] };
    }
    /* формат выбирает ./model.js по расширению: .glb и .fbx идут одним путём,
       собственной ветки по формату у объекта нет */
    return loadModel(url).then(function (loaded) {
      const scene = loaded.group;
      const clips = loaded.animations.slice();
      /* клоны делят с шаблоном геометрию и материалы (см. ниже cloneModel) —
         при смене комнаты их не освобождают (./materials.js: markShared) */
      markGlbTemplate(scene);
      return { scene: scene, clips: clips };
    });
  }).catch(function (err) {
    templates.delete(url);
    /* текст отказа даёт ./model.js: имя файла и причина уже в нём */
    throw err;
  });
  templates.set(url, pending);
  return pending;
}

function scaleOf(raw, tag) {
  if (raw === undefined || raw === null) return 1;
  const v = Number(raw);
  if (!Number.isFinite(v) || !(v > 0)) {
    throw new Error('[glb] объект «' + tag + '»: scale должен быть числом больше нуля');
  }
  return v;
}

/* Общий запуск клипа: имя (без имени — первый), режим, темп, держать ли кадр.
   Прочие действия останавливаются: ролик у модели один, и наложенных анимаций
   из двух клипов быть не должно. Один активный клип — так задумано; для
   нескольких одновременных нужен отдельный API (общий микшер с наложением и
   своим учётом весов), здесь такой не заводится. Повторный вызов того же
   клипа — с начала.
   Вызывается только при готовом микшере.
   once и onceReturn всегда держат последний кадр (clampWhenFinished):
   остановленный на середине ролик — это недоделанное движение. Явный clamp
   тоже держит кадр, но и без once.
   Запущенное действие и его режим запоминаются (current, currentMode,
   currentSpeed): по ним пауза, возврат onceReturn и переключение, без
   пересчёта имени клипа заново. */
function startAt(api, name, mode, speed, clamp) {
  const wanted = typeof name === 'string' ? name.trim() : '';
  const clip = wanted !== '' ? api.clips.find(function (c) { return c.name === wanted; }) : api.clips[0];
  if (!clip) return null;
  const action = api.actions[clip.name];
  if (!action) return null;
  for (const key of Object.keys(api.actions)) {
    if (api.actions[key] !== action) api.actions[key].stop();
  }
  action.reset();
  action.setLoop(mode === MODE_LOOP ? THREE.LoopRepeat : THREE.LoopOnce, mode === MODE_LOOP ? Infinity : 1);
  action.clampWhenFinished = mode !== MODE_LOOP || clamp;
  action.enabled = true;
  /* снятие паузы до setEffectiveTimeScale: у приостановленного действия темп 0 */
  action.paused = false;
  action.setEffectiveTimeScale(speed);
  api.current = action;
  api.currentMode = mode;
  api.currentSpeed = speed;
  api.returning = false;
  /* play() у AnimationAction возвращает само действие — запасной «|| action»
     был мёртвым кодом */
  return action.play();
}

/* Действие из данных объекта: { clip, mode, speed }. Имя клипа ищется так же,
   как у play: пусто — первый клип файла. Режим сводится к трём (normalizeMode),
   темп — speedOf. */
function startAction(api, raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return startAt(api, src.clip, normalizeMode(src.mode), speedOf(src.speed), false);
}

/* onceReturn: обратный ход тем же клипом. Действие доиграло вперёд и стоит на
   последнем кадре (clampWhenFinished), поэтому оно начинается заново с конца
   клипа и идёт с отрицательным темпом; на нуле three само зажмёт время и
   пришлёт finished — тогда api вернёт его в покой (см. finishAction). */
function playReturn(api, action) {
  action.reset();
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.enabled = true;
  action.paused = false;
  action.time = action.getClip().duration;
  action.setEffectiveTimeScale(-api.currentSpeed);
  api.returning = true;
  action.play();
}

/* finished от микшера: обратный ход onceReturn и покой после него. Событие
   приходит на любое доигранное действие, поэтому своё узнаём по current:
   остановленный клип текущим уже не считается, а смена действия гасит
   возврат (startAt снимает returning). */
function finishAction(api, action) {
  if (!action || action !== api.current) return;
  if (api.returning) {
    /* обратный ход дошёл до первого кадра: стоять, а не крутиться дальше */
    api.returning = false;
    action.paused = true;
    action.time = 0;
    return;
  }
  if (api.currentMode !== MODE_ONCE_RETURN) return;
  playReturn(api, action);
}

/* Режим действия: loop — по умолчанию, once, onceReturn. Прочее (в том числе
   «нет режима») — зациклено: у режима нет своего состояния, а гадать по
   незнакомой строке незачем — это забота билдера и его предупреждений. */
function normalizeMode(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === MODE_ONCE) return MODE_ONCE;
  if (text === MODE_ONCE_RETURN) return MODE_ONCE_RETURN;
  return MODE_LOOP;
}

/* Множитель темпа: нет числа или оно не положительное — 1. Это не параметр
   стиля, а множитель, который движок берёт из поля anim.speed. */
function speedOf(raw) {
  const speed = Number(raw);
  return Number.isFinite(speed) && speed > 0 ? speed : 1;
}

/* Один клип в прежней форме play(имя, opts): opts { once, speed, clamp },
   булево вместо opts — once. Возврата у этой формы нет: она знает только
   «один раз» и умеет держать кадр. */
function startClip(api, name, opts) {
  const o = playOpts(opts);
  return startAt(api, name, o.once ? MODE_ONCE : MODE_LOOP, o.speed, o.clamp);
}

/* Настройки запуска из второго аргумента play/toggle: старая форма — булево
   (once), новая — { once, speed, clamp }. */
function playOpts(raw) {
  if (raw === true) return { once: true, clamp: false, speed: 1 };
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    once: src.once === true,
    clamp: src.clamp === true,
    speed: speedOf(src.speed)
  };
}

/**
 * Объект из GLB-файла: группа с клоном сцены, масштаб применён к группе.
 * @param {string} kind имя объекта (тег из room.json) — уходит в имена узлов
 * @param {{ url: string, palette?: object, scale?: number }} spec
 *   url — путь к .glb или .fbx; scale — множитель габарита модели (по умолчанию 1)
 * @returns {{ group: THREE.Group, mixer: object|null, clips: Array<object>,
 *   actions: Object<string, object>, current: object|null,
 *   currentMode: string, currentSpeed: number, returning: boolean,
 *   playAction: function(object): (object|null),
 *   play: function(string=, (object|boolean)=): (object|null),
 *   pause: function(): (object|null), toggle: function(string=, object=): (object|null),
 *   ready: Promise<object>, url: string, scale: number, loaded: boolean,
 *   error: Error|null }}
 *   group — пустая, пока файл грузится; mixer и clips появляются по готовности
 *   (нет клипов в файле — mixer null и clips пуст). playAction({ clip, mode,
 *   speed }) — действие объекта: mode loop/once/onceReturn (иное — loop), без
 *   clip первый клип файла. play(имя, opts) — прежняя форма: opts { once,
 *   speed, clamp }, булево вместо opts — once. Оба возвращают AnimationAction
 *   либо null (null и если файл ещё грузится: просьба исполнится по
 *   готовности). current — последний запущенный клип, currentMode и
 *   currentSpeed — его режим и темп: pause() ставит его на паузу, toggle()
 *   снимает с паузы или ставит, а доигранный ролик начинает с начала;
 *   returning — идёт обратный ход onceReturn. ready разрешается этим же
 *   описанием; отказ — в error.
 */
export function createGlb(kind, spec) {
  const opts = spec && typeof spec === 'object' ? spec : {};
  const tag = typeof kind === 'string' && kind.trim() !== '' ? kind.trim() : 'glb';
  const url = typeof opts.url === 'string' ? opts.url.trim() : '';
  if (url === '') throw new Error('[glb] объект «' + tag + '»: не задан url модели');
  const scale = scaleOf(opts.scale, tag);
  if (opts.palette) paletteKey(opts.palette);

  const group = new THREE.Group();
  group.name = tag + ':' + url;
  group.scale.setScalar(scale);

  const info = {
    group: group,
    mixer: null,      /* THREE.AnimationMixer копии — по готовности, если есть клипы */
    clips: [],        /* клипы файла: общие на url, как и сцена в кеше */
    actions: {},      /* имя клипа → AnimationAction */
    current: null,    /* последнее запущенное действие: пауза и toggle идут по нему */
    currentMode: MODE_LOOP,   /* режим current: по нему возврат onceReturn */
    currentSpeed: 1,          /* темп current: им же идёт обратный ход */
    returning: false,         /* current сейчас идёт назад (onceReturn) */
    url: url, scale: scale, palette: opts.palette || null, loaded: false, error: null, ready: null
  };
  /* просьба проиграть до готовности файла: play/playAction зовут сразу после
     createGlb, а клипы появляются по загрузке — запоминаем и играем позже.
     Хранится последняя просьба: повтор до загрузки её заменяет, как и раньше. */
  info.request = null;
  info.play = function (name, playOptions) {
    if (!info.mixer) { info.request = { name: name, opts: playOptions }; return null; }
    return startClip(info, name, playOptions);
  };
  /* Действие из данных объекта (anim.actions[] в ./builder.js): имя клипа,
     режим и темп. Возврат и хранение состояния — в startAt/playReturn. */
  info.playAction = function (action) {
    if (!info.mixer) { info.request = { action: action }; return null; }
    return startAction(info, action);
  };
  /* Пауза последнего клипа: действие остаётся выбранным, микшер продолжает
     крутиться — снимает паузу toggle. */
  info.pause = function () {
    if (!info.current) return null;
    info.current.paused = true;
    return info.current;
  };
  /* Переключение: нет клипа — запуск (плюс просьба до готовности файла),
     идёт — пауза, на паузе или доигран — снова играет. Доигранный одиночный
     ролик стоит на последнем кадре (clampWhenFinished), поэтому он
     перезапускается, а не продолжается с конца. Снятие с паузы возвращает
     темп currentSpeed: после обратного хода onceReturn он отрицательный. */
  info.toggle = function (name, playOptions) {
    const action = info.current;
    if (!action) return info.play(name, playOptions);
    if (action.paused || !action.isRunning()) {
      if (action.time >= action.getClip().duration) return info.play(name, playOptions);
      action.paused = false;
      action.setEffectiveTimeScale(info.currentSpeed);
      action.play();
      return action;
    }
    action.paused = true;
    return action;
  };
  /* прежний контракт: описание лежит на самой группе — по нему ./builder.js
     находит обещание готовности у вида и у определения библиотеки */
  group.userData.glb = info;

  info.ready = templateOf(url).then(function (template) {
    /* клон с учётом скелета: скиннед-модель (../skinned.js) копируется через
       cloneSkinned, иначе две копии делили бы скелет и двигались синхронно */
    const copy = cloneModel(url, template.scene);
    copy.name = tag + ':mesh';
    copy.traverse(function (child) {
      if (child.isMesh) { child.castShadow = true; child.receiveShadow = true; }
    });
    group.add(copy);

    /* клипы файла — на копию сцены: у каждой модели свой микшер, поэтому две
       копии одного файла играют независимо */
    info.clips = template.clips.slice();
    if (info.clips.length) {
      info.mixer = new THREE.AnimationMixer(copy);
      for (const clip of info.clips) info.actions[clip.name] = info.mixer.clipAction(clip);
      /* доигранное действие: обратный ход onceReturn и остановка в нуле */
      info.mixer.addEventListener('finished', function (event) {
        finishAction(info, event.action);
      });
    }
    info.loaded = true;
    /* просьба проиграть, сделанная до загрузки, исполняется здесь */
    if (info.request && info.mixer) {
      const asked = info.request;
      info.request = null;
      if (asked.action) startAction(info, asked.action);
      else startClip(info, asked.name, asked.opts);
    }
    return info;
  }, function (err) {
    info.error = err;
    throw err;
  });
  /* Пустой обработчик: createGlb без подписки на ready не должен валить консоль
     unhandled-отказом. Сам отказ остаётся доступен любому подписчику ready. */
  info.ready.catch(function () {});

  return info;
}

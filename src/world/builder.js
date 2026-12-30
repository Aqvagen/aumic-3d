/* ══════════════════════════════════════════════════════════════════════════
   src/world/builder.js · сборка комнаты из данных мира.
   Вход: комната из loadWorld() (см. ./loader.js), палитра модуля и THREE.
   Выход: группа с геометрией, коллайдеры-прямоугольники, карта тегов для
   взаимодействия и список предупреждений.
   Свет билдер не создаёт: ламп в кадре нет, источники света ставит только
   ./lighting3.js. Здесь нет ни чисел-констант, ни своих материалов: размеры
   и цвета берутся из assets/data (fabrics через ./fabrics/materials.js).
   Координаты узлов — мировые: группа комнаты стоит в (0,0,0), а rect.x/rect.z
   уже учтены в позициях пола, стен, дверей и пропсов. Иначе props отдавал бы
   движку локальные точки, и он искал бы дверь не там, где она стоит
   (начало луча, ближайший объект, кольцо фокуса — всё через node.position).
   Ключ объекта (props, PROPS, данные комнаты) — одно правило на весь мир:
   ./contracts.js keyOf (id → tag → type#index). Здесь оно только используется:
   своего правила ключа в этом файле нет.
   Пол строится фабрикой пола по rect.w/rect.d;
   ключ room.floor пока не различается фабрикой — это её дело, а не билдера.
   Внутренняя стена (objects с type «wall») собирается той же fabrics/wall.js:
   длина из w, высота из h, ось из rotation; узел зовётся «wall:<тег>» — по
   этому префиксу ./index.js собирает коллайдеры-стены для движка.
   Свой объект (objects с type «custom») собирается фабрикой из реестра
   ./fabrics/custom.js по полю kind: params объекта уходят в фабрику как есть,
   палитра — как есть; неизвестный kind — предупреждение и пропуск. Фабрики
   лежат в ./fabrics/custom-core.js, его registerAll зовётся здесь один раз при
   загрузке модуля. Коллайдер — по габаритам собранной группы, как у пропсов.
   Объект из библиотеки (objects с type «library», поле kind — id определения из
   assets/data/props-library.json) собирается ./fabrics/library.js: там же два
   вида источника — json-части и .glb. Неизвестный kind — предупреждение и
   пропуск. Коллайдер — по габаритам: у json-объекта сразу, у .glb — по
   готовности модели, как у типа «glb».
   Светильник (objects с type «light») — единственный объект, который приносит в
   комнату свой источник света: точечный PointLight по полям блока light
   ({ color, intensity, distance, decay, castShadow }, умолчания — раздел
   lightObject файла assets/data/lighting.json). Вид: модель из поля model, а
   без неё — маленький светящийся шар-заглушка. Объект не интерактивен и в
   коллайдеры не идёт: в props он не ложится вовсе, поэтому луч и нажатие его
   не находят. Сделанные им источники возвращаются полем lights результата:
   ./index.js отличает по нему свой свет комнаты от чужого (dropAlienLights),
   иначе кадровый фильтр снял бы светильник со сцены. В updatables светильник
   попадает только при castShadow: там функция кадра следит, сдвинулся ли
   источник, и только тогда просит пересобрать его карту теней.
   Третий вид источника — js: код assets/props-code/<file>.js, его собирает
   ./fabrics/jscode.js асинхронно (файл читается fetch-ем из serve.py). Объект
   с таким источником встаёт в сцену сразу пустой группой «library:<тег>», а
   содержимое приходит по готовности кода; update из кода копится в список
   updatables, который buildRoom возвращает наружу (./index.js зовёт его в
   кадре). Ошибка чтения или выполнения — предупреждение, объект остаётся
   пустым: чужая ошибка не повод не собрать комнату.
   Процедурное движение (поле motion): у объекта без клипов и без модели —
   обычный примитив, коробка, дверь — простое движение из данных:
   motion { type: 'spin'|'sway'|'pulse', axis, speed, amplitude, offset }, см.
   ./motion.js. Функция кадра оттуда идёт в тот же updatables: ./index.js зовёт
   её каждый кадр, как update кода и mixer .glb. Битые данные движения —
   предупреждение и статичный объект: движение не повод не собрать комнату.
   Анимации .glb: у модели с клипами mixer.update(dt) идёт в тот же список
   updatables (кадр), а действия запускаются по полю anim объекта — настройка
   без правки кода: anim { actions: [{ name, clip, mode }], press, speed,
   autoplay }. Действие — клип файла (clip; пусто — первый клип) со своим
   режимом: loop — зациклено (по умолчанию), once — один раз и держит
   последний кадр, onceReturn — вперёд и обратно тем же клипом; toggle у самого
   действия значит once (переключение — это режим нажатия, press). press —
   что делает нажатие E: toggle — следующее действие по кругу, first — первое,
   имя действия — оно само; speed — множитель темпа, общий на объект (по
   умолчанию 1); autoplay — какое действие играет сразу: имя действия, false —
   ничего, без поля — ничего у новой формы (что играть сразу, решает автор
   данных) и первое действие у прежней. Прежняя форма поля — { clip, mode,
   autoplay, speed, onPress } и просто имя клипа (anim: 'Open'), animOnce:
   true — один раз; она приводится к новой форме здесь, в animSpecOf.
   Настройка ложится на узел (userData.anim) и там же функция нажатия
   (userData.pressAnim): по этим полям ./index.js берёт объект в интерактивные,
   а ./engine.js нажимает. Поля anim/animOnce читаются здесь, потому что клип
   выбирает билдер, а не движок: объект работает без настройки. Смотри
   wireGlbAnimation.
   Внешность объекта — поле look: { type: 'native'|'glb'|'library'|'js', … }.
   Выбор вида — одно место, visualOf: сначала look, затем старое поле model
   (путь к .glb/.fbx, совместимая форма), затем встроенная фабрика по типу. Внешность
   заменяет только вид: тип, тег, переход, доступ, коллизия и поля квестов
   остаются в данных объекта и читаются движком мимо узла. Структура видом не
   подменяется: у перегородки (type «wall») проём и габарит задаёт сама стена —
   look и model там не читаются, о чём предупреждение. У двери внешность
   заменяет полотно, проём по-прежнему считает doorSpec. Неудача внешности (нет
   url/kind/file, определения нет, код не собрался, модель не загрузилась) —
   предупреждение и встроенный вид по типу, а не пустота: комната собирается.
   Коллайдер любого объекта (включая модель и код): solid: false — объект
   непроходимым не становится; collider { w, d } — прямоугольник заданного
   размера вместо габарита; colliderOffset { x, z } — смещение от точки
   объекта. Поля читаются здесь, потому что коллайдеры собирает билдер.
   Поля для квестов — event (событие), gives (id предмета), visibleIf (строка
   условия) — копируются в userData узла из props: по узлу их читает движок
   (World.interactives, ./index.js), сам он условие не вычисляет.
   Поле interactive (галочка «Интерактивен» в tools/level-editor.html) тоже
   ложится на узел: false — объект остаётся в сцене, но событие и анимация
   нажатия не работают (явный запрет главнее полей), true — взаимодействие есть
   и без них. Что именно считается взаимодействием, решает ./index.js.
   Персонажи комнаты (room.npcs) собираются отдельным проходом: запись
   { id, x, z, rot, dialogue, model|look, name } — место в мировых метрах и
   поворот в радианах, как position/rotation у объектов. Модель — .glb или
   .fbx из поля model (строка-путь либо запись { url, height }, как у
   персонажей data.js; ещё look: строка-путь или { type: 'glb', url }) —
   формат выбирает fabrics/model.js по расширению; нет её или она не
   загрузилась — копия модели героя со скелетом (createPlayer, ./player.js),
   у которой сразу играет idle. Своя модель персонажа живёт в CHARACTERS
   (src/data.js) по id записи: если url не как у героя (охранник — security.fbx),
   персонаж собирается механикой героя (createPlayer: клипы idle/run/… и
   текстуры model.texture с PBR-картами), а не копией героя — иначе у комнаты
   не было бы ни клипов, ни albedo. Узел ложится в props по id и помечается
   интерактивным (userData.interactive): у персонажа есть диалог, и движок
   нажимает его по этому ключу (./engine.js), а сам диалог отдаётся узлу полем
   userData.dialogue. Коллайдера у NPC нет: персонаж — не препятствие, сквозь
   него проходят. Строковая запись (прежняя форма room.npcs) пропускается
   предупреждением: места у неё нет.
   Враги комнаты (room.enemies) собираются тем же проходом рядом с
   персонажами: запись { id, enemy, x, z, rot, patrol, model }. enemy — тип
   врага (ключ раздела enemies файла assets/data/combat.json), patrol — его
   поле боя: здесь не читается, сборка вида о маршруте ничего не знает. Место и
   поворот — как у персонажа: мировые метры, радианы, y = 0 либо поле y.
   Вид выбирает расширение пути model: .js — код assets/props-code, его
   собирает ./fabrics/jscode.js (имя кода — имя файла без папки и расширения:
   по нему /__code отдаёт текст); .glb/.fbx — файл модели через
   ./fabrics/model.js, копия из шаблона (cloneModel: у скиннед-модели свой
   скелет), шаблон и клипы файла кэшируются на url, как у персонажа. Враг,
   чей тип есть в CHARACTERS со своей моделью (охранник: guard → security.fbx
   со скелетом Mixamo), а путь model записи совпадает с моделью персонажа,
   собирается тем же путём, что персонаж (attachEnemyCharacter: loadFBXCharacter
   из ./player.js) — скелет, клипы idle/fire/hit/death и PBR-текстуры. Ручка
   клипов ложится на узел (userData.enemyActor), её зовёт ./engine.js в бою;
   у врагов-заглушек (дрон, турель) её нет. Нет
   модели или она не собралась (файл не загрузился, код упал) — маленький
   красный куб-заглушка: враг остаётся на своём месте, а не пропадает, а
   предупреждение называет причину.
   Код врага исполняется на каждый экземпляр, а не клонируется: его update
   замкнут на узлы своего экземпляра (качание корпуса, винты дрона), и копия
   узла осталась бы неподвижной. Модель .glb наоборот клонируется с шаблона:
   файл грузится один раз на url.
   Узел врага помечен userData.enemy (тип), userData.tag (id записи) и
   userData.isEnemy = true: по ним врага отличают свои и цели боя. В props он
   не ложится и интерактивным не становится (userData.interactive = false): с
   врагом не говорят, нажатие и диалог — только у персонажа. Коллайдер — по
   габариту собранного узла, считается по готовности вида; прямоугольник идёт
   в colliders с полями enemy: true и tag: по ним цель боя отличается от
   мебели. Персонаж препятствием не был, враг есть: сквозь него не проходят.
   ══════════════════════════════════════════════════════════════════════════ */

import {markCorpseNode,settleCorpseNode} from './corpse-scene.js';
import { createFloor } from './fabrics/floor.js';
import { createWall } from './fabrics/wall.js';
import { createBlock, createCrate, createDoor, createLocker, createTerminal, createAdminAssembly, createExamAssembly, createWaitingSeats, createIntakeLocker, createSupplyDispenser, createArrivalFixture, groupFaces, fitWallProfiles, fitEquipment, fitAresBay, fitCalibrationBay } from './fabrics/props.js';
import { createPrimitive } from './fabrics/primitives.js';
import { createGlb } from './fabrics/glb.js';
/* модель грузит одна точка на все форматы: .glb и .fbx (fabrics/model.js) */
import { loadModel } from './fabrics/model.js';
import { initialCharacterPreloadPlan } from './initial-model-priority.js';
import { publishCharacter, roomCharacterWork, stageCharacterMaps } from './character-preparation.js';
import { deferSkinSphere } from './skin-bounds.js';
import { modelLoadTrace } from '../engine/model-load-trace.js';
/* клон модели: скиннед-модель получает свой скелет (./skinned.js) */
import { cloneModel } from './skinned.js';
import { createCustom, registerCustom } from './fabrics/custom.js';
import { createFromLibrary, sourceOf } from './fabrics/library.js';
import { createFromCode } from './fabrics/jscode.js';
import { applyMotion } from './motion.js';
/* слияние статической геометрии: один меш на материал вместо десятков
   (./fabrics/merge.js); зовётся по концу сборки и по готовности каждой модели */
import { mergeStatic } from './fabrics/merge.js';
import { addWayfindingMesh } from './wayfinding.js';
import { registerAll } from './fabrics/custom-core.js';
import { createPlayer } from './player.js';
import { createMiraTypingContact, createMiraV2TypingContact, createKeyboardContact } from './mira-typing-contact.js';
import { createArrivalAttention } from './arrival-attention.js';
import { createVonomTerminalContact } from './vonom-terminal-contact.js';
import { interactionAnchor } from './npc-routines.js';
import { CHARACTERS, LEGACY_NOA_COPY } from '../data.js';
import { keyOf } from './contracts.js';
import { FABRICS, hasWallStyle, WALL_STYLE_DEFAULT } from './fabrics/materials.js';
import LIBRARY_JSON from '../../assets/data/props-library.json' with { type: 'json' };
import LIGHTING from '../../assets/data/lighting.json' with { type: 'json' };
import { roomVisual } from './lighting3.js';
import { createTurretPresentation } from './turret-presentation.js';
import {createDroneVisualPresentation,isAresPhantomVisual,LEGACY_DRONE_VISUAL_URL} from './drone-visual.js';

/* Библиотека определений — переменная: правка props-library.json (?dev)
   подменяет её (reloadLibraryDefinitions), не перезагружая страницу.
   Сборка комнаты читает LIBRARY на каждый объект, поэтому следующая же сборка
   берёт новое определение. */
let LIBRARY = LIBRARY_JSON;

/* тип объекта → фабрика из ./fabrics/props.js; двери и перегородки — отдельными ветками */
const PROP_FACTORIES = { terminal: createTerminal, locker: createLocker, crate: createCrate };
/* Проёмы: дверь, шлюз и лифт — одна и та же дверь с разными габаритами, отдельной
   фабрики у шлюза и лифта нет. Набор обязан совпадать с DOOR_TYPES в ./loader.js
   (там по нему ищутся теги переходов) и с world.schema.json. */
const DOOR_TYPES = new Set(['door', 'airlock', 'lift']);

/* Вид из библиотеки сохраняет профиль и при старом model с вариантом GLB.
   Копия настроек своя у каждого экземпляра, в том числе после dev-перезагрузки. */
function fitRoomEquipment(node, object) {
  if (!object || DOOR_TYPES.has(object.type) || object.finish === false) return;
  const kind = object.look?.type === LOOK_LIBRARY ? object.look.kind : object.kind;
  const settings = LIBRARY._finish ?? LIBRARY_JSON._finish;
  const preset = kind ? LIBRARY[kind]?.finish : settings[object.type];
  if (preset === false && object.finish == null) return;
  const finish = { ...LIBRARY_JSON._finish.defaults, profile: kind || object.type };
  for (const source of [settings.defaults, preset, object.finish]) {
    if (!isPlainObject(source)) continue;
    if (source.enabled === false) return;
    if (isId(source.profile)) finish.profile = source.profile.trim();
    for (const key of Object.keys(LIBRARY_JSON._finish.defaults)) {
      if (Number.isFinite(source[key])) finish[key] = Math.max(0, Math.min(1, source[key]));
    }
  }
  fitEquipment(node, object, finish);
  if (kind === 'bench_locker_arrival') return;
  const opts = { mergePivots: true };
  const clusters = object.finish?.clusters ?? preset?.clusters;
  if (clusters && node.userData.glb?.url?.endsWith('/mycofarms-shelf-k2.glb')) {
    // У этого GLB нет имён материалов. Шляпки и конденсат сортируются
    // по каждому горшку, брызги по форсунке. Стекло, туман и клипы отдельно.
    opts.transparentGroup = (mesh, material) => {
      const parent = mesh.parent;
      if (material.opacity === clusters.capOpacity && /^Shelf_\d+$/.test(parent.parent?.name)) return parent.id;
      if (material.opacity !== clusters.dropOpacity) return null;
      if (/^Nozzle_\d+$/.test(parent.name)) return parent.id;
      if (!/^Shelf_\d+$/.test(parent.name) || !(clusters.potStepM > 0)) return null;
      const pot = Math.round(mesh.position.x / clusters.potStepM);
      return [parent.id, pot, mesh.position.z > clusters.rimDepthM].join(':');
    };
  }
  return opts;
}
const WALL_TYPE = 'wall';   /* внутренняя стена: fabrics/wall.js, не props.js */
/* Тип стены — поле style объекта: запись fabrics.wall.styles файла
   assets/data/textures.json. Здесь только проверка «такой тип есть в данных»:
   вид собирает fabrics/wall.js. Незнакомый тип — предупреждение и styleDefault:
   кривой стиль стены не повод не собрать комнату. */
const WALL_STYLE_FIELD = 'style';
/* Толщина полотна стены из объекта (поле thickness, метры): стены-арены в метр.
   Нет поля или не положительное число — толщина типа из fabrics.wall.styles. */
const WALL_THICKNESS_FIELD = 'thickness';
/* ── дверь с состоянием ────────────────────────────────────────────────────
   Поле state объекта: «открыта» или «закрыта» — начальное состояние двери,
   стоящей в перегородке внутри комнаты. Набор и умолчание —
   fabrics.props.door.{states, stateDefault} файла assets/data/textures.json.
   Закрытая дверь — препятствие: её прямоугольник идёт в World.colliders
   (./index.js, World.doors), открытая — проход. Дверь в стене периметра —
   всегда проход: проём в стене комнаты, коллайдера у неё нет, иначе закрытая
   дверь заперла бы комнату. «В перегородке» значит дальше от стены комнаты,
   чем fabrics.props.door.interiorGapM: тогда проём в периметре не режется, а
   полотно ставится по собственным координатам объекта. */
const DOOR_STATE_FIELD = 'state';
const DOOR_STATE_OPEN = 'open';
const DOOR_STATE_CLOSED = 'closed';
const DOOR_CONFIG = FABRICS.props && FABRICS.props.door && typeof FABRICS.props.door === 'object'
  ? FABRICS.props.door : {};
const DOOR_STATE_LIST = asArray(DOOR_CONFIG.states).filter(function (v) { return isId(v); });
const DOOR_STATE_DEFAULT = DOOR_STATE_LIST.indexOf(DOOR_CONFIG.stateDefault) >= 0
  ? DOOR_CONFIG.stateDefault : DOOR_STATE_OPEN;
const DOOR_INTERIOR_GAP = num(DOOR_CONFIG.interiorGapM, 0);
/* Препятствия боя: укрытие, препятствие, бортик. Набор — ключи
   fabrics.props.blocks файла assets/data/textures.json (без «_»-пояснений).
   Объекты не интерактивны, но с коллизией: в коллайдеры они идут общим
   проходом solids, как мебель, — обход (A*) и выталкивание работают. */
const BLOCK_TYPES = (function () {
  const src = FABRICS.props && FABRICS.props.blocks && typeof FABRICS.props.blocks === 'object'
    ? FABRICS.props.blocks : {};
  return Object.keys(src).filter(function (key) { return key.indexOf('_') !== 0; });
})();
const BLOCK_TYPE_SET = new Set(BLOCK_TYPES);
const FLOOR_NAME = 'floor';   /* узел пола: fabrics/floor.js — контракт ./index.js */
const LAMP_TYPE = 'lamp';   /* не строится: лампы в кадре нет */
const PRIMITIVE_TYPE = 'primitive';   /* объект из коробок: fabrics/primitives.js */
const LIGHT_TYPE = 'light';   /* светильник: PointLight + модель или шар-заглушка */
const CUSTOM_TYPE = 'custom';   /* свой JS-объект: fabrics/custom.js по полю kind */
const GLB_TYPE = 'glb';   /* своя модель из assets/models/props/: fabrics/glb.js */
const LIBRARY_TYPE = 'library';   /* определение из props-library.json: fabrics/library.js */
/* источник определения библиотеки — код из assets/props-code/*.js: асинхронная
   сборка ./fabrics/jscode.js, своего узла фабрика не даёт раньше промиса */
const JS_SOURCE = 'js';
/* тип внешности (поле look): native — встроенная фабрика по типу; glb — своя
   модель; library — определение из props-library.json; js — код из
   assets/props-code/*.js. Иной type — предупреждение и встроенный вид. */
const LOOK_NATIVE = 'native';
const LOOK_GLB = 'glb';
const LOOK_LIBRARY = 'library';
const LOOK_JS = 'js';
/* поля квестов: строки объекта, которые движок читает у узла в userData */
const QUEST_FIELDS = ['event', 'gives', 'visibleIf'];
/* поля клипа GLB: anim — настройка анимации объекта (см. animSpecOf):
   { actions: [{ name, clip, mode }], press, speed, autoplay }. Прежняя форма —
   { clip, mode, autoplay, speed, onPress } и просто имя клипа (anim: 'Open');
   animOnce: true — клип один раз. Обе формы приводятся к новой в animSpecOf;
   на узле (userData.anim) лежит уже новая, функция нажатия — в
   userData.pressAnim: по ним ./index.js берёт объект в интерактивные, а
   ./engine.js нажимает. */
const ANIM_FIELD = 'anim';
const ANIM_ONCE_FIELD = 'animOnce';
const ANIM_ACTIONS_FIELD = 'actions';
const ANIM_PRESS_FIELD = 'press';
const ANIM_AUTOPLAY_FIELD = 'autoplay';
const ANIM_NAME_FIELD = 'name';
const ANIM_CLIP_FIELD = 'clip';
const ANIM_MODE_FIELD = 'mode';
/* режимы действия (anim.actions[].mode): loop — зациклено (по умолчанию),
   once — один раз и держит последний кадр, onceReturn — вперёд и обратно тем
   же клипом, toggle — переключаться между действиями: у самого действия это
   значит once, потому что переключение — свойство нажатия (press), а не ролика.
   trigger — прежняя запись «сам не играет, ждёт нажатия»: приводится к once. */
const ANIM_MODE_LOOP = 'loop';
const ANIM_MODE_ONCE = 'once';
const ANIM_MODE_ONCE_RETURN = 'onceReturn';
const ANIM_MODE_TOGGLE = 'toggle';
const ANIM_MODE_TRIGGER = 'trigger';
const ANIM_MODES = new Set([ANIM_MODE_LOOP, ANIM_MODE_ONCE, ANIM_MODE_ONCE_RETURN, ANIM_MODE_TOGGLE]);
/* press: toggle — следующее действие по кругу, first — первое действие */
const ANIM_PRESS_TOGGLE = 'toggle';
const ANIM_PRESS_FIRST = 'first';
/* множитель темпа клипа по умолчанию — как записан в файле */
const ANIM_SPEED_DEFAULT = 1;
/* поле простого движения объекта: motion { type: 'spin'|'sway'|'pulse', axis,
   speed, amplitude, offset } — процедурная анимация узла без клипов, см.
   ./motion.js. Пишется редактором уровней (tools/level-editor.html, блок
   «Простое движение» у объекта без модели); читается здесь, потому что
   функцию кадра в updatables кладёт билдер. */
const MOTION_FIELD = 'motion';
/* префиксы имён узлов, нарисованных не встроенной фабрикой: model:<тег> —
   вид-моделью (look.glb или старое model), library:<тег> — определением
   библиотеки, code:<тег> — кодом из assets/props-code */
const MODEL_NAME_PREFIX = 'model:';
const LIBRARY_NAME_PREFIX = 'library:';
const CODE_NAME_PREFIX = 'code:';
/* префикс имён узлов персонажей: «npc:<id>». Не контракт движка — так NPC
   отличим в отчётах и обходе сцены; в props он лежит по id (ключ нажатия). */
const NPC_NAME_PREFIX = 'npc:';
/* ── враг комнаты (room.enemies) ──────────────────────────────────────────
   id — ключ записи (он же userData.tag), enemy — тип врага (ключ раздела
   enemies файла assets/data/combat.json), model — путь к модели или коду.
   Префикс имени узла «enemy:<id>» — не контракт движка: так враг отличим в
   обходе сцены и в отчётах, в props он не ложится. */
const ENEMY_NAME_PREFIX = 'enemy:';
const ENEMY_TYPE_FIELD = 'enemy';
const ENEMY_MODEL_FIELD = 'model';
/* расширение модели-кода: такой файл собирает ./fabrics/jscode.js, остальные
   пути идут в ./fabrics/model.js (.glb/.fbx — формат выбирается там) */
const ENEMY_CODE_EXT = 'js';
const ENEMY_MODEL_KIND = 'model';
/* ── заглушка врага ───────────────────────────────────────────────────────
   Модели нет или она не собралась — враг виден маленьким красным кубом, а не
   пустым местом; низ куба на полу узла. Раздела под эти числа в assets/data
   пока нет, поэтому они стоят здесь как запасной вид, а не как настройка:
   появится раздел — читаться будет из него (как lightObject.stub у светильника).
   Красный — отличие врага от своих, тот же приём, что у красного маркера в
   коде моделей врагов (assets/props-code/enemy-*.js). */
const ENEMY_STUB_SIZE_M = 0.4;
const ENEMY_STUB_COLOR = '#ff2b2b';
const ENEMY_STUB_NAME = 'enemy-stub';
/* префикс имён узлов светильника: «light:<тег>». Не контракт движка — так
   источник виден в обходе сцены и в отчётах; ключ props светильнику не нужен. */
const LIGHT_NAME_PREFIX = 'light:';
/* ── светильник: поля блока light объекта ────────────────────────────────
   color — цвет (hex), intensity — яркость, distance — радиус действия в
   метрах, decay — затухание (0 — без затухания, 2 — физическое),
   castShadow — отбрасывает тени. Умолчания — раздел lightObject файла
   assets/data/lighting.json: поля нет в данных — свет берётся оттуда, и
   чисел в коде не появляется. stub — вид заглушки, когда модели нет. */
const LIGHT_FIELD = 'light';
const LIGHT_COLOR_FIELD = 'color';
const LIGHT_INTENSITY_FIELD = 'intensity';
const LIGHT_DISTANCE_FIELD = 'distance';
const LIGHT_DECAY_FIELD = 'decay';
const LIGHT_SHADOW_FIELD = 'castShadow';
const LIGHT_DEFAULTS = isPlainObject(LIGHTING.lightObject) ? LIGHTING.lightObject : {};
const LIGHT_STUB = isPlainObject(LIGHT_DEFAULTS.stub) ? LIGHT_DEFAULTS.stub : {};
/* сдвиг источника меньше этого (м²) карту теней не пересобирает: светильник
   стоит на месте, а PointLight тратит на тень шесть граней куба */
const LIGHT_SHADOW_EPS_SQ = 1e-6;
/* префикс имён стен — контракт с ./index.js: collectWalls() берёт габариты
   узлов «wall:*» и отдаёт движку как World.colliders (type 'wall') */
const WALL_NAME_PREFIX = 'wall:';
const SIDES = ['n', 's', 'w', 'e'];

/* Свои фабрики регистрируются один раз при загрузке модуля: единственный
   источник — ./fabrics/custom-core.js, туда дописывают фабрики. Битая
   регистрация падает громко: тихо пустого реестра не бывает. */
registerAll(registerCustom);

/* ── служебное ─────────────────────────────────────────────────────────── */
function num(v, dflt) { return typeof v === 'number' && Number.isFinite(v) ? v : dflt; }

function isId(v) { return typeof v === 'string' && v.trim() !== ''; }

function asArray(v) { return Array.isArray(v) ? v : []; }

function has(map, key) { return Object.prototype.hasOwnProperty.call(map, key); }

/* plain object: не массив, не null — форма look и подобных записей */
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/* текст ошибки: у Error есть message, прочие значения просто строка */
function msgOf(err) { return err && err.message ? err.message : String(err); }

/* Функция кадра в updatables с именем узла: ./index.js (reportCodeError)
   пишет ошибку один раз на узел, поэтому ключ едет вместе с функцией. Без
   имени все ошибки списка слились бы в одну запись консоли. */
function updatable(list, tag, fn) {
  if (typeof fn !== 'function' || !Array.isArray(list)) return null;
  fn.tag = isId(tag) ? tag : '';
  list.push(fn);
  return fn;
}

/* ключ props/PROPS объекта — ./contracts.js keyOf (id → tag → type#index);
   своего правила здесь нет: одна таблица ключей на сборку и на данные */

/* ── стороны комнаты в локальных координатах (центр 0,0) ──────────────── */
/* fixed — координата стены по нормали, from/to — пролёт вдоль стены */
function sideInfo(side, w, d) {
  if (side === 'n') return { axis: 'x', fixed: -d / 2, from: -w / 2, to: w / 2 };
  if (side === 's') return { axis: 'x', fixed: d / 2, from: -w / 2, to: w / 2 };
  if (side === 'w') return { axis: 'z', fixed: -w / 2, from: -d / 2, to: d / 2 };
  return { axis: 'z', fixed: w / 2, from: -d / 2, to: d / 2 };
}

/* Ближайшая стена к точке (lx, lz). При равных расстояниях побеждает порядок
   SIDES (['n', 's', 'w', 'e']): сравнение строгое, поэтому угол комнаты, где
   две стены одинаково близко, всегда встаёт на 'n' — это не ошибка выбора, а
   заданный приоритет (S раньше W и E, W раньше E). */
function nearestSide(lx, lz, w, d) {
  const dist = {
    n: Math.abs(lz + d / 2),
    s: Math.abs(lz - d / 2),
    w: Math.abs(lx + w / 2),
    e: Math.abs(lx - w / 2)
  };
  let best = SIDES[0];
  for (const side of SIDES) if (dist[side] < dist[best]) best = side;
  return best;
}

/* ── стены с проёмами ─────────────────────────────────────────────────── */
/* проём — отрезок вдоль стены: от along - half до along + half */
function wallSegments(span, openings) {
  const out = [];
  const sorted = openings.slice().sort((a, b) => a.from - b.from);
  let cursor = span.from;
  for (const gap of sorted) {
    const from = Math.max(cursor, gap.from);
    if (from > cursor) out.push([cursor, from]);
    cursor = Math.max(cursor, gap.to);
  }
  if (cursor < span.to) out.push([cursor, span.to]);
  return out;
}

function addWalls(group, geo, palette, openingsBySide, colliders, warn) {
  const { w, d, h, cx, cz } = geo;
  const thickness = num(FABRICS.wall && FABRICS.wall.thicknessM, 0);
  if (!(h > 0)) { warn('room.h не задан — стены не построены'); return; }

  for (const side of SIDES) {
    const info = sideInfo(side, w, d);
    const segs = wallSegments(info, asArray(openingsBySide[side]));
    for (const [a, b] of segs) {
      const len = b - a;
      /* огрызок короче толщины стены не построить: фабрика требует w > 0 и смысла в нём нет */
      if (len <= thickness) continue;
      const mid = (a + b) / 2;
      const face = side === 'n' || side === 'w' ? 1 : -1;
      const wall = createWall({ w: len, h, palette, axis: info.axis, recessed: geo.detailed });
      fitWallProfiles(wall, len, h, info.axis, geo.detailed, face);
      if (info.axis === 'x') wall.position.set(cx + mid, 0, cz + info.fixed);
      else wall.position.set(cx + info.fixed, 0, cz + mid);
      wall.name = 'wall:' + side;
      // Чистый пролёт без дверей для монтажной полосы света.
      wall.userData.lightSpan = { length: len, center: wall.position[info.axis], face, thickness };
      /* стена целиком — мимо слияния (./fabrics/merge.js): по имени «wall:*»
         ./index.js считает коллайдер-стены, а габарит берётся у самого узла
         вместе с кантом и плинтусом */
      wall.userData.noMerge = true;
      group.add(wall);
      /* коллайдер: тело стены центром на границе комнаты, длина — по отрезку */
      colliders.push(info.axis === 'x'
        ? { x: cx + mid, z: cz + info.fixed, w: len, d: thickness }
        : { x: cx + info.fixed, z: cz + mid, w: thickness, d: len });
    }
  }
}

/* ── внутренние стены (перегородки) ───────────────────────────────────── */
/* Данные отдают отрезок: position — середина, rotation — направление (local +x
   смотрит от начала к концу), w — длина, h — высота (см. tools/level-editor.html).
   Фабрика стен строит вдоль своей оси, поэтому ось выводится из поворота:
   чётная четверть оборота (0, π, 2π) — вдоль x, нечётная (±π/2) — вдоль z,
   иной угол — вдоль x, а группа доворачивается на сам rotation.
   Поворот в пределах WALL_TURN_EPS от четверти считается этой четвертью:
   редактор пишет углы десятичной дробью (1.571, 3.142), и остаток в сотые
   доли градуса раздувает габарит толстой стены на десятые доли миллиметра —
   этого хватает, чтобы 1-метровая стена задела соседнюю клетку боя. */
const WALL_TURN_EPS = 1e-3;
function wallPose(rotation) {
  const quarter = Math.PI / 2;
  const turn = num(rotation, 0);
  const turns = Math.round(turn / quarter);
  if (Math.abs(turn - turns * quarter) <= WALL_TURN_EPS) {
    return { axis: Math.abs(turns % 2) === 1 ? 'z' : 'x', yaw: 0 };
  }
  return { axis: 'x', yaw: turn };
}

/* Тип стены объекта (поле style): styleDefault файла, если поля нет. Значение
   не из fabrics.wall.styles — предупреждение и умолчание: опечатка в данных не
   оставляет стену без вида, а отчёт говорит, что именно не так. */
function wallStyleOf(object, tag, warn) {
  const raw = object ? object[WALL_STYLE_FIELD] : undefined;
  if (raw === undefined || raw === null) return WALL_STYLE_DEFAULT;
  const style = textOf(raw);
  if (style === '') return WALL_STYLE_DEFAULT;
  if (hasWallStyle(style)) return style;
  warn('стена «' + tag + '»: стиль «' + String(raw) + '» не из fabrics.wall.styles — взят «'
    + (WALL_STYLE_DEFAULT || '?') + '»');
  return WALL_STYLE_DEFAULT;
}

/* Узел перегородки: центр отрезка — в мировых координатах (как у прочих props),
   низ на y = 0 — так ставит сама фабрика стен. Имя с префиксом «wall:» нужно
   ./index.js: по нему стена попадает в World.colliders, то есть становится
   препятствием, а не только картинкой. Тип стены (style) уходит в фабрику: вид
   полотна задают данные, а не код. */
function makeInnerWall(object, geo, palette, tag, warn, returnPane) {
  const w = num(object.w, 0);
  const h = num(object.h, 0);
  if (!(w > 0)) { warn('стена «' + tag + '» пропущена: нет длины (w > 0)'); return null; }
  if (!(h > 0)) { warn('стена «' + tag + '» пропущена: нет высоты (h > 0)'); return null; }

  const pose = wallPose(object.rotation);
  const style = wallStyleOf(object, tag, warn);
  const thickness = num(object[WALL_THICKNESS_FIELD], 0);
  const node = createWall({ w, h, palette, axis: pose.axis, style, recessed: geo.detailed, thickness });
  if (!node) { warn('стена «' + tag + '»: фабрика вернула пусто'); return null; }
  node.name = WALL_NAME_PREFIX + tag;
  const position = object.position && typeof object.position === 'object' ? object.position : {};
  const returnOffset = returnPane ? returnPane.position.z - position.z - w/2 : 0;
  fitWallProfiles(node, w, h, pose.axis, geo.detailed, 0, returnOffset);
  node.position.set(num(position.x, geo.cx), 0, num(position.z, geo.cz));
  node.rotation.y = pose.yaw;
  /* перегородка не сливается: её узел адресуется по имени, а габарит для
     коллайдера считается по всей стене (./fabrics/merge.js) */
  node.userData.noMerge = true;
  return node;
}

/* ── двери: размер полотна, сторона, проём ────────────────────────────── */
/* Размеры берутся только из данных, в коде чисел нет. Объект дверного типа
   (DOOR_TYPES) в эту ветку попадает всегда, а не только type «door»: шлюз и
   лифт — та же дверь со своими габаритами (w/h/h/model из данных), поэтому
   объект типа «lift» строится здесь же, фабрики пропсов ему не нужно.
   Ширина: объект (w/width) → fabrics.props.door.opening.wM → leaf.widthM.
   Высота: объект (h) → opening.hM → высота комнаты минус порог и перекладина.
   Нулевое полотно фабрика не соберёт: если size-данных нет ни в объекте, ни в
   fabrics, это ошибка данных — предупреждение, объект пропущен.
   Проём всегда умещается в стену: он сдвигается вдоль неё (габарит полотна от
   этого не меняется), а если он шире самой стены — открывается вся стена.
   Пропуска по «проём не помещается» нет: широкий объект у угла (грузовой лифт
   5.61 м в комнате 14 м) раньше исчезал из комнаты вместе с полотном. */
function doorSpec(object, geo, tag, warn) {
  const cfg = (FABRICS.props && FABRICS.props.door) || {};
  const frame = cfg.frame || {};
  const opening = cfg.opening || {};
  const leaf = cfg.leaf || {};
  const sill = num(frame.sillM, 0);
  const top = num(frame.topM, 0);
  const width = num(object.w, num(object.width, num(opening.wM, num(leaf.widthM, 0))));
  if (!(width > 0)) {
    warn('дверь «' + tag + '» пропущена: нет ширины полотна (w у объекта или fabrics.props.door.opening.wM)');
    return null;
  }
  const height = num(object.h, num(opening.hM, geo.h - sill - top));
  if (!(height > 0)) {
    warn('дверь «' + tag + '» пропущена: нет высоты полотна');
    return null;
  }

  const position = object.position && typeof object.position === 'object' ? object.position : {};
  const lx = num(position.x, geo.cx) - geo.cx;
  const lz = num(position.z, geo.cz) - geo.cz;
  const side = nearestSide(lx, lz, geo.w, geo.d);
  const info = sideInfo(side, geo.w, geo.d);
  /* Расстояние до ближайшей стены комнаты: дверь типа «door» дальше interiorGapM
     стоит не в стене периметра, а в перегородке внутри комнаты. Такой двери
     проём в стене не режется, и её полотно ставится по собственным координатам,
     а состояние (открыта/закрыта) становится препятствием — см.
     registerDoorState. Шлюз и лифт (DOOR_TYPES, кроме «door») — проёмы стены по
     смыслу: их полотно встаёт в стену, как и раньше, даже если объект поставлен
     в глубине комнаты. */
  const wallGap = info.axis === 'x' ? Math.abs(lz - info.fixed) : Math.abs(lx - info.fixed);
  const interior = DOOR_INTERIOR_GAP > 0 && wallGap > DOOR_INTERIOR_GAP && object.type === 'door';
  const state = doorStateOf(object, tag, warn, interior);
  if (interior) {
    return {
      tag, interior: true, side: null, axis: info.axis, fixed: info.fixed,
      lx, lz, width, height, rotation: num(object.rotation, 0), state,
      visual: visualOf(object, tag, warn), object: object
    };
  }
  /* проём: половина габарита полотна плюс кант рамы; пролёт стены — from..to */
  const span = info.to - info.from;
  let half = width / 2 + num(frame.widthM, 0);
  let along = info.axis === 'x' ? lx : lz;
  if (half * 2 <= span) {
    /* проём помещается — прижимаем его к пролёту сдвигом вдоль стены: точка
       объекта у угла (кант рамы вылезает на соседнюю стену) — не повод
       пропускать объект, полотно сдвигается на сантиметры */
    const lo = info.from + half;
    const hi = info.to - half;
    const fitted = Math.min(Math.max(along, lo), hi);
    if (fitted !== along) {
      warn('дверь «' + tag + '» сдвинута вдоль стены «' + side
        + '»: проём с кантом рамы не помещался в пролёт');
      along = fitted;
    }
  } else {
    /* проём шире стены целиком — открываем стену на всю длину, полотно остаётся
       тем, что задано в данных: объект виден, а не пропущен */
    warn('дверь «' + tag + '» шире стены «' + side + '» — открыт весь пролёт');
    along = (info.from + info.to) / 2;
    half = span / 2;
  }
  return {
    tag, interior: false, side, axis: info.axis, fixed: info.fixed, along, half,
    width, height, rotation: num(object.rotation, 0), state,
    /* полотно может быть внешностью (look/model): тогда ширина и высота нужны
       проёму, а не фабрике двери — см. ветку сборки полотна ниже */
    visual: visualOf(object, tag, warn), object: object
  };
}

/* Начальное состояние двери — поле state объекта. Умолчание — stateDefault
   данных (открыта). Значение не из fabrics.props.door.states — предупреждение и
   умолчание. У двери периметра состояние не применяется: это проход в стене
   комнаты, и закрытая дверь заперла бы комнату без второго выхода. */
function doorStateOf(object, tag, warn, interior) {
  const raw = object ? object[DOOR_STATE_FIELD] : undefined;
  let state = DOOR_STATE_DEFAULT;
  if (raw !== undefined && raw !== null && textOf(raw) !== '') {
    const value = textOf(raw);
    if (DOOR_STATE_LIST.indexOf(value) >= 0) state = value;
    else warn('дверь «' + tag + '»: состояние «' + String(raw) + '» не из '
      + DOOR_STATE_LIST.join('/') + ' — взято «' + DOOR_STATE_DEFAULT + '»');
  }
  if (!interior && state === DOOR_STATE_CLOSED) {
    warn('дверь «' + tag + '»: состояние «закрыта» не применено — дверь в стене комнаты, это проход');
    state = DOOR_STATE_DEFAULT;
  }
  return state;
}

/* Место полотна в комнате: вдоль оси x — как собрала фабрика, вдоль оси z —
   четверть оборота со стороны стены. Одна поза на фабричное полотно и на
   модель: подмена геометрии не двигает дверь. */
function placeDoor(node, spec, geo) {
  if (spec.axis === 'x') {
    node.position.set(geo.cx + spec.along, 0, geo.cz + spec.fixed);
    node.rotation.y = spec.rotation;
  } else {
    const quarter = Math.PI / 2;
    node.position.set(geo.cx + spec.fixed, 0, geo.cz + spec.along);
    node.rotation.y = spec.rotation + (spec.side === 'w' ? quarter : -quarter);
  }
  return node;
}

/* Место полотна по типу двери: у периметра — placeDoor (по проёму стены), у
   двери в перегородке — собственные координаты и поворот из данных. Проёма в
   стене у такой двери нет, и прижимать полотно к стене нечего. */
function placeLeaf(node, spec, geo) {
  if (!spec.interior) return placeDoor(node, spec, geo);
  node.position.set(geo.cx + num(spec.lx, 0), 0, geo.cz + num(spec.lz, 0));
  node.rotation.y = num(spec.rotation, 0);
  return node;
}

/* ── дверь с состоянием: запись и нажатие ─────────────────────────────────
   Запись { tag, node, state, rect, target } — одна на дверь в перегородке. Её
   читает ./index.js (World.doors) и по ней включает препятствие: закрытая
   дверь стоит в World.colliders прямоугольником rect, открытая — нет. rect
   считается в конце сборки по габариту полотна: до этого полотно ещё не
   поставлено. Нажатие E переключает состояние, анимация открытия (pressAnim из
   поля anim) остаётся и играет после переключения — полотно двери, если у него
   есть клипы, и есть то, что видно. */
function setDoorState(rec, state) {
  if (!rec || typeof state !== 'string') return false;
  if (DOOR_STATE_LIST.length && DOOR_STATE_LIST.indexOf(state) < 0) return false;
  rec.state = state;
  rec.target = state === DOOR_STATE_CLOSED ? 0 : 1;
  if (rec.node && rec.node.userData) rec.node.userData.doorState = state;
  return true;
}

function wireDoorState(node, rec) {
  if (!node || !node.userData || !rec) return;
  const anim = node.userData.pressAnim;
  node.userData.doorState = rec.state;
  node.userData.pressAnim = function () {
    setDoorState(rec, rec.state === DOOR_STATE_CLOSED ? DOOR_STATE_OPEN : DOOR_STATE_CLOSED);
    if (typeof anim === 'function') anim();
  };
}

/* Поставить дверь с состоянием в списки сборки: запись для World.doors, само
   нажатие на узел и узел в solids — прямоугольник закрытой двери считает общий
   проход по solids. */
function registerDoorState(node, spec, solids, doors) {
  const rec = {
    tag: spec.tag, node: node, state: spec.state, rect: null,
    target: spec.state === DOOR_STATE_CLOSED ? 0 : 1
  };
  wireDoorState(node, rec);
  const item = { node: node, object: spec.object, door: rec };
  rec.solid = item;
  doors.push(rec);
  solids.push(item);
  return rec;
}

/* ── коллайдер и теги пропсов ─────────────────────────────────────────── */
/* препятствие по габаритам собранного узла: Box3 в мировых координатах */
function colliderOf(node, THREE) {
  const box = new THREE.Box3().setFromObject(node);
  if (box.isEmpty()) return null;
  const w = box.max.x - box.min.x;
  const d = box.max.z - box.min.z;
  if (!(w > 0) || !(d > 0)) return null;
  return {
    x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, w, d,
    h: box.max.y - box.min.y
  };
}

/* Высота препятствия, м: поле h объекта (в данных — как его w/d) главнее
   габарита узла (colliderOf отдаёт h по Box3). Нет числа и нет габарита —
   0: высота неизвестна, ./index.js сочтёт укрытие полным. Нужна бою: по
   высоте ./index.js (coverOfCollider) решает 'full' | 'half', если у объекта
   нет явного поля cover. */
function colliderHeight(object, measured) {
  const h = num(object && object.h, 0);
  if (h > 0) return h;
  return measured && Number.isFinite(measured.h) && measured.h > 0 ? measured.h : 0;
}

/* Поле cover объекта — как задано (строка, без пробелов по краям). Проверяет
   значение и решает укрытие ./index.js; нет непустой строки — поля нет. */
function coverFieldOf(object) {
  const cover = textOf(object && object.cover);
  return cover === '' ? null : cover;
}

/* ── тени ──────────────────────────────────────────────────────────────── */
/* Меш комнаты и отбрасывает тень, и принимает её; пол (cast = false) — только
   принимает, иначе настил отбрасывал бы тень сам на себя. Флаги ставятся после
   сборки одной проходкой: вид объекта не важен (фабрика, код, модель), а модель,
   пришедшая позже сборки, получает их по готовности — см. pendingModels ниже. */
function enableShadows(node, cast) {
  if (!node || typeof node.traverse !== 'function') return node;
  node.traverse(function (child) {
    if (!child.isMesh) return;
    child.castShadow = cast !== false;
    child.receiveShadow = true;
  });
  return node;
}

function put(map, tag, node, warn) {
  if (has(map, tag)) { warn('тег «' + tag + '» объявлен повторно — второй объект пропущен'); return; }
  map[tag] = node;
}

/* ── коллайдер с поправками объекта ───────────────────────────────────── */
/* Три поля объекта правят препятствие: solid: false — объекта нет в
   коллайдерах; collider { w, d } — прямоугольник этого размера вместо
   габарита узла; colliderOffset { x, z } — смещение от точки объекта.
   Размер берётся только если он задан числами больше нуля: половина пары —
   ошибка данных, коллайдер считается по габариту. */
function colliderOfObject(node, object, THREE) {
  if (object.solid === false) return null;

  const collider = object.collider && typeof object.collider === 'object' ? object.collider : null;
  const offset = object.colliderOffset && typeof object.colliderOffset === 'object' ? object.colliderOffset : null;
  const ox = offset ? num(offset.x, 0) : 0;
  const oz = offset ? num(offset.z, 0) : 0;
  const w = collider ? num(collider.w, 0) : 0;
  const d = collider ? num(collider.d, 0) : 0;
  /* габарит узла нужен и для высоты: у ветвей своего прямоугольника и модели
     он меряется здесь же, чтобы коллайдер всегда нёс h (см. colliderHeight) */
  const measured = colliderOf(node, THREE);
  const h = colliderHeight(object, measured);
  const cover = coverFieldOf(object);

  if (w > 0 && d > 0) {
    /* свой прямоугольник: центр — точка объекта плюс смещение */
    const out = { x: num(node.position.x, 0) + ox, z: num(node.position.z, 0) + oz, w: w, d: d, h: h };
    if (cover !== null) out.cover = cover;
    return out;
  }

  /* модель .glb: габарит берётся у самого объекта — w/d из данных (поле size
     ответа /__models, умноженное на scale; их пишет постановка модели в
     tools/level-editor.html). Он главнее габарита встроенного вида по типу и не
     зависит от того, успела ли модель загрузиться. Поворот на четверть оси
     переставляет w и d: прямоугольник коллайдера всегда по осям мира. */
  if (modelUrlOf(object)) {
    const mw = num(object.w, 0);
    const md = num(object.d, 0);
    if (mw > 0 && md > 0) {
      const quarter = Math.abs(Math.round(num(object.rotation, 0) / (Math.PI / 2))) % 2 === 1;
      const out = {
        x: num(node.position.x, 0) + ox, z: num(node.position.z, 0) + oz,
        w: quarter ? md : mw, d: quarter ? mw : md, h: h
      };
      if (cover !== null) out.cover = cover;
      return out;
    }
  }

  if (!measured) return null;
  measured.x += ox;
  measured.z += oz;
  measured.h = h;
  if (cover !== null) measured.cover = cover;
  return measured;
}

/* ── поля квестов ─────────────────────────────────────────────────────── */
/* event/gives/visibleIf — строки объекта, по которым движок вызывает событие
   при взаимодействии и решает, показывать ли объект. Копируются в userData
   узла, то есть в World.interactives (./index.js): вычисление условия —
   дело движка, билдер только отдаёт данные. Пустая строка поля не создаёт. */
function applyQuestFields(node, object) {
  if (!node || !node.userData || !object) return;
  for (const field of QUEST_FIELDS) {
    const value = object[field];
    if (typeof value === 'string' && value.trim() !== '') node.userData[field] = value.trim();
  }
}

/* ── взаимодействие объекта: одно правило, одно место ───────────────────
   interactive — поле объекта из tools/level-editor.html: решает, попадает ли
   объект в World.interactives (./index.js), то есть будет ли он
   подсвечиваться и нажиматься. Явный запрет (interactive: false) главнее
   любых полей: событие и анимация у объекта остаются, но нажатия нет —
   флаг ложится на узел, и ./index.js его читает. interactive: true — обратное
   умолчанию (объект без взаимодействия): по флагу объект интерактивен и без
   полей. Иные значения поля не читаются: это не запрет и не согласие.
   Правило интерактивности единственное и живёт здесь: markInteractives()
   ставит userData.interactive = true и userData.tag на все интерактивные узлы
   комнаты (isInteractiveObject по данным объекта, isInteractiveNode по полям
   узла), а ./index.js только собирает по флагу карту для движка и ничего не
   решает заново. Объект интерактивен, если выполнено хотя бы одно:
   interactive: true; есть event; есть gives; anim с непустым actions; есть
   motion; тип — проём (DOOR_TYPES: door/airlock/lift). Узел с действием из
   кода (userData.action) или с нажатием анимации (userData.pressAnim)
   интерактивен и без полей данных. */
const INTERACTIVE_FIELD = 'interactive';
/* строковые поля объекта, ненулевое значение любого из которых — уже
   взаимодействие: это QUEST_FIELDS без visibleIf (условие показа ничего не
   нажимает) */
const INTERACTIVE_TEXT_FIELDS = ['event', 'gives'];
/* ключ узла, которого нет в props: объект без id/tag в props не попадает,
   но с анимацией или действием он интерактивен — ключ из имени узла, а без
   имени — порядковый номер: ключи в World.interactives обязаны быть уникальны */
const NODE_TAG_PREFIX = 'node:';

function applyInteractiveFlag(node, object) {
  if (!node || !node.userData || !object) return;
  const value = object[INTERACTIVE_FIELD];
  if (value === true || value === false) node.userData[INTERACTIVE_FIELD] = value;
  else delete node.userData[INTERACTIVE_FIELD];
}

/* anim с непустым actions — настройка анимации из данных (или готовая
   настройка на узле, userData.anim): у объекта есть ролик, и anim.press решает,
   что делает нажатие. Одна форма у данных и у узла (animSpecOf), поэтому
   проверка общая. */
function hasAnimActions(anim) {
  return isPlainObject(anim) && Array.isArray(anim[ANIM_ACTIONS_FIELD]) && anim[ANIM_ACTIONS_FIELD].length > 0;
}

/* объект из room.objects интерактивен по своим данным */
function isInteractiveObject(object) {
  if (!isPlainObject(object)) return false;
  if (object[INTERACTIVE_FIELD] === false) return false;
  if (object[INTERACTIVE_FIELD] === true) return true;
  for (const field of INTERACTIVE_TEXT_FIELDS) if (isId(object[field])) return true;
  if (hasAnimActions(object[ANIM_FIELD])) return true;
  if (object[MOTION_FIELD] !== undefined && object[MOTION_FIELD] !== null) return true;
  return isId(object.type) && DOOR_TYPES.has(object.type.trim());
}

/* узел интерактивен по своим полям: действие из кода (userData.action), нажатие
   анимации (userData.pressAnim), настройка анимации на узле (userData.anim),
   поля квестов (event/gives) и явный флаг interactive — всё кладёт этот файл. */
function isInteractiveNode(node) {
  const u = node && node.userData ? node.userData : null;
  if (!u) return false;
  if (u[INTERACTIVE_FIELD] === false) return false;
  if (u[INTERACTIVE_FIELD] === true) return true;
  for (const field of INTERACTIVE_TEXT_FIELDS) if (isId(u[field])) return true;
  if (hasAnimActions(u[ANIM_FIELD])) return true;
  if (typeof u.action === 'function') return true;
  return typeof u.pressAnim === 'function';
}

/* пометить узел интерактивным: флаг для ./index.js и ключ для движка. Один
   путь на все ветки сборки — иначе правило разъедется по вызовам. */
function markInteractive(node, tag) {
  if (!node || !node.userData || !isId(tag)) return null;
  node.userData[INTERACTIVE_FIELD] = true;
  node.userData.tag = tag;
  return tag;
}

/* Данные объектов комнаты по ключам props: ключ объекта — то же правило, что
   у props (./contracts.js keyOf), поэтому таблица и узлы называют объект
   одинаково. Первый объект с таким ключом — как put в этом файле (повтор тега
   пропускается предупреждением). */
function interactiveData(room) {
  const map = Object.create(null);
  asArray(room && room.objects).forEach(function (object, index) {
    if (!isPlainObject(object)) return;
    const key = keyOf(object, index);
    if (!Object.prototype.hasOwnProperty.call(map, key)) map[key] = object;
  });
  return map;
}

/* Проход по собранной комнате: помечает интерактивные узлы. Первым — узлы
   props по тем же ключам, что ./index.js брал раньше (тег объекта не
   меняется: на нём держатся квесты и переходы), затем — узлы вне props по их
   собственным полям. Вызывается, когда сборка комнаты закончена и узлы уже
   стоят с полями квестов, анимации и действия. */
function markInteractives(group, props, room, warn) {
  const data = interactiveData(room);
  for (const tag of Object.keys(props)) {
    const node = props[tag];
    if (!node || !node.position || !node.userData) continue;
    /* явный запрет главнее любых полей и проверяется до них */
    if (node.userData[INTERACTIVE_FIELD] === false) continue;
    if (!isInteractiveNode(node) && !isInteractiveObject(data[tag])) continue;
    markInteractive(node, tag);
    const dialogue = textOf(data[tag]?.dialogue);
    if (dialogue) node.userData.dialogue = dialogue;
  }
  if (!group || typeof group.traverse !== 'function') return;
  const used = new Set(Object.keys(props));
  let unnamed = 0;
  group.traverse(function (node) {
    if (!node || !node.position || !node.userData) return;
    if (isId(node.userData.tag)) return;   /* уже в props: ключ дороже имени узла */
    if (node.userData[INTERACTIVE_FIELD] === false) return;
    if (!isInteractiveNode(node)) return;  /* нет взаимодействия — нет и ключа */
    const name = isId(node.name) ? node.name.trim() : '';
    const tag = name !== '' ? NODE_TAG_PREFIX + name : NODE_TAG_PREFIX + '#' + (unnamed++);
    if (used.has(tag)) return;
    used.add(tag);
    markInteractive(node, tag);
  });
}

/* Подмена узла (не загрузилась модель, полотно двери) не должна терять
   интерактивность: признаки переносятся со старого узла на новый тем же тегом. */
function carryInteractive(from, to) {
  if (!from || !to || !to.userData || !from.userData) return false;
  if (from.userData[INTERACTIVE_FIELD] !== true) return false;
  if (!isId(from.userData.tag)) return false;
  return !!markInteractive(to, from.userData.tag);
}

/* узел объекта в props: ключ — тот же keyOf (id → tag → type#index), что и у
   put. Нужно второй проход: поля квестов пишутся на узел, уже поставленный
   любой из веток сборки. */
function propNodeOf(props, object, index) {
  const key = keyOf(object, index);
  return has(props, key) ? props[key] : null;
}

/* ── постановка собранного узла ────────────────────────────────────────── */
/* position в данных — мировая точка: смещение комнаты уже в ней, низ узла на
   y = 0 — так строит любая фабрика. name — своё имя узла на случай отчёта;
   без имени остаётся имя, которое дала фабрика. */
function placeNode(node, object, geo, name) {
  const position = object.position && typeof object.position === 'object' ? object.position : {};
  node.position.set(num(position.x, geo.cx), 0, num(position.z, geo.cz));
  node.rotation.y = num(object.rotation, 0);
  node.position.y = num(object.position && object.position.y, 0);
  if (isId(name)) node.name = name;
  return node;
}

/* ── внешность объекта: выбор вида в одном месте ──────────────────────── */
/* Поле look — внешность: { type: 'glb', url, scale } | { type: 'library',
   kind } | { type: 'js', file } | { type: 'native' }. Выбор вида ниже, и
   только здесь: look → старое поле model → встроенная фабрика по типу.
   look.type «native» равен отсутствию поля — встроенный вид, как раньше.
   Битый look (не объект, незнакомый type, нет url/kind/file) — предупреждение
   и встроенный вид по типу; старое model в этом случае не подставляется:
   данные сказали «внешность», а не «внешность, если выйдет». */
function modelUrlOf(object) { return isId(object.model) ? object.model.trim() : ''; }

function lookOf(object, tag, warn) {
  const raw = object.look;
  if (raw === undefined || raw === null) return null;
  const broken = function (reason) {
    warn('объект «' + tag + '»: внешность не взята (' + reason + ') — вид по типу');
    return { kind: LOOK_NATIVE };
  };
  if (!isPlainObject(raw)) return broken('look — не объект');
  const type = isId(raw.type) ? raw.type.trim() : '';
  if (type === '' || type === LOOK_NATIVE) return null;
  if (type === LOOK_GLB) {
    const url = isId(raw.url) ? raw.url.trim() : '';
    if (!url) return broken('look.type «glb» без url');
    return { kind: LOOK_GLB, url: url, scale: raw.scale };
  }
  if (type === LOOK_LIBRARY) {
    const kind = isId(raw.kind) ? raw.kind.trim() : '';
    if (!kind) return broken('look.type «library» без kind');
    return { kind: LOOK_LIBRARY, id: kind, source: sourceOf(kind, LIBRARY) };
  }
  if (type === LOOK_JS) {
    const file = isId(raw.file) ? raw.file.trim() : '';
    if (!file) return broken('look.type «js» без file');
    return { kind: LOOK_JS, file: file };
  }
  return broken('look.type «' + type + '» незнаком');
}

/* вид объекта: look, затем старое model, затем встроенная фабрика по типу.
   Возвращает { kind: 'native' } либо описание источника вида. */
function visualOf(object, tag, warn) {
  const look = lookOf(object, tag, warn);
  if (look) return look;
  const url = modelUrlOf(object);
  if (url) return { kind: LOOK_GLB, url: url, scale: object.scale };
  return { kind: LOOK_NATIVE };
}

/* Узел-оболочка для кода assets/props-code: содержимое приходит по готовности,
   update копится в updatables, action/actions кладутся в userData узла.
   Без оболочки объект пропал бы из props на время загрузки, а коллайдер
   считать было бы не по чему.
   action — главное действие кода («нажали — сработало»): движок зовёт его по
   нажатию (./engine.js, interact), поэтому функция лежит на узле, уже
   стоящем в props: userData.action и userData.actions — та же форма, что у
   узла без оболочки. Пока код не собран, функций нет — нажатие ничего не
   делает, а не падает. */
function makeCodeShell(file, tag, name, what, palette, THREE) {
  const shell = new THREE.Group();
  shell.name = name;
  shell.userData.code = {
    file: file, update: null, open: null, close: null, action: null, actions: null, ready: null
  };
  const updatables = [];
  updatable(updatables, tag, function (dt) {
    const info = shell.userData.code;
    if (info && typeof info.update === 'function') info.update(dt);
  });
  const ready = createFromCode(file, { THREE: THREE, palette: palette }).then(function (built) {
    if (!built) throw new Error('код «' + file + '» не собран — причина в консоли');
    shell.userData.code.update = built.update;
    shell.userData.code.open = built.open;
    shell.userData.code.close = built.close;
    shell.userData.code.action = built.action;
    shell.userData.code.actions = built.actions;
    /* действия — на сам узел: узел уже в props, движок читает их оттуда.
       Нет функции — поля нет: движок проверяет тип перед вызовом. */
    if (typeof built.action === 'function') shell.userData.action = built.action;
    if (built.actions && typeof built.actions === 'object') shell.userData.actions = built.actions;
    shell.add(built.group);
    return shell;
  });
  shell.userData.code.ready = ready;
  /* пустой обработчик: без подписки на ready отказ валил бы консоль
     unhandled-отказом, а предупреждение в отчёте даёт цикл готовности */
  ready.catch(function () {});
  return {
    node: shell, name: name, updatables: updatables,
    pending: { what: what, collide: true, code: true }
  };
}

/* ── анимации GLB ─────────────────────────────────────────────────────── */
/* Настройка анимации объекта (поле anim): { actions: [{ name, clip, mode }],
   press, speed, autoplay }. Клип выбирает билдер, а не движок: объект работает
   без настройки, а как именно — записано в данных комнаты, без правки кода.
   Наружу отсюда идёт уже приведённая форма:
     actions  — [{ name, clip, mode }], mode только loop/once/onceReturn;
     press    — null либо { type: 'toggle' } (следующее по кругу),
                { type: 'play', index } (первое/по имени/прежнее play),
                { type: 'pause' } или { type: 'live' } (прежние pause и toggle);
     autoplay — null либо номер действия в actions;
     speed    — множитель темпа, общий на объект.
   Прежняя форма { clip, mode, autoplay, speed, onPress } — один клип: он и
   становится действием №0 (имя действия — имя клипа), onPress становится press.
   Умолчания: клипа нет — первый клип файла; mode loop; speed 1; autoplay —
   у прежней формы первое действие (без него клип, записанный в данных, не
   играл бы вовсе), кроме прежнего trigger: ожидание нажатия и автозапуск —
   противоположности, там autoplay гасится. У новой формы (actions) умолчание
   иное — ничего: действий несколько, и какое играет сразу, решает автор данных
   полем autoplay.
   Битое поле — предупреждение и умолчание, а не отказ от анимации: ошибка в
   имени или множителе не оставляет объект без ролика. */
function animSpecOf(object, tag, warn) {
  const raw = object ? object[ANIM_FIELD] : undefined;
  const form = isPlainObject(raw) ? raw : { clip: raw };
  const spec = { actions: [], press: null, autoplay: null, speed: ANIM_SPEED_DEFAULT };

  /* темп — общий на объект: у действия своего темпа нет (playAction(action)) */
  const rawSpeed = form.speed;
  if (rawSpeed !== undefined && rawSpeed !== null) {
    const value = Number(rawSpeed);
    if (Number.isFinite(value) && value > 0) spec.speed = value;
    else warn('объект «' + tag + '»: anim.speed должен быть числом больше нуля — взят 1');
  }

  const list = asArray(form[ANIM_ACTIONS_FIELD]);
  const legacy = list.length === 0;
  let legacyTrigger = false;
  if (legacy) {
    const built = legacyActionOf(object, form, tag, warn);
    legacyTrigger = built.trigger;
    spec.actions.push(built.action);
  } else {
    list.forEach(function (item, index) {
      const action = actionSpecOf(item, index, tag, warn);
      if (action) spec.actions.push(action);
    });
    if (!spec.actions.length) {
      warn('объект «' + tag + '»: в anim.actions нет ни одного действия — анимации не будет');
      return spec;
    }
  }

  /* автозапуск: false — молчать, имя — действие по имени, true — первое,
     нет поля — умолчание формы (см. шапку) */
  const rawAutoplay = form[ANIM_AUTOPLAY_FIELD];
  if (rawAutoplay === true) spec.autoplay = 0;
  else if (rawAutoplay !== undefined && rawAutoplay !== null && rawAutoplay !== false) {
    const name = textOf(rawAutoplay);
    const at = indexOfAction(spec.actions, name);
    if (at >= 0) spec.autoplay = at;
    else if (name !== '') {
      warn('объект «' + tag + '»: anim.autoplay «' + name + '» — такого действия нет; играет первое');
      spec.autoplay = 0;
    } else warn('объект «' + tag + '»: anim.autoplay — имя действия или false; взят false');
  } else if (legacy && (rawAutoplay === undefined || rawAutoplay === null)) {
    spec.autoplay = legacyTrigger ? null : 0;
  }
  if (legacyTrigger && rawAutoplay === true) {
    spec.autoplay = null;
    warn('объект «' + tag + '»: режим trigger сам не играет — anim.autoplay не применён');
  }

  /* нажатие: press (toggle — следующее по кругу, first — первое, иное — имя
     действия) либо прежнее onPress (play/pause/toggle) */
  const rawPress = form[ANIM_PRESS_FIELD];
  if (rawPress !== undefined && rawPress !== null) {
    const value = textOf(rawPress);
    if (value === ANIM_PRESS_TOGGLE) spec.press = { type: ANIM_PRESS_TOGGLE };
    else if (value === ANIM_PRESS_FIRST) spec.press = { type: 'play', index: 0 };
    else {
      const at = indexOfAction(spec.actions, value);
      if (at >= 0) spec.press = { type: 'play', index: at };
      else warn('объект «' + tag + '»: anim.press «' + String(rawPress)
        + '» — не toggle/first и не имя действия; нажатие ничего не делает');
    }
  } else if (form.onPress !== undefined && form.onPress !== null) {
    const value = textOf(form.onPress);
    if (value === 'play') spec.press = { type: 'play', index: 0 };
    else if (value === 'pause') spec.press = { type: 'pause' };
    else if (value === 'toggle') spec.press = { type: 'live' };
    else warn('объект «' + tag + '»: anim.onPress «' + String(form.onPress)
      + '» — не play/pause/toggle; нажатие ничего не делает');
  }

  return spec;
}

/* строка из поля данных: не строка — пусто */
function textOf(value) { return typeof value === 'string' ? value.trim() : ''; }

/* Номер действия по имени: на name ссылаются press и autoplay. Пустое имя не
   ищется — это «не задано», а не действие. -1 — такого действия нет. */
function indexOfAction(actions, name) {
  if (name === '') return -1;
  for (let i = 0; i < actions.length; i++) if (actions[i].name === name) return i;
  return -1;
}

/* Действие из списка anim.actions: { name, clip, mode }. name — как действие
   зовут (на него ссылаются press/autoplay); нет имени — имя клипа. Пустой clip —
   первый клип файла. mode toggle у действия значит once (см. шапку), незнакомый
   режим — предупреждение и loop. */
function actionSpecOf(item, index, tag, warn) {
  if (!isPlainObject(item)) {
    warn('объект «' + tag + '»: anim.actions[' + index
      + '] — не запись { name, clip, mode }; действие пропущено');
    return null;
  }
  const clip = textOf(item[ANIM_CLIP_FIELD]);
  const name = textOf(item[ANIM_NAME_FIELD]) || clip;
  let mode = ANIM_MODE_LOOP;
  const rawMode = item[ANIM_MODE_FIELD];
  if (rawMode !== undefined && rawMode !== null) {
    const value = textOf(rawMode);
    if (value === ANIM_MODE_TOGGLE) mode = ANIM_MODE_ONCE;
    else if (ANIM_MODES.has(value)) mode = value;
    else warn('объект «' + tag + '»: anim.actions[' + index + '].mode «'
      + String(rawMode) + '» — не loop/once/onceReturn; взят зацикленный');
  }
  return { name: name, clip: clip, mode: mode };
}

/* Прежняя форма поля anim: { clip, mode, autoplay, speed, onPress } и просто
   имя клипа. Одно действие: клип (пусто — первый), animOnce: true — once, если
   mode не задан явно; trigger — once и trigger: сам не играет, ждёт нажатия. */
function legacyActionOf(object, form, tag, warn) {
  let clip = '';
  const rawClip = form.clip;
  if (rawClip !== undefined && rawClip !== null) {
    if (typeof rawClip === 'string') clip = rawClip.trim();
    else warn('объект «' + tag + '»: anim.clip должен быть именем клипа — взят первый');
  }

  /* animOnce — прежняя запись «один раз»; явный mode его перекрывает */
  let mode = object && object[ANIM_ONCE_FIELD] === true ? ANIM_MODE_ONCE : ANIM_MODE_LOOP;
  let trigger = false;
  const rawMode = form.mode;
  if (rawMode !== undefined && rawMode !== null) {
    const value = textOf(rawMode);
    if (value === ANIM_MODE_TRIGGER) { trigger = true; mode = ANIM_MODE_ONCE; }
    else if (value === ANIM_MODE_TOGGLE) mode = ANIM_MODE_ONCE;
    else if (ANIM_MODES.has(value)) mode = value;
    else warn('объект «' + tag + '»: anim.mode «' + String(rawMode)
      + '» — не loop/once/onceReturn/toggle; взят зацикленный');
  }

  /* имя прежнего действия — имя клипа: по нему на него может ссылаться press */
  return { trigger: trigger, action: { name: clip, clip: clip, mode: mode } };
}

/* Нажатие E по объекту (./engine.js): anim.press решает, что делает объект.
   toggle — следующее действие по кругу, play — выбранное действие с начала,
   pause — пауза, live — прежнее «пауза/игра» текущего клипа. До готовности
   файла playAction запоминает просьбу в фабрике и исполняет её по загрузке. */
function pressAnim(api, spec, playOpts) {
  const press = spec.press;
  if (!press) return;
  if (press.type === 'pause') { api.pause(); return; }
  if (press.type === 'live') { api.toggle(undefined, playOpts); return; }
  if (press.type === ANIM_PRESS_TOGGLE) {
    playActionAt(api, spec, nextActionIndex(api, spec));
    return;
  }
  playActionAt(api, spec, press.index);
}

/* Следующее действие по кругу — от того, что играет сейчас (api.current):
   курсора у билдера нет, автозапуск и нажатие меняют одно состояние фабрики,
   и счёт идёт по нему. current не из списка — начинаем с первого. */
function nextActionIndex(api, spec) {
  const list = spec.actions;
  let at = -1;
  for (let i = 0; i < list.length; i++) {
    const action = api.actions ? api.actions[list[i].clip] : null;
    if (action && action === api.current) { at = i; break; }
  }
  return at + 1 >= list.length ? 0 : at + 1;
}

/* Запуск действия из списка по номеру: клип, режим и общий темп объекта — в
   playAction фабрики. Номер вне списка — первое действие. */
function playActionAt(api, spec, index) {
  const list = spec.actions;
  if (!list.length) return null;
  const at = Number.isInteger(index) && index >= 0 && index < list.length ? index : 0;
  const action = list[at];
  return api.playAction({ clip: action.clip, mode: action.mode, speed: spec.speed });
}

/* У модели с клипами (фабрика ./fabrics/glb.js, описание — в
   node.userData.glb) микшер идёт в кадр: функция update(dt) кладётся в
   updatables, его ./index.js зовёт каждый кадр (World.update). Проверка на
   mixer внутри функции: до готовности файла микшера нет, а функция уже в
   списке — так анимация стартует сама, без второго прохода по сборке.
   Запуск по готовности: настройка анимации (animSpecOf) и её режим. Имени
   клипа нет в файле — предупреждение и первый клип: ошибка в имени не
   оставляет объект без анимации. Клипов нет вовсе — тихо ничего: это обычная
   статичная модель.
   Настройка дублируется на узел: userData.anim — какие поля читает
   ./index.js (объект с анимацией интерактивен), userData.pressAnim — функция
   нажатия для ./engine.js. Поля ставятся только когда настройка в данных
   есть: модель без anim остаётся неинтерактивной, как раньше. */
function wireGlbAnimation(node, object, tag, warn, updatables) {
  const api = node && node.userData ? node.userData.glb : null;
  if (!api || typeof api.playAction !== 'function') return;
  updatable(updatables, tag, function (dt) {
    if (api.mixer) api.mixer.update(dt);
  });
  const raw = object ? object[ANIM_FIELD] : undefined;
  const spec = animSpecOf(object, tag, warn);
  /* прежнее нажатие «пауза/игра» идёт через toggle фабрики: ему нужны opts
     прежней формы (once/clamp/speed) — их берём у первого действия */
  const lead = spec.actions[0] || { mode: ANIM_MODE_LOOP };
  const once = lead.mode !== ANIM_MODE_LOOP;
  const playOpts = { once: once, speed: spec.speed, clamp: once };
  if (node.userData) {
    if (raw !== undefined && raw !== null) node.userData.anim = spec;
    if (spec.press) {
      node.userData.pressAnim = function () { pressAnim(api, spec, playOpts); };
    }
  }
  const ready = api.ready;
  if (!ready || typeof ready.then !== 'function') return;
  /* отказ загрузки уже разбирает pending-цикл: здесь только запуск действия */
  ready.then(function () {
    if (!api.mixer) return;
    if (spec.autoplay === null) return;
    const action = spec.actions[spec.autoplay];
    if (!action) return;
    if (api.playAction({ clip: action.clip, mode: action.mode, speed: spec.speed })) return;
    if (action.clip === '') return;
    warn('объект «' + tag + '»: клипа «' + action.clip + '» в модели нет — играет первый');
    api.playAction({ clip: '', mode: action.mode, speed: spec.speed });
  }, function () {});
}

/* ── простое движение (поле motion) ───────────────────────────────────── */
/* У объекта без клипов — и без модели тоже, например у обычного примитива —
   движение из данных: spin/sway/pulse, см. ./motion.js. Функция кадра оттуда
   идёт в updatables, который ./index.js зовёт каждый кадр (World.update): так
   же, как update кода объектов и mixer .glb, и так же независимо от частоты
   кадров. Поля нет — движения нет и предупреждения нет: статичный объект —
   норма. Поле есть, а applyMotion вернул null (незнакомый type, ось не из
   x/y/z у spin/sway) — предупреждение и статичный объект: кривые данные
   движения не повод не собрать комнату.
   Ставится на узел, уже получивший место (placeNode/placeDoor): исходная поза,
   от которой считается движение, — поза данных, а не пустой группы в нуле. */
function wireMotion(node, object, tag, warn, updatables, THREE) {
  if (!node || !object) return;
  const motion = object[MOTION_FIELD];
  if (motion === undefined || motion === null) return;
  const tick = applyMotion(node, motion, THREE);
  if (updatable(updatables, tag, tick)) {
    /* движется в кадре — мимо слияния: запечённая поза осталась бы на месте
       (./fabrics/merge.js, userData.noMerge) */
    if (node.userData) node.userData.noMerge = true;
    return;
  }
  warn('объект «' + tag + '»: motion не применён (нужен type spin/sway/pulse'
    + ' и ось x/y/z у spin/sway) — объект статичный');
}

/* ── светильник: точечный источник и его вид ───────────────────────────── */
/* Запись светильника из данных: { color, intensity, distance, decay,
   castShadow }. Чего в ней нет — берётся из умолчаний (lightObject файла
   lighting.json), битое поле — предупреждение и умолчание: светильник без
   правильного цвета всё равно светит, а комната без него теряет свет. */
function lightSpecOf(object, tag, warn) {
  const raw = object ? object[LIGHT_FIELD] : undefined;
  if (raw !== undefined && raw !== null && !isPlainObject(raw)) {
    warn('светильник «' + tag + '»: поле light — не запись { color, intensity, distance, decay, castShadow }; взяты умолчания');
  }
  const block = isPlainObject(raw) ? raw : {};
  const color = textOf(block[LIGHT_COLOR_FIELD]) || textOf(LIGHT_DEFAULTS[LIGHT_COLOR_FIELD]);
  const flag = block[LIGHT_SHADOW_FIELD];
  return {
    color: color,
    intensity: num(block[LIGHT_INTENSITY_FIELD], num(LIGHT_DEFAULTS[LIGHT_INTENSITY_FIELD], 0)),
    distance: num(block[LIGHT_DISTANCE_FIELD], num(LIGHT_DEFAULTS[LIGHT_DISTANCE_FIELD], 0)),
    decay: num(block[LIGHT_DECAY_FIELD], num(LIGHT_DEFAULTS[LIGHT_DECAY_FIELD], 0)),
    /* тени по умолчанию выключены: карта теней точечного источника — шесть
       граней куба, на статичный интерьер это лишняя работа */
    castShadow: flag === true || (flag !== false && LIGHT_DEFAULTS[LIGHT_SHADOW_FIELD] === true)
  };
}

/* Шар-заглушка вместо модели: маленький, светящийся сам, без реакции на свет
   комнаты. Радиус, цвет и сегменты — раздел lightObject.stub в данных. */
function makeLampStub(THREE) {
  const radius = num(LIGHT_STUB.radiusM, 0);
  const segments = num(LIGHT_STUB.segments, 0);
  if (!(radius > 0) || !(segments > 0)) return null;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(radius, segments, segments),
    new THREE.MeshBasicMaterial({ color: colorOfText(THREE, textOf(LIGHT_STUB.color)) })
  );
  mesh.name = 'lamp-bulb';
  return mesh;
}

/* Цвет из строки данных; пустая строка — белый Three по умолчанию. */
function colorOfText(THREE, value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return new THREE.Color(text !== '' ? text : undefined);
}

/* Светильник: группа в мировых координатах (ставит placeNode), внутри — вид
   (модель из поля model либо шар-заглушка) и PointLight в самой точке объекта:
   смещения у источника нет, свет идёт из светильника. Свет источника отдаётся
   наружу: ./index.js держит список своих источников и не снимает их со сцены
   (dropAlienLights).

   Модель грузится асинхронно: до её готовности узел пуст, а отказ загрузки
   подменяет её шаром-заглушкой — светильник остаётся в комнате, а не пропадает
   вместе с файлом.

   В updatables светильник попадает только при castShadow: функция кадра там
   одна — следит, сдвинулся ли источник, и только тогда просит пересобрать его
   карту теней (shadow.autoUpdate выключен, первая карта — по сборке). */
function makeLampNode(object, tag, palette, THREE, warn, updatables) {
  const spec = lightSpecOf(object, tag, warn);
  const node = new THREE.Group();
  node.name = LIGHT_NAME_PREFIX + tag;
  /* светильник не сливается: узел держит источник света и его вид
     (./fabrics/merge.js), габарит светильнику не нужен и не считается */
  node.userData.noMerge = true;

  const url = modelUrlOf(object);
  const stub = function () {
    const bulb = makeLampStub(THREE);
    if (!bulb) {
      warn('светильник «' + tag + '»: заглушка не собрана — в lightObject.stub нет радиуса или сегментов');
      return;
    }
    node.add(bulb);
    /* заглушка может встать после общей проходки теней (модель не загрузилась) */
    enableShadows(bulb, true);
  };
  let info = null;
  if (url) {
    try {
      info = createGlb(tag, { url: url, palette: palette, scale: object.scale });
    } catch (err) {
      warn('светильник «' + tag + '»: модель «' + url + '» не собрана — ' + msgOf(err) + '; шар-заглушка');
    }
  }
  if (info) {
    node.add(info.group);
    info.ready.then(function () {
      if (info.disposed) return;
      /* модель пришла после общей проходки теней (см. buildRoom) — флаги ей здесь */
      enableShadows(info.group, true);
    }, function (err) {
      warn('светильник «' + tag + '»: модель «' + url + '» не загрузилась — '
        + msgOf(err) + '; шар-заглушка');
      if (info.group.parent === node) node.remove(info.group);
      stub();
    });
  } else stub();

  const light = new THREE.PointLight(
    colorOfText(THREE, spec.color), spec.intensity, spec.distance, spec.decay);
  light.name = node.name + ':point';
  light.castShadow = spec.castShadow;
  node.add(light);
  if (spec.castShadow) wireLampShadow(light, updatables, tag, THREE);

  return { node: node, light: light };
}

/* Карта теней светильника: autoUpdate выключен (источник статичен почти
   всегда), первая карта собирается по сборке комнаты, а функция кадра просит
   пересборку только после сдвига источника — процедурное движение или перенос
   узла. Так PointLight не рисует шесть граней куба каждый кадр зря. */
function wireLampShadow(light, updatables, tag, THREE) {
  if (!light.shadow) return;
  light.shadow.autoUpdate = false;
  light.shadow.needsUpdate = true;
  const at = new THREE.Vector3();
  const last = new THREE.Vector3();
  let known = false;
  updatable(updatables, tag, function () {
    light.getWorldPosition(at);
    if (known && at.distanceToSquared(last) <= LIGHT_SHADOW_EPS_SQ) return;
    last.copy(at);
    known = true;
    light.shadow.needsUpdate = true;
  });
}

/* ── сборка внешности: glb, библиотека, код ──────────────────────────── */
/* Возвращает { node, name, updatables?, pending? } либо null: вид не собран,
   предупреждение уже дано, вызывающий ставит встроенный вид по типу.
   pending — сведения для дописывания коллайдера по готовности (glb и код). */
function makeVisualNode(visual, tag, palette, THREE, warn) {
  if (visual.kind === LOOK_GLB) {
    let node = null;
    try {
      node = createGlb(tag, { url: visual.url, palette: palette, scale: visual.scale }).group;
    } catch (err) {
      warn('объект «' + tag + '»: внешность «glb» «' + visual.url + '» не собрана — '
        + msgOf(err) + '; вид по типу');
      return null;
    }
    if (!node) {
      warn('объект «' + tag + '»: внешность «glb» — фабрика вернула пусто; вид по типу');
      return null;
    }
    return {
      node: node, name: MODEL_NAME_PREFIX + tag,
      pending: { what: 'внешность «glb» «' + visual.url + '»', collide: true }
    };
  }

  if (visual.kind === LOOK_LIBRARY) {
    const source = visual.source;
    if (source && source.type === JS_SOURCE) {
      const file = isId(source.file) ? source.file.trim() : visual.id;
      return makeCodeShell(file, tag, LIBRARY_NAME_PREFIX + tag,
        'внешность «library» (kind «' + visual.id + '», код «' + file + '»)', palette, THREE);
    }
    let node = null;
    try {
      node = createFromLibrary(visual.id, LIBRARY, { palette: palette, THREE: THREE });
    } catch (err) {
      warn('объект «' + tag + '»: внешность «library» (kind «' + visual.id + '») не собрана — '
        + msgOf(err) + '; вид по типу');
      return null;
    }
    if (!node) {
      warn('объект «' + tag + '»: внешность «library» — определения «' + visual.id
        + '» нет в assets/data/props-library.json или у него нет источника; вид по типу');
      return null;
    }
    /* модель внутри определения грузится асинхронно: коллайдер — по ней */
    const info = node.userData ? node.userData.glb : null;
    return {
      node: node, name: LIBRARY_NAME_PREFIX + tag,
      pending: info ? { what: 'внешность «library» (kind «' + visual.id + '»)', collide: true } : null
    };
  }

  if (visual.kind === LOOK_JS) {
    return makeCodeShell(visual.file, tag, CODE_NAME_PREFIX + tag,
      'внешность «js» (код «' + visual.file + '»)', palette, THREE);
  }

  return null;
}

/* ── встроенный вид: фабрика по типу ─────────────────────────────────── */
/* Узел, который объект получает по своему типу, если внешности нет или она не
   собралась. Возвращает { node, name, updatables?, pending? } либо null —
   предупреждение уже дано, комната собирается дальше. Ключа props в ответе нет:
   его считает вызывающий по одному правилу (./contracts.js keyOf), а не каждая
   ветка по своему. */
function makeNativeNode(object, tag, palette, THREE, warn) {
  const type = isId(object.type) ? object.type : null;

  /* поля боя (vent/hazard/smoke): вида в мире нет - их рисует бой клетками на
     полу. Объект живёт в данных и редакторе уровней, коллайдера не даёт. */
  if (type === 'vent' || type === 'hazard' || type === 'smoke') return null;

  /* Препятствия боя (cover, obstacle, barrier): вид — fabrics/props.js
     (createBlock), габарит — w/d/h объекта, а без них умолчание из
     fabrics.props.blocks. Объект не интерактивен, но попадает в solids общим
     проходом placeBuilt: значит в World.colliders, в сетку обхода (A*) и в
     выталкивание. Внешность (look/model) у него работает как у прочих:
     видимость заменяется, габарит коллайдера остаётся в данных объекта. */
  if (type && BLOCK_TYPE_SET.has(type)) {
    let node = null;
    try {
      if (type === 'barrier' && object.assembly === 'arrival_wait') {
        node = createWaitingSeats();
      } else if (type === 'barrier' && ['baggage_bed','waiting_rail','guest_ledge','registry_ledge'].includes(object.assembly)) {
        node = createArrivalFixture(object.assembly);
      } else if (type === 'barrier' && ['admin_console','admin_seat'].includes(object.assembly)) {
        node = createAdminAssembly(object.assembly);
      } else if (type === 'barrier' && ['exam_console','exam_seat'].includes(object.assembly)) {
        node = createExamAssembly(object.assembly);
      } else if (type === 'barrier' && object.infill) {
        // Заполнение проёма или ниши. Твёрдое для ходьбы, но без
        // сквозной стены на луче разговора через окно регистрации.
        const { w, h, d } = object;
        node = createWall({ w, h, palette, axis: 'x', thickness: d, recessed: true });
        fitWallProfiles(node, w, h, 'x', true);
        node.userData.noMerge = true;
      } else {
        node = createBlock(type, { palette: palette, w: object.w, d: object.d, h: object.h });
      }
    } catch (err) {
      warn('объект «' + tag + '» типа «' + type + '» пропущен: ' + msgOf(err));
      return null;
    }
    if (!node) { warn('объект «' + tag + '»: фабрика вернула пусто'); return null; }
    return { node: node, name: type + ':' + tag };
  }

  if (type === PRIMITIVE_TYPE) {
    const boxes = asArray(object.boxes);
    if (!boxes.length) {
      warn('объект «' + tag + '» типа «primitive» пропущен: boxes пуст или не задан');
      return null;
    }
    let node = null;
    try {
      node = createPrimitive({ boxes: boxes, palette: palette });
    } catch (err) {
      /* кривая коробка (габарит, цвет, нечисловое смещение) — ошибка данных,
         а не повод не собрать комнату: объект пропускается предупреждением */
      warn('объект «' + tag + '» типа «primitive» пропущен: ' + msgOf(err));
      return null;
    }
    if (!node) { warn('объект «' + tag + '»: фабрика вернула пусто'); return null; }
    return { node: node, name: PRIMITIVE_TYPE + ':' + tag };
  }

  if (type === CUSTOM_TYPE) {
    const kind = isId(object.kind) ? object.kind : '';
    if (!kind) {
      warn('объект «' + tag + '» типа «custom» пропущен: нет поля kind (имя фабрики)');
      return null;
    }
    const rawParams = object.params;
    const params = isPlainObject(rawParams) ? rawParams : {};
    let node = null;
    try {
      node = createCustom(kind, params, THREE, palette);
    } catch (err) {
      warn('объект «' + tag + '» типа «custom» (kind «' + kind + '») пропущен: ' + msgOf(err));
      return null;
    }
    if (!node) {
      warn('объект «' + tag + '» типа «custom» пропущен: kind «' + kind
        + '» не зарегистрирован в fabrics/custom-core.js');
      return null;
    }
    return { node: node, name: CUSTOM_TYPE + ':' + tag };
  }

  if (type === GLB_TYPE) {
    const url = isId(object.url) ? object.url.trim() : '';
    if (!url) {
      warn('объект «' + tag + '» типа «glb» пропущен: нет поля url (путь к .glb или .fbx)');
      return null;
    }
    let node = null;
    try {
      node = createGlb(tag, { url: url, palette: palette, scale: object.scale }).group;
    } catch (err) {
      warn('объект «' + tag + '» типа «glb» пропущен: ' + msgOf(err));
      return null;
    }
    if (!node) { warn('объект «' + tag + '» типа «glb»: фабрика вернула пусто'); return null; }
    return {
      node: node, name: GLB_TYPE + ':' + tag,
      pending: { what: 'типа «glb»', collide: true }
    };
  }

  if (type === LIBRARY_TYPE) {
    const kind = isId(object.kind) ? object.kind.trim() : '';
    if (!kind) {
      warn('объект «' + tag + '» типа «library» пропущен: нет поля kind (id определения)');
      return null;
    }
    /* источник «js»: код асинхронный, поэтому узел ставится сразу оболочкой,
       а содержимое приходит по готовности промиса */
    const source = sourceOf(kind, LIBRARY);
    if (source && source.type === JS_SOURCE) {
      const file = isId(source.file) ? source.file.trim() : kind;
      const shell = makeCodeShell(file, tag, LIBRARY_NAME_PREFIX + tag,
        'типа «library» (kind «' + kind + '», код «' + file + '»)', palette, THREE);
      return shell;
    }
    let node = null;
    try {
      node = createFromLibrary(kind, LIBRARY, { palette: palette, THREE: THREE });
    } catch (err) {
      warn('объект «' + tag + '» типа «library» (kind «' + kind + '») пропущен: ' + msgOf(err));
      return null;
    }
    if (!node) {
      warn('объект «' + tag + '» типа «library» пропущен: определения «' + kind
        + '» нет в assets/data/props-library.json');
      return null;
    }
    const info = node.userData ? node.userData.glb : null;
    return {
      node: node, name: LIBRARY_NAME_PREFIX + tag,
      pending: info ? { what: 'типа «library» (kind «' + kind + '»)', collide: true } : null
    };
  }

  if (type === 'terminal' && object.assembly === 'supply_dispenser') {
    const { node, update } = createSupplyDispenser();
    node.userData.anim = animSpecOf(object, tag, warn);
    const updatables=[];
    updatable(updatables,tag,update);
    return { node, name:'terminal:' + tag, updatables };
  }
  if (type === 'locker' && object.assembly === 'intake_locker') {
    const node = createIntakeLocker();
    node.userData.anim = animSpecOf(object, tag, warn);
    return { node, name:'locker:' + tag };
  }
  const factory = type ? PROP_FACTORIES[type] : null;
  if (!factory) {
    warn('объект «' + tag + '» типа «' + (type || '?') + '» пропущен: в fabrics/props.js нет такой фабрики');
    return null;
  }
  const node = factory({ palette: palette });
  if (!node) { warn('объект «' + tag + '»: фабрика вернула пусто'); return null; }
  /* имя оставляет фабрика; ключ props считает вызывающий (keyOf), поэтому
     здесь его нет */
  return { node: node, name: null };
}

/* ── персонажи комнаты ────────────────────────────────────────────────── */
/* Откуда модель персонажа: поле model — путь к .glb/.fbx строкой либо запись
   { url, height } (так модель задают персонажи data.js → NPC()), затем поле
   look — строка-путь либо внешность { type: 'glb', url, scale, height }.
   Расширение не проверяется: загрузчик выбирает fabrics/model.js, поэтому
   .fbx и .glb у персонажа идут одним путём. height — целевая высота в метрах
   (масштаб подбирается по габариту модели), scale — множитель. Пусто — копия
   героя. Прочие виды внешности у персонажа не читаются: у NPC бывает только
   своя модель или модель героя, промежуточных фабрик у него нет. */
function npcModelOf(npc) {
  if (!npc || typeof npc !== 'object') return null;
  const look = npc.look;
  if (isId(look)) return { url: look.trim(), height: null, scale: npc.scale };
  if (isPlainObject(look)) {
    const type = isId(look.type) ? look.type.trim() : '';
    if (type !== '' && type !== LOOK_GLB) return null;
    const url = isId(look.url) ? look.url.trim() : '';
    if (!url) return null;
    return { url: url, height: look.height, scale: npc.scale ?? look.scale };
  }
  const model = npc.model;
  if (isId(model)) return { url: model.trim(), height: null, scale: npc.scale };
  if (isPlainObject(model)) {
    const url = isId(model.url) ? model.url.trim() : '';
    if (!url) return null;
    return { url: url, height: model.height, scale: npc.scale ?? model.scale };
  }
  return null;
}

/* Та же система жестов и рабочего места для копий героя и собственных моделей. */
function attachHeroCopy(node, id, updatables, work) {
  attachCharacter(node, id, LEGACY_NOA_COPY, updatables, work);
}

/* Модель персонажа по своему url: файл грузит fabrics/model.js (одна загрузка
   на url), копии — клон шаблона (./skinned.js: у скиннед-модели свой скелет и
   кости), тени как у прочих узлов комнаты, анимация — первый клип файла, как
   было у createGlb. Микшер идёт в updatables: ./index.js зовёт его в кадре.
   Отказ загрузки не оставляет персонажа пустым: подменяется копией героя.
   Клипа нет — модель стоит без анимации, а не пропадает. */
function attachModelCopy(node, id, source, THREE, warn, updatables, work) {
  const trace=modelLoadTrace?.begin('npc-copy',{characterId:id,url:source.url});
  const install = function (loaded) {
    if(work && !work.live()){
      if(trace)modelLoadTrace.mark(trace,'retired');
      return false;
    }
    const copy = cloneModel(source.url, loaded.group);
    if (!copy) throw new Error('шаблон модели не дал объект');
    copy.name = NPC_NAME_PREFIX + id + ':mesh';
    copy.traverse(function (child) {
      if (!child.isMesh) return;
      child.castShadow = true; child.receiveShadow = true;
      if (child.isSkinnedMesh) {
        child.frustumCulled = false;
        deferSkinSphere(child);
      }
    });
    node.add(copy);
    work?.warm?.(copy);
    if(trace)modelLoadTrace.attach(trace,copy);
    if (!loaded.animations.length) return;
    const mixer = new THREE.AnimationMixer(copy);
    mixer.clipAction(loaded.animations[0]).play();
    updatable(updatables, node.name, function (dt) { mixer.update(dt); });
  };
  loadModel(source.url, { height: source.height, scale: source.scale }).then(async loaded=>{
    if(!work)return install(loaded);
    await stageCharacterMaps(loaded.group,work,detail=>modelLoadTrace?.mark(trace,'maps-staged',detail));
    return publishCharacter(work,loaded.group,()=>install(loaded));
  }).catch(function (err) {
    if(work && !work.live()){
      if(trace)modelLoadTrace.mark(trace,'retired');
      return;
    }
    if(trace)modelLoadTrace.mark(trace,'failed');
    warn('NPC «' + id + '»: модель «' + source.url + '» не загрузилась — '
      + msgOf(err) + '; копия модели героя');
    attachHeroCopy(node, id, updatables, work);
  });
}

/* Своя модель персонажа из data.js (CHARACTERS) по id записи room.npcs:
   модель, клипы и текстуры персонажа живут в CHARACTERS. Берётся только своя
   модель — если url тот же, что у героя, персонаж остаётся копией героя
   (attachHeroCopy): вид и анимации прежние. */
function ownCharacterOf(id) {
  const def = CHARACTERS[id];
  if (!def || !isPlainObject(def.model) || !isId(def.model.url)) return null;
  const hero = Object.values(CHARACTERS).find(c => c && c.player);
  if (hero && isPlainObject(hero.model) && hero.model.url === def.model.url) return null;
  return def;
}

function captureArrivalKeys(room,node,object,THREE){
  if(room.id==='loc_main'&&object.id==='main_term'&&!node.rotation.y){
    // Capture the actual key surface before static mesh merging. A custom
    // terminal without a key mesh retains its ordinary terminal animation.
    const keys=node.getObjectByName('keys');
    if(keys){
      keys.updateWorldMatrix(true,false);
      const {min,max}=new THREE.Box3().setFromObject(keys);
      const x=(min.x+max.x)/2,z=(min.z+max.z)/2;
      if(max.x-min.x>.12&&max.z-min.z>.06)node.userData.arrivalKeys={
        stationX:node.position.x,stationZ:node.position.z,x,z,y:max.y+.01,lean:.33,
        left:min.x+.02,right:max.x-.02,splitLeft:x+.01,splitRight:x-.01,
        back:min.z+.015,front:max.z-.015};
    }
  }
}

/* Персонаж со своей моделью из CHARACTERS: та же механика, что у героя —
   loadFBXCharacter (./player.js) грузит модель, клипы (idle играет сразу) и
   текстуры. Модель не загрузилась — ./player.js пишет предупреждение в
   консоль и ставит процедурную фигуру (def.tint): персонаж не пропадает.
   Кольцо героя не рисуется (marks false): персонаж не управляется игроком. */
function attachCharacter(node, id, def, updatables, work, combatReady=false) {
  const chr = createPlayer({ def: {...def,peacefulAnimations:true,npcCombatMotion:combatReady}, marks: false, characterWork:work });
  chr.root.name = def === LEGACY_NOA_COPY ? NPC_NAME_PREFIX + 'hero:' + id : NPC_NAME_PREFIX + id + ':mesh';
  chr.root.position.set(0, 0, 0);
  chr.root.rotation.y = 0;
  node.add(chr.root);
  let held = null, gestureSeen=0, request=null;
  let stageLine=undefined, stageLineDone=false, stagedShot=null;
  let contactModel=null,typingContact=null,typingBlend=0;
  let vonomModel=null,vonomContact=null;
  let attention=null;
  let keyboard=null,approach=0;
  const vonomV1Rig=id==='vonom'&&def.model?.url==='./assets/models/characters/vonom_cloud_candidate/vonom_rig_v1.glb';
  const miraContactRig=id==='mira'&&def.model?.url==='./assets/models/Astronaut.fbx';
  const miraV2ContactRig=id==='mira'&&def.model?.url==='./assets/models/characters/mira_cloud_candidate/mira_rig_v2.glb';
  node.userData.playPeaceful=kind=>{request=kind;};
  node.userData.npcBattleActor=chr;
  if(combatReady)node.userData.transferToBattle=placement=>{
    if(chr.disposed||chr.root.parent!==node)return null;
    attention?.restore();typingContact?.restore();vonomContact?.restore();
    chr.reset();
    placement.add(chr.root);
    node.visible=false;
    return chr;
  };
  updatable(updatables, node.name, function (dt) {
    // The same rig can move under a hostile placement. Restore the last
    // peaceful pose corrections once and let combat own its mixer thereafter.
    if(chr.root.parent!==node)return;
    attention?.restore();
    typingContact?.restore();
    vonomContact?.restore();
    const d = node.userData;
    const dialogueLine=d.npcConversation?(d.npcDialogueLine??null):null;
    const lineEnded=!d.npcConversation||dialogueLine!==stageLine;
    if(lineEnded){stageLine=dialogueLine;stageLineDone=false;}
    if(!d.arrivalStage||lineEnded){
      if(stagedShot!==null){
        if(chr.motionToken===stagedShot)chr.impl?.reset?.();
        stagedShot=null;
      }
      if(!d.arrivalStage&&d.npcConversation)stageLineDone=true;
    }
    if(d.arrivalStage&&d.npcRoutine)attention??=createArrivalAttention();
    if(attention&&!d.arrivalStage){
      attention.reset();
      if(approach){approach=0;chr.root.position.set(0,0,0);}
    }
    if(d.npcBattleDead){chr.update(dt,{anim:ANIM_SPEED_DEFAULT});return;}
    if (d.npcRoutine) {
      const item = d.npcCarried || null;
      if (held !== item) { held = item; chr.setCarried(item); }
      const seated=id==='mira' && !!d.npcSeatedWork && !d.npcMoving && !d.npcBattleCivilian;
      // Marek's visible seat mount is a time-driven offset from his reachable
      // nav capsule. On evacuation blend it back to the walking capsule.
      if((id==='arrival_queue_marek'||id==='guard')&&d.npcSeatCancel&&d.npcSeatPlacement){
        const p=d.npcSeatPlacement,delta=Math.hypot(p.x-node.position.x,p.z-node.position.z);
        const k=delta>1e-6?Math.min(1,Math.max(0,dt)*4):1;
        p.x+=(node.position.x-p.x)*k;p.z+=(node.position.z-p.z)*k;p.facing=node.rotation.y;
        if(delta<.035){delete d.npcSeatPlacement;delete d.npcSeatCancel;}
      }
      if((id==='arrival_queue_marek'||id==='guard')&&d.npcSeatPlacement&&!d.npcBattleCivilian){
        const seat=d.npcSeatPlacement,dx=seat.x-node.position.x,dz=seat.z-node.position.z,c=Math.cos(node.rotation.y),sn=Math.sin(node.rotation.y);
        chr.root.position.set(c*dx-sn*dz,0,sn*dx+c*dz);
        chr.root.rotation.y=seat.facing-node.rotation.y;
      }else if(seated){
        // Keep the navigation/interaction capsule at the original reachable
        // position. Only the model is anchored to the approved chair.
        const seat=d.npcSeatedWork,dx=seat.x-node.position.x,dz=seat.z-node.position.z,c=Math.cos(node.rotation.y),sn=Math.sin(node.rotation.y);
        chr.root.position.set(c*dx-sn*dz,0,sn*dx+c*dz);
        chr.root.rotation.y=seat.facing-node.rotation.y;
      }else {chr.root.position.set(0,0,0);chr.root.rotation.y=0;}
      if(id==='vonom'&&d.npcDoorStep)chr.root.position.z=d.npcDoorStep;
      if(id==='emil_sato'&&(d.arrivalStage?.keyboard||approach)){
        // Finish the last half step visually. Keep the route endpoint intact
        // for pathfinding, saving, interaction and the after-queue meeting.
        const keys=d.arrivalStage?.keyboard;
        const target=keys?Math.max(0,Math.min(.57,node.position.z-keys.z-.55)):0;
        const step=Math.max(0,dt)*1.05;
        approach=d.arrivalStage?approach+Math.max(-step,Math.min(step,target-approach)):0;
        chr.root.position.set(Math.sin(node.rotation.y)*approach,0,-Math.cos(node.rotation.y)*approach);
      }
      const facingAway=d.npcConversation||attention?.returning;
      const terminal=d.arrivalStage?.terminal||(d.npcActivity==='work'&&d.npcAnchor?.kind==='terminal');
      const wanted=d.npcMoving?'walk':seated?(facingAway?'sit':'typing'):d.npcActivity==='sit'&&d.npcAnchor?'sit':terminal&&!facingAway?'terminalCode':'idle';
      chr.setLocomotion(wanted);
      const cycle=chr.impl?.clipDuration||0, height=def.model?.height||1.8;
      const speed=Number.isFinite(d.npcMoveSpeed)&&d.npcMoveSpeed>0?d.npcMoveSpeed:1.2;
      chr.setPlaybackRate(d.npcMoving&&cycle>0?Math.max(.25,Math.min(1.4,speed*cycle/(height*.65))):1);
    }
    if(d.npcGesture!==gestureSeen){
      gestureSeen=d.npcGesture;
      if(!attention||request!=='conversation')request=d.npcGestureKind;
    }
    if(attention&&request==='conversation'&&(!d.npcConversation||!d.arrivalStage))request=null;
    // A brief line-specific action has no lifetime beyond this update.
    if(d.arrivalStage?.cue&&d.npcConversation&&chr.ready&&!request&&!d.npcMoving&&!stageLineDone){
      const previousToken=chr.motionToken;
      chr.act(d.arrivalStage.cue);
      if(chr.motionToken!==previousToken)stagedShot=chr.motionToken;
      stageLineDone=true;
    }
    const turningToSpeak=request==='conversation'&&attention&&d.arrivalStage&&
      !d.npcSeatedWork&&!d.npcSeatPlacement&&!attention.facing(d.arrivalStage.yaw);
    if(request&&!turningToSpeak&&chr.ready&&!d.npcMoving&&!['sitIn','sitToType','typeToSit','sitOut'].includes(chr.motionState)){
      const action=(request==='conversation'||request==='talkStand')?(chr.locomotion==='sit'?'sitTalk':id==='mira'?'talkFemale':'talkStand'):request;
      if(chr.act(action)>0)request=null;else request=null;
    }
    chr.update(dt, { anim: ANIM_SPEED_DEFAULT });
    // Only the existing Mira/Astronaut desk contact pose. Do not touch
    // seating transitions, other NPCs, shared clips, or the chair anchor.
    if((miraContactRig||miraV2ContactRig)&&chr.ready&&d.npcSeatedWork&&!d.npcMoving&&!d.npcConversation&&chr.motionState==='typing'){
      if(contactModel!==chr.model){contactModel=chr.model;typingContact=(miraV2ContactRig?createMiraV2TypingContact(chr.model):createMiraTypingContact(chr.model));}
      typingBlend=Math.min(1,typingBlend+Math.max(0,dt)*4);
      typingContact?.apply(typingBlend);
    }else if(id==='emil_sato'&&d.arrivalStage?.keyboard&&chr.ready&&chr.motionState==='terminalCode'){
      const keys=d.arrivalStage.keyboard;
      if(contactModel!==chr.model||keyboard!==keys){
        keyboard=keys;contactModel=chr.model;typingContact=createKeyboardContact(chr.model,keys);
      }
      typingBlend=Math.min(1,typingBlend+Math.max(0,dt)*2);
      typingContact?.apply(typingBlend);
    }else typingBlend=0;
    if(vonomV1Rig&&chr.ready&&!d.npcMoving&&!d.npcConversation&&chr.motionState==='terminalCode'){
      if(vonomModel!==chr.model){vonomModel=chr.model;vonomContact=createVonomTerminalContact(chr.model);}
      vonomContact?.apply();
    }
    if(attention&&d.npcRoutine)attention.apply(node,chr,dt);
  });
}

/* Узел персонажа: группа на его месте (низ на y = 0, как у прочих узлов),
   внутри — своя модель (любого формата: .glb или .fbx), персонаж со своей
   моделью из CHARACTERS либо копия героя. Место ставит вызывающий buildRoom,
   но поза задаётся здесь: id и поворот нужны узлу до того, как он попадёт в
   props. Модель грузится асинхронно и садится в узел по готовности: до этого
   персонаж стоит на месте пустым. */
function makeNPCNode(npc, id, geo, THREE, warn, updatables, room, combatReady) {
  const node = new THREE.Group();
  node.name = NPC_NAME_PREFIX + id;
  node.position.set(num(npc.x, geo.cx), 0, num(npc.z, geo.cz));
  node.rotation.y = num(npc.rot, num(npc.rotation, 0));
  if(npc.seatedWork===true&&npc.seatPose)node.userData.npcSeatedWork=npc.seatPose;

  const work=roomCharacterWork(node,room);
  const source = npcModelOf(npc);
  if (source) { attachModelCopy(node, id, source, THREE, warn, updatables, work); return node; }
  const own = ownCharacterOf(npc.characterId) || ownCharacterOf(id);
  if (own) { attachCharacter(node, id, own, updatables, work, combatReady); return node; }
  attachHeroCopy(node, id, updatables, work);
  return node;
}

/* ── враги комнаты ────────────────────────────────────────────────────── */
/* Модель врага по полю model записи: строка-путь. Расширение .js — код
   assets/props-code, его собирает fabrics/jscode.js по имени файла без папки и
   расширения; прочее — файл модели, формат выбирает fabrics/model.js по
   расширению (.glb/.fbx). Пусто — заглушка. */
function enemyModelOf(raw, id, warn) {
  const value = raw ? raw[ENEMY_MODEL_FIELD] : undefined;
  if (value === undefined || value === null) return null;
  if (!isId(value)) {
    warn('враг «' + id + '»: model — не путь к файлу модели — куб-заглушка');
    return null;
  }
  const url = value.trim();
  /* путь без ?query и #hash: по нему ищется расширение, как в fabrics/model.js */
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  const dot = path.lastIndexOf('.');
  const ext = dot < 0 ? '' : path.slice(dot + 1).toLowerCase();
  if (ext === ENEMY_CODE_EXT) return { kind: ENEMY_CODE_EXT, url: url, file: codeNameOf(path) };
  return { kind: ENEMY_MODEL_KIND, url: url, height: Number.isFinite(raw.modelHeight)&&raw.modelHeight>0 ? raw.modelHeight : null };
}

/* Имя кода из пути: assets/props-code/enemy-drone.js → enemy-drone. По имени
   /__code отдаёт текст, поэтому папку и расширение надо отрезать. */
function codeNameOf(path) {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const file = path.slice(cut + 1);
  const dot = file.lastIndexOf('.');
  return dot < 0 ? file : file.slice(0, dot);
}

/* Путь модели без ведущего «./»: запись комнаты пишет путь от корня проекта
   («assets/models/…»), CHARACTERS — от точки входа («./assets/models/…») —
   это один и тот же файл. */
function pathKeyOf(url) {
  const text = textOf(url);
  return text.indexOf('./') === 0 ? text.slice(2) : text;
}

/* Враг-персонаж: тип врага (поле enemy записи) — ключ CHARACTERS со своей
   моделью (охранник: guard → security.fbx со скелетом и клипами). Тогда запись
   собирается механикой персонажа (attachEnemyCharacter) — тем же путём, что
   NPC: модель, клипы и PBR-текстуры берутся из CHARACTERS. Путь model записи
   обязан совпадать с моделью персонажа: иная модель — обычная ветка модели
   (attachEnemyModel), а не чужой персонаж под чужим именем. Тип без записи в
   CHARACTERS или персонаж без своей модели — тоже обычная ветка: враги-
   заглушки (дрон, турель, саботажник) собираются как раньше. */
function enemyCharacterOf(raw, source) {
  if (!source || source.kind !== ENEMY_MODEL_KIND) return null;
  const type = textOf(raw ? raw.characterId || raw[ENEMY_TYPE_FIELD] : '');
  const def = type ? CHARACTERS[type] : null;
  if (!def || !isPlainObject(def.model) || !isId(def.model.url)) return null;
  if (pathKeyOf(def.model.url) !== pathKeyOf(source.url)) return null;
  return def;
}

/* Заглушка врага: красный куб по низу узла. Врага без вида не бывает — модель
   не загрузилась или код не собрался, значит он виден хотя бы кубом, а не
   пустым местом. Флаги теней ставятся и здесь: заглушка встаёт и после общей
   проходки теней (модель не загрузилась позже сборки). */
function addEnemyStub(node, THREE) {
  const stub = new THREE.Mesh(
    new THREE.BoxGeometry(ENEMY_STUB_SIZE_M, ENEMY_STUB_SIZE_M, ENEMY_STUB_SIZE_M),
    new THREE.MeshStandardMaterial({ color: ENEMY_STUB_COLOR })
  );
  stub.name = ENEMY_STUB_NAME;
  stub.position.y = ENEMY_STUB_SIZE_M / 2;
  node.add(stub);
  enableShadows(stub, true);
  return stub;
}

/* Модель врага по url: шаблон кэширует fabrics/model.js (один файл — одна
   загрузка на url), копию даёт cloneModel (у скиннед-модели свой скелет, иначе
   две копии делили бы кости). Анимация — первый клип файла, как у персонажа;
   микшер идёт в updatables. Отказ загрузки — предупреждение и куб-заглушка:
   враг остаётся на своём месте. Промис не отказывает: коллайдер считается по
   готовности вида в любом случае. */
// Scale the individual clone, never the URL-cached template. FBX may use cm.
export function fitEnemyModel(copy, height, THREE) {
  const fitted = new THREE.Group();
  fitted.add(copy);
  copy.updateMatrixWorld(true);
  copy.traverse(c => { if(c.isSkinnedMesh) c.computeBoundingBox(); });
  const box = new THREE.Box3().setFromObject(copy);
  const size = box.getSize(new THREE.Vector3());
  if (!Number.isFinite(size.y) || size.y <= 0) throw new Error('Invalid enemy model bounds');
  const k = height / size.y;
  const center = box.getCenter(new THREE.Vector3());
  fitted.scale.setScalar(k);
  fitted.position.set(-center.x*k, -box.min.y*k, -center.z*k);
  fitted.updateMatrixWorld(true);
  return fitted;
}
function attachEnemyModel(item, source, THREE, warn, updatables, palette) {
  const mountYaw = item.node.rotation.y;
  return loadModel(source.url).then(function (loaded) {
    const copy = cloneModel(source.url, loaded.group);
    if (!copy) throw new Error('шаблон модели не дал объект');
    copy.name = item.id + ':mesh';
    copy.traverse(function (child) {
      if (!child.isMesh) return;
      child.castShadow = true; child.receiveShadow = true;
      if (child.isSkinnedMesh) child.frustumCulled = false;
    });
    if(isAresPhantomVisual(source.url)){
      const state=createDroneVisualPresentation(copy,loaded.animations,THREE);
      item.node.add(copy);item.node.userData.enemyModel=state;
      updatable(updatables,item.id,dt=>{if(!item.node.userData.corpseId)state.mixer.update(dt);});
      return;
    }
    item.node.add(source.height ? fitEnemyModel(copy, source.height, THREE) : copy);
    if (!loaded.animations.length) return;
    /* Ось Turret_Yaw есть только у турели: её клипы fire/hit/death играет
       enemyClip (src/engine.js), а idle крутится фоном. Остальные GLB-враги
       (образцы арены) живут как раньше: первый клип файла, бой их не трогает */
    let yawNode = null;
    copy.traverse(function (child) { if (!yawNode && child.name === 'Turret_Yaw') yawNode = child; });
    if (!yawNode) {
      const mixer = new THREE.AnimationMixer(copy);
      const actions=Object.fromEntries(loaded.animations.map(c=>[c.name,mixer.clipAction(c)]));
      const idle=mixer.clipAction(loaded.animations[0]);idle.play();
      item.node.userData.corpseAnimation={mixer,actions,idle,current:idle,hold:false};
      updatable(updatables,item.id,dt=>{if(!item.node.userData.corpseId)mixer.update(dt);});
      return;
    }
    const mixer = new THREE.AnimationMixer(copy);
    const actions = {};
    for (const clip of loaded.animations) {
      if (clip && clip.name && !actions[clip.name]) actions[clip.name] = mixer.clipAction(clip);
    }
    const idle = actions.idle || mixer.clipAction(loaded.animations[0]);
    idle.setLoop(THREE.LoopRepeat, Infinity); idle.play();
    // Authored mount stays fixed; battle-view events present the separate animated head.
    item.node.rotation.y = mountYaw;
    const modelState = { mixer, actions, idle, current: idle, hold: false,
      ...createTurretPresentation(item.node, copy, THREE) };
    mixer.addEventListener('finished', function (e) {
      if (e.action === idle || modelState.hold) return;
      idle.reset(); idle.setLoop(THREE.LoopRepeat, Infinity); idle.fadeIn(0.15).play();
      modelState.current = idle;
    });
    item.node.userData.enemyModel = modelState;
    updatable(updatables, item.id, function (dt) {
      if(!item.node.userData.corpseId)mixer.update(dt);
    });
  }).catch(function (err) {
    warn('враг «' + item.id + '»: модель «' + source.url + '» не загрузилась — '
      + msgOf(err) + '; куб-заглушка');
    if(isAresPhantomVisual(source.url))return attachEnemyCode(item,{kind:ENEMY_CODE_EXT,file:'enemy-drone',url:LEGACY_DRONE_VISUAL_URL},palette,THREE,warn,updatables);
    addEnemyStub(item.node, THREE);
  });
}

/* Враг-персонаж (охранник): та же механика, что у NPC — createPlayer →
   loadFBXCharacter (./player.js): скелет-модель, клипы CHARACTERS (idle играет
   сразу) и PBR-текстуры. Кольцо героя не рисуется (marks false): враг не
   управляется игроком. Ручка клипов ложится на узел (userData.enemyActor):
   ./engine.js включает ею fire/hit/death, а у врагов-заглушек ручки нет и бой
   идёт как раньше. update идёт в updatables (кадр комнаты), как у NPC.
   ready — готовность вида: до неё узел пуст, а габарит (коллайдер) нулевой;
   модель не загрузилась — ./player.js пишет предупреждение и ставит
   процедурную фигуру: враг остаётся на своём месте. Промис не отказывает:
   коллайдер считается по готовности вида в любом случае. */
function attachEnemyCharacter(item, def, updatables) {
  return new Promise(function (resolve) {
    const chr = createPlayer({ def: {...def,npcCombatMotion:true}, marks: false, onReady: function () { resolve(); } });
    chr.onDispose = resolve;
    chr.root.name = item.id + ':mesh';
    // The enemy node already owns the battle placement. NPC registry spawn
    // coordinates belong to their peaceful scene, never to this child mesh.
    chr.root.position.set(0, 0, 0);
    chr.root.rotation.y = 0;
    item.node.add(chr.root);
    item.node.userData.enemyActor = chr;
    updatable(updatables,item.id,dt=>{if(!item.node.userData.corpseId)chr.update(dt,{anim:ANIM_SPEED_DEFAULT,speed:item.node.userData.enemyMotionSpeed});});
  });
}

/* Код врага (assets/props-code): собирает fabrics/jscode.js, update — в
   updatables. Код исполняется на каждый экземпляр, а не клонируется: его
   update замкнут на узлы своего экземпляра (качание корпуса, винты дрона), и
   копия узла осталась бы неподвижной. Отказ — предупреждение и куб-заглушка.
   Промис не отказывает (см. attachEnemyModel). */
function attachEnemyCode(item, source, palette, THREE, warn, updatables) {
  return createFromCode(source.file, { THREE: THREE, palette: palette }).then(function (built) {
    if (!built) throw new Error('код «' + source.file + '» не собран — причина в консоли');
    item.node.add(built.group);
    enableShadows(built.group, true);
    if (typeof built.update !== 'function') return;
    updatable(updatables,item.id,dt=>{if(!item.node.userData.corpseId)built.update(dt);});
  }).catch(function (err) {
    warn('враг «' + item.id + '»: код «' + source.file + '» не собран — ' + msgOf(err)
      + '; куб-заглушка');
    addEnemyStub(item.node, THREE);
  });
}

/* Узел врага: группа на месте записи (низ на y = 0 либо по полю y), внутри —
   вид: модель, персонаж (у врага с типом из CHARACTERS), код или куб-заглушка.
   Поза задаётся здесь, как у персонажа: id и поворот нужны узлу до постановки.
   ready — промис готовности вида; null значит «вид уже на месте» (заглушка).
   Коллайдер по ready считает вызывающий: до неё узел пуст, а габарит у
   пустого нулевой. */
function makeEnemyNode(raw, id, geo, palette, THREE, warn, updatables, npc) {
  const node = new THREE.Group();
  node.name = ENEMY_NAME_PREFIX + id;
  node.position.set(num(raw.x, geo.cx), num(raw.y, 0), num(raw.z, geo.cz));
  node.rotation.y = num(raw.rot, num(raw.rotation, 0));

  const item = { id: id, node: node, ready: null };
  const live=npc?.userData.transferToBattle?.(node);
  if(live){
    node.userData.enemyActor=live;
    // Clear a seat/terminal offset over the deployment, never by snapping
    // the seated mesh to the interaction capsule on the alarm frame.
    const start=live.root.position.clone(),yaw=live.root.rotation.y;
    let blend=0;
    updatable(updatables,id,dt=>{
      if(node.userData.corpseId)return;
      if(blend<1){
        blend=Math.min(1,blend+dt*2);
        const left=1-blend*blend*(3-2*blend);
        live.root.position.copy(start).multiplyScalar(left);
        live.root.rotation.y=yaw*left;
      }
      live.update(dt,{anim:ANIM_SPEED_DEFAULT,speed:node.userData.enemyMotionSpeed});
    });
    if(!live.ready)item.ready=live.modelLoad?.promise;
    return item;
  }
  const source = enemyModelOf(raw, id, warn);
  const own = raw.arrivalActor===true ? (ownCharacterOf(raw.npcId)||LEGACY_NOA_COPY) : enemyCharacterOf(raw, source);
  if (!source && !own) { addEnemyStub(node, THREE); return item; }
  item.ready = source?.kind === ENEMY_CODE_EXT
    ? attachEnemyCode(item, source, palette, THREE, warn, updatables)
    : own
      ? attachEnemyCharacter(item, own, updatables)
      : attachEnemyModel(item, source, THREE, warn, updatables, palette);
  return item;
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Собирает комнату из данных.
 * @param {object} room запись комнаты из loadWorld() — rect, h, floor, objects,
 *   npcs, enemies (поле light читается только у объекта с type «light»: у
 *   комнаты свет свой, его ставит ./lighting3.js)
 * @param {{ metal: string, panel: string, accent: string, light: string, grime: string }} palette палитра модуля
 * @param {object} THREE модуль Three.js
 * @returns {{ group: object, colliders: Array<{x: number, z: number, w: number, d: number,
 *     enemy?: boolean, tag?: string}>,
 *   props: Object<string, object>, warnings: string[],
 *   updatables: Array<function(number): void>, lights: Array<object>,
 *   doors: Array<{tag: string, node: object, state: string,
 *     rect: {x: number, z: number, w: number, d: number}|null, target: number}>,
 *   merge: {before: number, after: number, removed: number, groupCount: number,
 *     bakedMeshes: number, reusedMeshes: number, models:{bakedMeshes:number, reusedMeshes:number}} }}
 *   merge — отчёт слияния статической геометрии (./fabrics/merge.js): сколько
 *   мешей было (before) и стало (after), сколько ушло в слитые (removed) и
 *   сколько слитых узлов добавлено (groupCount); модели .glb приходят позже и
 *   сливаются после возврата, поэтому в before/after они не входят. Для них
 *   merge.models отдельно считает исходные меши с запеканием и без него.
 *   sources света комнаты здесь нет: свет комнаты ставит ./lighting3.js.
 *   lights — только точечные источники объектов type «light» (может быть пуст):
 *   ./index.js отличает по ним свой свет от чужого.
 *   doors — двери с состоянием (двери в перегородке внутри комнаты): запись на
 *   дверь, по ней ./index.js собирает World.doors и включает препятствие
 *   закрытой двери. rect — прямоугольник полотна (в World.colliders он идёт
 *   только когда дверь закрыта), state — open/closed, target — 1/0 для движка.
 *   Позиции узлов в props — мировые (rect.x/rect.z уже учтены): движок читает
 *   node.position как точку в мире (луч, ближайший объект, кольцо фокуса).
 *   colliders у врагов (room.enemies) несут enemy: true и tag: id записи — по
 *   ним цель боя отличается от мебели; у прочих препятствий этих полей нет.
 *   updatables — update(dt) из кода объектов (источник определения «js»),
 *   mixer.update(dt) у моделей .glb с клипами, update(dt) простого движения
 *   (поле motion, ./motion.js) и слежение за сдвигом источника у светильника с
 *   castShadow: ./index.js зовёт его в кадре.
 *   Массив жив, коллайдеры и updatables дописываются после return, поэтому
 *   держать нужно ссылки, а не копии.
 */
export function buildRoom(room, palette, THREE, options={}) {
  if (!room || typeof room !== 'object' || Array.isArray(room)) throw new Error('[builder] комната — не объект');
  if (!palette || typeof palette !== 'object') throw new Error('[builder] нет палитры модуля');
  if (!THREE || typeof THREE.Group !== 'function' || typeof THREE.Box3 !== 'function') {
    throw new Error('[builder] не передан модуль THREE');
  }

  // First Arrival only: start the same cache promises for actors closest to
  // the authored spawn before farther construction-order requests. The usual
  // loader handles failures; no extra waits or new models enter the scene.
  if(room.id==='loc_main'&&options?.initialModelOrigin){
    const plan=initialCharacterPreloadPlan(room.npcs,options.initialModelOrigin,options.initialModelRadius,npc=>{
      if(npcModelOf(npc))return null; // Custom height/scale source has its own options.
      return ownCharacterOf(npc.characterId)||ownCharacterOf(npc.id.trim());
    });
    for(const {url} of plan)loadModel(url).catch(()=>{});
  }

  const warnings = [];
  const warn = function (text) { warnings.push(text); };

  const rect = room.rect && typeof room.rect === 'object' ? room.rect : {};
  const geo = {
    detailed: room.id === 'loc_main',
    w: num(rect.w, 0),
    d: num(rect.d, 0),
    h: num(room.h, 0),
    cx: num(rect.x, 0),
    cz: num(rect.z, 0)
  };
  // Только пол и стены. Палитра объектов, дверей и моделей остаётся исходной.
  const finish = roomVisual(room)?.finish;
  const shellPalette = finish ? { ...palette, shellFinish: finish } : palette;

  const group = new THREE.Group();
  group.name = 'room:' + (isId(room.id) ? room.id : '?');
  /* группа стоит в начале координат: мировые координаты несут сами узлы,
     поэтому props[tag].position совпадает с мировой точкой объекта */

  const colliders = [];
  const props = {};
  /* источники света, собранные объектами комнаты (тип «light»): ./index.js
     добавляет их к своим и не снимает со сцены кадровым фильтром, а при смене
     комнаты освобождает их карты теней */
  const lights = [];
  /* узлы с физическим объёмом: { node, object } — объект нужен коллайдеру
     (solid/collider/colliderOffset), сам коллайдер считается после сборки */
  const solids = [];
  /* двери с состоянием (в перегородке внутри комнаты): записи
     { tag, node, state, rect, target, solid } — из них ./index.js собирает
     World.doors и по ним включает препятствие закрытой двери */
  const doors = [];
  /* модели .glb и код: файл грузится асинхронно, их коллайдер дописывается по
     готовности. Сюда же — вид по look/model (glb, определение библиотеки, код)
     и полотно двери, нарисованное видом */
  const pendingModels = [];
  /* update из кода объектов (источник определения «js»), микшеры анимаций
     GLB и простое движение (поле motion): список функций update(dt), его
     ./index.js зовёт в кадре. Функция
     копится сразу, а не по готовности кода или файла: она сама ждёт
     загруженный update и готовый mixer. */
  const updatables = [];

  /* ── постановка и подмена вида ─────────────────────────────────────────
     Собранный узел ставится одним путём — от вида это не зависит: место из
     объекта, ключ props (id или tag), коллайдер по габаритам (готовым или по
     готовности файла). Неудача асинхронного вида — подмена на встроенный вид
     по типу: объект остаётся в комнате, а не пустотой. */
  function placeBuilt(built, object, tag, visual) {
    const node = built.node;
    /* ключ props — tag: он же keyOf(object, index), одна таблица ключей */
    const key = tag;
    if (isId(built.name)) node.name = built.name;
    placeNode(node, object, geo);
    group.add(node);
    if (isId(key)) put(props, key, node, warn);
    if (built.updatables) for (const fn of built.updatables) updatables.push(fn);
    wireGlbAnimation(node, object, tag, warn, updatables);
    wireMotion(node, object, tag, warn, updatables, THREE);
    if (built.pending) {
      const item = Object.assign({ tag: tag, node: node, object: object }, built.pending);
      /* у вида-внешности отказ загрузки закрывается встроенным видом по типу */
      if (visual) item.onFail = function () { swapToNative(item); };
      pendingModels.push(item);
    } else {
      solids.push({ node: node, object: object });
    }
  }

  /* Подмена узла вида на встроенный: старый узел уходит из сцены, новый встаёт
     тем же местом, ключи props переводятся на него, поля квестов копируются. */
  function swapBuilt(built, oldNode, object, tag) {
    const node = built.node;
    /* ключ props — tag: он же keyOf(object, index), одна таблица ключей */
    const key = tag;
    if (isId(built.name)) node.name = built.name;
    placeNode(node, object, geo);
    if (oldNode && oldNode.parent === group) group.remove(oldNode);
    group.add(node);
    enableShadows(node, true);   /* узел встал после общей проходки теней */
    for (const k of Object.keys(props)) if (props[k] === oldNode) props[k] = node;
    if (isId(key) && !has(props, key)) put(props, key, node, warn);
    applyQuestFields(node, object);
    applyInteractiveFlag(node, object);
    const anchor = interactionAnchor(object);
    if (anchor) node.userData.interactionAnchor = anchor;
    captureArrivalKeys(room,node,object,THREE);
    /* узел встал после markInteractives: признаки взаимодействия переходят со
       старого узла, иначе объект тихо перестал бы нажиматься */
    carryInteractive(oldNode, node);
    if (built.updatables) for (const fn of built.updatables) updatables.push(fn);
    wireGlbAnimation(node, object, tag, warn, updatables);
    wireMotion(node, object, tag, warn, updatables, THREE);
    if (built.pending) {
      pendingModels.push(Object.assign({ tag: tag, node: node, object: object }, built.pending));
      return;
    }
    // Box3.setFromObject обновляет сам узел и потомков, но не предков.
    // Поздняя подмена одного объекта не требует прохода по соседям.
    node.parent?.updateWorldMatrix(true, false);
    const box = colliderOfObject(node, object, THREE);
    if (box) colliders.push(box);
    else if (object.solid !== false) {
      warn('объект «' + tag + '» (встроенный вид): нулевые габариты — коллайдер не добавлен');
    }
  }

  /* Внешность не загрузилась: ставим встроенный вид по типу (не пустоту). */
  function swapToNative(item) {
    const native = makeNativeNode(item.object, item.tag, palette, THREE, warn);
    if (!native) return;
    swapBuilt(native, item.node, item.object, item.tag);
  }

  /* Полотно двери не загрузилось: встроенное полотно на то же место. */
  function swapDoorLeaf(item) {
    const spec = doorSpecs.find(function (s) { return s.tag === item.tag; });
    if (!spec) return;
    const leaf = createDoor({ palette, w: spec.width, h: spec.height, wallHeight: spec.interior ? 0 : geo.h, detailed: geo.detailed });
    if (!leaf) return;
    placeLeaf(leaf, spec, geo);
    if (item.node && item.node.parent === group) group.remove(item.node);
    group.add(leaf);
    for (const key of Object.keys(props)) if (props[key] === item.node) props[key] = leaf;
    applyQuestFields(leaf, item.object);
    applyInteractiveFlag(leaf, item.object);
    /* полотно встало после markInteractives — дверь остаётся нажимаемой */
    carryInteractive(item.node, leaf);
    /* анимация и движение данные задают объекту, а не узлу: встроенное полотно
       подменяет вид, поэтому те же провода, что в swapBuilt — иначе смена
       модели молча теряла бы motion и pressAnim */
    wireGlbAnimation(leaf, item.object, item.tag, warn, updatables);
    wireMotion(leaf, item.object, item.tag, warn, updatables, THREE);
    /* дверь с состоянием: запись ведёт новый узел, нажатие снова переключает
       состояние (габарит для препятствия считается по новому полотну) */
    const rec = item.door || null;
    if (rec) {
      rec.node = leaf;
      if (rec.solid) rec.solid.node = leaf;
      wireDoorState(leaf, rec);
    }
  }

  /* пол */
  if (geo.w > 0 && geo.d > 0) {
    const floor = createFloor({ w: geo.w, d: geo.d, palette: shellPalette, detailed: geo.detailed });
    floor.position.set(geo.cx, 0, geo.cz);
    /* пол не сливается: ./index.js берёт его меши по имени узла (луч клика,
       тени только принимает — ./index.js: collectFloors) */
    floor.userData.noMerge = true;
    group.add(floor);
  } else {
    warn('room.rect без w/d — пол не построен');
  }
  if (!isId(room.floor)) warn('room.floor не задан — пол строится материалом палитры по умолчанию');

  /* объекты: сначала двери (их проёмы нужны стенам), потом пропсы */
  const doorSpecs = [];
  const usedDoorIndexes = new Set();

  asArray(room.objects).forEach(function (object, index) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) {
      warn('objects[' + index + ']: не объект — пропущен');
      return;
    }
    if (!DOOR_TYPES.has(object.type)) return;
    usedDoorIndexes.add(index);
    const tag = keyOf(object, index);
    const spec = doorSpec(object, geo, tag, warn);
    if (!spec) return;
    spec.tag = tag;
    doorSpecs.push(spec);
  });

  /* проёмы по сторонам: только у дверей в стене комнаты. У двери в перегородке
     проёма в периметре нет — стена остаётся целой, а дверь стоит по своим
     координатам с состоянием (открыта/закрыта) */
  const openingsBySide = { n: [], s: [], w: [], e: [] };
  for (const spec of doorSpecs) {
    if (spec.interior) continue;
    openingsBySide[spec.side].push({ from: spec.along - spec.half, to: spec.along + spec.half });
  }

  /* полотно двери: ось x — как собрано фабрикой, ось z — доворот на четверть */
  for (const spec of doorSpecs) {
    /* внешность двери (look/model): полотно рисуется видом, проём остаётся за
       данными — w/h объекта по-прежнему задают отверстие в стене (doorSpec их
       требует). Дверь в стене — проход, а не препятствие: коллайдера нет ни у
       фабричного полотна, ни у вида в нём, поэтому collide: false. У двери в
       перегородке препятствие есть, но только когда она закрыта: его ведёт
       запись состояния (registerDoorState), а не built.colliders. */
    let door = null;
    if (spec.visual.kind !== LOOK_NATIVE) {
      const built = makeVisualNode(spec.visual, spec.tag, palette, THREE, warn);
      if (built) {
        if (isId(built.name)) built.node.name = built.name;
        door = placeLeaf(built.node, spec, geo);
        group.add(door);
        put(props, spec.tag, door, warn);
        if (built.updatables) for (const fn of built.updatables) updatables.push(fn);
        wireGlbAnimation(door, spec.object, spec.tag, warn, updatables);
        wireMotion(door, spec.object, spec.tag, warn, updatables, THREE);
        const rec = spec.interior ? registerDoorState(door, spec, solids, doors) : null;
        if (built.pending) {
          const item = {
            tag: spec.tag, node: door, object: spec.object,
            what: 'дверь, полотно во внешности', collide: false, code: !!built.pending.code,
            door: rec
          };
          item.onFail = function () { swapDoorLeaf(item); };
          pendingModels.push(item);
        }
        continue;
      }
      /* не собралась — makeVisualNode уже предупредил, ниже встроенное полотно */
    }
    door = createDoor({ palette, w: spec.width, h: spec.height, wallHeight: spec.interior ? 0 : geo.h, detailed: geo.detailed });
    if (!door) { warn('дверь «' + spec.tag + '»: фабрика вернула пусто'); continue; }
    placeLeaf(door, spec, geo);
    group.add(door);
    put(props, spec.tag, door, warn);
    /* дверь в стене — проход, в коллайдеры не идёт; дверь в перегородке идёт в
       записи состояния: препятствие у неё включает состояние */
    wireMotion(door, spec.object, spec.tag, warn, updatables, THREE);
    if (spec.interior) registerDoorState(door, spec, solids, doors);
  }

  addWalls(group, geo, shellPalette, openingsBySide, colliders, warn);

  /* пропсы */
  asArray(room.objects).forEach(function (object, index) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) return;
    if (usedDoorIndexes.has(index)) return;

    const tag = keyOf(object, index);
    const type = isId(object.type) ? object.type : null;
    /* лампы в кадре нет: объект типа lamp пропускается — свет даёт ./lighting3.js */
    if (type === LAMP_TYPE) return;

    /* светильник — единственный объект, который ставит свой источник света.
       Место — как у прочих объектов (position, включая y над полом), но в
       props узел не ложится: луч и нажатие ищут объекты там, а светильник не
       интерактивен. Коллайдера у него тоже нет — это лампа, а не мебель.
       Вид (модель или шар-заглушка) собирает makeLampNode, свет — оттуда же:
       он уходит в lights, иначе ./index.js принял бы его за чужой. */
    if (type === LIGHT_TYPE) {
      const lamp = makeLampNode(object, tag, palette, THREE, warn, updatables);
      placeNode(lamp.node, object, geo);
      group.add(lamp.node);
      lights.push(lamp.light);
      return;
    }

    /* перегородка: своя фабрика и обязательный коллайдер. Габарит считает общий
       проход по solids ниже: Box3 собранного узла, то есть для повёрнутой стены —
       описанный прямоугольник. Ходьбу через стены гасит nav движка, он читает
       World.colliders (./index.js: collectWalls → World.colliders). */
    if (type === WALL_TYPE) {
      const returnPane = geo.detailed && tag === 'office_corner'
        ? room.objects.find(o => o?.id === 'office_glass' && o.style === 'glass') : null;
      const wall = makeInnerWall(object, geo, shellPalette, tag, warn, returnPane);
      if (!wall) return;
      /* видом перегородка не подменяется: её габарит и коллайдер считаются по
         w/h и повороту, а имя «wall:<тег>» — контракт с ./index.js. look и model
         в данных перегородки — одно предупреждение, стена строится как стена. */
      if ((object.look !== undefined && object.look !== null) || modelUrlOf(object)) {
        warn('объект «' + tag + '» типа «wall»: внешность (look/model) не применяется — габарит и коллайдер задаёт стена');
      }
      group.add(wall);
      put(props, tag, wall, warn);
      /* перегородка движется как любой узел: габарит для коллайдера считается
         по ней после сборки, до первого кадра, — движение коллайдер не двигает */
      wireMotion(wall, object, tag, warn, updatables, THREE);
      solids.push({ node: wall, object: object });
      return;
    }

    /* внешность: look → старое model → встроенная фабрика по типу. Выбор вида —
       одно место, visualOf; неудача вида не повод не собрать комнату: ниже
       встроенный вид по типу, предупреждение уже дано. Тип, тег, переход,
       событие и коллайдер читаются из самого объекта — подменяется только вид. */
    const visual = visualOf(object, tag, warn);
    if (visual.kind !== LOOK_NATIVE) {
      const built = makeVisualNode(visual, tag, palette, THREE, warn);
      if (built) { placeBuilt(built, object, tag, true); return; }
    }

    const native = makeNativeNode(object, tag, palette, THREE, warn);
    if (!native) return;
    placeBuilt(native, object, tag, false);

  });

  /* ── персонажи комнаты (room.npcs) ─────────────────────────────────────
     Отдельный проход: персонаж — не объект (нет type, тега, коллайдера), но
     место, поворот и вид у него свои. Узел встаёт в props по id и помечается
     интерактивным: диалог начинается нажатием, и движок ищет персонажа там же,
     где прочие нажимаемые объекты (./engine.js). Поля interactive и quest не
     читаются — у персонажа их нет. */
  asArray(room.npcs).forEach(function (raw, index) {
    const at = 'npcs[' + index + ']';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      warn(at + ': персонаж задан не записью { id, x, z, rot } — пропущен');
      return;
    }
    const id = isId(raw.id) ? raw.id.trim() : '';
    if (!id) { warn(at + ': персонаж без id — пропущен'); return; }
    const node = makeNPCNode(raw, id, geo, THREE, warn, updatables, options?.characterRoom, room.id==='loc_main');
    group.add(node);
    put(props, id, node, warn);
    node.userData.interactive = true;
    node.userData.npcId = id;
    node.userData.npcName = textOf(raw.name);
    node.userData.npcRole = textOf(raw.role);
    const dialogue = textOf(raw.dialogue);
    if (dialogue !== '') node.userData.dialogue = dialogue;
  });

  /* ── враги комнаты (room.enemies) ──────────────────────────────────────
     Отдельный проход рядом с персонажами: враг — не объект (нет type, тега
     props и взаимодействия), но место, поворот и вид у него свои. Узел несёт
     userData.enemy (тип), userData.tag (id записи) и userData.isEnemy: по ним
     врага отличают свои и цели боя. В props он не ложится и явно помечен
     неинтерактивным (userData.interactive = false): с врагом не говорят —
     ни нажатие, ни событие, ни анимация нажатия у него не работают.
     Коллайдер — по габариту собранного узла, с полями enemy и tag: враг
     попадает в препятствия ходьбы и в список целей боя одним прямоугольником.
     Вид приходит по готовности (модель, код), поэтому коллайдер считается
     тогда же — до неё узел пуст, а габарит у пустого нулевой. */
  function enemyReady(item) {
    if (item.node.userData.enemyActor?.disposed) return;
    item.node.userData.enemyReady=true;
    item.node.updateWorldMatrix(true,true);
    const box = colliderOf(item.node, THREE);
    if (!box) {
      warn('враг «' + item.id + '»: нулевые габариты — коллайдера и цели боя нет');
      return;
    }
    box.enemy = true;
    box.tag = item.id;
    colliders.push(box);
  }

  /* id врагов комнаты: ключ цели боя, повтор пропускается предупреждением */
  const enemyIds = new Set();

  function addEnemy(raw, index = null, onReady = null) {
    const at = 'enemies[' + index + ']';
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      warn(at + ': враг задан не записью { id, enemy, x, z, rot, model } — пропущен');
      return;
    }
    const id = isId(raw.id) ? raw.id.trim() : '';
    if (!id) { warn(at + ': враг без id — пропущен'); return; }
    /* повтор id — та же беда, что повтор тега у объектов: ключ цели боя обязан
       быть один (put предупреждает так же для props) */
    if (enemyIds.has(id)) {
      if(index!==null)warn(at + ': id «' + id + '» объявлен повторно — враг пропущен');
      const existing=group.children.find(n=>n.userData?.isEnemy && n.userData.tag===id);
      if(existing?.userData.enemyReady&&typeof onReady==='function')onReady(existing);
      return existing;
    }
    enemyIds.add(id);
    const type = textOf(raw[ENEMY_TYPE_FIELD]);
    if (type === '') { warn(at + ': у врага «' + id + '» нет типа (поле enemy) — пропущен'); return; }

    const npc=!raw.corpse && room.id==='loc_main' && raw.npcId && id===raw.npcId+'_hostile' ? props[raw.npcId] : null;
    const item = makeEnemyNode(raw, id, geo, palette, THREE, warn, updatables, npc);
    group.add(item.node);
    item.node.userData.enemy = type;
    item.node.userData.tag = id;
    item.node.userData.isEnemy = !raw.corpse;
    item.node.userData.enemyReady=false;
    /* явный запрет взаимодействия главнее любых полей (см. markInteractives) */
    item.node.userData[INTERACTIVE_FIELD] = false;
    if(raw.corpse){markCorpseNode(item.node,raw.corpse);item.node.visible=false;}
    function finishEnemy(){
      if(raw.corpse){
        const shown=settleCorpseNode(item.node,raw.corpse,THREE);
        // Actor asset loader can publish a provisional procedural model before
        // the real FBX. Keep it invisible, then settle the exact model once ready.
        if(!shown&&item.node.userData.enemyActor){
          let done=false;
          updatable(updatables,item.id,()=>{if(!done&&item.node.userData.enemyActor?.kind==='fbx')done=settleCorpseNode(item.node,raw.corpse,THREE);});
        }
        return;
      }
      enemyReady(item);
      if(item.node.userData.enemyReady&&typeof onReady==='function')onReady(item.node);
    }
    if (!item.ready) finishEnemy();
    else item.ready.then(finishEnemy,finishEnemy);
    return item.node;
  }
  asArray(room.enemies).forEach((raw,index)=>addEnemy(raw,index));

  /* поля квестов и флаг взаимодействия пишутся вторым проходом: узел уже
     стоит, ветка сборки неважна */
  asArray(room.objects).forEach(function (object, index) {
    if (!object || typeof object !== 'object' || Array.isArray(object)) return;
    const node = propNodeOf(props, object, index);
    if (!node) return;
    applyQuestFields(node, object);
    applyInteractiveFlag(node, object);
    const anchor = interactionAnchor(object);
    if (anchor) node.userData.interactionAnchor = anchor;
    captureArrivalKeys(room,node,object,THREE);
  });

  /* интерактивные узлы помечаются здесь и только здесь: userData.interactive и
     userData.tag — результат одного правила (markInteractives выше). После
     второго прохода: поля квестов, анимации и действия уже на узлах. */
  markInteractives(group, props, room, warn);

  /* ламп нет: свет комнаты целиком ставит ./lighting3.js после сборки.
     Габариты — после того как вся комната на своих местах. */
  group.updateMatrixWorld(true);
  /* тени: всё собранное в комнате отбрасывает и принимает, пол — только
     принимает (иначе настил темнил бы сам себя и пол — единственный меш,
     который тени не бросает) */
  enableShadows(group, true);
  enableShadows(group.getObjectByName(FLOOR_NAME), false);
  // Обшивка ARES только принимает тени, как и настил.
  if (room.id === 'loc_arena_ares') fitAresBay(room, group);
  if (room.id === 'loc_arena_builds') fitCalibrationBay(room, group);
  addWayfindingMesh(group,room,geo,doorSpecs,num(FABRICS.wall?.thicknessM,.24),THREE);
  for (const item of solids) {
    const node = item.node;
    /* стены уже собраны collectWalls по узлам wall: второй коллайдер из
       полного bbox объекта дал бы дубль втрое толще корпуса */
    if (item.object && item.object.type === 'wall') continue;
    const box = colliderOfObject(node, item.object, THREE);
    // Крышка и стойки высокого укрытия должны срезаться вместе с корпусом.
    if (geo.detailed && item.object?.type === 'cover') node.userData.noMerge = true;
    if (geo.detailed && !item.door) fitRoomEquipment(node, item.object);
    /* дверь с состоянием: прямоугольник нужен и открытой двери — ./index.js
       включает по нему препятствие, когда дверь закроют. В built.colliders он
       не идёт: дверь ведёт запись World.doors, а не общий список комнаты.
       В built.colliders его присутствие дало бы второй прямоугольник после
       синхронизации состояния в ./index.js. */
    if (item.door) {
      item.door.rect = box || null;
      if (!box && item.object.solid !== false) {
        warn('дверь «' + item.door.tag + '»: нулевые габариты — препятствия у закрытой двери не будет');
      }
      continue;
    }
    if (box) colliders.push(box);
    else if (item.object.solid !== false) {
      warn('объект «' + (node.name || '?') + '»: нулевые габариты — коллайдер не добавлен');
    }
  }

  /* .glb и код: узел встал пустым, поэтому габарит считается по содержимому,
     когда оно пришло. Коллайдер дописывается в тот же массив colliders уже
     после return — движок обязан держать ссылку на массив, а не копию
     (./index.js). what — чем объект нарисован (тип «glb», определение
     библиотеки, внешность look/model, полотно двери, код) — попадает в текст
     предупреждения; collide: false у полотна двери: проход препятствием не
     становится. Коллайдер считается по правилам объекта (colliderOfObject):
     solid/collider/colliderOffset работают и у вида, и у кода. */
  for (const item of pendingModels) {
    const userData = item.node.userData || {};
    const ready = item.code ? (userData.code ? userData.code.ready : null) : (userData.glb ? userData.glb.ready : null);
    if (!ready) {
      warn('объект «' + item.tag + '» (' + item.what + '): нет обещания '
        + (item.code ? 'сборки кода' : 'загрузки модели'));
      continue;
    }
    ready.then(function () {
      if (userData.glb?.disposed) return;
      /* модель пришла после проходки теней (см. выше) — флаги ставим ей здесь */
      enableShadows(item.node, true);
      if (item.collide) {
        // В том числе после перемещения корня комнаты в редакторе.
        // Box3 сам обновит поддерево модели при измерении коллайдера.
        item.node.parent?.updateWorldMatrix(true, false);
        const box = colliderOfObject(item.node, item.object, THREE);
        if (box) colliders.push(box);
        else if (item.object.solid !== false) {
          warn('объект «' + item.tag + '» (' + item.what + '): нулевые габариты — коллайдер не добавлен');
        }
      }
      /* Модель пришла — внутри её узла те же десятки мешей, что у любого .glb,
         а сборка уже вернулась (слияние по концу сборки их не видело). Сливаем
         по готовности и только внутри узла: коллайдер посчитан выше и от
         слияния не меняется). У подвижных частей можно объединить жёстко
         закреплённые детали внутри каждой части, сохранив сам узел клипа. */
      const options = geo.detailed && !item.code && fitRoomEquipment(item.node, item.object);
      const result = mergeStatic(item.node, options);
      merge.models.bakedMeshes += result.bakedMeshes;
      merge.models.reusedMeshes += result.reusedMeshes;
    }, function (err) {
      warn('объект «' + item.tag + '» (' + item.what + '): '
        + (item.code ? 'код не собран' : 'модель не загрузилась') + ' — '
        + (err && err.message ? err.message : err));
      /* вид не загрузился — объект остаётся в комнате встроенным видом по типу */
      if (typeof item.onFail === 'function') item.onFail();
    });
  }

  /* ── слияние статической геометрии ─────────────────────────────────────
     Меши, которые не двигаются и не нажимаются, склеиваются в один на материал
     (./fabrics/merge.js): вызовов отрисовки становится в разы меньше, картинка
     та же — поза каждой части запекается в геометрию. Делается по концу
     сборки, когда всё поставлено и флаги теней/коллайдеры уже посчитаны:
     иначе слитые меши ушли бы из габарита узла. Модели .glb приходят позже и
     сливаются каждая по своей готовности (цикл pendingModels выше).
     Не сливаются: интерактивные узлы, враги, пол, стены, светильники,
     движимое (motion, узлы из треков анимации моделей, код) и сами узлы
     props/дверей — по ним движок берёт точку объекта. Узлы из protect
     остаются в сцене, их внутренние меши можно сливать. */
  const protectedNodes = new Set();
  for (const key of Object.keys(props)) protectedNodes.add(props[key]);
  for (const rec of doors) if (rec && rec.node) protectedNodes.add(rec.node);
  const merge = mergeStatic(group, { protect: protectedNodes });
  // Эти счётчики заполняются по готовности моделей, отдельно от синхронной комнаты.
  merge.models = { bakedMeshes: 0, reusedMeshes: 0 };
  /* Помеченные noMerge узлы (стены, пол) в комнату не сливаются: их адресуют
     снаружи — по имени «wall:*» ./index.js считает коллайдер-стены, по узлу
     пола берутся меши луча. Зато внутри себя они сливаются свободно: слитые
     меши остаются их детьми, поэтому габарит узла (коллайдер-стена) и меши
     пола не меняются. Счётчик слияния пополняется дельтой по узлу. */
  const inner = [];
  group.traverse(function (node) {
    // У стены шесть граней, но две поверхности. Сохраняем отдельный
    // меш секции для среза и исходные индексы материалов для редактора.
    if (node.isMesh && node.name === 'wall-body') groupFaces(node.geometry, node.material);
    if (!node.userData || node.userData.noMerge !== true) return;
    if (typeof node.name !== 'string') return;
    if (node.name.indexOf(WALL_NAME_PREFIX) !== 0 && node.name !== FLOOR_NAME) return;
    inner.push(node);
  });
  for (const node of inner) {
    const innerMerge = mergeStatic(node);
    if (!innerMerge.removed) continue;
    merge.after += innerMerge.after - innerMerge.before;
    merge.removed += innerMerge.removed;
    merge.groupCount += innerMerge.groupCount;
    merge.bakedMeshes += innerMerge.bakedMeshes;
    merge.reusedMeshes += innerMerge.reusedMeshes;
  }

  return { group, colliders, props, warnings, updatables, lights, doors, merge, addEnemy };
}

/**
 * Перечитать библиотеку объектов (?dev): правка assets/data/props-library.json
 * из редактора применяется к следующей сборке комнаты (world/reloadRoom).
 * @param {Object<string, object>} next содержимое файла целиком
 * @returns {boolean} принята ли библиотека (объект «id → определение»)
 */
export function reloadLibraryDefinitions(next) {
  if (!next || typeof next !== 'object' || Array.isArray(next)) return false;
  LIBRARY = next;
  return true;
}

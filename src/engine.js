/* ══════════════════════════════════════════════════════════════════════════
   src/engine.js · ЛОР-РЕДАКЦИЯ · часть 2/3
   Рендер, камеры, ввод, движение по графу помещений, двери с допуском,
   взаимодействия по данным PROPS, мост в кодекс.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';

import { CONFIG, CHARACTERS, LOOKS, PROPS, LOCATIONS, SECTORS, HEROES, ITEMS, TERMINAL_CHECKS, ACTS, refreshLabels } from './data.js';
import { t, reloadDictionary, RU_PARTS } from './i18n.js';
import { createAudio } from './engine/audio.js';
import { installCoop } from './engine/coop.js';
import { DEV, createDevChannel } from './engine/dev.js';
import { installCamera } from './engine/camera.js';
import { installInteractions } from './engine/interaction.js';
import { reloadDialogues, reloadQuests } from './games.js';
import Core, { Bus, State, Store, Game, Games, Dialogue, Quests, Items, Progress, Save, Combat, log, toast, sfx, setHostMode, Codex, Facts } from './core.js';
import { createNetHost } from './core/host.js';
import { createPlayer, createPartner } from './world/player.js';
/* рендер мира — комната из src/world: единственный рендер, флага нет */
import { World, mountWorldNew, enterRoom, reloadRoom } from './world/index.js';
/* отражения сцены: своё процедурное окружение из lighting.json → environment
   (вместо белой студии RoomEnvironment); при смене комнаты ставится заново */
import { applyEnvironment, ensureEnvironment, deckEnvironment, HAS_ENV_CONFIG } from './world/environment.js';
/* предел карты теней из профиля графики — та же формула минимума, по которой
   свет комнаты берёт размер из lighting.json (см. applyShadowCap) */
import { shadowMapLimit } from './world/lighting3.js';
/* данные мира (?dev): сброс кеша модуля и перечитывание библиотеки объектов */
import { invalidateModule, reloadLinks } from './world/loader.js';
import { reloadLibraryDefinitions } from './world/builder.js';
/* единственный слой интерфейса (меню, кодекс, HUD, окна, пауза, настройки) */
import { UI, Bridge } from './ui2/index.js';
/* боевое ядро и правило доступности слота — одно на экран и на клавиши:
   иначе клавиша 5 запускала бы то, что кнопка показывает серой */
import { createBattle } from './combat/index.js';
/* чистая модель боя и вид боевой сцены: движок остаётся оркестратором */
import {
  BATTLE_NEIGHBOURS, REACH_EPS, shortest, cellCentreOf, cellAtPoint, reachableCells, coverCells, sectorPolygon,
  battleLineOfSight, battlePathCells, abilityDefOf, battleWeaponsOf, selectedAttackHand,
  battleForecastOptions, battleReachOf, battleActionCost, isCellAbility, battleSlotsOf,
  battleQueueForecastOf, battleQueueBrief, battleQueueView, battleCellGap, coverAtCellFor,
  flankTargetFor, enemyOnFlankSide, flankCells, rushCells, enemyInContact,
  enemyTacticOf, enemyTargetClassOf, nearestLivingHeroOf, nearestHeroFor, enemyTargetReachable,
  nearestReachableHero, enemyReachableSet, enemyCellFree, peaceRoll, peaceD20, attackRollOf,
  damageRollOf, enemyDefOfPeace
} from './combat/scene.js';
/* решения ИИ: цель, клетка, профиль сложности. Движок только исполняет */
import { chooseTarget, profileOf, supportTarget, hpPct, planAction } from './combat/ai.js';
import { createBattleView } from './combat/scene-view.js';
import { slotReason } from './ui2/combat.js';
/* канал комнаты (?coop): WebSocket /__ws, второй герой приходит по сети.
   Канал правок (?dev) — тот же адрес, отдельное соединение: connectDev */
import { connectRoom, sendMessage, connectDev } from './net.js';

window.__ECHO_BOOT__ = true;
const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
/* камера: все числа — в config.camera; перевод угла к горизонту в полярный
   угол OrbitControls делает src/engine/camera.js (phi = 90° − угол). */
const CM = CONFIG.camera;
/* группа: состав, клавиши переключения и числа следования — config.party.
   id участников берутся из членов CHARACTERS (src/data.js): неизвестный id
   пропускается, а не создаёт пустого героя. Пустой список — игра остаётся с
   одним управляемым героем: тем, у кого в данных стоит player. */
const PT = CONFIG.party || {};
/* без списка клавиш группа всё равно переключается: остаётся прежняя F1
   (центрирование на герое — режим группы из одного участника) */
const SWITCH_KEYS = Array.isArray(PT.switchKeys) && PT.switchKeys.length ? PT.switchKeys : ['F1'];
const memberIds = (Array.isArray(PT.members) ? PT.members : []).filter(id => typeof id === 'string' && CHARACTERS[id]);
if (!memberIds.length) {
  const own = Object.keys(CHARACTERS).find(k => CHARACTERS[k].player) || Object.keys(CHARACTERS)[0];
  if (own) memberIds.push(own);
}

const params = { ...CONFIG.defaults };
try { const s = JSON.parse(Store.get(CONFIG.settingsKey) || 'null'); if (s?.params) Object.assign(params, s.params); } catch (e) {}
/* сложность ИИ — обычная настройка движка: пишется в params и localStorage */
if (!params.aiProfile) params.aiProfile = 'normal';
let gfx = CONFIG.graphics[params.profile] || CONFIG.graphics.opt;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => Store.set(CONFIG.settingsKey, JSON.stringify({ params, collapsed: document.body.classList.contains('set-hidden') })), 300); };

const mount = document.getElementById('stage');
let renderer;
const GRAB = (() => { try { return new URLSearchParams(location.search).has('grab'); } catch (e) { return false; } })();
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: GRAB }); }
catch (e) { document.getElementById('bootMsg').textContent = t('boot.webgl_unavailable') || 'WebGL unavailable.'; document.getElementById('bootMsg').classList.add('err'); throw e; }
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
/* замер window.__PERF__: сброс info.render свой (см. perfTick у цикла) — так
   в calls и triangles попадает кадр целиком, вместе со всеми проходами
   постобработки, а не последний её проход */
renderer.info.autoReset = false;
/* Тон-маппинг ACES применяется РОВНО ОДИН раз — в OutputPass (см. блок
   постобработки ниже). При рендере в render target материал компрессию не
   считает: three кладёт toneMapping в программу только когда
   currentRenderTarget === null, а EffectComposer рисует в буфер. Поэтому
   renderer.toneMapping здесь включён, но в первом проходе не срабатывает, а
   OutputPass берёт режим и экспозицию из того же renderer — второй компрессии
   нет. Обратный вариант (toneMapping у рендерера, OutputPass без него) потребовал
   бы правки аддона: режим OutputPass читает из renderer.toneMapping.
   Экспозиция: главная — комнаты (src/world/index.js из lighting.json), здесь
   запасное значение graphics.exposure.default; фоторежим возвращает значение
   комнаты, а не эту величину. */
renderer.toneMapping = THREE.ACESFilmicToneMapping;
const DEFAULT_EXPOSURE = CONFIG.graphics && CONFIG.graphics.exposure ? CONFIG.graphics.exposure.default : undefined;
if (Number.isFinite(DEFAULT_EXPOSURE)) renderer.toneMappingExposure = DEFAULT_EXPOSURE;
else console.warn('[engine] graphics.exposure.default нет в config.json — экспозиция остаётся умолчанием three');
mount.appendChild(renderer.domElement);
renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070a0e);
/* Туман: цвет — graphics.postfx.fogColor (тёмный сине-серый в тон сцене вместо
   фиолетового #120a24, который спорил с янтарным светом), плотность — params.fog
   (ползунок из config.defaults.fog). FogExp2: туман = 1 − exp(−(p·z)²), то есть
   при 0.018 на 26 м (предел отлёта камеры) 20 %, на 45 м (дальний угол комнаты
   23.5 × 15.5) ≈48 %: дальний план тонет в тёмном, но силуэты держатся.
   Числа тумана в коде не живут. */
const FX_CFG = CONFIG.graphics && CONFIG.graphics.postfx ? CONFIG.graphics.postfx : {};
scene.fog = new THREE.FogExp2(FX_CFG.fogColor || 0x000000, params.fog);

/* камера, постобработка и виды живут в src/engine/camera.js. Здесь остаются
   сами объекты и текущая камера: перспектива/изометрия переключается (V), и
   этот переключатель читают десятки мест движка, поэтому переменная наша, а
   модуль пишет в неё через деп-сеттер. */
let camera = null, isoMode = false;
const camApi = installCamera({
  renderer, scene, params, persist,
  get nearestTag() { return nearestTag; },
  get gfx() { return gfx; },
  get camera() { return camera; }, set camera(v) { camera = v; },
  get isoMode() { return isoMode; }, set isoMode(v) { isoMode = v; },
  get focus() { return focus; },
  get camBound() { return camBound; }, set camBound(v) { camBound = v; },
  get lastInput() { return lastInput; }, set lastInput(v) { lastInput = v; },
  get player() { return player; },
  get party() { return party; },
  get battle() { return battle; },
  get photoMode() { return photoMode; },
  get sprinting() { return sprinting; },
  get currentSpeed() { return currentSpeed; },
  get introT() { return introT; }, set introT(v) { introT = v; },
  get key() { return key; },
  get joy() { return joy; },
  get _v() { return _v; },
  get _f() { return _f; },
  get _r() { return _r; },
  get _dir() { return _dir; }
});
const { controls, composer, bloomPass, fxaaPass, gradeU, applyPostfx, onResize, setIso,
  panCamera, syncCameraToFocus, orbitTo, clampTilt, rotateAzimuth, applyAzimuth,
  zoomByWheel, tacticalView, roomRect, clampToRoom, updateCamera } = camApi;
addEventListener('resize', onResize);

/* Окружение сцены — своё, процедурное: тёмная серо-синяя база, широкий
   янтарный источник сверху-сбоку, холодный блик с противоположной стороны,
   полоса у горизонта (всё — lighting.json → environment). Раньше здесь стоял
   RoomEnvironment: белая студия, и металл отражал белое ничто. Карту строит
   src/world/environment.js и прогоняет через PMREM — точка та же, что была
   у студии, прочий код о смене не знает. */
function setRoomEnvironment() {
  if (World.deckReflection) applyEnvironment(scene, renderer, deckEnvironment());
  else applyEnvironment(scene, renderer);
}
if (!HAS_ENV_CONFIG) console.warn('[engine] в lighting.json нет раздела environment — отражения по запасным значениям');

/* комната в кадре — своя (?room=<id>), а не всегда loc_main. Поэтому
   точка появления героя берётся по комнате, а не из координат loc_main: у своей
   комнаты (config.player.spawn.location) — поза из config.json, у прочих — их
   spawn из room.json (иначе центр rect). roomPlace обновляет onEnterRoom. */
let roomPlace = null;
let pendingArrival = null;
/* комната в кадре: её запись из assets/data/world/*.json. Нужна бою — враги
   комнаты (room.enemies) и её прямоугольник приходят только отсюда */
let currentRoom = null;
/* группа в кадре: [{ id, ctl, facing, following }], ctl === player — активный.
   Заполняется после создания героя (ниже); до этого null — placeHero не трогает
   спутников, которых ещё нет. */
let party = null;
const basePlace = CONFIG.player.spawn;
function placeForRoom(room, spawn) {
  const s = room && room.id === basePlace.location ? basePlace : (spawn || basePlace);
  return {
    x: s.x, z: s.z,
    y: Number.isFinite(s.y) ? s.y : 0,
    facing: Number.isFinite(s.facing) ? s.facing : 0,
    location: room && typeof room.id === 'string' ? room.id : null
  };
}
/* поставить героя в точку p и записать позу в состояние; location — комната в кадре.
   y — уровень палубы комнаты (src/world/loader.js: deckY): герой встаёт на пол
   своей палубы, а не всегда на нулевую. */
function placeHero(p) {
  /* герой поставлен принудительно — приказ и разгон прошлого места снимаются
     первыми: иначе остаток скорости увёл бы его из новой точки (stopMoving
     объявлен ниже — функция поднимается, как и в switchMember) */
  stopMoving();
  player.root.position.set(p.x, Number.isFinite(p.y) ? p.y : 0, p.z);
  facing = Number.isFinite(p.facing) ? p.facing : 0;
  player.root.rotation.y = facing;
  State.player.pos.x = p.x; State.player.pos.z = p.z; State.player.facing = facing;
  if (p.location) { State.player.location = p.location; lastLocation = p.location; Codex.enterLocation(p.location); }
  /* герой поставлен на новое место (вход в комнату, телепорт домой, загрузка):
     камера снова привязана к нему — снятая WASD привязка относилась к прошлому
     месту, и без этого после перехода камера осталась бы в центре новой комнаты */
  camBound = true;
  /* спутники — рядом с героем: по прошлой комнате они бы отстали навсегда */
  snapCompanions();
}
/* прибытие в другую комнату: комнату собирает src/world/index.js,
   позу героя ставит движок — тем же способом, что teleportHome() */
function onEnterRoom(spawn, room) {
  if (room) currentRoom = room;
  if (!spawn) return;
  /* комнату уже собрали со своим светом и экспозицией (src/world/index.js:
     lighting.exposure, а без неё — graphics.exposure.default). Фоторежим
     запоминает новое значение: выход вернёт экспозицию ЭТОЙ комнаты */
  if (photoMode) photoExposure = renderer.toneMappingExposure;
  /* комната собрана: её свет (lighting3) поставил карты теней с размером из
     lighting.json — предел профиля возвращаем здесь, а не только при смене
     настроек */
  applyShadowCap(gfx.shadow);
  /* Пересборка PMREM нужна только при смене набора отражаемых приборов. */
  if (roomPlace?.location !== room?.id) setRoomEnvironment();
  else ensureEnvironment(scene);
  roomPlace = {
    x: spawn.x, z: spawn.z,
    /* y приходит от мира: комната палубы −1 стоит ниже, герой — на её полу */
    y: Number.isFinite(spawn.y) ? spawn.y : 0,
    facing: Number.isFinite(spawn.facing) ? spawn.facing : 0,
    location: room && typeof room.id === 'string' ? room.id : (roomPlace && roomPlace.location) || null
  };
  /* Загрузка применит сохранённую позу после сборки навигации этой палубы. */
  if (!pendingArrival) placeHero(roomPlace);
  wallRects = null;   /* стены прошлой комнаты больше не считаются видимостью */
  stopMoving();
}
/* мир собирается всегда: другого рендера нет. Модуль комнаты читается лениво,
   поэтому монтирование асинхронно — движок ждёт готовую комнату (top-level
   await в модуле) и стартует уже внутри неё */
const mounted = await mountWorldNew(scene, renderer, camera, controls, { onEnterRoom });
setRoomEnvironment();
roomPlace = placeForRoom(mounted.room, mounted.spawn);
const startingPlace = { ...roomPlace };
currentRoom = mounted.room;
/* первый участник группы — управляемый герой: его создаёт тот же конструктор,
   что и героя раньше, только персонаж берётся из состава (config.party.members) */
/* ?play=1: отладочный старт ждёт готовности героя. Флаг ставит playWhenReady
   (ниже), гасит onReady героя: старт не может опередить модель. */
let playPending = false;
let player = createPlayer({
  def: CHARACTERS[memberIds[0]],
  onProgress: p => UI.bootProgress(p),
  onReady: fb => {
    UI.bootDone(fb ? t('boot.rig_skeleton') : t('boot.rig_loaded'));
    if (fb) toast(t('toast.fbx_fallback'), 'warn');
    if (playPending) { playPending = false; playWhenReady(); }
    /* смена облика (setLook) тоже приходит сюда по готовности модели:
       облик, ждавший загрузки (applyHeroLook), применяется сейчас */
    if (heroLookPending) applyHeroLook(heroLookWant);
  }
});
scene.add(player.root);
/* остальные участники — те же контроллеры, модель и клипы у них общие с героем
   (кэш в src/world/player.js): лишней загрузки на каждого нет. Кольцо героя
   (setMark) горит только у активного. */
party = [{ id: memberIds[0], ctl: player, facing: 0, following: false }];
player.setMark(true);
for (const id of memberIds.slice(1)) {
  const ctl = createPlayer({ def: CHARACTERS[id] });
  ctl.setMark(false);
  scene.add(ctl.root);
  party.push({ id, ctl, facing: 0, following: false });
}

/* ── облик героя по надетой броне (src/data.js → LOOKS) ────────────────────
   Броня слота body может задавать облик полем look: био-костюм — soltrans.
   lookOfGear берёт id облика по надетой броне (нет look — базовый облик,
   null). applyHeroLook надевает облик на активного героя: def — персонаж
   активного героя (CHARACTERS) плюс модель и клипы облика (LOOKS), для
   базового — сам персонаж. Надетый облик помнит контроллер (player.lookId,
   src/world/player.js: setLook), поэтому та же броня модель не пересоздаёт.
   Модель ещё грузится (player.ready === false) — облик ждёт готовности и
   применяется в onReady героя. Зовётся на старте, на 'loaded' (сохранение и
   новая игра), на 'gear' (смена снаряжения в сумке) и при смене активного
   участника (switchMember: снаряжение общее на отряд). */
let heroLookPending = false;   /* облик ждёт готовности модели героя */
let heroLookWant = null;       /* какой облик применить по готовности */

function lookOfGear(gear) {
  const itemId = gear && typeof gear === 'object' ? gear.body : null;
  const it = itemId ? ITEMS[itemId] : null;
  const look = it && typeof it.look === 'string' ? it.look : '';
  return look && Object.prototype.hasOwnProperty.call(LOOKS, look) ? look : null;
}

function heroLookDef(lookId) {
  const base = (player && player.def && CHARACTERS[player.def.id]) || CHARACTERS[memberIds[0]] || CHARACTERS.noa;
  return lookId && Object.prototype.hasOwnProperty.call(LOOKS, lookId) ? { ...base, ...LOOKS[lookId] } : base;
}

function applyHeroLook(lookId) {
  const look = typeof lookId === 'string' && Object.prototype.hasOwnProperty.call(LOOKS, lookId) ? lookId : null;
  if (!player) return;
  if (!player.ready) { heroLookPending = true; heroLookWant = look; return; }
  heroLookPending = false;
  /* тот же облик уже на этом герое — модель не пересоздаём */
  if (player.lookId === look) return;
  if (typeof player.setLook !== 'function') return;
  player.setLook(heroLookDef(look), look);
}

/* облик по снаряжению из состояния: старт без сохранения — сразу, с
   сохранением — по 'loaded' (Save.load ниже); модель ещё грузится — ждёт onReady */
applyHeroLook(lookOfGear(State.player.gear));

let currentSpeed = 0, moveState = 'idle', facing = 0;
let sprinting = false, mobileSprint = false;
let nearestTag = null, photoMode = false, worldFrozen = false, introT = 99;
/* экспозиция комнаты, снятая на входе в фоторежим: на выходе возвращается она,
   а не прежняя константа 1.32 — у комнаты своя, из lighting.json (1.2) */
let photoExposure = null;
/* ── точка интереса камеры (как в DOS2) ────────────────────────────────
   ЕДИНАЯ точка, куда камера смотрит и вокруг которой облетает. Каждый кадр она
   подтягивается к герою (lerp, config.camera.followLerp), пока камера ПРИВЯЗАНА
   к герою (camBound, флаг ниже): герой идёт — focus догоняет, герой стоит —
   focus стоит на нём. Панорама WASD (или джойстик) привязку снимает: тогда
   focus не следует за героем вообще, а едет только от панорамы. F1 возвращает
   привязку и ставит focus на героя мгновенно.
   controls.target — зеркало focus для OrbitControls, camera.position = focus +
   смещение (угол, дистанция), которое задают кнопки мыши и колесо. */
let camBound = true;                    /* камера привязана к герою — focus за ним */
const focus = new THREE.Vector3().copy(controls.target);

let alarmT = 0, sirenAcc = 0, sirenHi = false, lastInput = performance.now();
let wallRects = null, lastLocation = null;
const cooldowns = {};
const keys = new Set(); const key = c => keys.has(c);
const joy = { active: false, id: null, x: 0, y: 0 };
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _dir = new THREE.Vector3(), _v = new THREE.Vector3(), _prev = new THREE.Vector3();
/* общий луч мыши: его читают и взаимодействия (interaction.js), и боевой клик */
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();

/* ── звук ──
   Синтез на Web Audio живёт в src/engine/audio.js; здесь только громкость
   из настроек (геттер: параметр меняется в рантайме). */
const Audio = createAudio(() => params.vol);

/* ── графика ── */
let shadowsWereOn = true;
/* Карта теней: число профиля (config.json → graphics.<profile>.shadow,
   0 / 1024 / 2048) — не флаг, а верхний предел размера. Реальный размер
   источника = min(профиль, lighting.json), его считает shadowMapLimit.
   Ставится по всей сцене, а не одному key: карту теней держат и светильники
   комнаты (src/world/builder.js), профиль ограничивает и их. Размер из данных
   запоминается на источнике один раз (userData.shadowMapBase): иначе после
   смены профиля карта ужималась бы навсегда. Готовая карта новый mapSize не
   принимает — она пересоздаётся (shadow.map = null), иначе тени остались бы
   прежнего размера. */
function applyShadowCap(cap) {
  const limit = Number.isFinite(cap) ? cap : 0;
  scene.traverse(o => {
    const shadow = o.shadow;
    if (!shadow || !shadow.mapSize || o.castShadow !== true) return;
    if (!Number.isFinite(o.userData.shadowMapBase)) o.userData.shadowMapBase = shadow.mapSize.x;
    const size = shadowMapLimit(o.userData.shadowMapBase, limit);
    if (!(size > 0) || shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    if (shadow.map) { shadow.map.dispose(); shadow.map = null; }
  });
  renderer.shadowMap.needsUpdate = true;
}
function applyProfile() {
  gfx = CONFIG.graphics[params.profile] || CONFIG.graphics.opt;
  const pr = Math.min(devicePixelRatio || 1, gfx.pr);
  renderer.setPixelRatio(pr); composer.setPixelRatio(pr);
  /* 0 — тени выключены совсем: ни одного прохода по картам теней */
  const on = gfx.shadow > 0;
  renderer.shadowMap.enabled = on;
  if (on !== shadowsWereOn) { shadowsWereOn = on; scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); }); }
  renderer.shadowMap.needsUpdate = true;
  applyShadowCap(gfx.shadow);
  bloomPass.enabled = gfx.bloom > 0; fxaaPass.enabled = gfx.fxaa !== false;
  onResize();
}

/* взаимодействия, маркер, видимость, движение и группа живут в
   src/engine/interaction.js; здесь только подключение с доступом к состоянию
   движка (геттеры/сеттеры: владение переменными остаётся у движка). */
const intApi = installInteractions({
  params, shortest, key, Audio, _v, _prev, _dir, ray, ndc, scene,
  applyHeroLook, lookOfGear, centerOnHero, refreshPeacePanel, battleClick, peaceClick,
  get player() { return player; }, set player(v) { player = v; },
  get party() { return party; },
  get battle() { return battle; },
  get camBound() { return camBound; }, set camBound(v) { camBound = v; },
  get battleSelected() { return battleSelected; }, set battleSelected(v) { battleSelected = v; },
  get sprinting() { return sprinting; }, set sprinting(v) { sprinting = v; },
  get mobileSprint() { return mobileSprint; },
  get currentSpeed() { return currentSpeed; }, set currentSpeed(v) { currentSpeed = v; },
  get moveState() { return moveState; }, set moveState(v) { moveState = v; },
  get facing() { return facing; }, set facing(v) { facing = v; },
  get nearestTag() { return nearestTag; }, set nearestTag(v) { nearestTag = v; },
  get photoMode() { return photoMode; },
  get lastLocation() { return lastLocation; }, set lastLocation(v) { lastLocation = v; },
  get wallRects() { return wallRects; }, set wallRects(v) { wallRects = v; },
  get lastInput() { return lastInput; }, set lastInput(v) { lastInput = v; },
  get T() { return T; },
  get pressShared() { return pressShared; },
  get doorShared() { return doorShared; },
  get camera() { return camera; }
});
const { stopMoving, faceObject, grantAccess, interact, terminalCheck, openTerminal,
  reportActionError, segmentHitsWall, computeNearest, routeTo, handleTap,
  updateMovement, updateParty, snapCompanions, switchMember, updateMarker,
  updateFocusRing, showMarker, hideMarker, tapPoint } = intApi;

/* ══════════════════════════════════════════════════════════════════════════
   БОЙ · экран поверх ядра src/combat/core.js
   Ядро считает всё: инициативу, AP, путь, попадание, урон, кулдауны, лог.
   Движок здесь — связь боя с миром и кадром:
   - вход: враг комнаты (room.enemies, узлы с userData.isEnemy) ближе
     config.combat.startRadius к герою — бой начинается сам;
   - сетка боя на полу (1 м, rules.gridCellM): линии всегда, бирюзовые клетки
     достижимые на оставшиеся AP, голубые — укрытия, красная — цель под
     курсором; всё это Three.js, потому что пол — мир, а не интерфейс; каждая
     клетка — свой quad, обрезанный прямоугольником комнаты (rect): за стены
     подсветка не выходит;
   - клики: клетка — moveTo, враг — attack/useAbility, ПКМ — отмена выбора;
     враг под курсором ищется лучом по модели (enemyAtPointer), а не клеткой
     пола: модель стоит на клетке, и луч по полу попадал за фигуру;
   - ходы врагов идут по setTimeout (config.combat.enemyStepMs): короткая
     пауза, действие, следующий;
   - выход: победа — трофеи, опыт и кредиты, поражение — экран с загрузкой.

   Экран (цифры, кнопки, журнал) — src/ui2/combat.js, он ничего не считает.
   Движок отдаёт ему модель через Bridge.combat; нажатия возвращаются
   методами фасада api (combatSlot / combatEndTurn / combatResult).

   Своих чисел здесь нет: порог входа, шаг ходов, цвета и высоты подсветки —
   assets/data/config.json → combat; числа боя — combat.json → ядро.
   ══════════════════════════════════════════════════════════════════════════ */

/* ── числа экрана боя из данных ── */
const BC = CONFIG.combat || {};
/* Полоски HP над юнитами: heightM — высота точки над головой (её же берёт
   всплывающее число урона), blinkMs — мигание павшего. Саму полоску с числом
   «hp / maxHp» рисует DOM-оверлей экрана (src/ui2/combat.js: setUnitHp): движок
   только проецирует точку над узлом в экранные px. Вид — combat.css. */
const BC_BARS = BC.bars && typeof BC.bars === 'object' ? BC.bars : {};
/* Клипы врага-персонажа (охранник, модель со скелетом): hitMs — сколько клип
   попадания держится до возврата в idle. У врагов-заглушек (дрон, турель)
   клипов нет — настройка их не касается. */
const BC_CLIPS = BC.enemyClips && typeof BC.enemyClips === 'object' ? BC.enemyClips : {};
const bcNum = (value, fallback) => (Number.isFinite(value) ? value : fallback);
const bcOn = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
/* Порог лечения поддержки: config.combat.tactics.supportHealHpPercent,
   запасное число в скобках. */
const BC_TACTICS = BC.tactics && typeof BC.tactics === 'object' ? BC.tactics : {};
const BC_SUPPORT_HP_PERCENT = bcNum(BC_TACTICS.supportHealHpPercent, 60);
/* Числа боя (rules, abilities, enemies) — те же данные, что читает ядро:
   второго экземпляра combat.json в коде нет. */
const COMBAT_DATA = Combat.data && typeof Combat.data === 'object' ? Combat.data : {};
const COMBAT_RULES = COMBAT_DATA.rules && typeof COMBAT_DATA.rules === 'object' ? COMBAT_DATA.rules : {};
/* профиль сложности ИИ: ?ai=easy|normal|hard — отладочное переопределение,
   иначе выбор из настроек (params.aiProfile) */
const AI_PROFILE_ID = (() => {
  try { return new URLSearchParams(location.search).get('ai') || ''; } catch (e) { return ''; }
})();
function aiProfileNow() {
  return profileOf(COMBAT_DATA, AI_PROFILE_ID || params.aiProfile || 'normal');
}
/* ?aiDebug: печатать выбранный приказ ИИ в консоль (для проверки тактик) */
const AI_DEBUG = (() => {
  try { return new URLSearchParams(location.search).has('aiDebug'); } catch (e) { return false; }
})();

/* ── боевая панель вне боя (PLAN §3.1 п.10) ────────────────────────────────
   Слоты героя (атака и способности класса) видны всегда после загрузки мира.
   Сетки и ходов вне боя нет: ОД возвращаются по времени кадра (config.combat.
   peace), HP целей живёт в карте peaceHp на время сессии, бросок и урон берут
   те же числа combat.json (rules/weapons), но без укрытий, фланга и сетки.
   Числа экрана — config.combat.peace, строки — assets/data/lang/ru.json. */
const BP = BC.peace && typeof BC.peace === 'object' ? BC.peace : {};
const BP_AP_MAX = bcNum(BP.apMax, bcNum(COMBAT_RULES.apPerTurn, 0));
const BP_AP_REGEN = Math.max(0, bcNum(BP.apRegenPerSec, 0));
const BP_AP_DELAY_MS = Math.max(0, bcNum(BP.apRegenDelayMs, 0));
const BP_NPC_HP = Math.max(1, bcNum(BP.npcHp, 20));
const BP_OBJECT_HP = Math.max(1, bcNum(BP.objectHp, 25));
const BP_DEFAULT_HP = Math.max(1, bcNum(BP.defaultHp, 20));

let battle = null;              /* боевой объект ядра (createBattle) */
let battleUnits = null;         /* id → юнит: карта имён для журнала */
let battleHeroes = null;        /* id юнита → участник группы (чья это модель) */
let battleEnemies = null;       /* id юнита → узел врага в сцене */
let battleAbilities = null;     /* id юнита → способности его класса */
let battleSelected = null;      /* { kind: 'attack' } | { kind: 'ability', id } */
let battleBusy = false;         /* идёт ход врага (панель и клики заперты) */
let battleResult = null;        /* 'victory' | 'defeat': экран итога открыт */
let battleTimer = 0;            /* шаг ходов врагов */
let battleFlashTimer = 0;
let battleFlashCells = [];
let battleHoverCell = null;
let battleHoverAt = 0;
let battleDeckY = 0;            /* палуба героя: на ней лежит сетка боя */
let battleRectBox = null;       /* прямоугольник комнаты в мире: за него подсветка не выходит */
let battleRoomId = null;        /* комната боя: переход в другую её закрывает */
/* добитые враги комнаты: повторно бой с ними не начинается, узел и его
   препятствие из мира уходят */
const battleDefeated = new Set();
/* умирающие враги-персонажи: id → { node, left, total, elapsed, groundY, sink,
   settled }. Клип смерти доигрывает — узел ещё виден, хотя юнит уже мёртв;
   узел опускается к полу по мере проигрывания клипа (не после): корень клипа
   не опускается — hips.position в клипы не переносится, player.js:
   retargetClip. Клип доиграл — труп лежит на полу до конца боя (клип death с
   hold держит последний кадр), запись замирает (settled). У врагов-заглушек
   записи нет: их узлы скрываются в момент смерти, как раньше. Запись живёт до
   конца боя (чистится в exitBattle и resetDefeatedEnemies). */
const battleDying = new Map();
/* Упавшие герои (downed/dead) с клипом смерти: id → та же запись, что в
   battleDying (node, left, total, elapsed, groundY, sink, settled). У героя
   downed — не dead, но death с hold держит позу смерти в последнем кадре, и
   узел так же сводится на пол (battleView.updateDying). Отдельная карта, потому что
   battleDying привязана к врагам (видимость в battleView.syncNodes, очистка в
   exitBattle). Снимается в heroStandUp (doRevive — узел возвращается на
   исходную высоту groundY) и в battleView.resetHeroes (выход из боя). */
const battleHeroDying = new Map();
/* Прошлая клетка врага-персонажа: id → { x, z, moving }. По ней
   battleView.syncNodes видит, сдвинулся ли враг за действие: сдвинулся — бег
   (rifleRun у вооружённого), нет — стойка; moving — узел ещё едет к клетке
   (бег держится, пока он в пути; снимает battleView.updateNodes по приезду).
   Заводится на старте боя по позициям юнитов (прыжок узла в центр клетки при
   старте — не движение), чистится на выходе. */
const battleEnemyPrev = new Map();
/* Цель, к которой герой стоит лицом: id героя → id юнита. Пишется при
   наведении на врага (battleHover), при атаке/способности по цели (doAttack);
   рывок целится в клетку — запись героя снимается (doCharge). Стоя герой
   разворачивается к этой цели, жива ли она: мёртвая — к ближайшему живому
   врагу (battleView.updateNodes: nearestLivingEnemyOf из scene.js). Чистится на старте боя
   (startBattle) и на выходе (exitBattle). */
const battleHeroFace = new Map();
/* Последняя цель атаки врага: id врага → id героя. По ней тактика flank
   выбирает героя, по которому уже бьёт союзник, и сторону обхода (кто зашёл
   первым); пишется при ударе/способности врага по герою, чистится на старте
   (startBattle) и выходе (exitBattle). */
const battleEnemyTarget = new Map();
/* ── боевая панель вне боя: состояние ──────────────────────────────────────
   ОД мира (peaceAp) — дробные, как в бою: полный запас на старте, трата
   действием, возврат по dt после паузы. peacePanelOpen — экран показан в
   мирном виде (только слоты). peaceHp — HP целей вне боя: ключ «вид:id» →
   { hp, maxHp, kind, dead }, живёт сессию и чистится загрузкой мира.
   peaceCooldowns — секунды перезарядки способностей по герою (идут по dt). */
let peaceAp = BP_AP_MAX;
let peaceApStamp = 0;
let peacePanelOpen = false;
let peaceSig = '';
const peaceHp = new Map();
const peaceCooldowns = new Map();

/* Вид боевой сцены (src/combat/scene-view.js): сетка, эффекты, полоски и модели
   на полу. Состояние остаётся у движка — вид читает его геттерами и пишет
   наружу колбэками; сам движок в вид не импортируется. */
const battleView = createBattleView({
  scene,
  config: CONFIG,
  combatData: COMBAT_DATA,
  state: {
    get battle() { return battle; },
    get heroes() { return battleHeroes; },
    get enemies() { return battleEnemies; },
    get enemyPrev() { return battleEnemyPrev; },
    get heroFace() { return battleHeroFace; },
    get deckY() { return battleDeckY; },
    get rectBox() { return battleRectBox; },
    get screen() { return Battle.screen; },
    get party() { return party; },
    get player() { return player; },
    get dying() { return battleDying; },
    get heroDying() { return battleHeroDying; },
    get camera() { return camera; }
  },
  callbacks: {
    /* активный герой доехал до клетки: позиция и HP уходят в состояние */
    onLead(lead) {
      State.player.pos.x = lead.x;
      State.player.pos.z = lead.z;
      writeBackHeroHp();
    },
    /* разворот модели: участник группы и, если это игрок, мировое лицо */
    onFace(member, ctl, yaw) {
      member.facing = yaw;
      if (ctl === player) { facing = yaw; State.player.facing = yaw; }
    },
    sfx(name) { Audio.play(name); }
  }
});

/* Слоты юнита с текущим выбором и данными отряда: одна обёртка на боевую и
   мирную панель (src/combat/scene.js: battleSlotsOf). Вне боя units пуст. */
function battleSlotsFor(unit) {
  return battleSlotsOf(unit, {
    selection: battleSelected,
    combatData: COMBAT_DATA,
    abilities: battleAbilities && unit ? battleAbilities[unit.id] : null,
    units: battle ? battle.units : [],
    gridCellM: COMBAT_RULES.gridCellM,
    nameOf: battleNameOf
  });
}

/* ── данные боя из мира и состояния ─────────────────────────────────────── */
/* Предмет и слот: ядро ждёт ключ оружия/брони из assets/data/combat.json, а в
   State.player.gear и в сумке лежат id предметов src/data.js. Перевод один —
   по полю combat предмета. */
function combatKeyOfItem(itemId) {
  const it = itemId ? ITEMS[itemId] : null;
  return it && typeof it.combat === 'string' ? it.combat : null;
}

/* Способности класса активного героя: класс — config.combat.classOf по id
   участника, набор — combat.json → abilities, сколько выдать сразу —
   combat.json → progression.abilitiesAtStart. */
function abilitiesOfClass(cls) {
  if (!cls) return [];
  const all = COMBAT_DATA.abilities && typeof COMBAT_DATA.abilities === 'object' ? COMBAT_DATA.abilities : {};
  const limitRaw = COMBAT_DATA.progression && COMBAT_DATA.progression.abilitiesAtStart;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : Number.POSITIVE_INFINITY;
  const classList = Object.keys(all)
    .filter(id => all[id] && all[id].class === cls && all[id].hidden !== true)
    .slice(0, limit);
  /* способности без класса доступны всем и не вытесняют классовые */
  const universal = Object.keys(all).filter(id => all[id] && !all[id].class);
  return [...classList, ...universal];
}

/* Снаряжение отряда в терминах ядра: рюкзак и снаряжение в игре одни на отряд
   (State.player.gear), поэтому оружие и броня общие у всей группы. Ключи —
   combat.json (weapons/armors), перевод из id предмета — combatKeyOfItem. */
function battleLoadoutOf() {
  const p = State.player || {};
  const gear = p.gear || {};
  return {
    weapons: { handL: combatKeyOfItem(gear.handL), handR: combatKeyOfItem(gear.handR) },
    armor: combatKeyOfItem(gear.body) || 'none'
  };
}

/* Участник группы в терминах ядра. Рюкзак и снаряжение в игре одни на отряд
   (State.player.gear, State.inv), поэтому оружие и броня общие; здоровье и
   характеристики героя — свои, у спутника их считает ядро по combat.json. */
function battleMemberOf(member, index) {
  const p = State.player || {};
  const cls = (BC.classOf && BC.classOf[member.id]) || null;
  const pos = member.ctl && member.ctl.root ? member.ctl.root.position : { x: 0, z: 0 };
  const loadout = battleLoadoutOf();
  const data = {
    id: member.id,
    name: index === 0 ? (p.name || member.id) : ((CHARACTERS[member.id] && CHARACTERS[member.id].name) || member.id),
    cls,
    attrs: { ...(p.attrs || {}) },
    weapons: loadout.weapons,
    armor: loadout.armor,
    abilities: abilitiesOfClass(cls),
    items: { medkit: Items.count('medkit') },
    facing: member.ctl?.root?.rotation.y ?? member.facing,
    x: pos.x, z: pos.z
  };
  /* здоровье ведёт состояние только у героя: у спутника его считает ядро.
     Максимум берём из состояния (core.js уже посчитал формулу
     hero.hpBase + hero.hpPerBody × тело из combat.json), а не выводим заново. */
  if (index === 0 && Number.isFinite(p.hp)) {
    data.hp = p.hp;
    const maxHp = Number.isFinite(p.maxHp) ? p.maxHp : p.hpMax;
    if (Number.isFinite(maxHp)) data.maxHp = maxHp;
  }
  return data;
}

/* Расстановка врагов: записи room.enemies в радиусе боя вокруг героя, кроме
   уже добитых. Формат — ровно тот, что ждёт createBattle. */
function battlePlacementsOf(room) {
  const out = [];
  const list = room && Array.isArray(room.enemies) ? room.enemies : [];
  const radius = bcNum(BC.joinRadius, 30);
  const hero = player.root.position;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const type = typeof raw.enemy === 'string' ? raw.enemy : '';
    if (!id || !type || battleDefeated.has(id)) continue;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) continue;
    if (Math.hypot(raw.x - hero.x, raw.z - hero.z) > radius) continue;
    /* Та же ориентация, с которой builder собирает модель. Если в данных
       угла нет, направление появится после первого движения или удара. */
    const facing = Number.isFinite(raw.rot) ? raw.rot : raw.rotation;
    out.push({ id, enemy: type, x: raw.x, z: raw.z, facing });
  }
  return out;
}

/* Прямоугольник боя: ядру и сетке нужен центр с габаритами (nav.js: rect
   {x,z,w,d}). Свой прямоугольник комнаты уже такой; у мира на карте он в
   гранях (x0/x1/z0/z1) — переводим. */
function battleRectOf(room) {
  const own = room && room.rect && typeof room.rect === 'object' ? room.rect : null;
  if (own && Number.isFinite(own.w) && Number.isFinite(own.d) && own.w > 0 && own.d > 0) {
    return { x: Number.isFinite(own.x) ? own.x : 0, z: Number.isFinite(own.z) ? own.z : 0, w: own.w, d: own.d };
  }
  const r = roomRect();
  if (!r) return null;
  const w = r.x1 - r.x0, d = r.z1 - r.z0;
  if (!(w > 0) || !(d > 0)) return null;
  return { x: (r.x0 + r.x1) / 2, z: (r.z0 + r.z1) / 2, w, d };
}

/* Узлы врагов в сцене: builder помечает их userData.isEnemy и userData.tag
   (id записи room.enemies) — по этому тегу боевой юнит и находит свою модель */
function enemyNodesOfScene() {
  const map = {};
  scene.traverse(function (node) {
    const data = node && node.userData;
    if (!data || data.isEnemy !== true) return;
    if (typeof data.tag !== 'string' || !data.tag || map[data.tag]) return;
    map[data.tag] = node;
  });
  return map;
}

/* Боевой клип модели врага: ручка клипов лежит на узле врага
   (userData.enemyActor) — её ставит builder врагу-персонажу (охранник с
   моделью security.fbx со скелетом и клипами). У врагов-заглушек (дрон,
   турель) ручки нет: возврат 0, бой идёт как раньше, ошибки нет.
   name — fire (атака), hit (попадание), death (смерть); стойку покоя модель
   ведёт сама (loadFBXCharacter: в бою у вооружённого aim — setCombat).
   opts — { hold, seconds } (./world/player.js: act):
   death остаётся в последнем кадре, hit держится config.combat.enemyClips.hitMs.
   Возвращает длительность клипа в секундах (0 — клипа нет). */
function enemyClip(unitId, name, opts) {
  const node = battleEnemies ? battleEnemies[unitId] : null;
  const actor = node && node.userData ? node.userData.enemyActor : null;
  if (!actor || typeof actor.act !== 'function') return 0;
  const length = actor.act(name, opts);
  return Number.isFinite(length) ? length : 0;
}

/* Боевой клип модели героя (и спутника): ручка клипов — ctl участника группы
   (src/world/player.js: act — тот же, что у врага-персонажа; клипы fire/aim/
   hit/death — CHARACTERS.*.anims). name — fire (атака), hit (попадание),
   death (падение); стойку покоя в бою ведёт setCombat (aim — player.js).
   opts — { hold, seconds } (player.js: act): death остаётся в последнем кадре
   (лежит, пока не поднимут), hit держится config.combat.enemyClips.hitMs.
   Возвращает длительность клипа в секундах (0 — клипа нет). */
function heroClip(unitId, name, opts) {
  const member = battleHeroes ? battleHeroes[unitId] : null;
  const ctl = member && member.ctl ? member.ctl : null;
  if (!ctl || typeof ctl.act !== 'function') return 0;
  const length = ctl.act(name, opts);
  return Number.isFinite(length) ? length : 0;
}

/* Подпись юнита: имя врага в combat.json — ключ словаря («t.combat...»),
   имя героя — готовая строка. */
function battleNameOf(unit) {
  if (!unit) return '';
  const raw = typeof unit.name === 'string' ? unit.name : '';
  return (raw.indexOf('t.') === 0 ? (t(raw) || raw) : raw) || unit.id;
}

/* ── жизненный цикл боя ─────────────────────────────────────────────────── */
function startBattle(room) {
  if (battle) return false;
  const rect = battleRectOf(room);
  if (!rect) return false;
  const enemies = battlePlacementsOf(room);
  if (!enemies.length) return false;
  const members = Array.isArray(party) ? party.slice() : [];
  if (!members.length) return false;

  battle = createBattle({
    rect,
    /* Коллайдер врага (builder.js: коллайдер с полями enemy и tag) — не стена:
       в сетке проходимости боя он занимал клетки, и весь бой нельзя было ни
       прицелиться, ни подойти. Клетку юнита держит сам бой (ядро: занятость),
       а стены, укрытия и мебель остаются препятствиями. */
    /* Препятствия двумя списками: стены комнаты и перегородки (type 'wall',
       src/world/index.js: collectWalls) и закрытая дверь (type 'door') —
       сквозь них не видно и не летит; всё прочее (type 'solid': мебель, ящики,
       укрытия) — укрытие: клетку закрывает, но выстрел сквозь него идёт, цель
       получает штраф укрытия. Разделение делает ядро боя, движок только
       отдаёт два массива. */
    walls: World.colliders.filter(function (c) { return c && !c.enemy && c.type !== 'solid'; }),
    covers: World.colliders.filter(function (c) { return c && !c.enemy && c.type === 'solid'; }),
    party: members.map(battleMemberOf),
    enemies,
    combat: COMBAT_DATA
  });

  battleUnits = {};
  battleHeroes = {};
  battleEnemies = {};
  battleEnemyPrev.clear();
  battleHeroFace.clear();
  battleEnemyTarget.clear();
  battleAbilities = {};
  battleSelected = null;
  battleResult = null;
  battleFlashCells = [];
  battleHoverCell = null;
  battleDeckY = player.root.position.y;
  /* границы комнаты в мировых координатах: сетка ядра округляет число клеток
     вверх (ceil), и её край мог выйти за rect. Всё, что рисуется на полу, потом
     обрезается этой рамкой — клеток вне комнаты нет by design. */
  battleRectBox = {
    x0: rect.x - rect.w / 2, x1: rect.x + rect.w / 2,
    z0: rect.z - rect.d / 2, z1: rect.z + rect.d / 2
  };
  battleRoomId = room && typeof room.id === 'string' ? room.id : null;

  const enemyNodes = enemyNodesOfScene();
  for (const unit of battle.units) {
    battleUnits[unit.id] = unit;
    if (unit.kind === 'hero') {
      const member = members.find(m => m.id === unit.id);
      if (member) {
        battleHeroes[unit.id] = member;
        member.battleSpeed = 0;
        /* бой идёт: герой на месте стоит в боевой стойке (aim — setCombat,
           player.js: idleAct), как вооружённый враг-персонаж */
        if (typeof member.ctl.setCombat === 'function') member.ctl.setCombat(true);
      }
      battleAbilities[unit.id] = Array.isArray(unit.abilities) ? unit.abilities.slice() : [];
    } else if (enemyNodes[unit.id]) {
      const node = enemyNodes[unit.id];
      battleEnemies[unit.id] = node;
      battleEnemyPrev.set(unit.id, { x: unit.x, z: unit.z });
      battleView.recordEnemyHome(node);
      /* бой идёт: вооружённый враг-персонаж встаёт в боевую стойку (aim) */
      if (node.userData.enemyActor && typeof node.userData.enemyActor.setCombat === 'function') {
        node.userData.enemyActor.setCombat(true);
      }
    }
  }

  /* герой перестаёт ходить по клику: путь снят, маркер погас — дальше его
     двигает бой */
  stopMoving();
  battleView.syncNodes();
  battleView.start();
  /* бой забрал экран: мирный вид панели сменяется боевым (show ниже) */
  peacePanelOpen = false;
  Battle.apiOpen();
  refreshBattle();

  /* первый в очереди может быть врагом: его ход ведёт тот же шаг, что и все */
  const cur = battle.current();
  battleBusy = !!(cur && cur.kind === 'enemy');
  refreshBattle();
  if (battleBusy) scheduleEnemyStep();
  sfx('chord');
  return true;
}

/* Герои вышли из боя: сброс клипов и поз делает вид боевой сцены
   (src/combat/scene-view.js: resetHeroes) по карте павших. */
function exitBattle() {
  clearTimeout(battleTimer); battleTimer = 0;
  clearTimeout(battleFlashTimer); battleFlashTimer = 0;
  battleView.stop();
  /* Враги на выходе из боя: добитые (победа) ушли из мира — труп лежал до
     конца боя, теперь узел скрывается вместе с препятствием; остальные —
     бой проигран, мир откатывается (загрузка / «Начать заново») — узел
     возвращается на место до боя и оживает: труп не остаётся лежать на
     палубе, живой не стоит на чужой клетке. */
  const cleared = [];
  if (battle) for (const unit of battle.units) {
    if (unit.kind !== 'enemy') continue;
    const node = battleEnemies ? battleEnemies[unit.id] : null;
    if (battleDefeated.has(unit.id)) {
      cleared.push(unit.id);
      if (node) node.visible = false;
    } else if (node) {
      battleView.restoreEnemyNode(node);
    }
  }
  /* добитые враги уходят из мира: узел уже скрыт, препятствие снимаем —
     иначе невидимая стена осталась бы на палубе */
  dropEnemyColliders(cleared);
  battleView.resetHeroes();
  if (Battle.screen) {
    Battle.screen.setForecast(null);
    Battle.screen.close();
  }
  battle = null;
  battleUnits = null;
  battleHeroes = null;
  battleEnemies = null;
  battleEnemyPrev.clear();
  battleHeroFace.clear();
  battleEnemyTarget.clear();
  battleDying.clear();
  battleAbilities = null;
  battleSelected = null;
  battleBusy = false;
  battleResult = null;
  battleFlashCells = [];
  battleHoverCell = null;
  battleRectBox = null;
  stopMoving();
  /* бой кончился — панель возвращается в мирном виде (только слоты, ОД) */
  peacePanelOpen = false;
  refreshPeacePanel();
}

/* Место врага до боя и его мирное состояние держит вид боевой сцены
   (src/combat/scene-view.js: recordEnemyHome / restoreEnemyNode). */

/* «Начать заново» после поражения: мир возвращается к исходному. Метки
   добитых врагов снимаются (победа их в потерянном бою не ставила), а узлы,
   скрытые за гибель в этом бою, снова видны и стоят на местах до боя — иначе
   новая игра началась бы с невидимых врагов или с трупа на палубе.
   Препятствия врагов не трогаем: при поражении их не снимали
   (dropEnemyColliders зовётся только по battleDefeated). */
function resetDefeatedEnemies() {
  battleDefeated.clear();
  /* недоигранные клипы смерти прошлого боя не должны догасить восстановленные
     узлы: их срок снимается вместе с метками добитых */
  battleDying.clear();
  scene.traverse(function (node) {
    const data = node && node.userData;
    if (!data || data.isEnemy !== true) return;
    /* враг-персонаж: клип смерти прошлого боя не держит позу — снова живой
       idle, место до боя (труп лежал на палубе: опущен по y и сдвинут) */
    battleView.restoreEnemyNode(node);
  });
}

/* Препятствия добитых врагов — из World.colliders: по ним же ходит A* */
function dropEnemyColliders(ids) {
  if (!Array.isArray(World.colliders) || !ids.length) return;
  const gone = new Set(ids);
  for (let i = World.colliders.length - 1; i >= 0; i -= 1) {
    const c = World.colliders[i];
    if (c && c.enemy && gone.has(c.tag)) World.colliders.splice(i, 1);
  }
}

/* Итог боя: победа считает трофеи и опыт один раз, экран показывает сумму */
function finishBattle(result) {
  if (!battle || battleResult) return;
  battleResult = result;
  battleBusy = true;
  clearTimeout(battleTimer); battleTimer = 0;
  /* HP последнего удара — в состояние до Save.auto: сохранение и HUD не должны
     помнить здоровье на момент входа в бой */
  writeBackHeroHp();
  const summary = { loot: [], xp: 0, credits: 0, canLoad: Save.has() };
  if (result === 'victory') {
    let xp = 0, credits = 0;
    for (const unit of battle.units) {
      if (unit.kind !== 'enemy' || !unit.dead) continue;
      xp += Number.isFinite(unit.xp) ? unit.xp : 0;
      credits += Number.isFinite(unit.credits) ? unit.credits : 0;
    }
    /* трофеи считает ядро (battle.loot): пары { item, count }, item — поле drop
       врага. Опыт и кредиты ядро не отдаёт — они суммируются по убитым выше,
       поэтому лут берётся из ядра, а числа — нет. */
    for (const row of battle.loot()) {
      const itemId = lootItemId(row.item);
      if (!itemId) continue;
      Items.add(itemId, row.count);
      summary.loot.push({ name: ITEMS[itemId].name, count: row.count });
    }
    if (xp > 0) Progress.xp(xp);
    if (credits > 0) Progress.credits(credits);
    summary.xp = xp;
    summary.credits = credits;
    /* добитые враги комнаты: повторный бой с ними не начинается, узел и его
       препятствие уходят из мира (список читают battlePlacementsOf и updateBattle) */
    for (const unit of battle.units) if (unit.kind === 'enemy' && unit.dead) battleDefeated.add(unit.id);
    Save.auto();
  }
  refreshBattle();
  if (Battle.screen) Battle.screen.showResult(result, summary);
  sfx(result === 'victory' ? 'arpeggio' : 'deny');
}

/* Трофей врага — id предмета src/data.js: в combat.json у дрона "chips", у
   Ренна "cfsting" (ключ оружия). Сначала прямо, потом по полю combat. */
function lootItemId(drop) {
  if (ITEMS[drop]) return drop;
  const found = Object.keys(ITEMS).find(id => ITEMS[id] && ITEMS[id].combat === drop);
  return found || null;
}

/* Здоровье героя — из боя в состояние: HUD, сумка и сохранение видят то же,
   что бой. Зовётся после каждого действия (battleView.syncNodes) и после боя:
   раньше HP переносилось только в конце победы, и HUD всё сражение показывал
   полное здоровье. Максимум берём боевым именем (maxHp), hpMax — прежнее имя
   того же значения в старом сейве. */
function writeBackHeroHp() {
  if (!battle) return;
  const lead = Array.isArray(party) && party[0] ? battle.unit(party[0].id) : null;
  if (!lead) return;
  const max = Number.isFinite(State.player.maxHp) ? State.player.maxHp : State.player.hpMax;
  const hp = Math.max(0, Math.min(Number.isFinite(max) ? max : lead.hp, Math.round(lead.hp)));
  if (State.player.hp === hp) return;
  State.player.hp = hp;
  Core.touch();
}

/* Смена снаряжения в бою: юнит берёт оружие и броню не только при старте.
   Items.equip (src/core.js) шлёт событие 'gear' — все герои боя получают
   общий отрядный комплект, и панель перерисовывается: слот атаки, дальность и
   прогноз сразу считают новое оружие. */
function refreshBattleLoadout() {
  if (!battle) return;
  const loadout = battleLoadoutOf();
  for (const id of Object.keys(battleHeroes || {})) battle.setLoadout(id, loadout);
}

/* Снимок врагов до действия героя: сравнение с ним после действия даёт, кого
   ударило (hp упал) и кто убит (dead) — по этой разнице включаются клипы hit
   и death. Снимок общий: им пользуется и удар, и способность (в том числе по
   площади — тогда реакций может быть несколько). */
function enemyStatesOf() {
  const out = {};
  if (!battle) return out;
  for (const unit of battle.units) {
    if (!unit || unit.kind !== 'enemy') continue;
    out[unit.id] = { hp: unit.hp, dead: !!unit.dead };
  }
  return out;
}

/* Реакция врагов на действие героя: получил урон — hit, убит — death. Клипы
   играют только там, где они есть (охранник — персонаж); у врагов-заглушек
   (дрон, турель) ручки нет — тихо мимо. Умирающий враг остаётся виден и после
   клипа смерти: труп лежит на полу до конца боя (battleDying). Без клипа
   запись не заводится — узел скрывает battleView.syncNodes, как раньше. groundY —
   уровень пола под врагом (y узла до смерти): на него ложится труп.
   Звук — по тому же hp: попадание hit (крит — crit, если opts.crit: атака
   героя была критической), убийство — death. */
function enemyReactions(before, opts) {
  if (!battle) return;
  const crit = !!(opts && opts.crit);
  for (const unit of battle.units) {
    if (!unit || unit.kind !== 'enemy') continue;
    const was = before ? before[unit.id] : null;
    if (!was) continue;
    /* попадание по врагу (в том числе добивание): hp упал — над ним всплывает
       −N, сколько HP снято; промах и лечение hp не снижают — числа нет */
    if (unit.hp < was.hp) battleView.hitNumber(battleView.unitNode(unit.id), was.hp - unit.hp, 'enemy');
    if (!was.dead && unit.dead) {
      Audio.play('death');
      const node = battleEnemies ? battleEnemies[unit.id] : null;
      const length = enemyClip(unit.id, 'death', { hold: true });
      if (node && length > 0) battleDying.set(unit.id, { node: node, left: length, total: length, elapsed: 0, groundY: node.position.y, sink: 0, settled: false });
    } else if (unit.hp < was.hp) {
      Audio.play(crit ? 'crit' : 'hit');
      enemyClip(unit.id, 'hit', { seconds: bcNum(BC_CLIPS.hitMs, 600) / 1000 });
    }
  }
}

/* Снимок героев до действия врага: сравнение с ним после даёт, кого ударило
   (hp упал), кто упал (downed/dead) и кто поднялся (revive). Тот же принцип,
   что enemyStatesOf у врагов. */
function heroStatesOf() {
  const out = {};
  if (!battle) return out;
  for (const unit of battle.units) {
    if (!unit || unit.kind !== 'hero') continue;
    out[unit.id] = { hp: unit.hp, downed: !!unit.downed, dead: !!unit.dead };
  }
  return out;
}

/* Реакция героев на действие врага: hp упал — hit (держится enemyClips.hitMs,
   как у охранника), упал (downed/dead) — death с hold: лежит в последнем кадре
   до подъёма. Без клипов (процедурная подмена) act вернёт 0 — тихо мимо.
   Звук — по тому же hp: попадание hit (крит — crit, если opts.crit: выстрел
   врага был критическим), падение/смерть — death. */
function heroReactions(before, opts) {
  if (!battle) return;
  const crit = !!(opts && opts.crit);
  for (const unit of battle.units) {
    if (!unit || unit.kind !== 'hero') continue;
    const was = before ? before[unit.id] : null;
    if (!was) continue;
    /* попадание по герою (в том числе падение): hp упал — над ним всплывает
       −N, сколько HP снято; промах и лечение hp не снижают — числа нет */
    if (unit.hp < was.hp) battleView.hitNumber(battleView.unitNode(unit.id), was.hp - unit.hp, 'hero');
    const fell = !was.downed && !was.dead && (unit.downed || unit.dead);
    /* упал (downed или dead): клип смерти с hold держит позу, узел сводится на
       пол тем же способом, что у врагов (battleHeroDying → battleView.updateDying).
       groundY — y узла до падения (уровень пола под героем): на него ложится
       труп. Без клипа (act вернул 0) запись не заводится — тихо мимо. */
    if (fell) {
      Audio.play('death');
      const length = heroClip(unit.id, 'death', { hold: true });
      const member = battleHeroes ? battleHeroes[unit.id] : null;
      const node = member && member.ctl ? member.ctl.root : null;
      if (node && length > 0) battleHeroDying.set(unit.id, { node: node, left: length, total: length, elapsed: 0, groundY: node.position.y, sink: 0, settled: false });
    } else if (unit.hp < was.hp) {
      Audio.play(crit ? 'crit' : 'hit');
      heroClip(unit.id, 'hit', { seconds: bcNum(BC_CLIPS.hitMs, 600) / 1000 });
    }
  }
}

/* Реакция опорного огня на перемещение: ядро (overwatchTrigger) само решает,
   кто из дежурных видит движущегося и достаёт его оружием, и стреляет;
   движок показывает выстрелы и разбирает их исход теми же путями, что удар.
   Выстрел — как в doAttack/enemyAttack: battleView.shotFx (трассер, вспышка, искры,
   звук shot), клип fire стрелка, а у врага-наблюдателя ещё линия врага.
   Попадание, крит, промах, падение и смерть — по hp юнитов до и после вызова
   (heroReactions / enemyReactions): число урона, клипы hit/death, звуки, труп
   на полу (battleDying). Цель у реакции одна — сам движущийся, поэтому
   разница снимков принадлежит ей. Зовётся только после того, как юнит реально
   сдвинулся; overwatchTrigger юнитов не двигает — рекурсии нет. */
function battleOverwatch(moverId, options) {
  if (!battle) return;
  const heroesBefore = heroStatesOf();
  const enemiesBefore = enemyStatesOf();
  const events = battle.overwatchTrigger?.(moverId, options) || [];
  if (!events.length) return;
  let crit = false;
  for (const ev of events) {
    const watcher = battle.unit(ev.watcherId);
    const target = battle.unit(ev.targetId);
    if (!watcher || !target) continue;
    battleView.shotFx(ev.watcherId, ev.targetId, ev.weapon, null);
    if (watcher.kind === 'hero') {
      /* как doAttack: герой бьёт эту цель — стоя разворачивается к ней */
      battleHeroFace.set(ev.watcherId, ev.targetId);
      heroClip(ev.watcherId, 'fire');
    } else {
      enemyClip(ev.watcherId, 'fire');
      battleView.enemyLine(watcher, target);
    }
    if (ev.hit === false) Audio.play('miss');
    if (ev.crit === true) crit = true;
  }
  heroReactions(heroesBefore, { crit });
  enemyReactions(enemiesBefore, { crit });
}

/* Герой поднялся (doRevive): клип смерти снят, снова бой и обычная локомоция
   (aim на месте) — иначе поза смерти держала бы его лежачим. */
function heroStandUp(unitId) {
  const member = battleHeroes ? battleHeroes[unitId] : null;
  const ctl = member && member.ctl;
  if (!ctl) return;
  /* подъём: узел возвращается на исходную высоту groundY (той, что была до
     падения) и запись оседания снимается — иначе battleView.updateDying продолжил
     бы тянуть его вниз уже стоящего */
  const dying = battleHeroDying.get(unitId);
  if (dying) {
    if (dying.node) dying.node.position.y = dying.groundY;
    battleHeroDying.delete(unitId);
  }
  if (typeof ctl.reset === 'function') ctl.reset();
  if (typeof ctl.setCombat === 'function') ctl.setCombat(true);
}

/* Сектор опорного огня: полигон по взгляду, радиусу лучшего оружия и стенам. */
function watchConePolygon(unit, facingOverride) {
  if (!battle || !battle.grid || !unit) return [];
  /* без поворота показываем сектор в сторону ближайшего противника: это
     предпросмотр, сам бой по-прежнему считает facing юнита */
  let facing = Number.isFinite(facingOverride) ? facingOverride : unit.facing;
  if (!Number.isFinite(facing)) {
    const foe = unit.kind === 'hero'
      ? nearestLivingEnemyOf(battle, unit) : nearestLivingHeroOf(battle, unit);
    if (!foe) return [];
    facing = Math.atan2(foe.x - unit.x, foe.z - unit.z);
  }
  const arms = battleWeaponsOf(unit, COMBAT_DATA);
  const reach = arms.reduce((max, arm) => Math.max(max, bcNum(arm.def && arm.def.range, 0)), 0);
  if (!(reach > 0)) return [];
  const points = sectorPolygon(battle.grid, unit, facing, reach,
    bcNum(COMBAT_RULES.overwatchArcDegrees, 90), 24);
  if (AI_DEBUG) {
    console.log('[watch]', unit.id, 'facing', facing, 'reach', reach, 'points', points.length);
  }
  return points;
}

function refreshBattleHighlights() {
  if (!battle || !battle.grid) return;
  const grid = battle.grid;
  const cur = battle.current();
  const canAct = !!cur && cur.kind === 'hero' && !battleBusy && !battleResult;
  const charge = battleChargeCells();
  /* сектора overwatch видимы всегда, пока действуют: свой и чужие.
     Предпросмотр установки чуть плотнее, активные сектора прозрачнее. */
  const sectors = [];
  if (canAct && battleSelected && battleSelected.aim && cur) {
    const aimCell = battleHoverCell;
    const aimFacing = aimCell ? Math.atan2(
      cellCentreOf(grid, aimCell.i, aimCell.j).x - cur.x,
      cellCentreOf(grid, aimCell.i, aimCell.j).z - cur.z) : null;
    const points = watchConePolygon(cur, aimFacing);
    if (points.length) sectors.push({ id: 'aim', points, color: '#ffd166', opacity: 0.3 });
  }
  for (const u of battle.units) {
    if (!u || u.dead || u.downed) continue;
    if (cur && battleSelected && battleSelected.aim && u.id === cur.id) continue;
    const active = Array.isArray(u.statuses)
      && u.statuses.some(s => s && s.id === 'overwatch' && s.turns > 0 && s.value > 0);
    if (!active) continue;
    const points = watchConePolygon(u);
    if (points.length) {
      sectors.push({
        id: u.id,
        points,
        color: u.side === 'party' ? '#6fe3ff' : '#ff8a5c',
        opacity: 0.12
      });
    }
  }
  battleView.setWatch(sectors);
  /* пока выбирается клетка рывка, подсвечена она: шаг и укрытия не мешают */
  battleView.setLayers({
    move: canAct && charge === null ? reachableCells(grid, cur, cur.ap, (i, j) => battle.isCellOccupied(i, j, cur.id), COMBAT_RULES.apPerMeter) : [],
    charge: canAct && charge ? charge : [],
    cover: canAct && charge === null ? coverCells(grid) : [],
    target: battleHoverCell ? [battleHoverCell] : [],
    blocked: battleFlashCells
  });
}

/* Клетка, куда не хватает AP, вспыхивает красным (config.combat.flashMs) */
function flashBattleCell(cell) {
  battleFlashCells = cell ? [cell] : [];
  refreshBattleHighlights();
  clearTimeout(battleFlashTimer);
  battleFlashTimer = setTimeout(function () {
    battleFlashCells = [];
    refreshBattleHighlights();
  }, bcNum(BC.flashMs, 450));
}

/* ── модель для экрана ──────────────────────────────────────────────────── */

/* Клик по юниту в очереди: мёртвый не цель, остальное — то же действие, что
   клик по нему на поле (battleClickUnit). */
function battleQueueClick(id) {
  if (!battle || battleResult || battleBusy) return false;
  const unit = battle.unit(id);
  if (!unit || unit.dead) return false;
  battleClickUnit(unit);
  return true;
}

/* Наведение на юнита очереди: краткая инфа (её рисует экран). */
function battleQueueHover(id) {
  if (!battle) return null;
  const unit = id ? battle.unit(id) : null;
  if (!unit) {
    /* ушли с портрета — подсветка клетки снимается (как при уводе мыши с модели) */
    if (battleHoverCell) { battleHoverCell = null; refreshBattleHighlights(); }
    return null;
  }
  /* подсветка как при наведении на модель: клетка юнита в слое цели */
  battleHoverCell = battle.grid ? cellAtPoint(battle.grid, unit.x, unit.z) : null;
  refreshBattleHighlights();
  return battleQueueBrief(unit, undefined, { nameOf: battleNameOf });
}

/* ПКМ по юниту очереди: полная карточка. Враг — forecast-карточка (тот же
   вид, что наведение на поле: прогноз, укрытие, шанс, урон), свой или враг
   без прогноза — карточка юнита: имя, HP, состояние, укрытие/фланг. */
function battleQueueInfo(id) {
  if (!battle) return null;
  const unit = battle.unit(id);
  if (!unit) return null;
  const seen = unit.side !== 'party' ? battleQueueForecastOf(unit, battle, battleSelected) : undefined;
  const brief = battleQueueBrief(unit, seen, { nameOf: battleNameOf });
  if (seen) {
    return Object.assign({ kind: 'forecast' }, brief, {
      /* имя сырое: forecast-карточка сама переводит ключ словаря */
      name: unit.name,
      dist: battleCellGap(seen.observer, unit, battle.grid),
      range: battleReachOf(seen.observer, seen.options, COMBAT_DATA),
      apCost: battleActionCost(seen.observer, seen.options, COMBAT_DATA),
      apLeft: Math.max(0, seen.observer.ap)
    }, seen.forecast);
  }
  return Object.assign({ kind: 'unit' }, brief);
}

function battleHintText() {
  if (battleResult) return '';
  if (battleBusy) return t('combat.wait') || '';
  if (battleSelected && battleSelected.aim) return t('combat.hint_aim_sector') || '';
  const kind = battleSelected && battleSelected.kind === 'ability' ? selectedAbilityTarget() : null;
  if (kind === 'ally') return t('combat.hint_ally') || '';
  if (battleSelected) return t('combat.hint_aim') || '';
  return t('combat.hint') || '';
}

function selectedAbilityTarget() {
  if (!battleSelected || battleSelected.kind !== 'ability') return null;
  /* в бою — текущий юнит ядра, вне боя — герой панели (peaceHeroUnit) */
  const unit = battle ? battle.current() : peaceHeroUnit();
  const def = abilityDefOf(battleSelected.id, unit, COMBAT_DATA);
  return def && typeof def.target === 'string' ? def.target : 'self';
}

/* Модель экрана: очередь, слоты, AP, подсказка — и журнал из ядра */
function refreshBattle() {
  const screen = Battle.screen;
  if (!battle || !screen) return;
  const cur = battle.current();
  const canAct = !!cur && cur.kind === 'hero' && !cur.downed && !cur.dead && !battleBusy && !battleResult;
  screen.setView({
    round: battle.round,
    busy: battleBusy || !!battleResult,
    canAct,
    /* ОД без округления: дробные — валюта хода, а формат «4.3» делает экран */
    apLeft: cur ? Math.max(0, cur.ap) : 0,
    apMax: cur ? Math.max(0, cur.apMax) : 0,
    movedThisTurn: !!(cur && cur.movedThisTurn),
    /* аптечки для слота подъёма: склад отряда один, его ведёт Items (не бой) */
    medkits: Items.count('medkit'),
    currentName: cur ? battleNameOf(cur) : '',
    queue: battleQueueView(battle, { nameOf: battleNameOf, selection: battleSelected }),
    slots: cur && cur.kind === 'hero' ? battleSlotsFor(cur) : [],
    hint: battleHintText()
  });
  screen.setLog(battle.log(), battleUnits);
  /* прогноз по прошлой цели устарел (hp, дальность, выбранное действие):
     панель гаснет до следующего наведения на врага */
  screen.setForecast(null);
  refreshBattleHighlights();
  /* действие сменило позиции и AP: пунктир пути и линия прицела от прежнего
     наведения устарели — гаснут до следующего движения мыши */
  battleView.hideTargeting();
}

/* ── действия героя ─────────────────────────────────────────────────────── */
/* Коды ядра → строки словаря. У отказа по дальности ядро отдаёт distance и
   range, поэтому тост говорит «нужно 7.3 м, оружие бьёт на 1 м», а не общее
   «Цель вне дальности». Ключи без чисел ядро не считает — остаются фразой. */
const BATTLE_ERROR_KEYS = {
  'no-ap': 'combat.err_no_ap',
  'range': 'combat.err_range',
  'out-of-range': 'combat.err_range',
  'no-los': 'combat.err_no_los',
  'cooldown': 'combat.err_cooldown',
  'once': 'combat.err_once',
  'moved': 'combat.reason_moved',
  'no-weapon': 'combat.reason_no_weapon',
  'not-turn': 'combat.reason_not_turn',
  'pinned': 'combat.err_pinned',
  'stationary': 'combat.err_stationary',
  'no-path': 'combat.err_no_path',
  'no-grid': 'combat.err_cell',
  'occupied': 'combat.err_occupied',
  'no-destination': 'combat.err_cell',
  'bad-target': 'combat.err_cell',
  'dead-target': 'combat.err_dead',
  'no-target': 'combat.err_no_target',
  'no-unit': 'combat.err_generic',
  'self-target': 'combat.err_self',
  'no-ability': 'combat.err_no_ability',
  'not-known': 'combat.err_no_ability',
  'no-item': 'combat.err_no_item',
  'not-implemented': 'combat.err_generic',
  'over': 'combat.err_over',
  'not-downed': 'combat.err_not_downed',
  'no-units': 'combat.err_no_units'
};

/* Ошибка ядра → человеческая строка с числами, где они есть. Принимает и
   результат целиком, и голый код (клик мимо клетки рывка). */
function reportBattleError(result) {
  const code = typeof result === 'string' ? result : ((result && result.error) || 'generic');
  let key = BATTLE_ERROR_KEYS[code] || 'combat.err_generic';
  const vars = {};
  if (result && typeof result === 'object' && (code === 'range' || code === 'out-of-range')) {
    if (Number.isFinite(result.distance) && Number.isFinite(result.range)) {
      vars.n = Math.round(result.distance * 10) / 10;
      vars.m = Math.round(result.range * 10) / 10;
    } else {
      /* числа нет — фраза без подстановок, а не «{n} м» на экране */
      key = 'combat.err_range_far';
    }
  }
  toast(t(key, vars) || '', 'warn');
  sfx('deny');
}

/* После действия: узлы на места, итог боя, автоконец хода при нуле AP */
function afterHeroAction() {
  if (!battle) return;
  battleView.syncNodes();
  const over = battle.status();
  if (over !== 'ongoing') { finishBattle(over); return; }
  const cur = battle.current();
  if (bcOn(BC.autoEndTurn, true) && cur && cur.kind === 'hero' && cur.ap <= 0) {
    endHeroTurn();
    return;
  }
  refreshBattle();
}

/* Клетки рывка для выбранной способности: считает ядро (радиус effect.move,
   прямая без стен и юнитов), движок только подсвечивает. null — выбор сейчас
   не про клетку. */
function battleChargeCells() {
  if (!battle || !battleSelected || battleSelected.kind !== 'ability' || !battleSelected.cell) return null;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero' || battleBusy || battleResult) return null;
  if (!isCellAbility(battleSelected.id, cur, COMBAT_DATA)) return null;
  const cells = battle.chargeCells(cur.id, battleSelected.id);
  return Array.isArray(cells) ? cells : [];
}

function doAttack(targetId) {
  const cur = battle.current();
  if (!cur) return;
  const hand = selectedAttackHand(battleSelected);
  const abilityId = battleSelected && battleSelected.kind === 'ability' ? battleSelected.id : null;
  /* враги до удара: после него видно, кому клип hit (hp упал), а кому death */
  const before = enemyStatesOf();
  const result = !battleSelected || battleSelected.kind === 'attack'
    ? battle.attack(cur.id, targetId, hand ? { weaponSlot: hand } : undefined)
    : battle.useAbility(cur.id, abilityId, targetId);
  if (!result.ok) { reportBattleError(result); return; }
  /* герой бьёт (или лечит) эту цель — стоя он разворачивается к ней
     (battleView.updateNodes: battleHeroFace) */
  battleHeroFace.set(cur.id, targetId);
  /* выстрел виден в момент успешной атаки: трассер, вспышка, искры. Лечение и
     бафф своего — не выстрел, эффект сам промолчит (цель той же стороны) */
  battleView.shotFx(cur.id, targetId, result.weapon, abilityId);
  /* промах атаки или прицельной способности ядро отдаёт полем hit:false.
     У действий без броска поля hit нет, промах не звучит. Попадание,
     крит и смерть звучат по hp врагов в enemyReactions — крит передаём флагом,
     чтобы вместо hit прозвучал crit */
  if (result.hit === false) Audio.play('miss');
  enemyReactions(before, { crit: result.crit === true });
  /* толчок мог вынести цель из сектора overwatch: реакция показывается здесь */
  if (result.pushed && !battleResult) battleOverwatch(result.pushed.id, { ignoreCover: true });
  /* герой атаковал врага (удар или способность по врагу) — клип fire его
     модели; лечение/бафф своего и способность на себя — не выстрел */
  const target = battle.unit(targetId);
  if (target && target.kind === 'enemy') heroClip(cur.id, 'fire');
  battleSelected = null;
  afterHeroAction();
}

/* Клик по подсвеченной клетке рывка: герой едет туда, платит AP способности,
   получает её эффекты (прицел после рывка — из данных). */
function doCharge(cell) {
  if (!battle || !cell) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero' || !battleSelected || battleSelected.kind !== 'ability') return;
  const centre = cellCentreOf(battle.grid, cell.i, cell.j);
  /* рывок — тоже перемещение: позиция до него покажет, сдвинулся ли герой */
  const fromX = cur.x, fromZ = cur.z;
  const result = battle.useAbility(cur.id, battleSelected.id, cur.id, { destination: centre });
  if (!result.ok) {
    flashBattleCell(cell);
    reportBattleError(result);
    return;
  }
  /* dash обрывается о стену или юнита и мог не тронуть позицию — выстрела
     реакции нет, если герой остался на месте */
  if (cur.x !== fromX || cur.z !== fromZ) battleOverwatch(cur.id);
  /* рывок целится в клетку, не в юнита: прежняя цель-юнит снята — по прибытии
     герой разворачивается к ближайшему живому врагу */
  battleHeroFace.delete(cur.id);
  battleSelected = null;
  afterHeroAction();
}

function doMove(cell) {
  if (!battle || !cell) return;
  const cur = battle.current();
  if (!cur) return;
  const grid = battle.grid;
  const centre = cellCentreOf(grid, cell.i, cell.j);
  const result = battle.moveTo(cur.id, centre.x, centre.z);
  if (!result.ok) {
    flashBattleCell(cell);
    reportBattleError(result);
    return;
  }
  /* герой реально сдвинулся — дежурные враги стреляют (battleOverwatch);
     ход в ту же клетку (cost 0) перемещением не считается */
  if (result.cost > 0) battleOverwatch(cur.id);
  afterHeroAction();
}

/* Подъём павшего союзника: AP, дальность и HP поднятого считает ядро
   (battle.revive — rules.reviveAp / reviveHpPercent / gridCellM), движок
   списывает аптечку: она в сумке отряда (State.inv), а не в юните боя. Без
   аптечки ядро не зовём — иначе AP сгорели бы впустую. */
function doRevive(targetId) {
  if (!battle) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  if (Items.count('medkit') <= 0) {
    toast(t('combat.reason_no_medkit') || '', 'warn');
    sfx('deny');
    return;
  }
  const result = battle.revive(cur.id, targetId);
  if (!result.ok) {
    if (result.error === 'range') toast(t('combat.err_revive_far') || '', 'warn');
    else reportBattleError(result);
    return;
  }
  Items.remove('medkit', 1);
  heroStandUp(targetId);
  battleSelected = null;
  sfx('chord');
  afterHeroAction();
}

/* Нажатие слота панели (клик или клавиша 1–8). Причина недоступности —
   одна на экран и на клавиши: slotReason из слоя интерфейса. */
function useBattleSlot(index) {
  /* тот же вход для клавиш и панели: вне боя — слоты мира (usePeaceSlot) */
  if (!battle) { usePeaceSlot(index); return; }
  if (battleBusy || battleResult) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  const slot = battleSlotsFor(cur)[index];
  if (!slot) return;
  const reason = slotReason(slot, {
    busy: battleBusy,
    canAct: true,
    apLeft: cur.ap,
    movedThisTurn: !!cur.movedThisTurn,
    medkits: Items.count('medkit')
  });
  if (reason) { toast(t(reason.key, reason.vars) || '', 'warn'); return; }
  if (slot.selected) { battleSelected = null; refreshBattle(); return; }
  if (slot.kind === 'attack') { battleSelected = { kind: 'attack', hand: slot.hand }; refreshBattle(); return; }
  /* подъём павшего: цель известна (лежащий вплотную), выбор на сетке не нужен */
  if (slot.kind === 'revive') { doRevive(slot.target); return; }
  /* рывок целится в клетку: сразу не срабатывает — включаем подсветку клеток */
  if (slot.picksCell) { battleSelected = { kind: 'ability', id: slot.id, cell: true }; refreshBattle(); return; }
  /* опорный огонь: сначала направление конуса, потом подтверждение */
  const slotDef = abilityDefOf(slot.id, cur, COMBAT_DATA);
  if (slot.target === 'self' && slotDef && slotDef.effect
    && slotDef.effect.reaction === 'enemyMove') {
    battleSelected = { kind: 'ability', id: slot.id, aim: true };
    refreshBattle();
    return;
  }
  /* способность на себя срабатывает сразу: цели на сетке у неё нет */
  if (slot.target === 'self') {
    const result = battle.useAbility(cur.id, slot.id, cur.id);
    if (!result.ok) { reportBattleError(result); return; }
    battleSelected = null;
    afterHeroAction();
    return;
  }
  battleSelected = { kind: 'ability', id: slot.id };
  refreshBattle();
}

function cancelBattleSelection() {
  /* отмена выбора действия — одна на бой и на мир (Esc/ПКМ) */
  if (!battleSelected) return false;
  battleSelected = null;
  if (battle) refreshBattle(); else refreshPeacePanel();
  return true;
}

function endHeroTurn() {
  if (!battle || battleBusy || battleResult) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  battle.endTurn(cur.id);
  battleSelected = null;
  advanceBattleTurn();
}

/* ── очередь: следующий ход ─────────────────────────────────────────────── */
function advanceBattleTurn() {
  if (!battle) return;
  const res = battle.nextTurn();
  const over = battle.status();
  if (over !== 'ongoing') { finishBattle(over); return; }
  if (!res.ok && res.error === 'no-units') return;
  battleSelected = null;
  battleView.syncNodes();
  const cur = battle.current();
  if (cur && cur.kind === 'enemy') {
    battleBusy = true;
    refreshBattle();
    scheduleEnemyStep();
    return;
  }
  battleBusy = false;
  refreshBattle();
}

function scheduleEnemyStep() {
  clearTimeout(battleTimer);
  battleTimer = setTimeout(enemyStep, bcNum(BC.enemyStepMs, 400));
}

/* Крит последнего выстрела врага за шаг: enemyAttack отмечает его, enemyStep
   передаёт в heroReactions — там по упавшему hp решается, hit или crit. */
let enemyAttackCrit = false;

/* ── ход врага ──────────────────────────────────────────────────────────────
   Один шаг — одно действие: способность, атака, шаг в укрытие или подход.
   Между шагами пауза (config.combat.enemyStepMs), чтобы ход читался
   пошагово. Что именно делает враг — решает его тактика (enemyAct). Шаг
   заканчивается сам: AP кончились, действовать нечем или тактика велит
   стоять. */
function enemyStep() {
  battleTimer = 0;
  if (!battle) return;
  const over = battle.status();
  if (over !== 'ongoing') { finishBattle(over); return; }
  const cur = battle.current();
  if (!cur) return;
  if (cur.kind !== 'enemy') { battleBusy = false; refreshBattle(); return; }

  battleBusy = true;
  /* герои до действия врага: hp упал — hit, упал — death (heroReactions);
     крит выстрела врага за этот шаг — флагом, чтобы вместо hit звучал crit */
  const heroesBefore = heroStatesOf();
  enemyAttackCrit = false;
  const acted = enemyAct(cur);
  heroReactions(heroesBefore, { crit: enemyAttackCrit });
  battleView.syncNodes();
  if (!acted || cur.ap <= 0) {
    battle.endTurn(cur.id);
    advanceBattleTurn();
    return;
  }
  refreshBattle();
  scheduleEnemyStep();
}

/* ── тактики врага ──────────────────────────────────────────────────────────
   Решение собирает ai.js (§3.1b), движок только исполняет: один вызов
   enemyAct — одно действие (способность, выстрел или шаг); ход ведёт
   enemyStep, пока остались ОД и действие удалось. Отладка приказов —
   ?aiDebug=1, профиль сложности — ?ai=easy|normal|hard. */

/* Цель атаки врага запоминается: фланкер идёт на героя, по которому уже бьёт
   союзник, и обходит с противоположной от союзника стороны (battleEnemyTarget). */
function enemyRememberTarget(unit, target) {
  if (!unit || !target || unit.kind !== 'enemy' || target.kind !== 'hero') return;
  battleEnemyTarget.set(unit.id, target.id);
}

/* Цели других врагов: групповой фокус для ai.js. */
function enemyFocusIds(unit) {
  const ids = [];
  for (const [allyId, targetId] of battleEnemyTarget) {
    if (allyId !== unit.id && targetId) ids.push(targetId);
  }
  return ids;
}

/* Цена обычной атаки (ОД) — rules.attackAp ядра (порог «≥2 ОД» таблицы тактик). */
function enemyAttackCost() {
  return bcNum(COMBAT_RULES.attackAp, 2);
}






/* Атака врага обычным оружием: ядро бьёт (battle.attack), движок показывает
   выстрел, линию врага и клип fire. Промах — по полю hit ядра (miss), крит —
   флагом в heroReactions (crit вместо hit), попадание и падение — там же по
   упавшему hp. Возвращает результат ядра (ok — действие состоялось). */
function enemyAttack(unit, target) {
  const shot = battle.attack(unit.id, target.id);
  if (!shot.ok) return shot;
  battleView.shotFx(unit.id, target.id, shot.weapon, null);
  enemyClip(unit.id, 'fire');
  battleView.enemyLine(unit, target);
  enemyRememberTarget(unit, target);
  if (shot.hit === false) Audio.play('miss');
  if (shot.crit === true) enemyAttackCrit = true;
  return shot;
}

/* Действие тактики: true — враг что-то сделал (способность, выстрел, шаг),
   ход продолжится; false — действовать нечем, enemyStep завершит ход. */









/* Враг действует по тактике из данных (combat.json → enemies.<type>.tactic);
   тактики нет — как раньше, к ближайшему герою. Один вызов — одно действие
   за шаг enemyStep. */
/* Исполнение приказа ai.js: способность, атака или шаг с эффектами движка. */
function executeEnemyAction(unit, action) {
  if (!unit || !action) return false;
  if (action.kind === 'ability') {
    const target = battle.unit(action.targetId);
    const used = battle.useAbility(unit.id, action.id, action.targetId);
    if (!used.ok) return false;
    if (target && target.id !== unit.id) {
      battleView.shotFx(unit.id, target.id, used.weapon, action.id);
      enemyClip(unit.id, 'fire');
      battleView.enemyLine(unit, target);
      enemyRememberTarget(unit, target);
    } else {
      battleOverwatch(unit.id);
    }
    return true;
  }
  if (action.kind === 'attack') {
    const target = battle.unit(action.targetId);
    return target ? enemyAttack(unit, target).ok === true : false;
  }
  if (action.kind === 'move') {
    if (!battle.grid) return false;
    const centre = cellCentreOf(battle.grid, action.cell.i, action.cell.j);
    const moved = battle.moveTo(unit.id, centre.x, centre.z);
    if (moved.ok && moved.cost > 0) { battleOverwatch(unit.id); return true; }
  }
  return false;
}

/* Основной путь: решение собирает ai.js, исполняет движок. Если приказ не
   удался, временно работает старая тактика, чтобы бой не встал. Откат
   удаляется после браузерной приёмки (§3.1b, ИИ-10). */
function enemyAct(unit) {
  const planned = planAction(battle, unit.id, {
    tactic: enemyTacticOf(unit, COMBAT_DATA),
    profile: aiProfileNow(),
    combatData: COMBAT_DATA,
    apPerMeter: bcNum(COMBAT_RULES.apPerMeter, 1),
    focusIds: enemyFocusIds(unit),
    currentTargetId: battleEnemyTarget.get(unit.id),
    enemyTargets: battleEnemyTarget,
    targetClassOf: (u) => enemyTargetClassOf(u, COMBAT_DATA),
    attackCost: enemyAttackCost(),
    supportHpPct: BC_SUPPORT_HP_PERCENT
  });
  if (AI_DEBUG && planned) console.log('[ai]', unit.id, enemyTacticOf(unit, COMBAT_DATA), JSON.stringify(planned));
  return executeEnemyAction(unit, planned);
}




/* ── мышь: клетка, цель, наведение ──────────────────────────────────────── */
/* Враг под курсором: луч из камеры по cx, cy и пересечение со всей сценой
   рекурсивно. Модель врага — группа примитивов, а метка userData.isEnemy
   стоит на её родителе, поэтому подъём по parent обязателен. Возвращает тег
   записи room.enemies (тот же id, что у юнита боя) или null.
   Клетка пола для цели не годится: модель стоит на клетке и луч, проходя по
   ней, попадает в пол за фигурой — клетка оказывалась соседней, и клик уходил
   в ходьбу, а прогноз по наведению не появлялся вовсе. */
function enemyAtPointer(cx, cy) {
  if (!battle) return null;
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  /* слой подсветки боя (линии сетки, клетки, рамки) лежит на полу между камерой и
     моделями — луч цепляется за него первым. Его узлы помечены
     userData.noPick, поэтому перебор идёт только по «телам» сцены */
  const roots = scene.children.filter(function (child) {
    return !(child && child.userData && child.userData.noPick === true);
  });
  const hits = ray.intersectObjects(roots, true);
  for (const hit of hits) {
    let node = hit.object;
    while (node) {
      const data = node.userData;
      if (data && data.noPick === true) break;
      if (data && data.isEnemy === true && typeof data.tag === 'string' && data.tag) return data.tag;
      node = node.parent;
    }
  }
  return null;
}

/* Юнит боя под курсором: тег модели → юнит ядра. Мёртвый не цель — его узел
   скрыт, но луч скрытое не различает (Raycaster видимость не проверяет). */
function battleUnitAtPointer(cx, cy) {
  const tag = enemyAtPointer(cx, cy);
  if (!tag || !battle) return null;
  const unit = battle.unit(tag);
  return unit && !unit.dead ? unit : null;
}

function battleCellAt(cx, cy) {
  if (!battle || !battle.grid) return null;
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const point = tapPoint();
  if (!point) return null;
  return cellAtPoint(battle.grid, point.x, point.z);
}

function battleUnitAtCell(cell) {
  if (!battle || !cell) return null;
  for (const unit of battle.units) {
    if (unit.dead) continue;
    const at = cellAtPoint(battle.grid, unit.x, unit.z);
    if (at && at.i === cell.i && at.j === cell.j) return unit;
  }
  return null;
}

/* Выбранное действие по юниту: клик по юниту на поле и клик по нему же в
   очереди ходов — одна ветка. Враг: без выбранного действия — подсказка,
   с действием — удар/способность. Свой: только способность на союзника,
   иначе это просто тело в клетке. true — событие забрано. */
function battleClickUnit(unit) {
  if (!battle || !unit) return false;
  if (battleResult || battleBusy) return false;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return false;
  if (unit.side !== cur.side) {
    /* без выбранной способности клик по врагу только подсказывает: AP за
       случайное нажатие не списываются */
    if (!battleSelected) toast(t('combat.need_action') || '', 'warn');
    else doAttack(unit.id);
    return true;
  }
  /* союзник — цель способности лечения, иначе просто тело на клетке */
  if (selectedAbilityTarget() === 'ally') { doAttack(unit.id); return true; }
  return false;
}

/* Клик в бою: враг под курсором — действие, своя клетка — ходьба. true —
   событие забрано. Цель ищется лучом по сцене (battleUnitAtPointer), а не по
   клетке пола: иначе клик по врагу уходил в ходьбу на соседнюю клетку. */
function battleClick(cx, cy) {
  if (!battle) return false;
  if (battleResult || battleBusy) return true;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return true;
  /* подтверждение направления опорного огня */
  if (battleSelected && battleSelected.aim) {
    const cell = battleCellAt(cx, cy);
    if (!cell || !battle.grid) return true;
    const centre = cellCentreOf(battle.grid, cell.i, cell.j);
    cur.facing = Math.atan2(centre.x - cur.x, centre.z - cur.z);
    const result = battle.useAbility(cur.id, battleSelected.id, cur.id);
    if (!result.ok) { reportBattleError(result); return true; }
    battleSelected = null;
    afterHeroAction();
    return true;
  }
  /* выбор клетки рывка: клик по подсвеченной клетке — рывок, мимо — отказ */
  const charge = battleChargeCells();
  if (charge) {
    const cell = battleCellAt(cx, cy);
    const valid = !!(cell && charge.some(function (c) { return c.i === cell.i && c.j === cell.j; }));
    if (valid) doCharge(cell);
    else { flashBattleCell(cell); reportBattleError('bad-target'); }
    return true;
  }
  const target = battleUnitAtPointer(cx, cy);
  if (target && battleClickUnit(target)) return true;
  const cell = battleCellAt(cx, cy);
  if (!cell) return true;
  const unit = battleUnitAtCell(cell);
  if (unit) {
    battleClickUnit(unit);
    return true;
  }
  doMove(cell);
  return true;
}

/* Наведение: прогноз по врагу не чаще config.combat.forecastMs (20 раз в
   секунду), подсветка цели — сразу. Враг берётся лучом, как и в клике: с
   клеткой пола панель прогноза не появлялась. */
function battleHover(cx, cy) {
  if (!battle) return;
  const screen = Battle.screen;
  if (battleBusy || battleResult) {
    /* ход перешёл врагу или бой кончился — панель, цена клетки и подсветка гаснут */
    if (battleHoverCell) {
      battleHoverCell = null;
      if (screen) screen.setForecast(null);
      refreshBattleHighlights();
    }
    if (screen) screen.setCellTip(null);
    battleView.hideTargeting();
    return;
  }
  const now = performance.now();
  if (now - battleHoverAt < bcNum(BC.forecastMs, 50)) return;
  battleHoverAt = now;
  const cur = battle.current();
  if (!cur) return;

  /* прицеливание опорного огня: конус следует за курсором */
  if (battleSelected && battleSelected.aim) {
    battleHoverCell = battleCellAt(cx, cy);
    refreshBattleHighlights();
    if (screen) screen.setForecast(null);
    battleView.hideTargeting();
    return;
  }

  /* выбор клетки рывка: прогноз по врагу не нужен — нужна цена рывка */
  const charge = battleChargeCells();
  if (charge) {
    const cell = battleCellAt(cx, cy);
    const valid = !!(cell && charge.some(function (c) { return c.i === cell.i && c.j === cell.j; }));
    battleHoverCell = valid ? cell : null;
    if (screen) {
      screen.setForecast(null);
      const def = abilityDefOf(battleSelected.id, cur, COMBAT_DATA);
      screen.setCellTip(valid
        ? {
          x: cx, y: cy, cost: bcNum(def && def.ap, 0),
          key: def && def.effect && def.effect.decoy ? 'combat.cell_decoy'
            : def && def.effect && def.effect.portableCover ? 'combat.cell_cover'
              : 'combat.cell_charge'
        }
        : null);
    }
    refreshBattleHighlights();
    /* рывок целится в клетку: ни пунктира пути, ни линии по врагу */
    battleView.hideTargeting();
    return;
  }

  const unit = battleUnitAtPointer(cx, cy);
  const hostile = !!(unit && cur && unit.side !== cur.side);
  battleHoverCell = hostile && battle.grid ? cellAtPoint(battle.grid, unit.x, unit.z) : null;
  let data = null;
  /* прогноз: его же поле los (или canAttack) решает цвет линии выстрела —
     когда ядро начнёт отдавать это поле, линия возьмёт его, а не свой расчёт */
  let forecast = null;
  if (hostile && cur.kind === 'hero') {
    /* прогноз — тем действием, что выбрано в слоте (атака/способность),
       а не всегда правой рукой: то же правило, что у карточки очереди */
    const options = battleForecastOptions(battleSelected);
    forecast = battle.forecast(cur.id, unit.id, options);
    /* расстояние — между центрами клеток, как дальность в ядре
       (core.js: cellDistance): юниты стоят в центрах, «соседняя клетка» —
       ровно 1 м, и строка «вне дальности» не врёт на сантиметры */
    const gap = battleCellGap(cur, unit, battle.grid);
    data = Object.assign({
      x: cx,
      y: cy,
      name: unit.name,
      hp: Math.max(0, Math.round(unit.hp)),
      maxHp: Math.round(unit.maxHp),
      statuses: unit.statuses,
      dist: gap,
      range: battleReachOf(cur, options, COMBAT_DATA),
      apCost: battleActionCost(cur, options, COMBAT_DATA),
      apLeft: Math.max(0, cur.ap)
    }, forecast);
  }
  /* клетка под курсором — одна на подсказку «ход = N ОД» и на пунктир пути */
  const hoverCell = !hostile && cur.kind === 'hero' && battle.grid ? battleCellAt(cx, cy) : null;
  if (screen) {
    screen.setForecast(data);
    /* цена хода под курсором: «ход = 4.3 ОД» (ядро: moveCost) */
    let tip = null;
    if (hoverCell) {
      const centre = cellCentreOf(battle.grid, hoverCell.i, hoverCell.j);
      const cost = battle.moveCost(cur.id, centre.x, centre.z);
      if (cost && cost.ok && cost.cost > 0) {
        tip = { x: cx, y: cy, cost: cost.cost, key: 'combat.cell_move' };
      }
    }
    screen.setCellTip(tip);
  }
  refreshBattleHighlights();

  /* ── линии под курсором ──
     По врагу — линия выстрела от героя до цели: зелёная, если стена между ними
     не стоит, красная — если стоит. По свободной клетке — пунктир пути по
     центрам клеток (A* по сетке боя). Ход врага и конец боя обе гасят (выше). */
  if (cur.kind === 'hero' && !cur.downed && !cur.dead) {
    battleView.hideTargeting();
    if (hostile) {
      /* наведение на врага — герой разворачивается к нему (battleHeroFace) */
      battleHeroFace.set(cur.id, unit.id);
      battleView.aimLine(cur, unit, battleLineOfSight(cur, unit, forecast, {
        grid: battle.grid,
        hasLineOfSight: (x, z, tx, tz) => battle.hasLineOfSight(x, z, tx, tz)
      }));
    } else battleView.pathLine(cur.ap > 0 && hoverCell ? battlePathCells(cur, hoverCell, {
      grid: battle.grid,
      isCellOccupied: (i, j, id) => battle.isCellOccupied(i, j, id),
      perMeter: COMBAT_RULES.apPerMeter
    }) : null);
  } else battleView.hideTargeting();
}

/* Бой начинается сам: враг комнаты ближе config.combat.startRadius к герою.
   Мир на это время не заперт: движение по клику снимает UI.isBlocked() —
   экран боя открыт, и ходьба принадлежит бою. */
function updateBattle() {
  if (battle) {
    /* комната сменилась (переход в дверь посреди боя) — бой прошлой комнаты
       закрывается: юниты и сетка в ней уже не существуют */
    if (battleRoomId !== (currentRoom && currentRoom.id)) exitBattle();
    return;
  }
  if (!player.ready || photoMode) return;
  /* меню, диалог или окно поверх мира — бой не начинается: враг «увидит»
     героя, когда игрок вернётся в мир */
  if (UI.isBlocked()) return;
  const room = currentRoom;
  const list = room && Array.isArray(room.enemies) ? room.enemies : null;
  if (!list || !list.length) return;
  const radius = bcNum(BC.startRadius, 8);
  const hero = player.root.position;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    if (typeof raw.id !== 'string' || battleDefeated.has(raw.id)) continue;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) continue;
    if (Math.hypot(raw.x - hero.x, raw.z - hero.z) <= radius) { startBattle(room); return; }
  }
}

/* ══════════════════════════════════════════════════════════════════════════
   БОЕВАЯ ПАНЕЛЬ ВНЕ БОЯ (PLAN §3.1 п.10)
   Слоты героя видны всегда после загрузки мира: атака оружием и способности
   класса работают в мире, как в DOS2. Сетки, очереди и ходов вне боя нет:
   - слоты — тот же battleSlotsOf по записи героя (класс, оружие, способности);
     ОД мира (peaceAp) — свой запас: полный, тратится действием, возвращается
     по dt после паузы (config.combat.peace);
   - цель — клик по телу в мире: враг (узел userData.isEnemy), NPC или
     предмет (интерактивные узлы World.interactives); луч — как у enemyAtPointer;
   - HP цели вне боя в ядре не живёт: карта peaceHp (ключ «вид:id» → hp) на
     сессию; максимум — combat.json → enemies.<тип>.hp у врага, peace.npcHp /
     peace.objectHp у прочих; ноль — враг уходит из мира (battleDefeated, узел
     скрыт, препятствие снято), NPC и предмет помечаются «повержен» и дальше
     не цель (узел и взаимодействие остаются — мир не ломается);
   - бросок атаки — формула ядра: d20 + характеристика + acc оружия против
     hitBase + def врага; урон — кости и бонус оружия (крит × critMultiplier);
     укрытий, фланга и сетки вне боя нет — это и есть упрощение;
   - способность: heal / ap / damage — по данным effect; прочие эффекты
     (scout, hack, cleanse, removeCover…) списывают ОД и кулдаун и дают тост;
     лечение и стим своих идут по герою (State.player.hp — его пул);
   - выбор действия и отмена — тот же battleSelected, что в бою: подсветка
     слота, подсказка «выбери цель», Esc/ПКМ снимают выбор.
   ══════════════════════════════════════════════════════════════════════════ */

/* Точка узла в мире: узлы комнаты стоят в мировых координатах, но модель
   врага/предмета может лежать внутри группы — getWorldPosition честнее. */
const _peaceV = new THREE.Vector3();

/* Участник группы как юнит для battleSlotsOf: та же запись, что отдаём ядру
   в бою (класс, оружие, броня, способности, характеристики), плюс поля юнита,
   которые читают слоты и slotReason. cooldowns — свои, мирные (секунды). */
function peaceHeroUnit() {
  const members = Array.isArray(party) ? party : [];
  const index = members.findIndex(m => m.ctl === player);
  const at = index >= 0 ? index : 0;
  const member = members[at];
  if (!member) return null;
  const unit = battleMemberOf(member, at);
  const pos = player.root.position;
  return Object.assign({}, unit, {
    kind: 'hero', side: 'party',
    x: pos.x, z: pos.z,
    cooldowns: peaceCooldownsOf(unit.id),
    usedOnce: [],
    statuses: [], dead: false, downed: false, movedThisTurn: false
  });
}

function peaceCooldownsOf(heroId) {
  if (!peaceCooldowns.has(heroId)) peaceCooldowns.set(heroId, {});
  return peaceCooldowns.get(heroId);
}

function peaceHeroMaxHp() {
  const p = State.player || {};
  const max = Number.isFinite(p.maxHp) ? p.maxHp : p.hpMax;
  return Number.isFinite(max) && max > 0 ? max : 0;
}

/* Модель экрана вне боя: только слоты, ОД и подсказка (без очереди, журнала
   и итога — их в мирном виде экран не рисует) */
function peaceView() {
  const hero = peaceHeroUnit();
  return {
    idle: true,
    busy: false,
    canAct: true,
    apLeft: Math.max(0, peaceAp),
    apMax: BP_AP_MAX,
    movedThisTurn: false,
    medkits: Items.count('medkit'),
    currentName: hero ? battleNameOf(hero) : '',
    queue: [],
    slots: hero ? battleSlotsFor(hero) : [],
    hint: peaceHintText()
  };
}

function peaceHintText() {
  if (!battleSelected) return t('combat.peace_hint') || t('combat.hint') || '';
  const kind = selectedAbilityTarget();
  if (kind === 'ally' || kind === 'self') return t('combat.peace_hint_ally') || t('combat.hint_ally') || '';
  return t('combat.peace_hint_aim') || t('combat.hint_aim') || '';
}

/* Панель видна после загрузки мира и снята, пока поверх открыт экран
   (меню, сумка, кодекс, пауза, диалог) или фоторежим — те же правила, что
   запирают мир */
function peacePanelWanted() {
  if (!player.ready || !State.started) return false;
  if (battle || photoMode) return false;
  return !(UI.isModal() || Dialogue.active);
}

/* Подпись модели: ОД и кулдауны способностей. Пока подпись та же, панель не
   перерисовывается (кадр не дёргает DOM слотов) */
function peaceSignature() {
  const parts = [String(Math.round(peaceAp * 10))];
  for (const [heroId, cd] of peaceCooldowns) {
    for (const id of Object.keys(cd)) parts.push(heroId + ':' + id + ':' + Math.round(cd[id] * 10));
  }
  return parts.join('|');
}

/* Показать/обновить панель в мирном виде. В бою экраном владеет refreshBattle
   и эта функция молчит: закрыть/открыть экран боя — работа startBattle и
   exitBattle */
function refreshPeacePanel() {
  if (battle) return;
  const screen = Battle.screen;
  if (!screen) return;
  if (!peacePanelWanted()) {
    if (peacePanelOpen) { peacePanelOpen = false; screen.close(); }
    return;
  }
  peaceSig = peaceSignature();
  if (!peacePanelOpen) { peacePanelOpen = true; screen.show(peaceView()); }
  else screen.setView(peaceView());
}

/* Кадр: видимость панели, возврат ОД и кулдауны способностей — по dt */
function updatePeace(dt) {
  if (!player.ready) return;
  if (battle) { peacePanelOpen = false; return; }
  if (!peacePanelWanted()) {
    if (peacePanelOpen) refreshPeacePanel();
    return;
  }
  if (peaceAp < BP_AP_MAX && performance.now() - peaceApStamp >= BP_AP_DELAY_MS) {
    peaceAp = Math.min(BP_AP_MAX, peaceAp + BP_AP_REGEN * dt);
  }
  for (const cd of peaceCooldowns.values()) {
    for (const id of Object.keys(cd)) if (cd[id] > 0) cd[id] = Math.max(0, cd[id] - dt);
  }
  if (!peacePanelOpen) { refreshPeacePanel(); return; }
  const sig = peaceSignature();
  if (sig !== peaceSig) {
    peaceSig = sig;
    const screen = Battle.screen;
    if (screen) screen.setView(peaceView());
  }
}

/* ── цель вне боя ──────────────────────────────────────────────────────── */

/* Узел видим (скрытый — добитый враг — не цель): Three.js луч не проверяет
   visible, поэтому цепочку родителей проверяем сами */
function rayNodeVisible(node) {
  let n = node;
  while (n) { if (n.visible === false) return false; n = n.parent; }
  return true;
}

function peaceNameOf(id, kind, node) {
  if (kind === 'enemy') {
    const def = enemyDefOfPeace(node && node.userData ? node.userData.enemy : '', COMBAT_DATA);
    return (def && t(def.name)) || id;
  }
  const chr = Object.keys(CHARACTERS).map(k => CHARACTERS[k]).find(c => c && c.tag === id) || CHARACTERS[id] || null;
  if (chr && typeof chr.name === 'string' && chr.name) return chr.name;
  const prop = PROPS[id];
  if (prop && typeof prop.label === 'string' && prop.label) return prop.label;
  return id;
}

/* Вид цели по тегу: враг, NPC (персонаж с диалогом) или предмет */
function peaceKindOf(tag, node) {
  if (node && node.userData && node.userData.isEnemy === true) return 'enemy';
  const chr = Object.keys(CHARACTERS).map(k => CHARACTERS[k]).find(c => c && c.tag === tag);
  if (chr) return 'npc';
  if (node && node.userData && typeof node.userData.dialogue === 'string' && node.userData.dialogue) return 'npc';
  const prop = PROPS[tag];
  if (prop && typeof prop.dialogue === 'string' && prop.dialogue) return 'npc';
  return 'object';
}

function peaceTargetMaxHpOf(kind, type) {
  if (kind === 'enemy') {
    const def = enemyDefOfPeace(type, COMBAT_DATA);
    const hp = def && Number.isFinite(def.hp) ? def.hp : 0;
    return hp > 0 ? hp : BP_DEFAULT_HP;
  }
  return kind === 'npc' ? BP_NPC_HP : BP_OBJECT_HP;
}

/* Описание цели из узла: id, вид, узел, точка в мире, имя и максимум HP.
   Ключ карты HP — вид + id: тег NPC не столкнётся с id врага */
function peaceTargetFromNode(node) {
  if (!node || !node.userData) return null;
  const data = node.userData;
  const id = typeof data.tag === 'string' && data.tag ? data.tag : '';
  if (!id) return null;
  const kind = peaceKindOf(id, node);
  node.getWorldPosition(_peaceV);
  const maxHp = peaceTargetMaxHpOf(kind, data.enemy);
  return {
    key: kind + ':' + id, id, kind, type: typeof data.enemy === 'string' ? data.enemy : '',
    node, x: _peaceV.x, z: _peaceV.z, maxHp,
    name: peaceNameOf(id, kind, node)
  };
}

/* Цель под курсором в мире: враг (userData.isEnemy), NPC или предмет — тот
   же луч по сцене, что у enemyAtPointer в бою: мимо узлов с noPick (сетка и
   подсветка боя), скрытые узлы не цель */
function peaceTargetAtPointer(cx, cy) {
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const roots = scene.children.filter(function (child) {
    return !(child && child.userData && child.userData.noPick === true);
  });
  const hits = ray.intersectObjects(roots, true);
  for (const hit of hits) {
    if (!rayNodeVisible(hit.object)) continue;
    let node = hit.object;
    while (node) {
      const data = node.userData;
      if (data && data.noPick === true) break;
      const tagged = data && typeof data.tag === 'string' && data.tag;
      /* враг или интерактивный узел (NPC, предмет): поднимаемся до его корня */
      if ((data && data.isEnemy === true) || (tagged && data.interactive === true)) {
        if (!rayNodeVisible(node)) break;
        return peaceTargetFromNode(node);
      }
      node = node.parent;
    }
  }
  return null;
}

/* Свой отряд под курсором: луч по моделям участников (в мире они не
   интерактивны и тега не несут — ищем именно корни группы) */
function peaceAllyAtPointer(cx, cy) {
  if (!Array.isArray(party) || !party.length) return null;
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const roots = party.map(m => (m.ctl && m.ctl.root ? m.ctl.root : null)).filter(Boolean);
  const hits = ray.intersectObjects(roots, true);
  if (!hits.length) return null;
  let node = hits[0].object;
  while (node) {
    const m = party.find(x => x.ctl && x.ctl.root === node);
    if (m) {
      const pos = m.ctl.root.position;
      const chr = CHARACTERS[m.id];
      return {
        key: 'ally:' + m.id, id: m.id, kind: 'ally', member: m,
        x: pos.x, z: pos.z,
        name: (m.ctl === player && State.player && State.player.name) || (chr && chr.name) || m.id
      };
    }
    node = node.parent;
  }
  return null;
}

/* HP цели вне боя: заводится по первому обращению, живёт сессию (чистится
   загрузкой мира). Ноль — см. peaceKill */
function peaceTargetEntry(desc) {
  let entry = peaceHp.get(desc.key);
  if (!entry) {
    entry = { hp: desc.maxHp, maxHp: desc.maxHp, kind: desc.kind, dead: false };
    peaceHp.set(desc.key, entry);
  }
  return entry;
}

/* Число урона над узлом цели вне боя: та же проекция и высота, что у
   battleView.hitNumber в бою; рисует экран (hitNumber) */
function showPeaceHitNumber(node, amount, kind) {
  const screen = Battle.screen;
  const value = Math.round(Number(amount) || 0);
  if (!screen || typeof screen.hitNumber !== 'function' || !(value > 0) || !node) return;
  node.getWorldPosition(_peaceV);
  const y = _peaceV.y + bcNum(BC_BARS.heightM, 2.05);
  const v = new THREE.Vector3(_peaceV.x, y, _peaceV.z).project(camera);
  if (!(v.z > -1 && v.z < 1)) return;
  screen.hitNumber({
    x: (v.x * 0.5 + 0.5) * innerWidth,
    y: (-v.y * 0.5 + 0.5) * innerHeight,
    amount: value,
    kind: kind === 'hero' ? 'hero' : 'enemy'
  });
}

/* Цель повержена вне боя: враг уходит из мира, как после победы в бою (метка
   добитого, узел скрыт, препятствие снято); NPC и предмет только помечаются
   мёртвыми — узел и взаимодействие остаются, чтобы не сломать сцены и
   переходы */
function peaceKill(desc, entry) {
  entry.dead = true;
  entry.hp = 0;
  if (desc.kind === 'enemy') {
    battleDefeated.add(desc.id);
    if (desc.node) desc.node.visible = false;
    dropEnemyColliders([desc.id]);
  }
  Audio.play('death');
  toast(t('combat.peace_kill', { name: desc.name }) || '', 'ok');
}

/* Разворот героя к цели — как в бою: лицом к тому, кого бьёт */
function peaceFace(desc) {
  if (!player || !player.root) return;
  facing = Math.atan2(desc.x - player.root.position.x, desc.z - player.root.position.z);
  player.root.rotation.y = facing;
  State.player.facing = facing;
}

/* Атака вне боя: d20 + характеристика + acc оружия против hitBase + def врага
   (укрытий и фланга вне сетки нет), урон — кости и бонус оружия, крит
   ×critMultiplier, ОД — rules.attackAp; цель — любой тег мира (враг, NPC,
   предмет) */
function peaceAttack(desc) {
  if (!desc || !battleSelected || battleSelected.kind !== 'attack') return;
  const hero = peaceHeroUnit();
  if (!hero) return;
  const hand = selectedAttackHand(battleSelected) || 'handR';
  const arms = battleWeaponsOf(hero, COMBAT_DATA);
  const arm = arms.find(a => a.hand === hand) || arms[0];
  if (!arm) { reportBattleError('no-weapon'); return; }
  const entry = peaceTargetEntry(desc);
  if (entry.dead) { reportBattleError('dead-target'); return; }
  const cost = bcNum(COMBAT_RULES.attackAp, 0);
  if (peaceAp < cost - REACH_EPS) { toast(t('combat.reason_no_ap', { n: cost }) || '', 'warn'); sfx('deny'); return; }
  const dist = Math.hypot(desc.x - hero.x, desc.z - hero.z);
  const range = bcNum(arm.def.range, 0);
  if (range > 0 && dist > range + REACH_EPS) {
    reportBattleError({ error: 'range', distance: dist, range });
    return;
  }
  if (segmentHitsWall(hero.x, hero.z, desc.x, desc.z)) { reportBattleError('no-los'); return; }

  peaceAp = Math.max(0, peaceAp - cost);
  peaceApStamp = performance.now();
  peaceFace(desc);

  const attr = arm.def.band === 'melee' ? 'body' : 'reflex';
  const mod = bcNum(hero.attrs && hero.attrs[attr], 0) + bcNum(arm.def.acc, 0);
  const def = desc.kind === 'enemy' ? bcNum(enemyDefOfPeace(desc.type, COMBAT_DATA) && enemyDefOfPeace(desc.type, COMBAT_DATA).def, 0) : 0;
  const dc = Math.max(0, bcNum(COMBAT_RULES.hitBase, 0) + def);
  const roll = peaceD20();
  const { crit, hit } = attackRollOf({
    roll, mod, dc,
    critRoll: bcNum(COMBAT_RULES.critRoll, 20),
    fumbleRoll: bcNum(COMBAT_RULES.fumbleRoll, 1)
  });

  if (!hit) {
    Audio.play('miss');
    toast(t('combat.peace_miss', { name: desc.name }) || '', 'warn');
  } else {
    const dmg = damageRollOf({
      rolled: peaceRoll(arm.def.dice),
      bonus: bcNum(arm.def.bonus, 0),
      crit,
      critMultiplier: bcNum(COMBAT_RULES.critMultiplier, 1),
      minDamage: bcNum(COMBAT_RULES.minDamage, 1)
    });
    entry.hp = Math.max(0, entry.hp - dmg);
    showPeaceHitNumber(desc.node, dmg, 'enemy');
    Audio.play(crit ? 'crit' : 'hit');
    if (entry.hp <= 0) peaceKill(desc, entry);
    else toast(t('combat.peace_damage', { name: desc.name, n: dmg, hp: entry.hp, max: entry.maxHp }) || '', 'ok');
  }
  battleSelected = null;
  refreshPeacePanel();
}

/* Доступность слота вне боя — та же slotReason, что у кнопки: ОД, кулдаун,
   аптечка; busy/canAct в мире всегда свободны */
function peaceSlotReason(slot) {
  return slotReason(slot, {
    busy: false, canAct: true, apLeft: peaceAp,
    movedThisTurn: false, medkits: Items.count('medkit')
  });
}

function denyPeaceTarget() {
  toast(t('combat.peace_bad_target') || '', 'warn');
  sfx('deny');
}

/* Герой как цель своих способностей (описание той же формы, что у цели
   отряда от peaceAllyAtPointer) */
function peaceSelfTarget(hero) {
  const pos = player.root.position;
  return { key: 'ally:' + hero.id, id: hero.id, kind: 'ally', x: pos.x, z: pos.z, name: battleNameOf(hero) };
}

/* Слот панели вне боя (клик или клавиша): выбор атаки/способности, способность
   на себя — сразу. Подсветка и отмена — тот же battleSelected, что в бою */
function usePeaceSlot(index) {
  if (battle || UI.isModal() || !player.ready) return;
  const hero = peaceHeroUnit();
  if (!hero) return;
  const slot = battleSlotsFor(hero)[index];
  if (!slot) return;
  const reason = peaceSlotReason(slot);
  if (reason) { toast(t(reason.key, reason.vars) || '', 'warn'); sfx('deny'); return; }
  if (slot.selected) { battleSelected = null; refreshPeacePanel(); return; }
  if (slot.kind === 'attack') { battleSelected = { kind: 'attack', hand: slot.hand }; refreshPeacePanel(); return; }
  if (slot.kind === 'revive') return;
  /* рывок целится в клетку сетки, а сетки вне боя нет */
  if (slot.picksCell) { denyPeaceTarget(); return; }
  if (slot.target === 'self') {
    /* способность на себя срабатывает сразу: выбор цели не нужен, как в бою.
       Не применилась (нет предмета и т.п.) — выбор не висит и подсказка не
       зовёт искать цель */
    battleSelected = { kind: 'ability', id: slot.id };
    peaceApplyAbility('self', peaceSelfTarget(hero));
    if (battleSelected) { battleSelected = null; refreshPeacePanel(); }
    return;
  }
  battleSelected = { kind: 'ability', id: slot.id };
  refreshPeacePanel();
}

/* Клик по цели с выбранным действием: атака — по любому телу в мире (враг,
   NPC, предмет), способность — по своей природе (союзник/себя или враг).
   true — клик забран, мир его не видит */
function peaceClick(cx, cy) {
  if (battle || !battleSelected) return false;
  const allyKind = battleSelected.kind === 'ability' ? selectedAbilityTarget() : null;
  const wantsAlly = allyKind === 'ally' || allyKind === 'self';
  const desc = wantsAlly ? peaceAllyAtPointer(cx, cy) : peaceTargetAtPointer(cx, cy);
  if (!desc) {
    /* атака мимо цели — «цель не найдена», способность не по адресу — «не та
       цель»; выбор действия остаётся, как в бою после неудачного клика */
    if (battleSelected.kind === 'attack') reportBattleError('no-target');
    else denyPeaceTarget();
    return true;
  }
  if (battleSelected.kind === 'attack') peaceAttack(desc);
  else peaceApplyAbility(allyKind, desc);
  return true;
}

/* Способность вне боя: проверки те же, что у слота и в ядре (тип цели, ОД,
   кулдаун, предмет, дальность, видимость), дальше эффекты по данным:
   heal — в State.player.hp героя, ap — в запас ОД мира, damage — по HP цели;
   прочие эффекты (scout, hack, cleanse, removeCover…) вне боя не исполняются:
   тост и трата ОД с кулдауном (упрощение, оговорённое в PLAN §3.1 п.10) */
function peaceApplyAbility(kind, desc) {
  if (!battleSelected || battleSelected.kind !== 'ability' || !desc) return;
  const abilityId = battleSelected.id;
  const hero = peaceHeroUnit();
  if (!hero) return;
  const def = abilityDefOf(abilityId, hero, COMBAT_DATA);
  if (!def) { reportBattleError('no-ability'); return; }
  const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
  const wantsAlly = kind === 'ally' || kind === 'self';
  if (wantsAlly && desc.kind !== 'ally') { denyPeaceTarget(); return; }
  if (!wantsAlly && desc.kind !== 'enemy') { denyPeaceTarget(); return; }
  if (kind === 'self' && desc.id !== hero.id) { reportBattleError('self-target'); return; }

  const slot = battleSlotsFor(hero).find(s => s.kind === 'ability' && s.id === abilityId);
  const reason = slot ? peaceSlotReason(slot) : null;
  if (reason) { toast(t(reason.key, reason.vars) || '', 'warn'); sfx('deny'); return; }
  const entry = wantsAlly ? null : peaceTargetEntry(desc);
  if (entry && entry.dead) { reportBattleError('dead-target'); return; }
  if (effect.requiresItem && !(Items.count(effect.requiresItem) > 0)) { reportBattleError('no-item'); return; }
  const dist = Math.hypot(desc.x - hero.x, desc.z - hero.z);
  const range = bcNum(def.range, 0);
  if (range > 0 && dist > range + REACH_EPS) {
    reportBattleError({ error: 'range', distance: dist, range });
    return;
  }
  if (!wantsAlly && segmentHitsWall(hero.x, hero.z, desc.x, desc.z)) { reportBattleError('no-los'); return; }
  const cost = bcNum(def.ap, 0);
  if (peaceAp < cost - REACH_EPS) { toast(t('combat.reason_no_ap', { n: cost }) || '', 'warn'); sfx('deny'); return; }

  peaceAp = Math.max(0, peaceAp - cost);
  peaceApStamp = performance.now();
  if (Number.isFinite(def.cooldown) && def.cooldown > 0) peaceCooldownsOf(hero.id)[abilityId] = def.cooldown;
  if (effect.requiresItem) Items.remove(effect.requiresItem, 1);
  if (dist > 1e-6) peaceFace(desc);

  const self = desc.kind === 'ally' && desc.id === hero.id;
  const used = { ability: t(def.name) || abilityId, name: desc.name };
  let done = false;
  if (effect.heal !== undefined && effect.heal !== null) {
    const rolled = Math.max(0, peaceRoll(effect.heal));
    if (self) {
      const max = peaceHeroMaxHp();
      const before = Math.max(0, Number(State.player.hp) || 0);
      const after = Math.min(max, before + rolled);
      State.player.hp = after;
      Core.touch();
      toast(t('combat.peace_heal', { name: desc.name, n: rolled, hp: after, max }) || '', 'ok');
    } else {
      /* HP спутника вне боя нигде не хранится (его ведёт только ядро в бою) */
      toast(t('combat.peace_use', used) || '', 'ok');
    }
    done = true;
  }
  if (Number.isFinite(effect.ap)) {
    if (self) peaceAp = Math.min(BP_AP_MAX, peaceAp + effect.ap);
    toast(t('combat.peace_use', used) || '', 'ok');
    done = true;
  }
  if (effect.damage !== undefined && effect.damage !== null && entry) {
    const dmg = Math.max(bcNum(COMBAT_RULES.minDamage, 1), Math.round(peaceRoll(effect.damage)));
    entry.hp = Math.max(0, entry.hp - dmg);
    showPeaceHitNumber(desc.node, dmg, 'enemy');
    Audio.play('hit');
    if (entry.hp <= 0) peaceKill(desc, entry);
    else toast(t('combat.peace_damage', { name: desc.name, n: dmg, hp: entry.hp, max: entry.maxHp }) || '', 'ok');
    done = true;
  }
  if (!done) toast(t('combat.peace_use', used) || '', 'ok');
  Audio.play('beep');
  battleSelected = null;
  refreshPeacePanel();
}

/* ── фасад боя для слоя интерфейса ────────────────────────────────────────
   Обратная сторона Bridge.combat: экран зовёт эти методы, движок зовёт
   методы экрана. Импорта движка из ui2 нет — цикл замкнулся бы. */
const Battle = {
  get screen() { return Bridge.combat; },
  get active() { return !!battle; },
  /* снимок для отладки и проверок из tools/shot.py */
  get state() {
    if (!battle) return null;
    return {
      round: battle.round,
      status: battle.status(),
      current: battle.current() ? battle.current().id : null,
      selected: battleSelected,
      busy: battleBusy,
      result: battleResult
    };
  },
  /* экран получил бой: показать панели и очередь */
  apiOpen() { if (Battle.screen) Battle.screen.show({}); },
  /* отладка из консоли: что под курсором и на что похож бой */
  probe(cx, cy) {
    if (!battle) return { battle: false };
    return {
      battle: true,
      current: battle.current() ? battle.current().id : null,
      selected: battleSelected,
      enemyTag: enemyAtPointer(cx, cy),
      unit: (function () { const u = battleUnitAtPointer(cx, cy); return u ? { id: u.id, side: u.side, hp: u.hp } : null; })(),
      cell: battleCellAt(cx, cy)
    };
  },
  /* отладка: все узлы сцены, помеченные как враги */
  get enemies() {
    const out = [];
    scene.traverse(function (node) {
      const d = node && node.userData;
      if (d && d.isEnemy === true) out.push({ tag: d.tag, type: d.enemy, visible: node.visible, children: node.children.length });
    });
    return out;
  },
  /* отладка: сетка и позиции юнитов */
  probeGrid() {
    if (!battle) return { battle: false };
    const cur = battle.current();
    const g = battle.grid;
    return {
      me: cur ? { id: cur.id, x: Math.round(cur.x * 100) / 100, z: Math.round(cur.z * 100) / 100, ap: cur.ap } : null,
      units: battle.units.map(function (u) {
        return { id: u.id, side: u.side, x: Math.round(u.x * 100) / 100, z: Math.round(u.z * 100) / 100, hp: u.hp, facing: u.facing };
      }),
      grid: g ? { cell: g.cell, x0: g.x0, z0: g.z0, w: g.w, h: g.h } : null
    };
  },
  /* отладка: какие клетки боевой сетки непроходимы и где они в метрах */
  probeBlocked() {
    if (!battle || !battle.grid) return { battle: false };
    const g = battle.grid;
    const cells = [];
    for (let j = 0; j < g.h; j += 1) {
      for (let i = 0; i < g.w; i += 1) {
        if (!g.blocked[j * g.w + i]) continue;
        cells.push({ i, j, x: g.x0 + (i + 0.5) * g.cell, z: g.z0 + (j + 0.5) * g.cell });
      }
    }
    return { battle: true, rect: { x0: g.x0, z0: g.z0, w: g.w, h: g.h, cell: g.cell }, cells };
  },
  /* отладка боя: данные текущего юнита, цели и прогноза без DOM */
  probeCombat(targetTag) {
    if (!battle) return { battle: false };
    const cur = battle.current();
    const tgt = targetTag ? battle.unit(targetTag) : null;
    return {
      battle: true,
      current: cur ? { id: cur.id, x: cur.x, z: cur.z, ap: cur.ap, weapons: cur.weapons, armor: cur.armor } : null,
      target: tgt ? { id: tgt.id, x: tgt.x, z: tgt.z, hp: tgt.hp, def: tgt.def } : null,
      dist: cur && tgt ? Math.round(Math.hypot(tgt.x - cur.x, tgt.z - cur.z) * 100) / 100 : null,
      forecast: cur && tgt ? battle.forecast(cur.id, tgt.id, battleForecastOptions(battleSelected)) : null
    };
  },
  /* отладка: куда попал луч и во что вообще попали хиты */
  rayProbe(cx, cy) {
    ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects(scene.children, true);
    return {
      hits: hits.slice(0, 5).map(function (h) {
        const names = [];
        let n = h.object;
        while (n && names.length < 4) { names.push((n.name || n.type || '?') + (n.userData && n.userData.isEnemy ? '[ENEMY]' : '')); n = n.parent; }
        return { d: Math.round(h.distance * 100) / 100, path: names.join(' < ') };
      }),
      origin: { x: Math.round(camera.position.x * 10) / 10, y: Math.round(camera.position.y * 10) / 10, z: Math.round(camera.position.z * 10) / 10 }
    };
  }
};

/* ── ввод ── */

addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea')) return;
  /* F1 и клавиши переключения группы гасятся всегда: F1 — браузерная справка,
     остальные — служебные клавиши браузера и системы */
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'F1'].includes(e.code)
    || SWITCH_KEYS.includes(e.code)) e.preventDefault();
  keys.add(e.code); lastInput = performance.now();
  if (Dialogue.active && /^Digit[1-9]$/.test(e.code)) { UI.dialogueChoice(+e.code.slice(5) - 1); return; }
  /* бой: 1–8 — слоты панели, Space — конец хода, Escape — отмена выбора.
     Клавиши боя главнее мира: Space в бою не взаимодействует с объектом.
     Вне боя панель тоже живая: 1–9 — слоты (экран мира не заперт), Escape —
     отмена выбора; Space остаётся взаимодействием с объектом */
  if (!UI.isModal()) {
    if (/^Digit[1-9]$/.test(e.code) && (battle || !UI.isBlocked())) {
      if (!e.repeat) useBattleSlot(+e.code.slice(5) - 1);
      return;
    }
    if (battle) {
      if (e.code === 'Space') { if (!e.repeat) endHeroTurn(); return; }
      if (e.code === 'Escape' && cancelBattleSelection()) return;
    } else if (e.code === 'Escape' && !UI.isBlocked() && cancelBattleSelection()) return;
  }
  /* переключение активного участника группы (config.party.switchKeys): индекс
     клавиши — индекс в составе. Клавиша своего героя центрирует камеру — это
     прежнее поведение F1 для группы из одного человека (см. switchMember) */
  const slot = SWITCH_KEYS.indexOf(e.code);
  if (slot >= 0) { if (!UI.isModal() && !e.repeat) switchMember(slot); return; }
  switch (e.code) {
    case 'Escape': UI.escape(); break;
    case 'KeyC': if (!UI.isModal()) UI.openCodex?.(); break;
    case 'KeyF': if (!UI.isModal()) api.setPhoto(!photoMode); break;
    /* O — тактический вид: сверху, привязку к герою не трогает */
    case 'KeyO': if (!UI.isModal()) tacticalView(); break;
    case 'KeyI': if (!UI.isModal()) UI.toggleInventory(); break;
    case 'KeyJ': if (!UI.isModal()) UI.toggleJournal(); break;
    case 'KeyV': if (!UI.isModal()) { setIso(!isoMode); UI.syncParams(); } break;
    /* Q/E — поворот камеры по азимуту на config.camera.keyRotateDeg; автоповтор
       удержания не копится (одно нажатие — один поворот), доведение плавное */
    case 'KeyQ': if (!UI.isBlocked() && !e.repeat) rotateAzimuth(CM.keyRotateDeg); break;
    case 'KeyE': if (!UI.isBlocked() && !e.repeat) rotateAzimuth(-CM.keyRotateDeg); break;
    /* Space — взаимодействие с ближайшим объектом (прежняя E; страницу не
       прокручивает preventDefault выше). Клик по объекту делает то же. */
    case 'Space': if (!e.repeat) interactNearest(); break;
  }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let downInfo = null;
controls.addEventListener('start', () => { lastInput = performance.now(); });
/* что делает левая кнопка: в игре — поворот камеры, как у средней и правой
   (выбор и ходьба — короткий клик, handleTap на pointerup); в фоторежиме —
   панорама свободной камеры. */
function syncMouseButtons() {
  controls.mouseButtons.LEFT = photoMode ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
}
/* F1 возвращает сопровождение. Камера сама доводит фокус без смены ракурса. */
function centerOnHero() {
  if (!player.ready) return;
  camApi.returnToHero();
  lastInput = performance.now();
}
/* согласование кнопок идёт на перехвате (window, capture): обработчик
   OrbitControls висит на самом холсте и читает mouseButtons уже после нас */
addEventListener('pointerdown', e => {
  if (e.button === 0) syncMouseButtons();
  if (e.button === 1) e.preventDefault();          /* средняя: без автоскролла */
  if (e.target === renderer.domElement && e.pointerType === 'mouse') camApi.interruptOrbit();
}, true);
addEventListener('pointerup', () => syncMouseButtons(), true);
/* колесо — своё, и оно не даёт OrbitControls зумить второй раз: событие
   перехвачено на window в фазе захвата (раньше холста, где висит обработчик
   OrbitControls) и погашено. Наведение на интерфейс колесо не крутит камеру:
   цель события — не холст. */
addEventListener('wheel', e => {
  if (e.target !== renderer.domElement) return;
  e.preventDefault(); e.stopPropagation();
  zoomByWheel(e.deltaY, e.deltaMode, e.clientX, e.clientY);
}, { capture: true, passive: false });
/* клик-движение — только левая кнопка и только коротким кликом без
   протаскивания: протаскивание любой кнопкой вращает камеру */
renderer.domElement.addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) { downInfo = null; return; }
  downInfo = { x: e.clientX, y: e.clientY, t: performance.now(), shift: e.shiftKey };
});
renderer.domElement.addEventListener('pointerup', e => {
  if (!downInfo || !e.isPrimary) return;
  const dx = e.clientX - downInfo.x, dy = e.clientY - downInfo.y, dt = performance.now() - downInfo.t, wasShift = downInfo.shift; downInfo = null;
  if (!wasShift && e.button === 0 && dx * dx + dy * dy < 25 && dt < 350) handleTap(e.clientX, e.clientY);
});
/* бой: наведение даёт прогноз по врагу (не чаще config.combat.forecastMs),
   уход курсора снимает подсветку цели, ПКМ отменяет выбранную способность */
renderer.domElement.addEventListener('pointermove', e => {
  if (!e.isPrimary) return;
  battleHover(e.clientX, e.clientY);
});
renderer.domElement.addEventListener('pointerleave', () => {
  if (!battle) return;
  battleHoverCell = null;
  if (Battle.screen) { Battle.screen.setForecast(null); Battle.screen.setCellTip(null); }
  refreshBattleHighlights();
  battleView.hideTargeting();
});
renderer.domElement.addEventListener('contextmenu', e => {
  /* ПКМ отменяет выбор действия — в бою и вне боя одинаково */
  if (!battle && !battleSelected) return;
  e.preventDefault();
  cancelBattleSelection();
});

/* ── тач-управление ───────────────────────────────────────────────────────
   OrbitControls на тач не реагирует (touches ONE/TWO = null): жесты считает
   движок, иначе один палец крутил бы камеру вместо панорамы. Раскладка:
   тап — ходьба или действие (handleTap по pointerup выше), протаскивание одним
   пальцем — панорама (panByPixels, та же, что WASD: снимает привязку к герою),
   сдвиг двух пальцев вбок — поворот азимута (rotateAzimuth, config.camera.
   touchRotateDegPerPx градусов на пиксель), сближение/раздвиг двух пальцев —
   зум (pinchZoom; границы — minDistance/maxDistance и minZoom/maxZoom из
   config.camera). Двухпальцевый жест отменяет тап: downInfo сбрасывается, и
   ходьба с действием не запускаются. Числа в коде не заводим — все из данных. */
controls.touches = { ONE: null, TWO: null };
const touchMove = { x: 0, y: 0, total: 0, panning: false, two: null };
/* жест двумя пальцами: точка отсчёта — середина между пальцами и расстояние
   между ними; от них считаются поворот (сдвиг середины) и зум (расстояние) */
function twoStart(a, b) {
  camApi.interruptOrbit();
  touchMove.two = {
    x: (a.clientX + b.clientX) / 2,
    dist: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    radius: clamp(controls.getDistance(), CM.minDistance, CM.maxDistance),
    zoom: camera.zoom
  };
  downInfo = null;                    /* жест — не тап: в ходьбу и нажатие не идёт */
}
function pinchZoom(g, dist) {
  camApi.cancelZoom();
  const k = g.dist / Math.max(1, dist);   /* пальцы разошлись — камера ближе */
  if (camera.isOrthographicCamera) {
    camera.zoom = clamp(g.zoom / k, CM.minZoom, CM.maxZoom);
    camera.updateProjectionMatrix();
  } else {
    orbitTo(clamp(g.radius * k, CM.minDistance, CM.maxDistance), clampTilt(90 - controls.getPolarAngle() * 180 / Math.PI));
  }
  lastInput = performance.now();
}
/* мир на пиксель экрана: у перспективы — размер кадра на дистанции облёта
   (fov из настроек), у изометрии — высота кадра на текущем зуме. Своих чисел
   нет: только размеры камеры и окна. */
function pixelToWorld() {
  if (camera.isOrthographicCamera) return (camera.top - camera.bottom) / camera.zoom / innerHeight;
  const d = camera.position.distanceTo(controls.target);
  return 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * d / innerHeight;
}
/* панорама пальцем: кадр идёт за пальцем — сдвигается точка интереса focus,
   наклон и дистанция не меняются (так же работают WASD и джойстик) */
function panByPixels(dx, dy) {
  if (UI.isBlocked()) return;
  const s = pixelToWorld();
  _f.copy(focus).sub(camera.position); _f.y = 0;
  if (_f.lengthSq() < 1e-6) _f.set(0, 0, -1);   /* взгляд строго вниз: «вперёд» — по -Z кадра */
  _f.normalize();
  _r.set(-_f.z, 0, _f.x);
  camBound = false;                   /* как WASD: панорама отвязывает камеру от героя */
  _v.copy(focus).addScaledVector(_r, -dx * s).addScaledVector(_f, dy * s);
  clampToRoom(_v);
  focus.copy(_v);
  syncCameraToFocus();
  lastInput = performance.now();
}
renderer.domElement.addEventListener('touchstart', e => {
  if (e.touches.length >= 2) { twoStart(e.touches[0], e.touches[1]); return; }
  touchMove.two = null;
  const t0 = e.touches[0];
  if (!t0) return;
  touchMove.x = t0.clientX; touchMove.y = t0.clientY;
  touchMove.total = 0; touchMove.panning = false;
});
renderer.domElement.addEventListener('touchmove', e => {
  if (e.touches.length >= 2) {
    const a = e.touches[0], b = e.touches[1];
    if (!touchMove.two) twoStart(a, b);
    const g = touchMove.two;
    const midX = (a.clientX + b.clientX) / 2;
    const dx = midX - g.x; g.x = midX;
    if (dx) rotateAzimuth(dx * CM.touchRotateDegPerPx, true);
    pinchZoom(g, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    return;
  }
  const t0 = e.touches[0];
  if (!t0 || touchMove.two) return;
  const dx = t0.clientX - touchMove.x, dy = t0.clientY - touchMove.y;
  touchMove.x = t0.clientX; touchMove.y = t0.clientY;
  /* панорама включается только после запаса на палец (config.camera.
     touchPanSlopPx): тап не должен двигать камеру */
  if (!touchMove.panning) {
    touchMove.total += Math.abs(dx) + Math.abs(dy);
    if (touchMove.total < CM.touchPanSlopPx) return;
    touchMove.panning = true;
  }
  panByPixels(dx, dy);
});
const touchEnd = e => {
  if (e.touches.length < 2) touchMove.two = null;
  const t0 = e.touches[0];
  if (!t0) { touchMove.panning = false; return; }
  touchMove.x = t0.clientX; touchMove.y = t0.clientY;
  touchMove.total = 0; touchMove.panning = false;
};
renderer.domElement.addEventListener('touchend', touchEnd);
renderer.domElement.addEventListener('touchcancel', touchEnd);

const joyEl = document.getElementById('joy'), knob = document.getElementById('joyKnob');
function joyMove(e) { const r = joyEl.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy), max = 40; if (d > max) { dx *= max / d; dy *= max / d; }
  joy.x = dx / max; joy.y = dy / max; knob.style.transform = `translate(${dx}px,${dy}px)`; }
joyEl.addEventListener('pointerdown', e => { joy.active = true; joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); joyMove(e); });
joyEl.addEventListener('pointermove', e => { if (joy.active && e.pointerId === joy.id) joyMove(e); });
const joyEnd = e => { if (e.pointerId !== joy.id) return; joy.active = false; joy.x = joy.y = 0; knob.style.transform = ''; };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);

/* ── события ядра ── */
/* При нескольких загрузках подряд заканчиваем начатую сборку комнаты и
   ставим героя только по последнему запросу. Пока палуба строится, движение
   и отправка позиции в кооп приостановлены. Высоту всегда задаёт комната. */
async function restoreLocation(request) {
  const busy = !!pendingArrival;
  pendingArrival = request;
  if (busy) return;
  while (pendingArrival) {
    const next = pendingArrival;
    const { roomId, pose } = next;
    try {
      if (roomPlace.location !== roomId) await enterRoom(roomId);
      if (pendingArrival !== next) continue;
      if (roomPlace.location !== roomId) throw new Error('Room unavailable: ' + roomId);
      if (pose && World.nav.locationAt(pose.x, pose.z) === roomId) {
        const point = World.nav.resolve(roomPlace, { x: pose.x, z: pose.z });
        placeHero({ ...roomPlace, ...point, facing: pose.facing });
      } else {
        placeHero(roomPlace);
        if (pose) toast(t('toast.load_room_missing'), 'warn');
      }
    } catch (error) {
      if (pendingArrival !== next) continue;
      console.warn('[save]', error);
      placeHero(roomPlace);
      toast(t('toast.load_room_missing'), 'warn');
    } finally {
      if (pendingArrival === next) pendingArrival = null;
    }
  }
}
Bus.on('loaded', (_, restore) => {
  if (battle) exitBattle();
  lastLocation = null; stopMoving(); Codex.refresh();
  /* восстановление мира по сохранению: диалог не висит, зоны заново
     регистрируются. Закрываем только свой экран: чужой разговор ведёт его
     окно (намерение talkEnd ушло бы ведущему и закрыло его разговор) */
  Dialogue._endLocal();
  for (const tag in cooldowns) delete cooldowns[tag];
  restoreLocation(restore || { roomId: startingPlace.location, pose: startingPlace });
  /* загрузка/новая игра: ОД мира полные, HP целей и кулдауны прошлой сессии
     не переносятся, выбор действия снят — панель перерисовывается под героя */
  peaceAp = BP_AP_MAX;
  peaceApStamp = 0;
  peaceHp.clear();
  peaceCooldowns.clear();
  battleSelected = null;
  /* броня из сохранения или новой игры: облик героя по надетой броне (LOOKS) */
  applyHeroLook(lookOfGear(State.player.gear));
  refreshPeacePanel();
});
Bus.on('items', inv => {
  if (inv.keycard2) grantAccess(2);
  if (inv.keycard3) grantAccess(3);
  /* аптечки в слотах и склад отряда: панель вне боя видит их количество */
  if (!battle) refreshPeacePanel();
});
/* При следующей синхронизации боя writeBackHeroHp прочитает HP этого же
   юнита. Аптечка из рюкзака должна действовать и на него. */
Bus.on('item:heal', hp => {
  if (!battle || battleResult) return;
  const lead = party[0] && battle.unit(party[0].id);
  if (!lead || lead.dead || lead.downed) return;
  lead.hp = Math.min(lead.maxHp, hp);
  refreshBattle();
});
/* Смена снаряжения: Items.equip (src/core.js) шлёт 'gear', и боевые юниты
   получают новое оружие и броню сразу — слот атаки, дальность и прогноз
   пересчитываются, панель перерисовывается. Вне боя та же смена меняет
   слот атаки и дальность мирной панели (refreshPeacePanel). Броня в слоте
   body меняет и облик героя (src/data.js → LOOKS): био-костюм — модель
   soltrans, прочая броня — базовый облик; надет тот же облик — модель не
   пересоздаётся (player.lookId). */
Bus.on('gear', gear => {
  applyHeroLook(lookOfGear(gear || State.player.gear));
  if (!battle) { refreshPeacePanel(); return; }
  refreshBattleLoadout();
  refreshBattle();
});

/* ── API для UI ── */
const api = {
  params, CONFIG, World, Core, Codex, LOCATIONS, SECTORS, HEROES, PROPS,
  get player() { return player; }, get camera() { return camera; }, get photo() { return photoMode; },
  /* состав группы наружу — только чтение: кто в группе и кто активный. Меняет
     активного игрок клавишами config.party.switchKeys, не интерфейс */
  get party() { return party ? party.map(m => ({ id: m.id, active: m.ctl === player })) : []; },
  /* привязка камеры к герою — наружу только чтение: ставит её WASD/F1, а не UI */
  get camBound() { return camBound; },
  controls, renderer, scene, isTouch: matchMedia('(pointer:coarse)').matches,
  setParam(k, v) {
    params[k] = v;
    if (k === 'profile') applyProfile();
    if (k === 'vol') Audio.volume(v);
    if (k === 'hue') document.documentElement.style.setProperty('--mira', v);
    if (k === 'grain') applyPostfx();      /* зерно теперь в кадре рендера, не CSS-слоем */
    if (k === 'map') document.getElementById('minimapWrap').style.display = v ? '' : 'none';
    if (k === 'iso') setIso(v);
    persist();
  },
  setIso,
  setPhoto(on) { photoMode = on; syncMouseButtons();
    if (on) photoExposure = renderer.toneMappingExposure;
    else { worldFrozen = false; player.root.visible = true; if (Number.isFinite(photoExposure)) renderer.toneMappingExposure = photoExposure; photoExposure = null; }
    UI.setPhotoUI(on); },
  photoOption(k, v) { if (k === 'freeze') worldFrozen = v; if (k === 'hide') player.root.visible = !v;
    if (k === 'exposure') renderer.toneMappingExposure = v; if (k === 'fov') { params.fov = v; UI.syncParams(); persist(); } },
  capture() { composer.render(); const a = document.createElement('a'), d = new Date(), p = n => String(n).padStart(2, '0');
    a.download = `r7_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.png`;
    a.href = renderer.domElement.toDataURL('image/png'); a.click(); Audio.play('shutter'); toast(t('toast.capture'), 'ok'); },
  gesture: t => player.gesture(t),
  interactNearest,
  get nearest() { return nearestTag; },
  toggleSprint() { mobileSprint = !mobileSprint; return mobileSprint; },
  setHero(id) { if (!HEROES[id]) return; State.player.hero = id; State.player.attrs = { ...HEROES[id].attrs }; Core.touch(); Codex.refresh(); },
  setNight(on) { State.world.night = on; log('SYS', t(on ? 'log.night_on' : 'log.night_off')); Core.touch(); },
  startAlarm() { if (alarmT > 0) return; alarmT = 6; sirenAcc = 0; Bus.emit('status', 'alarm'); toast(t('toast.alarm'), 'warn'); },
  teleportHome() { if (!pendingArrival) placeHero(startingPlace); },
  audioToggle() { return Audio.toggle(); },
  get audioOn() { return Audio.enabled; },
  exportSave() { const b = new Blob([Save.exportJSON()], { type: 'application/json' }); const a = document.createElement('a');
    a.download = 'r7_save.json'; a.href = URL.createObjectURL(b); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast(t('toast.exported'), 'ok'); },
  /* ── бой: то, что нажимает экран src/ui2/combat.js ── */
  get battle() { return Battle.state; },
  combatSlot(index) { useBattleSlot(index); },
  combatEndTurn() { endHeroTurn(); },
  combatCancel() { cancelBattleSelection(); },
  combatQueueClick(id) { return battleQueueClick(id); },
  combatQueueHover(id) { return battleQueueHover(id); },
  combatQueueInfo(id) { return battleQueueInfo(id); },
  combatResult(action) {
    /* поражение: сначала сохранение (его грузит ядро игры), потом выход из
       боя — иначе экран остался бы поверх загруженного мира */
    if (action === 'load') { Save.load(false); return; }
    /* «Начать заново» после поражения: новый забег с текущего акта. Сначала
       закрываем бой и возвращаем мир к исходному (снова видны добитые в этом
       бою враги), потом Game.newGame — он перезапишет состояние и позовёт
       placeHero через событие 'loaded' */
    if (action === 'restart') {
      exitBattle();
      resetDefeatedEnemies();
      UI.startNew(State.act || 1);
      return;
    }
    exitBattle();
  }
};
Bridge.api = api;

/* ── снятие кадра в dataURL (для проверки сцены вне браузера) ───────────
   renderer.render, не composer.render: кадр идёт без bloom/FXAA — только для
   отладки. Для сверки картинки со сценой годится, цвета и свечение в этом
   кадре не те, что видит игрок. */
function grabFrame() {
  try {
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    let out = document.getElementById('grabOut');
    if (!out) { out = document.createElement('div'); out.id = 'grabOut'; out.style.display = 'none'; document.body.appendChild(out); }
    out.textContent = url;
    document.title = 'grab:' + url.length;
  } catch (e) { document.title = 'grab-error:' + (e && e.message); }
}
/* ── совместная игра (?coop) ──
   Канал, копия партнёра и синхронизация живут в src/engine/coop.js; здесь
   объявляются выходы (нажатие и переход двери для движка) и тик. */
let pressShared = null;
let doorShared = null;
const coopTick = installCoop({
  CONFIG, scene, get player() { return player; },
  getRoomPlace: () => roomPlace,
  getCurrentSpeed: () => currentSpeed,
  params, shortest, World, t, toast, reportActionError,
  Dialogue, Core, Bus, createNetHost, sendMessage, connectRoom, setHostMode, createPartner,
  setPressShared: (fn) => { pressShared = fn; },
  setDoorShared: (fn) => { doorShared = fn; }
});

/* ── отладочный замер (window.__PERF__) ───────────────────────────────────
   Метрики рендера из renderer.info: вызовы отрисовки и треугольники кадра
   (за кадр целиком, вместе с постобработкой — autoReset у renderer выключен
   при его создании), число живых геометрий, текстур и программ. В каждом
   кадре только копятся суммы; средние и чтение памяти — раз в окно замера
   (config.dev.perfWindowMs). На игру замер не влияет: одни чтения чисел.
   window.__PERF__.snapshot() — снимок значений из консоли. */
const PERF_WINDOW_MS = CONFIG.dev && Number.isFinite(CONFIG.dev.perfWindowMs) ? CONFIG.dev.perfWindowMs : 1000;
const PERF = {
  calls: 0, triangles: 0, geometries: 0, textures: 0, programs: 0, fps: 0, frameMs: 0,
  snapshot() {
    return {
      calls: PERF.calls, triangles: PERF.triangles,
      geometries: PERF.geometries, textures: PERF.textures, programs: PERF.programs,
      fps: PERF.fps, frameMs: PERF.frameMs
    };
  }
};
window.__PERF__ = PERF;
let perfLast = 0, perfWin = 0, perfFrames = 0, perfCalls = 0, perfTri = 0;
/* now — время кадра в мс (его получает loop). Первый кадр интервала не имеет и
   только задаёт точку отсчёта. */
function perfTick(now) {
  const ms = perfLast ? now - perfLast : 0;
  perfLast = now;
  if (ms <= 0) return;
  perfWin += ms; perfFrames++;
  perfCalls += renderer.info.render.calls; perfTri += renderer.info.render.triangles;
  if (perfWin < PERF_WINDOW_MS) return;
  PERF.calls = Math.round(perfCalls / perfFrames);
  PERF.triangles = Math.round(perfTri / perfFrames);
  PERF.geometries = renderer.info.memory.geometries;
  PERF.textures = renderer.info.memory.textures;
  PERF.programs = Array.isArray(renderer.info.programs) ? renderer.info.programs.length : 0;
  PERF.fps = Math.round(perfFrames * 1000 / perfWin * 10) / 10;
  PERF.frameMs = Math.round(perfWin / perfFrames * 100) / 100;
  perfWin = 0; perfFrames = 0; perfCalls = 0; perfTri = 0;
}

/* ── цикл ── */
function interactNearest() {
  computeNearest();
  if (nearestTag) interact(nearestTag);
}

let T = 0, lastFrame = 0, frameNo = 0, fpsAcc = 0, fpsFrames = 0, fps = 0;
const DEBUG_FRAMES = (() => { try { const n = new URLSearchParams(location.search).get('frames'); return n ? Math.max(1, parseInt(n, 10)) : 0; } catch (e) { return 0; } })();
let __dbgFrames = 0;

function loop(now = performance.now()) {
  if (GRAB && frameNo === 12) grabFrame();
  if (DEBUG_FRAMES && ++__dbgFrames >= DEBUG_FRAMES) { window.__ECHO_FRAMES_DONE__ = true; return; }
  requestAnimationFrame(loop);
  if (params.fps > 0 && now - lastFrame < 1000 / params.fps) return;
  const dt = Math.min((now - lastFrame) / 1000, .05); lastFrame = now; T += dt;
  fpsAcc += dt; fpsFrames++; if (fpsAcc >= .5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  if (!worldFrozen && !pendingArrival) {
    updateMovement(dt);
    /* в бою активный герой едет узлом к клетке (battleView.updateNodes): темп его
       бега считается по скорости узла, а не по ходьбе по клику */
    const heroBattleSpeed = battleView.heroSpeed(player);
    player.update(dt, {
      t: T,
      speed: heroBattleSpeed === null ? currentSpeed : heroBattleSpeed,
      state: heroBattleSpeed > 0 ? 'run' : moveState,
      anim: params.anim
    });
    /* спутники: шаг за активным и своя анимация на тот же кадр */
    updateParty(dt);
    /* бой: начало по близости врага комнаты (пока боя нет) */
    updateBattle();
    /* модели врагов едут к своим клеткам плавно (lerp по dt) */
    battleView.updateNodes(dt);
    /* полоски и числа HP над юнитами: проекция в экранные px — каждый кадр боя */
    battleView.updateBars(dt);
    /* эффекты выстрела: сроки трассера, вспышки и искр идут по dt */
    battleView.updateFx(dt);
    /* трупы врагов-персонажей: узел оседает на пол по ходу клипа смерти (dt) */
    battleView.updateDying(dt);
    if (coopTick) coopTick(dt);
    for (const k in cooldowns) if (cooldowns[k] > 0) cooldowns[k] -= dt;
    if (alarmT > 0) { alarmT -= dt; sirenAcc += dt;
      if (sirenAcc > .45) { sirenAcc = 0; sirenHi = !sirenHi; Audio.tone(sirenHi ? 660 : 520, .4, .07, 'square'); }
      if (alarmT <= 0) { Bus.emit('status', 'online'); toast(t('toast.alarm_off'), 'ok'); } }
    World.update(dt);
    bloomPass.strength = params.bloom;
    scene.fog.density = params.fog;
  }
  /* боевая панель вне боя: видна всегда после загрузки мира, ОД и кулдауны
     способностей идут по dt (в бою экраном владеет refreshBattle). Вне
     worldFrozen: панель гаснет и в фоторежиме с заморозкой мира */
  updatePeace(dt);
  computeNearest();
  updateCamera(dt);
  const interval = frameNo++ % gfx.every === 0;
  const deck = World.deckReflection;
  if (deck && renderer.shadowMap.enabled) {
    if (deck.shadowDirty || (interval && deck.shadowDue(now, party))) {
      renderer.shadowMap.needsUpdate = true;
      deck.shadowDirty = false;
    }
  } else if (interval) renderer.shadowMap.needsUpdate = true;
  /* зерно постобработки живёт по времени кадра: шум пересобирается каждый кадр */
  gradeU.time.value = T;
  renderer.info.reset();          /* свой сброс: info.render считает кадр целиком */
  deck?.update(renderer, camera, params.profile, party, now);
  camApi.outputPass.enabled = !deck || renderer.toneMapping !== THREE.ACESFilmicToneMapping ||
    renderer.outputColorSpace !== THREE.SRGBColorSpace;
  composer.render();
  perfTick(now);                  /* замер — после отрисовки, до конца кадра */
  updateFocusRing();
  updateMarker();
  try {
    UI.tick(dt, { fps, speed: currentSpeed, moveState, sprinting, nearest: nearestTag, camera, controls, params, world: World, player });
  } catch (e) {
    if (!window.__uiTickErr) { window.__uiTickErr = true; console.error('[ui.tick] отключён до перезагрузки:', e); }
  }
}

/* ── ?dev: правка данных мира без перезагрузки страницы ──────────────────
   Флаг ?dev=1 включает канал правок (src/net.js: connectDev). Сервер
   (serve.py) следит за assets/data и присылает в /__ws
   { type:'changed', path }; путь — от assets/data. Что делает правка:
   - world/<module>.json — кеш модуля сбрасывается (loader.invalidateModule),
     текущая комната пересобирается (world/reloadRoom): стены, пол, объекты,
     свет и переходы;
   - world/links.json — переходы станции читаются заново (loader.reloadLinks),
     комната пересобирается: двери в кадре получают новые переходы;
   - dialogs.json и quests.json — перечитывается таблица (games.js);
   - lang/ru/*.json — перечитывается словарь (i18n.js) целиком, подписи объектов в PROPS
     собираются заново;
   - props-library.json — перечитываются определения объектов (builder.js),
     комната пересобирается;
   - npcs.json — персонажи комнаты собираются из src/data.js (CHARACTERS),
     сам файл читает только редактор уровней, поэтому комната пересобирается.
   Позиция героя не теряется: x, z, поворот и палуба (y) запоминаются до
   разбора комнаты и ставятся обратно после сборки; камеру не сбрасывает
   сам reloadRoom. Правки, пришедшие пачкой (редактор пишет модуль и
   links.json разом), ждут паузу dev.debounceMs и разбираются по одной:
   две пересборки комнаты не идут внахлёст.
   Без ?dev канал не открывается, и ничего из этого не работает. */
/* поза героя, которую разбор комнаты не должен сбросить */
function keepHero() {
  return {
    x: player.root.position.x,
    y: player.root.position.y,       /* палуба: y — её уровень в мире */
    z: player.root.position.z,
    facing: player.root.rotation.y,
    location: State.player.location || (roomPlace && roomPlace.location) || null
  };
}

/* вернуть героя на место и в состояние, из которого его сняли */
function putHero(keep) {
  player.root.position.set(keep.x, keep.y, keep.z);
  facing = keep.facing;
  player.root.rotation.y = keep.facing;
  State.player.pos.x = keep.x;
  State.player.pos.z = keep.z;
  State.player.facing = keep.facing;
  if (keep.location) State.player.location = keep.location;
  if (roomPlace) {
    roomPlace.x = keep.x;
    roomPlace.z = keep.z;
    roomPlace.y = keep.y;
    roomPlace.facing = keep.facing;
    if (keep.location) roomPlace.location = keep.location;
  }
  /* стены пересобраны: габариты стен для видимости считаются заново */
  wallRects = null;
}

/* пересборка комнаты в кадре: героя снять до, поставить после */
async function rebuildDevRoom() {
  const keep = keepHero();
  stopMoving();        /* путь вёл по прежним стенам: он не переносится */
  try {
    await reloadRoom();
    applyShadowCap(gfx.shadow);   /* комната пересобрана: карта теней снова с пределом профиля */
  } finally {
    putHero(keep);
  }
}

/* ── ?dev: правка данных мира без перезагрузки страницы ──────────────────
   Очередь, разбор и перезагрузка подсистем живут в src/engine/dev.js;
   здесь только зависимости и подключение канала. */
const devChannel = createDevChannel({
  debounceMs: CONFIG.dev && Number.isFinite(CONFIG.dev.debounceMs) ? CONFIG.dev.debounceMs : 0,
  reload: {
    links: reloadLinks, module: invalidateModule, dialogues: reloadDialogues,
    quests: reloadQuests, dictionary: reloadDictionary, labels: refreshLabels,
    library: reloadLibraryDefinitions, ruParts: RU_PARTS
  },
  rebuildRoom: rebuildDevRoom,
  notify: (file) => toast(t('toast.dev_reloaded', { file }), 'ok')
});
if (DEV) connectDev(devChannel.changed);

/* ── старт ── */
applyProfile();
document.getElementById('minimapWrap').style.display = params.map ? '' : 'none';
if (matchMedia('(pointer:coarse)').matches) document.body.classList.add('touch');
Codex.init();
UI.init(api);
  /* ?play=1 — отладочный запуск сразу в игру: входной диалог акта на нём не
     открывается, иначе он вешает управление (сам диалог остаётся в данных).
     Ждём готовности героя, а не таймер: секунды не связаны с загрузкой модели,
     и старт по setTimeout мог уйти до сборки. Готовность — player.ready
     (его ставит loadFBXCharacter в src/world/player.js) и колбэк onReady
     при createPlayer выше: уже готов — старт сразу, нет — флаг ждёт onReady. */
  function playWhenReady() {
    if (player.ready) { UI.startNew(1, { intro: false }); return; }
    playPending = true;                       /* запустит onReady героя */
  }
  /* отладка: ?open=term|codex|inv|journal|dialogue — открыть экран после загрузки */
  try {
    const devOpen = new URLSearchParams(location.search).get('open');
    if (GRAB) setTimeout(() => grabFrame(), 4200);
    if (new URLSearchParams(location.search).get('play')) playWhenReady();
    if (devOpen) setTimeout(() => {
      document.getElementById('boot')?.classList.add('done');
      UI.startNew();
      if (devOpen === 'term') UI.openTerminal('paneCodex');
      else if (devOpen === 'codex') UI.openCodex();
      else if (devOpen === 'inv') UI.toggleInventory();
      else if (devOpen === 'journal') UI.toggleJournal();
      else if (devOpen === 'grow') { UI.toggleInventory(); UI.setInvTab?.('grow'); }
      else if (devOpen === 'pause') Bridge.shell?.pause();
      else if (devOpen === 'settings') Bridge.shell?.settings();
      else if (devOpen === 'dialogue') Dialogue.start('cross.hub');
    }, 1500);
  } catch (e) {}
/* герой появляется в собранной комнате (?room=, src/world/index.js): камеру
   уже поставил aimCamera комнаты, поэтому здесь её не двигаем */
/* Меню читает только Save.info(). Слот применяет действие «Продолжить»
   через Game.continueGame(), а ?play и ?open запускают новую игру. */
placeHero(roomPlace);
loop();

/* отладочная точка боя: только для проверок из tools/shot.py — в консоли window.__BATTLE__ */
window.__BATTLE__ = Battle;
/* отладка: сцена и узлы с оружием — нужна для подгонки винтовки в руке */
window.__SCENE__ = scene;
window.__WORLD__ = World;
window.__CAMERA__ = camera;

/* ══════════════════════════════════════════════════════════════════════════
   src/engine.js · ЛОР-РЕДАКЦИЯ · часть 2/3
   Рендер, камеры, ввод, движение по графу помещений, двери с допуском,
   взаимодействия по данным PROPS, мост в кодекс.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { CONFIG, CHARACTERS, LOOKS, PROPS, LOCATIONS, SECTORS, HEROES, ITEMS, TERMINAL_CHECKS, ACTS, refreshLabels } from './data.js';
import { t, reloadDictionary } from './i18n.js';
import { reloadDialogues, reloadQuests } from './games.js';
import Core, { Bus, State, Store, Game, Games, Dialogue, Quests, Items, Progress, Save, Combat, log, toast, sfx, setHostMode } from './core.js';
import { createNetHost } from './core/host.js';
import { createPlayer, createPartner } from './world/player.js';
/* рендер мира — комната из src/world: единственный рендер, флага нет */
import { World, mountWorldNew, triggerTransition, reloadRoom } from './world/index.js';
/* отражения сцены: своё процедурное окружение из lighting.json → environment
   (вместо белой студии RoomEnvironment); при смене комнаты ставится заново */
import { applyEnvironment, ensureEnvironment, HAS_ENV_CONFIG } from './world/environment.js';
/* предел карты теней из профиля графики — та же формула минимума, по которой
   свет комнаты берёт размер из lighting.json (см. applyShadowCap) */
import { shadowMapLimit } from './world/lighting3.js';
/* данные мира (?dev): сброс кеша модуля и перечитывание библиотеки объектов */
import { invalidateModule, reloadLinks } from './world/loader.js';
import { reloadLibraryDefinitions } from './world/builder.js';
/* единственный слой интерфейса (меню, кодекс, HUD, окна, пауза, настройки) */
import { Codex, Facts, UI, Bridge } from './ui2/index.js';
/* боевое ядро и правило доступности слота — одно на экран и на клавиши:
   иначе клавиша 5 запускала бы то, что кнопка показывает серой */
import { createBattle } from './combat/index.js';
import { slotReason } from './ui2/combat.js';
/* канал комнаты (?coop): WebSocket /__ws, второй герой приходит по сети.
   Канал правок (?dev) — тот же адрес, отдельное соединение: connectDev */
import { connectRoom, sendMessage, connectDev } from './net.js';

window.__ECHO_BOOT__ = true;
const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
/* камера: все числа — в config.camera. minPolarDeg/maxPolarDeg — угол камеры
   к горизонту, а OrbitControls считает полярный угол phi от вертикали,
   поэтому phi = 90° − угол (toHorizon). */
const CM = CONFIG.camera;
const toHorizon = deg => THREE.MathUtils.degToRad(90 - deg);
/* маркер клика по полу: все числа — config.marker */
const MK = CONFIG.marker;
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
let gfx = CONFIG.graphics[params.profile] || CONFIG.graphics.opt;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => Store.set(CONFIG.settingsKey, JSON.stringify({ params, collapsed: document.body.classList.contains('set-hidden') })), 300); };

const mount = document.getElementById('stage');
let renderer;
const GRAB = (() => { try { return new URLSearchParams(location.search).has('grab'); } catch (e) { return false; } })();
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: GRAB }); }
catch (e) { document.getElementById('bootMsg').textContent = 'WebGL недоступен.'; document.getElementById('bootMsg').classList.add('err'); throw e; }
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
const perspCam = new THREE.PerspectiveCamera(params.fov, innerWidth / innerHeight, .1, 700);
const isoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 700);
let camera = perspCam, isoMode = false;
/* Окружение сцены — своё, процедурное: тёмная серо-синяя база, широкий
   янтарный источник сверху-сбоку, холодный блик с противоположной стороны,
   полоса у горизонта (всё — lighting.json → environment). Раньше здесь стоял
   RoomEnvironment: белая студия, и металл отражал белое ничто. Карту строит
   src/world/environment.js и прогоняет через PMREM — точка та же, что была
   у студии, прочий код о смене не знает. */
applyEnvironment(scene, renderer);
if (!HAS_ENV_CONFIG) console.warn('[engine] в lighting.json нет раздела environment — отражения по запасным значениям');

/* Камера как в DOS2/BG3: сама не вращается никогда (autoRotate не включается),
   поворот — левая, средняя или правая кнопка (зажать и вести мышь), панорама —
   WASD и джойстик. Клавиши поворота — Q/E (config.camera.keyRotateDeg).
   Левая кнопка поворачивает камеру всегда, как и остальные две: выбор и ходьба
   идут не от кнопки, а от короткого клика без протаскивания (handleTap). */
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = CM.dampingFactor > 0; controls.dampingFactor = CM.dampingFactor;
controls.enablePan = true;
controls.rotateSpeed = CM.rotateSpeed; controls.zoomSpeed = CM.zoomSpeed; controls.panSpeed = CM.panSpeed;
controls.minDistance = CM.minDistance; controls.maxDistance = CM.maxDistance;
controls.minZoom = CM.minZoom; controls.maxZoom = CM.maxZoom;
controls.minPolarAngle = toHorizon(CM.maxPolarDeg); controls.maxPolarAngle = toHorizon(CM.minPolarDeg);
controls.autoRotate = false; controls.autoRotateSpeed = 0;
/* left, middle, right — поворот вокруг цели (все три кнопки вращают камеру);
   панорама — WASD и джойстик.
   Колесо облёт не трогает: дистанцию и наклон считает своё колесо (zoomByWheel). */
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };

/* ── постобработка: цвет и «плёнка» ─────────────────────────────────────────
   Порядок проходов: RenderPass → UnrealBloom → ColorGrade → OutputPass → FXAA.
   ColorGrade читает ЛИНЕЙНЫЕ HDR-значения (до компрессии): ACES и перевод в sRGB
   делает OutputPass ниже, поэтому виньетка, зерно и баланс работают по сцене
   «как есть». Виньетка и зерно раньше были CSS-слоем поверх канваса
   (.fx-vignette / .fx-grain) — он снят вместе с разметкой, эффект ровно один.
   Ни одного числа у шейдера нет: uniform'ы ставит applyPostfx() из
   config.graphics.postfx (vignette, grain, lift, gain, saturation). 0 и 1 в
   запасных значениях — нейтраль (эффект просто выключен), а не настройка.
   Что делает шейдер, по порядку:
   - lift поднимает тени (синий выше красного — холод), gain тянет светлое в
     тепло; множитель (1 − col) держит подъём только в тенях;
   - насыщенность по Rec.709 в линейном пространстве;
   - виньетка: радиус в долях кадра (середина края — 1, угол — 1.41), поэтому на
     любой пропорции окна края темнеют одинаково;
   - зерно: пиксельный шум, пересобирается по времени (uniform time ставит цикл).
     Модуляция ОТНОСИТЕЛЬНАЯ (×, не +): «плёнка» не задирает чёрное и не выбивает
     светлое, а сила одна на весь диапазон яркости.
   Комментарии внутри GLSL — только латиницей: исходник шейдера компилятор драйвера
   разбирает сам, и не-ASCII в нём — риск, а не экономия. */
const ColorGradeShader = {
  name: 'ColorGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    vignette: { value: 0 },
    grain: { value: 0 },
    lift: { value: new THREE.Vector3() },
    gain: { value: new THREE.Vector3(1, 1, 1) },
    saturation: { value: 1 },
    resolution: { value: new THREE.Vector2(1, 1) },
    time: { value: 0 }
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float vignette;
    uniform float grain;
    uniform vec3 lift;
    uniform vec3 gain;
    uniform float saturation;
    uniform vec2 resolution;
    uniform float time;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      /* lift raises shadows, gain scales highlights: (1 - col) keeps lift in shadows */
      col += lift * (1.0 - clamp(col, 0.0, 1.0));
      col *= gain;
      /* saturation by Rec.709 luma, still linear */
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, saturation);
      /* vignette: radius 1 at edge midpoints, 1.41 at corners (aspect independent) */
      float r = length(vUv - 0.5) * 2.0;
      col *= 1.0 - vignette * smoothstep(0.75, 1.35, r);
      /* grain: per-pixel noise, relative modulation so it scales with brightness */
      col *= 1.0 + (hash(floor(vUv * resolution) + time * 61.0) - 0.5) * grain;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`
};
/* bloom: сила — params.bloom (ползунок из config.defaults.bloom), радиус и порог —
   config.graphics.postfx.bloom. Дешевизна по профилю — graphics.<профиль>.bloom
   (доля разрешения прохода, 0 — bloom выключен совсем): телефония уже учтена. */
const BLOOM_CFG = FX_CFG.bloom || {};
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera); composer.addPass(renderPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), params.bloom,
  Number.isFinite(BLOOM_CFG.radius) ? BLOOM_CFG.radius : .5,
  Number.isFinite(BLOOM_CFG.threshold) ? BLOOM_CFG.threshold : .82); composer.addPass(bloomPass);
const gradePass = new ShaderPass(ColorGradeShader); composer.addPass(gradePass);
composer.addPass(new OutputPass());
const fxaaPass = new ShaderPass(FXAAShader); composer.addPass(fxaaPass);
const gradeU = gradePass.uniforms;
/* uniform'ы виньетки, зерна и баланса — только отсюда: значения приходят из
   config.graphics.postfx, в коде их нет. Зерно гасит ещё и ползунок «grain»
   (params.grain): в конфиге сила, в настройках — вкл/выкл. */
const numOr = (v, d) => (Number.isFinite(v) ? v : d);
function applyPostfx() {
  const lift = FX_CFG.lift || {}, gain = FX_CFG.gain || {};
  gradeU.vignette.value = numOr(FX_CFG.vignette, 0);
  gradeU.grain.value = params.grain ? numOr(FX_CFG.grain, 0) : 0;
  gradeU.lift.value.set(numOr(lift.r, 0), numOr(lift.g, 0), numOr(lift.b, 0));
  gradeU.gain.value.set(numOr(gain.r, 1), numOr(gain.g, 1), numOr(gain.b, 1));
  gradeU.saturation.value = numOr(FX_CFG.saturation, 1);
}
applyPostfx();

function onResize() {
  const a = innerWidth / innerHeight;
  perspCam.aspect = a; perspCam.updateProjectionMatrix();
  /* изометрия: высота кадра — M.isoHeight метров (данные), ширина следует за пропорцией окна */
  const h = M.isoHeight; isoCam.left = -h * a / 2; isoCam.right = h * a / 2; isoCam.top = h / 2; isoCam.bottom = -h / 2; isoCam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  const pr = renderer.getPixelRatio();
  if (bloomPass.enabled) bloomPass.setSize(innerWidth * pr * gfx.bloom, innerHeight * pr * gfx.bloom);
  fxaaPass.material.uniforms.resolution.value.set(1 / (innerWidth * pr), 1 / (innerHeight * pr));
  /* разрешение для зерна: размер «плёнки» задан в пикселях кадра, а не в долях uv */
  gradeU.resolution.value.set(innerWidth * pr, innerHeight * pr);
}
addEventListener('resize', onResize);

/* комната в кадре — своя (?room=<id>), а не всегда loc_main. Поэтому
   точка появления героя берётся по комнате, а не из координат loc_main: у своей
   комнаты (config.player.spawn.location) — поза из config.json, у прочих — их
   spawn из room.json (иначе центр rect). roomPlace обновляет onEnterRoom. */
let roomPlace = null;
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
  /* окружение сцены — как и карта теней: при смене комнаты ставится заново.
     Карта не пересобирается (она одна на сцену), но сборка комнаты могла
     сбросить scene.environment — без этого металл новой комнаты потух бы */
  ensureEnvironment(scene);
  roomPlace = {
    x: spawn.x, z: spawn.z,
    /* y приходит от мира: комната палубы −1 стоит ниже, герой — на её полу */
    y: Number.isFinite(spawn.y) ? spawn.y : 0,
    facing: Number.isFinite(spawn.facing) ? spawn.facing : 0,
    location: room && typeof room.id === 'string' ? room.id : (roomPlace && roomPlace.location) || null
  };
  placeHero(roomPlace);
  wallRects = null;   /* стены прошлой комнаты больше не считаются видимостью */
  stopMoving();
}
/* мир собирается всегда: другого рендера нет. Модуль комнаты читается лениво,
   поэтому монтирование асинхронно — движок ждёт готовую комнату (top-level
   await в модуле) и стартует уже внутри неё */
const mounted = await mountWorldNew(scene, renderer, camera, controls, { onEnterRoom });
roomPlace = placeForRoom(mounted.room, mounted.spawn);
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

let currentSpeed = 0, moveState = 'idle', facing = 0, stepAcc = 0;
let path = [], pending = null, moveTarget = null, sprinting = false, mobileSprint = false;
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
const _focusDelta = new THREE.Vector3();
/* подсветка объекта, с которым можно взаимодействовать */
const focusRing = new THREE.Mesh(
  new THREE.RingGeometry(.5, .68, 40),
  new THREE.MeshBasicMaterial({ color: 0xffb457, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false })
);
focusRing.rotation.x = -Math.PI / 2; focusRing.visible = false; scene.add(focusRing);
function updateFocusRing() {
  const o = nearestTag && World.interactives[nearestTag];
  if (!o) { focusRing.visible = false; return; }
  /* кольцо — по мировому уровню узла: в комнате палубы −1 объект стоит ниже,
     и кольцо на y = 0 висело бы над его палубой */
  o.getWorldPosition(_v);
  focusRing.position.set(_v.x, _v.y + .04, _v.z);
  focusRing.visible = true;
  focusRing.material.opacity = .55 + Math.sin(performance.now() * .006) * .28;
}

/* ── маркер клика по полу ─────────────────────────────────────────────────
   Кольцо на точке, куда идёт герой. Создаётся ОДИН раз и переиспользуется:
   на каждый клик не рождается ни геометрия, ни материал. Живёт в корне сцены,
   а не в группе комнаты, — смена комнаты его не уносит. Числа — config.marker. */
const clickMarker = new THREE.Mesh(
  new THREE.RingGeometry(MK.radius - MK.thickness / 2, MK.radius + MK.thickness / 2, MK.segments),
  new THREE.MeshBasicMaterial({
    color: new THREE.Color(MK.color), transparent: true, opacity: MK.opacity,
    side: THREE.DoubleSide, depthWrite: false
  })
);
clickMarker.rotation.x = -Math.PI / 2; clickMarker.visible = false;
clickMarker.renderOrder = 2;   /* поверх пола: кольцо лежит на палубе, а не тонет в ней */
scene.add(clickMarker);
function showMarker(p) {
  clickMarker.position.set(p.x, (Number.isFinite(p.y) ? p.y : 0) + MK.lift, p.z);
  clickMarker.visible = true;
}
function hideMarker() { clickMarker.visible = false; }
/* пульс — по времени кадра (T, сумма dt), а не по номеру кадра: частота на
   разных мониторах одна. Масштаб и прозрачность берутся из config.marker. */
function updateMarker() {
  if (!clickMarker.visible || !MK.pulse) return;
  const k = 1 + Math.sin(T * MK.pulseSpeed) * MK.pulseScale;
  clickMarker.scale.setScalar(k);
  clickMarker.material.opacity = MK.opacity / k;
}
let alarmT = 0, sirenAcc = 0, sirenHi = false, lastInput = performance.now();
let energyAcc = 0, lastLocation = null, deniedDoor = null;
const cooldowns = {};
const keys = new Set(); const key = c => keys.has(c);
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _dir = new THREE.Vector3(), _v = new THREE.Vector3(), _prev = new THREE.Vector3();
const _sph = new THREE.Spherical(), _off = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);   /* ось облёта камеры по азимуту */
const shortest = a => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;

/* ── звук ── */
const Audio = {
  ctx: null, master: null, ready: false, enabled: true, noise: null,
  init() {
    if (this.ready) return;
    try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); } catch (e) { return; }
    const c = this.ctx; this.master = c.createGain(); this.master.gain.value = this.enabled ? .5 * params.vol : 0; this.master.connect(c.destination);
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = nb;
    const amb = c.createGain(); amb.gain.value = .05; amb.connect(this.master);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 210; lp.connect(amb);
    for (const f of [50, 56.5]) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.value = .5; o.connect(g); g.connect(lp); o.start(); }
    const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = .6;
    const ng = c.createGain(); ng.gain.value = .013; ns.connect(bp); bp.connect(ng); ng.connect(this.master); ns.start();
    this.ready = true;
  },
  toggle() { this.enabled = !this.enabled; if (this.enabled) { this.init(); this.ctx?.resume(); }
    if (this.master) this.master.gain.linearRampToValueAtTime(this.enabled ? .5 * params.vol : 0, this.ctx.currentTime + .15); return this.enabled; },
  volume(v) { if (this.master && this.enabled) this.master.gain.linearRampToValueAtTime(.5 * v, this.ctx.currentTime + .1); },
  burst(f, dur, gain, type = 'bandpass') { if (!this.ready || !this.enabled) return; const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
    s.connect(fl); fl.connect(g); g.connect(this.master); s.start(); s.stop(c.currentTime + dur + .02); },
  tone(f, dur, gain, type = 'sine', delay = 0) { if (!this.ready || !this.enabled) return; const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + .02); },
  play(n) { switch (n) {
    case 'step': this.burst(330, .09, .18); break;
    case 'beep': this.tone(920, .06, .08); break;
    case 'blip': this.tone(1500, .025, .04, 'square'); break;
    case 'chord': this.tone(523.25, .5, .09); this.tone(783.99, .6, .08, 'sine', .09); break;
    case 'arpeggio': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, .4, .08, 'sine', i * .11)); break;
    case 'whoosh': this.burst(600, .6, .16, 'lowpass'); break;
    case 'shutter': this.burst(2400, .06, .18, 'highpass'); break;
    case 'hit': this.burst(180, .12, .22, 'lowpass'); this.tone(110, .1, .1, 'square'); break;
    /* бой: выстрел — щелчок + короткий тон; промах — whoosh и тон вниз;
       крит — выше тоном; падение/смерть — низкий тон вниз + burst */
    case 'shot': this.burst(1500, .08, .2, 'highpass'); this.tone(220, .07, .09, 'square'); break;
    case 'miss': this.burst(620, .12, .08, 'bandpass'); this.tone(520, .07, .05); this.tone(330, .12, .05, 'sine', .06); break;
    case 'crit': this.burst(2400, .1, .26, 'highpass'); this.tone(660, .1, .14, 'square'); this.tone(990, .12, .1, 'square', .05); break;
    case 'death': this.tone(280, .16, .12, 'sawtooth'); this.tone(110, .42, .14, 'sawtooth', .12); this.burst(220, .32, .18, 'lowpass'); break;
    case 'siren': this.tone(660, .4, .07, 'square'); break;
    case 'charge': this.tone(220, .5, .08, 'sawtooth'); this.tone(880, .5, .06, 'sine', .2); break;
    case 'deny': this.tone(180, .18, .1, 'square'); break;
    default: this.tone(880, .05, .06);
  } }
};
Bus.on('sfx', n => Audio.play(n));
let unlocked = false;
const unlock = () => { if (unlocked) return; unlocked = true; if (Audio.enabled) { Audio.init(); Audio.ctx?.resume(); } };
addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
document.addEventListener('visibilitychange', () => { if (!Audio.ctx) return; document.hidden ? Audio.ctx.suspend() : Audio.enabled && Audio.ctx.resume(); });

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
function setIso(on) {
  isoMode = on; params.iso = on;
  if (on) {
    isoCam.position.copy(controls.target).add(new THREE.Vector3(CM.aimOffset.x, CM.aimOffset.y, CM.aimOffset.z));
    isoCam.zoom = CM.aimZoom; isoCam.updateProjectionMatrix();
    camera = isoCam; controls.object = isoCam;
    /* как в DOS2: изометрия по проекции, но камеру можно крутить и приближать.
       Пределы (зум, наклон) у обеих камер одни — из config.camera. */
  } else {
    camera = perspCam; controls.object = perspCam;
  }
  renderPass.camera = camera; controls.update(); onResize(); persist();
}
/* ── панорама камеры клавишами ───────────────────────────────────────────
   WASD (и джойстик на тач-экране) СМЕЩАЮТ камеру по полу — не вращают её:
   герой клавишами не управляется, он ходит по клику (handleTap → routeTo → path).
   Сдвигается точка интереса focus; syncCameraToFocus переносит её же смещением
   саму камеру, поэтому наклон и дистанция облёта не меняются. Направление — от
   текущего поворота камеры: вперёд — проекция взгляда на пол, влево/вправо —
   перпендикуляр. Скорость — config.camera.keyPanSpeed, м/с, умножается на dt.
   Первое же нажатие снимает привязку к герою (camBound = false): панорама — это
   намерение смотреть не на героя, и focus за ним больше не тянется. */
function panCamera(dt) {
  if (photoMode) return;
  /* бой запирает мир (UI.isBlocked: экран боя), но не камеру: WASD в бою
     двигают focus так же, как в мире. Панораму в бою снимают только окна
     поверх него — меню, кодекс, сумка (UI.isModal) */
  if (UI.isBlocked() && !(battle && !UI.isModal())) return;
  let ix = (key('KeyD') || key('ArrowRight') ? 1 : 0) - (key('KeyA') || key('ArrowLeft') ? 1 : 0);
  let iz = (key('KeyW') || key('ArrowUp') ? 1 : 0) - (key('KeyS') || key('ArrowDown') ? 1 : 0);
  if (joy.active && (Math.abs(joy.x) > .15 || Math.abs(joy.y) > .15)) { ix = joy.x; iz = -joy.y; }
  if (!ix && !iz) return;
  camBound = false;              /* сдвиг WASD/джойстиком отвязывает камеру от героя */
  _f.copy(focus).sub(camera.position); _f.y = 0;
  if (_f.lengthSq() < 1e-6) _f.set(0, 0, -1);   /* взгляд строго вниз: «вперёд» — по -Z кадра */
  _f.normalize();
  _r.set(-_f.z, 0, _f.x);
  _dir.copy(_f).multiplyScalar(iz).addScaledVector(_r, ix);
  if (_dir.lengthSq() > 1) _dir.normalize();
  _dir.multiplyScalar(CM.keyPanSpeed * dt);
  _v.copy(focus).add(_dir);
  clampToRoom(_v);
  focus.copy(_v);
  lastInput = performance.now();
}
/* камера = focus + её смещение: смещение — это camera.position − controls.target,
   оно не трогается, поэтому сдвиг focus переносит камеру параллельно (наклон,
   дистанция и поворот те же). controls.target — только зеркало focus, облёт и
   колесо считает OrbitControls от него. */
function syncCameraToFocus() {
  _focusDelta.copy(focus).sub(controls.target);
  if (_focusDelta.lengthSq() > 1e-10) camera.position.add(_focusDelta);
  controls.target.copy(focus);
}
/* поставить камеру вокруг цели на дистанции radius и наклоне tiltDeg (угол к
   горизонту, как minPolarDeg/maxPolarDeg): азимут берётся текущий, чтобы облёт
   вокруг цели не сбивался. Дистанция для ортокамеры не предел, а положение:
   её «приближение» — camera.zoom, поэтому радиус ей просто переносится. */
function orbitTo(radius, tiltDeg) {
  _off.copy(camera.position).sub(controls.target);
  const theta = _off.lengthSq() > 1e-8 ? Math.atan2(_off.x, _off.z) : 0;
  _sph.set(radius, toHorizon(tiltDeg), theta);
  _off.setFromSpherical(_sph);
  camera.position.copy(controls.target).add(_off);
  controls.update();
}
/* наклон для «приближения» t (0 — ближе всего, 1 — дальше всего): ближе — угол
   круче (tiltMax = maxPolarDeg, 90° — сверху), дальше — положе (minPolarDeg). */
function tiltForT(t) {
  return CM.maxPolarDeg - clamp(t, 0, 1) * (CM.maxPolarDeg - CM.minPolarDeg);
}
/* Ограничение наклона при зуме: приближение меняет только масштаб, наклон
   остаётся тот, который игрок сам выставил вращением. Раньше колесо насильно
   вело камеру к 90° (вид сверху) — это и ломало зум.
   Имя — clampTilt, а не tiltForZoom: функция не зумит, а только зажимает
   текущий наклон в границы minPolarDeg…maxPolarDeg. */
function clampTilt(prevTilt) {
  return clamp(prevTilt, CM.minPolarDeg, CM.maxPolarDeg);
}
/* ── поворот камеры по азимуту ────────────────────────────────────────────
   Облёт вокруг цели по горизонтали: смещение camera.position − controls.target
   поворачивается вокруг вертикали, наклон и дистанция не меняются. Работает и
   для перспективы, и для изометрии. Так вращают камеру Q/E (config.camera.
   keyRotateDeg за нажатие) и сдвиг двух пальцев на тач-экране (config.camera.
   touchRotateDegPerPx, градусов на пиксель). Положительный угол — против
   часовой стрелки сверху: Q ведёт взгляд влево, E — вправо.
   Накопленный остаток выбирается долей за кадр (config.camera.keyRotateSpeed,
   1/с) — доведение плавное и не зависит от частоты кадров. */
let azimLeft = 0;
function rotateAzimuth(deg) {
  if (!deg) return;
  azimLeft += THREE.MathUtils.degToRad(deg);
  lastInput = performance.now();
}
function applyAzimuth(dt) {
  if (!azimLeft) return;
  const step = azimLeft * Math.min(1, dt * CM.keyRotateSpeed);
  azimLeft = Math.abs(azimLeft - step) < 1e-4 ? 0 : azimLeft - step;
  _off.copy(camera.position).sub(controls.target);
  if (_off.lengthSq() < 1e-8) return;
  _off.applyAxisAngle(UP, step);
  camera.position.copy(controls.target).add(_off);
  controls.update();
}
/* ── колесо: зум и наклон разом ───────────────────────────────────────────
   Одно колесо меняет и дистанцию, и наклон: ближе — круче, дальше — положе.
   Границы — config.camera: minDistance/maxDistance и minPolarDeg/maxPolarDeg
   (углы к горизонту, 15°…90°). У ортокамеры дистанции нет: её зум — camera.zoom,
   и наклон считается по нему же. Дальность «от себя» — deltaY > 0.
   Событие колеса перехвачено до холста (см. wheel ниже), поэтому OrbitControls
   своего зума не делает: дистанция не меняется дважды. */
function zoomByWheel(deltaY) {
  const dir = Math.sign(deltaY); if (!dir) return;
  const f = Math.exp(dir * CM.wheelStep);            /* множитель за один щелчок */
  let t, radius = clamp(controls.getDistance(), CM.minDistance, CM.maxDistance);
  if (camera.isOrthographicCamera) {
    camera.zoom = clamp(camera.zoom / f, CM.minZoom, CM.maxZoom);
    camera.updateProjectionMatrix();
    t = (CM.maxZoom - camera.zoom) / (CM.maxZoom - CM.minZoom);
  } else {
    const span = CM.maxDistance - CM.minDistance;
    radius = clamp(radius * f, CM.minDistance, CM.maxDistance);
    t = span > 0 ? (radius - CM.minDistance) / span : 0;
  }
  const horiz = 90 - (controls.getPolarAngle() * 180 / Math.PI);
  orbitTo(radius, clampTilt(horiz));
  lastInput = performance.now();
}
/* ── тактический вид (O): сверху ─────────────────────────────────────────
   Наклон строго maxPolarDeg (90°, сверху вниз), дистанция и азимут те же.
   Привязку не меняет: привязана — камера встаёт на героя (focus на него),
   отвязана — остаётся на focus, который стоит где стоял. */
function tacticalView() {
  if (camBound && !photoMode && player.ready) {
    _v.copy(player.root.position); _v.y += CM.followHeight;
    focus.copy(_v); syncCameraToFocus();
  }
  orbitTo(clamp(controls.getDistance(), CM.minDistance, CM.maxDistance), CM.maxPolarDeg);
  lastInput = performance.now();
}
/* прямоугольник комнаты в кадре: World.nav строит его для ходьбы (makeNav),
   запасной источник — схема World.rects по комнате из состояния игрока.
   Прямоугольника нет — панораму не ограничиваем. */
function roomRect() {
  const nav = World.nav;
  if (nav && nav.rect && Number.isFinite(nav.rect.x0) && Number.isFinite(nav.rect.x1)) return nav.rect;
  const r = State.player.location ? (World.rects || {})[State.player.location] : null;
  return r && Number.isFinite(r.x0) && Number.isFinite(r.x1) ? r : null;
}
/* цель камеры не выходит за комнату: внутрь прямоугольника, отступив от стен
   на movement.wallInset — иначе камера прижимается к стене и смотрит сквозь неё */
function clampToRoom(p) {
  const r = roomRect(); if (!r) return p;
  const in0 = M.wallInset;
  const x0 = r.x0 + in0, x1 = r.x1 - in0, z0 = r.z0 + in0, z1 = r.z1 - in0;
  if (x1 > x0) p.x = Math.min(Math.max(p.x, x0), x1);
  if (z1 > z0) p.z = Math.min(Math.max(p.z, z0), z1);
  return p;
}
function updateCamera(dt) {
  /* цель могла сдвинуть сама мышь или сборка комнаты (aimCamera в
     src/world/index.js пишет в controls.target) — focus забирает это движение
     и дальше остаётся единственной точкой интереса. autoRotate не включается
     ни в одном режиме: камера сама не вращается. */
  focus.copy(controls.target);
  panCamera(dt);                 /* WASD: сдвиг focus, а не вращение */
  applyAzimuth(dt);              /* Q/E и сдвиг двух пальцев: облёт по азимуту */
  if (!photoMode && player.ready) {
    /* привязка к герою (camBound): focus стремится к герою с задержкой
       (1 − e^(−followLerp·dt)); герой стоит — focus уже на нём и не двигается.
       Отвязан — герой focus не тянет вовсе: камера стоит там, куда её увели WASD,
       мышью или F1. Фоторежим — свободная камера, hero её не тянет никогда;
       до загрузки героя цели ещё нет и камера стоит там, куда её поставила
       комната (aimCamera). */
    if (camBound) {
      _v.copy(player.root.position); _v.y += CM.followHeight;
      focus.lerp(_v, 1 - Math.exp(-CM.followLerp * dt));
    }
    if (introT < 2.2 && camera.isPerspectiveCamera) { introT += dt;
      _v.copy(player.root.position).add(new THREE.Vector3(6, 4.2, 8)); camera.position.lerp(_v, 1 - Math.exp(-2.2 * dt)); }
  }
  syncCameraToFocus();
  if (camera.isPerspectiveCamera) {
    const target = params.fov + (sprinting && currentSpeed > 3 ? 5 : 0);
    if (Math.abs(camera.fov - target) > .05) { camera.fov += (target - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix(); }
  }
  controls.update();
}

/* ── взаимодействия ── */
/* Ошибка действия из кода объекта (userData.action) и нажатия по анимации
   (userData.pressAnim): нажатие из-за чужой ошибки не отменяется — как и с
   update кода в ./world/index.js, лог один раз, а не на каждое нажатие. */
const actionErrors = new Set();
function reportActionError(tag, err) {
  if (actionErrors.has(tag)) return;
  actionErrors.add(tag);
  console.error('[interact] действие объекта «' + tag + '» упало:', err);
}

/* Остановка — полная: приказ (path/pending/moveTarget), состояние и остаток
   разгона. currentSpeed и _dir сбрасываются здесь же, иначе после принудительной
   постановки героя (телепорт, клик по объекту, вход в комнату, смена участника)
   герой доезжал бы остатком скорости по последнему направлению — скольжение.
   _dir зануляется всегда: в updateMovement он пишется только при непустом path,
   и у остановленного героя остаётся направление прошлого кадра. */
function stopMoving() { path = []; moveTarget = null; pending = null; moveState = 'idle'; currentSpeed = 0; _dir.set(0, 0, 0); player.setLocomotion('idle'); hideMarker(); }
function faceObject(o) { facing = Math.atan2(o.position.x - player.root.position.x, o.position.z - player.root.position.z); player.root.rotation.y = facing; }
function grantAccess(level) {
  if (level > (State.player.access || 1)) {
    State.player.access = level; Core.touch(); Codex.refresh();
    log('OK', t('log.access_up_long', { level }));
    toast(t('toast.access_up', { level }), 'ok'); Audio.play('arpeggio');
  }
}
/* Нажатие по анимации в коопе: шкаф открыт у обоих, а не у одного. Свою
   функцию сюда ставит блок ?coop («совместная игра» ниже): она исполняет
   нажатие здесь и говорит партнёру, какое действие сыграло. Без флага здесь
   null, и нажатие остаётся местным. */
let pressShared = null;
/* Переход через дверь в коопе: партнёр остаётся в комнате, но видит, что дверь
   открылась. Функцию сюда ставит тот же блок ?coop — она отправляет пакет door.
   Без флага здесь null, и переход остаётся местным. */
let doorShared = null;
function interact(tag) {
  if (tag.startsWith('door:')) {
    const d = World.doors[tag.slice(5)]; if (!d) return;
    if ((d.access || 1) > (State.player.access || 1)) { toast(t('toast.door_locked', { n: d.access }), 'warn'); Audio.play('deny'); return; }
    World.setDoor(d.id, d.target < .5); Audio.play('whoosh'); return;
  }
  const chr = Object.values(CHARACTERS).find(c => c.tag === tag);
  const obj = World.interactives[tag]; if (!obj) return;
  faceObject(obj); stopMoving();
  /* Главное действие объекта из его кода (userData.action, кладёт
     src/world/builder.js): нажали — сработало. Вызов до перехода: действие
     объекта не мешает двери с переходом увести в соседнюю комнату. */
  const action = obj.userData && obj.userData.action;
  if (typeof action === 'function') {
    try { action(); } catch (err) { reportActionError(tag, err); }
  }
  /* Нажатие по анимации (userData.pressAnim, кладёт src/world/builder.js по
     полю anim.onPress): play — с начала, pause — пауза, toggle — пауза/игра.
     После действия и до перехода — тем же порядком, что action: объект может
     и что-то сделать, и увести в соседнюю комнату. */
  const press = obj.userData && obj.userData.pressAnim;
  if (typeof press === 'function') {
    if (pressShared) pressShared(tag, obj, press);
    else { try { press(); } catch (err) { reportActionError(tag, err); } }
  }
  /* дверь с переходом уводит в соседнюю комнату (src/world/transitions.js).
     Уровень допуска присылаем из состояния игрока: мира он не знает. Отказ
     { denied, text } — не переходим, показываем текст отказа из t(). */
  const step = triggerTransition(tag, player.root.position, State.player.access);
  if (step) {
    if (step.denied) { if (step.text) toast(step.text, 'warn'); Audio.play('deny'); }
    /* прошли — дверь открыта и у партнёра: отправку ставит блок ?coop */
    else if (doorShared) doorShared(tag, step);
    return;
  }
  if (chr) {
    player.gesture('nod'); Dialogue.start(chr.dialogue);
    if (chr.codex) State.flags['found:' + chr.codex] = true;
    Game.notify('dialogue:' + tag); Codex.refresh(); return;
  }
  /* персонаж не из CHARACTERS, но с диалогом из данных комнаты: поле dialogue
     записи room.npcs кладёт на узел ./world/builder.js. Без этой ветки свой
     персонаж редактора уровней молчал бы при нажатии. */
  const talk = obj.userData && obj.userData.dialogue;
  if (typeof talk === 'string' && talk.trim() !== '') {
    player.gesture('nod'); Dialogue.start(talk.trim()); return;
  }
  const p = PROPS[tag]; if (!p) return;
  if ((p.access || 1) > (State.player.access || 1)) { toast(t('toast.access_need', { n: p.access }), 'warn'); Audio.play('deny'); return; }
  if (p.dialogue) { player.gesture('nod'); Dialogue.start(p.dialogue); }
  if (p.terminal) { openTerminal(tag); return; }
  if (p.codex) { State.flags['found:' + p.codex] = true; Codex.refresh(); Game.notify('codex:' + p.codex); UI.openCodex?.(p.codex); }
  if (p.item) {
    /* одноразовый забор: забранный ящик больше не даёт и не обещает */
    if (p.once && Games.propTaken(tag)) { toast(t('toast.picked', { name: ITEMS[p.item]?.name || p.item }), 'warn'); return; }
    Games.takeProp(tag);
    Codex.linkItem(p.item);
    toast(t('toast.got', { name: ITEMS[p.item]?.name || p.item }), 'ok'); Audio.play('chord');
    if (ITEMS[p.item]?.use?.access) grantAccess(ITEMS[p.item].use.access);
  }
  if (p.event) Game.notify(p.event);
  if (p.fact) Facts.set(p.fact, true);
  Save.auto();
}

/* Проверка навыка на терминале: цена фокуса, d20, разные факты по исходу.
   Провал не блокирует наряд навсегда: повтор стоит энергии, и квест
   закрывается только отметкой успеха. */
function terminalCheck(tag) {
  const res = Games.terminalCheck(tag);
  if (!res) return null;
  Codex.refresh();
  return res;
}

/* ── терминал GrailOS: вход в контур с проверкой навыка ───────────────────
   Действие на терминале — проверка Skill.check(attr, dc) из TERMINAL_CHECKS:
   цена фокуса списывается всегда, успех и провал пишут разные факты.
   До наряда Миры терминал — справочник: контур закреплён за заявкой. */
function openTerminal(tag) {
  const p = PROPS[tag]; if (!p || !p.terminal) return;
  player.gesture('nod');
  /* Терминал — рабочее место по наряду: контур запускается только заявкой.
     Справочник GrailOS открывается жестом/клавишей кодекса, не терминалом. */
  if (!TERMINAL_CHECKS[tag]) return;
  if (!Games.factDone('f_order_taken')) { toast(t('prop.main_term.need.mira'), 'warn'); Audio.play('deny'); return; }
  if (Games.factDone('f_term_ok')) { toast(t('prop.main_term.already'), 'ok'); return; }
  /* применение из терминала: батарея в разъём — запуск контура, который
     не даёт отметки в журнале. Проверка навыка остаётся первым путём. */
  
  terminalCheck(tag);
  Save.auto();
}
/* ── видимость объекта: отрезок игрок→объект не пересекает стены (P5-05) ── */
let wallRects = null;
function segmentHitsWall(x0, z0, x1, z1) {
  if (!wallRects) wallRects = World.colliders.filter(c => c.type === 'wall');
  const dx = x1 - x0, dz = z1 - z0;
  for (const w of wallRects) {
    let t0 = 0, t1 = 1;
    if (Math.abs(dx) < 1e-6) { if (x0 < w.x0 || x0 > w.x1) continue; }
    else {
      const a = (w.x0 - x0) / dx, b = (w.x1 - x0) / dx;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
    }
    if (Math.abs(dz) < 1e-6) { if (z0 < w.z0 || z0 > w.z1) continue; }
    else {
      const a = (w.z0 - z0) / dz, b = (w.z1 - z0) / dz;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
    }
    if (t1 > 1e-4 && t0 < 1 - 1e-4 && t1 - t0 > 1e-4) return true;
  }
  return false;
}
function computeNearest() {
  nearestTag = null;
  if (UI.isBlocked() || !player.ready) return;
  let best = M.interactRadius;
  const px = player.root.position.x, pz = player.root.position.z;
  for (const tag in World.interactives) {
    const o = World.interactives[tag];
    const d = Math.hypot(px - o.position.x, pz - o.position.z);
    if (d >= best) continue;
    if (segmentHitsWall(px, pz, o.position.x, o.position.z)) continue;
    best = d; nearestTag = tag;
  }
}
/* маршрут в точку. mark — ставить ли маркер клика: по полу он ставится, при
   подходе к объекту (клик по объекту) — нет, там цель видна подсветкой объекта.
   nav нового рендера (src/world/index.js: makeNav) отдаёт route одной путевой
   точкой и resolve — прямоугольником комнаты плюс вынос круга героя из стен. */
function routeTo(target, mark) {
  const nav = World.nav;
  nav.resolve(target, target, State.player.access || 1);
  path = nav.route(player.root.position, target);
  moveTarget = path[path.length - 1];
  if (mark && moveTarget) showMarker(moveTarget); else hideMarker();
  Audio.play('beep');
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
/* точка под лучом на полу. Сначала — меши пола комнаты (World.floors), затем
   запасная плоскость на уровне палубы героя: пол без меша в списке луч не
   ловит, и клик не должен из-за этого пропадать. null — луч мимо. */
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function tapPoint() {
  const fh = ray.intersectObjects(World.floors);
  if (fh.length) return fh[0].point.clone();
  groundPlane.constant = -player.root.position.y;
  return ray.ray.intersectPlane(groundPlane, new THREE.Vector3());
}
function handleTap(cx, cy) {
  /* бой забирает клик первым: клетка — ходьба по AP, враг — атака или
     способность. Мир при этом не трогается (UI.isBlocked ниже) */
  if (battle && battleClick(cx, cy)) return;
  if (!player.ready || photoMode || UI.isBlocked()) return;
  /* вне боя с выбранным действием клик по цели в мире применяет его (атака,
     способность). Без выбора клик — прежняя ходьба и взаимодействие */
  if (battleSelected && peaceClick(cx, cy)) return;
  lastInput = performance.now();
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(World.interactiveRoots, true);
  if (hits.length) {
    let o = hits[0].object, tag = null;
    while (o) { if (o.userData.tag) { tag = o.userData.tag; break; } o = o.parent; }
    if (tag) {
      const obj = World.interactives[tag];
      if (!obj) return;
      /* клик по объекту — действие, а не только ходьба: герой уже в радиусе
         взаимодействия (movement.interactRadius — тот же радиус, что у Space и
         подсветки) и объект виден (не за стеной, segmentHitsWall) — объект
         срабатывает сразу с текущего места. Издалека клик остаётся приказом
         подойти: маршрут к точке подхода, действие по прибытии
         (updateMovement → interact). */
      const px = player.root.position.x, pz = player.root.position.z;
      if (Math.hypot(px - obj.position.x, pz - obj.position.z) <= M.interactRadius
        && !segmentHitsWall(px, pz, obj.position.x, obj.position.z)) {
        stopMoving(); faceObject(obj); interact(tag); return;
      }
      const dir = new THREE.Vector3(player.root.position.x - obj.position.x, 0, player.root.position.z - obj.position.z);
      if (dir.lengthSq() < .01) dir.set(0, 0, 1);
      dir.normalize();
      pending = tag; routeTo(obj.position.clone().addScaledVector(dir, PROPS[tag]?.approach || 1.9), false); return;
    }
  }
  const p = tapPoint();
  if (p) { pending = null; routeTo(p, true); }
}

/* ── движение ── */
/* Герой идёт ТОЛЬКО по маршруту из клика (path). WASD/джойстик к нему не
   относятся — ими панорамируется камера (panCamera). */
const joy = { active: false, id: null, x: 0, y: 0 };
function updateMovement(dt) {
  if (!player.ready) return;
  const blocked = UI.isBlocked();
  let want = 0, st = 'idle';
  sprinting = (key('ShiftLeft') || key('ShiftRight') || mobileSprint) && State.player.energy > 5;
  if (!blocked && path.length) {
    const wp = path[0];
    _dir.set(wp.x - player.root.position.x, 0, wp.z - player.root.position.z);
    const d = _dir.length();
    if (d < (path.length === 1 ? M.arriveDist : M.waypointDist)) {
      path.shift();
      /* дошли: маркер клика гаснет здесь, а не по таймеру — он живёт ровно
         столько, сколько герой идёт. Пришли к объекту — сразу взаимодействие. */
      if (!path.length) { hideMarker(); if (pending) { const t = pending; pending = null; interact(t); } }
    } else { _dir.normalize(); st = 'run'; want = params.run * (sprinting ? M.sprintMul : 1); }
  }
  currentSpeed += (want - currentSpeed) * Math.min(1, dt * M.accel);
  if (want === 0 && currentSpeed < .03) currentSpeed = 0;
  if (currentSpeed > .02) {
    _prev.copy(player.root.position);
    player.root.position.addScaledVector(_dir, currentSpeed * dt);
    World.nav.resolve(_prev, player.root.position, State.player.access || 1);
    facing += shortest(Math.atan2(_dir.x, _dir.z) - facing) * Math.min(1, dt * M.turnRate);
    player.root.rotation.y = facing;
    stepAcc += currentSpeed * dt;
    if (stepAcc > M.stepDistance) { stepAcc = 0; Audio.play('step'); }
    State.player.energy = clamp(State.player.energy - currentSpeed * dt * (sprinting ? M.sprintDrain : M.energyDrain), 0, State.player.energyMax);
  } else if (moveState === 'idle') State.player.energy = clamp(State.player.energy + dt * M.energyRegen, 0, State.player.energyMax);
  if (st !== moveState) { moveState = st; player.setLocomotion(st); }

  /* датчики дверей + определение зоны */
  for (const d of World.doorList) {
    const dist = Math.hypot(player.root.position.x - d.x, player.root.position.z - d.z);
    if (dist < 3.4) {
      if ((d.access || 1) <= (State.player.access || 1)) { if (d.target < .5) { World.setDoor(d.id, true); Audio.play('whoosh'); Game.notify('door:open'); } }
      else if (dist < 2.2 && deniedDoor !== d.id) { deniedDoor = d.id; toast(t('toast.door_denied', { name: d.name, n: d.access }), 'warn'); Audio.play('deny'); }
    } else if (deniedDoor === d.id) deniedDoor = null;
  }
  const loc = World.nav.locationAt(player.root.position.x, player.root.position.z);
  if (loc && loc !== lastLocation) { lastLocation = loc; Codex.enterLocation(loc); Game.notify('loc:' + loc); }
  State.player.pos.x = player.root.position.x; State.player.pos.z = player.root.position.z;
  State.player.facing = facing;
  energyAcc += dt; if (energyAcc > .25) { energyAcc = 0; Core.touch(); }
}

/* ── группа: переключение активного и спутники ────────────────────────────
   В сцене стоят ВСЕ участники config.party.members. Активный — тот, кем
   управляет игрок: на него смотрит камера (focus), клик по полу ведёт его,
   взаимодействия и кольцо героя — его. Остальные — спутники: стоят рядом и
   играют idle, а когда активный идёт, двигаются за ним по прямой и
   останавливаются на config.party.followDistance. Поиска пути нет: шаг
   проверяется тем же nav.resolve, что и ходьба героя, — стена и граница
   комнаты спутника разворачивают, а не пропускают сквозь себя.
   Клавиши переключения — config.party.switchKeys (F1…F4): нажатие делает
   участника активным, камера привязывается к нему (camBound) и плавно
   переезжает — точку интереса тянет updateCamera через followLerp. */

/* спутники: идут за активным, пока не подойдут на followDistance; отставание
   в пределах followGap порог не дёргает — иначе на границе шаг дрожал бы.
   В бою следования нет вовсе: узлы ведёт бой (updateBattleNodes: узел едет к
   своей клетке, позу бега и стойку ставит он же), и спутник стоит в своей
   клетке, а не бежит к герою. Анимация при этом продолжает тикать на ту же
   скорость узла (member.battleSpeed) — клип бега в бою идёт в такт
   перемещению, и модель не замирает в позе бега после приезда. */
function updateParty(dt) {
  if (!party || party.length < 2) return;
  const inBattle = battle !== null;
  const lead = player.root.position;
  const stop = Number.isFinite(PT.followDistance) ? PT.followDistance : 0;
  const resume = stop + (Number.isFinite(PT.followGap) ? PT.followGap : 0);
  const maxSpeed = Number.isFinite(PT.followSpeed) ? PT.followSpeed : M.run;
  for (const m of party) {
    if (m.ctl === player) continue;             /* активным управляет игрок */
    const root = m.ctl.root;
    let st = 'idle', speed = 0;
    if (inBattle) {
      /* шаг отменён: после боя следование включится по тому же порогу */
      m.following = false;
      /* скорость узла в бою: её пишет updateBattleNodes (M.run в пути, 0 по
         прибытии). Позу (бег в пути, стойка на месте) ставит он же: здесь
         локацию не трогаем, иначе стойка каждый кадр перебивала бы бег,
         который включил бой */
      speed = Number.isFinite(m.battleSpeed) ? m.battleSpeed : 0;
      st = speed > 0 ? 'run' : 'idle';
    } else {
      const dx = lead.x - root.position.x, dz = lead.z - root.position.z;
      const d = Math.hypot(dx, dz);
      if (!m.following && d > resume) m.following = true;
      else if (m.following && d <= stop) m.following = false;
      if (m.following && d > 1e-4) {
        st = 'run';
        /* не перебежать цель: за кадр — не больше, чем осталось до неё */
        speed = Math.min(maxSpeed, d / Math.max(dt, 1e-4));
        _dir.set(dx, 0, dz).normalize();
        _prev.copy(root.position);
        root.position.addScaledVector(_dir, speed * dt);
        root.position.y = lead.y;                 /* та же палуба, что у активного */
        if (World.nav) World.nav.resolve(_prev, root.position, State.player.access || 1);
        m.facing += shortest(Math.atan2(_dir.x, _dir.z) - m.facing) * Math.min(1, dt * M.turnRate);
        root.rotation.y = m.facing;
      }
      m.ctl.setLocomotion(st);
    }
    m.ctl.update(dt, { t: T, speed, state: st, anim: params.anim });
  }
}

/* место спутника в строю: за спиной активного, веером (followSpread радиан на
   соседа). Точка прогоняется через nav.resolve — в стену спутник не встанет. */
function companionSpot(j, n) {
  const p = player.root.position;
  const gap = Number.isFinite(PT.followDistance) ? PT.followDistance : 0;
  const spread = Number.isFinite(PT.followSpread) ? PT.followSpread : 0;
  const a = facing + Math.PI + (j - (n - 1) / 2) * spread;
  _v.set(p.x + Math.sin(a) * gap, p.y, p.z + Math.cos(a) * gap);
  if (World.nav) World.nav.resolve(_v.clone(), _v);
  return _v;
}

/* поставить всех спутников рядом с активным (вход в комнату, загрузка, смерть
   в бою): по прошлому месту они бы остались в другой комнате навсегда */
function snapCompanions() {
  if (!party || party.length < 2) return;
  const comps = party.filter(m => m.ctl !== player);
  comps.forEach((m, j) => {
    const p = companionSpot(j, comps.length);
    m.ctl.root.position.copy(p);
    m.facing = facing;
    m.ctl.root.rotation.y = facing;
    m.following = false;
    m.ctl.setLocomotion('idle');
  });
}

/* переключение активного по номеру клавиши: i — индекс в config.party.switchKeys,
   он же индекс в составе. Клавиша своего же героя центрирует камеру, как F1
   раньше: поведение одиночной группы не меняется. */
function switchMember(i) {
  const m = party && party[i];
  if (!m) return false;
  if (m.ctl === player) { centerOnHero(); return true; }
  const prev = player;
  /* приказ прежнего героя снимается: иначе новый герой пошёл бы по чужому
     маршруту в ту же точку (stopMoving объявлен ниже — функция поднимается).
     Разгон и направление сбрасывает он же: без этого новый герой доехал бы
     остатком разгона прошлого. */
  stopMoving();
  prev.setMark(false);
  prev.setLocomotion('idle');
  player = m.ctl;
  player.setMark(true);
  /* снаряжение общее на отряд: новый активный герой получает облик по
     надетой броне (LOOKS; уже надетый на него облик не пересоздаётся —
     player.lookId) */
  applyHeroLook(lookOfGear(State.player.gear));
  /* камера переезжает плавно: привязка к новому герою, focus тянется к нему
     через config.camera.followLerp (updateCamera), наклон и дистанция те же */
  camBound = true;
  lastInput = performance.now();
  Audio.play('blip');
  /* активный герой сменился — вне боя у него свои слоты и свой выбор действия */
  if (!battle) { battleSelected = null; refreshPeacePanel(); }
  return true;
}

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
const BC_CELLS = BC.cells && typeof BC.cells === 'object' ? BC.cells : {};
const BC_GRID = BC.grid && typeof BC.grid === 'object' ? BC.grid : {};
/* Полоски HP над юнитами: heightM — высота точки над головой (её же берёт
   всплывающее число урона), blinkMs — мигание павшего. Саму полоску с числом
   «hp / maxHp» рисует DOM-оверлей экрана (src/ui2/combat.js: setUnitHp): движок
   только проецирует точку над узлом в экранные px. Вид — combat.css. */
const BC_BARS = BC.bars && typeof BC.bars === 'object' ? BC.bars : {};
/* Эффект выстрела, пунктир пути и линия прицела — config.combat.fx/pathLine/
   aimLine. Своих чисел у кода нет: сроки в мс, размеры в м, цвета строками. */
const BC_FX = BC.fx && typeof BC.fx === 'object' ? BC.fx : {};
const BC_PATH = BC.pathLine && typeof BC.pathLine === 'object' ? BC.pathLine : {};
const BC_AIM = BC.aimLine && typeof BC.aimLine === 'object' ? BC.aimLine : {};
/* Клипы врага-персонажа (охранник, модель со скелетом): hitMs — сколько клип
   попадания держится до возврата в idle. У врагов-заглушек (дрон, турель)
   клипов нет — настройка их не касается. */
const BC_CLIPS = BC.enemyClips && typeof BC.enemyClips === 'object' ? BC.enemyClips : {};
const bcNum = (value, fallback) => (Number.isFinite(value) ? value : fallback);
const bcOn = (value, fallback) => (typeof value === 'boolean' ? value : fallback);
/* Плавное движение модели врага к клетке юнита: enemyMoveLerp — скорость
   подтягивания (1/с), enemyMoveSnapM — расстояние, с которого враг считается
   доехавшим (м). Узел не прыгает по клеткам, а едет к ним (updateBattleNodes). */
const BC_MOVE_LERP = bcNum(BC.enemyMoveLerp, 12);
const BC_MOVE_SNAP = bcNum(BC.enemyMoveSnapM, .02);
/* Разворот модели врага: до цели дальше enemyTurnMinM — лицом по ходу, иначе
   (стоит/доехал) — к ближайшему живому герою. Скорость — enemyTurnLerp, 1/с
   (updateBattleNodes); угол идёт кратчайшей дугой. */
const BC_TURN_MIN = bcNum(BC.enemyTurnMinM, .05);
const BC_TURN_LERP = bcNum(BC.enemyTurnLerp, 12);
/* Высота линии прицела, линии врага и точки вылета трассера над палубой боя
   (м): config.combat.aimHeightM. Одна высота на все три — линия и выстрел
   идут на уровне глаз/оружия, а не на уровне колен. */
const BC_AIM_HEIGHT = bcNum(BC.aimHeightM, 1.45);
/* Пороги тактик врага (combat.json → enemies.<type>.tactic): порог лечения
   support и порог бегства retreat в процентах максимума HP. Значение —
   config.combat.tactics.<...>, число в скобках — запасное, как у соседних
   чисел экрана боя (enemySupportAct / enemyRetreatAct). */
const BC_TACTICS = BC.tactics && typeof BC.tactics === 'object' ? BC.tactics : {};
const BC_SUPPORT_HP_PERCENT = bcNum(BC_TACTICS.supportHealHpPercent, 60);
const BC_RETREAT_HP_PERCENT = bcNum(BC_TACTICS.retreatHpPercent, 30);
/* Числа боя (rules, abilities, enemies) — те же данные, что читает ядро:
   второго экземпляра combat.json в коде нет. */
const COMBAT_DATA = Combat.data && typeof Combat.data === 'object' ? Combat.data : {};
const COMBAT_RULES = COMBAT_DATA.rules && typeof COMBAT_DATA.rules === 'object' ? COMBAT_DATA.rules : {};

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

/* восемь соседей клетки — та же структурная константа, что в ядре: укрытие
   считается по соседям, диагональ тоже сторона */
const BATTLE_NEIGHBOURS = [
  [-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]
];
const SQRT2 = Math.SQRT2;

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
let battleOverlay = null;       /* THREE.Group: линии сетки и подсветка */
let battleLayers = null;        /* вид подсветки → меш */
let battleBarClock = 0;         /* секунды боя: мигание лежачего на полоске HP (DOM) идёт по dt */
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
   узел так же сводится на пол (updateBattleDying). Отдельная карта, потому что
   battleDying привязана к врагам (видимость в syncBattleNodes, очистка в
   exitBattle). Снимается в heroStandUp (doRevive — узел возвращается на
   исходную высоту groundY) и в resetBattleHeroes (выход из боя). */
const battleHeroDying = new Map();
/* Прошлая клетка врага-персонажа: id → { x, z, moving }. По ней
   syncBattleNodes видит, сдвинулся ли враг за действие: сдвинулся — бег
   (rifleRun у вооружённого), нет — стойка; moving — узел ещё едет к клетке
   (бег держится, пока он в пути; снимает updateBattleNodes по приезду).
   Заводится на старте боя по позициям юнитов (прыжок узла в центр клетки при
   старте — не движение), чистится на выходе. */
const battleEnemyPrev = new Map();
/* Цель, к которой герой стоит лицом: id героя → id юнита. Пишется при
   наведении на врага (battleHover), при атаке/способности по цели (doAttack);
   рывок целится в клетку — запись героя снимается (doCharge). Стоя герой
   разворачивается к этой цели, жива ли она: мёртвая — к ближайшему живому
   врагу (updateBattleNodes: nearestLivingEnemyOf). Чистится на старте боя
   (startBattle) и на выходе (exitBattle). */
const battleHeroFace = new Map();
/* Последняя цель атаки врага: id врага → id героя. По ней тактика flank
   выбирает героя, по которому уже бьёт союзник, и сторону обхода (кто зашёл
   первым); пишется при ударе/способности врага по герою (enemyAttack /
   enemyUseAbilities), чистится на старте (startBattle) и выходе (exitBattle). */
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
  return Object.keys(all).filter(id => all[id] && all[id].class === cls).slice(0, limit);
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
    out.push({ id, enemy: type, x: raw.x, z: raw.z });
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
      recordEnemyHome(node);
      /* бой идёт: вооружённый враг-персонаж встаёт в боевую стойку (aim) */
      if (node.userData.enemyActor && typeof node.userData.enemyActor.setCombat === 'function') {
        node.userData.enemyActor.setCombat(true);
      }
    }
  }

  /* герой перестаёт ходить по клику: путь снят, маркер погас — дальше его
     двигает бой */
  stopMoving();
  syncBattleNodes();
  buildBattleOverlay();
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

/* Герои вышли из боя: боевые клипы сняты (death/hit/fire не держат позу) и
   флаг боя снят — вне боя снова обычный idle (player.js: reset). Иначе
   лежащий после поражения герой остался бы в позе смерти при «Начать заново»,
   а выстрел доигрывал бы поверх мира. */
function resetBattleHeroes() {
  /* упавший герой опущен на пол по battleHeroDying: узел возвращается на
     исходную высоту (groundY) вместе с записью, иначе после боя он остался бы
     вросшим в палубу */
  for (const id of Object.keys(battleHeroes || {})) {
    const member = battleHeroes[id];
    const ctl = member && member.ctl;
    const dying = battleHeroDying.get(id);
    if (dying && dying.node) dying.node.position.y = dying.groundY;
    if (ctl && typeof ctl.reset === 'function') ctl.reset();
  }
  battleHeroDying.clear();
}

function exitBattle() {
  clearTimeout(battleTimer); battleTimer = 0;
  clearTimeout(battleFlashTimer); battleFlashTimer = 0;
  dropBattleOverlay();
  /* мигание павшего считается с начала боя; полоски и числа HP — DOM экрана,
     их снимает screen.close() ниже */
  battleBarClock = 0;
  battleFxDrop();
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
      restoreEnemyNode(node);
    }
  }
  /* добитые враги уходят из мира: узел уже скрыт, препятствие снимаем —
     иначе невидимая стена осталась бы на палубе */
  dropEnemyColliders(cleared);
  resetBattleHeroes();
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

/* Место врага до боя: x, y, z узла на момент первого боя (запоминается один
   раз — дальше узел ездит по клеткам и может лежать на палубе трупом). Сюда
   узел возвращается, когда бой проигран и мир откатывается. */
function recordEnemyHome(node) {
  const data = node && node.userData;
  if (!data || data.enemyHome) return;
  data.enemyHome = { x: node.position.x, y: node.position.y, z: node.position.z };
}

/* Враг снова в мирном состоянии: на месте до боя, видим, без клипа смерти
   (reset снимает hold, боевую стойку aim и включает обычный idle). У заглушек
   (дрон, турель) ручки клипов нет — только место и видимость. */
function restoreEnemyNode(node) {
  const data = node && node.userData;
  if (!data) return;
  if (data.enemyHome) node.position.set(data.enemyHome.x, data.enemyHome.y, data.enemyHome.z);
  node.visible = true;
  if (data.enemyActor && typeof data.enemyActor.reset === 'function') data.enemyActor.reset();
}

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
    restoreEnemyNode(node);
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
   что бой. Зовётся после каждого действия (syncBattleNodes) и после боя:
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

/* ── модели юнитов на полу ──────────────────────────────────────────────── */
/* Позиции боя переносятся на узлы сцены: бой пошаговый, движение — следствие
   хода, а не отдельная анимация (числа шага — в ядре). Юниты ядра стоят в
   центрах клеток (core.js: snapToCellCentre), и модель любого из них — врага,
   героя, спутника — едет к своей клетке: врага каждый кадр подтягивает
   updateBattleNodes (lerp по dt, config.combat.enemyMoveLerp), герой и спутник
   идут туда же ровным шагом config.movement.run, чтобы клип бега и остановка
   совпадали с перемещением. Здесь — только видимость узлов и клипы врага по
   факту смещения: позицию героя в бою мгновенно не ставят, иначе он
   телепортировался бы с клетки на клетку. */
function syncBattleNodes() {
  if (!battle) return;
  for (const id of Object.keys(battleHeroes || {})) {
    const unit = battle.unit(id);
    const member = battleHeroes[id];
    const node = member && member.ctl ? member.ctl.root : null;
    if (!unit || !node) continue;
    /* позицию узла ведёт updateBattleNodes (ровным шагом к unit.x/unit.z) */
    node.visible = !unit.dead;
  }
  for (const id of Object.keys(battleEnemies || {})) {
    const unit = battle.unit(id);
    const node = battleEnemies[id];
    if (!unit || !node) continue;
    /* позицию узла ведёт updateBattleNodes (плавно к unit.x/unit.z) */
    /* убитый с клипом смерти остаётся виден до конца боя: труп лежит на полу
       (battleDying); без клипа (заглушки) узел скрывается сразу, как раньше */
    node.visible = !unit.dead || battleDying.has(id);
    /* клип по факту смещения: враг-персонаж (охранник) сдвинулся за действие —
       бег (у вооружённого rifleRun, иначе run), не сдвинулся — стойка (в бою
       aim у вооружённого, вне боя idle — решает player.js по setCombat).
       Сравнение с прошлой клеткой юнита, а не с узлом: при старте боя узел
       встаёт в центр клетки, и это не движение. Бег держится, пока узел едет:
       moving в battleEnemyPrev снимает updateBattleNodes по приезду. Мёртвый не
       переключается — смерть держит позу; у заглушек (дрон, турель) ручки
       клипов нет — пропуск. */
    const actor = node.userData ? node.userData.enemyActor : null;
    if (actor && typeof actor.setLocomotion === 'function') {
      const prev = battleEnemyPrev.get(id);
      if (!unit.dead) {
        const moved = !!prev && (prev.x !== unit.x || prev.z !== unit.z);
        const moving = moved || !!(prev && prev.moving);
        actor.setLocomotion(moving ? 'run' : enemyCoverPose(unit));
        battleEnemyPrev.set(id, { x: unit.x, z: unit.z, moving });
      }
    }
  }
  /* активный герой — тот, кем ходит игрок: поза в состоянии идёт за ним */
  const leadUnit = Array.isArray(party) && party[0] ? battle.unit(party[0].id) : null;
  if (leadUnit) {
    State.player.pos.x = leadUnit.x;
    State.player.pos.z = leadUnit.z;
    /* HP боевого героя — в состояние после каждого действия: HUD показывает
       то же здоровье, что бой, а не значение на момент входа */
    writeBackHeroHp();
  }
}

/* Ближайший живой герой боя: к нему враг разворачивается, когда стоит, и
   относительно него же меряется укрытие его клетки. Героев нет — null (враг
   не поворачивается, поза укрытия не берётся). */
function nearestLivingHeroOf(unit) {
  if (!battle || !unit) return null;
  let best = null, bestD = Infinity;
  for (const other of battle.units) {
    if (!other || other.kind !== 'hero' || other.dead) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) { bestD = d; best = other; }
  }
  return best;
}

/* Ближайший живой враг боя: к нему герой (и спутник) разворачивается, когда
   стоит, — зеркало nearestLivingHeroOf для врагов. Врагов нет — null (герой не
   поворачивается). */
function nearestLivingEnemyOf(unit) {
  if (!battle || !unit) return null;
  let best = null, bestD = Infinity;
  for (const other of battle.units) {
    if (!other || other.kind !== 'enemy' || other.dead) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) { bestD = d; best = other; }
  }
  return best;
}

/* Поза врага-персонажа (охранник) по его клетке: в укрытии — присед (crouch)
   или укрытие (cover), иначе стойка idle (в бою у вооружённого aim — решает
   player.js по setCombat). Силу укрытия отдаёт ядро — тот же прогноз, что
   видит игрок при наведении (core.js: forecast → cover 'full'|'half'|'none',
   flanked): луч идёт от врага к ближайшему живому герою и знает полуукрытия
   (cover='half'), по нему и поза:
   - фланг (flanked) — укрытие не работает, приседать не от чего: idle;
   - cover='full'  — полное укрытие: cover;
   - cover='half'  — полуукрытие: crouch;
   - cover='none'  — открыт: idle.
   Прогноза нет или он не вышел (ok !== true, например у героя нет оружия) —
   запасная логика по массе: клетка укрытия ядра (grid.coverCells: общая
   сторона со стеной, перегородкой или мебелью; у сетки старого снапшота
   флагов нет — соседи по сторонам, как в coverCells()) и масса вплотную со
   стороны ближайшего живого героя (первая клетка луча от цели к атакующему
   занята — правило coverOf); есть такая масса — cover, иначе idle.
   У врагов-заглушек (дрон, турель) ручки клипов нет: лишнее имя режима им
   безвредно. */
function enemyCoverPose(unit) {
  if (!battle || !unit) return 'idle';
  const grid = battle.grid;
  if (!grid) return 'idle';
  const cell = cellAtPoint(grid, unit.x, unit.z);
  if (!cell) return 'idle';
  const index = cell.j * grid.w + cell.i;
  if (grid.blocked[index]) return 'idle';
  const hero = nearestLivingHeroOf(unit);
  /* Сила укрытия — из ядра: forecast(герой → враг). Фланг и «none» — стойка;
     full — cover; half — crouch. Прогноз без ok (не вышел) — запасная логика. */
  const plan = hero && typeof battle.forecast === 'function' ? battle.forecast(hero.id, unit.id) : null;
  if (plan && plan.ok === true) {
    if (plan.flanked === true) return 'idle';
    if (plan.cover === 'full') return 'cover';
    if (plan.cover === 'half') return 'crouch';
    if (plan.cover === 'none') return 'idle';
  }
  /* Запасная логика: клетка укрытия по сетке и масса со стороны героя. */
  const flags = grid.coverCells;
  if (flags) {
    if (!flags[index]) return 'idle';
  } else {
    let near = false;
    for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const ni = cell.i + di, nj = cell.j + dj;
      if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
      if (grid.blocked[nj * grid.w + ni]) { near = true; break; }
    }
    if (!near) return 'idle';
  }
  if (!hero) return 'crouch';
  const hx = hero.x - unit.x, hz = hero.z - unit.z;
  const len = Math.hypot(hx, hz);
  let nearMass = false;
  if (len > 1e-6) {
    const ux = hx / len, uz = hz / len;
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const ni = cell.i + di, nj = cell.j + dj;
      if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
      if (!grid.blocked[nj * grid.w + ni]) continue;
      if ((di * ux + dj * uz) / Math.hypot(di, dj) > 0) { nearMass = true; break; }
    }
  }
  return nearMass ? 'cover' : 'idle';
}

/* Движение моделей боя к своим клеткам (unit.x/unit.z).
   Враги: каждый кадр узел подтягивается к позиции юнита долей пути по dt —
   k = 1 − e^(−lerp·dt), темп не зависит от частоты кадров. Доехал (ближе
   enemyMoveSnapM) — узел встаёт точно в центр клетки, а бег сменяется стойкой
   (setLocomotion(enemyCoverPose): в укрытии присед/укрытие, иначе idle — в бою
   aim у вооружённого). Разворот узла: едет к цели (дальше enemyTurnMinM) —
   лицом по ходу движения (atan2(dx, dz)), стоит — к ближайшему живому герою;
   плавно тем же законом по dt (enemyTurnLerp) и кратчайшей дугой — иначе
   модель «бежит вбок». Мёртвый не разворачивается: позу смерти держит клип.
   Герои и спутники: узел идёт к центру клетки ровным шагом (линейно, не lerp):
   speed = config.movement.run, за кадр step = speed·dt; остаток меньше шага —
   встал точно в центр (прибыл, ближе enemyMoveSnapM — тоже). Скорость в кадре
   постоянна, а по прибытии — ноль: member.battleSpeed (M.run в пути, 0 на
   месте) читает player.js (ctx.speed / movement.run → timeScale клипа бега),
   поэтому бег идёт в такт перемещению, а Run_To_Stop доигрывает уже на месте.
   Разворот у героев тот же, что у врагов (turnK, кратчайшая дуга): в пути лицом
   по ходу, на месте — к своей цели из battleHeroFace, пока она жива (наведение
   на врага, атака/способность по юниту), иначе к ближайшему живому врагу
   (nearestLivingEnemyOf). Мёртвый
   и лежачий не разворачиваются и не меняют позу. Без боя не работает: цели —
   юниты боя, после выхода из боя их нет (узел остаётся там, где был). */
function updateBattleNodes(dt) {
  if (!battle) return;
  const k = 1 - Math.exp(-BC_MOVE_LERP * dt);
  const turnK = 1 - Math.exp(-BC_TURN_LERP * dt);
  /* герой и спутники: ровный шаг M.run к центру своей клетки (unit.x/unit.z).
     Остаток dist <= step — прибыл: узел встаёт точно в центр, скорость 0 и
     локомоция 'idle' (клип stop Run_To_Stop играет уже на месте — узел не
     едет); иначе — шаг step по направлению (dx, dz), скорость M.run, клип
     'run' (как раньше; на месте — стойка, в бою aim через setCombat —
     player.js: idleAct). Мёртвый и лежачий не переключаются и не
     разворачиваются (клип смерти держит павшего). */
  for (const id of Object.keys(battleHeroes || {})) {
    const unit = battle.unit(id);
    const member = battleHeroes[id];
    const node = member && member.ctl ? member.ctl.root : null;
    if (!unit || !node) continue;
    const dx = unit.x - node.position.x, dz = unit.z - node.position.z;
    const dist = Math.hypot(dx, dz);
    const step = M.run * dt;
    let moving = false;
    if (dist <= BC_MOVE_SNAP || dist <= step) {
      /* прибыл: точно в центр клетки, дальше не едет */
      node.position.x = unit.x;
      node.position.z = unit.z;
    } else {
      /* шаг ровно step по направлению на цель (dx/dist, dz/dist) */
      node.position.x += dx / dist * step;
      node.position.z += dz / dist * step;
      moving = true;
    }
    member.battleSpeed = moving ? M.run : 0;
    const ctl = member.ctl;
    /* лежачий (downed) держит позу смерти (death с hold): локомоция его не
       перебивает и не встаёт в aim/idle, пока не поднимут (doRevive) */
    if (!unit.dead && !unit.downed && typeof ctl.setLocomotion === 'function') ctl.setLocomotion(moving ? 'run' : 'idle');
    if (unit.dead || unit.downed) continue;
    /* разворот как у врагов (ниже): в пути — лицом по ходу движения к клетке,
       на месте — к своей цели (battleHeroFace), иначе к ближайшему живому
       врагу; плавно turnK и кратчайшей дугой */
    let yaw = null;
    if (dist > BC_TURN_MIN) yaw = Math.atan2(dx, dz);
    else {
      const faceId = battleHeroFace.get(id);
      const faced = faceId ? battle.unit(faceId) : null;
      const enemy = faced && !faced.dead ? faced : nearestLivingEnemyOf(unit);
      if (enemy) yaw = Math.atan2(enemy.x - node.position.x, enemy.z - node.position.z);
    }
    if (yaw === null) continue;
    node.rotation.y += shortest(yaw - node.rotation.y) * turnK;
    /* разворот в бою — тот же и в мире: facing активного героя и спутников
       (следование после боя, State.player.facing) не остаётся довоенным —
       иначе на первом шаге после боя модель рывком поворачивается обратно */
    member.facing = node.rotation.y;
    if (ctl === player) { facing = node.rotation.y; State.player.facing = facing; }
  }
  for (const id of Object.keys(battleEnemies || {})) {
    const unit = battle.unit(id);
    const node = battleEnemies[id];
    if (!unit || !node) continue;
    const dx = unit.x - node.position.x, dz = unit.z - node.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= BC_MOVE_SNAP) {
      /* доехал: точно в центр клетки; бег кончился — стойка (в укрытии присед) */
      node.position.x = unit.x;
      node.position.z = unit.z;
      const prev = battleEnemyPrev.get(id);
      if (prev && prev.moving) {
        prev.moving = false;
        const actor = node.userData ? node.userData.enemyActor : null;
        if (actor && typeof actor.setLocomotion === 'function' && !unit.dead) actor.setLocomotion(enemyCoverPose(unit));
      }
    } else {
      node.position.x += dx * k;
      node.position.z += dz * k;
    }
    if (unit.dead) continue;
    const actor = node.userData ? node.userData.enemyActor : null;
    const hasPose = !!(actor && typeof actor.setLocomotion === 'function');
    /* поза на месте — та же, что ставит syncBattleNodes; в пути клип бега */
    const pose = hasPose && dist <= BC_MOVE_SNAP ? enemyCoverPose(unit) : null;
    /* Присед/укрытие: корень (hips) клипов crouch/cover опускает сам клип —
       вертикальная дельта от стойки переносится в трек hips.position
       (src/world/player.js: retargetClip), поэтому узел стоит на полу ровно
       (y — уровень пола; на него ложится труп, enemyReactions). Узел вниз
       не опускается, как раньше не опускался и вверх. Мёртвого ведёт
       updateBattleDying — он пропущен. */
    /* разворот: по ходу движения к клетке или лицом к ближайшему герою */
    let yaw = null;
    if (dist > BC_TURN_MIN) yaw = Math.atan2(dx, dz);
    else {
      const hero = nearestLivingHeroOf(unit);
      if (hero) yaw = Math.atan2(hero.x - node.position.x, hero.z - node.position.z);
      /* у клипа cover «лицом» — спина к укрытию: разворот на 180° от
         направления на героя, иначе модель встаёт лицом к стене. crouch и
         idle/aim — как раньше, лицом к герою */
      if (yaw !== null && pose === 'cover') yaw += Math.PI;
    }
    if (yaw !== null) node.rotation.y += shortest(yaw - node.rotation.y) * turnK;
  }
}

/* Скорость узла героя в бою (м/с): её каждый кадр пишет updateBattleNodes
   (member.battleSpeed — M.run, пока узел идёт к клетке, и 0 по прибытии; шаг
   при этом ровный, speed·dt, без lerp). По ней player.js подгоняет темп клипа
   бега (ctx.speed / movement.run → при M.run это 1) у активного героя: в бою
   ходьбы по клику нет и currentSpeed — ноль. Вне боя и для не-героя — null:
   там скорость своя. */
function battleHeroSpeedOf(ctl) {
  if (!battle || !party) return null;
  for (const m of party) {
    if (m.ctl === ctl) return Number.isFinite(m.battleSpeed) ? m.battleSpeed : 0;
  }
  return null;
}

/* Всплывающее число урона над юнитом (экран боя, hitNumber). Точка — на
   высоте полоски HP над узлом (config.combat.bars.heightM), как в
   updateBattleBars; мир → экран проекцией камеры. Рисует только экран, движок
   отдаёт координаты и сколько HP снято; промах и лечение сюда не доходят. */
function showBattleHitNumber(unitId, amount, kind) {
  const screen = Battle.screen;
  const value = Math.round(Number(amount) || 0);
  if (!screen || typeof screen.hitNumber !== 'function' || !(value > 0)) return;
  const node = battleUnitNode(unitId);
  if (!node) return;
  const lift = bcNum(BC_BARS.heightM, 2.05);
  const y = Math.max(node.position.y, battleDeckY) + lift;
  const v = new THREE.Vector3(node.position.x, y, node.position.z).project(camera);
  /* точка за камерой или в бесконечности — экранных px нет, число не лепим */
  if (!(v.z > -1 && v.z < 1)) return;
  screen.hitNumber({
    x: (v.x * 0.5 + 0.5) * innerWidth,
    y: (-v.y * 0.5 + 0.5) * innerHeight,
    amount: value,
    kind: kind === 'hero' ? 'hero' : 'enemy'
  });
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
   запись не заводится — узел скрывает syncBattleNodes, как раньше. groundY —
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
    if (unit.hp < was.hp) showBattleHitNumber(unit.id, was.hp - unit.hp, 'enemy');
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
    if (unit.hp < was.hp) showBattleHitNumber(unit.id, was.hp - unit.hp, 'hero');
    const fell = !was.downed && !was.dead && (unit.downed || unit.dead);
    /* упал (downed или dead): клип смерти с hold держит позу, узел сводится на
       пол тем же способом, что у врагов (battleHeroDying → updateBattleDying).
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
   Выстрел — как в doAttack/enemyAttack: battleShotFx (трассер, вспышка, искры,
   звук shot), клип fire стрелка, а у врага-наблюдателя ещё линия врага.
   Попадание, крит, промах, падение и смерть — по hp юнитов до и после вызова
   (heroReactions / enemyReactions): число урона, клипы hit/death, звуки, труп
   на полу (battleDying). Цель у реакции одна — сам движущийся, поэтому
   разница снимков принадлежит ей. Зовётся только после того, как юнит реально
   сдвинулся; overwatchTrigger юнитов не двигает — рекурсии нет. */
function battleOverwatch(moverId) {
  if (!battle) return;
  const heroesBefore = heroStatesOf();
  const enemiesBefore = enemyStatesOf();
  const events = battle.overwatchTrigger?.(moverId) || [];
  if (!events.length) return;
  let crit = false;
  for (const ev of events) {
    const watcher = battle.unit(ev.watcherId);
    const target = battle.unit(ev.targetId);
    if (!watcher || !target) continue;
    battleShotFx(ev.watcherId, ev.targetId, ev.weapon, null);
    if (watcher.kind === 'hero') {
      /* как doAttack: герой бьёт эту цель — стоя разворачивается к ней */
      battleHeroFace.set(ev.watcherId, ev.targetId);
      heroClip(ev.watcherId, 'fire');
    } else {
      enemyClip(ev.watcherId, 'fire');
      battleEnemyLine(watcher, target);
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
     падения) и запись оседания снимается — иначе updateBattleDying продолжил
     бы тянуть его вниз уже стоящего */
  const dying = battleHeroDying.get(unitId);
  if (dying) {
    if (dying.node) dying.node.position.y = dying.groundY;
    battleHeroDying.delete(unitId);
  }
  if (typeof ctl.reset === 'function') ctl.reset();
  if (typeof ctl.setCombat === 'function') ctl.setCombat(true);
}

/* Умирающие враги: срок клипа смерти идёт по dt (темп не зависит от частоты
   кадров), и узел сводится к полу вместе с клипом, а не после него: корень
   клипа смерти теперь опускает сам клип (вертикальная дельта hips.position —
   player.js: retargetClip), но нижняя точка позы всё равно проверяется
   замером — так труп ложится ровно. Каждый кадр нижняя точка модели в текущей позе
   (Box3; скелетные меши держат габарит в кеше — пересчитываем перед замером)
   сводится на пол: узел опускается настолько, чтобы min.y лёг на groundY —
   уровень узла до смерти. Только вниз: висящую над полом модель опускаем,
   лежащую на полу не поднимаем (рука или винтовка могут чуть входить в пол).
   Вниз узел оседает тем же темпом, что приезд врага (config.combat.
   enemyMoveLerp), по dt. Клип доиграл (left = 0) — поза держится последним
   кадром, узел доходит до полу и запись замирает (settled). Узел лежит в
   записи, а не берётся из battleEnemies: после конца боя карта узлов
   обнуляется, а клип последнего врага ещё доигрывает под экраном итога. */
function updateBattleDying(dt) {
  /* враги и герои — один и тот же шаг оседания, разные карты записей */
  if (!battleDying.size && !battleHeroDying.size) return;
  const k = 1 - Math.exp(-BC_MOVE_LERP * dt);
  sinkDyingMap(battleDying, dt, k);
  sinkDyingMap(battleHeroDying, dt, k);
}

/* Оседание узлов одной карты (battleDying / battleHeroDying) на пол: тело
   шага, общее для врагов и упавших героев. dt — кадр, k — тот же темп
   приезда (BC_MOVE_LERP). Запись без узла снимается, settled пропускается. */
function sinkDyingMap(entries, dt, k) {
  for (const [id, entry] of entries) {
    const node = entry.node;
    if (!node) { entries.delete(id); continue; }
    if (entry.settled) continue;
    if (entry.left > 0) {
      entry.left = Math.max(0, entry.left - dt);
      entry.elapsed = Math.min(entry.total, entry.elapsed + dt);
    }
    /* замер в системе координат узла: на время меры возвращаем узел на пол
       (groundY), чтобы опущенность не влияла на габарит позы */
    const y = node.position.y;
    node.position.y = entry.groundY;
    node.updateMatrixWorld(true);
    /* замер только по тело-скинам: кольцо героя (markRing, лежит на полу) и
       винтовка в руке — не тело. Раньше Box3.setFromObject(node) включал кольцо:
       его min.y = пол → sink = 0, и герой «умирал» стоя в воздухе (у охранника
       кольца нет — там работало). */
    const box = new THREE.Box3();
    node.traverse(c => {
      if (!c.isSkinnedMesh || !c.geometry) return;
      c.computeBoundingBox();
      if (!c.boundingBox) return;
      box.union(c.boundingBox.clone().applyMatrix4(c.matrixWorld));
    });
    node.position.y = y;
    if (Number.isFinite(box.min.y)) entry.sink = Math.min(0, entry.groundY - box.min.y);
    const target = entry.groundY + entry.sink;
    node.position.y += (target - node.position.y) * k;
    if (entry.left <= 0 && entry.elapsed >= entry.total && Math.abs(target - node.position.y) <= BC_MOVE_SNAP) {
      node.position.y = target;
      entry.settled = true;
    }
  }
}

/* ── сетка и подсветка на полу ──────────────────────────────────────────── */
function cellCentreOf(grid, i, j) {
  return { x: grid.x0 + (i + 0.5) * grid.cell, z: grid.z0 + (j + 0.5) * grid.cell };
}

function cellAtPoint(grid, x, z) {
  const i = Math.floor((x - grid.x0) / grid.cell);
  const j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return null;
  return { i, j };
}

/* Достижимые клетки на оставшиеся AP: Дейкстра по восьми соседям от клетки
   героя. Цена шага — клетка × rules.apPerMeter, диагональ — × √2; AP дробные,
   поэтому сравнение точное, без округления вверх. Клетка юнита непроходима
   (ядро: занятость) — она в подсветку не попадает. Это подсказка, а решение
   всё равно за ядром: moveTo проверит свой путь, свои AP и занятость. */
const REACH_EPS = 1e-9;
function reachableCells(grid, unit, ap) {
  const w = grid.w, h = grid.h, cell = grid.cell;
  const perMeter = bcNum(COMBAT_RULES.apPerMeter, 1);
  const start = cellAtPoint(grid, unit.x, unit.z);
  if (!start) return [];
  const total = w * h;
  const cost = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const hf = [], hv = [];
  const startIndex = start.j * w + start.i;
  const centre = cellCentreOf(grid, start.i, start.j);
  cost[startIndex] = Math.hypot(centre.x - unit.x, centre.z - unit.z) * perMeter;
  heapPush(hf, hv, cost[startIndex], startIndex);
  const out = [];
  const occupiedBy = function (i, j) { return battle.isCellOccupied(i, j, unit.id); };
  while (hf.length) {
    const f = heapPop(hf, hv);
    const v = f.v;
    if (f.f > cost[v]) continue;
    if (cost[v] > ap + REACH_EPS) continue;
    const ci = v % w, cj = Math.floor(v / w);
    if (!occupiedBy(ci, cj)) out.push({ i: ci, j: cj });
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const nb = j * w + i;
      if (grid.blocked[nb]) continue;
      if (occupiedBy(i, j)) continue;
      const step = cell * perMeter * (di !== 0 && dj !== 0 ? SQRT2 : 1);
      const next = cost[v] + step;
      if (next >= cost[nb]) continue;
      if (next > ap + REACH_EPS) continue;
      cost[nb] = next;
      heapPush(hf, hv, next, nb);
    }
  }
  return out;
}

/* Клетки в укрытии — одним правилом с ядром: сетка боя уже помечает клетки,
   у которых со стеной, перегородкой или коллидером общая сторона (ядро:
   withCoverCells). Подсветка показывает ровно то, что считает укрытие, а не
   свою копию правила. */
function coverCells(grid) {
  const out = [];
  if (!grid) return out;
  const flags = grid.coverCells;
  for (let j = 0; j < grid.h; j += 1) {
    for (let i = 0; i < grid.w; i += 1) {
      const index = j * grid.w + i;
      if (grid.blocked[index]) continue;
      /* сетка старого снапшота без флагов: клетка у стены считается так же */
      if (flags) { if (flags[index]) out.push({ i, j }); continue; }
      for (const [di, dj] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ni = i + di, nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
        if (grid.blocked[nj * grid.w + ni]) { out.push({ i, j }); break; }
      }
    }
  }
  return out;
}

/* очередь A* для подсветки: по f, параллельные массивы — как в nav.js */
function heapPush(hf, hv, f, v) {
  hf.push(f); hv.push(v);
  let c = hf.length - 1;
  while (c > 0) {
    const p = (c - 1) >> 1;
    if (hf[p] <= hf[c]) break;
    const tf = hf[p]; hf[p] = hf[c]; hf[c] = tf;
    const tv = hv[p]; hv[p] = hv[c]; hv[c] = tv;
    c = p;
  }
}

function heapPop(hf, hv) {
  const f = hf[0], v = hv[0];
  const lastF = hf.pop(), lastV = hv.pop();
  if (hf.length) {
    hf[0] = lastF; hv[0] = lastV;
    let p = 0;
    for (;;) {
      const l = p * 2 + 1, r = l + 1;
      let m = p;
      if (l < hf.length && hf[l] < hf[m]) m = l;
      if (r < hf.length && hf[r] < hf[m]) m = r;
      if (m === p) break;
      const tf = hf[p]; hf[p] = hf[m]; hf[m] = tf;
      const tv = hv[p]; hv[p] = hv[m]; hv[m] = tv;
      p = m;
    }
  }
  return { f, v };
}

/* Слой подсветки одного вида: своя геометрия (её пересобирают на каждый ход)
   и свой материал из config.combat.cells */
function makeCellLayer(kind) {
  const style = BC_CELLS[kind] && typeof BC_CELLS[kind] === 'object' ? BC_CELLS[kind] : {};
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(typeof style.color === 'string' ? style.color : '#37e6ff'),
    transparent: true,
    opacity: bcNum(style.opacity, .2),
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
  mesh.position.y = bcNum(style.lift, .02);
  mesh.renderOrder = 3;
  mesh.visible = false;
  return mesh;
}

/* Квадраты по клеткам одной геометрией: четыре вершины и два треугольника на
   клетку. Клетка обрезается прямоугольником комнаты (battleRectBox): сетка ядра
   округляет число клеток вверх, и крайняя клетка могла бы лечь за стену. От
   клетки, у которой за рамкой не осталось площади, вершин нет — подсветка не
   выходит за комнату ни на сантиметр. Пустой список — слой погашен. */
const CELL_MIN_SIDE = 1e-4;      /* м: остаток клетки меньше этого не виден */

function setCellLayer(mesh, cells, grid) {
  if (!mesh) return;
  const list = Array.isArray(cells) ? cells : [];
  if (!list.length) { mesh.visible = false; return; }
  const half = grid.cell / 2;
  const box = battleRectBox;
  const positions = [];
  const indices = [];
  for (let k = 0; k < list.length; k += 1) {
    const cell = list[k];
    if (!cell) continue;
    const centre = cellCentreOf(grid, cell.i, cell.j);
    let x0 = centre.x - half, x1 = centre.x + half;
    let z0 = centre.z - half, z1 = centre.z + half;
    if (box) {
      if (x0 < box.x0) x0 = box.x0;
      if (x1 > box.x1) x1 = box.x1;
      if (z0 < box.z0) z0 = box.z0;
      if (z1 > box.z1) z1 = box.z1;
    }
    if (!(x1 - x0 > CELL_MIN_SIDE) || !(z1 - z0 > CELL_MIN_SIDE)) continue;
    const b = positions.length / 3;
    positions.push(x0, 0, z0, x1, 0, z0, x1, 0, z1, x0, 0, z1);
    indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  if (!indices.length) { mesh.visible = false; return; }
  const geometry = mesh.geometry;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(indices), 1));
  geometry.computeBoundingSphere();
  mesh.visible = true;
}

/* Сетка 1 м на весь прямоугольник боя: один LineSegments на бой. Линии тоже
   обрезаны рамкой комнаты (battleRectBox) — сетка не рисует полосу за стеной,
   даже если ядро округлило число клеток вверх. */
function buildBattleGridLines(grid) {
  const lift = bcNum(BC_GRID.lift, .012);
  const points = [];
  const pushLine = (x0, z0, x1, z1) => {
    points.push(x0, 0, z0, x1, 0, z1);
  };
  const box = battleRectBox;
  const gx0 = grid.x0, gz0 = grid.z0;
  const gx1 = grid.x0 + grid.w * grid.cell;
  const gz1 = grid.z0 + grid.h * grid.cell;
  const x0 = box ? Math.max(gx0, box.x0) : gx0;
  const z0 = box ? Math.max(gz0, box.z0) : gz0;
  const x1 = box ? Math.min(gx1, box.x1) : gx1;
  const z1 = box ? Math.min(gz1, box.z1) : gz1;
  if (!(x1 > x0) || !(z1 > z0)) return new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
  for (let i = 0; ; i += 1) {
    const x = gx0 + i * grid.cell;
    if (x > x1) break;
    if (x >= x0) pushLine(x, z0, x, z1);
  }
  for (let j = 0; ; j += 1) {
    const z = gz0 + j * grid.cell;
    if (z > z1) break;
    if (z >= z0) pushLine(x0, z, x1, z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(points), 3));
  const material = new THREE.LineBasicMaterial({
    color: new THREE.Color(typeof BC_GRID.color === 'string' ? BC_GRID.color : '#8cc8ff'),
    transparent: true,
    opacity: bcNum(BC_GRID.opacity, .16),
    depthWrite: false
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.position.y = lift;
  lines.renderOrder = 2;
  return lines;
}

function buildBattleOverlay() {
  if (!battle || !battle.grid || battleOverlay) return;
  battleOverlay = new THREE.Group();
  battleOverlay.name = 'battle:overlay';
  /* слой подсветки не участвует в выборе цели лучом: он лежит на полу между
     камерой и моделями и перехватывал бы клик по врагу */
  battleOverlay.userData.noPick = true;
  battleOverlay.position.y = battleDeckY;
  scene.add(battleOverlay);
  battleOverlay.add(buildBattleGridLines(battle.grid));
  battleLayers = {
    move: makeCellLayer('move'),
    cover: makeCellLayer('cover'),
    target: makeCellLayer('target'),
    blocked: makeCellLayer('blocked'),
    /* клетки рывка: их же подсвечивает выбор способности с effect.pickCell */
    charge: makeCellLayer('charge')
  };
  for (const key of Object.keys(battleLayers)) battleOverlay.add(battleLayers[key]);
  battleOverlay.scale.set(1, 1, 1);
}

function dropBattleOverlay() {
  if (!battleOverlay) return;
  battleOverlay.traverse(function (node) {
    if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
    if (node.material && typeof node.material.dispose === 'function') node.material.dispose();
  });
  scene.remove(battleOverlay);
  battleOverlay = null;
  battleLayers = null;
}

/* ── полоски HP над юнитами ────────────────────────────────────────────────
   Полоска (тёмная рамка + градиентная заливка) и число «hp / maxHp» — DOM-слой
   экрана боя (src/ui2/combat.js: setUnitHp): меши в сцене не нужны, значит их
   не надо и удалять при выходе из боя. Движок каждый кадр проецирует точку над
   узлом (config.combat.bars.heightM) в экранные px — тем же способом, что
   всплывающее число урона (showBattleHitNumber). Мигание лежачего идёт по dt
   от config.combat.bars.blinkMs и уходит на экран флагом dim. */

/* ── эффекты выстрела и линии наведения ────────────────────────────────────
   Всё процедурное: файлов нет, геометрия создаётся в момент выстрела и уходит
   по своему сроку (config.combat.fx.*Ms) — в сцене эффекты не копятся.
   Одна группа на бой помечена userData.noPick: трассер, вспышка, искры и
   линии не участвуют в выборе цели лучом (enemyAtPointer), как слой сетки
   (battle:overlay). Сроки тикают по dt, поэтому темп эффектов не зависит от
   частоты кадров. */
let battleFxGroup = null;
let battlePathLine = null;      /* пунктир пути под курсором (LineDashedMaterial) */
let battleAimLine = null;       /* линия выстрела по врагу под курсором */
let battleFxMats = null;        /* материалы линий, вспышки и искр — один набор на бой */
const battleFxItems = [];       /* живые эффекты: { node, age, ttl, update } */

/* Материал линии: поверх сцены (depthTest: false), чтобы трассер и пунктир не
   тонули в полу и мебели, и без записи глубины. */
function fxLineMaterial(color, width) {
  return new THREE.LineBasicMaterial({
    color: new THREE.Color(typeof color === 'string' && color ? color : '#ffffff'),
    linewidth: bcNum(width, 1),
    transparent: true,
    depthTest: false,
    depthWrite: false
  });
}

function battleFxBuild() {
  if (battleFxGroup) return battleFxGroup;
  const tracerColor = typeof BC_FX.tracerColor === 'string' ? BC_FX.tracerColor : '#ffe9b0';
  const flashColor = typeof BC_FX.flashColor === 'string' ? BC_FX.flashColor : '#fff4d0';
  const aimColor = typeof BC_AIM.color === 'string' ? BC_AIM.color : '#4dff9a';
  const aimBlocked = typeof BC_AIM.blockedColor === 'string' ? BC_AIM.blockedColor : '#ff4d4d';
  battleFxMats = {
    /* пунктир пути: dashSize/gapSize в метрах — из config.combat.pathLine */
    path: new THREE.LineDashedMaterial({
      color: new THREE.Color(typeof BC_PATH.color === 'string' ? BC_PATH.color : '#37e6ff'),
      dashSize: bcNum(BC_PATH.dashSize, .25),
      gapSize: bcNum(BC_PATH.gapSize, .15),
      linewidth: bcNum(BC_PATH.width, 1),
      transparent: true,
      depthTest: false,
      depthWrite: false
    }),
    aim: fxLineMaterial(aimColor, BC_AIM.width),
    aimBlocked: fxLineMaterial(aimBlocked, BC_AIM.width),
    tracer: fxLineMaterial(tracerColor, BC_FX.tracerWidth),
    /* вспышка — спрайт: сам поворачивается к камере, виден с любого азимута */
    flash: new THREE.SpriteMaterial({
      color: new THREE.Color(flashColor),
      transparent: true,
      depthTest: false,
      depthWrite: false
    }),
    spark: new THREE.PointsMaterial({
      color: new THREE.Color(flashColor),
      size: bcNum(BC_FX.sparkSizeM, .06),
      sizeAttenuation: true,
      transparent: true,
      depthTest: false,
      depthWrite: false
    })
  };
  battleFxGroup = new THREE.Group();
  battleFxGroup.name = 'battle:fx';
  battleFxGroup.userData.noPick = true;
  battlePathLine = new THREE.Line(new THREE.BufferGeometry(), battleFxMats.path);
  battlePathLine.frustumCulled = false;      /* геометрия переписывается каждый кадр наведения */
  battlePathLine.renderOrder = 9;
  battlePathLine.userData.noPick = true;     /* луч выбора цели линию не цепляет */
  battlePathLine.visible = false;
  battleAimLine = new THREE.Line(new THREE.BufferGeometry(), battleFxMats.aim);
  battleAimLine.frustumCulled = false;
  battleAimLine.renderOrder = 9;
  battleAimLine.userData.noPick = true;
  battleAimLine.visible = false;
  battleFxGroup.add(battlePathLine);
  battleFxGroup.add(battleAimLine);
  scene.add(battleFxGroup);
  return battleFxGroup;
}

/* Конец боя: живые эффекты и материалы уходят вместе с группой */
function battleFxDrop() {
  battleFxItems.length = 0;
  if (battleFxGroup) {
    battleFxGroup.traverse(function (node) {
      if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
    });
    scene.remove(battleFxGroup);
  }
  battleFxGroup = null;
  battlePathLine = null;
  battleAimLine = null;
  if (battleFxMats) {
    for (const key of Object.keys(battleFxMats)) {
      const mat = battleFxMats[key];
      if (mat && typeof mat.dispose === 'function') mat.dispose();
    }
    battleFxMats = null;
  }
}

/* Снять один эффект: из группы, из списка и с освобождением его геометрии.
   Материалы общие на бой — они живут до конца боя (battleFxDrop). */
function fxRemove(item) {
  const at = battleFxItems.indexOf(item);
  if (at >= 0) battleFxItems.splice(at, 1);
  const node = item.node;
  if (!node) return;
  if (node.parent) node.parent.remove(node);
  if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
}

/* Завести эффект: срок ttl секунд, update(dt, node) — своя анимация (искры).
   Одновременно живых объектов не больше config.combat.fx.maxActive: самый
   старый уходит сразу, очередь эффектов не растёт. */
function fxAdd(node, ttl, update) {
  battleFxBuild();
  const max = Math.max(1, Math.round(bcNum(BC_FX.maxActive, 8)));
  while (battleFxItems.length >= max) fxRemove(battleFxItems[0]);
  node.renderOrder = 10;
  node.userData.noPick = true;
  battleFxGroup.add(node);
  battleFxItems.push({ node, age: 0, ttl: Math.max(0, ttl) / 1000, update: update || null });
}

/* Отрезок в мире: два конца, своя геометрия (у каждой линии свой срок) */
function fxLineBetween(from, to, material) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    from.x, from.y, from.z, to.x, to.y, to.z
  ]), 3));
  const line = new THREE.Line(geometry, material);
  line.frustumCulled = false;
  return line;
}

/* Трассер: тонкая яркая линия из ствола в цель, живёт fx.tracerMs */
function fxTracer(from, to) {
  battleFxBuild();
  fxAdd(fxLineBetween(from, to, battleFxMats.tracer), bcNum(BC_FX.tracerMs, 150), null);
}

/* Вспышка: маленький спрайт в точке выстрела (или попадания в ближнем бою) */
function fxFlash(point) {
  battleFxBuild();
  const sprite = new THREE.Sprite(battleFxMats.flash);
  const size = bcNum(BC_FX.flashSizeM, .32);
  sprite.scale.set(size, size, 1);
  sprite.position.set(point.x, point.y, point.z);
  fxAdd(sprite, bcNum(BC_FX.flashMs, 80), null);
}

/* Искры: fx.sparkCount точек разлетаются от точки попадания за fx.sparkMs
   (скорость — fx.sparkSpeed, м/с). Движение по dt. */
function fxSparks(point) {
  battleFxBuild();
  const count = Math.max(0, Math.round(bcNum(BC_FX.sparkCount, 6)));
  if (!count) return;
  const speed = bcNum(BC_FX.sparkSpeed, 2.4);
  const positions = new Float32Array(count * 3);
  const velocity = new Float32Array(count * 3);
  for (let k = 0; k < count; k += 1) {
    /* направление — случайное в шаре: разлёт во все стороны от попадания */
    let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) { dx = 0; dy = 1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
    velocity[k * 3] = dx * speed;
    velocity[k * 3 + 1] = dy * speed;
    velocity[k * 3 + 2] = dz * speed;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const points = new THREE.Points(geometry, battleFxMats.spark);
  points.position.set(point.x, point.y, point.z);
  fxAdd(points, bcNum(BC_FX.sparkMs, 250), function (dt, node) {
    const attr = node.geometry.getAttribute('position');
    for (let k = 0; k < attr.count; k += 1) {
      attr.setXYZ(k,
        attr.getX(k) + velocity[k * 3] * dt,
        attr.getY(k) + velocity[k * 3 + 1] * dt,
        attr.getZ(k) + velocity[k * 3 + 2] * dt);
    }
    attr.needsUpdate = true;
  });
}

/* Кадр боя: сроки эффектов идут по dt, отработавший уходит из сцены */
function updateBattleFx(dt) {
  if (!battleFxItems.length) return;
  for (let i = battleFxItems.length - 1; i >= 0; i -= 1) {
    const item = battleFxItems[i];
    item.age += dt;
    if (item.update) item.update(dt, item.node);
    if (item.age >= item.ttl) fxRemove(item);
  }
}

/* Ближний бой: оружие с band «melee», способность с дальностью в одну клетку
   или природное оружие врага короче клетки. Числа — из данных боя. */
function battleShotIsMelee(unit, weaponId, abilityId) {
  const weapons = COMBAT_DATA.weapons && typeof COMBAT_DATA.weapons === 'object' ? COMBAT_DATA.weapons : {};
  const weapon = weaponId && weapons[weaponId] ? weapons[weaponId] : null;
  if (weapon && typeof weapon.band === 'string') return weapon.band === 'melee';
  const cell = battle && battle.grid ? battle.grid.cell : 0;
  const def = abilityId ? abilityDefOf(abilityId, unit) : null;
  if (def && Number.isFinite(def.range)) return cell > 0 && def.range <= cell + 1e-9;
  const natural = unit && unit.natural;
  return !!(natural && Number.isFinite(natural.range) && cell > 0 && natural.range <= cell + 1e-9);
}

/* Выстрел: трассер из ствола (позиция стрелка на высоте aimHeightM) в цель
   (высота попадания — fx.chestM), вспышка у ствола, искры в точке попадания.
   Ближний бой — одна вспышка у цели: ни трассера, ни искр. Цель своей
   стороны (лечение, бафф) — не выстрел. Звук выстрела — здесь же: одна
   точка на все удары и способности по противнику (у героя и врага). */
function battleShotFx(shooterId, targetId, weaponId, abilityId) {
  if (!battle) return;
  const shooter = battle.unit(shooterId);
  const target = battle.unit(targetId);
  if (!shooter || !target || shooter.side === target.side) return;
  Audio.play('shot');
  const deck = battleDeckY;
  const muzzle = { x: shooter.x, y: deck + BC_AIM_HEIGHT, z: shooter.z };
  const impact = { x: target.x, y: deck + bcNum(BC_FX.chestM, 1.2), z: target.z };
  if (battleShotIsMelee(shooter, weaponId, abilityId)) { fxFlash(impact); return; }
  fxTracer(muzzle, impact);
  fxFlash(muzzle);
  fxSparks(impact);
}

/* ── линии под курсором: пунктир пути и линия выстрела ── */
function hideBattleTargeting() {
  if (battlePathLine) battlePathLine.visible = false;
  if (battleAimLine) battleAimLine.visible = false;
}

/* Пунктир пути по центрам клеток: цвет, dashSize, gapSize и ширина — из
   config.combat.pathLine, высота — палуба боя + pathLine.lift. */
function showBattlePathLine(cells) {
  battleFxBuild();
  if (!cells || cells.length < 2 || !battle || !battle.grid) {
    if (battlePathLine) battlePathLine.visible = false;
    return;
  }
  const lift = battleDeckY + bcNum(BC_PATH.lift, .04);
  const positions = new Float32Array(cells.length * 3);
  for (let k = 0; k < cells.length; k += 1) {
    const centre = cellCentreOf(battle.grid, cells[k].i, cells[k].j);
    positions[k * 3] = centre.x;
    positions[k * 3 + 1] = lift;
    positions[k * 3 + 2] = centre.z;
  }
  const geometry = battlePathLine.geometry;
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  /* без пересчёта расстояний LineDashedMaterial рисует сплошную линию */
  battlePathLine.computeLineDistances();
  battlePathLine.visible = true;
}

/* Линия выстрела от героя до цели на высоте aimHeightM: зелёная при прямой
   видимости, красная — за стеной. Цвета — config.combat.aimLine. */
function showBattleAimLine(fromUnit, toUnit, los) {
  battleFxBuild();
  if (!fromUnit || !toUnit || !battleAimLine) {
    if (battleAimLine) battleAimLine.visible = false;
    return;
  }
  const lift = battleDeckY + BC_AIM_HEIGHT;
  const geometry = battleAimLine.geometry;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    fromUnit.x, lift, fromUnit.z,
    toUnit.x, lift, toUnit.z
  ]), 3));
  geometry.computeBoundingSphere();
  battleAimLine.material = los ? battleFxMats.aim : battleFxMats.aimBlocked;
  battleAimLine.visible = true;
}

/* Линия врага по его выстрелу: видно, кто в кого бьёт. Живёт
   config.combat.aimLine.enemyMs, цвет — по прямой видимости, как у героя. */
function battleEnemyLine(shooter, target) {
  if (!battle || !shooter || !target || shooter.side === target.side) return;
  battleFxBuild();
  const lift = battleDeckY + BC_AIM_HEIGHT;
  const from = { x: shooter.x, y: lift, z: shooter.z };
  const to = { x: target.x, y: lift, z: target.z };
  const los = battleLineOfSight(shooter, target, null);
  fxAdd(fxLineBetween(from, to, los ? battleFxMats.aim : battleFxMats.aimBlocked),
    bcNum(BC_AIM.enemyMs, 600), null);
}

/* Клетки прямой (Брезенхэм) между двумя клетками, включая обе крайние */
function lineCellsOf(from, to) {
  const cells = [];
  let i = from.i, j = from.j;
  const dx = Math.abs(to.i - from.i), dy = Math.abs(to.j - from.j);
  const sx = from.i < to.i ? 1 : -1, sy = from.j < to.j ? 1 : -1;
  let err = dx - dy;
  for (let guard = 0; guard <= dx + dy + 1; guard += 1) {
    cells.push({ i, j });
    if (i === to.i && j === to.j) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; i += sx; }
    if (e2 < dx) { err += dx; j += sy; }
  }
  return cells;
}

/* Прямая видимость между юнитами. Источники по старшинству: прогноз ядра
   (поле los/canAttack — то же правило, по которому удар разрешён или запрещён),
   метод ядра hasLineOfSight (после разделения препятствий на стены и укрытия),
   затем свой расчёт по клеткам прямой: стена на любой промежуточной клетке
   линию выстрела отменяет (grid.wallBlocked, без него — общий blocked). */
function battleLineOfSight(a, b, forecast) {
  if (!a || !b) return true;
  if (forecast && typeof forecast.los === 'boolean') return forecast.los;
  if (forecast && typeof forecast.canAttack === 'boolean') return forecast.canAttack;
  if (battle && typeof battle.hasLineOfSight === 'function') {
    const los = battle.hasLineOfSight(a.x, a.z, b.x, b.z);
    if (typeof los === 'boolean') return los;
  }
  const grid = battle && battle.grid;
  if (!grid) return true;
  let walls = grid.wallBlocked;
  if (walls && typeof walls.some === 'function' && !walls.some(function (v) { return v; })) walls = null;
  const solid = walls || grid.blocked;
  const from = cellAtPoint(grid, a.x, a.z);
  const to = cellAtPoint(grid, b.x, b.z);
  if (!from || !to) return true;
  const cells = lineCellsOf(from, to);
  for (let k = 1; k < cells.length - 1; k += 1) {
    const c = cells[k];
    if (solid[c.j * grid.w + c.i]) return false;
  }
  return true;
}

/* Путь до клетки под курсором — тем же правилом, что ходит ядро: восемь
   соседей, диагональ √2, стены и чужие клетки не проходимы, цена шага —
   rules.apPerMeter. Дейкстра (он же A* с нулевой эвристикой), потому что нам
   нужен сам путь, а ядро отдаёт только цену (moveCost). null — пути нет.
   Повторяет расчёт ядра, а не заменяет его: решение всё равно за moveTo. */
function battlePathCells(unit, target) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !target) return null;
  if (!Number.isInteger(target.i) || !Number.isInteger(target.j)) return null;
  const w = grid.w, h = grid.h;
  if (target.i < 0 || target.j < 0 || target.i >= w || target.j >= h) return null;
  const start = cellAtPoint(grid, unit.x, unit.z);
  if (!start) return null;
  const goal = target.j * w + target.i;
  if (grid.blocked[goal]) return null;
  if (battle.isCellOccupied(target.i, target.j, unit.id)) return null;
  const startIndex = start.j * w + start.i;
  const total = w * h;
  const cost = new Float64Array(total).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(total).fill(-1);
  const hf = [], hv = [];
  cost[startIndex] = 0;
  heapPush(hf, hv, 0, startIndex);
  const perMeter = bcNum(COMBAT_RULES.apPerMeter, 1);
  while (hf.length) {
    const f = heapPop(hf, hv);
    const v = f.v;
    if (f.f > cost[v]) continue;
    if (v === goal) break;
    const ci = v % w, cj = Math.floor(v / w);
    for (const [di, dj] of BATTLE_NEIGHBOURS) {
      const i = ci + di, j = cj + dj;
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const nb = j * w + i;
      if (grid.blocked[nb]) continue;
      /* диагональ не срезает угол: как в nav.js findPath, которым ходит ядро */
      if (di !== 0 && dj !== 0 && (grid.blocked[cj * w + i] || grid.blocked[j * w + ci])) continue;
      if (nb !== goal && battle.isCellOccupied(i, j, unit.id)) continue;
      const step = grid.cell * perMeter * (di !== 0 && dj !== 0 ? SQRT2 : 1);
      const next = cost[v] + step;
      if (next >= cost[nb]) continue;
      cost[nb] = next;
      prev[nb] = v;
      heapPush(hf, hv, next, nb);
    }
  }
  if (!(cost[goal] < Number.POSITIVE_INFINITY)) return null;
  const cells = [];
  for (let cur = goal; cur !== -1; cur = prev[cur]) {
    cells.push({ i: cur % w, j: Math.floor(cur / w) });
    if (cells.length > total) return null;
  }
  cells.reverse();
  return cells;
}

/* Узел юнита в сцене: герой живёт в участнике группы, враг — в карте узлов */
function battleUnitNode(id) {
  const hero = battleHeroes && battleHeroes[id];
  if (hero && hero.ctl && hero.ctl.root) return hero.ctl.root;
  return battleEnemies ? battleEnemies[id] : null;
}

/* Каждый кадр боя: экранные px полоски и числа HP (юниты двигаются ходами).
   Место над головой — config.combat.bars.heightM, как у числа урона; точка
   проецируется камерой в px и уходит на экран (setUnitHp) — рисует только он.
   Лежачий (downed) — серый и мигает по dt от blinkMs (флаг dim), а не по
   числу кадров: темп тот же при любой частоте. Мёртвых в список не берём —
   экран убирает их элементы сам (id, которых нет в списке). Полоска идёт за
   узлом модели, а не за клеткой: модель врага едет к клетке плавно
   (updateBattleNodes), и полоска не убегает вперёд неё. Вне боя список пуст —
   слой экрана очищается. */
function updateBattleBars(dt) {
  const screen = Battle.screen;
  if (!screen || typeof screen.setUnitHp !== 'function') return;
  if (!battle) { screen.setUnitHp([]); return; }
  battleBarClock += dt;
  const lift = bcNum(BC_BARS.heightM, 2.05);
  const blink = Math.max(0, bcNum(BC_BARS.blinkMs, 500)) / 1000;
  const blinkOn = !(blink > 0) || Math.floor(battleBarClock / blink) % 2 === 0;
  const list = [];
  for (const unit of battle.units) {
    if (!unit || unit.dead) continue;
    const node = battleUnitNode(unit.id);
    if (!node) continue;
    const y = Math.max(node.position.y, battleDeckY) + lift;
    const v = new THREE.Vector3(node.position.x, y, node.position.z).project(camera);
    /* точка за камерой или в бесконечности — экранных px нет, полоску не лепим */
    if (!(v.z > -1 && v.z < 1)) continue;
    const downed = !!unit.downed;
    list.push({
      id: unit.id,
      x: (v.x * 0.5 + 0.5) * innerWidth,
      y: (-v.y * 0.5 + 0.5) * innerHeight,
      hp: unit.hp,
      maxHp: unit.maxHp,
      side: unit.side === 'party' ? 'party' : 'enemy',
      downed: downed,
      dead: !!unit.dead,
      /* мигание павшего уходит на экран флагом dim, таймер — по dt выше */
      dim: downed && !blinkOn
    });
  }
  screen.setUnitHp(list);
}

function refreshBattleHighlights() {
  if (!battle || !battleLayers) return;
  const grid = battle.grid;
  if (!grid) return;
  const cur = battle.current();
  const canAct = !!cur && cur.kind === 'hero' && !battleBusy && !battleResult;
  const charge = battleChargeCells();
  /* пока выбирается клетка рывка, подсвечена она: шаг и укрытия не мешают */
  setCellLayer(battleLayers.move, canAct && charge === null ? reachableCells(grid, cur, cur.ap) : [], grid);
  setCellLayer(battleLayers.charge, canAct && charge ? charge : [], grid);
  setCellLayer(battleLayers.cover, canAct && charge === null ? coverCells(grid) : [], grid);
  setCellLayer(battleLayers.target, battleHoverCell ? [battleHoverCell] : [], grid);
  setCellLayer(battleLayers.blocked, battleFlashCells, grid);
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
function abilityDefOf(id, unit) {
  const heroes = COMBAT_DATA.abilities && typeof COMBAT_DATA.abilities === 'object' ? COMBAT_DATA.abilities : {};
  const enemies = COMBAT_DATA.enemyAbilities && typeof COMBAT_DATA.enemyAbilities === 'object' ? COMBAT_DATA.enemyAbilities : {};
  const found = unit && unit.kind === 'hero' ? (heroes[id] || enemies[id]) : (enemies[id] || heroes[id]);
  return found && typeof found === 'object' ? found : null;
}

/* Оружие в руках: слот атаки на каждую руку, но двуручное (заняло обе руки —
   один и тот же ключ) даёт один слот. Порядок — правая, левая. */
function battleWeaponsOf(unit) {
  const out = [];
  const data = COMBAT_DATA.weapons && typeof COMBAT_DATA.weapons === 'object' ? COMBAT_DATA.weapons : {};
  const hands = unit && unit.weapons ? unit.weapons : {};
  const seen = [];
  for (const hand of ['handR', 'handL']) {
    const key = hands[hand];
    if (typeof key !== 'string' || !key) continue;
    if (seen.indexOf(key) >= 0) continue;
    const def = data[key];
    if (!def || typeof def !== 'object') continue;
    seen.push(key);
    out.push({ hand, key, def });
  }
  return out;
}

/* Выбранное оружие атаки: рука из выбора слота, по умолчанию правая */
function selectedAttackHand() {
  if (!battleSelected || battleSelected.kind !== 'attack') return null;
  return battleSelected.hand || 'handR';
}

/* Выбор действия для прогноза: способность из слота, иначе рука выбранной
   атаки. Одно правило на наведение на поле и на карточку очереди ходов. */
function battleForecastOptions() {
  if (!battleSelected) return undefined;
  if (battleSelected.kind === 'ability') return { ability: battleSelected.id };
  const hand = selectedAttackHand();
  return hand ? { weaponSlot: hand } : undefined;
}

/* Дальность действия в метрах — для строки прогноза «вне дальности»: ядро
   отдаёт cover и dc, а расстоянию с дальностью учит данные (combat.json →
   weapons.*.range, abilities.*.range). Числа здесь не свои — только чтение. */
function battleReachOf(unit, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const hand = typeof opts.weaponSlot === 'string' ? opts.weaponSlot : 'handR';
  const arms = battleWeaponsOf(unit);
  const arm = arms.find(function (a) { return a.hand === hand; }) || arms[0];
  let reach = arm ? bcNum(arm.def.range, 0) : 0;
  if (typeof opts.ability === 'string' && opts.ability) {
    const def = abilityDefOf(opts.ability, unit);
    const abilityReach = bcNum(def && def.range, 0);
    if (abilityReach > reach) reach = abilityReach;
  }
  return reach;
}

/* Цена действия в ОД — для строки «не хватает ОД»: атака стоит rules.attackAp,
   способность — свой ap из combat.json. */
function battleActionCost(unit, options) {
  const opts = options && typeof options === 'object' ? options : {};
  if (typeof opts.ability === 'string' && opts.ability) {
    const def = abilityDefOf(opts.ability, unit);
    return bcNum(def && def.ap, 0);
  }
  return bcNum(COMBAT_RULES.attackAp, 0);
}

/* Рывок с выбором клетки: у способности effect.pickCell и effect.move — её
   цель не юнит, а клетка на сетке, по клику она сразу не срабатывает */
function isCellAbility(id, unit) {
  const def = abilityDefOf(id, unit);
  const effect = def && def.effect && typeof def.effect === 'object' ? def.effect : null;
  if (!effect || effect.pickCell !== true) return false;
  return Number.isFinite(effect.move) && effect.move > 0;
}

/* Павший союзник вплотную — цель подъёма. Расстояние то же, что проверяет
   ядро (core.js: revive — cellDistance ≤ rules.gridCellM): юниты стоят в
   центрах клеток, поэтому сосед по стороне отстоит ровно на gridCellM. */
function battleReviveTargetOf(unit) {
  if (!battle || !unit || !battle.grid) return null;
  const cell = bcNum(COMBAT_RULES.gridCellM, 1) || 1;
  let best = null;
  for (const other of battle.units) {
    if (!other || other.id === unit.id) continue;
    if (other.side !== unit.side || !other.downed || other.dead) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (gap > cell + REACH_EPS) continue;
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* Восемь слотов панели: атака (по слоту на руку с оружием — с именем оружия и
   его дальностью), дальше способности класса этого героя, последним — подъём
   павшего союзника вплотную. Пустые слоты экран дорисует сам. */
function battleSlotsOf(unit) {
  const out = [];
  const attackAp = bcNum(COMBAT_RULES.attackAp, 0);
  const attackHand = selectedAttackHand();
  const arms = battleWeaponsOf(unit);
  if (!arms.length) {
    out.push({
      kind: 'attack',
      id: 'attack',
      hand: 'handR',
      label: 'combat.attack',
      hint: 'combat.attack_hint',
      ap: attackAp,
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      noWeapon: true,
      selected: false
    });
  }
  for (const arm of arms) {
    out.push({
      kind: 'attack',
      id: 'attack',
      hand: arm.hand,
      /* подпись несёт, чем бьём и насколько далеко: «Атака · КФ-стинг (1 м)» */
      label: 'combat.attack_weapon',
      vars: { name: arm.def.name, n: bcNum(arm.def.range, 0) },
      hint: 'combat.attack_hint',
      ap: attackAp,
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      noWeapon: false,
      selected: attackHand === arm.hand
    });
  }
  /* способности — из самого юнита: в бою их кладёт ядро (unit.abilities),
     вне боя — класс героя в peaceHeroUnit; карта battleAbilities (пишется на
     старте боя) остаётся запасным путём, как было */
  const ids = Array.isArray(unit.abilities)
    ? unit.abilities
    : ((battleAbilities && battleAbilities[unit.id]) || []);
  for (const id of ids) {
    const def = abilityDefOf(id, unit);
    if (!def) continue;
    out.push({
      kind: 'ability',
      id,
      label: def.name,
      hint: def.desc,
      ap: bcNum(def.ap, 0),
      cooldown: Math.max(0, Math.round(Number(unit.cooldowns && unit.cooldowns[id]) || 0)),
      usedOnce: Array.isArray(unit.usedOnce) && unit.usedOnce.indexOf(id) >= 0,
      oncePerBattle: def.oncePerBattle === true,
      requiresStill: !!(def.effect && def.effect.requiresStill),
      target: typeof def.target === 'string' ? def.target : 'self',
      /* рывок целится в клетку: ждёт клика по сетке, а не цели-юниту */
      picksCell: isCellAbility(id, unit),
      selected: !!battleSelected && battleSelected.kind === 'ability' && battleSelected.id === id
    });
  }
  /* подъём павшего: не способность класса, а действие у лежащего рядом
     союзника. Цену AP, долю HP и дальность считает ядро (rules.reviveAp,
     reviveHpPercent, gridCellM), движок только выставляет слот и аптечку */
  const fallen = battleReviveTargetOf(unit);
  if (fallen) {
    out.push({
      kind: 'revive',
      id: 'revive',
      target: fallen.id,
      label: 'combat.revive',
      vars: { name: battleNameOf(fallen) },
      hint: 'combat.revive_hint',
      ap: bcNum(COMBAT_RULES.reviveAp, 0),
      cooldown: 0,
      usedOnce: false,
      oncePerBattle: false,
      requiresStill: false,
      needsMedkit: true,
      selected: false
    });
  }
  return out;
}

/* Состояние юнита в очереди — ключ словаря («лежит без сознания» / «мёртв»).
   В строю — null: строка состояния не показывается. */
function battleQueueStateOf(unit) {
  if (!unit) return null;
  if (unit.dead) return 'combat.state_dead';
  return unit.downed ? 'combat.state_downed' : null;
}

/* От кого смотрим укрытие и фланг юнита очереди. Враг — от текущего героя
   (его выбранное действие), в ход врага — от первого живого героя. Свой —
   от текущего врага, а в ход героя — от ближайшего живого врага. */
function battleQueueObserverOf(unit) {
  if (!battle || !unit) return null;
  const cur = battle.current();
  const hostile = (u) => !!u && u.side !== unit.side && !u.dead;
  if (unit.side !== 'party') {
    if (hostile(cur) && cur.kind === 'hero') return cur;
    return battle.units.find((u) => hostile(u) && u.kind === 'hero') || null;
  }
  if (hostile(cur)) return cur;
  let best = null;
  let bestGap = Infinity;
  for (const u of battle.units) {
    if (!hostile(u)) continue;
    const gap = Math.hypot(u.x - unit.x, u.z - unit.z);
    if (gap < bestGap) { bestGap = gap; best = u; }
  }
  return best;
}

/* Прогноз по юниту очереди: тем же выбором действия, что наведение на поле,
   если смотрит текущий герой; иначе оружие по умолчанию. null — считать
   нечем (нет наблюдателя или оружия). */
function battleQueueForecastOf(unit) {
  const observer = battleQueueObserverOf(unit);
  if (!observer) return null;
  const cur = battle.current();
  const options = cur && cur.kind === 'hero' && observer.id === cur.id
    ? battleForecastOptions() : undefined;
  const forecast = battle.forecast(observer.id, unit.id, options);
  if (!forecast || forecast.ok !== true) return null;
  return { observer, options, forecast };
}

/* Краткая инфа юнита очереди: имя, HP, состояние, укрытие/фланг. Укрытия
   нет данных — полей cover/flanked нет («только применимое»). seen — уже
   посчитанный прогноз (undefined — посчитать здесь). */
function battleQueueBrief(unit, seen) {
  const brief = {
    id: unit.id,
    name: battleNameOf(unit),
    side: unit.side,
    hp: unit.hp,
    maxHp: unit.maxHp,
    downed: !!unit.downed,
    dead: !!unit.dead,
    state: battleQueueStateOf(unit)
  };
  const data = seen === undefined ? battleQueueForecastOf(unit) : seen;
  if (data) { brief.cover = data.forecast.cover; brief.flanked = !!data.forecast.flanked; }
  return brief;
}

function battleQueueView() {
  if (!battle) return [];
  const cur = battle.current();
  const curId = cur ? cur.id : null;
  const out = [];
  for (const id of battle.queue) {
    const unit = battle.unit(id);
    if (!unit) continue;
    const brief = battleQueueBrief(unit);
    out.push(Object.assign(brief, {
      current: id === curId,
      initial: (brief.name || id).trim().charAt(0).toUpperCase()
    }));
  }
  return out;
}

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
  return battleQueueBrief(unit);
}

/* ПКМ по юниту очереди: полная карточка. Враг — forecast-карточка (тот же
   вид, что наведение на поле: прогноз, укрытие, шанс, урон), свой или враг
   без прогноза — карточка юнита: имя, HP, состояние, укрытие/фланг. */
function battleQueueInfo(id) {
  if (!battle) return null;
  const unit = battle.unit(id);
  if (!unit) return null;
  const seen = unit.side !== 'party' ? battleQueueForecastOf(unit) : undefined;
  const brief = battleQueueBrief(unit, seen);
  if (seen) {
    return Object.assign({ kind: 'forecast' }, brief, {
      /* имя сырое: forecast-карточка сама переводит ключ словаря */
      name: unit.name,
      dist: battleCellGap(seen.observer, unit),
      range: battleReachOf(seen.observer, seen.options),
      apCost: battleActionCost(seen.observer, seen.options),
      apLeft: Math.max(0, seen.observer.ap)
    }, seen.forecast);
  }
  return Object.assign({ kind: 'unit' }, brief);
}

function battleHintText() {
  if (battleResult) return '';
  if (battleBusy) return t('combat.wait') || '';
  const kind = battleSelected && battleSelected.kind === 'ability' ? selectedAbilityTarget() : null;
  if (kind === 'ally') return t('combat.hint_ally') || '';
  if (battleSelected) return t('combat.hint_aim') || '';
  return t('combat.hint') || '';
}

function selectedAbilityTarget() {
  if (!battleSelected || battleSelected.kind !== 'ability') return null;
  /* в бою — текущий юнит ядра, вне боя — герой панели (peaceHeroUnit) */
  const unit = battle ? battle.current() : peaceHeroUnit();
  const def = abilityDefOf(battleSelected.id, unit);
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
    queue: battleQueueView(),
    slots: cur && cur.kind === 'hero' ? battleSlotsOf(cur) : [],
    hint: battleHintText()
  });
  screen.setLog(battle.log(), battleUnits);
  /* прогноз по прошлой цели устарел (hp, дальность, выбранное действие):
     панель гаснет до следующего наведения на врага */
  screen.setForecast(null);
  refreshBattleHighlights();
  /* действие сменило позиции и AP: пунктир пути и линия прицела от прежнего
     наведения устарели — гаснут до следующего движения мыши */
  hideBattleTargeting();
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
  syncBattleNodes();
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
  if (!isCellAbility(battleSelected.id, cur)) return null;
  const cells = battle.chargeCells(cur.id, battleSelected.id);
  return Array.isArray(cells) ? cells : [];
}

function doAttack(targetId) {
  const cur = battle.current();
  if (!cur) return;
  const hand = selectedAttackHand();
  const abilityId = battleSelected && battleSelected.kind === 'ability' ? battleSelected.id : null;
  /* враги до удара: после него видно, кому клип hit (hp упал), а кому death */
  const before = enemyStatesOf();
  const result = !battleSelected || battleSelected.kind === 'attack'
    ? battle.attack(cur.id, targetId, hand ? { weaponSlot: hand } : undefined)
    : battle.useAbility(cur.id, abilityId, targetId);
  if (!result.ok) { reportBattleError(result); return; }
  /* герой бьёт (или лечит) эту цель — стоя он разворачивается к ней
     (updateBattleNodes: battleHeroFace) */
  battleHeroFace.set(cur.id, targetId);
  /* выстрел виден в момент успешной атаки: трассер, вспышка, искры. Лечение и
     бафф своего — не выстрел, эффект сам промолчит (цель той же стороны) */
  battleShotFx(cur.id, targetId, result.weapon, abilityId);
  /* промах обычной атаки ядро отдаёт полем hit:false (у способности броска
     попадания нет — поля hit нет, и промаха здесь не звучит); попадание,
     крит и смерть звучат по hp врагов в enemyReactions — крит передаём флагом,
     чтобы вместо hit прозвучал crit */
  if (result.hit === false) Audio.play('miss');
  enemyReactions(before, { crit: result.crit === true });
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
  const slot = battleSlotsOf(cur)[index];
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
  syncBattleNodes();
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
  syncBattleNodes();
  if (!acted || cur.ap <= 0) {
    battle.endTurn(cur.id);
    advanceBattleTurn();
    return;
  }
  refreshBattle();
  scheduleEnemyStep();
}

/* Ближайший живой герой — цель врага. Лежащий (downed) не цель: добивать его
   бессмысленно, а очередь боя всё равно доводит счётчик лежания до смерти */
function nearestHeroFor(unit) {
  let best = null;
  for (const other of battle.units) {
    if (other.kind !== 'hero' || other.dead || other.downed) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* ── тактики врага ──────────────────────────────────────────────────────────
   combat.json → enemies.<type>.tactic: что враг делает в свой ход. Тактика не
   задана — прежнее поведение: к ближайшему герою (enemyActLegacy).
   Один вызов enemyAct — одно действие (способность, выстрел или шаг); ход
   ведёт enemyStep, пока остались ОД и действие удалось.
   Помощники ниже считают то же, что видит игрок: дальность и видимость —
   правило ядра (hasLineOfSight), укрытие — правило ядра coverOf (повтор по
   клеткам прямой: ядро его не экспортирует), ход — ядро (moveTo), выбор
   клетки — по достижимым на остаток ОД (reachableCells). */

/* Тип врага у юнита — unit.type (core.js: enemyUnit), тактика — в его записи
   combat.json → enemies. Нет типа или поля — null (старое поведение). */
function enemyTacticOf(unit) {
  if (!unit || unit.kind !== 'enemy' || typeof unit.type !== 'string' || !unit.type) return null;
  const enemies = COMBAT_DATA.enemies && typeof COMBAT_DATA.enemies === 'object' ? COMBAT_DATA.enemies : {};
  const def = enemies[unit.type];
  const tactic = def && typeof def.tactic === 'string' ? def.tactic : '';
  return tactic || null;
}

/* Класс цели для тактики disable: запись юнита в combat.json (unit.targetClass,
   иначе enemies.<type>.targetClass — юнит с type). У героев поля нет — null. */
function enemyTargetClassOf(unit) {
  if (!unit) return null;
  if (typeof unit.targetClass === 'string' && unit.targetClass) return unit.targetClass;
  const enemies = COMBAT_DATA.enemies && typeof COMBAT_DATA.enemies === 'object' ? COMBAT_DATA.enemies : {};
  const def = typeof unit.type === 'string' && unit.type ? enemies[unit.type] : null;
  const cls = def && typeof def.targetClass === 'string' ? def.targetClass : '';
  return cls || null;
}

/* Цель атаки врага запоминается: фланкер идёт на героя, по которому уже бьёт
   союзник, и обходит с противоположной от союзника стороны (battleEnemyTarget). */
function enemyRememberTarget(unit, target) {
  if (!unit || !target || unit.kind !== 'enemy' || target.kind !== 'hero') return;
  battleEnemyTarget.set(unit.id, target.id);
}

/* Дальность природного оружия врага (метры) — как в ядре: не меньше клетки. */
function enemyReachOf(unit) {
  const cell = battle && battle.grid ? battle.grid.cell : 0;
  return Math.max(cell, bcNum(unit && unit.natural && unit.natural.range, cell));
}

/* Цена обычной атаки (ОД) — rules.attackAp ядра (порог «≥2 ОД» таблицы тактик). */
function enemyAttackCost() {
  return bcNum(COMBAT_RULES.attackAp, 2);
}

/* Цель видна и в дальности природного оружия: с неё враг может ударить (ядро
   всё равно проверит само — battle.attack). */
function enemyTargetReachable(unit, target) {
  if (!battle || !unit || !target) return false;
  const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
  if (gap > enemyReachOf(unit) + 1e-9) return false;
  return typeof battle.hasLineOfSight === 'function'
    ? battle.hasLineOfSight(unit.x, unit.z, target.x, target.z) : true;
}

/* Ближайший живой герой, до которого враг дотягивается (видим и в
   дальности). Нет такого — null. */
function nearestReachableHero(unit) {
  let best = null;
  for (const other of battle.units) {
    if (!other || other.kind !== 'hero' || other.dead || other.downed) continue;
    if (!enemyTargetReachable(unit, other)) continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: other };
  }
  return best ? best.unit : null;
}

/* Сила укрытия клетки от героя — правило ядра coverOf по клеткам прямой:
   препятствие на линии от клетки к герою; первое же за клеткой юнита даёт
   full (если оно не полу-), дальше или полу- — half; иначе none. */
function coverAtCellFor(grid, cell, hero) {
  if (!grid || !cell || !hero) return 'none';
  const heroCell = cellAtPoint(grid, hero.x, hero.z);
  if (!heroCell) return 'none';
  const cells = lineCellsOf(cell, heroCell);
  for (let k = 1; k < cells.length - 1; k += 1) {
    const c = cells[k];
    const index = c.j * grid.w + c.i;
    const half = !!(grid.halfCover && grid.halfCover[index]);
    if (grid.blocked[index]) return k === 1 && !half ? 'full' : 'half';
    if (half) return 'half';
  }
  return 'none';
}

/* Герой, относительно которого меряется укрытие врага: ближайший живой
   (лежащий тоже ориентир — он на поле), как в enemyCoverPose. */
function enemyCoverHeroFor(unit) {
  return nearestLivingHeroOf(unit) || nearestHeroFor(unit);
}

function enemyCoverOf(unit, hero) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !hero) return 'none';
  const cell = cellAtPoint(grid, unit.x, unit.z);
  return coverAtCellFor(grid, cell, hero);
}

/* Достижимые на остаток ОД клетки — множество индексов: reachableCells даёт
   сетку хода (стены и чужие клетки непроходимы, цена — rules.apPerMeter). */
function enemyReachableSet(unit) {
  const out = new Set();
  const grid = battle && battle.grid;
  if (!grid || !unit) return out;
  const ap = Number.isFinite(unit.ap) ? unit.ap : 0;
  for (const c of reachableCells(grid, unit, ap)) out.add(c.j * grid.w + c.i);
  return out;
}

/* Свободна ли клетка для врага: не стена и не занята другим юнитом. */
function enemyCellFree(grid, unit, i, j) {
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return false;
  if (grid.blocked[j * grid.w + i]) return false;
  if (typeof battle.isCellOccupied === 'function' && battle.isCellOccupied(i, j, unit.id)) return false;
  return true;
}

/* Шаг к клетке из списка (список отсортирован по близости к врагу): идём в
   ближайшую, достижимую на остаток ОД; ни одна не по средствам — шаг так
   далеко, как ОД позволяют, к ближайшей (partialApproachCell — та же
   «частичная» дорога, что у approachTarget). true — враг сдвинулся. */
function enemyStepToNearestCell(unit, cells) {
  if (!cells || !cells.length) return false;
  const grid = battle && battle.grid;
  if (!grid) return false;
  const reach = enemyReachableSet(unit);
  for (const c of cells) {
    if (!reach.has(c.j * grid.w + c.i)) continue;
    const moved = battle.moveTo(unit.id, c.centre.x, c.centre.z);
    if (moved.ok && moved.cost > 0) { battleOverwatch(unit.id); return true; }
  }
  const partial = partialApproachCell(unit, cells[0].centre);
  if (partial) {
    const moved = battle.moveTo(unit.id, partial.x, partial.z);
    if (moved.ok && moved.cost > 0) { battleOverwatch(unit.id); return true; }
  }
  return false;
}

/* Занять укрытие: ближайшая к врагу свободная клетка с полным укрытием от
   героя (полу- — только если полных нет), в пределах остатка ОД; не хватает
   на клетку — шаг к ней, сколько ОД позволяет. false — укрытия нет либо
   сдвинуться не вышло. */
function enemyCoverMove(unit, hero) {
  const grid = battle && battle.grid;
  if (!grid || !unit || !hero) return false;
  const here = cellAtPoint(grid, unit.x, unit.z);
  for (const level of ['full', 'half']) {
    const cells = [];
    for (let j = 0; j < grid.h; j += 1) {
      for (let i = 0; i < grid.w; i += 1) {
        if (here && here.i === i && here.j === j) continue;
        if (!enemyCellFree(grid, unit, i, j)) continue;
        if (coverAtCellFor(grid, { i, j }, hero) !== level) continue;
        const centre = cellCentreOf(grid, i, j);
        cells.push({ i, j, centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) });
      }
    }
    if (!cells.length) continue;
    cells.sort(function (a, b) { return a.gap - b.gap; });
    if (enemyStepToNearestCell(unit, cells)) return true;
    return false;   /* уровень есть, но сдвинуться нельзя: полу- не лучше */
  }
  return false;
}

/* Цель фланга: герой, которого в прошлом действии бил союзник (враг), — из
   таких ближайший к юниту; союзник никого не бил — ближайший живой герой. */
function flankTargetFor(unit) {
  let best = null;
  for (const ally of battle.units) {
    if (!ally || ally.kind !== 'enemy' || ally.dead || ally.id === unit.id) continue;
    const id = battleEnemyTarget.get(ally.id);
    if (typeof id !== 'string' || !id) continue;
    const hero = battle.unit(id);
    if (!hero || hero.kind !== 'hero' || hero.dead || hero.downed) continue;
    const gap = Math.hypot(hero.x - unit.x, hero.z - unit.z);
    if (!best || gap < best.gap) best = { gap, unit: hero };
  }
  return best ? best.unit : nearestHeroFor(unit);
}

/* Ось фланга: от цели в сторону союзника, который заходит на неё. Сначала
   союзник, чья последняя цель — этот же герой (его атака), иначе просто
   ближайший к цели живой союзник. Союзников нет — null: обходить некого,
   flank ведёт себя как approachTarget. */
function flankReferencePoint(unit, target) {
  if (!unit || !target) return null;
  let attacking = null, attackingGap = Infinity;
  let nearest = null, nearestGap = Infinity;
  for (const ally of battle.units) {
    if (!ally || ally.kind !== 'enemy' || ally.dead || ally.id === unit.id) continue;
    const gap = Math.hypot(ally.x - target.x, ally.z - target.z);
    if (battleEnemyTarget.get(ally.id) === target.id && gap < attackingGap) { attackingGap = gap; attacking = ally; }
    if (gap < nearestGap) { nearestGap = gap; nearest = ally; }
  }
  const ref = attacking || nearest;
  return ref ? { x: ref.x, z: ref.z } : null;
}

/* Направление «цель → союзник», единичный вектор. null — союзника нет или
   он в клетке цели (вырожденная ось). */
function flankAxis(unit, target) {
  const ref = flankReferencePoint(unit, target);
  if (!ref) return null;
  const ax = ref.x - target.x, az = ref.z - target.z;
  const len = Math.hypot(ax, az);
  if (!(len > 1e-6)) return null;
  return { x: ax / len, z: az / len };
}

/* Стоит ли враг на фланговой стороне цели: по противоположную сторону от
   оси союзника (союзник — цель — враг на одной прямой, враг за целью). */
function enemyOnFlankSide(unit, target) {
  const axis = flankAxis(unit, target);
  const grid = battle && battle.grid;
  if (!axis || !grid) return false;
  const cell = cellAtPoint(grid, unit.x, unit.z);
  if (!cell) return false;
  const centre = cellCentreOf(grid, cell.i, cell.j);
  return (centre.x - target.x) * axis.x + (centre.z - target.z) * axis.z < -1e-9;
}

/* Клетки фланга: свободные клетки с противоположной стороны цели (ось
   союзника) в дальности природного оружия — оттуда враг достанет цель.
   Ближайшие к врагу первыми. */
function flankCells(unit, target) {
  const grid = battle && battle.grid;
  const axis = flankAxis(unit, target);
  if (!grid || !axis) return [];
  const here = cellAtPoint(grid, unit.x, unit.z);
  const reach = enemyReachOf(unit);
  const cells = [];
  for (let j = 0; j < grid.h; j += 1) {
    for (let i = 0; i < grid.w; i += 1) {
      if (here && here.i === i && here.j === j) continue;
      if (!enemyCellFree(grid, unit, i, j)) continue;
      const centre = cellCentreOf(grid, i, j);
      if (Math.hypot(centre.x - target.x, centre.z - target.z) > reach + 1e-9) continue;
      if ((centre.x - target.x) * axis.x + (centre.z - target.z) * axis.z >= -1e-9) continue;
      cells.push({ i, j, centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) });
    }
  }
  cells.sort(function (a, b) { return a.gap - b.gap; });
  return cells;
}

/* Клетки в 1 м от цели (rush): сперва соседние по стороне (ровно клетка
   сетки), диагональ — только если по стороне свободной нет; ближайшие к
   врагу первыми. Юниты стоят в центрах клеток — расстояние центров и есть
   метры. */
function rushCells(unit, target) {
  const grid = battle && battle.grid;
  if (!grid) return [];
  const start = cellAtPoint(grid, target.x, target.z);
  if (!start) return [];
  const ortho = [], diag = [];
  for (const [di, dj] of BATTLE_NEIGHBOURS) {
    const i = start.i + di, j = start.j + dj;
    if (!enemyCellFree(grid, unit, i, j)) continue;
    const centre = cellCentreOf(grid, i, j);
    const item = { i, j, centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) };
    if (di === 0 || dj === 0) ortho.push(item); else diag.push(item);
  }
  ortho.sort(function (a, b) { return a.gap - b.gap; });
  diag.sort(function (a, b) { return a.gap - b.gap; });
  return ortho.concat(diag);
}

/* Враг в 1 м от цели: расстояние центров клеток не больше клетки сетки. */
function enemyInContact(unit, target) {
  const cell = battle && battle.grid ? battle.grid.cell : 0;
  if (!(cell > 0)) return false;
  return Math.hypot(target.x - unit.x, target.z - unit.z) <= cell + 1e-9;
}

/* Способности врага по выбранной тактикой цели — прежний порядок: сперва
   способности на врага (target 'enemy'), затем рывок на себя ('self' с
   effect.move; свободную клетку у героя выбирает ядро). Возвращает true,
   если способность сработала. Эффект выстрела, линия врага и клип fire — как
   раньше (enemyClip у заглушек тихо мимо). */
function enemyUseAbilities(unit, target) {
  const ids = Array.isArray(unit.abilities) ? unit.abilities : [];
  for (const id of ids) {
    const def = abilityDefOf(id, unit);
    if (!def) continue;
    const kind = typeof def.target === 'string' ? def.target : 'self';
    if (kind === 'enemy') {
      if (!target) continue;
      const used = battle.useAbility(unit.id, id, target.id);
      if (used.ok) {
        battleShotFx(unit.id, target.id, used.weapon, id);
        enemyClip(unit.id, 'fire');
        battleEnemyLine(unit, target);
        enemyRememberTarget(unit, target);
        return true;
      }
      continue;
    }
    if (kind === 'self' && def.effect && typeof def.effect === 'object'
      && Number.isFinite(def.effect.move) && def.effect.move > 0) {
      /* рывок врага — тоже перемещение: дежурный герой бьёт, если враг
         реально сдвинулся (dash мог и не тронуть позицию) */
      const fromX = unit.x, fromZ = unit.z;
      if (battle.useAbility(unit.id, id, unit.id).ok) {
        if (unit.x !== fromX || unit.z !== fromZ) battleOverwatch(unit.id);
        return true;
      }
    }
  }
  return false;
}

/* Атака врага обычным оружием: ядро бьёт (battle.attack), движок показывает
   выстрел, линию врага и клип fire. Промах — по полю hit ядра (miss), крит —
   флагом в heroReactions (crit вместо hit), попадание и падение — там же по
   упавшему hp. Возвращает результат ядра (ok — действие состоялось). */
function enemyAttack(unit, target) {
  const shot = battle.attack(unit.id, target.id);
  if (!shot.ok) return shot;
  battleShotFx(unit.id, target.id, shot.weapon, null);
  enemyClip(unit.id, 'fire');
  battleEnemyLine(unit, target);
  enemyRememberTarget(unit, target);
  if (shot.hit === false) Audio.play('miss');
  if (shot.crit === true) enemyAttackCrit = true;
  return shot;
}

/* Действие тактики: true — враг что-то сделал (способность, выстрел, шаг),
   ход продолжится; false — действовать нечем, enemyStep завершит ход. */

/* hold: стоять; видимая цель в дальности — обычная атака (2 ОД ядра), иначе
   конец хода. Обычно это турель (stationary). */
function enemyHoldAct(unit) {
  const target = nearestReachableHero(unit);
  if (!target) return false;
  return enemyAttack(unit, target).ok === true;
}

/* rush: ближайшая цель; идти к свободной клетке в 1 м от неё; атаковать,
   если ОД на атаку (rules.attackAp) хватает и цель доступна. */
function enemyRushAct(unit) {
  const target = nearestHeroFor(unit);
  if (!target) return false;
  if (enemyUseAbilities(unit, target)) return true;
  if (!enemyInContact(unit, target)) {
    if (enemyStepToNearestCell(unit, rushCells(unit, target))) return true;
  }
  const ap = Number.isFinite(unit.ap) ? unit.ap : 0;
  if (ap + 1e-9 >= enemyAttackCost() && enemyTargetReachable(unit, target)) {
    if (enemyAttack(unit, target).ok === true) return true;
  }
  if (approachTarget(unit, target)) return true;
  return false;
}

/* flank: цель — герой, которого бьёт союзник (иначе ближайшая); встать на
   противоположную от союзника сторону цели, если ОД хватает; затем
   атаковать. Уже на фланговой стороне — не двигается. */
function enemyFlankAct(unit) {
  const target = flankTargetFor(unit);
  if (!target) return false;
  if (enemyUseAbilities(unit, target)) return true;
  if (!enemyOnFlankSide(unit, target)) {
    if (enemyStepToNearestCell(unit, flankCells(unit, target))) return true;
  }
  const ap = Number.isFinite(unit.ap) ? unit.ap : 0;
  if (ap + 1e-9 >= enemyAttackCost() && enemyTargetReachable(unit, target)) {
    if (enemyAttack(unit, target).ok === true) return true;
  }
  /* фланговой клетки нет (один на поле) или не дотянуться — подходит как
     раньше: встать в свою дальность */
  if (approachTarget(unit, target)) return true;
  return false;
}

/* cover: не в укрытии — занять ближайшее полное (иначе полу-) укрытие от
   героя в пределах ОД; затем атака, если ОД хватает (2). Укрытия нет —
   hold: стоять и бить видимую цель в дальности. */
function enemyCoverAct(unit) {
  const target = nearestHeroFor(unit);
  if (!target) return false;
  if (enemyUseAbilities(unit, target)) return true;
  const hero = enemyCoverHeroFor(unit) || target;
  if (enemyCoverOf(unit, hero) === 'none') {
    if (enemyCoverMove(unit, hero)) return true;
  }
  return enemyHoldAct(unit);
}

/* support: лечит союзника (врага) с наименьшим % HP, если он ≤ 60% (порог
   BC_SUPPORT_HP_PERCENT), в дальности способности и кулдаун 0; иначе hold.
   Способность зовём через ядро: оно списывает ОД и кулдаун и проверяет
   requiresItem; лечащая способность — только на союзника (target 'ally'). */
function enemySupportAct(unit) {
  let patient = null, patientPct = Infinity;
  for (const other of battle.units) {
    if (!other || other.kind !== 'enemy' || other.dead || other.downed || other.id === unit.id) continue;
    const max = Number.isFinite(other.maxHp) && other.maxHp > 0 ? other.maxHp : 0;
    if (!(max > 0)) continue;
    const pct = (other.hp / max) * 100;
    if (pct < patientPct) { patientPct = pct; patient = other; }
  }
  if (patient && patientPct <= BC_SUPPORT_HP_PERCENT + 1e-9) {
    const ids = Array.isArray(unit.abilities) ? unit.abilities : [];
    for (const id of ids) {
      const def = abilityDefOf(id, unit);
      if (!def) continue;
      const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
      if (effect.heal === undefined || effect.heal === null) continue;
      const kind = typeof def.target === 'string' ? def.target : 'self';
      if (kind !== 'ally') continue;
      const cd = unit.cooldowns && Number.isFinite(unit.cooldowns[id]) ? unit.cooldowns[id] : 0;
      if (cd > 0) continue;
      const range = bcNum(def.range, 0);
      if (range > 0 && Math.hypot(patient.x - unit.x, patient.z - unit.z) > range + 1e-9) continue;
      if (battle.useAbility(unit.id, id, patient.id).ok) return true;
    }
  }
  return enemyHoldAct(unit);
}

/* disable: приоритетная цель — механический юнит (targetClass 'mechanical'
   в combat.json) с наибольшим оставшимся HP (ничья — ближайший); есть
   способность с damageType 'tech' или status 'overloaded' и цель в
   дальности — применить её; иначе обычная атака по ближайшей видимой цепи.
   Механических среди противников нет — сразу обычная атака. */
function enemyDisableAct(unit) {
  let mech = null, mechGap = Infinity;
  for (const other of battle.units) {
    if (!other || other.side === unit.side || other.dead || other.downed) continue;
    if (enemyTargetClassOf(other) !== 'mechanical') continue;
    const gap = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (!mech || other.hp > mech.hp + 1e-9 || (Math.abs(other.hp - mech.hp) <= 1e-9 && gap < mechGap)) {
      mech = other; mechGap = gap;
    }
  }
  if (mech) {
    const ids = Array.isArray(unit.abilities) ? unit.abilities : [];
    for (const id of ids) {
      const def = abilityDefOf(id, unit);
      if (!def) continue;
      const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
      const tech = effect.damageType === 'tech' || effect.status === 'overloaded' || def.status === 'overloaded';
      if (!tech) continue;
      const kind = typeof def.target === 'string' ? def.target : 'self';
      if (kind !== 'enemy' && kind !== 'area') continue;
      const range = bcNum(def.range, 0);
      if (range > 0 && Math.hypot(mech.x - unit.x, mech.z - unit.z) > range + 1e-9) continue;
      const used = battle.useAbility(unit.id, id, mech.id);
      if (used.ok) {
        battleShotFx(unit.id, mech.id, used.weapon, id);
        enemyClip(unit.id, 'fire');
        battleEnemyLine(unit, mech);
        enemyRememberTarget(unit, mech);
        return true;
      }
    }
  }
  const visible = nearestReachableHero(unit);
  if (!visible) return false;
  return enemyAttack(unit, visible).ok === true;
}

/* retreat: при HP ≤ 30% максимума (порог BC_RETREAT_HP_PERCENT) — бежать в
   ближайшее укрытие (полное, иначе полу-) и потом атаковать, если ОД на
   атаку хватает; HP выше порога — ведёт себя как cover. */
function enemyRetreatAct(unit) {
  const target = nearestHeroFor(unit);
  if (!target) return false;
  const max = Number.isFinite(unit.maxHp) && unit.maxHp > 0 ? unit.maxHp : 0;
  const pct = max > 0 ? (unit.hp / max) * 100 : 100;
  if (!(pct <= BC_RETREAT_HP_PERCENT + 1e-9)) return enemyCoverAct(unit);
  const hero = enemyCoverHeroFor(unit) || target;
  if (enemyCoverOf(unit, hero) === 'none') {
    if (enemyCoverMove(unit, hero)) return true;
  }
  return enemyHoldAct(unit);
}

/* Прежнее поведение (тактика не задана): способность → атака → подход к
   ближайшему живому герою. Попадание показывается тем же эффектом выстрела,
   что и у героя, плюс линия врага на config.combat.aimLine.enemyMs: видно,
   кто в кого бьёт. Атака включает клип fire модели врага. */
function enemyActLegacy(unit) {
  const target = nearestHeroFor(unit);
  if (!target) return false;
  if (enemyUseAbilities(unit, target)) return true;
  const shot = enemyAttack(unit, target);
  if (shot.ok) return true;
  /* Отказ атаки — не повод стоять: подходить пробуем при любой причине (range,
     no-los — стена между, no-ap, no-weapon…). Нужен ли шаг, решает
     approachTarget: в дальности и цель видна — не двигается. */
  if (approachTarget(unit, target)) return true;
  /* Временно, для отладки «НПС стоят»: враг не ударил, не подошёл и не
     использовал способность, хотя ОД на атаку у него есть — причина в консоль
     (отладочная строка, не текст интерфейса). Пустой шаг из-за нехватки ОД —
     не ошибка, в лог не идёт. */
  const attackCost = enemyAttackCost();
  if (unit.ap + 1e-9 >= attackCost) {
    const grid = battle.grid;
    const cellSize = grid && Number.isFinite(grid.cell) ? grid.cell : 0;
    console.warn('[battle] enemyAct: no action', {
      unit: unit.id,
      target: target.id,
      attack: shot.error || 'failed',
      gap: Number(Math.hypot(target.x - unit.x, target.z - unit.z).toFixed(2)),
      range: Math.max(cellSize, bcNum(unit.natural && unit.natural.range, cellSize)),
      ap: Number.isFinite(unit.ap) ? unit.ap : 0
    });
  }
  return false;
}

/* Враг действует по тактике из данных (combat.json → enemies.<type>.tactic);
   тактики нет — как раньше, к ближайшему герою. Один вызов — одно действие
   за шаг enemyStep. */
function enemyAct(unit) {
  switch (enemyTacticOf(unit)) {
    case 'hold': return enemyHoldAct(unit);
    case 'rush': return enemyRushAct(unit);
    case 'flank': return enemyFlankAct(unit);
    case 'cover': return enemyCoverAct(unit);
    case 'support': return enemySupportAct(unit);
    case 'disable': return enemyDisableAct(unit);
    case 'retreat': return enemyRetreatAct(unit);
    default: return enemyActLegacy(unit);
  }
}

/* Подход: встать в свою дальность, а не в героя. Клетка героя занята им, поэтому
   враг ищет свободную соседнюю клетку в пределах дальности природного оружия
   (combat.json → enemies.*.range) и идёт в ближайшую из них. Герой в дальности,
   но за стеной (no-los) — подходить всё равно надо: соседняя клетка героя
   видна всегда. ОД на путь до соседней клетки не хватило (или свободных
   клеток у героя нет) — враг идёт так далеко, как позволяет остаток ОД:
   ближайшая к герою достижимая клетка (partialApproachCell). Без этого враг
   с дистанции больше своего хода стоял бы вечно (startRadius 8, ход
   охранника 6 м). */
function approachTarget(unit, target) {
  const grid = battle.grid;
  if (!grid) return false;
  const cell = grid.cell;
  const range = Math.max(cell, bcNum(unit.natural && unit.natural.range, cell));
  const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
  /* В дальности и цель видна — подходить некуда: отказ атаки не в позиции. */
  const visible = typeof battle.hasLineOfSight === 'function'
    ? battle.hasLineOfSight(unit.x, unit.z, target.x, target.z) : true;
  if (!(gap > range) && visible) return false;
  const start = cellAtPoint(grid, target.x, target.z);
  if (!start) return false;
  const candidates = [];
  for (const [di, dj] of BATTLE_NEIGHBOURS) {
    const i = start.i + di, j = start.j + dj;
    if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) continue;
    if (grid.blocked[j * grid.w + i]) continue;
    const centre = cellCentreOf(grid, i, j);
    if (Math.hypot(centre.x - target.x, centre.z - target.z) > range + 1e-9) continue;
    candidates.push({ centre, gap: Math.hypot(centre.x - unit.x, centre.z - unit.z) });
  }
  candidates.sort(function (a, b) { return a.gap - b.gap; });
  for (const cand of candidates) {
    const moved = battle.moveTo(unit.id, cand.centre.x, cand.centre.z);
    if (moved.ok && moved.cost > 0) { battleOverwatch(unit.id); return true; }
  }
  const partial = partialApproachCell(unit, target);
  if (partial) {
    const moved = battle.moveTo(unit.id, partial.x, partial.z);
    if (moved.ok && moved.cost > 0) { battleOverwatch(unit.id); return true; }
  }
  return false;
}

/* Ближайшая к цели клетка, до которой враг дойдёт на остаток ОД: свободные
   клетки сетки, что ближе к герою, чем текущая позиция, по возрастанию
   расстояния до героя; первая, чья цена хода (battle.moveCost) укладывается в
   ОД, и есть ответ. Клетка занята юнитом — не цель (ядро ответит occupied).
   null — ближе подойти нечем: ОД не хватает даже на шаг. */
function partialApproachCell(unit, target) {
  const grid = battle.grid;
  if (!grid || typeof battle.moveCost !== 'function') return null;
  const from = Math.hypot(target.x - unit.x, target.z - unit.z);
  const cells = [];
  for (let j = 0; j < grid.h; j++) {
    for (let i = 0; i < grid.w; i++) {
      if (grid.blocked[j * grid.w + i]) continue;
      if (typeof battle.isCellOccupied === 'function' && battle.isCellOccupied(i, j, unit.id)) continue;
      const centre = cellCentreOf(grid, i, j);
      const gap = Math.hypot(target.x - centre.x, target.z - centre.z);
      if (!(gap < from - 1e-9)) continue;
      cells.push({ centre, gap });
    }
  }
  cells.sort(function (a, b) { return a.gap - b.gap; });
  for (const cell of cells) {
    const cost = battle.moveCost(unit.id, cell.centre.x, cell.centre.z);
    if (!cost || cost.ok !== true || !(cost.cost > 0)) continue;
    if (cost.cost > unit.ap + 1e-9) continue;
    return cell.centre;
  }
  return null;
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

/* Расстояние между центрами клеток двух юнитов — та же метрика, что в ядре
   (core.js: cellDistance). Позиции и так в центрах, но восстановленный старый
   снапшот мог прийти с любыми координатами, а прогноз обязан совпадать с
   проверкой дальности в атаке. */
function battleCellGap(a, b) {
  const grid = battle && battle.grid;
  if (!grid || !a || !b) return 0;
  const ca = cellAtPoint(grid, a.x, a.z);
  const cb = cellAtPoint(grid, b.x, b.z);
  if (!ca || !cb) return Math.hypot(b.x - a.x, b.z - a.z);
  const pa = cellCentreOf(grid, ca.i, ca.j);
  const pb = cellCentreOf(grid, cb.i, cb.j);
  return Math.hypot(pb.x - pa.x, pb.z - pa.z);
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
    hideBattleTargeting();
    return;
  }
  const now = performance.now();
  if (now - battleHoverAt < bcNum(BC.forecastMs, 50)) return;
  battleHoverAt = now;
  const cur = battle.current();
  if (!cur) return;

  /* выбор клетки рывка: прогноз по врагу не нужен — нужна цена рывка */
  const charge = battleChargeCells();
  if (charge) {
    const cell = battleCellAt(cx, cy);
    const valid = !!(cell && charge.some(function (c) { return c.i === cell.i && c.j === cell.j; }));
    battleHoverCell = valid ? cell : null;
    if (screen) {
      screen.setForecast(null);
      const def = abilityDefOf(battleSelected.id, cur);
      screen.setCellTip(valid
        ? { x: cx, y: cy, cost: bcNum(def && def.ap, 0), key: 'combat.cell_charge' }
        : null);
    }
    refreshBattleHighlights();
    /* рывок целится в клетку: ни пунктира пути, ни линии по врагу */
    hideBattleTargeting();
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
    const options = battleForecastOptions();
    forecast = battle.forecast(cur.id, unit.id, options);
    /* расстояние — между центрами клеток, как дальность в ядре
       (core.js: cellDistance): юниты стоят в центрах, «соседняя клетка» —
       ровно 1 м, и строка «вне дальности» не врёт на сантиметры */
    const gap = battleCellGap(cur, unit);
    data = Object.assign({
      x: cx,
      y: cy,
      name: unit.name,
      hp: Math.max(0, Math.round(unit.hp)),
      maxHp: Math.round(unit.maxHp),
      dist: gap,
      range: battleReachOf(cur, options),
      apCost: battleActionCost(cur, options),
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
    hideBattleTargeting();
    if (hostile) {
      /* наведение на врага — герой разворачивается к нему (battleHeroFace) */
      battleHeroFace.set(cur.id, unit.id);
      showBattleAimLine(cur, unit, battleLineOfSight(cur, unit, forecast));
    } else showBattlePathLine(cur.ap > 0 && hoverCell ? battlePathCells(cur, hoverCell) : null);
  } else hideBattleTargeting();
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

/* Кости вне боя: «2d6+2» → сумма. Разбор тот же, что в ядре (DICE_RE), но
   ядро его не экспортирует, а бой вне боя в ядро не заводим. */
const PEACE_DICE_RE = /^(\d*)\s*d\s*(\d+)\s*([+-]\s*\d+)?$/i;
function peaceRoll(spec) {
  const m = typeof spec === 'string' ? PEACE_DICE_RE.exec(spec.trim()) : null;
  if (!m) return 0;
  const count = m[1] ? parseInt(m[1], 10) : 1;
  const sides = parseInt(m[2], 10);
  const bonus = m[3] ? parseInt(m[3].replace(/\s+/g, ''), 10) : 0;
  let sum = bonus;
  for (let i = 0; i < count; i += 1) sum += 1 + Math.floor(Math.random() * sides);
  return sum;
}
function peaceD20() { return 1 + Math.floor(Math.random() * 20); }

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
    slots: hero ? battleSlotsOf(hero) : [],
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
function enemyDefOfPeace(type) {
  const enemies = COMBAT_DATA.enemies && typeof COMBAT_DATA.enemies === 'object' ? COMBAT_DATA.enemies : {};
  const def = typeof type === 'string' && type ? enemies[type] : null;
  return def && typeof def === 'object' ? def : null;
}

/* Узел видим (скрытый — добитый враг — не цель): Three.js луч не проверяет
   visible, поэтому цепочку родителей проверяем сами */
function rayNodeVisible(node) {
  let n = node;
  while (n) { if (n.visible === false) return false; n = n.parent; }
  return true;
}

function peaceNameOf(id, kind, node) {
  if (kind === 'enemy') {
    const def = enemyDefOfPeace(node && node.userData ? node.userData.enemy : '');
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
    const def = enemyDefOfPeace(type);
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
   showBattleHitNumber в бою; рисует экран (hitNumber) */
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
  const hand = selectedAttackHand() || 'handR';
  const arms = battleWeaponsOf(hero);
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
  const def = desc.kind === 'enemy' ? bcNum(enemyDefOfPeace(desc.type) && enemyDefOfPeace(desc.type).def, 0) : 0;
  const dc = Math.max(0, bcNum(COMBAT_RULES.hitBase, 0) + def);
  const roll = peaceD20();
  const total = roll + mod;
  const crit = roll === bcNum(COMBAT_RULES.critRoll, 20);
  const fumble = roll === bcNum(COMBAT_RULES.fumbleRoll, 1);
  const hit = crit || (!fumble && total >= dc);

  if (!hit) {
    Audio.play('miss');
    toast(t('combat.peace_miss', { name: desc.name }) || '', 'warn');
  } else {
    let dmg = peaceRoll(arm.def.dice) + bcNum(arm.def.bonus, 0);
    if (crit) dmg *= bcNum(COMBAT_RULES.critMultiplier, 1);
    dmg = Math.max(bcNum(COMBAT_RULES.minDamage, 1), Math.round(dmg));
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
  const slot = battleSlotsOf(hero)[index];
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
  const def = abilityDefOf(abilityId, hero);
  if (!def) { reportBattleError('no-ability'); return; }
  const effect = def.effect && typeof def.effect === 'object' ? def.effect : {};
  const wantsAlly = kind === 'ally' || kind === 'self';
  if (wantsAlly && desc.kind !== 'ally') { denyPeaceTarget(); return; }
  if (!wantsAlly && desc.kind !== 'enemy') { denyPeaceTarget(); return; }
  if (kind === 'self' && desc.id !== hero.id) { reportBattleError('self-target'); return; }

  const slot = battleSlotsOf(hero).find(s => s.kind === 'ability' && s.id === abilityId);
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
        return { id: u.id, side: u.side, x: Math.round(u.x * 100) / 100, z: Math.round(u.z * 100) / 100, hp: u.hp };
      }),
      grid: g ? { cell: g.cell, x0: g.x0, z0: g.z0, w: g.w, h: g.h } : null
    };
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
      forecast: cur && tgt ? battle.forecast(cur.id, tgt.id) : null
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
    case 'Space': if (!UI.isBlocked() && nearestTag) interact(nearestTag); break;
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
/* Центрирование на герое (F1): focus мгновенно на героя, камера тем же углом и
   на том же расстоянии — и камера снова ПРИВЯЗАНА к герою (camBound = true):
   дальше focus за ним плавно тянется, пока WASD не отвяжет снова. */
function centerOnHero() {
  if (!player.ready) return;
  _v.copy(player.root.position); _v.y += CM.followHeight;
  focus.copy(_v); camBound = true;
  syncCameraToFocus();
  controls.update(); lastInput = performance.now();
}
/* согласование кнопок идёт на перехвате (window, capture): обработчик
   OrbitControls висит на самом холсте и читает mouseButtons уже после нас */
addEventListener('pointerdown', e => {
  if (e.button === 0) syncMouseButtons();
  if (e.button === 1) e.preventDefault();          /* средняя: без автоскролла */
  /* панорама мышью привязку не снимает: она двигает controls.target, focus
     забирает это движение и всё равно подтягивается к герою, пока camBound */
}, true);
addEventListener('pointerup', () => syncMouseButtons(), true);
/* колесо — своё, и оно не даёт OrbitControls зумить второй раз: событие
   перехвачено на window в фазе захвата (раньше холста, где висит обработчик
   OrbitControls) и погашено. Наведение на интерфейс колесо не крутит камеру:
   цель события — не холст. */
addEventListener('wheel', e => {
  if (e.target !== renderer.domElement) return;
  e.preventDefault(); e.stopPropagation();
  zoomByWheel(e.deltaY);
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
  hideBattleTargeting();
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
  touchMove.two = {
    x: (a.clientX + b.clientX) / 2,
    dist: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    radius: clamp(controls.getDistance(), CM.minDistance, CM.maxDistance),
    zoom: camera.zoom
  };
  downInfo = null;                    /* жест — не тап: в ходьбу и нажатие не идёт */
}
function pinchZoom(g, dist) {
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
    if (dx) rotateAzimuth(dx * CM.touchRotateDegPerPx);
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
Bus.on('loaded', () => {
  /* сохранённая поза может быть из другой комнаты — герой остаётся в той,
     что собрана в кадре */
  if (roomPlace) placeHero(roomPlace);
  else { player.root.position.set(State.player.pos.x, 0, State.player.pos.z);
    facing = State.player.facing || 0; player.root.rotation.y = facing; }
  lastLocation = null; stopMoving(); Codex.refresh();
  /* восстановление мира по сохранению: диалог не висит, зоны заново
     регистрируются. Закрываем только свой экран: чужой разговор ведёт его
     окно (намерение talkEnd ушло бы ведущему и закрыло его разговор) */
  Dialogue._endLocal();
  for (const tag in cooldowns) delete cooldowns[tag];
  const loc = State.player.location;
  if (loc && LOCATIONS[loc]) { lastLocation = loc; Codex.enterLocation(loc); }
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
  interactNearest() { if (nearestTag) interact(nearestTag); },
  get nearest() { return nearestTag; },
  toggleSprint() { mobileSprint = !mobileSprint; return mobileSprint; },
  setHero(id) { if (!HEROES[id]) return; State.player.hero = id; State.player.attrs = { ...HEROES[id].attrs }; Core.touch(); Codex.refresh(); },
  setNight(on) { State.world.night = on; log('SYS', t(on ? 'log.night_on' : 'log.night_off')); Core.touch(); },
  startAlarm() { if (alarmT > 0) return; alarmT = 6; sirenAcc = 0; Bus.emit('status', 'alarm'); toast(t('toast.alarm'), 'warn'); },
  teleportHome() { placeHero(roomPlace); stopMoving(); },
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
    if (action === 'load') { Save.load(false); exitBattle(); return; }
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
/* ── совместная игра (?coop) ──────────────────────────────────────────────
   Отдельный блок: без флага ни одно соединение не открывается, и одиночная
   игра сети не замечает.
   Обмен: hello{id,room} — приветствие при каждом (пере)подключении, на чужой
   hello сразу уходит свой pos; pos{id,room,x,z,rot,moving} — своя поза (таймер,
   а не кадр: скрытая вкладка кадров не рисует, а позу публиковать обязана);
   act{tag,action,state} — сыгранное нажатие по объекту, objsState{items} —
   снимок состояний объектов в ответ на чужой hello (см. «действия объектов»);
   door{from,to,access} — пройденная дверь-переход (см. «двери-переходы»:
   герой партнёра остаётся, дверь открывается у обоих);
   правило-пакеты (см. src/core/host.js): leader{id} — кто ведёт состояние,
   его называет сервер по порядку hello; intent{name,payload,from} — намерение
   окна, его исполняет ведущий; intentResult{ok,error,events} — ответ ведущего;
   state{diff} — изменившиеся ключи состояния (наряды, диалог, сумка); dialogue
   {node,view,from} и dialogue:end — разговор, который ведёт ведущий. Пакеты
   правил общие для всех окон, комнатой не отсекаются;
   leave сервер шлёт без id — чья вкладка ушла, не понять, поэтому копия
   партнёра снимается по молчанию дольше config.coop.staleMs.
   У каждой вкладки свой id, свою же позу клиент не рисует: копий самого себя
   не бывает. Второй герой — полноценная копия модели игрока со скелетом
   (createPartner в src/world/player.js): у неё свой AnimationMixer и клипы
   idle/run, позу ей задаёт интерполяция к последней присланной точке, а
   анимацию — поле moving (config.coop.moveEps). */
let coopTick = null;
if ((() => { try { return new URLSearchParams(location.search).has('coop'); } catch (e) { return false; } })()) {
  const NET = CONFIG.coop;
  /* id вкладки: время + случайная часть — двум вкладкам одинаковым не стать */
  const myId = String(Date.now()) + '-' + Math.random().toString(36).slice(2, 10);
  const peers = new Map();      /* id партнёра → { avatar, target, moving, seen } */
  let roomId = null, sendTimer = 0;
  /* наружу — только счётчики: вкладка сама говорит, шлёт ли она позу и слышит
     ли чужие (без этого «второго героя не видно» неотличимо от «молчит сеть») */
  const debug = (globalThis.__COOP__ = { id: myId, room: null, peers: [], ghosts: 0, sent: 0, recv: 0, foreign: 0 });

  /* ── диагностика (?coop) ────────────────────────────────────────────────
     Канал (src/net.js) печатает адрес, open/close и первые сообщения своего
     уровня. Здесь — то, чего канал не знает: свой id и комната, выброшенное
     из-за чужой комнаты сообщение, появление и уход копии партнёра. Строка
     на ключ, а не на кадр: поза приходит 10 раз в секунду. */
  const seen = new Set();
  const note = (key, ...args) => {
    if (seen.has(key)) return;
    seen.add(key);
    console.info('[coop]', ...args);
  };
  /* комната сравнивается без крайних пробелов: «loc_main » и «loc_main» —
     одна комната, и расхождение из-за пробела не должно их разводить */
  const roomOf = v => (typeof v === 'string' ? v.trim() : '');

  /* ── правила по сети ────────────────────────────────────────────────────
     Намерение исполняет ВЕДУЩИЙ — первый подключённый, его называет сервер
     пакетом leader. Своё намерение уходит в канал; ответ (intentResult) и
     изменённое состояние (state diff) приходят от ведущего, diff применяется
     к своему State без повторного исполнения правил. Диалог ведущий
     транслирует пакетом dialogue — экран показывает тот же узел, выбор
     остаётся за начавшим разговор и ведущим. Без флага ?coop движок остаётся
     в локальном режиме. */
  const netSend = msg => sendMessage({ ...msg, room: roomId });
  let netReceive = null;
  const netHost = createNetHost(netSend, fn => { netReceive = fn; }, {
    id: myId,
    /* чужой узел диалога: экран показывает его как есть (просмотр — в core.js) */
    onDialogue: msg => Dialogue._remote(msg),
    onDialogueEnd: msg => Dialogue._remoteEnd(msg),
    /* пришёл чужой diff: экран реагирует теми же событиями, что на своё действие */
    onDiff: keys => Core.mirrorDiff(keys)
  });
  setHostMode('net', netHost);
  /* кто ведёт состояние — в диагностике ?coop: по нему видно, почему намерение
     не исполняется в этом окне */
  Object.defineProperty(debug, 'leader', { get: () => netHost.leaderId });
  /* новая игра или загрузка сейва: сюжет ведущего приезжает заново. Окно,
     подключившееся раньше, иначе осталось бы со своей копией нарядов */
  Bus.on('loaded', () => { if (roomId) netSend({ type: 'hello', id: myId, room: roomId }); });

  /* копия партнёра: полноценная модель со скелетом и своими клипами
     (createPartner в src/world/player.js). Скелет клонируется, поэтому копия
     не стоит в T-позе; позу ей задаёт сеть, анимацию — moving из пакета позы. */
  function makeAvatar(id) {
    const av = createPartner();
    av.root.name = 'coop:hero';
    av.root.userData.coopId = id;
    scene.add(av.root);
    return av;
  }
  /* копия появляется, когда есть первая поза и герой готов: раньше клонировать
     нечего — шаблон модели грузит src/world/player.js */
  function ensureAvatar(id, peer) {
    if (peer.avatar || !peer.target || !player.ready) return;
    peer.avatar = makeAvatar(id);
    /* первая поза ставится сразу: копия не приезжает из центра комнаты */
    peer.avatar.root.position.set(peer.target.x, 0, peer.target.z);
    peer.avatar.root.rotation.y = peer.target.rot;
    note('ghost:' + id, 'копия партнёра ' + id + ' в комнате ' + roomId
      + ' (' + peer.target.x.toFixed(2) + ', ' + peer.target.z.toFixed(2) + ')');
  }
  function dropPeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    if (peer.avatar) scene.remove(peer.avatar.root);
    peers.delete(id);
  }
  function dropAll() { for (const id of [...peers.keys()]) dropPeer(id); }

  /* комната в кадре — своя (её id в roomPlace, src/world/index.js) */
  const roomNow = () => roomOf((roomPlace && roomPlace.location) || CONFIG.player.spawn.location);

  /* moving: герой идёт или стоит. Считается по своей скорости (config.coop.moveEps),
     а не по факту смены точки: проверять скорость в момент публикации — значит
     видеть и разгон, и торможение */
  function pose() {
    return { type: 'pos', id: myId, room: roomId,
      x: player.root.position.x, z: player.root.position.z, rot: player.root.rotation.y,
      moving: currentSpeed > NET.moveEps };
  }
  const publish = () => { if (sendMessage(pose())) debug.sent++; };

  /* ── действия объектов (?coop) ──────────────────────────────────────────
     Нажатие по анимации — событие комнаты, а не героя: открытый шкаф открыт у
     всех. Своё нажатие объект исполняет здесь же и повторяется пакетом
     act{tag, action, state}: tag — ключ объекта в World.interactives
     (node.userData.tag, ./world/index.js), action и state — имя действия из
     anim.actions данных комнаты («открыть», «закрыть», act1; имена задаёт автор
     комнаты, в коде их нет). Партнёр играет то же действие, а не нажимает
     заново: toggle на его стороне проиграл бы обратное движение, а «once»
     держит последний кадр — открытое остаётся открытым.
     Новичку — снимок состояний objsState{items:{tag: state}} в ответ на его
     hello. Пришло раньше, чем комната собрана: тег ждёт в unapplied и
     применяется, когда объект появился.
     Дверь-переход в этом же снимке: её состояние — «open» после прохода (см.
     «двери-переходы» ниже), открытая дверь остаётся открытой. */
  const OBJ_ACT = 'act', OBJ_STATE = 'objsState';
  const ACT_PRESS = 'press', ACT_TOGGLE = 'toggle';
  const MODE_ONCE = 'once';       /* режим действия, который держит последний кадр */
  const states = new Map();       /* комната → Map<tag, состояние> (действие или «open» двери) */
  const unapplied = new Set();    /* теги: состояние пришло раньше объекта */
  let actFromNet = false;         /* идёт чужое действие: обратно не шлём */
  /* теги дверей-переходов, у которых открытие уже сыграно: второй раз не жмём
     (дверь с нажатием «toggle» закрылась бы обратно). Сбрасывается при смене
     комнаты — собранная заново дверь снова в исходной позе. */
  const shownDoors = new Set();
  /* дверь-переход (подробно — «двери-переходы» ниже): пакет, состояние в
     снимке комнаты и признак двери. userData.exit на дверь с переходом кладёт
     ./world/transitions.js — по нему дверь и отличается от прочих объектов. */
  const DOOR = 'door', DOOR_STATE = 'open';
  const isDoor = obj => !!(obj && obj.userData && obj.userData.exit);
  /* подпись двери для тоста: prop.<тег>.label из lang/ru.json, иначе сам тег */
  const doorName = tag => t('prop.' + tag + '.label') || tag;

  const stateOf = room => {
    let map = states.get(room);
    if (!map) { map = new Map(); states.set(room, map); }
    return map;
  };
  /* настройка анимации узла: её кладёт ./world/builder.js (userData.anim) */
  const animSpec = obj => {
    const spec = obj && obj.userData ? obj.userData.anim : null;
    return spec && Array.isArray(spec.actions) && spec.actions.length ? spec : null;
  };
  /* действие по имени из данных: по нему состояние и повторяется */
  const actionByName = (spec, name) => spec.actions.find(a => a.name === name) || null;

  /* Какое действие сыграет нажатие: press «toggle» — следующее по кругу от
     играющего (та же арифметика, что nextActionIndex в ./world/builder.js),
     press «play» — назначенное. null — нажатие действие не меняет (pause/live). */
  function pressAction(spec, api) {
    const press = spec.press;
    if (!press || !api) return null;
    if (press.type === 'play') return spec.actions[press.index] || spec.actions[0] || null;
    if (press.type !== 'toggle') return null;
    let at = -1;
    for (let i = 0; i < spec.actions.length; i++) {
      const act = api.actions ? api.actions[spec.actions[i].clip] : null;
      if (act && act === api.current) { at = i; break; }
    }
    return spec.actions[at + 1 >= spec.actions.length ? 0 : at + 1] || null;
  }

  /* Воспроизвести состояние объекта: действие из данных, его clip/mode и общий
     темп (userData.glb — фабрика клипов, ./world/fabrics/glb.js). Нет объекта —
     false, повторим позже; повторять нечего (нет анимации) — true. */
  function playState(tag, state, instant) {
    const obj = World.interactives ? World.interactives[tag] : null;
    if (!obj) return false;
    /* дверь-переход: своих действий «открыть/закрыть» у неё нет — открытие
       играет pressAnim (anim данных), а состояние «open» в снимке комнаты */
    if (state === DOOR_STATE && isDoor(obj)) return openDoor(tag, obj);
    const spec = animSpec(obj), api = obj.userData ? obj.userData.glb : null;
    const action = spec ? actionByName(spec, state) : null;
    if (!action || !api || typeof api.playAction !== 'function') return true;
    actFromNet = true;
    try {
      const played = api.playAction({ clip: action.clip, mode: action.mode, speed: spec.speed });
      /* дверь уже двигается этим клипом — пакет door не повторит его с начала */
      if (isDoor(obj)) shownDoors.add(tag);
      /* снимок: объект сразу в итоговой позе, без проигрывания ролика. Итог
         есть только у «once» (последний кадр); возвращающийся ролик играет. */
      if (instant && played && action.mode === MODE_ONCE && typeof played.getClip === 'function') {
        played.time = played.getClip().duration;
        if (typeof api.pause === 'function') api.pause();
      }
    } finally { actFromNet = false; }
    return true;
  }

  /* Чужое нажатие без имени действия (press pause/live): у нажавшего сыграл
     pressAnim — у нас он же, состояние то же */
  function replayPress(tag) {
    const obj = World.interactives ? World.interactives[tag] : null;
    if (!obj) return;
    const press = obj.userData && obj.userData.pressAnim;
    if (typeof press !== 'function') return;
    actFromNet = true;
    try { press(); } catch (err) { reportActionError(tag, err); } finally { actFromNet = false; }
  }

  /* Своё нажатие: исполнить здесь же и сказать партнёру, какое действие
     сыграло. Полученное из сети обратно не уходит (actFromNet), иначе пакет
     ходил бы по кругу. */
  function actPress(tag, obj, press) {
    const spec = animSpec(obj), api = obj && obj.userData ? obj.userData.glb : null;
    const action = spec ? pressAction(spec, api) : null;
    try { press(); } catch (err) { reportActionError(tag, err); }
    if (actFromNet || !roomId) return;
    const state = action ? action.name : ACT_TOGGLE;
    if (action) stateOf(roomId).set(tag, state);   /* снимок и возврат в комнату */
    netSend({ type: OBJ_ACT, id: myId, tag: tag, action: action ? action.name : ACT_PRESS, state: state });
  }
  pressShared = actPress;

  /* ── двери-переходы (?coop) ─────────────────────────────────────────────
     Проход через дверь — тоже событие комнаты: партнёр остаётся стоять, но
     видит, что дверь открылась. Свой переход уже сыграл нажатие здесь, поэтому
     в канал уходит door{from,to,access}: from — тег двери, через которую прошли
     (у партнёра это та же комната и тот же тег), to — тег двери на той стороне,
     access — требуемый допуск перехода (link.access). Пакет уходит на канал
     прежней комнаты: coopTick переподключит канал уже после смены комнаты, а
     партнёр остался именно в прежней. Героя партнёра не двигаем: он сам решает,
     куда идти. Состояние двери — в общем снимке комнаты (states), поэтому
     новичок получает [{tag, state:"open"}] в objsState. */
  /* Открытие двери: анимация нажатия, если она есть (userData.pressAnim —
     ./world/builder.js), и «open» в снимке комнаты. Второй раз не жмём:
     у двери с нажатием «toggle» это закрыло бы её обратно, а открытая дверь
     остаётся открытой. false — объекта ещё нет, повторит coopTick. */
  function openDoor(tag, obj) {
    if (!obj) return false;
    stateOf(roomId).set(tag, DOOR_STATE);
    if (shownDoors.has(tag)) return true;
    shownDoors.add(tag);
    const press = obj.userData && obj.userData.pressAnim;
    if (typeof press === 'function') {
      actFromNet = true;                      /* чужое открытие обратно не шлём */
      try { press(); } catch (err) { reportActionError(tag, err); } finally { actFromNet = false; }
    }
    return true;
  }

  /* Партнёр прошёл дверь: открываем её у себя и говорим, кто открыл. Комнату
     пакета отбирает onMessage: обе стороны в одной комнате, иначе — мимо. */
  function onDoor(msg) {
    const from = typeof msg.from === 'string' ? msg.from.trim() : '';
    if (!from) return;
    stateOf(roomId).set(from, DOOR_STATE);    /* снимок для новичка — до объекта */
    if (!playState(from, DOOR_STATE, true)) unapplied.add(from);
    /* тост — тот же Bus.emit('toast', {text, kind}), что у toast() в core.js */
    const text = t('toast.coop_door', { name: doorName(from) });
    if (text) toast(text, 'info');
  }

  /* свой переход (движок зовёт из interact): сказать партнёру, какая дверь
     открылась. Тег берём из перехода, иначе — из нажатого объекта. */
  doorShared = function (tag, link) {
    const from = typeof link.from === 'string' && link.from.trim() ? link.from.trim() : tag;
    if (!from) return;
    /* у себя комната уже сменилась, но знание — о прежней: вернувшись, дверь
       найдём открытой так же, как её видит партнёр */
    stateOf(roomId).set(from, DOOR_STATE);
    netSend({
      type: DOOR, id: myId, from: from,
      to: typeof link.to === 'string' ? link.to : '',
      access: Number.isFinite(link.access) ? link.access : 0
    });
  };

  /* Снимок: что открыто в этой комнате, у новичка открыто сразу */
  function sendObjsState() {
    const mine = states.get(roomId);
    if (!mine || !mine.size) return;      /* знать нечего — молчим, не затираем */
    const items = Object.create(null);
    for (const [tag, state] of mine) items[tag] = state;
    netSend({ type: OBJ_STATE, id: myId, items: items });
  }

  function onObjsState(msg) {
    const items = msg.items;
    if (!items || typeof items !== 'object') return;
    const mine = stateOf(roomId);
    for (const tag of Object.keys(items)) {
      const state = items[tag];
      if (!tag || typeof state !== 'string' || !state) continue;
      mine.set(tag, state);               /* снимок партнёра перекрывает наше знание */
      if (!playState(tag, state, true)) unapplied.add(tag);
    }
  }

  function onAct(msg) {
    const tag = typeof msg.tag === 'string' ? msg.tag.trim() : '';
    if (!tag) return;
    const state = typeof msg.state === 'string' ? msg.state.trim() : '';
    if (state && state !== ACT_TOGGLE) {
      stateOf(roomId).set(tag, state);
      if (!playState(tag, state, false)) unapplied.add(tag);
    } else replayPress(tag);
  }

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    debug.recv++;
    /* Пакеты правил адресованы окнам, а не комнате: наряд и разговор общие,
       даже когда герои в разных модулях. Комната отсекает только то, что к
       ней и относится: позу, действия объектов, двери. */
    const global = msg.type === 'leader' || msg.type === 'intent'
      || msg.type === 'intentResult' || msg.type === 'state'
      || msg.type === 'dialogue' || msg.type === 'dialogue:end';
    /* поза из другой комнаты: герои разных комнат не смешиваются. Комната
       сравнивается без крайних пробелов, а расхождение печатается один раз на
       пару комнат: именно оно выглядит как «две разных игры» — канал жив, а
       собеседник выброшен молча */
    const theirRoom = roomOf(msg.room);
    if (!global && theirRoom && theirRoom !== roomOf(roomId)) {
      debug.foreign++;
      note('room:' + theirRoom + '>' + roomId,
        'drop ' + (msg.type || '?') + ' from ' + (msg.id || '—') + ': room=' + theirRoom + ' != ' + roomId);
      return;
    }
    /* правила: пакеты ведущего (leader, intent, state, intentResult, dialogue)
       разбирает host, а позы, hello и действия объектов остаются каналу.
       hello хост тоже смотрит — ведущий отвечает на него снимком сюжета —
       поэтому возврат false здесь означает «иди дальше», а не «не моё» */
    if (netReceive && netReceive(msg)) return;
    if (msg.id === myId) return;                 /* своя же поза — копии себя нет */
    if (msg.type === 'hello') {
      if (typeof msg.id !== 'string' || !msg.id) return;   /* hello без id — не от кого */
      if (!peers.has(msg.id)) peers.set(msg.id, { avatar: null, target: null, moving: false, seen: performance.now() });
      publish();                                 /* новичок видит нашего героя сразу */
      sendObjsState();                           /* и состояния объектов комнаты */
      return;
    }
    if (msg.type === 'pos') {
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.z)) return;
      /* без id поза не опознаётся как чья-то: рисуем её общему партнёру */
      const id = typeof msg.id === 'string' && msg.id ? msg.id : 'peer';
      const peer = peers.get(id) || { avatar: null, target: null, moving: false, seen: 0 };
      peers.set(id, peer);
      peer.target = { x: msg.x, z: msg.z, rot: Number.isFinite(msg.rot) ? msg.rot : 0 };
      /* moving: идёт партнёр или стоит. Поле необязательное — старый партнёр
         без него читается как «стоит», и копия играет Idle */
      peer.moving = msg.moving === true;
      peer.seen = performance.now();
      ensureAvatar(id, peer);
      return;
    }
    /* действие объекта: играем то же действие, что у партнёра, а не нажимаем
       заново — toggle дал бы обратное движение */
    if (msg.type === OBJ_ACT) { onAct(msg); return; }
    if (msg.type === OBJ_STATE) { onObjsState(msg); return; }
    /* партнёр прошёл дверь: его героя не двигаем, дверь открываем */
    if (msg.type === DOOR) { onDoor(msg); return; }
    /* leave: сервер не говорит, кто ушёл — копию снимет молчание (staleMs) */
  }

  function connect() {
    roomId = roomNow();
    debug.room = roomId;
    note('connect:' + roomId, 'комната ' + roomId + ', мой id ' + myId);
    dropAll();
    /* своё знание о комнате — на её объекты: вернулись туда, где шкаф открыт.
       Объектов ещё нет (комната собирается) — их догонит повтор в coopTick. */
    unapplied.clear();
    /* комната собрана заново: дверь снова в исходной позе — открытие играем */
    shownDoors.clear();
    const known = states.get(roomId);
    if (known) for (const [tag, state] of known) if (!playState(tag, state, true)) unapplied.add(tag);
    connectRoom(roomId, onMessage, () => {
      /* канал открыт: сначала приветствие с id, затем поза — иначе партнёр
         узнаёт о герое только со следующим тиком публикации */
      sendMessage({ type: 'hello', id: myId, room: roomId });
      publish();
    });
  }
  connect();
  /* поза публикуется таймером, а не кадром: requestAnimationFrame у скрытой
     вкладки не идёт, а герой в соседнем окне должен стоять там, где он есть */
  sendTimer = setInterval(publish, NET.sendMs);

  coopTick = dt => {
    /* смена комнаты — новое соединение: партнёры разных комнат не смешиваются */
    if (roomNow() !== roomId) connect();
    /* состояние пришло раньше объекта: применяем, как только он появился */
    if (unapplied.size) {
      const known = states.get(roomId);
      for (const tag of [...unapplied]) {
        const state = known ? known.get(tag) : null;
        if (!state || playState(tag, state, true)) unapplied.delete(tag);
      }
    }
    const now = performance.now(), k = Math.min(1, dt * NET.lerp);
    debug.peers = [...peers.keys()];
    debug.ghosts = 0;
    for (const [id, peer] of [...peers]) {
      if (now - peer.seen > NET.staleMs) {   /* партнёр молчит — копия уходит */
        note('stale:' + id, 'партнёр ' + id + ' молчит дольше ' + NET.staleMs + ' мс — копия снята');
        dropPeer(id);
        continue;
      }
      ensureAvatar(id, peer);
      if (peer.avatar) {
        debug.ghosts++;
        if (peer.target) {
          peer.avatar.root.position.x += (peer.target.x - peer.avatar.root.position.x) * k;
          peer.avatar.root.position.z += (peer.target.z - peer.avatar.root.position.z) * k;
          peer.avatar.root.rotation.y += shortest(peer.target.rot - peer.avatar.root.rotation.y) * k;
        }
        /* микшер копии крутится каждый кадр; клип меняется только при смене
           moving — setLocomotion сам выходит, если состояние то же */
        if (peer.avatar.ready) {
          peer.avatar.setLocomotion(peer.moving ? 'run' : 'idle');
          peer.avatar.update(dt, { anim: params.anim });
        }
      }
    }
  };
} else {
  /* без флага правила исполняются в этом окне: сеть не открывается */
  setHostMode('local');
}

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
let T = 0, lastFrame = 0, frameNo = 0, fpsAcc = 0, fpsFrames = 0, fps = 0, nearAcc = 0;
const DEBUG_FRAMES = (() => { try { const n = new URLSearchParams(location.search).get('frames'); return n ? Math.max(1, parseInt(n, 10)) : 0; } catch (e) { return 0; } })();
let __dbgFrames = 0;

function loop(now = performance.now()) {
  if (GRAB && frameNo === 12) grabFrame();
  if (DEBUG_FRAMES && ++__dbgFrames >= DEBUG_FRAMES) { window.__ECHO_FRAMES_DONE__ = true; return; }
  requestAnimationFrame(loop);
  if (params.fps > 0 && now - lastFrame < 1000 / params.fps) return;
  const dt = Math.min((now - lastFrame) / 1000, .05); lastFrame = now; T += dt;
  fpsAcc += dt; fpsFrames++; if (fpsAcc >= .5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  if (!worldFrozen) {
    updateMovement(dt);
    /* в бою активный герой едет узлом к клетке (updateBattleNodes): темп его
       бега считается по скорости узла, а не по ходьбе по клику */
    const heroBattleSpeed = battleHeroSpeedOf(player);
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
    updateBattleNodes(dt);
    /* полоски и числа HP над юнитами: проекция в экранные px — каждый кадр боя */
    updateBattleBars(dt);
    /* эффекты выстрела: сроки трассера, вспышки и искр идут по dt */
    updateBattleFx(dt);
    /* трупы врагов-персонажей: узел оседает на пол по ходу клипа смерти (dt) */
    updateBattleDying(dt);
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
  updateCamera(dt);
  if (frameNo++ % gfx.every === 0) renderer.shadowMap.needsUpdate = true;
  /* зерно постобработки живёт по времени кадра: шум пересобирается каждый кадр */
  gradeU.time.value = T;
  renderer.info.reset();          /* свой сброс: info.render считает кадр целиком */
  composer.render();
  perfTick(now);                  /* замер — после отрисовки, до конца кадра */
  nearAcc += dt; if (nearAcc > .15) { nearAcc = 0; computeNearest(); }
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
   - lang/ru.json — перечитывается словарь (i18n.js), подписи объектов в PROPS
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
const DEV = (() => { try { return new URLSearchParams(location.search).has('dev'); } catch (e) { return false; } })();
/* пауза перед разбором пачки правок, мс — assets/data/config.json (dev.debounceMs) */
const DEV_DEBOUNCE = CONFIG.dev && Number.isFinite(CONFIG.dev.debounceMs) ? CONFIG.dev.debounceMs : 0;

let devQueue = [];        /* пути изменённых файлов, ещё не разобранные */
let devTimer = 0;         /* запланированный разбор очереди */
let devBusy = false;      /* разбор идёт: новые правки ждут его конца */

/* Свежий JSON данных: сервер отдаёт их с Cache-Control: no-store, поэтому
   ответ не может оказаться прошлой версией файла */
async function devJson(file) {
  const res = await fetch('./assets/data/' + file, { cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + file);
  return res.json();
}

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

/* одна правка: применена ли (false — читать нечего либо файл не тот) */
async function applyDevFile(file) {
  if (file === 'world/links.json') return reloadLinks(await devJson(file));
  if (file.startsWith('world/')) {
    /* не объявленный модуль или modules.json: сбрасывать нечего */
    return invalidateModule(file.slice('world/'.length).replace(/\.json$/, ''));
  }
  if (file === 'dialogs.json') return reloadDialogues(await devJson(file));
  if (file === 'quests.json') return reloadQuests(await devJson(file));
  if (file === 'lang/ru.json') {
    if (!reloadDictionary('ru', await devJson(file))) return false;
    refreshLabels();
    return true;
  }
  if (file === 'props-library.json') return reloadLibraryDefinitions(await devJson(file));
  if (file === 'npcs.json') return true;
  return false;
}

/* Разбор пачки правок: комнату пересобираем один раз, тост — на каждый
   файл, и только после успешной пересборки. Ошибка одного файла (битый JSON,
   не тот формат) не отменяет остальные и не роняет игру. */
async function flushDevQueue() {
  devTimer = 0;
  devBusy = true;
  try {
    const applied = [];
    let rebuild = false;
    while (devQueue.length) {
      const file = devQueue.shift();
      try {
        if (!(await applyDevFile(file))) continue;
        applied.push(file);
        if (file.startsWith('world/') || file === 'props-library.json' || file === 'npcs.json') {
          rebuild = true;
        }
      } catch (err) {
        console.error('[dev] правка не применена: ' + file, err);
      }
    }
    if (rebuild) await rebuildDevRoom();
    for (const file of applied) toast(t('toast.dev_reloaded', { file }), 'ok');
  } catch (err) {
    console.error('[dev] комната не пересобрана:', err);
  } finally {
    devBusy = false;
  }
  if (devQueue.length && !devTimer) scheduleDevFlush();
}

function scheduleDevFlush() {
  if (devTimer || devBusy) return;
  devTimer = setTimeout(flushDevQueue, DEV_DEBOUNCE);
}

/* правка на сервере: файл — в очередь, разбор — пачкой */
function devChanged(path) {
  const file = typeof path === 'string' ? path.replace(/^\/+/, '') : '';
  if (!file) return;
  if (!devQueue.includes(file)) devQueue.push(file);
  scheduleDevFlush();
}

if (DEV) connectDev(devChanged);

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
placeHero(roomPlace);
Save.load(true);
Codex.enterLocation(roomPlace && roomPlace.location ? roomPlace.location : CONFIG.player.spawn.location);
loop();

/* отладочная точка боя: только для проверок из tools/shot.py — в консоли window.__BATTLE__ */
window.__BATTLE__ = Battle;
/* отладка: сцена и узлы с оружием — нужна для подгонки винтовки в руке */
window.__SCENE__ = scene;

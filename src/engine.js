/* ══════════════════════════════════════════════════════════════════════════
   src/engine.js · ЛОР-РЕДАКЦИЯ · часть 2/3
   Рендер, камеры, ввод, движение по графу помещений, двери с допуском,
   взаимодействия по данным PROPS, мост в кодекс.
   ══════════════════════════════════════════════════════════════════════════ */

import {emptyProgression} from './core/progression.js';
import {talentEffect,consumableHealing,talentIds} from './core/talent-effects.js';
import {DRONE_DATA} from './core/drone-system.js';
import {syncDroneVisual,animateDroneVisual} from './engine/drone-visual.js';
import {setDroneMutationGuard,setPartyActionGuard,setPartyBattleItemUseHandler,setGroundMutationGuard} from './core.js';
import * as THREE from 'three';

import { CONFIG, CHARACTERS, LOOKS, PROPS, LOCATIONS, SECTORS, HEROES, ITEMS, ACTS, refreshLabels, npcGearDefinition, publicNpcIdentity } from './data.js';
import { t, reloadDictionary, RU_PARTS } from './i18n.js';
import { createAudio } from './engine/audio.js';
import { createArrivalSignals } from './engine/combat-sfx.js';
import {arrivalMode,playArrival} from './engine/arrival-film.js';
import { installCoop } from './engine/coop.js';
import { DEV, createDevChannel } from './engine/dev.js';
import {qaAncientsLookId,qaAncientsDefinition} from './world/qa-ancients-look.js';
import { createFrameStats } from './perf-stats.js';
import { installCamera } from './engine/camera.js';
import { installInteractions } from './engine/interaction.js';
import {pickupVisualDecision} from './engine/pickup-visual.js';
import { reloadDialogues, reloadQuests } from './games.js';
import Core, { Bus, State, Store, Game, Games, Dialogue, Quests, Items, Progress, Save, Combat, log, toast, sfx, setHostMode, Codex, StationMap, PartyGroups, PartyInformation, host as gameHost, Facts, heroMaxHp, resolveKordaVictory, resolveWarehouseVictory, skillbarOrderOf, skillbarSlotsForMember } from './core.js';
import { moveSkillbarSlot, skillbarAbilityIds, peaceSkillbarSlotsOf } from './core/skillbar-order.js';
import {inventoryContextFor,refreshMemberLoadout,healMemberInBattle,storeActiveMember,activateMember,swapPartyMember,partyBattleMember,writeBackPartyHp,awardBattlePartyXp} from './engine/party-equipment.js';
import {computeEquipment,normalizeGear} from './core/equipment.js';
import {selectMember, splitGroup, joinGroups, movePartyMember} from './core/party-groups.js';
import {capturePartyRoom,partyRoomMembers,partyFollowers,arrivePartyGroup,battleRoomMembers} from './engine/party-locations.js';
import { createNetHost } from './core/host.js';
import { projectArrivalNPCs, projectArrivalEnemies, projectArrivalObjects, vonomTransitCast } from './core/arrival-world.js';
import { planArrivalSecurity, resolveArrivalTurretCells } from './core/arrival-security.js';
import { isCivilian,isFoe } from './combat/relations.js';
import { arrivalHudPending, ensureArrivalDeployHud, arrivalSceneNeedsReload, commitArrivalSecurityStage } from './engine/arrival-hud.js';
import {createAmbientCaptionPlacement} from './engine/ambient-caption-placement.js';
import { createPlayer, createPartner } from './world/player.js';
import {createInitialArrivalActorGate,createInitialArrivalRestoreGate,initialArrivalControllers,isInitialArrivalNPC} from './engine/arrival-initial-actors.js';
import {initialHeroPreloadPlan} from './world/initial-model-priority.js';
import { loadModel } from './world/fabrics/model.js';
import { modelLoadTrace } from './engine/model-load-trace.js';
import { refreshUnresolvedGlbs } from './world/fabrics/glb.js';
/* рендер мира — комната из src/world: единственный рендер, флага нет */
import { World, mountWorldNew, enterRoom, reloadRoom, supersedeRoomTransition, triggerTransition } from './world/index.js';
import {corpseRecords,corpseRecord,isDefeated,rememberCorpse,projectCorpsePlacements} from './core/corpse-loot.js';
import {settleCorpseNode} from './world/corpse-scene.js';
/* отражения сцены: своё процедурное окружение из lighting.json → environment
   (вместо белой студии RoomEnvironment); при смене комнаты ставится заново */
import { applyEnvironment, ensureEnvironment, deckEnvironment, HAS_ENV_CONFIG, withDeckMatrices } from './world/environment.js';
import {createTitleFrameGate} from './engine/title-frame.js';
/* предел карты теней из профиля графики — та же формула минимума, по которой
   свет комнаты берёт размер из lighting.json (см. applyShadowCap) */
import { shadowMapLimit } from './world/lighting3.js';
/* данные мира (?dev): сброс кеша модуля и перечитывание библиотеки объектов */
import { invalidateModule, reloadLinks, loadWorld } from './world/loader.js';
import {campaignMapRoute} from './core/station-map-travel.js';
import {createMapTravelFrameGate} from './engine/map-travel-frame.js';
import { reloadLibraryDefinitions } from './world/builder.js';
/* единственный слой интерфейса (меню, кодекс, HUD, окна, пауза, настройки) */
import { UI, Bridge } from './ui2/index.js';
/* боевое ядро и правило доступности слота — одно на экран и на клавиши:
   иначе клавиша 5 запускала бы то, что кнопка показывает серой */
import { createBattle } from './combat/index.js';
import { battleGridOf } from './combat/core.js';
import {captureEntryObservations} from './combat/entry-visibility.js';
import { isPeaceAreaConsumable,selectPeaceArea,previewPeaceArea } from './core/peace-area-action.js';
import { applyInitialBattleCell } from './combat/initial-placement.js';
/* чистая модель боя и вид боевой сцены: движок остаётся оркестратором */
import {
  BATTLE_NEIGHBOURS, REACH_EPS, shortest, cellCentreOf, cellAtPoint, sectorPolygon,
  battleLineOfSight, moveFocusOf, reconcileMoveFocus, abilityDefOf, battleWeaponsOf, selectedAttackHand, battleShotIsMelee,
  battleForecastOptions, battleReachOf, battleActionCost, isCellAbility, battleSlotsOf,
  battleQueueForecastOf, battleQueueBrief, battleQueueView, battleCellGap, coverAtCellFor, focusedCoverCueOf,
  flankTargetFor, enemyOnFlankSide, flankCells, rushCells, enemyInContact,
  enemyTacticOf, enemyTargetClassOf, nearestLivingHeroOf, nearestHeroFor, enemyTargetReachable,
  nearestReachableHero, enemyReachableSet, enemyCellFree, peaceRoll, peaceD20, attackRollOf,
  damageRollOf, enemyDefOfPeace
} from './combat/scene.js';
/* решения ИИ: цель, клетка, профиль сложности. Движок только исполняет */
import { chooseTarget, profileOf, supportTarget, hpPct, planAction } from './combat/ai.js';
import * as Perception from './combat/perception.js';
import {planProfileActions} from './combat/ai-planner.js';
import { createBattleView } from './combat/scene-view.js';
import { slotReason } from './ui2/combat.js';
/* канал комнаты (?coop): WebSocket /__ws, второй герой приходит по сети.
   Канал правок (?dev) — тот же адрес, отдельное соединение: connectDev */
import { connectRoom, sendMessage, connectDev } from './net.js';

window.__ECHO_BOOT__ = true;
// Normal title defers the initial scene; explicit eager fallback and direct game/editor URLs never wait.
const coldTitleStartup=UI.deferInitialScene(location.href);
if(coldTitleStartup)await coldTitleStartup;
if(coldTitleStartup)UI.coldSceneStage('boot.cold_renderer');
const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
/* камера: все числа — в config.camera; перевод угла к горизонту в полярный
   угол OrbitControls делает src/engine/camera.js (phi = 90° − угол). */
const CM = CONFIG.camera;
/* группа: состав, клавиши переключения и числа следования — config.party.
   состав строится по PartyGroups.roster(): одиночный сюжет, тестовый
   напарник в демо-аренах, сохранённые участники и сюжетное присоединение. */
const PT = CONFIG.party || {};
/* без списка клавиш группа всё равно переключается: остаётся прежняя F1
   (центрирование на герое — режим группы из одного участника) */
const SWITCH_KEYS = Array.isArray(PT.switchKeys) && PT.switchKeys.length ? PT.switchKeys : ['F1'];
const memberIds = PartyGroups.roster();
if (!memberIds.length) {
  const own = Object.keys(CHARACTERS).find(k => CHARACTERS[k].player) || Object.keys(CHARACTERS)[0];
  if (own) memberIds.push(own);
}

// A/B captures can pin the same base profile without touching persisted settings.
const previewBase = DEV && new URLSearchParams(location.search).get('renderBase');
const renderProfile = () => ['potato', 'opt', 'max', 'ultra', 'ultra2'].includes(previewBase) ? previewBase : params.profile;

function normalizeEnemyDisplayMode(value) {
  if (value === true) return 2;
  if (value === false) return 1;
  // Do not coerce a missing/null/empty value into skip mode (0).
  if(typeof value!=='number'&&!(typeof value==='string'&&/^[0123]$/.test(value)))return 1;
  const n = Number(value);
  return [0,1,2,3].includes(n)?n:1;
}
function storedEnemyDisplayMode(saved){
  // Read the raw persisted object, not the defaults merged into params.
  if(Object.prototype.hasOwnProperty.call(saved||{},'fastEnemyMode')){
    const value=saved.fastEnemyMode;
    return typeof value==='boolean'?1:normalizeEnemyDisplayMode(value);
  }
  return typeof saved?.fastEnemyTurns==='boolean'?normalizeEnemyDisplayMode(saved.fastEnemyTurns):1;
}
const params = { ...CONFIG.defaults };
let savedParams=null;
try { const s = JSON.parse(Store.get(CONFIG.settingsKey) || 'null'); if (s?.params) {savedParams=s.params;Object.assign(params, s.params);} } catch (e) {}
/* сложность ИИ — обычная настройка движка: пишется в params и localStorage */
if (!params.aiProfile) params.aiProfile = 'normal';
/* Миграция скорости ходов врагов: старый fastEnemyTurns (bool) -> fastEnemyMode (0..3).
   0=пропуск, 1=×1, 2=×2, 3=×3. false->1, true->2; уже сохранённый 0/1/2/3 не теряем. */
params.fastEnemyMode=storedEnemyDisplayMode(savedParams);
delete params.fastEnemyTurns;
let gfx = CONFIG.graphics[renderProfile()] || CONFIG.graphics.opt;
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
/* Сцена рисуется в линейный HDR-буфер. ACES и sRGB применяются один раз
   в ColorGrade. Для остальных режимов вывода SceneComposer включает OutputPass.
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
  get party() { return presentMembers(); },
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
const { controls, composer, bloomPass, gradeU, applyPostfx, onResize, setIso,
  panCamera, syncCameraToFocus, orbitTo, clampTilt, rotateAzimuth, applyAzimuth,
  zoomByWheel, tacticalView, roomRect, clampToRoom, updateCamera } = camApi;
addEventListener('resize', onResize);
// Перенос окна между мониторами может изменить DPR без изменения CSS-размера.
function watchPixelRatio() {
  const query = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
  query.addEventListener('change', () => {
    watchPixelRatio();
    if (renderer.getPixelRatio() !== Math.min(devicePixelRatio || 1, gfx.pr)) onResize();
  }, { once: true });
}
watchPixelRatio();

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
let mapTravelBusy=false;
const mapTravelFrame=createMapTravelFrameGate();
/* комната в кадре: её запись из assets/data/world/*.json. Нужна бою — враги
   комнаты (room.enemies) и её прямоугольник приходят только отсюда */
let currentRoom = null;
let mountedCorpseSignature='';
const corpseSignature=id=>JSON.stringify(corpseRecords(State.world,id).map(r=>[r.id,r.x,r.z,r.facing,r.deathClip,r.appearance]));
// Transient presentation only: the actual battle unit owns converted HP.
let arrivalOpeningFeedback = null;
let arrivalOpeningArea = null;
/* группа в кадре: [{ id, ctl, facing, following }], ctl === player — активный.
   Заполняется после создания героя (ниже); до этого null — placeHero не трогает
   спутников, которых ещё нет. */
let party = null;
// Only the current room is rendered. Separate groups retain their own poses.
function partyIds(){return (party||[]).map(m=>m.id);}
function partyPositions(){return (party||[]).map(m=>({id:m.id,x:m.ctl.root.position.x,z:m.ctl.root.position.z,facing:m.ctl.root.rotation.y}));}
function localPartyState(){return gameHost().mode==='local'?State.player.partyGroups:null;}
function presentMembers(){
  const ids=new Set(partyRoomMembers(localPartyState(),State.player.location,partyIds()));
  return (party||[]).filter(m=>ids.has(m.id));
}
function capturePartyScene(){
  const p=State.player;
  if(!localPartyState()||!party||!player)return;
  p.partyGroups=capturePartyRoom(p.partyGroups,p.location,partyPositions());
  const a=p.partyGroups.participants[p.partyGroups.activeMember];
  if(a?.roomId===p.location){p.pos={x:a.x,z:a.z};p.facing=a.facing;}
}
function applyPartyRoom(roomId,y){
  const g=localPartyState();if(!g)return;
  for(const m of party||[]){
    const pose=g.participants[m.id],present=pose?.roomId===roomId;
    m.ctl.root.visible=present;
    if(!present){m.following=false;m.ctl.setLocomotion('idle');continue;}
    m.ctl.root.position.set(pose.x,y,pose.z);m.ctl.root.rotation.y=pose.facing;
    m.facing=pose.facing;m.following=false;m.ctl.setLocomotion('idle');
  }
}
Bus.on('save:before',()=>{if(!pendingArrival)capturePartyScene();World.captureNpcRoutines?.();});

function syncAllDroneVisuals(){for(const m of party||[]){const d=Items.drone(m.id);syncDroneVisual(m.ctl?.root,DRONE_DATA.chassis[d?.chassis]?.type||null);}}
Bus.on('drone',syncAllDroneVisuals);
Bus.on('loaded',syncAllDroneVisuals);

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
function placeHero(p,{restore=false}={}) {
  intApi.npcHover.clear();
  const hadGroups=!!localPartyState();
  if(!restore)capturePartyScene();
  let g=gameHost().mode==='local'&&party?PartyGroups.sync({initialize:true,roster:partyIds()}):null;
  const keepPositions=restore&&hadGroups&&g?.participants[g.activeMember]?.roomId===p.location;
  if(g&&p.location){
    State.player.partyGroups=arrivePartyGroup(g,p.location,{x:p.x,z:p.z,facing:Number.isFinite(p.facing)?p.facing:0},{restore:keepPositions});
    g=State.player.partyGroups;
    applyPartyRoom(p.location,Number.isFinite(p.y)?p.y:0);
  }else if(party){for(const m of party)m.ctl.root.visible=true;}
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
  if(!keepPositions)snapCompanions();
  capturePartyScene();syncAllDroneVisuals();
}
/* прибытие в другую комнату: комнату собирает src/world/index.js,
   позу героя ставит движок — тем же способом, что teleportHome() */
function onEnterRoom(spawn, room) {
  if (room && room.id!=='loc_main') {
    arrivalOpeningFeedback=null;arrivalOpeningArea=null;
    if(!battle&&player?.combatOn)player.reset();
  }
  clearPeaceAreaTargeting();
  if (room) {currentRoom = room;mountedCorpseSignature=corpseSignature(room.id);}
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
let roomNPCSignature = '';
const npcsSignature = (room, list) => room.id + ':' + list.map(n => typeof n === 'string' ? n : n?.id).join(',') + '|enemies:' + projectArrivalEnemies(room, State.flags, State.world?.arrivalSecurity).map(n => n.id).join(',') + (['loc_dock_technical','loc_security_post'].includes(room.id) ? '|objects:' + projectArrivalObjects(room, State.flags).map(o => o.id).join(',') : '');
function selectRoomNPCs(room) {
  const selected = projectArrivalNPCs(room, State.flags, !!State.started, State.world?.arrivalSecurity);
  roomNPCSignature = npcsSignature(room, selected);
  // Keep the story signature. Only an in-flight save needs a lobby actor.
  if (resumeVonomDeparture(room) && !selected.some(n=>n.id==='vonom')) {
    const doctor=room.npcs.find(n=>n.id==='vonom');
    if(doctor)return [...selected,doctor];
  }
  if(State.flags.f_arrival_onboarding_complete&&!State.world?.arrivalSecurity?.deadNpcs?.includes('vonom')){
    return vonomTransitCast(room,selected,currentRoom?.id,State.world?.npcRoutines,!!pendingArrival?.npcRestore);
  }
  return selected;
}
function resumeVonomDeparture(room) {
  return room?.id==='loc_main' && pendingArrival?.npcRestore && State.flags.f_arrival_onboarding_complete &&
    State.world?.npcRoutines?.loc_main?.vonom?.departing===true && !State.world.arrivalSecurity?.deadNpcs?.includes('vonom');
}
/* У встроенных GLB группы нет подмены текстур через LoadingManager.
   И запрос, и шаблон разделяются с createPlayer. Сбой обработает его штатный путь. */
if ((new URLSearchParams(location.search).get('room') || 'loc_main') === 'loc_main') {
  for (const url of initialHeroPreloadPlan(memberIds.map(id=>CHARACTERS[id]))) loadModel(url).catch(() => {});
}
if(coldTitleStartup)UI.coldSceneStage('boot.cold_world');
const initialActorGate=createInitialArrivalActorGate();
const initialRestoreGate=createInitialArrivalRestoreGate();
const modelView = {origin:()=>roomPlace,initialActorPriority:node=>initialActorGate.active&&isInitialArrivalNPC(node)};
const mounted = await mountWorldNew(scene, renderer, camera, controls, { modelView, onEnterRoom, selectNPCs: selectRoomNPCs, selectEnemies: room => projectCorpsePlacements(State.world,room.id,projectArrivalEnemies(room, State.flags, State.world?.arrivalSecurity)), selectObjects: room => projectArrivalObjects(room, State.flags),
  npcMemory:{
    enabled:()=>State.started&&gameHost().mode==='local',
    canCapture:()=>!pendingArrival?.npcRestore,
    read:roomId=>State.world?.npcRoutines?.[roomId],
    write:(roomId,snapshot)=>{const store=State.world.npcRoutines||(State.world.npcRoutines={});store[roomId]=snapshot;}
  }
});
setRoomEnvironment();
roomPlace = placeForRoom(mounted.room, mounted.spawn);
const startingPlace = { ...roomPlace };
currentRoom = mounted.room;
// The initial mount does not run onEnterRoom; record the projection actually mounted.
mountedCorpseSignature = corpseSignature(mounted.room.id);
/* первый участник группы — управляемый герой: его создаёт тот же конструктор,
   что и героя раньше, только персонаж берётся из состава (config.party.members) */
/* ?play=1: отладочный старт ждёт готовности героя. Флаг ставит playWhenReady
   (ниже), гасит onReady героя: старт не может опередить модель. */
let playPending = false;
let startupDeck = World.deckReflection;
let heroLoaded, bootMessage;
const firstHero = startupDeck && new Promise(resolve => { heroLoaded = resolve; });
if(coldTitleStartup)UI.coldSceneStage('boot.cold_hero');
let player = createPlayer({
  def: CHARACTERS[memberIds[0]],
  stageFloor: mounted.room.id==='loc_main',
  onProgress: p => UI.bootProgress(p),
  onReady: fb => {
    const message = fb ? t('boot.rig_skeleton') : t('boot.rig_loaded');
    if (heroLoaded) { bootMessage = message; heroLoaded(); }
    else UI.bootDone(message);
    if (fb) toast(t('toast.fbx_fallback'), 'warn');
    if (playPending) { playPending = false; playWhenReady(); }
    // Ownership can change while this member's rig is loading.
    applyPartyMemberLook(memberIds[0]);
  }
});
scene.add(player.root);
/* остальные участники — те же контроллеры, модель и клипы у них общие с героем
   (кэш в src/world/player.js): лишней загрузки на каждого нет. Кольцо героя
   (setMark) горит только у активного. */
party = [{ id: memberIds[0], ctl: player, facing: 0, following: false }];
player.setMark(true);
for (const id of memberIds.slice(1)) {
  const ctl = createPlayer({ def: CHARACTERS[id], onReady:()=>applyPartyMemberLook(id) });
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
   участника (switchMember, свой набор снаряжения у каждого). */

function lookOfGear(gear) {
  const itemId = gear && typeof gear === 'object' ? gear.body : null;
  const it = itemId ? ITEMS[itemId] : null;
  const look = it && typeof it.look === 'string' ? it.look : '';
  return look && Object.prototype.hasOwnProperty.call(LOOKS, look) ? look : null;
}

function heroLookDef(lookId) {
  const base = (player && player.def && CHARACTERS[player.def.id]) || CHARACTERS[memberIds[0]] || CHARACTERS.noa;
  const qaLook = qaAncientsDefinition(base,lookId);
  return qaLook || (lookId && Object.prototype.hasOwnProperty.call(LOOKS, lookId) ? { ...base, ...LOOKS[lookId] } : base);
}

function applyHeroLook(lookId) {
  if (!player) return;
  const qaLook = qaAncientsLookId({search:location.search,hostname:location.hostname,dev:DEV,
    demo:Save.isDemo?.(),demoRoom:Save.demoRoom?.(),characterId:player.def?.id});
  const look = qaLook || (typeof lookId === 'string' && Object.prototype.hasOwnProperty.call(LOOKS, lookId) ? lookId : null);
  if (!player.ready) return; // onReady reads this member's current gear.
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
const arrivalSignal = createArrivalSignals(name=>Audio.play(name));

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
  gfx = CONFIG.graphics[renderProfile()] || CONFIG.graphics.opt;
  /* 0 — тени выключены совсем: ни одного прохода по картам теней */
  const on = gfx.shadow > 0;
  renderer.shadowMap.enabled = on;
  if (on !== shadowsWereOn) { shadowsWereOn = on; scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); }); }
  renderer.shadowMap.needsUpdate = true;
  applyShadowCap(gfx.shadow);
  onResize();
}

/* взаимодействия, маркер, видимость, движение и группа живут в
   src/engine/interaction.js; здесь только подключение с доступом к состоянию
   движка (геттеры/сеттеры: владение переменными остаётся у движка). */
/* выбранный строй спутников: узор из config.party.formations, меняется
   кнопкой «Строй» в HUD и влияет и на стойку, и на движение */
let partyFormation = typeof PT.formation === 'string' && PT.formation ? PT.formation : 'fan';

const intApi = installInteractions({
  params, shortest, key, Audio, _v, _prev, _dir, ray, ndc, scene,
  applyHeroLook, lookOfGear, centerOnHero, refreshPeacePanel, battleClick, peaceClick, preserveFloorPickupVisual,
  get player() { return player; }, set player(v) { player = v; },
  get party() { return party; },
  get presentParty() { return presentMembers(); },
  get followers() { return partyFollowers(localPartyState(),Items.activeMemberId(),partyIds()); },
  onMemberSwitch: (fromId, toId) => applyMemberSwap(fromId, toId),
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
  get camera() { return camera; },
  get formation() { return partyFormation; },
  get sneaking() { return sneaking; },
  get sneakSpeedMul() { return PERCEPTION.sneakSpeedMul; }
});
const { stopMoving, faceObject, grantAccess, interact, terminalCheck, openTerminal,
  reportActionError, segmentHitsWall, computeNearest, routeTo, handleTap,
  updateMovement, updateParty, snapCompanions, switchMember: switchPartyModel, updateMarker,
  updateFocusRing, showMarker, hideMarker, tapPoint } = intApi;

/* ── присоединение напарника по ходу игры ────────────────────────────────
   UNI-7 ждёт в loc_test: диалог (assets/data/dialogs.json → uni7.join)
   ставит флаг uni7_joined и шлёт событие party:join:uni7. Флаг переживает
   загрузку: при старте напарник возвращается в группу, а его NPC-двойник
   скрывается. */
function npcNodeOf(dialogueId) {
  let found = null;
  scene.traverse((node) => {
    if (found || !node || !node.userData) return;
    if (node.userData.dialogue === dialogueId) found = node;
  });
  return found;
}

// Select a member without moving anyone else; load another room only when
// the selected member is actually there. Remotely stored poses are never
// replaced by the door spawn on selection.
function finishPartySwitch(i){
  const m=party?.[i];if(!m)return false;
  if(!switchPartyModel(i))return false;
  const p=State.player,g=localPartyState();
  if(g){p.partyGroups=selectMember(g,m.id);PartyInformation.transition(g,p.partyGroups);}
  facing=m.ctl.root.rotation.y;
  p.pos={x:m.ctl.root.position.x,z:m.ctl.root.position.z};p.facing=facing;
  return true;
}
async function switchMember(i){
  const m=party?.[i];if(!m||pendingArrival||State.dialogue||photoMode||worldFrozen||mapTravelBusy)return false;
  if(battle&&!battleHeroes?.[m.id])return false;
  const g=localPartyState(), destination=g?.participants[m.id];
  if(!destination||destination.roomId===State.player.location){
    capturePartyScene();return finishPartySwitch(i);
  }
  if(battle)return false;
  capturePartyScene();stopMoving();
  const request={roomId:destination.roomId,pose:destination}, source=State.player.location;
  const oldState=State.player.partyGroups,oldIndex=party.findIndex(x=>x.ctl===player),oldPose=oldState.participants[oldState.activeMember];
  pendingArrival=request;
  try{
    const result=await enterRoom(destination.roomId);
    if(pendingArrival!==request)return false;
    if(!result||roomPlace.location!==destination.roomId)throw Error('Room unavailable');
    if(!finishPartySwitch(i))throw Error('Member unavailable');
    const point=World.nav.locationAt(destination.x,destination.z)===destination.roomId
      ?World.nav.resolve(roomPlace,{x:destination.x,z:destination.z}):roomPlace;
    placeHero({...roomPlace,...point,facing:destination.facing},{restore:true});
    return true;
  }catch(error){
    console.warn('[party switch]',error);
    if(pendingArrival===request){
      try{
        if(roomPlace.location!==source)await enterRoom(source);
        if(roomPlace.location===source){
          if(oldIndex>=0&&party[oldIndex].ctl!==player)finishPartySwitch(oldIndex);
          State.player.partyGroups=oldState;
          placeHero({...roomPlace,x:oldPose.x,z:oldPose.z,facing:oldPose.facing},{restore:true});
        }
      }catch(recoveryError){console.warn('[party switch recovery]',recoveryError);}
    }
    return false;
  }finally{
    const next=pendingArrival;pendingArrival=null;
    if(next&&next!==request)restoreLocation(next);
  }
}

function joinPartyMember(id,{restoring=false,silent=false}={}) {
  if (!CHARACTERS[id] || party.some((m) => m.id === id)) return false;
  const ctl = createPlayer({ def: CHARACTERS[id], onReady:()=>applyPartyMemberLook(id) });
  ctl.setMark(false);
  scene.add(ctl.root);
  party.push({ id, ctl, facing, following: false });
  /* у нового участника своя сумка снаряжения и своё развитие */
  const p = ensureMemberMaps();
  if (!p.members[id]) p.members[id] = defaultMember(id);
  if (!hasGear(p.gears[id])) p.gears[id] = defaultGearOf(id);
  if(!restoring){
    if(localPartyState())PartyGroups.sync({roster:partyIds()});
    snapCompanions();capturePartyScene();
  }
  if(!silent)toast(t('toast.party_join', { name: CHARACTERS[id].name }) || '', 'ok');
  return true;
}

function hideStoryNPC(dialogueId) {
  const npc = npcNodeOf(dialogueId);
  if (!npc) return;
  npc.visible = false;
  if (currentRoom) roomNPCSignature = npcsSignature(currentRoom, projectArrivalNPCs(currentRoom, State.flags, !!State.started, State.world?.arrivalSecurity));
}
function joinUni7(options) {
  joinPartyMember('uni7',options);
  hideStoryNPC('uni7.hub');
  hideStoryNPC('uni7.join');
}
function removePartyMember(id) {
  const index = party.findIndex(m => m.id === id);
  if (index < 0) return;
  const m = party[index];
  if (player === m.ctl) {
    const fallback = party.find(x => x !== m);
    if (!fallback) return;
    stopMoving();
    m.ctl.setMark(false);
    player = fallback.ctl;
    player.setMark(true);
  }
  party.splice(index, 1);
  scene.remove(m.ctl.root);
  m.ctl.dispose?.();
}
function removeUni7IfNotJoined() {
  if(!State.flags?.uni7_joined)removePartyMember('uni7');
}
/* New/load can change the actual roster without reloading this JS module.
   Retire obsolete demo/legacy controllers before member maps or HUD read
   them; only restore explicitly saved or arena participants. */
function syncConfiguredMembers() {
  const wanted=new Set(PartyGroups.roster());
  for(const m of [...party])if(m.id!=='uni7'&&!wanted.has(m.id))removePartyMember(m.id);
  for(const id of wanted)if(id!=='uni7')joinPartyMember(id,{restoring:true,silent:true});
}

/* ── состояние участников группы ─────────────────────────────────────────
   У каждого члена группы своё снаряжение и развитие. Активный носит их в
   State.player (gear, xp, level, points, attrs, hp...), остальные лежат в
   State.player.gears и State.player.members. При переключении (F1–F4)
   наборы меняются местами, поэтому экраны инвентаря и развития показывают
   именно активного члена группы, включая UNI-7. activeMember помнит, чей
   набор сейчас в State.player: после загрузки активным снова становится
   первый по составу, и без этой метки его набор затёрся бы чужим. */
function memberIdentity(id) {
  const chr = CHARACTERS[id] || {};
  return {
    name: chr.name || CONFIG.player.name,
    role: chr.role || '',
    /* uni.png — портрет UNI-7 из кодекса; key карточки HUD нужен, чтобы
       спрайт Ноа не растягивался на одиночный портрет */
    portrait: id === 'uni7' ? './assets/img/uni.png' : '',
    face: id
  };
}

function defaultMember(id) {
  const attrs = { ...(HEROES[id]?.attrs || CONFIG.player.attrs) };
  const hpMax = heroMaxHp(attrs);
  return {
    xp: 0, level: 1, points: 0, attrs, progression:emptyProgression(),
    hp: hpMax, hpMax, maxHp: hpMax
  };
}

function ensureMemberMaps() {
  const p = State.player || {};
  p.gears = p.gears && typeof p.gears === 'object' ? p.gears : {};
  p.members = p.members && typeof p.members === 'object' ? p.members : {};
  return p;
}

/* базовый комплект участника: config.party.baseGear, у персонажа может быть
   свой gear в CHARACTERS. Пустой набор считается отсутствующим — иначе
   старый сейв с пустой сумкой снаряжения оставил бы напарника без оружия. */
function defaultGearOf(id) {
  const own = CHARACTERS[id] && CHARACTERS[id].gear;
  const base = own && typeof own === 'object' ? own
    : (PT.baseGear && typeof PT.baseGear === 'object' ? PT.baseGear : {});
  return normalizeGear(base);
}

function hasGear(gear) {
  return !!(gear && typeof gear === 'object' && Object.keys(gear).length);
}

/* развитие участника: у активного оно в State.player, у остальных в members */


function applyMemberIdentity(id) {
  Object.assign(State.player, memberIdentity(id));
}

function applyPartyMemberLook(id) {
  const member=party?.find(m=>m.id===id);
  const look=lookOfGear(Items.gearOf(id));
  if(member?.ctl===player)applyHeroLook(look);
  else if(member?.ctl?.ready&&member.ctl.lookId!==look){
    const base=CHARACTERS[id];
    if(base)member.ctl.setLook?.(look?{...base,...LOOKS[look]}:base,look);
  }
}
function initMemberState() {
  const p=ensureMemberMaps();
  const savedId=p.activeMember||p.hero||memberIds[0]||'noa';
  storeActiveMember(p,savedId);
  for(const id of party.map(m=>m.id)){
    if(!p.members[id])p.members[id]=defaultMember(id);
    if(!hasGear(p.gears[id]))p.gears[id]=defaultGearOf(id);
  }
  const desired=party.find(m=>m.id===savedId)||party.find(m=>m.id===memberIds[0])||party[0];
  if(!desired)return;
  if(player!==desired.ctl){player?.setMark(false);player=desired.ctl;player.setMark(true);}
  activateMember(p,desired.id,defaultMember,defaultGearOf);
  applyMemberIdentity(desired.id);
}
function applyMemberSwap(fromId,toId){
  const p=ensureMemberMaps();swapPartyMember(p,fromId,toId,defaultMember,defaultGearOf);
  applyMemberIdentity(toId);Bus.emit('gear',p.gear,toId);Bus.emit('items',State.inv);Core.touch();
}
initMemberState();
Bus.on('loaded', () => {
  syncConfiguredMembers();
  removeUni7IfNotJoined();
  if(State.flags?.uni7_joined)joinUni7({restoring:true});
  initMemberState();syncAllDroneVisuals();
  for(const m of party)applyPartyMemberLook(m.id);
});

Bus.on('world:event', (event) => {
  if (event === 'party:join:uni7') joinUni7();
  if (event === 'fact:f_arrival_onboarding_complete' && currentRoom?.id==='loc_main') {
    // The story projection already moved him. Don't rebuild the room mid-walk.
    roomNPCSignature=npcsSignature(currentRoom,projectArrivalNPCs(currentRoom,State.flags,!!State.started,State.world?.arrivalSecurity));
    World.beginVonomDeparture?.();
  }
});
if (State.flags && State.flags.uni7_joined) joinUni7();



/* ══════════════════════════════════════════════════════════════════════════
   БОЙ · экран поверх ядра src/combat/core.js
   Ядро считает всё: инициативу, AP, путь, попадание, урон, кулдауны, лог.
   Движок здесь — связь боя с миром и кадром:
   - вход: враг замечает героя (восприятие: конус зрения, линия видимости,
     шкала тревоги; updateBattle) или игрок сам атакует врага в мире
     (beginBattleFromAttack); из незамеченной скрытности — сюрприз;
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
function enemyDisplayRate() {
  return normalizeEnemyDisplayMode(params.fastEnemyMode);
}
function setEnemyRatePreference(mode) {
  // mode: 0=skip, 1=×1, 2=×2, 3=×3
  params.fastEnemyMode = normalizeEnemyDisplayMode(mode);
  persist();
  // Текущий таймер шага не переустанавливаем — действие не должно повториться.
  if (battle) {
    battleView.syncEnemyRate();
    refreshBattle();
  }
  UI.syncParams();
  return enemyDisplayRate();
}
function toggleEnemyRate() {
  if (!battle || battleResult || battleCineActive()) return;
  const currentMode = enemyDisplayRate();
  const nextMode = currentMode >= 3 ? 0 : currentMode + 1;
  return setEnemyRatePreference(nextMode);
}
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
/* ── восприятие, скрытность и старт боя ───────────────────────────────────
   Вместо «пузыря» startRadius: враг замечает героя, если тот в конусе зрения,
   в пределах радиуса и на линии видимости. Шкала тревоги растёт, пока видит,
   и гаснет, когда герой ушёл. Скрытность уменьшает радиус и скорость шага.
   Числа — config.combat.perception, у типа врага переопределение в
   combat.json → enemies.<тип>.perception. Правила угла и шкалы —
   src/combat/perception.js. */
const PERCEPTION = Perception.perceptionOf(BC.perception);
const enemyAlert = new Map();     /* id врага → тревога 0…1 */
const enemySeeing = new Set();    /* кого враг видит прямо сейчас */
const alertSprites = new Map();   /* id врага → спрайт ?/! над головой */
let enemyNodeCache = null;        /* узлы врагов текущей комнаты */
let perceptionRoomId = null;
let sneaking = false;
let alertTextureQ = null, alertTextureBang = null;
let sightConeGroup = null;
let perceptionAccum = 0;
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
/* отдельный лог решений: не интерфейс, читается из консоли как window.__AI_LOG__ */
const AI_LOG = [];
if (typeof window !== 'undefined') window.__AI_LOG__ = AI_LOG;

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
let battleCine = null;          /* кинокадр крита: {active,kind,impactDone,finalized,skipQueued,...} */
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
const battleAIUses=new Map();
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
let peaceAreaGrid=null,peaceAreaAt=0;
const peaceOpeningCommitted=new WeakSet();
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
    get graphicsProfile() { return renderProfile(); },
    get heroes() { return battleHeroes; },
    get enemies() { return battleEnemies; },
    get enemyPrev() { return battleEnemyPrev; },
    get enemyRate() { return enemyDisplayRate(); },
    get cinematic() { return battleCineActive(); },
    get heroFace() { return battleHeroFace; },
    get deckY() { return battleDeckY; },
    get rectBox() { return battleRectBox; },
    get screen() { return Battle.screen; },
    get party() { return party; },
    get player() { return player; },
    get dying() { return battleDying; },
    get heroDying() { return battleHeroDying; },
    get critDisplaySnapshot() {
      const c = battleCine;
      return (c && c.active && !c.impactDone && c.hpSnapshot) ? c.hpSnapshot : null;
    },
    get camera() { return camera; }
  },
  callbacks: {
    /* активный герой доехал до клетки: позиция и HP уходят в состояние */
    onLead(lead) {
      const selected=battle?.unit(Items.activeMemberId())||lead;
      State.player.pos.x = selected.x;
      State.player.pos.z = selected.z;
      writeBackHeroHp();
    },
    /* разворот модели: участник группы и, если это игрок, мировое лицо */
    onFace(member, ctl, yaw) {
      member.facing = yaw;
      if (ctl === player) { facing = yaw; State.player.facing = yaw; }
    },
    sfx(name,point,eventKey) { playBattleSound(name,point,eventKey); }
  }
});

/* Слоты юнита с текущим выбором и данными отряда: одна обёртка на боевую и
   мирную панель (src/combat/scene.js: battleSlotsOf). Вне боя units пуст. */
function baseBattleSlotsFor(unit) {
  return battleSlotsOf(unit, {
    selection: battleSelected,inBattle:!!battle,
    combatData: COMBAT_DATA,
    abilities: battleAbilities && unit ? battleAbilities[unit.id] : null,
    units: battle ? battle.units : [],
    /* клетки вентиляции в мировых координатах: слот появляется на решётке */
    ventPoints: battle && battle.grid && typeof battle.ventCells === 'function'
      ? battle.ventCells().map(c => cellCentreOf(battle.grid, c.i, c.j)) : [],
    gridCellM: COMBAT_RULES.gridCellM,
    nameOf: battleNameOf
  });
}

/* Единственный порядок слотов: персональный порядок участника применяется и
   к отрисовке, и к исполнению по индексу/горячей клавише. */
function battleSlotsFor(unit) {
  const slots = baseBattleSlotsFor(unit);
  const memberId = unit && typeof unit.id === 'string' ? unit.id : '';
  if (!memberId) return slots;
  return skillbarSlotsForMember(State.player?.skillbarOrders, memberId, slots);
}

function skillbarOrdersMap() {
  const p = State.player || (State.player = {});
  if (!p.skillbarOrders || typeof p.skillbarOrders !== 'object' || Array.isArray(p.skillbarOrders)) {
    p.skillbarOrders = {};
  }
  return p.skillbarOrders;
}

function skillbarEditingUnit() {
  if (battle) {
    const cur=battle.current();
    if (!cur||cur.kind!=='hero'||cur.dead||cur.downed||battleBusy||battleResult||battleCineActive()) return null;
    return Battle.screen?.isOrderEditing?.(cur.id) ? cur : null;
  }
  const memberId=Items.activeMemberId();
  return Battle.screen?.isOrderEditing?.(memberId) ? peaceHeroUnit(true) : null;
}

function refreshSkillbarOrder() {
  Core.touch();
  // Never overwrite a campaign save midway through combat: the character
  // order persists in State and is included in the next ordinary safe save.
  if (battle) refreshBattle();
  else { if (State.started) Save.save(true); refreshPeacePanel(); }
}

function moveSkillbarOrder(fromKey, toKey) {
  const hero=skillbarEditingUnit();
  if (!hero) return false;
  const memberId=hero.id,orders=skillbarOrdersMap();
  const raw = skillbarOrderOf(orders, memberId);
  const next = moveSkillbarSlot(raw, baseBattleSlotsFor(hero), fromKey, toKey);
  if (next.length === raw.length && next.every((key, i) => key === raw[i])) return false;
  orders[memberId] = next;
  refreshSkillbarOrder();
  return true;
}

function resetSkillbarOrder() {
  const hero=skillbarEditingUnit();
  if (!hero) return false;
  const memberId=hero.id,orders=skillbarOrdersMap();
  if (!Object.prototype.hasOwnProperty.call(orders, memberId)) return false;
  delete orders[memberId];
  refreshSkillbarOrder();
  return true;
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
  const all = COMBAT_DATA.abilities && typeof COMBAT_DATA.abilities === 'object' ? COMBAT_DATA.abilities : {};
  const limitRaw = COMBAT_DATA.progression && COMBAT_DATA.progression.abilitiesAtStart;
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : Number.POSITIVE_INFINITY;
  const classList = Object.keys(all)
    .filter(id => cls&&all[id]&&all[id].class===cls&&all[id].uiHidden!==true&&!all[id].legacyOnly&&!all[id].npcOnly)
    .slice(0, limit);
  /* способности без класса доступны всем и не вытесняют классовые */
  const universal = Object.keys(all).filter(id=>all[id]&&!all[id].class&&!all[id].legacyOnly&&!all[id].npcOnly&&!all[id].drone);
  return [...classList, ...universal];
}

/* Снаряжение участника группы: у активного оно в State.player.gear, у
   остальных лежит в State.player.gears (наборы меняются при F1–F4). */
function gearOfMember(id) {
  return Items.gearOf(id)||{};
}

/* Снаряжение участника в терминах ядра: ключи combat.json (weapons/armors),
   перевод из id предмета — combatKeyOfItem. */
function battleLoadoutOf(id) {
  return Items.loadout(id);
}
/* Участник группы в терминах ядра. Снаряжение у каждого своё
   (State.player.gear, State.player.gears), характеристики развития тоже
   (State.player.members) — в бой каждый входит со своим набором. */
function battleMemberOf(member,index,room) {
  const progress=Items.member(member.id)||defaultMember(member.id);
  const pos=member.ctl?.root?.position||{x:0,z:0};
  const testAbilities=Array.isArray(room?.partyAbilities)?room.partyAbilities:null;
  const testRoom=!!testAbilities||String(room?.id||'').startsWith('loc_arena');
  const debugClass=testRoom?(BC.classOf?.[member.id]||null):null;
  return partyBattleMember({id:member.id,name:progress.displayName||CHARACTERS[member.id]?.name||member.id,targetClass:CHARACTERS[member.id]?.targetClass,progress,loadout:battleLoadoutOf(member.id),drone:Items.drone(member.id),combat:COMBAT_DATA,baseAbilities:abilitiesOfClass(null),debugClass,debugAbilities:[...(debugClass?abilitiesOfClass(debugClass):[]),...(testAbilities||[])],unique:member.id==='uni7'?['npc_uni7_fieldcare']:[],items:battleItemsOf(),position:pos,facing:member.ctl?.root?.rotation.y??member.facing});
}

/* Расстановка врагов: записи room.enemies в радиусе боя вокруг героя, кроме
   уже добитых. Формат — ровно тот, что ждёт createBattle. */
function battlePlacementsOf(room) {
  const out = [];
  const list = projectArrivalEnemies(room, State.flags, State.world?.arrivalSecurity);
  const radius = bcNum(BC.joinRadius, 30);
  const hero = player.root.position;
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = typeof raw.id === 'string' ? raw.id : '';
    const type = typeof raw.enemy === 'string' ? raw.enemy : '';
    if (!id || !type || battleDefeated.has(id)||isDefeated(State.world,room.id,id)) continue;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.z)) continue;
    if (Math.hypot(raw.x - hero.x, raw.z - hero.z) > radius) continue;
    /* Та же ориентация, с которой builder собирает модель. Если в данных
       угла нет, направление появится после первого движения или удара. */
    const facing = Number.isFinite(raw.rot) ? raw.rot : raw.rotation;
    const placement = { id, enemy: type, x: raw.x, z: raw.z, facing };
    /* overrides расстановки (оружие, способности, HP) ядро вливает в статы
       врага: без них данные комнаты не исполняются */
    const definition=npcGearDefinition(raw.npcId||id.replace(/_hostile$/,''));
    const gear={...definition.gear,...(raw.gear||{}),...(raw.overrides?.gear||{})};
    if (raw.overrides && typeof raw.overrides === 'object') placement.overrides = {...raw.overrides};
    if(Object.values(gear).some(Boolean)){
      placement.gear=gear;placement.overrides={...placement.overrides,gear};
      const weapon=ITEMS[gear.handR]?.combat;
      if(weapon)placement.overrides.weapon=weapon;
    }
    if(definition.drone||raw.drone)placement.overrides={...placement.overrides,drone:raw.drone||definition.drone};
    out.push(placement);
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
function battleEntryObservations(room,placements,members,nodeFor){
  const observers=(members||[]).filter(m=>m.ctl?.root?.visible!==false&&m.ctl?.root?.position&&Items.member(m.id)?.hp>0)
    .map(m=>({id:m.id,position:m.ctl.root.position}));
  const worldPosition=node=>node.getWorldPosition(new THREE.Vector3());
  return captureEntryObservations(placements,observers,{
    nodeFor,position:worldPosition,
    visible(node){
      for(let n=node;n;n=n.parent)if(n.visible===false)return false;
      if(!camera||node.userData?.enemyReady===false||node.userData?.npcBattleActor?.ready===false)return false;
      const v=worldPosition(node);v.y+=.8;v.project(camera);
      return Math.abs(v.x)<=1&&Math.abs(v.y)<=1&&v.z>=-1&&v.z<=1;
    },
    lineVisible:(a,b)=>!sightBlocked(a.x,a.z,b.x,b.z,room)
  });
}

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

/* Действие с показом последствий: снимок HP обеих сторон до и реакции после
   (клипы попадания/смерти, звук, труп). Один путь для всех действий, которые
   могут нанести урон: атака, рывок/граната, ход по опасной клетке, смена хода.
   У атаки свой путь (doAttack): там ещё флаг крита. */
function withReactions(run) {
  const heroesBefore = heroStatesOf();
  const enemiesBefore = enemyStatesOf();
  const out = run();
  heroReactions(heroesBefore, {});
  enemyReactions(enemiesBefore, {});
  return out;
}

/* Клип действия боя: мили, толчок, граната, выстрел (в приседе свой, если он
   есть у модели). */
function actionClipOf(abilityId, unit, weaponId) {
  if (abilityId === 'engineer_emp'||abilityId?.startsWith('grenade_')) return 'grenade';
  if (abilityId === 'engineer_holo' || abilityId === 'engineer_barricade') return 'grenade';
  if (abilityId === 'engineer_hack' || abilityId === 'marksman_overwatch') return 'aim';
  if (abilityId === 'marksman_adrenaline') return 'aim';
  // Контроллер сам разрешает ключ в anims или clipLibrary и подбирает замену.
  const low = unit?.battlePose === 'cover' || unit?.battlePose === 'crouch';
  if (abilityId === 'shove') return 'push';
  if (battleShotIsMelee(unit, weaponId || unit?.weapons?.handR, abilityId, COMBAT_DATA, COMBAT_RULES.gridCellM)) {
    return low ? 'meleeCrouch' : 'melee';
  }
  return low ? 'fireCrouch' : 'fire';
}

/* Смерть разнообразная: поза решает присед, иначе случайный вариант.
   Клипа может не быть у персонажа - вызывающий откатится на death. */
function deathClipOf(unit) {
  const pose = unit && unit.battlePose;
  if (pose === 'cover' || pose === 'crouch') return 'deathCrouch';
  const list = ['death', 'deathFall', 'deathHeadshot'];
  return list[Math.floor(Math.random() * list.length)];
}

function enemyClip(unitId, name, opts) {
  const node = battleEnemies ? battleEnemies[unitId] : null;
  const actor = node && node.userData ? (node.userData.enemyActor || node.userData.npcBattleActor) : null;
  if (actor && typeof actor.act === 'function') {
    const length = actor.act(name, opts);
    return Number.isFinite(length) ? length : 0;
  }
  /* модель GLB с клипами: fire/hit/death играет её микшер, idle возвращается
     сам по окончании (builder.js → enemyModel) */
  const model = node && node.userData ? node.userData.enemyModel : null;
  const action = model?.actions?.[name] || (name === 'fireCrouch' && model?.actions?.fire);
  if (!action || action === model.idle) return 0;
  const o = opts && typeof opts === 'object' ? opts : {};
  model.hold = o.hold === true;
  if (model.current && model.current !== action) model.current.fadeOut(0.05);
  action.reset();
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.fadeIn(0.05).play();
  model.current = action;
  return action.getClip().duration / (model.mixer?.timeScale || 1);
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

/* Поля боя из объектов комнаты: объект типа vent/hazard/smoke задаёт
   вентиляцию, огонь или дым там, где его поставил редактор уровней.
   Вентиляция парная: два объекта с одной группой (поле group) образуют
   переход. Числа огня и дыма лежат на объекте (hazard.damage/turns,
   smoke.turns), иначе берутся умолчания. В мире у этих объектов вида нет:
   их рисует бой клетками на полу, а коллайдера они не дают. */
function battleFieldsOf(room) {
  const vents = new Map();
  const hazards = [];
  const smoke = [];
  for (const obj of Array.isArray(room && room.objects) ? room.objects : []) {
    const type = obj && typeof obj.type === 'string' ? obj.type : '';
    const pos = obj && obj.position;
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.z)) continue;
    if (type === 'vent') {
      const key = typeof obj.group === 'string' && obj.group ? obj.group : 'a';
      if (!vents.has(key)) vents.set(key, []);
      vents.get(key).push({ x: pos.x, z: pos.z });
    } else if (type === 'hazard') {
      const spec = obj.hazard && typeof obj.hazard === 'object' ? obj.hazard : {};
      hazards.push({
        x: pos.x, z: pos.z,
        type: typeof spec.type === 'string' ? spec.type : 'fire',
        damage: Number.isFinite(spec.damage) ? spec.damage : 2,
        turns: Number.isFinite(spec.turns) ? spec.turns : 99
      });
    } else if (type === 'smoke') {
      const spec = obj.smoke && typeof obj.smoke === 'object' ? obj.smoke : {};
      smoke.push({ x: pos.x, z: pos.z, turns: Number.isFinite(spec.turns) ? spec.turns : 99 });
    }
  }
  const pairs = [];
  for (const list of vents.values()) {
    for (let i = 0; i + 1 < list.length; i += 2) pairs.push({ from: list[i], to: list[i + 1] });
  }
  return { vents: pairs, hazards, smoke };
}

/* ── жизненный цикл боя ─────────────────────────────────────────────────── */
function startBattle(room, options) {
  if (battle) return false;
  const traceArrival=DEV&&room?.id==='loc_main'&&arrivalIntroAlarm===State.world?.arrivalSecurity&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved;
  if(traceArrival)markArrivalTiming('battle-start-entry');
  const startOpts = options && typeof options === 'object' ? options : {};
  const pendingArea=arrivalOpeningArea&&arrivalOpeningArea.alarm===State.world?.arrivalSecurity&&room?.id==='loc_main'?arrivalOpeningArea.action:null;
  const openingArea=startOpts.openingArea||pendingArea;
  /* раненый открывающим ударом враг входит в бой с остатком HP, а не с полным */
  const wounded = startOpts.wounded && typeof startOpts.wounded === 'object' ? startOpts.wounded : null;
  /* тревога и скрытность остаются позади: бой ведёт свои ходы */
  clearAlertMarks();
  setSneak(false);
  enemyNodeCache = null;
  const rect = battleRectOf(room);
  if (!rect) return false;
  const enemies = battlePlacementsOf(room);
  if (!enemies.length) return false;
  const alarm=room.id==='loc_main'?State.world?.arrivalSecurity:null;
  const civilians=(alarm?.civilians||[]).filter(c=>!c.dead&&!c.escaped&&World.interactives[c.npcId]?.visible!==false&&World.interactives[c.npcId])
    .map(c=>({...c,facing:c.rot}));
  const exitNode=World.exits?.main_door;
  const exit=exitNode?exitWorldXZ(exitNode):room.objects?.find(o=>o.id==='main_door')?.position;
  const radius=Number(World.exitRadius);
  const civilianExits=exit&&radius>0?[{x:exit.x,z:exit.z,radius}]:[];
  const fields = battleFieldsOf(room);
  const present=new Set(battleRoomMembers(localPartyState(),room.id,partyIds(),rect,partyPositions()));
  const members=(party||[]).filter(m=>present.has(m.id));
  if(!members.some(m=>m.ctl===player))return false;
  const entryNodes=enemyNodesOfScene();
  // Original NPCs were captured before the Arrival alarm deployed; new
  // reinforcements/turrets and restored old alarms have no guessed observation.
  const initiallyObserved=alarm
    ? (arrivalEntryObservations?.alarm===alarm?arrivalEntryObservations.rows:[])
    : battleEntryObservations(room,enemies,members,e=>entryNodes[e.id]);

  if(traceArrival)markArrivalTiming('battle-core-entry');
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
    party: members.map((m, i) => battleMemberOf(m, i, room)),
    sightRange:Math.max(0,bcNum(BC.perception?.sightRange,10)),
    /* Комната до боевого старта была видна целиком: известная геометрия
       сохраняется, а не сбрасывается кругом видимости восприятия. */
    roomExplored:true,
    roomInitiallyKnown:true,initiallyObserved,
    enemies,civilians,civilianExits,
    combat: COMBAT_DATA,
    openingArea,
    /* сюрприз: 'party' — враги пропускают первый ход */
    surprise: startOpts.surprise === 'party' || startOpts.surprise === 'enemy' ? startOpts.surprise : null,
    /* поля боя и вентиляция комнаты: объекты battle:* из редактора уровней,
       а если их нет - прежние массивы данных локации */
    vents: (Array.isArray(room.vents) && room.vents.length) ? room.vents : fields.vents,
    hazards: (Array.isArray(room.hazards) && room.hazards.length) ? room.hazards : fields.hazards,
    smoke: (Array.isArray(room.smoke) && room.smoke.length) ? room.smoke : fields.smoke
  });
  if(openingArea){
    const result=battle.openingAreaResult;
    if(pendingArea)arrivalOpeningArea=null;
    if(!result?.ok&&!pendingArea){battle=null;reportBattleError(result||'bad-target');return false;}
  }
  if(traceArrival)markArrivalTiming('battle-core-ready');
  if (wounded) {
    for (const id of Object.keys(wounded)) {
      const u = battle.unit(id);
      const hp = Number(wounded[id]);
      if (u && !u.dead && Number.isFinite(hp)) u.hp = Math.max(1, Math.min(u.maxHp, Math.round(hp)));
    }
  }

  for(const [id,amount] of Object.entries(startOpts.openingDamage||{})){const u=battle.unit(id);if(u&&!u.dead&&Number.isFinite(amount)&&amount>0)u.hp=Math.max(1,u.hp-amount);}
  flushArrivalOpeningFeedback(room);

  battleUnits = {};
  battleHeroes = {};
  battleEnemies = {};
  battleEnemyPrev.clear();
  battleHeroFace.clear();
  battleEnemyTarget.clear();battleAIUses.clear();
  battleAbilities = {};
  battleSelected = null;
  battleCine = null;
  setCritCineUi(false);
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

  if(traceArrival)markArrivalTiming('battle-bind-entry');
  const enemyNodes = entryNodes;
  const initialPlacement=battle.initialPlacement;
  const relocated=new Set(initialPlacement?.moved||[]);
  if(initialPlacement?.unresolved?.length)console.warn('[combat] No legal starting cell for overlap:',initialPlacement.unresolved);
  for (const unit of battle.units) {
    battleUnits[unit.id] = unit;
    if (unit.kind === 'hero') {
      const member = members.find(m => m.id === unit.id);
      if (member) {
        battleHeroes[unit.id] = member;
        member.battleSpeed = 0;
        member.battleMotionSpeed = 0;
        applyInitialBattleCell(member.ctl.root,unit,relocated);
        // Keep the opening hand only while its actual slot still agrees
        // with the battle loadout. Equipment changes take precedence.
        const held=alarm&&member.ctl.combatOn&&member.ctl.equipment;
        const slot=held?.[2];
        const sameHand=slot&&unit.weapons?.[slot]&&unit.weapons[slot]===held[slot==='handL'?1:0];
        battleView.syncWeapon(unit,null,sameHand?slot:undefined);
        /* бой идёт: герой на месте стоит в боевой стойке (aim — setCombat,
           player.js: idleAct), как вооружённый враг-персонаж */
        if (typeof member.ctl.setCombat === 'function') member.ctl.setCombat(true);
      }
      battleAbilities[unit.id] = Array.isArray(unit.abilities) ? unit.abilities.slice() : [];
    } else if(isCivilian(unit)){
      // Bind the exact already-loaded peaceful NPC, not a clone of Noah.
      const node=World.interactives[unit.npcId];
      if(node){
        battleEnemies[unit.id]=node;
        battleEnemyPrev.set(unit.id,{x:unit.x,z:unit.z});
        applyInitialBattleCell(node,unit,relocated);
        node.userData.npcMoving=false;node.userData.npcMoveSpeed=0;
      }
    } else if (enemyNodes[unit.id]) {
      const node = enemyNodes[unit.id];
      battleEnemies[unit.id] = node;
      battleEnemyPrev.set(unit.id, { x: unit.x, z: unit.z });
      battleView.recordEnemyHome(node);
      applyInitialBattleCell(node,unit,relocated);
      battleView.syncWeapon(unit);
      /* бой идёт: вооружённый враг-персонаж встаёт в боевую стойку (aim) */
      if (node.userData.enemyActor && typeof node.userData.enemyActor.setCombat === 'function') {
        node.userData.enemyActor.setCombat(true);
      }
    }
  }

  /* герой перестаёт ходить по клику: путь снят, маркер погас — дальше его
     двигает бой */
  intApi.cancelSeatSession();
  stopMoving();
  if(traceArrival)markArrivalTiming('battle-bind-ready');
  battleView.syncNodes();
  battleView.start();
  clearPeaceAreaTargeting();
  if(openingArea){
    const result=battle.openingAreaResult;
    if(result?.ok)commitPeaceOpeningArea(openingArea,result);
    else reportBattleError(result||'bad-target');
  }
  if(traceArrival)markArrivalTiming('battle-overlay-ready');
  /* бой забрал экран: мирный вид панели сменяется боевым (show ниже) */
  peacePanelOpen = false;
  /* Первый в очереди может быть врагом. Состояние известно до первого
     refreshBattle: не пересчитываем видимость, подсветку и HUD дважды. */
  const cur = battle.current();
  battleBusy = !!(cur && (cur.kind === 'enemy'||isCivilian(cur)));
  Battle.apiOpen();
  if(traceArrival)markArrivalTiming('battle-hud-entry');
  refreshBattle();
  if(traceArrival)markArrivalTiming('battle-hud-ready');
  if(openingArea&&battle.status()!=='ongoing')finishBattle(battle.status());
  else if (battleBusy && !battleCineActive()) scheduleEnemyStep();
  sfx('chord');
  if(traceArrival)markArrivalTiming('battle-start-return');
  return true;
}

/* Герои вышли из боя: сброс клипов и поз делает вид боевой сцены
   (src/combat/scene-view.js: resetHeroes) по карте павших. */
function exitBattle({capture=true}={}) {
  clearTimeout(battleTimer); battleTimer = 0;
  clearTimeout(battleFlashTimer); battleFlashTimer = 0;
  const cine = battleCine;
  if (cine) {
    cine.finalized = true;
    cine.active = false;
    battleCine = null;
    try { if (cine.camStarted && camApi && typeof camApi.cancelCritShot === 'function') camApi.cancelCritShot(); } catch (_) {}
    try { battleView.endCritFx(); } catch (_) {}
    setCritCineUi(false);
    if (cine.controlsWasEnabled != null && controls) controls.enabled = cine.controlsWasEnabled;
  } else {
    battleCine = null;
    setCritCineUi(false);
  }
  battleView.stop();
  /* Враги на выходе из боя: добитые (победа) ушли из мира — труп лежал до
     конца боя, теперь узел скрывается вместе с препятствием; остальные —
     бой проигран, мир откатывается (загрузка / «Начать заново») — узел
     возвращается на место до боя и оживает: труп не остаётся лежать на
     палубе, живой не стоит на чужой клетке. */
  const cleared = [];
  if (battle) for (const unit of battle.units) {
    if(isCivilian(unit)){
      const node=battleEnemies?.[unit.id];
      if(node){
        delete node.userData.npcBattleCivilian;delete node.userData.npcBattleDead;node.userData.npcMoving=false;node.userData.npcMoveSpeed=0;
        if(unit.escaped||unit.dead)node.visible=false;
      }
      continue;
    }
    if (unit.kind !== 'enemy') continue;
    const node = battleEnemies ? battleEnemies[unit.id] : null;
    if (battleDefeated.has(unit.id)||isDefeated(State.world,battleRoomId,unit.id)) {
      cleared.push(unit.id);
      const r=capture&&battleRoomId===currentRoom?.id&&corpseRecord(State.world,battleRoomId,unit.id);
      if(node&&r&&r.appearance){settleCorpseNode(node,r,THREE,battleDying.get(unit.id));World.registerCorpse?.(node,r);}
      else if(node)node.visible=false;
    } else if (node) {
      battleView.restoreEnemyNode(node);
    }
  }
  /* добитые враги уходят из мира: узел уже скрыт, препятствие снимаем —
     иначе невидимая стена осталась бы на палубе */
  dropEnemyColliders(cleared);
  if(capture&&battleRoomId===currentRoom?.id)mountedCorpseSignature=corpseSignature(battleRoomId);
  enemyNodeCache=null;
  battleView.resetHeroes();
  if(capture)capturePartyScene();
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
  battleEnemyTarget.clear();battleAIUses.clear();
  battleDying.clear();
  battleAbilities = null;
  battleSelected = null;
  battleBusy = false;
  battleResult = null;
  battleFlashCells = [];
  battleHoverCell = null;
  battleRectBox = null;
  intApi.cancelSeatSession();
  stopMoving();
  /* бой кончился — панель возвращается в мирном виде (только слоты, ОД) */
  peacePanelOpen = false;
  refreshPeacePanel();
}

/* Побег из боя: ядро решает, оторвался ли отряд (fleeRadius + линия
   видимости), движок закрывает экран и возвращает мир. Живые враги остаются
   в мире с полным HP: бой выбрасывается, новый собирается из данных. */
function fleeBattle() {
  if (!battle || battleResult) return false;
  const res = battle.flee();
  if (!res.ok) {
    const key = res.reason === 'seen' ? 'combat.flee_seen'
      : res.reason === 'too-close' ? 'combat.flee_close'
        : res.reason === 'not-turn' ? 'combat.reason_not_turn' : 'combat.flee_no';
    toast(t(key) || '', 'warn');
    return false;
  }
  exitBattle();
  toast(t('combat.fled') || '', 'ok');
  return true;
}

/* Мировые x/z узла: группа комнаты смещена только по y, но суммируем по
   родителям так же, как src/world/transitions.js: worldXZ. */
function exitWorldXZ(node) {
  const out = { x: 0, z: 0 };
  let n = node;
  while (n && n.position) {
    out.x += Number.isFinite(n.position.x) ? n.position.x : 0;
    out.z += Number.isFinite(n.position.z) ? n.position.z : 0;
    n = n.parent;
  }
  return out;
}

function exitInReach(tag, pos) {
  const node = World.exits && World.exits[tag];
  const radius = Number(World.exitRadius);
  if (!node || !pos || !(radius > 0)) return false;
  const p = exitWorldXZ(node);
  return Math.hypot(pos.x - p.x, pos.z - p.z) <= radius;
}

function exitNearHero() {
  const pos = player && player.root ? player.root.position : null;
  if (!pos) return null;
  for (const tag in (World.exits || {})) {
    if (exitInReach(tag, pos)) return tag;
  }
  return null;
}

/* Побег через выход из локации: клик по двери/лифту/шлюзу, к которому герой
   подошёл в бою. Бой закрывается как побег (живые враги восстанавливаются в
   мире), затем срабатывает обычный переход комнаты по тому же link. */
function fleeBattleThroughExit(tag) {
  if (!battle || battleResult) return false;
  const node = World.exits && World.exits[tag];
  if (!node || !node.userData || !node.userData.exit) return false;
  const pos = player && player.root ? player.root.position : null;
  if (!pos) return false;
  if (!exitInReach(tag, pos)) {
    toast(t('combat.exit_far') || '', 'warn');
    return false;
  }
  const need = Number(node.userData.exit.access || 0);
  const have = Number(State.player.access || 0);
  if (need > have) {
    toast(t('access.denied', { n: need }) || '', 'warn');
    Audio.play('deny');
    return false;
  }
  const res = battle.fleeByExit();
  if (!res.ok) {
    const key = res.reason === 'not-turn' ? 'combat.reason_not_turn' : 'combat.flee_no';
    toast(t(key) || '', 'warn');
    return false;
  }
  const heroPos = { x: pos.x, z: pos.z };
  exitBattle();
  toast(t('combat.fled') || '', 'ok');
  const step = triggerTransition(tag, heroPos, State.player.access);
  if (step && step.denied) {
    if (step.text) toast(step.text, 'warn');
    Audio.play('deny');
  } else if (step && doorShared) doorShared(tag, step);
  return true;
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
function finishImmediateDefeat() {
  if (!battle || battleResult || battle.status() !== 'defeat') return false;
  finishBattle('defeat');
  return true;
}
function finishBattle(result) {
  if (!battle || battleResult) return;
  battleResult = result;
  battleBusy = true;
  clearTimeout(battleTimer); battleTimer = 0;
  clearTimeout(battleFlashTimer); battleFlashTimer = 0;
  battleFlashCells = [];
  battleEnemyStepHeroesBefore = null;
  if (battleCine) {
    const c = battleCine;
    c.finalized = true;
    c.active = false;
    battleCine = null;
    try { if (c.camStarted && camApi && typeof camApi.cancelCritShot === 'function') camApi.cancelCritShot(); } catch (_) {}
    try { battleView.endCritFx(); } catch (_) {}
    setCritCineUi(false);
    if (c.controlsWasEnabled != null && controls) controls.enabled = c.controlsWasEnabled;
  }
  /* HP последнего удара — в состояние до Save.auto: сохранение и HUD не должны
     помнить здоровье на момент входа в бой */
  writeBackHeroHp(true);
  persistArrivalCivilians();
  const summary = { loot: [], corpseDrops:0, xp: 0, credits: 0, canLoad: Save.has() };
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
    // Capture exact enemy-owned authored drops before quest resolution changes
    // the room projection. Never add them to inventory in the victory screen.
    const originals=projectArrivalEnemies(currentRoom,State.flags,State.world?.arrivalSecurity);
    for(const unit of battle.units){
      if(unit.kind!=='enemy'||!unit.dead)continue;
      const raw=originals.find(x=>x.id===unit.id);
      const r=rememberCorpse(State.world,battleRoomId,unit,ITEMS,raw,battleDying.get(unit.id));
      summary.corpseDrops+=r?.remaining.reduce((n,x)=>n+x.count,0)||0;
    }
    for(const row of battle.equipmentRefunds()){if(!ITEMS[row.id])continue;Items.add(row.id,row.count);summary.loot.push({name:ITEMS[row.id].name,count:row.count});}
    if (xp > 0) awardBattlePartyXp(battle,xp,(amount,id)=>Progress.xp(amount,id));
    if (credits > 0) Progress.credits(credits);
    summary.xp = xp;
    summary.credits = credits;
    /* добитые враги комнаты: повторный бой с ними не начинается, узел и его
       препятствие уходят из мира (список читают battlePlacementsOf и updateBattle) */
    for (const unit of battle.units) if (unit.kind === 'enemy' && unit.dead&&!isDefeated(State.world,battleRoomId,unit.id)) battleDefeated.add(unit.id);
    if(battleRoomId==='loc_main'&&State.flags.f_arrival_security_alert){
      const alarm=State.world.arrivalSecurity;if(alarm){const deadIds=new Set(battle.units.filter(u=>u.kind==='enemy'&&u.dead).map(u=>u.id));alarm.deadNpcs=[...new Set([...(alarm.deadNpcs||[]),...alarm.enemies.filter(e=>e.npcId&&deadIds.has(e.id)).map(e=>e.npcId)])];alarm.dead=[...new Set([...(alarm.dead||[]),...deadIds])];}
      Facts.set('f_arrival_security_resolved',true);
      arrivalSignal(alarm,'resolved');
    }
    if(battleRoomId==='loc_cocoon_sector_z'&&battle.units.some(u=>u.id==='arrival_queue_marek_ambush'&&u.dead))Facts.set('f_arrival_queue_ambush_resolved',true);
    resolveKordaVictory(battleRoomId, battle.units);
    resolveWarehouseVictory(battleRoomId, battle.units);
    Save.auto();
  }
  refreshBattle();
  if (Battle.screen) Battle.screen.showResult(result, summary);
  sfx(result === 'victory' ? 'arpeggio' : 'deny');
}

/* Трофей врага — id предмета src/data.js: в combat.json у дрона "chips", у
   Ренна "cfsting" (ключ оружия). Сначала прямо, потом по полю combat. */


/* Здоровье героя — из боя в состояние: HUD, сумка и сохранение видят то же,
   что бой. Зовётся после каждого действия (battleView.syncNodes) и после боя:
   раньше HP переносилось только в конце победы, и HUD всё сражение показывал
   полное здоровье. Максимум берём боевым именем (maxHp), hpMax — прежнее имя
   того же значения в старом сейве. */
function writeBackHeroHp(force=false) {
  if(!battle||battleResult&&!force)return;
  if(battleCineActive()&&battleCine&&!battleCine.impactDone)return;
  if(writeBackPartyHp(battle,id=>Items.member(id)))Core.touch();
}

/* Смена снаряжения в бою: юнит берёт оружие и броню не только при старте.
   Items.equip (src/core.js) шлёт событие 'gear' — каждый герой боя получает
   свой набор (у участников он свой, State.player.gears), и панель
   перерисовывается: слот атаки, дальность и прогноз сразу считают новое
   оружие. */
function refreshBattleLoadout(id) {
  if (!battle || !battleHeroes?.[id]) return;
  return refreshMemberLoadout(battle,id,battleLoadoutOf(id));
}

/* Снимок врагов до действия героя: сравнение с ним после действия даёт, кого
   ударило (hp упал) и кто убит (dead) — по этой разнице включаются клипы hit
   и death. Снимок общий: им пользуется и удар, и способность (в том числе по
   площади — тогда реакций может быть несколько). */
function enemyStatesOf() {
  const out = {};
  if (!battle) return out;
  for (const unit of battle.units) {
    if (!unit || (unit.kind !== 'enemy'&&!isCivilian(unit))) continue;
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
// Screen-oriented stereo around the actually controlled character. Unknown
// points retain centered audio; never expose an unseen target's position.
function playBattleSound(name,point,eventKey=point?.id??(point?point.x+','+point.z:undefined)) {
  const listener=battle?.unit(Items.activeMemberId())||player?.root?.position;
  const right=camera?.matrixWorld?.elements;
  if(!listener||!right||!point||point.observed===false||!Number.isFinite(point.x)||!Number.isFinite(point.z)) {
    Audio.play(name,{eventKey});return;
  }
  const dx=point.x-listener.x,dz=point.z-listener.z;
  const pan=(dx*right[0]+dz*right[2])/6;
  const level=Math.max(.45,1-Math.hypot(dx,dz)*.035);
  Audio.play(name,{pan,level,eventKey});
}
function enemyReactions(before, opts) {
  if (!battle) return;
  const crit = !!(opts && opts.crit);
  for (const unit of battle.units) {
    if (!unit || (unit.kind !== 'enemy'&&!isCivilian(unit))) continue;
    const was = before ? before[unit.id] : null;
    if (!was) continue;
    /* попадание по врагу (в том числе добивание): hp упал — над ним всплывает
       −N, сколько HP снято; промах и лечение hp не снижают — числа нет */
    if (unit.hp < was.hp) battleView.hitNumber(battleView.unitNode(unit.id), was.hp - unit.hp, 'enemy');
    if (!was.dead && unit.dead) {
      playBattleSound('death',battleView.unitNode(unit.id)?.visible?unit:null,unit.id);
      const node = battleEnemies ? battleEnemies[unit.id] : null;
      if(isCivilian(unit)&&node){node.userData.npcBattleCivilian=true;node.userData.npcBattleDead=true;node.userData.npcMoving=false;}
      let clip = deathClipOf(unit);
      let length = enemyClip(unit.id, clip, { hold: true });
      if (!(length > 0) && clip !== 'death') {clip='death';length=enemyClip(unit.id,clip,{hold:true});}
      if (node && length > 0) battleDying.set(unit.id, { node: node, clip, left: length, total: length, elapsed: 0, groundY: node.position.y, sink: 0, settled: false });
    } else if (unit.hp < was.hp) {
      playBattleSound(crit?'crit':'hit',battleView.unitNode(unit.id)?.visible?unit:null,unit.id);
      enemyClip(unit.id, unit.battlePose === 'cover' || unit.battlePose === 'crouch'
        ? 'hitCrouch' : 'hit', { seconds: bcNum(BC_CLIPS.hitMs, 600) / 1000 });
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
      playBattleSound('death',battleView.unitNode(unit.id)?.visible?unit:null,unit.id);
      if(isCivilian(unit)&&node){node.userData.npcBattleCivilian=true;node.userData.npcBattleDead=true;node.userData.npcMoving=false;}
      const pick = deathClipOf(unit);
      let length = heroClip(unit.id, pick, { hold: true });
      if (!(length > 0) && pick !== 'death') length = heroClip(unit.id, 'death', { hold: true });
      const member = battleHeroes ? battleHeroes[unit.id] : null;
      const node = member && member.ctl ? member.ctl.root : null;
      if (node && length > 0) battleHeroDying.set(unit.id, { node: node, left: length, total: length, elapsed: 0, groundY: node.position.y, sink: 0, settled: false });
    } else if (unit.hp < was.hp) {
      playBattleSound(crit?'crit':'hit',battleView.unitNode(unit.id)?.visible?unit:null,unit.id);
      heroClip(unit.id, unit.battlePose === 'cover' || unit.battlePose === 'crouch'
        ? 'hitCrouch' : 'hit', { seconds: bcNum(BC_CLIPS.hitMs, 600) / 1000 });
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
  const crit = battleReactions(events);
  heroReactions(heroesBefore, { crit });
  enemyReactions(enemiesBefore, { crit });
}

/* Удар при выходе из боя и опорный огонь. Снимки HP делает вызывающий
   до операции ядра: сами события содержат уже рассчитанные результаты. */
function battleReactions(events) {
  if (!battle || !Array.isArray(events) || !events.length) return false;
  let crit = false;
  for (const ev of events) {
    const watcher = battle.unit(ev.watcherId);
    const target = battle.unit(ev.targetId);
    if (!watcher || !target) continue;
    battleView.syncWeapon(watcher, ev.weapon);
    const clip = actionClipOf(null, watcher, ev.weapon);
    if (watcher.kind === 'hero') {
      battleHeroFace.set(ev.watcherId, ev.targetId);
      heroClip(ev.watcherId, clip);
    } else {
      enemyClip(ev.watcherId, clip);
      battleView.enemyLine(watcher, target);
    }
    battleView.shotFx(ev.watcherId, ev.targetId, ev.weapon, null, ev);
    if (ev.crit === true) crit = true;
  }
  return crit;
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
  if (!(ctl.act?.('revive') > 0)) ctl.reset?.();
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

function refreshBattleHighlights(coverFocusCell=battleHoverCell, moveFocus=null) {
  if (!battle || !battle.grid) return;
  const grid = battle.grid;
  const cur = battle.current();
  const canAct = !!cur && cur.kind === 'hero' && !battleBusy && !battleResult && !battleCineActive();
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
  /* форма выбранной способности под курсором: конус, линия или область -
     видно, куда именно попадёт урон */
  let shapeCells = [];
  if (canAct && cur && battleSelected && battleSelected.kind === 'ability'
    && battleHoverCell && typeof battle.shapeCells === 'function') {
    const centre = cellCentreOf(grid, battleHoverCell.i, battleHoverCell.j);
    shapeCells = battle.shapeCells(cur.id, battleSelected.id, centre.x, centre.z) || [];
  }
  /* One actual relevant position, never the whole room. Cell targeting and
     overwatch previews retain their own overlays without cover clutter. */
  const moveCells=canAct&&charge===null ? reconcileMoveFocus(
    battle.reachableMoveCells(cur.id), moveFocus
  ) : [];
  const coverCue=canAct&&charge===null&&!battleSelected?.aim
    ? focusedCoverCueOf(battle,cur,coverFocusCell,moveCells):null;
  battleView.setLayers({
    move: moveCells,
    charge: canAct && charge ? charge : [],
    coverCue,
    target: shapeCells.length ? shapeCells : (battleHoverCell ? [battleHoverCell] : []),
    blocked: battleFlashCells
  });
  return coverCue;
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
  if (Battle.screen?.isOrderEditing?.()) return false;
  if (!battle || battleResult || battleBusy || battleCineActive()) return false;
  const unit = battle.unit(id);
  if (!unit || unit.dead||unit.observed===false) return false;
  battleClickUnit(unit);
  return true;
}

/* Наведение на юнита очереди: краткая инфа (её рисует экран). */
function battleQueueHover(id) {
  if (!battle) return null;
  const unit = id ? battle.unit(id) : null;
  if (!unit||unit.observed===false) {
    /* ушли с портрета — подсветка клетки снимается (как при уводе мыши с модели) */
    if (battleHoverCell) { battleHoverCell = null; refreshBattleHighlights(); }
    return null;
  }
  /* подсветка как при наведении на модель: клетка юнита в слое цели */
  battleHoverCell = battle.grid ? cellAtPoint(battle.grid, unit.x, unit.z) : null;
  refreshBattleHighlights();
  /* тот же прогноз, что у карточки: иначе укрытие/фланг всегда пустые */
  const seen = battleQueueForecastOf(unit, battle, battleSelected);
  return battleQueueBrief(unit, seen, { nameOf: battleNameOf, battle });
}

/* ПКМ по юниту очереди: полная карточка. Враг — forecast-карточка (тот же
   вид, что наведение на поле: прогноз, укрытие, шанс, урон), свой или враг
   без прогноза — карточка юнита: имя, HP, состояние, укрытие/фланг. */
function battleQueueInfo(id) {
  if (!battle) return null;
  const unit = battle.unit(id);
  if (!unit || unit.dead || unit.observed===false) return null;
  const seen = battleQueueForecastOf(unit,battle,battleSelected);
  const brief = battleQueueBrief(unit,seen,{nameOf:battleNameOf,battle});
  return Object.assign({kind:'unit'},brief,{inspection:battle.inspectUnit(id)});
}

function battleHintText() {
  if (battleResult) return '';
  if(isCivilian(battle?.current()))return t('combat.civilian_turn')||'';
  if (battleBusy || battleCineActive()) return t('combat.wait') || '';
  if (battleSelected && battleSelected.aim) return t('combat.hint_aim_sector') || '';
  const kind = battleSelected && battleSelected.kind === 'ability' ? selectedAbilityTarget() : null;
  if(battleSelected?.jointAllyId)return t('combat.hint_joint_target')||'';
  if (kind === 'ally') return t('combat.hint_ally') || '';
  if (battleSelected) return t('combat.hint_aim') || '';
  return t('combat.hint') || '';
}

function selectedAbilityTarget() {
  if (!battleSelected || battleSelected.kind !== 'ability') return null;
  /* в бою — текущий юнит ядра, вне боя — герой панели (peaceHeroUnit) */
  const unit = battle ? battle.current() : peaceHeroUnit();
  const def = abilityDefOf(battleSelected.id, unit, COMBAT_DATA);
  if(def?.effect?.jointAttack&&battleSelected.jointAllyId)return 'enemy';
  return def && typeof def.target === 'string' ? def.target : 'self';
}

/* Модель экрана: очередь, слоты, AP, подсказка — и журнал из ядра */
function refreshBattle() {
  const screen = Battle.screen;
  if (!battle || !screen) return;
  if (finishImmediateDefeat()) return;
  battle.refreshPartyVisibility?.();battleView.syncNodes();battleView.updateFields();
  const cur = battle.current();
  const canAct = !!cur && cur.kind === 'hero' && !cur.downed && !cur.dead && !battleBusy && !battleResult && !battleCineActive();
  if(canAct&&battleRoomId==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)
    arrivalSignal(State.world.arrivalSecurity,'party');
  const flee = typeof battle.canFlee === 'function' ? battle.canFlee() : { ok: false };
  screen.setView({
    round: battle.round,
    enemyRate: enemyDisplayRate(), toggleEnemyRate,
    busy: battleBusy || !!battleResult,
    canAct,
    canFlee: !!flee.ok && canAct,
    canDelay: canAct && battle.canDelay(cur.id).ok,
    /* 'party'/'enemy' в первом раунде: экран показывает баннер сюрприза */
    surprise: typeof battle.surprise === 'string' ? battle.surprise : null,
    /* ОД без округления: дробные — валюта хода, а формат «4.3» делает экран */
    apLeft: cur ? Math.max(0, cur.ap) : 0,
    apMax: cur ? Math.max(0, cur.apMax) : 0,
    movedThisTurn: !!(cur && cur.movedThisTurn),
    /* аптечки для слота подъёма: склад отряда один, его ведёт Items (не бой) */
    medkits: Items.count('medkit'),
    currentName: cur ? battleNameOf(cur) : '',
    slotOwner: cur?.kind==='hero' ? cur.id : '',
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
  Bus.emit('inventory:context');
}

/* ── действия героя ─────────────────────────────────────────────────────── */
/* Коды ядра → строки словаря. У отказа по дальности ядро отдаёт distance и
   range, поэтому тост говорит «нужно 7.3 м, оружие бьёт на 1 м», а не общее
   «Цель вне дальности». Ключи без чисел ядро не считает — остаются фразой. */
const BATTLE_ERROR_KEYS = {
  'no-ap': 'combat.err_no_ap',
  'not-visible':'combat.err_not_visible','nonmechanical':'combat.err_nonmechanical',
  'range': 'combat.err_range',
  'out-of-range': 'combat.err_range',
  'no-los': 'combat.err_no_los',
  'cooldown': 'combat.err_cooldown',
  'once': 'combat.err_once',
  'moved': 'combat.reason_moved',
  'no-weapon': 'combat.reason_no_weapon',
  'not-turn': 'combat.reason_not_turn',
  'pinned': 'combat.err_pinned',
  'bastion': 'combat.err_bastion',
  'feared': 'combat.err_feared',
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

function critShotCfg() { return (CONFIG && CONFIG.camera && CONFIG.camera.critShot) || {}; }
function battleCineActive() { return !!(battleCine && battleCine.active); }
function battleHpSnapshot() {
  const out = Object.create(null);
  if (!battle || !Array.isArray(battle.units)) return out;
  for (const u of battle.units) {
    if (!u || !u.id) continue;
    out[u.id] = { hp: u.hp, dead: !!u.dead, downed: !!u.downed };
  }
  return out;
}
function setCritCineUi(on) {
  const body = document.body;
  if (!body) return;
  body.classList.toggle('battle-crit-cine', !!on);
  if (on) body.style.setProperty('--crit-bar-h', bcNum(critShotCfg().barH, 64) + 'px');
  else body.style.removeProperty('--crit-bar-h');
}
function finalizeBattleCine(cine, reason) {
  if (!cine || cine.finalized) return;
  cine.finalized = true;
  // lock stays until deferred continuation; prevents 1-frame input leak
  try { battleView.endCritFx(); } catch (_) {}
  const run = () => {
    if (battleCine === cine) {
      battleCine = null;
      cine.active = false;
      battleView.syncEnemyRate();
      setCritCineUi(false);
      if (cine.controlsWasEnabled != null && controls) controls.enabled = cine.controlsWasEnabled;
    } else {
      // stale/cleared by exitBattle/finishBattle
      cine.active = false;
      return;
    }
    try { if (typeof cine.finish === 'function') cine.finish(reason); }
    catch (e) { console.error('[crit-cine] finish', e); }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
  else setTimeout(run, 0);
}
function syncBattleCineState() {
  const cine = battleCine;
  if (!cine || !cine.active || cine.finalized) return;
  if (finishImmediateDefeat()) return;
  const camActive = !!(cine.camStarted && camApi && typeof camApi.isCritShotActive === 'function' && camApi.isCritShotActive());
  if (cine.camStarted && !camActive) {
    if (!cine.enterDone && typeof cine.applyEnter === 'function') {
      cine.enterDone = true;
      try { cine.applyEnter('camera-cancel'); } catch (e) { console.error('[crit-cine] enter fallback', e); }
    }
    if (!cine.impactDone && typeof cine.applyImpact === 'function') {
      cine.impactDone = true; cine.hpSnapshot = null;
      try { cine.applyImpact('camera-cancel'); } catch (e) { console.error('[crit-cine] impact fallback', e); }
    }
    if (!finishImmediateDefeat()) finalizeBattleCine(cine, 'camera-cancel');
  }
}
function skipBattleCritCine() {
  const cine = battleCine;
  if (!cine || !cine.active || cine.finalized || cine.skipQueued) return false;
  cine.skipQueued = true;
  try {
    if (cine.camStarted && camApi && typeof camApi.skipCritShot === 'function') camApi.skipCritShot();
    else {
      if (!cine.enterDone && typeof cine.applyEnter === 'function') { cine.enterDone = true; try { cine.applyEnter('skip-fallback'); } catch (_) {} }
      if (!cine.impactDone && typeof cine.applyImpact === 'function') { cine.impactDone = true; cine.hpSnapshot = null; cine.applyImpact('skip-fallback'); }
      if (!finishImmediateDefeat()) finalizeBattleCine(cine, 'skip-fallback');
    }
  } catch (_) {
    syncBattleCineState();
  }
  syncBattleCineState();
  return true;
}
function startBattleCritCine(spec) {
  // Core has already resolved damage. A terminal defeat must not wait for
  // a cinematic that has yet to start; the caller finishes its action normally.
  if (!battle || battle.status() === 'defeat' || params.critCam === false || battleCineActive()) return false;
  const shot = (battleView && typeof battleView.startCritFx === 'function')
    ? battleView.startCritFx(spec.shooterId, spec.targetId, spec.weaponId, spec.abilityId) : null;
  if (!shot || !shot.from || !shot.to) {
    try { battleView && battleView.endCritFx && battleView.endCritFx(); } catch (_) {}
    return false;
  }
  const cine = {
    active: true,
    enterDone: false,
    impactDone: false,
    finalized: false,
    skipQueued: false,
    camStarted: false,
    controlsWasEnabled: controls ? !!controls.enabled : null,
    hpSnapshot: spec.hpSnapshot || null,
    applyEnter: phase => {
      const shooter=battle?.unit(spec.shooterId);
      const melee=battleShotIsMelee(shooter,spec.weaponId,spec.abilityId,COMBAT_DATA,battle?.grid?.cell);
      playBattleSound(melee?'melee':'shot',battleView.unitNode(spec.shooterId)?.visible?shooter:null,spec.shooterId);
      spec.applyEnter?.(phase);
    },
    applyImpact: spec.applyImpact,
    finish: spec.finish
  };
  battleCine = cine;
  battleView.syncEnemyRate();
  setCritCineUi(true);
  if (controls) controls.enabled = false;
  const onPhase = (phase, progress) => {
    if (!cine.active || cine.finalized) return;
    cine.phase = phase;
    try { if (battleView && typeof battleView.updateCritFx === 'function') battleView.updateCritFx(phase, progress); }
    catch (e) { console.error('[crit-cine] fx', e); }
    if (phase === 'enter' && !cine.enterDone) {
      cine.enterDone = true;
      try { if (typeof cine.applyEnter === 'function') cine.applyEnter('enter'); }
      catch (e) { console.error('[crit-cine] enter', e); }
    }
    if (phase === 'impact' && !cine.impactDone) {
      if (!cine.enterDone && typeof cine.applyEnter === 'function') {
        cine.enterDone = true;
        try { cine.applyEnter('impact-fallback'); } catch (e) { console.error('[crit-cine] enter fallback', e); }
      }
      cine.impactDone = true; cine.hpSnapshot = null;
      try { if (typeof cine.applyImpact === 'function') cine.applyImpact('impact'); }
      catch (e) { console.error('[crit-cine] impact', e); }
      finishImmediateDefeat();
    }
  };
  const onFinish = () => {
    if (cine.finalized) return;
    if (!cine.enterDone && typeof cine.applyEnter === 'function') {
      cine.enterDone = true;
      try { cine.applyEnter('finish-fallback'); } catch (e) { console.error('[crit-cine] enter fallback', e); }
    }
    if (!cine.impactDone && typeof cine.applyImpact === 'function') {
      cine.impactDone = true; cine.hpSnapshot = null;
      try { cine.applyImpact('finish-fallback'); } catch (e) { console.error('[crit-cine] impact fallback', e); }
    }
    if (!finishImmediateDefeat()) finalizeBattleCine(cine, 'finish');
  };
  let started = false;
  try {
    started = !!(camApi && typeof camApi.startCritShot === 'function'
      && camApi.startCritShot({ from: shot.from, to: shot.to, onPhase, onFinish }));
  } catch (e) { console.error('[crit-cine] start', e); started = false; }
  if (!started) {
    battleCine = null;
    battleView.syncEnemyRate();
    cine.active = false;
    setCritCineUi(false);
    if (controls && cine.controlsWasEnabled != null) controls.enabled = cine.controlsWasEnabled;
    try { battleView && battleView.endCritFx && battleView.endCritFx(); } catch (_) {}
    return false;
  }
  cine.camStarted = true;
  return true;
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

/* Что лежит на клетке: огонь, дым или вентиляция. Возвращает ключ словаря
   для подписи под курсором (или null). */
function battleFieldAt(cell) {
  if (!battle || !cell || !battle.grid) return [];
  const {w,h}=battle.grid;
  if(cell.i<0||cell.j<0||cell.i>=w||cell.j>=h)return [];
  const index = cell.j*w+cell.i;
  const fog=battle.visibilityCells?.();if(fog&&fog.visible[index]!==1)return [];
  // These are read-only HUD labels for the same visible, active cells as field VFX.
  const at=c=>c.i===cell.i&&c.j===cell.j&&!(c.turns<=0);
  const keys=new Set();
  const known={acid:'combat.field_acid',fire:'combat.field_fire',electric:'combat.field_electric',steam:'combat.field_steam'};
  for(const hazard of battle.hazardCells().filter(at))keys.add(Object.hasOwn(known,hazard.type)?known[hazard.type]:'combat.field_hazard');
  if(battle.smokeCells().some(at))keys.add('combat.field_smoke');
  if(battle.ventCells().some(at))keys.add('combat.field_vent');
  return [...keys];
}

/* Клетки рывка для выбранной способности: считает ядро (радиус effect.move,
   прямая без стен и юнитов), движок только подсвечивает. null — выбор сейчас
   не про клетку. */
function battleChargeCells() {
  if (!battle || !battleSelected || battleSelected.kind !== 'ability' || !battleSelected.cell) return null;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero' || battleBusy || battleResult || battleCineActive()) return null;
  if (!isCellAbility(battleSelected.id, cur, COMBAT_DATA)) return null;
  const cells = battle.chargeCells(cur.id, battleSelected.id);
  return Array.isArray(cells) ? cells : [];
}

/* Предметы отряда в терминах ядра: сумка общая (State.inv), ключи - id
   предметов (аптечка, гранаты). Способности с requiresItem смотрят сюда. */
function battleItemsOf() {
  const inv = State.inv || {};
  const items = {};
  for (const id of Object.keys(inv)) {
    const n = Number(inv[id]) || 0;
    if (n > 0) items[id] = n;
  }
  return items;
}

/* Сумка отряда одна (State.inv), а у боевых юнитов ядра свой счётчик предметов
   на момент начала боя. После траты расходника (лечение, подъём, граната)
   счётчики обновляются, иначе ядро разрешало бы предмет сверх остатка. */
function syncBattleItems() {
  if (!battle) return;
  const items = battleItemsOf();
  for (const u of battle.units) {
    if (u.kind !== 'hero') continue;
    u.items = { ...items };
  }
}

function doAttack(targetId,chosenStatus=null) {
  const cur = battle.current();
  if (!cur) return;
  const hand = selectedAttackHand(battleSelected);
  const abilityId = battleSelected && battleSelected.kind === 'ability' ? battleSelected.id : null;
  const selectedDef=abilityId?abilityDefOf(abilityId,cur,COMBAT_DATA):null;
  if(selectedDef?.effect?.jointAttack){
    if(!battleSelected.jointAllyId){
      const ally=battle.unit(targetId);
      if(!ally||ally.side!==cur.side||ally.id===cur.id||ally.dead||ally.downed){reportBattleError('bad-target');return;}
      battleSelected.jointAllyId=ally.id;refreshBattle();toast(t('combat.hint_joint_target'),'info');return;
    }
  }
  const healTarget=battle.unit(targetId),fieldProtocol=talentEffect(cur,'field_protocol').healCleanse,triageProtocol=talentEffect(cur,'triage').healCleanseAll;
  if((selectedDef?.effect?.chooseStatus||(selectedDef?.effect?.heal!=null&&fieldProtocol&&!triageProtocol&&healTarget&&healTarget.id!==cur.id&&healTarget.hp<healTarget.maxHp*fieldProtocol.belowHpFraction))&&!chosenStatus){
    const statuses=battle.cleansableStatuses(targetId);
    if(statuses.length>1){const id=cur.id;UI.pickCombatStatus(statuses,st=>{if(battle&&battle.current()?.id===id&&battleSelected?.id===abilityId)doAttack(targetId,st);});return;}
  }
  const heroesBefore=heroStatesOf();
  /* враги до удара: после него видно, кому клип hit (hp упал), а кому death */
  const before = enemyStatesOf();
  const isNormalAttack = !battleSelected || battleSelected.kind === 'attack';
  const preHp = isNormalAttack ? battleHpSnapshot() : null;
  const result = isNormalAttack
    ? battle.attack(cur.id, targetId, hand ? { weaponSlot: hand } : undefined)
    : battle.useAbility(cur.id,abilityId,battleSelected?.jointAllyId||targetId,{statusId:chosenStatus,attackTargetId:battleSelected?.jointAllyId?targetId:undefined});
  if (!result.ok) { reportBattleError(result); return; }
  /* расходник способности (аптечка лечения) списывается из сумки отряда */
  const usedDef = abilityId ? abilityDefOf(abilityId, cur, COMBAT_DATA) : null;
  const usedItem = usedDef && usedDef.effect && usedDef.effect.requiresItem;
  // Сначала подтверждение ядра, затем поза до эффектов и реакции цели.
  const target = battle.unit(targetId);
  const clip = actionClipOf(abilityId, cur, result.weapon);
  if (usedItem && clip !== 'grenade') heroClip(cur.id, 'use', { itemId: usedItem });
  else if (target?.kind === 'enemy' && !result.jointAttack?.ok) {
    battleView.syncWeapon(cur, result.weapon, hand);
    heroClip(cur.id, clip, usedItem ? { itemId: usedItem } : undefined);
  }
  if (usedItem && result.consumableSpent!==false) { Items.remove(usedItem, 1); syncBattleItems(); }
  if(usedItem?.startsWith('grenade_'))battleView.grenadeFx(usedItem,battle.unit(targetId),usedDef.effect.area||1,result);
  /* герой бьёт (или лечит) эту цель — стоя он разворачивается к ней
     (battleView.updateNodes: battleHeroFace) */
  battleHeroFace.set(cur.id, targetId);
  const wantCritCine = isNormalAttack && result.crit === true && params.critCam !== false && !battleCineActive();
  if (wantCritCine) {
    const started = startBattleCritCine({
      shooterId: cur.id,
      targetId,
      weaponId: result.weapon,
      abilityId,
      hpSnapshot: preHp,
      applyImpact: () => {
        if (!battle) return;
        heroReactions(heroesBefore, {});
        enemyReactions(before, { crit: result.crit === true });
        battleReactions(result.reactions);
        if (result.pushed && !battleResult) battleOverwatch(result.pushed.id, { ignoreCover: true });
      },
      finish: () => {
        if (!battle) return;
        afterHeroAction();
      }
    });
    if (started) {
      battleSelected = null;
      return;
    }
  }
  /* обычный путь: мгновенный выстрел и реакции */
  if (result.jointAttack?.ok) {
    const ally = battle.unit(result.jointActorId);
    battleView.syncWeapon(ally, result.jointAttack.weapon);
    heroClip(ally.id, actionClipOf(null, ally, result.jointAttack.weapon));
    battleView.shotFx(ally.id, result.jointTargetId, result.jointAttack.weapon, null, result.jointAttack);
  }
  else battleView.shotFx(cur.id,targetId,result.weapon,abilityId,result);
  heroReactions(heroesBefore,{});
  /* промах атаки или прицельной способности ядро отдаёт полем hit:false.
     У действий без броска поля hit нет, промах не звучит. Попадание,
     крит и смерть звучат по hp врагов в enemyReactions — крит передаём флагом,
     чтобы вместо hit прозвучал crit */
  enemyReactions(before, { crit: result.crit === true });
  battleReactions(result.reactions);
  /* толчок мог вынести цель из сектора overwatch: реакция показывается здесь */
  if (result.pushed && !battleResult) battleOverwatch(result.pushed.id, { ignoreCover: true });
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
  const result = withReactions(() => battle.useAbility(cur.id, battleSelected.id, cur.id, { destination: centre }));
  if (!result.ok) {
    flashBattleCell(cell);
    reportBattleError(result);
    return;
  }
  /* dash обрывается о стену или юнита и мог не тронуть позицию — выстрела
     реакции нет, если герой остался на месте */
  if (cur.x !== fromX || cur.z !== fromZ) battleOverwatch(cur.id);
  /* расходник броска (граната) списывается из сумки отряда */
  const usedDef = abilityDefOf(battleSelected.id, cur, COMBAT_DATA);
  const usedItem = usedDef && usedDef.effect && usedDef.effect.requiresItem;
  if (usedItem && result.consumableSpent!==false) { Items.remove(usedItem, 1); syncBattleItems(); }
  if(usedItem?.startsWith('grenade_')) {heroClip(cur.id,'grenade',{itemId:usedItem});battleView.grenadeFx(usedItem,centre,usedDef.effect.area||1,result);}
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
  const result = withReactions(() => battle.moveTo(cur.id, centre.x, centre.z));
  if (!result.ok) {
    flashBattleCell(cell);
    reportBattleError(result);
    return;
  }
  /* герой реально сдвинулся — дежурные враги стреляют (battleOverwatch);
     ход в ту же клетку (cost 0) перемещением не считается */
  if (result.cost > 0) battleOverwatch(cur.id);
  battleReactions(result.reactions);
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
  if(result.consumableSpent!==false)Items.remove('medkit', 1);
  heroClip(cur.id, 'use', { itemId: 'medkit' });
  syncBattleItems();
  heroStandUp(targetId);
  battleSelected = null;
  sfx('chord');
  afterHeroAction();
}

/* Вентиляция: юнит прячется в решётке и выйдет на парной клетке в свой
   следующий ход (ядро: useVent). Остаток хода сгорает, поэтому после
   действия ход заканчивается сам (autoEndTurn). */
function doVent() {
  if (!battle) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  const result = battle.useVent(cur.id);
  if (!result.ok) { reportBattleError(result); return; }
  battleSelected = null;
  battleView.syncNodes();
  afterHeroAction();
}

/* Нажатие слота панели (клик или клавиша 1–8). Причина недоступности — одна на экран и на клавиши: slotReason из слоя интерфейса. */
function useBattleSlot(index) {
  if (Battle.screen?.isOrderEditing?.()) return;
  /* тот же вход для клавиш и панели: вне боя — слоты мира (usePeaceSlot) */
  if (!battle) {
    usePeaceSlot(index);
    return;
  }
  if (battleBusy || battleResult || battleCineActive()) return;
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
  if (slot.selected) { battleSelected = null; battleHeroFace.delete(cur.id); refreshBattle(); return; }
  if (slot.kind === 'attack') {
    battleSelected = { kind: 'attack', hand: slot.hand };
    battleView.syncWeapon(cur, null, slot.hand);
    refreshBattle(); return;
  }
  /* подъём павшего: цель известна (лежащий вплотную), выбор на сетке не нужен */
  if(slot.kind==='swap'){const r=battle.swapWeapon(cur.id);if(!r.ok){reportBattleError(r);return;}Items.swapWeapons(cur.id);battleSelected=null;afterHeroAction();return;}
  if (slot.kind === 'revive') { doRevive(slot.target); return; }
  /* вентиляция: действие у решётки, выбор на сетке не нужен */
  if (slot.kind === 'vent') { doVent(); return; }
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
    const item=slotDef?.effect?.requiresItem;if(item&&result.consumableSpent!==false){Items.remove(item,1);syncBattleItems();}
    if (item) heroClip(cur.id, 'use', { itemId: item });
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
  if (battle) {const cur=battle.current();if(cur?.kind==='hero')battleHeroFace.delete(cur.id);refreshBattle();} else {clearPeaceAreaTargeting();refreshPeacePanel();}
  return true;
}

function endHeroTurn() {
  if (Battle.screen?.isOrderEditing?.()) return;
  if (!battle || battleBusy || battleResult || battleCineActive()) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  const tutorialTurnResult=battle.endTurn(cur.id);
  battleSelected = null;
  advanceBattleTurn();
  if(tutorialTurnResult?.ok)UI.tutorialCombatTurn?.();
}

/* Отложить ход героя до конца текущего раунда. */
function delayHeroTurn() {
  if (Battle.screen?.isOrderEditing?.()) return;
  if (!battle || battleBusy || battleResult || battleCineActive()) return;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return;
  const res = battle.delay(cur.id);
  if (!res.ok) { reportBattleError(res); return; }
  battleSelected = null;
  advanceBattleTurn();
  UI.tutorialCombatTurn?.();
}

/* Вентиляция работает автоматически при входе на решётку (doMove) - отдельной
   кнопки нет. */

/* ── очередь: следующий ход ─────────────────────────────────────────────── */
function advanceBattleTurn() {
  if (!battle || battleResult || finishImmediateDefeat()) return;
  /* снимок до смены хода: урон статуса (кровотечение, огонь) и истечение
     «лежащего» тикают в nextTurn, и смерть от них должна играть клип */
  const heroesBefore = heroStatesOf();
  const enemiesBefore = enemyStatesOf();
  const res = battle.nextTurn();
  persistArrivalCivilians();
  heroReactions(heroesBefore, {});
  enemyReactions(enemiesBefore, {});
  const over = battle.status();
  if (over !== 'ongoing') { finishBattle(over); return; }
  if (!res.ok && res.error === 'no-units') return;
  battleSelected = null;
  battleView.syncNodes();
  const cur = battle.current();
  if (cur && (cur.kind === 'enemy'||isCivilian(cur))) {
    battleBusy = true;
    refreshBattle();
    scheduleEnemyStep();
    return;
  }
  battleBusy = false;
  refreshBattle();
}

function scheduleEnemyStep() {
  clearTimeout(battleTimer); battleTimer = 0;
  if (!battle || battleResult || finishImmediateDefeat() || battleCineActive()) return;
  const scheduledBattle = battle;
  battleTimer = setTimeout(() => {
    if (battle === scheduledBattle && !battleResult) enemyStep();
  }, bcNum(BC.enemyStepMs, 400) / Math.max(1, battleView.enemyRate()));
}

/* Крит последнего выстрела врага за шаг: enemyAttack отмечает его, enemyStep
   передаёт в heroReactions — там по упавшему hp решается, hit или crit. */
let enemyAttackCrit = false;
let battleEnemyStepHeroesBefore = null;

/* ── ход врага ──────────────────────────────────────────────────────────────
   Один шаг — одно действие: способность, атака, шаг в укрытие или подход.
   Между шагами пауза (config.combat.enemyStepMs), чтобы ход читался
   пошагово. Что именно делает враг — решает его тактика (enemyAct). Шаг
   заканчивается сам: AP кончились, действовать нечем или тактика велит
   стоять. */
function persistArrivalCivilians(){
  if(!battle||battleRoomId!=='loc_main')return;
  const alarm=State.world?.arrivalSecurity;
  if(!Array.isArray(alarm?.civilians))return;
  for(const c of alarm.civilians){
    const u=battle.unit(c.id);if(!u)continue;
    Object.assign(c,{x:u.x,z:u.z,rot:u.facing,escaped:!!u.escaped,dead:!!u.dead});
    if(u.dead&&!alarm.deadNpcs?.includes(c.npcId))alarm.deadNpcs=[...(alarm.deadNpcs||[]),c.npcId];
  }
}
function civilianStep(cur){
  battleBusy=true;
  const node=battleEnemies?.[cur.id];
  if(!node){battle.endTurn(cur.id);advanceBattleTurn();return;}
  // The model must finish the same legal route before escape or another move.
  if(cur.movePath?.length||Math.hypot(node.position.x-cur.x,node.position.z-cur.z)>.04){
    scheduleEnemyStep();return;
  }
  persistArrivalCivilians();
  const result=battle.civilianEscapeMove(cur.id);
  if(result.ok&&result.atExit&&!result.moved){
    if(battle.escapeCivilian(cur.id).ok){persistArrivalCivilians();node.visible=false;advanceBattleTurn();return;}
  }
  if(result.ok&&result.moved&&!cur.dead){
    node.userData.npcBattleCivilian=true;
    battleView.syncNodes();refreshBattle();scheduleEnemyStep();return;
  }
  persistArrivalCivilians();
  battle.endTurn(cur.id);advanceBattleTurn();
}
function enemyStep() {
  battleTimer = 0;
  if (!battle || battleResult || finishImmediateDefeat()) return;
  if (battleCineActive()) { battleBusy = true; return; }
  const over = battle.status();
  if (over !== 'ongoing') { finishBattle(over); return; }
  const cur = battle.current();
  if (!cur) return;
  if(isCivilian(cur)){civilianStep(cur);return;}
  if (cur.kind !== 'enemy') { battleBusy = false; refreshBattle(); return; }

  battleBusy = true;
  /* герои до действия врага: hp упал — hit, упал — death (heroReactions);
     крит выстрела врага за этот шаг — флагом, чтобы вместо hit звучал crit */
  const heroesBefore = heroStatesOf();
  battleEnemyStepHeroesBefore = heroesBefore;
  enemyAttackCrit = false;
  const acted = enemyAct(cur);
  const cine = battleCine;
  if (cine && cine.active && cine.enemyStepPending) {
    const stepCurId = cur.id;
    cine.finish = () => {
      battleEnemyStepHeroesBefore = null;
      if (!battle) return;
      battleView.syncNodes();
      const now = battle.current();
      if (!now || now.id !== stepCurId || now.kind !== 'enemy') { battleBusy = false; refreshBattle(); return; }
      const over2 = battle.status();
      if (over2 !== 'ongoing') { finishBattle(over2); return; }
      if (!acted || (!COMBAT_DATA.ai?.roles&&now.ap<=0)) { battle.endTurn(now.id); advanceBattleTurn(); return; }
      refreshBattle();
      scheduleEnemyStep();
    };
    return;
  }
  battleEnemyStepHeroesBefore = null;
  heroReactions(heroesBefore, { crit: enemyAttackCrit });
  if (finishImmediateDefeat()) return;
  battleView.syncNodes();
  if (!acted || (!COMBAT_DATA.ai?.roles&&cur.ap<=0)) {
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
  /* турель доворачивается к цели: угол читает её модель (builder.js) */
  const node = battleEnemies ? battleEnemies[unit.id] : null;
  if (node && target) node.userData.turnTo = Math.atan2(target.x - unit.x, target.z - unit.z);
  const preHp = battleHpSnapshot();
  const shot = battle.attack(unit.id, target.id);
  if (!shot.ok) return shot;
  battleView.syncWeapon(unit, shot.weapon);
  if(unit.observed===false){battle.refreshPartyVisibility?.();battleView.syncNodes();}
  const isCritCine = shot.crit === true && params.critCam !== false && !!battle && !battleCineActive();
  if (isCritCine) {
    const before = battleEnemyStepHeroesBefore || heroStatesOf();
    const started = startBattleCritCine({
      shooterId: unit.id,
      targetId: target.id,
      weaponId: shot.weapon,
      abilityId: null,
      hpSnapshot: preHp,
      applyEnter: () => {
        if (!battle) return;
        enemyClip(unit.id, actionClipOf(null, unit, shot.weapon));
        battleView.enemyLine(unit, target);
        enemyRememberTarget(unit, target);
      },
      applyImpact: () => {
        if (!battle) return;
        enemyReactions(preHp, { crit: battleReactions(shot.reactions) });
        enemyAttackCrit = true;
        heroReactions(before, { crit: true });
      },
      finish: null
    });
    if (started) {
      battleCine.enemyStepPending = true;
      return shot;
    }
  }
  enemyClip(unit.id, actionClipOf(null, unit, shot.weapon));
  battleView.shotFx(unit.id, target.id, shot.weapon, null, shot);
  enemyReactions(preHp, { crit: battleReactions(shot.reactions) });
  battleView.enemyLine(unit, target);
  enemyRememberTarget(unit, target);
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
    const before = enemyStatesOf();
    const used = battle.useAbility(unit.id, action.id, action.targetId, action.options);
    if (!used.ok) return false;
    if (target && target.side !== unit.side) {
      battleView.syncWeapon(unit, used.weapon);
      enemyClip(unit.id, actionClipOf(action.id, unit, used.weapon));
      battleView.shotFx(unit.id, target.id, used.weapon, action.id, used);
      battleView.enemyLine(unit, target);
    } else enemyClip(unit.id, 'use', { itemId: abilityDefOf(action.id, unit, COMBAT_DATA)?.effect?.requiresItem });
    if (target && target.id !== unit.id) enemyRememberTarget(unit, target);
    enemyReactions(before, { crit: battleReactions(used.reactions) });
    if (!target || target.id === unit.id) battleOverwatch(unit.id);
    return true;
  }
  if (action.kind === 'attack') {
    const target = battle.unit(action.targetId);
    return target ? enemyAttack(unit, target).ok === true : false;
  }
  if (action.kind === 'move' || action.kind === 'retreat') {
    if (!battle.grid) return false;
    const centre = cellCentreOf(battle.grid, action.cell.i, action.cell.j);
    const before = enemyStatesOf();
    const moved = battle.moveTo(unit.id, centre.x, centre.z);
    if (moved.ok) {
      enemyReactions(before, { crit: battleReactions(moved.reactions) });
      if (moved.cost > 0) battleOverwatch(unit.id);
      return true;
    }
  }
  return false;
}

/* Основной путь: решение собирает ai.js, исполняет движок. Если приказ не
   удался, временно работает старая тактика, чтобы бой не встал. Откат
   удаляется после браузерной приёмки (§3.1b, ИИ-10). */
function enemyAct(unit) {
  const tactic = enemyTacticOf(unit, COMBAT_DATA);
  const options = {
    tactic,
    profile: aiProfileNow(),
    combatData: COMBAT_DATA,
    apPerMeter: bcNum(COMBAT_RULES.apPerMeter, 1),
    focusIds: enemyFocusIds(unit),
    currentTargetId: battleEnemyTarget.get(unit.id),
    enemyTargets: battleEnemyTarget,
    targetClassOf: (u) => enemyTargetClassOf(u, COMBAT_DATA),
    attackCost: enemyAttackCost(),
    supportHpPct: BC_SUPPORT_HP_PERCENT,
    debug: AI_DEBUG
  };
  if(COMBAT_DATA.ai?.roles){
    let state=battleAIUses.get(unit.id);if(!state||state.round!==battle.round){state={round:battle.round,used:new Map(),actions:0};battleAIUses.set(unit.id,state);}
    if(state.actions>=24)return false;
    const ranked=planProfileActions(battle,unit.id,{...options,used:state.used});
    for(const candidate of ranked){
      if(!executeEnemyAction(unit,candidate))continue;
      state.actions++;
      if(candidate.kind==='ability')state.used.set(candidate.id,(state.used.get(candidate.id)||0)+1);
      if(candidate.targetId&&battle.unit(candidate.targetId)?.side!==unit.side)enemyRememberTarget(unit,battle.unit(candidate.targetId));
      if(AI_DEBUG){const line='[ai-v2] '+unit.id+' '+candidate.kind+' '+(candidate.id||candidate.targetId||'')+' '+candidate.reason+' ('+candidate.score.toFixed(2)+')';AI_LOG.push(line);console.log(line);}
      return true;
    }
    if(AI_DEBUG)console.log('[ai-v2] '+unit.id+' wait; candidates='+ranked.length);
    return false;
  }
  const planned=planAction(battle,unit.id,options);
  if (AI_DEBUG) {
    const what = planned
      ? [planned.kind, planned.id || planned.targetId || '',
        planned.cell ? planned.cell.i + ',' + planned.cell.j : '',
        planned.reason ? '· ' + planned.reason : ''].filter(Boolean).join(' ')
      : 'no-action · cannot-act';
    const line = '[ai] ' + unit.id + ' ' + (tactic || '-') + ' ' + what;
    AI_LOG.push(line);
    console.log(line);
  }
  /* цель запоминается и до атаки: липкая цель держится между ходами */
  if (planned && planned.targetId) enemyRememberTarget(unit, battle.unit(planned.targetId));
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
      if (data && data.isEnemy === true && typeof data.tag === 'string' && data.tag && battle.unit(data.tag)?.observed!==false) return data.tag;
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

/* Выход комнаты под курсором: луч только по узлам с userData.exit
   (дверь/лифт/шлюз с переходом), чтобы клик по проёму не уходил в клетку. */
function battleExitAtPointer(cx, cy) {
  const exits = World.exits || {};
  const roots = [];
  for (const tag in exits) roots.push(exits[tag]);
  if (!roots.length) return null;
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(roots, true);
  for (const hit of hits) {
    let node = hit.object;
    while (node) {
      const tag = node.userData && node.userData.tag;
      if (tag && exits[tag]) return tag;
      node = node.parent;
    }
  }
  return null;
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
    if (unit.dead||unit.escaped) continue;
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
  if (!battle || !unit||unit.observed===false) return false;
  if (battleResult || battleBusy || battleCineActive()) return false;
  const cur = battle.current();
  if (!cur || cur.kind !== 'hero') return false;
  if(isCivilian(unit))return true;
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
  if (Battle.screen?.isOrderEditing?.()) return true;
  Battle.screen?.closeInspection?.();
  if (battleResult || battleBusy || battleCineActive()) return true;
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
    /* союзник вплотную при обычном движении - обмен клетками (ядро: moveTo),
       иначе клик открывает карточку юнита */
    if (cur && unit.side === cur.side && unit.id !== cur.id
      && !unit.dead && !unit.downed && !battleSelected
      && Math.hypot(unit.x - cur.x, unit.z - cur.z) <= bcNum(COMBAT_RULES.gridCellM, 1) * 1.5) {
      doMove(cell);
      return true;
    }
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
  if (battleBusy || battleResult || battleCineActive()) {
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
    if (screen) { screen.setForecast(null); screen.setCellTip(null); }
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
              : def && def.effect && (def.effect.area || def.effect.smoke || def.effect.hazard)
                ? 'combat.cell_throw'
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
  const hostile = isFoe(unit,cur);
  battleHoverCell = hostile && battle.grid ? cellAtPoint(battle.grid, unit.x, unit.z) : null;
  let data = null;
  /* прогноз: его же поле los (или canAttack) решает цвет линии выстрела —
     когда ядро начнёт отдавать это поле, линия возьмёт его, а не свой расчёт */
  let forecast = null;
  if (hostile && cur.kind === 'hero' && selectedAbilityTarget() !== 'ally') {
    /* прогноз — тем действием, что выбрано в слоте (атака/способность),
       а не всегда правой рукой: то же правило, что у карточки очереди */
    const options = battleForecastOptions(battleSelected);
    forecast = battleSelected ? battle.forecast(cur.id, unit.id, options) : null;
    /* расстояние — между центрами клеток, как дальность в ядре
       (core.js: cellDistance): юниты стоят в центрах, «соседняя клетка» —
       ровно 1 м, и строка «вне дальности» не врёт на сантиметры */
    const gap = battleCellGap(cur, unit, battle.grid);
    data = Object.assign({
      x: cx,
      y: cy,
      targetId: unit.id,
      needsSelection: !battleSelected,
      name: unit.name,
      hp: Math.max(0, Math.round(unit.hp)),
      maxHp: Math.round(unit.maxHp),
      statuses: unit.statuses,
      dist: gap,
      ...(battleSelected?{range: battleReachOf(cur, options, COMBAT_DATA),
      apCost: forecast?.apCost ?? battleActionCost(cur, options, COMBAT_DATA),
      apLeft: Math.max(0, cur.ap)}:{})
    }, forecast);
  }
  /* Одна проверка пути для цены, подсветки укрытия и стрелок. */
  const hoverCell = !unit && cur.kind === 'hero' && battle.grid ? battleCellAt(cx, cy) : null;
  const moveFocus = hoverCell && !battleUnitAtCell(hoverCell) ? moveFocusOf(battle,cur,hoverCell) : null;
  const coverFocus=unit&&battle.grid?cellAtPoint(battle.grid,unit.x,unit.z):hoverCell;
  const coverCue=refreshBattleHighlights(coverFocus,moveFocus);
  // Unselected inspection is geometry only, not a default attack estimate.
  if(data?.needsSelection&&coverCue&&['half','full','exposed'].includes(coverCue.summary))data.cover=coverCue.summary==='exposed'?'none':coverCue.summary;
  if (screen) {
    screen.setForecast(data);
    // A field warning and directional cover supplement the price; neither replaces it.
    let tip = null;
    if (hoverCell) {
      const fieldKeys = battleFieldAt(hoverCell);
      const cover = coverCue && coverCue.cell.i===hoverCell.i && coverCue.cell.j===hoverCell.j
        ? t('combat.cover_focus_'+coverCue.summary) : '';
      const priced = moveFocus?.ok || moveFocus?.error === 'no-ap';
      const reason = moveFocus && !priced && BATTLE_ERROR_KEYS[moveFocus.error];
      tip = { x: cx, y: cy, cost: priced ? moveFocus.cost : undefined, apLeft: cur.ap,
        protectedCell:!!cover&&['half','full'].includes(coverCue.summary),
        blocked: !!moveFocus?.error, reason: reason ? t(reason) : '',
        label: [cover,...fieldKeys.map(key=>t(key))].filter(Boolean).join(' · ') };
    }
    screen.setCellTip(tip);
  }

  /* ── линии под курсором ──
     По врагу — линия выстрела от героя до цели: зелёная, если стена между ними
     не стоит, красная — если стоит. По свободной клетке — пунктир пути по
     центрам клеток (A* по сетке боя). Ход врага и конец боя обе гасят (выше). */
  if (cur.kind === 'hero' && !cur.downed && !cur.dead) {
    battleView.hideTargeting();
    if (hostile && data && battleSelected && forecast?.ok!==false) {
      /* наведение на врага — герой разворачивается к нему (battleHeroFace) */
      battleHeroFace.set(cur.id, unit.id);
      battleView.aimLine(cur, unit, battleLineOfSight(cur, unit, forecast, {
        grid: battle.grid,
        hasLineOfSight: (x, z, tx, tz) => battle.hasLineOfSight(x, z, tx, tz)
      }));
    } else battleView.pathLine(moveFocus?.cells ?? null);
  } else battleView.hideTargeting();
}

/* ── восприятие и скрытность до боя ───────────────────────────────────────
   Каждый тип врага берёт общие числа из config.combat.perception, а свои
   поправки (турель и дрон смотрят на 360°) из combat.json → enemies.<тип>. */
function perceptionOfEnemy(raw) {
  const type = raw && typeof raw.enemy === 'string' ? raw.enemy : '';
  const stats = type && COMBAT_DATA.enemies ? COMBAT_DATA.enemies[type] : null;
  return Perception.perceptionOf(BC.perception, stats && stats.perception);
}

/* Линия видимости в мире: стены, закрытые двери (они лежат в World.colliders)
   и клетки дыма комнаты. Мебель и низкие ящики взгляд не перекрывают. */
function sightBlocked(x0, z0, x1, z1, room) {
  for (const c of World.colliders || []) {
    if (!c || (c.type !== 'wall' && c.type !== 'door')) continue;
    if (Perception.segmentHitsRect(x0, z0, x1, z1, c)) return true;
  }
  for (const obj of Array.isArray(room && room.objects) ? room.objects : []) {
    if (!obj || obj.type !== 'smoke' || !obj.position) continue;
    const w = Number.isFinite(obj.w) ? obj.w : 1;
    const d = Number.isFinite(obj.d) ? obj.d : 1;
    if (Perception.segmentHitsRect(x0, z0, x1, z1, {
      x0: obj.position.x - w / 2, x1: obj.position.x + w / 2,
      z0: obj.position.z - d / 2, z1: obj.position.z + d / 2
    })) return true;
  }
  return false;
}

/* Значок тревоги: «?» пока враг насторожён, «!» когда заметил. */
function alertTexture(mark, color) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const g = canvas.getContext('2d');
  g.font = '700 48px monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = color;
  g.fillText(mark, 32, 35);
  const tex = new THREE.CanvasTexture(canvas);
  if ('colorSpace' in tex && THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function alertSpriteFor(id, node) {
  let sp = alertSprites.get(id);
  if (sp && sp.parent !== node) { if (sp.parent) sp.parent.remove(sp); node.add(sp); }
  if (!sp) {
    if (!alertTextureQ) alertTextureQ = alertTexture('?', '#ffcf6a');
    if (!alertTextureBang) alertTextureBang = alertTexture('!', '#ff5a3c');
    sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: alertTextureQ, transparent: true, depthTest: false, depthWrite: false
    }));
    sp.scale.set(0.55, 0.55, 1);
    sp.position.set(0, 2.2, 0);
    sp.renderOrder = 30;
    node.add(sp);
    alertSprites.set(id, sp);
  }
  return sp;
}

function updateAlertMarks() {
  if (!enemyNodeCache) return;
  for (const [id, value] of enemyAlert) {
    const node = enemyNodeCache[id];
    if (!node) continue;
    const sp = alertSpriteFor(id, node);
    sp.visible = true;
    /* «!» пока враг видит героя, «?» пока тревога копится/гаснет без вида */
    sp.material.map = enemySeeing.has(id) ? alertTextureBang : alertTextureQ;
    sp.material.opacity = Math.min(1, 0.3 + value * 0.7);
    sp.material.needsUpdate = true;
  }
  for (const [id, sp] of alertSprites) if (!enemyAlert.has(id)) sp.visible = false;
}

function clearAlertMarks() {
  for (const [, sp] of alertSprites) {
    if (sp.parent) sp.parent.remove(sp);
    if (sp.material) sp.material.dispose();
  }
  alertSprites.clear();
  enemyAlert.clear();
  enemySeeing.clear();
  perceptionAccum = 0;
}

/* Конусы зрения рисуются только в скрытности: в обычном режиме они мешают,
   а в скрытности показывают, докуда враг видит тихий шаг. */
function clearSightCones() {
  if (!sightConeGroup) return;
  for (const child of sightConeGroup.children) {
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  }
  sightConeGroup.clear();
}

function buildSightCones() {
  clearSightCones();
  if (!sneaking || battle || !currentRoom) return;
  if (!sightConeGroup) {
    sightConeGroup = new THREE.Group();
    sightConeGroup.name = 'sight:cones';
    scene.add(sightConeGroup);
  }
  if (!enemyNodeCache) enemyNodeCache = enemyNodesOfScene();
  const deck = player.root.position.y + 0.05;
  for (const raw of projectArrivalEnemies(currentRoom, State.flags, State.world?.arrivalSecurity)) {
    if (!raw || battleDefeated.has(raw.id)||isDefeated(State.world,currentRoom.id,raw.id)) continue;
    const node = enemyNodeCache[raw.id];
    const per = perceptionOfEnemy(raw);
    const x = node ? node.position.x : raw.x;
    const z = node ? node.position.z : raw.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    const facing = node ? node.rotation.y : (Number.isFinite(raw.rot) ? raw.rot : 0);
    const range = per.sightRange * per.sneakRangeMul;
    const arc = Math.min(Math.PI * 2, Math.max(0.02, per.sightArcDegrees * Math.PI / 180));
    const segs = 24, pos = [];
    for (let k = 0; k < segs; k += 1) {
      const a0 = facing - arc / 2 + arc * k / segs;
      const a1 = facing - arc / 2 + arc * (k + 1) / segs;
      pos.push(
        x, deck, z,
        x + Math.sin(a0) * range, deck, z + Math.cos(a0) * range,
        x + Math.sin(a1) * range, deck, z + Math.cos(a1) * range
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffb457, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 3;
    sightConeGroup.add(mesh);
  }
}

/* Скрытность: тихий шаг (C). В бою она не включается. */
function setSneak(on) {
  const next = on === true && !battle;
  if (next === sneaking) return;
  sneaking = next;
  UI.setSneak?.(sneaking);
  buildSightCones();
}

/* Комната сменилась: тревога, значки и конусы прошлой комнаты не переносятся */
// Ground items are ordinary clickable world objects; a single small mesh per drop.
const groundNodes=new Map();
const groundPickupVisuals=new Map();
function clearFloorPickupVisuals(){
  for(const r of groundPickupVisuals.values())scene.remove(r.node);
  groundPickupVisuals.clear();
}
function preserveFloorPickupVisual(tag,node,actor){
  const token=actor?.motionToken,room=currentRoom?.id;
  if(token==null||actor.motionState!=='floorPickup'||!room||groundNodes.get(tag)!==node||State.world?.groundItems?.[tag]||!actor.model)return false;
  let hand=null,finger=null;
  actor.model.traverse(b=>{if(!b.isBone)return;const name=b.name.split(/[|/:]/).pop().toLowerCase().replace(/[^a-z0-9]/g,'').replace(/^mixamorig/,'');if(name==='lefthand')hand=b;if(name==='lefthandindex3')finger=b;});
  if(!hand||!finger||!node.children[0])return false;
  // Remove interaction authority immediately; retained mesh is visual only.
  if(World.interactives[tag]===node)delete World.interactives[tag];
  const i=World.interactiveRoots.indexOf(node);if(i>=0)World.interactiveRoots.splice(i,1);
  groundNodes.delete(tag);node.userData.interactive=false;delete node.userData.groundItem;
  const prior=groundPickupVisuals.get(tag);
  if(prior&&prior.node!==node)scene.remove(prior.node);
  groundPickupVisuals.set(tag,{tag,node,actor,model:actor.model,hand,finger,room,token,held:false});
  return true;
}
function updateFloorPickupVisuals(){
  const room=currentRoom?.id;
  for(const [tag,r] of groundPickupVisuals){
    const actor=r.actor,valid=actor===player&&actor.model===r.model&&r.node.parent===scene&&!Object.hasOwn(State.world?.groundItems||{},tag);
    let decision=pickupVisualDecision(r,valid?{room,actor,token:actor.motionToken,motion:actor.motionState,progress:actor.motionProgress,distance:Infinity}:null);
    if(decision==='remove'){scene.remove(r.node);groundPickupVisuals.delete(tag);continue;}
    const palm=r.hand.getWorldPosition(new THREE.Vector3());
    if(!r.held){
      const tip=r.finger.getWorldPosition(new THREE.Vector3()),centre=r.node.children[0].getWorldPosition(new THREE.Vector3());
      decision=pickupVisualDecision(r,{room,actor,token:actor.motionToken,motion:actor.motionState,progress:actor.motionProgress,distance:tip.distanceTo(centre)});
      if(decision==='handoff'){r.held=true;r.node.children[0].position.y=0;}
    }
    if(r.held)r.node.position.copy(palm);
  }
}
let groundRegistry=null,groundRoom=null,groundData=null;
let groundGeometry=null,groundMaterial=null;
function syncGroundItems(){
  updateFloorPickupVisuals();
  const roomId=currentRoom?.id,data=State.world?.groundItems;
  if(groundRegistry===World.interactives&&groundRoom===roomId&&groundData===data)return;
  groundRegistry=World.interactives;groundRoom=roomId;groundData=data;
  for(const [id,node] of groundNodes){
    const item=data?.[id];
    if(item?.roomId===roomId&&World.interactives[id]===node&&node.userData.groundItem===item.id&&node.position.x===item.x&&node.position.y===item.y&&node.position.z===item.z)continue;
    scene.remove(node);if(World.interactives[id]===node)delete World.interactives[id];
    const i=World.interactiveRoots.indexOf(node);if(i>=0)World.interactiveRoots.splice(i,1);
    groundNodes.delete(id);
  }
  for(const [id,item] of Object.entries(data||{})){
    if(item.roomId!==roomId||!ITEMS[item.id]||groundNodes.has(id))continue;
    if(!groundGeometry){groundGeometry=new THREE.BoxGeometry(.30,.16,.23);groundMaterial=new THREE.MeshStandardMaterial({color:0x92a7b1,roughness:.68,metalness:.35,emissive:0x2b5b63,emissiveIntensity:.6});}
    const node=new THREE.Group(),mesh=new THREE.Mesh(groundGeometry,groundMaterial);
    node.name=id;node.position.set(item.x,item.y,item.z);mesh.position.y=.10;
    node.userData={tag:id,interactive:true,groundItem:item.id,label:ITEMS[item.id].name};
    node.add(mesh);scene.add(node);World.interactives[id]=node;World.interactiveRoots.push(node);groundNodes.set(id,node);
  }
}
function dropInventoryItem(id,memberId){
  if(battle||!currentRoom||!player?.ready)return {ok:false};
  const owner=party?.find(m=>m.id===memberId)?.ctl||player;
  const from=owner.root.position;
  const pos=from.clone();pos.x+=.48;pos.z+=.34;
  World.nav?.resolve(pos,pos,State.player.access??1);
  if(![pos.x,pos.y,pos.z].every(Number.isFinite))return {ok:false};
  const before=new Set(groundNodes.keys());
  const r=Core.host().dispatch({name:'itemDrop',payload:{id,memberId,roomId:currentRoom.id,x:pos.x,y:from.y,z:pos.z}});
  if(r.ok){syncGroundItems();const node=[...groundNodes].find(([tag])=>!before.has(tag))?.[1];if(node){node.children[0].position.y=.85;node.userData.landing=.3;}}
  return r;
}
function syncPerceptionRoom() {
  syncGroundItems();
  const id = currentRoom && typeof currentRoom.id === 'string' ? currentRoom.id : null;
  if (id === perceptionRoomId) return;
  perceptionRoomId = id;
  enemyNodeCache = null;
  clearAlertMarks();
  if (sneaking) { sneaking = false; UI.setSneak?.(false); }
  clearSightCones();
}

/* Тик восприятия раз в 100 мс: проверки LOS по коллайдерам не нужны 60 раз
   в секунду, а шкала тревоги от шага только выигрывает. */
function updatePerception(dt) {
  syncPerceptionRoom();
  if (!currentRoom || !player.ready || photoMode) return;
  perceptionAccum += Number.isFinite(dt) ? dt : 0;
  if (perceptionAccum < 0.1) return;
  const step = perceptionAccum;
  perceptionAccum = 0;
  const list = projectArrivalEnemies(currentRoom, State.flags, State.world?.arrivalSecurity);
  if (!list.length) { clearAlertMarks(); return; }
  if (!enemyNodeCache) enemyNodeCache = enemyNodesOfScene();
  const heroes = (party?.length ? presentMembers() : [{ ctl: player }])
    .map(m => (m && m.ctl && m.ctl.root ? m.ctl.root.position : null))
    .filter(Boolean);
  const heroMoving = currentSpeed > 0.5;
  enemySeeing.clear();
  let spotted = false;
  for (const raw of list) {
    if (!raw || typeof raw.id !== 'string' || battleDefeated.has(raw.id)||isDefeated(State.world,currentRoom.id,raw.id)) continue;
    const node = enemyNodeCache[raw.id];
    const ex = node ? node.position.x : raw.x;
    const ez = node ? node.position.z : raw.z;
    if (!Number.isFinite(ex) || !Number.isFinite(ez)) continue;
    const facing = node ? node.rotation.y : (Number.isFinite(raw.rot) ? raw.rot : 0);
    const per = perceptionOfEnemy(raw);
    const range = per.sightRange * (sneaking ? per.sneakRangeMul : 1);
    let seen = false;
    for (const hp of heroes) {
      const dx = hp.x - ex, dz = hp.z - ez;
      const distance = Math.hypot(dx, dz);
      if (distance > per.sightRange) continue;
      const bearing = Math.atan2(dx, dz) - facing;
      const visible = Perception.inSight({ distance, bearing, sightRange: range, sightArcDegrees: per.sightArcDegrees })
        && !sightBlocked(ex, ez, hp.x, hp.z, currentRoom);
      /* шаги слышно и за углом: ближе hearingRange и не скрытно */
      const heard = !sneaking && heroMoving && distance <= per.hearingRange;
      if (visible || heard) { seen = true; break; }
    }
    if (seen) enemySeeing.add(raw.id);
    const next = Perception.alertStep(enemyAlert.get(raw.id) || 0, step, seen, per);
    if (next > 0.001) enemyAlert.set(raw.id, next); else enemyAlert.delete(raw.id);
    if (next >= 1) spotted = true;
  }
  updateAlertMarks();
  if (spotted) startBattle(currentRoom, {});
}

/* Бой начинается, когда враг заметил героя (шкала тревоги заполнилась) или
   когда игрок сам атаковал врага в мирном режиме. Мир на это время не
   заперт: движение по клику снимает UI.isBlocked() — экран боя открыт, и
   ходьба принадлежит бою. */
let kordaRoomSync = null, kordaRoomRetryAt = 0;
let arrivalIntroAlarm=null,arrivalIntroAt=0,arrivalIntroMounted=null,arrivalEntryObservations=null;
function markArrivalTiming(name,detail) {
  if(!DEV||!arrivalIntroAlarm||State.world?.arrivalSecurity!==arrivalIntroAlarm)return;
  if(detail===undefined)performance.mark('r7-arrival:'+name);
  else performance.mark('r7-arrival:'+name,{detail});
}
function beginArrivalTiming() {
  if(!DEV)return;
  for(const m of performance.getEntriesByType('mark'))if(m.name.startsWith('r7-arrival:'))performance.clearMarks(m.name);
  performance.mark('r7-arrival:alarm-begin',{startTime:arrivalIntroAt});
}
function updateBattle(dt) {
  syncGroundItems();
  for(const node of groundNodes.values())if(node.userData.landing>0){node.userData.landing=Math.max(0,node.userData.landing-dt);const ratio=node.userData.landing/.3;node.children[0].position.y=.1+.75*ratio*ratio;}

  if (battle) {
    /* комната сменилась (переход в дверь посреди боя) — бой прошлой комнаты
       закрывается: юниты и сетка в ней уже не существуют */
    if (battleRoomId !== (currentRoom && currentRoom.id)) exitBattle();
    return;
  }
  if (!player.ready || photoMode) return;
  /* меню, диалог или окно поверх мира — бой не начинается: враг «увидит»
     героя, когда игрок вернётся в мир */
  const arrivalAlarmActive=arrivalHudPending(currentRoom?.id,State.flags,battle);
  if (UI.isBlocked() && !(arrivalAlarmActive && !UI.isModal() && !State.dialogue)) return;
  if (['loc_main','loc_cocoon_sector_z','loc_korda_service','loc_cargo_warehouse','loc_dock_technical','loc_security_post','loc_baggage_terminal'].includes(currentRoom?.id)) {
    // NPCs and enemies share positions; rebuild only on a persistent encounter-state change.
    const alarmStaging=currentRoom.id==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved&&['evacuating','deploying'].includes(State.world?.arrivalSecurity?.stage);
    const desired = npcsSignature(currentRoom, projectArrivalNPCs(currentRoom, State.flags, !!State.started, State.world?.arrivalSecurity));
    // Evacuation retains all civilian NPCs, so their signature alone cannot detect missing security nodes.
    const missingSecurity = alarmStaging && arrivalSceneNeedsReload(State.world?.arrivalSecurity, enemyNodeCache || (enemyNodeCache=enemyNodesOfScene()));
    if(alarmStaging && !player.combatOn){
      const loadout=battleLoadoutOf(Items.activeMemberId());
      const {handR,handL}=loadout.weapons||{};
      player.setEquipment?.(handR,handL,!handR&&handL&&loadout.weaponMode!=='reserve'?'handL':'handR');
      player.setCombat?.(true);
    }
    if(alarmStaging && arrivalIntroMounted!==State.world.arrivalSecurity && World.spawnArrivalSecurity){
      const mountedAlarm=State.world.arrivalSecurity;
      if(!mountedAlarm.turretSpawnResolved)Object.assign(mountedAlarm,prepareArrivalTurretSpawns(currentRoom,mountedAlarm));
      markArrivalTiming('spawn-start');
      const mounted=World.spawnArrivalSecurity(mountedAlarm,DEV?node=>{
        if(arrivalIntroAlarm===mountedAlarm)markArrivalTiming('actor-ready',{
          id:node.userData.tag,childCount:node.children.length,ready:node.userData.enemyReady===true
        });
      }:undefined);
      markArrivalTiming('spawn-end',{mounted:!!mounted});
      if(mounted){
        arrivalIntroMounted=State.world.arrivalSecurity;
        enemyNodeCache=null;
        roomNPCSignature=desired;
        showArrivalDeployHud();
        return;
      }
    }
    if (desired !== roomNPCSignature || missingSecurity) {
      if(alarmStaging) showArrivalDeployHud();
      if (!kordaRoomSync && performance.now() >= kordaRoomRetryAt) {
        stopMoving();
        kordaRoomSync = reloadRoom().then(updated => {
          if (updated?.room && currentRoom?.id === updated.room.id) currentRoom = updated.room;
          enemyNodeCache = null;
        }).catch(error => console.warn('[korda]', error)).finally(() => { kordaRoomRetryAt = performance.now() + 1500; kordaRoomSync = null; });
      }
      return;
    }
    if(alarmStaging){ showArrivalDeployHud(); return; }
    const forced = currentRoom.id === 'loc_main' ? State.flags.f_arrival_security_alert && !State.flags.f_arrival_security_resolved
      : currentRoom.id === 'loc_cocoon_sector_z' ? projectArrivalEnemies(currentRoom,State.flags,State.world?.arrivalSecurity).some(e=>e.id==='arrival_queue_marek_ambush')
      : currentRoom.id === 'loc_korda_service'
      ? State.flags.f_sq11_korda_hostile && !State.flags.f_sq11_korda_resolved
      : currentRoom.id === 'loc_cargo_warehouse' && (State.flags.f_sq01_fight_workers || State.flags.f_sq01_fight_manager) && !State.flags.f_sq01_resolved;
    if (forced) {
      const alarm=currentRoom.id==='loc_main'?State.world?.arrivalSecurity:null;
      const started=startBattle(currentRoom,alarm?{openingDamage:alarm.openingDamage}:{});
      if(started&&currentRoom.id==='loc_cocoon_sector_z')toast(t('dlg.arrival_queue.ambush'),'warn');
      return;
    }
  }
  updatePerception(dt);
}

/* После удара/способности по врагу в мире начинается бой. Удар уже нанесён
   (HP цели из мирного учёта переносится в бой), а если герой был в
   незамеченной скрытности, отряд получает сюрприз: враги пропускают первый
   ход (core.js: surprisedKind). */
function showArrivalDeployHud() {
  if (!arrivalHudPending(currentRoom?.id,State.flags,battle)) return;
  const screen = Battle && Battle.screen;
  if (!screen) return;
  // The alarm owns the shared HUD until a real battle replaces it.
  peacePanelOpen = false;
  ensureArrivalDeployHud(screen, {
    arrivalDeploying: true,
    round: 0,
    enemyRate: typeof enemyDisplayRate === 'function' ? enemyDisplayRate() : 100,
    toggleEnemyRate,
    busy: true,
    canAct: false,
    canFlee: false,
    canDelay: false,
    apLeft: 0,
    apMax: 0,
    movedThisTurn: false,
    medkits: 0,
    currentName: '',
    queue: [],
    slots: [],
    hint: t('combat.arrival_deploying') || t('dlg.arrival_security.alert') || ''
  });
}

function prepareArrivalTurretSpawns(room,plan){
  const rect=room.rect,colliders=World.colliders||[];
  const grid=battleGridOf(rect,colliders.filter(c=>c&&!c.enemy&&c.type!=='solid'),colliders.filter(c=>c&&!c.enemy&&c.type==='solid'),COMBAT_DATA.rules.gridCellM);
  const occupied=[player.root.position,...presentMembers().map(m=>m.ctl?.root?.position),...(room.npcs||[]).map(n=>World.interactives[n.id]).filter(n=>n&&n.visible!==false).map(n=>n.position),...(room.enemies||[])];
  const resolved=resolveArrivalTurretCells(plan,grid,rect,occupied,CONFIG.movement.heroRadius);
  if(resolved.skipped.length)console.warn('[arrival] No free deployment cell; skipped scene props:',resolved.skipped);
  return {...plan,enemies:resolved.enemies,turretSpawnResolved:true};
}

function startBattleAfterPeaceHit(desc, entry, notice=null, openingArea=null) {
  if(battle||!currentRoom||!desc)return false;
  if(desc.kind==='npc'&&currentRoom.id==='loc_main'){
    if(State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)return false;
    const prior=State.world?.arrivalSecurity;
    const live={};for(const n of currentRoom.npcs||[]){const node=World.interactives[n.id];if(node?.visible!==false&&node?.position)live[n.id]={x:node.position.x,z:node.position.z,rot:node.rotation.y};}
    const candidate=planArrivalSecurity(currentRoom,desc.id,live,State.flags,prior,{resolveModel:(id)=>CHARACTERS[id]?.model?.url||null,requireLive:true,centre:player.root.position,radius:bcNum(BC.joinRadius,30)});if(!candidate)return false;
    const plan=prepareArrivalTurretSpawns(currentRoom,candidate);
    const dead=[...new Set([...(prior?.dead||[]),...(entry?.dead?[plan.targetEnemyId]:[])])];
    const deadNpcs=[...new Set([...(prior?.deadNpcs||[]),...(entry?.dead?[desc.id]:[])])];
    const hasOpponents=plan.enemies.some(e=>!dead.includes(e.id));
    State.world.arrivalSecurity={...plan,stage:hasOpponents?'evacuating':'combat',dead,deadNpcs,openingDamage:{[plan.targetEnemyId]:Math.max(0,(entry?.maxHp||0)-(entry?.hp||0))}};
    // The shot can end before deployment. Keep the weapon socket live
    // across that interval instead of holstering and loading it again.
    if(hasOpponents && !openingArea && player.equipment)player.setCombat?.(true);
    arrivalIntroAlarm=State.world.arrivalSecurity;arrivalIntroAt=performance.now();arrivalIntroMounted=null;
    if(hasOpponents)arrivalSignal(arrivalIntroAlarm,'evacuating');
    arrivalEntryObservations={alarm:arrivalIntroAlarm,rows:hasOpponents?battleEntryObservations(currentRoom,plan.enemies.filter(e=>e.npcId&&!dead.includes(e.id)),presentMembers(),e=>World.interactives[e.npcId]):[]};
    if(openingArea)arrivalOpeningArea=hasOpponents?{alarm:arrivalIntroAlarm,action:openingArea}:null;
    arrivalOpeningFeedback=notice&&hasOpponents&&!entry?.dead?{alarm:arrivalIntroAlarm,targetId:plan.targetEnemyId,notice}:null;
    beginArrivalTiming();
    enemyNodeCache = null;
    State.flags.f_arrival_security_resolved=!hasOpponents;Facts.set('f_arrival_security_alert',true);
    // Commit the locked combat HUD in the same action, before async room reload or evacuation.
    if(hasOpponents){showArrivalDeployHud();toast(t('dlg.arrival_security.alert'),'warn');markArrivalTiming('hud-committed');}
    stopMoving();battleSelected=null;if(!hasOpponents)Save.auto();
    return true;
  }
  if(desc.kind!=='enemy')return false;
  if (entry && entry.dead) return false;
  const surprise = sneaking && enemySeeing.size === 0 ? 'party' : null;
  const wounded = entry && Number.isFinite(entry.hp) ? { [desc.id]: entry.hp } : null;
  setSneak(false);
  battleSelected = null;
  const started = startBattle(currentRoom, { surprise, wounded, openingArea });
  if (started && surprise) toast(t('combat.surprise') || '', 'ok');
  return started;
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
function peaceHeroUnit(allAbilities = false) {
  const members = Array.isArray(party) ? party : [];
  const index = members.findIndex(m => m.ctl === player);
  const at = index >= 0 ? index : 0;
  const member = members[at];
  if (!member) return null;
  const unit = battleMemberOf(member, at);
  const pos = player.root.position;
  return Object.assign({}, unit, {
    kind: 'hero', side: 'party',
    abilities:skillbarAbilityIds(unit.abilities, COMBAT_DATA, allAbilities),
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
function peaceSlotsFor(hero) {
  return hero ? peaceSkillbarSlotsOf(battleSlotsFor(hero),hero.abilities,COMBAT_DATA) : [];
}

function peaceView() {
  // Lock controls permission only; the same full slot order is always mapped.
  const hero = peaceHeroUnit(true);
  return {
    idle: true,
    busy: false,
    canAct: true,
    apLeft: Math.max(0, peaceAp),
    apMax: BP_AP_MAX,
    movedThisTurn: false,
    medkits: Items.count('medkit'),
    currentName: hero ? battleNameOf(hero) : '',
    slotOwner: hero ? hero.id : '',
    queue: [],
    slots: peaceSlotsFor(hero),
    hint: peaceHintText()
  };
}

function peaceHintText() {
  if (!battleSelected) return t('combat.peace_hint') || t('combat.hint') || '';
  if(battleSelected.cell)return t('combat.hint_aim')||'';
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
  const activeId = Items.activeMemberId();
  const parts = [String(Math.round(peaceAp * 10)), String(activeId || '')];
  parts.push(skillbarOrderOf(State.player?.skillbarOrders, activeId).join(','));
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
  if (arrivalHudPending(currentRoom?.id,State.flags,battle)) { showArrivalDeployHud(); return; }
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
  if(peaceAreaGrid&&(!battleSelected?.cell||!peacePanelWanted()||battleSelected.roomId!==currentRoom?.id)){clearPeaceAreaTargeting();if(battleSelected?.cell)battleSelected=null;}
  if (battle) { peacePanelOpen = false; return; }
  if (arrivalHudPending(currentRoom?.id,State.flags,battle)) { showArrivalDeployHud(); return; }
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
  if (kind === 'npc') {
    const identity = publicNpcIdentity(id, State.flags, node?.userData?.npcName, node?.userData?.npcRole);
    if (identity?.name) return identity.name;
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
  if(node?.userData?.npcId)return 'npc';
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
  if (!node || !node.userData || node.userData.corpseId) return null;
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
  const roots = presentMembers().map(m => (m.ctl && m.ctl.root ? m.ctl.root : null)).filter(Boolean);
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
function showPeaceDamageNotice(notice) {
  if(notice)toast(t('combat.peace_damage',notice)||'','ok');
}
// Generic peace HP is a temporary fallback. For a live Arrival NPC that
// converts to a fixed combat profile, show the HP outcome when that unit
// actually enters battle. Immediate float damage/kill/miss stay unchanged.
function peaceDamageNotice(desc,entry,dmg) {
  const notice={name:desc.name,n:dmg,hp:entry.hp,max:entry.maxHp};
  if(desc.kind==='npc'&&currentRoom?.id==='loc_main')return notice;
  showPeaceDamageNotice(notice);
  return null;
}
function flushArrivalOpeningFeedback(room) {
  if(!arrivalOpeningFeedback)return;
  const f=arrivalOpeningFeedback;
  arrivalOpeningFeedback=null;
  if(room?.id!=='loc_main'||f.alarm!==State.world?.arrivalSecurity)return;
  const unit=battle?.unit(f.targetId);
  if(unit&&!unit.dead)showPeaceDamageNotice({...f.notice,hp:unit.hp,max:unit.maxHp});
}
function peaceAttack(desc) {
  if (!desc || !battleSelected || battleSelected.kind !== 'attack') return;
  if(currentRoom?.id==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)return;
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
  player.setEquipment?.(hero.weapons?.handR, hero.weapons?.handL, arm.hand);
  player.act?.(actionClipOf(null, hero, arm.key));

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

  let openingNotice=null;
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
    else openingNotice=peaceDamageNotice(desc,entry,dmg);
  }
  /* удар по врагу уже нанесён: выживший начинает бой (из скрытности — с сюрпризом) */
  if(!startBattleAfterPeaceHit(desc,entry,openingNotice))showPeaceDamageNotice(openingNotice);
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
function commitPeaceOpeningArea(action,result){
  if(!result?.ok||peaceOpeningCommitted.has(result))return false;
  peaceOpeningCommitted.add(result);
  const used=action.abilityId,def=COMBAT_DATA.abilities[used];
  peaceAp=Math.max(0,peaceAp-result.spent);peaceApStamp=performance.now();
  if(result.consumableSpent!==false){Items.remove(used,1);syncBattleItems();}
  heroClip(action.actorId,'grenade',{itemId:used});
  battleView.grenadeFx(used,action.destination,def.effect.area,result);
  return true;
}
function clearPeaceAreaTargeting(){
  peaceAreaGrid=null;
  if(!battle&&battleSelected?.cell)battleSelected=null;
  battleView?.clearPeaceTargeting?.();
}
function peaceAreaCandidates(){
  const out=[];
  for(const node of Object.values(enemyNodeCache||enemyNodesOfScene())){
    if(!node||!rayNodeVisible(node))continue;
    const d=peaceTargetFromNode(node);
    if(d?.kind==='enemy'&&!battleDefeated.has(d.id)&&!isDefeated(State.world,currentRoom?.id,d.id)&&!peaceHp.get(d.key)?.dead)out.push(d);
  }
  if(currentRoom?.id==='loc_main'){
    const prior=State.world?.arrivalSecurity;
    for(const n of currentRoom.npcs||[]){
      if(prior?.deadNpcs?.includes(n.id)||(n.requiresFlag&&!State.flags[n.requiresFlag])||(n.unlessFlag&&State.flags[n.unlessFlag]))continue;
      const node=World.interactives[n.id];
      if(!node||!rayNodeVisible(node))continue;
      const d=peaceTargetFromNode(node);
      if(d?.kind==='npc'&&!peaceHp.get(d.key)?.dead)out.push(d);
    }
  }
  return out;
}
function peaceAreaContext(){
  const selection=battleSelected,hero=peaceHeroUnit(true);
  if(battle||!selection?.cell||!hero||hero.id!==selection.actorId||currentRoom?.id!==selection.roomId||!peaceAreaGrid)return null;
  if(!isPeaceAreaConsumable(selection.id,COMBAT_DATA))return null;
  const slot=peaceSlotsFor(hero).find(s=>s.id===selection.id&&s.kind==='ability');
  const def=COMBAT_DATA.abilities[selection.id];
  if(!slot||!def)return null;
  const grid=peaceAreaGrid;
  return {hero,slot,def,grid,range:slot.range??bcNum(def.range,0),radius:def.effect.area,epsilon:REACH_EPS};
}
function peaceAreaPoint(cx,cy){
  ndc.set(cx/innerWidth*2-1,-(cy/innerHeight)*2+1);ray.setFromCamera(ndc,camera);
  return tapPoint();
}
function updatePeaceAreaTargeting(cx,cy,force=false){
  if(!force&&performance.now()-peaceAreaAt<bcNum(BC.forecastMs,50))return;
  peaceAreaAt=performance.now();
  const c=peaceAreaContext();
  if(!c||!peacePanelWanted()){clearPeaceAreaTargeting();return;}
  const {grid}=c;
  const point=Number.isFinite(cx)&&Number.isFinite(cy)?peaceAreaPoint(cx,cy):null;
  const picked=previewPeaceArea({...c,point});
  if(!picked.ok){battleView.clearPeaceTargeting?.();return;}
  const centre=picked.cell,rect=battleRectOf(currentRoom);
  battleView.setPeaceTargeting?.({grid,validCells:[centre],areaCells:picked.areaCells,centre,deckY:player.root.position.y,rectBox:{x0:rect.x-rect.w/2,x1:rect.x+rect.w/2,z0:rect.z-rect.d/2,z1:rect.z+rect.d/2}});
}
function confirmPeaceArea(cx,cy){
  if(arrivalHudPending(currentRoom?.id,State.flags,battle))return;
  const c=peaceAreaContext();if(!c){denyPeaceTarget();return;}
  const reason=peaceSlotReason(c.slot);
  if(reason){toast(t(reason.key,reason.vars)||'','warn');sfx('deny');return;}
  if(!(Items.count(c.def.effect.requiresItem)>0)){reportBattleError('no-item');return;}
  const picked=selectPeaceArea({...c,point:peaceAreaPoint(cx,cy),candidates:peaceAreaCandidates()});
  if(!picked.ok){reportBattleError(picked);return;}
  const action={actorId:c.hero.id,abilityId:c.slot.id,destination:picked.centre,availableAp:peaceAp};
  const started=startBattleAfterPeaceHit(picked.target,null,null,action);
  if(started){battleSelected=null;clearPeaceAreaTargeting();}
  else denyPeaceTarget();
}
function usePeaceSlot(index) {
  if (battle || UI.isModal() || !player.ready) return;
  const hero = peaceHeroUnit(true);
  if (!hero) return;
  const slot = peaceSlotsFor(hero)[index];
  if (!slot) return;
  const area=slot.picksCell&&isPeaceAreaConsumable(slot.id,COMBAT_DATA);
  if (slot.peaceBlocked&&!area) { denyPeaceTarget(); return; }
  const reason = peaceSlotReason(slot);
  if (reason) { toast(t(reason.key, reason.vars) || '', 'warn'); sfx('deny'); return; }
  if (slot.selected) { battleSelected = null; clearPeaceAreaTargeting();refreshPeacePanel(); return; }
  clearPeaceAreaTargeting();
  if (slot.kind === 'attack') { battleSelected = { kind: 'attack', hand: slot.hand }; refreshPeacePanel(); return; }
  if(slot.kind==='swap'){Items.swapWeapons(hero.id);battleSelected=null;refreshPeacePanel();return;}
  if (slot.kind === 'revive') return;
  /* рывок целится в клетку сетки, а сетки вне боя нет */
  if(slot.picksCell){
    if(!area){denyPeaceTarget();return;}
    const rect=battleRectOf(currentRoom),colliders=World.colliders.filter(c=>c&&!c.enemy);
    peaceAreaGrid=rect?battleGridOf(rect,colliders.filter(c=>c.type!=='solid'),colliders.filter(c=>c.type==='solid'),COMBAT_RULES.gridCellM):null;
    if(!peaceAreaGrid){denyPeaceTarget();return;}
    battleSelected={kind:'ability',id:slot.id,cell:true,actorId:hero.id,roomId:currentRoom.id};
    stopMoving();refreshPeacePanel();updatePeaceAreaTargeting(null,null,true);return;
  }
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
  if(battleSelected.cell){confirmPeaceArea(cx,cy);return true;}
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
  if(currentRoom?.id==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)return;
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
  const range = slot?.range ?? bcNum(def.range,0);
  if (range > 0 && dist > range + REACH_EPS) {
    reportBattleError({ error: 'range', distance: dist, range });
    return;
  }
  if (!wantsAlly && segmentHitsWall(hero.x, hero.z, desc.x, desc.z)) { reportBattleError('no-los'); return; }
  const cost = slot?.ap ?? bcNum(def.ap,0);
  if (peaceAp < cost - REACH_EPS) { toast(t('combat.reason_no_ap', { n: cost }) || '', 'warn'); sfx('deny'); return; }

  peaceAp = Math.max(0, peaceAp - cost);
  peaceApStamp = performance.now();
  if (Number.isFinite(def.cooldown) && def.cooldown > 0) peaceCooldownsOf(hero.id)[abilityId] = def.cooldown;
  const conserve=hero.equipment?.effects?.find(e=>e.id==='consumable_chance_not_spent');
  if (effect.requiresItem && !(conserve&&Math.random()<conserve.percent/100)) Items.remove(effect.requiresItem, 1);
  if (dist > 1e-6) peaceFace(desc);
  if (effect.requiresItem && !effect.requiresItem.startsWith('grenade_')) {
    player.act?.('use', { itemId: effect.requiresItem });
  } else if (!wantsAlly) {
    player.setEquipment?.(hero.weapons?.handR, hero.weapons?.handL);
    player.act?.(actionClipOf(abilityId, hero), { itemId: effect.requiresItem });
  }

  const self = desc.kind === 'ally' && desc.id === hero.id;
  const used = { ability: t(def.name) || abilityId, name: desc.name };
  let done = false,openingNotice=null;
  if (effect.heal !== undefined && effect.heal !== null) {
    let rolled = Math.max(0, peaceRoll(effect.heal)+bcNum(hero.attrs?.[effect.healAttr],0));
    if(effect.requiresItem)rolled=consumableHealing({talents:talentIds(State.player.progression)},rolled);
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
    else openingNotice=peaceDamageNotice(desc,entry,dmg);
    done = true;
  }
  if (!done) toast(t('combat.peace_use', used) || '', 'ok');
  Audio.play('beep');
  const started=!wantsAlly&&(desc.kind==='enemy'||desc.kind==='npc')&&startBattleAfterPeaceHit(desc,entry,openingNotice);
  if(!started)showPeaceDamageNotice(openingNotice);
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
      visibleInitiative: battle.queue.filter(id => {
        const u = battle.unit(id);
        return u && !u.dead && !u.escaped && u.observed !== false;
      }),
      me: cur ? { id: cur.id, x: Math.round(cur.x * 100) / 100, z: Math.round(cur.z * 100) / 100, ap: cur.ap } : null,
      units: battle.units.map(function (u) {
        return { id: u.id, side: u.side, x: Math.round(u.x * 100) / 100, z: Math.round(u.z * 100) / 100, hp: u.hp, facing: u.facing, pose: u.battlePose || null };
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
  /* отладка: проиграть клип текущего героя (захват анимаций в эталон) */
  playClip(name, seconds) {
    if (!battle) return false;
    const cur = battle.current();
    if (!cur || cur.kind !== 'hero') return false;
    return heroClip(cur.id, String(name), Number.isFinite(seconds) ? { seconds } : undefined) > 0;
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
  if(e.defaultPrevented)return;
  if(e.code==='Escape'&&e.repeat){e.preventDefault();return;}
  if (e.target.closest('input,select,textarea')) return;
  // Preserve keyboard navigation and native button activation in UI, not world actions.
  if((UI.isModal()||Dialogue.active)&&(e.code==='Tab'||(e.code==='Space'&&e.target.closest('button,a[href],[role=button]'))))return;
  /* F1 и клавиши переключения группы гасятся всегда: F1 — браузерная справка,
     остальные — служебные клавиши браузера и системы */
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab', 'F1'].includes(e.code)
    || SWITCH_KEYS.includes(e.code)) e.preventDefault();
  keys.add(e.code); lastInput = performance.now();
  if (battleCineActive()) {
    if ((e.code === 'Space' || e.code === 'Escape') && !e.repeat) skipBattleCritCine();
    return;
  }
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
      /* Y - отложить ход: вентиляция работает сама при входе на решётку */
      if (e.code === 'KeyY') { if (!e.repeat) delayHeroTurn(); return; }
      if(e.code==='Escape' && Battle.screen?.closeInspection?.())return;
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
    /* C — скрытность (тихий шаг), кодекс переехал на K */
    case 'KeyC': if (!UI.isModal() && !battle) setSneak(!sneaking); break;
    case 'KeyK': if (!UI.isModal()) UI.openCodex?.(); break;
    case 'KeyF': if (!UI.isModal()) api.setPhoto(!photoMode); break;
    /* O — тактический вид: сверху, привязку к герою не трогает */
    case 'KeyO': if (!UI.isModal()) tacticalView(); break;
    case 'KeyI': if (!UI.isModal()) UI.toggleInventory(); break;
    case 'KeyJ': if (!UI.isModal()) UI.toggleJournal(); break;
    case 'KeyM': if(!e.repeat) UI.toggleMap(); break;
    case 'KeyV': if (!UI.isModal()) { setIso(!isoMode); UI.syncParams(); } break;
    /* Q/E — поворот камеры по азимуту на config.camera.keyRotateDeg; автоповтор
       удержания не копится (одно нажатие — один поворот), доведение плавное */
    case 'KeyQ':
    case 'KeyE':
      if (!UI.isBlocked() && !e.repeat) {
        rotateAzimuth(e.code==='KeyQ'?CM.keyRotateDeg:-CM.keyRotateDeg);
        UI.cameraUsed();
      }
      break;
    /* Space — взаимодействие с ближайшим объектом (прежняя E; страницу не
       прокручивает preventDefault выше). Клик по объекту делает то же. */
    case 'Space': if (!e.repeat) interactNearest(); break;
  }
});
addEventListener('keyup', e => keys.delete(e.code));
let downInfo = null;
addEventListener('blur', () => {keys.clear();downInfo=null;intApi.npcHover.clear();});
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
  if (battleCineActive()) return;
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
  if (battleCineActive()) return;
  zoomByWheel(e.deltaY, e.deltaMode, e.clientX, e.clientY);
  if(e.deltaY&&!UI.isBlocked())UI.cameraUsed();
}, { capture: true, passive: false });
/* клик-движение — только левая кнопка и только коротким кликом без
   протаскивания: протаскивание любой кнопкой вращает камеру */
renderer.domElement.addEventListener('pointerdown', e => {
  intApi.npcHover.clear();
  if (!e.isPrimary || e.button !== 0) { downInfo = null; return; }
  downInfo = { x: e.clientX, y: e.clientY, t: performance.now(), shift: e.shiftKey, pointerId: e.pointerId, pointerType: e.pointerType };
});
renderer.domElement.addEventListener('pointerup', e => {
  if (!downInfo || !e.isPrimary || e.pointerId !== downInfo.pointerId) return;
  const dx = e.clientX - downInfo.x, dy = e.clientY - downInfo.y, dt = performance.now() - downInfo.t, wasShift = downInfo.shift; downInfo = null;
  if (!wasShift && e.button === 0 && dx * dx + dy * dy < 25 && dt < 350) {
    if (battleCineActive()) { skipBattleCritCine(); return; }
    handleTap(e.clientX, e.clientY,e.pointerType);
  }
});
renderer.domElement.addEventListener('pointercancel', e => {
  if (downInfo?.pointerId === e.pointerId) downInfo = null;
});
/* бой: наведение даёт прогноз по врагу (не чаще config.combat.forecastMs),
   уход курсора снимает подсветку цели, ПКМ отменяет выбранную способность */
renderer.domElement.addEventListener('pointermove', e => {
  if (!e.isPrimary || battleCineActive()) return;
  if(battle) { intApi.npcHover.clear(); battleHover(e.clientX,e.clientY); }
  else if(battleSelected?.cell){intApi.npcHover.clear();updatePeaceAreaTargeting(e.clientX,e.clientY);}
  else if(e.pointerType==='mouse'&&!e.buttons) intApi.npcHover.move(e.clientX,e.clientY);
});
renderer.domElement.addEventListener('pointerleave', e => {
  if(e.pointerType!=='touch')intApi.npcHover.clear();
  if (!battle) {if(battleSelected?.cell)updatePeaceAreaTargeting(null,null,true);return;}
  battleHoverCell = null;
  if (Battle.screen) { Battle.screen.setForecast(null); Battle.screen.setCellTip(null); }
  refreshBattleHighlights();
  battleView.hideTargeting();
});
renderer.domElement.addEventListener('contextmenu', e => {
  if (battleCineActive()) { e.preventDefault(); return; }
  /* ПКМ отменяет выбор действия — в бою и вне боя одинаково */
  if (!battle && !battleSelected) return;
  e.preventDefault();
  if(battle&&!battleResult&&!UI.isModal()){
    const unit=battleUnitAtPointer(e.clientX,e.clientY);
    if(unit&&Battle.screen?.openInspection?.(unit.id))return;
    Battle.screen?.closeInspection?.();
  }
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
  if(!UI.isBlocked())UI.cameraUsed();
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
    if (downInfo?.pointerType === 'touch') downInfo = null;
  }
  panByPixels(dx, dy);
});
const touchEnd = e => {
  if (e.type === 'touchcancel' && downInfo?.pointerType === 'touch') downInfo = null;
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
  const previousTransition = supersedeRoomTransition();
  if (busy) return;
  if (previousTransition) await previousTransition;
  while (pendingArrival) {
    const next = pendingArrival;
    const { roomId, pose } = next;
    try {
      const requestedCorpseSignature=corpseSignature(roomId);
      if (roomPlace.location !== roomId) await enterRoom(roomId);
      else if (next.demoReset || next.corpseReset || mountedCorpseSignature!==requestedCorpseSignature || (resumeVonomDeparture(currentRoom) && !World.interactives.vonom) ||
          (roomId==='loc_corridor' && next.npcRestore && (State.world?.npcRoutines?.loc_corridor?.vonom?.departing || World.vonomTransit))) {
        const updated=await reloadRoom();
        if(updated?.room){currentRoom=updated.room;mountedCorpseSignature=requestedCorpseSignature;}
        enemyNodeCache=null;
      }
      else if (currentRoom && ['loc_main', 'loc_cocoon_sector_z', 'loc_medbay', 'loc_baggage_terminal', 'loc_iron_hub', 'loc_korda_service', 'loc_cargo_warehouse', 'loc_dock_technical', 'loc_security_post'].includes(roomId) &&
          npcsSignature(currentRoom, projectArrivalNPCs(currentRoom, State.flags, !!State.started, State.world?.arrivalSecurity)) !== roomNPCSignature) {
        const updated = await reloadRoom();
        if (updated?.room) {currentRoom=updated.room;mountedCorpseSignature=requestedCorpseSignature;}
      }
      if (pendingArrival !== next) continue;
      if (roomPlace.location !== roomId) throw new Error('Room unavailable: ' + roomId);
      if(next.npcRestore)World.resetNpcRoutines?.(State.flags);
      if (pose && World.nav.locationAt(pose.x, pose.z) === roomId) {
        const point = World.nav.resolve(roomPlace, { x: pose.x, z: pose.z });
        placeHero({ ...roomPlace, ...point, facing: pose.facing },{restore:true});
      } else {
        placeHero(roomPlace,{restore:true});
        if (pose) toast(t('toast.load_room_missing'), 'warn');
      }
    } catch (error) {
      if (pendingArrival !== next) continue;
      console.warn('[save]', error);
      if(next.npcRestore)World.resetNpcRoutines?.(State.flags);
      placeHero(roomPlace,{restore:true});
      toast(t('toast.load_room_missing'), 'warn');
    } finally {
      if (pendingArrival === next) pendingArrival = null;
    }
  }
}
let demoLoadedOnce=false;
Bus.on('loaded', (_, restore) => {
  alarmT = sirenAcc = 0;
  sirenHi = false;
  Audio.stopTransients();
  clearFloorPickupVisuals();
  const demoNew=Save.isDemo?.()&&!restore;
  const demoReset=demoNew&&demoLoadedOnce;
  initialActorGate.begin(!!coldTitleStartup&&!restore&&!demoNew&&State.player.location==='loc_main'&&UI.initialActorsPhase()==='ready');
  initialRestoreGate.begin(!!coldTitleStartup&&!!restore&&!Save.isDemo?.()&&State.player.location==='loc_main'&&UI.initialActorsPhase()==='ready');
  const corpseReset=!!battle||battleDefeated.size>0;
  if (battle) exitBattle({capture:false});
  else for(const m of party)if(m.ctl.combatOn||(m.ctl.motionState==='floorPickup'&&m.ctl.motionToken!=null))m.ctl.reset();
  battleDefeated.clear();enemyNodeCache=null;
  if(demoNew){resetDefeatedEnemies();demoLoadedOnce=true;enemyNodeCache=null;}
  lastLocation = null; intApi.cancelSeatSession(); stopMoving(); Codex.refresh();
  /* восстановление мира по сохранению: диалог не висит, зоны заново
     регистрируются. Закрываем только свой экран: чужой разговор ведёт его
     окно (намерение talkEnd ушло бы ведущему и закрыло его разговор) */
  Dialogue._endLocal();
  for (const tag in cooldowns) delete cooldowns[tag];
  restoreLocation({... (restore || (demoNew ? {roomId:State.player.location,pose:null,demoReset} : {roomId:startingPlace.location,pose:startingPlace})),npcRestore:true,corpseReset});
  /* загрузка/новая игра: ОД мира полные, HP целей и кулдауны прошлой сессии
     не переносятся, выбор действия снят — панель перерисовывается под героя */
  peaceAp = BP_AP_MAX;
  peaceApStamp = 0;
  peaceHp.clear();
  arrivalOpeningFeedback=null;arrivalOpeningArea=null;clearPeaceAreaTargeting();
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
  else syncBattleItems();
});
/* При следующей синхронизации боя writeBackHeroHp прочитает HP этого же
   юнита. Аптечка из рюкзака должна действовать и на него. */
Bus.on('item:heal', (hp,detail) => {
  const id=detail?.memberId||Items.activeMemberId();
  if (!battle) {
    party?.find(member => member.id === id)?.ctl?.act?.('use', { itemId: detail?.id });
    return;
  }
  if (battleResult) return;
  const next=healMemberInBattle(battle,id,detail?.delta,hp,detail);
  if(next===null)return;
  heroClip(id, 'use', { itemId: detail?.id });
  const progress=Items.member(id);if(progress)progress.hp=next;
  syncBattleItems();Core.touch();refreshBattle();
});
/* Смена снаряжения: Items.equip (src/core.js) шлёт 'gear', и боевые юниты
   получают новое оружие и броню сразу — слот атаки, дальность и прогноз
   пересчитываются, панель перерисовывается. Вне боя та же смена меняет
   слот атаки и дальность мирной панели (refreshPeacePanel). Броня в слоте
   body меняет и облик героя (src/data.js → LOOKS): био-костюм — модель
   soltrans, прочая броня — базовый облик; надет тот же облик — модель не
   пересоздаётся (player.lookId). */
// Attribute purchases in the live inventory update the same battle actor, not just the save profile.
Bus.on('progress:attr',({id,attr,value})=>{
  if(!battle){refreshPeacePanel();return;}
  const unit=battle.unit(id);if(!unit||unit.kind!=='hero')return;
  const p=Items.member(id);
  if(p){
    const equipment=computeEquipment(Items.gearOf(id)||{},p.attrs||{},p.level,COMBAT_DATA.hero);
    unit.attrs={...equipment.attrs};
    unit.maxHp=Number.isFinite(p.hpMax)?p.hpMax:equipment.hpMax;
    unit.hp=Math.max(0,Math.min(unit.maxHp,Number.isFinite(p.hp)?p.hp:unit.hp));
    refreshBattleLoadout(id);
  } else {
    unit.attrs[attr]=value;
  }
  refreshBattle();
});
Bus.on('gear', (gear,memberId) => {
  const id=memberId||Items.activeMemberId();
  applyPartyMemberLook(id);
  if (!battle) { refreshPeacePanel(); return; }
  refreshBattleLoadout(id);
  if(battle.current()?.id===id)battleSelected=null;
  refreshBattle();
});

/* ── API для UI ── */
function inventoryContext(){
  return inventoryContextFor(battle,Items.activeMemberId(),{busy:battleBusy,result:!!battleResult,cinematic:battleCineActive()});
}
const api = {
  arrivalMode:()=>arrivalMode(location.href),
  playArrival:(mode,overlay)=>playArrival({mode,overlay,renderer,audio:Audio}),
  inventoryContext, dropInventoryItem,
  params, CONFIG, World, Core, Codex, LOCATIONS, SECTORS, HEROES, PROPS,
  get player() { return player; }, get camera() { return camera; }, get photo() { return photoMode; },
  /* состав группы наружу — только чтение: кто в группе и кто активный. Меняет
     активного игрок клавишами config.party.switchKeys, не интерфейс */
  get party() { const g=localPartyState();return (party||[]).map(m=>({id:m.id,name:CHARACTERS[m.id]?.name||m.id,active:m.ctl===player,roomId:g?.participants[m.id]?.roomId||State.player.location,groupId:g?.groups.find(x=>x.members.includes(m.id))?.id||null})); },
  switchPartyMember(id){return switchMember((party||[]).findIndex(m=>m.id===id));},
  movePartyMember(source,target=null){
    const g=localPartyState();if(!g||battle||pendingArrival||State.dialogue||photoMode||worldFrozen||mapTravelBusy)return false;
    capturePartyScene();
    const old=State.player.partyGroups,next=movePartyMember(old,source,target,State.player.location);
    if(next===old)return false;
    State.player.partyGroups=next;PartyInformation.transition(old,next);
    stopMoving();Bus.emit('knowledge',{scope:true});Core.touch();return true;
  },
  splitParty(ids){
    const g=localPartyState();if(!g||battle||pendingArrival||State.dialogue||photoMode||worldFrozen||mapTravelBusy)return false;
    capturePartyScene();const old=State.player.partyGroups;
    if(!Array.isArray(ids)||ids.some(id=>!partyFollowers(old,old.activeMember,partyIds()).concat(old.activeMember).includes(id)))return false;
    const next=splitGroup(old,ids);
    if(next===old)return false;State.player.partyGroups=next;PartyInformation.transition(old,next);stopMoving();Core.touch();return true;
  },
  joinParty(a,b){
    const g=localPartyState();if(!g||battle||pendingArrival||State.dialogue||photoMode||worldFrozen||mapTravelBusy)return false;
    capturePartyScene();const old=State.player.partyGroups;
    if(a!==old.activeMember)return false;
    const p=old.participants[a],ids=Array.isArray(b)?b:[b];let next=old;
    if(!p||!ids.length)return false;
    for(const id of ids){
      const q=old.participants[id];
      if(!q||p.roomId!==State.player.location||q.roomId!==p.roomId||Math.hypot(p.x-q.x,p.z-q.z)>3)return false;
      next=joinGroups(next,a,id);
    }
    if(next===old)return false;
    State.player.partyGroups=next;PartyInformation.transition(old,next);Bus.emit('knowledge',{scope:true});Core.touch();return true;
  },
  /* привязка камеры к герою — наружу только чтение: ставит её WASD/F1, а не UI */
  get camBound() { return camBound; },
  controls, renderer, scene, isTouch: matchMedia('(pointer:coarse)').matches,
  // Custom graphics controls may override individual levels without changing saves.
  get renderEffects() { return camApi.renderEffects; },
  setRenderEffects: camApi.setRenderEffects,
  setParam(k, v) {
    if (k === 'fastEnemyTurns' || k === 'fastEnemyMode') return setEnemyRatePreference(v);
    params[k] = v;
    if (k === 'profile') applyProfile();
    if (k === 'vol') Audio.volume(v);
    if (k === 'hue') document.documentElement.style.setProperty('--mira', v);
    if (k === 'grain') applyPostfx();      /* зерно теперь в кадре рендера, не CSS-слоем */
    if (k === 'map') document.getElementById('minimapWrap').style.display = v ? '' : 'none';
    if (k === 'iso') setIso(v);
    if (k === 'perfHud') setPerfHudEnabled(!!v);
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
  /* строй: выбор узора (config.party.formations), спутники встают по нему */
  formation(id) {
    if (typeof id === 'string' && id) partyFormation = id;
    snapCompanions();
    return partyFormation;
  },
  get formations() { return Array.isArray(PT.formations) ? PT.formations.slice() : ['fan']; },
  get currentFormation() { return partyFormation; },
  setHero(id) { if (!HEROES[id]) return; Game.setHero(id); Codex.refresh(); },
  setNight(on) { State.world.night = on; log('SYS', t(on ? 'log.night_on' : 'log.night_off')); Core.touch(); },
  startAlarm() { if (alarmT > 0) return; alarmT = 6; sirenAcc = 0; Bus.emit('status', 'alarm'); toast(t('toast.alarm'), 'warn'); },
  canMapTravel() {
    return State.started&&gameHost().mode==='local'&&!battle&&!State.dialogue&&!photoMode&&!worldFrozen&&!pendingArrival&&!mapTravelBusy&&alarmT<=0;
  },
  async mapTravel(to) {
    if(!api.canMapTravel()||!UI.isMapOpen())return false;
    mapTravelBusy=true;
    try {
      const world=await loadWorld();
      if(!UI.isMapOpen()||battle||State.dialogue||photoMode||worldFrozen||pendingArrival||alarmT>0||gameHost().mode!=='local')return false;
      const route=campaignMapRoute({world,map:StationMap.sync(),player:State.player,flags:State.flags,to});
      if(!route?.length)return false;
      const last=route.at(-1);
      stopMoving();worldFrozen=true;
      try {
        const result=await enterRoom({roomId:to,spawn:last.spawn});
        if(!result||State.player.location!==to)return false;
        Save.auto();
      }finally{worldFrozen=false;}
      // Room entry and its autosave are committed; keep the map cover up
      // until the destination has actually passed the normal compositor.
      const presented=await mapTravelFrame.wait(to);
      if(presented!=='rendered'&&presented!=='hidden'&&presented!=='pagehide')console.warn('[station map first frame]',presented);
      return true;
    }catch(error){console.warn('[station map travel]',error);return false;}
    finally{mapTravelBusy=false;}
  },
  teleportHome() { if (!pendingArrival) placeHero(startingPlace); },
  audioToggle() { return Audio.toggle(); },
  get audioOn() { return Audio.enabled; },
  exportSave() { const b = new Blob([Save.exportJSON()], { type: 'application/json' }); const a = document.createElement('a');
    a.download = 'r7_save.json'; a.href = URL.createObjectURL(b); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast(t('toast.exported'), 'ok'); },
  /* ── бой: то, что нажимает экран src/ui2/combat.js ── */
  get battle() { return Battle.state; },
  combatSlot(index) { useBattleSlot(index); },
  skillbarMove(from, to) { return moveSkillbarOrder(from, to); },
  skillbarReset() { return resetSkillbarOrder(); },
  skillbarEdit(active) {
    if (battle) {
      const cur=battle.current();
      if (!cur||cur.kind!=='hero'||cur.dead||cur.downed||battleBusy||battleResult||battleCineActive()) return false;
      if (active) battleSelected=null;
      refreshBattle();
      return true;
    }
    if (active) battleSelected = null;
    refreshPeacePanel();
    return true;
  },
  combatEndTurn() { endHeroTurn(); },
  combatDelayTurn() { delayHeroTurn(); },
  combatFlee() { return fleeBattle(); },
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
setDroneMutationGuard(()=>!battle);
setGroundMutationGuard((action,detail)=>{
  if(battle||!detail||!currentRoom||detail.roomId!==currentRoom.id)return false;
  const owner=action==='drop'?(presentMembers().find(m=>m.id===detail.memberId)?.ctl):player;
  const pos=owner?.root?.position;
  return !!pos&&Math.hypot(pos.x-detail.x,pos.z-detail.z)<=Math.max(2,CONFIG.movement.interactRadius||2);
});
setPartyActionGuard((id,action)=>{if(!battle)return !localPartyState()||presentMembers().some(m=>m.id===id);if(action==='choose'||action==='weaponEquip')return false;const c=battle.current();return !battleBusy&&!battleResult&&!battleCineActive()&&c?.kind==='hero'&&!c.dead&&!c.downed&&c.id===id;});
setPartyBattleItemUseHandler((id,ctx,memberId)=>{
  if(!battle)return null;
  const def=abilityDefOf(id,battle.unit(memberId),COMBAT_DATA);
  if(!def||def.effect?.requiresItem!==id||!['self','ally'].includes(def.target))return null;
  const result=battle.useAbility(memberId,id,memberId);
  if(!result.ok){reportBattleError(result);return result;}
  if(result.consumableSpent!==false)Items.remove(id,1);
  heroClip(memberId, 'use', { itemId: id });
  syncBattleItems();writeBackHeroHp();afterHeroAction();
  return result;
});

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
   window.__PERF__.snapshot() — снимок значений из консоли.
   window.__PERF__.report() — последнее окно и скользящая сводка при включённой статистике. */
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

/* Последнее завершённое окно сохраняет штатные счётчики renderer.info.
   report() — до 300 последних отрисованных кадров текущей серии. */
const perfHud = createFrameStats();
let perfDetails = null;
PERF.report = () => perfHud.enabled
  ? { lastWindow:perfDetails && { ...perfDetails }, rolling:perfHud.report() } : null;
PERF.capture = () => perfHud.capture();
if (DEV) {
  PERF.renderEffects = () => ({
    profile:renderProfile(), ...camApi.renderEffects,
    counter:camApi.counterStudy,
    programs:renderer.info.programs.filter(p=>p.name?.startsWith('R7')).map(p=>p.name),
    softShadowPrograms:renderer.info.programs.filter(p=>p.cacheKey.includes('"angularRadius"')).length,
    coatingPrograms:renderer.info.programs.filter(p=>p.cacheKey.includes('"coating"')).length,
    failures:renderer.info.programs.filter(p=>p.diagnostics?.runnable===false)
      .map(p=>[p.name,p.diagnostics.programLog,p.diagnostics.fragmentShader.log]),
    beams:World.deckReflection?.field?.volumes.length ?? 0
  });
}

function drawPerfDetails(frames) {
  const sample = perfHud.report(frames);
  if (!sample) return;
  perfDetails = { ...sample, ...PERF.snapshot(), rendererFrames:frames, dpr:renderer.getPixelRatio() };
  UI.drawPerf(perfDetails);
}

function setPerfHudEnabled(on) {
  const next = !!on;
  if (next !== perfHud.enabled) {
    perfDetails = null;
    if (next) perfHud.enable(renderer);
    else perfHud.disable();
  }
  UI.setPerfVisible(next);
  if (next) UI.drawPerf(perfDetails || {gpuStatus:'pending',profile:renderProfile()});
}

renderer.domElement.addEventListener('webglcontextlost', () => {
  if (!perfHud.enabled) return;
  perfHud.lost();
  perfDetails = null;
  UI.drawPerf({gpuStatus:'lost',profile:renderProfile()});
}, false);
renderer.domElement.addEventListener('webglcontextrestored', () => {
  if (perfHud.enabled) perfHud.enable(renderer);
}, false);

/* now — время кадра в мс (его получает loop). Первый кадр интервала не имеет и
   только задаёт точку отсчёта. */
function perfTick(now) {
  const ms = perfLast ? now - perfLast : 0;
  perfLast = now;
  if (ms <= 0) return;
  if (perfHud.enabled) perfHud.finish(ms);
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
  const completed = perfFrames;
  perfWin = 0; perfFrames = 0; perfCalls = 0; perfTri = 0;
  if (perfHud.enabled) drawPerfDetails(completed);
}

/* ── цикл ── */
function interactNearest() {
  computeNearest();
  if (nearestTag) interact(nearestTag);
}

// One reusable spoken-line caption, not a quest dialogue. No renderer, timer or scene geometry added.
let ambientLabel=null, ambientText=null;
const ambientPos=new THREE.Vector3();
const placeAmbientCaption=createAmbientCaptionPlacement(THREE);
function updateAmbientCaption() {
  const cue=!worldFrozen&&!pendingArrival&&!battle&&!State.dialogue&&!UI.isBlocked()?World.ambientCaption?.():null;
  if(!cue){if(ambientLabel)ambientLabel.hidden=true;return;}
  cue.node.getWorldPosition(ambientPos);ambientPos.y+=2.05;ambientPos.project(camera);
  if(Math.abs(ambientPos.x)>1||Math.abs(ambientPos.y)>1||Math.abs(ambientPos.z)>1){if(ambientLabel)ambientLabel.hidden=true;return;}
  if(!ambientLabel){ambientLabel=document.createElement('div');ambientLabel.className='npc-ambient-caption';ambientLabel.setAttribute('aria-hidden','true');document.body.appendChild(ambientLabel);}
  const label=t(cue.text);
  if(ambientText!==label){ambientLabel.textContent=label;ambientText=label;}
  ambientLabel.hidden=false;
  const x=(ambientPos.x+1)*innerWidth*.5,y=(1-ambientPos.y)*innerHeight*.5;
  if(!placeAmbientCaption(ambientLabel,{text:label,scene,camera,worldKey:World.interactives,roomId:currentRoom?.id,anchor:{x,y},w:innerWidth,h:innerHeight})){
    ambientLabel.style.left=Math.max(Math.min(160,innerWidth/2),Math.min(innerWidth-Math.min(160,innerWidth/2),x))+'px';
    ambientLabel.style.top=Math.max(45,y)+'px';
  }
}
let T = 0, lastFrame = 0, frameNo = 0, fpsAcc = 0, fpsFrames = 0, fps = 0;
let framePeriod = 0, nextFrame = 0;
const DEBUG_FRAMES = (() => { try { const n = new URLSearchParams(location.search).get('frames'); return n ? Math.max(1, parseInt(n, 10)) : 0; } catch (e) { return 0; } })();
let __dbgFrames = 0;
const titleFrameGate=createTitleFrameGate();

function loop(now = performance.now()) {
  const traceBegin=modelLoadTrace && performance.now();
  if (GRAB && frameNo === 12) grabFrame();
  if (DEBUG_FRAMES && ++__dbgFrames >= DEBUG_FRAMES) { window.__ECHO_FRAMES_DONE__ = true; return; }
  requestAnimationFrame(loop);
  const titleFrame=titleFrameGate(UI.isTitleOpen(),GRAB);
  if(titleFrame==='suspend'||titleFrame==='skip'){
    // Do not build/submit an invisible frame or accumulate a gameplay time debt.
    lastFrame=now;nextFrame=now;
    if(titleFrame==='suspend'){fpsAcc=fpsFrames=0;}
    return;
  }
  if(titleFrame==='resume'){
    // Start one fresh timing window; title dwell is neither a dropped game
    // frame nor elapsed animation/combat time.
    lastFrame=now;nextFrame=now;
    fpsAcc=fpsFrames=0;
    perfLast=perfWin=perfFrames=perfCalls=perfTri=0;
    if(perfHud.enabled)perfHud.enable(renderer);
    perfDetails=null;
  }
  const period = params.fps > 0 ? 1000 / params.fps : 0;
  if (period !== framePeriod) {
    framePeriod = period;
    nextFrame = lastFrame + period;
  }
  if (period) {
    // Округляем только при сравнении: 16,6 и 16,7 мс попадают в один такт.
    // Сроки не дрейфуют, а после пропуска целого периода долг сбрасывается.
    if (Math.round(now - nextFrame) < 0) return;
    nextFrame = (now - nextFrame >= period ? now : nextFrame) + period;
  }
  const sample = perfHud.enabled ? perfHud : null;
  if (sample && sample.begin(currentRoom?.id, renderProfile(), renderer.domElement.width,
      renderer.domElement.height, camera.isOrthographicCamera ? 'ortho' : 'perspective',
      params.fps, World.updateCutaway)) {
    // Первое окно после входа, смены профиля, размера или камеры не смешивает серии.
    perfLast = perfWin = perfFrames = perfCalls = perfTri = 0;
    if (perfDetails) UI.drawPerf({gpuStatus:'pending'});
    perfDetails = null;
  }
  const dt = Math.min((now - lastFrame) / 1000, .05); lastFrame = now; T += dt;
  fpsAcc += dt; fpsFrames++; if (fpsAcc >= .5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  if (!worldFrozen && !pendingArrival) {
    const cineSlow = battleCineActive() && battleCine.phase === 'flight';
    const animDt = cineSlow ? dt * bcNum(critShotCfg().slowMo, 0.35) : dt;
    updateMovement(dt);
    /* в бою активный герой едет узлом к клетке (battleView.updateNodes): темп его
       бега считается по скорости узла, а не по ходьбе по клику */
    const heroBattleSpeed = battleView.heroSpeed(player);
    player.update(animDt, {
      t: T,
      speed: heroBattleSpeed === null ? currentSpeed : heroBattleSpeed,
      state: heroBattleSpeed > 0 ? 'run' : moveState,
      anim: params.anim
    });
    /* спутники: шаг за активным и своя анимация на тот же кадр */
    updateParty(animDt);
    for(const [i,m] of presentMembers().entries())animateDroneVisual(m.ctl?.root,T,i);
    /* бой: начало по восприятию врага (пока боя нет) */
    updateBattle(dt);
    /* модели врагов едут к своим клеткам плавно (lerp по dt) */
    battleView.updateNodes(animDt);
    /* эффекты выстрела: сроки трассера, вспышки и искр идут по dt */
    battleView.updateFx(animDt);
    /* трупы врагов-персонажей: узел оседает на пол по ходу клипа смерти (dt) */
    battleView.updateDying(animDt);
    if (coopTick) coopTick(dt);
    for (const k in cooldowns) if (cooldowns[k] > 0) cooldowns[k] -= dt;
    if (alarmT > 0) { alarmT -= dt; sirenAcc += dt;
      if (sirenAcc > .45) { sirenAcc = 0; sirenHi = !sirenHi; Audio.tone(sirenHi ? 660 : 520, .4, .07, 'square'); }
      if (alarmT <= 0) { Bus.emit('status', 'online'); toast(t('toast.alarm_off'), 'ok'); } }
    // A staging HUD blocks player input, not the evacuation/deployment scene.
    const arrivalDeploying=currentRoom?.id==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved&&['evacuating','deploying'].includes(State.world?.arrivalSecurity?.stage);
    World.update(dt, {
      paused: !State.started || !!State.dialogue || !!battle || !!coopTick || (UI.isBlocked() && !(arrivalDeploying && !UI.isModal() && !photoMode)),
      target: intApi.pendingInteraction(), queueInputIdle:intApi.arrivalQueueInputIdle(),
      listener: player.root.position, flags: State.flags, blockedBetween: segmentHitsWall,
      positions: presentMembers().map(member => member.ctl.root.position),
      arrivalAlarm:currentRoom?.id==='loc_main'?State.world?.arrivalSecurity:null,
      arrivalBattleActive:!!battle&&battleRoomId==='loc_main'&&!!State.world?.arrivalSecurity&&!State.flags.f_arrival_security_resolved,
      arrivalResolved:!!State.flags.f_arrival_security_resolved,
      arrivalNow:performance.now(),
      arrivalAlarmStartedAt:State.world?.arrivalSecurity===arrivalIntroAlarm?arrivalIntroAt:undefined,
      arrivalEvacuationPaused:!!State.dialogue||UI.isModal()||photoMode,
      arrivalTiming:DEV,
      onArrivalDeploySound:alarm=>arrivalSignal(alarm,'deploying'),
      onArrivalSecurityStage:(stage,timing)=>{
        const alarm=State.world?.arrivalSecurity;
        if(!alarm||currentRoom?.id!=='loc_main')return;
        if(stage==='combat')markArrivalTiming('deploy-ready',timing);
        arrivalSignal(alarm,stage);
        commitArrivalSecurityStage(alarm,stage,()=>{
          if(arrivalIntroMounted===alarm){
            roomNPCSignature=npcsSignature(currentRoom,projectArrivalNPCs(currentRoom,State.flags,!!State.started,alarm));
          }
        },()=>{
          // updateBattle already ran earlier this rendered frame. Starting in
          // the deployment-complete callback avoids waiting for another GPU frame.
          if(!arrivalHudPending(currentRoom?.id,State.flags,battle)||!State.started||
             !player.ready||photoMode||UI.isModal()||State.dialogue||coopTick)return false;
          if(arrivalIntroMounted!==alarm)return false;
          return startBattle(currentRoom,{openingDamage:alarm.openingDamage});
        });
      },
      onQueueFact: id=>{if(gameHost().mode==='local'&&Facts.set(id,true)&&State.started)Save.auto();},
      onQueueHandoff: point=>intApi.beginArrivalQueueHandoff(point),
      onQueueReturn: point=>{if(gameHost().mode==='local'&&currentRoom?.id==='loc_main')intApi.routeTo(new THREE.Vector3(point.x,player.root.position.y,point.z),false);},
      onQueueHandoff: point=>intApi.beginArrivalQueueHandoff(point)
    });
    bloomPass.strength = params.bloom;
    scene.fog.density = params.fog;
  }
  /* боевая панель вне боя: видна всегда после загрузки мира, ОД и кулдауны
     способностей идут по dt (в бою экраном владеет refreshBattle). Вне
     worldFrozen: панель гаснет и в фоторежиме с заморозкой мира */
  updatePeace(dt);
  if (sample) sample.sceneStart();
  computeNearest();
  updateCamera(dt);
  intApi.npcHover.refresh();
  syncBattleCineState();
  const interval = frameNo++ % gfx.every === 0;
  const deck = World.deckReflection;
  const deckParty = deck && presentMembers();
  if (deck && renderer.shadowMap.enabled) {
    if (deck.shadowDirty || deck.shadowDue(now, deckParty, interval)) {
      renderer.shadowMap.needsUpdate = true;
      deck.shadowDirty = false;
    }
  } else if (interval) renderer.shadowMap.needsUpdate = true;
  /* зерно постобработки живёт по времени кадра: шум пересобирается каждый кадр */
  gradeU.time.value = T;
  renderer.info.reset();          /* свой сброс: info.render считает кадр целиком */
  if (sample) sample.submitStart();
  try {
    withDeckMatrices(deck && scene, matricesReady => {
      deck?.update(renderer, camera, renderProfile(), deckParty, now, matricesReady);
      if (sample) sample.afterDeck(renderer.info.render, !!deck);
      if (startupDeck) {
        if (startupDeck === deck && deck.field) camApi.warmStartShaders('scene');
        startupDeck = null;
      }
      if (sample) sample.composerStart(renderer.info.render);
      const traceRender=modelLoadTrace && performance.now();
      composer.render();
      modelLoadTrace?.afterFrame(scene,{roomId:currentRoom?.id,started:State.started,group:World.roomRenderGroup,
        beginMs:traceBegin,renderMs:traceRender});
    });
  } finally {
    if (sample) sample.submitEnd(renderer.info.render);
  }
  // The UI location follows the submitted scene, not an earlier logical location bus event.
  UI.presentRoomFrame(currentRoom?.id,State.player.location,!!currentRoom&&World.roomRenderGroup?.parent===scene&&!pendingArrival&&!worldFrozen&&State.started&&player.ready);
  if(mapTravelFrame.pending && currentRoom?.id===State.player.location && !pendingArrival && !worldFrozen && State.started)mapTravelFrame.submit(currentRoom.id);
  if(coldTitleStartup){
    const baseReady=!!currentRoom&&!pendingArrival&&!worldFrozen&&player.ready&&State.started;
    const gate=initialActorGate.afterFrame({phase:UI.initialActorsPhase(),roomId:currentRoom?.id,baseReady,
      controllers:initialActorGate.active?initialArrivalControllers(player,World.interactives):null});
    if(gate.total)UI.initialActorsProgress(gate.resolved,gate.total);
    if(gate.ready&&(gate.expired||gate.failed?.length))console.warn('[initial Arrival models] rendering with unfinished or failed assets',gate.states);
    const restoreGate=initialRestoreGate.afterFrame({phase:UI.initialActorsPhase(),roomId:currentRoom?.id,baseReady:gate.ready,
      group:World.roomRenderGroup,collect:()=>World.initialPresentationRecords(camera,player)});
    if(restoreGate.total)UI.initialActorsProgress(restoreGate.resolved,restoreGate.total,'boot.cold_world');
    if(restoreGate.ready&&(restoreGate.expired||restoreGate.failed?.length))
      console.warn('[initial Arrival restore assets] rendering with unfinished or failed assets',restoreGate.states);
    UI.initialGameFrameReady(gate.ready&&restoreGate.ready);
  }
  // Project world HP using the same camera matrices as the frame just drawn.
  // Before updateCamera/composer.render the first battle frame used stale view matrices.
  if (!worldFrozen && !pendingArrival) battleView.updateBars(dt);
  updateAmbientCaption();
  updateFocusRing();
  updateMarker();
  try {
    UI.tick(dt, { fps, speed: currentSpeed, moveState, sprinting, nearest: nearestTag, camera, controls, params, world: World, player, party:presentMembers() });
  } catch (e) {
    if (!window.__uiTickErr) { window.__uiTickErr = true; console.error('[ui.tick] отключён до перезагрузки:', e); }
  }
  perfTick(now); // время JS до конца UI.tick, без отрисовки самого счётчика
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
    refreshUnresolvedGlbs();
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
setPerfHudEnabled(!!params.perfHud);
// Collect existing frame counters without changing the stored HUD preference.
if (DEV && new URLSearchParams(location.search).has('renderStats') && !perfHud.enabled) perfHud.enable(renderer);

/* Отладочные точки доступны и во время подготовки первого кадра. */
window.__BATTLE__ = Battle;
window.__SCENE__ = scene;
window.__WORLD__ = World;
window.__CAMERA__ = camera;

if (startupDeck) {
  camApi.warmStartShaders('postfx');
  let timer;
  try {
    await Promise.race([
      Promise.all([startupDeck.ready, firstHero]),
      new Promise(resolve => { timer = setTimeout(resolve, CONFIG.graphics.startupWaitMs); })
    ]);
  } finally {
    clearTimeout(timer);
  }
  /* Поле нужно уже первому update костюмов. Отражение рисует только loop. */
  if (startupDeck === World.deckReflection) startupDeck.prepareField();
  heroLoaded = null;
  if (bootMessage) UI.bootDone(bootMessage);
}

  /* ?play=1 — отладочный запуск сразу в игру: входной диалог акта на нём не
     открывается, иначе он вешает управление (сам диалог остаётся в данных).
     Ждём готовности героя, а не таймер: секунды не связаны с загрузкой модели,
     и старт по setTimeout мог уйти до сборки. Готовность — player.ready
     (его ставит loadFBXCharacter в src/world/player.js) и колбэк onReady
     при createPlayer выше: уже готов — старт сразу, нет — флаг ждёт onReady. */
  function playWhenReady() {
    if (State.started) return;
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
      UI.startNew(1,{intro:false});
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
// Before placement, use the spawn, never the unpositioned controller at 0,0.
// From here on, follow switches of the active member and save restores.
modelView.origin = () => player?.root.position;
modelView.warm = object => !startupDeck && camApi.warmStartShaders('character',object);
loop();
UI.initialSceneReady();

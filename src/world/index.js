/* ══════════════════════════════════════════════════════════════════════════
   src/world/index.js · рендер мира и общий World движка.
   Собирает комнату из данных: loadWorld → getRoom → getPalette → buildRoom.
   Готовую группу кладёт в сцену и заполняет World тем, что движок ждёт от
   мира: полы для луча, интерактивные объекты, коллайдеры стен и твёрдых
   объектов с типом, узлы и прямоугольники помещений для карты.
   Комната в кадре одна, но не постоянная: enterRoom() разбирает текущую,
   дочитывает модуль комнаты назначения (./loader.js: loadModule) и собирает
   соседнюю — переход берётся из world.links через ./transitions.js. Куда
   встать герою после прибытия решает движок: он передаёт колбэк onEnterRoom
   в mountWorldNew(). Чтение модуля асинхронно, поэтому mountWorldNew() и
   enterRoom() возвращают обещание, а текущая комната снимается только после
   того, как новая собрана: кадр не пустует.
   В памяти только прочитанные модули: модуль комнаты в кадре и модули, в
   которых стоят двери назначения её переходов (ensureExits). Прочие файлы
   станции не читаются вовсе, а смена комнаты освобождает ресурсы прежней.
   Свет комнаты — только setupLighting3 (./lighting3.js): после сборки прочие
   источники света в сцене снимаются, ламп в кадре нет.
   Стартовая комната — ?room=<id>: если такая комната есть в assets/data/room.json,
   собирается она, иначе loc_main.
   Ни чисел, ни материалов, ни геометрии: всё берётся из ./loader.js и
   ./builder.js, которые читают assets/data.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import CONFIG from '../../assets/data/config.json' with { type: 'json' };
import LIGHTING from '../../assets/data/lighting.json' with { type: 'json' };
import { LOCATIONS, CORRIDORS } from '../data.js';
import {
  loadWorld, getRoom, getPalette, getSpawn, getExits, deckY,
  ensureRoom, ensureExits, loadedModules, onRoomsChange
} from './loader.js';
import { disposeModel,criticalPanelTextureRecords } from './fabrics/materials.js';
import { collectInitialRoomPresentationRecords } from './initial-room-presentation.js';
import { buildRoom } from './builder.js';
import { loadModel } from './fabrics/model.js';
import { linkedSignage, bindDoorSign } from './wayfinding.js';
import { buildGrid, findPath } from './nav.js';
import { createNpcRoutines } from './npc-routines.js';
import { createArrivalStaging } from './arrival-staging.js';
import { createArrivalQueue } from './arrival-queue.js';
import {createArrivalSecurityScene,activateArrivalSecurityActors} from './arrival-security-scene.js';
import { createNpcRoomMemory } from './npc-room-memory.js';
import { setupLighting3 } from './lighting3.js';
import { createDeckReflection, loadR7Slice, mountR7Slice } from './environment.js';
import { fitArrivalHall } from './fabrics/props.js';
import { setCharacterDeck } from './player.js';
import { setupTransitions } from './transitions.js';
import { keyOf } from './contracts.js';

/* ── World: общий объект движка и рендера ─────────────────────────────────
   Актуальное содержимое кладёт fillWorld() при каждой сборке комнаты.
   nodes/rects — узлы схемы из assets/data/room.json: по ним рисуются карта
   сектора и миникарта (ui2), к сборке комнаты они не привязаны. Комнаты
   приходят по мере чтения модулей, поэтому таблицы собираются заново на
   каждую загрузку (onRoomsChange), а сами объекты NODES/RECTS живут те же —
   читатели (ui2) держат на них ссылки. */
const NODES = {};
const RECTS = {};
const rect = n => ({ x0: n.x - n.w / 2, x1: n.x + n.w / 2, z0: n.z - n.d / 2, z1: n.z + n.d / 2 });
function syncNodes() {
  for (const l of Object.values(LOCATIONS)) NODES[l.id] = { id: l.id, kind: 'room', ...l.rect, h: l.h, sector: l.sector, data: l };
  for (const c of CORRIDORS) NODES[c.id] = { id: c.id, kind: 'corr', ...c, sector: null, data: c };
  for (const id in NODES) RECTS[id] = rect(NODES[id]);
}
syncNodes();
onRoomsChange(syncNodes);

export const World = {
  nodes: NODES, rects: RECTS,
  colliders: [], floors: [], interactiveRoots: [], interactives: {},
  /* выходы комнаты с переходом (дверь/лифт/шлюз) и радиус взаимодействия:
     нужны бою, чтобы покинуть локацию кликом по объекту */
  exits: {}, exitRadius: 0,
  doors: {}, doorList: [], nav: null, updateCutaway: null,
  get roomRenderGroup(){return session.built?.group||null;},
  initialPresentationRecords(camera,hero){
    const point=new THREE.Vector3();
    return collectInitialRoomPresentationRecords(session.built?.group,{
      panelRecords:criticalPanelTextureRecords,hero,
      visiblePoint:node=>{
        if(!camera)return false;
        node.getWorldPosition(point).project(camera);
        return Math.abs(point.x)<=1&&Math.abs(point.y)<=1&&Math.abs(point.z)<=1;
      }
    });
  }
};

/* комната нового рендера: id из assets/data/room.json. Стартовая комната —
   ?room=<id>, если такая есть в данных; иначе эта. */
const MAIN_ROOM = 'loc_main';

/* id стартовой комнаты: ?room= из URL, если комната есть в данных, иначе
   loc_main. Модуль комнаты может быть ещё не прочитан — его читает ensureRoom:
   на старте это единственная загрузка, остальные модули ждут своего перехода. */
async function startRoomId() {
  let requested = null;
  try { requested = new URLSearchParams(location.search).get('room'); } catch (e) { requested = null; }
  const room = await ensureRoom(requested);
  if (room && typeof room.id === 'string' && room.id !== '') return room.id;
  const main = await ensureRoom(MAIN_ROOM);
  if (!main) throw new Error('[world/index] в данных мира нет комнаты «' + MAIN_ROOM + '»');
  return main.id;
}

/* раскладка света по модулю комнаты: своя запись в lighting3.<module>,
   у остальных модулей пока общая — узел arrival */
const LIGHTING3_FALLBACK = 'arrival';

/* камера: те же числа, что setIso() (src/engine.js) ставит изометрии —
   смещение от цели облёта и зум кадра. Живут в config.camera (aimOffset,
   aimZoom), своих чисел здесь нет. */
const AIM_OFFSET = CONFIG.camera.aimOffset;
const AIM_ZOOM = CONFIG.camera.aimZoom;
/* запасная экспозиция: берётся, когда у комнаты своего exposure нет (у loc_main
   он есть — lighting.json → rooms.<id>.exposure). Одно число на проект —
   config.graphics.exposure.default, хардкода в коде нет. */
const DEFAULT_EXPOSURE = CONFIG.graphics && CONFIG.graphics.exposure ? CONFIG.graphics.exposure.default : undefined;
/* имена узлов — контракт фабрик: builder.js называет стены «wall:<сторона>»,
   fabrics/floor.js — пол «floor» */
const WALL_PREFIX = 'wall:';
const FLOOR_NAME = 'floor';

/* ── состояние нового рендера ────────────────────────────────────────────
   Сцена, камера и мир живут между комнатами: смена комнаты меняет только
   собранную группу, свет и переходы. onEnterRoom — колбэк движка, он ставит
   героя в точку прибытия (сам мир позиций героя не знает). */
const session = {
  scene: null,
  renderer: null,
  camera: null,
  controls: null,
  world: null,
  roomId: null,
  built: null,
  lighting: null,
  transitions: null,
  /* update(dt) из кода объектов (источник определения «js»): список отдаёт
     buildRoom (./builder.js), World.update ниже зовёт его в кадре */
  updatables: [],
  /* сколько записей built.colliders уже переведено в World.colliders: хвост,
     дописанный после сборки (модели .glb), подхватывается в кадре */
  colliderRead: 0,
  /* смена комнаты уже идёт: модуль цели читается, второй нажим двери
     игнорируется, пока не собрана новая комната */
  entering: false,
  transitionEpoch: 0,
  transitionDone: null,
  onEnterRoom: null,
  selectNPCs: null, npcMemory: null,
  selectEnemies: null,
  selectObjects: null,
  /* комната и её id для пересборки сетки маршрута: состояние двери меняется на
     ходу, а сетка строится по коллайдерам на момент сборки (syncDoorColliders) */
  navRoom: null,
  navRoomId: null
};

/* ── стены ─────────────────────────────────────────────────────────────── */
/* Прямоугольник по габаритам собранной стены; type нужен движку: он берёт
   из World.colliders только c.type === 'wall' и ждёт поля x0/x1/z0/z1.
   У длинных стен по периметру bbox бывает в разы толще полотна: внутрь
   комнаты оставляем не больше maxThickness, саму геометрию не трогаем.
   Короткие и внутренние стены (перегородки) не обрезаются. */
function trimWall(wall, rect, maxThickness = 0.6) {
  if (!wall || !rect) return wall;
  const x0 = rect.x - (rect.w || 0) / 2, x1 = rect.x + (rect.w || 0) / 2;
  const z0 = rect.z - (rect.d || 0) / 2, z1 = rect.z + (rect.d || 0) / 2;
  const edge = 0.5;
  const spanX = wall.x1 - wall.x0, spanZ = wall.z1 - wall.z0;
  if (spanZ > spanX * 2) {
    /* длинная стена вдоль Z: толщина — X */
    if (wall.x0 <= x0 + edge && wall.x1 > x0 + maxThickness) wall.x1 = x0 + maxThickness;
    else if (wall.x1 >= x1 - edge && wall.x0 < x1 - maxThickness) wall.x0 = x1 - maxThickness;
  } else if (spanX > spanZ * 2) {
    /* длинная стена вдоль X: толщина — Z */
    if (wall.z0 <= z0 + edge && wall.z1 > z0 + maxThickness) wall.z1 = z0 + maxThickness;
    else if (wall.z1 >= z1 - edge && wall.z0 < z1 - maxThickness) wall.z0 = z1 - maxThickness;
  }
  return wall;
}

export function collectWalls(group, rect) {
  const out = [];
  group.traverse(function (node) {
    if (typeof node.name !== 'string' || node.name.indexOf(WALL_PREFIX) !== 0) return;
    /* Корпус стены тонкий, а декор (wall-profiles) может раздувать bbox на
       метры. Коллайдер строим по wall-body, иначе по всему узлу. */
    let solid = null;
    node.traverse(function (child) {
      if (!solid && child.name === 'wall-body') solid = child;
    });
    const box = new THREE.Box3().setFromObject(solid || node);
    if (box.isEmpty()) return;
    const wall = { type: 'wall', x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z };
    /* у узла без явного корпуса остаётся прежняя страховка по краю комнаты */
    if (!solid) trimWall(wall, rect);
    if (!(wall.x1 > wall.x0) || !(wall.z1 > wall.z0)) return;
    wall.x = (wall.x0 + wall.x1) / 2;
    wall.z = (wall.z0 + wall.z1) / 2;
    wall.w = wall.x1 - wall.x0;
    wall.d = wall.z1 - wall.z0;
    out.push(wall);
  });
  return out;
}

/* Срез для камеры не трогает ни геометрию, ни материал, ни физику.
   Плинтусы и пороги сохраняют контур комнаты и точку клика двери.
   Маска слоя скрывает высокие детали также от луча указателя. */
export function createCutaway(room, built, scene) {
  const { edgeTolerance, keepHeight, revealMargin, equipmentHeight, equipmentSightHeight } = CONFIG.camera.cutaway;
  const main = room.id === 'loc_main';
  const { x, z, w, d } = room.rect;
  const deck = built.group.position.y;
  const parts = [];
  const walls = new Map(), doors = new Map();
  // В отличие от doors (оболочка R7), здесь также внутренние двери всех комнат.
  const doorInputs = [];
  let dirty = true;
  function add(root, isDoor = false, equipment = false) {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty() || (equipment && box.max.y < deck + equipmentHeight)) return;
    const p = isDoor ? root.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
    const dz = Math.abs(Math.abs(p.z - z) - d / 2);
    const dx = Math.abs(Math.abs(p.x - x) - w / 2);
    const axis = Math.min(dx, dz) <= edgeTolerance ? (dz < dx ? 'z' : 'x')
      : (box.max.x - box.min.x > box.max.z - box.min.z ? 'z' : 'x');
    const center = axis === 'z' ? z : x;
    const half = (axis === 'z' ? d : w) / 2;
    const offset = p[axis] - center;
    const side = !equipment && Math.abs(offset) >= half - edgeTolerance ? Math.sign(offset) : 0;
    const masks = new Map();
    const bounds = new THREE.Box3();
    root.traverse(mesh => {
      if (!mesh.isMesh || mesh.name === 'door-threshold' || mesh.userData.keepOnCutaway) return;
      if (bounds.setFromObject(mesh).max.y > deck + keepHeight) masks.set(mesh, mesh.layers.mask);
    });
    // Карниз и служебные створки срезаются со своей стеной. Их вылет
    // не меняет габарит стены, расчёт луча или плоскость отсечения.
    for (const mesh of built.arrivalTrim?.get(root.name) ?? []) masks.set(mesh, mesh.layers.mask);
    const bodyBox = box.clone().expandByVector(new THREE.Vector3(HERO_RADIUS, 0, HERO_RADIUS));
    const revealBox = bodyBox.clone().expandByScalar(revealMargin);
    const part = { root, box, bodyBox, revealBox, axis, side, plane: p[axis], masks, equipment, hidden: false };
    parts.push(part);
    // Асинхронные GLB и код могут добавить часть после первого кадра покоя.
    dirty = true;
    if (isDoor) doorInputs.push({ root, state:null, visible:false });
    if (main && /^wall:[nsew]$/.test(root.name)) walls.set(root.name.at(-1), part);
    // Табло загружается отдельно от стены. Срез меняет только слои его
    // мешей после mergeStatic, не трогая якорь, флаги и коллайдер.
    if (built.sliceWalls && root.name === 'wall:n') {
      const board = built.props.coreweave_os_board_1;
      const attach = () => board?.traverse(mesh => {
        if (!mesh.isMesh) return;
        masks.set(mesh, mesh.layers.mask);
        if (part.hidden) mesh.layers.mask = 0;
        dirty = true;
      });
      const ready = board?.userData.glb?.ready;
      if (ready) ready.then(attach, attach);
      else attach();
    }
    return part;
  }
  // Видимость привязана к подходу в конкретный кабинет. Свободная камера
  // из очереди не снимает экран медкабинета за спиной доктора.
  const views = main ? [room.officeView,room.examView].filter(Boolean).map(spec => ({
    walls:spec.walls,
    near:actor=>spec.approaches.some(r=>actor.x>=r.x0 && actor.x<=r.x1 && actor.z>=r.z0 && actor.z<=r.z1),
    sights:spec.sights.map(s=>{
      const origin=built.props[s.id]?.position || room.npcs?.find(n=>n.id===s.id);
      return {x:(origin?.x??0)+s.x,z:(origin?.z??0)+s.z,y:deck+s.y};
    })
  })) : [];
  for (const node of built.group.children) {
    if (!node.name.startsWith(WALL_PREFIX)) continue;
    const part = add(node);
    const view=views.find(v=>v.walls.includes(node.name.slice(WALL_PREFIX.length)));
    if (part && view) { part.view=view; part.sightBoxes=[part.box]; }
  }
  // Перемычка в просвете может заслонять героя, даже когда оба простенка в стороне.
  for (const frame of built.arrivalFrames ?? []) {
    const part = add(frame);
    const view=views.find(v=>v.walls.some(id=>frame.name==='arrival-opening-'+id));
    if (view && part && frame.userData.sightBoxes) {
      part.view=view;
      part.sightBoxes = frame.userData.sightBoxes.map(box => box.clone().applyMatrix4(frame.matrixWorld));
    }
  }
  // Короткий простенок опирается на раму и примыкающую стену. Проверяем
  // его после обеих опор, чтобы при срезе не оставалась одиночная колонна.
  if(main)for(const [id,wall,opening] of [
    ['exam_jamb','exam_screen','exam_front'],
    ['exam_front','exam_south','exam_front'],
    ['office_jamb','office_reveal','office_jamb']
  ]){
    const pier=parts.find(p=>p.root.name==='wall:'+id);
    const support=parts.find(p=>p.root.name==='wall:'+wall);
    const frame=parts.find(p=>p.root.name==='arrival-opening-'+opening);
    if(!pier?.view || !support || !frame)continue;
    pier.support=support;
    pier.frame=frame;
    parts.splice(parts.indexOf(pier),1);
    parts.push(pier);
  }
  // Портал R7 утоплен внутрь комнаты. Его перемычка, полотно и внешний
  // переход должны уходить вместе, даже если луч задевает лишь косяк.
  const portal = built.group.getObjectByName('R7Wall');
  const signage = built.group.getObjectByName('wayfinding');
  const landing = portal && signage && built.group.getObjectByName('R7Floor');
  const landingY = landing ? new THREE.Box3().setFromObject(landing).max.y - deck : undefined;
  const header = portal && add(portal);
  if (header) header.parent = walls.get('s');
  /* У кода и .glb полотно появляется позже. builder успевает слить меши
     или заменить ошибочный вид штатным. Берём итоговый узел из props. */
  room.objects?.forEach((obj, i) => {
    const isDoor = ['door', 'airlock', 'lift'].includes(obj?.type);
    if (!isDoor && !(main && (obj?.infill || ['terminal', 'locker', 'library', 'cover'].includes(obj?.type)))) return;
    const tag = keyOf(obj, i);
    if (built.sliceWalls && tag === 'coreweave_os_board_1') return;
    const data = built.props[tag]?.userData;
    const ready = data?.glb?.ready || data?.code?.ready;
    const attach = () => {
      const node = built.props[tag];
      if (node?.parent !== built.group) return;
      const part = add(node, isDoor, !isDoor);
      if (part && walls.has(obj.infill)) part.parent = walls.get(obj.infill);
      if (!isDoor || !part) return;
      if (signage) part.sign = bindDoorSign(signage, tag, part.box, tag === 'main_door' ? landingY : undefined);
      if (!main) return;
      doors.set(tag, part);
      if (tag === 'main_door') part.parent = header || walls.get('s');
      if (tag === 'door_2') part.parent = walls.get('e');
    };
    if (ready) ready.then(attach, attach);
    else attach();
  });
  for (const node of scene.children) {
    if (node.isMesh && node.name.startsWith('strip:') && node.name.endsWith(':top')) {
      const strip = add(node);
      if (strip) strip.parent = walls.get(node.name.split(':')[1]);
    }
  }
  const toward = new THREE.Vector3();
  const ray = new THREE.Ray();
  const hit = new THREE.Vector3();
  const head = deck + CONFIG.camera.battleFrame.actorHeight;
  function blocks(box, point, y, camera) {
    ray.origin.set(point.x, y, point.z);
    if (camera.isOrthographicCamera) {
      ray.direction.copy(toward);
      return ray.intersectsBox(box);
    }
    ray.direction.subVectors(camera.position, ray.origin).normalize();
    return box.containsPoint(ray.origin) || (ray.intersectBox(box, hit) !== null &&
      ray.origin.distanceToSquared(hit) < ray.origin.distanceToSquared(camera.position));
  }
  // Снимок принадлежит конкретной сборке комнаты. Камера, массив actors и
  // позиции переиспользуются и меняются на месте. Сравнение строгое: даже
  // малый поворот может пересечь границу среза или развернуть надпись.
  const previousPosition = new THREE.Vector3();
  const previousDirection = new THREE.Vector3();
  const previousProjection = new THREE.Matrix4();
  const previousActors = [];
  let lastCamera, lastZoom, lastOrtho, lastPerspective, lastSync;
  let lastInteraction, lastX, lastZ;

  function unchanged(camera, actors, interaction) {
    if (dirty || lastCamera !== camera || lastSync !== built.syncCutaway ||
        lastOrtho !== camera.isOrthographicCamera || lastPerspective !== camera.isPerspectiveCamera ||
        lastZoom !== camera.zoom || !previousProjection.equals(camera.projectionMatrix) ||
        !previousPosition.equals(camera.position) || !previousDirection.equals(toward) ||
        interaction !== lastInteraction || (interaction &&
          (lastX !== interaction.position.x || lastZ !== interaction.position.z)) ||
        previousActors.length !== actors.length * 2) return false;
    // Лучи используют x/z и фиксированные высоты палубы и головы.
    for (let i=0; i<actors.length; i++) {
      if (previousActors[2*i] !== actors[i].x || previousActors[2*i+1] !== actors[i].z) return false;
    }
    for (const door of doorInputs) {
      if (door.state !== door.root.userData.doorState || door.visible !== door.root.visible) return false;
    }
    return true;
  }

  function remember(camera, actors, interaction) {
    lastCamera = camera;
    lastZoom = camera.zoom;
    lastOrtho = camera.isOrthographicCamera;
    lastPerspective = camera.isPerspectiveCamera;
    lastSync = built.syncCutaway;
    previousProjection.copy(camera.projectionMatrix);
    previousPosition.copy(camera.position);
    previousDirection.copy(toward);
    lastInteraction = interaction;
    lastX = interaction ? interaction.position.x : undefined;
    lastZ = interaction ? interaction.position.z : undefined;
    previousActors.length = actors.length * 2;
    for (let i=0; i<actors.length; i++) {
      previousActors[2*i] = actors[i].x;
      previousActors[2*i+1] = actors[i].z;
    }
    for (const door of doorInputs) {
      door.state = door.root.userData.doorState;
      door.visible = door.root.visible;
    }
    dirty = false;
  }

  function update(camera, actors, interaction) {
    camera.getWorldDirection(toward).negate();
    if (unchanged(camera, actors, interaction)) return;
    dirty = true;
    for (const view of views) view.active=actors.some(view.near);
    for (const part of parts) {
      const facing = camera.isOrthographicCamera
        ? toward[part.axis] : camera.position[part.axis] - part.plane;
      // Уже срезанную стену возвращаем, когда луч отошёл от её кромки.
      const margin = part.hidden && part.side ? revealMargin : 0;
      let hidden = part.parent?.hidden || part.side * facing > -margin;
      if(part.frame && part.view.active && part.frame.hidden && part.support.hidden) hidden=true;
      // Обшивка R7 выступает внутрь: даже в ортопроекции луч вдоль
      // стены у самого края может пройти через колонну или дверную раму.
      if (!hidden && (main || !part.side || camera.isPerspectiveCamera)) {
        const { box, axis } = part;
        for (const actor of actors) {
          /* Радиус героя даёт запас по краям, но не за спиной камеры
             и не на стене, от которой смотрим в комнату. */
          const dir = camera.isOrthographicCamera ? toward[axis] : camera.position[axis] - actor[axis];
          if (part.equipment) {
            // За спиной наблюдателя или рядом с плечом: расширенный на
            // радиус объём сам по себе ещё не означает перекрытие.
            const dx = camera.isOrthographicCamera ? toward.x : camera.position.x - actor.x;
            const dz = camera.isOrthographicCamera ? toward.z : camera.position.z - actor.z;
            if ((actor.x <= box.min.x && dx <= 0) || (actor.x >= box.max.x && dx >= 0) ||
                (actor.z <= box.min.z && dz <= 0) || (actor.z >= box.max.z && dz >= 0)) continue;
          } else if ((actor[axis] <= box.min[axis] - margin && dir <= 0) ||
              (actor[axis] >= box.max[axis] + margin && dir >= 0)) continue;
          if (camera.isPerspectiveCamera && (Math.max(actor[axis], camera.position[axis]) < box.min[axis] ||
              Math.min(actor[axis], camera.position[axis]) > box.max[axis])) continue;
          const body = part.hidden ? part.revealBox : part.bodyBox;
          const low = part.equipment ? deck + equipmentSightHeight : deck;
          if (blocks(body, actor, low, camera) || blocks(body, actor, head, camera)) {
            hidden = true;
            break;
          }
        }
        if (!hidden && part.view?.active) {
          for (const solid of part.sightBoxes) {
            for (const sight of part.view.sights) {
              if (blocks(solid,sight,sight.y,camera)) { hidden=true; break; }
            }
            if (hidden) break;
          }
        }
        /* Луч к порогу не должен скрывать собственное полотно двери. */
        if (!hidden && interaction && interaction !== part.root && !part.equipment && (!main || !part.side) &&
            !(part === header && interaction === built.props.main_door)) {
          hidden = blocks(box, interaction.position, deck, camera);
        }
      }
      part.sign?.(hidden, camera, toward);
      if (hidden === part.hidden) continue;
      part.hidden = hidden;
      if (World.deckReflection) World.deckReflection.shadowDirty = true;
      for (const [mesh, mask] of part.masks) {
        // В кабинете срезаются только мониторы. Стол остаётся видимым и
        // доступным для клика, как и его исходный коллайдер.
        if (mesh.userData.deskBase) mesh.geometry.setDrawRange(0,hidden ? mesh.userData.deskBase : Infinity);
        else mesh.layers.mask = hidden ? 0 : mask;
      }
    }
    built.syncCutaway?.(walls, doors);
    remember(camera, actors, interaction);
  }
  // Принудительный проход сохраняет прошлую сторону гистерезиса.
  update.invalidate = () => { dirty = true; };
  return update;
}

/* ── твёрдые объекты ───────────────────────────────────────────────────── */
/* World.colliders — препятствия ходьбы одним форматом: грани x0/x1/z0/z1 и
   центр с габаритами x/z/w/d, как у collectWalls (по ним же работают
   pushOutOfRect и движок: engine.js берёт из World.colliders только
   c.type === 'wall'). Стены даёт collectWalls по узлам «wall:*», здесь
   дописываются прочие прямоугольники из built.colliders: мебель, ящики,
   перегородки — ./builder.js считает их по габаритам узла уже после сборки и
   отдаёт как x/z/w/d (colliderRect приводит к граням) и ещё h/cover: высоту
   препятствия и силу укрытия ('full' | 'half', см. coverOfCollider). Дубль
   стены пропускается: стена в built.colliders тоже есть, и её прямоугольник
   уже накрыт собранным. Тип «solid»: движок их в стены для луча не берёт, а
   передаёт в бой как covers с полем cover. Массив собирается заново каждую
   сборку комнаты — при смене комнаты старые не остаются. */
const SOLID_TYPE = 'solid';
/* допуск сравнения граней при поиске дубля, м */
const RECT_EPS_M = 0.001;

/* Высота полного укрытия, м — assets/data/config.json → combat.fullCoverH.
   Твёрдый объект (type 'solid') ниже неё даёт полуукрытие, не ниже — полное.
   Ядро боя читает у covers поле cover: 'full' | 'half' (без поля — 'full',
   src/combat/core.js: battleGridOf), поэтому поле считает мир, а не бой.
   Нет числа в данных — любое укрытие полное: то же правило, что у ядра без
   поля cover. */
const FULL_COVER_H_RAW = CONFIG.combat && CONFIG.combat.fullCoverH;
const FULL_COVER_H = Number.isFinite(FULL_COVER_H_RAW) && FULL_COVER_H_RAW > 0 ? FULL_COVER_H_RAW : 0;
const COVER_FULL = 'full';
const COVER_HALF = 'half';

/* Сила укрытия коллайдера — одно правило и одно место. Источник главнее
   высоты: поле cover объекта комнаты (builder.js кладёт его в коллайдер),
   если это 'full' или 'half'; иное значение — как нет поля. Без поля — по
   высоте коллайдера (h, м, builder.js: colliderHeight): не ниже порога —
   полное, ниже — полуукрытие. Высоты нет (h не число) — полное, как у ядра
   без поля cover. */
function coverOfCollider(item) {
  const raw = item && item.cover;
  if (raw === COVER_FULL || raw === COVER_HALF || raw === 'none') return raw;
  const h = item && item.h;
  if (!Number.isFinite(h) || !(FULL_COVER_H > 0)) return COVER_FULL;
  return h >= FULL_COVER_H ? COVER_FULL : COVER_HALF;
}

/* Прямоугольник целиком внутри другого. Так находится дубль стены: collectWalls
   берёт габарит узла вместе с кантом и плинтусом (свес — fabrics/wall.js), а
   built.colliders — тело стены, то есть на этот свес меньше: rect стены из
   colliders внутри собранного. Обратное верно для куска мебели, накрытого
   чужим габаритом: он тоже не нужен — в ту точку всё равно не встать. */
function rectInside(inner, outer) {
  return inner.x0 >= outer.x0 - RECT_EPS_M && inner.x1 <= outer.x1 + RECT_EPS_M
    && inner.z0 >= outer.z0 - RECT_EPS_M && inner.z1 <= outer.z1 + RECT_EPS_M;
}

/* Дописать один прямоугольник из built.colliders. false — формат не тот
   (круглое препятствие старого мира) либо такой прямоугольник уже есть. */
function addSolidCollider(item) {
  if(item?.corpseDisabled)return false;
  const list = World.colliders;
  if (!Array.isArray(list)) return false;
  const rect = colliderRect(item);
  if (!rect) return false;
  if (list.some(function (c) { return c && rectInside(rect, c); })) return false;
  list.push({
    type: SOLID_TYPE, x0: rect.x0, x1: rect.x1, z0: rect.z0, z1: rect.z1,
    x: (rect.x0 + rect.x1) / 2, z: (rect.z0 + rect.z1) / 2,
    w: rect.x1 - rect.x0, d: rect.z1 - rect.z0,
    h: Number.isFinite(item.h) ? item.h : 0,
    cover: coverOfCollider(item),
    enemy: item.enemy || null, tag: item.tag || null
  });
  return true;
}

/* Коллайдеры комнаты с нуля: стены из сцены, затем твёрдые объекты билдера.
   Вызывается на каждую сборку, старый массив не переиспользуется. */
function collectColliders(built, room) {
  World.colliders = built && built.group ? collectWalls(built.group, room && room.rect) : [];
  const source = built && Array.isArray(built.colliders) ? built.colliders : [];
  for (let i = 0; i < source.length; i++) addSolidCollider(source[i]);
  session.colliderRead = source.length;
  return World.colliders;
}

/* Хвост built.colliders, дописанный после возврата buildRoom: габарит модели
   .glb считается по загруженному содержимому, то есть позже (./builder.js).
   Без этого мебель, нарисованная моделью, осталась бы проходимой. */
function refreshColliders() {
  const built = session.built;
  if (!built || !Array.isArray(built.colliders)) return false;
  const source = built.colliders;
  if (session.colliderRead >= source.length) return false;
  const count = World.colliders.length;
  for (let i = session.colliderRead; i < source.length; i++) addSolidCollider(source[i]);
  session.colliderRead = source.length;
  return count !== World.colliders.length;
}

/* ── полы ──────────────────────────────────────────────────────────────── */
/* Меши пола под лучем по клику. Плоскость пола — fabrics/floor.js.
   Пол принимает тень и не отбрасывает: настил лежит на земле, и тень от него
   была бы тенью на самого себя. Флаг ставится здесь, а не в фабрике, потому
   что пол в кадре — именно этот список. */
function collectFloors(group) {
  const out = [];
  const root = group.getObjectByName(FLOOR_NAME);
  if (!root) return out;
  root.traverse(function (node) {
    if (!node.isMesh) return;
    node.receiveShadow = true;
    node.castShadow = false;
    out.push(node);
  });
  return out;
}

/* ── интерактивные объекты ─────────────────────────────────────────────── */
/* Поля для квестов у узла: event (событие при взаимодействии), gives (id
   предмета, который объект выдаёт), visibleIf (строка условия показа). Билдер
   кладёт их в userData ещё при сборке (./builder.js: applyQuestFields), здесь
   они повторно проверяются и остаются на узле: движок читает их из
   World.interactives, а вычисление условия показа — его дело. Строка пустая
   или не строка — поля нет. */
const QUEST_FIELDS = ['event', 'gives', 'visibleIf'];   /* набор — контракт с builder.js */

function keepQuestFields(node) {
  for (const field of QUEST_FIELDS) {
    const value = node.userData[field];
    if (typeof value === 'string' && value.trim() !== '') node.userData[field] = value.trim();
    else delete node.userData[field];
  }
  return node;
}

/* Политика интерактивности живёт в одном месте — ./builder.js
   (markInteractives): он по своему правилу (interactive: true, event, gives,
   anim, motion, тип-проём, действие из кода, нажатие анимации) ставит на узел
   userData.interactive = true и ключ userData.tag. Здесь ничего не решается
   заново: карта собирается по флагу. Одно правило — одно место.
   userData.tag нужен движку — он поднимается по родителям от попавшего под луч
   меша до узла с тегом; узел без тега движку не найти.
   Взаимодействие есть не у каждого собранного объекта: предмет без события,
   без анимации и без движения остаётся в сцене, но не подсвечивается (кольцо
   фокуса движок берёт из World.interactives) и не нажимается (нажатие ищет
   объект там же, а луч — в World.interactiveRoots). */
const INTERACTIVE_FIELD = 'interactive';   /* флаг узла — контракт с builder.js */

function isText(value) { return typeof value === 'string' && value.trim() !== ''; }

/* Карта интерактивных узлов комнаты по флагу: ключ — userData.tag, значение —
   узел, он же уходит в roots (по ним пускается луч клика). Повтор ключа первый
   узел не перезаписывает: тег уникален, но данные бывают битые. */
function collectInteractives(group, roots) {
  const map = {};
  const into = Array.isArray(roots) ? roots : [];
  if (!group || typeof group.traverse !== 'function') return map;
  group.traverse(function (node) {
    if (!node || !node.userData) return;
    if (node.userData[INTERACTIVE_FIELD] !== true) return;
    const tag = node.userData.tag;
    if (!isText(tag)) return;
    if (Object.prototype.hasOwnProperty.call(map, tag)) return;
    keepQuestFields(node);
    map[tag] = node;
    into.push(node);
  });
  return map;
}

/* ── навигация ─────────────────────────────────────────────────────────── */
/* Графа помещений у нового рендера нет: одна комната в кадре. Всё, что движок
   спрашивает у nav, отвечает по её прямоугольнику; id комнаты — текущей.
   Прямоугольник комнаты ходьбу не держит: грани стен стоят на её границе, а
   перегородки — внутри, поэтому resolve дополнительно выносит круг героя
   (movement.heroRadius) из прямоугольных коллайдеров World.colliders (стены —
   collectWalls, твёрдые объекты — collectColliders, см. выше).
   Маршрут ищется по сетке проходимости (./nav.js): комната один раз
   раскладывается в клетки nav.cellSize, препятствие расширяется на радиус
   героя, A* обходит мебель и перегородки. Сетка строится при сборке комнаты,
   затем обновляется при смене состояния дверей и добавлении поздних
   коллайдеров моделей .glb и кода (World.update). */

/* Радиус героя, м — assets/data/config.json, movement.heroRadius. В ходьбе
   герой — круг этого радиуса, а не точка: препятствие расширяется на радиус,
   и тело останавливается в heroRadius от грани (wallGap для этого не нужен —
   он меньше тела). Числа в коде нет; нет числа в данных — герой точка. */
const HERO_RADIUS_RAW = CONFIG.movement && CONFIG.movement.heroRadius;
const HERO_RADIUS = Number.isFinite(HERO_RADIUS_RAW) && HERO_RADIUS_RAW > 0 ? HERO_RADIUS_RAW : 0;

/* Размер клетки сетки маршрута, м — assets/data/config.json, nav.cellSize. Сетку
   строит ./nav.js (buildGrid) по прямоугольнику комнаты и World.colliders, путь
   по ней ищет findPath. Нет числа в данных — сетка не строится, и route()
   остаётся прежним: одна путевая точка, прямая. */
const NAV_CELL_RAW = CONFIG.nav && CONFIG.nav.cellSize;
const NAV_CELL = Number.isFinite(NAV_CELL_RAW) && NAV_CELL_RAW > 0 ? NAV_CELL_RAW : 0;

/* Прямоугольник коллайдера: collectWalls отдаёт габариты по краям (x0/x1/z0/z1),
   builder.js — центр с габаритами (x/z/w/d). Круглые препятствия старого мира
   (x/z/r) — не стены: у них нет ни габаритов, ни граней, и здесь они
   пропускаются. */
function colliderRect(c) {
  if (!c || typeof c !== 'object') return null;
  if (Number.isFinite(c.x0) && Number.isFinite(c.x1)
    && Number.isFinite(c.z0) && Number.isFinite(c.z1)) {
    return { x0: c.x0, x1: c.x1, z0: c.z0, z1: c.z1 };
  }
  if (Number.isFinite(c.x) && Number.isFinite(c.z)
    && Number.isFinite(c.w) && Number.isFinite(c.d)) {
    return { x0: c.x - c.w / 2, x1: c.x + c.w / 2, z0: c.z - c.d / 2, z1: c.z + c.d / 2 };
  }
  return null;
}

/* Ближайшая грань прямоугольника, наружу которой выносится КРУГ радиуса radius:
   герой — не точка, поэтому прямоугольник расширяется на радиус, и попадание
   точки в расширенный прямоугольник означает, что тело задевает препятствие.
   Центр выносится на расширенную грань, то есть в radius от настоящей. Углы
   расширенного прямоугольника прямые, а не скруглённые: у самого угла тело
   отодвигается чуть дальше радиуса — запас в пользу «не провалиться».
   Сдвиг выбирается наименьший, а при равных сдвигах — тот, что оставляет точку
   в комнате (keep). Равные сдвиги даёт граничная стена: её грань комнаты делит
   пополам, и наружная вынесла бы героя за прямоугольник комнаты.
   Радиус 0 (нет числа в данных) — прежний точечный зазор. null — тело
   препятствия не касается. */
function pushOutOfRect(x, z, rect, radius, keep) {
  const r = radius > 0 ? radius : 0;
  const x0 = rect.x0 - r, x1 = rect.x1 + r;
  const z0 = rect.z0 - r, z1 = rect.z1 + r;
  if (x < x0 || x > x1 || z < z0 || z > z1) return null;
  const arms = [
    { x: x0, z, dist: x - x0 },
    { x: x1, z, dist: x1 - x },
    { x, z: z0, dist: z - z0 },
    { x, z: z1, dist: z1 - z }
  ];
  let best = null;
  for (const arm of arms) {
    const ok = keep(arm.x, arm.z);
    const better = !best || (ok && !best.ok) || (ok === best.ok && arm.dist < best.dist);
    if (better) best = { x: arm.x, z: arm.z, dist: arm.dist, ok };
  }
  return best ? { x: best.x, z: best.z } : null;
}

/* Вынести круг героя из всех прямоугольных коллайдеров. Коллайдеры — аргумент,
   а не замыкание: resolve берёт их на каждом вызове, потому что комната меняется
   и World.colliders пересобирается. После выноса из одной стены точка может
   оказаться в соседней (стык, угол) — проход повторяется, пока есть попадания,
   но не дольше числа коллайдеров: у стены, накрывшей всю комнату, решения нет,
   и цикл обязан кончиться. Без попаданий точка не трогается. */
function pushOutOfWalls(point, colliders, radius, keep) {
  if (!point || !Array.isArray(colliders) || colliders.length === 0) return point;
  const insideRoom = typeof keep === 'function' ? keep : function () { return true; };
  let x = point.x, z = point.z, moved = false;
  for (let pass = 0; pass <= colliders.length; pass++) {
    let hit = false;
    for (const c of colliders) {
      const rect = colliderRect(c);
      if (!rect) continue;
      const arm = pushOutOfRect(x, z, rect, radius, insideRoom);
      if (!arm) continue;
      x = arm.x; z = arm.z; hit = true;
    }
    if (!hit) break;
    moved = true;
  }
  if (moved) { point.x = x; point.z = z; }
  return point;
}

export function makeNav(room, roomId, colliders=World.colliders) {
  const rect = room.rect && typeof room.rect === 'object' ? room.rect : {};
  const w = Number.isFinite(rect.w) ? rect.w : 0;
  const d = Number.isFinite(rect.d) ? rect.d : 0;
  const cx = Number.isFinite(rect.x) ? rect.x : 0;
  const cz = Number.isFinite(rect.z) ? rect.z : 0;
  const id = typeof roomId === 'string' && roomId !== '' ? roomId : null;
  const hw = w / 2, hd = d / 2;
  const inside = function (x, z) {
    return hw > 0 && hd > 0 && Math.abs(x - cx) <= hw && Math.abs(z - cz) <= hd;
  };
  /* сетка проходимости комнаты: строится один раз на сборку — коллайдеры на
     этот момент уже собраны (fillWorld зовёт collectColliders до makeNav).
     null — комната без габаритов либо нет nav.cellSize в данных: тогда route()
     ведёт героя прямо на цель, как до сетки. */
  const grid = hw > 0 && hd > 0
    ? buildGrid({ x: cx, z: cz, w, d }, colliders, NAV_CELL)
    : null;
  return {
    rect: { x0: cx - hw, x1: cx + hw, z0: cz - hd, z1: cz + hd },
    nodeAt(x, z) { return inside(x, z) ? id : null; },
    nearestNode(x, z) { return inside(x, z) ? { id, x, z } : null; },
    locationAt(x, z) { return inside(x, z) ? id : null; },
    /* ходьба без графа: точка притягивается к прямоугольнику комнаты, затем
       выносится из стен кругом героя (HERO_RADIUS). Коллайдеры читаются здесь
       же, на каждом вызове: World.colliders пересобирается при смене комнаты. */
    resolve(prev, next) {
      if (!(hw > 0 && hd > 0) || !next) return next;
      next.x = Math.min(Math.max(next.x, cx - hw), cx + hw);
      next.z = Math.min(Math.max(next.z, cz - hd), cz + hd);
      return pushOutOfWalls(next, colliders, HERO_RADIUS, inside);
    },
    /* маршрут по сетке: точки обхода мебели и перегородок, без стартовой,
       y — уровень палубы героя (маркер клика и ходьба живут на нём). Если в реальной сетке нет пути, возвращаем пустой маршрут.
       Прямая цель остаётся fallback только для комнаты без сетки. */
    route(from, to, {allowFallback=true}={}) {
      const target = to && typeof to.clone === 'function' ? to.clone() : to;
      if (!target) return [];
      const points = grid && from
        ? findPath(grid, { x: from.x, z: from.z }, { x: target.x, z: target.z })
        : null;
      if (!Array.isArray(points) || points.length === 0) return !grid&&allowFallback?[target]:[];
      const y = Number.isFinite(target.y) ? target.y
        : (Number.isFinite(from.y) ? from.y : 0);
      return points.map(function (p) { return { x: p.x, z: p.z, y }; });
    },
    // NPCs must not use the hero's direct fallback when an anchor is blocked.
    strictRoute(from,to,avoid=[]) {
      if (!grid||!from||!to||!inside(from.x,from.z)||!inside(to.x,to.z)) return null;
      // A one-off detour must not change the player's navigation grid.
      const local=avoid.length?buildGrid(rect,[...colliders,...avoid.map(p=>({
        x:p.x,z:p.z,w:HERO_RADIUS*2,d:HERO_RADIUS*2
      }))],NAV_CELL/2):grid;
      const route=findPath(local,from,to);
      const end=route?.[route.length-1];
      return end&&Math.hypot(end.x-to.x,end.z-to.z)<0.001?route:null;
    },
    doorsBetween() { return []; }
  };
}

/* ── двери с состоянием ──────────────────────────────────────────────────
   Дверь в перегородке внутри комнаты помнит, открыта она или закрыта (поле
   state объекта, ./builder.js). Закрытая — препятствие: прямоугольник полотна
   идёт в World.colliders типом «door», и по нему работают и сетка обхода (A*),
   и выталкивание тела. Открытая — проход: прямоугольник снимается, а сетка
   маршрута пересобирается, иначе A* водил бы героя в обход открытой двери.
   Записи ведёт сборка комнаты (built.doors), здесь из них собирается
   World.doors в форме, которую ждёт движок (id, x, z, state, target), и
   World.setDoor(id, open) — единственный вход в состояние снаружи. Запись общая
   для узла и для World: нажатие E (./builder.js: wireDoorState) меняет её же,
   поэтому узел и препятствие не разъезжаются, а кадр только синхронизирует
   коллайдеры. */
const DOOR_STATE_OPEN = 'open';
const DOOR_STATE_CLOSED = 'closed';
const DOOR_COLLIDER_TYPE = 'door';

/* Прямоугольник препятствия закрытой двери: формат World.colliders — грани и
   центр с габаритами (как у collectWalls), плюс тип и тег двери. */
function doorCollider(d) {
  const rect = colliderRect(d && d.rect);
  if (!rect) return null;
  return {
    type: DOOR_COLLIDER_TYPE, doorId: d.tag,
    x0: rect.x0, x1: rect.x1, z0: rect.z0, z1: rect.z1,
    x: (rect.x0 + rect.x1) / 2, z: (rect.z0 + rect.z1) / 2,
    w: rect.x1 - rect.x0, d: rect.z1 - rect.z0
  };
}

function indexOfDoorCollider(list, tag) {
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c && c.type === DOOR_COLLIDER_TYPE && c.doorId === tag) return i;
  }
  return -1;
}

/* Записи дверей из сборки комнаты: тег → запись. id — тот же тег (по нему
   движок и UI ищут дверь), x/z — точка узла в мире (её читают подсказка и
   датчик дверей), state — «open»/«closed», target — 1/0 в духе прежнего
   привода дверей. */
function collectDoors(built) {
  const map = {};
  const source = built && Array.isArray(built.doors) ? built.doors : [];
  for (const rec of source) {
    if (!rec || typeof rec.tag !== 'string' || rec.tag === '') continue;
    if (Object.prototype.hasOwnProperty.call(map, rec.tag)) continue;
    rec.id = rec.tag;
    rec.name = rec.tag;
    rec.x = rec.node && rec.node.position && Number.isFinite(rec.node.position.x) ? rec.node.position.x : 0;
    rec.z = rec.node && rec.node.position && Number.isFinite(rec.node.position.z) ? rec.node.position.z : 0;
    rec.access = Number.isFinite(rec.access) ? rec.access : 1;
    map[rec.tag] = rec;
  }
  return map;
}

/* Препятствия дверей по их состоянию: закрытая дверь есть в World.colliders,
   открытая — нет. Зовётся после сборки коллайдеров комнаты (до сетки
   маршрута, с rebuildGrid false: сетку строит fillWorld) и каждый кадр из
   World.update — состояние меняется нажатием. Смена состояния пересобирает
   сетку: она строится по коллайдерам на момент сборки. */
function syncDoorColliders(rebuildGrid) {
  const list = World.colliders;
  if (!Array.isArray(list)) return false;
  const doors = World.doors && typeof World.doors === 'object' ? World.doors : {};
  let changed = false;
  for (const id of Object.keys(doors)) {
    const d = doors[id];
    if (!d) continue;
    const closed = d.state === DOOR_STATE_CLOSED;
    const at = indexOfDoorCollider(list, d.tag);
    if (closed && at < 0) {
      const rect = doorCollider(d);
      if (rect) { list.push(rect); changed = true; }
    } else if (!closed && at >= 0) {
      list.splice(at, 1);
      changed = true;
    }
  }
  if (changed && rebuildGrid !== false && session.navRoom) {
    World.nav = makeNav(session.navRoom, session.navRoomId);
  }
  return changed;
}

/* Переключить дверь: open true — открыть, false — закрыть. Запись та же, что у
   узла, поэтому нажатие E и вызов движка ведут одно состояние. false — двери с
   таким тегом в комнате нет либо она уже в этом состоянии. */
function setDoorState(id, open) {
  const rec = World.doors && World.doors[id];
  if (!rec) return false;
  const want = open === true ? DOOR_STATE_OPEN : (open === false ? DOOR_STATE_CLOSED : '');
  if (!want || rec.state === want) return false;
  rec.state = want;
  rec.target = want === DOOR_STATE_CLOSED ? 0 : 1;
  if (rec.node && rec.node.userData) rec.node.userData.doorState = want;
  syncDoorColliders();
  return true;
}

/* ── заполнение World под кадр ─────────────────────────────────────────── */
/* Ошибка update из кода объекта: строка в консоль один раз на узел (кадр из-за
   чужой ошибки не пропускается, иначе консоль зальётся 60 строками в секунду).
   Ключ — имя узла: функция кадра несёт его полем tag (./builder.js, updatable).
   Булев флаг глушил всё после первой ошибки; Set показывает каждый сломанный
   узел ровно один раз. */
const codeErrors = new Set();
function reportCodeError(tag, err) {
  const key = typeof tag === 'string' && tag !== '' ? tag : 'update';
  if (codeErrors.has(key)) return;
  codeErrors.add(key);
  console.error('[world] update «' + key + '» упал:', err);
}

/* Что движок и UI читают у World каждый кадр. Методы заполняются здесь же:
   World — общий объект, а не модуль с функциями. */
function fillWorld(built, room, roomId) {
  collectColliders(built, room);   /* стены + твёрдые объекты: World.colliders с нуля */
  World.floors = collectFloors(built.group);
  World.interactiveRoots = [];
  /* Интерактивные узлы уже помечены сборкой: решение «есть ли взаимодействие»
     принимает ./builder.js (markInteractives, одно правило на мир), здесь по
     флагу собирается только карта для движка. Предмет без события, анимации и
     движения флага не получает: стоит в сцене, но не подсвечивается */
  World.interactives = collectInteractives(built.group, World.interactiveRoots);
  // Existing defeated actor becomes an interactable without an enemy collider.
  // Disable the source collider too: deferred refresh must not reinsert it.
  World.registerCorpse=(node,r)=>{
    if(session.built!==built||r.room!==room.id||!node?.userData?.corpseId)return false;
    const tag=node.userData.tag;
    for(const [key,v] of Object.entries(World.interactives))if(v===node&&key!==tag)delete World.interactives[key];
    World.interactives[tag]=node;
    if(!World.interactiveRoots.includes(node))World.interactiveRoots.push(node);
    for(const c of built.colliders||[])if(c.enemy&&c.tag===r.id)c.corpseDisabled=true;
    for(let i=World.colliders.length-1;i>=0;i--)if(World.colliders[i]?.enemy&&World.colliders[i].tag===r.id)World.colliders.splice(i,1);
    World.nav=makeNav(room,roomId);
    return true;
  };
  /* выходы: те же интерактивные узлы, на которые setupTransitions повесил
     userData.exit (дверь, лифт, шлюз с link). Клик по ним в бою уводит из
     комнаты и закрывает бой. */
  World.exits = {};
  for (const tag in World.interactives) {
    const node = World.interactives[tag];
    if (node && node.userData && node.userData.exit) World.exits[tag] = node;
  }
  /* двери с состоянием: записи сборки (built.doors) — в World.doors. Дверь со
     ссылкой на переход по-прежнему ведёт ./transitions.js; здесь только
     открыта/закрыта и её препятствие. Дверь в стене комнаты в записи не
     попадает: это проход, состояния у неё нет. */
  World.doors = collectDoors(built);
  /* Датчик дверей движка (автооткрытие по близости) остаётся пустым: двери
     меняют состояние нажатием и через World.setDoor, а не по расстоянию —
     иначе закрытая дверь открывалась бы сама, едва герой подойдёт. */
  World.doorList = [];
  /* сетка маршрута строится по коллайдерам: препятствия закрытых дверей должны
     быть в списке до неё. Сетку здесь строит makeNav ниже — пересборку из
     синхронизации не просим. */
  syncDoorColliders(false);
  World.nav = makeNav(room, roomId);
  /* комната нужна синхронизации дверей в кадре: после смены состояния сетка
     маршрута пересобирается по тем же данным */
  session.navRoom = room;
  session.navRoomId = roomId;
  /* код объектов: update(dt) из определений с источником «js» — ссылка на
     массив билдера, он же дописывается по готовности кода */
  session.updatables = Array.isArray(built.updatables) ? built.updatables : [];

  /* Кадр: сначала update объектов из кода, затем — ничего: свет раскладки
     nightT/alarmBoost старого мира в новой схеме не меняется. Ошибка в чужом
     коде кадр не валит: она ловится и пишется в консоль один раз. */
  const arrivalQueue=createArrivalQueue(room,built.props);
  const stageArrival=createArrivalStaging(room,built.props,arrivalQueue);
  const securityScene=createArrivalSecurityScene(room,built);
  // Alarm initialization changes only living actors, never the assembled room.
  World.spawnArrivalSecurity=(alarm,onReady)=>{
    if(session.built!==built || room.id!=='loc_main' || !built.addEnemy || !alarm) return false;
    return activateArrivalSecurityActors(built,alarm,onReady);
  };
  const routineNpcs=(room.npcs||[]).filter(npc=>!arrivalQueue?.actors.has(npc.id));
  let routines=createNpcRoutines(routineNpcs,built.props,room.ambient);
  const validateNpcPose=(_id,pose)=>{
    if(World.nav?.locationAt(pose.x,pose.z)!==roomId)return false;
    const resolved=World.nav.resolve(pose,{x:pose.x,z:pose.z});
    return !!resolved&&Math.hypot(resolved.x-pose.x,resolved.z-pose.z)<=.015;
  };
  World.beginVonomDeparture=()=>roomId==='loc_main'&&routines.beginVonomDeparture();
  function bindNpcRoutines(){
    World.ambientCaption=()=>arrivalQueue?.caption()||routines.caption();
    World.arrivalQueueDialogue=arrivalQueue?.dialogue||null;
    session.npcMemory?.bind(roomId,routines,validateNpcPose);
  }
  bindNpcRoutines();
  World.captureNpcRoutines=()=>session.npcMemory?.capture()||false;
  World.resetNpcRoutines=(flags={})=>{
    // Same-room save load: restore from the authored position without
    // reloading GLBs. The previous slot's controller must not survive.
    for(const npc of room.npcs||[]){
      const node=built.props[npc.id];if(!node||!npc.routine)continue;
      if(Number.isFinite(npc.x))node.position.x=npc.x;
      if(Number.isFinite(npc.z))node.position.z=npc.z;
      node.rotation.y=Number.isFinite(npc.rot)?npc.rot:Number.isFinite(npc.rotation)?npc.rotation:0;
      const d=node.userData;d.npcMoving=false;d.npcActivity='idle';d.npcAnchor=null;d.npcCarried=null;
      if(d.npcDeparting){delete d.npcDeparting;delete d.npcDoorStep;}
    }
    arrivalQueue?.reset(flags);
    routines.resetGuardAmbient?.();
    routines.resetTransit?.();
    routines=createNpcRoutines(routineNpcs,built.props,room.ambient);
    bindNpcRoutines();
    const doctor=room.id==='loc_main'&&built.props.vonom;
    if(doctor&&flags.f_arrival_onboarding_complete&&!doctor.userData.npcDeparting)doctor.visible=false;
    return true;
  };
  World.update = function (dt, routineContext) {
    const added = refreshColliders();
    /* состояние двери меняет и нажатие E (запись общая с узлом): коллайдеры
       дверей идут за состоянием здесь */
    /* Сетка — снимок. Двери и поздние модели попадают в него одной пачкой. */
    if (syncDoorColliders(false) || added) World.nav = makeNav(room, roomId);
    const ctx={...routineContext,paused:session.entering||routineContext?.paused};
    if(ctx.arrivalAlarm&&!ctx.arrivalResolved&&!ctx.arrivalBattleActive){arrivalQueue?.cancelAfterQueue();routines.cancelGuardAmbient?.();}
    const staging=securityScene?.update(dt,World.nav,ctx);
    // During Arrival tactical turns the battle view exclusively owns NPC paths and moving flags.
    if(!staging&&!ctx.arrivalBattleActive){if(routines.count)routines.update(dt,World.nav,ctx);arrivalQueue?.update(dt,World.nav,ctx);}
    const doctor=built.props.vonom;
    if(doctor?.userData?.npcDeparting&&!ctx.paused&&World.interactives.vonom===doctor){
      delete World.interactives.vonom;
      World.interactiveRoots=World.interactiveRoots.filter(node=>node!==doctor);
      doctor.userData.interactive=false;
    }
    stageArrival?.(dt,ctx);
    const ticks = session.updatables;
    if (Array.isArray(ticks)) {
      for (const tick of ticks) {
        if (typeof tick !== 'function') continue;
        try { tick(dt); } catch (err) { reportCodeError(tick && tick.tag, err); }
      }
    }
  };
  /* дверной привод: движок зовёт setDoor из ветки «door:*» и датчика дверей.
     Управлять можно только дверями с состоянием (в перегородке): у прочих
     записи нет, и вызов возвращает false. */
  World.setDoor = function (id, open) { return setDoorState(id, open); };
}

/* ── свет сцены ────────────────────────────────────────────────────────── */
/* Раскладка света живёт в lighting3.* файла lighting.json и применяется
   ./lighting3.js целиком: ambient/hemi, key снаружи кадра, полосы в стенах,
   акценты в объектах. Здесь выбирается только узел: по модулю комнаты,
   с откатом на arrival — своей раскладки у модулей пока нет. Свой свет
   комнаты (поле light её записи) накладывается на этот узел поверх уже
   в ./lighting3.js — здесь он только передаётся.
   Нет узла — не ошибка сборки: возвращается null и предупреждение, а комната
   собирается без света (тёмная, но целая). Потерянная секция в lighting.json
   не должна оставлять игрока в пустой сцене. */
function pickLighting3(room, warn) {
  const warnOf = typeof warn === 'function' ? warn : function () {};
  const section = LIGHTING.lighting3 && typeof LIGHTING.lighting3 === 'object'
    && !Array.isArray(LIGHTING.lighting3) ? LIGHTING.lighting3 : null;
  if (!section) {
    warnOf('в lighting.json нет раздела lighting3 — свет комнаты не поставлен: комната тёмная');
    return null;
  }

  const byModule = room && typeof room.module === 'string' ? section[room.module] : null;
  if (byModule && typeof byModule === 'object' && !Array.isArray(byModule)) return byModule;

  const fallback = section[LIGHTING3_FALLBACK];
  if (fallback && typeof fallback === 'object' && !Array.isArray(fallback)) return fallback;
  warnOf('в lighting.json нет узла lighting3.' + LIGHTING3_FALLBACK + ' — свет комнаты не поставлен: комната тёмная');
  return null;
}

/* ── чужие источники света ─────────────────────────────────────────────── */
/* Лампы в кадре нет по новой схеме, и всё же кадр держим чистым: источник
   света, которого нет среди созданных lighting3, снимается со сцены с
   предупреждением. Так свет комнаты — ровно то, что задано lighting3.* в
   данных, а случайно оставленная лампа видна в отчёте, а не на экране. */
function dropAlienLights(scene, own, warn) {
  const allowed = new Set(own);
  const stray = [];
  scene.traverse(function (node) {
    if (!node || !node.isLight || allowed.has(node)) return;
    stray.push(node);
  });
  for (const light of stray) {
    if (light.parent) light.parent.remove(light);
    /* карта теней снятого источника — render target: без dispose она утечёт */
    if (light.shadow && light.shadow.map) { light.shadow.map.dispose(); light.shadow.map = null; }
    warn('источник «' + (light.name || '?') + '» снят со сцены: свет комнаты даёт только lighting3');
  }
  return stray.length;
}

/* ── камера облёта ─────────────────────────────────────────────────────── */
/* Камеру на комнату ставит рендер, а не движок: цель на центр комнаты, взгляд
   изометрии — с тем же смещением, что у setIso() в engine.js. Зум кадра
   существует только у ортокамеры: перспективной он подменяет fov.
   Центр комнаты — на её палубе: уровень палубы (deckY) прибавляется к y, иначе
   камера на палубе −1 смотрела бы выше комнаты. */
function aimCamera(camera, controls, room) {
  if (!camera || !camera.position || !controls || !controls.target) return;
  const rect = room && room.rect && typeof room.rect === 'object' ? room.rect : {};
  const cx = Number.isFinite(rect.x) ? rect.x : 0;
  const cz = Number.isFinite(rect.z) ? rect.z : 0;
  const h = room && Number.isFinite(room.h) ? room.h : 0;
  const deck = deckY(room);

  controls.target.set(cx, deck + h / 2, cz);
  camera.position.set(cx + AIM_OFFSET.x, deck + h / 2 + AIM_OFFSET.y, cz + AIM_OFFSET.z);
  if (camera.isOrthographicCamera) {
    camera.zoom = AIM_ZOOM;
    camera.updateProjectionMatrix();
  }
  controls.update();
}

/* ── сборка и разбор комнаты ───────────────────────────────────────────── */
/* Снять текущую комнату со сцены и освободить её ресурсы. Комната в кадре
   одна, поэтому всё, что собрано для неё, больше не нужно: геометрия,
   материалы и текстуры освобождаются, чтобы смена комнат не копила память
   видеокарты. Материалы и текстуры фабрик кешированы по палитре
   (fabrics/materials.js) и общие для всех комнат, геометрия моделей .glb —
   общая с шаблоном (fabrics/glb.js): такие ресурсы отмечены общими
   (markShared) и не освобождаются, иначе следующая комната осталась бы с
   пустыми текстурами. Карта окружения (envMap) принадлежит движку — она
   тоже не трогается. Свет снимает свой dispose из lighting3. */
function disposeRoom() {
  session.npcMemory?.detach();
  World.captureNpcRoutines=null;World.resetNpcRoutines=null;
  if (World.deckReflection) setCharacterDeck(session.scene, null);
  World.deckReflection?.dispose();
  World.deckReflection = null;
  World.ambientCaption = null;World.arrivalQueueDialogue=null;World.spawnArrivalSecurity=null;
  const built = session.built;
  const lighting = session.lighting;
  if (lighting && typeof lighting.dispose === 'function') lighting.dispose();
  if (built && built.group) {
    if (session.scene && typeof session.scene.remove === 'function') session.scene.remove(built.group);
    // Сначала собрать ссылки. dispose() удаляет дочерние узлы, поэтому
    // вызывать его при обходе нельзя. Группа героев вне built.group.
    const actors = new Set();
    built.group.traverse(node => {
      const data = node.userData;
      if (data.ctl?.root === node) actors.add(data.ctl);
      if (data.enemyActor) delete data.enemyActor;
    });
    for (const actor of actors) actor.dispose();
    disposeModel(built.group);
  }
  /* светильники комнаты (./builder.js: lights) уходят вместе с группой, но их
     карты теней — отдельные render target: без dispose они утекут */
  if (built && Array.isArray(built.lights)) {
    for (const light of built.lights) {
      if (light && light.shadow && light.shadow.map) {
        light.shadow.map.dispose();
        light.shadow.map = null;
      }
    }
    built.lights.length = 0;
  }
  session.built = null;
  World.updateCutaway = null;
  session.lighting = null;
  session.transitions = null;
  session.updatables = [];
  session.colliderRead = 0;
  session.roomId = null;
  session.navRoom = null;
  session.navRoomId = null;
}

/* Переход из setupTransitions: колбэк там синхронный (нажатие двери), а смена
   комнаты ждёт чтения модуля — ошибку ловим здесь, чтобы переход не остался
   unhandled rejection, а комната не поменялась молча. */
function requestEnterRoom(target) {
  enterRoom(target).catch(function (err) {
    console.error('[world] переход не выполнен:', err);
  });
}

/* Собрать комнату в сцену и связать её двери с переходами мира. */
function buildInto(world, roomId, slice, initial=false) {
  const room = getRoom(world.rooms, roomId);
  if (!room) throw new Error('[world/index] в room.json нет комнаты «' + roomId + '»');

  const palette = getPalette(world.modules, room.module);
  const visibleRoom = { ...room,
    signage: linkedSignage(room, getExits(world.links, roomId)),
    ...(session.selectNPCs ? { npcs: session.selectNPCs(room) } : {}),
    ...(session.selectEnemies ? { enemies: session.selectEnemies(room) } : {}),
    ...(session.selectObjects ? { objects: session.selectObjects(room) } : {})
  };
  const origin = getSpawn(room);
  const radius = CONFIG.movement.isoHeight/(2*CONFIG.camera.aimZoom);
  const built = buildRoom(visibleRoom, palette, THREE, {
    ...(initial&&roomId===MAIN_ROOM?{initialModelOrigin:origin,initialModelRadius:radius}:{}),
    // Called asynchronously, after the synchronous mount. Object identity
    // distinguishes a reload from an earlier visit to the same room id.
    characterRoom: roomId===MAIN_ROOM ? {
      live:node=>session.built===built && node.parent===built.group && built.group.parent===session.scene,
      origin:()=>session.modelView?.origin?.() ?? origin,
      radius, renderer:session.renderer, view:session.modelView
    } : null
  });
  // Preload only the unique turret template while entering Arrival; no hidden
  // models, per-frame animation updates or extra render passes.
  if(room.id==='loc_main'&&room.arrivalSecurity?.bays?.length)
    loadModel('assets/models/enemies/turret/turret.glb').catch(()=>{});

  /* Слияние статической геометрии делает сама сборка по концу сборки
     (./builder.js: mergeStatic, ./fabrics/merge.js); здесь — только отчёт для
     замера: сколько групп слито и как изменилось число мешей (оно же число
     вызовов отрисовки у статики). Модели .glb приходят позже и сливаются
     каждая по готовности — в before/after они не входят. */
  const merged = built.merge;
  if (merged && merged.removed > 0) {
    console.log('[merge]', merged.groupCount, 'групп,', merged.before, '→', merged.after);
  }

  /* предупреждения сборки мира (например, переход в ещё не прочитанный
     модуль) идут в общий список комнаты */
  for (const text of Array.isArray(world.warnings) ? world.warnings : []) built.warnings.push(text);

  /* Комната стоит на своей палубе: группа сдвигается на уровень палубы
     (deckY: level × высота этажа). Внутри группы всё считается от нуля, как и
     раньше, поэтому палуба 0 (все прочие комнаты) не двигается вовсе. */
  built.group.position.y = deckY(room);

  session.scene.add(built.group);
  built.group.updateMatrixWorld(true);   /* габариты стен считаются по мировым матрицам */

  /* свет ставится после комнаты: акценты ищут узлы пропсов в сцене. Смещение
     палубы уходит и в него — полосы и акценты светят в стены своей палубы.
     Свой свет комнаты (room.light из world/<модуль>.json) передаётся явно и
     накладывается на узел модуля поверх (./lighting3.js: withRoomLight).
     Узла раскладки нет (pickLighting3 → null): setupLighting3 свет не ставит,
     предупреждение уходит в список комнаты — комната тёмная, но собранная. */
  const lightCfg = pickLighting3(room, function (text) { built.warnings.push(text); });
  const lighting = setupLighting3(session.scene, room, palette, lightCfg, THREE,
    built.group.position.y, room.light);
  /* экспозиция: главная — комнаты (lighting.exposure), если её нет — запасная из
     config.json. Ставится здесь, потому что рендер есть только у вызывающего:
     без этой строки после комнаты без своего exposure в рендере осталось бы
     значение прошлой комнаты, и кадр зависел бы от истории переходов. */
  const exposure = Number.isFinite(lighting.exposure) ? lighting.exposure : DEFAULT_EXPOSURE;
  if (session.renderer && Number.isFinite(exposure)) {
    session.renderer.toneMappingExposure = exposure;
  }

  /* переходы: двери комнаты получают свои links, смена комнаты — в enterRoom() */
  const transitions = setupTransitions(world, built, requestEnterRoom);
  for (const text of transitions.warnings) built.warnings.push(text);

  aimCamera(session.controls?.object || session.camera, session.controls, room);

  const transit=visibleRoom.npcs?.find(n=>n.id==='vonom'&&(n.routine?.role==='medical-transit'||n.routine?.arriving));
  World.vonomTransit=!!transit;
  fillWorld(built, transit?visibleRoom:room, roomId);
  World.exitRadius = transitions.radius;
  if (slice && built.props.main_door) {
    mountR7Slice(built, slice);
    if (built.sliceWalls) fitArrivalHall(room, built);
  }
  /* Оставить свет раскладки и локальные источники комнаты. */
  const ownLights = lighting.lights.concat(built.lights);
  dropAlienLights(session.scene, ownLights, function (text) { built.warnings.push(text); });
  World.updateCutaway = createCutaway(room, built, session.scene);
  World.deckReflection = createDeckReflection(room, built, ownLights, lighting.strips);
  if (World.deckReflection) setCharacterDeck(session.scene, World.deckReflection);

  session.built = built;
  session.lighting = lighting;
  session.transitions = transitions;
  session.roomId = roomId;

  return { room, built, lighting, transitions };
}

/* ── точка прибытия ────────────────────────────────────────────────────── */
/* Точка прибытия всегда внутри прямоугольника комнаты назначения: палуба даёт
   только высоту (y), а x/z — тот же план, и спавн, снятый с чужого плана,
   увёл бы героя за стены новой комнаты. Комната без габаритов (w/d нет) —
   точка остаётся как есть: притягивать её некуда. */
function clampToRoom(room, x, z) {
  const rect = room && room.rect && typeof room.rect === 'object' ? room.rect : {};
  const hw = (Number.isFinite(rect.w) ? rect.w : 0) / 2;
  const hd = (Number.isFinite(rect.d) ? rect.d : 0) / 2;
  if (!(hw > 0) || !(hd > 0)) return { x, z };
  const cx = Number.isFinite(rect.x) ? rect.x : 0;
  const cz = Number.isFinite(rect.z) ? rect.z : 0;
  return {
    x: Math.min(Math.max(x, cx - hw), cx + hw),
    z: Math.min(Math.max(z, cz - hd), cz + hd)
  };
}

/**
 * Переход в другую комнату: дочитывает модуль комнаты назначения (если он
 * ещё не в памяти), собирает её buildRoom, ставит свет setupLighting3 и только
 * потом снимает прежнюю — вместе с её ресурсами. Точку прибытия — spawn из
 * перехода (иначе spawn комнаты) — отдаёт движку: позицию героя знает только он.
 * @param {object|string} target { roomId, spawn } из ./transitions.js либо id комнаты
 * @returns {Promise<{ room: object, spawn: { x: number, z: number, facing: number,
 *   level: number, y: number }, warnings: string[] }|null>} null, если комната
 *   уже в кадре либо смена уже идёт. level — палуба комнаты, y — уровень этой
 *   палубы в мире: героя ставит движок, он и берёт y, чтобы встать на пол
 *   прибывшей палубы.
 */
// A loaded save supersedes room work that has not committed yet.
export function supersedeRoomTransition() {
  ++session.transitionEpoch;
  return session.transitionDone;
}

export async function enterRoom(target) {
  if (!session.scene) throw new Error('[world/index] enterRoom вызван до mountWorldNew');
  const link = target && typeof target === 'object' ? target : null;
  /* от переходов приходит { roomId, spawn }; голый link из данных — через toRoom */
  const roomId = link ? (link.roomId || link.toRoom) : target;
  if (typeof roomId !== 'string' || roomId === '') {
    throw new Error('[world/index] переход без комнаты назначения');
  }
  if (roomId === session.roomId) return null;   /* уже здесь: сборка не нужна */
  if (session.entering) return null;            /* смена уже идёт */
  session.entering = true;
  const epoch = session.transitionEpoch;
  let finish;
  session.transitionDone = new Promise(resolve => { finish = resolve; });
  try {
    /* модуль комнаты цели читается только сейчас — до этого он не в памяти */
    const room = await ensureRoom(roomId);
    if (!room) throw new Error('[world/index] в данных мира нет комнаты «' + roomId + '»');
    /* переходы новой комнаты должны вести в известные комнаты: двери цели
       перехода разрешаются здесь, а не в момент нажатия */
    await ensureExits(roomId);

    const [world, slice] = await Promise.all([loadWorld({ modules: loadedModules() }), loadR7Slice(roomId)]);
    if (epoch !== session.transitionEpoch) return null;
    disposeRoom();
    session.world = world;

    const made = buildInto(world, roomId, slice);

    const fallback = getSpawn(made.room);
    const source = link && link.spawn && typeof link.spawn === 'object' ? link.spawn : fallback;
    /* точка прибытия — внутри комнаты назначения: переход мог принести спавн с
       плана другой палубы (или старой правки), а герой обязан стоять в её
       прямоугольнике, иначе окажется за стенами и не сдвинется */
    const point = clampToRoom(made.room,
      Number.isFinite(source.x) ? source.x : fallback.x,
      Number.isFinite(source.z) ? source.z : fallback.z);
    const spawn = {
      x: point.x,
      z: point.z,
      facing: Number.isFinite(source.facing) ? source.facing : fallback.facing,
      level: Number.isFinite(made.room.level) ? made.room.level : 0,
      /* палуба комнаты задаёт высоту героя: вычисленную высоту палубы (deckY) */
      y: Number.isFinite(fallback.y) ? fallback.y : 0
    };

    if (typeof session.onEnterRoom === 'function') session.onEnterRoom(spawn, made.room);

    return { room: made.room, spawn, warnings: made.built.warnings };
  } finally {
    session.entering = false;
    session.transitionDone = null;
    finish();
  }
}

/**
 * Пересобрать комнату в кадре по текущим данным (?dev): правка файла модуля
 * или links.json приходит в игру без перезагрузки страницы. Кеш модуля к
 * этому моменту уже сброшен (loader.invalidateModule), поэтому ensureRoom
 * читает файл заново; сборка идёт тем же путём, что смена комнаты.
 * Камеру не сбрасывает: buildInto ставит её на центр комнаты (aimCamera),
 * и здесь прежнее положение возвращается — игрок продолжил бы обзор с того
 * же места. Позицию героя знает движок: он запоминает её до вызова и
 * возвращает после (src/engine.js: keepHero/putHero).
 * @returns {Promise<{ room: object, warnings: string[] }|null>} null — комната
 *   ещё не собрана либо другая смена комнаты уже идёт
 */
export async function reloadRoom() {
  if (!session.scene || !session.roomId || session.entering) return null;
  const roomId = session.roomId;
  const controls = session.controls;
  const camera = controls?.object || session.camera;
  /* камера запоминается целиком, что buildInto может изменить: положение,
     цель облёта и зум ортокамеры */
  const keep = camera && camera.position
    ? {
      position: camera.position.clone(),
      target: controls && controls.target ? controls.target.clone() : null,
      zoom: camera.isOrthographicCamera ? camera.zoom : null
    }
    : null;
  session.entering = true;
  const epoch = session.transitionEpoch;
  let finish;
  session.transitionDone = new Promise(resolve => { finish = resolve; });
  try {
    /* модуль комнаты сброшен — ensureRoom читает его файл заново */
    const room = await ensureRoom(roomId);
    if (!room) throw new Error('[world/index] в данных мира нет комнаты «' + roomId + '»');
    await ensureExits(roomId);

    const [world, slice] = await Promise.all([loadWorld({ modules: loadedModules() }), loadR7Slice(roomId)]);
    if (epoch !== session.transitionEpoch) return null;
    disposeRoom();
    session.world = world;
    /* id комнаты возвращается до сборки: если сборка упадёт на битой правке,
       следующая правка того же файла пересоберёт эту же комнату, а не
       оставит игру без комнаты до перезагрузки страницы */
    session.roomId = roomId;

    const made = buildInto(world, roomId, slice);

    if (keep) {
      camera.position.copy(keep.position);
      if (keep.target && controls && controls.target) controls.target.copy(keep.target);
      if (keep.zoom !== null) { camera.zoom = keep.zoom; camera.updateProjectionMatrix(); }
      if (controls && typeof controls.update === 'function') controls.update();
    }

    return { room: made.room, warnings: made.built.warnings };
  } finally {
    session.entering = false;
    session.transitionDone = null;
    finish();
  }
}

/**
 * Нажатие взаимодействия на объект. Если это дверь с переходом, герой в
 * радиусе и его допуск не ниже требуемого — room меняет enterRoom(), а
 * возвращается link перехода. Допуск ниже нужного уровня — отказано:
 * @param {string} tag тег интерактивного объекта (двери)
 * @param {{ x: number, z: number }} heroPos позиция героя в мировых координатах
 * @param {number} [access] текущий уровень допуска героя (MaskLink); нет —
 *   считается 0. Уровень живёт в состоянии игрока, мир его не читает сам.
 * @returns {object|null} link, если переход состоялся; отказ { denied, access,
 *   text }, если не хватает допуска; null, если двери с переходом нет или
 *   герой не в радиусе
 */
export function triggerTransition(tag, heroPos, access) {
  const transitions = session.transitions;
  if (!transitions || typeof transitions.trigger !== 'function') return null;
  return transitions.trigger(tag, heroPos, access);
}

/**
 * Монтирует комнату нового рендера в сцену и заполняет World движка. Читается
 * только модуль стартовой комнаты (и модули, в которых стоят двери назначения
 * её переходов); остальные файлы станции — при переходе в них.
 * @param {object} scene THREE.Scene движка
 * @param {object} renderer THREE.WebGLRenderer движка — из света берётся
 *   exposure (renderer.toneMappingExposure)
 * @param {object} [camera] THREE.Camera движка — камера облёта ставится на комнату
 * @param {object} [controls] OrbitControls движка — цель под курсором/камерой
 * @param {{ onEnterRoom?: function(object, object): void }} [options]
 *   onEnterRoom(spawn, room) — колбэк движка: куда поставить героя после
 *   прибытия в другую комнату. Без него комната меняется, герой остаётся.
 * @returns {Promise<{ room: object, spawn: { x: number, z: number, facing: number,
 *     level: number, y: number },
 *   colliders: Array<{type: string, x0: number, x1: number, z0: number, z1: number,
 *     x: number, z: number, w: number, d: number}>,
 *   props: Object<string, object>, warnings: string[],
 *   lights: Array<object>, disposeLighting: function(): void, exposure: number|null }>}
 *   room — собранная комната (?room=<id> либо loc_main), spawn — куда ставить
 *   героя (spawn комнаты, иначе центр rect): позицию героя знает движок.
 *   level и y — палуба комнаты и её уровень в мире (../loader.js: deckY).
 *   lights и disposeLighting — свет комнаты из lighting3: снять его при смене
 *   комнаты нужно этим dispose, а не сборкой сцены заново
 */
export async function mountWorldNew(scene, renderer, camera, controls, options) {
  if (!scene || typeof scene.add !== 'function') throw new Error('[world/index] не передана сцена');

  const hooks = options && typeof options === 'object' ? options : {};
  session.scene = scene;
  session.renderer = renderer || null;
  session.modelView = hooks.modelView;
  session.camera = camera || null;
  session.controls = controls || null;
  session.onEnterRoom = typeof hooks.onEnterRoom === 'function' ? hooks.onEnterRoom : null;
  session.selectNPCs = typeof hooks.selectNPCs === 'function' ? hooks.selectNPCs : null;
  session.npcMemory=createNpcRoomMemory(hooks.npcMemory||{enabled:()=>false});
  session.selectEnemies = typeof hooks.selectEnemies === 'function' ? hooks.selectEnemies : null;
  session.selectObjects = typeof hooks.selectObjects === 'function' ? hooks.selectObjects : null;

  const roomId = await startRoomId();
  await ensureExits(roomId);

  const [world, slice] = await Promise.all([loadWorld({ modules: loadedModules() }), loadR7Slice(roomId)]);
  session.world = world;

  const made = buildInto(world, roomId, slice, true);

  return {
    room: made.room,
    spawn: getSpawn(made.room),
    colliders: World.colliders,
    props: made.built.props,
    warnings: made.built.warnings,
    lights: made.lighting.lights,
    disposeLighting: made.lighting.dispose,
    exposure: made.lighting.exposure
  };
}

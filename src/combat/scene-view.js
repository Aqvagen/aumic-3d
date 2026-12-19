/* ══════════════════════════════════════════════════════════════════════════
   src/combat/scene-view.js · рендер и эффекты боевой сцены.
   Только представление: сетка и подсветка на полу, линии под курсором,
   полоски/цифры HP и урона, эффект выстрела, модели юнитов на полу.
   Состояние боя принадлежит движку и читается через геттеры state
   ({ battle, heroes, enemies, ... }); запись наружу идёт колбэками
   (callbacks.onLead / onFace / sfx). engine.js сюда не импортируется.
   Числа — из CONFIG (config.json → combat/movement), тексты и правила боя
   сюда не приходят: экран и ядро считают их сами.
   ══════════════════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import {
  BATTLE_NEIGHBOURS, cellAtPoint, cellCentreOf, battleLineOfSight,
  battleShotIsMelee, nearestLivingHeroOf, nearestLivingEnemyOf, shortest
} from './scene.js';

const bcNum = (value, fallback) => (Number.isFinite(value) ? value : fallback);

export function createBattleView(options = {}) {
  const scene = options.scene;
  const config = options.config && typeof options.config === 'object' ? options.config : {};
  const combatData = options.combatData && typeof options.combatData === 'object' ? options.combatData : {};
  const state = options.state && typeof options.state === 'object' ? options.state : {};
  const callbacks = options.callbacks && typeof options.callbacks === 'object' ? options.callbacks : {};

  /* ── числа экрана боя из данных ── */
  const BC = config.combat || {};
  const BC_CELLS = BC.cells && typeof BC.cells === 'object' ? BC.cells : {};
  const BC_GRID = BC.grid && typeof BC.grid === 'object' ? BC.grid : {};
  const BC_BARS = BC.bars && typeof BC.bars === 'object' ? BC.bars : {};
  const BC_FX = BC.fx && typeof BC.fx === 'object' ? BC.fx : {};
  const BC_PATH = BC.pathLine && typeof BC.pathLine === 'object' ? BC.pathLine : {};
  const BC_AIM = BC.aimLine && typeof BC.aimLine === 'object' ? BC.aimLine : {};
  const movement = config.movement || {};
  /* Плавное движение модели врага к клетке юнита и разворот: темп по dt. */
  const MOVE_LERP = bcNum(BC.enemyMoveLerp, 12);
  const MOVE_SNAP = bcNum(BC.enemyMoveSnapM, .02);
  const TURN_MIN = bcNum(BC.enemyTurnMinM, .05);
  const TURN_LERP = bcNum(BC.enemyTurnLerp, 12);
  /* Высота линии прицела, линии врага и вылета трассера над палубой боя (м). */
  const AIM_HEIGHT = bcNum(BC.aimHeightM, 1.45);

  /* ── состояние вида ── */
  let overlay = null;             /* THREE.Group: линии сетки и подсветка */
  let layers = null;              /* вид подсветки → меш */
  const watchMeshes = new Map();   /* id сектора → меш */
  const decoyMeshes = new Map();  /* id голограммы → группа */
  const coverMeshes = new Map();  /* id переносного укрытия → меш */
  let fxGroup = null;
  let fxPathLine = null;           /* маршрут со стрелками */
  let fxAimLine = null;            /* линия выстрела по врагу под курсором */
  let fxMats = null;              /* материалы линий, вспышки и искр на бой */
  const fxItems = [];             /* живые эффекты: { node, age, ttl, update } */
  let barClock = 0;               /* секунды боя: мигание лежачего на полоске */

  const battleOf = () => state.battle || null;
  const heroesOf = () => state.heroes || {};
  const enemiesOf = () => state.enemies || {};
  const deckYOf = () => (Number.isFinite(state.deckY) ? state.deckY : 0);
  const screenOf = () => state.screen || null;

  /* ── сетка и подсветка на полу ── */
  /* Цвет и прозрачность вершин позволяют совместить разреженную заливку,
     мягкий переход и чёткую границу в одном вызове на весь слой. */
  const painted = new WeakMap();
  const edgeM = bcNum(BC_GRID.edgeM, .035);
  const insetM = bcNum(BC_GRID.insetM, .085);
  const cornerM = bcNum(BC_GRID.cornerM, .21);

  function floorMaterial(style) {
    return new THREE.MeshBasicMaterial({
      color: style.color || '#66d9ed', transparent: true, vertexColors: true,
      side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false
    });
  }

  function makeCellLayer(kind) {
    const style = BC_CELLS[kind] || {};
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), floorMaterial(style));
    mesh.name = 'battle:' + kind;
    mesh.position.y = bcNum(style.lift, .02);
    mesh.renderOrder = kind === 'move' || kind === 'charge' ? 3 : kind === 'cover' ? 4 : 5;
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }

  /* Обновление буферов без замены атрибутов на каждом движении мыши.
     При росте нужна новая геометрия, прежнюю освобождаем целиком. */
  function upload(mesh, positions, colors) {
    const count = positions.length / 3;
    mesh.visible = count > 0;
    if (!count) { mesh.geometry.setDrawRange(0, 0); return; }
    let geo = mesh.geometry;
    if (!geo.attributes.position || geo.attributes.position.count < count) {
      const capacity = THREE.MathUtils.ceilPowerOfTwo(count);
      geo.dispose();
      mesh.geometry = geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 3), 3)
        .setUsage(THREE.DynamicDrawUsage));
      if (colors) geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(capacity * 4), 4)
        .setUsage(THREE.DynamicDrawUsage));
    }
    const attrs = geo.attributes;
    attrs.position.array.set(positions);
    attrs.position.needsUpdate = true;
    if (colors) {
      attrs.color.array.set(colors);
      attrs.color.needsUpdate = true;
    }
    geo.setDrawRange(0, count);
  }

  function floorBatch(mesh) {
    const points = [], colors = [];
    function vertex(x, z, a) {
      points.push(x, 0, z);
      colors.push(1, 1, 1, a);
    }
    function band(x, z, dx, dz, wx, wz, alpha, fade = alpha) {
      vertex(x, z, alpha);
      vertex(x + dx, z + dz, alpha);
      vertex(x + dx + wx, z + dz + wz, fade);
      vertex(x, z, alpha);
      vertex(x + dx + wx, z + dz + wz, fade);
      vertex(x + wx, z + wz, fade);
    }
    function stroke(x, z, tx, tz, width, alpha) {
      const dx = tx - x, dz = tz - z;
      const len = Math.hypot(dx, dz);
      if (!len) return;
      const wx = -dz / len * width, wz = dx / len * width;
      band(x - wx / 2, z - wz / 2, dx, dz, wx, wz, alpha);
    }
    function brackets(rect, alpha) {
      const { x0, x1, z0, z1 } = rect;
      const size = Math.min(x1 - x0, z1 - z0);
      const inset = Math.min(insetM, size / 6);
      const arm = Math.min(cornerM, size / 4), width = Math.min(edgeM, arm);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const x = (sx > 0 ? x0 : x1) + sx * inset;
        const z = (sz > 0 ? z0 : z1) + sz * inset;
        band(x, z, sx * arm, 0, 0, sz * width, alpha);
        band(x, z, 0, sz * arm, sx * width, 0, alpha);
      }
    }
    return { band, stroke, brackets, commit: () => upload(mesh, points, colors) };
  }

  /* Крайняя клетка ceil(w / cell) может выходить за пределы палубы. */
  function bounds(grid, cell) {
    const half = grid.cell / 2;
    const { x, z } = cellCentreOf(grid, cell.i, cell.j);
    const box = state.rectBox;
    const x0 = Math.max(x - half, box?.x0 ?? -Infinity), x1 = Math.min(x + half, box?.x1 ?? Infinity);
    const z0 = Math.max(z - half, box?.z0 ?? -Infinity), z1 = Math.min(z + half, box?.z1 ?? Infinity);
    return x1 > x0 && z1 > z0 ? { x0, x1, z0, z1 } : null;
  }

  function setCellLayer(kind, cells, grid) {
    const mesh = layers[kind], style = BC_CELLS[kind] || {};
    const ids = new Set();
    for (const cell of cells || []) {
      if (cell && cell.i >= 0 && cell.j >= 0 && cell.i < grid.w && cell.j < grid.h) {
        ids.add(cell.j * grid.w + cell.i);
      }
    }
    const last = painted.get(mesh);
    if (last && last.size === ids.size && [...ids].every(id => last.has(id))) return;
    painted.set(mesh, ids);
    const batch = floorBatch(mesh);
    const a = bcNum(style.opacity, .2);
    for (const id of ids) {
      const i = id % grid.w, j = Math.floor(id / grid.w);
      const rect = bounds(grid, { i, j });
      if (!rect) continue;
      const { x0, x1, z0, z1 } = rect;
      const w = x1 - x0, d = z1 - z0, size = Math.min(w, d);
      if (kind === 'target' || kind === 'blocked') {
        batch.brackets(rect, a);
        if (kind === 'blocked') {
          const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
          const r = Math.min(cornerM, size / 4);
          for (const s of [-1, 1]) batch.stroke(x - r, z - s * r, x + r, z + s * r, Math.min(edgeM, r), a);
        }
      } else if (kind === 'cover') {
        /* Значок щита только у клеток, помеченных ядром как укрытия. */
        const r = Math.min(bcNum(style.radiusM, .105), size / 5);
        const x = (x0 + x1) / 2, z = z0 + 2 * r;
        const width = Math.min(edgeM, r);
        batch.stroke(x - r, z - r, x + r, z - r, width, a);
        for (const s of [-1, 1]) {
          batch.stroke(x + s * r, z - r, x + s * r, z, width, a);
          batch.stroke(x + s * r, z, x, z + r, width, a);
        }
      } else {
        /* Контур только на границе множества, включая отверстия у препятствий. */
        batch.band(x0, z0, w, 0, 0, d, a);
        const edge = Math.min(edgeM, size / 2);
        const fade = Math.min(bcNum(BC_GRID.fadeM, .14), size / 2);
        const rim = (x, z, dx, dz, nx, nz) => {
          batch.band(x, z, dx, dz, nx * fade, nz * fade, bcNum(BC_GRID.fadeOpacity, .23), 0);
          batch.band(x, z, dx, dz, nx * edge, nz * edge, bcNum(BC_GRID.edgeOpacity, .82));
        };
        if (i === 0 || !ids.has(id - 1)) rim(x0, z0, 0, d, 1, 0);
        if (i === grid.w - 1 || !ids.has(id + 1)) rim(x1, z0, 0, d, -1, 0);
        if (!ids.has(id - grid.w)) rim(x0, z0, w, 0, 0, 1);
        if (!ids.has(id + grid.w)) rim(x0, z1, w, 0, 0, -1);
      }
    }
    batch.commit();
  }

  /* Один указатель направления текущего хода. Он следует за моделью,
     пока она плавно доходит до позиции ядра. */
  function turnPointer(unit) {
    if (!layers) return;
    const mesh = layers.turn;
    if (!unit || unit.dead || unit.downed) { mesh.visible = false; return; }
    const node = unitNode(unit.id);
    const pos = node?.position || unit;
    const style = BC_CELLS.turn || {};
    if (!mesh.geometry.attributes.position) {
      const batch = floorBatch(mesh);
      const z = bcNum(style.radiusM, .49), r = bcNum(style.armM, .14);
      for (const s of [-1, 1]) batch.stroke(s * r, z - r, 0, z, edgeM, bcNum(style.opacity, 1));
      batch.commit();
    }
    mesh.visible = true;
    mesh.material.color.set(unit.kind === 'hero' ? style.color || '#ffbf65' : BC_CELLS.target?.color || '#ff735c');
    mesh.position.x = pos.x;
    mesh.position.z = pos.z;
    mesh.rotation.y = node?.rotation.y ?? bcNum(unit.facing, 0);
  }

  /* Сетка 1 м на весь прямоугольник боя: один LineSegments на бой. Линии тоже
     обрезаны рамкой комнаты — сетка не рисует полосу за стеной. */
  function buildBattleGridLines(grid) {
    const lift = bcNum(BC_GRID.lift, .012);
    const points = [];
    const pushLine = (x0, z0, x1, z1) => { points.push(x0, 0, z0, x1, 0, z1); };
    const box = state.rectBox;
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

  function buildOverlay() {
    const battle = battleOf();
    if (!battle || !battle.grid || overlay) return;
    overlay = new THREE.Group();
    overlay.name = 'battle:overlay';
    /* слой подсветки не участвует в выборе цели лучом: он лежит на полу между
       камерой и моделями и перехватывал бы клик по врагу */
    overlay.userData.noPick = true;
    overlay.position.y = deckYOf();
    scene.add(overlay);
    overlay.add(buildBattleGridLines(battle.grid));
    layers = {
      move: makeCellLayer('move'),
      cover: makeCellLayer('cover'),
      turn: makeCellLayer('turn'),
      target: makeCellLayer('target'),
      blocked: makeCellLayer('blocked'),
      /* клетки рывка: их же подсвечивает выбор способности с effect.pickCell */
      charge: makeCellLayer('charge')
    };
    for (const key of Object.keys(layers)) overlay.add(layers[key]);
    overlay.scale.set(1, 1, 1);
  }

  function dropOverlay() {
    if (!overlay) return;
    overlay.traverse(function (node) {
      if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
      if (node.material && typeof node.material.dispose === 'function') node.material.dispose();
    });
    scene.remove(overlay);
    overlay = null;
    layers = null;
  }

  /* Слои подсветки: движок решает, какие клетки показать, вид только рисует. */
  function setLayers(next) {
    if (!layers) return;
    const battle = battleOf();
    if (!battle || !battle.grid) return;
    const data = next && typeof next === 'object' ? next : {};
    for (const kind of ['move', 'charge', 'cover', 'target', 'blocked']) {
      setCellLayer(kind, data[kind], battle.grid);
    }
    turnPointer(battle.current?.());
    if (layers.target.visible) {
      const focused = (battle.units || []).find(unit => {
        if (unit.dead) return false;
        const cell = cellAtPoint(battle.grid, unit.x, unit.z);
        return cell && painted.get(layers.target).has(cell.j * battle.grid.w + cell.i);
      });
      const kind = layers.charge.visible ? 'charge' : focused?.kind === 'hero' ? 'move' : 'target';
      if (kind === 'target') layers.target.material.color.set(BC_CELLS.target?.color || '#ff735c');
      else layers.target.material.color.copy(layers[kind].material.color);
    }
  }

  /* Сектора опорного огня: список { id, points, color, opacity }. Один меш на
     id, лишние убираются; полигон из scene.sectorPolygon. */
  function setWatch(list) {
    const items = Array.isArray(list) ? list : [];
    const alive = new Set();
    for (const item of items) {
      if (!item || !Array.isArray(item.points) || item.points.length < 3) continue;
      const id = item.id || 'watch';
      alive.add(id);
      let mesh = watchMeshes.get(id);
      if (!mesh) {
        mesh = new THREE.Mesh(
          new THREE.BufferGeometry(),
          new THREE.MeshBasicMaterial({
            color: '#ffd166', transparent: true, opacity: .22,
            side: THREE.DoubleSide, depthWrite: false
          })
        );
        mesh.name = 'battle:watchSector:' + id;
        mesh.renderOrder = 6;
        mesh.frustumCulled = false;
        scene.add(mesh);
        watchMeshes.set(id, mesh);
      }
      mesh.position.y = deckYOf() + 0.03;
      mesh.material.color.set(item.color || '#ffd166');
      mesh.material.opacity = bcNum(item.opacity, .22);
      const positions = [];
      const origin = item.points[0];
      for (let i = 1; i < item.points.length - 1; i += 1) {
        positions.push(
          origin.x, 0, origin.z,
          item.points[i].x, 0, item.points[i].z,
          item.points[i + 1].x, 0, item.points[i + 1].z
        );
      }
      mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      mesh.visible = true;
    }
    for (const [id, mesh] of watchMeshes) {
      if (alive.has(id)) continue;
      scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
      watchMeshes.delete(id);
    }
  }

  function clearWatch() {
    for (const [, mesh] of watchMeshes) {
      scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
    }
    watchMeshes.clear();
  }

  /* ── эффекты выстрела и линии наведения ──────────────────────────────────
     Всё процедурное: файлов нет, геометрия создаётся в момент выстрела и
     уходит по своему сроку (config.combat.fx.*Ms). Сроки тикают по dt. */
  function fxLineMaterial(color, width) {
    return new THREE.LineBasicMaterial({
      color: new THREE.Color(typeof color === 'string' && color ? color : '#ffffff'),
      linewidth: bcNum(width, 1),
      transparent: true,
      depthTest: false,
      depthWrite: false
    });
  }

  function buildFx() {
    if (fxGroup) return fxGroup;
    const tracerColor = typeof BC_FX.tracerColor === 'string' ? BC_FX.tracerColor : '#ffe9b0';
    const flashColor = typeof BC_FX.flashColor === 'string' ? BC_FX.flashColor : '#fff4d0';
    const aimColor = typeof BC_AIM.color === 'string' ? BC_AIM.color : '#4dff9a';
    const aimBlocked = typeof BC_AIM.blockedColor === 'string' ? BC_AIM.blockedColor : '#ff4d4d';
    fxMats = {
      path: floorMaterial(BC_PATH),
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
    fxGroup = new THREE.Group();
    fxGroup.name = 'battle:fx';
    fxGroup.userData.noPick = true;
    fxPathLine = new THREE.Mesh(new THREE.BufferGeometry(), fxMats.path);
    fxPathLine.name = 'battle:path';
    fxPathLine.frustumCulled = false;
    fxPathLine.renderOrder = 9;
    fxPathLine.userData.noPick = true;
    fxPathLine.visible = false;
    fxAimLine = new THREE.LineSegments(new THREE.BufferGeometry(), fxMats.aim);
    fxAimLine.name = 'battle:aim';
    fxAimLine.frustumCulled = false;
    fxAimLine.renderOrder = 9;
    fxAimLine.userData.noPick = true;
    fxAimLine.visible = false;
    fxGroup.add(fxPathLine);
    fxGroup.add(fxAimLine);
    scene.add(fxGroup);
    return fxGroup;
  }

  function dropFx() {
    fxItems.length = 0;
    if (fxGroup) {
      fxGroup.traverse(function (node) {
        if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
      });
      scene.remove(fxGroup);
    }
    fxGroup = null;
    fxPathLine = null;
    fxAimLine = null;
    if (fxMats) {
      for (const key of Object.keys(fxMats)) {
        const mat = fxMats[key];
        if (mat && typeof mat.dispose === 'function') mat.dispose();
      }
      fxMats = null;
    }
  }

  /* Снять один эффект: из группы, из списка и с освобождением его геометрии.
     Материалы общие на бой — они живут до конца боя. */
  function fxRemove(item) {
    const at = fxItems.indexOf(item);
    if (at >= 0) fxItems.splice(at, 1);
    const node = item.node;
    if (!node) return;
    if (node.parent) node.parent.remove(node);
    if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
  }

  /* Завести эффект: срок ttl секунд, update(dt, node) — своя анимация (искры).
     Одновременно живых объектов не больше config.combat.fx.maxActive. */
  function fxAdd(node, ttl, update) {
    buildFx();
    const max = Math.max(1, Math.round(bcNum(BC_FX.maxActive, 8)));
    while (fxItems.length >= max) fxRemove(fxItems[0]);
    node.renderOrder = 10;
    node.userData.noPick = true;
    fxGroup.add(node);
    fxItems.push({ node, age: 0, ttl: Math.max(0, ttl) / 1000, update: update || null });
  }

  function fxLineBetween(from, to, material) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      from.x, from.y, from.z, to.x, to.y, to.z
    ]), 3));
    const line = new THREE.Line(geometry, material);
    line.frustumCulled = false;
    return line;
  }

  function fxTracer(from, to) {
    buildFx();
    fxAdd(fxLineBetween(from, to, fxMats.tracer), bcNum(BC_FX.tracerMs, 150), null);
  }

  function fxFlash(point) {
    buildFx();
    const sprite = new THREE.Sprite(fxMats.flash);
    const size = bcNum(BC_FX.flashSizeM, .32);
    sprite.scale.set(size, size, 1);
    sprite.position.set(point.x, point.y, point.z);
    fxAdd(sprite, bcNum(BC_FX.flashMs, 80), null);
  }

  function fxSparks(point) {
    buildFx();
    const count = Math.max(0, Math.round(bcNum(BC_FX.sparkCount, 6)));
    if (!count) return;
    const speed = bcNum(BC_FX.sparkSpeed, 2.4);
    const positions = new Float32Array(count * 3);
    const velocity = new Float32Array(count * 3);
    for (let k = 0; k < count; k += 1) {
      let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-6) { dx = 0; dy = 1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
      velocity[k * 3] = dx * speed;
      velocity[k * 3 + 1] = dy * speed;
      velocity[k * 3 + 2] = dz * speed;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(geometry, fxMats.spark);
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
  function updateFx(dt) {
    if (!fxItems.length) return;
    for (let i = fxItems.length - 1; i >= 0; i -= 1) {
      const item = fxItems[i];
      item.age += dt;
      if (item.update) item.update(dt, item.node);
      if (item.age >= item.ttl) fxRemove(item);
    }
  }

  /* Выстрел: трассер из ствола в цель, вспышка у ствола, искры в точке
     попадания. Ближний бой — одна вспышка у цели. Цель своей стороны
     (лечение, бафф) — не выстрел. */
  function shotFx(shooterId, targetId, weaponId, abilityId) {
    const battle = battleOf();
    if (!battle) return;
    const shooter = battle.unit(shooterId);
    const target = battle.unit(targetId);
    if (!shooter || !target || shooter.side === target.side) return;
    if (typeof callbacks.sfx === 'function') callbacks.sfx('shot');
    const deck = deckYOf();
    const muzzle = { x: shooter.x, y: deck + AIM_HEIGHT, z: shooter.z };
    const impact = { x: target.x, y: deck + bcNum(BC_FX.chestM, 1.2), z: target.z };
    const cell = battle.grid ? battle.grid.cell : 0;
    if (battleShotIsMelee(shooter, weaponId, abilityId, combatData, cell)) { fxFlash(impact); return; }
    fxTracer(muzzle, impact);
    fxFlash(muzzle);
    fxSparks(impact);
  }

  /* Линия врага по его выстрелу: видно, кто в кого бьёт. Живёт
     config.combat.aimLine.enemyMs, цвет — по прямой видимости. */
  function enemyLine(shooter, target) {
    const battle = battleOf();
    if (!battle || !shooter || !target || shooter.side === target.side) return;
    buildFx();
    const lift = deckYOf() + AIM_HEIGHT;
    const from = { x: shooter.x, y: lift, z: shooter.z };
    const to = { x: target.x, y: lift, z: target.z };
    const los = battleLineOfSight(shooter, target, null, {
      grid: battle.grid,
      hasLineOfSight: (x, z, tx, tz) => battle.hasLineOfSight(x, z, tx, tz)
    });
    fxAdd(fxLineBetween(from, to, los ? fxMats.aim : fxMats.aimBlocked),
      bcNum(BC_AIM.enemyMs, 600), null);
  }

  /* ── линии под курсором: маршрут и линия выстрела ── */
  function hideTargeting() {
    if (fxPathLine) fxPathLine.visible = false;
    if (fxAimLine) fxAimLine.visible = false;
  }

  /* Маршрут получает готовую последовательность из battlePathCells. Цена
     остаётся в интерфейсе, доступность проверяем по уже полученному слою. */
  function pathLine(cells) {
    const grid = battleOf()?.grid;
    if (!layers || !grid || !cells || cells.length < 2) { hideTargeting(); return; }
    buildFx();
    fxAimLine.visible = false;
    const end = cells[cells.length - 1];
    const reachable = painted.get(layers.move)?.has(end.j * grid.w + end.i);
    fxPathLine.material.color.set(reachable ? BC_PATH.color || '#bcf5ff' : BC_PATH.exhaustedColor || '#ffa055');
    fxPathLine.position.y = deckYOf() + bcNum(BC_PATH.lift, .04);
    const last = painted.get(fxPathLine);
    if (last?.length === cells.length && cells.every((c, k) => last[k] === c.j * grid.w + c.i)) {
      fxPathLine.visible = fxPathLine.geometry.drawRange.count > 0;
      return;
    }
    painted.set(fxPathLine, cells.map(c => c.j * grid.w + c.i));
    const batch = floorBatch(fxPathLine);
    const a = bcNum(BC_PATH.opacity, .95);
    let prev = null;
    for (const cell of cells) {
      const rect = bounds(grid, cell);
      if (!rect) { prev = null; continue; }
      const x = (rect.x0 + rect.x1) / 2, z = (rect.z0 + rect.z1) / 2;
      if (prev) {
        const dx = x - prev.x, dz = z - prev.z;
        const len = Math.hypot(dx, dz);
        if (len) {
          const ux = dx / len, uz = dz / len;
          const arrow = Math.min(bcNum(BC_PATH.headM, .13), len / 4);
          const width = Math.min(bcNum(BC_PATH.widthM, .036), arrow);
          const tipX = prev.x + dx * bcNum(BC_PATH.headAt, .68);
          const tipZ = prev.z + dz * bcNum(BC_PATH.headAt, .68);
          batch.stroke(prev.x, prev.z, tipX, tipZ, width, a);
          for (const s of [-1, 1]) {
            batch.stroke(tipX, tipZ, tipX - arrow * (ux + s * uz), tipZ - arrow * (uz - s * ux), width, a);
          }
        }
      }
      if (cell === end) batch.brackets(rect, a);
      prev = { x, z };
    }
    batch.commit();
  }

  /* Линия обзора касается модели на высоте прицела. Разрыв за преградой
     различим и без цвета. Решение о видимости принимает ядро боя. */
  function aimLine(fromUnit, toUnit, los) {
    if (!layers || !battleOf() || !fromUnit || !toUnit) { hideTargeting(); return; }
    buildFx();
    fxPathLine.visible = false;
    const lift = deckYOf() + AIM_HEIGHT;
    const dx = toUnit.x - fromUnit.x, dz = toUnit.z - fromUnit.z;
    const positions = [];
    const pitch = BC_AIM.pitchM > 0 ? BC_AIM.pitchM : .32;
    const count = los ? 1 : Math.max(1, Math.ceil(Math.hypot(dx, dz) / pitch));
    const fraction = los ? 1 : bcNum(BC_AIM.duty, .58);
    for (let i = 0; i < count; i++) {
      const u = i / count, v = (i + fraction) / count;
      positions.push(fromUnit.x + dx * u, lift, fromUnit.z + dz * u,
        fromUnit.x + dx * v, lift, fromUnit.z + dz * v);
    }
    fxAimLine.material = los ? fxMats.aim : fxMats.aimBlocked;
    upload(fxAimLine, positions);
  }

  /* ── полоски HP и числа урона ──
     Полоска и число «hp / maxHp» — DOM-слой экрана боя: здесь только проекция
     точки над узлом в экранные px и фаза мигания по dt. */
  function updateBars(dt) {
    const screen = screenOf();
    if (!screen || typeof screen.setUnitHp !== 'function') return;
    const battle = battleOf();
    if (!battle) { screen.setUnitHp([]); return; }
    barClock += dt;
    const lift = bcNum(BC_BARS.heightM, 2.05);
    const blink = Math.max(0, bcNum(BC_BARS.blinkMs, 500)) / 1000;
    const blinkOn = !(blink > 0) || Math.floor(barClock / blink) % 2 === 0;
    const deck = deckYOf();
    const cam = state.camera;
    if (!cam) return;
    const list = [];
    for (const unit of battle.units) {
      if (!unit || unit.dead) continue;
      const node = unitNode(unit.id);
      if (!node) continue;
      const y = Math.max(node.position.y, deck) + lift;
      const v = new THREE.Vector3(node.position.x, y, node.position.z).project(cam);
      if (!(v.z > -1 && v.z < 1)) continue;
      const downed = !!unit.downed;
      list.push({
        id: unit.id,
        x: (v.x * 0.5 + 0.5) * innerWidth,
        y: (-v.y * 0.5 + 0.5) * innerHeight,
        hp: unit.hp,
        maxHp: unit.maxHp,
        side: unit.side === 'party' ? 'party' : 'enemy',
        downed,
        dead: !!unit.dead,
        dim: downed && !blinkOn
      });
    }
    screen.setUnitHp(list);
  }

  /* Всплывающее число урона над юнитом. Точка — на высоте полоски HP над
     узлом, мир → экран проекцией камеры. Рисует только экран. */
  function hitNumber(node, amount, kind) {
    const screen = screenOf();
    const value = Math.round(Number(amount) || 0);
    if (!screen || typeof screen.hitNumber !== 'function' || !(value > 0) || !node) return;
    const cam = state.camera;
    if (!cam) return;
    const lift = bcNum(BC_BARS.heightM, 2.05);
    const y = Math.max(node.position.y, deckYOf()) + lift;
    const v = new THREE.Vector3(node.position.x, y, node.position.z).project(cam);
    if (!(v.z > -1 && v.z < 1)) return;
    screen.hitNumber({
      x: (v.x * 0.5 + 0.5) * innerWidth,
      y: (-v.y * 0.5 + 0.5) * innerHeight,
      amount: value,
      kind: kind === 'hero' ? 'hero' : 'enemy'
    });
  }

  /* ── модели юнитов на полу ── */
  function unitNode(id) {
    const hero = heroesOf()[id];
    if (hero && hero.ctl && hero.ctl.root) return hero.ctl.root;
    return enemiesOf()[id] || null;
  }

  /* Скорость узла героя в бою (м/с): её каждый кадр пишет updateNodes. Вне боя
     и для не-героя — null: там скорость своя. */
  function heroSpeed(ctl) {
    const party = state.party;
    if (!battleOf() || !party) return null;
    for (const m of party) {
      if (m.ctl === ctl) return Number.isFinite(m.battleSpeed) ? m.battleSpeed : 0;
    }
    return null;
  }

  /* Поза юнита по его клетке: в укрытии — присед (crouch) или укрытие
     (cover), иначе стойка idle. Угроза берётся с другой стороны: герою
     смотрит враг, врагу — герой. Силу укрытия отдаёт ядро — тот же прогноз,
     что видит игрок при наведении. */
  function coverPoseOf(unit) {
    const battle = battleOf();
    if (!battle || !unit) return 'idle';
    const grid = battle.grid;
    if (!grid) return 'idle';
    const cell = cellAtPoint(grid, unit.x, unit.z);
    if (!cell) return 'idle';
    const index = cell.j * grid.w + cell.i;
    if (grid.blocked[index]) return 'idle';
    const observer = unit.kind === 'hero'
      ? nearestLivingEnemyOf(battle, unit)
      : nearestLivingHeroOf(battle, unit);
    const plan = observer && typeof battle.forecast === 'function' ? battle.forecast(observer.id, unit.id) : null;
    if (plan && plan.ok === true) {
      if (plan.flanked === true) return 'idle';
      if (plan.cover === 'full') return 'cover';
      if (plan.cover === 'half') return 'crouch';
      if (plan.cover === 'none') return 'idle';
    }
    /* Запасная логика: клетка укрытия по сетке и масса со стороны угрозы. */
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
    if (!observer) return 'crouch';
    const ox = observer.x - unit.x, oz = observer.z - unit.z;
    const len = Math.hypot(ox, oz);
    let nearMass = false;
    if (len > 1e-6) {
      const ux = ox / len, uz = oz / len;
      for (const [di, dj] of BATTLE_NEIGHBOURS) {
        const ni = cell.i + di, nj = cell.j + dj;
        if (ni < 0 || nj < 0 || ni >= grid.w || nj >= grid.h) continue;
        if (!grid.blocked[nj * grid.w + ni]) continue;
        if ((di * ux + dj * uz) / Math.hypot(di, dj) > 0) { nearMass = true; break; }
      }
    }
    return nearMass ? 'cover' : 'idle';
  }

  /* Видимость узлов и клипы врага по факту смещения: сдвинулся за действие —
     бег, нет — стойка/укрытие. Позицию узла ведёт updateNodes. */
  function syncNodes() {
    const battle = battleOf();
    if (!battle) return;
    const heroes = heroesOf();
    const enemies = enemiesOf();
    const enemyPrev = state.enemyPrev;
    const dying = state.dying;
    for (const id of Object.keys(heroes)) {
      const unit = battle.unit(id);
      const member = heroes[id];
      const node = member && member.ctl ? member.ctl.root : null;
      if (!unit || !node) continue;
      node.visible = !unit.dead;
    }
    for (const id of Object.keys(enemies)) {
      const unit = battle.unit(id);
      const node = enemies[id];
      if (!unit || !node) continue;
      node.visible = !unit.dead || !!(dying && dying.has(id));
      const actor = node.userData ? node.userData.enemyActor : null;
      if (actor && typeof actor.setLocomotion === 'function' && enemyPrev) {
        const prev = enemyPrev.get(id);
        if (!unit.dead) {
          const moved = !!prev && (prev.x !== unit.x || prev.z !== unit.z);
          const moving = moved || !!(prev && prev.moving);
          actor.setLocomotion(moving ? 'run' : coverPoseOf(unit));
          enemyPrev.set(id, { x: unit.x, z: unit.z, moving });
        }
      }
    }
    const party = state.party;
    const leadUnit = Array.isArray(party) && party[0] ? battle.unit(party[0].id) : null;
    if (leadUnit && typeof callbacks.onLead === 'function') callbacks.onLead(leadUnit);
  }

  /* Голограмма-приманка: простая проекция-цилиндр и кольцо на полу. Модель
     юнита не нужна; узлы живут по battle.units (kind 'decoy'). */
  function syncDecoys() {
    const battle = battleOf();
    if (!battle) return;
    const alive = new Set();
    for (const unit of battle.units || []) {
      if (!unit || unit.kind !== 'decoy' || unit.dead) continue;
      alive.add(unit.id);
      let group = decoyMeshes.get(unit.id);
      if (!group) {
        group = new THREE.Group();
        group.name = 'battle:decoy:' + unit.id;
        const body = new THREE.Mesh(
          new THREE.CylinderGeometry(0.32, 0.46, 1.7, 12, 1, true),
          new THREE.MeshBasicMaterial({
            color: '#54e6ff', transparent: true, opacity: 0.3,
            side: THREE.DoubleSide, depthWrite: false
          })
        );
        body.position.y = 0.85;
        group.add(body);
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(0.45, 0.62, 20),
          new THREE.MeshBasicMaterial({
            color: '#9ff3ff', transparent: true, opacity: 0.45,
            side: THREE.DoubleSide, depthWrite: false
          })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.03;
        group.add(ring);
        scene.add(group);
        decoyMeshes.set(unit.id, group);
      }
      group.position.set(unit.x, deckYOf(), unit.z);
    }
    for (const [id, group] of decoyMeshes) {
      if (alive.has(id)) continue;
      scene.remove(group);
      group.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) node.material.dispose();
      });
      decoyMeshes.delete(id);
    }
  }

  function clearDecoys() {
    for (const [, group] of decoyMeshes) {
      scene.remove(group);
      group.traverse((node) => {
        if (node.geometry) node.geometry.dispose();
        if (node.material) node.material.dispose();
      });
    }
    decoyMeshes.clear();
  }

  /* Переносное укрытие: короб-баррикада на клетке из battle.portableCovers(). */
  function syncPortableCovers() {
    const battle = battleOf();
    if (!battle || typeof battle.portableCovers !== 'function') return;
    const alive = new Set();
    for (const cover of battle.portableCovers()) {
      if (!cover) continue;
      alive.add(cover.id);
      let mesh = coverMeshes.get(cover.id);
      if (!mesh) {
        const w = bcNum(cover.w, 1), d = bcNum(cover.d, 1);
        mesh = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.9, 0.95, d * 0.9),
          new THREE.MeshBasicMaterial({
            color: '#8fb7c9', transparent: true, opacity: 0.62, depthWrite: false
          })
        );
        mesh.name = 'battle:portable-cover:' + cover.id;
        mesh.position.y = 0.475;
        scene.add(mesh);
        coverMeshes.set(cover.id, mesh);
      }
      mesh.position.x = cover.x;
      mesh.position.z = cover.z;
    }
    for (const [id, mesh] of coverMeshes) {
      if (alive.has(id)) continue;
      scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
      coverMeshes.delete(id);
    }
  }

  function clearPortableCovers() {
    for (const [, mesh] of coverMeshes) {
      scene.remove(mesh);
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) mesh.material.dispose();
    }
    coverMeshes.clear();
  }

  /* Движение моделей боя к своим клеткам (unit.x/unit.z): враги подтягиваются
     lerp по dt, герои идут ровным шагом movement.run; разворот кратчайшей
     дугой. Мёртвый и лежачий не разворачиваются и не меняют позу. */
  function updateNodes(dt) {
    const battle = battleOf();
    if (!battle) return;
    syncDecoys();
    syncPortableCovers();
    const heroes = heroesOf();
    const enemies = enemiesOf();
    const enemyPrev = state.enemyPrev;
    const heroFace = state.heroFace;
    const heroPose = state.heroPose instanceof Map ? state.heroPose : (state.heroPose = new Map());
    const k = 1 - Math.exp(-MOVE_LERP * dt);
    const turnK = 1 - Math.exp(-TURN_LERP * dt);
    const runSpeed = movement.run || 0;
    for (const id of Object.keys(heroes)) {
      const unit = battle.unit(id);
      const member = heroes[id];
      const node = member && member.ctl ? member.ctl.root : null;
      if (!unit || !node) continue;
      const dx = unit.x - node.position.x, dz = unit.z - node.position.z;
      const dist = Math.hypot(dx, dz);
      const step = runSpeed * dt;
      let moving = false;
      if (dist <= MOVE_SNAP || dist <= step) {
        node.position.x = unit.x;
        node.position.z = unit.z;
      } else {
        node.position.x += dx / dist * step;
        node.position.z += dz / dist * step;
        moving = true;
      }
      member.battleSpeed = moving ? runSpeed : 0;
      const ctl = member.ctl;
      if (!unit.dead && !unit.downed && typeof ctl.setLocomotion === 'function') {
        if (moving) {
          ctl.setLocomotion('run');
          heroPose.set(id, 'run');
        } else {
          const pose = coverPoseOf(unit);
          /* у облика может не быть клипов укрытия: setLocomotion(pose) тогда
             молча выйдет, и прежний клип останется играть на месте. Сначала
             возвращаем idle, затем просим позу. */
          if (pose !== 'idle' && heroPose.get(id) !== pose) ctl.setLocomotion('idle');
          ctl.setLocomotion(pose);
          heroPose.set(id, pose);
        }
      }
      if (unit.dead || unit.downed) continue;
      let yaw = null;
      if (dist > TURN_MIN) yaw = Math.atan2(dx, dz);
      else if (Number.isFinite(unit.facing)) yaw = unit.facing;
      else {
        const faceId = heroFace && typeof heroFace.get === 'function' ? heroFace.get(id) : null;
        const faced = faceId ? battle.unit(faceId) : null;
        const enemy = faced && !faced.dead ? faced : nearestLivingEnemyOf(battle, unit);
        if (enemy) yaw = Math.atan2(enemy.x - node.position.x, enemy.z - node.position.z);
      }
      if (yaw === null) continue;
      node.rotation.y += shortest(yaw - node.rotation.y) * turnK;
      if (typeof callbacks.onFace === 'function') callbacks.onFace(member, ctl, node.rotation.y);
    }
    for (const id of Object.keys(enemies)) {
      const unit = battle.unit(id);
      const node = enemies[id];
      if (!unit || !node) continue;
      const dx = unit.x - node.position.x, dz = unit.z - node.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist <= MOVE_SNAP) {
        node.position.x = unit.x;
        node.position.z = unit.z;
        const prev = enemyPrev ? enemyPrev.get(id) : null;
        if (prev && prev.moving) {
          prev.moving = false;
          const actor = node.userData ? node.userData.enemyActor : null;
          if (actor && typeof actor.setLocomotion === 'function' && !unit.dead) actor.setLocomotion(coverPoseOf(unit));
        }
      } else {
        node.position.x += dx * k;
        node.position.z += dz * k;
      }
      if (unit.dead) continue;
      const actor = node.userData ? node.userData.enemyActor : null;
      const hasPose = !!(actor && typeof actor.setLocomotion === 'function');
      const pose = hasPose && dist <= MOVE_SNAP ? coverPoseOf(unit) : null;
      let yaw = null;
      if (dist > TURN_MIN) yaw = Math.atan2(dx, dz);
      else if (Number.isFinite(unit.facing)) yaw = unit.facing;
      else {
        const hero = nearestLivingHeroOf(battle, unit);
        if (hero) yaw = Math.atan2(hero.x - node.position.x, hero.z - node.position.z);
        if (yaw !== null && pose === 'cover') yaw += Math.PI;
      }
      if (yaw !== null) node.rotation.y += shortest(yaw - node.rotation.y) * turnK;
    }
    turnPointer(battle.current?.());
  }

  /* Умирающие узлы: срок клипа смерти идёт по dt, модель сводится к полу. */
  function updateDying(dt) {
    const enemies = state.dying;
    const heroes = state.heroDying;
    if ((!enemies || !enemies.size) && (!heroes || !heroes.size)) return;
    const k = 1 - Math.exp(-MOVE_LERP * dt);
    sinkDyingMap(enemies, dt, k);
    sinkDyingMap(heroes, dt, k);
  }

  /* Оседание узлов одной карты на пол: общее тело для врагов и упавших героев.
     Запись без узла снимается, settled пропускается. */
  function sinkDyingMap(entries, dt, k) {
    if (!entries) return;
    for (const [id, entry] of entries) {
      const node = entry.node;
      if (!node) { entries.delete(id); continue; }
      if (entry.settled) continue;
      if (entry.left > 0) {
        entry.left = Math.max(0, entry.left - dt);
        entry.elapsed = Math.min(entry.total, entry.elapsed + dt);
      }
      /* замер в системе координат узла: на время меры узел возвращается на пол */
      const y = node.position.y;
      node.position.y = entry.groundY;
      node.updateMatrixWorld(true);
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
      if (entry.left <= 0 && entry.elapsed >= entry.total && Math.abs(target - node.position.y) <= MOVE_SNAP) {
        node.position.y = target;
        entry.settled = true;
      }
    }
  }

  /* Герои вышли из боя: упавший возвращается на исходную высоту, клипы
     сбрасываются, записи оседания снимаются. */
  function resetHeroes() {
    const heroes = heroesOf();
    const heroDying = state.heroDying;
    for (const id of Object.keys(heroes)) {
      const member = heroes[id];
      const ctl = member && member.ctl;
      const dying = heroDying && heroDying.get(id);
      if (dying && dying.node) dying.node.position.y = dying.groundY;
      if (ctl && typeof ctl.reset === 'function') ctl.reset();
    }
    if (heroDying && typeof heroDying.clear === 'function') heroDying.clear();
  }

  /* Место врага до боя: запоминается один раз. */
  function recordEnemyHome(node) {
    const data = node && node.userData;
    if (!data || data.enemyHome) return;
    data.enemyHome = { x: node.position.x, y: node.position.y, z: node.position.z };
  }

  /* Враг снова в мирном состоянии: на месте до боя, видим, без клипа смерти. */
  function restoreEnemyNode(node) {
    const data = node && node.userData;
    if (!data) return;
    if (data.enemyHome) node.position.set(data.enemyHome.x, data.enemyHome.y, data.enemyHome.z);
    node.visible = true;
    if (data.enemyActor && typeof data.enemyActor.reset === 'function') data.enemyActor.reset();
  }

  /* ── жизнь боя ── */
  function start() {
    buildOverlay();
  }

  function stop() {
    clearDecoys();
    clearPortableCovers();
    clearWatch();
    dropOverlay();
    dropFx();
    barClock = 0;
  }

  return {
    start,
    stop,
    setLayers,
    setWatch,
    updateNodes,
    syncNodes,
    heroSpeed,
    updateDying,
    updateBars,
    updateFx,
    hitNumber,
    shotFx,
    enemyLine,
    pathLine,
    aimLine,
    hideTargeting,
    resetHeroes,
    restoreEnemyNode,
    recordEnemyHome,
    unitNode
  };
}

export default createBattleView;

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
import {createFieldFx,createOutcomeFx,fieldVisualKind,fogMaterial} from './field-fx.js';
import {isCivilian} from './relations.js';
import {
  BATTLE_NEIGHBOURS, cellAtPoint, cellCentreOf, battleLineOfSight,
  battleShotIsMelee, nearestLivingHeroOf, nearestLivingEnemyOf, shortest,
  battleQueueObserverOf
} from './scene.js';
import {usesVerifiedHeroRifleRun} from '../world/npc-run-motion.js';
import {combatOutcomeCue,emitCombatAttackCues,emitCombatAreaCue} from '../engine/combat-sfx.js';

const bcNum = (value, fallback) => (Number.isFinite(value) ? value : fallback);
const surfaceKinds = new Set(['acid','electric','smoke','steam']);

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
  const fields=createFieldFx(()=>state.graphicsProfile ?? config.defaults?.profile ?? 'opt');
  const history=new Map();
  const combos=new Set([...(combatData.statusCombos||[]),...(combatData.positiveStatusCombos||[])]
    .map(rule=>rule.effect?.status).filter(Boolean));
  const outcomes=createOutcomeFx(BC_FX,liveVisible,u=>unitNode(u.id)?.position||u);
  let shots=new WeakSet();
  let grenades=new WeakSet();
  let aimed=null;
  let lastFog=null;
  let overlay = null;             /* THREE.Group: линии сетки и подсветка */
  let peaceTargeting = null;        /* only while a peaceful cell ability is selected */
  let layers = null;              /* вид подсветки → меш */
  const watchMeshes = new Map();   /* id сектора → меш */
  const decoyMeshes = new Map();  /* id голограммы → группа */
  const coverMeshes = new Map();  /* id переносного укрытия → меш */
  let fxGroup = null;
  let fxPathLine = null;           /* маршрут со стрелками */
  let fxAimLine = null;            /* линия выстрела по врагу под курсором */
  let fxMats = null;              /* материалы линий, вспышки и искр на бой */
  let fxGlow = null;              /* одна маска для обычных и критических выстрелов */
  const fxItems = [];             /* живые эффекты: { node, age, ttl, update } */
  const freeFx={Line:[],Points:[],Sprite:[]};
  let critFx = null;              /* управляемый кинокадр крита: узлы/флаги, без общего ttl */
  let barClock = 0;               /* секунды боя: мигание лежачего на полоске */

  const battleOf = () => state.battle || null;
  const heroesOf = () => state.heroes || {};
  const enemiesOf = () => state.enemies || {};
  const deckYOf = () => (Number.isFinite(state.deckY) ? state.deckY : 0);
  const screenOf = () => state.screen || null;

  /* Темп относится к представлению хода ИИ. Позиции и очередь ядра
     не изменяются. На ходу игрока реакции противников идут в обычном темпе. */
  function enemyRate() {
    const configured = bcNum(state.enemyRate, 1);
    const mode = [0, 1, 2, 3].includes(configured) ? configured : 1;
    if (state.cinematic || battleOf()?.current?.()?.kind !== 'enemy') return 1;
    // Skip mode: very fast visual catch-up, but core actions still execute normally.
    if (mode === 0) return 100;
    return mode;
  }
  function syncEnemyRate() {
    const battle = battleOf();
    if (!battle) return;
    const configured = bcNum(state.enemyRate, 1);
    const mode = [0, 1, 2, 3].includes(configured) ? configured : 1;
    const activeEnemyTurn = !state.cinematic && battle.current?.()?.kind === 'enemy';
    // Skip mode: freeze animation playback, but movement is snapped in updateNodes().
    const rate = !activeEnemyTurn ? 1 : (mode === 0 ? 0 : mode);
    for (const [id, node] of Object.entries(enemiesOf())) {
      if (!node || battle.unit(id)?.dead) continue;
      node.userData?.enemyActor?.setPlaybackRate?.(rate);
      const mixer = node.userData?.enemyModel?.mixer;
      if (mixer) mixer.timeScale = rate;
    }
  }
  function actorOf(id) {
    return heroesOf()[id]?.ctl || enemiesOf()[id]?.userData?.enemyActor;
  }
  // Present the already-selected fictional action before its visual effects.
  // Other enemy models/actors keep their existing animation paths.
  function presentModelDirection(shooter, target) {
    const model = enemiesOf()[shooter.id]?.userData?.enemyModel;
    if (!model?.presentDirection) return;
    const dx=target.x-shooter.x,dz=target.z-shooter.z;
    if (Math.hypot(dx,dz)>0) model.presentDirection(Math.atan2(dx,dz));
  }
  function shotOrigin(shooter) {
    const point = actorOf(shooter.id)?.muzzleWorld?.() || enemiesOf()[shooter.id]?.userData?.enemyModel?.muzzleWorld?.();
    if (point && Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) {
      return new THREE.Vector3(point.x, point.y, point.z);
    }
    return new THREE.Vector3(shooter.x, deckYOf() + AIM_HEIGHT, shooter.z);
  }

  /* Смена слота в ядре меняет пару местами. Выбранная рука отдельного
     выстрела (включая реакции) берётся из результата атаки. */
  const shownArms = new WeakMap();
  function syncWeapon(unit, weaponId, hand) {
    if (!unit) return;
    const actor = actorOf(unit.id);
    if (!actor?.setEquipment || !unit.weapons) return;
    const { handR = null, handL = null } = unit.weapons;
    const prev = shownArms.get(actor);
    // Старые враги с natural-атакой имеют авторскую визуальную винтовку
    // в CHARACTERS, но пустые игровые слоты. Не стираем её при первом sync.
    // После реального снаряжения пустые слоты, наоборот, снимают оружие.
    if (unit.kind === 'enemy' && !prev && !handR && !handL && actor.def?.weapon) return;
    const same = prev && prev.handR === handR && prev.handL === handL;
    const active = hand || (weaponId ? (weaponId === handL && weaponId !== handR ? 'handL' : 'handR')
      : same ? prev.active : !handR && handL && unit.weaponMode !== 'reserve' ? 'handL' : 'handR');
    if (same && prev.active === active) return;
    actor.setEquipment(handR, handL, active);
    shownArms.set(actor, { handR, handL, active });
  }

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
    const style = kind==='coverActive'?{color:'#91d6c8',lift:.045}:kind==='cover'?{color:'#ff9980',lift:.044}:BC_CELLS[kind] || {};
    const material = kind === 'fog' ? fogMaterial(style, bcNum(style.opacity, .72)) : floorMaterial(style);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    mesh.name = 'battle:' + kind;
    mesh.position.y = bcNum(style.lift, .02);
    mesh.renderOrder = kind==='coverActive'||kind==='cover'?6:kind==='fog'?2.5:kind === 'move' || kind === 'charge' ? 3 : 5;
    if (surfaceKinds.has(kind)||kind==='fire') mesh.renderOrder=2.9;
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
    function fog({x0,x1,z0,z1}, sides, corners) {
      points.push(x0,0,z0, x1,0,z0, x1,0,z1, x0,0,z0, x1,0,z1, x0,0,z1);
      colors.push(0,0,sides,corners, 1,0,sides,corners, 1,1,sides,corners,
                  0,0,sides,corners, 1,1,sides,corners, 0,1,sides,corners);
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
    return { band, stroke, brackets, fog, commit: () => upload(mesh, points, colors) };
  }

  /* Крайняя клетка ceil(w / cell) может выходить за пределы палубы. */
  function bounds(grid, cell, box=state.rectBox) {
    const half = grid.cell / 2;
    const { x, z } = cellCentreOf(grid, cell.i, cell.j);
    const x0 = Math.max(x - half, box?.x0 ?? -Infinity), x1 = Math.min(x + half, box?.x1 ?? Infinity);
    const z0 = Math.max(z - half, box?.z0 ?? -Infinity), z1 = Math.min(z + half, box?.z1 ?? Infinity);
    return x1 > x0 && z1 > z0 ? { x0, x1, z0, z1 } : null;
  }

  /* Temporary peaceful targeting only. The engine supplies the exact same
     allowed cells/area it validates on confirmation; this view never decides
     which world targets are legal. No permanent battle overlay or fog. */
  function clearPeaceTargeting() {
    if (!peaceTargeting) return;
    for (const mesh of [peaceTargeting.range,peaceTargeting.area]) {
      painted.delete(mesh);mesh.geometry.dispose();mesh.material.dispose();
    }
    scene.remove(peaceTargeting.group);peaceTargeting=null;
  }

  function peaceCellIds(cells,grid) {
    const ids=new Set();
    for(const c of cells||[])if(c&&Number.isInteger(c.i)&&Number.isInteger(c.j)&&c.i>=0&&c.j>=0&&c.i<grid.w&&c.j<grid.h)ids.add(c.j*grid.w+c.i);
    return ids;
  }

  function paintPeaceLayer(mesh,ids,grid,box,area,centreId) {
    const old=painted.get(mesh);
    const signature=area?centreId:null;
    if(old&&old.size===ids.size&&mesh.userData.centreId===signature&&[...ids].every(id=>old.has(id)))return;
    painted.set(mesh,ids);mesh.userData.centreId=signature;
    const batch=floorBatch(mesh),base=area?.15:.055;
    for(const id of ids){
      const i=id%grid.w,j=Math.floor(id/grid.w),rect=bounds(grid,{i,j},box);
      if(!rect)continue;
      const {x0,x1,z0,z1}=rect,w=x1-x0,d=z1-z0,size=Math.min(w,d),edge=Math.min(edgeM,size/4);
      batch.band(x0,z0,w,0,0,d,id===centreId?.22:base);
      if(area){
        batch.brackets(rect,id===centreId?1:.68);
      }else{
        // One thin line per shared edge, not two overlapping borders.
        const a=.36,width=Math.max(.006,edge*.55);
        batch.stroke(x0,z0,x1,z0,width,a);
        batch.stroke(x0,z0,x0,z1,width,a);
        if(i===grid.w-1||!ids.has(id+1))batch.stroke(x1,z0,x1,z1,width,a);
        if(j===grid.h-1||!ids.has(id+grid.w))batch.stroke(x0,z1,x1,z1,width,a);
      }
    }
    batch.commit();
  }

  function setPeaceTargeting(data) {
    const grid=data?.grid,box=data?.rectBox;
    if(battleOf()||!grid||!Number.isFinite(data?.deckY)||!box||
      ![grid.x0,grid.z0,grid.w,grid.h,grid.cell,box.x0,box.x1,box.z0,box.z1].every(Number.isFinite)||
      grid.w<=0||grid.h<=0||grid.cell<=0||box.x1<=box.x0||box.z1<=box.z0){
      clearPeaceTargeting();return;
    }
    const valid=peaceCellIds(data.validCells,grid);
    if(!valid.size){clearPeaceTargeting();return;}
    if(!peaceTargeting){
      const group=new THREE.Group();group.name='peace:area-targeting';
      const range=makeCellLayer('charge'),area=makeCellLayer('target');
      range.name='peace:target-range';area.name='peace:target-area';
      group.add(range,area);scene.add(group);peaceTargeting={group,range,area,signature:''};
    }
    const p=peaceTargeting,sig=[grid.x0,grid.z0,grid.w,grid.h,grid.cell,box.x0,box.x1,box.z0,box.z1].join('|');
    if(sig!==p.signature){painted.delete(p.range);painted.delete(p.area);p.signature=sig;}
    p.group.position.y=data.deckY;
    const c=data.centre,centreId=c&&Number.isInteger(c.i)&&Number.isInteger(c.j)&&c.i>=0&&c.j>=0&&c.i<grid.w&&c.j<grid.h?c.j*grid.w+c.i:null;
    const ok=centreId!==null&&valid.has(centreId);
    paintPeaceLayer(p.range,valid,grid,box,false,null);
    paintPeaceLayer(p.area,ok?peaceCellIds(data.areaCells,grid):new Set(),grid,box,true,ok?centreId:null);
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
      if (kind === 'fog') {
        // Fade inward only at a visible neighbour. The room boundary stays dark.
        const open = (x,z) => x>=0 && z>=0 && x<grid.w && z<grid.h && !ids.has(z*grid.w+x);
        const sides = open(i-1,j) | open(i,j-1)<<1 | open(i+1,j)<<2 | open(i,j+1)<<3;
        const corners = open(i-1,j-1) | open(i-1,j+1)<<1 | open(i+1,j-1)<<2 | open(i+1,j+1)<<3;
        batch.fog(rect, sides, corners);
      } else if (kind === 'target' || kind === 'blocked') {
        batch.brackets(rect, a);
        if (kind === 'blocked') {
          const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
          const r = Math.min(cornerM, size / 4);
          for (const s of [-1, 1]) batch.stroke(x - r, z - s * r, x + r, z + s * r, Math.min(edgeM, r), a);
        }
      } else {
        /* Контур только на границе множества, включая отверстия у препятствий. */
        const hearth = kind === 'fire';
        if (!hearth && !surfaceKinds.has(kind)) batch.band(x0, z0, w, 0, 0, d, a);
        const edge = Math.min(hearth ? edgeM * .48 : edgeM, size / 2);
        const fade = Math.min(bcNum(BC_GRID.fadeM, .14), size / 2);
        const rim = (x, z, dx, dz, nx, nz) => {
          if (hearth) {
            batch.band(x, z, dx, dz, nx * edge, nz * edge, .46);
            return;
          }
          // Only the existing exposed edges get a readable signature; no
          // new cells, meshes, labels or per-frame particles. Patterns keep
          // similar cool hues distinguishable even without colour.
          const fadeAlpha=bcNum(BC_GRID.fadeOpacity,.23),edgeAlpha=bcNum(BC_GRID.edgeOpacity,.82);
          if(kind==='steam'){
            // Narrow paired rails: pale vapour, not the single smoke dashes.
            const rail=Math.min(edge*.65,size/8),inset=Math.min(edge*1.25,size/3);
            batch.band(x,z,dx,dz,nx*rail,nz*rail,edgeAlpha);
            batch.band(x+nx*inset,z+nz*inset,dx,dz,nx*rail,nz*rail,edgeAlpha*.72);
            return;
          }
          batch.band(x,z,dx,dz,nx*fade,nz*fade,fadeAlpha,0);
          const accent=(from,to,width,alpha)=>batch.band(x+dx*from,z+dz*from,dx*(to-from),dz*(to-from),nx*width,nz*width,alpha);
          if(kind==='electric'){
            // Three separated, short accents, on the same low-alpha boundary.
            for(const [from,to] of [[.055,.245],[.405,.595],[.755,.945]])accent(from,to,edge,edgeAlpha);
          }else if(kind==='smoke'){
            // Two longer dashes read as a single broad haze perimeter.
            accent(.035,.435,edge,edgeAlpha*.92);accent(.565,.965,edge,edgeAlpha*.92);
          }else{
            // Acid stays continuous; all non-field overlays retain old geometry.
            batch.band(x,z,dx,dz,nx*edge,nz*edge,edgeAlpha);
          }
        };
        if (i === 0 || !ids.has(id - 1)) rim(x0, z0, 0, d, 1, 0);
        if (i === grid.w - 1 || !ids.has(id + 1)) rim(x1, z0, 0, d, -1, 0);
        if (!ids.has(id - grid.w)) rim(x0, z0, w, 0, 0, 1);
        if (!ids.has(id + grid.w)) rim(x0, z1, w, 0, 0, -1);
      }
    }
    batch.commit();
  }

  /* One cell's directional rail: half = one mint bar, full = two,
     exposed = two separated warm dashes facing a known attacker.
     No glow, fill, shield pictogram or global map of cover candidates. */
  function setCoverDirections(kind,cue,grid){
    const mesh=layers[kind],active=kind==='coverActive';
    const markers=(cue?.markers||[]).filter(m=>m.i===cue.cell?.i&&m.j===cue.cell?.j&&
      (active?(m.cover==='half'||m.cover==='full'):m.cover==='none'));
    const signature=markers.map(m=>[m.i,m.j,m.di,m.dj,m.cover].join(':')).join('|');
    if(mesh.userData.signature===signature)return;
    mesh.userData.signature=signature;
    const batch=floorBatch(mesh);
    for(const m of markers){
      const rect=bounds(grid,m);if(!rect)continue;
      const size=Math.min(rect.x1-rect.x0,rect.z1-rect.z0);
      const len=Math.hypot(m.di,m.dj);if(!len||!size)continue;
      const nx=m.di/len,nz=m.dj/len,tx=-nz,tz=nx;
      const x=(rect.x0+rect.x1)/2+m.di*size*.32,z=(rect.z0+rect.z1)/2+m.dj*size*.32;
      const pt=(u,v)=>[x+tx*size*u+nx*size*v,z+tz*size*u+nz*size*v];
      const draw=(u,U,v,alpha)=>batch.stroke(...pt(u,v),...pt(U,v),Math.min(.055,size*.075),alpha);
      if(active){
        draw(-.235,.235,0,.90);
        if(m.cover==='full')draw(-.235,.235,-.115,.90);
      }else{
        draw(-.235,-.065,0,.78);draw(.065,.235,0,.78);
      }
    }
    batch.commit();
  }

  /* Один указатель направления текущего хода. Он следует за моделью,
     пока она плавно доходит до позиции ядра. */
  function turnPointer(unit) {
    if (!layers) return;
    const mesh = layers.turn;
    if (!canShow(unit) || unit.dead || unit.downed) { mesh.visible = false; return; }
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
    mesh.material.color.set(isCivilian(unit)?'#c0c8cc':unit.kind === 'hero' ? style.color || '#ffbf65' : BC_CELLS.target?.color || '#ff735c');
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
      coverActive: makeCellLayer('coverActive'),
      turn: makeCellLayer('turn'),
      target: makeCellLayer('target'),
      blocked: makeCellLayer('blocked'),
      /* клетки рывка: их же подсвечивает выбор способности с effect.pickCell */
      charge: makeCellLayer('charge'),
      /* поля боя: огонь, дым и вентиляция видны на полу */
      fog: makeCellLayer('fog'),
      fire: makeCellLayer('fire'),
      acid: makeCellLayer('acid'),
      electric: makeCellLayer('electric'),
      steam: makeCellLayer('steam'),
      smoke: makeCellLayer('smoke'),
      vent: makeCellLayer('vent')
    };
    for (const key of Object.keys(layers)) overlay.add(layers[key]);
    overlay.scale.set(1, 1, 1);
    fields.attach(overlay);lastFog=null;
  }

  function dropOverlay() {
    if (!overlay) return;
    fields.clear();lastFog=null;
    outcomes.clear();history.clear();shots=new WeakSet();grenades=new WeakSet();aimed=null;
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
    for (const kind of ['move', 'charge', 'target', 'blocked']) {
      setCellLayer(kind, data[kind], battle.grid);
    }
    // Even if a legacy caller supplies map-wide cover cells, ignore them.
    const coverCue=layers.charge.visible?null:data.coverCue;
    setCoverDirections('cover',coverCue,battle.grid);
    setCoverDirections('coverActive',coverCue,battle.grid);
    turnPointer(battle.current?.());
    if (layers.target.visible) {
      const focused = (battle.units || []).find(unit => {
        if (unit.dead || !canShow(unit)) return false;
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
      const owner=battleOf()?.unit?.(id);
      if(owner&&!canShow(owner))continue;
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
      upload(mesh,positions);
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

  // Без карты Sprite и Points закрашивают квадрат даже при transparent:true.
  // Градиент прежней вспышки крита в RGBA, без зависимости от Canvas2D.
  function makeShotGlow() {
    const size = 64, half = size / 2;
    const rgba = new Uint8Array(size * size * 4);
    // Радиус, зелёный, синий, альфа. Красный во всех точках равен 255.
    const stops = [[0,255,245,255], [.18,245,190,250], [.45,210,120,140], [1,170,80,0]];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      // Оставляем полностью прозрачный внешний ряд для линейной фильтрации.
      const r = Math.min(1, Math.hypot(x + .5 - half, y + .5 - half) / (half - 1));
      const k = r < stops[1][0] ? 0 : r < stops[2][0] ? 1 : 2;
      const a = stops[k], b = stops[k+1], f = (r - a[0]) / (b[0] - a[0]);
      const i = (y * size + x) * 4;
      rgba[i] = 255;
      for (let c = 1; c < 4; c++) rgba[i+c] = Math.round(a[c] + f * (b[c] - a[c]));
    }
    const tex = new THREE.DataTexture(rgba, size, size, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }

  function buildFx() {
    if (fxGroup) return fxGroup;
    const tracerColor = typeof BC_FX.tracerColor === 'string' ? BC_FX.tracerColor : '#ffe9b0';
    const flashColor = typeof BC_FX.flashColor === 'string' ? BC_FX.flashColor : '#fff4d0';
    const aimColor = typeof BC_AIM.color === 'string' ? BC_AIM.color : '#4dff9a';
    const aimBlocked = typeof BC_AIM.blockedColor === 'string' ? BC_AIM.blockedColor : '#ff4d4d';
    fxGlow = makeShotGlow();
    fxMats = {
      path: floorMaterial(BC_PATH),
      aim: fxLineMaterial(aimColor, BC_AIM.width),
      aimBlocked: fxLineMaterial(aimBlocked, BC_AIM.width),
      tracer: fxLineMaterial(tracerColor, BC_FX.tracerWidth),
      /* вспышка — спрайт: сам поворачивается к камере, виден с любого азимута */
      flash: new THREE.SpriteMaterial({
        map: fxGlow,
        color: new THREE.Color(flashColor),
        transparent: true,
        depthTest: false,
        depthWrite: false
      }),
      spark: new THREE.PointsMaterial({
        map: fxGlow,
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
    endCritFx();
    fxItems.length = 0;
    for(const pool of Object.values(freeFx)){
      for(const node of pool)if(!node.isSprite)node.geometry.dispose();
      pool.length=0;
    }
    if (fxGroup) {
      fxGroup.traverse(function (node) {
        if (!node.isSprite && node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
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
    fxGlow?.dispose();
    fxGlow = null;
  }

  /* Геометрия живёт до конца боя. Пул каждого типа ограничен пиком
     одновременных эффектов. Встроенная геометрия Sprite общая у Three. */
  function fxRemove(item) {
    const at = fxItems.indexOf(item);
    if (at >= 0) fxItems.splice(at, 1);
    const node = item.node;
    if (!node) return;
    if (node.parent) node.parent.remove(node);
    freeFx[node.type].push(node);
  }

  /* Завести эффект: срок ttl секунд, update(dt, node) — своя анимация (искры).
     Одновременно живых объектов не больше config.combat.fx.maxActive. */
  function fxAdd(node, ttl, update, participants) {
    buildFx();
    const max = Math.max(1, Math.round(bcNum(BC_FX.maxActive, 8)));
    while (fxItems.length >= max) fxRemove(fxItems[0]);
    node.renderOrder = 10;
    node.userData.noPick = true;
    fxGroup.add(node);
    fxItems.push({ node, age: 0, ttl: Math.max(0, ttl) / 1000, update: update || null, participants });
  }

  function fxLineBetween(from, to, material) {
    const line=freeFx.Line.pop() || new THREE.Line(new THREE.BufferGeometry()
      .setAttribute('position',new THREE.BufferAttribute(new Float32Array(6),3)),material);
    line.material=material;
    const attr=line.geometry.attributes.position;
    attr.setXYZ(0,from.x,from.y,from.z);
    attr.setXYZ(1,to.x,to.y,to.z);
    attr.needsUpdate=true;
    line.frustumCulled = false;
    return line;
  }

  function fxTracer(from, to, participants) {
    buildFx();
    fxAdd(fxLineBetween(from, to, fxMats.tracer), bcNum(BC_FX.tracerMs, 150), null, participants);
  }

  function fxFlash(point, participants) {
    buildFx();
    const sprite = freeFx.Sprite.pop() || new THREE.Sprite(fxMats.flash);
    const size = bcNum(BC_FX.flashSizeM, .32);
    sprite.scale.set(size, size, 1);
    sprite.position.set(point.x, point.y, point.z);
    fxAdd(sprite, bcNum(BC_FX.flashMs, 80), null, participants);
  }

  function fxSparks(point, participants) {
    buildFx();
    const count = Math.max(0, Math.round(bcNum(BC_FX.sparkCount, 6)));
    if (!count) return;
    const speed = bcNum(BC_FX.sparkSpeed, 2.4);
    const points=freeFx.Points.pop() || new THREE.Points(new THREE.BufferGeometry()
      .setAttribute('position',new THREE.BufferAttribute(new Float32Array(count*3),3)),fxMats.spark);
    points.frustumCulled=false;
    const positions=points.geometry.attributes.position;
    positions.array.fill(0);
    positions.needsUpdate=true;
    const velocity=points.userData.velocity ??= new Float32Array(count*3);
    for (let k = 0; k < count; k += 1) {
      let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-6) { dx = 0; dy = 1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
      velocity[k * 3] = dx * speed;
      velocity[k * 3 + 1] = dy * speed;
      velocity[k * 3 + 2] = dz * speed;
    }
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
    }, participants);
  }

  function critFxDetach(node) {
    if (!node) return;
    if (node.parent) node.parent.remove(node);
    // Sprite использует общую геометрию Three.js — dispose только у собственных tracer/points.
    if (!node.isSprite && node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
  }

  function endCritFx() {
    if (!critFx) return;
    critFxDetach(critFx.tracer);
    critFxDetach(critFx.projectile);
    critFxDetach(critFx.muzzleFlash);
    critFxDetach(critFx.impactFlash);
    critFxDetach(critFx.sparks);
    if (critFx.projectileMat && typeof critFx.projectileMat.dispose === 'function') critFx.projectileMat.dispose();
    if (critFx.muzzleFlashMat && typeof critFx.muzzleFlashMat.dispose === 'function') critFx.muzzleFlashMat.dispose();
    if (critFx.impactFlashMat && typeof critFx.impactFlashMat.dispose === 'function') critFx.impactFlashMat.dispose();
    if (critFx.sparksMat && typeof critFx.sparksMat.dispose === 'function') critFx.sparksMat.dispose();
    critFx = null;
  }

  function startCritFx(shooterId, targetId, weaponId, abilityId) {
    endCritFx();
    const battle = battleOf();
    if (!battle) return null;
    const shooter = battle.unit(shooterId);
    const target = battle.unit(targetId);
    if (!shooter || !target || shooter.side === target.side) return null;
    const deck = deckYOf();
    const to = new THREE.Vector3(target.x, deck + bcNum(BC_FX.chestM, 1.2), target.z);
    const cell = battle.grid ? battle.grid.cell : 0;
    const isMelee = !!battleShotIsMelee(shooter, weaponId, abilityId, combatData, cell);
    if (!isMelee) presentModelDirection(shooter,target);
    const from = isMelee ? new THREE.Vector3(shooter.x, deck + AIM_HEIGHT, shooter.z) : shotOrigin(shooter);
    buildFx();
    critFx = {
      from,
      to,
      isMelee,
      enterDone: false,
      impactDone: false,
      tracer: null,
      tracerPos: null,
      projectile: null,
      projectileMat: null,
      muzzleFlash: null,
      muzzleFlashMat: null,
      impactFlash: null,
      impactFlashMat: null,
      sparks: null,
      sparksMat: null,
      sparkVel: null
    };

    if (!isMelee) {
      const tracerPos = new Float32Array(6);
      tracerPos[0] = from.x; tracerPos[1] = from.y; tracerPos[2] = from.z;
      tracerPos[3] = from.x; tracerPos[4] = from.y; tracerPos[5] = from.z;
      const tracerGeo = new THREE.BufferGeometry();
      tracerGeo.setAttribute('position', new THREE.BufferAttribute(tracerPos, 3));
      const tracer = new THREE.Line(tracerGeo, fxMats.tracer);
      tracer.name = 'battle:crit-tracer';
      tracer.frustumCulled = false;
      tracer.renderOrder = 11;
      tracer.userData.noPick = true;
      tracer.visible = false;
      fxGroup.add(tracer);
      critFx.tracer = tracer;
      critFx.tracerPos = tracerPos;

      const projMat = new THREE.SpriteMaterial({
        map: fxGlow,
        color: 0xfff2bf,
        transparent: true,
        opacity: 0.98,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false
      });
      const proj = new THREE.Sprite(projMat);
      const pSize = bcNum(BC_FX.flashSizeM, .32) * 0.55;
      proj.scale.set(pSize, pSize, 1);
      proj.position.copy(from);
      proj.name = 'battle:crit-projectile';
      proj.renderOrder = 12;
      proj.userData.noPick = true;
      proj.visible = false;
      fxGroup.add(proj);
      critFx.projectile = proj;
      critFx.projectileMat = projMat;
    }

    return { from: from.clone(), to: to.clone() };
  }

  function critFxShowFlash(at, scaleMul) {
    const mat = new THREE.SpriteMaterial({
      map: fxGlow,
      color: 0xfff6d8,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    const sprite = new THREE.Sprite(mat);
    const size = bcNum(BC_FX.flashSizeM, .32) * scaleMul;
    sprite.scale.set(size, size, 1);
    sprite.position.copy(at);
    sprite.renderOrder = 11;
    sprite.userData.noPick = true;
    fxGroup.add(sprite);
    return { node: sprite, mat };
  }

  function critFxSpawnSparks(at) {
    const count = Math.max(0, Math.round(bcNum(BC_FX.sparkCount, 6) * 2));
    if (!count) return null;
    const speed = bcNum(BC_FX.sparkSpeed, 2.4) * 1.35;
    const positions = new Float32Array(count * 3);
    const velocity = new Float32Array(count * 3);
    for (let k = 0; k < count; k += 1) {
      let dx = Math.random() * 2 - 1, dy = Math.random() * 2 - 1, dz = Math.random() * 2 - 1;
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-6) { dx = 0; dy = 1; dz = 0; } else { dx /= len; dy /= len; dz /= len; }
      velocity[k * 3] = dx * speed;
      velocity[k * 3 + 1] = dy * speed;
      velocity[k * 3 + 2] = dz * speed;
      positions[k * 3] = 0;
      positions[k * 3 + 1] = 0;
      positions[k * 3 + 2] = 0;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: fxGlow,
      color: 0xfff0bf,
      size: bcNum(BC_FX.sparkSizeM, .06) * 0.9,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false
    });
    const points = new THREE.Points(geometry, mat);
    points.position.copy(at);
    points.name = 'battle:crit-sparks';
    points.renderOrder = 11;
    points.userData.noPick = true;
    points.frustumCulled = false;
    fxGroup.add(points);
    return { node: points, mat, velocity };
  }

  function updateCritFx(phase, progress) {
    if (!critFx) return;
    const p = Math.max(0, Math.min(1, Number(progress) || 0));
    const mode = typeof phase === 'string' ? phase.toLowerCase() : '';

    if (mode === 'enter') {
      if (!critFx.enterDone) {
        critFx.enterDone = true;
        // Ближний бой: без muzzle-вспышки в начале, только удар на impact.
        if (!critFx.isMelee) {
          const flash = critFxShowFlash(critFx.from, 0.9);
          critFx.muzzleFlash = flash.node;
          critFx.muzzleFlashMat = flash.mat;
        }
      }
      return;
    }

    if ((mode === 'fire' || mode === 'flight') && !critFx.isMelee) {
      const x = critFx.from.x + (critFx.to.x - critFx.from.x) * p;
      const y = critFx.from.y + (critFx.to.y - critFx.from.y) * p;
      const z = critFx.from.z + (critFx.to.z - critFx.from.z) * p;
      // Muzzle flash короткая: гаснет в начале полёта, не тянется до цели.
      if (critFx.muzzleFlash) {
        const fade = Math.max(0, 1 - p * 4);
        critFx.muzzleFlash.visible = fade > 0.02;
        if (critFx.muzzleFlashMat) critFx.muzzleFlashMat.opacity = 0.95 * fade;
        const s = bcNum(BC_FX.flashSizeM, .32) * (0.9 * (1 - p * 1.5));
        critFx.muzzleFlash.scale.set(Math.max(0.001, s), Math.max(0.001, s), 1);
      }
      if (critFx.tracer && critFx.tracerPos) {
        critFx.tracerPos[3] = x;
        critFx.tracerPos[4] = y;
        critFx.tracerPos[5] = z;
        critFx.tracer.geometry.getAttribute('position').needsUpdate = true;
        critFx.tracer.visible = true;
      }
      if (critFx.projectile) {
        critFx.projectile.position.set(x, y, z);
        critFx.projectile.visible = true;
      }
      return;
    }

    if (mode === 'impact') {
      if (!critFx.impactDone) {
        critFx.impactDone = true;
        if (critFx.tracer) critFx.tracer.visible = false;
        if (critFx.projectile) critFx.projectile.visible = false;
        if (critFx.muzzleFlash) critFx.muzzleFlash.visible = false;
        const flash = critFxShowFlash(critFx.to, 1.7);
        critFx.impactFlash = flash.node;
        critFx.impactFlashMat = flash.mat;
        const sparks = critFxSpawnSparks(critFx.to);
        if (sparks) {
          critFx.sparks = sparks.node;
          critFx.sparksMat = sparks.mat;
          critFx.sparkVel = sparks.velocity;
        }
      }
      if (critFx.sparks && critFx.sparkVel) {
        const attr = critFx.sparks.geometry.getAttribute('position');
        const v = critFx.sparkVel;
        // Детерминированное разлётание по progress фазы impact (без dt/аллокаций).
        const t = p;
        const damp = 1 - t * 0.35;
        for (let k = 0; k < attr.count; k += 1) {
          const i = k * 3;
          attr.setXYZ(k, v[i] * t * damp, v[i + 1] * t * damp, v[i + 2] * t * damp);
        }
        attr.needsUpdate = true;
        if (critFx.impactFlash) {
          const s = bcNum(BC_FX.flashSizeM, .32) * (1.7 * (1 - t * 0.72));
          critFx.impactFlash.scale.set(Math.max(0.001, s), Math.max(0.001, s), 1);
        }
        if (critFx.impactFlashMat) critFx.impactFlashMat.opacity = 0.95 * (1 - t * 0.85);
        if (critFx.sparksMat) critFx.sparksMat.opacity = 1 - t;
      }
      return;
    }
  }

  /* Кадр боя: сроки эффектов идут по dt, отработавший уходит из сцены */
  function updateFx(dt) {
    fields.step(dt);
    if(layers)layers.fog.material.uniforms.clock.value+=Math.max(0,dt||0);
    outcomes.step(Math.max(0,dt||0));
    if(aimed&&!(aimed.id?liveVisible(aimed):canShow(aimed)))hideTargeting();
    if (!fxItems.length) return;
    for (let i = fxItems.length - 1; i >= 0; i -= 1) {
      const item = fxItems[i];
      if(item.participants&&!item.participants.every(liveVisible)){fxRemove(item);continue;}
      item.age += dt;
      if (item.update) item.update(dt, item.node);
      if (item.age >= item.ttl) fxRemove(item);
    }
  }

  /* Выстрел: трассер из ствола в цель, вспышка у ствола, искры в точке
     попадания. Ближний бой — одна вспышка у цели. Цель своей стороны
     (лечение, бафф) — не выстрел. */
  function shotFx(shooterId, targetId, weaponId, abilityId, result) {
    const battle = battleOf();
    if (!battle || result?.ok===false || shots.has(result)) return;
    const shooter = battle.unit(shooterId);
    const intended = battle.unit(targetId);
    if (!shooter || !intended || shooter.side === intended.side) return;
    if(result)shots.add(result);
    // Non-attack abilities can reach this path too. No roll means no impact.
    if(result && typeof result.hit!=='boolean')return;
    const miss=result?.hit===false;
    const target=!miss&&result?.damageTargetId?battle.unit(result.damageTargetId):intended;
    const fog=battle.visibilityCells?.()||null;
    if(!canShow(shooter,fog)||!canShow(target,fog))return;
    const cell = battle.grid ? battle.grid.cell : 0;
    const melee=battleShotIsMelee(shooter, weaponId, abilityId, combatData, cell);
    emitCombatAttackCues(callbacks.sfx,result,melee,shooter,target);
    const absorbed=combatOutcomeCue(result)==='absorb';
    if(absorbed)outcomes.emit(overlay,'absorb',target);
    const participants=[shooter,target];
    const deck = deckYOf();
    const impact = { x: target.x, y: deck + bcNum(BC_FX.chestM, 1.2), z: target.z };
    if(miss){
      // Mark cover present on this roll without claiming it caused the miss.
      const covered=!result.flanked && (result.cover==='half'||result.cover==='full');
      outcomes.emit(overlay,covered?'cover':'miss',target);
      const dx=target.x-shooter.x,dz=target.z-shooter.z;
      const scale=bcNum(BC_FX.missOffsetM,.56)/(Math.hypot(dx,dz)||1);
      impact.x+=scale*(covered?-dx:dz);
      impact.z+=scale*(covered?-dz:-dx);
    }
    if (melee) {
      if(!miss&&!absorbed)fxFlash(impact,participants);
      return;
    }
    presentModelDirection(shooter,intended);
    const muzzle = shotOrigin(shooter);
    fxTracer(muzzle, impact,participants);
    fxFlash(muzzle,participants);
    if(!miss&&!absorbed)fxSparks(impact,participants);
  }

  /* Линия врага по его выстрелу: видно, кто в кого бьёт. Живёт
     config.combat.aimLine.enemyMs, цвет — по прямой видимости. */
  function enemyLine(shooter, target) {
    const battle = battleOf();
    if (!battle || !canShow(shooter) || !canShow(target) || shooter.side === target.side) return;
    buildFx();
    const lift = deckYOf() + AIM_HEIGHT;
    const from = { x: shooter.x, y: lift, z: shooter.z };
    const to = { x: target.x, y: lift, z: target.z };
    const los = battleLineOfSight(shooter, target, null, {
      grid: battle.grid,
      hasLineOfSight: (x, z, tx, tz) => battle.hasLineOfSight(x, z, tx, tz)
    });
    fxAdd(fxLineBetween(from, to, los ? fxMats.aim : fxMats.aimBlocked),
      bcNum(BC_AIM.enemyMs, 600), null,[shooter,target]);
  }

  /* ── линии под курсором: маршрут и линия выстрела ── */
  function hideTargeting() {
    aimed=null;
    if (fxPathLine) fxPathLine.visible = false;
    if (fxAimLine) fxAimLine.visible = false;
  }

  /* Маршрут получает готовую последовательность из battlePathCells. Цена
     остаётся в интерфейсе, доступность проверяем по уже полученному слою. */
  function pathLine(cells) {
    aimed=null;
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
          // The real navigation path skips intermediate cells on a straight
          // run. Preserve the HUD's cadence without snapping it back to grid steps.
          const count = Math.max(1, Math.round(len / grid.cell));
          const arrow = Math.min(bcNum(BC_PATH.headM, .13), len / count / 4);
          const width = Math.min(bcNum(BC_PATH.widthM, .036), arrow);
          const head = bcNum(BC_PATH.headAt, .68);
          for (let k = 0; k < count; k++) {
            const tipX = prev.x + dx * (k + head) / count;
            const tipZ = prev.z + dz * (k + head) / count;
            batch.stroke(prev.x + dx*k/count, prev.z + dz*k/count, tipX, tipZ, width, a);
            for (const s of [-1, 1]) {
              batch.stroke(tipX, tipZ, tipX - arrow * (ux + s * uz), tipZ - arrow * (uz - s * ux), width, a);
            }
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
    if (!layers || !battleOf() || !canShow(fromUnit) || !canShow(toUnit)) { hideTargeting(); return; }
    aimed=toUnit;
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

  function canShow(unit,fog=lastFog){
    if(!unit || unit.escaped || unit.observed===false || unit.inVent)return false;
    if(isCivilian(unit))return true;
    if(!fog || unit.side==='party' || unit.kind==='hero')return true;
    const grid=battleOf()?.grid;
    const cell=grid&&cellAtPoint(grid,unit.x,unit.z);
    return !!cell && fog.visible[cell.j*grid.w+cell.i]===1;
  }
  function liveVisible(unit){
    return battleOf()?.unit?.(unit.id)===unit && canShow(unit);
  }
  function syncFog(battle){
    if(!layers)return;
    const fog=battle.visibilityCells?.()||null;
    if(lastFog!==fog){
      lastFog=fog;
      // Previously displayed room geometry should not become a dark unknown area
      // just because the tactical view opened. Keep the same single fog draw,
      // but show a lighter veil on the known, currently unobserved deck.
      const known=Array.isArray(fog?.obscured);
      layers.fog.material.uniforms.density.value=known ? .28 : Math.max(.64,Math.min(.82,bcNum(BC_CELLS.fog?.opacity,.72)));
      setCellLayer('fog',known?fog.obscured:fog?.hidden||[],battle.grid);
    }
  }
  // Store what was observed, including a baseline on restore and on reveal.
  // A refreshed timer is not a new status. The result status identifies a combo.
  function syncFeedback(battle){
    if(!overlay||state.critDisplaySnapshot)return;
    for(const u of battle.units||[]){
      const visible=canShow(u),fallen=!!(u.dead||u.downed);
      const previous=history.get(u.id);
      const active=new Set();
      if(visible&&!fallen)for(const st of u.statuses||[])if(st.turns>0)active.add(st.id);
      if(visible && previous?.unit===u && previous.visible && !previous.fallen){
        if(fallen)outcomes.emit(overlay,'down',u);
        else {
          let gain=false,combo=false;
          for(const id of active)if(!previous.active.has(id)){
            if(combos.has(id))combo=true;
            else if(id==='toxin'||id==='pinned')outcomes.emit(overlay,id,u);
            else gain=true;
          }
          if(combo||gain)outcomes.emit(overlay,combo?'combo':'gain',u);
          for(const id of previous.active)if(!active.has(id)){
            outcomes.emit(overlay,'loss',u);break;
          }
        }
      }
      history.set(u.id,{unit:u,visible,fallen,active});
    }
    for(const id of history.keys())if(!battle.unit(id))history.delete(id);
    for(const [id,mesh] of watchMeshes){
      const owner=battle.unit(id);
      if(owner)mesh.visible=canShow(owner);
    }
  }

  /* Тот же набор клеток для границ на палубе и объёма над ними. */
  function updateFields(battle) {
    if (!layers || !battle || !battle.grid) return;
    const cells = (name) => (typeof battle[name] === 'function' ? battle[name]() : []);
    syncFog(battle);
    syncFeedback(battle);
    const fog=lastFog;
    const {w,h}=battle.grid;
    const isVisible=c=>c.i>=0&&c.j>=0&&c.i<w&&c.j<h&&(!fog||fog.visible[c.j*w+c.i]===1);
    const active=c=>isVisible(c)&&!(c.turns<=0);
    const hazards=cells('hazardCells').filter(active),smokes=cells('smokeCells').filter(active);
    for(const kind of ['fire','acid','electric','steam'])setCellLayer(kind,hazards.filter(c=>fieldVisualKind(c.type)===kind),battle.grid);
    setCellLayer('smoke',smokes,battle.grid);
    setCellLayer('vent',cells('ventCells').filter(isVisible),battle.grid);
    fields.sync(battle.grid,hazards,smokes,(i,j)=>{
      const r=bounds(battle.grid,{i,j});
      return r && {x:(r.x0+r.x1)/2,z:(r.z0+r.z1)/2,w:r.x1-r.x0,d:r.z1-r.z0};
    },fog?.visible);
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
    const snap = (state.critDisplaySnapshot && typeof state.critDisplaySnapshot === 'object') ? state.critDisplaySnapshot : null;
    const list = [];
    for (const unit of battle.units) {
      if (!canShow(unit)) continue;
      const disp = (snap && snap[unit.id]) || null;
      const hp = disp ? disp.hp : unit.hp;
      const dead = disp ? !!disp.dead : !!unit.dead;
      const downed = disp ? !!disp.downed : !!unit.downed;
      if (dead) continue;
      const node = unitNode(unit.id);
      if (!node) continue;
      const y = Math.max(node.position.y, deck) + lift;
      const v = new THREE.Vector3(node.position.x, y, node.position.z).project(cam);
      if (!(v.z > -1 && v.z < 1)) continue;
      list.push({
        id: unit.id,
        x: (v.x * 0.5 + 0.5) * innerWidth,
        y: (-v.y * 0.5 + 0.5) * innerHeight,
        hp: hp,
        maxHp: unit.maxHp,
        side: isCivilian(unit)?'neutral':unit.side === 'party' ? 'party' : 'enemy',
        downed,
        dead,
        dim: downed && !blinkOn,
        /* статусы для игрока: id, остаток ходов, число наложений */
        statuses: (Array.isArray(unit.statuses) ? unit.statuses : [])
          .filter(s => s && Number(s.turns) > 0)
          .map(s => ({ id: s.id, turns: s.turns, value: s.value }))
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
    const battle=battleOf();
    const owner=battle?.units?.find(u=>unitNode(u.id)===node);
    if(owner&&!canShow(owner,battle.visibilityCells?.()||null))return;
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
      if (m.ctl === ctl) {
        if(ctl.combatOn&&usesVerifiedHeroRifleRun(ctl)&&Number.isFinite(m.battleMotionSpeed))return m.battleMotionSpeed;
        return Number.isFinite(m.battleSpeed) ? m.battleSpeed : 0;
      }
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
    /* тот же наблюдатель, что в карточке очереди: поза и статус не расходятся */
    const observer = battleQueueObserverOf(unit, battle);
    const plan = observer ? (typeof battle.coverForecast === 'function'
      ? battle.coverForecast(observer.id,unit.id)
      : typeof battle.forecast === 'function' ? battle.forecast(observer.id,unit.id) : null) : null;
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
    syncFog(battle);
    syncFeedback(battle);
    const heroes = heroesOf();
    const enemies = enemiesOf();
    const enemyPrev = state.enemyPrev;
    const dying = state.dying;
    const snap = (state.critDisplaySnapshot && typeof state.critDisplaySnapshot === 'object') ? state.critDisplaySnapshot : null;
    for (const id of Object.keys(heroes)) {
      const unit = battle.unit(id);
      const member = heroes[id];
      const node = member && member.ctl ? member.ctl.root : null;
      if (!unit || !node) continue;
      const disp = (snap && snap[id]) || null;
      const dead = disp ? !!disp.dead : !!unit.dead;
      node.visible = !dead && !unit.inVent;
      if (!dead) syncWeapon(unit);
    }
    for (const id of Object.keys(enemies)) {
      const unit = battle.unit(id);
      const node = enemies[id];
      if (!unit || !node) continue;
      const disp = (snap && snap[id]) || null;
      const dead = disp ? !!disp.dead : !!unit.dead;
      node.visible = canShow(unit) && (!dead || !!dying?.has(id));
      if(isCivilian(unit))continue;
      const actor = node.userData ? node.userData.enemyActor : null;
      if (!dead) syncWeapon(unit);
      if (actor && typeof actor.setLocomotion === 'function' && enemyPrev) {
        const prev = enemyPrev.get(id);
        if (!unit.dead) {
          const moved = !!prev && (prev.x !== unit.x || prev.z !== unit.z);
          const moving = moved || !!(prev && prev.moving);
          const pose = moving ? 'run' : coverPoseOf(unit);
          unit.battlePose = pose;
          actor.setLocomotion(pose);
          enemyPrev.set(id, { x: unit.x, z: unit.z, moving });
        }
      }
    }
    syncEnemyRate();
    const party = state.party;
    const leadUnit = Array.isArray(party) && party[0] ? battle.unit(party[0].id) : null;
    if (leadUnit && typeof callbacks.onLead === 'function') callbacks.onLead(leadUnit);
  }

  /* Голограмма-приманка: простая проекция-цилиндр и кольцо на полу. Модель
     юнита не нужна; узлы живут по battle.units (kind 'decoy'). */
  function syncDecoys() {
    const battle = battleOf();
    if (!battle) return;
    const snap = (state.critDisplaySnapshot && typeof state.critDisplaySnapshot === 'object') ? state.critDisplaySnapshot : null;
    const alive = new Set();
    for (const unit of battle.units || []) {
      if (!unit || unit.kind !== 'decoy') continue;
      if (!canShow(unit)) continue;
      const disp = (snap && snap[unit.id]) || null;
      const dead = disp ? !!disp.dead : !!unit.dead;
      if (dead) continue;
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

  /* Маршрут юнита из ядра (ход, рывок, толчок, обмен): точки обхода
     препятствий. Вид ведёт модель по ним, а не по прямой к конечной клетке. */
  function movePathOf(unit) {
    return unit && Array.isArray(unit.movePath) && unit.movePath.length ? unit.movePath : null;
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
    const turnK = 1 - Math.exp(-TURN_LERP * dt);
    const enemyRateNow = enemyRate();
    const enemyDt = dt * enemyRateNow;
    const enemyK = 1 - Math.exp(-MOVE_LERP * enemyDt);
    const enemyTurnK = 1 - Math.exp(-TURN_LERP * enemyDt);
    const enemySnap = enemyRateNow >= 100;
    const runSpeed = movement.run || 0;
    for (const id of Object.keys(heroes)) {
      const unit = battle.unit(id);
      const member = heroes[id];
      const node = member && member.ctl ? member.ctl.root : null;
      if (!unit || !node) continue;
      const previousX=node.position.x,previousZ=node.position.z,teleported=!!unit.teleported;
      /* скачок (выход из вентиляции): модель ставится сразу на клетку */
      if (unit.teleported) {
        node.position.x = unit.x;
        node.position.z = unit.z;
        unit.teleported = false;
        unit.movePath = null;
      }
      let dx, dz, dist;
      let moving = false;
      const step = runSpeed * dt;
      const path = movePathOf(unit);
      if (path) {
        /* маршрут ядра: модель идёт по точкам обхода, не срезая стены */
        let remaining = step;
        while (path.length) {
          const wp = path[0];
          if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.z)) { path.shift(); continue; }
          const tx = wp.x - node.position.x, tz = wp.z - node.position.z;
          const gap = Math.hypot(tx, tz);
          if (gap <= MOVE_SNAP) {
            node.position.x = wp.x; node.position.z = wp.z;
            path.shift();
            continue;
          }
          if (gap <= remaining) {
            node.position.x = wp.x; node.position.z = wp.z;
            remaining -= gap;
            path.shift();
            continue;
          }
          const ratio = remaining / gap;
          node.position.x += tx * ratio;
          node.position.z += tz * ratio;
          break;
        }
        if (!path.length) unit.movePath = null;
        const next = movePathOf(unit);
        if (next) {
          const wp = next[0];
          dx = wp.x - node.position.x;
          dz = wp.z - node.position.z;
          dist = Math.hypot(dx, dz);
          moving = true;
        } else {
          dx = unit.x - node.position.x;
          dz = unit.z - node.position.z;
          dist = Math.hypot(dx, dz);
          if (dist <= MOVE_SNAP) {
            node.position.x = unit.x;
            node.position.z = unit.z;
            dx = 0; dz = 0; dist = 0;
          }
        }
      } else {
        dx = unit.x - node.position.x;
        dz = unit.z - node.position.z;
        dist = Math.hypot(dx, dz);
        if (dist <= MOVE_SNAP || dist <= step) {
          node.position.x = unit.x;
          node.position.z = unit.z;
        } else {
          node.position.x += dx / dist * step;
          node.position.z += dz / dist * step;
          moving = true;
        }
      }
      member.battleSpeed = moving ? runSpeed : 0;
      // Visual-only cadence for the verified hero rifle run; preserve the
      // existing movement/path and nominal speed used by every other actor.
      member.battleMotionSpeed=!teleported&&moving&&dt>0?Math.hypot(node.position.x-previousX,node.position.z-previousZ)/dt:0;
      const ctl = member.ctl;
      if (!unit.dead && !unit.downed && typeof ctl.setLocomotion === 'function') {
        if (moving) {
          ctl.setLocomotion('run');
          heroPose.set(id, 'run');
          unit.battlePose = 'run';
        } else {
          const pose = coverPoseOf(unit);
          /* у облика может не быть клипов укрытия: setLocomotion(pose) тогда
             молча выйдет, и прежний клип останется играть на месте. Сначала
             возвращаем idle, затем просим позу. */
          if (pose !== 'idle' && heroPose.get(id) !== pose) ctl.setLocomotion('idle');
          ctl.setLocomotion(pose);
          heroPose.set(id, pose);
          unit.battlePose = pose;
        }
      }
      if (unit.dead || unit.downed) continue;
      let yaw = null;
      if (dist > TURN_MIN || movePathOf(unit)) yaw = Math.atan2(dx, dz);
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
      if(unit.escaped)continue;
      const previousX=node.position.x,previousZ=node.position.z;
      const snapped=!!unit.teleported||enemySnap;
      if (unit.teleported) {
        node.position.x = unit.x;
        node.position.z = unit.z;
        unit.teleported = false;
        unit.movePath = null;
      }
      if (enemySnap && !unit.dead) {
        unit.movePath = null;
        node.position.x = unit.x;
        node.position.z = unit.z;
      }
      let dx, dz, dist;
      let arrived = false;
      const path = movePathOf(unit);
      if (path) {
        /* маршрут ядра: враг подтягивается к каждой точке обхода, не срезая */
        while (path.length) {
          const wp = path[0];
          if (!wp || !Number.isFinite(wp.x) || !Number.isFinite(wp.z)) { path.shift(); continue; }
          const tx = wp.x - node.position.x, tz = wp.z - node.position.z;
          const gap = Math.hypot(tx, tz);
          if (gap <= MOVE_SNAP) {
            node.position.x = wp.x; node.position.z = wp.z;
            path.shift();
            continue;
          }
          node.position.x += tx * enemyK;
          node.position.z += tz * enemyK;
          break;
        }
        if (!path.length) unit.movePath = null;
        const next = movePathOf(unit);
        if (next) {
          const wp = next[0];
          dx = wp.x - node.position.x;
          dz = wp.z - node.position.z;
          dist = Math.hypot(dx, dz);
        } else {
          dx = unit.x - node.position.x;
          dz = unit.z - node.position.z;
          dist = Math.hypot(dx, dz);
          if (dist <= MOVE_SNAP) {
            node.position.x = unit.x;
            node.position.z = unit.z;
            dx = 0; dz = 0; dist = 0;
            arrived = true;
          }
        }
      } else {
        dx = unit.x - node.position.x;
        dz = unit.z - node.position.z;
        dist = Math.hypot(dx, dz);
        arrived = dist <= MOVE_SNAP;
        if (arrived) {
          node.position.x = unit.x;
          node.position.z = unit.z;
          dx = 0; dz = 0; dist = 0;
        } else {
          node.position.x += dx * enemyK;
          node.position.z += dz * enemyK;
        }
      }
      let arrivalPose=null;
      // Movement remains unchanged; expose the actual rendered root speed
      // to NPC locomotion only, not the tactical movement simulation.
      node.userData.enemyMotionSpeed=!snapped&&dt>0?Math.hypot(node.position.x-previousX,node.position.z-previousZ)/dt:0;
      if(isCivilian(unit)&&node.userData.npcBattleCivilian){
        node.userData.npcRoutine=true;node.userData.npcActivity='idle';node.userData.npcAnchor=null;
        node.userData.npcConversation=false;node.userData.npcMoving=!arrived&&!unit.dead;
        node.userData.npcMoveSpeed=node.userData.enemyMotionSpeed;
      }
      if (arrived) {
        const prev = enemyPrev ? enemyPrev.get(id) : null;
        if (prev && prev.moving) {
          prev.moving = false;
          const actor = node.userData ? node.userData.enemyActor : null;
          if (actor && typeof actor.setLocomotion === 'function' && !unit.dead) {
            arrivalPose=coverPoseOf(unit);
            unit.battlePose = arrivalPose;
            actor.setLocomotion(arrivalPose);
          }
        }
      }
      if (unit.dead) continue;
      const actor = node.userData ? node.userData.enemyActor : null;
      const hasPose = !!(actor && typeof actor.setLocomotion === 'function');
      let yaw = null;
      if (dist > TURN_MIN || movePathOf(unit)) yaw = Math.atan2(dx, dz);
      else if (Number.isFinite(unit.facing)) yaw = unit.facing;
      else {
        const hero = nearestLivingHeroOf(battle, unit);
        if (hero) yaw = Math.atan2(hero.x - node.position.x, hero.z - node.position.z);
        // Pose can only affect the fallback yaw, not a finite authored facing.
        // Reuse the just-arrived pose if we already queried it in this frame.
        if (yaw !== null && hasPose && arrived && (arrivalPose??coverPoseOf(unit))==='cover') yaw += Math.PI;
      }
      if (yaw !== null && !node.userData?.enemyModel?.presentDirection) node.rotation.y += shortest(yaw - node.rotation.y) * enemyTurnK;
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
    data.enemyActor?.setPlaybackRate?.(1);
    if (data.enemyModel?.mixer) data.enemyModel.mixer.timeScale = 1;
    if (data.enemyActor && typeof data.enemyActor.reset === 'function') data.enemyActor.reset();
  }

  /* ── жизнь боя ── */
  function start() {
    clearPeaceTargeting();buildOverlay();updateFields(battleOf());
  }

  function stop() {
    clearPeaceTargeting();
    for (const member of Object.values(heroesOf())) if (member?.ctl) shownArms.delete(member.ctl);
    for (const node of Object.values(enemiesOf())) {
      const actor = node?.userData?.enemyActor;
      if (actor) shownArms.delete(actor);
    }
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
    setPeaceTargeting,clearPeaceTargeting,
    updateFields:()=>updateFields(battleOf()),
    setWatch,
    updateNodes,
    syncNodes,
    heroSpeed,
    updateDying,
    updateBars,
    updateFx,
    hitNumber,
    shotFx, syncWeapon, enemyRate, syncEnemyRate,
    grenadeFx:(id,centre,radius,result)=>{
      if(result?.ok===false||grenades.has(result))return;
      if(result)grenades.add(result);
      if(canShow(centre)){
        if(id==='grenade_thermal')callbacks.sfx?.('thermal',centre);
        else emitCombatAreaCue(callbacks.sfx,id,centre,result);
        fields.burst(id,centre,radius);
      }
    },
    startCritFx,
    updateCritFx,
    endCritFx,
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

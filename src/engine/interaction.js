/* ══════════════════════════════════════════════════════════════════════════
   src/engine/interaction.js · взаимодействия, движение и группа
   Подсветка ближайшего объекта и маркер клика, нажатия по объектам и терминал,
   видимость за стенами, ходьба по маршруту, спутники и переключение активного.
   Числа и тексты приходят из данных; движок отдаёт состояние через деп-геттеры
   и сеттеры (player, path, facing, currentSpeed…), владение ими остаётся у него.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { CONFIG, PROPS, CHARACTERS, ITEMS, isCheckTerminal } from '../data.js';
import { t } from '../i18n.js';
import Core, { Bus, State, Codex, Games, Facts, Game, Dialogue, Save, toast, log } from '../core.js';
import { World, triggerTransition } from '../world/index.js';
import { UI } from '../ui2/index.js';

const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
const PT = CONFIG.party || {};
const MK = CONFIG.marker;

export function installInteractions(deps) {
  const { params, shortest, key, scene, Audio, _v, _prev, _dir, ray, ndc,
    applyHeroLook, lookOfGear, centerOnHero, refreshPeacePanel, battleClick, peaceClick } = deps;
  /* состояние, которым владеет только этот блок (движок его не читает) */
  let path = [], pending = null, moveTarget = null, stepAcc = 0, energyAcc = 0, deniedDoor = null;

/* подсветка объекта, с которым можно взаимодействовать */
const focusRing = new THREE.Mesh(
  new THREE.RingGeometry(.5, .68, 40),
  new THREE.MeshBasicMaterial({ color: 0xffb457, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false })
);
focusRing.rotation.x = -Math.PI / 2; focusRing.visible = false; scene.add(focusRing);
function updateFocusRing() {
  const o = deps.nearestTag && World.interactives[deps.nearestTag];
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
  const k = 1 + Math.sin(deps.T * MK.pulseSpeed) * MK.pulseScale;
  clickMarker.scale.setScalar(k);
  clickMarker.material.opacity = MK.opacity / k;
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
function stopMoving() { path = []; moveTarget = null; pending = null; deps.moveState = 'idle'; deps.currentSpeed = 0; _dir.set(0, 0, 0); deps.player.setLocomotion('idle'); hideMarker(); }
function faceObject(o) { deps.facing = Math.atan2(o.position.x - deps.player.root.position.x, o.position.z - deps.player.root.position.z); deps.player.root.rotation.y = deps.facing; }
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
/* Переход через дверь в коопе: партнёр остаётся в комнате, но видит, что дверь
   открылась. Функцию сюда ставит тот же блок ?coop — она отправляет пакет door.
   Без флага здесь null, и переход остаётся местным. */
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
    if (deps.pressShared) deps.pressShared(tag, obj, press);
    else { try { press(); } catch (err) { reportActionError(tag, err); } }
  }
  /* дверь с переходом уводит в соседнюю комнату (src/world/transitions.js).
     Уровень допуска присылаем из состояния игрока: мира он не знает. Отказ
     { denied, text } — не переходим, показываем текст отказа из t(). */
  const step = triggerTransition(tag, deps.player.root.position, State.player.access);
  if (step) {
    if (step.denied) { if (step.text) toast(step.text, 'warn'); Audio.play('deny'); }
    /* прошли — дверь открыта и у партнёра: отправку ставит блок ?coop */
    else if (deps.doorShared) deps.doorShared(tag, step);
    return;
  }
  if (chr) {
    deps.player.gesture('nod'); Dialogue.start(chr.dialogue);
    if (chr.codex) State.flags['found:' + chr.codex] = true;
    Game.notify('dialogue:' + tag); Codex.refresh(); return;
  }
  /* персонаж не из CHARACTERS, но с диалогом из данных комнаты: поле dialogue
     записи room.npcs кладёт на узел ./world/builder.js. Без этой ветки свой
     персонаж редактора уровней молчал бы при нажатии. */
  const talk = obj.userData && obj.userData.dialogue;
  if (typeof talk === 'string' && talk.trim() !== '') {
    deps.player.gesture('nod'); Dialogue.start(talk.trim()); return;
  }
  const p = PROPS[tag]; if (!p) return;
  if ((p.access || 1) > (State.player.access || 1)) { toast(t('toast.access_need', { n: p.access }), 'warn'); Audio.play('deny'); return; }
  if (isCheckTerminal(tag)) { openTerminal(tag); return; }
  if (p.dialogue) { deps.player.gesture('nod'); Dialogue.start(p.dialogue); }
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
  if (res.pending && res.reply) {
    Bus.emit('terminal:pending', true);
    res.reply.then(reply => {
      Bus.emit('terminal:pending', false);
      if (reply?.ok) Codex.refresh();
      else terminalDenied(reply?.error);
    }, () => {
      Bus.emit('terminal:pending', false);
      terminalDenied('disconnected');
    });
  } else if (res.error || res.pending) terminalDenied(res.error);
  else Codex.refresh();
  return res;
}

function terminalDenied(error) {
  const key = error === 'order_required' ? 'prop.main_term.need.mira'
    : error === 'terminal_done' ? 'prop.main_term.already'
    : error === 'terminal_pending' ? 'prop.main_term.pending'
    : error === 'hero_down' ? 'prop.main_term.hero_down'
    : 'prop.main_term.unavailable';
  toast(t(key), error === 'terminal_done' ? 'ok' : 'warn');
}

/* ── терминал GrailOS: вход в контур с проверкой навыка ───────────────────
   Энергия и сохранение обрабатываются в Games после подтверждения броска. */
function openTerminal(tag) {
  if (!isCheckTerminal(tag)) return;
  deps.player.gesture('nod');
  /* Терминал — рабочее место по наряду: контур запускается только заявкой.
     Справочник GrailOS открывается жестом/клавишей кодекса, не терминалом. */
  if (!Games.factDone('f_order_taken')) { toast(t('prop.main_term.need.mira'), 'warn'); Audio.play('deny'); return; }
  if (Games.factDone('f_term_ok')) { toast(t('prop.main_term.already'), 'ok'); return; }
  terminalCheck(tag);
}
/* ── видимость объекта: отрезок игрок→объект не пересекает стены (P5-05) ── */
function segmentHitsWall(x0, z0, x1, z1) {
  if (!deps.wallRects) deps.wallRects = World.colliders.filter(c => c.type === 'wall');
  const dx = x1 - x0, dz = z1 - z0;
  for (const w of deps.wallRects) {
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
function inReach(obj) {
  if (!obj) return false;
  const { x, z } = deps.player.root.position;
  return Math.hypot(x - obj.position.x, z - obj.position.z) <= M.interactRadius
    && !segmentHitsWall(x, z, obj.position.x, obj.position.z);
}
function computeNearest() {
  deps.nearestTag = null;
  if (UI.isBlocked() || !deps.player.ready) return;
  let best = Infinity;
  const px = deps.player.root.position.x, pz = deps.player.root.position.z;
  for (const tag in World.interactives) {
    const o = World.interactives[tag];
    const d = Math.hypot(px - o.position.x, pz - o.position.z);
    if (d > M.interactRadius || d >= best) continue;
    if (segmentHitsWall(px, pz, o.position.x, o.position.z)) continue;
    best = d; deps.nearestTag = tag;
  }
}
/* маршрут в точку. mark — ставить ли маркер клика: по полу он ставится, при
   подходе к объекту (клик по объекту) — нет, там цель видна подсветкой объекта.
   nav нового рендера (src/world/index.js: makeNav) отдаёт route одной путевой
   точкой и resolve — прямоугольником комнаты плюс вынос круга героя из стен. */
function routeTo(target, mark) {
  const nav = World.nav;
  nav.resolve(target, target, State.player.access || 1);
  path = nav.route(deps.player.root.position, target);
  moveTarget = path[path.length - 1];
  if (mark && moveTarget) showMarker(moveTarget); else hideMarker();
  Audio.play('beep');
}
/* ray/ndc приходят из движка (deps): их же использует боевой клик в engine.js */
/* точка под лучом на полу. Сначала — меши пола комнаты (World.floors), затем
   запасная плоскость на уровне палубы героя: пол без меша в списке луч не
   ловит, и клик не должен из-за этого пропадать. null — луч мимо. */
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function tapPoint() {
  const fh = ray.intersectObjects(World.floors);
  if (fh.length) return fh[0].point.clone();
  groundPlane.constant = -deps.player.root.position.y;
  return ray.ray.intersectPlane(groundPlane, new THREE.Vector3());
}
function handleTap(cx, cy) {
  /* бой забирает клик первым: клетка — ходьба по AP, враг — атака или
     способность. Мир при этом не трогается (UI.isBlocked ниже) */
  if (deps.battle && battleClick(cx, cy)) return;
  if (!deps.player.ready || deps.photoMode || UI.isBlocked()) return;
  /* вне боя с выбранным действием клик по цели в мире применяет его (атака,
     способность). Без выбора клик — прежняя ходьба и взаимодействие */
  if (deps.battleSelected && peaceClick(cx, cy)) return;
  deps.lastInput = performance.now();
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, deps.camera);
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
      if (inReach(obj)) {
        stopMoving(); faceObject(obj); interact(tag); return;
      }
      const dir = new THREE.Vector3(deps.player.root.position.x - obj.position.x, 0, deps.player.root.position.z - obj.position.z);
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
function updateMovement(dt) {
  if (!deps.player.ready) return;
  const blocked = UI.isBlocked();
  let want = 0, st = 'idle';
  deps.sprinting = (key('ShiftLeft') || key('ShiftRight') || deps.mobileSprint) && State.player.energy > 5;
  if (!blocked && path.length) {
    const wp = path[0];
    _dir.set(wp.x - deps.player.root.position.x, 0, wp.z - deps.player.root.position.z);
    const d = _dir.length();
    if (d < (path.length === 1 ? M.arriveDist : M.waypointDist)) {
      path.shift();
      /* дошли: маркер клика гаснет здесь, а не по таймеру — он живёт ровно
         столько, сколько герой идёт. Пришли к объекту — сразу взаимодействие. */
      if (!path.length) {
        hideMarker();
        const tag = pending;
        pending = null;
        // Навигация могла сдвинуть конец пути к ближайшей свободной точке.
        if (tag && inReach(World.interactives[tag])) interact(tag);
      }
    } else { _dir.normalize(); st = 'run'; want = params.run * (deps.sprinting ? M.sprintMul : 1); }
  }
  deps.currentSpeed += (want - deps.currentSpeed) * Math.min(1, dt * M.accel);
  if (want === 0 && deps.currentSpeed < .03) deps.currentSpeed = 0;
  if (deps.currentSpeed > .02) {
    _prev.copy(deps.player.root.position);
    deps.player.root.position.addScaledVector(_dir, deps.currentSpeed * dt);
    World.nav.resolve(_prev, deps.player.root.position, State.player.access || 1);
    deps.facing += shortest(Math.atan2(_dir.x, _dir.z) - deps.facing) * Math.min(1, dt * M.turnRate);
    deps.player.root.rotation.y = deps.facing;
    stepAcc += deps.currentSpeed * dt;
    if (stepAcc > M.stepDistance) { stepAcc = 0; Audio.play('step'); }
    State.player.energy = clamp(State.player.energy - deps.currentSpeed * dt * (deps.sprinting ? M.sprintDrain : M.energyDrain), 0, State.player.energyMax);
  } else if (deps.moveState === 'idle') State.player.energy = clamp(State.player.energy + dt * M.energyRegen, 0, State.player.energyMax);
  if (st !== deps.moveState) { deps.moveState = st; deps.player.setLocomotion(st); }

  /* датчики дверей + определение зоны */
  for (const d of World.doorList) {
    const dist = Math.hypot(deps.player.root.position.x - d.x, deps.player.root.position.z - d.z);
    if (dist < 3.4) {
      if ((d.access || 1) <= (State.player.access || 1)) { if (d.target < .5) { World.setDoor(d.id, true); Audio.play('whoosh'); Game.notify('door:open'); } }
      else if (dist < 2.2 && deniedDoor !== d.id) { deniedDoor = d.id; toast(t('toast.door_denied', { name: d.name, n: d.access }), 'warn'); Audio.play('deny'); }
    } else if (deniedDoor === d.id) deniedDoor = null;
  }
  const loc = World.nav.locationAt(deps.player.root.position.x, deps.player.root.position.z);
  if (loc && loc !== deps.lastLocation) { deps.lastLocation = loc; Codex.enterLocation(loc); Game.notify('loc:' + loc); }
  State.player.pos.x = deps.player.root.position.x; State.player.pos.z = deps.player.root.position.z;
  State.player.facing = deps.facing;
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
  if (!deps.party || deps.party.length < 2) return;
  const inBattle = deps.battle !== null;
  const lead = deps.player.root.position;
  const stop = Number.isFinite(PT.followDistance) ? PT.followDistance : 0;
  const resume = stop + (Number.isFinite(PT.followGap) ? PT.followGap : 0);
  const maxSpeed = Number.isFinite(PT.followSpeed) ? PT.followSpeed : M.run;
  for (const m of deps.party) {
    if (m.ctl === deps.player) continue;             /* активным управляет игрок */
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
    m.ctl.update(dt, { t: deps.T, speed, state: st, anim: params.anim });
  }
}

/* место спутника в строю: за спиной активного, веером (followSpread радиан на
   соседа). Точка прогоняется через nav.resolve — в стену спутник не встанет. */
function companionSpot(j, n) {
  const p = deps.player.root.position;
  const gap = Number.isFinite(PT.followDistance) ? PT.followDistance : 0;
  const spread = Number.isFinite(PT.followSpread) ? PT.followSpread : 0;
  const a = deps.facing + Math.PI + (j - (n - 1) / 2) * spread;
  _v.set(p.x + Math.sin(a) * gap, p.y, p.z + Math.cos(a) * gap);
  if (World.nav) World.nav.resolve(_v.clone(), _v);
  return _v;
}

/* поставить всех спутников рядом с активным (вход в комнату, загрузка, смерть
   в бою): по прошлому месту они бы остались в другой комнате навсегда */
function snapCompanions() {
  if (!deps.party || deps.party.length < 2) return;
  const comps = deps.party.filter(m => m.ctl !== deps.player);
  comps.forEach((m, j) => {
    const p = companionSpot(j, comps.length);
    m.ctl.root.position.copy(p);
    m.facing = deps.facing;
    m.ctl.root.rotation.y = deps.facing;
    m.following = false;
    m.ctl.setLocomotion('idle');
  });
}

/* переключение активного по номеру клавиши: i — индекс в config.party.switchKeys,
   он же индекс в составе. Клавиша своего же героя центрирует камеру, как F1
   раньше: поведение одиночной группы не меняется. */
function switchMember(i) {
  const m = deps.party && deps.party[i];
  if (!m) return false;
  if (m.ctl === deps.player) { centerOnHero(); return true; }
  const prev = deps.player;
  /* приказ прежнего героя снимается: иначе новый герой пошёл бы по чужому
     маршруту в ту же точку (stopMoving объявлен ниже — функция поднимается).
     Разгон и направление сбрасывает он же: без этого новый герой доехал бы
     остатком разгона прошлого. */
  stopMoving();
  prev.setMark(false);
  prev.setLocomotion('idle');
  deps.player = m.ctl;
  deps.player.setMark(true);
  /* снаряжение общее на отряд: новый активный герой получает облик по
     надетой броне (LOOKS; уже надетый на него облик не пересоздаётся —
     player.lookId) */
  applyHeroLook(lookOfGear(State.player.gear));
  /* камера переезжает плавно: привязка к новому герою, focus тянется к нему
     через config.camera.followLerp (updateCamera), наклон и дистанция те же */
  deps.camBound = true;
  deps.lastInput = performance.now();
  Audio.play('blip');
  /* активный герой сменился — вне боя у него свои слоты и свой выбор действия */
  if (!deps.battle) { deps.battleSelected = null; refreshPeacePanel(); }
  return true;
}

  return {
    stopMoving, faceObject, grantAccess, interact, terminalCheck, openTerminal,
    reportActionError, segmentHitsWall, computeNearest, routeTo, handleTap,
    updateMovement, updateParty, snapCompanions, switchMember, updateMarker,
    updateFocusRing, showMarker, hideMarker, tapPoint
  };
}

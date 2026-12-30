/* ══════════════════════════════════════════════════════════════════════════
   src/engine/interaction.js · взаимодействия, движение и группа
   Подсветка ближайшего объекта и маркер клика, нажатия по объектам и терминал,
   видимость за стенами, ходьба по маршруту, спутники и переключение активного.
   Числа и тексты приходят из данных; движок отдаёт состояние через деп-геттеры
   и сеттеры (player, path, facing, currentSpeed…), владение ими остаётся у него.
   ══════════════════════════════════════════════════════════════════════════ */

import {arrivalTerminalMode} from '../core/arrival-terminal.js';
import {corpseRecord,corpseContents,takeCorpseLoot} from '../core/corpse-loot.js';
import * as THREE from 'three';
import { CONFIG, PROPS, LOCATIONS, CHARACTERS, ITEMS, DIALOGUES, isCheckTerminal, publicNpcIdentity } from '../data.js';
import { t } from '../i18n.js';
import Core, { Bus, State, Codex, Games, Facts, Game, Dialogue, Save, PartyInformation, host, toast, log, Items, Baggage, setBaggageMutationGuard } from '../core.js';
import { World, triggerTransition } from '../world/index.js';
import { UI } from '../ui2/index.js';
import { pickInteractiveTag, createNpcHoverTracker } from './npc-hover.js';
import {arrivalBenchSlots,arrivalBenchSlotReserved} from '../world/arrival-after-queue.js';
import {arrivalDialogueSpeaker,createDialogueActorBinding} from './arrival-dialogue-focus.js';

const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;
const PT = CONFIG.party || {};
const MK = CONFIG.marker;

// Only authored local mechanism positions, in the same world x/z frame as movement.
// Unknown coordinates preserve the existing non-positional cue.
function environmentalFoleyOptions(source,listener){
  if(!Number.isFinite(source?.x)||!Number.isFinite(source?.z)||!Number.isFinite(listener?.x)||!Number.isFinite(listener?.z))return undefined;
  const distance=Math.hypot(source.x-listener.x,source.z-listener.z);
  return Number.isFinite(distance)?{environmentalDistance:distance,foleySource:source.x+','+source.z}:undefined;
}

export function installInteractions(deps) {
  const { params, shortest, key, scene, Audio, _v, _prev, _dir, ray, ndc,
    applyHeroLook, lookOfGear, centerOnHero, refreshPeacePanel, battleClick, peaceClick } = deps;
  /* состояние, которым владеет только этот блок (движок его не читает) */
  let path = [], pending = null, moveTarget = null, stepAcc = 0, energyAcc = 0, deniedDoor = null;
 let seatSession=null, baggageSession=null;
 const dialogueBinding=createDialogueActorBinding(()=>deps.player?.root);
 const localArrivalTalk=()=>State.player.location==='loc_main'&&host().mode==='local';
 setBaggageMutationGuard(({tag,roomId,memberId})=>{
   const s=baggageSession;
   return !!s&&s.tag===tag&&s.roomId===roomId&&s.memberId===memberId&&s.actor===deps.player&&
     State.player.location===roomId&&Items.activeMemberId()===memberId&&World.interactives[tag]===s.obj&&
     s.obj.visible!==false&&s.obj.userData.lockerOpen===true&&!deps.battle&&!deps.photoMode&&!State.dialogue&&inReach(s.obj);
 });
 Bus.on('dialogue',()=>{
   if(!localArrivalTalk())return;
   const talk=arrivalDialogueSpeaker(State.dialogue,DIALOGUES,World.interactives,State.player.location);
   dialogueBinding.bind(talk?.actor||null,talk?.speaker==='arrival_queue_marek',State.dialogue?.id);
 });
 Bus.on('dialogue:end',dialogueBinding.clear);
 function leaveSeat(nextTag=null){
   if(!seatSession)return false;
   seatSession.leaving=true;seatSession.nextTag=nextTag;
   deps.currentSpeed=0;deps.player.setLocomotion('idle');
   return true;
 }
 // Battle and restoration replace the actor pose; never resume an old chair approach.
 function cancelSeatSession(){seatSession?.release?.();seatSession=null;}
 function occupySeat(tag,obj){
   if(tag==='vonom_exam_seat')return;
   if(tag==='arrival_mira_chair'&&World.interactives.mira?.visible!==false&&World.interactives.mira){toast(t('prop.seat.occupied'),'warn');return;}
   if(!inReach(obj))return;
   const root=deps.player.root, yaw=obj.rotation.y||0;
   const prior=root.position.clone(),p=obj.position;
   let x=p.x,z=p.z,release;
   if(tag==='arrival_wait'){
     const available=arrivalBenchSlots(obj).filter(s=>!arrivalBenchSlotReserved(obj,s.slot));
     available.sort((a,b)=>Math.hypot(a.x-prior.x,a.z-prior.z)-Math.hypot(b.x-prior.x,b.z-prior.z));
     if(!available.length){toast(t('prop.seat.occupied'),'warn');return;}
     x=available[0].x;z=available[0].z;
     // The avatar is still at the approach until the sit clip begins.
     // Reserve the same slot the two existing NPC seat routines check.
     const slots=obj.userData.npcSeatSlots??={},key=String(available[0].slot);
     slots[key]='player';
     release=()=>{if(slots[key]==='player')delete slots[key];};
   }
   seatSession={tag,room:State.player.location,actor:deps.player,approach:prior,leaving:false,nextTag:null,release};
   if(State.player.location==='loc_main'&&tag==='arrival_wait'){
     seatSession.mount={x,z,yaw};
     deps.moveState='idle';deps.currentSpeed=0;
     return;
   }
   root.position.set(x,prior.y,z);deps.facing=yaw;root.rotation.y=yaw;deps.moveState='idle';deps.currentSpeed=0;deps.player.setLocomotion('sit');
 }
 function speakWith(obj){if(!localArrivalTalk())dialogueBinding.bind(obj);}

/* подсветка объекта, с которым можно взаимодействовать */
const focusRing = new THREE.Mesh(
  new THREE.RingGeometry(.5, .68, 40),
  new THREE.MeshBasicMaterial({ color: 0xffb457, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false })
);
focusRing.rotation.x = -Math.PI / 2; focusRing.visible = false; scene.add(focusRing);
function arrivalReturnFocusZ(roomId,tag,z,rect) {
  // The actual perimeter door is snapped to the north deck edge by placeDoor.
  // Keep this cosmetic ring on the visible deck, not half in the cutaway void.
  if(roomId!=='loc_corridor'||tag!=='corridor_door'||!Number.isFinite(rect?.z)||!(rect?.d>0))return z;
  return Math.max(z,rect.z-rect.d/2+.68+.10);
}
function updateFocusRing() {
  const o = deps.nearestTag && World.interactives[deps.nearestTag];
  if (!o) { focusRing.visible = false; return; }
  /* кольцо — по мировому уровню узла: в комнате палубы −1 объект стоит ниже,
     и кольцо на y = 0 висело бы над его палубой */
  o.getWorldPosition(_v);
  focusRing.position.set(_v.x, _v.y + .04, arrivalReturnFocusZ(State.player.location,deps.nearestTag,_v.z,LOCATIONS.loc_corridor?.rect));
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
function stopMoving() { path = []; moveTarget = null; pending = null; deps.arrivalBodyState=null; stepAcc=0; deps.moveState = 'idle'; deps.currentSpeed = 0; _dir.set(0, 0, 0); deps.player.setLocomotion('idle'); hideMarker(); }
function faceObject(o) {
  const pos = deps.player.root.position;
  const yaw = Math.atan2(o.position.x - pos.x, o.position.z - pos.z);
  const delta = shortest(yaw - deps.facing);
  deps.facing = yaw;
  deps.player.root.rotation.y = yaw;
  if (Math.abs(delta) >= Math.PI / 2) deps.player.act?.('turn', { direction: Math.sign(delta) });
}
function grantAccess(level) {
  if (level > (State.player.access ?? 1)) {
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
function openBaggageLocker(tag,obj){
  const p=PROPS[tag];
  if(!p||host().mode!=='local'||deps.battle||deps.photoMode||!inReach(obj)){
    toast(t('baggage.error.baggage_unavailable'),'warn');return;
  }
  if((p.access??1)>(State.player.access??1)){toast(t('toast.access_need',{n:p.access??1}),'warn');Audio.play('deny');return;}
  const press=obj.userData?.pressAnim;
  if(typeof press!=='function'||typeof obj.userData.lockerOpen!=='boolean'){
    toast(t('baggage.error.baggage_unavailable'),'warn');return;
  }
  const wasOpen=obj.userData.lockerOpen;
  try{if(!wasOpen)press()}catch(err){reportActionError(tag,err);return;}
  if(!obj.userData.lockerOpen)return;
  // Only the confirmed physical latch opening; reopening the UI must not replay it.
  if(!wasOpen)Audio.play('locker_open',environmentalFoleyOptions(obj.position,deps.player?.root?.position));
  const s={tag,roomId:State.player.location,memberId:Items.activeMemberId(),actor:deps.player,obj};
  baggageSession=s;
  const closeBaggage=()=>{
    if(baggageSession===s)baggageSession=null;
    if(State.player.location===s.roomId&&World.interactives[tag]===obj&&obj.userData.lockerOpen){
      try{press()}catch(err){reportActionError(tag,err)}
    }
  };
  try{
    UI.openBaggage(()=>Baggage.rows(),({id,direction,count,all})=>Core.host().dispatch({
      name:'baggageTransfer',payload:{tag,roomId:s.roomId,memberId:s.memberId,id,direction,count,all}
    }),closeBaggage);
  }catch(err){closeBaggage();reportActionError(tag,err)}
}

function interact(tag) {
  if(seatSession&&seatSession.actor===deps.player&&seatSession.room===State.player.location){if(!seatSession.leaving)leaveSeat(tag===seatSession.tag?null:tag);return;}
  if(State.player.location==='loc_main'&&State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved)return;
  if (tag.startsWith('door:')) {
    const d = World.doors[tag.slice(5)]; if (!d) return;
    if ((d.access ?? 1) > (State.player.access ?? 1)) { toast(t('toast.door_locked', { n: d.access }), 'warn'); Audio.play('deny'); return; }
    const open=d.target < .5; if(World.setDoor(d.id, open)) Audio.play(open?'door_open':'whoosh',environmentalFoleyOptions(d.node?.position,deps.player?.root?.position)); return;
  }
  const chr = Object.values(CHARACTERS).find(c => c.tag === tag);
  const obj = World.interactives[tag]; if (!obj || obj.visible === false) return;
  stopMoving();
  if(obj.userData?.corpseId){
    const room=State.player.location,id=obj.userData.corpseId;
    if(deps.battle||!inReach(obj)||obj.userData.corpseRoom!==room)return;
    const r=corpseRecord(State.world,room,id);if(!r)return;
    faceObject(obj);
    UI.openLoot(tag,()=>corpseContents(State.world,room,id,ITEMS),itemId=>{
      if(deps.battle||State.player.location!==room||World.interactives[tag]!==obj||!inReach(obj))return false;
      const chosen=takeCorpseLoot(State.world,room,id,itemId,ITEMS);
      if(!chosen.length)return false;
      for(const row of chosen){Items.add(row.id,row.count);Codex.linkItem(row.id);}
      deps.player.act?.('use',{itemId:chosen[0].id});
      toast(t('toast.got',{name:chosen.map(row=>ITEMS[row.id]?.name||row.id).join(', ')}),'ok');
      Audio.play('chord');Save.auto();return true;
    },t('loot.corpse_title',{name:r.name}));
    return;
  }
  if(State.player.location==='loc_main'&&(tag==='library_5'||tag==='mycofarms_shelf_k2_1')){
    toast(t(tag==='library_5'?'prop.arrival_med_console.denied':'prop.arrival_admin_console.denied'),'warn'); Audio.play('deny'); return;
  }
  if(obj.userData?.interactionAnchor?.kind==='seat'){occupySeat(tag,obj);return;}
  if(!obj.userData?.npcId||!localArrivalTalk())faceObject(obj);
  if(obj.userData?.groundItem){
    if(inReach(obj) && Core.host().dispatch({name:'itemPickup',payload:{tag,roomId:State.player.location}})?.ok) {
      // Gameplay ownership already committed. Keep only the old noninteractive
      // proxy until the LEFT-handed pickup reaches it, never the right-hand socket.
      if(deps.player.act?.('floorPickup')>0)deps.preserveFloorPickupVisual?.(tag,obj,deps.player);
    }
    return;
  }
  // The baggage cabinet is a useful two-way inventory, not a decorative toggle.
  if(tag==='library_3'&&State.player.location==='loc_main'){openBaggageLocker(tag,obj);return;}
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
    deps.player.gesture('nod');
    const roomDialogue = obj.userData?.dialogue;
    const queueDialogue=tag==='cross'&&host().mode==='local'?World.arrivalQueueDialogue?.(State.flags):null;
    if(queueDialogue){Dialogue.start(queueDialogue);return;}
    speakWith(obj);
    Dialogue.start(typeof roomDialogue === 'string' && roomDialogue.trim() ? roomDialogue.trim() : chr.dialogue);
    if (chr.codex) State.flags['found:' + chr.codex] = true;
    Game.notify('dialogue:' + tag); Codex.refresh(); return;
  }
  /* персонаж не из CHARACTERS, но с диалогом из данных комнаты: поле dialogue
     записи room.npcs кладёт на узел ./world/builder.js. Без этой ветки свой
     персонаж редактора уровней молчал бы при нажатии. */
  const talk = obj.userData && obj.userData.dialogue;
  if (typeof talk === 'string' && talk.trim() !== '') {
    deps.player.gesture('nod'); speakWith(obj); Dialogue.start(talk.trim()); return;
  }
  const p = PROPS[tag];
  if ((p?.access ?? 1) > (State.player.access ?? 1)) { deps.player.gesture('shake'); toast(t('toast.access_need', { n: p.access }), 'warn'); Audio.play('deny'); return; }
  const anchor = obj.userData?.interactionAnchor;
  const pos = deps.player.root.position;
  if (anchor && !isCheckTerminal(tag) && inReach(obj) &&
      Math.hypot(obj.position.x - pos.x, obj.position.z - pos.z) <= anchor.reach) {
    if(anchor.kind==='seat')deps.player.setLocomotion('sit');
     else deps.player.act?.(anchor.kind==='terminal'?'pressButton':'work');
  }
  if (!p) return;
  if (isCheckTerminal(tag)) { openTerminal(tag); return; }
  if (p.dialogue) { deps.player.gesture('nod'); Dialogue.start(p.dialogue); }
  if (p.codex) { PartyInformation.markFlag('found:' + p.codex); Codex.refresh(); Game.notify('codex:' + p.codex); UI.openCodex?.(p.codex); }
  if (p.item) {
    const roomAtOpen=State.player.location;
    UI.openLoot(tag, () => Games.propContents(tag), id => {
      if (State.player.location !== roomAtOpen || !inReach(obj)) return false;
      const chosen=Games.propContents(tag).filter(row=>id===null||row.id===id);
      if (!Games.takeProp(tag,id)) return false;
      deps.player.act?.('use', { itemId: chosen[0].id });
      for (const row of chosen) {
        Codex.linkItem(row.id);
        if (ITEMS[row.id]?.use?.access) grantAccess(ITEMS[row.id].use.access);
      }
      toast(t('toast.got', { name: chosen.map(row=>ITEMS[row.id]?.name||row.id).join(', ') }), 'ok');
      Audio.play('chord');
      if (Games.propTaken(tag) && p.event && !chosen.some(row=>p.event==='item:'+row.id)) Game.notify(p.event);
      Save.auto();
      return true;
    });
    return;
  }
  if (p.event) Game.notify(p.event);
  if (p.fact) Facts.set(p.fact, true);
  Save.auto();
}

/* Проверка навыка на терминале: d20, разные факты по исходу.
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
  if(tag==='main_term'&&arrivalTerminalMode(State.flags)==='public'){
    deps.player.act?.('terminalCode');UI.openTerminal('arrivalInfo');return;
  }
  /* Терминал — рабочее место по наряду: контур запускается только заявкой.
     Справочник GrailOS открывается жестом/клавишей кодекса, не терминалом. */
  if (!Games.factDone('f_order_taken')) { deps.player.gesture('shake'); toast(t('prop.main_term.need.mira'), 'warn'); Audio.play('deny'); return; }
  if (Games.factDone('f_term_ok')) { toast(t('prop.main_term.already'), 'ok'); return; }
  deps.player.act?.('terminalCode');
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
    if (o.visible === false) continue;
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
// Fresh queue completion requests the same pending-interaction path used by
// an ordinary click. An existing action always wins, including floor routes.
function arrivalQueueInputIdle(){
  return localArrivalTalk()&&deps.player.ready&&!deps.battle&&!deps.battleSelected&&!deps.photoMode
    &&!UI.isBlocked()&&!State.dialogue&&!seatSession&&!pending&&!path.length
    &&!(deps.currentSpeed>.05)&&!(State.flags.f_arrival_security_alert&&!State.flags.f_arrival_security_resolved);
}
function beginArrivalQueueHandoff(point){
  if(!arrivalQueueInputIdle()||!State.flags.f_arrival_queue_done||State.flags.registered||
    !point||!Number.isFinite(point.x)||!Number.isFinite(point.z))return false;
  const tag='cross',obj=World.interactives[tag];
  if(!obj||obj.visible===false||!World.nav)return false;
  if(inReach(obj)){interact(tag);return true;}
  // The authored counter is now free. If another actor occupies it or the
  // normal resolved point cannot reach the registrar, leave manual input free.
  if(Object.values(World.interactives).some(n=>n!==obj&&n.visible!==false&&n.userData?.npcId&&
    Math.hypot(n.position.x-point.x,n.position.z-point.z)<.65))return false;
  const target=new THREE.Vector3(point.x,deps.player.root.position.y,point.z);
  World.nav.resolve(target,target,State.player.access??1);
  if(Math.hypot(target.x-obj.position.x,target.z-obj.position.z)>M.interactRadius||
    segmentHitsWall(target.x,target.z,obj.position.x,obj.position.z))return false;
  pending=tag;routeTo(target,false);
  return pending===tag&&!!path.length;
}
function routeTo(target, mark) {
  deps.arrivalBodyState=null;
  const nav = World.nav;
  nav.resolve(target, target, State.player.access ?? 1);
  const from=seatSession?.approach||deps.player.root.position;
  // Unreachable routes must not leave the actor running into a wall or keep an NPC paused.
  path = nav.route(from, target, {allowFallback:!pending});
  if(!path.length){
    if(seatSession){pending=null;moveTarget=null;deps.currentSpeed=0;hideMarker();}
    else stopMoving();
    return;
  }
  if(seatSession)leaveSeat();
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
function pickAt(cx,cy) {
  ndc.set(cx/innerWidth*2-1,-(cy/innerHeight)*2+1);
  ray.setFromCamera(ndc,deps.camera);
  return pickInteractiveTag(ray.intersectObjects(World.interactiveRoots.filter(o=>o.visible!==false),true),World.interactives);
}
function describeHover(tag) {
  const o=World.interactives[tag],d=o?.userData;
  if(!o||o.visible===false)return null;
  if(d?.groundItem)return {name:ITEMS[d.groundItem]?.name||''};
  if(d?.corpseId)return {name:t('loot.corpse_title',{name:d.corpseName})};
  if(!d?.npcId)return null;
  const who=publicNpcIdentity(d.npcId,State.flags,d.npcName,d.npcRole);
  if(!who)return null;
  return {name:who.name};
}
const npcHover=createNpcHoverTracker({
  pick:pickAt,describe:describeHover,
  motion(tag){
    const o=World.interactives[tag],c=deps.camera;
    if(!o||o.visible===false)return 'gone';
    const p=o.position;
    return [State.player.location,p.x,p.y,p.z,c.position.x,c.position.y,c.position.z,c.quaternion.x,c.quaternion.y,c.quaternion.z,c.quaternion.w,c.zoom].map(v=>typeof v==='number'?Math.round(v*20):v).join('|');
  },
  sceneMotion(){
    const c=deps.camera;
    let s=State.player.location+'|'+[c.position.x,c.position.y,c.position.z,c.quaternion.x,c.quaternion.y,c.quaternion.z,c.quaternion.w,c.zoom].map(v=>Math.round(v*20)).join(',');
    for(const tag in World.interactives){
      const o=World.interactives[tag]; if(!o||o.visible===false) continue;
      const p=o.position; s+='|'+tag+':'+Math.round(p.x*20)+','+Math.round(p.y*20)+','+Math.round(p.z*20);
    }
    return s;
  },
  blocked:()=>!deps.player?.ready||deps.photoMode||deps.battle||deps.battleSelected||UI.isBlocked(),
  show:v=>UI.setNpcHover(v)
});
function handleTap(cx, cy, pointerType='mouse') {
  /* бой забирает клик первым: клетка — ходьба по AP, враг — атака или
     способность. Мир при этом не трогается (UI.isBlocked ниже) */
  if (deps.battle && battleClick(cx, cy)) return;
  if (!deps.player.ready || deps.photoMode || State.dialogue || UI.isBlocked()) return;
  /* вне боя с выбранным действием клик по цели в мире применяет его (атака,
     способность). Без выбора клик — прежняя ходьба и взаимодействие */
  if (deps.battleSelected && peaceClick(cx, cy)) return;
  deps.lastInput = performance.now();
  const tag=pickAt(cx,cy);
  if(tag){
      const obj=World.interactives[tag];
      if (!obj) return;
      if(pointerType==='touch')npcHover.touch(tag,cx,cy);
      /* клик по объекту — действие, а не только ходьба: герой уже в радиусе
         взаимодействия (movement.interactRadius — тот же радиус, что у Space и
         подсветки) и объект виден (не за стеной, segmentHitsWall) — объект
         срабатывает сразу с текущего места. Издалека клик остаётся приказом
         подойти: маршрут к точке подхода, действие по прибытии
         (updateMovement → interact). */
      if (inReach(obj)) {
        stopMoving();
        if(!(obj.userData?.npcId||obj.userData?.interactionAnchor?.kind==='seat')||!localArrivalTalk())faceObject(obj);
        interact(tag); return;
      }
      const dir = new THREE.Vector3(deps.player.root.position.x - obj.position.x, 0, deps.player.root.position.z - obj.position.z);
      if (dir.lengthSq() < .01) dir.set(0, 0, 1);
      dir.normalize();
      pending = tag; routeTo(obj.position.clone().addScaledVector(dir, PROPS[tag]?.approach || 1.9), false); return;
  }
  if(pointerType==='touch')npcHover.clear();
  const p = tapPoint();
  if (p) {
    pending = null;
    routeTo(p, true);
    // Only an accepted floor command resumes follow. A subsequent pan wins.
    const from=seatSession?.approach||deps.player.root.position;
    if (!deps.camBound && !deps.battle && !deps.battleSelected && path.length &&
        Math.hypot(moveTarget.x-p.x,moveTarget.z-p.z)<M.arriveDist &&
        Math.hypot(moveTarget.x-from.x,moveTarget.z-from.z)>=M.arriveDist) centerOnHero();
  }
}

/* ── движение ── */
/* Герой идёт ТОЛЬКО по маршруту из клика (path). WASD/джойстик к нему не
   относятся — ими панорамируется камера (panCamera). */
// Only local peaceful Arrival movement. Do not add moving bodies to the
// persistent static grid: that would invalidate door/cutaway/transition data.
// Snapshot just live NPC centres, then keep the actual step outside the same
// 0.75m clearance used by their ambient routines.
function arrivalPeaceBodies() {
  const bodies=[],seen=new Set();
  const add=o=>{
    if(!o||seen.has(o)||o.visible===false||!o.userData?.npcId||o.userData?.corpseId)return;
    const p=o.position;if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.z))return;
    seen.add(o);bodies.push({x:p.x,z:p.z});
  };
  for(const o of Object.values(World.interactives||{}))add(o);
  // Vonom loses his interaction tag while still physically walking out.
  if(State.flags?.f_arrival_onboarding_complete&&!World.interactives?.vonom)
    add(World.roomRenderGroup?.getObjectByName?.('npc:vonom'));
  return bodies;
}
function arrivalBodyBlocksStep(from,to,bodies) {
  const dx=to.x-from.x,dz=to.z-from.z,len2=dx*dx+dz*dz,clearance=.75;
  if(len2<1e-12)return false;
  return bodies.some(o=>{
    const ax=from.x-o.x,az=from.z-o.z,d0=Math.hypot(ax,az);
    const dot=ax*dx+az*dz;
    // A legacy saved/standing overlap must be able to separate naturally,
    // not be trapped or teleported by this correction.
    if(d0<clearance&&dot>=0&&Math.hypot(to.x-o.x,to.z-o.z)>d0+1e-6)return false;
    const u=Math.max(0,Math.min(1,-dot/len2));
    return Math.hypot(ax+dx*u,az+dz*u)<clearance-1e-5;
  });
}
function rejectArrivalBodyStep(from,to,dt) {
  const bodies=arrivalPeaceBodies();
  let state=deps.arrivalBodyState;
  if(state)state.retryIn=Math.max(0,state.retryIn-dt);
  if(!arrivalBodyBlocksStep(from,to,bodies))return false;
  // Restore precise pre-step position, not a push through a static wall or
  // an instantaneous move into an adjacent cell. Limit failed retries by
  // simulation time and only reroute when a real command still exists.
  to.copy(from);deps.currentSpeed=0;stepAcc=0;
  if(!path.length||!moveTarget){stopMoving();return true;}
  state=deps.arrivalBodyState|| (deps.arrivalBodyState={blockedFor:0,retryIn:0,detour:false});
  state.blockedFor+=Math.max(0,dt);
  if(state.blockedFor>=1.6){
    stopMoving();toast(t('toast.arrival_path_occupied'),'warn');return true;
  }
  if(state.retryIn<=0){
    state.retryIn=.28;
    const reroute=World.nav.strictRoute?.(from,moveTarget,bodies);
    if(reroute?.length){
      path=reroute;state.detour=true;
      // Same original goal/pending action; no new command, save or beep.
    }
  }
  return true;
}
function updateMovement(dt) {
  if (!deps.player.ready) return;
  const blocked = UI.isBlocked();
  if(State.dialogue&&!seatSession&&!deps.battle&&localArrivalTalk()){
    const heading=dialogueBinding.faceSpeaker(dt);
    if(Number.isFinite(heading))deps.facing=heading;
  }
  if(seatSession){
    if(seatSession.room!==State.player.location||seatSession.actor!==deps.player){cancelSeatSession();}
    else if(seatSession.leaving){
      if(['sit','typing','sitIn','sitToType','typeToSit','sitOut','sitTalk'].includes(deps.player.motionState)){deps.currentSpeed=0;return;}
      const old=seatSession,root=deps.player.root;
      // After standing, walk out of the chair to the known free approach
      // instead of teleporting a metre at the end of the stand-up clip.
      const distance=Math.hypot(old.approach.x-root.position.x,old.approach.z-root.position.z);
      if(distance>.035){
        const dx=old.approach.x-root.position.x,dz=old.approach.z-root.position.z;
        const step=Math.min(distance,1.15*dt);
        deps.facing=Math.atan2(dx,dz);root.rotation.y=deps.facing;
        deps.player.setLocomotion('walk');deps.currentSpeed=1.15;
        root.position.x+=dx/distance*step;root.position.z+=dz/distance*step;
        return;
      }
      cancelSeatSession();root.position.copy(old.approach);deps.currentSpeed=0;deps.moveState='idle';deps.player.setLocomotion('idle');
      if(old.nextTag && inReach(World.interactives[old.nextTag])) {interact(old.nextTag);return;}
    }else if(seatSession.mount){
      const root=deps.player.root,m=seatSession.mount,p=root.position;
      const dx=m.x-p.x,dz=m.z-p.z,distance=Math.hypot(dx,dz);
      const step=Math.max(0,Math.min(dt,.1)),walk=distance>.371;
      const diff=(walk?Math.atan2(dx,dz):m.yaw)-root.rotation.y;
      const turn=Math.atan2(Math.sin(diff),Math.cos(diff));
      deps.facing=root.rotation.y+=Math.max(-5*step,Math.min(5*step,turn));
      deps.currentSpeed=0;
      if(Math.abs(turn)>.12){deps.player.setLocomotion('idle');return;}
      deps.player.setLocomotion(walk?'walk':'sit');
      const advance=walk?Math.min(distance-.37,step*1.15):Math.min(distance,step*.70);
      if(distance>0){p.x+=dx*advance/distance;p.z+=dz*advance/distance;}
      if(walk)deps.currentSpeed=1.15;
      else if(advance>=distance){seatSession.mount=null;deps.facing=root.rotation.y=m.yaw;}
      return;
    }else {deps.currentSpeed=0;return;}
  }
  if (!blocked && path.length && ['sit','typing','sitIn','sitToType','typeToSit','sitOut','sitTalk'].includes(deps.player.motionState)) {
    deps.player.setLocomotion('idle');
    deps.currentSpeed=0;return;
  }
  let want = 0, st = 'idle';
  /* в скрытности не спринтуют: тихий шаг медленнее обычного */
  deps.sprinting = !deps.sneaking
    && (key('ShiftLeft') || key('ShiftRight') || deps.mobileSprint);
  if (!blocked && path.length) {
    const wp = path[0];
    _dir.set(wp.x - deps.player.root.position.x, 0, wp.z - deps.player.root.position.z);
    const d = _dir.length();
    const waypointDist=deps.arrivalBodyState?.detour?Math.min(M.waypointDist,.16):M.waypointDist;
    if (d < (path.length === 1 ? M.arriveDist : waypointDist)) {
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
    } else {
      _dir.normalize();
      /* в скрытности играет клип ходьбы, а не замедленный бег */
      st = deps.sneaking ? 'walk' : 'run';
      const sneak = deps.sneaking ? (Number.isFinite(deps.sneakSpeedMul) ? deps.sneakSpeedMul : 0.55) : 1;
      want = params.run * sneak * (deps.sprinting ? M.sprintMul : 1);
    }
  }
  deps.currentSpeed += (want - deps.currentSpeed) * Math.min(1, dt * M.accel);
  if (want === 0 && deps.currentSpeed < .03) deps.currentSpeed = 0;
  if (blocked || (st==='idle' && !path.length)) stepAcc=0;
  if (deps.currentSpeed > .02) {
    _prev.copy(deps.player.root.position);
    deps.player.root.position.addScaledVector(_dir, deps.currentSpeed * dt);
    World.nav.resolve(_prev, deps.player.root.position, State.player.access ?? 1);
    const bodyBlocked=!blocked&&!deps.battle&&!deps.battleSelected&&!deps.photoMode&&State.player.location==='loc_main'&&localArrivalTalk()
      &&rejectArrivalBodyStep(_prev,deps.player.root.position,dt);
    if(bodyBlocked){st='idle';_dir.set(0,0,0);}
    else {
      deps.facing += shortest(Math.atan2(_dir.x, _dir.z) - deps.facing) * Math.min(1, dt * M.turnRate);
      deps.player.root.rotation.y = deps.facing;
    }
    // FOOTSTEP_DISTANCE: count actual post-collision displacement, not
    // intended speed. Never emit during idle/deceleration or blocked UI.
    if (!blocked && (st==='walk' || st==='run')) {
      const moved=Math.hypot(deps.player.root.position.x-_prev.x,deps.player.root.position.z-_prev.z);
      if (moved>1e-5 && dt>0) {
        stepAcc+=Math.min(moved,deps.currentSpeed*dt);
        if (stepAcc>=M.stepDistance) { stepAcc%=M.stepDistance; Audio.play('step',{foleySource:'player'}); }
      }
    }
  }
  if (st !== deps.moveState) { deps.moveState = st; deps.player.setLocomotion(st); }

  /* датчики дверей + определение зоны */
  for (const d of World.doorList) {
    const dist = Math.hypot(deps.player.root.position.x - d.x, deps.player.root.position.z - d.z);
    if (dist < 3.4) {
      if ((d.access ?? 1) <= (State.player.access ?? 1)) { if (d.target < .5) { if(World.setDoor(d.id, true)){ Audio.play('door_open',environmentalFoleyOptions(d.node?.position,deps.player?.root?.position)); Game.notify('door:open'); } } }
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
  const maxSpeed = Number.isFinite(PT.followSpeed) ? PT.followSpeed : M.run;
  const present=deps.presentParty||deps.party;
  const followers=new Set(deps.followers||deps.party.map(m=>m.id));
  for (const m of present) {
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
    } else if(seatSession&&seatSession.actor===deps.player&&seatSession.room===State.player.location) {
      // Seated hero is not a formation target inside the furniture.
      m.following=false;m.ctl.setLocomotion('idle');
    } else if(followers.has(m.id)) {
      /* спутник идёт не к герою, а к своему месту в строю: узор задан
         кнопкой «Строй» (companionSpot) */
      const mates = present.filter(x => x.ctl !== deps.player&&followers.has(x.id));
      const j = Math.max(0, mates.indexOf(m));
      const spot = companionSpot(j, Math.max(1, mates.length));
      const dx = spot.x - root.position.x, dz = spot.z - root.position.z;
      const d = Math.hypot(dx, dz);
      const arrive = 0.25;
      m.following = d > arrive;
      if (m.following && d > 1e-4) {
        /* отряд идёт тихо вместе с активным: тот же клип ходьбы */
        st = deps.sneaking ? 'walk' : 'run';
        /* не перебежать цель: за кадр — не больше, чем осталось до неё */
        speed = Math.min(maxSpeed, d / Math.max(dt, 1e-4));
        _dir.set(dx, 0, dz).normalize();
        _prev.copy(root.position);
        root.position.addScaledVector(_dir, speed * dt);
        root.position.y = lead.y;                 /* та же палуба, что у активного */
        if (World.nav) World.nav.resolve(_prev, root.position, State.player.access ?? 1);
        m.facing += shortest(Math.atan2(_dir.x, _dir.z) - m.facing) * Math.min(1, dt * M.turnRate);
        root.rotation.y = m.facing;
      }
      m.ctl.setLocomotion(st);
    } else {m.following=false;m.ctl.setLocomotion('idle');}
    m.ctl.update(dt, { t: deps.T, speed, state: st, anim: params.anim });
  }
}

/* узор строя: смещение спутника j из n относительно активного героя.
   back - метров позади, side - вбок (плюс вправо от взгляда). Узоры:
   fan - веер за спиной, column - колонна, wedge - клин, circle - кольцо
   вокруг героя, spread - широкий веер. */
function companionOffset(j, n) {
  const gap = Number.isFinite(PT.followDistance) ? PT.followDistance : 1;
  const spread = Number.isFinite(PT.followSpread) ? PT.followSpread : 0.5;
  const mid = j - (n - 1) / 2;
  switch (deps.formation) {
    case 'column':
      return { back: gap * (j + 1), side: 0 };
    case 'wedge': {
      const row = Math.floor(j / 2) + 1;
      const sign = j % 2 === 0 ? -1 : 1;
      return { back: gap * row, side: sign * gap * row * 0.6 };
    }
    case 'circle': {
      const a = (j / Math.max(1, n)) * Math.PI * 2 + Math.PI;
      return { back: -Math.cos(a) * gap, side: Math.sin(a) * gap };
    }
    case 'spread':
      return { back: gap, side: mid * spread * 2 * gap };
    case 'fan':
    default:
      return { back: gap, side: gap * Math.sin(mid * spread) };
  }
}

/* место спутника в строю: точка прогоняется через nav.resolve — в стену
   спутник не встанет. */
function companionSpot(j, n) {
  const p = deps.player.root.position;
  const off = companionOffset(j, n);
  const f = deps.facing;
  const fx = Math.sin(f), fz = Math.cos(f);
  /* вперёд — взгляд героя, вправо — перпендикуляр к нему */
  _v.set(p.x - fx * off.back + fz * off.side, p.y, p.z - fz * off.back - fx * off.side);
  if (World.nav) World.nav.resolve(_v.clone(), _v);
  return _v;
}

/* поставить всех спутников рядом с активным (вход в комнату, загрузка, смерть
   в бою): по прошлому месту они бы остались в другой комнате навсегда */
function snapCompanions() {
  if (!deps.party || deps.party.length < 2) return;
  const followers=new Set(deps.followers||deps.party.map(m=>m.id));
  const comps = (deps.presentParty||deps.party).filter(m => m.ctl !== deps.player&&followers.has(m.id));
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
  const prevId = (deps.party.find(x => x.ctl === prev) || {}).id;
  deps.player = m.ctl;
  deps.player.setMark(true);
  /* у каждого участника своё снаряжение: активный получает свой набор,
     облик надевается по его броне (LOOKS; уже надетый не пересоздаётся —
     player.lookId) */
  deps.onMemberSwitch?.(prevId, m.id);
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
    updateFocusRing, showMarker, hideMarker, tapPoint, npcHover,
    cancelSeatSession:()=>{cancelSeatSession();dialogueBinding.clear();}, pendingInteraction: () => pending,
    arrivalQueueInputIdle, beginArrivalQueueHandoff
  };
}

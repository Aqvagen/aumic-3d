import {arrivalTerminalMode} from '../core/arrival-terminal.js';
import {codexStateFromGame} from '../core/codex-visibility.js';
/* ==========================================================================
   src/ui2 · единственный слой интерфейса игры.
   Точка входа: строит каркас (сцена, загрузка, узлы монтирования), монтирует
   меню, кодекс, HUD, диалог, окна, паузу, настройки и экран боя, и отдаёт
   движку фасад UI/Bridge. Старый слой (src/ui.js, hud2d, shell2d,
   styles.css и файлы ui-*.css) удалён — этот модуль его заменяет.
   ========================================================================== */
import { t } from '../i18n.js';
import { Bus, State, Save, Game, Games, Dialogue, StationMap, PartyInformation, Quests, Merchant, host as coreHost } from '../core.js';
import { CONFIG, LOCATIONS, HEROES, ITEMS, PROPS, CHARACTERS, QUESTS, publicNpcIdentity } from '../data.js';
import COMBAT_DATA from '../../assets/data/combat.json' with {type:'json'};
import {mountAttributeCreation} from './attribute-creation.js';
import { mountMenu, DEMO_ROOMS, routeDemoMenuAction } from './menu.js';
import {shouldDeferInitialScene,createColdTitleGate,afterColdTitlePaint,createColdTitlePresentation} from '../engine/cold-title.js';
import { mountCodex, loadCodexData } from './codex.js';
import { mountHud } from './hud.js';
import { mountStationMap } from './station-map.js';
import { mountDialogue } from './dialogue.js';
import { mountPanels } from './panels.js';
import { mountPause } from './pause.js';
import {mountTutorial} from './tutorial.js';
import { mountSaveSlots, slotTitle } from './save-slots.js';
import { mountNpcHover } from './npc-hover.js';
import { mountSettings } from './settings.js';
import { mountCombat } from './combat.js';
import {mountStatusPicker} from './status-picker.js';
import {mountLoot} from './loot.js';
import {mountBaggage} from './baggage.js';
import {mountMerchant} from './merchant.js';

const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];
const TICK_STEP = .15;
const BOOT_MIN = 8;
const BOOT_SPAN = 90;
const BOOT_CLOSE_MS = 350;
const BOOT_STALL_MS = 15000;

/* ── каркас страницы: узлы приходят из index.html ── */
function node(id) {
  let n = document.getElementById(id);
  if (!n) { n = document.createElement('div'); n.id = id; document.body.appendChild(n); }
  return n;
}

const chrome = node('ui2-chrome');
/* виньетка и зерно — в кадре рендера (src/engine.js: ColorGrade между bloom и
   OutputPass), CSS-слои поверх канваса сняты: иначе эффект двойной */
chrome.innerHTML = '<div id="gridOverlay"></div>';

const boot = node('boot');
/* DOM собираем узлами и textContent: t() отдаёт plain text, не HTML */
{
  const card = document.createElement('div');
  card.className = 'boot-card';
  const logo = document.createElement('div');
  logo.className = 'boot-logo';
  logo.textContent = t('boot.title');
  const sub = document.createElement('div');
  sub.className = 'boot-sub';
  sub.textContent = t('boot.sub');
  const barWrap = document.createElement('div');
  barWrap.id = 'bootBarWrap';
  const bar = document.createElement('div');
  bar.id = 'bootBar';
  bar.className = 'indet';
  barWrap.appendChild(bar);
  const msg = document.createElement('div');
  msg.id = 'bootMsg';
  msg.textContent = t('boot.loading');
  const retry = document.createElement('button');
  retry.id='bootRetry';retry.type='button';retry.className='btn boot-retry';retry.hidden=true;
  retry.textContent=t('boot.cold_retry');retry.addEventListener('click',()=>location.reload());
  card.append(logo, sub, barWrap, msg,retry);
  boot.appendChild(card);
}

const menuHost = node('ui2-menu');
const codexHost = node('ui2-codex');
const uiHost = node('ui2-screens');
codexHost.hidden = true;
document.body.classList.add('set-hidden');

const bootBar = boot.querySelector('#bootBar');
const bootMsg = boot.querySelector('#bootMsg');
const bootRetry = boot.querySelector('#bootRetry');

let api = null;
const tutorial=mountTutorial(uiHost,()=>api?.isTouch);
let coldTitleGate=null,coldTitlePresentation=null,bootCloseTimer=null,bootSlowTimer=null;
let menuOpen = true;
let dlgView = null;
let choiceLock = false;
let tickAcc = 0;
let promptTarget = null;
let terminalPending = false;

/* ── экраны ── */
const npcHoverUi=mountNpcHover(uiHost);
const stationMap=mountStationMap(uiHost,{
  state:()=>({map:StationMap.sync(),player:State.player,flags:State.flags}),
  canTravel:()=>api?.canMapTravel?.(),onTravel:id=>api?.mapTravel?.(id),
  onOpenChange:()=>syncBody(),onExplore:()=>tutorial.complete('station_map')
});
const hud = mountHud(uiHost, {
  onCodex: (id) => UI.openCodex(id),
  onJournal: () => UI.toggleJournal(),
  onMap: () => UI.toggleMap(),
  onBag: () => UI.toggleInventory(),
  onFormation: (id) => api && api.formation && api.formation(id),
  getFormations: () => (api && api.formations ? api.formations : []),
  getFormation: () => api?.currentFormation,
  movePartyMember: (source,target) => api?.movePartyMember(source,target),
  getParty:()=>api?.party||[],
  switchParty:id=>api?.switchPartyMember(id),
  splitParty:ids=>api?.splitParty(ids),
  joinParty:(a,ids)=>api?.joinParty(a,ids),
  onPause: () => pause.open(),
  onGesture: (kind) => api && api.gesture(kind),
  onPhoto: () => api && api.setPhoto(true),
  onInteract: () => api && api.interactNearest(),
  onSprint: () => (api ? api.toggleSprint() : false),
});

const dialogue = mountDialogue(uiHost, {
  onVisibleChoices:list=>tutorial.visibleChoices(list),
  onCommittedChoice:choice=>tutorial.choice(choice),
  onChoice: (i) => UI.dialogueChoice(i),
  onOpenChange: () => syncBody(),
  locked: () => choiceLock,
  setLocked: (v) => { choiceLock = !!v; },
});

const panels = mountPanels(uiHost, {
  onTerminalSelection:id=>tutorial.terminalSelection(id),
  onTutorialAction:id=>tutorial.action(id),
  onJournalSelection:hasSource=>tutorial.selected('journal','journal',hasSource?'clues':null),
  onInventorySelection:gear=>tutorial.selected('inv','inventory',gear?'equipment':null),
  api: () => api,
  toast: (text, kind) => hud.pushToast(text, kind),
  onCodex: (id) => UI.openCodex(id),
  onNewGame: () => UI.startNew(1),
  onSaveSlots: (mode,text) => openSaveSlots(mode,text,()=>panels.close('term')),
  onOpenChange: () => syncBody(),
});

// The world key handler suppresses Tab, arrows and Space. Keep normal
// keyboard operation inside the currently visible exploration dialog.
document.addEventListener('keydown',e=>{
  const dialog=e.target.closest?.('.r7-explore[role="dialog"]');
  if(!dialog)return;
  if(dialog.id==='journal'&&e.code==='KeyJ'){
    e.stopPropagation();if(!e.repeat)panels.close('journal');return;
  }
  if(e.key===' '||e.key.startsWith('Arrow')){e.stopPropagation();return;}
  if(e.key!=='Tab')return;
  e.stopPropagation();
  const focusable=[...dialog.querySelectorAll('button:enabled,input:enabled,[tabindex="0"],a[href]')]
    .filter(n=>n.getClientRects().length&&!n.closest('[hidden],[inert]'));
  const first=focusable[0],last=focusable.at(-1);
  if(first&&e.target===(e.shiftKey?first:last)){
    e.preventDefault();(e.shiftKey?last:first).focus();
  }
});

const pause = mountPause(uiHost, {
  onHelp:Save.isDemo?.()?null:tutorial.help,
  isBattle: () => combat.isBattle(),
  onSettings: () => settings.open(),
  onAbout: () => panels.openCredits(),
  onSaveSlots: mode => openSaveSlots(mode,null,action=>{ if(action==='load')pause.close(); else pause.refresh(); }),
  onOpenChange: () => syncBody(),
});

const settings = mountSettings(uiHost, {
  api: () => api,
  onOpenChange: () => syncBody(),
});

const menu = mountMenu(menuHost, {
  onAction: onMenuAction,
  demoMode: (() => { try { const q = new URLSearchParams(location.search); return q.has('demo') && DEMO_ROOMS.has(q.get('room') || 'loc_main'); } catch (e) { return false; } })(),
  demoIsolated: Save.isDemo?.() || false,
});
const attributeCreation=mountAttributeCreation(uiHost,{base:CONFIG.player.attrs,budget:CONFIG.player.startAttributePoints,max:CONFIG.player.startAttributeMax,hero:COMBAT_DATA.hero,onOpenChange:()=>syncBody()});
const slots = mountSaveSlots(uiHost,{
  list:()=>Save.slots(),
  onDelete:()=>{ if(menuOpen)refreshTitle(); if(pause.isOpen())pause.refresh(); },
  locationName:id=>LOCATIONS[id]?.name,
  heroName:id=>HEROES[id]?.name,
  perform(action,slot,overwrite,text){
    const map={save:'saveGame',load:'loadGame',delete:'deleteSave',import:'importSave'};
    return coreHost().dispatch({name:map[action],payload:{slot,overwrite,confirmed:overwrite,text}});
  },
  onOpenChange:()=>syncBody()
});
function openSaveSlots(mode,text,onSuccess){
  if (Save.isDemo?.()) { hud.pushToast(t('demo.save_blocked'), 'warn'); return; }
  slots.open(mode,{text,replaceSession:State.started,onSuccess:action=>{onSuccess?.(action);if(menuOpen&&action==='load')closeMenu();}});
}

/* бой: экран только показывает и передаёт нажатия, бой ведёт движок
   (src/engine.js). Обратная связь — через фасад api: к моменту нажатия он уже
   собран, поэтому вызов идёт через него, а не через импорт движка. */
const combat = mountCombat(uiHost, {
  onSlot: (i) => api && api.combatSlot(i),
  onOrderMove: (from, to) => api && api.skillbarMove(from, to),
  onOrderReset: () => api && api.skillbarReset(),
  onOrderEdit: (active) => api && api.skillbarEdit(active),
  onEndTurn: () => api && api.combatEndTurn(),
  onDelayTurn: () => api && api.combatDelayTurn(),
  onFlee: () => api && api.combatFlee(),
  onQueueClick: (id) => api && api.combatQueueClick(id),
  onQueueHover: (id) => api && api.combatQueueHover(id),
  onQueueInfo: (id) => api && api.combatQueueInfo(id),
  onResultContinue: () => api && api.combatResult('continue'),
  onResultLoad: () => api && api.combatResult('load'),
  onResultRestart: () => api && api.combatResult('restart'),
});

/* ── состояние слоёв ── */
const codexVisible = () => !codexHost.hidden;
const lootWindow=mountLoot(uiHost,{onOpenChange:()=>syncBody(),onTake:()=>tutorial.complete('loot')});
const baggageWindow=mountBaggage(uiHost,{onOpenChange:()=>syncBody(),onTransfer:()=>tutorial.complete('storage')});
const merchantWindow=mountMerchant(uiHost,{merchant:Merchant,items:ITEMS,getInventory:()=>State.inv,onOpenChange:()=>syncBody(),onTrade:()=>tutorial.complete('trade')});
const anyModal = () => panels.anyOpen() || lootWindow.isOpen() || baggageWindow.isOpen() || merchantWindow.isOpen();
const combatStatusPicker=mountStatusPicker(uiHost,{onOpenChange:()=>syncBody()});
const anyOverlay = () => stationMap.isOpen() || pause.isOpen() || settings.isOpen() || slots.isOpen() || attributeCreation.isOpen() || combatStatusPicker.isOpen();

function syncBody() {
  tutorial.hide();
  document.body.classList.toggle('modal-open', anyModal() || Dialogue.active || anyOverlay() || codexVisible());
  document.body.classList.toggle('menu-open', menuOpen);
  if(menuOpen||anyModal()||anyOverlay()||Dialogue.active||codexVisible())npcHoverUi.set(null);
}

function refreshTitle() {
  const info = Save.info();
  if (!info) { menu.setSave(null); return; }
  const d = info.time, p = (n) => String(n).padStart(2, '0');
  const stamp = d.getTime() > 0 ? ' · ' + p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) : '';
  menu.setSave(slotTitle(info) + ' · ' + t('title.save_prefix') + info.level + t('title.save_act') + (ROMAN[info.act] || info.act) + stamp);
}

function openMenu() {
  merchantWindow.close();
  if(stationMap.isOpen())stationMap.close();
  menuOpen = true;
  hud.setVisible(false);
  menuHost.hidden = false;
  if(coldTitleGate?.phase==='loading')menu.setActive(false);else menu.setActive(true);
  refreshTitle();
  syncBody();
  if (!document.body.classList.contains('modal-open')) menu.focus();
}

let arrivalCover=null;
async function presentArrival(mode,enter){
  if(arrivalCover)return;
  const cover=document.createElement('div');
  const caption=document.createElement('p'),skip=document.createElement('button');
  cover.className='arrival-film';
  caption.textContent=t('arrival.film.caption');
  skip.type='button';
  skip.textContent=t('arrival.film.skip');
  cover.append(caption,skip);
  arrivalCover=cover;
  const wasOpen=menuOpen;
  menuOpen=true; // suspend the world using the same gate as the opaque title
  menu.setActive(false);
  document.body.classList.add('arrival-playing');
  document.body.append(cover);
  try{await api.playArrival(mode,cover);}
  catch(error){console.warn('[arrival film]',error);}
  finally{
    menuOpen=wasOpen;
    document.body.classList.remove('arrival-playing');
    cover.classList.add('arrival-cut');
    if(coldTitlePresentation?.phase==='ready')boot.classList.add('arrival-entry');
    enter();
    if(menuOpen)menu.setActive(true);
    if(menuOpen||coldTitlePresentation?.blockingEntry){cover.remove();arrivalCover=null;}
  }
}

function closeMenu() {
  if(State.started)coldTitlePresentation?.beginEntry();
  menuOpen = false;
  menuHost.hidden = true;
  menu.setActive(false);
  hud.setVisible(true);
  syncBody();
}


const DEMO_ROOM_LABEL = {
  loc_main: 'demo.arrival',
  loc_arena_ares: 'demo.ares',
  loc_arena_builds: 'demo.builds',
};

function onMenuAction(action) {
  if(coldTitleGate?.request(action))return;
  if (action === 'new') { UI.startNew(1); return; }
  if (action === 'settings') { settings.open(); return; }
  if (action === 'about') { panels.openCredits(); return; }
  if (action === 'load') { openSaveSlots('load'); return; }
  if (routeDemoMenuAction(action, {
    href: location.href,
    startDemo: roomId => UI.startDemo(roomId),
    navigate: href => { location.href = href; },
  })) return;
  /* Continue always restores newest valid saved checkpoint. */
  if (Save.isDemo?.()) { hud.pushToast(t('demo.save_blocked'), 'warn'); return; }
  if (Game.continueGame()) closeMenu();
  else hud.pushToast(t('save.not_found'), 'warn');
}

/* ── кодекс: один экран, монтируется по требованию ── */
let codex = null;
let codexToken = 0;
let returnFocus=null;

/* живое представление State.flags для кодекса: found:<id> / read:<id> */
function readProxy(prefix,flags) {
  const seed=Object.fromEntries(Object.entries(flags).filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k.slice(prefix.length),v]));
  return new Proxy(seed,{
    get:(target,prop)=>typeof prop==='string'?PartyInformation.flag(prefix+prop):target[prop],
    has:(_,prop)=>typeof prop==='string'&&!!PartyInformation.flag(prefix+prop)
  });
}

function codexState() {
  const flags=codexStateFromGame(State).flags,seen = {};
  for (const k of Object.keys(flags)) if (k.startsWith('loc:')) seen[k.slice(4)] = true;
  const quests = {};
  for (const id of Object.keys(State.quests)) {
    const q = State.quests[id];
    quests[id] = { done: q.status === 'done', branch: q.stage };
  }
  const items = Object.keys(State.inv || {}).filter((id) => (State.inv[id] || 0) > 0);
  return {
    hero: State.player.hero,
    found: readProxy('found:',flags),
    read: readProxy('read:',flags),
    flags,
    facts: State.flags,
    items,
    seen,
    knowledge: State.knowledge,
    loc: State.player.location,
    quests,
    credits: State.player.credits,
    maskActive: items.indexOf('masklink') >= 0,
    level: State.player.access ?? 1,
    dict: { heroes: HEROES, locations: LOCATIONS, items: ITEMS, quests: QUESTS, facts: State.flags },
  };
}

async function openCodex(id) {
  const fromJournal=panels.isOpen('journal');
  const token = ++codexToken;
  if(codexHost.hidden)returnFocus=document.activeElement;
  codexHost.hidden = false;
  uiHost.inert=true;
  syncBody();
  if (codex) { codex.destroy(); codex = null; }
  try {
    codexHost.textContent=t('explore.loading');
    const data=await loadCodexData();
    if(token!==codexToken)return;
    const current=await mountCodex(codexHost,{
      data,state:codexState(),initial:id,fromJournal:panels.isOpen('journal'),
      questsFor:source=>Quests.list().filter(q=>Quests.knownLeads(q).some(l=>l.knowledge===source)),
      onJournal:quest=>{closeCodex();panels.showQuest(quest);},
      onExit:closeCodex
    });
    if(token!==codexToken){current.destroy();return;}
    codex=current;
    if(fromJournal&&typeof id==='string'&&id.startsWith('knowledge:'))tutorial.action('clues');
  } catch (err) {
    if(token!==codexToken)return;
    console.warn('[ui2] кодекс не открылся:', err);
    closeCodex();
  }
}

function closeCodex() {
  codexToken += 1;
  codexHost.hidden = true;
  uiHost.inert=false;
  if (codex) { codex.destroy(); codex = null; }
  returnFocus?.focus?.({preventScroll:true});returnFocus=null;
  syncBody();
}

/* ── фасады для движка ── */
export const Bridge = {
  api: null,
  /* экран боя: движок зовёт его методы (show/setView/setLog/setForecast/
     showResult/close). Через фасад, а не импортом модуля: движок уже
     импортирует этот файл, и обратный импорт замкнул бы цикл */
  combat: null,
  shell: {
    pause: () => pause.open(),
    settings: () => settings.open(),
  },
};
Bridge.combat = combat;

/* Факты и Codex переехали в ядро (src/core.js): ui2 работает через
   host().dispatch({name, payload}) — setFact, enterLocation, linkCodexItem. */

function showColdLoading(label){
  clearTimeout(bootCloseTimer);bootCloseTimer=null;
  bootMsg.textContent=t(label);bootMsg.classList.remove('err');
  bootBar.classList.remove('err');bootBar.classList.add('indet');bootBar.style.width='';
  bootRetry.hidden=true;boot.classList.add('cold-loading');boot.classList.remove('done');
  boot.setAttribute('aria-busy','true');
  clearTimeout(bootSlowTimer);
  // Slow hardware/network is not a failure: offer a reload without claiming
  // progress or aborting an in-flight valid load. A real ready signal still wins.
  bootSlowTimer=setTimeout(()=>{bootSlowTimer=null;bootMsg.textContent=t(label)+' · '+t('boot.cold_slow');bootRetry.hidden=false;},30000);
}
function hideColdLoading(){
  clearTimeout(bootSlowTimer);bootSlowTimer=null;
  boot.classList.remove('cold-loading');boot.classList.add('done');
  boot.setAttribute('aria-busy','false');bootRetry.hidden=true;
}

export const UI = {
  // The staged title remains usable without creating any WebGL world. The
  // original boot panel is restored before the first engine-side operation.
  deferInitialScene(href){
    if(!shouldDeferInitialScene(href))return null;
    if(coldTitleGate)return coldTitleGate.requested;
    const escape=e=>{if(e.code==='Escape'&&coldTitleGate?.cancel()){e.preventDefault();e.stopPropagation();}};
    coldTitleGate=createColdTitleGate({
      onStart(){
        coldTitlePresentation.start();menu.setActive(false);
        document.addEventListener('keydown',escape,true);
        return afterColdTitlePaint();
      },
      onSettled(){document.removeEventListener('keydown',escape,true);menu.setActive(menuOpen);},
      dispatch:onMenuAction
    });
    coldTitlePresentation=createColdTitlePresentation({show:showColdLoading,hide:hideColdLoading,dispatchReady:()=>coldTitleGate.complete()});
    boot.classList.add('done');
    return coldTitleGate.requested;
  },
  coldSceneStage(label){coldTitlePresentation?.stage(label);},
  initialSceneReady(){coldTitlePresentation?.engineReady();},
  initialGameFrameReady(ready){coldTitlePresentation?.frameReady(ready);},
  initialActorsPhase(){return coldTitlePresentation?.phase||null;},
  initialActorsProgress(done,total,labelKey='boot.cold_hero'){
    if(coldTitlePresentation?.phase!=='entry'||!total)return;
    const label=t(labelKey)+' · '+done+'/'+total;
    const text=bootRetry.hidden?label:label+' · '+t('boot.cold_slow');
    if(bootMsg.textContent!==text)bootMsg.textContent=text;
    bootBar.classList.remove('indet');bootBar.style.width=(100*done/total)+'%';
  },
  startNew(actId = 1, opts) {
    // Demo restart/result must reinitialize the demo scenario, not campaign creation.
    const demoRoom = Save.isDemo?.() ? (Save.demoRoom?.() || State.player?.location) : null;
    if (demoRoom && DEMO_ROOMS.has(demoRoom)) {
      UI.startDemo(demoRoom);
      return;
    }
    if(opts?.intro!==false&&!opts?.startingAttrs){
      attributeCreation.open(attrs=>{
        const enter=()=>UI.startNew(actId,{...opts,startingAttrs:attrs});
        const mode=actId===1&&!Save.isDemo?.()&&api?.arrivalMode?.();
        if(mode)void presentArrival(mode,enter);
        else enter();
      });
      return;
    }
    if (Game.newGame(actId, opts) === false) return;
    if(actId===1&&opts?.intro!==false&&!Save.isDemo?.())tutorial.start(State,{fresh:true});
    closeMenu();
    if (api) api.teleportHome();
    panels.renderQuests();
    panels.renderLog();
    hud.pushToast(t('menu.newgame_act') + (ROMAN[actId] || actId), 'ok');
    refreshTitle();
  },

  startDemo(roomId) {
    if (!DEMO_ROOMS.has(roomId)) return;
    if (Game.newGame(1, { intro: false, demoRoom: roomId }) === false) return;
    closeMenu();
    if (api) api.teleportHome();
    panels.renderQuests();
    panels.renderLog();
    hud.pushToast(t('demo.entry') + ': ' + t(DEMO_ROOM_LABEL[roomId] || roomId), 'ok');
    refreshTitle();
  },
  openMenu: () => openMenu(),
  openSaveSlots:mode=>openSaveSlots(mode),

  init(a) {
    api = a;
    let orbitStart=null;
    api.controls?.addEventListener('start',()=>{
      orbitStart=UI.isBlocked()?null:api.controls.getAzimuthalAngle();
    });
    api.controls?.addEventListener('end',()=>{
      if(orbitStart!==null&&Math.abs(api.controls.getAzimuthalAngle()-orbitStart)>.01)UI.cameraUsed();
      orbitStart=null;
    });
    panels.renderLog();
    panels.renderQuests();
    refreshTitle();
    openMenu();
  },

  presentRoomFrame(roomId,logicalRoomId,ready){hud.presentRoomFrame(roomId,logicalRoomId,ready);},
  cameraUsed(){tutorial.complete('camera');},
  tutorialCombatTurn(){tutorial.action('combat_wait_end');},
  tick(dt, ctx) {
    if(arrivalCover&&!menuOpen&&State.started&&ctx.player?.ready){
      arrivalCover.remove();arrivalCover=null;
    }
    if(merchantWindow.isOpen()&&combat.isBattle())merchantWindow.close();
    if(baggageWindow.isOpen()&&combat.isBattle())baggageWindow.close();
    tickAcc += dt;
    const near = ctx.nearest && !UI.isBlocked() ? ctx.nearest : null;
    if (near !== promptTarget || tickAcc >= TICK_STEP) {
      tickAcc = 0;
      promptTarget = near;
      const p = State.player;
      const prop = near && near.indexOf('door:') !== 0 ? PROPS[near] : null;
      const npcData=near&&ctx.world?.interactives?.[near]?.userData;
      const chr=npcData?.npcId?publicNpcIdentity(npcData.npcId,State.flags,npcData.npcName,npcData.npcRole):null;
      const door = near && near.indexOf('door:') === 0 ? ctx.world.doors[near.slice(5)] : null;
      let label = door ? door.name
        : npcData?.corpseId?t('loot.corpse_search',{name:npcData.corpseName}):chr ? chr.name : prop?.prompt;
      if (near === 'main_term') {
        if(arrivalTerminalMode(State.flags)==='public')label=t('arrival.info.prompt');
        else if (!Games.factDone('f_order_taken')) label = t('prop.main_term.prompt_order');
        else if (Games.factDone('f_term_ok')) label = t('prop.main_term.prompt_done');
        else if (terminalPending) label = t('prop.main_term.pending');
        else label = t(Games.factDone('f_term_fail') ? 'prop.main_term.retry' : 'prop.main_term.check');
      }
      if (near && label) {
        const blocked = door && door.access > (p.access ?? 1);
        /* клавиша действия — Space (E занята поворотом камеры); на тач-экране
           там кнопка ✦. Обе подписи — ключи из assets/data/lang/ru.json. */
        const act = api && api.isTouch ? t('hint.interact_touch') : t('hint.interact');
        hud.setPrompt(act + ' — ' + label + (blocked ? t('interact.access_suffix') + door.access : ''));
      } else hud.setPrompt(null);
      hud.setInteractEnabled(!!near);
    }
    hud.drawMinimap(ctx);
    panels.tick(dt, ctx);
    if(tutorial.active){
      const panel=merchantWindow.isOpen()?'merchant':baggageWindow.isOpen()?'baggage':
        lootWindow.isOpen()?'loot':stationMap.isOpen()?'map':panels.isOpen('inv')?'inv':
        panels.isOpen('journal')?'journal':panels.isOpen('term')?'term':null;
      const hidden=menuOpen||coldTitlePresentation?.blockingEntry||api?.photo||codexVisible()||
        pause.isOpen()||settings.isOpen()||slots.isOpen()||attributeCreation.isOpen()||panels.isOpen('credits')||
        combatStatusPicker.isOpen()||(panel==='map'&&!stationMap.ready)||(panel==='merchant'&&!merchantWindow.ready);
      tutorial.tick(dt,State,ctx,{panel,tab:panels.inventoryTab,tutorialAvailability:panel==='inv'?panels.tutorialAvailability:null,dialogue:dlgView,hidden,
        unavailable:(panel==='term'&&panels.terminalLocked)||(panel==='loot'&&!lootWindow.hasContents),
        battle:combat.isBattle()?(combat.tutorialContext()||{}):null,party:hud.hasParty});
    }
  },

  // Only the opaque title screen replaces the 3D scene entirely. In-game
  // pause, settings, dialogs and overlays do not use this flag.
  isTitleOpen() { return menuOpen; },
  isBlocked() {
    /* бой тоже блокирует мир: ходьба по клику, взаимодействия и клавиша
       действия в бою принадлежат экрану боя, а не герою на полу. Мирный вид
       панели способностей (combat.isBattle() === false, панель видна всегда
       вне боя, PLAN §3.1 п.10) мир не запирает: ходьба, клики и взаимодействия
       работают как обычно */
    return !!coldTitlePresentation?.blockingEntry || menuOpen || anyModal() || anyOverlay() || codexVisible() || Dialogue.active
      || combat.isBattle() || !!(api && api.photo);
  },
  isModal() {
    return !!coldTitlePresentation?.blockingEntry || menuOpen || anyModal() || anyOverlay() || codexVisible();
  },

  pickCombatStatus(statuses,callback){combatStatusPicker.open(statuses,callback);},
  escape() {
    if(coldTitlePresentation?.blockingEntry)return;
    if(merchantWindow.isOpen()){merchantWindow.close();return;}
    if(lootWindow.isOpen()){lootWindow.close();return;}
    if(baggageWindow.isOpen()){baggageWindow.close();return;}
    if(stationMap.isOpen()){stationMap.back();return;}
    if(combatStatusPicker.isOpen()){combatStatusPicker.close();return;}
    if(attributeCreation.isOpen()){attributeCreation.close();return;}
    if (slots.isOpen()) { slots.close(); return; }
    if (panels.isOpen('credits')) { panels.close('credits'); return; }
    if (codexVisible()) { if(codex)codex.back();else closeCodex();return; }
    if (panels.isOpen('term')) { panels.close('term'); return; }
    if (panels.isOpen('inv')) { panels.close('inv'); return; }
    if (panels.isOpen('journal')) { if(!panels.journalBack())panels.close('journal');return; }
    if (settings.isOpen()) { settings.close(); return; }
    if (pause.isOpen()) { pause.close(); return; }
    if (Dialogue.active) { Dialogue.end(); return; }
    if (api && api.photo) { api.setPhoto(false); return; }
    if (menuOpen) { if (menu.back()) return; if (State.started) closeMenu(); return; }
    pause.open();
  },

  setInvTab: (tab) => panels.setInvTab(tab),
  toggleInventory: () => panels.toggleBag(),
  toggleJournal: () => panels.toggleJournal(),
  toggleMap: () => {if(stationMap.isOpen())stationMap.close();else if(State.started&&!UI.isBlocked())stationMap.open();},
  isMapOpen:()=>stationMap.isOpen(),
  openTerminal: (pane) => panels.openTerminal(pane),
  openLoot: (tag,contents,take,label=null) => lootWindow.open(label||PROPS[tag]?.label||tag,contents,take),
  openBaggage: (contents,transfer,close) => baggageWindow.open(contents,transfer,close),
  openCodex: (id) => openCodex(id),

  dialogueChoice(i) { if(dlgView)dialogue.activateSlot(i); },

  setNpcHover(value){npcHoverUi.set(value);},
  setPhotoUI(on) { if(on)npcHoverUi.set(null); panels.setPhotoUI(on); },
  setSneak(on) { hud.setSneak(on); },
  setPerfVisible(on) { hud.setPerfVisible(on); },
  drawPerf(s) { hud.drawPerf(s); },
  syncParams() { panels.syncParams(); },

  bootProgress(p) {
    if(coldTitlePresentation?.phase==='initial')return; // whole-scene progress is not the hero item ratio
    bootBar.classList.remove('indet');
    const v = Math.min(1, Math.max(0, Number(p) || 0));
    bootBar.style.width = (BOOT_MIN + BOOT_SPAN * v) + '%';
  },
  bootDone(msg) {
    if(coldTitlePresentation){coldTitlePresentation.heroReady();return;}
    bootBar.classList.remove('indet');
    bootBar.style.width = '100%';
    bootMsg.textContent = msg;
    clearTimeout(bootCloseTimer);
    bootCloseTimer=setTimeout(() => {bootCloseTimer=null;boot.classList.add('done');}, BOOT_CLOSE_MS);
  },
};

export default UI;

/* ── события ядро ── */
Bus.on('toast', ({ text, kind }) => hud.pushToast(text, kind));
Bus.on('log', () => panels.renderLog());
Bus.on('quest', () => panels.renderQuests());
Bus.on('knowledge', () => { if (codex && !codexHost.hidden) codex.refresh(codexState()); });
Bus.on('items', () => { if (panels.isOpen('inv')) panels.renderInventory(); });
Bus.on('inventory:context',()=>{if(panels.isOpen('inv'))panels.renderInventory();});
Bus.on('act', ({ id, title }) => hud.showAct(id, title));
Bus.on('location', ({ id, first }) => {lootWindow.close();baggageWindow.close();merchantWindow.close();hud.showLocation(id, first);});
Bus.on('dice', (r) => hud.showDice(r));
Bus.on('terminal:pending', (waiting) => { terminalPending = waiting; });
Bus.on('dialogue', (v) => {
  lootWindow.close();
  baggageWindow.close();
  merchantWindow.close();
  dlgView = v;
  choiceLock = false;
  dialogue.open(v);
});
Bus.on('merchant:open',({vendorId,label})=>{
  if(!menuOpen&&!combat.isBattle()&&Merchant.info(vendorId).ok)merchantWindow.open(vendorId,label);
});
Bus.on('dialogue:end', ({id}={}) => {
  tutorial.dialogueEnd(id);
  dlgView = null;
  choiceLock = false;
  dialogue.close();
});
Bus.on('loaded', (_,restore) => {
  hud.resetRoomPresentation();
  const demo=!!Save.isDemo?.();
  tutorial.start(State,{restore:!!restore&&!demo,demo});
  lootWindow.close();
  baggageWindow.close();
  merchantWindow.close();
  npcHoverUi.set(null);
  panels.renderLog();
  panels.renderQuests();
  refreshTitle();
});
Bus.on('saved', () => { if(menuOpen)refreshTitle(); });
Bus.on('world:event', (ev) => {
  if (typeof ev === 'string' && ev.indexOf('codex:') === 0) openCodex(ev.slice(6));
});

/* ── диагностика загрузки: причина вместо «модули не запустились» ── */
function bootFail(text) {
  if (boot.classList.contains('done')&&coldTitleGate?.phase!=='loading')return;
  if(coldTitlePresentation?.fail()){
    clearTimeout(bootSlowTimer);bootSlowTimer=null;
    boot.classList.add('cold-loading');boot.setAttribute('aria-busy','false');bootRetry.hidden=false;
  }
  clearTimeout(bootCloseTimer);bootCloseTimer=null;
  boot.classList.remove('done');coldTitleGate?.fail();
  bootMsg.textContent = t('boot.fail_prefix') + text;
  bootMsg.classList.add('err');
  bootBar.classList.remove('indet');
  bootBar.classList.add('err');
  bootBar.style.width = '100%';
}
window.addEventListener('error', (e) => {
  if (e && e.target && e.target.tagName === 'SCRIPT') bootFail(t('boot.fail_script', { src: e.target.src || '' }));
  else bootFail((e && e.message) || t('boot.fail_unknown'));
}, true);
window.addEventListener('unhandledrejection', (e) => {
  bootFail((e.reason && e.reason.message) || String(e.reason));
});
setTimeout(() => { if (!window.__ECHO_BOOT__) bootFail(t('boot.fail_stall')); }, BOOT_STALL_MS);

openMenu();

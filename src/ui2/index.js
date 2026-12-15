/* ==========================================================================
   src/ui2 · единственный слой интерфейса игры.
   Точка входа: строит каркас (сцена, загрузка, узлы монтирования), монтирует
   меню, кодекс, HUD, диалог, окна, паузу, настройки и экран боя, и отдаёт
   движку фасад UI/Codex/Facts/Bridge. Старый слой (src/ui.js, hud2d, shell2d,
   styles.css и файлы ui-*.css) удалён — этот модуль его заменяет.
   ========================================================================== */
import { t } from '../i18n.js';
import { Bus, State, Store, Save, Game, Dialogue, touch, log } from '../core.js';
import { CONFIG, LOCATIONS, SECTORS, HEROES, ITEMS, PROPS, CHARACTERS, QUESTS } from '../data.js';
import { mountMenu } from './menu.js';
import { mountCodex } from './codex.js';
import { mountHud } from './hud.js';
import { mountDialogue } from './dialogue.js';
import { mountPanels } from './panels.js';
import { mountPause } from './pause.js';
import { mountSettings } from './settings.js';
import { mountCombat } from './combat.js';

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
boot.innerHTML = '<div class="boot-card"><div class="boot-logo">AU-MIC</div>'
  + '<div class="boot-sub">' + t('boot.sub') + '</div>'
  + '<div id="bootBarWrap"><div id="bootBar" class="indet"></div></div>'
  + '<div id="bootMsg">' + t('boot.loading') + '</div></div>';

const menuHost = node('ui2-menu');
const codexHost = node('ui2-codex');
const uiHost = node('ui2-screens');
codexHost.hidden = true;
document.body.classList.add('set-hidden');

const bootBar = boot.querySelector('#bootBar');
const bootMsg = boot.querySelector('#bootMsg');

let api = null;
let menuOpen = true;
let dlgView = null;
let choiceLock = false;
let tickAcc = 0;

/* ── экраны ── */
const hud = mountHud(uiHost, {
  onCodex: () => UI.openCodex(),
  onJournal: () => UI.toggleJournal(),
  onBag: () => UI.toggleInventory(),
  onPause: () => pause.open(),
  onGesture: (kind) => api && api.gesture(kind),
  onPhoto: () => api && api.setPhoto(true),
  onInteract: () => api && api.interactNearest(),
  onSprint: () => (api ? api.toggleSprint() : false),
});

const dialogue = mountDialogue(uiHost, {
  onChoice: (i) => UI.dialogueChoice(i),
  onOpenChange: () => syncBody(),
  locked: () => choiceLock,
  setLocked: (v) => { choiceLock = !!v; },
});

const panels = mountPanels(uiHost, {
  api: () => api,
  toast: (text, kind) => hud.pushToast(text, kind),
  onCodex: () => UI.openCodex(),
  onNewGame: () => UI.startNew(1),
  onOpenChange: () => syncBody(),
});

const pause = mountPause(uiHost, {
  onSettings: () => settings.open(),
  onOpenChange: () => syncBody(),
});

const settings = mountSettings(uiHost, {
  api: () => api,
  onOpenChange: () => syncBody(),
});

const menu = mountMenu(menuHost, { onAction: onMenuAction });

/* бой: экран только показывает и передаёт нажатия, бой ведёт движок
   (src/engine.js). Обратная связь — через фасад api: к моменту нажатия он уже
   собран, поэтому вызов идёт через него, а не через импорт движка. */
const combat = mountCombat(uiHost, {
  onSlot: (i) => api && api.combatSlot(i),
  onEndTurn: () => api && api.combatEndTurn(),
  onQueueClick: (id) => api && api.combatQueueClick(id),
  onQueueHover: (id) => api && api.combatQueueHover(id),
  onQueueInfo: (id) => api && api.combatQueueInfo(id),
  onResultContinue: () => api && api.combatResult('continue'),
  onResultLoad: () => api && api.combatResult('load'),
  onResultRestart: () => api && api.combatResult('restart'),
});

/* ── состояние слоёв ── */
const codexVisible = () => !codexHost.hidden;
const anyModal = () => panels.anyOpen();
const anyOverlay = () => pause.isOpen() || settings.isOpen();

function syncBody() {
  document.body.classList.toggle('modal-open', anyModal() || Dialogue.active || anyOverlay() || codexVisible());
  document.body.classList.toggle('menu-open', menuOpen);
}

function refreshTitle() {
  if (State.started) {
    menu.setSave(t('hud.session_prefix') + State.player.level + t('hud.access_suffix')
      + State.player.access + t('hud.act_suffix') + (ROMAN[State.act] || State.act));
    return;
  }
  const info = Save.info();
  if (!info) { menu.setSave(null); return; }
  const d = info.time, p = (n) => String(n).padStart(2, '0');
  menu.setSave(t('title.save_prefix') + info.level + t('title.save_act') + (ROMAN[info.act] || info.act)
    + ' · ' + p(d.getDate()) + '.' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()));
}

function openMenu() {
  menuOpen = true;
  hud.setVisible(false);
  menuHost.hidden = false;
  refreshTitle();
  syncBody();
}

function closeMenu() {
  menuOpen = false;
  menuHost.hidden = true;
  hud.setVisible(true);
  syncBody();
}

function onMenuAction(action) {
  if (action === 'new') { UI.startNew(1); return; }
  if (action === 'settings') { settings.open(); return; }
  if (action === 'about') { panels.openCredits(); return; }
  /* continue / load */
  if (State.started) { closeMenu(); return; }
  if (Game.continueGame()) closeMenu();
  else hud.pushToast(t('save.not_found'), 'warn');
}

/* ── кодекс: один экран, монтируется по требованию ── */
let codex = null;
let codexToken = 0;

/* живое представление State.flags для кодекса: found:<id> / read:<id> */
function readProxy(prefix) {
  const seed = {};
  for (const k of Object.keys(State.flags)) if (k.indexOf(prefix) === 0) seed[k.slice(prefix.length)] = State.flags[k];
  return new Proxy(seed, {
    get: (target, prop) => {
      if (typeof prop !== 'string') return target[prop];
      return prop in target ? target[prop] : State.flags[prefix + prop];
    },
    set: (target, prop, value) => {
      if (typeof prop === 'string') { target[prop] = value; State.flags[prefix + prop] = value; }
      return true;
    },
    has: (target, prop) => typeof prop === 'string' && (prop in target || !!State.flags[prefix + prop]),
  });
}

function codexState() {
  const seen = {};
  for (const k of Object.keys(State.flags)) if (k.startsWith('loc:')) seen[k.slice(4)] = true;
  const quests = {};
  for (const id of Object.keys(State.quests)) {
    const q = State.quests[id];
    quests[id] = { done: q.status === 'done', branch: q.stage };
  }
  const items = Object.keys(State.inv || {}).filter((id) => (State.inv[id] || 0) > 0);
  return {
    hero: State.player.hero,
    found: readProxy('found:'),
    read: readProxy('read:'),
    flags: State.flags,
    facts: State.flags,
    items,
    seen,
    loc: State.player.location,
    quests,
    credits: State.player.credits,
    maskActive: items.indexOf('masklink') >= 0,
    level: State.player.access || 1,
    dict: { heroes: HEROES, locations: LOCATIONS, items: ITEMS, quests: QUESTS, facts: State.flags },
  };
}

async function openCodex(id) {
  const token = ++codexToken;
  codexHost.hidden = false;
  syncBody();
  if (codex) { codex.destroy(); codex = null; }
  try {
    codex = await mountCodex(codexHost, { state: codexState(), onExit: () => closeCodex() });
    if (token !== codexToken) { codex.destroy(); codex = null; return; }
    if (id && codex.data.entries[id]) codex.select(id);
  } catch (err) {
    console.warn('[ui2] кодекс не открылся:', err);
    closeCodex();
  }
}

function closeCodex() {
  codexToken += 1;
  codexHost.hidden = true;
  if (codex) { codex.destroy(); codex = null; }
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

export const Facts = {
  set(id, silent) {
    if (!id || State.flags[id]) return false;
    State.flags[id] = true;
    if (!silent) log('SYS', t('log.fact_fixed') + id);
    touch();
    return true;
  },
  has: (id) => !!State.flags?.[id],
};

export const Codex = {
  init() { /* данные читаются при открытии: assets/data/codex.json */ },
  refresh() { /* раскрытие вычисляется при открытии по живому State */ },
  enterLocation(locId) {
    if (!locId) return;
    State.player.location = locId;
    const first = !State.flags['loc:' + locId];
    State.flags['loc:' + locId] = true;
    const loc = LOCATIONS[locId];
    if (loc) {
      Bus.emit('location', { id: locId, name: loc.name, sector: loc.sector, first });
      if (first) { const sector = SECTORS[loc.sector]; log('SYS', t('hud.location') + ': ' + loc.name + (sector ? ' · «' + sector.name + '»' : '')); }
    }
    touch();
  },
  linkItem(itemId) {
    const it = ITEMS[itemId];
    if (it && it.codex) { State.flags['found:' + it.codex] = true; touch(); }
  },
  open(id) { openCodex(id); },
};

export const UI = {
  startNew(actId = 1, opts) {
    closeMenu();
    State.started = true;
    Game.newGame(actId, opts);
    if (api) api.teleportHome();
    panels.renderQuests();
    panels.renderLog();
    hud.pushToast(t('menu.newgame_act') + (ROMAN[actId] || actId), 'ok');
    refreshTitle();
  },
  openMenu: () => openMenu(),

  init(a) {
    api = a;
    panels.renderLog();
    panels.renderQuests();
    refreshTitle();
    openMenu();
  },

  tick(dt, ctx) {
    tickAcc += dt;
    if (tickAcc >= TICK_STEP) {
      tickAcc = 0;
      const p = State.player;
      const near = ctx.nearest;
      const prop = near && near.indexOf('door:') !== 0 ? PROPS[near] : null;
      const chr = near ? Object.values(CHARACTERS).find((x) => x.tag === near) : null;
      const door = near && near.indexOf('door:') === 0 ? ctx.world.doors[near.slice(5)] : null;
      const label = door ? door.name
        : (prop && prop.prompt) || (chr ? t('interact.talk') + chr.name : '');
      if (near && label) {
        const blocked = door && door.access > (p.access || 1);
        /* клавиша действия — Space (E занята поворотом камеры); на тач-экране
           там кнопка ✦. Обе подписи — ключи из assets/data/lang/ru.json. */
        const act = api && api.isTouch ? t('hint.interact_touch') : t('hint.interact');
        hud.setPrompt(act + ' — ' + label + (blocked ? t('interact.access_suffix') + door.access : ''));
      } else hud.setPrompt(null);
      hud.setInteractEnabled(!!near);
    }
    hud.drawMinimap(ctx);
    panels.tick(dt, ctx);
  },

  isBlocked() {
    /* бой тоже блокирует мир: ходьба по клику, взаимодействия и клавиша
       действия в бою принадлежат экрану боя, а не герою на полу. Мирный вид
       панели способностей (combat.isBattle() === false, панель видна всегда
       вне боя, PLAN §3.1 п.10) мир не запирает: ходьба, клики и взаимодействия
       работают как обычно */
    return menuOpen || anyModal() || anyOverlay() || codexVisible() || Dialogue.active
      || combat.isBattle() || !!(api && api.photo);
  },
  isModal() {
    return menuOpen || anyModal() || anyOverlay() || codexVisible();
  },

  escape() {
    if (panels.isOpen('credits')) { panels.close('credits'); return; }
    if (codexVisible()) { closeCodex(); return; }
    if (panels.isOpen('term')) { panels.close('term'); return; }
    if (panels.isOpen('inv')) { panels.close('inv'); return; }
    if (panels.isOpen('journal')) { panels.close('journal'); return; }
    if (settings.isOpen()) { settings.close(); return; }
    if (pause.isOpen()) { pause.close(); return; }
    if (Dialogue.active) { Dialogue.end(); return; }
    if (api && api.photo) { api.setPhoto(false); return; }
    if (menuOpen) { if (State.started) closeMenu(); return; }
    pause.open();
  },

  setInvTab: (tab) => panels.setInvTab(tab),
  toggleInventory: () => panels.toggleBag(),
  toggleJournal: () => panels.toggleJournal(),
  openTerminal: (pane) => panels.openTerminal(pane),
  openCodex: (id) => openCodex(id),

  dialogueChoice(i) {
    if (!dlgView) return;
    if (dialogue.typing) { dialogue.finish(); return; }
    /* i — место в списке на экране; ядру нужен исходный индекс данных */
    const c = dlgView.choices[i];
    if (!c || !c.enabled) return;
    if (c.check) { choiceLock = true; dialogue.relock(); }
    Dialogue.choose(c.index);
  },

  setPhotoUI(on) { panels.setPhotoUI(on); },
  syncParams() { panels.syncParams(); },

  bootProgress(p) {
    bootBar.classList.remove('indet');
    const v = Math.min(1, Math.max(0, Number(p) || 0));
    bootBar.style.width = (BOOT_MIN + BOOT_SPAN * v) + '%';
  },
  bootDone(msg) {
    bootBar.classList.remove('indet');
    bootBar.style.width = '100%';
    bootMsg.textContent = msg;
    setTimeout(() => boot.classList.add('done'), BOOT_CLOSE_MS);
  },
};

export default UI;

/* отладочная точка для проверки экранов из tools/shot.py --actions */
window.__AUMIC__ = { UI, Codex, Facts, Bridge };

/* ── события ядра ── */
Bus.on('toast', ({ text, kind }) => hud.pushToast(text, kind));
Bus.on('log', () => panels.renderLog());
Bus.on('quest', () => panels.renderQuests());
Bus.on('items', () => { if (panels.isOpen('inv')) panels.renderInventory(); });
Bus.on('act', ({ id, title }) => hud.showAct(id, title));
Bus.on('location', ({ id, first }) => hud.showLocation(id, first));
Bus.on('dice', (r) => hud.showDice(r));
Bus.on('dialogue', (v) => {
  dlgView = v;
  choiceLock = false;
  dialogue.open(v);
});
Bus.on('dialogue:end', () => {
  dlgView = null;
  choiceLock = false;
  dialogue.close();
});
Bus.on('loaded', () => {
  panels.renderLog();
  panels.renderQuests();
  refreshTitle();
});
Bus.on('saved', () => refreshTitle());
Bus.on('world:event', (ev) => {
  if (typeof ev === 'string' && ev.indexOf('codex:') === 0) openCodex(ev.slice(6));
});

/* ── диагностика загрузки: причина вместо «модули не запустились» ── */
function bootFail(text) {
  if (boot.classList.contains('done')) return;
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

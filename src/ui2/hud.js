/* =========================================================
   ui2 · HUD: верхняя строка, подсказка взаимодействия, тосты,
   баннеры акта и помещения, тач-кластер, мини-карта и кубик.
   Читает State напрямую, кнопки зовут переданные обработчики
   (движок не трогаем). Строки — через t('ключ'). Нижняя панель
   чипов (#actions) убрана: место внизу занято боевой панелью.
   ========================================================= */
import { State, Bus } from '../core.js';
import { HEROES, LOCATIONS, SECTORS } from '../data.js';
import { t } from '../i18n.js';
import {mountPartyPanel, formationDiagram} from './party-panel.js';
import {createToastQueue} from './toast-queue.js';
import {createRoomPresentation} from './room-presentation.js';
import {
  MINIMAP_VIEW, clamp, clampZoom, resolveHere, isRectVisible,
  collectVisibleRectIds, pointInRect, pointInAnyRect, compactViewportForRect, smoothStep, smoothPoint, centerForRect, constrainSmoothedCenter
} from './minimap-view.js';

const ROLL_MS = 1250;
const ACT_MS = 4400;
const LOC_MS = 3200;
const UI_TICK = 400;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function btn(cls, id, label) {
  const b = el('button', cls);
  b.type = 'button';
  b.id = id;
  b.appendChild(el('span', null, label));
  return b;
}

// Пиктограммы остаются на тех же кнопках, когда в бою освобождаем
// верхний край для очереди. Название берётся из видимой подписи.
const instruments = {
  h2dCodex: 'M3 4h6l3 2 3-2h6v15h-6l-3 2-3-2H3z M12 6v15 M6 8h3m-3 4h3m6-4h3m-3 4h3',
  h2dJournal: 'M5 3h14v18H5z M3 7h4m-4 5h4m-4 5h4 M10 7h6m-6 4h6m-6 4h4',
  h2dBag: 'M8 6V3h8v3 M5 6h14l2 4v10H3V10z M3 12h7m4 0h7 M10 10h4v5h-4z',
  h2dMap: 'M2 6l7-3 6 3 7-3v15l-7 3-6-3-7 3z M9 3v15m6-12v15',
  h2dPause: 'M6 4h4v16H6z M14 4h4v16h-4z'
};

export function mountHud(host, actions = {}) {
  const root = el('div', 'ui2-hud');

  /* ── верхняя строка ── */
  const head = el('header', 'h2d');
  head.id = 'h2d';

  const idBox = el('div', 'h2d__id');
  const face = el('div', 'h2d__face');
  const faceImg = new Image();
  faceImg.id = 'h2dFace';
  faceImg.alt = '';
  face.appendChild(faceImg);
  idBox.appendChild(face);
  const who = el('div', 'h2d__who');
  who.appendChild(el('div', 'h2d__name', ''));
  who.children[0].id = 'h2dHero';
  who.appendChild(el('div', 'h2d__role', ''));
  who.children[1].id = 'h2dRole';
  const where = el('div', 'h2d__where');
  where.appendChild(el('span', 'h2d__dot'));
  const whereText = el('span', null, '');
  whereText.id = 'h2dWhere';
  where.appendChild(whereText);
  who.appendChild(where);
  idBox.appendChild(who);
  head.appendChild(idBox);

  /* показатели и кнопки — прямые дети шапки: раскладка в две строки
     собирается сеткой в hud.css, без лишней обёртки */
  const vitals = el('div', 'h2d__vitals');
  const hp = el('div', 'h2d__hp');
  hp.setAttribute('role','meter');
  hp.setAttribute('aria-label',t('hud.hp'));
  hp.setAttribute('aria-valuemin','0');
  hp.appendChild(el('b', null, t('hud.hp')));
  const hpVal = el('span', null, '');
  hpVal.id = 'h2dHp';
  hp.appendChild(hpVal);
  hp.appendChild(el('i', null, '/'));
  const hpMax = el('span', null, '');
  hpMax.id = 'h2dHpMax';
  hp.appendChild(hpMax);
  const bar = el('span', 'h2d__bar');
  const fill = el('i');
  fill.id = 'h2dHpFill';
  bar.appendChild(fill);
  hp.appendChild(bar);
  vitals.appendChild(hp);

  const minor = el('div', 'h2d__minor');
  [['hud.lvl', 'h2dLvl', ' '], ['hud.xp', 'h2dXp', ' '], ['hud.credits', 'h2dCr', ' ']].forEach(([key, id]) => {
    const wrap = el('span');
    wrap.appendChild(el('b', null, t(key) + ' '));
    const v = el('span', null, '');
    v.id = id;
    wrap.appendChild(v);
    minor.appendChild(wrap);
  });
  vitals.appendChild(minor);
  /* скрытность: чип загорается, пока включён тихий шаг (клавиша C) */
  const sneakChip = el('span', 'h2d__sneak', t('hud.sneak'));
  sneakChip.id = 'h2dSneak';
  sneakChip.hidden = true;
  vitals.appendChild(sneakChip);
  head.appendChild(vitals);

  const btns = el('div', 'h2d__btns');
  const bCodex = btn('h2d__btn', 'h2dCodex', t('hud.codex'));
  const bJournal = btn('h2d__btn', 'h2dJournal', t('hud.journal'));
  const bBag = btn('h2d__btn', 'h2dBag', t('hud.bag'));
  const bMap = btn('h2d__btn', 'h2dMap', t('map.title'));
  bMap.addEventListener('click', () => actions.onMap?.());
  const bPause = btn('h2d__btn h2d__btn--primary', 'h2dPause', t('hud.pause'));
  bCodex.addEventListener('click', () => actions.onCodex?.());
  bJournal.addEventListener('click', () => actions.onJournal?.());
  bBag.addEventListener('click', () => actions.onBag?.());
  bPause.addEventListener('click', () => actions.onPause?.());
  for (const b of [bCodex, bJournal, bBag, bMap, bPause]) {
    b.title = b.textContent;
    b.setAttribute('aria-label', b.title);
    const icon = el('i','h2d__instrument');
    icon.setAttribute('aria-hidden','true');
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"><path d="'
      + instruments[b.id] + '"/></svg>';
    b.appendChild(icon);
    btns.appendChild(b);
  }
  head.appendChild(btns);
  root.appendChild(head);

  /* Строй вынесен из ряда основных кнопок: отдельный компактный блок у
     правого края под мини-картой. Кнопка раскрывает узоры
     (config.party.formations), клик по узору применяет его и закрывает
     список. Список строится при первом открытии: api движка к моменту
     монтирования HUD ещё не подключён. */
  const formationWrap = el('div', 'panel');
  formationWrap.id = 'formationWrap';
  const bFormation = btn('h2d__btn h2d__btn--formation', 'h2dFormation', t('hud.formation'));
  const formations = el('div', 'h2d__formations');
  formations.hidden = true;
  const buildFormations = () => {
    formations.replaceChildren();
    const ids = typeof actions.getFormations === 'function' ? actions.getFormations() : [];
    for (const id of Array.isArray(ids) ? ids : []) {
      const b = btn('h2d__formation h2d__formation-preview', 'h2dFormation-' + id, t('party.formation.' + id) || id);
      const preview=el('span','h2d__formation-diagram');
      preview.setAttribute('aria-hidden','true');
      for(const point of formationDiagram(id)){
        const dot=el('i',point.leader?'leader':'');
        dot.style.left=point.x+'%';dot.style.top=point.y+'%';preview.appendChild(dot);
      }
      b.prepend(preview);
      const selected=actions.getFormation?.()===id;
      b.setAttribute('aria-pressed',selected?'true':'false');
      if(selected)b.classList.add('active');
      b.addEventListener('click', () => {
        actions.onFormation?.(id);
        formations.hidden = true;
      });
      formations.appendChild(b);
    }
  };
  bFormation.addEventListener('click', () => {
    if (formations.hidden) buildFormations();
    formations.hidden = !formations.hidden;
  });
  formationWrap.appendChild(bFormation);
  formationWrap.appendChild(formations);
  formations.setAttribute('aria-label',t('party.formation_preview'));
  const partyPanel=mountPartyPanel(root,actions,id=>LOCATIONS[id]?.name||id||'—',t);
  // The minimap and peaceful controls share a dock; their sizes cannot overlap.
  const tacticalDock = el('div');
  tacticalDock.id = 'tacticalHudDock';
  root.appendChild(tacticalDock);

  /* ── баннеры акта и помещения ── */
  function banner(id, kKey, tKey) {
    const b = el('div', null);
    b.id = id;
    b.appendChild(el('span', kKey[0], t(kKey[1])));
    b.appendChild(el('span', tKey[0], ''));
    return b;
  }
  const actBanner = banner('actBanner', ['act-k', 'hud.act_prefix'], ['act-t', '']);
  const locBanner = banner('locBanner', ['loc-k', 'hud.sector_prefix'], ['loc-t', '']);
  root.appendChild(actBanner);
  root.appendChild(locBanner);

  /* ── подсказка взаимодействия ── */
  const prompt = el('div', 'panel');
  prompt.id = 'prompt';
  root.appendChild(prompt);

  /* ── тосты ── */
  const toasts = el('div');
  toasts.id = 'toasts';
  root.appendChild(toasts);

  /* ── кубик ── */
  const dice = el('div');
  dice.id = 'diceOverlay';
  const diceValue = el('div', 'dice-cube', '');
  diceValue.id = 'diceValue';
  const diceLabel = el('div', 'dice-label', '');
  diceLabel.id = 'diceLabel';
  dice.appendChild(diceValue);
  dice.appendChild(diceLabel);
  root.appendChild(dice);

  /* ── мини-карта ── */
  const mapWrap = el('div', 'panel');
  mapWrap.id = 'minimapWrap';
  const mapCanvas = el('canvas');
  mapCanvas.id = 'minimap';
  mapCanvas.width = MINIMAP_VIEW.W;
  mapCanvas.height = MINIMAP_VIEW.MIN_H;
  mapWrap.appendChild(mapCanvas);
  const mapCap = el('div', 'cap', t('hud.minimap_cap'));
  mapWrap.appendChild(mapCap);
  /* масштаб карты: кнопки «−»/«+» вокруг процента (drawMinimap).
     mapZoom — ручное смещение поверх авто-масштаба, не замена ему. */
  let mapZoom = 1;
  const mapZoomRow = el('div', 'map-zoom');
  const zoomOut = el('button', 'map-zoom__btn', '−');
  const zoomLabel = el('span', 'map-zoom__val', '100%');
  const zoomIn = el('button', 'map-zoom__btn', '+');
  zoomOut.type = 'button';
  zoomIn.type = 'button';
  zoomOut.setAttribute('aria-label', t('hud.minimap_zoom_out'));
  zoomIn.setAttribute('aria-label', t('hud.minimap_zoom_in'));
  const setMapZoom = (value) => {
    mapZoom = clampZoom(value);
    zoomLabel.textContent = Math.round(mapZoom * 100) + '%';
  };
  zoomOut.addEventListener('click', () => setMapZoom(mapZoom - MINIMAP_VIEW.ZOOM_STEP));
  zoomIn.addEventListener('click', () => setMapZoom(mapZoom + MINIMAP_VIEW.ZOOM_STEP));
  mapZoomRow.appendChild(zoomOut);
  mapZoomRow.appendChild(zoomLabel);
  mapZoomRow.appendChild(zoomIn);
  mapWrap.appendChild(mapZoomRow);
  tacticalDock.append(mapWrap, formationWrap);

  /* ── статистика производительности (выкл. по умолчанию) ── */
  const perfHud = el('div', 'perf-hud');
  perfHud.id = 'perfHud';
  perfHud.hidden = true;
  perfHud.setAttribute('aria-hidden', 'true');
  const perfTitle = el('div', 'perf-hud__title', t('hud.perf.title'));
  const perfBody = el('div', 'perf-hud__body');
  perfHud.appendChild(perfTitle);
  perfHud.appendChild(perfBody);
  root.appendChild(perfHud);

  /* ── тач: стик и кнопки ── */
  const joy = el('div');
  joy.id = 'joy';
  const knob = el('div');
  knob.id = 'joyKnob';
  joy.appendChild(knob);
  root.appendChild(joy);

  const touch = el('div');
  touch.id = 'touchCluster';
  const tInteract = el('button', 'tbtn');
  tInteract.type = 'button';
  tInteract.id = 'btnInteract';
  tInteract.title = t('hud.action_interact');
  tInteract.textContent = '✦';
  const tSprint = el('button', 'tbtn small');
  tSprint.type = 'button';
  tSprint.id = 'btnSprint';
  tSprint.title = t('hud.action_sprint');
  tSprint.textContent = '⚡';
  const tCodex = el('button', 'tbtn small');
  tCodex.type = 'button';
  tCodex.id = 'btnCodex';
  tCodex.title = t('hud.codex');
  tCodex.textContent = '⌕';
  const tMap=el('button','tbtn small');tMap.type='button';tMap.id='btnStationMap';tMap.title=t('map.title');tMap.textContent='▤';tMap.addEventListener('click',()=>actions.onMap?.());
  const tWave = el('button', 'tbtn small');
  tWave.type = 'button';
  tWave.id = 'btnWave';
  tWave.title = t('hud.action_wave');
  tWave.textContent = '☺';
  const tPhoto = el('button', 'tbtn small');
  tPhoto.type = 'button';
  tPhoto.id = 'btnPhoto2';
  tPhoto.title = t('hud.action_photo');
  tPhoto.textContent = '◉';
  tInteract.addEventListener('click', () => actions.onInteract?.());
  tSprint.addEventListener('click', () => {
    const on = actions.onSprint?.();
    tSprint.classList.toggle('active', !!on);
  });
  tCodex.addEventListener('click', () => actions.onCodex?.());
  tWave.addEventListener('click', () => actions.onGesture?.('wave'));
  tPhoto.addEventListener('click', () => actions.onPhoto?.());
  [tInteract, tSprint, tCodex, tMap, tWave, tPhoto].forEach((b) => touch.appendChild(b));
  root.appendChild(touch);

  host.appendChild(root);

  /* ── отрисовка данных игрока ── */
  const roomPresentation=createRoomPresentation();
  function renderWhereText(){
    const loc=LOCATIONS[roomPresentation.current];
    const sec=loc?SECTORS[loc.sector]:null;
    whereText.textContent=loc?(sec?'«'+sec.name+'» · ':'')+loc.name:'—';
  }
  function render() {
    const p = State && State.player;
    if (!p) return;
    /* максимум — боевой maxHp (формула combat.json), hpMax — прежнее имя того
       же значения: в старом сейве есть только оно */
    const max = Math.max(1, Math.round(p.maxHp || p.hpMax || 0));
    const cur = Math.max(0, Math.round(p.hp || 0));
    hpVal.textContent = String(cur);
    hpMax.textContent = String(max);
    hp.setAttribute('aria-valuemax',String(max));
    hp.setAttribute('aria-valuenow',String(Math.min(cur,max)));
    hp.setAttribute('aria-valuetext',cur + ' / ' + max);
    fill.style.width = Math.max(0, Math.min(100, (cur / max) * 100)) + '%';
    document.getElementById('h2dLvl').textContent = String(p.level || 1);
    document.getElementById('h2dXp').textContent = String(Math.round(p.xp || 0));
    document.getElementById('h2dCr').textContent = String(Math.round(p.credits || 0));
    const heroId = HEROES && HEROES[p.hero] ? p.hero : 'noa';
    const hero = (HEROES && HEROES[heroId]) || {};
    /* имя и роль активного участника группы: при переключении F1–F4
       State.player получает набор выбранного члена (engine.js) */
    document.getElementById('h2dHero').textContent = p.name || hero.name || '';
    document.getElementById('h2dRole').textContent = p.role || hero.role || '';
    const portrait = p.portrait
      || (heroId === 'noa' || heroId === 'test_mate' ? './assets/img/r7-portraits.webp' : './assets/img/' + heroId + '.png');
    const faceKey = p.face || heroId;
    if (faceImg.dataset.hero !== faceKey) faceImg.dataset.hero = faceKey;
    if (faceImg.getAttribute('src') !== portrait) faceImg.src = portrait;
    renderWhereText();
    root.dataset.partyRail=partyPanel.refresh()?'on':'off';
  }

  /* ── тосты ── */
  const toastQueue = createToastQueue(toasts, (text, kind) =>
    el('div', 'toast' + (kind === 'ok' ? ' ok' : kind === 'warn' ? ' warn' : kind === 'bad' ? ' bad' : ''), text));
  function pushToast(text, kind) { toastQueue.push(text, kind); }

  /* ── баннеры ── */
  const ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V'];
  let actTimer = null, locTimer = null;
  function showAct(id, title) {
    actBanner.children[0].textContent = t('hud.act_prefix') + (ROMAN[id] || id);
    actBanner.children[1].textContent = title || '';
    actBanner.classList.remove('show');
    void actBanner.offsetWidth;
    actBanner.classList.add('show');
    clearTimeout(actTimer);
    actTimer = setTimeout(() => actBanner.classList.remove('show'), ACT_MS);
  }
  function clearLocationBanner(){clearTimeout(locTimer);locTimer=null;locBanner.classList.remove('show');}
  function showLocation(locId,first){
    if(roomPresentation.request(locId,first))clearLocationBanner();
  }
  function resetRoomPresentation(){roomPresentation.reset();clearLocationBanner();}
  function presentRoomFrame(roomId,logicalRoomId,ready){
    const presented=roomPresentation.afterRenderedFrame(roomId,logicalRoomId,ready);
    if(!presented)return;
    renderWhereText();
    if(presented.first)displayLocationBanner(presented.id);
  }
  function displayLocationBanner(locId) {
    const loc = LOCATIONS[locId];
    if (!loc) return;
    const sec = SECTORS[loc.sector];
    locBanner.children[0].textContent = sec ? t('hud.sector_prefix') + sec.name : t('hud.location');
    locBanner.children[1].textContent = loc.name;
    locBanner.classList.remove('show');
    void locBanner.offsetWidth;
    locBanner.classList.add('show');
    clearTimeout(locTimer);
    locTimer = setTimeout(() => locBanner.classList.remove('show'), LOC_MS);
  }

  /* ── подсказка ── */
  let lastPrompt = '';
  function setPrompt(text) {
    if (text === lastPrompt) return;
    lastPrompt = text;
    root.classList.toggle('has-prompt',Boolean(text));
    if (text) {
      const key = t('hint.interact');
      if (key && text.startsWith(key)) {
        prompt.replaceChildren(el('kbd', null, key), text.slice(key.length));
      } else prompt.textContent = text;
      prompt.style.display = 'block';
    } else prompt.style.display = 'none';
  }

  /* ── кубик ── */
  let diceTimer = null;
  let diceCycle=false;
  function showDice(r) {
    diceValue.textContent = String(r.roll);
    diceLabel.textContent = `${t('attr.' + r.attr)} · ${r.roll}+${r.mod}=${r.total} vs ${r.dc} · ${r.success ? t('hud.check_ok') : t('hud.check_fail')}`;
    diceCycle=!diceCycle;
    dice.className='show '+(r.crit||r.success?'crit':'fail')+(diceCycle?' dice-alt':'');
    clearTimeout(diceTimer);
    diceTimer = setTimeout(() => { dice.className = ''; }, ROLL_MS);
  }

  /* ── карты ── */
  const mm = mapCanvas.getContext('2d');
  /* Мини-карта: ближайшее окружение текущего модуля/уровня. Центр и масштаб
     плавно следуют за активным героем; авто-масштаб берётся от геометрии
     текущего отсека (узкий коридор / кабинет / большой зал дают разный охват).
     Ручной zoom — ограниченный множитель поверх авто-масштаба. */
  const mmView = { x: null, z: null, scale: null, roomId: '' };

  function drawMinimap(ctx) {
    if (!ctx.params.map || roomPresentation.current!==State.player.location) return;
    const pad = MINIMAP_VIEW.PAD;
    const p = ctx.player && ctx.player.root ? ctx.player.root.position : { x: 0, z: 0 };
    const here = resolveHere(p, State.player.location, ctx.world, LOCATIONS);
    const hereRect = here ? (ctx.world.rects[here.id] || null) : null;
    const visibleIds = collectVisibleRectIds(ctx.world, here, State.flags);
    const viewport=compactViewportForRect(hereRect);
    const W=viewport.width,H=viewport.height;
    if(mapCanvas.width!==W || mapCanvas.height!==H) {
      mapCanvas.width=W;
      mapCanvas.height=H;
      mapWrap.style.setProperty('--minimap-width',W+'px');
    }
    mm.clearRect(0,0,W,H);
    if(visibleIds.length===0 && !hereRect) return;
    mm.save();
    mm.beginPath();
    mm.rect(0,0,W,H);
    mm.clip();

    /* Авто-масштаб по геометрии текущего отсека; ручной — ограниченный множитель. */
    const targetScale=clamp(viewport.scale*mapZoom,2.5,36);
    const roomChanged=mmView.roomId!==(here?.id||'');
    if (roomChanged || !Number.isFinite(mmView.scale)) mmView.scale = targetScale;
    else mmView.scale = smoothStep(mmView.scale, targetScale, MINIMAP_VIEW.SCALE_LERP, 999);

    const targetCenter = centerForRect(p,hereRect,mmView.scale,W,H,pad);
    if (roomChanged || !Number.isFinite(mmView.x) || !Number.isFinite(mmView.z)) {
      mmView.x = targetCenter.x;
      mmView.z = targetCenter.z;
    } else {
      const smoothed = smoothPoint({ x: mmView.x, z: mmView.z }, targetCenter, MINIMAP_VIEW.CENTER_LERP, MINIMAP_VIEW.SNAP_DIST);
      const visible = constrainSmoothedCenter(smoothed,targetCenter,p,hereRect,mmView.scale,W,H,pad);
      mmView.x = visible.x;
      mmView.z = visible.z;
    }
    mmView.roomId = here ? here.id : '';

    const S = mmView.scale;
    const ox = W / 2 - mmView.x * S;
    const oz = H / 2 - mmView.z * S;
    const px = (x) => ox + x * S, pz = (z) => oz + z * S;
    mapCap.textContent = here && here.name ? here.name : t('hud.minimap_cap');

    for (const id of visibleIds) {
      const n = ctx.world.nodes[id];
      const r = ctx.world.rects[id];
      if (!r || !n) continue;
      const isHere = !!(here && id === here.id);
      const col = SECTORS[n.sector]?.color || '#92b0bf';
      if (isHere) {
        mm.fillStyle = 'rgba(255,180,87,.10)';
        mm.fillRect(px(r.x0), pz(r.z0), (r.x1 - r.x0) * S, (r.z1 - r.z0) * S);
      }
      mm.strokeStyle = isHere ? '#ffd08b' : col + (n.kind === 'corr' ? '55' : 'aa');
      mm.lineWidth = isHere ? 1.8 : (n.kind === 'corr' ? .8 : 1.1);
      mm.strokeRect(px(r.x0), pz(r.z0), (r.x1 - r.x0) * S, (r.z1 - r.z0) * S);
    }

    /* Интерьер текущей комнаты: стены и твёрдые объекты из коллайдеров.
       Другие посещённые комнаты остаются контуром — иначе карта тонет в мебели. */
    const drawRect = hereRect || { x0: mmView.x - (W / S), x1: mmView.x + (W / S), z0: mmView.z - (H / S), z1: mmView.z + (H / S) };
    if (hereRect) {
      for (const c of ctx.world.colliders || []) {
        if (!c || c.enemy || c.type === 'door') continue;
        if (c.x1 < drawRect.x0 || c.x0 > drawRect.x1 || c.z1 < drawRect.z0 || c.z0 > drawRect.z1) continue;
        mm.fillStyle = c.type === 'wall' ? 'rgba(150,185,210,.34)' : 'rgba(255,180,87,.22)';
        mm.fillRect(px(c.x0), pz(c.z0), Math.max(0.6, (c.x1 - c.x0) * S), Math.max(0.6, (c.z1 - c.z0) * S));
      }
    }

    /* Двери/переходы: только реальные двери в видимых (изученных) помещениях. */
    const doors = ctx.world.doors && typeof ctx.world.doors === 'object' ? ctx.world.doors : null;
    if (doors) {
      for (const id in doors) {
        const d = doors[id];
        if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
        if (!pointInAnyRect(d.x, d.z, ctx.world.rects, visibleIds)) continue;
        const open = d.state === 'open' || d.t > 0.55;
        mm.fillStyle = open ? '#59ffb0' : '#ffb457';
        mm.fillRect(px(d.x) - 1.5, pz(d.z) - 1.5, 3, 3);
      }
    } else {
      for (const d of (ctx.world.doorList || [])) {
        if (!d || !Number.isFinite(d.x) || !Number.isFinite(d.z)) continue;
        if (!pointInAnyRect(d.x, d.z, ctx.world.rects, visibleIds)) continue;
        mm.fillStyle = d.t > .55 ? '#59ffb0' : '#ffb457';
        mm.fillRect(px(d.x) - 1.5, pz(d.z) - 1.5, 3, 3);
      }
    }

    /* Объекты и NPC в видимых помещениях. Скрытые/невидимые не показываем. */
    const dot = (x, z, color, size) => {
      mm.fillStyle = color;
      mm.beginPath(); mm.arc(px(x), pz(z), size, 0, Math.PI * 2); mm.fill();
    };
    for (const tag in (ctx.world.interactives || {})) {
      const node = ctx.world.interactives[tag];
      if (!node || !node.position) continue;
      if (node.visible === false) continue;
      if (doors && doors[tag]) continue;   /* двери уже точками */
      const x = node.position.x, z = node.position.z;
      if (!pointInAnyRect(x, z, ctx.world.rects, visibleIds)) continue;
      const isNpc = typeof node.userData?.dialogue === 'string' && node.userData.dialogue !== '';
      if (!isNpc) {
        /* Маркер выхода/маршрута показываем заметнее, обычный объект — квадратом. */
        const isExit = !!(node.userData && node.userData.exit);
        mm.fillStyle = isExit ? '#8fd8ff' : '#ffb457';
        mm.fillRect(px(x) - 1.4, pz(z) - 1.4, 2.8, 2.8);
        continue;
      }
      dot(x, z, '#59ffb0', 2.4);
      const look = Number.isFinite(node.rotation?.y) ? node.rotation.y : 0;
      mm.save();
      mm.translate(px(x), pz(z));
      mm.rotate(-look);
      mm.strokeStyle = '#59ffb0';
      mm.lineWidth = 1;
      mm.beginPath(); mm.moveTo(0, 1.5); mm.lineTo(0, 5); mm.stroke();
      mm.restore();
    }

    /* Напарники: бирюзовые точки в строю вокруг активного. */
    const mates = Array.isArray(ctx.party) ? ctx.party : [];
    for (const m of mates) {
      if (!m || !m.ctl || m.ctl === ctx.player || !m.ctl.root) continue;
      const mp = m.ctl.root.position;
      mm.fillStyle = '#8cf0ff';
      mm.beginPath(); mm.arc(px(mp.x), pz(mp.z), 2, 0, Math.PI * 2); mm.fill();
      mm.strokeStyle = 'rgba(140,240,255,.55)';
      mm.lineWidth = 1;
      mm.beginPath(); mm.arc(px(mp.x), pz(mp.z), 3.2, 0, Math.PI * 2); mm.stroke();
    }

    /* Герой: стрелка по фактическому повороту модели (0 рад = +Z, вниз). */
    const facing = ctx.player && ctx.player.root && Number.isFinite(ctx.player.root.rotation.y)
      ? ctx.player.root.rotation.y : (State.player.facing || 0);
    mm.save();
    mm.translate(px(p.x), pz(p.z));
    mm.rotate(-facing);
    mm.fillStyle = '#ffd8a8';
    mm.shadowColor = 'rgba(255,180,87,.9)';
    mm.shadowBlur = 6;
    mm.beginPath(); mm.moveTo(0, 5); mm.lineTo(3.4, -3.4); mm.lineTo(-3.4, -3.4); mm.closePath(); mm.fill();
    mm.restore();
    mm.shadowBlur = 0;
    mm.restore();
  }

  function setPerfVisible(on) {
    perfHud.hidden = !on;
    perfHud.setAttribute('aria-hidden', on ? 'false' : 'true');
  }
  function drawPerf(s) {
    if (perfHud.hidden || !s) return;
    const na = t('hud.perf.na');
    const f = (v, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : na);
    const i = (v) => (Number.isFinite(v) ? String(Math.round(v)) : na);
    if (!s.frames) {
      perfBody.textContent = s.gpuStatus === 'lost' ? t('hud.perf.lost') : t('hud.perf.wait');
      return;
    }
    const ms = t('hud.perf.ms');
    const gpu = Number.isFinite(s.gpuMs)
      ? `${f(s.gpuMs,2)} ${ms} (${s.gpuSamples}/${s.frames})`
      : na + ' · ' + (t('hud.perf.' + s.gpuStatus) || na);
    const pass = (label, time, calls, triangles) =>
      `${label}  ${f(time,2)} / ${f(calls)} / ${i(triangles)}`;
    const lines = [
      `${t('hud.perf.fps')} ${f(s.fps, 1)} | ${t('hud.perf.low1')} ${f(s.fps1Low, 1)}`,
      `${t('hud.perf.frame')} ${f(s.frameMs, 2)} ${ms} (max ${f(s.frameMaxMs, 2)}, ${t('hud.perf.spikes')} ${i(s.longFrames)})`,
      `${t('hud.perf.cpu')} ${f(s.cpuTotalMs,2)} ${ms} | ${t('hud.perf.gpu')} ${gpu}`,
      `${t('hud.perf.update')} ${f(s.cpuUpdateMs,2)}  ${t('hud.perf.scene')} ${f(s.cpuSceneMs,2)}  ${t('hud.perf.tail')} ${f(s.cpuTailMs,2)} ${ms}`,
      `${t('hud.perf.submit')} ${f(s.cpuSubmitMs,2)} ${ms} · ${t('hud.perf.pass')}`,
      pass(t('hud.perf.deck'),s.cpuDeckMs,s.deckCalls,s.deckTriangles),
      pass(t('hud.perf.composer'),s.cpuComposerMs,s.composerCalls,s.composerTriangles),
      `${t('hud.perf.calls')} ${i(s.calls)}  ${t('hud.perf.tris')} ${i(s.triangles)}`,
      `${t('hud.perf.geom')} ${i(s.geometries)}  ${t('hud.perf.tex')} ${i(s.textures)}  ${t('hud.perf.prog')} ${i(s.programs)}`,
      `${t('hud.perf.profile')} ${s.profile || na}  ${t('hud.perf.res')} ${i(s.width)}x${i(s.height)} @${f(s.dpr, 2)}`
    ];
    if (s.gpuDisjoints && s.gpuStatus !== 'disjoint') lines.push(t('hud.perf.disjoint') + ' ×' + s.gpuDisjoints);
    perfBody.textContent = lines.join('\n');
  }

  function setVisible(on) { head.classList.toggle('is-hidden', !on); }
  function setSneak(on) { sneakChip.hidden = !on; }
  function setInteractEnabled(on) { tInteract.disabled = !on; }

  let timer = setInterval(render, UI_TICK);
  if (Bus && Bus.on) { Bus.on('state', render); Bus.on('items', render); }
  render();
  setVisible(false);

  return {
    root,
    render,
    setVisible,
    get hasParty(){return root.dataset.partyRail==='on';},
    setSneak,
    setPrompt,
    setInteractEnabled,
    pushToast,
    showAct,
    showLocation,
    resetRoomPresentation,
    presentRoomFrame,
    showDice,
    drawMinimap,
    setPerfVisible,
    drawPerf,
    dice,
    destroy() {
      clearInterval(timer);
      clearLocationBanner();
      toastQueue.destroy();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}

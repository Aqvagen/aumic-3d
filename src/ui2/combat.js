import { createSkillbarDrag } from './skillbar-drag.js';
import { arenaPortraitFace } from './arena-portraits.js';
/* =========================================================
   ui2 · экран боя поверх готового ядра src/combat/core.js.
   Слой только показывает и передаёт нажатия: ни одного числа боя здесь нет
   (они в assets/data/combat.json через ядро), ни одной видимой строки
   (они в assets/data/lang/ru.json через t()).

   Что на экране:
   - полоса очереди ходов сверху: инициалы юнитов по порядку инициативы,
     текущий подсвечен, враги красным, герои бирюзовым; клик по юниту — то же
     действие, что клик по нему на поле, наведение — краткая подсказка,
     ПКМ — полная карточка (враг — прогноз, свой — карточка юнита);
   - панель способностей снизу, как в DOS2: восемь слотов, первый — «Атака»
     (цена rules.attackAp), дальше способности класса активного героя;
     на кнопке имя, цена AP и перезарядка, горячие клавиши 1–8;
   - справа «Конец хода» (Space) и кружки очков действия;
   - прогноз по наведению на врага: имя, HP, шанс попадания, урон
     мин–макс (средний), укрытие;
   - журнал боя справа: строки ядра — технические токены, здесь они
     переводятся на русский (translateLog);
   - легенда цветов клеток боя под подсказкой (combat.legend);
   - полоски HP и числа над юнитами (setUnitHp): рамка с градиентной заливкой
     и «hp / maxHp»; экранные px приносит движок, свой — бирюзовый, враг —
     красный, павший — серый;
   - экран итога: победа с трофеями или поражение с загрузкой сохранения.

   Модуль чистый до mountCombat: DOM трогается только внутри функции монтажа,
   поэтому translateLog и slotReason проверяются тестами в Node
   (tests/combat-ui.test.js) без браузера.
   ========================================================= */
import { t } from '../i18n.js';
/* Подписи способностей и статусов для журнала: ядро называет их id, а имя
   лежит там же полем name («t.combat.drone_mark.name»). */
import COMBAT from '../../assets/data/combat.json' with { type: 'json' };
import {DRONE_DATA} from '../core/drone-system.js';
import { slotIdentity } from '../core/skillbar-order.js';
import { inventoryIconPath } from './inventory-ui.js';

/* Восемь слотов — раскладка экрана (DOS2), а не настройка мира: первый слот
   всегда атака, остальные приходят из данных классов. */
/* Первый ряд панели: остальные слоты (набор класса, аптечка, вентиляция)
   переносятся во второй ряд тем же b2d-slots. */
const SLOT_COUNT = 8;
/* начало отчёта горячих клавиш: Digit1 — первый слот */
const HOTKEY_FIRST = 1;
/* отступ панели прогноза от курсора и от края экрана, px — раскладка, не бой */
const TIP_GAP = 14;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* ── имена и подписи ────────────────────────────────────────────────────────
   Подпись юнита боя — либо готовая строка героя, либо ключ словаря из
   assets/data/combat.json («t.combat.enemy.drone.name»). Одно правило:
   сначала ключ словаря, потом строка как есть. */
export function textOfKey(value) {
  if (typeof value !== 'string' || value === '') return '';
  if (value.indexOf('t.') === 0) return t(value) || value;
  return value;
}

export function labelOf(value) {
  if (typeof value !== 'string' || value === '') return '';
  return t(value) || textOfKey(value);
}

/* Карта id способности → её подпись из assets/data/combat.json. Оба раздела:
   способности героев и врагов — журнал читает любой из них. */
const ABILITY_DEFS = (() => {
  const out = {};
  for (const section of [COMBAT.enemyAbilities, COMBAT.abilities]) {
    if (!section || typeof section !== 'object') continue;
    for (const id of Object.keys(section)) {
      const def = section[id];
      if (def && typeof def.name === 'string' && def.name) out[id] = def.name;
    }
  }
  return out;
})();
const STATUS_DEFS = COMBAT.statuses && typeof COMBAT.statuses === 'object' ? COMBAT.statuses : {};

function nameOf(units, id) {
  const unit = units && typeof units === 'object' ? units[id] : null;
  const name = unit ? labelOf(unit.name) : '';
  return name || String(id || '');
}

/* Журнал ядра пишет id способности; на экран идёт её имя. Нет имени в данных —
   остаётся id: пустая дыра в журнале хуже технического ключа. */
export function abilityOf(id) {
  return textOfKey(ABILITY_DEFS[id]) || String(id || '');
}

/* Ключ эффекта статуса в словаре: имя статуса в combat.json — тот же ключ. */
function statusOf(units, id, value) {
  const def = STATUS_DEFS[id];
  const key = def && typeof def.name === 'string' && def.name ? def.name : `t.combat.status.${id}`;
  /* имя без ключа («метка» прямо в данных) берётся как есть */
  const bare = key.indexOf('t.') === 0 ? '' : key;
  const name = t(key) || bare || String(id || '');
  return Number.isFinite(value) ? `${name} +${value}` : name;
}

/* ── барки ────────────────────────────────────────────────────────────────
   Ядро пишет «bark: <unitId> <event>», тексты живут в словаре:
   combat.bark.<voice>.<event>[.<n>]. Голос юнита — тип врага или id героя,
   запасной — common. Вариант выбирается детерминированно, без Math.random:
   один и тот же бой показывает те же реплики. */
function barkVoiceOf(units, id) {
  const unit = units && units[id];
  if(unit?.kind==='civilian'||unit?.side==='neutral')return 'civilian';
  const type=unit?.type||unit?.id||'common';
  if(['drone','turret','ares_droid','ares_droid_low'].includes(type))return 'drone';
  if(type==='beast')return 'silent';
  return type;
}
function barkSideOf(unit){
  return unit?.kind==='civilian'||unit?.side==='neutral'?'neutral':unit?.side==='party'?'party':'enemy';
}

function barkHash(text) {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

function barkVariants(voice, event) {
  const base = 'combat.bark.' + voice + '.' + event;
  const list = [];
  for (let n = 1; n <= 3; n += 1) {
    const text = t(base + '.' + n);
    if (text) list.push(text);
  }
  if (!list.length) {
    const text = t(base);
    if (text) list.push(text);
  }
  return list;
}

function barkPool(units,unitId,event){
  const voice=barkVoiceOf(units,unitId);
  if(voice==='silent')return [];
  const list=barkVariants(voice,event);
  // Never give mechanical entities or noncombatants a human combat fallback.
  return list.length||voice==='drone'||voice==='civilian'?list:barkVariants('common',event);
}
export function barkText(units, unitId, event, round) {
  const list = barkPool(units,unitId,event);
  if (!list.length) return '';
  return list[barkHash(unitId + ':' + round + ':' + event) % list.length];
}

/* Выбор варианта для журнала: не та же строка подряд у одного говорящего в
   одном событии, когда есть альтернативы. История живёт внутри одного прохода
   translateLog, поэтому повторный render даёт тот же результат. */
function pickBarkText(units, unitId, event, round, lastPick) {
  const list = barkPool(units,unitId,event);
  if (!list.length) return '';
  const key = unitId + '\0' + event;
  let idx = barkHash(unitId + ':' + round + ':' + event) % list.length;
  const prev = lastPick && lastPick.get(key);
  if (list.length > 1 && prev !== undefined && idx === prev) idx = (idx + 1) % list.length;
  if (lastPick) lastPick.set(key, idx);
  return list[idx];
}

/* Лента реплик: только барки, без повторов текста, не больше limit, свежие
   снизу. Одинаковая фраза пяти врагов остаётся одной строкой. */
export function barkFeedRows(rows, limit = 2) {
  const list = Array.isArray(rows) ? rows : [];
  const out = [];
  const seen = new Set();
  const newestRound = [...list].reverse().find(row=>Number.isFinite(row?.round))?.round;
  for (let i = list.length - 1; i >= 0 && out.length < limit; i -= 1) {
    const row = list[i];
    if (!row || !row.bark || (newestRound!==undefined&&row.round!==newestRound) || seen.has(row.text)) continue;
    seen.add(row.text);
    out.unshift(row);
  }
  return out;
}

/* Строки журнала по фильтру: all | attack | status | move | bark. */
export function filterLogRows(rows, filter) {
  const list = Array.isArray(rows) ? rows : [];
  return filter === 'all' ? list : list.filter((row) => row && row.kind === filter);
}

/* Статусы юнита: в кратком виде название и остаток ходов, в карточке также эффект. */
function statusRows(data, full = false) {
  if (!Array.isArray(data.statuses)) return [];
  return data.statuses.filter(s => s && s.id && Number.isFinite(s.turns) && s.turns > 0)
    .map(s => {
      const name = statusOf(null, s.id) + ' · ' + t('combat.status_turns', { n: s.turns });
      if (!full) return name;
      const def = STATUS_DEFS[s.id];
      const effect = def && typeof def.effect === 'string' ? def.effect : '';
      return effect ? name + ' — ' + effect : name;
    });
}

function statusMarkup(info) {
  return info.statuses.map(text => '<div class="b2d-status">' + esc(text) + '</div>').join('');
}

/* Координаты ячеек атласов, слева направо. У нового персонажа или умения
   без рисунка останется читаемая подпись. */
const PORTRAITS = new Map([['noa', 'noa'], ['test_mate', 'mate'], ['uni7', 'uni7'], ['guard', 'guard'], ['drone', 'drone']]);
const ACTIONS = new Map([
  ['attack', 0], ['marksman_aim', 1], ['marksman_overwatch', 2], ['marksman_mark', 3],
  ['marksman_adrenaline', 11],
  ['assault_charge', 4], ['assault_suppress', 5], ['assault_melee', 6], ['engineer_scout', 7],
  ['engineer_holo', 7], ['engineer_barricade', 5],
  ['engineer_hack', 8], ['engineer_emp', 9], ['medic_heal', 10], ['medic_stim', 11],
  ['medic_cleanse', 12], ['cfsting', 13], ['shockneedler', 14], ['scattergun', 15],
  ['revive', 10], ['glasshot', 15], ['shove', 6], ['medkit', 10],
  ['officer_order', 11], ['officer_assist', 5], ['officer_joint', 11],
  ['tank_taunt', 5], ['tank_intercept', 6], ['tank_bastion', 6], ['tank_intimidate', 6], ['medic_toxin', 10], ['npc_uni7_fieldcare', 10],
  ['swap_weapon', 1],['thermal_projector',9],['toxin_projector',9],['paralyzer',7],['ak90sp',0],['grenade_thermal', 9], ['grenade_frag', 9], ['grenade_flash', 9], ['grenade_paralytic', 9], ['grenade_acid', 9], ['grenade_smoke', 12], ['grenade_emp', 9], ['stimulator', 10],['drone_therapy',10],['drone_stabilize',12],['drone_overload',9],['drone_diagnosis',8],['drone_scout',7],['drone_track',3],['drone_thermal',9],['drone_pin',5],['drone_adrenaline',11],['drone_intimidate',6]
]);

export function actionIcon(slot) {
  return ACTIONS.get(slot.weapon) ?? ACTIONS.get(slot.id);
}

// У гранат в атласе один разряд. Различаем их по форме гравировки
// на корпусе даже при отключённой цветовой индикации.
const canisterMarks = new Map([
  ['grenade_frag','M12 20h12m-12 5h12m-8-9v13m4-13v13'],
  ['grenade_flash','M18 15v14m-7-7h14m-12-5 10 10m-10 0 10-10'],
  ['grenade_thermal','M17 29c-6-3-4-7-2-10l2 3 2-7c5 8 6 11 0 14z'],
  ['grenade_paralytic','M13 18h10l-9 9h9'],
  ['grenade_acid','M18 15l-5 9a5 5 0 0 0 10 0z'],
  ['grenade_smoke','M12 19q3-3 6 0t6 0m-12 5q3-3 6 0t6 0'],
  ['grenade_emp','M21 15l-8 8h6l-3 6 8-9h-6z']
]);
// Only existing inventory-backed ability items use their canonical item art.
export function slotConsumableIconPath(slot) {
  if(slot?.kind !== 'ability' || typeof slot.id !== 'string')return undefined;
  const item=Object.hasOwn(COMBAT.abilities || {},slot.id)?COMBAT.abilities[slot.id]?.effect?.requiresItem:null;
  return typeof item==='string'?inventoryIconPath(item):undefined;
}
// Before either image resource is decoded, use simple inline pictograms. The
// accepted inventory PNGs and original action atlas remain the final artwork.
const atlasPath = 'assets/img/r7-actions.webp';
const atlasFallbackPaths = [
  'M5 12h14l3 3v3h-8l-2 6H9l2-6H5z M19 12v-2h10v5h-7',
  'M5 16h22M16 5v22M10 10h12v12H10z',
  'M3 16q13-17 26 0-13 17-26 0z M13 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  'M5 16h6m10 0h6M16 5v6m0 10v6M12 12h8v8h-8z',
  'M4 12h11V7l12 9-12 9v-5H4z',
  'M5 7h22v18H5z M8 12h16m-16 8h16',
  'M7 25v-9l3-3 3 2V8l3-2 3 2v6l3-2 4 3v10z',
  'M12 11h8l5 5-5 5h-8l-5-5z M7 13l-4-4m22 4 4-4M7 19l-4 4m22-4 4 4',
  'M5 7h22v18H5z M9 12l5 4-5 4m8 0h6',
  'M19 4L8 18h8l-3 10 12-15h-8z',
  'M8 7h16v19H8z M12 16h8m-4-4v8',
  'M4 16h5l3-7 5 14 3-7h8',
  'M6 16l7 7L27 9',
  'M7 25l14-18 5-2-1 6-14 17z M5 20l7 7',
  'M5 12h14l3 3v3h-8l-2 6H9l2-6H5z M19 12v-2h10v5h-7',
  'M5 12h14l3 3v3h-8l-2 6H9l2-6H5z M19 12v-2h10v5h-7'
];
// One pending preload and decode per canonical asset, not per render or slot.
// Browser image cache supplies all subsequent consumers of the same URL.
export function createSlotIconLoader(createImage=()=>document.createElement('img')) {
  const assets=new Map();
  return function whenReady(src,callback,onError=()=>{}){
    let entry=assets.get(src);
    if(entry){if(entry.status==='ready')callback(entry.image);else if(entry.status==='error')onError();else entry.callbacks.push({callback,onError});return;}
    const image=createImage();
    entry={status:'pending',image,callbacks:[{callback,onError}]};assets.set(src,entry);
    function settle(status){
      if(entry.status!=='pending')return;
      entry.status=status;
      const callbacks=entry.callbacks.splice(0);
      for(const fn of callbacks){if(status==='ready')fn.callback(image);else fn.onError();}
    }
    let decoding=false;
    const loaded=()=>{
      if(decoding||entry.status!=='pending')return;
      decoding=true;
      if(!image.naturalWidth){settle('error');return;}
      if(typeof image.decode==='function'){
        Promise.resolve().then(()=>image.decode()).then(()=>settle('ready'),()=>settle('error'));
      }else settle('ready');
    };
    image.addEventListener('load',loaded,{once:true});
    image.addEventListener('error',()=>settle('error'),{once:true});
    image.src=src;
    if(image.complete&&image.naturalWidth)loaded();
  };
}
const slotIconReady=createSlotIconLoader();
export function slotGlyph(slot, icon, useInventory=true, whenReady=slotIconReady) {
  const mark = canisterMarks.get(slot.id) || canisterMarks.get(slot.weapon);
  const src = useInventory ? slotConsumableIconPath(slot) : undefined;
  if (!src && !mark && icon === undefined) return null;
  const glyph = el('span','b2d-slot__icon');
  glyph.setAttribute('aria-hidden','true');
  function fallback(){
    glyph.classList.remove('b2d-slot__icon--inventory');
    if(mark){
      glyph.innerHTML = '<svg viewBox="0 0 36 36" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">'
        + '<path d="M13 12V7h10v5m-11 0h12l3 4v12l-4 4H13l-4-4V16zM12 4h12l6 9v7"/><circle cx="9" cy="7" r="3"/>'
        + '<path class="b2d-etch" d="' + mark + '"/></svg>';
    }else{
      glyph.innerHTML='<svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+(atlasFallbackPaths[icon]||atlasFallbackPaths[10])+'"/></svg>';
    }
  }
  fallback();
  const restoreAtlas=()=>{
    if(!mark&&icon!==undefined)whenReady(atlasPath,image=>{
      // A decoded preload does not make a subsequently demanded CSS background
      // paint-ready. Display the same decoded atlas as a clipped image sprite;
      // keep the inline pictogram until this specific clone is decoded as well.
      const sprite=image.cloneNode(false);
      sprite.className='b2d-slot__atlas-image';
      sprite.alt='';sprite.draggable=false;
      sprite.style.left=(-100*(icon%4))+'%';
      sprite.style.top=(-100*Math.floor(icon/4))+'%';
      let started=false;
      const install=()=>{
        if(!sprite.naturalWidth||started)return;
        started=true;
        const commit=()=>{
          if(!sprite.naturalWidth)return;
          glyph.classList.add('b2d-slot__icon--atlas');
          glyph.replaceChildren(sprite);
        };
        if(typeof sprite.decode==='function')Promise.resolve().then(()=>sprite.decode()).then(commit,()=>{});
        else commit();
      };
      sprite.addEventListener('load',install,{once:true});
      if(sprite.complete&&sprite.naturalWidth)install();
    });
  };
  if(src){
    whenReady(src,image=>{
      // Keep the inline fallback until the canonical image element itself is
      // paint-ready, even if the shared preload is already decoded.
      const img=image.cloneNode(false);
      img.className='b2d-slot__item-image';
      img.alt='';img.draggable=false;
      const install=()=>{
        if(!img.naturalWidth)return;
        glyph.innerHTML='';
        glyph.classList.add('b2d-slot__icon--inventory');
        glyph.appendChild(img);
      };
      img.addEventListener('load',install,{once:true});
      img.addEventListener('error',restoreAtlas,{once:true});
      if(img.complete&&img.naturalWidth)install();
    },restoreAtlas);
  }else restoreAtlas();
  return glyph;
}

function faceMarkup(u, tactical) {
  const key = arenaPortraitFace(u) || (tactical && (u.type === 'renn' || u.type === 'curator')
    ? u.type : PORTRAITS.get(u.type || u.id));
  return '<span class="b2d-q__face"' + (key ? ' data-face="' + key + '"' : '') + '>'
    + (key ? '' : esc(u.initial || '·')) + '</span>';
}

/* ОД на экране — с одним знаком после запятой: цена хода дробная (метры ×
   rules.apPerMeter), и «4.3» честнее округлённого «5». */
export function apNumber(value) {
  const n = Number.isFinite(value) ? value : 0;
  return (Math.round(n * 10) / 10).toFixed(1);
}

// Do not round a small but real shortage down to “0.0”. The meter always
// retains the current AP; only its hatching is a preview of this action.
function planPrice(cost, left, moving, blocked) {
  if (!Number.isFinite(cost) || !Number.isFinite(left) || cost < 0) return null;
  const amount = n => n > 1e-9 && n < .05 ? '<0.1' : apNumber(n);
  const short = cost > left + 1e-9;
  const title = t(moving ? 'combat.plan_move' : 'combat.plan_action', { cost: amount(cost) });
  const balance = short ? t('combat.plan_short', { n: amount(cost-left) })
    : blocked ? '' : t('combat.plan_left', { n: amount(Math.max(0,left-cost)) });
  return { title, balance, short, spend: short || blocked ? 0 : cost };
}

/* Границы заливки внутри каждого деления. Штриховка показывает цену
   выбранного действия, не меняя фактический остаток и доступность слотов. */
function apSegments(total, left, cost) {
  const percent = n => Math.max(0, Math.min(100, Math.round(n * 100)));
  let html = '';
  for (let i = 0; i < Math.ceil(Math.max(total, left)); i++) {
    const fill = percent(left - i);
    const keep = percent(left - cost - i);
    html += '<i aria-hidden="true" style="--keep:' + keep + '%;--fill:' + fill + '%"></i>';
  }
  return html;
}

/* Подпись слота: у атаки своим оружием в vars — имя оружия (ключ словаря) и
   дальность; сама подпись — ключ словаря «Атака · {name} ({n} м)». */
export function slotLabel(slot) {
  if (!slot) return '';
  if(slot.kind==='swap')return t(slot.label,{name:labelOf(slot.vars?.weapon)})||labelOf(slot.label);
  if (slot.vars && typeof slot.vars === 'object') {
    return t(slot.label, { name: labelOf(slot.vars.name), n: slot.vars.n }) || labelOf(slot.label);
  }
  return labelOf(slot.label);
}

/* ── разбивка DC ──────────────────────────────────────────────────────────
   Ядро пишет слагаемые сложности отдельной строкой
   «dc: hitBase 12 armor 1 cover 5 flank 0 -> 18». На экран идёт не голое
   число, а из чего оно сложилось: «против 18 (12 база + 5 укрытие + 1 броня)». */
const RE_DC_LINE = /^dc: hitBase (-?\d+) armor (-?\d+) cover (-?\d+) flank (-?\d+) -> (-?\d+)$/;
const DC_PARTS = [
  ['combat.dc_base', 'base'],
  ['combat.dc_cover', 'cover'],
  ['combat.dc_armor', 'armor'],
  ['combat.dc_flank', 'flank']
];

/** Разобрать строку DC ядра в слагаемые; null — строка не того формата. */
export function dcPartsOf(raw) {
  const m = RE_DC_LINE.exec(String(raw || ''));
  if (!m) return null;
  return {
    base: Number(m[1]),
    armor: Number(m[2]),
    cover: Number(m[3]),
    flank: Number(m[4]),
    dc: Number(m[5])
  };
}

/** Сложность словами: число и его слагаемые; без разбивки — голое число. */
export function dcText(number, parts) {
  const dc = Number(number) || 0;
  if (!parts) return String(dc);
  const plus = [];
  const minus = [];
  for (const [key, field] of DC_PARTS) {
    const n = Number(parts[field]) || 0;
    if (!n) continue;
    if (n > 0) plus.push(t(key, { n }));
    else minus.push(t(key, { n: -n }));
  }
  if (!plus.length && !minus.length) return String(dc);
  let list = plus.join(' + ');
  if (minus.length) list += (list ? ' − ' : '− ') + minus.join(' − ');
  return t('combat.log_dc', { dc: String(dc), parts: list }) || String(dc);
}

/* ── строки ядра → русский ─────────────────────────────────────────────────
   Ядро пишет технические токены (docs/COMBAT.md, шапка core.js): «d20=14
   acc=+4 dc=13 hit». Одна атака — это пачка строк подряд (бросок, точность,
   сложность, итог, урон, HP), поэтому переводчик идёт по списку с состоянием
   и склеивает пачку в одну фразу:
   «Ноа атакует Дрона: 14 + 4 = 18 против 13 — попадание, 7 урона (2d6=5 + 2, броня −0)».
   Строки, у которых нет смысла для игрока (слагаемые точности), поглощаются
   фразой и на экран не попадают; урон уходит в скобку разбивки, а не в
   отдельную строку. */
const RE_ATTACK = [
  ['d20', /^d20=(\d+)( fumble)?( crit)?$/],
  ['acc', /^acc: (\w+) (-?\d+), weapon (-?\d+), statuses (-?\d+) -> (-?\d+)$/],
  ['dc', /^dc: .*-> (-?\d+)$/],
  ['total', /^total=(-?\d+) (crit-hit|hit|miss|fumble-miss)$/],
  /* урон с разбивкой: кости, выпавшее значение, плоский бонус и броня.
     «dmg: dice 1d8=6, flat 2, dr 0 -> 8» либо без костей:
     «dmg: flat 2, dr 1 -> 1». Строка показывается не голым числом:
     «8 урона (1d8=6 + 2, броня −0)». */
  ['dmg', /^dmg: (?:dice (\S+)=(\d+), )?flat (-?[\d.]+), dr (-?\d+)(?:, type ([\w-]+))?(?:, resist ([\d.]+))?(?:, rear ([\d.]+))? -> (-?\d+)$/],
  /* крит: множитель и итог. Идёт в ту же разбивку: «…, крит ×2» */
  ['crit', /^crit x([\d.]+) -> (-?\d+)$/]
];
const RE = {
  initiative: /^initiative (.+)$/,
  /* ОД в журнале дробные: «ap 4.3» — число читается с точкой, а не только целое */
  turn: /^([\w.:-]+): turn round (\d+) ap (-?[\d.]+)$/,
  statusEnd: /^([\w.:-]+): status ([\w.:-]+) ends$/,
  downedLeft: /^([\w.:-]+): downed, (\d+) turns left$/,
  downed: /^([\w.:-]+): downed (\d+) turns$/,
  stillDowned: /^([\w.:-]+): still downed, (\d+) turns left$/,
  dead: /^([\w.:-]+): dead$/,
  endTurn: /^([\w.:-]+): end turn$/,
  delay: /^([\w.:-]+): delay$/,
  move: /^([\w.:-]+): move ([\d.]+) m, ap (-?[\d.]+)$/,
  hp: /^([\w.:-]+): hp (-?\d+) -> (-?\d+)$/,
  hpPercent: /^([\w.:-]+): hp (\d+) \((\d+)% of (\d+)\)$/,
  status: /^([\w.:-]+): status ([\w.:-]+)(?: \+(\d+))?$/,
  ability: /^([\w.:-]+): ability ([\w.:-]+) -> ([\w.:-]+) \(ap (-?[\d.]+) -> (-?[\d.]+)\)$/,
  bark: /^bark: ([\w.:-]+) ([\w.:-]+)$/,
  resist: /^resist: ([\w.:-]+) ([\w.:-]+) d20=(\d+) \+ will (-?\d+) = (-?\d+) vs (\d+) -> (success|fail)$/,
  hack: /^hack: ([\w.:-]+) d20=(\d+) \+ (\w+) (-?\d+) = (-?\d+) vs (\d+) -> (success|fail)$/,
  decoySpawn: /^([\w.:-]+): decoy ([\w.:-]+)$/,
  decoyEnd: /^([\w.:-]+): decoy ends$/,
  area: /^area ([\w.:-]+): dmg (\d+)$/,
  heal: /^([\w.:-]+): heal (\d+) hp (-?\d+) -> (-?\d+)$/,
  healSkipped: /^([\w.:-]+): heal skipped/,
  dash: /^([\w.:-]+): dash ([\d.]+) m$/,
  dashSkipped: /^([\w.:-]+): dash skipped/,
  revive: /^([\w.:-]+): revive ([\w.:-]+) \(ap (-?[\d.]+)\)$/,
  combo: /^combo ([\w-]+)\+([\w-]+)( auto-crit)?$/,
  surprised: /^([\w.:-]+): surprised$/
};
/* строки, которые нужны были расчёту, но игроку ничего не говорят */
const RE_DROP = [
  /^acc: /, /^dc: /, /^dmg: /, /^crit x/, /^ap: /
];

const RE_SWEEP = /^sweep ([\w.:-]+) -> ([\w.:-]+): dmg (\d+), hp (-?\d+) -> (-?\d+)( dead| downed)?$/;
const RESULT_KEY = {
  hit: 'combat.log_result_hit',
  'crit-hit': 'combat.log_result_crit',
  miss: 'combat.log_result_miss',
  'fumble-miss': 'combat.log_result_fumble'
};

function matchAttack(raw) {
  for (const [kind, re] of RE_ATTACK) {
    const m = re.exec(raw);
    if (m) return [kind, m];
  }
  return null;
}

/* Разбивка урона словами: «1d8=6 + 2, броня −0» и «крит ×2» при крите.
   Слагаемые ядро пишет строкой «dmg: dice 1d8=6, flat 2, dr 0 -> 8»; здесь
   они собираются в человеческую скобку, сами строки — из словаря. Пусто —
   строки урона не было (урон взялся из разницы HP, например). */
function damageDetailText(detail) {
  if (!detail || typeof detail !== 'object') return '';
  const flat = Number(detail.flat) || 0;
  const parts = [];
  /* кости и плоский бонус — одно слагаемое: «1d8=6 + 2» (знак — из словаря) */
  if (detail.dice) {
    parts.push(t(flat < 0 ? 'combat.log_damage_dice_penalty' : 'combat.log_damage_dice_bonus',
      { dice: detail.dice, rolled: detail.rolled, n: Math.abs(flat) }));
  } else {
    parts.push(t(flat < 0 ? 'combat.log_damage_penalty' : 'combat.log_damage_bonus', { n: Math.abs(flat) }));
  }
  parts.push(t('combat.log_damage_dr', { n: Number(detail.dr) || 0 }));
  if (detail.type) {
    parts.push(t('combat.log_damage_type', {
      type: t('combat.damage_type.' + detail.type) || detail.type
    }));
  }
  if (detail.resist !== undefined && detail.resist !== 1) {
    parts.push(t('combat.log_damage_resist', { n: detail.resist }));
  }
  if (detail.rear !== undefined && detail.rear !== 1) {
    parts.push(t('combat.log_damage_rear', { n: detail.rear }));
  }
  if (detail.crit) parts.push(t('combat.log_damage_crit', { n: detail.crit }));
  const list = parts.filter((part) => typeof part === 'string' && part !== '').join(', ');
  if (!list) return '';
  return t('combat.log_damage_detail', { parts: list }) || '';
}

/* Подсказка к строке атаки: слагаемые, причина промаха, разбивка урона и
   избыток, которых нет в короткой строке. { title, lines } или null. */
function attackTipOf(attack, units) {
  if (!attack) return null;
  const mod = Number(attack.mod) || 0;
  const sum = (Number(attack.roll) || 0) + (mod < 0 ? ` − ${-mod}` : ` + ${mod}`);
  const lines = [
    t('combat.tip_roll', { sum, total: attack.total }) || '',
    t('combat.tip_dc', { dc: dcText(attack.dc, attack.dcParts) }) || ''
  ];
  const miss = attack.result === 'miss' || attack.result === 'fumble-miss';
  if (miss) {
    if (attack.fumble) lines.push(t('combat.tip_miss_fumble') || '');
    else {
      lines.push(t('combat.tip_miss_gap', {
        n: Math.max(0, (Number(attack.dc) || 0) - (Number(attack.total) || 0))
      }) || '');
    }
    if (attack.dcParts && attack.dcParts.cover > 0) {
      lines.push(t('combat.tip_miss_cover', { n: attack.dcParts.cover }) || '');
    }
  }
  const detail = damageDetailText(attack.damageDetail).trim().replace(/^\(|\)$/g, '');
  if (!miss && detail) lines.push(t('combat.tip_damage', { detail }) || '');
  if (!miss && Number.isFinite(attack.hpFrom) && attack.hpTo <= 0 && attack.damage > attack.hpFrom) {
    lines.push(t('combat.tip_overkill', {
      over: attack.damage - attack.hpFrom, hp: attack.hpFrom
    }) || '');
  }
  if (attack.accParts) {
    const a = attack.accParts;
    const known = (Number(a.attrMod) || 0) + (Number(a.weapon) || 0) + (Number(a.statuses) || 0);
    lines.push(t('combat.tip_acc', {
      attr: t('combat.attr.' + a.attr) || a.attr,
      a: a.attrMod,
      w: a.weapon,
      s: a.statuses,
      p: (Number(attack.mod) || 0) - known
    }) || '');
  }
  /* тыл уже показан в разбивке урона, второй раз не дублируем */
  const rearLabel = t('combat.rear_attack');
  const rearShown = attack.damageDetail && Number(attack.damageDetail.rear) !== 1;
  const mods = (attack.modifiers || [])
    .filter(({ label }) => !(rearShown && label === rearLabel))
    .map(({ label, value }) => label + ' ' + value);
  if (mods.length) lines.push(t('combat.tip_modifiers', { list: mods.join(', ') }) || '');
  return {
    title: t('combat.tip_attack', {
      attacker: nameOf(units, attack.attacker), target: nameOf(units, attack.target || attack.targetHint)
    }) || '',
    lines: lines.filter(Boolean)
  };
}

/* Группировка журнала: одинаковые барки одного раунда и все перемещения
   одного юнита за раунд. У перемещений подробности уходят в tip. */
export function groupRows(rows) {
  const out = [];
  const barks = new Map();
  const moves = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row && row.kind === 'bark') {
      const key = row.round + '|' + (row.unitId||row.speaker||'') + '|' + row.text;
      const seen = barks.get(key);
      if (seen) { seen.count = (seen.count || 1) + 1; continue; }
      row.count = 1;
      barks.set(key, row);
      out.push(row);
      continue;
    }
    if (row && row.kind === 'move' && row.unitId) {
      const key = row.round + '|' + row.unitId;
      const seen = moves.get(key);
      if (seen) {
        seen.meters = (seen.meters || 0) + (row.meters || 0);
        if (row.detail) seen.parts.push(row.detail);
        continue;
      }
      row.parts = row.detail ? [row.detail] : [];
      moves.set(key, row);
      out.push(row);
      continue;
    }
    out.push(row);
  }
  for (const row of out) {
    if (row.kind === 'bark' && row.count > 1) row.text += ' ×' + row.count;
    if (row.kind === 'move' && row.parts && row.parts.length > 1) {
      row.meters = Math.round((row.meters || 0) * 10) / 10;
      row.text = t('combat.log_move_group', { name: row.unitName || '', m: row.meters }) || row.text;
      row.tip = { title: row.unitName || '', lines: row.parts };
    }
  }
  return out;
}

function attackSentence(attack, units, killed) {
  if (!attack) return '';
  const attacker = nameOf(units, attack.attacker);
  const target = nameOf(units, attack.target || attack.targetHint);
  const result = t(RESULT_KEY[attack.result] || RESULT_KEY.hit) || attack.result;
  const miss = attack.result === 'miss' || attack.result === 'fumble-miss';
  /* Короткая строка: подробности броска, DC, урона и поправок живут в tip. */
  const key = miss ? 'combat.log_attack_short_miss'
    : killed ? 'combat.log_attack_short_kill' : 'combat.log_attack_short';
  return t(key, { attacker, target, result, damage: attack.damage }) || '';
}

/**
 * Перевести журнал боя с технических токенов ядра на русский.
 * @param {Array<{round:number,text:string}>} entries battle.log()
 * @param {Object<string,{name:string}>} units карта id → юнит боя
 * @returns {Array<{round:number,text:string}>} строки для экрана
 */
export function translateLog(entries, units) {
  const out = [];
  const list = Array.isArray(entries) ? entries : [];
  const lastBarkPick = new Map();
  let actor = null;
  let attack = null;

  /* пачка атаки закрывается строкой HP, гибелью цели или концом пачки */
  const flush = (round, killed) => {
    const text = attackSentence(attack, units, killed);
    if (text) out.push({ round, text, kind: 'attack', tip: attackTipOf(attack, units) });
    attack = null;
  };

  for (let i = 0; i < list.length; i++) {
    const entry = list[i] || {};
    const raw = String(entry.text !== undefined ? entry.text : '');
    const round = Number.isFinite(entry.round) ? entry.round : 0;
    if (raw === '') continue;
    const droneEvent=/^([^:]+): drone (mika|reserve|evade|stabilized|crit_guard|therapy|tracking|scout)(?: (.+))?$/.exec(raw);
    if(droneEvent){const [,id,event,value]=droneEvent;out.push({round,kind:'status',text:t('combat.log_drone_'+event,{name:nameOf(units,id),status:value?statusOf(units,value):'',n:Number(value)||0})||''});continue;}

    /* ── пачка атаки ── */
    const hit = matchAttack(raw);
    if (hit) {
      const [kind, m] = hit;
      if (kind === 'd20') {
        if (attack) flush(round, false);
        attack = {
          attacker: entry.actorId || actor, target: null, targetHint: entry.targetId || null, roll: Number(m[1]),
          modifiers: attackModifiers(entry),
          fumble: !!m[2], crit: !!m[3], mod: 0, dc: 0, dcParts: null,
          total: 0, result: 'hit', damage: 0, damageDetail: null
        };
        continue;
      }
      if (!attack) continue;   /* слагаемое без броска — показывать нечего */
      if (kind === 'acc') {
        attack.mod = Number(m[5]);
        attack.accParts = {
          attr: m[1], attrMod: Number(m[2]), weapon: Number(m[3]), statuses: Number(m[4])
        };
      }
      else if (kind === 'dc') { attack.dc = Number(m[1]); attack.dcParts = dcPartsOf(raw); }
      else if (kind === 'total') { attack.total = Number(m[1]); attack.result = m[2]; }
      else if (kind === 'dmg') {
        attack.damage = Number(m[8]);
        attack.damageDetail = {
          dice: m[1] || null,
          rolled: m[1] ? Number(m[2]) : 0,
          flat: Number(m[3]),
          dr: Number(m[4]),
          type: m[5] || null,
          resist: m[6] === undefined ? 1 : Number(m[6]),
          rear: m[7] === undefined ? 1 : Number(m[7]),
          crit: 0
        };
      } else if (kind === 'crit') {
        attack.damage = Number(m[2]);
        if (attack.damageDetail) attack.damageDetail.crit = Number(m[1]);
      }
      continue;
    }

    /* «ap: a -> b» — последняя строка пачки атаки: у промаха строки HP нет,
       и без этого фраза о промахе ждала бы следующего броска */
    if (RE_DROP.some((re) => re.test(raw))) {
      if (attack && /^ap: /.test(raw)) flush(round, false);
      continue;
    }

    /* HP цели закрывает пачку атаки: урон берётся из разницы HP, а гибель
       следующей строкой вклеивается в ту же фразу */
    const hp = RE.hp.exec(raw);
    if (hp) {
      const id = hp[1];
      const from = Number(hp[2]);
      const to = Number(hp[3]);
      if (attack && attack.target === null) {
        attack.target = id;
        /* урон из строки dmg уже с множителями; разница HP нужна только
           там, где строки урона нет (статусы, старые снимки) */
        if (!attack.damageDetail) attack.damage = Math.max(0, from - to);
        attack.hpFrom = from;
        attack.hpTo = to;
        const next = list[i + 1] && String(list[i + 1].text || '');
        const kill = RE.dead.exec(next || '');
        const killed = to <= 0 && kill && kill[1] === id;
        flush(round, !!killed);
        if (killed) i += 1;
        continue;
      }
      out.push({ round, text: t('combat.log_hp', { name: nameOf(units, id), from, to }) || '' });
      continue;
    }

    /* урон по форме (конус/линия): одна готовая строка, без пачки атаки */
    const sweepHit = RE_SWEEP.exec(raw);
    if (sweepHit) {
      if (attack) flush(round, false);
      const key = sweepHit[6] === ' dead' ? 'combat.log_sweep_kill'
        : sweepHit[6] === ' downed' ? 'combat.log_sweep_down' : 'combat.log_sweep';
      out.push({
        round,
        text: t(key, {
          attacker: nameOf(units, sweepHit[1]),
          target: nameOf(units, sweepHit[2]),
          damage: Number(sweepHit[3])
        }) || ''
      });
      continue;
    }

    let m = RE.hpPercent.exec(raw);
    if (m) {
      out.push({
        round,
        text: t('combat.log_hp_revived', {
          name: nameOf(units, m[1]), to: Number(m[2]), percent: Number(m[3]), max: Number(m[4])
        }) || ''
      });
      continue;
    }

    /* комбо статусов: «комбо Уязвим + Оглушён: авто-крит» */
    const positiveCombo=/^combo-positive ([\w-]+)$/.exec(raw);
    if(positiveCombo){out.push({round,text:t('combat.log_positive_combo',{name:textOfKey('combat.positive_combo.'+positiveCombo[1])})||''});continue;}
    m = RE.combo.exec(raw);
    if (m) {
      out.push({
        round,
        text: t(m[3] ? 'combat.log_combo_crit' : 'combat.log_combo', {
          a: textOfKey('t.combat.status.' + m[1]),
          b: textOfKey('t.combat.status.' + m[2])
        }) || ''
      });
      continue;
    }

    m = RE.initiative.exec(raw);
    if (m) {
      const order = m[1].split(' > ').map((id) => nameOf(units, id.trim())).join(' > ');
      out.push({ round, text: t('combat.log_initiative', { order }) || '' });
      continue;
    }

    m = RE.turn.exec(raw);
    if (m) {
      actor = m[1];
      out.push({
        round,
        text: t('combat.log_turn', { name: nameOf(units, m[1]), round: Number(m[2]), ap: Number(m[3]) }) || ''
      });
      continue;
    }

    m = RE.statusEnd.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_status_end', { name: nameOf(units, m[1]), status: statusOf(units, m[2]) }) || '' });
      continue;
    }

    m = RE.downedLeft.exec(raw) || RE.stillDowned.exec(raw) || RE.downed.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_downed', { name: nameOf(units, m[1]), n: Number(m[2]) }) || '' });
      continue;
    }

    m = RE.dead.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_dead', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.surprised.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_surprised', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.delay.exec(raw);
    if (m) {out.push({round,text:t('combat.log_delay',{name:nameOf(units,m[1])})||''});continue;}
    m = RE.endTurn.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_end_turn', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.move.exec(raw);
    if (m) {
      actor = m[1];
      const text = t('combat.log_move', { name: nameOf(units, m[1]), m: m[2], ap: Number(m[3]) }) || '';
      out.push({
        round, kind: 'move', unitId: m[1], unitName: nameOf(units, m[1]),
        meters: Number(m[2]), detail: text, text
      });
      continue;
    }

    m = RE.status.exec(raw);
    if (m) {
      out.push({
        round,
        kind: 'status',
        text: t('combat.log_status', {
          name: nameOf(units, m[1]),
          status: statusOf(units, m[2], m[3] === undefined ? null : Number(m[3]))
        }) || ''
      });
      continue;
    }

    m = RE.ability.exec(raw);
    if (m) {
      actor = m[1];
      out.push({
        round,
        text: t('combat.log_ability', {
          name: nameOf(units, m[1]),
          ability: abilityOf(m[2]),
          target: m[3] === 'cell' ? (t('combat.cell') || m[3]) : nameOf(units, m[3])
        }) || ''
      });
      continue;
    }

    m = RE.area.exec(raw);
    if (m) {
      out.push({ round, text: t('combat.log_area', { name: nameOf(units, m[1]), damage: Number(m[2]) }) || '' });
      continue;
    }

    m = RE.heal.exec(raw);
    if (m) {
      out.push({
        round,
        kind: 'status',
        text: t('combat.log_heal', { name: nameOf(units, m[1]), n: Number(m[2]), to: Number(m[4]) }) || ''
      });
      continue;
    }

    m = RE.healSkipped.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_heal_skipped', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }

    m = RE.dash.exec(raw);
    if (m) {
      const text = t('combat.log_dash', { name: nameOf(units, m[1]), m: m[2] }) || '';
      out.push({
        round, kind: 'move', unitId: m[1], unitName: nameOf(units, m[1]),
        meters: Number(m[2]), detail: text, text
      });
      continue;
    }
    if (RE.dashSkipped.test(raw)) continue;

    m = RE.revive.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_revive', { name: nameOf(units, m[1]), target: nameOf(units, m[2]) }) || '' });
      continue;
    }

    /* bark: реплика юнита; текста нет — строку не показываем вовсе */
    m = RE.bark.exec(raw);
    if (m) {
      const text = pickBarkText(units, m[1], m[2], round, lastBarkPick);
      if (text) {
        const speaker = units && units[m[1]];
        out.push({
          round,
          text,
          kind: 'bark',
          bark: true,
          speaker: nameOf(units, m[1]),
          unitId: m[1],
          side: barkSideOf(speaker)
        });
      }
      continue;
    }

    /* проверка взлома: бросок, бонус и DC видны игроку */
    m = RE.resist.exec(raw);
    if(m){out.push({round,kind:'status',text:t('combat.log_resist',{name:nameOf(units,m[1]),status:statusOf(units,m[2]),roll:m[3],mod:m[4],total:m[5],dc:m[6],outcome:t(m[7]==='success'?'combat.resisted':'combat.resist_failed')})||''});continue;}
    m = RE.hack.exec(raw);
    if (m) {
      out.push({
        round,
        kind: 'status',
        text: t('combat.log_hack', {
          name: nameOf(units, m[1]),
          roll: m[2],
          attr: m[3],
          bonus: m[4],
          total: m[5],
          dc: m[6],
          result: t(m[7] === 'success' ? 'combat.hack_success' : 'combat.hack_fail')
        }) || ''
      });
      continue;
    }

    m = RE.decoySpawn.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_decoy', { name: nameOf(units, m[1]) }) || '' });
      continue;
    }
    m = RE.decoyEnd.exec(raw);
    if (m) {
      out.push({ round, kind: 'status', text: t('combat.log_decoy_end') || '' });
      continue;
    }

    /* строка, которой переводчик не знает: показываем как есть — пустая
       дыра в журнале хуже технической строки */
    out.push({ round, text: t('combat.log_raw', { text: raw }) || raw });
  }

  if (attack) flush(list.length > 0 ? list[list.length - 1].round : 0, false);
  return groupRows(out);
}

/* ── доступность слота ──────────────────────────────────────────────────────
   Одно правило на кнопку панели: доступна или причина, почему нет. Причину
   видно во всплывающей подсказке, сама кнопка серая (CSS). */
export function slotReason(slot, state) {
  if (!slot || slot.kind === 'empty') return null;
  const view = state || {};
  if (slot.noWeapon) return { key: 'combat.reason_no_weapon', vars: {} };
  if (view.busy) return { key: 'combat.reason_busy', vars: {} };
  if (!view.canAct) return { key: 'combat.reason_not_turn', vars: {} };
  /* подъём павшего требует аптечку: её количество приходит в модели экрана
     (view.medkits), а не считается здесь — склад у отряда один, в движке */
  if (slot.needsMedkit && !(Number(view.medkits) > 0)) return { key: 'combat.reason_no_medkit', vars: {} };
  if (Number(slot.cooldown) > 0) return { key: 'combat.reason_cooldown', vars: { n: Number(slot.cooldown) } };
  if (slot.oncePerBattle && slot.usedOnce) return { key: 'combat.reason_once', vars: {} };
  if (slot.requiresStill && view.movedThisTurn) return { key: 'combat.reason_moved', vars: {} };
  if (Number(slot.ap) > Number(view.apLeft)) return { key: 'combat.reason_no_ap', vars: { n: Number(slot.ap) } };
  return null;
}

/* ── модель прогноза ────────────────────────────────────────────────────────
   Данные считает ядро (battle.forecast), здесь только подписи и формат. */
/* Метры и дальность в строке причины — одним знаком: 7.3 честнее 7 */
function metricOf(value) {
  const n = Number(value);
  return String(Math.round((Number.isFinite(n) ? n : 0) * 10) / 10);
}
/* допуск на сложение координат: цель ровно на границе дальности в дальности,
   а не «чуть за» из-за плавающей запятой */
const REACH_EPS = 1e-6;

/* Причина, почему удар не пройдёт, — одна строка над прогнозом. Ядро даёт
   canAttack (видимость с учётом правил); движок — расстояние до цели, дальность
   выбранного оружия и цену действия; здесь только выбор ключа словаря.
   Порядок: дальность → видимость → ОД: ближайшее к игроку действие сверху. */
export function forecastReason(data) {
  if (!data || data.ok === false || data.needsSelection) return null;
  const distance = Number(data.dist);
  const range = Number(data.range);
  if (Number.isFinite(distance) && Number.isFinite(range) && distance > range + REACH_EPS) {
    return { key: 'combat.forecast_out_of_range', vars: { n: metricOf(distance), m: metricOf(range) } };
  }
  if (data.canAttack === false) return { key: 'combat.forecast_no_los', vars: {} };
  const cost = Number(data.apCost);
  const left = Number(data.apLeft);
  if (Number.isFinite(cost) && Number.isFinite(left) && left + 1e-9 < cost) {
    return { key: 'combat.forecast_no_ap', vars: {} };
  }
  return null;
}

/* Прогноз и журнал показывают те же поправки, что применило ядро.
   У старых записей и выстрела без поправок дополнительные строки пусты. */
function attackModifiers(data) {
  const rows = [];
  if (data.rearAttack && Number.isFinite(data.rearMultiplier) && data.rearMultiplier !== 1) {
    rows.push({ label: t('combat.rear_attack'), value: '×' + data.rearMultiplier });
  }
  if (Number.isFinite(data.pointBlankMod) && data.pointBlankMod !== 0) {
    const sign = data.pointBlankMod < 0 ? '−' : '+';
    rows.push({ label: t('combat.point_blank'), value: sign + Math.abs(data.pointBlankMod) });
  }
  return rows;
}

function coverLabel(data) {
  const cover = data.cover || 'none';
  const hasParts = data.dcParts && typeof data.dcParts === 'object';
  const dcCover = hasParts ? Number(data.dcParts.cover) || 0 : null;
  const dcFlank = hasParts ? Number(data.dcParts.flank) || 0 : 0;
  const flanked = !!data.flanked;
  if (flanked && dcCover > 0) {
    return t('combat.cover_flanked_covered', {
      cover: t('combat.cover_' + cover) || cover,
      dc: dcCover,
      flank: Math.abs(dcFlank)
    }) || '';
  }
  if (flanked) {
    const n = Math.abs(dcFlank);
    if (n > 0) return t('combat.cover_flanked_open', { n }) || '';
    return t('combat.cover_flank') || '';
  }
  if ((cover === 'half' || cover === 'full') && dcCover > 0) {
    return t('combat.cover_side_' + cover, { n: dcCover }) || '';
  }
  if ((cover === 'half' || cover === 'full') && dcCover === 0) {
    return t('combat.cover_side_ignored', { cover: t('combat.cover_' + cover) || cover }) || '';
  }
  if (cover === 'half' || cover === 'full') {
    return t('combat.cover_' + cover) || '';
  }
  return t('combat.cover_none_open') || '';
}

export function forecastView(data) {
  if(data?.needsSelection)return {empty:false,needsSelection:true,name:labelOf(data.name),statuses:statusRows(data),modifiers:[],hp:data.hp,maxHp:data.maxHp,hit:null,damage:null,reason:null,cover:data.cover?(data.cover==='none'?t('combat.cover_none_open'):coverText(data.cover,false)):''};
  if (!data || data.ok === false) {
    const reason = data && data.error === 'no-weapon' ? 'combat.forecast_no_weapon' : 'combat.forecast_empty';
    return { empty: true, text: t(reason) || '' };
  }
  return {
    empty: false,
    name: labelOf(data.name),
    statuses: statusRows(data),
    modifiers: attackModifiers(data),
    hp: data.hp,
    maxHp: data.maxHp,
    hit: Math.round(Number(data.hitChance) || 0),
    damage: t('combat.damage_range', {
      min: Math.round(Number(data.damageMin) || 0),
      max: Math.round(Number(data.damageMax) || 0),
      avg: Math.round(Number(data.damageAvg) || 0)
    }) || '',
    cover: coverLabel(data),
    reason: forecastReason(data)
  };
}

/* ── очередь ходов: подписи наведения и карточки ───────────────────────────
   Данные строит движок (battleQueueView / battleQueueHover / battleQueueInfo),
   здесь только перевод ключей и формат. */
/* Укрытие одной строкой: фланг важнее укрытия, как в прогнозе */
export function coverText(cover, flanked) {
  if (flanked) return t('combat.cover_flank') || '';
  if (!cover) return '';
  return t('combat.cover_' + cover) || '';
}

/* Состояние юнита (лежит/мёртв) — ключ словаря из движка */
function stateText(data) {
  return data && data.state ? (t(data.state) || '') : '';
}

/* Краткая инфа наведения на юнита в очереди: имя, HP числом, состояние,
   укрытие/фланг. null — данных нет, подсказку не показывать. */
export function queueTipView(data) {
  if (!data || typeof data !== 'object') return null;
  const hp = Number.isFinite(Number(data.hp)) ? Math.max(0, Math.round(Number(data.hp))) : 0;
  const maxHp = Number.isFinite(Number(data.maxHp)) ? Math.max(0, Math.round(Number(data.maxHp))) : 0;
  return {
    name: labelOf(data.name) || String(data.id || ''),
    hp,
    maxHp,
    state: stateText(data),
    pose: data.pose ? (t('combat.pose_' + data.pose) || data.pose) : '',
    statuses: statusRows(data),
    cover: data.cover ? (t('combat.cover_' + data.cover) || data.cover) : '',
    flanked: data.flanked === true,
    observer: data.observerName || '',
    cellCover: data.cellCover === true
  };
}

/* Карточка своего юнита (ПКМ по очереди): имя, HP, состояние, укрытие/фланг */
export function unitCardView(data) {
  if (!data || typeof data !== 'object') return { empty: true, kind: 'unit' };
  return {
    empty: false,
    kind: 'unit',
    ...queueTipView(data),
    /* ПКМ-карточка также объясняет действие статуса. */
    statuses: statusRows(data, true),
    side: data.side==='neutral'?'neutral':data.side === 'party' ? 'party' : 'enemy',
    ap: Number.isFinite(data.ap) ? data.ap : null,
    apMax: Number.isFinite(data.apMax) ? data.apMax : null,
    initiative: Number.isFinite(data.initiative) ? data.initiative : null,
    abilities: Array.isArray(data.abilities) ? data.abilities.slice() : []
  };
}

// Read-only, complete inspection. All statistics are snapshots from the combat core.
export function inspectionHtml(data){
  const u=unitCardView(data),info=data?.inspection;
  if(u.empty||!info)return '';
  const row=(label,value)=>'<div class="b2d-inspect__row"><span>'+esc(label)+'</span><b>'+esc(value)+'</b></div>';
  const section=(label,body)=>'<section class="b2d-inspect__section"><h3>'+esc(label)+'</h3>'+body+'</section>';
  const itemName=id=>t('item.'+id+'.name')||id;
  const none=()=>'<p class="b2d-inspect__none">'+esc(t('combat.inspect_empty'))+'</p>';
  const detail=(label,text)=>'<div class="b2d-inspect__item"><b>'+esc(label)+'</b>'+(text?'<small>'+esc(text)+'</small>':'')+'</div>';
  const slots={body:'slot.body',layer:'slot.layer',head:'slot.head',implant:'slot.implant',belt:'slot.belt',accessory1:'slot.accessory1',accessory2:'slot.accessory2'};
  const gear=Object.entries(slots).filter(([k])=>info.gear?.[k]).map(([k,label])=>{
    const id=info.gear[k];
    return detail(t(label)+' · '+itemName(id),t('item.'+id+'.effect')||'');
  });
  if(info.armorId&&info.armorId!=='none'&&!info.gear?.body)gear.unshift(detail(t('slot.body')+' · '+labelOf(COMBAT.armors?.[info.armorId]?.name||info.armorId),''));
  const weapons=(info.weapons||[]).map(w=>{
    const damage=(w.dice||'')+(w.bonus?' '+(w.bonus>0?'+':'−')+Math.abs(w.bonus):'');
    const values=[damage?t('combat.inspect_damage')+' '+damage:'',t('combat.inspect_range')+' '+w.range+' '+t('combat.inspect_meter'),t('combat.inspect_weapon_accuracy')+' '+(w.accuracy>=0?'+':'')+w.accuracy,w.damageType?labelOf('combat.damage_type.'+w.damageType):''].filter(Boolean).join(' · ');
    return detail(t(w.reserve?'slot.arm_left':'slot.arm_right')+' · '+(w.name?labelOf(w.name):t('combat.inspect_natural')),values);
  });
  const sets=(info.sets||[]).map(set=>{
    const name=t('set.'+set.id+'.name')||set.id;
    const descriptions=(set.activeThresholds||[]).map(n=>detail(n+' / 6',t('set.'+set.id+'.t'+n)||'')).join('');
    return '<div class="b2d-inspect__set">'+detail(name+' · '+set.count+'/6',set.disabled?t('combat.inspect_set_disabled'):'')+descriptions+'</div>';
  });
  const attrs=['body','reflex','tech','perception','charisma','will'].map(id=>row(t('attr.'+id),Number(info.attrs?.[id]??0))).join('');
  const resist=Object.entries(info.resist||{}).map(([id,n])=>row(labelOf('combat.damage_type.'+id),(n>0?'+':'')+n+'%')).join('');
  const supplies=Object.entries(info.items||{}).map(([id,n])=>row(itemName(id),n+'×')).join('');
  const abilities=u.abilities.map(id=>{const cd=Number(info.cooldowns?.[id]||0);return row(abilityOf(id),cd>0?t('combat.inspect_cd')+' '+cd:t('combat.inspect_ready'));}).join('');
  const drone=info.drone?[(info.droneChassis?detail(DRONE_DATA.chassis?.[info.droneChassis]?.name||info.droneChassis,''):''),...(info.drone.ai||[]).map(id=>detail(DRONE_DATA.ai?.[id]?.name||id,'')),...(info.drone.skills||[]).map(id=>detail(DRONE_DATA.skills?.[id]?.name||id,''))].join(''):'';
  return '<header class="b2d-inspect__head"><div><small>'+esc(t('combat.inspect_title'))+'</small><h2>'+esc(u.name)+'</h2></div><button type="button" data-inspect-close="1" class="b2d-inspect__close" aria-label="'+esc(t('combat.inspect_close'))+'">×</button></header>'
   +'<div class="b2d-inspect__body">'
   +'<div class="b2d-inspect__vitals">'+row(t('combat.forecast_hp'),u.hp+' / '+u.maxHp)+row(t('combat.card_ap'),u.ap===null?'—':u.ap+' / '+u.apMax)+row(t('combat.card_initiative'),u.initiative??'—')+(info.level!=null?row(t('inv.level'),info.level):'')+row(t('combat.inspect_defense'),info.defense)+row(t('combat.inspect_dr'),info.dr)+row(t('combat.inspect_class'),t('combat.inspect_class_'+(info.targetClass||'unknown'))||info.targetClass||'—')+'</div>'
   +(u.state?'<p class="b2d-inspect__state">'+esc(u.state)+'</p>':'')
   +(u.cover?row(t('combat.forecast_cover'),u.cover):'')+(u.pose?row(t('combat.inspect_pose'),u.pose):'')
   +section(t('combat.inspect_attrs'),attrs)+section(t('combat.inspect_resist'),resist)
   +section(t('combat.inspect_statuses'),u.statuses.length?u.statuses.map(v=>detail(v,'')).join(''):none())
   +section(t('combat.inspect_weapons'),weapons.join('')||none())
   +section(t('combat.inspect_gear'),gear.join('')||none())
   +(sets.length?section(t('combat.inspect_sets'),sets.join('')):'')
   +(drone?section(t('slot.drone'),drone):'')
   +(supplies?section(t('combat.inspect_items'),supplies):'')
   +section(t('combat.card_abilities'),abilities||none())+'</div>';
}

/* Координаты в CSS-пикселях. При скученности пробуем соседнюю строку
   над бойцом. Если и она занята, здоровье остаётся доступно в очереди. */
export function battleLessonPosition(vw, vh, w, h, obstacles) {
  const gap = Math.min(16, Math.max(0, (vw - w) / 2));
  const low = Math.max(0, vh - h - 150);
  let best, score = Infinity;
  for (const top of [Math.min(vh * .21, low), low]) {
    for (const left of [gap, vw - w - gap]) {
      const area = obstacles.reduce((sum, r) => sum +
        Math.max(0, Math.min(left + w, r.right) - Math.max(left, r.left)) *
        Math.max(0, Math.min(top + h, r.bottom) - Math.max(top, r.top)), 0);
      if (area < score) { best = {left, top}; score = area; }
    }
  }
  return best;
}

export function hpAnchor(x, y, obstacles, height = 26, halfWidth = 32) {
  const step = height + 2;
  for (const bottom of [y, y - step, y + step]) {
    const box = { left: x - halfWidth, right: x + halfWidth, top: bottom - height, bottom };
    if (box.top < 0 || obstacles.some(o => box.left < o.right && box.right > o.left &&
      box.top < o.bottom && box.bottom > o.top)) continue;
    return box;
  }
  return null;
}

/* ── экран ────────────────────────────────────────────────────────────────── */
export function mountCombat(host, ctx = {}) {
  const root = el('div', 'b2d');
  root.id = 'combat2d';
  root.hidden = true;

  /* очередь ходов */
  const top = el('div', 'b2d-top');
  const roundBadge = el('div', 'b2d-round');
  top.appendChild(roundBadge);
  const queue = el('div', 'b2d-queue');
  queue.setAttribute('role','group');
  queue.setAttribute('aria-labelledby','b2dRound');
  roundBadge.id='b2dRound';
  top.appendChild(queue);
  const speedBtn = el('button', 'b2d-speed');
  speedBtn.type = 'button';
  function renderEnemyRate(n = view?.enemyRate) {
    const mode = [0, 1, 2, 3].includes(n) ? n : 1;
    const modeNames = { 1: '×1', 2: '×2', 3: '×3', 0: t('combat.enemy_rate_skip') || 'Skip' };
    const modeName = modeNames[mode] || '×1';
    speedBtn.textContent = modeName;
    speedBtn.title = modeName + ' · ' + t('combat.enemy_rate_hint');
    speedBtn.setAttribute('aria-label', t('combat.enemy_rate_hint') + ' — ' + modeName);
    speedBtn.disabled = !!view?.arrivalDeploying || !!view?.idle
      || !(view?.battle || typeof view?.toggleEnemyRate === 'function');
    speedBtn.setAttribute('aria-pressed', mode === 0 ? 'true' : 'false');
  }
  speedBtn.addEventListener('click', () => {
    if (speedBtn.disabled) return;
    // refreshBattle передаёт функцию переключения, а не объект ядра.
    if (typeof view?.toggleEnemyRate === 'function') {
      const mode = view.toggleEnemyRate();
      if (Number.isFinite(mode)) renderEnemyRate(mode);
      return;
    }
    const currentMode = [0, 1, 2, 3].includes(view?.enemyRate) ? view.enemyRate : 1;
    const nextMode = currentMode >= 3 ? 0 : currentMode + 1;
    ctx.api()?.setParam('fastEnemyMode', nextMode);
    renderEnemyRate(nextMode);
  });
  top.appendChild(speedBtn);
  /* ASTRA-03. Сравнение в одном бою, без смены игрового состояния. */
  const requested = new URLSearchParams(globalThis.location?.search).get('astra03');
  let layout = requested === 'a' || requested === 'b' ? requested : null;
  if (layout) {
    const toggle = el('button', 'b2d-layout');
    toggle.type = 'button';
    const label = () => {
      const a = t('combat.layout_a'), b = t('combat.layout_b');
      toggle.textContent = layout === 'a' ? a : b;
      toggle.title = t('combat.layout_switch', { current: toggle.textContent, next: layout === 'a' ? b : a });
      toggle.setAttribute('aria-label', toggle.title);
    };
    label();
    toggle.addEventListener('click', () => {
      if (!root.dataset.astra03) return;
      layout = layout === 'a' ? 'b' : 'a';
      root.dataset.astra03 = layout;
      label();
      queue.querySelector('.is-current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    top.appendChild(toggle);
  }
  root.appendChild(top);
  /* сюрприз первого раунда: кто-то пропускает ход — это видно сразу */
  const surpriseBanner = el('div', 'b2d-surprise');
  surpriseBanner.hidden = true;
  root.appendChild(surpriseBanner);

  /* журнал боя */
  const logBox = el('details', 'b2d-log');
  logBox.appendChild(el('summary', 'b2d-log__head', t('combat.log_title') || ''));
  const logFilters = el('div', 'b2d-log__filters');
  logBox.appendChild(logFilters);
  const logList = el('div', 'b2d-log__list');
  logBox.appendChild(logList);
  logBox.addEventListener('toggle', () => { if (logBox.open) logList.scrollTop = logList.scrollHeight; });
  root.appendChild(logBox);

  /* фильтр журнала: одна строка состояния, кнопки перерисовывает renderLog */
  let logFilter = 'all';
  for (const [id, key] of [
    ['all', 'combat.filter_all'], ['attack', 'combat.filter_attack'],
    ['status', 'combat.filter_status'], ['move', 'combat.filter_move'],
    ['bark', 'combat.filter_bark']
  ]) {
    const button = el('button', 'b2d-log__filter', t(key) || id);
    button.type = 'button';
    button.dataset.filter = id;
    button.setAttribute('aria-pressed',String(id === logFilter));
    button.addEventListener('click', () => { logFilter = id; renderLog(); });
    logFilters.appendChild(button);
  }

  /* подсказка к строке журнала: одна на все строки */
  const logTip = el('div', 'b2d-tip');
  logTip.hidden = true;
  root.appendChild(logTip);

  /* прогноз по наведению */
  const forecast = el('div', 'b2d-forecast');
  forecast.hidden = true;
  root.appendChild(forecast);
  const inspection=el('aside','b2d-inspect');
  inspection.hidden=true;
  inspection.setAttribute('role','dialog');
  inspection.setAttribute('aria-label',t('combat.inspect_title'));
  root.appendChild(inspection);
  inspection.addEventListener('click',ev=>{if(ev.target.closest?.('[data-inspect-close]'))closeInspection();});
  inspection.addEventListener('contextmenu',ev=>ev.preventDefault());


  /* цена хода под курсором: «ход = 4.3 ОД» */
  const cellTip = el('div', 'b2d-celltip');
  cellTip.hidden = true;
  root.appendChild(cellTip);

  /* краткая подсказка очереди ходов (наведение на юнита) */
  const qtip = el('div', 'b2d-qtip');
  qtip.hidden = true;
  root.appendChild(qtip);

  /* подсказка слота способности (наведение на кнопку панели) */
  const slotTip = el('div', 'b2d-qtip b2d-qtip--slot');
  slotTip.hidden = true;
  slotTip.setAttribute('role','tooltip');
  root.appendChild(slotTip);

  /* слой полосок и чисел HP над юнитами: мышь не ловит, лежит под числами
     урона (z-index в combat.css) */
  const hpLayer = el('div', 'b2d-hpnums');
  root.appendChild(hpLayer);

  /* слой всплывающих чисел урона над юнитами: мышь не ловит */
  const dmgLayer = el('div', 'b2d-dmg');
  root.appendChild(dmgLayer);

  /* лента реплик боя: последние барки, не перекрывает панель действий */
  const barkFeed = el('div', 'b2d-barks');
  root.appendChild(barkFeed);

  /* панель способностей */
  const bar = el('div', 'b2d-bar');
  const actor = el('div', 'b2d-actor');
  bar.appendChild(actor);
  /* сколько рядов слотов показано и с какого ряда начинается показ:
     «+» добавляет ряд, стрелки листают (renderRowNav) */
  let barRows = 1;
  let barPage = 0;
  const slots = el('div', 'b2d-slots');
  bar.appendChild(slots);
  const phase = el('span', 'b2d-deploy-phase', t('combat.arrival_deploying_phase'));
  const commandNotice = el('div','b2d-command-notice');
  commandNotice.id = 'b2dCommandNotice';
  commandNotice.setAttribute('role','status');
  commandNotice.setAttribute('aria-atomic','true');
  const rowNav = el('div', 'b2d-rows');
  bar.appendChild(rowNav);
  /* порядок слотов вне боя: одна микрокнопка-карандаш и сброс только в режиме */
  const orderTools = el('div', 'b2d-order-tools');
  orderTools.hidden = true;
  const editOrderBtn = el('button', 'b2d-slot-edit');
  editOrderBtn.type = 'button';
  editOrderBtn.setAttribute('aria-pressed', 'false');
  const resetOrderBtn = el('button', 'b2d-order-reset', '↺');
  resetOrderBtn.type = 'button';
  resetOrderBtn.hidden = true;
  orderTools.appendChild(editOrderBtn);
  orderTools.appendChild(resetOrderBtn);
  bar.appendChild(orderTools);
  const side = el('div', 'b2d-side');
  const pips = el('div', 'b2d-pips');
  side.appendChild(pips);
  const apLock = el('div','b2d-ap-lock',t('cond.unavailable'));
  apLock.setAttribute('aria-describedby',commandNotice.id);
  apLock.hidden = true;
  side.appendChild(apLock);
  const endBtn = el('button', 'b2d-end');
  endBtn.type = 'button';
  endBtn.appendChild(el('span', 'b2d-end__t', t('combat.end_turn') || ''));
  endBtn.appendChild(el('span', 'b2d-end__k', t('combat.space_key')));
  endBtn.addEventListener('click', () => { if (!endBtn.disabled) ctx.onEndTurn?.(); });
  const delayBtn = el('button', 'b2d-flee b2d-delay');
  delayBtn.type = 'button';
  delayBtn.textContent = t('combat.delay_turn');
  delayBtn.title = t('combat.delay_hint');
  delayBtn.addEventListener('click', () => { if (!delayBtn.disabled) ctx.onDelayTurn?.(); });
  /* побег: доступен, когда отряд действительно оторвался от врагов */
  const fleeBtn = el('button', 'b2d-flee');
  fleeBtn.type = 'button';
  fleeBtn.appendChild(el('span', 'b2d-flee__t', t('combat.flee') || ''));
  fleeBtn.addEventListener('click', () => { if (!fleeBtn.disabled) ctx.onFlee?.(); });
  side.appendChild(fleeBtn);
  side.appendChild(delayBtn);
  side.appendChild(endBtn);
  bar.appendChild(side);
  root.appendChild(bar);

  /* подсказка внизу */
  const hint = el('div', 'b2d-hint');
  hint.hidden = true;
  root.appendChild(hint);

  /* итог боя */
  const result = el('div', 'b2d-result');
  result.hidden = true;
  const resCard = el('div', 'b2d-result__card');
  const resTitle = el('div', 'b2d-result__title');
  const resBody = el('div', 'b2d-result__body');
  const resFoot = el('div', 'b2d-result__foot');
  const resMain = el('button', 'btn btn--primary');
  resMain.type = 'button';
  const resAlt = el('button', 'btn');
  resAlt.type = 'button';
  resFoot.appendChild(resMain);
  resFoot.appendChild(resAlt);
  resCard.appendChild(resTitle);
  resCard.appendChild(resBody);
  resCard.appendChild(resFoot);
  result.appendChild(resCard);
  root.appendChild(result);

  host.appendChild(root);

  let open = false;
  let view = null;
  // Рамка сохраняется до закрытия этого боя, даже если первым ходит враг.
  let arrivalFrame = false;
  let logSig = '';
  let resultKind = null;
  /* порядок слотов: режим живёт только вне боя; выбранный источник — стабильный ключ */
  let editingOrder = false;
  let orderSourceKey = null;
  let orderOwner = '';
  let dragTargetKey=null,dragPageTimer=null,dragPageDirection=null;
  const dragKeyAt=node=>node?.closest?.('.b2d-slot__btn[data-order-key]')?.getAttribute('data-order-key')||null;
  const pointNode=e=>document.elementFromPoint?.(e.clientX,e.clientY)||null;
  const stopDragPage=()=>{if(dragPageTimer!==null)clearTimeout(dragPageTimer);dragPageTimer=null;dragPageDirection=null;};
  function paintDrag(){
    for(const b of slots.querySelectorAll('.b2d-slot__btn')){
      const key=b.getAttribute?.('data-order-key');
      b.classList.toggle('is-drag-source',drag.reordering&&key===drag.source);
      b.classList.toggle('is-drag-target',drag.reordering&&key===dragTargetKey&&key!==drag.source);
    }
  }
  function updateDragHover(g,e){
    const node=pointNode(e),b=node?.closest?.('.b2d-rows__btn[data-order-page]');
    const dir=b&&!b.disabled?Number(b.dataset.orderPage):0;
    if(dir&&dir!==dragPageDirection){
      stopDragPage();dragPageDirection=dir;
      dragPageTimer=setTimeout(()=>{
        dragPageTimer=null;
        if(!drag.active||!canEditOrder())return;
        const pages=Math.max(1,Math.ceil((view?.slots?.length||0)/SLOT_COUNT));const max=Math.max(0,pages-Math.min(barRows,pages));
        barPage=Math.max(0,Math.min(max,barPage+dir));dragTargetKey=null;renderSlots();
      },450);
    }else if(!dir)stopDragPage();
    const key=dragKeyAt(node);
    dragTargetKey=key&&key!==g.key&&view?.slots?.some(slot=>slotIdentity(slot)===key)?key:null;
    paintDrag();
  }
  const drag=createSkillbarDrag({
    canStart:()=>canEditOrder(),canReorder:()=>editingOrder,owner:()=>view?.slotOwner||'',
    canDrop:(from,to)=>[from,to].every(key=>view?.slots?.some(slot=>slotIdentity(slot)===key)),
    onStart:g=>{
      orderSourceKey=null;dragTargetKey=null;
      if(g.reorderAllowed)root.classList.add('is-slot-dragging');hideSlotTip();
      try{slots.setPointerCapture?.(g.pointerId);}catch{}
      paintDrag();
    },
    onHover:updateDragHover,
    onDrop:(from,to)=>{ctx.onOrderMove?.(from,to);},
    onEnd:(g)=>{
      stopDragPage();dragTargetKey=null;
      root.classList.remove('is-slot-dragging');paintDrag();
      try{if(slots.hasPointerCapture?.(g.pointerId))slots.releasePointerCapture(g.pointerId);}catch{}
    }
  });
  const consumePointer=e=>{e.preventDefault?.();e.stopPropagation?.();};
  slots.addEventListener('pointerdown',e=>{drag.press(e,dragKeyAt(e.target));});
  slots.addEventListener('lostpointercapture',e=>{drag.cancel(e.pointerId);});
  // Window capture keeps a release outside the bar from reaching the game
  // canvas. A normal below-threshold click retains the existing action.
  const eventWindow=globalThis.window;
  eventWindow?.addEventListener?.('pointerdown',()=>drag.clearClick(),true);
  eventWindow?.addEventListener?.('pointermove',e=>{if(drag.move(e))consumePointer(e);},true);
  eventWindow?.addEventListener?.('pointerup',e=>{if(drag.release(e,dragKeyAt(pointNode(e))))consumePointer(e);},true);
  eventWindow?.addEventListener?.('pointercancel',e=>{if(drag.cancel(e.pointerId))consumePointer(e);},true);
  eventWindow?.addEventListener?.('blur',()=>drag.cancel());
  eventWindow?.addEventListener?.('click',e=>{if(drag.consumeClick(e)){consumePointer(e);e.stopImmediatePropagation?.();}},true);
  eventWindow?.addEventListener?.('keydown',e=>{if(e.key==='Escape'&&drag.pending){const wasActive=drag.cancel();if(wasActive){consumePointer(e);e.stopImmediatePropagation?.();}}},true);

  /* очередь: юнит под курсором и точка курсора для краткой подсказки */
  let queueHoverId = null;
  let queueHoverX = 0;
  let queueHoverY = 0;
  /* юнит, чья полная карточка открыта ПКМ: пока курсор на нём, подсказку
     поверх карточки не лепим; перешли на другого — карточка гаснет */
  let inspectionId = null;
  /* слот под курсором для подсказки способности: индекс в view.slots */
  let slotHoverIdx = -1;
  let pointerPrice = null;
  function previewPrice(source, spend) {
    if (!tactical || !view?.canAct || view.busy || editingOrder) return;
    if (spend == null && pointerPrice?.source !== source) return;
    const old = pointerPrice?.spend;
    pointerPrice = spend == null ? null : { source, spend };
    if (old !== pointerPrice?.spend) renderPips();
  }
  let activeId = null;
  let targetId = null;
  // Единая метка для прогноза, рамки на поле и хронологии. Если
  // несколько охранников носят одно имя, подбирать цель по нему нельзя.
  function markTarget(id) {
    if (id === targetId) return;
    targetId = id;
    for (const button of queue.children)
      button.classList.toggle('is-target', button.dataset.id === id);
  }
  function forecastTarget(data) {
    const list = view?.queue || [];
    const id = data.targetId ?? data.unitId ?? data.id ?? data.target?.id ?? data.target;
    if (id != null && list.some(u=>u.id === id)) return id;
    const matches = data.name ? list.filter(u=>u.name === data.name) : [];
    return matches.length === 1 ? matches[0].id : null;
  }
  let tactical = false;
  /* полоски HP: id юнита → { root, num, fill, cls, text, width } — DOM-узлы
     переиспользуются между кадрами (setUnitHp), а не пересоздаются */
  const hpNodes = new Map();
  /* Измеряем панели при смене раскладки, а не на каждом кадре камеры. */
  let panelRects = [];
  const panels = [top, logBox, bar, hint, ...document.querySelectorAll(
    '#minimapWrap, .h2d__id, .h2d__btns')];
  if (layout) panels.push(forecast, inspection);
  const panelObserver = new ResizeObserver(() => {
    const rects = panels.map(node => node.getBoundingClientRect());
    panelRects = rects.filter(r => r.width && r.height);
    const height = (bar.offsetHeight || 100) + 'px';
    root.style.setProperty('--battle-bar-height', height);
    if (!root.hidden) document.body.style?.setProperty('--r7-bar-h',height);
    if (layout && root.dataset.astra03) {
      root.style.setProperty('--astra-bar-height', rects[panels.indexOf(bar)].height + 'px');
    }
  });
  for (const node of [root, ...panels]) panelObserver.observe(node);

  /* ── очередь ходов ── */
  function renderQueue() {
    const list = view && Array.isArray(view.queue) ? view.queue : [];
    const active = list.find(u => u.current);
    actor.hidden = !active;
    activeId = active?.id ?? null;
    actor.classList.toggle('is-enemy', active?.side === 'enemy');
    actor.classList.toggle('is-neutral',active?.side==='neutral');
    top.classList.toggle('is-hostile', active?.side === 'enemy');
    if (active) {
      const hp = Math.max(0, active.hp);
      const pct = Math.min(100, 100 * hp / Math.max(1, active.maxHp));
      actor.innerHTML = faceMarkup(active, tactical)
        + '<div class="b2d-actor__data"><strong>' + esc(active.name) + '</strong>'
        + '<span class="b2d-q__hp"><i style="width:' + pct + '%"></i></span>'
        + '<span>' + esc(t('combat.forecast_hp')) + ' ' + esc(hp) + ' / ' + esc(active.maxHp) + '</span></div>';
    }
    queue.innerHTML = list.map((u) => {
      const cls = 'b2d-q' + (u.side==='neutral'?' is-neutral':u.side === 'party' ? ' is-hero' : ' is-enemy')
        + (tactical && u.id === targetId ? ' is-target' : '')
        + (u.current ? ' is-current' : '') + (u.dead || u.downed ? ' is-down' : '');
      const hp = Number.isFinite(u.maxHp) && u.maxHp > 0
        ? Math.max(0, Math.min(1, (Number(u.hp) || 0) / u.maxHp)) : 0;
      return '<button type="button" class="' + cls + '" data-id="' + esc(u.id || '')
        + '" aria-current="' + (u.current ? 'true' : 'false') + '" aria-label="'
        + esc(u.name) + ' ' + esc(u.hp) + ' / ' + esc(u.maxHp) + '">'
        + faceMarkup(u, tactical)
        + '<span class="b2d-q__info"><span>' + esc(u.name) + '</span><b>' + esc(u.hp) + '</b></span>'
        + (u.statuses?.length ? '<span class="b2d-q__effects">' + u.statuses.length + '</span>' : '')
        + '<span class="b2d-q__hp"><i style="width:' + Math.round(hp * 100) + '%"></i></span>'
        + '</button>';
    }).join('');
    if (active && queue.dataset.active !== active.id) {
      queue.dataset.active = active.id;
      queue.querySelector('.is-current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    const surprise = view && view.surprise && (view.round || 1) <= 1 ? view.surprise : null;
    surpriseBanner.hidden = !surprise;
    if (surprise) {
      surpriseBanner.textContent = surprise === 'party'
        ? (t('combat.surprise_party') || '')
        : (t('combat.surprise_enemy') || '');
    }
    const hostile = tactical && active ? active.side === 'enemy' : view?.busy;
    const title = active?.side==='neutral'?t('combat.civilian_turn'):hostile ? t('combat.turn_enemy') : t('combat.turn_of');
    roundBadge.innerHTML = '<span class="b2d-round__r">' + esc(t('combat.round', { n: view ? view.round : 1 }) || '')
      + '</span><span class="b2d-round__t">' + esc(title || '') + '</span>'
      + (view && view.currentName ? '<span class="b2d-round__n">' + esc(view.currentName) + '</span>' : '');
    /* перерисовка не гасит подсказку: если курсор всё ещё на юните, данные
       обновляются (HP, состояние) */
    renderQueueTip();
  }

  /* ── очередь: клик, наведение, карточка ──────────────────────────────────
     Клик — то же действие, что клик по юниту на поле (решает движок);
     наведение — краткая подсказка; ПКМ — полная карточка тем же setForecast,
     что и прогноз по врагу на поле. */
  function queueNodeOf(ev) {
    const node = ev.target && ev.target.closest ? ev.target.closest('.b2d-q') : null;
    return node && queue.contains(node) ? node : null;
  }

  function hideQueueTip() {
    const was = queueHoverId;
    queueHoverId = null;
    qtip.hidden = true;
    /* ушли с портрета — снять подсветку юнита (как при наведении на модель) */
    if (was) ctx.onQueueHover?.(null);
  }

  /* краткая подсказка наведения: данные строит движок (onQueueHover) */
  function renderQueueTip() {
    if (!open || !queueHoverId) { qtip.hidden = true; return; }
    const info = ctx.onQueueHover ? ctx.onQueueHover(queueHoverId) : null;
    const infoView = queueTipView(info);
    if (!infoView) { qtip.hidden = true; return; }
    qtip.innerHTML = '<div class="b2d-qt__name">' + esc(infoView.name) + '</div>'
      + '<div class="b2d-qt__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
      + esc(String(infoView.hp)) + ' / ' + esc(String(infoView.maxHp)) + '</b></div>'
      + (infoView.state ? '<div class="b2d-qt__state">' + esc(infoView.state) + '</div>' : '')
      + statusMarkup(infoView)
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.forecast_cover') || '')
        + '</span><b>' + esc(infoView.cover || (t('combat.no') || '—')) + '</b></div>'
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.flank') || '')
        + '</span><b>' + esc(infoView.flanked ? (t('combat.yes') || 'да') : (t('combat.no') || 'нет'))
        + '</b></div>'
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.cover_cell') || '')
        + '</span><b>' + esc(infoView.cellCover ? (t('combat.yes') || 'да') : (t('combat.no') || 'нет'))
        + '</b></div>'
      + (infoView.observer ? '<div class="b2d-qt__row"><span>' + esc(t('combat.observer') || '')
        + '</span><b>' + esc(infoView.observer) + '</b></div>' : '');
    qtip.hidden = false;
    const w = qtip.offsetWidth || 150;
    const h = qtip.offsetHeight || 54;
    const edge = layout === 'b' ? top.getBoundingClientRect() : null;
    const x = edge && edge.height > edge.width ? edge.right : queueHoverX;
    qtip.style.left = Math.max(TIP_GAP, Math.min(x + TIP_GAP, window.innerWidth - w - TIP_GAP)) + 'px';
    qtip.style.top = Math.max(TIP_GAP, Math.min(queueHoverY + TIP_GAP, window.innerHeight - h - TIP_GAP)) + 'px';
  }

  queue.addEventListener('mousemove', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) { hideQueueTip(); return; }
    const id = node.getAttribute('data-id') || null;
    if (inspectionId) { queueHoverId = null; qtip.hidden = true; return; }
    queueHoverId = id;
    queueHoverX = ev.clientX;
    queueHoverY = ev.clientY;
    renderQueueTip();
  });
  queue.addEventListener('mouseleave', hideQueueTip);
  queue.addEventListener('click', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) return;
    hideQueueTip();
    ctx.onQueueClick?.(node.getAttribute('data-id') || '');
  });
  queue.addEventListener('contextmenu', (ev) => {
    const node = queueNodeOf(ev);
    if (!node) return;
    ev.preventDefault();
    hideQueueTip();
    const id = node.getAttribute('data-id') || '';
    openInspection(id);
  });

  /* ── панель способностей ── */
  function canEditOrder() {
    return !!(open&&view&&view.slotOwner&&!view.busy&&!view.arrivalDeploying&&(view.idle||view.canAct));
  }

  function orderButtonsLabel() {
    const editing = editingOrder && canEditOrder();
    const editText=t(editing?'combat.skillbar_lock':'combat.skillbar_unlock')||'';
    editOrderBtn.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="'+(editing?'M8 10V7a4 4 0 0 1 8 0v1':'M8 10V7a4 4 0 0 1 8 0v3')+' M12 14v2"/></svg>';
    editOrderBtn.title=editText;
    editOrderBtn.setAttribute('aria-label',editText);
    editOrderBtn.setAttribute('aria-pressed',editing?'true':'false');
    const resetText = t('combat.skillbar_reset') || '';
    resetOrderBtn.title = resetText;
    resetOrderBtn.setAttribute('aria-label', resetText);
    resetOrderBtn.hidden = !editing;
  }

  function pickOrderSlot(key) {
    if (!canEditOrder() || !editingOrder || !key || drag.active) return;
    if (!orderSourceKey) {
      orderSourceKey = key;
      renderSlots();
      return;
    }
    if (orderSourceKey === key) {
      orderSourceKey = null;
      renderSlots();
      return;
    }
    const fromKey = orderSourceKey;
    orderSourceKey = null;
    ctx.onOrderMove?.(fromKey, key);
    renderSlots();
  }

  editOrderBtn.addEventListener('click', () => {
    if (!canEditOrder() || drag.active) return;
    editingOrder = !editingOrder;
    orderSourceKey = null;
    ctx.onOrderEdit?.(editingOrder);
    syncMode();
    render();
  });

  resetOrderBtn.addEventListener('click', () => {
    if (!canEditOrder()) return;
    orderSourceKey = null;
    ctx.onOrderReset?.();
    render();
  });

  /* состояние, из которого slotReason решает, доступна ли кнопка */
  function slotStateNow() {
    return { busy: !!(view && view.busy), canAct: !!(view && view.canAct), apLeft: view ? view.apLeft : 0, movedThisTurn: !!(view && view.movedThisTurn), medkits: view ? view.medkits : 0 };
  }

  function renderRowNav(pages, rows, maxPage) {
    rowNav.innerHTML = '';
    if (pages <= 1) return;
    const prev = el('button', 'b2d-rows__btn', '‹');
    prev.type = 'button';prev.dataset.orderPage='-1';
    prev.disabled = barPage <= 0;
    prev.title = t('combat.row_prev') || '';
    prev.addEventListener('click', () => { barPage = Math.max(0, barPage - 1); renderSlots(); });
    const next = el('button', 'b2d-rows__btn', '›');
    next.type = 'button';next.dataset.orderPage='1';
    next.disabled = barPage >= maxPage;
    next.title = t('combat.row_next') || '';
    next.addEventListener('click', () => { barPage = Math.min(maxPage, barPage + 1); renderSlots(); });
    const plus = el('button', 'b2d-rows__btn', '+');
    plus.type = 'button';
    plus.title = t('combat.row_add') || '';
    plus.addEventListener('click', () => {
      barRows = rows >= pages ? 1 : rows + 1;
      barPage = Math.min(barPage, Math.max(0, pages - barRows));
      renderSlots();
    });
    rowNav.append(prev, next, plus);
  }

  function renderSlots(waiting = false) {
    const list = view && Array.isArray(view.slots) ? view.slots : [];
    const state = slotStateNow();
    const editing = editingOrder && canEditOrder();
    if (!editing) orderSourceKey = null;
    orderButtonsLabel();
    root.classList.toggle('is-order-edit', editing);
    orderTools.hidden = !canEditOrder();
    /* ряды: «+» показывает ещё один ряд, стрелки листают. SLOT_COUNT слотов
       в ряду, страница = rows × SLOT_COUNT */
    const pages = Math.max(1, Math.ceil(Math.max(list.length, 1) / SLOT_COUNT));
    const rows = Math.min(Math.max(1, barRows), pages);
    const maxPage = Math.max(0, pages - rows);
    barPage = Math.min(Math.max(0, barPage), maxPage);
    const start = barPage * SLOT_COUNT;
    const stop = Math.min(start + rows * SLOT_COUNT, arrivalFrame ? list.length : Math.max(list.length, SLOT_COUNT));
    if (slotHoverIdx < start || slotHoverIdx >= stop || !list[slotHoverIdx]) slotHoverIdx = -1;
    bar.classList.toggle('is-observing', tactical && !arrivalFrame && !list.length && !view.canAct);
    if (tactical) slots.style.setProperty('--columns', String(Math.min(SLOT_COUNT, Math.max(1, list.length))));
    else slots.style.removeProperty('--columns');
    if (view.idle) slots.style.setProperty('--peace-count',String(Math.max(1,Math.min(SLOT_COUNT,list.length))));
    else slots.style.removeProperty('--peace-count');
    if (waiting) showCommandNotice(view.hint || t('combat.wait'));
    else slots.innerHTML = '';
    for (let i = start; i < stop; i += 1) {
      const slot = list[i] || { kind: 'empty' };
      const orderKey = slotIdentity(slot);
      const isOrderSource = editing && orderKey !== null && orderKey === orderSourceKey;
      const cell = el('div', 'b2d-slot' + (slot.kind === 'empty' ? ' is-empty' : '')
        + (editing ? ' is-order-edit' : '') + (isOrderSource ? ' is-order-source' : ''));
      /* горячие клавиши только до 9: дальше слот доступен кликом */
      const hotkey = i + HOTKEY_FIRST;
      cell.appendChild(el('span', 'b2d-slot__key', hotkey <= 9 ? String(hotkey) : ''));
      if (slot.kind !== 'empty') {
        const reason = slotReason(slot, state);
        const b = el('button', 'b2d-slot__btn' + (slot.selected ? ' is-selected' : '')
          + (reason ? ' is-off' : '') + (slot.peaceBlocked ? ' is-peace-unavailable' : '') + (editing ? ' is-order-edit' : '')
          + (isOrderSource ? ' is-order-source' : ''));
        b.type = 'button';
        b.setAttribute('aria-disabled', editing ? 'false' : (reason ? 'true' : 'false'));
        if (tactical || view.idle) {
          b.dataset.kind = slot.kind;
          b.setAttribute('aria-pressed', slot.selected ? 'true' : 'false');
          if (reason || slot.peaceBlocked) b.setAttribute('aria-description', [reason&&t(reason.key,reason.vars),slot.peaceBlocked&&t('combat.reason_battle_only')].filter(Boolean).join(' · '));
        }
        /* индекс слота: по нему подсказка наведения находит его в view.slots */
        b.setAttribute('data-slot', String(i));
        if (orderKey !== null) b.setAttribute('data-order-key', orderKey);
        const label = slotLabel(slot) || slot.id || '';
        const glyph = slotGlyph(slot, actionIcon(slot));
        if (glyph) b.appendChild(glyph);
        b.setAttribute('aria-label', view.idle ? label : label + ', ' + (slot.ap ?? 0) + ' ' + t('combat.ap'));
        if (editing && orderKey !== null) {
          b.classList.add('is-draggable');
          b.appendChild(el('span','b2d-slot__grip'));
        }
        if (editing) {
          b.setAttribute('aria-pressed', isOrderSource ? 'true' : 'false');
        }
        const short = !tactical || slot.kind === 'attack' ? labelOf(slot.vars?.name) : '';
        b.appendChild(el('span', 'b2d-slot__name', short || label));
        if (!view.idle) {
          const ap = el('span', 'b2d-slot__ap');
          ap.appendChild(el('b', null, String(slot.ap ?? 0)));
          ap.appendChild(el('span', null, t('combat.ap') || ''));
          b.appendChild(ap);
        }
        if (Number(slot.cooldown) > 0) {
          b.appendChild(el('span', 'b2d-slot__cd', String(slot.cooldown)));
        }
        if (editing) {
          b.addEventListener('click', e => { if (!drag.active&&!drag.consumeClick(e)&&orderKey !== null&&!(e?.pointerType==='mouse'&&e.detail>0)) pickOrderSlot(orderKey); });
        } else if (!reason) {
          const ownerAtRender=view.slotOwner||'',idleAtRender=!!view.idle;
          b.addEventListener('click', e => {
            if(editingOrder||drag.active||drag.consumeClick(e)||!open||!!view?.idle!==idleAtRender||
              (view?.slotOwner||'')!==ownerAtRender||slotIdentity(view?.slots?.[i])!==orderKey)return;
            ctx.onSlot?.(i);
          });
        }
        cell.appendChild(b);
      }
      slots.appendChild(cell);
    }
    renderRowNav(pages, rows, maxPage);
    paintDrag();
    renderPips();
    endBtn.disabled = editing || !(view && view.canAct) || !!(view && view.busy);
    delayBtn.disabled = editing || !(view && view.canDelay) || !!view?.busy;
    fleeBtn.disabled = editing || !(view && view.canFlee) || !!(view && view.busy);
    renderEnemyRate();
    /* перерисовка не гасит подсказку: если курсор на кнопке, её содержимое
       обновляется вместе с панелью */
    renderSlotTip();
  }

  function renderPips() {
    if (view?.arrivalDeploying||view?.idle) {
      pips.hidden=true;pips.innerHTML='';pips.title='';
      for(const attr of ['role','aria-label','aria-valuemin','aria-valuemax','aria-valuenow','aria-valuetext'])pips.removeAttribute?.(attr);
      return;
    }
    const total = Math.max(0, Number(view ? view.apMax : 0) || 0);
    const left = Math.max(0, Number(view ? view.apLeft : 0) || 0);
    let html = '';
    if (tactical) {
      const slot = editingOrder ? null : (view.slots?.[slotHoverIdx] || view.slots?.find(s => s?.selected));
      const cost = slot && !slotReason(slot, slotStateNow()) ? Math.max(0, Number(slot.ap) || 0) : 0;
      html = apSegments(total, left, slotHoverIdx >= 0 ? cost : pointerPrice?.spend ?? cost);
    } else {
      const circles = Math.round(total);
      const filled = Math.floor(left + 1e-9);
      for (let i = 0; i < circles; i += 1) html += '<i class="' + (i < filled ? 'on' : '') + '"></i>';
    }
    pips.innerHTML = html + '<span class="b2d-pips__num">' + esc(apNumber(left)) + ' ' + esc(t('combat.ap')) + '</span>';
    pips.title = t('combat.ap_left', { n: apNumber(left), m: apNumber(total) }) || '';
    pips.setAttribute('role','meter');
    pips.setAttribute('aria-label',t('combat.ap'));
    pips.setAttribute('aria-valuemin','0');
    pips.setAttribute('aria-valuemax',String(Math.max(total,left)));
    pips.setAttribute('aria-valuenow',String(left));
    pips.setAttribute('aria-valuetext',pips.title);
  }

  /* ── подсказка способности при наведении ──────────────────────────────────
     Рядом со слотом: имя, цена ОД, перезарядка (если >0), причина
     недоступности и краткое описание. Данные — из объекта слота движка,
     здесь только подписи из словаря и раскладка. */
  function hideSlotTip() {
    const hovered = slotHoverIdx >= 0;
    slotHoverIdx = -1;
    slotTip.hidden = true;
    if (hovered && open && tactical) renderPips();
  }

  function renderSlotTip() {
    if (!open || slotHoverIdx < 0 || drag.active) { slotTip.hidden = true; return; }
    const list = view && Array.isArray(view.slots) ? view.slots : [];
    const slot = list[slotHoverIdx];
    const btn = slots.querySelector('[data-slot="' + slotHoverIdx + '"]');
    if (!slot || slot.kind === 'empty' || !btn) { slotTip.hidden = true; return; }
    const name = labelOf(slot.name) || slotLabel(slot) || String(slot.id || '');
    const reason = slotReason(slot, slotStateNow());
    const desc = labelOf(slot.desc) || labelOf(slot.hint) || '';
    const cooldown = Number(slot.cooldown) > 0 ? Number(slot.cooldown) : 0;
    slotTip.innerHTML = '<div class="b2d-qt__name">' + esc(name) + '</div>'
      + (view.idle ? '' : '<div class="b2d-qt__row"><span>' + esc(t('combat.ap') || '') + '</span><b>'
        + esc(metricOf(slot.ap)) + '</b></div>')
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.cooldown') || '') + '</span><b>'
      + esc(cooldown > 0 ? cooldown + ' / ' + metricOf(slot.cooldownMax || 0)
        : metricOf(slot.cooldownMax || 0)) + '</b></div>'
      + '<div class="b2d-qt__row"><span>' + esc(t('combat.range') || '') + '</span><b>'
      + esc(Number(slot.range) > 0 ? slot.range + ' м' : (t('combat.range_self') || 'на себя'))
      + '</b></div>'
      + (reason && !(cooldown > 0 && reason.key === 'combat.reason_cooldown')
        ? '<div class="b2d-qt__state">' + esc(t(reason.key, reason.vars) || '') + '</div>' : '')
      + (slot.peaceBlocked ? '<div class="b2d-qt__state">' + esc(t('combat.reason_battle_only')) + '</div>' : '')
      + (desc ? '<div class="b2d-st__desc">' + esc(desc) + '</div>' : '');
    slotTip.hidden = false;
    /* над слотом, по центру кнопки; у краёв экрана — с отступом TIP_GAP */
    const r = btn.getBoundingClientRect();
    const w = slotTip.offsetWidth || 180;
    const h = slotTip.offsetHeight || 60;
    const left = Math.max(TIP_GAP, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - TIP_GAP));
    const top = Math.max(TIP_GAP, r.top - h - TIP_GAP);
    slotTip.style.left = left + 'px';
    slotTip.style.top = top + 'px';
  }

  /* наведение на кнопку панели: кнопки перерисовываются, поэтому слушаем
     контейнер и находим слот по data-slot */
  function showSlotTip(ev) {
    const btn = ev.target && ev.target.closest ? ev.target.closest('.b2d-slot__btn') : null;
    if (!btn || !slots.contains(btn)) return;
    const idx = Number(btn.getAttribute('data-slot'));
    if (!Number.isFinite(idx) || (slotHoverIdx === idx && !slotTip.hidden)) return;
    slotHoverIdx = idx;
    if (tactical) renderPips();
    renderSlotTip();
  }
  slots.addEventListener('mouseover', showSlotTip);
  slots.addEventListener('focusin', showSlotTip);
  slots.addEventListener('focusout', hideSlotTip);
  slots.addEventListener('mouseleave', hideSlotTip);
  slots.addEventListener('mouseout', ev=>{
    const from=ev.target?.closest?.('.b2d-slot__btn');
    const to=ev.relatedTarget?.closest?.('.b2d-slot__btn');
    if(from&&from!==to)hideSlotTip();
  });
  /* выбор способности (клик по слоту) и недоступная кнопка подсказку гасят */
  slots.addEventListener('click', hideSlotTip);

  function renderHint() {
    const text = view?.hint || '';
    const generic = !text || [t('combat.hint'),t('combat.peace_hint'),t('combat.skillbar_edit_hint')].includes(text) || (editingOrder && canEditOrder());
    hint.classList.toggle('is-generic',generic);
    hint.hidden=generic;
    const shown=generic?'':text;
    if (hint.textContent !== shown) hint.textContent = shown;
  }

  function showCommandNotice(text) {
    if (!slots.contains(commandNotice)) {
      slots.innerHTML = '';
      slots.appendChild(commandNotice);
    }
    if (commandNotice.textContent !== text) commandNotice.textContent = text;
  }

  // До передачи очереди от ядра показываем место и фазу в штатных
  // ячейках пульта. Мирные слоты, прошлый прогноз и ОД сюда не попадают.
  function renderDeployment() {
    activeId = null;
    markTarget(null);
    hideQueueTip();
    hideSlotTip();
    closeInspection();
    forecast.hidden = cellTip.hidden = surpriseBanner.hidden = true;
    top.classList.remove('is-hostile');
    roundBadge.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">'
      + '<path d="M12 3 22 21H2Z M12 9v6m0 2v2"/></svg><strong>'
      + esc(t('combat.arrival_deploying_label')) + '</strong>';
    queue.innerHTML = '';
    delete queue.dataset.active;
    queue.appendChild(phase);
    actor.hidden = false;
    actor.classList.remove('is-enemy');
    actor.innerHTML = '<svg class="b2d-deploy-mark" aria-hidden="true" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2">'
      + '<path d="M24 3 42 10v12c0 10-6 16-18 23C12 38 6 32 6 22V10Z"/>'
      + '<path d="M14 29h20m-17-4v-5a7 7 0 0 1 14 0v5zm7-16V6m-9 9-4-3m22 3 4-3M22 17l-1 4"/></svg>'
      + '<div class="b2d-actor__data"><strong>' + esc(t('module.arrival')) + '</strong>'
      + '<span>' + esc(t('room.loc_main.name')) + '</span></div>';
    bar.classList.remove('is-observing');
    rowNav.innerHTML = '';
    slots.style.removeProperty('--peace-count');
    slots.style.removeProperty('--columns');
    showCommandNotice(view.hint || t('combat.arrival_deploying'));
    hint.textContent = '';
    pips.innerHTML = '';
    pips.title = '';
    for (const attr of ['role','aria-label','aria-valuemin','aria-valuemax','aria-valuenow','aria-valuetext'])
      pips.removeAttribute(attr);
    endBtn.disabled = delayBtn.disabled = fleeBtn.disabled = true;
    renderEnemyRate();
  }

  function render() {
    if (!view) return;
    const deploying = !!view.arrivalDeploying;
    const waiting = arrivalFrame && !deploying && !view.canAct && !view.slots?.length
      && view.queue?.some(u => u.current && u.side === 'enemy');
    pips.hidden = deploying || !!view.idle;
    apLock.hidden = !deploying;
    if(deploying||waiting)hint.hidden=true;
    root.classList.toggle('has-command-notice',deploying || !!waiting);
    if (deploying) return renderDeployment();
    /* мирный вид (вне боя): очереди и раунда нет — только слоты, ОД и подсказка */
    if (!view.idle) renderQueue();
    renderSlots(waiting);
    if (!waiting) renderHint();
    if(inspectionId)renderInspection();
  }

  function renderInspection(data=ctx.onQueueInfo?.(inspectionId)){
    if(!open||!inspectionId||!data?.inspection){closeInspection();return false;}
    const y=inspection.querySelector('.b2d-inspect__body')?.scrollTop||0;
    inspection.innerHTML=inspectionHtml(data);
    inspection.hidden=false;
    const body=inspection.querySelector('.b2d-inspect__body');if(body)body.scrollTop=y;
    forecast.hidden=true;qtip.hidden=true;cellTip.hidden=true;
    previewPrice(pointerPrice?.source, null);
    return true;
  }
  function openInspection(id){
    if(!open||!id)return false;
    const data=ctx.onQueueInfo?.(id);
    if(!data?.inspection)return false;
    if(inspectionId!==id){inspection.innerHTML='';}
    inspectionId=id;hideQueueTip();
    if(tactical)markTarget(id);
    return renderInspection(data);
  }
  function closeInspection(){
    const was=!!inspectionId;
    inspectionId=null;inspection.hidden=true;
    if(was)markTarget(null);
    return was;
  }

  /* ── журнал ── */
  let logRows = [];
  let shownRows = [];
  const LOG_LIMIT = 200;

  // The same mounted HUD is reused for peaceful abilities. Only the combat
  // feed is transient; the result can still show the completed battle journal.
  function clearBarkFeed() { barkFeed.innerHTML = ''; }
  function clearCombatLogView() {
    logSig = ''; logRows = []; shownRows = [];
    logList.innerHTML = '';
    clearBarkFeed();
  }

  function hideTip() {
    logTip.hidden = true;
    logTip.innerHTML = '';
    delete logTip.dataset.for;
  }

  function showTip(index, anchor) {
    const row = shownRows[index];
    if (!row || !row.tip) return;
    logTip.innerHTML = '<div class="b2d-tip__h">' + esc(row.tip.title) + '</div>'
      + row.tip.lines.map((line) => '<div class="b2d-tip__l">' + esc(line) + '</div>').join('');
    logTip.hidden = false;
    const rect = anchor.getBoundingClientRect();
    const w = logTip.offsetWidth || 240;
    const h = logTip.offsetHeight || 120;
    let left = rect.right + 8;
    if (left + w > window.innerWidth - 8) left = rect.left - w - 8;
    left = Math.max(8, left);
    let top = rect.top;
    if (top + h > window.innerHeight - 8) top = window.innerHeight - h - 8;
    top = Math.max(8, top);
    logTip.style.left = left + 'px';
    logTip.style.top = top + 'px';
  }

  /* Короткая строка журнала; подробности лежат в data-tip и показываются
     одной подсказкой по наведению, фокусу или тапу. */
  function renderLog() {
    const filtered = filterLogRows(logRows, logFilter);
    shownRows = filtered.slice(-LOG_LIMIT);
    let html = '';
    let round = null;
    shownRows.forEach((row, index) => {
      if (row.round !== round) {
        round = row.round;
        html += '<div class="b2d-log__round">'
          + esc(t('combat.log_round', { n: round }) || ('#' + round)) + '</div>';
      }
      const tip = row.tip ? ' data-log-index="' + index + '" tabindex="0"' : '';
      const cls = 'b2d-row' + (row.bark
        ? ' b2d-row--bark is-' + barkSideOf(row) : '');
      html += '<div class="' + cls + '"' + tip + '><span class="b2d-row__r">' + esc(row.round)
        + '</span><span class="b2d-row__t">' + esc(row.text) + '</span></div>';
    });
    logList.innerHTML = html || '<div class="b2d-row b2d-row--empty"><span class="b2d-row__t">'
      + esc(t('combat.log_empty') || '') + '</span></div>';
    logList.scrollTop = logList.scrollHeight;
    for (const button of logFilters.children) {
      button.classList.toggle('on', button.dataset.filter === logFilter);
      button.setAttribute('aria-pressed',String(button.dataset.filter === logFilter));
    }
    /* нижняя лента: только реплики, без повторов, не больше двух */
    barkFeed.innerHTML = (open && !view?.idle && !resultKind ? barkFeedRows(logRows) : [])
      .map((row) => '<div class="b2d-bark is-' + barkSideOf(row) + '">'
        + '<b class="b2d-bark__who">' + esc(row.speaker || '') + '</b>'
        + '<span class="b2d-bark__t">' + esc(row.text) + '</span></div>')
      .join('');
    hideTip();
  }

  function logSignature(rows) {
    return rows.map((row) => [
      row.round,
      row.kind || '',
      row.side || '',
      row.speaker || '',
      row.text || '',
      row.bark ? 1 : 0,
      row.tip ? JSON.stringify(row.tip) : ''
    ].join('\0')).join('\n');
  }

  function setLog(entries, units) {
    // A late battle refresh may arrive after close or a peaceful HUD reopen.
    // It cannot restore UI rows from the previous battle.
    if (!open || view?.idle) { clearBarkFeed(); return; }
    const rows = translateLog(entries, units || {});
    const sig = logSignature(rows);
    if (sig === logSig) return;
    logSig = sig;
    logRows = rows;
    renderLog();
  }

  /* строка подсказки под курсором/фокусом/тапом */
  const rowOf = (event) => (event.target && typeof event.target.closest === 'function'
    ? event.target.closest('[data-log-index]') : null);
  logList.addEventListener('pointerover', (event) => {
    const row = rowOf(event);
    if (row) showTip(Number(row.dataset.logIndex), row);
  });
  logList.addEventListener('pointerout', (event) => {
    if (rowOf(event)) hideTip();
  });
  logList.addEventListener('focusin', (event) => {
    const row = rowOf(event);
    if (row) showTip(Number(row.dataset.logIndex), row);
  });
  logList.addEventListener('focusout', hideTip);
  /* тап на телефоне: hover нет, поэтому клик открывает и закрывает */
  logList.addEventListener('click', (event) => {
    const row = rowOf(event);
    if (!row) return;
    const index = row.dataset.logIndex;
    if (!logTip.hidden && logTip.dataset.for === index) hideTip();
    else { showTip(Number(index), row); logTip.dataset.for = index; }
  });
  logList.addEventListener('scroll', hideTip);

  /* ── прогноз ── */
  let lessonForecast=null,lessonCell=null,lessonCover=false;
  function setForecast(data) {
    lessonForecast=null;lessonCover=false;
    if (!open) return;
    const price = tactical && !inspectionId && data && data.kind !== 'unit' && data.ok !== false && !data.needsSelection
      ? planPrice(data.apCost, data.apLeft, false, !!forecastReason(data)) : null;
    previewPrice('attack', data?.needsSelection ? null : price?.spend);
    if (!data || inspectionId) {
      if (!inspectionId) {markTarget(null);forecast.innerHTML='';}
      forecast.hidden=true;return;
    }
    const state = stateText(data);
    if (data.kind === 'unit') {
      /* карточка своего юнита (ПКМ по очереди): имя, HP, состояние, укрытие */
      const u = unitCardView(data);
      if (u.empty) {
        markTarget(null);
        forecast.hidden = true;
        return;
      }
      forecast.className = 'b2d-forecast is-unit' + (u.side === 'party' ? ' is-party' : ' is-enemy');
      forecast.innerHTML = '<div class="b2d-fc__name">' + esc(u.name) + '</div>'
        + (u.state ? '<div class="b2d-fc__state">' + esc(u.state) + '</div>' : '')
        + statusMarkup(u)
        + '<div class="b2d-fc__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
        + esc(String(u.hp)) + ' / ' + esc(String(u.maxHp)) + '</b></div>'
        + (u.cover ? '<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_cover') || '')
          + '</span><b>' + esc(u.cover) + '</b></div>' : '')
        + (u.ap !== null ? '<div class="b2d-fc__row"><span>' + esc(t('combat.card_ap') || '')
          + '</span><b>' + esc(u.ap + (u.apMax !== null ? ' / ' + u.apMax : '')) + '</b></div>' : '')
        + (u.initiative !== null ? '<div class="b2d-fc__row"><span>'
          + esc(t('combat.card_initiative') || '') + '</span><b>' + esc(String(u.initiative))
          + '</b></div>' : '')
        + (u.abilities.length ? '<div class="b2d-fc__row"><span>'
          + esc(t('combat.card_abilities') || '') + '</span><b>'
          + esc(u.abilities.map((id) => abilityOf(id)).join(', ')) + '</b></div>' : '');
    } else {
      const f = forecastView(data);
      if(!f.empty&&!f.needsSelection)lessonForecast='hit';
      if (f.empty) {
        markTarget(null);
        forecast.innerHTML='';forecast.hidden = true;
        return;
      }
      const selected = price && !data.needsSelection && view?.slots?.find(slot => slot.selected);
      const action = selected && (labelOf(selected.vars?.name) || slotLabel(selected));
      forecast.className = 'b2d-forecast' + (tactical && f.reason ? ' is-blocked' : '');
      forecast.innerHTML = '<div class="b2d-fc__name">' + esc(f.name) + '</div>'
        + (state ? '<div class="b2d-fc__state">' + esc(state) + '</div>' : '')
        + statusMarkup(f)
        + (data.needsSelection || (price && action) ? '<div class="b2d-fc__action">'
          + esc(data.needsSelection ? t('combat.need_action') : action) + '</div>' : '')
        + (f.reason && !(price?.short && f.reason.key === 'combat.forecast_no_ap')
          ? '<div class="b2d-fc__reason">' + esc(t(f.reason.key, f.reason.vars) || '') + '</div>' : '')
        + (price ? '<div class="b2d-price"><span>' + esc(price.title) + '</span><b>'
          + esc(price.balance) + '</b></div>' : '')
        + '<div class="b2d-fc__hp"><span>' + esc(t('combat.forecast_hp') || '') + '</span><b>'
        + esc(String(f.hp)) + ' / ' + esc(String(f.maxHp)) + '</b></div>'
        + (!f.needsSelection?'<div class="b2d-fc__row b2d-fc__hit"><span>' + esc(t('combat.forecast_hit') || '') + '</span><b>' + esc(String(f.hit)) + '%</b></div>'
        + (tactical ? '<div class="b2d-fc__scale" aria-hidden="true"><i style="width:'
          + Math.min(100, Math.max(0, f.hit)) + '%"></i></div>' : '')
        + '<div class="b2d-fc__row b2d-fc__damage"><span>' + esc(t('combat.forecast_damage') || '') + '</span><b>' + esc(f.damage) + '</b></div>'
        + f.modifiers.map(({ label, value }) => '<div class="b2d-fc__row"><span>'
          + esc(label) + '</span><b>' + esc(value) + '</b></div>').join(''):'')
        + (f.cover?'<div class="b2d-fc__row"><span>' + esc(t('combat.forecast_cover') || '') + '</span><b>' + esc(f.cover) + '</b></div>':'');
    }
    if(tactical)markTarget(forecastTarget(data));
    lessonCover=['half','full'].includes(data.cover);
    if(!lessonForecast&&lessonCover)lessonForecast='cover';
    forecast.hidden = false;
    if (layout && root.dataset.astra03) return;
    const w = forecast.offsetWidth || 220;
    const h = forecast.offsetHeight || 140;
    const x = Number.isFinite(data.x) ? data.x : 0;
    const y = Number.isFinite(data.y) ? data.y : 0;
    /* У правого и нижнего края разворачиваем карточку от цели. */
    const bottom = window.innerHeight - (tactical ? bar.offsetHeight || 0 : 0);
    const left = tactical && x + w + 2 * TIP_GAP > window.innerWidth ? x - w - TIP_GAP : x + TIP_GAP;
    const above = tactical && y + h + 2 * TIP_GAP > bottom;
    forecast.style.left = Math.max(TIP_GAP, Math.min(left, window.innerWidth - w - TIP_GAP)) + 'px';
    forecast.style.top = Math.max(TIP_GAP, Math.min(above ? y - h - TIP_GAP : y + TIP_GAP, bottom - h - TIP_GAP)) + 'px';
  }

  /* В одной подсказке остаются цена, доступность, направление защиты и поле. */
  function setCellTip(data) {
    lessonCell=data?.protectedCell?'cover':Number.isFinite(data?.cost)?'move':null;
    if (!open || inspectionId) return;
    const price = tactical && data && !data.key ? planPrice(data.cost, data.apLeft, true, data.blocked) : null;
    previewPrice('move', price?.spend ?? (data?.blocked ? 0 : null));
    const label = data?.label || (!price && Number.isFinite(data?.cost)
      ? t(data.key || 'combat.cell_move', { n: apNumber(data.cost) }) : '');
    if (!price && !label && !data?.reason) { cellTip.hidden = true; return; }
    cellTip.classList.toggle('is-blocked', !!data.blocked || !!price?.short);
    cellTip.innerHTML = (price ? '<div class="b2d-price"><span>' + esc(price.title)
      + '</span><b>' + esc(price.balance) + '</b></div>' : '')
      + (data.reason ? '<b>' + esc(data.reason) + '</b>' : '')
      + (label ? '<div>' + esc(label) + '</div>' : '');
    cellTip.hidden = false;
    const w = cellTip.offsetWidth || 120;
    const h = cellTip.offsetHeight || 26;
    const x = Number.isFinite(data.x) ? data.x : 0;
    const y = Number.isFinite(data.y) ? data.y : 0;
    const bottom = window.innerHeight - (tactical ? bar.offsetHeight || 0 : 0) - TIP_GAP;
    const left = x + w + 2 * TIP_GAP > window.innerWidth ? x - w - TIP_GAP : x + TIP_GAP;
    cellTip.style.left = Math.max(TIP_GAP, Math.min(left, window.innerWidth - w - TIP_GAP)) + 'px';
    cellTip.style.top = Math.max(TIP_GAP, Math.min(y + h + TIP_GAP > bottom ? y-h-TIP_GAP : y+TIP_GAP, bottom-h)) + 'px';
  }

  /* ── полоски HP и числа над юнитами ───────────────────────────────────────
     Экранные px приносит движок (проекция точки над узлом, updateBattleBars);
     здесь только DOM: рамка с градиентной заливкой и число «hp / maxHp».
     Узел на юнита один и тот же между кадрами — меняются только transform,
     ширина заливки, текст и классы, и только когда значение изменилось.
     Мёртвых в списке нет; id, которых в списке не осталось, снимаются с
     экрана. Свои — бирюзовые (is-hero), враги — красные (is-enemy), павший —
     серый (is-down) и мигает (is-dim — фаза мигания посчитана движком по dt). */
  function hpNodeOf(id) {
    let node = hpNodes.get(id);
    if (node) return node;
    const box = el('div', 'b2d-hpu');
    box.setAttribute('data-id', id);
    const num = el('div', 'b2d-hpu__n', '');
    const bar = el('div', 'b2d-hpu__bar');
    const fill = el('i');
    bar.appendChild(fill);
    const st = el('div', 'b2d-hpu__st', '');
    box.appendChild(num);
    box.appendChild(bar);
    box.appendChild(st);
    node = { root: box, num, fill, st, cls: '', text: '', width: -1, stText: '' };
    hpNodes.set(id, node);
    hpLayer.appendChild(box);
    return node;
  }

  function clearHp() {
    hpNodes.clear();
    hpLayer.textContent = '';
  }

  /**
   * Полоски HP и числа над юнитами: список строит движок (updateBattleBars).
   * @param {Array<{id:string,x:number,y:number,hp:number,maxHp:number,side:string,downed:boolean,dead:boolean,dim:boolean}>} list
   */
  let lessonCard, placedLesson;
  function setUnitHp(list) {
    if (!open) { clearHp(); return; }
    const rows = Array.isArray(list) ? list : [];
    const seen = new Set();
    const occupied = panelRects.slice();
    for (const row of rows) {
      if (!row || row.dead) continue;
      const id = String(row.id ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const node = hpNodeOf(id);
      const hp = Math.max(0, Math.round(Number(row.hp) || 0));
      const maxHp = Math.max(0, Math.round(Number(row.maxHp) || 0));
      /* павший (downed): hp уже 0, но полоска видна целиком и серая — как
         раньше, только без жёлтого порога; заливка тогда полная */
      const pct = row.downed ? 100 : (maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0);
      const text = hp + ' / ' + maxHp;
      if (node.text !== text) { node.text = text; node.num.textContent = text; }
      const width = Math.round(pct * 10) / 10;
      if (node.width !== width) { node.width = width; node.fill.style.width = width + '%'; }
      const current = tactical && row.id === activeId;
      const cls = 'b2d-hpu ' + (row.side==='neutral'?'is-neutral':row.side === 'party' ? 'is-hero' : 'is-enemy')
        + (current ? ' is-current' : '')
        + (tactical && id === targetId ? ' is-target' : '')
        + (row.downed ? ' is-down' : '') + (row.dim ? ' is-dim' : '');
      if (node.cls !== cls) { node.cls = cls; node.root.className = cls; }
      /* статусы под полоской: имя из данных, ×N наложений, остаток ходов */
      const statusText = (Array.isArray(row.statuses) ? row.statuses : [])
        .filter(s => s && s.id && Number.isFinite(s.turns) && s.turns > 0)
        .map((s) => {
          const def = COMBAT.statuses && COMBAT.statuses[s.id];
          const name = textOfKey(def && def.name) || s.id;
          const stacks = Number.isFinite(s.value) && s.value > 1 ? ' ×' + s.value : '';
          return name + stacks + ' · ' + t('combat.status_turns', { n: Number(s.turns) || 0 });
        }).join('  ');
      if (node.stText !== statusText) { node.stText = statusText; node.st.textContent = statusText; }
      const x = Number.isFinite(row.x) ? row.x : 0;
      const y = Number.isFinite(row.y) ? row.y : 0;
      /* Резерв под стрелку и две строки статуса без чтения DOM на каждом кадре. */
      const chip = tactical && !!statusText;
      const anchor = hpAnchor(x, y, occupied, 26 + (current ? 9 : 0) + (chip ? 26 : 0), chip ? 66 : 32);
      if (node.root.hidden !== !anchor) node.root.hidden = !anchor;
      if (!anchor) continue;
      occupied.push(anchor);
      /* позиция — transform, а не left/top: смещение в px без пересборки
         раскладки на каждый кадр; якорь — середина нижнего края (низ — точка
         над головой юнита, выше — полоска и число) */
      node.root.style.transform = 'translate(' + x + 'px,' + anchor.bottom + 'px) translate(-50%,-100%)';
    }
    lessonCard ??= document.querySelector?.('.r7-lesson');
    if (lessonCard && !lessonCard.hidden && lessonCard.dataset.layer === 'battle' && seen.size) {
      const key = [lessonCard.dataset.lesson, window.innerWidth, window.innerHeight].join('/');
      if (placedLesson !== key) {
        const {width, height} = lessonCard.getBoundingClientRect();
        if (width && height) {
          const pos = battleLessonPosition(window.innerWidth, window.innerHeight, width, height, occupied);
          lessonCard.style.left = pos.left + 'px';
          lessonCard.style.top = pos.top + 'px';
          placedLesson = key;
        }
      }
    } else placedLesson = null;
    for (const [id, node] of hpNodes) {
      if (seen.has(id)) continue;
      node.root.remove();
      hpNodes.delete(id);
    }
  }

  /* ── всплывающие числа урона ──────────────────────────────────────────────
     Экранные px приносит движок (проекция точки над юнитом), здесь только
     показ: целое «-N», сторона — CSS-классом (враг красный, свой бирюзовый),
     подъём и затухание — CSS-анимация. Элемент удаляется по animationend. */
  function hitNumber(data) {
    if (!open || !data) return;
    const amount = Math.round(Number(data.amount) || 0);
    if (!(amount > 0)) return;
    const node = el('div', 'b2d-dmg__n ' + (data.kind === 'hero' ? 'is-hero' : 'is-enemy'), '-' + amount);
    node.style.left = (Number.isFinite(data.x) ? data.x : 0) + 'px';
    node.style.top = (Number.isFinite(data.y) ? data.y : 0) + 'px';
    node.addEventListener('animationend', () => node.remove(), { once: true });
    dmgLayer.appendChild(node);
  }

  /* ── итог боя ── */
  function showResult(kind, data) {
    closeInspection();
    resultKind = kind;
    clearBarkFeed();
    const win = kind === 'victory';
    result.classList.toggle('is-win', win);
    result.classList.toggle('is-lose', !win);
    resTitle.textContent = t(win ? 'combat.victory_title' : 'combat.defeat_title') || '';
    const info = data || {};
    if (win) {
      const loot = Array.isArray(info.loot) && info.loot.length
        ? info.loot.map((row) => '<div class="b2d-loot">' + esc(t('combat.loot_row', { name: row.name, n: row.count }) || '') + '</div>').join('')
        : info.corpseDrops>0?'':'<div class="b2d-loot b2d-loot--none">' + esc(t('combat.victory_no_loot') || '') + '</div>';
      resBody.innerHTML = '<div class="b2d-result__sec">' + esc(t('combat.victory_loot') || '') + '</div>'
        + loot
        + (info.corpseDrops>0?'<div class="b2d-loot">'+esc(t('loot.corpse_after_battle'))+'</div>':'')
        + '<div class="b2d-result__sec">' + esc(t('combat.victory_xp', { n: info.xp || 0 }) || '') + '</div>'
        + '<div class="b2d-result__sec">' + esc(t('combat.victory_credits', { n: info.credits || 0 }) || '') + '</div>';
      resMain.textContent = t('combat.continue') || '';
      resMain.hidden = false;
      resMain.disabled = false;
      resMain.onclick = () => ctx.onResultContinue?.();
      resAlt.hidden = true;
      resAlt.onclick = null;
    } else {
      resBody.innerHTML = '<p class="b2d-result__text">' + esc(t('combat.defeat_body') || '') + '</p>';
      resMain.textContent = t('combat.load_save') || '';
      resMain.hidden = false;
      resMain.disabled = !info.canLoad;
      resMain.onclick = () => ctx.onResultLoad?.();
      /* «Начать заново» есть всегда: это новый забег, сохранение для него не
         нужно, поэтому кнопка не гаснет вместе с «Загрузить сохранение» */
      resAlt.textContent = t('combat.restart') || '';
      resAlt.hidden = false;
      resAlt.disabled = false;
      resAlt.onclick = () => ctx.onResultRestart?.();
      if (!info.canLoad) resBody.innerHTML += '<p class="b2d-result__text b2d-result__text--dim">'
        + esc(t('combat.no_save') || '') + '</p>';
    }
    result.hidden = false;
  }

  function hideResult() {
    result.hidden = true;
    resultKind = null;
  }

  /* Вид панели: бой (очередь, журнал, ОД, конец хода) или мирный вид вне боя
     (только слоты, ОД и подсказка — класс is-idle гасит остальное в CSS).
     Тело combat-on получает только бой: этот класс гасит подсказку мира и
     тач-кнопки, а мирный вид панели их не забирает. combat-idle — для CSS
     подсказки мира: она поднимается над панелью. */
  function syncMode() {
    pointerPrice = null;
    cellTip.hidden = true;
    const idle = !!(view && view.idle);
    const owner = view?.slotOwner||'';
    // Entering/leaving combat, acting-member change or unavailable turn locks
    // the bar again. The saved order is independent of this transient lock.
    if(idle!==root.classList.contains('is-idle')||owner!==orderOwner||!canEditOrder()){
      editingOrder=false;orderSourceKey=null;
    }
    orderOwner=owner;drag.validate();
    if (idle) {
      arrivalFrame = false;
      if (!root.classList.contains('is-idle')) clearCombatLogView();
      else clearBarkFeed();
    }
    else if (view?.arrivalDeploying) arrivalFrame = true;
    root.classList.toggle('is-arrival',arrivalFrame);
    root.classList.toggle('is-deploying',!!view?.arrivalDeploying);
    if (idle !== root.classList.contains('is-idle')) slotHoverIdx = -1;
    tactical = !idle && !layout;
    if (!tactical) markTarget(null);
    root.classList.toggle('is-tactical', tactical);
    orderTools.hidden = !canEditOrder();
    if (!(editingOrder && canEditOrder())) root.classList.remove('is-order-edit');
    if (layout && !idle && !root.dataset.astra03) {
      root.dataset.astra03 = layout;
      forecast.style.left = forecast.style.top = '';
    } else if (layout && idle) {
      clearLayout();
    }
    root.classList.toggle('is-idle', idle);
    document.body.classList.toggle('combat-on', open && !idle);
    document.body.classList.toggle('combat-idle', open && idle);
  }

  function clearLayout() {
    if (!layout || !root.dataset.astra03) return;
    delete root.dataset.astra03;
    root.style.removeProperty('--astra-bar-height');
    forecast.hidden = true;
  }

  function show(state) {
    // apiOpen вызывает show({}) прямо перед refreshBattle. Уже открытый
    // пульт тревоги ждёт настоящую модель первого хода без пустого кадра.
    if (open && view?.arrivalDeploying && !Object.keys(state || {}).length) return;
    view = state || {};
    open = true;
    root.hidden = false;
    syncMode();
    render();
  }

  function close() {
    open = false;
    drag.cancel();
    arrivalFrame = false;
    root.classList.remove('is-arrival');
    root.classList.remove('is-deploying');
    root.classList.remove('has-command-notice');
    editingOrder = false;
    orderSourceKey = null;
    orderOwner = '';
    orderTools.hidden = true;
    root.classList.remove('is-order-edit');
    clearLayout();
    view = null;
    clearCombatLogView();
    root.hidden = true;
    root.classList.remove('is-idle');
    markTarget(null);
    document.body.style?.removeProperty('--r7-bar-h');
    forecast.hidden = true;
    forecast.className = 'b2d-forecast';
    cellTip.hidden = true;
    closeInspection();
    /* недоигравшие числа урона и полоски HP не остаются поверх следующего боя */
    dmgLayer.textContent = '';
    clearHp();
    hideQueueTip();
    hideSlotTip();
    hideResult();
    document.body.classList.remove('combat-on');
    document.body.classList.remove('combat-idle');
  }

  return {
    root,
    show,
    close,
    isOpen: () => open,
    isOrderEditing: (memberId) => editingOrder && canEditOrder() && (memberId === undefined || memberId === orderOwner),
    /* идёт ли бой: мирный вид панели (is-idle) мир не запирает — по этому
       признаку UI.isBlocked отличает бой от панели вне боя */
    isBattle: () => open && !(view && view.idle),
    tutorialContext(){
      if(!open||view?.idle||inspectionId||resultKind)return null;
      return {view,forecast:forecast.hidden?null:lessonForecast,cover:!forecast.hidden&&lessonCover,cell:cellTip.hidden?null:lessonCell,
        ending:[endBtn,delayBtn].some(b=>!b.disabled&&(b===document.activeElement||b.matches(':hover')))};
    },
    get resultShown() { return resultKind; },
    setView(state) {
      view = state || {};
      if (open) { syncMode(); render(); }
    },
    setLog,
    setForecast,
    openInspection,closeInspection,
    setCellTip,
    setUnitHp,
    hitNumber,
    showResult,
    hideResult,
    render
  };
}

export default mountCombat;

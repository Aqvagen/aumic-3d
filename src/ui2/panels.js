/* =========================================================
   ui2 · окна: журнал заданий, рюкзак, терминал GrailOS,
   «Об игре» и фоторежим. Разметка и поведение перенесены из старого
   слоя (src/ui.js), вид — из ui-panels.css / ui-windows.css.
   Строки — через t('ключ'); числа — из data.js.
   ========================================================= */
import {
  State, Items, Quests, Combat, log, sfx, toast, canSpendProgress, host as coreHost,
} from '../core.js';
import { ITEMS, SECTORS, DIAG_STEPS, CHARACTERS, CONFIG } from '../data.js';
import { t } from '../i18n.js';
import {arrivalPublicTerminal,arrivalTerminalSchematic} from '../core/arrival-terminal.js';
import {renderArrivalTerminal} from './arrival-terminal-ui.js';
import {LOCATIONS} from '../data.js';
import { mountClassTree } from './class-tree.js';
import { growthHtml } from './growth.js';
import { mountTalentTree } from './talent-tree.js';
import {DRONE_DATA} from '../core/drone-system.js';
import { droneSlotHtml, mountLiveDroneLoadout } from './drone-loadout.js';
import {talentIds} from '../core/talent-effects.js';
import {CLASS_MILESTONES,normalizeProgression,talentEligibility} from '../core/progression.js';
import tutorialTalentData from '../../assets/data/talent-tree-preview.json' with {type:'json'};
import {computeEquipment, gearWithItem, normalizeGear, planSetEquip} from '../core/equipment.js';
import {inventoryKind, slotFilter, inventoryIcon, deferredInventoryIcon, chooseEquipSlot, equipmentChanges} from './inventory-ui.js';
import {createInventoryArtLoader} from './inventory-art.js';
import {ATTR_KEYS} from '../combat/attributes.js';
import {bindJournalListWheel} from './journal-scroll.js';

// Availability mirrors actual rules and active member, not which tab was opened.
export function tutorialProgressionAvailability(target,tab=null){
  const p=target?.p||{},canGrow=!!(target?.canGrow&&!target?.inBattle);
  const normalized=normalizeProgression(p.progression),milestone=CLASS_MILESTONES[normalized.classChoices.length];
  return {growth:!!((target?.canSpend??canGrow)&&!target?.inBattle)&&Number(p.points)>0,
    class_choice:canGrow&&milestone!==undefined&&Number(p.level)>=milestone,
    talents:(!tab||tab==='talents')&&canGrow&&tutorialTalentData.ranks.some(rank=>rank.nodes.some(node=>talentEligibility(p.progression,p.level,p.attrs,node.id).ok))};
}

// A battle turn selects an inventory recipient, not a world-movement avatar.
export function inventoryTarget(api, selectedId=null) {
  const context=api?.inventoryContext?.()||{id:Items.activeMemberId(),canAct:true,inBattle:false};
  const id=selectedId && Items.member(selectedId) ? selectedId : context.id;
  const member=Items.member(id);
  const p={...(member||{hp:0,hpMax:0,attrs:{},level:1,points:0,progression:{}}),credits:State.player.credits,access:State.player.access,name:CHARACTERS[id]?.name||member?.name||State.player.name,progression:member?.progression||{}};
  if(id===context.id&&Number.isFinite(context.hp))p.hp=context.hp;
  if(id===context.id&&Number.isFinite(context.hpMax))p.hpMax=context.hpMax;
  const canAct=!!member&&(!context.inBattle||id===context.id)&&context.canAct!==false;
  return {id,p,canAct,inBattle:!!context.inBattle,canSpend:canAct&&canSpendProgress(id),canGrow:id===Items.activeMemberId()&&context.canAct!==false};
}
const BAG_SIZE = 18;
const DIAG_MIN_MS = 360;
const DIAG_JITTER_MS = 280;
const MAP_TICK = .1;
/* отступ подсказки от курсора и от края экрана, px */
const TIP_GAP = 14;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* ── окно-модалка: тот же каркас, что был в разметке ── */
function modal(id, opts = {}) {
  const root = el('div', 'modal');
  root.id = id;
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  const win = el('div', 'win' + (opts.size ? ' ' + opts.size : ''));
  const head = el('div', 'win-head');
  head.appendChild(el('span', 'lamp' + (opts.danger ? ' danger' : '')));
  head.appendChild(el('h2', null, opts.title || ''));
  const close = el('button', 'win-close', t('win.close'));
  close.type = 'button';
  close.id = id + 'Close';
  head.appendChild(close);
  win.appendChild(head);
  root.appendChild(win);
  return { root, win, head, close };
}

export function mountPanels(host, ctx = {}) {
  /* подпись слота — ключ assets/data/lang/ru.json: в коде ни одной видимой строки */
  const SLOT_LABEL = {
    head: 'slot.head', layer: 'slot.layer', implant: 'slot.implant', handL: 'slot.arm_left', handR: 'slot.arm_right',
    body: 'slot.body', belt: 'slot.belt', accessory: 'slot.accessory',
    accessory1: 'slot.accessory1', accessory2: 'slot.accessory2',
  };
  const BAND_LABEL = { melee: 'combat.band_melee', short: 'combat.band_short', mid:'combat.band_mid',long: 'combat.band_long' };
  const INV_TYPES = {
    med: t('filter.medicine'), key: t('filter.key'), tool: t('filter.tool'), mask: t('filter.mask'),
    clue: t('filter.evidence'), weapon: t('filter.weapon'), suit: t('filter.armor'),drone:t('drone.filter'),
    layer: t('filter.layer'), head: t('filter.head'), implant: t('filter.implant'),
    belt: t('filter.belt'), accessory: t('filter.accessory'),
  };
  const INV_FILTERS = [['all', t('inv.filter_all')], ['weapon', t('filter.weapon')], ['suit', t('filter.armor')],
    ['layer', t('filter.layer')], ['head', t('filter.head')], ['implant', t('filter.implant')],
    ['belt', t('filter.belt')], ['accessory', t('filter.accessory')],
    ['consumable', t('inv.filter_consumable')], ['drone',t('drone.filter')], ['other', t('filter.other')]];

  let invSel = null, invFilter = 'all', invTab = 'gear', invMember = null, invSlot = null, wornSlot = null, lastTap = null;
  const selectedTarget=()=>inventoryTarget(ctx.api?.(),invMember);
  const setFilter=(f,slot=null)=>{invFilter=f;invSlot=slot;invSel=null;wornSlot=null;};
  const classPreview = new Map();
  const talentPreview = new Map();
  const dronePreview=new Map();
  let questSel = null, questFilter = 'active';
  let openId = null;

  /* ═══════════ ЖУРНАЛ ЗАДАНИЙ ═══════════ */
  const journal = modal('journal', { size: 'narrow', title: t('journal.title') });
  journal.root.classList.add('r7-explore');
  journal.root.setAttribute('aria-label',t('journal.title'));
  journal.win.classList.add('r7-frame');
  journal.head.classList.add('r7-head');
  journal.head.querySelector('h2')?.classList.add('r7-title');
  journal.close.classList.add('r7-action');
  const journalList = el('div', 'pane sel');
  journalList.id='journalList';
  journal.win.appendChild(journalList);
  journal.win.appendChild(el('div','win-foot',t('journal.foot')));
  host.appendChild(journal.root);
  const positions=new Map(), selections=new Map();
  const narrow=()=>globalThis.matchMedia?.('(max-width:900px)')?.matches;
  const selectedButton=()=>Array.from(journalList.querySelectorAll('[data-quest]')).find(b=>b.dataset.quest===questSel);
  const category=q=>['main','side','personal','faction'].includes(q.category)?t('journal.'+q.category):'';
  const status=q=>t(q.status==='done'?'quest.status_done':'quest.status_active');
  function backQuestPane(pane){
    const right=pane.querySelector('.jr-right'),list=pane.querySelector('.jr-list');
    if(right&&questSel)positions.set('q:'+questSel,right.scrollTop);
    pane.dataset.page='list';
    if(list)list.scrollTop=positions.get(questFilter)||0;
    pane.querySelector('[aria-current="true"]')?.focus({preventScroll:true});
    return true;
  }
  function journalBack(){
    if(!narrow()||journalList.dataset.page!=='detail')return false;
    return backQuestPane(journalList);
  }
  function renderQuests(pane=journalList) {
    const previous=pane.dataset.renderedFilter, oldId=pane.dataset.renderedSelection;
    if(previous){
      const list=pane.querySelector('.jr-list'),right=pane.querySelector('.jr-right');
      if(list&&(!narrow()||pane.dataset.page!=='detail'))positions.set(previous,list.scrollTop);
      if(right&&oldId&&(!narrow()||pane.dataset.page==='detail'))positions.set('q:'+oldId,right.scrollTop);
    }
    const all=Quests.list(),done=all.filter(q=>q.status==='done'),active=all.filter(q=>q.status!=='done');
    const groups={active,done,all},shown=groups[questFilter];
    const tabs=Object.entries(groups).map(([id,items])=>
      '<button type="button" class="r7-action" aria-pressed="'+(questFilter===id)+'" data-filter="'+id+'">'+
      esc(t('quest.tab_'+id))+' <span>'+items.length+'</span></button>').join('');
    pane.dataset.renderedFilter=questFilter;
    renderQuestList(pane,previous,all,shown,tabs);
    pane.querySelectorAll('[data-filter]').forEach(b=>b.addEventListener('click',()=>{
      questFilter=b.dataset.filter;
      questSel=selections.get(questFilter)||questSel;
      renderQuests(pane);
      pane.querySelector('[data-filter="'+questFilter+'"]')?.focus();
    }));
  }
  function renderQuestList(pane,previous,all,shown,tabs) {
    const sel=shown.find(q=>q.id===questSel)||shown[0];
    questSel=sel?.id||null;
    if(sel)selections.set(questFilter,sel.id);
    if(!sel||(!pane.dataset.page)||previous!==questFilter)pane.dataset.page='list';
    const rows=shown.map(q=>
      '<button class="jr-item r7-row'+(q.status==='done'?' done':'')+'" type="button" aria-current="'+(q.id===questSel)+'" data-quest="'+esc(q.id)+'">'+
      '<span class="jr-meta r7-label"><span>'+esc(category(q))+'</span><span>'+esc(status(q))+'</span></span>'+
      '<span class="jr-name">'+esc(q.title)+'</span><span class="jr-summary">'+esc(q.summary||'')+'</span></button>').join('')||
      '<div class="r7-empty">'+esc(t(all.length?'journal.empty_filter':'journal.none'))+'</div>';
    let detail='<div class="r7-empty">'+esc(t('journal.select'))+'</div>';
    if(sel){
      const visibleStages=Quests.visibleStages(sel), knownLeads=Quests.knownLeads(sel);
      const steps=visibleStages.map((s,i)=>{
        const done=typeof s.completed==='boolean'?s.completed:sel.status==='done'||i<sel.stage;
        const current=!done&&(s.current??(i===sel.stage));
        return '<li class="'+(done?'past':current?'now':'')+'">'+(current?'<div class="r7-label">'+esc(t('journal.current'))+'</div>':'')+esc(s.text)+'</li>';
      }).join('');
      const leads=knownLeads.map(l=>'<li>'+
        (l.source?'<strong>'+esc(l.source)+'</strong>':'')+'<div>'+esc(l.text)+'</div>'+
        (l.knowledge?'<button class="r7-action" type="button" data-source="'+esc(l.knowledge)+'">'+esc(t('explore.source'))+'</button>':'')+'</li>').join('')+
        Quests.contextFacts({questId:sel.id,existingTexts:[sel.summary,...visibleStages.map(s=>s.text),...knownLeads.map(l=>l.text)]})
          .map(row=>'<li>'+esc(row.text)+'</li>').join('');
      detail='<div class="jr-meta r7-label"><span>'+esc(category(sel))+'</span><span class="r7-tag">'+esc(status(sel))+'</span></div>'+
        '<h3>'+esc(sel.title)+'</h3><p>'+esc(sel.summary||'')+'</p>'+
        (steps?'<h4 class="r7-label">'+esc(t('journal.stages'))+'</h4><ol class="jr-stages">'+steps+'</ol>':'')+
        (leads?'<h4 class="r7-label">'+esc(t('journal.leads'))+'</h4><ul class="jr-leads">'+leads+'</ul>':'');
    }
    pane.innerHTML='<div class="jr-tabs">'+tabs+'</div><div class="jr-cols">'+
      '<div class="jr-list r7-scroll" tabindex="0">'+rows+'</div><div class="jr-reader">'+
      '<button type="button" class="r7-action r7-mobile" data-jback="1">'+esc(t('explore.list'))+'</button>'+
      '<article class="jr-right r7-scroll" tabindex="0">'+detail+'</article></div></div>';
    pane.dataset.renderedSelection=questSel||'';
    const list=pane.querySelector('.jr-list'),right=pane.querySelector('.jr-right');
    if(list){list.scrollTop=positions.get(questFilter)||0;if(pane===journalList)bindJournalListWheel(list,()=>narrow()&&pane.dataset.page==='list');}
    if(right)right.scrollTop=positions.get('q:'+questSel)||0;
    pane.querySelector('[data-jback]')?.addEventListener('click',()=>backQuestPane(pane));
    pane.querySelectorAll('[data-quest]').forEach(b=>b.addEventListener('click',()=>{
      questSel=b.dataset.quest;
      renderQuests(pane);
      if(pane===journalList)ctx.onJournalSelection?.(!!pane.querySelector('[data-source]'));
      pane.dataset.page='detail';
      const reader=pane.querySelector('.jr-right');
      if(reader)reader.scrollTop=positions.get('q:'+questSel)||0;
      (narrow()?reader:pane.querySelector('[aria-current="true"]'))?.focus({preventScroll:true});
    }));
    pane.querySelectorAll('[data-source]').forEach(b=>b.addEventListener('click',()=>{
      if(Quests.knownLeads(sel).some(l=>l.knowledge===b.dataset.source))ctx.onCodex?.('knowledge:'+b.dataset.source);
    }));
  }

  /* ═══════════ РЮКЗАК ═══════════ */
  const bag = modal('inv', { size: 'narrow', title: t('inv.title') });
  bag.root.classList.add('r7-explore');
  bag.root.setAttribute('aria-label',t('inv.title'));
  bag.win.classList.add('r7-frame');
  bag.head.classList.add('r7-head');
  bag.head.querySelector('h2')?.classList.add('r7-title');
  bag.close.classList.add('r7-action');
  let gearPage='kit';
  let bagReturn=null, inspectOrigin=null, itemOrigin='pack';
  const sheetPositions=new Map();
  const tabNames={gear:'inv.tab_gear',grow:'inv.tab_grow',classes:'inv.tab_classes',talents:'inv.tab_talents',drone:'inv.tab_drone'};
  const gearPages={kit:'inv.gear',pack:'inv.bag',item:'inv.details'};
  const compactGear=()=>globalThis.matchMedia?.('(max-width:900px)')?.matches;
  const compactSheet=()=>globalThis.matchMedia?.('(max-width:800px)')?.matches;
  const bagStats = el('div', 'inv-stats');
  bagStats.id = 'invStats';
  bag.win.appendChild(bagStats);
  const bagPane = el('div', 'pane sel');
  bagPane.id = 'invList';
  bag.win.appendChild(bagPane);
  bag.win.appendChild(el('div', 'win-foot', t('inv.foot')));
  host.appendChild(bag.root);

  // Keep the inspector inside the mounted sheet. Going back must not apply
  // the pending choice or reset the member's tree selection.
  function inspectSheet(selector){
    if(!compactSheet())return false;
    const sheet=bagPane.querySelector('.inv-sheet');
    if(!sheet)return false;
    inspectOrigin={selector,top:inspectOrigin?.top??sheet.scrollTop};
    bagPane.dataset.inspect=invTab;
    sheet.scrollTop=0;
    bagPane.querySelector('[data-sheet-back]')?.focus({preventScroll:true});
    return true;
  }
  function leaveInspector(){
    if(!inspectOrigin)return;
    const {selector,top}=inspectOrigin;
    inspectOrigin=null;
    delete bagPane.dataset.inspect;
    // Remount from the preview to dismiss any uncommitted confirmation.
    renderInventory();
    const sheet=bagPane.querySelector('.inv-sheet');
    if(sheet)sheet.scrollTop=top;
    const origin=bagPane.querySelector(selector);
    origin?.focus({preventScroll:true});
    origin?.scrollIntoView?.({block:'nearest'});
  }
  function switchGearPage(page){
    lastTap=null;
    if(page==='item'&&gearPage!=='item')itemOrigin=gearPage;
    gearPage=page;
    renderInventory();
    bagPane.querySelector('[data-page="'+page+'"]')?.focus({preventScroll:true});
  }
  function backToItems(){
    switchGearPage(itemOrigin);
    const source=itemOrigin==='kit'?'[data-doll]':'[data-inv]';
    const button=Array.from(bagPane.querySelectorAll(source)).find(n=>
      itemOrigin==='kit'?n.dataset.doll===invSlot:n.dataset.inv===invSel);
    button?.focus({preventScroll:true});
    button?.scrollIntoView?.({block:'nearest'});
  }
  bag.root.addEventListener('keydown',event=>{
    if(event.altKey||event.ctrlKey||event.metaKey)return;
    if(event.code==='KeyI'||event.key==='Escape'){
      event.preventDefault();event.stopPropagation();
      if(event.repeat)return;
      if(event.key==='Escape'&&compactSheet()&&inspectOrigin)leaveInspector();
      else if(event.key==='Escape'&&invTab==='gear'&&compactGear()&&gearPage==='item')backToItems();
      else close('inv');
      return;
    }
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
    const button=event.target.closest?.('button');
    const key=['tab','page','filter','tt-rank'].find(k=>button?.hasAttribute('data-'+k));
    if(!key)return;
    const controls=Array.from(bagPane.querySelectorAll('[data-'+key+']')).filter(n=>!n.disabled);
    const i=controls.indexOf(button);
    if(i<0)return;
    event.preventDefault();event.stopPropagation();
    const next=event.key==='Home'?0:event.key==='End'?controls.length-1:
      (i+controls.length+(event.key==='ArrowLeft'?-1:1))%controls.length;
    if(i===next)return;
    controls[next].click();
    bagPane.querySelectorAll('[data-'+key+']')[next]?.focus({preventScroll:true});
  });

  const invList = () => Object.keys(State.inv || {})
    .filter((id) => (State.inv[id] || 0) > 0 && ITEMS[id])
    .map((id) => ({ id, count: State.inv[id], ...ITEMS[id] }));
  const invArt=createInventoryArtLoader();
  const invGlyph = (it) => deferredInventoryIcon(it, Combat.spec(it?.id));
  const invTypeLabel = (it) => inventoryKind(it)==='consumable' ? t('inv.filter_consumable') : (INV_TYPES[inventoryKind(it)] || (it.quest ? t('item.quest_badge') : t('filter.other')));
  const invMatch = (it, f) => {
    if (f === 'all') return true;
    return inventoryKind(it) === f;
  };

  /* ═══════════ ХАРАКТЕРИСТИКИ ПРЕДМЕТА ═══════════
     Числа — assets/data/combat.json через Combat (src/core.js), подписи —
     ключи assets/data/lang/ru.json. Одни и те же строки идут в карточку
     предмета и во всплывающую подсказку: два вида одного списка быть не должно. */
  /* точность — всегда со знаком: +2 / -1 / +0 (знак нуля тоже виден) */
  const signed = (n) => { const v = Number(n) || 0; return v >= 0 ? '+' + v : String(v); };

  /** Числовые характеристики каталога экипировки (без динамических эффектов EQ-02). */
  function equipmentStats(it) {
    if (!it.equipment) return [];
    const rows = [];
    if (Number.isFinite(it.def)) rows.push([t('inv.defense'), signed(it.def)]);
    if (Number.isFinite(it.dr)) rows.push([t('combat.dr'), signed(it.dr)]);
    if (Number.isFinite(it.initiative) && it.initiative !== 0) rows.push([t('inv.initiative'), signed(it.initiative)]);
    for (const [type, value] of Object.entries(it.resist || {})) {
      if (!Number.isFinite(Number(value)) || !Number(value)) continue;
      rows.push([t('combat.damage_type.' + type) || type, signed(value) + '%']);
    }
    for (const [key, value] of Object.entries(it.attrs || {})) {
      if (!Number.isFinite(Number(value)) || !Number(value)) continue;
      rows.push([t('attr.' + key) || key, signed(value)]);
    }
    if (it.rarity === 'rare') rows.push([t('inv.rarity'), t('inv.rarity.rare')]);
    return rows;
  }

  /** Пары «подпись → значение» для карточки и подсказки; пусто — нет данных. */
  function itemStats(it) {
    const s = Combat.spec(it.id);
    if (s) {
      if (s.kind === 'weapon') {
        return [
          [t('inv.damage'), Combat.damageLabel(s)],
          [t('combat.range'), t('combat.meters', { n: s.range })],
          [t('combat.acc'), signed(s.acc)],
          [t('combat.damage_type_label'), t('combat.damage_type.'+s.damageType)||s.damageType],
          ...(s.manufacturer?[[t('inv.manufacturer'),s.manufacturer]]:[]),
          [t('combat.band'), t(BAND_LABEL[s.band]) || s.band || ''],
        ];
      }
      return [
        [t('inv.defense'), String(s.def || 0)],
        [t('combat.dr'), String(s.dr || 0)],
        ...equipmentStats(it),
      ];
    }
    return equipmentStats(it);
  }

  const itemSubtypeLabel = (it) => {
    const subtype = it.suitType || it.layerType;
    return subtype ? (t('equip.type.' + subtype) || subtype) : '';
  };
  const itemKindLabel = (it) => [invTypeLabel(it), itemSubtypeLabel(it),
    it.rarity === 'rare' ? t('inv.rarity.rare') : ''].filter(Boolean).join(' · ');

  /** Куда надевается: рука выбирается при надевании, двуручное — сразу обе. */
  function itemSlotLabel(it) {
    const hands = Combat.hands(it.id);
    if (hands >= 1 || it.slot === 'handL' || it.slot === 'handR') return t('inv.slot_weapon');
    if (it.slot === 'accessory') return t('slot.accessory1') + ' / ' + t('slot.accessory2');
    return t(SLOT_LABEL[it.slot]) || it.slot || '';
  }

  /** Блок характеристик: те же чипы в карточке (detail__stats) и в подсказке. */
  function statsHTML(it, cls) {
    const rows = itemStats(it);
    if (!rows.length) return '';
    return '<div class="' + cls + '">' + rows.map(([k, v]) => '<span class="detail__stat">'
      + esc(k) + ' <b>' + esc(v) + '</b></span>').join('') + '</div>';
  }

  function effectHTML(it, cls) {
    if (!it.effect) return '';
    return '<p class="' + cls + '"><span>' + esc(t('inv.effect')) + '</span> ' + esc(it.effect) + '</p>';
  }

  function compatPenaltyHtml(eq, titleKey) {
    if (!eq || !eq.compatibility?.mismatch) return '';
    const p = eq.compatibility.penalty || {};
    const chips = [];
    for (const [key, value] of Object.entries(p.attrs || {})) {
      if (Number(value)) chips.push(t('inv.penalty_attr', { attr: t('attr.' + key) || key, value: signed(value) }));
    }
    if (Number(p.ap)) chips.push(t('inv.penalty_ap', { value: signed(p.ap) }));
    if (Number(p.initiative)) chips.push(t('inv.penalty_initiative', { value: signed(p.initiative) }));
    if (Number(p.defense)) chips.push(t('inv.penalty_defense', { value: signed(p.defense) }));
    if (Number(p.resistPP)) chips.push(t('inv.penalty_resist', { value: signed(p.resistPP) }));
    if (eq.compatibility.setBonusesDisabled) chips.push(t('inv.penalty_set_off'));
    return '<div class="penaltybox"><div class="penaltybox__title">' + esc(t(titleKey)) + '</div>'
      + '<div class="penaltybox__chips">' + chips.map((c) => '<span>' + esc(c) + '</span>').join('') + '</div></div>';
  }

  function setBoxHtml(setId, eq, fold = false) {
    if (!setId || !eq) return '';
    const set = eq.sets?.[setId];
    if (!set) return '';
    const name = t('set.' + setId + '.name') || setId;
    const rows = [3, 4, 5, 6].map((threshold) => {
      const cell = set.thresholds?.[threshold];
      const reached = !!cell?.reached;
      const active = !!cell?.active;
      const status = active ? t('inv.set_active') : reached ? t('inv.set_disabled') : t('inv.set_inactive');
      const cls = active ? ' is-active' : reached ? ' is-reached' : '';
      return '<div class="setline' + cls + '"><span class="setline__n">' + threshold + '</span>'
        + '<span class="setline__d">' + esc(t('set.' + setId + '.t' + threshold) || '') + '</span>'
        + '<span class="setline__s">' + esc(status) + '</span></div>';
    }).join('');
    const tag = fold ? 'details' : 'div';
    const head = fold ? 'summary' : 'div';
    return '<' + tag + ' class="setbox' + (set.disabled ? ' is-disabled' : '') + '">'
      + '<' + head + ' class="setbox__head"><b>' + esc(name) + '</b><span>' + esc(t('inv.set_count', { n: set.count })) + '</span></' + head + '>'
      + (set.disabled ? '<div class="setbox__off">' + esc(t('inv.set_mismatch')) + '</div>' : '')
      + rows + '</' + tag + '>';
  }

  function previewFor(it,gear,attrs,level,slot) {
    if (!it || !it.equipment || !it.slot) return null;
    const hands = Combat.hands(it.id);
    if (hands >= 1 || it.slot === 'handL' || it.slot === 'handR') return null;
    const projected=gearWithItem(gear,it.id,slot);
    if(slot&&projected[slot]!==it.id)return null;
    return computeEquipment(projected,attrs,level);
  }

  function effectiveAttrsHtml(eq, baseAttrs) {
    return ATTR_KEYS.map((key) => {
      const base = Number(baseAttrs?.[key] ?? 2);
      const eff = Number(eq?.attrs?.[key] ?? base);
      const delta = eff - base;
      return '<div class="effattr"><span>' + esc(t('attr.' + key) || key) + '</span><b>' + eff
        + (delta ? ' <i class="' + (delta > 0 ? 'up' : 'down') + '">' + esc(signed(delta)) + '</i>' : '') + '</b></div>';
    }).join('');
  }

  /* Кнопки действия в карточке. Одноручное можно взять в любую руку — поэтому
     две кнопки: выбор руки и есть «куда надеть». Двуручное занимает обе. */
  function actionButtons(it, target) {
    if(!target.canAct&&(it.slot||it.use||DRONE_DATA.chassis[it.id]))return '<span class="detail__note">'+esc(t('inv.member_turn_wait'))+'</span>';
    const btn = (label, slot) => '<button class="btn btn--primary" type="button"'
      + ' data-equip="' + esc(it.id) + '"' + (slot ? ' data-slot="' + slot + '"' : '') + '>'
      + esc(label) + '</button>';
    if (it.quest) return '';
    if(DRONE_DATA.chassis[it.id]&&!target.inBattle)return '<button type="button" class="btn btn--primary" data-drone-equip="'+esc(it.id)+'">'+esc(t('inv.equip'))+'</button>';
    if (!it.slot) {
      return it.use
        ? '<button class="btn btn--primary" type="button" data-use="' + esc(it.id) + '">' + esc(t('inv.use')) + '</button>'
        : '';
    }
    const hands = Combat.hands(it.id);
    if (hands >= 1 || it.slot === 'handL' || it.slot === 'handR') {
      if(target.inBattle)return '<span class="detail__note">'+esc(t('inv.weapon_locked'))+'</span>';
      if(['handR','handL'].includes(invSlot))return btn(t(invSlot==='handR'?'inv.equip_right':'inv.equip_left'),invSlot);
      return btn(t('inv.equip_right'), 'handR') + btn(t('inv.equip_left'), 'handL');
    }
    if (it.kind === 'accessory' || it.slot === 'accessory') {
      if(['accessory1','accessory2'].includes(invSlot))return btn(t('inv.equip_to',{slot:t(SLOT_LABEL[invSlot])}),invSlot);
      return btn(t('inv.equip_to', { slot: t('slot.accessory1') }), 'accessory1')
        + btn(t('inv.equip_to', { slot: t('slot.accessory2') }), 'accessory2');
    }
    return btn(t('inv.equip'));
  }

  /* ═══════════ ПОДСКАЗКА ПРИ НАВЕДЕНИИ ═══════════
     Одна на окно рюкзака: тело в document.body, чтобы clip-path и opacity окна
     её не резали. Позиция — рядом с курсором, край экрана — предел. */
  const tip = el('div', 'inv-tip');
  tip.hidden = true;
  document.body.appendChild(tip);

  function tipMove(x, y) {
    const r = tip.getBoundingClientRect();
    const left = Math.min(x + TIP_GAP, window.innerWidth - r.width - TIP_GAP);
    const top = Math.min(y + TIP_GAP, window.innerHeight - r.height - TIP_GAP);
    tip.style.left = Math.max(TIP_GAP, left) + 'px';
    tip.style.top = Math.max(TIP_GAP, top) + 'px';
  }
  function tipShow(it, x, y) {
    if (!it) return;
    const kind = itemKindLabel(it) || '';
    const slot = it.slot ? itemSlotLabel(it) : '';
    tip.innerHTML = '<div class="inv-tip__name">' + esc(it.name) + '</div>'
      + '<div class="inv-tip__type">' + esc([kind, slot].filter(Boolean).join(' · ')) + '</div>'
      + (it.desc ? '<p class="inv-tip__desc">' + esc(it.desc) + '</p>' : '')
      + effectHTML(it, 'inv-tip__effect')
      + statsHTML(it, 'inv-tip__stats');
    tip.hidden = false;
    tipMove(x, y);
  }
  function tipHide() { tip.hidden = true; }

  /* Подсказка вешается на узел одинаково: и на клетку рюкзака, и на слот
     экипировки. Вещь берётся лениво (itemOf), поэтому один и тот же код
     годится и для списка, и для надетого предмета. */
  function bindTip(node, itemOf) {
    node.addEventListener('pointerenter', (e) => {if(e.pointerType!=='touch')tipShow(itemOf(), e.clientX, e.clientY);});
    node.addEventListener('pointermove', (e) => { if (!tip.hidden) tipMove(e.clientX, e.clientY); });
    node.addEventListener('pointerleave', tipHide);
  }

  function comparisonHtml(before,after){
    const changes=equipmentChanges(before,after,ATTR_KEYS);
    if(!changes.length)return '<div class="inv-compare"><h4>'+esc(t('inv.change'))+'</h4><p>'+esc(t('inv.no_stat_change'))+'</p></div>';
    return '<div class="inv-compare"><h4>'+esc(t('inv.change'))+'</h4>'+changes.map(c=>{
      const bonus=c.kind==='bonus';
      const label=c.kind==='attr'?t('attr.'+c.key):c.kind==='hp'?t('inv.hp'):
        c.kind==='stat'?t('inv.compare_'+c.key):c.kind==='resist'?t('combat.damage_type.'+c.key):t('set.'+c.key+(bonus?'.t'+c.threshold:'.name'));
      const value=(n,eq)=>!bonus?(String(n)+(c.kind==='resist'?'%':'')):t(n?'inv.set_active':
        eq.sets?.[c.key]?.thresholds?.[c.threshold]?.reached?'inv.set_disabled':'inv.set_inactive');
      return '<div class="inv-diff"><span>'+esc(label)+'</span><b>'+esc(value(c.before,before))+
        ' → <em class="'+(c.after>c.before?'up':'down')+'">'+esc(value(c.after,after))+'</em></b></div>';
    }).join('')+'</div>';
  }
  function rememberSheet(){
    for(const node of bagPane.querySelectorAll('[data-scroll]')){
      if(node.clientHeight)sheetPositions.set(node.dataset.scroll,node.scrollTop);
    }
  }
  function renderInventory() {
    invArt.stop();
    if(!inspectOrigin)rememberSheet();
    inspectOrigin=null;
    delete bagPane.dataset.inspect;
    tipHide();
    const focused=document.activeElement;
    const focusKey=focused&&bagPane.contains?.(focused)?['tab','filter','member-step','inv','doll','page','spend','open-drone','use','equip-set','dr-module','ct-skill','ct-class','tt-node','dr-install']
      .find(key=>focused.hasAttribute('data-'+key)):null;
    const party=(ctx.api?.()?.party||[]).map(m=>m.id).filter(id=>Items.member(id));
    if(invMember&&!party.includes(invMember))invMember=null;
    const target=selectedTarget();
    const {p,id:memberId}=target;
    const all = invList();
    const gear = all.filter((it) => !it.quest);
    const quest = all.filter((it) => it.quest);
    const memberGear = normalizeGear(Items.gearOf(memberId) || {});
    const arrow=(n,key)=>'<button class="btn" type="button" data-member-step="'+n+'" aria-label="'+esc(t(key))+'"'+
      (party.length<2?' disabled':'')+'>'+(n<0?'‹':'›')+'</button>';
    const nav='<div class="inv-nav"><div class="inv-member" role="group" aria-label="'+esc(t('inv.active_member'))+'">'+arrow(-1,'inv.previous_member')+
      '<div aria-live="polite" aria-atomic="true"><strong>'+esc(p.name||'')+'</strong><small>'+esc(t('inv.level'))+' '+p.level+' · '+
      Math.max(1,party.indexOf(memberId)+1)+' / '+Math.max(1,party.length)+'</small></div>'+arrow(1,'inv.next_member')+'</div>'+
      '<div class="inv-tabs" role="group" aria-label="'+esc(t('inv.title'))+'">'+Object.entries(tabNames).map(([key,title])=>
        '<button type="button" class="itab'+(invTab===key?' on':'')+'" data-tab="'+key+'" aria-pressed="'+(invTab===key)+'">'+esc(t(title))+
        (key==='gear'?' <b>'+gear.length+'</b>':key==='grow'?' <b>'+(p.points||0)+'</b>':'')+'</button>').join('')+'</div></div>';
    const scrollKey=key=>esc(memberId+':'+key);
    bagStats.hidden=invTab!=='gear';
    bagPane.dataset.tabView=invTab;
    bagPane.dataset.gearPage=gearPage;
    let visible=[];
    if(invTab!=='gear'){
      const back=invTab==='grow'?'':'<button class="inv-sheet-back r7-action" type="button" data-sheet-back="1">'+esc(t('inv.back_'+invTab))+'</button>';
      bagPane.innerHTML=nav+back+'<div class="inv inv-sheet r7-scroll" tabindex="0" data-scroll="'+scrollKey(invTab)+'"></div>';
      bagPane.querySelector('[data-sheet-back]')?.addEventListener('click',leaveInspector);
    }else{
    const equipment = computeEquipment(memberGear, p.attrs || {},p.level);
    if(wornSlot&&!Items.equipped(wornSlot,memberId))wornSlot=null;
    if (!invSel || !all.some((it) => it.id === invSel && invMatch(it,invFilter))) invSel = all.find(it=>invMatch(it,invFilter))?.id||null;

    const box = (v, l,extra='') => '<div class="statbox"><div class="statbox__v">' + esc(v) + '</div><div class="statbox__l">' + esc(l) + (extra?'<span>'+esc(extra)+'</span>':'')+'</div></div>';
    const primary=Items.equipped('handR',memberId);
    const shownMax = Number.isFinite(p.hpMax) ? p.hpMax : equipment.hpMax;
    bagStats.innerHTML = box(Math.round(p.hp) + ' / ' + shownMax, t('inv.hp'))
      + box(Items.damage(memberId),t('inv.damage'),ITEMS[primary]?.name||t('inv.no_weapon'))
      + box(Items.defense(memberId),t('inv.base_defense'),ITEMS[memberGear.body]?.name||t('inv.no_armor'))
      + box(String(p.credits), t('inv.credits'));

    const doll = (slot, label, big) => {
      const id = Items.equipped(slot,memberId);
      const it = id ? ITEMS[id] : null;
      /* data-doll — ключ слота: по нему подсказка находит надетую вещь в ITEMS */
      return '<button type="button" class="slot' + (big ? ' slot--big' : '') + (it ? ' slot--filled' : '') + (invSlot===slot?' slot--selected':'')
        + '" data-doll="' + esc(slot) + '" aria-pressed="' +(invSlot===slot)+'">'
        + '<span class="slot__label">' + label + '</span>'
        + '<span class="slot__glyph">' + (it ? invGlyph({...it,id}) : inventoryIcon({kind:slotFilter(slot)})) + '</span>'
        + '<span class="' + (it ? 'slot__name' : 'slot__empty') + '">' + (it ? esc(it.name) : t('inv.empty')) + '</span></button>';
    };

    const chips = INV_FILTERS.map(([k, label]) => '<button class="chip' + (invFilter === k ? ' on' : '')
      + '" type="button" aria-pressed="'+(invFilter===k)+'" data-filter="' + k + '">' + esc(label) + '</button>').join('');

    visible = all.filter((it) => invMatch(it, invFilter));
    const cells = [];
    for (let i = 0; i < Math.max(BAG_SIZE,visible.length); i += 1) {
      const it = visible[i];
      cells.push(it
        ? '<button class="bcell bcell--filled' + (!wornSlot&&it.id === invSel ? ' bcell--sel' : '') + '" type="button" aria-pressed="'+(!wornSlot&&it.id===invSel)+'" data-inv="' + esc(it.id) + '"' + (it.set && equipment.sets?.[it.set]?.count>0?' data-set-match="'+esc(it.set)+'" aria-description="'+esc(t('inv.match'))+'"':'') + '>'
          + '<span class="bcell__n">' + String(i + 1).padStart(2, '0') + '</span>'
          + '<span class="bcell__glyph">' + invGlyph(it) + '</span><span class="bcell__name">' + esc(it.name) + '</span>'
          + (it.count > 1 ? '<span class="bcell__count">×' + it.count + '</span>' : '') + '</button>'
        : '<div class="bcell" aria-hidden="true"><span class="bcell__n">' + String(i + 1).padStart(2, '0') + '</span></div>');
    }

    const wornId=wornSlot&&Items.equipped(wornSlot,memberId);
    const sel = wornId ? {id:wornId,...ITEMS[wornId]} : all.find((it) => it.id === invSel) || null;
    const setPlan=sel?.set?planSetEquip(sel.set,memberGear,State.inv):[];
    const accessory=sel?.kind==='accessory'||sel?.slot==='accessory';
    const slots=accessory&&!invSlot&&(memberGear.accessory1||memberGear.accessory2)
      ?['accessory1','accessory2']:[invSlot];
    const previewBlock = !sel||wornSlot?'':slots.map(slot=>{
      const preview=previewFor(sel,memberGear,p.attrs||{},p.level,slot);
      if(!preview)return '';
      const destination=slot||chooseEquipSlot(sel,memberGear);
      const replaced=ITEMS[memberGear[destination]];
      const context=t(SLOT_LABEL[destination])+' · '+p.name;
      return '<section class="previewbox" aria-label="'+esc(context)+'"><div class="r7-label">'+esc(context)+'</div>'+
        '<div class="inv-replaced">'+esc(replaced?.name||t('inv.empty'))+' → <strong>'+esc(sel.name)+'</strong></div>'+
        comparisonHtml(equipment,preview)+compatPenaltyHtml(preview,'inv.penalty_title')+
        '<div class="previewbox__hp">'+esc(t('inv.after_install',{hp:preview.hpMax}))+'</div>'+
        (sel.set?setBoxHtml(sel.set,preview,true):'')+'</section>';
    }).join('');
    // Порядок фокуса совпадает с порядком действий на карточке.
    const actions = !sel ? '' : '<div class="detail__btns">'
      + (wornSlot ? (target.canAct&&!(target.inBattle&&['handR','handL'].includes(wornSlot))?'<button type="button" class="btn btn--primary" data-unequip="'+esc(wornSlot)+'">'+esc(t('inv.unequip'))+'</button>':'') : actionButtons(sel,target))
      + (wornSlot?'':sel.quest ? '<span class="detail__note">' + esc(t('inv.quest_note')) + '</span>'
        : '<button class="btn" type="button" data-drop="' + esc(sel.id) + '"'+(!target.canAct||target.inBattle?' disabled':'')+'>' + esc(t('inv.drop')) + '</button>')
      + (sel.set&&setPlan.length?'<button type="button" data-equip-set="'+esc(sel.set)+'" class="btn btn--primary"'+(!target.canAct?' disabled':'')+'>'+esc(t('inv.equip_set',{n:setPlan.length}))+'</button>':'')
      + '</div>';
    const detail = sel ? '<div class="detail"><div class="detail__top"><span class="detail__glyph">' + invGlyph(sel) + '</span>'
      + '<div class="detail__head"><div class="detail__type">' + esc(itemKindLabel(sel)) + '</div>'
      + '<h3 class="detail__name">' + esc(sel.name) + '</h3></div></div>'
      + actions + previewBlock
      + (sel.desc && !(sel.use && sel.desc === '+' + sel.use.hp + ' HP')
        ? '<p class="detail__desc">' + esc(sel.desc) + '</p>' : '')
      + effectHTML(sel, 'detail__effect')
      + statsHTML(sel, 'detail__stats')
      + (sel.slot ? '<div class="detail__slot">' + esc(t('inv.slot')) + ' <b>' + esc(itemSlotLabel(sel)) + '</b></div>' : '')
      + (wornId&&sel.set?setBoxHtml(sel.set,equipment):'')
      + (sel.use && sel.use.hp ? '<div class="detail__stat">' + esc(t('inv.heal')) + ' <b>+' + sel.use.hp + ' HP</b></div>' : '')
      + '</div>'
      : '<div class="detail detail--empty">' + esc(t(all.length?'inv.filter_empty':'inv.bag_empty')) + '</div>';

    const memberSets = Object.values(equipment.sets || {}).filter((set) => set.count > 0);
    const sideSets = memberSets.length
      ? memberSets.map((set) => setBoxHtml(set.id, equipment)).join('')
      : '<div class="hint">' + esc(t('inv.bonus_none')) + '</div>';

    const questRows = quest.length ? quest.map((it) => '<div class="qrow">'
      + '<span class="qrow__glyph">' + invGlyph(it) + '</span>'
      + '<div class="qrow__main"><div class="qrow__t">' + esc(it.name) + '</div>'
      + '<div class="qrow__s">' + esc(it.desc || '') + '</div></div>'
      + '<span class="qrow__badge">' + invTypeLabel(it) + '</span></div>').join('')
      : '<div class="empty">' + esc(t('inv.quest_none')) + '</div>';

    const switcher='<div class="inv-pages">'+Object.entries(gearPages).map(([key,label])=>
      '<button type="button" class="chip" data-page="'+key+'" aria-pressed="'+(key===gearPage)+'">'+esc(t(label))+'</button>').join('')+'</div>';
    bagPane.innerHTML=nav+switcher+'<div class="inv"><section class="inv__left r7-scroll" aria-label="'+esc(t('inv.gear'))+'" tabindex="0" data-scroll="'+scrollKey('kit')+'">'
      + '<div class="sec"><span>'+esc(t('inv.gear'))+'</span><span>'+esc(t('inv.slot_hint'))+'</span></div>'
      + '<div class="doll doll--rpg">'
      + doll('head',t('slot.head')) + doll('body',t('slot.body'),true)
      + doll('handR',t('slot.arm_right'),true) + doll('handL',t('slot.arm_left'),true)
      + doll('implant',t('slot.implant')) + doll('layer',t('slot.layer'))
      + doll('accessory1',t('slot.accessory1')) + doll('accessory2',t('slot.accessory2'))
      + doll('belt',t('slot.belt')) + droneSlotHtml(Items.drone(memberId)) + '</div>'
      + '<div class="side-card"><div class="side-card__title">' + esc(t('inv.set_bonus_title')) + '</div>'
      + sideSets
      + compatPenaltyHtml(equipment, 'inv.penalty_title')
      + '<div class="side-card__sub">' + esc(t('inv.effective_attrs')) + '</div>'
      + '<div class="effattrs">' + effectiveAttrsHtml(equipment, p.attrs || {}) + '</div>'
      + '<div class="effhp">' + esc(t('inv.effective_hp', { hp: equipment.hpMax })) + '</div>'
      + '<div class="kv"><dt>' + esc(t('inv.member')) + '</dt><dd>' + esc(p.name || '') + '</dd>'
      + '<dt>' + esc(t('inv.level')) + '</dt><dd>' + p.level + '</dd>'
      + '<dt>' + esc(t('inv.access')) + '</dt><dd>' + (p.access ?? 1) + '</dd></div></div>'
      + '</section><section class="inv__right r7-scroll" aria-label="'+esc(t('inv.bag'))+'" tabindex="0" data-scroll="'+scrollKey('pack:'+invFilter)+'">'
      + '<div class="sec"><span>' + esc(t('inv.bag')) + '</span><span>' + visible.length + ' / '+all.length+'</span></div>'
      + '<div class="chips" role="group" aria-label="'+esc(t('inv.filter_label'))+'">' + chips + '</div>'
      + (invSlot?'<div class="inv-slot-context">'+esc(t('inv.to_slot',{slot:t(SLOT_LABEL[invSlot])}))+'</div>':'')
      + (visible.length?'<div class="baggrid">' + cells.join('') + '</div>':'<div class="r7-empty">'+esc(t(all.length?'inv.filter_empty':'inv.bag_empty'))+'</div>')
      + '<div class="qsec"><div class="sec"><span>' + esc(t('inv.quest_head')) + '</span><span>'
      + quest.length + ' · ' + esc(t('inv.out_slots')) + '</span></div>' + questRows + '</div>'
      + '</section><aside class="inv__detail r7-scroll" aria-label="'+esc(t('inv.details'))+'" tabindex="0" data-scroll="'+scrollKey('item:'+(wornSlot||'bag')+':'+(sel?.id||''))+'">'
      + '<button type="button" class="inv-item-back r7-action" data-item-back="1">'+esc(t(itemOrigin==='kit'?'inv.gear':'inv.item_back'))+'</button>'
      + (wornSlot?'<div class="inv-slot-context">'+esc(t('inv.in_slot',{slot:t(SLOT_LABEL[wornSlot])}))+'</div>':'')
      + detail + '</aside></div>';
    bagPane.querySelector('[data-item-back]')?.addEventListener('click',backToItems);
    }

    /* подсказка живёт на клетке: ушла с неё — уходит и подсказка */
    bagPane.querySelectorAll('[data-page]').forEach(b=>b.addEventListener('click',()=>{
      switchGearPage(b.dataset.page);
    }));
    bagPane.querySelectorAll('[data-inv]').forEach((b) => {
      const it = visible.find((x) => x.id === b.dataset.inv) || all.find((x) => x.id === b.dataset.inv);
      bindTip(b, () => it);
      b.addEventListener('click', (e) => {
        const key='bag:'+memberId+':'+b.dataset.inv;
        const double=e?.pointerType!=='touch'&&e?.detail!==0&&!ctx.api?.()?.isTouch&&lastTap?.key===key&&Date.now()-lastTap.at<420;
        lastTap=double||e?.pointerType==='touch'||e?.detail===0?null:{key,at:Date.now()};
        invSel=b.dataset.inv;wornSlot=null;
        ctx.onInventorySelection?.(!!it?.slot);
        itemOrigin='pack';
        if(compactGear())gearPage='item';
        if(double&&target.canAct&&!target.inBattle&&DRONE_DATA.chassis[it?.id])coreHost().dispatch({name:'droneAction',payload:{memberId,action:{kind:'equip_new',item:it.id}}});
        else if(double&&target.canAct&&it?.slot){const slot=chooseEquipSlot(it,memberGear,invSlot);if(!(target.inBattle&&['handR','handL'].includes(slot))){const result=coreHost().dispatch({name:'itemEquip',payload:{id:it.id,slot,memberId}});if(result.ok)ctx.onTutorialAction?.('equipment');}}
        renderInventory();
      });
    });
    /* надетый предмет в слоте — та же карточка: имя, тип, описание,
       характеристики и слот. Вещь берётся из ITEMS по ключу слота. */
    bagPane.querySelectorAll('[data-doll]').forEach((n) => {
      const slot = n.dataset.doll;
      bindTip(n, () => {const id=Items.equipped(slot,memberId);return id?{id,...ITEMS[id]}:null;});
      n.addEventListener('click',e=>{const key='worn:'+memberId+':'+slot;
        const double=e?.pointerType!=='touch'&&e?.detail!==0&&!ctx.api?.()?.isTouch&&lastTap?.key===key&&Date.now()-lastTap.at<420;
        lastTap=double||e?.pointerType==='touch'||e?.detail===0?null:{key,at:Date.now()};
        setFilter(slotFilter(slot),slot);wornSlot=Items.equipped(slot,memberId)?slot:null;
        ctx.onInventorySelection?.(false);
        itemOrigin='kit';
        if(compactGear())gearPage=wornSlot?'item':'pack';
        if(double&&wornSlot&&target.canAct&&!(target.inBattle&&['handR','handL'].includes(slot))){
          coreHost().dispatch({name:'itemUnequip',payload:{slot,memberId}});wornSlot=null;
        }
        renderInventory();
      });
    });
    bagPane.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { setFilter(b.dataset.filter); lastTap=null; renderInventory(); }));
    bagPane.querySelectorAll('[data-member-step]').forEach(b=>b.addEventListener('click',()=>{
      invMember=party[(party.indexOf(memberId)+Number(b.dataset.memberStep)+party.length)%party.length];
      if(wornSlot&&gearPage==='item')gearPage='kit';
      wornSlot=null;lastTap=null;renderInventory();
    }));
    bagPane.querySelectorAll('[data-unequip]').forEach(b=>b.addEventListener('click',()=>{if(target.canAct){coreHost().dispatch({name:'itemUnequip',payload:{slot:b.dataset.unequip,memberId}});wornSlot=null;renderInventory();}}));
    bagPane.querySelectorAll('[data-drone-equip]').forEach(b=>b.addEventListener('click',()=>{if(selectedTarget().id===memberId&&selectedTarget().canAct&&!selectedTarget().inBattle)coreHost().dispatch({name:'droneAction',payload:{memberId,action:{kind:'equip_new',item:b.dataset.droneEquip}}});renderInventory();}));
    bagPane.querySelectorAll('[data-equip-set]').forEach(b=>b.addEventListener('click',()=>{
      const now=selectedTarget();
      if(now.canAct&&now.id===memberId){const result=coreHost().dispatch({name:'itemEquipSet',payload:{setId:b.dataset.equipSet,memberId}});if(result.ok)ctx.onTutorialAction?.('equipment');}
      wornSlot=null;renderInventory();
    }));
    bagPane.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => {
      const now=selectedTarget();
      if(!now.canAct||now.id!==memberId){renderInventory();return;}
      const r = coreHost().dispatch({ name: 'useItem', payload: { id: b.dataset.use,memberId } });
      if (r.ok) renderInventory();
    }));
    bagPane.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { lastTap=null;invTab = b.dataset.tab; renderInventory(); }));
    bagPane.querySelectorAll('[data-open-drone]').forEach(b=>b.addEventListener('click',()=>{lastTap=null;invTab='drone';renderInventory();}));
    /* рука приходит из data-slot: одноручное кладут в ту, которую выбрали */
    bagPane.querySelectorAll('[data-equip]').forEach((b) => b.addEventListener('click', () => {
      const now=selectedTarget();
      if(!now.canAct||now.id!==memberId){renderInventory();return;}
      const r = coreHost().dispatch({ name: 'itemEquip', payload: { id: b.dataset.equip, slot: b.dataset.slot || undefined, memberId } });
      if (r.ok){ctx.onTutorialAction?.('equipment');renderInventory();}
    }));
    bagPane.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', () => {
      const r = ctx.api?.()?.dropInventoryItem?.(b.dataset.drop,memberId);
      if (r?.ok) renderInventory();
    }));

    if (invTab === 'classes') {
      const grid = bagPane.querySelector('.inv');
      if (grid) mountClassTree(grid, {onInspect:inspectSheet,level:p.level, attrs:p.attrs, progression:p.progression||{}, canCommit:target.canGrow&&!target.inBattle, selection:classPreview.get(memberId), onSelect:choice=>classPreview.set(memberId,choice), onLearn:choice=>{const now=selectedTarget();if(!now.canGrow||now.inBattle||now.id!==memberId)return;const res=coreHost().dispatch({name:'chooseClassSkill',payload:{...choice,memberId}});if(res.ok){ctx.onTutorialAction?.('class_choice');renderInventory();}}});
      grid?.classList.remove('inv');
    }

    if (invTab === 'talents') {
      const grid=bagPane.querySelector('.inv');
      if(grid){grid.classList.remove('inv');mountTalentTree(grid,{onInspect:inspectSheet,state:talentPreview.get(memberId),progression:p.progression||{},level:p.level,attrs:p.attrs,canCommit:target.canGrow&&!target.inBattle,onChange:state=>talentPreview.set(memberId,state),onLearn:talentId=>{const now=selectedTarget();if(!now.canGrow||now.inBattle||now.id!==memberId)return;const res=coreHost().dispatch({name:'chooseTalent',payload:{talentId,memberId}});if(res.ok){ctx.onTutorialAction?.('talents');renderInventory();}}});}
    }

    if(invTab==='drone'){
      const grid=bagPane.querySelector('.inv');
      if(grid){grid.classList.remove('inv');mountLiveDroneLoadout(grid,{onInspect:inspectSheet,initial:dronePreview.get(memberId)||'ai1',onSelect:id=>dronePreview.set(memberId,id),getState:()=>{const now=selectedTarget();return {bay:State.droneBay,inv:State.inv,memberId,owner:p.name,talents:talentIds(p.progression),canEdit:now.canAct&&!now.inBattle&&now.id===memberId};},onAction:action=>{const now=selectedTarget();if(!now.canAct||now.inBattle||now.id!==memberId)return false;const res=coreHost().dispatch({name:'droneAction',payload:{memberId,action}});if(!res.ok&&res.ok!==undefined)toast(t('drone.action_failed'),'warn');if(res.ok)ctx.onTutorialAction?.('drones');return res.ok;},onBack:()=>{invTab='gear';renderInventory();}});}
    }

    /* вкладка «Развитие»: атрибуты и очки */
    if (invTab === 'grow') {
      const grid=bagPane.querySelector('.inv');
      if(grid) {
        grid.classList.remove('inv');
        grid.innerHTML=growthHtml({player:p,canGrow:target.canGrow,canSpend:target.canSpend,canChooseClass:target.canGrow&&!target.inBattle,needXp:CONFIG.player.levelXp(p.level),damage:Items.damage(memberId),defense:Items.defense(memberId)});
        grid.querySelector('[data-open-classes]')?.addEventListener('click',()=>{invTab='classes';renderInventory();});
      }
      bagPane.querySelectorAll('[data-spend]').forEach((b) => b.addEventListener('click', () => {
        const now=selectedTarget();
        if(!now.canSpend||now.id!==memberId){renderInventory();return;}
      const r = coreHost().dispatch({ name: 'spendProgress', payload: { attr: b.dataset.spend,memberId } });
        if (r.ok){ctx.onTutorialAction?.('growth');renderInventory();}
      }));
    }
    for(const node of bagPane.querySelectorAll('[data-scroll]'))node.scrollTop=sheetPositions.get(node.dataset.scroll)||0;
    const previous=focusKey&&Array.from(bagPane.querySelectorAll('[data-'+focusKey+']'))
      .find(n=>n.getAttribute('data-'+focusKey)===focused.getAttribute('data-'+focusKey));
    if(previous&&!previous.disabled&&previous.getClientRects().length)previous.focus({preventScroll:true});
    else if(focused&&focused!==document.body&&focused.isConnected===false){
      const next=invTab==='gear'&&compactGear()?bagPane.querySelector('[data-page="'+gearPage+'"]'):bagPane.querySelector('[data-tab="'+invTab+'"]');
      next?.focus({preventScroll:true});
    }
    if(invTab==='gear'&&isOpen('inv'))invArt.observe(bagPane);
  }

  /* ═══════════ ТЕРМИНАЛ ═══════════ */
  const term = modal('term', { size: 'wide', title: t('term.title') });
  const tabs = el('div', 'tabs');
  /* вкладка «КОДЕКС» ведёт в единственный кодекс слоя (src/ui2/codex.js) */
  const TAB_DEFS = [['codex', 'term.tab_codex'], ['log', 'term.tab_log'], ['quests', 'term.tab_quests'],
    ['diag', 'term.tab_diag'], ['systems', 'term.tab_systems'], ['map', 'term.tab_map']];
  const PANE_DEFS = TAB_DEFS.filter(([k]) => k !== 'codex');
  TAB_DEFS.forEach(([k, key], i) => {
    const b = el('button', 'tab' + (i === 0 ? ' sel' : ''), t(key));
    b.type = 'button';
    b.dataset.pane = k;
    b.addEventListener('click', () => selectTab(k));
    tabs.appendChild(b);
  });
  term.win.appendChild(tabs);

  const infoTabs=el('div','tabs arrival-info-tabs');infoTabs.style.display='none';
  term.win.appendChild(infoTabs);
  const infoPane=el('div','pane arrival-info-pane');term.win.appendChild(infoPane);
  let infoMode=false,infoTab='navigation',infoDestination='registration';
  term.win.addEventListener('click',e=>{
    const control=e.target.closest?.('[data-pane],[data-point],.tab');
    if(control&&!control.disabled)ctx.onTerminalSelection?.(control.dataset.pane||(control.dataset.point?'navigation':null));
  });
  function showArrivalInfo(id){
    const pages=arrivalPublicTerminal(State.flags,State.inv);const page=pages.find(p=>p.id===id)||pages[0];infoTab=page?.id||'locked';
    infoTabs.replaceChildren();
    infoTabs.style.display=page?'':'none';
    for(const p of pages){const b=el('button','tab'+(p.id===infoTab?' sel':''),t(p.title));b.type='button';b.dataset.pane=p.id;b.setAttribute('aria-pressed',String(p.id===infoTab));b.addEventListener('click',()=>{showArrivalInfo(p.id);infoTabs.querySelector('[data-pane="'+p.id+'"]')?.focus({preventScroll:true});});infoTabs.appendChild(b);}
    renderArrivalTerminal(infoPane,{page:infoTab,model:page?arrivalTerminalSchematic(LOCATIONS.loc_main,State.flags):null,selected:infoDestination,el,t,onSelect:(id)=>{infoDestination=id;showArrivalInfo('navigation');infoPane.querySelector('[data-point="'+id+'"]')?.focus({preventScroll:true});}});
  }
  const panes = {};
  PANE_DEFS.forEach(([k]) => {
    const p = el('div', 'pane' + (k === 'log' ? ' sel' : ''));
    p.id = 'pane' + k;
    panes[k] = p;
    term.win.appendChild(p);
  });

  /* журнал */
  const logList = el('div');
  logList.id = 'logList';
  panes.log.appendChild(logList);
  /* задания */
  const questList = el('div');
  questList.id = 'questList';
  panes.quests.appendChild(questList);
  /* диагностика */
  const diagBtn = el('button', 'btn btn--primary btn--block', t('term.diag_btn'));
  diagBtn.type = 'button';
  diagBtn.id = 'diagBtn';
  const diagBar = el('div');
  diagBar.id = 'diagBar';
  const diagFill = el('div');
  diagFill.id = 'diagFill';
  diagBar.appendChild(diagFill);
  const diagList = el('div');
  diagList.id = 'diagList';
  panes.diag.appendChild(diagBtn);
  panes.diag.appendChild(diagBar);
  panes.diag.appendChild(diagList);
  /* системы */
  const sysRows = [
    ['night', 'term.night', 'term.night_sub'],
    ['alarm', 'term.alarm', 'term.alarm_sub'],
    ['save', 'term.save', 'term.save_sub'],
    ['transfer', 'term.transfer', 'term.transfer_sub'],
    ['newgame', 'term.newgame', 'term.newgame_sub'],
  ];
  const sysRow = (name, sub) => {
    const row = el('div', 'sys-row');
    const box = el('span', 's-name', name);
    box.appendChild(el('span', 's-sub', sub));
    row.appendChild(box);
    return row;
  };
  const sys = {};
  sysRows.forEach(([id, nameKey, subKey]) => {
    const row = sysRow(t(nameKey), t(subKey));
    row.id = 'sys-' + id;
    sys[id] = row;
    panes.systems.appendChild(row);
  });
  const nightSwitch = el('span', 'switch');
  const nightInput = el('input');
  nightInput.type = 'checkbox';
  nightInput.id = 'nightSwitch';
  nightSwitch.appendChild(nightInput);
  nightSwitch.appendChild(el('i'));
  sys.night.appendChild(nightSwitch);
  const alarmBtn = el('button', 'btn', t('term.alarm_run'));
  alarmBtn.type = 'button';
  alarmBtn.id = 'alarmBtn';
  sys.alarm.appendChild(alarmBtn);
  const saveBtn = el('button', 'btn', t('term.save_btn'));
  saveBtn.type = 'button';
  saveBtn.id = 'saveBtn';
  const loadBtn = el('button', 'btn', t('term.load_btn'));
  loadBtn.type = 'button';
  loadBtn.id = 'loadBtn';
  sys.save.appendChild(saveBtn);
  sys.save.appendChild(loadBtn);
  const exportBtn = el('button', 'btn', t('term.export_btn'));
  exportBtn.type = 'button';
  exportBtn.id = 'exportBtn';
  const importBtn = el('button', 'btn', t('term.import_btn'));
  importBtn.type = 'button';
  importBtn.id = 'importBtn';
  const importFile = el('input');
  importFile.type = 'file';
  importFile.id = 'importFile';
  importFile.accept = 'application/json';
  importFile.hidden = true;
  sys.transfer.appendChild(exportBtn);
  sys.transfer.appendChild(importBtn);
  sys.transfer.appendChild(importFile);
  const newGameBtn = el('button', 'btn btn--danger', t('term.newgame_btn'));
  newGameBtn.type = 'button';
  newGameBtn.id = 'newGameBtn';
  sys.newgame.appendChild(newGameBtn);
  /* схема */
  const mapCanvas = el('canvas');
  mapCanvas.id = 'mapCanvas';
  mapCanvas.width = 640;
  mapCanvas.height = 420;
  panes.map.appendChild(mapCanvas);
  panes.map.appendChild(el('div', 'map-cap', t('term.map_cap')));
  /* подвал */
  const foot = el('div', 'win-foot');
  foot.appendChild(el('span', null, t('term.foot_prefix') + ' '));
  const termAccess = el('span', null, '1');
  termAccess.id = 'termAccess';
  foot.appendChild(termAccess);
  foot.appendChild(el('span', null, ' · ' + t('term.foot_suffix')));
  term.win.appendChild(foot);
  host.appendChild(term.root);

  function renderLog() {
    logList.innerHTML = State.log.map((e) => '<div class="log-row"><span class="lt">' + esc(e.t) + '</span>'
      + '<span class="tag ' + esc(e.tag) + '">' + esc(e.tag) + '</span>'
      + '<span class="lx">' + esc(e.text) + '</span></div>').join('');
  }

  function selectTab(id) {
    /* вкладка «КОДЕКС» открывает единственный кодекс слоя и не дублирует его */
    if (id === 'codex') { close('term'); ctx.onCodex?.(); return; }
    tabs.querySelectorAll('.tab').forEach((b) => b.classList.toggle('sel', b.dataset.pane === id));
    Object.keys(panes).forEach((k) => panes[k].classList.toggle('sel', k === id));
    if (id === 'log') renderLog();
    if (id === 'quests') { questList.classList.add('r7-explore');renderQuests(questList); }
  }

  let diagToken = 0;
  function setStatus(mode) { alarmBtn.disabled = mode === 'alarm'; }
  function runDiagnostics() {
    const tk = ++diagToken;
    diagBtn.disabled = true;
    diagFill.style.width = '0%';
    diagList.innerHTML = '';
    setStatus('diag');
    log('SYS', t('term.diag_started'));
    sfx('beep');
    let i = 0;
    const next = () => {
      if (tk !== diagToken) return;
      if (i < DIAG_STEPS.length) {
        const row = el('div', 'diag-line');
        row.innerHTML = '<span>' + esc(DIAG_STEPS[i]) + '</span><span class="st">' + esc(t('term.checking')) + '</span>';
        diagList.appendChild(row);
        setTimeout(() => {
          if (tk !== diagToken) return;
          row.classList.add('ok');
          row.querySelector('.st').textContent = t('term.check_ok');
          diagFill.style.width = ((i + 1) / DIAG_STEPS.length * 100) + '%';
          sfx('blip');
          i += 1;
          next();
        }, DIAG_MIN_MS + Math.random() * DIAG_JITTER_MS);
      } else {
        diagBtn.disabled = false;
        setStatus('online');
        sfx('chord');
        log('OK', t('term.diag_ok'));
        ctx.toast?.(t('term.diag_done'), 'ok');
        renderQuests();
      }
    };
    next();
  }

  diagBtn.addEventListener('click', runDiagnostics);
  nightInput.addEventListener('change', (e) => ctx.api()?.setNight(e.target.checked));
  alarmBtn.addEventListener('click', () => ctx.api()?.startAlarm());
  saveBtn.addEventListener('click', () => ctx.onSaveSlots?.('save'));
  loadBtn.addEventListener('click', () => ctx.onSaveSlots?.('load'));
  exportBtn.addEventListener('click', () => ctx.api()?.exportSave());
  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      ctx.onSaveSlots?.('import',String(r.result));
    };
    r.readAsText(f);
    e.target.value = '';
  });
  newGameBtn.addEventListener('click', () => { close('term'); ctx.onNewGame?.(); });

  /* ═══════════ ОБ ИГРЕ ═══════════ */
  const credits = modal('credits', { size: 'wide', title: t('credits.title') });
  credits.root.classList.add('r7-explore');
  credits.root.setAttribute('aria-label',t('credits.title'));
  credits.root.inert = true;
  let creditsReturn = null;
  const creditsBody = el('div', 'pane sel credits-body');
  creditsBody.id = 'creditsBody';
  creditsBody.innerHTML = '<section class="credits-story"><h3>'+esc(t('credits.name'))+'</h3>'
    + '<p class="credits-lead">'+esc(t('credits.lead'))+'</p>'
    + ['story1','story2','story3','story4'].map(key=>'<p>'+esc(t('credits.'+key))+'</p>').join('')
    + '</section><section class="credits-info" aria-label="'+esc(t('credits.production'))+'">'
    + '<dl class="credits-meta"><div><dt>'+esc(t('credits.author'))+'</dt><dd><a href="https://github.com/Aqvagen" target="_blank" rel="noopener noreferrer">'+esc(t('credits.author_v'))+'</a></dd></div>'
    + '<div><dt>'+esc(t('credits.version'))+'</dt><dd>'+esc(t('credits.version_v'))+'</dd></div>'
    + '<div><dt>'+esc(t('credits.stage'))+'</dt><dd>'+esc(t('credits.stage_v'))+'</dd></div></dl>'
    + '<h4>'+esc(t('credits.team'))+'</h4><dl class="credits-grid">'
    + ['mika','astra','deepseek','opencode','gemini','magnitude'].map(key=>'<div><dt>'+esc(t('credits.team_'+key))+'</dt><dd>'+esc(t('credits.role_'+key))+'</dd></div>').join('')
    + '</dl><p class="credits-tools"><span>'+esc(t('credits.tools'))+'</span> · '+esc(t('credits.tools_v'))+'</p></section>';
  credits.win.appendChild(creditsBody);
  credits.win.appendChild(el('div', 'win-foot', t('credits.foot')));
  host.appendChild(credits.root);

  /* ═══════════ ФОТОРЕЖИМ ═══════════ */
  const photoBar = el('div', 'panel');
  photoBar.id = 'photoBar';
  const phFov = el('input'); phFov.type = 'range'; phFov.id = 'phFov';
  phFov.min = '30'; phFov.max = '90'; phFov.step = '1'; phFov.value = '52';
  const phFovVal = el('span', 'ph-val', '52');
  phFovVal.id = 'vPhFov';
  const phExp = el('input'); phExp.type = 'range'; phExp.id = 'phExp';
  phExp.min = '0.4'; phExp.max = '2.2'; phExp.step = '0.05'; phExp.value = '1.12';
  const phExpVal = el('span', 'ph-val', '1.12');
  phExpVal.id = 'vPhExp';
  const phFreeze = el('input'); phFreeze.type = 'checkbox'; phFreeze.id = 'phFreeze';
  const phHide = el('input'); phHide.type = 'checkbox'; phHide.id = 'phHide';
  const phGrid = el('input'); phGrid.type = 'checkbox'; phGrid.id = 'phGrid';
  const ctl = (key, node, val) => {
    const label = el('label', 'ph-ctl', t(key));
    label.appendChild(node);
    if (val) label.appendChild(val);
    return label;
  };
  const sw = (input) => {
    const wrap = el('span', 'switch');
    wrap.appendChild(input);
    wrap.appendChild(el('i'));
    return wrap;
  };
  photoBar.appendChild(ctl('photo.fov', phFov, phFovVal));
  photoBar.appendChild(ctl('photo.exposure', phExp, phExpVal));
  photoBar.appendChild(ctl('photo.freeze', sw(phFreeze)));
  photoBar.appendChild(ctl('photo.hide', sw(phHide)));
  photoBar.appendChild(ctl('photo.grid', sw(phGrid)));
  const phShot = el('button', 'btn btn-primary', t('photo.shot'));
  phShot.type = 'button';
  phShot.id = 'phShot';
  const phExit = el('button', 'btn', t('photo.exit'));
  phExit.type = 'button';
  phExit.id = 'phExit';
  photoBar.appendChild(phShot);
  photoBar.appendChild(phExit);
  host.appendChild(photoBar);

  phExit.addEventListener('click', () => ctx.api()?.setPhoto(false));
  phShot.addEventListener('click', () => ctx.api()?.capture());
  phFov.addEventListener('input', (e) => { phFovVal.textContent = e.target.value; ctx.api()?.photoOption('fov', +e.target.value); });
  phExp.addEventListener('input', (e) => { phExpVal.textContent = (+e.target.value).toFixed(2); ctx.api()?.photoOption('exposure', +e.target.value); });
  phFreeze.addEventListener('change', (e) => ctx.api()?.photoOption('freeze', e.target.checked));
  phHide.addEventListener('change', (e) => ctx.api()?.photoOption('hide', e.target.checked));
  phGrid.addEventListener('change', (e) => document.body.classList.toggle('grid-on', e.target.checked));

  /* ═══════════ карта сектора ═══════════ */
  const sm = mapCanvas.getContext('2d');
  let mapAcc = 0;
  function drawSectorMap(ctx2) {
    const W = 640, H = 420;
    sm.fillStyle = '#0a0616';
    sm.fillRect(0, 0, W, H);
    sm.strokeStyle = 'rgba(139,92,246,.1)';
    sm.lineWidth = 1;
    for (let x = 0; x < W; x += 32) { sm.beginPath(); sm.moveTo(x, 0); sm.lineTo(x, H); sm.stroke(); }
    for (let y = 0; y < H; y += 32) { sm.beginPath(); sm.moveTo(0, y); sm.lineTo(W, y); sm.stroke(); }
    const sx = (x) => W / 2 + x * 4.2, sy = (z) => 26 + (z + 40) * 3.6;
    for (const id in ctx2.world.nodes) {
      const n = ctx2.world.nodes[id], r = ctx2.world.rects[id];
      const col = SECTORS[n.sector]?.color || '#8f86b8';
      sm.strokeStyle = col + 'cc';
      sm.lineWidth = n.kind === 'corr' ? 1 : 2;
      sm.strokeRect(sx(r.x0), sy(r.z0), (r.x1 - r.x0) * 4.2, (r.z1 - r.z0) * 3.6);
      if (n.kind === 'room' && n.data) {
        sm.fillStyle = col + 'cc';
        sm.font = '11px "Cascadia Mono", monospace';
        sm.textAlign = 'center';
        sm.fillText(n.data.name, sx((r.x0 + r.x1) / 2), sy((r.z0 + r.z1) / 2) + 4);
      }
    }
    const p = ctx2.player.root.position;
    sm.fillStyle = '#f6f0ff';
    sm.save();
    sm.translate(sx(p.x), sy(p.z));
    sm.rotate(State.player.facing);
    sm.beginPath(); sm.moveTo(0, -7); sm.lineTo(5, 5); sm.lineTo(-5, 5); sm.closePath(); sm.fill();
    sm.restore();
    sm.fillStyle = '#6a5f92';
    sm.font = '11px "Cascadia Mono", monospace';
    sm.textAlign = 'left';
    sm.fillText(t('term.map_access') + (State.player.access ?? 1), 12, H - 12);
  }

  /* ═══════════ открытие/закрытие ═══════════ */
  function open(id) {
    const box = { journal, inv: bag, term, credits }[id];
    if (!box) return;
    if(id==='inv'&&!box.root.classList.contains('open'))bagReturn=document.activeElement;
    if(id==='credits'&&!box.root.classList.contains('open')){
      const opener=document.activeElement;
      const parent=opener?.closest?.('#pause2d, #ui2-menu');
      creditsReturn={opener,parent,previousInert:!!parent?.inert};
      if(parent)parent.inert=true;
      credits.root.inert=false;
      creditsBody.scrollTop=0;
    }
    openId = id;
    box.root.classList.add('open');
    ctx.onOpenChange?.();
    if(id==='credits')credits.close.focus?.({preventScroll:true});
  }
  function close(id) {
    const box = { journal, inv: bag, term, credits }[id];
    if (!box) return;
    const restore=id==='inv'&&isOpen('inv')?bagReturn:id==='credits'&&isOpen('credits')?creditsReturn?.opener:null;
    if(id==='inv'){bagReturn=null;lastTap=null;invArt.stop();}
    if(id==='credits'){
      if(creditsReturn?.parent)creditsReturn.parent.inert=creditsReturn.previousInert;
      creditsReturn=null;
      credits.root.inert=true;
    }
    box.root.classList.remove('open');
    if (openId === id) openId = null;
    tipHide();
    ctx.onOpenChange?.();
    if(restore?.isConnected&&!restore.disabled&&!restore.closest?.('[hidden],[inert]'))restore.focus?.({preventScroll:true});
  }
  const isOpen = (id) => {
    const box = { journal, inv: bag, term, credits }[id];
    return !!box && box.root.classList.contains('open');
  };
  const anyOpen = () => ['journal', 'inv', 'term', 'credits'].some(isOpen);

  [journal, bag, term, credits].forEach((b) => {
    b.close.addEventListener('click', (e) => { e.stopPropagation(); close(b.root.id); });
    b.root.addEventListener('click', (e) => { if (e.target === b.root) close(b.root.id); });
  });

  function tick(dt, ctx2) {
    if (isOpen('term')&&!infoMode) {
      termAccess.textContent = String(State.player.access ?? 1);
      if (panes.map.classList.contains('sel')) {
        mapAcc += dt;
        if (mapAcc > MAP_TICK) { mapAcc = 0; drawSectorMap(ctx2); }
      }
    }
  }

  return {
    renderQuests,
    journalBack,
    showQuest(id){
      const q=Quests.list().find(q=>q.id===id);
      if(!q)return;
      questFilter=q.status==='done'?'done':'active';questSel=id;
      open('journal');renderQuests();journalList.dataset.page='detail';
      selectedButton()?.scrollIntoView?.({block:'nearest'});
      journalList.querySelector('.jr-right')?.focus({preventScroll:true});
    },
    renderInventory,
    renderLog,
    open,
    close,
    isOpen,
    get inventoryTab(){return invTab;},
    get tutorialAvailability(){return ['grow','classes','talents'].includes(invTab)?tutorialProgressionAvailability(selectedTarget(),invTab):null;},
    get terminalLocked(){return infoMode&&infoTab==='locked';},
    anyOpen,
    tick,
    setStatus,
    drawSectorMap,
    selectTab,

    /* — журнал — */
    toggleJournal() { if (isOpen('journal')) { close('journal'); return; } open('journal');renderQuests(); (narrow()&&journalList.dataset.page==='detail'?journalList.querySelector('.jr-right'):selectedButton()||journal.close)?.focus({preventScroll:true});sfx('beep'); },

    /* — рюкзак — */
    toggleBag() { if (isOpen('inv')) { close('inv'); return; } lastTap=null;open('inv');renderInventory();bagPane.querySelector('[data-tab="'+invTab+'"]')?.focus({preventScroll:true});sfx('beep'); },
    setInvTab(tab) {
      lastTap=null;invTab=Object.hasOwn(tabNames,tab)?tab:'gear';renderInventory();
      if(isOpen('inv'))bagPane.querySelector('[data-tab="'+invTab+'"]')?.focus({preventScroll:true});
    },

    /* — терминал — */
    openTerminal(pane) {
      if (pane === 'paneCodex') { ctx.onCodex?.(); return; }
      infoMode=pane==='arrivalInfo';
      term.head.querySelector('h2').textContent=t(infoMode?'arrival.info.title':'term.title');
      tabs.style.display=infoMode?'none':'';infoTabs.style.display=infoMode?'':'none';foot.style.display=infoMode?'none':'';
      infoPane.classList.toggle('sel',infoMode);
      if(infoMode){
        Object.values(panes).forEach(p=>p.classList.remove('sel'));infoDestination='registration';showArrivalInfo('navigation');open('term');sfx('beep');(infoTabs.querySelector('button')||term.close)?.focus({preventScroll:true});return;
      }
      renderLog();
      renderQuests();
      nightInput.checked = !!State.world.night;
      open('term');
      selectTab('log');
      log('SYS', t('term.session'));
      sfx('beep');
      term.close.focus();
    },
    closeTerminal() { close('term'); },

    /* — «Об игре» — */
    openCredits() { open('credits'); },
    closeCredits() { close('credits'); },

    /* — фото — */
    setPhotoUI(on) {
      document.body.classList.toggle('photo', on);
      if (on) {
        phFov.value = String(ctx.api()?.params.fov ?? phFov.value);
        phFovVal.textContent = String(Math.round(ctx.api()?.params.fov ?? 0));
        phExp.value = '1.12';
        phExpVal.textContent = '1.12';
        phFreeze.checked = false;
        phHide.checked = false;
        phGrid.checked = false;
        document.body.classList.remove('grid-on');
      } else document.body.classList.remove('grid-on');
      ctx.onOpenChange?.();
    },
    syncParams() {
      const fov = ctx.api()?.params.fov;
      if (fov == null) return;
      phFov.value = String(fov);
      phFovVal.textContent = String(Math.round(fov));
    },
  };
}

/* =========================================================
   ui2 · окна: журнал заданий, рюкзак, терминал GrailOS,
   «Об игре» и фоторежим. Разметка и поведение перенесены из старого
   слоя (src/ui.js), вид — из ui-panels.css / ui-windows.css.
   Строки — через t('ключ'); числа — из data.js.
   ========================================================= */
import {
  State, Items, Quests, Progress, Combat, log, sfx, host as coreHost,
} from '../core.js';
import { ITEMS, SECTORS, DIAG_STEPS } from '../data.js';
import { t } from '../i18n.js';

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
  /* Обе руки — отдельные слоты экипировки: показываются крупно в doll__main,
     поэтому в сетке doll__grid их нет. */
  const INV_SLOTS = [['head', t('slot.head')], ['implant', t('slot.implant')],
    ['belt', t('slot.belt')], ['pocket1', t('slot.pocket1')], ['pocket2', t('slot.pocket2')]];
  /* подпись слота — ключ assets/data/lang/ru.json: в коде ни одной видимой строки */
  const SLOT_LABEL = {
    head: 'slot.head', implant: 'slot.implant', handL: 'slot.arm_left', handR: 'slot.arm_right',
    body: 'slot.body', belt: 'slot.belt', pocket1: 'slot.pocket1', pocket2: 'slot.pocket2',
  };
  const BAND_LABEL = { melee: 'combat.band_melee', short: 'combat.band_short', long: 'combat.band_long' };
  const INV_TYPES = {
    med: t('filter.medicine'), key: t('filter.key'), tool: t('filter.tool'), mask: t('filter.mask'),
    clue: t('filter.evidence'), weapon: t('filter.weapon'), suit: t('filter.armor'),
  };
  const INV_FILTERS = [['all', t('inv.filter_all')], ['weapon', t('filter.weapon')], ['suit', t('filter.armor')],
    ['med', t('filter.medicine')], ['other', t('filter.other')]];

  let invSel = null, invFilter = 'all', invTab = 'gear';
  let questSel = null, questFilter = 'active';
  let openId = null;

  /* ═══════════ ЖУРНАЛ ЗАДАНИЙ ═══════════ */
  const journal = modal('journal', { size: 'narrow', title: t('journal.title') });
  const journalList = el('div', 'pane sel');
  journalList.id = 'journalList';
  journal.win.appendChild(journalList);
  journal.win.appendChild(el('div', 'win-foot', t('journal.foot')));
  host.appendChild(journal.root);

  function renderQuests() {
    const all = Quests.list();
    const done = all.filter((q) => q.status === 'done');
    const active = all.filter((q) => q.status !== 'done');
    const shown = questFilter === 'done' ? done : questFilter === 'all' ? all : active;
    if (!questSel || !shown.some((q) => q.id === questSel)) questSel = shown.length ? shown[0].id : null;
    const sel = shown.find((q) => q.id === questSel) || null;

    const tabs = [
      ['active', t('quest.tab_active'), active.length],
      ['done', t('quest.tab_done'), done.length],
      ['all', t('quest.tab_all'), all.length],
    ].map(([k, label, n]) => '<button class="jr-tab' + (questFilter === k ? ' on' : '')
      + '" type="button" data-filter="' + k + '">' + label + ' <i>' + n + '</i></button>').join('');

    const rows = shown.length ? shown.map((q) => ''
      + '<button class="jr-item' + (q.id === questSel ? ' sel' : '') + (q.status === 'done' ? ' done' : '')
      + '" type="button" data-quest="' + q.id + '">'
      + '<span class="jr-item__mark">' + (q.optional ? '◈' : '◆') + '</span>'
      + '<span class="jr-item__body"><span class="jr-item__t">' + esc(q.title) + '</span>'
      + '<span class="jr-item__s">' + esc(q.summary || '') + '</span></span>'
      + '<span class="jr-item__st">' + (q.status === 'done' ? t('quest.status_done') : t('quest.status_active')) + '</span>'
      + '</button>').join('')
      : '<div class="quest-empty">' + esc(t('journal.none')) + '</div>';

    const steps = sel ? sel.stages.map((s, i) => {
      const cls = sel.status === 'done' || i < sel.stage ? 'ok' : (i === sel.stage ? 'cur' : '');
      return '<li class="' + cls + '">' + esc(s.text) + '</li>';
    }).join('') : '';

    const detail = sel ? ''
      + '<div class="jr-detail"><div class="jr-detail__head"><h3>' + esc(sel.title) + '</h3>'
      + '<span class="jr-detail__st' + (sel.status === 'done' ? ' done' : '') + '">'
      + (sel.status === 'done' ? t('quest.status_done') : t('quest.status_active')) + '</span></div>'
      + '<p class="jr-detail__sum">' + esc(sel.summary || '') + '</p>'
      + '<div class="sec"><span>' + esc(t('journal.stages')) + '</span><span>'
      + Math.min(sel.stage + 1, sel.stages.length) + ' / ' + sel.stages.length + '</span></div>'
      + '<ul class="quest-steps">' + steps + '</ul></div>'
      : '<div class="detail detail--empty">' + esc(t('journal.select')) + '</div>';

    journalList.innerHTML = '<div class="jr-wrap"><div class="jr-tabs">' + tabs + '</div>'
      + '<div class="jr-cols"><div class="jr-list">' + rows + '</div>'
      + '<div class="jr-right">' + detail + '</div></div></div>';

    journalList.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      questFilter = b.dataset.filter;
      renderQuests();
    }));
    journalList.querySelectorAll('[data-quest]').forEach((b) => b.addEventListener('click', () => {
      questSel = b.dataset.quest;
      renderQuests();
    }));
  }

  /* ═══════════ РЮКЗАК ═══════════ */
  const bag = modal('inv', { size: 'narrow', title: t('inv.title') });
  const bagStats = el('div', 'inv-stats');
  bagStats.id = 'invStats';
  bag.win.appendChild(bagStats);
  const bagPane = el('div', 'pane sel');
  bagPane.id = 'invList';
  bag.win.appendChild(bagPane);
  bag.win.appendChild(el('div', 'win-foot', t('inv.foot')));
  host.appendChild(bag.root);

  const invList = () => Object.keys(State.inv || {})
    .filter((id) => (State.inv[id] || 0) > 0 && ITEMS[id])
    .map((id) => ({ id, count: State.inv[id], ...ITEMS[id] }));
  const invGlyph = (it) => {
    const n = String((it && it.name) || '').trim();
    return n ? n.charAt(0).toUpperCase() : '·';
  };
  const invTypeLabel = (it) => INV_TYPES[it.kind]
    || (it.quest ? t('item.quest_badge') : (it.use ? t('filter.medicine') : t('filter.other')));
  const invMatch = (it, f) => {
    if (f === 'all') return true;
    if (f === 'other') return ['weapon', 'suit', 'med'].indexOf(it.kind) < 0;
    return it.kind === f;
  };

  /* ═══════════ ХАРАКТЕРИСТИКИ ПРЕДМЕТА ═══════════
     Числа — assets/data/combat.json через Combat (src/core.js), подписи —
     ключи assets/data/lang/ru.json. Одни и те же строки идут в карточку
     предмета и во всплывающую подсказку: два вида одного списка быть не должно. */
  /* точность — всегда со знаком: +2 / -1 / +0 (знак нуля тоже виден) */
  const signed = (n) => { const v = Number(n) || 0; return v >= 0 ? '+' + v : String(v); };

  /** Пары «подпись → значение» для карточки и подсказки; пусто — нет combat-ключа. */
  function itemStats(it) {
    const s = Combat.spec(it.id);
    if (!s) return [];
    if (s.kind === 'weapon') {
      return [
        [t('inv.damage'), Combat.damageLabel(s)],
        [t('combat.range'), t('combat.meters', { n: s.range })],
        [t('combat.acc'), signed(s.acc)],
        [t('combat.hands'), String(s.hands || 1)],
        [t('combat.band'), t(BAND_LABEL[s.band]) || s.band || ''],
      ];
    }
    return [
      [t('inv.defense'), String(s.def || 0)],
      [t('combat.dr'), String(s.dr || 0)],
    ];
  }

  /** Куда надевается: рука выбирается при надевании, двуручное — сразу обе. */
  function itemSlotLabel(it) {
    const hands = Combat.hands(it.id);
    if (hands >= 2) return t('inv.slot_hands');
    if (hands >= 1 || it.slot === 'handL' || it.slot === 'handR') return t('inv.slot_hand');
    return t(SLOT_LABEL[it.slot]) || it.slot || '';
  }

  /** Блок характеристик: те же чипы в карточке (detail__stats) и в подсказке. */
  function statsHTML(it, cls) {
    const rows = itemStats(it);
    if (!rows.length) return '';
    return '<div class="' + cls + '">' + rows.map(([k, v]) => '<span class="detail__stat">'
      + esc(k) + ' <b>' + esc(v) + '</b></span>').join('') + '</div>';
  }

  /* Кнопки действия в карточке. Одноручное можно взять в любую руку — поэтому
     две кнопки: выбор руки и есть «куда надеть». Двуручное занимает обе. */
  function actionButtons(it) {
    const btn = (label, slot) => '<button class="btn btn--primary" type="button"'
      + ' data-equip="' + esc(it.id) + '"' + (slot ? ' data-slot="' + slot + '"' : '') + '>'
      + esc(label) + '</button>';
    if (it.quest) return '';
    if (!it.slot) {
      return it.use
        ? '<button class="btn btn--primary" type="button" data-use="' + esc(it.id) + '">' + esc(t('inv.use')) + '</button>'
        : '';
    }
    const hands = Combat.hands(it.id);
    if (hands >= 2) return btn(t('inv.equip'));
    if (hands >= 1 || it.slot === 'handL' || it.slot === 'handR') {
      return btn(t('inv.equip_left'), 'handL') + btn(t('inv.equip_right'), 'handR');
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
    const kind = invTypeLabel(it) || '';
    const slot = it.slot ? itemSlotLabel(it) : '';
    tip.innerHTML = '<div class="inv-tip__name">' + esc(it.name) + '</div>'
      + '<div class="inv-tip__type">' + esc([kind, slot].filter(Boolean).join(' · ')) + '</div>'
      + (it.desc ? '<p class="inv-tip__desc">' + esc(it.desc) + '</p>' : '')
      + statsHTML(it, 'inv-tip__stats');
    tip.hidden = false;
    tipMove(x, y);
  }
  function tipHide() { tip.hidden = true; }

  /* Подсказка вешается на узел одинаково: и на клетку рюкзака, и на слот
     экипировки. Вещь берётся лениво (itemOf), поэтому один и тот же код
     годится и для списка, и для надетого предмета. */
  function bindTip(node, itemOf) {
    node.addEventListener('pointerenter', (e) => tipShow(itemOf(), e.clientX, e.clientY));
    node.addEventListener('pointermove', (e) => { if (!tip.hidden) tipMove(e.clientX, e.clientY); });
    node.addEventListener('pointerleave', tipHide);
  }

  function renderInventory() {
    const p = State.player;
    const all = invList();
    const gear = all.filter((it) => !it.quest);
    const quest = all.filter((it) => it.quest);
    if (!invSel || !all.some((it) => it.id === invSel)) invSel = all.length ? all[0].id : null;

    const box = (v, l) => '<div class="statbox"><div class="statbox__v">' + v + '</div><div class="statbox__l">' + l + '</div></div>';
    /* в руках может быть две вещи — обе и называются: слот руки стал парным */
    const wield = Items.weapons().map(id => ITEMS[id].name);
    bagStats.innerHTML = box(Math.round(p.hp) + ' / ' + p.hpMax, t('inv.hp'))
      + box(Items.damage(), t('inv.damage') + ' · ' + (wield.length ? wield.join(' / ') : t('inv.no_weapon')))
      + box(String(Items.defense()), t('inv.base_defense') + ' · ' + ((ITEMS[Items.equipped('body')] || {}).name || t('inv.no_armor')))
      + box(String(p.credits), t('inv.credits'));

    const doll = (slot, label, big) => {
      const id = Items.equipped(slot);
      const it = id ? ITEMS[id] : null;
      /* data-doll — ключ слота: по нему подсказка находит надетую вещь в ITEMS */
      return '<div class="slot' + (big ? ' slot--big' : '') + (it ? ' slot--filled' : '')
        + '"' + (it ? ' data-doll="' + esc(slot) + '"' : '') + '>'
        + '<span class="slot__label">' + label + '</span>'
        + '<span class="slot__glyph">' + (it ? invGlyph(it) : '·') + '</span>'
        + '<span class="' + (it ? 'slot__name' : 'slot__empty') + '">' + (it ? esc(it.name) : t('inv.empty')) + '</span></div>';
    };

    const chips = INV_FILTERS.map(([k, label]) => '<button class="chip' + (invFilter === k ? ' on' : '')
      + '" type="button" data-filter="' + k + '">' + label + '</button>').join('');

    const visible = all.filter((it) => invMatch(it, invFilter));
    const cells = [];
    for (let i = 0; i < BAG_SIZE; i += 1) {
      const it = visible[i];
      cells.push(it
        ? '<button class="bcell bcell--filled' + (it.id === invSel ? ' bcell--sel' : '') + '" type="button" data-inv="' + it.id + '">'
          + '<span class="bcell__n">' + String(i + 1).padStart(2, '0') + '</span>'
          + '<span class="bcell__glyph">' + invGlyph(it) + '</span>'
          + (it.count > 1 ? '<span class="bcell__count">×' + it.count + '</span>' : '') + '</button>'
        : '<div class="bcell"><span class="bcell__n">' + String(i + 1).padStart(2, '0') + '</span><span class="bcell__glyph">·</span></div>');
    }

    const sel = all.find((it) => it.id === invSel) || null;
    /* Порядок карточки: имя и тип → описание → характеристики → слот, куда
       надевается → применение → кнопки. Характеристики один раз: чипы
       собирает statsHTML по combat.json. */
    const detail = sel ? '<div class="detail"><div class="detail__top"><span class="detail__glyph">' + invGlyph(sel) + '</span>'
      + '<div class="detail__head"><div class="detail__name">' + esc(sel.name) + '</div>'
      + '<div class="detail__type">' + esc(invTypeLabel(sel)) + '</div></div></div>'
      + (sel.desc && !(sel.use && (sel.desc === '+' + sel.use.hp + ' HP' || sel.desc === '+' + sel.use.energy + t('inv.energy_suffix')))
        ? '<p class="detail__desc">' + esc(sel.desc) + '</p>' : '')
      + statsHTML(sel, 'detail__stats')
      + (sel.slot ? '<div class="detail__slot">' + esc(t('inv.slot')) + ' <b>' + esc(itemSlotLabel(sel)) + '</b></div>' : '')
      + (sel.use && sel.use.hp ? '<div class="detail__stat">' + esc(t('inv.heal')) + ' <b>+' + sel.use.hp + ' HP</b></div>' : '')
      + (sel.use && sel.use.energy ? '<div class="detail__stat">' + esc(t('inv.energy_stat')) + ' <b>+' + sel.use.energy + '</b></div>' : '')
      + '<div class="detail__btns">'
      + actionButtons(sel)
      + (sel.quest ? '<span class="detail__note">' + esc(t('inv.quest_note')) + '</span>'
        : '<button class="btn" type="button" data-drop="' + esc(sel.id) + '">' + esc(t('inv.drop')) + '</button>')
      + '</div></div>'
      : '<div class="detail detail--empty">' + esc(t('inv.bag_empty')) + '</div>';

    const questRows = quest.length ? quest.map((it) => '<div class="qrow">'
      + '<span class="qrow__glyph">' + invGlyph(it) + '</span>'
      + '<div class="qrow__main"><div class="qrow__t">' + esc(it.name) + '</div>'
      + '<div class="qrow__s">' + esc(it.desc || '') + '</div></div>'
      + '<span class="qrow__badge">' + invTypeLabel(it) + '</span></div>').join('')
      : '<div class="empty">' + esc(t('inv.quest_none')) + '</div>';

    bagPane.innerHTML = '<div class="inv-tabs">'
      + '<button class="itab' + (invTab === 'gear' ? ' on' : '') + '" type="button" data-tab="gear">'
      + esc(t('inv.tab_gear')) + ' <b>' + gear.length + ' / ' + BAG_SIZE + '</b></button>'
      + '<button class="itab' + (invTab === 'grow' ? ' on' : '') + '" type="button" data-tab="grow">'
      + esc(t('inv.tab_grow')) + ' <b>' + (p.points || 0) + '</b></button></div>'
      + '<div class="inv"><div class="inv__left">'
      + '<div class="sec"><span>' + esc(t('inv.gear')) + '</span><span>' + esc(t('inv.gear_hint')) + '</span></div>'
      + '<div class="doll"><div class="doll__main">' + doll('handL', t('slot.arm_left'), true)
      + doll('handR', t('slot.arm_right'), true) + doll('body', t('attr.body'), true) + '</div>'
      + '<div class="doll__grid">' + INV_SLOTS.map(([k, l]) => doll(k, l, false)).join('') + '</div></div>'
      + '<div class="side-card"><div class="side-card__title">' + esc(t('inv.bonus_title')) + '</div>'
      + '<div class="hint">' + esc(t('inv.bonus_none')) + '</div>'
      + '<div class="kv"><dt>' + esc(t('inv.level')) + '</dt><dd>' + p.level + '</dd>'
      + '<dt>' + esc(t('inv.access')) + '</dt><dd>' + (p.access || 1) + '</dd></div></div>'
      + '</div><div class="inv__right">'
      + '<div class="sec"><span>' + esc(t('inv.bag')) + '</span><span>' + gear.length + ' / ' + BAG_SIZE + '</span></div>'
      + '<div class="chips">' + chips + '</div>'
      + '<div class="baggrid">' + cells.join('') + '</div>'
      + detail
      + '<div class="qsec"><div class="sec"><span>' + esc(t('inv.quest_head')) + '</span><span>'
      + quest.length + ' · ' + esc(t('inv.out_slots')) + '</span></div>' + questRows + '</div>'
      + '</div></div>';

    /* подсказка живёт на клетке: ушла с неё — уходит и подсказка */
    tipHide();
    bagPane.querySelectorAll('[data-inv]').forEach((b) => {
      const it = visible.find((x) => x.id === b.dataset.inv) || all.find((x) => x.id === b.dataset.inv);
      bindTip(b, () => it);
      b.addEventListener('click', () => { invSel = b.dataset.inv; renderInventory(); });
    });
    /* надетый предмет в слоте — та же карточка: имя, тип, описание,
       характеристики и слот. Вещь берётся из ITEMS по ключу слота. */
    bagPane.querySelectorAll('[data-doll]').forEach((n) => {
      const slot = n.dataset.doll;
      bindTip(n, () => ITEMS[Items.equipped(slot)] || null);
    });
    bagPane.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { invFilter = b.dataset.filter; renderInventory(); }));
    bagPane.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => {
      const r = coreHost().dispatch({ name: 'useItem', payload: { id: b.dataset.use } });
      if (r.ok) renderInventory();
    }));
    bagPane.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { invTab = b.dataset.tab; renderInventory(); }));
    bagPane.querySelectorAll('[data-spend]').forEach((b) => b.addEventListener('click', () => {
      const r = coreHost().dispatch({ name: 'spendProgress', payload: { attr: b.dataset.spend } });
      if (r.ok) renderInventory();
    }));
    /* рука приходит из data-slot: одноручное кладут в ту, которую выбрали */
    bagPane.querySelectorAll('[data-equip]').forEach((b) => b.addEventListener('click', () => {
      const r = coreHost().dispatch({ name: 'itemEquip', payload: { id: b.dataset.equip, slot: b.dataset.slot || undefined } });
      if (r.ok) renderInventory();
    }));
    bagPane.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', () => {
      const r = coreHost().dispatch({ name: 'itemRemove', payload: { id: b.dataset.drop, n: 1 } });
      if (r.ok) renderInventory();
    }));

    /* вкладка «Развитие»: атрибуты и очки */
    if (invTab === 'grow') {
      const attrs = [['body', t('attr.body'), t('inv.hint_body')], ['reflex', t('attr.reflex'), t('inv.hint_reflex')],
        ['tech', t('attr.tech'), t('inv.hint_tech')], ['mind', t('attr.mind'), t('inv.hint_mind')]];
      const rows = attrs.map(([k, label, hint]) => {
        const v = (p.attrs || {})[k] || 0;
        return '<div class="grow-row"><span class="grow-name">' + label + '</span>'
          + '<span class="grow-hint">' + hint + '</span><span class="grow-val">' + v + '</span>'
          + (p.points > 0 ? '<button class="grow-plus" type="button" data-spend="' + k + '">+</button>'
            : '<span class="grow-plus grow-plus--off">+</span>') + '</div>';
      }).join('');
      const grid = bagPane.querySelector('.inv');
      if (grid) {
        grid.outerHTML = '<div class="grow"><div class="grow-head"><div>'
          + '<div class="grow-lvl">' + esc(t('inv.grow_level')) + p.level + '</div>'
          + '<div class="grow-xp">' + esc(t('inv.grow_xp')) + Math.round(p.xp) + ' / ' + Progress.needXp() + '</div></div>'
          + '<div class="grow-pts">' + esc(t('inv.grow_points')) + '<b>' + (p.points || 0) + '</b></div></div>'
          + '<div class="sec"><span>' + esc(t('inv.grow_attrs')) + '</span><span>' + esc(t('inv.grow_attrs_hint')) + '</span></div>'
          + rows
          + '<div class="sec"><span>' + esc(t('inv.grow_derived')) + '</span><span></span></div>'
          + '<div class="grow-der"><div><span>' + esc(t('inv.damage')) + '</span><b>' + esc(Items.damage()) + '</b></div>'
          + '<div><span>' + esc(t('inv.base_defense')) + '</span><b>' + Items.defense() + '</b></div>'
          + '<div><span>HP</span><b>' + Math.round(p.hp) + '/' + p.hpMax + '</b></div>'
          + '<div><span>' + esc(t('inv.access')) + '</span><b>' + (p.access || 1) + '</b></div></div></div>';
      }
      bagPane.querySelectorAll('[data-spend]').forEach((b) => b.addEventListener('click', () => {
        const r = coreHost().dispatch({ name: 'spendProgress', payload: { attr: b.dataset.spend } });
        if (r.ok) renderInventory();
      }));
    }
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
    if (id === 'quests') { renderQuests(); questList.innerHTML = journalList.innerHTML; }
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
  saveBtn.addEventListener('click', () => { coreHost().dispatch({ name: 'saveGame', payload: {} }); });
  loadBtn.addEventListener('click', () => { coreHost().dispatch({ name: 'loadGame', payload: {} }); });
  exportBtn.addEventListener('click', () => ctx.api()?.exportSave());
  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      const r2 = coreHost().dispatch({ name: 'importSave', payload: { text: String(r.result) } });
      if (r2.ok) { renderLog(); renderQuests(); }
    };
    r.readAsText(f);
    e.target.value = '';
  });
  newGameBtn.addEventListener('click', () => { close('term'); ctx.onNewGame?.(); });

  /* ═══════════ ОБ ИГРЕ ═══════════ */
  const credits = modal('credits', { size: 'narrow', title: t('credits.title') });
  const creditsBody = el('div', 'pane sel credits-body');
  creditsBody.innerHTML = '<p>' + esc(t('credits.body1')) + '</p>'
    + '<p class="dim">' + esc(t('credits.body2')) + '</p>'
    + '<div class="credits-grid">'
    + '<div><span class="k">' + esc(t('credits.grid_world')) + '</span><span class="v">' + esc(t('credits.grid_world_v')) + '</span></div>'
    + '<div><span class="k">' + esc(t('credits.grid_anim')) + '</span><span class="v">' + esc(t('credits.grid_anim_v')) + '</span></div>'
    + '<div><span class="k">' + esc(t('credits.grid_engine')) + '</span><span class="v">' + esc(t('credits.grid_engine_v')) + '</span></div>'
    + '<div><span class="k">' + esc(t('credits.grid_build')) + '</span><span class="v">' + esc(t('credits.grid_build_v')) + '</span></div>'
    + '</div>';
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
    sm.fillText(t('term.map_access') + (State.player.access || 1), 12, H - 12);
  }

  /* ═══════════ открытие/закрытие ═══════════ */
  function open(id) {
    const box = { journal, inv: bag, term, credits }[id];
    if (!box) return;
    openId = id;
    box.root.classList.add('open');
    ctx.onOpenChange?.();
  }
  function close(id) {
    const box = { journal, inv: bag, term, credits }[id];
    if (!box) return;
    box.root.classList.remove('open');
    if (openId === id) openId = null;
    tipHide();
    ctx.onOpenChange?.();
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
    if (isOpen('term')) {
      termAccess.textContent = String(State.player.access || 1);
      if (panes.map.classList.contains('sel')) {
        mapAcc += dt;
        if (mapAcc > MAP_TICK) { mapAcc = 0; drawSectorMap(ctx2); }
      }
    }
  }

  return {
    renderQuests,
    renderInventory,
    renderLog,
    open,
    close,
    isOpen,
    anyOpen,
    tick,
    setStatus,
    drawSectorMap,
    selectTab,

    /* — журнал — */
    toggleJournal() { if (isOpen('journal')) { close('journal'); return; } renderQuests(); open('journal'); sfx('beep'); },

    /* — рюкзак — */
    toggleBag() { if (isOpen('inv')) { close('inv'); return; } renderInventory(); open('inv'); sfx('beep'); },
    setInvTab(tab) { invTab = tab || 'gear'; renderInventory(); },

    /* — терминал — */
    openTerminal(pane) {
      if (pane === 'paneCodex') { ctx.onCodex?.(); return; }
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

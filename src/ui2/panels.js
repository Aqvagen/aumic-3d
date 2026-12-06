/* =========================================================
   ui2 · окна: журнал заданий, рюкзак, терминал GrailOS, бой,
   «Об игре» и фоторежим. Разметка и поведение перенесены из старого
   слоя (src/ui.js), вид — из ui-panels.css / ui-windows.css.
   Строки — через t('ключ'); числа — из data.js.
   ========================================================= */
import {
  State, Bus, Save, Combat, Items, Quests, Progress, log, sfx,
} from '../core.js';
import { ITEMS, SECTORS, DIAG_STEPS, COMBAT_ACTIONS } from '../data.js';
import { t } from '../i18n.js';

const BAG_SIZE = 18;
const DIAG_MIN_MS = 360;
const DIAG_JITTER_MS = 280;
const COMBAT_LINE_MS = 155;
const MAP_TICK = .1;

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
  const INV_SLOTS = [['head', t('slot.head')], ['implant', t('slot.implant')], ['handL', t('slot.arm_left')],
    ['belt', t('slot.belt')], ['pocket1', t('slot.pocket1')], ['pocket2', t('slot.pocket2')]];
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

  function renderInventory() {
    const p = State.player;
    const all = invList();
    const gear = all.filter((it) => !it.quest);
    const quest = all.filter((it) => it.quest);
    if (!invSel || !all.some((it) => it.id === invSel)) invSel = all.length ? all[0].id : null;

    const box = (v, l) => '<div class="statbox"><div class="statbox__v">' + v + '</div><div class="statbox__l">' + l + '</div></div>';
    bagStats.innerHTML = box(Math.round(p.hp) + ' / ' + p.hpMax, t('inv.hp'))
      + box(String(Items.damage()), t('inv.damage') + ' · ' + ((ITEMS[Items.equipped('handR')] || {}).name || t('inv.no_weapon')))
      + box(String(Items.defense()), t('inv.defense') + ' · ' + ((ITEMS[Items.equipped('body')] || {}).name || t('inv.no_armor')))
      + box(String(p.credits), t('inv.credits'));

    const doll = (slot, label, big) => {
      const id = Items.equipped(slot);
      const it = id ? ITEMS[id] : null;
      return '<div class="slot' + (big ? ' slot--big' : '') + (it ? ' slot--filled' : '') + '">'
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
    const detail = sel ? '<div class="detail"><div class="detail__top"><span class="detail__glyph">' + invGlyph(sel) + '</span>'
      + '<div class="detail__head"><div class="detail__name">' + esc(sel.name) + '</div>'
      + '<div class="detail__type">' + invTypeLabel(sel) + '</div></div></div>'
      + (sel.use && sel.use.hp ? '<div class="detail__stat">' + esc(t('inv.heal')) + ' <b>+' + sel.use.hp + ' HP</b></div>' : '')
      + (sel.use && sel.use.energy ? '<div class="detail__stat">' + esc(t('inv.energy_stat')) + ' <b>+' + sel.use.energy + '</b></div>' : '')
      + (sel.desc && !(sel.use && (sel.desc === '+' + sel.use.hp + ' HP' || sel.desc === '+' + sel.use.energy + t('inv.energy_suffix')))
        ? '<p class="detail__desc">' + esc(sel.desc) + '</p>' : '')
      + '<div class="detail__btns">'
      + (sel.quest ? '' : (sel.slot
        ? '<button class="btn btn-primary" type="button" data-equip="' + sel.id + '">' + esc(t('inv.equip')) + '</button>'
        : (sel.use ? '<button class="btn btn-primary" type="button" data-use="' + sel.id + '">' + esc(t('inv.use')) + '</button>' : '')))
      + (sel.quest ? '<span class="detail__note">' + esc(t('inv.quest_note')) + '</span>'
        : '<button class="btn" type="button" data-drop="' + sel.id + '">' + esc(t('inv.drop')) + '</button>')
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
      + '<div class="doll"><div class="doll__main">' + doll('handR', t('slot.arm_right'), true) + doll('body', t('attr.body'), true) + '</div>'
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

    bagPane.querySelectorAll('[data-inv]').forEach((b) => b.addEventListener('click', () => { invSel = b.dataset.inv; renderInventory(); }));
    bagPane.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => { invFilter = b.dataset.filter; renderInventory(); }));
    bagPane.querySelectorAll('[data-use]').forEach((b) => b.addEventListener('click', () => { Items.use(b.dataset.use); renderInventory(); Save.auto(); }));
    bagPane.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { invTab = b.dataset.tab; renderInventory(); }));
    bagPane.querySelectorAll('[data-spend]').forEach((b) => b.addEventListener('click', () => { Progress.spend(b.dataset.spend); renderInventory(); Save.auto(); }));
    bagPane.querySelectorAll('[data-equip]').forEach((b) => b.addEventListener('click', () => { Items.equip(b.dataset.equip); renderInventory(); Save.auto(); }));
    bagPane.querySelectorAll('[data-drop]').forEach((b) => b.addEventListener('click', () => { Items.remove(b.dataset.drop, 1); renderInventory(); Save.auto(); }));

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
          + '<div class="grow-der"><div><span>' + esc(t('inv.damage')) + '</span><b>' + Items.damage() + '</b></div>'
          + '<div><span>' + esc(t('inv.defense')) + '</span><b>' + Items.defense() + '</b></div>'
          + '<div><span>HP</span><b>' + Math.round(p.hp) + '/' + p.hpMax + '</b></div>'
          + '<div><span>' + esc(t('inv.access')) + '</span><b>' + (p.access || 1) + '</b></div></div></div>';
      }
      bagPane.querySelectorAll('[data-spend]').forEach((b) => b.addEventListener('click', () => {
        Progress.spend(b.dataset.spend);
        renderInventory();
        Save.auto();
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
  const diagBtn = el('button', null, t('term.diag_btn'));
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
    ['doors', 'term.door', 'term.door_sub'],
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
  const doorState = el('span', null, '');
  doorState.id = 'doorState';
  const doorBtn = el('button', 'btn', t('settings.close_all'));
  doorBtn.type = 'button';
  doorBtn.id = 'doorBtn';
  sys.doors.appendChild(doorState);
  sys.doors.appendChild(doorBtn);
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
  const newGameBtn = el('button', 'btn danger', t('term.newgame_btn'));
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
  doorBtn.addEventListener('click', () => ctx.api()?.toggleDoor());
  alarmBtn.addEventListener('click', () => ctx.api()?.startAlarm());
  saveBtn.addEventListener('click', () => Save.save(false));
  loadBtn.addEventListener('click', () => Save.load(false));
  exportBtn.addEventListener('click', () => ctx.api()?.exportSave());
  importBtn.addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { Save.importJSON(String(r.result)); renderLog(); renderQuests(); };
    r.readAsText(f);
    e.target.value = '';
  });
  newGameBtn.addEventListener('click', () => { close('term'); ctx.onNewGame?.(); });

  /* ═══════════ БОЙ ═══════════ */
  const combatBox = modal('combat', { danger: true, title: t('combat.title') });
  combatBox.root.style.zIndex = '55';
  const cbTitle = combatBox.head.querySelector('h2');
  cbTitle.id = 'cbTitle';
  const cbClose = combatBox.close;
  cbClose.id = 'cbClose';
  cbClose.textContent = t('combat.retreat');
  const cbBars = el('div', 'cb-bars');
  const cbRow = (nameId, fillId, valId) => {
    const row = el('div', 'cb-bar-row');
    const n = el('span', 'n', '');
    n.id = nameId;
    const bar = el('span', 'cb-bar');
    const f = el('span', null, '');
    f.id = fillId;
    bar.appendChild(f);
    const v = el('span', 'v', '');
    v.id = valId;
    row.appendChild(n);
    row.appendChild(bar);
    row.appendChild(v);
    return row;
  };
  cbBars.appendChild(cbRow('cbEnemyName', 'cbEnemyFill', 'cbEnemyVal'));
  const playerRow = cbRow('cbPlayerName', 'cbPlayerFill', 'cbPlayerVal');
  cbBars.appendChild(playerRow);
  combatBox.win.appendChild(cbBars);
  const cbActions = el('div');
  cbActions.id = 'cbActions';
  combatBox.win.appendChild(cbActions);
  const cbLog = el('div');
  cbLog.id = 'cbLog';
  combatBox.win.appendChild(cbLog);
  const cbFoot = el('div', 'cb-foot');
  cbFoot.appendChild(el('span', null, t('combat.turn') + ' '));
  const cbTurn = el('span', null, '1');
  cbTurn.id = 'cbTurn';
  cbFoot.appendChild(cbTurn);
  cbFoot.appendChild(el('span', 'dim', t('combat.hint')));
  const cbFlee = el('button', 'btn', t('combat.flee'));
  cbFlee.type = 'button';
  cbFlee.id = 'cbFlee';
  cbFoot.appendChild(cbFlee);
  combatBox.win.appendChild(cbFoot);
  host.appendChild(combatBox.root);
  cbClose.addEventListener('click', () => ctx.onCombatFlee?.());
  cbFlee.addEventListener('click', () => ctx.onCombatFlee?.());
  playerRow.querySelector('.n').textContent = t('combat.player');

  let cbQueue = [], cbDraining = false, cbBusy = false, cbCloseTimer = null;
  const cbAppend = (line) => {
    const n = el('div', line.cls || '');
    n.innerHTML = line.text;
    cbLog.appendChild(n);
    cbLog.scrollTop = cbLog.scrollHeight;
  };
  const cbDrain = () => {
    if (cbDraining) return;
    cbDraining = true;
    const step = () => {
      if (!cbQueue.length) { cbDraining = false; cbBusy = false; cbRefresh(); return; }
      cbAppend(cbQueue.shift());
      setTimeout(step, COMBAT_LINE_MS);
    };
    step();
  };
  const cbFlush = () => { while (cbQueue.length) cbAppend(cbQueue.shift()); cbDraining = false; };
  function cbBarsUpdate() {
    const c = State.combat;
    if (!c) return;
    document.getElementById('cbEnemyFill').style.width = Math.max(0, c.hp / c.hpMax * 100) + '%';
    document.getElementById('cbEnemyVal').textContent = Math.max(0, c.hp) + '/' + c.hpMax;
    document.getElementById('cbPlayerFill').style.width = Math.max(0, State.player.hp / State.player.hpMax * 100) + '%';
    document.getElementById('cbPlayerVal').textContent = Math.max(0, Math.round(State.player.hp)) + '/' + State.player.hpMax;
    cbTurn.textContent = String(c.turn);
  }
  function cbRefresh() {
    const c = State.combat;
    const lock = cbBusy || cbDraining || !c || c.over;
    cbActions.querySelectorAll('.cb-act').forEach((b) => { b.disabled = lock || (c && b.dataset.act === c.lastP); });
    cbFlee.disabled = lock;
    cbClose.disabled = cbBusy || cbDraining;
    cbBarsUpdate();
  }
  function buildCombatActions() {
    cbActions.innerHTML = Object.values(COMBAT_ACTIONS).map((a, i) => '<button class="cb-act" data-act="' + a.id + '">'
      + '<span class="ico">' + a.name.charAt(0) + '</span>' + esc(a.name)
      + '<small>' + esc(a.hint) + '</small><kbd>' + (i + 1) + '</kbd></button>').join('');
    cbActions.querySelectorAll('.cb-act').forEach((b) => b.addEventListener('click', () => {
      if (!Combat.active || cbBusy || cbDraining) return;
      if (State.combat.lastP === b.dataset.act) { ctx.toast?.(t('med.deny_repeat'), 'warn'); return; }
      cbBusy = true;
      cbRefresh();
      Combat.act(b.dataset.act);
    }));
  }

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
    for (const d of ctx2.world.doorList) {
      sm.fillStyle = d.t > .55 ? '#3dff9e' : '#ffb347';
      sm.fillRect(sx(d.x) - 3, sy(d.z) - 3, 6, 6);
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
    const box = { journal, inv: bag, term, combat: combatBox, credits }[id];
    if (!box) return;
    openId = id;
    box.root.classList.add('open');
    ctx.onOpenChange?.();
  }
  function close(id) {
    const box = { journal, inv: bag, term, combat: combatBox, credits }[id];
    if (!box) return;
    box.root.classList.remove('open');
    if (openId === id) openId = null;
    ctx.onOpenChange?.();
  }
  const isOpen = (id) => {
    const box = { journal, inv: bag, term, combat: combatBox, credits }[id];
    return !!box && box.root.classList.contains('open');
  };
  const anyOpen = () => ['journal', 'inv', 'term', 'combat', 'credits'].some(isOpen);

  [journal, bag, term, combatBox, credits].forEach((b) => {
    b.close.addEventListener('click', (e) => { e.stopPropagation(); close(b.root.id); });
    b.root.addEventListener('click', (e) => { if (e.target === b.root) close(b.root.id); });
  });

  function tick(dt, ctx2) {
    if (isOpen('term')) {
      const anyDoor = ctx2.world.doorList.some((d) => d.target > .5);
      doorState.textContent = anyDoor ? t('settings.auto') : t('settings.closed');
      doorState.className = anyDoor ? 'warn' : '';
      doorBtn.textContent = anyDoor ? t('settings.close_all') : t('settings.open_auto');
      termAccess.textContent = String(State.player.access || 1);
      if (panes.map.classList.contains('sel')) {
        mapAcc += dt;
        if (mapAcc > MAP_TICK) { mapAcc = 0; drawSectorMap(ctx2); }
      }
    }
    if (Combat.active) cbBarsUpdate();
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

    /* — бой — */
    combatStart(c) {
      clearTimeout(cbCloseTimer);
      cbQueue = [];
      cbDraining = false;
      cbBusy = false;
      cbLog.innerHTML = '';
      document.getElementById('cbEnemyName').textContent = c.name;
      cbTitle.textContent = t('combat.title_tag') + c.name;
      buildCombatActions();
      open('combat');
      cbBarsUpdate();
      cbRefresh();
    },
    combatLine(l) { cbQueue.push(l); cbDrain(); },
    combatState() { cbBarsUpdate(); cbRefresh(); },
    combatEnd(result) {
      cbFlush();
      cbBusy = false;
      cbRefresh();
      const msg = result === 'win' ? t('combat.win') : result === 'lose' ? t('combat.lose') : t('combat.flee_msg');
      ctx.toast?.(msg, result === 'win' ? 'ok' : result === 'lose' ? 'bad' : 'warn');
      cbCloseTimer = setTimeout(() => { close('combat'); Combat.close(); }, result === 'flee' ? 500 : 1600);
    },
    get combatBusy() { return cbBusy || cbDraining; },
    setCombatBusy(v) { cbBusy = v; cbRefresh(); },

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

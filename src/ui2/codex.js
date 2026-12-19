/* =========================================================
   ui2 · GrailOS · справочник — 1:1 по 2D-донору.
   Поведение и разметка: 2d/js/screens-codex.js, стили: 2d/css/codex.css.
   Данные: assets/data/codex.json (sections / levels / entries / blocks).
   Строки — через t('ключ') из src/i18n.js.
   Состояние (что найдено, прочитано, уровень допуска) приходит снаружи;
   по умолчанию — пустой сеанс: открыты только записи с discover.always.
   ========================================================= */
import { t } from '../i18n.js';
import { host as coreHost } from '../core.js';

const DEFAULT_DATA_URL = new URL('../../assets/data/codex.json', import.meta.url).href;
const DEFAULT_SCENE = new URL('../../assets/img/bg_arrival.png', import.meta.url).href;
const NS = 'http://www.w3.org/2000/svg';

const FILTERS = [
  ['all', 'cx2.filter_all'],
  ['new', 'cx2.filter_new'],
  ['locked', 'cx2.filter_locked'],
  ['missing', 'cx2.filter_missing'],
  ['audio', 'cx2.filter_audio'],
  ['visual', 'cx2.filter_visual'],
];
const KIND_ICON = { text: '▤', document: '▦', audio: '◉', image: '◧', map: '◈', dossier: '◍' };
const KIND_KEY = {
  text: 'cx2.kind_text',
  document: 'cx2.kind_document',
  audio: 'cx2.kind_audio',
  image: 'cx2.kind_image',
  map: 'cx2.kind_map',
  dossier: 'cx2.kind_dossier',
};
const STATUS_ORDER = { new: 0, locked: 1, read: 2, missing: 3 };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function svgEl(tag, attrs) {
  const n = document.createElementNS(NS, tag);
  Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k]));
  return n;
}

function fmtTime(sec) {
  if (!isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}

/* Перевод строки из данных кодекса: ключ -> ru.json, fallback на само значение. */
function tx(key) {
  if (key == null || key === '') return key || '';
  const v = t(key);
  return v != null ? v : key;
}


export async function loadCodexData(url) {
  const res = await fetch(url || DEFAULT_DATA_URL, { cache: 'no-store' });
  if (!res.ok) throw new Error('codex.json: HTTP ' + res.status);
  return res.json();
}

/* состояние по умолчанию — пустой сеанс без предметов, улик и посещённых зон */
function createState(raw) {
  const s = raw || {};
  return {
    hero: s.hero || 'noa',
    found: s.found || null,
    read: s.read || {},
    seen: s.seen || {},
    loc: s.loc || null,
    facts: s.facts || {},
    flags: s.flags || {},
    items: s.items || [],
    quests: s.quests || {},
    credits: Number(s.credits) || 0,
    maskActive: !!s.maskActive,
    level: s.level || null,
    dict: s.dict || {},
  };
}

export async function mountCodex(host, opts = {}) {
  if (!host) throw new Error('mountCodex: не передан узел-хост');
  const data = opts.data || (await loadCodexData(opts.dataUrl));
  const entries = data.entries || {};
  const sections = data.sections || [];
  const levels = data.levels || [];
  const sectors = data.sectors || [];
  const st = createState(opts.state);
  const view = {
    section: sections[0] ? sections[0].id : '',
    entry: null,
    q: '',
    filter: 'all',
  };
  let listIds = [];
  let audio = null;
  let audioMeta = null;
  let lightbox = null;
  let destroyed = false;

  /* ---------- модель ---------- */
  function level() {
    if (st.level) return Math.max(1, Math.min(3, Number(st.level) || 1));
    let lv = 1;
    if (st.flags.unlock_server) lv = 2;
    if (lv >= 2 && st.facts.f_core) lv = 3;
    return lv;
  }

  function levelName(n) {
    const l = levels.filter((x) => x.n === n)[0];
    return l ? tx(l.name) : t('cx2.level_default', { n });
  }

  function hasItem(id) {
    return (st.items || []).indexOf(id) >= 0;
  }

  function met(d) {
    if (!d || d.always) return true;
    if (d.any) return d.any.some(met);
    if (d.hero && st.hero !== d.hero) return false;
    if (d.fact && !st.facts[d.fact]) return false;
    if (d.facts && !d.facts.every((f) => st.facts[f])) return false;
    if (d.item && !hasItem(d.item)) return false;
    if (d.flag && !st.flags[d.flag]) return false;
    if (d.quest) {
      const qs = st.quests[d.quest.id];
      if (!qs || !qs.done) return false;
      if (d.quest.branch && qs.branch !== d.quest.branch) return false;
    }
    if (d.location) {
      if (!(st.seen[d.location] || st.loc === d.location)) return false;
    }
    return true;
  }

  function foundOf(id) {
    if (st.found) return !!st.found[id];
    const en = entries[id];
    return !!(en && met(en.discover));
  }

  function statusOf(id) {
    const en = entries[id];
    if (!en) return 'missing';
    if (!foundOf(id)) return en.secret ? 'hidden' : 'missing';
    if (level() < (en.access || 1)) return 'locked';
    return st.read[id] ? 'read' : 'new';
  }

  function nameOf(kind, id) {
    const dict = st.dict[kind] || {};
    const item = dict[id];
    if (!item) return id;
    return typeof item === 'string' ? item : (item.name || item.title || id);
  }

  function sourceLabel(en) {
    function one(d) {
      if (!d || d.always) return t('cx2.source_reference');
      if (d.any) return d.any.map(one).filter(Boolean).join(' · ');
      if (d.fact) return t('cx2.source_fact', { name: nameOf('facts', d.fact) });
      if (d.facts) return t('cx2.source_facts', { names: d.facts.map((f) => nameOf('facts', f)).join(', ') });
      if (d.item) return t('cx2.source_item', { name: nameOf('items', d.item) });
      if (d.location) return t('cx2.source_zone', { name: nameOf('locations', d.location) });
      if (d.flag) return t('cx2.source_flag');
      if (d.hero) return t('cx2.source_hero', { name: nameOf('heroes', d.hero) });
      if (d.quest) return t('cx2.source_quest', { name: nameOf('quests', d.quest.id) });
      return '';
    }
    return one(en.discover);
  }

  function isOpen(id) {
    const en = entries[id];
    return !!(en && foundOf(id) && level() >= (en.access || 1));
  }

  function sectionOf(id) {
    return sections.filter((s) => s.id === entries[id].section)[0] || {};
  }

  function visibleEntries() {
    const q = view.q.trim().toLowerCase();
    const out = [];
    Object.keys(entries).forEach((id) => {
      const status = statusOf(id);
      if (status === 'hidden') return;
      const en = entries[id];
      if (view.q) {
        let hay = (tx(en.title) + ' ' + (en.tags || []).map(tx).join(' ')).toLowerCase();
        if (status === 'read' || status === 'new') {
          hay += ' ' + (en.blocks || []).map((b) => {
            const parts = [];
            if (b.text) parts.push(tx(b.text));
            if (b.caption) parts.push(tx(b.caption));
            if (b.title) parts.push(tx(b.title));
            if (b.by) parts.push(tx(b.by));
            if (b.reason) parts.push(tx(b.reason));
            if (Array.isArray(b.items)) parts.push(...b.items.map(tx));
            if (Array.isArray(b.transcript)) parts.push(...b.transcript.map(tx));
            if (Array.isArray(b.rows)) b.rows.forEach((r) => { if (Array.isArray(r)) parts.push(...r.map((c) => typeof c === 'string' ? tx(c) : '')); });
            return parts.join(' ');
          }).join(' ').toLowerCase();
        }
        if (hay.indexOf(q) < 0) return;
      } else if (en.section !== view.section) {
        return;
      }
      if (view.filter === 'new' && status !== 'new') return;
      if (view.filter === 'locked' && status !== 'locked') return;
      if (view.filter === 'missing' && status !== 'missing') return;
      if (view.filter === 'audio' && en.kind !== 'audio') return;
      if (view.filter === 'visual' && en.kind !== 'image' && en.kind !== 'map') return;
      out.push(id);
    });
    out.sort((a, b) => {
      const d = STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)];
      if (d) return d;
      return tx(entries[a].title).localeCompare(tx(entries[b].title), 'ru');
    });
    return out;
  }

  /* ---------- медиа ---------- */
  function stopAudio() {
    if (audio) {
      try { audio.pause(); } catch (e) { /* нет звука — и не надо */ }
      audio.removeAttribute('src');
      try { audio.load(); } catch (e) { /* игнорируем */ }
    }
    audioMeta = null;
  }

  function ensureAudio() {
    if (audio) return audio;
    audio = document.createElement('audio');
    audio.preload = 'none';
    audio.addEventListener('ended', () => {
      if (audioMeta) {
        audioMeta.btn.textContent = '▶';
        audioMeta.bar.style.width = '100%';
      }
      stopAudio();
    });
    audio.addEventListener('timeupdate', () => {
      if (!audioMeta || !audio.duration) return;
      audioMeta.bar.style.width = ((audio.currentTime / audio.duration) * 100).toFixed(1) + '%';
      audioMeta.time.textContent = fmtTime(audio.currentTime) + ' / ' + fmtTime(audio.duration);
    });
    audio.addEventListener('error', () => {
      if (!audioMeta) return;
      audioMeta.row.classList.add('is-broken');
      audioMeta.note.textContent = t('cx2.audio_broken');
      audioMeta.btn.disabled = true;
      audioMeta.tr.classList.add('is-open');
    });
    return audio;
  }

  function closeLightbox() {
    if (lightbox && lightbox.parentNode) lightbox.parentNode.removeChild(lightbox);
    lightbox = null;
  }

  function openLightbox(src, caption) {
    closeLightbox();
    lightbox = el('div', 'cx-lb');
    const img = document.createElement('img');
    img.className = 'cx-lb__img';
    img.src = src;
    img.alt = caption || '';
    lightbox.appendChild(img);
    if (caption) lightbox.appendChild(el('div', 'cx-lb__cap', caption));
    const close = el('button', 'cx-lb__x', '✕');
    close.type = 'button';
    close.addEventListener('click', (ev) => { ev.stopPropagation(); closeLightbox(); });
    lightbox.appendChild(close);
    lightbox.addEventListener('click', closeLightbox);
    root.appendChild(lightbox);
  }

  /* ---------- векторные схемы ---------- */
  /* раскладка карты: формат клеток на 620×300 — от числа секторов в данных,
     подписи — ключи i18n 'cx2.map_zone_<id>'. Один сектор — одна центральная клетка. */
  const MAP_CELLS = {
    1: [[20, 20, 580, 260]],
    2: [[20, 20, 270, 260], [330, 20, 270, 260]],
    3: [[20, 20, 180, 260], [220, 20, 180, 260], [420, 20, 180, 260]],
    4: [[20, 20, 270, 110], [330, 20, 270, 110], [20, 160, 270, 120], [330, 160, 270, 120]],
    5: [[20, 20, 180, 110], [220, 20, 200, 110], [440, 20, 160, 110], [20, 160, 280, 120], [320, 160, 280, 120]],
  };

  function drawSectors() {
    const box = el('div', 'cx-map');
    const svg = svgEl('svg', { viewBox: '0 0 620 300', class: 'cx-map__svg', preserveAspectRatio: 'xMidYMid meet' });
    const cells = MAP_CELLS[sectors.length] || MAP_CELLS[1];
    const pos = {};
    sectors.forEach((sec, i) => {
      const g = cells[i];
      if (g) pos[sec.id] = { x: g[0], y: g[1], w: g[2], h: g[3] };
    });
    sectors.forEach((sec) => {
      const p = pos[sec.id];
      if (!p) return;
      const target = 'cx_sec_' + sec.id;
      const g = svgEl('g', { class: 'cx-map__sec', tabindex: '0', role: 'button' });
      g.appendChild(svgEl('rect', { x: p.x, y: p.y, width: p.w, height: p.h, rx: 2 }));
      const name = svgEl('text', { x: p.x + 14, y: p.y + 30, class: 'cx-map__name' });
      name.textContent = t('cx2.map_zone_' + sec.id);
      g.appendChild(name);
      let line = '';
      const rows = [];
      tx(sec.desc || '').split(' ').forEach((w) => {
        if ((line + ' ' + w).trim().length > 26) { rows.push(line.trim()); line = w; } else line += ' ' + w;
      });
      if (line.trim()) rows.push(line.trim());
      rows.slice(0, 6).forEach((row, i) => {
        const d = svgEl('text', { x: p.x + 14, y: p.y + 52 + i * 15, class: 'cx-map__desc' });
        d.textContent = row;
        g.appendChild(d);
      });
      const known = (sec.rooms || []).filter((r) => (st.dict.locations || {})[r]).length;
      const cnt = svgEl('text', { x: p.x + p.w - 14, y: p.y + p.h - 12, class: 'cx-map__cnt' });
      cnt.textContent = known ? t('cx2.rooms', { n: known }) : t('cx2.none');
      g.appendChild(cnt);
      const go = () => { if (entries[target]) select(target); };
      g.addEventListener('click', go);
      g.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
      svg.appendChild(g);
    });
    box.appendChild(svg);
    const leg = el('div', 'cx-map__leg');
    leg.appendChild(el('span', null, t('cx2.map_link_legend')));
    leg.appendChild(el('span', null, t('cx2.map_click')));
    box.appendChild(leg);
    return box;
  }

  /* схема корпуса: разметка по секторам из данных */
  function drawStation() {
    const box = el('div', 'cx-map');
    const svg = svgEl('svg', { viewBox: '0 0 620 220', class: 'cx-map__svg' });
    svg.appendChild(svgEl('ellipse', { cx: 310, cy: 110, rx: 290, ry: 84, class: 'cx-map__hull' }));
    svg.appendChild(svgEl('ellipse', { cx: 310, cy: 110, rx: 210, ry: 58, class: 'cx-map__hull2' }));
    svg.appendChild(svgEl('line', { x1: 20, y1: 110, x2: 600, y2: 110, class: 'cx-map__axis' }));
    const n = Math.max(1, sectors.length);
    sectors.forEach((sec, i) => {
      const x = 110 + i * (430 / Math.max(1, n - 1 || 1));
      const px = n === 1 ? 310 : x;
      svg.appendChild(svgEl('line', { x1: px, y1: 34, x2: px, y2: 186, class: 'cx-map__bulk' }));
      const tick = svgEl('text', { x: px + 6, y: 26, class: 'cx-map__tick' });
      tick.textContent = t('cx2.map_zone_' + sec.id);
      svg.appendChild(tick);
    });
    svg.appendChild(svgEl('circle', { cx: 330, cy: 110, r: 9, class: 'cx-map__core' }));
    const cl = svgEl('text', { x: 330, y: 200, class: 'cx-map__tick', 'text-anchor': 'middle' });
    cl.textContent = t('cx2.title');
    svg.appendChild(cl);
    box.appendChild(svg);
    return box;
  }

  function drawMask() {
    const box = el('div', 'cx-map');
    const svg = svgEl('svg', { viewBox: '0 0 620 240', class: 'cx-map__svg' });
    svg.appendChild(svgEl('path', {
      d: 'M210 40 Q310 20 410 40 L430 130 Q310 200 190 130 Z', class: 'cx-map__mask',
    }));
    svg.appendChild(svgEl('path', { d: 'M240 90 Q310 74 380 90', class: 'cx-map__visor' }));
    svg.appendChild(svgEl('circle', { cx: 310, cy: 132, r: 12, class: 'cx-map__core' }));
    [
      [t('cx2.map_id'), 150, 60, 208, 62],
      [t('cx2.map_locks'), 150, 110, 196, 118],
      [t('cx2.map_ucu'), 470, 60, 414, 62],
      [t('cx2.map_grail'), 470, 110, 424, 118],
    ].forEach((p) => {
      svg.appendChild(svgEl('line', {
        x1: p[3], y1: p[4], x2: p[1] < 300 ? p[1] + 118 : p[1] - 8, y2: p[2], class: 'cx-map__axis',
      }));
      const tick = svgEl('text', {
        x: p[1], y: p[2] - 6, class: 'cx-map__tick', 'text-anchor': p[1] < 300 ? 'end' : 'start',
      });
      tick.textContent = p[0];
      svg.appendChild(tick);
    });
    box.appendChild(svg);
    return box;
  }

  function drawDeck() {
    const box = el('div', 'cx-map');
    const svg = svgEl('svg', { viewBox: '0 0 620 220', class: 'cx-map__svg' });
    svg.appendChild(svgEl('rect', { x: 30, y: 30, width: 560, height: 160, rx: 2, class: 'cx-map__hull2' }));
    [
      [t('cx2.map_counter'), 60, 60, 150, 60],
      [t('cx2.map_box'), 240, 60, 110, 60],
      [t('cx2.map_shuttle'), 390, 50, 170, 110],
      [t('cx2.map_antenna'), 60, 140, 150, 34],
    ].forEach((p) => {
      svg.appendChild(svgEl('rect', { x: p[1], y: p[2], width: p[3], height: p[4], rx: 2, class: 'cx-map__room' }));
      const tick = svgEl('text', { x: p[1] + 10, y: p[2] + 22, class: 'cx-map__tick' });
      tick.textContent = p[0];
      svg.appendChild(tick);
    });
    svg.appendChild(svgEl('circle', { cx: 135, cy: 157, r: 6, class: 'cx-map__core' }));
    box.appendChild(svg);
    return box;
  }

  const DRAW = { sectors: drawSectors, station: drawStation, mask: drawMask, deck: drawDeck };

  /* ---------- динамические разделы ---------- */
  function dynamicBlock(kind) {
    const lv = level();
    const wrap = el('div', 'cx-dyn');

    if (kind === 'profile') {
      if (!st.maskActive) {
        wrap.appendChild(el('div', 'cx-dyn__off', t('cx2.profile_off')));
        wrap.appendChild(el('div', 'hint', t('cx2.profile_off_hint')));
        return wrap;
      }
      wrap.appendChild(el('div', 'cx-dyn__name', nameOf('heroes', st.hero).toUpperCase()));
      const kv = el('div', 'cx-kv');
      const rows = [
        [t('cx2.profile_status'), st.hero === 'selin' ? t('cx2.profile_arrived') : t('cx2.profile_staff')],
        [t('cx2.profile_id'), t('cx2.profile_id_active')],
        [t('cx2.profile_operator'), 'GrailTech'],
        [t('cx2.profile_account'), t('cx2.profile_account_active')],
        [t('cx2.profile_level'), lv + ' · ' + levelName(lv)],
      ];
      if (st.hero === 'garik') {
        rows.push([t('cx2.profile_extra_status'), t('cx2.profile_extra_check')]);
        rows.push([t('cx2.profile_limits'), t('cx2.profile_limits_text')]);
        rows.push([t('cx2.profile_seized'), t('cx2.profile_seized_text')]);
      }
      rows.forEach((r) => {
        const row = el('div', 'cx-kv__row');
        row.appendChild(el('span', 'cx-kv__k', r[0]));
        row.appendChild(el('b', 'cx-kv__v', r[1]));
        kv.appendChild(row);
      });
      wrap.appendChild(kv);
      wrap.appendChild(el('div', 'cx-redact__why', t('cx2.profile_redact_why')));
      return wrap;
    }

    if (kind === 'ucu') {
      const kv = el('div', 'cx-kv');
      [
        [t('cx2.ucu_balance'), st.maskActive ? t('cx2.ucu_balance_value', { n: st.credits }) : t('cx2.ucu_not_active')],
        [t('cx2.ucu_ops'), st.maskActive ? t('cx2.ucu_ops_active') : t('cx2.ucu_ops_off')],
        [t('cx2.profile_id'), st.maskActive ? t('cx2.profile_id_active') : t('cx2.ucu_id_off')],
      ].forEach((r) => {
        const row = el('div', 'cx-kv__row');
        row.appendChild(el('span', 'cx-kv__k', r[0]));
        row.appendChild(el('b', 'cx-kv__v', r[1]));
        kv.appendChild(row);
      });
      wrap.appendChild(kv);
      return wrap;
    }

    if (kind === 'access') {
      levels.forEach((l) => {
        const row = el('div', 'cx-lvl' + (l.n === lv ? ' is-now' : l.n < lv ? ' is-have' : ' is-need'));
        row.appendChild(el('span', 'cx-lvl__n', String(l.n)));
        const m = el('div', 'cx-lvl__m');
        m.appendChild(el('div', 'cx-lvl__t', tx(l.name)));
        m.appendChild(el('div', 'cx-lvl__d', tx(l.desc)));
        m.appendChild(el('div', 'cx-lvl__h', t('cx2.condition', { text: tx(l.how) })));
        row.appendChild(m);
        row.appendChild(el('span', 'cx-lvl__s', l.n === lv ? t('cx2.lvl_current') : l.n < lv ? t('cx2.lvl_passed') : t('cx2.lvl_closed')));
        wrap.appendChild(row);
      });
      return wrap;
    }

    return wrap;
  }

  /* ---------- блоки статьи ---------- */
  function audioBlock(b, bi) {
    const row = el('div', 'cx-audio');
    row.setAttribute('data-test', 'cxaudio' + bi);
    const top = el('div', 'cx-audio__top');
    const btn = el('button', 'cx-audio__btn', '▶');
    btn.type = 'button';
    top.appendChild(btn);
    const meta = el('div', 'cx-audio__meta');
    meta.appendChild(el('div', 'cx-audio__t', b.title ? tx(b.title) : t('cx2.audio_default_title')));
    const note = el('div', 'cx-audio__note', t('cx2.audio_note'));
    meta.appendChild(note);
    top.appendChild(meta);
    const time = el('span', 'cx-audio__time', '0:00');
    top.appendChild(time);
    row.appendChild(top);
    const track = el('div', 'cx-audio__track');
    const bar = el('i', 'cx-audio__bar');
    track.appendChild(bar);
    row.appendChild(track);
    const trBtn = el('button', 'cx-audio__trbtn', t('cx2.transcript'));
    trBtn.type = 'button';
    const tr = el('div', 'cx-audio__tr');
    (b.transcript || []).forEach((line) => tr.appendChild(el('p', null, tx(line))));
    trBtn.addEventListener('click', () => tr.classList.toggle('is-open'));
    row.appendChild(trBtn);
    row.appendChild(tr);

    const metaInfo = { row, btn, bar, time, note, tr };
    btn.addEventListener('click', () => {
      const a = ensureAudio();
      if (audioMeta && audioMeta.row === row && !a.paused) {
        a.pause();
        btn.textContent = '▶';
        stopAudio();
        return;
      }
      stopAudio();
      audioMeta = metaInfo;
      a.src = b.src;
      const p = a.play();
      btn.textContent = '❚❚';
      if (p && p.catch) {
        p.catch(() => {
          note.textContent = t('cx2.audio_blocked');
          btn.textContent = '▶';
        });
      }
    });
    track.addEventListener('click', (ev) => {
      if (!audio || !audio.duration || !audioMeta || audioMeta.row !== row) return;
      const r = track.getBoundingClientRect();
      audio.currentTime = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)) * audio.duration;
    });
    return row;
  }

  function renderBlocks(host2, blocks) {
    (blocks || []).forEach((b, bi) => {
      if (b.t === 'p') host2.appendChild(el('p', 'cx-p', tx(b.text)));
      else if (b.t === 'h') host2.appendChild(el('h3', 'cx-h', tx(b.text)));
      else if (b.t === 'note') host2.appendChild(el('div', 'cx-note', tx(b.text)));
      else if (b.t === 'stamp') host2.appendChild(el('div', 'cx-stamp', tx(b.text)));
      else if (b.t === 'quote') {
        const q = el('blockquote', 'cx-quote');
        q.appendChild(el('p', null, tx(b.text)));
        if (b.by) q.appendChild(el('cite', null, tx(b.by)));
        host2.appendChild(q);
      } else if (b.t === 'list' || b.t === 'num') {
        const list = el(b.t === 'num' ? 'ol' : 'ul', 'cx-list');
        (b.items || []).forEach((text) => list.appendChild(el('li', null, tx(text))));
        host2.appendChild(list);
      } else if (b.t === 'kv') {
        const kv = el('div', 'cx-kv');
        (b.rows || []).forEach((r) => {
          const row = el('div', 'cx-kv__row');
          row.appendChild(el('span', 'cx-kv__k', tx(r[0])));
          row.appendChild(el('b', 'cx-kv__v', tx(r[1])));
          kv.appendChild(row);
        });
        host2.appendChild(kv);
      } else if (b.t === 'redact') {
        const need = b.level || 2;
        const box = el('div', 'cx-redact' + (level() >= need ? ' is-open' : ''));
        box.appendChild(el('div', 'cx-redact__bar',
          level() >= need ? t('cx2.redact_open', { n: need }) : t('cx2.redact_closed')));
        if (level() >= need) box.appendChild(el('p', 'cx-p', tx(b.text)));
        else box.appendChild(el('div', 'cx-redact__why', b.reason ? tx(b.reason) : t('cx2.redact_why')));
        host2.appendChild(box);
      } else if (b.t === 'link') {
        const linkText = b.text ? tx(b.text) : (entries[b.to] ? tx(entries[b.to].title) : b.to);
        const lb = el('button', 'cx-link', '→ ' + linkText);
        lb.type = 'button';
        lb.addEventListener('click', () => select(b.to));
        host2.appendChild(lb);
      } else if (b.t === 'image') {
        const fig = el('figure', 'cx-fig');
        const img = document.createElement('img');
        img.className = 'cx-fig__img';
        img.alt = b.caption ? tx(b.caption) : '';
        img.src = b.src || '';
        img.addEventListener('click', () => { if (b.src) openLightbox(b.src, b.caption ? tx(b.caption) : ''); });
        img.addEventListener('error', () => {
          fig.classList.add('is-broken');
          if (!fig.querySelector('.cx-fig__miss')) fig.appendChild(el('div', 'cx-fig__miss', t('cx2.image_missing')));
        });
        fig.appendChild(img);
        if (b.caption) fig.appendChild(el('figcaption', 'cx-fig__cap', tx(b.caption)));
        host2.appendChild(fig);
      } else if (b.t === 'svg') {
        const draw = DRAW[b.draw];
        if (draw) {
          const node = draw();
          if (b.caption) node.appendChild(el('div', 'cx-fig__cap', tx(b.caption)));
          host2.appendChild(node);
        }
      } else if (b.t === 'audio') {
        host2.appendChild(audioBlock(b, bi));
      }
    });
  }

  /* ---------- шапка ---------- */
  function buildHead() {
    const total = Object.keys(entries).length;
    const found = Object.keys(entries).filter((id) => foundOf(id)).length;
    const read = Object.keys(st.read).filter((id) => entries[id]).length;
    const pct = total ? Math.round((found / total) * 100) : 0;

    const head = el('div', 'cx-head');
    const left = el('div', 'cx-head__l');
    left.appendChild(el('p', 'kicker', t('cx2.kicker')));
    left.appendChild(el('h1', 'cx-head__title', t('cx2.title')));
    left.appendChild(el('div', 'cx-head__sub', t('cx2.sub', {
      n: level(),
      name: levelName(level()),
    })));
    head.appendChild(left);

    const right = el('div', 'cx-head__r');
    const prog = el('div', 'cx-prog');
    prog.appendChild(el('div', 'cx-prog__n', found + ' / ' + total));
    const bar = el('div', 'cx-prog__bar');
    const fill = el('i');
    fill.style.width = pct + '%';
    bar.appendChild(fill);
    prog.appendChild(bar);
    prog.appendChild(el('div', 'cx-prog__l', t('cx2.progress', { found: pct, read })));
    right.appendChild(prog);

    const back = el('button', 'btn btn--sm btn--ghost', t('cx2.exit'));
    back.type = 'button';
    back.setAttribute('data-test', 'cxback');
    back.addEventListener('click', exit);
    right.appendChild(back);
    head.appendChild(right);
    return head;
  }

  /* ---------- левая колонка ---------- */
  function buildRail() {
    const rail = el('div', 'cx-rail');

    const search = el('div', 'cx-search');
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = t('cx2.search');
    input.setAttribute('aria-label', t('cx2.search_aria'));
    input.value = view.q;
    input.addEventListener('input', () => {
      view.q = input.value;
      refreshList();
    });
    search.appendChild(input);
    rail.appendChild(search);

    const chips = el('div', 'cx-chips');
    FILTERS.forEach((f) => {
      const b = el('button', 'cx-chip' + (view.filter === f[0] ? ' on' : ''), t(f[1]));
      b.type = 'button';
      b.setAttribute('data-test', 'cxfilter_' + f[0]);
      b.addEventListener('click', () => {
        view.filter = f[0];
        render();
      });
      chips.appendChild(b);
    });
    rail.appendChild(chips);

    const nav = el('div', 'cx-nav');
    sections.forEach((sec) => {
      const ids = Object.keys(entries).filter((id) => entries[id].section === sec.id);
      const vis = ids.filter((id) => statusOf(id) !== 'hidden');
      const got = ids.filter((id) => foundOf(id)).length;
      const b = el('button', 'cx-nav__i' + (view.section === sec.id && !view.q ? ' on' : ''));
      b.type = 'button';
      b.setAttribute('data-test', 'cxsec_' + sec.id);
      const m = el('div', 'cx-nav__m');
      m.appendChild(el('div', 'cx-nav__t', tx(sec.title)));
      m.appendChild(el('div', 'cx-nav__h', tx(sec.hint)));
      b.appendChild(m);
      b.appendChild(el('span', 'cx-nav__c', got + '/' + vis.length));
      b.addEventListener('click', () => {
        view.q = '';
        view.section = sec.id;
        view.entry = null;
        render();
      });
      nav.appendChild(b);
    });
    rail.appendChild(nav);
    rail.appendChild(el('div', 'cx-rail__foot', t('cx2.rail_foot')));
    return rail;
  }

  /* ---------- список ---------- */
  function buildList() {
    const box = el('div', 'cx-list');
    box.setAttribute('data-ui2', 'list');
    listIds = visibleEntries();
    if (!listIds.length) {
      box.appendChild(el('div', 'empty', view.q ? t('cx2.empty_search') : t('cx2.empty_section')));
      return box;
    }
    listIds.forEach((id) => {
      const en = entries[id];
      const status = statusOf(id);
      const row = el('button', 'cx-row cx-row--' + status + (view.entry === id ? ' on' : ''));
      row.type = 'button';
      row.setAttribute('data-test', 'cxrow_' + id);
      row.appendChild(el('span', 'cx-row__i', KIND_ICON[en.kind] || '▤'));
      const m = el('div', 'cx-row__m');
      m.appendChild(el('div', 'cx-row__t', status === 'missing' ? t('cx2.redacted_title') : tx(en.title)));
      let sub;
      if (status === 'missing') sub = t('cx2.missing_row', { source: sourceLabel(en) });
      else if (status === 'locked') sub = t('cx2.locked_row', { n: en.access, name: levelName(en.access) });
      else sub = t(KIND_KEY[en.kind] || 'cx2.kind_text') + (en.secret ? ' · ' + t('cx2.offrecord') : '');
      m.appendChild(el('div', 'cx-row__s', sub));
      row.appendChild(m);
      row.appendChild(el('span', 'cx-row__b',
        status === 'new' ? t('cx2.badge_new') : status === 'locked' ? '🔒' : status === 'missing' ? '—' : ''));
      row.addEventListener('click', () => { select(id); });
      box.appendChild(row);
    });
    return box;
  }

  /* ---------- статья ---------- */
  function buildReader() {
    const box = el('div', 'cx-read');
    box.setAttribute('data-ui2', 'read');
    const id = view.entry;
    if (!id || !entries[id]) {
      box.appendChild(el('div', 'empty', t('cx2.pick')));
      return box;
    }
    const en = entries[id];
    const status = statusOf(id);
    const sec = sectionOf(id);

    const head = el('div', 'cx-read__head');
    head.appendChild(el('div', 'cx-read__kick', tx(sec.kicker || '')));
    head.appendChild(el('h2', 'cx-read__title', status === 'missing' ? t('cx2.not_found') : tx(en.title)));
    const meta = el('div', 'cx-read__meta');
    [
      t(KIND_KEY[en.kind] || 'cx2.kind_text'),
      t('cx2.tag_access', { n: en.access || 1 }),
      sourceLabel(en),
    ].forEach((x) => meta.appendChild(el('span', 'cx-tag', x)));
    head.appendChild(meta);
    box.appendChild(head);

    if (status === 'missing') {
      const lock = el('div', 'cx-lock');
      lock.appendChild(el('div', 'cx-lock__t', t('cx2.no_data_title')));
      lock.appendChild(el('p', 'cx-p', t('cx2.no_data_text')));
      lock.appendChild(el('div', 'cx-lock__how', t('cx2.source_prefix', { source: sourceLabel(en) })));
      box.appendChild(lock);
      return box;
    }

    if (status === 'locked') {
      const lock = el('div', 'cx-lock');
      lock.appendChild(el('div', 'cx-lock__t', t('cx2.locked_title')));
      lock.appendChild(el('p', 'cx-p', t('cx2.locked_text', { n: en.access, name: levelName(en.access) })));
      const lv = levels.filter((l) => l.n === en.access)[0];
      if (lv) lock.appendChild(el('div', 'cx-lock__how', t('cx2.condition', { text: tx(lv.how) })));
      const toAccess = el('button', 'cx-link', t('cx2.to_levels'));
      toAccess.type = 'button';
      toAccess.addEventListener('click', () => select('cx_access'));
      lock.appendChild(toAccess);
      box.appendChild(lock);
      return box;
    }

    const body = el('div', 'cx-read__body');
    if (en.dynamic) body.appendChild(dynamicBlock(en.dynamic));
    renderBlocks(body, en.blocks);
    const heroBlocks = en.hero && en.hero[st.hero];
    if (heroBlocks) renderBlocks(body, heroBlocks.blocks);
    box.appendChild(body);

    const react = en.react && en.react[st.hero];
    if (react && react.length) {
      const r = el('div', 'cx-react');
      r.appendChild(el('div', 'cx-react__t', t('cx2.react', { name: nameOf('heroes', st.hero).toUpperCase() })));
      react.forEach((line) => r.appendChild(el('p', null, tx(line))));
      box.appendChild(r);
    }

    if (en.related && en.related.length) {
      const rel = el('div', 'cx-rel');
      rel.appendChild(el('div', 'cx-rel__t', t('cx2.related')));
      const row = el('div', 'cx-rel__row');
      en.related.forEach((rid) => {
        if (!entries[rid]) return;
        const rst = statusOf(rid);
        if (rst === 'hidden') return;
        const b = el('button', 'cx-rel__i' + (rst === 'missing' ? ' is-miss' : rst === 'locked' ? ' is-lock' : ''),
          rst === 'missing' ? t('cx2.redacted_related') : tx(entries[rid].title));
        b.type = 'button';
        b.addEventListener('click', () => select(rid));
        row.appendChild(b);
      });
      rel.appendChild(row);
      box.appendChild(rel);
    }

    const idx = listIds.indexOf(id);
    const nav = el('div', 'cx-read__nav');
    const prev = el('button', 'btn btn--sm btn--ghost', t('cx2.prev'));
    prev.type = 'button';
    prev.disabled = idx <= 0;
    prev.addEventListener('click', () => { if (idx > 0) select(listIds[idx - 1]); });
    const next = el('button', 'btn btn--sm btn--ghost', t('cx2.next'));
    next.type = 'button';
    next.disabled = idx < 0 || idx >= listIds.length - 1;
    next.addEventListener('click', () => { if (idx >= 0 && idx < listIds.length - 1) select(listIds[idx + 1]); });
    nav.appendChild(prev);
    nav.appendChild(el('span', 'hint', t('cx2.hint')));
    nav.appendChild(next);
    box.appendChild(nav);
    return box;
  }

  /* ---------- каркас экрана ---------- */
  const root = el('div', 'ui2 ui2--codex');
  const stage = el('div', 'stage mode-scene');
  const scene = el('div', 'scene is-on');
  scene.style.backgroundImage = 'url("' + (opts.scene || DEFAULT_SCENE) + '")';
  stage.appendChild(scene);
  stage.appendChild(el('div', 'core'));
  stage.appendChild(el('div', 'scrim'));
  stage.appendChild(el('div', 'vignette'));
  stage.appendChild(el('div', 'scanlines'));
  stage.appendChild(el('div', 'grain'));
  root.appendChild(stage);

  const app = el('main', 'app');
  root.appendChild(app);

  function mountScreen() {
    app.textContent = '';
    const screen = el('div', 'screen');
    screen.appendChild(buildHead());
    const wrap = el('div', 'cx');
    wrap.appendChild(buildRail());
    wrap.appendChild(buildList());
    wrap.appendChild(buildReader());
    screen.appendChild(wrap);
    app.appendChild(screen);
  }

  function firstEntry() {
    const vis = visibleEntries();
    const open = vis.filter((id) => isOpen(id))[0];
    return open || vis[0] || null;
  }

  function render() {
    if (destroyed) return;
    if (!view.entry) view.entry = firstEntry();
    stopAudio();
    closeLightbox();
    mountScreen();
    if (view.entry) markRead(view.entry);
  }

  function refreshList() {
    const old = app.querySelector('[data-ui2="list"]');
    if (!old) return;
    const fresh = buildList();
    old.parentNode.replaceChild(fresh, old);
  }

  function markRead(id) {
    const en = entries[id];
    if (!en || !isOpen(id) || st.read[id]) return;
    /* запись открыта: флаг read:<id> ставится намерением setFact */
    coreHost().dispatch({ name: 'setFact', payload: { id: 'read:' + id, silent: true } });
    refreshList();
  }

  function select(id) {
    if (!entries[id]) return;
    view.entry = id;
    view.section = entries[id].section;
    stopAudio();
    closeLightbox();
    const old = app.querySelector('[data-ui2="read"]');
    if (old) {
      const fresh = buildReader();
      old.parentNode.replaceChild(fresh, old);
      fresh.scrollTop = 0;
    }
    refreshList();
    markRead(id);
    app.querySelectorAll('.cx-nav__i').forEach((b) => {
      b.classList.toggle('on', b.getAttribute('data-test') === 'cxsec_' + view.section && !view.q);
    });
  }

  function exit() {
    stopAudio();
    closeLightbox();
    const from = { section: view.section, entry: view.entry };
    view.entry = null;
    view.q = '';
    view.filter = 'all';
    root.dispatchEvent(new CustomEvent('ui2:codex-exit', { detail: from, bubbles: true }));
    if (opts.onExit) opts.onExit(from);
  }

  /* ---------- клавиатура ---------- */
  function onKey(e) {
    if (destroyed) return;
    const tag = (e.target && e.target.tagName ? e.target.tagName : '').toLowerCase();
    if (e.key === 'Escape') {
      if (lightbox) {
        e.stopPropagation();
        closeLightbox();
        return;
      }
      if (tag === 'input') {
        e.target.blur();
        return;
      }
      e.stopPropagation();
      exit();
      return;
    }
    if (tag === 'input' || tag === 'textarea') return;
    if (e.key === '/') {
      e.preventDefault();
      const s = root.querySelector('.cx-search input');
      if (s) s.focus();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!listIds.length) return;
      const cur = listIds.indexOf(view.entry);
      const pos = e.key === 'ArrowDown'
        ? Math.min(listIds.length - 1, cur + 1)
        : Math.max(0, cur - 1);
      const row = root.querySelector('[data-test="cxrow_' + listIds[pos] + '"]');
      if (row) {
        row.focus();
        row.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
  }

  host.textContent = '';
  host.appendChild(root);
  render();
  document.addEventListener('keydown', onKey, true);
  const onI18nReload = () => { if (!destroyed) render(); };
  document.addEventListener('i18n:reload', onI18nReload);

  return {
    root,
    data,
    level,
    status: statusOf,
    unread() {
      return Object.keys(entries).filter((id) => statusOf(id) === 'new').length;
    },
    state: st,
    select,
    exit,
    destroy() {
      destroyed = true;
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('i18n:reload', onI18nReload);
      stopAudio();
      closeLightbox();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}

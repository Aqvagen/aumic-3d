/* =========================================================
   ui2 · настройки: звук, профиль графики, лимит FPS, изометрия,
   крупный шрифт, скан-линии и плеер.
   Перенесено из src/shell2d.js (настройки) и встроенного скрипта плеера
   из index.html. Дорожки — assets/data/audio.json, названия — t(track.key).
   ========================================================= */
import { Store } from '../core.js';
import { CONFIG } from '../data.js';
import { t } from '../i18n.js';
import AUDIO from '../../assets/data/audio.json' with { type: 'json' };

const VIEW_KEY = CONFIG.settingsKey + '_view';
const VIEW = { scan: true, font: false };

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* строка настроек: подпись слева, контрол справа */
function row(labelKey, control, valueId) {
  const r = el('label', 'p2d-row');
  r.appendChild(el('span', null, t(labelKey)));
  r.appendChild(control);
  if (valueId) r.appendChild(valueId);
  return r;
}

export function mountSettings(host, ctx = {}) {
  const root = el('div', 'p2d-overlay');
  root.id = 'settings2d';
  const panel = el('div', 'p2d-panel p2d-panel--wide');

  const head = el('div', 'p2d-head');
  head.appendChild(el('span', 'p2d-lamp'));
  head.appendChild(el('h2', null, t('settings.title')));
  const closeBtn = el('button', 'p2d-close', t('win.close'));
  closeBtn.type = 'button';
  closeBtn.id = 'settingsClose';
  head.appendChild(closeBtn);
  panel.appendChild(head);

  const rows = el('div', 'p2d-rows');

  /* громкость микса */
  const vol = el('input');
  vol.type = 'range';
  vol.min = '0';
  vol.max = '100';
  vol.value = '55';
  vol.id = 'setVol';
  const volVal = el('b', null, '55');
  volVal.id = 'setVolVal';
  rows.appendChild(row('settings.volume', vol, volVal));

  /* профиль графики */
  const profile = el('select');
  profile.id = 'setProfile';
  [['potato', 'settings.profile_potato'], ['opt', 'settings.profile_opt'], ['max', 'settings.profile_max']]
    .forEach(([v, key]) => {
      const o = el('option', null, t(key));
      o.value = v;
      profile.appendChild(o);
    });
  rows.appendChild(row('settings.profile', profile));

  /* лимит FPS */
  const fps = el('select');
  fps.id = 'setFps';
  ['30', '45', '60', '90', '0'].forEach((v) => {
    const o = el('option', null, v === '0' ? t('settings.fps_off') : v);
    o.value = v;
    fps.appendChild(o);
  });
  rows.appendChild(row('settings.fps', fps));

  /* изометрия */
  const iso = el('input');
  iso.type = 'checkbox';
  iso.id = 'setIso';
  rows.appendChild(row('settings.iso', iso));

  /* крупный шрифт */
  const bigFont = el('input');
  bigFont.type = 'checkbox';
  bigFont.id = 'setBigFont';
  rows.appendChild(row('settings.big_font', bigFont));

  /* скан-линии */
  const scan = el('input');
  scan.type = 'checkbox';
  scan.id = 'setScan';
  rows.appendChild(row('settings.scan', scan));

  panel.appendChild(rows);

  /* ── плеер ── */
  const playerGroup = el('div', 'p2d-rows');
  const mplayer = el('div', 'mplayer');
  const mpHead = el('div', 'mplayer__head');
  mpHead.appendChild(el('span', null, t('settings.player')));
  mpHead.appendChild(el('span', 'mplayer__src', t('settings.player_format')));
  mplayer.appendChild(mpHead);
  const nowPlaying = el('div', 'mplayer__now', '—');
  nowPlaying.id = 'plTrack';
  mplayer.appendChild(nowPlaying);

  const ctrl = el('div', 'mplayer__ctrl');
  const bPrev = el('button', 'btn', '◀');
  bPrev.type = 'button';
  bPrev.id = 'plPrev';
  bPrev.title = t('settings.prev');
  const bPlay = el('button', 'btn btn-primary', '▶');
  bPlay.type = 'button';
  bPlay.id = 'plPlay';
  bPlay.title = t('settings.play');
  const bNext = el('button', 'btn', '▶❙');
  bNext.type = 'button';
  bNext.id = 'plNext';
  bNext.title = t('settings.next');
  [bPrev, bPlay, bNext].forEach((b) => ctrl.appendChild(b));

  const volRow = el('div', 'mplayer__vol');
  volRow.appendChild(el('span', null, t('settings.player_volume')));
  const plVol = el('input');
  plVol.type = 'range';
  plVol.min = '0';
  plVol.max = '100';
  plVol.value = '55';
  plVol.id = 'plVol';
  const plVolVal = el('span', null, '55');
  plVolVal.id = 'plVolVal';
  volRow.appendChild(plVol);
  volRow.appendChild(plVolVal);
  ctrl.appendChild(volRow);
  mplayer.appendChild(ctrl);

  const trackList = el('div', 'mplayer__list');
  trackList.id = 'plList';
  mplayer.appendChild(trackList);
  playerGroup.appendChild(mplayer);
  panel.appendChild(playerGroup);

  panel.appendChild(el('div', 'p2d-foot', t('settings.foot')));
  root.appendChild(panel);
  host.appendChild(root);

  const audio = el('audio');
  audio.id = 'h2dAudio';
  audio.preload = 'none';
  root.appendChild(audio);

  /* ── плеер: состояние и поведение ── */
  const tracks = (AUDIO && AUDIO.tracks) || [];
  let idx = 0, playing = false;

  const srcFor = (name) => new URL('../../assets/audio/' + name + '.ogg', import.meta.url).href;
  const titleOf = (i) => (tracks[i] ? t(tracks[i].key) : '');

  function mark() {
    trackList.querySelectorAll('[data-track]').forEach((b) => {
      const i = +b.dataset.track;
      b.classList.toggle('on', i === idx);
      b.classList.toggle('playing', playing && i === idx);
    });
  }

  function load(i) {
    const track = tracks[i];
    if (!track) return;
    audio.src = srcFor(track.file);
    audio.load();
    nowPlaying.textContent = titleOf(i);
    mark();
  }

  function setPlaying(on) {
    playing = on;
    bPlay.textContent = on ? '❚❚' : '▶';
    mark();
  }

  function play() {
    audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
  }

  function setAudioVolume(v) {
    audio.volume = v;
    plVol.value = String(Math.round(v * 100));
    plVolVal.textContent = String(Math.round(v * 100));
  }

  if (tracks.length) {
    tracks.forEach((track, i) => {
      const b = el('button', 'mtrack');
      b.type = 'button';
      b.dataset.track = String(i);
      b.appendChild(el('span', 'mtrack__n', String(i + 1).padStart(2, '0')));
      b.appendChild(el('span', 'mtrack__t', t(track.key)));
      b.appendChild(el('span', 'mtrack__b', 'OGG'));
      b.addEventListener('click', () => { idx = i; load(i); play(); });
      trackList.appendChild(b);
    });
    setAudioVolume(typeof AUDIO.defaultVolume === 'number' ? AUDIO.defaultVolume : .55);
    load(0);
  } else {
    nowPlaying.textContent = t('settings.player_empty');
    [bPrev, bPlay, bNext, plVol].forEach((b) => { b.disabled = true; });
  }

  bPlay.addEventListener('click', () => { if (playing) { audio.pause(); setPlaying(false); return; } play(); });
  bNext.addEventListener('click', () => {
    if (!tracks.length) return;
    idx = (idx + 1) % tracks.length;
    load(idx);
    if (playing) play();
  });
  bPrev.addEventListener('click', () => {
    if (!tracks.length) return;
    idx = (idx - 1 + tracks.length) % tracks.length;
    load(idx);
    if (playing) play();
  });
  audio.addEventListener('ended', () => {
    if (!tracks.length) return;
    idx = (idx + 1) % tracks.length;
    load(idx);
    play();
  });
  plVol.addEventListener('input', () => setAudioVolume(+plVol.value / 100));

  /* ── вид ── */
  function loadView() {
    try {
      const saved = JSON.parse(Store.get(VIEW_KEY) || 'null');
      if (saved) {
        if (typeof saved.scan === 'boolean') VIEW.scan = saved.scan;
        if (typeof saved.font === 'boolean') VIEW.font = saved.font;
      }
    } catch (e) { /* настройки вида по умолчанию */ }
  }
  const saveView = () => Store.set(VIEW_KEY, JSON.stringify(VIEW));
  function applyView() {
    document.body.classList.toggle('big-font', !!VIEW.font);
    document.body.classList.toggle('no-scan', !VIEW.scan);
  }

  /* ── звук и графика ── */
  function sync() {
    const a = ctx.api();
    const params = a?.params;
    if (params) {
      vol.value = String(Math.round((params.vol ?? .55) * 100));
      profile.value = params.profile || 'opt';
      fps.value = String(params.fps ?? 60);
      iso.checked = !!params.iso;
    }
    volVal.textContent = vol.value;
    const muted = document.body.classList.contains('is-muted');
    audio.muted = muted;
    bigFont.checked = !!VIEW.font;
    scan.checked = !!VIEW.scan;
  }

  function setVolume(v) {
    const a = ctx.api();
    if (a) a.setParam('vol', v);
    vol.value = String(Math.round(v * 100));
    volVal.textContent = String(Math.round(v * 100));
    setAudioVolume(v);
  }

  vol.addEventListener('input', () => setVolume(+vol.value / 100));
  profile.addEventListener('change', () => ctx.api()?.setParam('profile', profile.value));
  fps.addEventListener('change', () => ctx.api()?.setParam('fps', +fps.value));
  iso.addEventListener('change', () => ctx.api()?.setIso(iso.checked));
  bigFont.addEventListener('change', () => { VIEW.font = bigFont.checked; applyView(); saveView(); });
  scan.addEventListener('change', () => { VIEW.scan = scan.checked; applyView(); saveView(); });
  closeBtn.addEventListener('click', () => close());

  loadView();
  applyView();

  function open() {
    root.classList.add('open');
    sync();
    ctx.onOpenChange?.();
  }
  function close() {
    root.classList.remove('open');
    ctx.onOpenChange?.();
  }
  const isOpen = () => root.classList.contains('open');

  return { root, open, close, isOpen, sync, toggle: () => (isOpen() ? close() : open()) };
}

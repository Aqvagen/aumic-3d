/* =========================================================
   ui2 · настройки: звук, профиль графики, лимит FPS, изометрия,
   крупный шрифт, скан-линии и плеер.
   Перенесено из src/shell2d.js (настройки) и встроенного скрипта плеера
   из index.html. Дорожки — assets/data/audio.json, названия — t(track.key).

   Что где живёт:
   · громкость, профиль, FPS, изометрия — параметры движка (api().params),
     движок сам пишет их в localStorage (persist);
   · крупный шрифт и скан-линии — режимы вида, ключ settingsKey + '_view';
   · плеер — отдельный <audio> и своя громкость, ключ settingsKey + '_player'.
   Громкость микса и громкость плеера независимы.
   ========================================================= */
import { Store } from '../core.js';
import { CONFIG } from '../data.js';
import { t } from '../i18n.js';
import { sessionDialog } from './session-dialog.js';
import AUDIO from '../../assets/data/audio.json' with { type: 'json' };

const VIEW_KEY = CONFIG.settingsKey + '_view';
const PLAYER_KEY = CONFIG.settingsKey + '_player';
const VIEW = { scan: true, font: false };

/* форматы дорожек: первый, который умеет браузер. В assets/audio лежат оба
   (OGG для Chromium/Firefox, M4A для Safari) */
const MIME = { ogg: 'audio/ogg', m4a: 'audio/mp4' };
const FORMATS = ['ogg', 'm4a'];

const FALLBACK_VOLUME = .55;
const FALLBACK_PROFILE = 'opt';
const FALLBACK_FPS = 60;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* строка настроек: подпись слева, контрол справа */
function row(labelKey, control, valueBox) {
  const r = el('label', 'p2d-row');
  r.appendChild(el('span', null, t(labelKey)));
  r.appendChild(control);
  if (valueBox) r.appendChild(valueBox);
  return r;
}

export function mountSettings(host, ctx = {}) {
  const root = el('div', 'p2d-overlay');
  root.id = 'settings2d';
  const panel = el('div', 'p2d-panel p2d-panel--wide');

  const head = el('div', 'p2d-head');
  head.appendChild(el('span', 'p2d-lamp'));
  const title = el('h2', null, t('settings.title'));
  head.appendChild(title);
  const dialog = sessionDialog(root, title, close, ctx.onOpenChange);
  const closeBtn = el('button', 'p2d-close', t('win.close'));
  closeBtn.type = 'button';
  closeBtn.id = 'settingsClose';
  head.appendChild(closeBtn);
  panel.appendChild(head);

  const layout = el('div', 'settings-layout');
  const tabs = el('div', 'settings-tabs');
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', t('settings.title'));
  layout.appendChild(tabs);
  panel.appendChild(layout);
  const groups = [];
  let current = 0;
  function choose(index) {
    current = index;
    groups.forEach(({ tab, page }, i) => {
      tab.tabIndex = i === index ? 0 : -1;
      tab.setAttribute('aria-selected', String(i === index));
      page.hidden = i !== index;
    });
  }
  function group(id) {
    const index = groups.length;
    const tab = el('button', 'settings-tab');
    tab.type = 'button';
    tab.id = 'settingsTab-' + id;
    tab.setAttribute('role', 'tab');
    const num = el('span', null, String(index + 1).padStart(2, '0'));
    num.setAttribute('aria-hidden', 'true');
    tab.appendChild(num);
    tab.appendChild(el('b', null, t('settings.group_' + id)));
    const page = el('section', 'p2d-rows');
    page.id = 'settingsPage-' + id;
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-labelledby', tab.id);
    tab.setAttribute('aria-controls', page.id);
    tab.addEventListener('click', () => choose(index));
    tab.addEventListener('keydown', e => {
      const count = groups.length;
      const next = { ArrowLeft: (index + count - 1) % count, ArrowUp: (index + count - 1) % count,
        ArrowRight: (index + 1) % count, ArrowDown: (index + 1) % count, Home: 0, End: count - 1 }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      choose(next);
      groups[next].tab.focus();
    });
    tabs.appendChild(tab);
    layout.appendChild(page);
    groups.push({ tab, page });
    return page;
  }
  const graphics = group('graphics');
  const sound = group('audio');
  const battle = group('battle');
  const view = group('ui');
  choose(0);

  /* ── звук ── */
  const vol = el('input');
  vol.type = 'range';
  vol.min = '0';
  vol.max = '100';
  vol.value = String(Math.round(FALLBACK_VOLUME * 100));
  vol.id = 'setVol';
  const volVal = el('b', null, vol.value);
  volVal.id = 'setVolVal';
  sound.appendChild(row('settings.volume', vol, volVal));

  /* ── графика ── */
  const profile = el('select');
  profile.id = 'setProfile';
  [['potato', 'settings.profile_potato'], ['opt', 'settings.profile_opt'],
    ['max', 'settings.profile_max'], ['ultra', 'settings.profile_ultra'],
    ['ultra2', 'settings.profile_ultra2']]
    .forEach(([v, key]) => {
      const o = el('option', null, t(key));
      o.value = v;
      profile.appendChild(o);
    });
  graphics.appendChild(row('settings.profile', profile));

  const fps = el('select');
  fps.id = 'setFps';
  ['30', '45', '60', '90', '0'].forEach((v) => {
    const o = el('option', null, v === '0' ? t('settings.fps_off') : v);
    o.value = v;
    fps.appendChild(o);
  });
  graphics.appendChild(row('settings.fps', fps));

  const iso = el('input');
  iso.type = 'checkbox';
  iso.id = 'setIso';
  graphics.appendChild(row('settings.iso', iso));

  const perfHud = el('input');
  perfHud.type = 'checkbox';
  perfHud.id = 'setPerfHud';
  graphics.appendChild(row('settings.perf_hud', perfHud));

  /* ── бой ── */
  const ai = el('select');
  ai.id = 'setAi';
  [['easy', 'settings.ai_easy'], ['normal', 'settings.ai_normal'], ['hard', 'settings.ai_hard']]
    .forEach(([v, key]) => {
      const o = el('option', null, t(key));
      o.value = v;
      ai.appendChild(o);
    });
  battle.appendChild(row('settings.ai_difficulty', ai));

  const crit = el('input');
  crit.type = 'checkbox';
  crit.id = 'setCritCam';
  battle.appendChild(row('settings.crit_cam', crit));
  // Fast enemy mode display and control
  const fastEnemyModeDisplay = el('button');
  fastEnemyModeDisplay.type = 'button';
  fastEnemyModeDisplay.className = 'b2d-settings-btn';
  fastEnemyModeDisplay.id = 'setFastEnemyMode';
  
  function updateFastEnemyModeDisplay() {
    const params=ctx.api()?.params||{};
    const mode = [0,1,2,3].includes(params.fastEnemyMode) ? params.fastEnemyMode : (params.fastEnemyTurns===true?2:1);
    const modeNames = {1: '×1', 2: '×2', 3: '×3', 0: t('combat.enemy_rate_skip') || 'Skip'};
    fastEnemyModeDisplay.textContent = modeNames[mode] || '×2';
    fastEnemyModeDisplay.title = t('settings.fast_enemy_mode_hint') + ' — ' + modeNames[mode];
    fastEnemyModeDisplay.setAttribute('aria-label', t('settings.fast_enemy_mode_hint') + ' — ' + modeNames[mode]);
  }
  
  fastEnemyModeDisplay.addEventListener('click', () => {
    const params=ctx.api()?.params||{};
    const currentMode = [0,1,2,3].includes(params.fastEnemyMode) ? params.fastEnemyMode : (params.fastEnemyTurns===true?2:1);
    const nextMode = currentMode >= 3 ? 0 : currentMode + 1;
    ctx.api()?.setParam('fastEnemyMode', nextMode);
    updateFastEnemyModeDisplay();
  });
  
  battle.appendChild(row('settings.fast_enemy_mode', fastEnemyModeDisplay));

  /* ── интерфейс ── */
  const bigFont = el('input');
  bigFont.type = 'checkbox';
  bigFont.id = 'setBigFont';
  view.appendChild(row('settings.big_font', bigFont));

  const scan = el('input');
  scan.type = 'checkbox';
  scan.id = 'setScan';
  view.appendChild(row('settings.scan', scan));

  /* ── плеер ── */
  const mplayer = el('div', 'mplayer');
  const mpHead = el('div', 'mplayer__head');
  mpHead.appendChild(el('span', null, t('settings.player')));
  mpHead.appendChild(el('span', 'mplayer__src', t('settings.player_format')));
  mplayer.appendChild(mpHead);
  const nowPlaying = el('div', 'mplayer__now', t('settings.glyph_none'));
  nowPlaying.id = 'plTrack';
  mplayer.appendChild(nowPlaying);

  const ctrl = el('div', 'mplayer__ctrl');
  const bPrev = el('button', 'btn', t('settings.glyph_prev'));
  bPrev.type = 'button';
  bPrev.id = 'plPrev';
  bPrev.title = t('settings.prev');
  const bPlay = el('button', 'btn btn-primary', t('settings.glyph_play'));
  bPlay.type = 'button';
  bPlay.id = 'plPlay';
  bPlay.title = t('settings.play');
  const bNext = el('button', 'btn', t('settings.glyph_next'));
  bNext.type = 'button';
  bNext.id = 'plNext';
  bNext.title = t('settings.next');
  [bPrev, bPlay, bNext].forEach(b => {
    b.setAttribute('aria-label', b.title);
    ctrl.appendChild(b);
  });

  const volRow = el('label', 'mplayer__vol');
  volRow.appendChild(el('span', null, t('settings.player_volume')));
  const plVol = el('input');
  plVol.type = 'range';
  plVol.min = '0';
  plVol.max = '100';
  plVol.value = String(Math.round(FALLBACK_VOLUME * 100));
  plVol.id = 'plVol';
  const plVolVal = el('span', null, plVol.value);
  plVolVal.id = 'plVolVal';
  volRow.appendChild(plVol);
  volRow.appendChild(plVolVal);
  ctrl.appendChild(volRow);
  mplayer.appendChild(ctrl);

  const trackList = el('div', 'mplayer__list');
  trackList.id = 'plList';
  mplayer.appendChild(trackList);
  sound.appendChild(mplayer);

  panel.appendChild(el('div', 'p2d-foot', t('settings.foot')));
  root.appendChild(panel);
  host.appendChild(root);

  const audio = el('audio');
  audio.id = 'h2dAudio';
  audio.preload = 'none';
  root.appendChild(audio);

  /* ── плеер: состояние и поведение ── */
  const tracks = (AUDIO && AUDIO.tracks) || [];
  const defaultVolume = typeof AUDIO.defaultVolume === 'number' ? AUDIO.defaultVolume : FALLBACK_VOLUME;

  /* формат выбираем по возможностям браузера, а не по первому файлу */
  const probe = document.createElement('audio');
  const trackExt = FORMATS.find((f) => probe.canPlayType(MIME[f])) || FORMATS[0];
  const srcFor = (name) => new URL('../../assets/audio/' + name + '.' + trackExt, import.meta.url).href;
  const titleOf = (i) => (tracks[i] ? t(tracks[i].key) : '');

  let idx = 0, playing = false, playGeneration = 0;

  function loadPlayerSettings() {
    let saved = null;
    try { saved = JSON.parse(Store.get(PLAYER_KEY) || 'null'); } catch (e) { saved = null; }
    const volume = saved && typeof saved.volume === 'number'
      ? Math.min(1, Math.max(0, saved.volume)) : defaultVolume;
    const track = saved && Number.isInteger(saved.track) ? saved.track : 0;
    idx = tracks.length ? Math.min(track, tracks.length - 1) : 0;
    audio.volume = volume;
    plVol.value = String(Math.round(volume * 100));
    plVolVal.textContent = plVol.value;
  }
  const savePlayerSettings = () => Store.set(PLAYER_KEY, JSON.stringify({
    volume: (+plVol.value / 100), track: idx,
  }));

  function mark() {
    trackList.querySelectorAll('[data-track]').forEach((b) => {
      const i = +b.dataset.track;
      b.classList.toggle('on', i === idx);
      b.classList.toggle('playing', playing && i === idx);
      b.setAttribute('aria-current', String(i === idx));
    });
  }

  function load(i) {
    const track = tracks[i];
    if (!track) return;
    ++playGeneration;
    audio.src = srcFor(track.file);
    audio.load();
    nowPlaying.textContent = titleOf(i);
    mark();
  }

  function setPlaying(on) {
    playing = on;
    bPlay.textContent = on ? t('settings.glyph_pause') : t('settings.glyph_play');
    bPlay.title = on ? t('settings.pause') : t('settings.play');
    bPlay.setAttribute('aria-label', bPlay.title);
    mark();
  }

  function play() {
    const requested = ++playGeneration;
    setPlaying(true); // Pending playback is a cancellable user intent.
    audio.play().catch(() => { if (requested === playGeneration) setPlaying(false); });
  }

  function pause() {
    ++playGeneration;
    audio.pause();
    setPlaying(false);
  }

  if (tracks.length) {
    loadPlayerSettings();
    tracks.forEach((track, i) => {
      const b = el('button', 'mtrack');
      b.type = 'button';
      b.dataset.track = String(i);
      b.appendChild(el('span', 'mtrack__n', String(i + 1).padStart(2, '0')));
      b.appendChild(el('span', 'mtrack__t', t(track.key)));
      b.appendChild(el('span', 'mtrack__b', trackExt.toUpperCase()));
      b.addEventListener('click', () => { idx = i; load(i); play(); savePlayerSettings(); });
      trackList.appendChild(b);
    });
    load(idx);
  } else {
    nowPlaying.textContent = t('settings.player_empty');
    [bPrev, bPlay, bNext, plVol].forEach((b) => { b.disabled = true; });
  }

  bPlay.addEventListener('click', () => {
    if (!tracks.length) return;
    if (playing) pause(); else play();
  });
  bNext.addEventListener('click', () => {
    if (!tracks.length) return;
    idx = (idx + 1) % tracks.length;
    load(idx);
    savePlayerSettings();
    if (playing) play();
  });
  bPrev.addEventListener('click', () => {
    if (!tracks.length) return;
    idx = (idx - 1 + tracks.length) % tracks.length;
    load(idx);
    savePlayerSettings();
    if (playing) play();
  });
  audio.addEventListener('ended', () => {
    if (!tracks.length || !playing || !audio.ended) return;
    idx = (idx + 1) % tracks.length;
    load(idx);
    savePlayerSettings();
    play();
  });
  plVol.addEventListener('input', () => {
    const v = +plVol.value / 100;
    audio.volume = v;
    plVolVal.textContent = plVol.value;
    savePlayerSettings();
  });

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
    const params = ctx.api()?.params;
    if (params) {
      vol.value = String(Math.round((params.vol ?? FALLBACK_VOLUME) * 100));
      profile.value = params.profile || FALLBACK_PROFILE;
      fps.value = String(params.fps ?? FALLBACK_FPS);
      iso.checked = !!params.iso;
      perfHud.checked = !!params.perfHud;
      ai.value = params.aiProfile || 'normal';
      crit.checked = params.critCam !== false;
      updateFastEnemyModeDisplay();
    }
    volVal.textContent = vol.value;
    bigFont.checked = !!VIEW.font;
    scan.checked = !!VIEW.scan;
  }

  function setVolume(v) {
    const p = Math.min(1, Math.max(0, v));
    ctx.api()?.setParam('vol', p);
    vol.value = String(Math.round(p * 100));
    volVal.textContent = vol.value;
  }

  vol.addEventListener('input', () => setVolume(+vol.value / 100));
  profile.addEventListener('change', () => ctx.api()?.setParam('profile', profile.value));
  fps.addEventListener('change', () => ctx.api()?.setParam('fps', +fps.value));
  iso.addEventListener('change', () => ctx.api()?.setParam('iso', iso.checked));
  perfHud.addEventListener('change', () => ctx.api()?.setParam('perfHud', perfHud.checked));
  ai.addEventListener('change', () => ctx.api()?.setParam('aiProfile', ai.value));
  crit.addEventListener('change', () => ctx.api()?.setParam('critCam', crit.checked));
  bigFont.addEventListener('change', () => { VIEW.font = bigFont.checked; applyView(); saveView(); });
  scan.addEventListener('change', () => { VIEW.scan = scan.checked; applyView(); saveView(); });
  closeBtn.addEventListener('click', () => close());

  loadView();
  applyView();

  function open() {
    sync();
    dialog.open(groups[current].tab);
  }
  function close() {
    dialog.close();
  }
  const isOpen = dialog.isOpen;

  return { root, open, close, isOpen, sync, toggle: () => (isOpen() ? close() : open()) };
}

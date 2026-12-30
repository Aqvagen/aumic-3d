/* =========================================================
   ui2 · главное меню R-7. Сцена и атмосфера — tokens.css.
   Строки — только через t('ключ') из src/i18n.js.
   ========================================================= */
import { t } from '../i18n.js';

const CLOCK_TICK = 1000;
const SIGNAL_BARS = [38, 62, 44, 78, 52, 88, 40, 66, 30, 72, 48, 58];
const DEMO_URL_PARAMS = ['demo', 'room', 'play', 'open'];
export const DEMO_ROOMS = new Set(['loc_main', 'loc_arena_ares', 'loc_arena_builds']);

// A menu selection is a launch, not a second visit to the title page.
// Same-room requests can start directly; other rooms require a new isolated
// demo session because Save's mode/room are fixed when core.js imports.
export function routeDemoMenuAction(action, { href, startDemo, navigate }) {
  if (typeof action !== 'string' || !action.startsWith('demo:')) return false;
  const roomId = action.slice(5);
  if (!DEMO_ROOMS.has(roomId)) return true;
  const url = new URL(href);
  if (url.searchParams.has('demo') && (url.searchParams.get('room') || 'loc_main') === roomId) {
    startDemo(roomId);
    return true;
  }
  url.searchParams.set('room', roomId);
  url.searchParams.set('demo', '1');
  url.searchParams.set('play', '1');
  url.searchParams.delete('open');
  navigate(url.toString());
  return true;
}

export function demoReturnHref(href) {
  const url = new URL(href, 'http://local.invalid');
  for (const key of DEMO_URL_PARAMS) url.searchParams.delete(key);
  return url.toString();
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* ---------- данные экрана (значения — как в донорском S.showTitle) ---------- */
function telemetry() {
  return [
    [t('html.t105'), t('title.telem_star'), false],
    [t('title.telem_disk'), t('title.telem_disk_v'), false],
    [t('title.telem_planets'), t('title.telem_planets_v'), false],
    [t('title.telem_radiation'), t('title.telem_radiation_v'), true],
    [t('title.telem_session'), t('title.telem_session_v'), false],
  ];
}

function pins() {
  return [
    ['63%', '33%', t('title.pin_b'), t('title.pin_b_sub')],
    ['74.5%', '61%', t('title.pin_c'), t('title.pin_c_sub')],
  ];
}

function menuItems(opts) {
  const saveHint = opts.saveHint || null;
  return [
    { idx: '01', label: t('html.t94'), hint: t('html.r_795'), cls: 'tbtn--primary', action: 'new', test: 'start' },
    { idx: '02', label: t('html.t96'), hint: saveHint || t('html.t97'), action: 'continue', test: 'continue', disabled: !saveHint },
    { idx: '03', label: t('html.t98'), hint: t('html.t99'), action: 'load', test: 'load' },
    { idx: '04', label: t('html.t100'), hint: t('html.t101'), action: 'settings', test: 'settings' },
    { idx: '05', label: t('demo.entry'), hint: t('demo.entry_hint'), action: 'demo', test: 'demo' },
    { idx: '06', label: t('html.t102'), hint: t('html.2287_au_m103'), cls: 'tbtn--ghost', action: 'about', test: 'about' },
  ];
}

function demoItems() {
  return [
    { idx: 'D1', label: t('demo.arrival'), hint: t('demo.arrival_hint'), action: 'demo:loc_main', test: 'demo-arrival' },
    { idx: 'D2', label: t('demo.ares'), hint: t('demo.ares_hint'), action: 'demo:loc_arena_ares', test: 'demo-ares' },
    { idx: 'D3', label: t('demo.builds'), hint: t('demo.builds_hint'), action: 'demo:loc_arena_builds', test: 'demo-builds' },
    { idx: '←', label: t('demo.back'), hint: '', cls: 'tbtn--ghost', action: 'demo-back', test: 'demo-back' },
  ];
}

/* ---------- сцена: постер, атмосфера, вступительная вуаль ---------- */
function buildStage() {
  const stage = el('div', 'stage');
  const bg = el('div', 'bg');
  bg.appendChild(el('div', 'bg__spin'));
  stage.appendChild(bg);
  stage.appendChild(el('div', 'core'));
  const dust = el('canvas', 'dust');
  stage.appendChild(dust);
  stage.appendChild(el('div', 'sweep'));
  stage.appendChild(el('div', 'scrim'));
  stage.appendChild(el('div', 'vignette'));
  stage.appendChild(el('div', 'scanlines'));
  stage.appendChild(el('div', 'grain'));
  /* экран загрузки донора — чёрная вуаль, гаснет сама (keyframes veilOut) */
  stage.appendChild(el('div', 'veil'));
  return { stage, dust };
}

/* ---------- пыль: тонкий слой частиц донора, шаг по delta time ---------- */
export function startDust(canvas) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let w = 0, h = 0, motes = [], meteors = [], nextMeteor = 5000, raf = 0, last = 0, active = false;

  function resize() {
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.min(120, Math.round((w * h) / 26000));
    motes = [];
    for (let i = 0; i < n; i += 1) {
      motes.push({
        x: Math.random() * w, y: Math.random() * h, r: .3 + Math.random() * 1.1,
        vx: -.08 + Math.random() * .16, vy: -.14 + Math.random() * .12,
        a: .05 + Math.random() * .3, tw: Math.random() * 6.28, ts: .004 + Math.random() * .01,
      });
    }
  }

  function frame(now) {
    raf=0;
    if(!active)return;
    const dt = Math.min(now - (last || now), 60);
    last = now;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    for (const m of motes) {
      m.x += m.vx * dt * .06;
      m.y += m.vy * dt * .06;
      m.tw += m.ts * dt * .06;
      if (m.y < -10) { m.y = h + 10; m.x = Math.random() * w; }
      if (m.x < -10) m.x = w + 10;
      if (m.x > w + 10) m.x = -10;
      const a = m.a * (.55 + .45 * Math.sin(m.tw));
      ctx.beginPath();
      ctx.fillStyle = 'rgba(190,226,255,' + a.toFixed(3) + ')';
      ctx.arc(m.x, m.y, m.r, 0, 6.2832);
      ctx.fill();
    }
    nextMeteor -= dt;
    if (nextMeteor <= 0) {
      nextMeteor = 6000 + Math.random() * 6000;
      const left = Math.random() > .5;
      meteors.push({
        x: left ? Math.random() * w * .6 : w * .4 + Math.random() * w * .6,
        y: Math.random() * h * .5,
        vx: (left ? 1 : -1) * (9 + Math.random() * 6),
        vy: 4 + Math.random() * 4,
        life: 900 + Math.random() * 600,
      });
    }
    for (let i = meteors.length - 1; i >= 0; i -= 1) {
      const s = meteors[i];
      s.life -= dt;
      if (s.life <= 0) { meteors.splice(i, 1); continue; }
      s.x += s.vx * dt * .06;
      s.y += s.vy * dt * .06;
      const g = ctx.createLinearGradient(s.x, s.y, s.x - s.vx * .06, s.y - s.vy * .06);
      g.addColorStop(0, 'rgba(200,235,255,' + (.5 * Math.min(1, s.life / 500)).toFixed(3) + ')');
      g.addColorStop(1, 'rgba(200,235,255,0)');
      ctx.strokeStyle = g;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(s.x, s.y);
      ctx.lineTo(s.x - s.vx * .06, s.y - s.vy * .06);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    raf = requestAnimationFrame(frame);
  }

  function setActive(on) {
    on=on===true;
    if(active===on)return;
    active=on;last=0;
    if(on){
      if(!w||!h||w!==window.innerWidth||h!==window.innerHeight)resize();
      window.addEventListener('resize',resize,{passive:true});
      raf=requestAnimationFrame(frame);
    }else{
      if(raf)cancelAnimationFrame(raf);
      raf=0;
      window.removeEventListener('resize',resize);
    }
  }
  return {setActive,destroy(){setActive(false);}};
}

// The clock and dust canvas share the actual title visibility lifecycle.
export function createTitleActivity(dustLoop,tick){
  let timer=null;
  function setActive(on){
    dustLoop.setActive(on===true);
    if(on&&timer===null){tick();timer=setInterval(tick,CLOCK_TICK);}
    else if(!on&&timer!==null){clearInterval(timer);timer=null;}
  }
  return {setActive,destroy(){setActive(false);dustLoop.destroy();}};
}

/* ---------- пункт меню ---------- */
function tbtn(item, onAction) {
  const b = el('button', 'tbtn' + (item.cls ? ' ' + item.cls : ''));
  b.type = 'button';
  if (item.test) b.setAttribute('data-test', item.test);
  b.appendChild(el('span', 'tbtn__idx', item.idx));
  const txt = el('span', 'tbtn__txt');
  txt.appendChild(el('span', 'tbtn__label', item.label));
  const hint = el('span', 'tbtn__hint', item.hint);
  txt.appendChild(hint);
  b.appendChild(txt);
  b.appendChild(el('span', 'tbtn__edge'));
  b._hint = hint;
  /* Наличие сохранения проверяется после монтирования. Обработчик один,
     а доступность кнопки читается в момент активации. */
  b.disabled = !!item.disabled;
  b.addEventListener('click', () => {
    if (!b.disabled) {
      b.focus({ preventScroll: true });
      onAction(item.action);
    }
  });
  return b;
}

/* ---------- монтирование ---------- */
export function mountMenu(host, opts = {}) {
  if (!host) throw new Error('mountMenu: не передан узел-хост');

  const root = el('div', 'ui2 ui2--menu');
  const { stage, dust } = buildStage();

  const layer = el('div', 'title-layer');

  /* верхняя строка */
  const top = el('div', 'title-top');
  const brand = el('div', 'brand');
  brand.appendChild(el('span', 'brand__dot'));
  brand.appendChild(el('span', null, t('hud.brand')));
  brand.appendChild(el('span', 'brand__sep', '/'));
  brand.appendChild(el('span', 'brand__sub', t('title.brand_sub')));
  top.appendChild(brand);

  const status = el('div', 'status');
  status.appendChild(el('span', 'status__lamp'));
  status.appendChild(el('span', null, t('html.t91')));
  const clock = el('span', 'status__clock', '--:--:--');
  status.appendChild(clock);
  top.appendChild(status);
  layer.appendChild(top);

  /* центр: заголовок и меню */
  const main = el('div', 'title-main');
  main.appendChild(el('p', 'kicker', t('html.m_31_992')));

  const display = el('h1', 'title__display');
  display.appendChild(el('span', 'title__a', 'AU'));
  display.appendChild(el('span', 'title__b', 'Microscopii'));
  main.appendChild(display);

  const sub = el('p', 'title__sub');
  sub.appendChild(document.createTextNode(t('title.sub_prefix')));
  sub.appendChild(el('em', null, t('html.228793')));
  main.appendChild(sub);

  const nav = el('nav', 'title-menu');
  nav.setAttribute('aria-label', t('title.menu_label'));
  let buttons = {};
  let demoMode = false;
  const demoIsolated = !!opts.demoIsolated;

  function emitAction(action) {
    root.dispatchEvent(new CustomEvent('ui2:menu-action', { detail: { action }, bubbles: true }));
    if (opts.onAction) opts.onAction(action);
  }

  function goNormalTitle() {
    const href = demoReturnHref(location.href);
    const navigate = typeof opts.navigate === 'function'
      ? opts.navigate
      : (url) => { location.assign(url); };
    navigate(href);
  }

  function renderItems(items) {
    nav.textContent = '';
    buttons = {};
    items.forEach((item) => {
      const b = tbtn(item, (action) => {
        if (action === 'demo') { showDemo(); return; }
        if (action === 'demo-back') {
          if (demoIsolated) { goNormalTitle(); return; }
          showMain();
          return;
        }
        emitAction(action);
      });
      buttons[item.action] = b;
      nav.appendChild(b);
    });
  }

  function showMain() {
    demoMode = false;
    renderItems(menuItems(opts));
    setSave(opts.saveHint);
    (buttons.continue && !buttons.continue.disabled ? buttons.continue : buttons.new || Object.values(buttons)[0])?.focus({ preventScroll: true });
  }

  function showDemo() {
    demoMode = true;
    renderItems(demoItems());
    Object.values(buttons)[0]?.focus({ preventScroll: true });
  }

  main.appendChild(nav);
  function setSave(hint) {
    if (demoMode) return;
    opts.saveHint = hint;
    const b = buttons.continue;
    if (!b) return;
    b._hint.textContent = hint || t('html.t97');
    b.disabled = !hint;
    b.className = hint ? 'tbtn tbtn--primary' : 'tbtn';
    if (buttons.new) buttons.new.className = hint ? 'tbtn' : 'tbtn tbtn--primary';
    if (!hint && document.activeElement === b) buttons.new?.focus();
  }
  if (opts.demoMode || demoIsolated) showDemo(); else showMain();
  layer.appendChild(main);

  /* правая колонка: телеметрия */
  const side = el('aside', 'title-side');
  side.appendChild(el('p', 'title-side__title', t('html.t104')));
  const read = el('dl', 'tread');
  telemetry().forEach((row) => {
    const d = el('div');
    d.appendChild(el('dt', null, row[0]));
    const dd = el('dd', null, row[1]);
    if (row[2]) dd.className = 'is-warn';
    d.appendChild(dd);
    read.appendChild(d);
  });
  side.appendChild(read);
  const signal = el('div', 'signal');
  SIGNAL_BARS.forEach((height) => {
    const sp = el('span');
    sp.style.setProperty('--h', height + '%');
    signal.appendChild(sp);
  });
  side.appendChild(signal);
  layer.appendChild(side);

  /* метки системы */
  const markers = el('div', 'markers');
  pins().forEach((m) => {
    const pin = el('div', 'pin');
    pin.style.setProperty('--x', m[0]);
    pin.style.setProperty('--y', m[1]);
    pin.appendChild(el('i'));
    const txt = el('span', 'pin__txt');
    txt.appendChild(el('b', null, m[2]));
    txt.appendChild(el('em', null, m[3]));
    pin.appendChild(txt);
    markers.appendChild(pin);
  });
  layer.appendChild(markers);

  /* низ */
  const foot = el('div', 'title-foot');
  const keys = el('div', 'title-keys');
  [
    { kbd: ['↑', '↓'], label: t('title.key_choose') },
    { kbd: ['Enter'], label: t('title.key_enter') },
    { kbd: ['Tab'], label: t('title.key_next') },
  ].forEach((k) => {
    const sp = el('span');
    k.kbd.forEach((code) => sp.appendChild(el('kbd', null, code)));
    sp.appendChild(document.createTextNode(' ' + k.label));
    keys.appendChild(sp);
  });
  foot.appendChild(keys);
  /* счётчик сборки владелец выводить не просил */
  layer.appendChild(foot);

  stage.appendChild(layer);
  root.appendChild(stage);

  /* часы донора — реальное местное время */
  const tick = () => {
    const d = new Date();
    const p = (n) => (n < 10 ? '0' : '') + n;
    clock.textContent = p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  };
  host.textContent = '';
  host.appendChild(root);
  const dustLoop = startDust(dust);
  const titleActivity=createTitleActivity(dustLoop,tick);
  titleActivity.setActive(!host.hidden);

  /* В открытом меню клавиши навигации не должны попадать в игровой
     обработчик window, который блокирует Tab и пробел. Нативный button
     сам превращает Enter и пробел в один click. */
  function onMenuKey(event) {
    if (host.hidden || document.body.classList.contains('modal-open') || event.defaultPrevented) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target !== document.body && !root.contains(event.target)) return;
    if (event.code === 'Tab' || event.code === 'Space') {
      event.stopPropagation();
      return;
    }
    if (!['ArrowDown','ArrowUp','Home','End'].includes(event.code)) return;
    event.stopPropagation();
    event.preventDefault();
    const available = Object.values(buttons).filter(button => !button.disabled);
    const index = available.indexOf(document.activeElement);
    const next = event.code === 'Home' ? 0 : event.code === 'End' ? available.length - 1 :
      event.code === 'ArrowDown' ? index + 1 : index <= 0 ? available.length - 1 : index - 1;
    available[next % available.length]?.focus();
  }
  document.addEventListener('keydown', onMenuKey);

  return {
    root,
    setSave,
    setActive:titleActivity.setActive,
    focus() {
      const target = (!demoMode && buttons.continue?.disabled) ? buttons.new : (!demoMode ? buttons.continue : Object.values(buttons)[0]);
      (target || Object.values(buttons)[0])?.focus({ preventScroll: true });
    },
    back() {
      if (!demoMode) return false;
      if (demoIsolated) { goNormalTitle(); return true; }
      showMain();
      return true;
    },
    isDemoList() { return demoMode; },
    destroy() {
      document.removeEventListener('keydown', onMenuKey);
      titleActivity.destroy();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}

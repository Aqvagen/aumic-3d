/* =========================================================
   ui2 · главное меню — 1:1 по 2D-донору.
   Разметка и поведение: 2d/js/screens-shell.js (Screens.showTitle),
   стили: 2d/css/title.css + общая сцена/атмосфера (tokens.css).
   Строки — только через t('ключ') из src/i18n.js.
   ========================================================= */
import { t } from '../i18n.js';

const CLOCK_TICK = 1000;
const SIGNAL_BARS = [38, 62, 44, 78, 52, 88, 40, 66, 30, 72, 48, 58];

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
    { idx: '05', label: t('html.t102'), hint: t('html.2287_au_m103'), cls: 'tbtn--ghost', action: 'about', test: 'about' },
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
function startDust(canvas) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  let w = 0, h = 0, motes = [], meteors = [], nextMeteor = 5000, raf = 0, last = 0;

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

  resize();
  window.addEventListener('resize', resize, { passive: true });
  raf = requestAnimationFrame(frame);
  return {
    destroy() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    },
  };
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
    if (!b.disabled) onAction(item.action);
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
  const buttons = {};
  const items = menuItems(opts);
  items.forEach((item) => {
    const b = tbtn(item, (action) => {
      root.dispatchEvent(new CustomEvent('ui2:menu-action', { detail: { action }, bubbles: true }));
      if (opts.onAction) opts.onAction(action);
    });
    buttons[item.action] = b;
    nav.appendChild(b);
  });
  main.appendChild(nav);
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
    { kbd: ['Esc'], label: t('title.key_back') },
    { kbd: ['M'], label: t('title.key_sound') },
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
  tick();
  const timer = setInterval(tick, CLOCK_TICK);

  host.textContent = '';
  host.appendChild(root);
  const dustLoop = startDust(dust);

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
    if (event.code !== 'ArrowDown' && event.code !== 'ArrowUp') return;
    event.stopPropagation();
    event.preventDefault();
    const available = Object.values(buttons).filter(button => !button.disabled);
    const index = available.indexOf(document.activeElement);
    const next = event.code === 'ArrowDown' ? index + 1 : index <= 0 ? available.length - 1 : index - 1;
    available[next % available.length]?.focus();
  }
  document.addEventListener('keydown', onMenuKey);

  return {
    root,
    /** подсказка и доступность пункта «Продолжить»; null — сеанса нет */
    setSave(hint) {
      const b = buttons.continue;
      if (!b) return;
      b._hint.textContent = hint || t('html.t97');
      b.disabled = !hint;
    },
    destroy() {
      document.removeEventListener('keydown', onMenuKey);
      clearInterval(timer);
      dustLoop.destroy();
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}

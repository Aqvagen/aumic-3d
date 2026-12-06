/* =========================================================
   ui2 · HUD: верхняя строка, подсказка взаимодействия, тосты,
   баннеры акта и помещения, панель действий, тач-кластер,
   мини-карта и кубик. Читает State напрямую, кнопки зовут переданные
   обработчики (движок не трогаем). Строки — через t('ключ').
   ========================================================= */
import { State, Bus } from '../core.js';
import { HEROES, LOCATIONS, SECTORS } from '../data.js';
import { t } from '../i18n.js';

const ROLL_MS = 1600;
const ACT_MS = 4400;
const LOC_MS = 3200;
const TOAST_MS = 3200;
const TOAST_OUT_MS = 3700;
const TOAST_MAX = 4;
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

  const right = el('div', 'h2d__right');
  const vitals = el('div', 'h2d__vitals');
  const hp = el('div', 'h2d__hp');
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
  right.appendChild(vitals);

  const btns = el('div', 'h2d__btns');
  const bCodex = btn('h2d__btn', 'h2dCodex', t('hud.codex'));
  const bJournal = btn('h2d__btn', 'h2dJournal', t('hud.journal'));
  const bBag = btn('h2d__btn', 'h2dBag', t('hud.bag'));
  const bPause = btn('h2d__btn h2d__btn--primary', 'h2dPause', t('hud.pause'));
  bCodex.addEventListener('click', () => actions.onCodex?.());
  bJournal.addEventListener('click', () => actions.onJournal?.());
  bBag.addEventListener('click', () => actions.onBag?.());
  bPause.addEventListener('click', () => actions.onPause?.());
  [bCodex, bJournal, bBag, bPause].forEach((b) => btns.appendChild(b));
  right.appendChild(btns);
  head.appendChild(right);
  root.appendChild(head);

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

  /* ── панель действий ── */
  const actionBar = el('div');
  actionBar.id = 'actions';
  const chips = [
    ['1', t('hud.action_wave'), () => actions.onGesture?.('wave')],
    ['2', t('hud.action_nod'), () => actions.onGesture?.('nod')],
    ['3', t('hud.action_shake'), () => actions.onGesture?.('shake')],
    ['C', t('hud.action_codex'), () => actions.onCodex?.()],
    ['I', t('hud.action_inv'), () => actions.onBag?.()],
    ['F', t('hud.action_photo'), () => actions.onPhoto?.()],
  ];
  chips.forEach(([key, label, fn]) => {
    const b = el('button', 'chip');
    b.type = 'button';
    b.appendChild(el('span', null, label));
    const kbd = el('kbd', null, key);
    b.appendChild(kbd);
    b.addEventListener('click', fn);
    actionBar.appendChild(b);
  });
  root.appendChild(actionBar);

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
  mapCanvas.width = 150;
  mapCanvas.height = 200;
  mapWrap.appendChild(mapCanvas);
  mapWrap.appendChild(el('div', 'cap', t('hud.minimap_cap')));
  root.appendChild(mapWrap);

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
  [tInteract, tSprint, tCodex, tWave, tPhoto].forEach((b) => touch.appendChild(b));
  root.appendChild(touch);

  host.appendChild(root);

  /* ── отрисовка данных игрока ── */
  function render() {
    const p = State && State.player;
    if (!p) return;
    const max = Math.max(1, Math.round(p.hpMax || 0));
    const cur = Math.max(0, Math.round(p.hp || 0));
    hpVal.textContent = String(cur);
    hpMax.textContent = String(max);
    fill.style.width = Math.max(0, Math.min(100, (cur / max) * 100)) + '%';
    document.getElementById('h2dLvl').textContent = String(p.level || 1);
    document.getElementById('h2dXp').textContent = String(Math.round(p.xp || 0));
    document.getElementById('h2dCr').textContent = String(Math.round(p.credits || 0));
    const heroId = HEROES && HEROES[p.hero] ? p.hero : 'noa';
    const hero = (HEROES && HEROES[heroId]) || {};
    document.getElementById('h2dHero').textContent = hero.name || '';
    document.getElementById('h2dRole').textContent = hero.role || '';
    if (faceImg.getAttribute('src') !== './assets/img/' + heroId + '.png') faceImg.src = './assets/img/' + heroId + '.png';
    const loc = LOCATIONS[State.player.location];
    const sec = loc ? SECTORS[loc.sector] : null;
    whereText.textContent = loc ? (sec ? '«' + sec.name + '» · ' : '') + loc.name : '—';
  }

  /* ── тосты ── */
  function pushToast(text, kind) {
    while (toasts.children.length >= TOAST_MAX) toasts.firstChild.remove();
    const n = el('div', 'toast' + (kind === 'ok' ? ' ok' : kind === 'warn' ? ' warn' : kind === 'bad' ? ' bad' : ''));
    n.textContent = text;
    toasts.appendChild(n);
    setTimeout(() => n.classList.add('out'), TOAST_MS);
    setTimeout(() => n.remove(), TOAST_OUT_MS);
  }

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
  function showLocation(locId, first) {
    if (!first) return;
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
  function setPrompt(text) {
    if (text) {
      prompt.textContent = text;
      prompt.style.display = 'block';
    } else prompt.style.display = 'none';
  }

  /* ── кубик ── */
  let diceTimer = null;
  function showDice(r) {
    diceValue.textContent = String(r.roll);
    diceLabel.textContent = `${t('attr.' + r.attr)} · ${r.roll}+${r.mod}=${r.total} vs ${r.dc} · ${r.success ? t('hud.check_ok') : t('hud.check_fail')}`;
    dice.className = '';
    void dice.offsetWidth;
    dice.classList.add('show', r.crit || r.success ? 'crit' : 'fail');
    clearTimeout(diceTimer);
    diceTimer = setTimeout(() => { dice.className = ''; }, ROLL_MS);
  }

  /* ── карты ── */
  const mm = mapCanvas.getContext('2d');
  function drawMinimap(ctx) {
    if (!ctx.params.map) return;
    const W = 150, H = 200, pad = 8;
    mm.clearRect(0, 0, W, H);
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const id in ctx.world.rects) {
      const r = ctx.world.rects[id];
      minX = Math.min(minX, r.x0); maxX = Math.max(maxX, r.x1);
      minZ = Math.min(minZ, r.z0); maxZ = Math.max(maxZ, r.z1);
    }
    if (!isFinite(minX)) return;
    const w = Math.max(1, maxX - minX), h = Math.max(1, maxZ - minZ);
    const S = Math.min((W - pad * 2) / w, (H - pad * 2) / h);
    const ox = pad + (W - pad * 2 - w * S) / 2 - minX * S;
    const oz = pad + (H - pad * 2 - h * S) / 2 - minZ * S;
    const px = (x) => ox + x * S, pz = (z) => oz + z * S;
    for (const id in ctx.world.nodes) {
      const n = ctx.world.nodes[id], r = ctx.world.rects[id];
      const col = SECTORS[n.sector]?.color || '#8f86b8';
      mm.strokeStyle = col + (n.kind === 'corr' ? '55' : 'cc');
      mm.lineWidth = n.kind === 'corr' ? .8 : 1.2;
      mm.strokeRect(px(r.x0), pz(r.z0), (r.x1 - r.x0) * S, (r.z1 - r.z0) * S);
    }
    for (const d of ctx.world.doorList) {
      mm.fillStyle = d.t > .55 ? '#59ffb0' : '#ffb457';
      mm.fillRect(px(d.x) - 1.5, pz(d.z) - 1.5, 3, 3);
    }
    const p = ctx.player.root.position;
    mm.save();
    mm.translate(px(p.x), pz(p.z));
    mm.rotate(State.player.facing || 0);
    mm.fillStyle = '#ffd8a8';
    mm.shadowColor = 'rgba(255,180,87,.9)';
    mm.shadowBlur = 6;
    mm.beginPath(); mm.moveTo(0, -4.5); mm.lineTo(3.6, 3.6); mm.lineTo(-3.6, 3.6); mm.closePath(); mm.fill();
    mm.restore();
    mm.shadowBlur = 0;
  }

  function setVisible(on) { head.classList.toggle('is-hidden', !on); }
  function setInteractEnabled(on) { tInteract.disabled = !on; }

  let timer = setInterval(render, UI_TICK);
  if (Bus && Bus.on) { Bus.on('state', render); Bus.on('items', render); }
  render();
  setVisible(false);

  return {
    root,
    render,
    setVisible,
    setPrompt,
    setInteractEnabled,
    pushToast,
    showAct,
    showLocation,
    showDice,
    drawMinimap,
    dice,
    destroy() {
      clearInterval(timer);
      if (root.parentNode) root.parentNode.removeChild(root);
    },
  };
}

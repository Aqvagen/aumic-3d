/* =========================================================
   ui2 · диалог: профиль MaskLink, печать реплики, варианты ответа.
   Разметка и поведение перенесены из старого слоя (src/ui.js + hud2d.js):
   портрет берётся из статей кодекса (assets/data/codex.json), без файла —
   заглушка MaskLink. Строки — через t('ключ').
   ========================================================= */
import { Dialogue, sfx } from '../core.js';
import { t } from '../i18n.js';
import CODEX_DATA from '../../assets/data/codex.json' with { type: 'json' };

const TYPE_MS = 18;
const BLIP_EVERY = 4;
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* картинки говорящих: только те, что уже есть в кодексе (без 404) */
const PORTRAITS = (() => {
  const map = {};
  const entries = (CODEX_DATA && CODEX_DATA.entries) || {};
  for (const id of Object.keys(entries)) {
    if (!id.startsWith('cx_')) continue;
    const img = (entries[id].blocks || []).find((b) => b && b.t === 'image' && b.src);
    if (img) map[id.slice(3)] = img.src;
  }
  return map;
})();

export function mountDialogue(host, opts = {}) {
  const root = el('section', 'panel');
  root.id = 'dlg';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', t('dlg.aria'));

  const head = el('div', 'dlg-head');
  const portrait = el('div', 'dlg-portrait');
  portrait.id = 'dlgPortrait';
  portrait.innerHTML = '<svg viewBox="0 0 40 40"><g fill="none" stroke="currentColor" stroke-width="1.6">'
    + '<circle cx="20" cy="12" r="6"/><path d="M8 34c1-8 6-12 12-12s11 4 12 12"/>'
    + '<path d="M4 20h6M30 20h6" opacity=".5"/><path d="M10 37h20" opacity=".4"/></g></svg>';
  head.appendChild(portrait);

  const who = el('div');
  const name = el('div', 'dlg-name', '');
  name.id = 'dlgName';
  const role = el('div', 'dlg-role', '');
  role.id = 'dlgRole';
  who.appendChild(name);
  who.appendChild(role);
  head.appendChild(who);

  const dots = el('div');
  dots.id = 'dlgDots';
  head.appendChild(dots);
  root.appendChild(head);

  const text = el('p');
  text.id = 'dlgText';
  root.appendChild(text);

  const choices = el('div');
  choices.id = 'dlgChoices';
  root.appendChild(choices);

  const btns = el('div', 'dlg-btns');
  const closeBtn = el('button', 'btn btn-ghost', t('dlg.close'));
  closeBtn.type = 'button';
  closeBtn.id = 'dlgClose';
  const nextBtn = el('button', 'btn', t('dlg.next'));
  nextBtn.type = 'button';
  nextBtn.id = 'dlgNext';
  btns.appendChild(closeBtn);
  btns.appendChild(nextBtn);
  root.appendChild(btns);
  host.appendChild(root);

  let view = null, timer = null, full = '', pos = 0, typing = false;

  function maskPortrait(whoName) {
    const words = String(whoName || '').trim().split(/\s+/).filter(Boolean);
    const initials = words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    portrait.classList.add('dlg-portrait--mask');
    portrait.classList.remove('dlg-portrait--photo');
    portrait.innerHTML = '<span class="dlg-mask" aria-hidden="true"><b>' + esc(initials) + '</b><i>'
      + esc(t('portrait.masklink')) + '</i></span>';
  }

  function setPortrait(v) {
    const box = portrait;
    box.classList.remove('dlg-portrait--photo');
    if (v.color) box.style.setProperty('--face-color', v.color);
    const src = PORTRAITS[v.speaker];
    if (!src) { maskPortrait(v.name); return; }
    const img = new Image();
    img.className = 'dlg-face';
    img.alt = v.name || '';
    img.loading = 'lazy';
    img.onload = () => {
      box.classList.remove('dlg-portrait--mask');
      box.classList.add('dlg-portrait--photo');
      box.textContent = '';
      box.appendChild(img);
    };
    img.onerror = () => maskPortrait(v.name);
    img.src = src;
  }

  function finishTyping() {
    clearInterval(timer);
    typing = false;
    text.textContent = full;
    root.classList.add('done');
    if (view) renderChoices(view);
  }

  function typeText(value) {
    clearInterval(timer);
    full = value;
    pos = 0;
    typing = true;
    text.textContent = '';
    root.classList.remove('done');
    choices.textContent = '';
    if (REDUCED) { finishTyping(); return; }
    timer = setInterval(() => {
      pos += 1;
      text.textContent = full.slice(0, pos);
      if (pos % BLIP_EVERY === 0) sfx('blip');
      if (pos >= full.length) finishTyping();
    }, TYPE_MS);
  }

  function renderChoices(v) {
    choices.textContent = '';
    nextBtn.style.display = v.choices.length ? 'none' : '';
    nextBtn.textContent = (v.end || !v.next) ? t('dlg.finish') : t('dlg.next');
    v.choices.forEach((c) => {
      const b = el('button', 'choice' + (c.enabled ? '' : ' locked') + (c.check ? ' check' : ''));
      b.type = 'button';
      b.disabled = !c.enabled || !!opts.locked();
      const kbd = el('kbd', null, String(c.i + 1));
      const label = el('span', null, c.text);
      b.appendChild(kbd);
      b.appendChild(label);
      if (c.check) b.appendChild(el('span', 'req', t('attr.' + c.check.attr) + ' d20≥' + c.check.dc));
      else if (!c.enabled) b.appendChild(el('span', 'req', c.reason));
      b.addEventListener('click', () => opts.onChoice?.(c.i));
      choices.appendChild(b);
    });
  }

  function openDialog(v) {
    view = v;
    opts.setLocked?.(false);
    root.classList.add('open');
    portrait.style.color = v.color;
    name.style.color = v.color;
    name.style.textShadow = '0 0 14px ' + v.color + '99';
    name.textContent = v.name;
    role.textContent = v.role;
    setPortrait(v);
    const n = Math.min(8, Math.max(1, v.depth));
    dots.innerHTML = Array.from({ length: n }, (_, i) => '<i class="' + (i === n - 1 ? 'on' : '') + '"></i>').join('');
    typeText(v.text);
    opts.onOpenChange?.(true);
  }

  function closeDialog() {
    clearInterval(timer);
    typing = false;
    view = null;
    root.classList.remove('open');
    opts.onOpenChange?.(false);
  }

  closeBtn.addEventListener('click', () => Dialogue.end());
  nextBtn.addEventListener('click', () => { if (typing) finishTyping(); else Dialogue.advance(); });
  text.addEventListener('click', () => {
    if (typing) finishTyping();
    else if (!view || !view.choices.length) Dialogue.advance();
  });

  return {
    root,
    open: openDialog,
    close: closeDialog,
    finish: () => { if (typing) finishTyping(); },
    get typing() { return typing; },
    relock() {
      choices.querySelectorAll('.choice').forEach((b) => { b.disabled = true; });
    },
  };
}

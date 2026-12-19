/* =========================================================
   ui2 · пауза. Перенесено из src/shell2d.js + разметки #pause2d:
   возобновление, сохранение, загрузка, настройки, выход в меню.
   Плеер живёт в настройках (решение проекта), в паузе его нет.
   ========================================================= */
import { State, Save, host as coreHost } from '../core.js';
import { t } from '../i18n.js';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function navBtn(id, idx, label, hint, primary, onClick) {
  const b = el('button', 'mt-btn' + (primary ? ' mt-btn--primary' : ''));
  b.type = 'button';
  b.id = id;
  b.appendChild(el('span', 'mt-btn__idx', idx));
  const txt = el('span', 'mt-btn__txt');
  txt.appendChild(el('span', 'mt-btn__label', label));
  txt.appendChild(el('span', 'mt-btn__hint', hint));
  b.appendChild(txt);
  b.appendChild(el('span', 'mt-btn__edge'));
  b.addEventListener('click', onClick);
  return b;
}

export function mountPause(host, ctx = {}) {
  const root = el('div', 'p2d-overlay');
  root.id = 'pause2d';
  const panel = el('div', 'p2d-panel');
  const head = el('div', 'p2d-head');
  head.appendChild(el('span', 'p2d-lamp'));
  head.appendChild(el('h2', null, t('pause.title_head')));
  panel.appendChild(head);

  const info = el('div', 'p2d-info', '—');
  info.id = 'pauseInfo';
  panel.appendChild(info);

  const nav = el('nav', 'p2d-nav');
  const bResume = navBtn('pauseResume', '01', t('pause.resume'), t('pause.resume_hint'), true, () => close());
  const bSave = navBtn('pauseSave', '02', t('pause.save'), t('pause.save_hint'), false, () => {
    coreHost().dispatch({ name: 'saveGame', payload: {} });
    refresh();
  });
  const bLoad = navBtn('pauseLoad', '03', t('pause.load'), t('pause.load_hint'), false, () => {
    coreHost().dispatch({ name: 'loadGame', payload: {} });
    close();
  });
  const bSettings = navBtn('pauseSettings', '04', t('pause.settings'), t('pause.settings_hint'), false, () => {
    close();
    ctx.onSettings?.();
  });
  const bMenu = navBtn('pauseMenu', '05', t('pause.menu'), t('pause.menu_hint'), false, () => {
    location.href = location.pathname;
  });
  bMenu.classList.add('mt-btn--ghost');
  [bResume, bSave, bLoad, bSettings, bMenu].forEach((b) => nav.appendChild(b));
  panel.appendChild(nav);
  panel.appendChild(el('div', 'p2d-foot', t('pause.foot')));
  root.appendChild(panel);
  host.appendChild(root);

  function refresh() {
    const p = State.player || {};
    info.textContent = t('pause.level') + (p.level || 1) + t('hud.access_suffix') + (p.access || 1)
      + ' · ' + (p.credits || 0) + ' ₡' + (Save.has() ? t('pause.save_yes') : t('pause.save_no'));
    bLoad.disabled = !Save.has();
  }

  function open() {
    root.classList.add('open');
    refresh();
    ctx.onOpenChange?.();
  }
  function close() {
    root.classList.remove('open');
    ctx.onOpenChange?.();
  }
  const isOpen = () => root.classList.contains('open');

  refresh();
  return { root, open, close, isOpen, refresh, toggle: () => (isOpen() ? close() : open()) };
}

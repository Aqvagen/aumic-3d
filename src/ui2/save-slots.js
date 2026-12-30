import { t } from '../i18n.js';
import { sessionDialog, confirmation } from './session-dialog.js';

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function btn(text, fn, cls = 'btn') {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', () => fn(b));
  return b;
}
export function slotTitle(s) {
  if (s.kind === 'quick' || s.kind === 'legacy') return t('slots.' + s.kind);
  return t(s.kind === 'manual' ? 'slots.manual' : 'slots.auto', { n: s.id.split('-')[1] });
}

export function mountSaveSlots(host, ctx = {}) {
  const root = el('div', 'p2d-overlay slots-overlay');
  root.id = 'saveSlots';
  const panel = el('div', 'p2d-panel p2d-panel--wide slots-panel');
  const head = el('header', 'p2d-head slots-head'), title = el('h2');
  const closeBtn = btn(t('slots.close'), close, 'btn btn-ghost');
  head.appendChild(el('span', 'p2d-lamp'));
  head.appendChild(title);
  head.appendChild(closeBtn);
  panel.appendChild(head);
  const note = el('div', 'slots-note');
  note.setAttribute('role', 'status');
  panel.appendChild(note);
  const list = el('div', 'slots-list');
  panel.appendChild(list);
  const box = el('div', 'slots-confirm');
  root.appendChild(panel);
  root.appendChild(box);
  host.appendChild(root);
  const prompt = confirmation(box, panel);
  const dialog = sessionDialog(root, title, close, ctx.onOpenChange);
  let mode, importText, onSuccess, waiting = false, replaceSession = false;

  function close() {
    if (waiting || prompt.cancel()) return;
    importText = onSuccess = null;
    dialog.close();
  }
  async function perform(action, s, trigger, overwrite = false) {
    if (waiting) return;
    waiting = true;
    list.inert = true;
    closeBtn.disabled = true;
    note.textContent = t('slots.busy');
    note.tabIndex = -1;
    note.focus?.();
    let ok = false;
    try {
      const r = await ctx.perform(action, s.id, overwrite, importText);
      ok = r === true || r?.ok === true;
    } catch { /* Окно остаётся открытым, можно повторить. */ }
    waiting = false;
    list.inert = false;
    closeBtn.disabled = false;
    if (!ok) {
      note.textContent = t('slots.error');
      trigger.focus?.();
      return;
    }
    if (action === 'delete') {
      ctx.onDelete?.();
      render(s.id)?.focus?.();
      return;
    }
    const cb = onSuccess;
    close();
    cb?.(action);
  }
  function select(s, trigger) {
    if (waiting || panel.inert || (mode === 'load' && s.status !== 'ready')) return;
    const occupied = mode !== 'load' && s.status !== 'empty';
    const replace = replaceSession && mode !== 'save';
    const run = () => perform(mode, s, trigger, occupied && s.kind === 'manual');
    if (!occupied && !replace) return run();
    const key = mode === 'import' ? (occupied ? 'slots.import_replace' : 'slots.import_prompt') :
      occupied ? 'slots.overwrite' : 'slots.load_prompt';
    const text = t(key, { name: slotTitle(s) }) + (replace ? ' ' + t('slots.progress_loss') : '');
    prompt.ask(text, occupied ? t('slots.replace') : trigger.textContent, run, trigger);
  }
  function remove(s, trigger) {
    if (waiting || panel.inert) return;
    prompt.ask(t('slots.delete_prompt', { name: slotTitle(s) }), t('slots.delete_action'),
      () => perform('delete', s, trigger, true), trigger);
  }

  function render(restoreId) {
    if (waiting) return;
    prompt.cancel();
    const top = restoreId ? list.scrollTop : 0;
    list.textContent = '';
    title.textContent = t('slots.' + mode + '_title');
    note.textContent = t('slots.' + mode + '_hint');
    const all = ctx.list?.() || [];
    const ready = all.filter(s => s.status === 'ready');
    const latest = ready.reduce((best, s) => !best || s.time > best.time ? s : best, null);
    const kinds = mode === 'load' ? ['quick', 'auto', 'manual', 'legacy'] :
      mode === 'save' ? ['quick', 'manual'] : ['manual'];
    let first, target, restored;
    for (const kind of kinds) {
      const group = all.filter(s => s.kind === kind && (kind !== 'legacy' || s.status !== 'empty'));
      if (!group.length) continue;
      const section = el('h3', 'slots-group', t('slots.group_' + kind));
      section.appendChild(el('span', null, group.filter(s => s.status === 'ready').length + ' / ' + group.length));
      list.appendChild(section);
      for (const s of group) {
        const row = el('div', 'slots-row');
        row.dataset.slot = s.id;
        row.dataset.status = s.status;
        const info = el('div', 'slots-info');
        const name = slotTitle(s);
        const label = el('strong', 'slots-title', name);
        if (s === latest) label.appendChild(el('span', 'slots-newest', t('slots.newest')));
        info.appendChild(label);
        if (s.status === 'ready') {
          const details = [ctx.locationName?.(s.location), ctx.heroName?.(s.hero), t('slots.level', { n: s.level })];
          info.appendChild(el('span', 'slots-meta', details.filter(Boolean).join(' · ')));
          if (s.time instanceof Date && s.time.getTime() > 0) {
            info.appendChild(el('time', 'slots-time', s.time.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })));
          }
        } else info.appendChild(el('span', 'slots-meta', t('slots.' + s.status)));
        row.appendChild(info);
        const action = btn(t('slots.' + mode + '_action'), b => select(s, b), 'btn btn-primary');
        action.disabled = mode === 'load' && s.status !== 'ready';
        action.setAttribute('aria-label', action.textContent + ' · ' + name);
        row.appendChild(action);
        if (s.status !== 'empty') {
          const del = btn(t('slots.delete_action'), b => remove(s, b), 'btn danger');
          del.setAttribute('aria-label', del.textContent + ' · ' + name);
          row.appendChild(del);
        }
        if (s.id === restoreId) {
          restored = action.disabled ? row : action;
          if (action.disabled) {
            row.tabIndex = -1;
            row.setAttribute('aria-label', name + ' · ' + t('slots.empty'));
          }
        }
        if (!action.disabled) {
          first ??= action;
          if (mode === 'load' ? s === latest : !target && kind === 'manual' && s.status === 'empty') target = action;
        }
        list.appendChild(row);
      }
    }
    list.scrollTop = top;
    return restoreId ? restored || closeBtn : target || first || closeBtn;
  }
  function open(next = 'load', options = {}) {
    if (waiting || !['save', 'load', 'import'].includes(next)) return;
    mode = next;
    importText = options.text ?? null;
    onSuccess = options.onSuccess ?? null;
    replaceSession = !!options.replaceSession;
    dialog.open(render());
  }
  return { root, open, close, isOpen: dialog.isOpen, render };
}

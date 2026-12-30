// Пауза остаётся открытой под дочерним окном. Клавиши и фокус принадлежат верхнему слою.
import { t } from '../i18n.js';

export function sessionDialog(root, heading, back, onChange) {
  heading.id = root.id + 'Heading';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-labelledby', heading.id);
  const isOpen = () => root.classList.contains('open');
  let opener, parent;
  function open(first) {
    if (!isOpen()) {
      opener = document.activeElement;
      parent = opener?.closest?.('#pause2d, #ui2-menu');
      if (parent && parent !== root) parent.inert = true;
      root.classList.add('open');
      onChange?.();
    }
    first?.focus?.();
  }
  function close() {
    if (!isOpen()) return;
    root.classList.remove('open');
    if (parent) parent.inert = false;
    onChange?.();
    if (opener?.disabled) parent?.querySelector('button:enabled')?.focus();
    else opener?.focus?.();
    opener = parent = null;
  }
  root.addEventListener('keydown', e => {
    if (!isOpen() || root.inert) return;
    e.stopPropagation();
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat) back();
    } else if (e.key === 'Tab') {
      const items = [...root.querySelectorAll('button:enabled, input:enabled, select:enabled, summary')]
        .filter(n => n.tabIndex >= 0 && !n.closest('[hidden],[inert]'));
      if (!items.length || e.target === (e.shiftKey ? items[0] : items.at(-1)) || !items.includes(e.target)) {
        e.preventDefault();
        (e.shiftKey ? items.at(-1) : items[0])?.focus();
      }
    }
  });
  return { open, close, isOpen };
}

// На время подтверждения список недоступен и сохраняет свою прокрутку.
export function confirmation(box, content) {
  let pending, origin;
  box.hidden = true;
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-modal', 'true');
  function cancel() {
    if (!pending) return false;
    pending = null;
    box.hidden = true;
    content.inert = false;
    origin?.focus?.();
    origin = null;
    return true;
  }
  function ask(text, actionLabel, run, trigger) {
    if (pending) return;
    pending = run;
    origin = trigger;
    content.inert = true;
    box.textContent = '';
    box.setAttribute('aria-label', text);
    const message = document.createElement('div');
    message.textContent = text;
    box.appendChild(message);
    function button(label, cls, click) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = label;
      b.addEventListener('click', click);
      box.appendChild(b);
      return b;
    }
    button(actionLabel, 'btn danger', () => {
      if (pending === run && cancel()) run();
    });
    const safe = button(t('slots.cancel'), 'btn btn-ghost', cancel);
    box.hidden = false;
    safe.focus?.();
  }
  return { ask, cancel };
}

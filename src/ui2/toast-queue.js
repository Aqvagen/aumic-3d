// A burst of HUD notifications is one FIFO stream, not stacked overlays.
export function createToastQueue(container, makeToast, {
  visibleMs = 3200, exitMs = 500,
  schedule = setTimeout, cancel = clearTimeout,
} = {}) {
  const pending = [];
  let active = null, timer = null, destroyed = false;

  function showNext() {
    if (destroyed || active || !pending.length) return;
    const { text, kind } = pending.shift();
    const node = makeToast(text, kind);
    active = node;
    container.appendChild(node);
    timer = schedule(() => {
      if (destroyed || active !== node) return;
      node.classList.add('out');
      timer = schedule(() => {
        if (destroyed || active !== node) return;
        node.remove();
        active = null;
        timer = null;
        showNext();
      }, exitMs);
    }, visibleMs);
  }

  return {
    push(text, kind) {
      if (destroyed) return;
      pending.push({ text, kind });
      showNext();
    },
    destroy() {
      destroyed = true;
      pending.length = 0;
      if (timer !== null) cancel(timer);
      timer = null;
      active?.remove();
      active = null;
    },
  };
}

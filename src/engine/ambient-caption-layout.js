// Pure JS: no DOM, no THREE, no allocation of scene objects.
export function layoutAmbientCaption({
  viewport,
  anchor,
  size,
  obstacles = [],
  safe = {},
  gap = 10
} = {}) {
  const vw = viewport && viewport.w;
  const vh = viewport && viewport.h;
  if (!(vw > 0) || !(vh > 0) || !anchor || !size ||
      !(size.w > 0) || !(size.h > 0) ||
      !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) {
    return null;
  }

  const w = size.w, h = size.h;
  const sl = Math.max(0, Number.isFinite(safe.left)   ? safe.left   : 12);
  const sr = Math.max(0, Number.isFinite(safe.right)  ? safe.right  : 12);
  const st = Math.max(0, Number.isFinite(safe.top)    ? safe.top    : 45);
  const sb = Math.max(0, Number.isFinite(safe.bottom) ? safe.bottom : 12);

  let L = Math.min(vw, sl);
  let R = Math.max(0, vw - sr);
  let T = Math.min(vh, st);
  let B = Math.max(0, vh - sb);
  let relaxed = false;

  // Robust fallback if the caption cannot fit inside the safe box.
  if (R - L < w) { L = 0; R = vw; relaxed = true; }
  if (B - T < h) { T = 0; B = vh; relaxed = true; }

  const minX = w <= vw ? L : 0;
  const maxX = w <= vw ? Math.max(minX, R - w) : 0;
  const minY = h <= vh ? T : 0;
  const maxY = h <= vh ? Math.max(minY, B - h) : 0;

  const clampX = x => Math.max(minX, Math.min(maxX, x));
  const clampY = y => Math.max(minY, Math.min(maxY, y));

  // Diagonal shift is bounded so narrow captions do not fly far away.
  const dshift = Math.min(64, w / 2 + gap);

  const raw = [
    { x: anchor.x - w / 2,       y: anchor.y - gap - h,       placement: 'above' },
    { x: anchor.x - w / 2,       y: anchor.y + gap,           placement: 'below' },
    { x: anchor.x + gap,         y: anchor.y - h / 2,         placement: 'right' },
    { x: anchor.x - gap - w,     y: anchor.y - h / 2,         placement: 'left' },

    { x: anchor.x - w / 2 - dshift, y: anchor.y - gap - h,    placement: 'above-left' },
    { x: anchor.x - w / 2 + dshift, y: anchor.y - gap - h,    placement: 'above-right' },
    { x: anchor.x - w / 2 - dshift, y: anchor.y + gap,        placement: 'below-left' },
    { x: anchor.x - w / 2 + dshift, y: anchor.y + gap,        placement: 'below-right' },

    { x: anchor.x + gap,         y: anchor.y - h / 2 - dshift, placement: 'right-up' },
    { x: anchor.x + gap,         y: anchor.y - h / 2 + dshift, placement: 'right-down' },
    { x: anchor.x - gap - w,     y: anchor.y - h / 2 - dshift, placement: 'left-up' },
    { x: anchor.x - gap - w,     y: anchor.y - h / 2 + dshift, placement: 'left-down' }
  ];

  let best = null;

  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    const x = clampX(c.x);
    const y = clampY(c.y);

    let overlap = 0;
    for (let j = 0; j < obstacles.length; j++) {
      const o = obstacles[j];
      if (!o || !(o.w > 0) || !(o.h > 0) ||
          !Number.isFinite(o.x) || !Number.isFinite(o.y)) continue;

      const ix = Math.min(x + w, o.x + o.w) - Math.max(x, o.x);
      if (ix <= 0) continue;

      const iy = Math.min(y + h, o.y + o.h) - Math.max(y, o.y);
      if (iy <= 0) continue;

      const weight = Number.isFinite(o.weight) && o.weight >= 0 ? o.weight : 1;
      overlap += ix * iy * weight;
    }

    const coversAnchor =
      anchor.x >= x && anchor.x <= x + w &&
      anchor.y >= y && anchor.y <= y + h;

    const dx =
      anchor.x < x ? x - anchor.x :
      anchor.x > x + w ? anchor.x - (x + w) : 0;
    const dy =
      anchor.y < y ? y - anchor.y :
      anchor.y > y + h ? anchor.y - (y + h) : 0;
    const distance2 = dx * dx + dy * dy;

    const candidate = {
      x, y, w, h,
      placement: c.placement,
      overlap,
      distance2,
      coversAnchor,
      clamped: x !== c.x || y !== c.y,
      relaxed
    };

    if (!best ||
        candidate.overlap < best.overlap ||
        (candidate.overlap === best.overlap &&
         Number(candidate.coversAnchor) < Number(best.coversAnchor)) ||
        (candidate.overlap === best.overlap &&
         Number(candidate.coversAnchor) === Number(best.coversAnchor) &&
         candidate.distance2 < best.distance2)) {
      best = candidate;
    }
    // Equal overlap, same anchor coverage, same distance: keep earlier candidate.
  }

  return best;
}


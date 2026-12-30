/* Pure geometry helpers for the HUD minimap.
   No DOM, no canvas, no game state mutation - only math on plain objects. */

export const MINIMAP_VIEW = Object.freeze({
  W: 132,
  H: 126,
  PAD: 6,
  MIN_W: 76,
  MIN_H: 52,
  // World-unit margin around the focus room when fitting auto scale.
  ROOM_MARGIN: 3,
  // Auto-scale clamps (pixels per world unit). Floor is high enough that
  // medium/large rooms stay in local follow mode instead of a static full-room fit.
  MIN_SCALE: 7,
  MAX_SCALE: 18,
  // Manual zoom multiplier limits (applied on top of auto scale).
  MIN_ZOOM: 0.5,
  MAX_ZOOM: 3,
  ZOOM_STEP: 0.25,
  // Smoothing: per-frame factors (tuned for ~60fps, stable at other rates).
  CENTER_LERP: 0.14,
  SCALE_LERP: 0.12,
  // Snap instead of sliding when the target jumps too far (room transition).
  SNAP_DIST: 18
});

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function clampZoom(value) {
  const step = MINIMAP_VIEW.ZOOM_STEP;
  return clamp(Math.round(value / step) * step, MINIMAP_VIEW.MIN_ZOOM, MINIMAP_VIEW.MAX_ZOOM);
}

/* Pick the room record representing where the player is.
   Prefers the explicit location id, falls back to the rect containing the player,
   then to the nearest rect. */
export function resolveHere(playerPos, locationId, world, locations) {
  const loc = locationId && locations ? locations[locationId] : null;
  if (loc) return loc;
  const px = Number(playerPos && playerPos.x) || 0;
  const pz = Number(playerPos && playerPos.z) || 0;
  const rects = world && world.rects ? world.rects : {};
  let best = null;
  let bestD = Infinity;
  for (const id in rects) {
    const r = rects[id];
    if (!r) continue;
    const dx = Math.max(r.x0 - px, 0, px - r.x1);
    const dz = Math.max(r.z0 - pz, 0, pz - r.z1);
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = id; }
  }
  if (!best) return null;
  const n = world && world.nodes ? world.nodes[best] : null;
  return (n && n.data) ? n.data : { id: best, module: null, level: 0 };
}

export function sameViewSpace(here, nodeData) {
  if (!here || !nodeData) return false;
  if (here.module && typeof nodeData.module === 'string' && nodeData.module !== here.module) return false;
  if (Number.isFinite(here.level) && Number.isFinite(nodeData.level) && nodeData.level !== here.level) return false;
  return true;
}

/* Whether a world rect id should be drawn. Unknown/unvisited rooms are hidden. */
export function isRectVisible(id, here, world, flags) {
  if (!here) return false;
  if (id === here.id) return true;
  const nodes = world && world.nodes ? world.nodes : {};
  const n = nodes[id];
  const d = n && n.data;
  if (!d) return false;
  const visited = flags && flags['loc:' + id];
  if (!visited) return false;
  return sameViewSpace(here, d);
}

export function collectVisibleRectIds(world, here, flags) {
  const out = [];
  const rects = world && world.rects ? world.rects : {};
  for (const id in rects) {
    if (isRectVisible(id, here, world, flags)) out.push(id);
  }
  return out;
}

export function pointInRect(x, z, rect) {
  if (!rect) return false;
  return x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;
}

export function pointInAnyRect(x, z, rects, ids) {
  for (const id of ids) {
    const r = rects[id];
    if (r && pointInRect(x, z, r)) return true;
  }
  return false;
}

export function rectIntersects(a, b) {
  if (!a || !b) return false;
  return !(a.x1 < b.x0 || a.x0 > b.x1 || a.z1 < b.z0 || a.z0 > b.z1);
}

/* Auto scale (px/world unit) from the focus room geometry.
   Elongated rooms (corridors) bias toward cross-section readability so the
   minimap shows nearby surroundings instead of shrinking to the full length. */
export function autoScaleForRect(rect, viewW, viewH, pad) {
  const W = Number(viewW) || MINIMAP_VIEW.W;
  const H = Number(viewH) || MINIMAP_VIEW.H;
  const p = Number(pad) || MINIMAP_VIEW.PAD;
  if (!rect) return 10;
  const rw = Math.max(1, (rect.x1 - rect.x0) || 1);
  const rh = Math.max(1, (rect.z1 - rect.z0) || 1);
  const margin = MINIMAP_VIEW.ROOM_MARGIN;
  const innerW = Math.max(20, W - p * 2);
  const innerH = Math.max(20, H - p * 2);
  const fitW = innerW / (rw + margin);
  const fitH = innerH / (rh + margin);
  const fit = Math.min(fitW, fitH);
  const short = Math.min(rw, rh);
  const long = Math.max(rw, rh);
  const aspect = long / Math.max(1, short);
  const crossFit = Math.min(innerW / (short + margin), innerH / (short + margin * 2));
  const blended = aspect > 2.2 ? Math.min(crossFit, fit * 1.8) : fit;
  return clamp(blended, MINIMAP_VIEW.MIN_SCALE, MINIMAP_VIEW.MAX_SCALE);
}

/* Use a bounded, room-shaped canvas. Fit scale against the maximum envelope
   once, then trim axes with excess room. Keep frame dimensions independent of
   manual zoom, so zoom reveals neighboring known rooms without layout jitter. */
export function compactViewportForRect(rect) {
  const {W,H,PAD,MIN_W,MIN_H}=MINIMAP_VIEW;
  const scale=autoScaleForRect(rect,W,H,PAD);
  if(!rect) return {width:W,height:MIN_H,scale};
  const width=Math.max(1,Number(rect.x1)-Number(rect.x0)||1);
  const depth=Math.max(1,Number(rect.z1)-Number(rect.z0)||1);
  return {
    width:clamp(Math.ceil(width*scale+2*PAD),MIN_W,W),
    height:clamp(Math.ceil(depth*scale+2*PAD),MIN_H,H),
    scale
  };
}

/* Center on the complete room whenever it fits an axis; when zoomed in,
   follow the player while clamping to the room, avoiding blank space at edges. */
export function centerForRect(player, rect, scale, viewW=MINIMAP_VIEW.W, viewH=MINIMAP_VIEW.H, pad=MINIMAP_VIEW.PAD) {
  const x=Number(player?.x)||0, z=Number(player?.z)||0;
  if(!rect || !Number.isFinite(scale) || scale<=0) return {x,z};
  const axis=(v,lo,hi,pixels)=>{
    if(!Number.isFinite(lo)||!Number.isFinite(hi)||hi<=lo)return v;
    const half=Math.max(1,pixels-pad*2)/(2*scale);
    if(hi-lo<=half*2)return (lo+hi)/2;
    return clamp(v,lo+half,hi-half);
  };
  return {x:axis(x,rect.x0,rect.x1,viewW),z:axis(z,rect.z0,rect.z1,viewH)};
}

/* Smooth following can otherwise leave a newly active party member outside
   the map for several frames. Keep the smoothed center within the legal room
   bounds; snap only an axis where the active marker would leave the inset.
   The target center is already room-clamped by centerForRect. */
export function constrainSmoothedCenter(center, target, player, rect, scale, viewW=MINIMAP_VIEW.W, viewH=MINIMAP_VIEW.H, pad=MINIMAP_VIEW.PAD) {
  const legal=centerForRect(center,rect,scale,viewW,viewH,pad);
  if(!Number.isFinite(scale)||scale<=0)return legal;
  const halfX=Math.max(1,viewW-pad*2)/(2*scale);
  const halfZ=Math.max(1,viewH-pad*2)/(2*scale);
  const x=Number(player?.x)||0,z=Number(player?.z)||0;
  return {
    x:Math.abs(x-legal.x)>halfX+1e-9?target.x:legal.x,
    z:Math.abs(z-legal.z)>halfZ+1e-9?target.z:legal.z
  };
}

/* Smoothly move current value toward target; snap on large jumps. */
export function smoothStep(current, target, lerp, snapDist) {
  if (!Number.isFinite(current)) return target;
  if (!Number.isFinite(target)) return current;
  const d = Math.abs(target - current);
  const snap = Number.isFinite(snapDist) ? snapDist : Infinity;
  if (d > snap) return target;
  if (d < 0.01) return target;
  return current + (target - current) * clamp(Number(lerp) || 0, 0, 1);
}

export function smoothPoint(current, target, lerp, snapDist) {
  const tx = Number(target && target.x) || 0;
  const tz = Number(target && target.z) || 0;
  if (!current || !Number.isFinite(current.x) || !Number.isFinite(current.z)) {
    return { x: tx, z: tz };
  }
  const dx = tx - current.x;
  const dz = tz - current.z;
  const dist = Math.hypot(dx, dz);
  const snap = Number.isFinite(snapDist) ? snapDist : Infinity;
  if (dist > snap) return { x: tx, z: tz };
  if (dist < 0.01) return { x: tx, z: tz };
  const t = clamp(Number(lerp) || 0, 0, 1);
  return { x: current.x + dx * t, z: current.z + dz * t };
}

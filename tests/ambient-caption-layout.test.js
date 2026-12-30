import assert from 'node:assert/strict';
import test from 'node:test';
import {layoutAmbientCaption} from '../src/engine/ambient-caption-layout.js';
test('ambient caption avoids real sign obstacles, narrow screen bounds and speaker anchor',()=>{

const SAFE = { top: 45, right: 12, bottom: 12, left: 12 };
const R = (x, y, w, h, weight = 10) => ({ x, y, w, h, weight });

// 1) Normal 960x640: above/below/right are blocked by three signs.
// Above-left/right and below-left/right also overlap sign 1/2.
// Left is the nearest zero-overlap candidate.
const normal = layoutAmbientCaption({
  viewport: { w: 960, h: 640 },
  anchor: { x: 480, y: 320 },
  size: { w: 240, h: 44 },
  safe: SAFE,
  gap: 10,
  obstacles: [
    R(340, 270, 280, 25), // sign 1: blocks above
    R(340, 350, 280, 20), // sign 2: blocks below
    R(500, 290, 100, 60)  // sign 3: blocks right
  ]
});

assert.equal(normal.placement, 'left');
assert.deepEqual([normal.x, normal.y, normal.w, normal.h], [230, 298, 240, 44]);
assert.equal(normal.overlap, 0);
assert.equal(normal.coversAnchor, false);
assert.equal(normal.clamped, false);

// 2) Narrow 360x640: wide caption fits, upper sign blocks above,
// below is free and selected.
const narrow = layoutAmbientCaption({
  viewport: { w: 360, h: 640 },
  anchor: { x: 180, y: 260 },
  size: { w: 280, h: 62 },
  safe: SAFE,
  gap: 10,
  obstacles: [
    R(40, 190, 280, 40),  // blocks above
    R(0, 400, 120, 40),
    R(240, 400, 120, 40)
  ]
});

assert.equal(narrow.placement, 'below');
assert.deepEqual([narrow.x, narrow.y, narrow.w, narrow.h], [40, 270, 280, 62]);
assert.equal(narrow.overlap, 0);

// 3) Narrow 320x640 near upper HUD: raw "above" clamps to y=45 and
// covers the speaker anchor. "below" has zero overlap and does not cover
// the anchor, so it wins despite equal obstacle overlap.
const nearTop = layoutAmbientCaption({
  viewport: { w: 320, h: 640 },
  anchor: { x: 160, y: 60 },
  size: { w: 256, h: 58 },
  safe: SAFE,
  gap: 10,
  obstacles: []
});

assert.equal(nearTop.placement, 'below');
assert.deepEqual([nearTop.x, nearTop.y, nearTop.w, nearTop.h], [32, 70, 256, 58]);
assert.equal(nearTop.overlap, 0);
assert.equal(nearTop.coversAnchor, false);

});

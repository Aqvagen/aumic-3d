import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  MINIMAP_VIEW, clamp, clampZoom, resolveHere, isRectVisible,
  collectVisibleRectIds, pointInAnyRect, autoScaleForRect, compactViewportForRect, smoothStep, smoothPoint, centerForRect, constrainSmoothedCenter
} from '../src/ui2/minimap-view.js';

test('autoScaleForRect adapts to corridor, cabinet and big hall', () => {
  const W = MINIMAP_VIEW.W;
  const H = MINIMAP_VIEW.H;
  const pad = MINIMAP_VIEW.PAD;
  const corridor = { x0: 0, x1: 12, z0: 0, z1: 4 };   // узкий коридор
  const cabinet = { x0: 0, x1: 4, z0: 0, z1: 4 };     // маленький кабинет
  const hall = { x0: 0, x1: 23.5, z0: 0, z1: 15.5 };  // большой зал

  const sCorridor = autoScaleForRect(corridor, W, H, pad);
  const sCabinet = autoScaleForRect(cabinet, W, H, pad);
  const sHall = autoScaleForRect(hall, W, H, pad);

  // Кабинет даёт более крупный масштаб (ближе), большой зал — более мелкий.
  assert.ok(sCabinet > sHall, `cabinet ${sCabinet} should be > hall ${sHall}`);
  // Коридор не должен схлопываться до масштаба целого длинного пролёта.
  assert.ok(sCorridor > sHall, `corridor ${sCorridor} should be > hall ${sHall}`);
  // Все масштабы в допустимых пределах.
  for (const [name, s] of [['corridor', sCorridor], ['cabinet', sCabinet], ['hall', sHall]]) {
    assert.ok(s >= MINIMAP_VIEW.MIN_SCALE && s <= MINIMAP_VIEW.MAX_SCALE, `${name} scale ${s} out of range`);
  }
  // Коридор: поперечник должен читаться (видимая ширина не меньше самой комнаты с запасом).
  const visibleWidth = (W - pad * 2) / sCorridor;
  assert.ok(visibleWidth >= 6, `corridor visible width ${visibleWidth} too small`);
});

test('resolveHere prefers explicit location, then containing/nearest rect', () => {
  const world = {
    rects: {
      a: { x0: 0, x1: 10, z0: 0, z1: 10 },
      b: { x0: 20, x1: 30, z0: 0, z1: 10 }
    },
    nodes: {
      a: { data: { id: 'a', module: 'm1', level: 0 } },
      b: { data: { id: 'b', module: 'm1', level: 0 } }
    }
  };
  const locations = { a: { id: 'a', module: 'm1', level: 0, name: 'A' } };

  assert.equal(resolveHere({ x: 1, z: 1 }, 'a', world, locations).id, 'a');
  assert.equal(resolveHere({ x: 25, z: 5 }, 'missing', world, locations).id, 'b');
  // Точка вне всех комнат — ближайший rect.
  assert.equal(resolveHere({ x: 12, z: 5 }, null, world, {}).id, 'a');
});

test('isRectVisible hides unvisited rooms, other modules and other levels', () => {
  const here = { id: 'here', module: 'm1', level: 0 };
  const world = {
    nodes: {
      here: { data: { id: 'here', module: 'm1', level: 0 } },
      visited: { data: { id: 'visited', module: 'm1', level: 0 } },
      otherModule: { data: { id: 'otherModule', module: 'm2', level: 0 } },
      otherLevel: { data: { id: 'otherLevel', module: 'm1', level: 1 } },
      unknown: { data: { id: 'unknown', module: 'm1', level: 0 } }
    }
  };
  const flags = { 'loc:here': true, 'loc:visited': true, 'loc:otherModule': true, 'loc:otherLevel': true };

  assert.equal(isRectVisible('here', here, world, flags), true);
  assert.equal(isRectVisible('visited', here, world, flags), true);
  assert.equal(isRectVisible('otherModule', here, world, flags), false);
  assert.equal(isRectVisible('otherLevel', here, world, flags), false);
  assert.equal(isRectVisible('unknown', here, world, flags), false);
});

test('collectVisibleRectIds and pointInAnyRect keep markers inside known rooms only', () => {
  const here = { id: 'here', module: 'm1', level: 0 };
  const world = {
    rects: {
      here: { x0: 0, x1: 10, z0: 0, z1: 10 },
      visited: { x0: 10, x1: 20, z0: 0, z1: 10 },
      unknown: { x0: 20, x1: 30, z0: 0, z1: 10 }
    },
    nodes: {
      here: { data: { id: 'here', module: 'm1', level: 0 } },
      visited: { data: { id: 'visited', module: 'm1', level: 0 } },
      unknown: { data: { id: 'unknown', module: 'm1', level: 0 } }
    }
  };
  const flags = { 'loc:here': true, 'loc:visited': true };
  const ids = collectVisibleRectIds(world, here, flags);
  assert.deepEqual(ids.sort(), ['here', 'visited']);
  assert.equal(pointInAnyRect(15, 5, world.rects, ids), true);   // visited
  assert.equal(pointInAnyRect(25, 5, world.rects, ids), false);  // unknown room
});

test('smoothStep/smoothPoint smooth small moves and snap large jumps', () => {
  assert.equal(smoothStep(10, 10.005, 0.2, 99), 10.005);
  const smoothed = smoothStep(10, 20, 0.2, 99);
  assert.ok(smoothed > 10 && smoothed < 20);

  const p = smoothPoint({ x: 0, z: 0 }, { x: 10, z: 0 }, 0.2, 99);
  assert.ok(p.x > 0 && p.x < 10);
  const snap = smoothPoint({ x: 0, z: 0 }, { x: 100, z: 0 }, 0.2, 18);
  assert.deepEqual(snap, { x: 100, z: 0 });
});

test('clampZoom keeps manual zoom as limited offset over auto mode', () => {
  assert.equal(clampZoom(1), 1);
  assert.equal(clampZoom(0.1), MINIMAP_VIEW.MIN_ZOOM);
  assert.equal(clampZoom(9), MINIMAP_VIEW.MAX_ZOOM);
  assert.equal(clampZoom(1.26), 1.25);
});

// Loading / missing focus must fail closed, not reveal unknown geometry.
test('minimap hides room geometry without an identified player room',()=>{
 const world={rects:{unknown:{x0:0,x1:10,z0:0,z1:10}},nodes:{unknown:{data:{id:'unknown'}}}};
 assert.equal(isRectVisible('unknown',null,world,{}),false);
 assert.deepEqual(collectVisibleRectIds(world,null,{}),[]);
});


test('Real ARES room keeps edge-clamped local follow (no void at spawn, no static full-room lock)',()=>{
 const r={x0:80,x1:100,z0:2,z1:16}, W=MINIMAP_VIEW.W,H=MINIMAP_VIEW.H,pad=MINIMAP_VIEW.PAD;
 const s=autoScaleForRect(r,W,H,pad), p={x:80.5,z:9};
 const c=centerForRect(p,r,s,W,H,pad);
 // Local follow on the long axis: center stays near player, clamped inside room (no void).
 assert.ok(c.x>p.x && c.x<90, `center should follow/clamp near left spawn, got ${c.x}`);
 assert.equal(c.z,9); // short axis still fits
 // No void on the clamped (left/spawn) side: room edge sits at padding, not beyond.
 assert.ok(W/2+(r.x0-c.x)*s>=pad-0.01);
 assert.ok(W/2+(r.x0-c.x)*s<=pad+s+0.5); // left edge is actually near the view edge
 // Opposite side can extend off-screen (local coverage), which is expected.
 // Manual zoom-in keeps following and still avoids void on the player side.
 const z=centerForRect(p,r,s*2,W,H,pad);assert.ok(z.x>p.x && z.x<c.x);
 assert.ok(W/2+(p.x-z.x)*s*2>=pad-.01);
 const corridor={x0:0,x1:48,z0:0,z1:4};
 const d=centerForRect({x:30,z:2},corridor,8,W,H,pad);assert.deepEqual(d,{x:30,z:2});
});

test('actual authored arrival geometry: large hall follows, narrow corridor follows, small room fits without void', () => {
  const W = MINIMAP_VIEW.W, H = MINIMAP_VIEW.H, pad = MINIMAP_VIEW.PAD;
  // loc_main (arrival hall): 23.5x15.5, center-origin rect {x:0,z:-2,w:23.5,d:15.5}
  const main = { x0: -11.75, x1: 11.75, z0: -9.75, z1: 5.75 };
  const sMain = autoScaleForRect(main, W, H, pad);
  assert.ok(sMain >= MINIMAP_VIEW.MIN_SCALE && sMain <= MINIMAP_VIEW.MAX_SCALE);
  const left = centerForRect({ x: -8, z: -2 }, main, sMain, W, H, pad);
  const mid = centerForRect({ x: 0, z: -2 }, main, sMain, W, H, pad);
  const right = centerForRect({ x: 8, z: -2 }, main, sMain, W, H, pad);
  assert.ok(mid.x > left.x && right.x > mid.x, `loc_main should follow hero across hall: ${left.x},${mid.x},${right.x}`);
  assert.equal(mid.z, -2); // height fits at local scale
  for (const c of [left, mid, right]) {
    assert.ok(W / 2 + (main.x0 - c.x) * sMain <= pad + 0.01, 'no void left');
    assert.ok(W / 2 + (main.x1 - c.x) * sMain >= W - pad - 0.01, 'no void right');
  }

  // loc_corridor (narrow route): 12x4
  const corr = { x0: -6, x1: 6, z0: 6, z1: 10 };
  const sCorr = autoScaleForRect(corr, W, H, pad);
  const cLeft = centerForRect({ x: -4, z: 8 }, corr, sCorr, W, H, pad);
  const cRight = centerForRect({ x: 4, z: 8 }, corr, sCorr, W, H, pad);
  assert.ok(cRight.x - cLeft.x > 1, `corridor should follow hero: ${cLeft.x} -> ${cRight.x}`);
  assert.ok(sCorr > sMain, 'narrow corridor should be zoomed in more than hall');

  // loc_security_post (small authored Arrival room): 12x12
  const sec = { x0: -6, x1: 6, z0: 10, z1: 22 };
  const sSec = autoScaleForRect(sec, W, H, pad);
  const secCenter = centerForRect({ x: -4, z: 12 }, sec, sSec, W, H, pad);
  assert.deepEqual(secCenter, { x: 0, z: 16 }); // fully fits -> stable room center, no void
  assert.ok(W / 2 + (sec.x0 - secCenter.x) * sSec >= pad - 0.01);
  assert.ok(W / 2 + (sec.x1 - secCenter.x) * sSec <= W - pad + 0.01);
});


test('compact viewport uses current authored arrival rects, no oversized static portrait canvas',()=>{
 const data=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8'));
 const rect=id=>{
   const {x,z,w,d}=data.rooms.find(r=>r.id===id).rect;
   return {x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2};
 };
 const p=MINIMAP_VIEW.PAD;
 const main=rect('loc_main'), corridor=rect('loc_corridor'), small=rect('loc_security_post');
 const hall=compactViewportForRect(main), cor=compactViewportForRect(corridor), sec=compactViewportForRect(small);
 assert.deepEqual(hall,{width:132,height:121,scale:7});
 assert.deepEqual(cor,{width:132,height:58,scale:11.4});
 assert.deepEqual(sec,{width:104,height:104,scale:7.6});
 for(const [r,v] of [[main,hall],[corridor,cor],[small,sec]]){
   // At auto zoom, any empty space on a fully visible axis is just the marker
   // padding (and <= 1 rounding pixel). Follow axes fill the entire inset.
   assert.ok(v.width-Math.min(v.width-2*p,(r.x1-r.x0)*v.scale)<=2*p+1);
   assert.ok(v.height-Math.min(v.height-2*p,(r.z1-r.z0)*v.scale)<=2*p+1);
   for(const x of [r.x0,(r.x0+r.x1)/2,r.x1]){
     for(const z of [r.z0,(r.z0+r.z1)/2,r.z1]){
       const c=centerForRect({x,z},r,v.scale,v.width,v.height,p);
       const pix={x:v.width/2+(x-c.x)*v.scale,z:v.height/2+(z-c.z)*v.scale};
       assert.ok(pix.x>=p-.01&&pix.x<=v.width-p+.01);
       assert.ok(pix.z>=p-.01&&pix.z<=v.height-p+.01);
     }
   }
 }
 const left=centerForRect({x:main.x0+1,z:-2},main,hall.scale,hall.width,hall.height,p);
 const right=centerForRect({x:main.x1-1,z:-2},main,hall.scale,hall.width,hall.height,p);
 assert.ok(right.x-left.x>5,'compact hall still pans');
 // A known corridor touching the hall edge remains drawable at zoom-out.
 // No filtered rect is removed by the viewport; only actual canvas clipping.
 const zoom=hall.scale*.5,c=centerForRect({x:0,z:-2},main,zoom,hall.width,hall.height,p);
 assert.ok(hall.height/2+(corridor.z0-c.z)*zoom<hall.height);
});

test('minimap CSS keeps intrinsic proportions on normal, narrow and combat HUD',()=>{
 const css=readFileSync(new URL('../src/ui2/hud.css',import.meta.url),'utf8');
 assert.match(css,/#minimapWrap\{[^}]*--minimap-limit:clamp\(92px,9vw,132px\);width:min\(var\(--minimap-width,132px\),var\(--minimap-limit\)\)/);
 assert.match(css,/#minimap\{display:block;width:100%;height:auto;aspect-ratio:auto;/);
 assert.match(css,/body\.combat-on #minimapWrap\{--minimap-limit:108px\}/);
 assert.match(css,/@media\(max-width:820px\)\{[\s\S]*?#minimapWrap\{--minimap-limit:96px\}/);
 // CSS sizing arithmetic, not a rendered-browser claim: fitting is isotropic.
 assert.equal(Math.min(132,Math.max(92,Math.min(132,1920*.09))),132);
 assert.equal(Math.min(132,96),96);
 assert.ok(121*96/132<90);
 assert.ok(58*96/132<43);
});

test('real ARES active-member switch keeps hero inside padded view from first frame at auto and 3x zoom',()=>{
 const data=JSON.parse(readFileSync(new URL('../assets/data/world/arrival.json',import.meta.url),'utf8'));
 const {x,z,w,d}=data.rooms.find(r=>r.id==='loc_arena_ares').rect;
 const r={x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2};
 const v=compactViewportForRect(r),p=MINIMAP_VIEW.PAD;
 const left={x:r.x0+1,z},right={x:r.x1-1,z};
 const getCenter=(player,s)=>centerForRect(player,r,s,v.width,v.height,p);
 for(const zoom of [1,3]){
  const s=clamp(v.scale*zoom,2.5,36);
  for(const [a,b] of [[left,right],[right,left]]){
   const current=getCenter(a,s),target=getCenter(b,s);
   const smoothed=smoothPoint(current,target,MINIMAP_VIEW.CENTER_LERP,MINIMAP_VIEW.SNAP_DIST);
   const projected=c=>v.width/2+(b.x-c.x)*s;
   assert.ok(projected(smoothed)<p||projected(smoothed)>v.width-p,'old smoothing reproduces hidden active marker');
   const visible=constrainSmoothedCenter(smoothed,target,b,r,s,v.width,v.height,p);
   assert.ok(projected(visible)>=p-.01&&projected(visible)<=v.width-p+.01);
   assert.deepEqual(visible,centerForRect(visible,r,s,v.width,v.height,p),'room center remains legal');
   assert.equal(visible.z,smoothed.z,'safe axis remains smooth');
  }
  const a={x,z},b={x:x+.25,z},current=getCenter(a,s),target=getCenter(b,s);
  const smoothed=smoothPoint(current,target,MINIMAP_VIEW.CENTER_LERP,MINIMAP_VIEW.SNAP_DIST);
  assert.deepEqual(constrainSmoothedCenter(smoothed,target,b,r,s,v.width,v.height,p),smoothed,'ordinary follow remains smooth');
 }
 const small={x0:0,x1:4,z0:0,z1:4},sv=compactViewportForRect(small);
 const target=centerForRect({x:3,z:3},small,sv.scale,sv.width,sv.height,p);
 assert.deepEqual(constrainSmoothedCenter({x:1,z:1},target,{x:3,z:3},small,sv.scale,sv.width,sv.height,p),target,'fully fitted room stays centered');
});

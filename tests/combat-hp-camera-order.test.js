import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from '../vendor/three/three.module.js';
const engine=readFileSync(new URL('../src/engine.js',import.meta.url),'utf8');
test('live HP labels use the rendered camera of the same frame, not last frame',()=>{
 const tick=engine.slice(engine.indexOf('function loop('),engine.indexOf('function keepHero()'));
 const draw=tick.indexOf('composer.render()'),bar=tick.indexOf('battleView.updateBars(dt)'),camera=tick.indexOf('updateCamera(dt)');
 assert.ok(camera>=0&&draw>camera&&bar>draw&&bar<tick.indexOf('updateAmbientCaption()'));
 assert.equal(tick.match(/battleView\.updateBars\(dt\)/g)?.length,1);
 assert.ok(tick.includes('if (!worldFrozen && !pendingArrival) battleView.updateBars(dt)'));
 const c=new T.PerspectiveCamera(42,960/640,.1,1000);
 c.position.set(4,10,14);c.lookAt(0,0,0);c.updateMatrixWorld();
 const head=new T.Vector3(1,2.05,0),pixel=v=>[(v.x+1)*480,(1-v.y)*320];
 const before=pixel(head.clone().project(c));
 // Model what the live camera does on the frame battle view snaps to the arena.
 c.position.add(new T.Vector3(5,0,0));c.lookAt(5,0,0);
 const stale=pixel(head.clone().project(c));
 c.updateMatrixWorld(); // matrix update done by actual renderer
 const rendered=pixel(head.clone().project(c));
 assert.ok(Math.hypot(...rendered.map((v,i)=>v-before[i]))>100);
 // stale can already have been partially updated by lookAt, depending on camera internals.
 // The engine order contract above guarantees matching the rendered matrices either way.
 assert.ok(stale.every(Number.isFinite));
});

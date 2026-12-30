import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(process.env.D30_FOLEY_INTERACTION_SOURCE || new URL('../src/engine/interaction.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const begin=source.indexOf('    // FOOTSTEP_DISTANCE:');
const end=source.indexOf('\n  }\n  if (st !== deps.moveState)',begin);
assert.ok(begin>=0&&end>begin,'exact production branch present');
const step=source.slice(begin,end);
function fixture(){
  const sounds=[],p={x:0,z:0},prev={x:0,z:0};
  const c={Audio:{play:name=>sounds.push(name)}, M:{stepDistance:1.35}, _prev:prev, deps:{currentSpeed:5,player:{root:{position:p}}}, stepAcc:0, st:'run', blocked:false, dt:.2};
  runInNewContext('function actualFrame(){'+step+'}',c);
  return {sounds,c,tick(x,z,st='run',blocked=false){
    prev.x=p.x;prev.z=p.z;p.x=x;p.z=z;c.st=st;c.blocked=blocked;c.actualFrame();
  }};
}
test('blocked collision and idle/deceleration have no phantom footsteps',()=>{
 const f=fixture();
 for(let i=0;i<15;i++)f.tick(0,0);
 assert.equal(f.c.stepAcc,0);assert.deepEqual(f.sounds,[]);
 f.tick(1,0,'idle');f.tick(2,0,'walk',true);
 assert.equal(f.c.stepAcc,0);assert.deepEqual(f.sounds,[]);
});
test('actual displacement, diagonal path and partial stride remainder determine cue',()=>{
 const f=fixture();
 // command says each tick is 1m, but collision halves actual displacement
 f.tick(.5,0);f.tick(.5,0);f.tick(.8,.4);
 assert.equal(f.c.stepAcc,1);assert.deepEqual(f.sounds,[]);
 f.tick(1.2,.4);
 assert.deepEqual(f.sounds,['step']);assert.ok(Math.abs(f.c.stepAcc-.05)<1e-9);
 f.tick(1.2,.4);
 assert.deepEqual(f.sounds,['step']);
});
test('large solver correction is capped to command, and stop/idle clear the stride',()=>{
 const f=fixture();
 f.tick(8,0);
 assert.equal(f.c.stepAcc,1);assert.deepEqual(f.sounds,[]);
 assert.match(source,/function stopMoving\(\) \{[^\n]*stepAcc=0;/);
 assert.match(source,/if \(blocked \|\| \(st==='idle' && !path.length\)\) stepAcc=0;/);
});

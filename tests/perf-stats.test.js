import test from 'node:test';
import assert from 'node:assert/strict';
import { low1FpsFromSamples, PERF_HUD_MAX_SAMPLES, PERF_HUD_LONG_MS,
  createFrameStats, PERF_HUD_GPU_MAX_QUERIES } from '../src/perf-stats.js';

test('low1FpsFromSamples: empty/invalid returns 0', () => {
  assert.equal(low1FpsFromSamples([], 0), 0);
  assert.equal(low1FpsFromSamples([16.6], 0), 0);
  assert.equal(low1FpsFromSamples([NaN, 0, -1], 3), 0);
});

test('low1FpsFromSamples: uses worst 1% (at least one frame)', () => {
  // 99 frames at 10ms, 1 frame at 50ms => 1% low is 50ms => 20 FPS
  const samples = Array(99).fill(10).concat([50]);
  const fps = low1FpsFromSamples(samples, samples.length);
  assert.equal(Math.round(fps * 100) / 100, 20);
});

test('low1FpsFromSamples: small window takes at least one worst frame', () => {
  const samples = [10, 20, 100]; // 1% of 3 => floor 0 => 1 frame
  const fps = low1FpsFromSamples(samples, samples.length);
  assert.equal(fps, 10); // 1000/100
});

test('low1FpsFromSamples: 200 samples uses two worst frames', () => {
  const samples = Array(198).fill(10).concat([50, 100]);
  const fps = low1FpsFromSamples(samples, samples.length);
  // worst two: 100,50 avg 75ms => 13.333...
  assert.ok(Math.abs(fps - (1000 / 75)) < 1e-9);
});

test('low1FpsFromSamples: respects count limit (ring buffer logical size)', () => {
  const samples = [100, 10, 10, 10, 10];
  const fps = low1FpsFromSamples(samples, 2); // considers [100,10] => worst 1% of 2 is 1 frame: 100ms
  assert.equal(fps, 10);
});

test('perf hud constants are bounded/sane', () => {
  assert.equal(PERF_HUD_MAX_SAMPLES, 300);
  assert.equal(PERF_HUD_LONG_MS, 50);
});

function fixture(gpu = true) {
  let now = 0, clocks = 0, reads = 0, contexts = 0;
  const queries = [], deleted = new Set();
  const gl = {
    QUERY_RESULT_AVAILABLE:1, QUERY_RESULT:2, disjoint:false,
    getExtension: () => gpu ? {TIME_ELAPSED_EXT:3,GPU_DISJOINT_EXT:4} : null,
    createQuery() { const q = {available:false}; queries.push(q); return q; },
    beginQuery(target,q) { assert.equal(target,3); gl.active=q; },
    endQuery() { gl.active=null; },
    deleteQuery(q) { assert.ok(!deleted.has(q)); deleted.add(q); },
    getParameter(key) { assert.equal(key,4); return gl.disjoint; },
    getQueryParameter(q,key) {
      if (key===1) return q.available;
      reads++;
      assert.equal(key,2);
      assert.ok(q.available,'result requested before availability');
      return q.ns;
    }
  };
  const renderer={getContext(){contexts++;return gl;}};
  const stats=createFrameStats(()=>{clocks++;return now;});
  const scope=['loc_main','opt',1920,1080,'ortho',60,{}];
  function frame(ms=16,deck=true) {
    if (!stats.enabled) return;
    const changed=stats.begin(...scope);
    now+=4;stats.sceneStart();
    now+=2;stats.submitStart();
    const render={calls:0,triangles:0};
    if(deck){now+=3;render.calls=4;render.triangles=345;}
    stats.afterDeck(render,deck);
    // Один отдельный draw подготовительного прохода до composer.
    now+=1;render.calls++;render.triangles+=2;
    stats.composerStart(render);
    now+=7;render.calls+=22;render.triangles+=900;
    stats.submitEnd(render);
    now+=2;stats.finish(ms);
    return changed;
  }
  return {gl,stats,frame,scope,queries,deleted,renderer,
    counters:()=>({clocks,reads,contexts}), enable:()=>stats.enable(renderer)};
}

test('IV.9-07: disabled has no clock or GPU work, CPU totals include update, prep and UI',()=>{
  const f=fixture(false);
  assert.equal(f.stats.begin(...f.scope),false);
  f.frame();
  assert.deepEqual(f.counters(),{clocks:0,reads:0,contexts:0});
  assert.equal(f.stats.report(),null);
  f.enable();
  assert.equal(f.frame(40),true);
  const s=f.stats.report();
  assert.equal(s.cpuUpdateMs,4);
  assert.equal(s.cpuSceneMs,2);
  assert.equal(s.cpuTailMs,2);
  assert.equal(s.cpuTotalMs,19);
  assert.equal(s.cpuSubmitMs,11);
  assert.equal(s.cpuMs,s.cpuSubmitMs);
  assert.equal(s.cpuTotalMs,s.cpuUpdateMs+s.cpuSceneMs+s.cpuSubmitMs+s.cpuTailMs);
  assert.equal(s.cpuDeckMs,3);
  assert.equal(s.cpuOtherSubmitMs,1);
  assert.equal(s.cpuComposerMs,7);
  assert.equal(s.frameMs,40);
  assert.equal(s.fps,25);
  assert.equal(s.gpuStatus,'no-ext');
  assert.ok(Number.isNaN(s.gpuMs));
  assert.equal(s.deckGpuMs,null);
  assert.equal(s.composerGpuMs,null);
  assert.equal(f.frame(60,false),false);
  const r=f.stats.report();
  assert.equal(r.deckCalls,2);assert.equal(r.deckTriangles,172.5);
  assert.equal(r.deckDrawFrames,1);
  assert.equal(r.otherSubmitCalls,1);assert.equal(r.otherSubmitTriangles,2);
  assert.equal(r.composerCalls,22);assert.equal(r.composerTriangles,900);
  assert.equal(r.fps,20);
  assert.equal(r.longFrames,1);
  assert.equal(r.frameMaxMs,60);
  assert.equal(f.stats.report(1).cpuDeckMs,0);
  assert.equal(f.stats.report(1).lowSamples,2);
  f.stats.disable();
  const before=f.counters();f.frame();
  assert.deepEqual(f.counters(),before);
});

test('IV.9-07: GPU results belong to their issued frame, disjoint discards pending and previous values',()=>{
  const f=fixture();f.enable();f.frame();f.frame();
  assert.equal(f.counters().reads,0);
  assert.equal(f.stats.report().gpuStatus,'pending');
  Object.assign(f.queries[0],{available:true,ns:42e6});
  f.frame();
  assert.equal(f.stats.report().gpuMs,42);
  assert.equal(f.stats.report().gpuSamples,1);
  assert.equal(f.stats.report(1).gpuStatus,'pending');
  assert.equal(f.stats.report(1).gpuSamples,0);
  f.gl.disjoint=true;
  f.frame();
  assert.equal(f.stats.report().gpuStatus,'disjoint');
  assert.equal(f.stats.report().gpuDisjoints,1);
  assert.ok(Number.isNaN(f.stats.report().gpuMs));
  assert.equal(f.deleted.size,3);
  assert.equal(f.counters().reads,1);
  f.gl.disjoint=false;
  Object.assign(f.queries.at(-1),{available:true,ns:12e6});
  f.frame();
  assert.equal(f.stats.report().gpuMs,12);
  assert.equal(f.stats.report().gpuStatus,'ok');
  f.stats.lost();
  assert.equal(f.stats.report().gpuStatus,'lost');
  assert.equal(f.deleted.size,f.queries.length);
  f.enable();
  assert.equal(f.stats.report(),null);
  f.frame();
  assert.equal(f.stats.report().frames,1);
  f.stats.disable();
  assert.equal(f.deleted.size,f.queries.length);
});

test('IV.9-07: ring and GPU queue bounded, expired frame results never overwrite newer samples',()=>{
  const f=fixture();f.enable();
  f.frame(150);
  for(let i=0;i<PERF_HUD_MAX_SAMPLES;i++) f.frame(20);
  assert.equal(f.queries.length,PERF_HUD_GPU_MAX_QUERIES);
  assert.equal(f.counters().reads,0);
  const r=f.stats.report();
  assert.equal(r.frames,PERF_HUD_MAX_SAMPLES);
  assert.equal(r.fps1Low,50);
  assert.equal(r.frameMaxMs,20);
  assert.equal(r.longFrames,0);
  Object.assign(f.queries[0],{available:true,ns:400e6});
  f.frame();
  assert.equal(f.stats.report().gpuSamples,0);
  assert.equal(f.counters().reads,0);
  f.stats.disable();
  assert.equal(f.deleted.size,f.queries.length);
});

test('IV.9-07: room/profile/resize/projection/limit/rebuild boundaries and timer failure',()=>{
  const f=fixture();f.enable();f.frame(120);
  for (const [i,value] of ['loc_corridor','max',1440,900,'perspective',30,{}].entries()) {
    const previous=f.queries.at(-1);
    Object.assign(previous,{available:true,ns:500e6});
    f.scope[i]=value;
    assert.equal(f.frame(20),true);
    assert.equal(f.stats.report().frames,1);
    assert.equal(f.stats.report().fps1Low,50);
    assert.equal(f.stats.report().gpuSamples,0);
    assert.ok(f.deleted.has(previous));
  }
  f.gl.getQueryParameter=()=>{throw new Error('query unavailable');};
  f.frame();
  assert.equal(f.stats.report().gpuStatus,'unavailable');
  assert.ok(Number.isNaN(f.stats.report().gpuMs));
  assert.equal(f.deleted.size,f.queries.length);
  f.stats.disable();
});


test('opt-in capture is chronological, bounded and scalar-only, with immutable independent rows and no extra sampling',()=>{
 const f=fixture(false);assert.equal(f.stats.capture(),null);
 assert.deepEqual(f.counters(),{clocks:0,reads:0,contexts:0});f.enable();
 assert.equal(f.stats.capture(),null);
 for(let i=1;i<=PERF_HUD_MAX_SAMPLES+3;i++) f.frame(i,i%2===0);
 const before=f.counters(),capture=f.stats.capture();
 assert.deepEqual(f.counters(),before);assert.equal(capture.capacity,PERF_HUD_MAX_SAMPLES);
 assert.equal(capture.frames.length,PERF_HUD_MAX_SAMPLES);
 assert.equal(capture.frames[0].serial,4);assert.equal(capture.frames.at(-1).serial,303);
 assert.equal(capture.frames[0].incomingIntervalMs,4);assert.equal(capture.frames.at(-1).incomingIntervalMs,303);
 assert.equal(capture.frames[0].cpuTotalMs,19);assert.equal(capture.frames[0].drawCalls,27);
 assert.equal(capture.frames[0].triangles,1247);assert.equal(capture.frames[0].gpuMs,null);
 assert.equal(capture.frames[0].gpuDisjoint,false);assert.equal(capture.gpuStatus,'no-ext');
 assert.equal(capture.room,'loc_main');assert.equal(capture.profile,'opt');assert.equal(capture.width,1920);
 assert.equal(capture.height,1080);assert.equal(capture.projection,'ortho');assert.equal(capture.fpsLimit,60);
 assert.ok(!('generation' in capture));assert.ok(Object.isFrozen(capture));assert.ok(Object.isFrozen(capture.frames));
 assert.ok(Object.isFrozen(capture.frames[0]));
 assert.ok(capture.frames.every(row=>Object.values(row).every(v=>v===null||['number','boolean'].includes(typeof v))));
 f.frame(500);assert.equal(capture.frames[0].serial,4);assert.equal(capture.frames.at(-1).incomingIntervalMs,303);
 assert.equal(f.stats.capture().frames[0].serial,5);
 f.scope[0]='loc_corridor';f.scope[5]=0;f.frame(22);
 const reset=f.stats.capture();assert.equal(reset.room,'loc_corridor');assert.equal(reset.fpsLimit,0);
 assert.equal(reset.frames.length,1);assert.equal(reset.frames[0].incomingIntervalMs,22);
 f.stats.disable();assert.equal(f.stats.capture(),null);
});

test('capture records only obtained GPU query samples, disjoint invalidates future snapshots without mutating previous readout',()=>{
 const f=fixture();f.enable();f.frame(16);f.frame(17);
 assert.equal(f.stats.capture().gpuStatus,'pending');assert.ok(f.stats.capture().frames.every(r=>r.gpuMs===null));
 Object.assign(f.queries[0],{available:true,ns:15e6});f.frame(18);
 const prior=f.stats.capture();assert.equal(prior.frames[0].gpuMs,15);assert.equal(prior.frames[1].gpuMs,null);
 f.gl.disjoint=true;f.frame(19);const disjoint=f.stats.capture();
 assert.equal(disjoint.gpuStatus,'disjoint');assert.ok(disjoint.frames.every(r=>r.gpuMs===null));
 assert.equal(disjoint.frames.at(-1).gpuDisjoint,true);assert.equal(prior.frames[0].gpuMs,15);
 f.stats.disable();
});

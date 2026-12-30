export const PERF_HUD_MAX_SAMPLES = 300;
export const PERF_HUD_LONG_MS = 50;
export const PERF_HUD_GPU_MAX_QUERIES = 4;

export function low1FpsFromSamples(samples, count = samples.length) {
  const n = Math.max(0, Math.min(count, samples.length));
  if (n <= 0) return 0;
  const arr = Array.prototype.slice.call(samples, 0, n).filter((v) => Number.isFinite(v) && v > 0);
  if (arr.length === 0) return 0;
  arr.sort((a, b) => b - a);
  const k = Math.max(1, Math.floor(arr.length * 0.01));
  let sum = 0;
  for (let i = 0; i < k; i++) sum += arr[i];
  const avgWorstMs = sum / k;
  return avgWorstMs > 0 ? 1000 / avgWorstMs : 0;
}
// Слоты кольца принадлежат кадрам, а не моменту получения ответа GPU.
// Запоздалый query не должен записываться в переиспользованный слот.
const MEANS = ['cpuUpdateMs','cpuSceneMs','cpuSubmitMs','cpuTailMs','cpuTotalMs',
  'cpuDeckMs','deckCalls','deckTriangles','cpuComposerMs','composerCalls','composerTriangles',
  'cpuOtherSubmitMs','otherSubmitCalls','otherSubmitTriangles'];

export function createFrameStats(clock = () => performance.now()) {
  let enabled = false, scope = null, rows, count = 0, next = 0, serial = 0;
  let row, start, scene, submit, composer, renderEnd, calls, triangles;
  let gl, ext, active = null, status = 'na';
  const pending = [];

  function remove(q) {
    try { gl.deleteQuery(q); } catch { /* контекст потерян */ }
  }
  function dropQueries(reason) {
    if (active) {
      try { gl.endQuery(ext.TIME_ELAPSED_EXT); } catch {}
      remove(active);
      active = null;
    }
    for (const item of pending) remove(item.q);
    pending.length = 0;
    status = reason;
    if (reason === 'unavailable') ext = null;
    for (const r of rows || []) r.gpuMs = NaN;
  }
  function disable() {
    dropQueries('na');
    enabled = false;
    gl = ext = row = rows = scope = null;
    next = count = 0;
  }
  function enable(renderer) {
    disable();
    enabled = true;
    rows = Array.from({length:PERF_HUD_MAX_SAMPLES}, () => ({}));
    try {
      gl = renderer.getContext();
      ext = gl?.getExtension('EXT_disjoint_timer_query_webgl2');
    } catch { gl = ext = null; }
    status = ext ? 'pending' : 'no-ext';
  }
  function lost() {
    if (!enabled) return;
    dropQueries('lost');
    gl = ext = null;
  }
  function poll() {
    if (!ext || !pending.length) return;
    try {
      if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        row.disjoint = true;
        dropQueries('disjoint');
        return;
      }
      while (pending.length) {
        const item = pending[0];
        if (!gl.getQueryParameter(item.q,gl.QUERY_RESULT_AVAILABLE)) break;
        if (item.row.serial === item.serial) {
          const ns = gl.getQueryParameter(item.q,gl.QUERY_RESULT);
          if (!Number.isFinite(ns) || ns < 0) throw new Error();
          item.row.gpuMs = ns / 1e6;
          status = 'ok';
        }
        pending.shift();
        remove(item.q);
      }
    } catch { dropQueries('unavailable'); }
  }

  // true — новая серия, первый rAF задаёт точку отсчёта для perfTick.
  function begin(room, profile, width, height, projection, limit, generation) {
    if (!enabled) return false;
    start = clock();
    const changed = !scope || scope.room !== room || scope.profile !== profile ||
      scope.width !== width || scope.height !== height || scope.projection !== projection ||
      scope.limit !== limit || scope.generation !== generation;
    if (changed) {
      dropQueries(ext ? 'pending' : status);
      scope = {room,profile,width,height,projection,limit,generation};
      next = count = 0;
    }
    row = rows[next];
    row.serial = ++serial;
    row.gpuMs = NaN;
    row.disjoint = false;
    return changed;
  }
  function sceneStart() { scene = clock(); }
  function startQuery() {
    if (!ext || pending.length >= PERF_HUD_GPU_MAX_QUERIES) return;
    let q;
    try {
      q = gl.createQuery();
      if (!q) throw new Error();
      gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
      active = q;
    } catch {
      if (q) remove(q);
      dropQueries('unavailable');
    }
  }
  function submitStart() {
    poll();
    startQuery();
    submit = clock();
  }
  // renderer.info.reset() выполняется в движке ровно перед началом отправки.
  function afterDeck(render, hasDeck) {
    row.cpuDeckMs = hasDeck ? clock()-submit : 0;
    row.deckCalls = render.calls;
    row.deckTriangles = render.triangles;
  }
  function composerStart(render) {
    calls = render.calls;
    triangles = render.triangles;
    // Разовая подготовка шейдеров между проходами не относится к composer.
    row.otherSubmitCalls = calls-row.deckCalls;
    row.otherSubmitTriangles = triangles-row.deckTriangles;
    composer = clock();
  }
  function submitEnd(render) {
    renderEnd = clock();
    row.composerCalls = render.calls - calls;
    row.composerTriangles = render.triangles - triangles;
    if (!active) return;
    try {
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      pending.push({q:active,row,serial:row.serial});
      active = null;
    } catch {
      remove(active);
      active = null;
      dropQueries('unavailable');
    }
  }
  function finish(ms) {
    if (!enabled || !row || !(ms > 0 && Number.isFinite(ms))) return;
    const end = clock();
    row.ms = ms;
    row.cpuUpdateMs = scene-start;
    row.cpuSceneMs = submit-scene;
    row.cpuSubmitMs = renderEnd-submit;
    row.cpuTailMs = end-renderEnd;
    row.cpuTotalMs = end-start;
    row.cpuComposerMs = renderEnd-composer;
    row.cpuOtherSubmitMs = Math.max(0,row.cpuSubmitMs-row.cpuDeckMs-row.cpuComposerMs);
    next = (next+1) % rows.length;
    count = Math.min(count+1,rows.length);
    row = null;
  }
  function report(n = count) {
    if (!enabled || !scope) return null;
    const frames = Math.min(n,count);
    const times = [];
    const out = {room:scope.room,profile:scope.profile,width:scope.width,height:scope.height,
      projection:scope.projection,limit:scope.limit,frames,lowSamples:count,
      frameMaxMs:0,longFrames:0,deckDrawFrames:0,gpuSamples:0,gpuDisjoints:0,
      deckGpuMs:null,composerGpuMs:null};
    for (const key of MEANS) out[key] = 0;
    let elapsed = 0, gpu = 0;
    for (let i=0;i<count;i++) {
      const r = rows[(next+rows.length-1-i)%rows.length];
      times.push(r.ms);
      if (i >= frames) continue;
      elapsed += r.ms;
      if (r.ms > PERF_HUD_LONG_MS) out.longFrames++;
      out.frameMaxMs = Math.max(r.ms,out.frameMaxMs);
      if (r.deckCalls > 0) out.deckDrawFrames++;
      if (r.disjoint) out.gpuDisjoints++;
      if (Number.isFinite(r.gpuMs)) { gpu += r.gpuMs; out.gpuSamples++; }
      for (const key of MEANS) out[key] += r[key];
    }
    for (const key of MEANS) out[key] = frames ? out[key]/frames : NaN;
    out.cpuMs = out.cpuSubmitMs; // прежняя семантика
    out.fps = elapsed ? 1000*frames/elapsed : NaN;
    out.frameMs = frames ? elapsed/frames : NaN;
    out.fps1Low = low1FpsFromSamples(times);
    out.gpuMs = out.gpuSamples ? gpu/out.gpuSamples : NaN;
    out.gpuStatus = out.gpuSamples ? 'ok' : status === 'ok' ? 'pending' : status;
    return out;
  }
  // Explicit readout only: no extra per-frame sampling, clocks or GPU queries.
  // The incoming interval precedes this submitted frame; its CPU timings are
  // measured during this frame, so an interval spike is not automatically
  // attributable to the CPU/GPU work of the same row.
  function capture(){
    if(!enabled||!scope)return null;
    const finite=value=>Number.isFinite(value)?value:null;
    const frames=[];
    for(let i=0;i<count;i++){
      const r=rows[(next+rows.length-count+i)%rows.length];
      const sample={serial:r.serial,incomingIntervalMs:finite(r.ms),
        gpuMs:finite(r.gpuMs),gpuDisjoint:!!r.disjoint};
      for(const key of MEANS)sample[key]=finite(r[key]);
      sample.drawCalls=finite(r.deckCalls+r.composerCalls+r.otherSubmitCalls);
      sample.triangles=finite(r.deckTriangles+r.composerTriangles+r.otherSubmitTriangles);
      frames.push(Object.freeze(sample));
    }
    return Object.freeze({version:1,capacity:PERF_HUD_MAX_SAMPLES,
      room:scope.room,profile:scope.profile,width:scope.width,height:scope.height,
      projection:scope.projection,fpsLimit:scope.limit,
      gpuStatus:frames.some(f=>f.gpuMs!==null)?'ok':status==='ok'?'pending':status,
      frames:Object.freeze(frames)});
  }
  return { get enabled(){return enabled;}, enable, disable, lost, begin, sceneStart, submitStart,
    afterDeck, composerStart, submitEnd, finish, report, capture };
}

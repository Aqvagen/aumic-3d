import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { renderCapabilities, renderRequest, resolveEffects } from './render-effects.js';
import { surfaceEffects } from './render-surfaces.js';
import { fullscreen, interior, temporal, lens, horizons, denoise } from './render-shaders.js';

function pass(name, fragmentShader, uniforms) {
  const values = {
    tDiffuse:null, sceneDepth:null, invProjection:null, cameraWorld:null, projection:null,
    previousClip:null, pixel:new THREE.Vector2(), ortho:false, validHistory:false, focus:0,
    ...uniforms
  };
  const stage = new ShaderPass({
    name, vertexShader:fullscreen, fragmentShader,
    uniforms:Object.fromEntries(Object.entries(values).map(([k,value])=>[k,{value}]))
  });
  stage.material.depthTest = stage.material.depthWrite = false;
  return stage;
}

function halton(index, base) {
  let sample = 0, scale = 1;
  for (let i=index; i; i=Math.floor(i/base)) {
    scale /= base;
    sample += (i%base) * scale;
  }
  return sample;
}

// Leave the physical scene target (especially its depth attachment) with the
// composer. Bloom and grade consume output, AO still samples the scene depth.
export function createRenderEffects(renderer, config, scatter) {
  const caps = renderCapabilities(renderer);
  const surfaces = surfaceEffects();
  const stages = new Map(), targets = new Map();
  const previousClip = new THREE.Matrix4(), previousView = new THREE.Matrix4();
  const saved = new THREE.Matrix4(), inverse = new THREE.Matrix4();
  const lastPosition = new THREE.Vector3(), lastRotation = new THREE.Quaternion();
  let active, output, lastCamera, lastRoom, lastField, lastBattle, lastTime, lastScale;
  let width, height, index = 0, valid = false;
  function invalidate() {
    lastCamera = null;
    index = 0;
    valid = false;
  }
  function reset() {
    invalidate();
    output = lastRoom = lastField = lastBattle = null;
    for (const target of targets.values()) target.dispose();
    for (const stage of stages.values()) stage.dispose();
    targets.clear();
    stages.clear();
    surfaces.reset();
  }
  function configure(request) {
    const next = resolveEffects(config, request, caps);
    if (active && JSON.stringify(active.levels) !== JSON.stringify(next.levels)) reset();
    active = next;
    return active;
  }
  function profile(name, overrides) {
    const request = renderRequest(config);
    if (name && !new URLSearchParams(globalThis.location?.search).has('renderFX')) request.preset = name;
    return configure({...request,...overrides});
  }
  profile();

  function target(name) {
    if (!targets.has(name)) {
      const rt = new THREE.WebGLRenderTarget(width,height,{ type:THREE.HalfFloatType, depthBuffer:false });
      rt.texture.name = 'R7.'+name;
      targets.set(name,rt);
    }
    const rt = targets.get(name);
    rt.setSize(width,height);
    return rt;
  }
  function run(stage, dest, sceneTarget, camera, focus) {
    const u = stage.uniforms;
    u.sceneDepth.value = sceneTarget.depthTexture;
    u.invProjection.value = camera.projectionMatrixInverse;
    u.projection.value = camera.projectionMatrix;
    u.cameraWorld.value = camera.matrixWorld;
    u.previousClip.value = previousClip;
    u.validHistory.value = valid;
    u.pixel.value.set(1/width,1/height);
    u.ortho.value = !!camera.isOrthographicCamera;
    u.focus.value = focus;
    stage.render(renderer,dest,output);
    output = dest;
  }
  function transfer(camera,source,focus) {
    const {gtao,ssgi,taa}=active.values;
    if (!(gtao || ssgi)) return null;
    if (!stages.has('horizons')) {
      stages.set('horizons',pass('R7Horizons',horizons,{
        radii:new THREE.Vector4(),slices:0,marchSteps:0,rotation:0
      }));
      stages.set('denoise',pass('R7Bilateral',denoise,{}));
    }
    const stage=stages.get('horizons'), u=stage.uniforms;
    u.radii.value.set(gtao.radiusM||0,gtao.strength||0,ssgi.radiusM||0,ssgi.gain||0);
    u.slices.value=Math.max(gtao.slices||0,ssgi.slices||0);
    u.marchSteps.value=Math.max(gtao.steps||0,ssgi.steps||0);
    u.rotation.value=taa && !gtao ? halton(index%taa.samples+1,3) : 0;
    run(stage,target('horizons'),source,camera,focus);
    const light=target('transport');
    run(stages.get('denoise'),light,source,camera,focus);
    output=source;
    return light.texture;
  }
  function roomPass(field, mask, camera, source, focus) {
    const {ssr,volumetrics,roughSSR} = active.values;
    const transport=transfer(camera,source,focus);
    if (!transport && !(field && ((mask && ssr) || volumetrics))) return;
    if (!stages.has('room')) {
      const lamps = () => Array.from({length:5},()=>new THREE.Vector4());
      stages.set('room', pass('R7Interior',interior,{
        reflectionSteps:0, refineSteps:0, volumeSteps:0, lampCount:0,
        coneTaps:0,coneSpread:0,transport:null,hasTransport:false,applyContact:false,
        reflection:new THREE.Vector3(), fog:new THREE.Vector4(), haze:new THREE.Color(),
        lampCenter:lamps(), emitter:lamps(), lampColor:Array.from({length:5},()=>new THREE.Color())
      }));
    }
    const stage = stages.get('room'), u = stage.uniforms;
    const r = config.reflection, air = config.volume;
    u.transport.value=transport;
    u.hasTransport.value=!!transport;
    u.applyContact.value=!field;
    u.coneTaps.value=roughSSR.taps||0;
    u.coneSpread.value=roughSSR.spread||0;
    u.reflectionSteps.value = field && mask && ssr ? ssr.steps : 0;
    u.refineSteps.value = ssr.refine || 0;
    u.reflection.value.set(r.rangeM,r.thicknessM,r.blend);
    u.volumeSteps.value = field && volumetrics ? volumetrics.steps : 0;
    if (field) {
      u.haze.value.set(field.grade.hazeColor);
      u.fog.value.set(air.rangeM,field.grade.hazeDensity,air.scatter*scatter*field.grade.scatterGain,0);
    }
    u.lampCount.value = 0;
    for (const lamp of field?.volumes || []) {
      if (!lamp.emitter || u.lampCount.value >= 5) continue;
      const i = u.lampCount.value++;
      u.lampCenter.value[i].copy(lamp.center);
      u.lampColor.value[i].copy(lamp.color);
      u.emitter.value[i].copy(lamp.emitter);
    }
    run(stage,target('room'),source,camera,focus);
  }
  function resolveFrame(camera, source, focus, battle) {
    const {taa,dof,motionBlur,aberration} = active.values;
    if (taa) {
      if (!stages.has('taa')) stages.set('taa',pass('R7Temporal',temporal,{
        retention:0, history:null, previousView:null
      }));
      const stage = stages.get('taa');
      stage.uniforms.retention.value = taa.history;
      stage.uniforms.previousView.value = previousView;
      stage.uniforms.history.value = valid ? target('taa'+(1-index%2)).texture : null;
      run(stage,target('taa'+(index%2)),source,camera,focus);
    }
    if (!battle && (dof || motionBlur || aberration)) {
      if (!stages.has('lens')) stages.set('lens',pass('R7Lens',lens,{
        optics:new THREE.Vector4(), shutter:new THREE.Vector3(), diskTaps:0, motionTaps:0
      }));
      const stage = stages.get('lens'), u = stage.uniforms, l = config.lens;
      u.optics.value.set(dof.radius || 0,l.focusBandM,l.falloffM,aberration);
      u.shutter.value.set(motionBlur.shutter || 0,l.motionLimitPx,0);
      u.diskTaps.value = dof.taps || 0;
      u.motionTaps.value = motionBlur.taps || 0;
      run(stage,target('lens'),source,camera,focus);
    }
  }

  function render(draw, source, camera, scene, deck, focusPoint, room, battle) {
    const fx = active.values, now = performance.now();
    output = source;
    surfaces.update(scene,fx,now);
    const field = deck?.field, mask = deck?.ssrMask;
    if (!(fx.taa || fx.motionBlur || fx.dof || fx.aberration || fx.ssr || fx.volumetrics || fx.ssgi || fx.gtao)) {
      draw();
      return;
    }
    const scale = camera.projectionMatrix.elements[5];
    valid = lastCamera === camera && lastRoom === room && lastField === field && lastBattle === battle &&
      now-lastTime < 350 && width === source.width && height === source.height &&
      Math.abs(scale/lastScale-1) < .08 && lastPosition.distanceToSquared(camera.position) < 4 &&
      Math.abs(lastRotation.dot(camera.quaternion)) > .98;
    if (!valid) index = 0;
    width = source.width;
    height = source.height;
    if (fx.taa) {
      saved.copy(camera.projectionMatrix);
      inverse.copy(camera.projectionMatrixInverse);
      const step = index%fx.taa.samples + 1;
      const e = camera.projectionMatrix.elements;
      const ortho = camera.isOrthographicCamera;
      const sign = ortho ? 1 : -1;
      e[ortho ? 12 : 8] += sign*(halton(step,2)-.5)*2/width;
      e[ortho ? 13 : 9] += sign*(halton(step,3)-.5)*2/height;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    if (mask) mask.value = !!(field && fx.ssr);
    if (deck?.roughMask) deck.roughMask.value = !!(field && fx.roughSSR);
    try {
      draw();
    } finally {
      if (mask) mask.value = false;
      if (deck?.roughMask) deck.roughMask.value = false;
      if (fx.taa) {
        camera.projectionMatrix.copy(saved);
        camera.projectionMatrixInverse.copy(inverse);
      }
    }
    const focus = camera.position.distanceTo(focusPoint);
    roomPass(field,mask,camera,source,focus);
    resolveFrame(camera,source,focus,battle);
    previousClip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    previousView.copy(camera.matrixWorldInverse);
    lastPosition.copy(camera.position);
    lastRotation.copy(camera.quaternion);
    lastTime = now;
    lastScale = scale;
    lastCamera = camera;
    lastRoom = room;
    lastBattle = battle;
    lastField = field;
    ++index;
  }
  function prepareMaterials(root) {
    if (active.values.pcss || active.values.surfaceDetail) surfaces.update(root,active.values,performance.now(),true);
  }
  return {render, profile, prepareMaterials, invalidate, dispose:reset, get output(){return output;}, get state(){return active;},
    get contact(){return active.values.gtao ? targets.get('transport')?.texture : null;}};
}

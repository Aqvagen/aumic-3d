import * as THREE from 'three';
import { softShadows, layeredMetal } from './render-lighting.js';

// r160 StandardMaterial. Only the prop painters with a registered height
// channel opt in. Use screen derivatives as a local inverse UV Jacobian,
// so the relief depth remains in metres on scaled and mirrored instances.
export function reliefShader(source, layers) {
  const march = /* glsl */`
    vec3 dx = -dFdx(vViewPosition), dy = -dFdy(vViewPosition);
    vec2 du = dFdx(vBumpMapUv), dv = dFdy(vBumpMapUv);
    vec3 n = normalize(cross(dx,dy));
    vec3 eye = isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition);
    float incidence = max(dot(n, eye), 0.);
    vec3 shift = (n - eye / max(incidence, .24)) * bumpScale;
    float area = max(dot(n,cross(dx,dy)), 1e-12);
    vec2 travel = (du * dot(shift, cross(dy,n)) + dv * dot(shift, cross(n,dx))) / area;
    travel *= smoothstep(.12,.34,incidence) * min(1., .055/max(length(travel),1e-6));
    float low = 0., high = 1.;
    for(int i=1; i<=${layers}; ++i) {
      float d = float(i)/float(${layers});
      float h = textureGrad(bumpMap, vBumpMapUv + d*travel, du,dv).r;
      if(d >= 1.-h) { high=d; break; }
      low=d;
    }
    for(int i=0; i<4; ++i) {
      float d = .5*(low+high);
      if(d >= 1.-textureGrad(bumpMap,vBumpMapUv+d*travel,du,dv).r) high=d;
      else low=d;
    }
    reliefOffset = travel * (.5*(low+high));
    ${THREE.ShaderChunk.map_fragment.replaceAll('vMapUv','(vMapUv + reliefOffset)')}
  `;
  return source.replace('#include <bumpmap_pars_fragment>', 'vec2 reliefOffset;\n' +
    THREE.ShaderChunk.bumpmap_pars_fragment.replaceAll('vBumpMapUv', '(vBumpMapUv + reliefOffset)'))
    .replace('#include <map_fragment>', '{\n' + march + '\n}')
    .replace('#include <roughnessmap_fragment>', THREE.ShaderChunk.roughnessmap_fragment
      .replaceAll('vRoughnessMapUv', '(vRoughnessMapUv + reliefOffset)'));
}

const slots = ['map','bumpMap','normalMap','roughnessMap','metalnessMap','aoMap','emissiveMap'];
export function surfaceEffects() {
  const originals = new Map();
  let nextScan = 0;
  function forget(event) {
    // A cached deck material can be disposed and reused on room re-entry.
    const asset=event.target, previous=originals.get(asset);
    if (previous) {
      for (const [key,value] of Object.entries(previous)) {
        if (key==='customProgramCacheKey' && !asset[key].r7Override) continue;
        if (key==='onBeforeCompile' && !asset[key].r7Override) continue;
        asset[key]=value;
      }
    }
    originals.delete(asset);
    asset.removeEventListener('dispose',forget);
  }
  function remember(asset, properties) {
    originals.set(asset, properties);
    asset.addEventListener('dispose', forget);
  }
  function restore(asset) {
    forget({target:asset});
    asset.needsUpdate = true;
  }
  function reset() {
    for (const asset of originals.keys()) restore(asset);
    nextScan = 0;
  }
  function update(scene, {anisotropy, pom, pcss, surfaceDetail}, now, subtree=false) {
    if (!(anisotropy || pom || pcss || surfaceDetail) || (!subtree && now < nextScan)) return;
    // Late GLB/party arrivals can change materials without changing rooms.
    if (!subtree) nextScan = now + 450;
    const live = new Set();
    function visit(m) {
      if (!m || live.has(m)) return;
      live.add(m);
      if (anisotropy) for (const name of slots) {
        const t = m[name];
        if (!t?.isTexture || t.isRenderTargetTexture || t.isVideoTexture || t.isDataTexture) continue;
        live.add(t);
        if (t.anisotropy >= anisotropy || t.magFilter !== THREE.LinearFilter ||
          ![THREE.LinearMipmapLinearFilter, THREE.NearestMipmapLinearFilter].includes(t.minFilter)) continue;
        remember(t, {anisotropy:t.anisotropy});
        t.anisotropy = anisotropy;
        t.needsUpdate = true;
      }
      if (!m.isMeshStandardMaterial || originals.has(m)) return;
      const relief = pom && m.userData?.relief && m.map && m.bumpMap && !m.normalMap && m.bumpScale;
      const layers = surfaceDetail && !m.isMeshPhysicalMaterial && m.roughnessMap && m.userData?.r7Metal;
      if (!(relief || layers || pcss)) return;
      const {onBeforeCompile, customProgramCacheKey} = m;
      const key = customProgramCacheKey.call(m);
      const suffix = JSON.stringify([relief ? pom : 0, layers ? surfaceDetail : 0, pcss]);
      remember(m, {onBeforeCompile, customProgramCacheKey});
      m.customProgramCacheKey = () => (customProgramCacheKey===THREE.Material.prototype.customProgramCacheKey
        ? key : customProgramCacheKey.call(m)) + ':r7:' + suffix;
      m.onBeforeCompile = function(shader, renderer) {
        onBeforeCompile.call(this, shader, renderer);
        if (relief) shader.fragmentShader = reliefShader(shader.fragmentShader, pom);
        if (layers) shader.fragmentShader = layeredMetal(shader.fragmentShader, surfaceDetail);
        if (pcss) {
          shader.uniforms.r7PCSSCounts={value:new Int32Array([pcss.search,pcss.filter])};
          shader.fragmentShader = softShadows(shader.fragmentShader, pcss);
        }
      };
      m.customProgramCacheKey.r7Override = m.onBeforeCompile.r7Override = true;
      m.needsUpdate = true;
    }
    scene.traverse(o => Array.isArray(o.material) ? o.material.forEach(visit) : visit(o.material));
    if (!subtree) for (const asset of originals.keys()) if (!live.has(asset)) restore(asset);
  }
  return {update, reset};
}

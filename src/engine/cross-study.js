import * as THREE from 'three';

// One location, one baseline, independent toggles. No settings or world writes.
export function createCrossStudy(cfg, scene, renderer, search=globalThis.location?.search) {
  const modes = new Set(new URLSearchParams(search).get('crossStudy')?.split(','));
  const lamps = [], changed = [], finishes = [];
  let owner=null, light=false, probes=null, retired=false;
  if(cfg && modes.has('light') && modes.has('gi')) {
    const [w,h,d]=cfg.gi.grid;
    fetch(new URL('../../assets/data/cross-bounce.bin',import.meta.url)).then(response=>{
      if(!response.ok) throw Error('HTTP '+response.status);
      return response.arrayBuffer();
    }).then(buffer=>{
      if(retired) return;
      if(buffer.byteLength!==w*h*d*6*4) throw Error('Unexpected probe volume');
      probes=new THREE.DataTexture(new Uint8Array(buffer),w,h*d*6);
      probes.minFilter=probes.magFilter=THREE.LinearFilter;
      probes.needsUpdate=true;
    }).catch(error=>console.warn('[registration GI]',error));
  }
  function restore() {
    for(const [mat,compile,key] of finishes) {
      mat.onBeforeCompile=compile;
      mat.customProgramCacheKey=key;
      mat.needsUpdate=true;
    }
    finishes.length=0;
    for (const [fixture,intensity] of changed) fixture.intensity=intensity;
    for (const lamp of lamps) {
      scene.remove(lamp,lamp.target);
      lamp.shadow.dispose();
    }
    if(lamps.length) renderer.shadowMap.needsUpdate=true;
    lamps.length=changed.length=0;
    owner=null;
    light=false;
  }
  function sync(profile,room,deck) {
    const enabled=cfg && profile==='ultra' && room===cfg.room && deck;
    if(owner && owner!==enabled) restore();
    if(!enabled || owner || !(modes.has('light') || modes.has('materials') || modes.has('ssaa'))) return;
    owner=enabled;
    if(modes.has('materials')) scene.traverse(node=>{
      const parent=node.parent?.name;
      const tray=node.name==='arrival-reader' && parent==='barrier:arrival_registration';
      const panel=node.name==='wall-profiles' && ['wall:registry_west','wall:registry_east'].includes(parent);
      const frame=node.name==='arrival-frame' && parent==='arrival-opening-registry_west';
      const mat=node.material;
      if(!(tray||panel||frame) || !mat?.isMeshStandardMaterial || !mat.roughnessMap) return;
      const compile=mat.onBeforeCompile, key=mat.customProgramCacheKey, base=key.call(mat);
      finishes.push([mat,compile,key]);
      mat.customProgramCacheKey=()=>base+':reg-finish:'+tray;
      mat.onBeforeCompile=function(shader,gl){
        compile.call(this,shader,gl);
        shader.fragmentShader=registrationFinish(shader.fragmentShader,tray);
      };
      mat.needsUpdate=true;
    });
    if(!modes.has('light')) return;
    light=true;
    for(const [id,scale] of Object.entries(cfg.fixtureScale)) {
      const lamp=scene.getObjectByName('lighting3:warm:'+id);
      if(!lamp) continue;
      changed.push([lamp,lamp.intensity]);
      lamp.intensity*=scale;
    }
    for(const spec of cfg.pools) {
      const lamp=new THREE.SpotLight(spec.color,spec.power,spec.reach,spec.angle,spec.soft,2);
      lamp.name='registration:'+spec.id;
      lamp.position.fromArray(spec.from);
      lamp.target.position.fromArray(spec.to);
      lamp.shadow.camera.near=.08;
      if(spec.shadow) lamp.shadow.mapSize.setScalar(Math.min(spec.shadow,renderer.capabilities.maxTextureSize));
      lamp.shadow.bias=cfg.shadowBias;
      lamp.shadow.normalBias=cfg.normalBias;
      // The scanned deck uses 15 fragment samplers including its two existing
      // shadow maps. Only the grazing projector needs a new depth map.
      lamp.castShadow=spec.shadow>0;
      lamps.push(lamp);
      scene.add(lamp,lamp.target);
    }
    renderer.shadowMap.needsUpdate=true;
  }
  function dispose(){
    restore();
    retired=true;
    probes?.dispose();
    probes=null;
  }
  return {sync,dispose,get light(){return light;},get counts(){return [lamps.length,changed.length];},
    get materials(){return finishes.length;},
    get scale(){return owner && modes.has('ssaa') ? cfg.supersample : 1;},
    get probes(){return light ? probes : null;}};
}

// The existing bay geometry supplies die-cut bevel classes. The separate
// tray has no stock attribute, so classify its horizontal contact plates
// and enamel insert from the authored part boundaries and vertex paint.
function registrationFinish(source,tray) {
  const code=/* glsl */`
    vec3 regP=cameraPosition-vViewPosition*mat3(viewMatrix);
    vec3 regN=abs(nonPerturbedNormal*mat3(viewMatrix));
    vec2 regUV=vec2(regP.x+regP.z*.36,regP.y+regP.z*.75);
    float brush=texture2D(roughnessMap,regUV*vec2(.42,3.4)).g;
    float stain=texture2D(roughnessMap,regUV*.46+vec2(.31,.13)).g;
    float sweep=smoothstep(.13,.43,stain*.65+brush*.35);
    float blue=smoothstep(.01,.14,vColor.b-vColor.r);
    float brass=smoothstep(.036,.20,vColor.r-vColor.b);
    float coat=${tray?'blue':'(1.-smoothstep(.16,.44,vStock.y)) * (1.-smoothstep(.66,.75,vStock.x))'};
    float lip=${tray?'smoothstep(.55,.95,regN.y)*smoothstep(1.07,1.09,regP.y)':'smoothstep(.78,.86,vStock.y)'};
    float passZone=1.-smoothstep(.27,.58,abs(regP.x+.155));
    float rub=lip*passZone*(1.-smoothstep(.02,.11,abs(regP.y-1.11)));
    vec3 enamel=mix(vec3(.084,.11,.121),vec3(.054,.174,.205),blue);
    float dirt=1.-smoothstep(.09,.54,regP.y);
    diffuseColor.rgb=mix(diffuseColor.rgb,enamel*(.75+.44*sweep),coat*.68);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.435,.43)*(.79+.3*sweep),lip*.47);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.58,.275,.083),brass*.56);
    diffuseColor.rgb*=1.-dirt*.34;
    metalnessFactor=mix(metalnessFactor,.12,coat);
    metalnessFactor=mix(metalnessFactor,.83,max(lip,brass));
    roughnessFactor=mix(roughnessFactor,.50+.14*(sweep-.5),coat);
    roughnessFactor=mix(roughnessFactor,.31+.16*(sweep-.5),max(lip,brass));
    roughnessFactor=clamp(roughnessFactor+.09*dirt-.085*rub,.19,.87);
    // Satin contact plates diffuse the reader light across the brushed metal.
    ${tray?'roughnessFactor=max(roughnessFactor,lip*(.44+.09*(sweep-.5)-.03*rub));':''}
    #include <lights_physical_fragment>
    material.clearcoat=.38*coat+.18*rub;
    material.clearcoatRoughness=clamp(.24+.12*sweep+geometryRoughness,.2,.8);
  `;
  return '#define USE_CLEARCOAT\n'+source.replace('#include <lights_physical_fragment>',code);
}

// Six irradiance lobes packed vertically. Hardware filtering inside a slice,
// explicit Z interpolation across slices, quadratic RGB encoding.
export const probeShader = /* glsl */`
  uniform sampler2D crossBounce;
  uniform vec3 probeOrigin, probeExtent, probeGrid;
  uniform float probeGain;
  vec3 lobe(vec3 q,float face) {
    vec2 scale=vec2(probeGrid.x,6.*probeGrid.z*probeGrid.y);
    vec2 uv=(q.xy+.5+vec2(0.,(floor(q.z)+face*probeGrid.z)*probeGrid.y))/scale;
    vec3 a=texture2D(crossBounce,uv).rgb;
    vec3 b=texture2D(crossBounce,uv+vec2(0.,probeGrid.y/scale.y)).rgb;
    return mix(a*a,b*b,fract(q.z));
  }
  vec3 bounceAt(vec3 p,vec3 n){
    vec3 t=(p+n*.105-probeOrigin)/probeExtent;
    vec3 edge=min(t,1.-t)*probeExtent;
    float fade=smoothstep(0.,.48,min(edge.x,edge.z))*smoothstep(-.02,.08,edge.y);
    vec3 q=clamp(t,0.,1.)*(probeGrid-1.);
    vec3 w=n*n;
    return probeGain*fade*(w.x*lobe(q,n.x>0.?0.:1.)+
      w.y*lobe(q,n.y>0.?2.:3.)+w.z*lobe(q,n.z>0.?4.:5.));
  }
`;

import { ShaderChunk } from 'three';

// Three r160 packs depth into RGBA for PCF/PCFSoft. The light matrices
// already include clip-to-texture bias. Keep point shadows and VSM native.
export function softShadows(source, quality) {
  const pcss = /* glsl */`
#if defined(USE_SHADOWMAP) && !defined(SHADOWMAP_TYPE_VSM)
  uniform ivec2 r7PCSSCounts;
  #if NUM_DIR_LIGHT_SHADOWS > 0
    uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
  #endif
  #if NUM_SPOT_LIGHT_SHADOWS > 0
    uniform mat4 spotLightMatrix[ NUM_SPOT_LIGHT_COORDS ];
  #endif

  // Perspective: z = A + B / w. Orthographic: row Z scales metres.
  float r7ShadowDistance(float z, vec3 conversion) {
    if(conversion.z > 0.) return z / conversion.z;
    return conversion.y/min(-1e-7,z-conversion.x);
  }
  vec2 r7Disk(int i, int count, float phase) {
    float t = float(i)+.5;
    float phi = t*2.39996323 + phase;
    return vec2(cos(phi),sin(phi))*sqrt(t/float(count));
  }
  float r7PCSS(sampler2D depths, vec2 size, float bias, float nativeRadius, vec4 coord, mat4 lightSpace) {
    if(coord.w<=0.) return 1.;
    vec3 uvz=coord.xyz/coord.w;
    if(any(lessThan(uvz,vec3(0.))) || any(greaterThan(uvz,vec3(1.)))) return 1.;
    vec3 zRow=vec3(lightSpace[0].z,lightSpace[1].z,lightSpace[2].z);
    vec3 wRow=vec3(lightSpace[0].w,lightSpace[1].w,lightSpace[2].w);
    vec3 xRow=vec3(lightSpace[0].x,lightSpace[1].x,lightSpace[2].x)-.5*wRow;
    float a=dot(zRow,wRow);
    bool spot=dot(wRow,wRow)>.5;
    vec3 conversion=vec3(a,lightSpace[3].z-a*lightSpace[3].w,spot?0.:max(length(zRow),1e-6));
    float receiver=r7ShadowDistance(uvz.z,conversion);
    float footprint=length(xRow)*size.x/max(coord.w,.01);
    float angle=${quality.angularRadius.toFixed(5)};
    float search=clamp(angle*footprint*min(receiver,2.5),2.,18.);
    vec2 texel=1./size;
    float phase=6.283185*fract(52.982*fract(dot(floor(uvz.xy*size),vec2(.06711,.00584))));
    float sum=0., blockers=0.;
    for(int i=0;i<r7PCSSCounts.x;++i) {
      vec2 offset=r7Disk(i,r7PCSSCounts.x,phase)*search;
      float z=unpackRGBAToDepth(texture2D(depths,uvz.xy+offset*texel));
      if(z<uvz.z+bias) {
        float occluder=r7ShadowDistance(z,conversion);
        float separation=receiver-occluder;
        // Reject coplanar samples on the sloping receiver.
        float valid=smoothstep(.12,.7,separation*footprint/max(1.,length(offset)));
        sum+=occluder*valid;
        blockers+=valid;
      }
    }
    float mean=blockers>0.?sum/blockers:receiver;
    float penumbra=angle*max(0.,receiver-mean)*footprint;
    if(spot) penumbra*=receiver/max(mean,.12);
    float radius=clamp(penumbra,.94*max(nativeRadius,1.),22.);
    float lit=0.;
    for(int i=0;i<r7PCSSCounts.y;++i) {
      vec2 offset=r7Disk(i,r7PCSSCounts.y,phase+1.25)*radius;
      lit+=texture2DCompare(depths,uvz.xy+offset*texel,uvz.z+bias*(1.+.20*length(offset)));
    }
    return lit/float(r7PCSSCounts.y);
  }
#endif
`;
  const lights = ShaderChunk.lights_fragment_begin.replace(
    /getShadow\( (spot|directional)ShadowMap\[ i \], [^;\n]*?Coord\[ i \] \)/g,
    (original, kind) => original.replace('getShadow(', 'r7PCSS(').slice(0,-2) +
      ', ' + (kind === 'spot' ? 'spotLightMatrix' : 'directionalShadowMatrix') + '[ i ] )'
  );
  return source.replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n'+pcss)
    .replace('#include <lights_fragment_begin>', lights);
}

// Build a second, dielectric layer only on authored architectural metal.
// The material's own data controls wear and pooled finish. Sample two
// footprints of the same map; high frequencies fade with the pixel footprint.
export function layeredMetal(source, detail) {
  const layers = /* glsl */`
    #if defined(USE_ROUGHNESSMAP)
      vec3 r7WP=cameraPosition-vViewPosition*mat3(viewMatrix);
      vec3 r7WN=abs(nonPerturbedNormal*mat3(viewMatrix));
      vec2 r7Plane=r7WN.y>.69 ? r7WP.xz : vec2(r7WP.x+r7WP.z,r7WP.y);
      vec2 r7Uv=r7Plane*vec2(.72,2.6);
      float r7Fine=texture2D(roughnessMap,r7Uv).g;
      float r7Broad=texture2D(roughnessMap,r7Plane*.37).g;
      float r7Tooth=(r7Fine-r7Broad)*${detail.grain.toFixed(4)};
      float r7Metal=smoothstep(.06,.56,metalnessFactor);
      float r7Cover=${detail.coating.toFixed(4)}*(1.-smoothstep(.16,.68,roughnessFactor))*
        (.52+.48*r7WN.y)*(.66+.34*r7Metal);
      float r7Rough=clamp(roughnessFactor+.23*r7Tooth+.065*(r7Broad-.5),.115,.95);
      // Filter sub-pixel normals before the physical lighting calculation.
      vec3 r7Dx=dFdx(normal), r7Dy=dFdy(normal);
      float r7Variance=min(.09,.36*(dot(r7Dx,r7Dx)+dot(r7Dy,r7Dy)));
      roughnessFactor=sqrt(mix(r7Rough*r7Rough,.023,r7Cover*.47)+r7Variance);
      diffuseColor.rgb*=1.-r7Cover*.19-.08*r7Tooth;
      vec2 r7Slope=vec2(dFdx(r7Tooth),dFdy(r7Tooth));
      vec3 r7Relief=vec3(r7Slope,0.);
      normal=normalize(normal-.18*(r7Relief-normal*dot(r7Relief,normal)));
    #endif
    #include <lights_physical_fragment>
    #if defined(USE_ROUGHNESSMAP)
      // Drive Three's second GGX lobe and its Fresnel attenuation per fragment.
      material.clearcoat=r7Cover;
      material.clearcoatRoughness=clamp(.12+.38*r7Rough+.08*r7Tooth+geometryRoughness,.11,.65);
    #endif
  `;
  return '#define USE_CLEARCOAT\n' + source.replace('#include <lights_physical_fragment>',layers);
}

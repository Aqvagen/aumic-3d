// All colour inputs here are scene-linear HDR. The existing grade owns
// exposure, grain, display transfer and tone mapping.
export const fullscreen = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

const common = /* glsl */`
varying vec2 vUv;
uniform highp sampler2D tDiffuse, sceneDepth;
uniform mat4 invProjection, cameraWorld, projection, previousClip;
uniform vec2 pixel;
uniform bool ortho, validHistory;
uniform float focus;
vec3 unprojectAt(vec2 uv, float z) {
  vec4 p = invProjection * vec4(vec3(uv,z)*2.-1.,1.);
  return p.xyz / p.w;
}
float depthAt(vec2 uv) {
  float d = texture2D(sceneDepth,uv).r * 2. - 1.;
  return -(invProjection[2].z*d+invProjection[3].z)/(invProjection[2].w*d+invProjection[3].w);
}
bool outside(vec2 uv) { return any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.))); }
vec2 previousUV(vec3 view) {
  vec4 clip = previousClip * cameraWorld * vec4(view,1.);
  return clip.w > 0. ? .5+.5*clip.xy/clip.w : vec2(-1.);
}
`;

// Cosine-weighted visibility integral over both sides of each view slice.
// Incoming RGB comes only from the newly occluded angular intervals, so a
// farther sample behind the same horizon cannot contribute a second time.
export const horizons = common + /* glsl */`
uniform int slices, marchSteps;
uniform vec4 radii;
uniform float rotation;
vec3 pointAt(vec2 uv) {
  vec2 center=(floor(uv/pixel)+.5)*pixel;
  return unprojectAt(center,texture2D(sceneDepth,center).r);
}
vec3 axisDelta(vec3 p, vec2 axis) {
  vec3 f=pointAt(vUv+axis)-p, b=p-pointAt(vUv-axis);
  return dot(f,f)<dot(b,b)?f:b;
}
float integral(float h, float n) {
  return .25*(cos(n)+2.*h*sin(n)-cos(2.*h-n));
}
void main() {
  float z=texture2D(sceneDepth,vUv).r;
  if(z>=1.) {gl_FragColor=vec4(0.);return;}
  vec3 p=unprojectAt(vUv,z);
  vec3 eye=ortho?vec3(0.,0.,1.):normalize(-p);
  vec3 dx=axisDelta(p,vec2(pixel.x,0.));
  vec3 dy=axisDelta(p,vec2(0.,pixel.y));
  vec3 normal=cross(dx,dy);
  normal=dot(normal,normal)>1e-16?normalize(normal):eye;
  if(dot(normal,eye)<0.) normal=-normal;
  vec2 scale=vec2(projection[0].x,projection[1].y)*.5/(ortho?1.:max(.01,-p.z));
  float rangeM=max(radii.x,radii.z);
  float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))));
  float total=0., blocked=0.;
  vec3 indirect=vec3(0.);
  for(int i=0;i<8;++i) {
    if(i>=slices) break;
    float phi=(float(i)+fract(noise+rotation))*3.14159265/float(slices);
    vec2 axis=vec2(cos(phi),sin(phi));
    vec3 tangent=normalize(vec3(axis,0.)-eye*dot(eye.xy,axis));
    vec2 plane=vec2(max(.0001,dot(eye,normal)),dot(tangent,normal));
    float len=length(plane);
    for(int side=0;side<2;++side) {
      float direction=side==0?1.:-1.;
      float n=atan(plane.y*direction,plane.x);
      float openAngle=1.57079633+n;
      float full=integral(openAngle,n);
      float visibility=full, lightArc=full;
      total+=len*full;
      for(int j=0;j<14;++j) {
        if(j>=marchSteps) break;
        float f=(float(j)+.60+.40*noise)/float(marchSteps);
        vec2 delta=direction*axis*(pixel+scale*rangeM*f*f);
        vec2 uv=vUv+delta;
        if(outside(uv)) break;
        vec3 d=pointAt(uv)-p;
        float dist=length(d);
        if(dist<.0001 || dist>rangeM) continue;
        // A small normal offset excludes coplanar quantization noise.
        d-=normal*.003;
        float h=acos(clamp(dot(normalize(d),eye),-1.,1.));
        if(h>=openAngle) continue;
        float arc=integral(h,n);
        if(radii.x>0.) {
          float fade=smoothstep(.20*radii.x,radii.x,dist);
          visibility=min(visibility,mix(arc,full,fade));
        }
        if(radii.z>0. && arc<lightArc && dist<radii.z) {
          float weight=len*(lightArc-arc)*(1.-smoothstep(.15*radii.z,radii.z,dist));
          vec3 radiance=texture2D(tDiffuse,uv).rgb;
          // Bound single-pixel emitters before the spatial/temporal resolve.
          indirect+=weight*radiance/(1.+.38*max(radiance.r,max(radiance.g,radiance.b)));
          lightArc=arc;
        }
      }
      blocked+=len*max(0.,full-visibility);
    }
  }
  float norm=1./max(total,.001);
  vec3 surface=texture2D(tDiffuse,vUv).rgb;
  vec3 reflectance=clamp(.16+1.15*sqrt(max(surface,vec3(0.))),vec3(.16),vec3(.87));
  gl_FragColor=vec4(indirect*reflectance*(norm*radii.w),clamp(blocked*norm*radii.y,0.,.85));
}
`;

// The edge-aware resolve keeps foreground boots separate from the deck.
export const denoise = common + /* glsl */`
void main() {
  float center=depthAt(vUv);
  vec4 sum=vec4(0.);
  float weight=0.;
  for(int y=-2;y<=2;++y) for(int x=-2;x<=2;++x) {
    vec2 offset=vec2(float(x),float(y));
    vec2 uv=vUv+pixel*offset;
    float dz=abs(depthAt(uv)-center);
    float w=exp(-.31*dot(offset,offset))*(1.-smoothstep(.015,.083,dz));
    sum+=texture2D(tDiffuse,uv)*w;
    weight+=w;
  }
  gl_FragColor=sum/max(weight,.001);
}
`;

export const interior = common + /* glsl */`
uniform int reflectionSteps, refineSteps, volumeSteps, lampCount;
uniform int coneTaps;
uniform float coneSpread;
uniform highp sampler2D transport;
uniform bool hasTransport, applyContact;
uniform vec3 reflection;
uniform vec4 fog;
uniform vec3 haze, lampColor[5];
uniform vec4 lampCenter[5], emitter[5];

vec3 deckReflection(vec3 base, float gloss, float rough, vec3 start, vec3 ray) {
  // Only surfaces that wrote the deck mask may receive SSR. Use the
  // geometric plane normal to avoid unstable derivatives at boot edges.
  vec3 n = vec3(cameraWorld[0].y,cameraWorld[1].y,cameraWorld[2].y);
  vec3 dir = reflect(ray,n);
  vec3 origin = start + n*.016;
  float lo = 0.;
  for (int i=1; i<=88; ++i) {
    if (i>reflectionSteps) break;
    float s = float(i)/float(reflectionSteps);
    float hi = reflection.x*s*(.35+.65*s);
    vec3 test = origin + dir*hi;
    vec4 clip = projection * vec4(test,1.);
    if (clip.w<=0. || abs(clip.z)>clip.w) break;
    vec2 uv = .5+.5*clip.xy/clip.w;
    if (outside(uv)) break;
    if (-test.z < depthAt(uv)) { lo = hi; continue; }
    // First crossing only. Reject depth discontinuities rather than
    // pulling the colour of a foreground object across the deck.
    for (int j=0; j<6; ++j) {
      if (j>=refineSteps) break;
      float mid = (lo+hi)*.5;
      vec3 q = origin + dir*mid;
      vec4 c = projection * vec4(q,1.);
      vec2 sampleUV = .5+.5*c.xy/c.w;
      if (-q.z < depthAt(sampleUV)) lo = mid;
      else { hi = mid; uv = sampleUV; }
    }
    float gap = abs((origin+dir*hi).z + depthAt(uv));
    vec2 edge = min(uv,1.-uv);
    float confidence = smoothstep(.0,.07,min(edge.x,edge.y)) *
      (1.-smoothstep(.015,reflection.y,gap)) * smoothstep(.03,.14,hi) *
      (1.-smoothstep(.68,1.,hi/reflection.x));
    if(coneTaps>0) {
      // Project a rough reflection footprint in metres into the hit plane.
      float metres = coneSpread*rough*rough*hi;
      vec2 radius = clamp(.5*metres*vec2(projection[0].x,projection[1].y)
        /max(.01,ortho?1.:-test.z),pixel*.70,pixel*36.);
      float centerDepth = depthAt(uv);
      vec3 sum=vec3(0.);
      float weight=0.;
      for(int k=0;k<40;++k) {
        if(k>=coneTaps) break;
        float f=(float(k)+.5)/float(coneTaps);
        float a=float(k)*2.39996323;
        vec2 tap=uv+radius*sqrt(f)*vec2(cos(a),sin(a));
        if(outside(tap)) continue;
        float dz=abs(depthAt(tap)-centerDepth);
        float w=(1.-smoothstep(.05,.18+2.*metres,dz))*exp(-2.*f);
        sum+=texture2D(tDiffuse,tap).rgb*w;
        weight+=w;
      }
      float coverage=smoothstep(.04,.33,weight/float(coneTaps));
      float attenuation=1.-.76*smoothstep(.19,.64,rough);
      return mix(base,sum/max(.001,weight),confidence*gloss*reflection.z*coverage*attenuation);
    }
    vec2 blur = pixel * (.65 + hi*(1.-gloss)*1.35);
    vec3 light = texture2D(tDiffuse,uv).rgb*.4;
    for (int k=0;k<6;++k) {
      float a = 1.04719755*float(k);
      vec2 tap = uv + blur*vec2(cos(a),sin(a));
      float w = 1.-smoothstep(.05,.35,abs(depthAt(tap)-depthAt(uv)));
      light += .10 * texture2D(tDiffuse,mix(uv,tap,w)).rgb;
    }
    return mix(base,light,gloss*reflection.z*confidence);
  }
  return base;
}

// Integrate the visible segment of the local medium, from the depth
// surface back towards the eye. Each lamp has a finite cone in room space.
// This models camera occlusion, not light-space volumetric shadow maps.
vec3 airLight(vec3 base, vec3 view, vec3 ray) {
  vec3 p = (cameraWorld*vec4(view,1.)).xyz;
  vec3 axis = mat3(cameraWorld)*ray;
  float path = min(fog.x, max(0.,-view.z)/max(.001,-ray.z));
  float stepM = path / float(volumeSteps);
  float background = max(0., -view.z-focus+1.35);
  float airPath = background * smoothstep(0.,4.5,background) / (1.+background/9.);
  float mask = 1.-smoothstep(.25,1.,max(base.r,max(base.g,base.b)));
  float above = 1.-smoothstep(.015,.38,-p.y);
  float extinction = fog.y * airPath * (.48+.52*mask) * above / max(.01,path);
  float transmit = exp(-extinction*stepM);
  vec3 result = base;
  for(int j=0;j<36;++j) {
    if(j>=volumeSteps) break;
    vec3 point = p-axis*((float(j)+.5)*stepM);
    result = mix(haze,result,transmit);
    for(int i=0;i<5;++i) {
      if(i>=lampCount) break;
      vec3 beam = lampCenter[i].xyz-emitter[i].xyz;
      vec3 forward = beam/max(length(beam),.001);
      vec3 local = point-emitter[i].xyz;
      float t = dot(local,forward);
      float fraction = t/max(.001,emitter[i].w);
      if(fraction<=0. || fraction>=1.12) continue;
      float width = (.22+1.44*fraction)/lampCenter[i].w;
      vec3 radial = local-forward*t;
      float r2 = dot(radial,radial)/(width*width);
      float cone = exp(-2.6*r2)*(1.-smoothstep(.82,1.12,fraction))*smoothstep(.0,.08,fraction);
      float phase = .84-.32*dot(forward,axis);
      float weight = fog.z*cone*phase*mask*above*stepM/(.45+width);
      result += lampColor[i]*weight;
    }
  }
  return result;
}
void main() {
  vec4 scene = texture2D(tDiffuse,vUv);
  float z = texture2D(sceneDepth,vUv).r;
  vec3 col = scene.rgb;
  if(z<1.) {
    vec3 v = unprojectAt(vUv,z);
    vec3 ray = ortho ? vec3(0.,0.,-1.) : normalize(v);
    if(hasTransport) {
      vec4 light=texture2D(transport,vUv);
      if(applyContact) col*=1.-light.a;
      col+=light.rgb;
    }
    if(reflectionSteps>0 && coneTaps>0 && scene.a<0.) {
      float code=clamp(floor(-scene.a+.5)-1.,0.,2047.);
      col=deckReflection(col,mod(code,32.)/46.,floor(code/32.)/63.,v,ray);
    } else if(reflectionSteps>0 && coneTaps==0 && scene.a<.999) {
      col=deckReflection(col,1.-scene.a,0.,v,ray);
    }
    if(volumeSteps>0) col = airLight(col,v,ray);
  }
  gl_FragColor = vec4(col,1.);
}
`;

export const temporal = common + /* glsl */`
uniform highp sampler2D history;
uniform mat4 previousView;
uniform float retention;
void main() {
  vec3 c = texture2D(tDiffuse,vUv).rgb;
  float z = texture2D(sceneDepth,vUv).r;
  vec3 v = unprojectAt(vUv,z);
  vec2 uv = previousUV(v);
  if(validHistory && !outside(uv) && z<1.) {
    vec4 last = texture2D(history,uv);
    float expected = -(previousView*cameraWorld*vec4(v,1.)).z;
    float delta = abs(expected-last.a);
    float valid = 1.-smoothstep(.018,.08+expected*.001,delta);
    vec3 sum=vec3(0.), squares=vec3(0.), lo=c, hi=c;
    for(int j=-1;j<=1;++j) for(int i=-1;i<=1;++i) {
      vec3 t = texture2D(tDiffuse,vUv+vec2(float(i),float(j))*pixel).rgb;
      lo=min(lo,t); hi=max(hi,t); sum+=t; squares+=t*t;
    }
    vec3 mean=sum/9.;
    vec3 extent=1.4*sqrt(max(squares/9.-mean*mean,vec3(0.)));
    vec3 safe=clamp(last.rgb,max(lo,mean-extent),min(hi,mean+extent));
    // Reactive weight for moving silhouettes and flashes with no object velocity.
    float change=length(last.rgb-c)/(.12+length(c)+length(last.rgb));
    float weight=retention*valid*(1.-.84*smoothstep(.14,.65,change));
    c=mix(c,safe,weight);
  }
  gl_FragColor=vec4(c,-v.z);
}
`;

export const lens = common + /* glsl */`
uniform vec4 optics;
uniform vec3 shutter;
uniform int diskTaps, motionTaps;
float coc(float z) { return optics.x*smoothstep(optics.y,optics.y+optics.z,abs(z-focus)); }
void main() {
  float z=depthAt(vUv);
  vec3 col=texture2D(tDiffuse,vUv).rgb;
  float radius=coc(z);
  if(radius>.25) {
    vec3 sum=col;
    float total=1.;
    for(int i=0;i<28;++i) {
      if(i>=diskTaps) break;
      float angle=float(i)*2.39996323;
      float r=radius*sqrt((float(i)+.5)/float(diskTaps));
      vec2 tap=vUv+pixel*vec2(cos(angle),sin(angle))*r;
      float d=depthAt(tap);
      float weight=smoothstep(r-.75,r+.75,coc(d))*(1.-smoothstep(.15,1.4,max(0.,z-d)));
      sum+=texture2D(tDiffuse,tap).rgb*weight;
      total+=weight;
    }
    col=sum/total;
  }
  if(validHistory && motionTaps>0) {
    vec3 v=unprojectAt(vUv,texture2D(sceneDepth,vUv).r);
    vec2 velocity=(previousUV(v)-vUv)/pixel*shutter.x;
    velocity*=min(1.,shutter.y/max(.001,length(velocity)));
    vec3 sum=col;
    float total=1.;
    for(int i=1;i<=11;++i) {
      if(i>motionTaps) break;
      vec2 tap=vUv+pixel*velocity*(float(i)/float(motionTaps));
      float weight=1.-smoothstep(.04,.3,abs(depthAt(tap)-z));
      sum+=texture2D(tDiffuse,tap).rgb*weight;
      total+=weight;
    }
    col=mix(col,sum/total,smoothstep(.25,1.,length(velocity))*(1.-smoothstep(.25,2.,radius)));
  }
  if(optics.w>0.) {
    vec2 edge=2.*vUv-1.;
    vec2 shift=pixel*edge*dot(edge,edge)*optics.w*.5;
    vec3 center=texture2D(tDiffuse,vUv).rgb;
    col.r+=texture2D(tDiffuse,vUv+shift).r-center.r;
    col.b+=texture2D(tDiffuse,vUv-shift).b-center.b;
  }
  gl_FragColor=vec4(max(vec3(0.),col),1.);
}
`;

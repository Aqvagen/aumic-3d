/* One instanced batch per active, visible field. Fire uses cheap crossed cards. */
import * as THREE from 'three';

export const fieldVisualKind=id=>id==='fire'||id==='acid'||id==='electric'?id:'steam';
const styles={
 fire:{height:.22},
 acid:{mode:1,color:'#919643'},
 steam:{mode:2,color:'#d9e2e3',height:1.24},
 smoke:{mode:3,color:'#606a72',height:1.18},
 electric:{mode:1.6,color:'#71b9df'}
};
const blasts={
 grenade_thermal:'#ff852d',grenade_frag:'#ffca77',grenade_flash:'#e8f5ff',
 grenade_paralytic:'#ae85ee',grenade_acid:'#a6e957',grenade_smoke:'#a6b4bc',grenade_emp:'#65c3fc'
};
const vertexShader=`
 #ifdef FIELD_CELL
 attribute vec4 exposed;
 varying vec4 vEdges;
 varying vec3 vLocal,vRay,vSize;
 varying vec2 vOrigin;
 #endif
 varying vec2 vUv;
 varying float vSeed;
 uniform float mode;
 uniform float life;
 void main(){
   vUv=uv;
   vec4 center = modelViewMatrix * instanceMatrix[3];
   vSeed=fract(sin(dot(instanceMatrix[3].xz,vec2(12.9898,78.233)))*43758.5453);
   if(mode>3.5){
     center.xy+=position.xy*instanceMatrix[0].x*(.4+.9*life);
   }else{
     center=modelViewMatrix*instanceMatrix*vec4(position,1.);
     #ifdef FIELD_CELL
     vEdges=exposed;
     vLocal=position+.5;
     vSize=vec3(instanceMatrix[0].x,instanceMatrix[1].y,instanceMatrix[2].z);
     vOrigin=instanceMatrix[3].xz;
     // The overlay is translated to deck height, instances are axis-aligned.
     vRay=(isOrthographic?vec3(0.,0.,-1.):center.xyz)*mat3(modelViewMatrix);
     #endif
   }
   gl_Position=projectionMatrix*center;
 }
`;
const fragmentShader=`
 #ifdef FIELD_CELL
 varying vec4 vEdges;
 varying vec3 vLocal,vRay,vSize;
 varying vec2 vOrigin;
 uniform int samples;
 float boundary(vec2 p){
   vec4 d=vec4(p,1.-p)+1.-vEdges;
   return min(min(d.x,d.y),min(d.z,d.w));
 }
 #endif
 varying vec2 vUv;
 varying float vSeed;
 uniform float clock;
 uniform float mode;
 uniform float life;
 uniform vec3 tint;
 float hash2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 float noise2(vec2 p){
   vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
   return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1,1)),f.x),f.y);
 }
 float fBm(vec2 p){return .57*noise2(p)+.28*noise2(p*2.1+7.)+.15*noise2(p*4.2-3.);}
 void main(){
   vec2 p=vUv; vec2 q=p*2.-1.; float a=0.; vec3 col=tint;
   float seed=vSeed*13.;
   #ifdef FIELD_CELL
   vec2 deck=vOrigin+(vLocal.xz-.5)*vSize.xz;
   if(mode<1.5){
     float n=fBm(deck*3.2+vec2(clock*.09,-clock*.06));
     float edge=boundary(vLocal.xz)-.12*(1.-n);
     float rim=1.-smoothstep(.004,.038,abs(edge-.045));
     vec2 tile=deck*4.;
     float phase=hash2(floor(tile)+seed);
     float age=fract(clock*.52+phase*7.);
     vec2 b=fract(tile)-.5+.18*sin(vec2(17.,31.)*phase);
     float bubble=(1.-smoothstep(.01,.065,abs(length(b)-.23*age)))
                  *smoothstep(.38,.76,phase)*sin(3.14159*age);
     float sheen=1.-smoothstep(.01,.05,abs(n+.09*sin(deck.y*5.)-.63));
     col=tint*(.42+1.05*n);
     col=mix(col,vec3(.84,.83,.43),min(1.,.44*rim+.3*sheen+bubble));
     // Let the deck and tactical marks survive the liquid film; retain the
     // existing concentrated rim / sparse bubbles instead of a flat wash.
     a=(.35+.31*max(rim,bubble))*smoothstep(-.02,.04,edge);
   } else if(mode<2.){
     float seam=abs(fBm(deck*3.+.18*clock)-.47);
     float arc=1.-smoothstep(.004,.016+fwidth(seam),seam);
     float pulse=.5+.5*sin(clock*5.+deck.x*2.-deck.y);
     // Sparse blue-white branching arcs are distinct from pale steam.
     col=mix(tint*(.40+arc*.88),vec3(.78,.91,1.),arc*.25);
     a=(.05+arc*(.42+.25*pulse))*smoothstep(0.,.07,boundary(vLocal.xz));
   } else {
     // Integrate only from the front face to the exit of this clipped cell.
     vec3 ray=normalize(vRay)/vSize;
     vec3 path=mix(vLocal,1.-vLocal,step(vec3(0.),ray))/max(abs(ray),vec3(.00001));
     float stride=min(path.x,min(path.y,path.z))/float(samples);
     float mass=0.,light=0.;
     for(int i=0;i<8;i++){
       if(i>=samples)break;
       vec3 s=vLocal+ray*((float(i)+.5)*stride);
       vec2 world=vOrigin+(s.xz-.5)*vSize.xz;
       float y=s.y;
       float density;
       if(mode<2.5){
         vec2 jet=s.xz-.5+vec2(sin(clock+seed+y*4.),cos(seed+y*3.))*.15*y;
         float billow=noise2(world*5.+vec2(seed,y*4.-clock*1.2));
         density=(1.-smoothstep(.02,.12+.43*y+.1*billow,length(jet)))
                 *(.4+billow)*(1.-smoothstep(.25,1.,y))*1.65;
       }else{
         vec2 flow=world*1.7+vec2(clock*.16+y,y*1.8-clock*.1);
         float roll=noise2(flow)+.36*noise2(flow*2.3-clock*.18);
         density=smoothstep(.2,.9,roll)*(1.-smoothstep(.28,.74+.23*roll,y))*1.15;
       }
       density*=smoothstep(0.,.18,boundary(s.xz))*smoothstep(0.,.08,y)*stride;
       mass+=density;
       light+=density*y;
     }
     // Separate bright rising vapour from broad, dark smoke with lighter
     // drifting upper billows. Keep both translucent and use the same samples.
     float lit=light/max(mass,.001);
     a=(mode<2.5?.42:.40)*(1.-exp(-mass*2.));
     col=mode<2.5?tint*(.74+.72*lit):tint*mix(.54,1.35,smoothstep(.12,.66,lit));
   }
   #else
     float r=length(q),n=fBm(q*4.+seed+life*2.);
     float cloud=(1.-smoothstep(.25,1.,r))*smoothstep(.22,.8,n);
     float ring=1.-smoothstep(.045,.16,abs(r-(.2+.58*life)));
     float core=(1.-smoothstep(0.,.36,r))*(1.-life);
     a=clamp((cloud*.76+ring*.65+core*.9)*(1.-life),0.,1.);
     col=mix(tint,vec3(1.),core*.75);
     if(mode>4.5){
       // A short aerosol discharge, not a persistent hazard cell.
       float plume=length(vec2(q.x,q.y*1.7+.48-.38*life))+.32*(n-.5);
       a=(1.-smoothstep(.22,1.,plume))*(.32+.32*n)*(1.-life);
       col=tint*(.5+.54*n);
     }
   #endif
   if(a<.012)discard;
   gl_FragColor=vec4(col,a);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
 }
`;
function material(style){
 const gas=style.height>0;
 return new THREE.ShaderMaterial({vertexShader,fragmentShader,transparent:true,depthWrite:false,depthTest:true,
 defines:style.mode<4?{FIELD_CELL:1}:{},
 uniforms:{clock:{value:0},samples:{value:5},mode:{value:style.mode},life:{value:0},tint:{value:new THREE.Color(style.color)}},
 side:gas?THREE.FrontSide:THREE.DoubleSide,forceSinglePass:true});
}

// The existing floor batch supplies UV and two four-bit exposure masks in RGBA.
// Include diagonal corners so a concave edge continues across adjacent quads.
export function fogMaterial(style,opacity){
 return new THREE.ShaderMaterial({
   transparent:true,depthWrite:false,depthTest:true,vertexColors:true,side:THREE.DoubleSide,forceSinglePass:true,
   uniforms:{tint:{value:new THREE.Color(style.color||'#142030')},density:{value:THREE.MathUtils.clamp(opacity,.64,.82)},clock:{value:0}},
   vertexShader:`
     varying vec2 cell;
     varying vec2 deck;
     varying vec4 sides;
     varying vec4 corners;
     vec4 masked(float bits){
       return 1.-mod(floor(bits/vec4(1.,2.,4.,8.)),2.);
     }
     void main(){
       cell=color.xy;
       deck=position.xz;
       sides=masked(color.z);
       corners=masked(color.w);
       gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
     }`,
   fragmentShader:`
     uniform vec3 tint;
     uniform float density;
     uniform float clock;
     varying vec2 cell;
     varying vec2 deck;
     varying vec4 sides;
     varying vec4 corners;
     float nearest(vec4 d){return min(min(d.x,d.y),min(d.z,d.w));}
     void main(){
       vec4 d=vec4(cell,1.-cell);
       vec4 sq=d*d;
       float edge=nearest(d+sides);
       float dist2=min(edge*edge,nearest(sq.xxzz+sq.ywyw+corners));
       float haze=sin(deck.x*2.3+sin(deck.y*3.1+clock*.18))*sin(deck.y*1.7-deck.x-clock*.22);
       float distanceIn=sqrt(dist2);
       float fade=smoothstep(0.,.42+.055*haze,distanceIn);
       float lip=1.-smoothstep(.015,.11,distanceIn);
       gl_FragColor=vec4(tint+vec3(.026,.038,.046)*lip,density*mix(.36,1.+.045*haze,fade));
       #include <tonemapping_fragment>
       #include <colorspace_fragment>
     }`
 });
}

// One open shell per live outcome, all in one draw. Local Y starts at the deck.
const cueModes=['miss','cover','gain','loss','combo','down','toxin','pinned','absorb'];
export function createOutcomeFx(config,visible,positionOf){
  const capacity=Math.max(1,Math.floor(config.cueLimit||24));
  const slots=Array.from({length:capacity},()=>({unit:null,color:new THREE.Color()}));
  const matrix=new THREE.Matrix4();
  let mesh=null,live=0;
  const livePosition=unit=>{
    const p=positionOf(unit);
    return p&&Number.isFinite(p.x)&&Number.isFinite(p.z)?p:null;
  };
  const retire=i=>{
    const s=slots[i];s.unit=null;slots[i]=slots[--live];slots[live]=s;
  };
 function build(parent){
   const geometry=new THREE.CylinderGeometry(.5,.5,1,24,1,true);
   for(const [key,size] of [['cue',2],['cueColor',3]]){
     geometry.setAttribute(key,new THREE.InstancedBufferAttribute(new Float32Array(capacity*size),size)
       .setUsage(THREE.DynamicDrawUsage));
   }
   const material=new THREE.ShaderMaterial({
     transparent:true,depthTest:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
     vertexShader:`
       attribute vec2 cue;
       attribute vec3 cueColor;
       varying vec4 signalData;
       varying vec3 tint;
       void main(){
         signalData=vec4(uv,cue);
         tint=cueColor;
         gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
       }`,
     fragmentShader:`
       varying vec4 signalData;
       varying vec3 tint;
       float band(float d,float width){return 1.-smoothstep(width,width+.045,abs(d));}
       void main(){
         float x=signalData.x*6.2831853,y=signalData.y,k=signalData.z,t=signalData.w;
         float a;
         if(k<.5){ // glancing streak
           a=band(y-.5-.27*sin(x),.048)*smoothstep(-.4,.8,cos(2.*x-5.*t));
         }else if(k<1.5){ // stationary broken brace at cover height
           a=band(abs(y-.5)-.15,.038)*smoothstep(-.2,.2,cos(4.*x));
         }else if(k<3.5){
           float rise=k<2.5?t:1.-t;
           a=band(y-.16-.68*rise,.14)*smoothstep(.68,.98,cos(11.*x+2.*y));
         }else if(k<4.5){
           a=band(abs(y-.5)-abs(.32*sin(2.*x-4.*t)),.042);
         }else if(k<5.5){
           a=(1.-smoothstep(.06,.94,y))*(.54+.21*cos(13.*x+4.*y)+.18*sin(21.*x));
         }else if(k<6.5){
           float swirl=sin(3.*x+6.*y-4.*t)+.58*cos(7.*x-9.*y+3.*t);
           a=band(y-.3-.29*t-.09*swirl,.19)*(.34+.13*swirl);
         }else if(k<7.5){
           a=band(abs(y-.5)-(.32-.27*t),.05)*smoothstep(-.55,.15,cos(3.*x));
         }else{ // Two continuous rings spring apart on impact.
           a=band(abs(y-.62)-(.035+.16*sin(3.14159*t)),.026);
         }
         a*=.85*(1.-smoothstep(.23,1.,t));
         if(a<.01)discard;
         gl_FragColor=vec4(tint,a);
         #include <tonemapping_fragment>
         #include <colorspace_fragment>
       }`
   });
   mesh=new THREE.InstancedMesh(geometry,material,capacity);
   mesh.name='battle:outcomes';mesh.count=0;mesh.renderOrder=9;
   mesh.frustumCulled=false;mesh.userData.noPick=true;
   mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
   parent.add(mesh);
 }
  function emit(parent,kind,unit){
    const style=config.cues?.[kind],mode=cueModes.indexOf(kind);
    if(!parent||!style||mode<0||!visible(unit)||!livePosition(unit))return;
    if(mesh&&mesh.parent!==parent)clear();
    if(!mesh)build(parent);
   if(live===capacity)slots.push(slots.shift());
   else live++;
   const slot=slots[live-1];
   slot.unit=unit;slot.age=0;slot.ttl=style.ms/1000;slot.mode=mode;slot.kind=kind;
   slot.color.set(style.color);
 }
  function step(dt){
    if(!live)return;
    const delta=Number.isFinite(dt)?Math.max(0,dt):0;
    const {cue,cueColor}=mesh.geometry.attributes;
    for(let i=0;i<live;){
      const s=slots[i];
      s.age+=delta;
      if(s.age>=s.ttl||!visible(s.unit)){retire(i);continue;}
      const p=livePosition(s.unit);
      if(!p){retire(i);continue;}
      const t=s.age/s.ttl;
      const down=s.kind==='down',miss=s.kind==='miss',cover=s.kind==='cover';
     const width=down?.54+t*1.03:miss?.87+.46*t:cover?.96:s.kind==='pinned'?1.07-.34*t:.79+.23*t;
     const height=down?.24:miss||cover?.54:1.34;
     matrix.makeScale(width,height,width);
     matrix.setPosition(p.x,down?.02+height/2:miss?1.2:cover?.62:.89,p.z);
     mesh.setMatrixAt(i,matrix);
     cue.setXY(i,s.mode,t);
     cueColor.setXYZ(i,s.color.r,s.color.g,s.color.b);
     i++;
   }
   mesh.count=live;mesh.visible=live>0;
   if(live)mesh.instanceMatrix.needsUpdate=cue.needsUpdate=cueColor.needsUpdate=true;
 }
 function clear(){
   if(!mesh)return;
   mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();
   mesh=null;live=0;
   for(const slot of slots)slot.unit=null;
 }
 return {emit,step,clear};
}

export function createFieldFx(profileOf=()=> 'max'){
 let parent=null,clock=0;
 const layers=new Map(),bursts=[],freeBursts=[];
 const kinds=Object.keys(styles);
 const groups=Object.fromEntries(kinds.map(k=>[k,new Set()]));
 const matrix=new THREE.Matrix4();
 const release=(mesh,keepMaterial=false)=>{mesh.parent?.remove(mesh);mesh.geometry.dispose();if(!keepMaterial)mesh.material.dispose();mesh.dispose?.();};
 function allocate(style,capacity,retainedMaterial){
   let mesh;
   if(style===styles.fire)mesh=fireBatch(capacity,retainedMaterial);
   else{
     const geometry=style.height?new THREE.BoxGeometry(1,1,1):new THREE.PlaneGeometry(1,1);
     if(style.mode<2)geometry.rotateX(-Math.PI/2);
     if(style.mode<4)geometry.setAttribute('exposed',
       new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage));
     mesh=new THREE.InstancedMesh(geometry,material(style),capacity);
   }
   // Persistent world VFX belong behind their tactical contours and the
   // movement / target overlays. Short transient bursts keep their old order.
   mesh.count=0;mesh.frustumCulled=false;
   mesh.renderOrder=style===styles.fire||style.mode<2?2.8:style.mode<4?2.85:8;
   mesh.userData.noPick=true;
   mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
   parent?.add(mesh);return mesh;
 }
 function attach(group){if(parent&&parent!==group)clear();parent=group;}
 function gasBudget(){
   const profile=profileOf();
   return profile==='max'||profile==='ultra'||profile==='ultra2'?8:profile==='potato'?3:5;
 }
 function sameCells(a,b){
   if(a.size!==b.size)return false;
   for(const id of a)if(!b.has(id))return false;
   return true;
 }
 function sync(grid,hazards,smokes,centre,visible){
   if(!parent)return;
   for(const kind of kinds)groups[kind].clear();
   function add(kind,cell){
     if(cell.turns<=0||visible&&!visible[cell.j*grid.w+cell.i])return;
     if(cell.i>=0&&cell.j>=0&&cell.i<grid.w&&cell.j<grid.h)groups[kind].add(cell.j*grid.w+cell.i);
   }
   for(const cell of hazards||[])add(fieldVisualKind(cell.type),cell);
   for(const cell of smokes||[])add('smoke',cell);
   for(const kind of kinds){
     const style=styles[kind],list=groups[kind];
     let layer=layers.get(kind);
     if(layer&&kind!=='fire')layer.mesh.material.uniforms.samples.value=gasBudget();
     if(layer?.grid===grid&&sameCells(list,layer.ids))continue;
     if(!list.size&&!layer)continue;
     if(!layer||layer.capacity<list.size){
       // Growing the fire buffer must not evict its already-used shader program.
       const retainedMaterial=kind==='fire'?layer?.mesh.material:undefined;
       if(layer)release(layer.mesh,!!retainedMaterial);
       const capacity=THREE.MathUtils.ceilPowerOfTwo(list.size);
       layer={mesh:allocate(style,capacity,retainedMaterial),capacity,ids:new Set()};layers.set(kind,layer);
       layer.mesh.name='battle:fx:'+kind;
     }
     groups[kind]=layer.ids;
     layer.grid=grid;layer.ids=list;
     const mesh=layer.mesh;
     const flames=kind==='fire';
     const edges=mesh.geometry.attributes.exposed;
     if(!flames)mesh.material.uniforms.samples.value=gasBudget();
     mesh.count=0;
     for(const id of list){
       const pos=centre(id%grid.w,Math.floor(id/grid.w));
       if(!pos)continue;
       const height=grid.cell*(style.height||0);
       matrix.makeScale(pos.w??grid.cell,height||1,pos.d??grid.cell);
       matrix.setPosition(pos.x,(flames ? .016 : .025)+height/2,pos.z);
       if(!flames)edges.setXYZW(mesh.count,
         +(id%grid.w===0||!list.has(id-1)),+!list.has(id-grid.w),
         +(id%grid.w===grid.w-1||!list.has(id+1)),+!list.has(id+grid.w));
       mesh.setMatrixAt(mesh.count++,matrix);
     }
     mesh.visible=mesh.count>0;
     if(!flames&&mesh.visible)edges.needsUpdate=true;
     if(mesh.visible)mesh.instanceMatrix.needsUpdate=true;
   }
 }
  function burst(id,centre,radius){
    if(!parent||!Object.hasOwn(blasts,id)||!centre||!Number.isFinite(centre.x)||!Number.isFinite(centre.z))return;
    const r=Number(radius);
    if(!Number.isFinite(r)||r<=0)return;
    const mesh=bursts.length>=8?bursts.shift().mesh:freeBursts.pop()||allocate({mode:4,color:blasts[id]},1);
    if(mesh.parent!==parent){mesh.parent?.remove(mesh);parent.add(mesh);}
    mesh.name='battle:burst:'+id;
   const u=mesh.material.uniforms;
   u.mode.value=id==='grenade_paralytic'?5:4;
   u.tint.value.set(blasts[id]);u.life.value=0;u.clock.value=clock;
    const size=Math.max(1,Math.min(6,r*2));
   matrix.makeScale(size,size,1);matrix.setPosition(centre.x,.72,centre.z);mesh.setMatrixAt(0,matrix);
   mesh.count=1;mesh.instanceMatrix.needsUpdate=true;
   bursts.push({mesh,age:0,ttl:id==='grenade_flash'?.35:.65});
 }
  function step(dt){
    if(!parent)return;
    const delta=Number.isFinite(dt)?Math.max(0,dt):0;
    clock+=delta;
   for(const [kind,l] of layers)if(l.mesh.visible){
     l.mesh.material.uniforms.clock.value=clock;
     if(kind==='smoke'||kind==='steam')l.mesh.material.uniforms.samples.value=gasBudget();
   }
    for(let i=bursts.length-1;i>=0;i--){
      const b=bursts[i];b.age+=delta;
     if(b.age>=b.ttl){b.mesh.removeFromParent();freeBursts.push(b.mesh);bursts.splice(i,1);continue;}
     b.mesh.material.uniforms.clock.value=clock;b.mesh.material.uniforms.life.value=b.age/b.ttl;
   }
 }
 function clear(){
   for(const kind of kinds)groups[kind].clear();
   for(const l of layers.values())release(l.mesh);layers.clear();
   for(const b of bursts)release(b.mesh);
   for(const mesh of freeBursts)release(mesh);
   freeBursts.length=bursts.length=0;parent=null;clock=0;
 }
 return {attach,sync,burst,step,clear};
}

/* Legacy flow decoder retained for offline asset inspection only. Runtime fire never loads it. */
export async function decodeFlow(bytes) {
  let values;
  if(typeof DecompressionStream==='function'){
    const stream=new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'));
    values=new Uint8Array(await new Response(stream).arrayBuffer());
  }else{
    const {gunzipSync}=await import('../../vendor/addons/libs/fflate.module.js');
    values=gunzipSync(bytes);
  }
  if (values.length !== 256*256*96) throw new Error('Invalid fire flow');
  const tex = new THREE.Data3DTexture(values,256,256,96);
  tex.format = THREE.RedFormat;
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// A station thermal hazard is a hot substrate, not a tall open flame: one
// instanced mesh with a scorched floor footprint and two very low wisp cards.
// Six triangles per cell, no lights,
// material hooks, texture fetch, volumetric march or profile-dependent program.
// Ordinary alpha blending keeps the floor's original material visible.
function fireBatch(capacity,retainedMaterial) {
  const geometry=new THREE.BufferGeometry();
  const position=[],uv=[],kind=[],indices=[];
  function quad(points,layer){
    const base=position.length/3;
    for(const point of points){position.push(...point);kind.push(layer);}
    uv.push(0,0,1,0,1,1,0,1);
    indices.push(base,base+1,base+2,base,base+2,base+3);
  }
  quad([[-.5,-.5,-.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,-.5]],0);
  quad([[-.5,-.5,.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,.5]],.25);
  quad([[-.5,-.5,-.5],[.5,-.5,-.5],[.5,-.5,.5],[-.5,-.5,.5]],1);
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('layerKind',new THREE.Float32BufferAttribute(kind,1));
  geometry.setIndex(indices);
  const material=retainedMaterial??new THREE.ShaderMaterial({
    transparent:true,depthTest:true,depthWrite:false,
    side:THREE.DoubleSide,forceSinglePass:true,blending:THREE.NormalBlending,
    uniforms:{clock:{value:0}},
    vertexShader:`
      attribute float layerKind;
      varying vec2 cellUv;
      varying float layer,seed;
      void main(){
        cellUv=uv;layer=layerKind;
        seed=fract(dot(instanceMatrix[3].xz,vec2(.173,.329)));
        gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      uniform float clock;
      varying vec2 cellUv;
      varying float layer,seed;
      void main(){
        vec2 p=cellUv;
        float phase=seed*6.283;
        float t=clock*2.4+phase;
        vec3 color;
        float alpha;
        if(layer>.5){
          // Hot, darkened surface: an irregular matte char patch, restrained
          // heat tint and a few embedded glowing fragments. No glossy film,
          // reflected flame or orange flood over the untouched floor.
          vec2 q=(p-.5)*2.;
          float ripple=.11*sin(q.x*10.3+q.y*6.1+phase)
                       +.065*sin(q.y*15.7-q.x*8.2-phase);
          float edge=1.-smoothstep(.83,1.,max(abs(q.x),abs(q.y)));
          float scorched=(1.-smoothstep(.62,1.03,length(q)+ripple))*edge;
          // Broad dull heat pockets stay on the substrate, not suspended flames.
          float hot=smoothstep(.15,.72,1.-length(q)+ripple*2.2);
          float pulse=.88+.12*sin(t);
          vec2 tiled=p*vec2(5.,6.)+seed*3.;
          vec2 tile=floor(tiled);
          float grain=fract(sin(dot(tile,vec2(127.1,311.7))+phase)*43758.5453);
          vec2 chip=fract(tiled)-.5-(fract(grain*vec2(7.31,17.71))-.5)*.48;
          float chipDistance=length(chip*vec2(.85,1.3));
          float sparse=smoothstep(.61,.82,grain);
          float glow=(1.-smoothstep(.13,.36,chipDistance))*sparse;
          float core=(1.-smoothstep(.045,.15,chipDistance))*sparse;
          float incandescent=clamp((.44*glow+.8*core)*pulse,0.,1.);
          vec3 charColor=mix(vec3(.035,.022,.014),vec3(.23,.061,.016),hot*.77);
          vec3 ember=mix(vec3(.48,.092,.018),vec3(1.05,.36,.065),core);
          color=mix(charColor,ember,incandescent);
          alpha=scorched*max(.45+.16*hot,.82*incandescent);
        }else{
          // In limited oxygen, only a faint low wisp and occasional short
          // flicker emerge from the surface. Card height is .22 cell units.
          float y=p.y;
          float x=(p.x-.5)*2.;
          float gate=smoothstep(.48,.83,fract(seed*7.13+layer*2.31));
          float drift=.22*sin(t*.58+y*5.1+layer*8.)*y;
          float width=.24+.28*y;
          float plume=(1.-smoothstep(width*.32,width,abs(x-drift)))
                      *smoothstep(0.,.18,y)*(1.-smoothstep(.42,1.,y));
          float wispy=.56+.44*sin(x*11.+y*7.-t*.8+phase);
          float lowGlow=(1.-smoothstep(.02,.27,y))*(1.-smoothstep(.12,.37,abs(x)))
                        *gate*(.72+.28*sin(t*1.4));
          color=mix(vec3(.22,.18,.15),vec3(.60,.16,.034),lowGlow);
          alpha=max(plume*wispy*(.045+.13*gate),lowGlow*.20);
        }
        if(alpha<.015)discard;
        gl_FragColor=vec4(color,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  return new THREE.InstancedMesh(geometry,material,capacity);
}

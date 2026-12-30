import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import config from '../assets/data/config.json' with {type:'json'};

const root = new URL('../', import.meta.url);
const cameraUrl = new URL('src/engine/camera.js', root).href;
const worldUrl = 'data:text/javascript,export const World={}';
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'three') return { url: new URL('vendor/three/three.module.js', root).href, shortCircuit:true };
  if (specifier.startsWith('three/addons/')) return {url:new URL('vendor/'+specifier.slice(6),root).href,shortCircuit:true};
  if (context.parentURL === cameraUrl) {
    const mocks = {
      '../world/index.js': worldUrl,
      '../data.js': 'data:text/javascript,export const CONFIG='+encodeURIComponent(JSON.stringify(config))+';export const DIALOGUES={};',
      '../core.js': 'data:text/javascript,export const State={}',
      '../ui2/index.js': 'data:text/javascript,export const UI={}'
    };
    if (mocks[specifier]) return {url:mocks[specifier],shortCircuit:true};
  }
  return next(specifier,context);
}});
const { UnrealBloomPass } = await import('../vendor/addons/postprocessing/UnrealBloomPass.js');
const { Vector2, Color } = await import('three');
const THREE = await import('three');
const {installCamera} = await import(cameraUrl);
const {World} = await import(worldUrl);

function run({ deferred, mask = false, screen = false }) {
  const pass = new UnrealBloomPass(new Vector2(320,180),.65,.5,.82);
  const source = { texture: {} }, calls = [], stencil = [];
  let target, alpha = .73;
  const initial = new Color(.1,.2,.3);
  const color = initial.clone();
  const renderer = {
    autoClear: true,
    getClearColor: out => out.copy(color),
    getClearAlpha: () => alpha,
    setClearColor: (c,a) => { color.set(c);alpha = a; },
    setRenderTarget: x => { target=x; },
    clear() {},
    state: { buffers: { stencil: { setTest: on => stencil.push(on) } } }
  };
  pass.fsQuad.render = () => calls.push({target,material:pass.fsQuad.material});
  pass.renderToScreen = screen;
  const result = pass.render(renderer,{},source,0,mask,deferred);
  assert.equal(renderer.autoClear,true);
  assert.equal(alpha,.73);
  assert.ok(color.equals(initial));
  return {pass,source,calls,stencil,result};
}

test('deferred Bloom saves precisely one compositing draw and returns the current HDR mip', () => {
  const original=run({deferred:false}), optimized=run({deferred:true});
  try {
    assert.equal(original.calls.length,13);
    assert.equal(optimized.calls.length,12);
    assert.equal(original.calls.at(-1).target,original.source);
    assert.equal(optimized.result,optimized.pass.renderTargetsHorizontal[0].texture);
    assert.equal(optimized.calls.at(-1).target,optimized.pass.renderTargetsHorizontal[0]);
    assert.equal(optimized.calls.filter(x=>x.target===optimized.source).length,0);
  } finally { original.pass.dispose(); optimized.pass.dispose(); }
});

test('stencil and screen paths preserve the normal in-place composite', () => {
  const mask=run({deferred:true,mask:true}), screen=run({deferred:true,screen:true});
  try {
    assert.equal(mask.calls.length,13);
    assert.deepEqual(mask.stencil,[false,true]);
    assert.equal(mask.calls.at(-1).target,mask.source);
    assert.equal(mask.result,undefined);
    assert.equal(screen.calls.length,14);
    assert.equal(screen.calls.at(-1).target,null);
    assert.equal(screen.result,undefined);
  } finally { mask.pass.dispose(); screen.pass.dispose(); }
});

// Real camera, composer, targets and passes. Record submissions without WebGL.
function pipeline(t, hardware = false) {
  const keys = ['innerWidth','innerHeight','devicePixelRatio'];
  const saved = keys.map(k=>Object.getOwnPropertyDescriptor(globalThis,k));
  Object.assign(globalThis,{innerWidth:1281,innerHeight:723,devicePixelRatio:1.25});
  const scene = new THREE.Scene();
  scene.background = new Color();
  const field = {grade:{hazeColor:new Color(),bloomScale:1}, rect:new THREE.Vector4(0,0,4,4),
    texture:new THREE.Texture(), volumes:[], fascia:new Vector2()};
  World.deckReflection = {field};
  const canvas = {width:1281,height:723,style:{},addEventListener(){},removeEventListener(){}};
  let w=1281,h=723,dpr=1,target=null;
  const calls=[], clears=[], sizes=[];
  const renderer = {
    capabilities:hardware ? {isWebGL2:true,precision:'highp',getMaxAnisotropy:()=>16} : undefined,
    extensions:{has:key=>hardware && key==='EXT_color_buffer_float'},
    domElement:canvas, autoClear:true, toneMapping:THREE.ACESFilmicToneMapping,
    outputColorSpace:THREE.SRGBColorSpace, toneMappingExposure:1,
    getSize:v=>v.set(w,h), getPixelRatio:()=>dpr,
    setDrawingBufferSize(width,height,ratio) {
      sizes.push([width,height,ratio]); w=width; h=height; dpr=ratio;
      canvas.width=Math.floor(w*dpr); canvas.height=Math.floor(h*dpr);
    },
    getRenderTarget:()=>target, setRenderTarget:rt=>{target=rt;},
    getClearColor:v=>v, setClearColor(){}, getClearAlpha:()=>1,
    clear(){clears.push(target);},
    render(obj,camera){calls.push({target,obj,camera,material:obj.material});}
  };
  const deps = {renderer,scene,params:{bloom:.6},gfx:config.graphics.opt,persist(){}};
  const api = installCamera(deps);
  t.after(()=>{
    api.controls.dispose();
    api.composer.dispose();
    delete World.deckReflection;
    keys.forEach((k,i)=>{if(saved[i]) Object.defineProperty(globalThis,k,saved[i]); else delete globalThis[k];});
  });
  function resize(profile,width=innerWidth,height=innerHeight,ratio=devicePixelRatio) {
    Object.assign(globalThis,{innerWidth:width,innerHeight:height,devicePixelRatio:ratio});
    deps.gfx=config.graphics[profile];
    api.onResize();
  }
  function frame() {
    calls.length=clears.length=0;
    api.composer.render(0);
    assert.equal(calls[0].obj,scene);
    assert.equal(calls[0].target,api.composer.renderTarget2);
    assert.equal(calls.at(-1).target,null);
    assert.equal(target,null);
    return calls.find(c=>c.target?.texture.format===THREE.RGFormat);
  }
  return {api,renderer,scene,canvas,calls,clears,sizes,frame,resize,field};
}

test('K-17: fractional DPR, AO sample centres and inverse grid on both axes', t=>{
  const {api,frame,resize,canvas} = pipeline(t);
  const u = api.gradeU;
  for (const [profile,height] of [['max',723],['opt',727],['max',721],['opt',721],['opt',720],['max',720]]) {
    resize(profile,1281,height);
    const ao = frame();
    const size = [canvas.width,canvas.height];
    assert.deepEqual(u.resolution.value.toArray(),size);
    assert.deepEqual(ao.material.uniforms.depthSize.value.toArray(),size);
    assert.deepEqual(api.fxaaPass.uniforms.resolution.value.toArray(),size.map(x=>1/x));
    assert.equal(ao.material.uniforms.depthMap.value,u.depthMap.value);
    assert.equal(ao.material.uniforms.aoGrid.value,u.aoGrid.value);
    assert.equal(ao.target.texture.magFilter,THREE.NearestFilter);
    const scale = config.graphics[profile].ao;
    assert.deepEqual([ao.target.width,ao.target.height],size.map(x=>Math.ceil(x*scale)));
    const grid = u.aoGrid.value.toArray();
    for (const axis of [0,1]) {
      const n=size[axis], count=Math.ceil(n*scale), origin=grid[axis], stride=grid[axis+2];
      assert.equal(stride,1/scale);
      assert.equal(origin+(count-1)*stride,n-1);
      for(let i=0;i<count;i++){
        const pixel=origin+i*stride;
        const sampled=Math.floor(Math.fround((pixel+.5)/n)*n);
        assert.equal(sampled,pixel);
        assert.equal((sampled-origin)/stride,i);
      }
    }
    // Reproduce the old depth derivative on a plane z(y)=y. Fractional
    // target height made two adjacent rays address the same/wrong texel.
    if(height===723 || height===727) {
      const d=height*devicePixelRatio, rows=Math.ceil(d*scale);
      const ray=i=>Math.floor((i+.5)*d/rows);
      const sample=i=>Math.floor((ray(i)+.5)*Math.floor(d)/d);
      const i=height===723?602:302;
      assert.equal(ray(i+1)-ray(i),1/scale);
      assert.equal(sample(i+1)-sample(i),1/scale-1);
    }
  }
});

test('profile, DPR and projection switches keep one depth target and release inactive attachments', t=>{
  const {api,frame,resize,sizes,canvas,clears,calls,renderer,scene,field} = pipeline(t);
  const {composer,bloomPass:b,gradeU:u}=api;
  const main=composer.renderTarget2, scratch=composer.renderTarget1;
  const pyramid=[b.renderTargetBright,...b.renderTargetsHorizontal,...b.renderTargetsVertical];
  assert.ok(main.depthTexture?.isDepthTexture && main.depthBuffer);
  assert.ok(!scratch.depthBuffer && !scratch.depthTexture);
  resize('opt');
  const ao=frame().target;
  assert.equal(clears.includes(main),false);
  assert.equal(u.depthMap.value,main.depthTexture);
  assert.equal(b.renderTargetBright.width,Math.round(canvas.width*.25));
  let aoDrops=0, mainDrops=0, mipDrops=0;
  ao.addEventListener('dispose',()=>aoDrops++);
  main.addEventListener('dispose',()=>mainDrops++);
  for (const rt of pyramid) rt.addEventListener('dispose',()=>mipDrops++);
  resize('opt'); api.setIso(true);
  assert.equal(frame().target,ao);
  assert.ok(calls[0].camera.isOrthographicCamera);
  assert.deepEqual([sizes.length,mainDrops,mipDrops,aoDrops],[1,0,0,0]);
  resize('max');
  assert.equal(frame().target,ao);
  assert.equal(b.renderTargetBright.width,Math.round(canvas.width*.375));
  assert.equal(mainDrops,0);
  assert.equal(aoDrops,1);
  mipDrops=0;
  resize('potato');
  assert.equal(mipDrops,11);
  assert.equal(aoDrops,2);
  assert.equal(frame(),undefined);
  assert.equal(calls.length,2);
  assert.ok(!u.bloomMap.value && !u.aoMap.value);
  frame();
  resize('max',1281,723,2);
  const resumed=frame().target;
  assert.notEqual(resumed,ao);
  assert.equal(resumed.width,2562);
  assert.equal(resumed.height,1446);
  assert.equal(sizes.length,3);
  assert.equal(mainDrops,2);
  let drops=0;
  resumed.addEventListener('dispose',()=>drops++);
  World.deckReflection=null;
  frame();
  assert.equal(drops,1);
  assert.ok(!u.aoMap.value && !u.lightField.value);
  assert.equal(u.combineOutput.value,true);
  assert.equal(calls.length,15); // scene + 12 Bloom + grade + FXAA
  renderer.toneMapping=THREE.LinearToneMapping;
  scene.background=null;
  frame();
  assert.ok(clears.includes(main));
  assert.equal(calls.length,16);
  assert.equal(u.combineOutput.value,false);
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  World.deckReflection={field};
  assert.ok(frame());
  assert.equal(u.combineOutput.value,true);
  assert.equal(u.depthMap.value,main.depthTexture);
});

test('Ultra: independent passes, physical depth, history lifecycle and baseline rollback', t=>{
  const {api,scene,frame,resize,calls,field} = pipeline(t,true);
  const {composer,gradeU,controls} = api;
  const material = new THREE.MeshStandardMaterial({map:new THREE.Texture(),bumpMap:new THREE.Texture()});
  material.userData.relief = true;
  const original = material.onBeforeCompile;
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(),material));
  World.deckReflection.ssrMask = {value:false};
  field.volumes.push({center:new THREE.Vector4(),axis:new THREE.Vector3(),emitter:new THREE.Vector4(),color:new Color()});
  resize('ultra');
  const projection = controls.object.projectionMatrix.clone();
  const inverse = controls.object.projectionMatrixInverse.clone();
  const stage = name=>calls.find(c=>c.material?.name===name);
  frame();
  assert.equal(api.fxaaPass.enabled,false);
  assert.equal(gradeU.settings.value.z,0);
  assert.equal(material.map.anisotropy,16);
  const shader = {fragmentShader:THREE.ShaderLib.standard.fragmentShader};
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/textureGrad\(bumpMap/);
  assert.match(shader.fragmentShader,/vRoughnessMapUv \+ reliefOffset/);
  assert.ok(controls.object.projectionMatrix.equals(projection));
  assert.ok(controls.object.projectionMatrixInverse.equals(inverse));
  assert.equal(World.deckReflection.ssrMask.value,false);
  const room = stage('R7Interior'), first = stage('R7Temporal');
  assert.equal(room.material.uniforms.lampCount.value,1);
  assert.equal(room.material.uniforms.reflectionSteps.value,88);
  assert.equal(first.material.uniforms.validHistory.value,false);
  assert.equal(first.material.uniforms.tDiffuse.value,room.target.texture);
  assert.equal(gradeU.tDiffuse.value,first.target.texture);
  assert.equal(gradeU.depthMap.value,composer.renderTarget2.depthTexture);
  frame();
  const second = stage('R7Temporal');
  assert.equal(second.material.uniforms.validHistory.value,true);
  assert.notEqual(second.target,first.target);
  assert.equal(second.material.uniforms.history.value,first.target.texture);
  resize('ultra',991,667);
  frame();
  assert.equal(stage('R7Temporal').material.uniforms.validHistory.value,false);
  frame();
  World.deckReflection=null;
  frame();
  assert.ok(!stage('R7Interior'));
  assert.equal(stage('R7Temporal').material.uniforms.validHistory.value,false);
  let released=0;
  for (const x of [first,second,room]) x.target.addEventListener('dispose',()=>released++);
  api.setRenderEffects({ssr:0,volumetrics:0,taa:0,dof:2,motionBlur:1,aberration:2,vignette:0});
  frame();
  assert.equal(released,3);
  assert.ok(!stage('R7Temporal'));
  assert.equal(gradeU.vignette.value,0);
  assert.equal(stage('R7Lens').material.uniforms.motionTaps.value,5);
  assert.equal(gradeU.tDiffuse.value,stage('R7Lens').target.texture);
  api.setRenderEffects(null);
  resize('max');
  frame();
  assert.equal(api.fxaaPass.enabled,true);
  assert.equal(material.map.anisotropy,1);
  assert.equal(material.onBeforeCompile,original);
  assert.equal(gradeU.tDiffuse.value,composer.renderTarget2.texture);
  assert.equal(gradeU.vignette.value,config.graphics.postfx.vignette);
  assert.equal(calls.length,15);
});

test('Ultra 2.0: shared horizon lighting, real roughness mask, material hooks and rollback',t=>{
  const {api,scene,renderer,frame,resize,calls,field}=pipeline(t,true);
  const deck=World.deckReflection;
  deck.ssrMask={value:false};
  deck.roughMask={value:false};
  const material=new THREE.MeshStandardMaterial({roughnessMap:new THREE.Texture()});
  material.userData.r7Metal=true;
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(),material));
  const compile=material.onBeforeCompile, key=material.customProgramCacheKey;
  const draw=renderer.render;
  let roughDuringDraw=false;
  renderer.render=(o,c)=>{if(o===scene) roughDuringDraw=deck.roughMask.value;draw(o,c);};
  const stage=name=>calls.find(c=>c.material?.name===name);
  resize('ultra2');
  assert.equal(frame(),undefined); // no legacy SSAO
  assert.equal(roughDuringDraw,true);
  assert.equal(deck.roughMask.value,false);
  const horizon=stage('R7Horizons'), bilateral=stage('R7Bilateral'), room=stage('R7Interior');
  assert.deepEqual(horizon.material.uniforms.radii.value.toArray(),[.78,.87,2.25,.88]);
  assert.equal(horizon.target.width,api.composer.renderTarget2.width);
  assert.equal(bilateral.material.uniforms.tDiffuse.value,horizon.target.texture);
  assert.equal(room.material.uniforms.transport.value,bilateral.target.texture);
  assert.equal(room.material.uniforms.tDiffuse.value,api.composer.renderTarget2.texture);
  assert.equal(api.gradeU.aoMap.value,bilateral.target.texture);
  assert.equal(api.gradeU.useHorizonAO.value,true);
  assert.equal(room.material.uniforms.coneTaps.value,40);
  const shader={fragmentShader:THREE.ShaderLib.standard.fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/r7PCSS\( spotShadowMap/);
  assert.deepEqual([...shader.uniforms.r7PCSSCounts.value],[24,48]);
  assert.match(shader.fragmentShader,/r7PCSS\( directionalShadowMap/);
  assert.match(shader.fragmentShader,/material.clearcoat=r7Cover/);
  assert.notEqual(material.customProgramCacheKey,key);
  material.dispose();
  assert.equal(material.customProgramCacheKey,key);
  assert.equal(material.onBeforeCompile,compile);
  World.deckReflection=null;
  frame();
  assert.equal(stage('R7Interior').material.uniforms.applyContact.value,true);
  assert.equal(stage('R7Interior').material.uniforms.reflectionSteps.value,0);
  World.deckReflection=deck;
  assert.equal(field,deck.field);
  const state=api.setRenderEffects({ssr:0,gtao:0,pcss:0});
  assert.equal(state.fallback.roughSSR,'ssr-disabled');
  assert.ok(frame());
  assert.equal(stage('R7Horizons').material.uniforms.radii.value.x,0);
  assert.equal(stage('R7Interior').material.uniforms.coneTaps.value,0);
  assert.equal(api.gradeU.useHorizonAO.value,false);
  api.setRenderEffects(null);
  resize('ultra');
  assert.ok(frame());
  assert.ok(!stage('R7Horizons'));
  assert.equal(roughDuringDraw,false);
  assert.equal(material.onBeforeCompile,compile);
});

test('Ultra 2.0: independent GTAO and PCSS and unsupported device fallback',t=>{
  const {api,frame,resize,calls}=pipeline(t);
  resize('ultra2');
  assert.ok(frame());
  for (const key of ['gtao','ssgi','pcss','roughSSR','surfaceDetail']) {
    assert.equal(api.renderEffects.values[key],0);
    assert.ok(api.renderEffects.fallback[key]);
  }
  assert.ok(!calls.some(c=>c.material?.name?.startsWith('R7')));
});

test('registration light, material overrides and 4x SSAA stay local to Ultra 1 and revert',async t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{value:{search:'?crossStudy=light,materials,ssaa'},configurable:true});
  const {State}=await import('data:text/javascript,export const State={}');
  State.player={location:'loc_main'};
  t.after(()=>{
    delete State.player;
    if(saved) Object.defineProperty(globalThis,'location',saved);
    else delete globalThis.location;
  });
  const {api,renderer,scene,resize,frame,canvas,calls}=pipeline(t,true);
  renderer.shadowMap={};
  renderer.capabilities.maxTextureSize=8192;
  const north=new THREE.PointLight(0xffffff,2), group=new THREE.Group();
  north.name='lighting3:warm:north';
  group.name='barrier:arrival_registration';
  const mat=new THREE.MeshStandardMaterial({roughnessMap:new THREE.Texture(),vertexColors:true});
  const compile=mat.onBeforeCompile, cache=mat.customProgramCacheKey;
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(),mat);
  mesh.name='arrival-reader';
  group.add(mesh);
  scene.add(north,group);
  resize('ultra',1280,800,1);
  frame();
  frame();
  assert.deepEqual(api.counterStudy,{light:true,fixtures:[4,1],gi:false,materials:1,ssaa:true,size:[2560,1600]});
  assert.equal(north.intensity,2*config.graphics.postfx.crossStudy.fixtureScale.north);
  assert.deepEqual([canvas.width,canvas.height],[1280,800]);
  assert.equal(calls.at(-1).material.name,'R7Resolve4x');
  assert.equal(scene.children.filter(o=>o.isSpotLight).length,4);
  const shader={fragmentShader:THREE.ShaderLib.standard.fragmentShader};
  mat.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/float rub=/);
  renderer.capabilities.maxTextureSize=2048;
  frame();
  assert.equal(api.counterStudy.ssaa,false);
  assert.deepEqual(api.counterStudy.size,[1280,800]);
  State.player.location='loc_corridor';
  frame();
  assert.deepEqual(api.counterStudy,{light:false,fixtures:[0,0],gi:false,materials:0,ssaa:false,size:[1280,800]});
  assert.equal(mat.onBeforeCompile,compile);
  assert.equal(mat.customProgramCacheKey,cache);
  assert.equal(north.intensity,2);
  assert.equal(scene.children.length,2);
  State.player.location='loc_main';
  frame();
  assert.equal(api.counterStudy.light,true);
  resize('ultra2');
  frame();
  assert.equal(api.counterStudy.light,false);
  assert.equal(scene.children.length,2);
  assert.equal(north.intensity,2);
});

test('registration SSAA uses absolute CSS 2x at DPR 1, 1.25 and 2 without reconfiguring ordinary presets',async t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{value:{search:'?crossStudy=ssaa'},configurable:true});
  const {State}=await import('data:text/javascript,export const State={}');
  State.player={location:'loc_main'};
  t.after(()=>{delete State.player;if(saved) Object.defineProperty(globalThis,'location',saved);else delete globalThis.location;});
  const {api,renderer,resize,frame,canvas,calls}=pipeline(t,true);
  renderer.shadowMap={};
  renderer.capabilities.maxTextureSize=8192;
  for(const [dpr,native,resolve,history] of [[1,[1920,1080],true,false],[1.25,[2400,1350],true,true],[2,[3840,2160],false,false],[1,[1920,1080],true,false]]){
    resize('ultra',1920,1080,dpr);
    frame();
    // Output-only DPR change retains valid history at identical internal dimensions.
    assert.equal(calls.find(c=>c.material?.name==='R7Temporal').material.uniforms.validHistory.value,history);
    frame();
    assert.equal(calls.find(c=>c.material?.name==='R7Temporal').material.uniforms.validHistory.value,true);
    assert.deepEqual([canvas.width,canvas.height],native);
    assert.deepEqual(api.counterStudy.size,[3840,2160]);
    assert.equal(api.counterStudy.ssaa,resolve);
    assert.equal(calls.at(-1).material.name==='R7Resolve4x',resolve);
    assert.equal(api.counterStudy.light,false);
    assert.equal(api.counterStudy.gi,false);
    assert.equal(api.counterStudy.materials,0);
  }
  // Changing CSS dimensions while the experiment is active obeys the same absolute cap.
  resize('ultra',1280,800,1.25);frame();
  assert.deepEqual(api.counterStudy.size,[2560,1600]);
  assert.equal(api.counterStudy.ssaa,true);
  // A texture hardware cap disables extra supersampling, retaining the native output.
  renderer.capabilities.maxTextureSize=2048;frame();
  assert.equal(calls.find(c=>c.material?.name==='R7Temporal').material.uniforms.validHistory.value,false);
  assert.equal(api.counterStudy.ssaa,false);
  assert.deepEqual(api.counterStudy.size,[1600,1000]);
  renderer.capabilities.maxTextureSize=8192;frame();
  assert.equal(calls.find(c=>c.material?.name==='R7Temporal').material.uniforms.validHistory.value,false);
  assert.equal(api.counterStudy.ssaa,true);
  State.player.location='loc_corridor';frame();
  assert.deepEqual(api.counterStudy.size,[1600,1000]);
  assert.equal(api.counterStudy.ssaa,false);
  State.player.location='loc_main';frame();
  for(const profile of ['max','ultra2','opt','potato']){
    resize(profile,1920,1080,1.25);frame();
    assert.deepEqual(api.counterStudy.size,[canvas.width,canvas.height]);
    assert.equal(api.counterStudy.ssaa,false);
  }
});

test('registration study changes no baseline at higher DPR without an explicit query',async t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'location');
  Object.defineProperty(globalThis,'location',{value:{search:''},configurable:true});
  const {State}=await import('data:text/javascript,export const State={}');
  State.player={location:'loc_main'};
  t.after(()=>{delete State.player;if(saved) Object.defineProperty(globalThis,'location',saved);else delete globalThis.location;});
  const {api,renderer,resize,frame,canvas}=pipeline(t,true);
  renderer.shadowMap={};
  renderer.capabilities.maxTextureSize=8192;
  for(const dpr of [1,1.25,2]){
    resize('ultra',1920,1080,dpr);frame();
    assert.deepEqual(api.counterStudy,{light:false,fixtures:[0,0],gi:false,materials:0,ssaa:false,size:[canvas.width,canvas.height]});
  }
});

test('registration GI uses a packed, nonempty six-direction volume only with the new lights',async t=>{
  const {createCrossStudy}=await import('../src/engine/cross-study.js');
  const {readFileSync}=await import('node:fs');
  const data=readFileSync(new URL('assets/data/cross-bounce.bin',root));
  const cfg=config.graphics.postfx.crossStudy;
  const [w,h,d]=cfg.gi.grid;
  assert.equal(data.length,w*h*d*6*4);
  assert.ok(data.some((v,i)=>i%4!==3 && v>0));
  const fetch=globalThis.fetch;
  let requests=0;
  globalThis.fetch=async()=>{requests++;return new Response(data);};
  t.after(()=>{globalThis.fetch=fetch;});
  const scene=new THREE.Scene(), renderer={shadowMap:{},capabilities:{maxTextureSize:4096}};
  const solo=createCrossStudy(cfg,scene,renderer,'?crossStudy=gi');
  solo.sync('ultra',cfg.room,{});
  assert.equal(requests,0);
  solo.dispose();
  const study=createCrossStudy(cfg,scene,renderer,'?crossStudy=light,gi');
  study.sync('ultra',cfg.room,{});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(requests,1);
  assert.equal(study.probes.image.width,w);
  assert.equal(study.probes.image.height,h*d*6);
  study.sync('max',cfg.room,{});
  assert.equal(study.probes,null);
  study.dispose();
  assert.equal(scene.children.length,0);
});

test('Ultra fallback retains preset FXAA, light shafts and native detail without HDR capabilities',t=>{
  const {api,frame,resize,calls} = pipeline(t);
  const {effects,...base}=config.graphics.ultra;
  assert.deepEqual(base,config.graphics.max);
  for(const name of ['max','opt','potato']) assert.equal(config.graphics[name].effects,undefined);
  resize('ultra');
  frame();
  assert.equal(api.renderEffects.fallback.ssr,'webgl2-hdr');
  assert.equal(api.renderEffects.values.taa,0);
  assert.equal(api.fxaaPass.enabled,true);
  assert.equal(api.gradeU.settings.value.z,2);
  assert.ok(!calls.some(c=>c.material?.name?.startsWith('R7')));
});

test('URL overrides are typed and device-limited, keeping high detail independent of SSR',async()=>{
  const {resolveEffects,renderRequest}=await import('../src/engine/render-effects.js');
  const cfg=config.graphics.postfx.effects;
  const state=resolveEffects(cfg,renderRequest(cfg,'?renderFX=high&fx.ssr=0&fx.pom=2&fx.taa=99&fx.grain=0'),
    {webgl2:true,hdr:true,anisotropy:4});
  assert.equal(state.values.ssr,0);
  assert.equal(state.values.pom,28);
  assert.equal(state.values.taa.samples,4);
  assert.equal(state.values.anisotropy,4);
  assert.equal(state.values.grain,0);
  assert.equal(state.fallback.anisotropy,'device-limit');
});

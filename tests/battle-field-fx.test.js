import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFile} from 'node:fs/promises';
const threeUrl=new URL('../vendor/three/three.module.js',import.meta.url).href;
const hook=registerHooks({resolve(specifier,context,next){if(specifier==='three')return {url:threeUrl,shortCircuit:true};return next(specifier,context);}});
const THREE=await import(threeUrl);
const {createFieldFx,createOutcomeFx,fieldVisualKind,decodeFlow}=await import('../src/combat/field-fx.js');
hook.deregister();
test('field sprites use one reused batch per type and release expired bursts',()=>{
 const fx=createFieldFx(),root=new THREE.Group(),grid={w:10,h:10,cell:1},centre=(i,j)=>({x:i+.5,z:j+.5});
 assert.equal(fieldVisualKind('acid'),'acid');assert.equal(fieldVisualKind('fire'),'fire');assert.equal(fieldVisualKind('unknown'),'steam');
 fx.attach(root);
 const hazard=[{i:1,j:1,type:'fire'},{i:2,j:1,type:'fire'},{i:4,j:3,type:'acid'}],smoke=[{i:4,j:5},{i:4,j:6}];
 fx.sync(grid,hazard,smoke,centre);
 assert.equal(root.children.length,3);assert.ok(root.children.every(m=>m.isInstancedMesh&&m.userData.noPick));
 assert.deepEqual(root.children.map(m=>m.count),[2,1,2]);
 const original=root.children.slice();fx.sync(grid,hazard,smoke,centre);assert.deepEqual(root.children,original);
 fx.burst('grenade_emp',{x:2,z:3},2);assert.equal(root.children.length,4);
 fx.step(.7);assert.equal(root.children.length,3);
 fx.sync(grid,[],[],centre);assert.ok(root.children.every(m=>m.count===0&&!m.visible));fx.clear();assert.equal(root.children.length,0);
});

test('four field batches keep stable buffers, only grow when needed and release once',()=>{
 const fx=createFieldFx(),root=new THREE.Group(),grid={w:5,h:2,cell:1};
 const centre=(i,j)=>({x:i+.5,z:j+.5});
 const hazards=['fire','acid','steam'].map((type,i)=>({type,i,j:0}));
 const smoke=[{i:0,j:1},{i:1,j:1},{i:2,j:1}];
 fx.attach(root);
 fx.sync(grid,[...hazards,hazards[1]],smoke,centre);
 const meshes=root.children.slice();
 assert.equal(meshes.length,4);
 assert.deepEqual(meshes.map(m=>m.count),[1,1,1,3]);
 assert.deepEqual(meshes.map(m=>m.instanceMatrix.count),[1,1,1,4]);
 assert.equal(new Set(meshes.slice(1).map(m=>m.material.uniforms.mode.value)).size,3);
 assert.equal(meshes[0].geometry.type,'BufferGeometry');
 const matrices=meshes.map(m=>m.instanceMatrix),versions=matrices.map(a=>a.version);
 for(const m of meshes){
   assert.ok(m.material.forceSinglePass&&m.material.depthTest&&!m.material.depthWrite);
   assert.equal(m.geometry.index.count,m===meshes[0]?18:m===meshes[1]?6:36);
 }
 fx.step(.25);
 fx.sync(grid,[...hazards].reverse(),[...smoke].reverse(),centre);
 meshes.forEach((m,i)=>{
   assert.equal(root.children[i],m);
   assert.equal(m.instanceMatrix,matrices[i]);
   assert.equal(m.instanceMatrix.version,versions[i]);
   assert.equal(m.material.uniforms.clock.value,.25);
 });
 let disposed=0;const watched=new Set();
 function watch(m){
   for(const res of [m,m.geometry,m.material])if(!watched.has(res)){
     watched.add(res);res.addEventListener('dispose',()=>disposed++);
   }
 }
 meshes.forEach(watch);
 fx.sync(grid,[...hazards,{type:'fire',i:3,j:0}],smoke,centre);
 assert.equal(disposed,2);
 const fire=root.getObjectByName('battle:fx:fire');
 assert.equal(fire.count,2);
 assert.equal(fire.material,meshes[0].material);
 assert.equal(fire.material.uniforms.clock.value,.25);
 watch(fire);
 for(let i=0;i<10;i++)fx.burst('grenade_thermal',centre(1,0),1);
 assert.equal(root.children.length,4+8);
 fx.step(1);
 assert.equal(root.children.length,4);
 fx.clear();fx.clear();
 assert.equal(disposed,14);
 assert.equal(root.children.length,0);
});

test('ASTRA-05V: exposed edges, clipped volumes, expiry, profile changes and recycled aerosol',()=>{
 let profile='opt';
 const fx=createFieldFx(()=>profile),root=new THREE.Group(),grid={w:3,h:2,cell:1};
 const centre=(i,j)=>({x:i+(i===2?.4:.5),z:j+.5,w:i===2?.8:1,d:1});
 const hazards=['acid','electric','steam'].map((type,i)=>({type,i,j:0,turns:1}));
 const smoke=[0,1,2].map(i=>({i,j:1,turns:2}));
 const mask=Uint8Array.of(1,1,1,1,1,1);
 const sync=()=>fx.sync(grid,hazards,smoke,centre,mask);
 const get=kind=>root.getObjectByName('battle:fx:'+kind);
 fx.attach(root);sync();
 assert.equal(root.children.length,4);
 assert.equal(get('electric').geometry.type,'PlaneGeometry');
 assert.notEqual(get('electric').material.uniforms.mode.value,get('acid').material.uniforms.mode.value);
 const gas=get('smoke'),jet=get('steam'),matrix=new THREE.Matrix4();
 assert.equal(gas.geometry.type,'BoxGeometry');
 assert.equal(gas.material.side,THREE.FrontSide);
 jet.getMatrixAt(0,matrix);
 assert.ok(Math.abs(matrix.elements[12]+matrix.elements[0]/2-2.8)<1e-6);
 assert.ok(matrix.elements[5]>1 && Math.abs(matrix.elements[13]-matrix.elements[5]/2-.025)<1e-6);
 const edge=gas.geometry.attributes.exposed;
 assert.deepEqual([...edge.array.slice(0,12)],[1,1,0,1, 0,1,0,1, 0,1,1,1]);
 const v=gas.instanceMatrix.version;
 for(const [name,count] of [['opt',5],['max',8],['ultra',8],['ultra2',8],['potato',3],['opt',5]]){
   profile=name;fx.step(.1);sync();
   assert.equal(gas.material.uniforms.samples.value,count);
   assert.equal(jet.material.uniforms.samples.value,count);
   assert.equal(gas.instanceMatrix.version,v);
   assert.equal(get('smoke'),gas);
 }
 mask[4]=0;hazards[1].turns=0;sync();
 assert.equal(gas.count,2);
 assert.deepEqual([...edge.array.slice(0,8)],Array(8).fill(1));
 assert.equal(get('electric').visible,false);
 smoke.forEach(c=>c.turns=0);sync();
 assert.equal(gas.count,0);
 fx.burst('grenade_paralytic',centre(0,0),1);
 const burst=root.getObjectByName('battle:burst:grenade_paralytic');
 assert.equal(burst.material.uniforms.mode.value,5);
 let releases=0;
 for(const r of [burst,burst.geometry,burst.material])r.addEventListener('dispose',()=>releases++);
 fx.step(1);assert.equal(burst.parent,null);
 fx.burst('grenade_smoke',centre(1,1),1);
 assert.equal(root.getObjectByName('battle:burst:grenade_smoke'),burst);
 assert.equal(burst.material.uniforms.mode.value,4);
 assert.equal(burst.material.uniforms.life.value,0);
 fx.step(1);fx.clear();fx.clear();assert.equal(releases,3);
});

test('fire heat data interpolates in space and time and loops without a frame jump',async()=>{
 const bytes=await readFile(new URL('../assets/data/fire-flow.bin',import.meta.url));
 const texture=await decodeFlow(bytes);
 const {data,width,height,depth}=texture.image;
 assert.deepEqual([width,height,depth],[256,256,96]);
 assert.equal(texture.format,THREE.RedFormat);
 assert.equal(texture.minFilter,THREE.LinearFilter);
 assert.equal(texture.wrapR,THREE.RepeatWrapping);
 const frame=width*height;
 const changes=Array.from({length:depth},(_,i)=>{
   let d=0;
   for(let k=0;k<frame;k+=17)d+=Math.abs(data[i*frame+k]-data[((i+1)%depth)*frame+k]);
   return d;
 });
 assert.ok(Math.min(...changes)>0);
 assert.ok(changes.at(-1)<changes.reduce((sum,x)=>sum+x,0)*2/depth);
 texture.dispose();
});

test('fire is a cheap matte alpha batch; no textures or room material invalidation',()=>{
 const fx=createFieldFx(),scene=new THREE.Scene(),overlay=new THREE.Group();
 const deck=new THREE.MeshStandardMaterial({roughness:.7,metalness:.5});
 const hook=deck.onBeforeCompile,key=deck.customProgramCacheKey,version=deck.version;
 scene.add(new THREE.Mesh(new THREE.PlaneGeometry(),deck),overlay);
 overlay.position.y=-3.2;fx.attach(overlay);
 const grid={w:5,h:2,cell:1,x0:0,z0:0,blocked:new Uint8Array(10)};
 const centre=(i,j)=>({x:i+.5,z:j+.5});
 const cells=[{i:0,j:0,type:'fire',turns:2},{i:1,j:0,type:'fire',turns:1}];
 const visible=new Uint8Array(10).fill(1);
 fx.sync(grid,cells,[],centre,visible);
 const fire=overlay.getObjectByName('battle:fx:fire');
 assert.equal(fire.count,2);
 assert.equal(fire.geometry.attributes.position.count,12);
 assert.equal(fire.geometry.index.count,18); // precisely six triangles per cell
 assert.equal(fire.material.side,THREE.DoubleSide);
 assert.equal(fire.material.blending,THREE.NormalBlending);
 assert.ok(fire.material.depthTest&&!fire.material.depthWrite&&fire.material.forceSinglePass);
 assert.deepEqual(Object.keys(fire.material.uniforms),['clock']);
 assert.doesNotMatch(fire.material.fragmentShader,/sampler|texture[23D]*\s*\(|reflect\s*\(|for\s*\(/);
 assert.equal(overlay.children.length,1); // no deck gloss pass, light or extra mesh
 assert.equal(deck.onBeforeCompile,hook);
 assert.equal(deck.customProgramCacheKey,key);
 assert.equal(deck.version,version);
 assert.equal(deck.roughness,.7);assert.equal(deck.metalness,.5);
 fx.step(.5);
 assert.equal(fire.material.uniforms.clock.value,.5);
 const uploaded=fire.instanceMatrix.version;
 fx.sync(grid,cells,[],centre,visible);
 assert.equal(fire.instanceMatrix.version,uploaded);
 visible[0]=0;fx.sync(grid,cells,[],centre,visible);
 assert.equal(fire.count,1);
 const m=new THREE.Matrix4();fire.getMatrixAt(0,m);
 assert.equal(m.elements[12],1.5);
 cells[1].turns=0;fx.sync(grid,cells,[],centre,visible);
 assert.ok(!fire.visible&&fire.count===0);
 assert.equal(deck.version,version);
 fx.clear();assert.equal(overlay.children.length,0);
 assert.equal(deck.onBeforeCompile,hook);assert.equal(deck.customProgramCacheKey,key);
});

test('fire stays cheap across profiles, clipping, expiry and repeated thermal bursts',()=>{
 let profile='opt';
 const fx=createFieldFx(()=>profile),scene=new THREE.Scene(),overlay=new THREE.Group();
 const mat=new THREE.MeshStandardMaterial(),version=mat.version;
 scene.add(new THREE.Mesh(new THREE.PlaneGeometry(),mat),overlay);
 fx.attach(overlay);
 const grid={w:3,h:2,cell:1};
 const centre=(i,j)=>({x:i+(i===2?.4:.5),z:j+.5,w:i===2?.8:1,d:1});
 const cells=[{i:2,j:0,type:'fire',turns:2}],visible=new Uint8Array(6).fill(1);
 const sync=()=>fx.sync(grid,cells,[],centre,visible);
 sync();
 const fire=overlay.getObjectByName('battle:fx:fire'),material=fire.material;
 const matrix=new THREE.Matrix4();fire.getMatrixAt(0,matrix);
 assert.ok(Math.abs(matrix.elements[0]-.8)<1e-6);
 assert.ok(Math.abs(matrix.elements[13]-matrix.elements[5]/2-.016)<1e-6);
 const versionBefore=material.version,uploaded=fire.instanceMatrix.version;
 for(const name of ['potato','max','opt']){
   profile=name;fx.step(.25);sync();
   assert.equal(overlay.getObjectByName('battle:fx:fire'),fire);
   assert.equal(fire.material,material);
   assert.equal(material.version,versionBefore);
   assert.equal(fire.instanceMatrix.version,uploaded);
   assert.equal(mat.version,version);
 }
 assert.equal(material.uniforms.clock.value,.75);
 fx.sync(grid,[],[],centre,visible);assert.equal(fire.visible,false);
 sync();assert.equal(overlay.getObjectByName('battle:fx:fire'),fire);
 fx.burst('grenade_thermal',centre(2,0),2);
 const burst=overlay.getObjectByName('battle:burst:grenade_thermal');
 fx.step(1);assert.equal(burst.parent,null);
 fx.burst('grenade_thermal',centre(1,0),2);
 assert.equal(overlay.getObjectByName('battle:burst:grenade_thermal'),burst);
 assert.equal(mat.version,version);
 fx.clear();assert.equal(overlay.children.length,0);
});

test('limited-oxygen thermal zone is a low matte substrate batch, not a volumetric flame',()=>{
 const fx=createFieldFx(),root=new THREE.Group(),grid={w:5,h:2,cell:1};
 const centre=(i,j)=>({x:i+.5,z:j+.5,w:1,d:1});
 const hazards=Array.from({length:5},(_,i)=>({type:'fire',i,j:0,turns:2}));
 fx.attach(root);fx.sync(grid,hazards,[],centre,new Uint8Array(10).fill(1));
 const mesh=root.getObjectByName('battle:fx:fire');
 assert.equal(root.children.length,1);
 assert.equal(mesh.count,5);
 assert.equal(mesh.geometry.index.count/3*mesh.count,30);
 assert.equal(mesh.geometry.attributes.position.count,12);
 const matrix=new THREE.Matrix4();
 for(let i=0;i<mesh.count;i++){
   mesh.getMatrixAt(i,matrix);
   assert.ok(matrix.elements[5]<=.23,'wisps stay very low, at most .22 cell units');
   assert.ok(Math.abs(matrix.elements[13]-matrix.elements[5]/2-.016)<1e-6);
 }
 assert.deepEqual([...mesh.geometry.attributes.layerKind.array],
   [0,0,0,0,.25,.25,.25,.25,1,1,1,1]);
 const g=mesh.geometry.attributes.position;
 for(let i=8;i<12;i++)assert.equal(g.getY(i),-.5,'matte scorch stays on the deck');
 assert.equal(mesh.material.blending,THREE.NormalBlending);
 assert.equal(mesh.material.depthWrite,false);
 assert.equal(mesh.material.forceSinglePass,true);
 assert.equal(mesh.castShadow,false);
 assert.deepEqual(Object.keys(mesh.material.uniforms),['clock']);
 assert.doesNotMatch(mesh.material.fragmentShader,/sampler|texture[23D]*\s*\(|reflect\s*\(|for\s*\(/);
 assert.match(mesh.material.fragmentShader,/scorched/);
 assert.match(mesh.material.fragmentShader,/incandescent/);
 const version=mesh.instanceMatrix.version;
 fx.step(.5);fx.sync(grid,hazards,[],centre);
 assert.equal(mesh.instanceMatrix.version,version);
  fx.clear();assert.equal(root.children.length,0);
});

test('field effects ignore nonfinite time and invalid bursts without poisoning batches',()=>{
 const fx=createFieldFx(),root=new THREE.Group(),grid={w:2,h:1,cell:1};
 const centre=(i,j)=>({x:i+.5,z:j+.5});
 fx.attach(root);
 fx.sync(grid,[{type:'fire',i:0,j:0,turns:1}],[],centre);
 const layer=root.children[0];
 fx.step(Infinity);assert.equal(layer.material.uniforms.clock.value,0);
 fx.step(NaN);assert.equal(layer.material.uniforms.clock.value,0);
 fx.step(.25);assert.equal(layer.material.uniforms.clock.value,.25);
 const before=root.children.length;
 fx.burst('unknown',{x:0,z:0},1);
 fx.burst('grenade_emp',{x:NaN,z:0},1);
 fx.burst('grenade_emp',{x:0,z:Infinity},1);
 fx.burst('grenade_emp',{x:0,z:0},NaN);
 fx.burst('grenade_emp',{x:0,z:0},0);
 fx.burst('grenade_emp',{x:0,z:0},-2);
 assert.equal(root.children.length,before);
 fx.burst('grenade_emp',{x:1,z:2},1);
 const burst=root.children.at(-1);
 fx.step(Infinity);fx.step(NaN);
 assert.equal(burst.material.uniforms.clock.value,.25);
 assert.equal(burst.material.uniforms.life.value,0);
 fx.step(.25);
 assert.equal(burst.material.uniforms.clock.value,.5);
 assert.ok(Math.abs(burst.material.uniforms.life.value-.25/.65)<1e-9);
 fx.step(.4);assert.equal(burst.parent,null);
 fx.clear();assert.equal(root.children.length,0);
});

test('outcome effects reject invalid targets, survive bad dt and rebuild on a new parent',()=>{
 const config={cueLimit:2,cues:{miss:{ms:300,color:'#ffffff'}}};
 const units=[{x:1,z:2},{x:NaN,z:0},{x:0,z:0}];
 const fx=createOutcomeFx(config,()=>true,u=>u),root=new THREE.Group();
 fx.emit(root,'miss',units[0]);
 fx.emit(root,'miss',units[1]);
 fx.emit(root,'miss',units[2]);
 assert.equal(root.children.length,1);
 const mesh=root.children[0];
 fx.step(0);
 assert.equal(mesh.count,2);
 fx.step(Infinity);fx.step(NaN);
 for(let i=0;i<mesh.count;i++){
  const matrix=new THREE.Matrix4();mesh.getMatrixAt(i,matrix);
  assert.ok(matrix.elements.every(Number.isFinite));
 }
 units[2].x=Infinity;fx.step(.05);assert.equal(mesh.count,1);
 fx.step(.5);assert.equal(mesh.count,0);assert.equal(mesh.visible,false);
 const next=new THREE.Group();fx.emit(next,'miss',units[0]);
 assert.equal(root.children.length,0);assert.equal(next.children.length,1);
 fx.step(.3);assert.equal(next.children[0].count,0);
 fx.emit(next,'miss',units[0]);fx.step(.1);
 const other=new THREE.Group();fx.emit(other,'miss',units[0]);
 assert.equal(next.children.length,0);assert.equal(other.children.length,1);
 fx.clear();assert.equal(other.children.length,0);
});

test('fire capacity growth retains the exact warm material, disposes replaced geometry and releases material once',()=>{
 const fx=createFieldFx(),root=new THREE.Group(),grid={w:8,h:2,cell:1};
 const centre=(i,j)=>({x:i+.5,z:j+.5});
 const hazards=Array.from({length:8},(_,i)=>({type:'fire',i,j:0,turns:2}));
 const sync=n=>fx.sync(grid,hazards.slice(0,n),[],centre);
 fx.attach(root);sync(1);
 const first=root.getObjectByName('battle:fx:fire'),material=first.material;
 const uniforms=material.uniforms,fragment=material.fragmentShader,version=material.version;
 const retired=[];let materialDisposals=0;
 material.addEventListener('dispose',()=>materialDisposals++);
 let previous=first;
 for(const count of [2,3,5]){
   const old=previous;const releases={geometry:0,mesh:0};
   old.geometry.addEventListener('dispose',()=>releases.geometry++);
   old.addEventListener('dispose',()=>releases.mesh++);
   fx.step(.25);const clock=uniforms.clock.value;sync(count);
   const grown=root.getObjectByName('battle:fx:fire');
   assert.notEqual(grown,old);assert.notEqual(grown.geometry,old.geometry);
   assert.equal(old.parent,null);assert.deepEqual(releases,{geometry:1,mesh:1});
   assert.equal(grown.material,material);assert.equal(grown.material.uniforms,uniforms);
   assert.equal(material.fragmentShader,fragment);assert.equal(material.version,version);
   assert.equal(uniforms.clock.value,clock);assert.equal(materialDisposals,0);
   assert.equal(grown.count,count);assert.equal(grown.geometry.index.count,18);
   assert.equal(grown.material.blending,THREE.NormalBlending);
   assert.ok(grown.material.depthTest&&!grown.material.depthWrite&&grown.material.forceSinglePass);
   assert.equal(root.children.length,1);retired.push(releases);previous=grown;
 }
 sync(0);assert.ok(!previous.visible);sync(5);assert.equal(root.children[0],previous);
 let finalGeometryDisposals=0;previous.geometry.addEventListener('dispose',()=>finalGeometryDisposals++);
 fx.clear();fx.clear();assert.equal(materialDisposals,1);assert.equal(finalGeometryDisposals,1);
 assert.equal(root.children.length,0);assert.ok(retired.every(r=>r.geometry===1&&r.mesh===1));
 fx.attach(root);sync(1);assert.notEqual(root.children[0].material,material);fx.clear();
 assert.equal(materialDisposals,1);assert.equal(root.children.length,0);
});

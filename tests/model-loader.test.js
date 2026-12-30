import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

registerHooks({
  resolve(spec, ctx, next) {
    const path = spec === 'three' ? 'vendor/three/three.module.js' :
      spec.startsWith('three/addons/') ? 'vendor/addons/' + spec.slice(13) : null;
    return path ? { url:new URL('../' + path,import.meta.url).href, shortCircuit:true } : next(spec,ctx);
  }
});
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
const { loadModel } = await import('../src/world/fabrics/model.js');
const { createGlb, refreshUnresolvedGlbs } = await import('../src/world/fabrics/glb.js');
const { disposeModel, isSharedResource } = await import('../src/world/fabrics/materials.js');
const { buildRoom } = await import('../src/world/builder.js');
const base = 'https://r7.invalid/assets/';
const create = url => createGlb('test',{url});
const tick = () => new Promise(resolve => setImmediate(resolve));
THREE.Cache.enabled = true; // то же состояние, что в игре после импорта player.js
globalThis.ProgressEvent ??= class extends Event { constructor(type, init) { super(type); Object.assign(this,init); } };

// Минимальный GLB с одним треугольником. Загрузка через штатные FileLoader и
// GLTFLoader, подменяется только HTTP. Разные x отличают смену файла от повтора.
function glb(x = 1) {
  const data = Buffer.from(new Float32Array([0,0,0,x,0,0,0,1,0]).buffer);
  const doc = JSON.stringify({
    asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0}}]}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[x,1,0]}],
    bufferViews:[{buffer:0,byteLength:data.length}],buffers:[{byteLength:data.length}]
  });
  const json = Buffer.from(doc.padEnd(Math.ceil(doc.length/4)*4));
  const out = Buffer.alloc(28+json.length+data.length);
  out.write('glTF');out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
  out.writeUInt32LE(json.length,12);out.write('JSON',16);json.copy(out,20);
  out.writeUInt32LE(data.length,20+json.length);out.write('BIN',24+json.length);
  data.copy(out,28+json.length);
  return out;
}
function reply(url,body,status=200) {
  const r = new Response(body,{status});
  Object.defineProperty(r,'url',{value:url});
  return r;
}
function http(t, handler) {
  const calls = [];
  t.mock.method(globalThis,'fetch',async req => {
    calls.push([req.method,req.url,req.cache]);
    return handler(req.url,calls.length);
  });
  return calls;
}
const mesh = info => info.group.getObjectByProperty('isMesh',true);
const vertex = info => mesh(info).geometry.attributes.position.getX(1);

test('IV.9-05: одна загрузка и один разбор для фабрики, прямого загрузчика и повторного входа',async t => {
  const url=base+'item.glb?v=1';
  const calls=http(t,(path,n)=>reply(path,glb(n)));
  const parse=t.mock.method(GLTFLoader.prototype,'parse');
  const a=create(url), b=createGlb('second',{url,scale:2});
  const direct=loadModel(url);
  assert.equal(direct,loadModel(url));
  const [source]=await Promise.all([direct,a.ready,b.ready]);
  assert.equal(source.source,'glb');
  assert.equal(vertex(a),1);
  assert.equal(mesh(b).geometry,mesh(a).geometry);
  assert.equal(source.group.children[0].geometry,mesh(a).geometry);
  assert.notEqual(mesh(a),mesh(b));
  assert.equal(a.group.scale.x,1);assert.equal(b.group.scale.x,2);
  assert.equal(isSharedResource(mesh(a).geometry),true);
  disposeModel(a.group);
  refreshUnresolvedGlbs();
  const c=await create(url).ready;
  assert.equal(vertex(c),1);
  assert.equal(parse.mock.callCount(),1);
  assert.deepEqual(calls,[['GET',url,'default']]);
  assert.equal(vertex(await create(base+'item.glb?v=2').ready),2);
  assert.equal(calls.length,2);
});

for (const status of [404,410]) {
  test('IV.9-05: HTTP '+status+' кешируется только для пропса, правка редактора возвращает файл',async t => {
    const url=base+'absent-'+status+'.glb';
    const warn=t.mock.method(console,'warn',()=>{});
    const calls=http(t,(path,n)=>n===1?reply(path,null,status):reply(path,glb()));
    const [a,b]=await Promise.all([create(url).ready,create(url).ready]);
    assert.ok(a.loaded && b.loaded);
    assert.equal(mesh(a),undefined);
    assert.equal(a.error,null);
    assert.equal(mesh(await create(url).ready),undefined);
    assert.equal(warn.mock.callCount(),1);
    assert.ok(warn.mock.calls[0].arguments[0].includes(String(status)));
    assert.deepEqual(calls,[['GET',url,'default']]);
    refreshUnresolvedGlbs();
    assert.equal(vertex(await create(url).ready),1);
    assert.equal(calls.length,2);
  });
}

for (const [kind,fail] of [
  ['malformed',url=>reply(url,'not a model')],
  ['network',()=>{throw new TypeError('network 404');}],
  ['503',url=>reply(url,null,503)]
]) {
  test('IV.9-05: '+kind+' не оставляет отвергнутое обещание или повреждённые байты',async t => {
    const url=base+kind+'.glb';
    const calls=http(t,(path,n)=>n===1?fail(path):reply(path,glb()));
    const a=create(url),b=create(url);
    const results=await Promise.allSettled([a.ready,b.ready]);
    assert.ok(results.every(r=>r.status==='rejected'));
    assert.equal(a.error,b.error);
    assert.ok(a.error.message.includes(url));
    assert.ok(a.error.cause);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(vertex(await create(url).ready),1);
    assert.deepEqual(calls.map(c=>c[0]),['GET','GET']);
  });
}

test('IV.9-05: 404 вложенной зависимости не превращает модель в пустой успешный пропс',async t => {
  const url=base+'external.gltf';
  const nested=Object.assign(new Error('missing buffer'),{response:reply(base+'other.bin',null,404)});
  let n=0;
  t.mock.method(GLTFLoader.prototype,'loadAsync',async()=>{
    if (++n===1) throw nested;
    return {scene:new THREE.Group()};
  });
  await assert.rejects(create(url).ready,e=>e.cause===nested);
  assert.ok((await create(url).ready).loaded);
  assert.equal(n,2);
  await assert.rejects(create(base+'unsupported.obj').ready,/unsupported\.obj/);
});

test('IV.9-05: FBX получает исходный URL, менеджер и масштаб первого вызова',async t => {
  const url=base+'prop.FBX?rev=3', manager=new THREE.LoadingManager();
  const calls=http(t,()=>{throw Error('unexpected request');});
  const loader=t.mock.method(FBXLoader.prototype,'loadAsync',async function(path){
    assert.equal(path,url);assert.equal(this.manager,manager);
    return new THREE.Group();
  });
  const [model,prop]=await Promise.all([loadModel(url,{manager,scale:2}),create(url).ready]);
  assert.equal(model.source,'fbx');
  assert.equal(prop.group.children[0].scale.x,2);
  assert.equal(loader.mock.callCount(),1);
  assert.deepEqual(calls,[]);
});

test('IV.9-05: disposeRoom не создаёт поздний клон или коллайдер, соседняя комната получает общий GLB',async t => {
  const url=base+'rooms.glb';
  let release;
  const calls=http(t,path=>new Promise(resolve=>{release=()=>resolve(reply(path,glb()));}));
  const palette={metal:'#556677',panel:'#617383',accent:'#d4a369',light:'#e8f0f6',grime:'#242629'};
  const room={id:'test',rect:{x:0,z:0,w:0,d:0},h:0,
    objects:[{id:'fixture',type:'glb',url,collider:{w:1,d:1},position:{x:2,z:1}}]};
  const old=buildRoom(room,palette,THREE);
  await tick();
  const info=old.props.fixture.userData.glb;
  disposeModel(old.group);
  const current=buildRoom(room,palette,THREE);
  const next=current.props.fixture.userData.glb;
  release();
  await Promise.all([info.ready,next.ready]);
  assert.equal(info.disposed,true);
  assert.equal(info.loaded,false);
  assert.equal(info.group.children.length,0);
  assert.equal(old.colliders.length,0);
  assert.equal(current.colliders.length,1);
  assert.equal(vertex(next),1);
  assert.equal(calls.length,1);
  disposeModel(current.group);
});

for(const status of [200,404,503]) {
  test('IV.9-05: запоздалый '+status+' не подменяет новое поколение редактора',async t=>{
    const url=base+'editor-'+status+'.glb';
    let release;
    const calls=http(t,(path,n)=>n===1?new Promise(resolve=>{
      release=()=>resolve(reply(path,status===200?glb(1):null,status));
    }):reply(path,glb(2)));
    const stale=create(url);
    await tick();
    refreshUnresolvedGlbs();
    const a=create(url),b=create(url);
    release();
    await Promise.all([stale.ready,a.ready,b.ready]);
    assert.ok(stale.disposed && !stale.loaded);
    assert.equal(stale.group.children.length,0);
    assert.equal(vertex(a),2);
    assert.equal(vertex(b),2);
    assert.equal(vertex(await create(url).ready),2);
    assert.deepEqual(calls,[['GET',url,'default'],['GET',url,'default']]);
  });
}


test('Arrival actual GLB visible mesh presents its long visual front before the effect, preserving mounted base',async t=>{
  const data=readFileSync(new URL('../assets/models/enemies/turret/turret.glb',import.meta.url));
  const url=base+'models/enemies/turret/turret.glb';
  // Actual loader, geometry, animation clips and builder; only image decoding is stubbed for Node.
  const oldSelf=globalThis.self,oldBitmap=globalThis.createImageBitmap,realFetch=globalThis.fetch;
  globalThis.self=globalThis;globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
  t.after(()=>{globalThis.self=oldSelf;globalThis.createImageBitmap=oldBitmap;});
  t.mock.method(globalThis,'fetch',async req=>{
    const path=typeof req==='string'?req:req.url;
    if(path===url)return reply(path,data);
    if(path.startsWith('blob:'))return realFetch(req);
    throw Error('unexpected request '+path);
  });
  const palette={metal:'#556677',panel:'#617383',accent:'#d4a369',light:'#e8f0f6',grime:'#242629'};
  const built=buildRoom({id:'test',rect:{x:0,z:0,w:0,d:0},h:0,objects:[]},palette,THREE);
  t.after(()=>disposeModel(built.group));
  const mount=await new Promise(resolve=>built.addEnemy({id:'arrival_turret_1',enemy:'turret',model:url,x:0,z:0,rot:.62},null,resolve));
  const model=mount.userData.enemyModel;
  assert.ok(model?.presentDirection && model.actions.fire,'actual production builder created animated presentation');
  const head=mount.getObjectByName('Turret_Head'),baseNode=mount.getObjectByName('Turret_Base');
  assert.ok(head.isMesh&&baseNode.isMesh);
  const pos=head.geometry.attributes.position,front=new THREE.Vector3(),middle=new THREE.Vector3();
  let count=0;
  for(let i=0;i<pos.count;i++)if(pos.getX(i)<-1.05){front.add(new THREE.Vector3().fromBufferAttribute(pos,i));count++;}
  assert.ok(count>10,'actual visible mesh long front vertex cluster');front.divideScalar(count);
  middle.set(0,front.y,0);
  const before=baseNode.getWorldQuaternion(new THREE.Quaternion());
  const expect=(direction)=>{
    const origin=head.localToWorld(middle.clone()),tip=head.localToWorld(front.clone());
    const vector=tip.clone().sub(origin).setY(0).normalize();
    assert.ok(vector.dot(direction)>.99,'visible mesh rather than empty marker should face the scene direction');
    assert.ok(model.muzzleWorld().distanceTo(tip)<.23,'effect origin follows the visible front of mesh');
    assert.ok(baseNode.getWorldQuaternion(new THREE.Quaternion()).angleTo(before)<1e-6);
  };
  model.presentDirection(0);expect(new THREE.Vector3(0,0,1));
  model.actions.fire.reset().play();model.mixer.update(.13);expect(new THREE.Vector3(0,0,1));
  model.presentDirection(Math.PI/2);expect(new THREE.Vector3(1,0,0));
});

test('ENV-PROP-CACHE: real GLB transport released only after parse; shared instances and room reentry reuse the template',async t=>{
  const url=base+'models/props/cocon/fixture-environment.glb?v=1';
  const unrelated=base+'models/fixture-non-environment.glb';
  const calls=http(t,path=>reply(path,glb()));
  const parse=GLTFLoader.prototype.parse, seen=[];
  t.mock.method(GLTFLoader.prototype,'parse',function(data,...args){
    for(const key of [url,unrelated])if(THREE.Cache.get(key)===data)seen.push(key);
    return parse.call(this,data,...args);
  });
  try{
    const a=create(url),b=create(url),source=loadModel(url);
    assert.equal(source,loadModel(url));
    const [loaded]=await Promise.all([source,a.ready,b.ready]);
    assert.ok(seen.includes(url),'raw bytes exist during actual parse');
    assert.equal(THREE.Cache.get(url),undefined,'raw transport released after ready');
    assert.equal(mesh(a).geometry,mesh(b).geometry);
    assert.equal(mesh(a).geometry,loaded.group.children[0].geometry);
    assert.equal(vertex(a),1);
    disposeModel(a.group);disposeModel(b.group);refreshUnresolvedGlbs();
    const c=await create(url).ready;
    assert.equal(vertex(c),1);assert.equal(mesh(c).geometry,loaded.group.children[0].geometry);
    assert.equal(await loadModel(url),loaded);
    assert.equal(calls.filter(x=>x[1]===url).length,1);
    disposeModel(c.group);
    await loadModel(unrelated);
    assert.ok(THREE.Cache.get(unrelated) instanceof ArrayBuffer,'unrelated cache intact');
  }finally{for(const key of [url,unrelated])THREE.Cache.remove(key);}
});

test('ENV-PROP-CACHE: rewritten/custom manager key is not evicted',async t=>{
  const url=base+'models/props/custom-manager.glb',actual=base+'redirect/custom-manager.glb';
  const manager=new THREE.LoadingManager();manager.setURLModifier(path=>path===url?actual:path);
  const calls=http(t,path=>reply(path,glb()));
  try{
    const model=await loadModel(url,{manager});
    assert.equal(model.source,'glb');
    assert.ok(THREE.Cache.get(actual) instanceof ArrayBuffer);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(calls.length,1);assert.equal(calls[0][1],actual);
  }finally{THREE.Cache.remove(url);THREE.Cache.remove(actual);}
});

test('ENV-PROP-CACHE: malformed prop parse retries, then retains only the successful template',async t=>{
  const url=base+'models/props/retry-environment.glb';
  const calls=http(t,(path,n)=>reply(path,n===1?'bad model bytes':glb(2)));
  try{
    await assert.rejects(create(url).ready);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(vertex(await create(url).ready),2);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(vertex(await create(url).ready),2);
    assert.equal(calls.length,2);
  }finally{THREE.Cache.remove(url);}
});

test('ENV-PROP-CACHE: retirement of an in-flight prop does not evict its replacement',async t=>{
  const url=base+'models/props/retired-environment.glb';
  let release;
  const calls=http(t,(path,n)=>n===1?new Promise(resolve=>{
    release=()=>resolve(reply(path,glb(1)));
  }):reply(path,glb(2)));
  try{
    const stale=create(url);await tick();
    refreshUnresolvedGlbs();const a=create(url),b=create(url);release();
    await Promise.all([stale.ready,a.ready,b.ready]);
    assert.ok(stale.disposed&&!stale.loaded);
    assert.equal(vertex(a),2);assert.equal(vertex(b),2);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(vertex(await create(url).ready),2);
    assert.equal(calls.length,2);
  }finally{THREE.Cache.remove(url);}
});

test('ENV-PROP-CACHE: actual Arrival checkpoint kiosk releases exactly its GLB transport bytes, clone still has real geometry',async t=>{
  const data=readFileSync(new URL('../assets/models/props/arrival-checkpoint-kiosk.glb',import.meta.url));
  const url=base+'models/props/arrival-checkpoint-kiosk.glb';
  const oldSelf=globalThis.self,oldBitmap=globalThis.createImageBitmap,realFetch=globalThis.fetch;
  globalThis.self=globalThis;globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
  t.after(()=>{globalThis.self=oldSelf;globalThis.createImageBitmap=oldBitmap;THREE.Cache.remove(url);});
  let requests=0,rawLength=0;
  t.mock.method(globalThis,'fetch',async req=>{
    const path=typeof req==='string'?req:req.url;
    if(path===url){requests++;return reply(path,data);}
    if(path.startsWith('blob:'))return realFetch(req);
    throw Error('Unexpected request '+path);
  });
  const parse=GLTFLoader.prototype.parse;
  t.mock.method(GLTFLoader.prototype,'parse',function(data,...args){
    if(THREE.Cache.get(url)===data)rawLength=data.byteLength;
    return parse.call(this,data,...args);
  });
  const a=create(url),b=create(url);
  await Promise.all([a.ready,b.ready]);
  try{
    assert.equal(rawLength,data.byteLength);assert.ok(rawLength>0);
    assert.equal(THREE.Cache.get(url),undefined);
    assert.equal(requests,1);assert.ok(a.loaded&&b.loaded);
    const g=mesh(a).geometry;assert.ok(g.attributes.position.count>3);
    assert.equal(g,mesh(b).geometry);
    disposeModel(a.group);disposeModel(b.group);
    const c=await create(url).ready;
    assert.equal(mesh(c).geometry,g);assert.equal(requests,1);disposeModel(c.group);
    console.log('Arrival checkpoint kiosk transport bytes released:',rawLength);
  }finally{disposeModel(a.group);disposeModel(b.group);}
});

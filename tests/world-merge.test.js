import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import CONFIG from '../assets/data/config.json' with { type: 'json' };

const rootUrl = new URL('../', import.meta.url);
registerHooks({
  resolve(spec, ctx, next) {
    const path = spec === 'three' ? 'vendor/three/three.module.js' :
      spec.startsWith('three/addons/') ? 'vendor/addons/' + spec.slice(13) : null;
    return path ? { url:new URL(path,rootUrl).href, shortCircuit:true } : next(spec,ctx);
  }
});
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { buildRoom } = await import('../src/world/builder.js');
const { mergeStatic } = await import('../src/world/fabrics/merge.js');
const { mergeCacheInfo, clearMergeCache } = await import('../src/world/fabrics/merge-cache.js');
const { disposeModel, markGlbTemplate, clearShared } = await import('../src/world/fabrics/materials.js');
const limits = CONFIG.graphics.merge;
const defaults = { ...limits };
test.afterEach(() => { Object.assign(limits, defaults); clearMergeCache(); });

function snapshot(group) {
  const meshes = [];
  group.traverse(m => {
    if (!m.isMesh) return;
    const g = m.geometry;
    const attrs = Object.entries(g.attributes).map(([name,a]) => [
      name,a.itemSize,a.normalized,a.array.constructor.name,
      Buffer.from(new Uint8Array(a.array.buffer,a.array.byteOffset,a.array.byteLength))
    ]);
    meshes.push({ name:m.name, parent:m.parent.name, visible:m.visible, mask:m.layers.mask,
      matrix:m.matrix.toArray(), order:m.renderOrder, cast:m.castShadow, receive:m.receiveShadow,
      material:m.material.uuid, attrs, index:g.index?.array.slice(), groups:g.groups.slice() });
  });
  return meshes;
}

test('IV.9-04 buildRoom: реальный GLB, коллайдеры и байты до и после повторного входа',async t => {
  const url = 'assets/models/props/arrival-checkpoint-kiosk.glb';
  const file = readFileSync(new URL(url,rootUrl));
  // Настоящие геометрия, иерархия, материалы и треки. Без сети, DOM и декодирования карт.
  t.mock.method(globalThis,'fetch',async () => ({status:200}));
  const loader = t.mock.method(GLTFLoader.prototype,'loadAsync',async function(path) {
    assert.ok(path.endsWith(url));
    this.register(() => ({name:'test-textures',loadTexture:async () => new THREE.Texture()}));
    return this.parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset + file.length),'');
  });
  const original = THREE.BufferGeometry.prototype.applyMatrix4;
  let transforms = 0;
  t.mock.method(THREE.BufferGeometry.prototype,'applyMatrix4',function(matrix) {
    transforms++;
    return original.call(this,matrix);
  });
  const room = { id:'test', rect:{x:0,z:0,w:0,d:0}, h:0, objects:[
    { id:'left',type:'glb',url,position:{ x:2,z:3 },interactive:true },
    { id:'right',type:'glb',url,position:{ x:-4,z:-2 },rotation:Math.PI/2,scale:1.25 }
  ] };
  const palette = { metal:'#556677',panel:'#617383',accent:'#d4a369',light:'#e8f0f6',grime:'#242629' };
  async function enter(baseline = false) {
    limits.templateCacheBytes = baseline ? 0 : defaults.templateCacheBytes;
    const built = buildRoom(room,palette,THREE);
    const { group,props } = built;
    assert.ok(props.left && props.right,built.warnings.join('\n'));
    const sibling = new THREE.Group();
    group.add(sibling);
    group.position.set(7,3,-2);
    // Сравниваем с прежним принудительным проходом по всей комнате.
    if (baseline) group.updateWorldMatrix = () => group.updateMatrixWorld(true);
    let visits = 0;
    sibling.updateMatrixWorld = () => { visits++; };
    transforms = 0;
    await Promise.all([props.left.userData.glb.ready, props.right.userData.glb.ready]);
    assert.equal(built.colliders.length,2);
    assert.ok(props.left.userData.interactive);
    assert.notEqual(props.left,props.right);
    assert.ok(props.left.userData.glb.clips.length);
    assert.notEqual(props.left.userData.glb.mixer,props.right.userData.glb.mixer);
    const result = { visits, transforms, ...built.merge.models, colliders:built.colliders, meshes:snapshot(group) };
    const merged = [];
    group.traverse(n => { if (n.isMesh && n.name.startsWith('merged:')) merged.push(n.geometry); });
    assert.ok(merged.length);
    let disposed = 0;
    for (const g of merged) g.addEventListener('dispose',() => disposed++);
    disposeModel(group);
    assert.equal(disposed,merged.length);
    result.disposed = disposed;
    return result;
  }
  const reference = await enter(true);
  const cold = await enter();
  const warm = await enter();
  assert.equal(loader.mock.callCount(),1);
  assert.equal(reference.visits,2);
  assert.equal(cold.visits + warm.visits,0);
  assert.ok(reference.transforms > 0);
  assert.ok(cold.bakedMeshes > 0);
  assert.equal(warm.transforms,0);
  assert.equal(warm.reusedMeshes,reference.bakedMeshes);
  assert.equal(warm.bakedMeshes,0);
  for (const pass of [cold,warm]) {
    assert.deepEqual(pass.colliders,reference.colliders);
    assert.deepEqual(pass.meshes,reference.meshes);
    assert.equal(pass.disposed,reference.disposed);
  }
  t.diagnostic(JSON.stringify({ baseline:reference.transforms,cold:cold.transforms,warm:warm.transforms,
    reusedMeshes:warm.reusedMeshes,disposedPerRoom:warm.disposed,cache:mergeCacheInfo() }));
});

function makeTemplate() {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial();
  const geometry = new THREE.BoxGeometry(1,2,3);
  const n = geometry.attributes.position.count;
  geometry.setAttribute('color',new THREE.Uint8BufferAttribute(new Uint8Array(n*3).fill(128),3,true));
  geometry.setAttribute('tangent',new THREE.Float32BufferAttribute(new Float32Array(n*4).fill(.5),4));
  for (const x of [-1,1]) {
    const part = new THREE.Mesh(geometry,material);
    part.position.x = x;
    group.add(part);
  }
  markGlbTemplate(group);
  return group;
}
function instance(source, edit) {
  const root = source.clone();
  root.userData.glb = { clips:[] };
  edit?.(root);
  const stats = mergeStatic(root);
  return {root,stats,mesh:root.children[0]};
}

test('IV.9-04: правки редактора и версии атрибутов, независимость комнат и материалов', () => {
  const source = makeTemplate();
  const first = instance(source);
  const expected = snapshot(first.root);
  first.mesh.geometry.attributes.position.setX(0,999);
  const second = instance(source);
  assert.equal(second.stats.reusedMeshes,2);
  assert.deepEqual(snapshot(second.root),expected);
  assert.notEqual(first.mesh.geometry,second.mesh.geometry);
  const changed = new THREE.MeshStandardMaterial({color:0x567890});
  const profile = instance(source,root => {
    for (const node of root.children) { node.material = changed; node.castShadow = true; }
  });
  assert.equal(profile.stats.reusedMeshes,2);
  assert.equal(profile.mesh.material,changed);
  assert.equal(profile.mesh.castShadow,true);
  assert.equal(instance(source,r => { r.children[0].position.x += 1e-9; }).stats.bakedMeshes,2);
  assert.equal(instance(source,r => { r.children.reverse(); }).stats.bakedMeshes,2);
  const g = source.children[0].geometry;
  g.attributes.position.setX(0,8);
  g.attributes.position.needsUpdate = true;
  const modified = instance(source);
  assert.equal(modified.stats.bakedMeshes,2);
  assert.notDeepEqual(snapshot(modified.root),expected);
  g.setAttribute('color',g.attributes.color.clone());
  assert.equal(instance(source).stats.bakedMeshes,2);
  g.index.needsUpdate = true;
  assert.equal(instance(source).stats.bakedMeshes,2);
  assert.equal(instance(makeTemplate()).stats.bakedMeshes,2);
  clearShared();
  assert.deepEqual(mergeCacheInfo(),{bytes:0,entries:0});
  assert.equal(instance(source).stats.reusedMeshes,0);
});

test('IV.9-04: интерактивные узлы, маски, отражённые детали и треки не попадают в общую геометрию', () => {
  const source = makeTemplate();
  instance(source);
  for (const exclude of [
    m => { m.userData.noMerge = true; },
    m => { m.userData.interactive = true; },
    m => { m.scale.x = -1; },
    m => { m.layers.set(2); },
    m => { m.visible = false; },
    (m,r) => { m.name = 'Leaf'; r.userData.glb.clips = [{tracks:[{name:'Leaf.position'}]}]; }
  ]) {
    const {root,stats} = instance(source,r => exclude(r.children[0],r));
    assert.equal(root.children.length,2);
    assert.equal(stats.reusedMeshes,0);
  }
});

test('IV.9-04: вытеснение по объёму и числу записей не затрагивает живые буферы', () => {
  const source = makeTemplate();
  limits.templateCacheEntries = 2;
  const live = instance(source);
  const before = snapshot(live.root);
  const at = x => instance(source,r => { r.children[0].position.x = x; });
  at(2);
  assert.equal(at(-1).stats.reusedMeshes,2);
  at(3);
  assert.equal(mergeCacheInfo().entries,2);
  assert.equal(at(2).stats.bakedMeshes,2);
  assert.deepEqual(snapshot(live.root),before);
  clearMergeCache();
  limits.templateCacheBytes = 1;
  assert.equal(at(-1).stats.bakedMeshes,2);
  assert.equal(at(-1).stats.bakedMeshes,2);
  assert.deepEqual(mergeCacheInfo(),{bytes:0,entries:0});
});

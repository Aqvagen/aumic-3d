/* tests/world-interactive.test.js · единая политика интерактивности (правило в
   ./builder.js), клон скиннед-модели (./skinned.js), свет без узла lighting3,
   типы стен, двери с состоянием и препятствия боя (cover/obstacle/barrier).
   Запуск: node --test tests/
   Импортируется боевой код: src/world/builder.js, src/world/lighting3.js,
   src/world/skinned.js, src/world/fabrics/wall.js. Three лежит в vendor/ и в
   браузере подключён importmap-ом («three», «three/addons/»); в Node импортной
   карты нет, поэтому те же адреса подставляются хуком разрешения — боевой код
   не правится.
   Фабрики пропсов рисуют текстуры через document.createElement('canvas'), а в
   Node DOM нет: ниже заглушка канваса, которая ничего не рисует. Проверяются
   поля узлов и клонов, а не картинка. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, openSync, readSync, closeSync, existsSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const MATS = JSON.parse(readFileSync(new URL('assets/data/materials.json', ROOT), 'utf8'));
const TEX = JSON.parse(readFileSync(new URL('assets/data/textures.json', ROOT), 'utf8'));

test('GrailOS из loc_main запускает проверку только при совпадении тега и события', async () => {
  const { isCheckTerminal } = await import('../src/data.js');
  const arrival = JSON.parse(readFileSync(new URL('assets/data/world/arrival.json', ROOT), 'utf8'));
  const room = arrival.rooms.find(r => r.id === 'loc_main');
  const terminal = room.objects.find(p => p.id === 'main_term');
  assert.equal(isCheckTerminal(terminal.id, terminal), true);
  assert.equal(isCheckTerminal(terminal.id, { ...terminal, event: 'terminal:other' }), false);
  assert.equal(isCheckTerminal('other', { ...terminal, event: 'terminal:other' }), false);
});

registerHooks({
  resolve(spec, context, next) {
    if (spec === 'three') return { url: new URL('vendor/three/three.module.js', ROOT).href, shortCircuit: true };
    if (spec.startsWith('three/addons/')) {
      return { url: new URL('vendor/addons/' + spec.slice('three/addons/'.length), ROOT).href, shortCircuit: true };
    }
    return next(spec, context);
  }
});

/* ── заглушка канваса: 2d-контекст, у которого есть любые методы ────────── */
const GRADIENT = { addColorStop() {} };
function ctxOf() {
  const own = {};
  return new Proxy(own, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'createLinearGradient' || key === 'createRadialGradient') return () => GRADIENT;
      if (key === 'measureText') return () => ({ width: 8 });
      if (key === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      /* нормал-мапы читают карту высоты через getImageData и пишут через
         createImageData: заглушка отдаёт те же 4 байта, картинка не нужна */
      if (key === 'createImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return () => {};
    },
    set(target, key, value) { target[key] = value; return true; }
  });
}
/* Document в Node нет, а боевой код его спрашивает (канвас текстур, i18n на
   загрузке): заглушка отдаёт пустые выборки и 2d-контекст, который ничего не
   рисует. Проверяются поля узлов и клонов, а не картинка. */
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctxOf() }),
  querySelectorAll: () => [],
  querySelector: () => null,
  getElementById: () => null,
  addEventListener() {},
  documentElement: {}
};

const THREE = await import('three');
const { buildRoom } = await import('../src/world/builder.js');
const { setupLighting3 } = await import('../src/world/lighting3.js');
const { cloneModel, cloneSkinned, hasSkinned } = await import('../src/world/skinned.js');
const { createWall } = await import('../src/world/fabrics/wall.js');
const { disposeModel, markGlbTemplate } = await import('../src/world/fabrics/materials.js');
const { createCutaway } = await import('../src/world/index.js');
const { linkedSignage, planWayfinding, paintAtlas, addWayfindingMesh, bindDoorSign } = await import('../src/world/wayfinding.js');
const { createPlayer, inspectCharacterRig, compareCharacterRigs } = await import('../src/world/player.js');

// Читаем только JSON-чанк. Геометрия и текстуры персонажей для проверки
// иерархии и исходных локальных преобразований не нужны.
function rigHeader(url, asLibrary = false) {
  const file = openSync(new URL(url, ROOT), 'r');
  try {
    const head = Buffer.alloc(20);
    readSync(file, head);
    const chunk = Buffer.alloc(head.readUInt32LE(12));
    readSync(file, chunk);
    const { nodes, scenes, scene, skins, meshes, animations } = JSON.parse(chunk.toString());
    assert.ok(asLibrary || skins?.length, 'character model must have an actual skin');
    const joints = new Set(skins?.[0]?.joints || []);
    function build(index) {
      const src = nodes[index];
      const node = !asLibrary && joints.has(index) ? new THREE.Bone() : new THREE.Object3D();
      node.name = (src.name || '').replaceAll(':', '');
      if (src.rotation) node.quaternion.fromArray(src.rotation);
      if (src.translation) node.position.fromArray(src.translation);
      if (src.scale) node.scale.fromArray(src.scale);
      for (const child of src.children || []) node.add(build(child));
      return node;
    }
    const group = new THREE.Group();
    for (const root of scenes[scene ?? 0].nodes) group.add(build(root));
    return { group, names: new Set((animations || []).map(a => a.name)), skinCount:skins?.length||0, meshCount:meshes?.length||0 };
  } finally { closeSync(file); }
}

test('ASTRA-02: контракт Mixamo 41, 4 персонажа и SolTrans, проверка базиса кисти', async () => {
  const { CHARACTERS, LOOKS } = await import('../src/data.js');
  const noa = CHARACTERS.noa;
  const body = rigHeader(noa.model.url);
  assert.ok(body.skinCount>0 && body.meshCount>0, 'current Noah is a skinned visible model');
  assert.notEqual(noa.model.url,noa.clipLibrary,'body and shared animation file must be distinct');
  assert.equal(noa.clipLibrary,'./assets/models/GG_CLIPS_ONLY.glb');
  assert.equal(body.names.size,0,'current Noah intentionally uses external animation library');
  const library = rigHeader(noa.clipLibrary,true), {group,names}=library;
  assert.equal(library.skinCount,0);assert.equal(library.meshCount,0);
  const source = inspectCharacterRig(group);
  assert.equal(source.joints.size,41);assert.deepEqual(source.errors,[]);
  const files = new Map([[noa.clipLibrary,library],[noa.model.url,body]]);
  const verifyClips=def=>{for(const spec of Object.values(def.anims)){
    const [file,id]=spec.split('#');
    if(!files.has(file))files.set(file,rigHeader(file,true));
    assert.ok(files.get(file).names.has(id),spec);
  }};
  assert.deepEqual(compareCharacterRigs(source,inspectCharacterRig(body.group)).errors,[],noa.model.url);
  verifyClips(noa);
  for (const clip of ['walk','idle_anim2','turn_left_90','peace_nod','peace_sit_idle','melee_slash','aim','fire','death_anim2']) assert.ok(names.has(clip), clip);
  for (const def of [CHARACTERS.uni7, CHARACTERS.guard, CHARACTERS.neon_assault, LOOKS.soltrans, LOOKS.fractal]) {
    const model = rigHeader(def.model.url);
    const target = inspectCharacterRig(model.group);
    assert.deepEqual(compareCharacterRigs(source, target).errors, [], def.model.url);
    files.set(def.model.url,model);
    verifyClips(def);
    target.joints.get('lefthand').rotateX(.1);
    assert.deepEqual(compareCharacterRigs(source, target).errors, ['axis:lefthand']);
    target.joints.get('leftarm').add(target.joints.get('lefthand'));
    assert.ok(inspectCharacterRig(model.group).errors.includes('parent:lefthand'));
  }
});

test('ASTRA-02: общий источник без mesh, независимые позы, смена слота и подъём ×2', async t => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { CHARACTERS } = await import('../src/data.js');
  const source = rigHeader(CHARACTERS.noa.model.url, true).group;
  const target = rigHeader(CHARACTERS.uni7.model.url).group;
  const body = new THREE.Mesh(new THREE.BoxGeometry(1,2,1), new THREE.MeshBasicMaterial());
  body.position.y = 1;
  target.add(body);
  const rotations = [0,0,0,1, 0,0,1,0];
  const animations = ['idle_anim2','walk','run_anim2','rifle_walk','rifle_run','aim','fire','death_anim2','crouch_in','crouch_idle','crouch_out','cover_idle','turn_left_90'].map(name =>
    new THREE.AnimationClip(name, 1, [
      new THREE.QuaternionKeyframeTrack('mixamorigHead.quaternion', [0,1], rotations),
      new THREE.VectorKeyframeTrack('mixamorigLeftHand.position', [0,1], [0,1,2,3,4,5]),
      new THREE.VectorKeyframeTrack('mixamorigHips.position', [0,1], [0,0,0,1,2,3])
    ]));
  const load = t.mock.method(GLTFLoader.prototype, 'loadAsync', async url =>
    url === 'test-library.glb' ? { scene: source, animations } : { scene: target, animations: [] });
  const def = { model: { url: 'test-body.glb', height: 1.9 }, clipLibrary: 'test-library.glb' };
  function make() {
    return new Promise(resolve => {
      const ctl = createPlayer({ def, marks: false, onReady: () => resolve(ctl) });
      ctl.setEquipment(null, null, 'handL');
      ctl.setCombat(true);
    });
  }
  const [a,b] = await Promise.all([make(), make()]);
  assert.equal(load.mock.callCount(), 2);
  assert.equal(a.kind, 'fbx');
  assert.notEqual(a.mixer, b.mixer);
  assert.notEqual(a.model, b.model);
  const ref = inspectCharacterRig(source), dest = inspectCharacterRig(target);
  const hand = a.model.getObjectByName('mixamorigLeftHand');
  const head = a.model.getObjectByName('mixamorigHead');
  const p = a.root.position.clone(), scale = a.model.scale.clone();
  a.setLocomotion('walk');
  a.update(.5, { anim: 1 });
  assert.ok(head.quaternion.angleTo(b.model.getObjectByName('mixamorigHead').quaternion) > .1);
  assert.ok(hand.position.equals(dest.joints.get('lefthand').position));
  const hips = a.model.getObjectByName('mixamorigHips');
  assert.ok(Math.abs(hips.position.z - dest.joints.get('hips').position.z - 1.5 * dest.leg / ref.leg) < .001);
  assert.equal(hips.position.x, Math.fround(dest.joints.get('hips').position.x));
  a.setLocomotion('idle');
  a.act('turn', { direction: -1 });
  a.update(1);
  a.setLocomotion('cover');
  a.update(1);
  assert.equal(a.motionState, 'cover');
  a.setPlaybackRate(2);
  assert.equal(a.act('death', { hold: true }), .5);
  a.update(1);
  a.setLocomotion('run');
  assert.equal(a.act('fire'), 0);
  assert.equal(a.motionState, 'death');
  assert.ok(a.act('revive') > 0);
  a.update(2, { anim: 0 });
  assert.equal(a.motionState, 'revive');
  a.update(1);
  assert.equal(a.motionState, 'idle');
  assert.ok(a.root.position.equals(p) && a.model.scale.equals(scale));
  // Combat locomotion uses the named two-handed stance clips and falls
  // back to neutral clips for other stances. Inspect actual active actions.
  a.setEquipment('pulserifle', null, 'handR');
  a.setCombat(true);
  a.setLocomotion('crouch');
  // While armed, enter the authored combat hold directly, not the generic
  // transition whose wrist pose is incompatible with the rifle.
  assert.equal(a.motionState, 'crouch');
  assert.ok(a.mixer._actions.some(x => x.getClip().name === 'crouch_idle' && x.isRunning()));
  assert.ok(a.model.getObjectByName('socket:rifle'));
  a.setLocomotion('cover');
  assert.equal(a.motionState, 'cover');
  a.setLocomotion('idle');
  assert.equal(a.motionState, 'aim');
  assert.ok(a.model.getObjectByName('socket:rifle'));
  a.setLocomotion('walk');
  a.update(.5);
  assert.ok(a.mixer._actions.some(x => x.getClip().name === 'rifle_walk' && x.isRunning()));
  a.setLocomotion('run');
  a.update(.5);
  assert.ok(a.mixer._actions.some(x => x.getClip().name === 'rifle_run' && x.isRunning()));
  a.setCombat(false);
  a.setLocomotion('walk');
  a.update(.5);
  assert.ok(a.mixer._actions.some(x => x.getClip().name === 'walk' && x.isRunning()));
  a.setLocomotion('idle');
  a.setCombat(true);
  a.setEquipment('cfsting', 'shockneedler', 'handL');
  assert.ok(a.muzzleWorld()?.isVector3);
  assert.equal(b.muzzleWorld(), null);
  a.setEquipment('cfsting', 'shockneedler', 'handR');
  assert.ok(a.model.getObjectByName('socket:blade'));
  a.act('use', { itemId: 'medkit' });
  assert.ok(a.model.getObjectByName('socket:medkit'));
  a.update(1);
  assert.ok(a.model.getObjectByName('socket:blade'));
  a.act('hit');
  a.setLocomotion('run');
  assert.equal(a.motionState, 'hit');
  a.update(1);
  assert.equal(a.motionState, 'run');
  a.setLocomotion('idle');
  a.gesture('shake');
  assert.equal(a.motionState, 'shake');
  await new Promise(resolve => {
    a.onReady = resolve;
    a.setLook(def, 'test');
  });
  assert.ok(a.model.getObjectByName('socket:blade'));
  a.dispose();
  assert.ok(b.act('fire') > 0);
  b.update(.25);
  b.dispose();
});

test('ASTRA GLB: clip-only', async t => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { LOOKS } = await import('../src/data.js');
  const configured = LOOKS.soltrans.clipLibrary;
  assert.ok(configured && Object.values(LOOKS.soltrans.anims).every(spec => spec.startsWith(configured + '#')));
  const bytes = readFileSync(process.env.ASTRA_CLIPS_GLB || new URL(configured, ROOT));
  const library = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  assert.equal(library.animations.length, 81);
  for(const [name,duration] of [["peace_agree", 4.7], ["peace_press_button", 3.25], ["peace_talk_female", 5.933], ["peace_point", 2.767], ["peace_shrug", 2.017], ["peace_sit_talk", 5.017], ["peace_floor_pickup", 3.85]]){
    const clip=library.animations.find(a=>a.name===name);
    assert.ok(clip && Math.abs(clip.duration-duration)<.05,name);
    assert.equal(clip.tracks.length,123,name);
  }
  for(const [name,duration] of [['peace_sit_to_type',1.2],['peace_typing',16.467],['peace_type_to_sit',.95]]){
    const clip=library.animations.find(a=>a.name===name);
    assert.ok(clip && Math.abs(clip.duration-duration)<.05,name);
    assert.equal(clip.tracks.length,123,name);
  }
  const terminal=library.animations.find(a=>a.name==='peace_terminal_code');
  const talk=library.animations.find(a=>a.name==='peace_talk_stand');
  assert.ok(terminal && Math.abs(terminal.duration-7.533)<.05);
  assert.ok(talk && Math.abs(talk.duration-3.967)<.05);
  assert.ok(terminal.tracks.length===123 && talk.tracks.length===123);
  library.scene.traverse(n => assert.ok(!n.isMesh));
  const target = rigHeader(LOOKS.soltrans.model.url).group;
  target.add(new THREE.Mesh(new THREE.BoxGeometry(1,2,1), new THREE.MeshBasicMaterial()));
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url =>
    url === 'exported-library.glb' ? library : { scene: target, animations: [] });
  const def = { model: { url: 'guard-test.glb' }, clipLibrary: 'exported-library.glb' };
  const ctl = await new Promise(resolve => {
    const actor = createPlayer({ def, marks: false, onReady: () => resolve(actor) });
  });
  assert.equal(ctl.kind, 'fbx');
  const joint = ctl.model.getObjectByName('mixamorigLeftLeg');
  const before = joint.quaternion.clone();
  ctl.setLocomotion('walk');
  ctl.update(.4);
  assert.ok(joint.quaternion.angleTo(before) > .01);
  ctl.setLocomotion('idle');
  for (const key of ['aim','fire','melee','hit','death','revive']) {
    assert.ok(ctl.act(key) > 0, key);
    ctl.update(.3);
    assert.ok(Number.isFinite(joint.quaternion.w));
  }
  ctl.update(2);
  assert.equal(ctl.motionState, 'idle');
  ctl.dispose();
});

test('контакт с палубой переживает смену облика, не влияет на выбор и габариты NPC', async t => {
  // Пустой url запускает штатную процедурную подмену без сети.
  t.mock.method(console, 'warn', () => {});
  const def = { id: 'test', model: { url: '' } };
  let npc;
  await new Promise(resolve => { npc = createPlayer({ def, marks: false, onReady: resolve }); });
  const shadow = npc.contact;
  assert.ok(shadow.visible && !npc.marks);
  assert.equal(shadow.material.depthWrite, false);
  npc.root.position.set(2, -3.2, 1);
  npc.root.updateMatrixWorld(true);
  const p = shadow.getWorldPosition(new THREE.Vector3());
  assert.ok(Math.abs(p.y + 3.2 - shadow.position.y) < 1e-6);
  assert.deepEqual(new THREE.Box3().setFromObject(npc.root), new THREE.Box3().setFromObject(npc.model));
  const ray = new THREE.Raycaster(p.setY(0), new THREE.Vector3(0, -1, 0));
  assert.equal(ray.intersectObject(shadow).length, 0);
  await new Promise(resolve => {
    npc.onReady = resolve;
    npc.setLook(def, 'test');
    assert.equal(shadow.visible, false);
  });
  assert.ok(shadow.visible);
  assert.equal(npc.root.children.filter(c => c.name === shadow.name).length, 1);
  const geometry = t.mock.method(shadow.geometry, 'dispose');
  const material = t.mock.method(shadow.material, 'dispose');
  const texture = t.mock.method(shadow.material.map, 'dispose');
  disposeModel(npc.root);
  assert.equal(geometry.mock.callCount(), 1);
  assert.equal(material.mock.callCount(), 1);
  assert.equal(texture.mock.callCount(), 0);
});

/* палитра модуля — те же имена, что ждёт fabrics/materials.js: цвета берутся
   из данных (materials.json), в тесте своих чисел нет */
const PALETTE = {
  metal: MATS.palette.ship, panel: MATS.palette.neonDark, accent: MATS.palette.amber,
  light: MATS.palette.lampSoft, grime: MATS.palette.black
};

/* комната без геометрии: пол и стены в этих проверках не нужны */
function roomWith(objects) {
  return { id: 'test', rect: { x: 0, z: 0, w: 0, d: 0 }, h: 0, objects: objects || [] };
}
function crate(over) {
  return Object.assign({ id: 'crate_1', type: 'crate', position: { x: 1, z: 1 } }, over || {});
}

/* ── интерактивность: одно правило, флаг на узле ────────────────────────── */

test('объект без полей взаимодействия флага не получает: не подсвечивается и не жмётся', () => {
  const built = buildRoom(roomWith([crate()]), PALETTE, THREE);
  const node = built.props.crate_1;
  assert.ok(node);
  assert.notEqual(node.userData.interactive, true);
  assert.equal(node.userData.tag, undefined);
});

test('interactive: true и event/gives/motion помечают узел флагом и тегом', () => {
  const cases = [
    { interactive: true },
    { event: 'quest_start' },
    { gives: 'keycard1' },
    { motion: { type: 'spin' } },
    { anim: { actions: [{ clip: 'open', mode: 'toggle' }] } }
  ];
  for (const fields of cases) {
    const built = buildRoom(roomWith([crate(fields)]), PALETTE, THREE);
    const node = built.props.crate_1;
    assert.equal(node.userData.interactive, true, JSON.stringify(fields));
    assert.equal(node.userData.tag, 'crate_1', JSON.stringify(fields));
  }
});

test('явный запрет interactive: false главнее события: флага и тега нет', () => {
  const built = buildRoom(roomWith([crate({ interactive: false, event: 'quest_start' })]), PALETTE, THREE);
  const node = built.props.crate_1;
  assert.notEqual(node.userData.interactive, true);
  assert.equal(node.userData.tag, undefined);
});

test('объект без id получает ключ «type#index» тегом и флаг взаимодействия', () => {
  const built = buildRoom(roomWith([
    { type: 'crate', position: { x: 2, z: 2 }, motion: { type: 'sway' } }
  ]), PALETTE, THREE);
  const node = built.props['crate#0'];
  assert.ok(node);
  assert.equal(node.userData.interactive, true);
  assert.equal(node.userData.tag, 'crate#0');
});

/* ── клон скиннед-модели: свой скелет у каждой копии ────────────────────── */

function skinnedModel() {
  const bone = new THREE.Bone();
  bone.name = 'root';
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.add(bone);
  mesh.bind(new THREE.Skeleton([bone]));
  const root = new THREE.Group();
  root.add(mesh);
  return { root, mesh, bone };
}

test('скиннед-шаблон: две копии получают свои скелеты и кости, а не общий скелет', () => {
  const { root, mesh, bone } = skinnedModel();
  assert.equal(hasSkinned(root), true);
  const a = cloneModel('a.glb', root);
  const b = cloneModel('a.glb', root);
  const aMesh = a.children[0], bMesh = b.children[0];
  assert.equal(aMesh.isSkinnedMesh, true);
  assert.notEqual(aMesh.skeleton, mesh.skeleton);
  assert.notEqual(bMesh.skeleton, aMesh.skeleton);
  assert.notEqual(aMesh.skeleton.bones[0], bone);
  assert.notEqual(bMesh.skeleton.bones[0], aMesh.skeleton.bones[0]);
  /* кость копии — из её же дерева: анимация одной копии не трогает другую */
  assert.equal(aMesh.skeleton.bones[0], aMesh.children[0]);
  assert.equal(bMesh.skeleton.bones[0], bMesh.children[0]);
});

test('снятие скиннед-копии освобождает её boneTexture, оставляя ресурсы шаблона', () => {
  const { root, mesh } = skinnedModel();
  mesh.material.map = new THREE.Texture();
  markGlbTemplate(root);
  const clone = cloneModel('hero.glb', root);
  const skeleton = clone.children[0].skeleton;
  skeleton.computeBoneTexture();
  let freed = 0;
  skeleton.boneTexture.addEventListener('dispose', () => freed++);
  for (const shared of [mesh.geometry, mesh.material, mesh.material.map]) {
    shared.addEventListener('dispose', () => assert.fail('освободился общий ресурс модели'));
  }
  disposeModel(clone);
  assert.equal(freed, 1);
  assert.equal(skeleton.boneTexture, null);
});

test('модель без скелета клонируется обычным клоном: геометрия общая', () => {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const root = new THREE.Group();
  root.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial()));
  assert.equal(hasSkinned(root), false);
  const copy = cloneModel('box.glb', root);
  assert.notEqual(copy, root);
  assert.equal(copy.children[0].geometry, geo);
});

test('cloneSkinned не бросает на копии обычного узла', () => {
  const root = new THREE.Group();
  root.add(new THREE.Object3D());
  const copy = cloneSkinned(root);
  assert.equal(copy.children.length, 1);
});

/* ── свет без узла lighting3: комната собирается тёмной ──────────────────── */

test('без узла lighting3 свет не ставится, но результат той же формы', () => {
  const scene = new THREE.Scene();
  const room = roomWith([]);
  for (const cfg of [null, undefined]) {
    const made = setupLighting3(scene, room, {}, cfg, THREE, 0);
    assert.deepEqual(made.lights, []);
    assert.equal(made.exposure, null);
    assert.equal(typeof made.dispose, 'function');
    made.dispose();
  }
  assert.equal(scene.children.length, 0);
});

/* ── типы стен: поле style ──────────────────────────────────────────────── */

const STYLES = TEX.fabrics.wall.styles;

function wallOf(style) {
  return createWall({ w: 4, h: 3, palette: PALETTE, axis: 'x', style: style });
}

test('стена: тип glass — прозрачный MeshPhysicalMaterial без преломления', () => {
  const wall = wallOf('glass');
  const body = wall.getObjectByName('wall-body');
  assert.ok(body);
  assert.equal(Array.isArray(body.material), false);   // у стекла одна поверхность на все грани
  assert.equal(body.material.isMeshPhysicalMaterial, true);
  assert.equal(body.material.transparent, true);
  assert.equal(body.material.opacity, STYLES.glass.material.opacity);
  assert.equal(body.material.transmission, STYLES.glass.material.transmission);
  assert.equal(body.castShadow, false);                // тень от стекла не рисуется
});

test('стена: bulkhead толще metal, и у него есть рёбра жёсткости', () => {
  const depth = (group) => {
    const box = new THREE.Box3().setFromObject(group);
    return box.max.z - box.min.z;
  };
  const metal = wallOf('metal');
  const bulkhead = wallOf('bulkhead');
  assert.ok(depth(bulkhead) > depth(metal));
  assert.ok(bulkhead.children.some((child) => child.name === 'wall-rib'));
  assert.equal(metal.children.some((child) => child.name === 'wall-rib'), false);
});

test('стена: тип по умолчанию и незнакомый тип', () => {
  /* без style собирается тип styleDefault из данных */
  const plain = createWall({ w: 2, h: 2, palette: PALETTE });
  assert.equal(plain.userData.style, TEX.fabrics.wall.styleDefault);
  assert.throws(() => wallOf('нет-такого'), /style/);
});

/* ── дверь в перегородке: состояние и препятствие ────────────────────────── */

function roomBox(objects) {
  return { id: 'test', rect: { x: 0, z: 0, w: 10, d: 10 }, h: 3, floor: 'plate', objects: objects || [] };
}

test('настил и переборки: размеры в метрах, локальные карты и общий линейный атлас', () => {
  const room = roomBox();
  const { group } = buildRoom(room, PALETTE, THREE);
  const floor = group.getObjectByName('floor-surface');
  const wall = group.getObjectByName('wall:n').getObjectByName('wall-body');
  let variation;
  for (const [mesh, material, filename, scale] of [
    [floor, floor.material, 'r7-deck.webp', 4],
    [wall, wall.material[4], 'r7-wall.webp', 3]
  ]) {
    const uv = mesh.geometry.attributes.uv;
    const maxU = Math.max(...Array.from({ length: uv.count }, (_, i) => uv.getX(i)));
    assert.ok(Math.abs(maxU - room.rect.w / scale) < 1e-5);
    const bytes = readFileSync(new URL('assets/img/' + filename, ROOT));
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.equal(material.map.name, filename);
    assert.equal(material.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(material.map.wrapS, THREE.RepeatWrapping);
    assert.equal(material.map.wrapT, THREE.RepeatWrapping);
    assert.equal(material.bumpMap.colorSpace, THREE.NoColorSpace);
    assert.equal(material.bumpMap, material.roughnessMap);
    assert.equal(material.bumpMap, material.metalnessMap);
    const shader = { ...THREE.ShaderLib.standard, uniforms: {} };
    material.onBeforeCompile(shader);
    assert.match(shader.vertexShader, /vPanelUv = /);
    assert.match(shader.fragmentShader, /texture2D\(panelVariation,/);
    assert.doesNotMatch(shader.fragmentShader, /#include <(roughness|metalness)map_fragment>/);
    assert.match(shader.fragmentShader, /#include <normal_fragment_maps>/);
    const mask = shader.uniforms.panelVariation.value;
    assert.equal(mask.colorSpace, THREE.NoColorSpace);
    assert.equal(mask.wrapS, THREE.RepeatWrapping);
    assert.equal(mask.wrapT, THREE.RepeatWrapping);
    assert.notEqual(mask, material.bumpMap);
    if (variation) assert.equal(mask, variation);
    variation = mask;
    material.bumpMap.addEventListener('dispose', () => assert.fail('освободилась общая карта'));
  }
  const { tiles, size } = TEX.fabrics.floor.surface.variation;
  assert.ok(tiles > 1);
  const data = variation.image.data;
  const stride = size * 4 / tiles;
  for (const channel of [0, 2]) {
    assert.ok(data.subarray(0, stride).some((v, i) => i % 4 === channel && v !== data[i + stride]));
  }
  variation.addEventListener('dispose', () => assert.fail('освободилась общая карта плёнки'));
  disposeModel(group);
});

test('срез стен и подгруженных дверей меняется с камерой и сохраняет порог и коллайдеры', async () => {
  const room = roomBox();
  const built = buildRoom(room, PALETTE, THREE);
  const colliders = structuredClone(built.colliders);
  const south = built.group.getObjectByName('wall:s').getObjectByName('wall-body');
  const north = built.group.getObjectByName('wall:n').getObjectByName('wall-body');
  const door = new THREE.Group();
  door.position.z = room.rect.d / 2;
  built.group.add(door);
  const leaf = south.clone();
  const sill = leaf.clone();
  sill.name = 'door-threshold';
  const ready = Promise.resolve().then(() => door.add(leaf, sill));
  door.userData.glb = { ready };
  room.objects.push({ type: 'door', id: 'test_door' });
  built.props.test_door = door;
  const update = createCutaway(room, built, new THREE.Scene());
  const camera = new THREE.OrthographicCamera();
  camera.position.set(0, 8, 8);
  camera.lookAt(0, 0, 0);
  update(camera, []);
  assert.equal(south.layers.mask, 0);
  assert.equal(north.layers.mask, 1);
  await ready;
  update(camera, []);
  assert.equal(door.children[0].layers.mask, 0);
  assert.equal(door.children[1].layers.mask, 1);
  camera.position.z *= -1;
  camera.lookAt(0, 0, 0);
  update(camera, []);
  assert.equal(north.layers.mask, 0);
  assert.equal(south.layers.mask, 1);
  assert.equal(door.children[0].layers.mask, 1);
  assert.deepEqual(built.colliders, colliders);
});

test('loc_main: после загрузки шкаф уступает спутнику, цоколь доступен для клика', async () => {
  const room = roomBox([{ type: 'library', id: 'cabinet' }]);
  room.id = 'loc_main';
  const group = new THREE.Group(), cabinet = new THREE.Group();
  group.add(cabinet);
  cabinet.position.z = 1;
  const body = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.5));
  body.position.y = 1;
  const foot = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.5));
  foot.position.y = 0.05;
  const ready = Promise.resolve().then(() => cabinet.add(body, foot));
  cabinet.userData.glb = { ready };
  const update = createCutaway(room, { group, props: { cabinet } }, new THREE.Scene());
  await ready;
  const camera = new THREE.OrthographicCamera();
  camera.position.set(0, 5, 8);
  camera.lookAt(0, 0, 0);
  const actors = [{ x: 3, z: 0 }, { x: 0, z: 0 }];
  update(camera, actors, cabinet);
  const pick = new THREE.Raycaster(new THREE.Vector3(0, 4, 1), new THREE.Vector3(0, -1, 0));
  assert.equal(pick.intersectObject(cabinet)[0].object, foot);
  camera.position.z *= -1;
  camera.lookAt(0, 0, 0);
  update(camera, actors, cabinet);
  assert.equal(pick.intersectObject(cabinet)[0].object, body);
});

test('срез в перспективе учитывает голову, ближнюю стену и конец луча у камеры', () => {
  const room = roomBox();
  const group = new THREE.Group();
  group.position.y = -3.2;
  function panel(z, y, height) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, height, 0.2));
    mesh.name = 'wall:test';
    mesh.position.set(0, y, z);
    mesh.layers.mask = 5;
    group.add(mesh);
    return mesh;
  }
  const lintel = panel(1, 2.1, 0.5);
  const beyond = panel(3.5, 1.5, 3);
  const edge = panel(5, 1.5, 3);
  group.updateMatrixWorld(true);
  const update = createCutaway(room, { group }, new THREE.Scene());
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, group.position.y + 2.1, 3);
  update(camera, [{ x: 0, z: 0 }]);
  assert.equal(lintel.layers.mask, 0);
  assert.equal(beyond.layers.mask, 5);
  assert.equal(edge.layers.mask, 5);
  camera.position.z = 4.95;
  update(camera, [{ x: 0, z: 4 }]);
  assert.equal(edge.layers.mask, 0);
  assert.equal(lintel.layers.mask, 5);
  camera.position.z = -3;
  update(camera, [{ x: 0, z: 4 }]);
  assert.equal(edge.layers.mask, 5);
});

test('перегородка уступает лучу к цели взаимодействия, сама дверь остаётся доступна', () => {
  const room = roomBox([{ type: 'door', id: 'target' }]);
  const group = new THREE.Group();
  const target = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 0.2));
  target.position.y = 1;
  const wall = target.clone();
  wall.name = 'wall:inner';
  wall.position.z = 1;
  group.add(wall, target);
  const update = createCutaway(room, { group, props: { target } }, new THREE.Scene());
  const camera = new THREE.OrthographicCamera();
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0, 0);
  const actors = [{ x: 2, z: 0 }];
  update(camera, actors, target);
  assert.equal(wall.layers.mask, 0);
  assert.equal(target.layers.mask, 1);
  update(camera, actors);
  assert.equal(wall.layers.mask, 1);
  update(camera, [{ x: 0, z: -1 }], target);
  assert.equal(target.layers.mask, 0);
});

function partDoor(state, over) {
  return Object.assign({
    id: 'part_door', type: 'door', tag: 'part_door', w: 1.2, h: 2.4,
    position: { x: 1, z: 1 }, rotation: 0, state: state
  }, over || {});
}

test('дверь в перегородке: закрытая — препятствие, открытая — проход', () => {
  const closed = buildRoom(roomBox([partDoor('closed')]), PALETTE, THREE);
  const open = buildRoom(roomBox([partDoor('open')]), PALETTE, THREE);
  assert.equal(closed.doors.length, 1);
  assert.equal(open.doors.length, 1);
  assert.equal(closed.doors[0].state, 'closed');
  assert.equal(closed.doors[0].target, 0);
  assert.equal(open.doors[0].state, 'open');
  assert.equal(open.doors[0].target, 1);
  assert.ok(closed.doors[0].rect && closed.doors[0].rect.w > 0);
  /* у двери в перегородке нет проёма в стене: стены комнаты те же, что без неё,
     а препятствием управляет запись состояния (rect), не built.colliders */
  const onlyWalls = buildRoom(roomBox([]), PALETTE, THREE);
  assert.equal(open.colliders.length, onlyWalls.colliders.length);
  assert.equal(closed.colliders.length, onlyWalls.colliders.length);
  /* полотно стоит по своим координатам, а не у стены периметра */
  assert.equal(closed.props.part_door.position.x, 1);
  assert.equal(closed.props.part_door.position.z, 1);
});

test('дверь в перегородке: нажатие переключает состояние записи', () => {
  const built = buildRoom(roomBox([partDoor('closed')]), PALETTE, THREE);
  const node = built.props.part_door;
  assert.equal(node.userData.doorState, 'closed');
  assert.equal(typeof node.userData.pressAnim, 'function');
  node.userData.pressAnim();
  assert.equal(built.doors[0].state, 'open');
  assert.equal(node.userData.doorState, 'open');
  node.userData.pressAnim();
  assert.equal(built.doors[0].state, 'closed');
});

test('дверь в стене комнаты: состояние не применяется, записи и препятствия нет', () => {
  /* 0.05 м от стены — дверь периметра: это проход, состояния у неё нет */
  const built = buildRoom(roomBox([partDoor('closed', { position: { x: 0, z: 4.95 } })]), PALETTE, THREE);
  assert.equal(built.doors.length, 0);
  assert.ok(built.props.part_door);
  assert.ok(built.warnings.some((text) => text.indexOf('не применено') >= 0));
});

/* ── препятствия боя: cover, obstacle, barrier ───────────────────────────── */

test('cover/obstacle/barrier: вид, коллайдер и никакого взаимодействия', () => {
  const built = buildRoom(roomWith([
    { id: 'cover_1', type: 'cover', position: { x: 1, z: 1 }, w: 1.4, d: 0.7, h: 1.6 },
    { id: 'obstacle_1', type: 'obstacle', position: { x: 3, z: 1 }, w: 0.9, d: 0.6, h: 0.5 },
    { id: 'barrier_1', type: 'barrier', position: { x: 5, z: 1 }, w: 1.6, d: 0.25, h: 0.55 }
  ]), PALETTE, THREE);
  for (const tag of ['cover_1', 'obstacle_1', 'barrier_1']) {
    const node = built.props[tag];
    assert.ok(node, tag);
    assert.notEqual(node.userData.interactive, true, tag);
    assert.equal(node.userData.tag, undefined, tag);
  }
  /* коллайдер по габариту: препятствие видно ходьбе и обходу */
  assert.equal(built.colliders.length, 3);
  assert.ok(Math.abs(built.colliders[0].w - 1.4) < 1e-3);
  assert.ok(Math.abs(built.colliders[0].d - 0.7) < 1e-3);
});

test('препятствие без габарита собирается по умолчанию из данных', () => {
  const built = buildRoom(roomWith([{ id: 'cover_2', type: 'cover', position: { x: 0, z: 0 } }]), PALETTE, THREE);
  assert.ok(built.props.cover_2);
  assert.equal(built.colliders.length, 1);
  assert.ok(Math.abs(built.colliders[0].w - TEX.fabrics.props.blocks.cover.w) < 1e-3);
});

test('коллайдер несёт высоту и поле cover объекта: бой считает укрытие из них', () => {
  /* h — поле объекта (главнее узла); cover — строка как задана в данных,
     допустимость значения проверяет ./index.js (coverOfCollider) */
  const built = buildRoom(roomWith([
    { id: 'cover_1', type: 'cover', position: { x: 1, z: 1 }, w: 1.4, d: 0.7, h: 1.6 },
    { id: 'obstacle_1', type: 'obstacle', position: { x: 3, z: 1 }, w: 0.9, d: 0.6, h: 0.5, cover: 'full' },
    { id: 'barrier_1', type: 'barrier', position: { x: 5, z: 1 }, w: 1.6, d: 0.25, h: 0.55, cover: 'low' }
  ]), PALETTE, THREE);
  assert.ok(Math.abs(built.colliders[0].h - 1.6) < 1e-3);
  assert.equal(built.colliders[0].cover, undefined);
  assert.equal(built.colliders[1].cover, 'full');
  assert.equal(built.colliders[2].cover, 'low');
});

test('QA Arrival warehouse: actual native ledger node exposes its dialogue to interaction', async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 const actual=data.rooms.find(r=>r.id==='loc_cargo_warehouse');
 const record=actual.objects.find(p=>p.id==='wh_manifest_terminal');
 const built=buildRoom({...actual,objects:[record],npcs:[],enemies:[]},PALETTE,THREE);
 const node=built.props.wh_manifest_terminal;
 assert.ok(node);
 assert.equal(node.userData.tag,'wh_manifest_terminal');
 assert.equal(node.userData.interactive,true);
 assert.equal(node.userData.dialogue,'warehouse_ledger.hub');
 disposeModel(built.group);
});
test('QA Arrival warehouse and Korda: actual boundary doors assemble and trigger linked destinations',async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 for(const [id,door] of [['loc_cargo_warehouse','warehouse_bag_door'],['loc_korda_service','korda_service_door'],['loc_baggage_terminal','bag_service_door'],['loc_baggage_terminal','bag_warehouse_door']]){
  const r=data.rooms.find(x=>x.id===id),rec=r.objects.find(x=>x.id===door);
  const built=buildRoom({...r,objects:[rec],npcs:[],enemies:[]},PALETTE,THREE);
  assert.ok(built.props[door],door);
  const {loadWorld}=await import('../src/world/loader.js');
  const {setupTransitions}=await import('../src/world/transitions.js');
  const links=JSON.parse(readFileSync(new URL('assets/data/world/links.json',ROOT),'utf8')).links;
  const tags=new Set(data.rooms.flatMap(x=>x.objects.filter(o=>o.type==='door'||o.type==='airlock'||o.type==='lift').map(o=>o.tag||o.id)));
  const world=await loadWorld({modules:[{id:'arrival',name:'arrival'}],styles:{},rooms:data.rooms,links:links.filter(x=>tags.has(x.from)&&tags.has(x.to))});
  let destination;
  const t=setupTransitions(world,built,value=>{destination=value;});
  assert.ok(t.linkOf(door),door);
  assert.equal(built.props[door].userData.interactive,true);
  const position=built.props[door].getWorldPosition(new THREE.Vector3());
  assert.ok(t.trigger(door,position,0),door);
  assert.equal(destination.roomId,t.linkOf(door).toRoom);
  disposeModel(built.group);
 }
});

test('QA Dock: actual gate colliders block the bay until one distinct hatch is opened',async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 const room=data.rooms.find(x=>x.id==='loc_dock_technical');
 const {projectArrivalObjects}=await import('../src/core/arrival-world.js');
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 const target={x:-18.7,z:1.0};
 for(const [flag,shouldPass] of [[null,false],['f_sq04_direct_open',true],['f_sq04_reserve_open',true]]){
  const flags=flag?{[flag]:true}:{};
  const objects=projectArrivalObjects(room,flags).filter(o=>o.type==='wall'||o.type==='terminal'||o.type==='door'||o.type==='crate');
  const b=buildRoom({...room,objects,npcs:[],enemies:[]},PALETTE,THREE);
  const lib=projectArrivalObjects(room,flags).filter(o=>o.type==='library'&&o.solid!==false).map(o=>{
   const a=o.rotation||0,w=Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d=Math.abs(Math.sin(a))*o.w+Math.abs(Math.cos(a))*o.d;
   return{x:o.position.x,z:o.position.z,w,d};
  });
  const grid=buildGrid(room.rect,[...collectWalls(b.group,room.rect),...b.colliders,...lib]);
  for(const o of objects.filter(o=>o.dialogue)){const approach=findPath(grid,room.spawn,o.position)?.at(-1);assert.ok(approach&&Math.hypot(approach.x-o.position.x,approach.z-o.position.z)<2.8,o.id);}
  const path=findPath(grid,room.spawn,target);
  assert.equal(!!path,shouldPass,flag||'both closed');
  for(const id of ['dock_main_panel','dock_intercom','dock_reserve_panel']){assert.ok(b.props[id].userData.interactive);assert.ok(b.props[id].userData.dialogue);}
  disposeModel(b.group);
 }
});

test('QA Security: glass holding area is physically locked until release, actual terminal and intercom are reachable',async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 const room=data.rooms.find(x=>x.id==='loc_security_post');
 const {projectArrivalObjects}=await import('../src/core/arrival-world.js');
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 for(const released of [false,true]){
  const flags={f_sq12_released:released};
  const proj=projectArrivalObjects(room,flags);
  const objects=proj.filter(o=>o.type==='wall'||o.type==='terminal'||o.type==='door'||o.type==='crate');
  const b=buildRoom({...room,objects,npcs:[],enemies:[]},PALETTE,THREE);
  const libs=proj.filter(o=>o.type==='library'&&o.solid!==false).map(o=>{const a=o.rotation||0,w=Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d=Math.abs(Math.sin(a))*o.w+Math.abs(Math.cos(a))*o.d;return{x:o.position.x,z:o.position.z,w,d};});
  const grid=buildGrid(room.rect,[...collectWalls(b.group,room.rect),...b.colliders,...libs]);
  assert.equal(!!findPath(grid,room.spawn,{x:3.2,z:16.6}),released);
  for(const id of ['security_case_terminal','security_intercom']){
   assert.ok(b.props[id].userData.dialogue);assert.equal(b.props[id].userData.interactive,true);
   const o=objects.find(o=>o.id===id),end=findPath(grid,room.spawn,o.position)?.at(-1);assert.ok(end&&Math.hypot(end.x-o.position.x,end.z-o.position.z)<2.8,id);
  }
  disposeModel(b.group);
 }
});


test('ARR-ARCH-02: реальный зал, очередь, периметр, лут и срез обвязки R7', async t => {
  const { loadWorld } = await import('../src/world/loader.js');
  const { buildGrid, findPath } = await import('../src/world/nav.js');
  const { collectWalls } = await import('../src/world/index.js');
  const { createArrivalQueue } = await import('../src/world/arrival-queue.js');
  const { fitArrivalHall } = await import('../src/world/fabrics/props.js');
  const { mountR7Slice } = await import('../src/world/environment.js');
  const json = file => JSON.parse(readFileSync(new URL('assets/data/world/'+file+'.json',ROOT),'utf8'));
  const raw = json('arrival').rooms.find(r=>r.id==='loc_main');
  const {rooms:[room]} = await loadWorld({...json('modules'),rooms:[raw],links:[]});
  // Габариты реальной оболочки R7 без загрузки текстур.
  function header(url) {
    const file=openSync(new URL(url,ROOT),'r');
    try {
      const h=Buffer.alloc(20);readSync(file,h);
      const data=Buffer.alloc(h.readUInt32LE(12));readSync(file,data);
      return JSON.parse(data);
    } finally { closeSync(file); }
  }
  function bounds(g,roots) {
    const box=new THREE.Box3();
    function visit(index,parent) {
      const n=g.nodes[index], node=new THREE.Object3D();
      if(n.translation)node.position.fromArray(n.translation);
      if(n.rotation)node.quaternion.fromArray(n.rotation);
      if(n.scale)node.scale.fromArray(n.scale);
      node.updateMatrix();
      if(n.matrix)node.matrix.fromArray(n.matrix);
      const m=parent.clone().multiply(node.matrix);
      for(const p of g.meshes[n.mesh]?.primitives||[]) {
        const a=g.accessors[p.attributes.POSITION];
        box.union(new THREE.Box3(new THREE.Vector3(...a.min),new THREE.Vector3(...a.max)).applyMatrix4(m));
      }
      for(const i of n.children||[])visit(i,m);
    }
    for(const i of roots)visit(i,new THREE.Matrix4());
    assert.ok(!box.isEmpty());
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...box.getSize(new THREE.Vector3()).toArray()));
    box.getCenter(mesh.position);
    return mesh;
  }
  // Explicitly restored by the owner's 27.12 scanner feedback; do not reintroduce
  // any of the other unreviewed legacy model placements.
  const scanner=room.objects.find(o=>o.id==='library_1');
  assert.equal(scanner.type,'library');
  assert.equal(scanner.kind,'arrival_checkpoint_kiosk');
  assert.equal(scanner.model,'assets/models/props/arrival-checkpoint-kiosk.glb');
  assert.equal(scanner.interactive,true);
  assert.equal(scanner.anim.actions.find(a=>a.name===scanner.anim.press).clip,'BakedAnimation');
  assert.ok(!room.objects.some(o=>o.id!=='library_1'&&(o.model || o.look || ['library','glb'].includes(o.type))));
  const built=buildRoom({...room,npcs:[]},PALETTE,THREE);
  t.after(()=>disposeModel(built.group));
  const {group,props}=built;
  const parts={};
  for(const file of ['r7room','r7slice']){
    const g=header('assets/'+file+'.glb');
    g.nodes.forEach((n,i)=>{
      if(/^(R7(North|South|East|West|Floor|Door|Wall|Left|Right|Base)|door_2|wall_[345])$/.test(n.name)){
        const mesh=parts[n.name]=bounds(g,[i]);mesh.name=n.name;
      }
    });
  }
  mountR7Slice(built,{parts});
  for(const name of ['R7Left','R7Right','wall:wall_6','wall:wall_7'])assert.equal(group.getObjectByName(name),undefined);
  assert.equal(group.getObjectByName('R7Wall'),parts.R7Wall);
  assert.equal(parts.R7Door.parent,props.main_door);
  assert.ok(props.main_door.getObjectByName('door-threshold'));
  for(const id of ['wall_3','wall_4','wall_5'])assert.equal(group.getObjectByName(id),undefined);
  assert.equal(built.warnings.length,0,built.warnings.join('\n'));
  const walls=collectWalls(group,room.rect);
  // ARR-ART-03. Стёкла и препятствия остались на прежних местах. Сквозной
  // просвет на повороте закрыт непрозрачной стойкой по всей высоте.
  {
    const panes=[props.office_corner,props.office_glass];
    group.updateMatrixWorld(true);
    const [side,front]=panes.map(p=>new THREE.Box3().setFromObject(p.getObjectByName('wall-body'),true));
    assert.ok(Math.abs(side.max.z+4.17)<1e-6&&Math.abs(front.min.z+4.08)<1e-6);
    for(const box of [side,front]){
      assert.ok(walls.some(w=>Math.abs(w.x0-box.min.x)<1e-6&&Math.abs(w.x1-box.max.x)<1e-6&&
        Math.abs(w.z0-box.min.z)<1e-6&&Math.abs(w.z1-box.max.z)<1e-6));
    }
    const ray=new THREE.Raycaster(new THREE.Vector3(),new THREE.Vector3(1,0,0),0,.4);
    for(const y of [.045,.091,.12,.85,1.55,2.82,3.15,3.174,3.2]){
      for(let mm=.5;mm<90;mm++){
        ray.ray.origin.set(4.7,y,side.max.z+mm/1000);
        const hits=ray.intersectObjects(panes,true);
        assert.ok(hits.some(hit=>!hit.object.material.transparent),'open glass joint at '+y+' m, '+mm+' mm');
      }
    }
  }
  // Учитываем след сканера и до завершения асинхронной загрузки GLB.
  const grid=buildGrid(room.rect,[...walls,...built.colliders,{...scanner.position,w:scanner.w,d:scanner.d}]);
  const route=(from,to)=>{
    const path=findPath(grid,from,to), end=path?.at(-1);
    assert.ok(end && Math.hypot(end.x-to.x,end.z-to.z)<.001,
      'маршрут '+[from.x,from.z]+' → '+[to.x,to.z]+' остановился в '+JSON.stringify(end));
    return path;
  };
  const spec=room.arrivalQueue;
  assert.deepEqual(spec.lineBack,{x:room.spawn.x,z:room.spawn.z});
  const point=p=>new THREE.Vector3(p.x,0,p.z);
  const blocked=(from,to)=>walls.some(w=>{
    const box=new THREE.Box3(new THREE.Vector3(w.x0,-1,w.z0),new THREE.Vector3(w.x1,1,w.z1));
    const ray=new THREE.Ray(point(from),point(to).sub(point(from)).normalize());
    const hit=ray.intersectBox(box,new THREE.Vector3());
    return hit && hit.distanceTo(ray.origin)<point(to).distanceTo(ray.origin)-1e-4;
  });
  for(const x of [-2.5,2.5])route(room.spawn,{x,z:3.5});
  const staff=id=>room.npcs.find(n=>n.id===id);
  // ARR-PROP-MED. Привязка к реальному корпусу, освещение и подход
  // слева от кресла проверяются на той же сетке, что и эвакуация.
  {
    const {makeNav}=await import('../src/world/index.js');
    const {createNpcRoutines}=await import('../src/world/npc-routines.js');
    const doctor=staff('vonom'),actor=new THREE.Group();
    actor.position.set(doctor.x,0,doctor.z);actor.rotation.y=doctor.rot;
    const nav=makeNav(room,room.id,[...walls,...built.colliders,{...scanner.position,w:scanner.w,d:scanner.d}]);
    const schedule=()=>createNpcRoutines([doctor],{...props,vonom:actor});
    let visits=schedule();
    assert.equal(visits.beginVonomDeparture(),true);
    assert.equal(visits.beginVonomDeparture(),false);
    visits.update(.1,nav,{paused:true});
    assert.equal(actor.position.z,doctor.z);
    let frames=0,restored=false,throughOffice=false,restoredAtDoor=false;
    while(actor.visible&&frames++<800){
      const before=actor.position.clone();
      visits.update(.05,nav,{positions:[{x:-7.48,z:-7.94}]});
      assert.ok(actor.position.distanceTo(before)<=doctor.routine.speed*.05+1e-6);
      throughOffice ||= actor.position.x < -9.6;
      if(frames===100||(!restoredAtDoor&&actor.userData.npcDoorStep>.2)){
        const snapshot=JSON.parse(JSON.stringify(visits.snapshot()));
        if(snapshot.vonom.crossing){
          assert.equal(snapshot.vonom.opened,1);
          restoredAtDoor=true;
          visits.resetTransit();
          delete actor.userData.npcDoorStep;
        }
        assert.equal(snapshot.vonom.departing,true);
        const saved=actor.position.clone();actor.position.set(doctor.x,0,doctor.z);
        visits=schedule();assert.equal(visits.restore(snapshot,()=>true),1);
        assert.ok(saved.equals(actor.position));restored=true;
        if(restoredAtDoor)assert.equal(actor.userData.npcDoorStep,snapshot.vonom.doorStep);
      }
    }
    assert.ok(restored&&throughOffice&&restoredAtDoor);
    assert.equal(actor.visible,false,'doctor stalled at '+JSON.stringify(actor.position));
    assert.equal(visits.snapshot().vonom.departing,undefined);
    assert.ok(Math.abs(actor.position.x-props.main_door.position.x)<.04 && actor.position.z>=5.5);
    // Recorded actual freeze point at the outer end of exam_front. A small
    // prior tolerated penetration followed by a diagonal route repeats the
    // same rejected step forever unless the actor can slide out safely.
    for(const dt of [.05,1/60]){
      visits.resetTransit();actor.visible=true;delete actor.userData.npcDoorStep;
      actor.position.set(-5.825852137552835,0,-2.865277668601686);actor.rotation.y=Math.PI/2;
      visits=schedule();assert.equal(visits.beginVonomDeparture(),true);
      const start=actor.position.clone();let elapsed=0,advanced=false;
      while(actor.visible&&elapsed<35){
        const before=actor.position.clone();visits.update(dt,nav,{positions:[{x:-7.48,z:-7.94}],flags:{f_arrival_onboarding_complete:true}});
        assert.ok(actor.position.distanceTo(before)<=doctor.routine.speed*dt+1e-6,'transit step must stay bounded');
        advanced ||= actor.position.distanceTo(start)>.25;
        elapsed+=dt;
      }
      console.log('STALLCHECK',dt,elapsed,actor.position.toArray(),advanced);assert.ok(advanced,'recorded actual exam_front location stalled');
      assert.equal(actor.visible,false,'recorded actor never reached threshold');
      assert.ok(Math.abs(actor.position.x-props.main_door.position.x)<.04 && actor.position.z>=5.5);
    }
  }
  const cabinet=props.library_5, seat=props.vonom_exam_seat;
  assert.ok(cabinet.userData.interactive);
  assert.equal(seat.userData.interactive,false);
  assert.equal(seat.userData.interactionAnchor,undefined);
  for(const id of ['arrival_mira_chair','arrival_wait']){
    assert.equal(props[id].userData.interactive,true,id);
    assert.equal(props[id].userData.interactionAnchor.kind,'seat',id);
  }
  for(const node of [cabinet,seat]){
    assert.equal(node.children.length,3);
    const box=new THREE.Box3().setFromObject(node);
    assert.ok(box.min.x>-8.11 && box.max.x<-5.02 && box.max.y<room.h);
    assert.ok(box.min.y>=-.002 && box.max.z<-5.47);
    for(const mesh of node.children){
      assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
      assert.ok(mesh.geometry.attributes.normal.array.every(Number.isFinite));
    }
  }
  const lighting=JSON.parse(readFileSync(new URL('assets/data/lighting.json',ROOT),'utf8')).lighting3.arrival;
  const setup=setupLighting3(new THREE.Scene(),room,PALETTE,lighting,THREE,0);
  t.after(()=>setup.dispose());
  // ARR-LIGHT-01. Проверяем итог после наложения roomRig поверх room.light.
  // Нужная точка должна попадать в рабочую часть пучка, а не касаться края.
  const fixture=id=>setup.lights.find(l=>l.name==='lighting3:warm:'+id);
  assert.deepEqual(setup.lights.filter(l=>l.castShadow).map(l=>l.name),['lighting3:key']);
  assert.equal(setup.exposure,room.light.exposure);
  // ARR-ART-02. Проверяем собранные источники после обоих наложений.
  // Для Миры важен якорь сидячей позы, а не только точка диалога.
  const local=setup.lights.filter(l=>l.name.startsWith('lighting3:warm:'));
  assert.equal(local.filter(l=>l.isSpotLight).length,6);
  assert.equal(local.filter(l=>l.isPointLight).length,8);
  const seatPose=staff('mira').seatPose;
  const beam=(id,xyz)=>{
    const spot=fixture(id);
    const ray=new THREE.Vector3(...xyz).sub(spot.position);
    const axis=spot.target.position.clone().sub(spot.position);
    assert.ok(ray.length()<spot.distance*.88,id+' reach '+xyz);
    return THREE.MathUtils.smoothstep(Math.cos(ray.angleTo(axis)),
      Math.cos(spot.angle),Math.cos(spot.angle*(1-spot.penumbra)));
  };
  for(const [id,points] of [
    ['workbench',[[staff('cross').x,1.55,staff('cross').z],[0,1,-5.5]]],
    ['mira_work',[[seatPose.x,1.36,seatPose.z],[5.88,.81,-8.74],[6.23,.84,-8.74],[7.02,.85,-8.77]]],
    ['exam_work',[[staff('vonom').x,1.55,staff('vonom').z],[-6.57,1,-8.62],[-5.8,1.05,-7.81]]]
  ])for(const xyz of points)assert.equal(beam(id,xyz),1,id+' core '+xyz);
  const threshold=room.objects.find(o=>o.id==='main_door').position;
  assert.ok(beam('access',[threshold.x,1.5,threshold.z])>.4);
  assert.ok(beam('access',[threshold.x,.03,threshold.z-1.84])>.95);
  const keyLight=setup.lights.find(l=>l.castShadow);
  for(const [id,npc,work] of [
    ['workbench','cross',[0,1,-5.5]],
    ['exam_work','vonom',[-6.57,1,-8.62]],
    ['mira_work','mira',[6.23,.84,-8.74]],
    ['aisle','arrival_queue_marek',[room.spawn.x,1.4,room.spawn.z]]
  ]){
    const spot=fixture(id), actor=staff(npc);
    assert.ok(spot?.isSpotLight && spot.intensity>0 && spot.position.y>2.6,id);
    const axis=spot.target.position.clone().sub(spot.position);
    for(const xyz of [[actor.x,1.55,actor.z],work]){
      const v=new THREE.Vector3(...xyz).sub(spot.position);
      assert.ok(v.length()<spot.distance*.88 && v.angleTo(axis)<spot.angle*.8,id+' '+xyz);
    }
  }
  const taskLight=setup.lights.find(l=>l.name==='lighting3:warm:mira_work');
  assert.ok(taskLight?.isSpotLight && !taskLight.castShadow);
  const axis=taskLight.target.position.clone().sub(taskLight.position);
  for(const target of [[5.88,.81,-8.74],[7.02,.85,-8.77],[6.3,1.4,-7.62]]){
    const ray=new THREE.Vector3(...target).sub(taskLight.position);
    assert.ok(ray.length()<taskLight.distance && ray.angleTo(axis)<taskLight.angle);
  }
  const light=setup.lights.find(l=>l.name==='lighting3:warm:bay');
  const optics=cabinet.getObjectByName('exam_console-optics');
  // Отделяем оптику выносной головки от приборов на стене.
  const lamp=new THREE.Box3(), vertex=new THREE.Vector3();
  const vertices=optics.geometry.attributes.position;
  for(let i=0;i<vertices.count;i++){
    vertex.fromBufferAttribute(vertices,i).applyMatrix4(optics.matrixWorld);
    if(vertex.z>cabinet.position.z+.42)lamp.expandByPoint(vertex);
  }
  assert.ok(light?.isPointLight && !light.castShadow);
  assert.ok(Math.abs(light.position.x-seat.position.x)<.01 && Math.abs(light.position.z-seat.position.z)<.2);
  const center=lamp.getCenter(new THREE.Vector3());
  assert.ok(center.y>light.position.y && center.distanceTo(light.position)<.15);
  const seatBox=new THREE.Box3().setFromObject(seat);
  const {collider,colliderOffset}=room.objects.find(o=>o.id==='vonom_exam_seat');
  assert.ok(lamp.min.y-seatBox.max.y>.2 && lamp.max.y<2.05);
  for(const [axis,span] of [['x',collider.w],['z',collider.d]]){
    const at=seat.position[axis]+colliderOffset[axis];
    assert.ok(seatBox.min[axis]>=at-span/2 && seatBox.max[axis]<=at+span/2,axis);
  }
  const consoleApproach={x:-7.48,z:-7.94};
  route(staff('vonom'),consoleApproach);
  assert.ok(!blocked(consoleApproach,cabinet.position));
  route(consoleApproach,{x:-5.81,z:-6.11});
  const exam={x:-6.15,z:-3.62},office={x:9.13,z:-5.25};
  for(const [door,npc,visitor] of [[exam,staff('vonom'),{x:-9.5,z:-6.8}],
    [office,staff('mira'),{x:6.1,z:-5.45}]]){
    route(room.spawn,door);route(door,visitor);route(visitor,npc);route(npc,door);
  }
  assert.ok(blocked(exam,staff('vonom')) && blocked(room.spawn,staff('vonom')));
  // ARR-PROP-DISPENSER. Подход из тамбура, глубина окна над лотком и
  // краткий отклик на ту же команду без добавления события выдачи лута.
  const dispenser=props.library_4, supply=room.objects.find(o=>o.id==='library_4');
  assert.equal(supply.tag,'supply_dispenser_arrival');
  assert.equal(supply.prompt,'prop.library_4.prompt');
  assert.equal(supply.anim.actions.find(a=>a.name===supply.anim.press).clip,'Dispense_Once');
  assert.ok(!supply.event && !dispenser.userData.glb);
  assert.ok(blocked(dispenser.position,seat.position));
  const pickup={x:-9.96,z:-3.475};
  route(exam,pickup);
  assert.ok(!blocked(pickup,dispenser.position));
  const body=new THREE.Box3().setFromObject(dispenser,true);
  const base=built.colliders.find(c=>c.x===-11.03 && c.z===-3.61);
  assert.deepEqual([base.w,base.d,base.h],[.52,1.26,2.2]);
  for(const [axis,size] of [['x',base.w],['z',base.d]])
    assert.ok(body.min[axis]>=base[axis]-size/2 && body.max[axis]<=base[axis]+size/2);
  const cast=y=>new THREE.Raycaster(new THREE.Vector3(pickup.x,y,pickup.z),
    new THREE.Vector3(-1,0,0)).intersectObject(dispenser,true)[0];
  assert.equal(cast(.72).object.name,'dispenser-tray');
  assert.ok(cast(.97).distance-cast(.72).distance>.3);
  const status=dispenser.getObjectByName('dispenser-indicator').material.color;
  const idle=status.clone();
  dispenser.userData.pressAnim();
  assert.ok(!status.equals(idle));
  built.updatables.find(fn=>fn.tag===supply.id)(1);
  assert.ok(status.equals(idle));
  assert.ok(blocked(exam,seat.position));
  assert.ok(route(exam,staff('vonom')).some(p=>p.x < -9.6));
  assert.ok(!blocked({x:9.13,z:-8.4},staff('mira')));
  route({x:9.13,z:-8.4},staff('mira'));
  assert.ok(!blocked(office,staff('mira')));
  // ARR-PROP-WORK. Рабочая ниша за витражом: проход со стороны
  // посетителя и свободное место у считывателя справа от кресла.
  const desk=props.mycofarms_shelf_k2_1, chair=props.arrival_mira_chair;
  assert.equal(staff('mira').dialogue,'mira.hub');
  assert.ok(desk.userData.interactive && chair.userData.interactive);
  const reader={x:6.68,z:-7.97};
  route(office,reader);route(reader,staff('mira'));
  assert.ok(!blocked(reader,desk.position) && !blocked(reader,staff('mira')));
  for(const node of [desk,chair]){
    const obj=room.objects.find(o=>props[o.id]===node);
    // Проверяем вершины повёрнутого кресла, а не углы его локального AABB.
    const bounds=new THREE.Box3().setFromObject(node,true);
    assert.ok(bounds.min.y>=-.002 && bounds.max.y<=obj.h);
    assert.ok(bounds.min.x>5.02 && bounds.max.x<7.44);
    for(const [axis,size] of [['x',obj.collider.w],['z',obj.collider.d]]){
      const center=obj.position[axis]+(obj.colliderOffset?.[axis]||0);
      assert.ok(bounds.min[axis]>=center-size/2-.001 && bounds.max[axis]<=center+size/2+.001,obj.id+' '+axis);
    }
    assert.ok(bounds.distanceToPoint(point(staff('mira')))>.35,obj.id);
  }
  const surface=desk.getObjectByName('admin_console-surface');
  for(const x of [5.66,5.91,6.16]){
    const knees=new THREE.Raycaster(new THREE.Vector3(x,.58,-8.35),new THREE.Vector3(0,0,-1),0,.68);
    assert.equal(knees.intersectObject(surface).length,0);
  }
  assert.ok(new THREE.Box3().setFromObject(surface).max.y<.9);
  assert.ok(new THREE.Box3().setFromObject(desk.getObjectByName('admin-display')).min.y>.9);
  assert.ok(!blocked(spec.counter,staff('cross')));
  assert.ok(point(spec.counter).distanceTo(point(staff('cross')))<2.8);
  // Подоконник не должен стать проходом в служебную часть.
  assert.ok(route(spec.counter,staff('cross')).some(p=>p.x < -2.25));
  for(const [from,to] of [[{x:0,z:4.2},room.spawn],[room.spawn,spec.counter],
    room.arrivalSecurity.shutters.map(s=>s.spawn),[{x:3,z:-2.5},{x:10,z:-2.5}]]){
    assert.ok(!blocked(from,to));
    route(from,to);
  }
  // ARR-WALLS-03. Свободный зал и с порога, и от обеих боковых
  // створок. Одна только невидимость мешей здесь не поможет.
  assert.ok(!room.objects.some(o=>o.type==='wall' && o.position.z>0));
  route({x:-3.58,z:-7.83},staff('cross'));
  const landing={x:0,z:2.75};
  for(const [i,to] of [{x:-8.5,z:2.75},spec.secondExit].entries()){
    assert.ok(!blocked(landing,to));
    assert.ok(route(landing,to).every(p=>p.z>1.9));
    const shutter=room.arrivalSecurity.shutters[i].spawn;
    assert.ok(!blocked(shutter,to));
    route(shutter,to);
  }
  for(const x of [-7,7])route({x,z:.55},{x,z:3.95});
  route(landing,{x:-9.6,z:3.95});
  route(landing,{x:-6.7,z:3.95});
  route(landing,{x:9.7,z:3.85});
  // Острова не участвуют в срезе стен. Проверяем реальную геометрию,
  // фронты обслуживания и свободные коридоры с учётом коллайдеров.
  const islands=[
    ['arrival_baggage',[-1,0,1],.99],
    ['arrival_perch',[-.58,.58],1],
    ['arrival_guest',[-1.055,1.055],1.06],
    ['arrival_forms',[0],1]
  ];
  for(const [id,stations,offset] of islands){
    const node=props[id], o=room.objects.find(item=>item.id===id);
    assert.ok(!node.userData.interactive && !o.infill && !o.model);
    const bounds=new THREE.Box3().setFromObject(node,true);
    const base=built.colliders.find(c=>c.x===o.position.x && c.z===o.position.z);
    assert.ok(bounds.min.y>=-.001 && bounds.min.y<.01 && bounds.max.y<=base.h+.001,id);
    for(const [axis,size] of [['x',base.w],['z',base.d]]){
      assert.ok(bounds.min[axis]>=base[axis]-size/2 && bounds.max[axis]<=base[axis]+size/2,
        JSON.stringify({id,axis,base,bounds}));
    }
    for(const x of stations){
      const front=node.localToWorld(new THREE.Vector3(x,0,offset));
      route(landing,front);
      route(front,spec.lineBack);
    }
  }
  for(const [a,b,axis] of [
    [{x:0,z:4.2},spec.lineBack,'x'],
    [...room.arrivalSecurity.shutters.map(s=>s.spawn),'z'],
    [{x:-8.5,z:2.75},{x:9.4,z:2.75},'z'],
    [{x:-8.6,z:.55},{x:.9,z:.55},'z'],
    [{x:3.8,z:.22},{x:9,z:.22},'z']
  ])assert.ok(route(a,b).every(p=>Math.abs(p[axis]-a[axis])<.24),JSON.stringify([a,b]));
  // ARR-PROP-STORAGE. Луч с точки подхода проходит внутрь открытого
  // отсека. Створка уходит в карман, не выступая за прежний коллайдер.
  const storage=room.objects.filter(o=>o.assembly==='intake_locker');
  assert.deepEqual(storage.map(o=>o.id).sort(),['intake_locker','library_3']);
  const originalLocker=storage.find(o=>o.id==='intake_locker'), restoredLocker=storage.find(o=>o.id==='library_3');
  assert.equal(originalLocker.prompt,'prop.intake_locker.prompt');
  assert.equal(restoredLocker.prompt,'prop.library_3.prompt');
  for(const o of storage){assert.equal(o.anim.press,'toggle');assert.deepEqual(o.anim.actions.map(a=>a.clip),['Locker_Open','Locker_Close']);}
  assert.deepEqual(restoredLocker.position,{x:-9.68,y:0,z:5.04});
  assert.equal('infill' in restoredLocker,false);
  const locker=props.intake_locker;
  const atLocker=x=>built.colliders.find(c=>Math.abs(c.x-x)<.001 && Math.abs(c.z-5.04)<.001);
  const fixed=atLocker(-6.67), neighbor=atLocker(-9.68);
  for(const k of ['w','d','h'])assert.ok(Math.abs(fixed[k]-neighbor[k])<.001,
    JSON.stringify({fixed,neighbor}));
  const restored=props.library_3;
  assert.equal(restored.userData.lockerOpen,false);
  const oldProbe=new THREE.Raycaster(new THREE.Vector3(-9.68,1.35,3.95),new THREE.Vector3(0,0,1));
  assert.equal(oldProbe.intersectObject(restored,true)[0].object.name,'intake-leaf');
  restored.userData.pressAnim();restored.updateMatrixWorld(true);
  assert.equal(restored.userData.lockerOpen,true);
  assert.equal(locker.userData.lockerOpen,false,'lockers toggle independently');
  assert.equal(oldProbe.intersectObject(restored,true)[0].object.name,'intake-casing');
  restored.userData.pressAnim();restored.updateMatrixWorld(true);
  assert.equal(restored.userData.lockerOpen,false);
  assert.equal(oldProbe.intersectObject(restored,true)[0].object.name,'intake-leaf');
  const probe=new THREE.Raycaster(new THREE.Vector3(-6.67,1.35,3.95),new THREE.Vector3(0,0,1));
  for(const open of [false,true,false]){
    if(open!==locker.userData.lockerOpen)locker.userData.pressAnim();
    assert.equal(locker.userData.lockerOpen,open);
    locker.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(locker,true);
    assert.ok(box.min.y>=-.001 && box.max.y<=fixed.h+.001);
    for(const [axis,size] of [['x',fixed.w],['z',fixed.d]])
      assert.ok(box.min[axis]>=fixed[axis]-size/2 && box.max[axis]<=fixed[axis]+size/2,
        JSON.stringify({axis,fixed,box}));
    const [hit]=probe.intersectObject(locker,true);
    assert.equal(hit.object.name,open?'intake-casing':'intake-leaf');
    assert.ok(open ? hit.point.z>5.15 : hit.point.z<4.94);
  }
  // ARR-PROP-SEAT: один модуль у восточной стены. К каждому месту
  // можно подойти с палубы, не заходя в коллайдер ряда.
  const waits=room.objects.filter(o=>o.assembly==='arrival_wait');
  assert.deepEqual(waits.map(o=>o.id),['arrival_wait']);
  const bench=props.arrival_wait, {position:anchor,collider:footprint}=waits[0];
  const seatBounds=new THREE.Box3().setFromObject(bench,true);
  assert.ok(bench.userData.interactive && seatBounds.min.y>=-.001 && seatBounds.max.y<=waits[0].h);
  for(const [axis,extent] of [['x',footprint.w],['z',footprint.d]]){
    assert.ok(seatBounds.min[axis]>=anchor[axis]-extent/2 && seatBounds.max[axis]<=anchor[axis]+extent/2,
      axis+' '+JSON.stringify(seatBounds));
  }
  for(const x of [-.662,0,.662]){
    const front=bench.localToWorld(new THREE.Vector3(x,0,1.08));
    assert.ok(front.x<anchor.x && !blocked(landing,front));
    route(landing,front);route(spec.secondExit,front);route(front,{x:0,z:4.2});
    const down=new THREE.Raycaster(new THREE.Vector3(anchor.x,1.1,front.z),new THREE.Vector3(0,-1,0));
    const top=down.intersectObject(bench.getObjectByName('waiting-upholstery'))[0];
    assert.ok(top && top.point.y>.43 && top.point.y<.51);
  }
  const occupied=findPath(grid,landing,anchor)?.at(-1);
  assert.ok(occupied && seatBounds.distanceToPoint(new THREE.Vector3(occupied.x,.45,occupied.z))>=.35);
  for(const n of room.npcs){
    route(room.spawn,n);
    props[n.id]=new THREE.Group();
    props[n.id].position.set(n.x,0,n.z);
    let from=n;
    for(const to of [...(n.routine?.points||[]),n]){
      const path=route(from,to);
      if(n.routine?.role==='checkpoint-patrol')assert.ok(path.every(p=>p.z>=-3 && p.z<=1),n.id);
      from=to;
    }
  }
  const patrol=room.npcs.find(n=>n.id==='guard').routine.points;
  for(const s of room.arrivalSecurity.shutters){
    route(room.spawn,s.spawn);
    assert.ok(patrol.every(p=>Math.hypot(p.x-s.spawn.x,p.z-s.spawn.z)>.7));
  }
  for(const id of ['main_term','main_med','main_crate','main_door','door_2','library_1','library_3','library_5','mycofarms_shelf_k2_1','intake_locker','supply_dispenser_arrival']){
    const o=room.objects.find(o=>(o.tag||o.id)===id);
    assert.equal(props[o.id].userData.interactive,true,id);
    const end=findPath(grid,room.spawn,o.position)?.at(-1);
    assert.ok(end && Math.hypot(end.x-o.position.x,end.z-o.position.z)<2.8 && !blocked(end,o.position),id);
  }
  const q=createArrivalQueue(room,props), flags={f_arrival_queue_wait:true};
  const ctx={flags,listener:room.spawn,positions:[room.spawn],onQueueFact:key=>{flags[key]=true;}};
  // После регистрации Марек покидает стойку. Его дальнейшая видимость
  // относится к сценарию, здесь проверяем достижение обеих точек.
  const nav={strictRoute:route};
  for(let i=0;i<200;i++)q.update(.1,nav,ctx);
  assert.equal(flags.f_arrival_queue_done,true);
  // После регистрации Марек освобождает окно и уходит в открытое ожидание.
  for(let i=0;i<60 && props.arrival_queue_marek.userData.npcMoving;i++)q.update(.1,nav,ctx);
  for(const [actor,target] of [[props.emil_sato,spec.firstTerminal],[props.arrival_queue_marek,spec.secondExit]]){
    assert.ok(Math.hypot(actor.position.x-target.x,actor.position.z-target.z)<.045);
  }
  // Real room grid and exact room collider clearance: the post-queue
  // cycle must reach the actual bench and a clear conversation point near Emil.
  // No renderer, no actor teleport, no gameplay or save mutation.
  const {arrivalBenchSlots,arrivalBenchSlotReserved}=await import('../src/world/arrival-after-queue.js');
  const config=JSON.parse(readFileSync(new URL('assets/data/config.json',ROOT),'utf8'));
  const radius=config.movement.heroRadius;
  const realColliders=[...walls,...built.colliders,{...scanner.position,w:scanner.w,d:scanner.d}];
  const padded=realColliders.map(c=>({x0:(c.x0??c.x-c.w/2)-radius,x1:(c.x1??c.x+c.w/2)+radius,z0:(c.z0??c.z-c.d/2)-radius,z1:(c.z1??c.z+c.d/2)+radius}));
  const collision=p=>padded.some(r=>p.x>r.x0+.015&&p.x<r.x1-.015&&p.z>r.z0+.015&&p.z<r.z1-.015);
  const ambientNav={
    strictRoute(from,to){const path=findPath(grid,from,to),end=path?.at(-1);return end&&Math.hypot(end.x-to.x,end.z-to.z)<.001?path:null;},
    resolve(prev,to){return collision(to)?{x:prev.x,z:prev.z}:to;}
  };
  ctx.blockedBetween=(x,z,xx,zz)=>blocked({x,z},{x:xx,z:zz});
  for(const n of room.npcs)props[n.id].userData.npcId=n.id;
  const marek=props.arrival_queue_marek,emil=props.emil_sato;
  let sawSit=false,sawBothTalk=false,sawReservation=false;
  for(let i=0;i<850;i++){
    const prior=marek.position.clone();
    q.update(.1,ambientNav,ctx);
    assert.ok(marek.position.distanceTo(prior)<.121,'post-queue capsule never jumps');
    const reserved=arrivalBenchSlots(bench).filter(s=>arrivalBenchSlotReserved(bench,s.slot));
    assert.ok(reserved.length<=1,'only one place on real three-seat bench');
    sawReservation ||= reserved.length===1;
    if(marek.userData.npcActivity==='sit'){
      sawSit=true;assert.equal(reserved.length,1);
      assert.ok(Math.hypot(marek.position.x-reserved[0].x,marek.position.z-reserved[0].z)>1);
      assert.ok(!collision(marek.position),'seat approach remains outside real room colliders');
    }
    if(marek.userData.npcGesture&&emil.userData.npcGesture){
      sawBothTalk=true;assert.equal(reserved.length,0);
      assert.ok(!blocked(marek.position,emil.position));
      assert.ok(!collision(marek.position));break;
    }
  }
  assert.ok(sawReservation&&sawSit&&sawBothTalk,'actual room grid supports seat then talk');
  // Guard takes the same public bench from an existing southern east patrol
  // stop; west remains at its authored duty route, no new room waypoints.
  const eastDuty=room.npcs.find(n=>n.id==='guard').routine.points.find(p=>p.x===9&&p.z===.22);
  const westDuty=room.npcs.find(n=>n.id==='arrival_patrol_b').routine.points;
  assert.ok(eastDuty&&westDuty.length);
  for(const s of arrivalBenchSlots(bench)){
    const front={x:s.x+Math.sin(s.facing)*1.08,z:s.z+Math.cos(s.facing)*1.08};
    assert.ok(ambientNav.strictRoute(eastDuty,front)&&!collision(front),'guard duty route reaches real free bench approach');
  }
  const eastPoints=room.npcs.find(n=>n.id==='guard').routine.points;
  assert.ok(eastPoints.some(a=>westDuty.some(b=>Math.hypot(a.x-b.x,a.z-b.z)<3.35&&!blocked(a,b))),'actual guard patrols have a clear nearby exchange point');

  const count=built.colliders.length;
  const originalGlass=props.office_glass.getObjectByName('wall-body').material;
  const fixedColliders=built.colliders.map(o=>[o.x,o.z,o.w,o.d,o.h]);
  fitArrivalHall(room,built);fitArrivalHall(room,built);
  assert.equal(built.colliders.length,count);
  // ARR-ART-FINAL-01. Действующие сборки после монтажа портала и отделки.
  assert.deepEqual(built.colliders.map(o=>[o.x,o.z,o.w,o.d,o.h]),fixedColliders);
  for(const [node,x,z,yaw] of [[desk,6.23,-9.04,0],[chair,5.6037,-8.1984,2.78],
    [cabinet,-6.57,-8.86,0],[seat,-5.8,-7.81,0]]){
    assert.deepEqual(node.position.toArray(),[x,0,z]);
    assert.ok(Math.abs(node.rotation.y-yaw)<1e-6);
    assert.deepEqual(node.scale.toArray(),[1,1,1]);
  }
  for(const id of ['office_corner','office_glass']){
    const glass=props[id].getObjectByName('wall-body').material;
    assert.notEqual(glass,originalGlass);
    assert.ok(glass.transparent&&!glass.depthWrite&&glass.opacity>0&&glass.opacity<originalGlass.opacity*.5);
    assert.ok(glass.envMapIntensity<originalGlass.envMapIntensity*.5);
    assert.ok(props[id].getObjectByName('office-glazing').userData.noPick);
  }
  const treads=group.getObjectByName('arrival-treads');
  const footBounds=new THREE.Box3().setFromObject(treads,true);
  assert.ok(treads.userData.noPick&&footBounds.min.y>0&&footBounds.max.y<.009);
  assert.ok(footBounds.min.x<-5&&footBounds.max.x>9);
  const hatch=props.arrival_registration.getObjectByName('arrival-reader');
  assert.ok(hatch.userData.noPick&&!hatch.castShadow);
  assert.equal(props.arrival_registration.children.filter(n=>n.name===hatch.name).length,1);
  const aim=JSON.parse(readFileSync(new URL('assets/data/config.json',ROOT),'utf8')).camera.aimOffset;
  const toCamera=new THREE.Vector3().copy(aim).normalize();
  const entranceHits=(point,parts)=>{
    const ray=new THREE.Raycaster(point,toCamera,0,8),hits=[];
    for(const node of parts)node.traverseVisible(m=>{
      if(m.isMesh&&m.layers.mask)THREE.Mesh.prototype.raycast.call(m,ray,hits);
    });
    return hits;
  };
  group.updateMatrixWorld(true);
  const cross=staff('cross');
  for(const dx of [-.18,0,.18])for(const y of [1.14,1.55,1.72,1.82,1.9]){
    const hits=entranceHits(new THREE.Vector3(cross.x+dx,y,cross.z),[
      props.arrival_registration,props.registry_west,props.registry_east,built.arrivalFrames[1]]);
    assert.equal(hits.length,0,'counter sight '+y+' '+hits[0]?.object.name);
  }
  for(const x of [-6.934,-6.826,-6.718,-6.61])assert.equal(beam('exam_work',[x,1.332,-8.546]),1);
  const grate=group.children.filter(o=>o.name==='arrival-entry-grate');
  assert.equal(grate.length,1);
  assert.ok(grate[0].userData.noPick && new THREE.Box3().setFromObject(grate[0]).max.y<.035);
  const trimMeshes=group.children.filter(m=>m.name.startsWith('arrival-'));
  for(const [side,id] of [['w','corner_west'],['s','south']]){
    const diffuser=group.getObjectByName('arrival-sconce-lens-'+side);
    assert.ok(diffuser.userData.noPick && built.arrivalTrim.get('wall:'+side).includes(diffuser));
    assert.ok(diffuser.material.color.r>0 && diffuser.material.color.r<=1);
    const box=new THREE.Box3().setFromObject(diffuser,true);
    assert.ok(box.min.y>2.4 && box.max.y<room.h && box.distanceToPoint(fixture(id).position)<.5,id);
  }
  const diffusers=group.getObjectByName('arrival-diffusers');
  assert.ok(diffusers.material.color.r>0 && diffusers.material.color.r<1.2);
  // У светильников игровое raycast отключено. Треугольники проверяем
  // штатным методом Mesh, сохраняя запрет перехвата кликов.
  const overhead=(mesh,position)=>{
    const up=new THREE.Raycaster(position.clone().add(new THREE.Vector3(0,-.03,0)),
      new THREE.Vector3(0,1,0),0,.2);
    assert.equal(up.intersectObject(mesh).length,0);
    mesh.updateWorldMatrix(true,false);
    const hits=[];
    THREE.Mesh.prototype.raycast.call(mesh,up,hits);
    return hits[0]?.point.y;
  };
  for(const id of ['workbench','exam_work','mira_work']){
    const l=fixture(id);
    assert.ok(overhead(diffusers,l.position)>2.7,id);
  }
  assert.equal(built.arrivalFrames.length,3);
  for(const [i,frame] of built.arrivalFrames.entries()){
    const sign=frame.getObjectByName('arrival-sign');
    assert.ok(sign?.userData.noPick && sign.material.isMeshStandardMaterial);
    const toKey=keyLight.position.clone().sub(sign.getWorldPosition(new THREE.Vector3())).normalize();
    assert.ok(sign.getWorldDirection(new THREE.Vector3()).dot(toKey)>.2,frame.name+' stencil faces key');
    assert.ok(sign.material.roughness>=.9 && sign.material.metalness<.1);
    assert.equal(sign.userData.label,room.arrivalOpenings[i].label);
    assert.equal(sign.userData.purpose,['quest.medcheck.title','nav.arrival.corridor_door.subtitle','quest.assignment.title'][i]);
    assert.ok(sign.geometry.parameters.width>2 && sign.geometry.parameters.width<2.4);
    assert.ok(sign.position.y-sign.geometry.parameters.height/2>2.55);
    const box=new THREE.Box3().setFromObject(frame);
    const center=box.getCenter(new THREE.Vector3()), door=[exam,{x:0,z:-5.5},office][i];
    assert.ok(Math.hypot(center.x-door.x,center.z-door.z)<.1,frame.name);
    // ARR-ART-04. Проверяем сами треугольники со стороны кабинета.
    // Игровой raycast у обвязки отключён, луч клика должен проходить дальше.
    const casing=frame.getObjectByName('arrival-frame');
    assert.ok(casing.userData.noPick && casing.material.side===THREE.FrontSide);
    const rearFace=(u,y,depth,slope=0)=>{
      const origin=frame.localToWorld(new THREE.Vector3(u,y+.4*slope,depth-.4));
      const dir=new THREE.Vector3(0,-slope,1).transformDirection(frame.matrixWorld);
      const ray=new THREE.Raycaster(origin,dir,0,.6),hits=[];
      THREE.Mesh.prototype.raycast.call(casing,ray,hits);
      assert.ok(hits.some(hit=>hit.face.normal.z<-.999 &&
        Math.abs(frame.worldToLocal(hit.point.clone()).z-depth)<1e-5),frame.name+' rear '+u+','+y);
      assert.equal(ray.intersectObject(casing,false).length,0);
    };
    const opening=room.arrivalOpenings[i];
    const plane=frame.worldToLocal(props[opening.left].getWorldPosition(new THREE.Vector3())).z;
    for(const side of [-1,1]){
      const id=side<0?opening.left:opening.right;
      const local=frame.worldToLocal(props[id].getWorldPosition(new THREE.Vector3()));
      const end=local.x-side*room.objects.find(o=>o.id===id).w/2;
      for(const height of [.2,1.14,1.75,2.26])for(const dx of [.015,.035,.055,.07])
        rearFace(end-side*dx,height,plane-.255);
      rearFace(end-side*.035,1.38,plane-.255,1);
    }
    if(opening.mark==='registry'){
      for(const height of [2.636,3.11])rearFace(sign.position.x,height,plane-.257);
    }else for(const height of [2.48,3.11])rearFace(sign.position.x,height,plane-.25);
    const pool=fixture(['exam_entry','north','office_entry'][i]);
    assert.ok(pool?.isPointLight && pool.position.y>2.2 && pool.distance>pool.position.y);
    const lens=frame.getObjectByName('arrival-lens');
    assert.ok(lens.material.color.r>0 && lens.material.color.r<1);
    assert.ok(overhead(lens,pool.position)>2.35 && lens.userData.noPick,frame.name);
  }
  const moving=trimMeshes.filter(m=>m.name.includes('shutter-leaf')||m.name.includes('bay-lid'));
  assert.equal(moving.length,6);const closed=moving.map(m=>m.position.toArray());
  built.arrivalSecurityVisual.setProgress(1);
  assert.ok(moving.every((m,i)=>m.position.distanceTo(new THREE.Vector3(...closed[i]))>.3));
  built.arrivalSecurityVisual.setProgress(0);assert.deepEqual(moving.map(m=>m.position.toArray()),closed);
  for(const npc of room.npcs)for(const x of [-.5,0,.5])route(npc,{x,z:4.2});
  const update=createCutaway(room,built,new THREE.Scene()),camera=new THREE.OrthographicCamera();
  await Promise.resolve();
  // ARR-PROP-WORK: подход у западного витража, порог и гостевая сторона.
  const wallMask=id=>props[id].getObjectByName('wall-body').layers.mask;
  const beforeOffice=collectWalls(group,room.rect);
  {
    const clinic=[...room.examView.walls.map(id=>props[id]),built.arrivalFrames[0]];
    const target=new THREE.Vector3(-6.45,1,-7.75);
    camera.position.copy(target).add(aim);camera.lookAt(target);camera.updateMatrixWorld();
    update(camera,[room.spawn]);
    assert.notEqual(wallMask('exam_screen'),0,'privacy from queue');
    const chairSight=new THREE.Vector3(seat.position.x,.6,seat.position.z+.3);
    assert.ok(entranceHits(chairSight,clinic).length>0);
    for(const visitor of [exam,{x:-7.65,z:-6.2}]){
      update(camera,[visitor]);
      assert.equal(wallMask('exam_screen'),0);
      assert.notEqual(wallMask('exam_side'),0,'preserve far side of clinic');
      assert.notEqual(wallMask('office_glass'),0);
      if(visitor===exam)assert.equal(wallMask('exam_jamb'),0,'no isolated pier');
      for(const p of [chairSight,new THREE.Vector3(-6.87,1.07,-7.84),
        new THREE.Vector3(-6.826,1.332,-8.546),new THREE.Vector3(-6.55,1.73,-8.58)]){
        assert.equal(entranceHits(p,clinic).length,0,'medical approach '+p.toArray());
      }
    }
    update(camera,[room.spawn]);
    assert.notEqual(wallMask('exam_screen'),0);
    assert.notEqual(wallMask('exam_jamb'),0);
  }
  camera.position.set(.3,8,3.55);camera.lookAt(6.1,0,-6.45);
  for(const actor of [{x:4.1,z:-5.25},office,{x:6.1,z:-5.45}]){
    update(camera,[actor]);
    for(const id of ['office_side','office_corner','office_glass'])assert.equal(wallMask(id),0,id);
    assert.equal(props.office_end,undefined);
    assert.notEqual(wallMask('exam_screen'),0);
    assert.notEqual(surface.layers.mask,0);
    assert.notEqual(desk.getObjectByName('admin-display').layers.mask,0);
    assert.notEqual(chair.getObjectByName('admin_seat-surface').layers.mask,0);
  }
  update(camera,[room.spawn]);
  for(const id of ['office_side','office_corner','office_glass'])assert.notEqual(wallMask(id),0,id);
  camera.position.set(16.1,6,-1.45);camera.lookAt(6.1,0,-6.45);
  update(camera,[{x:6.1,z:-5.45}]);
  assert.notEqual(surface.layers.mask,0);
  assert.notEqual(wallMask('office_side'),0);
  // ARR-ART-05. Из гостевой зоны при двух шагах поворота рама попадала
  // на стол, а простенок закрывал кресло. Проверяем видимые треугольники.
  {
    const cm=JSON.parse(readFileSync(new URL('assets/data/config.json',ROOT),'utf8')).camera;
    const guest={x:5.55,z:-6.35};
    const entrance=group.getObjectByName('arrival-opening-office_jamb');
    const casing=entrance.getObjectByName('arrival-frame');
    const partitions=[...room.officeView.walls.map(id=>props[id]),entrance];
    const sights=room.officeView.sights.map(s=>{
      const base=props[s.id]?.position??staff(s.id)??{x:0,z:0};
      return new THREE.Vector3(base.x+s.x,s.y,base.z+s.z);
    });
    for(const steps of [0,1,2,3]){
      const offset=new THREE.Vector3().copy(cm.aimOffset);
      offset.applyAxisAngle(new THREE.Vector3(0,1,0),THREE.MathUtils.degToRad(steps*cm.keyRotateDeg));
      if(steps)offset.y=Math.hypot(offset.x,offset.z)*Math.tan(THREE.MathUtils.degToRad(cm.detailTiltDeg));
      const target=new THREE.Vector3(guest.x,cm.followHeight,guest.z);
      camera.position.copy(target).add(offset);camera.lookAt(target);camera.updateMatrixWorld();
      update(camera,[guest]);
      if(steps===0)assert.notEqual(casing.layers.mask,0);
      if(steps===2)assert.equal(casing.layers.mask,0);
      for(const sight of sights){
        const ray=new THREE.Raycaster(sight,offset.clone().normalize(),0,offset.length());
        const hits=[];
        for(const node of partitions)node.traverseVisible(m=>{
          if(m.isMesh&&camera.layers.test(m.layers))THREE.Mesh.prototype.raycast.call(m,ray,hits);
        });
        assert.equal(hits.length,0,'office view '+steps+' '+hits[0]?.object.parent.name);
      }
      update(camera,[room.spawn]);
      assert.notEqual(casing.layers.mask,0);
      for(const id of ['office_jamb','office_front'])assert.notEqual(wallMask(id),0);
    }
  }
  assert.deepEqual(collectWalls(group,room.rect),beforeOffice);
  const wayfinding=group.getObjectByName('wayfinding');
  const channel=wayfinding.getObjectByName('arrival-channel');
  const corridor=wayfinding.userData.wayfinding[0];
  assert.equal(corridor.destination,'loc_corridor');
  assert.ok(channel.userData.noPick && channel.position.z===corridor.wall.z);
  for(const z of [-12,12]){
    camera.position.set(0,8,z);camera.lookAt(0,0,0);update(camera,[]);
    assert.equal(channel.visible,z<0);
  }
  // При взгляде со стороны зала наличник уходит с луча к пациенту.
  camera.position.set(5,4,exam.z);camera.lookAt(exam.x-1,0,exam.z);
  const frame=built.arrivalFrames[0].getObjectByName('arrival-frame');
  update(camera,[{x:exam.x-1,z:exam.z}]);assert.equal(frame.layers.mask,0);
  update(camera,[]);assert.notEqual(frame.layers.mask,0);
  const inlay=group.getObjectByName('arrival-inlay');
  assert.ok(new THREE.Box3().setFromObject(inlay).max.z<0);
  for(const [side,x,z] of [['w',-20,0],['e',20,0],['n',0,-20]]){
    for(const sign of [1,-1]){
      camera.position.set(sign*x,12,sign*z);camera.lookAt(0,0,0);update(camera,[]);
      const wall=group.getObjectByName('wall:'+side);
      for(const o of room.objects.filter(o=>o.infill===side)){
        const panel=props[o.id].getObjectByName(o.assembly ? o.assembly+'-chassis' : 'wall-body');
        assert.equal(panel.layers.mask,wall.layers.mask,o.id);
      }
      if(side==='n'){
        assert.equal(desk.getObjectByName('admin-display').layers.mask,wall.layers.mask);
        assert.notEqual(surface.layers.mask,0);
      }
      for(const m of built.arrivalTrim.get(wall.name)){
        assert.equal(m.layers.mask,wall.layers.mask);
        assert.equal(m.layers.mask===0,sign===1);
      }
      assert.notEqual(inlay.layers.mask,0);
    }
  }
});

test('QA NPC routines: every authored movement anchor is reachable on its actual room grid',async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 const {projectArrivalObjects}=await import('../src/core/arrival-world.js');
 const errors=[];let count=0;
 for(const room of data.rooms.filter(r=>r.npcs?.some(n=>n.routine?.points?.length>1))){
   const flags=room.id==='loc_dock_technical'?{f_sq04_direct_open:true}:{};
   const objects=projectArrivalObjects(room,flags);
   const b=buildRoom({...room,objects:objects.filter(o=>!['library','glb'].includes(o.type)),npcs:[],enemies:[]},PALETTE,THREE);
   const libs=objects.filter(o=>['library','glb'].includes(o.type)&&o.solid!==false&&Number.isFinite(o.w)&&Number.isFinite(o.d)).map(o=>{const a=o.rotation||0;return{x:o.position.x,z:o.position.z,w:Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d:Math.abs(Math.sin(a))*o.w+Math.abs(Math.cos(a))*o.d};});
   const grid=buildGrid(room.rect,[...collectWalls(b.group,room.rect),...b.colliders,...libs]);
   for(const actor of room.npcs.filter(a=>a.routine?.points?.length>1)){
     count++;const pts=actor.routine.points;let from=actor;
     for(const to of [...pts,pts[0]]){
       const path=findPath(grid,from,to),end=path?.at(-1);
       if(!end||Math.hypot(end.x-to.x,end.z-to.z)>=.001)errors.push(`${room.id}/${actor.id}: ${from.x},${from.z} to ${to.x},${to.z}`);
       from=to;
     }
   }
   disposeModel(b.group);
 }
 assert.ok(count>=15);assert.deepEqual(errors,[]);
});

test('QA Arrival exploration: actual interactive props are reachable from room spawn, without removing walls or changing geometry',async()=>{
 const data=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8'));
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 const {projectArrivalObjects}=await import('../src/core/arrival-world.js');
 const cases={loc_cargo_warehouse:['wh_crate_4','wh_crate_5'],loc_dock_technical:['dock_crate_1'],loc_baggage_terminal:['bag_soltrans_terminal']};
 for(const [rid,ids] of Object.entries(cases)){
   const room=data.rooms.find(r=>r.id===rid);
   const objects=projectArrivalObjects(room,{});
   const b=buildRoom({...room,objects:objects.filter(o=>!['library','glb'].includes(o.type)),npcs:[],enemies:[]},PALETTE,THREE);
   const libs=objects.filter(o=>['library','glb'].includes(o.type)&&o.solid!==false&&Number.isFinite(o.w)&&Number.isFinite(o.d)).map(o=>{const a=o.rotation||0;return{x:o.position.x,z:o.position.z,w:Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d:Math.abs(Math.sin(a))*o.w+Math.abs(Math.cos(a))*o.d};});
   const grid=buildGrid(room.rect,[...collectWalls(b.group,room.rect),...b.colliders,...libs]);
   for(const id of ids){
    const obj=objects.find(o=>o.id===id), mesh=b.props[id];assert.ok(mesh.userData.interactive&&mesh.userData.dialogue===obj.dialogue,id);
    const end=findPath(grid,room.spawn,obj.position)?.at(-1);assert.ok(end&&Math.hypot(end.x-obj.position.x,end.z-obj.position.z)<2.8,id);
   }
   disposeModel(b.group);
 }
});

test('QA AQ06 signage: every public door sign targets its actual link, one mesh per room, no added collision',async()=>{
 const {loadWorld,getExits}=await import('../src/world/loader.js');
 const data=await loadWorld({modules:['arrival','cocoon','heart']});
 const links=data.links;
 const names=JSON.parse(readFileSync(new URL('assets/data/lang/ru/world.json',ROOT),'utf8'));
 let count=0,rooms=0;
 for(const room of data.rooms.filter(r=>r.signage?.length)){
  rooms++;
  // Изолируем проёмы от загрузки мебели, модели лифта и NPC.
  const native=room.objects.filter(o=>['door','lift','airlock'].includes(o.type))
    .map(({model,look,anim,...door})=>door);
  const signage=linkedSignage(room,getExits(links,room.id));
  assert.deepEqual(signage,room.signage);
  const b=buildRoom({...room,signage,objects:native,npcs:[],enemies:[]},PALETTE,THREE);
  const bare=buildRoom({...room,objects:native,npcs:[],enemies:[],signage:[]},PALETTE,THREE);
  assert.deepEqual(b.colliders,bare.colliders,room.id);
  const mesh=b.group.getObjectByName('wayfinding');
  assert.ok(mesh?.isMesh,room.id);assert.equal(mesh.castShadow,false);assert.equal(mesh.receiveShadow,false);assert.equal(mesh.userData.noPick,true);
  const plan=mesh.userData.wayfinding;
  assert.equal(plan.length,room.signage.length,room.id);assert.ok(mesh.material.map);
  assert.equal(mesh.geometry.index.count,plan.length*18,room.id);
  assert.equal(mesh.geometry.groups.length,0);
  assert.equal(b.group.children.filter(n=>n.name==='wayfinding').length,1);
  const hits=[];mesh.raycast(null,hits);assert.deepEqual(hits,[]);
  const pos=mesh.geometry.attributes.position;
  const v=i=>new THREE.Vector3().fromBufferAttribute(pos,i);
  const floors=[];
  for(const [i,sign] of plan.entries()){
   count++;
   const link=links.find(x=>x.from===sign.door);assert.ok(link,sign.door);
   const dst=data.rooms.find(r=>r.objects.some(o=>o.id===link.to));assert.equal(dst?.id,sign.destination);
   assert.ok(names[sign.label]&&names[sign.short]&&names[sign.subtitle]);
   assert.ok(Math.abs(sign.floor.x-room.rect.x)<room.rect.w/2&&Math.abs(sign.floor.z-room.rect.z)<room.rect.d/2);
   assert.ok(sign.wall.y<room.h&&sign.wall.y>2.4);
   assert.equal(Math.hypot(sign.floor.towardX,sign.floor.towardZ),1);
   const origin=i*12;
   const arrow=v(origin+4).sub(v(origin+6)).normalize();
   const door=b.props[sign.door].position;
   const aim=new THREE.Vector3(door.x-sign.floor.x,0,door.z-sign.floor.z).normalize();
   assert.ok(arrow.dot(aim)>.9999,sign.door);
   assert.ok(v(origin+4).y>0);
   const normal=new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.normal,origin);
   assert.ok(normal.dot(aim)<-.9999,sign.door);
   const floor=new THREE.Box3();
   for(let j=0;j<12;j++){
     const p=v(origin+j);
     assert.ok(Math.abs(p.x-room.rect.x)<room.rect.w/2 && Math.abs(p.z-room.rect.z)<room.rect.d/2,sign.door);
     if(j<4)assert.ok(p.y>room.objects.find(o=>o.id===sign.door).h && p.y<room.h,sign.door);
     else floor.expandByPoint(p);
   }
   for(const other of floors)assert.ok(!other.intersectsBox(floor),sign.door);
   floors.push(floor);
   assert.ok(!/корда/i.test(names[sign.label]+names[sign.short]+names[sign.subtitle]));
  }
  assert.ok(!room.signage.some(s=>s.door==='door_2'));
  let releases=0;
  for(const resource of [mesh.geometry,mesh.material,mesh.material.map])
    resource.addEventListener('dispose',()=>releases++);
  disposeModel(b.group);disposeModel(bare.group);
  assert.equal(releases,3);
 }
 assert.equal(count,30);assert.equal(rooms,16);
});



test('QA AQ09 Korda: authored height fits individual centimeter-scale model copies without affecting the template',async()=>{
 const {fitEnemyModel}=await import('../src/world/builder.js');
 const raw=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_korda_service');
 assert.equal(raw.enemies.length,3);
 const template=new THREE.Group();const mesh=new THREE.Mesh(new THREE.BoxGeometry(60,180,35),new THREE.MeshBasicMaterial());mesh.position.y=90;template.add(mesh);
 for(const enemy of raw.enemies){
   assert.equal(enemy.modelHeight,1.78);
   const copy=template.clone(true);const fitted=fitEnemyModel(copy,enemy.modelHeight,THREE);
   const box=new THREE.Box3().setFromObject(fitted);
   assert.ok(Math.abs(box.max.y-1.78)<1e-8);assert.ok(Math.abs(box.min.y)<1e-8);
   assert.ok(box.max.x-box.min.x<1);
 }
 assert.equal(new THREE.Box3().setFromObject(template).max.y,180);
});


test('QA AQ09 Korda: actual room builder attaches and collides with human-sized hostile clones',async t=>{
 const raw=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_korda_service');
 const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js');
 const bytes=readFileSync(new URL('assets/models/Astronaut.fbx',ROOT));
 const oldWindow=globalThis.window;globalThis.window={...(oldWindow||{}),URL:globalThis.URL};
 t.after(()=>{globalThis.window=oldWindow;});
 // Actual local asset, with only texture and HTTP I/O mocked; no WebGL or browser.
 t.mock.method(THREE.TextureLoader.prototype,'load',()=>new THREE.Texture());
 const template=new FBXLoader().parse(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
 template.updateMatrixWorld(true);template.traverse(c=>{if(c.isSkinnedMesh)c.computeBoundingBox();});
 const before=new THREE.Box3().setFromObject(template).getSize(new THREE.Vector3()).y;
 console.log('Korda source FBX height:',before);
 t.mock.method(FBXLoader.prototype,'loadAsync',async()=>template);
 const built=buildRoom({...raw,objects:[],npcs:[],signage:[]},PALETTE,THREE);
 for(let i=0;i<8;i++)await Promise.resolve();
 for(const enemy of raw.enemies){
   const node=built.group.getObjectByName('enemy:'+enemy.id);assert.ok(node);
   const box=new THREE.Box3().setFromObject(node);
   assert.ok(Math.abs(box.max.y-box.min.y-1.78)<1e-6,enemy.id);
   const collider=built.colliders.find(c=>c.enemy&&c.tag===enemy.id);assert.ok(collider);assert.ok(collider.w<2.5&&collider.d<2.5);
 }
 disposeModel(built.group);
});

test('COCOON-01: all six rooms have reachable NPCs, paired exits and clear spawn points', async()=>{
 const rooms=JSON.parse(readFileSync(new URL('assets/data/world/cocoon.json',ROOT),'utf8')).rooms;
 const arrival=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms;
 const links=JSON.parse(readFileSync(new URL('assets/data/world/links.json',ROOT),'utf8')).links;
 const npcs=JSON.parse(readFileSync(new URL('assets/data/npcs.json',ROOT),'utf8'));
 const dialogs=JSON.parse(readFileSync(new URL('assets/data/dialogs.json',ROOT),'utf8'));
 const chars=JSON.parse(readFileSync(new URL('assets/data/lang/ru/characters.json',ROOT),'utf8'));
 const words=JSON.parse(readFileSync(new URL('assets/data/lang/ru/dialogues.json',ROOT),'utf8'));
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 assert.deepEqual(rooms.map(r=>r.id).sort(),['loc_cocoon_cantina','loc_cocoon_dining','loc_cocoon_hub','loc_cocoon_sector_z','loc_cocoon_water','loc_cocoon_workers']);
 assert.deepEqual(rooms.flatMap(r=>r.npcs.map(a=>a.id)).sort(),['cocoon_ilya_baranov','cocoon_jun_park','cocoon_lena_santos','cocoon_nadia_volkova']);
 for(const room of rooms) {
  const b=buildRoom({...room,objects:room.objects.filter(o=>!['library','glb'].includes(o.type)),npcs:[],enemies:[]},PALETTE,THREE);
  const libs=room.objects.filter(o=>['library','glb'].includes(o.type)&&o.solid!==false).map(o=>{let a=o.rotation||0;return{x:o.position.x,z:o.position.z,w:Math.abs(Math.cos(a))*o.w+Math.abs(Math.sin(a))*o.d,d:Math.abs(Math.sin(a))*o.w+Math.abs(Math.cos(a))*o.d};});
  const grid=buildGrid(room.rect,[...collectWalls(b.group,room.rect),...b.colliders,...libs]);
  for(const actor of room.npcs) {
   assert.ok(npcs[actor.id]&&chars[npcs[actor.id].name]&&dialogs[actor.dialogue],actor.id);
   assert.ok(words[dialogs[actor.dialogue].text],actor.id);
   for(const choice of dialogs[actor.dialogue].choices){assert.ok(words[choice.text]);if(choice.next)assert.ok(words[dialogs[choice.next]?.text]);}
   const end=findPath(grid,room.spawn,actor)?.at(-1);
   assert.ok(end&&Math.hypot(end.x-actor.x,end.z-actor.z)<1.6,actor.id);
  }
  for(const out of room.objects.filter(o=>o.type==='door')) {
   const link=links.find(x=>x.from===out.tag);assert.ok(link&&link.access===1);
   assert.ok(links.some(x=>x.from===link.to&&x.to===link.from));
   assert.ok([...rooms,...arrival].some(r=>r.objects.some(x=>x.tag===link.to)));
   const inbound=links.find(x=>x.to===out.tag);
   const end=findPath(grid,room.spawn,inbound.spawn)?.at(-1);
   assert.ok(end&&Math.hypot(end.x-inbound.spawn.x,end.z-inbound.spawn.z)<.7,out.id);
  }
  disposeModel(b.group);
 }
});

test('NPC-REGISTRY: все игровые ссылки на модели и именные GLB-клипы существуют', async () => {
  const {CHARACTERS, LOOKS}=await import('../src/data.js');
  const registry=JSON.parse(readFileSync(new URL('assets/data/npcs.json',ROOT),'utf8'));
  const namesByFile=new Map();
  function clipNames(file){
    if(namesByFile.has(file))return namesByFile.get(file);
    const fd=openSync(new URL(file,ROOT),'r');
    try{
      const head=Buffer.alloc(20);assert.equal(readSync(fd,head),20,file);
      assert.equal(head.subarray(0,4).toString(),'glTF',file);
      const size=head.readUInt32LE(12);
      assert.ok(size>0 && size<=16*1024*1024,file);
      const chunk=Buffer.alloc(size);assert.equal(readSync(fd,chunk),size,file);
      const set=new Set((JSON.parse(chunk.toString()).animations||[]).map(a=>a.name));
      namesByFile.set(file,set);return set;
    }finally{closeSync(fd);}
  }
  for(const [id,def] of [...Object.entries(CHARACTERS),...Object.entries(LOOKS)]){
    if(def.model?.url)assert.ok(existsSync(new URL(def.model.url,ROOT)),id+' model '+def.model.url);
    if(def.clipLibrary)assert.ok(clipNames(def.clipLibrary).size>0,id+' library');
    for(const [k,spec] of Object.entries(def.anims||{})){
      const [path,clip]=String(spec).split('#');
      assert.ok(existsSync(new URL(path,ROOT)),id+' '+k+' '+path);
      if(clip&&path.toLowerCase().endsWith('.glb'))assert.ok(clipNames(path).has(clip),id+' '+k+' '+clip);
    }
  }
  for(const id of ['ares_droid_low','helios_mix']){
    assert.equal(CHARACTERS[id].model.url.replace(/^\.\//,''),registry.enemies[id].model);
  }
});

test('ASTRA-06W: частная, неподтверждённая и внутренняя двери не создают указатели', () => {
  const sign={door:'exit',destination:'hall',label:'nav.arrival.corridor'};
  const room={id:'a',module:'arrival',signage:[sign]};
  const exit={fromRoom:'a',from:'exit',toRoom:'hall',kind:'door'};
  for(const change of [{toRoom:null},{toRoom:'b'},{fromRoom:'b'},{hidden:true},{secret:true},{kind:'other'}])
    assert.deepEqual(linkedSignage(room,[{...exit,...change}]),[]);
  assert.deepEqual(linkedSignage({...room,signage:[]},[exit]),[]);
  const geo={cx:3,cz:4,h:3.2,w:6,d:5};
  const door={tag:'exit',side:'n',axis:'x',fixed:-2.5,along:2.3,height:2.4,width:1};
  for(const change of [{interior:true},{object:{hidden:true}},{object:{secret:true}}])
    assert.deepEqual(planWayfinding(room,geo,[{...door,...change}]),[]);
  const p=planWayfinding({...room,signage:[sign,sign]},geo,[door]);
  assert.equal(p.length,1);
  assert.ok(p[0].wall.x+p[0].width/2<geo.cx+geo.w/2);
  assert.equal(p[0].floor.x,geo.cx+door.along);
  const shelf={position:{x:4.55,z:2.7},rotation:Math.PI/2,w:.7,d:1};
  const [clear]=planWayfinding({...room,objects:[shelf]},geo,[{...door,along:0}]);
  assert.ok(clear.floor.width<clear.width);
  assert.ok(clear.floor.x+clear.floor.width/2<shelf.position.x-shelf.d/2);
});

test('ASTRA-06W: штатный портал R7, поворот камеры, неизменные кадры и точка клика', () => {
  const room=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_main');
  const visible={...room,objects:room.objects.filter(o=>o.id==='main_door'),npcs:[],enemies:[]};
  const built=buildRoom(visible,PALETTE,THREE);
  const file=openSync(new URL('assets/r7slice.glb',ROOT),'r');
  let gltf;
  try {
    const h=Buffer.alloc(20);readSync(file,h);
    const data=Buffer.alloc(h.readUInt32LE(12));readSync(file,data);
    gltf=JSON.parse(data);
  } finally { closeSync(file); }
  // Габариты частей непосредственно из POSITION, без декодирования текстур.
  function part(name) {
    const node=gltf.nodes.find(n=>n.name===name);
    const box=new THREE.Box3();
    for(const primitive of gltf.meshes[node.mesh].primitives){
      const a=gltf.accessors[primitive.attributes.POSITION];
      box.expandByPoint(new THREE.Vector3().fromArray(a.min));
      box.expandByPoint(new THREE.Vector3().fromArray(a.max));
    }
    const m=new THREE.Mesh(new THREE.BoxGeometry(...box.getSize(new THREE.Vector3()).toArray()));
    m.name=name;box.getCenter(m.position);
    return m;
  }
  const anchor=built.props.main_door;
  const door=part('R7Door'),floor=part('R7Floor');
  const before=anchor.position.clone();
  door.position.sub(anchor.position);
  anchor.clear().add(door);
  built.group.add(part('R7Wall'),floor);
  built.group.position.y=4;
  built.group.updateMatrixWorld(true);
  const mesh=built.group.getObjectByName('wayfinding');
  assert.ok(mesh.material.isMeshStandardMaterial&&mesh.material.roughness>.9&&mesh.material.metalness<.1);
  const update=createCutaway(visible,built,new THREE.Scene());
  const p=mesh.userData.wayfinding[0];
  const {index,attributes:{uv,position}}=mesh.geometry;
  const face=new THREE.Box3().setFromObject(door).min.z;
  assert.ok(p.wall.z<face);
  assert.ok(p.floor.z+p.floor.depth/2<p.wall.z);
  assert.ok(p.floor.y+4>new THREE.Box3().setFromObject(floor).max.y);
  assert.ok(position.getZ(0)<face);
  const idx=index.array.slice(),tex=uv.array.slice(),fixed=position.array.slice();
  for(const camera of [new THREE.OrthographicCamera(),new THREE.PerspectiveCamera()]){
    const turn=z=>{camera.position.set(0,12,z);camera.lookAt(0,4,0);update(camera,[]);};
    turn(-12);
    assert.deepEqual(index.array,idx);
    turn(12);
    assert.equal(door.layers.mask,0);
    assert.equal(new Set(index.array.slice(0,6)).size,1);
    assert.deepEqual(index.array.slice(6),idx.slice(6));
    assert.deepEqual(uv.array.slice(0,16),tex.slice(0,16));
    assert.equal(uv.getX(8),tex[22]);assert.equal(tex[23],1);
    assert.ok(uv.getY(8)<uv.getY(11),'при срезе видна развёрнутая подпись на палубе');
    const versions=[uv.version,index.version,mesh.material.map.version];
    turn(12);
    assert.deepEqual([uv.version,index.version,mesh.material.map.version],versions);
    turn(-12);
    assert.equal(door.layers.mask,1);
    assert.deepEqual(index.array,idx);
    assert.deepEqual(uv.array,tex);
    assert.deepEqual(position.array,fixed);
  }
  assert.deepEqual(anchor.position,before);
  disposeModel(built.group);
});

test('ARR-NAV: non-corridor Arrival sign keeps route arrow and reveals short floor caption only on cutaway',()=>{
  const room={id:'loc_corridor',module:'arrival',signage:[{door:'med',destination:'loc_medbay',
    label:'nav.arrival.medbay',short:'nav.arrival.medbay.short',subtitle:'nav.arrival.corridor_medbay_door.subtitle'}]};
  const geo={cx:0,cz:0,w:8,d:8,h:3.2};
  const door={tag:'med',side:'n',axis:'x',fixed:-4,along:0,height:2.35,width:1.3,object:{type:'door'}};
  const group=new THREE.Group(),mesh=addWayfindingMesh(group,room,geo,[door],.3,THREE);
  const p=mesh.userData.wayfinding[0];
  assert.ok(p.floor.width<=1.9&&p.floor.depth<=.76);
  assert.ok(mesh.material.isMeshStandardMaterial&&mesh.material.roughness>.9);
  const {index,attributes:{uv}}=mesh.geometry;
  const original=index.array.slice();
  const update=bindDoorSign(mesh,'med',new THREE.Box3());
  const camera=new THREE.OrthographicCamera(),toward={x:0,z:1};
  assert.ok([8,9,10,11].every(i=>uv.getY(i)===1),'caption initially hidden');
  const arrow=uv.array.slice(8,16);
  update(true,camera,toward);
  assert.equal(new Set(index.array.slice(0,6)).size,1,'wall quad hidden');
  assert.ok([8,9,10,11].every(i=>uv.getY(i)<1),'caption visible');
  assert.deepEqual(uv.array.slice(8,16),arrow,'arrow UV unchanged');
  update(false,camera,toward);
  assert.deepEqual(index.array,original);
  assert.ok([8,9,10,11].every(i=>uv.getY(i)===1),'caption hidden again');
  disposeModel(group);
});

test('ART-WAYFINDING: Arrival portal and floor use linked custom stencil lettering',()=>{
  const ctx=ctxOf(),lines=[],strokes=[];
  ctx.fillText=(...args)=>lines.push(args);
  ctx.stroke=()=>strokes.push(ctx.strokeStyle);
  const room=JSON.parse(readFileSync(new URL('assets/data/world/arrival.json',ROOT),'utf8')).rooms.find(r=>r.id==='loc_main');
  assert.equal(room.signage.length,1);
  assert.equal(room.signage[0].door,'main_door');
  assert.equal(room.signage[0].destination,'loc_corridor');
  const [layout]=paintAtlas(ctx,room.signage);
  assert.equal(layout.door,'main_door');assert.equal(layout.destination,'loc_corridor');
  assert.equal(layout.panel.code,'COR');assert.equal(layout.panel.station.text,'R-7');
  assert.equal(layout.panel.title.text,'КОРИДОР');assert.equal(layout.floor.text,'КОРИДОР');
  assert.ok(layout.panel.station.height<layout.panel.title.height);
  assert.ok(layout.panel.title.height>=36&&layout.floor.height>=30);
  assert.ok(layout.panel.station.color!==layout.panel.title.color);
  assert.notEqual(layout.panel.title.color,'#ffffff');
  assert.ok(layout.panel.title.x>=6&&layout.panel.title.x+layout.panel.title.width<=506);
  assert.ok(layout.floor.x-layout.floor.width/2>512&&layout.floor.x+layout.floor.width/2<1024);
  assert.ok(layout.floor.y>64&&layout.floor.y<122);
  assert.equal(lines.length,0,'actual localized letters are vector paths, not Canvas fillText');
  assert.ok(strokes.length>10);
});

test('ASTRA-06W: кириллица, разбиение длинной строки, контраст и границы печати атласа', () => {
  const ctx=ctxOf(),calls=[];
  ctx.measureText=text=>({width:text.length*parseInt(ctx.font.split(' ')[1])*1.05});
  ctx.fillText=(text,x,y,max)=>calls.push({text,x,y,max,ink:ctx.fillStyle,align:ctx.textAlign});
  const labels=['arrival','cocoon','heart'].map(module=>({module,label:'nav.arrival.baggage',
    short:'nav.heart.admin.short',subtitle:'nav.heart.admin.subtitle'}));
  const [arrival]=paintAtlas(ctx,labels);
  assert.equal(arrival.panel.title.text,'БАГАЖНЫЙ ТЕРМИНАЛ');
  assert.equal(arrival.floor.text,'АДМИНИСТРАЦИЯ');
  assert.equal(arrival.panel.subtitle.text,'ОБЩАЯ ЗОНА · ЛИФТ');
  assert.equal(calls.filter(c=>c.text==='БАГАЖНЫЙ').length,2);
  assert.equal(calls.filter(c=>c.text==='ТЕРМИНАЛ').length,2);
  assert.equal(calls.filter(c=>c.text==='АДМИНИСТРАЦИЯ').length,2);
  const headers=calls.filter(c=>c.text.startsWith('R-7'));
  assert.equal(new Set(headers.map(c=>c.ink)).size,2);
  assert.ok(headers.every(c=>!/[a-z]/.test(c.text)));
  for(const c of calls) {
    const left=c.x-(c.align==='center'?c.max/2:0);
    assert.ok(left>=0 && left+c.max<=(c.x>512?1024:512));
    assert.ok(c.y>0 && c.y<128*labels.length);
  }
  const styles=JSON.parse(readFileSync(new URL('assets/data/textures.json',ROOT),'utf8')).fabrics.wayfinding.styles;
  function luminance(hex){
    const rgb=hex.slice(1).match(/../g).map(c=>parseInt(c,16)/255)
      .map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  }
  for(const {panel,ink,band} of Object.values(styles))for(const color of [ink,band])
    assert.ok((luminance(color)+.05)/(luminance(panel)+.05)>4.5);
});

test('IV.9-06: при неподвижных входах нет обхода срезов и лучей, изменение данных совпадает с полным проходом', async t => {
  const { World } = await import('../src/world/index.js');
  const { addWayfindingMesh } = await import('../src/world/wayfinding.js');
  const oldDeck = World.deckReflection;
  t.after(() => { World.deckReflection = oldDeck; });
  const deck = World.deckReflection = { shadowDirty:false };
  const room = { ...roomBox([{type:'door',id:'main_door'}, {type:'door',id:'inner'}]),
    id:'loc_main', module:'arrival', h:3.2,
    signage:[{door:'main_door',destination:'loc_corridor',label:'nav.arrival.corridor'}] };
  const make = () => {
    const group = new THREE.Group();
    const panel = (name,x,z,w=2) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w,2.8,.16));
      m.name=name;
      m.position.set(x,1.4,z);
      m.layers.mask=5;
      group.add(m);
      return m;
    };
    panel('wall:s',0,5,10);
    panel('wall:n',0,-5,10);
    panel('wall:inner',0,1);
    panel('wall:inner2',-2,-1);
    const main_door=panel('exit',0,5);
    const inner=panel('door',0,0);
    inner.userData.doorState='closed';
    const sign=addWayfindingMesh(group,room,{cx:0,cz:0,w:10,d:10,h:3.2},
      [{tag:'main_door',axis:'x',side:'s',fixed:5,along:0,height:2.4,width:1.2}],.24,THREE);
    const state={count:0, shell:null};
    const built={group,props:{main_door,inner},syncCutaway(walls,doors){
      state.count++;
      state.shell=[walls.get('s').hidden,walls.get('n').hidden,doors.get('main_door').hidden];
    }};
    const update=createCutaway(room,built,new THREE.Scene());
    const snapshot=()=>({masks:group.children.map(n=>n.layers.mask),shell:state.shell,
      indices:[...sign.geometry.index.array],uv:[...sign.geometry.attributes.uv.array],dirty:deck.shadowDirty});
    t.after(()=>disposeModel(group));
    return {built,inner,main_door,state,update,snapshot};
  };
  const cached=make(), full=make();
  const ray=t.mock.method(THREE.Ray.prototype,'intersectBox');
  const actors=[new THREE.Vector3(0,0,-2),{x:2,z:-3}];
  let camera=new THREE.OrthographicCamera(-5,5,5,-5,.1,100);
  camera.position.set(0,5,10);
  camera.lookAt(0,0,0);
  function run(scene,interaction,force) {
    deck.shadowDirty=false;
    if (force) scene.update.invalidate();
    const count=scene.state.count, rays=ray.mock.callCount();
    scene.update(camera,actors,interaction);
    return {passes:scene.state.count-count,rays:ray.mock.callCount()-rays,result:scene.snapshot()};
  }
  function compare(label,changed,targets=[null,null]) {
    const a=run(cached,targets[0],false);
    const b=run(full,targets[1],true);
    assert.deepEqual(a.result,b.result,label);
    assert.equal(a.passes,Number(changed),label);
    assert.equal(b.passes,1);
    assert.equal(a.rays,changed?b.rays:0,label);
    return b.rays;
  }
  compare('первый проход',true);
  let baseline=0;
  for(let i=0;i<12;i++) baseline+=compare('покой',false);
  assert.ok(baseline>0);
  t.diagnostic('12 повторов в покое, полные проходы 12 → 0, пересечения луча с AABB '+baseline+' → 0');
  actors[0].x=3;
  compare('мутация позиции в том же массиве',true);
  actors[1].z+=.01;
  compare('движение второго персонажа',true);
  actors.pop();
  compare('сменился состав',true);
  actors.push({x:0,z:0});
  compare('новый участник',true);
  camera.position.set(2,6,-8);camera.lookAt(0,0,0);
  compare('орбита, смена стороны двери и ориентации текста',true);
  camera.lookAt(3,1,-2);
  compare('изменение направления на месте',true);
  camera.zoom=1.25;camera.updateProjectionMatrix();
  compare('зум',true);
  camera.right+=1;camera.updateProjectionMatrix();
  compare('resize',true);
  camera=new THREE.PerspectiveCamera(45,1,.1,100);
  camera.position.set(2,6,-8);camera.lookAt(3,1,-2);
  compare('другая проекция',true);
  camera.position.y+=1e-10;
  compare('без округления',true);
  for(const s of [cached,full]) s.inner.userData.doorState='open';
  compare('дверь',true);
  for(const s of [cached,full]) s.inner.visible=false;
  compare('видимость двери',true);
  const targets=[cached.inner,full.inner];
  compare('взаимодействие',true,targets);
  compare('взаимодействие в покое',false,targets);
  const twins=targets.map(n=>({position:n.position.clone()}));
  compare('другая цель в том же месте',true,twins);
  twins.forEach(n=>{n.position.z+=3;});
  compare('сдвиг той же цели',true,twins);
  compare('цель убрана',true);
  for(const s of [cached,full]) {
    const sync=s.built.syncCutaway;
    s.built.syncCutaway=(walls,doors)=>sync(walls,doors);
  }
  compare('поздняя привязка оболочки',true);
  compare('стабильная оболочка',false);
  const rebuilt=make();
  assert.equal(run(rebuilt,null,false).passes,1,'пересборка редактора не наследует снимок комнаты');
});

test('IV.9-06: нажатие штатной двери сбрасывает покой, позднее табло наследует скрытие', async () => {
  const room=roomBox([partDoor('closed')]);
  const built=buildRoom(room,PALETTE,THREE);
  const node=built.props.part_door;
  const board=new THREE.Group();
  const panel=new THREE.Mesh(new THREE.BoxGeometry(1,1,.1));
  panel.layers.mask=7;
  const ready=Promise.resolve().then(()=>board.add(panel));
  board.userData.glb={ready};
  built.props.coreweave_os_board_1=board;
  built.sliceWalls=[];
  built.group.add(board);
  let passes=0;
  built.syncCutaway=()=>passes++;
  const camera=new THREE.OrthographicCamera();
  camera.position.set(0,6,-8);camera.lookAt(0,0,0);
  const update=createCutaway(room,built,new THREE.Scene());
  update(camera,[]);
  update(camera,[]);
  assert.equal(passes,1);
  await ready;
  update(camera,[]);
  assert.equal(panel.layers.mask,0);
  assert.equal(passes,2);
  node.userData.pressAnim();
  update(camera,[]);
  assert.equal(built.doors[0].state,'open');
  assert.equal(passes,3);
  update(camera,[]);
  assert.equal(passes,3);
  camera.position.z=8;camera.lookAt(0,0,0);
  update(camera,[]);
  assert.equal(panel.layers.mask,7);
  disposeModel(built.group);
});

test('approved peaceful motions adapt to actual legacy Astronaut FBX axes', async t=>{
  const {FBXLoader}=await import('three/addons/loaders/FBXLoader.js');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {inspectCharacterRig,compareCharacterRigs}=await import('../src/world/player.js');
  const {adaptPeacefulClip}=await import('../src/world/peaceful-retarget.js');
  const normal=n=>n.toLowerCase().replace(/^mixamorig:?/,'');
  const buf=file=>{const b=readFileSync(new URL(file,ROOT));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
  const oldWindow=globalThis.window,oldCreate=globalThis.document.createElementNS;
  globalThis.window={URL};globalThis.document.createElementNS=()=>({addEventListener(){},removeEventListener(){},set src(v){}});
  try{
    const fbx=new FBXLoader().parse(buf('assets/models/Astronaut.fbx'),'');
    const glb=await new GLTFLoader().parseAsync(buf('assets/models/GG_CLIPS_ONLY.glb'),'');
    const source=inspectCharacterRig(glb.scene),target=inspectCharacterRig(fbx);
    assert.equal(source.errors.length,0);assert.equal(target.errors.length,0);
    assert.equal(compareCharacterRigs(source,target).compatible,false);
    const parents=new Map();
    function add(n){if(parents.has(n))return;const joint=source.joints.get(n),p=normal(joint.parent?.name||'');if(source.joints.has(p))add(p);parents.set(n,source.joints.has(p)?p:null);}
    for(const n of source.joints.keys())add(n);
    for(const name of ['peace_terminal_code','peace_sit_to_type','peace_typing','peace_type_to_sit','peace_talk_stand','peace_sit_talk','peace_floor_pickup','peace_press_button','peace_agree','peace_point','peace_shrug','peace_talk_female']){
      const input=glb.animations.find(a=>a.name===name);assert.ok(input,name);
      const a=adaptPeacefulClip(input,source,target,parents,normal);
      assert.ok(a.tracks.length>=41,name);assert.equal(a.duration,input.duration);assert.ok(a.tracks.every(t=>t.values.every(Number.isFinite)),name);
    }
  }finally{globalThis.window=oldWindow;globalThis.document.createElementNS=oldCreate;}
});

test('Arrival incremental hostile builder preserves static geometry and appends a single live enemy node',()=>{
 const built=buildRoom(roomWith([crate()]),PALETTE,THREE);
 const group=built.group, children=[...group.children], collisions=built.colliders.length;
 const raw={id:'arrival_test_enemy',enemy:'guard',x:1,z:1};
 let marker=null;
 const first=built.addEnemy(raw,null,node=>{marker={node,ready:node.userData.enemyReady,colliders:built.colliders.length};});
 assert.ok(first);
 assert.deepEqual(marker,{node:first,ready:true,colliders:collisions+1},'ready callback follows actual model/collider registration');
 assert.equal(built.addEnemy(raw),first,'incremental retry must not duplicate the actor');
 assert.equal(built.group,group);
 assert.ok(children.every(n=>group.children.includes(n)),'no static room geometry was replaced');
 assert.equal(group.children.filter(n=>n.userData?.tag===raw.id).length,1);
 assert.equal(first.userData.isEnemy,true);
 assert.equal(built.colliders.length,collisions+1);
 assert.equal(built.colliders.at(-1).tag,raw.id);
});


test('Fractal runtime appearance: distinct file and real shared game retarget preserve fitted wrists', async t => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { CHARACTERS, LOOKS } = await import('../src/data.js');
  const def={...CHARACTERS.noa,...LOOKS.fractal,id:'fractal_preview'};
  assert.equal(def.model.url,'./assets/models/characters/fractal/fractal.glb');
  assert.notEqual(def.model.url,CHARACTERS.neon_assault.model.url);
  assert.equal(def.clipLibrary,'./assets/models/GG_CLIPS_ONLY.glb');
  const target=rigHeader(def.model.url).group;
  const fitted=inspectCharacterRig(target);
  assert.equal(fitted.joints.size,41);
  target.add(new THREE.Mesh(new THREE.BoxGeometry(1,1.8,1),new THREE.MeshBasicMaterial()));
  const bytes=readFileSync(new URL(def.clipLibrary, ROOT));
  const library=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  assert.equal(library.animations.length,81);
  assert.deepEqual(compareCharacterRigs(inspectCharacterRig(library.scene),fitted).errors,[]);
  const loaded=[];
  t.mock.method(GLTFLoader.prototype,'loadAsync',async url=>{
    loaded.push(url);
    if(url===def.clipLibrary)return library;
    if(url===def.model.url)return {scene:target,animations:[]};
    throw new Error('unexpected model request '+url);
  });
  const ctl=await new Promise(resolve=>{
    const actor=createPlayer({def,marks:false,onReady:()=>resolve(actor)});
  });
  try{
    assert.equal(ctl.kind,'fbx','game character controller loads rig');
    assert.ok(loaded.includes(def.model.url));
    assert.ok(loaded.includes(def.clipLibrary));
    for(const name of ['lefthand','righthand','rightforearm','lefthandindex1']){
      const actual=inspectCharacterRig(ctl.model).joints.get(name);
      assert.ok(actual.position.distanceTo(fitted.joints.get(name).position)<1e-5,name+' fitted offset');
    }
    ctl.setLocomotion('walk');ctl.update(.25);
    for(const action of ['talkStand','terminalCode','typing']){
      assert.ok(ctl.act(action)>0,action);
      ctl.update(.25);
      const profile=inspectCharacterRig(ctl.model);
      for(const name of ['lefthand','righthand','rightforearm','lefthandindex1']){
        const joint=profile.joints.get(name);
        assert.ok(joint.position.distanceTo(fitted.joints.get(name).position)<1e-5,action+' '+name);
        assert.ok(joint.quaternion.toArray().every(Number.isFinite));
      }
    }
  }finally{ctl.dispose();}
});

function checkAresBay(room,built,config,walls,t){
  const {x,z,w,d}=room.rect;
  assert.deepEqual([x,z,w,d,room.h],[88,9,20,14,3.2]);
  assert.equal(built.colliders.length,10);
  assert.equal(walls.length,4);
  for(const wall of walls)assert.ok(Math.abs(Math.min(wall.w,wall.d)-.24)<1e-5);
  built.group.updateMatrixWorld(true);
  const deck=built.group.getObjectByName('ares-deck');
  const trim=[deck];
  for(const side of ['n','s','w','e']){
    const mesh=built.group.getObjectByName('ares-bulkhead-'+side);
    assert.equal(mesh.parent.name,'wall:'+side);
    const bb=new THREE.Box3().setFromObject(mesh,true);
    assert.ok(bb.min.y>0&&bb.max.y<room.h);
    assert.ok(bb.min.x>=x-w/2&&bb.max.x<=x+w/2&&bb.min.z>=z-d/2&&bb.max.z<=z+d/2);
    const intrusion={n:bb.max.z-z+d/2,s:z+d/2-bb.min.z,w:bb.max.x-x+w/2,e:x+w/2-bb.min.x};
    assert.ok(intrusion[side]<=.27,side+' perimeter trim');
    trim.push(mesh);
  }
  let triangles=0;
  for(const mesh of trim){
    assert.ok(mesh.userData.noPick&&!mesh.castShadow&&mesh.material.roughnessMap);
    for(const attr of Object.values(mesh.geometry.attributes))assert.ok(attr.array.every(Number.isFinite));
    triangles+=mesh.geometry.attributes.position.count/3;
  }
  t.diagnostic('ARES trim: '+trim.length+' meshes, '+triangles+' triangles');
  const {min,max}=new THREE.Box3().setFromObject(deck,true);
  const lips=built.group.getObjectByName('floor-grate-lips');
  if(lips)assert.ok(new THREE.Box3().setFromObject(lips,true).max.y<min.y);
  assert.ok(min.y>0&&max.y<Math.min(config.combat.cells.fog.lift,config.combat.grid.lift,config.characterContact.liftM));
  const ray=new THREE.Raycaster(new THREE.Vector3(x,3,z+.88),new THREE.Vector3(0,-1,0));
  assert.equal(ray.intersectObjects(trim,false).length,0);
  const scene=new THREE.Scene();
  scene.add(built.group);
  const lighting=JSON.parse(readFileSync(new URL('assets/data/lighting.json',ROOT),'utf8')).lighting3.arrival;
  const setup=setupLighting3(scene,room,PALETTE,lighting,THREE,0);
  try{
    assert.deepEqual(setup.lights.filter(l=>l.castShadow).map(l=>l.name),['lighting3:key']);
    const local=setup.lights.filter(l=>l.name.startsWith('lighting3:warm:'));
    assert.equal(local.length,4);
    for(const level of ['bottom','top']){
      const n=scene.getObjectByName('strip:n:'+level),west=scene.getObjectByName('strip:w:'+level);
      assert.ok(n.position.z>z-d/2+.12&&west.position.x>x-w/2+.12,'diffusers outside wall body');
    }
    for(const [id,px,pz] of [['workbench',87.5,7.5],['access',88.5,10.5]]){
      const spot=local.find(l=>l.name==='lighting3:warm:'+id);
      const toFlank=new THREE.Vector3(px,1,pz).sub(spot.position);
      assert.ok(spot.isSpotLight&&toFlank.length()<spot.distance);
      assert.ok(toFlank.angleTo(spot.target.position.clone().sub(spot.position))<spot.angle*.6);
    }
    for(const p of [room.spawn,...room.enemies]){
      assert.ok(local.some(l=>l.isPointLight&&l.position.distanceTo(new THREE.Vector3(p.x,1,p.z))<l.distance));
    }
    const update=createCutaway(room,built,scene),camera=new THREE.OrthographicCamera();
    camera.position.set(x,8,z+10);camera.lookAt(x,0,z);
    update(camera,[]);
    assert.equal(trim[2].layers.mask,0);
    assert.equal(trim[1].layers.mask,1);
    assert.equal(deck.layers.mask,1);
  }finally{setup.dispose();scene.remove(built.group);}
}

function checkCalibrationBay(room,built,config,walls,t){
  const {x,z,w,d}=room.rect;
  assert.deepEqual([x,z,w,d,room.h,room.spawn.x,room.spawn.z],[90,28,20,14,3.2,82.5,28]);
  assert.deepEqual(room.enemies.map(e=>[e.enemy,e.x,e.z]),[
    ['helios_mix',96.5,23.5],['neon_assault',96.5,26],['guard',96.5,28.5],['helios_me',96.5,31]
  ]);
  assert.equal(built.colliders.length,10);
  assert.equal(walls.length,4);
  for(const wall of walls)assert.ok(Math.abs(Math.min(wall.w,wall.d)-.24)<1e-5);
  const scene=new THREE.Scene();
  scene.add(built.group);
  scene.updateMatrixWorld(true);
  const part=id=>built.group.getObjectByName('calibration-'+id);
  const box=mesh=>new THREE.Box3().setFromObject(mesh,true);
  const scale=part('scales'),bounds=box(scale);
  assert.ok(bounds.min.y>box(built.group.getObjectByName('floor-grate-lips')).max.y);
  assert.ok(bounds.max.y<Math.min(config.combat.cells.fog.lift,config.combat.grid.lift,config.characterContact.liftM));
  const vertex=new THREE.Vector3(),points=scale.geometry.attributes.position;
  for(let i=0;i<points.count;i++){
    vertex.fromBufferAttribute(points,i).applyMatrix4(scale.matrixWorld);
    assert.ok(vertex.z<23.25||vertex.z>32.75,'scales stay beyond all six covers');
  }
  for(const side of ['n','s','e','w']){
    const mesh=part(side),{min,max}=box(mesh);
    assert.equal(mesh.parent.name,'wall:'+side);
    assert.ok(min.y>0&&max.y<room.h&&min.x>=80&&max.x<=100&&min.z>=21&&max.z<=35);
    assert.ok(({n:max.z-21,s:35-min.z,e:100-min.x,w:max.x-80})[side]<.26);
  }
  const lighting=JSON.parse(readFileSync(new URL('assets/data/lighting.json',ROOT),'utf8')).lighting3.arrival;
  const setup=setupLighting3(scene,room,PALETTE,lighting,THREE,0);
  try{
    let meshes=0,triangles=0;
    scene.traverse(node=>{
      if(!node.isMesh)return;
      meshes++;
      triangles+=(node.geometry.index?.count??node.geometry.attributes.position.count)/3;
      if(!node.name.startsWith('calibration-'))return;
      assert.ok(!node.castShadow&&node.userData.noPick&&node.material.roughnessMap);
      for(const attr of Object.values(node.geometry.attributes))assert.ok(attr.array.every(Number.isFinite));
    });
    t.diagnostic('Builds static including diffusers: '+meshes+' meshes, '+triangles+' triangles');
    assert.ok(meshes<=30&&triangles<=22000);
    assert.deepEqual(setup.lights.filter(l=>l.castShadow).map(l=>l.name),['lighting3:key']);
    const local=setup.lights.filter(l=>l.name.startsWith('lighting3:warm:'));
    assert.equal(local.length,4);
    assert.equal(scene.children.filter(n=>n.name.startsWith('strip:')).length,2);
    for(const [id,px,pz,coverZ] of [['workbench',87,21.25,24.5],['workbench',91,21.25,24.5],['access',88,34.75,32]]){
      const spot=local.find(l=>l.name==='lighting3:warm:'+id);
      const axis=spot.target.position.clone().sub(spot.position);
      for(const [py,depth] of [[1.48,pz],[1.2,coverZ]]){
        const ray=new THREE.Vector3(px,py,depth).sub(spot.position);
        assert.ok(spot.isSpotLight&&ray.length()<spot.distance&&ray.angleTo(axis)<spot.angle*.85);
      }
    }
    for(const p of [room.spawn,...room.enemies]){
      assert.ok(local.some(l=>l.isPointLight&&l.position.distanceTo(new THREE.Vector3(p.x,1,p.z))<l.distance));
    }
    const update=createCutaway(room,built,scene),camera=new THREE.OrthographicCamera();
    for(const sign of [1,-1]){
      camera.position.set(x,8,z+sign*10);camera.lookAt(x,0,z);update(camera,[]);
      assert.equal(part(sign===1?'s':'n').layers.mask,0);
      assert.equal(part(sign===1?'n':'s').layers.mask,1);
      assert.equal(scale.layers.mask,1);
    }
  }finally{setup.dispose();scene.remove(built.group);}
}

test('DEMO-TACTICAL-LAYOUT-01: two distinct loaded arena layouts retain actual cover geometry and connected tactical routes',async t=>{
 const {loadModule,findRoom}=await import('../src/world/loader.js');
 const {buildGrid,findPath}=await import('../src/world/nav.js');
 const {collectWalls}=await import('../src/world/index.js');
 const config=JSON.parse(readFileSync(new URL('assets/data/config.json',ROOT),'utf8'));
 const combat=JSON.parse(readFileSync(new URL('assets/data/combat.json',ROOT),'utf8'));
 await loadModule('arrival');
 const plans={
   loc_arena_ares:{
     positions:[[84.5,9],[86,5.5],[86,12.5],[90,5.5],[90,12.5],[91.25,9]],
     approach:{x:89.5,z:9.5},
     north:[{x:82.5,z:7.5},{x:87.5,z:7.5},{x:93.5,z:7.5}],
     south:[{x:82.5,z:10.5},{x:87.5,z:10.5},{x:93.5,z:10.5}]
   },
   loc_arena_builds:{
     positions:[[85,28.5],[87,24.5],[90,27],[92,29.8],[91,24.5],[88,32]],
     approach:{x:91.5,z:28},legacyFixture:{x:89.5,z:28},
     north:[{x:84.5,z:26.5},{x:89.5,z:25.5},{x:95.5,z:25.5}],
     south:[{x:83.5,z:30.5},{x:86.5,z:30.5},{x:91.5,z:31.5},{x:95.5,z:31.5}],
     mid:[{x:89.5,z:29.5},{x:91.5,z:28.5},{x:94.5,z:28.5}]
   }
 };
 const rects=[];
 for(const [id,plan] of Object.entries(plans)){
   const room=findRoom(id);
   assert.ok(room,id);
   assert.equal(room.objects.length,6);
   assert.deepEqual(room.objects.map(o=>[o.position.x,o.position.z]),plan.positions,id+' final authored coordinates');
   const built=buildRoom({...room,enemies:[],npcs:[]},PALETTE,THREE);
   const covers=built.colliders.filter(c=>Math.abs(c.w-2)<.001&&Math.abs(c.d-.9)<.001&&Math.abs(c.h-1.2)<.001);
   assert.equal(covers.length,6);
   const walls=collectWalls(built.group,room.rect);
   assert.ok(walls.length>=4);
   if(id==='loc_arena_ares')checkAresBay(room,built,config,walls,t);
   else {
     built.group.traverse(node=>assert.doesNotMatch(node.name,/^ares-(deck|bulkhead)/));
     checkCalibrationBay(room,built,config,walls,t);
   }
   const {x,z,w,d}=room.rect, bounds={x0:x-w/2,x1:x+w/2,z0:z-d/2,z1:z+d/2};
   const edge=o=>({x0:o.x-o.w/2,x1:o.x+o.w/2,z0:o.z-o.d/2,z1:o.z+o.d/2});
   const gap=(a,b)=>Math.hypot(Math.max(a.x0-b.x1,b.x0-a.x1,0),Math.max(a.z0-b.z1,b.z0-a.z1,0));
   for(let i=0;i<covers.length;i++){
     const c=covers[i],bb=edge(c);
     assert.ok(Math.abs(c.w-2)<.001&&Math.abs(c.d-.9)<.001&&Math.abs(c.h-1.2)<.001,id+' actual cover size');
     assert.ok(Math.abs(c.x-plan.positions[i][0])<.001&&Math.abs(c.z-plan.positions[i][1])<.001);
     assert.ok(Math.min(bb.x0-bounds.x0,bounds.x1-bb.x1,bb.z0-bounds.z0,bounds.z1-bb.z1)>=1.2);
     for(const wall of walls)assert.ok(gap(bb,wall)>=1.2,id+' cover-wall gap');
     for(let j=0;j<i;j++)assert.ok(gap(bb,edge(covers[j]))>=1.2,id+' cover-cover gap');
   }
   for(const size of [config.nav.cellSize,combat.rules.gridCellM]){
     const grid=buildGrid(room.rect,[...walls,...covers],size);
     const cellOf=p=>({i:Math.floor((p.x-grid.x0)/size),j:Math.floor((p.z-grid.z0)/size)});
     const free=p=>{const {i,j}=cellOf(p);return i>=0&&j>=0&&i<grid.w&&j<grid.h&&!grid.blocked[j*grid.w+i];};
     assert.ok(free(room.spawn),id+' player spawn blocked');
     assert.ok(room.enemies.every(free),id+' enemy placement blocked');
     const occupied=new Set(room.enemies.map(e=>{const c=cellOf(e);return c.j*grid.w+c.i;}));
     assert.equal(occupied.size,room.enemies.length);
     const route=(from,to)=>{
       assert.ok(free(from)&&free(to),id+' blocked endpoint '+JSON.stringify({size,from,to}));
       const path=findPath(grid,from,to);assert.ok(path?.length,id+' path unavailable');
       assert.deepEqual(path.at(-1),to,id+' path ends at different cell');
     };
     route(room.spawn,plan.approach);
     if(plan.legacyFixture)route(room.spawn,plan.legacyFixture);
     for(const waypoints of [plan.north,plan.south,plan.mid].filter(Boolean)){
       let from=room.spawn;
       for(const p of waypoints){route(from,p);from=p;}
     }
   }
   rects.push(plan.positions.map(([px,pz])=>[px-x,pz-z]));
   disposeModel(built.group);
 }
 assert.notDeepEqual(rects[0],rects[1],'arenas must not remain translated copies');
});

test('NPC-RUN-SOURCE: actual Helios rig compatibility with existing shared accepted clip skeleton',async()=>{
 const {CHARACTERS}=await import('../src/data.js');
 const source=inspectCharacterRig(rigHeader(CHARACTERS.noa.model.url).group);
 const helios=rigHeader(CHARACTERS.helios_me.model.url);
 const target=inspectCharacterRig(helios.group);
 const result=compareCharacterRigs(source,target);
 assert.ok(helios.names.has('run_anim2'));
 assert.equal(typeof result.compatible,'boolean');
 console.log('Helios shared-run compatibility:',result.compatible,result.errors);
});

test('GG-RIFLE-RUN: actual character controller selects full stride only for active pulse rifle and preserves other actions',async t=>{
 const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
 const {CHARACTERS}=await import('../src/data.js');
 const model=rigHeader(CHARACTERS.noa.model.url).group;
 const body=new THREE.Mesh(new THREE.BoxGeometry(1,1.8,1),new THREE.MeshBasicMaterial());body.position.y=.9;model.add(body);
 const Q=[0,0,0,1],B=[Math.sin(.3),0,0,Math.cos(.3)];
 const rotation=(n,d,q=Q,r=B)=>new THREE.QuaternionKeyframeTrack('mixamorig'+n+'.quaternion',[0,d],[...q,...r]);
 const upper=['Spine','LeftArm','LeftForeArm','LeftHand','RightArm','RightForeArm','RightHand'];
 const makeClip=(name,d)=>new THREE.AnimationClip(name,d,[rotation('LeftLeg',d),rotation('RightLeg',d),...upper.map(n=>rotation(n,d))]);
 const clips=[makeClip('idle',2),makeClip('run_anim2',.708),makeClip('rifle_run',.25),makeClip('rifle_walk',.542),
    makeClip('walk',.417),makeClip('aim',3.383),makeClip('fire',.4)];
 const bodyFile='test-hero-rifle-motion/GG_FULL_ANIM.glb';
 const weaponFile=CHARACTERS.noa.weapon;
 t.mock.method(GLTFLoader.prototype,'loadAsync',async url=>{
   if(url===bodyFile)return {scene:model,animations:clips};
   if(url===weaponFile){
     const group=new THREE.Group();group.add(new THREE.Mesh(new THREE.BoxGeometry(.3,.1,.1),new THREE.MeshBasicMaterial()));
     return {scene:group,animations:[]};
   }
   throw new Error('unexpected model request '+url);
 });
 const def={id:'noa',kind:'fbx',player:true,model:{url:bodyFile,height:1.8},weapon:weaponFile,
   anims:Object.fromEntries(['idle','run','rifleRun','rifleWalk','walk','aim','fire'].map((n,i)=>[n,bodyFile+'#'+['idle','run_anim2','rifle_run','rifle_walk','walk','aim','fire'][i]]))};
 const ctl=await new Promise(resolve=>{const a=createPlayer({def,marks:false,onReady:()=>resolve(a)});});
 try{
   assert.equal(ctl.kind,'fbx');
   ctl.setEquipment('pulserifle',null,'handR');ctl.setCombat(true);ctl.setLocomotion('run');
   assert.equal(ctl.impl.clipDuration,.708,'verified hero gets full run clip');
   ctl.update(.05,{speed:1});
   const mixed=ctl.mixer._actions.find(a=>a.getClip().name==='hero_rifle_full_stride');
   assert.ok(mixed);
   assert.ok(Math.abs(mixed.getEffectiveTimeScale()-(.708/(1.8*1.1)))<1e-6,'actual speed controls cadence');
   ctl.setEquipment('arcemitter',null,'handR'); // identical stance, different item
   assert.equal(ctl.impl.clipDuration,.25,'another rifle-family weapon retains legacy run');
   ctl.setEquipment('pulserifle',null,'handR');
   assert.equal(ctl.impl.clipDuration,.708);
   ctl.setLocomotion('walk');assert.equal(ctl.impl.clipDuration,.542,'rifle walk unchanged');
   ctl.setLocomotion('idle');assert.equal(ctl.impl.clipDuration,3.383,'aim unchanged');
   ctl.act('fire');assert.equal(ctl.motionState,'fire');assert.equal(ctl.impl.clipDuration,.4,'fire unchanged');
 }finally{ctl.dispose();}
});

test('Vonom transfer: actual R7 shutter clears a body-width path, closes exactly and leaves the frame still',async()=>{
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {arrivalShutter}=await import('../src/world/environment.js');
  const bytes=readFileSync(new URL('assets/r7slice.glb',ROOT));
  const {scene}=await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length),'');
  const door=scene.getObjectByName('R7Door'),drive=arrivalShutter(door);
  door.updateMatrixWorld(true);
  const saved=new Map();
  door.traverse(node=>{if(node.isMesh)saved.set(node,node.geometry.attributes.position.array.slice());});
  const blocked=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,3.7),new THREE.Vector3(0,0,1),0,2.1).intersectObject(door,true).length>0;
  assert.ok(blocked(.1,1));
  drive(1);
  for(let x=-.36;x<=.36;x+=.06)for(let y=.12;y<=2;y+=.08)assert.ok(!blocked(x,y),'blocked at '+[x,y]);
  assert.ok(blocked(.9,1));
  drive(0);
  for(const [mesh,original] of saved)assert.deepEqual(mesh.geometry.attributes.position.array,original);
  disposeModel(scene);
});

test('Vonom: follow through the actual corridor, restore en route and reach the authored medbay desk once',async t=>{
  const {loadWorld}=await import('../src/world/loader.js');
  const {makeNav,collectWalls}=await import('../src/world/index.js');
  const {vonomTransitCast,projectArrivalNPCs}=await import('../src/core/arrival-world.js');
  const {createNpcRoutines}=await import('../src/world/npc-routines.js');
  const json=file=>JSON.parse(readFileSync(new URL('assets/data/world/'+file+'.json',ROOT),'utf8'));
  const rooms=json('arrival').rooms.filter(r=>['loc_corridor','loc_medbay'].includes(r.id));
  const {rooms:loaded}=await loadWorld({...json('modules'),rooms,links:[]});
  const memo={loc_main:{vonom:{onward:4}}},flags={f_arrival_onboarding_complete:true};
  let previous='loc_main';
  for(const room of loaded){
    const corridor=room.id==='loc_corridor';
    const cast=projectArrivalNPCs(room,flags,true);
    const selected=vonomTransitCast(room,cast,previous,memo,false);
    const doctors=selected.filter(n=>n.id==='vonom');
    assert.equal(doctors.length,1);const doctor=doctors[0];
    const built=buildRoom({...room,npcs:[]},PALETTE,THREE);
    t.after(()=>disposeModel(built.group));
    const nav=makeNav(room,room.id,[...collectWalls(built.group,room.rect),...built.colliders]);
    const actor=new THREE.Group();
    actor.position.set(doctor.x,0,doctor.z);actor.rotation.y=doctor.rot;
    const schedule=()=>createNpcRoutines([doctor],{...built.props,vonom:actor});
    actor.userData.tag='vonom';
    let controller=schedule(),count=0;
    while(actor.visible&&count++<600){
      const p=actor.position.clone();
      controller.update(.05,nav,{flags,positions:[room.spawn]});
      assert.ok(actor.position.distanceTo(p)<=.056);
      if(count===38){
        memo[room.id]=JSON.parse(JSON.stringify(controller.snapshot()));
        const saved=vonomTransitCast(room,cast,previous,memo,true);
        assert.equal(saved.filter(n=>n.id==='vonom').length,1);
        controller=schedule();
        assert.equal(controller.restore(memo[room.id],(_,pos)=>nav.locationAt(pos.x,pos.z)===room.id),1);
      }
      if(!corridor&&actor.userData.npcActivity==='work')break;
    }
    memo[room.id]=controller.snapshot();
    if(corridor){
      assert.equal(actor.visible,false);assert.ok(memo.loc_corridor.vonom.onward>0);
      assert.equal(vonomTransitCast(room,cast,previous,memo,true).length,0);
    }else{
      const desk=cast.find(n=>n.id==='vonom');
      assert.equal(doctor.dialogue,'vonom.office.hub');
      assert.ok(Math.hypot(actor.position.x-desk.x,actor.position.z-desk.z)<.03,JSON.stringify(actor.position));
      assert.equal(actor.userData.npcActivity,'work');
    }
    previous=room.id;
  }
});

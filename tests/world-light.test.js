/* tests/world-light.test.js · светильник как объект комнаты и key комнаты.
   Запуск: node --test tests/
   Импортируется боевой src/world/builder.js и src/world/lighting3.js.
   Three лежит в vendor/ и в браузере подключён importmap-ом («three»,
   «three/addons/»); в Node импортной карты нет, поэтому те же адреса
   подставляются хуком разрешения — боевой код не правится.
   Комната в тесте без пола и стен (rect w/d и h нули): их фабрики рисуют
   CanvasTexture, а в Node DOM нет. Светильнику и key ни пол, ни стены не нужны. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const LIGHTING = JSON.parse(readFileSync(new URL('assets/data/lighting.json', ROOT), 'utf8'));

registerHooks({
  resolve(spec, context, next) {
    if (spec === 'three') return { url: new URL('vendor/three/three.module.js', ROOT).href, shortCircuit: true };
    if (spec.startsWith('three/addons/')) {
      return { url: new URL('vendor/addons/' + spec.slice('three/addons/'.length), ROOT).href, shortCircuit: true };
    }
    return next(spec, context);
  }
});

const THREE = await import('three');
const { buildRoom } = await import('../src/world/builder.js');
const { setupLighting3, shadowMapLimit, roomVisual } = await import('../src/world/lighting3.js');
const { loadWorld, getPalette } = await import('../src/world/loader.js');
const { disposeModel, floorMaterial, wallStyleMaterial, floorAccentMaterial } =
  await import('../src/world/fabrics/materials.js');

/* комната без геометрии: только объекты — пол и стены тут не проверяются */
function emptyRoom(objects) {
  return { id: 'test', rect: { x: 0, z: 0, w: 0, d: 0 }, h: 0, objects: objects || [] };
}

function lampObject(over) {
  return Object.assign({
    id: 'light_1',
    type: 'light',
    position: { x: 2, z: -3, y: 2.8 },
    light: { color: '#ffb347', intensity: 1.4, distance: 6, decay: 2, castShadow: false }
  }, over || {});
}

/* ── светильник: тип light в builder.js ──────────────────────────────────── */

test('светильник ставит PointLight по полям блока light', () => {
  const built = buildRoom(emptyRoom([lampObject()]), {}, THREE);
  assert.equal(built.lights.length, 1);
  const light = built.lights[0];
  assert.equal(light.isPointLight, true);
  assert.equal(light.color.getHexString(), 'ffb347');
  assert.equal(light.intensity, 1.4);
  assert.equal(light.distance, 6);
  assert.equal(light.decay, 2);
  assert.equal(light.castShadow, false);
});

test('поля блока light без умолчаний берутся из lighting.json (lightObject)', () => {
  const built = buildRoom(emptyRoom([lampObject({ light: {} })]), {}, THREE);
  const light = built.lights[0];
  assert.equal(light.color.getHexString(), LIGHTING.lightObject.color.slice(1).toLowerCase());
  assert.equal(light.intensity, LIGHTING.lightObject.intensity);
  assert.equal(light.distance, LIGHTING.lightObject.distance);
  assert.equal(light.decay, LIGHTING.lightObject.decay);
  assert.equal(light.castShadow, LIGHTING.lightObject.castShadow);
});

test('светильник не интерактивен и без коллизии: не в props, не в colliders', () => {
  const built = buildRoom(emptyRoom([lampObject({ event: 'open:lamp', interactive: true })]), {}, THREE);
  assert.equal(Object.keys(built.props).length, 0);
  assert.equal(built.colliders.length, 0);
});

test('светильник стоит в точке объекта: x/z из position, y — высота подвеса', () => {
  const built = buildRoom(emptyRoom([lampObject()]), {}, THREE);
  const node = built.group.getObjectByName('light:light_1');
  assert.ok(node, 'узел light:<тег> есть в комнате');
  assert.deepEqual(node.position.toArray(), [2, 2.8, -3]);
  assert.equal(node.children.filter((c) => c.isPointLight).length, 1);
});

test('без модели светильник рисует шар-заглушку', () => {
  const built = buildRoom(emptyRoom([lampObject()]), {}, THREE);
  const node = built.group.getObjectByName('light:light_1');
  const bulb = node.getObjectByName('lamp-bulb');
  assert.ok(bulb && bulb.isMesh, 'шар-заглушка внутри узла');
});

test('в updatables светильник попадает только с castShadow', () => {
  const off = buildRoom(emptyRoom([lampObject()]), {}, THREE);
  assert.equal(off.updatables.length, 0);
  const on = buildRoom(emptyRoom([lampObject({ light: { castShadow: true } })]), {}, THREE);
  assert.equal(on.updatables.length, 1);
  assert.equal(on.lights[0].castShadow, true);
  /* карта теней статичного источника не пересобирается каждый кадр */
  assert.equal(on.lights[0].shadow.autoUpdate, false);
});

/* ── key комнаты: привязка к room.rect ───────────────────────────────────── */

const json = file => JSON.parse(readFileSync(new URL('assets/data/' + file + '.json', ROOT), 'utf8'));
const modules = json('world/modules');
const finishes = json('materials').architecture.moduleFinishes;
const layout = LIGHTING.lighting3.arrival;
const graphics = json('config').graphics;
const sampleIds = ['loc_baggage_terminal','loc_cocoon_hub','loc_heart_hub','loc_iron_hub','loc_root_hub','loc_ten_hub'];

// Загружаем настоящие размеры, свет и палитры. Подмены GLB/FBX и DOM не нужны
// для сборки оболочки, поэтому предметы и актёры в этот тест не входят.
async function shells() {
  const rooms = modules.modules.flatMap(({id})=>json('world/'+id).rooms)
    .filter(r=>sampleIds.includes(r.id) || r.id==='loc_cocoon_workers' || r.id==='loc_main')
    .map(r=>({...r, objects:[], npcs:[], enemies:[], signage:[]}));
  return loadWorld({...modules,rooms,links:[]});
}

test('профили R-7: сборка шести оболочек, карты PBR, изоляция кеша и коллизии', async ()=>{
  const world = await shells();
  const colors = new Set(), keys = new Set();
  for (const id of sampleIds) {
    const room = world.rooms.find(r=>r.id===id);
    const palette = getPalette(world.modules,room.module);
    const original = {...palette};
    const spec = finishes[roomVisual(room).finish];
    const built = buildRoom(room,palette,THREE);
    const bare = buildRoom({...room,visual:false},palette,THREE);
    const floor = built.group.getObjectByName('floor-surface').material;
    const wall = built.group.getObjectByName('wall:n').getObjectByName('wall-body').material[4];
    const scoped = {...palette,shellFinish:room.module};
    assert.deepEqual(palette,original);
    assert.deepEqual(built.colliders,bare.colliders);
    assert.equal(floor,floorMaterial(scoped));
    assert.equal(floor.map,floorMaterial(palette).map);
    assert.notEqual(floor,floorMaterial(palette));
    assert.equal(wall,wallStyleMaterial(scoped,'metal'));
    assert.equal(wallStyleMaterial(scoped,'glass'),wallStyleMaterial(palette,'glass'));
    assert.equal(floorAccentMaterial(scoped).color.getHexString(),spec.marking.color.slice(1));
    for (const [material,params] of [[floor,spec.floor],[wall,spec.wall]]) {
      assert.equal(material.color.getHexString(),params.color.slice(1));
      assert.equal(material.roughness,params.roughness);
      assert.equal(material.metalness,params.metalness);
      const shader = {...THREE.ShaderLib.standard,uniforms:{}};
      material.onBeforeCompile(shader);
      assert.equal(shader.uniforms.seamWear.value,params.wear);
      assert.equal(shader.uniforms.panelParams.value.z,params.wetPolish);
      assert.equal(shader.uniforms.lining?.value.z,params.lining?.pitchM);
      assert.ok(material.map && material.roughnessMap && material.metalnessMap);
    }
    keys.add(wall.customProgramCacheKey());
    colors.add(floor.color.getHexString());
    let disposed = 0;
    floor.addEventListener('dispose',()=>disposed++);
    disposeModel(built.group);
    disposeModel(bare.group);
    assert.equal(disposed,0);
    assert.equal(floorMaterial(scoped),floor);
  }
  assert.equal(colors.size,6);
  assert.equal(keys.size,2); // общая и тканевая панели
});

test('R-7: переходы, локальный свет, одна теневая карта и освобождение полос',async()=>{
  const world=await shells(), scene=new THREE.Scene();
  const saved=JSON.stringify([layout,modules.styles]);
  for (const id of [...sampleIds,'loc_cocoon_workers','loc_baggage_terminal']) {
    const room=world.rooms.find(r=>r.id===id);
    const base=roomVisual(room).light;
    const palette=getPalette(world.modules,room.module);
    const built=buildRoom(room,palette,THREE);
    scene.add(built.group);
    const rig=setupLighting3(scene,room,palette,layout,THREE,-3.2,room.light);
    const key=scene.getObjectByName('lighting3:key');
    assert.equal(key.color.getHexString(),(room.light?.color??base.key.color).slice(1));
    assert.equal(key.intensity,room.light?.intensity??base.key.intensity);
    assert.equal(rig.exposure,room.light?.exposure??base.exposure);
    assert.equal(key.target.position.y,-3.2);
    assert.equal(rig.lights.filter(l=>l.castShadow).length,1);
    assert.equal(rig.lights.length,11);
    assert.equal(new Set(rig.lights.map(l=>l.name)).size,rig.lights.length);
    for (const light of rig.lights) {
      assert.ok(Number.isFinite(light.intensity) && light.intensity>=0);
      assert.ok(light.color.toArray().every(c=>Number.isFinite(c)&&c>=0&&c<=1));
      assert.ok(light.position.toArray().every(Number.isFinite));
    }
    for (const profile of ['opt','max','potato','opt']) {
      const cap=graphics[profile].shadow;
      assert.equal(cap>0 ? shadowMapLimit(key.shadow.mapSize.x,cap) : 0,cap);
    }
    const side=base.strips.sides[0], top=scene.getObjectByName('strip:'+side+':top');
    assert.ok(top && top.position.y<0);
    const lower=scene.getObjectByName('lighting3:strip:'+side+':bottom');
    const upper=scene.getObjectByName('lighting3:strip:'+side+':top');
    assert.ok(lower.intensity<upper.intensity);
    assert.deepEqual(upper.position.toArray(),top.position.toArray());
    let disposed=0;
    top.material.addEventListener('dispose',()=>disposed++);
    rig.dispose(); rig.dispose();
    assert.equal(disposed,1);
    assert.deepEqual(scene.children,[built.group]);
    scene.remove(built.group);
    disposeModel(built.group);
  }
  assert.equal(JSON.stringify([layout,modules.styles]),saved);
});

test('Кокон: закрытая сцена, монтаж вне проёма и приоритет полей комнаты',async()=>{
  const room=(await shells()).rooms.find(r=>r.id==='loc_cocoon_workers');
  const scene=new THREE.Scene(), shell=new THREE.Group();
  shell.name='room:'+room.id;scene.add(shell);
  for (const [center,length] of [[-4,4],[5,6]]) {
    const wall=new THREE.Group();wall.name='wall:n';
    wall.userData.lightSpan={center,length,face:1,thickness:.24};
    shell.add(wall);
  }
  const light={color:'#555555',key:{color:'#abcdef',intensity:0},hemi:{sky:'#abcdee'},
    warm:{scale:.5,overrides:{workbench:{intensity:8}}},strips:{sides:['n','n'],intensity:.7}};
  const rig=setupLighting3(scene,room,{},layout,THREE,0,light);
  assert.equal(scene.getObjectByName('lighting3:key').color.getHexString(),'abcdef');
  assert.equal(scene.getObjectByName('lighting3:key').intensity,0);
  assert.equal(scene.getObjectByName('lighting3:hemi').color.getHexString(),'abcdee');
  assert.equal(scene.getObjectByName('lighting3:warm:workbench').intensity,4);
  const strip=scene.getObjectByName('strip:n:top');
  assert.equal(strip.position.x,5);
  assert.ok(strip.geometry.parameters.width<6);
  assert.equal(scene.getObjectByName('lighting3:strip:n:bottom').intensity,.7*roomVisual(room).local.strips.lowerGain);
  assert.equal(scene.children.filter(n=>n.name==='strip:n:top').length,1);
  rig.dispose();
  const off=setupLighting3(scene,{...room,visualSpace:'public'}, {},layout,THREE,0,
    {strips:{on:false},warm:{on:false}});
  assert.equal(off.lights.length,3);
  assert.equal(scene.getObjectByName('lighting3:key').penumbra,roomVisual(room).light.key.penumbra);
  off.dispose();
});

test('loc_main сохраняет индивидуальную раскладку и отдельное покрытие',async()=>{
  const room=(await shells()).rooms.find(r=>r.id==='loc_main');
  const palette=modules.styles.arrival.palette;
  assert.equal(roomVisual(room),null);
  const scene=new THREE.Scene(),rig=setupLighting3(scene,room,palette,layout,THREE,0);
  const key=scene.getObjectByName('lighting3:key');
  assert.equal(key.intensity,layout.roomRig.loc_main.key.intensity);
  assert.equal(key.color.getHexString(),layout.roomRig.loc_main.key.color.slice(1));
  assert.equal(rig.exposure,room.light.exposure);
  assert.equal(scene.getObjectByName('strip:n:top'),undefined);
  assert.equal(floorMaterial(palette,true),floorMaterial({...palette,shellFinish:'arrival'},true));
  assert.equal(wallStyleMaterial(palette,'metal',true),wallStyleMaterial({...palette,shellFinish:'arrival'},'metal',true));
  // ARR-CINEMATIC-FINAL-01. Real luminaires and deck, no renderer.
  const {createDeckReflection}=await import('../src/world/environment.js');
  const built=buildRoom(room,palette,THREE);
  const deck=createDeckReflection(room,built,rig.lights.slice().reverse(),rig.strips);
  await deck.ready;
  const field=deck.prepareField();
  assert.equal(field.volumes.length,5);
  assert.ok(field.volumes.some(v=>v.center.x < -6 && v.center.z < -7),'exam light');
  const {width,height,data}=field.exposure.image;
  const gain=(x,z)=>{
    const u=Math.floor(width*(x-field.rect.x)/field.rect.z);
    const v=Math.floor(height*(z-field.rect.y)/field.rect.w);
    return data.slice(4*(v*width+u),4*(v*width+u)+3);
  };
  const cross=gain(0,-6.35),exam=gain(-6.87,-7.84),mira=gain(5.60,-8.20);
  assert.ok(cross[0]>cross[2] && mira[0]>mira[2] && exam[2]>exam[0]);
  const air=built.group.getObjectByName('intake-airflow');
  field.airflow.update(true,1,640);
  assert.ok(air.visible && !air.castShadow && !air.material.depthWrite && air.userData.noPick);
  field.airflow.update(false,2,640);
  assert.equal(air.visible,false);
  deck.dispose();
  assert.equal(air.parent,null);
  disposeModel(built.group);
  rig.dispose();
  assert.equal(scene.children.length,0);
});

function keyCfg() {
  return {
    key: {
      color: '#ffcf9a',
      intensity: 2.5,
      position: [10, 18, 14],
      target: [0, 0, 0],
      angle: 0.9,
      penumbra: 0.7,
      decay: 0,
      castShadow: true,
      shadowMap: 1024,
      shadowMargin: 2,
      shadowNear: 1,
      shadowFar: 40
    }
  };
}

test('key нацелен в центр комнаты и стоит на смещении от него', () => {
  const scene = new THREE.Scene();
  const room = { id: 'loc_cocoon_hub', rect: { x: 32, z: 0, w: 14, d: 14 }, h: 3.2 };
  setupLighting3(scene, room, {}, keyCfg(), THREE, 0);
  const light = scene.getObjectByName('lighting3:key');
  const target = scene.getObjectByName('lighting3:key-target');
  assert.ok(light && target);
  assert.deepEqual(target.position.toArray(), [32, 0, 0]);
  /* смещение модуля сохранено: тот же наклон и азимут, что в данных */
  assert.deepEqual(light.position.toArray(), [42, 18, 14]);
});

test('камера теней key покрывает комнату: far — до дальнего угла, near — от ближнего', () => {
  const scene = new THREE.Scene();
  const room = { id: 'loc_iron_hub', rect: { x: 64, z: 0, w: 14, d: 14 }, h: 3.4 };
  const cfg = keyCfg();
  setupLighting3(scene, room, {}, cfg, THREE, 0);

  /* источник стоит в центре комнаты плюс смещение модуля (10, 18, 14) */
  const at = new THREE.Vector3(64 + 10, 18, 0 + 14);
  const corner = new THREE.Vector3();
  let near = Infinity;
  let far = 0;
  for (const x of [64 - 7, 64 + 7]) {
    for (const z of [0 - 7, 0 + 7]) {
      for (const y of [0, room.h]) {
        const dist = corner.set(x, y, z).distanceTo(at);
        if (dist < near) near = dist;
        if (dist > far) far = dist;
      }
    }
  }
  const cam = scene.getObjectByName('lighting3:key').shadow.camera;
  const margin = cfg.key.shadowMargin;
  assert.ok(Math.abs(cam.far - (far + margin)) < 1e-6, `far ${cam.far} = дальний угол ${far} + запас`);
  assert.ok(Math.abs(cam.near - Math.max(cfg.key.shadowNear, near - margin)) < 1e-6);
});

test('свет комнаты поднимается на палубу вместе с key', () => {
  const scene = new THREE.Scene();
  const room = { id: 'loc_undeground_test', rect: { x: 24, z: 4, w: 10, d: 10 }, h: 3.2, level: -1 };
  setupLighting3(scene, room, {}, keyCfg(), THREE, -3.2);
  const light = scene.getObjectByName('lighting3:key');
  assert.equal(light.position.y, 18 - 3.2);
  assert.equal(scene.getObjectByName('lighting3:key-target').position.y, -3.2);
});

/* ── размер карты теней: профиль графики ограничивает значение из lighting ── */
test('shadowMapLimit: размер карты = min(профиль, lighting.json)', () => {
  /* opt (1024) не платит за 2048² из lighting.json */
  assert.equal(shadowMapLimit(2048, 1024), 1024);
  /* профиль выше данных размер не повышает */
  assert.equal(shadowMapLimit(1024, 2048), 1024);
  /* 0 — тени выключены целиком (renderer.shadowMap.enabled), размер не трогаем */
  assert.equal(shadowMapLimit(2048, 0), 2048);
  /* размера в данных нет — не трогаем */
  assert.equal(shadowMapLimit(0, 1024), 0);
});

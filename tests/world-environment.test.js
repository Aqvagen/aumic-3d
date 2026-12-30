/* tests/world-environment.test.js · окружение сцены и сила отражений по типу.
   Запуск: node --test tests/
   Импортируются боевые src/world/environment.js и
   src/world/fabrics/materials.js. Three лежит в vendor/ и в браузере
   подключён importmap-ом («three», «three/addons/»); в Node импортной карты
   нет, поэтому те же адреса подставляются хуком разрешения — боевой код
   не правится.
   Карта окружения считается без WebGL (environmentPixels): проверяется её
   вид — где тёплый источник, где холодный, где полоса горизонта. PMREM
   требует рендера, его тест не трогает: он проверяет, что у карты правильный
   вид и что движок ставит её в сцену. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const LIGHTING = JSON.parse(readFileSync(new URL('assets/data/lighting.json', ROOT), 'utf8'));
const TEX = JSON.parse(readFileSync(new URL('assets/data/textures.json', ROOT), 'utf8'));
const ENGINE = readFileSync(new URL('src/engine.js', ROOT), 'utf8');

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
const {
  environmentConfig, environmentPixels, environmentTexture,
  ENV_CONFIG, HAS_ENV_CONFIG, ensureEnvironment, createDeckReflection, withDeckMatrices
} = await import('../src/world/environment.js');
const { reflectIntensity } = await import('../src/world/fabrics/materials.js');

/* пиксель карты по направлению: азимут — от +x к +z, наклон — над горизонтом;
   у карты строка 0 — низ (−90°), последняя — верх (+90°) */
function pixelAt(painted, azimuthDeg, elevationDeg) {
  const x = Math.min(painted.width - 1, Math.max(0, Math.round((azimuthDeg / 360 + 0.5) * painted.width - 0.5)));
  const y = Math.min(painted.height - 1, Math.max(0, Math.round((elevationDeg / 180 + 0.5) * painted.height - 0.5)));
  const i = (y * painted.width + x) * 3;
  return [painted.data[i], painted.data[i + 1], painted.data[i + 2]];
}
const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

/* ── данные: секция environment ─────────────────────────────────────────── */

test('lighting.json: environment задаёт базу, два источника и полосу горизонта', () => {
  assert.equal(HAS_ENV_CONFIG, true);
  assert.ok(ENV_CONFIG);
  for (const key of ['size', 'base', 'warm', 'cold', 'horizon']) assert.ok(ENV_CONFIG[key], key);
  for (const key of ['color', 'intensity']) assert.ok(ENV_CONFIG.base[key], 'base.' + key);
  for (const part of ['warm', 'cold']) {
    assert.equal(typeof ENV_CONFIG[part].color, 'string', part + '.color');
    for (const key of ['intensity', 'azimuthDeg', 'elevationDeg', 'spreadDeg', 'falloff']) {
      assert.equal(typeof ENV_CONFIG[part][key], 'number', part + '.' + key);
    }
  }
  /* тёплый источник сверху и широкий, холодный — узкий и с противоположной
     стороны: иначе «одна сторона» отражений не читается */
  assert.ok(ENV_CONFIG.warm.elevationDeg > 0 && ENV_CONFIG.warm.elevationDeg < 90);
  assert.ok(ENV_CONFIG.warm.spreadDeg > ENV_CONFIG.cold.spreadDeg);
  const opposite = Math.abs(ENV_CONFIG.warm.azimuthDeg - ENV_CONFIG.cold.azimuthDeg);
  assert.ok(Math.abs(opposite - 180) < 1e-6, 'источники не напротив друг друга: ' + opposite);
});

test('environmentConfig: цвета данных и направления источников разобраны', () => {
  const C = environmentConfig(ENV_CONFIG);
  assert.deepEqual(C.size, { width: ENV_CONFIG.size.width, height: ENV_CONFIG.size.height });
  for (const part of ['warm', 'cold']) {
    assert.equal(C[part].dir.length, 3);
    assert.ok(Math.abs(Math.hypot(...C[part].dir) - 1) < 1e-6, part + ': направление не единичное');
    assert.ok(C[part].cosSpread < 1);
  }
  assert.ok(C.base.rgb.every((v) => v >= 0 && v < 1));
  assert.ok(C.base.groundDim > 0 && C.base.groundDim < 1);
});

/* ── вид карты: тёмная база, тёплый верх, холодный бок, полоса горизонта ─── */

test('карта окружения: тёплый источник сверху, напротив него темно', () => {
  const painted = environmentPixels();
  const warm = ENV_CONFIG.warm, cold = ENV_CONFIG.cold;
  const at = pixelAt(painted, warm.azimuthDeg, warm.elevationDeg);
  const opposite = pixelAt(painted, cold.azimuthDeg, warm.elevationDeg);
  assert.ok(lum(at) > 1, 'источник не читается: ' + lum(at));
  /* белая студия давала одинаковый свет кругом — здесь сторона видна */
  assert.ok(lum(opposite) < lum(at) / 10);
  assert.ok(at[0] > at[2], 'тёплый источник должен быть янтарным');
});

test('карта окружения: отражение снизу вниз не уходит — низ темнее верха', () => {
  const painted = environmentPixels();
  /* в стороне от обоих источников: сравнивается только база */
  const up = pixelAt(painted, 90, 30), down = pixelAt(painted, 90, -30);
  assert.ok(lum(up) > lum(down));
  /* база не чёрная: металл отражает темень помещения, а не пустоту */
  assert.ok(lum(pixelAt(painted, 90, -80)) > 0);
});

test('карта окружения: холодный блик узкий и с холодным оттенком', () => {
  const painted = environmentPixels();
  const cold = ENV_CONFIG.cold;
  const at = pixelAt(painted, cold.azimuthDeg, cold.elevationDeg);
  const aside = pixelAt(painted, cold.azimuthDeg + cold.spreadDeg * 4, cold.elevationDeg);
  assert.ok(at[2] > at[0], 'холодный блик должен быть синим');
  assert.ok(lum(at) > 10 * lum(aside), 'блик должен быть узким, а не заливкой');
});

test('карта окружения: у горизонта светлая полоса', () => {
  const painted = environmentPixels();
  const band = lum(pixelAt(painted, 90, 0));
  assert.ok(band > lum(pixelAt(painted, 90, 40)));
  assert.ok(band > lum(pixelAt(painted, 90, -40)));
});

test('карта окружения: размеры и значения из данных, без NaN', () => {
  const painted = environmentPixels(ENV_CONFIG, 32, 16);
  assert.equal(painted.width, 32);
  assert.equal(painted.height, 16);
  assert.equal(painted.data.length, 32 * 16 * 3);
  for (let i = 0; i < painted.data.length; i++) {
    assert.ok(Number.isFinite(painted.data[i]) && painted.data[i] >= 0, 'пиксель ' + i);
  }
  /* секции нет — карта всё равно строится по запасным значениям */
  const noConfig = environmentPixels({}, 8, 4);
  assert.equal(noConfig.data.length, 8 * 4 * 3);
});

test('текстура окружения: equirect, половина точности, строка 0 — низ карты', () => {
  const texture = environmentTexture(ENV_CONFIG);
  assert.equal(texture.isDataTexture, true);
  assert.equal(texture.mapping, THREE.EquirectangularReflectionMapping);
  assert.equal(texture.type, THREE.HalfFloatType);
  assert.equal(texture.format, THREE.RGBAFormat);
  assert.equal(texture.colorSpace, THREE.LinearSRGBColorSpace);
  assert.equal(texture.flipY, false);
  assert.equal(texture.generateMipmaps, false);
  assert.equal(texture.image.width, ENV_CONFIG.size.width);
  assert.equal(texture.image.height, ENV_CONFIG.size.height);
  assert.equal(texture.image.data.length, ENV_CONFIG.size.width * ENV_CONFIG.size.height * 4);
});

test('ensureEnvironment без собранной карты ничего не меняет и не бросает', () => {
  const scene = new THREE.Scene();
  assert.equal(ensureEnvironment(scene), null);
  assert.equal(scene.environment, null);
});

/* ── движок: точка та же, студии больше нет ─────────────────────────────── */

test('движок: RoomEnvironment не подключается и не строится, окружение ставит applyEnvironment', () => {
  /* комнаты-студии в кадре больше нет: ни импорта, ни сборки PMREM из сцены */
  assert.equal(ENGINE.includes("environments/RoomEnvironment.js"), false);
  assert.equal(ENGINE.includes('new RoomEnvironment'), false);
  assert.equal(ENGINE.includes('fromScene('), false);
  assert.ok(ENGINE.includes('applyEnvironment(scene, renderer)'));
  /* смена комнаты: окружение ставится заново, карта не пересобирается */
  assert.ok(ENGINE.includes('ensureEnvironment(scene)'));
});

test('палуба: отражение и основной проход используют один обход скелета только внутри кадра', async t => {
  const scene = new THREE.Scene(), group = new THREE.Group(), floor = new THREE.Mesh();
  floor.name = 'floor-surface';
  const actor = new THREE.Group(), body = new THREE.SkinnedMesh(), hand = new THREE.Bone();
  hand.name = 'Hand';
  body.castShadow = true;
  body.add(hand);
  body.bind(new THREE.Skeleton([hand]));
  actor.add(body);
  const door = new THREE.Group(), lamp = new THREE.PointLight();
  group.add(floor, door, lamp);
  scene.add(group, actor);
  const room = { id: 'loc_main', rect: { x: 0, z: 0, w: 6, d: 6 }, h: 3, objects: [] };
  const deck = createDeckReflection(room, { group, props: {} });
  t.after(() => deck.dispose());
  await deck.ready;
  const camera = new THREE.OrthographicCamera(-4, 4, 4, -4, .1, 30);
  camera.position.z = 10;
  let visits = 0, reflections = 0, now = 0;
  const update = hand.updateMatrixWorld;
  hand.updateMatrixWorld = function(force) { visits++; update.call(this, force); };
  // Только считаем вызовы. Нет контекста WebGL и отрисовки.
  const spy = {
    domElement: { width: 640, height: 360 }, shadowMap: { needsUpdate: true }, autoClear: true,
    getRenderTarget() {}, getClearAlpha() {}, getClearColor() {}, setRenderTarget() {}, setClearColor() {},
    render() { assert.equal(this.shadowMap.needsUpdate, false); reflections++; }
  };
  function frame(profile, shared = true) {
    visits = reflections = 0;
    withDeckMatrices(shared && scene, ready => {
      deck.update(spy, camera, profile, [{ ctl: { root: actor } }], now += 100, ready);
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld(); // WebGLRenderer r160
    });
    assert.equal(scene.matrixWorldAutoUpdate, true);
    assert.equal(spy.shadowMap.needsUpdate, true);
    return [visits, reflections];
  }
  assert.deepEqual(frame('max', false), [2, 1]);
  assert.deepEqual(frame('max', false), [2, 0]);
  assert.deepEqual(frame('max'), [1, 0]);
  hand.position.y = .4;
  assert.deepEqual(frame('max'), [1, 1]);
  assert.equal(hand.matrixWorld.elements[13], .4);
  actor.position.x = door.position.x = lamp.position.x = 1;
  assert.deepEqual(frame('max'), [1, 1]);
  for (const node of [hand, door, lamp]) assert.equal(node.matrixWorld.elements[12], 1);
  camera.position.x = 1;
  assert.deepEqual(frame('max'), [1, 1]);
  assert.deepEqual(frame('opt'), [1, 1]);
  assert.deepEqual(frame('potato'), [1, 0]);
  assert.deepEqual(frame('max'), [1, 1]);
  // Ultra keeps the max planar target and continues tracking the actor.
  assert.deepEqual(frame('ultra'), [1, 0]);
  hand.position.y = 0;
  assert.deepEqual(frame('ultra'), [1, 1]);
  assert.deepEqual(frame('ultra2'), [1, 0]);
  hand.position.y = .4;
  assert.deepEqual(frame('ultra2'), [1, 1]);
});

test('палуба: чужая сцена, ручные матрицы и исключение не отключают автоматику следующего кадра', () => {
  const scene = new THREE.Scene(), actor = new THREE.Group();
  scene.add(actor);
  assert.throws(() => withDeckMatrices(scene, ready => {
    assert.equal(ready(new THREE.Group()), false);
    assert.equal(scene.matrixWorldAutoUpdate, true);
    assert.equal(ready(actor), true);
    assert.equal(scene.matrixWorldAutoUpdate, false);
    throw new Error('interrupted frame');
  }), /interrupted frame/);
  assert.equal(scene.matrixWorldAutoUpdate, true);
  scene.matrixWorldAutoUpdate = false;
  withDeckMatrices(scene, ready => assert.equal(ready, undefined));
  assert.equal(scene.matrixWorldAutoUpdate, false);
});

/* ── сила отражений: по типу поверхности, а не одна цифра ──────────────── */

test('textures.json: сила отражений по типу — металл сильнее стены, стекло сильнее металла', () => {
  const byType = TEX.fabrics.reflect.byType;
  for (const type of ['floor', 'wall', 'metal', 'glass', 'prop', 'default']) {
    assert.equal(typeof byType[type], 'number', type);
  }
  assert.ok(byType.floor > 0.35, 'пол не должен остаться с прежней одной цифрой');
  assert.ok(byType.wall > 0.35);
  assert.ok(byType.metal > byType.wall);
  assert.ok(byType.metal > byType.floor);
  assert.ok(byType.glass > byType.metal);
  assert.ok(byType.metal < 1.25, 'металлу не 1.0 на всё: сила растёт ступенями');
});

test('reflectIntensity: число записи → её тип → источник → раздел → default', () => {
  const byType = TEX.fabrics.reflect.byType;
  /* своё число записи главнее типа */
  assert.equal(reflectIntensity({ envMapIntensity: 0.2, reflect: 'glass' }, null, 'wall'), 0.2);
  /* тип записи главнее материала-источника */
  assert.equal(reflectIntensity({ reflect: 'glass' }, { envMapIntensity: 0.7 }, 'wall'), byType.glass);
  /* материал-источник главнее типа раздела */
  assert.equal(reflectIntensity({}, { envMapIntensity: 0.7 }, 'wall'), 0.7);
  /* тип раздела — когда своей записи нет */
  assert.equal(reflectIntensity({}, null, 'floor'), byType.floor);
  /* незнакомый тип и незнакомый раздел — строка default */
  assert.equal(reflectIntensity({ reflect: 'нет-такого' }, null, 'нет-такого'), byType.default);
});

test('записи материалов: стеклянная стена и металл шкафа называют свой тип в данных', () => {
  assert.equal(TEX.fabrics.wall.styles.glass.material.reflect, 'glass');
  assert.equal(TEX.fabrics.props.materials.lockerFront.reflect, 'metal');
  /* одинаковых чисел у пола и стен больше нет: силу даёт тип */
  assert.equal(TEX.fabrics.floor.material.envMapIntensity, undefined);
  assert.equal(TEX.fabrics.wall.material.envMapIntensity, undefined);
  assert.equal(TEX.fabrics.wall.styles.metal.material.envMapIntensity, undefined);
  assert.equal(TEX.fabrics.props.materials.crateBody.envMapIntensity, undefined);
});


test('Arrival reflection retains live actor echo resources across frustum and visibility transitions',async t=>{
  const main=new THREE.Scene(), group=new THREE.Group(),floor=new THREE.Mesh();
  floor.name='floor-surface';group.add(floor);main.add(group);
  const actor=new THREE.Group(),body=new THREE.SkinnedMesh(),hand=new THREE.Bone();
  hand.name='Hand';body.castShadow=true;body.add(hand);body.bind(new THREE.Skeleton([hand]));actor.add(body);main.add(actor);
  const room={id:'loc_main',rect:{x:0,z:0,w:6,d:6},h:3,objects:[]};
  const deck=createDeckReflection(room,{group,props:{}});t.after(()=>deck.dispose());await deck.ready;
  const camera=new THREE.OrthographicCamera(-4,4,4,-4,.1,30);camera.position.z=10;
  let now=0,visible=[],disposals=0;const identities=new Set();
  const renderer={domElement:{width:640,height:360},shadowMap:{needsUpdate:true},autoClear:true,
    getRenderTarget(){},getClearAlpha(){},getClearColor(){},setRenderTarget(){},setClearColor(){},
    render(scene){visible=[];scene.traverseVisible(n=>{if(!n.isSkinnedMesh||n.geometry!==body.geometry)return;
      visible.push(n);if(!identities.has(n.material)){identities.add(n.material);n.material.addEventListener('dispose',()=>disposals++);}
    });}
  };
  const party=[{ctl:{root:actor}}];const frame=(profile='max',roster=party)=>withDeckMatrices(main,ready=>deck.update(renderer,camera,profile,roster,now+=100,ready));
  frame();assert.equal(visible.length,1);const first=visible[0];
  for(let i=0;i<12;i++){
    camera.position.x=100;frame();assert.equal(visible.length,0);
    camera.position.x=0;frame();assert.equal(visible.length,1);
  }
  actor.visible=false;frame();assert.equal(visible.length,0);
  actor.visible=true;frame();assert.equal(visible.length,1);
  assert.equal(identities.size,1,'same live source should create one reflected material, not one per visibility return');
  assert.equal(visible[0],first,'reuse exact reflected mesh');assert.equal(disposals,0);
  body.removeFromParent();frame();assert.equal(visible.length,0);assert.equal(disposals,1,'actual detached source must be retired');
  actor.add(body);frame();assert.equal(visible.length,1);assert.equal(identities.size,2);
  frame('max',[]);assert.equal(visible.length,0);assert.equal(disposals,2,'party departure must release echo');
});

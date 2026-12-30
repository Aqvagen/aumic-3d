/* ══════════════════════════════════════════════════════════════════════════
   src/world/environment.js · отражения сцены: своё окружение станции.
   Раньше scene.environment брался из RoomEnvironment — белая студия three:
   металл отражал белое ничто, «мокрого металла» в кадре не было. Здесь
   окружение строится кодом из assets/data/lighting.json → environment:
     1) база — очень тёмный серо-синий, ниже горизонта ещё темнее: металл
        отражает темень помещения и остаётся живым, а не чёрным;
     2) тёплый широкий источник сверху-сбоку — янтарный свет станции;
     3) узкий холодный блик с противоположной стороны — контраст лампам;
     4) едва заметная светлая полоса у горизонта: читается помещение,
        а не пустота.
   Карта — равнопромежуточная (equirect), как панорама: пиксель (u, v) —
   направление, v = 0 — низ, v = 1 — верх, u — азимут от +x к +z. Это та же
   координата, что у equirectUv в шейдерах three, поэтому карта встаёт в
   окружение без поворотов. Дальше — PMREMGenerator.fromEquirectangular:
   тот же путь, что был у RoomEnvironment, только вместо сцены текстура.
   Файлов нет: всё считается из чисел lighting.json. В коде ни чисел, ни
   цветов — только запасные значения FALLBACK на случай, когда секции
   environment в данных нет.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelLoadTrace } from '../engine/model-load-trace.js';
import CONFIG from '../../assets/data/config.json' with { type: 'json' };
import LIGHTING from '../../assets/data/lighting.json' with { type: 'json' };
import MATS from '../../assets/data/materials.json' with { type: 'json' };
import { keyOf } from './contracts.js';
import { createDeckSection } from './fabrics/floor.js';
import { createServiceTier } from './fabrics/props.js';
import { FABRICS, disposeModel, profileFinish } from './fabrics/materials.js';

// По короткой оси стекла видна светящаяся сердцевина и более тёмный
// край. Ширина фильтра зависит от ракурса и масштаба прибора на экране.
function bindDiffuser(mesh, part, intensity) {
  const mat = mesh.material = mesh.material.clone();
  mat.emissiveIntensity = intensity;
  mat.vertexColors = false;
  mat.roughness = 0.19;
  mat.color.multiplyScalar(0.16);
  const box = mesh.geometry.boundingBox;
  const axis = part === 'R7Floor' ? 'z' : part === 'R7Door' && mat.name === 'Warm' ? 'x' : 'y';
  const center = box.getCenter(new THREE.Vector3());
  if (axis === 'x') {
    const pos = mesh.geometry.attributes.position;
    center.x = 0;
    for (let i = 0; i < pos.count; i++) center.x += Math.abs(pos.getX(i)) / pos.count;
  }
  const radius = box.max[axis] - center[axis];
  mat.customProgramCacheKey = () => 'R7Glass:' + axis;
  mat.onBeforeCompile = shader => {
    shader.uniforms.r7Lens = { value: new THREE.Vector2(center[axis], radius) };
    shader.fragmentShader = 'uniform vec2 r7Lens;\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', `
      vec3 lensPos = cameraPosition - vViewPosition * mat3(viewMatrix);
      float offset = (${axis === 'x' ? 'abs(lensPos.x)' : 'lensPos.' + axis} - r7Lens.x) / r7Lens.y;
      float blur = min(0.65, fwidth(offset) * 0.5);
      float core = 1. - smoothstep(0.14 - blur, 1. + blur, abs(offset));
      totalEmissiveRadiance *= 0.31 + 1.09 * core;
      totalEmissiveRadiance += vec3(emissive.g * core * core * 0.13);`);
  };
  return center;
}

// UV0 — метры, UV1 — развёртка на атласе своей модели. R хранит AO, G/B —
// облучённость от тёплых и холодных приборов без динамических персонажей.
// COLOR_0.r — маска покрытия. Только выступающие фаски теряют краску.
function bindHull(shader, cfg, tread, roomFinish) {
  const sill = MATS.architecture.eastThreshold;
  const intake = MATS.architecture.shell.intakeFinish;
  shader.uniforms.r7Warm = { value: new THREE.Vector3(...cfg.warm) };
  shader.uniforms.r7Cool = { value: new THREE.Vector3(...cfg.cool) };
  shader.fragmentShader = 'uniform vec3 r7Warm, r7Cool;\n' + shader.fragmentShader.replace(
    '#include <color_fragment>', `
    vec3 r7Pos = cameraPosition - vViewPosition * mat3(viewMatrix);
    vec3 baked = texture2D(aoMap, vAoMapUv).rgb;
    float foot = 1. - smoothstep(0.02, 0.61, r7Pos.y);
    float exposed = smoothstep(0.14, 0.96, baked.r);
    float bevel = 0.;
    #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
      bevel = 1. - vColor.r;
    #endif
    float wear = 0.;
    ${roomFinish ? 'float burnish = 0.;' : ''}
    #ifdef USE_ROUGHNESSMAP
      // Непрерывный рисунок потёков между соседними панелями.
      vec2 grainUV = vec2(r7Pos.x + r7Pos.z, r7Pos.y * 0.31 + r7Pos.z * 0.13);
      float grain = texture2D(roughnessMap, grainUV * 0.62).g;
      float stain = smoothstep(0.31, 0.66, grain);
      // На фасках из голой стали приглушаем непрерывную полоску отражения.
      // Следы полировки остаются только на открытых участках кромки.
      float scuff = texture2D(roughnessMap, grainUV * 0.94 + vec2(0.32, 0.19), 1.5).g;
      wear = bevel * exposed * smoothstep(-0.06, 0.11, scuff - grain) * 0.45;
      ${roomFinish ? `
      // Створка и обвязка используют общие материалы со стеной. След
      // от рук только у стоек, от тележек — на выступах нижнего пояса.
      vec2 delta = abs(r7Pos.xz - vec2(${sill.position[0].toFixed(3)},${sill.position[2].toFixed(3)}));
      float jamb = 1. - smoothstep(0.06,0.32,abs(delta.y - ${(sill.size[2]*.5).toFixed(3)}));
      float height = abs(r7Pos.y - ${intake.contactM.toFixed(3)});
      float touch = jamb * (1. - smoothstep(0.0,${intake.contactFalloffM.toFixed(3)},height))
        * (1. - smoothstep(0.30,0.94,delta.x));
      burnish = (touch + foot * bevel * .57) * exposed * smoothstep(-.18,.16,scuff-grain);
      wear = max(wear, burnish * (.13 + .56 * bevel));
      diffuseColor.rgb *= 1. - .22 * (1. - exposed) * stain + .11 * burnish;
      ` : ''}
      diffuseColor.rgb *= 1. - 0.53 * bevel;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.28, 0.30, 0.32), wear);
      diffuseColor.rgb *= 1.05 - 0.18 * stain;
    #endif
    diffuseColor.rgb *= mix(0.48, 1.04, exposed) * (1. - foot * ${tread ? '0.' : '0.24'});`
  ).replace('#include <metalnessmap_fragment>', `
    #include <metalnessmap_fragment>
    roughnessFactor = mix(roughnessFactor, 0.54, bevel);
    roughnessFactor = mix(roughnessFactor, 0.30, wear);
    metalnessFactor = mix(metalnessFactor, 0.83, wear);
    roughnessFactor = mix(roughnessFactor, 0.74, 0.43 * (1. - exposed));
    ${roomFinish ? 'roughnessFactor = mix(roughnessFactor, 0.32, burnish * 0.64);' : ''}
  `).replace('#include <aomap_fragment>', `
    #include <aomap_fragment>
    vec3 localLight = r7Warm * baked.g + r7Cool * baked.b;
    reflectedLight.indirectDiffuse += diffuseColor.rgb * baked.r * localLight * (1. - 0.56 * metalnessFactor);
    float edgeGloss = 1. - 0.43 * bevel + 0.62 * wear;
    reflectedLight.indirectSpecular *= mix(0.18, 0.94, exposed) * edgeGloss;
    reflectedLight.directSpecular *= mix(0.26, 1., exposed) * edgeGloss;
    // Смягчить точечные пики на мелких фасках до bloom.
    float peak = max3(reflectedLight.directSpecular);
    reflectedLight.directSpecular /= 1. + max(peak - 0.29, 0.) * 1.28;
  `);
}

// Цветовой буфер отражений палубы ограничен единицей. Для узких рассеивателей
// отдельно интегрируем яркую сердцевину вдоль проекции лампы на мокрый металл.
function bindThreshold(shader, lamps, cfg) {
  const { tread } = cfg;
  shader.uniforms.r7Film = { value: new THREE.Vector3(tread.film, tread.streak, tread.spread) };
  for (const key of ['Warm', 'Cool']) {
    shader.uniforms['r7' + key + 'Bar'] = { value: lamps[key].bar };
    shader.uniforms['r7' + key + 'Flux'] = { value: lamps[key].flux };
  }
  shader.fragmentShader = `
    uniform vec4 r7WarmBar, r7CoolBar;
    uniform vec3 r7Film, r7WarmFlux, r7CoolFlux;
    float r7Lobe(vec2 delta, vec2 span, vec2 axis, float width) {
      // Анизотропное пятно вытянуто вдоль луча, не оси текстуры.
      delta -= axis * dot(axis, delta) * 0.68;
      span -= axis * dot(axis, span) * 0.68;
      delta -= span * clamp(dot(delta, span) / max(dot(span, span), 1e-6), -1., 1.);
      float d = dot(delta, delta) / (width * width);
      return 1. / (1. + d * (1. + 0.32 * d));
    }
  ` + shader.fragmentShader.replace('#include <roughnessmap_fragment>', `
    #include <roughnessmap_fragment>
    vec2 metres = r7Pos.xz;
    float patches = texture2D(roughnessMap, metres * vec2(0.21, 0.38)).g;
    float smear = texture2D(roughnessMap, metres * vec2(0.87, 0.19)).g;
    float r7Wet = r7Film.x * (1. - smoothstep(0.23, 0.42, mix(patches, smear, 0.42)));
    roughnessFactor = mix(clamp(roughnessFactor, 0.26, 0.64), 0.135, r7Wet);
    diffuseColor.rgb *= 1. - 0.28 * r7Wet;
  `).replace('#include <opaque_fragment>', `
    vec3 eye = (isOrthographic ? vec3(0., 0., 1.) : normalize(vViewPosition)) * mat3(viewMatrix);
    vec2 ray = eye.xz / max(0.19, eye.y);
    vec2 axis = ray / max(length(ray), 1e-4);
    vec2 tilt = (normal * mat3(viewMatrix)).xz;
    vec2 at = metres + clamp(tilt, -0.13, 0.13) * 0.74 + (smear - 0.32) * 0.18;
    float width = r7Film.z * (1. - 0.65 * r7Wet);
    vec2 jamb = at - vec2(0., r7WarmBar.z) - ray * (r7WarmBar.y - r7Pos.y);
    vec2 spacing = vec2(r7WarmBar.x, 0.);
    vec2 span = ray * r7WarmBar.w;
    vec2 bar = at - r7CoolBar.xz - ray * (r7CoolBar.y - r7Pos.y);
    vec3 sheen = r7WarmFlux * (r7Lobe(jamb - spacing, span, axis, width)
      + r7Lobe(jamb + spacing, span, axis, width))
      + r7CoolFlux * r7Lobe(bar, vec2(r7CoolBar.w, 0.), axis, width * 1.32);
    outgoingLight += sheen * r7Film.y * (0.13 + r7Wet) * baked.r
      * smoothstep(0.85, 0.99, dot(normal, viewMatrix[1].xyz));
    #include <opaque_fragment>
  `);
}

export async function loadR7Slice(roomId) {
  const cfg = LIGHTING.r7Slice;
  if (roomId !== cfg.room || typeof document === 'undefined') return null;
  const trace=modelLoadTrace?.begin('arrival-environment',{roomId});
  const asset = file => new URL('../../assets/' + file, import.meta.url).href;
  const loader = new THREE.TextureLoader();
  const fields = { map: 'base', roughnessMap: 'rough', normalMap: 'normal', metalnessMap: 'metal' };
  const maps = {};
  const requests = Object.entries(cfg.surfaces).flatMap(([kind, spec]) => {
    maps[kind] = {};
    return Object.entries(fields).map(async ([field, suffix]) => {
      const tex = await loader.loadAsync(asset(`${spec.prefix}-${suffix}.jpg`));
      tex.flipY = false;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = FABRICS.anisotropy;
      if (field === 'map') tex.colorSpace = THREE.SRGBColorSpace;
      maps[kind][field] = tex;
      return tex;
    });
  });
  const [model, atlas, hull, roomAtlas, terminal, ...textures] = await Promise.allSettled([
    new GLTFLoader().loadAsync(asset(cfg.model)),
    loader.loadAsync(asset(cfg.bake)),
    new GLTFLoader().loadAsync(asset(cfg.roomModel)),
    loader.loadAsync(asset(cfg.roomBake)),
    new GLTFLoader().loadAsync(asset(LIGHTING.terminalHall.model)), ...requests
  ]);
  if(trace)modelLoadTrace.mark(trace,'assets-settled');
  const scene = model.value?.scene, shell = hull.value?.scene;
  const unbound = new Set([atlas.value, roomAtlas.value, ...textures.map(result => result.value)]);
  try {
    if (!scene || !atlas.value) throw model.reason || atlas.reason;
    for (const result of textures) if (result.status === 'rejected') throw result.reason;
    const parts = {}, lamps = {};
    const finishes = new Set(), reflective = new Set();
    // R7Left / R7Right — отдельные поперечные перегородки прототипа.
    // У шлюза в зале остаются запечённая обшивка, полотно и порог.
    const portal = ['R7Floor', 'R7Door', 'R7Wall'];
    // Внутренние перегородки задаёт план loc_main. Из GLB берём только оболочку.
    const room = ['R7North', 'R7South', 'R7West', 'R7East', 'R7Base', 'door_2'];
    const complete = shell && roomAtlas.value && room.every(name => shell.getObjectByName(name));
    if (!complete) {
      console.warn('[R7Room]', hull.reason || roomAtlas.reason || 'Incomplete shell');
      if (shell) disposeModel(shell);
    }
    for (const name of complete ? portal.concat(room) : portal) {
      const original = portal.includes(name);
      const bake = original ? atlas.value : roomAtlas.value;
      bake.flipY = false;
      bake.channel = 1;
      bake.anisotropy = FABRICS.anisotropy;
      const part = parts[name] = (original ? scene : shell).getObjectByName(name);
      if (!part) throw new Error(name);
      part.traverse(mesh => {
        if (!mesh.isMesh) return;
        if (!mesh.geometry.attributes.uv) throw new Error(name + ': TEXCOORD_0');
        if (!mesh.geometry.attributes.uv1) throw new Error(name + ': TEXCOORD_1');
        mesh.receiveShadow = true;
        mesh.castShadow = name !== 'R7Floor' && name !== 'R7Base';
        let mat = mesh.material;
        if (mat.name === 'Glass') {
          mesh.castShadow = false;
          mat.setValues({ ...MATS.architecture.shell.glass, side: THREE.DoubleSide, vertexColors: false });
          return;
        }
        if (cfg.emission[mat.name]) {
          mesh.castShadow = false;
          if (!original) {
            mat.emissiveIntensity = cfg.emission[mat.name];
            mat.vertexColors = false;
            return;
          }
          const mid = bindDiffuser(mesh, name, cfg.emission[mat.name]);
          mat = mesh.material;
          if (name === 'R7Door') {
            // Обе вертикальные лампы объединены в один примитив GLB.
            const box = mesh.geometry.boundingBox;
            lamps[mat.name] = {
              bar: new THREE.Vector4(mid.x, mid.y, mid.z, mat.name === 'Warm' ? box.max.y - mid.y : box.max.x - mid.x),
              flux: mat.emissive.clone().multiplyScalar(mat.emissiveIntensity)
            };
          }
          return;
        }
        const tread = name === 'R7Floor' && mat.name === 'Paint';
        const kind = tread ? 'steel' : /^(Steel|Paint)/.exec(mat.name)?.[1].toLowerCase();
        if (kind && name === 'R7Floor') {
          // Общий материал GLB на вертикальных панелях не отражает настил.
          mat = mesh.material = mat.clone();
          reflective.add(mat);
        }
        if (finishes.has(mat)) return;
        finishes.add(mat);
        if (kind) {
          const { roughness, metalness, gain, normal } = { ...cfg.surfaces[kind], ...cfg.finishes[mat.name] };
          Object.assign(mat, maps[kind], { roughness, metalness });
          mat.normalScale.setScalar(normal);
          mat.color.multiplyScalar(gain);
          if (tread) {
            mat.color.set(cfg.tread.color);
            mat.roughness = cfg.tread.roughness;
            mat.metalness = cfg.tread.metalness;
            mat.normalScale.setScalar(cfg.tread.normal);
          }
          for (const tex of Object.values(maps[kind])) unbound.delete(tex);
        }
        mat.aoMap = bake;
        unbound.delete(bake);
        mat.aoMapIntensity = cfg.ao;
        const roomFinish = !original && !!kind;
        mat.userData.r7Metal = true;
        mat.customProgramCacheKey = () => 'R7Slice:' + tread + ':' + roomFinish + ':' + !!mat.userData.bindFloorReflection;
        mat.onBeforeCompile = shader => {
          bindHull(shader, cfg, tread, roomFinish);
          mat.userData.bindFloorReflection?.(shader, true);
          if (tread) bindThreshold(shader, lamps, cfg);
        };
      });
    }
    if (terminal.reason) console.warn('[R7Gate]', terminal.reason);
    if(trace)modelLoadTrace.mark(trace,'environment-ready');
    return { parts, reflective, hall: terminal.value?.scene };
  } catch (err) {
    console.warn('[R7Slice]', err);
    if (scene) disposeModel(scene);
    if (shell) disposeModel(shell);
    if (terminal.value) disposeModel(terminal.value.scene);
    if(trace)modelLoadTrace.mark(trace,'failed');
    return null;
  } finally {
    for (const tex of unbound) tex?.dispose();
  }
}

// R7Door is baked by tools/r7slice.py into one primitive per material.
// Keep connected pieces rigid across UV seams. Only the central shutter and
// its lock retract below the deck. The jambs, lamps and pick volume stay put.
export function arrivalShutter(root) {
  const moving=[],cfg=CONFIG.vonomTransit;
  root.traverse(mesh=>{
    const geometry=mesh.geometry, p=geometry?.attributes?.position;
    if(!mesh.isMesh||!p||!geometry.index||mesh.name==='door-threshold')return;
    const parent=Int32Array.from({length:p.count},(_,i)=>i);
    const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
    const weld=new Map();
    for(let i=0;i<p.count;i++){
      const key=[p.getX(i),p.getY(i),p.getZ(i)].join(',');
      const other=weld.get(key);
      if(other===undefined)weld.set(key,i);else parent[i]=other;
    }
    const ix=geometry.index.array;
    for(let i=0;i<ix.length;i+=3){
      const a=find(ix[i]);
      parent[find(ix[i+1])]=a;parent[find(ix[i+2])]=a;
    }
    const bounds=new Map();
    for(let i=0;i<p.count;i++){
      const k=find(i),x=p.getX(i),y=p.getY(i);
      const b=bounds.get(k)||{min:x,max:x,top:y};
      b.min=Math.min(x,b.min);b.max=Math.max(x,b.max);b.top=Math.max(y,b.top);bounds.set(k,b);
    }
    const indices=[],base=[];
    for(let i=0;i<p.count;i++){
      const b=bounds.get(find(i));
      if(b.top>cfg.panelTop||Math.max(-b.min,b.max)>cfg.panelHalfWidth||Math.abs(b.min+b.max)/2>cfg.panelCenterLimit)continue;
      indices.push(i);base.push(p.getY(i));
    }
    if(indices.length)moving.push({p,indices,base});
  });
  return progress=>{
    for(const {p,indices,base} of moving){
      for(let j=0;j<indices.length;j++)p.setY(indices[j],base[j]-cfg.shutterTravel*progress);
      p.needsUpdate=true;
    }
  };
}

// Смена оболочки после расчёта навигации. Ссылки на props, их матрицы и
// точка клика при срезанной двери остаются у исходных узлов комнаты.
export function mountR7Slice(built, slice) {
  const { parts, reflective } = slice;
  const root = new THREE.Group();
  root.name = 'R7Slice';
  root.add(parts.R7Wall, parts.R7Floor);
  built.group.add(root);
  built.sliceFloor = reflective;
  built.hall = slice.hall;
  const anchors = { main_door: parts.R7Door };
  if (parts.R7Base) {
    // Сохраняем префикс для createCutaway. Каждая сторона имеет свою
    // плоскость среза, обвязка и оба порога остаются на уровне палубы.
    for (const wall of [...built.group.children]) {
      if (!/^wall:[nswe]$/.test(wall.name)) continue;
      wall.removeFromParent();
      disposeModel(wall);
    }
    root.add(parts.R7Base);
    built.sliceWalls = [parts.R7Wall];
    for (const side of ['North', 'South', 'West', 'East']) {
      const wall = parts['R7' + side];
      wall.name = 'wall:' + side[0].toLowerCase();
      built.group.add(wall);
      built.sliceWalls.push(wall);
    }
    anchors.door_2 = parts.door_2;
  }
  for (const [tag, node] of Object.entries(anchors)) {
    const anchor = built.props[tag];
    for (const child of [...anchor.children]) {
      anchor.remove(child);
      disposeModel(child);
    }
    anchor.updateMatrix();
    node.applyMatrix4(anchor.matrix.clone().invert());
    anchor.add(node);
  }
  const { header, jamb, threshold } = LIGHTING.r7Slice;
  // Порог смоделирован в R7Floor. Двери оставляем только объём луча,
  // включая случай, когда камера убрала всё её полотно.
  function hitBox(node, spec) {
    const hit = new THREE.Mesh(new THREE.BoxGeometry(...spec.size),
      new THREE.MeshBasicMaterial({ visible: false }));
    hit.name = 'door-threshold';
    hit.position.fromArray(spec.position);
    node.add(hit);
  }
  hitBox(parts.R7Door, threshold);
  let shutter;
  built.props.main_door.userData.openForTransit=progress=>{
    shutter??=arrivalShutter(parts.R7Door);
    shutter(progress);
  };
  if (parts.door_2) hitBox(parts.door_2, MATS.architecture.eastThreshold);
  const spot = new THREE.SpotLight(header.color, header.intensity, header.distance, header.angle, header.penumbra);
  spot.position.fromArray(header.position);
  spot.target.position.fromArray(header.aim);
  spot.castShadow = true;
  spot.shadow.mapSize.setScalar(header.shadowMap);
  spot.shadow.camera.near = header.near;
  spot.shadow.bias = header.bias;
  spot.shadow.normalBias = header.normalBias;
  root.add(spot, spot.target);
  built.lights.push(spot);
  for (const pos of jamb.positions) {
    const lamp = new THREE.PointLight(jamb.color, jamb.intensity, jamb.distance);
    lamp.position.fromArray(pos);
    root.add(lamp);
    built.lights.push(lamp);
  }
  built.group.updateMatrixWorld(true);
}

const DEG = Math.PI / 180;

/* Неподвижная часть отражения. Цвет корпуса и эмиссия запекаются в вершины.
   Отражение оболочки сохраняется при срезе, как и свет от её приборов.
   Перегородки задают маску глубины. Фигуры добавляются отдельно по позе. */
function deckGeometry(roots, y, cfg, room, field) {
  const pos = [], rgb = [];
  const p = new THREE.Vector3(), color = new THREE.Color(), emission = new THREE.Color();
  const normal = new THREE.Vector3(), transform = new THREE.Matrix3();
  const { data, width, height } = field.texture.image;
  const key = field.keyDirection;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const rect = room.rect;
  for (const root of roots) {
    root.updateWorldMatrix(true, true);
    // Настенные табло не имеют опоры на полу. Без отражённой стены их
    // светящиеся прямоугольники выглядели бы самостоятельными предметами.
    if (root.getWorldPosition(p).y > y + cfg.baseTolerance) continue;
    root.traverseVisible(node => {
      if (!node.isMesh || node.isSkinnedMesh || node.isInstancedMesh) return;
      const geo = node.geometry, attr = geo.attributes.position;
      const count = geo.index?.count ?? attr?.count;
      if (!count || (!node.material.aoMap && count > cfg.maxMeshTriangles * 3)
          || pos.length >= cfg.maxTriangles * 9) return;
      const multi = Array.isArray(node.material);
      transform.getNormalMatrix(node.matrixWorld);
      for (const group of multi ? geo.groups : [{ start: 0, count }]) {
        const mat = multi ? node.material[group.materialIndex] : node.material;
        if (!mat?.visible || (mat.transparent && !mat.emissiveMap) || !mat.color) continue;
        color.copy(mat.color).multiplyScalar(cfg.body);
        const tint = mat.vertexColors && !mat.aoMap && geo.attributes.color;
        emission.setRGB(0, 0, 0);
        if (mat.emissiveMap) emission.set(cfg.screen).multiplyScalar(cfg.screenCoverage);
        else if (mat.emissive) emission.copy(mat.emissive).multiplyScalar(mat.emissiveIntensity * cfg.emission);
        const reverse = node.matrixWorld.determinant() > 0;
        for (let i = group.start; i < group.start + group.count; i += 3) {
          const start = pos.length;
          if (start >= cfg.maxTriangles * 9) return;
          for (let j = 0; j < 3; j++) {
            // При зеркальном преобразовании меняется порядок обхода грани.
            const n = i + (reverse ? 2 - j : j);
            p.fromBufferAttribute(attr, geo.index ? geo.index.getX(n) : n).applyMatrix4(node.matrixWorld);
            if (p.y < y - cfg.baseTolerance || p.y > y + room.h ||
                Math.abs(p.x - rect.x) > rect.w / 2 || Math.abs(p.z - rect.z) > rect.d / 2) {
              pos.length = rgb.length = start;
              break;
            }
            pos.push(p.x, 2 * y - Math.max(y, p.y), p.z);
            // Отражённая сторона корпуса получает ту же направленность света,
            // что и верхняя сцена. Эмиссия от ориентации грани не зависит.
            const nx = Math.floor((p.x - field.rect.x) * width / rect.w);
            const nz = Math.floor((p.z - field.rect.y) * height / rect.d);
            const texel = (Math.min(height - 1, nz) * width + Math.min(width - 1, nx)) * 4;
            const direct = geo.attributes.normal ? Math.max(0, normal.fromBufferAttribute(
              geo.attributes.normal, geo.index ? geo.index.getX(n) : n).applyNormalMatrix(transform).dot(key)) : 0;
            const ambient = 0.37 + direct * 0.63;
            const id = geo.index ? geo.index.getX(n) : n;
            rgb.push(color.r * (tint ? tint.getX(id) : 1) * (ambient + data[texel] / 255) + emission.r,
              color.g * (tint ? tint.getY(id) : 1) * (ambient + data[texel + 1] / 255) + emission.g,
              color.b * (tint ? tint.getZ(id) : 1) * (ambient + data[texel + 2] / 255) + emission.b);
          }
          if (pos.length > start) {
            a.fromArray(pos, start);
            b.fromArray(pos, start + 3).sub(a);
            c.fromArray(pos, start + 6).sub(a);
            if (b.cross(c).lengthSq() < 4 * cfg.minAreaM2 ** 2) pos.length = rgb.length = start;
          }
        }
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(rgb, 3));
  return geometry;
}

/* Кэш на уровне настила. Высота мелких опор и протяжённых корпусов
   определяет ширину контакта. RGB хранит рассеянный свет, A — заслонение. */
// Взвесь в приточном потоке у шлюзов и над открытым проходом.
// Одна пачка для всего зала. Траектория в метрах, блеск гаснет при
// выходе из пучка. Никаких спрайтов поверх стен и объектов выбора.
function intakeAir(group, sockets, airflow) {
  const centers=[], motion=[], tint=[];
  let seed=7351;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(const [id,count] of Object.entries(airflow)){
    const light=sockets.get(id);
    if(!light?.isSpotLight)continue;
    for(let i=0;i<count;i++){
      const at=light.position.clone().lerp(light.target.position,.29+.43*random());
      at.x+=(random()-.5)*1.16;
      at.z+=(random()-.5)*.82;
      centers.push(at.x,at.y,at.z);
      motion.push(random()*6.283185,.19+.23*random(),.22+.32*random(),.011+.012*random());
      tint.push(light.color.r,light.color.g,light.color.b);
    }
  }
  if(!centers.length)return null;
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(centers,3));
  geometry.setAttribute('flow',new THREE.Float32BufferAttribute(motion,4));
  geometry.setAttribute('tint',new THREE.Float32BufferAttribute(tint,3));
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius+=1;
  const material=new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, depthTest:true,
    uniforms:{seconds:{value:0},pixelHeight:{value:1}},
    vertexShader:`
      attribute vec4 flow;
      attribute vec3 tint;
      uniform float seconds, pixelHeight;
      varying vec4 light;
      void main(){
        float phase=seconds*flow.y+flow.x;
        vec3 offset=vec3(sin(phase), .57*cos(phase*1.41), .61*sin(phase*.73+flow.x));
        vec4 view=modelViewMatrix*vec4(position+offset*flow.z,1.);
        gl_Position=projectionMatrix*view;
        float depth=projectionMatrix[3][3]==0. ? max(.1,-view.z) : 1.;
        float size=.5*pixelHeight*projectionMatrix[1][1]*flow.w/depth;
        gl_PointSize=clamp(size,1.5,3.6);
        float lit=smoothstep(.0,.89,1.-abs(offset.x));
        light=vec4(tint*.41,.15*lit*smoothstep(.45,1.85,size));
      }`,
    fragmentShader:`
      varying vec4 light;
      void main(){
        vec2 d=2.*gl_PointCoord-1.;
        gl_FragColor=vec4(light.rgb,light.a*(1.-smoothstep(.0,1.,dot(d,d))));
      }`
  });
  const motes=new THREE.Points(geometry,material);
  motes.name='intake-airflow';
  motes.userData.noPick=true;
  motes.raycast=()=>{};
  motes.visible=false;
  group.add(motes);
  return {
    update(active,time,height){
      motes.visible=active;
      material.uniforms.seconds.value=time;
      material.uniforms.pixelHeight.value=height;
    },
    dispose(){motes.removeFromParent();geometry.dispose();material.dispose();}
  };
}

// Крупный рисунок света для игровой камеры. Цвет — мягкие зоны работы
// и прохода, альфа — светотень от жалюзи только на палубе. Один раз на
// комнату, без дополнительных источников света и обхода ламп в пикселе.
function intakeExposure(rect, width, height, fixtures, layout) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const base = layout.base.map(value => Math.round(160 * value));
  for (let i=0; i<pixels.length; i+=4) {
    pixels[i]=base[0]; pixels[i+1]=base[1]; pixels[i+2]=base[2]; pixels[i+3]=128;
  }
  const dx=rect.w/width, dz=rect.d/height;
  for (const [id,[offset,span,degrees,gain,shutter]] of Object.entries(layout.pools)) {
    const lamp = fixtures.get(id);
    if (!lamp) continue;
    const x0=lamp.position.x+offset[0]-rect.x+rect.w/2;
    const z0=lamp.position.z+offset[1]-rect.z+rect.d/2;
    const angle=degrees*Math.PI/180, c=Math.cos(angle), s=Math.sin(angle);
    const radius=Math.max(...span);
    const endX=Math.min(width,Math.ceil((x0+radius)/dx));
    const endZ=Math.min(height,Math.ceil((z0+radius)/dz));
    const startX=Math.max(0,Math.floor((x0-radius)/dx));
    for (let z=Math.max(0,Math.floor((z0-radius)/dz)); z<endZ; z++) {
      const v=(z+.5)*dz-z0;
      for (let x=startX; x<endX; x++) {
        const u=(x+.5)*dx-x0, along=u*c+v*s, across=v*c-u*s;
        const r2=(along/span[0])**2+(across/span[1])**2;
        if (r2>=1) continue;
        const f=(1-r2)*(1-r2), i=(z*width+x)*4;
        pixels[i]+=160*f*gain[0]; pixels[i+1]+=160*f*gain[1]; pixels[i+2]+=160*f*gain[2];
        if (shutter) {
          const wave=Math.cos(2*Math.PI*across/shutter[0]);
          pixels[i+3]+=255*f*shutter[1]*(.5-wave*wave+.6*wave);
        }
      }
    }
  }
  const texture=new THREE.DataTexture(new Uint8Array(pixels.buffer),width,height);
  texture.name='arrival-lamp-footprints';
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

function bakeProbes(room, built, lights, cfg, strips) {
  const r = room.rect, k = cfg.probeDensity;
  const w = Math.ceil(r.w * k), h = Math.ceil(r.d * k);
  const x0 = r.x - r.w / 2, z0 = r.z - r.d / 2;
  const data = new Uint8ClampedArray(w * h * 4);
  const height = new Float32Array(w * h), albedo = new Float32Array(w * h * 3);
  const contact = new Float32Array(w * h);
  const steel = new THREE.Color(cfg.floorAlbedo), wall = new THREE.Color(cfg.wallAlbedo);
  const surface = new THREE.Color();
  // Карта высот из треугольников GLB. Опоры с пустотой под сиденьем
  // отбрасывают отдельные следы, без сплошного прямоугольника под скамьёй.
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  function raster(node) {
    const g = node.geometry, attr = g.attributes.position;
    if (!attr || node.isInstancedMesh) return;
    const length = g.index?.count ?? attr.count;
    const multi = Array.isArray(node.material);
    function point(v, i) {
      v.fromBufferAttribute(attr, g.index ? g.index.getX(i) : i).applyMatrix4(node.matrixWorld);
      v.x = (v.x - x0) * k - 0.5;
      v.z = (v.z - z0) * k - 0.5;
    }
    for (const part of multi ? g.groups : [{ start: 0, count: length }]) {
      const m = multi ? node.material[part.materialIndex] : node.material;
      if (!m?.visible || m.transparent) continue;
      surface.copy(m.color || steel);
      if (m.map) surface.multiply(steel);
      surface.multiplyScalar(1 - 0.55 * (m.metalness || 0));
      for (let j = part.start; j < part.start + part.count; j += 3) {
        point(a, j); point(b, j + 1); point(c, j + 2);
        const ux = b.x - a.x, uz = b.z - a.z, vx = c.x - a.x, vz = c.z - a.z;
        const det = ux * vz - vx * uz;
        if (Math.abs(det) < 0.015) continue;
        const right = Math.min(w - 1, Math.floor(Math.max(a.x, b.x, c.x)));
        const bottom = Math.min(h - 1, Math.floor(Math.max(a.z, b.z, c.z)));
        const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)));
        for (let z = Math.max(0, Math.ceil(Math.min(a.z, b.z, c.z))); z <= bottom; z++) {
          for (let x = left; x <= right; x++) {
            const u = ((x - a.x) * vz - (z - a.z) * vx) / det;
            const v = (ux * (z - a.z) - uz * (x - a.x)) / det;
            if (u < 0 || v < 0 || u + v > 1) continue;
            const i = z * w + x, y = a.y + u * (b.y - a.y) + v * (c.y - a.y);
            // В отличие от высоты для переноса света контакт задаёт нижняя
            // поверхность. После объединения мешей зазор под скамьёй остаётся.
            if (y >= -cfg.baseTolerance && y < cfg.contactHeight) {
              const occlusion = 1 - THREE.MathUtils.smoothstep(y, cfg.baseTolerance, cfg.contactHeight);
              contact[i] = Math.max(contact[i], occlusion);
            }
            if (y <= height[i] || y > room.h) continue;
            height[i] = y;
            surface.toArray(albedo, i * 3);
          }
        }
      }
    }
  }
  built.group.updateWorldMatrix(true, true);
  for (const obj of room.objects) {
    if (obj.motion || ['door', 'airlock', 'lift'].includes(obj.type)) continue;
    built.props[obj.id || obj.tag]?.traverseVisible(node => {
      if (!node.isMesh || node.isSkinnedMesh || node.material?.transparent) return;
      raster(node);
    });
  }
  // Полутень от ближайшей опоры по обеим осям. Пересекающиеся пятна
  // сохраняют плотность одного контакта, включая узкие ножки сидений.
  const radius = cfg.softnessM * k;
  const kernel = Array.from({ length: Math.ceil(radius) + 1 }, (_, i) => Math.exp(-4 * (i / radius) ** 2));
  const horizontal = new Float32Array(w * h);
  for (let i = 0; i < contact.length; i++) {
    if (!contact[i]) continue;
    const x = i % w;
    for (let dx = Math.max(-x, 1 - kernel.length); dx < Math.min(w - x, kernel.length); dx++) {
      horizontal[i + dx] = Math.max(horizontal[i + dx], contact[i] * kernel[Math.abs(dx)]);
    }
  }
  for (let i = 0; i < horizontal.length; i++) {
    if (!horizontal[i]) continue;
    const z = Math.floor(i / w);
    for (let dz = Math.max(-z, 1 - kernel.length); dz < Math.min(h - z, kernel.length); dz++) {
      const idx = 4 * (i + w * dz) + 3;
      data[idx] = Math.max(data[idx], 255 * horizontal[i] * kernel[Math.abs(dz)]);
    }
  }
  const lamps = lights.filter(l => l.isPointLight || (l.isSpotLight && !l.castShadow));
  const axes = new Map();
  for (const lamp of lamps) {
    if (lamp.isSpotLight) axes.set(lamp, lamp.target.position.clone().sub(lamp.position).normalize());
  }
  const key = lights.find(l => l.name === 'lighting3:key');
  const keyDirection = key ? key.position.clone().sub(key.target.position).normalize() : new THREE.Vector3(0, 1, 0);
  const bounce = new THREE.Color();
  const flux = new Float32Array(w * h * 3);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const n = z * w + x, i = n * 4;
    const px = x0 + (x + 0.5) / k, pz = z0 + (z + 0.5) / k;
    const edge = Math.min(x, w - x - 1, z, h - z - 1) / k;
    data[i + 3] = Math.max(data[i + 3], 255 * Math.exp(-edge * 4));
    bounce.setRGB(0.18, 0.185, 0.19);
    for (const l of lamps) {
      const dx = px - l.position.x, dz = pz - l.position.z, dy = l.position.y - height[n];
      const distance2 = dx * dx + dz * dz + dy * dy;
      if (dy <= 0 || (l.distance && distance2 > l.distance * l.distance)) continue;
      const axis = axes.get(l);
      const cosine = axis ? (axis.x * dx - axis.y * dy + axis.z * dz) / Math.sqrt(distance2) : 1;
      const cone = l.isSpotLight ? THREE.MathUtils.smoothstep(cosine, Math.cos(l.angle),
        Math.cos(l.angle * (1 - l.penumbra))) : 1;
      if (!cone) continue;
      const fade = l.distance ? 1 - (distance2 / (l.distance * l.distance)) ** 2 : 1;
      // Диффузный вклад контактной тени. Проверяем высоту между поверхностью
      // и лампой в поле, а не трассировкой по сцене на каждом кадре.
      let visibility = 1;
      for (let step = 1; step < 5; step++) {
        const f = step / 5;
        const tx = Math.round(x - dx * k * f), tz = Math.round(z - dz * k * f);
        if (tx < 0 || tx >= w || tz < 0 || tz >= h) break;
        const obstruction = height[tz * w + tx] - height[n] - dy * f;
        if (obstruction > 0) {
          visibility = Math.min(visibility, 1 - THREE.MathUtils.smoothstep(obstruction, 0, cfg.softnessM));
          if (!visibility) break;
        }
      }
      const attenuation = l.intensity * cosine * cone * visibility * fade * fade / (0.5 + distance2);
      bounce.r += attenuation * l.color.r;
      bounce.g += attenuation * l.color.g;
      bounce.b += attenuation * l.color.b;
    }
    for (const strip of strips) {
      const d = strip.axis === 'x' ? strip.position.z - pz : strip.position.x - px;
      const factor = cfg.stripFlux * strip.intensity / (0.48 + d * d + (strip.position.y - height[n]) ** 2);
      bounce.r += strip.color.r * factor;
      bounce.g += strip.color.g * factor;
      bounce.b += strip.color.b * factor;
    }
    if (height[n] > 0) surface.fromArray(albedo, n * 3);
    else surface.copy(edge < 0.16 ? wall : steel);
    bounce.multiply(surface).multiplyScalar(1 / Math.PI).toArray(flux, n * 3);
  }
  // Однократный диффузный перенос. В каждом из восьми направлений
  // более высокая преграда отсекает дальние образцы за ней.
  const offsets = [[1,0],[0,1],[-1,0],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
  const range = Math.ceil(k * cfg.spreadM);
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const n = z * w + x, i = n * 4;
    let blocked = 0, weight = 1;
    bounce.fromArray(flux, n * 3);
    for (const dir of offsets) {
      for (let d = 1; d < range; d = d * 2 + 1) {
        const tx = x + d * dir[0], tz = z + d * dir[1];
        if (tx < 0 || tx >= w || tz < 0 || tz >= h) break;
        const p = tz * w + tx, rise = height[p] - height[n];
        const f = range / (range + d * 3);
        bounce.r += f * flux[p * 3];
        bounce.g += f * flux[p * 3 + 1];
        bounce.b += f * flux[p * 3 + 2];
        weight += f;
        if (rise > cfg.contactHeight) {
          // Подвесная консоль перекрывает меньше неба, чем сплошная опора.
          blocked += f * rise / (rise + d / k) * (0.35 + 0.65 * contact[p]);
          break;
        }
      }
    }
    data[i + 3] = Math.max(data[i + 3], 255 * Math.min(1, blocked / 3));
    const scale = 255 * cfg.bounce * (1 - data[i + 3] / 510) / weight;
    data[i] = bounce.r * scale;
    data[i + 1] = bounce.g * scale;
    data[i + 2] = bounce.b * scale;
  }
  // Сглаживаем дискретные направления рассеяния один раз после запекания.
  // В альфа-канале оставляем плотный центр контакта.
  const tmp = new Uint8ClampedArray(data.length);
  for (const stride of [4, 4 * w]) {
    const src = stride === 4 ? data : tmp, dst = stride === 4 ? tmp : data;
    for (let i = 0; i < data.length; i += 4) {
      const left = i < stride || (stride === 4 && i % (w * 4) === 0) ? i : i - stride;
      const right = i + stride >= data.length || (stride === 4 && (i + 4) % (w * 4) === 0) ? i : i + stride;
      for (let j = 0; j < 4; j++) {
        const blur = (src[left + j] + src[right + j] + 2 * src[i + j]) * 0.25;
        dst[i + j] = j === 3 ? Math.max(blur, src[i + j] * 0.91) : blur;
      }
    }
  }
  const texture = new THREE.DataTexture(new Uint8Array(data.buffer), w, h);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  // Сжатие вдоль оси светильника переводит объём пучка в единичный шар.
  // В шейдере вычисляется видимая до поверхности часть этого объёма.
  const sockets = new Map(lamps.filter(l=>l.name.startsWith('lighting3:warm:'))
    .map(l=>[l.name.slice('lighting3:warm:'.length),l]));
  const exposure = intakeExposure(r,w,h,sockets,cfg.intake);
  const airflow = intakeAir(built.group,sockets,cfg.intake.airflow);
  // Выбор по назначению, независимо от порядка слияния roomRig и room.light.
  const volumes = Object.entries(cfg.intake.beams).filter(([id])=>axes.has(sockets.get(id)))
    .slice(0, 5).map(([id,[aperture,power]]) => {
      const l=sockets.get(id);
      const axis = axes.get(l);
      const length = Math.min(l.distance || room.h, l.position.distanceTo(l.target.position));
      const center = l.position.clone().addScaledVector(axis,length*.44);
      const width = THREE.MathUtils.clamp(Math.tan(l.angle*.62)*length*.57*aperture,.48,1.55);
      return {
        center: new THREE.Vector4(center.x, center.y, center.z, 1 / width),
        emitter: new THREE.Vector4(l.position.x, l.position.y, l.position.z, length),
        axis: axis.clone().multiplyScalar(Math.sqrt(Math.max(0, 1 - (width / Math.max(width, length * 0.62)) ** 2))),
        color: l.color.clone().multiplyScalar(power*Math.min(1.05,Math.sqrt(l.intensity/19)))
      };
    });
  const { pitchM, lampStride } = FABRICS.floor.section;
  const fascia = new THREE.Vector2(pitchM, lampStride);
  return { texture, exposure, airflow, keyDirection, grade: cfg.grade, rect: new THREE.Vector4(x0, z0, r.w, r.d), volumes, fascia };
}

function stationSteel(cfg) {
  // Уже загруженные карты шлифовки. Число повторов берём из действительных
  // размеров экземпляра, иначе на балке одна риска вытянется на весь пролёт.
  const finish = profileFinish('aluminum');
  const steel = new THREE.MeshStandardMaterial({
    ...finish, roughness: finish.map ? 2.32 : .61, metalness: .61,
    normalScale: new THREE.Vector2(cfg.normalStrength,cfg.normalStrength),
    envMapIntensity: .72
  });
  steel.onBeforeCompile = shader => {
    const { haze, density } = MATS.architecture.serviceTier;
    shader.uniforms.wellColor = { value: new THREE.Color(haze) };
    shader.uniforms.wellDensity = { value: density };
    shader.fragmentShader = 'uniform vec3 wellColor; uniform float wellDensity;\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', `
        float depthBelow = max(0., (vViewPosition * mat3(viewMatrix)).y - cameraPosition.y);
        float mist = 1. - exp(-wellDensity * depthBelow);
        outgoingLight = mix(outgoingLight, wellColor * 0.22, mist);
        #include <opaque_fragment>`);
    if (finish.map) shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
      #include <uv_vertex>
      vec3 ext = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vec2 metres = abs(normal.y) > .9 ? ext.xz : (abs(normal.x) > .9 ? ext.zy : ext.xy);
      vec2 scaled = uv * metres / ${cfg.skinTileM.toFixed(4)} + instanceMatrix[3].xz;
      vMapUv = scaled;
      vNormalMapUv = scaled;
      vMetalnessMapUv = scaled;
      vRoughnessMapUv = scaled;
    `);
  };
  return steel;
}

// Непроходимая шахта под палубой. Координаты вдоль каждой стороны задаются
// в локальном базисе, поэтому стойки, кольцевые балки и трубы сходятся в углах.
function deepShaft(w, d, steel) {
  const cfg = LIGHTING.stationVoid, depth = cfg.wellDepth;
  const group = new THREE.Group();
  group.name = 'station-shaft';
  const boxes = [], pipes = [], lamps = [];
  const transform = new THREE.Object3D();
  let side = 0;
  function part(batch, color, x, y, z, sx, sy, sz, tilt = 0) {
    transform.position.set(x, y, z);
    transform.rotation.set(0, side, tilt, 'YXZ');
    transform.position.applyAxisAngle(up, side);
    transform.scale.set(sx, sy, sz);
    transform.updateMatrix();
    batch.push([transform.matrix.clone(), color]);
  }
  const up = new THREE.Vector3(0, 1, 0);
  const box = (...args) => part(boxes, ...args);
  box(cfg.gap, 0, -depth, 0, w + 2*cfg.outerOffset, .2, d + 2*cfg.outerOffset);
  for (let face = 0; face < 4; face++) {
    side = face * Math.PI / 2;
    const radius = (face % 2 ? w : d) / 2;
    const width = face % 2 ? d : w;
    const span = width + 2*cfg.wallOffset;
    const count = Math.round(span / cfg.pitch);
    const bay = span / count;
    const z = radius + cfg.wallOffset;
    // Дальняя оболочка и корона соседнего отсека, отделённые воздушным зазором.
    box(cfg.shaft, 0, -depth/2 - .5, radius+cfg.outerOffset, width+2*cfg.outerOffset, depth, .35);
    const boundary = radius + cfg.outerOffset;
    const reach = width + 2*cfg.outerOffset;
    // Непрерывная задняя стенка и обечайка, скрывающая верхний срез короба.
    box(cfg.joint, 0, -1.2, boundary+.34, reach+1, 2.4, .62);
    box(cfg.frame, 0, -.42, boundary-2.02, reach, .28, 4.12);
    box(cfg.cast, 0, -.61, boundary-4.08, reach, .24, .2);
    for (const y of [-.78,-1.16,-3.9,-7.5]) {
      box(cfg.skin, 0, y, boundary-.38, reach, .21, .48);
      part(pipes, cfg.pipe, 0, y-.25, boundary-.68, .12, reach, .12, Math.PI/2);
    }
    const sections = Math.round(reach / cfg.pitch);
    for (let j = 0; j < sections; ++j) {
      const x = (j+.5-sections/2)*reach/sections;
      const step = (j+face)%3;
      const pitch = reach/sections;
      const dir = (j+face)%2 ? -1 : 1;
      box(cfg.skin, x, -.255, boundary-2.26, pitch-.066, .06, 3.47);
      box(cfg.frame, x+dir*.94, -.187, boundary-2.24, .14, .12, 3.6);
      box(cfg.boot, x, -2.37, boundary-2.41, .37, 3.6, .39);
      box(cfg.frame, x, -1.82, boundary-2.58, .51, 2.31, .21);
      box(cfg.cast, x, -2.92, boundary-2.57, .69, .16, .56);
      if (step === 1) {
        box(cfg.boot,x,-1.42,boundary-3.71,pitch*.76,1.25,.6);
        for(let k=0;k<5;k++)box(cfg.skin,x,-.96-k*.21,boundary-4.06,pitch*.7,.08,.16);
      }
      box(cfg.frame, x, -5.7, boundary-.98, .8+step*.49, 10.9-step*.42, .81);
      box(cfg.rim, x-.24, -5.7, boundary-1.44, .16, 10.4-step*.42, .15);
      if (step===0) {
        box(cfg.gap,x,-1.9,boundary-1.61,1.43,.4,.54);
        part(lamps,cfg.pilot,x,-1.97,boundary-1.91,1.06,.08,.08);
        box(cfg.skin,x,-2.36,boundary-1.72,1.75,.13,.86);
      }
    }
    box(cfg.gap, 0, -depth/2 - 2, z+.46, span, depth-4, .45);
    for (const [row, y] of cfg.tiers.entries()) {
      const offset = radius + 1.55 + row * 1.62;
      box(cfg.frame, 0, y, offset, width+2*(offset-radius), .54, .31);
      box(cfg.rim, 0, y+.26, offset, width+2*(offset-radius), .08, .48);
      box(cfg.frame, 0, y+.18, z, span, .44, .85);
      const long = width + 2*(offset-radius);
      for (const shift of [-.18,.18]) {
        part(pipes, shift > 0 ? cfg.pipe : cfg.skin, 0, y-.46, offset+shift, .13, long, .13, Math.PI/2);
      }
    }
    for (let i = 0; i < count; i++) {
      const x = -span/2 + (i+.5)*bay;
      const phase = (i + face*3) % 7;
      const top = phase === 0 || phase === 4 ? -5.2 : -1.8 - (phase%3)*.58;
      const h = depth + top;
      const pillar = x - bay/2;
      box(cfg.frame, pillar, top-h/2, z, .44, h, .8);
      box(cfg.rim, pillar, top-h/2, z-.42, .61, h, .11);
      box(cfg.shaft, x, top-1.5, z+.9, bay-.03, 3, 1.86);
      // Стянутые рамы двух типов: люки для приводов и секции охлаждения.
      for (const s of [-1,1]) {
        const u = x+s*(bay/2-.32);
        box(cfg.boot, u, top-1.42,z-.11,.36,2.93,.29);
        box(cfg.cast, u, top-1.42,z-.26,.17,2.89,.14);
        for (const y of [-.5,-2.43]) box(cfg.collar,u,top+y,z-.34,.27,.16,.065);
      }
      box(cfg.skin, x, top-.12, z+.9, bay-.33, .26, 2.16);
      box(cfg.gap,x,top+.04,z+.72,bay-.89,.08,1.14);
      if (phase===3 || phase===1 || phase===6) {
        for (const s of [-1,1]) {
          const u = x+s*(bay-.96)*.25;
          box(cfg.cast,u,top+.13,z+.72,(bay-1.07)*.5,.11,1.03);
          box(cfg.joint,u,top+.19,z+.71,.48,.03,.22);
          box(cfg.collar,u,top+.22,z+.71,.37,.04,.075);
        }
      } else {
        for (let n=-6;n<=6;n++)
          box(cfg.frame,x+n*(bay-.98)/13,top+.13,z+.72,.12,.15,1.17);
      }
      for (const u of [-.26,.26]) part(pipes,cfg.collar,x+bay*u,top+.18,z+1.62,.19,.125,.19,Math.PI/2);
      part(pipes, cfg.pipe, x, top+.18,z+1.62,.15,bay-.52,.15,Math.PI/2);
      for(const sign of [-1,1]) box(cfg.rim,x+sign*(bay/2-.33),top+.1,z+.9,.18,.26,2.2);
      box(cfg.frame, x, top-1.4, z-.08, bay-.68, 1.82, .27);
      if (phase % 2) {
        // Парные стояки с компенсаторами и хомутами.
        for (const sign of [-1,1]) {
          const u = x + sign*.36;
          part(pipes, sign === 1 ? cfg.frame : cfg.pipe, u, top-h/2-.23, z-.62, .28, h-.46, .28);
          for (let k = top-1; k > -depth; k -= 2.65) {
            part(pipes, cfg.rim, u, k, z-.62, .35, .18, .35);
          }
        }
      } else {
        for (let j = 0; j < 6; ++j) box(cfg.skin, x, top-.77-j*.22, z-.29, bay-.98, .105, .36, 0);
        box(cfg.gap, x, top-.32, z-.32, 1.38, .23, .35);
        part(lamps, phase === 2 ? cfg.pilot : cfg.lamp, x, top-.33, z-.51, .86, .082, .08);
      }
      if (Math.abs(x) < width/2) {
        const stem = x + (phase%2 ? .54 : -.54);
        const root = radius - .09;
        const gauge = phase % 3 === 0 ? .22 : .32;
        const casing = phase===1 || phase===4 || phase===6;
        if(casing) {
          box(cfg.frame,stem,-10.02,root,.81,16.44,.67);
          box(cfg.joint,stem,-10.02,root+.36,.63,16.4,.06);
          for (const s of [-1,1])
            box(cfg.cast,stem+s*.33,-10.02,root+.41,.11,16.43,.21);
        } else {
          part(pipes, cfg.skin, stem, -10.02, root, gauge, 16.44, gauge);
          part(pipes, cfg.pipe, stem+.49, -10.02, root, .11, 16.44, .11);
        }
        // Посадочное гнездо соединяет стояк с рамой настила.
        box(cfg.boot,stem,-1.935,root,1.15,.46,.91);
        box(cfg.rim,stem,-2.154,root,1.21,.107,.99);
        for(let n=0;n<11;++n) {
          const k=-2.58-n*1.44-(phase%3)*.27;
          if(casing) {
            box(cfg.skin,stem,k,root+.406,.58,.24,.13);
            box(cfg.collar,stem,k-.23,root+.406,.47,.09,.075);
          } else {
            part(pipes,cfg.rim,stem,k,root,gauge+.074,.13,gauge+.074);
            part(pipes,cfg.frame,stem,k-.19,root,gauge+.05,.12,gauge+.05);
          }
          box(cfg.frame,stem+.2,k-.08,root-.32,1.02,.13,.14);
        }
        const rise = 3.9, length = Math.hypot(bay, rise);
        box(cfg.frame, x, -11.8, radius+.98, .62, 12.8, .72);
        box(cfg.skin, x, -5.83, radius+3.55, .36, .48, 5.64);
        box(cfg.frame, x, -7.8, radius+1.04, length, .24, .26,
          (i%2 ? -1 : 1)*Math.atan2(rise, bay));
        if (phase % 3 === 0) {
          box(cfg.gap, x, -6.28, radius+2.52, .55, .48, .67);
          part(lamps, cfg.lamp, x, -6.29, radius+2.15, .32, .18, .09);
        }
      }
    }
  }
  const sources = lamps.map(([m, paint]) => ({
    location: new THREE.Vector3().setFromMatrixPosition(m), tint: new THREE.Color(paint)
  }));
  const at = new THREE.Vector3();
  const reflected = new THREE.Color();
  function populate(batch, geo, mat) {
    const mesh = new THREE.InstancedMesh(geo, mat, batch.length);
    const color = new THREE.Color();
    batch.forEach(([matrix, paint], i) => {
      mesh.setMatrixAt(i, matrix);
      color.set(paint);
      if (batch !== lamps) {
        at.setFromMatrixPosition(matrix);
        const height = new THREE.Vector3().setFromMatrixColumn(matrix,1).length();
        color.multiplyScalar(.68 + .34 * THREE.MathUtils.smoothstep(at.y, -13, -1));
        for (const {location,tint} of sources) {
          const r2 = location.distanceToSquared(at);
          if (r2 < 5.76) color.add(reflected.copy(tint).multiplyScalar(.118 * (1-r2/5.76)**2 / (1+.45*height)));
        }
      }
      mesh.setColorAt(i, color);
    });
    group.add(mesh);
  }
  populate(boxes, new THREE.BoxGeometry(), steel);
  populate(pipes, new THREE.CylinderGeometry(1, 1, 1, 8), steel);
  populate(lamps, new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({
    color: new THREE.Color().setScalar(cfg.emission)
  }));
  return group;
}

// Ось +Z в локальной системе направлена из комнаты. Повороты игровых
// якорей задают ориентацию модели, поэтому грань определяем по позиции.
function passageOpenings(room, built) {
  const { x, z, w, d } = room.rect;
  const openings = [];
  room.objects.forEach((object, index) => {
    if (!['door', 'airlock', 'lift'].includes(object.type)) return;
    const tag = keyOf(object, index);
    const anchor = built.props[tag]?.position ?? object.position;
    const u = anchor.x - x, v = anchor.z - z;
    const gaps = [d/2-v, w/2-u, d/2+v, w/2+u];
    const distances = gaps.map(Math.abs);
    const side = distances.indexOf(Math.min(...distances));
    const spec = LIGHTING.passage[object.type];
    openings.push({ side, tag, x: [u,-v,-u,v][side], width: spec.widthM,
      depth: gaps[side], radius: (side % 2 ? w : d)/2, bays: spec.bays });
  });
  return openings;
}

function passage({ side, tag, x, width, radius, depth, bays }, steel) {
  const cfg = LIGHTING.stationVoid;
  const { reachM: end, cutM: cut, heightM: h, underM: base } = LIGHTING.passage;
  const root = new THREE.Group();
  root.name = 'passage-' + tag;
  root.rotation.y = side * Math.PI / 2;
  root.position.set(x, 0, radius).applyQuaternion(root.quaternion);
  const cube = new THREE.BoxGeometry();
  const transform = new THREE.Object3D();
  const batch = [];
  function box(paint, u, y, z, a, b, c, tilt = 0) {
    transform.position.set(u, y, z);
    transform.rotation.z = tilt;
    transform.scale.set(a, b, c);
    transform.updateMatrix();
    batch.push([transform.matrix.clone(), paint]);
  }
  function flush() {
    const mesh = new THREE.InstancedMesh(cube, steel, batch.length);
    const color = new THREE.Color();
    batch.forEach(([matrix, paint], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, color.set(paint));
    });
    batch.length = 0;
    root.add(mesh);
    return mesh;
  }
  // При срезе остаётся только плита у порога, заподлицо с торцом.
  const r = width / 2;
  box(cfg.boot, 0, -.066, cut/2, width, .116, cut);
  for (const s of [-1,1]) {
    box(cfg.cast, s*(r-.16), .045, cut/2, .3, .12, cut);
    box(cfg.pipe, s*(r-.16), .113, cut/2, .075, .02, cut-.06);
    for (let i=0; i<5; i++)
      box(cfg.skin, s*(r-.35)/2, .001, (i+.5)*cut/5, r-.37, .022, cut/5-.012);
  }
  flush();

  // Переход от тыльной плоскости дверного блока к герметичной оболочке.
  const start = -depth + .35;
  const span = end - start;
  box(cfg.joint, 0, 1.34, (start+cut)/2, width-.52, 2.64, cut-start);
  box(cfg.frame, 0, -base/2, (end+cut)/2, width-.18, base, end-cut);
  box(cfg.boot, 0, h-.38, (end+start)/2, width-.65, .45, span);
  const bay = (end-cut)/bays;
  for (let i=0; i<=bays; i++) {
    const ring = i===0 || i===bays;
    const z = cut + bay*i;
    const band = ring ? .18 : .105;
    const at = z + (i===0 ? band/2 : i===bays ? -band/2 : 0);
    box(cfg.cast, 0, h-.082, at, width-.72, .14, band);
    for (const s of [-1,1]) {
      box(cfg.cast, s*(r-.077), 1.16, at, .154, 2.86, band);
      box(cfg.cast, s*(r-.25), h-.25, at, .16, .54, band, s*Math.PI/4);
      box(cfg.collar, s*(r-.55), h-.048, at, .13, .096, band-.014);
    }
    if (i===bays) break;
    const mid = z + bay/2;
    box(cfg.skin, 0, h-.175, mid, width-.83, .145, bay-.09);
    for (const s of [-1,1]) {
      box(cfg.frame, s*(r-.19), 1.18, mid, .155, 2.86, bay);
      box(cfg.frame, s*(r-.32), h-.32, mid, .17, .57, bay, s*Math.PI/4);
      box(cfg.pipe, s*(r-.66), h-.09, mid, .065, .064, bay-.1);
      box(cfg.skin, s*(r-.105), 1.21, mid, .062, 1.7, bay-.22);
      for (const y of [.21, 2.24]) box(cfg.rim, s*(r-.092), y, mid, .066, .095, bay-.19);
    }
    if (i%2) {
      box(cfg.joint, 0, h-.09, mid, .86, .06, bay-.26);
      for (let j=-3; j<=3; j++) box(cfg.frame, 0, h-.052, mid+j*(bay-.34)/7, .74, .05, .052);
    }
  }
  // Вторая глухая переборка в глубине рукава, без игрового объекта.
  box(cfg.gap, 0, 1.26, end-.18, width-.36, 2.54, .32);
  for (const s of [-1,1]) {
    box(cfg.skin, s*.42, 1.2, end-.38, .808, 2.4, .11);
    box(cfg.pipe, s*.16, 1.22, end-.45, .14, .28, .05);
  }
  const shell = flush();
  return { root, shell, side };
}

// В GLB четыре секции с диагональными стыками. Дистанцию дымки считаем
// от периметра, чтобы она не плавала при зуме и вращении камеры.
function mountHall(group, hall, { x, z, w, d }) {
  const cfg = LIGHTING.terminalHall;
  hall.position.set(-x, 0, -z);
  group.add(hall);
  const sides = ['south', 'east', 'north', 'west'].map(name => hall.getObjectByName('gate_' + name));
  if (sides.some(node => !node)) {
    console.warn('[R7Gate] Incomplete hall');
    hall.removeFromParent();
    disposeModel(hall);
    return;
  }
  const originals = new Set();
  hall.traverse(mesh => {
    if (!mesh.isMesh) return;
    const { map } = mesh.material;
    originals.add(mesh.material);
    if (map) map.anisotropy = FABRICS.anisotropy;
    const mat = mesh.material = new THREE.MeshBasicMaterial({
      map, vertexColors: true, toneMapped: false, color: new THREE.Color().setScalar(cfg.gain)
    });
    mat.onBeforeCompile = shader => {
      shader.uniforms.gateRect = { value: new THREE.Vector4(x, z, w / 2, d / 2) };
      shader.uniforms.gateRange = { value: new THREE.Vector3(cfg.hazeStartM, cfg.hazeEndM, cfg.hazeMix) };
      shader.uniforms.gateHaze = { value: new THREE.Color(cfg.haze) };
      shader.vertexShader = 'varying vec2 gateXZ;\n' + shader.vertexShader.replace(
        '#include <project_vertex>', '#include <project_vertex>\n gateXZ = (modelMatrix * vec4(transformed, 1.)).xz;');
      shader.fragmentShader = 'varying vec2 gateXZ; uniform vec4 gateRect; uniform vec3 gateRange, gateHaze;\n'
        + shader.fragmentShader.replace('#include <opaque_fragment>', `
          vec2 delta = max(abs(gateXZ - gateRect.xy) - gateRect.zw, vec2(0.));
          float haze = smoothstep(gateRange.x, gateRange.y, length(delta)) * gateRange.z;
          outgoingLight = mix(outgoingLight, gateHaze, haze);
          #include <opaque_fragment>`);
    };
  });
  for (const original of originals) original.dispose();
  return sides;
}

// Установка после регистрации интерактивных корней и коллайдеров. Не добавлять
// в floor: при появлении GLB collectFloors заново обходит его потомков.
function mountSubstructure(built, room) {
  const rect = room.rect;
  const { w, d, x, z } = rect;
  const group = new THREE.Group();
  group.name = 'station-substructure';
  group.position.set(x, 0, z);
  const openings = passageOpenings(room, built);
  const deck = createDeckSection(w, d, openings);
  const steel = stationSteel(LIGHTING.stationVoid);
  group.add(deck, createServiceTier(w, d), deepShaft(w, d, steel));
  const hall = built.hall && mountHall(group, built.hall, rect);
  const sides = ['s','e','n','w'].map((name, i) => ({
    name, cut: deck.getObjectByName('deck-cut-'+i), far: hall?.[i], shells: []
  }));
  for (const opening of openings) {
    const { root, shell, side } = passage(opening, steel);
    sides[side].shells.push({ shell, tag: opening.tag });
    group.add(root);
  }
  // Одна и та же граница с гистерезисом у стены, среза и соседнего корпуса.
  // Утопленные двери могут уступить лучу раньше своей внешней стены.
  built.syncCutaway = (walls, doors) => {
    for (const { name, cut, far, shells } of sides) {
      const show = !walls.get(name)?.hidden;
      cut.visible = !show;
      if (far) far.visible = show;
      for (const { shell, tag } of shells) shell.visible = show && !doors.get(tag)?.hidden;
    }
  };
  const ignore = () => {};
  group.traverse(node => {
    if (!node.isMesh) return;
    node.castShadow = false;
    node.raycast = ignore;
  });
  built.group.add(group);
  return { dispose() {
    delete built.syncCutaway;
    group.removeFromParent();
    group.traverse(node => { if (node.isInstancedMesh) node.dispose(); });
    disposeModel(group);
  } };
}

// В r160 renderer.render вызывает scene.updateMatrixWorld перед тенями.
// Переносим этот же обход к первой фигуре отражения в текущем кадре.
// Если проход пропущен (включая POTATO), сцену как обычно обновит renderer.
export function withDeckMatrices(scene, submit) {
  if (!scene?.matrixWorldAutoUpdate || !scene.matrixAutoUpdate) return submit();
  let prepared = false;
  function matricesReady(root) {
    // Временные модели вне дерева сцены по-прежнему обновляются отдельно.
    let node = root;
    while (node && node !== scene) node = node.parent;
    if (!node) return false;
    if (!prepared) {
      scene.updateMatrixWorld();
      scene.matrixWorldAutoUpdate = false;
      prepared = true;
    }
    return true;
  }
  try { return submit(matricesReady); }
  finally { if (prepared) scene.matrixWorldAutoUpdate = true; }
}

export function createDeckReflection(room, built, lights = [], strips = []) {
  const cfg = LIGHTING.deckReflection;
  if (room.id !== cfg?.room) return null;
  const floor = built.group.getObjectByName('floor-surface');
  if (!floor) return null;
  const substructure = mountSubstructure(built, room);
  const mat = floor.material, originalKey = mat.customProgramCacheKey;
  const props = room.objects.filter(o => !['door', 'lift', 'airlock', 'wall'].includes(o.type) && !o.motion);
  const roots = () => props.map(o => built.props[o.id || o.tag]).filter(Boolean)
    .concat(built.sliceFloor ? [built.props.main_door] : [],
      built.sliceWalls ? [built.props.door_2, ...built.sliceWalls] : []);
  const scene = new THREE.Scene(), matrix = new THREE.Matrix4(), last = new THREE.Matrix4();
  const clear = new THREE.Color(), map = { value: null }, depth = { value: null };
  // During the HDR scene pass only, reserve inverse opacity for the wet
  // deck's actual reflection weight. Other opaque surfaces write one.
  const ssrMask = { value: false };
  const roughMask = { value: false };
  const unproject = new THREE.Matrix4(), pixels = new THREE.Vector4();
  const before = new THREE.Vector3(), after = new THREE.Vector3();
  const probes = [floor.getWorldPosition(new THREE.Vector3())];
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    probes.push(probes[0].clone().add(new THREE.Vector3(x * room.rect.w / 2, 0, z * room.rect.d / 2)));
  }
  probes.push(probes[0].clone().add(new THREE.Vector3(0, -room.h, 0)));
  // Сравниваем с последней отрисовкой, чтобы малые смещения накапливались.
  function stable(w, h) {
    for (const p of probes) {
      before.copy(p).applyMatrix4(last);
      after.copy(p).applyMatrix4(matrix);
      if (Math.abs(before.x - after.x) * w > 2 * cfg.tolerancePx ||
          Math.abs(before.y - after.y) * h > 2 * cfg.tolerancePx) return false;
    }
    return true;
  }
  let target, mesh, ready = false, disposed = false, field, partitions;
  let shadowTime = -Infinity, reflectionTime = -Infinity;
  const casters = [];
  function shadowDue(now, party = [], interval = true) {
    // При длинном кадре шаг героя может закончиться раньше очередного
    // тика профиля. Обновить по движению, сохранив редкий ритм в покое.
    if (!interval && now - shadowTime < cfg.movingShadowMs) return false;
    let changed = interval && now - shadowTime >= cfg.idleShadowMs;
    for (let i = 0; i < party.length; i++) {
      const root = party[i].ctl.root;
      const last = casters[i] ??= { position: new THREE.Vector3(Infinity, 0, 0), angle: 0 };
      if (last.position.distanceToSquared(root.position) > cfg.figure.motionM ** 2 ||
          Math.abs(last.angle - root.rotation.y) > cfg.figure.turnRad || last.visible !== root.visible) {
        last.position.copy(root.position);
        last.angle = root.rotation.y;
        last.visible = root.visible;
        changed = true;
      }
    }
    if (changed) shadowTime = now;
    return changed;
  }
  // Плоскость среза камеры не меняет путь отражённого луча. Непрозрачные
  // перегородки записывают только глубину, не оставляя тёмного следа на полу.
  function maskPartitions(y) {
    const bodies = room.objects.filter(o => o.type === 'wall' && o.style !== 'glass' && !o.motion)
      .map(o => built.props[o.id || o.tag])
      .map(n => n?.getObjectByName('wall-body') || (built.sliceFloor && n)).filter(Boolean);
    if (!bodies.length) return;
    partitions = new THREE.InstancedMesh(new THREE.BoxGeometry(),
      new THREE.MeshBasicMaterial({ colorWrite: false }), bodies.length);
    const box = new THREE.Box3(), matrix = new THREE.Matrix4(), center = new THREE.Vector3();
    bodies.forEach((body, i) => {
      box.setFromObject(body);
      box.getCenter(center);
      center.y = 2 * y - center.y;
      matrix.makeScale(box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z);
      partitions.setMatrixAt(i, matrix.setPosition(center));
    });
    partitions.renderOrder = -1;
    scene.add(partitions);
  }
  const figure = cfg.figure, figures = new Map();
  const mirror = new THREE.Matrix4().makeScale(1, -1, 1).setPosition(0, probes[0].y * 2, 0);
  const view = new THREE.Frustum(), bounds = new THREE.Sphere(new THREE.Vector3(), figure.radiusM);
  const tint = new THREE.Color(), joint = new THREE.Vector3();
  const key = lights.find(l => l.name === 'lighting3:key');
  scene.add(new THREE.AmbientLight(0xffffff, figure.fill));
  if (key) {
    const sun = new THREE.DirectionalLight(key.color, key.intensity);
    sun.position.subVectors(key.position, key.target.position);
    sun.position.y *= -1;
    scene.add(sun);
  }
  function dropFigure(source, entry) {
    scene.remove(entry.echo);
    for (const material of entry.finishes) material.dispose();
    figures.delete(source); // геометрия, текстуры и скелет принадлежат персонажу
  }
  function newFigure(source) {
    const paints = [].concat(source.material);
    const finishes = paints.map(m => new THREE.MeshLambertMaterial({
      map: m.map || null, alphaTest: m.alphaTest, vertexColors: m.vertexColors, side: m.side
    }));
    const material = Array.isArray(source.material) ? finishes : finishes[0];
    const echo = source.isSkinnedMesh ? new THREE.SkinnedMesh(source.geometry, material)
      : new THREE.Mesh(source.geometry, material);
    const joints = [];
    if (source.isSkinnedMesh) {
      // Отделяем обратную матрицу привязки от мира копии. Иначе обновление
      // SkinnedMesh отменит отражение, уже внесённое в её matrixWorld.
      echo.bindMode = THREE.DetachedBindMode;
      echo.bind(source.skeleton, source.bindMatrix);
      for (const bone of source.skeleton.bones) {
        if (/(?:Foot|Hand|Head)$/i.test(bone.name)) joints.push({ bone, last: new THREE.Vector3() });
      }
    }
    echo.matrixAutoUpdate = false;
    echo.frustumCulled = false; // отсечение целиком до прохода по костям
    scene.add(echo);
    const entry = { echo, paints, finishes, joints, pos: new THREE.Vector3(), yaw: 0 };
    figures.set(source, entry);
    return entry;
  }
  // One echo per currently owned source. Frustum/visibility changes are not
  // ownership changes: keep the echo hidden and reuse its material/program.
  const liveFigureRoots=new Set();
  function underRoot(source,root){
    for(let node=source;node;node=node.parent)if(node===root)return true;
    return false;
  }
  function updateFigures(party, redraw, matricesReady) {
    liveFigureRoots.clear();
    view.setFromProjectionMatrix(matrix);
    const { data, width, height } = field.texture.image;
    const rect = field.rect;
    let changed = redraw;
    for (const entry of figures.values()) entry.seen = false;
    function visit(root) {
      if (!root) return;
      liveFigureRoots.add(root);
      if (!root.visible) return;
      const shared = matricesReady?.(root);
      if (!shared) root.updateWorldMatrix(true, false);
      bounds.center.setFromMatrixPosition(root.matrixWorld).applyMatrix4(mirror);
      bounds.center.y -= figure.centerM;
      if (!view.intersectsSphere(bounds)) return;
      const x = THREE.MathUtils.clamp(Math.floor((bounds.center.x - rect.x) * width / rect.z), 0, width - 1);
      const z = THREE.MathUtils.clamp(Math.floor((bounds.center.z - rect.y) * height / rect.w), 0, height - 1);
      tint.fromArray(data, (z * width + x) * 4).multiplyScalar(figure.bounceGain / 255)
        .addScalar(1).multiplyScalar(figure.diffuse);
      if (!shared) root.updateMatrixWorld(true);
      root.traverseVisible(source => {
        // Не отражать кольца выбора, маркеры и контакт под ботинками.
        if (!source.isMesh || !source.castShadow || !source.material || source.material.visible === false) return;
        let entry = figures.get(source);
        if (entry && (source.geometry !== entry.echo.geometry || source.skeleton !== entry.echo.skeleton ||
          (Array.isArray(source.material) ? source.material.some((m, i) => m !== entry.paints[i])
            : source.material !== entry.paints[0]))) {
          dropFigure(source, entry);
          entry = null;
        }
        if (!entry) { entry = newFigure(source); changed = true; }
        entry.seen = true;
        entry.root=root;
        const { echo, pos, joints, paints, finishes } = entry;
        if(!echo.visible){echo.visible=true;changed=true;}
        joint.setFromMatrixPosition(source.matrixWorld);
        if (joint.distanceToSquared(pos) > figure.motionM ** 2 ||
            Math.abs(entry.yaw - root.rotation.y) > figure.turnRad) changed = true;
        // Сравнение с последним отрисованным шагом. Дыхание в idle ниже
        // порога, смена позы, шага или экипировки обновляет карту.
        for (const item of joints) {
          if (joint.setFromMatrixPosition(item.bone.matrixWorld).distanceToSquared(item.last) > figure.poseM ** 2)
            changed = true;
        }
        for (let i = 0; i < finishes.length; i++) {
          const m = finishes[i], paint = paints[i];
          if (m.map !== (paint.map || null)) {
            m.map = paint.map || null;
            m.needsUpdate = true;
            changed = true;
          }
          m.color.copy(paint.color || tint).multiply(tint);
          if (paint.emissive) m.emissive.copy(paint.emissive).multiplyScalar(paint.emissiveIntensity * cfg.emission);
        }
        echo.matrix.multiplyMatrices(mirror, source.bindMode === THREE.AttachedBindMode
          ? source.bindMatrix : source.matrixWorld);
        echo.matrixWorldNeedsUpdate = true;
        entry.angle = root.rotation.y;
      });
    }
    for (const m of party) visit(m.ctl.root);
    for (const npc of room.npcs || []) visit(built.props[npc.id]);
    for (const [source, entry] of figures) {
      if (entry.seen) continue;
      if(!liveFigureRoots.has(entry.root)||!underRoot(source,entry.root)){
        dropFigure(source,entry);changed=true;
      }else if(entry.echo.visible){
        entry.echo.visible=false;changed=true;
      }
    }
    // Already hidden entries aren't sampled or drawn. On re-entry their
    // visibility flip forces a fresh pass and snapshot before reuse.
    if (changed) for (const [source, entry] of figures) {
      if(!entry.seen)continue;
      entry.pos.setFromMatrixPosition(source.matrixWorld);
      entry.yaw = entry.angle;
      for (const item of entry.joints) item.last.setFromMatrixPosition(item.bone.matrixWorld);
    }
    return changed;
  }
  function releaseFigures() {
    for (const [source, entry] of figures) dropFigure(source, entry);
    liveFigureRoots.clear();
  }
  const geometryReady = Promise.allSettled(roots().map(n => n.userData.glb?.ready || n.userData.code?.ready))
    .then(() => { ready = true; });

  function bind(shader, slice = false) {
    shader.uniforms.deckSSR = ssrMask;
    shader.uniforms.deckRoughSSR = roughMask;
    shader.uniforms.deckMap = map;
    shader.uniforms.deckDepth = depth;
    shader.uniforms.deckUnproject = { value: unproject };
    shader.uniforms.deckPixels = { value: pixels };
    const { roughSpread, dampSpread, maxHeightM, warp } = cfg.film;
    shader.uniforms.deckFilm = { value: new THREE.Vector4(roughSpread, dampSpread, maxHeightM, warp) };
    shader.uniforms.deckProjection = { value: last };
    shader.uniforms.deckStrength = { value: cfg.strength };
    shader.vertexShader = 'uniform mat4 deckProjection; varying vec4 vDeckClip;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', '#include <project_vertex>\n vDeckClip = deckProjection * modelMatrix * vec4(transformed, 1.0);');
    shader.fragmentShader = 'uniform sampler2D deckMap, deckDepth; uniform float deckStrength; uniform bool deckSSR, deckRoughSSR; varying vec4 vDeckClip;\n'
      + 'uniform mat4 deckUnproject; uniform vec4 deckPixels, deckFilm;\n'
      + shader.fragmentShader.replace('#include <opaque_fragment>', `
        // Сжать пики прямого света и PMREM до bloom. Сохраняем цвет
        // блика и диффузную составляющую. Ниже порога отклик линеен.
        vec3 deckSpec = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
        float deckPeak = max(deckSpec.r, max(deckSpec.g, deckSpec.b));
        float excess = max(deckPeak - 0.085, 0.0);
        float shoulder = 0.085 + 0.28 * excess / (0.28 + excess);
        outgoingLight -= deckSpec * (1.0 - min(1.0, shoulder / max(deckPeak, 1e-6)));
        vec2 deckUV = vDeckClip.xy / vDeckClip.w * 0.5 + 0.5;
        ${slice ? `float flatPaint = smoothstep(0.80, 0.98, dot(normal, viewMatrix[1].xyz));
        float film = 1.0 - roughnessFactor;
        vec4 field = vec4(0.5);` : ''}
        float polish = 1.0 - smoothstep(0.19, 0.63, roughnessFactor);
        float wet = clamp(film * 0.7 + polish * 0.48, 0.0, 1.0);
        vec3 viewN = normal;
        float grazing = 1.0 - abs(dot(viewN, isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition)));
        // Длина пути до отражённой детали в метрах. У основания след узкий,
        // от верхних ламп и плеч фигуры расходится по шероховатой поверхности.
        float deckZ = texture2D(deckDepth, deckUV).x;
        vec4 deckHit = deckUnproject * (vec4(deckUV, deckZ, 1.0) * 2.0 - 1.0);
        float deckPath = clamp((deckPixels.w - deckHit.y / max(deckHit.w, 1e-6)) /
          max(0.24, 1.0 - grazing), 0.0, deckFilm.z);
        if (deckZ >= 1.0) deckPath = 0.85;
        float deckScale = deckPixels.z / max(vDeckClip.w, 1e-6);
        float spreadPx = (deckFilm.y + deckFilm.x * roughnessFactor * roughnessFactor)
          * (0.18 + deckPath) * deckScale;
        float blur = min(4.2, log2(1.0 + spreadPx));
        // Отклонение от плоской нормали настила в координатах кадра.
        // На скользящем угле растягиваем блик вдоль проекции вертикали.
        vec2 upScreen = viewMatrix[1].xy;
        vec2 slope = viewN.xy - upScreen;
        slope += upScreen * dot(slope, upScreen) * grazing * 2.0;
        vec2 ripple = (clamp(slope, -0.14, 0.14) * deckFilm.w + (field.ga - 0.5) * 0.012)
          * deckPixels.xy * deckScale * (0.10 + deckPath);
        // Вытянутый след в плёнке тянется по проекции вертикали.
        // На гладком участке сохраняем детали корпуса и узкого плафона.
        vec2 streak = upScreen * (1.0 + grazing) * min(spreadPx, 9.0) * deckPixels.xy;
        vec2 reflectedUV = deckUV + ripple;
        vec4 echo = textureLod(deckMap, reflectedUV, blur) * 0.56
          + 0.22 * (textureLod(deckMap, reflectedUV + streak, blur + 0.36)
                    + textureLod(deckMap, reflectedUV - streak, blur + 0.36));
        vec2 edge = min(deckUV, 1.0 - deckUV);
        float gloss = min(0.67, (0.045 + 0.955 * wet) * deckStrength * (0.48 + 1.42 * grazing * grazing)) * flatPaint
          * (1.0 - (1.0 - wet) * 0.36 * smoothstep(0.3, deckFilm.z, deckPath))
          * smoothstep(0.0, 0.024, min(edge.x, edge.y));
        outgoingLight = outgoingLight * (1.0 - gloss * echo.a) + echo.rgb * gloss;
        #include <opaque_fragment>
        if (deckSSR) gl_FragColor.a = 1.0 - gloss;
        // Negative integers 1..2048 are exact in RGBA16F. Keep a separate
        // roughness channel (6 bits) and reflection weight (5 bits).
        if (deckRoughSSR && gloss>.01) gl_FragColor.a = -(1.0 +
          floor(clamp(roughnessFactor,0.,1.)*63.+.5)*32.+floor(gloss*46.+.5));`);
  }

  function release() {
    releaseFigures();
    if (!target) return;
    target.dispose();
    target = map.value = depth.value = null;
    scene.remove(mesh);
    if (partitions) {
      scene.remove(partitions);
      partitions.geometry.dispose();
      partitions.material.dispose();
      partitions.dispose();
      partitions = null;
    }
    mesh.geometry.dispose();
    mesh.material.dispose();
    mesh = null;
    delete mat.userData.bindFloorReflection;
    for (const finish of built.sliceFloor || []) {
      delete finish.userData.bindFloorReflection;
      finish.needsUpdate = true;
    }
    mat.customProgramCacheKey = originalKey;
    // Общий материал переживает комнату. Сбрасываем GPU-программу со старым
    // uniform deckMap, оставляя общие карты настила во владении фабрики.
    mat.dispose();
    mat.needsUpdate = true;
  }

  function prepareField() {
    if (disposed || !ready) return;
    return field ??= bakeProbes(room, built, lights, cfg, strips);
  }

  function update(renderer, camera, profile, party = [], now = performance.now(), matricesReady) {
    if (!prepareField()) return;
    if (profile === 'ultra' || profile === 'ultra2') profile = 'max';
    const cap = cfg.width[profile] ?? cfg.width.opt;
    if (!cap) { release(); return; }
    const canvas = renderer.domElement;
    const scale = Math.min(1, cap / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale)), h = Math.max(1, Math.round(canvas.height * scale));
    camera.updateMatrixWorld();
    matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    // Промежуточное движение компенсируется перепроекцией по мировой точке пола.
    // Скачок проекции и смена размеров требуют немедленного обновления.
    if (profile === 'opt' && target?.width === w && target.height === h &&
        now - reflectionTime < cfg.minReflectionMs && matrix.elements[15] === last.elements[15]) return;
    const redraw = !target || target.width !== w || target.height !== h || !stable(w, h);
    if (cfg.actors[profile]) {
      if (!updateFigures(party, redraw, matricesReady)) return;
    } else {
      if (!redraw && !figures.size) return;
      releaseFigures();
    }
    if (!target) {
      const y = floor.getWorldPosition(new THREE.Vector3()).y;
      maskPartitions(y);
      const geometry = deckGeometry(roots(), y, cfg, room, field);
      mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }));
      scene.add(mesh);
      target = new THREE.WebGLRenderTarget(w, h, {
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter,
        depthTexture: new THREE.DepthTexture(w, h)
      });
      map.value = target.texture;
      depth.value = target.depthTexture;
      mat.userData.bindFloorReflection = bind;
      for (const finish of built.sliceFloor || []) {
        finish.userData.bindFloorReflection = bind;
        finish.needsUpdate = true;
      }
      mat.customProgramCacheKey = () => originalKey.call(mat) + ':deck';
      mat.needsUpdate = true;
    } else target.setSize(w, h);
    const previous = renderer.getRenderTarget(), alpha = renderer.getClearAlpha();
    const shadows = renderer.shadowMap.needsUpdate;
    renderer.getClearColor(clear);
    try {
      renderer.shadowMap.needsUpdate = false;
      renderer.setRenderTarget(target);
      renderer.setClearColor(0, 0);
      if (!renderer.autoClear) renderer.clear();
      renderer.render(scene, camera);
      last.copy(matrix);
      unproject.copy(last).invert();
      pixels.set(1 / w, 1 / h, h * 0.5 * Math.abs(camera.projectionMatrix.elements[5]), probes[0].y);
      reflectionTime = now;
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clear, alpha);
      renderer.shadowMap.needsUpdate = shadows;
    }
  }
  return { ready: geometryReady, prepareField, update, shadowDue, shadowDirty: true, ssrMask, roughMask, get field() { return field; }, dispose() {
    if (disposed) return;
    disposed = true;
    substructure.dispose();
    field?.texture.dispose();
    field?.exposure.dispose();
    field?.airflow?.dispose();
    field = null;
    release();
  } };
}

/* узел данных; нет — окружение всё равно строится по FALLBACK */
export const ENV_CONFIG = LIGHTING.environment && typeof LIGHTING.environment === 'object'
  ? LIGHTING.environment
  : null;
/** Секция environment есть в lighting.json (нет — движок предупреждает). */
export const HAS_ENV_CONFIG = ENV_CONFIG !== null;

/* запасные значения: те же поля, что у lighting.json → environment. Нужны,
   когда секции нет вовсе: сцена остаётся с осмысленными отражениями. */
const FALLBACK = {
  size: { width: 512, height: 256 },
  base: { color: '#243040', intensity: 1, groundDim: 0.45 },
  warm: { color: '#ffb066', intensity: 3, azimuthDeg: 36, elevationDeg: 46, spreadDeg: 42, falloff: 2 },
  cold: { color: '#5f8dab', intensity: 1.8, azimuthDeg: -144, elevationDeg: 10, spreadDeg: 10, falloff: 3 },
  horizon: { color: '#9fb8d6', intensity: 0.55, heightDeg: 5 }
};

/* ── служебное ─────────────────────────────────────────────────────────── */
function obj(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }

function num(value, dflt) { return typeof value === 'number' && Number.isFinite(value) ? value : dflt; }

function clampNum(value, lo, hi) { return value < lo ? lo : value > hi ? hi : value; }

/* цвет данных → линейный rgb: THREE.Color сам переводит sRGB в рабочее
   пространство, поэтому в карту пишутся линейные значения (как их ждёт
   освещение three, а не как они выглядят в JSON) */
function rgbOf(value, dflt) {
  const c = new THREE.Color(typeof value === 'string' && value.trim() !== '' ? value : dflt);
  return [c.r, c.g, c.b];
}

/* направление источника: азимут — от +x к +z (как atan2(z, x) у equirectUv),
   наклон — над горизонтом, градусы */
function directionOf(azimuthDeg, elevationDeg) {
  const az = azimuthDeg * DEG, el = elevationDeg * DEG;
  return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}

/* источник окружения: конус света с мягким краем. spreadDeg — полуугол
   конуса, falloff — насколько плавно край гаснет */
function lobeOf(spec, dflt) {
  const spreadDeg = clampNum(num(spec.spreadDeg, dflt.spreadDeg), 0.1, 180);
  const azimuthDeg = num(spec.azimuthDeg, dflt.azimuthDeg);
  const elevationDeg = num(spec.elevationDeg, dflt.elevationDeg);
  return {
    rgb: rgbOf(spec.color, dflt.color),
    intensity: Math.max(0, num(spec.intensity, dflt.intensity)),
    azimuthDeg,
    elevationDeg,
    spreadDeg,
    falloff: Math.max(0.01, num(spec.falloff, dflt.falloff)),
    dir: directionOf(azimuthDeg, elevationDeg),
    cosSpread: Math.cos(spreadDeg * DEG)
  };
}

/** Числа окружения по данным: секция lighting.json → environment либо, если её
 *  нет, FALLBACK. Цвета — линейный rgb, направления — единичные векторы, углы —
 *  градусы (азимут и наклон) плюс косинус полуугла конуса. */
export function environmentConfig(cfg) {
  const src = obj(cfg === undefined || cfg === null ? ENV_CONFIG : cfg);
  const size = obj(src.size);
  const base = obj(src.base);
  const horizon = obj(src.horizon);
  const warm = lobeOf(obj(src.warm), FALLBACK.warm);
  const cold = lobeOf(obj(src.cold), FALLBACK.cold);
  return {
    fixtures: (src.fixtures || []).map(f => ({ ...f, rgb: rgbOf(f.color, FALLBACK.cold.color) })),
    size: {
      width: Math.max(1, Math.round(num(size.width, FALLBACK.size.width))),
      height: Math.max(1, Math.round(num(size.height, FALLBACK.size.height)))
    },
    base: {
      rgb: rgbOf(base.color, FALLBACK.base.color),
      intensity: Math.max(0, num(base.intensity, FALLBACK.base.intensity)),
      /* насколько низ темнее верха: 1 — как верх, 0 — чёрный */
      groundDim: clampNum(num(base.groundDim, FALLBACK.base.groundDim), 0, 1)
    },
    warm,
    cold,
    horizon: {
      rgb: rgbOf(horizon.color, FALLBACK.horizon.color),
      intensity: Math.max(0, num(horizon.intensity, FALLBACK.horizon.intensity)),
      /* полуширина полосы над горизонтом, радианы */
      widthRad: Math.max(1e-4, num(horizon.heightDeg, FALLBACK.horizon.heightDeg) * DEG)
    }
  };
}

/* ── карта окружения ─────────────────────────────────────────────────────── */
/* Вес источника в направлении (x, y, z): 0 вне конуса, 1 в его оси. */
function lobeWeight(x, y, z, lobe) {
  if (!(lobe.intensity > 0) || !(lobe.cosSpread < 1)) return 0;
  const dot = x * lobe.dir[0] + y * lobe.dir[1] + z * lobe.dir[2];
  const t = (dot - lobe.cosSpread) / (1 - lobe.cosSpread);
  return t > 0 ? lobe.intensity * Math.pow(t, lobe.falloff) : 0;
}

/* Пиксели карты по уже разобранным числам: линейный rgb, строка за строкой,
   строка 0 — низ карты (v ≈ 0, −90°), последняя — верх (+90°). */
function pixelsOf(C, width, height) {
  const data = new Float32Array(width * height * 3);
  const base = C.base, warm = C.warm, cold = C.cold, horizon = C.horizon;
  const invWidthRad = 1 / horizon.widthRad;
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    const elevation = (v - 0.5) * Math.PI;      /* −90° … +90° */
    const sinE = Math.sin(elevation), cosE = Math.cos(elevation);
    /* полоса у горизонта: гауссова по наклону, вокруг всей карты */
    const band = Math.exp(-Math.pow(elevation * invWidthRad, 2)) * horizon.intensity;
    /* низ темнее верха: к −90° база уходит в groundDim */
    const groundK = sinE < 0 ? 1 + (base.groundDim - 1) * -sinE : 1;
    const baseK = base.intensity * groundK;
    for (let x = 0; x < width; x++) {
      const azimuth = ((x + 0.5) / width - 0.5) * Math.PI * 2;
      const nx = cosE * Math.cos(azimuth), nz = cosE * Math.sin(azimuth), ny = sinE;
      const w = lobeWeight(nx, ny, nz, warm);
      const c = lobeWeight(nx, ny, nz, cold);
      const i = (y * width + x) * 3;
      for (let k = 0; k < 3; k++) {
        data[i + k] = base.rgb[k] * baseK + warm.rgb[k] * w + cold.rgb[k] * c + horizon.rgb[k] * band;
      }
      for (const f of C.fixtures) {
        const dy = Math.abs(elevation / DEG - f.elevationDeg) / f.height;
        if (dy >= 1) continue;
        const dx = Math.abs((azimuth / DEG - f.azimuthDeg + 540) % 360 - 180) / f.width;
        const glow = f.intensity * Math.max(0, 1 - dx * dx * 4) * (1 - dy * dy);
        for (let k = 0; k < 3; k++) data[i + k] += f.rgb[k] * glow;
      }
    }
  }
  return { width, height, data };
}

/**
 * Пиксели карты окружения: чем больше контраст, тем яснее металл отражает
 * источник. Отдельная функция — её проверяет тест без WebGL.
 * @param {object} [cfg] секция lighting.json → environment; нет — из данных
 * @param {number} [width] ширина карты в пикселях; нет — из данных
 * @param {number} [height] высота карты в пикселях; нет — из данных
 * @returns {{ width: number, height: number, data: Float32Array }} линейный rgb
 */
export function environmentPixels(cfg, width, height) {
  const C = environmentConfig(cfg);
  const w = Number.isFinite(width) && width > 0 ? Math.round(width) : C.size.width;
  const h = Number.isFinite(height) && height > 0 ? Math.round(height) : C.size.height;
  return pixelsOf(C, w, h);
}

/* Текстура-панорама по числам: половина точности хватает с запасом (источник
   до нескольких единиц яркости), линейная фильтрация — по ядру WebGL2. */
function textureOf(C) {
  const painted = pixelsOf(C, C.size.width, C.size.height);
  const count = painted.width * painted.height;
  const toHalf = THREE.DataUtils.toHalfFloat;
  const half = new Uint16Array(count * 4);
  for (let i = 0; i < count; i++) {
    const src = i * 3, dst = i * 4;
    half[dst] = toHalf(painted.data[src]);
    half[dst + 1] = toHalf(painted.data[src + 1]);
    half[dst + 2] = toHalf(painted.data[src + 2]);
    half[dst + 3] = toHalf(1);
  }
  const texture = new THREE.DataTexture(half, painted.width, painted.height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.name = 'aumic:environment';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  /* строка 0 данных — низ карты: так же её читает equirectUv, поворота нет */
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Текстура-панорама окружения (до PMREM): equirect, half-float. Для проверок
 * и для тех, кому нужна карта без рендера.
 * @param {object} [cfg] секция lighting.json → environment
 * @returns {THREE.DataTexture}
 */
export function environmentTexture(cfg) {
  return textureOf(environmentConfig(cfg));
}

/**
 * Готовое окружение для сцены: панорама проходит через PMREMGenerator — так
 * же, как раньше проходила сцена RoomEnvironment. Панорама освобождается сразу:
 * PMREM её уже прочитал.
 * @param {THREE.WebGLRenderer} renderer рендер движка — PMREM строится на нём
 * @param {object} [cfg] секция lighting.json → environment
 * @returns {{ texture: THREE.Texture, target: object, config: object,
 *   size: { width: number, height: number }, dispose: function(): void }}
 */
export function createEnvironment(renderer, cfg) {
  if (!renderer || typeof renderer.getRenderTarget !== 'function') {
    throw new Error('[environment] нужно окружение, а рендера нет: PMREM строится на WebGLRenderer');
  }
  const C = environmentConfig(cfg);
  const equirect = textureOf(C);
  const pmrem = new THREE.PMREMGenerator(renderer);
  let target;
  try { target = pmrem.fromEquirectangular(equirect); }
  finally { pmrem.dispose(); }
  equirect.dispose();
  if (!target) throw new Error('[environment] PMREM не построен: fromEquirectangular вернул пусто');
  const made = {
    texture: target.texture,
    target,
    config: C,
    size: { width: C.size.width, height: C.size.height },
    dispose: function () {
      if (made.target) { made.target.dispose(); made.target = null; }
      made.texture = null;
    }
  };
  return made;
}

/* ── окружение сцены ─────────────────────────────────────────────────────
   Одно окружение на сцену: строится один раз и ставится в scene.environment.
   Повторный вызов с теми же данными карту не пересобирает — только ставит
   её снова (это и нужно при смене комнаты: сборка комнаты могла сбросить
   scene.environment). Смена данных (правка lighting.json и перезагрузка
   модуля) даёт другую подпись — карта пересобирается, старая освобождается. */
let current = null;

// Вертикальная нормаль отражает взгляд сверху в нижнюю полусферу.
// В карту металла добавляем узкие отражения светящихся кромок отсека.
export function deckEnvironment() {
  const deck = LIGHTING.deckReflection;
  return { ...ENV_CONFIG, ...deck.environment, fixtures: [...ENV_CONFIG.fixtures, ...deck.verticalFixtures] };
}

function release() {
  if (!current) return;
  if (typeof current.dispose === 'function') current.dispose();
  current = null;
}

/**
 * Поставить окружение в сцену. Возвращает то же, что createEnvironment, плюс
 * signature — по ней понимается, что данные не менялись.
 * @param {THREE.Scene} scene сцена движка
 * @param {THREE.WebGLRenderer} renderer рендер движка
 * @param {object} [cfg] секция lighting.json → environment
 */
export function applyEnvironment(scene, renderer, cfg) {
  if (!scene) return null;
  const source = cfg === undefined ? ENV_CONFIG : cfg;
  const signature = JSON.stringify(source && typeof source === 'object' ? source : null);
  if (current && current.signature === signature) {
    scene.environment = current.texture;
    return current;
  }
  release();
  current = createEnvironment(renderer, source);
  current.signature = signature;
  scene.environment = current.texture;
  return current;
}

/** Поставить уже собранное окружение снова (смена комнаты, сброс сцены).
 *  Карта не пересобирается; окружения ещё нет — null и ничего не меняется. */
export function ensureEnvironment(scene) {
  if (!current) return null;
  if (scene && scene.environment !== current.texture) scene.environment = current.texture;
  return current;
}

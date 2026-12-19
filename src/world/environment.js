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
import LIGHTING from '../../assets/data/lighting.json' with { type: 'json' };

const DEG = Math.PI / 180;

/* Вторая сцена содержит только отражённые треугольники неподвижных пропсов.
   Общий цвет корпуса и эмиссия запекаются в вершины, карты, кости и свет
   из основной сцены не копируются. Срезаемые стены и двери сюда не входят. */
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
      if (!count || count > cfg.maxMeshTriangles * 3 || pos.length >= cfg.maxTriangles * 9) return;
      const multi = Array.isArray(node.material);
      transform.getNormalMatrix(node.matrixWorld);
      for (const group of multi ? geo.groups : [{ start: 0, count }]) {
        const mat = multi ? node.material[group.materialIndex] : node.material;
        if (!mat?.visible || (mat.transparent && !mat.emissiveMap) || !mat.color) continue;
        color.copy(mat.color).multiplyScalar(cfg.body);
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
            rgb.push(color.r * (ambient + data[texel] / 255) + emission.r,
              color.g * (ambient + data[texel + 1] / 255) + emission.g,
              color.b * (ambient + data[texel + 2] / 255) + emission.b);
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
function bakeProbes(room, built, lights, cfg, strips) {
  const r = room.rect, k = cfg.probeDensity;
  const w = Math.ceil(r.w * k), h = Math.ceil(r.d * k);
  const x0 = r.x - r.w / 2, z0 = r.z - r.d / 2;
  const data = new Uint8ClampedArray(w * h * 4);
  const box = new THREE.Box3();
  const height = new Float32Array(w * h), albedo = new Float32Array(w * h * 3);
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
            if (y <= height[i] || y > room.h) continue;
            height[i] = y;
            surface.toArray(albedo, i * 3);
          }
        }
      }
    }
  }
  function stamp(left, top, right, bottom, radius) {
    const a = (left - x0) * k, b = (right - x0) * k;
    const c = (top - z0) * k, d = (bottom - z0) * k;
    for (let y = Math.max(0, Math.floor(c - radius)); y <= Math.min(h - 1, d + radius); y++) {
      for (let x = Math.max(0, Math.floor(a - radius)); x <= Math.min(w - 1, b + radius); x++) {
        const dx = Math.max(0, a - x, x - b), dz = Math.max(0, c - y, y - d);
        const i = (y * w + x) * 4 + 3;
        const falloff = Math.exp(-4 * (dx * dx + dz * dz) / (radius * radius));
        data[i] = Math.max(data[i], 255 * falloff);
      }
    }
  }
  built.group.updateWorldMatrix(true, true);
  for (const obj of room.objects) {
    if (obj.motion || ['door', 'airlock', 'lift'].includes(obj.type)) continue;
    built.props[obj.id || obj.tag]?.traverseVisible(node => {
      if (!node.isMesh || node.isSkinnedMesh || node.material?.transparent) return;
      raster(node);
      if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
      box.copy(node.geometry.boundingBox).applyMatrix4(node.matrixWorld);
      const { min, max } = box;
      if (min.y > cfg.contactHeight || max.y < 0.05 || box.isEmpty()) return;
      if ((max.x - min.x) * (max.z - min.z) > 1.8) return;
      stamp(min.x, min.z, max.x, max.z, k * Math.min(0.65, cfg.softnessM + max.y * 0.22));
    });
  }
  const lamps = lights.filter(l => l.isPointLight || (l.isSpotLight && !l.castShadow));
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
      const cosine = dy / Math.sqrt(distance2);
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
          blocked += f * rise / (rise + d / k);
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
  return { texture, keyDirection, rect: new THREE.Vector4(x0, z0, r.w, r.d),
    lamps: lamps.filter(l => l.isSpotLight || l.name.includes('accent:terminal')).slice(0, 3) };
}

export function createDeckReflection(room, built, lights = [], strips = []) {
  const cfg = LIGHTING.deckReflection;
  if (room.id !== cfg?.room) return null;
  const floor = built.group.getObjectByName('floor-surface');
  if (!floor) return null;
  const mat = floor.material, originalKey = mat.customProgramCacheKey;
  const props = room.objects.filter(o => !['door', 'lift', 'airlock', 'wall'].includes(o.type) && !o.motion);
  const roots = () => props.map(o => built.props[o.id || o.tag]).filter(Boolean);
  const scene = new THREE.Scene(), matrix = new THREE.Matrix4(), last = new THREE.Matrix4();
  const clear = new THREE.Color(), map = { value: null };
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
  let target, mesh, ready = false, disposed = false, field, figures, partitions;
  let shadowTime = -Infinity, reflectionTime = -Infinity;
  const casters = [];
  function shadowDue(now, party = []) {
    let changed = now - shadowTime >= cfg.idleShadowMs;
    for (let i = 0; i < party.length; i++) {
      const root = party[i].ctl.root;
      const position = casters[i] ??= new THREE.Vector3(Infinity, 0, 0);
      if (position.distanceToSquared(root.position) > 0.0001) {
        position.copy(root.position);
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
      .map(o => built.props[o.id || o.tag]?.getObjectByName('wall-body')).filter(Boolean);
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
  const dummy = new THREE.Object3D(), previousPose = [];
  function updateFigures(party) {
    const bodies = party.map(m => m.ctl.root).concat((room.npcs || []).map(n => built.props[n.id])).filter(Boolean);
    if (!bodies.length) return false;
    if (!figures) {
      figures = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 5),
        new THREE.MeshBasicMaterial({ color: cfg.actorColor }), bodies.length * cfg.actorParts.length);
      figures.frustumCulled = false;
      scene.add(figures);
    }
    let changed = false;
    bodies.forEach((root, i) => {
      const { x, z } = root.position, angle = root.rotation.y;
      const prev = previousPose[i];
      if (prev && prev.visible === root.visible && Math.abs(prev.angle - angle) < 0.08 &&
          Math.abs(prev.x - x) + Math.abs(prev.z - z) < 0.024) return;
      previousPose[i] = { x, z, angle, visible: root.visible };
      changed = true;
      cfg.actorParts.forEach(([dx, y, w, h, d], j) => {
        dummy.position.set(x + dx * Math.cos(angle), -y, z - dx * Math.sin(angle));
        dummy.rotation.y = angle;
        dummy.scale.set(w, h, d);
        if (!root.visible) dummy.scale.setScalar(0);
        dummy.updateMatrix();
        figures.setMatrixAt(i * cfg.actorParts.length + j, dummy.matrix);
      });
    });
    if (changed) figures.instanceMatrix.needsUpdate = true;
    return changed;
  }
  function releaseFigures() {
    if (!figures) return;
    scene.remove(figures);
    figures.geometry.dispose();
    figures.material.dispose();
    figures.dispose();
    previousPose.length = 0;
    figures = null;
  }
  Promise.allSettled(roots().map(n => n.userData.glb?.ready || n.userData.code?.ready))
    .then(() => { ready = true; });

  function bind(shader) {
    shader.uniforms.deckMap = map;
    shader.uniforms.deckProjection = { value: last };
    shader.uniforms.deckStrength = { value: cfg.strength };
    shader.vertexShader = 'uniform mat4 deckProjection; varying vec4 vDeckClip;\n' + shader.vertexShader.replace(
      '#include <project_vertex>', '#include <project_vertex>\n vDeckClip = deckProjection * modelMatrix * vec4(transformed, 1.0);');
    shader.fragmentShader = 'uniform sampler2D deckMap; uniform float deckStrength; varying vec4 vDeckClip;\n'
      + shader.fragmentShader.replace('#include <opaque_fragment>', `
        vec2 deckUV = vDeckClip.xy / vDeckClip.w * 0.5 + 0.5;
        float polish = 1.0 - smoothstep(0.19, 0.63, roughnessFactor);
        float blur = mix(3.4, 0.82, polish);
        vec3 viewN = normal;
        float grazing = 1.0 - abs(dot(viewN, isOrthographic ? vec3(0.,0.,1.) : normalize(vViewPosition)));
        vec4 echo = textureLod(deckMap, deckUV + (field.ga - 0.5) * 0.003, blur);
        vec2 edge = min(deckUV, 1.0 - deckUV);
        float gloss = (0.10 + 0.54 * film + 0.36 * polish) * deckStrength * flatPaint * (0.56 + grazing * grazing * 1.55)
          * smoothstep(0.0, 0.024, min(edge.x, edge.y));
        outgoingLight = outgoingLight * (1.0 - gloss * echo.a) + echo.rgb * gloss;
        #include <opaque_fragment>`);
  }

  function release() {
    releaseFigures();
    if (!target) return;
    target.dispose();
    target = map.value = null;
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
    mat.customProgramCacheKey = originalKey;
    // Общий материал переживает комнату. Сбрасываем GPU-программу со старым
    // uniform deckMap, оставляя общие карты настила во владении фабрики.
    mat.dispose();
    mat.needsUpdate = true;
  }

  function update(renderer, camera, profile, party = [], now = performance.now()) {
    if (!ready || disposed) return;
    field ??= bakeProbes(room, built, lights, cfg, strips);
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
    const actors = cfg.actors[profile];
    const changed = actors ? updateFigures(party || []) : !!figures;
    if (!actors && changed) releaseFigures();
    if (!changed && target && target.width === w && target.height === h && stable(w, h)) return;
    if (!target) {
      const y = floor.getWorldPosition(new THREE.Vector3()).y;
      maskPartitions(y);
      const geometry = deckGeometry(roots(), y, cfg, room, field);
      mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true }));
      scene.add(mesh);
      target = new THREE.WebGLRenderTarget(w, h, {
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter
      });
      map.value = target.texture;
      mat.userData.bindFloorReflection = bind;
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
      reflectionTime = now;
    } finally {
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clear, alpha);
      renderer.shadowMap.needsUpdate = shadows;
    }
  }
  return { update, shadowDue, shadowDirty: true, get field() { return field; }, dispose() {
    disposed = true;
    field?.texture.dispose();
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

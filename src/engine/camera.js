/* ══════════════════════════════════════════════════════════════════════════
   src/engine/camera.js · камера, постобработка и виды
   Перспективная и изометрическая камеры, OrbitControls, проходы постобработки
   и всё поведение камеры: панорама WASD, облёт Q/E, колесо, тактический вид
   (O), ограничение цели комнатой и слежение за героем.
   Движок держит текущую камеру и режим (V): они нужны десяткам мест, поэтому
   модуль пишет в них через деп-сеттеры, а не копией значения.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { CONFIG } from '../data.js';
import { UI } from '../ui2/index.js';
import { World } from '../world/index.js';
import { State } from '../core.js';

const clamp = THREE.MathUtils.clamp;
const CM = CONFIG.camera;
const M = CONFIG.movement;
const toHorizon = deg => THREE.MathUtils.degToRad(90 - deg);
const FX_CFG = CONFIG.graphics && CONFIG.graphics.postfx ? CONFIG.graphics.postfx : {};

export function installCamera(deps) {
  const { renderer, scene, params, persist } = deps;
  const _sph = new THREE.Spherical(), _off = new THREE.Vector3();
  const _focusDelta = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);   /* ось облёта камеры по азимуту */

const perspCam = new THREE.PerspectiveCamera(CM.gameFov, innerWidth / innerHeight, .1, 700);
const isoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 700);
deps.isoMode = !!params.iso;
deps.camera = deps.isoMode ? isoCam : perspCam;
isoCam.zoom = CM.aimZoom;

/* Камера как в DOS2/BG3: сама не вращается никогда (autoRotate не включается),
   поворот — левая, средняя или правая кнопка (зажать и вести мышь), панорама —
   WASD и джойстик. Клавиши поворота — Q/E (config.camera.keyRotateDeg).
   Левая кнопка поворачивает камеру всегда, как и остальные две: выбор и ходьба
   идут не от кнопки, а от короткого клика без протаскивания (handleTap). */
const controls = new OrbitControls(deps.camera, renderer.domElement);
controls.enableDamping = CM.dampingFactor > 0; controls.dampingFactor = CM.dampingFactor;
controls.enablePan = true;
controls.rotateSpeed = CM.rotateSpeed; controls.zoomSpeed = CM.zoomSpeed; controls.panSpeed = CM.panSpeed;
controls.minDistance = CM.minDistance; controls.maxDistance = CM.maxDistance;
controls.minZoom = CM.minZoom; controls.maxZoom = CM.maxZoom;
controls.minPolarAngle = toHorizon(CM.maxPolarDeg); controls.maxPolarAngle = toHorizon(CM.minPolarDeg);
controls.autoRotate = false; controls.autoRotateSpeed = 0;
/* left, middle, right — поворот вокруг цели (все три кнопки вращают камеру);
   панорама — WASD и джойстик.
   Колесо облёт не трогает: дистанцию и наклон считает своё колесо (zoomByWheel). */
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };

/* ── постобработка: цвет и «плёнка» ─────────────────────────────────────────
   Порядок проходов: RenderPass → UnrealBloom → ColorGrade → OutputPass → FXAA.
   В loc_main ACES и sRGB объединены с ColorGrade, отдельный OutputPass отключён.
   ColorGrade читает ЛИНЕЙНЫЕ HDR-значения (до компрессии): ACES и перевод в sRGB
   делает OutputPass ниже, поэтому виньетка, зерно и баланс работают по сцене
   «как есть». Виньетка и зерно раньше были CSS-слоем поверх канваса
   (.fx-vignette / .fx-grain) — он снят вместе с разметкой, эффект ровно один.
   Ни одного числа у шейдера нет: uniform'ы ставит applyPostfx() из
   config.graphics.postfx (vignette, grain, lift, gain, saturation). 0 и 1 в
   запасных значениях — нейтраль (эффект просто выключен), а не настройка.
   Что делает шейдер, по порядку:
   - lift поднимает тени (синий выше красного — холод), gain тянет светлое в
     тепло; множитель (1 − col) держит подъём только в тенях;
   - насыщенность по Rec.709 в линейном пространстве;
   - виньетка: радиус в долях кадра (середина края — 1, угол — 1.41), поэтому на
     любой пропорции окна края темнеют одинаково;
   - зерно: пиксельный шум, пересобирается по времени (uniform time ставит цикл).
     Модуляция ОТНОСИТЕЛЬНАЯ (×, не +): «плёнка» не задирает чёрное и не выбивает
     светлое, а сила одна на весь диапазон яркости.
   Комментарии внутри GLSL — только латиницей: исходник шейдера компилятор драйвера
   разбирает сам, и не-ASCII в нём — риск, а не экономия. */
const ColorGradeShader = {
  name: 'ColorGradeShader',
  uniforms: {
    tDiffuse: { value: null },
    toneMappingExposure: { value: 1 }, combineOutput: { value: false },
    depthMap: { value: null }, lightField: { value: null }, aoMap: { value: null },
    clipToView: { value: new THREE.Matrix4() }, viewToWorld: { value: new THREE.Matrix4() },
    bounds: { value: new THREE.Vector4() }, settings: { value: new THREE.Vector4() },
    sources: { value: Array.from({ length: 3 }, () => new THREE.Vector3()) },
    colors: { value: Array.from({ length: 3 }, () => new THREE.Color()) },
    vignette: { value: 0 },
    grain: { value: 0 },
    lift: { value: new THREE.Vector3() },
    gain: { value: new THREE.Vector3(1, 1, 1) },
    saturation: { value: 1 },
    resolution: { value: new THREE.Vector2(1, 1) },
    time: { value: 0 }
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    #include <tonemapping_pars_fragment>
    uniform bool combineOutput;
    uniform sampler2D depthMap, lightField, aoMap;
    uniform mat4 clipToView, viewToWorld;
    uniform vec4 bounds, settings;
    uniform vec3 sources[3], colors[3];
    uniform float vignette;
    uniform float grain;
    uniform vec3 lift;
    uniform vec3 gain;
    uniform float saturation;
    uniform vec2 resolution;
    uniform float time;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      if (bounds.z > 0.0) {
        float z = texture2D(depthMap, vUv).x;
        vec4 q = clipToView * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0);
        vec3 v = q.xyz / q.w;
        vec3 p = (viewToWorld * vec4(v, 1.0)).xyz;
        vec4 probe = texture2D(lightField, (p.xz - bounds.xy) / bounds.zw);
        float contact = probe.a * settings.x * (1.0 - smoothstep(0.0, 0.32, abs(p.y)));
        if (settings.y > 0.0) {
          vec2 ao = texture2D(aoMap, vUv).rg;
          float gate = 1.0 - smoothstep(0.04, 0.27, abs(ao.g + v.z));
          contact = max(contact, ao.r * settings.y * gate);
        }
        float mask = 1.0 - smoothstep(0.25, 1.0, max(col.r, max(col.g, col.b)));
        vec3 bounce = probe.rgb * exp2(-max(0.0, p.y) * 0.90);
        col += (col + 0.037) * bounce * mask;
        col *= 1.0 - contact * mask;
        if (settings.z > 0.0) {
          vec3 ray = mat3(viewToWorld) * (clipToView[3][3] == 1.0 ? vec3(0.,0.,-1.) : normalize(v));
          for (int i = 0; i < 3; ++i) {
            if (i == 1 && settings.z < 2.0) continue;
            vec3 delta = p - sources[i];
            float t = dot(delta, ray);
            vec3 off = delta - ray * max(0.0, t);
            col += colors[i] * settings.w * exp(-1.7 * dot(off, off)) * smoothstep(-0.6, 0.8, t);
          }
        }
        col *= mix(0.79, 1.0, smoothstep(0.0, 0.34, vUv.y));
      }
      /* lift raises shadows, gain scales highlights: (1 - col) keeps lift in shadows */
      col += lift * (1.0 - clamp(col, 0.0, 1.0));
      col *= gain;
      /* saturation by Rec.709 luma, still linear */
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, saturation);
      /* vignette: radius 1 at edge midpoints, 1.41 at corners (aspect independent) */
      float r = length(vUv - 0.5) * 2.0;
      col *= 1.0 - vignette * smoothstep(0.75, 1.35, r);
      /* grain: per-pixel noise, relative modulation so it scales with brightness */
      if (grain > 0.0) col *= 1.0 + (hash(floor(vUv * resolution) + time * 61.0) - 0.5) * grain;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
      if (combineOutput) gl_FragColor = sRGBTransferOETF(vec4(ACESFilmicToneMapping(gl_FragColor.rgb), 1.0));
    }`
};
/* bloom: сила — params.bloom (ползунок из config.defaults.bloom), радиус и порог —
   config.graphics.postfx.bloom. Дешевизна по профилю — graphics.<профиль>.bloom
   (доля разрешения прохода, 0 — bloom выключен совсем): телефония уже учтена. */
const BLOOM_CFG = FX_CFG.bloom || {};
const composer = new EffectComposer(renderer);
for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
  rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height);
}
const renderPass = new RenderPass(scene, deps.camera); composer.addPass(renderPass);
/* Composer вызывает setSize и для отключённых проходов. Применяем масштаб
   сразу, без промежуточного перевыделения всей пирамиды на полный кадр. */
class ProfileBloom extends UnrealBloomPass {
  setSize(width, height) {
    const scale = deps.gfx.bloom;
    if (scale > 0) super.setSize(width * scale, height * scale);
  }
}
const bloomPass = new ProfileBloom(new THREE.Vector2(innerWidth / 2, innerHeight / 2), params.bloom,
  Number.isFinite(BLOOM_CFG.radius) ? BLOOM_CFG.radius : .5,
  Number.isFinite(BLOOM_CFG.threshold) ? BLOOM_CFG.threshold : .82); composer.addPass(bloomPass);
/* SSAO: выборки в радиусе в метрах, сравнение в пространстве камеры.
   Второй канал хранит линейную глубину для отбраковки на границе силуэта. */
const aoPass = new ShaderPass({
  uniforms: {
    depthMap: { value: null }, clipToView: { value: new THREE.Matrix4() },
    span: { value: new THREE.Vector2() }, radius: { value: FX_CFG.aoRadius }
  },
  vertexShader: ColorGradeShader.vertexShader,
  fragmentShader: /* glsl */`
    varying vec2 vUv;
    uniform sampler2D depthMap;
    uniform mat4 clipToView;
    uniform vec2 span;
    uniform float radius;
    vec3 surface(vec2 uv) {
      vec4 q = clipToView * vec4(vec3(uv, texture2D(depthMap, uv).x) * 2.0 - 1.0, 1.0);
      return q.xyz / q.w;
    }
    void main() {
      vec3 p = surface(vUv);
      vec3 n = normalize(cross(dFdx(p), dFdy(p)));
      vec2 r = span * radius / (clipToView[3][3] == 1.0 ? 1.0 : max(-p.z, 0.1));
      float occ = 0.0;
      vec2 dir = vec2(1.0, 0.0);
      for(int i=0; i<10; ++i) {
        vec3 diff = surface(vUv + dir * r * (float(i)+1.0) * 0.1) - p;
        float len = max(length(diff), 0.001);
        occ += max(0.0, dot(diff, n) / len - 0.09) * (1.0 - smoothstep(0.0, radius, len));
        dir = mat2(-0.73737,0.67549,-0.67549,-0.73737) * dir;
      }
      gl_FragColor = vec4(min(0.65, occ * 0.30), -p.z, 0., 1.);
    }`
});
let aoTarget;
class InteriorGrade extends ShaderPass {
  render(gl, write, read) {
    gradeU.combineOutput.value = !outputPass.enabled;
    gradeU.toneMappingExposure.value = gl.toneMappingExposure;
    const field = World.deckReflection?.field;
    gradeU.depthMap.value = read.depthTexture;
    gradeU.bounds.value.set(0, 0, 0, 0);
    const scale = field && deps.gfx.ao;
    if (field) {
      const camera = renderPass.camera;
      gradeU.bounds.value.copy(field.rect);
      gradeU.lightField.value = field.texture;
      gradeU.clipToView.value.copy(camera.projectionMatrixInverse);
      gradeU.viewToWorld.value.copy(camera.matrixWorld);
      gradeU.settings.value.set(FX_CFG.contact, scale ? FX_CFG.aoStrength : 0, deps.gfx.air || 0, FX_CFG.scatter);
      field.lamps.forEach((lamp, i) => {
        gradeU.sources.value[i].copy(lamp.position);
        gradeU.colors.value[i].copy(lamp.color);
      });
      if (scale) {
        const w = Math.ceil(read.width * scale), h = Math.ceil(read.height * scale);
        aoTarget ??= new THREE.WebGLRenderTarget(w, h, { format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false });
        aoTarget.setSize(w, h);
        const e = camera.projectionMatrix.elements;
        aoPass.uniforms.span.value.set(e[0] / 2, e[5] / 2);
        aoPass.uniforms.clipToView.value.copy(camera.projectionMatrixInverse);
        aoPass.uniforms.depthMap.value = read.depthTexture;
        aoPass.render(gl, aoTarget, read);
        gradeU.aoMap.value = aoTarget.texture;
      }
    } else gradeU.lightField.value = null;
    if (!scale && aoTarget) {
      aoTarget.dispose();
      aoTarget = gradeU.aoMap.value = null;
    }
    super.render(gl, write, read);
  }
}
const gradePass = new InteriorGrade(ColorGradeShader); composer.addPass(gradePass);
gradePass.material.toneMapped = false;
const outputPass = new OutputPass(); composer.addPass(outputPass);
/* В локальной версии FXAA порог — константа GLSL. Понижаем его для
   полутоновых диагоналей, сохраняя ранний выход на однородном металле. */
const fxaaPass = new ShaderPass(FXAAShader);
if (FX_CFG.fxaaContrast > 0 && FX_CFG.fxaaContrast < 1) {
  fxaaPass.material.fragmentShader = fxaaPass.material.fragmentShader.replace(
    /const float edgeDetectionQuality = [\d.]+;/,
    'const float edgeDetectionQuality = ' + FX_CFG.fxaaContrast.toFixed(6) + ';');
}
composer.addPass(fxaaPass);
const gradeU = gradePass.uniforms;
/* uniform'ы виньетки, зерна и баланса — только отсюда: значения приходят из
   config.graphics.postfx, в коде их нет. Зерно гасит ещё и ползунок «grain»
   (params.grain): в конфиге сила, в настройках — вкл/выкл. */
const numOr = (v, d) => (Number.isFinite(v) ? v : d);
function applyPostfx() {
  const lift = FX_CFG.lift || {}, gain = FX_CFG.gain || {};
  gradeU.vignette.value = numOr(FX_CFG.vignette, 0);
  gradeU.grain.value = params.grain ? numOr(FX_CFG.grain, 0) : 0;
  gradeU.lift.value.set(numOr(lift.r, 0), numOr(lift.g, 0), numOr(lift.b, 0));
  gradeU.gain.value.set(numOr(gain.r, 1), numOr(gain.g, 1), numOr(gain.b, 1));
  gradeU.saturation.value = numOr(FX_CFG.saturation, 1);
}
applyPostfx();

function onResize() {
  const a = innerWidth / innerHeight;
  perspCam.aspect = a; perspCam.updateProjectionMatrix();
  /* изометрия: высота кадра — M.isoHeight метров (данные), ширина следует за пропорцией окна */
  const h = M.isoHeight; isoCam.left = -h * a / 2; isoCam.right = h * a / 2; isoCam.top = h / 2; isoCam.bottom = -h / 2; isoCam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  const pr = renderer.getPixelRatio();
  fxaaPass.material.uniforms.resolution.value.set(1 / renderer.domElement.width, 1 / renderer.domElement.height);
  /* разрешение для зерна: размер «плёнки» задан в пикселях кадра, а не в долях uv */
  gradeU.resolution.value.set(innerWidth * pr, innerHeight * pr);
}

function setIso(on) {
  deps.isoMode = on; params.iso = on;
  const next = on ? isoCam : perspCam;
  next.position.copy(deps.camera.position);
  /* В плоскости фокуса обе проекции должны показывать одну высоту.
     В бою масштабом ортокамеры управляет frameBattle. */
  if (next !== deps.camera && !deps.battle) {
    const span = 2 * Math.tan(THREE.MathUtils.degToRad(perspCam.fov) / 2);
    if (on) {
      isoCam.zoom = clamp(M.isoHeight / (span * controls.getDistance()), CM.minZoom, CM.maxZoom);
    } else {
      const radius = clamp(M.isoHeight / (span * isoCam.zoom), CM.minDistance, CM.maxDistance);
      next.position.sub(controls.target).setLength(radius).add(controls.target);
    }
  }
  deps.camera = controls.object = next;
  renderPass.camera = deps.camera;
  controls.update();
  onResize();
  perspCam.updateMatrixWorld();
  isoCam.updateMatrixWorld();
  persist();
}
/* ── панорама камеры клавишами ───────────────────────────────────────────
   WASD (и джойстик на тач-экране) СМЕЩАЮТ камеру по полу — не вращают её:
   герой клавишами не управляется, он ходит по клику (handleTap → routeTo → path).
   Сдвигается точка интереса focus; syncCameraToFocus переносит её же смещением
   саму камеру, поэтому наклон и дистанция облёта не меняются. Направление — от
   текущего поворота камеры: вперёд — проекция взгляда на пол, влево/вправо —
   перпендикуляр. Скорость — config.camera.keyPanSpeed, м/с, умножается на dt.
   Первое же нажатие снимает привязку к герою (camBound = false): панорама — это
   намерение смотреть не на героя, и focus за ним больше не тянется. */
function panCamera(dt) {
  if (deps.photoMode) return;
  /* бой запирает мир (UI.isBlocked: экран боя), но не камеру: WASD в бою
     двигают focus так же, как в мире. Панораму в бою снимают только окна
     поверх него — меню, кодекс, сумка (UI.isModal) */
  if (UI.isBlocked() && !(deps.battle && !UI.isModal())) return;
  let ix = (deps.key('KeyD') || deps.key('ArrowRight') ? 1 : 0) - (deps.key('KeyA') || deps.key('ArrowLeft') ? 1 : 0);
  let iz = (deps.key('KeyW') || deps.key('ArrowUp') ? 1 : 0) - (deps.key('KeyS') || deps.key('ArrowDown') ? 1 : 0);
  if (deps.joy.active && (Math.abs(deps.joy.x) > .15 || Math.abs(deps.joy.y) > .15)) { ix = deps.joy.x; iz = -deps.joy.y; }
  if (!ix && !iz) return;
  deps.camBound = false;              /* сдвиг WASD/джойстиком отвязывает камеру от героя */
  deps._f.copy(deps.focus).sub(deps.camera.position); deps._f.y = 0;
  if (deps._f.lengthSq() < 1e-6) deps._f.set(0, 0, -1);   /* взгляд строго вниз: «вперёд» — по -Z кадра */
  deps._f.normalize();
  deps._r.set(-deps._f.z, 0, deps._f.x);
  deps._dir.copy(deps._f).multiplyScalar(iz).addScaledVector(deps._r, ix);
  if (deps._dir.lengthSq() > 1) deps._dir.normalize();
  deps._dir.multiplyScalar(CM.keyPanSpeed * dt * Math.min(1, CM.aimZoom / scaleNow()));
  deps._v.copy(deps.focus).add(deps._dir);
  clampToRoom(deps._v);
  deps.focus.copy(deps._v);
  deps.lastInput = performance.now();
}
/* камера = focus + её смещение: смещение — это camera.position − controls.target,
   оно не трогается, поэтому сдвиг focus переносит камеру параллельно (наклон,
   дистанция и поворот те же). controls.target — только зеркало focus, облёт и
   колесо считает OrbitControls от него. */
function syncCameraToFocus() {
  _focusDelta.copy(deps.focus).sub(controls.target);
  deps.camera.position.add(_focusDelta);
  controls.target.copy(deps.focus);
}
/* поставить камеру вокруг цели на дистанции radius и наклоне tiltDeg (угол к
   горизонту, как minPolarDeg/maxPolarDeg): азимут берётся текущий, чтобы облёт
   вокруг цели не сбивался. Дистанция для ортокамеры не предел, а положение:
   её «приближение» — camera.zoom, поэтому радиус ей просто переносится. */
function orbitTo(radius, tiltDeg) {
  _off.copy(deps.camera.position).sub(controls.target);
  const theta = _off.lengthSq() > 1e-8 ? Math.atan2(_off.x, _off.z) : 0;
  _sph.set(radius, toHorizon(tiltDeg), theta);
  _off.setFromSpherical(_sph);
  deps.camera.position.copy(controls.target).add(_off);
  controls.update();
}
/* Ограничение наклона при зуме: приближение меняет только масштаб, наклон
   остаётся тот, который игрок сам выставил вращением. Раньше колесо насильно
   вело камеру к 90° (вид сверху) — это и ломало зум.
   Имя — clampTilt, а не tiltForZoom: функция не зумит, а только зажимает
   текущий наклон в границы minPolarDeg…maxPolarDeg. */
function clampTilt(prevTilt) {
  return clamp(prevTilt, CM.minPolarDeg, CM.maxPolarDeg);
}
/* ── поворот камеры по азимуту ────────────────────────────────────────────
   Облёт вокруг цели по горизонтали: смещение camera.position − controls.target
   поворачивается вокруг вертикали, наклон и дистанция не меняются. Работает и
   для перспективы, и для изометрии. Так вращают камеру Q/E (config.camera.
   keyRotateDeg за нажатие) и сдвиг двух пальцев на тач-экране (config.camera.
   touchRotateDegPerPx, градусов на пиксель). Положительный угол — против
   часовой стрелки сверху: Q ведёт взгляд влево, E — вправо.
   Шаги клавиш складываются до завершения поворота. */
let azimLeft = 0, turnTime = 0;
const ease = t => t * t * (3 - 2 * t);
function interruptOrbit() { azimLeft = 0; }
function rotateAzimuth(deg, direct = false) {
  if (!deg) return;
  azimLeft += THREE.MathUtils.degToRad(deg);
  turnTime = 0;
  if (direct) applyAzimuth(CM.keyRotateSeconds);
  deps.lastInput = performance.now();
}
function applyAzimuth(dt) {
  if (!azimLeft) return;
  const before = ease(turnTime);
  turnTime = Math.min(1, turnTime + dt / CM.keyRotateSeconds);
  const step = turnTime === 1 ? azimLeft : azimLeft * (ease(turnTime) - before) / (1 - before);
  azimLeft -= step;
  _off.copy(deps.camera.position).sub(controls.target);
  if (_off.lengthSq() < 1e-8) return;
  _off.applyAxisAngle(UP, step);
  deps.camera.position.copy(controls.target).add(_off);
  controls.update();
}

/* Единица масштаба в обеих проекциях — отношение базовой высоты к видимой
   высоте на плоскости фокуса. Ввод складывается в логарифмической шкале. */
let zoomGoal = null;
const cursor = new THREE.Vector3();
function cancelZoom() { zoomGoal = null; }
function scaleNow() {
  return deps.isoMode ? isoCam.zoom : M.isoHeight * perspCam.projectionMatrix.elements[5] / (2 * controls.getDistance());
}
function zoomByWheel(deltaY, mode, x, y) {
  if (!deltaY) return;
  const steps = mode === 1 ? deltaY / CM.wheelLines : mode === 2 ? deltaY : deltaY / CM.wheelPixels;
  zoomGoal = clamp((zoomGoal ?? Math.log(scaleNow())) - CM.wheelStep * steps,
    Math.log(CM.minZoom), Math.log(CM.maxZoom));
  cursor.set(2 * x / innerWidth - 1, 1 - 2 * y / innerHeight, 0);
  deps.lastInput = performance.now();
}
function applyZoom(dt) {
  if (zoomGoal === null) return;
  const current = scaleNow();
  const delta = zoomGoal - Math.log(current);
  const done = Math.abs(delta) < 1e-5;
  const next = done ? Math.exp(zoomGoal) : current * Math.exp(delta * (1 - Math.exp(-CM.zoomLerp * dt)));
  const ratio = current / next;
  if (!deps.camBound && !deps.battle) {
    // Сдвиг в плоскости фокуса переносим на палубу вдоль взгляда.
    const half = M.isoHeight / (2 * current);
    _focusDelta.set(cursor.x * half * innerWidth / innerHeight, cursor.y * half, 0)
      .applyQuaternion(deps.camera.quaternion);
    _off.subVectors(deps.camera.position, controls.target);
    if (!deps.isoMode) _off.sub(_focusDelta);
    if (_off.y > 1e-6) {
      _focusDelta.addScaledVector(_off, -_focusDelta.y / _off.y);
      clampToRoom(deps.focus.addScaledVector(_focusDelta, 1 - ratio));
    }
  }
  if (deps.isoMode) {
    isoCam.zoom = next;
    isoCam.updateProjectionMatrix();
  } else {
    perspCam.position.sub(controls.target).multiplyScalar(ratio).add(controls.target);
  }
  if (done) cancelZoom();
}
/* ── тактический вид (O): сверху ─────────────────────────────────────────
   Наклон строго maxPolarDeg (90°, сверху вниз), дистанция и азимут те же.
   Привязку не меняет: привязана — камера встаёт на героя (focus на него),
   отвязана — остаётся на focus, который стоит где стоял. */
function tacticalView() {
  if (deps.camBound && !deps.photoMode && deps.player.ready) {
    deps._v.copy(deps.player.root.position); deps._v.y += CM.followHeight;
    deps.focus.copy(deps._v); syncCameraToFocus();
  }
  orbitTo(clamp(controls.getDistance(), CM.minDistance, CM.maxDistance), CM.maxPolarDeg);
  deps.lastInput = performance.now();
}
/* прямоугольник комнаты в кадре: World.nav строит его для ходьбы (makeNav),
   запасной источник — схема World.rects по комнате из состояния игрока.
   Прямоугольника нет — панораму не ограничиваем. */
function roomRect() {
  const nav = World.nav;
  if (nav && nav.rect && Number.isFinite(nav.rect.x0) && Number.isFinite(nav.rect.x1)) return nav.rect;
  const r = State.player.location ? (World.rects || {})[State.player.location] : null;
  return r && Number.isFinite(r.x0) && Number.isFinite(r.x1) ? r : null;
}
/* цель камеры не выходит за комнату: внутрь прямоугольника, отступив от стен
   на movement.wallInset — иначе камера прижимается к стене и смотрит сквозь неё */
function clampToRoom(p) {
  const r = roomRect(); if (!r) return p;
  const in0 = M.wallInset;
  const x0 = r.x0 + in0, x1 = r.x1 - in0, z0 = r.z0 + in0, z1 = r.z1 - in0;
  if (x1 > x0) p.x = Math.min(Math.max(p.x, x0), x1);
  if (z1 > z0) p.z = Math.min(Math.max(p.z, z0), z1);
  return p;
}
/* Поле боя: границы участников в плоскости камеры. Учитываем рост, место
   для верхней очереди и нижней панели. Ручной зум остаётся у игрока. */
const actors = [];
const battleCenter = new THREE.Vector3();
const right = new THREE.Vector3(), up = new THREE.Vector3();
let framed = null, previousZoom = 0, autoZoom = null;
function frameBattle() {
  const cam = deps.camera;
  const entering = framed !== deps.battle;
  if (entering) {
    previousZoom = isoCam.zoom;
    autoZoom = previousZoom;
    framed = deps.battle;
  }
  const frame = CM.battleFrame;
  right.set(1, 0, 0).applyQuaternion(cam.quaternion);
  up.set(0, 1, 0).applyQuaternion(cam.quaternion);
  let left = Infinity, top = -Infinity, rightEdge = -Infinity, bottom = Infinity;
  for (const actor of actors) {
    const u = right.x * actor.x + right.z * actor.z;
    const v = up.x * actor.x + up.z * actor.z;
    left = Math.min(left, u); rightEdge = Math.max(rightEdge, u);
    bottom = Math.min(bottom, v); top = Math.max(top, v);
  }
  const u = (left + rightEdge) / 2, v = (bottom + top) / 2;
  const det = right.x * up.z - right.z * up.x;
  battleCenter.set((u * up.z - right.z * v) / det, deps.player.root.position.y + frame.actorHeight / 2,
    (right.x * v - u * up.x) / det);
  if (cam === isoCam && cam.zoom === autoZoom) {
    const width = rightEdge - left + 2 * frame.margin;
    const height = top - bottom + up.y * frame.actorHeight + 2 * frame.margin;
    autoZoom = clamp(Math.min(CM.aimZoom, (cam.right - cam.left) * frame.width / width,
      M.isoHeight * frame.height / height), CM.minZoom, CM.maxZoom);
    if (autoZoom !== cam.zoom) { cam.zoom = autoZoom; cam.updateProjectionMatrix(); }
  }
  if (entering) deps.focus.copy(battleCenter);
  return battleCenter;
}
/* Считаем от обычной точки следования, а не от уже сдвинутого кадра.
   Тогда сглаживание не раскачивает камеру у границы подсказки. */
const passagePoint = new THREE.Vector3();
function framePassage(focus, passage) {
  const cam = deps.camera;
  const distance = controls.getDistance();
  if (!distance) return;
  up.set(0, 1, 0).applyQuaternion(cam.quaternion);
  _off.subVectors(cam.position, controls.target).normalize();
  passage.getWorldPosition(passagePoint).sub(focus);
  /* Ближний край кольца и ноги героя вдоль горизонтального направления
     к камере. Вертикально сверху азимут не влияет на проекцию глубины. */
  const cos = Math.hypot(_off.x, _off.z);
  const sin = _off.y;
  const along = cos ? (passagePoint.x * _off.x + passagePoint.z * _off.z) / cos : 0;
  const near = Math.max(M.heroRadius, along + 2 * M.heroRadius);
  const depth = distance + CM.followHeight * sin - near * cos;
  const halfHeight = (cam.isPerspectiveCamera ? depth : 1) / cam.projectionMatrix.elements[5];
  const bottom = Math.max(0, 1 - 2 * CM.interactionBottomPx / innerHeight);
  // При крупном плане дальняя граница подсказки может вытолкнуть голову.
  const head = CM.battleFrame.actorHeight - CM.followHeight;
  const headDepth = cam.isPerspectiveCamera ? distance - head * sin : 1;
  const limit = headDepth / cam.projectionMatrix.elements[5] - head * cos - M.heroRadius;
  const shift = Math.min(limit, CM.followHeight * cos + near * sin - bottom * halfHeight);
  if (shift > 0) focus.addScaledVector(up, -shift);
}
const returnStart = new THREE.Vector3();
const previousHero = new THREE.Vector3();
const velocity = new THREE.Vector3();
let returning = false, elapsed = 0, lastNav = null;
function returnToHero() {
  deps.camBound = true;
  returnStart.copy(controls.target);
  elapsed = 0;
  returning = true;
}
function updateCamera(dt) {
  if (lastNav !== World.nav) {
    lastNav = World.nav;
    cancelZoom();
    interruptOrbit();
    returning = false;
    previousHero.copy(deps.player.root.position);
  }
  /* цель могла сдвинуть сама мышь или сборка комнаты (aimCamera в
     src/world/index.js пишет в controls.target) — focus забирает это движение
     и дальше остаётся единственной точкой интереса. autoRotate не включается
     ни в одном режиме: камера сама не вращается. */
  deps.focus.copy(controls.target);
  panCamera(dt);                 /* WASD: сдвиг focus, а не вращение */
  applyAzimuth(dt);              /* Q/E и сдвиг двух пальцев: облёт по азимуту */
  applyZoom(dt);
  if (!deps.camBound || deps.photoMode || deps.battle) returning = false;
  actors.length = 0;
  if (deps.battle) {
    for (const unit of deps.battle.units) if (!unit.dead) actors.push(unit);
  } else {
    for (const member of deps.party) actors.push(member.ctl.root.position);
    for (const node of scene.children) if (node.visible && node.userData.coopId) actors.push(node.position);
    if (framed) {
      isoCam.zoom = previousZoom;
      isoCam.updateProjectionMatrix();
      framed = null;
    }
  }
  const interaction = !deps.battle && deps.nearestTag && World.interactives[deps.nearestTag];
  if (!deps.photoMode && deps.player.ready) {
    /* привязка к герою (camBound): focus стремится к герою с задержкой
       (1 − e^(−followLerp·dt)); герой стоит — focus уже на нём и не двигается.
       Отвязан — герой focus не тянет вовсе: камера стоит там, куда её увели WASD,
       мышью или F1. Фоторежим — свободная камера, hero её не тянет никогда;
       до загрузки героя цели ещё нет и камера стоит там, куда её поставила
       комната (aimCamera). */
    if (deps.camBound) {
      deps._v.copy(deps.player.root.position); deps._v.y += CM.followHeight;
      if (interaction) {
        framePassage(deps._v, interaction);
      } else if (!deps.battle && dt > 0 && deps.currentSpeed > 0) {
        velocity.subVectors(deps.player.root.position, previousHero);
        velocity.y = 0;
        velocity.multiplyScalar(1 / dt).clampLength(0, deps.currentSpeed);
        deps._v.addScaledVector(velocity, CM.lookAheadSeconds);
      }
      const target = deps.battle && actors.length ? frameBattle() : deps._v;
      if (returning) {
        elapsed = Math.min(1, elapsed + dt / CM.returnSeconds);
        deps.focus.lerpVectors(returnStart, target, ease(elapsed));
        returning = elapsed < 1;
      } else {
        deps.focus.lerp(target, 1 - Math.exp(-CM.followLerp * dt));
      }
    }
    previousHero.copy(deps.player.root.position);
    if (deps.introT < 2.2 && deps.camera.isPerspectiveCamera) { deps.introT += dt;
      deps._v.copy(deps.player.root.position).add(new THREE.Vector3(6, 4.2, 8)); deps.camera.position.lerp(deps._v, 1 - Math.exp(-2.2 * dt)); }
  }
  syncCameraToFocus();
  if (deps.camera.isPerspectiveCamera) {
    const target = deps.photoMode ? params.fov : CM.gameFov;
    if (Math.abs(deps.camera.fov - target) > .05) { deps.camera.fov += (target - deps.camera.fov) * Math.min(1, dt * 5); deps.camera.updateProjectionMatrix(); }
  }
  controls.update();
  deps.camera.updateMatrixWorld();
  World.updateCutaway?.(deps.camera, actors, interaction);
}

  return {
    controls, composer, bloomPass, fxaaPass, outputPass, gradeU, applyPostfx, onResize,
    setIso, panCamera, syncCameraToFocus, orbitTo, clampTilt, rotateAzimuth,
    applyAzimuth, zoomByWheel, tacticalView, roomRect, clampToRoom, updateCamera,
    returnToHero, interruptOrbit, cancelZoom
  };
}

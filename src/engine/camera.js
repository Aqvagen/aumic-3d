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
import { CONFIG, DIALOGUES } from '../data.js';
import { UI } from '../ui2/index.js';
import { World } from '../world/index.js';
import { State } from '../core.js';
import { arrivalDialogueSpeaker } from './arrival-dialogue-focus.js';
import { createRenderEffects } from './render-pipeline.js';
import { createCrossStudy, probeShader } from './cross-study.js';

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
   Порядок проходов: сцена → [SSR/объёмы → TAA → оптика] → UnrealBloom
   → ColorGrade → [OutputPass] → [FXAA, только без TAA].
   ACES и sRGB объединены с ColorGrade. OutputPass нужен при другом режиме вывода.
   ColorGrade читает ЛИНЕЙНЫЕ HDR-значения (до компрессии), поэтому виньетка,
   зерно и баланс работают по сцене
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
    bloomMap: { value: null }, blendBloom: { value: false },
    toneMappingExposure: { value: 1 }, combineOutput: { value: false },
    resolveLinear: { value: false },
    depthMap: { value: null }, lightField: { value: null }, lampFootprints: { value: null }, aoMap: { value: null },
    useHorizonAO: { value: false },
    counterAmbient: { value: new THREE.Vector3(1,1,1) },
    crossBounce:{value:null},probeGain:{value:0},
    probeOrigin:{value:new THREE.Vector3()},probeExtent:{value:new THREE.Vector3()},probeGrid:{value:new THREE.Vector3()},
    aoSize: { value: new THREE.Vector2() }, aoGrid: { value: new THREE.Vector4() },
    clipToView: { value: new THREE.Matrix4() }, viewToWorld: { value: new THREE.Matrix4() },
    bounds: { value: new THREE.Vector4() }, settings: { value: new THREE.Vector4() },
    deckGrade: { value: new THREE.Vector4(0, 0, 1, 0) },
    air: { value: new THREE.Vector4() }, airLight: { value: new THREE.Color() },
    fascia: { value: new THREE.Vector2() },
    sources: { value: Array.from({ length: 5 }, () => new THREE.Vector4()) },
    axes: { value: Array.from({ length: 5 }, () => new THREE.Vector3()) },
    colors: { value: Array.from({ length: 5 }, () => new THREE.Color()) },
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
    uniform highp sampler2D bloomMap;
    uniform bool blendBloom;
    #include <tonemapping_pars_fragment>
    uniform bool combineOutput;
    uniform bool resolveLinear;
    uniform highp sampler2D depthMap, aoMap;
    uniform bool useHorizonAO;
    uniform vec3 counterAmbient;
    ${probeShader}
    uniform sampler2D lightField;
    uniform sampler2D lampFootprints;
    uniform mat4 clipToView, viewToWorld;
    uniform vec4 bounds, settings;
    uniform vec4 deckGrade;
    uniform vec4 air, sources[5];
    uniform vec3 airLight, axes[5], colors[5];
    uniform vec2 fascia, aoSize;
    uniform vec4 aoGrid;
    uniform float vignette;
    uniform float grain;
    uniform vec3 lift;
    uniform vec3 gain;
    uniform float saturation;
    uniform vec2 resolution;
    uniform float time;
    varying vec2 vUv;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

    // Weight each half-resolution tap before interpolation. A foreground boot
    // and the floor behind it must not share an averaged depth or a dark fringe.
    vec2 aoTap(vec2 uv, float depth, float weight) {
      vec2 tap = texture2D(aoMap, uv).rg;
      float valid = 1.0 - smoothstep(0.04, 0.21, abs(tap.g - depth));
      return vec2(tap.r, 1.0) * (valid * weight);
    }

    void main() {
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      // Three r160 AdditiveBlending uses SRC_ALPHA, ONE for CopyShader.
      // Blend in linear HDR before contact, haze, grading and tone mapping.
      if (blendBloom) {
        vec4 glow = texture2D(bloomMap, vUv);
        col += glow.rgb * glow.a;
      }
      if (bounds.z > 0.0) {
        vec2 depthUV = gl_FragCoord.xy / resolution;
        float z = texture2D(depthMap, depthUV).x;
        vec4 q = clipToView * vec4(vec3(depthUV, z) * 2.0 - 1.0, 1.0);
        vec3 v = q.xyz / q.w;
        vec3 p = (viewToWorld * vec4(v, 1.0)).xyz;
        // Нижние ярусы не получают отражённый свет из крайних проб комнаты.
        // Затухание задаётся глубиной шахты, поэтому неподвижно при панораме.
        float below = max(0.0, -p.y);
        float lowerDeck = smoothstep(0.015, 0.38, below);
        vec2 deckUV = (p.xz - bounds.xy) / bounds.zw;
        vec4 probe = texture2D(lightField, deckUV);
        probe *= 1.0 - lowerDeck;
        float contact = probe.a * settings.x * 1.14 * (1.0 - smoothstep(0.0, 0.28, abs(p.y)));
        // Baked and screen-space occlusion can describe the same joint.
        if (useHorizonAO) {
          contact = max(contact, texture2D(aoMap, depthUV).a);
        } else if (settings.y > 0.0) {
          float depth = -v.z;
          float localAO = 0.0;
          if (aoSize == resolution) {
            localAO = aoTap(depthUV, depth, 1.0).x;
          } else {
            // Inverse of the exact depth pixel grid used by the AO pass.
            vec2 coord = (gl_FragCoord.xy - 0.5 - aoGrid.xy) / aoGrid.zw;
            vec2 f = fract(coord);
            vec2 stepUV = 1.0 / aoSize;
            vec2 base = (floor(coord) + 0.5) * stepUV;
            vec2 sum = aoTap(base, depth, (1.0 - f.x) * (1.0 - f.y))
                     + aoTap(base + vec2(stepUV.x, 0.0), depth, f.x * (1.0 - f.y))
                     + aoTap(base + vec2(0.0, stepUV.y), depth, (1.0 - f.x) * f.y)
                     + aoTap(base + stepUV, depth, f.x * f.y);
            localAO = sum.x / max(sum.y, 0.25);
          }
          contact = max(contact, localAO * settings.y);
        }
        float mask = 1.0 - smoothstep(0.25, 1.0, max(col.r, max(col.g, col.b)));
        vec3 bounce = probe.rgb * exp2(-max(0.0, p.y) * 0.90);
        col += (col + 0.037) * bounce * mask;
        // Цветовой акцент остаётся у светильника при панораме, а не в
        // центре экрана. Тени жалюзи затухают на уровне цоколя, не
        // переходят на лица, оружие, проекцию маркеров и нижнюю палубу.
        vec4 poolLight = texture2D(lampFootprints, deckUV);
        float tread = 1.0 - smoothstep(0.03, 0.26, abs(p.y));
        vec3 localGain = poolLight.rgb * (255.0 / 160.0);
        localGain *= 1.0 + tread * (poolLight.a - 128.0 / 255.0);
        float wallTop = smoothstep(2.05, 3.28, p.y);
        localGain = mix(localGain, vec3(0.83,0.86,0.89), wallTop * 0.75);
        col *= mix(vec3(1.0), localGain, mask * (1.0 - lowerDeck));
        col *= 1.0 - contact * mask;
        // Subdue broad fill around the counter. Leave the rest of the hall,
        // the luminous sign and the shafts' direct highlights alone.
        if(counterAmbient.r<1.) {
          float zone=1.-smoothstep(.56,1.,length((p.xz-vec2(0.,-4.65))/vec2(5.55,5.35)));
          float fill=1.-smoothstep(.055,.52,max(col.r,max(col.g,col.b)));
          col*=mix(vec3(1.),counterAmbient,zone*fill*(1.-lowerDeck));
        }
        if(probeGain>0.) {
          vec3 N=cross(dFdx(p),dFdy(p));
          N/=max(length(N),1e-8);
          // Approximate receiver reflectance from scene colour, attenuating
          // the contribution in contact shadows and preserving emissives.
          vec3 diffuse=clamp(.13+sqrt(max(col,vec3(0.))),.13,.73);
          col+=bounceAt(p,N)*diffuse*mask*(1.-contact);
        }
        if (settings.z > 0.0 && z < 1.0) {
          vec3 ray = mat3(viewToWorld) * (clipToView[3][3] == 1.0 ? vec3(0.,0.,-1.) : normalize(v));
          // Относительно центра обзора, чтобы зум не менял плотность воздуха.
          float distanceBehind = max(0.0, -v.z - air.x + 1.35);
          float path = distanceBehind * smoothstep(0.0, 4.5, distanceBehind);
          float hazePath = path / (1.0 + path / 9.0) * (0.48 + 0.52 * mask);
          col = mix(airLight, col, exp(-air.y * hazePath * (1.0 - lowerDeck)));
          for (int i = 0; i < 5; ++i) {
            if (float(i) >= air.w) break;
            vec3 delta = p - sources[i].xyz;
            vec3 axis = axes[i];
            vec3 r = ray - axis * dot(axis, ray);
            float stretch = max(dot(r, ray), 0.01);
            float t = dot(delta, r) / stretch;
            vec3 off = delta - ray * t;
            float along = dot(off, axis);
            float radius2 = max(0.0, dot(off, off) - along * along);
            float invWidth = sources[i].w;
            float visible = smoothstep(-0.88, 0.88, t * invWidth * sqrt(stretch));
            // Пучок сужается к плафону. Осевая координата берётся в
            // ближайшей точке луча, чтобы граница не двигалась за камерой.
            float spread = clamp(1.0 + along * invWidth * 0.32, 0.52, 1.39);
            float depth = radius2 * invWidth * invWidth;
            float core = exp(-2.8 * depth / (spread * spread)) / spread;
            float halo = exp(-0.93 * depth);
            float scatter = settings.w * visible * (1.0 - lowerDeck) * (0.86 * core + 0.14 * halo);
            col = mix(col, colors[i], scatter * mask);
          }
        }
        if (lowerDeck > 0.0 && z < 1.0) {
          float transmission = exp(-0.115 * below);
          vec3 veil = airLight * (0.086 + 0.125 * transmission);
          vec3 rim = vec3(0.009, 0.014, 0.019) * exp(-0.80 * below);
          // Повторяем ориентацию и шаг реальных ламп борта в системе координат комнаты.
          vec2 halfSpan = bounds.zw * 0.5;
          vec2 local = p.xz - bounds.xy - halfSpan;
          vec2 edge = abs(local) - halfSpan;
          bool side = edge.x > edge.y;
          float face = side ? (local.x > 0.0 ? 1.0 : 3.0) : (local.y > 0.0 ? 0.0 : 2.0);
          float span = side ? halfSpan.y : halfSpan.x;
          float along = side ? -local.y * sign(local.x) : local.x * sign(local.y);
          float pitch = span/max(1.0,floor(span/fascia.x + 0.5));
          float period = pitch * fascia.y;
          float du = mod(along + span + (face + 0.5)*pitch + period*0.5, period)-period*0.5;
          vec3 lampDelta = vec3(du*0.75, (below-0.59)*0.76, max(edge.x, edge.y)-0.35);
          float pool = exp(-1.54*dot(lampDelta,lampDelta)) * (1.0-smoothstep(span-.1,span+.2,abs(along)));
          vec3 shade = col * (1.19 + 0.35 * pool) + vec3(.070,.026,.006) * pool;
          col = mix(col, mix(veil, shade + rim, transmission), lowerDeck);
        }
      }
      /* lift raises shadows, gain scales highlights: (1 - col) keeps lift in shadows */
      col += lift * (1.0 - clamp(col, 0.0, 1.0));
      col *= gain;
      /* saturation by Rec.709 luma, still linear */
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float chroma = saturation;
      if (bounds.z > 0.0) {
        // Shape luminance before ACES. Preserve the tint of the actual light
        // on steel and fabric, including the dim ends of the tonal range.
        float liftGain = deckGrade.x * (1.0 - smoothstep(0.0, 0.14, luma));
        float mid = smoothstep(0.015, 0.14, luma) * (1.0 - smoothstep(0.24, 0.73, luma));
        float level = luma * (1.0 + liftGain + air.z * mid);
        // Compress only the excess above the knee. A brighter emitter still
        // produces a brighter pixel, with extra headroom for cyan terminals.
        float cyan = smoothstep(0.12, 0.65, (min(col.g, col.b) - col.r) / max(luma, 0.01));
        float shoulder = max(level - 0.35, 0.0);
        float peak = min(level, 0.35) + shoulder / (1.0 + (deckGrade.y + deckGrade.w * cyan) * shoulder);
        col *= peak / max(luma, 1e-6);
        luma = peak;
        chroma *= deckGrade.z;
      }
      col = mix(vec3(luma), col, chroma);
      /* vignette: radius 1 at edge midpoints, 1.41 at corners (aspect independent) */
      float r = length(vUv - 0.5) * 2.0;
      col *= 1.0 - vignette * smoothstep(0.75, 1.35, r);
      /* grain: per-pixel noise, relative modulation so it scales with brightness */
      if (grain > 0.0) col *= 1.0 + (hash(floor(vUv * resolution * (resolveLinear ? .5 : 1.)) + time * 61.0) - 0.5) * grain;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
      if (combineOutput) {
        gl_FragColor=vec4(ACESFilmicToneMapping(gl_FragColor.rgb),1.);
        if(!resolveLinear) gl_FragColor=sRGBTransferOETF(gl_FragColor);
      }
    }`
};
/* bloom: сила — params.bloom (ползунок из config.defaults.bloom), радиус и порог —
   config.graphics.postfx.bloom. Дешевизна по профилю — graphics.<профиль>.bloom
   (доля разрешения прохода, 0 — bloom выключен совсем): телефония уже учтена. */
const BLOOM_CFG = FX_CFG.bloom || {};
const effects = createRenderEffects(renderer, FX_CFG.effects, FX_CFG.scatter);
const counter = createCrossStudy(FX_CFG.crossStudy,scene,renderer);
function syncCounter() {
  counter.sync(deps.gfx.effects,State.player?.location,World.deckReflection);
}
let effectOverrides;
const invalidateHistory = () => effects.invalidate();
renderer.domElement.addEventListener('webglcontextrestored', invalidateHistory);
// RenderPass всегда пишет в readBuffer. Чётность swap меняется с FXAA и
// OutputPass, поэтому в начале каждого кадра закрепляем за сценой один RT.
class SceneComposer extends EffectComposer {
  dispose() {
    counter.dispose();
    resolvePass.dispose();
    renderer.domElement.removeEventListener('webglcontextrestored', invalidateHistory);
    effects.dispose();
    releaseAO();
    super.dispose();
  }
  render(dt) {
    syncCounter();
    this.readBuffer = this.renderTarget2;
    this.writeBuffer = this.renderTarget1;
    // В r160 WebGLBackground принудительно очищает кадр при фоне Color.
    renderPass.clear = !scene.background?.isColor;
    outputPass.enabled = renderer.toneMapping !== THREE.ACESFilmicToneMapping ||
      renderer.outputColorSpace !== THREE.SRGBColorSpace;
    sizeTargets(false);
    super.render(dt);
  }
}
const composer = new SceneComposer(renderer);
// Размеры композера и всех его проходов далее всегда в физических пикселях.
composer.setPixelRatio(1);
composer.renderTarget1.depthBuffer = false;
const sceneTarget = composer.renderTarget2;
sceneTarget.depthTexture = new THREE.DepthTexture(sceneTarget.width, sceneTarget.height);
class InteriorScene extends RenderPass {
  render(gl, write, read, dt, mask) {
    effects.render(() => super.render(gl, write, read, dt, mask), read, this.camera, scene,
      World.deckReflection, controls.target, State.player?.location, deps.battle);
  }
}
const renderPass = new InteriorScene(scene, deps.camera); composer.addPass(renderPass);
/* Composer вызывает setSize и для отключённых проходов. Применяем масштаб
   сразу, без промежуточного перевыделения всей пирамиды на полный кадр. */
class ProfileBloom extends UnrealBloomPass {
  constructor(...args) {
    super(...args);
    // Все уровни рисуются полноэкранным треугольником, без геометрии сцены.
    for (const rt of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) {
      rt.depthBuffer = false;
    }
    this.gradeTexture = null;
  }
  render(renderer, write, read, dt, mask) {
    this.gradeTexture = null;
    const strength = this.strength;
    this.strength *= World.deckReflection?.field?.grade.bloomScale ?? 1;
    try {
      if (this.strength === 0 && !this.renderToScreen) return;
      this.gradeTexture = super.render(renderer, write, effects.output || read, dt, mask, gradePass.enabled) ?? null;
    }
    finally { this.strength = strength; }
  }
  setSize(width, height) {
    const scale = deps.gfx.bloom || 0;
    // При выключении освобождаем прежние большие RT. До следующей записи
    // WebGL не выделяет память для схлопнутой пирамиды.
    const w = Math.max(1, Math.round(width * scale / 2));
    const h = Math.max(1, Math.round(height * scale / 2));
    if (this.renderTargetBright.width !== w || this.renderTargetBright.height !== h) {
      super.setSize(w * 2, h * 2);
    }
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
    depthSize: { value: new THREE.Vector2() }, aoGrid: { value: new THREE.Vector4() },
    span: { value: new THREE.Vector2() }, radius: { value: FX_CFG.aoRadius }
  },
  vertexShader: ColorGradeShader.vertexShader,
  fragmentShader: /* glsl */`
    uniform highp sampler2D depthMap;
    uniform mat4 clipToView;
    uniform vec2 span, depthSize;
    uniform vec4 aoGrid;
    uniform float radius;
    // DepthTexture uses nearest filtering. Reconstruct the ray through the
    // same pixel centre, including at the clamped edges of the depth buffer.
    vec3 surface(vec2 pixel) {
      vec2 uv = (clamp(pixel, vec2(0.0), depthSize - 1.0) + 0.5) / depthSize;
      vec4 q = clipToView * vec4(vec3(uv, texture2D(depthMap, uv).x) * 2.0 - 1.0, 1.0);
      return q.xyz / q.w;
    }
    void main() {
      // At half resolution interpolated UVs fall on depth texel boundaries.
      // Choose a consistent pixel before taking derivatives on sloping floors.
      vec2 centre = aoGrid.xy + (gl_FragCoord.xy - 0.5) * aoGrid.zw;
      vec3 p = surface(centre);
      // On an odd-sized target the last derivative pair can clamp to one pixel.
      vec3 n = cross(dFdx(p), dFdy(p));
      n *= inversesqrt(max(dot(n, n), 1e-30));
      vec2 r = depthSize * span * radius / (clipToView[3][3] == 1.0 ? 1.0 : max(-p.z, 0.1));
      float occ = 0.0;
      vec2 dir = vec2(1.0, 0.0);
      for(int i=0; i<14; ++i) {
        vec2 delta = floor(dir * r * (float(i)+1.0) / 14.0 + 0.5);
        vec3 diff = surface(centre + delta) - p;
        float len = max(length(diff), 0.001);
        occ += max(0.0, dot(diff, n) / len - 0.09) * (1.0 - smoothstep(0.0, radius, len));
        dir = mat2(-0.73737,0.67549,-0.67549,-0.73737) * dir;
      }
      gl_FragColor = vec4(min(0.68, occ * 0.24), -p.z, 0., 1.);
    }`
});
let aoTarget;
function releaseAO() {
  if (!aoTarget) return;
  aoTarget.dispose();
  aoTarget = gradeU.aoMap.value = aoPass.uniforms.depthMap.value = null;
}
function prepareAO(read, scale) {
  const w = Math.ceil(read.width * scale), h = Math.ceil(read.height * scale);
  if (aoTarget && aoTarget.width === w && aoTarget.height === h &&
      aoPass.uniforms.depthSize.value.equals(gradeU.resolution.value) &&
      gradeU.aoGrid.value.z === 1 / scale) return;
  if (!aoTarget) {
    // Отбор по глубине выполняется для каждого соседа до интерполяции.
    aoTarget = new THREE.WebGLRenderTarget(w, h, {
      format: THREE.RGFormat, type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter
    });
  } else if (aoTarget.width !== w || aoTarget.height !== h) {
    aoTarget.setSize(w, h);
  }
  gradeU.aoSize.value.set(w, h);
  aoPass.uniforms.depthSize.value.set(read.width, read.height);
  // MAX: 0,1,2,... OPT: 1,3,... на чётной оси, 0,2,... на нечётной.
  // Обе сетки заканчиваются последним реальным пикселем глубины.
  const step = 1 / scale;
  gradeU.aoGrid.value.set(read.width - 1 - (w - 1) * step, read.height - 1 - (h - 1) * step, step, step);
}
class InteriorGrade extends ShaderPass {
  render(gl, write, read) {
    // Забираем результат ровно один раз. Отключённый проход composer пропускает.
    const bloom = bloomPass.enabled ? bloomPass.gradeTexture : null;
    bloomPass.gradeTexture = null;
    gradeU.bloomMap.value = bloom;
    gradeU.blendBloom.value = !!bloom;
    gradeU.combineOutput.value = !outputPass.enabled;
    gradeU.resolveLinear.value = resolvePass.enabled;
    gradeU.toneMappingExposure.value = gl.toneMappingExposure;
    const field = World.deckReflection?.field;
    fxaaPass.uniforms.edgeDetectionQuality.value = field?.grade.fxaaContrast ?? baseContrast;
    gradeU.depthMap.value = read.depthTexture;
    if (counter.light) gradeU.counterAmbient.value.fromArray(FX_CFG.crossStudy.ambient);
    else gradeU.counterAmbient.value.setScalar(1);
    gradeU.crossBounce.value=counter.probes;
    gradeU.probeGain.value=0;
    if(counter.probes) {
      const gi=FX_CFG.crossStudy.gi;
      gradeU.probeGain.value=gi.gain;
      gradeU.probeOrigin.value.fromArray(gi.origin);
      gradeU.probeExtent.value.fromArray(gi.size);
      gradeU.probeGrid.value.fromArray(gi.grid);
    }
    gradeU.bounds.value.set(0, 0, 0, 0);
    const horizonAO = field && effects.contact;
    const scale = field && !horizonAO && deps.gfx.ao;
    gradeU.useHorizonAO.value = !!horizonAO;
    if (field) {
      const camera = renderPass.camera;
      gradeU.bounds.value.copy(field.rect);
      gradeU.deckGrade.value.set(field.grade.shadowGain, field.grade.highlightRollOff, field.grade.chroma, field.grade.cyanShoulder);
      gradeU.lightField.value = field.texture;
      gradeU.lampFootprints.value = field.exposure;
      gradeU.clipToView.value.copy(camera.projectionMatrixInverse);
      gradeU.viewToWorld.value.copy(camera.matrixWorld);
      gradeU.settings.value.set(FX_CFG.contact * field.grade.contactGain, scale ? FX_CFG.aoStrength : 0,
        effects.state.values.volumetrics ? 0 : deps.gfx.air || 0,
        FX_CFG.scatter * field.grade.scatterGain);
      gradeU.air.value.set(camera.position.distanceTo(controls.target), field.grade.hazeDensity,
        field.grade.midtoneGain, field.volumes.length);
      gradeU.airLight.value.set(field.grade.hazeColor);
      gradeU.fascia.value.copy(field.fascia);
      field.volumes.forEach((lamp, i) => {
        gradeU.sources.value[i].copy(lamp.center);
        gradeU.axes.value[i].copy(lamp.axis);
        gradeU.colors.value[i].copy(lamp.color);
      });
      if (scale) {
        prepareAO(read, scale);
        const e = camera.projectionMatrix.elements;
        aoPass.uniforms.span.value.set(e[0] / 2, e[5] / 2);
        aoPass.uniforms.clipToView.value.copy(camera.projectionMatrixInverse);
        aoPass.uniforms.depthMap.value = read.depthTexture;
        aoPass.render(gl, aoTarget, read);
        gradeU.aoMap.value = aoTarget.texture;
      }
    } else {
      gradeU.lightField.value = null;
      gradeU.lampFootprints.value = null;
    }
    if (!scale) {
      releaseAO();
      gradeU.aoMap.value = horizonAO || null;
    }
    super.render(gl, write, effects.output || read);
  }
}
const gradePass = new InteriorGrade(ColorGradeShader); composer.addPass(gradePass);
gradePass.material.toneMapped = false;
const outputPass = new OutputPass(); composer.addPass(outputPass);
/* Локальный порог FXAA в полутоновых диагоналях решёток и трубопроводов.
   При выходе из отсека возвращаем базовое значение без перекомпиляции. */
const fxaaPass = new ShaderPass(FXAAShader);
const baseContrast = FX_CFG.fxaaContrast > 0 && FX_CFG.fxaaContrast < 1 ? FX_CFG.fxaaContrast : .2;
fxaaPass.uniforms.edgeDetectionQuality = { value: baseContrast };
fxaaPass.material.fragmentShader = 'uniform float edgeDetectionQuality;\n' +
  fxaaPass.material.fragmentShader.replace(/const float edgeDetectionQuality = [\d.]+;/,'')
    .replace('const float invEdgeDetectionQuality', 'float invEdgeDetectionQuality');
composer.addPass(fxaaPass);
// Resolve the absolute 2x-CSS linear display buffer before sRGB transfer.
// At DPR 1 one output pixel averages four texels; fractional DPR has a
// smaller effective sampling ratio. DPR 2 needs no resolve pass.
const resolvePass=new ShaderPass({
  name:'R7Resolve4x', uniforms:{tDiffuse:{value:null}},
  vertexShader:ColorGradeShader.vertexShader,
  fragmentShader:`
    varying vec2 vUv;
    uniform highp sampler2D tDiffuse;
    void main(){gl_FragColor=sRGBTransferOETF(texture2D(tDiffuse,vUv));}
  `
});
resolvePass.enabled=false;
composer.addPass(resolvePass);
const gradeU = gradePass.uniforms;
aoPass.uniforms.aoGrid = gradeU.aoGrid;

/* В r160 compile запускает ту же линковку, что compileAsync, без таймера
   опроса материалов. Цель задаёт цветовое пространство и тональную кривую.
   Экранные проходы независимы от комнаты, свет и костюмы готовы позже. */
function warmStartShaders(stage, object) {
  if (!renderer.extensions.has('KHR_parallel_shader_compile')) return;
  const target = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(composer.readBuffer);
    if (stage === 'character') {
      // r160 uses the target scene for lighting, fog and environment but
      // prepares only the supplied subtree. No polling a retired material.
      effects.prepareMaterials(object);
      renderer.compile(object, deps.camera, scene);
      return true;
    }
    if (stage === 'scene') {
      syncCounter();
      effects.prepareMaterials(scene);
      renderer.compile(scene, deps.camera);
      return;
    }
    const passes = [];
    if (bloomPass.enabled) passes.push(bloomPass.materialHighPassFilter,
      ...bloomPass.separableBlurMaterials, bloomPass.compositeMaterial);
    if (deps.gfx.ao) passes.push(aoPass.material);
    if (fxaaPass.enabled) passes.push(gradePass.material);
    const quad = new THREE.Mesh(new THREE.BufferGeometry(), passes);
    if (passes.length) renderer.compile(quad, deps.camera);
    renderer.setRenderTarget(null);
    quad.material = fxaaPass.enabled ? fxaaPass.material : gradePass.material;
    renderer.compile(quad, deps.camera);
  } catch (error) {
    console.warn('[camera] shader warmup', error);
  } finally {
    renderer.setRenderTarget(target);
  }
}
/* uniform'ы виньетки, зерна и баланса — только отсюда: значения приходят из
   config.graphics.postfx, в коде их нет. Зерно гасит ещё и ползунок «grain»
   (params.grain): в конфиге сила, в настройках — вкл/выкл. */
const numOr = (v, d) => (Number.isFinite(v) ? v : d);
function applyPostfx() {
  const lift = FX_CFG.lift || {}, gain = FX_CFG.gain || {};
  gradeU.vignette.value = numOr(FX_CFG.vignette, 0) * effects.state.values.vignette;
  gradeU.grain.value = params.grain ? numOr(FX_CFG.grain, 0) * effects.state.values.grain : 0;
  gradeU.lift.value.set(numOr(lift.r, 0), numOr(lift.g, 0), numOr(lift.b, 0));
  gradeU.gain.value.set(numOr(gain.r, 1), numOr(gain.g, 1), numOr(gain.b, 1));
  gradeU.saturation.value = numOr(FX_CFG.saturation, 1);
}
applyPostfx();

// Independent session overrides for the future custom profile. No persistence.
function setRenderEffects(overrides) {
  effectOverrides = overrides && {...overrides};
  const state = effects.profile(deps.gfx.effects, effectOverrides);
  fxaaPass.enabled = !state.values.taa && deps.gfx.fxaa !== false;
  applyPostfx();
  return state;
}

const logicalSize = new THREE.Vector2();
function onResize() {
  if (innerWidth < 1 || innerHeight < 1) return;
  if (crit) critRestore();
  const a = innerWidth / innerHeight;
  perspCam.aspect = a; perspCam.updateProjectionMatrix();
  /* изометрия: высота кадра — M.isoHeight метров (данные), ширина следует за пропорцией окна */
  const h = M.isoHeight; isoCam.left = -h * a / 2; isoCam.right = h * a / 2; isoCam.top = h / 2; isoCam.bottom = -h / 2; isoCam.updateProjectionMatrix();
  const pr = Math.min(devicePixelRatio || 1, deps.gfx.pr);
  const canvas = renderer.domElement;
  renderer.getSize(logicalSize);
  if (renderer.getPixelRatio() !== pr || logicalSize.x !== innerWidth || logicalSize.y !== innerHeight) {
    // В r160 setPixelRatio уже вызывает setSize. Меняем оба параметра за раз.
    renderer.setDrawingBufferSize(innerWidth, innerHeight, pr);
    canvas.style.width = innerWidth + 'px';
    canvas.style.height = innerHeight + 'px';
  }
  bloomPass.enabled = deps.gfx.bloom > 0;
  setRenderEffects(effectOverrides);
  if (!deps.gfx.ao) releaseAO();
  sizeTargets();
}
function sizeTargets(force=true) {
  const canvas=renderer.domElement;
  const nativeWidth=Math.max(1,canvas.width), nativeHeight=Math.max(1,canvas.height);
  // Study supersampling is absolute 2x CSS size, never 2x the DPR-scaled canvas.
  // At native DPR 2 there is no extra sampling to resolve.
  const studyWidth=Math.max(1,Math.floor(innerWidth*2)), studyHeight=Math.max(1,Math.floor(innerHeight*2));
  const limit=renderer.capabilities?.maxTextureSize||0;
  const resolve=counter.scale===2 && deps.gfx.effects==='ultra' &&
    State.player?.location===FX_CFG.crossStudy?.room && !fxaaPass.enabled && !outputPass.enabled &&
    studyWidth<=limit && studyHeight<=limit && studyWidth>=nativeWidth && studyHeight>=nativeHeight &&
    (studyWidth>nativeWidth || studyHeight>nativeHeight);
  const width=resolve ? studyWidth : nativeWidth, height=resolve ? studyHeight : nativeHeight;
  const changed=resolvePass.enabled!==resolve;
  const resized=sceneTarget.width!==width || sceneTarget.height!==height;
  if(!force && !changed && !resized) return;
  resolvePass.enabled=resolve;
  if (resized) {
    composer.setSize(width, height);
  } else {
    // Профиль может поменять масштаб Bloom при том же DPR.
    bloomPass.setSize(width, height);
  }
  fxaaPass.material.uniforms.resolution.value.set(1 / width, 1 / height);
  gradeU.resolution.value.set(width, height);
  if(changed || resized) effects.invalidate();
}

const inTerminal = () => State.player.location === 'loc_main' && !deps.battle && !deps.photoMode;
let dragging = false;
controls.addEventListener('start', () => { dragging = true; });
controls.addEventListener('end', () => { dragging = false; });

function setIso(on) {
  if (crit) return;
  deps.isoMode = on; params.iso = on;
  const next = on ? isoCam : perspCam;
  next.position.copy(deps.camera.position);
  /* В плоскости фокуса обе проекции должны показывать одну высоту.
     В бою масштабом ортокамеры управляет frameBattle. */
  if (next !== deps.camera && !deps.battle) {
    if (!deps.photoMode) {
      perspCam.fov = CM.gameFov;
      perspCam.updateProjectionMatrix();
    }
    const span = 2 / perspCam.projectionMatrix.elements[5];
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
const panVelocity = new THREE.Vector3();
function panCamera(dt) {
  if (crit) return panVelocity.setScalar(0);
  if (deps.photoMode) return panVelocity.setScalar(0);
  /* бой запирает мир (UI.isBlocked: экран боя), но не камеру: WASD в бою
     двигают focus так же, как в мире. Панораму в бою снимают только окна
     поверх него — меню, кодекс, сумка (UI.isModal) */
  if (UI.isBlocked() && !(deps.battle && !UI.isModal())) return panVelocity.setScalar(0);
  let ix = (deps.key('KeyD') || deps.key('ArrowRight') ? 1 : 0) - (deps.key('KeyA') || deps.key('ArrowLeft') ? 1 : 0);
  let iz = (deps.key('KeyW') || deps.key('ArrowUp') ? 1 : 0) - (deps.key('KeyS') || deps.key('ArrowDown') ? 1 : 0);
  if (deps.joy.active && (Math.abs(deps.joy.x) > .15 || Math.abs(deps.joy.y) > .15)) { ix = deps.joy.x; iz = -deps.joy.y; }
  const smooth = inTerminal();
  if (!smooth || deps.camBound) panVelocity.setScalar(0);
  if (!ix && !iz && panVelocity.lengthSq() < 1e-6) return;
  deps.camBound = false;              /* сдвиг WASD/джойстиком отвязывает камеру от героя */
  deps._f.copy(deps.focus).sub(deps.camera.position); deps._f.y = 0;
  if (deps._f.lengthSq() < 1e-6) deps._f.set(0, 0, -1);   /* взгляд строго вниз: «вперёд» — по -Z кадра */
  deps._f.normalize();
  deps._r.set(-deps._f.z, 0, deps._f.x);
  deps._dir.copy(deps._f).multiplyScalar(iz).addScaledVector(deps._r, ix);
  if (deps._dir.lengthSq() > 1) deps._dir.normalize();
  const speed = CM.keyPanSpeed * CM.aimZoom / scaleNow();
  if (smooth) {
    // Интеграл скорости за кадр сохраняет длину короткого шага при разных FPS.
    const rate = ix || iz ? CM.panResponse : CM.panBrake;
    const blend = 1 - Math.exp(-rate * dt);
    deps._dir.multiplyScalar(speed);
    deps._v.subVectors(panVelocity, deps._dir);
    panVelocity.lerp(deps._dir, blend);
    deps._dir.multiplyScalar(dt).addScaledVector(deps._v, blend / rate);
    const rect = roomRect();
    if (rect) {
      for (const axis of ['x', 'z']) {
        const d = deps._dir[axis];
        const gap = d > 0 ? rect[axis + '1'] - deps.focus[axis] : deps.focus[axis] - rect[axis + '0'];
        deps._dir[axis] *= clamp((gap - M.wallInset) / CM.panEdgeMeters, 0, 1);
      }
    }
  } else deps._dir.multiplyScalar(dt * Math.min(CM.keyPanSpeed, speed));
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
  if (crit) return;
  _off.copy(deps.camera.position).sub(controls.target);
  const theta = _off.lengthSq() > 1e-8 ? Math.atan2(_off.x, _off.z) : 0;
  _sph.set(radius, toHorizon(tiltDeg), theta);
  _off.setFromSpherical(_sph);
  deps.camera.position.copy(controls.target).add(_off);
  controls.update();
}
/* Ручной жест сохраняет наклон. */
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
let azimLeft = 0, turnTime = 0, turnArc = 0, tangent = 0, turnSpeed = 0;
const ease = t => t * t * (3 - 2 * t);
function interruptOrbit() { azimLeft = turnSpeed = 0; }
function rotateAzimuth(deg, direct = false) {
  if (crit) return;
  if (!deg) return;
  if (direct) interruptOrbit();
  turnArc = azimLeft += THREE.MathUtils.degToRad(deg);
  // Кубическая интерполяция Эрмита с начальной скоростью предыдущего шага.
  tangent = inTerminal() ? turnSpeed : 0;
  if (!turnArc) interruptOrbit();
  turnTime = 0;
  if (direct) applyAzimuth(CM.keyRotateSeconds);
  deps.lastInput = performance.now();
}
function applyAzimuth(dt) {
  if (crit) return;
  if (!azimLeft) return;
  turnTime = Math.min(1, turnTime + dt / CM.keyRotateSeconds);
  const t = turnTime, u = 1 - t;
  const remaining = turnArc * (1 - ease(t)) - tangent * t * u * u;
  const step = azimLeft - remaining;
  azimLeft = remaining;
  turnSpeed = 6 * t * u * turnArc + u * (1 - 3 * t) * tangent;
  _off.copy(deps.camera.position).sub(controls.target);
  if (_off.lengthSq() < 1e-8) return;
  _off.applyAxisAngle(UP, step);
  deps.camera.position.copy(controls.target).add(_off);
  controls.update();
}

/* Единица масштаба в обеих проекциях — отношение базовой высоты к видимой
   высоте на плоскости фокуса. Ввод складывается в логарифмической шкале. */
let zoomGoal = null, zoomSpeed = 0, autoTilt = null, baseScale = CM.aimZoom;
const cursor = new THREE.Vector3(), anchor = new THREE.Vector3();
const accent = new THREE.Vector3();
function cancelZoom() { zoomGoal = null; zoomSpeed = 0; }
function scaleNow() {
  return deps.isoMode ? isoCam.zoom : M.isoHeight * perspCam.projectionMatrix.elements[5] / (2 * controls.getDistance());
}
function zoomByWheel(deltaY, mode, x, y) {
  if (crit) return;
  if (!deltaY) return;
  const steps = mode === 1 ? deltaY / CM.wheelLines : mode === 2 ? deltaY : deltaY / CM.wheelPixels;
  const current = Math.log(scaleNow());
  if (inTerminal() && zoomGoal !== null && (zoomGoal - current) * steps > 0) cancelZoom();
  zoomGoal = clamp((zoomGoal ?? current) - CM.wheelStep * steps,
    Math.log(CM.minZoom), Math.log(CM.maxZoom));
  cursor.set(2 * x / innerWidth - 1, 1 - 2 * y / innerHeight, 0);
  deps.lastInput = performance.now();
}
// Луч курсора пересекает палубу. Для перспективы учитываем глубину точки.
function deckOffset(out, scale) {
  const half = M.isoHeight / (2 * scale);
  out.set(cursor.x * half * innerWidth / innerHeight, cursor.y * half, 0)
    .applyQuaternion(deps.camera.quaternion);
  _off.subVectors(deps.camera.position, controls.target);
  if (!deps.isoMode) _off.sub(out);
  const height = controls.target.y - deps.player.root.position.y;
  if (_off.y <= 1e-6) return out.setScalar(0);
  out.addScaledVector(_off, -(height + out.y) / _off.y);
  out.y = 0;
  return out;
}
function tiltAt(scale) {
  const a = CM.aimOffset;
  const start = THREE.MathUtils.radToDeg(Math.atan2(a.y, Math.hypot(a.x, a.z)));
  const wide = scale < baseScale;
  const edge = wide ? CM.minZoom : CM.maxZoom;
  const t = Math.log(scale / baseScale) / Math.log(edge / baseScale);
  return start + (wide ? CM.wideTiltDeg - start : CM.detailTiltDeg - start) * t;
}
function applyZoom(dt) {
  if (zoomGoal === null) return;
  const current = scaleNow();
  const delta = zoomGoal - Math.log(current);
  const smooth = inTerminal();
  const rate = CM.zoomLerp;
  const decay = Math.exp(-rate * dt);
  // Критическое затухание в логарифме масштаба.
  const slope = smooth ? rate * delta - zoomSpeed : 0;
  const rest = (delta + slope * dt) * decay;
  zoomSpeed = (zoomSpeed + rate * slope * dt) * decay;
  const done = Math.abs(rest) < 1e-5 || rest * delta <= 0;
  const next = Math.exp(done ? zoomGoal : zoomGoal - rest);
  const ratio = current / next;
  if (smooth && !dragging) {
    deckOffset(anchor, current);
  } else if (!smooth && !deps.camBound && !deps.battle) {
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
  if (smooth && !dragging) {
    const tilt = 90 - THREE.MathUtils.radToDeg(controls.getPolarAngle());
    // Любое ручное изменение наклона, включая O, оставляем до смены комнаты.
    if (autoTilt !== null && Math.abs(tilt - autoTilt) < 1e-3) {
      autoTilt = tiltAt(next);
      orbitTo(controls.getDistance(), autoTilt);
    } else autoTilt = null;
    anchor.sub(deckOffset(_focusDelta, next));
    if (!deps.camBound) clampToRoom(deps.focus.add(anchor));
    else if (!returning && !deps.currentSpeed && !deps.nearestTag) {
      if (ratio < 1) accent.addScaledVector(anchor, CM.cursorWeight).clampLength(0, CM.cursorMaxMeters);
      else if (current > CM.minZoom) accent.multiplyScalar((next - CM.minZoom) / (current - CM.minZoom));
      else accent.setScalar(0);
    }
  }
  if (done) cancelZoom();
}
/* ── тактический вид (O): сверху ─────────────────────────────────────────
   Наклон строго maxPolarDeg (90°, сверху вниз), дистанция и азимут те же.
   Привязку не меняет: привязана — камера встаёт на героя (focus на него),
   отвязана — остаётся на focus, который стоит где стоял. */
function tacticalView() {
  if (crit) return;
  accent.setScalar(0);
  panVelocity.setScalar(0);
  autoTilt = null;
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

// Во время разговора оставляем лицо над верхней кромкой панели. Отсчёт
// от героя, как у framePassage: нет накопления сдвига, зум и азимут ручные.
const talkDelta = new THREE.Vector3();
const talkPerspectiveForward=new THREE.Vector3(),talkPerspectivePoint=new THREE.Vector3();
// Fit the same authored envelope in perspective using each point's own depth.
// Translate the focus only in the camera plane; retain radius, FOV and angles.
function framePerspectiveTalk(focus,cam,speaker,seated,safeTop,safeBottom){
  const r=controls.getDistance(),mx=cam.projectionMatrix.elements[0],my=cam.projectionMatrix.elements[5];
  if(!(r>0&&mx>0&&my>0))return false;
  talkPerspectiveForward.set(0,0,-1).applyQuaternion(cam.quaternion);
  const h=seated?1.34:1.59;
  let xLo=-Infinity,xHi=Infinity,yLo=-Infinity,yHi=Infinity,faceLo=-Infinity,faceHi=Infinity,faceSum=0,valid=true;
  const center=(safeTop+safeBottom)/2;
  // Same proxy heights and seated mount as the ortho path.
  function addPoint(px,py,pz,head){
    talkPerspectivePoint.set(px,py,pz);
    const depth=r+talkPerspectivePoint.dot(talkPerspectiveForward);
    if(!(depth>cam.near+.05)){valid=false;return;}
    const u=talkPerspectivePoint.dot(right),v=talkPerspectivePoint.dot(up);
    xLo=Math.max(xLo,u-.8*depth/mx);xHi=Math.min(xHi,u+.8*depth/mx);
    const lo=v-(1-2*safeTop)*depth/my,hi=v-(1-2*safeBottom)*depth/my;
    yLo=Math.max(yLo,lo);yHi=Math.min(yHi,hi);
    if(head){faceLo=Math.max(faceLo,lo);faceHi=Math.min(faceHi,hi);faceSum+=v-(1-2*center)*depth/my;}
  }
  addPoint(0,-CM.followHeight,0,false);
  addPoint(0,1.59-CM.followHeight,0,true);
  addPoint(talkDelta.x,talkDelta.y-h,talkDelta.z,false);
  addPoint(talkDelta.x,talkDelta.y,talkDelta.z,true);
  if(!valid)return false;
  const width=2*r/mx,height=2*r/my;
  const xWanted=(speaker==='arrival_queue_marek'?.82:.58)*talkDelta.dot(right);
  const yWanted=faceSum/2;
  const yShift=yLo<=yHi?clamp(yWanted,yLo,yHi):faceLo<=faceHi?clamp(yWanted,faceLo,faceHi):yWanted;
  focus.addScaledVector(right,clamp(xLo<=xHi?clamp(xWanted,xLo,xHi):xWanted,-.42*width,.42*width));
  focus.addScaledVector(up,clamp(yShift,-.65*height,.35*height));
  return true;
}
// Relocated Vonom keeps the same measured dialogue safe-area framing.
const inFramedTalkRoom=()=>inTerminal()||(State.player.location==='loc_medbay'&&!deps.battle&&!deps.photoMode);
let talkNode = null, talkWidth = 0, talkHeight = 0, talkPanelTop = 1;
let talkSheet = null, talkObserver = null;
function releaseArrivalTalkFrame() {
  talkNode = null;
  if (talkSheet) talkObserver?.disconnect();
  talkSheet = null;
}
function observeArrivalTalkSheet(sheet) {
  if (sheet === talkSheet) return;
  if (talkSheet) talkObserver?.disconnect();
  talkSheet = sheet;
  if (typeof ResizeObserver !== 'function') return;
  talkObserver ??= new ResizeObserver(entries => {
    // Typing and topic redraws can change the panel size without changing its
    // dialogue node. Only invalidate on a notification for the current sheet.
    if (entries.some(entry => entry.target === talkSheet)) talkNode = null;
  });
  talkObserver.observe(sheet);
}
function frameArrivalTalk(focus,talk) {
  const dialogue = State.dialogue;
  if (!inFramedTalkRoom() || !dialogue || dragging || !(deps.camera.isOrthographicCamera||deps.camera.isPerspectiveCamera)) {
    releaseArrivalTalkFrame();
    return false;
  }
  if (!talk?.framed) { releaseArrivalTalkFrame(); return false; }
  const {speaker,actor}=talk;
  const d=actor.userData;
  // A bench actor is visibly mounted off its navigation/interaction capsule.
  // Match builder.js even during mount/dismount, while retaining a full-height
  // conservative envelope until the seat animation has reached its seated pose.
  const mount=!d.npcBattleCivilian&&d.npcSeatPlacement;
  const workSeat=!d.npcBattleCivilian&&!d.npcMoving&&d.npcSeatedWork;
  const motion=d.npcBattleActor?.motionState;
  const seated=!!(workSeat||(mount&&!d.npcMoving&&(motion?['sit','sitTalk','typing','sitToType','typeToSit'].includes(motion):d.npcActivity==='sit')));
  const at=mount||workSeat||actor.position;
  talkDelta.set(at.x-focus.x, (seated ? 1.34 : 1.59)-CM.followHeight, at.z-focus.z);
  if (talkDelta.lengthSq()>16) { releaseArrivalTalkFrame(); return false; }
  if (talkSheet && !talkSheet.classList.contains('open')) {
    releaseArrivalTalkFrame();
    return false;
  }
  // Layout is read only after a node, viewport or actual sheet size change.
  if (dialogue.id!==talkNode || innerWidth!==talkWidth || innerHeight!==talkHeight) {
    const sheet = document.getElementById('dlg');
    if (!sheet?.classList.contains('open')) { releaseArrivalTalkFrame(); return false; }
    observeArrivalTalkSheet(sheet);
    talkNode=dialogue.id; talkWidth=innerWidth; talkHeight=innerHeight;
    talkPanelTop=sheet.offsetTop/innerHeight;
  }
  const cam = deps.camera;
  up.set(0,1,0).applyQuaternion(cam.quaternion);
  right.set(1,0,0).applyQuaternion(cam.quaternion);
  const safeTop=clamp(30/innerHeight,.035,.12);
  const safeBottom=clamp(talkPanelTop-24/innerHeight,.10,.92);
  if(cam.isPerspectiveCamera)return framePerspectiveTalk(focus,cam,speaker,seated,safeTop,safeBottom);
  const height = 2/cam.projectionMatrix.elements[5];
  const width = 2/cam.projectionMatrix.elements[0];
  const speakerU=talkDelta.dot(right),speakerV=talkDelta.dot(up);
  const heroV=(1.59-CM.followHeight)*up.y;
  const heroFoot=-CM.followHeight*up.y;
  const speakerFoot=speakerV-(seated?1.34:1.59)*up.y;
  // Fit feet as well as faces into the measured free part of the viewport.
  // At extreme zoom/sheet height this cannot fit; prioritize visible faces,
  // without forcing a zoom or stealing control from the player.
  const xWanted=(speaker==='arrival_queue_marek'? .82 : .58)*speakerU;
  const xLo=Math.max(-.42*width,Math.max(0,speakerU)-.40*width);
  const xHi=Math.min(.42*width,Math.min(0,speakerU)+.40*width);
  const topV=Math.max(heroV,speakerV),bottomV=Math.min(heroFoot,speakerFoot);
  const centre=(safeTop+safeBottom)/2;
  const yWanted=(topV+bottomV)/2-height*(.5-centre);
  const yLo=topV-height*(.5-safeTop);
  const yHi=bottomV-height*(.5-safeBottom);
  const faceWanted=(heroV+speakerV)/2-height*(.5-centre);
  const faceHi=Math.min(heroV,speakerV)-height*(.5-safeBottom);
  const yShift=yLo<=yHi?clamp(yWanted,yLo,yHi):
    yLo<=faceHi?clamp(faceWanted,yLo,faceHi):faceWanted;
  focus.addScaledVector(right,xLo<=xHi?clamp(xWanted,xLo,xHi):clamp(xWanted,-.42*width,.42*width));
  focus.addScaledVector(up,clamp(yShift,-.65*height,.35*height));
  return true;
}
const returnStart = new THREE.Vector3();
const previousHero = new THREE.Vector3();
const velocity = new THREE.Vector3();
const prediction = new THREE.Vector3();
let returning = false, elapsed = 0, lastNav = null;
function returnToHero() {
  panVelocity.setScalar(0);
  accent.setScalar(0);
  prediction.setScalar(0);
  if (inTerminal()) cancelZoom();
  deps.camBound = true;
  returnStart.copy(controls.target);
  elapsed = 0;
  returning = true;
}

/* ── крит-кинокамера (CRIT-B, пункт 2) ─────────────────────────────────────
   Режиссёр кинокадра. API из installCamera:
   startCritShot({ from, to, onPhase, onFinish }) — from/to мировые
   THREE.Vector3 (копируются), onPhase/onFinish опциональны.
   Стаи: enter → flight → impact → return; progress 0..1 внутри стадии.
   onPhase(phase, progress) вызывается для каждой стадии один раз с progress 0
   (начало) и один раз с progress 1 (конец), а на каждом кадре текущей
   стадии — с её непрерывным progress в (0,1). onFinish — после
   восстановления состояния при завершении (skip завершает действие один
   раз; cancel не вызывает onFinish).
   В активной стадии ввод камеры отключён (setIso, rotateAzimuth,
   zoomByWheel, panCamera, orbitTo, applyAzimuth, tacticalView — no-op) и
   renderPass.camera указывает на perspective (deps.camera тоже переведён
   на perspective-камеру на время кадра). Кадр отменяется при выходе из
   боя, photoMode, UI-модалке или resize. */
const critCfg = CM.critShot || {};
let crit = null;
const critFrom = new THREE.Vector3();
const critTo = new THREE.Vector3();
const critEnterPos = new THREE.Vector3();
const critFlightPos = new THREE.Vector3();
const critPos = new THREE.Vector3();
const critTgt = new THREE.Vector3();
const critShake = new THREE.Vector3();
const isVec3 = v => !!v && typeof v.x === 'number' && typeof v.y === 'number' && typeof v.z === 'number';

function critPhaseSpan(phase) {
  const c = critCfg;
  if (phase === 'enter') return { start: 0, end: c.enterMs };
  if (phase === 'flight') return { start: c.enterMs, end: c.enterMs + c.flightMs };
  if (phase === 'impact') return { start: c.enterMs + c.flightMs, end: c.enterMs + c.flightMs + c.impactMs };
  return { start: c.enterMs + c.flightMs + c.impactMs, end: c.enterMs + c.flightMs + c.impactMs + c.returnMs };
}
function critPhaseAt(t) {
  if (t < critPhaseSpan('enter').end) return 'enter';
  if (t < critPhaseSpan('flight').end) return 'flight';
  if (t < critPhaseSpan('impact').end) return 'impact';
  return 'return';
}
function critPhaseProgress(t, phase) {
  const s = critPhaseSpan(phase);
  return clamp((t - s.start) / (s.end - s.start), 0, 1);
}
/* Поза относительно точки: камера на distance горизонтально от точки,
   на height выше неё и с боковым смещением side перпендикулярно оси
   from→to (азимут оси from→to). */
function critPoseAround(point) {
  const c = critCfg;
  const dx = critTo.x - critFrom.x, dz = critTo.z - critFrom.z;
  const az = Math.hypot(dx, dz) > 1e-8 ? Math.atan2(dx, dz) : 0;
  const along = new THREE.Vector3(Math.sin(az), 0, Math.cos(az));
  const lat = new THREE.Vector3(-along.z, 0, along.x);
  const p = point.clone().add(new THREE.Vector3(0, c.height, 0));
  p.addScaledVector(along, c.distance).addScaledVector(lat, c.side);
  return p;
}
function critShakeOffset(frame) {
  const s1 = Math.sin(frame * 12.9898) * 43758.5453;
  const r1 = s1 - Math.floor(s1);
  const s2 = Math.sin(frame * 78.233 + 3.1) * 43758.5453;
  const r2 = s2 - Math.floor(s2);
  const s3 = Math.sin(frame * 37.719 + 7.7) * 43758.5453;
  const r3 = s3 - Math.floor(s3);
  critShake.set((r1 - .5) * 2, (r2 - .5) * 2, (r3 - .5) * 2).multiplyScalar(critCfg.shakeM);
}

/* Снимок исходного состояния: обе камеры (позиция, кватерниция, fov/zoom),
   controls.target, deps.focus, deps.camBound, renderPass.camera,
   isoMode и все переходы движения (panVelocity, zoomGoal/zoomSpeed/
   autoTilt/baseScale, anchor/cursor/accent/prediction, переходы
   azimuth и returnToHero). */
function critSave() {
  const s = {};
  s.cam = deps.camera;
  s.isoMode = deps.isoMode;
  s.perspPos = perspCam.position.clone();
  s.perspQuat = perspCam.quaternion.clone();
  s.isoPos = isoCam.position.clone();
  s.isoQuat = isoCam.quaternion.clone();
  s.perspFov = perspCam.fov;
  s.isoZoom = isoCam.zoom;
  s.target = controls.target.clone();
  s.focus = deps.focus.clone();
  s.camBound = deps.camBound;
  s.controlsEnabled = controls.enabled;
  s.renderCam = renderPass.camera;
  s.panVelocity = panVelocity.clone();
  s.zoomGoal = zoomGoal;
  s.zoomSpeed = zoomSpeed;
  s.autoTilt = autoTilt;
  s.baseScale = baseScale;
  s.anchor = anchor.clone();
  s.cursor = cursor.clone();
  s.accent = accent.clone();
  s.prediction = prediction.clone();
  s.azimLeft = azimLeft;
  s.turnTime = turnTime;
  s.turnArc = turnArc;
  s.tangent = tangent;
  s.returning = returning;
  s.elapsed = elapsed;
  return s;
}
function critRestore() {
  if (!crit) return;
  const s = crit.saved;
  controls.enabled = s.controlsEnabled;
  panVelocity.copy(s.panVelocity);
  zoomGoal = s.zoomGoal;
  zoomSpeed = s.zoomSpeed;
  autoTilt = s.autoTilt;
  baseScale = s.baseScale;
  anchor.copy(s.anchor);
  cursor.copy(s.cursor);
  accent.copy(s.accent);
  prediction.copy(s.prediction);
  azimLeft = s.azimLeft;
  turnTime = s.turnTime;
  turnArc = s.turnArc;
  tangent = s.tangent;
  returning = s.returning;
  elapsed = s.elapsed;
  perspCam.position.copy(s.perspPos);
  perspCam.quaternion.copy(s.perspQuat);
  perspCam.fov = s.perspFov;
  isoCam.position.copy(s.isoPos);
  isoCam.quaternion.copy(s.isoQuat);
  isoCam.zoom = s.isoZoom;
  perspCam.updateProjectionMatrix();
  isoCam.updateProjectionMatrix();
  perspCam.updateMatrixWorld();
  isoCam.updateMatrixWorld();
  deps.focus.copy(s.focus);
  controls.target.copy(s.target);
  deps.camBound = s.camBound;
  deps.camera = s.cam;
  controls.object = s.cam;
  deps.isoMode = s.isoMode;
  renderPass.camera = s.renderCam;
  crit = null;
}
function critSwitchCam() {
  deps.camera = perspCam;
  controls.object = perspCam;
  renderPass.camera = perspCam;
  controls.enabled = false;
  const c = critCfg;
  perspCam.fov = c.fov;
  perspCam.updateProjectionMatrix();
}
function critCallPhase(phase, p) {
  if (crit && crit.onPhase) crit.onPhase(phase, p);
}
/* События стадий в порядке: для каждой стадии с start<=t — (stage, 0),
   для каждой завершённой (end<=t) — (stage, 1) ровно один раз. */
const CRIT_STAGES = ['enter', 'flight', 'impact', 'return'];
function critEmitStageEvents(t) {
  const shot = crit;
  if (!shot) return;
  for (const s of CRIT_STAGES) {
    if (t >= critPhaseSpan(s).start && !shot.stageStartDone[s]) {
      shot.stageStartDone[s] = true;
      critCallPhase(s, 0);
      if (crit !== shot) return;
    }
    if (t >= critPhaseSpan(s).end && !shot.stageEndDone[s]) {
      shot.stageEndDone[s] = true;
      critCallPhase(s, 1);
      if (crit !== shot) return;
    }
  }
}
function critFinish() {
  const shot = crit;
  if (!shot || shot.finished) return;
  shot.finished = true;
  const onFinish = shot.onFinish;
  critEmitStageEvents(critPhaseSpan('return').end);
  if (crit !== shot) return;
  critRestore();
  if (typeof onFinish === 'function') onFinish();
}

function startCritShot(opts) {
  if (crit) return false;
  const o = (opts && typeof opts === 'object') ? opts : null;
  if (!o || !isVec3(o.from) || !isVec3(o.to)) return false;
  const saved = critSave();
  crit = {
    saved,
    from: o.from.clone(),
    to: o.to.clone(),
    wasBattle: !!deps.battle,
    onPhase: typeof o.onPhase === 'function' ? o.onPhase : null,
    onFinish: typeof o.onFinish === 'function' ? o.onFinish : null,
    elapsed: 0,
    frame: 0,
    finished: false,
    stageStartDone: {},
    stageEndDone: {}
  };
  clampToRoom(crit.from);
  clampToRoom(crit.to);
  critFrom.copy(crit.from);
  critTo.copy(crit.to);
  crit.origTarget = saved.target;
  crit.origPos = saved.cam === perspCam ? saved.perspPos : saved.isoPos;
  critEnterPos.copy(critPoseAround(crit.from));
  critFlightPos.copy(critPoseAround(crit.to));
  clampToRoom(critEnterPos);
  clampToRoom(critFlightPos);
  critSwitchCam();
  return true;
}
function skipCritShot() {
  if (!crit || crit.finished) return;
  critFinish();
}
function cancelCritShot() {
  if (!crit) return;
  critRestore();
}
function isCritShotActive() {
  return crit !== null;
}

/* Применить позу: камера (perspective-камера в активной стадии) ставится в
   pos, смотрит в target; controls.target и deps.focus переводятся на
   target.

   Позиция на каждом кадре: enter — от исходной к позе вокруг from;
   flight — от позы вокруг from к позе вокруг to; impact — ударная поза
   вокруг to с короткой тряской; return — от позы вокруг to к исходной. */
function critApplyFrame(target, pos) {
  critTgt.copy(target);
  critPos.copy(pos);
  const cam = deps.camera;
  cam.position.copy(critPos);
  /* Камера применяется напрямую (lookAt), без controls.update():
   controls отключены, и update() мог бы модифицировать позу. */
  cam.lookAt(critTgt);
  controls.target.copy(critTgt);
  deps.focus.copy(critTgt);
  cam.updateMatrixWorld();
}
function updateCrit(dt) {
  if (!crit) return;
  crit.elapsed += dt * 1000;
  crit.frame = (crit.frame || 0) + 1;
  const t = crit.elapsed;
  if (t >= critPhaseSpan('return').end) { critFinish(); return; }
  /* События стадий в порядке (start → 0, end → 1 ровно один раз),
     включая фазы, пропущенные большим dt. */
  const shot = crit;
  critEmitStageEvents(t);
  if (crit !== shot) return;
  const ph = critPhaseAt(t);
  const prog = critPhaseProgress(t, ph);
  if (prog > 0 && prog < 1) critCallPhase(ph, prog);
  if (crit !== shot) return;
  let target, pos;
  if (ph === 'enter') {
    target = critTgt.copy(crit.origTarget).lerp(crit.from, ease(prog));
    pos = critPos.copy(crit.origPos).lerp(critEnterPos, ease(prog));
  } else if (ph === 'flight') {
    target = critTgt.copy(crit.from).lerp(crit.to, ease(prog));
    pos = critPos.copy(critEnterPos).lerp(critFlightPos, ease(prog));
  } else if (ph === 'impact') {
    target = critTgt.copy(crit.to);
    pos = critPos.copy(critFlightPos);
    critShakeOffset(crit.frame);
    pos.add(critShake);
  } else {
    target = critTgt.copy(crit.to).lerp(crit.origTarget, ease(prog));
    pos = critPos.copy(critFlightPos).lerp(crit.origPos, ease(prog));
  }
  clampToRoom(pos);
  critApplyFrame(target, pos);
}
function updateCamera(dt) {
  // Free camera and other modes skip frameArrivalTalk entirely; release the
  // panel observer when they take ownership, even when an early return follows.
  if (talkSheet && (!deps.camBound || !deps.player.ready || !inFramedTalkRoom()
      || !State.dialogue || dragging || !(deps.camera.isOrthographicCamera||deps.camera.isPerspectiveCamera))) releaseArrivalTalkFrame();
  World.deckReflection?.field?.airflow?.update(
    !!deps.gfx.air && params.dust!==false && !deps.battle, gradeU.time.value, gradeU.resolution.value.y);
  if (crit && ((crit.wasBattle && !deps.battle) || deps.photoMode || UI.isModal())) critRestore();
  if (crit) { updateCrit(dt); return; }
  if (lastNav !== World.nav) {
    lastNav = World.nav;
    cancelZoom();
    interruptOrbit();
    returning = false;
    panVelocity.setScalar(0);
    prediction.setScalar(0);
    accent.setScalar(0);
    baseScale = scaleNow();
    autoTilt = Math.abs(baseScale - CM.aimZoom) < 1e-4 || !deps.isoMode && baseScale > CM.minZoom && baseScale < CM.maxZoom
      ? tiltAt(baseScale) : null;
    previousHero.copy(deps.player.root.position);
  }
  /* цель могла сдвинуть сама мышь или сборка комнаты (aimCamera в
     src/world/index.js пишет в controls.target) — focus забирает это движение
     и дальше остаётся единственной точкой интереса. autoRotate не включается
     ни в одном режиме: камера сама не вращается. */
  deps.focus.copy(controls.target);
  if (!deps.camBound || !inTerminal() || deps.currentSpeed || deps.nearestTag) accent.setScalar(0);
  if (!deps.camBound || !inTerminal() || deps.nearestTag) prediction.setScalar(0);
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
  const talk=inFramedTalkRoom()&&State.dialogue?arrivalDialogueSpeaker(State.dialogue,DIALOGUES,World.interactives,State.player.location,{cameraMedbay:true}):null;
  const activeArrivalTalk=!!State.dialogue&&(inTerminal()||!!talk?.framed);
  // Dialogue owns focus/cutaway; never fall back to the object clicked to open it.
  const interaction=activeArrivalTalk?(talk?.actor||null):(!deps.battle&&deps.nearestTag&&World.interactives[deps.nearestTag]);
  if (!deps.photoMode && deps.player.ready) {
    /* привязка к герою (camBound): focus стремится к герою с задержкой
       (1 − e^(−followLerp·dt)); герой стоит — focus уже на нём и не двигается.
       Отвязан — герой focus не тянет вовсе: камера стоит там, куда её увели WASD,
       мышью или F1. Фоторежим — свободная камера, hero её не тянет никогда;
       до загрузки героя цели ещё нет и камера стоит там, куда её поставила
       комната (aimCamera). */
    if (deps.camBound) {
      deps._v.copy(deps.player.root.position); deps._v.y += CM.followHeight;
      const stagedTalk=frameArrivalTalk(deps._v,talk);
      if (stagedTalk) {
        prediction.setScalar(0);
      } else if (interaction&&!activeArrivalTalk) {
        framePassage(deps._v, interaction);
      } else if (!deps.battle && dt > 0) {
        velocity.setScalar(0);
        if (deps.currentSpeed > 0) {
          velocity.subVectors(deps.player.root.position, previousHero);
          velocity.y = 0;
          velocity.multiplyScalar(1 / dt).clampLength(0, deps.currentSpeed);
        }
        if (inTerminal()) {
          prediction.lerp(velocity, 1 - Math.exp(-CM.predictionResponse * dt));
          deps._v.addScaledVector(prediction, CM.lookAheadSeconds).add(accent);
        } else deps._v.addScaledVector(velocity, CM.lookAheadSeconds);
      }
      const target = deps.battle && actors.length ? frameBattle() : deps._v;
      if (returning) {
        elapsed = Math.min(1, elapsed + dt / CM.returnSeconds);
        deps.focus.lerpVectors(returnStart, target, ease(elapsed));
        returning = elapsed < 1;
      } else {
        deps.focus.lerp(target, 1 - Math.exp(-CM.followLerp * (stagedTalk?1.75:1) * dt));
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
    setRenderEffects, get renderEffects() { return effects.state; },
    get counterStudy() { return { light:counter.light, fixtures:counter.counts, gi:!!counter.probes,
      materials:counter.materials, ssaa:resolvePass.enabled, size:[sceneTarget.width,sceneTarget.height] }; },
    controls, composer, bloomPass, fxaaPass, outputPass, gradeU, applyPostfx, onResize, warmStartShaders,
    setIso, panCamera, syncCameraToFocus, orbitTo, clampTilt, rotateAzimuth,
    applyAzimuth, zoomByWheel, tacticalView, roomRect, clampToRoom, updateCamera,
    returnToHero, interruptOrbit, cancelZoom,
    startCritShot, skipCritShot, cancelCritShot, isCritShotActive
  };
}

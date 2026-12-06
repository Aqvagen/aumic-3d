/* ══════════════════════════════════════════════════════════════════════════
   src/engine.js · ЛОР-РЕДАКЦИЯ · часть 2/3
   Рендер, камеры, ввод, движение по графу помещений, двери с допуском,
   взаимодействия по данным PROPS, мост в кодекс.
   ══════════════════════════════════════════════════════════════════════════ */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

import { CONFIG, CHARACTERS, PROPS, LOCATIONS, SECTORS, HEROES, ITEMS } from './data.js';
import Core, { Bus, State, Store, Game, Dialogue, Combat, Quests, Items, Progress, Save, log, toast, sfx } from './core.js';
import { World, initWorld, createPlayer } from './world.js';
/* единственный слой интерфейса (меню, кодекс, HUD, окна, пауза, настройки) */
import { Codex, Facts, UI, Bridge } from './ui2/index.js';

window.__ECHO_BOOT__ = true;
const clamp = THREE.MathUtils.clamp;
const M = CONFIG.movement;

const params = { ...CONFIG.defaults };
try { const s = JSON.parse(Store.get(CONFIG.settingsKey) || 'null'); if (s?.params) Object.assign(params, s.params); } catch (e) {}
let gfx = CONFIG.graphics[params.profile] || CONFIG.graphics.opt;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => Store.set(CONFIG.settingsKey, JSON.stringify({ params, collapsed: document.body.classList.contains('set-hidden') })), 300); };

const mount = document.getElementById('stage');
let renderer;
const GRAB = (() => { try { return new URLSearchParams(location.search).has('grab'); } catch (e) { return false; } })();
try { renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: GRAB }); }
catch (e) { document.getElementById('bootMsg').textContent = 'WebGL недоступен.'; document.getElementById('bootMsg').classList.add('err'); throw e; }
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.32;
mount.appendChild(renderer.domElement);
renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070a0e);
scene.fog = new THREE.FogExp2(0x120a24, params.fog);
const perspCam = new THREE.PerspectiveCamera(params.fov, innerWidth / innerHeight, .1, 700);
const isoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 700);
let camera = perspCam, isoMode = false;
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), .04).texture; pmrem.dispose();

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = .07; controls.enablePan = false;
controls.rotateSpeed = .5; controls.zoomSpeed = .9;
controls.minDistance = 4; controls.maxDistance = 26; controls.minZoom = .45; controls.maxZoom = 3.2;
controls.maxPolarAngle = 1.45; controls.minPolarAngle = .2; controls.autoRotateSpeed = .4;

const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera); composer.addPass(renderPass);
const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), params.bloom, .5, .82); composer.addPass(bloomPass);
composer.addPass(new OutputPass());
const fxaaPass = new ShaderPass(FXAAShader); composer.addPass(fxaaPass);

function onResize() {
  const a = innerWidth / innerHeight;
  perspCam.aspect = a; perspCam.updateProjectionMatrix();
  /* изометрия: высота кадра — M.isoHeight метров (данные), ширина следует за пропорцией окна */
  const h = M.isoHeight; isoCam.left = -h * a / 2; isoCam.right = h * a / 2; isoCam.top = h / 2; isoCam.bottom = -h / 2; isoCam.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  const pr = renderer.getPixelRatio();
  if (bloomPass.enabled) bloomPass.setSize(innerWidth * pr * gfx.bloom, innerHeight * pr * gfx.bloom);
  fxaaPass.material.uniforms.resolution.value.set(1 / (innerWidth * pr), 1 / (innerHeight * pr));
}
addEventListener('resize', onResize);

initWorld(scene, renderer);
const player = createPlayer({
  onProgress: p => UI.bootProgress(p),
  onReady: fb => {
    UI.bootDone(fb ? 'Резервный скафандр · процедурная анимация' : 'Астронавт загружен · GrailOS активна');
    if (fb) toast('FBX не найден — проверьте ./assets/. Резервный скафандр активен', 'warn');
  }
});
scene.add(player.root);

let currentSpeed = 0, moveState = 'idle', facing = 0, stepAcc = 0;
let path = [], pending = null, moveTarget = null, sprinting = false, mobileSprint = false;
let nearestTag = null, photoMode = false, worldFrozen = false, introT = 99;
/* подсветка объекта, с которым можно взаимодействовать */
const focusRing = new THREE.Mesh(
  new THREE.RingGeometry(.5, .68, 40),
  new THREE.MeshBasicMaterial({ color: 0xffb457, transparent: true, opacity: .85, side: THREE.DoubleSide, depthWrite: false })
);
focusRing.rotation.x = -Math.PI / 2; focusRing.visible = false; scene.add(focusRing);
function updateFocusRing() {
  const o = nearestTag && World.interactives[nearestTag];
  if (!o) { focusRing.visible = false; return; }
  focusRing.position.set(o.position.x, .04, o.position.z);
  focusRing.visible = true;
  focusRing.material.opacity = .55 + Math.sin(performance.now() * .006) * .28;
}
let nightTarget = false, alarmT = 0, sirenAcc = 0, sirenHi = false, lastInput = performance.now();
let energyAcc = 0, lastLocation = null, deniedDoor = null;
const cooldowns = {};
const keys = new Set(); const key = c => keys.has(c);
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _dir = new THREE.Vector3(), _v = new THREE.Vector3(), _prev = new THREE.Vector3();
const shortest = a => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;

/* ── звук ── */
const Audio = {
  ctx: null, master: null, ready: false, enabled: true, noise: null,
  init() {
    if (this.ready) return;
    try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); } catch (e) { return; }
    const c = this.ctx; this.master = c.createGain(); this.master.gain.value = this.enabled ? .5 * params.vol : 0; this.master.connect(c.destination);
    const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = nb;
    const amb = c.createGain(); amb.gain.value = .05; amb.connect(this.master);
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 210; lp.connect(amb);
    for (const f of [50, 56.5]) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.value = .5; o.connect(g); g.connect(lp); o.start(); }
    const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = .6;
    const ng = c.createGain(); ng.gain.value = .013; ns.connect(bp); bp.connect(ng); ng.connect(this.master); ns.start();
    this.ready = true;
  },
  toggle() { this.enabled = !this.enabled; if (this.enabled) { this.init(); this.ctx?.resume(); }
    if (this.master) this.master.gain.linearRampToValueAtTime(this.enabled ? .5 * params.vol : 0, this.ctx.currentTime + .15); return this.enabled; },
  volume(v) { if (this.master && this.enabled) this.master.gain.linearRampToValueAtTime(.5 * v, this.ctx.currentTime + .1); },
  burst(f, dur, gain, type = 'bandpass') { if (!this.ready || !this.enabled) return; const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
    const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
    s.connect(fl); fl.connect(g); g.connect(this.master); s.start(); s.stop(c.currentTime + dur + .02); },
  tone(f, dur, gain, type = 'sine', delay = 0) { if (!this.ready || !this.enabled) return; const c = this.ctx, t = c.currentTime + delay;
    const o = c.createOscillator(); o.type = type; o.frequency.value = f;
    const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + .02); },
  play(n) { switch (n) {
    case 'step': this.burst(330, .09, .18); break;
    case 'beep': this.tone(920, .06, .08); break;
    case 'blip': this.tone(1500, .025, .04, 'square'); break;
    case 'chord': this.tone(523.25, .5, .09); this.tone(783.99, .6, .08, 'sine', .09); break;
    case 'arpeggio': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, .4, .08, 'sine', i * .11)); break;
    case 'whoosh': this.burst(600, .6, .16, 'lowpass'); break;
    case 'shutter': this.burst(2400, .06, .18, 'highpass'); break;
    case 'hit': this.burst(180, .12, .22, 'lowpass'); this.tone(110, .1, .1, 'square'); break;
    case 'siren': this.tone(660, .4, .07, 'square'); break;
    case 'charge': this.tone(220, .5, .08, 'sawtooth'); this.tone(880, .5, .06, 'sine', .2); break;
    case 'deny': this.tone(180, .18, .1, 'square'); break;
    default: this.tone(880, .05, .06);
  } }
};
Bus.on('sfx', n => Audio.play(n));
let unlocked = false;
const unlock = () => { if (unlocked) return; unlocked = true; if (Audio.enabled) { Audio.init(); Audio.ctx?.resume(); } };
addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
document.addEventListener('visibilitychange', () => { if (!Audio.ctx) return; document.hidden ? Audio.ctx.suspend() : Audio.enabled && Audio.ctx.resume(); });

/* ── графика ── */
let shadowsWereOn = true;
function applyProfile() {
  gfx = CONFIG.graphics[params.profile] || CONFIG.graphics.opt;
  const pr = Math.min(devicePixelRatio || 1, gfx.pr);
  renderer.setPixelRatio(pr); composer.setPixelRatio(pr);
  const on = World.applyProfile(gfx, params);
  renderer.shadowMap.enabled = on;
  if (on !== shadowsWereOn) { shadowsWereOn = on; scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); }); }
  renderer.shadowMap.needsUpdate = true;
  bloomPass.enabled = gfx.bloom > 0; fxaaPass.enabled = gfx.fxaa !== false;
  onResize();
}
function setIso(on) {
  isoMode = on; params.iso = on;
  if (on) {
    isoCam.position.copy(controls.target).add(new THREE.Vector3(11, 9, 11));
    isoCam.zoom = 2.15; isoCam.updateProjectionMatrix();
    camera = isoCam; controls.object = isoCam;
    /* как в DOS2: изометрия по проекции, но камеру можно крутить и приближать */
    controls.enableRotate = true; controls.enableZoom = true; controls.enablePan = true;
    controls.minZoom = 1.2; controls.maxZoom = 3.6;
    controls.minPolarAngle = .72; controls.maxPolarAngle = 1.25;
  } else {
    camera = perspCam; controls.object = perspCam;
    controls.enableRotate = true; controls.enableZoom = true; controls.enablePan = true;
  }
  renderPass.camera = camera; controls.update(); onResize(); persist();
}
function updateCamera(dt) {
  if (!photoMode) {
    _v.copy(player.root.position); _v.y += 1.2;
    _v.sub(controls.target).multiplyScalar(1 - Math.exp(-6 * dt));
    controls.target.add(_v); camera.position.add(_v);
    if (introT < 2.2 && camera.isPerspectiveCamera) { introT += dt;
      _v.copy(player.root.position).add(new THREE.Vector3(6, 4.2, 8)); camera.position.lerp(_v, 1 - Math.exp(-2.2 * dt)); }
  }
  controls.autoRotate = params.drift && !isoMode && !photoMode && (performance.now() - lastInput > 6000) && !UI.isBlocked();
  if (camera.isPerspectiveCamera) {
    const target = params.fov + (sprinting && currentSpeed > 3 ? 5 : 0);
    if (Math.abs(camera.fov - target) > .05) { camera.fov += (target - camera.fov) * Math.min(1, dt * 5); camera.updateProjectionMatrix(); }
  }
  controls.update();
}

/* ── взаимодействия ── */
function stopMoving() { path = []; moveTarget = null; pending = null; World.hideMarker(); moveState = 'idle'; player.setLocomotion('idle'); }
function faceObject(o) { facing = Math.atan2(o.position.x - player.root.position.x, o.position.z - player.root.position.z); player.root.rotation.y = facing; }
function grantAccess(level) {
  if (level > (State.player.access || 1)) {
    State.player.access = level; Core.touch(); Codex.refresh();
    log('OK', 'MaskLink: уровень допуска повышен до ' + level);
    toast('Допуск повышен: уровень ' + level, 'ok'); Audio.play('arpeggio');
  }
}
function interact(tag) {
  if (tag.startsWith('door:')) {
    const d = World.doors[tag.slice(5)]; if (!d) return;
    if ((d.access || 1) > (State.player.access || 1)) { toast('Дверь заперта: нужен допуск ' + d.access, 'warn'); Audio.play('deny'); return; }
    World.setDoor(d.id, d.target < .5); Audio.play('whoosh'); return;
  }
  const chr = Object.values(CHARACTERS).find(c => c.tag === tag);
  const obj = World.interactives[tag]; if (!obj) return;
  faceObject(obj); stopMoving();
  if (chr) {
    if (chr.enemy) { Combat.start(chr.enemy); return; }
    player.gesture('nod'); Dialogue.start(chr.dialogue);
    if (chr.codex) State.flags['found:' + chr.codex] = true;
    Game.notify('dialogue:' + tag); Codex.refresh(); return;
  }
  const p = PROPS[tag]; if (!p) return;
  if ((p.access || 1) > (State.player.access || 1)) { toast('Требуется допуск уровня ' + p.access, 'warn'); Audio.play('deny'); return; }
  if (p.dialogue) { player.gesture('nod'); Dialogue.start(p.dialogue); }
  if (p.terminal) { UI.openTerminal('paneCodex'); return; }
  if (p.codex) { State.flags['found:' + p.codex] = true; Codex.refresh(); Game.notify('codex:' + p.codex); UI.openCodex?.(p.codex); }
  if (p.item) {
    if (p.once && Items.count(p.item) > 0) { toast('Уже получено: ' + (ITEMS[p.item]?.name || p.item)); return; }
    if (p.cooldown && cooldowns[tag] > 0) { toast('Подождите несколько секунд'); return; }
    if (p.cooldown) cooldowns[tag] = p.cooldown;
    Items.add(p.item, 1); Codex.linkItem(p.item);
    toast('Получено: ' + (ITEMS[p.item]?.name || p.item), 'ok'); Audio.play('chord');
    if (ITEMS[p.item]?.use?.access) grantAccess(ITEMS[p.item].use.access);
    World.confetti(obj.position, SECTORS[LOCATIONS[p.location].sector].color);
  }
  if (p.event) { Game.notify(p.event); Facts.set('f_' + p.event.split(':')[0], true); }
  if (tag === 'med_pod') { Progress.hp(40); Progress.energy(100); Audio.play('charge'); toast('Восстановление завершено', 'ok'); }
  if (tag === 'water_valve') { World.propState('water_valve', true); toast('Приоритет клапана изменён', 'ok'); }
  Save.auto();
}
/* ── видимость объекта: отрезок игрок→объект не пересекает стены (P5-05) ── */
let wallRects = null;
function segmentHitsWall(x0, z0, x1, z1) {
  if (!wallRects) wallRects = World.colliders.filter(c => c.type === 'wall');
  const dx = x1 - x0, dz = z1 - z0;
  for (const w of wallRects) {
    let t0 = 0, t1 = 1;
    if (Math.abs(dx) < 1e-6) { if (x0 < w.x0 || x0 > w.x1) continue; }
    else {
      const a = (w.x0 - x0) / dx, b = (w.x1 - x0) / dx;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
    }
    if (Math.abs(dz) < 1e-6) { if (z0 < w.z0 || z0 > w.z1) continue; }
    else {
      const a = (w.z0 - z0) / dz, b = (w.z1 - z0) / dz;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
      if (t0 > t1) continue;
    }
    if (t1 > 1e-4 && t0 < 1 - 1e-4 && t1 - t0 > 1e-4) return true;
  }
  return false;
}
function computeNearest() {
  nearestTag = null;
  if (UI.isBlocked() || !player.ready) return;
  let best = M.interactRadius;
  const px = player.root.position.x, pz = player.root.position.z;
  for (const tag in World.interactives) {
    const o = World.interactives[tag];
    const d = Math.hypot(px - o.position.x, pz - o.position.z);
    if (d >= best) continue;
    if (segmentHitsWall(px, pz, o.position.x, o.position.z)) continue;
    best = d; nearestTag = tag;
  }
}
function routeTo(target) {
  const nav = World.nav;
  nav.resolve(target, target, State.player.access || 1);
  path = nav.route(player.root.position, target);
  moveTarget = path[path.length - 1];
  World.setMarker(moveTarget); World.spawnRipple(moveTarget); Audio.play('beep');
}
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function handleTap(cx, cy) {
  if (!player.ready || photoMode || UI.isBlocked()) return;
  lastInput = performance.now();
  ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(World.interactiveRoots, true);
  if (hits.length) {
    let o = hits[0].object, tag = null;
    while (o) { if (o.userData.tag) { tag = o.userData.tag; break; } o = o.parent; }
    if (tag) {
      const obj = World.interactives[tag];
      const dir = new THREE.Vector3(player.root.position.x - obj.position.x, 0, player.root.position.z - obj.position.z);
      if (dir.lengthSq() < .01) dir.set(0, 0, 1);
      dir.normalize();
      pending = tag; routeTo(obj.position.clone().addScaledVector(dir, PROPS[tag]?.approach || 1.9)); return;
    }
  }
  const fh = ray.intersectObjects(World.floors);
  if (fh.length) { pending = null; routeTo(fh[0].point.clone()); }
}

/* ── движение ── */
const joy = { active: false, id: null, x: 0, y: 0 };
function updateMovement(dt) {
  if (!player.ready) return;
  const blocked = UI.isBlocked();
  let want = 0, st = 'idle';
  sprinting = (key('ShiftLeft') || key('ShiftRight') || mobileSprint) && State.player.energy > 5;
  let ix = (key('KeyD') || key('ArrowRight') ? 1 : 0) - (key('KeyA') || key('ArrowLeft') ? 1 : 0);
  let iz = (key('KeyW') || key('ArrowUp') ? 1 : 0) - (key('KeyS') || key('ArrowDown') ? 1 : 0);
  let mag = 1;
  if (joy.active && (Math.abs(joy.x) > .15 || Math.abs(joy.y) > .15)) { ix = joy.x; iz = -joy.y; mag = Math.min(1, Math.hypot(ix, iz)); }
  if (!blocked && (ix || iz)) {
    if (path.length) { path = []; moveTarget = null; pending = null; World.hideMarker(); }
    _f.copy(controls.target).sub(camera.position); _f.y = 0; _f.normalize();
    _r.set(-_f.z, 0, _f.x);
    _dir.copy(_f).multiplyScalar(iz).addScaledVector(_r, ix);
    if (_dir.lengthSq() > 1) _dir.normalize();
    st = 'run'; want = params.run * (sprinting ? M.sprintMul : 1) * mag; lastInput = performance.now();
  } else if (!blocked && path.length) {
    const wp = path[0];
    _dir.set(wp.x - player.root.position.x, 0, wp.z - player.root.position.z);
    const d = _dir.length();
    if (d < (path.length === 1 ? M.arriveDist : M.waypointDist)) {
      path.shift();
      if (!path.length) { World.hideMarker(); if (pending) { const t = pending; pending = null; interact(t); } }
    } else { _dir.normalize(); st = 'run'; want = params.run * (sprinting ? M.sprintMul : 1); }
  }
  currentSpeed += (want - currentSpeed) * Math.min(1, dt * M.accel);
  if (want === 0 && currentSpeed < .03) currentSpeed = 0;
  if (currentSpeed > .02) {
    _prev.copy(player.root.position);
    player.root.position.addScaledVector(_dir, currentSpeed * dt);
    World.nav.resolve(_prev, player.root.position, State.player.access || 1);
    facing += shortest(Math.atan2(_dir.x, _dir.z) - facing) * Math.min(1, dt * M.turnRate);
    player.root.rotation.y = facing;
    stepAcc += currentSpeed * dt;
    if (stepAcc > M.stepDistance) { stepAcc = 0; Audio.play('step'); }
    State.player.energy = clamp(State.player.energy - currentSpeed * dt * (sprinting ? M.sprintDrain : M.energyDrain), 0, State.player.energyMax);
  } else if (moveState === 'idle') State.player.energy = clamp(State.player.energy + dt * M.energyRegen, 0, State.player.energyMax);
  if (st !== moveState) { moveState = st; player.setLocomotion(st); }

  /* датчики дверей + определение зоны */
  for (const d of World.doorList) {
    const dist = Math.hypot(player.root.position.x - d.x, player.root.position.z - d.z);
    if (dist < 3.4) {
      if ((d.access || 1) <= (State.player.access || 1)) { if (d.target < .5) { World.setDoor(d.id, true); Audio.play('whoosh'); Game.notify('door:open'); } }
      else if (dist < 2.2 && deniedDoor !== d.id) { deniedDoor = d.id; toast(d.name + ': нужен допуск ' + d.access, 'warn'); Audio.play('deny'); }
    } else if (deniedDoor === d.id) deniedDoor = null;
  }
  const loc = World.nav.locationAt(player.root.position.x, player.root.position.z);
  if (loc && loc !== lastLocation) { lastLocation = loc; Codex.enterLocation(loc); Game.notify('loc:' + loc); }
  State.player.pos.x = player.root.position.x; State.player.pos.z = player.root.position.z;
  State.player.facing = facing;
  energyAcc += dt; if (energyAcc > .25) { energyAcc = 0; Core.touch(); }
}

/* ── ввод ── */
const combatKeys = { Digit1: 'attack', Digit2: 'defend', Digit3: 'parry', Digit4: 'ranged', Digit5: 'heal' };
addEventListener('keydown', e => {
  if (e.target.closest('input,select,textarea')) return;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) e.preventDefault();
  keys.add(e.code); lastInput = performance.now();
  if (Combat.active) { if (combatKeys[e.code]) UI.combatAction(combatKeys[e.code]); else if (e.code === 'Escape') UI.combatFlee(); return; }
  if (Dialogue.active && /^Digit[1-9]$/.test(e.code)) { UI.dialogueChoice(+e.code.slice(5) - 1); return; }
  switch (e.code) {
    case 'Escape': UI.escape(); break;
    case 'KeyC': if (!UI.isModal()) UI.openCodex?.(); break;
    case 'KeyF': if (!UI.isModal()) api.setPhoto(!photoMode); break;
    case 'KeyI': if (!UI.isModal()) UI.toggleInventory(); break;
    case 'KeyJ': if (!UI.isModal()) UI.toggleJournal(); break;
    case 'KeyV': if (!UI.isModal()) { setIso(!isoMode); UI.syncParams(); } break;
    case 'KeyE': if (!UI.isBlocked() && nearestTag) interact(nearestTag); break;
    case 'Digit1': player.gesture('wave'); break;
    case 'Digit2': player.gesture('nod'); break;
    case 'Digit3': player.gesture('shake'); break;
  }
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let downInfo = null;
controls.addEventListener('start', () => { lastInput = performance.now(); });
renderer.domElement.addEventListener('pointerdown', e => { if (!e.isPrimary) { downInfo = null; return; } downInfo = { x: e.clientX, y: e.clientY, t: performance.now() }; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downInfo || !e.isPrimary) return;
  const dx = e.clientX - downInfo.x, dy = e.clientY - downInfo.y, dt = performance.now() - downInfo.t; downInfo = null;
  if (dx * dx + dy * dy < 49 && dt < 500) handleTap(e.clientX, e.clientY);
});
const joyEl = document.getElementById('joy'), knob = document.getElementById('joyKnob');
function joyMove(e) { const r = joyEl.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const d = Math.hypot(dx, dy), max = 40; if (d > max) { dx *= max / d; dy *= max / d; }
  joy.x = dx / max; joy.y = dy / max; knob.style.transform = `translate(${dx}px,${dy}px)`; }
joyEl.addEventListener('pointerdown', e => { joy.active = true; joy.id = e.pointerId; joyEl.setPointerCapture(e.pointerId); joyMove(e); });
joyEl.addEventListener('pointermove', e => { if (joy.active && e.pointerId === joy.id) joyMove(e); });
const joyEnd = e => { if (e.pointerId !== joy.id) return; joy.active = false; joy.x = joy.y = 0; knob.style.transform = ''; };
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);

/* ── события ядра ── */
Bus.on('loaded', () => {
  player.root.position.set(State.player.pos.x, 0, State.player.pos.z);
  facing = State.player.facing || 0; player.root.rotation.y = facing;
  nightTarget = !!State.world?.night; lastLocation = null; stopMoving(); Codex.refresh();
});
Bus.on('combat:end', ({ result }) => { if (result === 'lose') { player.root.position.set(State.player.pos.x, 0, State.player.pos.z); stopMoving(); } });
Bus.on('items', inv => { if (inv.keycard2) grantAccess(2); if (inv.keycard3) grantAccess(3); });

/* ── API для UI ── */
const api = {
  params, CONFIG, World, Core, Codex, LOCATIONS, SECTORS, HEROES, PROPS,
  get player() { return player; }, get camera() { return camera; }, get photo() { return photoMode; },
  controls, renderer, scene, isTouch: matchMedia('(pointer:coarse)').matches,
  setParam(k, v) {
    params[k] = v;
    if (k === 'profile') applyProfile();
    if (k === 'vol') Audio.volume(v);
    if (k === 'hue') { World.setHue(v); document.documentElement.style.setProperty('--mira', v); }
    if (k === 'dust') World.refs.dust.visible = v;
    if (k === 'traffic') { World.refs.traffic.visible = v; World.refs.ships.forEach((s, i) => s.visible = v && i < gfx.ships); }
    if (k === 'grain') document.getElementById('fxGrain').style.display = v ? '' : 'none';
    if (k === 'map') document.getElementById('minimapWrap').style.display = v ? '' : 'none';
    if (k === 'iso') setIso(v);
    persist();
  },
  setIso,
  setPhoto(on) { photoMode = on; controls.enablePan = on;
    if (!on) { worldFrozen = false; player.root.visible = true; renderer.toneMappingExposure = 1.32; }
    UI.setPhotoUI(on); },
  photoOption(k, v) { if (k === 'freeze') worldFrozen = v; if (k === 'hide') player.root.visible = !v;
    if (k === 'exposure') renderer.toneMappingExposure = v; if (k === 'fov') { params.fov = v; UI.syncParams(); persist(); } },
  capture() { composer.render(); const a = document.createElement('a'), d = new Date(), p = n => String(n).padStart(2, '0');
    a.download = `r7_${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.png`;
    a.href = renderer.domElement.toDataURL('image/png'); a.click(); Audio.play('shutter'); toast('Снимок сохранён', 'ok'); },
  gesture: t => player.gesture(t),
  interactNearest() { if (nearestTag) interact(nearestTag); },
  toggleSprint() { mobileSprint = !mobileSprint; return mobileSprint; },
  setHero(id) { if (!HEROES[id]) return; State.player.hero = id; State.player.attrs = { ...HEROES[id].attrs }; Core.touch(); Codex.refresh(); },
  toggleDoor() { World.setAllDoors(World.doorList.some(d => d.target > .5) ? false : true); Audio.play('whoosh'); },
  setNight(on) { nightTarget = on; State.world.night = on; log('SYS', 'Освещение: ' + (on ? 'ночной цикл' : 'дневной цикл')); Core.touch(); },
  startAlarm() { if (alarmT > 0) return; alarmT = 6; sirenAcc = 0; Bus.emit('status', 'alarm'); toast('Учебная тревога', 'warn'); },
  teleportHome() { const s = CONFIG.player.spawn; player.root.position.set(s.x, 0, s.z); facing = s.facing; player.root.rotation.y = facing;
    State.player.pos.x = s.x; State.player.pos.z = s.z; State.player.facing = facing;
    if (s.location) { State.player.location = s.location; lastLocation = s.location; Codex.enterLocation(s.location); }
    stopMoving(); },
  audioToggle() { return Audio.toggle(); },
  get audioOn() { return Audio.enabled; },
  exportSave() { const b = new Blob([Save.exportJSON()], { type: 'application/json' }); const a = document.createElement('a');
    a.download = 'r7_save.json'; a.href = URL.createObjectURL(b); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('Сохранение выгружено', 'ok'); }
};
Bridge.api = api;


/* ── снятие кадра в dataURL (для проверки сцены вне браузера) ─────────── */
function grabFrame() {
  try {
    renderer.render(scene, camera);
    const url = renderer.domElement.toDataURL('image/png');
    let out = document.getElementById('grabOut');
    if (!out) { out = document.createElement('div'); out.id = 'grabOut'; out.style.display = 'none'; document.body.appendChild(out); }
    out.textContent = url;
    document.title = 'grab:' + url.length;
  } catch (e) { document.title = 'grab-error:' + (e && e.message); }
}
/* ── цикл ── */
let T = 0, lastFrame = 0, frameNo = 0, fpsAcc = 0, fpsFrames = 0, fps = 0, nearAcc = 0;
const DEBUG_FRAMES = (() => { try { const n = new URLSearchParams(location.search).get('frames'); return n ? Math.max(1, parseInt(n, 10)) : 0; } catch (e) { return 0; } })();
let __dbgFrames = 0;

function loop(now = performance.now()) {
  if (GRAB && frameNo === 12) grabFrame();
  if (DEBUG_FRAMES && ++__dbgFrames >= DEBUG_FRAMES) { window.__ECHO_FRAMES_DONE__ = true; return; }
  requestAnimationFrame(loop);
  if (params.fps > 0 && now - lastFrame < 1000 / params.fps) return;
  const dt = Math.min((now - lastFrame) / 1000, .05); lastFrame = now; T += dt;
  fpsAcc += dt; fpsFrames++; if (fpsAcc >= .5) { fps = Math.round(fpsFrames / fpsAcc); fpsAcc = 0; fpsFrames = 0; }
  if (!worldFrozen) {
    updateMovement(dt);
    player.update(dt, { t: T, speed: currentSpeed, state: moveState, anim: params.anim });
    for (const k in cooldowns) if (cooldowns[k] > 0) cooldowns[k] -= dt;
    if (alarmT > 0) { alarmT -= dt; sirenAcc += dt;
      if (sirenAcc > .45) { sirenAcc = 0; sirenHi = !sirenHi; Audio.tone(sirenHi ? 660 : 520, .4, .07, 'square'); }
      if (alarmT <= 0) { Bus.emit('status', 'online'); toast('Тревога снята', 'ok'); } }
    const light = World.update(dt, { t: T, params, night: nightTarget, alarm: alarmT, playerPos: player.root.position,
      dialogue: Dialogue.active, speaker: Dialogue.node()?.speaker });
    bloomPass.strength = params.bloom + .3 * light.nightT + light.alarmBoost;
    scene.fog.density = params.fog * (1 + .3 * light.nightT);
  }
  updateCamera(dt);
  if (frameNo++ % gfx.every === 0) renderer.shadowMap.needsUpdate = true;
  composer.render();
  nearAcc += dt; if (nearAcc > .15) { nearAcc = 0; computeNearest(); }
  updateFocusRing();
  try {
    UI.tick(dt, { fps, speed: currentSpeed, moveState, sprinting, nearest: nearestTag, camera, controls, params, world: World, player });
  } catch (e) {
    if (!window.__uiTickErr) { window.__uiTickErr = true; console.error('[ui.tick] отключён до перезагрузки:', e); }
  }
}

/* ── старт ── */
applyProfile();
World.refs.dust.visible = params.dust;
World.refs.traffic.visible = params.traffic;
document.getElementById('fxGrain').style.display = params.grain ? '' : 'none';
document.getElementById('minimapWrap').style.display = params.map ? '' : 'none';
if (matchMedia('(pointer:coarse)').matches) document.body.classList.add('touch');
Codex.init();
UI.init(api);
  /* отладка: ?open=term|codex|inv|journal|combat|dialogue — открыть экран после загрузки */
  try {
    const devOpen = new URLSearchParams(location.search).get('open');
    const devRoom = new URLSearchParams(location.search).get('room');
    if (devRoom && LOCATIONS[devRoom]) setTimeout(() => {
      const loc = LOCATIONS[devRoom];
      player.root.position.set(loc.rect.x, 0, loc.rect.z);
      State.player.pos.x = loc.rect.x; State.player.pos.z = loc.rect.z;
      controls.target.set(loc.rect.x, 1.2, loc.rect.z);
      camera.position.set(loc.rect.x + 11, 9, loc.rect.z + 11);
      lastLocation = null;
    }, 3000);
    if (GRAB) setTimeout(() => grabFrame(), 4200);
    if (new URLSearchParams(location.search).get('play')) setTimeout(() => UI.startNew(), 1200);
    if (devOpen) setTimeout(() => {
      document.getElementById('boot')?.classList.add('done');
      UI.startNew();
      if (devOpen === 'term') UI.openTerminal('paneCodex');
      else if (devOpen === 'codex') UI.openCodex();
      else if (devOpen === 'inv') UI.toggleInventory();
      else if (devOpen === 'journal') UI.toggleJournal();
      else if (devOpen === 'grow') { UI.toggleInventory(); UI.setInvTab?.('grow'); }
      else if (devOpen === 'pause') Bridge.shell?.pause();
      else if (devOpen === 'settings') Bridge.shell?.settings();
      else if (devOpen === 'dialogue') Dialogue.start('cross.hub');
      else if (devOpen === 'combat') Combat.start('security_drone');
    }, 1500);
  } catch (e) {}
if (params.iso) setIso(true);
camera.position.set(7.5, 6.5, 9);
controls.target.set(CONFIG.player.spawn.x, 1.2, CONFIG.player.spawn.z);
player.root.position.set(State.player.pos.x, 0, State.player.pos.z);
Save.load(true);
Codex.enterLocation(CONFIG.player.spawn.location);
loop();

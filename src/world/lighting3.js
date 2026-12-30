/* ══════════════════════════════════════════════════════════════════════════
   src/world/lighting3.js · свет комнаты из трёх уровней.
   Вход: сцена, комната из loadWorld() (rect, h, objects), палитра модуля,
   узел lighting3.* из assets/data/lighting.json и модуль THREE.
   Выход: { lights, dispose, exposure }; exposure применяет вызывающий —
   рендера в аргументах нет, поэтому toneMappingExposure отсюда не ставится.
   Уровни (схема принята, состав не меняется — меняются значения в данных):
     1) ambient + hemi — рассеянный свет на всю сцену, срезанная заливка:
        объём даёт свет, а не фон;
     2) key — один источник снаружи кадра, нацеленный в центр room.rect, без
        меша; его карта теней и её камера настраиваются по комнате (coverRoom),
        поэтому тени объектов ложатся на пол комнаты. Тень в комнате бросает
        только он;
     3) strips — светящиеся полосы в стенах по низу и верху (эмиссивный меш)
        и по одному слабому PointLight в центре каждой полосы (дистанция —
        длина полосы, срезанная strips.lightScale). Деталь этого же уровня —
        warm: тёплые пятна внутри комнаты (прожектор над рабочими местами,
        угловые плафоны) без меша и без теней, положение в долях room.rect;
     4) accents — свет внутри объектов: terminal — в позиции узла экрана,
        прочие акценты подключаются по имени типа объекта из комнаты. Узел
        пропса держит не больше одного акцента: второй объект того же типа,
        которому nearestProp отдал занятый узел, остаётся без своего PointLight.
   Свой свет у комнаты: необязательное поле light её записи (key — цвет,
   яркость, наклон над горизонтом и поворот; strips — цвет, яркость, on;
   ambient.intensity; hemi.intensity; warm.on и warm.scale; exposure).
   withRoomLight() накладывает его на узел модуля поверх: чего в блоке нет,
   то берётся из модуля.
   Приборов выше стен нет: полосы подрезаются по room.h, key — источник
   снаружи кадра и геометрии не создаёт. Чисел в коде нет: цвета, яркости,
   дистанции и смещения берутся из cfg (сейчас lighting3.arrival).
   ══════════════════════════════════════════════════════════════════════════ */

import MODULES from '../../assets/data/world/modules.json' with { type: 'json' };

// Профиль относится к архитектуре, не к объектам и моделям комнаты.
// У loc_main собственные материалы, запечённый свет и точная раскладка.
export function roomVisual(room) {
  if (room?.id === 'loc_main' || room?.visual === false) return null;
  const profile = MODULES.styles[room?.module]?.visual;
  if (!profile) return null;
  const enclosed = room.visualSpace ? room.visualSpace === 'enclosed'
    : profile.enclosedRooms?.includes(room.id);
  return enclosed ? { ...profile, local: profile.enclosed } : profile;
}

/* имена узлов — контракт fabrics: seat() называет корень пропса типом,
   у терминала в textures.json объявлен узел экрана */
const SCREEN_NODE = 'screen';
const TERMINAL_TYPE = 'terminal';
const STRIP_PREFIX = 'strip:';
const KEY_TARGET_NAME = 'lighting3:key-target';
const WARM_PREFIX = 'lighting3:warm:';
const WARM_TARGET_SUFFIX = ':target';

/* ── служебное ─────────────────────────────────────────────────────────── */
function num(v, dflt) { return typeof v === 'number' && Number.isFinite(v) ? v : dflt; }

function asArray(v) { return Array.isArray(v) ? v : []; }

function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/* цвет из данных; без валидной строки — цвет Three по умолчанию (белый) */
function colorOf(THREE, value) {
  return typeof value === 'string' && value.trim() !== '' ? new THREE.Color(value) : new THREE.Color();
}

/* ── свет комнаты поверх модульного ─────────────────────────────────────── */
/* Комната может нести свой блок light (assets/data/world/<модуль>.json):
    key — { color, intensity, angle, azimuth, penumbra, shadowMargin }, strips — { color, intensity, on },
    ambient — { intensity }, hemi — { intensity }, warm — { on, scale },
    exposure. Значения накладываются на узел lighting3.<модуля> поверх: чего
    в блоке нет, то берётся из модуля.
    angle комнаты — угол над горизонтом в градусах (0 — сбоку, 90 — сверху),
    azimuth — поворот в градусах: оба задают НАПРАВЛЕНИЕ key вокруг его цели,
    а не конус прожектора. Полуугол конуса (key.angle модуля, радианы),
    penumbra и карта теней остаются модульными: угол и азимут комнаты
    пересчитывают только position key, длина луча до цели сохраняется.
    warm.on === false — тёплых пятен в комнате нет вовсе; warm.scale множит их
    яркость (0.5 — вдвое тише): своя комната без пятен или с тихими пятнами
    задаётся блоком комнаты, а не правкой узла модуля. */

function clampNum(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

/* Направление key модуля в градусах и длина луча до цели: наклон над
   горизонтом и азимут (0 — ось +z, рост к +x). Ключ без позиции — null. */
function keySlope(key) {
  const pos = asArray(key.position);
  const aim = asArray(key.target);
  const target = [num(aim[0], 0), num(aim[1], 0), num(aim[2], 0)];
  const dx = num(pos[0], 0) - target[0];
  const dy = num(pos[1], 0) - target[1];
  const dz = num(pos[2], 0) - target[2];
  const len = Math.hypot(dx, dy, dz);
  if (!(len > 0)) return null;
  return {
    len,
    target,
    angle: Math.asin(clampNum(dy / len, -1, 1)) * 180 / Math.PI,
    azimuth: Math.atan2(dx, dz) * 180 / Math.PI
  };
}

/* Позиция key по направлению комнаты: та же длина луча, та же цель. */
function keyPosition(slope, angleDeg, azimuthDeg) {
  const up = clampNum(angleDeg, 0, 90) * Math.PI / 180;
  const around = azimuthDeg * Math.PI / 180;
  const flat = Math.cos(up) * slope.len;
  return [
    slope.target[0] + Math.sin(around) * flat,
    slope.target[1] + Math.sin(up) * slope.len,
    slope.target[2] + Math.cos(around) * flat
  ];
}

/* Наложение блока комнаты на узел модуля. Возвращает новый cfg: узел модуля не
   правится, его читают и соседние комнаты того же модуля. */
function withRoomLight(cfg, roomLight) {
  if (!isObj(roomLight)) return cfg;
  const out = Object.assign({}, cfg);

  const amb = isObj(cfg.ambient) ? cfg.ambient : null;
  const ambIn = isObj(roomLight.ambient) ? roomLight.ambient : null;
  if (amb && ambIn) {
    out.ambient = { ...amb, intensity: num(ambIn.intensity, amb.intensity) };
    if (typeof ambIn.color === 'string') out.ambient.color = ambIn.color;
  }

  /* hemi — вторая половина заливки: без наложения комната не могла бы срезать
     фон, не трогая ambient, а именно вдвоём они и дают ровный свет */
  const hemi = isObj(cfg.hemi) ? cfg.hemi : null;
  const hemiIn = isObj(roomLight.hemi) ? roomLight.hemi : null;
  if (hemi && hemiIn) {
    out.hemi = { ...hemi, intensity: num(hemiIn.intensity, hemi.intensity) };
    if (typeof hemiIn.sky === 'string') out.hemi.sky = hemiIn.sky;
    if (typeof hemiIn.ground === 'string') out.hemi.ground = hemiIn.ground;
  }

  const key = isObj(cfg.key) ? cfg.key : null;
  const keyIn = { color: roomLight.color, intensity: roomLight.intensity,
    ...(isObj(roomLight.key) ? roomLight.key : {}) };
  if (key && keyIn) {
    const next = Object.assign({}, key);
    if (typeof keyIn.color === 'string' && keyIn.color.trim() !== '') next.color = keyIn.color.trim();
    if (Number.isFinite(keyIn.intensity)) next.intensity = keyIn.intensity;
    if (Number.isFinite(keyIn.penumbra)) next.penumbra = clampNum(keyIn.penumbra, 0, 1);
    if (Number.isFinite(keyIn.shadowMargin)) next.shadowMargin = Math.max(0, keyIn.shadowMargin);
    /* угол/азимут комнаты — направление: position key считается заново,
       недостающий из пары угол берётся из модульной позиции */
    const slope = keySlope(key);
    if (slope && (Number.isFinite(keyIn.angle) || Number.isFinite(keyIn.azimuth))) {
      const angleDeg = Number.isFinite(keyIn.angle) ? keyIn.angle : slope.angle;
      const azimuthDeg = Number.isFinite(keyIn.azimuth) ? keyIn.azimuth : slope.azimuth;
      next.position = keyPosition(slope, angleDeg, azimuthDeg);
      next.target = slope.target.slice();
    }
    out.key = next;
  }

  const strips = isObj(cfg.strips) ? cfg.strips : null;
  const stripsIn = isObj(roomLight.strips) ? roomLight.strips : null;
  if (strips && stripsIn) {
    if (stripsIn.on === false) out.strips = null;   /* выключены — полос в стенах нет */
    else {
      const next = Object.assign({}, strips);
      if (typeof stripsIn.color === 'string' && stripsIn.color.trim() !== '') next.color = stripsIn.color.trim();
      if (Number.isFinite(stripsIn.intensity)) next.intensity = stripsIn.intensity;
      if (typeof stripsIn.baked === 'boolean') next.baked = stripsIn.baked;
      if (Number.isFinite(stripsIn.lightScale)) next.lightScale = clampNum(stripsIn.lightScale, 0, 1);
      if (Number.isFinite(stripsIn.lowerGain)) next.lowerGain = Math.max(0, stripsIn.lowerGain);
      if (Array.isArray(stripsIn.sides)) next.sides = [...new Set(stripsIn.sides)];
      if (Number.isFinite(stripsIn.insetM)) next.insetM = Math.max(0, stripsIn.insetM);
      out.strips = next;
    }
  }

  /* тёплые пятна: комната может их выключить целиком или приглушить все сразу
     (warm.scale) — тихая комната не требует своего списка фикстур */
  const warm = isObj(cfg.warm) ? cfg.warm : null;
  const warmIn = isObj(roomLight.warm) ? roomLight.warm : null;
  if (warm && warmIn) {
    if (warmIn.on === false) out.warm = null;
    else {
      out.warm = { ...warm };
      if (Number.isFinite(warmIn.scale)) out.warm.scale = warmIn.scale;
      if (isObj(warmIn.overrides)) out.warm.fixtures = asArray(warm.fixtures).map(f =>
        ({ ...f, ...warmIn.overrides[f.id] }));
      if (Array.isArray(warmIn.additional)) {
        out.warm.fixtures = asArray(out.warm.fixtures).concat(warmIn.additional);
      }
    }
  }

  if (isObj(roomLight.accents)) {
    out.accents = { ...cfg.accents };
    for (const [type, spec] of Object.entries(roomLight.accents)) {
      out.accents[type] = isObj(spec) ? { ...out.accents[type], ...spec } : spec;
    }
  }
  if (Number.isFinite(roomLight.exposure)) out.exposure = roomLight.exposure;
  return out;
}

/* ── сторона комнаты ───────────────────────────────────────────────────── */
/* axis — вдоль какой оси идёт полоса, fixed — координата стены по нормали,
   center — центр стены по второй оси, len — длина стены */
function sideSpan(side, rect) {
  const w = num(rect.w, 0);
  const d = num(rect.d, 0);
  const cx = num(rect.x, 0);
  const cz = num(rect.z, 0);
  if (side === 'n') return { axis: 'x', fixed: cz - d / 2, center: cx, len: w };
  if (side === 's') return { axis: 'x', fixed: cz + d / 2, center: cx, len: w };
  if (side === 'w') return { axis: 'z', fixed: cx - w / 2, center: cz, len: d };
  if (side === 'e') return { axis: 'z', fixed: cx + w / 2, center: cz, len: d };
  return null;
}

/* ── уровень 1: рассеянный свет ────────────────────────────────────────── */
function addDiffuse(scene, cfg, THREE, out) {
  const amb = isObj(cfg.ambient) ? cfg.ambient : null;
  if (amb) {
    const light = new THREE.AmbientLight(colorOf(THREE, amb.color), num(amb.intensity, 0));
    light.name = 'lighting3:ambient';
    scene.add(light);
    out.lights.push(light);
    out.created.push(light);
  }

  const hemi = isObj(cfg.hemi) ? cfg.hemi : null;
  if (hemi) {
    const light = new THREE.HemisphereLight(
      colorOf(THREE, hemi.sky),
      colorOf(THREE, hemi.ground),
      num(hemi.intensity, 0));
    light.name = 'lighting3:hemi';
    scene.add(light);
    out.lights.push(light);
    out.created.push(light);
  }
}

/* ── уровень 2: key ────────────────────────────────────────────────────── */
/* Привязка key к комнате: цель — центр room.rect на полу, позиция — та же
   точка плюс смещение из узла модуля (наклон и азимут автора данных
   сохраняются). Ключ, оставленный в координатах модуля ([10,18,14] → [0,0,0]),
   на сдвинутой комнате (loc_iron_hub — x 64) светил бы мимо её пола, а камера
   теней покрывала бы пустоту: у каждой комнаты станции свой rect. Длина луча
   растягивается, если конус прожектора не накрывает диагональ комнаты с
   запасом key.shadowMargin: тогда площадь теней — вся комната. Габарита в
   данных нет — остаются координаты узла как есть. */
function keyAnchor(room, key) {
  const rect = isObj(room.rect) ? room.rect : {};
  const w = num(rect.w, 0);
  const d = num(rect.d, 0);
  const pos = asArray(key.position);
  const aim = asArray(key.target);
  const origin = { x: num(aim[0], 0), y: num(aim[1], 0), z: num(aim[2], 0) };
  if (!(w > 0) || !(d > 0)) {
    return {
      target: [origin.x, origin.y, origin.z],
      position: [num(pos[0], 0), num(pos[1], 0), num(pos[2], 0)]
    };
  }

  const target = [num(rect.x, 0), origin.y, num(rect.z, 0)];
  const offset = [
    num(pos[0], 0) - origin.x,
    num(pos[1], 0) - origin.y,
    num(pos[2], 0) - origin.z
  ];
  const len = Math.hypot(offset[0], offset[1], offset[2]);
  const angle = num(key.angle, 0);
  const halfDiag = Math.hypot(w, d) / 2 + num(key.shadowMargin, 0);
  /* прожектор: длина луча, при которой конус накрывает диагональ комнаты */
  if (len > 0 && Number.isFinite(key.angle) && angle > 0 && angle < Math.PI / 2) {
    const need = halfDiag / Math.tan(angle);
    if (need > len) {
      const k = need / len;
      offset[0] *= k; offset[1] *= k; offset[2] *= k;
    }
  }
  return {
    target: target,
    position: [target[0] + offset[0], target[1] + offset[1], target[2] + offset[2]]
  };
}
/* Камера теней покрывает комнату по её габариту (room.rect): прожектору
   ставятся near/far от источника до ближайшего и дальнего угла прямоугольника
   комнаты, направленному — ортогональная рамка во всю диагональ комнаты (оси
   такой камеры повёрнуты вместе со светом, поэтому берётся диагональ). Запас с
   обеих сторон — key.shadowMargin. Нет габарита в данных (w/d нули) — остаются
   near/far из узла key: комнате без прямоугольника покрывать нечего. */
function coverRoom(light, room, key, THREE) {
  const rect = isObj(room.rect) ? room.rect : {};
  const w = num(rect.w, 0);
  const d = num(rect.d, 0);
  const cam = light.shadow && light.shadow.camera;
  if (!cam || !(w > 0) || !(d > 0)) return;

  const margin = num(key.shadowMargin, 0);
  const h = num(room.h, 0);
  const cx = num(rect.x, 0);
  const cz = num(rect.z, 0);
  const halfDiag = Math.hypot(w, d) / 2 + margin;

  if (cam.isOrthographicCamera) {
    cam.left = -halfDiag; cam.right = halfDiag;
    cam.top = halfDiag; cam.bottom = -halfDiag;
    return;
  }
  if (!cam.isPerspectiveCamera) return;

  /* ближайший и дальний углы комнаты по лучу: считаем по восьми углам
     прямоугольника, всё содержимое комнаты лежит между ними */
  const at = new THREE.Vector3();
  const axis = light.target.position.clone().sub(light.position).normalize();
  const ray = new THREE.Vector3();
  let maxAngle = 0;
  let nearDist = Infinity;
  let farDist = 0;
  for (const x of [cx - w / 2, cx + w / 2]) {
    for (const z of [cz - d / 2, cz + d / 2]) {
      for (const y of [0, h]) {
        const dist = at.set(x, y, z).distanceTo(light.position);
        maxAngle = Math.max(maxAngle, ray.copy(at).sub(light.position).angleTo(axis));
        if (dist < nearDist) nearDist = dist;
        if (dist > farDist) farDist = dist;
      }
    }
  }
  cam.near = Math.max(num(key.shadowNear, 0), nearDist - margin);
  cam.far = Math.max(cam.near, farDist + margin);
  if (light.isSpotLight && light.angle > 0) {
    // Меняем только охват карты. Граница светового конуса остаётся прежней.
    light.shadow.focus = Math.min(1, (maxAngle + Math.atan2(margin, farDist)) / light.angle);
  }
}

function configureShadow(light, key, room, THREE) {
  if (!light.castShadow || !light.shadow) return;
  const size = num(key.shadowMap, 0);
  if (size > 0) light.shadow.mapSize.set(size, size);   /* 2048×2048 — квадрат */
  if (Number.isFinite(key.shadowBias)) light.shadow.bias = key.shadowBias;
  if (Number.isFinite(key.shadowNormalBias)) light.shadow.normalBias = key.shadowNormalBias;
  if (Number.isFinite(key.shadowNear)) light.shadow.camera.near = key.shadowNear;
  if (Number.isFinite(key.shadowFar)) light.shadow.camera.far = key.shadowFar;
  coverRoom(light, room, key, THREE);
  light.shadow.camera.updateProjectionMatrix();
}

/* ── предел карты теней из профиля графики ────────────────────────────────
   config.json → graphics.<profile>.shadow — не флаг, а размер карты
   (0 / 1024 / 2048). Реальный размер источника — min(профиль, lighting.json):
   экономный профиль не платит за 2048², а профиль выше данных размер не
   повышает. 0 у профиля — тени выключены целиком, это решает движок
   (renderer.shadowMap.enabled в src/engine.js), поэтому здесь 0 означает
   «предела нет»: остаётся размер из данных. Вызывающий — src/engine.js
   (applyShadowCap): карту теней ставят и светильники комнаты, не только key. */
export function shadowMapLimit(base, cap) {
  const data = num(base, 0);
  const limit = num(cap, 0);
  if (!(data > 0)) return 0;               /* размера в данных нет — не трогаем */
  return limit > 0 && limit < data ? limit : data;
}

/* прожектор, если в данных задан угол; иначе направленный источник.
   Сам источник и его цель — служебные объекты: меша у key нет. */
function addKey(scene, room, key, THREE, out) {
  if (!isObj(key)) return;
  const color = colorOf(THREE, key.color);
  const intensity = num(key.intensity, 0);

  let light;
  if (Number.isFinite(key.angle)) {
    light = new THREE.SpotLight(
      color, intensity,
      num(key.distance, 0),          /* 0 — без ограничения дистанции */
      key.angle,
      num(key.penumbra, 0),
      num(key.decay, 2));            /* 2 — физический спад Three по умолчанию */
  } else {
    light = new THREE.DirectionalLight(color, intensity);
  }
  light.name = 'lighting3:key';

  /* место и цель — от комнаты, а не от координат модуля: см. keyAnchor */
  const pose = keyAnchor(room, key);
  light.position.set(pose.position[0], pose.position[1], pose.position[2]);

  const target = new THREE.Object3D();
  target.name = KEY_TARGET_NAME;
  target.position.set(pose.target[0], pose.target[1], pose.target[2]);
  light.target = target;

  light.castShadow = key.castShadow === true;
  configureShadow(light, key, room, THREE);

  scene.add(light, target);
  out.lights.push(light);
  out.created.push(light, target);
}

/* ── уровень 3: полосы в стенах ───────────────────────────────────────── */
function addStrips(scene, room, strips, THREE, out) {
  if (!isObj(strips)) return;
  const rect = isObj(room.rect) ? room.rect : {};
  const h = num(room.h, 0);
  const width = num(strips.width, 0);
  if (!(h > 0) || !(width > 0)) return;   /* без высоты стен полосы некуда ставить */

  const color = colorOf(THREE, strips.color);
  const baseIntensity = num(strips.intensity, 0);
  /* Рассеиватель сам светится. Белый диффузный слой раньше повторно
     прибавлял свет от собственной лампы и выбеливал центр полосы. */
  const diffusers = new Map();
  const shell = Number.isFinite(strips.insetM) && scene.getObjectByName('room:' + room.id);

  /* верх полосы ограничен высотой стен: выше room.h не строим */
  const limit = Math.max(0, h - width / 2);
  const levels = [
    { key: 'bottom', y: Math.min(num(strips.offsetBottom, 0), limit) },
    { key: 'top', y: Math.min(num(strips.offsetTop, 0), limit) }
  ];

  for (const side of asArray(strips.sides)) {
    const span = sideSpan(side, rect);
    if (!span || !(span.len > 0)) continue;
    // Один прибор на уровень и сторону. Разрыв стены дверью не множит лампы.
    if (shell) {
      let mount;
      for (const wall of shell.children) {
        const part = wall.userData.lightSpan;
        if (wall.name === 'wall:' + side && part && (!mount || part.length > mount.length)) mount = part;
      }
      if (!mount || mount.length <= 2 * strips.insetM) continue;
      span.len = mount.length - 2 * strips.insetM;
      span.center = mount.center;
      span.fixed += mount.face * (mount.thickness + width) / 2;
    }

    for (const level of levels) {
      const intensity = baseIntensity * (level.key === 'bottom' ? num(strips.lowerGain, 1) : 1);
      let material = diffusers.get(intensity);
      if (!material) {
        material = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(intensity) });
        material.name = 'lighting3:strip';
        diffusers.set(intensity, material);
      }
      const geo = span.axis === 'x'
        ? new THREE.BoxGeometry(span.len, width, width)
        : new THREE.BoxGeometry(width, width, span.len);
      const mesh = new THREE.Mesh(geo, material);
      mesh.name = STRIP_PREFIX + side + ':' + level.key;
      if (span.axis === 'x') mesh.position.set(span.center, level.y, span.fixed);
      else mesh.position.set(span.fixed, level.y, span.center);
      scene.add(mesh);
      out.created.push(mesh);
      if (strips.baked) {
        out.strips.push({ axis: span.axis, position: mesh.position, color, intensity });
        continue;
      }

      /* слабый источник в центре полосы: дистанция — длина полосы, срезанная
         strips.lightScale, чтобы полоса светила у своей стены, а не заливала
         объём комнаты. Нет lightScale — длина полосы целиком. */
      const reach = span.len * clampNum(num(strips.lightScale, 1), 0, 1);
      const light = new THREE.PointLight(color, intensity, reach > 0 ? reach : span.len);
      light.name = 'lighting3:' + mesh.name;
      light.position.copy(mesh.position);
      scene.add(light);
      out.lights.push(light);
      out.created.push(light);
    }
  }
}

/* ── уровень 3, деталь: тёплые пятна в комнате ──────────────────────────── */
/* Список источников внутри комнаты (warm.fixtures): прожектор над рабочими
   местами, угловые плафоны. Это конструкция, а не освещение объёма: меша нет
   (светильник по схеме в кадре не рисуется), теней нет — тень бросает только
   key, иначе комната считает карту теней ещё 3–4 раза.
   Положение — долями половины room.rect (x, z: 0 — центр, ±1 — стены) и
   высотой ниже потолка (drop): комната любого размера и на любом месте
   станции получает свои пятна без мировых координат в данных.
   kind: spot — прожектор с целью на полу под собой (иначе Three светит в
   начало координат мира); прочее — точечный источник.
   Дистанция, распад и яркость — из данных; яркость множится warm.scale, если
   комната его задала. */
function addWarm(scene, room, warm, THREE, out) {
  if (!isObj(warm)) return;
  const rect = isObj(room.rect) ? room.rect : {};
  const w = num(rect.w, 0);
  const d = num(rect.d, 0);
  const h = num(room.h, 0);
  if (!(w > 0) || !(d > 0) || !(h > 0)) return;   /* без габарита комнаты пятнам негде стоять */

  const cx = num(rect.x, 0);
  const cz = num(rect.z, 0);
  const scale = num(warm.scale, 1);

  for (const fixture of asArray(warm.fixtures)) {
    if (!isObj(fixture)) continue;
    const color = colorOf(THREE, fixture.color);
    const intensity = num(fixture.intensity, 0) * scale;
    const distance = num(fixture.distance, 0);
    const decay = num(fixture.decay, 2);
    const id = typeof fixture.id === 'string' && fixture.id.trim() !== ''
      ? fixture.id.trim() : '?';
    // Привязанные к GLB плафоны задаются в метрах относительно уровня
    // палубы. Независимая от модели раскладка остаётся в долях комнаты.
    const fixed = fixture.position;
    const at = Array.isArray(fixed) && fixed.length === 3 && fixed.every(Number.isFinite) ? fixed : [
      cx + clampNum(num(fixture.x, 0), -1, 1) * w / 2,
      clampNum(h - num(fixture.drop, 0), 0, h),
      cz + clampNum(num(fixture.z, 0), -1, 1) * d / 2
    ];

    let light;
    if (fixture.kind === 'spot') {
      light = new THREE.SpotLight(
        color, intensity, distance,
        num(fixture.angle, 0),
        num(fixture.penumbra, 0),
        decay);
      const target = new THREE.Object3D();
      target.name = WARM_PREFIX + id + WARM_TARGET_SUFFIX;
      target.position.set(at[0] + num(fixture.aimX, 0), 0, at[2] + num(fixture.aimZ, 0));
      light.target = target;
      scene.add(target);
      out.created.push(target);
    } else {
      light = new THREE.PointLight(color, intensity, distance, decay);
    }
    light.name = WARM_PREFIX + id;
    light.position.set(at[0], at[1], at[2]);
    /* тени не включаются ни при каких данных: карту теней в комнате держит key */
    light.castShadow = false;
    scene.add(light);
    out.lights.push(light);
    out.created.push(light);
  }
}

/* ── уровень 4: акценты в объектах ─────────────────────────────────────── */
/* корни пропсов в сцене названы типом; вложенные одноимённые не берём */
function findProps(scene, type) {
  const hits = [];
  scene.traverse(function (node) {
    if (!node || node.name !== type) return;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.name === type) return;
    }
    hits.push(node);
  });
  return hits;
}

/* какому узлу соответствует объект комнаты: один — он и есть,
   несколько — ближайший по XZ к позиции объекта из room.json. Расстояние
   евклидово (Math.hypot): манхэттенское завышало диагональ и на угловых
   позициях отдавало акцент не тому пропсу. */
function nearestProp(nodes, object, THREE) {
  if (nodes.length === 1) return nodes[0];
  const at = isObj(object.position) ? object.position : {};
  const x = num(at.x, 0);
  const z = num(at.z, 0);
  const pos = new THREE.Vector3();
  let best = null;
  let bestDist = Infinity;
  for (const node of nodes) {
    node.getWorldPosition(pos);
    const dist = Math.hypot(pos.x - x, pos.z - z);
    if (dist < bestDist) { bestDist = dist; best = node; }
  }
  return best;
}

/* точка акцента: терминал — узел экрана, прочие — центр габаритов */
function accentPoint(node, type, THREE) {
  const screen = type === TERMINAL_TYPE ? node.getObjectByName(SCREEN_NODE) : null;
  if (screen) return screen.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(node);
  if (!box.isEmpty()) return box.getCenter(new THREE.Vector3());
  return node.getWorldPosition(new THREE.Vector3());
}

function addAccents(scene, room, accents, THREE, out) {
  if (!isObj(accents)) return;
  const objects = asArray(room.objects);

  /* тип акцента — имя типа объекта; нет такого объекта в комнате — нет и лампы */
  for (const type of Object.keys(accents)) {
    if (type.startsWith('_')) continue;
    const spec = accents[type];
    if (!isObj(spec)) continue;

    const nodes = findProps(scene, type);
    if (!nodes.length) continue;

    /* Один узел — один акцент. Когда объектов этого типа в комнате больше, чем
       узлов в сцене (findProps нашёл один корень на два объекта), nearestProp
       отдаёт обоим один и тот же узел, и два PointLight вставали в одну точку:
       свет удваивался, тень считалась дважды. Второй акцент на занятый узел
       пропускается с предупреждением — комната собирается дальше. */
    const used = new Set();

    for (const object of objects) {
      if (!isObj(object) || object.type !== type) continue;
      const node = nearestProp(nodes, object, THREE);
      if (!node) continue;
      if (used.has(node)) {
        console.warn('[lighting3] акцент «' + type + '»: узел «' + node.name
          + '» уже занят другим объектом — второй акцент пропущен');
        continue;
      }
      used.add(node);

      const light = new THREE.PointLight(
        colorOf(THREE, spec.color),
        num(spec.intensity, 0),
        num(spec.distance, 0));
      light.name = 'lighting3:accent:' + type;
      light.position.copy(accentPoint(node, type, THREE));
      scene.add(light);
      out.lights.push(light);
      out.created.push(light);
    }
  }
}

/* ── снятие ────────────────────────────────────────────────────────────── */
function dropNode(node, materials) {
  if (!node) return;
  if (node.shadow && node.shadow.map) {
    node.shadow.map.dispose();
    node.shadow.map = null;
  }
  if (node.geometry && typeof node.geometry.dispose === 'function') node.geometry.dispose();
  if (node.material && typeof node.material.dispose === 'function') materials.add(node.material);
}

/* ── ПУБЛИЧНОЕ ─────────────────────────────────────────────────────────── */
/**
 * Собирает свет комнаты из трёх уровней.
 * @param {object} scene THREE.Scene движка
 * @param {object} room запись комнаты из loadWorld() — rect, h, level, objects
 * @param {object} palette палитра модуля — свету не нужна, оставлена ради
 *   единой сигнатуры с builder.js
 * @param {object} cfg узел lighting3.* из assets/data/lighting.json
 * @param {object} THREE модуль Three.js
 * @param {number} [baseY] уровень палубы комнаты в мире (../loader.js: deckY):
 *   полосы, акценты и key поднимаются на него вместе со стенами своей палубы.
 *   Нет числа — палуба 0, свет стоит как раньше.
 * @param {object} [light] свет комнаты — поле light её записи (может и не быть).
 *   Накладывается на cfg поверх: color/intensity, key.angle и key.azimuth в
 *   градусах (направление key), strips.on/intensity, ambient.intensity,
 *   hemi.intensity, warm.on и warm.scale, exposure. Не передан — берётся
 *   room.light.
 * @returns {{ lights: Array<object>, dispose: function(): void,
 *   exposure: number|null }} lights — все созданные источники; exposure —
 *   значение для renderer.toneMappingExposure (применяет вызывающий)
 */
export function setupLighting3(scene, room, palette, cfg, THREE, baseY, light) {
  if (!scene || typeof scene.add !== 'function' || typeof scene.remove !== 'function') {
    throw new Error('[lighting3] не передана сцена');
  }
  if (!room || typeof room !== 'object' || Array.isArray(room)) {
    throw new Error('[lighting3] комната — не объект');
  }
  if (!THREE || typeof THREE.AmbientLight !== 'function' || typeof THREE.Box3 !== 'function'
    || typeof THREE.PointLight !== 'function') {
    throw new Error('[lighting3] не передан модуль THREE');
  }
  /* Нет узла раскладки — свет не ставится, а комната собирается: пустая сцена
     хуже тёмной. Предупреждение о пропавшей секции даёт вызывающий
     (./index.js: pickLighting3), здесь только пустой результат — той же формы,
     что обычный, чтобы buildInto не разбирал случай отдельно. */
  if (!isObj(cfg)) {
    return { lights: [], dispose: function () {}, exposure: null };
  }
  void palette;   /* цвета уровней заданы в cfg, палитра рендера не касается */

  /* свет комнаты поверх модульного: аргумент главнее, без него — поле light
     самой комнаты (строка старой раскладки светом не считается) */
  const roomLight = isObj(light) ? light : (isObj(room.light) ? room.light : null);
  // Дополнительный свет привязан к отсеку, включая смещение по высоте палубы.
  const profile = roomVisual(room);
  const base = withRoomLight(withRoomLight(cfg, profile?.light), profile?.local);
  const rig = cfg.roomRig?.[room.id];
  const config = room.id === 'loc_main'
    ? withRoomLight(withRoomLight(cfg, roomLight), rig)
    : withRoomLight(withRoomLight(base, rig), roomLight);

  const out = { lights: [], created: [], strips: [] };

  addDiffuse(scene, config, THREE, out);
  addKey(scene, room, config.key, THREE, out);
  addStrips(scene, room, config.strips, THREE, out);
  addWarm(scene, room, config.warm, THREE, out);

  /* Узлы, поставленные по данным кадра (рассеянный свет, key, полосы, тёплые
     пятна), стоят на координатах конфига, а не комнаты: их и сдвигаем на
     палубу, иначе полосы и плафоны комнаты палубы −1 светили бы в пустоту на
     уровне 0. Акценты сюда не входят: их точку берут у узлов сцены, а те уже
     стоят на своей палубе вместе с комнатой — второй сдвиг увёл бы свет на
     этаж ниже. */
  const frameCount = out.created.length;
  addAccents(scene, room, config.accents, THREE, out);

  const lift = num(baseY, 0);
  if (lift !== 0) for (let i = 0; i < frameCount; i++) out.created[i].position.y += lift;

  function dispose() {
    const materials = new Set();
    for (const node of out.created) {
      scene.remove(node);
      dropNode(node, materials);
    }
    for (const material of materials) material.dispose();
    out.strips.length = 0;
    out.created.length = 0;
    out.lights.length = 0;
  }

  return { lights: out.lights, strips: out.strips, dispose, exposure: num(config.exposure, null) };
}

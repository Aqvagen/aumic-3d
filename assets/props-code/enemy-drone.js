/* enemy-drone.js — процедурная модель врага «дрон» (combat.json: drone).
   Шар-корпус на четырёх тонких ножках-роторах, красный огонёк-маркер.
   Дрон летает: корпус держится на высоте DRONE.hoverY и покачивается в
   update(dt), винты крутятся тем же вызовом — кадр ничего не задаёт.
   Цвета — из палитры модуля (параметр palette кода: metal/panel/accent/
   light/grime), красный маркер палитрой не меняется: он отличает врага
   от своих. Возврат — { group, update }; низ группы на y = 0, корпус выше:
   место в комнате ставит билдер, как у всех фабрик. */

/* Числа модели: геометрия примитивов и скорость анимации. */
const DRONE = {
  hoverY: 1.2,        // высота корпуса над полом, м
  bobAmp: 0.07,       // амплитуда покачивания, м
  bobSpeed: 1.6,      // скорость покачивания, рад/с
  rotorSpeed: 14,     // обороты винтов, рад/с
  bodyR: 0.3,         // радиус шара-корпуса, м
  armLen: 0.5,        // вылет ножки-ротора, м
  armR: 0.03,         // толщина ножки, м
  rotorR: 0.2,        // радиус винта, м
  markColor: '#ff3b30' // красный маркер врага
};

/* Палитра модуля: код получает её параметром palette, а при вызове через
   дописанный return — полем { palette } в аргументе. Нет ни того, ни другого
   (проверка вне игры) — пустой объект: цвета возьмутся из запасных. */
function enemyPalette(options) {
  const given = options && typeof options === 'object' && options.palette
    && typeof options.palette === 'object' ? options.palette : null;
  if (given) return given;
  if (typeof palette !== 'undefined' && palette && typeof palette === 'object') return palette;
  return {};
}

/* Цвет из палитры: значение ключа — только строка вида #rrggbb, иначе запасной. */
function paletteHex(pal, key, fallback) {
  const v = pal && typeof pal[key] === 'string' ? pal[key].trim() : '';
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : fallback;
}

function createEnemyDrone(options = {}) {
  const P = enemyPalette(options);
  const mats = {
    shell: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'metal', '#6f747c'), metalness: 0.38, roughness: 0.74
    }),
    dark: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'panel', '#4a4f57'), metalness: 0.4, roughness: 0.8
    }),
    grime: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'grime', '#2a2c31'), metalness: 0.25, roughness: 0.95
    }),
    glow: new THREE.MeshStandardMaterial({
      color: paletteHex(P, 'light', '#ffe0b0'),
      emissive: paletteHex(P, 'accent', '#37e6ff'),
      emissiveIntensity: 1.4, metalness: 0, roughness: 0.35, toneMapped: false
    }),
    mark: new THREE.MeshStandardMaterial({
      color: DRONE.markColor, emissive: DRONE.markColor, emissiveIntensity: 1.8,
      metalness: 0.1, roughness: 0.4, toneMapped: false
    })
  };

  const root = new THREE.Group();
  root.name = 'enemy-drone';

  /* корпус с винтами — отдельная группа: покачивание двигает её целиком */
  const body = new THREE.Group();
  body.position.y = DRONE.hoverY;
  root.add(body);

  const shell = new THREE.Mesh(new THREE.SphereGeometry(DRONE.bodyR, 20, 14), mats.shell);
  shell.name = 'Drone_Body';
  shell.castShadow = true;
  shell.receiveShadow = true;
  body.add(shell);

  /* пояс по экватору: корпус читается как машина, а не как шар */
  const belt = new THREE.Mesh(
    new THREE.CylinderGeometry(DRONE.bodyR * 1.01, DRONE.bodyR * 1.01, 0.07, 20),
    mats.dark
  );
  belt.name = 'Drone_Belt';
  belt.castShadow = true;
  body.add(belt);

  /* красная полоса-маркер на корпусе — отличать врага от своих */
  const mark = new THREE.Mesh(
    new THREE.BoxGeometry(DRONE.bodyR * 1.5, 0.05, 0.03),
    mats.mark
  );
  mark.name = 'Drone_Mark';
  mark.position.set(0, 0.05, DRONE.bodyR * 0.94);
  body.add(mark);

  /* красный огонёк-маркер под корпусом */
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), mats.mark);
  lamp.name = 'Drone_Lamp';
  lamp.position.set(0, -DRONE.bodyR * 0.86, 0);
  body.add(lamp);

  /* линза обзора спереди */
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 10), mats.glow);
  lens.name = 'Drone_Lens';
  lens.position.set(0, 0.02, DRONE.bodyR * 0.92);
  body.add(lens);

  /* четыре тонкие ножки-ротора: вылет по диагоналям, на конце винт */
  const rotors = [];
  const armGeo = new THREE.CylinderGeometry(DRONE.armR, DRONE.armR * 1.4, DRONE.armLen, 8);
  armGeo.rotateZ(Math.PI / 2);   // ножка лежит вдоль local +x
  const rotorGeo = new THREE.CylinderGeometry(DRONE.rotorR, DRONE.rotorR, 0.014, 14);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.name = `Drone_Arm_${i + 1}`;
    arm.rotation.y = Math.PI / 4 + i * Math.PI / 2;
    body.add(arm);

    const strut = new THREE.Mesh(armGeo, mats.dark);
    strut.name = `Drone_Strut_${i + 1}`;
    strut.position.set(DRONE.armLen * 0.5 + DRONE.bodyR * 0.6, 0.05, 0);
    strut.castShadow = true;
    arm.add(strut);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.06, 8), mats.grime);
    hub.name = `Drone_Hub_${i + 1}`;
    hub.position.set(DRONE.armLen + DRONE.bodyR * 0.6, 0.09, 0);
    arm.add(hub);

    const rotor = new THREE.Mesh(rotorGeo, mats.shell);
    rotor.name = `Drone_Rotor_${i + 1}`;
    rotor.position.copy(hub.position);
    rotor.position.y += 0.045;
    rotor.castShadow = true;
    arm.add(rotor);
    rotors.push(rotor);
  }

  /* покачивание и винты: всё от delta time, кадр анимацию не задаёт */
  let phase = 0;
  function update(dt = 0.016) {
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (!step) return;
    phase += step;
    body.position.y = DRONE.hoverY + Math.sin(phase * DRONE.bobSpeed) * DRONE.bobAmp;
    body.rotation.z = Math.sin(phase * DRONE.bobSpeed * 0.5) * 0.06;
    body.rotation.x = Math.cos(phase * DRONE.bobSpeed * 0.4) * 0.04;
    for (const rotor of rotors) rotor.rotation.y += step * DRONE.rotorSpeed;
  }

  return { group: root, update };
}

function createMaterials() {
  return {
    armorLight: new THREE.MeshStandardMaterial({
      color: 0x6f747c,
      metalness: 0.72,
      roughness: 0.68
    }),
    armorDark: new THREE.MeshStandardMaterial({
      color: 0x4a4f57,
      metalness: 0.76,
      roughness: 0.72
    }),
    recessDark: new THREE.MeshStandardMaterial({
      color: 0x1c1f24,
      metalness: 0.65,
      roughness: 0.82
    }),
    grimeSeam: new THREE.MeshStandardMaterial({
      color: 0x111316,
      metalness: 0.4,
      roughness: 0.92
    }),
    rivetSteel: new THREE.MeshStandardMaterial({
      color: 0x858b94,
      metalness: 0.85,
      roughness: 0.48
    }),
    cyanStrip: new THREE.MeshStandardMaterial({
      color: 0x37e6ff,
      emissive: 0x37e6ff,
      emissiveIntensity: 1.8,
      metalness: 0.1,
      roughness: 0.4
    }),
    amberIndicator: new THREE.MeshStandardMaterial({
      color: 0xffa438,
      emissive: 0xff7b1c,
      emissiveIntensity: 2.1,
      metalness: 0.1,
      roughness: 0.4
    }),
    cabinFloor: new THREE.MeshStandardMaterial({
      color: 0x2a2e34,
      metalness: 0.7,
      roughness: 0.78
    })
  };
}

function makeStencilDecal(title, subtitle, width = 256, height = 96) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = "rgba(215, 222, 230, 0.78)";
  ctx.font = "bold 34px monospace";
  ctx.textAlign = "center";
  ctx.fillText(title, width / 2, 42);

  if (subtitle) {
    ctx.fillStyle = "rgba(215, 222, 230, 0.52)";
    ctx.font = "bold 18px monospace";
    ctx.fillText(subtitle, width / 2, 72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createElevator(customMaterials = {}) {
  const m = { ...createMaterials(), ...customMaterials };
  const root = new THREE.Group();
  root.name = "StationBulkheadElevator";

  function box(w, h, d, mat, x = 0, y = 0, z = 0, parent = root) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  function rivetRow(count, x1, y1, z1, x2, y2, z2, parent = root) {
    const geo = new THREE.CylinderGeometry(0.018, 0.018, 0.02, 8);
    geo.rotateX(Math.PI / 2);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1);
      const r = new THREE.Mesh(geo, m.rivetSteel);
      r.position.set(
        x1 + (x2 - x1) * t,
        y1 + (y2 - y1) * t,
        z1 + (z2 - z1) * t
      );
      parent.add(r);
    }
  }

  // Размеры проёма и каркаса
  const frameW = 2.6;
  const frameH = 2.75;
  const frameD = 1.35;
  const openingW = 1.44;
  const openingH = 2.15;

  // 1. Подиум / порог
  box(frameW + 0.16, 0.12, frameD + 0.24, m.armorDark, 0, 0.06, 0.06);
  // Ребристая накладка порога (утоплена)
  box(openingW + 0.1, 0.03, 0.42, m.recessDark, 0, 0.125, 0.46);
  for (let i = -5; i <= 5; i++) {
    box(0.06, 0.015, 0.34, m.armorLight, i * 0.12, 0.142, 0.46);
  }

  // 2. Внутренняя шахта / кабина лифта (видна при открытии дверей)
  const cabinZ = -0.05;
  // Задняя стена кабины
  box(openingW + 0.3, openingH + 0.2, 0.14, m.armorDark, 0, 0.12 + openingH / 2, -0.58);
  // Боковые стены кабины
  for (const side of [-1, 1]) {
    box(0.14, openingH + 0.2, 1.0, m.recessDark, side * (openingW / 2 + 0.12), 0.12 + openingH / 2, -0.1);
    // Поручень внутри кабины
    box(0.035, 0.04, 0.72, m.rivetSteel, side * (openingW / 2 + 0.02), 1.05, -0.12);
  }
  // Пол и потолок кабины
  box(openingW + 0.24, 0.06, 1.0, m.cabinFloor, 0, 0.13, -0.1);
  box(openingW + 0.24, 0.08, 1.0, m.recessDark, 0, 0.12 + openingH + 0.04, -0.1);

  // Тонкая светящаяся лента #37e6ff внутри кабины под потолком
  box(openingW - 0.12, 0.024, 0.03, m.cyanStrip, 0, 0.12 + openingH - 0.06, -0.49);

  // 3. Внешний силовой портал и карманы для раздвижных створок
  const pillarW = (frameW - openingW) / 2;
  for (const side of [-1, 1]) {
    const px = side * (openingW / 2 + pillarW / 2);
    // Основная боковая колонна (внутри полая под карман двери за счёт передней и задней стенок)
    box(pillarW, openingH, 0.32, m.armorLight, px, 0.12 + openingH / 2, 0.44);
    box(pillarW, openingH, 0.65, m.armorDark, px, 0.12 + openingH / 2, -0.22);

    // Сварной стык и грязевая фаска по внутреннему краю портала
    box(0.05, openingH, 0.36, m.grimeSeam, side * (openingW / 2 + 0.01), 0.12 + openingH / 2, 0.43);

    // Вертикальные рёбра жёсткости и заклёпки
    box(0.09, openingH - 0.18, 0.06, m.armorDark, side * (frameW / 2 - 0.14), 0.12 + openingH / 2, 0.61);
    rivetRow(7, side * (frameW / 2 - 0.14), 0.28, 0.645, side * (frameW / 2 - 0.14), 2.12, 0.645);
  }

  // 4. Верхняя перемычка и приводной кожух
  const headerH = frameH - openingH - 0.12;
  const headerY = 0.12 + openingH + headerH / 2;
  box(frameW + 0.08, headerH, frameD, m.armorLight, 0, headerY, 0.02);
  box(frameW - 0.24, headerH * 0.56, 0.12, m.armorDark, 0, headerY + 0.02, 0.66);
  rivetRow(8, -1.05, headerY + 0.12, 0.725, 1.05, headerY + 0.12, 0.725);
  rivetRow(8, -1.05, headerY - 0.08, 0.725, 1.05, headerY - 0.08, 0.725);

  // Тонкая акцентная лента #37e6ff над проёмом
  box(openingW, 0.022, 0.04, m.cyanStrip, 0, 0.12 + openingH + 0.035, 0.62);

  // Трафаретная маркировка отсека на перемычке
  const bayDecal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.72, 0.27),
    new THREE.MeshBasicMaterial({
      map: makeStencilDecal("LIFT // B-04", "DECK 03 - CARGO"),
      transparent: true,
      depthWrite: false
    })
  );
  bayDecal.position.set(0, headerY + 0.01, 0.728);
  root.add(bayDecal);

  // 5. Вызывная панель справа от проёма с янтарным/голубым индикатором
  const panelX = openingW / 2 + pillarW * 0.52;
  const panelY = 1.18;
  box(0.22, 0.36, 0.08, m.armorDark, panelX, panelY, 0.62);
  box(0.16, 0.28, 0.03, m.recessDark, panelX, panelY, 0.66);

  const statusLightMesh = box(0.11, 0.032, 0.025, m.amberIndicator, panelX, panelY + 0.08, 0.68);
  box(0.06, 0.06, 0.03, m.armorLight, panelX, panelY - 0.04, 0.68);

  // 6. Две раздвижные бронестворки лифта
  const doorW = openingW / 2 + 0.01;
  const doorH = openingH - 0.03;
  const doorY = 0.12 + doorH / 2 + 0.01;
  const closedOffsetX = doorW / 2 - 0.005;
  const openTravelX = doorW - 0.06; // створки уходят в боковые карманы

  function buildDoorLeaf(side) {
    const leaf = new THREE.Group();
    leaf.position.set(side * closedOffsetX, doorY, 0.22);

    // Основное полотно двери
    box(doorW, doorH, 0.11, m.armorLight, 0, 0, 0, leaf);

    // Усиленные накладки и ребра
    box(doorW - 0.12, 0.34, 0.04, m.armorDark, 0, 0.56, 0.065, leaf);
    box(doorW - 0.12, 0.34, 0.04, m.armorDark, 0, -0.56, 0.065, leaf);

    // Утопленная ручка / технологический паз
    box(0.08, 0.36, 0.03, m.recessDark, -side * 0.14, 0.02, 0.06, leaf);

    // Вертикальный притворный стык по центру
    box(0.035, doorH, 0.13, m.grimeSeam, -side * (doorW / 2 - 0.015), 0, 0, leaf);

    // Заклёпки на створке
    rivetRow(4, -doorW / 2 + 0.1, 0.68, 0.09, doorW / 2 - 0.1, 0.68, 0.09, leaf);
    rivetRow(4, -doorW / 2 + 0.1, -0.68, 0.09, doorW / 2 - 0.1, -0.68, 0.09, leaf);

    root.add(leaf);
    return leaf;
  }

  const leftDoor = buildDoorLeaf(-1);
  const rightDoor = buildDoorLeaf(1);

  // 7. Контроллер анимации открывания/закрывания дверей
  let targetOpen = 0;   // 0 = закрыто, 1 = открыто
  let progress = 0;     // текущее состояние [0..1]
  let autoCycle = true; // демо-цикл: периодически открывает и закрывает двери
  let cycleTimer = 0;

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function setDoorState(isOpen) {
    autoCycle = false;
    targetOpen = isOpen ? 1 : 0;
  }

  function update(dt = 0.016) {
    if (autoCycle) {
      cycleTimer += dt;
      // 2.5с закрыт -> 3.5с открыт -> повтор
      const phase = cycleTimer % 6.0;
      targetOpen = phase >= 2.0 && phase <= 5.0 ? 1 : 0;
    }

    const speed = 1.15; // скорость хода створок
    if (progress < targetOpen) {
      progress = Math.min(targetOpen, progress + dt * speed);
    } else if (progress > targetOpen) {
      progress = Math.max(targetOpen, progress - dt * speed);
    }

    const eased = easeInOutCubic(progress);

    // Небольшой сдвиг по Z в начале открытия (расцепление замка) + разъезд в карманы
    const unlatchZ = Math.sin(Math.min(progress * 4, 1) * Math.PI) * -0.025;
    leftDoor.position.x = -(closedOffsetX + eased * openTravelX);
    rightDoor.position.x = closedOffsetX + eased * openTravelX;
    leftDoor.position.z = 0.22 + unlatchZ;
    rightDoor.position.z = 0.22 + unlatchZ;

    // Индикатор: янтарный когда закрыто/в движении, #37e6ff когда открыто
    if (progress > 0.85) {
      statusLightMesh.material = m.cyanStrip;
    } else {
      statusLightMesh.material = m.amberIndicator;
    }
  }

  return {
    group: root,
    update,
    open: () => setDoorState(true),
    close: () => setDoorState(false),
    toggle: () => setDoorState(targetOpen < 0.5),
    setAutoCycle: (enabled) => { autoCycle = enabled; }
  };
}
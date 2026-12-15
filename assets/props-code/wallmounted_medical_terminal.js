function createAsset(THREE, options = {}) {
const asset = new THREE.Group();
asset.name = "WallMounted_Medical_Terminal";
const materials = {
      shell: new THREE.MeshStandardMaterial({
        color: 0xdce5e8,
        roughness: 0.56,
        metalness: 0.12,
        flatShading: true
      }),
      shellDark: new THREE.MeshStandardMaterial({
        color: 0x293840,
        roughness: 0.48,
        metalness: 0.34,
        flatShading: true
      }),
      bezel: new THREE.MeshStandardMaterial({
        color: 0x111c23,
        roughness: 0.38,
        metalness: 0.42,
        flatShading: true
      }),
      rubber: new THREE.MeshStandardMaterial({
        color: 0x080e12,
        roughness: 0.82,
        metalness: 0.02,
        flatShading: true
      }),
      cable: new THREE.MeshStandardMaterial({
        color: 0x121a20,
        roughness: 0.72,
        metalness: 0.12,
        flatShading: true
      }),
      metal: new THREE.MeshStandardMaterial({
        color: 0x91a2aa,
        roughness: 0.31,
        metalness: 0.78,
        flatShading: true
      }),
      darkMetal: new THREE.MeshStandardMaterial({
        color: 0x394a52,
        roughness: 0.4,
        metalness: 0.65,
        flatShading: true
      }),
      screen: new THREE.MeshStandardMaterial({
        color: 0x0b4447,
        emissive: 0x19e5d1,
        emissiveIntensity: 1.55,
        roughness: 0.28,
        metalness: 0.05,
        toneMapped: false
      }),
      screenDark: new THREE.MeshStandardMaterial({
        color: 0x071c23,
        emissive: 0x0b8d87,
        emissiveIntensity: 0.4,
        roughness: 0.42,
        metalness: 0.05,
        toneMapped: false
      }),
      cyan: new THREE.MeshStandardMaterial({
        color: 0x8af8ff,
        emissive: 0x38e9ff,
        emissiveIntensity: 2.1,
        roughness: 0.25,
        metalness: 0,
        toneMapped: false
      }),
      green: new THREE.MeshStandardMaterial({
        color: 0x77ffc2,
        emissive: 0x24dfa8,
        emissiveIntensity: 1.7,
        roughness: 0.3,
        metalness: 0,
        toneMapped: false
      }),
      amber: new THREE.MeshStandardMaterial({
        color: 0xffd16b,
        emissive: 0xff9f22,
        emissiveIntensity: 1.55,
        roughness: 0.34,
        metalness: 0,
        toneMapped: false
      }),
      violet: new THREE.MeshStandardMaterial({
        color: 0xb18aff,
        emissive: 0x6d35ff,
        emissiveIntensity: 1.45,
        roughness: 0.34,
        metalness: 0,
        toneMapped: false
      }),
      red: new THREE.MeshStandardMaterial({
        color: 0xff5960,
        emissive: 0xd91028,
        emissiveIntensity: 1.25,
        roughness: 0.35,
        metalness: 0,
        toneMapped: false
      })
    };
function roundedBoxGeometry(width, height, depth, radius, bevel = 0.015) {
      const w = width;
      const h = height;
      const r = Math.min(radius, w * 0.3, h * 0.3);
      const safeBevel = Math.min(bevel, depth * 0.24);
      const shape = new THREE.Shape();

      const x = -w / 2;
      const y = -h / 2;

      shape.moveTo(x + r, y);
      shape.lineTo(x + w - r, y);
      shape.quadraticCurveTo(x + w, y, x + w, y + r);
      shape.lineTo(x + w, y + h - r);
      shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      shape.lineTo(x + r, y + h);
      shape.quadraticCurveTo(x, y + h, x, y + h - r);
      shape.lineTo(x, y + r);
      shape.quadraticCurveTo(x, y, x + r, y);

      const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: Math.max(0.001, depth - safeBevel * 2),
        steps: 1,
        curveSegments: 3,
        bevelEnabled: safeBevel > 0,
        bevelSegments: 1,
        bevelThickness: safeBevel,
        bevelSize: safeBevel
      });

      geometry.center();
      geometry.computeVertexNormals();
      return geometry;
    }
function addMesh(name, geometry, material, position) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.position.copy(position);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      asset.add(mesh);
      return mesh;
    }
addMesh(
      "Main_Housing",
      roundedBoxGeometry(2.6, 3.35, 0.78, 0.17, 0.035),
      materials.shell,
      new THREE.Vector3(0, 1.68, 0)
    );
addMesh(
      "Rear_Shell",
      roundedBoxGeometry(2.35, 2.95, 0.3, 0.11, 0.02),
      materials.shellDark,
      new THREE.Vector3(0, 1.67, -0.46)
    );
addMesh(
      "Rear_Mounting_Rail",
      roundedBoxGeometry(1.78, 0.23, 0.18, 0.055, 0.012),
      materials.darkMetal,
      new THREE.Vector3(0, 1.88, -0.66)
    );
for (const side of [-1, 1]) {
      addMesh(
        side < 0 ? "Left_Wall_Mount" : "Right_Wall_Mount",
        roundedBoxGeometry(0.25, 1.25, 0.17, 0.055, 0.015),
        materials.darkMetal,
        new THREE.Vector3(side * 0.7, 1.88, -0.71)
      );
    }
addMesh(
      "Top_Cap",
      roundedBoxGeometry(2.38, 0.12, 0.86, 0.045, 0.012),
      materials.shellDark,
      new THREE.Vector3(0, 3.3, 0.005)
    );
addMesh(
      "Bottom_Bumper",
      roundedBoxGeometry(2.38, 0.12, 0.84, 0.04, 0.012),
      materials.bezel,
      new THREE.Vector3(0, 0.055, 0.005)
    );
addMesh(
      "Screen_Bezel",
      roundedBoxGeometry(2.03, 1.61, 0.13, 0.105, 0.018),
      materials.bezel,
      new THREE.Vector3(0, 2.25, 0.435)
    );
addMesh(
      "Glowing_Diagnostic_Screen",
      roundedBoxGeometry(1.84, 1.43, 0.058, 0.075, 0.007),
      materials.screen,
      new THREE.Vector3(0, 2.25, 0.518)
    );
const ui = new THREE.Group();
ui.name = "Screen_UI";
asset.add(ui);
const uiBar = (name, width, height, x, y, z, material) => {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(width, height, 0.012),
        material
      );
      mesh.name = name;
      mesh.position.set(x, y, z);
      ui.add(mesh);
      return mesh;
    };
uiBar(
      "UI_Header",
      1.57,
      0.095,
      0,
      2.69,
      0.557,
      materials.screenDark
    );
uiBar(
      "UI_Baseline",
      1.47,
      0.022,
      0,
      2.06,
      0.558,
      materials.cyan
    );
const waveformHeights = [0.13, 0.22, 0.31, 0.24, 0.36, 0.18];
waveformHeights.forEach((height, index) => {
      const x = -0.58 + index * 0.23;
      uiBar(
        `Waveform_Bar_${index + 1}`,
        0.052,
        height,
        x,
        2.075 + height / 2,
        0.56,
        index === 4 ? materials.amber : materials.cyan
      );
    });
const graphPoints = [];
for (let i = 0; i <= 8; i++) {
      const t = i / 8;
      const x = THREE.MathUtils.lerp(-0.54, 0.54, t);
      const y = 2.34 + Math.sin(t * Math.PI * 2.1) * 0.12;
      graphPoints.push(new THREE.Vector3(x, y, 0.564));
    }
const graphCurve = new THREE.CatmullRomCurve3(graphPoints);
const graph = new THREE.Mesh(
      new THREE.TubeGeometry(graphCurve, 24, 0.008, 4, false),
      materials.cyan
    );
graph.name = "Diagnostic_Waveform_Line";
ui.add(graph);
const statusLights = [
      [0.63, 2.62, materials.green],
      [0.73, 2.62, materials.amber],
      [0.83, 2.62, materials.green]
    ];
statusLights.forEach(([x, y, material], index) => {
      const light = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.014, 12),
        material
      );
      light.name = `Status_LED_${index + 1}`;
      light.rotation.x = Math.PI / 2;
      light.position.set(x, y, 0.56);
      ui.add(light);
    });
addMesh(
      "Medical_Cross_Horizontal",
      roundedBoxGeometry(0.34, 0.105, 0.026, 0.018, 0.004),
      materials.cyan,
      new THREE.Vector3(0, 3.17, 0.407)
    );
addMesh(
      "Medical_Cross_Vertical",
      roundedBoxGeometry(0.105, 0.255, 0.026, 0.018, 0.004),
      materials.cyan,
      new THREE.Vector3(0, 3.17, 0.407)
    );
const buttonColors = [
      materials.blue ?? materials.cyan,
      materials.green,
      materials.amber,
      materials.violet,
      materials.red
    ];
const buttonX = [-0.72, -0.36, 0, 0.36, 0.72];
const buttonY = 0.73;
buttonX.forEach((x, index) => {
      addMesh(
        `Button_${index + 1}_Base`,
        roundedBoxGeometry(0.47, 0.47, 0.065, 0.09, 0.012),
        materials.bezel,
        new THREE.Vector3(x, buttonY, 0.475)
      );

      const capMaterial = buttonColors[index];

      addMesh(
        `Physical_Button_${index + 1}`,
        roundedBoxGeometry(0.35, 0.35, 0.105, 0.075, 0.014),
        capMaterial,
        new THREE.Vector3(x, buttonY, 0.552)
      );

      // A small raised marker makes the button readable without requiring labels.
      addMesh(
        `Button_${index + 1}_Index_Mark`,
        new THREE.BoxGeometry(0.052, 0.012, 0.009),
        materials.shell,
        new THREE.Vector3(x, buttonY + 0.058, 0.61)
      );
    });
for (const side of [-1, 1]) {
      const sideName = side < 0 ? "Left" : "Right";

      addMesh(
        `${sideName}_Vent_Panel`,
        roundedBoxGeometry(0.035, 2.05, 0.54, 0.015, 0.003),
        materials.bezel,
        new THREE.Vector3(side * 1.305, 1.55, -0.015)
      );

      for (let i = 0; i < 7; i++) {
        addMesh(
          `${sideName}_Vent_Slit_${i + 1}`,
          new THREE.BoxGeometry(0.04, 0.082, 0.38),
          materials.rubber,
          new THREE.Vector3(side * 1.331, 1.05 + i * 0.19, 0.015)
        );
      }
    }
const screwPositions = [
      [-1.15, 0.34],
      [1.15, 0.34],
      [-1.15, 3.05],
      [1.15, 3.05]
    ];
screwPositions.forEach(([x, y], index) => {
      const screw = new THREE.Mesh(
        new THREE.CylinderGeometry(0.035, 0.035, 0.028, 8),
        materials.metal
      );
      screw.name = `Housing_Fastener_${index + 1}`;
      screw.rotation.x = Math.PI / 2;
      screw.position.set(x, y, 0.414);
      screw.castShadow = true;
      asset.add(screw);
    });
const cableGroup = new THREE.Group();
cableGroup.name = "Heavy_Cable_Assembly";
asset.add(cableGroup);
const gland = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.17, 0.22, 12, 1),
      materials.bezel
    );
gland.name = "Cable_Entry_Gland";
gland.position.set(0.12, -0.08, -0.03);
gland.castShadow = true;
gland.receiveShadow = true;
cableGroup.add(gland);
const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 0.055, 12, 1),
      materials.darkMetal
    );
collar.name = "Cable_Gland_Collar";
collar.position.set(0.12, 0.025, -0.03);
collar.castShadow = true;
cableGroup.add(collar);
const cableCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(0.12, -0.17, -0.03),
        new THREE.Vector3(0.14, -0.37, -0.04),
        new THREE.Vector3(0.19, -0.6, -0.04),
        new THREE.Vector3(0.27, -0.85, -0.02),
        new THREE.Vector3(0.35, -1.04, 0.015),
        new THREE.Vector3(0.43, -1.17, 0.04)
      ],
      false,
      "catmullrom",
      0.35
    );
const cable = new THREE.Mesh(
      new THREE.TubeGeometry(cableCurve, 24, 0.095, 8, false),
      materials.cable
    );
cable.name = "Thick_Static_Cable";
cable.castShadow = true;
cable.receiveShadow = true;
cableGroup.add(cable);
const ribDirection = new THREE.Vector3(0, 0, 1);
for (let i = 0; i < 17; i++) {
      const point = cableCurve.getPointAt(i / 17);
      const tangent = cableCurve.getTangentAt(i / 17).normalize();
      const rib = new THREE.Mesh(
        new THREE.TorusGeometry(0.102, 0.012, 4, 12),
        materials.darkMetal
      );
      rib.name = `Cable_Rib_${i + 1}`;
      rib.position.copy(point);
      rib.quaternion.setFromUnitVectors(ribDirection, tangent);
      rib.castShadow = true;
      cableGroup.add(rib);
    }
const endPoint = cableCurve.getPointAt(1);
const endTangent = cableCurve.getTangentAt(1).normalize();
const reliefStart = endPoint.clone().addScaledVector(endTangent, -0.055);
const reliefEnd = endPoint.clone().addScaledVector(endTangent, 0.115);
const relief = new THREE.Mesh(
      new THREE.CylinderGeometry(0.125, 0.115, 0.17, 10),
      materials.rubber
    );
relief.name = "Cable_End_Relief";
relief.position.copy(reliefStart).addScaledVector(endTangent, 0.055);
relief.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      endTangent
    );
relief.castShadow = true;
cableGroup.add(relief);
asset.updateMatrixWorld(true);
return asset;
}

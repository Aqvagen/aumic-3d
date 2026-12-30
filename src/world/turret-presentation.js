// Presentation for the animated fictional R-7 GLB prop only.
export function createTurretPresentation(mount,copy,THREE) {
  const yaw=copy.getObjectByName('Turret_Yaw');
  if (!yaw) return {};
  const tip=copy.getObjectByName('Turret_Muzzle');
  // Asset audit: the visible Meshy head extends left in local space (-X),
  // not towards the original empty marker (-Z). Fix the cloned cosmetic marker
  // to the visible model; never change the cached GLB or its geometry.
  if (tip) tip.position.set(-1.13,.55,0);
  return {yaw,
    presentDirection(worldYaw) {
      if (!Number.isFinite(worldYaw)) return;
      // Visible mesh front is -X; the authored room mount stays fixed.
      yaw.rotation.y=worldYaw-mount.rotation.y+Math.PI/2;
    },
    muzzleWorld() {return tip?.getWorldPosition(new THREE.Vector3());}
  };
}
